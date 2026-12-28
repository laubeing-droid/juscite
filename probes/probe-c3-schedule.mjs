#!/usr/bin/env node
/**
 * probe-c3-schedule — 日程待办域搬迁承接门（2026-11-25，主-5 小木作搬迁·登记单
 * 规则 4；#124/文书域/技能域同款四步纪律）：runtime 过渡件 juscite.schedule.board
 * （M09 日程，C3 续批）退役后，承接面 = schedule-links DSH 插件 board.js
 * （/api/juscite-schedule-links/events 双面 + /events/update + /events/delete +
 * /events/remind + /deadline，5 条 G2 exact 路由；响应 JSON 逐字段保持 runtime
 * 版；存储零数据迁移=node:sqlite 直读直写 runtime 既有模块库文件）。
 *
 * 断言（材料 = 合成日程/合成期限；全池真装配）：
 *   1. build        HEAD 源码临时 tsc 构建（宿主真挂载段 + spawn 用）；
 *   2. mount        真宿主 mountFromManifest（真池 plugins.json 12 包）→
 *                   started=12/failed=0；schedule-links 在册（6 工具照旧+board
 *                   面 5 条 G2 exact 路由入柜台）；
 *   3. legacy       better-sqlite3（runtime 原驱动）按模块原 DDL 预写既有库
 *                   <JUSCITE_DATA_DIR>/modules/juscite.schedule.board.db →
 *                   插件 GET /events 读面命中 legacy 行（零数据迁移实证）；
 *   4. crud         POST events（title/start 必填、负段拒绝[money.py 半开段口径
 *                   具名]）→ GET 列表（start 升序）→ update 改期（end 随迁不落
 *                   负段）→ delete {deleted}；缺 title/start → validation_error；
 *                   unknown update/delete → not_found(404) 具名面 {code,message}；
 *   5. remind       窗口 [start-lead, start+window]：窗内 → due+dispatched+
 *                   notification 载荷（host.notification 消费形状）；同窗口重复 →
 *                   already_dispatched（**持久化去重账**——opencode 版内存 Set
 *                   缺陷修正的面延续）；窗前 → before_window；窗后 → after_window；
 *                   改期 = 新窗口可再提醒（windowKey 锚 start）；
 *   6. deadline     GET deadline?start&days → 日历算术 + basis.
 *                   legalApplicabilityVerified===false + namedBasis 含「新写
 *                   （U-16」（判定依据具名随迁）；非法入参 → validation_error；
 *   7. timer        模块面 staged 件 import 直测（合成 ctx 注入 mountBoardFace）：
 *                   缺省 mode=off → 无定时器（fail-closed）；mode=interval →
 *                   定时器在位（unref 不阻退出）；dispose effect 清除；
 *   8. restart      disposeAll → G2 柜台清空 → 同 JUSCITE_DATA_DIR 重挂 →
 *                   remind → already_dispatched（去重账跨重启持久化）；
 *   9. spawn        HEAD build serve-entry（真实装配态）：POST → GET → deadline
 *                   全链经 /v1/dsh/plugin-api/* 分派行；旧 runtime 路由行
 *                   /v1/juscite.schedule.board/* → 404（退役实证）；模块库文件
 *                   落 <dataDir>/modules/juscite.schedule.board.db（路径不变）。
 *
 * 口径：进程内真宿主 + 一次 stub spawn，零模型额度；测试一律合成材料；DSH_HOME
 * 与 links 库 env 重定向临时目录（真实 ~/.dsh 零接触）；board/tasks 库路径链
 * 不设覆盖键（生产注入面 = JUSCITE_DATA_DIR，探针同链验证）。
 * 用法：node probes/probe-c3-schedule.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode, EXPECTED_MODULES } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const API = '/api/juscite-schedule-links';
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-schedule-links';
const SL_MODULE = 'juscite.bridge.juscite-schedule-links';

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-schedule-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-c3-schedule'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

// ---------------------------------------------------------------------------
// 2) 真宿主 mountFromManifest（真池）+ legacy 库预写
// ---------------------------------------------------------------------------
console.log('== 2) real-host mount + legacy DB seed ==');
const hostDataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-schedule-host-'));
// env 卫生（b7-08 家族口径）：DSH_HOME 与 links 库重定向；board/tasks 库链不设
// 覆盖键（生产注入面 = JUSCITE_DATA_DIR，探针同链验证）。
process.env.DSH_HOME = join(hostDataDir, 'dsh-home');
process.env.JUSCITE_SCHEDULE_LINKS_DB = join(hostDataDir, 'sl-links', 'links.db');
process.env.JUSCITE_DATA_DIR = hostDataDir;
const boardDbPath = join(hostDataDir, 'modules', 'juscite.schedule.board.db');
{
  // legacy 行预写：better-sqlite3（runtime 原驱动）按模块原 DDL 落既有库路径——
  // 验证插件 node:sqlite 直读直写同一 SQLite 文件（零数据迁移实证）。
  const require = createRequire(pathToFileURL(join(RT, 'package.json')).href);
  const Database = require('better-sqlite3');
  mkdirSync(join(hostDataDir, 'modules'), { recursive: true });
  const db = new Database(boardDbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS schedule_event (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT,
    remind_lead_minutes INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS reminder_dispatch (
    event_id TEXT NOT NULL, window_key TEXT NOT NULL, dispatched_at INTEGER NOT NULL,
    PRIMARY KEY (event_id, window_key));`);
  db.prepare(`INSERT INTO schedule_event (id, title, start, end, remind_lead_minutes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run('evt_legacy_seed', '旧库庭审日程', '2027-06-01T09:00:00.000Z', null, 30, 1700000000000, 1700000000000);
  db.close();
}

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

const hostRoot = mkdtempSync(join(tmpdir(), 'juscite-c3-schedule-dsh-'));
const store = openStore(hostRoot);
const bus = new EventBus(store);
const host = new DshPluginHost({
  dataDir: hostRoot, store, bus,
  gate: new ApprovalGate(store, bus, { timeoutMs: 120_000 }),
  userInputGate: new UserInputGate(),
  approvalPolicy: 'auto',
  registerToolNames() {}, registerToolPolicies() {},
});
const POOL_MANIFEST = join(REPO_ROOT, 'plugins', 'dsh-engine', 'plugins.json');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('mount/pool', '真池 plugins.json → 精确 9 域真池 started=9 / failed=0 / skipped=0',
    JSON.stringify(report.started.map((r) => r.module).sort()) === JSON.stringify(EXPECTED_MODULES)
    && new Set(report.started.map((r) => r.module)).size === 9 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.length, failed: report.failed.map((r) => r.reason) }));
  check('mount/module', 'schedule-links 模块 juscite.bridge.juscite-schedule-links 在 started',
    report.started.some((r) => r.module === SL_MODULE), report.started.map((r) => r.module).join(','));
  const routes = host.connectionFetchRoutesList().filter((r) => r.pluginId === SL_MODULE).map((r) => r.path);
  const boardRoutes = [
    `${API}/events`,
    `${API}/events/update`,
    `${API}/events/delete`,
    `${API}/events/remind`,
    `${API}/deadline`,
  ];
  check('mount/board-routes', 'board 承接面 5 条 G2 exact 路由入柜台（schedule-links 包现合计 68 条路由）',
    boardRoutes.every((p) => routes.includes(p)) && routes.length === 68,
    `board=${boardRoutes.filter((p) => routes.includes(p)).length}/5 total=${routes.length}`);
}

const routeFetch = async (pathWithQuery, init) => {
  const path = pathWithQuery.split('?')[0]; // 柜台 exact 匹配只对 path；query 属 Request URL
  const route = host.connectionFetchRoutesList().find((r) => r.path === path);
  if (!route) throw new Error(`route ${path} not found on counter`);
  const res = await route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, init));
  return { status: res.status, json: await res.json().catch(() => null) };
};
const postJson = (path, body) => routeFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// ---------------------------------------------------------------------------
// 3) legacy 库零迁移实证
// ---------------------------------------------------------------------------
console.log('== 3) legacy DB zero-migration ==');
{
  const list = await routeFetch(`${API}/events`);
  check('legacy/read', 'legacy 行（better-sqlite3 预写 evt_legacy_seed）被插件 GET /events 读面命中（node:sqlite 同文件直读=零数据迁移）',
    list.status === 200 && Array.isArray(list.json?.events) && list.json.events.some((e) => e.id === 'evt_legacy_seed' && e.title === '旧库庭审日程'),
    JSON.stringify(list.json)?.slice(0, 160));
  check('legacy/shape', '读出行形状 = runtime ScheduleEventRow 原样（id/title/start/end/remindLeadMinutes/createdAt/updatedAt camelCase 七键）',
    list.json?.events?.every((e) => ['id', 'title', 'start', 'end', 'remindLeadMinutes', 'createdAt', 'updatedAt'].every((k) => k in e)) === true,
    JSON.stringify(list.json?.events?.[0])?.slice(0, 160));
}

// ---------------------------------------------------------------------------
// 4) CRUD（响应逐字段保持 runtime 版；错误面 {code,message}+status）
// ---------------------------------------------------------------------------
console.log('== 4) crud ==');
{
  const created = await postJson(`${API}/events`, { title: '举证期限截止', start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T10:00:00.000Z', remindLeadMinutes: 30 });
  check('create/ok', 'POST /events → {id:evt_*, start/end/remindLeadMinutes 透传}（camelCase 形状零变）',
    created.status === 200 && typeof created.json?.id === 'string' && created.json.id.startsWith('evt_')
    && created.json.start === '2026-12-01T09:00:00.000Z' && created.json.remindLeadMinutes === 30,
    JSON.stringify(created.json));
  const negSeg = await postJson(`${API}/events`, { title: '负段', start: '2026-12-02T09:00:00.000Z', end: '2026-12-01T09:00:00.000Z' });
  check('create/negative-segment', 'end < start（负段，借 money.py 半开段口径）→ validation_error 400 具名（原文随迁）',
    negSeg.status === 400 && negSeg.json?.code === 'validation_error'
    && String(negSeg.json?.message).includes('half-open segment convention; negative segment rejected'),
    JSON.stringify(negSeg));
  const noTitle = await postJson(`${API}/events`, { start: '2026-12-01T09:00:00.000Z' });
  const noStart = await postJson(`${API}/events`, { title: 'x' });
  check('create/bad-inputs', '缺 title / 缺 start → validation_error（原文随迁）',
    noTitle.json?.code === 'validation_error' && String(noTitle.json?.message).includes('event needs a non-empty string title')
    && noStart.json?.code === 'validation_error' && String(noStart.json?.message).includes('event start must be an ISO datetime string'),
    JSON.stringify({ noTitle: noTitle.json, noStart: noStart.json }));

  const listed = await routeFetch(`${API}/events`);
  check('create/list', 'GET /events 命中（start 升序）+ {events,count} 形状零变',
    listed.status === 200 && Array.isArray(listed.json?.events) && listed.json.events.some((e) => e.id === created.json.id) && typeof listed.json?.count === 'number',
    JSON.stringify(listed.json)?.slice(0, 160));

  const patched = await postJson(`${API}/events/update`, { id: created.json.id, start: '2026-12-05T09:00:00.000Z', end: '2026-12-05T10:00:00.000Z' });
  check('patch/ok', 'POST /events/update（动词路由 body 传 id=#124 批1b 形状）改期生效（updatedAt 递增；end 随迁不落负段）',
    patched.status === 200 && patched.json?.start === '2026-12-05T09:00:00.000Z' && patched.json?.end === '2026-12-05T10:00:00.000Z' && patched.json?.updatedAt >= created.json.createdAt,
    JSON.stringify(patched.json));
  const patchMissing = await postJson(`${API}/events/update`, { id: 'evt_nope', title: 'y' });
  check('patch/notfound', 'update unknown id → not_found(404) 具名 {code,message}',
    patchMissing.status === 404 && patchMissing.json?.code === 'not_found' && String(patchMissing.json?.message).includes('schedule event not found'),
    JSON.stringify(patchMissing));

  globalThis.__evId = created.json.id;
}

// ---------------------------------------------------------------------------
// 5) remind：窗口状态机 + 去重账
// ---------------------------------------------------------------------------
console.log('== 5) remind window state machine ==');
{
  const soon = await postJson(`${API}/events`, { title: '即将开庭', start: new Date(Date.now() + 5000).toISOString(), remindLeadMinutes: 30 });
  const far = await postJson(`${API}/events`, { title: '远期事项', start: new Date(Date.now() + 3600_000).toISOString(), remindLeadMinutes: 1 });
  const past = await postJson(`${API}/events`, { title: '已过期', start: new Date(Date.now() - 3600_000).toISOString(), remindLeadMinutes: 1 });

  const dueNow = await postJson(`${API}/events/remind`, { id: soon.json.id });
  check('remind/due', '窗内（start-lead ≤ now ≤ start+window）→ due+dispatched+notification 载荷（host.notification 消费形状：title/body/eventId/remindAt）',
    dueNow.status === 200 && dueNow.json?.due === true && dueNow.json?.dispatched === true && dueNow.json?.reason === 'in_window'
    && dueNow.json?.notification?.eventId === soon.json.id && typeof dueNow.json.notification.title === 'string' && typeof dueNow.json.window.from === 'string',
    JSON.stringify(dueNow.json).slice(0, 220));
  const again = await postJson(`${API}/events/remind`, { id: soon.json.id });
  check('remind/dedup', '同窗口重复 remind → already_dispatched（去重账，不重复派发）',
    again.status === 200 && again.json?.due === false && again.json?.reason === 'already_dispatched',
    JSON.stringify(again.json));

  const beforeWin = await postJson(`${API}/events/remind`, { id: far.json.id });
  check('remind/before-window', '窗前 → before_window 且 due=false', beforeWin.json?.due === false && beforeWin.json?.reason === 'before_window', JSON.stringify(beforeWin.json));
  const afterWin = await postJson(`${API}/events/remind`, { id: past.json.id });
  check('remind/after-window', '窗后 → after_window 且 due=false', afterWin.json?.due === false && afterWin.json?.reason === 'after_window', JSON.stringify(afterWin.json));
  const unknownRemind = await postJson(`${API}/events/remind`, { id: 'evt_nope' });
  check('remind/notfound', 'remind unknown id → not_found(404)', unknownRemind.status === 404 && unknownRemind.json?.code === 'not_found', JSON.stringify(unknownRemind));

  // 改期 = 新窗口，可再提醒（windowKey 锚定 start）
  const newStart = new Date(Date.now() + 3000).toISOString();
  await postJson(`${API}/events/update`, { id: soon.json.id, start: newStart });
  const afterMove = await postJson(`${API}/events/remind`, { id: soon.json.id });
  check('remind/new-window', '改期后新窗口（windowKey 锚 start）→ 可再次 due+dispatched',
    afterMove.json?.due === true && afterMove.json?.reason === 'in_window', JSON.stringify(afterMove.json));

  globalThis.__soonId = soon.json.id;
}

// ---------------------------------------------------------------------------
// 6) deadline：期间算术 + 返回值具名判定依据
// ---------------------------------------------------------------------------
console.log('== 6) deadline (named basis) ==');
{
  const d = await routeFetch(`${API}/deadline?start=2026-01-01&days=30`);
  check('deadline/ok', 'deadline?start=2026-01-01&days=30 → 2026-01-31（纯日历算术）',
    d.status === 200 && d.json?.deadline === '2026-01-31' && d.json?.start === '2026-01-01' && d.json?.days === 30, JSON.stringify(d.json));
  check('deadline/basis', 'basis 具名判定依据随迁：legalApplicabilityVerified===false + namedBasis 含「新写（U-16」',
    d.json?.basis?.legalApplicabilityVerified === false && String(d.json?.basis?.namedBasis || '').includes('新写（U-16'), JSON.stringify(d.json?.basis));
  const badDate = await routeFetch(`${API}/deadline?start=nope&days=30`);
  const badDays = await routeFetch(`${API}/deadline?start=2026-01-01&days=99999`);
  check('deadline/bad-inputs', '非法 start / 越界 days → validation_error（原文随迁）',
    badDate.json?.code === 'validation_error' && badDays.json?.code === 'validation_error',
    JSON.stringify({ badDate: badDate.json, badDays: badDays.json }));
}

// ---------------------------------------------------------------------------
// 7) timer：模块面 staged 件 import 直测（合成 ctx；缺省 off / interval 两态）
// ---------------------------------------------------------------------------
console.log('== 7) timer modes (module-face direct drive) ==');
let stagedBoardHref = '';
{
  const stagedRoot = join(hostRoot, 'dsh-plugins', 'staged');
  for (const dir of existsSync(stagedRoot) ? readdirSync(stagedRoot) : []) {
    try {
      const pj = JSON.parse(readFileSync(join(stagedRoot, dir, 'package.json'), 'utf8'));
      if (pj?.name === '@juscite/dsh-schedule-links') stagedBoardHref = pathToFileURL(join(stagedRoot, dir, 'board.js')).href;
    } catch { /* 非目标包 */ }
  }
  if (!check('timer/staged-locate', 'staged @juscite/dsh-schedule-links/board.js 定位（挂载期 staging 拷贝=实际运行件）', stagedBoardHref !== '', stagedBoardHref)) {
    process.exit(finish('probe-c3-schedule'));
  }
  const boardMod = await import(stagedBoardHref);
  const mkCtx = () => {
    const effects = [];
    return {
      effects,
      ctx: {
        effect: (fn) => { effects.push(fn); return () => {}; },
        connection: { fetch: { register: () => () => {} } },
      },
    };
  };
  // 缺省 off：无定时器（fail-closed——runtime 缺省原样）
  const offScope = mkCtx();
  const off = boardMod.mountBoardFace(offScope.ctx, {});
  check('timer/off', '缺省 mode=off → 无定时器（fail-closed：无投递通道不默认起扫；runtime 缺省原样）', off.timer() === undefined);
  // interval：定时器在位（unref 不阻退出）；dispose effect 清除不抛
  const ivRoot = mkdtempSync(join(tmpdir(), 'juscite-c3-schedule-timer-'));
  const ivScope = mkCtx();
  const iv = boardMod.mountBoardFace(ivScope.ctx, { boardDbPath: join(ivRoot, 'timer.db'), reminder: { mode: 'interval', intervalSeconds: 30 } });
  check('timer/interval', "reminder.mode='interval' → 定时器在位（unref 不阻退出；runtime Config 语义原样）", !!iv.timer());
  let disposeOk = true;
  try {
    for (const fn of [...offScope.effects, ...ivScope.effects]) fn();
  } catch { disposeOk = false; }
  check('timer/dispose-effect', 'dispose effect（db.close + clearInterval）执行不抛（退役面）', disposeOk);
  try { rmSync(ivRoot, { recursive: true, force: true }); } catch { /* unref 不阻退出 */ }
}

// ---------------------------------------------------------------------------
// 8) restart：disposeAll → 同 JUSCITE_DATA_DIR 重挂 → 去重账持久化
// ---------------------------------------------------------------------------
console.log('== 8) restart dedup (named defect fix carries over) ==');
{
  await host.disposeAllAsync();
  check('restart/dispose', 'disposeAllAsync 后 G2 柜台清空且后台子进程释放', host.connectionFetchRoutesList().length === 0, `left=${host.connectionFetchRoutesList().length}`);
  // 重挂 = 新宿主实例（同 JUSCITE_DATA_DIR=同库文件；第 2 段已验全池 14 包装配，本段直挂 schedule-links 单包验跨重启去重账，避免重复全池 1.9 万文件 staging 致 240s 超时）。
  const store2 = openStore(mkdtempSync(join(tmpdir(), 'juscite-c3-schedule-dsh2-')));
  const bus2 = new EventBus(store2);
  const host2 = new DshPluginHost({
    dataDir: mkdtempSync(join(tmpdir(), 'juscite-c3-schedule-dsh2-host-')), store: store2, bus: bus2,
    gate: new ApprovalGate(store2, bus2, { timeoutMs: 120_000 }),
    userInputGate: new UserInputGate(),
    approvalPolicy: 'auto',
    registerToolNames() {}, registerToolPolicies() {},
  });
  const rows2 = await host2.mountPackage(join(REPO_ROOT, 'plugins', 'dsh-engine', 'schedule-links'));
  check('restart/remount', '新宿主同 JUSCITE_DATA_DIR 重挂 schedule-links（同库文件）→ started=1/failed=0',
    rows2.length === 1 && rows2[0].status === 'started', JSON.stringify(rows2.map((r) => ({ status: r.status, reason: r.reason }))));
  const route2 = host2.connectionFetchRoutesList().find((r) => r.path === `${API}/events/remind`);
  const res2 = await route2.fetch(new Request(`http://127.0.0.1${API}/events/remind`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: globalThis.__soonId }) }));
  const afterRestart = { status: res2.status, json: await res2.json().catch(() => null) };
  check('restart/dedup', '重启（新宿主同 DB）后已派发窗口 remind → already_dispatched（持久化去重账跨重启——opencode 版内存 Set 缺陷修正在承接面延续）',
    afterRestart.json?.reason === 'already_dispatched', JSON.stringify(afterRestart.json));
  await host2.disposeAllAsync();
}

// ---------------------------------------------------------------------------
// 9) spawn：HEAD build serve-entry HTTP 全链（真实装配态）
// ---------------------------------------------------------------------------
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-sched-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: `http://127.0.0.1:${port}`, token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  return rt;
};
console.log('== 9) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const rt = spawnHeadRt({ port: 18995 });
  try {
    const ready = await waitReady(rt, 90000);
    // 就绪窗口 90s 家族口径（DSH 池 12 包首启 staging 在慢速盘/AV 节流下可 >15s）。
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      // 日程待办域搬迁（2026-11-25）：池挂载=listen 后异步装配（serve-entry
      // void mountFromManifest，时序语义既有）——JUSCITE_READY ≠ 池挂载完成。
      // 就绪门=轮询 schedule-links /state 至 200（装配序第 6 包到位=其前 5 包
      // 全到位；本探针断言面只打 schedule-links 承接面=第 6 包，其后包零依赖）
      // ——断言面增强非弱化（池装配完成具名可观测）。
      let poolMounted = false;
      for (let i = 0; i < 240 && !poolMounted; i += 1) {
        try {
          const st = await req(rt, '/v1/dsh/plugin-api/api/juscite-schedule-links/state');
          poolMounted = st.status === 200;
        } catch { /* 未就绪继续轮询 */ }
        if (!poolMounted) await new Promise((r) => setTimeout(r, 250));
      }
      check('spawn/pool-mounted', 'DSH 池异步装配至 schedule-links（/state → 200；装配序第 6 包到位=其前全到位）', poolMounted, 'polled 60s');
      const post = await req(rt, `${PLUGIN_API}/events`, { method: 'POST', body: { title: 'probe 日程', start: new Date(Date.now() + 60_000).toISOString() } });
      check('spawn/create-200', 'HTTP POST /v1/dsh/plugin-api/api/juscite-schedule-links/events → 200 {id, evt_}', post.status === 200 && typeof post.json?.id === 'string' && post.json.id.startsWith('evt_'), `${post.status} ${JSON.stringify(post.json)}`);
      const list = await req(rt, `${PLUGIN_API}/events`);
      check('spawn/list-200', 'HTTP GET events（分派行）命中', list.status === 200 && Array.isArray(list.json?.events) && list.json.events.some((e) => e.title === 'probe 日程'), `${list.status}`);
      const dl = await req(rt, `${PLUGIN_API}/deadline?start=2026-02-01&days=14`);
      check('spawn/deadline-200', 'HTTP deadline → 200 {deadline:2026-02-15, basis 具名}', dl.status === 200 && dl.json?.deadline === '2026-02-15' && dl.json?.basis?.legalApplicabilityVerified === false, `${dl.status} ${JSON.stringify(dl.json)}`);
      const retired = await req(rt, '/v1/juscite.schedule.board/events');
      check('spawn/retired-404', '旧 runtime 路由行 /v1/juscite.schedule.board/events → 404（退役实证）', retired.status === 404, `${retired.status} ${JSON.stringify(retired.json).slice(0, 120)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.schedule.board.db');
      check('spawn/db-landing', '真实装配态插件域 DB 落 runtime 旧路径 <dataDir>/modules/juscite.schedule.board.db（零数据迁移，路径不变）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(hostDataDir, { recursive: true, force: true }); } catch {}
try { rmSync(hostRoot, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-schedule'));
