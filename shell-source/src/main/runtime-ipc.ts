import { execFile, type ChildProcessByStdio } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { RuntimeCrashNotice } from '../shared/channels.js';

/** Child with piped stdout/stderr and an ignored stdin (matches `spawn` opts). */
export type RuntimeChild = ChildProcessByStdio<null, Readable, Readable>;

export interface SupervisorOptions {
  appRoot: string;
  nodeExecutable?: string;
  officePython?: string;
  pluginsManifestPath?: () => string;
  anonymizerReleaseChannel?: () => string | undefined;
  mcpConfigurationPath?: () => string;
  maintenanceBlocked?: () => boolean;
  dataDir: string;
  preferredPort: number;
  approvalPolicy: string;
  provider: () => {
    apiKey: string;
    baseUrl: string;
    model: string;
    endpointFormat: string;
    profileId?: string;
    models?: string[];
    imageInput?: boolean;
    searchMode?: string;
    pricing?: string;
  };
  onChildMessage?: (msg: unknown) => Promise<unknown>;
  onLog(line: string): void;
  onRuntimeCrashes?(notices: RuntimeCrashNotice[]): void;
}

export interface IdleShutdownDecision {
  activeTurn: boolean;
  shuttingDown: boolean;
  supported: boolean;
}

export interface SourceClaimSettingsResult {
  enabled: boolean;
  lastAttemptDate: string | null;
  lastClaimDate: string | null;
  reserved?: boolean;
}

/** Ask the owned child over private IPC for an atomic "shutdown only if idle" decision. */
export function shutdownChildIfIdle(child: RuntimeChild, timeoutMs = 5_000): Promise<IdleShutdownDecision> {
  if (!child.connected) return Promise.resolve({ activeTurn: false, shuttingDown: false, supported: false });
  const id = randomUUID();
  return new Promise((resolve) => {
    let done = false;
    const finish = (result: IdleShutdownDecision) => {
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
      finish({ activeTurn: msg.activeTurn === true, shuttingDown: msg.shuttingDown === true, supported: true });
    };
    const timer = setTimeout(onDisconnect, timeoutMs);
    timer.unref?.();
    child.on('message', onMessage);
    child.once('disconnect', onDisconnect);
    child.once('exit', onDisconnect);
    child.send({ type: 'juscite-runtime-shutdown-if-idle', id }, (error) => { if (error) onDisconnect(); });
  });
}

export function requestChildSourceClaim(
  child: RuntimeChild | null,
  ready: boolean,
  operation: 'reserve' | 'confirm'
): Promise<SourceClaimSettingsResult> {
  if (!ready || !child?.connected) return Promise.reject(new Error('source_claim_owner_unavailable'));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('disconnect', onDisconnect);
      child.off('exit', onDisconnect);
    };
    const fail = (code: string) => { cleanup(); reject(new Error(code)); };
    const onDisconnect = () => fail('source_claim_owner_unavailable');
    const onMessage = (reply: unknown) => {
      if (!reply || typeof reply !== 'object') return;
      const value = reply as { type?: unknown; id?: unknown; state?: SourceClaimSettingsResult };
      if (value.type !== 'juscite-source-claim-result' || value.id !== id) return;
      if (!value.state || !('enabled' in value.state)) return fail('source_claim_settings_failed');
      cleanup();
      resolve(value.state);
    };
    const timer = setTimeout(() => fail('source_claim_owner_timeout'), 5000);
    child.on('message', onMessage);
    child.once('disconnect', onDisconnect);
    child.once('exit', onDisconnect);
    child.send({ type: 'juscite-source-claim-settings', id, operation }, (error) => { if (error) onDisconnect(); });
  });
}

function forceKillChildTree(child: RuntimeChild): void {
  const pid = child.pid;
  if (process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
    try {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 1_500 }, () => {});
    } catch { /* fallback to child.kill below */ }
  }
  try { child.kill('SIGKILL'); } catch { /* already exited */ }
}

export async function retireChildProcess(child: RuntimeChild | null, graceMs: number): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    let killSettleTimer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killSettleTimer) clearTimeout(killSettleTimer);
      child.off('exit', done);
      resolve();
    };
    child.once('exit', done);
    if (child.connected) {
      try {
        child.send({ type: 'juscite-runtime-shutdown' }, (err) => {
          if (err && child.exitCode === null && child.signalCode === null) {
            try { child.kill('SIGTERM'); } catch { /* ignore */ }
          }
        });
      } catch {
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
      }
    } else {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
    const timer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) { done(); return; }
      forceKillChildTree(child);
      killSettleTimer = setTimeout(done, 1_000);
      killSettleTimer.unref?.();
    }, Math.max(1, graceMs));
    timer.unref?.();
  });
}

export async function waitChildIdleForRestart(params: {
  child: RuntimeChild;
  deadline: number;
  getState: () => { ready: boolean; port: number; generation: number };
  retireAndStart: () => Promise<void>;
}): Promise<{ ready: boolean; port: number; generation: number; activeTurn?: boolean; restarted: boolean } | null> {
  const { child, deadline } = params;
  while (child.exitCode === null && child.signalCode === null && child.connected) {
    const decision = await shutdownChildIfIdle(child);
    if (!decision.supported) {
      return child.exitCode === null && child.signalCode === null
        ? { ...params.getState(), activeTurn: true, restarted: false }
        : null;
    }
    if (decision.shuttingDown) {
      await params.retireAndStart();
      return { ...params.getState(), restarted: true };
    }
    if (!decision.activeTurn) return null;
    if (Date.now() >= deadline) return { ...params.getState(), activeTurn: true, restarted: false };
    await new Promise((r) => setTimeout(r, Math.min(250, Math.max(10, deadline - Date.now()))));
  }
  return null;
}

export async function runBootSequence<E extends Error & { code: string; detail?: unknown }>(params: {
  entry: string;
  preferredPort: number;
  budgetMs: number;
  maxAttempts: number;
  signal: AbortSignal;
  isStopping: () => boolean;
  spawnOnce: (entry: string, port: number, deadline: number, signal: AbortSignal) => Promise<void>;
  killChild: () => Promise<void>;
  markReady: (where: string) => void;
  getBoundPort: () => number;
  setLastError: (msg: string) => void;
  onLog: (line: string) => void;
  toRuntimeError: (error: unknown) => E;
  makePortConflictError: (message: string) => E;
}): Promise<void> {
  let deadline = Date.now() + params.budgetMs;
  let preferredError: E | null = null;
  let attempts = 0;
  while (true) {
    attempts += 1;
    try {
      await params.spawnOnce(params.entry, params.preferredPort, deadline, params.signal);
      params.markReady(`port ${params.preferredPort}`);
      return;
    } catch (error) {
      preferredError = params.toRuntimeError(error);
      await params.killChild();
      const canRetry = preferredError.code === 'runtime_startup_timeout'
        && (preferredError.detail as { readyObserved?: boolean } | undefined)?.readyObserved !== true
        && !params.isStopping() && !params.signal.aborted && attempts < params.maxAttempts;
      if (canRetry) {
        params.onLog(
          `runtime boot: no READY within the ${params.budgetMs}ms budget (attempt ${attempts}/${params.maxAttempts}); `
            + 'retrying with a fresh budget - a loaded first boot can exceed one budget while a warm respawn converges fast'
        );
        deadline = Date.now() + params.budgetMs;
        continue;
      }
      if (params.isStopping() || params.signal.aborted || preferredError.code !== 'runtime_port_conflict' || Date.now() >= deadline) {
        params.setLastError(preferredError.message);
        throw preferredError;
      }
      params.onLog(`runtime boot: preferred port ${params.preferredPort} conflicted; trying ONE fallback bind (OS-assigned) within the same budget`);
      break;
    }
  }
  await runFallbackPortSpawn(params, deadline, preferredError);
}

async function runFallbackPortSpawn<E extends Error & { code: string }>(
  params: {
    entry: string;
    preferredPort: number;
    budgetMs: number;
    signal: AbortSignal;
    spawnOnce: (entry: string, port: number, deadline: number, signal: AbortSignal) => Promise<void>;
    killChild: () => Promise<void>;
    markReady: (where: string) => void;
    getBoundPort: () => number;
    setLastError: (msg: string) => void;
    toRuntimeError: (error: unknown) => E;
    makePortConflictError: (message: string) => E;
  },
  deadline: number,
  preferredError: E
): Promise<void> {
  try {
    await params.spawnOnce(params.entry, 0, deadline, params.signal);
    params.markReady(`fallback port (requested 0, bound ${params.getBoundPort()})`);
  } catch (error) {
    const fallbackError = params.toRuntimeError(error);
    await params.killChild();
    if (params.signal.aborted) {
      params.setLastError(fallbackError.message);
      throw fallbackError;
    }
    params.setLastError(`preferred: ${preferredError.message}; fallback: ${fallbackError.message}`);
    throw params.makePortConflictError(
      `runtime_port_conflict: preferred port ${params.preferredPort} and the single fallback bind both failed within the ${params.budgetMs}ms startup budget; `
        + `preferred: ${preferredError.message}; fallback: ${fallbackError.message}`
    );
  }
}

export class CrashBurstTracker {
  private readonly bursts = new Map<string, RuntimeCrashNotice & { startedAt: number }>();

  notices(): RuntimeCrashNotice[] {
    return [...this.bursts.values()].map(({ key, category, exitCode, count }) => ({ key, category, exitCode, count }));
  }

  record(category: RuntimeCrashNotice['category'], exitCode: string): RuntimeCrashNotice[] {
    const now = Date.now();
    for (const [key, burst] of this.bursts) {
      if (now - burst.startedAt >= 60_000) this.bursts.delete(key);
    }
    const key = `${category}:${exitCode}`;
    const burst = this.bursts.get(key);
    if (burst) burst.count += 1;
    else this.bursts.set(key, { key, category, exitCode, count: 1, startedAt: now });
    return this.notices();
  }

  clearIfNonEmpty(): boolean {
    if (!this.bursts.size) return false;
    this.bursts.clear();
    return true;
  }
}

