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
 *
 * 来源登记（P07-W09 / K0039）：
 *   - 来源仓库与版本：juscite-channel-261205-v0.4.2（无许可文件／未授予复制权，按业主 2026-12-08 照搬决定；不标宽许可）
 *   - 原文件路径：source/dist-electron/navGuard.js（isAllowedNavigationUrl）
 *   - 改动说明：内联为本文件单处函数 isAllowedNavigation(url, rendererRoot, devServerUrl?)，
 *     file:// 路径经 node:url fileURLToPath + path.resolve 归一化后按 path.sep 边界校验落在 rendererRoot 内，
 *     并接入 createMainWindow 的 will-navigate 守卫；同时维护 ShellContext.mainWindowId 供 ipc.ts 发送方校验使用。
 */
import { app, BrowserWindow, crashReporter, desktopCapturer, dialog, Menu, net, Notification, screen, session, shell, systemPreferences, Tray, nativeImage, ipcMain, type MenuItemConstructorOptions, type Session, type WebContents } from 'electron';
import { accessSync, appendFileSync, existsSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { createQuickEntry } from './quick-entry.js';
import { resolveKeyboardShortcutBindings } from '../shared/keyboard-shortcuts.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { EventChannel } from '../shared/channels.js';
import { normalizeGuiUpdateChannel } from '../shared/gui-update.js';
import { normalizeModelPricing } from '../shared/app-settings-provider.js';
import { LogSink } from './logs.js';
import { LOCAL_CRASH_REPORT_OPTIONS, pruneCrashDumps } from './crash-dumps.js';
import { createRendererUnresponsiveWatch } from './renderer-unresponsive-watch.js';
import { handleRuntimeKeychainRequest, isRuntimeKeychainRequest } from './keychain-bridge.js';
import { SecretStore } from './secure-store.js';
import { SettingsStore, type CloseBehavior } from './settings.js';
import { copyNotificationIcon, PACKAGED_APP_ID, registerAumid, resolveAumidAppId } from './aumid.js';
import { RuntimeError, RuntimeSupervisor } from './runtime-client.js';
import { ChildProcessGoneReportPolicy, shouldReportRenderProcessGone } from './upstream/upstream-doc-tools/process-gone-policy.js';
import { assertRuntimeOutbound, installSessionOutboundGate } from './outbound-policy.js';
import { PluginManifestOwner } from './plugin-manifest.js';
import { McpConfigurationOwner } from './mcp-configuration.js';
import { AnonymizerConfigurationOwner } from './anonymizer-configuration.js';
import { backupRecoveryPath, createBackupBridge } from './backup-bridge.js';
import { WorkspaceFiles } from './files.js';
import { JsonCollection } from './local-store.js';
import { Updater } from './updater.js';
import { DiagnosticsHub } from './diagnostics.js';
import { registerIpc, registerShellLog, isAllowedExternalUrl, saveDiagnosticText, type ShellContext } from './ipc.js';
export { saveDiagnosticText };
// P11-W52（A0933/A1036/A1076/A1077）：外链下载另存／内嵌 PTY 终端／系统打印／区域截图。
import { filenameOf, probeAndSaveExternalDownload, registerCompletedDownload, findCompletedDownloadIdByPath, completedDownloadPath } from './download.js';
import { registerTerminalIpc } from './terminal.js';
import { bindTrayInstance, clearTrayStatus } from './tray-status.js';
import { isAllowedDevPreviewUrl } from '../shared/dev-preview-url.js';
import { importTemplatesOnce } from './template-library.js';
import {
  resolveDataRoot,
  resolveRuntimeDataDir,
  resolveBackupDir,
  prepareDataRoot,
  type DataRoot
} from './data-root.js';

/** Verified from the artifact: APP_PRODUCT_NAME / APP_USER_MODEL_ID. */
const APP_PRODUCT_NAME = 'juscite';
const APP_USER_MODEL_ID = 'com.xingyuzhong.juscite';
/** Window geometry verified from the artifact. */
const WINDOW_WIDTH = 1600;
const WINDOW_HEIGHT = 1000;
const WINDOW_MIN_WIDTH = 900;
const WINDOW_MIN_HEIGHT = 640;

let mainWindow: BrowserWindow | null = null;
let fallbackWindow: { window: BrowserWindow; url: string } | null = null;
let ctx: ShellContext | null = null;
let quickEntryController: ReturnType<typeof createQuickEntry> | undefined;
let tray: Tray | null = null;
let isQuitting = false;

// B0-R3 probe seam: a named env override pins userData to a synthetic profile
// so keychain-migration probes run against a temp dir and NEVER touch the real
// `%APPDATA%` profile. Production is unaffected (variable unset).
const userDataOverride = process.env['JUSCITE_USER_DATA_DIR']?.trim();

// C5 数据隔离第一层（port-plan §5.4.2）：0.3.0 唯一根 <appData>\<壳名>\v0.3\，
// userData 落 root\shell、runtime 落 root\runtime。旧缝 JUSCITE_USER_DATA_DIR
// 语义不变（只钉 userData，根治理整体跳过，B0-R3 类探针零回归）。
const defaultUserData = app.getPath('userData'); // must read BEFORE any setPath
const dataRoot: DataRoot = resolveDataRoot({
  appDataPath: app.getPath('appData'),
  userDataBaseName: basename(defaultUserData),
  homePath: homedir(),
  env: process.env
});
if (userDataOverride) app.setPath('userData', userDataOverride);
else app.setPath('userData', dataRoot.shellDir);

const logs = new LogSink();

// #165 S1 启动时间点基准（首次可操作窗口/runtime bind 的 elapsed 都从此起算；
// 只记阶段与耗时，落 LogSink 日志面，无遥测出域）。
const moduleLoadedAt = Date.now();

// 批6-02（issue #16）：白名单诊断包采集器（ring 闭集 + 清理器；ZIP 导出经
// diagnostics:export 通道，断网可用，零外部上报——替代 opencode 时代
// error-report.config.json GitHub 自动上报，本票已作废移除该配置）。
const diagnostics = new DiagnosticsHub({
  getAppVersion: () => app.getVersion(),
  productName: APP_PRODUCT_NAME
});

// C5 第二层：owner.json 属主标记 + 旧数据闸（existsSync 只探测绝不打开）+
// 业主旧根兼容迁移（备份→搬迁→失败自动回滚，语义见 data-root.ts 文件头）。
// mismatch / 根治理不可恢复失败 = 具名拒绝启动（绝不静默覆盖、绝不开旧库）。
if (!dataRoot.legacySeamOnly) {
  try {
    const rootBoot = prepareDataRoot({
      dataRoot,
      backupDir: resolveBackupDir(process.env),
      env: process.env,
      log: (message) => logs.append({ category: 'data-root', message })
    });
    logs.append({
      category: 'data-root',
      message: `owner ${rootBoot.owner}; root=${dataRoot.root}; migration=${rootBoot.migration ? rootBoot.migration.reason : 'not-applicable'}`
    });
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'data_root_boot_failed';
    const message = error instanceof Error ? error.message : String(error);
    // 拒绝路径一次性同步写日志（LogSink 是异步的，app.exit 前必须落盘）——
    // 单行 appendFileSync 不在 CD-3 禁令之列（该禁令针对高频 data handler）。
    // 落 root（owner.json 旁）：root 必然存在（owner.json 是从它读出来的），
    // 而 root\shell 可能尚未创建。
    try {
      appendFileSync(join(dataRoot.root, 'owner-rejection.log'), `${JSON.stringify({ ts: new Date().toISOString(), code, message })}\n`, 'utf8');
    } catch {
      /* 日志失败不能压过拒绝本身 */
    }
    process.stderr.write(`[juscite data-root] ${code}: ${message}\n`);
    try {
      dialog.showErrorBox(
        'Juscite 数据目录校验失败',
        `数据根属主校验未通过（${code}）。\n\n${message}\n\n` +
          '0.3.0 绝不覆盖其他版本的数据目录。请确认上面的路径后手工处理，\n' +
          '或使用 JUSCITE_DATA_ROOT 指定其他数据根再启动。'
      );
    } catch {
      /* 对话框不可用时仅凭日志拒绝 */
    }
    app.exit(1);
    // app.exit 不中断 JS 求值：必须终止模块顶层，否则下面的 SettingsStore 等
    // 仍会构造并在被拒根里 persist（拒绝路径绝不写新根）。
    throw new Error(`data-root rejection: boot halted (${code})`);
  }
}
const settings = new SettingsStore(app.getPath('userData'), (message) => logs.append({ category: 'keychain', message }));
const secrets = new SecretStore();
const files = new WorkspaceFiles(
  () => settings.get().workspaceRoot,
  (payload) => broadcast('file:workspace-changed', payload)
);

// B0-R3+ (2026-11-19): packaged runtime dist lives in app.asar.unpacked (native-adjacent),
// NOT inside the asar - the 0.2.0 vendored main resolved this correctly; the rewritten
// main must too (first packaged-boot exposure of this path).
const appRoot = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : join(__dirname, '..', '..');
// P14-W54（A0570）：组织切换待激活根优先读取（解析失败回退现值；共同组织库路径经 env 传给插件）。
const initialSettings = settings.get() as { agents: { juscite: { dataDir: string; pendingOrgDataRoot?: string } } };
const pendingOrgRoot = typeof initialSettings.agents.juscite.pendingOrgDataRoot === 'string'
  && initialSettings.agents.juscite.pendingOrgDataRoot.trim()
  && existsSync(initialSettings.agents.juscite.pendingOrgDataRoot.trim())
  ? initialSettings.agents.juscite.pendingOrgDataRoot.trim()
  : '';
const runtimeDataDir = resolveRuntimeDataDir(pendingOrgRoot || initialSettings.agents.juscite.dataDir, dataRoot.runtimeDir);
if (!process.env.JUSCITE_ORGANIZATIONS_DB) {
  process.env.JUSCITE_ORGANIZATIONS_DB = join(dataRoot.runtimeDir, 'modules', 'organizations.sqlite');
}
const mcpConfiguration = new McpConfigurationOwner(resolve(appRoot, process.env.JUSCITE_MCP_CONFIG || join(runtimeDataDir, 'mcp.json')),
  join(appRoot, app.isPackaged ? 'juscite/plugins/dsh-engine/workspace' : '../plugins/dsh-engine/workspace'));
const officePython = app.isPackaged ? join(process.resourcesPath, 'office-runtime/python/python.exe') : process.env.JUSCITE_OFFICE_PYTHON || 'py';
const pluginConfiguration = new PluginManifestOwner({ dataDir: runtimeDataDir,
  bundledPath: app.isPackaged ? join(appRoot, 'juscite', 'plugins', 'dsh-engine', 'plugins.json') : join(appRoot, '..', 'plugins', 'dsh-engine', 'plugins.json'),
  overridePath: process.env.JUSCITE_PLUGINS_MANIFEST });
const privateNodeExecutable = app.isPackaged ? join(process.resourcesPath, 'node-runtime', 'node.exe') : join(appRoot, '..', 'vendor', 'node-runtime', 'node.exe');
const anonymizerConfiguration = new AnonymizerConfigurationOwner({ manifest: pluginConfiguration, dataDir: runtimeDataDir,
  connectionsDir: join(app.getPath('userData'), 'anonymizer-connections'),
  root: app.isPackaged ? join(process.resourcesPath, 'anonymizer-runtime') : join(appRoot, '..', 'vendor', 'anonymizer-runtime'), nodeExecutable: privateNodeExecutable,
  compliance: { webRoot: app.isPackaged ? join(appRoot, 'vendor', 'data-compliance-review-codex', 'data-compliance-web') : join(appRoot, '..', 'packaging', 'assets-src', 'vendor', 'data-compliance-review-codex', 'data-compliance-web'),
    pythonExecutable: app.isPackaged ? join(process.resourcesPath, 'office-runtime', 'python', 'python.exe') : join(appRoot, '..', 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe') } });
const runtime = new RuntimeSupervisor({
  mcpConfigurationPath: () => mcpConfiguration.ensure(),
  appRoot,
  pluginsManifestPath: () => { anonymizerConfiguration.ensure(); return pluginConfiguration.ensure(); },
  anonymizerReleaseChannel: () => anonymizerConfiguration.get().documentReview.releaseChannel,
  maintenanceBlocked: () => existsSync(backupRecoveryPath(runtimeDataDir)),
  officePython,
  nodeExecutable: privateNodeExecutable,
  // C5 第一层：退役默认（~/.juscite/juscite 及更早）一律落到 0.3.0 唯一根的
  // runtime\；用户显式自定义的其他值仍被尊重（escape hatch）。
  dataDir: runtimeDataDir,
  preferredPort: settings.runtime().port,
  approvalPolicy: settings.runtime().approvalPolicy,
  // #165 S2：codexBinaryPath 透传随 codex 执行器通道退役（生产 CLI 只有 Pi；
  // A04 authMode 透传已随 #100 砍除）。
  // 0.2.0 parity (2026-11-19): decrypted provider credentials feed the runtime
  // child via its env contract (see runtime-client providerEnv). Values are
  // decrypted in-memory by settings.prepareSecrets and only ever travel in the
  // child environment - never logged.
  // A1167: every real spawn re-runs credential preparation (idempotent,
  // retryable in-process once the OS keyring returns). Unprepared => the named
  // runtime-unavailable error: GUI and local tools keep working, and neither a
  // legacy plaintext key nor an opaque `enc:` string ever reaches the model env.
  provider: () => {
    if (!settings.prepareSecrets()) {
      throw new RuntimeError('runtime_auth_required',
        'runtime_auth_required: 模型凭据未就绪（OS 凭据加密不可用或解密失败）；界面与本地工具不受影响');
    }
    const snapshot = settings.get(), profiles = snapshot.provider.providers;
    const activeProfile = Array.isArray(profiles)
      ? profiles.find((profile: { id?: string }) => profile.id === snapshot.agents.juscite.providerId) as { searchMode?: string; pricing?: unknown; models?: string[] } | undefined
      : undefined;
    const pricing = normalizeModelPricing(activeProfile?.pricing);
    return {
      apiKey: snapshot.agents.juscite.apiKey ?? '',
      baseUrl: snapshot.agents.juscite.baseUrl ?? '',
      model: snapshot.agents.juscite.model ?? '',
      profileId: snapshot.agents.juscite.providerId ?? '',
      models: activeProfile?.models ?? [],
      endpointFormat: snapshot.agents.juscite.endpointFormat ?? '',
      imageInput: Array.isArray(profiles) && profiles.some((profile: { id?: string; imageInput?: boolean }) => profile.id === snapshot.agents.juscite.providerId && profile.imageInput === true),
      // P05-W21（A0625）：网络搜索档位沿现 provider profile 快照通道透传。
      searchMode: typeof activeProfile?.searchMode === 'string' ? activeProfile.searchMode : '',
      pricing: pricing ? JSON.stringify(pricing) : ''
    };
  },
  // 批2-03 (issue #14): ciphertext bridge - runtime keychain requests arrive on
  // the child IPC channel and execute against the safeStorage SecretStore.
  // Non-bridge messages return null (ignored); secrets never leave this process
  // except as safeStorage ciphertext inside <userData>/secrets.json.
  onChildMessage: (msg) =>
    isRuntimeKeychainRequest(msg)
      ? handleRuntimeKeychainRequest(msg, secrets)
      : Promise.resolve(null),
  onLog: (line) => logs.append({ category: 'runtime', message: line }),
  onRuntimeCrashes: (notices) => {
    if (app.isReady() && !isQuitting) broadcast('runtime:crashes', notices);
  }
});

const maintenance = createBackupBridge({
  dataDir: runtimeDataDir, runtime, manifest: pluginConfiguration, mcpConfiguration,
  pluginRoot: app.isPackaged ? join(appRoot, 'juscite/plugins/dsh-engine/workspace') : join(appRoot, '../plugins/dsh-engine/workspace'),
  python: officePython,
  getSettings: () => settings.get() as unknown as Record<string, unknown>,
  applySettings: value => { settings.patch(value); },
  chooseOutputDirectory: async () => {
    const choice = await dialog.showOpenDialog(mainWindow!, { title: '选择备份保存目录', properties: ['openDirectory', 'createDirectory'] });
    return choice.canceled ? null : choice.filePaths[0] || null;
  },
  // Exact existing host namespace (DshContext keychain + runtime bridge prefix).
  keychain: {
    get: async name => secrets.get('runtime.plugins.juscite.bridge.juscite-workspace.' + name) ?? null,
    set: async (name, value) => { secrets.set('runtime.plugins.juscite.bridge.juscite-workspace.' + name, value); },
    delete: async name => { secrets.delete('runtime.plugins.juscite.bridge.juscite-workspace.' + name); },
  },
});

function gateSession(target: Session): void {
  installSessionOutboundGate(target, runtime, error => {
    logs.append({ category: 'privacy', message: error instanceof Error ? error.message : '联网许可不可用，请求已取消。' });
  });
}
app.on('session-created', gateSession);

// A04 登录面砍除（2026-11-24 #100，票面 DoD2 旧凭据清理路径）：K3 登录曾把
// juscite 源凭据落在 <dataDir>/codex-auth（CODEX_HOME：auth.json/config.toml）。
// 登录面已砍，该目录只余旧凭据——启动即清理；其他设置与数据一律不碰
// （local 源=用户本机 Codex/ChatGPT 应用自有默认 CODEX_HOME，从不在此）。
try {
  const legacyCodexAuthDir = join(runtimeDataDir, 'codex-auth');
  if (existsSync(legacyCodexAuthDir)) {
    rmSync(legacyCodexAuthDir, { recursive: true, force: true });
    logs.append({ category: 'keychain', message: 'a04: retired codex login credentials cleared (<dataDir>/codex-auth removed, #100)' });
  }
} catch (error) {
  // 清理失败不阻断启动：目录残留无害（登录面已不存在，无代码再读它）
  logs.append({ category: 'keychain', message: `a04: codex-auth cleanup skipped (${error instanceof Error ? error.message : String(error)})` });
}

const updater = new Updater({
  baseUrl: () => settings.get().updateBaseUrl,
  stagingDir: join(app.getPath('userData'), 'updates'),
  // PIT #81: release channel reported in GuiUpdateInfo (settings radio value;
  // the feed itself stays single, so the check/download calls ignore it as before).
  channel: () => normalizeGuiUpdateChannel(settings.get().guiUpdate?.channel),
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
// B0-R1b R3：templateSources（壳本地 DOCX 侧车）退役——旧 template-sources.json
// 用户数据文件按既定裁定留存不删（存量迁移由 importTemplatesOnce 承接正文域）。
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
// 0.2.0 parity + provider fix (2026-11-19): decrypt secrets BEFORE the runtime
// child spawns - the lazy provider callback reads settings at spawn time.
// 批2-03 (2026-11-20) root-cause correction: Electron 33 on Windows reports
// safeStorage.isEncryptionAvailable() = FALSE before app ready (os_crypt keyset
// not loaded yet - diagnosed with a minimal electron script: pre-ready false,
// post-ready true). The old module-init prepareSecrets() therefore latched
// usable=false (first-call-wins) and silently skipped plaintext migration AND
// cleared `enc:` fields on the next boot - probe-b0r3 C1a/C1b/C1c/C2d/C2f red
// at HEAD before this ticket's own changes (latent since the 2026-11-19 batch;
// its "DPAPI is usable before app ready" comment was wrong for Electron 33).
// Decrypt-before-spawn ORDER is preserved by starting the runtime after the
// post-ready prepareSecrets resolves; the module-init overlap only ever bought
// the Electron-ready milliseconds, and the CD-4 latch discipline (renderer
// loads only after runtime health) is untouched.
const runtimeBoot: Promise<void> = app.whenReady().then(() => {
  settings.prepareSecrets();
  if (!settings.runtime().autoStart) return undefined;
  return runtime.start();
}).catch((error) => {
  // A missing runtime build is a named, non-fatal condition: the shell must
  // still show its UI and report the failure with a named reason/errorId.
  const reason = classifyRuntimeFailureReason(error);
  const errorId = createErrorId();
  logs.append({
    category: 'runtime',
    message: `runtime start failed (${reason}, errorId=${errorId}): ${error instanceof Error ? error.message : String(error)}`
  });
  if (app.isReady() && !isQuitting && mainWindow && !mainWindow.isDestroyed()) {
    showFrontendUnavailable(mainWindow, { reason, errorId });
  }
});

/** Push an event to every live renderer. */
function broadcast(channel: EventChannel, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function resolvePreload(): string {
  return join(__dirname, '..', 'preload', 'index.js');
}

function resolveFallbackPreload(): string {
  return join(__dirname, '..', 'preload', 'fallback.js');
}

function resolveFallbackHtml(): string {
  const candidates = [
    join(__dirname, '..', 'renderer', 'frontend-unavailable.html'),
    join(__dirname, '..', '..', 'public', 'frontend-unavailable.html'),
    join(appRoot, 'renderer', 'frontend-unavailable.html')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

export type FallbackReason = 'runtime_unreachable' | 'runtime_start_failed' | 'frontend_load_failed';
export type FallbackInfo = { reason: FallbackReason; errorId: string };

export function createErrorId(): string {
  return randomBytes(6).toString('hex');
}

export function classifyRuntimeFailureReason(error: unknown): FallbackReason {
  if (error instanceof RuntimeError) {
    if (error.code === 'runtime_offline' || error.code === 'runtime_unhealthy' || error.code === 'runtime_startup_timeout') {
      return 'runtime_unreachable';
    }
    return 'runtime_start_failed';
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/unreachable|offline|ECONNREFUSED|timeout/i.test(message)) return 'runtime_unreachable';
  return 'runtime_start_failed';
}

/**
 * P13-W37 (A1064/A1065/U0148): show the non-modal local fallback window so the
 * unsaved main workbench stays open while giving retry/copy/save/quit controls
 * backed solely by the bound fallback window's exact `file:` URL.
 */
export function showFrontendUnavailable(win: BrowserWindow | null, info: FallbackInfo): BrowserWindow | null {
  if (isQuitting) return null;
  const htmlPath = resolveFallbackHtml();
  const exactUrl = pathToFileURL(htmlPath).href;
  if (fallbackWindow && !fallbackWindow.window.isDestroyed()) {
    fallbackWindow.url = exactUrl;
    fallbackWindow.window.show();
    fallbackWindow.window.focus();
    fallbackWindow.window.webContents.send('frontend-unavailable:info', info);
    return fallbackWindow.window;
  }
  const child = new BrowserWindow({
    width: 560,
    height: 440,
    parent: win && !win.isDestroyed() ? win : undefined,
    modal: false,
    show: true,
    autoHideMenuBar: true,
    backgroundColor: '#f5f6f8',
    title: 'Juscite 本地服务暂不可用',
    webPreferences: {
      preload: resolveFallbackPreload(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  fallbackWindow = { window: child, url: exactUrl };
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  child.webContents.on('will-navigate', (event) => event.preventDefault());
  child.webContents.on('did-finish-load', () => {
    if (!child.isDestroyed()) child.webContents.send('frontend-unavailable:info', info);
  });
  child.on('closed', () => {
    if (fallbackWindow?.window === child) fallbackWindow = null;
  });
  void child.loadFile(htmlPath, { query: { reason: info.reason, errorId: info.errorId } }).catch(() => {
    logs.append({ category: 'window', message: `fallback window load failed (${info.reason}, errorId=${info.errorId})` });
  });
  return child;
}

function closeFallbackWindow(): void {
  const target = fallbackWindow?.window;
  fallbackWindow = null;
  if (target && !target.isDestroyed()) target.close();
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

/**
 * Renderer navigation guard (P07-W09 / K0039).
 * Inlined from juscite-channel-261205-v0.4.2 `source/dist-electron/navGuard.js` (`isAllowedNavigationUrl`):
 * normalizes `file://` URLs via `fileURLToPath` + `resolve` and requires path containment inside
 * `rendererRoot` with a `sep` boundary (blocks sibling-prefix bypasses and encoded traversal).
 * Non-file URLs return false unless an explicit http(s) `devServerUrl` matches origin.
 */
export function isAllowedNavigation(url: string, rendererRoot: string, devServerUrl?: string): boolean {
  if (devServerUrl) {
    try {
      const target = new URL(url);
      const dev = new URL(devServerUrl);
      if ((dev.protocol === 'http:' || dev.protocol === 'https:') && target.origin === dev.origin) return true;
    } catch {
      return false;
    }
  }
  if (!url.startsWith('file://') || !rendererRoot) return false;
  let targetPath: string;
  let rootPath: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return false;
    targetPath = resolve(fileURLToPath(parsed));
    rootPath = resolve(rendererRoot);
  } catch {
    return false;
  }
  if (process.platform === 'win32') {
    const normalizedTarget = targetPath.toLowerCase();
    const normalizedRoot = rootPath.toLowerCase();
    const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep;
    return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(prefix);
  }
  const prefix = rootPath.endsWith(sep) ? rootPath : rootPath + sep;
  return targetPath === rootPath || targetPath.startsWith(prefix);
}

/**
 * P13-W33 A0611：多窗口登记表（主窗与 window:new 新建窗都在此登记/注销）。
 * 窗口关闭（closed 或 webContents destroyed）即摘除；主窗口销毁不清其他窗口。
 */
const windows = new Map<number, BrowserWindow>();
/** 每窗关闭策略（window:setCloseAction 只写发起窗；未设时沿用 settings.closeBehavior）。 */
const windowCloseActions = new WeakMap<BrowserWindow, CloseBehavior>();
/** 正在等待关闭询问回复的窗口（按窗隔离，防同窗重复弹询）。 */
const closeAskPending = new WeakSet<BrowserWindow>();
/** P11-W51 A0682：每窗未保存编辑标志（renderer 经 window:close-dirty 上报；主进程持有，页面值不作权威）。 */
const windowDirtyStates = new WeakMap<BrowserWindow, boolean>();
/** P11-W51 A0682：已通过关闭确认的窗口（放行本次 close，避免二次弹框）。 */
const closeCoordinatorConfirmed = new WeakSet<BrowserWindow>();
/** P11-W51 A0682：每窗关闭协调器实例（按窗口身份核对，确认期间换窗不误关新窗）。 */
const windowCloseCoordinators = new WeakMap<BrowserWindow, WindowCloseCoordinator>();

/** P11-W51 A0682：desktop-helpers阅卷关闭协调原件的窄类型面（原件 API 原样）。 */
interface WindowCloseCoordinator {
  reset(): void;
  allowClose(): void;
  isCloseAllowed(): boolean;
  isRequestPending(): boolean;
  shouldInterceptQuit(): boolean;
  request(): Promise<boolean>;
  confirm(): void;
  cancel(): void;
}

/**
 * P11-W51 A0682：定位desktop-helpers阅卷关闭协调原件（cjs 为原码资产不进 tsc 编译面，按
 * resolvePrintingPrimitive 同款 createRequire 两级候选加载：编译产物同级
 * out/main/upstream/desktop-helpers/electron/ → 源码树 src/main/upstream/desktop-helpers/electron/）。
 * 找不到时具名抛错，不静默降级。原件留存与许可（NONE）见该目录 SOURCE.md。
 */
function resolveWindowCloseCoordinator(): {
  WINDOW_CLOSE_CONFIRMATION: Record<string, unknown>;
  createWindowCloseCoordinator(deps: {
    app: typeof import('electron').app;
    dialog: typeof import('electron').dialog;
    getWindow: () => BrowserWindow | null;
  }): WindowCloseCoordinator;
} {
  const { createRequire } = require('node:module') as typeof import('node:module');
  const localRequire = createRequire(__filename);
  const candidates = [
    join(__dirname, 'upstream', 'desktop-helpers', 'electron', 'window-close-coordinator.cjs'),
    resolve(__dirname, '..', '..', 'src', 'main', 'upstream', 'desktop-helpers', 'electron', 'window-close-coordinator.cjs')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return localRequire(candidate);
  }
  throw new Error(`关闭协调原件缺失（window-close-coordinator.cjs 不在已知路径：${candidates.join(' ; ')}）`);
}

/** P11-W51 A0682：按窗取协调器（惰性实例化；getWindow 绑定该窗身份）。 */
function closeCoordinatorFor(window: BrowserWindow): WindowCloseCoordinator {
  let coordinator = windowCloseCoordinators.get(window);
  if (!coordinator) {
    coordinator = resolveWindowCloseCoordinator().createWindowCloseCoordinator({
      app,
      dialog,
      getWindow: () => (window.isDestroyed() ? null : window)
    });
    windowCloseCoordinators.set(window, coordinator);
  }
  return coordinator;
}

/** 当前存活窗口：优先主窗，主窗已销毁时回退到任一登记窗；无窗口返回 null。 */
function liveWindow(): BrowserWindow | null {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  for (const window of windows.values()) if (!window.isDestroyed()) return window;
  return null;
}

/** 生效的关闭策略：按窗覆盖优先，否则读全局设置。 */
function effectiveCloseBehavior(window: BrowserWindow): CloseBehavior {
  return windowCloseActions.get(window) ?? settings.get().closeBehavior;
}

/**
 * P13-W54（C020/C043）：打包入口精确判定——与两个 loadFile 实际入口
 * （resolveRendererIndex 同一解析）的规范化文件 URL 比较：path 精确相等
 * （win32 大小写不敏感），忽略页内 fragment/search。页内 hash 跳转不受
 * 影响；其他任何 file: 页面不再因「落在 rendererRoot 内」而被当入口放行。
 */
function isAllowedEntryUrl(target: string): boolean {
  if (!target.startsWith('file://')) return false;
  let entryPath: string;
  let targetPath: string;
  try {
    const parsed = new URL(target);
    if (parsed.protocol !== 'file:') return false;
    entryPath = resolve(resolveRendererIndex());
    targetPath = resolve(fileURLToPath(parsed));
  } catch {
    return false;
  }
  return process.platform === 'win32'
    ? entryPath.toLowerCase() === targetPath.toLowerCase()
    : entryPath === targetPath;
}

/** 诊断用 scheme 提取（具名阻断日志只记事件与原因，不记完整 URL）。 */
function safeSchemeOf(url: string): string {
  try {
    return new URL(url).protocol.replace(/:$/, '') || 'unparseable';
  } catch {
    return 'unparseable';
  }
}

/** P13-W33 A0611：新窗口相对来源窗口 bounds 级联 +32px；越出工作区回到 (100,100)。 */
function cascadePosition(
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

/** 记住关闭选择（持久化失败只记具名诊断，本次动作仍执行）。 */
function rememberCloseBehavior(value: CloseBehavior): void {
  try {
    settings.patch({ closeBehavior: value });
  } catch (error) {
    logs.append({
      category: 'window',
      message: `closeBehavior remember failed: ${error instanceof Error ? error.message : String(error)}`
    });
  }
}

/**
 * P13-W33 A0611：关闭询问绑定发起窗口——回复到达后只作用于该窗口，
 * 不使用焦点窗口/全局；取消保留窗口（close 事件已 preventDefault）。
 */
async function askCloseBehavior(window: BrowserWindow): Promise<void> {
  if (window.isDestroyed() || closeAskPending.has(window)) return;
  closeAskPending.add(window);
  let response = 2;
  let remember = false;
  try {
    const result = await dialog.showMessageBox(window, {
      type: 'question',
      title: '关闭 Juscite',
      message: '关闭窗口时如何处理？',
      buttons: ['最小化到托盘', '退出 Juscite', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      checkboxLabel: '记住我的选择',
      checkboxChecked: false
    });
    response = result.response;
    remember = result.checkboxChecked === true;
  } catch (error) {
    logs.append({
      category: 'window',
      message: `close ask dialog failed: ${error instanceof Error ? error.message : String(error)}`
    });
    return;
  } finally {
    closeAskPending.delete(window);
  }
  if (window.isDestroyed()) return;
  if (response === 0) {
    if (remember) rememberCloseBehavior('minimize_to_tray');
    window.hide();
    ensureTray();
    return;
  }
  if (response === 1) {
    if (remember) rememberCloseBehavior('quit');
    quitApplication();
  }
}

function createMainWindow(options: {
  deferLoad?: boolean;
  fromWindow?: BrowserWindow;
  caseId?: string;
  threadId?: string;
} = {}): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(WINDOW_WIDTH, workArea.width);
  const height = Math.min(WINDOW_HEIGHT, workArea.height);
  const position = options.fromWindow && !options.fromWindow.isDestroyed()
    ? cascadePosition(options.fromWindow, workArea, width, height)
    : undefined;
  const window = new BrowserWindow({
    width,
    height,
    ...(position ? { x: position.x, y: position.y, center: false } : { center: true }),
    minWidth: WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    show: true,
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
      // P11-W52 A0719：开发者浏览器面板（DevBrowserPanel 的受限 webview）。
      // attach/导航护栏见 installWebviewGuards()（剥 Node/preload、shared URL 核）。
      webviewTag: true,
      webSecurity: true
    }
  });
  windows.set(window.id, window);
  window.webContents.on('destroyed', () => { windows.delete(window.id); });
  attachContextMenu(window);
  // 只有主窗口（非 window:new 子窗）更新 ctx.mainWindowId；子窗靠 windows 登记表识别。
  if (ctx && !options.fromWindow) ctx.mainWindowId = window.id;
  const watchdog = createRendererUnresponsiveWatch({
    isCurrent: () => windows.get(window.id) === window && !isQuitting && !window.isDestroyed(),
    prompt: async signal => {
      const { response } = await dialog.showMessageBox(window, {
        title: 'Juscite 页面无响应',
        type: 'warning',
        message: `窗口 ${window.id} 的页面已停止响应`,
        detail: '您可以继续等待，也可以重新加载页面。',
        buttons: ['继续等待', '重载页面'],
        defaultId: 0,
        cancelId: 0,
        signal
      });
      return response === 1 ? 'reload' : 'wait';
    },
    reload: () => window.webContents.reload(),
    reportError: () => logs.append({ category: 'window', message: 'renderer-unresponsive-dialog-failed' })
  });
  window.on('unresponsive', watchdog.unresponsive);
  window.on('responsive', watchdog.recovered);
  window.on('closed', watchdog.recovered);

  // Navigation guards: the renderer may not navigate away or spawn windows.
  // P13-W54（G046/K0313）：window-open 与主窗守卫/显式 IPC 共用同一外链判定
  // （ipc.js isAllowedExternalUrl：仅 https+声明服务域）。无可信域配置时窗口
  // 事件不自动外开；允许的 https 走现外链流（P11-W52 A0933 下载判型另存为，
  // 能显示的开系统浏览器一次）；mailto/HTTP/仿冒域/file/自定义 scheme 一律
  // deny 不外开（原 K0165 web/mail 宽口径在本路径收紧，右键「打开链接」
  // 显式动作不变）。
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') && isAllowedExternalUrl(url)) handleExternalLink(window, url);
    return { action: 'deny' };
  });
  // P13-W54（C020/C043）：will-navigate 收紧为打包入口精确比较（保留页内
  // hash/search）；其余导航一律阻断并写一条具名诊断（只记事件与原因，不记
  // 完整 URL），不执行「无效 URL 交系统」分支。
  window.webContents.on('will-navigate', (event, url) => {
    if (isAllowedEntryUrl(url)) return;
    event.preventDefault();
    logs.append({ category: 'window', message: `navigation blocked: entry mismatch (${safeSchemeOf(url)})` });
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    if (shouldReportRenderProcessGone(details, isQuitting)) {
      logs.append({ category: 'window', message: 'render-process-gone',
        detail: { reason: details.reason, type: 'Renderer', exitCode: details.exitCode } });
    }
  });
  // P13-W54（C020）：两个 loadFile 调用（本函数与 bootstrap 延迟加载）共用
  // 这一份本地启动错误处理：仅主框架真实加载失败（略过取消 -3 与已关闭窗口）
  // 时写具名日志并把整页换成含「重试」按钮的本地错误面；重试经 will-navigate
  // 回打包入口（isAllowedEntryUrl 放行）。整页替换一次即恢复入口可点，同一
  // 失败不重复弹窗。
  window.webContents.on('did-fail-load', (_event, errorCode: number, errorDescription: string, _validatedURL: string, isMainFrame: boolean) => {
    const errorId = createErrorId();
    logs.append({ category: 'window', message: 'renderer failed to load', detail: { errorCode, errorDescription, isMainFrame, errorId, reason: 'frontend_load_failed' } });
    if (!isMainFrame || errorCode === -3 /* ERR_ABORTED */ || isQuitting || window.isDestroyed()) return;
    showFrontendUnavailable(window, { reason: 'frontend_load_failed', errorId });
    const entry = pathToFileURL(resolveRendererIndex()).href.replace(/'/g, '%27');
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>Juscite</title></head>`
      + `<body style="font-family:system-ui,sans-serif;background:#eef0f2;margin:0">`
      + `<div style="max-width:520px;margin:18vh auto;text-align:center">`
      + `<h2>本地页面加载失败</h2><p style="color:#5a6068">原因 frontend_load_failed · 错误编号 ${errorId} · 错误码 ${errorCode}${errorDescription ? `：${errorDescription}` : ''}</p>`
      + `<button style="padding:8px 28px;font-size:14px;cursor:pointer" onclick="location.replace('${entry}')">重试</button>`
      + `</div></body></html>`;
    void window.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`).catch(() => { /* 错误面加载失败保持具名日志即可 */ });
  });

  // B0-R4 (ISSUES-07): the window FRAME shows immediately (backgroundColor).
  // #165 S1: the deferred-load latch discipline is RETIRED — bootstrap loads
  // the renderer right after window creation, decoupled from runtime health;
  // the renderer's own probe loop (probeRuntime + scheduleStartupRuntimeProbe)
  // converges to ready/offline by name instead of a one-shot latch.
  // PIT #53 (RV-06): deferLoad gates ONLY the loadFile call. The early return
  // used to skip the maximize/close/closed installs below, so the deferred
  // first window ran with NO lifecycle handlers: closing it destroyed the
  // window while `mainWindow` kept the dead reference ('closed' never fired and
  // window-all-closed returns early under the default runInBackground=true),
  // and the second-instance/tray recovery paths then called isMinimized()/show()
  // on a destroyed BrowserWindow.
  // P13-W33 A0611：新建窗口按 payload 附 caseId/threadId 查询参数加载本地页面。
  const query: Record<string, string> = {};
  if (options.caseId) query.caseId = options.caseId;
  if (options.threadId) query.threadId = options.threadId;
  if (!options.deferLoad) {
    void window.loadFile(resolveRendererIndex(), Object.keys(query).length > 0 ? { query } : undefined);
  }

  // Bridge self-check (defect CD-1 guard). Runs in the page's main world - the
  // exact context contextBridge exposes into - so this is direct evidence that
  // `window.dsGui` exists, not a proxy for it. A missing bridge is logged as a
  // named failure instead of surfacing later as a dead composer.
  window.webContents.on('did-finish-load', () => {
    logs.append({ category: 'bridge', message: 'renderer loaded' });
    window.webContents.send('runtime:crashes', runtime.runtimeCrashNotices());
  });

  window.on('maximize', () => broadcast('gui:update-state', updater.getState()));
  window.on('close', (event) => {
    if (isQuitting) return;
    const behavior = effectiveCloseBehavior(window);
    if (behavior === 'minimize_to_tray') {
      // Hide to tray instead of quitting (K0007 前的 runInBackground 语义经迁移保留).
      event.preventDefault();
      window.hide();
      ensureTray();
      return;
    }
    // P11-W51 A0682：关闭确认协调——仅当本窗确有未保存编辑（renderer 经
    // window:close-dirty 上报，主进程 WeakMap 持有）时走协调器 requestPending
    // 弹一次原生确认（requestPending 防重入=双击只一框；getWindow() 窗口身份
    // 核对=确认期间换窗不误关新窗）；确认（request() 已向该窗发
    // tg:window:close-requested）后对同一窗口放行本次 close。无未保存编辑保持
    // 现关闭行为；runInBackground/托盘语义在上面原样不动。
    if (windowDirtyStates.get(window) === true && !closeCoordinatorConfirmed.has(window)) {
      event.preventDefault();
      void closeCoordinatorFor(window).request().then((confirmed) => {
        if (confirmed && !window.isDestroyed()) {
          closeCoordinatorConfirmed.add(window);
          window.close();
        }
      });
      return;
    }
    if (behavior === 'quit') {
      event.preventDefault();
      quitApplication();
      return;
    }
    // closeBehavior=ask：每次询问，复制的回复绑定发起窗口（A0611）。
    event.preventDefault();
    void askCloseBehavior(window);
  });
  window.on('closed', () => {
    windows.delete(window.id);
    windowCloseActions.delete(window);
    windowDirtyStates.delete(window);
    closeCoordinatorConfirmed.delete(window);
    if (ctx && ctx.mainWindowId === window.id) ctx.mainWindowId = undefined;
    if (mainWindow === window) mainWindow = null;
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
 * P13-W33 A0578：把 renderer 图标复制到 userData 真实文件（asar 内系统读不到），
 * 供 AUMID 登记写 IconUri；复制失败只记具名诊断，仍登记显示名。
 */
function prepareNotificationIcon(): string | undefined {
  const source = trayIconPath();
  if (!source) {
    logs.append({ category: 'aumid', message: 'notification icon source not found; registering DisplayName only' });
    return undefined;
  }
  try {
    return copyNotificationIcon(source, app.getPath('userData'));
  } catch (error) {
    logs.append({
      category: 'aumid',
      message: `notification icon copy failed (${error instanceof Error ? error.message : String(error)}); registering DisplayName only`
    });
    return undefined;
  }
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
  for (let attempt = 0; attempt < 24; attempt += 1) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return;
    const snapshot = (await window.webContents.executeJavaScript(
      `(() => {
         const nodes = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]'));
         const primary = nodes[0] || null;
         const attr = (el) => el ? { tag: el.tagName.toLowerCase(), disabled: Boolean(el.disabled), ariaDisabled: el.getAttribute('aria-disabled'), editable: el.getAttribute('contenteditable') } : null;
         const text = (document.body && document.body.innerText) || '';
         return {
           ready: document.readyState,
           composerCount: nodes.length,
           composer: attr(primary),
           disconnectedHint: text.includes('请先连接运行时')
         };
       })()`
    ).catch((error) => { if (window.isDestroyed() || window.webContents.isDestroyed()) return null; throw error; })) as {
      ready: string;
      composerCount: number;
      composer: { tag: string; disabled: boolean; ariaDisabled: string | null; editable: string | null } | null;
      disconnectedHint: boolean;
    } | null;
    if (!snapshot) return;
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
          `composer=${JSON.stringify(snapshot.composer)}; disconnectedHint=${snapshot.disconnectedHint}`
      });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function showMainWindow(): void {
  let target = liveWindow();
  if (!target) {
    mainWindow = createMainWindow();
    target = mainWindow;
  }
  if (target.isMinimized()) {
    target.restore();
  }
  target.show();
  target.focus();
}

/** Tray is created on demand (the artifact did the same). */function ensureTray(): void {
  if (tray) return;
  const icon = trayIconPath();
  if (!icon) {
    logs.append({ category: 'tray', message: 'tray icon not found; tray skipped' });
    return;
  }
  const trayIcon = nativeImage.createFromPath(icon);
  tray = new Tray(trayIcon);
  bindTrayInstance(tray, trayIcon);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '打开 Juscite',
        click: () => showMainWindow()
      },
      { label: '退出 Juscite', click: () => quitApplication() }
    ])
  );
  if (process.platform !== 'darwin') {
    tray.on('click', () => showMainWindow());
  }
}

function quitApplication(): void {
  isQuitting = true;
  // P11-W52 A1036：退出前杀掉全部 PTY（关闭不留进程）并销毁截图置顶窗。
  try { terminalController?.disposeAll(); } catch { /* 已回收 */ }
  try { screenCaptureController?.dispose(); } catch { /* 已销毁 */ }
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
  // P02-W16 (A1075)：原语实现指到强化后的desktop-helpers printing.cjs（禁 JS/独立 partition/
  // 闭集资源拦截 http(s)；完成/失败都销毁窗口）。调用方与 {path, bytes} 返回形状不变；
  // 固定文书 PDF 主 worker 仍走现 docs，不改其流程。cjs 为原码资产（不进 tsc 编译面），
  // 按 backup-bridge 同款 createRequire 加载；解析顺序：编译产物同级 out/main/upstream/
  // → 源码树 src/main/upstream/（tsc 不复制 .cjs，dev 直接可用）。
  return resolvePrintingPrimitive().renderHtmlToPdf(html, outPath);
}

/** P02-W16：定位desktop-helpers printing.cjs（见 printHtmlToPdf 注）。找不到时具名抛错，不退回旧实现。 */
function resolvePrintingPrimitive(): { renderHtmlToPdf: (html: string, outPath: string) => Promise<{ path: string; bytes: number }> } {
  const { createRequire } = require('node:module') as typeof import('node:module');
  const localRequire = createRequire(__filename);
  const candidates = [
    join(__dirname, 'upstream', 'desktop-helpers', 'printing.cjs'),
    resolve(__dirname, '..', '..', 'src', 'main', 'upstream', 'desktop-helpers', 'printing.cjs')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return localRequire(candidate);
  }
  throw new Error(`HTML→PDF 原语缺失（printing.cjs 不在已知路径：${candidates.join(' ; ')}）`);
}

// ── P11-W52（A1077 区域截图 / A0719 开发者面板 webview / A0933 下载另存）────────

/** 截图管理器窄类型面（manager.cjs 原件 API）。 */
interface ScreenCaptureManagerLike {
  captureRegionAndPin(): Promise<{ status: string }>;
  dispose(): void;
}

/**
 * P11-W52 A1077：定位并实例化desktop-helpers截图原件（manager.cjs 整文件复制留存，见
 * upstream/desktop-helpers/electron/SOURCE.md）。selector/preview 窗口与会话由原件自建，
 * token+sender 双校验/预算（8 图/36MP/512MB）/取消语义原件自带；selector 内部
 * 通道 tg:screenCapture:* 不进本宿主白名单（窗口自带 preload 直连）。
 * cjs 原件不进 tsc 编译面，按 resolvePrintingPrimitive 同款 createRequire 两级候选加载。
 */
function resolveScreenCaptureManager(): ScreenCaptureManagerLike {
  const { createRequire } = require('node:module') as typeof import('node:module');
  const localRequire = createRequire(__filename);
  const candidates = [
    join(__dirname, 'upstream', 'desktop-helpers', 'electron', 'screen-capture', 'manager.cjs'),
    resolve(__dirname, '..', '..', 'src', 'main', 'upstream', 'desktop-helpers', 'electron', 'screen-capture', 'manager.cjs')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const mod = localRequire(candidate) as { ScreenCaptureManager: new (deps: Record<string, unknown>) => ScreenCaptureManagerLike };
      return new mod.ScreenCaptureManager({
        BrowserWindow,
        desktopCapturer,
        ipcMain,
        screen,
        shell,
        systemPreferences,
        platform: process.platform,
        baseDir: dirname(candidate)
      });
    }
  }
  throw new Error(`截图原语缺失（manager.cjs 不在已知路径：${candidates.join(' ; ')}）`);
}

/**
 * P11-W52 A0719：webview 护栏（upstream-doc-tools 原分支同构，只取护栏不改全局 allow）：
 * attach 时剥 Node/preload 并锁 webPreferences；导航/弹窗经现 shared URL 核
 * （isAllowedDevPreviewUrl：本机/私网放行，公网/越界拒）；非 webview 窗口的
 * window-open 保持各窗现有 deny（不搬 upstream-doc-tools 的非 webview allow 分支）。
 */
function installWebviewGuards(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      const src = typeof params.src === 'string' ? params.src : '';
      if (!isAllowedDevPreviewUrl(src)) {
        event.preventDefault();
        return;
      }
      delete webPreferences.preload;
      delete (webPreferences as { preloadURL?: string }).preloadURL;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      webPreferences.webSecurity = true;
      webPreferences.allowRunningInsecureContent = false;
    });
    contents.on('will-navigate', (event, navigationUrl) => {
      if (contents.getType() !== 'webview') return;
      if (!isAllowedDevPreviewUrl(navigationUrl)) event.preventDefault();
    });
    // webview 内弹窗一律 deny（本宿主弹窗保持现 deny，无 allow 分支）。
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

/** 外链下载会话流共享面（模块级单实例；bootstrap 时装配）。 */
let externalDownloadFlow: ((url: string, referrer?: string) => Promise<void>) | null = null;
let sessionDownloadInstalled = false;
/** 退出清理句柄（bootstrap 装配后赋值）。 */
let terminalController: { disposeAll(): void } | null = null;
let screenCaptureController: ScreenCaptureManagerLike | null = null;

/**
 * P11-W52 A0933：外站链接先 GET 探响应头判型（workspace-sync download.js 原语义：
 * 会被下载的→客户端另存为直接写这次响应正文；能直接显示的→照旧交系统浏览器）。
 * netFetcher 每跳先过现出站闸（assertRuntimeOutbound）；取消即 cancel 同一请求。
 */
function handleExternalLink(window: BrowserWindow, url: string, referrer?: string): void {
  const flow = externalDownloadFlow;
  if (!flow) { void shell.openExternal(url); return; }
  void flow(url, referrer ?? (() => { try { return window.webContents.getURL(); } catch { return ''; } })()).catch((error) => {
    logs.append({ category: 'download', message: `external download probe failed: ${error instanceof Error ? error.message : String(error)}` });
    void shell.openExternal(url);
  });
}

/**
 * P11-W52 A0933：session will-download 另存为流（Electron 原生下载事件）：
 * filenameOf 判名 → 另存为对话框（用户未选即 cancel）→ 原生落盘；任务栏进度
 * setProgressBar 只用真实字节；完成登记 reveal ID；中断/取消清残件不冒成功。
 */
function installSessionDownloadFlow(): void {
  if (sessionDownloadInstalled) return;
  sessionDownloadInstalled = true;
  const ses = session.defaultSession;
  ses.on('will-download', (_event, item) => {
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
      const targetPath = choice.filePath;
      item.setSavePath(targetPath);
      const total = item.getTotalBytes();
      item.on('updated', (_u, state) => {
        const received = item.getReceivedBytes();
        const win = liveWindow();
        // 任务栏进度只用真实字节；total 未知时不伪造比率。
        if (win && !win.isDestroyed()) {
          win.setProgressBar(total > 0 ? received / total : 2);
        }
        if (state === 'interrupted') {
          logs.append({ category: 'download', message: `download interrupted: ${fileName}` });
        }
      });
      item.once('done', (_d, state) => {
        const win = liveWindow();
        if (win && !win.isDestroyed()) win.setProgressBar(-1);
        if (state === 'completed') {
          registerCompletedDownload(targetPath);
          if (Notification.isSupported() && process.platform === 'win32') {
            const notice = new Notification({ title: '下载完成', body: fileName });
            notice.on('click', () => {
              const downloadId = findCompletedDownloadIdByPath(targetPath);
              if (downloadId) {
                const found = completedDownloadPath(downloadId);
                if (found) void shell.showItemInFolder(found);
              }
            });
            notice.show();
          }
          logs.append({ category: 'download', message: `download completed: ${fileName} (${item.getReceivedBytes()} bytes)` });
        } else {
          // 中断/取消：清掉残件，绝不让半成品冒成功。
          try { unlinkSync(targetPath); } catch { /* 目标不存在即无残件 */ }
          logs.append({ category: 'download', message: `download ${state}: ${fileName}` });
        }
      });
    }).catch((error) => {
      item.cancel();
      logs.append({ category: 'download', message: `save dialog failed: ${error instanceof Error ? error.message : String(error)}` });
    });
  });

  // 外链探测→另存为全流程（handleExternalLink 的异步实现）。
  externalDownloadFlow = async (url, referrer) => {
    const saved = await probeAndSaveExternalDownload({
      net,
      session: ses,
      authorize: (target) => assertRuntimeOutbound(runtime, target),
      onPickPath: async (suggestedName) => {
        const win = liveWindow();
        const choice = win && !win.isDestroyed()
          ? await dialog.showSaveDialog(win, { title: '另存为', defaultPath: suggestedName })
          : await dialog.showSaveDialog({ title: '另存为', defaultPath: suggestedName });
        return choice.canceled || !choice.filePath ? null : choice.filePath;
      }
    }, url, referrer);
    // 探测=非下载（能直接显示的网页/PDF/图片）→ 保持现语义交系统浏览器。
    if (!saved) { void shell.openExternal(url); return; }
    if (Notification.isSupported() && process.platform === 'win32') {
      new Notification({ title: '下载完成', body: saved.fileName }).show();
    }
    logs.append({ category: 'download', message: `external download saved: ${saved.fileName} -> ${saved.path}` });
  };
}

/** reveal 反查完成（completedDownloadPath 供通知点击 showItemInFolder；主面在 ipc.ts）。 */

async function bootstrap(): Promise<void> {
  app.setName(APP_PRODUCT_NAME);
  applyPlatformMenu();
  logs.startDiagnosticJournal();
  try {
    const dumps = join(app.getPath('userData'), 'diagnostic-crash-dumps');
    mkdirSync(dumps, { recursive: true });
    app.setPath('crashDumps', dumps);
    crashReporter.start(LOCAL_CRASH_REPORT_OPTIONS);
    const prune = () => void pruneCrashDumps(dumps).catch(() =>
      logs.append({ category: 'diagnostics', message: 'crash-dump-prune-failed' }));
    prune();
    setInterval(prune, 6 * 60 * 60 * 1000).unref();
  } catch {
    logs.append({ category: 'diagnostics', message: 'local-crash-reporter-unavailable' });
  }
  if (process.platform === 'win32') {
    // P13-W33 A0578：打包 appId 为真源；旧运行值不一致时具名告警并迁移（不引workspace-sync ID）。
    const appUserModelId = resolveAumidAppId(APP_USER_MODEL_ID, PACKAGED_APP_ID, (message) =>
      logs.append({ category: 'aumid', message }));
    registerAumid(app, prepareNotificationIcon(), {
      appId: appUserModelId,
      log: (message) => logs.append({ category: 'aumid', message })
    });
  }

  // B0-R3: decrypt/migrate credential fields BEFORE any renderer IPC exists.
  settings.prepareSecrets();
  registerShellLog((message) => logs.append({ category: 'editor', message }));

  // Network hardening: no permission prompts this shell never needs.
  // P01-W61 (A1045): 'media' is granted only for audio (never video), only from
  // the trusted main window's top frame whose URL is the already-allowed
  // renderer origin (P07-W09 nav-guard containment). Any embedded page, iframe,
  // second window or video request stays denied. The permission check and
  // request handlers agree; stopping recording releases its tracks in the
  // renderer (Recording.dispose), so no main-process track tracking is added.
  const audioMediaAllowed = (
    webContents: WebContents | null,
    permission: string,
    details: { requestingUrl?: string; mediaTypes?: Array<'audio' | 'video'> }
  ): boolean => {
    if (permission !== 'media') return false;
    const mediaTypes = details.mediaTypes;
    if (mediaTypes && !(mediaTypes.includes('audio') && !mediaTypes.includes('video'))) return false;
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (!webContents || webContents.isDestroyed() || webContents !== mainWindow.webContents) return false;
    const requestingUrl = details.requestingUrl ?? '';
    if (!requestingUrl || requestingUrl !== mainWindow.webContents.getURL()) return false;
    const target = resolveRendererIndex();
    const root = target ? dirname(target) : '';
    return isAllowedNavigation(requestingUrl, root);
  };
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const allowed = audioMediaAllowed(webContents, permission, details);
    if (permission === 'media') {
      logs.append({
        category: 'permission',
        message: `microphone permission request ${allowed ? 'granted' : 'denied'} (audio-only, trusted main window top frame)`
      });
    }
    callback(allowed);
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, _requestingOrigin, details) =>
    audioMediaAllowed(webContents, permission, details)
  );
  gateSession(session.defaultSession);

  // P11-W52：webview 护栏（A0719）、will-download 另存为流与外链探测（A0933）
  // 在任何窗口创建前挂好；截图管理器与终端处理器装配后经 ctx 供 ipc.ts 注册。
  installWebviewGuards();
  installSessionDownloadFlow();
  let screenCapture: ScreenCaptureManagerLike | null = null;
  try {
    screenCapture = resolveScreenCaptureManager();
  } catch (error) {
    // 缺件具名告警不阻断启动；screenshot:request 通道按 not_available 拒绝。
    logs.append({ category: 'boot', message: `screen capture unavailable: ${error instanceof Error ? error.message : String(error)}` });
  }
  const terminal = registerTerminalIpc({
    isWindows: process.platform === 'win32',
    findOnPath: (command) => {
      const suffix = process.platform === 'win32' ? '.exe' : '';
      const pathValue = process.env.PATH ?? '';
      for (const dir of pathValue.split(process.platform === 'win32' ? ';' : ':')) {
        if (!dir) continue;
        const candidate = join(dir, command.endsWith(suffix) || suffix === '' ? command : command + suffix);
        try {
          accessSync(candidate);
          return candidate;
        } catch { /* 下一个候选目录 */ }
      }
      return null;
    },
    rememberLog: (line) => logs.append({ category: 'terminal', message: line }),
    createPty: (command, args, options) => require('node-pty').spawn(command, args, options) as import('./terminal.js').PtyProcess,
    sendToSender: (target, channel, payload) => target.send(channel, payload),
    homePath: homedir(),
    processEnv: process.env,
    appVersion: app.getVersion()
  });

  ctx = {
    settings,
    secrets,
    logs,
    runtime,
    maintenance,
    mcpConfiguration,
    flint: { root: app.isPackaged ? process.resourcesPath : resolve(appRoot, '..', 'packaging', 'assets-src'), node: privateNodeExecutable },
    anonymizerConfiguration,
    httpCache: session.defaultSession,
    noticesPath: app.isPackaged ? join(process.resourcesPath, 'document', 'THIRD-PARTY-NOTICES.md') : join(appRoot, '..', 'packaging', 'THIRD-PARTY-NOTICES.md'),
    files,
    updater,
    templates,
    history,
    debugTraces,
    diagnostics,
    getMainWindow: () => liveWindow(),
    getFallbackWindow: () => fallbackWindow,
    closeFallbackWindow,
    quitApplication,
    // P13-W33 A0611：多窗口壳接线（window:new / window:setCloseAction / 发送方核验）。
    isShellWindow: (window) => windows.get(window.id) === window,
    createWindow: ({ from, caseId, threadId }) => createMainWindow({
      ...(from ? { fromWindow: from } : {}),
      ...(caseId ? { caseId } : {}),
      ...(threadId ? { threadId } : {})
    }),
    setWindowCloseAction: (window, action) => { windowCloseActions.set(window, action); },
    // P11-W51 A0682：renderer 未保存编辑状态上报落点（window:close-dirty 消费）。
    setWindowDirty: (window, dirty) => {
      if (!window.isDestroyed()) windowDirtyStates.set(window, dirty === true);
    },
    // P11-W52：区域截图（A1077，manager.cjs 原件）与内嵌终端处理器（A1036）。
    screenCapture: screenCapture
      ? { captureRegionAndPin: () => screenCapture!.captureRegionAndPin() }
      : undefined,
    terminal,
    broadcast
  };
  terminalController = terminal;
  screenCaptureController = screenCapture;
  const quickRenderer = join(__dirname, '..', 'renderer', 'index.html');
  const quickPreload = join(__dirname, '..', 'preload', 'quick-entry.js');
  const quickEntry = existsSync(quickRenderer) && existsSync(quickPreload)
    ? createQuickEntry({ renderer: quickRenderer, preload: quickPreload, getMainWindow: () => mainWindow })
    : undefined;
  if (quickEntry) {
    quickEntryController = quickEntry;
    const refresh = () => quickEntry.configure(resolveKeyboardShortcutBindings(settings.get().keyboardShortcuts)['quick-entry']);
    ctx.quickEntry = { acknowledge: quickEntry.acknowledge, refresh };
    const result = refresh();
    if (!result.ok) logs.append({ category: 'boot', message: result.reason });
  }
  const { restored, stubbed } = registerIpc(ctx);
  logs.append({
    category: 'boot',
    message: `IPC bound: restored=${restored.length} stubbed=${stubbed.length}`
  });

  // B0-R4 (ISSUES-07): the window frame appears NOW (deferred renderer load) —
  // the user sees the app instantly.
  mainWindow = createMainWindow({ deferLoad: true });
  logs.append({ category: 'boot', message: 'window created' });

  // #165 S1 窗体可用与运行时连接解耦：renderer 立即加载，不等 runtime 健康。
  // 旧 CD-4 顾虑（renderer 首探失败闩死「请先连接运行时」）已被 renderer 侧
  // 重试探针治理：boot()/probeRuntime 失败后每 2s 重试（chat-store-navigation-
  // actions scheduleStartupRuntimeProbe），就绪即翻 ready——offline 期间展示
  // 具名等待态，不闩死、不白屏。三态分别报（本文件日志面）：
  //   - 运行时就绪：runtime ready 行（runtime-client generation 日志）
  //   - 插件目录就绪：runtime 侧挂载完成行（含耗时，serve-entry 写）经 onLog 落账
  //   - 模型配置可用：renderer boot 的 isJusciteModelAuthConfigured 引导（控件降级）
  const win = mainWindow;
  if (win && !win.isDestroyed()) {
    void win.loadFile(resolveRendererIndex());
    logs.append({ category: 'boot', message: `renderer load started (decoupled from runtime readiness; elapsed=${Date.now() - moduleLoadedAt}ms)` });
  }

  if (settings.runtime().autoStart) {
    logs.append({ category: 'boot', message: 'joining runtime boot (started pre-ready, non-blocking)...' });
    void runtimeBoot.then(() => {
      logs.append({ category: 'boot', message: `runtime boot joined; status=${JSON.stringify(runtime.status())}` });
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
        // #122 步7（验收⑥）模板归一：既有模板一次性导入 docs 库。一次性语义=
        // 完成标记文件（template-import-122.json）；标记缺失时执行（含一次 4s
        // 宽限重试——docs 插件挂载与 runtime ready 存在装配竞态）；算法按名对账
        // 幂等（中断后重跑不产生重复）。导入完成前渲染端读面=docs 现有内容
        // （部分导入可见，下次启动补齐）——诚实形态，不冒充完整。
        const importMarker = join(userData, 'template-import-122.json');
        const runImport = (attempt: number): void => {
          void importTemplatesOnce(runtime, templates, (message) => {
            logs.append({ category: 'templates', message });
          }).then((report) => {
            if (!report.ran) {
              if (attempt === 0) setTimeout(() => runImport(1), 4_000);
              else logs.append({ category: 'templates', message: '模板导入未执行（docs 库不可达；下次启动重试）' });
              return;
            }
            if (!existsSync(importMarker)) {
              writeFileSync(
                importMarker,
                JSON.stringify({
                  done: true,
                  at: new Date().toISOString(),
                  created: report.created.length,
                  skipped: report.skipped.length,
                  failed: report.failed.length
                }, null, 2),
                { encoding: 'utf8', mode: 0o600 }
              );
              logs.append({ category: 'templates', message: '模板一次性导入完成（标记落盘 template-import-122.json）' });
            }
          });
        };
        if (!existsSync(importMarker)) runImport(0);
      }
    });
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

const childProcessGonePolicy = new ChildProcessGoneReportPolicy();
app.on('child-process-gone', (_event, details) => {
  if (childProcessGonePolicy.shouldReport(details, isQuitting)) {
    logs.append({ category: 'window', message: 'child-process-gone',
      detail: { reason: details.reason, type: details.type, exitCode: details.exitCode } });
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const target = liveWindow();
    if (!target) {
      mainWindow = createMainWindow();
      return;
    }
    if (target.isMinimized()) target.restore?.();
    target.show();
    target.focus();
  });

  let quitReady = false, quitPending = false;
  app.on('before-quit', event => {
    if (quitReady) return;
    event.preventDefault();
    if (quitPending) return;
    quitPending = true; isQuitting = true;
    logs.append({ category: 'boot', message: 'quit requested: waiting for native maintenance' });
    void (async () => {
      let closed = false;
      try { await maintenance.close(); closed = true; }
      catch (error) { logs.append({ category: 'backup', message: error instanceof Error ? error.message : 'backup_operation_failed' }); }
      logs.append({ category: 'boot', message: 'quit: native maintenance closed; joining runtime boot' });
      await runtimeBoot;
      if (closed) {
        try { logs.append({ category: 'backup', message: await maintenance.runExitBackup() }); }
        catch { logs.append({ category: 'backup', message: 'backup_exit_failed' }); }
      }
      logs.append({ category: 'boot', message: 'quit: runtime boot joined; stopping runtime' });
      await runtime.stop();
      logs.append({ category: 'boot', message: 'quit: runtime stopped; closing application' });
      try { await logs.closeActiveSession(); }
      catch { logs.append({ category: 'diagnostics', message: 'journal-clean-exit-failed' }); }
      quitReady = true; app.quit();
    })().catch(error => {
      quitPending = false; isQuitting = false;
      logs.append({ category: 'runtime', message: error instanceof Error ? error.message : 'runtime_stop_failed' });
      dialog.showErrorBox('暂未退出', '本机服务尚未安全结束，请稍后重试退出。');
    });
  });

  app.on('will-quit', () => {
    quickEntryController?.dispose();
    // P13-W175（K0043）：退出钩子走施工单点名的 clearTrayStatus（清闪烁 timer
    // 与状态机 Tray 引用；本体 destroy 仍在此处，两步合起来 tray 与 timer 全清）。
    clearTrayStatus();
    tray?.destroy();
    tray = null;
    files.disposeAll();
  });

  app.on('window-all-closed', () => {
    // P13-W33 A0611：保持原 runInBackground 语义（仅 minimize_to_tray 留在托盘不退出）。
    if (settings.get().closeBehavior === 'minimize_to_tray' && process.platform !== 'darwin') return;
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    const target = liveWindow();
    if (!target) mainWindow = createMainWindow();
    else target.show();
  });

  void app.whenReady().then(bootstrap);
}

/**
 * P13-W33 A0581：平台菜单策略——非 darwin 移除应用菜单栏（入口在页面内，避免
 * Alt 冒出无用主菜单）；darwin 保留 appMenu/editMenu/windowMenu 角色菜单
 * （Cmd+C/V/A/Q 等标准快捷键依赖全局菜单）。
 */
function applyPlatformMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' }
  ]));
}

/**
 * P13-W33 K0165：darwin 右键菜单——编辑框（isEditable）给复制/粘贴/全选角色项，
 * 非编辑选区给复制/全选两项；链接仅当 web/mail（http/https/mailto）时提供
 * 「打开链接」经系统浏览器，file:/自定义 scheme 无 OpenExternal 动作。
 */
function isAllowedContextMenuLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function attachContextMenu(window: BrowserWindow): void {
  if (process.platform !== 'darwin') return;
  window.webContents.on('context-menu', (_event, props) => {
    const template: MenuItemConstructorOptions[] = [];
    const hasSelection = typeof props.selectionText === 'string' && props.selectionText.length > 0;
    if (props.isEditable) {
      template.push({ role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    } else if (hasSelection) {
      template.push({ role: 'copy' }, { role: 'selectAll' });
    }
    const linkUrl = typeof props.linkURL === 'string' ? props.linkURL : '';
    if (linkUrl && isAllowedContextMenuLink(linkUrl)) {
      template.push({ label: '打开链接', click: () => { void shell.openExternal(linkUrl); } });
    }
    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup({ window });
  });
}

export { dialog };
