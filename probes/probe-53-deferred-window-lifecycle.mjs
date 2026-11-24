#!/usr/bin/env node
/**
 * probe-53-deferred-window-lifecycle — PIT #53（RV-06）票面验收：默认启动
 * createMainWindow({deferLoad:true}) 的提前返回不得跳过窗口生命周期处理器。
 *
 * 票面判定（复现锚）：
 *   ①bootstrap 固定 deferLoad:true；原码在 maximize/close/closed 安装之前
 *     `if (options.deferLoad) return window` 提前返回，后续只补 loadFile 不补
 *     监听器 → 首窗监听器集合=空（审计 main-results.json：
 *     normalListeners=[maximize,close,closed]，deferredListeners=[]）；
 *   ②默认 runInBackground=true → 首窗关闭真销毁（close 不 hide/ensureTray，
 *     closed 不清 mainWindow，window-all-closed 直接 return）→ 进程后台存活；
 *   ③second-instance 恢复分支对非空 mainWindow（已销毁对象）调
 *     isMinimized/show → 抛 "Object has been destroyed"，无法唤回。
 *
 * 修法：deferLoad 只闸 loadFile 调用本身，四个处理器（maximize/close/closed
 * + did-finish-load bridge log）无条件先装（票面处置「把加载是否延后的判断
 * 限制在 loadFile 部分，始终先装窗口生命周期处理器」）。
 *
 * 被测面：审计同款姿态——夹具执行「HEAD 源码文本截取的 createMainWindow 原函数」
 * （边界=函数定义行到 trayIconPath 定义行前，零改动逐字执行），Electron 窗口为
 * 无副作用记录器（监听器注册/loadFile/hide 全记录，零真实 BrowserWindow，零
 * electron 依赖加载）；自由变量（isQuitting/mainWindow/依赖桩）经 with(env) 惰性
 * 作用域注入——处理器内的赋值（isQuitting=true、mainWindow=null）写回 env 可断言。
 * W 段=源码顺序钉；P 段=夹具行为断言。合成材料，零凭据零额度。
 *
 * 真机 Windows 验收边界（票面步骤：合成 profile 启动→关闭首窗→查进程/托盘→
 * 二次启动；真实关闭、托盘与二次启动收敛）归 dev 壳 CDP 探针姿态，本探针不冒充。
 *
 * 运行：node probes/probe-53-deferred-window-lifecycle.mjs（全绿 exit 0；破线 exit 1）
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const INDEX_TS = join(REPO_ROOT, 'shell-source', 'src', 'main', 'index.ts');
const source = readFileSync(INDEX_TS, 'utf8');

// ---------------------------------------------------------------------------
// W 段：HEAD 源码顺序/结构钉
// ---------------------------------------------------------------------------
console.log('== W: source order pins ==');
const fnStart = source.indexOf('function createMainWindow');
const fnEnd = source.indexOf('function trayIconPath');
check('W0-fixture-bounds', '夹具边界成立：createMainWindow 函数文本截取成功（含 deferLoad 签名）',
  fnStart >= 0 && fnEnd > fnStart && source.slice(fnStart, fnEnd).includes('deferLoad'),
  `start=${fnStart} end=${fnEnd}`);
const fnText = source.slice(fnStart, fnEnd);
// 夹具机械改写（仅 TS 类型注解→JS 可执行；逻辑零改动；任一未命中=探针红，
// 防 HEAD 重构后夹具静默测错东西）：
//   ①签名注解 ②did-fail-load rest 注解 ③titleBarStyle as const
const adapt = (text) => text
  .replace('function createMainWindow(options: { deferLoad?: boolean } = {}): BrowserWindow {',
    'function createMainWindow(options = {}) {')
  .replace('(...args: unknown[]) =>', '(...args) =>')
  .replace("'hidden' as const", "'hidden'");
const fixtureText = adapt(fnText);
check('W5-fixture-adapted', '夹具 TS 注解机械改写三处全部命中（逻辑零改动）',
  fixtureText.includes('function createMainWindow(options = {}) {')
  && fixtureText.includes('(...args) =>')
  && !fixtureText.includes('as const')
  && !fixtureText.includes('deferLoad?: boolean'),
  'signature+rest+asConst stripped');
const deferGateIdx = fnText.indexOf('if (!options.deferLoad) void window.loadFile');
const closedIdx = fnText.indexOf("window.on('closed'");
const closeIdx = fnText.indexOf("window.on('close'");
const maximizeIdx = fnText.indexOf("window.on('maximize'");
check('W1-order-pin', '#53 修复钉：deferLoad 闸门只收窄 loadFile（行内无 return）；maximize/close/closed 三处理器装配全部在册（执行流必然穿过）',
  deferGateIdx >= 0 && maximizeIdx >= 0 && closeIdx >= 0 && closedIdx >= 0
  && !/if \(!options\.deferLoad\)[^\n]*return/.test(fnText),
  `deferGate@${deferGateIdx} closed@${closedIdx} close@${closeIdx} maximize@${maximizeIdx}`);
check('W2-no-early-return', '原缺陷语句（deferLoad 时在处理器装配前裸 return window）已不存在',
  !/\n\s*if \(options\.deferLoad\) return window;/.test(fnText),
  'early-return-before-handlers removed');
const bootstrapIdx = source.indexOf('async function bootstrap');
const resumeIdx = source.indexOf('win.loadFile(resolveRendererIndex())', bootstrapIdx);
check('W2b-bootstrap-resume-pin', 'B0-R4 延迟装载语义保留：bootstrap 后段仍由 runtime 就绪后补 loadFile',
  bootstrapIdx >= 0 && resumeIdx > bootstrapIdx, `resume@${resumeIdx}`);
const secondInstanceIdx = source.indexOf("app.on('second-instance'");
check('W3-recovery-pin', 'second-instance 恢复分支存在且以 mainWindow 空判据新建窗口（closed 置空后可达）',
  secondInstanceIdx >= 0
  && source.slice(secondInstanceIdx, secondInstanceIdx + 400).includes('if (!mainWindow)')
  && source.slice(secondInstanceIdx, secondInstanceIdx + 400).includes('mainWindow = createMainWindow();'),
  `@${secondInstanceIdx}`);
const wacIdx = source.indexOf("app.on('window-all-closed'");
check('W4-runinbackground-pin', 'window-all-closed 在 runInBackground=true 时早退（故 closed 置空是唤回链的唯一入口=本票为何致命）',
  wacIdx >= 0 && source.slice(wacIdx, wacIdx + 220).includes('runInBackground'), `@${wacIdx}`);

// ---------------------------------------------------------------------------
// P 段：夹具执行原函数（无副作用记录器 + with(env) 自由变量注入）
// ---------------------------------------------------------------------------
console.log('== P: fixture behavior of the ORIGINAL createMainWindow ==');

class RecorderWindow {
  constructor(opts) {
    this.opts = opts;
    this.events = {}; // event name -> [handlers]
    this.wcEvents = {};
    this.openHandlers = [];
    this.loaded = [];
    this.hidden = 0;
    this.webContents = {
      setWindowOpenHandler: (h) => { this.openHandlers.push(h); },
      on: (name, h) => { (this.wcEvents[name] ??= []).push(h); }
    };
  }
  on(name, h) { (this.events[name] ??= []).push(h); }
  loadFile(p) { this.loaded.push(p); return Promise.resolve(); }
  hide() { this.hidden += 1; }
  show() {}
  focus() {}
  isMinimized() { return false; }
  isDestroyed() { return false; }
}

const env = {
  WINDOW_WIDTH: 1440, WINDOW_HEIGHT: 900, WINDOW_MIN_WIDTH: 960, WINDOW_MIN_HEIGHT: 600,
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 2560, height: 1440 } }) },
  BrowserWindow: RecorderWindow,
  shell: { openExternal: () => {} },
  resolvePreload: () => 'preload.js',
  resolveRendererIndex: () => 'index.html',
  logs: { append: () => {} },
  broadcasts: [],
  updater: { getState: () => ({ phase: 'idle', currentVersion: '0.0.0' }) },
  runInBackground: true,
  trayEnsured: 0,
  quitCalled: 0,
  isQuitting: false,
  mainWindow: null
};
env.broadcast = (channel, payload) => { env.broadcasts.push({ channel, payload }); };
env.settings = { get: () => ({ runInBackground: env.runInBackground }) };
env.ensureTray = () => { env.trayEnsured += 1; };
env.app = { quit: () => { env.quitCalled += 1; } };

// 原函数零改动执行（仅 W5 三处 TS 注解剥离）：自由变量全部经 with(env) 解析（含写入回 env）
const createMainWindowFn = new Function('env', 'options', `
  with (env) {
${fixtureText}
    return createMainWindow(options);
  }
`);

function create(options) {
  env.isQuitting = false;
  env.mainWindow = null;
  const win = createMainWindowFn(env, options);
  env.mainWindow = win; // bootstrap 语义：createMainWindow 赋值 mainWindow（模块级变量在夹具外）
  return win;
}

// P1：deferLoad:true（bootstrap 固定路径）→ 三生命周期处理器全数安装（原缺陷=空集）
const deferred = create({ deferLoad: true });
check('P1-deferred-listeners', 'deferLoad:true 首窗安装 maximize/close/closed 全部处理器（原缺陷 deferredListeners=[]）',
  (deferred.events.maximize?.length ?? 0) === 1 && (deferred.events.close?.length ?? 0) === 1 && (deferred.events.closed?.length ?? 0) === 1,
  `listeners=${JSON.stringify(Object.keys(deferred.events))}`);

// P2：deferLoad 只闸 loadFile：延迟窗零 loadFile，普通窗恰好一次
check('P2a-deferred-no-load', 'deferLoad:true 不立即 loadFile（B0-R4 延迟装载保留）',
  deferred.loaded.length === 0, `loaded=${JSON.stringify(deferred.loaded)}`);
const normal = create();
check('P2b-normal-loads', '普通 createMainWindow() 仍立即 loadFile 一次',
  normal.loaded.length === 1 && normal.loaded[0] === 'index.html', `loaded=${JSON.stringify(normal.loaded)}`);
check('P2c-normal-listeners', '普通窗三处理器同数（两装配路径共享同一处理段=不再有分叉）',
  (normal.events.maximize?.length ?? 0) === 1 && (normal.events.close?.length ?? 0) === 1 && (normal.events.closed?.length ?? 0) === 1,
  `listeners=${JSON.stringify(Object.keys(normal.events))}`);

// P3：close-to-tray 语义（runInBackground=true 默认）：preventDefault+hide+ensureTray，不退出
env.runInBackground = true;
const trayWin = create({ deferLoad: true });
let preventDefaultCalls = 0;
trayWin.events.close[0]({ preventDefault: () => { preventDefaultCalls += 1; } });
check('P3a-close-to-tray', '关闭首窗（runInBackground=true）→ preventDefault+hide+ensureTray（close-to-tray 现在对首窗可达）',
  preventDefaultCalls === 1 && trayWin.hidden === 1 && env.trayEnsured === 1,
  `preventDefault=${preventDefaultCalls} hide=${trayWin.hidden} tray=${env.trayEnsured}`);
check('P3b-no-quit-on-tray-close', 'close-to-tray 分支不触发 app.quit',
  env.quitCalled === 0, `quit=${env.quitCalled}`);

// P4：runInBackground=false → 退出路径：preventDefault+isQuitting 置位+app.quit
env.runInBackground = false;
env.quitCalled = 0;
const quitWin = create({ deferLoad: true });
quitWin.events.close[0]({ preventDefault: () => {} });
check('P4-quit-path', '关闭首窗（runInBackground=false）→ isQuitting 置位+app.quit（退出收敛语义原样）',
  env.isQuitting === true && env.quitCalled === 1,
  `isQuitting=${env.isQuitting} quit=${env.quitCalled}`);

// P5：closed 处理器置空 mainWindow（second-instance 恢复链入口）
env.runInBackground = true;
const closedWin = create({ deferLoad: true });
closedWin.events.closed[0]();
check('P5-cleared-on-closed', "closed 处理器执行后 mainWindow=null（second-instance 的 `if (!mainWindow)` 判据可达）",
  env.mainWindow === null, `mainWindow=${env.mainWindow}`);

// P6：maximize 广播 gui:update-state（updater 状态面事件链原样）
const maxWin = create({ deferLoad: true });
maxWin.events.maximize[0]();
const lastBroadcast = env.broadcasts[env.broadcasts.length - 1];
check('P6-maximize-broadcast', "maximize 处理器广播 'gui:update-state'（载荷=updater.getState()）",
  lastBroadcast?.channel === 'gui:update-state' && lastBroadcast?.payload?.phase === 'idle',
  JSON.stringify(lastBroadcast));

// P7：did-finish-load bridge 日志在延迟窗同样安装（装配段无条件化后的伴随面）
check('P7-wc-bridge-log', "did-finish-load 日志监听在延迟窗同装（renderer-loaded 观测不再缺延迟窗）",
  (deferred.wcEvents['did-finish-load']?.length ?? 0) === 1,
  `wc=${JSON.stringify(Object.keys(deferred.wcEvents))}`);

process.exit(finish('probe-53-deferred-window-lifecycle'));
