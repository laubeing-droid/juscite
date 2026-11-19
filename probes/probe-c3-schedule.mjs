#!/usr/bin/env node
/**
 * probe-c3-schedule — C3 续批 M09 日程（juscite.schedule.board）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M09 + §5.7「借」档 +
 * U-16 判定：legal-cn-cases lcr/fees.py（费用分位）/lcr/money.py（金额算术）
 * 无期间计算面 → 新写 + 借 money.py 半开段口径（返回值 basis 具名）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + schedule 6 = 107；6 条逐位追加（I-1）；
 *                   前 99 sha == 基线；
 *   3. crud         POST events（title/start 必填、负段拒绝）→ GET 列表 →
 *                   PATCH 改期 → DELETE；缺 title/start → validation_error；
 *   4. remind       窗口 [start-lead, start+window]：窗内 → due+dispatched+
 *                   notification 载荷；同窗口重复 → already_dispatched
 *                   （**缺陷修正具名断言**：opencode 版内存 Set → 持久化去重账）；
 *                   窗前 → before_window；窗后 → after_window；
 *   5. restart      disposeModule → 同 DB 重挂 → remind → already_dispatched
 *                   （去重账持久化跨重启，修正项具名）；
 *   6. deadline     GET deadline?start&days → 日历算术 + basis.
 *                   legalApplicabilityVerified===false + namedBasis 含「新写
 *                   （U-16」（判定依据具名）；非法入参 → validation_error；
 *   7. timer        Config reminder.mode=interval → 定时器在位；off → 无；
 *   8. dispose      disposeModule 后路由表还原 101；
 *   9. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry）：
 *                   POST→GET→deadline→200。
 *
 * 用法：node probes/probe-c3-schedule.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'GET /v1/workspace/status', 'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal', 'GET /v1/threads/:id/todos', 'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos', 'POST /v1/threads/:id/compact', 'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context', 'POST /v1/runtime/office-fallback/mark', 'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status', 'POST /v1/runtime/approvals/ask', 'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id', 'POST /v1/user-inputs/:id', 'POST /v1/user-input/:id', 'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments', 'POST /v1/attachments', 'POST /v1/attachments/from-file', 'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id', 'GET /v1/attachments/:id/content', 'GET /v1/memory', 'POST /v1/memory',
  'GET /v1/memory/diagnostics', 'PATCH /v1/memory/:id', 'DELETE /v1/memory/:id', 'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search', 'GET /v1/knowledge/agent-sources', 'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics', 'GET /v1/knowledge/tree', 'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text', 'GET /v1/knowledge/file/absolute-path', 'POST /v1/knowledge/file',
  'GET /v1/knowledge/file', 'DELETE /v1/knowledge/file', 'POST /v1/knowledge/move', 'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action', 'POST /v1/knowledge/:action', 'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub', 'POST /v1/knowledge/:action/:sub', 'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills', 'POST /v1/skills/refresh', 'POST /v1/skills/install', 'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status', 'GET /v1/learning-iteration/list', 'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel', 'GET /v1/learning-iteration/:id', 'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools', 'GET /v1/runtime/models', 'GET /v1/runtime/mcp/catalog', 'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh', 'GET /v1/runtime/tool-catalog', 'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run', 'GET /v1/runtime/delegation/diagnostics', 'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login', 'POST /v1/runtime/auth/cancel', 'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate', 'GET /v1/threads/:id/review', 'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review', 'GET /data-compliance/environment', 'POST /data-compliance/tasks',
  'GET /data-compliance/tasks', 'GET /data-compliance/tasks/:id', 'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress', 'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input', 'GET /v1/runtime/data-compliance/tasks/:id', 'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 99) { console.error('FATAL: baseline must be 99'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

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

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { SCHEDULE_MODULE_NAME, mountScheduleBoardModule } = await imp('modules/schedule-board.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-schedule-'));
const scheduleDb = join(dataDir, 'modules', `${SCHEDULE_MODULE_NAME}.db`);
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
let mounted = mountScheduleBoardModule(router, { dbPath: scheduleDb });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, ...err };
  }
};

// ---------------------------------------------------------------------------
// 2) mount
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const SCHEDULE_ROUTES = [
  'POST /v1/juscite.schedule.board/events',
  'GET /v1/juscite.schedule.board/events',
  'PATCH /v1/juscite.schedule.board/events/:id',
  'DELETE /v1/juscite.schedule.board/events/:id',
  'POST /v1/juscite.schedule.board/events/:id/remind',
  'GET /v1/juscite.schedule.board/deadline',
];
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 107（core 99 + C2 2 + schedule 6）', lines.length === 107, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'schedule 6 条逐位追加在 C2 之后：[101..106]', SCHEDULE_ROUTES.every((want, i) => lines[101 + i] === want),
    JSON.stringify(lines.slice(101, 107)));
}

// ---------------------------------------------------------------------------
// 3) CRUD
// ---------------------------------------------------------------------------
console.log('== 3) crud ==');
{
  const created = await call('POST', '/v1/juscite.schedule.board/events', { title: '举证期限截止', start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T10:00:00.000Z', remindLeadMinutes: 30 });
  check('create/ok', 'POST events → {id:evt_*, start/end/remindLeadMinutes 透传}',
    typeof created?.id === 'string' && created.id.startsWith('evt_') && created.start === '2026-12-01T09:00:00.000Z' && created.remindLeadMinutes === 30,
    JSON.stringify(created));
  const negSeg = await call('POST', '/v1/juscite.schedule.board/events', { title: '负段', start: '2026-12-02T09:00:00.000Z', end: '2026-12-01T09:00:00.000Z' });
  check('create/negative-segment', 'end < start（负段，借 money.py 半开段口径）→ validation_error',
    negSeg?.thrown === true && negSeg?.code === 'validation_error', JSON.stringify({ code: negSeg?.code, thrown: negSeg?.thrown }));
  const noTitle = await call('POST', '/v1/juscite.schedule.board/events', { start: '2026-12-01T09:00:00.000Z' });
  const noStart = await call('POST', '/v1/juscite.schedule.board/events', { title: 'x' });
  check('create/bad-inputs', '缺 title / 缺 start → validation_error',
    noTitle?.code === 'validation_error' && noStart?.code === 'validation_error', JSON.stringify({ noTitle: noTitle?.code, noStart: noStart?.code }));
  const listed = await call('GET', '/v1/juscite.schedule.board/events', undefined);
  check('create/list', 'GET events 命中（start 升序）', Array.isArray(listed?.events) && listed.events.some((e) => e.id === created.id), JSON.stringify(listed).slice(0, 160));

  const patched = await call('PATCH', `/v1/juscite.schedule.board/events/${created.id}`, { start: '2026-12-05T09:00:00.000Z', end: '2026-12-05T10:00:00.000Z' });
  check('patch/ok', 'PATCH events/:id 改期生效（updatedAt 递增；end 随迁不落负段）', patched?.start === '2026-12-05T09:00:00.000Z' && patched?.end === '2026-12-05T10:00:00.000Z' && patched.updatedAt >= created.updatedAt, JSON.stringify(patched));
  const patchMissing = await call('PATCH', '/v1/juscite.schedule.board/events/evt_nope', { title: 'y' });
  check('patch/notfound', 'PATCH unknown id → not_found(404)', patchMissing?.code === 'not_found' && patchMissing?.status === 404, JSON.stringify({ code: patchMissing?.code }));

  const gone = await call('DELETE', `/v1/juscite.schedule.board/events/${created.id}`, undefined);
  check('delete/ok', 'DELETE events/:id → {deleted}', gone?.deleted === created.id, JSON.stringify(gone));
  const delAgain = await call('DELETE', `/v1/juscite.schedule.board/events/${created.id}`, undefined);
  check('delete/notfound', 'DELETE unknown id → not_found(404)', delAgain?.code === 'not_found', JSON.stringify({ code: delAgain?.code }));
}

// ---------------------------------------------------------------------------
// 4) remind：窗口状态机 + 去重账
// ---------------------------------------------------------------------------
console.log('== 4) remind window state machine ==');
{
  const soon = await call('POST', '/v1/juscite.schedule.board/events', { title: '即将开庭', start: new Date(Date.now() + 5000).toISOString(), remindLeadMinutes: 30 });
  const far = await call('POST', '/v1/juscite.schedule.board/events', { title: '远期事项', start: new Date(Date.now() + 3600_000).toISOString(), remindLeadMinutes: 1 });
  const past = await call('POST', '/v1/juscite.schedule.board/events', { title: '已过期', start: new Date(Date.now() - 3600_000).toISOString(), remindLeadMinutes: 1 });

  const dueNow = await call('POST', `/v1/juscite.schedule.board/events/${soon.id}/remind`, undefined);
  check('remind/due', '窗内（start-lead ≤ now ≤ start+window）→ due+dispatched+notification 载荷（host.notification 消费形状）',
    dueNow?.due === true && dueNow?.dispatched === true && dueNow?.reason === 'in_window'
    && dueNow?.notification?.eventId === soon.id && typeof dueNow.notification.title === 'string' && typeof dueNow.window.from === 'string',
    JSON.stringify(dueNow).slice(0, 220));
  const again = await call('POST', `/v1/juscite.schedule.board/events/${soon.id}/remind`, undefined);
  check('remind/dedup', '同窗口重复 remind → already_dispatched（去重账，不重复派发）',
    again?.due === false && again?.reason === 'already_dispatched', JSON.stringify(again).slice(0, 200));

  const beforeWin = await call('POST', `/v1/juscite.schedule.board/events/${far.id}/remind`, undefined);
  check('remind/before-window', '窗前 → before_window 且 due=false', beforeWin?.due === false && beforeWin?.reason === 'before_window', JSON.stringify(beforeWin).slice(0, 200));
  const afterWin = await call('POST', `/v1/juscite.schedule.board/events/${past.id}/remind`, undefined);
  check('remind/after-window', '窗后 → after_window 且 due=false', afterWin?.due === false && afterWin?.reason === 'after_window', JSON.stringify(afterWin).slice(0, 200));
  const unknownRemind = await call('POST', '/v1/juscite.schedule.board/events/evt_nope/remind', undefined);
  check('remind/notfound', 'remind unknown id → not_found(404)', unknownRemind?.code === 'not_found', JSON.stringify({ code: unknownRemind?.code }));

  // 改期 = 新窗口，可再提醒（windowKey 锚定 start）
  const newStart = new Date(Date.now() + 3000).toISOString();
  await call('PATCH', `/v1/juscite.schedule.board/events/${soon.id}`, { start: newStart });
  const afterMove = await call('POST', `/v1/juscite.schedule.board/events/${soon.id}/remind`, undefined);
  check('remind/new-window', '改期后新窗口（windowKey 锚 start）→ 可再次 due+dispatched',
    afterMove?.due === true && afterMove?.reason === 'in_window', JSON.stringify(afterMove).slice(0, 200));

  globalThis.__soonId = soon.id;
}

// ---------------------------------------------------------------------------
// 5) restart：同 DB 重挂 → 去重账持久化（缺陷修正具名断言）+ timer 两态
// ---------------------------------------------------------------------------
console.log('== 5) restart dedup (named defect fix) + timer modes ==');
{
  const before = mounted.store.dispatchCount();
  mounted.host.disposeModule(SCHEDULE_MODULE_NAME);
  let lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('restart/dispose-restore', 'disposeModule 后路由表还原 101（C2 保留，只移除自己）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
  mounted = mountScheduleBoardModule(router, { dbPath: scheduleDb });
  const soonId = globalThis.__soonId;
  const afterRestart = await call('POST', `/v1/juscite.schedule.board/events/${soonId}/remind`, undefined);
  check('restart/dedup', '重启（dispose+重挂同 DB）后同窗口 remind → already_dispatched（持久化去重账，修正 opencode 版内存 Set 缺陷）',
    afterRestart?.reason === 'already_dispatched' && mounted.store.dispatchCount() === before,
    JSON.stringify({ reason: afterRestart?.reason, count: mounted.store.dispatchCount(), before }));

  // 7) timer：缺省 off 无定时器；interval 有（unref 不阻退出）
  check('timer/off', '缺省 mode=off → 无定时器（fail-closed：无投递通道不默认起扫）', mounted.timer() === undefined);
  mounted.host.disposeModule(SCHEDULE_MODULE_NAME);
  mounted = mountScheduleBoardModule(router, { dbPath: join(dataDir, 'modules', 'schedule-timer.db'), config: { reminder: { mode: 'interval', intervalSeconds: 30 } } });
  check('timer/interval', "Config reminder.mode='interval' → 定时器在位（unref 不阻退出）", !!mounted.timer());
  mounted.host.disposeModule(SCHEDULE_MODULE_NAME);
  mounted = mountScheduleBoardModule(router, { dbPath: scheduleDb });
}

// ---------------------------------------------------------------------------
// 6) deadline：新写期间算术 + 返回值具名判定依据
// ---------------------------------------------------------------------------
console.log('== 6) deadline (new-written, named basis) ==');
{
  const d = await call('GET', '/v1/juscite.schedule.board/deadline?start=2026-01-01&days=30', undefined);
  check('deadline/ok', 'deadline?start=2026-01-01&days=30 → 2026-01-31（纯日历算术）',
    d?.deadline === '2026-01-31' && d?.start === '2026-01-01' && d?.days === 30, JSON.stringify(d));
  check('deadline/basis', 'basis 具名判定依据：legalApplicabilityVerified===false + namedBasis 含「新写（U-16」',
    d?.basis?.legalApplicabilityVerified === false && String(d?.basis?.namedBasis || '').includes('新写（U-16'), JSON.stringify(d?.basis));
  const badDate = await call('GET', '/v1/juscite.schedule.board/deadline?start=nope&days=30', undefined);
  const badDays = await call('GET', '/v1/juscite.schedule.board/deadline?start=2026-01-01&days=99999', undefined);
  check('deadline/bad-inputs', '非法 start / 越界 days → validation_error',
    badDate?.code === 'validation_error' && badDays?.code === 'validation_error', JSON.stringify({ badDate: badDate?.code, badDays: badDays?.code }));
}

// ---------------------------------------------------------------------------
// 8) landing + dispose
// ---------------------------------------------------------------------------
console.log('== 8) landing + dispose ==');
{
  check('landing/db-file', '模块自有 DB 文件存在（<dataDir>/modules/juscite.schedule.board.db）', existsSync(scheduleDb), scheduleDb);
  check('landing/rows', 'store.count() >= 1（行真实落库）', mounted.store.count() >= 1, `count=${mounted.store.count()}`);
  mounted.host.disposeModule(SCHEDULE_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule 后路由表还原 101（多次重挂不残留，I-1 只移除自己）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
  check('dispose/status', '模块状态 = disposed', mounted.host.statusesList().filter((s) => s.id === SCHEDULE_MODULE_NAME).every((s) => s.status === 'disposed'));
}

// ---------------------------------------------------------------------------
// 9) spawn：stub runtime HTTP 全链
// ---------------------------------------------------------------------------
console.log('== 9) spawn: HTTP full chain (HEAD build serve-entry) ==');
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
{
  const rt = spawnHeadRt({ port: 18995 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const post = await req(rt, '/v1/juscite.schedule.board/events', { method: 'POST', body: { title: 'probe 日程', start: new Date(Date.now() + 60_000).toISOString() } });
      check('spawn/create-200', 'HTTP POST events → 200 {id, evt_}', post.status === 200 && typeof post.json?.id === 'string' && post.json.id.startsWith('evt_'), `${post.status} ${JSON.stringify(post.json)}`);
      const list = await req(rt, '/v1/juscite.schedule.board/events');
      check('spawn/list-200', 'HTTP GET events 命中', list.status === 200 && Array.isArray(list.json?.events) && list.json.events.some((e) => e.title === 'probe 日程'), `${list.status}`);
      const dl = await req(rt, '/v1/juscite.schedule.board/deadline?start=2026-02-01&days=14');
      check('spawn/deadline-200', 'HTTP deadline → 200 {deadline:2026-02-15, basis 具名}', dl.status === 200 && dl.json?.deadline === '2026-02-15' && dl.json?.basis?.legalApplicabilityVerified === false, `${dl.status} ${JSON.stringify(dl.json)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.schedule.board.db');
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.schedule.board.db', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-schedule'));
