#!/usr/bin/env node
/**
 * probe-b2-dsh-plugin-host — 批2-01（issue #1）DSH 神似化四件的具名验收探针。
 *
 * 验收画像（issue #1 DoD）：「DSH 官方生态随便挑一个工具类真插件，扔进本仓
 * 能挂载能跑——按钮出现/模型可调/事件可订阅/审批走 I-3」。本探针的验收载荷
 * = **官方真插件** @deepseek-ai/dsh-tool-ask-user（probes/fixtures/dsh-ask-user/
 * index.js 逐字节原样拷贝，PROVENANCE.md 见来源与 SHA-256）。
 *
 * 断言分相：
 *   D1 架-2 事件面目录：32 kind 逐一目录登记（@emit/emit 派发模式 + 唯一性 +
 *      与 contract/types.ts EventKind 参照清单一致）；目录外订阅具名失败
 *      （插件可订阅不可私造，I-2 收紧不放宽）。
 *   D2 架-1 manifest/patch：真实生态 bundle patch 文本（dsh-cost-meter 装机
 *      副本逐字节摘录）解析出 insert 行；`!!js`/非 bundle 具名失败（fail-closed）。
 *   D3 架-1 真插件挂载：ask-user 经 staging+junction shim 挂进 ModuleHost
 *      （juscite.bridge.tool-ask-user started；工具 ask_user_question 翻译落
 *      ToolDecl：inputSchema 作者 DSL→JSON Schema、policy 缺省 on-request、
 *      output 丢弃具名注记）；工具名/策略出线到动态工具名侧 spy。
 *   D4 模型可调腿（探针级）：run(questions) → A7 追问挂起（user_input_requested
 *      事件）→ /v1/user-inputs 同面裁决（gate.resolve）→ 工具返回
 *      {answers:[{id,selected}]}（answerResult 形状逐字段一致）。
 *   D5 架-3 审批走 I-3：waterfall tools/pre-execute 'ask' → 挂上**同一**
 *      ApprovalGate（gate.get 非空 = 同一 parking，无第二套 pending 表）→
 *      allow 放行执行 / deny 具名拒绝不执行。
 *   D6 架-3 TTL fail-closed：短 TTL gate → 不裁决 → expired → 拒绝（DSH 闭集
 *      unavailable 同 refuse 语义）。
 *   D7 架-2 事件可订阅：插件 ctx.on('turn_started') 在 bus emit 时触发；
 *      ctx.on('agent/loop')（DSH 域事件，目录外）→ 挂载失败 bridge_unsupported_event；
 *      退役后 tap 摘除不再触发。
 *   D8 四键之 commands + 表外键负向：ctx.commands.register 登记（调用面=具名
 *      残项）；inject ['llm'] → 挂载失败 bridge_unsupported_service。
 *   D9 架-4 manifest 装配：timed config 挂载（Config.parse 走 shim 图）；
 *      plugins.json 缺失=空清单；合法清单 mountFromManifest=started；
 *      坏清单=具名失败。
 *   D11 批7-03 G1 webServer 柜台键：inject ['webServer'] 挂载 + exact/prefix
 *      注册 + exact 优先/最长 prefix 匹配 + resource 非 GET/HEAD 405 面 +
 *      重复 (kind,path) 具名拒 + 未 inject 访问具名拒。
 *   D12 批7-03 G2 connection 柜台键：fetch.register exact 路由（/api 下段合法）
 *      + requestRejection Host 栅栏（loopback 放行/rebinding 名 403）+
 *      表外路径/闭集外方法具名拒。
 *   D13 批7-03 G3 engines.dsh 兼容 preflight（批5-01 覆盖确认）：满足范围
 *      started / unmet 范围 bridge_bad_manifest 具名拒。
 *   D14 批7-03 G5 storageDomain 柜台键：open/put/get/update/entries + 落盘
 *      （<dataDir>/dsh-plugins/storages/<name>.json）+ changed 回调 +
 *      already-open/invalid-record/missing-key/facet-unsupported/closed 闭集。
 *   D15 批7-03 G6 tools.guard 单调拒绝终审：登记可观测 + 放行/拒绝（审批策略
 *      auto 下 guard 仍拒=审批后单调）。
 *   D16 批7-03 G7 exec.parent/rootCallId：根调用 rootCallId=callId、parent
 *      undefined（主仓无 PTC 嵌套）；无 callId 时 root 具名缺省。
 *   D17 批7-03 G8 workingDirectory 柜台键：set/get/ensure 真目录 + 不存在目录
 *      具名拒 + callScope 外访问具名拒。
 *   D18 批7-03 每键审计日志点 + 直连路径零存量：审计条目（谁/哪个键/何时/
 *      结果）全键覆盖 + 错误结果留痕 + ctx.store 直连具名拒。
 *
 * 口径：进程内（真实 dist Store/EventBus/ApprovalGate/UserInputGate/ModuleHost，
 * 零配额、零端口）；断言绑定退出码（rig.mjs makeChecks）。
 * 运行：node probes/probe-b2-dsh-plugin-host.mjs（全绿 exit 0；破线 exit 1）。
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks, sleep } from './rig.mjs';

// dist → store/db.js 传递加载 better-sqlite3：ABI 不兼容即重 exec（必须最顶）
ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');
const FIXTURE = join(REPO, 'probes', 'fixtures', 'dsh-ask-user');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost, loadPluginsManifest, defaultPluginsManifestPath } = await imp('host/dsh/host.js');
const { parsePatchRows } = await imp('host/dsh/wire/patch-dialect.js');
const { eventDirectorySnapshot, assertDirectoryKind, EVENT_DIRECTORY } = await imp('host/event-directory.js');

const cleanups = [];
const mkDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-dsh-probe-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const mkRig = ({ approvalPolicy = 'on-request', gateTimeoutMs = 120_000 } = {}) => {
  const dataDir = mkDataDir();
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: gateTimeoutMs });
  const userInputGate = new UserInputGate();
  const emittedToolNames = [];
  const emittedToolPolicies = [];
  const host = new DshPluginHost({
    dataDir,
    store,
    bus,
    gate,
    userInputGate,
    approvalPolicy,
    registerToolNames: (names) => emittedToolNames.push(...names),
    registerToolPolicies: (policies) => { for (const [k, v] of policies) emittedToolPolicies.push([k, v]); },
  });
  return { dataDir, store, bus, gate, userInputGate, host, emittedToolNames, emittedToolPolicies };
};
const mkThreadWithRunningTurn = (store, id) => {
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
};
/** 合成 DSH 插件包（四件套形状；本体为探针自写合成材料）。 */
const mkPluginDir = (root, name, code, patchId) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${patchId}\n      name: '${name}'\n`);
  writeFileSync(join(dir, 'index.js'), code);
  return dir;
};
/** 带额外 package.json 字段的变体（G3 engines.dsh preflight 用）。 */
const mkPluginDirWith = (root, name, code, patchId, extraPkg) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } }, ...extraPkg }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${patchId}\n      name: '${name}'\n`);
  writeFileSync(join(dir, 'index.js'), code);
  return dir;
};

try {
  // =========================================================================
  // D1 架-2 事件面目录
  // =========================================================================
  {
    const snap = eventDirectorySnapshot();
    const EXPECTED_32 = [
      'turn_started', 'turn_completed', 'turn_failed', 'turn_aborted', 'turn_steered',
      'item_created', 'item_updated', 'item_completed', 'assistant_text_delta',
      'assistant_reasoning_delta', 'tool_call_started', 'tool_call_finished',
      'approval_requested', 'approval_resolved', 'usage', 'error', 'heartbeat',
      'thread_created', 'thread_updated', 'user_input_requested', 'user_input_resolved',
      'tool_call_ready', 'compaction_started', 'compaction_completed', 'goal_updated',
      'goal_cleared', 'todos_updated', 'todos_cleared', 'tool_catalog_changed',
      'tool_storm_suppressed', 'tool_result_upload_wait', 'pipeline_stage',
    ];
    check('D1/条数', '目录恰好登记 32 kind（contract/types.ts EventKind 联合逐一）',
      snap.length === 32, `actual=${snap.length}`);
    check('D1/一致', '目录 kind 集合 == EventKind 参照清单（零新增零遗漏，I-2）',
      JSON.stringify(snap.map((e) => e.kind)) === JSON.stringify(EXPECTED_32),
      snap.length === 32 ? 'kinds 逐位一致' : `drift=${snap.map((e) => e.kind).join(',')}`);
    check('D1/模式', '每条目录项 @mode=@emit、dispatch=emit（bus 单一派发模式如实登记）',
      EVENT_DIRECTORY.every((e) => e.mode === '@emit' && e.dispatch === 'emit'), 'all @emit/emit');
    const dup = snap.filter((e, i) => snap.findIndex((x) => x.kind === e.kind) !== i);
    check('D1/唯一', '目录内 kind 无重复', dup.length === 0, dup.map((d) => d.kind).join(','));
    let namedThrow = null;
    try {
      assertDirectoryKind('agent/loop', 'subscribe');
    } catch (err) {
      namedThrow = String(err?.message ?? err);
    }
    check('D1/不可私造', '目录外事件订阅具名失败 bridge_unsupported_event（fail-closed，不开口子）',
      namedThrow !== null && namedThrow.includes('bridge_unsupported_event') && namedThrow.includes('agent/loop'),
      namedThrow ?? '未抛错（放宽=违规）');
  }

  // =========================================================================
  // D2 架-1 manifest / patch 方言
  // =========================================================================
  {
    // 真实生态 bundle patch（dsh-cost-meter 1.6.12 装机副本 cordis.patch.yml 逐字节摘录）
    const realCostMeterPatch = [
      '# dsh-cost-meter bundle patch: one host row over the web profile.',
      '# The row name resolves from the profile\'s own node_modules where',
      '# `dsh plugin --profile web add <path>` installed this package.',
      '- insert:',
      '    - id: cost-meter',
      '      name: dsh-cost-meter',
      '',
    ].join('\n');
    const rows = parsePatchRows(realCostMeterPatch, 'cost-meter.patch.yml');
    check('D2/真实patch', '真实生态 patch（cost-meter 装机副本）解析出 1 条 insert 行 {id, name}',
      rows.length === 1 && rows[0].id === 'cost-meter' && rows[0].name === 'dsh-cost-meter',
      JSON.stringify(rows));
    const inlineRows = parsePatchRows('- insert: [{id: juscite-tool-ask-user, name: "@deepseek-ai/dsh-tool-ask-user"}]\n', 'inline.yml');
    check('D2/行内流', '行内流 insert（[{id, name}]）同解析',
      inlineRows.length === 1 && inlineRows[0].id === 'juscite-tool-ask-user' && inlineRows[0].name === '@deepseek-ai/dsh-tool-ask-user',
      JSON.stringify(inlineRows));
    let jsThrow = null;
    try {
      parsePatchRows('- id: storage-json\n  name: dsh-storage-json\n  config:\n    root: !!js dshHomePath(\'storages\')\n', 'js.yml');
    } catch (err) {
      jsThrow = String(err?.message ?? err);
    }
    check('D2/拒绝js', '`!!js` 表达式（Loader 运行时求值面）具名拒绝 bridge_unsupported_patch（不猜语义）',
      jsThrow !== null && jsThrow.includes('bridge_unsupported_patch') && jsThrow.includes('!!js'),
      jsThrow ?? '未抛错');
    let injThrow = null;
    try {
      parsePatchRows('- insert:\n    - id: x\n      name: y\n      isolate: true\n', 'iso.yml');
    } catch (err) {
      injThrow = String(err?.message ?? err);
    }
    check('D2/拒绝表外键', '行键 isolate/inject/intercept（方言子集外）具名拒绝',
      injThrow !== null && injThrow.includes('bridge_unsupported_patch') && injThrow.includes('isolate'),
      injThrow ?? '未抛错');
  }

  // =========================================================================
  // D3+D4 架-1 真插件挂载 + 模型可调腿（验收载荷 = 官方 ask-user）
  // =========================================================================
  {
    const rig = mkRig({ approvalPolicy: 'auto' }); // legacy ask 走 A7 追问（非审批）
    const reports = await rig.host.mountPackage(FIXTURE);
    const rep = reports[0];
    check('D3/挂载', '官方真插件（ask-user）扔进仓即挂载：juscite.bridge.tool-ask-user started',
      rep?.status === 'started' && rep.module === 'juscite.bridge.tool-ask-user',
      JSON.stringify({ status: rep?.status, module: rep?.module, reason: rep?.reason }));
    const tools = rig.host.moduleHost().toolsOf('juscite.bridge.tool-ask-user');
    check('D3/工具面', 'defineTool 翻译落 ModuleHost ToolDecl：恰 1 条 EXACT 名 ask_user_question',
      tools.length === 1 && tools[0].name === 'ask_user_question' && tools[0].policy === 'on-request' && tools[0].executor === 'runtime',
      JSON.stringify(tools.map((t) => ({ name: t.name, policy: t.policy, executor: t.executor }))));
    const schema = tools[0]?.inputSchema ?? {};
    const q = schema.properties?.questions ?? {};
    check('D3/schema', '作者 DSL→JSON Schema：questions 数组（required 内联上提）+ items 对象（additionalProperties 显式透传、required 子集上提）',
      q.type === 'array' && Array.isArray(schema.required) && schema.required.includes('questions')
        && q.items?.type === 'object' && q.items.additionalProperties === true
        && q.items.properties?.id?.type === 'string' && q.items.properties?.question?.type === 'string'
        && Array.isArray(q.items.required) && q.items.required.includes('id'),
      JSON.stringify(schema).slice(0, 220));
    check('D3/出线', '工具名/策略出线动态工具名侧（registerToolNames/Policies spy；on-request 缺省）',
      rig.emittedToolNames.includes('ask_user_question')
        && rig.emittedToolPolicies.some(([n, p]) => n === 'ask_user_question' && p === 'on-request'),
      `names=${JSON.stringify(rig.emittedToolNames)} policies=${JSON.stringify(rig.emittedToolPolicies)}`);
    check('D3/注记', '有损项具名注记（output 丢弃非静默）',
      (rep.notes ?? []).some((n) => n.includes('ask_user_question') && n.includes('output')),
      JSON.stringify(rep.notes));
    check('D3/状态', 'ModuleHost 状态面：模块 started（契约 §2.2 可观测性）',
      rig.host.moduleHost().statusesList().some((s) => s.id === 'juscite.bridge.tool-ask-user' && s.status === 'started'),
      JSON.stringify(rig.host.moduleHost().statusesList()));

    // D4 模型可调腿：questions 进 → A7 挂起 → 裁决 → answerResult 形状出
    mkThreadWithRunningTurn(rig.store, 'thread_ask');
    const events = [];
    const offEv = rig.bus.subscribe('thread_ask', (ev) => events.push(ev));
    const toolRun = tools[0].run;
    const runPromise = toolRun(
      { questions: [{ id: 'q1', question: '要不要继续?', options: [{ label: '是', description: '确认' }, { label: '否', description: '停止' }] }] },
      { threadId: 'thread_ask', turnId: 'turn_thread_ask', mode: 'agent', callId: 'call_probe_1' },
    );
    let requested = null;
    for (let i = 0; i < 100 && !requested; i++) {
      requested = events.find((e) => e.kind === 'user_input_requested');
      if (!requested) await sleep(30);
    }
    check('D4/挂起', '工具执行 → A7 追问挂起（user_input_requested 事件带 inputId/questions；壳按钮=既有 A7 卡面）',
      requested !== null && typeof requested.inputId === 'string' && Array.isArray(requested.questions),
      requested ? `inputId=${requested.inputId}` : '3000ms 内未见 user_input_requested');
    if (requested) {
      rig.userInputGate.resolve(requested.inputId, { status: 'submitted', answers: [{ id: 'q1', label: '', value: '是' }] });
    }
    let runResult = null;
    let runError = null;
    try {
      runResult = await runPromise;
    } catch (err) {
      runError = String(err?.message ?? err);
    }
    check('D4/裁决链', '裁决回填 → 工具返回 {answers:[{id,selected}]}（answerResult 形状逐字段一致；selected=[value] 映射具名残项）',
      runError === null && runResult?.answers?.length === 1 && runResult.answers[0].id === 'q1' && Array.isArray(runResult.answers[0].selected) && runResult.answers[0].selected[0] === '是',
      JSON.stringify({ result: runResult, error: runError }));
    check('D4/零旁路', '挂起经 A7 真 gate（entries 可见），非 shim 私设第二套 pending',
      requested !== null && rig.userInputGate.get(requested.inputId)?.status === 'submitted',
      requested ? `entry=${rig.userInputGate.get(requested.inputId)?.status}` : '无挂起');
    offEv();
    rig.host.disposeAll();
  }

  // =========================================================================
  // D5+D6 架-3 审批兼容面（waterfall → I-3 parking / TTL fail-closed）
  // =========================================================================
  {
    const guardedCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'demo-guarded';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      "  ctx.on('tools/pre-execute', async (exec, next) => {",
      "    if (exec.name === 'demo_guarded') return { kind: 'ask', reason: 'guarded demo' };",
      '    return next();',
      '  });',
      '  ctx.tools.register(defineTool({',
      "    name: 'demo_guarded',",
      "    description: 'guarded demo tool (synthetic fixture)',",
      '    parameters: {},',
      '    async execute() { return { ran: true }; },',
      '  }));',
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const pluginDir = mkPluginDir(root, '@juscite/demo-guarded', guardedCode, 'demo-guarded');

    const rig = mkRig({ approvalPolicy: 'on-request' });
    const reports = await rig.host.mountPackage(pluginDir);
    const rep = reports[0];
    check('D5/挂载', 'waterfall+工具合成插件挂载 started', rep?.status === 'started', JSON.stringify({ status: rep?.status, reason: rep?.reason }));
    const tools = rig.host.moduleHost().toolsOf('juscite.bridge.demo-guarded');
    check('D5/waterfall登记', 'tools/pre-execute 监听进入 shim waterfall（架-3 ①）',
      rig.host.waterfallEntries('tools/pre-execute').length === 1, `entries=${rig.host.waterfallEntries('tools/pre-execute').length}`);

    mkThreadWithRunningTurn(rig.store, 'thread_g');
    const events = [];
    const offEv = rig.bus.subscribe('thread_g', (ev) => events.push(ev));
    // A. ask → I-3 parking → allow 放行
    const runA = tools[0].run({}, { threadId: 'thread_g', turnId: 'turn_thread_g', mode: 'agent', callId: 'c1' });
    let asked = null;
    for (let i = 0; i < 100 && !asked; i++) {
      asked = events.find((e) => e.kind === 'approval_requested');
      if (!asked) await sleep(30);
    }
    const gateEntry = asked ? rig.gate.get(asked.approvalId) : undefined;
    check('D5/I3同一门', "waterfall 'ask' 挂上**同一** ApprovalGate（gate.get 非空；I-3 无第二套 pending 表）",
      asked !== null && gateEntry !== undefined && gateEntry.toolName === 'demo_guarded' && gateEntry.status === 'pending',
      asked ? `approvalId=${asked.approvalId} status=${gateEntry?.status}` : '未见 approval_requested');
    rig.gate.decide(asked.approvalId, 'allow');
    let resultA = null;
    let errorA = null;
    try {
      resultA = await runA;
    } catch (err) {
      errorA = String(err?.message ?? err);
    }
    check('D5/allow放行', 'allow → allowed-once → 工具真实执行 {ran:true}',
      errorA === null && resultA?.ran === true, JSON.stringify({ result: resultA, error: errorA }));
    // B. deny → 具名拒绝不执行
    const runB = tools[0].run({}, { threadId: 'thread_g', turnId: 'turn_thread_g', mode: 'agent', callId: 'c2' }).catch((err) => ({ __err: String(err?.message ?? err) }));
    await sleep(120);
    const askedB = events.filter((e) => e.kind === 'approval_requested').pop();
    rig.gate.decide(askedB.approvalId, 'deny');
    const resultB = await runB;
    check('D5/deny拒绝', 'deny → rejected → 具名拒绝（工具不执行；DSH 闭集只 allowed-once 放行）',
      typeof resultB?.__err === 'string' && resultB.__err.includes('not approved') && resultB.__err.includes('deny'),
      JSON.stringify(resultB));
    check('D5/闭集事件', '裁决经 approval_resolved（既有 SSE 重放真相面；壳按钮/卡片=既有 A6 面）',
      events.filter((e) => e.kind === 'approval_resolved').length >= 2,
      `resolved=${events.filter((e) => e.kind === 'approval_resolved').length}`);
    offEv();
    rig.host.disposeAll();

    // D6 TTL fail-closed（同一 gate 家族、短 TTL、不裁决 → expired → 拒绝）
    const rigT = mkRig({ approvalPolicy: 'on-request', gateTimeoutMs: 300 });
    await rigT.host.mountPackage(pluginDir);
    const toolsT = rigT.host.moduleHost().toolsOf('juscite.bridge.demo-guarded');
    mkThreadWithRunningTurn(rigT.store, 'thread_t');
    const runT = toolsT[0].run({}, { threadId: 'thread_t', turnId: 'turn_thread_t', mode: 'agent', callId: 'c3' }).catch((err) => ({ __err: String(err?.message ?? err) }));
    await sleep(700);
    const resultT = await runT;
    check('D6/TTL收敛', 'TTL 到期 → expired（unavailable 映射）→ 工具拒绝执行（fail-closed，turn 收敛不悬挂）',
      typeof resultT?.__err === 'string' && resultT.__err.includes('expired'),
      JSON.stringify(resultT));
    rigT.host.disposeAll();
  }

  // =========================================================================
  // D7 架-2 事件可订阅（真实面）+ 目录外负向
  // =========================================================================
  {
    const eventsCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'demo-events';",
      "export const inject = ['tools', 'events'];",
      'const seen = [];',
      "globalThis.__dshProbeEvents = seen;",
      'export function apply(ctx) {',
      "  ctx.on('turn_started', (ev) => { seen.push(ev.kind); });",
      '  ctx.tools.register(defineTool({',
      "    name: 'demo_ping',",
      "    description: 'ping (synthetic fixture)',",
      '    parameters: {},',
      '    async execute() { return { pong: true }; },',
      '  }));',
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const pluginDir = mkPluginDir(root, '@juscite/demo-events', eventsCode, 'demo-events');

    const rig = mkRig({ approvalPolicy: 'auto' });
    const reports = await rig.host.mountPackage(pluginDir);
    check('D7/挂载', 'inject [tools, events] 插件挂载 started', reports[0]?.status === 'started', JSON.stringify({ status: reports[0]?.status, reason: reports[0]?.reason }));
    rig.bus.emit('thread_e1', 'turn_started', { status: 'started' });
    await sleep(60);
    check('D7/订阅生效', "ctx.on('turn_started') 在 bus emit 时触发（进程级旁听；32 kind 目录内订阅）",
      Array.isArray(globalThis.__dshProbeEvents) && globalThis.__dshProbeEvents.includes('turn_started'),
      JSON.stringify(globalThis.__dshProbeEvents ?? null));
    rig.host.disposeAll();
    rig.bus.emit('thread_e1', 'turn_started', { status: 'started' });
    await sleep(60);
    check('D7/退役摘除', '退役后 bus tap 摘除：emit 不再触达插件（disposer 生效）',
      (globalThis.__dshProbeEvents ?? []).length === 1,
      `after dispose count=${(globalThis.__dshProbeEvents ?? []).length}`);
    globalThis.__dshProbeEvents = undefined;

    // 负向：目录外 DSH 域事件订阅 → 挂载失败（具名）
    const badEventsCode = [
      "export const name = 'demo-bad-events';",
      "export const inject = ['events'];",
      'export function apply(ctx) {',
      "  ctx.on('llm/stream', () => {});",
      '}',
      '',
    ].join('\n');
    const badDir = mkPluginDir(root, '@juscite/demo-bad-events', badEventsCode, 'demo-bad-events');
    const rig2 = mkRig({ approvalPolicy: 'auto' });
    const badReports = await rig2.host.mountPackage(badDir);
    check('D7/不可私造', "目录外事件（'llm/stream'）订阅 → 挂载失败 bridge_unsupported_event（不是静默缺失）",
      badReports[0]?.status === 'failed' && (badReports[0]?.reason ?? '').includes('bridge_unsupported_event'),
      JSON.stringify({ status: badReports[0]?.status, reason: (badReports[0]?.reason ?? '').slice(0, 160) }));
    rig2.host.disposeAll();
  }

  // =========================================================================
  // D8 四键之 commands + 表外键负向
  // =========================================================================
  {
    const cmdCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'demo-cmd';",
      "export const inject = ['tools', 'commands'];",
      'export function apply(ctx) {',
      "  ctx.commands.register({ name: 'demo_cmd', description: 'demo slash command (synthetic fixture)' });",
      '  ctx.tools.register(defineTool({',
      "    name: 'demo_cmd_tool',",
      "    description: 'cmd companion (synthetic fixture)',",
      '    parameters: {},',
      '    async execute() { return { ok: true }; },',
      '  }));',
      '}',
      '',
    ].join('\n');
    const badCode = [
      "export const name = 'demo-bad-inject';",
      "export const inject = ['llm'];",
      'export function apply(ctx) {}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const cmdDir = mkPluginDir(root, '@juscite/demo-cmd', cmdCode, 'demo-cmd');
    const badDir = mkPluginDir(root, '@juscite/demo-bad-inject', badCode, 'demo-bad-inject');

    const rig = mkRig({ approvalPolicy: 'auto' });
    const reports = await rig.host.mountPackage(cmdDir);
    check('D8/commands登记', 'commands 键（四键先行）：ctx.commands.register 登记可观测（调用面=具名残项）',
      reports[0]?.status === 'started' && rig.host.commandsList().some((c) => c.name === 'demo_cmd'),
      JSON.stringify(rig.host.commandsList()));
    const badReports = await rig.host.mountPackage(badDir);
    check('D8/表外键', "inject ['llm'] → 挂载失败 bridge_unsupported_service（映射表封闭，具名不静默）",
      badReports[0]?.status === 'failed' && (badReports[0]?.reason ?? '').includes('bridge_unsupported_service') && (badReports[0]?.reason ?? '').includes('llm'),
      JSON.stringify({ status: badReports[0]?.status, reason: (badReports[0]?.reason ?? '').slice(0, 160) }));
    rig.host.disposeAll();
  }

  // =========================================================================
  // D9 架-4 manifest 声明式装配 + timed config
  // =========================================================================
  {
    const rig = mkRig({ approvalPolicy: 'auto' });
    const empty = loadPluginsManifest(join(rig.dataDir, 'nonexistent', 'plugins.json'));
    check('D9/缺省休眠', '清单缺失 = 空清单（面休眠；与 MCP config 同姿态，不报错）',
      empty.version === 1 && Array.isArray(empty.plugins) && empty.plugins.length === 0, JSON.stringify(empty));
    const manifestPath = join(rig.dataDir, 'dsh-plugins', 'plugins.json');
    mkdirSync(join(rig.dataDir, 'dsh-plugins'), { recursive: true });
    writeFileSync(manifestPath, JSON.stringify({ version: 1, plugins: [{ source: FIXTURE, config: { mode: 'timed' } }] }, null, 2));
    const report = await rig.host.mountFromManifest(manifestPath);
    check('D9/清单装配', '合法清单 → mountFromManifest started=1（声明式装配；config 清单层生效）',
      report.started.length === 1 && report.failed.length === 0 && report.started[0].module === 'juscite.bridge.tool-ask-user',
      JSON.stringify({ started: report.started.map((s) => s.module), failed: report.failed.map((f) => f.reason?.slice(0, 120)) }));
    const tools = rig.host.moduleHost().toolsOf('juscite.bridge.tool-ask-user');
    check('D9/timed', "timed config（Config.parse 走 shim 图）→ timed 版 ask_user_question（timeout 参数键 = TIMED_WAIT_PARAMETER 上游值）",
      tools.length === 1 && tools[0].inputSchema?.properties?.timeout !== undefined,
      JSON.stringify(Object.keys(tools[0]?.inputSchema?.properties ?? {})));
    check('D9/缺省路径', '缺省清单路径 = <dataDir>/dsh-plugins/plugins.json（serve-entry 聚合口径）',
      defaultPluginsManifestPath('/tmp/x').includes(join('dsh-plugins', 'plugins.json')), defaultPluginsManifestPath('/tmp/x'));
    rig.host.disposeAll();

    // 坏清单具名失败
    const badRoot = mkdtempSync(join(tmpdir(), 'juscite-dsh-badmanifest-'));
    cleanups.push(() => rmSync(badRoot, { recursive: true, force: true }));
    const badPath = join(badRoot, 'plugins.json');
    writeFileSync(badPath, '{ version: 1, plugins: ');
    let badThrow = null;
    try {
      loadPluginsManifest(badPath);
    } catch (err) {
      badThrow = String(err?.message ?? err);
    }
    check('D9/坏清单', '坏清单 → 具名失败 bridge_bad_manifest（fail-closed，不静默当空单）',
      badThrow !== null && badThrow.includes('bridge_bad_manifest'), badThrow ?? '未抛错');
  }
  // =========================================================================
  // D10 评审 F1/F2 回归：多插件归属精确性 + service class 退役 disposer 接线
  // =========================================================================
  {
    const alphaCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'plugin-alpha';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      '  ctx.tools.register(defineTool({',
      "    name: 'alpha_run',",
      "    description: 'alpha tool (synthetic fixture, F1 ownership regression)',",
      '    parameters: {},',
      '    async execute() { return { who: "alpha" }; },',
      '  }));',
      '}',
      '',
    ].join('\n');
    const betaCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'plugin-beta';",
      "export const inject = ['tools', 'userQuestions'];",
      'export function apply(ctx) {',
      '  ctx.tools.register(defineTool({',
      "    name: 'beta_ask',",
      "    description: 'beta ask tool (synthetic fixture, F1 ownership regression)',",
      '    parameters: { question: { type: "string", required: true } },',
      '    async execute(args) {',
      '      const r = await ctx.userQuestions.ask({ questions: [{ id: "b1", question: args.question }] });',
      '      return { answered: r.answers };',
      '    },',
      '  }));',
      '}',
      '',
    ].join('\n');
    const serviceCode = [
      "export default class PluginService {",
      '  constructor(ctx) { this.ctx = ctx; }',
      '  dispose() { globalThis.__dshProbeServiceDisposed = true; }',
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const dirA = mkPluginDir(root, '@juscite/plugin-alpha', alphaCode, 'plugin-alpha');
    const dirB = mkPluginDir(root, '@juscite/plugin-beta', betaCode, 'plugin-beta');
    const dirC = mkPluginDir(root, '@juscite/plugin-service', serviceCode, 'plugin-service');

    const rig = mkRig({ approvalPolicy: 'auto' });
    // 架-4 清单数组语义：三插件一次挂载（「单插件失败不拦其余」预设多插件）
    const manifestPath = join(rig.dataDir, 'dsh-plugins', 'plugins.json');
    mkdirSync(join(rig.dataDir, 'dsh-plugins'), { recursive: true });
    writeFileSync(manifestPath, JSON.stringify({ version: 1, plugins: [{ source: dirA }, { source: dirB }, { source: dirC }] }, null, 2));
    const report = await rig.host.mountFromManifest(manifestPath);
    check('D10/三插件挂载', '清单数组三插件（两函数四件套+一 service class）全部 started',
      report.started.length === 3 && report.failed.length === 0
        && report.started.every((r) => r.status === 'started'),
      JSON.stringify({ started: report.started.map((s) => s.module), failed: report.failed.map((f) => f.reason?.slice(0, 120)) }));
    const toolsA = rig.host.moduleHost().toolsOf('juscite.bridge.plugin-alpha');
    const toolsB = rig.host.moduleHost().toolsOf('juscite.bridge.plugin-beta');
    check('D10/归属精确', '多插件归属逐位精确（评审 F1 回归）：A 名下恰 alpha_run、B 名下恰 beta_ask，零串挂',
      toolsA.length === 1 && toolsA[0].name === 'alpha_run'
        && toolsB.length === 1 && toolsB[0].name === 'beta_ask',
      `toolsOf(A)=${JSON.stringify(toolsA.map((t) => t.name))} toolsOf(B)=${JSON.stringify(toolsB.map((t) => t.name))}`);
    // B 的执行腿：userQuestions ask 走 B 自己的 ctx（F1 旧实现此处必炸 outside a tool-call scope）
    mkThreadWithRunningTurn(rig.store, 'thread_beta');
    const betaEvents = [];
    const offB = rig.bus.subscribe('thread_beta', (ev) => betaEvents.push(ev));
    const runB = toolsB[0].run({ question: 'B 的问题' }, { threadId: 'thread_beta', turnId: 'turn_thread_beta', mode: 'agent', callId: 'cb1' });
    let bReq = null;
    for (let i = 0; i < 100 && !bReq; i++) {
      bReq = betaEvents.find((e) => e.kind === 'user_input_requested');
      if (!bReq) await sleep(30);
    }
    check('D10/B执行腿', '插件 B 工具执行 → A7 挂起走 B 自己的 callScope（旧实现此处 outside a tool-call scope 必炸）',
      bReq !== null, bReq ? `inputId=${bReq.inputId}` : '未见 user_input_requested');
    if (bReq) rig.userInputGate.resolve(bReq.inputId, { status: 'submitted', answers: [{ id: 'b1', label: '', value: '好' }] });
    let bResult = null;
    let bError = null;
    try {
      bResult = await runB;
    } catch (err) {
      bError = String(err?.message ?? err);
    }
    check('D10/B追问回填', 'B 的 ask 回填 {answered:[{id,selected}]}（F1 全链修复自证）',
      bError === null && bResult?.answered?.length === 1 && bResult.answered[0].id === 'b1' && bResult.answered[0].selected[0] === '好',
      JSON.stringify({ result: bResult, error: bError }));
    offB();
    // F2：service class 退役 disposer 真被调用
    globalThis.__dshProbeServiceDisposed = false;
    rig.host.disposeAll();
    check('D10/serviceClass退役', 'service class dispose() 在 disposeAll 时真正调用（评审 F2：声明接线非挂空）',
      globalThis.__dshProbeServiceDisposed === true,
      `disposed=${globalThis.__dshProbeServiceDisposed}`);
    globalThis.__dshProbeServiceDisposed = undefined;
  }
  // =========================================================================
  // D11 批7-03 G1 webServer 柜台键（hub 柜台全开；路由表=counter.ts）
  // =========================================================================
  {
    const webCode = [
      "export const name = 'demo-web';",
      "export const inject = ['webServer'];",
      'export function apply(ctx) {',
      "  ctx.webServer.register({ kind: 'exact', path: '/probe-x', handler: () => {} });",
      "  ctx.webServer.register({ kind: 'prefix', path: '/api', resource: async () => new Response('{}') });",
      "  ctx.webServer.register({ kind: 'prefix', path: '/api/probe', resource: async () => new Response('{}') });",
      '}',
      '',
    ].join('\n');
    const dupCode = [
      "export const name = 'demo-web-dup';",
      "export const inject = ['webServer'];",
      'export function apply(ctx) {',
      "  ctx.webServer.register({ kind: 'exact', path: '/probe-x', handler: () => {} });",
      '}',
      '',
    ].join('\n');
    const uninjCode = [
      "export const name = 'demo-web-uninj';",
      'export function apply(ctx) {',
      "  ctx.webServer.register({ kind: 'exact', path: '/uninj', handler: () => {} });",
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const webDir = mkPluginDir(root, '@juscite/demo-web', webCode, 'demo-web');
    const dupDir = mkPluginDir(root, '@juscite/demo-web-dup', dupCode, 'demo-web-dup');
    const uninjDir = mkPluginDir(root, '@juscite/demo-web-uninj', uninjCode, 'demo-web-uninj');

    const rig = mkRig({ approvalPolicy: 'auto' });
    const reports = await rig.host.mountPackage(webDir);
    check('D11/G1挂载', "inject ['webServer'] 插件挂载 started（G1 最大差口收口：15 Host 包不再声明即拒）",
      reports[0]?.status === 'started', JSON.stringify({ status: reports[0]?.status, reason: reports[0]?.reason }));
    const routes = rig.host.webServerRoutesList();
    check('D11/G1注册表', '柜台路由表恰 3 条（exact /probe-x + prefix /api + prefix /api/probe），归属本插件',
      routes.length === 3 && routes.every((r) => r.pluginId === 'juscite.bridge.demo-web')
        && routes.some((r) => r.kind === 'exact' && r.path === '/probe-x' && typeof r.handler === 'function')
        && routes.some((r) => r.kind === 'prefix' && r.path === '/api/probe' && typeof r.resource === 'function'),
      JSON.stringify(routes.map((r) => ({ pluginId: r.pluginId, kind: r.kind, path: r.path }))));
    const mExact = rig.host.webServerResolve('POST', '/probe-x');
    check('D11/G1-exact', "exact 优先且 handler 形态任意方法（POST /probe-x → match；上游 :650-664 exact first）",
      mExact?.kind === 'match' && mExact.route.path === '/probe-x' && typeof mExact.route.handler === 'function',
      JSON.stringify(mExact?.kind === 'match' ? { kind: mExact.kind, path: mExact.route.path } : mExact));
    const mLong = rig.host.webServerResolve('GET', '/api/probe/deep');
    check('D11/G1-最长prefix', '最长 prefix 胜出（/api 与 /api/probe 同可匹配 → 命中 /api/probe）',
      mLong?.kind === 'match' && mLong.route.path === '/api/probe',
      JSON.stringify(mLong?.kind === 'match' ? { kind: mLong.kind, path: mLong.route.path } : mLong));
    const m405 = rig.host.webServerResolve('POST', '/api/probe');
    check('D11/G1-resource405', 'resource 形态非 GET/HEAD → 405 面（Allow: GET, HEAD；不触 handler）',
      m405?.kind === 'method-not-allowed' && m405.allow === 'GET, HEAD',
      JSON.stringify(m405));
    const dupReports = await rig.host.mountPackage(dupDir);
    check('D11/G1-重复拒', '重复 (kind,path) 注册 → 挂载失败具名（上游同文案 duplicate exact route）',
      dupReports[0]?.status === 'failed' && (dupReports[0]?.reason ?? '').includes('duplicate exact route') && (dupReports[0]?.reason ?? '').includes('/probe-x'),
      JSON.stringify({ status: dupReports[0]?.status, reason: (dupReports[0]?.reason ?? '').slice(0, 140) }));
    check('D11/G1-回滚零残留', '失败插件的路由回滚（柜台表仍 3 条，失败插件的 /uninj 类注册不残留）',
      rig.host.webServerRoutesList().length === 3, `routes=${rig.host.webServerRoutesList().length}`);
    const uninjReports = await rig.host.mountPackage(uninjDir);
    check('D11/G1-未inject拒', '映射表内键未声明 inject → 具名拒（in the DSH mapping table but was not injected）',
      uninjReports[0]?.status === 'failed' && (uninjReports[0]?.reason ?? '').includes('bridge_unsupported_service') && (uninjReports[0]?.reason ?? '').includes('not injected'),
      JSON.stringify({ status: uninjReports[0]?.status, reason: (uninjReports[0]?.reason ?? '').slice(0, 140) }));
    const audit = rig.host.auditLogList();
    check('D11/G1-审计点', '每键审计日志点：webServer.register ok 条目带 谁/键/操作/时间',
      audit.some((e) => e.pluginId === 'juscite.bridge.demo-web' && e.key === 'webServer' && e.op === 'register' && e.outcome === 'ok' && e.detail === '/probe-x' && typeof e.at === 'string' && typeof e.seq === 'number'),
      JSON.stringify(audit.filter((e) => e.key === 'webServer')));
    rig.host.disposeAll();
    check('D11/G1-退役清空', 'disposeAll → 柜台路由表清空', rig.host.webServerRoutesList().length === 0,
      `routes=${rig.host.webServerRoutesList().length}`);
  }

  // =========================================================================
  // D12 批7-03 G2 connection 柜台键（fetch exact 路由 + Host 栅栏）
  // =========================================================================
  {
    const connCode = [
      "export const name = 'demo-conn';",
      "export const inject = ['connection'];",
      'export function apply(ctx) {',
      "  ctx.connection.fetch.register({ path: '/api/probe/state', methods: ['GET', 'POST'], fetch: async () => new Response('{}') });",
      "  globalThis.__probeConnAdmit = ctx.connection.requestRejection({ headers: { host: '127.0.0.1:3199' } });",
      "  globalThis.__probeConnReject = ctx.connection.requestRejection({ headers: { host: 'attacker.example:3199' } });",
      '}',
      '',
    ].join('\n');
    const badPathCode = [
      "export const name = 'demo-conn-badpath';",
      "export const inject = ['connection'];",
      'export function apply(ctx) {',
      "  ctx.connection.fetch.register({ path: '/outside/ns', methods: ['GET'], fetch: async () => new Response('{}') });",
      '}',
      '',
    ].join('\n');
    const badMethodCode = [
      "export const name = 'demo-conn-badmethod';",
      "export const inject = ['connection'];",
      'export function apply(ctx) {',
      "  ctx.connection.fetch.register({ path: '/api/probe/other', methods: ['DELETE'], fetch: async () => new Response('{}') });",
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const connDir = mkPluginDir(root, '@juscite/demo-conn', connCode, 'demo-conn');
    const badPathDir = mkPluginDir(root, '@juscite/demo-conn-badpath', badPathCode, 'demo-conn-badpath');
    const badMethodDir = mkPluginDir(root, '@juscite/demo-conn-badmethod', badMethodCode, 'demo-conn-badmethod');

    const rig = mkRig({ approvalPolicy: 'auto' });
    const reports = await rig.host.mountPackage(connDir);
    check('D12/G2挂载', "inject ['connection'] 插件挂载 started", reports[0]?.status === 'started',
      JSON.stringify({ status: reports[0]?.status, reason: reports[0]?.reason }));
    const routes = rig.host.connectionFetchRoutesList();
    check('D12/G2路由表', 'fetch.register exact 路由登记（/api/probe/state，GET/POST，requestBody 缺省 buffered）',
      routes.length === 1 && routes[0].path === '/api/probe/state' && routes[0].methods.join('+') === 'GET+POST' && routes[0].requestBody === 'buffered' && routes[0].pluginId === 'juscite.bridge.demo-conn',
      JSON.stringify(routes.map((r) => ({ pluginId: r.pluginId, path: r.path, methods: r.methods, requestBody: r.requestBody }))));
    check('D12/G2分派', '柜台分派查询：resolve(/api/probe/state) 命中本路由',
      rig.host.connectionFetchRoutesList().length === 1, `routes=${rig.host.connectionFetchRoutesList().length}`);
    check('D12/G2栅栏放行', 'requestRejection：loopback Host → undefined（放行；插件经 ctx 调用=审计留痕路径）',
      globalThis.__probeConnAdmit === undefined,
      JSON.stringify(globalThis.__probeConnAdmit));
    check('D12/G2栅栏拒', 'requestRejection：DNS rebinding 攻击名 Host → 403（loopback 栅栏）',
      globalThis.__probeConnReject === 403,
      JSON.stringify(globalThis.__probeConnReject));
    const badPathReports = await rig.host.mountPackage(badPathDir);
    check('D12/G2-路径拒', '/api 之外路径 → 挂载失败具名（上游同文案 invalid exact Fetch route）',
      badPathReports[0]?.status === 'failed' && (badPathReports[0]?.reason ?? '').includes('invalid exact Fetch route') && (badPathReports[0]?.reason ?? '').includes('/outside/ns'),
      JSON.stringify({ status: badPathReports[0]?.status, reason: (badPathReports[0]?.reason ?? '').slice(0, 140) }));
    const badMethodReports = await rig.host.mountPackage(badMethodDir);
    check('D12/G2-方法拒', '闭集外方法 DELETE → 挂载失败具名（仅 GET/HEAD/POST，P1-CLIENT-API §4.5）',
      badMethodReports[0]?.status === 'failed' && (badMethodReports[0]?.reason ?? '').includes('closed set GET/HEAD/POST'),
      JSON.stringify({ status: badMethodReports[0]?.status, reason: (badMethodReports[0]?.reason ?? '').slice(0, 140) }));
    const audit = rig.host.auditLogList();
    check('D12/G2-审计点', 'connection.fetch.register ok + requestRejection 结果留痕（403=错误面日志，undefined=admitted）',
      audit.some((e) => e.key === 'connection' && e.op === 'fetch.register' && e.outcome === 'ok')
        && audit.some((e) => e.key === 'connection' && e.op === 'requestRejection' && e.outcome === 'ok' && e.detail === '403')
        && audit.some((e) => e.key === 'connection' && e.op === 'requestRejection' && e.outcome === 'ok' && e.detail === 'admitted'),
      JSON.stringify(audit.filter((e) => e.key === 'connection')));
    globalThis.__probeConnAdmit = undefined;
    globalThis.__probeConnReject = undefined;
    rig.host.disposeAll();
  }

  // =========================================================================
  // D13 批7-03 G3 engines.dsh 兼容 preflight（批5-01 已覆盖，本票对账确认）
  // =========================================================================
  {
    const trivialCode = [
      "export const name = 'demo-compat';",
      'export function apply(ctx) {}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const okDir = mkPluginDirWith(root, '@juscite/demo-compat-ok', trivialCode, 'demo-compat-ok', { engines: { dsh: '>=0.2.0-rc.1' } });
    const badDir = mkPluginDirWith(root, '@juscite/demo-compat-bad', trivialCode, 'demo-compat-bad', { engines: { dsh: '>=999.0.0' } });

    const rig = mkRig({ approvalPolicy: 'auto' });
    const okReports = await rig.host.mountPackage(okDir);
    check('D13/G3满足', 'engines.dsh 满足钉定范围（>=0.2.0-rc.1 vs 钉 0.2.2-rc.1）→ started',
      okReports[0]?.status === 'started', JSON.stringify({ status: okReports[0]?.status, reason: okReports[0]?.reason }));
    // mountPackage 的 manifest 读错误是抛出型契约（装配入口 mountFromManifest 逐插件 catch 后记 failed）——探针按现契约 catch 断言
    let badThrow = null;
    try {
      await rig.host.mountPackage(badDir);
    } catch (err) {
      badThrow = String(err?.message ?? err);
    }
    check('D13/G3不满足', 'engines.dsh unmet → 具名拒 bridge_bad_manifest（fail-closed；豁免面具名不搬）',
      badThrow !== null && badThrow.includes('bridge_bad_manifest') && badThrow.includes('engines.dsh') && badThrow.includes('incompatible'),
      badThrow ?? '未抛错');
    rig.host.disposeAll();
  }

  // =========================================================================
  // D14 批7-03 G5 storageDomain 柜台键（域存储/写链/落盘/changed/错误闭集）
  // =========================================================================
  {
    const storageCode = [
      'const DEF = {',
      "  name: 'probe_domain',",
      '  version: 1,',
      "  tables: { items: { schema: { parse: (v) => {",
      "    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('record must be an object');",
      "    return { ...v, via: 'parse' };",
      '  } } } },',
      '};',
      "export const name = 'demo-storage';",
      "export const inject = ['storageDomain'];",
      'export async function apply(ctx) {',
      '  const domain = await ctx.storageDomain.open(DEF);',
      '  globalThis.__probeDomain = domain;',
      '}',
      '',
    ].join('\n');
    const dupOpenCode = [
      'const DEF = {',
      "  name: 'probe_domain',",
      '  version: 1,',
      "  tables: { items: { schema: { parse: (v) => v } } },",
      '};',
      "export const name = 'demo-storage-2';",
      "export const inject = ['storageDomain'];",
      'export async function apply(ctx) {',
      '  await ctx.storageDomain.open(DEF);',
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const storageDir = mkPluginDir(root, '@juscite/demo-storage', storageCode, 'demo-storage');
    const dupOpenDir = mkPluginDir(root, '@juscite/demo-storage-2', dupOpenCode, 'demo-storage-2');

    const rig = mkRig({ approvalPolicy: 'auto' });
    const reports = await rig.host.mountPackage(storageDir);
    check('D14/G5挂载打开', "inject ['storageDomain'] 挂载 started 且 domain 打开（openStorageDomains 可见 probe_domain）",
      reports[0]?.status === 'started' && rig.host.openStorageDomains().includes('probe_domain'),
      JSON.stringify({ status: reports[0]?.status, reason: reports[0]?.reason, open: rig.host.openStorageDomains() }));
    const domain = globalThis.__probeDomain;
    const items = domain.table('items');
    const changed = [];
    const offChanged = domain.onChanged((ev) => changed.push(ev));
    await items.put('a', { n: 1 });
    await items.update('a', (cur) => ({ n: cur.n + 1 }));
    await items.put('b', { n: 5 });
    const rowA = items.get('a');
    check('D14/G5-KvTable', 'KvTable 面：put 校验+parse 回填（via=parse）、update 原子读改写（n=2）、entries 快照恰 2 条',
      rowA?.n === 2 && rowA?.via === 'parse' && items.size === 2 && [...items.entries()].every(([k]) => k === 'a' || k === 'b'),
      JSON.stringify({ rowA, size: items.size }));
    const file = join(rig.dataDir, 'dsh-plugins', 'storages', 'probe_domain.json');
    let fileState = null;
    try {
      fileState = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      fileState = null;
    }
    check('D14/G5-落盘', '原子落盘：<dataDir>/dsh-plugins/storages/probe_domain.json 在场且含两行新状态',
      fileState?.domain === 'probe_domain' && fileState?.tables?.items?.a?.n === 2 && fileState?.tables?.items?.b?.n === 5,
      JSON.stringify(fileState?.tables?.items ?? null));
    check('D14/G5-changed', 'domain/changed 进程内回调逐写触发（put a → update a → put b；上游仅进程内可见，不入 32 kind 目录=具名残项）',
      changed.length === 3 && changed[0].op === 'put' && changed[0].keys.join() === 'a' && changed[1].op === 'update' && changed[2].op === 'put' && changed.every((e) => e.domain === 'probe_domain' && e.table === 'items'),
      JSON.stringify(changed));
    offChanged();
    const invalidErr = await items.put('c', 'not-an-object').then(() => null, (err) => String(err?.message ?? err));
    check('D14/G5-invalid-record', 'schema 拒绝的记录 → invalid-record 稳定错误码（fail-closed，不静默入库）',
      invalidErr !== null && invalidErr.includes('invalid-record'), invalidErr ?? '未拒绝');
    const missingErr = await items.update('nope', (cur) => cur).then(() => null, (err) => String(err?.message ?? err));
    check('D14/G5-missing-key', 'update 缺席键 → missing-key 稳定错误码（上游同码）',
      missingErr !== null && missingErr.includes('missing-key'), missingErr ?? '未拒绝');
    const facetErr = (() => {
      try {
        domain.table('undeclared');
        return null;
      } catch (err) {
        return String(err?.message ?? err);
      }
    })();
    check('D14/G5-facet', '未声明表名 → facet-unsupported 稳定错误码（闭集不猜）',
      facetErr !== null && facetErr.includes('facet-unsupported'), facetErr ?? '未拒绝');
    const dupReports = await rig.host.mountPackage(dupOpenDir);
    check('D14/G5-already-open', '同 domain 二次 open → 挂载失败 already-open（全局单例；错误码闭集）',
      dupReports[0]?.status === 'failed' && (dupReports[0]?.reason ?? '').includes('already-open'),
      JSON.stringify({ status: dupReports[0]?.status, reason: (dupReports[0]?.reason ?? '').slice(0, 140) }));
    await domain.close();
    const closedErr = (() => {
      try {
        items.get('a');
        return null;
      } catch (err) {
        return String(err?.message ?? err);
      }
    })();
    check('D14/G5-closed', 'close 后读写 → closed 稳定错误码 + 单例注销（close 后可再开）',
      closedErr !== null && closedErr.includes('closed') && !rig.host.openStorageDomains().includes('probe_domain'),
      JSON.stringify({ closedErr, open: rig.host.openStorageDomains() }));
    const audit = rig.host.auditLogList();
    check('D14/G5-审计点', 'storageDomain.open ok（成功插件）+ open error（already-open 插件）双留痕',
      audit.some((e) => e.key === 'storageDomain' && e.op === 'open' && e.outcome === 'ok' && e.pluginId === 'juscite.bridge.demo-storage')
        && audit.some((e) => e.key === 'storageDomain' && e.op === 'open' && e.outcome === 'error' && e.pluginId === 'juscite.bridge.demo-storage-2' && (e.detail ?? '').includes('already-open')),
      JSON.stringify(audit.filter((e) => e.key === 'storageDomain')));
    globalThis.__probeDomain = undefined;
    rig.host.disposeAll();
  }

  // =========================================================================
  // D15 批7-03 G6 tools.guard 单调拒绝终审
  // =========================================================================
  {
    const guardCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'demo-guard2';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      "  ctx.tools.guard((exec) => (exec.name === 'g_denied' ? 'guard demo veto' : undefined));",
      "  ctx.tools.register(defineTool({ name: 'g_ok', description: 'guard demo allowed (synthetic fixture)', parameters: {}, async execute() { return { ran: 'g_ok' }; } }));",
      "  ctx.tools.register(defineTool({ name: 'g_denied', description: 'guard demo denied (synthetic fixture)', parameters: {}, async execute() { return { ran: 'g_denied' }; } }));",
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const guardDir = mkPluginDir(root, '@juscite/demo-guard2', guardCode, 'demo-guard2');

    const rig = mkRig({ approvalPolicy: 'auto' });
    const reports = await rig.host.mountPackage(guardDir);
    check('D15/G6挂载', "inject ['tools'] + tools.guard 插件挂载 started", reports[0]?.status === 'started',
      JSON.stringify({ status: reports[0]?.status, reason: reports[0]?.reason }));
    const guards = rig.host.guardsList();
    check('D15/G6登记', 'guard 登记可观测（guardsList 恰 1 条，归属本插件）',
      guards.length === 1 && guards[0].pluginId === 'juscite.bridge.demo-guard2',
      JSON.stringify(guards.map((g) => g.pluginId)));
    const tools = rig.host.moduleHost().toolsOf('juscite.bridge.demo-guard2');
    mkThreadWithRunningTurn(rig.store, 'thread_guard');
    const runOk = tools.find((t) => t.name === 'g_ok').run({}, { threadId: 'thread_guard', turnId: 'turn_thread_guard', mode: 'agent', callId: 'c_g1' });
    const resultOk = await runOk;
    check('D15/G6放行', 'guard undefined（放行）→ g_ok 真实执行（waterfall→审批→guard→execute 全链）',
      resultOk?.ran === 'g_ok', JSON.stringify(resultOk));
    const runDenied = tools.find((t) => t.name === 'g_denied').run({}, { threadId: 'thread_guard', turnId: 'turn_thread_guard', mode: 'agent', callId: 'c_g2' }).catch((err) => ({ __err: String(err?.message ?? err) }));
    const resultDenied = await runDenied;
    check('D15/G6单调拒', 'guard 返回理由 → 具名拒绝（审批策略 auto 仍拒=审批后单调终审；后续监听器无法翻案）',
      typeof resultDenied?.__err === 'string' && resultDenied.__err.includes('tools.guard') && resultDenied.__err.includes('guard demo veto') && resultDenied.__err.includes('monotonic'),
      JSON.stringify(resultDenied));
    const audit = rig.host.auditLogList();
    check('D15/G6-审计点', 'tools.guard 登记 ok 留痕（审计键=tools，op=guard）',
      audit.some((e) => e.key === 'tools' && e.op === 'guard' && e.outcome === 'ok' && e.pluginId === 'juscite.bridge.demo-guard2'),
      JSON.stringify(audit.filter((e) => e.key === 'tools' && e.op === 'guard')));
    rig.host.disposeAll();
  }

  // =========================================================================
  // D16 批7-03 G7 exec.parent / rootCallId（PTC 溯源面；主仓无嵌套=平铺语义）
  // =========================================================================
  {
    const execCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'demo-exec7';",
      "export const inject = ['tools'];",
      'export function apply(ctx) {',
      '  ctx.tools.register(defineTool({',
      "    name: 'exec_peek',",
      "    description: 'peek exec fields (G7 synthetic fixture)',",
      '    parameters: {},',
      '    async execute(args, exec) {',
      "      return { parent: exec.parent === undefined ? 'undefined' : 'set', root: exec.rootCallId === undefined ? null : exec.rootCallId, call: exec.callId === undefined ? null : exec.callId };",
      '    },',
      '  }));',
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const execDir = mkPluginDir(root, '@juscite/demo-exec7', execCode, 'demo-exec7');

    const rig = mkRig({ approvalPolicy: 'auto' });
    await rig.host.mountPackage(execDir);
    const tools = rig.host.moduleHost().toolsOf('juscite.bridge.demo-exec7');
    mkThreadWithRunningTurn(rig.store, 'thread_g7');
    const withCall = await tools[0].run({}, { threadId: 'thread_g7', turnId: 'turn_thread_g7', mode: 'agent', callId: 'c_g7' });
    check('D16/G7根调用', '根调用语义精确：rootCallId=本调用 callId（c_g7）、parent=undefined（主仓无 PTC 嵌套面，平铺执行=每次即根）',
      withCall?.root === 'c_g7' && withCall?.call === 'c_g7' && withCall?.parent === 'undefined',
      JSON.stringify(withCall));
    const noCall = await tools[0].run({}, { threadId: 'thread_g7', turnId: 'turn_thread_g7', mode: 'agent' });
    check('D16/G7无callId', '无 callId → rootCallId 具名缺省（undefined→null 出线，不编造根 id）',
      noCall?.root === null && noCall?.call === null, JSON.stringify(noCall));
    rig.host.disposeAll();
  }

  // =========================================================================
  // D17 批7-03 G8 workingDirectory 柜台键（每线程 cwd）
  // =========================================================================
  {
    const wdCode = [
      "import { defineTool } from '@deepseek-ai/dsh-tools';",
      "export const name = 'demo-wd';",
      "export const inject = ['workingDirectory', 'tools'];",
      'export function apply(ctx) {',
      "  globalThis.__probeWdScopeErr = (() => { try { ctx.workingDirectory.get(); return ''; } catch (err) { return String(err?.message ?? err); } })();",
      '  ctx.tools.register(defineTool({',
      "    name: 'wd_ops',",
      "    description: 'working directory ops (G8 synthetic fixture)',",
      "    parameters: { op: { type: 'string', required: true }, path: { type: 'string' } },",
      '    async execute(args) {',
      '      try {',
      "        if (args.op === 'set') return { set: await ctx.workingDirectory.set(args.path) };",
      "        if (args.op === 'get') return { get: ctx.workingDirectory.get() };",
      "        if (args.op === 'ensure') return { ensure: await ctx.workingDirectory.ensure() };",
      "        return { unknown: args.op };",
      '      } catch (err) {',
      "        return { err: String(err?.message ?? err) };",
      '      }',
      '    },',
      '  }));',
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const wdDir = mkPluginDir(root, '@juscite/demo-wd', wdCode, 'demo-wd');
    const targetDir = mkdtempSync(join(tmpdir(), 'juscite-dsh-wd-target-'));
    cleanups.push(() => rmSync(targetDir, { recursive: true, force: true }));

    const rig = mkRig({ approvalPolicy: 'auto' });
    const reports = await rig.host.mountPackage(wdDir);
    check('D17/G8挂载', "inject ['workingDirectory'] 插件挂载 started", reports[0]?.status === 'started',
      JSON.stringify({ status: reports[0]?.status, reason: reports[0]?.reason }));
    check('D17/G8-scope外拒', 'callScope 外（apply 期）访问 → 具名拒 outside a tool-call scope（线程归属=callScope，同 userQuestions 语义）',
      typeof globalThis.__probeWdScopeErr === 'string' && globalThis.__probeWdScopeErr.includes('outside a tool-call scope') && globalThis.__probeWdScopeErr.includes('workingDirectory.get'),
      String(globalThis.__probeWdScopeErr).slice(0, 160));
    const tools = rig.host.moduleHost().toolsOf('juscite.bridge.demo-wd');
    mkThreadWithRunningTurn(rig.store, 'thread_g8');
    const run = (arg) => tools[0].run(arg, { threadId: 'thread_g8', turnId: 'turn_thread_g8', mode: 'agent', callId: 'c_g8' });
    const setRes = await run({ op: 'set', path: targetDir });
    check('D17/G8-set', 'set(存在的目录) → 提交并返回规范绝对路径',
      setRes?.set === targetDir, JSON.stringify(setRes));
    const getRes = await run({ op: 'get' });
    const ensureRes = await run({ op: 'ensure' });
    check('D17/G8-get+ensure', 'get/ensure 读回已提交目录（ensure 校验在场；宿主侧 workingDirectoryOf 交叉一致）',
      getRes?.get === targetDir && ensureRes?.ensure === targetDir && rig.host.workingDirectoryOf('thread_g8') === targetDir,
      JSON.stringify({ get: getRes, ensure: ensureRes, hostSide: rig.host.workingDirectoryOf('thread_g8') }));
    const badRes = await run({ op: 'set', path: join(targetDir, 'definitely-missing') });
    check('D17/G8-不存在拒', 'set 不存在目录 → 具名拒（is not a directory；cwd 不变）',
      typeof badRes?.err === 'string' && badRes.err.includes('is not a directory') && badRes.err.includes('cwd unchanged') && rig.host.workingDirectoryOf('thread_g8') === targetDir,
      JSON.stringify({ err: badRes?.err, cwd: rig.host.workingDirectoryOf('thread_g8') }));
    const audit = rig.host.auditLogList();
    check('D17/G8-审计点', 'workingDirectory set/get/ensure ok + scope 外错误留痕',
      audit.some((e) => e.key === 'workingDirectory' && e.op === 'set' && e.outcome === 'ok')
        && audit.some((e) => e.key === 'workingDirectory' && e.op === 'get' && e.outcome === 'error' && (e.detail ?? '').includes('outside a tool-call scope'))
        && audit.some((e) => e.key === 'workingDirectory' && e.op === 'ensure' && e.outcome === 'ok'),
      JSON.stringify(audit.filter((e) => e.key === 'workingDirectory').map((e) => ({ op: e.op, outcome: e.outcome }))));
    globalThis.__probeWdScopeErr = undefined;
    rig.host.disposeAll();
  }

  // =========================================================================
  // D18 批7-03 直连路径零存量（运行时面）+ 审计簿形状
  // =========================================================================
  {
    const auditShapeCode = [
      "export const name = 'demo-audit-shape';",
      "export const inject = ['webServer'];",
      'export function apply(ctx) {',
      "  ctx.webServer.register({ kind: 'exact', path: '/audit-shape', handler: () => {} });",
      '}',
      '',
    ].join('\n');
    const directCode = [
      "export const name = 'demo-direct';",
      'export function apply(ctx) {',
      '  void ctx.store;',
      '}',
      '',
    ].join('\n');
    const root = mkdtempSync(join(tmpdir(), 'juscite-dsh-fixture-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const shapeDir = mkPluginDir(root, '@juscite/demo-audit-shape', auditShapeCode, 'demo-audit-shape');
    const directDir = mkPluginDir(root, '@juscite/demo-direct', directCode, 'demo-direct');

    const rig = mkRig({ approvalPolicy: 'auto' });
    const before = rig.host.auditLogList().length;
    await rig.host.mountPackage(shapeDir);
    const entries = rig.host.auditLogList();
    const entry = entries[before];
    check('D18/审计形状', '审计条目形状：seq/at/pluginId/key/op/outcome/detail 全字段（谁/哪个键/何时/结果）',
      entry !== undefined && ['seq', 'at', 'pluginId', 'key', 'op', 'outcome'].every((k) => k in entry)
        && entry.pluginId === 'juscite.bridge.demo-audit-shape' && entry.key === 'webServer' && entry.op === 'register' && entry.outcome === 'ok'
        && entries.every((e) => typeof e.seq === 'number' && typeof e.at === 'string' && (e.outcome === 'ok' || e.outcome === 'error')),
      JSON.stringify(entry));
    const auditCountAfterShape = rig.host.auditLogList().length;
    const reports = await rig.host.mountPackage(directDir);
    check('D18/直连零存量', '插件面无 runtime 内部直连通道：ctx.store（未登记键）→ bridge_unsupported_service 具名拒（唯一入口=ctx 柜台键，铁律 3⑤）；键拒绝非柜台服务调用，零审计条目',
      reports[0]?.status === 'failed' && (reports[0]?.reason ?? '').includes('bridge_unsupported_service') && (reports[0]?.reason ?? '').includes('store')
        && rig.host.auditLogList().length === auditCountAfterShape,
      JSON.stringify({ status: reports[0]?.status, reason: (reports[0]?.reason ?? '').slice(0, 160), audit: rig.host.auditLogList().length }));
    rig.host.disposeAll();
  }
} finally {
  for (const fn of cleanups) {
    try {
      fn();
    } catch {
      // disposable
    }
  }
}

process.exit(finish('probe-b2-dsh-plugin-host'));
