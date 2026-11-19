#!/usr/bin/env node
/**
 * probe-c3-weixin — C3 剩余·乙批 M15 微信助手（juscite.weixin.link）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M15（「长轮询必须搬进
 * runtime」；iLink transport 缺省未注入 = login 面 503 fail-closed，外部协议
 * 默认不碰——与 jc/anonymizer 同型红线）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + weixin 5 = 106；5 条逐位追加（I-1）；
 *                   前 99 sha == 基线；capability 簿记（transport 未注入 =
 *                   state unavailable）；
 *   3. off-default  status → disconnected + transport:unconfigured；
 *                   login/start → 503 具名 capability_unavailable；disconnect
 *                   本地可用；
 *   4. statemachine 注入 fake transport：login:start → pending_qr（ticket 落
 *                   DB）→ verify 失败（errcode 记录、状态不翻）→ verify 成功 →
 *                   online；
 *   5. poll         游标推进 + 去重持久化（同批消息二次 poll fresh=0）+
 *                   errcode -14 → authReset + 游标重置 + 落回 disconnected；
 *   6. pure         splitWeixinMessage 1800 切分边界（1799/1800/1801/3600/空）；
 *                   nextBackoffMs 1.5s 起步/翻倍/30s 封顶/成功复位；
 *   7. dispose      disposeModule 后路由表还原 101；
 *   8. spawn        stub runtime 全链：真实装配态 status 200 + login 503 +
 *                   DB 落 <dataDir>/modules/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度、零外呼；断言绑定退出码。
 * 用法：node probes/probe-c3-weixin.mjs   （全绿 exit 0；破线 exit 1）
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

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-weixin-${process.pid}`);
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
  process.exit(finish('probe-c3-weixin'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { WEIXIN_MODULE_NAME, mountWeixinLinkModule, splitWeixinMessage, nextBackoffMs, WEIXIN_BACKOFF_START_MS, WEIXIN_BACKOFF_MAX_MS, WEIXIN_MESSAGE_CHUNK_CHARS } = await imp('modules/weixin-link.js');

// 装配：core 99 基线重放 → C2 → weixin（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-weixin-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mounted = mountWeixinLinkModule(router, { dbPath: join(dataDir, 'modules', `${WEIXIN_MODULE_NAME}.db`) });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, message: err?.message, ...err };
  }
};
const P = '/v1/juscite.weixin.link';

// ---------------------------------------------------------------------------
// 2) mount：106 条 + 追加位 + 前 99 sha + capability（未注入 = unavailable）
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 106（core 99 + C2 2 + weixin 5）', lines.length === 106, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  const expected = [
    `GET ${P}/link/status`, `POST ${P}/link/login/start`, `POST ${P}/link/login/verify`, `POST ${P}/link/disconnect`, `POST ${P}/link/poll`,
  ];
  check('mount/tail-pos', 'weixin 5 条逐位追加在 [101..105]', expected.every((want, i) => lines[101 + i] === want), JSON.stringify(lines.slice(101, 106)));
  const caps = mounted.host.capabilitiesOf(WEIXIN_MODULE_NAME);
  check('mount/capability-off', 'capability 簿记 1 条（transport 未注入 = state unavailable，fail-closed 可观测）',
    caps.length === 1 && caps[0]?.id === 'juscite.weixin.link.bridge' && caps[0]?.state?.status === 'unavailable' && caps[0]?.state?.enabled === false,
    JSON.stringify(caps));
}

// ---------------------------------------------------------------------------
// 3) 缺省关断（外部协议默认不碰）
// ---------------------------------------------------------------------------
console.log('== 3) default-off posture ==');
{
  const st = await call('GET', `${P}/link/status`, undefined);
  check('off/status', 'GET status → {status:disconnected, transport:unconfigured}（本地台账照常可读）',
    st?.status === 'disconnected' && st?.transport === 'unconfigured', JSON.stringify(st));

  const refused = await call('POST', `${P}/link/login/start`, undefined);
  check('off/login-503', 'login/start 无 transport → capability_unavailable(503) 具名（iLink 默认不碰）',
    refused?.code === 'capability_unavailable' && refused?.status === 503 && String(refused?.message || '').includes('iLink transport is not configured'),
    JSON.stringify({ code: refused?.code, status: refused?.status, message: String(refused?.message || '').slice(0, 140) }));

  const verifyOff = await call('POST', `${P}/link/login/verify`, { ticket: 't' });
  check('off/verify-503', 'login/verify 无 transport → 同款 503 具名', verifyOff?.code === 'capability_unavailable' && verifyOff?.status === 503, '');

  const disc = await call('POST', `${P}/link/disconnect`, undefined);
  check('off/disconnect-local', 'disconnect 不依赖远端 → {status:disconnected, disconnected:true}', disc?.disconnected === true, JSON.stringify(disc));
}

// ---------------------------------------------------------------------------
// 4) 状态机（fake transport 注入）
// ---------------------------------------------------------------------------
console.log('== 4) login state machine (fake transport) ==');
let pollCalls = 0;
let pollScript = [];
{
  mounted.setTransport({
    startLogin: async () => ({ ticket: 'tk_001', qrContent: 'weixin://qr/tk_001' }),
    verifyLogin: async ({ ticket }) => (ticket === 'tk_good' ? { ok: true } : { ok: false, errcode: 40029, message: 'invalid ticket' }),
    poll: async ({ cursor }) => {
      pollCalls += 1;
      const step = pollScript[pollCalls - 1] ?? { messages: [], nextCursor: cursor };
      return step;
    },
  });
  const caps = mounted.host.capabilitiesOf(WEIXIN_MODULE_NAME);
  check('sm/capability-on', '注入 transport 后 capability 翻 available', caps[0]?.state?.status === 'available' && caps[0]?.state?.enabled === true, JSON.stringify(caps[0]?.state));

  const started = await call('POST', `${P}/link/login/start`, undefined);
  check('sm/login-start', 'login:start → {status:pending_qr, ticket:tk_001, qrContent 回显}',
    started?.status === 'pending_qr' && started?.ticket === 'tk_001' && started?.qrContent === 'weixin://qr/tk_001', JSON.stringify(started));

  const stPending = await call('GET', `${P}/link/status`, undefined);
  check('sm/pending-persisted', 'pending_qr 落 DB（重启不丢状态）', stPending?.status === 'pending_qr', JSON.stringify({ status: stPending?.status }));

  const badVerify = await call('POST', `${P}/link/login/verify`, { ticket: 'tk_bad' });
  check('sm/verify-fail-409', 'verify 失败 → conflict(409) + errcode 明细，状态不翻 online',
    badVerify?.code === 'conflict' && badVerify?.status === 409 && badVerify?.details?.errcode === 40029, JSON.stringify({ code: badVerify?.code, status: badVerify?.status, details: badVerify?.details }));
  const stStill = await call('GET', `${P}/link/status`, undefined);
  check('sm/verify-fail-state', 'verify 失败后 status 仍 pending_qr（不静默翻态）', stStill?.status === 'pending_qr', JSON.stringify({ status: stStill?.status }));

  const okVerify = await call('POST', `${P}/link/login/verify`, { ticket: 'tk_good' });
  check('sm/verify-ok', 'verify 成功 → {status:online}', okVerify?.status === 'online', JSON.stringify(okVerify));
  const stOnline = await call('GET', `${P}/link/status`, undefined);
  check('sm/online-persisted', 'online 落 DB', stOnline?.status === 'online', JSON.stringify({ status: stOnline?.status }));
}

// ---------------------------------------------------------------------------
// 5) poll：游标推进 + 去重持久化 + -14 重置
// ---------------------------------------------------------------------------
console.log('== 5) poll: cursor + dedup + -14 reset ==');
{
  pollScript = [
    { messages: [{ id: 'm1', text: '第一条' }, { id: 'm2', text: '第二条' }], nextCursor: 'cur_2' },
    { messages: [{ id: 'm1', text: '第一条' }, { id: 'm2', text: '第二条' }, { id: 'm3', text: '第三条' }], nextCursor: 'cur_3' },
    { errcode: -14 },
  ];
  pollCalls = 0;
  const p1 = await call('POST', `${P}/link/poll`, undefined);
  check('poll/first', '首次 poll → fresh 2 条 + cursor 推进 cur_2', p1?.freshMessages?.length === 2 && p1?.cursor === 'cur_2' && p1?.authReset === false, JSON.stringify(p1).slice(0, 200));
  const p2 = await call('POST', `${P}/link/poll`, undefined);
  check('poll/dedup', '二次 poll 同批消息 → fresh 只剩 m1 新增 1 条（去重集合持久化，原版内存 Set 缺陷修正）',
    p2?.freshMessages?.length === 1 && p2?.freshMessages?.[0]?.id === 'm3' && p2?.cursor === 'cur_3', JSON.stringify(p2).slice(0, 200));
  const p3 = await call('POST', `${P}/link/poll`, undefined);
  check('poll/neg14', 'errcode -14 → authReset:true + 游标重置 + 落回 disconnected（原版 -14 重置语义）',
    p3?.authReset === true && p3?.cursor === '' && p3?.status === 'disconnected', JSON.stringify(p3).slice(0, 200));
  const stAfter = await call('GET', `${P}/link/status`, undefined);
  check('poll/neg14-persisted', '-14 后状态落 DB（disconnected + lastError 含 errcode -14）',
    stAfter?.status === 'disconnected' && String(stAfter?.lastError || '').includes('-14'), JSON.stringify(stAfter));
}

// ---------------------------------------------------------------------------
// 6) 纯函数：切分 + 退避
// ---------------------------------------------------------------------------
console.log('== 6) pure helpers ==');
{
  const empty = splitWeixinMessage('');
  check('pure/split-empty', '空文本切分 → []（不产空片）', Array.isArray(empty) && empty.length === 0, JSON.stringify(empty));
  const short = splitWeixinMessage('a'.repeat(WEIXIN_MESSAGE_CHUNK_CHARS - 1));
  check('pure/split-1799', '1799 字 → 1 片', short.length === 1 && short[0].length === 1799, `len=${short.length}`);
  const exact = splitWeixinMessage('b'.repeat(WEIXIN_MESSAGE_CHUNK_CHARS));
  check('pure/split-1800', '1800 字 → 1 片整（边界含）', exact.length === 1 && exact[0].length === 1800, `len=${exact.length}`);
  const over = splitWeixinMessage('c'.repeat(WEIXIN_MESSAGE_CHUNK_CHARS + 1));
  check('pure/split-1801', '1801 字 → 2 片且不丢字', over.length === 2 && over.reduce((n, s) => n + s.length, 0) === 1801, `chunks=${over.length}`);
  const long = splitWeixinMessage('d'.repeat(WEIXIN_MESSAGE_CHUNK_CHARS * 3));
  check('pure/split-5400', '5400 字 → 3 片', long.length === 3, `chunks=${long.length}`);

  check('pure/backoff-first-fail', '起步失败：1500 → 3000（翻倍）', nextBackoffMs(WEIXIN_BACKOFF_START_MS, false) === 3000, `got=${nextBackoffMs(WEIXIN_BACKOFF_START_MS, false)}`);
  check('pure/backoff-cap', '接近封顶：20000 失败 → 30000（封顶不溢出）', nextBackoffMs(20000, false) === WEIXIN_BACKOFF_MAX_MS, `got=${nextBackoffMs(20000, false)}`);
  check('pure/backoff-ok-reset', '成功 → 复位 1500（1.5s 起步同型）', nextBackoffMs(30000, true) === WEIXIN_BACKOFF_START_MS, `got=${nextBackoffMs(30000, true)}`);
}

// ---------------------------------------------------------------------------
// 7) dispose
// ---------------------------------------------------------------------------
console.log('== 7) dispose ==');
{
  mounted.host.disposeModule(WEIXIN_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(weixin) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
}

// ---------------------------------------------------------------------------
// 8) spawn：真实装配态（无 transport）
// ---------------------------------------------------------------------------
console.log('== 8) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '19001', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:19001', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY，真实装配态）', Boolean(ready), rt.stderr.slice(-200))) {
      const st = await req(rt, `${P}/link/status`);
      check('spawn/status-200', 'HTTP GET status → 200 {status:disconnected, transport:unconfigured}', st.status === 200 && st.json?.transport === 'unconfigured', `${st.status} ${JSON.stringify(st.json).slice(0, 160)}`);
      const login = await req(rt, `${P}/link/login/start`, { method: 'POST', body: {} });
      check('spawn/login-503', 'HTTP POST login/start → 503 具名（真实装配态 iLink 关断）', login.status === 503 && login.json?.code === 'capability_unavailable', `${login.status} ${JSON.stringify(login.json).slice(0, 140)}`);
      const dbFile = join(rt.dataDir, 'modules', `${WEIXIN_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.weixin.link.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-weixin'));
