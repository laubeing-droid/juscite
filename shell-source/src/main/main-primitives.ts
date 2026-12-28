import {
  app, BrowserWindow, desktopCapturer, dialog, ipcMain, net, Notification, screen, session, shell, systemPreferences,
  type DownloadItem, type Session, type WebContents
} from 'electron';
import { accessSync, appendFileSync, existsSync, rmSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { prepareDataRoot, resolveBackupDir, type DataRoot } from './data-root.js';
import {
  completedDownloadPath, filenameOf, findCompletedDownloadIdByPath, probeAndSaveExternalDownload, registerCompletedDownload
} from './download.js';
import type { ShellContext } from './ipc.js';
import type { LogSink } from './logs.js';
import { isAllowedNavigation, resolveRendererIndex } from './main-fallback.js';
import { assertRuntimeOutbound } from './outbound-policy.js';
import type { RuntimeSupervisor } from './runtime-client.js';
import { registerTerminalIpc } from './terminal.js';

export interface WindowCloseCoordinator {
  reset(): void;
  allowClose(): void;
  isCloseAllowed(): boolean;
  isRequestPending(): boolean;
  shouldInterceptQuit(): boolean;
  request(): Promise<boolean>;
  confirm(): void;
  cancel(): void;
}

export interface ScreenCaptureManagerLike {
  captureRegionAndPin(): Promise<{ status: string }>;
  dispose(): void;
}

function loadUpstreamCjs<T>(segments: string[], label: string): { mod: T; path: string } {
  const { createRequire } = require('node:module') as typeof import('node:module');
  const localRequire = createRequire(__filename);
  const candidates = [
    join(__dirname, 'upstream', ...segments),
    resolve(__dirname, '..', '..', 'src', 'main', 'upstream', ...segments)
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return { mod: localRequire(candidate) as T, path: candidate };
  }
  throw new Error(`${label}（${segments[segments.length - 1]} 不在已知路径：${candidates.join(' ; ')}）`);
}

export function createCloseCoordinatorGetter(): (window: BrowserWindow) => WindowCloseCoordinator {
  const coordinators = new WeakMap<BrowserWindow, WindowCloseCoordinator>();
  return (window: BrowserWindow): WindowCloseCoordinator => {
    let coordinator = coordinators.get(window);
    if (!coordinator) {
      const { mod } = loadUpstreamCjs<{
        createWindowCloseCoordinator(deps: { app: typeof app; dialog: typeof dialog; getWindow: () => BrowserWindow | null }): WindowCloseCoordinator;
      }>(['window-lifecycle', 'electron', 'window-close-coordinator.cjs'], '关闭协调原件缺失');
      coordinator = mod.createWindowCloseCoordinator({
        app, dialog, getWindow: () => (window.isDestroyed() ? null : window)
      });
      coordinators.set(window, coordinator);
    }
    return coordinator;
  };
}

/** host.print-pdf primitive: render HTML to an A4 PDF in a locked-down hidden window. */
export async function printHtmlToPdf(html: string, outPath: string): Promise<{ path: string; bytes: number }> {
  const { mod } = loadUpstreamCjs<{
    renderHtmlToPdf: (html: string, outPath: string) => Promise<{ path: string; bytes: number }>;
  }>(['window-lifecycle', 'printing.cjs'], 'HTML→PDF 原语缺失');
  return mod.renderHtmlToPdf(html, outPath);
}

export function resolveScreenCaptureManager(): ScreenCaptureManagerLike {
  const { mod, path } = loadUpstreamCjs<{
    ScreenCaptureManager: new (deps: Record<string, unknown>) => ScreenCaptureManagerLike;
  }>(['window-lifecycle', 'electron', 'screen-capture', 'manager.cjs'], '截图原语缺失');
  return new mod.ScreenCaptureManager({
    BrowserWindow, desktopCapturer, ipcMain, screen, shell, systemPreferences,
    platform: process.platform, baseDir: dirname(path)
  });
}

export function bootDataRootOrExit(dataRoot: DataRoot, logs: LogSink): void {
  if (dataRoot.legacySeamOnly) return;
  try {
    const rootBoot = prepareDataRoot({
      dataRoot, backupDir: resolveBackupDir(process.env), env: process.env,
      log: (message) => logs.append({ category: 'data-root', message })
    });
    logs.append({
      category: 'data-root',
      message: `owner ${rootBoot.owner}; root=${dataRoot.root}; migration=${rootBoot.migration ? rootBoot.migration.reason : 'not-applicable'}`
    });
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'data_root_boot_failed';
    const message = error instanceof Error ? error.message : String(error);
    try {
      appendFileSync(join(dataRoot.root, 'owner-rejection.log'), `${JSON.stringify({ ts: new Date().toISOString(), code, message })}\n`, 'utf8');
    } catch { /* best effort */ }
    process.stderr.write(`[juscite data-root] ${code}: ${message}\n`);
    try {
      dialog.showErrorBox(
        'Juscite 数据目录校验失败',
        `数据根属主校验未通过（${code}）。\n\n${message}\n\n`
          + '0.3.0 绝不覆盖其他版本的数据目录。请确认上面的路径后手工处理，\n'
          + '或使用 JUSCITE_DATA_ROOT 指定其他数据根再启动。'
      );
    } catch { /* dialog unavailable */ }
    app.exit(1);
    throw new Error(`data-root rejection: boot halted (${code})`);
  }
}

export function cleanupLegacyCodexAuth(runtimeDataDir: string, logs: LogSink): void {
  try {
    const legacyCodexAuthDir = join(runtimeDataDir, 'codex-auth');
    if (existsSync(legacyCodexAuthDir)) {
      rmSync(legacyCodexAuthDir, { recursive: true, force: true });
      logs.append({ category: 'keychain', message: 'a04: retired codex login credentials cleared (<dataDir>/codex-auth removed, #100)' });
    }
  } catch (error) {
    logs.append({ category: 'keychain', message: `a04: codex-auth cleanup skipped (${error instanceof Error ? error.message : String(error)})` });
  }
}

export function findExecutableOnPath(command: string): string | null {
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const pathValue = process.env.PATH ?? '';
  for (const dir of pathValue.split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    const candidate = join(dir, command.endsWith(suffix) || suffix === '' ? command : command + suffix);
    try { accessSync(candidate); return candidate; } catch { /* next dir */ }
  }
  return null;
}

export function installAudioOnlyPermissions(
  ses: Session,
  getMainWindow: () => BrowserWindow | null,
  appRoot: string,
  logs: LogSink
): void {
  const audioMediaAllowed = (
    webContents: WebContents | null,
    permission: string,
    details: { requestingUrl?: string; mediaTypes?: Array<'audio' | 'video'> }
  ): boolean => {
    if (permission !== 'media') return false;
    const mediaTypes = details.mediaTypes;
    if (mediaTypes && !(mediaTypes.includes('audio') && !mediaTypes.includes('video'))) return false;
    const mainWin = getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) return false;
    if (!webContents || webContents.isDestroyed() || webContents !== mainWin.webContents) return false;
    const requestingUrl = details.requestingUrl ?? '';
    if (!requestingUrl || requestingUrl !== mainWin.webContents.getURL()) return false;
    const target = resolveRendererIndex(appRoot);
    return isAllowedNavigation(requestingUrl, target ? dirname(target) : '');
  };
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const allowed = audioMediaAllowed(webContents, permission, details);
    if (permission === 'media') {
      logs.append({ category: 'permission', message: `microphone permission request ${allowed ? 'granted' : 'denied'} (audio-only, trusted main window top frame)` });
    }
    callback(allowed);
  });
  ses.setPermissionCheckHandler((webContents, permission, _origin, details) => audioMediaAllowed(webContents, permission, details));
}

function attachDownloadProgressHandlers(
  item: DownloadItem,
  targetPath: string,
  fileName: string,
  liveWindow: () => BrowserWindow | null,
  logs: LogSink
): void {
  item.setSavePath(targetPath);
  const total = item.getTotalBytes();
  item.on('updated', (_u, state) => {
    const win = liveWindow();
    if (win && !win.isDestroyed()) win.setProgressBar(total > 0 ? item.getReceivedBytes() / total : 2);
    if (state === 'interrupted') logs.append({ category: 'download', message: `download interrupted: ${fileName}` });
  });
  item.once('done', (_d, state) => {
    const win = liveWindow();
    if (win && !win.isDestroyed()) win.setProgressBar(-1);
    if (state === 'completed') {
      registerCompletedDownload(targetPath);
      if (Notification.isSupported() && process.platform === 'win32') {
        const notice = new Notification({ title: '下载完成', body: fileName });
        notice.on('click', () => {
          const id = findCompletedDownloadIdByPath(targetPath);
          const found = id ? completedDownloadPath(id) : null;
          if (found) void shell.showItemInFolder(found);
        });
        notice.show();
      }
      logs.append({ category: 'download', message: `download completed: ${fileName} (${item.getReceivedBytes()} bytes)` });
    } else {
      try { unlinkSync(targetPath); } catch { /* absent */ }
      logs.append({ category: 'download', message: `download ${state}: ${fileName}` });
    }
  });
}

function handleSessionWillDownload(
  item: DownloadItem,
  liveWindow: () => BrowserWindow | null,
  logs: LogSink
): void {
  const headers = new Headers();
  const responseHeaders = (item as unknown as { getResponseHeaders(): Record<string, string[]> | undefined }).getResponseHeaders() ?? {};
  for (const [key, values] of Object.entries(responseHeaders)) {
    for (const value of Array.isArray(values) ? values : [values]) headers.append(key, String(value));
  }
  const fileName = filenameOf({ headers }, item.getURL());
  const pickWindow = liveWindow();
  void dialog.showSaveDialog(pickWindow && !pickWindow.isDestroyed() ? pickWindow : {
    title: '另存为',
    defaultPath: fileName,
    filters: [{ name: '所有文件', extensions: ['*'] }]
  }).then((choice) => {
    if (choice.canceled || !choice.filePath) { item.cancel(); return; }
    attachDownloadProgressHandlers(item, choice.filePath, fileName, liveWindow, logs);
  }).catch((error) => {
    item.cancel();
    logs.append({ category: 'download', message: `save dialog failed: ${error instanceof Error ? error.message : String(error)}` });
  });
}

export function createSessionDownloadController(
  runtime: RuntimeSupervisor,
  liveWindow: () => BrowserWindow | null,
  logs: LogSink
): { install: () => void; handleExternalLink: (window: BrowserWindow, url: string, referrer?: string) => void } {
  let installed = false;
  let externalFlow: ((url: string, referrer?: string) => Promise<void>) | null = null;
  const install = (): void => {
    if (installed) return;
    installed = true;
    const ses = session.defaultSession;
    ses.on('will-download', (_event, item) => handleSessionWillDownload(item, liveWindow, logs));
    externalFlow = async (url, referrer) => {
      const saved = await probeAndSaveExternalDownload({
        net, session: ses,
        authorize: (target) => assertRuntimeOutbound(runtime, target),
        onPickPath: async (suggestedName) => {
          const win = liveWindow();
          const choice = win && !win.isDestroyed()
            ? await dialog.showSaveDialog(win, { title: '另存为', defaultPath: suggestedName })
            : await dialog.showSaveDialog({ title: '另存为', defaultPath: suggestedName });
          return choice.canceled || !choice.filePath ? null : choice.filePath;
        }
      }, url, referrer);
      if (!saved) { void shell.openExternal(url); return; }
      if (Notification.isSupported() && process.platform === 'win32') {
        new Notification({ title: '下载完成', body: saved.fileName }).show();
      }
      logs.append({ category: 'download', message: `external download saved: ${saved.fileName} -> ${saved.path}` });
    };
  };
  const handleExternalLink = (window: BrowserWindow, url: string, referrer?: string): void => {
    if (!externalFlow) { void shell.openExternal(url); return; }
    const ref = referrer ?? (() => { try { return window.webContents.getURL(); } catch { return ''; } })();
    void externalFlow(url, ref).catch((error) => {
      logs.append({ category: 'download', message: `external download probe failed: ${error instanceof Error ? error.message : String(error)}` });
      void shell.openExternal(url);
    });
  };
  return { install, handleExternalLink };
}

export function createTerminalAndShellContext(params: {
  appRoot: string;
  privateNodeExecutable: string;
  logs: LogSink;
  screenCapture: ScreenCaptureManagerLike | null;
  base: Omit<ShellContext, 'flint' | 'httpCache' | 'noticesPath' | 'screenCapture' | 'terminal'>;
}): { ctx: ShellContext; terminal: { disposeAll(): void } } {
  const terminal = registerTerminalIpc({
    isWindows: process.platform === 'win32',
    findOnPath: findExecutableOnPath,
    rememberLog: (line) => params.logs.append({ category: 'terminal', message: line }),
    createPty: (command, args, options) => require('node-pty').spawn(command, args, options) as import('./terminal.js').PtyProcess,
    sendToSender: (target, channel, payload) => target.send(channel, payload),
    homePath: homedir(),
    processEnv: process.env,
    appVersion: app.getVersion()
  });
  const ctx: ShellContext = {
    ...params.base,
    flint: {
      root: app.isPackaged ? process.resourcesPath : resolve(params.appRoot, '..', 'packaging', 'assets-src'),
      node: params.privateNodeExecutable
    },
    httpCache: session.defaultSession,
    noticesPath: app.isPackaged
      ? join(process.resourcesPath, 'document', 'THIRD-PARTY-NOTICES.md')
      : join(params.appRoot, '..', 'packaging', 'THIRD-PARTY-NOTICES.md'),
    screenCapture: params.screenCapture ? { captureRegionAndPin: () => params.screenCapture!.captureRegionAndPin() } : undefined,
    terminal
  };
  return { ctx, terminal };
}

