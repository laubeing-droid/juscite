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
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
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
  status: number;
  /** Parsed JSON when the runtime answered JSON, otherwise raw text. */
  body: unknown;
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
  /** Child process stderr sink; never receives the bearer token. */
  onLog(line: string): void;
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
  private readonly sseStreams = new Map<string, AbortController>();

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

    // Ephemeral per-boot bearer token: generated here and handed to the child
    // through the environment so the shell never needs to parse child stdout.
    // (The runtime also supports JUSCITE_RUNTIME_TOKEN from its own env; we do
    // not read any .env file.)
    this.token = randomBytes(24).toString('base64url');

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
    const args = [entry, '--port', String(port), '--data-dir', this.options.dataDir];
    const child = spawn(process.execPath, args, {
      cwd: this.options.appRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        JUSCITE_RUNTIME_TOKEN: this.token,
        // Electron-as-Node so a packaged Electron binary can run a plain script.
        ELECTRON_RUN_AS_NODE: '1'
      }
    }) as RuntimeChild;

    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.options.onLog(chunk.trimEnd()));
    child.stderr.on('data', (chunk: string) => this.options.onLog(chunk.trimEnd()));
    child.on('exit', (code, signal) => {
      this.ready = false;
      if (!this.stopping) {
        this.options.onLog(`runtime exited (code=${code ?? 'null'} signal=${signal ?? 'null'})`);
      }
    });

    await this.waitForHealth(port, 30_000);
  }

  private async waitForHealth(port: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`, {
          signal: AbortSignal.timeout(2_000)
        });
        if (res.ok) return;
      } catch {
        // not up yet
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new RuntimeError('runtime_unhealthy', `health probe timed out on port ${port}`);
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
      const res = await fetch(`${this.baseUrl()}/health`, { signal: AbortSignal.timeout(4_000) });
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
    for (const controller of this.sseStreams.values()) controller.abort();
    this.sseStreams.clear();
    await this.killChild();
    this.ready = false;
  }

  /**
   * Generic HTTP proxy for `runtime:request`. Returns the status and parsed
   * body instead of throwing on non-2xx: the renderer renders runtime error
   * codes itself, and collapsing them into an exception would lose the code.
   */
  async request(path: string, method: string, body?: string): Promise<RuntimeRequestResult> {
    if (!this.ready) {
      throw new RuntimeError('runtime_offline', 'runtime is not running');
    }
    const headers: Record<string, string> = { authorization: `Bearer ${this.token}` };
    if (body !== undefined && body !== null && body !== '') {
      headers['content-type'] = 'application/json';
    }
    const res = await fetch(`${this.baseUrl()}${path}`, {
      method,
      headers,
      ...(body === undefined || body === null || body === '' ? {} : { body }),
      signal: AbortSignal.timeout(120_000)
    });
    if (res.status === 401 || res.status === 403) {
      throw new RuntimeError('runtime_auth_required', `runtime rejected the shell token (${res.status})`);
    }
    const text = await res.text();
    let parsed: unknown = text;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: res.status, body: parsed };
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
    const controller = new AbortController();
    this.sseStreams.set(streamId, controller);

    const url = new URL(`${this.baseUrl()}/v1/threads/${encodeURIComponent(threadId)}/events`);
    if (sinceSeq !== undefined && Number.isFinite(sinceSeq)) {
      url.searchParams.set('since_seq', String(Math.trunc(sinceSeq)));
    }

    void (async () => {
      try {
        const res = await fetch(url, {
          headers: {
            authorization: `Bearer ${this.token}`,
            accept: 'text/event-stream'
          },
          signal: controller.signal
        });
        if (!res.ok || !res.body) {
          handlers.onError(
            new RuntimeError('runtime_unhealthy', `SSE refused with HTTP ${res.status} for thread ${threadId}`)
          );
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          // SSE frames are separated by a blank line; \r\n is normalized first.
          buffer = buffer.replace(/\r\n/g, '\n');
          let boundary = buffer.indexOf('\n\n');
          while (boundary >= 0) {
            const rawFrame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const frame = parseSseFrame(rawFrame);
            if (frame) handlers.onEvent(frame);
            boundary = buffer.indexOf('\n\n');
          }
        }
        handlers.onEnd();
      } catch (error) {
        if (controller.signal.aborted) {
          handlers.onEnd();
          return;
        }
        handlers.onError(
          new RuntimeError(
            'runtime_offline',
            `SSE stream failed: ${error instanceof Error ? error.message : String(error)}`
          )
        );
      } finally {
        this.sseStreams.delete(streamId);
      }
    })();
  }

  stopSse(streamId: string): boolean {
    const controller = this.sseStreams.get(streamId);
    if (!controller) return false;
    controller.abort();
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
