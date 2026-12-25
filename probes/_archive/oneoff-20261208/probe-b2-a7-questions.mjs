#!/usr/bin/env node
/**
 * probe-b2-a7-questions — A7 用户输入追问（ROADMAP B2 行 A7；验收 = ROADMAP
 * A7 DoD「模型追问 → questions[] 壳表单 → 裁决回填 → 对话继续」+ 审计底册
 * .tmp-bughunt/audit/named-caliber-1.md §A7 ③）。
 *
 * 【#165 S4R 具名判定 2026-11-30（§6.1 行6）】**合成旧协议夹具**：经 rig import
 * 旧内核委托（delegate/opencode-delegate.js，假内核 client 手推帧）——旧委托源
 * 文件已随 #165 S2 清退出树，rig import 断链=本探针现不可运行（HEAD 既存红，非
 * 本步引入）。追问等价回归面已由现役探针承接（probe-s4-queue-legacy 追问/回填段、
 * probe-s3-serialized-tools、probe-approvals）。S6 换真 Pi+合成供应商刷新（方案
 * §6.1 行6 本轮归属），刷新前保留本夹具不删不改断言。
 *
 * 回归守卫语义（缺陷已不在）：改动前用户输入追问 = 0%（模型侧零追问工具、
 * user_input_requested/resolved 零发射、裁决端点 501 具名 stub、无 gate、无
 * kind:'user_input' item）；本探针断言全链在位。任一回退（501/stub/无事件/
 * 无裁决/挂起不收敛）→ FAIL + exit 1。
 *
 * 链路（架构落位 = A6 同款执行器门，审计 §A7 ②-1 + §A6 ②-1 考古结论：
 * 1.19.5 内核对 MCP 调用无 permission 门，juscite-gui MCP local server 是
 * 模型侧工具载体）：
 *   内核模型调用 user_input/request_user_input（juscite-gui MCP，双名同实现）
 *   → delegate 感知 tool part（guiTools.record 归因线程）
 *   → MCP 执行器 POST /v1/runtime/user-inputs/ask（不进审批门：GUI 门工具豁免）
 *   → runtime 归一化 questions[] → kind:'user_input' item 落库
 *   → user_input_requested {inputId,status:'pending',prompt,questions[]}（SSE
 *     live 帧，壳表单渲染字段齐备：header/id/question/options{label,description}）
 *   → 壳表单 POST /v1/user-inputs/{id} {answers:[{id,label,value}]}（+旧拼写
 *     /v1/user-input/{id}；{cancelled:true}）
 *   → gate 释放 → ask 长轮询返回 resolution 作为工具输出 → 内核同 turn 继续
 *     （turn 不失上下文）；cancelled → 工具输出 isError、对话不挂起。
 *
 * 收敛口径（审计 §A7 ②-4）：interrupt/护栏/hardcap → delegate 收尾
 * cancelTurn → pending 输入 cancelled + user_input_resolved，迟到裁决 409。
 * 静默护栏豁免：挂起等用户 ≠ 内核静默（技术储备原型 150s 只罩 model.stream()，
 * agent-loop.js:169-178）；硬上限仍兜底 —— 本探针以 pendingOfTurn 谐振检查
 * （watchdog tick 实际咨询 gate）+ hardcap 收敛子进程档覆盖；150s 真值不重测
 * （probe-stress-longsession 口径，见 probe-regress-guardrails 头注）。
 *
 * Phase 1（spawnRt，stub delegate，HTTP 面）：裁决端点真身（404/400 语义 +
 * 旧拼写，不再 501）。
 * Phase 2（进程内全链：真实 OpenCodeDelegate/TurnManager/EventBus/Store/
 * UserInputGate/HTTP server + 假内核 client，零配额）：
 *   A 结构化问：ask questions[] → SSE live user_input_requested（归一化：header/
 *     id 缺省、非法问丢弃、options 归一）+ item 落库 + 409 无运行 turn 面貌
 *   B 裁决回填：POST answers → 200 {inputId,status,answers} → ask 返 resolution
 *     → user_input_resolved submitted → 内核续流同 turn completed（不重发 prompt）
 *   C 重复裁决 409
 *   D 取消路径：cancelled → 200 无 answers → 工具输出 cancelled 语义 → 对话继续
 *   E abort→cancelled：interrupt → delegate 收尾 → resolved cancelled + 迟到 409
 *   F 静默豁免谐振：parked 时 watchdog tick 咨询 pendingOfTurn（咨询即接线）
 * G 子进程档（hardcap 2500ms）：无人应答 → turn 收敛 aborted + 输入 cancelled
 *     + 线程解锁（防僵尸挂起）
 * Phase 3（真实 tools/mcp-server.js 子进程 + 真实 runtime HTTP face）：
 *   H 工具目录：user_input/request_user_input 在册，schema 声明 questions[]
 *   I 端到端：MCP user_input 真挂起（on-request 策略零审批卡）→ requested 在账
 *     → POST 回填 → MCP 返 answers（对话续）
 *   J 取消：request_user_input 自由问默认单问归一 → 旧拼写端点 cancelled →
 *     MCP isError=true {status:'cancelled'}
 *   K delegate 感知归因：双线程双 turn，user_input part 归因线程 B（精确工具
 *     记录压过更新的他工具记录）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnRt, waitReady, req, openSse, parseFrames, cleanupRt, makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();

// ===========================================================================
// Phase 1 — spawned runtime (stub delegate): adjudication endpoint face
// ===========================================================================
const rt = spawnRt({ port: 18973 });
try {
  const ready = await waitReady(rt);
  check('A7-BOOT', 'runtime ready', Boolean(ready), rt.stderr.slice(-200));
  const unknown = await req(rt, '/v1/user-inputs/in_none_1', { method: 'POST', body: { answers: [{ id: 'q1', label: 'Q1', value: 'v' }] } });
  check('EP-1', 'POST /v1/user-inputs/{未知id} → 404 not_found（技术储备原型语义，非 501）',
    unknown.status === 404 && unknown.json?.code === 'not_found' && /user input not found/.test(String(unknown.json?.message)), `${unknown.status} ${unknown.json?.code}`);
  const legacy = await req(rt, '/v1/user-input/in_none_1', { method: 'POST', body: { cancelled: true } });
  check('EP-2', '旧拼写 POST /v1/user-input/{id} 同面孔（404，非 501）',
    legacy.status === 404 && legacy.json?.code === 'not_found', `${legacy.status} ${legacy.json?.code}`);
  const badType = await req(rt, '/v1/user-inputs/in_none_1', { method: 'POST', body: { cancelled: 'yes' } });
  check('EP-3', 'cancelled 非布尔 → 400 validation_error', badType.status === 400 && badType.json?.code === 'validation_error', `${badType.status} ${badType.json?.code}`);
  const badAnswer = await req(rt, '/v1/user-inputs/in_none_1', { method: 'POST', body: { answers: [{ id: '', label: 'x', value: '' }] } });
  check('EP-4', 'answers[].id 空 → 400 validation_error（zod min(1) 口径）', badAnswer.status === 400 && badAnswer.json?.code === 'validation_error', `${badAnswer.status} ${badAnswer.json?.code}`);
  const emptyBody = await req(rt, '/v1/user-inputs/in_none_1', { method: 'POST', body: {} });
  check('EP-5', '空对象 body 合法（answers/cancelled 均可选）→ 未知 id 仍 404', emptyBody.status === 404 && emptyBody.json?.code === 'not_found', `${emptyBody.status}`);
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// Phase 2 — in-process full chain: real delegate/manager/gate/server + fake kernel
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

  const PORT = 18974;
  const makeRig = async ({ port = PORT, spyGate = false } = {}) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'juscite-a7-'));
    const store = openStore(dataDir);
    const bus = new EventBus(store);
    const gate = new ApprovalGate(store, bus, { timeoutMs: 1200 });
    const uigate = new UserInputGate();
    const guiTools = new GuiToolContext();
    const promptCalls = [];
    const replies = [];
    const handlers = [];
    let sessionNo = 0;
    const fakeClient = {
      ensurePump: async () => {},
      onEvent: (h) => { handlers.push(h); return () => { const i = handlers.indexOf(h); if (i >= 0) handlers.splice(i, 1); }; },
      sessionCreate: async () => `ses_${++sessionNo}`,
      sessionPromptAsync: async (sessionId, text, tools) => { promptCalls.push({ sessionId, text, tools }); },
      sessionAbort: async () => {},
      sessionPermissionReply: async (sessionId, permissionId, response) => { replies.push({ sessionId, permissionId, response }); },
      toolIds: async () => ['bash', 'juscite-gui_user_input', 'juscite-gui_get_goal'],
      health: async () => ({ healthy: true }),
      providers: async () => ({}),
    };
    const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
    const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate, userInputGate: uigate }, store);
    // silence-guardrail seam: wrap the gate so the probe can observe the
    // watchdog CONSULTING pendingOfTurn (spyGate scenarios only)
    const spy = [];
    const turns = new TurnManager(store, bus, delegate, 'auto', spyGate
      ? { pendingOfTurn: (turnId) => { spy.push(turnId); return uigate.pendingOfTurn(turnId); } }
      : uigate);
    const server = createHttpServer({
      config: { host: '127.0.0.1', port, dataDir, insecure: true, token: '', startedAt: new Date() },
      store, bus, turns, servedModel: 'glm-5.3-flash', guiTools, gate, userInputGate: uigate,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    const localRt = { base: `http://127.0.0.1:${port}`, token: '' };
    const push = (type, properties) => { for (const h of [...handlers]) h({ type, properties }); };
    const ledger = (threadId) => store.eventsSince(threadId, 0);
    const items = (turnId) => store.listItemsOfTurn(turnId);
    const waitTurn = async (turnId, status, ms = 5000) => {
      const t0 = Date.now();
      for (;;) {
        const t = store.getTurn(turnId);
        if (t?.status === status) return true;
        if (t && t.status !== 'running' && t.status !== 'queued') return false;
        if (Date.now() - t0 > ms) return false;
        await sleep(100);
      }
    };
    const waitRequested = async (threadId, ms = 4000) => {
      const t0 = Date.now();
      for (;;) {
        const ev = ledger(threadId).find((e) => e.kind === 'user_input_requested');
        if (ev) return ev;
        if (Date.now() - t0 > ms) return undefined;
        await sleep(80);
      }
    };
    const ask = (body) => req(localRt, '/v1/runtime/user-inputs/ask', { method: 'POST', body });
    const close = async () => { await new Promise((r) => server.close(r)); try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle; disposable */ } };
    return { store, bus, gate, uigate, guiTools, turns, replies, promptCalls, spy, push, ledger, items, waitTurn, waitRequested, ask, localRt, close };
  };

  // ---- A. 结构化问：questions 机制 + 事件字段 + 归一化 + item 落库 ----
  {
    const rig = await makeRig();
    try {
      const th = rig.store.createThread({ id: 'thread_a', title: 'A 结构化问', status: 'idle', mode: 'agent' });
      const noTurn = await rig.ask({ threadId: 'thread_a', prompt: '无运行 turn' });
      check('UI-0', '无运行 turn 的 ask → 409 turn_not_running（fail-closed，不静默挂起）',
        noTurn.status === 409 && noTurn.json?.code === 'turn_not_running', `${noTurn.status} ${noTurn.json?.code}`);

      const started = rig.turns.startTurn('thread_a', { prompt: '起草文书前确认需求' });
      await sleep(200); // delegate wires session + fires prompt_async
      // ① delegate 感知：内核 user_input tool part → guiTools.record（gui 枚举接线）
      rig.push('message.part.updated', { sessionID: 'ses_1', part: { id: 'part_a1', type: 'tool', tool: 'juscite-gui_user_input', state: { status: 'running', input: { prompt: '请确认' } } } });
      const ctx = await req(rig.localRt, '/v1/runtime/gui-tool-context?tool=user_input');
      check('CTX-1', 'delegate 感知内核 user_input tool part → gui-tool-context 归因本线程（枚举接线）',
        ctx.status === 200 && ctx.json?.threadId === 'thread_a', `${ctx.status} ${ctx.text.slice(0, 120)}`);

      // SSE live open BEFORE the ask - proves the form frame streams live
      const sse = await openSse(rig.localRt, 'thread_a', { sinceSeq: 0 });
      const askPromise = rig.ask({
        threadId: 'thread_a',
        prompt: '起诉前请确认两点',
        questions: [
          { header: '文书', id: 'doc_type', question: '需要哪种文书?', options: [{ label: '起诉状', description: '民事起诉状' }, { label: '答辩状' }] },
          { question: '标的额是多少?' },
          { header: '非法问', question: '' }, // 无问句 → 丢弃（技术储备原型 normalizeUserInputQuestion null 路径）
        ],
      });
      const reqEv = await rig.waitRequested('thread_a');
      sse.abort();
      const liveFrames = parseFrames(sse).filter((f) => f.kind === 'user_input_requested');
      check('UI-1', 'ask → SSE live user_input_requested（inputId/status/prompt/questions 壳表单完整字段）',
        liveFrames.length === 1 && liveFrames[0].data?.inputId === reqEv?.inputId && liveFrames[0].data?.status === 'pending'
          && liveFrames[0].data?.prompt === '起诉前请确认两点' && Array.isArray(liveFrames[0].data?.questions) && liveFrames[0].data?.questions.length === 2
          && liveFrames[0].data?.threadId === 'thread_a' && liveFrames[0].data?.turnId === started.turnId && liveFrames[0].data?.itemId !== undefined,
        JSON.stringify(liveFrames[0]?.data ?? null).slice(0, 220));
      const qs = reqEv?.questions ?? [];
      check('UI-2', 'questions 归一化对齐技术储备原型：显式 header/id 保留 + options 补 description 缺省；缺省 header=Question N、id={inputId}_n；非法问丢弃',
        qs[0]?.header === '文书' && qs[0]?.id === 'doc_type' && qs[0]?.options?.[0]?.label === '起诉状' && qs[0]?.options?.[0]?.description === '民事起诉状'
          && qs[0]?.options?.[1]?.label === '答辩状' && qs[0]?.options?.[1]?.description === ''
          && qs[1]?.header === 'Question 2' && qs[1]?.id === `${reqEv?.inputId}_2` && qs[1]?.options?.length === 0,
        JSON.stringify(qs));
      const uiItems = rig.items(started.turnId).filter((i) => i.kind === 'user_input');
      check('UI-3', 'kind:user_input item 落库：{inputId,prompt,questions,status:pending}（历史重建块原料）+ item_created 在账',
        uiItems.length === 1 && uiItems[0]?.inputId === reqEv?.inputId && uiItems[0]?.prompt === '起诉前请确认两点'
          && uiItems[0]?.questions?.length === 2 && uiItems[0]?.status === 'pending' && uiItems[0]?.role === 'tool'
          && rig.ledger('thread_a').some((e) => e.kind === 'item_created' && e.itemId === uiItems[0].id),
        JSON.stringify(uiItems.map((i) => ({ kind: i.kind, inputId: i.inputId, status: i.status }))));

      // ---- B. 裁决回填 → 对话继续（同 turn 不失上下文）----
      const q2id = `${reqEv.inputId}_2`;
      const resolve1 = await req(rig.localRt, `/v1/user-inputs/${reqEv.inputId}`, { method: 'POST', body: { answers: [{ id: 'doc_type', label: '起诉状', value: '起诉状' }, { id: q2id, label: '标的额', value: '50万元' }] } });
      check('UI-4', 'POST answers → 200 {inputId,status:"submitted",answers}（技术储备原型 UserInputResolveResponse）',
        resolve1.status === 200 && resolve1.json?.inputId === reqEv.inputId && resolve1.json?.status === 'submitted' && resolve1.json?.answers?.length === 2
          && resolve1.json?.answers?.[1]?.value === '50万元',
        `${resolve1.status} ${resolve1.text.slice(0, 160)}`);
      const askOut = await askPromise;
      check('UI-5', 'ask 长轮询返回 resolution（工具输出=答案回填）',
        askOut.status === 200 && askOut.json?.status === 'submitted' && askOut.json?.inputId === reqEv.inputId && askOut.json?.answers?.length === 2,
        `${askOut.status} ${askOut.text.slice(0, 160)}`);
      const resolvedEv = rig.ledger('thread_a').find((e) => e.kind === 'user_input_resolved');
      check('UI-6', '账本 user_input_resolved {status:"submitted"}（SSE 重放复原表单终态）+ item 状态 submitted',
        resolvedEv?.status === 'submitted' && resolvedEv?.inputId === reqEv.inputId
          && rig.items(started.turnId).find((i) => i.kind === 'user_input')?.status === 'submitted',
        JSON.stringify(resolvedEv ?? null));
      // kernel continues the SAME turn (no second prompt; tool part completes; idle settles)
      const promptCountBefore = rig.promptCalls.length;
      rig.push('message.part.updated', { sessionID: 'ses_1', part: { id: 'part_a1', type: 'tool', tool: 'juscite-gui_user_input', state: { status: 'completed', output: JSON.stringify(askOut.json), input: {} } } });
      rig.push('message.updated', { info: { role: 'assistant', id: 'msg_a1', finish: 'stop' } });
      rig.push('session.idle', {});
      const done = await rig.waitTurn(started.turnId, 'completed');
      check('UI-7', '对话继续：同 turn completed、prompt 不重发（turn 不失上下文）',
        done && rig.promptCalls.length === promptCountBefore, JSON.stringify({ done, prompts: rig.promptCalls.length, before: promptCountBefore }));
      const again = await req(rig.localRt, `/v1/user-inputs/${reqEv.inputId}`, { method: 'POST', body: { cancelled: true } });
      check('UI-8', '重复裁决 → 409 conflict（already resolved）', again.status === 409 && again.json?.code === 'conflict' && /already resolved/.test(String(again.json?.message)), `${again.status} ${again.json?.code}`);
    } finally {
      await rig.close();
    }
  }

  // ---- D. 取消路径（自由问归一化 + cancelled + 对话不挂起）----
  {
    const rig = await makeRig();
    try {
      const th = rig.store.createThread({ id: 'thread_d', title: 'D 取消', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_d', { prompt: '补充材料' });
      await sleep(200);
      const askPromise = rig.ask({ threadId: 'thread_d', message: '请补充当事人身份信息' });
      const reqEv = await rig.waitRequested('thread_d');
      check('UI-9', '自由问（message 别名）→ 默认单问 {header:"Input",id=inputId,question=prompt,options:[]}（技术储备原型 normalize 路径）',
        Boolean(reqEv) && reqEv?.questions?.length === 1 && reqEv?.questions?.[0]?.header === 'Input'
          && reqEv?.questions?.[0]?.id === reqEv?.inputId && reqEv?.questions?.[0]?.question === '请补充当事人身份信息' && reqEv?.questions?.[0]?.options?.length === 0,
        JSON.stringify(reqEv?.questions ?? null));
      const cancel = await req(rig.localRt, `/v1/user-inputs/${reqEv.inputId}`, { method: 'POST', body: { cancelled: true } });
      check('UI-10', 'POST cancelled → 200 {inputId,status:"cancelled"} 且无 answers 字段',
        cancel.status === 200 && cancel.json?.status === 'cancelled' && cancel.json?.answers === undefined, `${cancel.status} ${cancel.text.slice(0, 120)}`);
      const askOut = await askPromise;
      check('UI-11', 'ask 返回 cancelled（工具输出 isError 语义的 runtime 侧原料）',
        askOut.status === 200 && askOut.json?.status === 'cancelled' && askOut.json?.answers === undefined, `${askOut.status} ${askOut.text.slice(0, 120)}`);
      rig.ledger('thread_d');
      const resolvedEv = rig.ledger('thread_d').find((e) => e.kind === 'user_input_resolved');
      check('UI-12', 'user_input_resolved cancelled + item cancelled', resolvedEv?.status === 'cancelled'
        && rig.items(started.turnId).find((i) => i.kind === 'user_input')?.status === 'cancelled', JSON.stringify(resolvedEv ?? null));
      rig.push('session.idle', {});
      const done = await rig.waitTurn(started.turnId, 'completed');
      check('UI-13', '取消后对话不挂起：同 turn 收敛 completed', done, JSON.stringify(rig.store.getTurn(started.turnId)));
    } finally {
      await rig.close();
    }
  }

  // ---- E. abort→cancelled 传播（interrupt 收敛 pending 输入）----
  {
    const rig = await makeRig();
    try {
      const th = rig.store.createThread({ id: 'thread_e', title: 'E 中断', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_e', { prompt: '先问再算' });
      await sleep(200);
      const askPromise = rig.ask({ threadId: 'thread_e', prompt: '要继续吗?' });
      const reqEv = await rig.waitRequested('thread_e');
      check('UI-14', '挂起中：requested 在账、gate pending', Boolean(reqEv) && rig.uigate.pendingOfTurn(started.turnId) === true, JSON.stringify(reqEv?.inputId ?? null));
      rig.turns.interruptTurn('thread_e', started.turnId, false);
      const askOut = await askPromise;
      const resolvedEv = rig.ledger('thread_e').find((e) => e.kind === 'user_input_resolved');
      check('UI-15', 'interrupt → delegate 收尾 cancelTurn：ask 返 cancelled + resolved cancelled + item cancelled（防僵尸挂起）',
        askOut.json?.status === 'cancelled' && resolvedEv?.status === 'cancelled'
          && rig.items(started.turnId).find((i) => i.kind === 'user_input')?.status === 'cancelled',
        JSON.stringify({ ask: askOut.json, resolved: resolvedEv?.status }));
      const late = await req(rig.localRt, `/v1/user-inputs/${reqEv.inputId}`, { method: 'POST', body: { answers: [{ id: 'q', label: 'q', value: '迟到的' }] } });
      check('UI-16', '中断后迟到裁决 → 409 conflict；turn 终态 aborted',
        late.status === 409 && rig.store.getTurn(started.turnId)?.status === 'aborted', `${late.status} ${rig.store.getTurn(started.turnId)?.status}`);
    } finally {
      await rig.close();
    }
  }

  // ---- F. 静默豁免谐振：parked 时 watchdog tick 咨询 pendingOfTurn ----
  {
    const rig = await makeRig({ spyGate: true });
    try {
      const th = rig.store.createThread({ id: 'thread_f', title: 'F 静默豁免', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_f', { prompt: '等人回答' });
      await sleep(200);
      void rig.ask({ threadId: 'thread_f', prompt: '静默豁免检查' }).then(() => {});
      await rig.waitRequested('thread_f');
      await sleep(6500); // > watchdog tick (5s): the silence check ran with the input pending
      check('SIL-1', '静默护栏谐振：watchdog tick 咨询 pendingOfTurn（挂起=等人，非内核静默）且咨询的是本 turn',
        rig.spy.some((id) => id === started.turnId), JSON.stringify({ consultations: rig.spy.length }));
      check('SIL-2', 'parked 输入不触发护栏：无 silence error 事件、turn 仍 running',
        rig.store.getTurn(started.turnId)?.status === 'running' && !rig.ledger('thread_f').some((e) => e.kind === 'error' && /silent/i.test(String(e.message ?? ''))),
        JSON.stringify(rig.store.getTurn(started.turnId)?.status));
      rig.turns.interruptTurn('thread_f', started.turnId, false);
      await sleep(200);
    } finally {
      await rig.close();
    }
  }
}

// ===========================================================================
// G — child process: unanswered park converges via the turn hard cap
// (env JUSCITE_TURN_HARD_CAP_MS=2500; the §11 hard cap is the park's bound)
// ===========================================================================
{
  const CHILD_SRC = `
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const imp = (rel) => import(pathToFileURL(join(${JSON.stringify(REPO_ROOT)}, 'runtime', 'dist', rel)).href);
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { TurnManager } = await imp('delegate/turn-manager.js');
const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
const { UserInputGate, askUserInput } = await imp('server/user-input-gate.js');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-a7-hc-'));
const store = openStore(dataDir);
const bus = new EventBus(store);
const uigate = new UserInputGate();
let handler = null;
const fakeClient = {
  ensurePump: async () => {}, onEvent: (h) => { handler = h; return () => { handler = null; }; },
  sessionCreate: async () => 'ses_hc', sessionPromptAsync: async () => {}, sessionAbort: async () => {},
  sessionPermissionReply: async () => {}, toolIds: async () => ['bash'], health: async () => ({ healthy: true }), providers: async () => ({}),
};
const sidecar = { ensureReady: async () => ({}), getEndpoint: () => ({}) };
const delegate = new OpenCodeDelegate(sidecar, fakeClient, { userInputGate: uigate }, store);
const turns = new TurnManager(store, bus, delegate, 'auto', uigate);
store.createThread({ id: 'thread_hc', title: 'hc', status: 'idle', mode: 'agent' });
const started = turns.startTurn('thread_hc', { prompt: 'hardcap park' });
await new Promise((r) => setTimeout(r, 200));
const resolution = await askUserInput(uigate, store, bus, { threadId: 'thread_hc', prompt: '慢慢答' });
const resolvedEv = store.eventsSince('thread_hc', 0).find((e) => e.kind === 'user_input_resolved');
const turnAfter = store.getTurn(started.turnId);
const item = store.listItemsOfTurn(started.turnId).find((i) => i.kind === 'user_input');
const unlocked = (() => { try { turns.startTurn('thread_hc', { prompt: '线程解锁检查' }); return true; } catch { return false; } })();
console.log('HC_RESULT ' + JSON.stringify({
  resolutionStatus: resolution.status,
  turnStatus: turnAfter?.status,
  resolvedEvStatus: resolvedEv?.status,
  itemStatus: item?.status,
  lateResolveRefused: uigate.resolve(resolution.inputId, { status: 'cancelled' }) === false,
  threadUnlocked: unlocked,
}));
try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
`;
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', CHILD_SRC], {
    env: { ...process.env, JUSCITE_TURN_HARD_CAP_MS: '2500' },
    encoding: 'utf8',
    timeout: 30000,
  });
  const line = (child.stdout ?? '').split('\n').find((l) => l.startsWith('HC_RESULT '));
  const r = line ? JSON.parse(line.slice('HC_RESULT '.length)) : null;
  check('HC-1', '无人应答 → 硬上限兜底：turn 收敛 aborted + ask 返 cancelled + resolved cancelled + item cancelled',
    r?.resolutionStatus === 'cancelled' && r?.turnStatus === 'aborted' && r?.resolvedEvStatus === 'cancelled' && r?.itemStatus === 'cancelled',
    `${JSON.stringify(r)} stderr=${(child.stderr ?? '').slice(-200)}`);
  check('HC-2', '收敛后迟到 gate.resolve 拒绝（409 面）+ 线程解锁（无僵尸挂起）',
    r?.lateResolveRefused === true && r?.threadUnlocked === true, JSON.stringify(r));
}

// ===========================================================================
// Phase 3 — real tools/mcp-server.js subprocess + real runtime HTTP face
// (the model-side tool carrier; on-request policy proves the approval exemption)
// ===========================================================================
{
  const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
  if (!existsSync(MCP_ENTRY)) {
    check('MCP-0', 'mcp-server.js built', false, MCP_ENTRY);
  } else {
    const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
    const { openStore } = await imp('store/db.js');
    const { EventBus } = await imp('server/events.js');
    const { TurnManager } = await imp('delegate/turn-manager.js');
    const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
    const { ApprovalGate } = await imp('server/approval-gate.js');
    const { GuiToolContext } = await imp('server/gui-tools.js');
    const { UserInputGate } = await imp('server/user-input-gate.js');
    const { createHttpServer } = await imp('server/http-server.js');

    const PORT = 18975;
    const dataDir = mkdtempSync(join(tmpdir(), 'juscite-a7-mcp-'));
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
      toolIds: async () => ['bash', 'juscite-gui_user_input', 'juscite-gui_get_goal'],
      health: async () => ({ healthy: true }),
      providers: async () => ({}),
    };
    const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
    const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate, userInputGate: uigate }, store);
    const turns = new TurnManager(store, bus, delegate, 'on-request', uigate);
    const server = createHttpServer({
      config: { host: '127.0.0.1', port: PORT, dataDir, insecure: true, token: '', approvalPolicy: 'on-request', startedAt: new Date() },
      store, bus, turns, servedModel: 'glm-5.3-flash', guiTools, gate, userInputGate: uigate,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(PORT, '127.0.0.1', resolve);
    });
    const localRt = { base: `http://127.0.0.1:${PORT}`, token: '' };

    const mcp = spawn(process.execPath, [MCP_ENTRY], {
      env: { ...process.env, JUSCITE_RUNTIME_URL: localRt.base, JUSCITE_RUNTIME_TOKEN: '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let mcpErr = '';
    mcp.stderr.on('data', (d) => (mcpErr += String(d)));
    const pending = new Map();
    let nextId = 1;
    let buf = '';
    mcp.stdout.on('data', (d) => {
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
        } catch { /* skip */ }
      }
    });
    const rpc = (method, params) =>
      new Promise((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    const notify = (method, params) => mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    const callTool = async (name, args) => {
      const res = await rpc('tools/call', { name, arguments: args });
      const text = res.result?.content?.[0]?.text;
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { /* keep raw */ }
      return { isError: res.result?.isError === true, parsed, raw: text };
    };
    const push = (type, properties) => { for (const h of [...handlers]) h({ type, properties }); };
    const ledger = (threadId) => store.eventsSince(threadId, 0);
    const waitRequested = async (threadId, notId, ms = 4000) => {
      const t0 = Date.now();
      for (;;) {
        const all = ledger(threadId).filter((e) => e.kind === 'user_input_requested');
        const ev = all.at(-1);
        if (ev && ev.inputId !== notId) return ev;
        if (Date.now() - t0 > ms) return undefined;
        await sleep(80);
      }
    };

    try {
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
      notify('notifications/initialized', {});

      // ---- H. tool catalog ----
      const list = await rpc('tools/list', {});
      const names = (list.result?.tools ?? []).map((t) => t.name);
      const uiTool = (list.result?.tools ?? []).find((t) => t.name === 'user_input');
      check('MCP-1', 'MCP 目录含 user_input + request_user_input（双名同实现，技术储备原型面）且 schema 声明 questions[] 结构问',
        names.includes('user_input') && names.includes('request_user_input')
          && uiTool?.inputSchema?.properties?.questions?.type === 'array' && uiTool?.inputSchema?.properties?.prompt?.type === 'string',
        JSON.stringify(names));

      // ---- I. end-to-end through the real executor (on-request policy) ----
      store.createThread({ id: 'thread_i', title: 'I 端到端', status: 'idle', mode: 'agent' });
      const started = turns.startTurn('thread_i', { prompt: '起草起诉状前追问' });
      await sleep(200);
      // ① delegate 感知：内核 tool part（kernel MCP id 形态 juscite-gui_user_input）
      push('message.part.updated', { sessionID: 'ses_1', part: { id: 'part_i1', type: 'tool', tool: 'juscite-gui_user_input', state: { status: 'running', input: {} } } });
      const askPromise = callTool('user_input', {
        prompt: '起诉前请确认',
        questions: [{ id: 'doc_type', question: '文书类型?', options: [{ label: '起诉状', description: '民事起诉状' }, { label: '答辩状', description: '民事答辩状' }] }],
      });
      const asked = await waitRequested('thread_i');
      check('MCP-2', 'MCP user_input 真挂起 → user_input_requested 在账（inputId/prompt/questions 完整）',
        Boolean(asked) && String(asked?.inputId).startsWith('in_') && asked?.prompt === '起诉前请确认'
          && asked?.questions?.[0]?.id === 'doc_type' && asked?.questions?.[0]?.options?.length === 2,
        JSON.stringify(asked ?? null));
      let mcpSettled = false;
      askPromise.then(() => { mcpSettled = true; });
      await sleep(250);
      check('MCP-3', '裁决前 MCP 调用保持挂起（真等用户，不是先斩后奏）+ on-request 策略零审批卡（GUI 门工具豁免）',
        !mcpSettled && !ledger('thread_i').some((e) => e.kind === 'approval_requested'),
        `settled=${mcpSettled} approvals=${ledger('thread_i').filter((e) => e.kind === 'approval_requested').length}`);
      const resolveRes = await req(localRt, `/v1/user-inputs/${asked.inputId}`, { method: 'POST', body: { answers: [{ id: 'doc_type', label: '起诉状', value: '起诉状' }] } });
      check('MCP-4', 'POST 回填 → 200 submitted', resolveRes.status === 200 && resolveRes.json?.status === 'submitted', `${resolveRes.status} ${resolveRes.text.slice(0, 120)}`);
      const toolOut = await askPromise;
      check('MCP-5', 'MCP 返回 resolution 作为工具输出（非 isError）→ 内核同 turn 续写（对话继续）',
        !toolOut.isError && toolOut.parsed?.status === 'submitted' && toolOut.parsed?.answers?.[0]?.value === '起诉状',
        String(toolOut.raw).slice(0, 160));
      push('message.part.updated', { sessionID: 'ses_1', part: { id: 'part_i1', type: 'tool', tool: 'juscite-gui_user_input', state: { status: 'completed', output: toolOut.raw, input: {} } } });
      push('session.idle', {});
      const doneI = await (async () => {
        const t0 = Date.now();
        for (;;) {
          const t = store.getTurn(started.turnId);
          if (t?.status === 'completed') return true;
          if (t && t.status !== 'running') return false;
          if (Date.now() - t0 > 5000) return false;
          await sleep(100);
        }
      })();
      check('MCP-6', '回填后同 turn completed、prompt 不重发（turn 不失上下文）',
        doneI && promptCalls.length === 1, JSON.stringify({ doneI, prompts: promptCalls.length }));

      // ---- J. cancel path via the legacy spelling endpoint ----
      store.createThread({ id: 'thread_j', title: 'J 取消', status: 'idle', mode: 'agent' });
      const startedJ = turns.startTurn('thread_j', { prompt: '补充材料' });
      await sleep(200);
      push('message.part.updated', { sessionID: 'ses_2', part: { id: 'part_j1', type: 'tool', tool: 'request_user_input', state: { status: 'running', input: {} } } });
      const cancelPromise = callTool('request_user_input', { message: '请补充证据清单' });
      const askedJ = await waitRequested('thread_j');
      check('MCP-7', 'request_user_input（旧名）自由问 → 默认单问归一 {header:"Input",id=inputId,question=message}',
        Boolean(askedJ) && askedJ?.questions?.length === 1 && askedJ?.questions?.[0]?.header === 'Input' && askedJ?.questions?.[0]?.id === askedJ?.inputId,
        JSON.stringify(askedJ?.questions ?? null));
      const cancelRes = await req(localRt, `/v1/user-input/${askedJ.inputId}`, { method: 'POST', body: { cancelled: true } });
      check('MCP-8', '旧拼写端点 POST /v1/user-input/{id} cancelled → 200', cancelRes.status === 200 && cancelRes.json?.status === 'cancelled', `${cancelRes.status}`);
      const cancelOut = await cancelPromise;
      check('MCP-9', 'cancelled → MCP 工具输出 isError=true 且携带 {status:"cancelled"}（模型可读的拒绝语义，对话不挂起）',
        cancelOut.isError && cancelOut.parsed?.status === 'cancelled', String(cancelOut.raw).slice(0, 160));
      push('session.idle', {});
      await sleep(300);
      check('MCP-10', '取消后对话不挂起：turn_j 收敛', ['completed', 'aborted'].includes(store.getTurn(startedJ.turnId)?.status ?? ''), JSON.stringify(store.getTurn(startedJ.turnId)?.status));

      // ---- K. delegate 感知归因：exact-tool record wins over a newer other-tool record ----
      store.createThread({ id: 'thread_kb', title: 'K 归因B', status: 'idle', mode: 'agent' });
      const kb = turns.startTurn('thread_kb', { prompt: 'B 线程追问' });
      await sleep(200);
      push('message.part.updated', { sessionID: 'ses_3', part: { id: 'part_kb1', type: 'tool', tool: 'user_input', state: { status: 'running', input: {} } } });
      store.createThread({ id: 'thread_ka', title: 'K 归因A', status: 'idle', mode: 'agent' });
      const ka = turns.startTurn('thread_ka', { prompt: 'A 线程查目标' });
      await sleep(200);
      push('message.part.updated', { sessionID: 'ses_4', part: { id: 'part_ka1', type: 'tool', tool: 'get_goal', state: { status: 'running', input: {} } } });
      const askK = callTool('user_input', { message: '哪个线程在问?' });
      const askedK = await waitRequested('thread_kb');
      const askedKOnA = ledger('thread_ka').some((e) => e.kind === 'user_input_requested');
      check('MCP-11', 'delegate 感知归因：user_input part 的线程收下追问（精确工具记录压过更新的他工具记录）',
        Boolean(askedK) && !askedKOnA, JSON.stringify({ onB: askedK?.inputId ?? null, onA: askedKOnA }));
      const cancelK = await req(localRt, `/v1/user-inputs/${askedK.inputId}`, { method: 'POST', body: { cancelled: true } });
      const outK = await askK;
      check('MCP-12', '归因线程上的追问可裁决（cancelled → isError 收敛）', cancelK.status === 200 && outK.isError && outK.parsed?.status === 'cancelled', String(outK.raw).slice(0, 120));
      // converge the parked fake turns
      turns.interruptTurn('thread_kb', kb.turnId, false);
      turns.interruptTurn('thread_ka', ka.turnId, false);
      await sleep(200);
    } finally {
      mcp.kill('SIGKILL');
      await new Promise((r) => server.close(r));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
    }
  }
}

const code = finish('probe-b2-a7-questions');
process.exit(code);
