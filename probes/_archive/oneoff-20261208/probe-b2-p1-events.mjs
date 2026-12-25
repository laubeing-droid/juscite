#!/usr/bin/env node
/**
 * probe-b2-p1-events — B2「SPEC §3 P1 剩余事件族四件」回归守卫（ROADMAP B2 行：
 * pipeline_stage、tool_call_ready、tool_result_upload_wait、tool_storm_suppressed）。
 *
 * 守卫语义（缺陷已不在）：改动前四个 kind 全部零发射（contract-alignment-table
 * §3 缺失面；风暴断路器只断流不出事件）。本探针断言四个 kind 全部在位、载荷
 * 对齐技术储备原型 contracts/events.js 与渲染端实读点、触发点在真实业务路径上。任一回退
 * （kind 缺席/载荷字段失配/触发点悬空/风暴只断流不出事件）→ FAIL + exit 1。
 *
 * 载荷契约（技术储备原型 dist/contracts/events.js 只读审读；考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）：
 *   - tool_call_ready        {toolName(min1), callId(min1), readyCount(int>0)}
 *     （:123-128；渲染端 toolReadyFromEvent 读 callId/toolName，缺一整帧丢弃）
 *   - tool_result_upload_wait {status:'waiting', toolResultCount(int>=0)}
 *     （:129-133；渲染端读 turnId/timestamp/toolResultCount）
 *   - tool_storm_suppressed  {toolName(min1), callId(min1), message}
 *     （:134-139；渲染端读 callId/toolName/message/itemId）
 *   - pipeline_stage         {stage(12 值枚举 :43-56), label(min1)?, details?}
 *     （:172-177；渲染端 dispatch 无 case——技术储备原型同构死重量，seq 仍推水位）
 *
 * 触发点（真实业务路径，非合成广播）：
 *   - pipeline_stage：delegate 交换生命周期 setup→input_received→pre_send→
 *     post_send→response_received（技术储备原型 agent-loop.js:1618/:1822/:3039/:3068/:3264；
 *     stub 回退档同发——stub 也是真实路径）
 *   - tool_call_ready：内核工具 part 首见（调用已决定待执行；技术储备原型 item 落账后
 *     dispatch 前发射，agent-loop.js:3213-3219）
 *   - tool_result_upload_wait：同 turn 的 steer 续轮（step>0 交换）携带既有
 *     tool_result 再上传（agent-loop.js:1835-1845，toolResultCount>0 才发）
 *   - tool_storm_suppressed：FIX-19/BH-20 事件风暴断路器 trip 当刻（我方无技术储备原型
 *     dispatch 级断路器——内核自执行工具；具名映射到我们拥有的断路器，
 *     归因风暴现场的工具身份）
 *
 * Phase 1（spawnRt，stub delegate）：真实 HTTP/SSE 线材上 pipeline_stage 全程。
 * Phase 2（进程内真实 OpenCodeDelegate/TurnManager/EventBus/Store/HTTP server +
 *   假内核 client，零配额）：A 初始交换 stages；B tool_call_ready（双工具
 *   readyCount 递增）；C steer 续轮 upload_wait + response_received（含 SSE live）；
 *   D 无工具结果的 steer 不发 upload_wait；E 万帧工具事件风暴 → 断路器 trip →
 *   tool_storm_suppressed + failed + 具名 error（含 SSE live）。
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnRt, waitReady, req, openSse, parseFrames, collectSse, cleanupRt, makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();

/** Original PipelineStage enum (contracts/events.js:43-56) - read-only reference. */
const STAGE_ENUM = new Set([
  'setup', 'pre_start', 'post_start', 'input_received', 'input_cached', 'input_routed',
  'input_compressed', 'input_remembered', 'pre_send', 'post_send', 'prefix_stability_warning', 'response_received',
]);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** deep snake_case key scan (wire contract: camelCase at every depth). */
const snakeKeys = (v, path, out) => {
  if (v && typeof v === 'object') {
    for (const [k, val] of Object.entries(v)) {
      if (/^[a-z]+_[a-z]+$/.test(k)) out.push(`${path}.${k}`);
      snakeKeys(val, `${path}.${k}`, out);
    }
  }
  return out;
};
/** ordered subsequence match (pipeline stages may interleave with other kinds). */
const subsequence = (full, sub) => {
  let i = 0;
  for (const x of full) if (i < sub.length && x === sub[i]) i += 1;
  return i === sub.length;
};

// ===========================================================================
// Phase 1 — spawned runtime (stub delegate): pipeline_stage on the real wire
// ===========================================================================
const rt = spawnRt({ port: 18976 });
try {
  const ready = await waitReady(rt);
  check('EV-BOOT', 'runtime ready', Boolean(ready), rt.stderr.slice(-200));
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'p1-events' } });
  const turn = await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'pipeline on wire' } });
  const frames = await collectSse(rt, th.json.id, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'turn_completed'), 12000);
  const ps = frames.filter((f) => f.kind === 'pipeline_stage');
  check('PS-1', 'stub 档全程 pipeline_stage：setup→input_received→pre_send→post_send→response_received 有序子序列（5 段齐）',
    ps.length >= 5 && subsequence(ps.map((f) => f.data?.stage), ['setup', 'input_received', 'pre_send', 'post_send', 'response_received']),
    `stages=${ps.map((f) => f.data?.stage).join('>')}`);
  check('PS-2', '每帧载荷对齐 PipelineStageEvent：stage∈技术储备原型 12 值枚举 + label 非空串 + 平铺 camelCase（无 snake_case/无 payload 包装）+ ISO 时间戳',
    ps.every((f) => STAGE_ENUM.has(f.data?.stage) && typeof f.data?.label === 'string' && f.data.label.trim().length > 0
      && typeof f.data?.threadId === 'string' && typeof f.data?.turnId === 'string' && ISO.test(f.data?.timestamp ?? '')
      && f.data.payload === undefined && snakeKeys(f.data, `seq${f.seq}`, []).length === 0),
    ps.length ? JSON.stringify(ps[0].data).slice(0, 160) : 'no pipeline_stage frames');
  check('PS-3', 'details 键 camelCase（stepIndex/stopReason/toolCallCount 技术储备原型口径）且 input_received 携带 stepIndex=0',
    ps.filter((f) => f.data?.stage === 'input_received').every((f) => f.data?.details?.stepIndex === 0)
      && ps.every((f) => f.data?.details === undefined || snakeKeys(f.data.details, `seq${f.details ?? f.seq}`, []).length === 0),
    `inputReceived=${ps.filter((f) => f.data?.stage === 'input_received').length}`);
  const seqs = frames.map((f) => f.seq);
  check('PS-4', '全帧 seq 严格单调（pipeline_stage 帧占号落库，重放水位不被跳过）',
    seqs.length > 0 && seqs.every((s, i) => i === 0 || s > seqs[i - 1]), `frames=${frames.length} seq[${seqs[0]}..${seqs.at(-1)}]`);
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// Phase 2 — in-process real delegate + fake kernel + real HTTP/SSE face
// ===========================================================================
{
  const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { UserInputGate } = await imp('server/user-input-gate.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const PORT = 18977;
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-p1ev-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 1200 });
  const uigate = new UserInputGate();
  const guiTools = new GuiToolContext();
  const promptCalls = [];
  const handlers = [];
  let sessionNo = 0;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => { handlers.push(h); return () => { const i = handlers.indexOf(h); if (i >= 0) handlers.splice(i, 1); }; },
    sessionCreate: async () => `ses_${++sessionNo}`,
    sessionPromptAsync: async (sessionId, text, tools) => { promptCalls.push({ sessionId, text, tools }); },
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => ['bash', 'pkulaw-search', 'yuandian_search'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate, userInputGate: uigate }, store);
  const turns = new TurnManager(store, bus, delegate, 'auto', uigate);
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: PORT, dataDir, insecure: true, token: '', startedAt: new Date() },
    store, bus, turns, servedModel: 'glm-5.3-flash', guiTools, gate, userInputGate: uigate,
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', resolve);
  });
  const localRt = { base: `http://127.0.0.1:${PORT}`, token: '' };

  const push = (type, properties) => { for (const h of [...handlers]) h({ type, properties }); };
  const ledger = (threadId) => store.eventsSince(threadId, 0);
  const waitTurn = async (turnId, ms = 5000) => {
    const t0 = Date.now();
    for (;;) {
      const t = store.getTurn(turnId);
      if (t && t.status !== 'running' && t.status !== 'queued') return t.status;
      if (Date.now() - t0 > ms) return t?.status ?? 'timeout';
      await sleep(80);
    }
  };

  try {
    // ---- A. initial exchange: pipeline stages, fresh turn has no upload_wait ----
    const thA = store.createThread({ id: 'thread_a', title: 'A initial', status: 'idle', mode: 'agent' });
    const a = turns.startTurn('thread_a', { prompt: 'initial exchange' });
    await sleep(200); // delegate wires session + fires prompt_async
    const evA = ledger('thread_a');
    const stagesA = evA.filter((e) => e.kind === 'pipeline_stage');
    check('A-1', '初始交换 stages 有序：setup→input_received{stepIndex:0}→pre_send→post_send（技术储备原型每步序，agent-loop.js:1822/:3039/:3068）',
      subsequence(stagesA.map((e) => e.stage), ['setup', 'input_received', 'pre_send', 'post_send'])
        && stagesA.find((e) => e.stage === 'input_received')?.details?.stepIndex === 0
        && stagesA.every((e) => e.turnId === a.turnId),
      `stages=${stagesA.map((e) => e.stage).join('>')}`);

    // SSE live open BEFORE the tool push - later frames must arrive live
    const sseA = await openSse(localRt, 'thread_a', { sinceSeq: 0 });

    // ---- B. tool_call_ready on kernel tool part first sighting ----
    push('message.part.updated', { part: { id: 'tool1', type: 'tool', tool: 'pkulaw-search', state: { status: 'running', input: { q: 'x' } } } });
    push('message.part.updated', { part: { id: 'tool2', type: 'tool', tool: 'yuandian_search', state: { status: 'running', input: { q: 'y' } } } });
    await sleep(120);
    const ready = ledger('thread_a').filter((e) => e.kind === 'tool_call_ready');
    const started1 = ledger('thread_a').find((e) => e.kind === 'tool_call_started');
    check('B-1', '工具 part 首见 → tool_call_ready{toolName,callId,readyCount}（技术储备原型 ToolCallReadyEvent :123-128；itemId=工具 item id；位于 tool_call_started 之后）',
      ready.length === 2 && ready[0]?.toolName === 'pkulaw-search' && ready[0]?.callId === 'tool1' && ready[0]?.readyCount === 1
        && ready[1]?.toolName === 'yuandian_search' && ready[1]?.callId === 'tool2' && ready[1]?.readyCount === 2
        && typeof ready[0]?.itemId === 'string' && ready[0].itemId === started1?.item?.id && (ready[0].seq ?? 0) > (started1?.seq ?? 0),
      `ready=${JSON.stringify(ready.map((e) => ({ t: e.toolName, c: e.callId, n: e.readyCount })))}`);
    check('B-2', '渲染端实读门槛：每帧 callId/toolName 非空字符串（toolReadyFromEvent 缺一整帧丢弃，AppShell:4399-4417）',
      ready.every((e) => typeof e.callId === 'string' && e.callId.trim() && typeof e.toolName === 'string' && e.toolName.trim()),
      `frames=${ready.length}`);

    // ---- C. steer continuation re-uploads the turn's tool results ----
    push('message.part.updated', { part: { id: 'tool1', type: 'tool', tool: 'pkulaw-search', state: { status: 'completed', output: 'ok' } } });
    turns.steerTurn('thread_a', a.turnId, { text: 'steer 续轮' });
    await sleep(50);
    push('message.updated', { info: { id: 'msgA1', role: 'assistant', finish: 'stop' } }); // exchange 0 done, steer owed
    push('session.idle', {}); // steer exchange fires NOW
    await sleep(150);
    push('message.updated', { info: { id: 'msgA2', role: 'assistant', finish: 'stop' } }); // steer exchange done
    const statusC = await waitTurn(a.turnId);
    const evC = ledger('thread_a');
    const waitEv = evC.find((e) => e.kind === 'tool_result_upload_wait');
    const idx = (seq) => evC.findIndex((e) => e.seq === seq);
    const inRecv1 = evC.filter((e) => e.kind === 'pipeline_stage' && e.stage === 'input_received').at(-1);
    const preSend1 = evC.filter((e) => e.kind === 'pipeline_stage' && e.stage === 'pre_send').at(-1);
    check('C-1', 'steer 续轮（step>0）携带既有 tool_result：tool_result_upload_wait{status:"waiting",toolResultCount>=1}，序位 input_received 之后、pre_send 之前（技术储备原型 agent-loop.js:1835-1845）',
      statusC === 'completed' && waitEv?.status === 'waiting' && typeof waitEv?.toolResultCount === 'number' && waitEv.toolResultCount >= 1
        && inRecv1?.details?.stepIndex === 1 && idx(waitEv.seq) > idx(inRecv1.seq) && idx(waitEv.seq) < idx(preSend1.seq),
      `status=${statusC} upload=${JSON.stringify(waitEv ?? null)} step=${inRecv1?.details?.stepIndex}`);
    check('C-2', 'steer 文本真发内核（第二交换 prompt_async）且渲染端实读字段齐（turnId/timestamp）',
      promptCalls.length === 2 && promptCalls[1]?.text === 'steer 续轮' && typeof waitEv?.turnId === 'string' && ISO.test(waitEv?.timestamp ?? ''),
      `prompts=${JSON.stringify(promptCalls.map((c) => c.text))}`);
    const respRecv = evC.filter((e) => e.kind === 'pipeline_stage' && e.stage === 'response_received');
    check('C-3', 'response_received 每交换一发（2 交换 2 帧）携 {stopReason,toolCallCount}（技术储备原型 :3264 口径）',
      respRecv.length === 2 && respRecv[0]?.details?.stopReason === 'stop' && respRecv.every((e) => typeof e.details?.toolCallCount === 'number' && e.details.toolCallCount >= 1),
      `resp=${JSON.stringify(respRecv.map((e) => e.details))}`);
    sseA.abort();
    const liveA = parseFrames(sseA).filter((f) => ['tool_call_ready', 'tool_result_upload_wait', 'pipeline_stage'].includes(f.kind));
    check('C-4', 'SSE live 线材：tool_call_ready / tool_result_upload_wait / pipeline_stage 实时推送（非仅重放）',
      liveA.some((f) => f.kind === 'tool_call_ready') && liveA.some((f) => f.kind === 'tool_result_upload_wait') && liveA.some((f) => f.kind === 'pipeline_stage'),
      `live=${Object.keys(liveA.reduce((m, f) => ({ ...m, [f.kind]: 1 }), {})).join(',')}`);

    // ---- D. steer WITHOUT tool results must NOT emit upload_wait ----
    const thD = store.createThread({ id: 'thread_d', title: 'D no tools', status: 'idle', mode: 'agent' });
    const d = turns.startTurn('thread_d', { prompt: 'no tools here' });
    await sleep(200);
    turns.steerTurn('thread_d', d.turnId, { text: '纯文本 steer' });
    await sleep(50);
    push('message.updated', { info: { id: 'msgD1', role: 'assistant', finish: 'stop' } });
    push('session.idle', {});
    await sleep(150);
    push('message.updated', { info: { id: 'msgD2', role: 'assistant', finish: 'stop' } });
    const statusD = await waitTurn(d.turnId);
    const evD = ledger('thread_d');
    check('D-1', '无工具结果的 steer 续轮：不发 tool_result_upload_wait（技术储备原型 toolResultCount>0 才发）但 stages 照常（input_received stepIndex=1）',
      statusD === 'completed' && evD.filter((e) => e.kind === 'tool_result_upload_wait').length === 0
        && evD.filter((e) => e.kind === 'pipeline_stage' && e.stage === 'input_received').some((e) => e.details?.stepIndex === 1),
      `status=${statusD} uploadWait=${evD.filter((e) => e.kind === 'tool_result_upload_wait').length}`);

    // ---- E. event storm on tool frames -> breaker trips -> suppression event ----
    const thE = store.createThread({ id: 'thread_e', title: 'E storm', status: 'idle', mode: 'agent' });
    const e = turns.startTurn('thread_e', { prompt: 'storm' });
    await sleep(200);
    push('message.part.updated', { part: { id: 'toolS', type: 'tool', tool: 'pkulaw-search', state: { status: 'running', input: { q: 'storm' } } } });
    await sleep(60);
    // live SSE from the pre-storm watermark (no 10k-frame replay into the socket)
    const sseE = await openSse(localRt, 'thread_e', { sinceSeq: ledger('thread_e').at(-1)?.seq ?? 0 });
    for (let i = 0; i < 10050; i++) {
      // alternating status churn: every push mutates the tool item (item_updated
      // carries the tool identity the breaker will attribute the cut to)
      push('message.part.updated', { part: { id: 'toolS', type: 'tool', tool: 'pkulaw-search', state: { status: i % 2 ? 'pending' : 'running', input: { q: 'storm' } } } });
    }
    const statusE = await waitTurn(e.turnId, 15000);
    const evE = ledger('thread_e');
    const supp = evE.find((ev) => ev.kind === 'tool_storm_suppressed');
    const errE = evE.find((ev) => ev.kind === 'error');
    const terminals = evE.filter((ev) => ['turn_completed', 'turn_failed', 'turn_aborted'].includes(ev.kind));
    check('E-1', '万帧工具事件风暴 → 断路器 trip：turn failed + 单终态 turn_failed + 具名 error（"event storm breaker"）',
      statusE === 'failed' && terminals.length === 1 && terminals[0]?.kind === 'turn_failed' && /event storm breaker/.test(String(errE?.message ?? '')),
      `status=${statusE} terminals=${terminals.map((t) => t.kind).join(',')} err=${JSON.stringify(errE?.message ?? null)}`);
    check('E-2', '断路器 trip 发射 tool_storm_suppressed{toolName,callId,message}（技术储备原型 ToolStormSuppressedEvent :134-139；归因风暴现场工具；序位先于 error 帧）',
      supp?.toolName === 'pkulaw-search' && supp?.callId === 'toolS' && typeof supp?.message === 'string' && /tool storm suppressed/.test(supp.message)
        && supp.turnId === e.turnId && typeof supp?.itemId === 'string' && supp.seq < (errE?.seq ?? Infinity),
      `suppressed=${JSON.stringify(supp ? { toolName: supp.toolName, callId: supp.callId, message: supp.message } : null)}`);
    check('E-3', '渲染端实读门槛：callId/toolName 非空字符串（runtimeStatusFromEvent 缺一整帧丢弃，AppShell:4453-4467）',
      typeof supp?.callId === 'string' && supp.callId.trim() !== '' && typeof supp?.toolName === 'string' && supp.toolName.trim() !== '',
      `callId=${JSON.stringify(supp?.callId)} toolName=${JSON.stringify(supp?.toolName)}`);
    await sleep(300);
    sseE.abort();
    const liveSupp = parseFrames(sseE).find((f) => f.kind === 'tool_storm_suppressed');
    check('E-4', 'SSE live 线材：tool_storm_suppressed 实时推送（壳抑制卡可见，非仅重放）',
      Boolean(liveSupp) && liveSupp.data?.callId === 'toolS' && liveSupp.data?.toolName === 'pkulaw-search',
      liveSupp ? `seq=${liveSupp.seq}` : 'no live suppression frame');
  } finally {
    await new Promise((r) => server.close(r));
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle; disposable */ }
  }
}

const code = finish('probe-b2-p1-events');
process.exit(code);
