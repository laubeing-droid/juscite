/**
 * Runtime supervisor: the shell's ONLY business path.
 *
 * Reversed behavior from the 0.2.0 artifact:
 *   - the shell spawns the runtime as a child (`process.execPath` + a JS entry,
 *     i.e. Electron-as-Node) and supervises it
 *   - entry candidates, in order: `juscite/dist/cli/serve-entry.js`,
 *     `juscite/dist/cli/serve.js`
 *   - default port 8899, retired port 7878 upgraded away
 *   - watchdog tick 15s; three consecutive unhealthy probes restart the child
 *   - port fallback walks a bounded range instead of dying on EADDRINUSE
 *   - every renderer business call goes through `runtime:request` -> HTTP
 *
 * ARCHITECTURE RED LINE (总纲 1): nothing business-shaped may live here. This
 * file may not import a store, query SQLite, or interpret domain payloads. It
 * moves bytes between the renderer and the runtime and reports named failures.
 */
import { app } from 'electron';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

/** Child with piped stdout/stderr and an ignored stdin (matches `spawn` opts). */
type RuntimeChild = ChildProcessByStdio<null, Readable, Readable>;

/** Entry candidates, verified from the artifact's DIST_ENTRY_CANDIDATES. */
export const DIST_ENTRY_CANDIDATES = ['juscite/dist/cli/serve-entry.js', 'juscite/dist/cli/serve.js'] as const;

/** Watchdog cadence, verified from the artifact (CHILD_WATCHDOG_INTERVAL_MS). */
export const WATCHDOG_INTERVAL_MS = 15_000;
/** Restart after this many consecutive unhealthy probes. */
export const WATCHDOG_FAILURE_LIMIT = 3;
/** Bounded port fallback, per feature-checklist L5 (fallback ×50). */
export const PORT_FALLBACK_ATTEMPTS = 50;

export type RuntimeErrorCode =
  | 'runtime_offline'
  | 'runtime_unhealthy'
  | 'runtime_auth_required'
  | 'runtime_config_mismatch'
  | 'runtime_not_found';

export class RuntimeError extends Error {
  constructor(
    readonly code: RuntimeErrorCode,
    message: string,
    readonly detail?: unknown
  ) {
    super(message);
    this.name = 'RuntimeError';
  }
}

export interface RuntimeRequestResult {
  /** Mirrors `Response.ok`. The renderer branches on this. */
  ok: boolean;
  status: number;
  /**
   * RAW response text - NOT parsed JSON.
   *
   * Contract reversed from the 0.2.0 artifact (`runtimeRequestViaHost`):
   * callers do `JSON.parse(result.body)` themselves. Returning a parsed object
   * here makes `JSON.parse` throw and the renderer concludes the runtime is
   * disconnected (defect CD-2, the disabled-composer symptom).
   */
  body: string;
}

export interface SseHandlers {
  onEvent(frame: { id?: string; event?: string; data: string }): void;
  onEnd(): void;
  onError(error: RuntimeError): void;
}

interface SupervisorOptions {
  /**
   * Absolute path of the app root that contains `juscite/dist/...`. The caller
   * resolves it (`app.getAppPath()` when packaged, repo root in dev).
   */
  appRoot: string;
  dataDir: string;
  preferredPort: number;
  /**
   * A6 approval policy passthrough (`settings.agents.juscite.approvalPolicy`,
   * default 'auto' — same value the runtime serve-entry defaults to when the
   * flag is absent, so existing installs keep their behavior). Snapshot at
   * construction, same lifecycle as `preferredPort`/`dataDir`.
   */
  approvalPolicy: string;
  /**
   * ISSUES-05: the configured codex binary path (`settings.agents.juscite
   * .codexBinaryPath`, may be empty — the runtime falls back to bare
   * `codex` on PATH). Forwarded as `--codex-binary` only when non-empty.
   * (The `--auth-mode` passthrough retired 2026-11-24 with the A04 login
   * face, #100: the shell no longer carries an authMode setting; the runtime
   * flag itself stays runtime-owned, settable via env/CLI only.)
   */
  codexBinaryPath: string;
  /**
   * Provider pass-through for the runtime child (0.2.0 parity: the vendored
   * main fed the decrypted settings credentials to the runtime through its
   * serve-entry env contract). LAZY: invoked at spawn time, AFTER
   * settings.prepareSecrets() has decrypted at-rest values (a construction-time
   * snapshot would capture ciphertext and fail the provider with 401).
   * Values travel ONLY in the child process environment - never logged.
   */
  provider: () => { apiKey: string; baseUrl: string; model: string; endpointFormat: string };
  /**
   * 批2-03（issue #14）壳↔runtime 密文桥：父子 IPC 消息 handler。在位时子进程
   * 以第 4 stdio 通道 'ipc' spawn（缺省保持原三通道，spawn 形态不变），本类只
   * 转发字节（红线不动：不解释消息语义，domain 原语由 handler 执行）；handler
   * 永不 throw（错误回包由桥 handler 自负），自身抛错按具名日志收敛。
   */
  onChildMessage?: (msg: unknown) => Promise<unknown>;
  /** Child process stderr sink; never receives the bearer token. */
  onLog(line: string): void;
}

/**
 * Minimal loopback HTTP client on `node:http`.
 *
 * WHY NOT `fetch`: inside the Electron main process the global fetch produced
 * hangs on plain loopback probes in this environment (the very first
 * `runtime.start()` never returned, so no window/bridge log ever appeared).
 * `node:http` has no proxy/dispatcher layer to surprise us and honours an
 * explicit socket timeout deterministically.
 */
function httpRequest(options: {
  port: number;
  path: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
}): Promise<{ ok: boolean; status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        path: options.path,
        method: options.method,
        headers: options.headers ?? {}
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          resolve({ ok: status >= 200 && status < 300, status, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', reject);
      }
    );
    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error(`loopback request timed out after ${options.timeoutMs}ms: ${options.method} ${options.path}`));
    });
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

/**
 * One runtime per data dir (the runtime itself asserts single-writer). The shell
 * must therefore never spawn a second instance for the same data dir.
 */
export class RuntimeSupervisor {
  private child: RuntimeChild | null = null;
  private port = 0;
  private token = '';
  private ready = false;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private consecutiveFailures = 0;
  private stopping = false;
  private readonly sseStreams = new Map<string, http.ClientRequest>();
  private readonly sseStopFlags = new Map<string, () => void>();

  constructor(private readonly options: SupervisorOptions) {}

  /** Resolved entry script, or null when the runtime build is absent. */
  private resolveEntry(): string | null {
    for (const candidate of DIST_ENTRY_CANDIDATES) {
      const abs = join(this.options.appRoot, candidate);
      if (existsSync(abs)) return abs;
    }
    return null;
  }

  baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  isReady(): boolean {
    return this.ready;
  }

  status(): { ready: boolean; port: number; pid: number | null } {
    return { ready: this.ready, port: this.port, pid: this.child?.pid ?? null };
  }

  /**
   * Start the runtime and wait for `/health`.
   * A boot failure walks the port range rather than giving up: the artifact
   * treated a busy port as a recoverable condition.
   */
  async start(): Promise<void> {
    if (this.child && this.ready) return;
    const entry = this.resolveEntry();
    if (!entry) {
      throw new RuntimeError(
        'runtime_not_found',
        `runtime entry not found under ${this.options.appRoot} (looked for ${DIST_ENTRY_CANDIDATES.join(', ')})`
      );
    }

    // Auth parity with the packaged shell (defect CD-2): the 0.2.0 artifact
    // launched the runtime with `--insecure` (no bearer token), so external
    // probes and the renderer could reach /v1/* directly. We reproduce that.
    // The runtime still binds 127.0.0.1 and keeps its own Host / DNS-rebinding
    // guard, and an operator can opt back into a token via settings.
    this.token = '';

    let lastError: unknown;
    for (let attempt = 0; attempt < PORT_FALLBACK_ATTEMPTS; attempt += 1) {
      const candidatePort = this.options.preferredPort + attempt;
      try {
        await this.spawnOnce(entry, candidatePort);
        this.port = candidatePort;
        this.ready = true;
        this.startWatchdog();
        this.options.onLog(`runtime ready on port ${candidatePort} (pid ${this.child?.pid ?? '?'})`);
        return;
      } catch (error) {
        lastError = error;
        await this.killChild();
      }
    }
    throw new RuntimeError(
      'runtime_unhealthy',
      `runtime failed to become healthy after ${PORT_FALLBACK_ATTEMPTS} port attempts`,
      lastError instanceof Error ? lastError.message : String(lastError)
    );
  }

  private async spawnOnce(entry: string, port: number): Promise<void> {
    const args = [
      entry,
      '--port',
      String(port),
      '--data-dir',
      this.options.dataDir,
      // A6: the runtime's own default ('auto') applies when the flag is absent;
      // pass the settings value through so the asking-policy gate honors it.
      ...(this.options.approvalPolicy ? ['--approval-policy', this.options.approvalPolicy] : []),
      // A04 登录面砍除（2026-11-24 #100）：--auth-mode 透传随 authMode 设置项
      // 退役（--codex-binary 属 ISSUES-05 codex 执行器通道，保留）。
      ...(this.options.codexBinaryPath ? ['--codex-binary', this.options.codexBinaryPath] : []),
      '--insecure'
    ];
    this.options.onLog(`spawn: about to spawn (port ${port})`);
    // Provider credentials reach the runtime through its serve-entry env
    // contract. Empty values are omitted (the runtime then keeps its own
    // defaults / reports delegate=stub honestly). NEVER logged.
    const providerEnv: Record<string, string> = {};
    const prov = this.options.provider();
    if (prov.apiKey) providerEnv.JUSCITE_API_KEY = prov.apiKey;
    if (prov.baseUrl) providerEnv.JUSCITE_BASE_URL = prov.baseUrl;
    if (prov.model) providerEnv.JUSCITE_MODEL = prov.model;
    if (prov.endpointFormat) providerEnv.JUSCITE_ENDPOINT_FORMAT = prov.endpointFormat;
    const child = spawn(process.execPath, args, {
      cwd: this.options.appRoot,
      // 批2-03: the 4th 'ipc' channel exists only when a bridge handler is
      // wired - standalone/dev spawns without one keep the exact 3-channel
      // stdio shape (bytes-only discipline: this class never reads messages).
      stdio: this.options.onChildMessage ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        // Electron-as-Node so a packaged Electron binary can run a plain script.
        ELECTRON_RUN_AS_NODE: '1',
        ...providerEnv
      }
    }) as RuntimeChild;
    this.options.onLog(`spawn: pid=${child.pid ?? 'none'}`);

    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    this.options.onLog('spawn: streams encoded');
    child.stdout.on('data', (chunk: string) => this.options.onLog(chunk.trimEnd()));
    child.stderr.on('data', (chunk: string) => this.options.onLog(chunk.trimEnd()));
    this.options.onLog('spawn: listeners attached');
    if (this.options.onChildMessage) {
      child.on('message', (msg: unknown) => {
        void Promise.resolve()
          .then(() => this.options.onChildMessage!(msg))
          .then((reply) => {
            if (reply !== null && reply !== undefined && child.connected) child.send(reply);
          })
          .catch((error) => {
            // A handler crash must never take the main process down; the
            // runtime side holds the TTL, so a dropped reply converges there.
            this.options.onLog(`runtime ipc handler failed: ${error instanceof Error ? error.message : String(error)}`);
          });
      });
    }
    child.on('exit', (code, signal) => {
      this.ready = false;
      if (!this.stopping) {
        this.options.onLog(`runtime exited (code=${code ?? 'null'} signal=${signal ?? 'null'})`);
      }
    });

    this.options.onLog('spawn: awaiting health');
    await this.waitForHealth(port, 30_000);
    this.options.onLog('spawn: health ok');
  }

  private async waitForHealth(port: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastError = '';
    while (Date.now() < deadline) {
      try {
        const res = await httpRequest({ port, path: '/health', method: 'GET', timeoutMs: 2_000 });
        if (res.ok) return;
        lastError = `HTTP ${res.status}`;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new RuntimeError('runtime_unhealthy', `health probe timed out on port ${port} (last: ${lastError})`);
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    this.consecutiveFailures = 0;
    this.watchdogTimer = setInterval(() => {
      void this.probeOnce();
    }, WATCHDOG_INTERVAL_MS);
  }

  private async probeOnce(): Promise<void> {
    if (this.stopping) return;
    try {
      const res = await httpRequest({ port: this.port, path: '/health', method: 'GET', timeoutMs: 4_000 });
      this.consecutiveFailures = res.ok ? 0 : this.consecutiveFailures + 1;
    } catch {
      this.consecutiveFailures += 1;
    }
    if (this.consecutiveFailures >= WATCHDOG_FAILURE_LIMIT) {
      this.options.onLog(`watchdog: ${this.consecutiveFailures} consecutive failures, restarting runtime`);
      this.consecutiveFailures = 0;
      try {
        await this.restart();
      } catch (error) {
        this.options.onLog(`watchdog restart failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
  }

  /** Serialized restart: the old child must release the port before respawn. */
  async restart(): Promise<void> {
    await this.killChild();
    this.ready = false;
    await this.start();
  }

  /** Renderer-facing `runtime:reconnect`. */
  async reconnect(): Promise<{ ready: boolean; port: number }> {
    await this.restart();
    return { ready: this.ready, port: this.port };
  }

  private async killChild(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.killed) return;
    await new Promise<void>((resolve) => {
      const done = (): void => resolve();
      child.once('exit', done);
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) child.kill('SIGKILL');
        done();
      }, 3_000).unref?.();
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.stopWatchdog();
    for (const req of this.sseStreams.values()) req.destroy();
    this.sseStreams.clear();
    this.sseStopFlags.clear();
    await this.killChild();
    this.ready = false;
  }

  /**
   * Generic HTTP proxy for `runtime:request`.
   *
   * Shape and timeouts mirror the artifact's `runtimeRequestViaHost`:
   *   - returns `{ ok, status, body: <raw text> }`
   *   - `Accept: application/json`, `Content-Type` only when a body is present
   *   - timeout 60s for POST, 15s otherwise
   *   - a failed GET retries ONCE after a runtime ensure (the artifact did the
   *     same, because a suspended runtime can answer late)
   * Non-2xx is NOT an exception: the renderer renders runtime error codes
   * itself, so collapsing them into a throw would lose the code.
   */
  async request(path: string, method: string, body?: string): Promise<RuntimeRequestResult> {
    if (!this.ready) {
      throw new RuntimeError('runtime_offline', 'runtime is not running');
    }
    const verb = (method || 'GET').toUpperCase();
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.token) headers['authorization'] = `Bearer ${this.token}`;
    const hasBody = body !== undefined && body !== null && body !== '';
    if (hasBody) headers['content-type'] = 'application/json';

    const send = (): Promise<RuntimeRequestResult> =>
      httpRequest({
        port: this.port,
        path,
        method: verb,
        headers,
        ...(hasBody ? { body: body as string } : {}),
        timeoutMs: verb === 'POST' ? 60_000 : 15_000
      });

    try {
      return await send();
    } catch (error) {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(verb)) throw error;
      // One retry, same discipline as the artifact.
      return send();
    }
  }

  /**
   * `runtime:sse:start` — subscribe a thread's event stream and hand frames to
   * the caller. Replay is the runtime's job (`since_seq` / Last-Event-ID); the
   * shell must not dedupe or reorder.
   */
  async startSse(
    streamId: string,
    threadId: string,
    sinceSeq: number | undefined,
    handlers: SseHandlers
  ): Promise<void> {
    this.stopSse(streamId);
    if (!this.ready) {
      handlers.onError(new RuntimeError('runtime_offline', 'runtime is not running'));
      return;
    }

    const query = sinceSeq !== undefined && Number.isFinite(sinceSeq) ? `?since_seq=${Math.trunc(sinceSeq)}` : '';
    const path = `/v1/threads/${encodeURIComponent(threadId)}/events${query}`;
    const headers: Record<string, string> = { accept: 'text/event-stream' };
    if (this.token) headers['authorization'] = `Bearer ${this.token}`;

    let closedByUs = false;
    // PIT #82 (RV-35): per-connection cleanup, guarded by instance identity -
    // the two maps drop their entries only while they still point at THIS
    // connection, so a same-id re-subscribe's younger request survives the
    // elder connection's late callbacks, and a natural EOF/error no longer
    // strands its stop flag (stopSse could never reach that delete once the
    // stream entry was gone).
    const stopFlag = (): void => {
      closedByUs = true;
    };
    const finish = (): void => {
      if (this.sseStreams.get(streamId) !== req) return;
      this.sseStreams.delete(streamId);
      this.sseStopFlags.delete(streamId);
    };
    const req = http.request(
      { host: '127.0.0.1', port: this.port, path, method: 'GET', headers },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          finish();
          handlers.onError(
            new RuntimeError('runtime_unhealthy', `SSE refused with HTTP ${status} for thread ${threadId}`)
          );
          // PIT #82: an undrained refused response keeps the socket captive -
          // resume (discard the body) so the connection is freed; late socket
          // faults during the drain are stream noise after a start that
          // already reported by name.
          res.resume();
          res.on('error', () => {});
          return;
        }
        let buffer = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buffer += chunk.replace(/\r\n/g, '\n');
          let boundary = buffer.indexOf('\n\n');
          while (boundary >= 0) {
            const rawFrame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const frame = parseSseFrame(rawFrame);
            if (frame) handlers.onEvent(frame);
            boundary = buffer.indexOf('\n\n');
          }
        });
        res.on('end', () => {
          finish();
          handlers.onEnd();
        });
        res.on('error', (error) => {
          finish();
          if (closedByUs) handlers.onEnd();
          else handlers.onError(new RuntimeError('runtime_offline', `SSE stream failed: ${error.message}`));
        });
      }
    );
    req.on('error', (error) => {
      finish();
      if (closedByUs) handlers.onEnd();
      else handlers.onError(new RuntimeError('runtime_offline', `SSE request failed: ${error.message}`));
    });
    this.sseStreams.set(streamId, req);
    this.sseStopFlags.set(streamId, stopFlag);
    req.end();
  }

  stopSse(streamId: string): boolean {
    const req = this.sseStreams.get(streamId);
    const flag = this.sseStopFlags.get(streamId);
    // PIT #82: the flag never outlives a stop - stopSse clears it even when
    // the stream entry is already gone (nothing-to-stop face stays `false`,
    // but no closure is stranded forever).
    this.sseStopFlags.delete(streamId);
    flag?.();
    if (!req) return false;
    req.destroy();
    this.sseStreams.delete(streamId);
    return true;
  }

  /** App quit path. */
  async dispose(): Promise<void> {
    await this.stop();
    void app;
  }
}

/** Parse one SSE frame (`id:` / `event:` / `data:` lines); null when dataless. */
export function parseSseFrame(raw: string): { id?: string; event?: string; data: string } | null {
  let id: string | undefined;
  let event: string | undefined;
  const dataParts: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'id') id = value;
    else if (field === 'event') event = value;
    else if (field === 'data') dataParts.push(value);
  }
  if (dataParts.length === 0) return null;
  return {
    ...(id === undefined ? {} : { id }),
    ...(event === undefined ? {} : { event }),
    data: dataParts.join('\n')
  };
}
