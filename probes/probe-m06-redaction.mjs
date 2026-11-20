#!/usr/bin/env node
/**
 * probe-m06-redaction — B5 批4 M06 脱敏重资产 14 通道落地门
 * （docs/internal/port-plan-modular-20261117.md §5.3 M06 验收探针行口径 +
 * §9.3 B5 行；模块 = runtime/src/modules/redaction-anonymizer.ts）。
 *
 * 断言（验收探针行逐条对齐）：
 *   R. mount        core 99 + C2 2 + audit 3 + redaction 17（C3 3 + B5 批4 14）
 *                   = 121；17 条逐位追加（I-1），前 99 sha == 基线；
 *   1. 全链         源台账（#62 pick 登记/白名单外具名 unsupported/同哈希幂等）
 *                   → 任务（#66 startSource，treatment=blockmask）→ 页面产物
 *                   （#71 review + #72 page 40 行分页介质 + #73 缩略）
 *                   → 人工复核动作（#74 save 启停+替换标签 / #75 decision
 *                   occurrence 全功能、规则作用域 sink 未接线具名 503——
 *                   三作用域回接全链见 probe-m06-privacy-rule-wiring）
 *                   → 派生导出（#69 finalize 装配 + #70 confirm + #78 export
 *                   逐字节 sha256 复核 + 导出件篡改具名拒绝）；
 *   2. 取消         中途任务（慢引擎桩）POST cancel → AbortSignal kill 子进程
 *                   → 状态收敛 cancelled（phase/cancelledAt/源状态回算）；
 *   3. 事件         pipeline_stage 承载进度（进程内记录器全阶段序列 + spawn
 *                   HTTP 全链 SSE 事件面，零新增 kind）；
 *   4. 完整性       完整性失败必须具名拒绝：来源快照哈希不一致 → source_changed
 *                   failed；派生文件篡改 → 导出 409 具名；引擎入口缺失 →
 *                   engine_unavailable（不静默跳过校验）；
 *   5. 超时         30 min 缺省可注入短值（timeoutMs=900 + 慢引擎桩 → failed
 *                   具名 'timed out after 900ms'）；
 *   6. failclosed   无 packageRoot → 任务面 503、pick 登记面照常（fail-closed
 *                   不产生半截台账）；
 *   7. document     #67 文书启动：documents-shelf 钩子两段式回接 → 同内容幂等
 *                   （sha 去重）→ 内容变更旧源 stale；
 *   8. dispose      disposeModule 后路由表还原（audit 段保留）；
 *   9. spawn        stub runtime HTTP 全链（JUSCITE_PYTHON_LAUNCHER 指向引擎桩，
 *                   断开态可测面用桩+具名；外部仓实测段同 C3 探针由
 *                   JUSCITE_PROBE_ANONYMIZER_ROOT 显式开启，本探针默认不碰业主仓）。
 *
 * 用法：node probes/probe-m06-redaction.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, openSse, parseFrames, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

// 业主裁定 2026-11-18（C3 探针同款）：外部仓实测默认关闭；本探针断开态全链走引擎桩
const ANONYMIZER_ROOT = process.env.JUSCITE_PROBE_ANONYMIZER_ROOT ?? '';
if (!ANONYMIZER_ROOT) console.log('[skip] 外部仓实测段未开启：不设 JUSCITE_PROBE_ANONYMIZER_ROOT 就不碰业主仓（断开态全链走引擎桩）');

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
const sha256File = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

const P = '/v1/juscite.redaction.anonymizer';
const REDACTION_ROUTES_17 = [
  // C3 三条（位次不变）
  `POST ${P}/jobs`,
  `GET ${P}/jobs`,
  `GET ${P}/jobs/:id`,
  // B5 批4 十四条（依链序追加在本模块段尾）
  `POST ${P}/sources`,
  `GET ${P}/sources`,
  `POST ${P}/sources/:id/jobs`,
  `POST ${P}/documents/:id/jobs`,
  `POST ${P}/jobs/:id/cancel`,
  `POST ${P}/jobs/:id/finalize`,
  `POST ${P}/jobs/:id/confirm`,
  `POST ${P}/jobs/:id/return-to-review`,
  `GET ${P}/jobs/:id/review`,
  `GET ${P}/jobs/:id/review/page`,
  `GET ${P}/jobs/:id/review/thumbnail`,
  `POST ${P}/jobs/:id/review/save`,
  `POST ${P}/jobs/:id/review/decision`,
  `POST ${P}/derivatives/:id/export`,
];

console.log('== 0) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-m06-${process.pid}`);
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
  process.exit(finish('probe-m06-redaction'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { AUDIT_MODULE_NAME, mountAuditLedgerModule } = await imp('modules/audit-ledger.js');
const { REDACTION_MODULE_NAME, mountRedactionAnonymizerModule } = await imp('modules/redaction-anonymizer.js');
const { DOCUMENTS_MODULE_NAME, mountDocumentsShelfModule } = await imp('modules/documents-shelf.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-m06-'));
const stubDir = mkdtempSync(join(tmpdir(), 'juscite-m06-stub-'));
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} try { rmSync(stubDir, { recursive: true, force: true }); } catch {} });

// ---------------------------------------------------------------------------
// 引擎桩（断开态可测面用桩+具名）：fast=立即产出含 token 词表的合成脱敏产物；
// slow=睡 6s 再退出（超时/取消两用）。合成材料，零真实个人信息。
// ---------------------------------------------------------------------------
const SANITIZED_LINES = [
  '委托代理合同（合成探针材料，全部为假名 token）',
  '委托人：P-n1',
  '受托机构：ORG_1',
  '联系邮箱：EMAIL_1',
  '联系电话：PHONE_1',
  '签署日期：DATE_1',
  '签署地点：LOC_1',
  '证件号：ID_1',
];
while (SANITIZED_LINES.length < 85) SANITIZED_LINES.push(`补充条款第 ${SANITIZED_LINES.length} 行（合成填充，无实体）。`);
const STUB_FAST = join(stubDir, 'stub-fast.mjs');
writeFileSync(STUB_FAST, `process.stdout.end(${JSON.stringify(SANITIZED_LINES.join('\n'))});\n`, 'utf8');
const STUB_SLOW = join(stubDir, 'stub-slow.mjs');
writeFileSync(STUB_SLOW, 'await new Promise((r) => setTimeout(r, 6000));\nprocess.stdout.end("late");\n', 'utf8');
// 引擎桩的 packageRoot 锚（engine.configured 只检查 src/legal_anonymizer/__init__.py
// 在位 = 入口存在性预检；CLI 执行体由桩承载——断开态桩+具名口径）
const FAKE_ROOT = join(stubDir, 'anonymizer-root');
{ const { mkdirSync } = await import('node:fs'); mkdirSync(join(FAKE_ROOT, 'src', 'legal_anonymizer'), { recursive: true }); writeFileSync(join(FAKE_ROOT, 'src', 'legal_anonymizer', '__init__.py'), '# probe stub anchor (engine entry presence check)\n', 'utf8'); }

// 合成源材料（含结构化 PII 形状；仅本地临时目录）
const SOURCE_FILE = join(dataDir, 'probe-material.txt');
writeFileSync(SOURCE_FILE, [
  '诉讼材料摘录（合成探针材料）',
  '当事人：张三（合成名），联系电话 13800001234（合成号）',
  '联系邮箱 bingqi-probe@example.invalid',
  '身份证号 110101199003077512（合成校验位占位）',
  ...Array.from({ length: 60 }, (_, i) => `证据清单第 ${i + 1} 项：合成内容填充行。`),
].join('\n'), 'utf8');
const SOURCE_PDF = join(dataDir, 'probe-page.pdf');
writeFileSync(SOURCE_PDF, '%PDF-1.4 合成占位（非真实 PDF）\n', 'utf8');
const MISSING_PATH = join(dataDir, 'no-such-file.txt');

const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const auditMounted = mountAuditLedgerModule(router, { dbPath: join(dataDir, 'modules', `${AUDIT_MODULE_NAME}.db`) });
const auditAppend = (input) => auditMounted.store.append(input);

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
  }
};
const waitFor = async (fn, timeoutMs, intervalMs = 120) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
};

// ---------------------------------------------------------------------------
// R) mount：121 表形 + 17 条逐位 + 前 99 sha（I-1）
// ---------------------------------------------------------------------------
console.log('== R) mount: append-only + I-1 snapshot ==');
const stageEvents = [];
const mounted = mountRedactionAnonymizerModule(router, {
  dbPath: join(dataDir, 'modules', `${REDACTION_MODULE_NAME}.db`),
  vaultDir: join(dataDir, 'modules', 'juscite.vault'),
  packageRoot: ANONYMIZER_ROOT || FAKE_ROOT, // 断开态：真仓根不设，桩锚过入口存在性预检
  pythonLauncher: `${process.execPath} ${STUB_FAST}`,
  controlledRoot: join(dataDir, 'modules', REDACTION_MODULE_NAME),
  auditAppend,
  emitPipelineStage: (input) => stageEvents.push(input),
});
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 122（core 99 + C2 2 + audit 4【批5-02 export】+ redaction 17）', lines.length === 122, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  const ok = REDACTION_ROUTES_17.every((want, i) => lines[105 + i] === want);
  check('mount/tail-pos', 'redaction 17 条逐位追加在 audit 段之后：[105..121]（批5-02 audit export 段内追加 +1 后移）', ok,
    JSON.stringify(lines.slice(105, 122)));
}

// ---------------------------------------------------------------------------
// 1) 全链：源台账 → 任务 → 页面产物 → 复核动作 → 派生导出
// ---------------------------------------------------------------------------
console.log('== 1) full chain: pick -> job -> review -> finalize -> confirm -> export ==');
let JOB = null;
let SRC = null;
let DER = null;
{
  const pick = await call('POST', `${P}/sources`, { paths: [SOURCE_FILE, SOURCE_PDF, MISSING_PATH] });
  check('pick/register', '#62 pick 登记：文本源入库、sha256 与盘上一致', pick?.count === 1 && pick.sources?.[0]?.sha256 === sha256File(SOURCE_FILE),
    JSON.stringify(pick).slice(0, 240));
  const pdfSkip = pick?.skipped?.find((s) => s.path === SOURCE_PDF);
  const missingSkip = pick?.skipped?.find((s) => s.path === MISSING_PATH);
  check('pick/pdf-named-unsupported', '页面域源（.pdf）具名 unsupported 拒收（redaction-ocr.exe 未接线，不静默）',
    pdfSkip?.state === 'unsupported' && /redaction-ocr\.exe/.test(String(pdfSkip?.reason)), JSON.stringify(pdfSkip));
  check('pick/missing-blocked', '路径不存在 → blocked 具名', missingSkip?.state === 'blocked', JSON.stringify(missingSkip));
  SRC = pick?.sources?.[0];

  const pickAgain = await call('POST', `${P}/sources`, { paths: [SOURCE_FILE] });
  check('pick/idempotent', '同哈希重复 pick 幂等（复用已登记源）', pickAgain?.count === 1 && pickAgain.sources?.[0]?.id === SRC?.id,
    JSON.stringify({ again: pickAgain?.sources?.[0]?.id, first: SRC?.id }));

  const list = await call('GET', `${P}/sources`);
  check('sources/list-metadata', '#63 源台账：元数据面（无 content/无内部路径字段）',
    list?.count === 1 && !('content' in list.sources[0]) && !('sourcePath' in list.sources[0]) && !('path' in list.sources[0]),
    JSON.stringify(list).slice(0, 200));

  const badPick = await call('POST', `${P}/sources`, {});
  check('pick/bad-input', '缺 paths → validation_error', badPick?.code === 'validation_error' && badPick?.status === 400, JSON.stringify(badPick));
  const unknownSrc = await call('POST', `${P}/sources/src_nope/jobs`, {});
  check('startsource/notfound', '未知源 startSource → not_found(404)', unknownSrc?.code === 'not_found' && unknownSrc?.status === 404, JSON.stringify(unknownSrc));

  const started = await call('POST', `${P}/sources/${SRC.id}/jobs`, { treatment: 'blockmask', threadId: 'thread-m06-probe' });
  check('start/accepted', '#66 startSource → 任务入队（source processing + job queued/processing）',
    started?.source?.status === 'processing' && ['queued', 'processing'].includes(started?.job?.status), JSON.stringify(started).slice(0, 200));
  JOB = started?.job?.id;

  const jobRow = await waitFor(async () => {
    const j = await call('GET', `${P}/jobs/${JOB}`);
    return j?.status === 'needs_review' ? j : null;
  }, 8000);
  check('job/needs-review', '任务收敛 needs_review（phase review_required + 3 页介质 + blockmask 策略在案）',
    !!jobRow && jobRow.phase === 'review_required' && jobRow.progressTotal === 3 && jobRow.degraded === false,
    JSON.stringify(jobRow).slice(0, 240));

  const review = await call('GET', `${P}/jobs/${JOB}/review`);
  const emailCand = review?.candidates?.find((c) => c.id === 'EMAIL_1');
  const phoneCand = review?.candidates?.find((c) => c.id === 'PHONE_1');
  check('review/get', '#71 review：页数 + 候选草案（EMAIL_1/PHONE_1 在案，enabled 初值 true）',
    review?.pages === 3 && !!emailCand && emailCand.enabled === true && emailCand.type === 'contact' && !!phoneCand,
    JSON.stringify(review?.candidates ?? null).slice(0, 260));

  const page1 = await call('GET', `${P}/jobs/${JOB}/review/page?page=1`);
  check('review/page-draft', '#72 页面评审介质（draft）：第 1 页含假名 token',
    page1?.page === 1 && page1?.medium === 'text' && /P-n1/.test(String(page1?.content)), JSON.stringify({ ...page1, content: String(page1?.content).slice(0, 80) }));
  const pageBad = await call('GET', `${P}/jobs/${JOB}/review/page?page=99`);
  const pageZero = await call('GET', `${P}/jobs/${JOB}/review/page?page=0`);
  check('review/page-bad', '页码越界/0 → validation_error',
    pageBad?.code === 'validation_error' && pageZero?.code === 'validation_error', JSON.stringify({ pageBad: pageBad?.code, pageZero: pageZero?.code }));
  const pageFinalEarly = await call('GET', `${P}/jobs/${JOB}/review/page?page=1&result=1`);
  check('review/page-final-early', 'finalize 前取最终页 → conflict 具名', pageFinalEarly?.code === 'conflict', JSON.stringify(pageFinalEarly));

  const thumb = await call('GET', `${P}/jobs/${JOB}/review/thumbnail?page=2`);
  check('review/thumbnail', '#73 缩略：文本介质缩略（具名非视觉，preview ≤160 + contentChars）',
    thumb?.medium === 'text-thumbnail' && String(thumb?.preview).length <= 160 && thumb?.contentChars > 0 && /nativeImage/.test(String(thumb?.note)),
    JSON.stringify(thumb).slice(0, 220));

  const reviewBefore = await call('GET', `${P}/jobs/${JOB}/review`);
  const fullList = (reviewBefore?.candidates ?? []).map((c) =>
    c.id === 'EMAIL_1' ? { id: c.id, enabled: false } : c.id === 'DATE_1' ? { id: c.id, enabled: true, replacement: '[日期]' } : { id: c.id, enabled: c.enabled });
  const save = await call('POST', `${P}/jobs/${JOB}/review/save`, { candidates: fullList });
  check('review/save', '#74 复核草案保存（全量替换语义，原版同构）：7 项在案、显式禁用不计 newlyDisabled',
    save?.ok === true && save?.candidates === fullList.length && save?.disabled === 0, JSON.stringify(save));
  const review2 = await call('GET', `${P}/jobs/${JOB}/review`);
  const email2 = review2?.candidates?.find((c) => c.id === 'EMAIL_1');
  const date2 = review2?.candidates?.find((c) => c.id === 'DATE_1');
  check('review/save-persisted', '草案持久化（EMAIL_1 enabled=false；DATE_1 replacement=[日期]）',
    email2?.enabled === false && date2?.replacement === '[日期]', JSON.stringify({ email2, date2 }));
  const saveOmit = await call('POST', `${P}/jobs/${JOB}/review/save`, { candidates: fullList.filter((c) => c.id !== 'ORG_1') });
  check('review/save-omit-disable', '未提交的既有 enabled 候选 → 置 disabled + 记 delete_false_positive（原版 newlyDisabled 同构）',
    saveOmit?.ok === true && saveOmit?.disabled === 1, JSON.stringify(saveOmit));
  const saveRestore = await call('POST', `${P}/jobs/${JOB}/review/save`, { candidates: fullList.map((c) => c.id === 'ORG_1' ? { id: c.id, enabled: true } : c) });
  check('review/save-restore', '重新提交恢复 ORG_1 enabled（后续烧录面确定性）', saveRestore?.ok === true, JSON.stringify(saveRestore));
  const saveBad = await call('POST', `${P}/jobs/${JOB}/review/save`, { candidates: [{ id: 'NOPE_9', enabled: false }] });
  check('review/save-bad', '未知候选 id → validation_error 具名', saveBad?.code === 'validation_error' && /NOPE_9/.test(String(saveBad?.message)), JSON.stringify(saveBad));

  const decision = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'PHONE_1', action: 'delete_false_positive', reason: 'not_sensitive', ruleScope: 'occurrence',
  });
  check('review/decision', '#75 误报决定（occurrence 全功能）→ ok', decision?.ok === true, JSON.stringify(decision));
  const decisionBad = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'PHONE_1', action: 'delete_false_positive', reason: 'just_because', ruleScope: 'occurrence',
  });
  const decisionGlobal = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'EMAIL_1', action: 'delete_false_positive', reason: 'duplicate', ruleScope: 'global',
  });
  check('review/decision-bad-reason', '非法 reason → validation_error', decisionBad?.code === 'validation_error', JSON.stringify(decisionBad));
  check('review/decision-rule-scope-unwired-503', '规则作用域（global）sink 未接线（本探针 redaction 单挂不接 privacy）→ 具名 503 capability_unavailable（宿主装配缺失 fail-closed；三作用域回接全链见 probe-m06-privacy-rule-wiring）',
    decisionGlobal?.code === 'capability_unavailable' && decisionGlobal?.status === 503 && /sink not wired/.test(String(decisionGlobal?.message)), JSON.stringify(decisionGlobal));

  const finalized = await call('POST', `${P}/jobs/${JOB}/finalize`, {});
  check('finalize/final-preview', '#69 finalize：最终预览生成（phase final_preview + 派生 sha256 在案）',
    finalized?.phase === 'final_preview' && typeof finalized?.derivativeSha256 === 'string', JSON.stringify(finalized).slice(0, 240));
  DER = finalized?.derivativeId;

  const reviewPost = await call('GET', `${P}/jobs/${JOB}/review`);
  check('review/residual-handle', '残留说明 = 句柄级（evaluated:false + reportHandle；红线不读 report 内容，具名不冒充已复检）',
    reviewPost?.residual?.evaluated === false && /\.report\.md$/.test(String(reviewPost?.residual?.reportHandle ?? '')),
    JSON.stringify(reviewPost?.residual ?? null));

  const returned = await call('POST', `${P}/jobs/${JOB}/return-to-review`, {});
  check('return-to-review/back', '#76 returnToReview：phase 退回 review_required（preview 派生弃置，源 latest 清空）',
    returned?.phase === 'review_required' && returned?.status === 'needs_review', JSON.stringify(returned).slice(0, 200));
  const reFinalized = await call('POST', `${P}/jobs/${JOB}/finalize`, {});
  check('finalize/re-finalize', '退回后可重新 finalize（phase final_preview 再次在案）',
    reFinalized?.phase === 'final_preview', JSON.stringify(reFinalized).slice(0, 160));
  DER = reFinalized?.derivativeId;

  const finalPage1 = await call('GET', `${P}/jobs/${JOB}/review/page?page=1&result=1`);
  const fp = String(finalPage1?.content ?? '');
  check('review/page-final-burn', '最终页装配：enabled 候选烧录（PHONE_1→█、DATE_1→[日期]）、disabled 保留（EMAIL_1 可回填）',
    fp.includes('█') && fp.includes('[日期]') && fp.includes('EMAIL_1') && !fp.includes('PHONE_1') && !fp.includes('P-n1'),
    JSON.stringify(fp.slice(0, 120)));

  const confirmed = await call('POST', `${P}/jobs/${JOB}/confirm`, {});
  check('confirm/ready', '#70 confirm：任务 ready + 派生 final + 源 ready',
    confirmed?.status === 'ready' && confirmed?.phase === 'ready', JSON.stringify(confirmed));
  const srcAfter = await call('GET', `${P}/sources`);
  check('confirm/source-ready', '源状态随确认收敛 ready（latestDerivativeId 在案）',
    srcAfter?.sources?.[0]?.status === 'ready' && typeof srcAfter?.sources?.[0]?.latestDerivativeId === 'string', JSON.stringify(srcAfter).slice(0, 220));
  const pagesDirGone = !existsSync(join(dataDir, 'modules', REDACTION_MODULE_NAME, 'jobs', JOB, 'pages'));
  check('confirm/temp-cleaned', '确认后临时件清理（评审页目录已删，原版 cleanTemporaryArtifacts 同构）', pagesDirGone, `pagesDirGone=${pagesDirGone}`);

  const exportPath = join(dataDir, 'exported-sanitized.txt');
  const exported = await call('POST', `${P}/derivatives/${DER}/export`, { outputPath: exportPath.slice(0, -4) });
  check('export/ok', '#78 派生导出：无扩展名自动补 .txt + 逐字节 sha256 复核通过',
    exported?.ok === true && exported?.outputPath === exportPath && existsSync(exportPath) && sha256File(exportPath) === exported?.sha256,
    JSON.stringify(exported));
  const tampered = await call('POST', `${P}/derivatives/${DER}/export`, { outputPath: join(dataDir, 'again.txt') });
  check('export/precheck-tamper', '导出前派生完整性复核（此处尚未篡改 → 第二次导出同样 ok）', tampered?.ok === true, JSON.stringify(tampered));

  // 完整性面（具名拒绝）：篡改盘上派生 → 导出必须具名拒绝
  const derPath = join(dataDir, 'modules', REDACTION_MODULE_NAME, 'derivatives', DER, 'sanitized.txt');
  const derShaBefore = sha256File(derPath);
  writeFileSync(derPath, `${readFileSync(derPath, 'utf8')}\nTAMPERED\n`, 'utf8');
  const exportTampered = await call('POST', `${P}/derivatives/${DER}/export`, { outputPath: join(dataDir, 'tampered.txt') });
  check('integrity/export-tamper-named', '完整性失败具名拒绝：派生被篡改 → 导出 409 具名（不静默放行）',
    exportTampered?.code === 'conflict' && exportTampered?.status === 409 && /校验失败/.test(String(exportTampered?.message)), JSON.stringify(exportTampered));
  const confirmTampered = await call('POST', `${P}/jobs/${JOB}/confirm`, {});
  check('integrity/confirm-after-ready', '已确认任务重复 confirm → conflict（状态机门）', confirmTampered?.code === 'conflict', JSON.stringify(confirmTampered));
  writeFileSync(derPath, readFileSync(derPath, 'utf8').replace(/\nTAMPERED\n$/, ''), 'utf8');
  check('integrity/restore', '篡改还原（探针材料自清理）', sha256File(derPath) === derShaBefore, 'restored');

  const cancelReady = await call('POST', `${P}/jobs/${JOB}/cancel`, {});
  check('cancel/terminal-409', '终态任务取消 → conflict 具名（不可取消状态）',
    cancelReady?.code === 'conflict' && /可取消状态/.test(String(cancelReady?.message)), JSON.stringify(cancelReady));

  const scrubJob = await call('POST', `${P}/jobs`, { text: '举证材料联系邮箱 bingqi-probe@example.invalid（合成探针材料）。' });
  check('scrub/c3-face-intact', 'C3 文本 scrub 面零回归：POST jobs → done（桩引擎输出含 token）',
    scrubJob?.status === 'done' && typeof scrubJob?.mapHandle === 'string', JSON.stringify(scrubJob).slice(0, 200));

  // 完整性面（具名拒绝）：篡改来源快照 → 任务启动即 failed source_changed
  const snapshotDir = join(dataDir, 'modules', REDACTION_MODULE_NAME, 'sources', SRC.id);
  const snapshotPath = join(snapshotDir, readdirSync(snapshotDir)[0]);
  const snapSha = sha256File(snapshotPath);
  writeFileSync(snapshotPath, `${readFileSync(snapshotPath, 'utf8')}\nTAMPER-LINE\n`, 'utf8');
  const reStarted = await call('POST', `${P}/sources/${SRC.id}/jobs`, {});
  const failedRow = await waitFor(async () => {
    const j = await call('GET', `${P}/jobs/${reStarted?.job?.id}`);
    return j?.status === 'failed' ? j : null;
  }, 8000);
  check('integrity/source-changed-named', '完整性失败具名拒绝启动任务：来源快照哈希不一致 → failed source_changed（不静默跳过校验）',
    !!failedRow && failedRow.phase === 'source_changed' && /哈希不一致/.test(String(failedRow.error)), JSON.stringify(failedRow).slice(0, 240));
  writeFileSync(snapshotPath, readFileSync(snapshotPath, 'utf8').replace('\nTAMPER-LINE\n', ''), 'utf8');
  check('integrity/snapshot-restore', '来源快照还原（sha 与登记一致）', sha256File(snapshotPath) === snapSha, 'restored');
}

// ---------------------------------------------------------------------------
// 3) pipeline_stage 事件承载进度（进程内记录器）
// ---------------------------------------------------------------------------
console.log('== 3) pipeline_stage events (in-process recorder) ==');
{
  const mine = stageEvents.filter((e) => e.jobId === JOB);
  const stages = mine.map((e) => e.stage);
  const wanted = ['queued', 'verify_source', 'scrub', 'review_required', 'final_preview', 'ready'];
  check('events/stage-sequence', 'pipeline_stage 承载全阶段进度（queued→verify_source→scrub→review_required→final_preview→ready）',
    wanted.every((s) => stages.includes(s)), JSON.stringify([...new Set(stages)]));
  const rv = mine.find((e) => e.stage === 'review_required');
  check('events/progress-fields', '进度字段在案（current/total/message/status）',
    rv?.current === 3 && rv?.total === 3 && rv?.status === 'needs_review' && typeof rv?.message === 'string' && rv.message.length > 0, JSON.stringify(rv));
}

// ---------------------------------------------------------------------------
// 7) #67 document:start（documents-shelf 钩子两段式回接）
// ---------------------------------------------------------------------------
console.log('== 7) document start (shelf hook, dedupe, stale-marking) ==');
{
  const documentsMounted = mountDocumentsShelfModule(router, {
    dbPath: join(dataDir, 'modules', `${DOCUMENTS_MODULE_NAME}.db`),
    mirrorRoot: join(dataDir, 'modules', DOCUMENTS_MODULE_NAME, 'documents'),
  });
  documentsMounted.setAuditAppend(auditAppend);
  mounted.setDocumentContent((documentId) => {
    const doc = documentsMounted.store.get(documentId);
    return doc ? { title: doc.title, content: doc.content, caseId: doc.caseId } : null;
  });

  const noHook404 = await call('POST', `${P}/documents/doc_missing/jobs`, {});
  check('document/notfound', '未知文书 → not_found（钩子已接，查无此件）', noHook404?.code === 'not_found', JSON.stringify(noHook404));

  const created = await call('POST', '/v1/juscite.documents.shelf/documents', {
    title: '代理合同初稿',
    content: '甲方：李四（合成名）……\n联系方式 13900001234（合成号）。\n',
  });
  const docId = created?.id;
  const docJob = await call('POST', `${P}/documents/${docId}/jobs`, {});
  check('document/start', '#67 document:start → 文书源入账 + 任务入队',
    docJob?.source?.origin === 'document' && docJob?.source?.documentId === docId && ['queued', 'processing'].includes(docJob?.job?.status),
    JSON.stringify(docJob).slice(0, 220));
  const docJobRow = await waitFor(async () => {
    const j = await call('GET', `${P}/jobs/${docJob?.job?.id}`);
    return j?.status === 'needs_review' ? j : null;
  }, 8000);
  check('document/job-converges', '文书源任务收敛 needs_review', !!docJobRow, JSON.stringify(docJobRow).slice(0, 160));

  const again = await call('POST', `${P}/documents/${docId}/jobs`, {});
  check('document/dedupe', '同内容再启动幂等（sha 去重复用同源）', again?.source?.id === docJob?.source?.id, JSON.stringify({ again: again?.source?.id, first: docJob?.source?.id }));

  await call('POST', `/v1/juscite.documents.shelf/documents/${docId}/content`, { content: '甲方：王五（合成改名）……\n新联系方式 13700005678（合成号）。\n' });
  const third = await call('POST', `${P}/documents/${docId}/jobs`, {});
  check('document/new-version-new-source', '内容变更 → 新源（原版语义），同源不误复用', third?.source?.id !== docJob?.source?.id, JSON.stringify({ third: third?.source?.id, first: docJob?.source?.id }));
  const sourcesAll = await call('GET', `${P}/sources`);
  const oldRow = sourcesAll?.sources?.find((s) => s.id === docJob?.source?.id);
  check('document/old-stale', '旧源标记 stale（原版 stale-marking 同构）', oldRow?.status === 'stale', JSON.stringify(oldRow));
}

// ---------------------------------------------------------------------------
// 8) dispose
// ---------------------------------------------------------------------------
console.log('== 8) dispose ==');
{
  mounted.host.disposeModule(REDACTION_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule 后还原（audit 4 保留 + documents 21 = 126，均含批5-02 各 +1）',
    lines.length === 126 && lines[101] === 'POST /v1/juscite.audit.ledger/entries', `len=${lines.length}`);
}

// ---------------------------------------------------------------------------
// 5) 超时可注入短值（timeoutMs=900 + 慢引擎桩 → failed 具名）
// ---------------------------------------------------------------------------
console.log('== 5) timeout injection (short value) ==');
{
  const mB = mountRedactionAnonymizerModule(router, {
    dbPath: join(dataDir, 'modules', 'redaction-timeout.db'),
    packageRoot: ANONYMIZER_ROOT || FAKE_ROOT,
    vaultDir: join(dataDir, 'modules', 'juscite.vault'),
    pythonLauncher: `${process.execPath} ${STUB_SLOW}`,
    controlledRoot: join(dataDir, 'modules', 'redaction-timeout-ws'),
    timeoutMs: 900,
    auditAppend,
  });
  const picked = await call('POST', `${P}/sources`, { paths: [SOURCE_FILE] });
  const started = await call('POST', `${P}/sources/${picked.sources[0].id}/jobs`, {});
  let lastRow = null;
  const failed = await waitFor(async () => {
    lastRow = await call('GET', `${P}/jobs/${started?.job?.id}`);
    return lastRow?.status === 'failed' ? lastRow : null;
  }, 12000);
  check('timeout/named-failed', '超时可注入短值：timeoutMs=900 + 慢桩 → failed 具名 "timed out after 900ms"（缺省 30min 语义可测）',
    !!failed && /timed out after 900ms/.test(String(failed?.error)), JSON.stringify(lastRow ?? started ?? null).slice(0, 260));
  const auditKinds = auditMounted.store.list({ limit: 500 }).map((e) => e.kind);
  check('timeout/audited', '失败落 M19 哈希链（redaction.job.failed）', auditKinds.includes('redaction.job.failed'), 'audit ok');
  mB.host.disposeModule(REDACTION_MODULE_NAME);
}

// ---------------------------------------------------------------------------
// 2) 取消中途任务状态收敛（AbortSignal kill 子进程）
// ---------------------------------------------------------------------------
console.log('== 2) cancel mid-task convergence ==');
{
  const mC = mountRedactionAnonymizerModule(router, {
    dbPath: join(dataDir, 'modules', 'redaction-cancel.db'),
    packageRoot: ANONYMIZER_ROOT || FAKE_ROOT,
    vaultDir: join(dataDir, 'modules', 'juscite.vault'),
    pythonLauncher: `${process.execPath} ${STUB_SLOW}`,
    controlledRoot: join(dataDir, 'modules', 'redaction-cancel-ws'),
    auditAppend,
  });
  const picked = await call('POST', `${P}/sources`, { paths: [SOURCE_FILE] });
  const started = await call('POST', `${P}/sources/${picked.sources[0].id}/jobs`, {});
  const inScrub = await waitFor(async () => {
    const j = await call('GET', `${P}/jobs/${started?.job?.id}`);
    return ['queued', 'processing'].includes(j?.status) && j?.phase === 'scrub' ? j : null;
  }, 6000);
  check('cancel/running', '中途态在案（phase=scrub，慢桩引擎运行中）', !!inScrub, JSON.stringify(inScrub).slice(0, 160));
  const cancelled = await call('POST', `${P}/jobs/${started?.job?.id}/cancel`, {});
  check('cancel/accepted', '#68 cancel 受理（受理响应为任务行，非错误）',
    !!cancelled && !cancelled.code && ['queued', 'processing', 'cancelled'].includes(cancelled.status), JSON.stringify(cancelled).slice(0, 200));
  const converged = await waitFor(async () => {
    const j = await call('GET', `${P}/jobs/${started?.job?.id}`);
    return j?.status === 'cancelled' ? j : null;
  }, 6000);
  check('cancel/converged', '取消后状态收敛 cancelled（phase/cancelledAt/cancelRequested，子进程已被 kill）',
    !!converged && converged.phase === 'cancelled' && typeof converged.cancelledAt === 'number' && converged.cancelRequested === true, JSON.stringify(converged).slice(0, 220));
  const srcRow = await call('GET', `${P}/sources`);
  check('cancel/source-recomputed', '源状态回算（无派生 → none；原版 cancelled 语义同构）',
    srcRow?.sources?.[0]?.status === 'none', JSON.stringify(srcRow).slice(0, 160));
  const cancelAgain = await call('POST', `${P}/jobs/${started?.job?.id}/cancel`, {});
  check('cancel/terminal-409', '已取消任务再取消 → conflict', cancelAgain?.code === 'conflict', JSON.stringify(cancelAgain));
  mC.host.disposeModule(REDACTION_MODULE_NAME);
}

// ---------------------------------------------------------------------------
// 6) fail-closed：无 packageRoot
// ---------------------------------------------------------------------------
console.log('== 6) fail-closed without packageRoot ==');
{
  const mD = mountRedactionAnonymizerModule(router, {
    dbPath: join(dataDir, 'modules', 'redaction-bare.db'),
    vaultDir: join(dataDir, 'modules', 'juscite.vault'),
    controlledRoot: join(dataDir, 'modules', 'redaction-bare-ws'),
  });
  const sourcesBefore = await call('GET', `${P}/sources`);
  const denied = await call('POST', `${P}/jobs`, { text: 'x' });
  check('failclosed/scrub-503', '无 packageRoot → C3 面 503 capability_unavailable（fail-closed）',
    denied?.code === 'capability_unavailable' && denied?.status === 503, JSON.stringify({ code: denied?.code, status: denied?.status }));
  const picked = await call('POST', `${P}/sources`, { paths: [SOURCE_FILE] });
  check('failclosed/pick-still-works', 'pick 登记面不依赖引擎（检查登记照常）', picked?.count >= 1, JSON.stringify(picked).slice(0, 160));
  const deniedJob = await call('POST', `${P}/sources/${picked.sources[0].id}/jobs`, {});
  check('failclosed/startsource-503', '无 packageRoot → startSource 503 具名', deniedJob?.code === 'capability_unavailable' && deniedJob?.status === 503, JSON.stringify(deniedJob));
  const sourcesAfter = await call('GET', `${P}/sources`);
  check('failclosed/no-ledger-row', 'fail-closed 不产生半截任务台账（任务数不增）', sourcesAfter?.count === sourcesBefore?.count + 1, `before=${sourcesBefore?.count} after=${sourcesAfter?.count}`);
  const nf = await call('GET', `${P}/jobs/job_nope/review`);
  check('failclosed/review-404', '未知任务复核 → not_found(404)', nf?.code === 'not_found', JSON.stringify(nf));
  mD.host.disposeModule(REDACTION_MODULE_NAME);
}

// ---------------------------------------------------------------------------
// 4) 审计链（M19 联动全链核对）
// ---------------------------------------------------------------------------
console.log('== 4) audit chain ==');
{
  const verify = await call('GET', '/v1/juscite.audit.ledger/verify');
  const kinds = new Set(auditMounted.store.list({ limit: 500 }).map((e) => e.kind));
  const wanted = ['redaction.job.review_required', 'redaction.derivative.preview', 'redaction.derivative.confirm',
    'redaction.derivative.export', 'redaction.review.save', 'redaction.review.false_positive',
    'redaction.review.return', 'redaction.job.cancel', 'redaction.job.failed'];
  check('audit/chain-ok', '审计链完好（hash chain verify ok:true）', verify?.ok === true, JSON.stringify(verify));
  check('audit/kinds-present', `全链审计 kind 在案（${wanted.join(' / ')}）`,
    wanted.every((k) => kinds.has(k)), `missing=${wanted.filter((k) => !kinds.has(k)).join(',') || '(none)'}`);
}

// ---------------------------------------------------------------------------
// 9) spawn：stub runtime HTTP 全链（含 SSE pipeline_stage）
// ---------------------------------------------------------------------------
console.log('== 9) spawn: HTTP full chain (HEAD build serve-entry + engine stub) ==');
{
  const port = 18995;
  const dir = mkdtempSync(join(tmpdir(), 'juscite-m06-head-rt-'));
  process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });
  // 引擎桩锚目录（子进程视角的 packageRoot 入口存在性）+ 桩 launcher 经既有
  // env 聚合面注入（JUSCITE_ANONYMIZER_ROOT / JUSCITE_PYTHON_LAUNCHER）
  const rtAnchor = join(dir, 'anonymizer-root', 'src', 'legal_anonymizer');
  mkdirSync(rtAnchor, { recursive: true });
  writeFileSync(join(rtAnchor, '__init__.py'), '# probe stub anchor\n', 'utf8');
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
    env: {
      ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub',
      JUSCITE_ANONYMIZER_ROOT: join(dir, 'anonymizer-root'),
      JUSCITE_PYTHON_LAUNCHER: `${process.execPath} ${STUB_FAST}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: `http://127.0.0.1:${port}`, token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => { rt.stderr += String(d); });
  child.on('exit', () => { rt.dead = true; });
  try {
    const ready = await waitReady(rt, 20000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-240))) {
      const thread = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'm06-probe' } });
      const threadId = thread.json?.id;
      const sse = await openSse(rt, threadId);
      const picked = await req(rt, `${P}/sources`, { method: 'POST', body: { paths: [SOURCE_FILE] } });
      check('spawn/pick-200', 'HTTP pick → 200 登记', picked.status === 200 && picked.json?.count === 1, `${picked.status} ${JSON.stringify(picked.json).slice(0, 160)}`);
      const started = await req(rt, `${P}/sources/${picked.json?.sources?.[0]?.id}/jobs`, { method: 'POST', body: { threadId, treatment: 'blockmask' } });
      check('spawn/start-200', 'HTTP startSource（带 threadId）→ 200 入队', started.status === 200 && started.json?.job?.id, `${started.status}`);
      const jobId = started.json?.job?.id;
      const reviewed = await waitFor(async () => {
        const r = await req(rt, `${P}/jobs/${jobId}/review`);
        return r.status === 200 ? r.json : null;
      }, 10000);
      check('spawn/review-200', 'HTTP review → 200（页 + 候选）', !!reviewed && reviewed.pages >= 1 && Array.isArray(reviewed.candidates), `pages=${reviewed?.pages}`);
      const fin = await req(rt, `${P}/jobs/${jobId}/finalize`, { method: 'POST', body: {} });
      const con = await req(rt, `${P}/jobs/${jobId}/confirm`, { method: 'POST', body: {} });
      check('spawn/finalize-confirm', 'HTTP finalize+confirm → phase ready', con.status === 200 && con.json?.status === 'ready', `${fin.status}/${con.status} ${JSON.stringify(con.json).slice(0, 120)}`);
      const exp = await req(rt, `${P}/derivatives/${fin.json?.derivativeId}/export`, { method: 'POST', body: { outputPath: join(dir, 'out-sanitized.txt') } });
      check('spawn/export-200', 'HTTP export → 200 + sha256 复核', exp.status === 200 && exp.json?.ok === true, `${exp.status} ${JSON.stringify(exp.json).slice(0, 140)}`);
      // SSE pipeline_stage（真 bus 事件面；零新增 kind）
      const gotStage = await new Promise((resolve) => {
        const deadline = Date.now() + 8000;
        const timer = setInterval(() => {
          const frames = parseFrames(sse).filter((f) => f.kind === 'pipeline_stage');
          if (frames.some((f) => f.data?.details?.jobId === jobId)) { clearInterval(timer); resolve(true); }
          else if (Date.now() > deadline) { clearInterval(timer); resolve(false); }
        }, 200);
      });
      check('spawn/sse-pipeline-stage', 'SSE 事件面 pipeline_stage 承载任务进度（真 bus；details.jobId 对账）', gotStage === true, `got=${gotStage}`);
      const entries = await req(rt, '/v1/juscite.audit.ledger/entries?limit=500');
      const kinds = new Set((entries.json?.entries ?? []).map((e) => e.kind));
      check('spawn/audit-kinds', 'HTTP 全链审计落账（preview/confirm/export 在案）',
        ['redaction.derivative.preview', 'redaction.derivative.confirm', 'redaction.derivative.export'].every((k) => kinds.has(k)),
        `kinds=${[...kinds].filter((k) => k.startsWith('redaction')).join(',')}`);
      sse.abort();
    }
  } finally {
    cleanupRt(rt);
  }
}

process.exit(finish('probe-m06-redaction'));
