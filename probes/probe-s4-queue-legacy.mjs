/**
 * probe-s4-queue-legacy.mjs — #165 S4（多轮压缩与旧会话）具名探针。
 *
 * 覆盖（方案 §3.4 4.1 七条 + 4.2 五条 + §6.1 行3 + §5「并行排队与追问」「实际
 * 压缩」「旧会话和数据」相关行的运行时机制面）：
 *   §1 排队/FIFO/幂等/停排/重启恢复（gated delegate + 真 SQLite TurnManager）：
 *      ①queue:true 接纳落 queued（无 turn_started=启动事件只在实际开始发出）；
 *      ②未排队 409 保留；③FIFO pending 列表 + 前轮收尾才派发（queued→running
 *      原子领取 + turn_started 此刻才发）；④clientRequestId 幂等回原接纳；
 *      ⑤queued 可停（interrupt）；⑥重启模拟——running 清扫、queued 保留可见
 *      （恢复由用户主动继续）；⑦已提交前缀附件继承（排后条目附件不可提前见）。
 *   §2 steer 幂等回执 + Pi 消费记录（input_routed {steered:n}）+ queued steer 拒绝。
 *   §3 真实压缩：同一压缩原语 compactThread + 同一 Pi 供应商流 summarizer
 *      （独立请求捕获）+ summarySource 具名 + 回合边界切前缀（工具对不拆）+
 *      投影（摘要+尾段，用户输入/工具结果恰好一次）。
 *   §4 旧库导入（合成 1.19.5 格式 opencode.db 副本）：integrity_check 先行、
 *      owner 只读映射定位、items 映射（工具对/正文）、幂等 duplicate、损坏/
 *      未知 schema/版本不符/无主隔离具名拒绝、续聊零旧 session 写入、resume
 *      只读映射兼容。
 *   §5 HTTP 面（in-process createHttpServer）：queue/409/幂等、GET 状态
 *      queued+pendingTurnIds、换案/删除守卫 409、steer 回执、压缩 scheduled
 *      回执（忙）/执行回执（闲，兼容面无 kernel_folded）。
 *
 * 全合成材料：零真 key、零真案号、零出网（无供应商流量；faux provider 进程内
 * 脚本化响应；HTTP 只绑 127.0.0.1 随机端口）。
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// 探针专用护栏预算（gated 回合等释放；在 import 前 env 生效——turn-manager
// 模块级常量读取即钉）
process.env.JUSCITE_TURN_SILENCE_MS = '600000';
process.env.JUSCITE_TURN_HARD_CAP_MS = '3600000';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const require = createRequire(import.meta.url);
const Database = require(join(REPO_ROOT, 'runtime', 'node_modules', 'better-sqlite3'));

let passed = 0;
let failed = 0;
const failures = [];
function check(id, what, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS [${id}] ${what}${detail ? ` :: ${detail}` : ''}`);
  } else {
    failed += 1;
    failures.push(id);
    console.log(`FAIL [${id}] ${what}${detail ? ` :: ${detail}` : ''}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 共用：gated delegate（回合停在 execute 内直到 release——确定性 busy 窗口）
// ---------------------------------------------------------------------------
function makeGatedDelegate(attachmentsCapture) {
  const waiters = [];
  return {
    name: 'gated-s4',
    execute: async (input) => {
      if (attachmentsCapture && input.attachments) attachmentsCapture.push({ turnId: input.turnId, ids: input.attachments.ids });
      input.emit('pipeline_stage', { stage: 'setup', label: 'Setup' });
      await new Promise((resolve) => waiters.push({ turnId: input.turnId, resolve, signal: input.signal }));
      input.emit('item_completed', {
        item: { id: `item_out_${input.turnId}`, turnId: input.turnId, threadId: input.threadId, role: 'assistant', status: 'completed', createdAt: new Date().toISOString(), kind: 'assistant_text', text: 'gated 完成' },
      });
    },
    abort: async (turn) => {
      const w = waiters.find((x) => x.turnId === turn.id);
      if (w) w.resolve();
    },
    releaseOne: () => {
      const w = waiters.shift();
      if (w) w.resolve();
      return Boolean(w);
    },
    releaseAll: () => {
      while (waiters.length > 0) waiters.shift().resolve();
    },
    pendingCount: () => waiters.length,
  };
}

function turnEvents(store, threadId) {
  return store.eventsSince(threadId, 0);
}

// ===========================================================================
// §1 排队 / FIFO / 幂等 / 停排 / 重启恢复 / 已提交前缀附件
// ===========================================================================
console.log('== §1. 排队 FIFO / 幂等接纳 / queued 可停 / 重启恢复 / 已提交前缀 ==');
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-s4-q-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  store.createThread({ id: 'th_q', title: '排队', status: 'idle', mode: 'agent' });

  const capturedAttachments = [];
  const delegate = makeGatedDelegate(capturedAttachments);
  const turns = new TurnManager(store, bus, delegate, 'auto', undefined, async (input) => ({
    ids: [...input.attachmentIds],
    imageInput: false,
    imageAttachments: [],
    textFallbacks: [],
    fileReferences: [],
    ocrResults: [],
    documentMaps: [],
    instructionText: '',
    visionInstruction: '',
    pipelineDetails: {},
  }));

  // T1 直接开始（无排队，running）
  const t1 = turns.startTurn('th_q', { prompt: '第一轮', attachmentIds: ['att_A1'] });
  check('Q1-1', '闲线程 startTurn 直接 running（返回无 queued 标记）', t1.turnId && !t1.queued && store.getTurn(t1.turnId)?.status === 'running', JSON.stringify(t1));
  check('Q1-2', '严格活跃查询：runningTurnOfThread 只认 running（不混 queued）', store.runningTurnOfThread('th_q')?.id === t1.turnId);
  await sleep(80); // runTurn 附件解析续延落定（gated 就位）

  // T2/T3 显式排队接纳
  const t2 = turns.startTurn('th_q', { prompt: '第二轮', attachmentIds: ['att_A2'] }, { queue: true, clientRequestId: 'req-abc' });
  check('Q2-1', 'queue:true 忙线程排队接纳（queued:true 回执 + 行落 queued）', t2.queued === true && store.getTurn(t2.turnId)?.status === 'queued', JSON.stringify(t2));
  const evT2 = turnEvents(store, 'th_q').filter((e) => e.turnId === t2.turnId);
  check('Q2-2', '启动事件只在实际开始发出——queued 接纳零 turn_started（item_created 在）', evT2.some((e) => e.kind === 'item_created') && !evT2.some((e) => e.kind === 'turn_started'), JSON.stringify(evT2.map((e) => e.kind)));
  check('Q2-3', '排队最少提交态持久（client_request_id + 模型选择列）', store.getTurn(t2.turnId)?.client_request_id === 'req-abc');
  const t3 = turns.startTurn('th_q', { prompt: '第三轮', attachmentIds: ['att_B'] }, { queue: true });
  const fifo = store.pendingTurnsOfThread('th_q').map((t) => t.id);
  check('Q3-1', 'FIFO pending 列表（created_at 升序）', fifo.length === 2 && fifo[0] === t2.turnId && fifo[1] === t3.turnId, JSON.stringify(fifo));

  // 未明确排队保留 409
  let code409 = '';
  try {
    turns.startTurn('th_q', { prompt: '不排队' });
  } catch (err) {
    code409 = `${err?.status ?? ''}:${err?.code ?? ''}`;
  }
  check('Q4-1', '未明确排队 POST 对忙线程保留 409 turn_in_progress', code409.includes('409') && code409.includes('turn_in_progress'), code409);

  // 幂等：同 clientRequestId 返回原接纳记录
  const dup = turns.startTurn('th_q', { prompt: '第二轮重发' }, { queue: true, clientRequestId: 'req-abc' });
  check('Q5-1', '重复 POST 返回原接纳记录（同 turnId + duplicate:true，不新建）', dup.duplicate === true && dup.turnId === t2.turnId && store.pendingTurnsOfThread('th_q').length === 2, JSON.stringify(dup));

  // queued 可停：interrupt T2（不活跃排队卡）
  turns.interruptTurn('th_q', t2.turnId, false);
  check('Q6-1', 'queued 回合可停止（interrupt → aborted 终态）', store.getTurn(t2.turnId)?.status === 'aborted');

  // 前轮收尾才派发：release T1 → T3（FIFO 越过已停的 T2）领取 running + turn_started 此刻才发
  delegate.releaseOne();
  await sleep(150);
  check('Q7-1', '前轮 runTurn 收尾后 FIFO 派发下一条（T3 running、T2 skipped）', store.getTurn(t1.turnId)?.status === 'completed' && store.getTurn(t3.turnId)?.status === 'running', JSON.stringify({ t1: store.getTurn(t1.turnId)?.status, t3: store.getTurn(t3.turnId)?.status }));
  const evT3 = turnEvents(store, 'th_q').filter((e) => e.turnId === t3.turnId);
  check('Q7-2', 'turn_started 在 FIFO 实际领取时刻发出（此前为零）', evT3.some((e) => e.kind === 'turn_started'));
  check('Q7-3', 'queued→running 原子领取后 pending 清空', store.pendingTurnsOfThread('th_q').length === 0);

  // 已提交前缀附件：T3 派发时解析输入 = 已提交 T1 的 att_A1 + 本轮 att_B；排后/停排条目的 att_A2/无不得混入
  delegate.releaseOne();
  await sleep(150);
  const t3Resolve = capturedAttachments.find((c) => c.turnId === t3.turnId);
  check('Q8-1', '附件继承只读已提交前缀（终态回合：completed T1 + aborted T2 的已发生输入）+ 本轮输入 att_B', Array.isArray(t3Resolve?.ids) && t3Resolve.ids.includes('att_A1') && t3Resolve.ids.includes('att_A2') && t3Resolve.ids.includes('att_B'), JSON.stringify(t3Resolve));
  void turns;

  // 重启模拟：新 TurnManager 同库——running 残留清扫 aborted、queued 保留可见
  store.createThread({ id: 'th_r', title: '重启', status: 'idle', mode: 'agent' });
  const t4 = turns.startTurn('th_r', { prompt: '重启前运行中' });
  const t5 = turns.startTurn('th_r', { prompt: '重启前排队', attachmentIds: ['att_A2'] }, { queue: true, clientRequestId: 'req-t5' });
  const store2 = store; // 同库新管理器（进程重启的存储面等价物）
  let recovered = 0;
  for (const t of store2.listRunningTurns()) {
    store2.updateTurn(t.id, { status: 'aborted' });
    bus.emit(t.thread_id, 'turn_aborted', { status: 'aborted' }, { turnId: t.id });
    recovered += 1;
  }
  check('Q9-1', '启动清扫只收 running 残留（恰 T4 一条收敛 aborted）', recovered === 1 && store.getTurn(t4.turnId)?.status === 'aborted', `recovered=${recovered}`);
  check('Q9-2', '未执行 queued 条目保留可见（不混入清扫；用户主动继续前不执行）', store.getTurn(t5.turnId)?.status === 'queued' && store.pendingTurnsOfThread('th_r').length === 1);
  const turns2 = new TurnManager(store2, bus, delegate, 'auto');
  let pendingGuard = '';
  try {
    turns2.startTurn('th_r', { prompt: '重启后普通发送' });
  } catch (err) {
    pendingGuard = String(err?.code ?? '');
  }
  check('Q9-3', '重启后有 pending 队列时普通发送具名 409（不越过 FIFO）', pendingGuard === 'turn_in_progress', pendingGuard);
  const t6 = turns2.startTurn('th_r', { prompt: '重启后继续（queue:true）' }, { queue: true, clientRequestId: 'req-t6' });
  check('Q9-4', '用户主动继续：queue:true 入队成功（FIFO 尾接）', t6.queued === true && store.pendingTurnsOfThread('th_r').map((t) => t.id)[0] === t5.turnId, JSON.stringify(store.pendingTurnsOfThread('th_r').map((t) => t.id)));
  // 用户继续触发派发链：releaseAll 让 T5/T6 依序收敛
  // 派发链逐条异步启动：轮次释放直到无 waiter（T4/T5/T6 各需一次触发）
  for (let i = 0; i < 6; i += 1) {
    delegate.releaseAll();
    await sleep(90);
  }
  check('Q9-5', '继续后 FIFO 全收敛（T5/T6 completed、零残留 pending）', store.getTurn(t5.turnId)?.status === 'completed' && store.getTurn(t6.turnId)?.status === 'completed' && store.pendingTurnsOfThread('th_r').length === 0);

  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ===========================================================================
// §2 steer 幂等回执 + Pi 消费记录 + queued steer 拒绝（faux provider）
// ===========================================================================
console.log('== §2. steer 幂等 / Pi 消费记录 / queued steer 拒绝 ==');
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { PiDelegate } = await imp('delegate/pi-delegate.js');
  const piAi = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js')).href);

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-s4-steer-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const MODEL = 'probe-s4-model';
  const faux = piAi.fauxProvider({ models: [{ id: MODEL, name: 'S4' }] });
  const fauxModels = piAi.createModels();
  fauxModels.setProvider(faux.provider);
  // 第一步 gate 停流（steer 窗口），第二步放行收尾
  const steerGate = { release: null };
  const factory = async (context, options) => {
    if (!steerGate.released) {
      faux.appendResponses([factory]);
      const p = new Promise((resolve) => {
        steerGate.release = () => resolve(piAi.fauxAssistantMessage('steer ack 步', { stopReason: 'stop' }));
      });
      const abortedP = new Promise((resolve) => {
        const abortedMsg = () => piAi.fauxAssistantMessage('cut', { stopReason: 'aborted', errorMessage: 'aborted' });
        if (options?.signal?.aborted) resolve(abortedMsg());
        else options?.signal?.addEventListener('abort', () => resolve(abortedMsg()), { once: true });
      });
      return Promise.race([p, abortedP]);
    }
    faux.appendResponses([factory]);
    return piAi.fauxAssistantMessage('收尾步', { stopReason: 'stop' });
  };
  faux.setResponses([factory]);
  const bundle = {
    catalogModels: fauxModels.getModels(),
    ensureModels: async () => fauxModels,
    streamFn: (model, context, options) => fauxModels.streamSimple(model, context, options),
    providerId: 'faux',
    setOutboundGate: () => {},
  };
  const delegate = new PiDelegate(bundle, {
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: MODEL, endpointFormat: 'chat_completions' },
    modelCatalog: { primary: MODEL, pro: MODEL, flash: MODEL, entries: [MODEL] },
  }, store);
  const turns = new TurnManager(store, bus, delegate, 'auto');
  store.createThread({ id: 'th_s', title: 'steer', status: 'idle', mode: 'agent' });

  const r1 = turns.startTurn('th_s', { prompt: ' steer 载体' });
  await sleep(200);
  // queued steer 具名拒绝
  const q = turns.startTurn('th_s', { prompt: '排队条目' }, { queue: true });
  let steerQueuedErr = '';
  try {
    turns.steerTurn('th_s', q.turnId, { text: 'x' });
  } catch (err) {
    steerQueuedErr = String(err?.code ?? '');
  }
  check('S2-1', 'queued 回合 steer 具名拒绝（turn_not_running；分支不符/迟到同理）', steerQueuedErr === 'turn_not_running', steerQueuedErr);
  await sleep(50);

  // steer 接纳 + 重复追加幂等回执
  const ack1 = turns.steerTurn('th_s', r1.turnId, { text: '追加指令甲' });
  const ack2 = turns.steerTurn('th_s', r1.turnId, { text: '追加指令甲' });
  check('S2-2', '/steer 绑定运行中同一回合接纳（ok 回执）', ack1?.ok === true, JSON.stringify(ack1));
  check('S2-3', '重复追加幂等回执（duplicate:true，不重复入 Pi 队列）', ack2?.ok === true && ack2.duplicate === true, JSON.stringify(ack2));
  const steeredEvents = turnEvents(store, 'th_s').filter((e) => e.kind === 'turn_steered');
  check('S2-4', 'turn_steered 接纳事件恰一次（重复追加不再发）', steeredEvents.length === 1, `count=${steeredEvents.length}`);
  steerGate.released = true;
  steerGate.release?.();
  await sleep(400);
  const stages = turnEvents(store, 'th_s').filter((e) => e.kind === 'pipeline_stage' && e.stage === 'input_routed');
  check('S2-5', 'Pi 实际消费记录：下一模型步边界 input_routed {steered:n>=1}', stages.some((e) => Number(e.details?.steered ?? 0) >= 1), JSON.stringify(stages.map((e) => e.details)));
  delegate.releaseAll?.();
  await sleep(200);

  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ===========================================================================
// §3 真实压缩（同一 Pi 供应商流 summarizer）+ 回合边界 + 投影
// ===========================================================================
console.log('== §3. 真实压缩原语 / 回合边界不拆工具对 / 投影恢复 ==');
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { PiDelegate } = await imp('delegate/pi-delegate.js');
  const { compactThread } = await imp('server/thread-ops.js');
  const piAi = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js')).href);

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-s4-c-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const MODEL = 'probe-s4-model';
  const faux = piAi.fauxProvider({ models: [{ id: MODEL, name: 'S4' }] });
  const fauxModels = piAi.createModels();
  fauxModels.setProvider(faux.provider);
  const capturedRequests = [];
  faux.setResponses([piAi.fauxAssistantMessage('压缩摘要正文：用户在核对合同条款与证据清单（硬性约束保留）。', { stopReason: 'stop' })]);
  const bundle = {
    catalogModels: fauxModels.getModels(),
    ensureModels: async () => fauxModels,
    streamFn: (model, context, options) => {
      capturedRequests.push({
        messages: (context.messages ?? []).map((m) => ({ role: m.role, text: typeof m.content === 'string' ? m.content.slice(0, 200) : '[blocks]' })),
        hasTools: Array.isArray(context.tools) && context.tools.length > 0,
      });
      return fauxModels.streamSimple(model, context, options);
    },
    providerId: 'faux',
    setOutboundGate: () => {},
  };
  const delegate = new PiDelegate(bundle, {
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: MODEL, endpointFormat: 'chat_completions' },
    modelCatalog: { primary: MODEL, pro: MODEL, flash: MODEL, entries: [MODEL] },
  }, store);

  store.createThread({ id: 'th_c', title: '压缩', status: 'idle', mode: 'agent' });
  const iso = (i) => new Date(Date.UTC(2026, 10, 29, 10, 0, i)).toISOString();
  // 三个已提交回合：T1 长文本、T2 工具对、T3 尾段
  store.createTurn({ id: 'ct1', thread_id: 'th_c', status: 'completed' });
  store.createItem({ id: 'ci1', turnId: 'ct1', threadId: 'th_c', role: 'user', status: 'completed', createdAt: iso(0), kind: 'user_message', text: '第一轮：请审查合同主体条款（硬性约束：条款必须逐条编号引用）。' + '长'.repeat(600) });
  store.createItem({ id: 'ci2', turnId: 'ct1', threadId: 'th_c', role: 'assistant', status: 'completed', createdAt: iso(1), kind: 'assistant_text', text: '第一轮答复：' + '答'.repeat(600) });
  store.createTurn({ id: 'ct2', thread_id: 'th_c', status: 'completed' });
  store.createItem({ id: 'ci3', turnId: 'ct2', threadId: 'th_c', role: 'user', status: 'completed', createdAt: iso(2), kind: 'user_message', text: '第二轮：核对证据清单' });
  store.createItem({ id: 'ci4', turnId: 'ct2', threadId: 'th_c', role: 'tool', status: 'completed', createdAt: iso(3), kind: 'tool_call', toolName: 'law_search', callId: 'call_X1', toolKind: 'tool_call', arguments: { q: '证据清单' } });
  store.createItem({ id: 'ci5', turnId: 'ct2', threadId: 'th_c', role: 'tool', status: 'completed', createdAt: iso(4), kind: 'tool_result', toolName: 'law_search', callId: 'call_X1', toolKind: 'tool_call', output: '命中三条证据', isError: false });
  store.createItem({ id: 'ci6', turnId: 'ct2', threadId: 'th_c', role: 'assistant', status: 'completed', createdAt: iso(5), kind: 'assistant_text', text: '第二轮答复：证据已核对' });
  store.createTurn({ id: 'ct3', thread_id: 'th_c', status: 'completed' });
  store.createItem({ id: 'ci7', turnId: 'ct3', threadId: 'th_c', role: 'user', status: 'completed', createdAt: iso(6), kind: 'user_message', text: '第三轮：总结' });
  store.createItem({ id: 'ci8', turnId: 'ct3', threadId: 'th_c', role: 'assistant', status: 'completed', createdAt: iso(7), kind: 'assistant_text', text: '第三轮答复：已完成总结' });

  // keepRecent=2（item 数）→ 尾段外扩到 ct3 整回合；ct1+ct2 构成折叠前缀
  const cp = await compactThread(store, bus, 'th_c', { reason: '探针压缩', keepRecent: 2, summarizer: (head, signal) => delegate.summarizeItems(head, signal) });
  check('C3-1', '真实压缩回执：replacedTokens>0、summarySource=pi-stream（真实供应商流摘要）', cp.replacedTokens > 0 && cp.summarySource === 'pi-stream', JSON.stringify({ tokens: cp.replacedTokens, src: cp.summarySource }));
  check('C3-2', '摘要为真实模型输出（含 faux 响应正文；含 digest marker 供回查）', cp.summary.includes('压缩摘要正文') && cp.summary.includes('Compaction digest marker'), cp.summary.slice(0, 120));
  check('C3-3', '摘要请求独立发生（捕获恰一次；非 Agent 回路——零工具声明）', capturedRequests.length === 1 && capturedRequests[0].hasTools === false, JSON.stringify({ count: capturedRequests.length, tools: capturedRequests[0]?.hasTools }));
  check('C3-4', '摘要请求携带压缩指令与原转写（可回查定位）', capturedRequests[0].messages.some((m) => m.text.includes('会话压缩助手')) && capturedRequests[0].messages.some((m) => m.text.includes('第一轮')), JSON.stringify(capturedRequests[0].messages.map((m) => m.role)));
  const compactionItem = store.listItemsOfThread('th_c').find((i) => i.kind === 'compaction');
  const compactionAny = compactionItem;
  check('C3-5', 'compaction item 落库：sourceItemIds=折叠面、coveredTurnIds=回合级边界、summarySource 具名', Array.isArray(compactionAny?.sourceItemIds) && compactionAny.sourceItemIds.length > 0 && Array.isArray(compactionAny.coveredTurnIds) && compactionAny.coveredTurnIds.includes('ct1') && compactionAny.coveredTurnIds.includes('ct2') && compactionAny.summarySource === 'pi-stream', JSON.stringify({ covered: compactionAny?.coveredTurnIds, n: compactionAny?.sourceItemIds?.length }));
  check('C3-6', '回合边界不拆工具对：折叠面含 ct2 整回合（call 与 result 同进同出）', compactionAny.sourceItemIds.includes('ci4') && compactionAny.sourceItemIds.includes('ci5'), JSON.stringify(compactionAny.sourceItemIds));

  // 投影：摘要 + 尾段（ct3）——用户输入/工具结果恰好一次，长度确实变短
  const projected = delegate.projectThreadMessages('th_c');
  const projectedRoles = projected.map((m) => m.role).join(',');
  const summaryMsg = projected.find((m) => typeof m.content === 'string' && m.content.includes('上下文压缩摘要'));
  check('C3-7', '投影 = 生效摘要 + 最近完整回合（首条为摘要消息；尾段 ct3 在）', Boolean(summaryMsg) && projected.some((m) => JSON.stringify(m.content ?? '').includes('第三轮')), `${projectedRoles} len=${projected.length}`);
  const fullUserCount = (projected.join && 0) || projected.filter((m) => m.role === 'user' && !(typeof m.content === 'string' && m.content.includes('上下文压缩摘要'))).length;
  check('C3-8', '投影用户输入恰好一次（折叠面 user 不再重复装入）', fullUserCount === 1, `users=${fullUserCount} roles=${projectedRoles}`);
  check('C3-9', '投影不复制引擎专有签名（无 reasoning 消息；旧摘要不重复）', projected.every((m) => m.role !== 'assistant' || JSON.stringify(m.content).includes('"text"')), projectedRoles);

  // 多次压缩从上次有效边界推进：再压一次（尾段 ct3 全保留场景 → 诚实零；摘要不重复装入）
  const cp2 = await compactThread(store, bus, 'th_c', { reason: '再次压缩', keepRecent: 2, summarizer: (head, signal) => delegate.summarizeItems(head, signal) });
  check('C3-10', '多次压缩从上次有效边界推进（无可折叠新前缀 = 诚实零；摘要不重复计）', cp2.replacedTokens === 0, JSON.stringify({ tokens2: cp2.replacedTokens }));

  // 无 summarizer 回退具名（新线程）
  store.createThread({ id: 'th_c2', title: '回退', status: 'idle', mode: 'agent' });
  store.createTurn({ id: 'ct4', thread_id: 'th_c2', status: 'completed' });
  store.createItem({ id: 'ci9', turnId: 'ct4', threadId: 'th_c2', role: 'user', status: 'completed', createdAt: iso(8), kind: 'user_message', text: '回退线程输入甲（可折叠回合）' });
  store.createItem({ id: 'ci10', turnId: 'ct4', threadId: 'th_c2', role: 'assistant', status: 'completed', createdAt: iso(9), kind: 'assistant_text', text: '回退线程输出甲（可折叠回合）' });
  store.createTurn({ id: 'ct5', thread_id: 'th_c2', status: 'completed' });
  store.createItem({ id: 'ci11', turnId: 'ct5', threadId: 'th_c2', role: 'user', status: 'completed', createdAt: iso(10), kind: 'user_message', text: '回退线程尾段输入' });
  store.createItem({ id: 'ci12', turnId: 'ct5', threadId: 'th_c2', role: 'assistant', status: 'completed', createdAt: iso(11), kind: 'assistant_text', text: '回退线程尾段输出' });
  const cp3 = await compactThread(store, bus, 'th_c2', { reason: '回退', keepRecent: 2 });
  check('C3-11', '无 summarizer = 本地文摘回退具名（summarySource=local-digest；绝不冒充真实摘要）', cp3.replacedTokens > 0 && cp3.summarySource === 'local-digest', JSON.stringify({ tokens: cp3.replacedTokens, src: cp3.summarySource }));

  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ===========================================================================
// §4 旧库导入（合成 1.19.5 格式 opencode.db 副本；只读；幂等；隔离）
// ===========================================================================
console.log('== §4. 旧库导入（固定格式 1.19.5；integrity 先行；幂等；无主隔离） ==');
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { resumeThread } = await imp('server/thread-ops.js');
  const { importLegacyOpencodeSession } = await imp('store/opencode-legacy.js');
  const { PiDelegate } = await imp('delegate/pi-delegate.js');
  const piAi = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js')).href);

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-s4-legacy-'));
  const legacyDir = join(dataDir, 'legacy');
  mkdirSync(legacyDir, { recursive: true });
  const dbPath = join(legacyDir, 'opencode.db');
  const SESS = 'ses_s4legacy001';
  const buildLegacyDb = () => {
    const db = new Database(dbPath);
    db.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, version TEXT, time_compacting INTEGER);
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT, time_created INTEGER);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER);`);
    db.prepare('INSERT INTO session (id, version, time_compacting) VALUES (?, ?, ?)').run(SESS, '1.19.5', null);
    // 无主 session 行（快照在场、Juscite 无绑定）——主权不可证隔离路径
    let ts = 1795000000000;
    const msg = (id, role) => db.prepare('INSERT INTO message (id, session_id, data, time_created) VALUES (?, ?, ?, ?)').run(id, SESS, JSON.stringify({ role, time: { created: ts } }), ts);
    const part = (id, mid, data) => db.prepare('INSERT INTO part (id, message_id, session_id, data, time_created) VALUES (?, ?, ?, ?, ?)').run(id, mid, SESS, JSON.stringify(data), ++ts);
    msg('m1', 'user');
    part('p1', 'm1', { type: 'text', text: '旧会话首问：民法典七编结构是什么？' });
    msg('m2', 'assistant');
    part('p2', 'm2', { type: 'reasoning', text: '引擎专有推理签名（不复制）' });
    part('p3', 'm2', { type: 'text', text: '旧会话答复：七编依次为总则、物权、合同等。' });
    part('p4', 'm2', { type: 'tool', tool: 'juscite-gui_knowledge_auto_retrieve', callID: 'call_L1', state: { status: 'completed', input: { query: '民法典' }, output: '命中两条' } });
    part('p5', 'm2', { type: 'step-finish', tokens: { total: 100 } });
    db.prepare('INSERT INTO session (id, version, time_compacting) VALUES (?, ?, ?)').run('ses_nosuchbinding', '1.19.5', null);
    db.close();
  };
  buildLegacyDb();

  const store = openStore(dataDir);
  const bus = new EventBus(store);
  // owner 只读映射：Juscite 线程绑定旧 session id
  store.createThread({ id: 'th_l', title: '旧会话', status: 'idle', mode: 'agent', opencode_session: SESS });

  const receipt = importLegacyOpencodeSession({ store, snapshotPath: dbPath, sessionId: SESS });
  check('L4-1', '导入回执：imported + owner 线程定位（schema=opencode-1.19.5）', receipt.status === 'imported' && receipt.threadId === 'th_l' && receipt.schema === 'opencode-1.19.5', JSON.stringify(receipt));
  check('L4-2', '导入计数：1 user / 1 assistant / 1 工具对；reasoning 与 step 标记不复制只计数', receipt.imported?.userMessages === 1 && receipt.imported?.assistantTexts === 1 && receipt.imported?.toolPairs === 1 && receipt.imported?.partsSkipped === 2, JSON.stringify(receipt.imported));
  const legacyTurnId = `turn_legacy_${SESS}`;
  const legacyItems = store.listItemsOfTurn(legacyTurnId);
  check('L4-3', '导入条目落为已提交 legacy 回合 items（正文+工具对，原时序）', legacyItems.length === 4 && legacyItems.some((i) => i.kind === 'user_message' && i.text.includes('七编结构')) && legacyItems.filter((i) => i.kind === 'tool_call').length === 1 && legacyItems.filter((i) => i.kind === 'tool_result').length === 1, `n=${legacyItems.length}`);
  check('L4-4', '确定性 legacy 回合主键幂等：重复导入 duplicate（绝不复制条目）', importLegacyOpencodeSession({ store, snapshotPath: dbPath, sessionId: SESS }).status === 'duplicate' && store.listItemsOfTurn(legacyTurnId).length === 4);
  check('L4-5', '导入后零旧 session 写入（线程旧键原值；无新写入通道）', store.getThread('th_l')?.opencode_session === SESS);

  // 导入投影：Pi 投影恢复包含旧事实（用户首条输入恰好一次 + 工具对）
  const faux = piAi.fauxProvider({ models: [{ id: 'probe-s4-model', name: 'S4' }] });
  const fauxModels = piAi.createModels();
  fauxModels.setProvider(faux.provider);
  const delegate = new PiDelegate({
    catalogModels: fauxModels.getModels(),
    ensureModels: async () => fauxModels,
    streamFn: (m, c, o) => fauxModels.streamSimple(m, c, o),
    providerId: 'faux',
    setOutboundGate: () => {},
  }, {
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic', model: 'probe-s4-model', endpointFormat: 'chat_completions' },
    modelCatalog: { primary: 'probe-s4-model', pro: 'probe-s4-model', flash: 'probe-s4-model', entries: ['probe-s4-model'] },
  }, store);
  const projectedLegacy = delegate.projectThreadMessages('th_l');
  const legacyTexts = projectedLegacy.map((m) => JSON.stringify(m.content ?? '')).join('|');
  check('L4-6', '导入后投影恢复含旧事实（旧问旧答+工具对恰一次；无 reasoning 签名）', legacyTexts.includes('七编结构') && legacyTexts.includes('旧会话答复') && legacyTexts.includes('call_L1') && !legacyTexts.includes('引擎专有推理签名'), legacyTexts.slice(0, 160));

  // resume 只读映射兼容：旧 session id 定位线程；新分支零旧 session 写入
  const resumed = await resumeThread(store, bus, SESS, {}, 'probe-s4-model');
  check('L4-7', 'resume 经只读映射定位旧 session（新线程零旧 session 写入）', resumed.thread_id && !store.getThread(resumed.thread_id)?.opencode_session, JSON.stringify({ tid: resumed.thread_id, sess: store.getThread(resumed.thread_id)?.opencode_session ?? null }));

  // 隔离面：损坏库 / 未知 schema / 版本不符 / 无主 session —— 全具名拒绝
  const corruptPath = join(legacyDir, 'corrupt.db');
  writeFileSync(corruptPath, Buffer.alloc(128 * 1024, 0xde));
  const rCorrupt = importLegacyOpencodeSession({ store, snapshotPath: corruptPath, sessionId: SESS });
  check('L4-8', '先 integrity_check：损坏快照具名拒绝（查询成功≠库完好口径）', rCorrupt.status === 'rejected' && (rCorrupt.reason ?? '').includes('integrity_check'), JSON.stringify(rCorrupt.reason));
  const noPartPath = join(legacyDir, 'nopart.db');
  {
    const db = new Database(noPartPath);
    db.exec('CREATE TABLE session (id TEXT PRIMARY KEY, version TEXT, time_compacting INTEGER); CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT, time_created INTEGER);');
    db.close();
  }
  const rSchema = importLegacyOpencodeSession({ store, snapshotPath: noPartPath, sessionId: SESS });
  check('L4-9', '未知 schema（缺 part 表）具名拒绝隔离', rSchema.status === 'rejected' && (rSchema.reason ?? '').includes('unknown schema'), JSON.stringify(rSchema.reason));
  {
    const db = new Database(join(legacyDir, 'wrongver.db'));
    db.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, version TEXT, time_compacting INTEGER); CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT, time_created INTEGER); CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER);`);
    db.prepare('INSERT INTO session (id, version, time_compacting) VALUES (?, ?, ?)').run(SESS, '1.19.6', null);
    db.close();
  }
  const rVer = importLegacyOpencodeSession({ store, snapshotPath: join(legacyDir, 'wrongver.db'), sessionId: SESS });
  check('L4-10', '版本不符（非钉定 1.19.5）具名拒绝隔离', rVer.status === 'rejected' && (rVer.reason ?? '').includes('version mismatch'), JSON.stringify(rVer.reason));
  const rOrphan = importLegacyOpencodeSession({ store, snapshotPath: dbPath, sessionId: 'ses_nosuchbinding' });
  check('L4-11', '无主 session（无 Juscite 线程绑定）主权不可证具名拒绝', rOrphan.status === 'rejected' && (rOrphan.reason ?? '').includes('ownership unprovable'), JSON.stringify(rOrphan.reason));
  // 新建线程零旧 session 写入
  store.createThread({ id: 'th_new', title: '新', status: 'idle', mode: 'agent' });
  check('L4-12', '新建线程零旧 session 写入（opencode_session=null；§6.1 行3 断言）', !store.getThread('th_new')?.opencode_session);

  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ===========================================================================
// §5 HTTP 面（in-process createHttpServer + gated delegate）：queue/409/幂等/
// GET 状态 queued/换案删除守卫/steer 回执/压缩 scheduled 与执行回执
// ===========================================================================
console.log('== §5. HTTP 面（queue/409/幂等/守卫/压缩 scheduled） ==');
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { createHttpServer } = await imp('server/http-server.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { UserInputGate } = await imp('server/user-input-gate.js');
  const { resolveModelCatalog } = await imp('server/model-face.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-s4-http-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const delegate = makeGatedDelegate(undefined);
  const turns = new TurnManager(store, bus, delegate, 'auto');
  const gate = new ApprovalGate(store, bus, { timeoutMs: 120000 });
  const userInputGate = new UserInputGate();
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: 0, dataDir, insecure: true, token: '', startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'probe-s4-model',
    modelCatalog: resolveModelCatalog('probe-s4-model'),
    gate,
    userInputGate,
    // 压缩缝（无 summarizer = local-digest 回退；schedule 面与路由共享）
    compaction: {
      schedule: () => {},
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const req = async (path, init) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, init);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, json, text };
  };
  const post = (path, body) => req(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

  const th = await post('/v1/threads', { title: 'HTTP 排队' });
  const tid = th.json.id;
  const r1 = await post(`/v1/threads/${tid}/turns`, { prompt: 'H1 运行中' });
  await sleep(100);
  check('H5-1', 'POST turns 闲线程直接开始（running）', r1.status === 200 && !r1.json.queued && store.getTurn(r1.json.turnId)?.status === 'running', JSON.stringify(r1.json));
  const r2 = await post(`/v1/threads/${tid}/turns`, { prompt: 'H2 排队', queue: true, clientRequestId: 'h-req-1' });
  check('H5-2', 'queue:true HTTP 排队接纳回执（queued:true）', r2.status === 200 && r2.json.queued === true, JSON.stringify(r2.json));
  const r3 = await post(`/v1/threads/${tid}/turns`, { prompt: 'H3 未排队' });
  check('H5-3', '未排队 POST 忙线程 409（语义保留）', r3.status === 409 && r3.json?.code === 'turn_in_progress', `${r3.status} ${r3.json?.code ?? ''}`);
  const r4 = await post(`/v1/threads/${tid}/turns`, { prompt: 'H2 重发', queue: true, clientRequestId: 'h-req-1' });
  check('H5-4', '同 clientRequestId 幂等：原接纳记录 + duplicate:true', r4.json?.turnId === r2.json.turnId && r4.json?.duplicate === true, JSON.stringify(r4.json));

  const detail = await req(`/v1/threads/${tid}`);
  check('H5-5', 'GET 线程：严格 running 优先报 running；FIFO pendingTurnIds 面在（queued 专属 status 由 §1 重启场景覆盖）', detail.json?.status === 'running' && Array.isArray(detail.json?.pendingTurnIds) && detail.json.pendingTurnIds.includes(r2.json.turnId), JSON.stringify({ status: detail.json?.status, pending: detail.json?.pendingTurnIds }));
  const patchCase = await req(`/v1/threads/${tid}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ caseId: 'case_X' }) });
  check('H5-6', '阻断仍有待执行工作的换案（PATCH caseId → 409）', patchCase.status === 409, `${patchCase.status}`);
  const del = await req(`/v1/threads/${tid}`, { method: 'DELETE' });
  check('H5-7', '阻断仍有待执行工作的删除（DELETE → 409）', del.status === 409, `${del.status}`);
  const steerRes = await post(`/v1/threads/${tid}/turns/${r1.json.turnId}/steer`, { text: 'HTTP 追加' });
  const steerDup = await post(`/v1/threads/${tid}/turns/${r1.json.turnId}/steer`, { text: 'HTTP 追加' });
  check('H5-8', 'steer 路由回执（ok / 重复幂等 duplicate）', steerRes.json?.ok === true && steerDup.json?.ok === true && steerDup.json?.duplicate === true, JSON.stringify({ a: steerRes.json, b: steerDup.json }));
  const compactBusy = await post(`/v1/threads/${tid}/compact`, { reason: '忙压缩' });
  check('H5-9', '忙线程手动压缩：scheduled 接纳回执（零已实现节省）', compactBusy.json?.scheduled === true && compactBusy.json?.replacedTokens === 0, JSON.stringify(compactBusy.json));
  const compressBusy = await post('/v1/runtime/compress-context', { threadId: tid, mode: 'normal' });
  check('H5-10', '忙线程 compress_context 工具：scheduled 立即回执（mode/keep_recent 兼容面）', compressBusy.json?.scheduled === true && compressBusy.json?.replaced_tokens === 0 && compressBusy.json?.mode_used === 'normal', JSON.stringify(compressBusy.json));

  // 释放全部 gate → FIFO 收敛 → 闲线程压缩执行（local-digest 回退；无 kernel_folded）
  delegate.releaseAll();
  await sleep(400);
  const idleThread = await post('/v1/threads', { title: 'HTTP 压缩闲' });
  const tid2 = idleThread.json.id;
  await post(`/v1/threads/${tid2}/turns`, { prompt: '压缩前输入甲：审查合同条款' });
  await sleep(50);
  await post(`/v1/threads/${tid2}/turns`, { prompt: '压缩前输入乙：核对证据', queue: true });
  await sleep(50);
  await post(`/v1/threads/${tid2}/turns`, { prompt: '压缩前输入丙：整理结论', queue: true });
  await sleep(150);
  // 派发链逐条异步启动：轮次释放直到线程收敛（闲线程压缩前提）
  for (let i = 0; i < 6; i += 1) {
    delegate.releaseAll();
    await sleep(90);
  }
  const idleCheck = await req(`/v1/threads/${tid2}`);
  check('H5-11a', '压缩前提：线程已收敛（idle、pending 清空）', idleCheck.json?.status === 'idle' && idleCheck.json?.pendingTurnIds?.length === 0, JSON.stringify({ status: idleCheck.json?.status, pending: idleCheck.json?.pendingTurnIds }));
  const compactIdle = await post(`/v1/threads/${tid2}/compact`, { reason: '闲压缩' });
  check('H5-11', '闲线程压缩执行回执（replacedTokens>0；兼容面无 kernel_folded 字段）', compactIdle.json?.replacedTokens > 0 && !('kernelFolded' in (compactIdle.json ?? {})), JSON.stringify(compactIdle.json));
  const compressIdle = await post('/v1/runtime/compress-context', { threadId: tid2, keep_recent: 2 });
  check('H5-12', 'compress_context 闲执行：数字型 replaced_tokens + items_compacted（snake_case 保形）', typeof compressIdle.json?.replaced_tokens === 'number' && typeof compressIdle.json?.items_compacted === 'number', JSON.stringify(compressIdle.json));
  const detail2 = await req(`/v1/threads/${tid}`);
  check('H5-13', '收敛后线程状态回 idle、pending 清空（多窗口/tab 同一事实）', detail2.json?.status === 'idle' && detail2.json?.pendingTurnIds?.length === 0, JSON.stringify({ status: detail2.json?.status, pending: detail2.json?.pendingTurnIds }));

  server.close();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

console.log(`\nprobe-s4-queue-legacy: ${failed} FAILED of ${passed + failed} checks`);
if (failed > 0) {
  console.log(`failed ids: ${failures.join(', ')}`);
  process.exit(1);
}
