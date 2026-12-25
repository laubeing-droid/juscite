#!/usr/bin/env node
/**
 * probe-b6-stream - B6「工具结果流式」固化守卫（2026-11-16）。
 *
 * 【#165 S4R 具名判定 2026-11-30（§6.1 行6）】**合成旧协议夹具**：真链腿经 rig
 * import 旧内核委托（delegate/opencode-delegate.js）——旧委托源文件已随 #165 S2
 * 清退出树，rig import 断链=本探针现不可运行（HEAD 既存红，非本步引入）。流式
 * 增量等价回归面已由现役探针承接（probe-s2-pi-delegate 事件映射/增量直传段、
 * probe-s4-queue-legacy）。S6 换真 Pi+合成供应商刷新（方案 §6.1 行6 本轮归属），
 * 刷新前保留本夹具不删不改断言。
 *
 * 依据：feature-checklist §B6（onUpdate → tool_result 部分输出实时渲染）；
 *       ROADMAP B6 DoD「工具执行中 tool_result 部分输出在 UI 实时增长」；
 *       验收底册 .tmp-bughunt/audit/named-caliber-1.md §B1『全量目标深度』+
 *       逐工具形状表（载体 data_compliance 终态形状不回归）。
 *
 * 技术储备原型语义锚点（只读审读，逻辑改写非复制）：
 *   - onUpdate 载荷=累积快照、标 partial:true、工具侧 ≥100ms 节流
 *     （adapters/tool/builtin-bash-tool.js:43-56,101-118；考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）；
 *   - host 把 onUpdate 包装为 status:'running' 的 tool_result item 持久化
 *     （local-tool-host.js:113-126；agent-loop.js:3843-3850 逐帧落账）；
 *   - 渲染端实读：item 帧按 event.item 进入、tool 块按 tool_${item.callId}
 *     upsert 合块、status running → "running"（打包壳 AppShell-CPumORKe.js
 *     :4473-4478 / :3793-3795 / :3768-3772 / :6824-6852）。
 *
 * 守卫面：
 *   A. 真实端到端：in-process runtime（真 store/bus/http-server/delegate + 假
 *      内核 client）+ 真 mcp-server.js 子进程 + 假 compliance worker（渐进
 *      task_state）——data_compliance 执行期间逐询快照经 onUpdate→POST
 *      /v1/runtime/tool-updates→item_updated SSE 帧实时入账+推送：
 *      A1 部分帧 ≥2（kind/callId/status running/output.partial:true）；
 *      A2 帧序 seq 严格递增（事件账本单调）；
 *      A3 内容单调：progress.step 非降且 ≥2 次严格增长；
 *      A4 终帧收敛：phase final 帧先于内核 canonical tool_result 入账，
 *      流式 item 落库 completed（终态形状=审计 §B1 表行，无 partial 标记）；
 *      A5 渲染端合块键一致：流式帧与内核帧同 block id（tool_${callId}）；
 *      A6 真 SSE HTTP 面收到同序帧。
 *   B. §11 output-guard 截断作用于每一帧（工单②最终帧）：>8000 字符快照
 *      （partial 与 final）出账均为 头4000+省略标注+尾1000 形态；
 *      C. 关联 fail-closed：未知 callId→404、工具名不匹配→404、线程不匹配
 *      →404、缺字段→400、turn 终态后→409 turn_not_running（FIX-03 同出口）；
 *      D. 洪水护栏：单 call 帧数上限（rate_limited 429，§11 风暴纪律）；
 *      E. 白名单/审批门接线：data_compliance 具名放行（裸名+自家前缀）+
 *      policy on-request→asking 策略 approval-gate / auto→whitelist-fallback；
 *      MCP tools/list 在册。
 *
 * 全程零外网零模型配额。端口占用等 3 秒重试一次。
 *
 * Usage: node probes/probe-b6-stream.mjs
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
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, openSse, parseFrames, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');

const PORT = 18991;
const CALL_ID = 'part_b6_stream_1';
const CALL_ID_BIG = 'part_b6_big';
const CALL_ID_CAP = 'part_b6_cap';

// ---------------------------------------------------------------------------
// 假 compliance worker（python）：渐进 task_state（running step1 → sleep →
// step3 → sleep → completed）——executor 每秒轮询即得 ≥2 个确定性的中间快照。
// 终态形状与 probe-b3-tools-compliance 的 worker 一致（审计 §B1 表行不回归）。
// ---------------------------------------------------------------------------
const FAKE_WORKER = String.raw`
import argparse, json, pathlib, sys, time
parser = argparse.ArgumentParser()
parser.add_argument('mode')
parser.add_argument('--payload', required=True)
parser.add_argument('--output', required=True)
args = parser.parse_args()
payload = json.loads(pathlib.Path(args.payload).read_text(encoding='utf-8'))
out = pathlib.Path(args.output)
task_id = payload['task_id']
td = out
td.mkdir(parents=True, exist_ok=True)

def write(name, content):
    (td / name).write_text(content, encoding='utf-8')

def state(status, step, total, message, percent, result=None):
    return {
        'id': task_id,
        'document_name': payload.get('document_name') or '未命名任务',
        'product_type': args.mode,
        'review_type': payload.get('review_type') or 'document',
        'input_type': payload.get('input_type'),
        'input_path': payload.get('input_path'),
        'original_filename': pathlib.Path(payload.get('input_path') or '').name,
        'output_dir': payload.get('output_dir'),
        'output_format': payload.get('output_format'),
        'redaction_mode': payload.get('redaction_mode') or 'standard',
        'status': status,
        'created_at': '2026-11-16T00:00:00.000Z',
        'progress': {'step': step, 'total_steps': total, 'message': message, 'status': status if status != 'completed' else 'completed', 'percent': percent},
        **({'result': result} if result else {}),
        **({'completed_at': '2026-11-16T00:00:05.000Z'} if status == 'completed' else {}),
    }

total = 11
write('task_state.json', json.dumps(state('running', 1, total, '审查进行中（步骤 1/11）', 9), ensure_ascii=False))
time.sleep(2.4)
write('task_state.json', json.dumps(state('running', 3, total, '审查进行中（步骤 3/11）', 27), ensure_ascii=False))
time.sleep(1.2)
write('report.json', json.dumps({'task_id': task_id, 'findings': [{'id': 'F1', 'severity': 'high', 'title': '合成风险项'}]}, ensure_ascii=False))
write('report.md', '# 合规审查报告\n\n合成风险项 F1。\n')
write('remediation.json', json.dumps({'items': []}, ensure_ascii=False))
write('evidence.json', json.dumps({'items': [{'source': 'synthetic'}]}, ensure_ascii=False))
result = {
    'report': str(td / 'report.json'),
    'report_md': str(td / 'report.md'),
    'remediation': str(td / 'remediation.json'),
    'evidence': str(td / 'evidence.json'),
}
write('task_state.json', json.dumps(state('completed', total, total, '审查完成', 100, result), ensure_ascii=False))
`;

function findPython() {
  const candidates = [
    process.env.COMPLIANCEAI_PYTHON,
    'python',
    'python3',
    join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'python.exe'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const out = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
      const text = `${out.stdout ?? ''} ${out.stderr ?? ''}`;
      const match = /Python\s+(\d+)\.(\d+)/.exec(text);
      if (out.status === 0 && match && Number(match[1]) === 3 && Number(match[2]) >= 11 && Number(match[2]) <= 12) {
        return candidate;
      }
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

/** Spawned-runtime POST with its own timeout (the cap loop needs a short one). */
async function post(base, path, body, { timeoutMs = 15000 } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json = null;
  try { json = await res.json(); } catch { /* keep null */ }
  return { status: res.status, json };
}

// ---------------------------------------------------------------------------
// Runtime face: in-process server (real store/bus/http-server/delegate, fake
// kernel client) - the same posture as probe-b2-a6 phase 3: the kernel tool
// part sighting records the gui-tool-context (with the B6 callId), the REAL
// mcp-server.js child executes against it.
// ---------------------------------------------------------------------------

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', false, MCP_ENTRY);
  process.exit(finish('probe-b6-stream'));
}
const python = findPython();
if (!python) {
  console.error('FAIL: no Python 3.11/3.12 interpreter available for the synthetic compliance worker');
  check('PRE-1', 'python 3.11/3.12 available', false, 'none');
  process.exit(finish('probe-b6-stream'));
}
check('PRE-1', 'python 3.11/3.12 available', true, python);

const tmpRoot = mkdtempSync(join(tmpdir(), 'juscite-b6-stream-'));
const webRoot = join(tmpRoot, 'compliance-web');
mkdirSync(webRoot, { recursive: true });
writeFileSync(join(webRoot, 'compliance_worker.py'), FAKE_WORKER, 'utf8');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b6-data-'));
// the compliance webRoot/python MUST be resolved before createHttpServer builds
// the DataComplianceTaskService (same recipe as probe-b3-tools-compliance)
process.env.JUSCITE_COMPLIANCE_WEB_ROOT = webRoot;
process.env.JUSCITE_BUNDLED_COMPLIANCE_RUNTIME = '1';
process.env.COMPLIANCEAI_PYTHON = python;

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { TurnManager } = await imp('delegate/turn-manager.js');
const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { GuiToolContext } = await imp('server/gui-tools.js');
const { createHttpServer } = await imp('server/http-server.js');
const allow = await imp('server/tool-allowlist.js');

const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 1200 });
const guiTools = new GuiToolContext();
// 真内核 client 是多订阅者扇出（两个 turn 的 live 并存）——假 client 同构
const handlers = new Set();
const pushEvent = (ev) => {
  for (const h of [...handlers]) h(ev);
};
const fakeClient = {
  ensurePump: async () => {},
  onEvent: (h) => { handlers.add(h); return () => handlers.delete(h); },
  sessionCreate: async () => 'ses_b6',
  sessionPromptAsync: async () => {},
  sessionAbort: async () => {},
  sessionPermissionReply: async () => {},
  toolIds: async () => ['bash', 'juscite-gui_data_compliance'],
  health: async () => ({ healthy: true }),
  providers: async () => ({}),
};
const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools }, store);
const turns = new TurnManager(store, bus, delegate, 'auto');
const server = createHttpServer({
  config: { host: '127.0.0.1', port: PORT, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
  store, bus, turns, servedModel: 'glm-5.3-flash', guiTools, gate,
});

// listen with one 3s retry on a port conflict (工单口径)
let listening = false;
for (let attempt = 1; attempt <= 2 && !listening; attempt++) {
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(PORT, '127.0.0.1', resolve);
    });
    listening = true;
  } catch (err) {
    if (attempt === 2 || !/EADDRINUSE/i.test(String(err?.code ?? err))) throw err;
    await sleep(3000);
  }
}
const base = `http://127.0.0.1:${PORT}`;

const pushPart = (callId, tool) =>
  pushEvent({
    type: 'message.part.updated',
    properties: { part: { id: callId, type: 'tool', tool, state: { status: 'running', input: {} } } },
  });
const pushPartDone = (callId, tool, output) =>
  pushEvent({
    type: 'message.part.updated',
    properties: { part: { id: callId, type: 'tool', tool, state: { status: 'completed', input: {}, output } } },
  });
const ledger = (threadId) => store.eventsSince(threadId, 0);

// real mcp-server.js child (the executor under test)
const mcp = spawn(process.execPath, [MCP_ENTRY], {
  env: { ...process.env, JUSCITE_RUNTIME_URL: base, JUSCITE_RUNTIME_TOKEN: '' },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let mcpErr = '';
mcp.stderr.on('data', (d) => (mcpErr += String(d)));
const pending = new Map();
let nextId = 1;
let rpcBuf = '';
mcp.stdout.on('data', (d) => {
  rpcBuf += String(d);
  let nl;
  while ((nl = rpcBuf.indexOf('\n')) >= 0) {
    const line = rpcBuf.slice(0, nl).trim();
    rpcBuf = rpcBuf.slice(nl + 1);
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

let sse = null;
try {
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b6', version: '0' } });
  mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

  // ------------------------------------------------------------------
  // E. 白名单/审批门接线（具名放行表 + B2 gate policy 面）
  // ------------------------------------------------------------------
  const listed = await rpc('tools/list', {});
  const names = (listed.result?.tools ?? []).map((t) => t.name);
  check('E1', 'data_compliance 具名放行（裸名 + 自家 juscite-gui_ 前缀）',
    allow.isAllowedToolId('data_compliance') === true && allow.isAllowedToolId('juscite-gui_data_compliance') === true, '');
  check('E2', 'policy 接 B2 审批门：on-request→asking 策略 approval-gate；auto→whitelist-fallback；untrusted 仍过门',
    allow.toolPolicyFace('juscite-gui_data_compliance', 'on-request') === 'approval-gate'
    && allow.toolPolicyFace('juscite-gui_data_compliance', 'auto') === 'whitelist-fallback'
    && allow.toolPolicyFace('juscite-gui_data_compliance', 'untrusted') === 'approval-gate', '');
  check('E3', 'MCP tools/list 在册 data_compliance（形状表工具族）', names.includes('data_compliance'), names.filter((n) => n.includes('data')).join(','));

  // ------------------------------------------------------------------
  // A. 真实端到端：turn running → 内核 part 呼叫 → 真 mcp-server 执行
  //    data_compliance（渐进 worker）→ onUpdate 快照流
  // ------------------------------------------------------------------
  const thread = store.createThread({ id: 'thread_b6', title: 'b6', status: 'idle', mode: 'agent' });
  const started = turns.startTurn(thread.id, { prompt: 'b6 流式用例（turn 挂起等 idle）' });
  const turnId = started.turnId;
  await sleep(200); // delegate live 接线（ensureReady/pump/sessionCreate 全假即返）
  // live SSE 读者（壳同路：GET /v1/threads/:id/events）
  sse = await openSse({ base, token: '' }, thread.id, { sinceSeq: 0 });

  pushPart(CALL_ID, 'juscite-gui_data_compliance');
  await sleep(120); // delegate 记账（tool_call item + gui record w/ callId）
  const callItem = store.listItemsOfTurn(turnId).find((i) => i.kind === 'tool_call' && i.callId === CALL_ID);
  check('A0', '内核 part 呼叫已入账 tool_call item（running，callId=partId）', Boolean(callItem) && callItem?.status === 'running', `items=${store.listItemsOfTurn(turnId).map((i) => `${i.kind}:${i.status}`).join(',')}`);

  const callRes = await rpc('tools/call', {
    name: 'data_compliance',
    arguments: { action: 'review', mode: 'text', text: '合成风险文本：张三 身份证 110101199001011234 多次逾期。', document_name: 'b6-stream-用例' },
  });
  const resultText = callRes.result?.content?.[0]?.text;
  let resultJson = null;
  try { resultJson = JSON.parse(resultText); } catch { /* keep null */ }

  // 内核 canonical 完成帧（工具结果经内核回流）——流式终帧之后（turn 保持
  // running：B/C 段还需要活 turn，收敛推到 D 段之后）
  pushPartDone(CALL_ID, 'juscite-gui_data_compliance', { review: 'synthetic-final' });
  await sleep(150);

  // 流式帧只认 tool_result item 帧（delegate 对 tool_call item 状态迁移另发
  // 合法 item_updated 帧——P0 契约通道，不计入快照流）
  const streamFrames = ledger(thread.id).filter((e) => e.kind === 'item_updated' && e.item?.callId === CALL_ID && e.item?.kind === 'tool_result');
  const partialFrames = streamFrames.filter((e) => e.item?.status === 'running');
  const finalFrames = streamFrames.filter((e) => e.item?.status === 'completed');

  check('A1', '部分帧 ≥2：kind tool_result / callId 关联 / status running / output.partial:true（技术储备原型快照语义）',
    partialFrames.length >= 2
    && partialFrames.every((e) => e.item?.kind === 'tool_result')
    && partialFrames.every((e) => e.item?.output?.partial === true)
    && partialFrames.every((e) => typeof e.item?.callId === 'string' && e.item.callId === CALL_ID),
    `partials=${partialFrames.length} steps=[${partialFrames.map((e) => e.item?.output?.progress?.step).join(',')}]`);

  const allSeqs = ledger(thread.id).map((e) => e.seq);
  const seqsStrict = allSeqs.every((s, i) => i === 0 || s > allSeqs[i - 1]);
  const streamSeqs = streamFrames.map((e) => e.seq);
  check('A2', '增量帧序列单调：全线程 seq 严格递增（账本/线材一致），流式帧亦然',
    seqsStrict && streamSeqs.every((s, i) => i === 0 || s > streamSeqs[i - 1]), `events=${allSeqs.length}`);

  const steps = partialFrames.map((e) => Number(e.item?.output?.progress?.step ?? -1));
  const stepsNonDecreasing = steps.every((s, i) => i === 0 || s >= steps[i - 1]);
  const strictIncreases = steps.filter((s, i) => i > 0 && s > steps[i - 1]).length;
  check('A3', '快照内容单调增长：progress.step 非降且 ≥2 次严格增长（0→1→3 渐进 worker）',
    stepsNonDecreasing && strictIncreases >= 2, `steps=${steps.join('->')}`);

  const canonical = ledger(thread.id).filter((e) => e.kind === 'item_created' && e.item?.kind === 'tool_result' && e.item?.callId === CALL_ID && e.item?.id !== `item_stream_${CALL_ID}`);
  const finalStream = finalFrames.at(-1);
  const streamItemRow = store.getItem(`item_stream_${CALL_ID}`);
  check('A4', '终帧收敛在内核 canonical 帧之前：phase final→item completed 落库；终态形状=审计表行（status/downloadable_file_keys，无 partial 标记）',
    Boolean(finalStream) && Boolean(canonical.at(-1))
    && finalStream.seq < canonical.at(-1).seq
    && streamItemRow?.status === 'completed'
    && resultJson?.status === 'completed'
    && Array.isArray(resultJson?.downloadable_file_keys)
    && resultJson?.partial === undefined
    && finalStream.item.output.status === 'completed',
    `finalSeq=${finalStream?.seq} canonicalSeq=${canonical.at(-1)?.seq} resultKeys=${Object.keys(resultJson ?? {}).join(',')}`);

  const blockIdOf = (item) => (typeof item?.callId === 'string' && item.callId.trim() ? `tool_${item.callId}` : item?.id);
  const blockIds = new Set([
    ...streamFrames.map((e) => blockIdOf(e.item)),
    ...canonical.map((e) => blockIdOf(e.item)),
    blockIdOf(callItem ? store.getItem(callItem.id) : undefined),
  ]);
  check('A5', '渲染端实读合块键一致：流式帧/内核帧/tool_call 同 block id（壳 toolBlockId=tool_${callId} upsert）',
    blockIds.size === 1 && blockIds.has(`tool_${CALL_ID}`), `blocks=${[...blockIds].join(',')}`);

  // A6: 真 SSE HTTP 面（壳同路）收到同序流式帧（turn 收敛断言在 A7 段——
  // idle 在 B/C/D 之后才推）
  await sleep(400);
  const sseFrames = parseFrames(sse);
  const sseStream = sseFrames.filter((f) => f.kind === 'item_updated' && f.data?.item?.callId === CALL_ID);
  const sseSeqsMatch = streamSeqs.length > 0
    && streamSeqs.every((s) => sseStream.some((f) => f.seq === s))
    && sseStream.every((f, i) => i === 0 || f.seq > sseStream[i - 1].seq);
  check('A6', '真 SSE 面实时收到同序流式帧（含全部 partial seq，单调）',
    sseSeqsMatch, `sseStream=${sseStream.length} expectSeqs=${streamSeqs.join(',')}`);

  // ------------------------------------------------------------------
  // B. §11 截断作用于每一帧（工单②最终帧）：开第二个 call 关联，
  //    直接 POST >8000 字符快照（partial 与 final）
  // ------------------------------------------------------------------
  pushPart(CALL_ID_BIG, 'juscite-gui_data_compliance');
  await sleep(120);
  const big = 'x'.repeat(4000) + 'MIDDLE'.repeat(2000) + 'y'.repeat(1000); // 16006 chars
  const bigPartial = await post(base, '/v1/runtime/tool-updates', {
    threadId: thread.id, turnId, callId: CALL_ID_BIG, tool: 'data_compliance',
    output: { chunk: big, partial: true }, isError: false, phase: 'partial',
  });
  const bigFinal = await post(base, '/v1/runtime/tool-updates', {
    threadId: thread.id, turnId, callId: CALL_ID_BIG, tool: 'data_compliance',
    output: big, isError: false, phase: 'final',
  });
  await sleep(120);
  const bigFrames = ledger(thread.id).filter((e) => e.kind === 'item_updated' && e.item?.callId === CALL_ID_BIG);
  const boundLen = (frame) => (typeof frame.item?.output === 'string' ? frame.item.output.length : JSON.stringify(frame.item?.output ?? '').length);
  const truncNote = (frame) => typeof frame.item?.output === 'string' && frame.item.output.includes('已截断中间');
  const finalOut = bigFrames.find((e) => e.item?.status === 'completed')?.item?.output;
  check('B1', '§11 截断作用于最终帧：>8000 字符输出出账为字符串，含省略标注，长度收口在 <6000（头4000+尾1000+标注）',
    bigFinal.status === 200 && typeof finalOut === 'string'
    && finalOut.includes('已截断中间')
    && finalOut.startsWith('x'.repeat(100)) && finalOut.endsWith('y'.repeat(100))
    && finalOut.length < 6000,
    `finalLen=${typeof finalOut === 'string' ? finalOut.length : 'n/a'}`);
  check('B2', '部分帧同样收口（每帧过 §11 guard，帧序 completed 收敛）',
    bigPartial.status === 200 && bigFrames.length >= 2 && bigFrames.every((e) => boundLen(e) < 6000) && truncNote(bigFrames.find((e) => e.item?.status === 'running') ?? bigFrames[0]),
    `frames=${bigFrames.length} lens=[${bigFrames.map(boundLen).join(',')}]`);

  // ------------------------------------------------------------------
  // C. 关联 fail-closed（turn 仍 running 时）
  // ------------------------------------------------------------------
  const unknownCall = await post(base, '/v1/runtime/tool-updates', { threadId: thread.id, turnId, callId: 'part_missing', tool: 'data_compliance', output: { a: 1 } });
  const wrongTool = await post(base, '/v1/runtime/tool-updates', { threadId: thread.id, turnId, callId: CALL_ID_BIG, tool: 'todo_write', output: { a: 1 } });
  const wrongThread = await post(base, '/v1/runtime/tool-updates', { threadId: 'thread_other', turnId, callId: CALL_ID_BIG, tool: 'data_compliance', output: { a: 1 } });
  const missing = await post(base, '/v1/runtime/tool-updates', { threadId: thread.id, turnId, callId: '', tool: '', output: { a: 1 } });
  const noOutput = await post(base, '/v1/runtime/tool-updates', { threadId: thread.id, turnId, callId: CALL_ID_BIG, tool: 'data_compliance' });
  check('C1', '关联 fail-closed：未知 callId→404 / 工具名不匹配→404 / 线程不匹配→404',
    unknownCall.status === 404 && wrongTool.status === 404 && wrongThread.status === 404,
    `${unknownCall.status}/${wrongTool.status}/${wrongThread.status}`);
  check('C2', '缺字段 fail-closed：缺 callId/tool→400；缺 output→400',
    missing.status === 400 && noOutput.status === 400, `${missing.status}/${noOutput.status}`);

  // ------------------------------------------------------------------
  // D. 洪水护栏：单 call 帧数上限（新线程独立 turn，不污染 A 断言面）
  // ------------------------------------------------------------------
  const thread2 = store.createThread({ id: 'thread_b6_cap', title: 'b6-cap', status: 'idle', mode: 'agent' });
  const started2 = turns.startTurn(thread2.id, { prompt: 'b6 洪水护栏用例' });
  await sleep(200); // delegate live 接线
  pushPart(CALL_ID_CAP, 'juscite-gui_data_compliance');
  await sleep(120);
  let capStatus = 200;
  let sent = 0;
  for (; sent < 2400; sent++) {
    const res = await post(base, '/v1/runtime/tool-updates', {
      threadId: thread2.id, turnId: started2.turnId, callId: CALL_ID_CAP, tool: 'data_compliance',
      output: { n: sent }, isError: false, phase: 'partial',
    }, { timeoutMs: 8000 });
    if (res.status !== 200) {
      capStatus = res.status;
      break;
    }
  }
  const capFrames = ledger(thread2.id).filter((e) => e.kind === 'item_updated' && e.item?.callId === CALL_ID_CAP).length;
  check('D1', '洪水护栏：2000 帧后被拒 rate_limited 429，账本帧数恰为上限',
    capStatus === 429 && capFrames === 2000 && sent === 2000, `status=${capStatus} frames=${capFrames} posts=${sent}`);

  // 两 turn 收敛（真实流程里 session.idle 到达）；终态后帧必须拒（FIX-03 同出口语义）
  pushEvent({ type: 'session.idle', properties: { sessionID: 'ses_b6' } });
  pushEvent({ type: 'session.idle', properties: { sessionID: 'ses_b6' } });
  await sleep(250);
  const lateFrame = await post(base, '/v1/runtime/tool-updates', {
    threadId: thread2.id, turnId: started2.turnId, callId: CALL_ID_CAP, tool: 'data_compliance',
    output: { late: true }, isError: false, phase: 'partial',
  });
  check('C3', 'turn 终态后流式帧拒绝（409 turn_not_running，迟到帧零入账）',
    lateFrame.status === 409 && ledger(thread2.id).filter((e) => e.item?.late === true).length === 0, `status=${lateFrame.status}`);

  const turn1 = store.getTurn(turnId);
  const turn2 = store.getTurn(started2.turnId);
  const runningLeftovers = [...store.listItemsOfTurn(turnId), ...store.listItemsOfTurn(started2.turnId)]
    .filter((i) => i.status === 'running' || i.status === 'pending');
  check('A7', 'turn 收敛后无 running 残留（流式 item 已终态/被 convergeOpenItems 收口）+ SSE 面见到 turn_completed',
    turn1?.status === 'completed' && turn2?.status === 'completed' && runningLeftovers.length === 0
    && parseFrames(sse).some((f) => f.kind === 'turn_completed'),
    `turns=${turn1?.status}/${turn2?.status} leftovers=${runningLeftovers.map((i) => `${i.kind}:${i.callId ?? i.id}:${i.turnId}`).join(',')}`);
} catch (err) {
  check('X0', '端到端流程无异常', false, String(err?.stack ?? err));
} finally {
  try { sse?.abort(); } catch { /* already closed */ }
  try { mcp.kill('SIGKILL'); } catch { /* already gone */ }
  try { server.close(); } catch { /* disposable */ }
  try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* disposable */ }
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

process.exit(finish('probe-b6-stream'));
