#!/usr/bin/env node
/**
 * probe-iss05-route - ISSUES-05 接线批固化守卫（2026-11-19）。
 *
 * 依据：docs/internal/ROADMAP.md「ISSUES-05 接线批施工方案」（2026-11-19 业主令
 * 「要做」）：ChatGPT 账号登录成功（K3 登录态在位）但对话路由走智谱
 * provider 报「模型不存在」（400 1211）——auth-mode='chatgpt' 时回合路由
 * 接管到 codex app-server 执行器，不走智谱 provider。
 *
 * 取证锚点（2026-11-19 二进制取证，本探针断言其落地）：
 *   - 内核 opencode 1.19.5 本体无 ChatGPT 后端路由（oauth 需 npm 外挂插件
 *     opencode-openai-codex-auth）→ 通道 = codex app-server 执行器（技术储备原型
 *     runtime-factory createModelClient 同构）；
 *   - 基准参照 = 技术储备原型 dist/adapters/model/（参照目录 juscite-kun-成员交接前作品已归档 _archive-legacy/，考古 docs/archaeology/02-kun-packaging-line.md）
 *     codex-account-model-client.js（selectCodexModel 陈旧 slug 不上车 /
 *     looksLikeCodexModel / named failure codes）。
 *
 * 守卫面：
 *   A. 就绪面（spawned runtime，JUSCITE_AUTH_MODE=chatgpt，无 codex 二进制）：
 *      A1 stderr delegate=codex + /v1/runtime/info chatgptRouting
 *      available:true + executor=codex-app-server（A1 诚实面翻转）；
 *      A2 api_key 模式 chatgptRouting 字段缺席（面只属 chatgpt 模式）；
 *      A3 chatgpt 模式 thread 行面 = auto（账号默认路由）。
 *   B. 回合路由全链（in-process face + 假 codex app-server 二进制，零配额）：
 *      B1 假二进制讲同协议（initialize/account/read/model/list/thread/start/
 *      turn/start + 通知流 + item/tool/call server->client）；B2 未登录
 *      （account type!=chatgpt）→ 回合具名失败 codex_auth_required；
 *      B3 登录态全链：thread/start 捕获 model=gpt-5.2（智谱 slug 不上车，
 *      selectCodexModel 钳制）→ agentMessage 增量 → usage（FIX-11 嵌套）→
 *      turn completed + item 完整文本；B4 失败通知 → 具名失败面；
 *      B5 动态工具：item/tool/call → juscite-gui 执行器真执行
 *      （attachment_diagnostics 读附件面真值；codex_auth_status 已随 A04 登录面砍除 #100）→ 回执 contentItems 上车 →
 *      assistant 回文带工具输出 marker；B6 steer 队列：执行中 steer →
 *      同 codex thread 第二个 exchange 承载 steer 文本。
 *   R. 真账号实测（业主 ChatGPT 登录态；少量订阅额度属正常消耗）：
 *      ~/.codex/auth.json 在位检查（只查存在，不读内容——KEY 纪律）恒跑
 *      （零配额）；真回合组（登录态读取/活体目录/真回合一次）由
 *      JUSCITE_ISS05_REAL_TURN=1 显式开启——守卫复跑默认零配额，真回合
 *      证据在批内实测在案（2026-11-19 ALL PASS，含 R4）。开启后登录态
 *      失效 → 本探针 FAIL（诚实红），施工侧报 blocked 待业主重登。
 *
 * Usage: node probes/probe-iss05-route.mjs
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
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-iss05-'));
process.on('exit', () => {
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', false, MCP_ENTRY);
  process.exit(finish('probe-iss05-route'));
}
check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', true, MCP_ENTRY);

// ---------------------------------------------------------------------------
// 假 codex app-server 二进制：`codex app-server --listen stdio://` JSONL
// JSON-RPC 协议状态机（probe-b7-k3-auth FAKE_CODEX_SRC 同款手法，扩展回合
// 执行面）。CODEX_FAKE_SCRIPT = 每回合场景逗号表（ok|fail|tool|steer）；
// thread/start 与 turn/start 参数、item/tool/call 回执 dump 到
// CODEX_FAKE_DUMP 目录供探针逐字段断言。
// ---------------------------------------------------------------------------
const FAKE_CODEX_SRC = `
const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const script = (process.env.CODEX_FAKE_SCRIPT || 'ok').split(',');
const dumpDir = process.env.CODEX_FAKE_DUMP || '';
const email = process.env.CODEX_FAKE_EMAIL || 'owner@example.com';
const accountType = process.env.CODEX_FAKE_ACCOUNT_TYPE || 'chatgpt';
const dump = (name, value) => {
  if (!dumpDir) return;
  try { fs.writeFileSync(path.join(dumpDir, name), JSON.stringify(value), 'utf8'); } catch {}
};
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const MODELS = { data: [
  { id: 'gpt-5.2', model: 'gpt-5.2', displayName: 'GPT-5.2', description: '', isDefault: true },
  { id: 'gpt-5.2-codex', model: 'gpt-5.2-codex', displayName: 'GPT-5.2 Codex', description: '', isDefault: false },
] };
let threadSeq = 0;
let turnSeq = 0;
let reqSeq = 0;
const pendingTool = new Map(); // req id -> resolve
const rl = readline.createInterface({ input: process.stdin });
const notify = (msg) => send(msg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runTurn(threadId, scenario, turnId) {
  if (scenario === 'tool') {
    const id = 'req_tool_' + (++reqSeq);
    const reply = new Promise((resolve) => pendingTool.set(id, resolve));
    notify(Object.assign({}, { id, method: 'item/tool/call', params: { threadId, turnId, callId: 'call_fake_1', tool: 'attachment_diagnostics', arguments: {} } }));
    const response = await Promise.race([reply, sleep(30000).then(() => null)]);
    if (!response) { dump('toolResponse-timeout.json', { id }); }
    else dump('toolResponse.json', response);
    const text = response && response.result && Array.isArray(response.result.contentItems)
      ? response.result.contentItems.map((c) => c.text || '').join(' ')
      : (response && response.result && response.result.success === false ? 'TOOL-FAILED' : 'NO-REPLY');
    notify({ method: 'item/agentMessage/delta', params: { threadId, turnId, delta: '工具回执: ' + String(text).slice(0, 200) } });
  }
  if (scenario === 'ok' || scenario === 'steer' || scenario === 'tool') {
    notify({ method: 'item/agentMessage/delta', params: { threadId, turnId, delta: '你好，' } });
    notify({ method: 'item/agentMessage/delta', params: { threadId, turnId, delta: '来自 codex 通道' } });
    notify({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage: { last: { inputTokens: 12, outputTokens: 9, cachedInputTokens: 3, totalTokens: 21 } } } });
    notify({ method: 'turn/completed', params: { threadId, turnId, turn: { id: turnId, status: 'completed' } } });
  } else if (scenario === 'fail') {
    notify({ method: 'error', params: { threadId, turnId, error: { message: 'fake upstream boom', codexErrorInfo: 'serverOverloaded' } } });
    notify({ method: 'turn/completed', params: { threadId, turnId, turn: { id: turnId, status: 'failed', error: { message: 'fake upstream boom', codexErrorInfo: 'serverOverloaded' } } } });
  }
}
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const id = msg.id;
  const method = typeof msg.method === 'string' ? msg.method : '';
  const reply = (result) => send({ id, result });
  const fail = (message, code) => send({ id, error: { code: code === undefined ? -32000 : code, message } });
  if (id !== undefined && pendingTool.has(String(id))) {
    const resolve = pendingTool.get(String(id));
    pendingTool.delete(String(id));
    resolve(msg);
    return;
  }
  if (method === 'initialize') { reply({}); return; }
  if (method === 'initialized') return;
  switch (method) {
    case 'account/read':
      if (accountType === 'chatgpt') reply({ account: { type: 'chatgpt', email, planType: 'pro' } });
      else reply({ account: { type: accountType, email } });
      return;
    case 'model/list': reply(MODELS); return;
    case 'account/rateLimits/read': reply({ rateLimitsByLimitId: {} }); return;
    case 'thread/start': {
      dump('threadStart.json', msg.params);
      const threadId = 'thr_fake_' + (++threadSeq);
      reply({ thread: { id: threadId } });
      return;
    }
    case 'turn/start': {
      const n = ++turnSeq;
      dump('turnStart-' + n + '.json', msg.params);
      const threadId = String((msg.params || {}).threadId || '');
      const turnId = 'turn_fake_' + n;
      reply({ turn: { id: turnId } });
      const scenario = script[n - 1] || 'ok';
      setTimeout(() => { runTurn(threadId, scenario, turnId).catch(() => {}); }, 60);
      return;
    }
    case 'turn/interrupt': reply({}); return;
    default: fail('method not found: ' + method, -32601);
  }
});
setInterval(() => {}, 30000);
`;

/** In-process face（probe-b7-k3-auth makeAuthFace 同型）：真 HTTP 面 +
 * 真 CodexDelegate（injectRpc 假二进制传输）+ 真 MCP 执行器回环。 */
async function makeFace(port, { label, scenario, accountType = 'chatgpt' } = {}) {
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { CodexDelegate } = await imp('delegate/codex-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { CodexAppServerRpc } = await imp('auth/codex-rpc.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(TMP, `face-${label}-`));
  const dumpDir = join(dataDir, 'codex-dump');
  mkdirSync(dumpDir, { recursive: true });
  const scriptPath = join(dataDir, 'fake-codex.cjs');
  writeFileSync(scriptPath, FAKE_CODEX_SRC, 'utf8');

  const rpc = new CodexAppServerRpc({
    binaryPath: scriptPath,
    requestTimeoutMs: 8000,
    env: { CODEX_FAKE_SCRIPT: scenario ?? 'ok', CODEX_FAKE_DUMP: dumpDir, CODEX_FAKE_ACCOUNT_TYPE: accountType },
  });

  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10_000 });
  const guiTools = new GuiToolContext();

  const delegate = new CodexDelegate({
    dataDir,
    guiMcp: { serverScript: MCP_ENTRY, runtimeUrl: `http://127.0.0.1:${port}`, runtimeToken: '', approvalTimeoutMs: 10_000 },
    guiTools,
  });
  delegate.injectRpc(rpc);
  const turns = new TurnManager(store, bus, delegate, 'auto');

  const server = createHttpServer({
    config: { host: '127.0.0.1', port, dataDir, authMode: 'chatgpt', insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    modelCatalog: { primary: 'auto', pro: 'auto', flash: 'auto', entries: ['auto'] },
    guiTools,
    gate,
    codexModels: () => delegate.models(),
    codexTurnRouting: true,
  });
  const listen = () =>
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
    await listen();
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') throw err;
    process.stderr.write(`[probe-iss05-route] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await listen();
  }

  let threadSeq = 0;
  return {
    base: `http://127.0.0.1:${port}`,
    dataDir,
    dumpDir,
    store,
    bus,
    turns,
    delegate,
    guiTools,
    async startTurn(title = 'iss05') {
      const threadId = `thread_iss05_${label}_${++threadSeq}`;
      store.createThread({ id: threadId, title, status: 'idle', mode: 'agent', workspace: join(TMP, 'ws') });
      const started = turns.startTurn(threadId, { prompt: `账号模式回合：${title}`, model: 'glm-5.3-flash' });
      return { threadId, turnId: started.turnId };
    },
    async waitSettled(ms = 20000) {
      const t0 = Date.now();
      for (;;) {
        const running = store.listRunningTurns();
        if (running.length === 0) return true;
        if (Date.now() - t0 > ms) return false;
        await sleep(120);
      }
    },
    events(threadId) {
      return store.eventsSince(threadId, 0).map((e) => ({ seq: e.seq, kind: e.kind, message: e.message, item: e.item ? { kind: e.item.kind, status: e.item.status, text: e.item.text ?? '', toolName: e.item.toolName, output: e.item.output ?? '' } : undefined }));
    },
    dump(name) {
      try { return JSON.parse(readFileSync(join(dumpDir, name), 'utf8')); } catch { return null; }
    },
    async close() {
      await delegate.close();
      await new Promise((resolve) => server.close(resolve));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
    },
  };
}

// ===========================================================================
// A. 就绪面（spawned runtime，JUSCITE_AUTH_MODE=chatgpt）
// ===========================================================================
{
  const { rt, ready } = await (async () => {
    const rt = spawnRt({ port: 19091, extraEnv: { JUSCITE_AUTH_MODE: 'chatgpt', JUSCITE_DELEGATE: 'codex-mode' } });
    let ready = await waitReady(rt, 12000);
    if (!ready && rt.dead) {
      cleanupRt(rt);
      process.stderr.write('[probe-iss05-route] port 19091 busy, retry in 3s\n');
      await sleep(3000);
      const rt2 = spawnRt({ port: 19091, extraEnv: { JUSCITE_AUTH_MODE: 'chatgpt', JUSCITE_DELEGATE: 'codex-mode' } });
      ready = await waitReady(rt2, 12000);
      return { rt: rt2, ready };
    }
    return { rt, ready };
  })();
  try {
    check('A0', 'runtime 就绪（auth-mode=chatgpt + JUSCITE_DELEGATE 非 stub → 装配不受 provider 凭据缺席影响）',
      Boolean(ready), `stderr=${rt.stderr.slice(-160).replace(/\n/g, ' | ')}`);
    check('A1', 'stderr delegate=codex 就绪行（ISSUES-05 装配分支）',
      rt.stderr.includes('delegate=codex') && rt.stderr.includes('auth-mode=chatgpt'),
      rt.stderr.split('\n').filter((l) => l.includes('delegate=')).join(' | ').slice(0, 200));

    const info = await req(rt, '/v1/runtime/info');
    check('A1b', 'info chatgptRouting 翻转：available:true + executor=codex-app-server（A1 诚实面 → 已接线事实）',
      info.json.chatgptRouting?.available === true && info.json.chatgptRouting?.executor === 'codex-app-server',
      JSON.stringify(info.json.chatgptRouting).slice(0, 220));

    const models = await req(rt, '/v1/runtime/models');
    // 本机裸 codex 在 PATH 可解析 → 活体分支（model/list 真值，业主登录只读
    // 消费）；二进制缺失机器落 unavailable 分支。两面都不伪造目录。
    const liveFace = models.json.delegate === 'codex' && models.json.source === 'codex-model-list'
      && models.json.providers?.[0]?.id === 'codex-chatgpt'
      && (models.json.providers[0].models ?? []).every((m) => /^(gpt-|codex-|o\d)/i.test(m));
    const unavailFace = models.json.delegate === 'codex' && models.json.source === 'unavailable' && models.json.providers?.length === 0;
    check('A2', 'chatgpt 模式 /v1/runtime/models：delegate=codex + 活体 model/list 目录（条目皆 codex slug）或诚实 unavailable 面（不伪造目录）',
      liveFace || unavailFace,
      JSON.stringify({ delegate: models.json.delegate, source: models.json.source, models: models.json.providers?.[0]?.models, lastError: String(models.json.lastError ?? '').slice(0, 120) }).slice(0, 260));

    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'iss05 行面' } });
    const list = await req(rt, '/v1/threads');
    const row = list.json.threads?.find((t) => t.id === th.json.id);
    const detail = await req(rt, `/v1/threads/${th.json.id}`);
    check('A3', 'chatgpt 模式 thread 行面 = auto（账号默认路由；创建/列表/详情三面一致，FIX-15 口径）',
      th.json.model === 'auto' && row?.model === 'auto' && detail.json.model === 'auto',
      `create=${th.json.model} list=${row?.model} detail=${detail.json.model}`);
  } finally {
    cleanupRt(rt);
  }

  // A2b: api_key 模式 chatgptRouting 字段缺席（面只属 chatgpt 模式）
  const { rt: rt2, ready: ready2 } = await (async () => {
    const rt = spawnRt({ port: 19092, extraEnv: { JUSCITE_DELEGATE: 'stub' } });
    let ready = await waitReady(rt, 12000);
    if (!ready && rt.dead) {
      cleanupRt(rt);
      await sleep(3000);
      const rt2 = spawnRt({ port: 19092, extraEnv: { JUSCITE_DELEGATE: 'stub' } });
      ready = await waitReady(rt2, 12000);
      return { rt: rt2, ready };
    }
    return { rt, ready };
  })();
  try {
    if (!ready2) throw new Error('runtime(api_key) not ready');
    const info = await req(rt2, '/v1/runtime/info');
    check('A2b', 'api_key 模式 info 无 chatgptRouting 字段（面只属 chatgpt 模式，契约不漂移）',
      info.json.chatgptRouting === undefined, `present=${info.json.chatgptRouting !== undefined}`);
  } finally {
    cleanupRt(rt2);
  }
}

// ===========================================================================
// B. 回合路由全链（in-process face + 假 codex app-server 二进制）
// ===========================================================================
{
  // B1: account type != chatgpt → 回合具名失败（codex_auth_required 面）
  const faceApi = await makeFace(19101, { label: 'apikey', scenario: 'ok', accountType: 'api_key' });
  try {
    const { threadId } = await faceApi.startTurn('未登录面');
    const settled = await faceApi.waitSettled(15000);
    const turn = faceApi.store.listTurnsOfThread(threadId).at(-1);
    check('B1', 'codex 账号非 chatgpt（API-key 登录）→ 回合具名失败：非静默、非智谱通道（error 带 ChatGPT sign in 指引）',
      settled && turn?.status === 'failed' && /not signed in with ChatGPT/i.test(String(turn.error ?? '')),
      `status=${turn?.status} error=${String(turn?.error ?? '').slice(0, 160)}`);
  } finally {
    await faceApi.close();
  }

  // B2/B3: 登录态全链（智谱 slug 不上车 + 事件面完整）
  const face = await makeFace(19102, { label: 'main', scenario: 'ok' });
  try {
    const { threadId } = await face.startTurn('路由全链');
    const settled = await face.waitSettled(20000);
    const turnStart = face.dump('turnStart-1.json');
    const threadStart = face.dump('threadStart.json');
    const evs = face.events(threadId);
    const kinds = new Set(evs.map((e) => e.kind));
    const textItem = evs.find((e) => e.kind === 'item_completed' && e.item?.kind === 'assistant_text');
    const rawUsage = face.store.eventsSince(threadId, 0).find((e) => e.kind === 'usage');

    check('B2', 'thread/start model=gpt-5.2（智谱 slug glm-5.3-flash 被 selectCodexModel 钳到账号默认——陈旧 provider slug 永不上车，基准参照口径）',
      settled && threadStart?.model === 'gpt-5.2' && threadStart?.serviceName === 'juscite' && threadStart?.approvalPolicy === 'never' && threadStart?.sandbox === 'read-only',
      `model=${threadStart?.model} service=${threadStart?.serviceName} sandbox=${threadStart?.sandbox}`);

    check('B3', 'turn/start 承载回合文本（输入=用户 prompt）+ 通知流落运行时事件面：assistant_text_delta 增量/item_completed 完整文本/usage 发射/turn completed',
      settled && Array.isArray(turnStart?.input) && String(turnStart.input[0]?.text ?? '').includes('路由全链')
      && kinds.has('assistant_text_delta') && kinds.has('item_created') && kinds.has('item_completed')
      && rawUsage !== undefined
      && textItem?.item?.text === '你好，来自 codex 通道'
      && (face.store.listTurnsOfThread(threadId).at(-1)?.status === 'completed'),
      `kinds=${[...kinds].join(',')} text=${JSON.stringify(textItem?.item?.text ?? null).slice(0, 80)}`);

    // usage 事件字段断言（FIX-11：渲染端读 event.usage 子对象；载荷平铺在
    // ContractEvent 顶层字段）
    check('B3b', 'usage 事件 FIX-11 嵌套形状：usage.promptTokens/completionTokens/cachedTokens/cacheHitRate + tokens 平铺镜像（12/9/3 入参）',
      rawUsage !== undefined && rawUsage.usage?.promptTokens === 12 && rawUsage.usage?.completionTokens === 9
      && rawUsage.usage?.cachedTokens === 3 && rawUsage.usage?.cacheHitRate !== null
      && rawUsage.tokens?.input === 12,
      JSON.stringify({ usage: rawUsage?.usage ?? null, tokens: rawUsage?.tokens ?? null, model: rawUsage?.model }).slice(0, 240));
  } finally {
    await face.close();
  }

  // B4: 失败通知 → 具名失败面（turn failed + 回文携带具名原因）
  const faceF = await makeFace(19103, { label: 'fail', scenario: 'fail' });
  try {
    const { threadId } = await faceF.startTurn('失败面');
    const settled = await faceF.waitSettled(15000);
    const turn = faceF.store.listTurnsOfThread(threadId).at(-1);
    const evs = faceF.events(threadId);
    const textItem = evs.find((e) => e.kind === 'item_completed' && e.item?.kind === 'assistant_text');
    check('B4', 'error 通知 + turn/completed failed → 回合失败具名（fake upstream boom；named 码分流不炸面）+ 回文携带原因（渲染气泡可见）',
      settled && turn?.status === 'failed' && String(turn.error ?? '').includes('fake upstream boom')
      && textItem?.item?.text?.includes('fake upstream boom'),
      `status=${turn?.status} error=${String(turn?.error ?? '').slice(0, 120)} text=${JSON.stringify(textItem?.item?.text ?? null).slice(0, 80)}`);
  } finally {
    await faceF.close();
  }

  // B5: 动态工具委派全链（item/tool/call → juscite-gui 执行器真执行 → 回执上车）
  const faceT = await makeFace(19104, { label: 'tool', scenario: 'tool' });
  try {
    const { threadId } = await faceT.startTurn('工具委派');
    const settled = await faceT.waitSettled(25000);
    const evs = faceT.events(threadId);
    const toolResponse = faceT.dump('toolResponse.json');
    // tool_result 终态走 tool_call_finished（opencode 语义：工具结果不发
    // item_completed，finished 帧的 item 即终态——FIX-22 口径）
    const finishedFrame = evs.find((e) => e.kind === 'tool_call_finished' && e.item?.kind === 'tool_result');
    const textItem = evs.find((e) => e.kind === 'item_completed' && e.item?.kind === 'assistant_text');
    check('B5', 'item/tool/call 全链：attachment_diagnostics 经 juscite-gui 执行器真执行（读附件面真值 enabled/rootDir；codex_auth_status 已随 A04 砍除 #100，车辆换具名只读工具）→ contentItems 回执上车 → assistant 回文带工具输出 marker + tool_call 三事件齐',
      settled && toolResponse?.result?.success === true
      && String(toolResponse?.result?.contentItems?.[0]?.text ?? '').includes('enabled')
      && finishedFrame?.item?.output?.includes('enabled')
      && evs.some((e) => e.kind === 'tool_call_started') && evs.some((e) => e.kind === 'tool_call_ready') && evs.some((e) => e.kind === 'tool_call_finished')
      && textItem?.item?.text?.includes('工具回执'),
      `success=${toolResponse?.result?.success} out=${JSON.stringify(finishedFrame?.item?.output ?? null).slice(0, 120)} text=${JSON.stringify(textItem?.item?.text ?? null).slice(0, 140)} kinds=${[...new Set(evs.map((e) => e.kind))].join(',')}`);
  } finally {
    await faceT.close();
  }

  // B6: steer 队列（执行中 steer → 同 codex thread 第二 exchange 承载 steer 文本）
  const faceS = await makeFace(19105, { label: 'steer', scenario: 'ok,steer' });
  try {
    const { threadId, turnId } = await faceS.startTurn('steer 面源');
    // 回合仍在跑（执行器暖机 + 假二进制通知流未完）→ 立刻 steer
    await sleep(30);
    faceS.turns.steerTurn(threadId, turnId, { text: '补充：请再说明 steer 通道' });
    const settled = await faceS.waitSettled(20000);
    const turnStart2 = faceS.dump('turnStart-2.json');
    check('B6', '执行中 steer → 队列化 → 同 codex thread 第二 exchange（turn/start #2）承载 steer 文本（runtime-queued 纪律）',
      settled && turnStart2?.threadId?.startsWith('thr_fake_') && String(turnStart2?.input?.[0]?.text ?? '').includes('补充：请再说明 steer 通道'),
      `turn2=${JSON.stringify(turnStart2).slice(0, 200)}`);
  } catch (err) {
    check('B6', 'steer 队列执行完整', false, String(err).slice(0, 200));
  } finally {
    await faceS.close();
  }
}

// ===========================================================================
// R. 真账号实测（业主 ChatGPT 登录态；少量订阅额度属正常消耗）
// ===========================================================================
{
  const authPath = join(process.env.USERPROFILE ?? '', '.codex', 'auth.json');
  const authPresent = existsSync(authPath);
  const binRoot = join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin');
  let codexBin = '';
  try {
    const candidates = readdirSync(binRoot)
      .map((d) => join(binRoot, d, 'codex.exe'))
      .filter((p) => existsSync(p))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    codexBin = candidates[0] ?? '';
  } catch {
    codexBin = '';
  }
  check('R0', '真账号前提：~/.codex/auth.json 在位（只查存在，不读内容——KEY 纪律）+ codex.exe 可解析（LOCALAPPDATA/OpenAI/Codex/bin）',
    authPresent && codexBin !== '', `auth=${authPresent} bin=${codexBin || 'NOT FOUND'}`);

  // 真回合组按需开启（守卫复跑零配额；批内实测已在案）
  const realTurn = process.env.JUSCITE_ISS05_REAL_TURN === '1';
  if (!realTurn) {
    check('R-skip', '真回合组本轮未执行（JUSCITE_ISS05_REAL_TURN=1 显式开启；R0 前提已零配额验证；批内实测 2026-11-19 ALL PASS 在案）',
      true, `env=${process.env.JUSCITE_ISS05_REAL_TURN ?? '(unset)'}`);
  }

  if (authPresent && codexBin && realTurn) {
    const dataDir = mkdtempSync(join(tmpdir(), 'juscite-iss05-real-'));
    const { rt, ready } = await (async () => {
      const rt = spawnRt({
        port: 19093,
        dataDir,
        extraEnv: {
          JUSCITE_AUTH_MODE: 'chatgpt',
          JUSCITE_DELEGATE: 'codex-mode',
          JUSCITE_CODEX_BINARY: codexBin,
        },
      });
      let ready = await waitReady(rt, 12000);
      if (!ready && rt.dead) {
        cleanupRt(rt);
        process.stderr.write('[probe-iss05-route] port 19093 busy, retry in 3s\n');
        await sleep(3000);
        const rt2 = spawnRt({
          port: 19093,
          dataDir: mkdtempSync(join(tmpdir(), 'juscite-iss05-real-')),
          extraEnv: {
            JUSCITE_AUTH_MODE: 'chatgpt',
            JUSCITE_DELEGATE: 'codex-mode',
            JUSCITE_CODEX_BINARY: codexBin,
          },
        });
        ready = await waitReady(rt2, 12000);
        return { rt: rt2, ready };
      }
      return { rt, ready };
    })();
    try {
      check('R1', '真账号 runtime 就绪：delegate=codex（--codex-binary 全链；codex account auth ready 行已随 A04 登录面砍除 #100）',
        Boolean(ready) && rt.stderr.includes('delegate=codex'),
        `stderr=${rt.stderr.split('\n').filter((l) => l.includes('delegate=')).join(' | ').slice(0, 200)}`);

      // A04 登录面砍除（2026-11-24 #100）：/v1/runtime/auth/status 路由已退役
      // ——具名 404（登录真值改由业主本机 Codex 应用登录承载，delegate 经
      // codex 二进制 account/read 自取；活体证据=R3 model/list 真值）。
      const statusRoute = await req(rt, '/v1/runtime/auth/status');
      check('R2', 'A04 砍除断言：/v1/runtime/auth/status 退役 → 具名 404（登录面零残留）',
        statusRoute.status === 404,
        `http=${statusRoute.status} body=${JSON.stringify(statusRoute.json).slice(0, 120)}`);

      const models = await req(rt, '/v1/runtime/models');
      check('R3', '真账号活体模型目录：/v1/runtime/models delegate=codex + providers[0].models 非空（model/list 真值）',
        models.json.delegate === 'codex' && (models.json.providers?.[0]?.models?.length ?? 0) > 0,
        `source=${models.json.source} models=${JSON.stringify(models.json.providers?.[0]?.models)} lastError=${String(models.json.lastError ?? '').slice(0, 120)}`);

      if ((models.json.providers?.[0]?.models?.length ?? 0) > 0) {
        const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'ISSUES-05 真回合' } });
        const turnRes = await req(rt, `/v1/threads/${th.json.id}/turns`, {
          method: 'POST',
          body: { prompt: '用一句中文回答：1+1等于几？', model: 'auto' },
        });
        const turnId = turnRes.json?.turnId;
        let finalTurn = null;
        const t0 = Date.now();
        while (Date.now() - t0 < 240_000) {
          await sleep(2000);
          const detail = await req(rt, `/v1/threads/${th.json.id}`);
          finalTurn = (detail.json.turns ?? []).find((t) => t.id === turnId) ?? null;
          if (finalTurn && finalTurn.status !== 'running' && finalTurn.status !== 'pending') break;
          if (rt.dead) break;
        }
        const items = finalTurn ? await req(rt, `/v1/threads/${th.json.id}/turns/${turnId}`).catch(() => ({ json: null })) : { json: null };
        const text = JSON.stringify(items.json ?? '').slice(0, 600);
        const zhipuMarkers = /模型不存在|1211|glm-5\.3|bigmodel/.test(text + String(finalTurn?.error ?? ''));
        check('R4', '真回合实测：turn completed + 回文非空 + 无智谱 400 1211「模型不存在」标记（ISSUES-05 缺口翻转的直接证据）',
          finalTurn?.status === 'completed' && text.length > 2 && !zhipuMarkers,
          `status=${finalTurn?.status} error=${String(finalTurn?.error ?? '').slice(0, 120)} text=${text.slice(0, 160)}`);
      }
    } finally {
      try { rt.child.kill('SIGKILL'); } catch { /* already gone */ }
    }
  }
}

process.exit(finish('probe-iss05-route'));
