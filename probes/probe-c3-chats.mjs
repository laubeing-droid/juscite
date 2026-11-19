#!/usr/bin/env node
/**
 * probe-c3-chats — C3 剩余·乙批 M11 业务会话桥（juscite.chats.bridge）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M11：「不新建模块——映射到
 * 主仓既有 threads 面 + 一个薄适配；核心 store.db 是唯一正解，不另建
 * chat_session/chat_message 表（否则 R3 双写）」。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + chats 1 = 102；1 条逐位追加（I-1）；
 *                   前 99 sha == 基线；capability 簿记 1 条；
 *   3. append409    POST /append → conflict(409) 具名拒绝（M4 红线：会话必须经
 *                   内核 turns 面；message 逐字含 POST /v1/threads/:id/turns）；
 *   4. dispose      disposeModule 后路由表还原 101；
 *   5. setCase      spawn stub 全链（core PATCH threads 薄适配，port-plan M11
 *                   「新增可选字段 caseId」）：POST threads → PATCH {caseId} →
 *                   GET :id 投影 caseId → PATCH {caseId:null} 清除 → 旧行为
 *                   PATCH {title} 照旧（b2-a4 兼容面）；GET threads 列表投影；
 *   6. no-new-table M4/R3 机检：store.db 无 chat_session/chat_message 表；
 *                   模块无自有 DB（dataDir/modules/ 不出现 juscite.chats.bridge.db）。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-chats.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode, Database } from './rig.mjs';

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
const BUILD = join(RT, `.probe-build-c3-chats-${process.pid}`);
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
  process.exit(finish('probe-c3-chats'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { CHATS_MODULE_NAME, mountChatsBridgeModule } = await imp('modules/chats-bridge.js');

// 装配：core 99 基线重放 → C2 → chats（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-chats-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mounted = mountChatsBridgeModule(router);

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, message: err?.message, ...err };
  }
};

// ---------------------------------------------------------------------------
// 2) mount：102 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 102（core 99 + C2 2 + chats 1）', lines.length === 102, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'chats 拒绝面逐位追加在 [101]', lines[101] === 'POST /v1/juscite.chats.bridge/append', `at101=${lines[101]}`);
  check('mount/capability', 'capability 簿记 1 条（juscite.chats.bridge.kernel-only）',
    JSON.stringify(mounted.host.capabilitiesOf(CHATS_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.chats.bridge.kernel-only', title: 'Business chats ride the kernel threads face (append is refused, M4)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(CHATS_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) append 具名拒绝（M4 红线）
// ---------------------------------------------------------------------------
console.log('== 3) chats:append named refusal (M4) ==');
{
  const refused = await call('POST', '/v1/juscite.chats.bridge/append', { threadId: 't1', text: '绕过内核的消息' });
  check('append/409-named', 'POST /append → conflict(409) 且 message 逐字含内核正道（POST /v1/threads/:id/turns）',
    refused?.code === 'conflict' && refused?.status === 409 && String(refused?.message || '').includes('POST /v1/threads/:id/turns') && String(refused?.message || '').includes('M4'),
    JSON.stringify({ code: refused?.code, status: refused?.status, message: String(refused?.message || '').slice(0, 180) }));
  // GET 等其它动词不得命中（只有 POST 拒绝面，防止拒绝面被挪用为读面）
  const wrongVerb = await call('GET', '/v1/juscite.chats.bridge/append', undefined);
  check('append/verb-locked', 'GET /append 无路由（拒绝面只对 POST 生效，不开第二协议）', wrongVerb?.noRoute === true, JSON.stringify(wrongVerb));
}

// ---------------------------------------------------------------------------
// 4) dispose
// ---------------------------------------------------------------------------
console.log('== 4) dispose ==');
{
  mounted.host.disposeModule(CHATS_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(chats) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
}

// ---------------------------------------------------------------------------
// 5+6) spawn：setCase 薄适配全链 + 无新表机检
// ---------------------------------------------------------------------------
console.log('== 5) spawn: setCase via core PATCH threads ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18999', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18999', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  // 注意：本探针不用 cleanupRt（它会先 rmSync dataDir）——r3 机检要在子进程
  // 退出后、清理前打开 store.db，故手动 kill/等退出/开库/再清理
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY，真实装配态）', Boolean(ready), rt.stderr.slice(-200))) {
      const created = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'chats 桥探针会话' } });
      const tid = created.json?.id;
      check('spawn/thread-created', 'POST threads（chats:new 的 core 映射）→ 200 {id}', created.status === 200 && typeof tid === 'string', `${created.status} ${JSON.stringify(created.json).slice(0, 120)}`);

      const set = await req(rt, `/v1/threads/${tid}`, { method: 'PATCH', body: { caseId: 'case_2026_001' } });
      check('spawn/setcase', 'PATCH threads {caseId}（chats:setCase 薄适配）→ 投影 caseId',
        set.status === 200 && set.json?.caseId === 'case_2026_001', `${set.status} ${JSON.stringify(set.json).slice(0, 160)}`);

      const got = await req(rt, `/v1/threads/${tid}`, { method: 'GET' });
      check('spawn/setcase-readback', 'GET threads/:id 回读 caseId=case_2026_001', got.json?.caseId === 'case_2026_001', JSON.stringify(got.json).slice(0, 160));

      const cleared = await req(rt, `/v1/threads/${tid}`, { method: 'PATCH', body: { caseId: null } });
      check('spawn/setcase-clear', 'PATCH {caseId:null} → 关联清除（投影不出现 caseId）',
        cleared.status === 200 && cleared.json?.caseId === undefined, `${cleared.status} ${JSON.stringify(cleared.json).slice(0, 160)}`);

      const legacy = await req(rt, `/v1/threads/${tid}`, { method: 'PATCH', body: { title: '改名照旧' } });
      check('spawn/legacy-patch', '旧字段 PATCH {title} 行为零变化（probe-b2-a4 兼容面）',
        legacy.status === 200 && legacy.json?.title === '改名照旧' && legacy.json?.caseId === undefined, `${legacy.status} ${JSON.stringify(legacy.json).slice(0, 160)}`);

      const list = await req(rt, '/v1/threads', { method: 'GET' });
      check('spawn/list-projection', 'GET threads（chats:sessions 映射）命中会话', list.status === 200 && Array.isArray(list.json?.threads) && list.json.threads.some((t) => t.id === tid), `${list.status} ${JSON.stringify(list.json).slice(0, 120)}`);

      const refused = await req(rt, '/v1/juscite.chats.bridge/append', { method: 'POST', body: { threadId: tid, text: 'x' } });
      check('spawn/append-409', '真实装配态 POST /append → 409 conflict（M4 具名拒绝）', refused.status === 409 && refused.json?.code === 'conflict', `${refused.status} ${JSON.stringify(refused.json).slice(0, 140)}`);
    }
  } finally {
    // 手动退役：只 kill 不删目录（r3 机检要开 store.db；SIGKILL 后 WAL 由
    // 下一次普通打开自动 recover）
    try { rt.child.kill('SIGKILL'); } catch {}
    const t0 = Date.now();
    while (!rt.dead && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 100));
  }

  // M4/R3 机检：store.db 无 chat_session/chat_message；模块无自有 DB
  const storeDb = join(dir, 'juscite.db');
  const db = new Database(storeDb);
  try {
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name);
    check('r3/no-chat-tables', 'R3/M4 机检：store.db 无 chat_session / chat_message 表（会话本体唯一真源 = threads/turns/items）',
      !tables.includes('chat_session') && !tables.includes('chat_message'), tables.filter((t) => t.includes('chat')).join(',') || 'no chat tables');
  } finally {
    try { db.close(); } catch {}
  }
  const bridgeDb = join(dir, 'modules', `${CHATS_MODULE_NAME}.db`);
  check('r3/no-module-db', 'M11 验收草案：模块不产生自有 DB（dataDir/modules/ 无 juscite.chats.bridge.db）', !existsSync(bridgeDb), bridgeDb);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-chats'));
