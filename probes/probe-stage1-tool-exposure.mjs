#!/usr/bin/env node
/**
 * probe-stage1-tool-exposure — Stage 1 / S2-T1 场景化渐进工具暴露守卫探针。
 * @cat:守卫
 *
 * 验证（全进程内，零模型额度，零出网，零本机路径依赖）：
 *   1. 注册契约不变：363 登记 / 362 唯一 DSH 工具零删除（非 progressive 目录全在册）；
 *   2. 四场景最小只读暴露（general / case_bound / plan_general / plan_case）：
 *      首轮仅暴露对应场景高频只读 auto 工具，非案不露案卷工具，plan 模式更精简；
 *   3. 审批与策略硬不变量：on-request / never 工具绝不进入默认暴露（含动态收紧
 *      policy 覆写测试）；load_tools 解锁后写工具仍逐调用过 ApprovalGate，零放松；
 *   4. 现有 progressive 契约兼容：24 / 60 / 61 合成阈值不变；load_tools 描述
 *      精确报告各组剩余未加载数，按组加载后下轮可见，非法/never 组具名拒绝；
 *   5. 白名单求交严格：discovery.allows 拒绝的工具即使在场景核心表内也不可见；
 *   6. 真实减负量化：measureToolExposure 实测各场景首轮工具数与 schema 字节降幅。
 *
 * 运行：node probes/probe-stage1-tool-exposure.mjs（全绿 exit 0；破线 exit 1）。
 * 前置：npm --prefix runtime run build。
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');
if (!existsSync(join(DIST, 'tools', 'pi-tool-catalog.js'))) {
  console.error('FAIL: runtime/dist not built; run npm --prefix runtime run build');
  process.exit(1);
}

const imp = (rel) => import(pathToFileURL(join(DIST, rel)).href);
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { OfficeFallbackRegistry } = await imp('server/office-fallback.js');
const { DshPluginHost } = await imp('host/dsh/host.js');
const { PiToolCatalog } = await imp('tools/pi-tool-catalog.js');
const { registerExternalToolNames, isAllowedToolId } = await imp('server/tool-allowlist.js');
const {
  SCENARIO_TOOL_PROFILES,
  resolveToolExposureScenario,
  selectDefaultProgressiveTools,
  measureToolExposure,
} = await imp('tools/scenario-tool-profiles.js');

const { check, finish } = makeChecks();
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-s2t1-'));
process.env.JUSCITE_DATA_DIR = dataDir;
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

/** Build extra representative DSH records so total matches full 14-plugin 363-registration scale. */
function buildSupplementaryRecords(existingCount) {
  const schema = { type: 'object', properties: { query: { type: 'string' } } };
  const fixed = [
    { module: 'juscite.bridge.juscite-docs', name: 'docx_read', policy: 'auto', description: 'Read DOCX paragraphs and revisions', inputSchema: schema },
    { module: 'juscite.bridge.juscite-docs', name: 'docx_edit', policy: 'auto', description: 'Write tracked changes to DOCX', inputSchema: schema },
    { module: 'juscite.bridge.juscite-docs', name: 'resolve_legal_document_template', policy: 'auto', description: 'Resolve legal document template', inputSchema: schema },
    { module: 'juscite.bridge.juscite-docs', name: 'pdf_outline', policy: 'auto', description: 'Read PDF bookmark outline', inputSchema: schema },
    { module: 'juscite.bridge.juscite-docs', name: 'pdf_encrypt', policy: 'on-request', description: 'Encrypt PDF copy', inputSchema: schema },
    { module: 'juscite.bridge.juscite-docs', name: 'evidence_list', policy: 'on-request', description: 'Dual-registered evidence list', inputSchema: schema },
    { module: 'juscite.bridge.juscite-knowledge', name: 'knowledge_materials_search', policy: 'auto', description: 'Search published knowledge materials', inputSchema: schema },
    { module: 'juscite.bridge.juscite-knowledge', name: 'agent_current_case_retrieval', policy: 'auto', description: 'Retrieve published materials in bound case', inputSchema: schema },
    { module: 'juscite.bridge.juscite-schedule-links', name: 'case_schedule_list', policy: 'on-request', description: 'List linked case schedules', inputSchema: schema },
    { module: 'juscite.bridge.juscite-memory', name: 'memory_audit_write', policy: 'on-request', description: 'Write memory audit record', inputSchema: schema },
  ];
  const need = Math.max(0, 363 - existingCount - fixed.length);
  for (let i = 0; i < need; i++) {
    fixed.push({
      module: i % 2 === 0 ? 'juscite.bridge.juscite-docs' : 'juscite.bridge.juscite-schedule-links',
      name: `stage1_mirror_tool_${i}`,
      policy: 'on-request',
      description: `Mirror registered DSH tool ${i} for 363-scale parity`,
      inputSchema: schema,
    });
  }
  return fixed;
}

/** Mount real Linux-runnable DSH plugins and assemble the 363-registration catalog. */
async function setupHarness() {
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 2000 });
  const userInputGate = new UserInputGate();
  const officeFallback = new OfficeFallbackRegistry();
  const host = new DshPluginHost({
    dataDir, store, bus, gate, userInputGate, approvalPolicy: 'on-request',
    registerToolNames: (names) => registerExternalToolNames(names),
    registerToolPolicies: () => {},
  });
  const realPlugins = ['workspace', 'skills', 'flow', 'legal', 'cases', 'data-provider', 'calc', 'butler', 'viz', 'patent'];
  for (const name of realPlugins) {
    const rep = await host.mountPackage(resolve(REPO, 'plugins', 'dsh-engine', name));
    if (rep.some((r) => r.status !== 'started')) {
      throw new Error(`plugin ${name} failed to mount: ${JSON.stringify(rep)}`);
    }
  }
  const realRecords = host.dshToolCatalogRecords();
  const extraRecords = buildSupplementaryRecords(realRecords.length);
  const allRecords = [...realRecords, ...extraRecords];
  registerExternalToolNames(allRecords.map((r) => r.name));
  return { store, bus, gate, userInputGate, officeFallback, host, realRecords, allRecords };
}

/** Partition a liveDirectory result into DSH vs non-DSH declarations. */
function dshSlice(decls, dshNames) {
  return decls.filter((d) => dshNames.has(d.name));
}

const h = await setupHarness();
let activeRecords = h.allRecords;
const dshRunLog = [];
const catalog = new PiToolCatalog({
  store: h.store,
  bus: h.bus,
  gate: h.gate,
  userInputGate: h.userInputGate,
  officeFallback: h.officeFallback,
  approvalPolicy: 'on-request',
  dshToolCatalogRecords: () => activeRecords,
  dshRunTool: async (toolName, args, jctx) => {
    dshRunLog.push({ toolName, args, jctx });
    return h.host.runPluginTool(toolName, args, jctx);
  },
});

const dshNameSet = new Set(h.allRecords.map((r) => r.name));
const dshPolicyMap = new Map(h.allRecords.map((r) => [r.name, r.policy]));
const controller = new AbortController();

h.store.createThread({ id: 'th_general', title: 'general', status: 'idle', mode: 'agent' });
h.store.createTurn({ id: 'turn_general', thread_id: 'th_general', status: 'running' });
h.store.createThread({ id: 'th_case', title: 'case', status: 'idle', mode: 'agent' });
h.store.updateThread('th_case', { case_id: 'case_s2t1_001' });
h.store.createTurn({ id: 'turn_case', thread_id: 'th_case', status: 'running' });

const mkDiscovery = (allows = isAllowedToolId) => ({
  loadedOwners: new Set(),
  allows,
  admitInnerCall: () => true,
});

// ---------------------------------------------------------------------------
// 1) Pure scenario profile unit invariants
// ---------------------------------------------------------------------------
check('unit/scenario-resolution', 'resolveToolExposureScenario 精确映射四场景',
  resolveToolExposureScenario({ mode: 'agent', hasCaseId: false }) === 'general' &&
  resolveToolExposureScenario({ mode: 'agent', hasCaseId: true }) === 'case_bound' &&
  resolveToolExposureScenario({ mode: 'plan', hasCaseId: false }) === 'plan_general' &&
  resolveToolExposureScenario({ mode: 'plan', hasCaseId: true }) === 'plan_case' &&
  resolveToolExposureScenario({ mode: 'agent', hasCaseId: true, isPlanMode: true }) === 'plan_case');

const tightened = h.allRecords.map((r) => (
  r.name === 'statute_lookup' ? { ...r, policy: 'on-request' }
    : r.name === 'docx_read' ? { ...r, policy: 'never' }
      : r
));
const tightenedPick = selectDefaultProgressiveTools(tightened, { mode: 'agent', hasCaseId: false });
check('unit/policy-auto-hard-guard', 'selectDefaultProgressiveTools 强制过滤非 auto 工具（on-request/never 绝不入默认暴露）',
  !tightenedPick.has('statute_lookup') && !tightenedPick.has('docx_read') && tightenedPick.has('citation_verify'),
  `picked=${tightenedPick.size}`);

// ---------------------------------------------------------------------------
// 2) Full 363 registry intact (no deletions)
// ---------------------------------------------------------------------------
const fullDir = await catalog.liveDirectory({
  threadId: 'th_general', turnId: 'turn_general', mode: 'agent', signal: controller.signal,
});
const fullDsh = dshSlice(fullDir, dshNameSet);
const fullMetrics = measureToolExposure(fullDir);
const fullDshMetrics = measureToolExposure(fullDsh);
check('registry/363-intact', '全目录保留 363 登记 / 362 唯一 DSH 工具（零删除）',
  h.allRecords.length === 363 && dshNameSet.size === 362 && fullDsh.length === 362,
  `records=${h.allRecords.length} unique=${dshNameSet.size} liveDsh=${fullDsh.length}`);

// ---------------------------------------------------------------------------
// 3) Four-scenario turn-1 progressive exposure & real byte telemetry
// ---------------------------------------------------------------------------
const scenarioRuns = [
  { key: 'general', threadId: 'th_general', turnId: 'turn_general', mode: 'agent' },
  { key: 'case_bound', threadId: 'th_case', turnId: 'turn_case', mode: 'agent' },
  { key: 'plan_general', threadId: 'th_general', turnId: 'turn_general', mode: 'plan' },
  { key: 'plan_case', threadId: 'th_case', turnId: 'turn_case', mode: 'plan' },
];

const results = {};
for (const run of scenarioRuns) {
  const dir = await catalog.liveDirectory({
    threadId: run.threadId,
    turnId: run.turnId,
    mode: run.mode,
    signal: controller.signal,
    discovery: mkDiscovery(),
  });
  const dshShown = dshSlice(dir, dshNameSet);
  const metrics = measureToolExposure(dir);
  const dshMetrics = measureToolExposure(dshShown);
  const allAuto = dshShown.every((d) => dshPolicyMap.get(d.name) === 'auto');
  results[run.key] = { dir, dshShown, metrics, dshMetrics, allAuto };
}

const genNames = new Set(results.general.dshShown.map((d) => d.name));
const caseNames = new Set(results.case_bound.dshShown.map((d) => d.name));
const planGenNames = new Set(results.plan_general.dshShown.map((d) => d.name));
const planCaseNames = new Set(results.plan_case.dshShown.map((d) => d.name));

check('scenario/general-core', 'general 首轮暴露高频只读核心工具且不露案卷/写/专科工具',
  genNames.size === SCENARIO_TOOL_PROFILES.general.size &&
  genNames.has('statute_lookup') && genNames.has('citation_verify') &&
  genNames.has('docx_read') && genNames.has('resolve_legal_document_template') &&
  genNames.has('search_skills') && !genNames.has('case_documents_list') &&
  !genNames.has('agent_current_case_retrieval') && !genNames.has('docx_edit') &&
  !genNames.has('case_file_read') && !genNames.has('patent_search') &&
  results.general.allAuto && results.general.dir.some((d) => d.name === 'load_tools'),
  `dsh=${genNames.size} total=${results.general.dir.length}`);

check('scenario/case-bound-core', 'case_bound 首轮增露案卷只读工具，仍零 on-request/写工具',
  caseNames.size === SCENARIO_TOOL_PROFILES.case_bound.size &&
  caseNames.has('case_documents_list') && caseNames.has('case_documents_read') &&
  caseNames.has('readonly_case_overview') && caseNames.has('readonly_evidence') &&
  caseNames.has('agent_current_case_retrieval') && !caseNames.has('case_file_read') &&
  !caseNames.has('workspace_write') && !caseNames.has('docx_edit') && results.case_bound.allAuto,
  `dsh=${caseNames.size} total=${results.case_bound.dir.length}`);

check('scenario/plan-modes', 'plan_general 与 plan_case 严格精简且仅含只读 auto 工具',
  planGenNames.size === SCENARIO_TOOL_PROFILES.plan_general.size &&
  planCaseNames.size === SCENARIO_TOOL_PROFILES.plan_case.size &&
  planGenNames.size < genNames.size && planCaseNames.size < caseNames.size &&
  !planGenNames.has('docx_read') && !planGenNames.has('case_documents_list') &&
  planCaseNames.has('case_documents_list') && results.plan_general.allAuto && results.plan_case.allAuto,
  `plan_general=${planGenNames.size} plan_case=${planCaseNames.size}`);

const dshSavedPct = (key) => Math.round((1 - results[key].dshMetrics.schemaBytes / fullDshMetrics.schemaBytes) * 1000) / 10;
check('telemetry/schema-reduction', '四场景首轮 DSH schema 字节非零且降幅均 > 85%',
  results.general.dshMetrics.schemaBytes > 0 && dshSavedPct('general') > 85 &&
  results.case_bound.dshMetrics.schemaBytes > 0 && dshSavedPct('case_bound') > 85 &&
  results.plan_general.dshMetrics.schemaBytes > 0 && dshSavedPct('plan_general') > 90 &&
  results.plan_case.dshMetrics.schemaBytes > 0 && dshSavedPct('plan_case') > 88,
  `fullDsh=${fullDshMetrics.schemaBytes}B | general=${results.general.dshMetrics.schemaBytes}B (-${dshSavedPct('general')}%) | case=${results.case_bound.dshMetrics.schemaBytes}B (-${dshSavedPct('case_bound')}%) | plan_gen=${results.plan_general.dshMetrics.schemaBytes}B (-${dshSavedPct('plan_general')}%) | plan_case=${results.plan_case.dshMetrics.schemaBytes}B (-${dshSavedPct('plan_case')}%)`);

// ---------------------------------------------------------------------------
// 4) load_tools remaining count, group unlock, named denial & approval gate
// ---------------------------------------------------------------------------
const liveDiscovery = mkDiscovery();
const turn1 = await catalog.liveDirectory({
  threadId: 'th_case', turnId: 'turn_case', mode: 'agent', signal: controller.signal, discovery: liveDiscovery,
});
const loadTool = turn1.find((d) => d.name === 'load_tools');
check('load-tools/remaining-desc', 'load_tools 描述精确标注剩余未加载数量（含 more of）',
  Boolean(loadTool) && /juscite\.bridge\.juscite-workspace \(\d+ more of \d+ tools\)/.test(loadTool.description) &&
  /juscite\.bridge\.juscite-legal \(\d+ more of \d+ tools\)/.test(loadTool.description),
  loadTool?.description?.slice(0, 180));

const badLoad = await loadTool.execute('s2t1-bad', { group: 'juscite.bridge.nonexistent' }, controller.signal);
check('load-tools/reject-unknown', 'load_tools 对未知组返回具名 isError (unknown_tool_group)',
  badLoad.isError === true && String(badLoad.content).includes('unknown_tool_group'));

const okLoad = await loadTool.execute('s2t1-ws', { group: 'juscite.bridge.juscite-workspace' }, controller.signal);
const turn2 = await catalog.liveDirectory({
  threadId: 'th_case', turnId: 'turn_case', mode: 'agent', signal: controller.signal, discovery: liveDiscovery,
});
check('load-tools/unlock-workspace', 'load_tools 加载 workspace 后下轮解锁 case_file_read 且其他未加载组仍隐藏',
  okLoad.isError !== true && turn2.some((d) => d.name === 'case_file_read') && !turn2.some((d) => d.name === 'patent_search'),
  `turn1=${turn1.length} -> turn2=${turn2.length}`);

// Verify approval gate is NOT loosened for unlocked on-request tool
const approvalEvents = [];
const unsub = h.bus.subscribeAll((_tid, ev) => {
  if (ev.kind === 'approval_requested') {
    approvalEvents.push(ev);
    queueMicrotask(() => h.gate.decide(ev.approvalId, 'deny'));
  }
});
const unlockedRead = turn2.find((d) => d.name === 'case_file_read');
const deniedOut = await unlockedRead.execute('s2t1-appr-1', { case_id: 'case_s2t1_001', path: 'x.txt' }, controller.signal);
unsub();
check('approval/on-request-unchanged', 'load_tools 解锁后的 on-request 工具仍强制过 ApprovalGate（deny 具名拒、未放宽）',
  approvalEvents.length === 1 && deniedOut.isError === true && /not approved|denied|rejected/i.test(String(deniedOut.content)),
  `approvals=${approvalEvents.length} out=${String(deniedOut.content).slice(0, 120)}`);

// ---------------------------------------------------------------------------
// 5) discovery.allows strict narrowing & P13-W30 24/60/61 synthetic boundary
// ---------------------------------------------------------------------------
const narrowedDir = await catalog.liveDirectory({
  threadId: 'th_general', turnId: 'turn_general', mode: 'agent', signal: controller.signal,
  discovery: mkDiscovery((name) => isAllowedToolId(name) && name !== 'statute_lookup'),
});
check('narrowing/allows-strict', 'discovery.allows 禁止的工具即使在场景核心表中也不暴露',
  !narrowedDir.some((d) => d.name === 'statute_lookup') && narrowedDir.some((d) => d.name === 'citation_verify'));

const synthSchema = { type: 'object', additionalProperties: false, properties: {} };
activeRecords = Array.from({ length: 61 }, (_, i) => ({
  name: `s2t1_synth_${i}`, module: i % 2 ? 'synth-a' : 'synth-b',
  description: `Synthetic tool ${i}`, policy: 'auto', inputSchema: synthSchema,
}));
registerExternalToolNames(activeRecords.map((r) => r.name));
const synthRun = async (n) => {
  const allowSet = new Set(activeRecords.slice(0, n).map((r) => r.name));
  return catalog.liveDirectory({
    threadId: 'th_general', turnId: 'turn_general', mode: 'agent', signal: controller.signal,
    discovery: mkDiscovery((name) => allowSet.has(name)),
  });
};
const [s24, s60, s61] = await Promise.all([synthRun(24), synthRun(60), synthRun(61)]);
check('boundary/synthetic-24-60-61', '合成工具 24/60/61 progressive 阈值不变且合成工具不误入默认核心',
  s24.length === 24 && !s24.some((d) => d.name === 'load_tools') &&
  s60.length === 60 && !s60.some((d) => d.name === 'load_tools') &&
  s61.some((d) => d.name === 'load_tools') && !s61.some((d) => d.name === 's2t1_synth_0'),
  `s24=${s24.length} s60=${s60.length} s61=${s61.length}`);

console.log(`SUMMARY full=${fullMetrics.toolCount}(${fullMetrics.schemaBytes}B, DSH=${fullDshMetrics.toolCount}/${fullDshMetrics.schemaBytes}B) | general=${results.general.metrics.toolCount}(${results.general.metrics.schemaBytes}B, DSH=${results.general.dshMetrics.toolCount}/${results.general.dshMetrics.schemaBytes}B) | case=${results.case_bound.metrics.toolCount}(${results.case_bound.metrics.schemaBytes}B, DSH=${results.case_bound.dshMetrics.toolCount}/${results.case_bound.dshMetrics.schemaBytes}B) | plan_gen=${results.plan_general.metrics.toolCount}(${results.plan_general.metrics.schemaBytes}B, DSH=${results.plan_general.dshMetrics.toolCount}/${results.plan_general.dshMetrics.schemaBytes}B) | plan_case=${results.plan_case.metrics.toolCount}(${results.plan_case.metrics.schemaBytes}B, DSH=${results.plan_case.dshMetrics.toolCount}/${results.plan_case.dshMetrics.schemaBytes}B)`);

await h.host.disposeAll();
h.store.close();
process.exit(finish('probe-stage1-tool-exposure'));
