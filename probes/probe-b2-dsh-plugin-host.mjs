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
const { parsePatchRows } = await imp('host/dsh/manifest.js');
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
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', main: 'index.js', dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2));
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
