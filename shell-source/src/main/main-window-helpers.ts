import { app, BrowserWindow, dialog, shell, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AnonymizerConfigurationOwner } from './anonymizer-configuration.js';
import { createBackupBridge } from './backup-bridge.js';
import { resolveRuntimeDataDir, type DataRoot } from './data-root.js';
import { isAllowedExternalUrl } from './ipc.js';
import type { JsonCollection } from './local-store.js';
import type { LogSink } from './logs.js';
import {
  buildLoadFailureDataUrl, createErrorId, isAllowedEntryUrl, safeSchemeOf, type FallbackInfo
} from './main-fallback.js';
import { McpConfigurationOwner } from './mcp-configuration.js';
import { PluginManifestOwner } from './plugin-manifest.js';
import { createRendererUnresponsiveWatch } from './renderer-unresponsive-watch.js';
import { runBoundedBeforeQuitSequence, type QuitMetrics } from './quit-sequence.js';
import type { RuntimeSupervisor } from './runtime-client.js';
import type { SecretStore } from './secure-store.js';
import type { CloseBehavior, SettingsStore } from './settings.js';
import { shouldReportRenderProcessGone } from './upstream/process-gone-policy.js';

export const WINDOW_WIDTH = 1600;
export const WINDOW_HEIGHT = 1000;
export const WINDOW_MIN_WIDTH = 900;
export const WINDOW_MIN_HEIGHT = 640;

export function resolveConfiguredDataDir(settings: SettingsStore, dataRoot: DataRoot): string {
  const initialSettings = settings.get() as { agents: { juscite: { dataDir: string; pendingOrgDataRoot?: string } } };
  const rawPending = initialSettings.agents.juscite.pendingOrgDataRoot;
  const pendingOrgRoot = typeof rawPending === 'string' && rawPending.trim() && existsSync(rawPending.trim())
    ? rawPending.trim()
    : '';
  const runtimeDataDir = resolveRuntimeDataDir(pendingOrgRoot || initialSettings.agents.juscite.dataDir, dataRoot.runtimeDir);
  if (!process.env.JUSCITE_ORGANIZATIONS_DB && runtimeDataDir) {
    process.env.JUSCITE_ORGANIZATIONS_DB = join(runtimeDataDir, 'modules', 'organizations.sqlite');
  }
  return runtimeDataDir;
}

export function createConfigOwners(appRoot: string, runtimeDataDir: string) {
  const mcpConfiguration = new McpConfigurationOwner(
    resolve(appRoot, process.env.JUSCITE_MCP_CONFIG || join(runtimeDataDir, 'mcp.json')),
    join(appRoot, app.isPackaged ? 'juscite/plugins/dsh-engine/workspace' : '../plugins/dsh-engine/workspace')
  );
  const officePython = app.isPackaged ? join(process.resourcesPath, 'office-runtime/python/python.exe') : process.env.JUSCITE_OFFICE_PYTHON || 'py';
  const pluginConfiguration = new PluginManifestOwner({
    dataDir: runtimeDataDir,
    bundledPath: app.isPackaged ? join(appRoot, 'juscite', 'plugins', 'dsh-engine', 'plugins.json') : join(appRoot, '..', 'plugins', 'dsh-engine', 'plugins.json'),
    overridePath: process.env.JUSCITE_PLUGINS_MANIFEST
  });
  const nodeBin = process.platform === 'win32' ? 'node.exe' : 'node';
  const devNode = join(appRoot, '..', 'vendor', 'node-runtime', nodeBin);
  const privateNodeExecutable = app.isPackaged
    ? join(process.resourcesPath, 'node-runtime', nodeBin)
    : (process.platform === 'win32' || existsSync(devNode) ? devNode : process.env.JUSCITE_DEV_NODE || '');
  const anonymizerConfiguration = new AnonymizerConfigurationOwner({
    manifest: pluginConfiguration,
    dataDir: runtimeDataDir,
    connectionsDir: join(app.getPath('userData'), 'anonymizer-connections'),
    root: app.isPackaged ? join(process.resourcesPath, 'anonymizer-runtime') : join(appRoot, '..', 'vendor', 'anonymizer-runtime'),
    nodeExecutable: privateNodeExecutable,
    compliance: {
      webRoot: app.isPackaged
        ? join(appRoot, 'vendor', 'data-compliance-review-codex', 'data-compliance-web')
        : join(appRoot, '..', 'packaging', 'assets-src', 'vendor', 'data-compliance-review-codex', 'data-compliance-web'),
      pythonExecutable: app.isPackaged
        ? join(process.resourcesPath, 'office-runtime', 'python', 'python.exe')
        : join(appRoot, '..', 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe')
    }
  });
  return { mcpConfiguration, officePython, pluginConfiguration, privateNodeExecutable, anonymizerConfiguration };
}

export function createMaintenanceService(params: {
  appRoot: string;
  runtimeDataDir: string;
  runtime: RuntimeSupervisor;
  pluginConfiguration: PluginManifestOwner;
  mcpConfiguration: McpConfigurationOwner;
  officePython: string;
  settings: SettingsStore;
  secrets: SecretStore;
  getMainWindow: () => BrowserWindow | null;
}) {
  const { appRoot, runtimeDataDir, runtime, pluginConfiguration, mcpConfiguration, officePython, settings, secrets, getMainWindow } = params;
  return createBackupBridge({
    dataDir: runtimeDataDir, runtime, manifest: pluginConfiguration, mcpConfiguration,
    pluginRoot: app.isPackaged ? join(appRoot, 'juscite/plugins/dsh-engine/workspace') : join(appRoot, '../plugins/dsh-engine/workspace'),
    python: officePython,
    getSettings: () => settings.get() as unknown as Record<string, unknown>,
    applySettings: (value) => { settings.patch(value); },
    chooseOutputDirectory: async () => {
      const choice = await dialog.showOpenDialog(getMainWindow()!, { title: '选择备份保存目录', properties: ['openDirectory', 'createDirectory'] });
      return choice.canceled ? null : choice.filePaths[0] || null;
    },
    keychain: {
      get: async (name) => secrets.get('runtime.plugins.juscite.bridge.juscite-workspace.' + name) ?? null,
      set: async (name, value) => { secrets.set('runtime.plugins.juscite.bridge.juscite-workspace.' + name, value); },
      delete: async (name) => { secrets.delete('runtime.plugins.juscite.bridge.juscite-workspace.' + name); }
    }
  });
}

export function cascadePosition(
  from: BrowserWindow,
  workArea: { width: number; height: number },
  width: number,
  height: number
): { x: number; y: number } {
  const bounds = from.getBounds();
  const x = bounds.x + 32;
  const y = bounds.y + 32;
  if (x + width <= workArea.width && y + height <= workArea.height) return { x, y };
  return { x: 100, y: 100 };
}

export function createWindowUnresponsiveWatchdog(
  window: BrowserWindow,
  isCurrent: () => boolean,
  logs: LogSink
) {
  return createRendererUnresponsiveWatch({
    isCurrent,
    prompt: async (signal) => {
      const { response } = await dialog.showMessageBox(window, {
        title: 'Juscite 页面无响应',
        type: 'warning',
        message: `窗口 ${window.id} 的页面已停止响应`,
        detail: '您可以继续等待，也可以重新加载页面。',
        buttons: ['继续等待', '重载页面'],
        defaultId: 0, cancelId: 0, signal
      });
      return response === 1 ? 'reload' : 'wait';
    },
    reload: () => window.webContents.reload(),
    reportError: () => logs.append({ category: 'window', message: 'renderer-unresponsive-dialog-failed' })
  });
}

export function attachWindowWebContentsHandlers(
  window: BrowserWindow,
  deps: {
    appRoot: string;
    isQuitting: () => boolean;
    logs: LogSink;
    runtime: RuntimeSupervisor;
    handleExternalLink: (window: BrowserWindow, url: string) => void;
    showFrontendUnavailable: (win: BrowserWindow | null, info: FallbackInfo) => BrowserWindow | null;
  }
): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') && isAllowedExternalUrl(url)) deps.handleExternalLink(window, url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (isAllowedEntryUrl(url, deps.appRoot)) return;
    event.preventDefault();
    deps.logs.append({ category: 'window', message: `navigation blocked: entry mismatch (${safeSchemeOf(url)})` });
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    if (shouldReportRenderProcessGone(details, deps.isQuitting())) {
      deps.logs.append({ category: 'window', message: 'render-process-gone', detail: { reason: details.reason, type: 'Renderer', exitCode: details.exitCode } });
    }
  });
  window.webContents.on('did-fail-load', (_event, errorCode: number, errorDescription: string, _validatedURL: string, isMainFrame: boolean) => {
    const errorId = createErrorId();
    deps.logs.append({ category: 'window', message: 'renderer failed to load', detail: { errorCode, errorDescription, isMainFrame, errorId, reason: 'frontend_load_failed' } });
    if (!isMainFrame || errorCode === -3 || deps.isQuitting() || window.isDestroyed()) return;
    deps.showFrontendUnavailable(window, { reason: 'frontend_load_failed', errorId });
    void window.webContents.loadURL(buildLoadFailureDataUrl(deps.appRoot, errorId, errorCode, errorDescription)).catch(() => {});
  });
  window.webContents.on('did-finish-load', () => {
    deps.logs.append({ category: 'bridge', message: 'renderer loaded' });
    window.webContents.send('runtime:crashes', deps.runtime.runtimeCrashNotices());
  });
}

export async function promptCloseBehavior(
  window: BrowserWindow,
  settings: SettingsStore,
  logs: LogSink,
  onMinimize: () => void,
  onQuit: () => void
): Promise<void> {
  let response = 2;
  let remember = false;
  try {
    const result = await dialog.showMessageBox(window, {
      type: 'question', title: '关闭 Juscite', message: '关闭窗口时如何处理？',
      buttons: ['最小化到托盘', '退出 Juscite', '取消'],
      defaultId: 0, cancelId: 2, noLink: true, checkboxLabel: '记住我的选择', checkboxChecked: false
    });
    response = result.response;
    remember = result.checkboxChecked === true;
  } catch (error) {
    logs.append({ category: 'window', message: `close ask dialog failed: ${error instanceof Error ? error.message : String(error)}` });
    return;
  }
  if (window.isDestroyed()) return;
  const persist = (value: CloseBehavior): void => {
    try { settings.patch({ closeBehavior: value }); }
    catch (error) { logs.append({ category: 'window', message: `closeBehavior remember failed: ${error instanceof Error ? error.message : String(error)}` }); }
  };
  if (response === 0) { if (remember) persist('minimize_to_tray'); onMinimize(); return; }
  if (response === 1) { if (remember) persist('quit'); onQuit(); }
}

function isAllowedContextMenuLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch { return false; }
}

export function buildContextMenuTemplate(props: ContextMenuParams): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = [];
  const hasSelection = typeof props.selectionText === 'string' && props.selectionText.length > 0;
  if (props.isEditable) template.push({ role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
  else if (hasSelection) template.push({ role: 'copy' }, { role: 'selectAll' });
  const linkUrl = typeof props.linkURL === 'string' ? props.linkURL : '';
  if (linkUrl && isAllowedContextMenuLink(linkUrl)) {
    template.push({ label: '打开链接', click: () => { void shell.openExternal(linkUrl); } });
  }
  return template;
}

function seedPersistedThreadWorkspaces(
  runtime: RuntimeSupervisor,
  files: { seedAdmittedRoots(roots: Iterable<unknown>): void } | undefined,
  logs: LogSink
): void {
  if (!files) return;
  void runtime.request('/v1/threads?limit=200', 'GET').then((res) => {
    if (!res.ok) return;
    const parsed = JSON.parse(res.body) as { threads?: Array<{ workspace?: unknown; workspaceRoot?: unknown }> };
    const list = Array.isArray(parsed?.threads) ? parsed.threads : [];
    const roots = list.flatMap((t) => [t?.workspace, t?.workspaceRoot]).filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    if (roots.length > 0) files.seedAdmittedRoots(roots);
  }).catch((error) => {
    logs.append({ category: 'workspace', message: `seed persisted thread workspaces skipped: ${error instanceof Error ? error.message : String(error)}` });
  });
}

export function schedulePostBootRuntimeChecks(deps: {
  runtime: RuntimeSupervisor;
  runtimeBoot: Promise<void>;
  templates: JsonCollection;
  files?: { seedAdmittedRoots(roots: Iterable<unknown>): void };
  importMarker: string;
  importTemplatesOnce: (
    runtime: RuntimeSupervisor,
    templates: JsonCollection,
    log: (message: string) => void
  ) => Promise<{ ran: boolean; created: unknown[]; skipped: unknown[]; failed: unknown[] }>;
  logs: LogSink;
}): void {
  deps.logs.append({ category: 'boot', message: 'joining runtime boot (started pre-ready, non-blocking)...' });
  void deps.runtimeBoot.then(() => {
    deps.logs.append({ category: 'boot', message: `runtime boot joined; status=${JSON.stringify(deps.runtime.status())}` });
    if (!deps.runtime.isReady()) return;
    seedPersistedThreadWorkspaces(deps.runtime, deps.files, deps.logs);
    void deps.runtime.request('/v1/runtime/info', 'GET').then((info) => {
      deps.logs.append({ category: 'runtime', message: `data-plane check: /v1/runtime/info -> ok=${info.ok} status=${info.status} bodyLen=${info.body.length}` });
    }).catch((error) => {
      deps.logs.append({ category: 'runtime', message: `data-plane check failed: ${error instanceof Error ? error.message : String(error)}` });
    });
    const retryDelaysMs = [2_000, 4_000, 8_000, 12_000, 15_000, 19_000];
    const runImport = (attempt: number): void => {
      void deps.importTemplatesOnce(deps.runtime, deps.templates, (message) => deps.logs.append({ category: 'templates', message })).then((report) => {
        if (!report.ran) {
          if (attempt < retryDelaysMs.length) setTimeout(() => runImport(attempt + 1), retryDelaysMs[attempt]);
          else deps.logs.append({ category: 'templates', message: '模板导入未执行（docs 库不可达；下次启动重试）' });
          return;
        }
        if (!existsSync(deps.importMarker)) {
          writeFileSync(deps.importMarker, JSON.stringify({
            done: true, at: new Date().toISOString(),
            created: report.created.length, skipped: report.skipped.length, failed: report.failed.length
          }, null, 2), { encoding: 'utf8', mode: 0o600 });
          deps.logs.append({ category: 'templates', message: '模板一次性导入完成（标记落盘 template-import-122.json）' });
        }
      });
    };
    if (!existsSync(deps.importMarker)) runImport(0);
  });
}

export async function runBeforeQuitSequence(deps: {
  maintenance: { close: () => Promise<void>; runExitBackup: () => Promise<string> };
  runtimeBoot: Promise<void>;
  runtime: RuntimeSupervisor;
  logs: LogSink;
}): Promise<QuitMetrics> {
  return runBoundedBeforeQuitSequence(deps);
}

export function startRuntimeBootPromise(deps: {
  settings: SettingsStore;
  runtime: RuntimeSupervisor;
  logs: LogSink;
  isQuitting: () => boolean;
  getMainWindow: () => BrowserWindow | null;
  classify: (error: unknown) => FallbackInfo['reason'];
  showUnavailable: (win: BrowserWindow | null, info: FallbackInfo) => BrowserWindow | null;
}): Promise<void> {
  return app.whenReady().then(() => {
    deps.settings.prepareSecrets();
    return deps.settings.runtime().autoStart ? deps.runtime.start() : undefined;
  }).catch((error) => {
    const reason = deps.classify(error);
    const errorId = createErrorId();
    deps.logs.append({ category: 'runtime', message: `runtime start failed (${reason}, errorId=${errorId}): ${error instanceof Error ? error.message : String(error)}` });
    const win = deps.getMainWindow();
    if (app.isReady() && !deps.isQuitting() && win && !win.isDestroyed()) deps.showUnavailable(win, { reason, errorId });
  });
}

export function focusOrRestoreWindow(
  liveWindow: () => BrowserWindow | null,
  createAndStoreMain: () => BrowserWindow
): void {
  const target = liveWindow() ?? createAndStoreMain();
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
}

export function attachChildProcessGoneLogger(
  policy: { shouldReport(details: Electron.Details, quitting: boolean): boolean },
  isQuitting: () => boolean,
  logs: LogSink
): void {
  app.on('child-process-gone', (_event, details) => {
    if (policy.shouldReport(details, isQuitting())) {
      logs.append({ category: 'window', message: 'child-process-gone', detail: { reason: details.reason, type: details.type, exitCode: details.exitCode } });
    }
  });
}

