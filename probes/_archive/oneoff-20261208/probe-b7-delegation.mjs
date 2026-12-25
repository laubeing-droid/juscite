#!/usr/bin/env node
/**
 * probe-b7-delegation - B7「A8 子代理委派」固化守卫（2026-11-16）。
 *
 * 依据：feature-checklist §A8「delegation 工具→child 事件（childThread/
 *       childTurn）→子会话可见」；ROADMAP B7 行 + DoD「委派工具触发 child
 *       事件→子会话在 UI 可见」；验收底册 .tmp-bughunt/audit/named-caliber-1.md
 *       『全量目标深度』+ 逐工具形状表口径（B1 十二工具的逐字段纪律同型适用）。
 *
 * 技术储备原型语义锚点（只读审读，逻辑改写非复制）：
 *   - delegation/delegation-runtime.js：ChildRunRecord/预算三门（enabled/
 *     maxParallel/maxChildRuns 每父线程）/FileDelegationStore(<dataDir>/
 *     child-runs)/aggregateChildRuns/recordExternalUsage（子用量记父线程账）；
 *   - delegation/child-agent-executor.js：子会话=真线程（id===childId，
 *     标题 `Child agent: ${label||childId}`）+真 turn，摘要=assistant 文本→
 *     error→末个 tool_result→具名缺省；
 *   - adapters/tool/delegation-tool-provider.js：delegate_task 单工具、
 *     inputSchema {label?,prompt,workspace?,model?} required[prompt]、policy
 *     auto、输出 {childId,status,summary?,error?,usage?,warning?(spawn>1)}、
 *     failed|aborted→isError。
 *
 * 渲染端实读点（打包壳 out/renderer/assets/AppShell-CPumORKe.js，只读）：
 *   dispatchJusciteRuntimeEvent 对 item_created/item_updated/tool_call_started/
 *   tool_call_finished 走 emitItem(event.item, sink, event.child)；
 *   normalizeChildMetadata(child) 要求 childId+parentThreadId+parentTurnId
 *   （childLabel 可选），展开 childStatus/childSeq 进 meta.child；Workbench
 *   以 meta.child.childLabel||childId 渲染子会话 chip。本探针内嵌该函数的
 *   逐字复刻作断言（事件载荷必须喂得饱这条读链）。
 *
 * 守卫面：
 *   A. 静态接线：具名放行表（裸名+自家前缀）/policy face（auto→asking 不挂门、
 *      untrusted 挂门）/上下文梯子（mcpContextToolNameOf）/restrictedTools。
 *   B. 真实端到端（in-process runtime face + 真 mcp-server.js stdio 子进程 +
 *      假内核 client）：delegate_task 调用 → 子线程（childThread，id===
 *      childId，GET /v1/threads 可见）+ 子 turn（childTurn，经同一
 *      TurnManager 收敛 completed）→ 输出形状逐字段 → 父线程 child 事件帧
 *      （milestone item_updated ×2 + 完成帧 item_created/tool_call_finished）
 *      载荷对齐 normalizeChildMetadata → 子用量记父账（usage 事件）→
 *      diagnostics 面 spawns 计数 + 二次 spawn 警告。
 *   C. 预算门与归属门（具名拒绝，技术储备原型 message 原文）：disabled→403
 *      policy_blocked / maxParallel 并发→409 / maxChildRuns 每父线程→409 /
 *      无 running turn→409 turn_not_running；capability 三态真面。
 *   D. policy 字段接 B2 审批门（真 MCP 子进程）：untrusted→approval_requested
 *      卡片→deny=具名 isError 且零 child run→allow=放行跑子；on-request+auto
 *      →whitelist-fallback 不挂卡直接跑。
 *   E. spawned runtime（stub delegate 零配额）：capabilities.delegation 真面
 *      （available+预算回显；JUSCITE_SUBAGENTS=off→disabled）+ 路由活体
 *      （child-run 无 running turn→409；diagnostics→200）。
 *
 * 全程零外网零模型配额（假内核 client 自动收敛子交换）。端口占用等 3 秒重试。
 *
 * Usage: node probes/probe-b7-delegation.mjs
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
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, openSse, parseFrames, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b7-delegation-'));
const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', false, MCP_ENTRY);
  process.exit(finish('probe-b7-delegation'));
}
check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', true, MCP_ENTRY);

const CALL_TOOL = 'delegate_task';
const CHILD_ANSWER = '子代理调研结论：民法典第188条诉讼时效为三年。';

/** 打包壳 AppShell normalizeChildMetadata 的逐字复刻（渲染端实读点）：
 * 必需 childId+parentThreadId+parentTurnId，childLabel 可选，展开
 * childStatus/childSeq。返回 meta.child 或 undefined。 */
function normalizeChildMetadata(child) {
  if (!child?.childId || !child.parentThreadId || !child.parentTurnId) return undefined;
  return {
    parentThreadId: child.parentThreadId,
    parentTurnId: child.parentTurnId,
    childId: child.childId,
    ...(child.childLabel ? { childLabel: child.childLabel } : {}),
    childStatus: child.childStatus,
    childSeq: child.childSeq,
  };
}

const isFullChildWire = (child, { parentThreadId, parentTurnId, childId }) =>
  Boolean(child)
  && typeof child.childId === 'string' && child.childId.startsWith('child_')
  && child.parentThreadId === parentThreadId
  && child.parentTurnId === parentTurnId
  && typeof child.childStatus === 'string'
  && Number.isInteger(child.childSeq);

// ===========================================================================
// A. 静态接线（allow-list / policy face / 上下文梯子 / restrictedTools）
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  const gui = await imp('server/gui-tools.js');

  check('A1', 'delegate_task 同步进具名放行表（裸名 + juscite-gui_ 前缀均放行；B3 纪律：注册与放行不漂移）',
    allow.isAllowedToolId(CALL_TOOL) === true && allow.isAllowedToolId(`juscite-gui_${CALL_TOOL}`) === true
    && allow.isAllowedBareName(CALL_TOOL) === true,
    `bare=${allow.isAllowedToolId(CALL_TOOL)} prefixed=${allow.isAllowedToolId(`juscite-gui_${CALL_TOOL}`)}`);

  check('A2', 'policy face 接 B2 审批门：auto 在 on-request/suggest 不挂门（whitelist-fallback）、untrusted 挂门（approval-gate）、非 asking 策略兜底放行',
    allow.toolPolicyFace(CALL_TOOL, 'on-request') === 'whitelist-fallback'
    && allow.toolPolicyFace(CALL_TOOL, 'suggest') === 'whitelist-fallback'
    && allow.toolPolicyFace(CALL_TOOL, 'auto') === 'whitelist-fallback'
    && allow.toolPolicyFace(`juscite-gui_${CALL_TOOL}`, 'untrusted') === 'approval-gate'
    && allow.toolPolicyFace(CALL_TOOL, 'never') === 'whitelist-fallback',
    `on-request=${allow.toolPolicyFace(CALL_TOOL, 'on-request')} untrusted=${allow.toolPolicyFace(`juscite-gui_${CALL_TOOL}`, 'untrusted')}`);

  check('A3', '上下文梯子收录：mcpContextToolNameOf 裸名与自家前缀名都解析到 delegate_task（gui-tool-context 供给 thread/turn/callId）',
    gui.mcpContextToolNameOf(CALL_TOOL) === CALL_TOOL && gui.mcpContextToolNameOf(`juscite-gui_${CALL_TOOL}`) === CALL_TOOL
    && (gui.MCP_CONTEXT_TOOL_NAMES ?? []).includes(CALL_TOOL),
    `bare=${gui.mcpContextToolNameOf(CALL_TOOL)} prefixed=${gui.mcpContextToolNameOf(`juscite-gui_${CALL_TOOL}`)}`);

  check('A3b', '不进 GUI_TOOL_NAMES（技术储备原型注册为独立 delegation provider；diagnostics allowList.gui 8 名不漂移）',
    !(gui.GUI_TOOL_NAMES ?? []).includes(CALL_TOOL),
    `gui=${JSON.stringify(gui.GUI_TOOL_NAMES)}`);

  const { makeRig } = await import('./rig.mjs');
  const rig = await makeRig();
  try {
    rig.client.toolIds = async () => [`juscite-gui_${CALL_TOOL}`, 'bash'];
    rig.turns.startTurn(rig.thread.id, { prompt: 'b7 delegation whitelist' });
    await sleep(250);
    const tools = rig.calls.promptAsync[0]?.tools ?? {};
    check('A4', 'delegate 每请求 restrictedTools：delegate_task 放行、内置照拒',
      tools[`juscite-gui_${CALL_TOOL}`] === true && tools.bash === false,
      JSON.stringify(tools));
  } finally {
    rig.done();
  }
}

// ===========================================================================
// helpers: real runtime HTTP face（A8 全接线）+ real MCP stdio client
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
    process.stderr.write(`[probe-b7-delegation] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

/**
 * In-process face mirroring serve-entry wiring（delegate↔delegation 懒引用、
 * TurnManager 看门狗豁免、HTTP ctx.delegation）+ 假内核 client：父交换由探针
 * 手工收敛，子交换自动收敛（answer 文本 + usage + idle）。
 */
async function makeFace(port, { approvalPolicy = 'auto', delegationConfig, childDelayMs = 0, label } = {}) {
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { DelegationRuntime } = await imp('delegation/delegation-runtime.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(TMP, `rt-${label}-`));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
  const guiTools = new GuiToolContext();

  const handlers = new Set();
  const sessionIds = [];
  const prompts = [];
  const childSessions = () => sessionIds.slice(1);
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
      const isParent = sessionId === sessionIds[0];
      if (isParent) return; // parent exchange: the probe settles it manually
      const push = (type, properties) => {
        for (const h of handlers) h({ type, properties });
      };
      const fire = async () => {
        push('message.part.updated', { sessionID: sessionId, part: { id: `part_${sessionId}_t`, type: 'text', text } });
        push('message.part.updated', { sessionID: sessionId, part: { id: `part_${sessionId}_t`, type: 'text', text: CHILD_ANSWER, time: { end: 1 } } });
        push('message.updated', {
          sessionID: sessionId,
          info: {
            role: 'assistant',
            id: `m_${sessionId}`,
            finish: 'stop',
            providerID: 'glm-coding-plan',
            modelID: 'glm-5.3-flash',
            tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
            cost: 0.01,
          },
        });
        push('session.idle', { sessionID: sessionId });
      };
      if (childDelayMs > 0) {
        setTimeout(() => void fire(), childDelayMs);
      } else {
        await fire();
      }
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
  const delegate = new OpenCodeDelegate(
    sidecar,
    fakeClient,
    {
      guiTools,
      approvalGate: gate,
      // A8 懒引用（serve-entry 同款）：delegation 在 TurnManager 之后构造
      delegation: { childOfCall: (callId) => delegation?.childOfCall(callId) },
    },
    store,
  );
  const turns = new TurnManager(
    store,
    bus,
    delegate,
    approvalPolicy,
    undefined,
    undefined,
    // A8 看门狗豁免（懒引用）
    { pendingOfTurn: (turnId) => delegation?.pendingOfTurn(turnId) ?? false },
  );
  const delegation = new DelegationRuntime({
    store,
    bus,
    turns,
    config: delegationConfig ?? { enabled: true, maxParallel: 2, maxChildRuns: 8 },
    dataDir,
  });
  const server = createHttpServer({
    config: { host: '127.0.0.1', port, dataDir, insecure: true, token: '', approvalPolicy, startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    delegation,
  });
  await listenWithRetry(server, port, label);

  let partSeq = 0;
  let threadSeq = 0;
  return {
    base: `http://127.0.0.1:${port}`,
    store,
    bus,
    turns,
    gate,
    guiTools,
    delegation,
    /** Start a real running parent turn (context records need one). */
    async startTurn(title = 'b7 delegation') {
      const threadId = `thread_b7_${label}_${++threadSeq}`;
      store.createThread({ id: threadId, title, status: 'idle', mode: 'agent', workspace: join(TMP, 'ws') });
      const turn = turns.startTurn(threadId, { prompt: `父任务：${title}` });
      await sleep(300);
      return { threadId, turn, parentSession: sessionIds[0] };
    },
    /** Live kernel order: tool part sighting, THEN the MCP call. Returns the
     * kernel part id (the callId every channel correlates by). */
    pushToolPart(tool, input = {}) {
      const callId = `part_${label}_${++partSeq}`;
      for (const h of handlers) {
        h({
          type: 'message.part.updated',
          properties: { sessionID: sessionIds[0], part: { id: callId, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input } } },
        });
      }
      return callId;
    },
    /** Kernel canonical completion of the parent's tool part + parent settle. */
    completeToolPart(callId, output) {
      for (const h of handlers) {
        h({
          type: 'message.part.updated',
          properties: { sessionID: sessionIds[0], part: { id: callId, type: 'tool', tool: `juscite-gui_${CALL_TOOL}`, state: { status: 'completed', input: {}, output } } },
        });
      }
    },
    settleParent() {
      const sessionId = sessionIds[0];
      for (const h of handlers) {
        h({ type: 'message.updated', properties: { sessionID: sessionId, info: { role: 'assistant', id: `m_${sessionId}`, finish: 'stop', providerID: 'glm-coding-plan', modelID: 'glm-5.3-flash', tokens: { input: 10, output: 5, cache: { read: 0, write: 0 } }, cost: 0 } } });
        h({ type: 'session.idle', properties: { sessionID: sessionId } });
      }
    },
    eventsOf(threadId) {
      return store.eventsSince(threadId, 0);
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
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
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b7-delegation', version: '0' } });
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

const childRunRoute = (face, body) =>
  fetch(`${face.base}/v1/runtime/delegation/child-run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));

const diagRoute = async (face, threadId) => {
  const res = await fetch(`${face.base}/v1/runtime/delegation/diagnostics${threadId ? `?threadId=${encodeURIComponent(threadId)}` : ''}`, { signal: AbortSignal.timeout(10000) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

/** Poll for a NEW approval_requested on the thread (count exceeds `before`),
 * so a second call never reads the first call's already-decided card. */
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
// B. 真实端到端：delegate_task → childThread + childTurn + child 事件帧
// ===========================================================================
const faceB = await makeFace(19011, { label: 'b' });
const mcpB = spawnMcp(faceB);
const turnB = await faceB.startTurn('端到端父线程');
try {
  await mcpB.init();
  const list = await mcpB.rpc('tools/list', {});
  const byName = Object.fromEntries((list.result?.tools ?? []).map((t) => [t.name, t]));
  check('B1', 'tools/list 含 delegate_task，inputSchema 与技术储备原型逐字段（{label,prompt,workspace,model} required[prompt] additionalProperties:false）+ policy 在位',
    Boolean(byName[CALL_TOOL])
    && JSON.stringify(byName[CALL_TOOL]?.inputSchema?.required) === JSON.stringify(['prompt'])
    && byName[CALL_TOOL]?.inputSchema?.properties?.prompt?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.properties?.label?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.properties?.workspace?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.properties?.model?.type === 'string'
    && byName[CALL_TOOL]?.inputSchema?.additionalProperties === false,
    `names=${Object.keys(byName).filter((n) => n.includes('delegate')).join(',')}`);

  const { threadId: parentId, turn: parentTurn, parentSession } = turnB;
  const callId1 = faceB.pushToolPart(CALL_TOOL, { label: '调研' });
  const run = await mcpB.callTool(CALL_TOOL, { label: '调研', prompt: '调研诉讼时效最新规定' });
  const out = run.parsed ?? {};
  const childId = String(out.childId ?? '');

  check('B2', 'delegate_task 真实调用成功：输出形状逐字段 {childId(child_ 前缀), status=completed, summary=子回答文本, usage.totalTokens>0}（审计逐工具形状纪律）+ isError=false',
    !run.isError
    && childId.startsWith('child_')
    && out.status === 'completed'
    && out.summary === CHILD_ANSWER
    && Number(out.usage?.totalTokens) > 0
    && out.warning === undefined,
    JSON.stringify({ ...out, usage: { ...(out.usage ?? {}) } }).slice(0, 300));

  // childThread：持久化子线程行 + 列表/单查两面可见（=== childId，标题 Child agent: 调研）
  const listTh = await req({ base: faceB.base, token: '' }, '/v1/threads?limit=100', { token: false });
  const row = (listTh.json.threads ?? []).find((t) => t.id === childId);
  const detailTh = await req({ base: faceB.base, token: '' }, `/v1/threads/${childId}`, { token: false });
  check('B3', 'childThread 子会话线程可见：GET /v1/threads 列表含 childId 行（title=Child agent: 调研、parentThreadId=父线程）且 GET /v1/threads/{childId} 可读',
    Boolean(row) && row?.title === 'Child agent: 调研' && row?.parentThreadId === parentId
    && detailTh.status === 200 && detailTh.json?.id === childId,
    `row=${JSON.stringify({ id: row?.id, title: row?.title, parentThreadId: row?.parentThreadId })}`);

  // childTurn：子 turn 经同一 TurnManager 真收敛 completed（子 topic turn_started/turn_completed）
  const childEvents = faceB.eventsOf(childId);
  const childTurns = detailTh.json?.turns ?? [];
  check('B4', 'childTurn 子 turn 真实收敛：turns[0].status=completed + 子线程账本有 turn_started/turn_completed（真 TurnManager 链，非合成回执）',
    childTurns[0]?.status === 'completed'
    && childEvents.some((e) => e.kind === 'turn_started')
    && childEvents.some((e) => e.kind === 'turn_completed')
    && childEvents.some((e) => e.kind === 'item_created' && e.item?.kind === 'assistant_text'),
    `turns=${JSON.stringify(childTurns.map((t) => t.status))} events=${childEvents.length}`);

  // 父线程完成帧 + child 载荷（渲染端实读点）。父交换此刻仍不收敛（settle
  // 压后到 B9 之后）——第二次 spawn 需要 running turn（归属门/审批门纪律）。
  const mcpOutput = out;
  faceB.completeToolPart(callId1, mcpOutput);
  await sleep(400);

  const parentEvents = faceB.eventsOf(parentId);
  const milestoneFrames = parentEvents.filter((e) => e.kind === 'item_updated' && e.child?.childId === childId);
  const resultFrames = parentEvents.filter((e) => e.kind === 'item_created' && e.item?.kind === 'tool_result' && e.item?.callId === callId1);
  const finishedFrames = parentEvents.filter((e) => e.kind === 'tool_call_finished' && e.callId === callId1);
  const metaOfMilestone = normalizeChildMetadata(milestoneFrames[0]?.child);
  check('B5', '父线程 child 事件帧对齐渲染端实读点：milestone item_updated（running→completed）与完成帧 item_created/tool_call_finished 都携带 child 载荷，normalizeChildMetadata 复刻吃得饱（三必需字段+childStatus+childSeq）',
    milestoneFrames.length >= 2
    && milestoneFrames.some((e) => e.child.childStatus === 'running')
    && milestoneFrames.some((e) => e.child.childStatus === 'completed')
    && resultFrames.length === 1 && finishedFrames.length === 1
    && isFullChildWire(resultFrames[0]?.child, { parentThreadId: parentId, parentTurnId: parentTurn.turnId, childId })
    && isFullChildWire(finishedFrames[0]?.child, { parentThreadId: parentId, parentTurnId: parentTurn.turnId, childId })
    && metaOfMilestone?.childId === childId && metaOfMilestone?.childLabel === '调研',
    `milestones=${JSON.stringify(milestoneFrames.map((e) => e.child?.childStatus))} resultChild=${JSON.stringify(resultFrames[0]?.child)} normalized=${JSON.stringify(metaOfMilestone)}`);

  check('B5b', 'childSeq 帧间单调递增（技术储备原型 ++childSeq 语义）',
    milestoneFrames.length >= 2 && milestoneFrames[0].child.childSeq < milestoneFrames[1].child.childSeq,
    `seq=${milestoneFrames.map((e) => e.child?.childSeq).join(',')}`);

  // 流式 milestone item（B6 tool-stream 纪律：item_stream_<callId>）
  const streamItem = faceB.store.getItem(`item_stream_${callId1}`);
  check('B6', 'milestone 流式 item 落账：item_stream_<callId> kind=tool_result toolName=delegate_task 终态 completed 且输出带 summary',
    streamItem?.kind === 'tool_result' && streamItem?.toolName === CALL_TOOL && streamItem?.status === 'completed'
    && String(streamItem?.output?.summary ?? '') === CHILD_ANSWER,
    `status=${streamItem?.status} output=${JSON.stringify(streamItem?.output).slice(0, 200)}`);

  // 子用量记父账（技术储备原型 recordExternalUsage：usage 事件 + child 归因）
  const usageFrames = parentEvents.filter((e) => e.kind === 'usage' && e.child?.childId === childId);
  check('B7', '子用量记父线程账：usage 事件 tokens.input=100/output=20（子会话真实 token）+ child.childId 归因 + /v1/usage 聚合含父线程',
    usageFrames.length === 1 && usageFrames[0].tokens?.input === 100 && usageFrames[0].tokens?.output === 20,
    `usage=${JSON.stringify(usageFrames[0]?.tokens)} child=${JSON.stringify(usageFrames[0]?.child)}`);

  // diagnostics 面（技术储备原型形状）
  const diag = await diagRoute(faceB, parentId);
  check('B8', 'diagnostics 面技术储备原型形状 {enabled,active,childRuns,aggregates}：childRuns=1（completed）+ aggregates 桶键 调研:default',
    diag.status === 200 && diag.body?.enabled === true && Array.isArray(diag.body?.childRuns) && diag.body.childRuns.length === 1
    && diag.body.childRuns[0]?.status === 'completed' && diag.body.childRuns[0]?.id === childId
    && Array.isArray(diag.body?.aggregates) && diag.body.aggregates[0]?.key === '调研:default' && diag.body.aggregates[0]?.runs === 1,
    `diag=${JSON.stringify({ enabled: diag.body?.enabled, runs: diag.body?.childRuns?.length, aggregates: diag.body?.aggregates })}`);

  // 二次 spawn 警告（父 turn 仍在 running：executor 归属检查 + spawnIndex 诊断都要它）
  const callId2 = faceB.pushToolPart(CALL_TOOL, { label: '调研' });
  const run2 = await mcpB.callTool(CALL_TOOL, { label: '调研', prompt: '再调研一次' });
  faceB.completeToolPart(callId2, run2.parsed ?? {});
  check('B9', 'spawn 警告：同线程第二次 spawn 输出 warning 含 spawn #2（技术储备原型 spawnIndex 语义）',
    !run2.isError && String(run2.parsed?.warning ?? '').includes('#2'),
    `warning=${JSON.stringify(run2.parsed?.warning)}`);

  // 父交换收敛（完成帧之后）
  faceB.settleParent();
  await sleep(400);

  // 父线程 usage 聚合含子用量（父10 + 子100×2次spawn = 210；技术储备原型
  // recordExternalUsage 语义：每次子 run 的用量都记父账）
  const usageAgg = await req({ base: faceB.base, token: '' }, `/v1/usage?threadId=${parentId}`, { token: false });
  check('B7b', '/v1/usage 聚合父线程含子用量：inputTokens=210（父10+子100×2）、turns=3（父1+子2）——每次子 run 记父账',
    usageAgg.status === 200 && usageAgg.json?.total?.inputTokens === 210 && usageAgg.json?.total?.turns === 3,
    `total=${JSON.stringify(usageAgg.json?.total)}`);

  // 真 SSE HTTP 面收到 child 帧（live 订阅路径 = 渲染端实收路径）
  const sse = await openSse({ base: faceB.base, token: '' }, parentId, { sinceSeq: 0 });
  await sleep(600);
  sse.abort();
  const frames = parseFrames(sse);
  const sseChildFrames = frames.filter((f) => f.data?.child?.childId === childId);
  check('B10', '真 SSE HTTP 面（渲染端订阅路径）收到 child 帧 ≥3（2 milestone + 完成帧），载荷与账本一致',
    sse.status === 200 && sseChildFrames.length >= 3 && normalizeChildMetadata(sseChildFrames[0].data.child)?.childId === childId,
    `frames=${frames.length} childFrames=${sseChildFrames.length}`);
} catch (err) {
  check('B0', '端到端面执行完整', false, String(err).slice(0, 300));
} finally {
  mcpB.child.kill('SIGKILL');
  await faceB.close();
}

// ===========================================================================
// C. 预算门与归属门（具名拒绝，技术储备原型 message 原文）+ capability 三态真面
// ===========================================================================
{
  // C1 disabled（JUSCITE_SUBAGENTS=off 的配置面）
  const faceC1 = await makeFace(19012, { label: 'c1', delegationConfig: { enabled: false, maxParallel: 2, maxChildRuns: 8 } });
  try {
    await faceC1.startTurn('C1 disabled');
    const refused = await childRunRoute(faceC1, { threadId: `thread_b7_c1_1`, prompt: 'x' });
    const info = await req({ base: faceC1.base, token: '' }, '/v1/runtime/info', { token: false });
    const cap = info.json?.capabilities?.delegation;
    check('C1', 'disabled 门：child-run → 403 policy_blocked "delegation is disabled by config"（技术储备原型 message 原文）+ capability face {status:disabled,enabled:false}',
      refused.status === 403 && refused.body?.code === 'policy_blocked' && refused.body?.message === 'delegation is disabled by config'
      && cap?.status === 'disabled' && cap?.enabled === false,
      `status=${refused.status} body=${JSON.stringify(refused.body)} cap=${JSON.stringify(cap)}`);
  } finally {
    await faceC1.close();
  }

  // C2 maxChildRuns=1（每父线程）
  const faceC2 = await makeFace(19013, { label: 'c2', delegationConfig: { enabled: true, maxParallel: 2, maxChildRuns: 1 } });
  try {
    await faceC2.startTurn('C2 cap');
    const first = await childRunRoute(faceC2, { threadId: 'thread_b7_c2_1', prompt: '第一个子任务' });
    const second = await childRunRoute(faceC2, { threadId: 'thread_b7_c2_1', prompt: '第二个子任务' });
    check('C2', 'maxChildRuns 门：首个 child-run 200 后，同线程第二次 → 409 conflict "delegation child-run budget exhausted"（技术储备原型 message 原文）',
      first.status === 200 && first.body?.status === 'completed'
      && second.status === 409 && second.body?.code === 'conflict' && second.body?.message === 'delegation child-run budget exhausted',
      `first=${first.status}/${first.body?.status} second=${second.status}/${JSON.stringify(second.body?.message)}`);
  } finally {
    await faceC2.close();
  }

  // C3 maxParallel=1 + 并发（首个子 turn 慢收敛 → 第二请求撞并发门）
  const faceC3 = await makeFace(19014, { label: 'c3', delegationConfig: { enabled: true, maxParallel: 1, maxChildRuns: 8 }, childDelayMs: 500 });
  try {
    await faceC3.startTurn('C3 parallel');
    const p1 = childRunRoute(faceC3, { threadId: 'thread_b7_c3_1', prompt: '慢子任务' });
    await sleep(200); // let run #1 register as active
    const p2 = childRunRoute(faceC3, { threadId: 'thread_b7_c3_1', prompt: '并发子任务' });
    const [r1, r2] = await Promise.all([p1, p2]);
    check('C3', 'maxParallel 门：并发第二请求 → 409 conflict "delegation parallel budget exhausted"（技术储备原型 message 原文），首个照常完成',
      r1.status === 200 && r1.body?.status === 'completed'
      && r2.status === 409 && r2.body?.message === 'delegation parallel budget exhausted',
      `r1=${r1.status}/${r1.body?.status} r2=${r2.status}/${JSON.stringify(r2.body?.message)}`);
  } finally {
    await faceC3.close();
  }

  // C4 归属门：无 running turn 的线程
  const faceC4 = await makeFace(19015, { label: 'c4' });
  try {
    faceC4.store.createThread({ id: 'thread_b7_c4_idle', title: '无运行 turn', status: 'idle', mode: 'agent' });
    const orphan = await childRunRoute(faceC4, { threadId: 'thread_b7_c4_idle', prompt: 'x' });
    const noThread = await childRunRoute(faceC4, { threadId: 'thread_b7_c4_missing', prompt: 'x' });
    check('C4', '归属门（approvals/ask 同纪律）：无 running turn → 409 turn_not_running；未知线程 → 404 not_found',
      orphan.status === 409 && orphan.body?.code === 'turn_not_running'
      && noThread.status === 404 && noThread.body?.code === 'not_found',
      `orphan=${orphan.status}/${orphan.body?.code} missing=${noThread.status}/${noThread.body?.code}`);
  } finally {
    await faceC4.close();
  }
}

// ===========================================================================
// D. policy 字段接 B2 审批门（真 MCP 子进程）
// ===========================================================================
{
  // D1/D2 untrusted：policy auto 也挂门（保守面）——deny 拒跑、allow 放行
  const faceD = await makeFace(19016, { approvalPolicy: 'untrusted', label: 'd' });
  const mcpD = spawnMcp(faceD);
  const turnD = await faceD.startTurn('审批门父线程');
  try {
    await mcpD.init();
    const { threadId: parentId, turn: parentTurn } = turnD;
    const callIdDeny = faceD.pushToolPart(CALL_TOOL, {});
    const deniedCall = mcpD.callTool(CALL_TOOL, { prompt: '该被拒绝的子任务' });
    const approval = await waitApproval(faceD, parentId, { before: 0 });
    const denyRes = approval ? await decide(faceD, approval.approvalId, 'deny') : null;
    const denied = await deniedCall;
    check('D1', 'untrusted 挂门：delegate_task 触发 approval_requested 卡片 → deny → 具名 isError（not approved (deny)）且零 child run（工具未执行）',
      Boolean(approval) && approval?.toolName === CALL_TOOL && denyRes?.status === 200
      && denied.isError && String(denied.raw ?? '').includes('not approved (deny)')
      && (await diagRoute(faceD, parentId)).body?.childRuns?.length === 0,
      `approval=${JSON.stringify({ id: approval?.approvalId, tool: approval?.toolName })} denied=${denied.isError}/${String(denied.raw).slice(0, 120)}`);

    const callIdAllow = faceD.pushToolPart(CALL_TOOL, {});
    const allowedCall = mcpD.callTool(CALL_TOOL, { prompt: '被放行的子任务' });
    const approval2 = await waitApproval(faceD, parentId, { before: 1 });
    const allowRes = approval2 ? await decide(faceD, approval2.approvalId, 'allow') : null;
    const allowed = await allowedCall;
    faceD.completeToolPart(callIdAllow, allowed.parsed ?? {});
    faceD.settleParent();
    check('D2', '裁决放行：allow → 子任务真实执行（status completed）+ diagnostics childRuns=1',
      approval2 && allowRes?.status === 200 && !allowed.isError && allowed.parsed?.status === 'completed'
      && (await diagRoute(faceD, parentId)).body?.childRuns?.length === 1,
      `allowed=${allowed.isError}/${allowed.parsed?.status} runs=${(await diagRoute(faceD, parentId)).body?.childRuns?.length}`);
  } catch (err) {
    check('D0', '审批门面执行完整', false, String(err).slice(0, 300));
  } finally {
    mcpD.child.kill('SIGKILL');
    await faceD.close();
  }

  // D3 on-request + policy auto：whitelist-fallback 不挂卡直接跑
  const faceD3 = await makeFace(19016 + 1, { approvalPolicy: 'on-request', label: 'd3' });
  const mcpD3 = spawnMcp(faceD3);
  const turnD3 = await faceD3.startTurn('on-request 父线程');
  try {
    await mcpD3.init();
    const callId = faceD3.pushToolPart(CALL_TOOL, {});
    const run = await mcpD3.callTool(CALL_TOOL, { prompt: 'on-request 下的子任务' });
    faceD3.completeToolPart(callId, run.parsed ?? {});
    faceD3.settleParent();
    const approvals = faceD3.eventsOf(turnD3.threadId).filter((e) => e.kind === 'approval_requested');
    check('D3', 'on-request + policy auto → whitelist-fallback：无 approval_requested 卡片、调用直接完成（A2 policy face 的运行时实证）',
      !run.isError && run.parsed?.status === 'completed' && approvals.length === 0,
      `run=${run.isError}/${run.parsed?.status} approvals=${approvals.length}`);
  } catch (err) {
    check('D3', 'on-request 兜底面执行完整', false, String(err).slice(0, 300));
  } finally {
    mcpD3.child.kill('SIGKILL');
    await faceD3.close();
  }
}

// ===========================================================================
// E. spawned runtime（stub delegate，零配额）：capability 真面 + 路由活体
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
  const { rt, ready } = await spawnWithRetry({ port: 19021, extraEnv: { JUSCITE_MODEL: '' } });
  try {
    if (!ready) throw new Error('runtime not ready');
    const info = await req(rt, '/v1/runtime/info');
    const cap = info.json?.capabilities?.delegation;
    const diag = await req(rt, '/v1/runtime/delegation/diagnostics');
    // route liveness: create a real thread (no running turn on it) -> the
    // attribution gate answers the named 409 (never a stub 501/404-wildcard)
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'e1-no-run' } });
    const noTurn = await req(rt, '/v1/runtime/delegation/child-run', { method: 'POST', body: { threadId: th.json.id, prompt: 'x' } });
    check('E1', 'spawned runtime：capabilities.delegation 真面 {available,enabled:true,maxParallel:2,maxChildRuns:8}（打包树谎报面退役）+ diagnostics 200 + child-run 无 running turn → 409 turn_not_running（路由活体非 stub）',
      cap?.status === 'available' && cap?.enabled === true && cap?.available === true && cap?.maxParallel === 2 && cap?.maxChildRuns === 8
      && diag.status === 200 && diag.json?.enabled === true
      && noTurn.status === 409 && noTurn.json?.code === 'turn_not_running',
      `cap=${JSON.stringify(cap)} diag=${diag.status} noTurn=${noTurn.status}/${noTurn.json?.code}`);
  } catch (err) {
    check('E1', 'spawned runtime 面执行完整', false, String(err).slice(0, 300));
  } finally {
    cleanupRt(rt);
  }

  const off = spawnRt({ port: 19022, extraEnv: { JUSCITE_MODEL: '', JUSCITE_SUBAGENTS: 'off' } });
  try {
    const ready2 = await waitReady(off);
    if (!ready2) throw new Error('runtime(off) not ready');
    const info = await req(off, '/v1/runtime/info');
    const cap = info.json?.capabilities?.delegation;
    check('E2', 'JUSCITE_SUBAGENTS=off → capability face {status:disabled,enabled:false}（诚实关闭面，非谎报）',
      cap?.status === 'disabled' && cap?.enabled === false,
      `cap=${JSON.stringify(cap)}`);
  } catch (err) {
    check('E2', 'spawned runtime(off) 面执行完整', false, String(err).slice(0, 300));
  } finally {
    cleanupRt(off);
  }
}

process.exit(finish('probe-b7-delegation'));
