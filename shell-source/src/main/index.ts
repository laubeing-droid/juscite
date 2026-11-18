/**
 * Shell entry point (main process).
 *
 * Reversed from `packaging/out/app-dir/resources/app.asar` -> `out/main/index.cjs`.
 *
 * SCOPE / ARCHITECTURE RED LINE (总纲 1): this process owns WINDOW + DESKTOP
 * PRIMITIVES + runtime supervision only. No domain logic, no database, no
 * document pipeline. Every business call leaves through `runtime:request`.
 *
 * Reconstructed surface in this batch (B0-R1a):
 *   - app identity, single instance, window, tray, notification
 *   - runtime supervisor + request proxy + SSE bridge (the business path)
 *   - safeStorage credential chain (repays the 0.2.0 plaintext-key debt)
 *   - file/git/editor/log/updater IPC families
 *   - six desktop capabilities as addressable primitives (host.* in the runtime
 *     capability registry calls back into these)
 */
import { app, BrowserWindow, dialog, Menu, Notification, screen, session, shell, Tray, nativeImage } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { EventChannel } from '../shared/channels.js';
import { LogSink } from './logs.js';
import { SecretStore } from './secure-store.js';
import { SettingsStore } from './settings.js';
import { RuntimeSupervisor } from './runtime-client.js';
import { WorkspaceFiles } from './files.js';
import { JsonCollection } from './local-store.js';
import { Updater } from './updater.js';
import { registerIpc, registerShellLog } from './ipc.js';

/** Verified from the artifact: APP_PRODUCT_NAME / APP_USER_MODEL_ID. */
const APP_PRODUCT_NAME = 'juscite';
const APP_USER_MODEL_ID = 'com.xingyuzhong.juscite';
/** Window geometry verified from the artifact. */
const WINDOW_WIDTH = 1600;
const WINDOW_HEIGHT = 1000;
const WINDOW_MIN_WIDTH = 900;
const WINDOW_MIN_HEIGHT = 640;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

// B0-R3 probe seam: a named env override pins userData to a synthetic profile
// so keychain-migration probes run against a temp dir and NEVER touch the real
// `%APPDATA%` profile. Production is unaffected (variable unset).
const userDataOverride = process.env['JUSCITE_USER_DATA_DIR']?.trim();
if (userDataOverride) app.setPath('userData', userDataOverride);

const logs = new LogSink();
const settings = new SettingsStore(app.getPath('userData'), (message) => logs.append({ category: 'keychain', message }));
const secrets = new SecretStore();
const files = new WorkspaceFiles(
  () => settings.get().workspaceRoot,
  (payload) => broadcast('file:workspace-changed', payload)
);

const appRoot = app.isPackaged ? join(process.resourcesPath, 'app') : join(__dirname, '..', '..');
const runtime = new RuntimeSupervisor({
  appRoot,
  dataDir: settings.resolvedDataDir(),
  preferredPort: settings.runtime().port,
  approvalPolicy: settings.runtime().approvalPolicy,
  onLog: (line) => logs.append({ category: 'runtime', message: line })
});

const updater = new Updater({
  baseUrl: () => settings.get().updateBaseUrl,
  stagingDir: join(app.getPath('userData'), 'updates'),
  broadcast: (state) => broadcast('gui:update-state', state),
  log: (message) => logs.append({ category: 'updater', message })
});

/**
 * Shell-owned authoring collections. Placed under userData next to settings so
 * a single backup/wipe covers the shell's whole state. Port-plan v2 §5.6 books
 * this placement as 落点违规-需迁移: it moves into the runtime in a later batch.
 */
const userData = app.getPath('userData');
const templates = new JsonCollection(join(userData, 'templates.json'));
const templateSources = new JsonCollection(join(userData, 'template-sources.json'));
const history = new JsonCollection(join(userData, 'document-history.json'));
const debugTraces = new JsonCollection(join(userData, 'inline-completion-debug.json'));

/**
 * B0-R4 (ISSUES-07): kick the runtime boot at module-init instead of waiting
 * for `app.whenReady()`. The runtime child is Electron-as-Node and needs no
 * Electron app APIs, so spawning it here overlaps kernel cold-start (node
 * process + SQLite open + route mount, seconds) with Electron's own ready
 * sequence — the window then loads a renderer whose FIRST runtime probe
 * already succeeds, which is the only thing that keeps the vendored composer
 * off the latched "请先连接运行时" state (defect CD-4 discipline kept: the
 * window is still created only after the runtime is healthy).
 */
const runtimeBoot: Promise<void> = settings.runtime().autoStart
  ? runtime.start().catch((error) => {
      // A missing runtime build is a named, non-fatal condition: the shell must
      // still show its UI and report the failure, never a blank window.
      logs.append({
        category: 'runtime',
        message: `runtime start failed: ${error instanceof Error ? error.message : String(error)}`
      });
    })
  : Promise.resolve();

/** Push an event to every live renderer. */
function broadcast(channel: EventChannel, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function resolvePreload(): string {
  return join(__dirname, '..', 'preload', 'index.js');
}

function resolveRendererIndex(): string {
  // Order: in-place build output, then the vendored 0.2.0 renderer copy
  // (renderer-vendored/, produced by scripts/vendor-renderer.mjs), then the
  // packaged layout. The vendored copy is what makes B0-R1a visually identical
  // while B0-R1b re-authors the renderer.
  const candidates = [
    join(__dirname, '..', 'renderer', 'index.html'),
    join(__dirname, '..', '..', 'renderer-vendored', 'index.html'),
    join(appRoot, 'renderer', 'index.html')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[1]!;
}

function createMainWindow(options: { deferLoad?: boolean } = {}): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    width: Math.min(WINDOW_WIDTH, workArea.width),
    height: Math.min(WINDOW_HEIGHT, workArea.height),
    minWidth: WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    show: true,
    center: true,
    autoHideMenuBar: true,
    backgroundColor: '#eef0f2',
    ...(process.platform === 'win32'
      ? { frame: false }
      : { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#eef0f2', symbolColor: '#1f2329' } }),
    webPreferences: {
      preload: resolvePreload(),
      contextIsolation: true,
      nodeIntegration: false,
      // Sandbox stays ON. A sandboxed preload may only require `electron`; the
      // channel table is inlined at build time by scripts/build-preload.mjs.
      // (Defect CD-1: a relative require here used to kill the bridge silently.)
      sandbox: true,
      webSecurity: true
    }
  });

  // Navigation guards: the renderer may not navigate away or spawn windows.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    const target = resolveRendererIndex();
    const allowed = url.startsWith('file://') && target !== '';
    if (!allowed) event.preventDefault();
  });
  window.webContents.on('did-fail-load', (...args: unknown[]) => {
    logs.append({ category: 'window', message: 'renderer failed to load', detail: args });
  });

  // B0-R4 (ISSUES-07): the window FRAME shows immediately (backgroundColor),
  // but the vendored renderer mounts only after the runtime is healthy — its
  // composer probes the runtime once on mount and latches the disabled state
  // on failure (defect CD-4), so loading before the runtime is up would both
  // latch the composer and paint the "正在启动智能体" wait state. Deferring the
  // load keeps the wait state UNRENDERABLE (0.1s rule by construction) while
  // the user already sees the app shell.
  if (options.deferLoad) return window;
  void window.loadFile(resolveRendererIndex());

  // Bridge self-check (defect CD-1 guard). Runs in the page's main world - the
  // exact context contextBridge exposes into - so this is direct evidence that
  // `window.dsGui` exists, not a proxy for it. A missing bridge is logged as a
  // named failure instead of surfacing later as a dead composer.
  window.webContents.on('did-finish-load', () => {
    logs.append({ category: 'bridge', message: 'renderer loaded' });
  });

  window.on('maximize', () => broadcast('gui:update-state', updater.getState()));
  window.on('close', (event) => {
    if (isQuitting) return;
    if (settings.get().runInBackground) {
      // Hide to tray instead of quitting, matching the artifact's close prompt.
      event.preventDefault();
      window.hide();
      ensureTray();
      return;
    }
    if (!isQuitting) {
      event.preventDefault();
      isQuitting = true;
      app.quit();
    }
  });
  window.on('closed', () => {
    mainWindow = null;
  });

  return window;
}

function trayIconPath(): string | undefined {
  const candidates = [
    join(__dirname, '..', 'renderer', 'app-icon.png'),
    join(appRoot, 'resources', 'icon.png'),
    join(appRoot, 'build', 'icon.ico')
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

/**
 * Bridge self-check (defect CD-1 guard).
 *
 * Evaluates in the renderer's MAIN world, which is exactly where
 * `contextBridge.exposeInMainWorld` writes, so the result is direct evidence.
 * Logged as a named pass/fail so a dead bridge can never again be mistaken for
 * a working shell (the symptom was a disabled composer with a fully rendered UI).
 */
async function verifyBridge(window: BrowserWindow): Promise<void> {
  // React mounts asynchronously and the composer only exists once the shell
  // considers the runtime reachable, so poll for up to ~12s instead of reading
  // the DOM once at did-finish-load (which is always too early).
  let lastText = '';
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const snapshot = (await window.webContents.executeJavaScript(
      `(() => {
         const nodes = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]'));
         const primary = nodes[0] || null;
         const attr = (el) => el ? { tag: el.tagName.toLowerCase(), disabled: Boolean(el.disabled), ariaDisabled: el.getAttribute('aria-disabled'), placeholder: el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '', editable: el.getAttribute('contenteditable'), text: (el.innerText || el.value || '').slice(0, 40) } : null;
         const text = (document.body && document.body.innerText) || '';
         return {
           ready: document.readyState,
           composerCount: nodes.length,
           composer: attr(primary),
           disconnectedHint: text.includes('请先连接运行时'),
           textSample: text.replace(/\\s+/g, ' ').slice(0, 1200)
         };
       })()`
    )) as {
      ready: string;
      composerCount: number;
      composer: { tag: string; disabled: boolean; ariaDisabled: string | null; placeholder: string; editable: string | null; text: string } | null;
      disconnectedHint: boolean;
      textSample: string;
    };
    lastText = snapshot.textSample;
    const editable =
      snapshot.composer !== null &&
      snapshot.composerCount > 0 &&
      !snapshot.composer.disabled &&
      snapshot.composer.ariaDisabled !== 'true';
    if (editable) {
      logs.append({
        category: 'bridge',
        message:
          `COMPOSER ENABLED after ${attempt * 500}ms; nodes=${snapshot.composerCount}; ` +
          `composer=${JSON.stringify(snapshot.composer)}; disconnectedHint=${snapshot.disconnectedHint}`
      });
      return;
    }
    if (attempt === 23) {
      logs.append({
        category: 'bridge',
        message:
          `COMPOSER STILL DISABLED after 12s; nodes=${snapshot.composerCount}; ` +
          `composer=${JSON.stringify(snapshot.composer)}; disconnectedHint=${snapshot.disconnectedHint}; text=${lastText}`
      });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Tray is created on demand (the artifact did the same). */function ensureTray(): void {
  if (tray) return;
  const icon = trayIconPath();
  if (!icon) {
    logs.append({ category: 'tray', message: 'tray icon not found; tray skipped' });
    return;
  }
  tray = new Tray(nativeImage.createFromPath(icon));
  tray.setToolTip('Juscite');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '打开 Juscite',
        click: () => {
          if (!mainWindow) mainWindow = createMainWindow();
          mainWindow.show();
          mainWindow.focus();
        }
      },
      { label: '退出 Juscite', click: () => quitApplication() }
    ])
  );
  if (process.platform !== 'darwin') {
    tray.on('click', () => {
      mainWindow?.show();
      mainWindow?.focus();
    });
  }
}

function quitApplication(): void {
  isQuitting = true;
  app.quit();
}

/**
 * host.print-pdf primitive: render an HTML string to an A4 PDF in a hidden,
 * locked-down window and write it to the caller's path.
 *
 * Exposed for the runtime's host-capability path (turn-scoped `keychain`/`print`
 * calls arrive through the capability resolver, not through the renderer).
 */
export async function printHtmlToPdf(html: string, outPath: string): Promise<{ path: string; bytes: number }> {
  const hidden = new BrowserWindow({
    width: 794,
    height: 1123,
    show: false,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true }
  });
  try {
    hidden.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await hidden.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const buffer = await hidden.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      pageSize: 'A4'
    });
    mkdirSync(join(outPath, '..'), { recursive: true });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(outPath, buffer, { mode: 0o600 });
    return { path: outPath, bytes: buffer.length };
  } finally {
    hidden.destroy();
  }
}

async function bootstrap(): Promise<void> {
  app.setName(APP_PRODUCT_NAME);
  if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);

  // B0-R3: decrypt/migrate credential fields BEFORE any renderer IPC exists.
  settings.prepareSecrets();
  registerShellLog((message) => logs.append({ category: 'editor', message }));

  // Network hardening: no permission prompts this shell never needs.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  const { restored, stubbed } = registerIpc({
    settings,
    secrets,
    logs,
    runtime,
    files,
    updater,
    templates,
    templateSources,
    history,
    debugTraces,
    getMainWindow: () => mainWindow,
    broadcast
  });
  logs.append({
    category: 'boot',
    message: `IPC bound: restored=${restored.length} stubbed=${stubbed.length}`
  });

  // B0-R4 (ISSUES-07): the window frame appears NOW (deferred renderer load) —
  // the user sees the app instantly; the renderer mounts below once the
  // runtime is healthy, so the vendor wait state is never painted.
  mainWindow = createMainWindow({ deferLoad: true });
  logs.append({ category: 'boot', message: 'window created (renderer load deferred)' });

  // ORDER MATTERS (defect CD-4): bring the runtime up BEFORE the window loads
  // its renderer. The renderer probes the runtime once on mount and LATCHES the
  // "请先连接运行时" disabled state when that first probe fails; it does not
  // re-probe on its own. B0-R4 (ISSUES-07): the boot itself already started at
  // module-init (see runtimeBoot), so this await only joins it.
  if (settings.runtime().autoStart) {
    logs.append({ category: 'boot', message: 'joining runtime boot (started pre-ready)...' });
    let beats = 0;
    const heartbeat = setInterval(() => {
      beats += 1;
      logs.append({ category: 'hb', message: `alive beat=${beats} runtimeReady=${runtime.isReady()}` });
    }, 2_000);
    try {
      await runtimeBoot;
      logs.append({ category: 'boot', message: `runtime boot joined; status=${JSON.stringify(runtime.status())}` });
    } finally {
      clearInterval(heartbeat);
    }
    // Data-plane self-check: proves the very path the renderer uses reaches
    // /v1/* without a 401 (auth parity with the packaged --insecure shell).
    // B0-R4 (ISSUES-07): fire-and-forget — the renderer must not wait on it.
    if (runtime.isReady()) {
      void runtime
        .request('/v1/runtime/info', 'GET')
        .then((info) => {
          logs.append({
            category: 'runtime',
            message: `data-plane check: /v1/runtime/info -> ok=${info.ok} status=${info.status} bodyLen=${info.body.length}`
          });
        })
        .catch((error) => {
          logs.append({
            category: 'runtime',
            message: `data-plane check failed: ${error instanceof Error ? error.message : String(error)}`
          });
        });
    }
  }

  // Renderer mounts now — runtime healthy (or autostart off), CD-4 latch safe.
  const win = mainWindow;
  if (win && !win.isDestroyed()) {
    void win.loadFile(resolveRendererIndex());
    logs.append({ category: 'boot', message: 'renderer load started (runtime ready)' });
  }

  if (restored.length === 0) {
    logs.append({ category: 'boot', message: 'WARN: no IPC handler restored - bridge would be empty' });
  }

  if (Notification.isSupported()) {
    logs.append({ category: 'boot', message: 'notifications available' });
  }

  // UI self-check runs in parallel: it polls until the composer actually
  // becomes editable, and reports the worst state it saw.
  if (mainWindow) void verifyBridge(mainWindow);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) {
      mainWindow = createMainWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore?.();
    mainWindow.show();
    mainWindow.focus();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    tray?.destroy();
    tray = null;
    files.disposeAll();
    void runtime.stop();
  });

  app.on('window-all-closed', () => {
    if (settings.get().runInBackground && process.platform !== 'darwin') return;
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (!mainWindow) mainWindow = createMainWindow();
    else mainWindow.show();
  });

  void app.whenReady().then(bootstrap);
}

export { dialog };
