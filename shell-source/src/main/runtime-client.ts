import { randomUUID } from 'node:crypto';
/**
 * Runtime supervisor: the shell's ONLY business path.
 *
 * Reversed behavior from the 0.2.0 artifact:
 *   - the shell spawns the runtime as a child (`process.execPath` + a JS entry,
 *     i.e. Electron-as-Node) and supervises it
 *   - entry candidates start with packaged `juscite/boot/serve-entry.js`, then `juscite/dist/cli/serve-entry.js`,
 *     `juscite/dist/cli/serve.js`
 *   - default port 8899, retired port 7878 upgraded away
 *   - watchdog tick 15s; three consecutive unhealthy probes restart the child
 *   - readiness: the child's own `JUSCITE_READY` stdout line names the bound
 *     port (serve-entry writes it in its listen callback); we accept a READY
 *     only from the CURRENT child instance and then run one attributed /health
 *     against that port (#165 S1: a foreign responder on the preferred port can
 *     no longer be mistaken for our runtime - the old loop only checked "some
 *     HTTP 2xx on some port")
 *   - port fallback: the preferred port is tried once; only a NAMED port
 *     conflict (child reported a listen failure) triggers ONE fallback bind on
 *     an OS-assigned port (`--port 0`), all inside one shared startup budget
 *     (the old loop spawned up to 50 candidates × 30s health waits each)
 *   - start / click-reconnect / watchdog restart share ONE in-flight boot
 *     promise, so a recovery window can never create two runtime instances
 *   - every renderer business call goes through `runtime:request` -> HTTP
 *
 * ARCHITECTURE RED LINE (总纲 1): nothing business-shaped may live here. This
 * file may not import a store, query SQLite, or interpret domain payloads. It
 * moves bytes between the renderer and the runtime and reports named failures.
 */
import { app } from 'electron';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { RuntimeCrashNotice } from '../shared/channels.js';
import { detectSystemProxy } from './system-proxy.js';
import { REDACTED_SECRET } from '../shared/secret-redaction.js';
import { validateBaseUrl, validateModelId } from '../shared/byok-validation.js';

/** Child with piped stdout/stderr and an ignored stdin (matches `spawn` opts). */
type RuntimeChild = ChildProcessByStdio<null, Readable, Readable>;

/** Packaged boot first; the two original compiler entries remain compatibility fallbacks. */
export const DIST_ENTRY_CANDIDATES = ['juscite/boot/serve-entry.js', 'juscite/dist/cli/serve-entry.js', 'juscite/dist/cli/serve.js'] as const;

/** Watchdog cadence, verified from the artifact (CHILD_WATCHDOG_INTERVAL_MS). */
export const WATCHDOG_INTERVAL_MS = 15_000;
/** Restart after this many consecutive unhealthy probes. */
export const WATCHDOG_FAILURE_LIMIT = 3;
/**
 * Shared startup budget (#165 S1): the WHOLE boot - preferred-port attempt plus
 * the single fallback bind - must converge inside this window or fail by name.
 * The acceptance matrix names a nominal 10s budget for "available or named
 * failure"; the renderer's own probe loop keeps retrying afterwards.
 */
export const STARTUP_BUDGET_MS = 10_000;
/**
 * #192: a loaded machine's FIRST boot can exceed one budget before READY
 * (baseline 2026-12-26: 15.2s / 19.2s READY vs the 10s budget; the warm
 * respawn after that failure converged in <1s). The supervisor therefore
 * retries the preferred-port spawn ONCE with a fresh budget when an attempt
 * dies by startup timeout with NO READY line observed - the start-failed
 * watchdog fallback that keeps a slow-but-healthy boot from going lifetime
 * offline. Bounded on purpose: crashes, port conflicts, cancellations and
 * "READY seen but /health never passed" faces stay terminal, by name.
 */
export const STARTUP_BOOT_ATTEMPTS = 2;
/** Owned P disposers may gracefully close review panels (up to 6s) and KS (5s). */
export const SHUTDOWN_GRACE_MS = 15_000;

export type RuntimeErrorCode =
  | 'runtime_offline'
  | 'runtime_maintenance'
  | 'runtime_unhealthy'
  | 'runtime_auth_required'
  | 'runtime_config_mismatch'
  | 'runtime_not_found'
  /** Child exited before READY (crash/ABI failure) - reason carries code+signal. */
  | 'runtime_child_exit'
  /** Preferred port AND the one fallback bind both failed on a busy/conflicted port. */
  | 'runtime_port_conflict'
  /** No READY line / no passing /health within the shared startup budget. */
  | 'runtime_startup_timeout';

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
  /** Packaged private Node channel; absent only for legacy/dev callers. */
  nodeExecutable?: string;
  officePython?: string;
  pluginsManifestPath?: () => string;
  /** The public engine uses this channel only for its bundled PDF font. */
  anonymizerReleaseChannel?: () => string | undefined;
  mcpConfigurationPath?: () => string;
  /** Native recovery marker is an execution lock, never a second runtime state. */
  maintenanceBlocked?: () => boolean;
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
   * #165 S2 退役注记：codexBinaryPath/`--codex-binary` 透传随 codex
   * app-server 执行器通道退役（生产 CLI 只有 Pi）。`settings.agents.juscite
   * .codexBinaryPath` 字段仍在设置文档形状里（renderer 契约面），壳不再读取
   * 亦不再转发。`--auth-mode` 透传已于 2026-11-24 随 A04 登录面砍除（#100）。
   */
  /**
   * Provider pass-through for the runtime child (0.2.0 parity: the vendored
   * main fed the decrypted settings credentials to the runtime through its
   * serve-entry env contract). LAZY: invoked at spawn time, AFTER
   * settings.prepareSecrets() has decrypted at-rest values (a construction-time
   * snapshot would capture ciphertext and fail the provider with 401).
   * Values travel ONLY in the child process environment - never logged.
   */
  provider: () => { apiKey: string; baseUrl: string; model: string; endpointFormat: string; profileId?: string; models?: string[]; imageInput?: boolean; searchMode?: string; pricing?: string };
  /**
   * 批2-03（issue #14）壳↔runtime 密文桥：父子 IPC 消息 handler。在位时子进程
   * 以第 4 stdio 通道 'ipc' spawn（缺省保持原三通道，spawn 形态不变），本类只
   * 转发字节（红线不动：不解释消息语义，domain 原语由 handler 执行）；handler
   * 永不 throw（错误回包由桥 handler 自负），自身抛错按具名日志收敛。
   */
  onChildMessage?: (msg: unknown) => Promise<unknown>;
  /** Child process stderr sink; never receives the bearer token. */
  onLog(line: string): void;
  onRuntimeCrashes?(notices: RuntimeCrashNotice[]): void;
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
export function httpRequest(options: {
  port: number;
  path: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs: number;
  signal?: AbortSignal;
  bodyEncoding?: 'base64';
  onSetCookie?: (cookies: string[]) => void;
}): Promise<{ ok: boolean; status: number; body: string; contentType?: string; filename?: string }> {
  return new Promise((resolve, reject) => {
    const payload = options.body !== undefined
      ? (Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body, 'utf8'))
      : undefined;
    const headers: Record<string, string> = {};
    if (options.headers) {
      for (const [key, value] of Object.entries(options.headers)) {
        const lower = key.toLowerCase();
        if (payload !== undefined && (lower === 'content-length' || lower === 'transfer-encoding')) continue;
        headers[key] = value;
      }
    }
    if (payload !== undefined) {
      // #200: 写体必须显式声明 Content-Length —— 缺省时 node:http 自动转
      // `Transfer-Encoding: chunked`，而运行时窄档 JSON 写策略
      // （readBodyWithPolicy allowTransferEncoding:false）见 TE 即 413
      // body_too_large，与体积无关。单次 UTF-8 编码并剔除任意大小写同名头，
      // 保证声明长度与实际落线字节逐字节一致。
      headers['content-length'] = String(payload.byteLength);
    }
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        path: options.path,
        method: options.method,
        headers,
        signal: options.signal
      },
      (res) => {
        if (res.headers['set-cookie']) options.onSetCookie?.(res.headers['set-cookie']);
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          const bytes = Buffer.concat(chunks);
          resolve({ ok: status >= 200 && status < 300, status, body: bytes.toString(options.bodyEncoding || 'utf8'),
            ...(options.bodyEncoding ? { contentType: res.headers['content-type'] || 'application/octet-stream', filename: /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '')?.[1] } : {}) });
        });
        res.on('error', reject);
      }
    );
    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error(`loopback request timed out after ${options.timeoutMs}ms: ${options.method} ${options.path}`));
    });
    req.on('error', reject);
    if (payload !== undefined) req.end(payload);
    else req.end();
  });
}

/**
 * One runtime per data dir (the runtime itself asserts single-writer). The shell
 * must therefore never spawn a second instance for the same data dir.
 */
export class RuntimeSupervisor {
  protectionConfigured(): boolean {
    try { lstatSync(join(this.options.dataDir, 'access-protection', 'account.json')); return true; }
    catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
  }

  processId(): number | undefined { return this.child?.pid; }

  async checkAccess(stepUp = false): Promise<{ ok: boolean; error?: string }> {
    if (!this.protectionConfigured()) return { ok: true };
    if (!this.ready) return { ok: false, error: 'access_protection_unavailable' };
    try {
      const response = await httpRequest({ port: this.port, path: '/v1/dsh/plugin-api/api/juscite-workspace/access/authorize', method: 'GET', timeoutMs: 15000,
        headers: { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(this.accessCookie ? { cookie: this.accessCookie } : {}), ...(stepUp ? { 'x-juscite-step-up': '1' } : {}) } });
      const result = JSON.parse(response.body) as { ok?: boolean; error?: string };
      return response.ok && result.ok === true ? { ok: true } : { ok: false, error: result.error || 'access_protection_unavailable' };
    } catch { return { ok: false, error: 'access_protection_unavailable' }; }
  }
  private child: RuntimeChild | null = null;
  private port = 0;
  private token = '';
  private accessCookie = '';
  private ready = false;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private consecutiveFailures = 0;
  private stopping = false;
  private stopEpoch = 0;
  private shutdown: Promise<void> | null = null;
  private retiring: Promise<void> | null = null;
  private maintenancePaused = false;
  /**
   * #165 S1: the single in-flight boot promise shared by `start()`, the
   * renderer-facing `reconnect()` and the watchdog `restart()`. While it is
   * pending, every caller joins the SAME spawn - a recovery window can never
   * create a second runtime instance for the same data dir.
   */
  private bootPromise: Promise<void> | null = null;
  /** Bumped on every successful child boot; lets callers tell runtime generations apart. */
  private generation = 0;
  /** P13-W37 (A1038): aborts only the active spawn generation so a later retry succeeds. */
  private bootAbortController: AbortController | null = null;
  /** P13-W37 (A1038): actual package version reported in JUSCITE_READY (empty => '未报告'). */
  private runtimeVersionValue = '';
  /** P13-W37 (K0241): last explicit health probe outcome (never fabricated availability history). */
  private lastProbeResult: { ok: boolean; at: string; code?: string } | null = null;
  private imaEnvironment?: () => NodeJS.ProcessEnv;
  setImaEnvironment(read: () => NodeJS.ProcessEnv): void { this.imaEnvironment=read; }
  /** Last named boot failure (kept for `status()` / reconnect diagnostics). */
  private lastError = '';
  private readonly sseStreams = new Map<string, http.ClientRequest>();
  private readonly sseStopFlags = new Map<string, () => void>();

  private readonly crashBursts = new Map<string, RuntimeCrashNotice & { startedAt: number }>();

  constructor(private readonly options: SupervisorOptions) {}

  runtimeCrashNotices(): RuntimeCrashNotice[] {
    return [...this.crashBursts.values()].map(({ key, category, exitCode, count }) => ({ key, category, exitCode, count }));
  }

  private recordCrash(category: RuntimeCrashNotice['category'], exitCode: string): void {
    const now = Date.now();
    for (const [key, burst] of this.crashBursts) {
      if (now - burst.startedAt >= 60_000) this.crashBursts.delete(key);
    }
    const key = `${category}:${exitCode}`;
    const burst = this.crashBursts.get(key);
    if (burst) burst.count += 1;
    else this.crashBursts.set(key, { key, category, exitCode, count: 1, startedAt: now });
    this.options.onRuntimeCrashes?.(this.runtimeCrashNotices());
  }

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

  /** Monotonic runtime generation (successful boots only). */
  currentGeneration(): number {
    return this.generation;
  }

  /** Actual runtime version from the latest JUSCITE_READY payload, or '未报告'. */
  runtimeVersion(): string {
    return this.runtimeVersionValue || '未报告';
  }

  /** Last health probe outcome recorded by reconnect/probe (null if unprobed). */
  lastHealthProbe(): { ok: boolean; at: string; code?: string } | null {
    return this.lastProbeResult ? { ...this.lastProbeResult } : null;
  }

  /** P13-W37 (A1038): abort only the current boot spawn generation; later start/retry succeeds. */
  cancelCurrentGeneration(): boolean {
    const controller = this.bootAbortController;
    if (!controller || controller.signal.aborted) return false;
    controller.abort();
    return true;
  }

  status(): { ready: boolean; port: number; pid: number | null; generation: number; lastError: string } {
    return { ready: this.ready, port: this.port, pid: this.child?.pid ?? null, generation: this.generation, lastError: this.lastError };
  }

  /**
   * Start the runtime and wait for its OWN `JUSCITE_READY` line plus one
   * attributed `/health` on the port that line reports. Idempotent and
   * single-flight: concurrent callers share one boot.
   */
  async start(): Promise<void> {
    this.assertCanStart();
    return this.startOwned();
  }

  private assertCanStart(): void {
    if (this.maintenancePaused || this.options.maintenanceBlocked?.()) throw new RuntimeError('runtime_maintenance', '备份恢复尚未结束，运行时保持停止。');
  }

  private async startOwned(): Promise<void> {
    const epoch = this.stopEpoch;
    if (this.shutdown) await this.shutdown;
    if (epoch !== this.stopEpoch) throw new RuntimeError('runtime_offline', '运行时已停止');
    if (this.child && this.ready && this.child.exitCode === null && this.child.signalCode === null) return;
    if (this.bootPromise) return this.bootPromise;
    this.bootPromise = this.bootOnce().finally(() => {
      this.bootPromise = null;
    });
    return this.bootPromise;
  }

  /**
   * One boot attempt inside the shared startup budget: preferred port first;
   * only a NAMED port conflict gets ONE fallback bind on an OS-assigned port
   * (`--port 0`, actual port read back from the READY line). Any other failure
   * (missing entry, crash, ABI failure, health never passing) reports by name
   * without walking a port range. #192: a preferred-port attempt that dies by
   * startup timeout with NO READY line observed gets ONE retry with a fresh
   * budget before that named failure - a loaded machine's first boot can
   * exceed one budget (measured 15-19s READY) while a warm respawn converges
   * fast, and without the retry the shell used to retire a child that was
   * seconds from READY and stay offline for the whole session.
   */
  private async bootOnce(): Promise<void> {
    if (this.options.nodeExecutable && !existsSync(this.options.nodeExecutable)) {
      throw new RuntimeError('runtime_not_found', 'private Node runtime not found; repair the application package');
    }
    const entry = this.resolveEntry();
    if (!entry) {
      this.lastError = 'runtime entry not found';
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
    this.stopping = false;
    this.runtimeVersionValue = '';

    const bootController = new AbortController();
    this.bootAbortController = bootController;
    let deadline = Date.now() + STARTUP_BUDGET_MS;
    let preferredError: RuntimeError | null = null;
    let attempts = 0;
    while (true) {
      attempts += 1;
      try {
        await this.spawnOnce(entry, this.options.preferredPort, deadline, bootController.signal);
        this.markReady(`port ${this.options.preferredPort}`);
        return;
      } catch (error) {
        preferredError = error instanceof RuntimeError ? error : this.toRuntimeError(error);
        await this.killChild();
        // #192: ONE bounded retry for the slow-cold-start face only - the child
        // was alive but never reached READY inside the budget. Crashes, port
        // conflicts, cancellations, stops and "READY seen but /health never
        // passed" faces are terminal, by name (a crash retry loop would spin;
        // the watchdog owns recovery once a generation has gone ready).
        if (
          preferredError.code === 'runtime_startup_timeout' &&
          (preferredError.detail as { readyObserved?: boolean } | undefined)?.readyObserved !== true &&
          !this.stopping &&
          !bootController.signal.aborted &&
          attempts < STARTUP_BOOT_ATTEMPTS
        ) {
          this.options.onLog(
            `runtime boot: no READY within the ${STARTUP_BUDGET_MS}ms budget (attempt ${attempts}/${STARTUP_BOOT_ATTEMPTS}); ` +
              'retrying with a fresh budget - a loaded first boot can exceed one budget while a warm respawn converges fast'
          );
          deadline = Date.now() + STARTUP_BUDGET_MS;
          continue;
        }
        // A fallback bind only makes sense when the preferred port itself is
        // taken; crashes / exhausted startup timeouts / missing entries /
        // cancellations are terminal, by name.
        if (this.stopping || bootController.signal.aborted || preferredError.code !== 'runtime_port_conflict' || Date.now() >= deadline) {
          this.lastError = preferredError.message;
          throw preferredError;
        }
        this.options.onLog(`runtime boot: preferred port ${this.options.preferredPort} conflicted; trying ONE fallback bind (OS-assigned) within the same budget`);
        break;
      }
    }

    try {
      await this.spawnOnce(entry, 0, deadline, bootController.signal);
      this.markReady(`fallback port (requested 0, bound ${this.port})`);
    } catch (error) {
      const fallbackError = error instanceof RuntimeError ? error : this.toRuntimeError(error);
      await this.killChild();
      if (bootController.signal.aborted) {
        this.lastError = fallbackError.message;
        throw fallbackError;
      }
      this.lastError = `preferred: ${preferredError.message}; fallback: ${fallbackError.message}`;
      throw new RuntimeError(
        'runtime_port_conflict',
        `runtime_port_conflict: preferred port ${this.options.preferredPort} and the single fallback bind both failed within the ${STARTUP_BUDGET_MS}ms startup budget; ` +
          `preferred: ${preferredError.message}; fallback: ${fallbackError.message}`
      );
    } finally {
      if (this.bootAbortController === bootController) this.bootAbortController = null;
    }
  }

  private toRuntimeError(error: unknown): RuntimeError {
    return error instanceof RuntimeError
      ? error
      : new RuntimeError('runtime_child_exit', `runtime_child_exit: ${error instanceof Error ? error.message : String(error)}`);
  }

  private markReady(where: string): void {
    if (this.stopping || !this.child) throw new RuntimeError('runtime_offline', '运行时已停止');
    this.ready = true;
    if (this.crashBursts.size) {
      this.crashBursts.clear();
      this.options.onRuntimeCrashes?.([]);
    }
    this.generation += 1;
    this.startWatchdog();
    this.options.onLog(
      `runtime ready (generation ${this.generation}) on ${where} (pid ${this.child?.pid ?? '?'})`
    );
  }

  /**
   * Spawn one child and settle the boot by racing, inside the shared budget:
   *   - the child's `JUSCITE_READY {…}` stdout line (accepted only from THIS
   *     child instance - the closure binds the listeners to this spawn), then
   *     one attributed /health poll loop on the port that line reported;
   *   - the child's exit/error - which settles IMMEDIATELY with a named reason
   *     (the old code kept polling health for the full 30s after a秒崩);
   *   - the budget deadline.
   */
  private spawnOnce(entry: string, port: number, deadline: number, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new RuntimeError('runtime_offline', 'runtime_boot_canceled'));
        return;
      }
      const args = [
        entry,
        '--port',
        String(port),
        '--data-dir',
        this.options.dataDir,
        // A6: the runtime's own default ('auto') applies when the flag is absent;
        // pass the settings value through so the asking-policy gate honors it.
        ...(this.options.approvalPolicy ? ['--approval-policy', this.options.approvalPolicy] : []),
        // #165 S2：--codex-binary 透传随 codex 执行器通道退役（--auth-mode 已
        // 于 2026-11-24 随 A04 登录面砍除，#100）。
        '--insecure'
      ];
      this.options.onLog(`spawn: about to spawn (port ${port})`);
      // Provider credentials reach the runtime through its serve-entry env
      // contract. Empty values are omitted (the runtime then reports the named
      // unconfigured face honestly). NEVER logged.
      const providerEnv: Record<string, string> = {};
      if (this.options.officePython) providerEnv.JUSCITE_OFFICE_PYTHON = this.options.officePython;
      const prov = this.options.provider?.() ?? {};
      // P14-W63 (A1006 / K0285): Validate non-empty baseUrl/model via shared rules (no org-key fallback).
      if (typeof prov.baseUrl === 'string' && prov.baseUrl.trim()) {
        const urlMode = prov.profileId === 'ollama' ? 'ollama' : 'remote';
        const urlCheck = validateBaseUrl(prov.baseUrl, urlMode);
        if (!urlCheck.valid) {
          throw new Error(`byok_invalid_base_url: ${urlCheck.why}`);
        }
      }
      if (typeof prov.model === 'string' && prov.model.trim()) {
        const modelCheck = validateModelId(prov.model, { provider: prov.profileId });
        if (!modelCheck.valid) {
          throw new Error(`byok_invalid_model_id: ${modelCheck.why}`);
        }
      }
      providerEnv.JUSCITE_IMAGE_INPUT = prov.imageInput === true ? '1' : '0';
      providerEnv.JUSCITE_API_KEY = typeof prov.baseUrl === 'string' && prov.baseUrl.trim() ? prov.apiKey || '' : '';
      providerEnv.DEEPSEEK_API_KEY = '';
      providerEnv.JUSCITE_BASE_URL = prov.baseUrl || '';
      providerEnv.JUSCITE_MODEL = prov.model || '';
      providerEnv.JUSCITE_ENDPOINT_FORMAT = prov.endpointFormat || '';
      providerEnv.JUSCITE_MODEL_PROFILE_ID = prov.profileId || '';
      if (prov.models) providerEnv.JUSCITE_MODEL_PROFILE_MODELS = prov.models.join('\n');
      // P05-W21（A0625）：网络搜索档位（Off 缺省；provider-native/existing-tool）。
      providerEnv.JUSCITE_SEARCH_MODE = prov.searchMode || '';
      providerEnv.JUSCITE_MODEL_PRICING = prov.pricing || '';
      const manifestPath = this.options.pluginsManifestPath?.();
      if (manifestPath) providerEnv.JUSCITE_PLUGINS_MANIFEST = manifestPath;
      providerEnv.LCA_RELEASE_CHANNEL = this.options.anonymizerReleaseChannel?.() || '';
      if (this.options.mcpConfigurationPath) providerEnv.JUSCITE_MCP_CONFIG = this.options.mcpConfigurationPath();
      const childEnv = { ...process.env };
      for (const key of Object.keys(childEnv)) if (/^JUSCITE_(SECRET_IMA_|IMA_BINDING$)/i.test(key)) delete childEnv[key];
      const proxyKeys = ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY'] as const;
      for (const key of proxyKeys) {
        if (!childEnv[key]?.trim()) delete childEnv[key];
      }
      const explicitProxy = proxyKeys.some((key) => childEnv[key]);
      const systemProxy = explicitProxy ? null : detectSystemProxy();
      if (explicitProxy || systemProxy) {
        const bypass = childEnv.no_proxy || childEnv.NO_PROXY;
        const noProxy = [bypass, systemProxy?.NO_PROXY, 'localhost,127.0.0.1,::1,[::1]'].filter(Boolean).join(',');
        delete childEnv.no_proxy;
        Object.assign(childEnv, systemProxy, { NO_PROXY: noProxy, NODE_USE_ENV_PROXY: '1' });
      }
      const proxyCredentials = proxyKeys.flatMap((key) => {
        const value = childEnv[key];
        if (!value) return [];
        const userinfo = /^[a-z][a-z\d+.-]*:\/\/([^/\s?#]+@)/i.exec(value)?.[1];
        return userinfo ? [{ value, userinfo }] : [];
      });
      const redactProxy = (message: string): string => {
        for (const { value, userinfo } of proxyCredentials) {
          message = message.replaceAll(value, value.replace(userinfo, REDACTED_SECRET + '@'))
            .replaceAll(userinfo.slice(0, -1), REDACTED_SECRET);
        }
        return message;
      };
      if (this.stopping) {
        reject(new RuntimeError('runtime_offline', '运行时已停止'));
        return;
      }
      let child: RuntimeChild;
      try {
        child = spawn(this.options.nodeExecutable || process.execPath, args, {
          cwd: this.options.appRoot,
          // 批2-03: the 4th 'ipc' channel exists only when a bridge handler is
          // wired - standalone/dev spawns without one keep the exact 3-channel
          // stdio shape (bytes-only discipline: this class never reads messages).
          stdio: this.options.onChildMessage ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          env: {
            ...childEnv,
            // Electron-as-Node so a packaged Electron binary can run a plain script.
            ELECTRON_RUN_AS_NODE: this.options.nodeExecutable ? undefined : '1',
            // Shell settings are the authority; never read a neighboring development .env.
            JUSCITE_SKIP_LOCAL_ENV: '1',
            ...providerEnv,
            ...this.imaEnvironment?.()
          }
        }) as RuntimeChild;
      } catch (error) {
        reject(new RuntimeError('runtime_child_exit', `runtime_child_exit: spawn failed: ${redactProxy(error instanceof Error ? error.message : String(error))}`));
        return;
      }
      this.options.onLog(`spawn: pid=${child.pid ?? 'none'}`);

      this.child = child;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      this.options.onLog('spawn: streams encoded');

      let settled = false;
      let stderrTail: string[] = [];
      // In an authenticated proxy session, a credential may span stream chunks.
      // Wait for a complete diagnostic line before logging or retaining it.
      const buffers = { stdout: '', stderr: '' };
      const logOutput = (stream: keyof typeof buffers, chunk: string, flush = false): void => {
        if (!proxyCredentials.length && flush) return;
        if (proxyCredentials.length) {
          const pending = buffers[stream] + chunk;
          const end = flush ? pending.length : pending.lastIndexOf('\n') + 1;
          buffers[stream] = pending.slice(end);
          chunk = pending.slice(0, end);
          if (!chunk) return;
        }
        const safe = redactProxy(chunk);
        this.options.onLog(safe.trimEnd());
        if (stream === 'stderr') {
          for (const line of safe.split('\n')) {
            const trimmed = line.trim();
            if (trimmed) stderrTail.push(trimmed);
          }
          if (stderrTail.length > 20) stderrTail = stderrTail.slice(-20);
        }
      };
      let readyPort: number | null = null;
      let healthTimer: NodeJS.Timeout | null = null;
      let stdoutBuf = '';
      let lastHealthNote = '';

      const finish = (error?: RuntimeError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(budgetTimer);
        if (healthTimer) clearInterval(healthTimer);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve();
      };
      const onAbort = (): void => {
        this.options.onLog(`spawn: generation canceled by caller (pid=${child.pid ?? 'none'})`);
        try {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
        } catch { /* child already exited */ }
        finish(new RuntimeError('runtime_offline', 'runtime_boot_canceled'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const lastStderr = (): string => {
        const line = stderrTail[stderrTail.length - 1];
        return line ? `; last stderr: ${line.slice(0, 200)}` : '';
      };

      const budgetTimer = setTimeout(() => {
        finish(
          new RuntimeError(
            'runtime_startup_timeout',
            `runtime_startup_timeout: no ${readyPort === null ? 'READY line' : 'passing /health'} ` +
              `within the remaining startup budget (requested port ${port}${readyPort !== null ? `, READY reported ${readyPort}` : ''})` +
              `${readyPort !== null && lastHealthNote ? ` (health: ${lastHealthNote})` : ''}${lastStderr()}`,
            // #192: lets bootOnce tell the slow-cold-start face (no READY ever
            // seen - retryable) apart from "READY seen but /health never
            // passed" (terminal; the child is up, a respawn would just repeat
            // the same health answer).
            { readyObserved: readyPort !== null }
          )
        );
      }, Math.max(1, deadline - Date.now()));

      child.on('error', (error) => {
        finish(new RuntimeError('runtime_child_exit', `runtime_child_exit: spawn error: ${redactProxy(error.message)}`));
      });
      child.on('exit', (code, signal) => {
        this.ready = false;
        if (!this.stopping) {
          this.options.onLog(`runtime exited (code=${code ?? 'null'} signal=${signal ?? 'null'})`);
        }
        // serve-entry writes `... listen failed: EADDRINUSE ...` and exits(1)
        // when the port is taken - that (and only that) justifies the fallback.
        const busy = stderrTail.some((line) => /listen failed|EADDRINUSE/i.test(line));
        if (this.child === child && !this.stopping && !busy && (code !== 0 || signal)) {
          const abiFailure = stderrTail.some((line) => /NODE_MODULE_VERSION|ERR_DLOPEN_FAILED/i.test(line));
          this.recordCrash(abiFailure ? 'runtime_abi_failure' : 'runtime_child_exit', String(code ?? signal ?? 'unknown'));
        }
        finish(
          new RuntimeError(
            busy ? 'runtime_port_conflict' : 'runtime_child_exit',
            `${busy ? 'runtime_port_conflict' : 'runtime_child_exit'}: child exited before READY ` +
              `(requested port ${port}, code=${code ?? 'null'} signal=${signal ?? 'null'})${lastStderr()}`
          )
        );
      });

      child.stdout.on('data', (chunk: string) => {
        logOutput('stdout', chunk);
        stdoutBuf += chunk;
        let newline = stdoutBuf.indexOf('\n');
        while (newline >= 0) {
          const line = stdoutBuf.slice(0, newline).trim();
          stdoutBuf = stdoutBuf.slice(newline + 1);
          const ready = /^JUSCITE_READY (\{.*\})$/.exec(line);
          if (ready) {
            try {
              const info = JSON.parse(ready[1]!) as { port?: unknown; version?: unknown };
              if (typeof info.version === 'string' && info.version.trim()) {
                this.runtimeVersionValue = info.version.trim();
              }
              if (typeof info.port === 'number' && Number.isFinite(info.port) && info.port > 0) {
                readyPort = info.port;
                this.options.onLog(`spawn: READY from this child on port ${readyPort}; attributing /health`);
              }
            } catch {
              // Malformed READY line - keep waiting for exit/deadline.
            }
            if (readyPort !== null && healthTimer === null) {
              healthTimer = setInterval(() => void pollHealth(), 250);
              void pollHealth();
            }
          }
          newline = stdoutBuf.indexOf('\n');
        }
      });
      child.stderr.on('data', (chunk: string) => {
        logOutput('stderr', chunk);
      });

      child.once('close', () => {
        logOutput('stdout', '', true);
        logOutput('stderr', '', true);
      });

      const pollHealth = async (): Promise<void> => {
        if (settled || readyPort === null) return;
        try {
          const res = await httpRequest({ port: readyPort, path: '/health', method: 'GET', timeoutMs: 2_000 });
          if (settled) return;
          let health;
          try {
            health = JSON.parse(res.body);
          } catch {
            lastHealthNote = `HTTP ${res.status} with invalid health JSON`;
            return;
          }
          if (res.status === 200 && health?.status === 'ok' && health.service === 'juscite' && health.mode === 'serve') {
            if (child.connected) {
              child.send({ type: 'juscite-runtime-started' }, (error) => {
                if (settled) return;
                if (error) finish(new RuntimeError('runtime_child_exit', `runtime startup acknowledgement failed: ${error.message}`));
                else { this.port = readyPort!; finish(); }
              });
            } else { this.port = readyPort; finish(); }
            return;
          }
          lastHealthNote = res.status === 200 ? 'HTTP 200 with unexpected health response' : `HTTP ${res.status}`;
        } catch (error) {
          lastHealthNote = error instanceof Error ? error.message : String(error);
        }
      };

      this.options.onLog('spawn: awaiting READY/health');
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
    });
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
    const child = this.child;
    try {
      const res = await httpRequest({ port: this.port, path: '/health', method: 'GET', timeoutMs: 4_000 });
      if (this.stopping || child !== this.child) return;
      this.consecutiveFailures = res.ok ? 0 : this.consecutiveFailures + 1;
    } catch {
      if (this.stopping || child !== this.child) return;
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

  /**
   * P13-W37 (A1038): ask the owned child over private parent-child IPC to make an
   * atomic "shutdown only if idle (no running or queued turns)" decision.
   */
  private shutdownIfIdleViaIpc(child: RuntimeChild, timeoutMs = 5_000): Promise<{ activeTurn: boolean; shuttingDown: boolean; supported: boolean }> {
    if (!child.connected) return Promise.resolve({ activeTurn: false, shuttingDown: false, supported: false });
    const id = randomUUID();
    return new Promise((resolve) => {
      let done = false;
      const finish = (result: { activeTurn: boolean; shuttingDown: boolean; supported: boolean }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        child.off('message', onMessage);
        child.off('disconnect', onDisconnect);
        child.off('exit', onDisconnect);
        resolve(result);
      };
      const onDisconnect = () => finish({ activeTurn: false, shuttingDown: false, supported: false });
      const onMessage = (reply: unknown) => {
        if (!reply || typeof reply !== 'object') return;
        const msg = reply as { type?: unknown; id?: unknown; activeTurn?: unknown; shuttingDown?: unknown };
        if (msg.type !== 'juscite-runtime-shutdown-if-idle-result' || msg.id !== id) return;
        finish({
          activeTurn: msg.activeTurn === true,
          shuttingDown: msg.shuttingDown === true,
          supported: true
        });
      };
      const timer = setTimeout(() => finish({ activeTurn: false, shuttingDown: false, supported: false }), timeoutMs);
      timer.unref?.();
      child.on('message', onMessage);
      child.once('disconnect', onDisconnect);
      child.once('exit', onDisconnect);
      child.send({ type: 'juscite-runtime-shutdown-if-idle', id }, (error) => {
        if (error) onDisconnect();
      });
    });
  }

  /**
   * P13-W37 (A1038): explicit force restart guarded by an idle wait (default 30s).
   * Polls the runtime child's atomic idle-shutdown IPC; returns `{ activeTurn: true,
   * restarted: false }` without killing the child if turns remain active/queued.
   */
  async forceRestart(waitForIdle = true, maxWaitMs = 30_000): Promise<{ ready: boolean; port: number; generation: number; activeTurn?: boolean; restarted: boolean }> {
    this.assertCanStart();
    if (this.bootPromise) {
      await this.bootPromise;
      return { ready: this.ready, port: this.port, generation: this.generation, restarted: false };
    }
    const child = this.child;
    if (waitForIdle && child && child.exitCode === null && child.signalCode === null && child.connected) {
      const deadline = Date.now() + Math.max(0, maxWaitMs);
      while (true) {
        if (child.exitCode !== null || child.signalCode !== null || !child.connected) break;
        const decision = await this.shutdownIfIdleViaIpc(child);
        if (!decision.supported) {
          // Child did not answer idle check (disconnected or non-supporting stub): fail closed if still alive.
          if (child.exitCode === null && child.signalCode === null) {
            return { ready: this.ready, port: this.port, generation: this.generation, activeTurn: true, restarted: false };
          }
          break;
        }
        if (decision.shuttingDown) {
          // Child already committed to graceful exit; wait for it to terminate before spawning the replacement.
          await this.retireOwnedChild();
          this.ready = false;
          await this.start();
          return { ready: this.ready, port: this.port, generation: this.generation, restarted: true };
        }
        if (decision.activeTurn) {
          if (Date.now() >= deadline) {
            return { ready: this.ready, port: this.port, generation: this.generation, activeTurn: true, restarted: false };
          }
          await new Promise((r) => setTimeout(r, Math.min(250, Math.max(10, deadline - Date.now()))));
          continue;
        }
        break;
      }
    }
    await this.restart();
    return { ready: this.ready, port: this.port, generation: this.generation, restarted: true };
  }

  /**
   * Forced recovery (watchdog / model-switch): kill whatever is running, then
   * boot again through the single-flight `start()`. An already-in-flight boot
   * is joined, not duplicated.
   */
  async restart(): Promise<void> {
    this.assertCanStart();
    if (this.bootPromise) return this.bootPromise;
    const epoch = this.stopEpoch;
    await this.killChild();
    if (epoch !== this.stopEpoch) return;
    this.ready = false;
    return this.start();
  }

  /**
   * Renderer-facing `runtime:reconnect` (#165 S1): check health FIRST and
   * resubscribe against a healthy runtime - a click on a healthy runtime must
   * never kill it. Only a child that has actually exited (or a dead/absent
   * one) goes through the recovery path, which shares the single boot promise.
   *
   * `forceRestart` is the explicit "settings changed" path (model switch):
   * until the runtime reads model config from the settings authority (step 2),
   * provider credentials reach the child via its spawn env, so a committed
   * settings change needs a real respawn. Everything else stays health-first.
   */
  async reconnect(options?: { forceRestart?: boolean }): Promise<{ ready: boolean; port: number; generation: number }> {
    this.assertCanStart();
    if (options?.forceRestart) {
      // #193：provider env 在 spawnOnce 时刻取自 settings 快照——在途 boot 是
      // 保存/切换之前 spawn 的，env 是旧值。restart() 对在途 boot 的契约是「join
      // 不重复」，直接调它会以旧 env 的进程回报 ready，新配置从未进子进程（首配
      // 向导在冷启动 boot 未落定时保存的实测面）。先结算这代旧 boot（其失败保底
      // 留在 lastError/日志），再执行调用方明确要的那次真 respawn；新 boot 若因
      // 新配置无效失败，会以它自己的具名错误浮出（如 byok_invalid_base_url）。
      if (this.bootPromise) await this.bootPromise.catch(() => undefined);
      await this.restart();
      return { ready: this.ready, port: this.port, generation: this.generation };
    }
    if (this.child && this.ready && !this.bootPromise && this.child.exitCode === null && !this.child.signalCode) {
      try {
        const res = await httpRequest({ port: this.port, path: '/health', method: 'GET', timeoutMs: 4_000 });
        if (res.ok) {
          this.lastProbeResult = { ok: true, at: new Date().toISOString() };
          this.options.onLog(`runtime reconnect: healthy runtime kept (generation ${this.generation}, port ${this.port}); no restart`);
          return { ready: true, port: this.port, generation: this.generation };
        }
        this.lastProbeResult = { ok: false, at: new Date().toISOString(), code: `http_${res.status}` };
        this.options.onLog(`runtime reconnect: /health answered HTTP ${res.status}; keeping the process (watchdog owns a stuck-but-alive child)`);
        return { ready: false, port: this.port, generation: this.generation };
      } catch (error) {
        // Alive per Node, but the loopback is not answering: the watchdog's
        // cadence owns recovery here - do NOT kill a live child on a click.
        this.lastProbeResult = { ok: false, at: new Date().toISOString(), code: 'probe_error' };
        this.options.onLog(`runtime reconnect: health probe failed on a live child (${error instanceof Error ? error.message : String(error)}); watchdog owns recovery`);
        return { ready: false, port: this.port, generation: this.generation };
      }
    }
    await this.restart();
    return { ready: this.ready, port: this.port, generation: this.generation };
  }

  private killChild(): Promise<void> {
    if (!this.retiring) {
      this.retiring = this.retireOwnedChild().finally(() => { this.retiring = null; });
    }
    return this.retiring;
  }

  private async retireOwnedChild(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve, reject) => {
      const done = (): void => { clearTimeout(timer); resolve(); };
      child.once('exit', done);
      if (child.connected) child.send({ type: 'juscite-runtime-shutdown' });
      else child.kill('SIGTERM');
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null && !child.kill('SIGKILL')) reject(new Error('runtime_stop_failed: owned child did not exit'));
      }, SHUTDOWN_GRACE_MS);
      timer.unref?.();
    });
  }

  async stop(): Promise<void> {
    this.stopEpoch++;
    this.stopping = true;
    this.ready = false;
    if (this.shutdown) return this.shutdown;
    this.shutdown = this.stopOwned().finally(() => { this.shutdown = null; });
    return this.shutdown;
  }

  private async stopOwned(): Promise<void> {
    const pending = this.bootPromise;
    this.stopWatchdog();
    for (const req of this.sseStreams.values()) req.destroy();
    this.sseStreams.clear();
    this.sseStopFlags.clear();
    // The caller of start still receives the original boot failure.
    await Promise.all([this.killChild(), pending && Promise.allSettled([pending])]);
  }

  async pauseForMaintenance(): Promise<void> {
    this.maintenancePaused = true;
    await this.stop();
  }

  /** Called only by native maintenance after data/configuration/audit have settled. */
  async resumeAfterMaintenance(): Promise<void> {
    await this.startOwned();
    this.maintenancePaused = false;
  }

  /**
   * Generic HTTP proxy for `runtime:request`.
   *
   * Shape and timeouts mirror the artifact's `runtimeRequestViaHost`:
   *   - returns `{ ok, status, body: <raw text> }`
   *   - `Accept: application/json`, `Content-Type` only when a body is present
   *   - 60s for POST (100s for model concurrency reports), 15s otherwise
   *   - a failed GET retries ONCE after a runtime ensure (the artifact did the
   *     same, because a suspended runtime can answer late)
   * Non-2xx is NOT an exception: the renderer renders runtime error codes
   * itself, so collapsing them into a throw would lose the code.
   */
  async request(path: string, method: string, body?: string, signal?: AbortSignal): Promise<RuntimeRequestResult> {
    if (!this.ready) {
      throw new RuntimeError('runtime_offline', 'runtime is not running');
    }
    const verb = (method || 'GET').toUpperCase();
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.token) headers['authorization'] = `Bearer ${this.token}`;
    if (this.accessCookie) headers['cookie'] = this.accessCookie;
    const hasBody = body !== undefined && body !== null && body !== '';
    if (hasBody) headers['content-type'] = 'application/json';

    const send = (): Promise<RuntimeRequestResult> =>
      httpRequest({
        port: this.port,
        path,
        method: verb,
        headers,
        signal,
        ...(hasBody ? { body: body as string } : {}),
        timeoutMs: verb === 'POST' && path === '/v1/juscite.settings.book/model-concurrency-test'
          ? 100_000 : verb === 'POST' && /^\/v1\/dsh\/plugin-api\/api\/juscite-workspace\/backup\/sync\/(list|upload|download)$/.test(path)
          ? 130_000 : verb === 'POST' ? 60_000 : 15_000,
        onSetCookie: cookies => {
          for (const cookie of cookies) {
            const pair = cookie.split(';')[0] || '';
            if (pair.startsWith('juscite_access=')) this.accessCookie = pair === 'juscite_access=' ? '' : pair;
          }
        }
      });

    try {
      return await send();
    } catch (error) {
      if (signal || !['GET', 'HEAD', 'OPTIONS'].includes(verb)) throw error;
      // One retry, same discipline as the artifact.
      return send();
    }
  }

  requestSourceClaimSettings(operation: 'reserve' | 'confirm'): Promise<{
    enabled: boolean; lastAttemptDate: string | null; lastClaimDate: string | null; reserved?: boolean
  }> {
    const child = this.child;
    if (!this.ready || !child?.connected) return Promise.reject(new Error('source_claim_owner_unavailable'));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        child.off('message', onMessage);
        child.off('disconnect', onDisconnect);
        child.off('exit', onDisconnect);
      };
      const fail = (code: string) => {
        cleanup();
        reject(new Error(code));
      };
      const onDisconnect = () => fail('source_claim_owner_unavailable');
      const onMessage = (reply: unknown) => {
        if (!reply || typeof reply !== 'object') return;
        const value = reply as { type?: unknown; id?: unknown; state?: Parameters<typeof resolve>[0] };
        if (value.type !== 'juscite-source-claim-result' || value.id !== id) return;
        if (!value.state || !('enabled' in value.state)) return fail('source_claim_settings_failed');
        cleanup();
        resolve(value.state);
      };
      const timer = setTimeout(() => fail('source_claim_owner_timeout'), 5000);
      child.on('message', onMessage);
      child.once('disconnect', onDisconnect);
      child.once('exit', onDisconnect);
      child.send({ type: 'juscite-source-claim-settings', id, operation }, error => {
        if (error) onDisconnect();
      });
    });
  }

  /** Same private loopback credentials, binary bytes encoded only at the renderer boundary. */
  async requestBinary(path: string) {
    if (!this.ready) throw new RuntimeError('runtime_offline', 'runtime is not running');
    return httpRequest({ port: this.port, path, method: 'GET', timeoutMs: 60_000, bodyEncoding: 'base64',
      headers: { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(this.accessCookie ? { cookie: this.accessCookie } : {}) } });
  }

  async requestDocumentZip(caseId: string, downloadId: string, signal: AbortSignal) {
    if (!this.ready) throw new RuntimeError('runtime_offline', 'runtime is not running');
    const url = new URL('/v1/dsh/plugin-api/api/juscite-docs/zip/download', `http://127.0.0.1:${this.port}`);
    url.search = new URLSearchParams({ caseId, id: downloadId }).toString();
    return fetch(url, { signal, redirect: 'error',
      headers: { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(this.accessCookie ? { cookie: this.accessCookie } : {}) } });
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
    if (this.accessCookie) headers['cookie'] = this.accessCookie;

    let closedByUs = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const resetIdle = (): void => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => req.destroy(new Error('sse_idle_timeout')), 120_000);
    };
    // PIT #82 (RV-35): per-connection cleanup, guarded by instance identity -
    // the two maps drop their entries only while they still point at THIS
    // connection, so a same-id re-subscribe's younger request survives the
    // elder connection's late callbacks, and a natural EOF/error no longer
    // strands its stop flag (stopSse could never reach that delete once the
    // stream entry was gone).
    const stopFlag = (): void => {
      closedByUs = true;
      clearTimeout(idleTimer);
    };
    const finish = (): void => {
      clearTimeout(idleTimer);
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
        resetIdle();
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          resetIdle();
          buffer += chunk;
          let separator = /\r?\n\r?\n/.exec(buffer);
          while (separator) {
            const rawFrame = buffer.slice(0, separator.index);
            buffer = buffer.slice(separator.index + separator[0].length);
            const frame = parseSseFrame(rawFrame);
            if (frame) handlers.onEvent(frame);
            separator = /\r?\n\r?\n/.exec(buffer);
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
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, '');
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
