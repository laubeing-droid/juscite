/** Native maintenance assembly. Archive, configuration and account rules stay with P. */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { createBackupCoordinator, BackupMaintenanceError, type BackupMaintenanceBackend } from './backup.js';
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

export function createBackupBridge(options: BackupBridgeOptions) {
  const marker = backupRecoveryPath(options.dataDir);
  const require = createRequire(__filename);
  const plugin = require(join(options.pluginRoot, 'backup.js')) as BackupPlugin;
  const { createAccessService } = require(join(options.pluginRoot, 'access.js')) as { createAccessService(input: Document): AccessOwner };
  const list = plugin.createBackupService({ dataDir: options.dataDir });
  const getMcpConfig = options.mcpConfiguration ? () => plugin.sanitizeMcpPreferences(JSON.parse(options.mcpConfiguration!.get(true).content)) : undefined;
  const applyMcpConfig = options.mcpConfiguration ? (value: Document) => {
    const current = JSON.parse(options.mcpConfiguration!.get(true).content) as Document;
    const merged = plugin.mergeRestoredConfiguration(current, value, { restoreKey: 'mcp-settings', mode: 'replace' });
    options.mcpConfiguration!.set(JSON.stringify(merged.value));
  } : undefined;
  const worker = (request: Document) => plugin.runBackupWorker(request, { python: options.python });
  let scope: Stores | undefined, originalSettings: Document | undefined, record: RecoveryRecord | undefined;
  let offline: AccessOwner | undefined, cookie = '', active: Promise<unknown> | undefined;
  let phase = existsSync(marker) ? 'recovery_required' : 'idle', lastCode = '';
  const save = (value: RecoveryRecord): void => {
    mkdirSync(dirname(marker), { recursive: true });
    const temporary = marker + '.' + randomUUID() + '.tmp';
    try { writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 }); renameSync(temporary, marker); }
    finally { rmSync(temporary, { force: true }); }
    record = value;
  };
  const read = (): RecoveryRecord => {
    const value = JSON.parse(readFileSync(marker, 'utf8')) as RecoveryRecord;
    if (value.version !== 1 || value.dataDir !== resolve(options.dataDir) || !['applying', 'ready'].includes(value.phase)
      || !value.stores || !value.settings || !value.plugins || !Array.isArray(value.pids) || !Array.isArray(value.pointsBefore)
      || value.pids.some(pid => !Number.isInteger(pid) || pid <= 0 || pid === process.pid)) throw new BackupMaintenanceError('backup_recovery_invalid');
    return value;
  };
  const confirmStopped = (): void => {
    for (const pid of read().pids) {
      try { process.kill(pid, 0); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') continue; throw error; }
      throw new BackupMaintenanceError('backup_process_still_running', { restartAllowed: false });
    }
  };
  const blocked = (): boolean => existsSync(marker);
  const account = (): AccessOwner => {
    confirmStopped();
    return offline ??= createAccessService({ dataDir: options.dataDir, keychain: options.keychain });
  };
  const accessRequest = (action = 'authorize', method = 'GET', body?: string): Request => new Request(
    'http://127.0.0.1/api/juscite-workspace/access/' + action,
    { method, headers: { cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body }) });
  const checkAccess = async (stepUp: boolean): Promise<{ ok: boolean; error?: string }> => blocked()
    ? account().authorizeRequest(accessRequest(), { stepUp }) : options.runtime.checkAccess(stepUp);
  const requestOwner = async (path: string): Promise<unknown> => {
    const reply = await options.runtime.request('/v1/dsh/plugin-api' + path, 'GET');
    if (!reply.ok) throw new BackupMaintenanceError('backup_owner_unavailable');
    return JSON.parse(reply.body);
  };
  const audit = async (event: Document): Promise<void> => { await worker({ operation: 'audit', stores: scope || read().stores, event }); };
  const resume = async (): Promise<void> => {
    const current = record || read(); save({ ...current, phase: 'ready' }); phase = 'restarting';
    await offline?.close(); offline = undefined; cookie = '';
    await options.runtime.resumeAfterMaintenance();
    rmSync(marker); record = undefined; phase = 'completed'; lastCode = '';
  };
  const coordinator = createBackupCoordinator({
    dataDir: options.dataDir,
    backend: {
      captureStores: async (snapshot, owner, mcpSnapshot) => {
        originalSettings = snapshot;
        scope = await plugin.collectBackupAssets({ dataDir: options.dataDir, manifestPath: options.manifest.ensure(), shellSettingsSnapshot: snapshot, mcpSettingsSnapshot: mcpSnapshot, requestOwner: owner });
        return scope;
      },
      runBackupWorker: worker,
      readRestoredConfiguration: plugin.readRestoredConfiguration,
      mergeRestoredConfiguration: plugin.mergeRestoredConfiguration,
      prepareBackupRollback: request => plugin.prepareBackupRollback(request, { python: options.python }),
      rollbacks: () => list.rollbacks(),
    },
    checkAccess, processId: () => options.runtime.processId(), requestOwner,
    getSettings: options.getSettings, applySettings: options.applySettings,
    getMcpConfig, applyMcpConfig,
    getPluginConfig: () => options.manifest.get() as unknown as Document,
    applyPluginConfig: value => options.manifest.set(value), audit,
    stop: async () => {
      const pid = options.runtime.processId();
      save({ version: 1, dataDir: resolve(options.dataDir), phase: 'applying', stores: scope!,
        settings: plugin.sanitizeBackupConfiguration(originalSettings), plugins: plugin.sanitizeBackupConfiguration(options.manifest.get()),
        ...(getMcpConfig ? { mcp: getMcpConfig() } : {}),
        pids: [...new Set([pid!, ...Object.values(scope!).map(row => row.ownerPid).filter((id): id is number => Number.isInteger(id) && !!id)])],
        pointsBefore: list.rollbacks().items });
      phase = 'restoring'; await options.runtime.pauseForMaintenance();
    },
    start: resume,
  });
  const perform = async (work: () => Promise<unknown>): Promise<unknown> => {
    if (active) throw new BackupMaintenanceError('backup_busy');
    active = work();
    try { return await active; }
    catch (error) {
      lastCode = (error as { code?: string }).code || 'backup_operation_failed';
      phase = blocked() ? 'recovery_required' : 'failed';
      throw error;
    } finally { active = undefined; }
  };
  return {
    blocked,
    async runExitBackup(): Promise<string> {
      if (blocked() || active || !existsSync(join(options.dataDir,'backup-jobs','exit.json'))) return 'backup_exit_skipped';
      const signal = AbortSignal.timeout(30000);
      const post = async () => {
        const path = '/v1/dsh/plugin-api/api/juscite-workspace/backup/';
        const config = await options.runtime.request(path + 'exit-config', 'GET', undefined, signal);
        if (!config.ok || JSON.parse(config.body).enabled !== true) return 'backup_exit_skipped';
        const result = await options.runtime.request(path + 'exit', 'POST', JSON.stringify({
          shellSettingsSnapshot: plugin.sanitizeBackupConfiguration(options.getSettings()),
          mcpSettingsSnapshot: getMcpConfig?.()
        }), signal);
        const value = JSON.parse(result.body);
        return result.ok && value.completed ? 'backup_exit_completed' : value.error || value.code || 'backup_exit_failed';
      };
      return Promise.race([post(), new Promise<string>(resolve =>
        signal.addEventListener('abort', () => resolve('backup_exit_timeout'), { once: true }))]);
    },
    state: () => ({ busy: !!active, blocked: blocked(), phase, code: lastCode }),
    async offlineRequest(path: string, method: string, body?: string): Promise<RuntimeRequestResult | undefined> {
      if (!blocked() || active) return undefined;
      if (path === '/v1/dsh/client-bundles') return { ok: true, status: 200, body: JSON.stringify({ phase: 'final', bundles: [{
        plugin: '@juscite/dsh-workspace/client', platform: 'web', code: readFileSync(join(options.pluginRoot, 'client/workspace-client.js'), 'utf8'), error: null,
      }] }) };
      const prefix = '/v1/dsh/plugin-api/api/juscite-workspace/access/';
      if (!path.startsWith(prefix)) return undefined;
      const action = path.slice(prefix.length);
      if (!['status', 'login', 'step-up', 'logout', 'authorize', 'recovery-challenge', 'recover'].includes(action)) return { ok: false, status: 409, body: JSON.stringify({ ok: false, error: 'backup_recovery_required' }) };
      const response = await account().handle(accessRequest(action, method, body));
      const next = response.headers.get('set-cookie'); if (next) cookie = next.split(';')[0]!;
      return { ok: response.ok, status: response.status, body: await response.text() };
    },
    async action(payload: Document): Promise<unknown> {
      if (active) throw new BackupMaintenanceError('backup_busy');
      const action = payload.action;
      const access = await checkAccess(['apply', 'rollback', 'recover'].includes(String(action)));
      if (!access.ok) throw new BackupMaintenanceError(access.error || 'access_login_required');
      if (action === 'recover') return perform(async () => {
        confirmStopped(); record = read(); scope = record.stores; phase = 'recovering';
        if (record.phase !== 'ready') {
          const points = list.rollbacks().items.filter(path => !record!.pointsBefore.includes(path));
          if (points.length > 1) throw new BackupMaintenanceError('backup_recovery_ambiguous');
          if (points[0]) await worker({ operation: 'rollback', stores: scope, path: points[0], rollbackDirectory: join(options.dataDir, 'rollback-points'), runtimePid: record.pids[0] });
          const settings = plugin.mergeRestoredConfiguration(options.getSettings(), record.settings, { restoreKey: 'shell-settings', mode: 'replace' });
          const plugins = plugin.mergeRestoredConfiguration(options.manifest.get() as unknown as Document, record.plugins, { restoreKey: 'plugins', mode: 'replace' });
          options.manifest.set(plugins.value); options.applySettings(settings.value);
          if (record.mcp) {
            if (!getMcpConfig || !applyMcpConfig) throw new BackupMaintenanceError('backup_configuration_owner_missing');
            const mcp = plugin.mergeRestoredConfiguration(getMcpConfig(), record.mcp, { restoreKey: 'mcp-settings', mode: 'replace' });
            applyMcpConfig(mcp.value);
          }
          await audit({ kind: 'backup.recovery.complete', rollback: points[0] || null });
        }
        await resume(); return { ok: true, restarted: true };
      });
      if (blocked()) throw new BackupMaintenanceError('backup_recovery_required');
      if (action === 'pick-output-directory') {
        if (!options.chooseOutputDirectory) throw new BackupMaintenanceError('backup_picker_unavailable');
        const directory = await options.chooseOutputDirectory();
        return directory ? { cancelled: false, directory } : { cancelled: true };
      }
      if (action === 'apply') return perform(async () => {
        const response = await options.runtime.request('/v1/dsh/plugin-api/api/juscite-workspace/backup/status?job=' + encodeURIComponent(String(payload.job || '')), 'GET');
        const value = JSON.parse(response.body) as { job?: { operation?: string; status?: string; result?: { ok: boolean; plan: string } } };
        if (!response.ok || value.job?.operation !== 'prepare' || value.job.status !== 'completed' || !value.job.result) throw new BackupMaintenanceError('backup_plan_invalid');
        return coordinator.restore(value.job.result);
      });
      if (action === 'rollback') return perform(() => coordinator.rollback(String(payload.path || '')));
      if (!['export', 'prepare', 'status', 'cancel', 'rollback-list'].includes(String(action))) throw new BackupMaintenanceError('backup_action_invalid');
      const params = { ...payload }; delete params.action;
      if (action === 'export' || action === 'prepare') {
        params.shellSettingsSnapshot = plugin.sanitizeBackupConfiguration(options.getSettings());
        if (getMcpConfig) params.mcpSettingsSnapshot = getMcpConfig();
        else delete params.mcpSettingsSnapshot;
      }
      const get = action === 'status' || action === 'rollback-list';
      const suffix = action === 'status' ? 'status?job=' + encodeURIComponent(String(payload.job || '')) : action === 'rollback-list' ? 'rollback' : action;
      const result = await options.runtime.request('/v1/dsh/plugin-api/api/juscite-workspace/backup/' + suffix, get ? 'GET' : 'POST', get ? undefined : JSON.stringify(params));
      const value = JSON.parse(result.body) as Document;
      if (!result.ok) throw new BackupMaintenanceError(typeof value.code === 'string' ? value.code : 'backup_operation_failed');
      return value;
    },
    async close(): Promise<void> { if (active) await active; await offline?.close(); },
  };
}
export type BackupBridge = ReturnType<typeof createBackupBridge>;
