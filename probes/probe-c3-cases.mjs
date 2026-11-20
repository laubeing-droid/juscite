#!/usr/bin/env node
/**
 * probe-c3-cases — C3 剩余·甲批 M01 案件主档 + M02 子资源（juscite.cases.registry）
 * 落地门。设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M01/M02 + §5.7
 * （⚠ 无整仓适配：legal-cn-cases 是案例检索仓、非律所案件管理——假适配反例）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + cases 28 = 129；28 条逐位追加（I-1，
 *                   GET /cases/search 注册在 /cases/:id 之前——遮蔽纪律；
 *                   M01/M02 20 条 + B4 后续 8 条（import 家族/default-folder/
 *                   autofill/analyze/recognize-contract/ai-requests））；
 *                   前 99 sha == 基线；capability 簿记 1 条；
 *   3. crud         POST cases → 回执；GET /:id 命中；GET /cases/search?q=
 *                   命中 title（字面量路由不被 :id 吞——first-match 实证）；
 *                   PATCH /:id 改 party；PATCH summary/strategies/risk 三域；
 *   4. m02          POST parties 同名第二次 → duplicateConflictRecorded:true
 *                   （M02 验收草案「加当事人自动触发冲突记录」）；stage add →
 *                   complete 单向推进（done 再 complete → 409）；stage setDate；
 *                   notes 不进 evidence（notes 独立域）；GET /:id/detail 11 域
 *                   键齐全 + 本库域命中 + 未搬域具名 pendingModules；
 *   5. conflicts    POST conflicts（宿主注入名册含命中名）→ hit:true +
 *                   hitSource=client_roster；GET conflicts 台账；resolve 单向
 *                   推进 → resolved；不存在 id → 404；
 *   6. guard+rm     路径守卫：GET /cases/.. → validation_error(400)；DELETE
 *                   /:id → deleted 且文件区四子目录同步删除（GET /:id → 404）；
 *   7. dispose      disposeModule 后路由表还原 101；
 *   8. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry）：POST
 *                   cases → detail 聚合 200；模块 DB 落 <dataDir>/modules/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-cases.mjs   （全绿 exit 0；破线 exit 1）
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
const BUILD = join(RT, `.probe-build-c3-cases-${process.pid}`);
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
  process.exit(finish('probe-c3-cases'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { CASES_MODULE_NAME, mountCasesRegistryModule } = await imp('modules/cases-registry.js');

// 装配：core 99 基线重放 → C2 → cases（I-1 追加；名册 hook 注入 stub）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-cases-'));
const caseRoot = join(dataDir, 'modules', CASES_MODULE_NAME, 'cases');
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const mounted = mountCasesRegistryModule(router, {
  dbPath: join(dataDir, 'modules', `${CASES_MODULE_NAME}.db`),
  caseRoot,
  hooks: { clientNames: () => ['名册客户丙', '名册客户丁'] },
});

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
// 2) mount：121 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
const EXPECTED_TAIL = [
  'POST /v1/juscite.cases.registry/cases',
  'GET /v1/juscite.cases.registry/cases',
  'GET /v1/juscite.cases.registry/cases/search',
  'GET /v1/juscite.cases.registry/cases/:id',
  'PATCH /v1/juscite.cases.registry/cases/:id',
  'DELETE /v1/juscite.cases.registry/cases/:id',
  'GET /v1/juscite.cases.registry/cases/:id/detail',
  'PATCH /v1/juscite.cases.registry/cases/:id/summary',
  'PATCH /v1/juscite.cases.registry/cases/:id/strategies',
  'PATCH /v1/juscite.cases.registry/cases/:id/risk',
  'POST /v1/juscite.cases.registry/cases/:id/parties',
  'GET /v1/juscite.cases.registry/cases/:id/parties',
  'DELETE /v1/juscite.cases.registry/cases/:id/parties/:partyId',
  'POST /v1/juscite.cases.registry/cases/:id/stages',
  'POST /v1/juscite.cases.registry/cases/:id/stages/:stageId/complete',
  'PATCH /v1/juscite.cases.registry/cases/:id/stages/:stageId/date',
  'POST /v1/juscite.cases.registry/cases/:id/notes',
  'POST /v1/juscite.cases.registry/conflicts',
  'GET /v1/juscite.cases.registry/conflicts',
  'POST /v1/juscite.cases.registry/conflicts/:id/resolve',
  // B4 后续 8 条（2026-11-19，I-1 追加；7 通道逐通道断言在 probe-b4-cases-deep）
  'POST /v1/juscite.cases.registry/import/scan',
  'GET /v1/juscite.cases.registry/import/default-folder',
  'POST /v1/juscite.cases.registry/import',
  'POST /v1/juscite.cases.registry/import/create',
  'POST /v1/juscite.cases.registry/cases/:id/autofill',
  'POST /v1/juscite.cases.registry/import/analyze',
  'POST /v1/juscite.cases.registry/recognize-contract',
  'GET /v1/juscite.cases.registry/ai-requests',
];
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 131（core 99 + C2 2 + cases 28 + 批5-02 manifest 2）', lines.length === 131, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'cases 28 条逐位追加在 [101..128]（search 字面量在 :id 之前；B4 后续 8 条追加在模块段尾）', EXPECTED_TAIL.every((want, i) => lines[101 + i] === want),
    `at101=${lines[101]} at103=${lines[103]} tail=${JSON.stringify(lines.slice(101, 129))}`);
  check('mount/prefix', 'cases 路由均带 /v1/juscite.cases.registry/ 前缀（module_route_prefix 校验面）',
    lines.slice(101, 129).every((l) => l.includes('/v1/juscite.cases.registry/')), JSON.stringify(lines.slice(101, 129)));
  check('mount/capability', 'capability 簿记 1 条（juscite.cases.registry.main，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(CASES_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.cases.registry.main', title: 'Case registry (law-firm case files)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(CASES_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) crud：建/查/搜/改三域
// ---------------------------------------------------------------------------
console.log('== 3) case CRUD + search + set-fields ==');
let caseId = null;
{
  const created = await call('POST', '/v1/juscite.cases.registry/cases', { title: '借贷合同纠纷案', caseNo: '(2026)民初1号', party: '名册客户丙', owner: '律师甲' });
  caseId = created?.id ?? null;
  check('crud/create', 'POST cases → 回执 {id, title, caseNo, party, stage:intake}', typeof caseId === 'string' && created?.caseNo === '(2026)民初1号' && created?.stage === 'intake', JSON.stringify(created).slice(0, 220));
  check('crud/case-dir', '建案同步建案件文件区四子目录（§5.1.3 模块文件区）',
    ['documents', 'evidence', 'notes', 'outputs'].every((s) => existsSync(join(caseRoot, caseId, s))), join(caseRoot, caseId));

  const got = await call('GET', `/v1/juscite.cases.registry/cases/${caseId}`, undefined);
  check('crud/get', 'GET /cases/:id 命中', got?.id === caseId, JSON.stringify(got).slice(0, 160));

  const searched = await call('GET', '/v1/juscite.cases.registry/cases/search?q=借贷', undefined);
  check('crud/search', 'GET /cases/search?q= 命中 title（字面量路由不被 :id 吞，first-match 实证）',
    Array.isArray(searched?.cases) && searched.cases.some((c) => c.id === caseId) && searched?.q === '借贷', JSON.stringify(searched).slice(0, 200));

  const patched = await call('PATCH', `/v1/juscite.cases.registry/cases/${caseId}`, { party: '名册客户丁', stage: 'litigation' });
  check('crud/patch', 'PATCH /:id 改 party + stage → 回执同步', patched?.party === '名册客户丁' && patched?.stage === 'litigation', JSON.stringify(patched).slice(0, 160));

  const summary = await call('PATCH', `/v1/juscite.cases.registry/cases/${caseId}/summary`, { summary: '被告欠款 10 万元' });
  const strategies = await call('PATCH', `/v1/juscite.cases.registry/cases/${caseId}/strategies`, { strategies: '先保全后调解' });
  const risk = await call('PATCH', `/v1/juscite.cases.registry/cases/${caseId}/risk`, { risk: '时效起算争议' });
  check('crud/set-fields', 'setSummary/setStrategies/setRisk 三域各自回执落档',
    summary?.summary === '被告欠款 10 万元' && strategies?.strategies === '先保全后调解' && risk?.risk === '时效起算争议',
    JSON.stringify({ summary: summary?.summary, strategies: strategies?.strategies, risk: risk?.risk }));

  const bad = await call('POST', '/v1/juscite.cases.registry/cases', { party: 'no title' });
  check('crud/bad-title', '缺 title → validation_error(400)', bad?.code === 'validation_error' && bad?.status === 400, JSON.stringify({ code: bad?.code, status: bad?.status }));
}

// ---------------------------------------------------------------------------
// 4) m02：parties/stages/notes/detail 聚合
// ---------------------------------------------------------------------------
console.log('== 4) M02 parties/stages/notes/detail ==');
let stageId = null;
{
  const p1 = await call('POST', `/v1/juscite.cases.registry/cases/${caseId}/parties`, { name: '当事人乙', role: 'defendant', clientName: '名册客户丙' });
  check('m02/party-add', 'POST parties → party 回执（role 缺省 party；client_name 快照）', typeof p1?.party?.id === 'string' && p1.party.role === 'defendant' && p1.party.clientName === '名册客户丙', JSON.stringify(p1));

  const dup = await call('POST', `/v1/juscite.cases.registry/cases/${caseId}/parties`, { name: '当事人乙', role: 'defendant' });
  check('m02/dup-conflict', '同名当事人第二次 → duplicateConflictRecorded:true（自动冲突记录，M02 验收草案）', dup?.duplicateConflictRecorded === true, JSON.stringify(dup));

  const parties = await call('GET', `/v1/juscite.cases.registry/cases/${caseId}/parties`, undefined);
  check('m02/party-list', 'GET parties 列表命中 2 条（含重复名记录）', parties?.count === 2, JSON.stringify(parties).slice(0, 200));

  const stage = await call('POST', `/v1/juscite.cases.registry/cases/${caseId}/stages`, { name: '立案', dueDate: '2026-12-01' });
  stageId = stage?.stage?.id ?? null;
  check('m02/stage-add', 'POST stages → {stage open, dueDate}', stage?.stage?.status === 'open' && stage?.stage?.dueDate === '2026-12-01', JSON.stringify(stage));

  const done = await call('POST', `/v1/juscite.cases.registry/cases/${caseId}/stages/${stageId}/complete`, undefined);
  check('m02/stage-complete', 'stage complete → done（单向推进）', done?.status === 'done' && typeof done?.completedAt === 'number', JSON.stringify(done));
  const again = await call('POST', `/v1/juscite.cases.registry/cases/${caseId}/stages/${stageId}/complete`, undefined);
  check('m02/stage-recomplete-409', 'done 再 complete → conflict(409)', again?.code === 'conflict' && again?.status === 409, JSON.stringify({ code: again?.code, status: again?.status }));

  const redate = await call('PATCH', `/v1/juscite.cases.registry/cases/${caseId}/stages/${stageId}/date`, { dueDate: '2026-12-15' });
  check('m02/stage-redate', 'PATCH stages/:stageId/date → dueDate 更新', redate?.dueDate === '2026-12-15', JSON.stringify(redate));

  const note = await call('POST', `/v1/juscite.cases.registry/cases/${caseId}/notes`, { body: '首次约谈纪要' });
  check('m02/note-add', 'POST notes → 独立笔记域（不进 evidence）', typeof note?.id === 'string' && note?.body === '首次约谈纪要', JSON.stringify(note));

  const detail = await call('GET', `/v1/juscite.cases.registry/cases/${caseId}/detail`, undefined);
  const detailKeys = detail ? Object.keys(detail).sort() : [];
  check('m02/detail-11keys', 'GET /:id/detail 11 域键齐全（case/parties/stages/notes/conflicts/client/tasks/schedule/evidence/aiArtifacts/redactionSources + pendingModules）',
    ['aiArtifacts', 'case', 'client', 'conflicts', 'evidence', 'notes', 'parties', 'pendingModules', 'redactionSources', 'schedule', 'stages', 'tasks'].every((k) => detailKeys.includes(k)),
    JSON.stringify(detailKeys));
  check('m02/detail-domains', '本库域命中（parties 2 / stages 1 done / notes 1 / conflicts 1）+ 未搬域具名 pendingModules',
    detail?.parties?.length === 2 && detail?.stages?.length === 1 && detail?.stages?.[0]?.status === 'done' && detail?.notes?.length === 1 && detail?.conflicts?.length === 1
      && Array.isArray(detail?.pendingModules) && detail.pendingModules.length >= 3,
    JSON.stringify({ parties: detail?.parties?.length, stages: detail?.stages?.length, notes: detail?.notes?.length, conflicts: detail?.conflicts?.length, pending: detail?.pendingModules }));
}

// ---------------------------------------------------------------------------
// 5) conflicts：名册核查 / 台账 / 裁决
// ---------------------------------------------------------------------------
console.log('== 5) conflict check/list/resolve ==');
let conflictId = null;
{
  const hit = await call('POST', '/v1/juscite.cases.registry/conflicts', { queryName: '名册客户丁' });
  conflictId = hit?.check?.id ?? null;
  check('conflict/roster-hit', 'POST conflicts（名册命中）→ {hit:true, hitSource:client_roster}', hit?.hit === true && hit?.check?.hitSource === 'client_roster' && hit?.check?.hitCaseId === null, JSON.stringify(hit));

  const partyHit = await call('POST', '/v1/juscite.cases.registry/conflicts', { queryName: '当事人乙' });
  check('conflict/party-hit', 'POST conflicts（本库 case_party 命中）→ {hit:true, hitSource:case_party, hitCaseId 具名}',
    partyHit?.hit === true && partyHit?.check?.hitSource === 'case_party' && partyHit?.check?.hitCaseId === caseId, JSON.stringify(partyHit));

  const miss = await call('POST', '/v1/juscite.cases.registry/conflicts', { queryName: '无关人员戊' });
  check('conflict/miss-recorded', '未命中也落台账（hit:false，open 态）→ 零接触核查同样可审计', miss?.hit === false && miss?.check?.status === 'open', JSON.stringify(miss));

  const list = await call('GET', '/v1/juscite.cases.registry/conflicts?status=open', undefined);
  check('conflict/list', 'GET conflicts?status=open 台账命中 4 条（M02 dup 记录 1 + 名册 1 + party 1 + 未命中 1）', list?.count === 4, JSON.stringify(list).slice(0, 200));

  const resolved = await call('POST', `/v1/juscite.cases.registry/conflicts/${conflictId}/resolve`, { outcome: 'dismissed' });
  check('conflict/resolve', 'POST conflicts/:id/resolve → resolved（单向推进 + resolvedAt）', resolved?.status === 'resolved' && typeof resolved?.resolvedAt === 'number', JSON.stringify(resolved));

  const nf = await call('POST', '/v1/juscite.cases.registry/conflicts/conflict_missing/resolve', {});
  check('conflict/resolve-404', 'resolve 不存在 id → not_found(404)', nf?.code === 'not_found' && nf?.status === 404, JSON.stringify({ code: nf?.code, status: nf?.status }));
}

// ---------------------------------------------------------------------------
// 6) guard + 删除联动
// ---------------------------------------------------------------------------
console.log('== 6) path-guard + delete cascade ==');
{
  const bad = await call('GET', '/v1/juscite.cases.registry/cases/..', undefined);
  check('guard/dotdot', 'GET /cases/.. → validation_error(400)（路径守卫 assertSafeCaseId，拒绝目录穿越）',
    bad?.code === 'validation_error' && String(bad?.message).includes('path-guard'), JSON.stringify({ code: bad?.code, msg: bad?.message }));

  const badId = await call('GET', '/v1/juscite.cases.registry/cases/a%2Fb', undefined);
  check('guard/slash', 'GET /cases/a%2Fb（:id 含 %2F）→ validation_error(400)（拒绝路径分隔符）', badId?.code === 'validation_error', JSON.stringify({ code: badId?.code, msg: badId?.message }));

  const del = await call('DELETE', `/v1/juscite.cases.registry/cases/${caseId}`, undefined);
  check('guard/delete-ok', 'DELETE /:id → {deleted:true} 且案件文件区四子目录同步删除', del?.deleted === true && !existsSync(join(caseRoot, caseId)), JSON.stringify(del));

  const gone = await call('GET', `/v1/juscite.cases.registry/cases/${caseId}`, undefined);
  check('guard/gone-404', '删后 GET /:id → not_found(404)', gone?.code === 'not_found' && gone?.status === 404, JSON.stringify({ code: gone?.code, status: gone?.status }));
}

// ---------------------------------------------------------------------------
// 7) dispose
// ---------------------------------------------------------------------------
console.log('== 7) dispose ==');
{
  mounted.host.disposeModule(CASES_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(cases) 后路由表还原 101（只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length} at99=${lines[99]} at100=${lines[100]}`);
  check('dispose/status', '模块状态 = disposed（可观测）', mounted.host.statusesList().find((s) => s.id === CASES_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 8) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 8) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18993', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18993', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
      const post = await req(rt, '/v1/juscite.cases.registry/cases', { method: 'POST', body: { title: 'spawn 案件己', caseNo: '(2026)民终9号' } });
      const spawnCaseId = post.json?.id ?? null;
      check('spawn/create-200', 'HTTP POST cases → 200 {id,title,caseNo}', post.status === 200 && typeof spawnCaseId === 'string', `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const detail = await req(rt, `/v1/juscite.cases.registry/cases/${spawnCaseId}/detail`);
      check('spawn/detail-200', 'HTTP GET /:id/detail → 200 11 域聚合（真实装配态含软引用 hooks）',
        detail.status === 200 && detail.json?.case?.id === spawnCaseId && Array.isArray(detail.json?.parties) && Array.isArray(detail.json?.pendingModules), `${detail.status} ${JSON.stringify(detail.json).slice(0, 200)}`);
      const dbFile = join(rt.dataDir, 'modules', `${CASES_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.cases.registry.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-cases'));
