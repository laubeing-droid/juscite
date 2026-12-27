/** Native maintenance assembly. Archive, configuration and account rules stay with P. */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createBackupCoordinator, BackupMaintenanceError, type BackupMaintenanceBackend } from './backup.js';
import { LOOPBACK_HOST, PLUGIN_API_PREFIX, WORKSPACE_API_PREFIX, writeFileAtomic } from './main-utils.js';
import type { RuntimeSupervisor, RuntimeRequestResult } from './runtime-client.js';
import type { PluginManifestOwner } from './plugin-manifest.js';
import type { McpConfigurationOwner } from './mcp-configuration.js';

type Document = Record<string, unknown>;
type Stores = Awaited<ReturnType<BackupMaintenanceBackend['captureStores']>>;
type AccessOwner = {
  handle(request: Request): Promise<Response>;
  authorizeRequest(request: Request, options?: { stepUp: boolean }): Promise<{ ok: boolean; error?: string }>;
  close(): Promise<void>;
};
interface RecoveryRecord {
  version: 1; dataDir: string; phase: 'applying' | 'ready'; stores: Stores;
  settings: Document; plugins: Document; mcp?: Document; pids: number[]; pointsBefore: string[];
}
interface BackupPlugin {
  backupStores(dataDir: string): Stores;
  collectBackupAssets(input: Document): Promise<Stores>;
  sanitizeBackupConfiguration(value: unknown): Document;
  sanitizeMcpPreferences(value: unknown): Document;
  runBackupWorker(request: Document, options?: { python: string }): ReturnType<BackupMaintenanceBackend['runBackupWorker']>;
  readRestoredConfiguration: BackupMaintenanceBackend['readRestoredConfiguration'];
  mergeRestoredConfiguration: BackupMaintenanceBackend['mergeRestoredConfiguration'];
  prepareBackupRollback(request: Parameters<BackupMaintenanceBackend['prepareBackupRollback']>[0], options?: { python: string }): ReturnType<BackupMaintenanceBackend['prepareBackupRollback']>;
  createBackupService(input: Document): { rollbacks(): { items: string[] } };
}
export interface BackupBridgeOptions {
  dataDir: string;
  pluginRoot: string;
  python: string;
  runtime: RuntimeSupervisor;
  manifest: PluginManifestOwner;
  mcpConfiguration?: McpConfigurationOwner;
  getSettings(): Document;
  applySettings(value: Document): void;
  chooseOutputDirectory?(): Promise<string | null>;
  keychain: { get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void>; delete(name: string): Promise<void> };
}
export const backupRecoveryPath = (dataDir: string): string => join(resolve(dataDir), 'backup-jobs', 'native-recovery.json');

const OFFLINE_ACCESS_ACTIONS = new Set(['status', 'login', 'step-up', 'logout', 'authorize', 'recovery-challenge', 'recover']);
const PROXY_BACKUP_ACTIONS = new Set(['export', 'prepare', 'status', 'cancel', 'rollback-list']);

interface BridgeState {
  options: BackupBridgeOptions;
  marker: string;
  plugin: BackupPlugin;
  createAccessService: (input: Document) => AccessOwner;
  list: { rollbacks(): { items: string[] } };
  getMcpConfig?: () => Document;
  applyMcpConfig?: (value: Document) => void;
  scope?: Stores;
  originalSettings?: Document;
  record?: RecoveryRecord;
  offline?: AccessOwner;
  cookie: string;
  active?: Promise<unknown>;
  phase: string;
  lastCode: string;
}

function readRecoveryRecord(marker: string, dataDir: string): RecoveryRecord {
  const value = JSON.parse(readFileSync(marker, 'utf8')) as RecoveryRecord;
  if (value.version !== 1 || value.dataDir !== resolve(dataDir) || !['applying', 'ready'].includes(value.phase)
    || !value.stores || !value.settings || !value.plugins || !Array.isArray(value.pids) || !Array.isArray(value.pointsBefore)
    || value.pids.some(pid => !Number.isInteger(pid) || pid <= 0 || pid === process.pid)) {
    throw new BackupMaintenanceError('backup_recovery_invalid');
  }
  return value;
}

function confirmRecordPidsStopped(marker: string, dataDir: string): void {
  for (const pid of readRecoveryRecord(marker, dataDir).pids) {
    try { process.kill(pid, 0); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') continue; throw error; }
    throw new BackupMaintenanceError('backup_process_still_running', { restartAllowed: false });
  }
}

function buildAccessRequest(cookie: string, action = 'authorize', method = 'GET', body?: string): Request {
  return new Request(`http://${LOOPBACK_HOST}/api/juscite-workspace/access/${action}`, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body })
  });
}

function saveRecoveryRecord(st: BridgeState, value: RecoveryRecord): void {
  writeFileAtomic(st.marker, JSON.stringify(value), { mode: 0o600, uniqueTmp: true });
  st.record = value;
}

async function resumeAfterMaintenance(st: BridgeState): Promise<void> {
  const current = st.record || readRecoveryRecord(st.marker, st.options.dataDir);
  saveRecoveryRecord(st, { ...current, phase: 'ready' });
  st.phase = 'restarting';
  await st.offline?.close();
  st.offline = undefined;
  st.cookie = '';
  await st.options.runtime.resumeAfterMaintenance();
  rmSync(st.marker);
  st.record = undefined;
  st.phase = 'completed';
  st.lastCode = '';
}

async function runExitBackup(st: BridgeState): Promise<string> {
  if (existsSync(st.marker) || st.active || !existsSync(join(st.options.dataDir, 'backup-jobs', 'exit.json'))) {
    return 'backup_exit_skipped';
  }
  const signal = AbortSignal.timeout(30_000);
  const post = async () => {
    const base = `${WORKSPACE_API_PREFIX}/backup/`;
    const config = await st.options.runtime.request(base + 'exit-config', 'GET', undefined, signal);
    if (!config.ok || JSON.parse(config.body).enabled !== true) return 'backup_exit_skipped';
    const result = await st.options.runtime.request(base + 'exit', 'POST', JSON.stringify({
      shellSettingsSnapshot: st.plugin.sanitizeBackupConfiguration(st.options.getSettings()),
      mcpSettingsSnapshot: st.getMcpConfig?.()
    }), signal);
    const value = JSON.parse(result.body);
    return result.ok && value.completed ? 'backup_exit_completed' : value.error || value.code || 'backup_exit_failed';
  };
  return Promise.race([
    post(),
    new Promise<string>((done) => signal.addEventListener('abort', () => done('backup_exit_timeout'), { once: true }))
  ]);
}

async function handleOfflineRequest(st: BridgeState, path: string, method: string, body?: string): Promise<RuntimeRequestResult | undefined> {
  if (!existsSync(st.marker) || st.active) return undefined;
  if (path === '/v1/dsh/client-bundles') {
    return { ok: true, status: 200, body: JSON.stringify({ phase: 'final', bundles: [{
      plugin: '@juscite/dsh-workspace/client', platform: 'web',
      code: readFileSync(join(st.options.pluginRoot, 'client/workspace-client.js'), 'utf8'), error: null
    }] }) };
  }
  const prefix = `${WORKSPACE_API_PREFIX}/access/`;
  if (!path.startsWith(prefix)) return undefined;
  const action = path.slice(prefix.length);
  if (!OFFLINE_ACCESS_ACTIONS.has(action)) {
    return { ok: false, status: 409, body: JSON.stringify({ ok: false, error: 'backup_recovery_required' }) };
  }
  confirmRecordPidsStopped(st.marker, st.options.dataDir);
  st.offline ??= st.createAccessService({ dataDir: st.options.dataDir, keychain: st.options.keychain });
  const response = await st.offline.handle(buildAccessRequest(st.cookie, action, method, body));
  const next = response.headers.get('set-cookie');
  if (next) st.cookie = next.split(';')[0]!;
  return { ok: response.ok, status: response.status, body: await response.text() };
}

async function runRecovery(st: BridgeState): Promise<{ ok: true; restarted: true }> {
  confirmRecordPidsStopped(st.marker, st.options.dataDir);
  st.record = readRecoveryRecord(st.marker, st.options.dataDir);
  st.scope = st.record.stores;
  st.phase = 'recovering';
  if (st.record.phase !== 'ready') {
    const points = st.list.rollbacks().items.filter((p) => !st.record!.pointsBefore.includes(p));
    if (points.length > 1) throw new BackupMaintenanceError('backup_recovery_ambiguous');
    if (points[0]) {
      await st.plugin.runBackupWorker(
        { operation: 'rollback', stores: st.scope, path: points[0], rollbackDirectory: join(st.options.dataDir, 'rollback-points'), runtimePid: st.record.pids[0] },
        { python: st.options.python }
      );
    }
    const settings = st.plugin.mergeRestoredConfiguration(st.options.getSettings(), st.record.settings, { restoreKey: 'shell-settings', mode: 'replace' });
    const plugins = st.plugin.mergeRestoredConfiguration(st.options.manifest.get() as unknown as Document, st.record.plugins, { restoreKey: 'plugins', mode: 'replace' });
    st.options.manifest.set(plugins.value);
    st.options.applySettings(settings.value);
    if (st.record.mcp) {
      if (!st.getMcpConfig || !st.applyMcpConfig) throw new BackupMaintenanceError('backup_configuration_owner_missing');
      const mcp = st.plugin.mergeRestoredConfiguration(st.getMcpConfig(), st.record.mcp, { restoreKey: 'mcp-settings', mode: 'replace' });
      st.applyMcpConfig(mcp.value);
    }
    await st.plugin.runBackupWorker({ operation: 'audit', stores: st.scope, event: { kind: 'backup.recovery.complete', rollback: points[0] || null } }, { python: st.options.python });
  }
  await resumeAfterMaintenance(st);
  return { ok: true, restarted: true };
}

async function dispatchProxyBackupAction(st: BridgeState, payload: Document): Promise<unknown> {
  const action = String(payload.action);
  if (!PROXY_BACKUP_ACTIONS.has(action)) throw new BackupMaintenanceError('backup_action_invalid');
  const params = { ...payload };
  delete params.action;
  if (action === 'export' || action === 'prepare') {
    params.shellSettingsSnapshot = st.plugin.sanitizeBackupConfiguration(st.options.getSettings());
    if (st.getMcpConfig) params.mcpSettingsSnapshot = st.getMcpConfig();
    else delete params.mcpSettingsSnapshot;
  }
  const get = action === 'status' || action === 'rollback-list';
  const suffix = action === 'status' ? `status?job=${encodeURIComponent(String(payload.job || ''))}` : action === 'rollback-list' ? 'rollback' : action;
  const result = await st.options.runtime.request(`${WORKSPACE_API_PREFIX}/backup/${suffix}`, get ? 'GET' : 'POST', get ? undefined : JSON.stringify(params));
  const value = JSON.parse(result.body) as Document;
  if (!result.ok) throw new BackupMaintenanceError(typeof value.code === 'string' ? value.code : 'backup_operation_failed');
  return value;
}

function buildCoordinator(st: BridgeState, checkAccess: (stepUp: boolean) => Promise<{ ok: boolean; error?: string }>) {
  return createBackupCoordinator({
    dataDir: st.options.dataDir,
    backend: {
      captureStores: async (snapshot, owner, mcpSnapshot) => {
        st.originalSettings = snapshot;
        st.scope = await st.plugin.collectBackupAssets({ dataDir: st.options.dataDir, manifestPath: st.options.manifest.ensure(), shellSettingsSnapshot: snapshot, mcpSettingsSnapshot: mcpSnapshot, requestOwner: owner });
        return st.scope;
      },
      runBackupWorker: (request) => st.plugin.runBackupWorker(request, { python: st.options.python }),
      readRestoredConfiguration: st.plugin.readRestoredConfiguration,
      mergeRestoredConfiguration: st.plugin.mergeRestoredConfiguration,
      prepareBackupRollback: (request) => st.plugin.prepareBackupRollback(request, { python: st.options.python }),
      rollbacks: () => st.list.rollbacks()
    },
    checkAccess,
    processId: () => st.options.runtime.processId(),
    requestOwner: async (path: string) => {
      const reply = await st.options.runtime.request(`${PLUGIN_API_PREFIX}${path}`, 'GET');
      if (!reply.ok) throw new BackupMaintenanceError('backup_owner_unavailable');
      return JSON.parse(reply.body);
    },
    getSettings: st.options.getSettings,
    applySettings: st.options.applySettings,
    getMcpConfig: st.getMcpConfig,
    applyMcpConfig: st.applyMcpConfig,
    getPluginConfig: () => st.options.manifest.get() as unknown as Document,
    applyPluginConfig: (value) => st.options.manifest.set(value),
    audit: async (event) => {
      await st.plugin.runBackupWorker({ operation: 'audit', stores: st.scope || readRecoveryRecord(st.marker, st.options.dataDir).stores, event }, { python: st.options.python });
    },
    stop: async () => {
      const pid = st.options.runtime.processId();
      saveRecoveryRecord(st, {
        version: 1, dataDir: resolve(st.options.dataDir), phase: 'applying', stores: st.scope!,
        settings: st.plugin.sanitizeBackupConfiguration(st.originalSettings),
        plugins: st.plugin.sanitizeBackupConfiguration(st.options.manifest.get()),
        ...(st.getMcpConfig ? { mcp: st.getMcpConfig() } : {}),
        pids: [...new Set([pid!, ...Object.values(st.scope!).map((r) => r.ownerPid).filter((id): id is number => Number.isInteger(id) && !!id)])],
        pointsBefore: st.list.rollbacks().items
      });
      st.phase = 'restoring';
      await st.options.runtime.pauseForMaintenance();
    },
    start: () => resumeAfterMaintenance(st)
  });
}

async function handleBridgeAction(
  st: BridgeState,
  payload: Document,
  checkAccess: (stepUp: boolean) => Promise<{ ok: boolean; error?: string }>,
  perform: (work: () => Promise<unknown>) => Promise<unknown>,
  coordinator: ReturnType<typeof createBackupCoordinator>
): Promise<unknown> {
  if (st.active) throw new BackupMaintenanceError('backup_busy');
  const action = payload.action;
  const access = await checkAccess(['apply', 'rollback', 'recover'].includes(String(action)));
  if (!access.ok) throw new BackupMaintenanceError(access.error || 'access_login_required');
  if (action === 'recover') return perform(() => runRecovery(st));
  if (existsSync(st.marker)) throw new BackupMaintenanceError('backup_recovery_required');
  if (action === 'pick-output-directory') {
    if (!st.options.chooseOutputDirectory) throw new BackupMaintenanceError('backup_picker_unavailable');
    const directory = await st.options.chooseOutputDirectory();
    return directory ? { cancelled: false, directory } : { cancelled: true };
  }
  if (action === 'apply') return perform(async () => {
    const res = await st.options.runtime.request(`${WORKSPACE_API_PREFIX}/backup/status?job=${encodeURIComponent(String(payload.job || ''))}`, 'GET');
    const value = JSON.parse(res.body) as { job?: { operation?: string; status?: string; result?: { ok: boolean; plan: string } } };
    if (!res.ok || value.job?.operation !== 'prepare' || value.job.status !== 'completed' || !value.job.result) throw new BackupMaintenanceError('backup_plan_invalid');
    return coordinator.restore(value.job.result);
  });
  if (action === 'rollback') return perform(() => coordinator.rollback(String(payload.path || '')));
  return dispatchProxyBackupAction(st, payload);
}

export function createBackupBridge(options: BackupBridgeOptions) {
  const localRequire = createRequire(__filename);
  const plugin = localRequire(join(options.pluginRoot, 'backup.js')) as BackupPlugin;
  const { createAccessService } = localRequire(join(options.pluginRoot, 'access.js')) as { createAccessService(input: Document): AccessOwner };
  const marker = backupRecoveryPath(options.dataDir);
  const st: BridgeState = {
    options, marker, plugin, createAccessService,
    list: plugin.createBackupService({ dataDir: options.dataDir }),
    getMcpConfig: options.mcpConfiguration ? () => plugin.sanitizeMcpPreferences(JSON.parse(options.mcpConfiguration!.get(true).content)) : undefined,
    applyMcpConfig: options.mcpConfiguration ? (value: Document) => {
      const current = JSON.parse(options.mcpConfiguration!.get(true).content) as Document;
      options.mcpConfiguration!.set(JSON.stringify(plugin.mergeRestoredConfiguration(current, value, { restoreKey: 'mcp-settings', mode: 'replace' }).value));
    } : undefined,
    cookie: '', phase: existsSync(marker) ? 'recovery_required' : 'idle', lastCode: ''
  };
  const checkAccess = async (stepUp: boolean) => {
    if (!existsSync(st.marker)) return options.runtime.checkAccess(stepUp);
    confirmRecordPidsStopped(st.marker, options.dataDir);
    st.offline ??= createAccessService({ dataDir: options.dataDir, keychain: options.keychain });
    return st.offline.authorizeRequest(buildAccessRequest(st.cookie), { stepUp });
  };
  const coordinator = buildCoordinator(st, checkAccess);
  const perform = async (work: () => Promise<unknown>): Promise<unknown> => {
    if (st.active) throw new BackupMaintenanceError('backup_busy');
    st.active = work();
    try { return await st.active; }
    catch (error) {
      st.lastCode = (error as { code?: string }).code || 'backup_operation_failed';
      st.phase = existsSync(st.marker) ? 'recovery_required' : 'failed';
      throw error;
    } finally { st.active = undefined; }
  };
  return {
    blocked: () => existsSync(st.marker),
    runExitBackup: () => runExitBackup(st),
    state: () => ({ busy: !!st.active, blocked: existsSync(st.marker), phase: st.phase, code: st.lastCode }),
    offlineRequest: (path: string, method: string, body?: string) => handleOfflineRequest(st, path, method, body),
    action: (payload: Document) => handleBridgeAction(st, payload, checkAccess, perform, coordinator),
    close: async (): Promise<void> => { if (st.active) await st.active; await st.offline?.close(); }
  };
}
export type BackupBridge = ReturnType<typeof createBackupBridge>;
