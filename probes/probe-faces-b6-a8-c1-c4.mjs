#!/usr/bin/env node
/**
 * probe-faces-b6-a8-c1-c4 — 换核后失守四面的回归守卫（2026-12-08 探针存量清理补位）。
 *
 * 背景：#165 S2 换核后，B6 工具结果流式、A8 子会话可见、C1 记忆增删改、C4 附件
 * （图片尺寸·textFallback·内容读取）四个面的原取证探针不可运行，已归档到
 * probes/_archive/oneoff-20261208/；现役探针里没有断言接住这四面。本探针按现行
 * 实现把行为断言补回来。
 *
 * 被测面：进程内现行装配（runtime/dist 真模块 + 真 SQLite/EventBus/TurnManager/
 *   ApprovalGate/UserInputGate/FileMemoryStore/FileAttachmentStore/DelegationRuntime
 *   + createHttpServer，绑 127.0.0.1 临时端口）。委托是“可扣住的桩”：提示词以
 *   [hold] 开头的回合停在 running 直到本探针放行（流式帧、子代理都要一个进行中
 *   的父回合）；其余回合走 StubDelegate（零工具；用量取合成数）。
 * 合成材料：零凭据、零网络、零模型额度；数据目录是系统临时目录，跑完即删（由启动器在子进程
 *   退出后删——库对象不暴露关闭接口，进程不退出数据库文件就一直被锁），不读写任何用户数据
 *   目录，不启动桌面应用。
 *
 * 断言面（跑绿＝四面都还在；任一回退→FAIL＋exit 1）：
 *   §A B6 工具结果流式 POST /v1/runtime/tool-updates：部分帧落同一条 tool_result
 *      （item_stream_<callId>）并经 SSE 按序发出；终帧收敛；关联/缺字段 fail-closed；
 *      每帧过 §11 输出上限；回合收敛后迟到帧拒绝、无 running 残留；每调用 2000 帧上限；
 *      执行端真助手（工具层 createToolStream／finalizeToolStream）打同一接口的往返。
 *   §B A8 子会话可见 POST /v1/runtime/delegation/child-run：子会话是真线程真回合
 *      （列表可见、可读、title/parentThreadId）；父线程收到带 child 载荷的里程碑帧
 *      （childSeq 递增）；子用量记父账（事件＋/v1/usage 聚合）；diagnostics；归属门；
 *      能力面；delegate_task 工具往返（含 spawn #N 提示）；额度门（并发上限、同线程
 *      次数上限、未启用时的诚实关闭面）。
 *   §C C1 记忆 /v1/memory 五路由：建查改删全链、过滤分页、捕获策略、同内容合并、
 *      scope 上下文、tombstone 与 purge、diagnostics、错误语义；关闭态（503＋全零诊断）；
 *      存储层直测（路径穿越拒绝、坏文件跳过、召回排序与注入记录）；记忆四工具往返。
 *   §D C4 附件 /v1/attachments：上传与魔数宽高、MIME 不符拒绝、幂等与 scope 合并、
 *      textFallback 记录、内容读取与 scope 越权、diagnostics 与落盘、列表 501、
 *      回合解析（textFallback／文档地图／注入块／继承／预算／视觉开关／越权具名失败）、
 *      内联上传通道、文档地图纯函数、附件三工具往返、关闭态。
 *
 * 没接的：原取证探针里起停旧后端子进程的面（stdio MCP 进程、spawned runtime 的 env
 *   开关）、审批卡片与工具执行的联门（现役 probe-approvals／probe-s3-serialized-tools
 *   在守）、内核侧 prompt 实参与 file parts（要真 Pi 委托）。
 *
 * Usage: node probes/probe-faces-b6-a8-c1-c4.mjs（全绿 exit 0；破线 exit 1）
 * 前置：runtime/dist 已构建（npm run build in runtime/）。
 * 咬合验证（2026-12-08）：隔离副本里不弄坏＝全过；逐处弄坏的结果见施工方案目录
 *   .work/takeover/guard-mutation-20261208/mutation-results.txt。
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectSse, ensureAbiCompatibleNode, makeChecks, openSse, parseFrames, sleep } from './rig.mjs';

ensureAbiCompatibleNode(); // dist → store/db.js 传递加载 better-sqlite3：ABI 不兼容即重 exec（必须最先）

// 自带薄启动器：库对象（openStore）不暴露关闭接口，进程不退出数据库文件就一直被锁，Windows 下
// 目录删不掉。所以默认本进程只当父进程——起子进程跑全部断言，子进程第一行报出数据目录路径，
// 父进程等它退出后删目录。子进程卡死 4 分钟即杀。直接带 --faces-child 运行＝子进程本体
// （那时目录删不掉，留给系统清理）。
if (!process.argv.includes('--faces-child')) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--faces-child'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const killer = setTimeout(() => child.kill(), 240_000);
  killer.unref();
  let seen = '';
  let childDataDir = '';
  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    if (!childDataDir) {
      seen += chunk;
      const hit = /^JUSCITE_PROBE_DATA_DIR (.+)$/m.exec(seen);
      if (hit) childDataDir = hit[1].trim();
    }
  });
  const code = await new Promise((resolve) => child.on('close', (status, signal) => resolve(status ?? (signal ? 1 : 0))));
  clearTimeout(killer);
  // 只删“临时目录下、本探针前缀”的那一个
  if (childDataDir && basename(childDataDir).startsWith('juscite-probe-faces-') && dirname(childDataDir) === dirname(join(tmpdir(), 'x'))) {
    try { rmSync(childDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* disposable */ }
  }
  await new Promise((resolve) => process.stdout.write('', resolve)); // 输出是管道时，等写完再退
  process.exit(code);
}

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');
if (!existsSync(join(DIST, 'server', 'http-server.js'))) {
  console.error('FAIL: runtime/dist/server/http-server.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-faces-'));
console.log(`JUSCITE_PROBE_DATA_DIR ${dataDir}`); // 启动器据此在子进程退出后删目录

// 进程内临时夹具：只改本进程的环境变量（进程退出即失效），不落盘——子回合用量合成数、
// 视觉开关（强制关＝默认 fail-closed）、工具层回环地址；用量与视觉两项在各段结束时还原
const SAVED_ENV = { usage: process.env.JUSCITE_STUB_USAGE_FIXTURE, vision: process.env.JUSCITE_IMAGE_INPUT };
process.env.JUSCITE_IMAGE_INPUT = '';

const MODEL = 'glm-5.3-flash';
const pngBytes = (width, height, pad = 0) => {
  const buf = Buffer.alloc(24 + pad);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); // PNG 签名
  buf.writeUInt32BE(width, 16); // IHDR 宽高（detectImage 只认签名与这两个偏移）
  buf.writeUInt32BE(height, 20);
  return buf;
};
const b64 = (buf) => Buffer.from(buf).toString('base64');
const q = encodeURIComponent;
// 自造最小 ZIP（仅存储、不带压缩）→ 合成 .docx：文档地图的“已提取”通路要靠提取器认得的
// 格式来断言。纯文本（.txt/.md）不在提取器名单内（文档地图会是 empty），本守卫不把那个现状钉成断言。
const crc32 = (buf) => {
  let crc = 0xffffffff;
  for (const byte of buf) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
};
const zipStore = (entries) => {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    local.push(lh, n, data);
    central.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, eocd]);
};

const {
  openStore, EventBus, TurnManager, StubDelegate, ApprovalGate, UserInputGate, GuiToolContext, OfficeFallbackRegistry,
  createHttpServer, resolveModelCatalog, FileMemoryStore, FileAttachmentStore, DEFAULT_ATTACHMENT_STORE_CONFIG,
  createAttachmentTurnResolver, attachmentPromptBlocks, DelegationRuntime, DEFAULT_DELEGATION_CONFIG, boundToolOutput,
  createFileMemoryTurnResolver, buildDocumentMap, renderDocumentMapText,
  JUSCITE_GUI_TOOL_DEFS, createToolStream, finalizeToolStream, ToolResultIsError,
} = Object.assign(
  {},
  ...(await Promise.all([
    imp('store/db.js'), imp('server/events.js'), imp('delegate/turn-manager.js'), imp('delegate/types.js'),
    imp('server/approval-gate.js'), imp('server/user-input-gate.js'), imp('server/gui-tools.js'), imp('server/office-fallback.js'),
    imp('server/http-server.js'), imp('server/model-face.js'), imp('memory/memory-store.js'), imp('attachments/attachment-store.js'),
    imp('attachments/attachment-turn.js'), imp('delegation/delegation-runtime.js'), imp('tools/output-guard.js'),
    imp('memory/memory-injector.js'), imp('attachments/document-map.js'), imp('tools/juscite-gui-tools.js'), imp('tools/tool-result.js'),
  ])),
);

// ---------------------------------------------------------------------------
// 进程内装配（与 serve-entry 同形：记忆库/附件库/委派运行时都挂上）
// ---------------------------------------------------------------------------
const store = openStore(dataDir);
const bus = new EventBus(store);
const stub = new StubDelegate();
const held = new Map(); // turnId -> { input, release }
const delegate = {
  name: 'hold-or-stub',
  execute(input) {
    if (!String(input.prompt ?? '').startsWith('[hold]')) return stub.execute(input);
    return new Promise((resolve) => {
      input.signal.addEventListener('abort', () => resolve(), { once: true });
      held.set(input.turnId, { input, release: resolve });
    });
  },
  abort(turn) {
    const h = held.get(turn.id);
    if (h) h.release();
    return stub.abort(turn);
  },
};
const userInputGate = new UserInputGate();
const memoryStore = new FileMemoryStore({ rootDir: join(dataDir, 'memory'), config: { enabled: true, maxInjectedRecords: 8 } });
const attachmentStore = new FileAttachmentStore({ rootDir: join(dataDir, 'attachments'), config: DEFAULT_ATTACHMENT_STORE_CONFIG });
let delegation;
const turns = new TurnManager(
  store,
  bus,
  delegate,
  'auto',
  userInputGate,
  createAttachmentTurnResolver(attachmentStore, MODEL),
  { pendingOfTurn: (turnId) => delegation?.pendingOfTurn(turnId) ?? false },
);
delegation = new DelegationRuntime({ store, bus, turns, config: DEFAULT_DELEGATION_CONFIG, dataDir });
const server = createHttpServer({
  config: { host: '127.0.0.1', port: 0, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
  store,
  bus,
  turns,
  servedModel: MODEL,
  modelCatalog: resolveModelCatalog(MODEL),
  guiTools: new GuiToolContext(),
  gate: new ApprovalGate(store, bus, { timeoutMs: 10000 }),
  userInputGate,
  officeFallback: new OfficeFallbackRegistry(),
  memoryStore,
  attachmentStore,
  delegation,
});
const listen = async (srv) => {
  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.once('listening', resolve);
    srv.listen(0, '127.0.0.1');
  });
  return `http://127.0.0.1:${srv.address().port}`;
};
const base = await listen(server);
// 关闭态装配（等价 JUSCITE_MEMORY=off JUSCITE_ATTACHMENTS=off JUSCITE_SUBAGENTS=off）：
// 记忆库/附件库不挂，委派运行时在但显式关闭；同一个库、同一条事件总线
const serverOff = createHttpServer({
  config: { host: '127.0.0.1', port: 0, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
  store, bus, turns, servedModel: MODEL, modelCatalog: resolveModelCatalog(MODEL), guiTools: new GuiToolContext(),
  gate: new ApprovalGate(store, bus, { timeoutMs: 10000 }), userInputGate, officeFallback: new OfficeFallbackRegistry(),
  delegation: new DelegationRuntime({ store, bus, turns, config: { ...DEFAULT_DELEGATION_CONFIG, enabled: false }, dataDir: join(dataDir, 'delegation-off') }),
});
const baseOff = await listen(serverOff);
const rt = { base, token: '' }; // rig 的 SSE 助手只要 base/token
const rtOff = { base: baseOff, token: '' };
// 工具层经回环地址访问运行时（runtime-face 请求期读 env）
process.env.JUSCITE_RUNTIME_URL = base;
process.env.JUSCITE_RUNTIME_TOKEN = '';

const callOn = (root) => async (method, path, body) => {
  const res = await fetch(root + path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, json, text };
};
const call = callOn(base);
const callOff = callOn(baseOff);
const until = async (pred, ms = 6000, step = 25) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (pred()) return true;
    await sleep(step);
  }
  return pred();
};
const framesOf = (sse) => { try { return parseFrames(sse); } catch { return []; } };
const waitFrames = async (sse, pred, ms = 6000) => { await until(() => pred(framesOf(sse)), ms); return framesOf(sse); };
const newThread = async (title) => String((await call('POST', '/v1/threads', { title })).json?.id ?? '');
const heldTurn = async (threadId, prompt, attachmentIds) => {
  const accepted = await call('POST', `/v1/threads/${threadId}/turns`, { prompt, ...(attachmentIds ? { attachmentIds } : {}) });
  const turnId = String(accepted.json?.turnId ?? '');
  await until(() => held.has(turnId));
  return { threadId, turnId, input: held.get(turnId)?.input };
};
const toolCall = (t, callId, toolName) => {
  const item = {
    id: `item_${callId}`, turnId: t.turnId, threadId: t.threadId, role: 'tool', status: 'running',
    createdAt: new Date().toISOString(), kind: 'tool_call', toolName, callId, toolKind: 'tool_call', arguments: {},
  };
  t.input.createItem(item);
  t.input.emit('item_created', { item }, item.id);
  return item;
};
const release = (t) => { held.get(t.turnId)?.release(); held.delete(t.turnId); return until(() => store.getTurn(t.turnId)?.status !== 'running'); };
const strictUp = (seq) => seq.every((s, i) => i === 0 || s > seq[i - 1]);
const j = (v) => JSON.stringify(v);
// SSE 帧＝整条事件平铺（rig.parseFrames 的 data）：{seq,timestamp,threadId,turnId?,itemId?,kind,...载荷}
const routedTo = (x, t, itemId) => x.data?.threadId === t.threadId && x.data?.turnId === t.turnId && x.data?.itemId === itemId;
const firstBad = (list, pred) => { const x = list.find((e) => !pred(e)); return x ? j(x).slice(0, 400) : 'none'; };
// 工具层直调（纯执行层：经回环地址打上面的运行时）。返回 {ok,out,isError} 或 {ok:false,thrown}
const TOOL_BY_NAME = Object.fromEntries(JUSCITE_GUI_TOOL_DEFS.map((d) => [d.name, d]));
const runTool = async (name, args, ctx = {}) => {
  try {
    const out = await TOOL_BY_NAME[name].run(args, ctx);
    return { ok: true, out, isError: out instanceof ToolResultIsError ? out.output : null };
  } catch (err) {
    return { ok: false, thrown: String(err?.message ?? err) };
  }
};

// ===========================================================================
console.log('== A) B6 工具结果流式：POST /v1/runtime/tool-updates ==');
const frameOn = (t) => (callId, output, extra = {}) =>
  call('POST', '/v1/runtime/tool-updates', { threadId: t.threadId, turnId: t.turnId, callId, tool: 'data_compliance', output, ...extra });
try {
  const t = await heldTurn(await newThread('b6-stream'), '[hold] b6');
  const sse = await openSse(rt, t.threadId, { sinceSeq: 0 });
  const frame = frameOn(t);
  const streamId = 'item_stream_call_b6_1';
  toolCall(t, 'call_b6_1', 'data_compliance');
  const partials = [];
  for (const step of [1, 3, 7]) partials.push(await frame('call_b6_1', { partial: true, progress: { step } }, { phase: 'partial' }));
  const running = store.getItem(streamId);
  check('A1', '部分帧：每帧 200；落账为同一条 tool_result（item_stream_<callId>，running，callId/toolName 对上），输出＝本帧快照',
    partials.every((r) => r.status === 200 && r.json?.item?.id === streamId && r.json.item.kind === 'tool_result'
      && r.json.item.status === 'running' && r.json.item.callId === 'call_b6_1' && r.json.item.toolName === 'data_compliance')
      && partials.at(-1)?.json?.item?.output?.progress?.step === 7
      && running?.status === 'running' && running?.output?.progress?.step === 7 && running?.turnId === t.turnId
      && store.listItemsOfTurn(t.turnId).filter((i) => i.id === streamId).length === 1,
    `statuses=${partials.map((r) => r.status).join(',')} ledger=${running?.status}`);
  let frames = await waitFrames(sse, (f) => f.filter((x) => x.kind === 'item_updated' && x.data?.item?.id === streamId).length >= 3);
  const pf = frames.filter((x) => x.kind === 'item_updated' && x.data?.item?.id === streamId);
  check('A2', '真 SSE 面按序收到部分帧：item_updated ≥3、全流 seq 严格递增、快照 step 单调增长（1→3→7）、帧的 itemId 与条目 callId 同一调用',
    pf.length >= 3 && strictUp(frames.map((x) => x.seq)) && pf.map((x) => x.data.item.output.progress.step).join(',') === '1,3,7'
      && pf.every((x) => routedTo(x, t, streamId) && x.data.item.callId === 'call_b6_1'),
    `frames=${pf.length} seqs=${frames.map((x) => x.seq).join(',')}`
      + (pf.every((x) => routedTo(x, t, streamId)) ? '' : ` firstBad=${firstBad(pf, (x) => routedTo(x, t, streamId))}`));
  const final = await frame('call_b6_1', { status: 'completed', rows: 42 }, { phase: 'final' });
  frames = await waitFrames(sse, (f) => f.some((x) => x.kind === 'item_updated' && x.data?.item?.id === streamId && x.data.item.status === 'completed'));
  check('A3', '终帧：phase=final → 同一条条目收敛 completed（finishedAt 置位），输出＝完整结果；SSE 面收到收敛帧',
    final.status === 200 && final.json?.item?.status === 'completed' && typeof final.json.item.finishedAt === 'string'
      && final.json.item.output?.rows === 42 && store.getItem(streamId).status === 'completed'
      && frames.some((x) => x.kind === 'item_updated' && x.data?.item?.id === streamId && x.data.item.status === 'completed'),
    `final=${final.status}/${final.json?.item?.status}`);
  const otherThread = await newThread('b6-other');
  const missCall = await frame('call_nope', 1);
  const missTool = await frame('call_b6_1', 1, { tool: 'other_tool' });
  const missThread = await call('POST', '/v1/runtime/tool-updates', { threadId: otherThread, turnId: t.turnId, callId: 'call_b6_1', tool: 'data_compliance', output: 1 });
  const noOutput = await call('POST', '/v1/runtime/tool-updates', { threadId: t.threadId, turnId: t.turnId, callId: 'call_b6_1', tool: 'data_compliance' });
  const noCall = await call('POST', '/v1/runtime/tool-updates', { threadId: t.threadId, turnId: t.turnId, tool: 'data_compliance', output: 1 });
  const noTool = await call('POST', '/v1/runtime/tool-updates', { threadId: t.threadId, turnId: t.turnId, callId: 'call_b6_1', output: 1 });
  check('A4', 'fail-closed：未知 callId→404；工具名不匹配→404；线程不匹配→404；缺 output→400 validation_error；缺 callId→400；缺 tool→400',
    missCall.status === 404 && missCall.json?.code === 'not_found' && missTool.status === 404 && missThread.status === 404
      && noOutput.status === 400 && noOutput.json?.code === 'validation_error' && noCall.status === 400 && noTool.status === 400,
    `call=${missCall.status} tool=${missTool.status} thread=${missThread.status} noOutput=${noOutput.status} noCall=${noCall.status} noTool=${noTool.status}`);
  toolCall(t, 'call_b6_bound', 'data_compliance');
  const big = 'x'.repeat(12000);
  const bounded = await frame('call_b6_bound', big, { phase: 'partial' });
  check('A5', '§11 输出上限作用于每一帧：超 8000 字符的帧落账为 boundToolOutput 结果（字符串、带截断标注、长度 <6000）',
    bounded.status === 200 && typeof bounded.json?.item?.output === 'string' && bounded.json.item.output === boundToolOutput(big)
      && bounded.json.item.output.length < 6000 && bounded.json.item.output.length < big.length
      && store.getItem('item_stream_call_b6_bound')?.output === boundToolOutput(big),
    `len=${bounded.json?.item?.output?.length}`);
  toolCall(t, 'call_b6_open', 'data_compliance');
  await frame('call_b6_open', { partial: true, step: 1 }, { phase: 'partial' });
  const itemsBefore = store.listItemsOfTurn(t.turnId).length;
  const converged = await release(t);
  frames = await waitFrames(sse, (f) => f.some((x) => x.kind === 'turn_completed'));
  sse.abort();
  const late = await frame('call_b6_open', { partial: true, step: 2 }, { phase: 'partial' });
  check('A6', '回合收敛后：turn status=completed、SSE 面见到 turn_completed；没发终帧的流式条目不再停留 running；迟到帧 409 turn_not_running 且零入账',
    converged && store.getTurn(t.turnId).status === 'completed' && frames.some((x) => x.kind === 'turn_completed')
      && store.getItem('item_stream_call_b6_open').status !== 'running'
      && late.status === 409 && late.json?.code === 'turn_not_running' && store.listItemsOfTurn(t.turnId).length === itemsBefore,
    `turn=${store.getTurn(t.turnId).status} open=${store.getItem('item_stream_call_b6_open').status} late=${late.status}/${late.json?.code}`);

  const t2 = await heldTurn(await newThread('b6-flood'), '[hold] b6 flood');
  const sse2 = await openSse(rt, t2.threadId, { sinceSeq: 0 });
  const frame2 = frameOn(t2);
  toolCall(t2, 'call_b6_flood', 'data_compliance');
  const FLOOD_ID = 'item_stream_call_b6_flood';
  let accepted = 0;
  for (let i = 0; i < 2000; i++) if ((await frame2('call_b6_flood', i, { phase: 'partial' })).status === 200) accepted++;
  const over = await frame2('call_b6_flood', 2000, { phase: 'partial' });
  const floodFrames = () => framesOf(sse2).filter((x) => x.kind === 'item_updated' && x.data?.item?.id === FLOOD_ID).length;
  await until(() => floodFrames() >= 2000, 10000);
  sse2.abort();
  await release(t2);
  check('A7', '洪水护栏：同一调用前 2000 帧全部接纳，第 2001 帧 429 rate_limited；SSE 面收到的该调用帧数恰为上限 2000',
    accepted === 2000 && over.status === 429 && over.json?.code === 'rate_limited' && floodFrames() === 2000,
    `accepted=${accepted} over=${over.status}/${over.json?.code} frames=${floodFrames()}`);

  // 执行端真助手：工具层发流式帧用的就是这两个函数（经回环地址打同一接口）
  const t3 = await heldTurn(await newThread('b6-executor'), '[hold] b6 executor');
  const sse3 = await openSse(rt, t3.threadId, { sinceSeq: 0 });
  toolCall(t3, 'call_b6_exec', 'data_compliance');
  const EXEC_ID = 'item_stream_call_b6_exec';
  const exeCtx = { threadId: t3.threadId, turnId: t3.turnId, callId: 'call_b6_exec' };
  const onUpdate = createToolStream('data_compliance', exeCtx);
  const t0 = Date.now();
  for (const step of [1, 2, 3]) onUpdate({ output: { progress: { step } } });
  await onUpdate({ output: { progress: { step: 4 } } });
  const streamedMs = Date.now() - t0;
  await finalizeToolStream('data_compliance', exeCtx, { status: 'completed', via: 'executor' }, false);
  await createToolStream('data_compliance', {})({ output: '没有回合上下文' });
  await finalizeToolStream('data_compliance', {}, { status: 'completed' }, false);
  frames = await waitFrames(sse3, (f) => f.some((x) => x.kind === 'item_updated' && x.data?.item?.id === EXEC_ID && x.data.item.status === 'completed'));
  const ef = frames.filter((x) => x.kind === 'item_updated' && x.data?.item?.id === EXEC_ID);
  const execItem = store.getItem(EXEC_ID);
  const eSteps = ef.filter((x) => x.data.item.status === 'running').map((x) => x.data.item.output?.progress?.step);
  sse3.abort();
  await release(t3);
  check('A8', '执行端真助手（工具层 createToolStream／finalizeToolStream，经回环打同一接口）：4 个部分帧按 ≥100ms 节流、按序到达（1→2→3→4），终帧收敛 completed；没有回合/调用上下文时是空操作',
    eSteps.join(',') === '1,2,3,4' && ef.length === 5 && strictUp(ef.map((x) => x.seq))
      && ef.every((x) => routedTo(x, t3, EXEC_ID)) && streamedMs >= 290
      && execItem?.status === 'completed' && execItem.output?.via === 'executor'
      && store.listItemsOfTurn(t3.turnId).filter((i) => i.kind === 'tool_result').length === 1,
    `steps=${eSteps.join(',')} frames=${ef.length} ms=${streamedMs} item=${execItem?.status}`);
} catch (err) {
  check('A-x', '§A 执行完整', false, String(err?.stack ?? err).slice(0, 300));
}

// ===========================================================================
console.log('== B) A8 子会话可见：POST /v1/runtime/delegation/child-run ==');
process.env.JUSCITE_STUB_USAGE_FIXTURE = '100,20,0';
try {
  const threadId = await newThread('a8-parent');
  const sse = await openSse(rt, threadId, { sinceSeq: 0 });
  const t = await heldTurn(threadId, '[hold] a8');
  const callId = 'call_a8_1';
  const streamId = `item_stream_${callId}`;
  toolCall(t, callId, 'delegate_task');
  const idleThread = await newThread('a8-idle');
  const noTurn = await call('POST', '/v1/runtime/delegation/child-run', { threadId: idleThread, prompt: '子任务' });
  const unknown = await call('POST', '/v1/runtime/delegation/child-run', { threadId: 'thread_nope', prompt: '子任务' });
  check('B1', '归属门：无 running 回合的线程→409 turn_not_running；未知线程→404 not_found',
    noTurn.status === 409 && noTurn.json?.code === 'turn_not_running' && unknown.status === 404 && unknown.json?.code === 'not_found',
    `noTurn=${noTurn.status}/${noTurn.json?.code} unknown=${unknown.status}/${unknown.json?.code}`);
  const run = await call('POST', '/v1/runtime/delegation/child-run', { threadId, turnId: t.turnId, callId, label: '调研', prompt: '子任务：汇总合成材料' });
  const childId = String(run.json?.childId ?? '');
  check('B2', 'child-run → 200：childId（child_ 前缀）、status=completed、summary=子回答文本、usage.totalTokens=120（合成 100/20）、子线程 id＝childId',
    run.status === 200 && /^child_/.test(childId) && run.json?.id === childId && run.json?.status === 'completed'
      && typeof run.json.summary === 'string' && run.json.summary.length > 0 && run.json?.usage?.totalTokens === 120
      && run.json?.usage?.promptTokens === 100 && run.json?.usage?.completionTokens === 20
      && run.json?.childThreadId === childId && typeof run.json?.childTurnId === 'string' && run.json.childTurnId.length > 0,
    `status=${run.status} child=${childId} runStatus=${run.json?.status} tokens=${run.json?.usage?.totalTokens}`);
  const list = await call('GET', '/v1/threads');
  const row = (list.json?.threads ?? []).find((x) => x.id === childId);
  check('B3', '子会话线程在列表可见：GET /v1/threads 含 childId 行，title=「Child agent: 调研」，parentThreadId＝父线程',
    list.status === 200 && row?.title === 'Child agent: 调研' && row?.parentThreadId === threadId && row?.mode === 'agent',
    j(row && { id: row.id, title: row.title, parentThreadId: row.parentThreadId }));
  const detail = await call('GET', `/v1/threads/${childId}`);
  const childTurns = detail.json?.turns ?? [];
  check('B4', 'GET /v1/threads/{childId} 可读：turns[] 里有已完成的子回合（真 TurnManager 链，带 assistant_text 条目）',
    detail.status === 200 && detail.json?.id === childId && detail.json?.parentThreadId === threadId
      && childTurns.length === 1 && childTurns[0].status === 'completed' && childTurns[0].id === run.json?.childTurnId
      && (childTurns[0].items ?? []).some((i) => i.kind === 'assistant_text' && i.status === 'completed'),
    `status=${detail.status} turns=${childTurns.map((x) => x.status).join(',')}`);
  const frames = await waitFrames(sse, (f) => f.some((x) => x.kind === 'item_updated' && x.data?.child?.childStatus === 'completed'));
  const cf = frames.filter((x) => x.kind === 'item_updated' && x.data?.child);
  check('B5', '父线程 child 里程碑帧（渲染端读点）：恰 2 帧 item_updated（先 running 后 completed）携带 child{childId,parentThreadId,parentTurnId,childLabel,childStatus,childSeq}，三必需字段齐；childSeq 帧间严格递增；帧的 itemId＝父回合流式条目',
    cf.length === 2 && cf.every((x) => x.data.child.childId === childId && x.data.child.parentThreadId === threadId
      && x.data.child.parentTurnId === t.turnId && x.data.child.childLabel === '调研' && routedTo(x, t, streamId)
      && x.data.item?.id === streamId && x.data.item.toolName === 'delegate_task')
      && strictUp(cf.map((x) => x.data.child.childSeq)) && cf[0].data.child.childStatus === 'running' && cf[1].data.child.childStatus === 'completed',
    `frames=${cf.length} seqs=${cf.map((x) => x.data.child.childSeq).join(',')} status=${cf.map((x) => x.data.child.childStatus).join(',')}`
      + (cf.every((x) => routedTo(x, t, streamId)) ? '' : ` firstBad=${firstBad(cf, (x) => routedTo(x, t, streamId))}`));
  const milestone = store.getItem(streamId);
  check('B6', '父回合账本里的里程碑条目：item_stream_<callId> kind=tool_result／toolName=delegate_task／completed／callId 对上／输出带 status 与 summary',
    milestone?.kind === 'tool_result' && milestone.toolName === 'delegate_task' && milestone.status === 'completed' && milestone.callId === callId
      && milestone.output?.status === 'completed' && milestone.output?.summary === run.json?.summary && milestone.output?.usage?.totalTokens === 120,
    `item=${milestone?.kind}/${milestone?.status}`);
  const usage = frames.find((x) => x.kind === 'usage' && x.data?.child?.childId === childId);
  check('B7', '子用量记到父线程账：父线程 usage 帧 tokens.input=100／output=20，带 child.childId 归因',
    usage?.data?.tokens?.input === 100 && usage?.data?.tokens?.output === 20 && usage?.data?.child?.childStatus === 'completed',
    j(usage?.data?.tokens ?? null));
  const diag = await call('GET', `/v1/runtime/delegation/diagnostics?threadId=${threadId}`);
  // 桶键＝「标签:子回合实际模型」；没指定子模型时沿用父线程模型（本装配＝servedModel）
  const aggKey = `调研:${run.json?.model}`;
  check('B8', 'diagnostics：{enabled,active,childRuns,aggregates}；childRuns=1（completed、label=调研）；聚合桶键「标签:模型」且用量入桶',
    diag.status === 200 && diag.json?.enabled === true && diag.json?.active === 0 && diag.json?.childRuns?.length === 1
      && diag.json.childRuns[0].status === 'completed' && diag.json.childRuns[0].label === '调研'
      && run.json?.model === MODEL && diag.json?.aggregates?.length === 1 && diag.json.aggregates[0].key === aggKey
      && diag.json.aggregates[0].runs === 1 && diag.json.aggregates[0].completed === 1 && diag.json.aggregates[0].totalTokens === 120,
    j(diag.json?.aggregates ?? null));
  const childFrames = await collectSse(rt, childId, { sinceSeq: 0 }, (f) => f.some((x) => x.kind === 'turn_completed'), 6000);
  check('B9', '子线程自己的事件（回放可取）：thread_created（标题＝子会话标题）＋ turn_completed；子回合 usage 帧与合成数一致',
    childFrames.some((x) => x.kind === 'thread_created' && x.data?.title === 'Child agent: 调研')
      && childFrames.some((x) => x.kind === 'turn_completed')
      && childFrames.some((x) => x.kind === 'usage' && x.data?.tokens?.input === 100 && x.data?.tokens?.output === 20),
    childFrames.map((x) => x.kind).join(','));

  const info = (await call('GET', '/v1/runtime/info')).json?.capabilities?.delegation;
  check('B10', '能力面 capabilities.delegation＝{status:available,enabled:true,available:true,maxParallel:2,maxChildRuns:8}（配置原值，不谎报）',
    j(info) === j({ status: 'available', enabled: true, available: true, maxParallel: 2, maxChildRuns: 8 }), j(info));
  const usageAll = await call('GET', '/v1/usage?group_by=thread');
  const parentBucket = (usageAll.json?.buckets ?? []).find((b) => b.thread_id === threadId);
  const childBucket = (usageAll.json?.buckets ?? []).find((b) => b.thread_id === childId);
  const usageBad = await call('GET', '/v1/usage?group_by=day');
  check('B11', '用量聚合 GET /v1/usage?group_by=thread（渲染端用量页读的形状）：父线程桶含子用量 input_tokens=100／output_tokens=20／total_tokens=120／turns=1，子线程自己的桶也在；未知分组 → 400',
    usageAll.status === 200 && usageAll.json?.group_by === 'thread' && Array.isArray(usageAll.json?.buckets)
      && parentBucket?.input_tokens === 100 && parentBucket?.output_tokens === 20 && parentBucket?.total_tokens === 120 && parentBucket?.turns === 1
      && childBucket?.input_tokens === 100 && childBucket?.output_tokens === 20
      && usageBad.status === 400 && usageBad.json?.code === 'validation_error',
    j(parentBucket ?? null));
  // delegate_task 工具往返（执行层直调；经回环地址打 child-run）
  toolCall(t, 'call_a8_tool', 'delegate_task');
  toolCall(t, 'call_a8_tool2', 'delegate_task');
  const toolCtx = { threadId, turnId: t.turnId, workspace: '' };
  const def = TOOL_BY_NAME.delegate_task;
  const sp1 = await runTool('delegate_task', { label: '起草', prompt: '子任务：起草代理词' }, { ...toolCtx, callId: 'call_a8_tool' });
  const sp2 = await runTool('delegate_task', { label: '复核', prompt: '子任务：复核证据目录' }, { ...toolCtx, callId: 'call_a8_tool2' });
  const spNoPrompt = await runTool('delegate_task', { label: '缺提示语' }, toolCtx);
  const toolMilestone = store.getItem('item_stream_call_a8_tool');
  check('B12', 'delegate_task 工具往返：输出 {childId,status=completed,summary,usage}；同线程第 N 次派任务带「spawn #N」提示（按该线程已有子任务数＋1）；缺 prompt → isError；入参表 {label,prompt,workspace,model} required[prompt]；policy=auto；里程碑条目落在父回合',
    sp1.ok && !sp1.isError && /^child_/.test(sp1.out?.childId ?? '') && sp1.out.status === 'completed' && typeof sp1.out.summary === 'string'
      && sp1.out.usage?.totalTokens === 120 && /spawn #2\b/.test(String(sp1.out.warning ?? ''))
      && sp2.ok && !sp2.isError && sp2.out.status === 'completed' && /spawn #3\b/.test(String(sp2.out.warning ?? ''))
      && spNoPrompt.isError?.error === 'prompt is required'
      && j(Object.keys(def.inputSchema.properties).sort()) === j(['label', 'model', 'prompt', 'workspace']) && j(def.inputSchema.required) === j(['prompt'])
      && def.inputSchema.additionalProperties === false && def.policy === 'auto'
      && toolMilestone?.status === 'completed' && toolMilestone.output?.childId === sp1.out?.childId,
    j([sp1.isError ?? { status: sp1.out?.status, warning: sp1.out?.warning }, sp2.isError ?? { warning: sp2.out?.warning }, spNoPrompt.isError ?? spNoPrompt.thrown]));
  sse.abort();
  await release(t);

  // 额度门（走默认配置 maxParallel=2／maxChildRuns=8，经 HTTP 面）
  const tb = await heldTurn(await newThread('a8-budget'), '[hold] a8 budget');
  const childRun = (prompt) => call('POST', '/v1/runtime/delegation/child-run', { threadId: tb.threadId, prompt });
  const p1 = childRun('[hold] 并发一');
  const p2 = childRun('[hold] 并发二');
  const parked = await until(() => delegation.active === 2);
  const third = await childRun('第三个子任务');
  for (const [turnId, h] of [...held.entries()]) if (String(h.input.threadId).startsWith('child_')) { h.release(); held.delete(turnId); }
  const [r1, r2] = await Promise.all([p1, p2]);
  let filled = 0;
  for (let i = 0; i < 6; i++) if ((await childRun(`补足次数 ${i}`)).status === 200) filled++;
  const ninth = await childRun('第九个子任务');
  const diagB = await call('GET', `/v1/runtime/delegation/diagnostics?threadId=${tb.threadId}`);
  await release(tb);
  check('B13', '并发上限门（默认 2）：两个子任务都还在跑时第三个 → 409 conflict（parallel budget exhausted）；两个放行后各自 completed；额度归还 active=0',
    parked && third.status === 409 && third.json?.code === 'conflict' && /parallel budget exhausted/.test(String(third.json?.message ?? ''))
      && r1.status === 200 && r1.json?.status === 'completed' && r2.status === 200 && r2.json?.status === 'completed' && delegation.active === 0,
    `parked=${parked} third=${third.status}/${third.json?.code} r=${r1.status}/${r1.json?.status},${r2.status}/${r2.json?.status} active=${delegation.active}`);
  check('B14', '同线程次数上限门（默认 8）：前 8 次全部接纳，第 9 次 → 409 conflict（child-run budget exhausted）；diagnostics.childRuns 恰 8 条',
    filled === 6 && ninth.status === 409 && ninth.json?.code === 'conflict' && /child-run budget exhausted/.test(String(ninth.json?.message ?? ''))
      && diagB.json?.childRuns?.length === 8,
    `filled=${filled} ninth=${ninth.status}/${ninth.json?.code} runs=${diagB.json?.childRuns?.length}`);
  const tOff = await heldTurn(await newThread('a8-off'), '[hold] a8 off');
  const offInfo = (await callOff('GET', '/v1/runtime/info')).json?.capabilities?.delegation;
  const offRun = await callOff('POST', '/v1/runtime/delegation/child-run', { threadId: tOff.threadId, turnId: tOff.turnId, prompt: '子任务' });
  const offDiag = await callOff('GET', `/v1/runtime/delegation/diagnostics?threadId=${tOff.threadId}`);
  await release(tOff);
  check('B15', '未启用时的诚实关闭面（等价 JUSCITE_SUBAGENTS=off）：能力面 {status:disabled,enabled:false,maxParallel,maxChildRuns}；child-run → 403 policy_blocked；diagnostics 200 {enabled:false,active:0,childRuns:[],aggregates:[]}',
    j(offInfo) === j({ status: 'disabled', enabled: false, maxParallel: 2, maxChildRuns: 8 })
      && offRun.status === 403 && offRun.json?.code === 'policy_blocked' && /disabled/.test(String(offRun.json?.message ?? ''))
      && offDiag.status === 200 && j(offDiag.json) === j({ enabled: false, active: 0, childRuns: [], aggregates: [] }),
    j({ offInfo, run: `${offRun.status}/${offRun.json?.code}`, diag: offDiag.json }));
} catch (err) {
  check('B-x', '§B 执行完整', false, String(err?.stack ?? err).slice(0, 300));
} finally {
  if (SAVED_ENV.usage === undefined) delete process.env.JUSCITE_STUB_USAGE_FIXTURE; else process.env.JUSCITE_STUB_USAGE_FIXTURE = SAVED_ENV.usage;
}

// ===========================================================================
console.log('== C) C1 记忆增删改：/v1/memory ==');
try {
  const WS = 'C:\\synthetic\\ws-c1';
  const OTHER_WS = 'C:\\synthetic\\ws-other';
  const MEM = '开票信息：合成所函模板甲';
  const MEM_ALWAYS = '排版偏好：正文宋体小四';
  const post = (body) => call('POST', '/v1/memory', body);
  const patch = (id, body) => call('PATCH', `/v1/memory/${id}`, body);
  const del = (id, permanent = false) => call('DELETE', `/v1/memory/${id}${permanent ? '?permanent=true' : ''}`);
  const get = (p) => call('GET', `/v1/memory${p}`);
  const diag = async () => (await call('GET', '/v1/memory/diagnostics')).json;

  const cap = (await call('GET', '/v1/runtime/info')).json?.capabilities?.memory;
  check('C1', 'capabilities.memory：{status:available,enabled:true,available:true,scopes:[user,workspace,project],maxInjectedRecords:8}',
    cap?.status === 'available' && cap?.enabled === true && cap?.available === true
      && j(cap?.scopes) === j(['user', 'workspace', 'project']) && cap?.maxInjectedRecords === 8, j(cap));
  const created = await post({ content: MEM, scope: 'workspace', workspace: WS, tags: ['开票', '上海分所'], captureSource: 'manual', origin: 'manual', recallPolicy: 'relevant', evidence: [{ sourceKey: 'thread_case_a' }] });
  const mem = created.json?.memory ?? {};
  const id = String(mem.id ?? '');
  check('C2', 'POST /v1/memory → 201 {memory}；记录字段齐全（id、content、scope、workspace、category、recallPolicy、captureSource、origin、evidence、tags、confidence、createdAt=updatedAt，无 disabledAt/deletedAt）',
    created.status === 201 && /^mem_/.test(id) && mem.content === MEM && mem.scope === 'workspace' && mem.workspace === WS && mem.project === WS
      && mem.category === 'other' && mem.recallPolicy === 'relevant' && mem.captureSource === 'manual' && mem.origin === 'manual'
      && Array.isArray(mem.evidence) && mem.evidence[0]?.sourceKey === 'thread_case_a' && mem.tags.includes('开票') && mem.tags.includes('上海分所')
      && mem.confidence === 1 && typeof mem.createdAt === 'string' && mem.updatedAt === mem.createdAt
      && mem.disabledAt === undefined && mem.deletedAt === undefined,
    `status=${created.status} id=${id}`);
  const always = await post({ content: MEM_ALWAYS, scope: 'workspace', workspace: WS, recallPolicy: 'always', tags: ['排版'] });
  const alwaysId = String(always.json?.memory?.id ?? '');
  check('C3', '第二条（recallPolicy=always）→ 201；未写 captureSource/origin 时缺省 manual',
    always.status === 201 && always.json?.memory?.recallPolicy === 'always' && always.json?.memory?.captureSource === 'manual' && always.json?.memory?.origin === 'manual',
    `status=${always.status}`);
  const all = await get(`?workspace=${q(WS)}`);
  const hit = await get(`?workspace=${q(WS)}&query=${q('开票信息')}`);
  const paged = await get(`?workspace=${q(WS)}&limit=1&offset=1`);
  const onlyProject = await get(`?workspace=${q(WS)}&scope=project`);
  const onlyWs = await get(`?workspace=${q(WS)}&scope=workspace`);
  const elsewhere = await get(`?workspace=${q(OTHER_WS)}`);
  const onlyOther = await get(`?workspace=${q(WS)}&category=other`);
  const noPreference = await get(`?workspace=${q(WS)}&category=preference`);
  check('C4', 'GET /v1/memory → {memories,total}：query 过滤；limit/offset 分页（total 仍是过滤后总数）；scope 过滤；category 过滤；别的 workspace 看不到（inScope）',
    all.status === 200 && all.json?.total === 2 && Array.isArray(all.json?.memories)
      && hit.json?.memories.some((m) => m.id === id) && hit.json.total === 1
      && paged.json?.memories.length === 1 && paged.json.total === 2
      && onlyProject.json?.total === 0 && onlyWs.json?.total === 2 && elsewhere.json?.total === 0
      && onlyOther.json?.total === 2 && noPreference.json?.total === 0,
    `all=${all.json?.total} hit=${hit.json?.total} paged=${paged.json?.memories?.length}/${paged.json?.total} project=${onlyProject.json?.total} ws=${onlyWs.json?.total} cat=${onlyOther.json?.total}/${noPreference.json?.total} other=${elsewhere.json?.total}`);
  const off = await patch(id, { disabled: true });
  const on = await patch(id, { disabled: false });
  const renamed = await patch(id, { content: '开票信息：合成所函模板甲（改）', tags: ['开票'] });
  check('C5', 'PATCH /v1/memory/:id → {memory}：disabled=true 置 disabledAt、false 清除；content/tags 可改；updatedAt 前移',
    off.status === 200 && typeof off.json?.memory?.disabledAt === 'string' && off.json.memory.disabledAt !== off.json.memory.createdAt
      && on.status === 200 && on.json?.memory?.disabledAt === undefined
      && renamed.status === 200 && renamed.json?.memory?.content === '开票信息：合成所函模板甲（改）' && j(renamed.json?.memory?.tags) === j(['开票'])
      && renamed.json.memory.updatedAt >= on.json.memory.updatedAt,
    `off=${off.status} on=${on.status} renamed=${renamed.status}`);
  const secret = await post({ content: '数据库连接密码：sup3rS3cret-99', scope: 'workspace', workspace: WS });
  const secretUpd = await patch(id, { content: 'api_key = AKIAIOSFODNN7EXAMPLE-STYLE-KEY-01' });
  check('C6', '捕获策略：含密钥/口令的内容，创建与更新都 400 validation_error（secret_rejected 文案），原条目不被改坏',
    secret.status === 400 && secret.json?.code === 'validation_error' && /Secrets such as/.test(String(secret.json?.message ?? ''))
      && secretUpd.status === 400 && /Secrets such as/.test(String(secretUpd.json?.message ?? ''))
      && (await get(`?workspace=${q(WS)}`)).json.memories.find((m) => m.id === id)?.content === '开票信息：合成所函模板甲（改）',
    `create=${secret.status} update=${secretUpd.status}`);
  const low = await post({ content: '自动捕获低置信标记词七', scope: 'workspace', workspace: WS, captureSource: 'automatic', confidence: 0.5, category: 'profile' });
  const sens = await post({ content: '当事人联系电话13812345678请留存', scope: 'workspace', workspace: WS, captureSource: 'automatic', confidence: 0.95, category: 'profile' });
  const matter = await post({ content: '自动捕获越界类别标记词八', scope: 'workspace', workspace: WS, captureSource: 'automatic', confidence: 0.95, category: 'matter' });
  const ok = await post({ content: '自动捕获合规标记词九', scope: 'workspace', workspace: WS, captureSource: 'automatic', confidence: 0.95, category: 'profile' });
  const okId = String(ok.json?.memory?.id ?? '');
  check('C7', '捕获策略（automatic）：置信 <0.8→409、含敏感标识→409、越界类别→409（都带原因，code=conflict）；合规的放行 201',
    low.status === 409 && /confidence must be at least 0.8/i.test(String(low.json?.message ?? ''))
      && sens.status === 409 && /client, matter, or account-identifying/i.test(String(sens.json?.message ?? ''))
      && matter.status === 409 && /Automatic capture is not allowed/.test(String(matter.json?.message ?? ''))
      && low.json?.code === 'conflict' && ok.status === 201,
    `low=${low.status} sens=${sens.status} matter=${matter.status} ok=${ok.status}`);
  await del(okId); // 让后面的 activeCount 只数前两条
  const d0 = await diag();
  const dup = await post({ content: `  ${'开票信息：合成所函模板甲（改）'.toUpperCase()}  `, scope: 'workspace', workspace: WS, tags: ['合并标签'], evidence: [{ sourceKey: 'thread_case_a2', note: 'second sight' }], confidence: 0.9 });
  const d1 = await diag();
  const merged = dup.json?.memory ?? {};
  check('C8', '同内容重复创建：合并到原条目不新增（activeCount 不变、id 相同）；evidence 合并；tags 并集；confidence 取大',
    dup.status === 201 && merged.id === id && d1.activeCount === d0.activeCount && merged.evidence?.length === 2
      && merged.tags.includes('合并标签') && merged.tags.includes('开票') && merged.confidence === 1,
    `id=${merged.id} active=${d0.activeCount}→${d1.activeCount} evidence=${merged.evidence?.length}`);
  const noWs = await post({ content: '缺 workspace 的 workspace 域记忆', scope: 'workspace' });
  const noPj = await post({ content: '缺 project 的 project 域记忆', scope: 'project' });
  const strayKey = await post({ content: '带未知字段的记忆', scope: 'user', bogus: 1 });
  check('C9', '入参校验：workspace 域必带 workspace、project 域必带 project（400，带原因）；未知字段 400',
    noWs.status === 400 && /workspace is required/.test(String(noWs.json?.message ?? ''))
      && noPj.status === 400 && /project is required/.test(String(noPj.json?.message ?? ''))
      && strayKey.status === 400 && strayKey.json?.code === 'validation_error',
    `ws=${noWs.status} pj=${noPj.status} stray=${strayKey.status}`);
  const missPatch = await patch('mem_definitely_missing', { disabled: true });
  const missDel = await del('mem_definitely_missing');
  check('C10', '404：PATCH／DELETE 未知 id → 404 not_found', missPatch.status === 404 && missPatch.json?.code === 'not_found' && missDel.status === 404 && missDel.json?.code === 'not_found',
    `patch=${missPatch.status} del=${missDel.status}`);
  const soft = await del(id);
  const early = await del(alwaysId, true);
  const purge = await del(id, true);
  const afterPurge = await get(`?workspace=${q(WS)}&include_deleted=true`);
  check('C11', '删除：软删→{memory} 带 deletedAt（tombstone）；未软删先永久删除→409 conflict；软删后永久删除→{id,purged:true} 且记录消失',
    soft.status === 200 && typeof soft.json?.memory?.deletedAt === 'string'
      && early.status === 409 && early.json?.code === 'conflict' && /must be deleted before/.test(String(early.json?.message ?? ''))
      && purge.status === 200 && purge.json?.id === id && purge.json?.purged === true
      && afterPurge.json?.memories.every((m) => m.id !== id),
    `soft=${soft.status} early=${early.status}/${early.json?.code} purge=${purge.status}`);
  const softAlways = await del(alwaysId);
  const tombs = await get(`?workspace=${q(WS)}&state=deleted&include_deleted=true`);
  const activeView = await get(`?workspace=${q(WS)}`);
  const d2 = await diag();
  // 到此的账：id 已永久删除（文件应消失）；okId 与 alwaysId 是两条软删墓碑
  const tombIds = (tombs.json?.memories ?? []).map((m) => m.id).sort();
  const memFiles = existsSync(join(dataDir, 'memory')) ? readdirSync(join(dataDir, 'memory')) : [];
  check('C12', 'diagnostics：{enabled,rootDir,activeCount,tombstoneCount,lastInjectedIds}；state=deleted 查得到墓碑（带 deletedAt）；默认列表不含已删；落盘＝每条一个 JSON（<dataDir>/memory/），永久删除的已无文件',
    d2?.enabled === true && d2?.rootDir === join(dataDir, 'memory') && d2?.activeCount === 0 && d2?.tombstoneCount === 2 && Array.isArray(d2?.lastInjectedIds)
      && tombs.status === 200 && j(tombIds) === j([okId, alwaysId].sort()) && tombs.json.memories.every((m) => typeof m.deletedAt === 'string')
      && activeView.json?.total === 0
      && memFiles.length === 2 && memFiles.every((f) => f.endsWith('.json')),
    j({ ...d2, tombIds, memFiles }));
  const badScope = await get('?scope=galaxy');
  const badLimit = await get('?limit=-5');
  const badOffset = await get('?offset=abc');
  check('C13', '错误语义：坏枚举→400 invalid memory list filter；坏分页→400 invalid memory list pagination',
    badScope.status === 400 && /invalid memory list filter/.test(String(badScope.json?.message ?? ''))
      && badLimit.status === 400 && badOffset.status === 400 && /invalid memory list pagination/.test(String(badLimit.json?.message ?? '')),
    `scope=${badScope.status} limit=${badLimit.status} offset=${badOffset.status}`);

  const offCap = (await callOff('GET', '/v1/runtime/info')).json?.capabilities?.memory;
  const offCalls = await Promise.all([
    callOff('GET', '/v1/memory'), callOff('POST', '/v1/memory', { content: '关闭态下的写入' }),
    callOff('PATCH', '/v1/memory/mem_off', { disabled: true }), callOff('DELETE', '/v1/memory/mem_off'),
  ]);
  const offDiag = await callOff('GET', '/v1/memory/diagnostics');
  check('C14', '关闭态（等价 JUSCITE_MEMORY=off）：列表/建/改/删 → 503 capability_unavailable；diagnostics 保持 200 全零形状；能力面 {status:disabled,enabled:false,available:false,reason}',
    offCalls.every((r) => r.status === 503 && r.json?.code === 'capability_unavailable')
      && offDiag.status === 200 && j(offDiag.json) === j({ enabled: false, rootDir: '', activeCount: 0, tombstoneCount: 0, lastInjectedIds: [] })
      && offCap?.status === 'disabled' && offCap?.enabled === false && offCap?.available === false && typeof offCap?.reason === 'string'
      && j(offCap?.scopes) === j(['user', 'workspace', 'project']) && offCap?.maxInjectedRecords === 8,
    `calls=${offCalls.map((r) => r.status).join(',')} diag=${offDiag.status} cap=${offCap?.status}`);

  const memDir = join(dataDir, 'memory');
  const beforeBad = await diag();
  writeFileSync(join(memDir, 'zz-corrupt.json'), '{not json');
  writeFileSync(join(memDir, 'zz-badshape.json'), '{"hello":1}');
  const afterBad = await diag();
  const listAfterBad = await get(`?workspace=${q(WS)}&include_deleted=true`);
  let traversal = '';
  try { memoryStore.recordPath('../../escape'); } catch (err) { traversal = String(err?.message ?? err); }
  rmSync(join(memDir, 'zz-corrupt.json'), { force: true });
  rmSync(join(memDir, 'zz-badshape.json'), { force: true });
  check('C15', '存储层直测：坏 JSON 与形状不对的记录文件读表时静默跳过（列表不炸、计数不变）；记录 id 白名单拒绝路径穿越',
    afterBad.tombstoneCount === beforeBad.tombstoneCount && afterBad.activeCount === 0 && listAfterBad.status === 200
      && /invalid memory id/.test(traversal),
    `tombs=${beforeBad.tombstoneCount}→${afterBad.tombstoneCount} list=${listAfterBad.status} traversal=${traversal}`);

  const WS_R = 'C:\\synthetic\\ws-recall';
  const recallStore = new FileMemoryStore({ rootDir: join(dataDir, 'memory-recall'), config: { enabled: true, maxInjectedRecords: 4 } });
  const mk = (content, extra = {}) => recallStore.create({ content, scope: 'workspace', workspace: WS_R, ...extra });
  const a1 = await mk('常驻一：每稿必核当事人信息', { recallPolicy: 'always', confidence: 0.9 });
  const a2 = await mk('常驻二：落款用合成所全称', { recallPolicy: 'always', confidence: 0.95 });
  const a3 = await mk('常驻三：文末附送达地址', { recallPolicy: 'always', confidence: 0.8 });
  const rel = await mk('排版偏好：正文宋体小四', { tags: ['排版'] });
  await mk('开票信息：合成所函模板乙', { tags: ['开票'] });
  const offRec = await mk('常驻但已停用：旧模板', { recallPolicy: 'always', confidence: 1 });
  await recallStore.update(offRec.id, { disabled: true });
  const ids = (list) => list.map((m) => m.id).join(',');
  const ranked = await recallStore.retrieve({ query: '排版', workspace: WS_R, limit: 4 });
  const unrelated = await recallStore.retrieve({ query: '这份合同什么时候到期', workspace: WS_R });
  const clamp = await recallStore.retrieve({ query: '排版', workspace: WS_R, limit: 999 });
  const resolved = await createFileMemoryTurnResolver(recallStore).resolveTurn({ prompt: '请按排版偏好排版', workspace: WS_R });
  const injected = await recallStore.diagnostics();
  const closedStore = new FileMemoryStore({ rootDir: join(dataDir, 'memory-closed'), config: { enabled: false, maxInjectedRecords: 4 } });
  const resolvedEmpty = await createFileMemoryTurnResolver(closedStore).resolveTurn({ prompt: '随便问', workspace: WS_R });
  check('C16', '召回排序与注入（跨会话记忆的读点）：常驻（always）条目排前、按置信降序、占 60% 配额；其余按相关度补位（不相关的 0 分不进；已停用的不进）；limit 夹在注入上限内；解析器产出注入块「Relevant long-term memories for this turn:」并记下 lastInjectedIds；关闭的库召回为空',
    ids(ranked) === ids([a2, a1, a3, rel]) && ids(unrelated) === ids([a2, a1, a3]) && clamp.length === 4
      && resolved.memoryIds.join(',') === ids(ranked) && resolved.instructions.length === 1
      && resolved.injectionText === resolved.instructions.join('\n\n')
      && resolved.injectionText.startsWith('Relevant long-term memories for this turn:\n') && resolved.injectionText.includes(`- [${a2.id}] (workspace) 常驻二：落款用合成所全称`)
      && injected.lastInjectedIds.join(',') === ids(ranked) && resolvedEmpty.memoryIds.length === 0 && resolvedEmpty.injectionText === '',
    j({ ranked: ids(ranked), unrelated: ids(unrelated), clamp: clamp.length, injected: injected.lastInjectedIds.length }));

  const WS_T = 'C:\\synthetic\\ws-tool';
  const ctxT = { workspace: WS_T, threadId: 'thread_tool' };
  const autoOther = await runTool('memory_create', { content: '工具自动捕获的零散记录' }, ctxT);
  const autoLow = await runTool('memory_create', { content: '工具自动捕获的低置信记录', confidence: 0.5, category: 'profile' }, ctxT);
  const secretT = await runTool('memory_create', { content: 'api_key = AKIAIOSFODNN7EXAMPLE-STYLE-KEY-02' }, ctxT);
  const createdT = await runTool('memory_create', { content: '工具手动记录：开庭前核对证据原件', capture_source: 'manual', tags: ['开庭'] }, ctxT);
  const idT = String(createdT.out?.memory?.id ?? '');
  const searchT = await runTool('memory_search', { query: '开庭' }, ctxT);
  const searchNoQuery = await runTool('memory_search', {}, ctxT);
  const disableT = await runTool('memory_update', { id: idT, disabled: true }, ctxT);
  const enableT = await runTool('memory_update', { id: idT, disabled: false, tags: ['开庭', '证据'] }, ctxT);
  const deleteT = await runTool('memory_delete', { id: idT });
  const policies = Object.fromEntries(['memory_search', 'memory_create', 'memory_update', 'memory_delete', 'attachment_get', 'attachment_read_content', 'attachment_diagnostics', 'delegate_task']
    .map((n) => [n, TOOL_BY_NAME[n]?.policy]));
  check('C17', '记忆四工具往返（经回环地址打 /v1/memory）：名单与审批档（查/建=auto，改/删=on-request；附件三件与 delegate_task 均 auto）；自动捕获越界类别或低置信 → isError confirmation_required；含密钥 → isError secret_rejected；手动建 → {memory}；search → {total,memories}（缺 query → isError）；改（停用/恢复/标签）与删（墓碑）往返',
    j(policies) === j({ memory_search: 'auto', memory_create: 'auto', memory_update: 'on-request', memory_delete: 'on-request', attachment_get: 'auto', attachment_read_content: 'auto', attachment_diagnostics: 'auto', delegate_task: 'auto' })
      && autoOther.isError?.code === 'confirmation_required' && autoOther.isError.confirmationRequired === true
      && autoLow.isError?.code === 'confirmation_required' && secretT.isError?.code === 'secret_rejected'
      && createdT.ok && !createdT.isError && /^mem_/.test(idT) && createdT.out.memory.captureSource === 'manual' && createdT.out.memory.workspace === WS_T
      && searchT.ok && searchT.out?.total === 1 && searchT.out.memories[0]?.id === idT && searchNoQuery.isError?.error === 'query is required'
      && typeof disableT.out?.memory?.disabledAt === 'string' && enableT.out?.memory?.disabledAt === undefined && j(enableT.out?.memory?.tags) === j(['开庭', '证据'])
      && typeof deleteT.out?.memory?.deletedAt === 'string' && (await get(`?workspace=${q(WS_T)}`)).json?.total === 0,
    j({ autoOther: autoOther.isError ?? autoOther.thrown, autoLow: autoLow.isError?.code ?? autoLow.thrown, secret: secretT.isError?.code ?? secretT.thrown,
      created: idT, search: searchT.out?.total ?? searchT.thrown, disabled: typeof disableT.out?.memory?.disabledAt, tags: enableT.out?.memory?.tags, deleted: typeof deleteT.out?.memory?.deletedAt }));
} catch (err) {
  check('C-x', '§C 执行完整', false, String(err?.stack ?? err).slice(0, 300));
}

// ===========================================================================
console.log('== D) C4 附件：/v1/attachments ==');
try {
  const WS = 'C:\\synthetic\\ws-c4';
  const PNG = pngBytes(321, 97);
  const PNG_B64 = b64(PNG);
  const DOC_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const DOC_LINES = ['民事判决书（合成材料）', '本院认为，被告应于本判决生效之日起十日内支付货款。', '判决如下：', '一、被告支付货款人民币十万元；', '二、驳回原告其余诉讼请求。'];
  const DOCX = zipStore([['word/document.xml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>\n`
    + DOC_LINES.map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('\n')
    + '\n</w:body></w:document>\n', 'utf8')]]);
  const upload = (body) => call('POST', '/v1/attachments', body);

  const cap = (await call('GET', '/v1/runtime/info')).json?.capabilities?.attachments;
  check('D1', 'capabilities.attachments：available；maxImageBytes=5MB；maxImageDimension=4096；textFallback 512KiB／1280／webp',
    cap?.status === 'available' && cap?.enabled === true && cap?.available === true && cap?.maxImageBytes === 5 * 1024 * 1024
      && cap?.maxImageDimension === 4096 && Array.isArray(cap?.allowedMimeTypes) && cap?.textFallbackMaxBase64Bytes === 512 * 1024
      && cap?.textFallbackMaxImageDimension === 1280 && cap?.textFallbackPreferredMimeType === 'image/webp', j(cap));
  const up = await upload({ name: '证据一.png', mimeType: 'image/png', dataBase64: PNG_B64 });
  const att = up.json?.attachment ?? {};
  const imgId = String(att.id ?? '');
  check('D2', '上传 PNG → 201 {attachment}：id=att_+24 位内容哈希、hash=sha256、byteSize、mimeType、width=321／height=97（魔数解析，不依赖图片库）',
    up.status === 201 && /^att_[a-f0-9]{24}$/.test(imgId) && att.hash === createHash('sha256').update(PNG).digest('hex')
      && att.mimeType === 'image/png' && att.byteSize === PNG.byteLength && att.width === 321 && att.height === 97
      && Array.isArray(att.threadIds) && att.threadIds.length === 0 && att.textFallback === undefined,
    `status=${up.status} id=${imgId} w=${att.width} h=${att.height}`);
  const jpeg = await upload({ name: '照片.jpg', dataBase64: b64(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])) });
  const badMime = await upload({ name: '伪装.png', mimeType: 'text/plain', dataBase64: PNG_B64 });
  const noName = await upload({ dataBase64: PNG_B64 });
  check('D3', '图片识别与拒绝：JPEG 只凭签名识别为 image/jpeg；声明 MIME 与图片内容不符→400 attachment_validation_failed；缺字段→400 同码',
    jpeg.status === 201 && jpeg.json?.attachment?.mimeType === 'image/jpeg' && jpeg.json.attachment.width === undefined
      && badMime.status === 400 && badMime.json?.code === 'attachment_validation_failed' && /declared MIME type does not match image content/.test(String(badMime.json?.message ?? ''))
      && noName.status === 400 && noName.json?.code === 'attachment_validation_failed' && Array.isArray(noName.json?.details),
    `jpeg=${jpeg.status}/${jpeg.json?.attachment?.mimeType} mime=${badMime.status} body=${noName.status}`);
  const fallback = { dataBase64: PNG_B64, mimeType: 'image/png', byteSize: PNG.byteLength, width: 321, height: 97 };
  const up2 = await upload({ name: '证据一.png', mimeType: 'image/png', dataBase64: PNG_B64, threadId: 'thread_scope_b', workspace: WS, textFallback: fallback });
  const att2 = up2.json?.attachment ?? {};
  check('D4', '同内容再上传 → 同 id（内容寻址幂等）＋ scope 合并（threadIds／workspaces）＋ textFallback 落到记录',
    up2.status === 201 && att2.id === imgId && j(att2.threadIds) === j(['thread_scope_b']) && j(att2.workspaces) === j([WS])
      && att2.textFallback?.dataBase64 === PNG_B64 && att2.textFallback?.width === 321 && att2.textFallback?.height === 97,
    `id=${att2.id} threadIds=${j(att2.threadIds)}`);
  const doc = await upload({ name: '判决节选.docx', mimeType: DOC_MIME, dataBase64: b64(DOCX) });
  const docId = String(doc.json?.attachment?.id ?? '');
  check('D5', '文档附件（.docx）→ 201（hash=sha256，byteSize=字节数，非图片无宽高）',
    doc.status === 201 && /^att_[a-f0-9]{24}$/.test(docId) && doc.json?.attachment?.hash === createHash('sha256').update(DOCX).digest('hex')
      && doc.json.attachment.byteSize === DOCX.length && doc.json.attachment.mimeType === DOC_MIME && doc.json.attachment.width === undefined, `status=${doc.status}`);
  const meta = await call('GET', `/v1/attachments/${imgId}`);
  const meta404 = await call('GET', '/v1/attachments/att_000000000000000000000000');
  check('D6', 'GET /v1/attachments/:id → {attachment}（含宽高）；未知 id → 404 not_found',
    meta.status === 200 && meta.json?.attachment?.id === imgId && meta.json.attachment.width === 321 && meta.json.attachment.height === 97
      && meta404.status === 404 && meta404.json?.code === 'not_found', `meta=${meta.status} miss=${meta404.status}`);
  const content = await call('GET', `/v1/attachments/${docId}/content?thread_id=any`);
  const denied = await call('GET', `/v1/attachments/${imgId}/content?thread_id=thread_OTHER`);
  const byThread = await call('GET', `/v1/attachments/${imgId}/content?thread_id=thread_scope_b`);
  const byWs = await call('GET', `/v1/attachments/${imgId}/content?workspace=${q(WS)}`);
  check('D7', '内容读取：{attachment(不含 data), dataBase64} 往返逐字节全等；scope 不符→403 forbidden（not authorized）；按 threadId 或 workspace 命中→200',
    content.status === 200 && content.json?.attachment?.data === undefined && content.json?.attachment?.id === docId
      && Buffer.from(content.json?.dataBase64 ?? '', 'base64').equals(DOCX)
      && denied.status === 403 && denied.json?.code === 'forbidden' && /not authorized/i.test(String(denied.json?.message ?? ''))
      && byThread.status === 200 && Buffer.from(byThread.json?.dataBase64 ?? '', 'base64').equals(PNG)
      && byWs.status === 200 && Buffer.from(byWs.json?.dataBase64 ?? '', 'base64').equals(PNG),
    `content=${content.status} denied=${denied.status}/${denied.json?.code} thread=${byThread.status} ws=${byWs.status}`);
  const diag = await call('GET', '/v1/attachments/diagnostics');
  check('D8', 'diagnostics（集合级路径）：{enabled,rootDir,count,totalBytes}；落盘 {id}.bin／{id}.json／files/{id}/原文件名',
    diag.status === 200 && diag.json?.enabled === true && diag.json?.rootDir === join(dataDir, 'attachments') && diag.json?.count === 3
      && diag.json?.totalBytes === PNG.byteLength + 16 + DOCX.length
      && existsSync(join(dataDir, 'attachments', `${imgId}.bin`)) && existsSync(join(dataDir, 'attachments', `${imgId}.json`))
      && existsSync(join(dataDir, 'attachments', 'files', imgId, '证据一.png')),
    j(diag.json));

  // ---- 回合解析（附件到达委托输入）----
  const CIMG = pngBytes(201, 150);
  const cImgId = String((await upload({ name: '证据C.png', mimeType: 'image/png', dataBase64: b64(CIMG) })).json?.attachment?.id ?? '');
  const threadA = await newThread('c4-turn');
  const t1 = await heldTurn(threadA, '[hold] 请看判决节选与图片', [docId, cImgId]);
  const a1 = t1.input.attachments;
  check('D9', '带附件的回合：解析结果到达委托输入——ids 两枚；默认不开视觉（imageInput=false、imageAttachments 空）；图片走 textFallback（原图 base64＋宽高＋wasCompressed=false）；文档出文件引用＋文档地图（extracted，正文逐行可读）',
    a1 && j(a1.ids) === j([docId, cImgId]) && a1.imageInput === false && a1.imageAttachments.length === 0
      && a1.textFallbacks.length === 1 && a1.textFallbacks[0].id === cImgId && a1.textFallbacks[0].mimeType === 'image/png'
      && a1.textFallbacks[0].dataBase64 === b64(CIMG) && a1.textFallbacks[0].width === 201 && a1.textFallbacks[0].height === 150 && a1.textFallbacks[0].wasCompressed === false
      && a1.documentMaps.length === 1 && a1.documentMaps[0].id === docId && a1.documentMaps[0].status === 'extracted'
      && a1.documentMaps[0].text === DOC_LINES.join('\n') && typeof a1.documentMaps[0].headText === 'string' && a1.documentMaps[0].headText.length > 0
      && a1.fileReferences.length === 2 && a1.fileReferences.every((f) => existsSync(f.localFilePath)) && a1.ocrResults.length === 0,
    j(a1 && { ids: a1.ids, imageInput: a1.imageInput, fallbacks: a1.textFallbacks.length, maps: a1.documentMaps.map((m) => m.status) }));
  check('D10', '注入块 instructionText：<attachment_context> 包住「Uploaded file access」（本地路径）＋<uploaded_document_map>（点名 attachment_read_content；已提取的文档印出结构地图）；无视觉注记；pipelineDetails：附件两枚、模态=[text]、textFallback 1（image/png）、图像 0',
    typeof a1?.instructionText === 'string' && a1.instructionText.startsWith('<attachment_context>') && a1.instructionText.endsWith('</attachment_context>')
      && a1.instructionText.includes('Uploaded file access:') && a1.instructionText.includes('attachment_read_content')
      && a1.instructionText.includes(`判决节选.docx (${DOC_MIME}, ${docId}): ${a1.fileReferences.find((f) => f.id === docId)?.localFilePath}`)
      && a1.instructionText.includes('<uploaded_document_map>') && a1.instructionText.includes(`--- MAP BEGIN: 判决节选.docx (${docId}) ---`)
      && a1.visionInstruction === '' && j(a1.pipelineDetails?.attachmentIds) === j([docId, cImgId])
      && j(a1.pipelineDetails?.modelInputModalities) === j(['text']) && a1.pipelineDetails?.textFallbackCount === 1
      && j(a1.pipelineDetails?.textFallbackMimeTypes) === j(['image/png']) && a1.pipelineDetails?.imageAttachmentCount === 0,
    j(a1?.pipelineDetails ?? null));
  await release(t1);
  const t1Item = store.listItemsOfTurn(t1.turnId).find((i) => i.kind === 'user_message');
  check('D11', '回合收敛 completed；user_message 条目落 attachmentIds（后续回合据此继承）',
    store.getTurn(t1.turnId).status === 'completed' && j(t1Item?.attachmentIds) === j([docId, cImgId]),
    `turn=${store.getTurn(t1.turnId).status} ids=${j(t1Item?.attachmentIds)}`);
  const t2 = await heldTurn(threadA, '[hold] 第二轮不带附件');
  const a2 = t2.input.attachments;
  await release(t2);
  check('D12', '线程后续回合继承先前的附件上下文（本轮没带附件，ids 仍为两枚）', j(a2?.ids) === j([docId, cImgId]) && a2?.textFallbacks.length === 1,
    j(a2?.ids ?? null));

  // ---- textFallback 预算与“优先用存下的 fallback”----
  const FB_B64 = b64(Buffer.from('synthetic-stored-fallback'));
  const fbImgId = String((await upload({
    name: '存了替代文本的图.png', mimeType: 'image/png', dataBase64: b64(pngBytes(64, 48)),
    textFallback: { dataBase64: FB_B64, mimeType: 'image/png', byteSize: 25, width: 64, height: 48 },
  })).json?.attachment?.id ?? '');
  const bigImgId = String((await upload({ name: '超预算大图.png', mimeType: 'image/png', dataBase64: b64(pngBytes(4000, 3000, 420_000)) })).json?.attachment?.id ?? '');
  const fbBigId = String((await upload({
    name: '替代文本本身超预算.png', mimeType: 'image/png', dataBase64: b64(pngBytes(48, 48)),
    textFallback: { dataBase64: 'A'.repeat(520 * 1024), mimeType: 'image/png', byteSize: 10, width: 48, height: 48 },
  })).json?.attachment?.id ?? '');
  const t3 = await heldTurn(await newThread('c4-fallback'), '[hold] 三张图', [fbImgId, bigImgId, fbBigId]);
  const fb = t3.input.attachments?.textFallbacks ?? [];
  await release(t3);
  const byId = (x) => fb.find((f) => f.id === x) ?? {};
  // 委托实际拼到提示语后的文本块：省略必须写明原因（BH-21：内容绝不静默丢）
  const OMIT_RE = /Content: omitted because the file exceeds the text fallback size limit\./g;
  const blocks = attachmentPromptBlocks(t3.input.attachments);
  check('D13', 'textFallback 预算（512KiB）：预算内优先用存下的 fallback（宽高随 fallback）；原图超预算→dataBase64 为空但元数据齐全；fallback 本身超预算→同样置空；提示块里预算内的带 base64、超预算的两块都明写省略原因',
    j(t3.input.attachments?.ids) === j([fbImgId, bigImgId, fbBigId]) && byId(fbImgId).dataBase64 === FB_B64 && byId(fbImgId).byteSize === 25
      && byId(fbImgId).width === 64 && byId(fbImgId).height === 48 && byId(fbImgId).wasCompressed === undefined
      && byId(bigImgId).dataBase64 === '' && byId(bigImgId).byteSize === 420024 && byId(bigImgId).width === 4000 && byId(bigImgId).wasCompressed === false
      && byId(fbBigId).dataBase64 === '' && byId(fbBigId).width === 48
      && (blocks.match(/\[Attached file\]/g) ?? []).length === 3 && blocks.includes(`Dimensions: 64x48`) && blocks.includes(`Dimensions: 4000x3000`)
      && blocks.includes(`Base64:\n\`\`\`base64\n${FB_B64}\n\`\`\``) && (blocks.match(OMIT_RE) ?? []).length === 2,
    j(fb.map((f) => [f.name, f.dataBase64.length, f.byteSize, f.width])));

  // ---- 显式开视觉 ----
  process.env.JUSCITE_IMAGE_INPUT = '1';
  let a4;
  try {
    const t4 = await heldTurn(await newThread('c4-vision'), '[hold] 看图', [cImgId]);
    a4 = t4.input.attachments;
    await release(t4);
  } finally {
    process.env.JUSCITE_IMAGE_INPUT = '';
  }
  check('D14', '显式开视觉（JUSCITE_IMAGE_INPUT=1）：图片作为图像部分下发（mime＋base64＋宽高），不再走 textFallback，带视觉注记；pipelineDetails 随之翻转（模态=[text,image]）',
    a4?.imageInput === true && a4.imageAttachments.length === 1 && a4.imageAttachments[0].id === cImgId && a4.imageAttachments[0].mimeType === 'image/png'
      && a4.imageAttachments[0].dataBase64 === b64(CIMG) && a4.imageAttachments[0].width === 201 && a4.textFallbacks.length === 0
      && typeof a4.visionInstruction === 'string' && a4.visionInstruction.length > 0
      && j(a4.pipelineDetails?.modelInputModalities) === j(['text', 'image']) && a4.pipelineDetails?.imageAttachmentCount === 1
      && a4.pipelineDetails?.imageAttachmentBase64Bytes === CIMG.length && j(a4.pipelineDetails?.imageAttachmentMimeTypes) === j(['image/png'])
      && a4.pipelineDetails?.textFallbackCount === 0,
    j(a4 && { imageInput: a4.imageInput, images: a4.imageAttachments.length, fallbacks: a4.textFallbacks.length }));

  // ---- 引用通道：越权具名失败、未知 id 当场拦 ----
  const scopedId = String((await upload({ name: '他线程的图.png', mimeType: 'image/png', dataBase64: b64(pngBytes(32, 32)), threadId: 'thread_scope_other' })).json?.attachment?.id ?? '');
  const threadV = await newThread('c4-victim');
  const heldBefore = held.size;
  const tv = await call('POST', `/v1/threads/${threadV}/turns`, { prompt: '[hold] 越权引用', attachmentIds: [scopedId] });
  const failed = await until(() => ['failed', 'aborted'].includes(store.getTurn(String(tv.json?.turnId ?? ''))?.status));
  const victim = store.getTurn(String(tv.json?.turnId ?? ''));
  const bogus = await call('POST', `/v1/threads/${threadV}/turns`, { prompt: '引用不存在的附件', attachmentIds: ['att_000000000000000000000000'] });
  const vFrames = await collectSse(rt, threadV, { sinceSeq: 0 }, (f) => f.some((x) => x.kind === 'error'), 4000);
  const vError = vFrames.find((x) => x.kind === 'error');
  check('D15', '引用通道：引用别的线程私有附件的回合→具名失败（回合 error 含 not authorized，线程事件流上有 error 帧可回放），委托不被调用（内容绝不静默丢）；引用不存在的附件 id→POST 当场 400 attachment_validation_failed',
    tv.status === 200 && failed && victim?.status === 'failed' && /not authorized/i.test(String(victim?.error ?? '')) && held.size === heldBefore
      && /not authorized/i.test(j(vError?.data ?? null))
      && bogus.status === 400 && bogus.json?.code === 'attachment_validation_failed',
    `turn=${victim?.status}/${String(victim?.error ?? '').slice(0, 80)} errorFrame=${vError ? 'yes' : 'no'} bogus=${bogus.status}/${bogus.json?.code}`);

  const list501 = await call('GET', '/v1/attachments');
  check('D16', '列表接口保持具名 501：GET /v1/attachments → 501 not_implemented（不裸 404，也不被 /:id 路由吞掉）',
    list501.status === 501 && list501.json?.code === 'not_implemented' && /attachments list/.test(String(list501.json?.message ?? '')),
    `${list501.status}/${list501.json?.code}`);

  // ---- 内联上传通道：POST turns 带 attachments:[{path,name}] ----
  const wsInline = join(dataDir, 'ws-inline');
  mkdirSync(wsInline, { recursive: true });
  const INLINE = '民事起诉状（合成材料）\n\n诉讼请求：判令被告支付货款人民币十万元。\n';
  writeFileSync(join(wsInline, '起诉状.txt'), INLINE, 'utf8');
  writeFileSync(join(dataDir, 'outside-root.txt'), '不该被读到的内容', 'utf8');
  const threadI = String((await call('POST', '/v1/threads', { title: 'c4-inline', workspace: wsInline })).json?.id ?? '');
  const inlineOk = await call('POST', `/v1/threads/${threadI}/turns`, { prompt: '看附件', attachments: [{ path: join(wsInline, '起诉状.txt'), name: '起诉状.txt' }] });
  const inlineTurnId = String(inlineOk.json?.turnId ?? '');
  await until(() => store.getTurn(inlineTurnId)?.status === 'completed');
  const inlineItem = store.listItemsOfTurn(inlineTurnId).find((i) => i.kind === 'user_message');
  const inlineId = String(inlineItem?.attachmentIds?.[0] ?? '');
  const inlineMeta = await call('GET', `/v1/attachments/${inlineId}`);
  const inlineBytes = await call('GET', `/v1/attachments/${inlineId}/content?thread_id=${threadI}`);
  const inlineDenied = await call('GET', `/v1/attachments/${inlineId}/content?thread_id=${threadA}`);
  const countBeforeEscape = (await call('GET', '/v1/attachments/diagnostics')).json?.count;
  const escape = await call('POST', `/v1/threads/${threadI}/turns`, { prompt: '越界', attachments: [{ path: join(dataDir, 'outside-root.txt') }] });
  const badEntry = await call('POST', `/v1/threads/${threadI}/turns`, { prompt: '坏条目', attachments: [{ name: '没有路径' }] });
  const threadIAfter = await call('GET', `/v1/threads/${threadI}`);
  const countAfterEscape = (await call('GET', '/v1/attachments/diagnostics')).json?.count;
  check('D17', '内联上传通道（POST turns 带 attachments:[{path,name}]）：线程工作区内的文件入库成 att_ id，落到 user_message.attachmentIds，内容逐字节一致，且只对该线程可读；受管根（附件库根／线程工作区／显式 workspace）之外 → 400 attachment_validation_failed，不入库也不建回合；缺 path 的条目 → 400',
    inlineOk.status === 200 && /^att_[a-f0-9]{24}$/.test(inlineId) && j(inlineItem?.attachmentIds) === j([inlineId])
      && inlineMeta.json?.attachment?.name === '起诉状.txt' && j(inlineMeta.json?.attachment?.threadIds) === j([threadI])
      && inlineBytes.status === 200 && Buffer.from(inlineBytes.json?.dataBase64 ?? '', 'base64').toString('utf8') === INLINE
      && inlineDenied.status === 403
      && escape.status === 400 && escape.json?.code === 'attachment_validation_failed' && /managed roots/.test(String(escape.json?.message ?? ''))
      && badEntry.status === 400 && badEntry.json?.code === 'attachment_validation_failed'
      && threadIAfter.json?.turns?.length === 1 && countAfterEscape === countBeforeEscape,
    `ok=${inlineOk.status}/${inlineId} meta=${inlineMeta.status} bytes=${inlineBytes.status} denied=${inlineDenied.status} escape=${escape.status}/${String(escape.json?.message ?? '').slice(0, 60)} bad=${badEntry.status} turns=${threadIAfter.json?.turns?.length} count=${countBeforeEscape}→${countAfterEscape}`);

  // ---- 文档地图纯函数（注入块里印的结构索引就是它产出的）----
  const para = (i) => `第${i}条 合同条款${i}：当事人应当按照约定全面履行自己的义务，并遵循诚信原则行使权利、履行义务。`;
  const longDoc = ['', '第 3 页', ...Array.from({ length: 60 }, (_, i) => para(i + 1)), '本院认为', '被告应于本判决生效之日起十日内支付货款。', '判决如下', '一、被告支付货款人民币十万元；'];
  const map = buildDocumentMap(longDoc.join('\n'));
  const rendered = renderDocumentMapText(map, '判决书.txt');
  const small = renderDocumentMapText(buildDocumentMap('民事起诉状\n\n原告：张某\n被告：李某'), '起诉状.txt');
  const flat = buildDocumentMap(Array.from({ length: 80 }, (_, i) => `当事人应当依法行使权利并履行义务${i}。`).join('\n'));
  check('D18', '文档地图纯函数：开头的空行与页码噪声行跳过（正文起点第 3 行）；开头预览受 1200 字符预算约束；超预算文档印「结构索引（[行号] 标题…）」，关键章节（本院认为／判决如下）在采样里全部保留；小文档印「全文：」并省略索引；无标题文档按固定间隔兜底取样',
    map.contentStartLine === 3 && map.totalLines === 66 && map.noHeadings === false && map.headText.length <= 1200 && map.headText.startsWith('第1条 ')
      && map.sections.length >= 20 && map.sections.map((s) => s.line).every((n, i, all) => i === 0 || n > all[i - 1])
      && map.sections.some((s) => s.heading === '本院认为' && s.line === 63) && map.sections.some((s) => s.heading === '判决如下' && s.line === 65)
      && map.sections.every((s) => s.preview.length <= 50)
      && rendered.startsWith('文件 判决书.txt，共 66 行。') && rendered.includes('正文起点：第 3 行。') && rendered.includes('开头预览：')
      && rendered.includes('结构索引（[行号] 标题：该段开头）：') && rendered.includes('[63] 本院认为：') && rendered.includes('[65] 判决如下：')
      && small.startsWith('文件 起诉状.txt，共 4 行。') && small.includes('全文：') && !small.includes('结构索引')
      && flat.noHeadings === true && flat.totalChars > 1200 && flat.sections.length === 27 && renderDocumentMapText(flat, 'x').includes('结构索引（全文无结构化标题，按固定间隔取样'),
    j({ start: map.contentStartLine, lines: map.totalLines, head: map.headText.length, sections: map.sections.length,
      key: map.sections.filter((s) => !/^第\d+条/.test(s.heading ?? '')).map((s) => `${s.line}:${s.heading}`), flat: flat.sections.length }));

  // ---- 附件三工具往返（模型读附件走的面）----
  const TXT = ['民事判决书（合成材料）', '', '本院认为，被告应于本判决生效之日起十日内支付货款。', '', '判决如下：', '一、被告支付货款人民币十万元；'].join('\n');
  const txtId = String((await upload({ name: '判决书.txt', mimeType: 'text/plain', dataBase64: b64(Buffer.from(TXT, 'utf8')) })).json?.attachment?.id ?? '');
  const ctxD = { threadId: threadA, workspace: WS };
  const tGet = await runTool('attachment_get', { id: txtId });
  const tMiss = await runTool('attachment_get', { id: 'att_000000000000000000000000' });
  const tGrep = await runTool('attachment_read_content', { id: txtId, mode: 'grep', query: '本院认为' }, ctxD);
  const tGrepNoQuery = await runTool('attachment_read_content', { id: txtId, mode: 'grep' }, ctxD);
  const tText = await runTool('attachment_read_content', { id: txtId, mode: 'text', offset: 1, limit: 2 }, ctxD);
  const tB64 = await runTool('attachment_read_content', { id: cImgId, mode: 'base64' }, ctxD);
  const tBinary = await runTool('attachment_read_content', { id: cImgId }, ctxD);
  const tDenied = await runTool('attachment_read_content', { id: scopedId }, { threadId: 'thread_OTHER' });
  const tDiag = await runTool('attachment_diagnostics', {});
  check('D19', '附件三工具往返（经回环地址）：attachment_get → 元数据（未知 id → isError）；read_content grep 模式 → 行号＋预览（缺 query → isError）；text 模式 → 1 起始的行窗＋续读提示；base64 模式 → 原始字节；二进制文档用 text 模式 → isError 提示改用 base64；越权 → isError not_authorized（字节不出库）；diagnostics → 库面',
    tGet.out?.attachment?.id === txtId && tGet.out.attachment.byteSize === Buffer.byteLength(TXT) && tMiss.isError && /attachment not found/.test(String(tMiss.isError?.error))
      && j(tGrep.out?.matches) === j([{ line: 3, preview: '本院认为，被告应于本判决生效之日起十日内支付货款。' }]) && tGrep.out?.totalLines === 6 && tGrep.out?.truncated === false
      && tGrepNoQuery.isError?.error === 'query is required with mode="grep"'
      && tText.out?.content === '民事判决书（合成材料）\n' && tText.out?.start_line === 1 && tText.out?.end_line === 2 && tText.out?.total_lines === 6 && tText.out?.truncated === true
      && tText.out?.note === '[showing lines 1-2 of 6. Use offset=3 to continue reading.]'
      && tB64.out?.dataBase64 === b64(CIMG) && tB64.out?.mode === 'base64'
      && tBinary.isError && /is binary/.test(String(tBinary.isError?.error))
      && tDenied.isError?.code === 'not_authorized' && /not authorized/i.test(String(tDenied.isError?.error))
      && tDiag.out?.enabled === true && tDiag.out?.rootDir === join(dataDir, 'attachments') && typeof tDiag.out?.count === 'number',
    j({ get: tGet.thrown ?? tGet.out?.attachment?.byteSize, grep: tGrep.out?.matches ?? tGrep.isError ?? tGrep.thrown, text: tText.out?.note ?? tText.isError ?? tText.thrown,
      b64: tB64.out?.dataBase64?.length, binary: tBinary.isError?.error ?? tBinary.thrown, denied: tDenied.isError ?? tDenied.thrown, diag: tDiag.out?.count }));

  const offCap = (await callOff('GET', '/v1/runtime/info')).json?.capabilities?.attachments;
  const offCalls = await Promise.all([
    callOff('POST', '/v1/attachments', { name: '关闭态.png', mimeType: 'image/png', dataBase64: PNG_B64 }),
    callOff('GET', `/v1/attachments/${imgId}`), callOff('GET', `/v1/attachments/${imgId}/content?thread_id=any`),
    callOff('POST', '/v1/attachments/from-file', { name: 'outside-root.txt', sourcePath: join(dataDir, 'outside-root.txt') }),
  ]);
  const offDiag = await callOff('GET', '/v1/attachments/diagnostics');
  check('D20', '关闭态（等价 JUSCITE_ATTACHMENTS=off）：上传／从文件上传／元数据／内容读取 → 503 capability_unavailable；diagnostics 保持 200 全零形状；能力面 {status:disabled,enabled:false,available:false,reason}',
    offCalls.every((r) => r.status === 503 && r.json?.code === 'capability_unavailable')
      && offDiag.status === 200 && j(offDiag.json) === j({ enabled: false, rootDir: '', count: 0, totalBytes: 0 })
      && offCap?.status === 'disabled' && offCap?.enabled === false && offCap?.available === false && typeof offCap?.reason === 'string' && offCap?.maxImageBytes === 0,
    `calls=${offCalls.map((r) => r.status).join(',')} diag=${offDiag.status} cap=${offCap?.status}`);
} catch (err) {
  check('D-x', '§D 执行完整', false, String(err?.stack ?? err).slice(0, 300));
} finally {
  if (SAVED_ENV.vision === undefined) delete process.env.JUSCITE_IMAGE_INPUT; else process.env.JUSCITE_IMAGE_INPUT = SAVED_ENV.vision;
}

// ===========================================================================
for (const h of held.values()) h.release();
held.clear();
await sleep(80);
server.closeAllConnections?.();
await new Promise((resolve) => server.close(() => resolve()));
serverOff.closeAllConnections?.();
await new Promise((resolve) => serverOff.close(() => resolve()));
store.close?.();
process.exit(finish('probe-faces-b6-a8-c1-c4'));
