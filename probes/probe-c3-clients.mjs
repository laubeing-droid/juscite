#!/usr/bin/env node
/**
 * probe-c3-clients — C3 剩余·甲批 M03 客户档案（juscite.clients.book）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M03 + §5.7（➖ 无适配：
 * 五个自有仓均无「客户」概念，R5 属「1、2 都不行 → 新写」）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + clients 5 = 106；5 条逐位追加（I-1）；
 *                   前 99 sha == 基线；capability 簿记 1 条；
 *   3. crud         POST clients → 回执 {id,name}；GET 列表命中；PATCH 改档
 *                   回读；缺 name → validation_error(400)；
 *   4. softref      两段式软引用（§5.3 M03 数据边界「软引用 + host 校验，
 *                   不建跨库外键」）：setCaseRefsLookup 注入引用回调后
 *                   GET :id/cases 回显案件引用；DELETE 有引用 → conflict(409)
 *                   具名拒绝（**不级联删**，M03 验收草案）；回调清空后
 *                   DELETE 成功；DELETE 不存在 → not_found(404)；
 *   5. dispose      disposeModule 后路由表还原 101；
 *   6. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry）：
 *                   POST/GET clients 200；模块 DB 落 <dataDir>/modules/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-clients.mjs   （全绿 exit 0；破线 exit 1）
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
const BUILD = join(RT, `.probe-build-c3-clients-${process.pid}`);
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
  process.exit(finish('probe-c3-clients'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { CLIENTS_MODULE_NAME, mountClientsBookModule } = await imp('modules/clients-book.js');

// 装配：core 99 基线重放 → C2 → clients（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-clients-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mounted = mountClientsBookModule(router, { dbPath: join(dataDir, 'modules', `${CLIENTS_MODULE_NAME}.db`) });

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
// 2) mount：106 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const EXPECTED_TAIL = [
  'POST /v1/juscite.clients.book/clients',
  'GET /v1/juscite.clients.book/clients',
  'PATCH /v1/juscite.clients.book/clients/:id',
  'DELETE /v1/juscite.clients.book/clients/:id',
  'GET /v1/juscite.clients.book/clients/:id/cases',
];
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 106（core 99 + C2 2 + clients 5）', lines.length === 106, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'clients 5 条逐位追加在 [101..105]', EXPECTED_TAIL.every((want, i) => lines[101 + i] === want), JSON.stringify(lines.slice(101, 106)));
  check('mount/prefix', 'clients 路由均带 /v1/juscite.clients.book/ 前缀（module_route_prefix 校验面）',
    lines.slice(101, 106).every((l) => l.includes('/v1/juscite.clients.book/')), JSON.stringify(lines.slice(101, 106)));
  check('mount/capability', 'capability 簿记 1 条（juscite.clients.book.roster，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(CLIENTS_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.clients.book.roster', title: 'Client roster (law-firm clients)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(CLIENTS_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) crud：建/列/改/负向
// ---------------------------------------------------------------------------
console.log('== 3) client CRUD ==');
let clientId = null;
{
  const created = await call('POST', '/v1/juscite.clients.book/clients', { name: '客户甲', contact: '13800000000', note: 'probe' });
  clientId = created?.id ?? null;
  check('crud/create', 'POST clients → 回执 {id, name, contact, note}', typeof clientId === 'string' && created?.name === '客户甲' && created?.contact === '13800000000', JSON.stringify(created).slice(0, 200));

  const listed = await call('GET', '/v1/juscite.clients.book/clients', undefined);
  check('crud/list', 'GET clients 命中刚建客户（倒序列表）', Array.isArray(listed?.clients) && listed.clients.some((c) => c.id === clientId), JSON.stringify(listed).slice(0, 200));

  const patched = await call('PATCH', `/v1/juscite.clients.book/clients/${clientId}`, { contact: '13900000000', note: null });
  check('crud/patch', 'PATCH clients/:id 改 contact + note 置 null → 回执同步', patched?.contact === '13900000000' && patched?.note === null, JSON.stringify(patched));

  const bad = await call('POST', '/v1/juscite.clients.book/clients', { contact: 'no name' });
  check('crud/bad-name', '缺 name → validation_error(400)（外边界防御）', bad?.code === 'validation_error' && bad?.status === 400, JSON.stringify({ code: bad?.code, status: bad?.status }));

  const nf = await call('PATCH', '/v1/juscite.clients.book/clients/client_missing', { note: 'x' });
  check('crud/patch-404', 'PATCH 不存在 id → not_found(404)', nf?.code === 'not_found' && nf?.status === 404, JSON.stringify({ code: nf?.code, status: nf?.status }));
}

// ---------------------------------------------------------------------------
// 4) softref：两段式软引用 + 删除保护（不级联删）
// ---------------------------------------------------------------------------
console.log('== 4) soft-ref + delete guard ==');
{
  // 未接线：GET :id/cases → 空引用（fail-closed）
  const bare = await call('GET', `/v1/juscite.clients.book/clients/${clientId}/cases`, undefined);
  check('softref/unwired', '未接线回调 GET :id/cases → {caseIds:[], count:0}（fail-closed 空）', Array.isArray(bare?.caseIds) && bare.caseIds.length === 0, JSON.stringify(bare));

  // 宿主两段式回接（cases mount 后的接线形态；探针以 stub 模拟 cases 库引用）
  mounted.setCaseRefsLookup((clientName) => (clientName === '客户甲' ? ['case_aaa', 'case_bbb'] : []));
  const wired = await call('GET', `/v1/juscite.clients.book/clients/${clientId}/cases`, undefined);
  check('softref/wired', '回接后 GET :id/cases → caseIds=[case_aaa,case_bbb]', JSON.stringify(wired?.caseIds) === JSON.stringify(['case_aaa', 'case_bbb']) && wired?.count === 2, JSON.stringify(wired));

  const denied = await call('DELETE', `/v1/juscite.clients.book/clients/${clientId}`, undefined);
  check('softref/delete-409', '有案件软引用 DELETE → conflict(409) 具名拒绝 + 引用明细（不级联删，M03 验收草案）',
    denied?.code === 'conflict' && denied?.status === 409 && JSON.stringify(denied?.details?.caseIds) === JSON.stringify(['case_aaa', 'case_bbb']),
    JSON.stringify({ code: denied?.code, status: denied?.status, details: denied?.details }));
  const stillListed = await call('GET', '/v1/juscite.clients.book/clients', undefined);
  check('softref/not-cascaded', '拒绝后客户仍在册（GET clients 列表命中——证明未级联删）',
    Array.isArray(stillListed?.clients) && stillListed.clients.some((c) => c.id === clientId), JSON.stringify(stillListed).slice(0, 160));

  // 回调清空（案件先删的合法时序）→ 删除放行
  mounted.setCaseRefsLookup(() => []);
  const ok = await call('DELETE', `/v1/juscite.clients.book/clients/${clientId}`, undefined);
  check('softref/delete-ok', '无引用后 DELETE → {deleted:true}', ok?.deleted === true, JSON.stringify(ok));
  const gone = await call('DELETE', `/v1/juscite.clients.book/clients/${clientId}`, undefined);
  check('softref/delete-404', '再 DELETE 同 id → not_found(404)', gone?.code === 'not_found' && gone?.status === 404, JSON.stringify({ code: gone?.code, status: gone?.status }));
}

// ---------------------------------------------------------------------------
// 5) dispose
// ---------------------------------------------------------------------------
console.log('== 5) dispose ==');
{
  mounted.host.disposeModule(CLIENTS_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(clients) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length} at99=${lines[99]} at100=${lines[100]}`);
  check('dispose/status', '模块状态 = disposed（可观测）', mounted.host.statusesList().find((s) => s.id === CLIENTS_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 6) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 6) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18994', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18994', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
      const post = await req(rt, '/v1/juscite.clients.book/clients', { method: 'POST', body: { name: 'spawn客户乙', contact: 'x' } });
      check('spawn/create-200', 'HTTP POST clients → 200 {id,name}', post.status === 200 && typeof post.json?.id === 'string' && post.json?.name === 'spawn客户乙', `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const list = await req(rt, '/v1/juscite.clients.book/clients');
      check('spawn/list', 'HTTP GET clients 命中 spawn 条目', list.status === 200 && Array.isArray(list.json?.clients) && list.json.clients.some((c) => c.name === 'spawn客户乙'), `${list.status} ${JSON.stringify(list.json).slice(0, 160)}`);
      const dbFile = join(rt.dataDir, 'modules', `${CLIENTS_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.clients.book.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-clients'));
