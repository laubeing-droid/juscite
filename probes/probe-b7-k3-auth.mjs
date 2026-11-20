#!/usr/bin/env node
/**
 * probe-b7-k3-auth - B7「K3 Codex 账号模式」固化守卫（2026-11-16）。
 *
 * 依据：feature-checklist §K3「codex:auth-login → auth_mode=chatgpt」；
 *       ROADMAP B7 行 + DoD「auth-mode=chatgpt 全流程代码就绪；真账号实测
 *       标注『待业主』」；bug-hunt-report §四 K3 行（serve-entry 接受
 *       --auth-mode 但无 chatgpt 登录流程 = 本单翻转的缺口）。
 *       逐工具形状表口径 = B7 批内同型纪律（probe-b7-delegation A/B/C/D/E）。
 *
 * 原版语义锚点（只读取证，逻辑改写非复制）：
 *   - 原版壳 out/main/index.cjs CodexAuthManager（:5529 起；考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）：
 *     status（credential source local→juscite 两级尝试；account/read chatgpt
 *     账号 + model/list 摘要 + account/rateLimits/read 配额窗；binary 解析
 *     resolveCodexBinaryPath）/ login（account/login/start
 *     {type:'chatgpt',useHostedLoginSuccessPage:true,appBrand:'codex'} →
 *     authUrl → account/login/completed 通知收敛 → status 刷新；5 分钟窗；
 *     已登录短路；进行中具名拒绝）/ logout（local 源拒绝原文；juscite 源
 *     account/logout）；juscite 源 CODEX_HOME（config.toml
 *     cli_auth_credentials_store=file）；friendlyChatgptErrorMessage
 *     网络/账号措辞分流。
 *   - dist/adapters/model/codex-app-server-rpc.js：`codex app-server --listen
 *     stdio://` JSONL JSON-RPC（initialize 握手 + pending 超时 + stderr 尾巴
 *     + server->client 请求 -32601 具名不支持）。
 *
 * 架构翻译（唯一差异）：原版登录窗 = Electron BrowserWindow；runtime 无壳
 * （壳 out/ 永不改）→ login 返回宿主 authUrl 由业主浏览器打开，完成仍由
 * 同一条 account/login/completed 通知收敛（status 面可观察 loginPending，
 * POST /v1/runtime/auth/cancel 替代窗关），超时/取消语义与原版窗流一致。
 *
 * 守卫面（stub 级全链：假 codex app-server 二进制讲同协议，零真账号零配额）：
 *   A. 静态接线：具名放行表（裸名+juscite-gui_ 前缀）/ policy face（status
 *      auto→on-request 不挂门、untrusted 挂门；login/logout on-request 全挂
 *      门）/ 上下文梯子 / restrictedTools。
 *   B. 登录全链（真 CodexAuthManager + 真 HTTP 面 + 假 codex 二进制状态机）：
 *      B1 未登录 status 形状；B2 login 发起（authUrl/loginId/loginPending）；
 *      B3 complete-ok 通知收敛 → loggedIn/email/planType/credentialSource/
 *      models/quota 逐字段；B4 已登录短路；B5 logout（juscite 源）；
 *      B6 complete-fail 失败收敛 + loginPending 清；B7 cancel；B8 local 源
 *      logout 拒绝（原版 message 原文）；B9 binary 缺失 → available:false
 *      具名 message。
 *   C. 就绪面（spawned runtime，stub delegate 零配额）：C1 --auth-mode
 *      chatgpt + JUSCITE_CODEX_BINARY=假二进制 → 就绪行 + capabilities.auth
 *      + /v1/runtime/auth/status|login 全链过 HTTP（真实 env→CLI→manager 链）
 *      ；C2 缺省 api_key → capabilities.auth disabled + status not-wired 面
 *      + login/logout/cancel 503；C3 非法 auth-mode 值 → 具名启动失败
 *      exit 1。
 *   D. MCP 工具面（真 mcp-server.js stdio 子进程 + 假内核 client）：
 *      tools/list 三名 + inputSchema；codex_auth_status 读真值（登录前后）；
 *      codex_auth_login 返回 pending+authUrl；codex_auth_logout 收敛。
 *   E. policy 字段接 B2 审批门（真 MCP 子进程）：untrusted → login 挂卡 →
 *      deny=具名 isError 零副作用；on-request → login 挂卡 → allow=放行跑
 *      （pending+authUrl）；auto（非 asking）→ login 直跑；on-request 下
 *      status（auto 工具）→ whitelist-fallback 不挂卡直读。
 *
 * 真账号实测 = 待业主（ROADMAP B7 行口径；不阻塞本批——本探针全程假 codex
 * 二进制，无需 ChatGPT 账号）。端口占用等 3 秒重试。
 *
 * Usage: node probes/probe-b7-k3-auth.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const STATUS_TOOL = 'codex_auth_status';
const LOGIN_TOOL = 'codex_auth_login';
const LOGOUT_TOOL = 'codex_auth_logout';
const FAMILY = [STATUS_TOOL, LOGIN_TOOL, LOGOUT_TOOL];
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b7-k3-auth-'));
const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', false, MCP_ENTRY);
  process.exit(finish('probe-b7-k3-auth'));
}
check('PRE-0', 'mcp-server.js built（tsc -p runtime/tsconfig.json）', true, MCP_ENTRY);

// ---------------------------------------------------------------------------
// 假 codex app-server 二进制：讲 `codex app-server --listen stdio://` JSONL
// JSON-RPC 协议的状态机（FAKE_KERNEL_SRC 同款手法）。按 CODEX_HOME 分源：
// 未设（local 源）→ 初始登录态由 CODEX_FAKE_LOCAL_LOGGED_IN 决定；设了
// （juscite 源）→ 初始未登录。完成通知由探针经 trigger 目录驱动
// （complete-ok / complete-fail），替代真浏览器登录回调。
// ---------------------------------------------------------------------------
const FAKE_CODEX_SRC = `
const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const isJuscite = Boolean(process.env.CODEX_HOME || '');
const triggerDir = process.env.CODEX_FAKE_TRIGGER || '';
const localLoggedIn = process.env.CODEX_FAKE_LOCAL_LOGGED_IN === '1';
const email = process.env.CODEX_FAKE_EMAIL || 'owner@example.com';
// 登录态落盘（真 codex 把凭据与挂起登录存 CODEX_HOME——本假体的等价物）：
// manager 的 status 按 local→juscite 两源各建一条连接，进程重建后读盘即真；
// pendingLoginId 同盘（status 读面会重建进程，浏览器回调/完成通知须仍可收敛）。
const statePath = triggerDir ? path.join(triggerDir, 'state-' + (isJuscite ? 'juscite' : 'local') + '.json') : '';
let loggedIn;
let pendingLoginId = '';
if (statePath && fs.existsSync(statePath)) {
  try {
    const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    loggedIn = st.loggedIn === true;
    pendingLoginId = typeof st.pendingLoginId === 'string' ? st.pendingLoginId : '';
  } catch { loggedIn = false; }
} else {
  loggedIn = isJuscite ? false : localLoggedIn;
}
const saveState = () => {
  if (!statePath) return;
  try { fs.writeFileSync(statePath, JSON.stringify({ loggedIn: loggedIn === true, pendingLoginId: pendingLoginId }), 'utf8'); } catch {}
};
let loginSeq = 0;
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const MODELS = { data: [
  { id: 'gpt-5.2', model: 'gpt-5.2', displayName: 'GPT-5.2', description: '', isDefault: true },
  { id: 'gpt-5.2-codex', model: 'gpt-5.2-codex', displayName: 'GPT-5.2 Codex', description: '', isDefault: false },
] };
const QUOTA = {
  rateLimitsByLimitId: { codex: {
    limitId: 'codex', limitName: 'Codex Pro', planType: 'pro',
    primary: { usedPercent: 12.5, windowDurationMins: 300, resetsAt: 1700000000 },
    secondary: { usedPercent: 3.25, windowDurationMins: 10080 },
  } },
  rateLimitResetCredits: { availableCount: 2 },
};
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const id = msg.id;
  const method = typeof msg.method === 'string' ? msg.method : '';
  const reply = (result) => send({ id: id, result: result });
  const fail = (message, code) => send({ id: id, error: { code: code === undefined ? -32000 : code, message: message } });
  if (method === 'initialize') { reply({}); return; }
  if (method === 'initialized') return;
  switch (method) {
    case 'account/read':
      if (loggedIn) reply({ account: { type: 'chatgpt', email: email, planType: 'pro' } });
      else fail('not signed in');
      return;
    case 'model/list': reply(MODELS); return;
    case 'account/rateLimits/read': reply(QUOTA); return;
    case 'account/login/start':
      if (!isJuscite) { fail('login requires a juscite-scoped credential store'); return; }
      if (loggedIn) { fail('already signed in'); return; }
      loginSeq += 1;
      pendingLoginId = 'login_fake_' + loginSeq;
      saveState();
      reply({ loginId: pendingLoginId, authUrl: 'https://auth.openai.com/fake?login_id=' + pendingLoginId });
      return;
    case 'account/login/cancel':
      if (pendingLoginId && (!msg.params || msg.params.loginId === undefined || msg.params.loginId === pendingLoginId)) {
        pendingLoginId = '';
        saveState();
      }
      reply({});
      return;
    case 'account/logout':
      loggedIn = false;
      pendingLoginId = '';
      saveState();
      reply({});
      return;
    default: fail('method not found: ' + method, -32601);
  }
});
if (triggerDir) {
  setInterval(() => {
    for (const name of ['complete-ok', 'complete-fail']) {
      const p = path.join(triggerDir, name);
      if (fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch {}
        if (!pendingLoginId) return;
        const loginId = pendingLoginId;
        pendingLoginId = '';
        if (name === 'complete-ok') {
          loggedIn = true;
          saveState();
          send({ method: 'account/login/completed', params: { loginId: loginId, success: true } });
        } else {
          saveState();
          send({ method: 'account/login/completed', params: { loginId: loginId, success: false, error: 'user_cancelled' } });
        }
        return;
      }
    }
  }, 80);
}
setInterval(() => {}, 30000);
`;

/** In-process auth face（probe-b7-delegation makeFace 同型）：真 HTTP 面 +
 * 真 CodexAuthManager + 假 codex 二进制。每个 face 独立 dataDir/trigger 目录。*/
async function makeAuthFace(port, { label, authMode = 'chatgpt', binaryPath, localLoggedIn = false, approvalPolicy = 'auto', withKernel = false } = {}) {
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { CodexAuthManager } = await imp('auth/codex-account.js');
  const { CodexAppServerRpc } = await imp('auth/codex-rpc.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(TMP, `auth-${label}-`));
  const triggerDir = join(dataDir, 'codex-trigger');
  mkdirSync(triggerDir, { recursive: true });
  const scriptPath = binaryPath ?? join(dataDir, 'fake-codex.cjs');
  if (!binaryPath) writeFileSync(scriptPath, FAKE_CODEX_SRC, 'utf8');

  const codexAuth = new CodexAuthManager({
    dataDir,
    binaryPath: scriptPath,
    // 探针缝（manager options.rpcFactory）：给假二进制注入 trigger 目录与分源
    // 环境变量；生产路径走默认 factory（CODEX_HOME=<dataDir>/codex-auth）。
    rpcFactory: (bin, source) =>
      new CodexAppServerRpc({
        binaryPath: bin,
        requestTimeoutMs: 8000,
        env: {
          CODEX_FAKE_TRIGGER: triggerDir,
          ...(localLoggedIn ? { CODEX_FAKE_LOCAL_LOGGED_IN: '1' } : {}),
          ...(source === 'juscite' ? { CODEX_HOME: join(dataDir, 'codex-auth') } : {}),
        },
      }),
  });

  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10_000 });
  const guiTools = new GuiToolContext();

  const handlers = new Set();
  const sessionIds = [];
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    sessionCreate: async () => {
      const id = `ses_${label}_${sessionIds.length + 1}`;
      sessionIds.push(id);
      return id;
    },
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    toolIds: async () => [...FAMILY.map((t) => `juscite-gui_${t}`), 'bash'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = withKernel
    ? new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store)
    : undefined;
  const turns = new TurnManager(store, bus, delegate ?? { name: 'stub', execute: async () => {}, abort: async () => {} }, approvalPolicy);
  if (delegate) turns.delegate = delegate;

  const server = createHttpServer({
    config: { host: '127.0.0.1', port, dataDir, authMode, insecure: true, token: '', approvalPolicy, startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    codexAuth,
  });
  // 端口占用等 3 秒重试（B7 批同款）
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
    process.stderr.write(`[probe-b7-k3-auth] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await listen();
  }

  let partSeq = 0;
  let threadSeq = 0;
  return {
    base: `http://127.0.0.1:${port}`,
    dataDir,
    store,
    bus,
    turns,
    gate,
    guiTools,
    codexAuth,
    triggerDir,
    async startTurn(title = 'b7 k3 auth') {
      const threadId = `thread_k3_${label}_${++threadSeq}`;
      store.createThread({ id: threadId, title, status: 'idle', mode: 'agent', workspace: join(TMP, 'ws') });
      const turn = turns.startTurn(threadId, { prompt: `账号模式：${title}` });
      await sleep(300);
      return { threadId, turn, parentSession: sessionIds[0] };
    },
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
    settleParent() {
      const sessionId = sessionIds[0];
      for (const h of handlers) {
        h({ type: 'message.updated', properties: { sessionID: sessionId, info: { role: 'assistant', id: `m_${sessionId}`, finish: 'stop', providerID: 'glm-coding-plan', modelID: 'glm-5.3-flash', tokens: { input: 10, output: 5, cache: { read: 0, write: 0 } }, cost: 0 } } });
        h({ type: 'session.idle', properties: { sessionID: sessionId } });
      }
    },
    /** 收敛当前 running turn（工具调用结束后手工收，防悬挂）。 */
    async finishTurn() {
      const running = store.listRunningTurns();
      for (const t of running) this.settleParent();
      await sleep(250);
    },
    async close() {
      await codexAuth.close();
      await new Promise((resolve) => server.close(resolve));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
    },
  };
}

const authFetch = (face, path, init = {}) =>
  fetch(`${face.base}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'content-type': 'application/json' },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    signal: AbortSignal.timeout(30_000),
  }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));

/** 完成通知驱动：向 face 的 trigger 目录写 complete-ok/complete-fail。 */
const triggerCompletion = (face, outcome) => writeFileSync(join(face.triggerDir, outcome), '1', 'utf8');

async function waitLoggedIn(face, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    const r = await authFetch(face, '/v1/runtime/auth/status');
    if (r.body?.loggedIn === true) return r.body;
    if (Date.now() - t0 > ms) return r.body;
    await sleep(150);
  }
}

/** 假二进制的完成通知 tick 是 80ms 轮询——先等它把登录态落盘（state-juscite
 * .json，真 codex 的 CODEX_HOME/auth.json 等价物），再读 status 面（manager
 * 每次读面会按 local→juscite 重建连接，旧进程被杀后落盘态即真相）。 */
async function waitStateFile(face, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (existsSync(join(face.triggerDir, 'state-juscite.json'))) return true;
    await sleep(80);
  }
  return false;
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
    rpc,
    notify,
    async init() {
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b7-k3-auth', version: '0' } });
      notify('notifications/initialized', {});
      return init;
    },
    async callTool(name, args = {}) {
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
    signal: AbortSignal.timeout(10_000),
  }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));

/** spawnRt + 就绪等待，端口占用（进程 exit 且无 ready 行）等 3 秒重试一次。 */
async function spawnRtReady(opts, ms = 12000) {
  let rt = spawnRt(opts);
  let ready = await waitReady(rt, ms);
  if (!ready && rt.dead) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b7-k3-auth] port ${opts.port} busy (spawned runtime), retry in 3s\n`);
    await sleep(3000);
    rt = spawnRt(opts);
    ready = await waitReady(rt, ms);
  }
  return { rt, ready };
}

// ===========================================================================
// A. 静态接线（allow-list / policy face / 上下文梯子 / restrictedTools）
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  const gui = await imp('server/gui-tools.js');

  check('A1', 'codex_auth 三名同步进具名放行表（裸名 + juscite-gui_ 前缀均放行；B3 纪律：注册与放行不漂移）',
    FAMILY.every((n) => allow.isAllowedToolId(n) && allow.isAllowedToolId(`juscite-gui_${n}`) && allow.isAllowedBareName(n)),
    FAMILY.map((n) => `${n}:bare=${allow.isAllowedToolId(n)},prefixed=${allow.isAllowedToolId(`juscite-gui_${n}`)}`).join(' '));

  check('A2', 'policy face 接 B2 审批门：status(auto) 在 on-request/suggest 不挂门、untrusted 挂门；login/logout(on-request) 在一切 asking 策略挂门；非 asking 兜底放行',
    allow.toolPolicyFace(STATUS_TOOL, 'on-request') === 'whitelist-fallback'
    && allow.toolPolicyFace(STATUS_TOOL, 'suggest') === 'whitelist-fallback'
    && allow.toolPolicyFace(STATUS_TOOL, 'untrusted') === 'approval-gate'
    && allow.toolPolicyFace(LOGIN_TOOL, 'on-request') === 'approval-gate'
    && allow.toolPolicyFace(LOGIN_TOOL, 'suggest') === 'approval-gate'
    && allow.toolPolicyFace(LOGIN_TOOL, 'untrusted') === 'approval-gate'
    && allow.toolPolicyFace(LOGIN_TOOL, 'auto') === 'whitelist-fallback'
    && allow.toolPolicyFace(LOGOUT_TOOL, 'on-request') === 'approval-gate'
    && allow.toolPolicyFace(LOGOUT_TOOL, 'auto') === 'whitelist-fallback',
    `status:${allow.toolPolicyFace(STATUS_TOOL, 'on-request')}/${allow.toolPolicyFace(STATUS_TOOL, 'untrusted')} login:${allow.toolPolicyFace(LOGIN_TOOL, 'on-request')} logout:${allow.toolPolicyFace(LOGOUT_TOOL, 'on-request')}`);

  check('A3', '上下文梯子收录：mcpContextToolNameOf 裸名与自家前缀名都解析（gui-tool-context 供给 approval 归属）',
    FAMILY.every((n) => gui.mcpContextToolNameOf(n) === n && gui.mcpContextToolNameOf(`juscite-gui_${n}`) === n)
    && [...gui.MCP_CONTEXT_TOOL_NAMES].filter((n) => FAMILY.includes(n)).length === 3,
    FAMILY.map((n) => `${n}=${gui.mcpContextToolNameOf(n)}`).join(' '));

  check('A3b', '不进 GUI_TOOL_NAMES（账号族是管理命令，非 GUI 门工具）',
    !FAMILY.some((n) => (gui.GUI_TOOL_NAMES ?? []).includes(n)),
    `gui=${JSON.stringify(gui.GUI_TOOL_NAMES)}`);

  const { makeRig } = await import('./rig.mjs');
  const rig = await makeRig();
  try {
    rig.client.toolIds = async () => [...FAMILY.map((t) => `juscite-gui_${t}`), 'bash'];
    rig.turns.startTurn(rig.thread.id, { prompt: 'b7 k3 auth whitelist' });
    await sleep(250);
    const tools = rig.calls.promptAsync[0]?.tools ?? {};
    check('A4', 'restrictedTools 放行 codex_auth 三名（裸名与前缀名），bash 保持 deny-by-default',
      tools['juscite-gui_codex_auth_status'] === true && tools['juscite-gui_codex_auth_login'] === true
      && tools['juscite-gui_codex_auth_logout'] === true && tools.bash === false,
      `map=${JSON.stringify(tools)}`);
  } finally {
    rig.done();
  }
}

// ===========================================================================
// B. 登录全链（假 codex 二进制 + 真 CodexAuthManager + 真 HTTP 面）
// ===========================================================================
{
  const face = await makeAuthFace(18971, { label: 'main' });
  try {
    const s0 = await authFetch(face, '/v1/runtime/auth/status');
    check('B1', '未登录 status 形状：available/loggedIn=false/authMode=none/credentialSource=none/loginPending=false + binaryPath=假二进制',
      s0.status === 200 && s0.body.available === true && s0.body.loggedIn === false && s0.body.authMode === 'none'
      && s0.body.credentialSource === 'none' && s0.body.loginPending === false
      && typeof s0.body.binaryPath === 'string' && s0.body.binaryPath.endsWith('fake-codex.cjs'),
      JSON.stringify(s0.body).slice(0, 220));

    const l0 = await authFetch(face, '/v1/runtime/auth/login', { method: 'POST', body: { wait: false } });
    check('B2', 'login wait:false → ok/loginId/authUrl（宿主登录页，业主浏览器打开）+ status 面 loginPending 观察',
      l0.status === 200 && l0.body.ok === true && typeof l0.body.loginId === 'string' && l0.body.loginId.startsWith('login_fake_')
      && /^https:\/\/auth\.openai\.com\//.test(String(l0.body.authUrl)) && l0.body.pending === true,
      JSON.stringify(l0.body).slice(0, 220));
    const s1 = await authFetch(face, '/v1/runtime/auth/status');
    check('B2b', 'status 面反映 pending（loginPending=true + 同 loginId；headless 流的可观察挂起点）',
      s1.body.loginPending === true && s1.body.loginId === l0.body.loginId,
      `loginPending=${s1.body.loginPending} loginId=${s1.body.loginId}`);

    triggerCompletion(face, 'complete-ok');
    await waitStateFile(face);
    const loggedInBody = await waitLoggedIn(face);
    check('B3', 'complete-ok 通知收敛：loggedIn/authMode=chatgpt/email/planType/credentialSource=juscite + models×2 + quota 窗逐字段',
      loggedInBody.loggedIn === true && loggedInBody.authMode === 'chatgpt' && loggedInBody.email === 'owner@example.com'
      && loggedInBody.planType === 'pro' && loggedInBody.credentialSource === 'juscite'
      && Array.isArray(loggedInBody.models) && loggedInBody.models.length === 2
      && loggedInBody.models[0]?.id === 'gpt-5.2' && loggedInBody.models[0]?.isDefault === true
      && loggedInBody.quota?.buckets?.[0]?.limitId === 'codex'
      && loggedInBody.quota?.buckets?.[0]?.primary?.usedPercent === 12.5
      && loggedInBody.quota?.resetCreditsAvailable === 2,
      `models=${JSON.stringify(loggedInBody.models?.map((m) => m.id))} quota=${JSON.stringify(loggedInBody.quota).slice(0, 160)}`);

    const l1 = await authFetch(face, '/v1/runtime/auth/login', { method: 'POST', body: { wait: false } });
    check('B4', '已登录再 login → 短路 ok+status（原版行为：existing.loggedIn 直接返回）',
      l1.status === 200 && l1.body.ok === true && l1.body.status?.loggedIn === true && l1.body.authUrl === undefined,
      JSON.stringify(l1.body).slice(0, 200));

    const lo0 = await authFetch(face, '/v1/runtime/auth/logout', { method: 'POST', body: {} });
    const s2 = await authFetch(face, '/v1/runtime/auth/status');
    check('B5', 'logout（juscite 源）→ ok + status.loggedIn=false（account/logout 已执行）',
      lo0.status === 200 && lo0.body.ok === true && lo0.body.status?.loggedIn === false
      && s2.body.loggedIn === false && s2.body.credentialSource === 'none',
      `logout=${JSON.stringify(lo0.body).slice(0, 160)} status=${JSON.stringify({ loggedIn: s2.body.loggedIn, credentialSource: s2.body.credentialSource })}`);

    const l2p = authFetch(face, '/v1/runtime/auth/login', { method: 'POST', body: { wait: true, timeoutMs: 3000 } });
    await sleep(250);
    triggerCompletion(face, 'complete-fail');
    const l2 = await l2p;
    const s3 = await authFetch(face, '/v1/runtime/auth/status');
    check('B6', 'complete-fail → login(wait) ok:false 携带失败原因 + loginPending 清（同一条通知通道的失败分支）',
      l2.status === 200 && l2.body.ok === false && l2.body.message === 'user_cancelled' && s3.body.loginPending === false,
      `login=${JSON.stringify(l2.body).slice(0, 160)} pending=${s3.body.loginPending}`);

    await authFetch(face, '/v1/runtime/auth/login', { method: 'POST', body: { wait: false } });
    const c0 = await authFetch(face, '/v1/runtime/auth/cancel', { method: 'POST', body: {} });
    const s4 = await authFetch(face, '/v1/runtime/auth/status');
    check('B7', 'cancel → ok/cancelled=true + loginPending 清（headless 替代原版窗关收敛路径）',
      c0.status === 200 && c0.body.ok === true && c0.body.cancelled === true && s4.body.loginPending === false,
      `cancel=${JSON.stringify(c0.body)} pending=${s4.body.loginPending}`);
  } finally {
    await face.close();
  }

  // B8: local 源（用户自己的 Codex 应用登录共享）→ logout 拒绝原文
  const faceLocal = await makeAuthFace(18972, { label: 'local', localLoggedIn: true });
  try {
    const s = await authFetch(faceLocal, '/v1/runtime/auth/status');
    const lo = await authFetch(faceLocal, '/v1/runtime/auth/logout', { method: 'POST', body: {} });
    check('B8', 'local 源登录共享 → status credentialSource=local；logout 具名拒绝（原版 message 原文，不误删用户本地凭据）',
      s.body.loggedIn === true && s.body.credentialSource === 'local'
      && lo.body.ok === false && lo.body.message === 'This login is shared from the local Codex/ChatGPT app. Sign out there if you want to remove it.',
      `status=${JSON.stringify({ loggedIn: s.body.loggedIn, source: s.body.credentialSource })} logout=${JSON.stringify(lo.body).slice(0, 160)}`);
  } finally {
    await faceLocal.close();
  }

  // B9: binary 缺失 → available:false 具名 message（确定性：临时清空
  // JUSCITE_CODEX_BINARY 与 PATH，裸 codex 回退探测必失败）
  const faceMissing = await makeAuthFace(18973, { label: 'missing', binaryPath: join(TMP, 'no-such-codex.exe') });
  try {
    const prevPath = process.env.PATH;
    const prevEnvBin = process.env.JUSCITE_CODEX_BINARY;
    process.env.PATH = '';
    delete process.env.JUSCITE_CODEX_BINARY;
    let s;
    let lo;
    try {
      s = await authFetch(faceMissing, '/v1/runtime/auth/status');
      lo = await authFetch(faceMissing, '/v1/runtime/auth/login', { method: 'POST', body: { wait: false } });
    } finally {
      if (prevPath === undefined) delete process.env.PATH;
      else process.env.PATH = prevPath;
      if (prevEnvBin === undefined) delete process.env.JUSCITE_CODEX_BINARY;
      else process.env.JUSCITE_CODEX_BINARY = prevEnvBin;
    }
    check('B9', 'binary 缺失 → status available:false + 具名 message（原版 resolveCodexBinaryPath 行为）；login 同拒绝',
      s.body.available === false && s.body.loggedIn === false && s.body.message === 'Codex executable was not found.'
      && s.body.binaryPath === '' && lo.body.ok === false && lo.body.message === 'Codex executable was not found.',
      `status=${JSON.stringify({ available: s.body.available, message: s.body.message, binaryPath: s.body.binaryPath })} login=${JSON.stringify(lo.body).slice(0, 120)}`);
  } finally {
    await faceMissing.close();
  }
}

// ===========================================================================
// C. 就绪面（spawned runtime，stub delegate 零配额）
// ===========================================================================
{
  // C1: --auth-mode chatgpt + 假 codex 二进制 → 完整 env→CLI→manager→HTTP 链
  const c1DataDir = mkdtempSync(join(tmpdir(), 'juscite-k3-c1-'));
  const c1Trigger = join(c1DataDir, 'codex-trigger');
  mkdirSync(c1Trigger, { recursive: true });
  const fakeScript = join(c1DataDir, 'fake-codex.cjs');
  writeFileSync(fakeScript, FAKE_CODEX_SRC, 'utf8');
  const { rt, ready } = await spawnRtReady({
    port: 18974,
    dataDir: c1DataDir,
    extraEnv: {
      JUSCITE_AUTH_MODE: 'chatgpt',
      JUSCITE_CODEX_BINARY: fakeScript,
      CODEX_FAKE_TRIGGER: c1Trigger,
    },
  });
  try {
    check('C1-pre', 'runtime 就绪 + codex auth 接线就绪行',
      Boolean(ready) && rt.stderr.includes('codex account auth ready (auth-mode=chatgpt'),
      `stderr tail=${rt.stderr.slice(-200).replace(/\n/g, ' | ')}`);
    if (!ready) throw new Error('runtime not ready');

    const info = await req(rt, '/v1/runtime/info');
    check('C1a', 'capabilities.auth 就绪面：available/enabled=true/authMode=chatgpt（config 真相；活体登录真相在 status 路由）',
      info.json.capabilities?.auth?.status === 'available' && info.json.capabilities?.auth?.enabled === true
      && info.json.capabilities?.auth?.authMode === 'chatgpt',
      `auth=${JSON.stringify(info.json.capabilities?.auth)}`);

    const s0 = await req(rt, '/v1/runtime/auth/status');
    const l0 = await req(rt, '/v1/runtime/auth/login', { method: 'POST', body: { wait: false } });
    check('C1b', 'spawned runtime 登录发起：status 200 未登录 → login ok/authUrl（--auth-mode/--codex-binary 全链消费）',
      s0.status === 200 && s0.json.loggedIn === false && s0.json.available === true
      && l0.status === 200 && l0.json.ok === true && /^https:\/\/auth\.openai\.com\//.test(String(l0.json.authUrl)),
      `status=${JSON.stringify({ available: s0.json.available, loggedIn: s0.json.loggedIn })} login=${JSON.stringify(l0.json).slice(0, 160)}`);

    // 完成通知：假二进制的 trigger 目录用运行时进程 env（CODEX_FAKE_TRIGGER）
    writeFileSync(join(c1Trigger, 'complete-ok'), '1', 'utf8');
    const sf0 = Date.now();
    while (!existsSync(join(c1Trigger, 'state-juscite.json')) && Date.now() - sf0 < 8000) await sleep(80);
    const t0 = Date.now();
    let s1 = null;
    for (;;) {
      const r = await req(rt, '/v1/runtime/auth/status');
      s1 = r.json;
      if (s1?.loggedIn === true || Date.now() - t0 > 8000) break;
      await sleep(200);
    }
    check('C1c', 'spawned runtime 登录收敛：account/login/completed 通知 → status loggedIn=true/email/credentialSource=juscite',
      s1?.loggedIn === true && s1?.authMode === 'chatgpt' && s1?.email === 'owner@example.com' && s1?.credentialSource === 'juscite',
      JSON.stringify(s1).slice(0, 220));

    const lo = await req(rt, '/v1/runtime/auth/logout', { method: 'POST', body: {} });
    check('C1d', 'spawned runtime logout 全链 → ok + loggedIn=false',
      lo.status === 200 && lo.json.ok === true && lo.json.status?.loggedIn === false,
      JSON.stringify(lo.json).slice(0, 160));
  } catch (err) {
    check('C1', 'C1 执行完整', false, String(err).slice(0, 300));
  } finally {
    cleanupRt(rt);
    try { rmSync(c1DataDir, { recursive: true, force: true }); } catch { /* disposable */ }
  }

  // C2: 缺省 api_key → disabled 面 + 路由 503
  const { rt: rt2, ready: ready2 } = await spawnRtReady({ port: 18975, extraEnv: { JUSCITE_AUTH_MODE: 'api_key' } });
  try {
    if (!ready2) throw new Error('runtime(api_key) not ready');
    const info = await req(rt2, '/v1/runtime/info');
    const s = await req(rt2, '/v1/runtime/auth/status');
    const l = await req(rt2, '/v1/runtime/auth/login', { method: 'POST', body: {} });
    const lo = await req(rt2, '/v1/runtime/auth/logout', { method: 'POST', body: {} });
    const c = await req(rt2, '/v1/runtime/auth/cancel', { method: 'POST', body: {} });
    check('C2', '缺省 api_key → capabilities.auth disabled/enabled=false/authMode=api_key；status 200 not-wired 面（available:false）；login/logout/cancel 503 capability_unavailable',
      info.json.capabilities?.auth?.status === 'disabled' && info.json.capabilities?.auth?.enabled === false
      && info.json.capabilities?.auth?.authMode === 'api_key'
      && s.status === 200 && s.json.available === false && s.json.loggedIn === false
      && String(s.json.message ?? '').includes('auth-mode=api_key')
      && l.status === 503 && l.json.code === 'capability_unavailable'
      && lo.status === 503 && c.status === 503,
      `auth=${JSON.stringify(info.json.capabilities?.auth)} status=${s.json.message} login=${l.status} logout=${lo.status} cancel=${c.status}`);
  } catch (err) {
    check('C2', 'C2 执行完整', false, String(err).slice(0, 300));
  } finally {
    cleanupRt(rt2);
  }

  // C3: 非法 auth-mode 值 → 具名启动失败 exit 1（fail-fast，不静默回退）。
  // 死因甄别：stderr 无具名 marker 且进程已死 = 端口占用类非本单死因 → 等 3 秒重试一次。
  let rt3 = spawnRt({ port: 18976, extraEnv: { JUSCITE_AUTH_MODE: 'bogus' } });
  try {
    const dieWait = async (r) => {
      const t0 = Date.now();
      while (!r.dead && Date.now() - t0 < 6000) await sleep(120);
    };
    await dieWait(rt3);
    if (rt3.dead && !rt3.stderr.includes('unknown --auth-mode: bogus')) {
      cleanupRt(rt3);
      process.stderr.write('[probe-b7-k3-auth] port 18976 busy (spawned runtime), retry in 3s\n');
      await sleep(3000);
      rt3 = spawnRt({ port: 18976, extraEnv: { JUSCITE_AUTH_MODE: 'bogus' } });
      await dieWait(rt3);
    }
    check('C3', '非法 --auth-mode 值 → 具名启动失败（exit 1 + unknown --auth-mode stderr；绝不带病启动）',
      rt3.dead === true && rt3.stderr.includes('unknown --auth-mode: bogus'),
      `dead=${rt3.dead} stderr=${rt3.stderr.slice(-160).replace(/\n/g, ' | ')}`);
  } finally {
    cleanupRt(rt3);
  }
}

// ===========================================================================
// D. MCP 工具面（真 mcp-server.js stdio 子进程 + 假内核 client）
// ===========================================================================
{
  const face = await makeAuthFace(18981, { label: 'mcp', withKernel: true, approvalPolicy: 'auto' });
  const mcp = spawnMcp(face);
  try {
    await mcp.init();
    const list = await mcp.rpc('tools/list', {});
    const tools = list.result?.tools ?? [];
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    check('D1', 'tools/list 收录 codex_auth 三名：status schema 含 refresh；login/logout 空 properties + additionalProperties:false',
      FAMILY.every((n) => byName[n])
      && byName[STATUS_TOOL]?.inputSchema?.properties?.refresh?.type === 'boolean'
      && Object.keys(byName[LOGIN_TOOL]?.inputSchema?.properties ?? {}).length === 0
      && byName[LOGIN_TOOL]?.inputSchema?.additionalProperties === false
      && Object.keys(byName[LOGOUT_TOOL]?.inputSchema?.properties ?? {}).length === 0,
      `names=${FAMILY.map((n) => Boolean(byName[n])).join(',')} statusSchema=${JSON.stringify(byName[STATUS_TOOL]?.inputSchema)}`);

    const { threadId } = await face.startTurn('账号工具面');
    face.pushToolPart(STATUS_TOOL);
    const st0 = await mcp.callTool(STATUS_TOOL, {});
    check('D2', 'codex_auth_status 直读运行时真面（未登录：available/loggedIn=false，isError=false）',
      st0.isError === false && st0.parsed?.available === true && st0.parsed?.loggedIn === false,
      JSON.stringify(st0.parsed).slice(0, 200));

    face.pushToolPart(LOGIN_TOOL);
    const lg = await mcp.callTool(LOGIN_TOOL, {});
    check('D3', 'codex_auth_login → status=pending + authUrl（模型可见的宿主登录入口；等待用户完成，不挂 5 分钟）',
      lg.isError === false && lg.parsed?.status === 'pending' && /^https:\/\/auth\.openai\.com\//.test(String(lg.parsed?.authUrl)),
      JSON.stringify(lg.parsed).slice(0, 220));

    triggerCompletion(face, 'complete-ok');
    await waitStateFile(face);
    const t0 = Date.now();
    let st1 = null;
    for (;;) {
      face.pushToolPart(STATUS_TOOL);
      const r = await mcp.callTool(STATUS_TOOL, {});
      st1 = r;
      if (r.parsed?.loggedIn === true || Date.now() - t0 > 8000) break;
      await sleep(200);
    }
    check('D4', '登录完成 → codex_auth_status 读到 loggedIn=true/email/planType/credentialSource=juscite（模型可验证账号真值）',
      st1.isError === false && st1.parsed?.loggedIn === true && st1.parsed?.email === 'owner@example.com'
      && st1.parsed?.planType === 'pro' && st1.parsed?.credentialSource === 'juscite',
      JSON.stringify(st1.parsed).slice(0, 220));

    face.pushToolPart(LOGOUT_TOOL);
    const lo = await mcp.callTool(LOGOUT_TOOL, {});
    check('D5', 'codex_auth_logout → ok:true（juscite 源登出；模型可完成用户请求的断连）',
      lo.isError === false && lo.parsed?.ok === true && lo.parsed?.status?.loggedIn === false,
      JSON.stringify(lo.parsed).slice(0, 200));

    await face.finishTurn();
    const turnStatuses = face.store.listTurnsOfThread(threadId).map((t) => t.status);
    check('D6', '承载 turn 全部收敛（工具面无悬挂）', turnStatuses.every((s) => s !== 'running'), `statuses=${turnStatuses.join(',')}`);
  } catch (err) {
    check('D0', 'D 组执行完整', false, String(err).slice(0, 300));
  } finally {
    try { mcp.child.kill('SIGKILL'); } catch { /* already gone */ }
    await face.close();
  }
}

// ===========================================================================
// E. policy 字段接 B2 审批门（真 MCP 子进程）
// ===========================================================================
{
  // E1: untrusted → login 挂卡 → deny → 具名 isError 零副作用（probe-b7-delegation
  // D 组同款节奏：先发起挂起调用 → 等卡 → 裁决 → 收等待结果）
  const faceU = await makeAuthFace(18982, { label: 'untrusted', withKernel: true, approvalPolicy: 'untrusted' });
  const mcpU = spawnMcp(faceU);
  try {
    await mcpU.init();
    const { threadId } = await faceU.startTurn('审批门 untrusted');
    faceU.pushToolPart(LOGIN_TOOL);
    const deniedCall = mcpU.callTool(LOGIN_TOOL, {});
    const card = await waitApproval(faceU, threadId, { before: 0 });
    const denyRes = card ? await decide(faceU, card.approvalId, 'deny') : null;
    const denied = await deniedCall;
    const s = await authFetch(faceU, '/v1/runtime/auth/status');
    check('E1', 'untrusted 下 login 挂审批卡 → deny = 具名 isError 拒绝，零副作用（无 pending 登录、无 authUrl 消耗）',
      Boolean(card) && card?.toolName === LOGIN_TOOL && denyRes?.status === 200
      && denied.isError === true && String(denied.raw).includes('not approved (deny)')
      && s.body.loginPending === false && s.body.loggedIn === false,
      `card=${Boolean(card)} deny=${denyRes?.status} raw=${String(denied.raw).slice(0, 160)} pending=${s.body.loginPending}`);

    // allow 路径：同一面再挂一次卡 → allow → 工具真跑（pending+authUrl）
    faceU.pushToolPart(LOGIN_TOOL);
    const allowedCall = mcpU.callTool(LOGIN_TOOL, {});
    const card2 = await waitApproval(faceU, threadId, { before: 1 });
    const allowRes = card2 ? await decide(faceU, card2.approvalId, 'allow') : null;
    const allowed = await allowedCall;
    check('E1b', 'allow 放行 → login 真执行（status=pending + authUrl 返回；审批门 allow 语义直达工具执行）',
      Boolean(card2) && allowRes?.status === 200 && allowed?.isError === false && allowed?.parsed?.status === 'pending'
      && /^https:\/\/auth\.openai\.com\//.test(String(allowed?.parsed?.authUrl)),
      `card=${Boolean(card2)} allow=${allowRes?.status} allowed=${JSON.stringify(allowed?.parsed).slice(0, 160)}`);
    await faceU.finishTurn();
  } catch (err) {
    check('E1', 'E1 执行完整', false, String(err).slice(0, 300));
  } finally {
    try { mcpU.child.kill('SIGKILL'); } catch { /* already gone */ }
    await faceU.close();
  }

  // E2: auto（非 asking）→ login 直跑不挂卡
  const faceA = await makeAuthFace(18983, { label: 'auto', withKernel: true, approvalPolicy: 'auto' });
  const mcpA = spawnMcp(faceA);
  try {
    await mcpA.init();
    const { threadId } = await faceA.startTurn('审批门 auto');
    faceA.pushToolPart(LOGIN_TOOL);
    const direct = await mcpA.callTool(LOGIN_TOOL, {});
    const evs = faceA.store.eventsSince(threadId, 0).filter((e) => e.kind === 'approval_requested');
    check('E2', 'auto（非 asking）→ login 直跑不挂卡（whitelist-fallback；approval_requested 零发射）',
      direct.isError === false && direct.parsed?.status === 'pending' && evs.length === 0,
      `pending=${direct.parsed?.status} approvalEvents=${evs.length}`);
    await faceA.finishTurn();
  } catch (err) {
    check('E2', 'E2 执行完整', false, String(err).slice(0, 300));
  } finally {
    try { mcpA.child.kill('SIGKILL'); } catch { /* already gone */ }
    await faceA.close();
  }

  // E3: on-request 策略下 status（auto 工具）→ 不挂卡直读
  const faceR = await makeAuthFace(18984, { label: 'onrequest', withKernel: true, approvalPolicy: 'on-request' });
  const mcpR = spawnMcp(faceR);
  try {
    await mcpR.init();
    const { threadId } = await faceR.startTurn('审批门 on-request');
    faceR.pushToolPart(STATUS_TOOL);
    const st = await mcpR.callTool(STATUS_TOOL, {});
    const evs = faceR.store.eventsSince(threadId, 0).filter((e) => e.kind === 'approval_requested');
    check('E3', 'on-request 策略下 status（auto 工具）→ whitelist-fallback 直读不挂卡（读账号真值不扰民）',
      st.isError === false && st.parsed?.loggedIn === false && evs.length === 0,
      `isError=${st.isError} approvalEvents=${evs.length}`);
    await faceR.finishTurn();
  } catch (err) {
    check('E3', 'E3 执行完整', false, String(err).slice(0, 300));
  } finally {
    try { mcpR.child.kill('SIGKILL'); } catch { /* already gone */ }
    await faceR.close();
  }
}

process.exit(finish('probe-b7-k3-auth'));
