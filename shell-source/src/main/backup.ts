/** #161/#164 native maintenance leaf. Data/configuration implementations remain with their owners. */
import { readFileSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_STOP_TIMEOUT_MS } from './main-utils.js';

type Document = Record<string, unknown>;
type Stores = Record<string, { ownerPid?: number; [key: string]: unknown }>;
export type BackupOwnerRequest = (path: string) => Promise<unknown>;
export interface BackupPreparation { ok: boolean; plan: string; release?: () => void | Promise<void>; }
interface ConfigurationItem { restoreKey: string; path: string; mode: 'merge' | 'replace'; }
interface WorkerResult extends Document {
  ok: boolean; rollback?: string; configuration?: ConfigurationItem[]; configurationPending?: boolean;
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
    if (pids.every((pid) => !processAlive(pid))) return;
    await new Promise((done) => setTimeout(done, 40));
  } while (Date.now() < deadline);
  throw new BackupMaintenanceError('backup_process_still_running', { restartAllowed: false });
}

function readCheckedPlan(jobsDirectory: string, preparation: BackupPreparation): { requiredPids?: number[] } {
  if (preparation?.ok !== true || typeof preparation.plan !== 'string' || !isAbsolute(preparation.plan)) {
    throw new BackupMaintenanceError('backup_plan_invalid');
  }
  const path = realpathSync(preparation.plan);
  const part = relative(realpathSync(jobsDirectory), path);
  if (!part || part.startsWith('..') || isAbsolute(part) || basename(path) !== 'restore-plan.json') {
    throw new BackupMaintenanceError('backup_plan_invalid');
  }
  return JSON.parse(readFileSync(path, 'utf8')) as { requiredPids?: number[] };
}

async function applyRestoredConfigurations(
  options: BackupMaintenanceOptions,
  items: ConfigurationItem[],
  snapshots: { settings: Document; plugins: Document; mcp?: Document }
): Promise<string[]> {
  const skipped: string[] = [];
  const restoredKeys = new Set<string>();
  for (const item of items) {
    const restored = options.backend.readRestoredConfiguration(item);
    if (restoredKeys.has(restored.restoreKey) || !['plugins', 'shell-settings', 'mcp-settings'].includes(restored.restoreKey)) {
      throw new BackupMaintenanceError('backup_configuration_invalid');
    }
    restoredKeys.add(restored.restoreKey);
    if (restored.restoreKey === 'mcp-settings' && (!snapshots.mcp || !options.applyMcpConfig)) {
      throw new BackupMaintenanceError('backup_configuration_owner_missing');
    }
    const current = restored.restoreKey === 'plugins' ? snapshots.plugins : restored.restoreKey === 'mcp-settings' ? snapshots.mcp! : snapshots.settings;
    const merged = options.backend.mergeRestoredConfiguration(current, restored.value, restored);
    skipped.push(...merged.skipped);
    if (restored.restoreKey === 'plugins') await options.applyPluginConfig(merged.value);
    else if (restored.restoreKey === 'mcp-settings') await options.applyMcpConfig!(merged.value);
    else await options.applySettings(merged.value);
  }
  return skipped;
}

async function prepareExecutionContext(
  options: BackupMaintenanceOptions,
  jobsDirectory: string,
  rollbackDirectory: string,
  input: BackupPreparation | string,
  manual: boolean
) {
  let preparation: BackupPreparation | undefined;
  if (!manual) {
    const supplied = input as BackupPreparation;
    preparation = { ok: supplied?.ok, plan: supplied?.plan };
    readCheckedPlan(jobsDirectory, preparation);
  }
  const access = await options.checkAccess(true);
  if (!access.ok) throw new BackupMaintenanceError(typeof access.error === 'string' && /^access_[a-z_]+$/.test(access.error) ? access.error : 'access_step_up_required');
  if (![options.getSettings, options.applySettings, options.getPluginConfig, options.applyPluginConfig, options.audit, options.requestOwner].every((fn) => typeof fn === 'function')) {
    throw new BackupMaintenanceError('backup_configuration_owner_missing');
  }
  const settings = structuredClone(await options.getSettings());
  const plugins = structuredClone(await options.getPluginConfig());
  const mcp = options.getMcpConfig && options.applyMcpConfig ? structuredClone(await options.getMcpConfig()) : undefined;
  const stores = await options.backend.captureStores(settings, options.requestOwner, mcp);
  const runtimePid = options.processId();
  if (!Number.isInteger(runtimePid) || !runtimePid || runtimePid <= 0 || runtimePid === process.pid) throw new BackupMaintenanceError('backup_owned_runtime_missing');
  const ownerPids = [...new Set(Object.values(stores).map((s) => s.ownerPid).filter((pid): pid is number => Number.isInteger(pid) && !!pid && pid > 0))];
  if (ownerPids.includes(process.pid)) throw new BackupMaintenanceError('backup_process_identity_invalid');
  if (manual) {
    preparation = await options.backend.prepareBackupRollback({
      stores, path: input as string, rollbackDirectory, staging: join(jobsDirectory, `manual-rollback-${randomUUID()}`, 'restore')
    });
  }
  const plannedPids = readCheckedPlan(jobsDirectory, preparation!).requiredPids ?? [];
  if (!Array.isArray(plannedPids) || plannedPids.some((pid) => !Number.isInteger(pid) || pid <= 0 || pid === process.pid)) {
    throw new BackupMaintenanceError('backup_plan_invalid');
  }
  return {
    preparation: preparation!, settings, plugins, mcp, stores, runtimePid, ownerPids,
    allPids: [...new Set([runtimePid, ...ownerPids, ...plannedPids])],
    pointsBefore: options.backend.rollbacks().items
  };
}

interface RollbackContext {
  options: BackupMaintenanceOptions;
  rollbackDirectory: string;
  stopped: boolean;
  applyAttempted: boolean;
  allPids: number[];
  pointsBefore: string[];
  runtimePid?: number;
  ownerPids: number[];
  stores?: Stores;
  settings?: Document;
  plugins?: Document;
  mcp?: Document;
  result?: WorkerResult;
}

async function handleExecutionRollback(error: unknown, rc: RollbackContext): Promise<never> {
  if (!rc.stopped) {
    try { await confirmStopped(rc.allPids, rc.options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS); }
    catch { throw new BackupMaintenanceError('backup_process_still_running', { restartAllowed: false }); }
  }
  let rollback = rc.result?.rollback;
  let recoveryFailed = codeOf(error) === 'backup_rollback_failed';
  if (rc.applyAttempted && !recoveryFailed && codeOf(error) !== 'backup_restore_failed_rolled_back') {
    if (!rollback) {
      const created = rc.options.backend.rollbacks().items.filter((p) => !rc.pointsBefore.includes(p));
      if (created.length === 1) rollback = created[0];
      else if (created.length > 1) recoveryFailed = true;
    }
    if (rollback) {
      try { await rc.options.backend.runBackupWorker({ operation: 'rollback', stores: rc.stores, path: rollback, rollbackDirectory: rc.rollbackDirectory, runtimePid: rc.runtimePid }); }
      catch { recoveryFailed = true; }
    }
  }
  try { await rc.options.applyPluginConfig(rc.plugins!); await rc.options.applySettings(rc.settings!); if (rc.mcp) await rc.options.applyMcpConfig!(rc.mcp); }
  catch { recoveryFailed = true; }
  if (recoveryFailed) throw new BackupMaintenanceError('backup_rollback_failed', { rollback, restartAllowed: false, causeCode: codeOf(error) });
  try { await rc.options.audit({ kind: 'backup.restore.failed_rolled_back', causeCode: codeOf(error), rollback, runtimePid: rc.runtimePid, ownerPids: rc.ownerPids }); }
  catch { throw new BackupMaintenanceError('backup_audit_failed', { rollback, restartAllowed: false }); }
  try { await rc.options.start(); }
  catch { throw new BackupMaintenanceError('backup_restart_failed', { rollback, restartAllowed: false, committed: false }); }
  throw new BackupMaintenanceError('backup_restore_failed_rolled_back', { rollback, restarted: true, causeCode: codeOf(error) });
}

export function createBackupCoordinator(options: BackupMaintenanceOptions) {
  const dataDir = resolve(options.dataDir);
  const rollbackDirectory = join(dataDir, 'rollback-points');
  const jobsDirectory = join(dataDir, 'backup-jobs');
  let busy = false;

  const execute = async (input: BackupPreparation | string, manual: boolean): Promise<Document> => {
    if (busy) throw new BackupMaintenanceError('backup_busy');
    busy = true;
    let preparation: BackupPreparation | undefined;
    let stopAttempted = false, committed = false, retained = false;
    const rc: RollbackContext = { options, rollbackDirectory, stopped: false, applyAttempted: false, allPids: [], pointsBefore: [], ownerPids: [] };
    try {
      const prep = await prepareExecutionContext(options, jobsDirectory, rollbackDirectory, input, manual);
      preparation = prep.preparation;
      Object.assign(rc, { allPids: prep.allPids, pointsBefore: prep.pointsBefore, runtimePid: prep.runtimePid, ownerPids: prep.ownerPids, stores: prep.stores, settings: prep.settings, plugins: prep.plugins, mcp: prep.mcp });
      stopAttempted = true;
      await options.stop();
      await confirmStopped(prep.allPids, options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS);
      rc.stopped = true;
      rc.applyAttempted = true;
      rc.result = await options.backend.runBackupWorker({ operation: 'apply', stores: prep.stores, plan: preparation.plan, rollbackDirectory, runtimePid: prep.runtimePid });
      const skipped = await applyRestoredConfigurations(options, rc.result.configuration ?? [], prep);
      await options.audit({ kind: manual ? 'backup.rollback.complete' : 'backup.restore.complete', runtimePid: prep.runtimePid, ownerPids: prep.ownerPids, rollback: rc.result.rollback, skippedConfiguration: skipped });
      rc.result.configurationPending = false;
      committed = true;
      try { await options.start(); }
      catch { retained = true; throw new BackupMaintenanceError('backup_restart_failed', { committed: true, configurationPending: false, rollback: rc.result.rollback, restartAllowed: false }); }
      return { ...rc.result, configurationPending: false, restarted: true, runtimePid: prep.runtimePid, ownerPids: prep.ownerPids, skippedConfiguration: skipped };
    } catch (error) {
      if (committed) throw error;
      if (!stopAttempted) throw error instanceof BackupMaintenanceError ? error : new BackupMaintenanceError(codeOf(error));
      try { return await handleExecutionRollback(error, rc); }
      catch (rollbackError) {
        if ((rollbackError as BackupMaintenanceError).code !== 'backup_restore_failed_rolled_back') retained = true;
        throw rollbackError;
      }
    } finally {
      try { if (!retained) await preparation?.release?.(); }
      finally { busy = false; }
    }
  };

  return {
    restore: (preparation: BackupPreparation) => execute(preparation, false),
    rollback: (path: string) => execute(path, true),
    get busy(): boolean { return busy; }
  };
}
