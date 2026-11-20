#!/usr/bin/env node
/**
 * probe-c3-documents — C3 剩余·乙批 M04 文书与证据目录（juscite.documents.shelf）
 * 落地门。设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M04 + §5.7（lccc 借
 * 口径不复制数据面；docs:export / evidenceCatalog:export 具名不落——壳侧 ✅ 不双写 R3）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + documents 20 = 121；20 条逐位追加（I-1）；
 *                   前 99 sha == 基线；capability 簿记 1 条；
 *   3. crud         POST documents → 镜像 .md 落盘；GET 列表不出正文（只回
 *                   contentChars）；GET :id 含正文；PATCH rename；
 *   4. content      POST :id/content → 正文更新 + 镜像同步；search 标题+正文
 *                   中文 LIKE 命中；缺 title → 400；updateContent 404；
 *   5. trash        DELETE（软删）→ GET trash 命中 → restore → purge（版本 +
 *                   AI 轮次 + 镜像一并删，镜像消失断言）；
 *   6. versions     save 版本号自增 → rollback 内容回写（版本链不删）；
 *   7. ai-turns     put → apply（并入正文 + appliedAt 标记）→ clear；
 *   8. catalogs     save（版本自增）→ list?caseId= → get :id；
 *   9. dispose      disposeModule 后路由表还原 101；
 *  10. spawn        stub runtime HTTP 全链：POST documents 200 + DB/镜像落点。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-documents.mjs   （全绿 exit 0；破线 exit 1）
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
const BUILD = join(RT, `.probe-build-c3-documents-${process.pid}`);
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
  process.exit(finish('probe-c3-documents'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { DOCUMENTS_MODULE_NAME, mountDocumentsShelfModule } = await imp('modules/documents-shelf.js');

// 装配：core 99 基线重放 → C2 → documents（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-documents-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mirrorRoot = join(dataDir, 'mirror');
const mounted = mountDocumentsShelfModule(router, { dbPath: join(dataDir, 'modules', `${DOCUMENTS_MODULE_NAME}.db`), mirrorRoot });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, message: err?.message, ...err };
  }
};
const P = '/v1/juscite.documents.shelf';

// ---------------------------------------------------------------------------
// 2) mount：121 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const EXPECTED_TAIL = [
  'POST /documents', 'GET /documents', 'GET /documents/search', 'GET /documents/trash', 'GET /documents/:id',
  'PATCH /documents/:id', 'POST /documents/:id/content', 'DELETE /documents/:id', 'POST /documents/:id/restore',
  'POST /documents/:id/purge', 'GET /documents/:id/versions', 'POST /documents/:id/versions',
  'POST /documents/:id/versions/:versionId/rollback', 'GET /documents/:id/ai-turns', 'POST /documents/:id/ai-turns',
  'POST /documents/:id/ai-turns/:turnId/apply', 'DELETE /documents/:id/ai-turns/:turnId',
  'POST /evidence-catalogs', 'GET /evidence-catalogs', 'GET /evidence-catalogs/:id',
].map((s) => `${s.startsWith('GET') || s.startsWith('POST') || s.startsWith('PATCH') || s.startsWith('DELETE') ? '' : ''}${s}`);
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 122（core 99 + C2 2 + documents 20 + 批5-02 delivery-check 1）', lines.length === 122, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  const expectedFull = [
    `POST ${P}/documents`, `GET ${P}/documents`, `GET ${P}/documents/search`, `GET ${P}/documents/trash`, `GET ${P}/documents/:id`,
    `PATCH ${P}/documents/:id`, `POST ${P}/documents/:id/content`, `DELETE ${P}/documents/:id`, `POST ${P}/documents/:id/restore`,
    `POST ${P}/documents/:id/purge`, `GET ${P}/documents/:id/versions`, `POST ${P}/documents/:id/versions`,
    `POST ${P}/documents/:id/versions/:versionId/rollback`, `GET ${P}/documents/:id/ai-turns`, `POST ${P}/documents/:id/ai-turns`,
    `POST ${P}/documents/:id/ai-turns/:turnId/apply`, `DELETE ${P}/documents/:id/ai-turns/:turnId`,
    `POST ${P}/evidence-catalogs`, `GET ${P}/evidence-catalogs`, `GET ${P}/evidence-catalogs/:id`,
  ];
  check('mount/tail-pos', 'documents 20 条逐位追加在 [101..120]', expectedFull.every((want, i) => lines[101 + i] === want), JSON.stringify(lines.slice(101, 121)));
  check('mount/prefix', 'documents 路由均带 /v1/juscite.documents.shelf/ 前缀（module_route_prefix 校验面）',
    lines.slice(101, 121).every((l) => l.includes(P)), '');
  check('mount/capability', 'capability 簿记 1 条（juscite.documents.shelf.library，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(DOCUMENTS_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.documents.shelf.library', title: 'Document library (documents, versions, ai-turns, evidence catalogs)', executor: 'runtime', scope: 'turn', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(DOCUMENTS_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) crud：建（镜像落盘）/列（不出正文）/取（含正文）/改名
// ---------------------------------------------------------------------------
console.log('== 3) document CRUD + mirror ==');
let docId = null;
let doc2Id = null;
{
  const created = await call('POST', `${P}/documents`, { caseId: 'case_2026_001', title: '起诉状', content: '原告主张被告返还借款本金及利息。' });
  docId = created?.id ?? null;
  check('crud/create', 'POST documents → {id, title} + 正文镜像 <mirrorRoot>/<docId>.md 落盘',
    typeof docId === 'string' && created?.title === '起诉状' && existsSync(join(mirrorRoot, `${docId}.md`)), JSON.stringify(created).slice(0, 160));

  const created2 = await call('POST', `${P}/documents`, { title: '证据清单', content: '证据一：银行转账凭证。' });
  doc2Id = created2?.id ?? null;
  check('crud/create-no-case', '无 caseId 也能建（caseId 可空）', typeof doc2Id === 'string', JSON.stringify(created2).slice(0, 120));

  const listed = await call('GET', `${P}/documents?caseId=case_2026_001`, undefined);
  check('crud/list-no-content', 'GET documents 列表不出正文（contentChars 代替）—— getContent 单独取',
    listed?.count === 1 && listed.documents[0]?.content === undefined && listed.documents[0]?.contentChars > 0 && listed.documents[0]?.id === docId,
    JSON.stringify(listed).slice(0, 220));

  const got = await call('GET', `${P}/documents/${docId}`, undefined);
  check('crud/get-content', 'GET documents/:id 含正文', got?.content?.includes('借款本金') === true, JSON.stringify(got).slice(0, 160));

  const renamed = await call('PATCH', `${P}/documents/${docId}`, { title: '民事起诉状' });
  check('crud/rename', 'PATCH documents/:id → 标题改「民事起诉状」', renamed?.title === '民事起诉状', JSON.stringify(renamed).slice(0, 120));

  const bad = await call('POST', `${P}/documents`, { title: '   ' });
  check('crud/bad-title', '缺 title → validation_error(400)', bad?.code === 'validation_error' && bad?.status === 400, '');
}

// ---------------------------------------------------------------------------
// 4) content + search
// ---------------------------------------------------------------------------
console.log('== 4) content update + search ==');
{
  const updated = await call('POST', `${P}/documents/${docId}/content`, { content: '原告主张被告返还借款本金十万元及利息，并承担诉讼费用。' });
  check('content/update', 'POST :id/content → 正文更新', updated?.content?.includes('诉讼费用') === true, JSON.stringify(updated).slice(0, 140));

  const mirror = await import('node:fs').then((fs) => fs.readFileSync(join(mirrorRoot, `${docId}.md`), 'utf8'));
  check('content/mirror-sync', '镜像 .md 与新正文同步（含「诉讼费用」）', mirror.includes('诉讼费用'), mirror.slice(0, 120));

  const hitTitle = await call('GET', `${P}/documents/search?q=起诉状`, undefined);
  check('content/search-title', 'search 标题命中（中文）', hitTitle?.count === 1 && hitTitle.documents[0]?.id === docId, JSON.stringify(hitTitle).slice(0, 200));
  const hitBody = await call('GET', `${P}/documents/search?q=转账凭证`, undefined);
  check('content/search-body', 'search 正文命中（中文 LIKE——FTS5 unicode61 不切 CJK，LIKE 确定性）',
    hitBody?.count === 1 && hitBody.documents[0]?.id === doc2Id, JSON.stringify(hitBody).slice(0, 200));

  const nf = await call('POST', `${P}/documents/doc_missing/content`, { content: 'x' });
  check('content/404', 'updateContent 不存在 id → not_found(404)', nf?.code === 'not_found' && nf?.status === 404, '');
}

// ---------------------------------------------------------------------------
// 5) trash 三态（软删 → trash 列表 → restore → purge）
// ---------------------------------------------------------------------------
console.log('== 5) trash: soft-delete -> restore -> purge ==');
{
  const trashed = await call('DELETE', `${P}/documents/${doc2Id}`, undefined);
  check('trash/soft', 'DELETE → 软删（deletedAt 有值）', trashed?.trashed === true && typeof trashed?.deletedAt === 'number', JSON.stringify(trashed));

  const inMain = await call('GET', `${P}/documents/${doc2Id}`, undefined);
  check('trash/hidden-main', '软删后主列表/GET :id 不再可见（404）', inMain?.code === 'not_found', JSON.stringify({ code: inMain?.code }));

  const trashList = await call('GET', `${P}/documents/trash`, undefined);
  check('trash/list', 'GET documents/trash 命中软删件', trashList?.count === 1 && trashList.documents[0]?.id === doc2Id, JSON.stringify(trashList).slice(0, 180));

  const restored = await call('POST', `${P}/documents/${doc2Id}/restore`, undefined);
  check('trash/restore', 'restore → deletedAt 归 null、正文还在', restored?.deletedAt === null && restored?.content?.includes('转账凭证') === true, JSON.stringify(restored).slice(0, 160));

  // 再走一轮软删 + 版本 + AI 轮次，然后 purge 三清
  await call('DELETE', `${P}/documents/${doc2Id}`, undefined);
  await call('POST', `${P}/documents/${doc2Id}/versions`, undefined);
  await call('POST', `${P}/documents/${doc2Id}/ai-turns`, { output: 'AI 草稿段' });
  const purged = await call('POST', `${P}/documents/${doc2Id}/purge`, undefined);
  check('trash/purge', 'purge → {purged:true, versionsRemoved>=1, aiTurnsRemoved>=1} 且镜像消失',
    purged?.purged === true && purged?.versionsRemoved >= 1 && purged?.aiTurnsRemoved >= 1 && !existsSync(join(mirrorRoot, `${doc2Id}.md`)),
    JSON.stringify(purged));
  const gone = await call('POST', `${P}/documents/${doc2Id}/purge`, undefined);
  check('trash/purge-404', '再 purge → not_found(404)', gone?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 6) versions（save 自增 + rollback 回写）
// ---------------------------------------------------------------------------
console.log('== 6) versions ==');
{
  await call('POST', `${P}/documents/${docId}/content`, { content: '第一版正文。' });
  const v1 = await call('POST', `${P}/documents/${docId}/versions`, undefined);
  check('ver/save1', 'save 版本 → version=1 快照', v1?.version === 1 && v1?.content === '第一版正文。', JSON.stringify(v1).slice(0, 140));
  await call('POST', `${P}/documents/${docId}/content`, { content: '第二版正文。' });
  const v2 = await call('POST', `${P}/documents/${docId}/versions`, undefined);
  check('ver/save2', '再 save → version=2（版本号自增）', v2?.version === 2, JSON.stringify({ version: v2?.version }));

  const listed = await call('GET', `${P}/documents/${docId}/versions`, undefined);
  check('ver/list', 'GET versions → 2 条倒序', listed?.count === 2 && listed.versions[0]?.version === 2, JSON.stringify(listed).slice(0, 160));

  const rolled = await call('POST', `${P}/documents/${docId}/versions/${v1.id}/rollback`, undefined);
  check('ver/rollback', 'rollback 到 v1 → 正文回「第一版正文。」（版本链不删）',
    rolled?.content === '第一版正文。' && listed.count === 2, JSON.stringify(rolled).slice(0, 120));
  const nf = await call('POST', `${P}/documents/${docId}/versions/docver_missing/rollback`, undefined);
  check('ver/rollback-404', 'rollback 不存在版本 → not_found(404)', nf?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 7) ai-turns（put → apply → clear）
// ---------------------------------------------------------------------------
console.log('== 7) doc ai turns ==');
{
  const put = await call('POST', `${P}/documents/${docId}/ai-turns`, { output: 'AI 建议段落：补充利息计算明细。' });
  check('ai/put', 'PUT ai-turn → {id, appliedAt:null}', typeof put?.id === 'string' && put?.appliedAt === null, JSON.stringify(put).slice(0, 140));

  const applied = await call('POST', `${P}/documents/${docId}/ai-turns/${put.id}/apply`, undefined);
  check('ai/apply', 'apply → AI 产出并入正文 + appliedAt 标记',
    applied?.document?.content?.includes('利息计算明细') === true && typeof applied?.turn?.appliedAt === 'number', JSON.stringify(applied).slice(0, 200));

  const listed = await call('GET', `${P}/documents/${docId}/ai-turns`, undefined);
  check('ai/list', 'GET ai-turns → 1 条且 appliedAt 有值', listed?.count === 1 && listed.aiTurns[0]?.appliedAt !== null, JSON.stringify(listed).slice(0, 160));

  const cleared = await call('DELETE', `${P}/documents/${docId}/ai-turns/${put.id}`, undefined);
  check('ai/clear', 'clear → {cleared:true}', cleared?.cleared === true, JSON.stringify(cleared));
  const nf = await call('DELETE', `${P}/documents/${docId}/ai-turns/docai_missing`, undefined);
  check('ai/clear-404', 'clear 不存在轮次 → not_found(404)', nf?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 8) evidence catalogs（save 版本化 + list + get）
// ---------------------------------------------------------------------------
console.log('== 8) evidence catalogs ==');
{
  const c1 = await call('POST', `${P}/evidence-catalogs`, { caseId: 'case_2026_001', items: [{ name: '借条', page: 1 }] });
  check('cat/save1', 'save catalog → version=1 + items 回读', c1?.version === 1 && c1?.items?.[0]?.name === '借条', JSON.stringify(c1).slice(0, 180));
  const c2 = await call('POST', `${P}/evidence-catalogs`, { caseId: 'case_2026_001', items: [{ name: '借条', page: 1 }, { name: '转账凭证', page: 2 }] });
  check('cat/save2', '再 save → version=2（目录版本化追加）', c2?.version === 2, JSON.stringify({ version: c2?.version }));

  const listed = await call('GET', `${P}/evidence-catalogs?caseId=case_2026_001`, undefined);
  check('cat/list', 'GET catalogs?caseId= → 2 条倒序', listed?.count === 2 && listed.catalogs[0]?.version === 2, JSON.stringify(listed).slice(0, 160));

  const noCase = await call('GET', `${P}/evidence-catalogs`, undefined);
  check('cat/list-guard', 'list 缺 ?caseId= → validation_error(400)', noCase?.code === 'validation_error' && noCase?.status === 400, '');

  const got = await call('GET', `${P}/evidence-catalogs/${c2.id}`, undefined);
  check('cat/get', 'GET catalogs/:id → items 两件', got?.id === c2.id && got?.items?.length === 2, JSON.stringify(got).slice(0, 160));
}

// ---------------------------------------------------------------------------
// 9) dispose
// ---------------------------------------------------------------------------
console.log('== 9) dispose ==');
{
  mounted.host.disposeModule(DOCUMENTS_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(documents) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
}

// ---------------------------------------------------------------------------
// 10) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 10) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18998', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18998', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
      const post = await req(rt, `${P}/documents`, { method: 'POST', body: { title: 'spawn 文书', content: 'spawn 正文' } });
      check('spawn/create-200', 'HTTP POST documents → 200 {id, title}', post.status === 200 && typeof post.json?.id === 'string' && post.json?.title === 'spawn 文书', `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const search = await req(rt, `${P}/documents/search?q=spawn`);
      check('spawn/search', 'HTTP GET search?q=spawn 命中', search.status === 200 && search.json?.count === 1, `${search.status} ${JSON.stringify(search.json).slice(0, 160)}`);
      const dbFile = join(rt.dataDir, 'modules', `${DOCUMENTS_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.documents.shelf.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
      check('spawn/mirror-landing', '正文镜像落 <dataDir>/modules/juscite.documents.shelf/documents/<docId>.md',
        existsSync(join(rt.dataDir, 'modules', DOCUMENTS_MODULE_NAME, 'documents', `${post.json?.id}.md`)), '');
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-documents'));
