export interface QuitStageBudgets {
  maintenanceMs: number;
  runtimeBootJoinMs: number;
  runtimeStopMs: number;
  logsCloseMs: number;
}

export interface QuitMetrics {
  sseMs: number;
  runtimeMs: number;
  maintenanceMs: number;
  totalMs: number;
  timedOutStages: string[];
}

export const DEFAULT_QUIT_BUDGETS: QuitStageBudgets = {
  maintenanceMs: 2_000,
  runtimeBootJoinMs: 1_500,
  runtimeStopMs: 3_500,
  logsCloseMs: 1_000
};

export interface QuitSequenceDeps {
  maintenance: { close: () => Promise<void>; runExitBackup: () => Promise<string> };
  runtimeBoot: Promise<void>;
  runtime: {
    stop: () => Promise<void>;
    destroyAllSseStreams?: () => number;
    cancelCurrentGeneration?: () => boolean;
  };
  logs: {
    append: (entry: { category: string; message: string }) => void;
    closeActiveSession: () => Promise<void>;
  };
}

async function runBounded<T>(
  work: () => Promise<T>,
  timeoutMs: number
): Promise<{ timedOut: boolean; value?: T; error?: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const task = Promise.resolve().then(work).then(
      (value) => ({ timedOut: false, value }),
      (error: unknown) => ({ timedOut: false, error })
    );
    const guard = new Promise<{ timedOut: true }>((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), Math.max(1, timeoutMs));
      timer.unref?.();
    });
    return await Promise.race([task, guard]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runMaintenanceStage(
  deps: QuitSequenceDeps,
  budgets: QuitStageBudgets,
  timedOutStages: string[]
): Promise<number> {
  const startedAt = Date.now();
  let closed = false;
  const closeRes = await runBounded(() => deps.maintenance.close(), budgets.maintenanceMs);
  if (closeRes.timedOut) {
    timedOutStages.push('maintenance-close');
    deps.logs.append({ category: 'backup', message: `quit: maintenance.close timed out after ${budgets.maintenanceMs}ms` });
  } else if (closeRes.error !== undefined) {
    deps.logs.append({ category: 'backup', message: closeRes.error instanceof Error ? closeRes.error.message : 'backup_operation_failed' });
  } else {
    closed = true;
  }
  const bootRes = await runBounded(() => deps.runtimeBoot, budgets.runtimeBootJoinMs);
  if (bootRes.timedOut) {
    timedOutStages.push('runtime-boot-join');
    deps.logs.append({ category: 'boot', message: `quit: runtimeBoot join timed out after ${budgets.runtimeBootJoinMs}ms` });
  }
  if (closed) {
    const remaining = Math.max(200, budgets.maintenanceMs - (Date.now() - startedAt));
    const exitRes = await runBounded(() => deps.maintenance.runExitBackup(), remaining);
    if (exitRes.timedOut) {
      timedOutStages.push('maintenance-exit-backup');
      deps.logs.append({ category: 'backup', message: `quit: runExitBackup timed out after ${remaining}ms` });
    } else if (exitRes.error !== undefined) {
      deps.logs.append({ category: 'backup', message: 'backup_exit_failed' });
    } else if (typeof exitRes.value === 'string') {
      deps.logs.append({ category: 'backup', message: exitRes.value });
    }
  }
  return Math.max(0, Date.now() - startedAt);
}

/** Execute bounded before-quit disposal stages and record per-stage timings. */
export async function runBoundedBeforeQuitSequence(
  deps: QuitSequenceDeps,
  budgets: Partial<QuitStageBudgets> = {}
): Promise<QuitMetrics> {
  const cfg: QuitStageBudgets = { ...DEFAULT_QUIT_BUDGETS, ...budgets };
  const totalStart = Date.now();
  const timedOutStages: string[] = [];

  const sseStart = Date.now();
  try { deps.runtime.cancelCurrentGeneration?.(); } catch { /* ignore */ }
  const destroyedSse = (() => {
    try { return deps.runtime.destroyAllSseStreams?.() ?? 0; } catch { return 0; }
  })();
  const sseMs = Math.max(0, Date.now() - sseStart);
  if (destroyedSse > 0) {
    deps.logs.append({ category: 'boot', message: `quit: destroyed ${destroyedSse} open SSE stream(s)` });
  }

  const maintenanceMs = await runMaintenanceStage(deps, cfg, timedOutStages);

  const runtimeStart = Date.now();
  const stopRes = await runBounded(() => deps.runtime.stop(), cfg.runtimeStopMs);
  if (stopRes.timedOut) {
    timedOutStages.push('runtime-stop');
    deps.logs.append({ category: 'runtime', message: `quit: runtime.stop timed out after ${cfg.runtimeStopMs}ms` });
  } else if (stopRes.error !== undefined) {
    deps.logs.append({ category: 'runtime', message: stopRes.error instanceof Error ? stopRes.error.message : 'runtime_stop_failed' });
  }
  const runtimeMs = Math.max(0, Date.now() - runtimeStart);
  const totalMs = Math.max(0, Date.now() - totalStart);

  deps.logs.append({
    category: 'boot',
    message: `[quit-metrics] sse=${sseMs}ms runtime=${runtimeMs}ms maintenance=${maintenanceMs}ms total=${totalMs}ms`
  });

  const logsRes = await runBounded(() => deps.logs.closeActiveSession(), cfg.logsCloseMs);
  if (logsRes.timedOut || logsRes.error !== undefined) {
    if (logsRes.timedOut) timedOutStages.push('logs-close');
  }
  return { sseMs, runtimeMs, maintenanceMs, totalMs, timedOutStages };
}
