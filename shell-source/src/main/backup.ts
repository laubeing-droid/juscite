/** #161/#164 native maintenance leaf. Data/configuration implementations remain with their owners. */
import { readFileSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

type Document = Record<string, unknown>;
type Stores = Record<string, { ownerPid?: number; [key: string]: unknown }>;
export type BackupOwnerRequest = (path: string) => Promise<unknown>;
export interface BackupPreparation {
  ok: boolean;
  plan: string;
  release?: () => void | Promise<void>;
}
interface ConfigurationItem { restoreKey: string; path: string; mode: 'merge' | 'replace'; }
interface WorkerResult extends Document {
  ok: boolean;
  rollback?: string;
  configuration?: ConfigurationItem[];
  configurationPending?: boolean;
}
export interface BackupMaintenanceBackend {
  captureStores(snapshot: Document, requestOwner: BackupOwnerRequest, mcpSnapshot?: Document): Promise<Stores>;
  runBackupWorker(request: Document): Promise<WorkerResult>;
  readRestoredConfiguration(item: ConfigurationItem): { restoreKey: string; mode: 'merge' | 'replace'; value: unknown };
  mergeRestoredConfiguration(current: Document, incoming: unknown, options: { restoreKey: string; mode: string }): { value: Document; skipped: string[] };
  prepareBackupRollback(request: { stores: Stores; path: string; rollbackDirectory: string; staging: string }): Promise<BackupPreparation>;
  rollbacks(): { items: string[] };
}
export interface BackupMaintenanceOptions {
  dataDir: string;
  backend: BackupMaintenanceBackend;
  checkAccess(stepUp: boolean): Promise<{ ok: boolean; error?: string }>;
  processId(): number | undefined;
  stop(): Promise<void>;
  start(): Promise<unknown>;
  requestOwner: BackupOwnerRequest;
  getSettings(): Document | Promise<Document>;
  applySettings(value: Document): void | Promise<void>;
  getPluginConfig(): Document | Promise<Document>;
  applyPluginConfig(value: Document): void | Promise<void>;
  getMcpConfig?(): Document | Promise<Document>;
  applyMcpConfig?(value: Document): void | Promise<void>;
  /** Append through the existing audit owner while runtime is stopped; close its DB handle before returning. */
  audit(event: Document): void | Promise<void>;
  stopTimeoutMs?: number;
}
export class BackupMaintenanceError extends Error {
  readonly status: number;
  constructor(readonly code: string, readonly details: Document = {}) {
    super(code);
    this.name = 'BackupMaintenanceError';
    this.status = code === 'backup_busy' ? 409 : code.startsWith('access_') ? 403 : 503;
  }
}
const codeOf = (error: unknown): string => {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(code) ? code : 'backup_operation_failed';
};
function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw new BackupMaintenanceError('backup_process_inspection_failed');
  }
}
async function confirmStopped(pids: number[], timeout: number): Promise<void> {
  const deadline = Date.now() + timeout;
  do {
    if (pids.every(pid => !processAlive(pid))) return;
    await new Promise(resolveWait => setTimeout(resolveWait, 40));
  } while (Date.now() < deadline);
  throw new BackupMaintenanceError('backup_process_still_running', { restartAllowed: false });
}

export function createBackupCoordinator(options: BackupMaintenanceOptions) {
  const backend = options.backend;
  const dataDir = resolve(options.dataDir);
  const rollbackDirectory = join(dataDir, 'rollback-points');
  const jobsDirectory = join(dataDir, 'backup-jobs');
  let busy = false;
  const checkedPlan = (preparation: BackupPreparation): { requiredPids?: number[] } => {
    if (preparation?.ok !== true || typeof preparation.plan !== 'string' || !isAbsolute(preparation.plan)) {
      throw new BackupMaintenanceError('backup_plan_invalid');
    }
    const path = realpathSync(preparation.plan);
    const part = relative(realpathSync(jobsDirectory), path);
    if (!part || part.startsWith('..') || isAbsolute(part) || basename(path) !== 'restore-plan.json') throw new BackupMaintenanceError('backup_plan_invalid');
    return JSON.parse(readFileSync(path, 'utf8')) as { requiredPids?: number[] };
  };
  const execute = async (input: BackupPreparation | string, manual: boolean): Promise<Document> => {
    if (busy) throw new BackupMaintenanceError('backup_busy');
    busy = true;
    let preparation: BackupPreparation | undefined;
    let settings: Document | undefined, plugins: Document | undefined, mcp: Document | undefined, stores: Stores | undefined;
    let runtimePid: number | undefined;
    let ownerPids: number[] = [], allPids: number[] = [], pointsBefore: string[] = [];
    let stopAttempted = false, stopped = false, applyAttempted = false, committed = false;
    let result: WorkerResult | undefined;
    let retained = false;
    try {
      if (!manual) { const supplied = input as BackupPreparation; preparation = { ok: supplied?.ok, plan: supplied?.plan }; checkedPlan(preparation); }
      const access = await options.checkAccess(true);
      if (!access.ok) throw new BackupMaintenanceError(typeof access.error === 'string' && /^access_[a-z_]+$/.test(access.error) ? access.error : 'access_step_up_required');
      if (![options.getSettings, options.applySettings, options.getPluginConfig, options.applyPluginConfig, options.audit, options.requestOwner].every(value => typeof value === 'function')) {
        throw new BackupMaintenanceError('backup_configuration_owner_missing');
      }
      settings = structuredClone(await options.getSettings());
      plugins = structuredClone(await options.getPluginConfig());
      if (options.getMcpConfig && options.applyMcpConfig) mcp = structuredClone(await options.getMcpConfig());
      stores = await backend.captureStores(settings, options.requestOwner, mcp);
      runtimePid = options.processId();
      if (!Number.isInteger(runtimePid) || !runtimePid || runtimePid <= 0 || runtimePid === process.pid) throw new BackupMaintenanceError('backup_owned_runtime_missing');
      ownerPids = [...new Set(Object.values(stores).map(spec => spec.ownerPid).filter((pid): pid is number => Number.isInteger(pid) && !!pid && pid > 0))];
      if (ownerPids.includes(process.pid)) throw new BackupMaintenanceError('backup_process_identity_invalid');
      if (manual) preparation = await backend.prepareBackupRollback({ stores, path: input as string, rollbackDirectory,
        staging: join(jobsDirectory, 'manual-rollback-' + randomUUID(), 'restore') });
      const plan = checkedPlan(preparation!);
      const plannedPids = plan.requiredPids ?? [];
      if (!Array.isArray(plannedPids) || plannedPids.some(pid => !Number.isInteger(pid) || pid <= 0 || pid === process.pid)) throw new BackupMaintenanceError('backup_plan_invalid');
      allPids = [...new Set([runtimePid, ...ownerPids, ...plannedPids])];
      pointsBefore = backend.rollbacks().items;
      stopAttempted = true;
      await options.stop();
      await confirmStopped(allPids, options.stopTimeoutMs ?? 10_000);
      stopped = true;
      applyAttempted = true;
      result = await backend.runBackupWorker({ operation: 'apply', stores, plan: preparation!.plan, rollbackDirectory, runtimePid });
      const skipped: string[] = [];
      const restoredKeys = new Set<string>();
      for (const item of result.configuration ?? []) {
        const restored = backend.readRestoredConfiguration(item);
        if (restoredKeys.has(restored.restoreKey)) throw new BackupMaintenanceError('backup_configuration_invalid');
        restoredKeys.add(restored.restoreKey);
        if (!['plugins', 'shell-settings', 'mcp-settings'].includes(restored.restoreKey)) throw new BackupMaintenanceError('backup_configuration_invalid');
        if (restored.restoreKey === 'mcp-settings' && (!mcp || !options.applyMcpConfig)) throw new BackupMaintenanceError('backup_configuration_owner_missing');
        const current = restored.restoreKey === 'plugins' ? plugins : restored.restoreKey === 'mcp-settings' ? mcp! : settings;
        const merged = backend.mergeRestoredConfiguration(current, restored.value, restored);
        skipped.push(...merged.skipped);
        if (restored.restoreKey === 'plugins') await options.applyPluginConfig(merged.value);
        else if (restored.restoreKey === 'mcp-settings') await options.applyMcpConfig!(merged.value);
        else await options.applySettings(merged.value);
      }
      await options.audit({ kind: manual ? 'backup.rollback.complete' : 'backup.restore.complete', runtimePid, ownerPids,
        rollback: result.rollback, skippedConfiguration: skipped });
      result.configurationPending = false;
      committed = true;
      // After commit, a failed start must not cause writes underneath a possibly
      // newly spawned runtime. Keep the verified restored data and recovery point.
      try { await options.start(); }
      catch { retained = true; throw new BackupMaintenanceError('backup_restart_failed', { committed: true, configurationPending: false, rollback: result.rollback, restartAllowed: false }); }
      return { ...result, configurationPending: false, restarted: true, runtimePid, ownerPids, skippedConfiguration: skipped };
    } catch (error) {
      if (committed) throw error;
      if (!stopAttempted) throw error instanceof BackupMaintenanceError ? error : new BackupMaintenanceError(codeOf(error));
      if (!stopped) {
        try { await confirmStopped(allPids, options.stopTimeoutMs ?? 10_000); stopped = true; }
        catch { retained = true; throw new BackupMaintenanceError('backup_process_still_running', { restartAllowed: false }); }
      }
      let rollback = result?.rollback;
      let recoveryFailed = codeOf(error) === 'backup_rollback_failed';
      if (applyAttempted && !recoveryFailed && codeOf(error) !== 'backup_restore_failed_rolled_back') {
        if (!rollback) {
          const created = backend.rollbacks().items.filter(path => !pointsBefore.includes(path));
          if (created.length === 1) rollback = created[0];
          else if (created.length > 1) recoveryFailed = true;
        }
        if (rollback) {
          try { await backend.runBackupWorker({ operation: 'rollback', stores, path: rollback, rollbackDirectory, runtimePid }); }
          catch { recoveryFailed = true; }
        }
      }
      try { await options.applyPluginConfig(plugins!); await options.applySettings(settings!); if (mcp) await options.applyMcpConfig!(mcp); }
      catch { recoveryFailed = true; }
      if (recoveryFailed) {
        retained = true;
        throw new BackupMaintenanceError('backup_rollback_failed', { rollback, restartAllowed: false, causeCode: codeOf(error) });
      }
      try { await options.audit({ kind: 'backup.restore.failed_rolled_back', causeCode: codeOf(error), rollback, runtimePid, ownerPids }); }
      catch { retained = true; throw new BackupMaintenanceError('backup_audit_failed', { rollback, restartAllowed: false }); }
      try { await options.start(); }
      catch { retained = true; throw new BackupMaintenanceError('backup_restart_failed', { rollback, restartAllowed: false, committed: false }); }
      throw new BackupMaintenanceError('backup_restore_failed_rolled_back', { rollback, restarted: true, causeCode: codeOf(error) });
    } finally {
      // Failed rollback retains every selected/recovery byte for manual repair.
      try { if (!retained) await preparation?.release?.(); }
      finally { busy = false; }
    }
  };
  return {
    restore: (preparation: BackupPreparation) => execute(preparation, false),
    rollback: (path: string) => execute(path, true),
    get busy(): boolean { return busy; },
  };
}
