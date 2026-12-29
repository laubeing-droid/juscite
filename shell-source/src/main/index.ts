/**
 * Shell entry point (main process): WINDOW + DESKTOP PRIMITIVES + runtime supervision only.
 */
import { dataRoot } from './user-data-boot.js';
import { app, BrowserWindow, crashReporter, dialog, Menu, nativeImage, Notification, screen, session, Tray, type Session } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { EventChannel } from '../shared/channels.js';
import { isAllowedDevPreviewUrl } from '../shared/dev-preview-url.js';
import { normalizeGuiUpdateChannel } from '../shared/gui-update.js';
import { resolveKeyboardShortcutBindings } from '../shared/keyboard-shortcuts.js';
import { normalizeModelPricing } from '../shared/app-settings-provider.js';
import { copyNotificationIcon, PACKAGED_APP_ID, registerAumid, resolveAumidAppId } from './aumid.js';
import { backupRecoveryPath } from './backup-bridge.js';
import { LOCAL_CRASH_REPORT_OPTIONS, pruneCrashDumps } from './crash-dumps.js';
import { DiagnosticsHub } from './diagnostics.js';
import { WorkspaceFiles } from './files.js';
import { registerIpc, registerShellLog, saveDiagnosticText, type ShellContext } from './ipc.js';
import { handleRuntimeKeychainRequest, isRuntimeKeychainRequest } from './keychain-bridge.js';
import { JsonCollection } from './local-store.js';
import { LogSink } from './logs.js';
import {
  classifyRuntimeFailureReason, createErrorId, FallbackWindowController, isAllowedNavigation,
  resolvePreload, resolveRendererIndex as resolveRendererIndexPath, resolveTrayIconPath, verifyBridge,
  type FallbackInfo, type FallbackReason
} from './main-fallback.js';
import {
  bootDataRootOrExit, cleanupLegacyCodexAuth, createCloseCoordinatorGetter, createSessionDownloadController,
  createTerminalAndShellContext, installAudioOnlyPermissions, printHtmlToPdf, resolveScreenCaptureManager,
  type ScreenCaptureManagerLike
} from './main-primitives.js';
import {
  attachChildProcessGoneLogger, attachWindowWebContentsHandlers, buildContextMenuTemplate, cascadePosition,
  createConfigOwners, createMaintenanceService, createWindowUnresponsiveWatchdog, focusOrRestoreWindow,
  promptCloseBehavior, resolveConfiguredDataDir, runBeforeQuitSequence, schedulePostBootRuntimeChecks,
  startRuntimeBootPromise, WINDOW_HEIGHT, WINDOW_MIN_HEIGHT, WINDOW_MIN_WIDTH, WINDOW_WIDTH
} from './main-window-helpers.js';
import { installSessionOutboundGate } from './outbound-policy.js';
import { createQuickEntry } from './quick-entry.js';
import { RuntimeError, RuntimeSupervisor } from './runtime-client.js';
import { SecretStore } from './secure-store.js';
import { SettingsStore, type CloseBehavior } from './settings.js';
import { importTemplatesOnce } from './template-library.js';
import { bindTrayInstance, clearTrayStatus } from './tray-status.js';
import { Updater } from './updater.js';
import { ChildProcessGoneReportPolicy } from './upstream/process-gone-policy.js';

export { classifyRuntimeFailureReason, createErrorId, dialog, isAllowedNavigation, printHtmlToPdf, saveDiagnosticText };
export type { FallbackInfo, FallbackReason };

const APP_PRODUCT_NAME = 'juscite';
const APP_USER_MODEL_ID = 'com.xingyuzhong.juscite';
const moduleLoadedAt = Date.now();

let mainWindow: BrowserWindow | null = null;
let ctx: ShellContext | null = null;
let quickEntryController: ReturnType<typeof createQuickEntry> | undefined;
let tray: Tray | null = null;
let isQuitting = false;
let terminalController: { disposeAll(): void } | null = null;
let screenCaptureController: ScreenCaptureManagerLike | null = null;

const logs = new LogSink();
const diagnostics = new DiagnosticsHub({ getAppVersion: () => app.getVersion(), productName: APP_PRODUCT_NAME });
bootDataRootOrExit(dataRoot, logs);

const settings = new SettingsStore(app.getPath('userData'), (message) => logs.append({ category: 'keychain', message }));
const secrets = new SecretStore();
const files = new WorkspaceFiles(() => settings.get().workspaceRoot, (payload) => broadcast('file:workspace-changed', payload), { enforceAdmittedRoots: true });
const appRoot = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : join(__dirname, '..', '..');
const fallbackController = new FallbackWindowController(appRoot, logs);
const runtimeDataDir = resolveConfiguredDataDir(settings, dataRoot);
const owners = createConfigOwners(appRoot, runtimeDataDir);

function readProviderSnapshot() {
  if (!settings.prepareSecrets()) {
    throw new RuntimeError('runtime_auth_required', 'runtime_auth_required: 模型凭据未就绪（OS 凭据加密不可用或解密失败）；界面与本地工具不受影响');
  }
  const snapshot = settings.get(), profiles = snapshot.provider.providers;
  const activeProfile = Array.isArray(profiles)
    ? profiles.find((p: { id?: string }) => p.id === snapshot.agents.juscite.providerId) as { searchMode?: string; pricing?: unknown; models?: string[] } | undefined
    : undefined;
  const pricing = normalizeModelPricing(activeProfile?.pricing);
  return {
    apiKey: snapshot.agents.juscite.apiKey ?? '', baseUrl: snapshot.agents.juscite.baseUrl ?? '',
    model: snapshot.agents.juscite.model ?? '', profileId: snapshot.agents.juscite.providerId ?? '',
    models: activeProfile?.models ?? [], endpointFormat: snapshot.agents.juscite.endpointFormat ?? '',
    imageInput: Array.isArray(profiles) && profiles.some((p: { id?: string; imageInput?: boolean }) => p.id === snapshot.agents.juscite.providerId && p.imageInput === true),
    searchMode: typeof activeProfile?.searchMode === 'string' ? activeProfile.searchMode : '',
    pricing: pricing ? JSON.stringify(pricing) : ''
  };
}

const runtime = new RuntimeSupervisor({
  mcpConfigurationPath: () => owners.mcpConfiguration.ensure(), appRoot,
  pluginsManifestPath: () => { try { owners.anonymizerConfiguration.ensure(); } catch (e) { logs.append({ category: 'runtime', message: `anonymizer ensure skipped: ${e instanceof Error ? e.message : String(e)}` }); } return owners.pluginConfiguration.ensure(); },
  anonymizerReleaseChannel: () => { try { return owners.anonymizerConfiguration.get().documentReview.releaseChannel; } catch { return undefined; } },
  maintenanceBlocked: () => existsSync(backupRecoveryPath(runtimeDataDir)),
  officePython: owners.officePython, nodeExecutable: owners.privateNodeExecutable,
  dataDir: runtimeDataDir, preferredPort: settings.runtime().port, approvalPolicy: settings.runtime().approvalPolicy,
  provider: readProviderSnapshot,
  onChildMessage: (msg) => isRuntimeKeychainRequest(msg) ? handleRuntimeKeychainRequest(msg, secrets) : Promise.resolve(null),
  onLog: (line) => logs.append({ category: 'runtime', message: line }),
  onRuntimeCrashes: (notices) => { if (app.isReady() && !isQuitting) broadcast('runtime:crashes', notices); }
});

const maintenance = createMaintenanceService({
  appRoot, runtimeDataDir, runtime, ...owners, settings, secrets, getMainWindow: () => mainWindow
});

function gateSession(target: Session): void {
  installSessionOutboundGate(target, runtime, (error) => {
    logs.append({ category: 'privacy', message: error instanceof Error ? error.message : '联网许可不可用，请求已取消。' });
  });
}
app.on('session-created', gateSession);
cleanupLegacyCodexAuth(runtimeDataDir, logs);

const updater = new Updater({
  baseUrl: () => settings.get().updateBaseUrl,
  stagingDir: join(app.getPath('userData'), 'updates'),
  channel: () => normalizeGuiUpdateChannel(settings.get().guiUpdate?.channel),
  broadcast: (state) => broadcast('gui:update-state', state),
  log: (message) => logs.append({ category: 'updater', message })
});

const userData = app.getPath('userData');
const templates = new JsonCollection(join(userData, 'templates.json'));
const history = new JsonCollection(join(userData, 'document-history.json'));
const debugTraces = new JsonCollection(join(userData, 'inline-completion-debug.json'));

const runtimeBoot: Promise<void> = startRuntimeBootPromise({
  settings, runtime, logs, isQuitting: () => isQuitting,
  getMainWindow: () => mainWindow, classify: classifyRuntimeFailureReason, showUnavailable: showFrontendUnavailable
});

function broadcast(channel: EventChannel, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

export function showFrontendUnavailable(win: BrowserWindow | null, info: FallbackInfo): BrowserWindow | null {
  return fallbackController.show(win, info, isQuitting);
}

const resolveRendererIndex = (): string => resolveRendererIndexPath(appRoot);
const windows = new Map<number, BrowserWindow>();
const windowCloseActions = new WeakMap<BrowserWindow, CloseBehavior>();
const closeAskPending = new WeakSet<BrowserWindow>();
const windowDirtyStates = new WeakMap<BrowserWindow, boolean>();
const closeCoordinatorConfirmed = new WeakSet<BrowserWindow>();
const closeCoordinatorFor = createCloseCoordinatorGetter();

function liveWindow(): BrowserWindow | null {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  for (const window of windows.values()) if (!window.isDestroyed()) return window;
  return null;
}

const downloadController = createSessionDownloadController(runtime, liveWindow, logs);

async function askCloseBehavior(window: BrowserWindow): Promise<void> {
  if (window.isDestroyed() || closeAskPending.has(window)) return;
  closeAskPending.add(window);
  try { await promptCloseBehavior(window, settings, logs, () => { window.hide(); ensureTray(); }, quitApplication); }
  finally { closeAskPending.delete(window); }
}

function handleWindowClose(window: BrowserWindow, event: Electron.Event): void {
  if (isQuitting) return;
  const behavior = windowCloseActions.get(window) ?? settings.get().closeBehavior;
  if (behavior === 'minimize_to_tray') { event.preventDefault(); window.hide(); ensureTray(); return; }
  if (windowDirtyStates.get(window) === true && !closeCoordinatorConfirmed.has(window)) {
    event.preventDefault();
    void closeCoordinatorFor(window).request().then((confirmed) => {
      if (confirmed && !window.isDestroyed()) { closeCoordinatorConfirmed.add(window); window.close(); }
    });
    return;
  }
  event.preventDefault();
  if (behavior === 'quit') { quitApplication(); return; }
  void askCloseBehavior(window);
}

function createMainWindow(options: { deferLoad?: boolean; fromWindow?: BrowserWindow; caseId?: string; threadId?: string } = {}): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(WINDOW_WIDTH, workArea.width), height = Math.min(WINDOW_HEIGHT, workArea.height);
  const position = options.fromWindow && !options.fromWindow.isDestroyed() ? cascadePosition(options.fromWindow, workArea, width, height) : undefined;
  const window = new BrowserWindow({
    width, height, ...(position ? { x: position.x, y: position.y, center: false } : { center: true }),
    minWidth: WINDOW_MIN_WIDTH, minHeight: WINDOW_MIN_HEIGHT, show: true, autoHideMenuBar: true, backgroundColor: '#eef0f2',
    ...(process.platform === 'win32' ? { frame: false } : { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#eef0f2', symbolColor: '#1f2329' } }),
    webPreferences: { preload: resolvePreload(), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, webSecurity: true }
  });
  windows.set(window.id, window);
  window.webContents.on('destroyed', () => { windows.delete(window.id); });
  attachContextMenu(window);
  if (ctx && !options.fromWindow) ctx.mainWindowId = window.id;
  const watchdog = createWindowUnresponsiveWatchdog(window, () => windows.get(window.id) === window && !isQuitting && !window.isDestroyed(), logs);
  window.on('unresponsive', watchdog.unresponsive);
  window.on('responsive', watchdog.recovered);
  window.on('closed', watchdog.recovered);
  attachWindowWebContentsHandlers(window, {
    appRoot, isQuitting: () => isQuitting, logs, runtime,
    handleExternalLink: downloadController.handleExternalLink, showFrontendUnavailable
  });
  const query: Record<string, string> = {};
  if (options.caseId) query.caseId = options.caseId;
  if (options.threadId) query.threadId = options.threadId;
  if (!options.deferLoad) void window.loadFile(resolveRendererIndex(), Object.keys(query).length > 0 ? { query } : undefined);
  window.on('maximize', () => broadcast('gui:update-state', updater.getState()));
  window.on('close', (event) => handleWindowClose(window, event));
  window.on('closed', () => {
    windows.delete(window.id); windowCloseActions.delete(window);
    windowDirtyStates.delete(window); closeCoordinatorConfirmed.delete(window);
    if (ctx && ctx.mainWindowId === window.id) ctx.mainWindowId = undefined;
    if (mainWindow === window) mainWindow = null;
  });
  return window;
}

function prepareNotificationIcon(): string | undefined {
  const source = resolveTrayIconPath(appRoot);
  if (!source) { logs.append({ category: 'aumid', message: 'notification icon source not found; registering DisplayName only' }); return undefined; }
  try { return copyNotificationIcon(source, app.getPath('userData')); }
  catch (error) {
    logs.append({ category: 'aumid', message: `notification icon copy failed (${error instanceof Error ? error.message : String(error)}); registering DisplayName only` });
    return undefined;
  }
}

const showMainWindow = (): void => focusOrRestoreWindow(liveWindow, () => (mainWindow = createMainWindow()));

function ensureTray(): void {
  if (tray) return;
  const icon = resolveTrayIconPath(appRoot);
  if (!icon) { logs.append({ category: 'tray', message: 'tray icon not found; tray skipped' }); return; }
  const trayIcon = nativeImage.createFromPath(icon);
  tray = new Tray(trayIcon);
  bindTrayInstance(tray, trayIcon);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 Juscite', click: () => showMainWindow() },
    { label: '退出 Juscite', click: () => quitApplication() }
  ]));
  if (process.platform !== 'darwin') tray.on('click', () => showMainWindow());
}

function quitApplication(): void {
  isQuitting = true;
  try { terminalController?.disposeAll(); } catch { /* disposed */ }
  try { screenCaptureController?.dispose(); } catch { /* disposed */ }
  app.quit();
}

function installWebviewGuards(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      const src = typeof params.src === 'string' ? params.src : '';
      if (!isAllowedDevPreviewUrl(src)) { event.preventDefault(); return; }
      delete webPreferences.preload;
      delete (webPreferences as { preloadURL?: string }).preloadURL;
      webPreferences.nodeIntegration = false; webPreferences.contextIsolation = true;
      webPreferences.sandbox = true; webPreferences.webSecurity = true; webPreferences.allowRunningInsecureContent = false;
    });
    contents.on('will-navigate', (event, navigationUrl) => {
      if (contents.getType() !== 'webview') return;
      if (!isAllowedDevPreviewUrl(navigationUrl)) event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

function initCrashReporterAndAumid(): void {
  try {
    const dumps = join(app.getPath('userData'), 'diagnostic-crash-dumps');
    mkdirSync(dumps, { recursive: true });
    app.setPath('crashDumps', dumps);
    crashReporter.start(LOCAL_CRASH_REPORT_OPTIONS);
    const prune = () => void pruneCrashDumps(dumps).catch(() => logs.append({ category: 'diagnostics', message: 'crash-dump-prune-failed' }));
    prune();
    setInterval(prune, 6 * 60 * 60 * 1000).unref();
  } catch { logs.append({ category: 'diagnostics', message: 'local-crash-reporter-unavailable' }); }
  if (process.platform === 'win32') {
    const appId = resolveAumidAppId(APP_USER_MODEL_ID, PACKAGED_APP_ID, (m) => logs.append({ category: 'aumid', message: m }));
    registerAumid(app, prepareNotificationIcon(), { appId, log: (m) => logs.append({ category: 'aumid', message: m }) });
  }
}

function assembleShellContext(screenCapture: ScreenCaptureManagerLike | null): ShellContext {
  const { ctx: built, terminal } = createTerminalAndShellContext({
    appRoot, privateNodeExecutable: owners.privateNodeExecutable, logs, screenCapture,
    base: {
      settings, secrets, logs, runtime, maintenance,
      mcpConfiguration: owners.mcpConfiguration, anonymizerConfiguration: owners.anonymizerConfiguration,
      files, updater, templates, history, debugTraces, diagnostics,
      getMainWindow: () => liveWindow(), getFallbackWindow: () => fallbackController.get(),
      closeFallbackWindow: () => fallbackController.close(), quitApplication,
      isShellWindow: (window) => windows.get(window.id) === window,
      createWindow: ({ from, caseId, threadId }) => createMainWindow({ ...(from ? { fromWindow: from } : {}), ...(caseId ? { caseId } : {}), ...(threadId ? { threadId } : {}) }),
      setWindowCloseAction: (window, action) => { windowCloseActions.set(window, action); },
      setWindowDirty: (window, dirty) => { if (!window.isDestroyed()) windowDirtyStates.set(window, dirty === true); },
      broadcast
    }
  });
  terminalController = terminal; screenCaptureController = screenCapture;
  const quickRenderer = join(__dirname, '..', 'renderer', 'index.html'), quickPreload = join(__dirname, '..', 'preload', 'quick-entry.js');
  const quickEntry = existsSync(quickRenderer) && existsSync(quickPreload)
    ? createQuickEntry({ renderer: quickRenderer, preload: quickPreload, getMainWindow: () => mainWindow })
    : undefined;
  if (quickEntry) {
    quickEntryController = quickEntry;
    const refresh = () => quickEntry.configure(resolveKeyboardShortcutBindings(settings.get().keyboardShortcuts)['quick-entry']);
    built.quickEntry = { acknowledge: quickEntry.acknowledge, refresh };
    const result = refresh();
    if (!result.ok) logs.append({ category: 'boot', message: result.reason });
  }
  return built;
}

async function bootstrap(): Promise<void> {
  app.setName(APP_PRODUCT_NAME);
  applyPlatformMenu();
  logs.startDiagnosticJournal();
  initCrashReporterAndAumid();
  settings.prepareSecrets();
  registerShellLog((message) => logs.append({ category: 'editor', message }));
  installAudioOnlyPermissions(session.defaultSession, () => mainWindow, appRoot, logs);
  gateSession(session.defaultSession);
  installWebviewGuards();
  downloadController.install();
  let screenCapture: ScreenCaptureManagerLike | null = null;
  try { screenCapture = resolveScreenCaptureManager(); }
  catch (error) { logs.append({ category: 'boot', message: `screen capture unavailable: ${error instanceof Error ? error.message : String(error)}` }); }
  ctx = assembleShellContext(screenCapture);
  const { restored, stubbed } = registerIpc(ctx);
  logs.append({ category: 'boot', message: `IPC bound: restored=${restored.length} stubbed=${stubbed.length}` });
  mainWindow = createMainWindow({ deferLoad: true });
  logs.append({ category: 'boot', message: 'window created' });
  const win = mainWindow;
  if (win && !win.isDestroyed()) {
    void win.loadFile(resolveRendererIndex());
    logs.append({ category: 'boot', message: `renderer load started (decoupled from runtime readiness; elapsed=${Date.now() - moduleLoadedAt}ms)` });
  }
  if (settings.runtime().autoStart) {
    schedulePostBootRuntimeChecks({ runtime, runtimeBoot, templates, files, importMarker: join(userData, 'template-import-122.json'), importTemplatesOnce, logs });
  }
  if (restored.length === 0) logs.append({ category: 'boot', message: 'WARN: no IPC handler restored - bridge would be empty' });
  if (Notification.isSupported()) logs.append({ category: 'boot', message: 'notifications available' });
  if (mainWindow) void verifyBridge(mainWindow, logs);
}

attachChildProcessGoneLogger(new ChildProcessGoneReportPolicy(), () => isQuitting, logs);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const target = liveWindow();
    if (!target) { mainWindow = createMainWindow(); return; }
    if (target.isMinimized()) target.restore?.();
    target.show(); target.focus();
  });
  let quitReady = false, quitPending = false;
  app.on('before-quit', (event) => {
    if (quitReady) return;
    event.preventDefault();
    if (quitPending) return;
    quitPending = true; isQuitting = true;
    logs.append({ category: 'boot', message: 'quit requested: waiting for native maintenance' });
    void runBeforeQuitSequence({ maintenance, runtimeBoot, runtime, logs }).then(() => {
      quitReady = true; app.quit();
    }).catch((error) => {
      quitPending = false; isQuitting = false;
      logs.append({ category: 'runtime', message: error instanceof Error ? error.message : 'runtime_stop_failed' });
      dialog.showErrorBox('暂未退出', '本机服务尚未安全结束，请稍后重试退出。');
    });
  });
  app.on('will-quit', () => { try { terminalController?.disposeAll(); } catch { /* disposed */ } try { screenCaptureController?.dispose(); } catch { /* disposed */ } quickEntryController?.dispose(); clearTrayStatus(); tray?.destroy(); tray = null; files.disposeAll(); });
  app.on('window-all-closed', () => {
    // Preserve runInBackground semantics: only minimize_to_tray stays alive in tray.
    if (settings.get().closeBehavior === 'minimize_to_tray' && process.platform !== 'darwin') return;
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => { const t = liveWindow(); if (!t) mainWindow = createMainWindow(); else t.show(); });
  void app.whenReady().then(bootstrap);
}

function applyPlatformMenu(): void {
  if (process.platform !== 'darwin') { Menu.setApplicationMenu(null); return; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
}

function attachContextMenu(window: BrowserWindow): void {
  if (process.platform !== 'darwin') return;
  window.webContents.on('context-menu', (_event, props) => {
    const template = buildContextMenuTemplate(props);
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window });
  });
}
