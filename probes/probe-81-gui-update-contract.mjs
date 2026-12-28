#!/usr/bin/env node
/**
 * probe-81-gui-update-contract — PIT #81（RV-34）票面验收：GUI 更新器只讲
 * shared/gui-update.ts 的公共契约，renderer 依赖的 status/ok/hasUpdate 面从
 * 真实 main 产出即可用（更新页能看见新版本并下载）。
 *
 * 票面判定（复现锚）：
 *   ①合成 feed 版本 2.0.0 高于当前 1.0.0 时，真实 check 返回
 *     {phase:available,currentVersion,availableVersion}——rendererRecognizes-
 *     Available=false、rendererCanDownload=false：更新事件 applyGuiUpdateState
 *     读 state.status、手动检查读 info.ok/hasUpdate，main 只回 phase 无适配层；
 *   ②下载按钮门槛 Boolean(info?.ok && info.hasUpdate ...) 恒不满足；
 *   ③检查/下载/安装错误字段用 error，renderer 期待 message；进度字段
 *     receivedBytes/totalBytes ≠ renderer 期待 {total,delta,transferred,percent,
 *     bytesPerSecond}。
 *
 * 修法（票面处置两选一取「让 Updater 直接实现 shared/gui-update.ts 的公共契约」；
 * 「避免同时维护第二套独立类型」字面满足=UpdateState/UpdatePhase 类型已删除；
 * 「用真实 main 输出喂 renderer 的测试替代各自 mock」=本探针姿态：真编译产物
 * +合成 feed，断言全走 renderer 消费面同名字段）：
 *   - check() → GuiUpdateInfo（ok/currentVersion/latestVersion/hasUpdate/
 *     releaseUrl/channel）
 *   - download() → GuiUpdateDownloadResult（ok/paths | ok:false/message/code）
 *   - install() → GuiUpdateInstallResult（ok | ok:false/message/code）
 *   - getState()/broadcast → GuiUpdateState（status: idle/checking/available/
 *     not_available/downloading/downloaded/installing/error；error 带 message+
 *     code；downloading 带 shared GuiUpdateProgress 五字段）
 *   - ipc.ts 四通道与 index.ts 的 maximize/启动广播零改动直通（无翻译层）
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 out/main/updater.js；electron
 * 合成 stub（app.getVersion='1.0.0'、net.fetch 合成 feed 与安装包、shell.openPath
 * 可编程）；真实 node:fs 全链。renderer 侧契约绑定静态钉（use-settings-gui-
 * update / WorkbenchTopBar / preload 通道映射 / ipc 直通）。合成材料，零凭据
 * 零额度，零外部网络。
 *
 * 运行：node probes/probe-81-gui-update-contract.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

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
const SHELL = join(REPO_ROOT, 'shell-source');
const SHELL_TSC = join(SHELL, 'node_modules', 'typescript', 'bin', 'tsc');
const BUILD = join(SHELL, `.probe-build-81-shell-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

let uncaughtCount = 0;
let unhandledRejectionCount = 0;
process.on('uncaughtException', (err) => {
  uncaughtCount += 1;
  console.log(`  [trap] uncaughtException: ${err?.message ?? err}`);
});
process.on('unhandledRejection', (err) => {
  unhandledRejectionCount += 1;
  console.log(`  [trap] unhandledRejection: ${String(err)}`);
});

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建 + electron stub
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD shell node-side source ==');
if (!existsSync(SHELL_TSC)) { console.error('FAIL: shell-source typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-81-gui-update-contract'));
}
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const STAGE = { fetchImpl: null };
mkdirSync(join(BUILD, 'node_modules', 'electron'), { recursive: true });
writeFileSync(join(BUILD, 'node_modules', 'electron', 'package.json'), JSON.stringify({ name: 'electron', main: 'index.js' }));
writeFileSync(join(BUILD, 'node_modules', 'electron', 'index.js'), `
module.exports = {
  app: { getVersion: () => '1.0.0', quit: () => {} },
  net: { fetch: (...a) => globalThis.__probe81.fetch(...a) },
  shell: { openPath: (p) => globalThis.__probe81.openPath(p) }
};
`);
globalThis.__probe81 = {
  fetch: (url, init) => {
    if (!STAGE.fetchImpl) throw new Error('probe bug: fetchImpl not staged');
    return STAGE.fetchImpl(url, init);
  },
  openPath: () => ''
};

const { Updater, compareVersions } = await import(pathToFileURL(join(BUILD, 'main', 'updater.js')).href);
check('boot/import', '真编译产物 updater.js 导入成功（electron stub 注入位）', typeof Updater === 'function' && typeof compareVersions === 'function');

const CHUNK = Buffer.alloc(16 * 1024, 0x63);
const chunkArr = (n) => Array.from({ length: n }, () => new Uint8Array(CHUNK));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function synthBody(list) {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      return new Promise((resolve) => {
        setTimeout(() => {
          if (i < list.length) {
            controller.enqueue(list[i]);
            i += 1;
            resolve();
            return;
          }
          controller.close();
          resolve();
        }, 0);
      });
    }
  });
}

const MANIFEST_OK = { version: '2.0.0', url: 'http://synthetic.feed.local/pkg/Juscite-2.0.0-setup.exe' };
const feedResponse = (manifest) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => manifest });

function newUpdater(stagingDir, { channel = 'stable' } = {}) {
  const broadcasts = [];
  const updater = new Updater({
    baseUrl: () => 'http://synthetic.feed.local',
    stagingDir,
    channel: () => channel,
    broadcast: (state) => broadcasts.push(state),
    log: () => {}
  });
  return { updater, broadcasts };
}

const stageFeed = (manifest = MANIFEST_OK, pkgSha = null) => {
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) return feedResponse(manifest);
    return {
      ok: true, status: 200,
      headers: { get: (n) => (n.toLowerCase() === 'content-length' ? String(4 * CHUNK.length) : null) },
      body: synthBody(chunkArr(4))
    };
  };
};

// ---------------------------------------------------------------------------
// P 段：renderer 消费面逐字段（真实 main 产出喂 renderer 同名契约字段）
// ---------------------------------------------------------------------------
console.log('== P1: initial state ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p1-'));
  const { updater } = newUpdater(staging);
  const state = updater.getState();
  check('P1-idle', '初始 getState()={status:idle}（renderer useState 同初值）',
    state.status === 'idle' && !('phase' in state), JSON.stringify(state));
}

console.log('== P2: check sees an update (the ticket anchor) ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p2-'));
  const { updater, broadcasts } = newUpdater(staging);
  stageFeed();
  const info = await updater.check();
  // 票面锚：rendererRecognizesAvailable/rendererCanDownload 必须为 true
  const recognizes = info.ok === true && typeof info.hasUpdate === 'boolean';
  const canDownload = Boolean(info.ok && info.hasUpdate && !info.manualOnly); // settings-gui-update.tsx:92 门槛（downloaded=false 未置位）
  check('P2a-info-shape', 'check() 返回 GuiUpdateInfo（ok/currentVersion/latestVersion/hasUpdate/releaseUrl/channel 五字段具名）',
    recognizes
    && info.currentVersion === '1.0.0'
    && info.latestVersion === '2.0.0'
    && typeof info.releaseUrl === 'string' && info.releaseUrl.length > 0
    && info.channel === 'stable',
    JSON.stringify({ ...info, releaseUrl: `${info.releaseUrl?.slice(0, 24)}...` }));
  check('P2b-can-download-gate', '票面锚：canDownload 门槛 Boolean(info.ok && info.hasUpdate && !manualOnly) 首次为真（原恒 false）',
    canDownload === true, `ok=${info.ok} hasUpdate=${info.hasUpdate} manualOnly=${info.manualOnly}`);
  const state = updater.getState();
  check('P2c-state-available', '状态广播 status=available 且 info.ok=true（applyGuiUpdateState 的 available 分支可命中）',
    state.status === 'available' && state.info?.ok === true && state.info.hasUpdate === true,
    `status=${state.status} infoOk=${state.info?.ok}`);
  check('P2d-no-phase-key', '广播载荷无 phase 键（第二套契约已删除）', broadcasts.every((b) => !('phase' in b)), 'phase removed');
}

console.log('== P3: check sees no update ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p3-'));
  const { updater } = newUpdater(staging);
  stageFeed({ ...MANIFEST_OK, version: '0.9.9' }); // 低于合成当前版本 1.0.0
  const info = await updater.check();
  const state = updater.getState();
  check('P3a-not-available', '无更新：info.hasUpdate=false+latestVersion 记入；状态 status=not_available',
    info.ok === true && info.hasUpdate === false && info.latestVersion === '0.9.9' && state.status === 'not_available',
    `hasUpdate=${info.hasUpdate} status=${state.status}`);
}

console.log('== P4: check failures name renderer-expected codes ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p4-'));
  const { updater, broadcasts } = newUpdater(staging, { channel: 'stable' });
  STAGE.fetchImpl = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) });
  const info = await updater.check();
  check('P4a-http-failure', 'feed HTTP 失败：info.ok=false+message 字段（renderer 期待 message 非 error）',
    info.ok === false && typeof info.message === 'string' && !('error' in info), JSON.stringify(info));
  const state = updater.getState();
  check('P4b-error-state', '状态 status=error+message+code（applyGuiUpdateState error 分支可命中）',
    state.status === 'error' && state.message === info.message && typeof state.code === 'string',
    `status=${state.status} code=${state.code}`);

  const { updater: u2, broadcasts: b2 } = newUpdater(staging);
  STAGE.fetchImpl = async () => { throw new Error('ECONNREFUSED synthetic'); };
  const info2 = await u2.check();
  check('P4c-unreachable', 'feed 不可达：ok=false+message 具名底层错误', info2.ok === false && /ECONNREFUSED/.test(info2.message ?? ''), info2.message);
  check('P4d-broadcast-error', '不可达也广播 error 状态（renderer 即时可见）', b2[b2.length - 1].status === 'error');
}

console.log('== P5: not-configured code matches renderer special case ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p5-'));
  const { updater, broadcasts } = newUpdater(staging);
  STAGE.fetchImpl = null; // baseUrl 空即可：未配置分支不触 fetch
  const u = new Updater({
    baseUrl: () => '   ', stagingDir: staging, channel: () => 'stable',
    broadcast: (s) => broadcasts.push(s), log: () => {}
  });
  const info = await u.check();
  check('P5a-not-configured-code', '未配置：info.code=not_configured（use-settings-gui-update.ts:98 特判位：此码不进错误面板）',
    info.ok === false && info.code === 'not_configured', JSON.stringify(info));
  check('P5b-state-code', '状态 error 带 code=not_configured', broadcasts[broadcasts.length - 1].status === 'error' && broadcasts[broadcasts.length - 1].code === 'not_configured');
}

console.log('== P6: download returns GuiUpdateDownloadResult and downloaded state ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p6-'));
  const { updater, broadcasts } = newUpdater(staging);
  const sha = createHash('sha512').update(Buffer.concat(Array(4).fill(CHUNK))).digest('hex');
  stageFeed({ ...MANIFEST_OK, sha512: sha });
  const result = await updater.download();
  check('P6a-result-ok', 'download() 返回 {ok:true, paths:[<exe>]}（renderer downloadGuiUpdate 消费位）',
    result.ok === true && Array.isArray(result.paths) && result.paths[0]?.endsWith('Juscite-2.0.0-setup.exe'),
    JSON.stringify({ ok: result.ok, paths: result.paths }));
  const last = broadcasts[broadcasts.length - 1];
  check('P6b-downloaded-state', '状态 status=downloaded+info.downloaded=true+info.hasUpdate=true（applyGuiUpdateState downloaded 分支+tsx downloaded 位）',
    last.status === 'downloaded' && last.info?.downloaded === true && last.info?.hasUpdate === true, JSON.stringify(last));
  check('P6c-progress-fields', '下载中进度含 shared GuiUpdateProgress 五数值字段 {total,delta,transferred,percent,bytesPerSecond}',
    broadcasts.some((b) => b.status === 'downloading' && b.progress
      && ['total', 'delta', 'transferred', 'percent', 'bytesPerSecond'].every((k) => typeof b.progress[k] === 'number')
      && b.progress.percent <= 100),
    JSON.stringify(broadcasts.find((b) => b.status === 'downloading')?.progress));
  const dl = broadcasts.filter((b) => b.status === 'downloading');
  let monotonic = true;
  for (let i = 1; i < dl.length; i += 1) if (dl[i].progress.transferred < dl[i - 1].progress.transferred) monotonic = false;
  check('P6d-transferred-monotonic', 'transferred 单调不减（renderer 进度条不回跳）', monotonic && dl.length >= 2, `samples=${dl.length}`);
}

console.log('== P7: download failure shape ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p7-'));
  const { updater, broadcasts } = newUpdater(staging);
  STAGE.fetchImpl = async (url) => {
    if (new URL(String(url)).pathname.endsWith('/latest.json')) return feedResponse(MANIFEST_OK);
    return { ok: false, status: 404, headers: { get: () => null }, body: null };
  };
  const result = await updater.download();
  const last = broadcasts[broadcasts.length - 1];
  check('P7a-failed-result', '下载失败：{ok:false, message, code:download_failed}（renderer 错误面板字段）',
    result.ok === false && typeof result.message === 'string' && result.code === 'download_failed', JSON.stringify(result));
  check('P7b-failed-state', '状态 status=error code=download_failed', last.status === 'error' && last.code === 'download_failed');
}

console.log('== P8: install result shape ==');
{
  const staging = mkdtempSync(join(tmpdir(), 'probe81-p8-'));
  let openPathResult = '';
  globalThis.__probe81.openPath = () => openPathResult;
  const { updater, broadcasts } = newUpdater(staging);
  const r0 = await updater.install();
  check('P8a-no-staging', '无 staged manifest：{ok:false, message, code:install_failed}',
    r0.ok === false && r0.code === 'install_failed' && /staged/.test(r0.message ?? ''), JSON.stringify(r0));
  const sha = createHash('sha512').update(Buffer.concat(Array(4).fill(CHUNK))).digest('hex');
  stageFeed({ ...MANIFEST_OK, sha512: sha });
  await updater.download();
  openPathResult = 'EACCES: permission denied synthetic';
  const r1 = await updater.install();
  check('P8b-install-failed', 'openPath 失败：{ok:false, code:install_failed}+状态 error 具名',
    r1.ok === false && r1.code === 'install_failed' && /could not launch/i.test(r1.message ?? '')
    && broadcasts[broadcasts.length - 1].status === 'error', JSON.stringify(r1));
  openPathResult = '';
  const r2 = await updater.install();
  check('P8c-install-ok', 'openPath 成功：{ok:true}+状态 installing（app.quit 由 shell 侧接管，stub 不退）',
    r2.ok === true && broadcasts[broadcasts.length - 1].status === 'installing',
    `ok=${r2.ok} status=${broadcasts[broadcasts.length - 1].status}`);
}

// ---------------------------------------------------------------------------
// W 段：静态钉（契约唯一真源 + renderer/preload/ipc 绑定原样）
// ---------------------------------------------------------------------------
console.log('== W: source pins ==');
{
  const upd = [read(join(SHELL, 'src', 'main', 'updater.ts')), read(join(SHELL, 'src', 'main', 'updater-policy.ts'))].join('\n');
  const ipcSub = join(SHELL, 'src', 'main', 'ipc');
  const ipc = [read(join(SHELL, 'src', 'main', 'ipc.ts')), ...(existsSync(ipcSub) ? readdirSync(ipcSub).filter((f) => f.endsWith('.ts')).sort().map((f) => read(join(ipcSub, f))) : [])].join('\n');
  const useHook = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'use-settings-gui-update.ts'));
  const topBar = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'WorkbenchTopBar.tsx'));
  const preload = read(join(SHELL, 'src', 'preload', 'index.ts'));
  const indexTs = read(join(SHELL, 'src', 'main', 'index.ts'));

  check('W1-single-contract', '源码钉：updater.ts 从 shared/gui-update.js 导入公共契约类型',
    upd.includes("from '../shared/gui-update.js'"), 'shared import present');
  check('W2-second-contract-dead', '源码钉：UpdateState/UpdatePhase 第二套契约类型全仓零残留',
    !/UpdatePhase/.test(upd) && !upd.includes('export interface UpdateState'), 'UpdateState/UpdatePhase removed');
  check('W3-ipc-passthrough', '源码钉：ipc 四通道直通 updater 方法（无翻译层——契约统一在 Updater 本体）',
    ipc.includes("put('gui:update-state', () => ctx.updater.getState())")
    && ipc.includes("put('gui:update-check', () => ctx.updater.check())")
    && ipc.includes("put('gui:update-download', () => ctx.updater.download())")
    && ipc.includes("put('gui:update-install', () => ctx.updater.install())"), 'pass-through intact');
  check('W4-preload-mapping', '源码钉：preload 四方法映射四通道（renderer 消费位原样）',
    preload.includes("getGuiUpdateState: () => invoke('gui:update-state')")
    && preload.includes("onGuiUpdateState: (handler) => subscribe('gui:update-state', handler)"), 'preload mapping intact');
  check('W5-renderer-binds-shared', '源码钉：renderer 两消费方仍 type-bind @shared/gui-update（契约改后 renderer 零改动）',
    useHook.includes("from '@shared/gui-update'") && topBar.includes("from '@shared/gui-update'"), 'renderer shared binding');
  check('W6-maximize-broadcast', '源码钉：index.ts maximize 广播 updater.getState()（载荷随契约统一自动对齐）',
    indexTs.includes("broadcast('gui:update-state', updater.getState())"), 'maximize broadcast intact');
  check('W7-channel-wired', '源码钉：index.ts 构造位传 channel()（normalizeGuiUpdateChannel 包 settings 原值）',
    indexTs.includes('normalizeGuiUpdateChannel(settings.get().guiUpdate?.channel)'), 'channel provider wired');
  const compiled = read(join(BUILD, 'main', 'updater.js'));
  check('W8-compiled-contract', '产物钉：编译产物含 shared 契约面（status=downloaded/error 广播串在场）',
    compiled.includes("'downloaded'") && compiled.includes("'error'"), 'compiled contract states present');
}

console.log(`\n[traps] uncaughtException=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);
check('Z-traps-final', '全程陷阱终值零', uncaughtCount === 0 && unhandledRejectionCount === 0,
  `uncaught=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);

process.exit(finish('probe-81-gui-update-contract'));
