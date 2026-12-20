#!/usr/bin/env node
/** Calc package acceptance: real DSH mounting, five EXACT tools/default approval,
 * fifteen plugin G2 APIs, original arithmetic/conversion/negative cases and disposal.
 * #126/#144 changed the original three-tool/zero-HTTP contract explicitly.
 * Root integrator owns the changing whole-pool cardinality and provenance anchor.
 * All fixture data and DSH stores are isolated; no model or credential is used.
 */
// @cat:守卫
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = normalize(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(REPO, 'runtime', 'dist');
const POOL_MANIFEST = join(REPO, 'plugins', 'dsh-engine', 'plugins.json');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
if (!existsSync(join(REPO, 'plugins', 'dsh-engine', 'calc', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/calc/index.js not found at ${join(REPO, 'plugins', 'dsh-engine', 'calc')}`);
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

// ------------------------------------------------------------ env 重定向 ----

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-p113-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const STORAGE_OVERRIDES = {
  JUSCITE_CALC_DB: join(ROOT, 'calc.db'), JUSCITE_CASES_DIR: join(ROOT, 'case-engine'),
  JUSCITE_CASES_REGISTRY_DB: join(ROOT, 'registry.db'), JUSCITE_CASES_REGISTRY_ROOT: join(ROOT, 'case-files'),
  JUSCITE_CLIENTS_BOOK_DB: join(ROOT, 'clients.db'), JUSCITE_EVIDENCE_DB: join(ROOT, 'evidence.db'),
  JUSCITE_EVIDENCE_ROOT: join(ROOT, 'evidence-files'), JUSCITE_SCHEDULE_LINKS_DB: join(ROOT, 'schedule-links.db'),
  JUSCITE_SCHEDULE_BOARD_DB: join(ROOT, 'schedule-board.db'), JUSCITE_TASKS_BOARD_DB: join(ROOT, 'tasks.db'),
  JUSCITE_VIZ_DIR: join(ROOT, 'viz'),
};
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH', ...Object.keys(STORAGE_OVERRIDES)];
  // #124 案件域搬迁批1a（2026-11-25）：cases 插件证据面按 JUSCITE_DATA_DIR 定位存储（serve-entry 生产注入；进程内宿主探针同款种子通道，probe-122 env 种子先例）——缺省 fail-closed 具名拒开第二份数据面。

const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
  ['JUSCITE_DOCS_DB', join(ROOT, 'docs-data', 'docs.db')],
  ['JUSCITE_CASES_DB', join(ROOT, 'plugin-cases.db')],
  ['JUSCITE_REDACTION_DB', join(ROOT, 'plugin-redaction.db')],
  ['JUSCITE_RESEARCH_DIR', join(ROOT, 'plugin-research')],
  ['JUSCITE_SKILLS_DIR', join(DSH_HOME, 'skills')],
  ['JUSCITE_SKILL_MARKET', join(DSH_HOME, 'skill-market')],
  ['JUSCITE_SKILL_TRASH', join(DSH_HOME, 'skill-trash')],
]) process.env[key] = value;
Object.assign(process.env, STORAGE_OVERRIDES);

const cleanup = () => {
  for (const [key, value] of ENV_SAVED) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* disposable */ }
};
process.on('exit', cleanup);

// ----------------------------------------------------------- rig（真宿主）----

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-p113-host-'));
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ } });
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const externalNames = [];
const externalPolicies = [];
const host = new DshPluginHost({
  dataDir,
  store,
  bus,
  gate,
  userInputGate,
  approvalPolicy: 'auto',
  registerToolNames: (names) => externalNames.push(...names),
  registerToolPolicies: (policies) => { for (const [k, v] of policies) externalPolicies.push([k, v]); },
});

let turnSeq = 0;
const mkThread = () => {
  const id = `thread_p113_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const CALC_MODULE = 'juscite.bridge.juscite-calc';
const CALC_TOOLS = ['formula_lookup', 'calc_crosscheck', 'calc_convert', 'calc_calculate', 'rate_lookup', 'calc_invoice_next', 'calc_dunning_status'];

const toolRun = async (module, name, args) => {
  const decl = host.moduleHost().toolsOf(module).find((t) => t.name === name);
  if (!decl) throw new Error(`tool ${name} not found on ${module}`);
  return decl.run(args, mkThread());
};
const toolErr = async (module, name, args) => {
  try {
    await toolRun(module, name, args);
    return { __err: undefined };
  } catch (err) {
    return { __err: String((err)?.message ?? err) };
  }
};

// ------------------------------------------------------------- M 挂载段 ----

console.log('[p113] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', '当前14个源码包含 patent、memory；全部started/failed0/skipped0',
    report.started.length === 14 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/calc模块名', 'calc 模块 = juscite.bridge.juscite-calc 在 started（patch 行 id 推断）',
    report.started.some((r) => r.module === CALC_MODULE),
    report.started.map((r) => r.module).join(','));

  const calcTools = host.moduleHost().toolsOf(CALC_MODULE).map((t) => t.name);
  check('M3/calc七工具', '#126/#144 原五工具及取号、催告，恰七件',
    CALC_TOOLS.every((n) => calcTools.includes(n)) && calcTools.length === 7, calcTools.sort().join(','));
  check('M4/出线面', 'calc 七工具名称唯一，15 包共 275 个工具（P10-W04：workspace 9 只读闭集工具入池 +9；P02-W15：review_memo_status +1；P05-W50：legal_snapshot_import/regulatory_watch_run +2；P02-W51：template_preview/template_confirm +2；P06-W01：docs 矩阵抽取 matrix_extract_run/matrix_extract_status +2；P06-W02：docs 审查矩阵 matrix_review_create/matrix_review_read +2；P06-W52：docs 电子表格 generate_excel +1；P13-W153：docs 任务级模型偏好 review_model_preference +1；P06-W51：docs 矩阵内容层 cite_table_cells +1；P06-W03：docs 矩阵生成/聊天 read_table_cells +1；P02-W58：无新模型工具；P10-W08：docs 脱敏副本预览/应用与 PDF 大纲 +3；P06-W06：docs 抽取 extract_run_start/extract_run_status +2）',
    [...CALC_TOOLS, 'case_documents_list', 'case_documents_read', 'browser_action', 'intake_plan_step','browser_act','browser_status','viz_run','viz_status','agent_current_case_retrieval','wiki_group','knowledge_source_retry','research_status','knowledge_research_start','knowledge_research_status','knowledge_research_cancel','knowledge_research_resume','interview_definitions','interview_start','interview_answer','interview_action','interview_back','interview_suggest','evidence_workbench_read','evidence_workbench_write','pdf_compress','viz_check','evidence_get_page_index','material_convert','workspace_browser_open','workspace_browser_snapshot','workspace_browser_read','workspace_browser_act','workspace_image_read','workspace_image_list','workspace_image_generate','workspace_image_chroma_key','investigation_start','investigation_continue','investigation_cancel','investigation_source','review_memo_status','legal_snapshot_import','regulatory_watch_run','template_preview','template_confirm','matrix_extract_run','matrix_extract_status','matrix_review_create','matrix_review_read','generate_excel','review_model_preference','cite_table_cells','read_table_cells','docx_redact_preview','docx_redact_apply','pdf_outline','extract_run_start','extract_run_status'].every((n) => externalNames.filter((name) => name === n).length === 1) && externalNames.length === 280 && new Set(externalNames).size === 280,
    `pool=${externalNames.length}`);
  check('M5/策略面', '#113 三新工具策略随出线（缺省 on-request=写面过审批门的宿主口径）',
    CALC_TOOLS.every((n) => externalPolicies.some(([k, p]) => k === n && p === 'on-request')),
    JSON.stringify(CALC_TOOLS.map((n) => externalPolicies.find(([k]) => k === n))));
  const calcRoutes = host.connectionFetchRoutesList().filter((r) => r.path.startsWith('/api/juscite-calc/'));
  check('M6/计算HTTP面', '15 包 1562 个入口（P10-W02：workspace outbound-collect/confirm/cancel 与 docs annotations/candidates +4；P10-W04：cases 严格分析两路由 +2；P02-W15：阅卷笔录/工作日志/结案材料/历史报告/邮件模板 +5；P05-W50：knowledge 快照导入/目录/监管三面 +5；P01-W04：workspace 页图/缩略图/密码汇总/解锁/续读/块查询/视觉转录 +7；P02-W04：docs 起草 run 8+无状态/合同起草/答复草拟 12+AI 会话恢复 3+行内补全 1=+24；P03-W06：docs matrix 3+docx chat 7+docx sections 1=+11；P02-W51：docs 要素模板资产/抽取预填/模板预览 +17；P07-W02：cases 合同识别/应用/取消/查询+事实候选+阻断提示+画像健康 +6；P13-W152：docs 侧栏冻结 prepare/ask/cancel 3 + 文书事件投影 docx/chat/events 1 = +4；P13-W154：docs 版本改名/评论/历史/统计 4 路由 = +4；P06-W01：docs 矩阵抽取 runs/item/cancel/retry 4 路由 = +4；P06-W02：docs 审查矩阵 reviews/reviews item/update/delete + columns/import-workflow 5 路由 = +5；P06-W52：docs xlsx/generate 1 路由 = +1；P13-W153：docs ai/preferences + matrix/uploads/original + matrix/uploads/preview 3 路由 = +3；P06-W51：docs 矩阵内容层 matrix/columns/draft-prompt + matrix/reviews/export 2 路由 = +2；P06-W03：docs 矩阵生成/聊天 matrix/reviews/generate、generate/stop、cells/clear、cells/regenerate、chats、chats/messages 6 路由 = +6；P02-W58：docs research-export-word、report-templates、report-templates/export、case-review/draft 4 路由 + cases analysis/review-draft 1 路由 = +5；P10-W08：docs docx/redact-preview、docx/redact-apply、annotations/outline-ingest 3 路由 = +3；P06-W06：docs extracts 9 路由（fieldsets/runs/runs·item/runs·clone/runs·cancel/runs·resume/cells·review/cells·manual/cells·retry）= +9），calc 原 15 条、财务 25 条及报价 3 条逐项核对',
    host.connectionFetchRoutesList().length === 1583 &&
    [["docx/redact-preview","POST"],["docx/redact-apply","POST"],["annotations/outline-ingest","POST"],["matrix/runs","GET,HEAD,POST"],["matrix/runs/item","GET,HEAD"],["matrix/runs/cancel","POST"],["matrix/steps/retry","POST"],["ai/preferences","GET,HEAD,POST"],["matrix/uploads/original","GET,HEAD"],["matrix/uploads/preview","POST"],["matrix/reviews","GET,HEAD,POST"],["matrix/reviews/item","GET,HEAD"],["matrix/reviews/update","POST"],["matrix/reviews/delete","POST"],["matrix/columns/import-workflow","POST"],["xlsx/generate","POST"],["matrix/columns/draft-prompt","GET,HEAD,POST"],["matrix/reviews/export","POST"],["matrix/reviews/generate","POST"],["matrix/reviews/generate/stop","POST"],["matrix/cells/clear","POST"],["matrix/cells/regenerate","POST"],["matrix/chats","GET,HEAD,POST"],["matrix/chats/messages","GET,HEAD"],["research-export-word","POST"],["report-templates","GET,HEAD"],["report-templates/export","POST"],["case-review/draft","POST"],["extracts/fieldsets","GET,HEAD,POST"],["extracts/runs","GET,HEAD,POST"],["extracts/runs/item","GET,HEAD"],["extracts/runs/clone","POST"],["extracts/runs/cancel","POST"],["extracts/runs/resume","POST"],["extracts/cells/review","POST"],["extracts/cells/manual","POST"],["extracts/cells/retry","POST"]].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-docs/'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    ['element-types','element-catalog','element/extract','element/merge','element/validate','element/drafts/save','element/drafts/get','element/drafts/list','element/generate','element-staging/stage','element-staging/confirm','element-staging/list','element-staging/get','element-staging/cancel','templates/preview','templates/preview/confirm','templates/preview/cancel'].every((path) => host.connectionFetchRoutesList().filter((r) => r.path === '/api/juscite-docs/' + path).length === 1) &&
    [
      ["cases/case-analysis/fact-candidates","GET,HEAD,POST"],
      ["cases/case-analysis/blockers","GET,HEAD"],
      ["cases/recognize-contract","POST"],
      ["cases/recognize-contract/apply","POST"],
      ["cases/recognize-contract/cancel","POST"],
      ["cases/contract-terms","GET,HEAD"],
      ["cases/extraction/health","GET,HEAD"],
      ["cases/analysis/review-draft","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    ["review-memo/tasks","workbench/logs","cases/closing-materials","workbench/history","mail/builder/templates"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-cases/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    ["execution-investigation/start","execution-investigation/status","execution-investigation/cancel","execution-investigation/report","execution-investigation/stale","analysis/transition","analysis/regenerate","analysis/append","analysis/latest","analysis/revert","analysis/export"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-cases/'+path)
      return routes.length===1 && routes[0].methods.join(',')===["POST","GET","POST","POST","GET","POST","POST","POST","GET","POST","POST"][i]
    }) &&
    ["changes/list","changes/detail","images/settings"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-workspace/'+path)
      return routes.length===1 && routes[0].methods.join(',')===["POST","POST","GET,POST"][i]
    }) &&
    [
      ["cases/analysis/runs","GET"],
      ["cases/analysis/history","GET"],
      ["cases/analysis/prepare","POST"],
      ["cases/analysis/standard","POST"],
      ["cases/analysis/run","POST"],
      ["cases/analysis/cancel","POST"],
      ["cases/analysis/item","GET"],
      ["cases/analysis/stale","GET"],
      ["cases/analysis/trace","GET"],
      ["cases/analysis/blockers","GET"],
      ["cases/analysis/local-tidy","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    [
      ["workspace/material-jobs/start","POST"],
      ["workspace/material-jobs/status","GET"],
      ["workspace/material-jobs/convert-cancel","POST"],
      ["workspace/material-jobs/health","GET"],
      ["docs/convert","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    ["actions/state","actions/define","actions/run","actions/retry","actions/cancel","actions/resume","actions/read","analyzer/register","analyzer/run","analyzer/export","analyzer/preview","analyzer/confirm","analyzer/cancel","actions/tick"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-docs/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    [
      ["cases/materials/catalog","POST"],
      ["cases/materials/pages","POST"],
      ["cases/materials/read-error","POST"],
      ["cases/materials/layer","POST"],
      ["cases/materials/excerpts","POST"],
      ["cases/materials/split","POST"],
      ["cases/materials/merge","POST"],
      ["cases/materials/reclassify","POST"],
      ["cases/materials/batch","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    [
      ["cases/evidence/page-text","GET,POST"],
      ["cases/evidence/annotations","GET,POST"],
      ["cases/evidence/artifacts","POST"],
      ["cases/evidence/lineage","GET"],
      ["cases/page-vision/pages","GET"],
      ["cases/page-vision/readiness","GET"],
      ["cases/vision-readiness","GET"],
      ["cases/page-vision/start","POST"],
      ["cases/page-vision/rescan","POST"],
      ["cases/page-vision/cancel","POST"],
      ["cases/evidence-gaps/preview","POST"],
      ["cases/evidence-gaps/save","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    [
      ["docs/pdf/acroform","POST"],
      ["docs/pdf/assemble","POST"],
      ["cases/materials/volume","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    ["material-jobs/watermark"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-workspace/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    [
      ["docs/documents/drafting","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    [
      ["annotations/candidates","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-docs/'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    ["privacy/outbound-collect","privacy/outbound-confirm","privacy/outbound-cancel"].every((path)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-workspace/'+path)
      return routes.length===1 && routes[0].methods.join(',')==='POST'
    }) &&
    [
      ["cases/evidence-workbench/items","POST"],
      ["cases/evidence-workbench/status","POST"],
      ["cases/evidence-workbench/batch-status","POST"],
      ["cases/evidence-workbench/segments","POST"],
      ["cases/evidence-workbench/split-confirm","POST"],
      ["cases/evidence-workbench/merge","POST"],
      ["cases/evidence-workbench/groups","POST"],
      ["cases/evidence-workbench/batches","POST"],
      ["cases/evidence-workbench/move","POST"],
      ["cases/evidence-workbench/facts","POST"],
      ["cases/evidence-workbench/links","POST"],
      ["cases/evidence-workbench/cross-exam","POST"],
      ["cases/evidence-workbench/units","POST"],
      ["cases/evidence-workbench/hearing","POST"],
      ["cases/evidence-workbench/suggest","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    [
      ["cases/evidence-lists","POST"],
      ["cases/volumes/supplement","GET,POST"],
      ["cases/party-certificates","POST"],
      ["docs/pdf-tools/merge-supplement","POST"],
      ["docs/pdf-tools/cert-crop","POST"],
      ["workspace/materials/jobs/certificate-ocr","POST"]
    ].every(([path,methods])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===methods
    }) &&
    ["table/edit","table/delete","table/reorder","table/export","ml/groups","ml/samples","ml/confirm","ml/train","ml/predict","ml/export"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-cases/interviews/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    ["set_language","translation_export","translation_import","author","definitions/save"].every(path=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-cases/interviews/'+path)
      return routes.length===1 && routes[0].methods.join(',')==='POST'
    }) &&
    ["credentials/status","credentials","credentials/clear","credentials/probe","detect"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-workspace/video/'+path)
      return routes.length===1 && routes[0].methods.join(',')===["GET","POST","POST","POST","POST"][i]
    }) &&
    ["docs/pdf-tools/inspect","docs/pdf-tools/images-to-pdf","docs/pdf-tools/decrypt","docs/pdf-tools/form-inspect","docs/pdf-tools/form-fill","docs/pdf-tools/merge","docs/pdf-tools/split","docs/pdf-tools/rotate","docs/pdf-tools/preview","docs/pdf-tools/overlay","docs/pdf-tools/compress","docs/pdf-tools/cancel","workspace/materials/jobs/pdf-decrypt"].every(path=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')==='POST'
    }) &&
    ["sources","research"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-knowledge/ima/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    [['workspace/intake/probe','POST'],['workspace/materials/ocr/engines','GET,POST'],['cases/interviews/ocr-result','GET']].every(([path,method])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===method
    }) &&
    ["start","status","cancel","resume","report"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-knowledge/research/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    [['cases/workbench/workspace-root','GET'],['docs/source-versions','POST'],['knowledge/sources','POST']].every(([path,method])=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-'+path)
      return routes.length===1 && routes[0].methods.join(',')===method
    }) &&
    ["diagnostics/retrieve","diagnostics/compare"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-knowledge/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    ["capsules/compile","capsules/verify","receipts/register","receipts/list","receipts/show","receipts/verify"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-knowledge/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    ["charts"].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-viz/'+path)
      return routes.length===1 && routes[0].methods.join(',')==="POST"
    }) &&
    ['start','command','status','artifact'].every((path,i)=>{
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-viz/viz-timeline/'+path)
      return routes.length===1 && routes[0].methods.join(',')===(i<2?'POST':'GET,POST')
    }) &&
    ['definitions','sessions/list','history','templates','sessions/start','answer','action','back','stop','sessions/download','file','source','migrate','suggest','accept','party','save'].every((path,i) => {
      const routes=host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-cases/interviews/'+path)
      return routes.length===1 && routes[0].methods.join(',')===(i<4?'GET':'POST')
    }) &&
    host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-workspace/video/forensics/export').length===1 &&
    ['qa','citations/detail','groups','groups/members','groups/search'].every(path => host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-knowledge/'+path).length===1) &&
    ['bindings','inbox','outbox'].every(path => host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-workspace/channels/'+path).length===1) &&
    ['start','status','cancel','artifact'].every(part => host.connectionFetchRoutesList().filter(r=>r.path==='/api/juscite-viz/viz/'+part).length===1) &&
    ['question','corrections','speech-models','speech/open','speech/chunk','speech/close','speech/events'].every(path =>
      host.connectionFetchRoutesList().filter(r => r.path === '/api/juscite-workspace/video/'+path).length === 1) &&
    ['security-events','video/forensics/start','video/forensics/jobs','video/forensics/status','video/forensics/cancel','video/forensics/file'].every(path =>
      host.connectionFetchRoutesList().filter(r => r.path === '/api/juscite-workspace/'+path).length === 1) &&
    ['accounts','messages','install/qr','install/poll','install/cancel','enable','disable','receive','mirror','decide'].every(path =>
      host.connectionFetchRoutesList().filter(r => r.path === '/api/juscite-workspace/channels/'+path).length === 1) &&
    ['governance/members','governance/members/grant','governance/members/revoke','governance/log',
     'approvals/flows','approvals/rules','approvals/rules/evaluate','approvals/instances','approvals/instances/create',
     'approvals/instances/decide','approvals/instances/logs','approvals/requests','approvals/requests/create',
     'public-approvals/link','public-approvals/view','public-approvals/decide'].every(path =>
       host.connectionFetchRoutesList().filter(r => r.path === '/api/juscite-docs/'+path).length === 1) &&
    ['documents/list', 'documents/read', 'documents/find', 'documents/locate', 'browser', 'computer-use/status'].every((path) =>
      host.connectionFetchRoutesList().some((r) => r.path === '/api/juscite-workspace/' + path)) && calcRoutes.length === 43 && ['catalog', 'calculate', 'rates', 'rates-refresh', 'history', 'history-clear', 'export', 'fees', 'fees/save', 'fees/state', 'fees/delete', 'fees/source-close', 'revenue', 'statistics', 'notification-sources',
      'finance/setup', 'dunning/original', 'dunning/stages', 'dunning/status', 'dunning/draft', 'dunning/events', 'dunning/review', 'invoices/pools', 'invoices/grant', 'invoices/templates', 'invoices/next', 'invoices/tax', 'invoices/state', 'invoices/original', 'invoices', 'invoices/export', 'bank/import/preview', 'invoices/preview', 'finance/import/cancel', 'bank/import/confirm', 'invoices/confirm', 'bank/txns', 'bank/writeoff/propose', 'bank/apply', 'bank/writeoff/confirm', 'fee-scales', 'fee-scales/save', 'tools-catalog'].every((path) => calcRoutes.some((r) => r.path === `/api/juscite-calc/${path}`)),
    `total=${host.connectionFetchRoutesList().length} calc=${calcRoutes.length}`);

}

// ------------------------------------------------------------- T 速查段 ----

console.log('[p113] T 速查段（formula_lookup）');
{
  const overview = await toolRun(CALC_MODULE, 'formula_lookup', {});
  const catTotal = (overview?.categories ?? []).reduce((sum, c) => sum + Number(c.count), 0);
  check('T1/无参总览', '无参调用=全簿出（20 条=六类别合计恰等：补偿赔偿5/加班工资1/利息2/期限时效7/诉讼费用2/收费与大写3）+类别总览',
    (overview?.entries ?? []).length === 20 && overview?.count === 20
    && (overview?.categories ?? []).length === 6 && catTotal === 20,
    JSON.stringify(overview?.categories));

  const severance = await toolRun(CALC_MODULE, 'formula_lookup', { id: 'labor.severance.n' });
  const entry = (severance?.entries ?? [])[0];
  check('T2/id精确查', 'id=labor.severance.n → 单条命中：标题/公式/锚（《劳动合同法》第 47 条+法源仓逐字核验性质）/q03_method 指针在位',
    severance?.count === 1 && entry?.title === '经济补偿 N（每满一年一个月工资）'
    && String(entry?.formula).includes('每满一年 1 个月')
    && JSON.stringify(entry?.anchors) === JSON.stringify([{ source: '《劳动合同法》（2012 修正，现行有效）第 47 条', nature: '法源仓逐字核验（2026-11-24）' }])
    && entry?.calc?.q03_method === 'labor.severance' && entry?.calc?.runner_target === 'labor.severance_n',
    JSON.stringify(entry));

  const missing = await toolErr(CALC_MODULE, 'formula_lookup', { id: 'no.such.formula' });
  check('T3/id不存在404', 'id 不存在 → 具名 404「公式条目不存在」', String(missing.__err).includes('公式条目不存在'), missing.__err);

  const period = await toolRun(CALC_MODULE, 'formula_lookup', { category: '期限时效' });
  const periodIds = (period?.entries ?? []).map((f) => f.id).sort();
  check('T4/类别过滤', 'category=期限时效 → 恰 7 条（date.interval/limitation.civil/start_rule/labor_arbitration/appeal/retrial/enforce 闭集）',
    period?.count === 7 && periodIds.length === 7
    && JSON.stringify(periodIds) === JSON.stringify(['date.interval', 'period.appeal', 'period.enforce', 'period.labor_arbitration', 'period.limitation.civil', 'period.retrial', 'period.start_rule']),
    JSON.stringify(periodIds));

  const overtime1 = await toolRun(CALC_MODULE, 'formula_lookup', { query: '加班' });
  const overtime2 = await toolRun(CALC_MODULE, 'formula_lookup', { query: '加班' });
  check('T5/关键词查询', 'query=加班 → 命中 labor.overtime（劳动法 44 条锚在位）；同查询两次逐字节一致',
    (overtime1?.entries ?? []).some((f) => f.id === 'labor.overtime')
    && (overtime1?.entries ?? []).every((f) => /加班|21\.75/.test(`${f.title}${f.formula}${f.keywords.join()}`))
    && JSON.stringify(overtime1) === JSON.stringify(overtime2),
    JSON.stringify((overtime1?.entries ?? []).map((f) => f.id)));

  const badCat = await toolErr(CALC_MODULE, 'formula_lookup', { category: '不存在的类别' });
  check('T6/未知类别400', '未知类别 → 具名 400（闭集提示）', String(badCat.__err).includes('未知类别'), badCat.__err);
}

// --------------------------------------------------------- X 对拍样例段 ----

console.log('[p113] X 对拍样例段（calc_crosscheck：补偿/利息/期限三类别）');
{
  const cases = [
    // 利息类（合成基准：rate_source 具名=数值不内置纪律）
    { id: 'int-001', target: 'interest.simple', input: { principal_yuan: '100000.00', annual_rate_percent: '3.85', days: 365, rate_source: '合成基准 3.85%（rate_source 具名纪律）' }, expected: { interest_yuan: '3850.00' } },
    { id: 'int-002', target: 'interest.simple', input: { principal_yuan: '100000.00', annual_rate_percent: '3.85', days: 365, rate_source: '合成基准' }, expected: { interest_yuan: '3851.00' } },
    { id: 'int-003', target: 'interest.simple', input: { principal_yuan: '100000.00', annual_rate_percent: '3.85', days: 365 }, expected: { interest_yuan: '3850.00' } },
    // 补偿类（合成日期/工资）
    { id: 'sev-001', target: 'labor.severance_n', input: { hire_date: '2020-01-15', end_date: '2025-07-14', monthly_wage_yuan: '8000.00' }, expected: { n_yuan: '44000.00' } },
    { id: 'sev-002', target: 'labor.severance_n', input: { hire_date: '2020-01-15', end_date: '2025-08-15', monthly_wage_yuan: '8000.00' }, expected: { n_yuan: '48000.00' } },
    { id: 'sev-003', target: 'labor.severance_n', input: { hire_date: '2023-06-01', end_date: '2023-06-01', monthly_wage_yuan: '5000.00' }, expected: { n_yuan: '0.00' } },
    { id: 'ot-001', target: 'labor.overtime_tier', input: { monthly_wage_yuan: '8700.00', hours: 10, tier: 'weekday' }, expected: { overtime_yuan: '750.00' } },
    { id: 'ot-002', target: 'labor.overtime_tier', input: { monthly_wage_yuan: '8700.00', hours: 10, tier: 'holiday' }, expected: { overtime_yuan: '1500.00' } },
    // 期限类（合成日期；送达日不计入口径=届满=送达日+天数）
    { id: 'prd-001', target: 'period.add_days', input: { start_date: '2026-11-20', days: 15 }, expected: { due_date: '2026-12-05' } },
    { id: 'prd-002', target: 'period.add_months', input: { start_date: '2024-01-31', months: 1 }, expected: { due_date: '2024-02-29' } },
    { id: 'prd-003', target: 'period.add_months', input: { start_date: '2025-08-31', months: 1 }, expected: { due_date: '2025-09-30' } },
    // 未知 target（具名 error 判决，不中断整批）
    { id: 'bad-001', target: 'no.such.target', input: {}, expected: {} },
  ];
  const run1 = await toolRun(CALC_MODULE, 'calc_crosscheck', { cases });
  const run2 = await toolRun(CALC_MODULE, 'calc_crosscheck', { cases });
  const byId = new Map((run1?.results ?? []).map((r) => [r.id, r]));
  const resultOf = (id) => byId.get(id) ?? {};

  check('X1/利息pass', 'int-001：10 万×3.85%×365 天=3850.00（rate_source 具名回带）→ pass',
    resultOf('int-001').pass === true && resultOf('int-001').computed?.interest_yuan === '3850.00'
    && String(resultOf('int-001').computed?.rate_source).includes('合成基准'),
    JSON.stringify(resultOf('int-001').computed));
  check('X2/期望错fail', 'int-002：期望 3851.00 ≠ 计算 3850.00 → pass=false + diff 具名',
    resultOf('int-002').pass === false && JSON.stringify(resultOf('int-002').diff ?? []).includes('3850.00'),
    JSON.stringify(resultOf('int-002').diff));
  check('X3/缺来源拒', 'int-003：缺 rate_source → 该例具名 error（利率数值不内置 fail-closed）且不中断整批',
    resultOf('int-003').pass === false && String(resultOf('int-003').error ?? '').includes('rate_source')
    && run1?.total === cases.length,
    String(resultOf('int-003').error));
  check('X4/补偿折算', 'sev-001（5 年 5 个月加半个月=44000.00）/sev-002（满六个月按一年=48000.00）/sev-003（零服务期=0.00）全 pass + 折算说明具名',
    resultOf('sev-001').pass === true && resultOf('sev-002').pass === true && resultOf('sev-003').pass === true
    && String(resultOf('sev-001').computed?.n_months_label).includes('5 个月')
    && String(resultOf('sev-002').computed?.n_months_label).includes('满六个月按一年'),
    JSON.stringify([resultOf('sev-001').computed?.n_months_label, resultOf('sev-002').computed?.n_months_label]));
  check('X5/加班三档', 'ot-001（工作日 150%→750.00）/ot-002（法定节假日 300%→1500.00）pass',
    resultOf('ot-001').pass === true && resultOf('ot-002').pass === true,
    JSON.stringify([resultOf('ot-001').computed, resultOf('ot-002').computed]));
  check('X6/期限日历', 'prd-001（送达日+15=2026-12-05）/prd-002（2024-01-31+1 月→2024-02-29 对应日无=月末闰年 clamp）/prd-003（2025-08-31+1→2025-09-30）pass',
    resultOf('prd-001').pass === true && resultOf('prd-002').pass === true && resultOf('prd-003').pass === true
    && resultOf('prd-002').computed?.clamped === true,
    JSON.stringify([resultOf('prd-001').computed?.due_date, resultOf('prd-002').computed, resultOf('prd-003').computed?.due_date]));
  check('X7/未知target', 'bad-001：未知 target → 具名 error（闭集五件提示）',
    resultOf('bad-001').pass === false && String(resultOf('bad-001').error ?? '').includes('未知 target'),
    String(resultOf('bad-001').error));
  check('X8/汇总恰等', '汇总恰等：total=12 / failed=3（int-002 期望错、int-003 缺来源、bad-001 未知 target）/passed=9',
    run1?.total === 12 && run1?.passed === 9 && run1?.failed === 3,
    `total=${run1?.total} passed=${run1?.passed} failed=${run1?.failed}`);
  check('X9/整批确定性', '同用例集两次运行逐字节一致（无时间戳/随机数）',
    JSON.stringify(run1) === JSON.stringify(run2) && run1?.mode === 'deterministic');
}

// ------------------------------------------------------------- C 换算段 ----

console.log('[p113] C 换算段（calc_convert）');
{
  const yearToDay = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: '3.85', from: 'year', to: 'day' });
  check('C1/年转日', '3.85%/年 → 日：真实比率分数 77/730000；12 位内不可精确表示 → percent_exact=null + percent_rounded=0.01054794…（百分比域）',
    yearToDay?.result?.fraction?.num === '77' && yearToDay?.result?.fraction?.den === '730000'
    && yearToDay?.result?.percent_exact === null
    && String(yearToDay?.result?.percent_rounded).startsWith('0.010547945205'),
    JSON.stringify(yearToDay?.result));

  const yearToMonth = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: '3.85', from: 'year', to: 'month' });
  check('C2/年转月', '3.85%/年 → 月：真实比率分数 77/24000 + 百分比域 12 位四舍五入 0.320833333333',
    yearToMonth?.result?.fraction?.num === '77' && yearToMonth?.result?.fraction?.den === '24000'
    && yearToMonth?.result?.percent_rounded === '0.320833333333',
    JSON.stringify(yearToMonth?.result));

  const identity = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: '5', from: 'year', to: 'year' });
  check('C3/恒等精确', 'year→year 5% → 恒等（分数 1/20，percent_exact="5"）',
    identity?.result?.fraction?.num === '1' && identity?.result?.fraction?.den === '20'
    && identity?.result?.percent_exact === '5',
    JSON.stringify(identity?.result));

  const toCents = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '12345.67', unit: 'cents' });
  const toWan = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '12345.67', unit: 'wan' });
  const toYi = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '12345.67', unit: 'yi' });
  check('C4/金额三单位', '12345.67 元 → 分=1234567 / 万=1.234567 / 亿=0.0001234567 全精确（BigInt 整型分域零浮点）',
    toCents?.result?.value_exact === '1234567' && toWan?.result?.value_exact === '1.234567' && toYi?.result?.value_exact === '0.0001234567',
    JSON.stringify([toCents?.result, toWan?.result, toYi?.result]));

  const badRate = await toolErr(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: 'abc', from: 'year', to: 'day' });
  const badUnit = await toolErr(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '1.00', unit: 'kg' });
  const badKind = await toolErr(CALC_MODULE, 'calc_convert', { kind: 'bogus' });
  check('C5/负向具名', '非法百分比/非法 unit/未知 kind 三连 → 具名 400（闭集提示）',
    String(badRate.__err).includes('value_percent格式非法') && String(badUnit.__err).includes('unit 须为') && String(badKind.__err).includes('未知 kind'),
    `${badRate.__err} / ${badUnit.__err} / ${badKind.__err}`);
}

// ------------------------------------------------------------- F 负向段 ----

console.log('[p113] F 负向段');
{
  const empty = await toolErr(CALC_MODULE, 'calc_crosscheck', { cases: [] });
  check('F1/空cases拒', '空 cases → 具名 400「非空数组」', String(empty.__err).includes('非空数组'), empty.__err);
  const overflow = await toolErr(CALC_MODULE, 'calc_crosscheck', {
    cases: Array.from({ length: 201 }, (_, i) => ({ id: `c${i}`, target: 'period.add_days', input: { start_date: '2026-01-01', days: 1 }, expected: { due_date: '2026-01-02' } })),
  });
  check('F2/超限拒', '201 例（>200 上限）→ 具名 400「最多 200 例」', String(overflow.__err).includes('最多 200 例'), overflow.__err);
}

// ------------------------------------------------------------- D2 退役段 ----

console.log('[p113] D2 退役段');
{
  const order = await host.disposeAllAsync();
  check('D2/工具摘除', '退役后 ToolDecl 摘除（calc toolsOf 空；staged 清理）',
    host.moduleHost().toolsOf(CALC_MODULE).length === 0,
    `order=${JSON.stringify(order)} toolsOf empty`);
}

process.exit(finish('probe-113-calc-toolface'));
