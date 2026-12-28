#!/usr/bin/env node
/**
 * probe-97-airplane-switch — #97 票面验收：全局离线开关（跑路版 A26 交互+M21
 * 出站闸真接线，壳原生）。
 *
 * 票面 DoD：
 *   ①开关 on→出站全拦（负向断言：outbound 具名 policy_blocked；穷举矩阵 O1-O8
 *     =既有 probe-m21-outbound-gate 27 checks，本探针钉壳↔闸全链）off→全恢复；
 *   ②状态持久化：重启后保持；设置页首屏可见（壳 renderer 静态钉）；
 *   ③I-1 不动（零新路由，闸面在既有 M21；权威面=probe-host-route-table 门禁）。
 *
 * 被测面：
 *   W 静态接线（源码 + 临时 tsc 编译产物双读）：channels 白名单两通道（109→111）/
 *      preload 两方法/inmain 两 handler 指向 /v1/juscite.airplane.gate/state/
 *      renderer 设置首屏 AirplaneModeCard（general 段第一卡，data-97-airplane-toggle）/
 *      i18n zh/en 跑路版文案（「开启离线模式，禁止 Juscite 联网」）/非 localStorage
 *      负向钉/runtime airplane-gate.ts 路由零增长（仍恰 3 条=I-1 不动）。
 *   P 全链行为：HEAD 临时构建两端——壳 main/ipc.js 编译产物 buildHandlers(ctx)
 *      （electron require 实测可载入，返回路径串，无桩化）+ 真 runtime serve-entry
 *      spawn（stub delegate）——ctx.runtime.request 走真 loopback HTTP：
 *      airplane:set {enabled:true} → 200 → runtime outbound-check 403
 *      policy_blocked（message 具名到域）→ airplane:set {enabled:false} → 放行恢复。
 *      负向：enabled 非 boolean → 具名 throw（壳外边界防御，先于 runtime 校验）。
 *   R 重启持久：on 态 kill runtime 子进程 → 同 dataDir 重 spawn → airplane:get
 *      回读仍 on（真源=模块库 <dataDir>/modules/juscite.airplane.gate.db，壳零
 *      第二份持久化——DSH 半成品 localStorage 路线不重蹈）→ deny 面同持久 →
 *      off 后恢复放行。
 *
 * 口径：两端 HEAD 临时 tsc 构建（零 dist 依赖、零模型额度、合成域名字面量）；
 * 断言绑定退出码（rig.mjs）。
 * 运行：node probes/probe-97-airplane-switch.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import http from 'node:http';
import { makeChecks, ensureAbiCompatibleNode, runtimeNode, waitReady, req, cleanupRt, sleep, readShellIpcSource } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const SHELL = join(REPO_ROOT, 'shell-source');
const RT_TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const SHELL_TSC = join(SHELL, 'node_modules', 'typescript', 'bin', 'tsc');
const PORT = 18997;
const TOKEN = 'probe-token-97';

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) 两端 HEAD 源码临时 tsc 构建（壳 node 面 + runtime 面）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source (shell node-side + runtime) ==');
const RT_BUILD = join(RT, `.probe-build-97-rt-${process.pid}`);
const SHELL_BUILD = join(SHELL, `.probe-build-97-shell-${process.pid}`);

let buildOk = true;
{
  let r = existsSync(RT_TSC)
    ? spawnSync(process.execPath, [RT_TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', RT_BUILD], { cwd: RT, encoding: 'utf8', timeout: 300000 })
    : { status: 1, stderr: 'runtime tsc missing' };
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1200)); buildOk = false; }
  r = existsSync(SHELL_TSC)
    ? spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', SHELL_BUILD], { cwd: SHELL, encoding: 'utf8', timeout: 300000 })
    : { status: 1, stderr: 'shell tsc missing' };
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1200)); buildOk = false; }
}
if (!check('build/fresh', 'HEAD 两端临时 tsc 构建成功（shell node 面 + runtime 面，exit 0）', buildOk, `${RT_TSC} | ${SHELL_TSC}`)) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
  try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-97-airplane-switch'));
}
process.on('exit', () => {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
  try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {}
});

// ---------------------------------------------------------------------------
// 2) W 静态接线（源码 + 编译产物双读）
// ---------------------------------------------------------------------------
console.log('== 2) W static wiring ==');
{
  const srcChannels = read(join(SHELL, 'src', 'shared', 'channels.ts'));
  const outChannels = read(join(SHELL_BUILD, 'shared', 'channels.js'));
  const srcPreload = read(join(SHELL, 'src', 'preload', 'index.ts'));
  const outPreload = read(join(SHELL_BUILD, 'preload', 'index.js'));
  const srcIpc = readShellIpcSource(join(SHELL, 'src', 'main'));
  const outIpc = readShellIpcSource(join(SHELL_BUILD, 'main'));

  check('W1-channel-whitelist', 'airplane:get/set 在 INVOKE_CHANNELS 白名单（源+产物）',
    srcChannels.includes("'airplane:get'") && srcChannels.includes("'airplane:set'") &&
    outChannels.includes('airplane:get') && outChannels.includes('airplane:set'),
    `src=${srcChannels.includes("'airplane:get'") && srcChannels.includes("'airplane:set'")} out=${outChannels.includes('airplane:get') && outChannels.includes('airplane:set')}`);

  // 编译产物白名单计数（真跑面）
  const channelMod = await import(pathToFileURL(join(SHELL_BUILD, 'shared', 'channels.js')).href);
  const invokeChannels = channelMod.INVOKE_CHANNELS ?? channelMod.default?.INVOKE_CHANNELS ?? [];
  check('W1b-channel-count', '编译产物 INVOKE_CHANNELS.length == 125（全量白名单对齐现行通道数）',
    invokeChannels.length === 125, `len=${invokeChannels.length}`);
  check('W2-preload-methods', 'preload getAirplaneState/setAirplaneState 两方法 invoke 两通道（源+产物）',
    srcPreload.includes("invoke('airplane:get')") && srcPreload.includes("invoke('airplane:set'") &&
    srcPreload.includes('getAirplaneState') && srcPreload.includes('setAirplaneState') &&
    outPreload.includes('airplane:get') && outPreload.includes('airplane:set') &&
    outPreload.includes('getAirplaneState') && outPreload.includes('setAirplaneState'));

  check('W3-main-handlers', 'main put(airplane:get/set) 两 handler 指向既有 M21 state 路由（源+产物；零新路由）',
    srcIpc.includes("put('airplane:get'") && srcIpc.includes("put('airplane:set'") &&
    srcIpc.includes("'/v1/juscite.airplane.gate/state'") &&
    outIpc.includes('airplane:get') && outIpc.includes('airplane:set') &&
    outIpc.includes('/v1/juscite.airplane.gate/state'));

  const sectionSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'settings-section-general.tsx'));
  const settingsViewSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'SettingsView.tsx'));
  const zhLoc = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'zh', 'settings.json'));
  const enLoc = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'en', 'settings.json'));
  const sectionCardsSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'settings-section-general-cards.tsx'));
  const cardAt = sectionSrc.indexOf('<AirplaneModeCard t={t} />');
  const generalCardAt = sectionSrc.indexOf('<GeneralPreferencesCard ctx={ctx} />');
  check('W4-renderer-first-screen', '设置首屏专门开关：AirplaneModeCard 在 general 段第一卡（位于 GeneralPreferencesCard/sectionGeneral 卡之前=首屏可见，DoD②）+探针锚 data-97-airplane-toggle+读写走 getAirplaneState/setAirplaneState+SettingsView 缺省段=general',
    cardAt >= 0 && generalCardAt > cardAt && sectionCardsSrc.includes("title={t('sectionGeneral')}") &&
    sectionSrc.includes('data-97-airplane-toggle') &&
    sectionSrc.includes('getAirplaneState') && sectionSrc.includes('setAirplaneState') &&
    settingsViewSrc.includes("useState<SettingsCategory>('general')"),
    `cardAt=${cardAt} generalCardAt=${generalCardAt}`);

  check('W5-i18n-a26-copy', 'i18n zh/en 跑路版 A26 文案锚（zh「开启离线模式，禁止 Juscite 联网」逐字）+状态/失败具名键',
    zhLoc.includes('airplaneMode') && zhLoc.includes('开启离线模式，禁止 Juscite 联网') &&
    zhLoc.includes('airplaneModeOn') && zhLoc.includes('airplaneModeLoadFailed') &&
    enLoc.includes('airplaneMode') && enLoc.includes('Enable offline mode') &&
    enLoc.includes('airplaneModeOn') && enLoc.includes('airplaneModeLoadFailed'));

  // DSH 半成品不重蹈：开关状态面无 localStorage 读写（状态走 IPC；真源=runtime 模块库；
  // 断言=零 localStorage 成员访问，注释里的退役注记措辞不算数）
  check('W6-no-localstorage', '非 localStorage 负向钉：general 段零 localStorage 成员访问（状态经 IPC，持久真源=runtime 模块库）',
    sectionSrc.includes('getAirplaneState') && !/localStorage\s*\./.test(sectionSrc));

  const gateSrc = read(join(RT, 'src', 'modules', 'airplane-gate.ts'));
  const routeRegs = (gateSrc.match(/ctx\.routes\.register\(/g) ?? []).length
    || (gateSrc.match(/\[\s*'(?:GET|POST)'\s*,\s*`\$\{p\}\/(?:state|outbound-check)`/g) ?? []).length;
  check('W7-i1-zero-new-routes', 'I-1 不动：runtime airplane-gate.ts 路由注册仍恰 3 条（GET/POST state + outbound-check，零增长）',
    routeRegs === 3, `routes=${routeRegs}`);
}

// ---------------------------------------------------------------------------
// 3) 壳 main 编译产物 buildHandlers —— 薄代理行为真测
// ---------------------------------------------------------------------------
console.log('== 3) shell compiled handlers (buildHandlers) ==');
// createRequire 基点=main/ipc.js 本身 → 同目录 './ipc.js'（dirname=main）
const shellRequire = createRequire(join(SHELL_BUILD, 'main', 'ipc.js'));
const ipcMod = shellRequire('./ipc.js');
const handlers = ipcMod.buildHandlers({
  settings: {}, secrets: {}, logs: { append: () => {} }, files: {}, updater: {},
  templates: {}, templateSources: {}, history: {}, debugTraces: {},
  diagnostics: { record: () => {} },
  getMainWindow: () => null, broadcast: () => {},
  runtime: { request: () => { throw new Error('probe: runtime placeholder replaced in section 4'); } },
});
check('P1-handlers-restored', '壳 handler 面恰有两通道实现（airplane:get/set 均 R 态，非响亮桩）',
  typeof handlers.get('airplane:get') === 'function' && typeof handlers.get('airplane:set') === 'function');

{
  let named = '';
  try {
    await handlers.get('airplane:set')({ enabled: 'yes' });
  } catch (e) {
    named = e instanceof Error ? e.message : String(e);
  }
  check('P2-set-guard', 'airplane:set 非 boolean enabled → 具名 throw（壳外边界防御，先于 runtime 校验）',
    named.includes('airplane:set requires boolean enabled'), named);
}

// ---------------------------------------------------------------------------
// 4) 全链行为：buildHandlers ↔ 真 runtime serve-entry（HEAD 构建，stub delegate）
// ---------------------------------------------------------------------------
console.log('== 4) full chain: shell handler -> runtime M21 gate ==');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-97-rt-'));
let rt = null;
const spawnRt97 = () => {
  const child = spawn(runtimeNode(), [join(RT_BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(PORT), '--data-dir', dataDir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const handle = { child, dataDir, base: `http://127.0.0.1:${PORT}`, token: TOKEN, stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    handle.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) handle.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (handle.stderr += String(d)));
  child.on('exit', () => (handle.dead = true));
  return handle;
};

/** RuntimeRequestResult 形状的 loopback HTTP（=RuntimeSupervisor.request 逐位同款纪律）。 */
function runtimeRequest(path, method, body) {
  return new Promise((resolve, reject) => {
    const headers = { accept: 'application/json', authorization: `Bearer ${TOKEN}` };
    if (body !== undefined && body !== '') headers['content-type'] = 'application/json';
    const rq = http.request({ host: '127.0.0.1', port: PORT, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const status = res.statusCode ?? 0;
        resolve({ ok: status >= 200 && status < 300, status, body: Buffer.concat(chunks).toString('utf8') });
      });
      res.on('error', reject);
    });
    rq.setTimeout(20000, () => rq.destroy(new Error(`probe loopback timeout: ${method} ${path}`)));
    rq.on('error', reject);
    if (body !== undefined && body !== '') rq.write(body);
    rq.end();
  });
}

try {
  rt = spawnRt97();
  const ready = await waitReady(rt, 90000);
  if (check('P3-runtime-ready', 'HEAD runtime 起服就绪（JUSCITE_READY，stub delegate）', Boolean(ready), rt.stderr.slice(-200))) {
    // buildHandlers 纯函数幂等——重建一份指向真 runtime 的 handlers
    const wiredHandlers = ipcMod.buildHandlers({
      settings: {}, secrets: {}, logs: { append: () => {} }, files: {}, updater: {},
      templates: {}, templateSources: {}, history: {}, debugTraces: {},
      diagnostics: { record: () => {} },
      getMainWindow: () => null, broadcast: () => {},
      runtime: { request: (path, method, body) => runtimeRequest(path, method, body) },
    });
    const airplaneGet = wiredHandlers.get('airplane:get');
    const airplaneSet = wiredHandlers.get('airplane:set');

    const init = await airplaneGet(undefined);
    const initJson = JSON.parse(init.body);
    check('P4-get-initial', 'airplane:get 初始 {enabled:false}（默认在线；RuntimeRequestResult 裸面 body 原文）',
      init.ok === true && init.status === 200 && initJson.enabled === false, `${init.status} ${init.body.slice(0, 120)}`);

    const on = await airplaneSet({ enabled: true, reason: 'probe-97 离线演练' });
    const onJson = JSON.parse(on.body);
    check('P5-set-on', 'airplane:set {enabled:true} → 200 {enabled:true, reason 透传}（经真 HTTP 落模块库）',
      on.ok === true && on.status === 200 && onJson.enabled === true && onJson.reason === 'probe-97 离线演练', `${on.status} ${on.body.slice(0, 160)}`);

    const denied = await req(rt, '/v1/juscite.airplane.gate/outbound-check', { method: 'POST', body: { domain: 'mcp.example' } });
    check('P6-deny-while-on', 'DoD① 闸 on→出站具名拒绝：runtime outbound-check 403 policy_blocked（message 具名到域；穷举矩阵=probe-m21-outbound-gate）',
      denied.status === 403 && denied.json?.code === 'policy_blocked' && String(denied.json?.message ?? '').includes('mcp.example'),
      `${denied.status} ${JSON.stringify(denied.json).slice(0, 160)}`);

    // —— 重启持久（DoD②）：on 态杀子进程 → 同 dataDir 重 spawn → 状态与 deny 面同保持
    rt.child.kill('SIGKILL');
    await sleep(600);
    rt = spawnRt97();
    const ready2 = await waitReady(rt, 90000);
    if (check('R1-restart-ready', 'on 态重启：runtime 同 dataDir 重 spawn 就绪', Boolean(ready2), rt.stderr.slice(-160))) {
      const persisted = await airplaneGet(undefined);
      const persistedJson = JSON.parse(persisted.body);
      check('R2-state-persisted', 'DoD② 重启后保持：airplane:get 回读仍 on（真源=模块库单行，非壳侧第二份持久化）',
        persisted.ok === true && persistedJson.enabled === true, `${persisted.status} ${persisted.body.slice(0, 120)}`);
      const denied2 = await req(rt, '/v1/juscite.airplane.gate/outbound-check', { method: 'POST', body: { domain: 'laws.example' } });
      check('R3-deny-persisted', '重启后 deny 面同持久：outbound-check 仍 403 policy_blocked（不静默降级为缓存假成功）',
        denied2.status === 403 && denied2.json?.code === 'policy_blocked', `${denied2.status} ${JSON.stringify(denied2.json).slice(0, 120)}`);

      const dbFile = join(dataDir, 'modules', 'juscite.airplane.gate.db');
      check('R4-db-landing', '持久真源落位：<dataDir>/modules/juscite.airplane.gate.db（Host 偏好面=runtime 模块库，壳零双写）', existsSync(dbFile), dbFile);

      const off = await airplaneSet({ enabled: false });
      const offJson = JSON.parse(off.body);
      check('P7-set-off', 'airplane:set {enabled:false} → 200 {enabled:false}（DoD① off→全恢复前半）',
        off.ok === true && offJson.enabled === false, `${off.status} ${off.body.slice(0, 120)}`);
      const restored = await req(rt, '/v1/juscite.airplane.gate/outbound-check', { method: 'POST', body: { domain: 'mcp.example' } });
      check('P8-restore-allow', 'DoD① off→全恢复：同域 outbound-check 放行 {allowed:true}（开关可逆，§5.3 M21 不静默降级）',
        restored.status === 200 && restored.json?.allowed === true, `${restored.status} ${JSON.stringify(restored.json).slice(0, 120)}`);
    }
  }
} finally {
  if (rt) cleanupRt(rt);
  else try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
}

process.exit(finish('probe-97-airplane-switch'));
