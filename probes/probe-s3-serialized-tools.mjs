#!/usr/bin/env node
/**
 * probe-s3-serialized-tools — #165 S3（串案、审批和停止）具名验收探针。
 *
 * 方案 §3 第 3 小节七条 + §5 验收矩阵「串案与动态工具 / 审批、取消和 egress /
 * 外部服务故障」相关行，全部合成材料、进程内（真 dist 模块 + 真 SQLite/
 * EventBus/ApprovalGate/UserInputGate/OfficeFallbackRegistry/DelegationRuntime/
 * DshPluginContext/McpToolProvider/PiDelegate + pi-ai faux 供应商；零真 key
 * 零真案号零出网）：
 *
 *   §1 入口归属/请求级目录：三真源（静态族/DSH 目录/外部 MCP catalog）生成
 *      Pi 声明；工具名冲突具名拒绝（stderr 具名行 + 撞名者不声明）；
 *      request_office_fallback 按（本线程,本回合）资格广告（另案/他回合不可见）；
 *      目录随 MCP catalog 结算逐请求刷新（PiToolCatalog.liveDirectory）。
 *   §2 工具运行/审批一次/显式回合归属：静态工具应用内执行入口（提炼层）；
 *      auto 免 park 直行；on-request 恰 park 一次（显式 turnId 归属——审批
 *      entry.turnId=绑定回合；错回合具名拒绝零 park；deny 具名 isError 不执
 *      行）；user_input 直驱 A7 gate（绑定回合、cancelled=isError）。
 *   §3 异步隔离（DshPluginContext ALS）：并发调用各持 ALS 作用域（跨 await
 *      不串线程归属）；派生异步回调在作用域关闭后读 store → 具名
 *      bridge_call_scope_closed；插件显式 thread 与作用域冲突具名拒绝；
 *      无作用域独立入口具名拒绝（现有权限规则保持）。
 *   §4 取消贯通：buildExec 信号合并（回合信号 × exec 信号，AbortSignal.any）；
 *      Pi 目录 DSH 臂 jctx.signal=绑定信号（宿主接口绑定）；取消后调用准入
 *      具名拒绝（零 park 零执行）。
 *   §5 外部连接隔离：同一 server 失败重连 single-flight（并发读重试共享一次
 *      重连=恰一次换 client）；旧代在途写排水等待后有真实或未知终态
 *      （MCP_WRITE_RESULT_UNKNOWN 具名，绝不悬挂/无记录掐断）。
 *   §6 召集子任务：并发额度首次 await 前预留（同一 tick 并发第二请求立即具名
 *      拒绝=预留先于任何 await 的直接证明）；（父回合×工具调用键）去重（同键
 *      running 幂等返回原 run）；父取消收尾子回合+文件账+额度归还。
 *   §7 请求级目录刷新（PiDelegate prepareNextTurnWithContext）：首请求目录
 *      无 office fallback → 模型步中 DSH 工具标记结构性资格 → 下一模型请求
 *      的 transcript 声明 request_office_fallback（可见目录/执行入口同权威）；
 *      回合终态清除资格。
 *   §8 旧核投影残点（§6.1 行2-3）：mcp-face.ts/http-server.ts 源码零旧核
 *      实装符号（opencode-client/opencode-runtime/opencode-delegate/
 *      codex-delegate/OpenCodeDelegate/CodexDelegate/KernelSessionOps）——
 *      SSE/审批回复/追问/prompt/撤销链=runtime 自有面，不留双轨。
 *
 * 运行：node probes/probe-s3-serialized-tools.mjs（全绿 exit 0；破线 exit 1）。
 * 前置：runtime/dist 已构建（npm run build in runtime/）。
 */
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks, sleep } from './rig.mjs';

// dist → store/db.js 传递加载 better-sqlite3：ABI 不兼容即重 exec（必须最顶）
ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');
if (!existsSync(join(DIST, 'tools', 'pi-tool-catalog.js'))) {
  console.error('FAIL: runtime/dist/tools/pi-tool-catalog.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { OfficeFallbackRegistry } = await imp('server/office-fallback.js');
const { DelegationRuntime } = await imp('delegation/delegation-runtime.js');
const { DshPluginContext } = await imp('host/dsh/context.js');
const { DshBridgeError } = await imp('host/dsh/errors.js');
const { buildExec } = await imp('host/dsh/wire/translate.js');
const { McpToolProvider } = await imp('mcp/provider.js');
const { parseMcpConfig } = await imp('mcp/config.js');
const { PiToolCatalog } = await imp('tools/pi-tool-catalog.js');
const { registerExternalToolNames } = await imp('server/tool-allowlist.js');
const { PiDelegate } = await imp('delegate/pi-delegate.js');
// pi-ai faux 供应商（合成基座；probe-b2-a4 同款绝对路径导入——仓根解析不到
// runtime 的依赖树）
const piAi = await import(pathToFileURL(join(REPO, 'runtime', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js')).href);
const { createModels } = piAi;

const cleanups = [];
process.on('exit', () => { for (const fn of cleanups) { try { fn(); } catch { /* best effort */ } } });
const mkDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-s3-probe-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** 合成运行回合行（审批/追问归属的 fail-closed 前提；probe-b2-dsh 同款）。 */
function mkThreadWithRunningTurn(store, id, turnId = `turn_${id}`) {
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: turnId, thread_id: id, status: 'running' });
  return turnId;
}

// ===========================================================================
// 公共 rig：真 store/bus/gates/registry + 假 DSH 目录/执行臂 + 假 MCP provider
// ===========================================================================

const dataDir = mkDataDir();
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 1200 });
const userInputGate = new UserInputGate();
const officeFallback = new OfficeFallbackRegistry();
const approvalPolicy = 'on-request'; // asking 策略：park 面全程可观测
const APPROVAL_EVENTS = [];
bus.subscribeAll((_threadId, ev) => { APPROVAL_EVENTS.push(ev); });

// 假 DSH 目录/执行臂（真源形状=dshToolCatalogRecords/runPluginTool 投影）。
const DSH_TOOLS = [
  { name: 'dsh_mark_office', description: 'synthetic DSH tool marking office fallback eligibility', inputSchema: { type: 'object', properties: {} }, policy: 'auto' },
];
const dshExecLog = [];
const dshRunTool = async (toolName, args, jctx) => {
  dshExecLog.push({ toolName, args, jctx });
  if (toolName === 'dsh_mark_office') {
    officeFallback.mark(jctx.threadId, jctx.turnId, { reason: 'synthetic structural limitation', operation: 'edit' });
    return { module: 'juscite.bridge.synthetic', result: { marked: true } };
  }
  return { module: 'juscite.bridge.synthetic', result: { ran: true, tool: toolName } };
};

// 假 MCP provider（真 McpToolProvider + 脚本化 clientFactory；probe-61 姿态）。
const extToolListPhase1 = [
  { name: 'ext_tool', description: 'synthetic external tool', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } },
  // PIT #61 判定面：重试安全只信具名注解（readOnlyHint/idempotentHint 显式
  // true）；write_tool 无安全注解=不可证安全=失败即 MCP_WRITE_RESULT_UNKNOWN。
  { name: 'idem_tool', description: 'explicitly idempotent synthetic tool', inputSchema: { type: 'object', properties: {} }, annotations: { idempotentHint: true, readOnlyHint: false } },
  { name: 'write_tool', description: 'non-idempotent synthetic write', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false } },
];
const extToolListPhase2 = [
  ...extToolListPhase1,
  { name: 'ext_tool_late', description: 'settles late (catalog refresh)', inputSchema: { type: 'object', properties: {} } },
];
let clientListScript = extToolListPhase1;
const clientScript = new Map(); // clientInstance -> per-tool script table
const callCount = new Map(); // 全局工具调用计数（attempt 语义）
let clientCreations = 0;
let firstClient;
const mcpProvider = new McpToolProvider({
  config: parseMcpConfig({
    enabled: true,
    servers: { 'probe-srv': { transport: 'stdio', command: 'probe-s3-fake', args: [], timeoutMs: 5000 } },
  }),
  clientFactory: async () => {
    clientCreations += 1;
    // client#1 的 listTools 读当前脚本（R4 目录刷新面）；client#2+ 固定 phase2
    const listPhase = clientCreations === 1 ? () => clientListScript : () => extToolListPhase2;
    const table = new Map();
    const client = {
      listTools: async () => ({ tools: listPhase() }),
      callTool: async (params) => {
        const name = params.name;
        const n = (callCount.get(name) ?? 0) + 1;
        callCount.set(name, n);
        const fn = table.get(name);
        if (!fn) return { ok: true, tool: name, attempt: n };
        return fn(params.arguments ?? {}, n);
      },
      close: async () => { client.closed = true; },
    };
    clientScript.set(client, table);
    if (clientCreations === 1) firstClient = client;
    return client;
  },
  resolvePkulawFallbackToken: () => undefined,
});
await mcpProvider.startInitialization();

// Pi 工具目录（真 PiToolCatalog + 假 DSH 缝 + 假 MCP provider）。
const catalog = new PiToolCatalog({
  store,
  bus,
  approvalPolicy,
  gate,
  userInputGate,
  officeFallback,
  dshToolCatalogRecords: () => DSH_TOOLS,
  dshRunTool,
  mcp: mcpProvider,
});

const TURN = { threadId: 'thread_s3_main', turnId: 'turn_s3_main' };
mkThreadWithRunningTurn(store, TURN.threadId, TURN.turnId);
const OTHER_TURN = { threadId: 'thread_s3_other', turnId: 'turn_s3_other' };
mkThreadWithRunningTurn(store, OTHER_TURN.threadId, OTHER_TURN.turnId);
registerExternalToolNames(['dsh_mark_office']); // EXACT-NAME 名册（挂载期登记的进程内等价动作）

const turnCtx = (over = {}) => ({
  threadId: TURN.threadId,
  turnId: TURN.turnId,
  workspace: undefined,
  mode: 'agent',
  signal: new AbortController().signal,
  ...over,
});
const toolOf = async (name, over) => {
  const dir = await catalog.liveDirectory(turnCtx(over));
  const decl = dir.find((d) => d.name === name);
  if (!decl) throw new Error(`probe rig: tool ${name} not in directory: ${dir.map((d) => d.name).join(',')}`);
  return decl;
};

// ===========================================================================
// §1 入口归属/请求级目录
// ===========================================================================
console.log('== §1 入口归属与请求级目录 ==');
{
  const dir = await catalog.liveDirectory(turnCtx());
  const names = dir.map((d) => d.name);
  check('R1/three-sources', '三真源入册：静态族样本（get_goal/knowledge_writing_style）+ DSH 记录（dsh_mark_office）+ 外部目录条目（probe-srv/ext_tool 归一名）',
    names.includes('get_goal') && names.includes('knowledge_writing_style') && names.includes('dsh_mark_office')
      && names.some((n) => n.includes('ext_tool')),
    `total=${names.length} samples=${['get_goal', 'knowledge_writing_style', 'dsh_mark_office'].map((n) => names.includes(n))}`);
  check('R1b/office-gated-off', 'request_office_fallback 缺资格不广告（fail closed）', !names.includes('request_office_fallback'), `has=${names.includes('request_office_fallback')}`);

  // 冲突具名拒绝：DSH 撞静态名 → stderr 具名行 + 撞名者不声明
  const origWrite = process.stderr.write.bind(process.stderr);
  let stderrText = '';
  process.stderr.write = (chunk) => { stderrText += String(chunk); return true; };
  const savedDsh = DSH_TOOLS.slice();
  DSH_TOOLS.push({ name: 'get_goal', description: 'conflicting DSH duplicate', inputSchema: { type: 'object', properties: {} }, policy: 'auto' });
  const dirConflict = await catalog.liveDirectory(turnCtx());
  process.stderr.write = origWrite;
  DSH_TOOLS.length = 0; DSH_TOOLS.push(...savedDsh);
  const goalCount = dirConflict.filter((d) => d.name === 'get_goal').length;
  check('R2/conflict-named-refusal', '工具名冲突具名拒绝：get_goal 恰一份（静态保留）+ stderr 具名 conflict 行（DSH 撞名者不声明）',
    goalCount === 1 && stderrText.includes('name conflict') && stderrText.includes('get_goal') && stderrText.includes('DSH plugin'),
    `goalCount=${goalCount} stderrHasConflict=${stderrText.includes('name conflict')}`);

  // office fallback 资格门：本回合 mark → 本回合可见；另回合不可见
  officeFallback.mark(TURN.threadId, TURN.turnId, { reason: 'structural', operation: 'edit' });
  const dirOn = await catalog.liveDirectory(turnCtx());
  const dirOther = await catalog.liveDirectory(turnCtx({ threadId: OTHER_TURN.threadId, turnId: OTHER_TURN.turnId }));
  officeFallback.clear(TURN.threadId, TURN.turnId);
  const dirAfterClear = await catalog.liveDirectory(turnCtx());
  check('R3/office-gating-per-turn', 'office fallback 资格按（线程,回合）广告：本回合 mark 后在目录、另案回合不可见、清除后消失',
    dirOn.map((d) => d.name).includes('request_office_fallback')
      && !dirOther.map((d) => d.name).includes('request_office_fallback')
      && !dirAfterClear.map((d) => d.name).includes('request_office_fallback'),
    `on=${dirOn.map((d) => d.name).includes('request_office_fallback')} other=${dirOther.map((d) => d.name).includes('request_office_fallback')} cleared=${dirAfterClear.map((d) => d.name).includes('request_office_fallback')}`);

  // 目录随 MCP catalog 结算刷新（请求级真值）
  clientListScript = extToolListPhase2;
  await mcpProvider.refreshCatalog();
  const dirLate = await catalog.liveDirectory(turnCtx());
  check('R4/catalog-settlement-refresh', '目录随外部 catalog 结算逐请求刷新：refresh 后 ext_tool_late 入目录（结算前缺席）',
    !names.some((n) => n.includes('ext_tool_late')) && dirLate.map((d) => d.name).some((n) => n.includes('ext_tool_late')),
    `before=${names.some((n) => n.includes('ext_tool_late'))} after=${dirLate.map((d) => d.name).some((n) => n.includes('ext_tool_late'))}`);
}

// ===========================================================================
// §2 静态工具应用内执行：审批一次 / 显式回合归属 / A7 绑定
// ===========================================================================
console.log('== §2 工具运行与审批（现有链恰一次、显式回合归属） ==');
{
  // E1: auto 工具免 park 直行（进程内执行成功）
  const style = await toolOf('knowledge_writing_style');
  const styleResult = await style.execute('call_e1', { documentType: 'complaint' }, turnCtx().signal);
  const approvalsSoFar = () => APPROVAL_EVENTS.filter((e) => e.kind === 'approval_requested').length;
  const afterE1 = approvalsSoFar();
  check('E1/auto-no-park', 'auto 静态工具免 park 直行：进程内执行成功（instruction 在）且零审批 park',
    !styleResult.isError && styleResult.content.includes('instruction') && afterE1 === 0,
    `isError=${styleResult.isError} approvals=${afterE1}`);

  // E2: on-request 工具恰 park 一次；allow 后放行执行（执行面无 HTTP=具名
  // 连接/URL 错误，而非审批拒绝）；审批 entry 归属=显式绑定回合
  const before = approvalsSoFar();
  const goal = await toolOf('get_goal');
  const parkPromise = goal.execute('call_e2', {}, turnCtx().signal);
  await sleep(30);
  const asked = APPROVAL_EVENTS.filter((e) => e.kind === 'approval_requested').slice(before);
  check('E2a/park-once', 'on-request 静态工具恰 park 一次（审批事件 1 条）', asked.length === 1, `asked=${asked.length}`);
  const approvalId = asked[0]?.approvalId;
  const entry = gate.get(approvalId);
  check('E2b/explicit-turn-bound', '审批归属=显式绑定回合（entry.threadId/turnId 与回调绑定一致，非按名反查）',
    entry?.threadId === TURN.threadId && entry?.turnId === TURN.turnId,
    `entry=${JSON.stringify({ threadId: entry?.threadId, turnId: entry?.turnId })}`);
  gate.decide(approvalId, 'allow');
  const allowed = await parkPromise;
  const allowedText = String(allowed.content);
  check('E2c/allow-proceeds', 'allow 裁决后放行执行（探针无回环 HTTP=执行面连接错误，绝非审批拒绝）',
    allowed.isError === true && !allowedText.includes('not approved'),
    allowedText.slice(0, 120));

  // E3: deny 具名 isError、不执行
  const memDelete = await toolOf('memory_delete');
  const denyPromise = memDelete.execute('call_e3', { id: 'mem_x' }, turnCtx().signal);
  await sleep(30);
  const denyAsked = APPROVAL_EVENTS.filter((e) => e.kind === 'approval_requested').at(-1);
  gate.decide(denyAsked.approvalId, 'deny');
  const denied = await denyPromise;
  check('E3/deny-named-no-run', 'deny=具名 isError（not approved），工具未执行',
    denied.isError === true && String(denied.content).includes('not approved (deny)'),
    String(denied.content).slice(0, 140));

  // E4: 显式回合非 running → 具名拒绝、零 park
  store.createThread({ id: 'thread_s3_dead', title: 'dead', status: 'idle', mode: 'agent' });
  store.createTurn({ id: 'turn_s3_dead', thread_id: 'thread_s3_dead', status: 'aborted' });
  const goal2 = await toolOf('get_goal', { threadId: 'thread_s3_dead', turnId: 'turn_s3_dead' });
  const beforeDead = approvalsSoFar();
  const deadResult = await goal2.execute('call_e4', {}, turnCtx({ threadId: 'thread_s3_dead', turnId: 'turn_s3_dead' }).signal);
  check('E4/wrong-turn-named', '已终止回合、无可重放回执=具名 tool_result_unknown 且零 park',
    deadResult.isError === true && JSON.parse(deadResult.content).error === 'tool_result_unknown: the owning turn is terminal and no replay receipt is retained'
      && approvalsSoFar() === beforeDead,
    String(deadResult.content).slice(0, 140));

  // E5: user_input 直驱 A7 gate（绑定回合；submitted/cancelled 两口径）
  const userInputTool = await toolOf('user_input');
  const askPromise = userInputTool.execute('call_e5', { prompt: '选一个', questions: [{ question: '哪个？', options: [{ label: '甲' }, { label: '乙' }] }] }, turnCtx().signal);
  await sleep(30);
  const askedEv = APPROVAL_EVENTS.filter((e) => e.kind === 'user_input_requested').at(-1);
  const pendingInput = askedEv?.inputId;
  const pendingTurn = userInputGate.get(pendingInput)?.turnId;
  userInputGate.resolve(pendingInput, { status: 'submitted', answers: [{ id: askedEv.questions?.[0]?.id ?? 'q1', label: '甲', value: '甲' }] });
  const askOut = await askPromise;
  check('E5a/user-input-bound', 'user_input 经 A7 gate 绑定显式回合（entry.turnId=绑定回合）且回答以工具输出回流',
    pendingTurn === TURN.turnId && !askOut.isError && String(askOut.content).includes('甲'),
    `turn=${pendingTurn} out=${String(askOut.content).slice(0, 100)}`);
  const cancelPromise = userInputTool.execute('call_e5b', { prompt: '再问' }, turnCtx().signal);
  await sleep(30);
  const cancelEv = APPROVAL_EVENTS.filter((e) => e.kind === 'user_input_requested').at(-1);
  userInputGate.resolve(cancelEv.inputId, { status: 'cancelled' });
  const cancelOut = await cancelPromise;
  check('E5b/user-input-cancelled-isError', 'cancelled 追问=isError 工具输出（回合不悬挂，stdio 面同语义）',
    cancelOut.isError === true && String(cancelOut.content).includes('cancelled'),
    String(cancelOut.content).slice(0, 100));
}

// ===========================================================================
// §3 异步隔离（DshPluginContext AsyncLocalStorage）
// ===========================================================================
console.log('== §3 异步隔离（ALS callScope） ==');
{
  const ctx = new DshPluginContext({
    pluginId: 'juscite.bridge.s3-probe',
    inject: ['approval'],
    bus,
    services: {
      toolsRegister: () => () => {},
      guardRegister: () => () => {},
      approvalRequest: async (req) => ({ threadId: req.threadId, outcome: 'allowed-once' }),
      questionsAsk: async () => ({ answers: [] }),
      questionsAskTimed: async () => ({}),
      attachmentsPut: undefined,
      attachmentsGetMeta: undefined,
      attachmentsReadContent: undefined,
      webServerRegister: () => () => {},
      connectionFetchRegister: () => () => {},
      connectionRequestRejection: () => undefined,
      storageDomainOpen: async () => { throw new Error('unused'); },
      workingDirectoryGet: () => '/tmp',
      workingDirectoryEnsure: async () => '/tmp',
      workingDirectorySet: async () => '/tmp',
    },
    collectDisposer: () => {},
    registerWaterfall: () => () => {},
    registerCommand: () => () => {},
    audit: () => {},
  });
  // A1: 并发作用域互不串线（跨 await 各持 ALS store）
  let readA;
  let readB;
  const scopeA = ctx.runInCallScope({ threadId: 'thread_A', callId: 'call_A' }, async () => {
    readA = () => ctx.currentCall()?.threadId;
    await sleep(20); // B 在此窗内进入/退出
    return readA();
  });
  const scopeB = ctx.runInCallScope({ threadId: 'thread_B', callId: 'call_B' }, async () => {
    readB = () => ctx.currentCall()?.threadId;
    await sleep(5);
    return readB();
  });
  const [a, b] = await Promise.all([scopeA, scopeB]);
  check('A1/concurrent-scopes-isolated', '并发 ALS 作用域互不串线：A/B 跨 await 各读各的线程归属（单值 callScope 旧缺陷=互覆）',
    a === 'thread_A' && b === 'thread_B', `a=${a} b=${b}`);

  // A2: 派生异步回调（run 内调度的 timer 继承 ALS store）在调用结算后读
  // store → 具名拒绝（closed 资格标志；run 外无 store=undefined 是 ALS 语义）
  let lateErr = null;
  let lateFire;
  const latePromise = new Promise((resolve) => { lateFire = resolve; });
  await ctx.runInCallScope({ threadId: 'thread_C', callId: 'call_C' }, async () => {
    // timer 保持 referenced（unref 会让事件循环提前收口=探针悬挂）；run 内
    // 调度 → 继承 ALS store，25ms 后（run 已退出、资格已关闭）触发迟到读
    setTimeout(() => {
      try { ctx.currentCall(); } catch (err) { lateErr = err; }
      lateFire();
    }, 25);
    await sleep(1);
  });
  await latePromise;
  check('A2/late-callback-named-refused', '派生异步回调在调用结算后读作用域=具名 bridge_call_scope_closed（迟到审批/提问/写入/进度入口先核对存活调用）',
    lateErr instanceof DshBridgeError && lateErr.code === 'bridge_call_scope_closed',
    `${lateErr?.code ?? String(lateErr)}`);

  // A3: 插件显式 thread 与作用域冲突 → 具名拒绝（作用域内）
  await ctx.runInCallScope({ threadId: 'thread_A', callId: 'call_D' }, async () => {
    let conflictErr = null;
    try { await ctx.face.approval.request({ threadId: 'thread_B', tool: 'x' }); } catch (err) { conflictErr = err; }
    check('A3/explicit-thread-conflict', '插件显式 approval thread 与作用域线程冲突=具名拒绝（不静默改写归属）',
      conflictErr instanceof DshBridgeError && String(conflictErr.message).includes('conflicts with the tool-call scope'),
      String(conflictErr?.message ?? 'no error').slice(0, 160));
  });
  // A3b: 脱离工具调用的独立入口（无作用域）→ 具名拒绝（现有权限规则保持）
  let outOfScopeErr = null;
  try { await ctx.face.approval.request({ tool: 'y' }); } catch (err) { outOfScopeErr = err; }
  check('A3b/no-scope-named', '无作用域的 approval.request=具名拒绝（独立管理入口沿现有权限规则）',
    outOfScopeErr instanceof DshBridgeError && String(outOfScopeErr.message).includes('no thread ownership'),
    String(outOfScopeErr?.message ?? 'no error').slice(0, 160));
}

// ===========================================================================
// §4 取消贯通（信号合并 / 绑定传递 / 准入具名拒绝）
// ===========================================================================
console.log('== §4 取消贯通 ==');
{
  // C1: buildExec 信号合并
  const controller = new AbortController();
  const exec = buildExec('t', {}, { signal: controller.signal, callId: 'c1', threadId: 'th' });
  check('C1a/merge-live', 'buildExec 消费合并信号（回合信号在场=exec.signal 随动）', exec.signal.aborted === false, `aborted=${exec.signal.aborted}`);
  controller.abort();
  check('C1b/merge-aborts', '回合中止 → exec.signal 立即中止（AbortSignal.any 合并）', exec.signal.aborted === true, `aborted=${exec.signal.aborted}`);
  const bare = buildExec('t', {}, {});
  check('C1c/no-parent-unchanged', '无回合信号=独立信号（旧 stdio 调用者零变化）', bare.signal.aborted === false, `aborted=${bare.signal.aborted}`);

  // C2: Pi 目录 DSH 臂绑定信号传递（宿主接口绑定）
  for (const source of ['call','turn','turn-only']) {
    const turn = new AbortController(), call = new AbortController();
    const id = 'call_c2_' + source;
    await (await toolOf('dsh_mark_office',{signal:turn.signal})).execute(id,{},source === 'turn-only' ? undefined : call.signal);
    const logged = dshExecLog.at(-1)?.jctx;
    const signal = logged?.signal;
    const live = signal?.aborted === false;
    const reason = new Error('cancel_' + source);
    (source === 'call' ? call : turn).abort(reason);
    check('C2/dsh-arm-signal-bound/' + source, 'DSH 工具随调用与回合取消，中止原因与执行身份一致',
      logged?.callId === id && logged.turnId === TURN.turnId && live && signal.aborted && signal.reason === reason &&
      !(source === 'call' ? turn : call).signal.aborted && (source !== 'turn-only' || signal === turn.signal),
      `aborted=${signal?.aborted} callId=${logged?.callId}`);
  }

  // C3: 取消后准入具名拒绝（零 park 零执行）
  const abortController = new AbortController();
  abortController.abort();
  const abortedCtx = turnCtx({ signal: abortController.signal });
  const before = APPROVAL_EVENTS.filter((e) => e.kind === 'approval_requested').length;
  const goalAborted = await toolOf('get_goal', { signal: abortController.signal });
  const r = await goalAborted.execute('call_c3', {}, abortedCtx.signal);
  check('C3/cancelled-admission-named', '取消后调用准入=具名 isError（cancelled before execution）且零 park（未开始的工具保持未执行）',
    r.isError === true && String(r.content).includes('cancelled before execution')
      && APPROVAL_EVENTS.filter((e) => e.kind === 'approval_requested').length === before,
    String(r.content).slice(0, 130));
}

// ===========================================================================
// §5 外部连接隔离（single-flight 重连 / 在途写终态）
// ===========================================================================
console.log('== §5 外部连接隔离 ==');
{
  const TRANSIENT = 'synthetic transient connection drop (s3)';
  // client#1 脚本：idem_tool 瞬断（幂等注解工具；listTools 注解缺省——
  // replaySafe 判定读 record.annotations，M2 用显式注解工具另验）
  clientScript.get(firstClient).set('idem_tool', async () => { throw new Error(TRANSIENT); });

  // M1: 并发两条幂等读失败 → single-flight 共享一次重连（恰一次换 client）
  const creationsBeforeM1 = clientCreations;
  const p1 = mcpProvider.callTool('probe-srv/idem_tool', {}).then((v) => ({ kind: 'result', v }), (e) => ({ kind: 'error', message: String(e?.message ?? e) }));
  const p2 = mcpProvider.callTool('probe-srv/idem_tool', {}).then((v) => ({ kind: 'result', v }), (e) => ({ kind: 'error', message: String(e?.message ?? e) }));
  const r1 = await p1;
  const r2 = await p2;
  const okCount = [r1, r2].filter((x) => x.kind === 'result' && x.v?.ok === true).length;
  check('M1/reconnect-single-flight', '同 server 失败重连 single-flight：并发幂等读共享同一次重连（client 创建恰 +1=一次重连，旧 client 关闭）且双双新代成功',
    clientCreations === creationsBeforeM1 + 1 && okCount === 2 && firstClient.closed === true,
    `creations=${creationsBeforeM1}->${clientCreations} ok=${okCount} oldClosed=${firstClient.closed}`);

  // M2: 旧代在途写排水后有未知终态（具名），读重试不无记录掐断在途写
  const client2 = [...clientScript.keys()].at(-1);
  let releaseWrite;
  const writeGate = new Promise((resolve) => { releaseWrite = resolve; });
  clientScript.get(client2).set('write_tool', async () => {
    await writeGate; // 在途写：挂起至显式放行（真实提交后断连形态）
    throw new Error('synthetic drop AFTER write committed (s3)');
  });
  clientScript.get(client2).set('idem_tool', async () => { throw new Error(TRANSIENT); }); // client#2 的读首试失败→重连
  const writeP = mcpProvider.callTool('probe-srv/write_tool', {}).then((v) => ({ kind: 'result', v }), (e) => ({ kind: 'error', message: String(e?.message ?? e) }));
  await sleep(40); // write 挂进 client#2 代在途集
  const creationsBeforeRead = clientCreations;
  const readP = mcpProvider.callTool('probe-srv/idem_tool', {}).then((v) => ({ kind: 'result', v }), (e) => ({ kind: 'error', message: String(e?.message ?? e) }));
  await sleep(120); // 读失败 → 重连发起 → 排水等待在途写
  releaseWrite(); // 写放行：断连 → 非幂等 → MCP_WRITE_RESULT_UNKNOWN；排水完成 → client#3
  const writeOut = await writeP;
  const readOut = await readP;
  check('M2/inflight-write-terminal', '旧代在途写排水等待后有真实或未知终态：非幂等写失败=具名 MCP_WRITE_RESULT_UNKNOWN（绝不悬挂），读重试在新代成功',
    writeOut.kind === 'error' && writeOut.message.includes('MCP_WRITE_RESULT_UNKNOWN')
      && readOut.kind === 'result' && readOut.v?.ok === true
      && clientCreations === creationsBeforeRead + 1,
    `write=${writeOut.kind}:${String(writeOut.message).slice(0, 50)} read=${readOut.kind} creations=${creationsBeforeRead}->${clientCreations}`);
}

// ===========================================================================
// §6 召集子任务（DelegationRuntime 额度预留 / 去重 / 父取消收尾）
// ===========================================================================
console.log('== §6 召集子任务 ==');
{
  const delegDataDir = mkDataDir();
  const delegStore = openStore(delegDataDir);
  const delegBus = new EventBus(delegStore);
  const parentThreadId = 'thread_s3_parent';
  let parentTurnId = 'turn_s3_parent';
  delegStore.createThread({ id: parentThreadId, title: 'parent', status: 'idle', mode: 'agent', workspace: delegDataDir });
  delegStore.createTurn({ id: parentTurnId, thread_id: parentThreadId, status: 'running' });
  const fakeTurns = {
    startTurn: (childThreadId) => {
      delegStore.createTurn({ id: `childturn_${childThreadId}`, thread_id: childThreadId, status: 'running' });
      return { turnId: `childturn_${childThreadId}` };
    },
    interruptTurn: (_threadId, turnId) => { delegStore.updateTurn(turnId, { status: 'aborted' }); },
  };
  const delegation = new DelegationRuntime({
    store: delegStore, bus: delegBus, turns: fakeTurns,
    config: { enabled: true, maxParallel: 1, maxChildRuns: 8 },
    dataDir: delegDataDir,
  });
  const run = (callId) => delegation.runChild({
    parentThreadId, parentTurnId, callId, prompt: `child task ${callId}`, label: callId,
  }).then((v) => ({ kind: 'record', v }), (e) => ({ kind: 'error', code: e?.code, message: String(e?.message ?? e) }));

  // D1: 额度首次 await 前预留——p1/p2 同一 tick 发起：p1 的同步段（预算检查
  // →active+=1）先于其首个 await 执行完毕，p2 同 tick 即见 active=1 具名拒绝
  // （旧序=p1 在 fileStore.list/upsert 两次 await 之后才 +1，同 tick p2 漏闸）
  const p1 = run('call_d1');
  const p2 = run('call_d2');
  const out2 = await p2;
  check('D1/slot-reserved-before-await', '并发额度首次 await 前预留：p1 同 tick 在途时 p2=具名 parallel budget 拒绝（409 conflict；旧窗口=双过闸）',
    out2.kind === 'error' && out2.code === 'conflict' && out2.message.includes('parallel budget exhausted'),
    `${out2.kind}:${out2.code}:${out2.message.slice(0, 80)}`);

  // D2: 同（父回合,调用键）去重——running 记录幂等返回原 run（先等 p1 完成
  // 首段 await 落账入 callIndex：upsert→callIndex.set 在 p1 首两个 await 之后）
  await sleep(60);
  const dedupeOut = await run('call_d1');
  const diag = await delegation.diagnostics(parentThreadId);
  check('D2/same-key-dedupe', '（父回合×工具调用键）去重：同键 running 幂等返回原 run（不派生重复子任务；childRuns 恒 1）',
    dedupeOut.kind === 'record' && diag.childRuns.length === 1 && dedupeOut.v.id === diag.childRuns[0]?.id,
    `runs=${diag.childRuns.length} id=${dedupeOut.v?.id}`);

  // D3: 父取消收尾子回合+文件账+额度归还
  delegStore.updateTurn(parentTurnId, { status: 'aborted' });
  const final1 = await p1;
  const diagAfter = await delegation.diagnostics(parentThreadId);
  const childTurn = delegStore.getTurn(final1.v?.childTurnId ?? '');
  check('D3/parent-cancel-converges', '父取消收尾：子回合 aborted、文件账 status=aborted（父回合与工具调用键归档）',
    final1.kind === 'record' && final1.v.status === 'aborted' && childTurn?.status === 'aborted'
      && diagAfter.childRuns[0]?.status === 'aborted',
    `record=${final1.v?.status} childTurn=${childTurn?.status} ledger=${diagAfter.childRuns[0]?.status}`);
  parentTurnId = 'turn_s3_reclaim';
  delegStore.createTurn({ id: parentTurnId, thread_id: parentThreadId, status: 'running' });
  const reclaiming = run('call_d3');
  while (!delegation.childOfCall('call_d3', parentTurnId) && (await delegation.diagnostics(parentThreadId)).active) await sleep(10);
  delegStore.updateTurn(parentTurnId, { status: 'aborted' });
  const reclaim = await reclaiming;
  check('D3b/quota-returned', '失败路线额度归还：收尾后新 run 可入（不再具名 parallel 拒绝）',
    reclaim.kind === 'record', `${reclaim.kind}:${String(reclaim.message ?? '').slice(0, 60)}`);
}

// ===========================================================================
// §7 请求级目录刷新（PiDelegate prepareNextTurnWithContext + faux provider）
// ===========================================================================
console.log('== §7 请求级目录逐请求刷新 ==');
{
  // 独立合成回合（§4 C2 的 dsh_mark_office 已为主回合标记过资格——本节用新
  // 回合验证「首请求不广告 → 标记 → 下一请求声明」的完整时序）
  const PI_TURN = { threadId: 'thread_s3_pi', turnId: 'turn_s3_pi' };
  mkThreadWithRunningTurn(store, PI_TURN.threadId, PI_TURN.turnId);
  const MODEL_ID = 'probe-s3-model';
  const faux = piAi.fauxProvider({ models: [{ id: MODEL_ID, name: 'ProbeS3' }] });
  const fauxModels = createModels();
  fauxModels.setProvider(faux.provider);
  const capturedRequests = [];
  const bundle = {
    catalogModels: fauxModels.getModels(),
    ensureModels: async () => fauxModels,
    streamFn: (model, context, options) => {
      capturedRequests.push(context);
      return fauxModels.streamSimple(model, context, options);
    },
    providerId: 'faux',
    setOutboundGate: () => {},
  };
  // 脚本：请求 1 → dsh_mark_office 工具调用（执行=DSH 臂标记 office 资格）；
  // prepareNextTurnWithContext 刷新 → 请求 2 声明 request_office_fallback；
  // 请求 2 → 纯文本收尾。
  faux.appendResponses([
    piAi.fauxAssistantMessage([piAi.fauxToolCall('dsh_mark_office', {})], { stopReason: 'toolUse' }),
    piAi.fauxAssistantMessage('资格已标记，目录已刷新。', { stopReason: 'stop' }),
  ]);
  const delegate = new PiDelegate(bundle, {
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: MODEL_ID, endpointFormat: 'chat_completions' },
    modelCatalog: { primary: MODEL_ID, pro: MODEL_ID, flash: MODEL_ID, entries: [MODEL_ID] },
    approvalGate: gate,
    userInputGate,
    delegation: { childOfCall: () => undefined },
    toolDirectory: (turn) => catalog.liveDirectory(turn),
    officeFallback,
  });
  const events = [];
  const turnSignal = new AbortController();
  await delegate.execute({
    threadId: PI_TURN.threadId,
    turnId: PI_TURN.turnId,
    prompt: '标记资格并继续',
    approvalPolicy,
    emit: (kind, fields, itemId) => { events.push({ kind, fields, itemId }); },
    createItem: (item) => item,
    signal: turnSignal.signal,
  });
  const sysOf = (i) => JSON.stringify((capturedRequests[i]?.messages ?? []).filter((m) => m.role === 'system'));
  const inReq1 = sysOf(0).includes('request_office_fallback');
  const inReq2 = capturedRequests.length > 1 ? sysOf(1).includes('request_office_fallback') : false;
  const dshRan = dshExecLog.some((e) => e.toolName === 'dsh_mark_office' && e.jctx.threadId === PI_TURN.threadId);
  check('P1/request-level-refresh', '请求级目录刷新：首请求不广告 office fallback → DSH 工具标记结构性资格 → 下一请求 transcript 声明 request_office_fallback（可见目录/执行入口/诊断同权威）',
    dshRan && capturedRequests.length >= 2 && !inReq1 && inReq2,
    `requests=${capturedRequests.length} req1=${inReq1} req2=${inReq2} dshRan=${dshRan}`);
  const dirAfterTurn = await catalog.liveDirectory(turnCtx({ threadId: PI_TURN.threadId, turnId: PI_TURN.turnId }));
  check('P1b/cleared-on-turn-end', '回合终态清除资格（officeFallback.clear 于 execute finally）：回合后目录不再广告',
    !dirAfterTurn.map((d) => d.name).includes('request_office_fallback'),
    `has=${dirAfterTurn.map((d) => d.name).includes('request_office_fallback')}`);
}

// ===========================================================================
// §8 旧核投影残点（§6.1 行2-3 源码钉）
// ===========================================================================
console.log('== §8 旧核投影残点核查 ==');
{
  // S3 面断言=零旧核**实装导入**（退役四模块的 import 行）：SSE/审批回复/
  // 追问/prompt/撤销链全部 runtime 自有面（EventBus/ApprovalGate/
  // UserInputGate/PiDelegate），不留双轨。KernelSessionOps（http-server
  // fork/compact 兼容面）=§6.1 行3 明确归 S4.2，不在本断言面；陈旧注释词
  // （如 OpenCodeDelegate 字样）非投影不属断言面。
  const retiredModuleRe = /(from\s+'[^']*(opencode-client|opencode-runtime|opencode-delegate|codex-delegate)\.js')|("[^"]*(opencode-client|opencode-runtime|opencode-delegate|codex-delegate)\.js")/g;
  const faces = ['runtime/src/server/mcp-face.ts', 'runtime/src/server/http-server.ts', 'runtime/src/cli/serve-entry.ts', 'runtime/src/server/model-face.ts'];
  const hits = [];
  for (const rel of faces) {
    const src = readFileSync(join(REPO, rel), 'utf8');
    const found = src.match(retiredModuleRe);
    if (found) hits.push(`${rel}:${found.join('|')}`);
  }
  check('S/no-old-core-projection', 'mcp-face/http-server/serve-entry/model-face 源码零旧核实装导入（SSE/审批回复/追问/prompt/撤销链=runtime 自有面，不留双轨）',
    hits.length === 0, hits.join(', ') || 'clean');
}

const exitCode = finish('probe-s3-serialized-tools');
process.exit(exitCode);
