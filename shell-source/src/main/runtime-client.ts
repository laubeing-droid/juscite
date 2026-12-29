/**
 * Runtime supervisor: the shell's ONLY business path.
 * Spawns and supervises the runtime child, proxies HTTP/SSE over loopback, and reports named failures.
 */
import { app } from 'electron';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import type { RuntimeCrashNotice } from '../shared/channels.js';
import { validateBaseUrl, validateModelId } from '../shared/byok-validation.js';
import {
  buildSsePathAndHeaders, checkRuntimeAccess, createSseChunkFeeder, fetchRuntimeDocumentZip,
  httpRequest, isProtectionConfigured, parseSseFrame, probeHealthyRuntimeForReconnect,
  sendRuntimeHttpRequest, type RuntimeRequestResult
} from './runtime-http.js';
import {
  CrashBurstTracker, requestChildSourceClaim, retireChildProcess, runBootSequence,
  waitChildIdleForRestart, type RuntimeChild, type SupervisorOptions
} from './runtime-ipc.js';
import { assembleProviderEnv, spawnRuntimeChild } from './runtime-spawn.js';

export { httpRequest, parseSseFrame };
export type { RuntimeRequestResult };

export const DIST_ENTRY_CANDIDATES = ['juscite/boot/serve-entry.js', 'juscite/dist/cli/serve-entry.js', 'juscite/dist/cli/serve.js'] as const;
export const WATCHDOG_INTERVAL_MS = 15_000;
export const WATCHDOG_FAILURE_LIMIT = 3;
export const STARTUP_BUDGET_MS = 10_000;
export const STARTUP_BOOT_ATTEMPTS = 2;
export const SHUTDOWN_GRACE_MS = 2_500;

export type RuntimeErrorCode =
  | 'runtime_offline' | 'runtime_maintenance' | 'runtime_unhealthy'
  | 'runtime_auth_required' | 'runtime_config_mismatch' | 'runtime_not_found'
  | 'runtime_child_exit' | 'runtime_port_conflict' | 'runtime_startup_timeout';

export class RuntimeError extends Error {
  constructor(readonly code: RuntimeErrorCode, message: string, readonly detail?: unknown) {
    super(message);
    this.name = 'RuntimeError';
  }
}

export interface SseHandlers {
  onEvent(frame: { id?: string; event?: string; data: string }): void;
  onEnd(): void;
  onError(error: RuntimeError): void;
}

/** One runtime per data dir; never spawns a second instance concurrently. */
export class RuntimeSupervisor {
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
  private bootPromise: Promise<void> | null = null;
  private generation = 0;
  private bootAbortController: AbortController | null = null;
  private runtimeVersionValue = '';
  private lastProbeResult: { ok: boolean; at: string; code?: string } | null = null;
  private imaEnvironment?: () => NodeJS.ProcessEnv;
  private lastError = '';
  private readonly sseStreams = new Map<string, http.ClientRequest>();
  private readonly sseStopFlags = new Map<string, () => void>();
  private readonly crashes = new CrashBurstTracker();

  constructor(private readonly options: SupervisorOptions) {}

  setImaEnvironment(read: () => NodeJS.ProcessEnv): void { this.imaEnvironment = read; }
  processId(): number | undefined { return this.child?.pid; }
  baseUrl(): string { return `http://127.0.0.1:${this.port}`; }
  isReady(): boolean { return this.ready; }
  currentGeneration(): number { return this.generation; }
  runtimeVersion(): string { return this.runtimeVersionValue || '未报告'; }
  protectionConfigured(): boolean { return isProtectionConfigured(this.options.dataDir); }
  runtimeCrashNotices(): RuntimeCrashNotice[] { return this.crashes.notices(); }
  lastHealthProbe(): { ok: boolean; at: string; code?: string } | null { return this.lastProbeResult ? { ...this.lastProbeResult } : null; }
  checkAccess(stepUp = false): Promise<{ ok: boolean; error?: string }> { return checkRuntimeAccess(this.options.dataDir, this.ready, this.port, this.authHeaders(), stepUp); }
  private recordCrash(category: RuntimeCrashNotice['category'], exitCode: string): void { this.options.onRuntimeCrashes?.(this.crashes.record(category, exitCode)); }
  status(): { ready: boolean; port: number; pid: number | null; generation: number; lastError: string } {
    return { ready: this.ready, port: this.port, pid: this.child?.pid ?? null, generation: this.generation, lastError: this.lastError };
  }

  private resolveEntry(): string | null {
    for (const candidate of DIST_ENTRY_CANDIDATES) {
      const abs = join(this.options.appRoot, candidate);
      if (existsSync(abs)) return abs;
    }
    if (!app?.isPackaged) {
      const devEntry = join(this.options.appRoot, '..', 'runtime', 'dist', 'cli', 'serve-entry.js');
      if (existsSync(devEntry)) return devEntry;
    }
    return null;
  }

  cancelCurrentGeneration(): boolean {
    const controller = this.bootAbortController;
    if (!controller || controller.signal.aborted) return false;
    controller.abort();
    return true;
  }

  async start(): Promise<void> { this.assertCanStart(); return this.startOwned(); }

  private assertCanStart(): void {
    if (this.maintenancePaused || this.options.maintenanceBlocked?.()) {
      throw new RuntimeError('runtime_maintenance', '备份恢复尚未结束，运行时保持停止。');
    }
  }

  private async startOwned(): Promise<void> {
    const epoch = this.stopEpoch;
    if (this.shutdown) await this.shutdown;
    if (epoch !== this.stopEpoch) throw new RuntimeError('runtime_offline', '运行时已停止');
    if (this.child && this.ready && this.child.exitCode === null && this.child.signalCode === null) return;
    if (this.bootPromise) return this.bootPromise;
    this.bootPromise = this.bootOnce().finally(() => { this.bootPromise = null; });
    return this.bootPromise;
  }

  private async bootOnce(): Promise<void> {
    if (this.options.nodeExecutable && !existsSync(this.options.nodeExecutable)) {
      throw new RuntimeError('runtime_not_found', 'private Node runtime not found; repair the application package');
    }
    const entry = this.resolveEntry();
    if (!entry) {
      this.lastError = 'runtime entry not found';
      throw new RuntimeError('runtime_not_found', `runtime entry not found under ${this.options.appRoot} (looked for ${DIST_ENTRY_CANDIDATES.join(', ')})`);
    }
    this.token = '';
    this.stopping = false;
    this.runtimeVersionValue = '';
    const bootController = new AbortController();
    this.bootAbortController = bootController;
    try {
      await runBootSequence({
        entry, preferredPort: this.options.preferredPort, budgetMs: STARTUP_BUDGET_MS,
        maxAttempts: STARTUP_BOOT_ATTEMPTS, signal: bootController.signal,
        isStopping: () => this.stopping, spawnOnce: (e, p, d, s) => this.spawnOnce(e, p, d, s),
        killChild: () => this.killChild(), markReady: (where) => this.markReady(where),
        getBoundPort: () => this.port, setLastError: (msg) => { this.lastError = msg; },
        onLog: (line) => this.options.onLog(line), toRuntimeError: (err) => this.toRuntimeError(err),
        makePortConflictError: (msg) => new RuntimeError('runtime_port_conflict', msg)
      });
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
    if (this.crashes.clearIfNonEmpty()) this.options.onRuntimeCrashes?.([]);
    this.generation += 1;
    this.startWatchdog();
    this.options.onLog(`runtime ready (generation ${this.generation}) on ${where} (pid ${this.child?.pid ?? '?'})`);
  }

  private buildProviderEnv(): Record<string, string> {
    const prov = this.options.provider?.() ?? {};
    if (typeof prov.baseUrl === 'string' && prov.baseUrl.trim()) {
      const urlCheck = validateBaseUrl(prov.baseUrl, prov.profileId === 'ollama' ? 'ollama' : 'remote');
      if (!urlCheck.valid) throw new Error(`byok_invalid_base_url: ${urlCheck.why}`);
    }
    if (typeof prov.model === 'string' && prov.model.trim()) {
      const modelCheck = validateModelId(prov.model, { provider: prov.profileId });
      if (!modelCheck.valid) throw new Error(`byok_invalid_model_id: ${modelCheck.why}`);
    }
    const providerEnv = assembleProviderEnv(this.options, prov);
    providerEnv.JUSCITE_SEARCH_MODE = prov.searchMode || '';
    return providerEnv;
  }

  private async spawnOnce(entry: string, port: number, deadline: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new RuntimeError('runtime_offline', 'runtime_boot_canceled');
    this.options.onLog(`spawn: about to spawn (port ${port})`);
    const providerEnv = this.buildProviderEnv();
    return spawnRuntimeChild({
      entry, port, deadline, signal, appRoot: this.options.appRoot, dataDir: this.options.dataDir,
      approvalPolicy: this.options.approvalPolicy, nodeExecutable: this.options.nodeExecutable,
      providerEnv, imaEnv: this.imaEnvironment?.(), onChildMessage: this.options.onChildMessage,
      onLog: (line) => this.options.onLog(line), isStopping: () => this.stopping,
      isCurrentChild: (child) => this.child === child, setChild: (child) => { this.child = child; },
      setNotReady: () => { this.ready = false; }, setBoundPort: (bound) => { this.port = bound; },
      setRuntimeVersion: (version) => { this.runtimeVersionValue = version; },
      recordCrash: (category, exitCode) => this.recordCrash(category, exitCode),
      makeError: (code, message, detail) => new RuntimeError(code, message, detail)
    });
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    this.consecutiveFailures = 0;
    this.watchdogTimer = setInterval(() => { void this.probeOnce(); }, WATCHDOG_INTERVAL_MS);
    this.watchdogTimer.unref?.();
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
      try { await this.restart(); }
      catch (error) { this.options.onLog(`watchdog restart failed: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
  }

  async forceRestart(waitForIdle = true, maxWaitMs = 30_000): Promise<{ ready: boolean; port: number; generation: number; activeTurn?: boolean; restarted: boolean }> {
    this.assertCanStart();
    if (this.bootPromise) {
      await this.bootPromise;
      return { ready: this.ready, port: this.port, generation: this.generation, restarted: false };
    }
    const child = this.child;
    if (waitForIdle && child && child.exitCode === null && child.signalCode === null && child.connected) {
      const outcome = await waitChildIdleForRestart({
        child, deadline: Date.now() + Math.max(0, maxWaitMs),
        getState: () => ({ ready: this.ready, port: this.port, generation: this.generation }),
        retireAndStart: async () => { await this.retireOwnedChild(); this.ready = false; await this.start(); }
      });
      if (outcome) return outcome;
    }
    await this.restart();
    return { ready: this.ready, port: this.port, generation: this.generation, restarted: true };
  }

  async restart(): Promise<void> {
    this.assertCanStart();
    if (this.bootPromise) return this.bootPromise;
    const epoch = this.stopEpoch;
    await this.killChild();
    if (epoch !== this.stopEpoch) return;
    this.ready = false;
    return this.start();
  }

  async reconnect(options?: { forceRestart?: boolean }): Promise<{ ready: boolean; port: number; generation: number }> {
    this.assertCanStart();
    if (options?.forceRestart) {
      if (this.bootPromise) await this.bootPromise.catch(() => undefined);
      await this.restart();
      return { ready: this.ready, port: this.port, generation: this.generation };
    }
    if (this.child && this.ready && !this.bootPromise && this.child.exitCode === null && !this.child.signalCode) {
      const { ok, probe } = await probeHealthyRuntimeForReconnect(this.port, this.generation, (l) => this.options.onLog(l));
      this.lastProbeResult = probe;
      return { ready: ok, port: this.port, generation: this.generation };
    }
    await this.restart();
    return { ready: this.ready, port: this.port, generation: this.generation };
  }

  private killChild(): Promise<void> {
    if (!this.retiring) this.retiring = this.retireOwnedChild().finally(() => { this.retiring = null; });
    return this.retiring;
  }

  private async retireOwnedChild(): Promise<void> { const c = this.child; this.child = null; await retireChildProcess(c, SHUTDOWN_GRACE_MS); }

  async stop(): Promise<void> {
    this.stopEpoch++; this.stopping = true; this.ready = false;
    if (this.shutdown) return this.shutdown;
    this.shutdown = this.stopOwned().finally(() => { this.shutdown = null; });
    return this.shutdown;
  }

  destroyAllSseStreams(): number {
    const count = this.sseStreams.size;
    for (const flag of this.sseStopFlags.values()) { try { flag(); } catch { /* ignore */ } }
    for (const req of this.sseStreams.values()) { try { req.destroy(); } catch { /* ignore */ } }
    this.sseStreams.clear();
    this.sseStopFlags.clear();
    return count;
  }

  private async stopOwned(): Promise<void> {
    const pending = this.bootPromise;
    this.cancelCurrentGeneration();
    this.stopWatchdog();
    this.destroyAllSseStreams();
    await Promise.all([this.killChild(), pending && Promise.allSettled([pending])]);
  }

  async pauseForMaintenance(): Promise<void> { this.maintenancePaused = true; await this.stop(); }
  async resumeAfterMaintenance(): Promise<void> { await this.startOwned(); this.maintenancePaused = false; }
  private authHeaders(): Record<string, string> {
    return { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(this.accessCookie ? { cookie: this.accessCookie } : {}) };
  }

  async request(path: string, method: string, body?: string, signal?: AbortSignal): Promise<RuntimeRequestResult> {
    if (!this.ready) throw new RuntimeError('runtime_offline', 'runtime is not running');
    return sendRuntimeHttpRequest({
      port: this.port, path, method, body, signal, authHeaders: this.authHeaders(),
      onAccessCookie: (c) => { this.accessCookie = c; }
    });
  }

  requestSourceClaimSettings(operation: 'reserve' | 'confirm') { return requestChildSourceClaim(this.child, this.ready, operation); }

  async requestBinary(path: string) {
    if (!this.ready) throw new RuntimeError('runtime_offline', 'runtime is not running');
    return httpRequest({ port: this.port, path, method: 'GET', timeoutMs: 60_000, bodyEncoding: 'base64', headers: this.authHeaders() });
  }

  async requestDocumentZip(caseId: string, downloadId: string, signal: AbortSignal) {
    if (!this.ready) throw new RuntimeError('runtime_offline', 'runtime is not running');
    return fetchRuntimeDocumentZip(this.port, caseId, downloadId, signal, this.authHeaders());
  }

  async startSse(streamId: string, threadId: string, sinceSeq: number | undefined, handlers: SseHandlers): Promise<void> {
    this.stopSse(streamId);
    if (!this.ready) { handlers.onError(new RuntimeError('runtime_offline', 'runtime is not running')); return; }
    const { path, headers } = buildSsePathAndHeaders(threadId, sinceSeq, this.token, this.accessCookie);
    let closedByUs = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const resetIdle = (): void => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => req.destroy(new Error('sse_idle_timeout')), 120_000);
    };
    const stopFlag = (): void => { closedByUs = true; clearTimeout(idleTimer); };
    const finish = (): void => {
      clearTimeout(idleTimer);
      if (this.sseStreams.get(streamId) !== req) return;
      this.sseStreams.delete(streamId);
      this.sseStopFlags.delete(streamId);
    };
    const req = http.request({ host: '127.0.0.1', port: this.port, path, method: 'GET', headers }, (res) => {
      const status = res.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        finish();
        handlers.onError(new RuntimeError('runtime_unhealthy', `SSE refused with HTTP ${status} for thread ${threadId}`));
        res.resume();
        res.on('error', () => {});
        return;
      }
      const feed = createSseChunkFeeder(handlers.onEvent);
      resetIdle();
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { resetIdle(); feed(chunk); });
      res.on('end', () => { finish(); handlers.onEnd(); });
      res.on('error', (error) => {
        finish();
        if (closedByUs) handlers.onEnd();
        else handlers.onError(new RuntimeError('runtime_offline', `SSE stream failed: ${error.message}`));
      });
    });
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
    this.sseStopFlags.delete(streamId);
    flag?.();
    if (!req) return false;
    req.destroy();
    this.sseStreams.delete(streamId);
    return true;
  }

  async dispose(): Promise<void> { await this.stop(); void app; }
}
