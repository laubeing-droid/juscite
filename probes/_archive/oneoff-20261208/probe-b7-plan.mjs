#!/usr/bin/env node
/**
 * probe-b7-plan - B7「A9 计划模式」固化守卫（2026-11-16）。
 *
 * 依据：feature-checklist §A9「plan mode、create_plan 工具、guiPlan、
 *       .juscitesdd/plan 持久化」；ROADMAP B7 行 + DoD「create_plan →
 *       guiPlan 渲染 → .juscitesdd/plan 落盘实测」；逐工具形状纪律同
 *       audit named-caliber-1.md §B1『全量目标深度』（A9 无专章，同型适用）。
 *
 * 技术储备原型语义锚点（只读审读，逻辑改写非复制）：
 *   - shared/gui-plan.js：GUI_PLAN_RELATIVE_DIR='.juscitesdd/plan'+legacy
 *     '.deepseekgui/plan'、isGuiPlan(Relative|Current)RelativePath、
 *     buildGuiPlanId（workspace:小写相对路径）、nextAvailablePlanRelativePath
 *     （首个撞名吃 -2 后缀，50 次后时间戳兜底）；
 *   - contracts/turns.js：TurnSchema mode?:'agent'|'plan'（per-turn override）、
 *     guiPlan?:GuiPlanContextSchema{operation,workspaceRoot,relativePath,
 *     planId,sourceRequest?,title?}（relativePath 必须是 .juscitesdd/plan 直下
 *     .md，legacy 双目录收）；StartTurnRequest 同字段；
 *   - adapters/tool/create-plan-tool.js：isPlanToolContextActive（guiPlan 或
 *     threadMode==='plan'）→模式门；resolveReservedTarget（operation/workspace/
 *     相对路径/显式 plan_id/plan_relative_path 五重 parity；legacy 路径只可
 *     refine）；resolveFreeFormTarget（显式路径收窄 + nextAvailable 分配）；
 *     原子写（sibling temp+rename）；输出 {summary,plan_id,workspace_root,
 *     relative_path,absolute_path,source_request,title,operation,saved_at,
 *     content_hash(sha256 前 16),byte_size}；
 *   - loop/agent-loop.js PLAN_MODE_INSTRUCTION：计划模式指导块（逐字原文）。
 *
 * 渲染端实读点（打包壳 out/renderer/assets/AppShell-CPumORKe.js，只读）：
 *   isPlanItem(item)=toolName==='create_plan' 或 tool_result 输出含
 *   {plan_id,relative_path,workspace_root,operation}；extractPlanMetadata 从
 *   tool_result.output/tool_call.arguments 抽 plan 面板字段。本探针内嵌两函数
 *   逐字复刻作断言——delegate 发裸名工具 item 才喂得饱这条读链。
 *
 * 守卫面：
 *   A. 静态接线：具名放行表（裸名+自家前缀）/policy face（B2 审批门）/上下文
 *      梯子/restrictedTools/共享计划契约助手（双目录+穿越拒绝+撞名分配）。
 *   B. 真实端到端（in-process runtime face + 真 mcp-server.js stdio 子进程 +
 *      假内核 client）：plan 线程 create_plan draft → 输出逐字段 → .juscitesdd/
 *      plan 落盘字节全等实测 → refine 撞名 -2 → agent 线程模式门拒绝 →
 *      渲染端读链（裸名 item + extractPlanMetadata 全字段）。
 *   C. 保留上下文 parity（turn.guiPlan）：写死保留路径/plan_id 继承/
 *      sourceRequest/title 回退；operation/id/路径/工作区四处失配具名拒绝；
 *      legacy .deepseekgui/plan draft 拒、refine 收。
 *   D. 对话内计划态：PLAN_MODE_INSTRUCTION 注入（plan 线程/turn override 有、
 *      agent 无）；turn 行 mode/gui_plan 落盘（HTTP 面 echo + 重开库跨进程
 *      持久化实测）；guiPlan/mode 畸形 → 400 validation_error。
 *   E. policy 字段接 B2 审批门（真 MCP 子进程）：auto→whitelist-fallback 直接
 *      跑；untrusted→approval_requested 卡片→deny=具名 isError 零落盘→
 *      allow=放行落盘。
 *   F. plan-linked todos 落盘：todos POST source{kind:'plan'} → 持久化+回读。
 *   G. spawned runtime（真 serve-entry + stub delegate）：POST threads
 *      mode=plan + POST turns guiPlan → turn 行 echo（真 HTTP 面）。
 *
 * 全程零外网零模型配额（假内核 client 手工收敛父交换）。端口占用等 3 秒重试。
 *
 * Usage: node probes/probe-b7-plan.mjs
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, openSse, parseFrames, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b7-plan-'));
const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', false, MCP_ENTRY);
  process.exit(finish('probe-b7-plan'));
}
check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', true, MCP_ENTRY);

const CALL_TOOL = 'create_plan';
const PLAN_MD = '# 诉讼时效补正计划\n\n## 摘要\n\n- [ ] 核对起诉状送达回证\n- [ ] 计算三年时效起算点\n\n## 实施步骤\n\n1. 调卷\n2. 起草';

/** 打包壳 AppShell isPlanItem/extractPlanMetadata 的逐字复刻（渲染端实读点）：
 * 计划面板只吃裸名 create_plan item 与形状齐全的输出对象。 */
function isPlanItem(item) {
  if (item.toolName === 'create_plan') return true;
  if (item.kind === 'tool_result' && isPlanOutput(item.output)) return true;
  return false;
}
function isPlanOutput(output) {
  if (!output || typeof output !== 'object') return false;
  const candidate = output;
  return typeof candidate.plan_id === 'string' && typeof candidate.relative_path === 'string' && typeof candidate.workspace_root === 'string' && (candidate.operation === 'draft' || candidate.operation === 'refine');
}
function extractPlanMetadata(item) {
  const source = item.kind === 'tool_result' ? item.output : item.arguments;
  if (!source || typeof source !== 'object') return null;
  const candidate = source;
  const plan = {};
  if (typeof candidate.plan_id === 'string') plan.plan_id = candidate.plan_id;
  if (typeof candidate.workspace_root === 'string') plan.workspace_root = candidate.workspace_root;
  if (typeof candidate.relative_path === 'string') plan.relative_path = candidate.relative_path;
  if (typeof candidate.absolute_path === 'string') plan.absolute_path = candidate.absolute_path;
  if (typeof candidate.source_request === 'string') plan.source_request = candidate.source_request;
  if (typeof candidate.title === 'string') plan.title = candidate.title;
  if (candidate.operation === 'draft' || candidate.operation === 'refine') {
    plan.operation = candidate.operation;
  }
  if (typeof candidate.saved_at === 'string') plan.saved_at = candidate.saved_at;
  if (typeof candidate.content_hash === 'string') plan.content_hash = candidate.content_hash;
  if (typeof candidate.byte_size === 'number') plan.byte_size = candidate.byte_size;
  if (item.kind === 'tool_result' && item.isError) {
    plan.error = typeof candidate.error === 'string' ? candidate.error : 'create_plan failed';
  }
  return Object.keys(plan).length > 0 ? plan : null;
}

// ===========================================================================
// A. 静态接线（allow-list / policy face / 上下文梯子 / 计划契约助手）
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  const gui = await imp('server/gui-tools.js');
  const plan = await imp('shared/gui-plan.js');

  check('A1', 'create_plan 同步进具名放行表（裸名 + juscite-gui_ 前缀均放行；B3 纪律：注册与放行不漂移）',
    allow.isAllowedToolId(CALL_TOOL) === true && allow.isAllowedToolId(`juscite-gui_${CALL_TOOL}`) === true
    && allow.isAllowedBareName(CALL_TOOL) === true,
    `bare=${allow.isAllowedToolId(CALL_TOOL)} prefixed=${allow.isAllowedToolId(`juscite-gui_${CALL_TOOL}`)}`);

  check('A2', 'policy 字段接 B2 审批门：create_plan（on-request）在 asking 策略挂门（approval-gate）、非 asking 策略兜底放行（whitelist-fallback）',
    allow.toolPolicyFace(CALL_TOOL, 'on-request') === 'approval-gate'
    && allow.toolPolicyFace(CALL_TOOL, 'suggest') === 'approval-gate'
    && allow.toolPolicyFace(CALL_TOOL, 'untrusted') === 'approval-gate'
    && allow.toolPolicyFace(`juscite-gui_${CALL_TOOL}`, 'auto') === 'whitelist-fallback',
    `on-request=${allow.toolPolicyFace(CALL_TOOL, 'on-request')} auto=${allow.toolPolicyFace(CALL_TOOL, 'auto')}`);

  check('A3', '上下文梯子收录：mcpContextToolNameOf 裸名与自家前缀名都解析到 create_plan（gui-tool-context 供给 thread/turn/callId/guiPlan）',
    gui.mcpContextToolNameOf(CALL_TOOL) === CALL_TOOL && gui.mcpContextToolNameOf(`juscite-gui_${CALL_TOOL}`) === CALL_TOOL
    && (gui.GUI_TOOL_NAMES ?? []).includes(CALL_TOOL),
    `bare=${gui.mcpContextToolNameOf(CALL_TOOL)} prefixed=${gui.mcpContextToolNameOf(`juscite-gui_${CALL_TOOL}`)}`);

  check('A4', '共享计划契约助手（shared/gui-plan.ts）：双目录收（.juscitesdd/plan + legacy .deepseekgui/plan）、穿越/嵌套/非 md 拒、planId=workspace:小写相对路径',
    plan.GUI_PLAN_RELATIVE_DIR === '.juscitesdd/plan'
    && plan.isGuiPlanRelativePath('.juscitesdd/plan/a.md') === true
    && plan.isGuiPlanRelativePath('.deepseekgui/plan/legacy.md') === true
    && plan.isGuiPlanRelativePath('.juscitesdd/plan/../evil.md') === false
    && plan.isGuiPlanRelativePath('.juscitesdd/plan/sub/a.md') === false
    && plan.isGuiPlanRelativePath('.juscitesdd/plan/a.txt') === false
    && plan.isGuiPlanRelativePath('other/a.md') === false
    && plan.isGuiPlanCurrentRelativePath('.deepseekgui/plan/legacy.md') === false
    && plan.buildGuiPlanId('D:\\Works\\案卷', '.juscitesdd/Plan/A.md') === 'D:/Works/案卷:.juscitesdd/plan/a.md',
    `legacy=${plan.isGuiPlanRelativePath('.deepseekgui/plan/legacy.md')} traversal=${plan.isGuiPlanRelativePath('.juscitesdd/plan/../evil.md')}`);

  check('A5', '撞名分配（技术储备原型 nextAvailablePlanRelativePath）：首个无后缀、首个撞名吃 -2、50 次后时间戳兜底',
    plan.nextAvailablePlanRelativePath('feat', []) === '.juscitesdd/plan/feat.md'
    && plan.nextAvailablePlanRelativePath('feat', ['.juscitesdd/plan/feat.md']) === '.juscitesdd/plan/feat-2.md'
    && plan.nextAvailablePlanRelativePath('feat', Array.from({ length: 60 }, (_, i) => `.juscitesdd/plan/feat${i > 0 ? `-${i + 1}` : ''}.md`)).includes('-17'),
    JSON.stringify([plan.nextAvailablePlanRelativePath('feat', []), plan.nextAvailablePlanRelativePath('feat', ['.juscitesdd/plan/feat.md'])]));

  check('A6', 'guiPlan 上下文校验（技术储备原型 GuiPlanContextSchema 口径）：畸形 operation/空 workspaceRoot/穿越 relativePath/缺 planId 各出 issue',
    plan.validateGuiPlanContext({ operation: 'draft', workspaceRoot: 'D:\\w', relativePath: '.juscitesdd/plan/a.md', planId: 'p1' }).ok === true
    && plan.validateGuiPlanContext({ operation: 'ship', workspaceRoot: 'D:\\w', relativePath: '.juscitesdd/plan/a.md', planId: 'p1' }).issues?.some((s) => s.includes('operation')) === true
    && plan.validateGuiPlanContext({ operation: 'draft', relativePath: '.juscitesdd/plan/a.md', planId: 'p1' }).issues?.some((s) => s.includes('workspaceRoot')) === true
    && plan.validateGuiPlanContext({ operation: 'draft', workspaceRoot: 'D:\\w', relativePath: '../evil.md', planId: 'p1' }).issues?.some((s) => s.includes('relativePath')) === true
    && plan.validateGuiPlanContext({ operation: 'draft', workspaceRoot: 'D:\\w', relativePath: '.juscitesdd/plan/a.md' }).issues?.some((s) => s.includes('planId')) === true,
    JSON.stringify(plan.validateGuiPlanContext({ operation: 'draft', workspaceRoot: 'D:\\w', relativePath: '../evil.md', planId: 'p1' })));

  const { makeRig } = await import('./rig.mjs');
  const rig = await makeRig();
  try {
    rig.client.toolIds = async () => [`juscite-gui_${CALL_TOOL}`, 'bash'];
    rig.turns.startTurn(rig.thread.id, { prompt: 'b7 plan whitelist' });
    await sleep(250);
    const tools = rig.calls.promptAsync[0]?.tools ?? {};
    check('A7', 'delegate 每请求 restrictedTools：create_plan 放行、内置照拒',
      tools[`juscite-gui_${CALL_TOOL}`] === true && tools.bash === false,
      JSON.stringify(tools));
  } finally {
    rig.done();
  }
}

// ===========================================================================
// helpers: real runtime HTTP face（A9 全接线）+ real MCP stdio client
// ===========================================================================

async function listenWithRetry(server, port, label) {
  const attempt = () =>
    new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  try {
    await attempt();
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') throw err;
    process.stderr.write(`[probe-b7-plan] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

/** In-process face mirroring serve-entry wiring + 假内核 client：父交换由探针
 * 手工收敛；prompts 记录供计划态注入断言。 */
async function makeFace(port, { approvalPolicy = 'auto', label } = {}) {
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(TMP, `rt-${label}-`));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
  const guiTools = new GuiToolContext();

  const handlers = new Set();
  const sessionIds = [];
  const prompts = [];
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    sessionCreate: async (threadHint) => {
      const id = `ses_${label}_${sessionIds.length + 1}`;
      sessionIds.push(id);
      return id;
    },
    sessionPromptAsync: async (sessionId, text) => {
      prompts.push({ sessionId, text });
      // parent exchange: the probe settles it manually (zero quota, no stream)
    },
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => [`juscite-gui_${CALL_TOOL}`, 'bash'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
  const turns = new TurnManager(store, bus, delegate, approvalPolicy);
  const server = createHttpServer({
    config: { host: '127.0.0.1', port, dataDir, insecure: true, token: '', approvalPolicy, startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
  });
  await listenWithRetry(server, port, label);

  let partSeq = 0;
  let threadSeq = 0;
  const workspaces = new Map();
  return {
    base: `http://127.0.0.1:${port}`,
    store,
    bus,
    turns,
    gate,
    guiTools,
    dataDir,
    prompts,
    workspaces,
    /** Start a real running turn; mode/guiPlan ride the A9 door. Returns the
     * owning kernel session (the delegate filters events per session). */
    async startTurn({ title = 'b7 plan', mode, guiPlan, workspace } = {}) {
      const threadId = `thread_b7p_${label}_${++threadSeq}`;
      store.createThread({ id: threadId, title, status: 'idle', mode: mode === 'plan' ? 'plan' : 'agent', workspace: workspace ?? workspaces.get(threadId) });
      const turn = turns.startTurn(threadId, { prompt: title, ...(mode ? { mode } : {}), ...(guiPlan ? { guiPlan } : {}) });
      await sleep(300);
      return { threadId, turn, session: sessionIds.at(-1) };
    },
    /** Live kernel order: tool part sighting (prefixed kernel id) on the
     * OWNING session, THEN the MCP call. Returns the kernel part id. */
    pushToolPart(session, tool, input = {}) {
      const callId = `part_${label}_${++partSeq}`;
      for (const h of handlers) {
        h({
          type: 'message.part.updated',
          properties: { sessionID: session, part: { id: callId, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input } } },
        });
      }
      return callId;
    },
    /** Kernel canonical completion of the parent's tool part. */
    completeToolPart(session, callId, tool, output) {
      for (const h of handlers) {
        h({
          type: 'message.part.updated',
          properties: { sessionID: session, part: { id: callId, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'completed', input: {}, output } } },
        });
      }
    },
    settle(session) {
      for (const h of handlers) {
        h({ type: 'message.updated', properties: { sessionID: session, info: { role: 'assistant', id: `m_${session}`, finish: 'stop', providerID: 'glm-coding-plan', modelID: 'glm-5.3-flash', tokens: { input: 10, output: 5, cache: { read: 0, write: 0 } }, cost: 0 } } });
        h({ type: 'session.idle', properties: { sessionID: session } });
      }
    },
    eventsOf(threadId) {
      return store.eventsSince(threadId, 0);
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function spawnMcp(face, extraEnv = {}) {
  const child = spawn(process.execPath, [MCP_ENTRY], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      JUSCITE_RUNTIME_URL: face.base,
      JUSCITE_RUNTIME_TOKEN: '',
      JUSCITE_APPROVAL_TIMEOUT_MS: '10000',
      ...extraEnv,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  started.push(child);
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += String(d)));
  const pending = new Map();
  let nextId = 1;
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += String(d);
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch {
        /* skip non-protocol noise */
      }
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const notify = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  return {
    child,
    stderr: () => stderr,
    rpc,
    notify,
    async init() {
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b7-plan', version: '0' } });
      notify('notifications/initialized', {});
      return init;
    },
    async callTool(name, args) {
      const res = await rpc('tools/call', { name, arguments: args });
      const text = res.result?.content?.[0]?.text;
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* keep raw */
      }
      return { isError: res.result?.isError === true, parsed, raw: text, rpcError: res.error };
    },
  };
}

/** Poll for a NEW approval_requested on the thread. */
async function waitApproval(face, threadId, { before = 0, ms = 8000 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const evs = face.store.eventsSince(threadId, 0).filter((e) => e.kind === 'approval_requested');
    if (evs.length > before) return evs.at(-1);
    if (Date.now() - t0 > ms) return undefined;
    await sleep(100);
  }
}

const decide = (face, approvalId, decision) =>
  fetch(`${face.base}/v1/approvals/${approvalId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decision }),
    signal: AbortSignal.timeout(5000),
  }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));

// ===========================================================================
// B. 真实端到端：plan 线程 create_plan → 输出逐字段 → .juscitesdd/plan 落盘
// ===========================================================================
const wsB = join(TMP, 'ws-b');
const faceB = await makeFace(19031, { label: 'b' });
const mcpB = spawnMcp(faceB);
const turnB = await faceB.startTurn({ title: '计划线程', mode: 'plan', workspace: wsB });
try {
  await mcpB.init();
  const list = await mcpB.rpc('tools/list', {});
  const byName = Object.fromEntries((list.result?.tools ?? []).map((t) => [t.name, t]));
  check('B1', 'tools/list 含 create_plan，inputSchema 与技术储备原型逐字段（markdown/source_request/title/operation[draft|refine]/plan_id/plan_relative_path，required=[markdown,operation]，additionalProperties:false）',
    Boolean(byName[CALL_TOOL])
    && byName[CALL_TOOL]?.inputSchema?.required?.length === 2
    && byName[CALL_TOOL]?.inputSchema?.required?.[0] === 'markdown' && byName[CALL_TOOL]?.inputSchema?.required?.[1] === 'operation'
    && byName[CALL_TOOL]?.inputSchema?.properties?.markdown?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.properties?.source_request?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.properties?.title?.type === 'string'
    && JSON.stringify(byName[CALL_TOOL]?.inputSchema?.properties?.operation?.enum) === JSON.stringify(['draft', 'refine'])
    && byName[CALL_TOOL]?.inputSchema?.properties?.plan_id?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.properties?.plan_relative_path?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.additionalProperties === false,
    `names=${Object.keys(byName).filter((n) => n.includes('plan')).join(',')}`);

  const { threadId: parentId, turn: parentTurn, session: parentSession } = turnB;
  const callId1 = faceB.pushToolPart(parentSession, CALL_TOOL, { markdown: PLAN_MD, operation: 'draft', title: '诉讼时效补正计划' });
  const run = await mcpB.callTool(CALL_TOOL, { markdown: PLAN_MD, operation: 'draft', title: '诉讼时效补正计划', source_request: '帮我计划诉讼时效补正' });
  const out = run.parsed ?? {};
  const wsBNorm = wsB.replaceAll('\\', '/');

  check('B2', 'create_plan（plan 线程 draft）真实调用成功：输出形状逐字段 {summary=Created juscite plan at …, plan_id=workspace:相对路径, workspace_root, relative_path=.juscitesdd/plan/<feature>.md, absolute_path, source_request, title, operation=draft, saved_at=ISO, content_hash=sha256前16, byte_size=utf8字节数}',
    !run.isError
    && String(out.summary).startsWith('Created juscite plan at .juscitesdd/plan/')
    && out.plan_id === `${wsBNorm}:${String(out.relative_path).toLowerCase()}`
    && out.workspace_root === wsB
    && typeof out.relative_path === 'string' && out.relative_path.startsWith('.juscitesdd/plan/') && out.relative_path.endsWith('.md')
    && typeof out.absolute_path === 'string' && out.absolute_path.startsWith(wsB)
    && out.source_request === '帮我计划诉讼时效补正'
    && out.title === '诉讼时效补正计划'
    && out.operation === 'draft'
    && !Number.isNaN(Date.parse(String(out.saved_at)))
    && out.content_hash === createHash('sha256').update(PLAN_MD, 'utf8').digest('hex').slice(0, 16)
    && out.byte_size === Buffer.byteLength(PLAN_MD, 'utf8'),
    JSON.stringify({ ...out, markdown: undefined }).slice(0, 400));

  // 落盘实测：文件在 .juscitesdd/plan 下、内容字节全等
  const savedPath = join(wsB, String(out.relative_path));
  let diskSame = false;
  try {
    diskSame = existsSync(savedPath) && readFileSync(savedPath, 'utf8') === PLAN_MD;
  } catch {
    diskSame = false;
  }
  check('B3', '.juscitesdd/plan 落盘实测：文件存在于 <workspace>/.juscitesdd/plan/ 且内容与 markdown 字节全等（原子写终点）',
    diskSame, `path=${savedPath}`);

  // 自由层撞名：同标题第二次 draft → -2 后缀新文件（技术储备原型 nextAvailable 语义）
  const callId2 = faceB.pushToolPart(parentSession, CALL_TOOL, {});
  const run2 = await mcpB.callTool(CALL_TOOL, { markdown: '# 第二版', operation: 'refine', title: '诉讼时效补正计划' });
  const secondPath = join(wsB, String(run2.parsed?.relative_path ?? ''));
  check('B4', '自由层撞名分配：同标题二次调用 → -2 后缀新文件（不覆写首份计划）+ 两份文件并存',
    !run2.isError && run2.parsed?.relative_path !== out.relative_path
    && String(run2.parsed?.relative_path).endsWith('-2.md')
    && existsSync(savedPath) && existsSync(secondPath),
    `${out.relative_path} vs ${run2.parsed?.relative_path}`);

  // 显式 plan_relative_path 收窄（自由层）
  const run3 = await mcpB.callTool(CALL_TOOL, { markdown: '# 定向文件', operation: 'draft', plan_relative_path: '.juscitesdd/plan/explicit-target.md' });
  check('B5', '自由层显式 plan_relative_path 收窄：写到指定保留路径（.juscitesdd/plan 直下 .md）',
    !run3.isError && run3.parsed?.relative_path === '.juscitesdd/plan/explicit-target.md' && existsSync(join(wsB, '.juscitesdd', 'plan', 'explicit-target.md')),
    `path=${run3.parsed?.relative_path}`);

  // 内核完成帧（裸名 item 走渲染端读链）
  faceB.completeToolPart(parentSession, callId1, CALL_TOOL, out);
  await sleep(400);
  const parentEvents = faceB.eventsOf(parentId);
  const startedItems = parentEvents.filter((e) => e.kind === 'tool_call_started' && e.callId === callId1);
  const resultItems = parentEvents.filter((e) => e.kind === 'item_created' && e.item?.kind === 'tool_result' && e.item?.callId === callId1);
  const startedItem = startedItems[0]?.item;
  const resultItem = resultItems[0]?.item;
  check('B6', 'guiPlan 渲染事件（渲染端实读点）：tool_call_started/tool_result item 携带裸名 toolName=create_plan（内核前缀名不达面板），isPlanItem 复刻两路皆真',
    startedItems.length === 1 && resultItems.length === 1
    && startedItem?.toolName === CALL_TOOL && resultItem?.toolName === CALL_TOOL
    && isPlanItem(startedItem) === true && isPlanItem(resultItem) === true,
    `started=${startedItem?.toolName} result=${resultItem?.toolName}`);

  const meta = resultItem ? extractPlanMetadata(resultItem) : null;
  check('B7', 'extractPlanMetadata 复刻吃得饱：plan_id/relative_path/workspace_root/operation(+absolute_path/title/source_request/saved_at/content_hash/byte_size) 全字段与工具输出一致',
    Boolean(meta) && meta?.plan_id === out.plan_id && meta?.relative_path === out.relative_path && meta?.workspace_root === wsB
    && meta?.operation === 'draft' && meta?.title === '诉讼时效补正计划' && meta?.source_request === '帮我计划诉讼时效补正'
    && meta?.content_hash === out.content_hash && meta?.byte_size === out.byte_size && typeof meta?.absolute_path === 'string' && typeof meta?.saved_at === 'string',
    JSON.stringify(meta).slice(0, 300));

  // 真 SSE HTTP 面（渲染端订阅路径）收到同形状帧
  const sse = await openSse({ base: faceB.base, token: '' }, parentId, { sinceSeq: 0 });
  await sleep(600);
  sse.abort();
  const frames = parseFrames(sse);
  const ssePlanFrame = frames.find((f) => f.kind === 'item_created' && f.data?.item?.kind === 'tool_result' && f.data?.item?.callId === callId1);
  check('B8', '真 SSE HTTP 面收到计划完成帧：item.toolName=create_plan 裸名 + isPlanOutput 复刻为真（渲染端订阅路径与账本一致）',
    sse.status === 200 && Boolean(ssePlanFrame) && isPlanOutput(ssePlanFrame?.data?.item?.output) === true && ssePlanFrame?.data?.item?.toolName === CALL_TOOL,
    `frames=${frames.length} toolName=${ssePlanFrame?.data?.item?.toolName}`);

  // A9 计划态：turn 行 echo（HTTP 面）
  const detail = await req({ base: faceB.base, token: '' }, `/v1/threads/${parentId}`, { token: false });
  const wireTurn = (detail.json?.turns ?? []).find((t) => t.id === parentTurn.turnId);
  check('B9', '对话内计划态 HTTP echo：GET /v1/threads/:id turns[] 该 turn mode=plan（turn 行落盘回读）',
    detail.status === 200 && wireTurn?.mode === 'plan',
    `turns=${JSON.stringify((detail.json?.turns ?? []).map((t) => ({ id: t.id, mode: t.mode })))}`);
} catch (err) {
  check('B0', '端到端面执行完整', false, String(err).slice(0, 300));
} finally {
  mcpB.child.kill('SIGKILL');
  await faceB.close();
}

// ===========================================================================
// C. 保留上下文 parity（turn.guiPlan 契约）+ 模式门
// ===========================================================================
{
  const wsC = join(TMP, 'ws-c');
  const faceC = await makeFace(19032, { label: 'c' });
  const mcpC = spawnMcp(faceC);
  try {
    await mcpC.init();
    // C 组 1：保留上下文 draft → 写死保留路径 + plan_id 继承 + sourceRequest/title 回退
    const reserved = {
      operation: 'draft',
      workspaceRoot: wsC,
      relativePath: '.juscitesdd/plan/reserved-plan.md',
      planId: 'wsC:reserved-plan',
      sourceRequest: '保留上下文的原始请求',
      title: '保留计划标题',
    };
    const t1 = await faceC.startTurn({ title: '保留上下文线程', mode: 'agent', guiPlan: reserved, workspace: wsC });
    const call1 = faceC.pushToolPart(t1.session, CALL_TOOL, {});
    const run1 = await mcpC.callTool(CALL_TOOL, { markdown: '# 保留计划正文', operation: 'draft' });
    check('C1', '保留上下文（renderer guiPlan）draft：写死保留路径 reserved-plan.md（绕过自由分配）+ plan_id=上下文 planId + source_request/title 从上下文回退',
      !run1.isError
      && run1.parsed?.relative_path === '.juscitesdd/plan/reserved-plan.md'
      && run1.parsed?.plan_id === reserved.planId
      && run1.parsed?.workspace_root === wsC
      && run1.parsed?.source_request === reserved.sourceRequest
      && run1.parsed?.title === reserved.title
      && existsSync(join(wsC, '.juscitesdd', 'plan', 'reserved-plan.md')),
      JSON.stringify(run1.parsed ?? run1.raw).slice(0, 300));

    // C 组 2：operation 失配 → 具名拒绝
    const t2 = await faceC.startTurn({ title: '失配线程', guiPlan: reserved, workspace: wsC });
    faceC.pushToolPart(t2.session, CALL_TOOL, {});
    const run2 = await mcpC.callTool(CALL_TOOL, { markdown: '# x', operation: 'refine' });
    check('C2', 'operation 失配具名拒绝：refine vs 保留上下文 draft → isError "operation does not match the active juscite plan operation"（技术储备原型 message 原文）',
      run2.isError && String(run2.parsed?.error ?? '').includes('operation does not match the active juscite plan operation'),
      String(run2.parsed?.error ?? '').slice(0, 160));

    // C 组 3：plan_id / plan_relative_path 失配 → 具名拒绝
    const t3 = await faceC.startTurn({ title: '失配线程3', guiPlan: reserved, workspace: wsC });
    faceC.pushToolPart(t3.session, CALL_TOOL, {});
    const run3a = await mcpC.callTool(CALL_TOOL, { markdown: '# x', operation: 'draft', plan_id: 'wrong-id' });
    faceC.pushToolPart(t3.session, CALL_TOOL, {});
    const run3b = await mcpC.callTool(CALL_TOOL, { markdown: '# x', operation: 'draft', plan_relative_path: '.juscitesdd/plan/other.md' });
    check('C3', '显式实参失配具名拒绝：plan_id≠保留 id → "plan_id does not match…"；plan_relative_path≠保留路径 → "plan_relative_path does not match…"（技术储备原型 message 原文）',
      run3a.isError && String(run3a.parsed?.error ?? '').includes('plan_id does not match the reserved juscite plan id')
      && run3b.isError && String(run3b.parsed?.error ?? '').includes('plan_relative_path does not match the reserved juscite plan path'),
      `a=${String(run3a.parsed?.error ?? '').slice(0, 100)} b=${String(run3b.parsed?.error ?? '').slice(0, 100)}`);

    // C 组 4：legacy .deepseekgui/plan —— draft 拒（draft 上下文命中技术储备原型 legacy
    // 检查）、refine 收（refine 上下文）
    const legacyDraft = { operation: 'draft', workspaceRoot: wsC, relativePath: '.deepseekgui/plan/legacy.md', planId: 'wsC:legacy' };
    const t4 = await faceC.startTurn({ title: 'legacy draft 线程', guiPlan: legacyDraft, workspace: wsC });
    faceC.pushToolPart(t4.session, CALL_TOOL, {});
    const run4a = await mcpC.callTool(CALL_TOOL, { markdown: '# x', operation: 'draft' });
    const legacyRefine = { ...legacyDraft, operation: 'refine' };
    const t4b = await faceC.startTurn({ title: 'legacy refine 线程', guiPlan: legacyRefine, workspace: wsC });
    faceC.pushToolPart(t4b.session, CALL_TOOL, {});
    const run4b = await mcpC.callTool(CALL_TOOL, { markdown: '# legacy 精修', operation: 'refine' });
    check('C4', 'legacy .deepseekgui/plan：draft → isError "legacy .deepseekgui/plan paths can only be refined"；refine → 写入 legacy 保留路径（技术储备原型兼容语义）',
      run4a.isError && String(run4a.parsed?.error ?? '').includes('legacy .deepseekgui/plan paths can only be refined')
      && !run4b.isError && run4b.parsed?.relative_path === '.deepseekgui/plan/legacy.md',
      `a=${String(run4a.parsed?.error ?? '').slice(0, 90)} b=${run4b.parsed?.relative_path}`);

    // C 组 5：工作区失配 → 具名拒绝
    const wsOther = join(TMP, 'ws-other');
    const mismatch = { operation: 'draft', workspaceRoot: wsOther, relativePath: '.juscitesdd/plan/x.md', planId: 'wsOther:x' };
    const t5 = await faceC.startTurn({ title: '工作区失配线程', guiPlan: mismatch, workspace: wsC });
    faceC.pushToolPart(t5.session, CALL_TOOL, {});
    const run5 = await mcpC.callTool(CALL_TOOL, { markdown: '# x', operation: 'draft' });
    check('C5', '工作区失配具名拒绝：线程工作区≠保留上下文 workspaceRoot → isError "tool workspace does not match the active juscite plan workspace"（技术储备原型 message 原文）+ 零落盘',
      run5.isError && String(run5.parsed?.error ?? '').includes('tool workspace does not match the active juscite plan workspace')
      && !existsSync(join(wsC, '.juscitesdd', 'plan', 'x.md')),
      String(run5.parsed?.error ?? '').slice(0, 140));

    // C 组 6：模式门——纯 agent 线程（无 guiPlan）→ 技术储备原型 message 原文拒绝
    const t6 = await faceC.startTurn({ title: 'agent 线程', workspace: wsC });
    faceC.pushToolPart(t6.session, CALL_TOOL, {});
    const run6 = await mcpC.callTool(CALL_TOOL, { markdown: '# 不该写', operation: 'draft' });
    check('C6', '模式门（isPlanToolContextActive 译面）：纯 agent 线程 create_plan → isError "create_plan requires Plan mode or an active juscite plan context"（技术储备原型 message 原文）',
      run6.isError && String(run6.parsed?.error ?? '') === 'create_plan requires Plan mode or an active juscite plan context',
      String(run6.parsed?.error ?? '').slice(0, 120));

    // C 组 7：turn-mode override（agent 线程 + mode=plan）→ create_plan 可用
    const t7 = await faceC.startTurn({ title: 'override 线程', mode: 'plan', workspace: wsC });
    faceC.pushToolPart(t7.session, CALL_TOOL, {});
    const run7 = await mcpC.callTool(CALL_TOOL, { markdown: '# override 计划', operation: 'draft' });
    check('C7', 'per-turn mode override：agent 线程 + StartTurnRequest.mode=plan → create_plan 真实执行（有效 mode 从 turn 行供给执行器）',
      !run7.isError && String(run7.parsed?.relative_path ?? '').startsWith('.juscitesdd/plan/'),
      `relative=${run7.parsed?.relative_path} err=${String(run7.parsed?.error ?? '').slice(0, 100)}`);

    for (const t of [t1, t2, t3, t4, t4b, t5, t6, t7]) faceC.settle(t.session);
  } catch (err) {
    check('C0', '保留上下文面执行完整', false, String(err).slice(0, 300));
  } finally {
    mcpC.child.kill('SIGKILL');
    await faceC.close();
  }
}

// ===========================================================================
// D. 对话内计划态：PLAN_MODE_INSTRUCTION 注入 + 落盘持久化 + 畸形拒绝
// ===========================================================================
{
  const wsD = join(TMP, 'ws-d');
  const faceD = await makeFace(19033, { label: 'd' });
  const mcpD = spawnMcp(faceD);
  try {
    await mcpD.init();
    // D1: plan 线程 → 注入；agent 线程 → 不注入（字节不变）
    const planTurn = await faceD.startTurn({ title: '计划态注入', mode: 'plan', workspace: wsD });
    await sleep(200);
    const agentTurn = await faceD.startTurn({ title: 'agent 不注入', workspace: wsD });
    await sleep(200);
    const planPrompt = faceD.prompts.find((p) => p.sessionId === `ses_d_1`)?.text ?? '';
    const agentPrompt = faceD.prompts.find((p) => p.sessionId === `ses_d_2`)?.text ?? '';
    check('D1', 'PLAN_MODE_INSTRUCTION 注入（技术储备原型 modeInstruction 通道译面）：plan 线程 kernel prompt 含「你现在处于计划模式…调用 `create_plan` 工具」指导块；agent 线程零注入',
      planPrompt.includes('你现在处于计划模式') && planPrompt.includes('create_plan') && planPrompt.includes('operation: "draft"')
      && !agentPrompt.includes('计划模式'),
      `planPrompt=${JSON.stringify(planPrompt.slice(-160))} agentHasIt=${agentPrompt.includes('计划模式')}`);

    // D2: guiPlan 上下文 turn → turn 行落盘 + HTTP echo + 重开库跨进程持久化实测
    const reserved = { operation: 'draft', workspaceRoot: wsD, relativePath: '.juscitesdd/plan/persist.md', planId: 'wsD:persist', title: '持久化计划' };
    const guiTurn = await faceD.startTurn({ title: 'guiPlan 持久化', guiPlan: reserved, workspace: wsD });
    await sleep(200);
    const detail = await req({ base: faceD.base, token: '' }, `/v1/threads/${guiTurn.threadId}`, { token: false });
    const wireTurn = (detail.json?.turns ?? []).find((t) => t.id === guiTurn.turn.turnId);
    const { openStore } = await imp('store/db.js');
    const reopened = openStore(faceD.dataDir);
    const rowPlan = reopened.getTurn(guiTurn.turn.turnId);
    const rowMode = reopened.getTurn(planTurn.turn.turnId);
    check('D2', '.juscitesdd/plan 上下文落盘持久化实测：turn 行 gui_plan JSON（sqlite）+ HTTP 面 guiPlan echo 字段齐全 + 重开库（跨进程重启语义）回读一致',
      wireTurn?.guiPlan?.planId === reserved.planId && wireTurn?.guiPlan?.relativePath === reserved.relativePath
      && wireTurn?.guiPlan?.operation === 'draft' && wireTurn?.guiPlan?.workspaceRoot === wsD
      && rowPlan?.gui_plan === JSON.stringify(reserved)
      && rowMode?.mode === 'plan',
      `wire=${JSON.stringify(wireTurn?.guiPlan)} row=${String(rowPlan?.gui_plan).slice(0, 120)} mode=${rowMode?.mode}`);
    reopened.close?.();

    // D3: 畸形 guiPlan / mode → 400 validation_error（真实线程；校验先于
    // running-turn 检查，turn 不创建）
    const badThread = `thread_b7p_d_bad_${Date.now()}`;
    faceD.store.createThread({ id: badThread, title: '畸形拒绝线程', status: 'idle', mode: 'agent' });
    const bad = await fetch(`${faceD.base}/v1/threads/${badThread}/turns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'x', guiPlan: { operation: 'draft', workspaceRoot: wsD, relativePath: '../evil.md', planId: 'p' } }),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    const badMode = await fetch(`${faceD.base}/v1/threads/${badThread}/turns`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'x', mode: 'stealth' }),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    check('D3', '畸形 guiPlan/mode 具名拒绝：relativePath 穿越 → 400 validation_error；mode=stealth → 400 validation_error（不再静默吞字段）',
      bad.status === 400 && bad.body?.code === 'validation_error' && String(bad.body?.message).includes('guiPlan')
      && badMode.status === 400 && badMode.body?.code === 'validation_error' && String(badMode.body?.message).includes('mode'),
      `guiPlan=${bad.status}/${JSON.stringify(bad.body?.message).slice(0, 80)} mode=${badMode.status}/${JSON.stringify(badMode.body?.message).slice(0, 80)}`);

    // D4: plan-linked todos 落盘（.juscitesdd/plan 源校验 + 回读）
    const t4 = await faceD.startTurn({ title: 'plan todos 线程', mode: 'plan', workspace: wsD });
    const setRes = await fetch(`${faceD.base}/v1/threads/${t4.threadId}/todos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ todos: [{ content: '核对送达回证', status: 'pending', source: { kind: 'plan', planId: 'wsD:persist', relativePath: '.juscitesdd/plan/persist.md', ordinal: 0, contentHash: 'hash0' } }] }),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    const todosBack = await req({ base: faceD.base, token: '' }, `/v1/threads/${t4.threadId}/todos`, { token: false });
    check('D4', 'plan-linked todos 落盘：POST source{kind:plan,relativePath .juscitesdd/plan} 200 + GET 回读 source 五字段齐全（计划→待办镜像的持久化面）',
      setRes.status === 200 && todosBack.json?.todos?.items?.[0]?.source?.kind === 'plan'
      && todosBack.json?.todos?.items?.[0]?.source?.relativePath === '.juscitesdd/plan/persist.md'
      && todosBack.json?.todos?.items?.[0]?.source?.planId === 'wsD:persist',
      `set=${setRes.status} back=${JSON.stringify(todosBack.json?.todos?.items?.[0]?.source)}`);

    faceD.settle(planTurn.session);
    faceD.settle(agentTurn.session);
    faceD.settle(guiTurn.session);
    faceD.settle(t4.session);
  } catch (err) {
    check('D0', '计划态面执行完整', false, String(err).slice(0, 300));
  } finally {
    mcpD.child.kill('SIGKILL');
    await faceD.close();
  }
}

// ===========================================================================
// E. policy 字段接 B2 审批门（真 MCP 子进程）
// ===========================================================================
{
  // E1: auto 策略 → whitelist-fallback 直接跑（无卡片）
  const faceE1 = await makeFace(19034, { approvalPolicy: 'auto', label: 'e1' });
  const mcpE1 = spawnMcp(faceE1);
  const wsE1 = join(TMP, 'ws-e1');
  try {
    await mcpE1.init();
    const t = await faceE1.startTurn({ title: 'auto 策略线程', mode: 'plan', workspace: wsE1 });
    faceE1.pushToolPart(t.session, CALL_TOOL, {});
    const run = await mcpE1.callTool(CALL_TOOL, { markdown: '# auto 兜底', operation: 'draft' });
    const approvals = faceE1.eventsOf(t.threadId).filter((e) => e.kind === 'approval_requested');
    check('E1', 'auto 策略（whitelist-fallback 兜底面）：create_plan 直接执行（无 approval_requested 卡片）',
      !run.isError && String(run.parsed?.relative_path ?? '').startsWith('.juscitesdd/plan/') && approvals.length === 0,
      `run=${run.isError}/${run.parsed?.relative_path} approvals=${approvals.length}`);
    faceE1.settle(t.session);
  } catch (err) {
    check('E1', 'auto 策略面执行完整', false, String(err).slice(0, 300));
  } finally {
    mcpE1.child.kill('SIGKILL');
    await faceE1.close();
  }

  // E2: untrusted → 卡片 → deny 零落盘；allow 放行落盘
  const faceE2 = await makeFace(19035, { approvalPolicy: 'untrusted', label: 'e2' });
  const mcpE2 = spawnMcp(faceE2);
  const wsE2 = join(TMP, 'ws-e2');
  try {
    await mcpE2.init();
    const t = await faceE2.startTurn({ title: 'untrusted 线程', mode: 'plan', workspace: wsE2 });
    const { threadId: parentId, session: parentSession } = t;
    faceE2.pushToolPart(parentSession, CALL_TOOL, {});
    const deniedCall = mcpE2.callTool(CALL_TOOL, { markdown: '# 该被拒绝', operation: 'draft' });
    const approval = await waitApproval(faceE2, parentId, { before: 0 });
    const denyRes = approval ? await decide(faceE2, approval.approvalId, 'deny') : null;
    const denied = await deniedCall;
    check('E2', 'untrusted 挂门：create_plan 触发 approval_requested 卡片（policy 字段 on-request 接 B2 审批门）→ deny → 具名 isError 且 .juscitesdd/plan 零落盘',
      Boolean(approval) && approval?.toolName === CALL_TOOL && denyRes?.status === 200
      && denied.isError && String(denied.raw ?? '').includes('not approved (deny)')
      && !existsSync(join(wsE2, '.juscitesdd')),
      `approval=${JSON.stringify({ tool: approval?.toolName, id: approval?.approvalId })} denied=${denied.isError}/${String(denied.raw).slice(0, 100)}`);

    faceE2.pushToolPart(parentSession, CALL_TOOL, {});
    const allowedCall = mcpE2.callTool(CALL_TOOL, { markdown: '# 被放行的计划', operation: 'draft' });
    const approval2 = await waitApproval(faceE2, parentId, { before: 1 });
    const allowRes = approval2 ? await decide(faceE2, approval2.approvalId, 'allow') : null;
    const allowed = await allowedCall;
    check('E3', '裁决放行：allow → create_plan 真实执行 + .juscitesdd/plan 落盘（审批后计划可保存）',
      approval2 && allowRes?.status === 200 && !allowed.isError
      && existsSync(join(wsE2, String(allowed.parsed?.relative_path ?? 'nope').split('/').join('/'))),
      `allowed=${allowed.isError}/${allowed.parsed?.relative_path}`);
    faceE2.settle(parentSession);
  } catch (err) {
    check('E2', 'untrusted 面执行完整', false, String(err).slice(0, 300));
  } finally {
    mcpE2.child.kill('SIGKILL');
    await faceE2.close();
  }
}

// ===========================================================================
// F. spawned runtime（真 serve-entry + stub delegate）：HTTP 面活体
// ===========================================================================
async function spawnWithRetry(opts) {
  let rt = spawnRt(opts);
  let ready = await waitReady(rt);
  if (!ready) {
    cleanupRt(rt);
    await sleep(3000);
    rt = spawnRt(opts);
    ready = await waitReady(rt);
  }
  return { rt, ready };
}
{
  const wsF = join(TMP, 'ws-f').replaceAll('\\', '/');
  const { rt, ready } = await spawnWithRetry({ port: 19036, extraEnv: { JUSCITE_MODEL: '' } });
  try {
    if (!ready) throw new Error('runtime not ready');
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'F 计划线程', mode: 'plan', workspace: wsF } });
    const turnRes = await req(rt, `/v1/threads/${th.json.id}/turns`, {
      method: 'POST',
      body: { prompt: '规划这份案卷的整理步骤', guiPlan: { operation: 'draft', workspaceRoot: wsF, relativePath: '.juscitesdd/plan/spawned.md', planId: 'wsF:spawned' } },
    });
    const detail = await req(rt, `/v1/threads/${th.json.id}`);
    const wireTurn = (detail.json?.turns ?? []).find((t) => t.id === turnRes.json?.turnId);
    check('F1', 'spawned runtime HTTP 面：POST threads mode=plan → mode echo；POST turns 带 guiPlan → 200 + turn 行 guiPlan/mode echo（真 serve-entry 全链）',
      th.status === 200 && th.json?.mode === 'plan'
      && turnRes.status === 200
      && wireTurn?.mode === 'plan' && wireTurn?.guiPlan?.planId === 'wsF:spawned' && wireTurn?.guiPlan?.relativePath === '.juscitesdd/plan/spawned.md',
      `th=${th.status}/${th.json?.mode} turn=${turnRes.status} echo=${JSON.stringify(wireTurn?.guiPlan)}`);

    const badTh = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'F2', workspace: wsF } });
    const bad = await req(rt, `/v1/threads/${badTh.json.id}/turns`, {
      method: 'POST',
      body: { prompt: 'x', guiPlan: { operation: 'draft', workspaceRoot: wsF, relativePath: 'not-a-plan-path.md', planId: 'p' } },
    });
    check('F2', 'spawned runtime 畸形 guiPlan：relativePath 非保留目录 → 400 validation_error（named 拒绝，非静默）',
      bad.status === 400 && bad.json?.code === 'validation_error' && String(bad.json?.message).includes('guiPlan'),
      `${bad.status}/${JSON.stringify(bad.json?.message).slice(0, 100)}`);
  } catch (err) {
    check('F0', 'spawned runtime 面执行完整', false, String(err).slice(0, 300));
  } finally {
    cleanupRt(rt);
  }
}

process.exit(finish('probe-b7-plan'));
