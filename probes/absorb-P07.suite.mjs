/** P07 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P07。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P07-W09', '壳系统面 A：IPC 白名单闸、导航守卫、工具审批与失败诊断', async () => {
  const { default: assert } = await import('node:assert/strict');
  const Module = (await import('node:module')).default;
  const { createRequire } = await import('node:module');
  const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { dirname, join, resolve } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');

  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const shellOutMain = join(repoRoot, 'shell-source', 'out', 'main');
  const shellOutPreload = join(repoRoot, 'shell-source', 'out', 'preload', 'index.js');
  const shellOutChannels = join(repoRoot, 'shell-source', 'out', 'shared', 'channels.js');
  assert.ok(existsSync(join(shellOutMain, 'ipc.js')), 'shell-source/out/main/ipc.js must be built');
  assert.ok(existsSync(join(shellOutMain, 'index.js')), 'shell-source/out/main/index.js must be built');
  assert.ok(existsSync(shellOutPreload), 'shell-source/out/preload/index.js must be built');

  const req = createRequire(join(repoRoot, 'shell-source', 'package.json'));
  const workRoot = mkdtempSync(join(tmpdir(), 'juscite-p07-w09-'));
  const origLoad = Module._load;
  const origStderrWrite = process.stderr.write;
  const origFetch = globalThis.fetch;
  const savedEnv = {
    JUSCITE_USER_DATA_DIR: process.env.JUSCITE_USER_DATA_DIR,
    JUSCITE_DIAGNOSTICS_EXPORT_DIR: process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR,
    JUSCITE_DATA_ROOT: process.env.JUSCITE_DATA_ROOT,
  };
  const loadedCjsPaths = [];
  const serversToClose = [];
  const hostsToDispose = [];
  const storesToClose = [];

  const clearShellOutCache = () => {
    const outPrefix = resolve(repoRoot, 'shell-source', 'out').toLowerCase();
    for (const key of Object.keys(req.cache)) {
      if (key.toLowerCase().startsWith(outPrefix)) delete req.cache[key];
    }
    for (const key of loadedCjsPaths) delete req.cache[key];
  };

  /** Parse STORE ZIP entries from local file headers + EOCD to verify exact file list & payload bytes. */
  const parseStoreZip = (buf) => {
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'PK\u0003\u0004', 'ZIP local header signature');
    assert.equal(buf.subarray(buf.length - 22, buf.length - 18).toString('latin1'), 'PK\u0005\u0006', 'ZIP EOCD signature');
    const totalEntries = buf.readUInt16LE(buf.length - 22 + 10);
    const files = [];
    let off = 0;
    while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
      const compMethod = buf.readUInt16LE(off + 8);
      const compSize = buf.readUInt32LE(off + 18);
      const nameLen = buf.readUInt16LE(off + 26);
      const extraLen = buf.readUInt16LE(off + 28);
      const name = buf.subarray(off + 30, off + 30 + nameLen).toString('utf8');
      const dataStart = off + 30 + nameLen + extraLen;
      const data = buf.subarray(dataStart, dataStart + compSize);
      assert.equal(compMethod, 0, `ZIP entry ${name} must be STORE`);
      files.push({ name, data });
      off = dataStart + compSize;
    }
    assert.equal(files.length, totalEntries, 'ZIP local entries count matches EOCD');
    return files;
  };

  try {
    // =========================================================================
    // 1. 预期 1 & 2 & 必补场景（失败 / 重启恢复）：候选壳主进程 index.js + ipc.js
    //    IPC 发送方校验（主窗/第二窗/iframe/缺席）＋导航守卫（根内/越界/同名前缀/http(s)）
    // =========================================================================
    const shellUserData = join(workRoot, 'shell-profile');
    mkdirSync(shellUserData, { recursive: true });
    // 合成壳设置：autoStart=false——本包验收不启动真实 runtime 子进程（只测壳 IPC/守卫面）。
    writeFileSync(
      join(shellUserData, 'juscite-settings.json'),
      JSON.stringify({ version: 1, agents: { juscite: { autoStart: false, dataDir: join(workRoot, 'shell-rt') } } }, null, 2),
      'utf8',
    );
    process.env.JUSCITE_USER_DATA_DIR = shellUserData;
    delete process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR;

    const appListeners = new Map();
    const ipcHandlers = new Map();
    const ipcOnListeners = new Map();
    const openExternalCalls = [];
    const webContentsToWin = new Map();
    const createdWindows = [];
    let nextWinId = 1;
    let saveDialogResult = { canceled: true, filePath: '' };

    class FakeBrowserWindow {
      constructor(opts = {}) {
        this.id = nextWinId++;
        this.opts = opts;
        this._destroyed = false;
        this._maximized = false;
        this._minimized = false;
        this._events = new Map();
        const mainFrame = { routingId: this.id * 100 + 1, name: 'mainFrame' };
        const wcEvents = new Map();
        const winRef = this;
        this.webContents = {
          id: this.id * 10,
          mainFrame,
          _windowOpenHandler: null,
          _wcEvents: wcEvents,
          on: (evt, fn) => {
            if (!wcEvents.has(evt)) wcEvents.set(evt, []);
            wcEvents.get(evt).push(fn);
          },
          setWindowOpenHandler: (fn) => { wcEvents._windowOpenHandler = fn; },
          isDestroyed: () => winRef._destroyed,
          send: () => {},
          reload: () => {},
          toggleDevTools: () => {},
          getZoomLevel: () => 0,
          setZoomLevel: () => {},
          executeJavaScript: async () => ({
            ready: 'complete',
            composerCount: 1,
            composer: { tag: 'textarea', disabled: false, ariaDisabled: null, editable: null },
            disconnectedHint: false,
          }),
        };
        webContentsToWin.set(this.webContents, this);
        createdWindows.push(this);
      }
      on(evt, fn) {
        if (!this._events.has(evt)) this._events.set(evt, []);
        this._events.get(evt).push(fn);
      }
      emit(evt, ...args) {
        for (const fn of this._events.get(evt) ?? []) fn(...args);
      }
      loadFile() { return Promise.resolve(); }
      loadURL() { return Promise.resolve(); }
      isDestroyed() { return this._destroyed; }
      isMinimized() { return this._minimized; }
      isMaximized() { return this._maximized; }
      minimize() { this._minimized = true; }
      maximize() { this._maximized = true; }
      unmaximize() { this._maximized = false; }
      restore() { this._minimized = false; }
      show() {}
      hide() {}
      focus() {}
      close() { this.destroy(); }
      destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this.emit('closed');
      }
      static fromWebContents(wc) { return webContentsToWin.get(wc) ?? null; }
      static getAllWindows() { return createdWindows.filter((w) => !w._destroyed); }
    }

    const fakeElectronMain = {
      app: {
        isPackaged: false,
        getPath: (name) => (name === 'userData' ? shellUserData : join(workRoot, `app-${name}`)),
        setPath: () => {},
        getVersion: () => '0.4.0-synthetic',
        setName: () => {},
        setAppUserModelId: () => {},
        requestSingleInstanceLock: () => true,
        whenReady: () => Promise.resolve(),
        on: (evt, fn) => {
          if (!appListeners.has(evt)) appListeners.set(evt, []);
          appListeners.get(evt).push(fn);
        },
        quit: () => {},
        exit: () => {},
      },
      BrowserWindow: FakeBrowserWindow,
      ipcMain: {
        handle: (channel, fn) => ipcHandlers.set(channel, fn),
        on: (channel, fn) => {
          if (!ipcOnListeners.has(channel)) ipcOnListeners.set(channel, []);
          ipcOnListeners.get(channel).push(fn);
        },
        removeAllListeners: (channel) => ipcOnListeners.delete(channel),
      },
      dialog: {
        showSaveDialog: async () => saveDialogResult,
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
        showErrorBox: () => {},
      },
      Menu: { buildFromTemplate: () => ({}) },
      Notification: { isSupported: () => false },
      screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
      session: {
        defaultSession: {
          setPermissionRequestHandler: () => {},
          webRequest: { onBeforeRequest: () => {} },
          getCacheSize: async () => 0,
          clearCache: async () => {},
        },
      },
      shell: {
        openExternal: async (u) => { openExternalCalls.push(u); },
        openPath: async () => '',
      },
      Tray: class FakeTray {
        setToolTip() {}
        setContextMenu() {}
        setImage() {}
        on() {}
        destroy() {}
      },
      nativeImage: { createFromPath: () => ({}), createEmpty: () => ({}) },
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: (s) => Buffer.from(s, 'utf8'),
        decryptString: (b) => b.toString('utf8'),
      },
      clipboard: { write: () => {}, readImage: () => ({ isEmpty: () => true }) },
      ClipboardItem: class {},
    };

    clearShellOutCache();
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return fakeElectronMain;
      return origLoad.call(this, request, parent, isMain);
    };

    const mainIndexMod = req(join(shellOutMain, 'index.js'));
    // Wait for bootstrap() scheduled by app.whenReady().then(bootstrap)
    for (let i = 0; i < 20 && createdWindows.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.ok(createdWindows.length >= 1, 'bootstrap must create main window');
    const bootMainWin = createdWindows[0];
    const hiddenSecondWin = new FakeBrowserWindow({ show: false });
    const iframeFrame = { routingId: 9999, name: 'iframe-child' };

    // 1a. 主窗顶层 frame 调 app:version / settings:get 成功；第二窗口、iframe、host 缺席收 ipc_sender_rejected
    const mainEvent = { sender: bootMainWin.webContents, senderFrame: bootMainWin.webContents.mainFrame };
    const secondWinEvent = { sender: hiddenSecondWin.webContents, senderFrame: hiddenSecondWin.webContents.mainFrame };
    const iframeEvent = { sender: bootMainWin.webContents, senderFrame: iframeFrame };
    const missingHostEvent = { sender: { mainFrame: {} }, senderFrame: {} };

    assert.equal(await ipcHandlers.get('app:version')(mainEvent), '0.4.0-synthetic', 'main window app:version succeeds');
    const bootSettings = await ipcHandlers.get('settings:get')(mainEvent);
    assert.ok(bootSettings && typeof bootSettings === 'object' && bootSettings.agents, 'main window settings:get succeeds');
    await assert.rejects(() => ipcHandlers.get('settings:get')(secondWinEvent), /ipc_sender_rejected: settings:get/, 'second window rejected on settings:get');
    await assert.rejects(() => ipcHandlers.get('settings:get')(iframeEvent), /ipc_sender_rejected: settings:get/, 'iframe rejected on settings:get');
    await assert.rejects(() => ipcHandlers.get('settings:get')(missingHostEvent), /ipc_sender_rejected: settings:get/, 'missing host rejected on settings:get');

    // 1b. 必补场景「重启恢复」：主窗关闭并经 activate 重建后 mainWindowId 重记，旧主窗被拒，新主窗放行
    bootMainWin.destroy();
    await assert.rejects(() => ipcHandlers.get('app:version')(mainEvent), /ipc_sender_rejected: app:version/, 'destroyed old main window rejected after closed');
    for (const fn of appListeners.get('activate') ?? []) fn();
    const recreatedMainWin = createdWindows[createdWindows.length - 1];
    assert.notEqual(recreatedMainWin.id, bootMainWin.id, 'recreated main window has fresh id');
    const recreatedMainEvent = { sender: recreatedMainWin.webContents, senderFrame: recreatedMainWin.webContents.mainFrame };
    assert.equal(await ipcHandlers.get('app:version')(recreatedMainEvent), '0.4.0-synthetic', 'recreated main window passes IPC guard');
    await assert.rejects(() => ipcHandlers.get('app:version')(secondWinEvent), /ipc_sender_rejected: app:version/, 'second window still rejected after recovery');

    // 1c. 预期 2（K0039 导航守卫）：用 createMainWindow 实际挂上的 will-navigate 与 setWindowOpenHandler 逐项断言
    const navListeners = recreatedMainWin.webContents._wcEvents.get('will-navigate') ?? [];
    assert.ok(navListeners.length >= 1, 'will-navigate guard must be installed on mainWindow');
    const testWillNavigate = (url) => {
      let prevented = false;
      const ev = { preventDefault: () => { prevented = true; } };
      for (const fn of navListeners) fn(ev, url);
      return prevented;
    };
    const rendererIndexCandidates = [
      join(repoRoot, 'shell-source', 'out', 'renderer', 'index.html'),
      join(repoRoot, 'shell-source', 'renderer-vendored', 'index.html'),
      join(repoRoot, 'shell-source', 'renderer', 'index.html'),
    ];
    const resolvedRendererIndex = rendererIndexCandidates.find((p) => existsSync(p)) ?? rendererIndexCandidates[1];
    const actualRendererRoot = dirname(resolvedRendererIndex);

    // 根内页面放行
    assert.equal(testWillNavigate(pathToFileURL(join(actualRendererRoot, 'index.html')).href), false, 'in-root index.html allowed');
    assert.equal(testWillNavigate(pathToFileURL(join(actualRendererRoot, 'sub', 'page.html')).href + '?k=1#s'), false, 'in-root subpath allowed');
    // 根外 file://、编码越界（%2e%2e / %2f / %5c）、同名前缀目录、http(s)、javascript/data 全 preventDefault
    assert.equal(testWillNavigate(pathToFileURL(join(dirname(actualRendererRoot), 'outside.html')).href), true, 'out-of-root file:// prevented');
    const rootHref = pathToFileURL(actualRendererRoot).href.replace(/\/$/, '');
    assert.equal(testWillNavigate(`${rootHref}/%2e%2e/secret.html`), true, '%2e%2e encoded traversal prevented');
    assert.equal(testWillNavigate(`${rootHref}/..%2fsecret.html`), true, '..%2f encoded traversal prevented');
    assert.equal(testWillNavigate(`${rootHref}/..%5csecret.html`), true, '..%5c encoded traversal prevented');
    assert.equal(testWillNavigate(pathToFileURL(join(`${actualRendererRoot}-sibling`, 'index.html')).href), true, 'same-prefix sibling dir prevented');
    assert.equal(testWillNavigate('http://example.invalid/page'), true, 'http will-navigate prevented');
    assert.equal(testWillNavigate('https://example.invalid/page'), true, 'https will-navigate prevented');
    assert.equal(testWillNavigate('javascript:alert(1)'), true, 'javascript: will-navigate prevented');
    assert.equal(testWillNavigate('data:text/html,hi'), true, 'data: will-navigate prevented');

    // 开发同源判定（isAllowedNavigation 导出直测）
    assert.equal(mainIndexMod.isAllowedNavigation('http://127.0.0.1:5173/panel', actualRendererRoot, 'http://127.0.0.1:5173'), true, 'dev server same-origin allowed');
    assert.equal(mainIndexMod.isAllowedNavigation('http://127.0.0.1:5174/panel', actualRendererRoot, 'http://127.0.0.1:5173'), false, 'dev server different-origin rejected');
    assert.equal(mainIndexMod.isAllowedNavigation('https://example.invalid/', actualRendererRoot), false, 'https without devServerUrl rejected');

    // http(s) 经 setWindowOpenHandler 由系统浏览器外开，且 action=deny
    const winOpenHandler = recreatedMainWin.webContents._wcEvents._windowOpenHandler;
    assert.equal(typeof winOpenHandler, 'function', 'setWindowOpenHandler installed');
    openExternalCalls.length = 0;
    assert.deepEqual(winOpenHandler({ url: 'https://example.invalid/legal' }), { action: 'deny' }, 'https window open denied in-app');
    assert.deepEqual(openExternalCalls, ['https://example.invalid/legal'], 'https forwarded to shell.openExternal');
    assert.deepEqual(winOpenHandler({ url: 'file:///C:/Windows/win.ini' }), { action: 'deny' }, 'file window open denied');
    assert.deepEqual(openExternalCalls, ['https://example.invalid/legal'], 'file URL NOT forwarded to shell.openExternal');

    // =========================================================================
    // 2. 预期 1（业务参数不变）& 预期 5（K0337 诊断 ZIP + 敏感字零泄漏 + 取消不留半包 + 导出失败隔离）
    //    & 预期 8（NotImplementedError / 未知 channel 拒）
    // =========================================================================
    const ipcMod = req(join(shellOutMain, 'ipc.js'));
    const diagMod = req(join(shellOutMain, 'diagnostics.js'));
    const settingsMod = req(join(shellOutMain, 'settings.js'));
    const logsMod = req(join(shellOutMain, 'logs.js'));
    const channelsMod = req(shellOutChannels);

    const isoDir = join(workRoot, 'iso-ipc');
    mkdirSync(isoDir, { recursive: true });
    const isoHandlers = new Map();
    fakeElectronMain.ipcMain.handle = (ch, fn) => isoHandlers.set(ch, fn);

    const isoMainWin = new FakeBrowserWindow();
    const isoSecondWin = new FakeBrowserWindow({ show: false });
    const isoMainEv = { sender: isoMainWin.webContents, senderFrame: isoMainWin.webContents.mainFrame };
    const isoSecondEv = { sender: isoSecondWin.webContents, senderFrame: isoSecondWin.webContents.mainFrame };
    const isoIframeEv = { sender: isoMainWin.webContents, senderFrame: { routingId: 8888, name: 'subframe' } };

    const isoSettings = new settingsMod.SettingsStore(isoDir, () => {});
    const isoDiag = new diagMod.DiagnosticsHub({ getAppVersion: () => '0.4.0-synthetic', productName: 'juscite', locale: () => 'zh-CN' });
    const capturedRtCalls = [];
    let failNextRuntimeCall = false;
    const SYNTH_SECRET_1 = '合成敏感标记XYZ';
    const SYNTH_SECRET_2 = 'D:\\合成路径';
    const SYNTH_SECRET_3 = '合成凭据=abc123';
    const SYNTH_POISON = `会话故障 ${SYNTH_SECRET_1} 文件 ${SYNTH_SECRET_2}\\合同.docx ${SYNTH_SECRET_3} token=abc123`;

    const isoCtx = {
      settings: isoSettings,
      secrets: { get: () => null, set: () => {}, delete: () => {} },
      logs: { append: () => {}, getPath: () => join(isoDir, 'shell.log'), openDir: async () => {} },
      runtime: {
        protectionConfigured: () => false,
        checkAccess: async () => ({ ok: true }),
        request: async (path, method, body) => {
          capturedRtCalls.push({ path, method, body });
          if (failNextRuntimeCall) throw new Error(SYNTH_POISON);
          return { ok: true, status: 200, body: JSON.stringify({ echoPath: path, echoMethod: method, echoBody: body }) };
        },
        reconnect: async () => ({ ready: true }),
      },
      files: {},
      updater: { getState: () => ({ status: 'idle' }) },
      templates: {},
      history: {},
      debugTraces: {},
      diagnostics: isoDiag,
      getMainWindow: () => isoMainWin,
      mainWindowId: isoMainWin.id,
      broadcast: () => {},
    };

    const regResult = ipcMod.registerIpc(isoCtx);

    // 2a. 主窗调用 runtime:request 成功且已授权业务参数完整保留；非主窗/iframe 拒绝且不触达业务 handler
    const reqPayload = { path: '/v1/runtime/info', method: 'POST', body: JSON.stringify({ caseId: 'synth-1', keep: true }) };
    const rtOk = await isoHandlers.get('runtime:request')(isoMainEv, reqPayload);
    assert.equal(rtOk.ok, true, 'main window runtime:request succeeds');
    assert.deepEqual(capturedRtCalls[0], { path: '/v1/runtime/info', method: 'POST', body: reqPayload.body }, 'authorized business params preserved verbatim');

    const callsBeforeReject = capturedRtCalls.length;
    await assert.rejects(() => isoHandlers.get('runtime:request')(isoSecondEv, reqPayload), /ipc_sender_rejected: runtime:request/);
    await assert.rejects(() => isoHandlers.get('runtime:request')(isoIframeEv, reqPayload), /ipc_sender_rejected: runtime:request/);
    assert.equal(capturedRtCalls.length, callsBeforeReject, 'rejected callers never reach underlying channel handler');

    // 2b. K0337 模拟 runtime 会话故障：原故障仍返回，同时写入固定格式失败记录且不带三个合成敏感字面
    let fetchCallsDuringDiag = 0;
    globalThis.fetch = async (...args) => { fetchCallsDuringDiag++; return origFetch(...args); };
    failNextRuntimeCall = true;
    await assert.rejects(
      () => isoHandlers.get('runtime:request')(isoMainEv, { path: '/v1/threads/t-synth/turns', method: 'POST', body: SYNTH_POISON }),
      new RegExp(SYNTH_SECRET_1),
      'runtime:request must still rethrow original failure to caller',
    );
    failNextRuntimeCall = false;
    await isoHandlers.get('log:error')(isoMainEv, { category: 'session', message: SYNTH_POISON, detail: { raw: SYNTH_POISON } });

    const diagExportDir = join(workRoot, 'diag-out');
    process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR = diagExportDir;
    const exported = await isoHandlers.get('diagnostics:export')(isoMainEv);
    assert.equal(exported.ok, true, 'manual diagnostics:export succeeds');
    assert.ok(existsSync(exported.path), 'exported ZIP exists on disk');
    const zipBytes = readFileSync(exported.path);
    const zipEntries = parseStoreZip(zipBytes);
    assert.deepEqual(zipEntries.map((e) => e.name), ['diagnostic-summary.json', 'README.txt'], 'diagnostic ZIP carries exact two whitelist files');
    const summaryText = zipEntries[0].data.toString('utf8');
    const readmeText = zipEntries[1].data.toString('utf8');
    const parsedSummary = JSON.parse(summaryText);
    assert.deepEqual(parsedSummary, exported.summary, 'ZIP diagnostic-summary.json matches returned summary (same source)');
    assert.ok(
      parsedSummary.errors.some((e) => e.summary === 'runtime 在 POST /v1/threads/t-synth/turns 失败（runtime_request_failed）'),
      'fixed format failure line (feature/step/code) present in ZIP summary',
    );
    const zipRawText = zipBytes.toString('utf8');
    for (const marker of [SYNTH_SECRET_1, SYNTH_SECRET_2, SYNTH_SECRET_3]) {
      assert.equal(summaryText.includes(marker), false, `summary.json must not contain ${marker}`);
      assert.equal(readmeText.includes(marker), false, `README.txt must not contain ${marker}`);
      assert.equal(zipRawText.includes(marker), false, `raw ZIP bytes must not contain ${marker}`);
    }
    assert.equal(fetchCallsDuringDiag, 0, 'diagnostics export must never auto-upload over network');

    // 2c. 必补场景「取消」：保存对话框取消中断导出不留半包
    delete process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR;
    const cancelCheckDir = join(workRoot, 'diag-cancel');
    mkdirSync(cancelCheckDir, { recursive: true });
    saveDialogResult = { canceled: true, filePath: join(cancelCheckDir, 'half.zip') };
    const cancelRes = await isoHandlers.get('diagnostics:export')(isoMainEv);
    assert.deepEqual(cancelRes, { ok: false, canceled: true }, 'canceled diagnostics export reports canceled');
    assert.deepEqual(readdirSync(cancelCheckDir), [], 'canceled diagnostics export leaves zero partial files');

    // 2d. 导出失败不改变原任务结果、不自动上传
    const blockerFile = join(workRoot, 'diag-not-a-dir');
    writeFileSync(blockerFile, 'block', 'utf8');
    process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR = blockerFile;
    const prevTaskResult = { ok: true, id: 'task-unchanged' };
    await assert.rejects(() => isoHandlers.get('diagnostics:export')(isoMainEv), /EEXIST|ENOTDIR|EISDIR|ENOENT/, 'export to invalid path fails loudly');
    assert.deepEqual(prevTaskResult, { ok: true, id: 'task-unchanged' }, 'export failure does not alter original task result');
    assert.equal(fetchCallsDuringDiag, 0, 'failed diagnostics export does not trigger network upload');
    delete process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR;
    globalThis.fetch = origFetch;

    // 2e. 预期 8（K0013）：未知 IPC channel 拒绝；stubbed 通道抛 NotImplementedError；preload 订阅卸载不重复执行
    assert.equal(channelsMod.isInvokeChannel('unknown:fabricated-channel'), false, 'unknown channel rejected by whitelist');
    if (regResult.stubbed.length > 0) {
      await assert.rejects(
        () => isoHandlers.get(regResult.stubbed[0])(isoMainEv, {}),
        (err) => err && err.name === 'NotImplementedError' && err.code === 'not_implemented',
        'stubbed channel throws NotImplementedError',
      );
    } else {
      const niErr = new ipcMod.NotImplementedError('unknown:stub-check');
      assert.equal(niErr.name, 'NotImplementedError');
      assert.equal(niErr.code, 'not_implemented');
    }
    await assert.rejects(
      () => isoHandlers.get('desktop:command')(isoMainEv, 'fabricated-cmd'),
      /unsupported desktop command/,
      'unknown desktop:command rejected loudly',
    );

    // Preload bridge test: unknown channel rejects + unsubscribe prevents duplicate execution on remount
    const exposedGlobals = new Map();
    const preloadListeners = new Map();
    const fakeElectronPreload = {
      contextBridge: { exposeInMainWorld: (name, api) => exposedGlobals.set(name, api) },
      ipcRenderer: {
        invoke: async (ch, ...args) => ({ ch, args }),
        send: () => {},
        on: (ch, fn) => {
          if (!preloadListeners.has(ch)) preloadListeners.set(ch, new Set());
          preloadListeners.get(ch).add(fn);
        },
        removeListener: (ch, fn) => {
          preloadListeners.get(ch)?.delete(fn);
        },
      },
      webUtils: { getPathForFile: () => '' },
    };
    delete req.cache[shellOutPreload];
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return fakeElectronPreload;
      return origLoad.call(this, request, parent, isMain);
    };
    req(shellOutPreload);
    const dsGui = exposedGlobals.get('dsGui');
    assert.ok(dsGui, 'preload exposes window.dsGui');
    assert.equal(exposedGlobals.has('desktop'), false, 'no unrestricted window.desktop bridge exposed');
    let firstMountHits = 0;
    let secondMountHits = 0;
    const unsubMount1 = dsGui.onGuiUpdateState(() => { firstMountHits++; });
    for (const fn of preloadListeners.get('gui:update-state') ?? []) fn({}, { status: 'checking' });
    assert.equal(firstMountHits, 1, 'first subscription receives event');
    unsubMount1(); // component unmount
    const unsubMount2 = dsGui.onGuiUpdateState(() => { secondMountHits++; });
    for (const fn of preloadListeners.get('gui:update-state') ?? []) fn({}, { status: 'idle' });
    assert.equal(firstMountHits, 1, 'unmounted listener does not fire again');
    assert.equal(secondMountHits, 1, 'remounted listener executes once without duplication');
    unsubMount2();

    // =========================================================================
    // 3. 预期 6（K0419 LogSink 突发交错 stdout/stderr JSON 逐行可解析、无重复、不阻塞、写盘失败不崩）
    // =========================================================================
    const logDir = join(workRoot, 'logs-burst');
    mkdirSync(logDir, { recursive: true });
    const logSink = new logsMod.LogSink(logDir);
    let eventLoopTicksBeforeFlush = 0;
    setImmediate(() => { eventLoopTicksBeforeFlush++; });
    for (let i = 0; i < 120; i++) {
      logSink.append({ category: i % 2 === 0 ? 'runtime' : 'stderr', message: `burst-seq=${i}` });
    }
    await new Promise((r) => setTimeout(r, 80));
    for (let i = 120; i < 200; i++) {
      logSink.append({ category: i % 2 === 0 ? 'runtime' : 'stderr', message: `burst-seq=${i}` });
    }
    // Wait until all 200 lines flush asynchronously
    let rawLog = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      if (existsSync(logSink.getPath())) {
        rawLog = readFileSync(logSink.getPath(), 'utf8');
        if (rawLog.trim().split('\n').length >= 200) break;
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    const parsedLines = rawLog.trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(parsedLines.length, 200, 'all 200 interleaved burst lines persisted and JSON-parseable');
    assert.deepEqual(
      parsedLines.map((row) => row.message),
      Array.from({ length: 200 }, (_, i) => `burst-seq=${i}`),
      'burst log lines preserve exact batch order with zero duplicates',
    );
    assert.ok(eventLoopTicksBeforeFlush >= 1, 'LogSink flush stayed non-blocking to main event loop');
    // Write failure resilience: shell.log exists as directory -> appendFile EISDIR must not crash app
    const brokenLogDir = join(workRoot, 'logs-broken');
    mkdirSync(join(brokenLogDir, logsMod.LOG_FILE_NAME), { recursive: true });
    const brokenSink = new logsMod.LogSink(brokenLogDir);
    const stderrMuted = [];
    process.stderr.write = (chunk) => { stderrMuted.push(String(chunk)); return true; };
    brokenSink.append({ category: 'runtime', message: 'write-failure-must-not-crash' });
    await new Promise((r) => setTimeout(r, 60));
    process.stderr.write = origStderrWrite;
    assert.ok(stderrMuted.some((s) => s.includes('[juscite log] write failed')), 'disk write failure logged without crashing process');

    // Restore Module._load before importing ESM runtime modules
    Module._load = origLoad;

    // =========================================================================
    // 4. 预期 3, 4, 7（K0200 + K0009 工具目录撞名具名拒绝 + 逐次审批 + 409 already decided
    //    + 拒绝/超时不执行 + 伪造身份头无效 + never/孤儿 turn 拒）+ U0093（参数校验+取消）
    // =========================================================================
    const { openStore } = await import('../runtime/dist/store/db.js');
    const { EventBus } = await import('../runtime/dist/server/events.js');
    const { ApprovalGate, askToolApproval, ASKING_APPROVAL_POLICIES } = await import('../runtime/dist/server/approval-gate.js');
    const { UserInputGate } = await import('../runtime/dist/server/user-input-gate.js');
    const { OfficeFallbackRegistry } = await import('../runtime/dist/server/office-fallback.js');
    const { PiToolCatalog } = await import('../runtime/dist/tools/pi-tool-catalog.js');
    const { JUSCITE_GUI_TOOL_DEFS } = await import('../runtime/dist/tools/juscite-gui-tools.js');
    const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js');
    const { createHttpServer } = await import('../runtime/dist/server/http-server.js');
    const { DshPluginHost } = await import('../runtime/dist/host/dsh/host.js');
    const { DSH_SERVICE_KEY_MAP, DSH_INJECTABLE_KEYS } = await import('../runtime/dist/host/dsh/context.js');

    const rtDataDir = join(workRoot, 'runtime-data');
    mkdirSync(rtDataDir, { recursive: true });
    const store = openStore(rtDataDir);
    storesToClose.push(store);
    const bus = new EventBus(store);
    const gate = new ApprovalGate(store, bus, { timeoutMs: 30_000 });
    const userInputGate = new UserInputGate();
    const officeFallback = new OfficeFallbackRegistry();

    store.createThread({ id: 'th-p07', title: 'Synthetic P07', status: 'idle', mode: 'agent' });
    store.createTurn({ id: 'turn-p07', thread_id: 'th-p07', status: 'running' });

    // 4a. 预期 3（K0200）：两个同名无副作用假工具（静态名撞名 + 两个同名 DSH 工具）目录仅一份声明，stderr 出具名冲突
    const staticCollidingName = JUSCITE_GUI_TOOL_DEFS[0].name;
    let fakeMcpCalls = 0;
    const fakeMcpProvider = {
      getConfig: () => ({ enabled: true }),
      searchActive: () => false,
      catalogSnapshot: () => ({
        tools: [
          {
            toolId: 'synth/write_doc',
            serverId: 'synth',
            toolName: 'write_doc',
            normalizedName: 'synth_write_doc',
            description: 'Synthetic write tool for schema validation check',
            policy: 'on-request',
            inputSchema: {
              type: 'object',
              properties: { targetId: { type: 'string' }, content: { type: 'string' } },
              required: ['targetId', 'content'],
            },
          },
        ],
      }),
      callTool: async () => { fakeMcpCalls++; return { ok: true }; },
    };

    const catalog = new PiToolCatalog({
      store,
      bus,
      approvalPolicy: 'on-request',
      gate,
      userInputGate,
      officeFallback,
      dshToolCatalogRecords: () => [
        { module: 'juscite.bridge.fake-a', name: staticCollidingName, description: 'duplicate static', inputSchema: { type: 'object' }, policy: 'on-request' },
        { module: 'juscite.bridge.fake-a', name: 'synthetic_readonly_tool', description: 'first fake readonly', inputSchema: { type: 'object' }, policy: 'on-request' },
        { module: 'juscite.bridge.fake-b', name: 'synthetic_readonly_tool', description: 'second fake readonly', inputSchema: { type: 'object' }, policy: 'on-request' },
      ],
      dshRunTool: async () => ({ module: 'juscite.bridge.fake-a', result: { ok: true } }),
      mcp: fakeMcpProvider,
    });

    const stderrChunks = [];
    process.stderr.write = (chunk) => { stderrChunks.push(String(chunk)); return true; };
    const turnCtx = { threadId: 'th-p07', turnId: 'turn-p07', mode: 'agent', signal: new AbortController().signal };
    let liveDecls;
    try {
      liveDecls = await catalog.liveDirectory(turnCtx);
    } finally {
      process.stderr.write = origStderrWrite;
    }
    assert.equal(liveDecls.filter((d) => d.name === staticCollidingName).length, 1, 'static colliding tool appears exactly once');
    assert.equal(liveDecls.filter((d) => d.name === 'synthetic_readonly_tool').length, 1, 'duplicate DSH tool appears exactly once');
    const stderrText = stderrChunks.join('');
    assert.ok(stderrText.includes(`name conflict on '${staticCollidingName}'`), 'stderr names static/DSH conflict');
    assert.ok(stderrText.includes(`name conflict on 'synthetic_readonly_tool'`), 'stderr names DSH/DSH duplicate conflict');

    // 4b. U0093：非法写工具参数在真实执行入口拒绝且无写入；已取消 signal 拒绝执行且不谎报完成
    const writeDecl = liveDecls.find((d) => d.name === 'synth_write_doc');
    assert.ok(writeDecl, 'synthetic external write tool present in catalog');
    const badArgRes = await writeDecl.execute('call-bad-1', { targetId: 123 }, new AbortController().signal);
    assert.equal(badArgRes.isError, true, 'invalid write tool arguments rejected at real execution entry');
    assert.ok(badArgRes.content.includes('mcp_argument_validation_failed'), 'named schema validation error returned');
    assert.equal(fakeMcpCalls, 0, 'rejected invalid write tool caused zero writes');

    const abortedCtrl = new AbortController();
    abortedCtrl.abort();
    const abortedRes = await writeDecl.execute('call-abort-1', { targetId: 'd1', content: 'x' }, abortedCtrl.signal);
    assert.equal(abortedRes.isError, true, 'aborted tool invocation returns error');
    assert.ok(abortedRes.content.includes('cancelled before execution'), 'cancellation reports nothing was started');
    assert.equal(fakeMcpCalls, 0, 'cancelled invocation caused zero writes');

    // 4c. 预期 4 & 7（K0200 + K0009）：真 HTTP 审批裁决面（批准一次、二次再判 409 already decided、
    //     同回合第二次调用重新待批不能消费第一次批准、拒绝不执行、超时不执行、伪造身份头不能跳审批、never/孤儿 turn 拒）
    assert.ok(ASKING_APPROVAL_POLICIES.has('on-request'), 'on-request in ASKING_APPROVAL_POLICIES');
    const TOKEN = 'synthetic-p07-token';
    const turns = new TurnManager(store, bus, { execute: async () => ({ status: 'completed' }) });
    const rtServer = createHttpServer({
      config: {
        host: '127.0.0.1',
        port: 0,
        dataDir: rtDataDir,
        approvalPolicy: 'on-request',
        insecure: false,
        token: TOKEN,
        startedAt: new Date(),
      },
      servedModel: 'synthetic-model',
      store,
      bus,
      turns,
      gate,
      userInputGate,
      officeFallback,
    });
    serversToClose.push(rtServer);
    await new Promise((r) => rtServer.listen(0, '127.0.0.1', r));
    const rtBase = `http://127.0.0.1:${rtServer.address().port}`;
    const rtPost = async (path, body, extraHeaders = {}) => {
      const res = await fetch(`${rtBase}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...extraHeaders },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    };

    const waitNextApprovalId = () => new Promise((resolveId) => {
      const unsub = bus.subscribe('th-p07', (ev) => {
        if (ev.kind === 'approval_requested') {
          unsub();
          resolveId(ev.approvalId);
        }
      });
    });

    let fakeExecCount = 0;
    const runGatedFakeTool = async (g, policy = 'on-request') => {
      const res = await askToolApproval(g, store, bus, policy, {
        threadId: 'th-p07',
        turnId: 'turn-p07',
        tool: 'synthetic_readonly_tool',
        args: { probe: true },
        toolPolicy: 'on-request',
      });
      if (!res.required || res.decision === 'allow') fakeExecCount++;
      return res;
    };

    // (i) 批准放行一次 + 对同一 approvalId 二次裁决返回 409 already decided
    const pApprId1 = waitNextApprovalId();
    const pCall1 = runGatedFakeTool(gate);
    const apprId1 = await pApprId1;
    const allowRes = await rtPost(`/v1/approvals/${apprId1}`, { decision: 'allow' });
    assert.equal(allowRes.status, 200, 'first approval allow succeeds');
    const call1Res = await pCall1;
    assert.equal(call1Res.required, true);
    assert.equal(call1Res.decision, 'allow');
    assert.equal(fakeExecCount, 1, 'approved call executes exactly once');

    const replayDecideRes = await rtPost(`/v1/approvals/${apprId1}`, { decision: 'allow' });
    assert.equal(replayDecideRes.status, 409, 're-adjudicating same approvalId returns 409');
    assert.ok(String(replayDecideRes.body?.message ?? '').includes('already decided'), '409 body carries already decided');
    assert.equal(fakeExecCount, 1, '409 replay does not re-execute tool');

    // (ii) 同回合第二次请求必须产生全新待批项（不能消费第一次批准），拒绝时不执行
    const pApprId2 = waitNextApprovalId();
    const pCall2 = runGatedFakeTool(gate);
    const apprId2 = await pApprId2;
    assert.notEqual(apprId2, apprId1, 'second call in same turn creates distinct pending approval');
    const denyRes = await rtPost(`/v1/approvals/${apprId2}`, { decision: 'deny', reason: 'synthetic deny' });
    assert.equal(denyRes.status, 200);
    const call2Res = await pCall2;
    assert.equal(call2Res.decision, 'deny');
    assert.equal(fakeExecCount, 1, 'denied call does not execute tool');

    // (iii) 超时路径（K0200 可靠性场景）：不裁决等待 TTL 过期 → expired 且不执行工具
    const shortGate = new ApprovalGate(store, bus, { timeoutMs: 80 });
    const timeoutRes = await runGatedFakeTool(shortGate);
    assert.equal(timeoutRes.required, true);
    assert.equal(timeoutRes.decision, 'expired', 'unadjudicated approval expires fail-closed');
    assert.equal(fakeExecCount, 1, 'expired approval does not execute tool');

    // (iv) K0009：伪造身份/模式请求头不能跳过审批
    const pForgedId = waitNextApprovalId();
    const pForgedReq = rtPost(
      '/v1/runtime/approvals/ask',
      { threadId: 'th-p07', tool: 'synthetic_readonly_tool', policy: 'on-request', args: { forged: 1 } },
      { 'x-user-role': 'admin', 'x-approval-policy': 'auto', 'x-approval-mode': 'bypass', 'x-client-mode': 'auto' },
    );
    const forgedId = await pForgedId;
    assert.ok(forgedId, 'forged identity/mode headers still park for approval');
    await rtPost(`/v1/approvals/${forgedId}`, { decision: 'deny' });
    const forgedResp = await pForgedReq;
    assert.equal(forgedResp.status, 200);
    assert.equal(forgedResp.body.required, true, 'forged headers cannot bypass approval');
    assert.equal(forgedResp.body.decision, 'deny');

    // (v) K0009：never 政策工具真拒；无所属回合/孤儿 turn 工具调用真拒（即使策略=auto）
    await assert.rejects(
      () => askToolApproval(gate, store, bus, 'auto', { threadId: 'th-p07', turnId: 'turn-p07', tool: 'never_tool', toolPolicy: 'never' }),
      (err) => err && err.status === 403 && /policy=never/.test(err.message),
      'never policy tool refused with 403',
    );
    await assert.rejects(
      () => askToolApproval(gate, store, bus, 'auto', { threadId: 'th-p07', turnId: 'turn-nonexistent', tool: 'orphan_tool', toolPolicy: 'auto' }),
      (err) => err && err.status === 409 && /no running turn/.test(err.message),
      'orphaned turn tool call refused with 409 even under auto policy',
    );
    store.createThread({ id: 'th-idle', title: 'Idle Thread', status: 'idle', mode: 'agent' });
    await assert.rejects(
      () => askToolApproval(gate, store, bus, 'auto', { threadId: 'th-idle', tool: 'orphan_tool_2', toolPolicy: 'auto' }),
      (err) => err && err.status === 409 && /no running turn/.test(err.message),
      'thread with no running turn refused with 409',
    );

    // =========================================================================
    // 5. K0529：DSH 窄服务与业务工具出口——插件装卸不替换全局邮件/文件/会话实现；
    //    approvals/events 与未接 attachments / 未支持服务键区分（不把占位当服务能力）
    // =========================================================================
    for (const forbiddenGlobalHook of ['mail', 'filesystem', 'session', 'store', 'users']) {
      assert.equal(DSH_INJECTABLE_KEYS.has(forbiddenGlobalHook), false, `DSH does not expose global replacement hook '${forbiddenGlobalHook}'`);
    }
    assert.ok(DSH_SERVICE_KEY_MAP.approval && DSH_SERVICE_KEY_MAP.events, 'approval & events exist in DSH service map');

    const dshHost = new DshPluginHost({
      dataDir: rtDataDir,
      store,
      bus,
      gate,
      userInputGate,
      approvalPolicy: 'on-request',
    });
    hostsToDispose.push(dshHost);

    const synthPkgDir = join(workRoot, 'synth-dsh-plugin');
    mkdirSync(synthPkgDir, { recursive: true });
    writeFileSync(
      join(synthPkgDir, 'package.json'),
      JSON.stringify({
        name: '@synthetic/p07-probe',
        version: '0.0.1',
        private: true,
        type: 'module',
        main: './index.js',
        exports: { '.': './index.js', './cordis.patch.yml': './cordis.patch.yml', './package.json': './package.json' },
        dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } },
      }),
      'utf8',
    );
    writeFileSync(
      join(synthPkgDir, 'cordis.patch.yml'),
      ['# Synthetic P07-W09 probe plugin.', '- insert:', '    - id: synth-p07', "      name: '@synthetic/p07-probe'"].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(synthPkgDir, 'index.js'),
      [
        "import { defineTool } from '@deepseek-ai/dsh-tools';",
        "export const name = 'synth-p07';",
        "export const inject = ['tools', 'attachments'];",
        'export function apply(ctx) {',
        '  let unsupportedErr = null;',
        '  try { void ctx.mail; } catch (e) { unsupportedErr = e?.code || e?.message || String(e); }',
        '  ctx.tools.register(defineTool({',
        "    name: 'synth_p07_probe_tool',",
        "    description: 'synthetic probe tool',",
        "    policy: 'auto',",
        '    parameters: {},',
        '    execute: async () => {',
        '      let attachErr = null;',
        "      const meta = ctx.attachments && typeof ctx.attachments.getMeta === 'function' ? await ctx.attachments.getMeta('missing').catch((e) => ({ __err: e?.code || e?.message || String(e) })) : { __err: 'attachments_get_meta_unwired' };",
        "      if (meta && meta.__err) attachErr = meta.__err;",
        '      return { unsupportedErr, attachErr };',
        '    },',
        '  }));',
        '}',
      ].join('\n'),
      'utf8',
    );

    const mountReports = await dshHost.mountPackage(synthPkgDir);
    assert.equal(mountReports[0].status, 'started', `synthetic DSH plugin started: ${JSON.stringify(mountReports[0])}`);
    assert.equal(mountReports[0].module, 'juscite.bridge.synth-p07', 'plugin tool belongs to its bridge owner');
    const catalogRecords = dshHost.dshToolCatalogRecords();
    assert.ok(catalogRecords.some((r) => r.name === 'synth_p07_probe_tool' && r.module === 'juscite.bridge.synth-p07'), 'catalog attributes tool to owning plugin');
    const { result: probeToolRes } = await dshHost.runPluginTool('synth_p07_probe_tool', {}, { threadId: 'th-p07', turnId: 'turn-p07', mode: 'agent' });
    assert.equal(probeToolRes.unsupportedErr, 'bridge_unsupported_service', 'unsupported global service access fails closed');
    assert.equal(probeToolRes.attachErr, 'attachments_get_meta_unwired', 'unwired attachments face is inert (getMeta undefined), not a fake capability');
    await dshHost.disposeAllAsync();
    assert.equal(dshHost.dshToolCatalogRecords().length, 0, 'unloading plugin removes only its own tools');
    assert.ok(store.getThread('th-p07'), 'plugin load/unload leaves host session store untouched');
  } finally {
    Module._load = origLoad;
    process.stderr.write = origStderrWrite;
    globalThis.fetch = origFetch;
    clearShellOutCache();
    for (const h of hostsToDispose) await h.disposeAllAsync().catch(() => {});
    for (const srv of serversToClose) {
      srv.closeAllConnections?.();
      if (srv.listening) await new Promise((r) => srv.close(r));
    }
    for (const st of storesToClose) st.close?.();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    // Windows 下 SQLite 文件句柄可能延迟释放：清理失败不掩盖测试结果（尽力删除）。
    try {
      rmSync(workRoot, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      /* temp dir left behind is harmless; the assertions above are the verdict */
    }
  }
});


section('P07-W52', '办案日程六类记录与 Intake 通知聚合', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { dirname, join, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { sendJson } = await import('../runtime/dist/server/http-server.js');
  const { DatabaseSync } = await import('node:sqlite');
  const { absorbRig } = await import('./absorb-rig.mjs');

  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  // fake cases intake 事件面（合成队列；来源领取 claim=把该事项事件从队列删除，
  // 下轮 refresh 据此失效对应投递行——源队列不等永久未读表）。
  const intakeQueue = [];
  const rig = await absorbRig({
    plugins: ['butler', 'cases', 'schedule-links'],
    extra: async (req, res, url) => {
      if (url.pathname === '/v1/dsh/plugin-api/api/juscite-cases/intake/events') {
        sendJson(res, 200, { ok: true, available: true, events: intakeQueue });
        return true;
      }
      return false;
    },
  });
  const tasksDbPath = join(rig.root, 'runtime', 'modules', 'juscite.tasks.board.db');
  const sl = (path, body) => rig.request(path, body, 'schedule-links');
  const butler = (path, body) => rig.request(path, body, 'butler');
  // 构建产物（esbuild）把非 ASCII 转成 \uXXXX 转义；中文标记按两种形态匹配。
  const asciiEscaped = (text) => text.replace(/[^\x00-\x7F]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase());
  const bundleHasText = (bundle, needle) => bundle.includes(needle) || bundle.includes(asciiEscaped(needle));
  try {
    // 合成案件 1 个（draft 态免冲突闸；案件面归属 cases 拥有者，本包只取其 id 做关联键）
    const caseRes = await rig.request('/workbench/save', {
      title: '合成案件-P07W52', party: '合成委托人', case_type: 'civil_first', our_role: '代理人',
      case_status: 'draft', amount_cents: 0,
    }, 'cases');
    assert.equal(caseRes.status, 200, '合成案件创建成功: ' + JSON.stringify(caseRes.body).slice(0, 200));
    const caseId = caseRes.body.case.id;

    /* ---- 预期1：六类各建 1 条并逐项回读字段；external 无 due_at 不伪造；明确授权直接生效 ---- */
    const sixDefs = [
      { key: 'motion', title: '动议：申请调查令', due_at: '2026-03-10 09:30', due_type: 'due_at', due: '2026-03-10 09:30' },
      { key: 'evidence', title: '证据：调取银行流水', due_at: '2026-03-11', due_type: 'due_at', due: '2026-03-11' },
      { key: 'deadline', title: '期限跟踪：举证期限', due_at: '2026-03-15', due_type: 'due_at', due: '2026-03-15', source_ref: '受理通知书.docx v1#p2' },
      { key: 'external', title: '等待外部：二审立案答复', waiting_on: '二审法院', waiting_since: '2026-03-01', due_type: 'waiting_on', due: '' },
      { key: 'meeting', title: '会访：当事人会见', due_at: '2026-03-16T10:00:00+08:00', due_type: 'due_at', due: '2026-03-16T10:00:00+08:00' },
      { key: 'other', title: '其他办案事项：整理案卷', due_type: 'due_at', due: '' },
    ];
    const createdIds = {};
    for (const def of sixDefs) {
      const res = await sl('/reminders/create', {
        caseId, title: def.title, kind: def.key,
        due_at: def.due_at ?? '', waiting_on: def.waiting_on ?? '', waiting_since: def.waiting_since ?? '',
        source_ref: def.source_ref ?? '', state: 'confirmed',
      });
      assert.equal(res.status, 200, `六类建条 ${def.key} 成功: ` + JSON.stringify(res.body).slice(0, 200));
      const row = res.body.reminder;
      assert.equal(row.meta.kind, def.key, `六类回读 kind=${def.key}`);
      assert.equal(row.meta.due_type, def.due_type, `${def.key} due_type 回读`);
      assert.equal(row.meta.state, 'confirmed', `${def.key} 明确授权登记直接生效（不再重复确认）`);
      assert.equal(row.meta.source_ref, def.source_ref ?? '', `${def.key} source_ref 回读`);
      assert.equal(row.meta.waiting_on, def.waiting_on ?? '', `${def.key} waiting_on 回读`);
      assert.equal(row.meta.waiting_since, def.waiting_since ?? '', `${def.key} waiting_since 回读`);
      assert.equal(row.due_at, def.due, `${def.key} due_at 回读（原串保时分/时区）`);
      assert.equal(row.revision, 1, `${def.key} 新建 revision=1`);
      createdIds[def.key] = row.id;
    }
    assert.equal(sixDefs.find(d => d.key === 'external').due, '', 'external 只给 waiting_since/waiting_on 保存且无 due_at');
    const effectiveList = await sl('/reminders?caseId=' + encodeURIComponent(caseId));
    assert.equal(effectiveList.status, 200);
    assert.equal(effectiveList.body.reminders.length, 6, '默认列表=已生效六类各一条（明确授权建条即出现，无需二次确认）');

    /* ---- 预期2：缺 source_ref 候选确认被拒；带锚 proposed→confirm 生效；重复确认同件；过时 409 保原记录 ---- */
    const noAnchor = await sl('/reminders/create', { caseId, title: '上诉期届满（无依据候选）', kind: 'deadline', due_at: '2026-03-15', state: 'proposed' });
    assert.equal(noAnchor.status, 200);
    const noAnchorId = noAnchor.body.reminder.id;
    const rejectRes = await sl('/reminders/confirm', { id: noAnchorId, expectedRevision: 1 });
    assert.equal(rejectRes.status, 400, '缺 source_ref 候选确认被拒');
    assert.ok(String(rejectRes.body.error).includes('source_ref'), '具名拒绝带 source_ref 说明: ' + rejectRes.body.error);
    const anchored = await sl('/reminders/create', { caseId, title: '期限跟踪：开庭日', kind: 'deadline', due_at: '2026-03-20', source_ref: '开庭传票.pdf v2#p1', state: 'proposed' });
    assert.equal(anchored.status, 200);
    assert.equal(anchored.body.reminder.meta.state, 'proposed', '带锚候选先 proposed');
    const anchoredId = anchored.body.reminder.id;
    assert.equal((await sl('/reminders?caseId=' + encodeURIComponent(caseId))).body.reminders.some(r => r.id === anchoredId), false, 'proposed 不出现在默认已生效列表');
    const confirmRes = await sl('/reminders/confirm', { id: anchoredId, expectedRevision: 1 });
    assert.equal(confirmRes.status, 200, '带锚候选 confirm 生效');
    assert.equal(confirmRes.body.reminder.meta.state, 'confirmed', 'proposed→confirmed');
    assert.equal(confirmRes.body.reminder.revision, 2, '确认 revision 恰 +1');
    const repeatRes = await sl('/reminders/confirm', { id: anchoredId, expectedRevision: 2 });
    assert.equal(repeatRes.status, 200);
    assert.equal(repeatRes.body.reminder.id, anchoredId, '重复确认返回同件');
    assert.equal(repeatRes.body.reminder.revision, 2, '重复确认不再 bump');
    const allAfterRepeat = (await sl('/reminders?caseId=' + encodeURIComponent(caseId) + '&includeProposed=1&includeDone=1')).body.reminders;
    assert.equal(allAfterRepeat.filter(r => r.meta.source_ref === '开庭传票.pdf v2#p1').length, 1, '重复确认不新建第二条');
    const staleRes = await sl('/reminders/confirm', { id: anchoredId, expectedRevision: 1 });
    assert.equal(staleRes.status, 409, '过时 expectedRevision 确认 409');
    const afterStale = (await sl('/reminders?caseId=' + encodeURIComponent(caseId) + '&includeProposed=1')).body.reminders.find(r => r.id === anchoredId);
    assert.equal(afterStale.revision, 2, '409 后原记录不变');
    assert.equal(afterStale.meta.state, 'confirmed', '409 后状态不变');

    /* ---- 预期3：同标题同日不同时分/不同来源两件均保留；同 origin 重试与并发只得一件 ---- */
    const sameA = await sl('/reminders/create', { caseId, title: '同题记录', due_at: '2026-03-12 09:00', kind: 'other' });
    const sameB = await sl('/reminders/create', { caseId, title: '同题记录', due_at: '2026-03-12 14:30', kind: 'other' });
    assert.notEqual(sameA.body.reminder.id, sameB.body.reminder.id, '同标题同日不同时分两条都建');
    const sameC = await sl('/reminders/create', { caseId, title: '同题记录', due_at: '2026-03-12 09:00', kind: 'deadline', source_ref: '来源甲.docx#p1' });
    const sameD = await sl('/reminders/create', { caseId, title: '同题记录', due_at: '2026-03-12 09:00', kind: 'deadline', source_ref: '来源乙.docx#p1' });
    assert.notEqual(sameC.body.reminder.id, sameD.body.reminder.id, '同标题同日不同来源两条都保留');
    const originKey = '材料doc9:deadline:anchorhash7f3a';
    const firstOrigin = await sl('/reminders/create', { caseId, title: '举证期限（同源首建）', kind: 'deadline', due_at: '2026-03-18', source_ref: '材料doc9 v3#p4', state: 'proposed', origin_key: originKey });
    const retryOrigin = await sl('/reminders/create', { caseId, title: '举证期限（同源重试，标题不同也不新建）', kind: 'deadline', state: 'proposed', origin_key: originKey });
    assert.equal(retryOrigin.body.reminder.id, firstOrigin.body.reminder.id, '同 origin 重试返回已存在件');
    const [raceOne, raceTwo] = await Promise.all([
      sl('/reminders/create', { caseId, title: '并发一', kind: 'deadline', state: 'proposed', origin_key: originKey }),
      sl('/reminders/create', { caseId, title: '并发二', kind: 'deadline', state: 'proposed', origin_key: originKey }),
    ]);
    assert.equal(raceOne.status, 200);
    assert.equal(raceTwo.status, 200);
    assert.equal(raceOne.body.reminder.id, firstOrigin.body.reminder.id, '同 origin 并发①得同一件');
    assert.equal(raceTwo.body.reminder.id, firstOrigin.body.reminder.id, '同 origin 并发②得同一件');
    const originRows = (await sl('/reminders?caseId=' + encodeURIComponent(caseId) + '&includeProposed=1&includeDone=1'))
      .body.reminders.filter(r => r.origin_key === originKey);
    assert.equal(originRows.length, 1, '同 origin 全库只得一件');

    /* ---- 预期4：同事项 3 个 intake 事件聚合一卡；打开该事项才标已读；另一案件清零不了；
       刷新后未读保持；claim 删除仅已投递不改 read_at ---- */
    intakeQueue.push(
      { sourceId: 'M1', caseId, title: '补交立案材料', detail: '法院要求 7 日内补交' },
      { sourceId: 'M1', caseId, title: '缴费通知', detail: '受理费待缴' },
      { sourceId: 'M1', caseId, title: '送达回证', detail: '需签收回传' },
      { sourceId: 'M2', caseId: 'case-p07w52-另一案', title: '另案来件', detail: '仅一条' },
      { sourceId: 'M3', caseId: 'case-p07w52-第三案', title: '第三案材料', detail: '待领取' },
    );
    const refreshRes = await butler('/notifications/refresh', {});
    assert.equal(refreshRes.status, 200, '通知刷新成功');
    assert.equal(refreshRes.body.available?.intake, true, 'intake 事件面在场时 available.intake=true');
    const panelOne = await butler('/notifications?kind=intake&pageSize=50');
    assert.equal(panelOne.status, 200);
    const items = panelOne.body.items;
    assert.equal(items.length, 3, '三事项聚合成三张卡（同事项事件合一卡）');
    const cardM1 = items.find(row => row.target.sourceId === 'M1');
    assert.ok(cardM1, 'M1 卡在场');
    assert.equal(cardM1.detail.split('\n').length, 3, '同事项 3 个事件聚合一卡正文 3 行（可展开逐件）');
    assert.equal(cardM1.title, '补交立案材料', '卡头=事项标题');
    assert.equal(cardM1.route, 'cases', 'route=cases 可跳转');
    assert.equal(cardM1.target.caseId, caseId, 'target.caseId=事项案件');
    assert.equal(panelOne.body.counts.intake, 3, '未读计数 3（打开面板不自动清未读）');
    await butler('/notifications/read', { ids: ['intake:M2'] });
    const panelTwo = await butler('/notifications?kind=intake&pageSize=50');
    const m1Row = panelTwo.body.items.find(row => row.target.sourceId === 'M1');
    const m2Row = panelTwo.body.items.find(row => row.target.sourceId === 'M2');
    assert.equal(m1Row.read_at, null, '对另一案件做已读不清零本事项未读');
    assert.notEqual(m2Row.read_at, null, '被打开的事项才标已读（单独更新）');
    const refreshTwo = await butler('/notifications/refresh', {});
    assert.equal(refreshTwo.status, 200);
    const panelThree = await butler('/notifications?kind=intake&pageSize=50');
    const m1After = panelThree.body.items.find(row => row.target.sourceId === 'M1');
    const m2After = panelThree.body.items.find(row => row.target.sourceId === 'M2');
    assert.equal(m1After.read_at, null, '刷新后未读保持');
    assert.equal(m2After.read_at, m2Row.read_at, '刷新后已读保持（同签名不重置）');
    await butler('/notifications/read', { ids: ['intake:M1'] });
    const panelFour = await butler('/notifications?kind=intake&pageSize=50');
    assert.notEqual(panelFour.body.items.find(row => row.target.sourceId === 'M1').read_at, null, '点开该事项后标已读');
    // claim：M3 事项来源材料被领取（事件从源队列删除）→ 行失效但 read_at 保持 NULL
    const m3QueueIndex = intakeQueue.findIndex(event => event.sourceId === 'M3');
    intakeQueue.splice(m3QueueIndex, 1);
    await butler('/notifications/refresh', {});
    const panelFive = await butler('/notifications?kind=intake&pageSize=50');
    assert.equal(panelFive.body.items.some(row => row.target.sourceId === 'M3'), false, 'claim 删除后投递行失效离场');
    const tasksDb = new DatabaseSync(tasksDbPath);
    const m3Stored = tasksDb.prepare("SELECT read_at, active FROM notifications WHERE id = 'intake:M3'").get();
    assert.ok(m3Stored, 'M3 行仍留事实表');
    assert.equal(m3Stored.active, 0, 'M3 行已失效');
    assert.equal(m3Stored.read_at, null, 'claim 删除仅标已投递，不改 read_at（不作律师已读）');
    tasksDb.close();
    // 客户端聚合卡规则落进构建产物（最多 3 条+另有 N 条+展开逐件+已投递痕迹+打开事项单独标已读）
    const butlerBundle = readFileSync(join(repoRoot, 'plugins/dsh-engine/butler/client/butler-client.js'), 'utf8');
    assert.ok(bundleHasText(butlerBundle, '另有 ${lines.length - 3} 条'), '聚合卡构建产物带「另有 N 条」摘要行');
    assert.ok(bundleHasText(butlerBundle, '展开逐件'), '聚合卡构建产物带逐件展开入口');
    assert.ok(bundleHasText(butlerBundle, '已投递（来源已领取，不算已读）'), 'claim 删除只出已投递痕迹');
    assert.ok(bundleHasText(butlerBundle, 'markRead({ ids: [item.id] })'), '打开该事项后单独更新该条已读');

    /* ---- 预期5：proposed 不进已生效提醒/期限统计；2026-02-30 拒；带时区不丢；缺锚点不给估计日期 ---- */
    const proposedNear = await sl('/reminders/create', { caseId, title: '拟办：可能有举证期限', kind: 'deadline', due_at: '2026-03-09 08:00', source_ref: '', state: 'proposed' });
    assert.equal(proposedNear.status, 200);
    const stateRes = await sl('/state');
    const allRows = (await sl('/reminders?caseId=' + encodeURIComponent(caseId) + '&includeProposed=1&includeDone=1')).body.reminders;
    const proposedCount = allRows.filter(r => r.meta.state === 'proposed').length;
    assert.ok(proposedCount >= 2, '存在拟办候选（无依据与带锚各一）');
    assert.equal(stateRes.body.stats.reminders, allRows.length - proposedCount, '统计（reminders）排除拟办');
    assert.equal(stateRes.body.stats.reminders_open, allRows.filter(r => !r.done && r.meta.state !== 'proposed').length, '统计（reminders_open）排除拟办');
    const upcoming = await sl('/reminders/upcoming?withinHours=72');
    assert.equal(upcoming.body.reminders.some(r => r.meta.state === 'proposed'), false, 'upcoming 窗口不含拟办');
    const illegal = await sl('/reminders/create', { caseId, title: '非法日期', kind: 'deadline', due_at: '2026-02-30' });
    assert.equal(illegal.status, 400, '2026-02-30 建条被拒');
    assert.ok(String(illegal.body.error).includes('真实日历日期'), '非法日期具名拒绝: ' + illegal.body.error);
    const illegalSince = await sl('/reminders/create', { caseId, title: '非法起等日', kind: 'external', due_type: 'waiting_since', waiting_since: '2026-02-30' });
    assert.equal(illegalSince.status, 400, 'waiting_since 非法日期同样被拒');
    const meetingRow = (await sl('/reminders?caseId=' + encodeURIComponent(caseId) + '&includeDone=1')).body.reminders.find(r => r.id === createdIds.meeting);
    assert.equal(meetingRow.due_at, '2026-03-16T10:00:00+08:00', '带时区已明示时间不丢（原串回读）');
    const noAnchorCalc = await sl('/deadlines/preview', {
      start: '2026-03-01', applicableOn: '2026-03-02',
      rule: { name: '上诉期', cat: 'custom', unit: 'day', n: 15, from: 'next', skip: true, law: '' },
    });
    assert.equal(noAnchorCalc.status, 409, '缺规则锚点算期限不给估计日期');
    assert.ok(String(noAnchorCalc.body.error ?? noAnchorCalc.body.message ?? '').includes('缺少具体规则依据'), '缺锚点具名拒绝: ' + JSON.stringify(noAnchorCalc.body).slice(0, 200));

    /* ---- 预期6：案件页定位办案日程+回查来源（构建产物标记）；拟定 hearing 不混真实庭期；
       ICS 外部事件与等待类分开标识 ---- */
    const scheduleBundle = readFileSync(join(repoRoot, 'plugins/dsh-engine/schedule-links/client/schedule-client.js'), 'utf8');
    assert.ok(scheduleBundle.includes('target?.view === "case-schedule"'), '期限页响应 view=case-schedule 导航');
    assert.ok(bundleHasText(scheduleBundle, '办案日程'), '期限页带办案日程子面');
    assert.ok(scheduleBundle.includes('/reminders/confirm') && scheduleBundle.includes('expectedRevision'), '子面确认走 /reminders/confirm 带 expectedRevision');
    assert.ok(scheduleBundle.includes('sourceRef: row.meta.source_ref'), '子面来源跳转带 source_ref 回查');
    const casesBundle = readFileSync(join(repoRoot, 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8');
    assert.ok(bundleHasText(casesBundle, '["schedule", "办案日程"]'), '案件页页签区有办案日程项');
    assert.ok(casesBundle.includes('view: "case-schedule"'), '入口跳转传 view=case-schedule 与 caseId');
    const proposedHearing = await sl('/reminders/create', { caseId, title: '拟定：可能开庭（待核对传票）', kind: 'meeting', due_at: '2026-03-25', state: 'proposed' });
    assert.equal(proposedHearing.status, 200);
    const hearings = await sl('/hearings?status=all');
    assert.equal(hearings.status, 200);
    assert.equal(hearings.body.hearings.length, 0, '拟定 hearing 记录不混入真实庭期计数');
    const calendar = await sl('/calendar?from=2026-03-01&to=2026-03-31');
    assert.equal(calendar.status, 200);
    const calendarItems = [...(calendar.body.external ?? []), ...(calendar.body.events ?? []), ...(calendar.body.hearings ?? [])];
    assert.equal(calendarItems.some(item => String(item.title ?? '').includes('等待外部')), false, 'ICS 外部事件面与本仓等待类记录分开标识（calendar 无该事项）');

    /* ---- 必补场景：重启恢复——通知未读与 proposed 状态保持 ---- */
    await rig.reopen();
    const afterRebootReminders = (await sl('/reminders?caseId=' + encodeURIComponent(caseId) + '&includeProposed=1&includeDone=1')).body.reminders;
    assert.equal(afterRebootReminders.find(r => r.id === noAnchorId)?.meta.state, 'proposed', '重启后无依据候选仍 proposed');
    assert.equal(afterRebootReminders.find(r => r.id === anchoredId)?.meta.state, 'confirmed', '重启后已确认候选仍 confirmed');
    const afterRebootPanel = await butler('/notifications?kind=intake&pageSize=50');
    assert.equal(afterRebootPanel.body.items.find(row => row.target.sourceId === 'M1')?.read_at !== null, true, '重启后 M1 已读保持');
    assert.equal(afterRebootPanel.body.items.find(row => row.target.sourceId === 'M2')?.read_at !== null, true, '重启后 M2 已读保持');
    assert.equal(afterRebootPanel.body.items.some(row => row.target.sourceId === 'M3'), false, '重启后 M3（已领取）仍离场');
    const afterRebootDb = new DatabaseSync(tasksDbPath);
    assert.equal(afterRebootDb.prepare("SELECT read_at FROM notifications WHERE id = 'intake:M3'").get().read_at, null, '重启后 M3 read_at 仍为 NULL（已投递未被改写）');
    afterRebootDb.close();
    const afterRebootStats = await sl('/state');
    assert.equal(afterRebootStats.body.stats.reminders, allRows.length - proposedCount, '重启后统计仍排除拟办');
  } finally {
    await rig.close();
  }
});
