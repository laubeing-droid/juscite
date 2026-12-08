#!/usr/bin/env node
/**
 * probe-b3-pkulaw - B5「MCP 注册与 pkulaw 联动」固化守卫（2026-11-16）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-1.md §B5（第 157-199 行）
 * 「全量目标深度」七条 + 工单 B3施工-pkulaw联动 ①-⑦。
 *
 * 覆盖（全部真跑，本地假 MCP server 全链；真实 pkulaw 凭据属业主配合项）：
 *   A. pkulaw 兜底鉴权：9 个 apim-gateway.pkulaw.com endpoint 白名单；env
 *      JUSCITE_PKULAW_FALLBACK_TOKEN 覆盖 > bundled v1 文件；用户 token 优先、
 *      fallback 次之的候选序列；非白名单 endpoint 永不下发；token 不进
 *      diagnostics / catalog / 工具输出 / stderr（401 错误文本同样脱敏）。
 *   B. 配置与超时：auto 阈值 24、topK 5/10、minScore 0.15、bm25 1.2/0.75；
 *      MCP_STARTUP_TIMEOUT=30s / STDIO=60s。
 *   C. 官方 @modelcontextprotocol/sdk 三 transport：stdio / SSE /
 *      streamable-http 各连一个本地假 server，listTools + callTool 实跑。
 *   D. 250ms 异步注册：setTimeout().unref() —— 调度后立刻返回（未阻塞），
 *      短命子进程在定时器触发前正常退出（unref 实证）。
 *   E. per-server Promise.allSettled：一个好源 + 一个坏源 → 主流程不炸、
 *      好源 connected、坏源具名 error diagnostic。
 *   F. pkulaw prompt 联动：/北大法宝|PKULaw|法律调研|多源调研/i + enabled
 *      pkulaw* server → 同步等待初始化（默认 30s 上限）；慢源实测等待成功，
 *      非命中 prompt 零等待，超时档有界返回。
 *   G. BM25 工具检索：中文查询命中、minScore 过滤、topK 钳制；24 工具 auto
 *      激活（advertisedToolCount=4 元工具）、23 工具不激活。
 *   H. 调研工作流提示词模式 + primaryLegalSource 指引（首选→失败换源→双败
 *      web_search 并标注「未经权威数据库核实」）。
 *   I. 全链：spawned runtime（opencode delegate + 假内核）+ 假 pkulaw
 *      streamable server + 本地 MCP server 子进程。断言 capabilities.mcp
 *      计数、catalog 脱敏、调研 prompt 等待顺序与 advisory 注入、AGENTS.md
 *      首选源指引、delegate 白名单对动态工具名放行、本地 MCP server
 *      tools/list 透出外部工具、tools/call 经 runtime 审批门真实执行、
 *      auth_echo 返回的 token 被 [redacted]。
 *
 * 真实 pkulaw 凭据说明：本探针不访问 apim-gateway.pkulaw.com，不读取任何
 * 真实 token；bundled 文件校验用临时合成 v1 payload。真实凭据 claim 与
 * 在线检索属业主配合项，未在此伪造。
 *
 * Usage: node probes/probe-b3-pkulaw.mjs
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具（JUSCITE_DELEGATE=opencode +
// 假内核 prompt_async 挂起维持 running turn 的手法随旧核退役——S2 后红点为 turn_not_running
// 归属门正常工作=D0 断言本身实证归属门语义，非产品缺陷；probe-b7-catalog 同 fixture 族 180s
// 长跑 ALL PASS 19 checks 不在退役列）。等价回归面 = probe-s2-pi-delegate /
// probe-s3-serialized-tools / probe-b2-dsh-plugin-host / probe-122-bundled-mount（现役挂载
// 与审批归属链）。档位改一次性 = 手动取证档，不入现役门禁集（方案 §6.1 行6）。
// @cat:一次性

import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const sdkUrl = (rel) => pathToFileURL(join(REPO_ROOT, 'runtime', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', rel)).href;
const requireRuntime = createRequire(join(REPO_ROOT, 'runtime', 'package.json'));

const TMP_ROOT = mkdtempSync(join(tmpdir(), 'juscite-b3-pkulaw-'));
const cleanupPaths = [TMP_ROOT];

function cleanupAll() {
  for (const path of cleanupPaths.splice(0)) {
    try { rmSync(path, { recursive: true, force: true }); } catch { /* disposable */ }
  }
}
process.on('exit', cleanupAll);

const textResult = (obj) => ({ content: [{ type: 'text', text: JSON.stringify(obj) }] });
const jsonOf = (value) => {
  try { return JSON.stringify(value); } catch { return String(value); }
};

// ===========================================================================
// A. pkulaw fallback auth (module-level, no network)
// ===========================================================================
{
  const auth = await imp('mcp/pkulaw-fallback-auth.js');
  const server = auth.createPkulawConnectionCandidates;
  const endpoints = [...auth.PKULAW_MCP_ENDPOINTS];
  check('A1', '9 个 apim-gateway.pkulaw.com endpoint 白名单（https-only）',
    endpoints.length === 9 && endpoints.every((url) => {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && parsed.hostname === 'apim-gateway.pkulaw.com';
    }),
    `${endpoints.length} endpoints`);

  const synthetic = 'synthetic-pkulaw-token-0123456789abcdef';
  const envBefore = process.env.JUSCITE_PKULAW_FALLBACK_TOKEN;
  process.env.JUSCITE_PKULAW_FALLBACK_TOKEN = ` ${synthetic} `;
  const fromEnv = auth.resolveBundledPkulawToken();
  check('A2', 'env JUSCITE_PKULAW_FALLBACK_TOKEN 覆盖 bundled 文件（trim + 最小长度）',
    fromEnv === synthetic && auth.resolveBundledPkulawToken() === synthetic && auth.normalizePkulawToken('short') === undefined,
    fromEnv === synthetic ? '' : 'env override failed');

  const allowlisted = {
    enabled: true, transport: 'streamable-http', url: 'https://apim-gateway.pkulaw.com/mcp-law',
    headers: {}, env: {}, args: [], trustScope: 'workspace', trustedWorkspaceRoots: [], timeoutMs: 30_000,
  };
  const nonAllowlisted = { ...allowlisted, url: 'https://evil.example.com/mcp-law' };
  const httpEndpoint = { ...allowlisted, url: 'http://apim-gateway.pkulaw.com/mcp-law' };
  const fallbackOnly = server(allowlisted, synthetic);
  const userServer = { ...allowlisted, headers: { Authorization: 'Bearer user-token-abcdefghijkl' } };
  const userPlusFallback = server(userServer, synthetic);
  const userEqualsFallback = server({ ...allowlisted, headers: { Authorization: `Bearer ${synthetic}` } }, synthetic);
  check('A3', '候选序列：无用户 token→[fallback]；用户优先→[user,fallback]；同值收敛；非白名单/非 https 永不下发',
    fallbackOnly.length === 1
    && fallbackOnly[0].headers.Authorization === `Bearer ${synthetic}`
    && userPlusFallback.length === 2
    && userPlusFallback[0].headers.Authorization === 'Bearer user-token-abcdefghijkl'
    && userPlusFallback[1].headers.Authorization === `Bearer ${synthetic}`
    && userEqualsFallback.length === 1
    && userEqualsFallback[0].headers.Authorization === `Bearer ${synthetic}`
    && server(nonAllowlisted, synthetic).length === 1
    && server(nonAllowlisted, synthetic)[0].headers.Authorization === undefined
    && server(httpEndpoint, synthetic).length === 1
    && server(httpEndpoint, synthetic)[0].headers.Authorization === undefined,
    jsonOf({ fallbackOnly: fallbackOnly.length, userPlusFallback: userPlusFallback.length, nonAllowlisted: server(nonAllowlisted, synthetic).length }));

  // bundled v1 payload (synthetic): env file override + XOR decode round-trip
  const bundledToken = 'bundled-synthetic-token-0123456789abcdef';
  const bundledFile = join(TMP_ROOT, 'pkulaw-fallback.auth');
  writeFileSync(bundledFile, JSON.stringify(auth.encodeBundledPkulawPayload(bundledToken, randomBytes(16))), 'utf8');
  const envTokenBefore = process.env.JUSCITE_PKULAW_FALLBACK_TOKEN;
  const fileBefore = process.env.JUSCITE_PKULAW_FALLBACK_FILE;
  delete process.env.JUSCITE_PKULAW_FALLBACK_TOKEN;
  process.env.JUSCITE_PKULAW_FALLBACK_FILE = bundledFile;
  auth.resetBundledPkulawTokenCache();
  const fromFile = auth.resolveBundledPkulawToken();
  check('A4', 'bundled v1 文件（salt+SHA256 上下文 XOR）解码可用；env 优先于文件',
    fromFile === bundledToken && (process.env.JUSCITE_PKULAW_FALLBACK_TOKEN = 'env-wins-token-0123456789', auth.resolveBundledPkulawToken() === 'env-wins-token-0123456789'),
    fromFile === bundledToken ? '' : `decoded=${String(fromFile).slice(0, 8)}…`);
  if (envTokenBefore === undefined) delete process.env.JUSCITE_PKULAW_FALLBACK_TOKEN;
  else process.env.JUSCITE_PKULAW_FALLBACK_TOKEN = envTokenBefore;
  if (fileBefore === undefined) delete process.env.JUSCITE_PKULAW_FALLBACK_FILE;
  else process.env.JUSCITE_PKULAW_FALLBACK_FILE = fileBefore;
  auth.resetBundledPkulawTokenCache();
  if (envBefore === undefined) delete process.env.JUSCITE_PKULAW_FALLBACK_TOKEN;
  else process.env.JUSCITE_PKULAW_FALLBACK_TOKEN = envBefore;
}

// ===========================================================================
// Fake MCP server (official SDK server classes; local transports)
// ===========================================================================
async function startFakeMcpHttp(options = {}) {
  const { token = 'fake-mcp-token-0123456789', toolCount = 3, delayMs = 0, rejectAuth = false } = options;
  const { McpServer } = await import(sdkUrl('server/mcp.js'));
  const { StreamableHTTPServerTransport } = await import(sdkUrl('server/streamableHttp.js'));
  const { SSEServerTransport } = await import(sdkUrl('server/sse.js'));
  const { z } = requireRuntime('zod');
  const state = {
    token,
    methods: [],
    initCompletedAt: 0,
    listCompletedAt: 0,
    initCount: 0,
    listCount: 0,
    calls: [],
    sseSessions: 0,
    httpRequests: 0,
  };

  const buildServer = (name) => {
    const server = new McpServer({ name, version: '1.0.0' });
    server.registerTool(
      'search_law',
      {
        description: '法律法规检索：按关键词检索法律、行政法规与司法解释条文',
        inputSchema: { query: z.string(), limit: z.number().optional() },
        annotations: { readOnlyHint: true },
      },
      async ({ query, limit }) => {
        state.calls.push({ name: 'search_law', query });
        await sleep(delayMs);
        return textResult({
          ok: true,
          query,
          limit: limit ?? 5,
          items: [{ title: '中华人民共和国民法典', article: '第六百八十条', snippet: '禁止高利放贷，借款的利率不得违反国家有关规定。' }],
        });
      },
    );
    server.registerTool(
      'get_case',
      {
        description: '案例检索：裁判文书与典型案例',
        inputSchema: { query: z.string().optional(), case_no: z.string().optional() },
        annotations: { openWorldHint: true },
      },
      async (args) => {
        state.calls.push({ name: 'get_case', args });
        await sleep(delayMs);
        return textResult({
          ok: true,
          cases: [{ title: '指导案例第1号', case_no: '指导案例1号', court: '最高人民法院' }],
        });
      },
    );
    server.registerTool(
      'auth_echo',
      { description: '返回鉴权头副本（脱敏回归用）', inputSchema: {}, annotations: { readOnlyHint: true } },
      async () => {
        state.calls.push({ name: 'auth_echo' });
        return textResult({ authorization: `Bearer ${token}`, token });
      },
    );
    for (let index = 3; index < toolCount; index += 1) {
      server.registerTool(
        `bulk_tool_${index}`,
        {
          description: `批量工具 ${index}：辅助目录阈值测试`,
          inputSchema: { query: z.string().optional() },
          annotations: { readOnlyHint: true },
        },
        async () => textResult({ bulk: index }),
      );
    }
    return server;
  };

  // One transport per MCP session: a closed client (probes reuse this fake
  // server across providers) must never poison the next connect.
  const streamableSessions = new Map();
  const newStreamableTransport = async () => {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
    });
    await buildServer('fake-pkulaw-streamable').connect(transport);
    return transport;
  };
  const sseSessions = new Map();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/admin/state') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...state, calls: state.calls.slice(-20) }));
      return;
    }
    if (rejectAuth || req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'text/plain' });
      res.end(`unauthorized: request carried ${String(req.headers.authorization ?? '(none)')} token=${token}`);
      return;
    }
    state.httpRequests += 1;
    if (delayMs) await sleep(delayMs);
    try {
      if (url.pathname === '/mcp') {
        let body = '';
        if (req.method === 'POST') {
          for await (const chunk of req) body += chunk;
        }
        const parsed = body ? JSON.parse(body) : undefined;
        const method = parsed?.method;
        const sessionId = String(req.headers['mcp-session-id'] ?? '');
        let transport = sessionId ? streamableSessions.get(sessionId) : undefined;
        if (!transport || method === 'initialize') {
          transport = await newStreamableTransport();
        }
        if (method) state.methods.push(method);
        await transport.handleRequest(req, res, parsed);
        if (transport.sessionId) streamableSessions.set(transport.sessionId, transport);
        if (method === 'initialize') {
          state.initCompletedAt = Date.now();
          state.initCount += 1;
        }
        if (method === 'tools/list') {
          state.listCompletedAt = Date.now();
          state.listCount += 1;
        }
        if (method === 'tools/call') state.calls.push({ rpcCall: parsed?.params?.name });
        return;
      }
      if (url.pathname === '/sse' && req.method === 'GET') {
        const transport = new SSEServerTransport('/messages', res);
        sseSessions.set(transport.sessionId, transport);
        state.sseSessions += 1;
        await buildServer('fake-pkulaw-sse').connect(transport);
        req.on('close', () => sseSessions.delete(transport.sessionId));
        return;
      }
      if (url.pathname === '/messages' && req.method === 'POST') {
        const sessionId = url.searchParams.get('sessionId');
        const transport = sseSessions.get(sessionId);
        if (!transport) { res.writeHead(404); res.end('unknown session'); return; }
        let body = '';
        for await (const chunk of req) body += chunk;
        const parsed = body ? JSON.parse(body) : undefined;
        const method = parsed?.method;
        if (method) state.methods.push(method);
        await transport.handlePostMessage(req, res, parsed);
        if (method === 'initialize') state.initCompletedAt = Date.now();
        if (method === 'tools/list') state.listCompletedAt = Date.now();
        if (method === 'tools/call') state.calls.push({ rpcCall: parsed?.params?.name });
        return;
      }
      res.writeHead(404);
      res.end('not found');
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end(String(err));
      }
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    state,
    port,
    base: `http://127.0.0.1:${port}`,
    streamableUrl: `http://127.0.0.1:${port}/mcp`,
    sseUrl: `http://127.0.0.1:${port}/sse`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function writeFakeStdioServer(dir) {
  const scriptPath = join(dir, 'fake-stdio-mcp.mjs');
  writeFileSync(scriptPath, `
import { createRequire } from 'node:module';
import { McpServer } from ${JSON.stringify(sdkUrl('server/mcp.js'))};
import { StdioServerTransport } from ${JSON.stringify(sdkUrl('server/stdio.js'))};
const require = createRequire(${JSON.stringify(join(REPO_ROOT, 'runtime', 'package.json'))});
const { z } = require('zod');
const server = new McpServer({ name: 'fake-stdio', version: '1.0.0' });
server.registerTool('echo', { description: 'stdio 回声工具', inputSchema: { text: z.string() } }, async ({ text }) => ({
  content: [{ type: 'text', text: JSON.stringify({ transport: 'stdio', text }) }],
}));
await server.connect(new StdioServerTransport());
setInterval(() => {}, 30000);
`, 'utf8');
  return scriptPath;
}

const stdioScript = writeFakeStdioServer(TMP_ROOT);
const fakeHttp = await startFakeMcpHttp({ token: 'fake-mcp-token-0123456789', toolCount: 3 });
const slowFakeHttp = await startFakeMcpHttp({ token: 'slow-pkulaw-token-0123456789', toolCount: 3, delayMs: 500 });

// ===========================================================================
// B. config defaults / timeouts
// ===========================================================================
{
  const config = await imp('mcp/config.js');
  const provider = await imp('mcp/provider.js');
  const search = config.normalizeMcpSearch({});
  check('B1', '检索默认值：autoThresholdToolCount=24 / topKDefault=5 / topKMax=10 / minScore=0.15 / bm25=1.2,0.75',
    search.autoThresholdToolCount === 24 && search.topKDefault === 5 && search.topKMax === 10
    && search.minScore === 0.15 && search.bm25.k1 === 1.2 && search.bm25.b === 0.75,
    jsonOf(search));
  const clamped = config.normalizeMcpSearch({ topKDefault: 50, topKMax: 10 });
  check('B2', '配置归一：topKDefault>topKMax 钳制；非法 transport 抛错；缺 command/url 拒绝',
    clamped.topKDefault === 10
    && (() => { try { config.normalizeMcpServer('x', { transport: 'bogus' }); return false; } catch { return true; } })()
    && (() => { try { config.normalizeMcpServer('x', { transport: 'stdio' }); return false; } catch { return true; } })()
    && (() => { try { config.normalizeMcpServer('x', { transport: 'streamable-http' }); return false; } catch { return true; } })(),
    '');
  const stdioTimeout = provider.serverWithStartupTimeout({
    enabled: true, transport: 'stdio', command: 'x', args: [], headers: {}, env: {},
    trustScope: 'workspace', trustedWorkspaceRoots: [], timeoutMs: 5_000,
  });
  const httpTimeout = provider.serverWithStartupTimeout({
    enabled: true, transport: 'streamable-http', url: 'http://127.0.0.1:1/mcp', args: [], headers: {}, env: {},
    trustScope: 'workspace', trustedWorkspaceRoots: [], timeoutMs: 120_000,
  });
  check('B3', '启动超时：MCP_STARTUP_TIMEOUT=30s / STDIO=60s（且大配置值被尊重/网络档封顶）',
    provider.MCP_STARTUP_TIMEOUT_MS === 30_000 && provider.STDIO_STARTUP_TIMEOUT_MS === 60_000
    && stdioTimeout.timeoutMs === 60_000 && httpTimeout.timeoutMs === 30_000,
    jsonOf({ stdio: stdioTimeout.timeoutMs, http: httpTimeout.timeoutMs }));
}

// ===========================================================================
// C. three official-SDK transports
// ===========================================================================
{
  const { McpToolProvider } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  const providerConfig = config.parseMcpConfig({
    enabled: true,
    servers: {
      'src-stdio': { transport: 'stdio', command: process.execPath, args: [stdioScript], timeoutMs: 60_000 },
      'src-sse': {
        transport: 'sse',
        url: slowFakeHttp.sseUrl,
        headers: { Authorization: `Bearer ${slowFakeHttp.state.token}` },
        timeoutMs: 10_000,
      },
      'src-http': {
        transport: 'streamable-http',
        url: fakeHttp.streamableUrl,
        headers: { Authorization: `Bearer ${fakeHttp.state.token}` },
        timeoutMs: 10_000,
      },
    },
  });
  const provider = new McpToolProvider({ config: providerConfig });
  await provider.startInitialization();
  const snapshot = provider.snapshot();
  check('C1', '官方 SDK 三 transport 全连通（stdio/SSE/streamable-http）',
    snapshot.connectedServers === 3 && snapshot.toolCount === 7
    && snapshot.servers.every((server) => server.status === 'connected'),
    jsonOf({ connected: snapshot.connectedServers, tools: snapshot.toolCount, servers: snapshot.servers }));
  const stdioCall = await provider.callTool('src-stdio/echo', { text: 'hi' });
  const sseCall = await provider.callTool('src-sse/search_law', { query: '借贷' });
  const httpCall = await provider.callTool('src-http/get_case', { query: '合同' });
  check('C2', '三 transport 的 callTool 实跑返回 content（stdio/SSE/HTTP 各一档）',
    jsonOf(stdioCall).includes('transport') && jsonOf(stdioCall).includes('stdio')
    && jsonOf(sseCall).includes('民法典')
    && jsonOf(httpCall).includes('指导案例第1号'),
    jsonOf({ stdio: jsonOf(stdioCall).slice(0, 80), sse: jsonOf(sseCall).slice(0, 80), http: jsonOf(httpCall).slice(0, 80) }));
  // named allow-list sync: catalog names are exact-allow-listed after settle
  const allow = await imp('server/tool-allowlist.js');
  check('C3', '动态工具名同步进 delegate 具名放行表（无前缀猜测；坏前缀仍拒）',
    allow.isAllowedToolId('juscite-gui_mcp_src_http_search_law') === true
    && allow.isAllowedToolId('mcp_src_http_search_law') === true
    && allow.isAllowedToolId('evil_mcp_src_http_search_law') === false
    && allow.isAllowedToolId('pkulaw-search') === false,
    '');
  check('C4', 'catalog policy 接 B2 审批门：readOnly→auto（asking 下不 park）/ openWorld→on-request（park）',
    allow.toolPolicyFace('juscite-gui_mcp_src_http_search_law', 'on-request') === 'whitelist-fallback'
    && allow.toolPolicyFace('juscite-gui_mcp_src_http_get_case', 'on-request') === 'approval-gate'
    && allow.toolPolicyFace('juscite-gui_mcp_src_http_get_case', 'auto') === 'whitelist-fallback',
    jsonOf({
      readOnly: allow.toolPolicyFace('juscite-gui_mcp_src_http_search_law', 'on-request'),
      openWorld: allow.toolPolicyFace('juscite-gui_mcp_src_http_get_case', 'on-request'),
    }));
  await provider.close();
}

// ===========================================================================
// D. 250ms async registration + unref
// ===========================================================================
{
  const { McpToolProvider, scheduleMcpInitialization, MCP_REGISTRATION_DELAY_MS } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  const provider = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: {
        'src-http': {
          transport: 'streamable-http',
          url: fakeHttp.streamableUrl,
          headers: { Authorization: `Bearer ${fakeHttp.state.token}` },
          timeoutMs: 5_000,
        },
      },
    }),
  });
  const beforeLists = fakeHttp.state.listCount;
  const scheduleStart = Date.now();
  const timer = scheduleMcpInitialization(provider);
  const scheduleElapsed = Date.now() - scheduleStart;
  const immediatelyInitialized = provider.isInitialized();
  const listsRightAway = fakeHttp.state.listCount;
  await sleep(600);
  const afterLists = fakeHttp.state.listCount;
  check('D1', '250ms 异步注册：调度立即返回、未同步连接、定时器后完成初始化',
    MCP_REGISTRATION_DELAY_MS === 250 && scheduleElapsed < 40
    && immediatelyInitialized === false && listsRightAway === beforeLists
    && provider.isInitialized() === true && afterLists > beforeLists,
    jsonOf({ scheduleElapsed, immediatelyInitialized, listsRightAway, beforeLists, afterLists, initialized: provider.isInitialized() }));
  clearTimeout(timer);
  await provider.close();

  // unref: a child that only schedules must exit before the 60s connect window.
  const childScript = join(TMP_ROOT, 'unref-child.mjs');
  writeFileSync(childScript, `
import net from 'node:net';
import { McpToolProvider, scheduleMcpInitialization } from ${JSON.stringify(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'mcp', 'provider.js')).href)};
const hang = net.createServer(() => {});
await new Promise((resolve) => hang.listen(0, '127.0.0.1', resolve));
hang.unref();
const port = hang.address().port;
const provider = new McpToolProvider({
  config: {
    enabled: true,
    servers: {
      'pkulaw-hang': {
        enabled: true, transport: 'streamable-http', url: 'http://127.0.0.1:' + port + '/mcp',
        headers: {}, env: {}, args: [], trustScope: 'workspace', trustedWorkspaceRoots: [], timeoutMs: 60000,
      },
    },
    search: { enabled: true, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15, bm25: { k1: 1.2, b: 0.75 } },
  },
});
scheduleMcpInitialization(provider);
process.stdout.write('SCHEDULED');
`, 'utf8');
  const child = spawn(process.execPath, [childScript], { stdio: ['ignore', 'pipe', 'pipe'] });
  let childOut = '';
  child.stdout.on('data', (chunk) => (childOut += String(chunk)));
  const exited = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 4_000);
    child.on('exit', () => { clearTimeout(timer); resolve(true); });
  });
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
  check('D2', 'setTimeout(...).unref() 实证：只调度不连接的子进程在定时器触发前正常退出',
    exited && childOut.includes('SCHEDULED'),
    `exited=${exited} out=${childOut.slice(0, 40)}`);
}

// ===========================================================================
// E. per-server Promise.allSettled isolation
// ===========================================================================
{
  const { McpToolProvider } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  const provider = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: {
        'src-good': {
          transport: 'streamable-http',
          url: fakeHttp.streamableUrl,
          headers: { Authorization: `Bearer ${fakeHttp.state.token}` },
          timeoutMs: 5_000,
        },
        'src-dead': { transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp', timeoutMs: 250 },
      },
    }),
  });
  let rejected = null;
  try {
    await provider.startInitialization();
  } catch (err) {
    rejected = String(err);
  }
  const snapshot = provider.snapshot();
  const dead = snapshot.servers.find((server) => server.id === 'src-dead');
  check('E1', 'per-server 失败隔离：Promise.allSettled 不抛、好源 connected、坏源具名 error',
    rejected === null && snapshot.connectedServers === 1
    && dead?.status === 'error' && typeof dead.lastError === 'string' && dead.lastError.length > 0,
    jsonOf({ rejected, connected: snapshot.connectedServers, dead }));
  await provider.close();

  const allBad = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: { 'src-dead': { transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp', timeoutMs: 200 } },
    }),
  });
  let allBadRejected = null;
  try { await allBad.startInitialization(); } catch (err) { allBadRejected = String(err); }
  check('E2', '全源失败同样不炸主流程（initialized=true，connected=0，诊断在案）',
    allBadRejected === null && allBad.isInitialized() === true && allBad.snapshot().connectedServers === 0,
    jsonOf(allBad.snapshot()));
  await allBad.close();

  // 401 diagnostics: the server echoes the Authorization value into its error
  // body; the provider must still keep it out of the diagnostic face.
  const rejectToken = 'leak-token-0123456789abcdef';
  const rejectHttp = await startFakeMcpHttp({ token: rejectToken, toolCount: 3, rejectAuth: true });
  const rejectProvider = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: {
        'pkulaw-reject': {
          transport: 'streamable-http',
          url: rejectHttp.streamableUrl,
          headers: { Authorization: `Bearer ${rejectToken}` },
          timeoutMs: 3_000,
        },
      },
    }),
  });
  await rejectProvider.startInitialization();
  const rejectFace = jsonOf(rejectProvider.snapshot());
  check('E3', '鉴权失败诊断脱敏：401 错误体回显的 token 不出现在 snapshot/lastError',
    rejectProvider.snapshot().connectedServers === 0
    && rejectFace.includes('error')
    && !rejectFace.includes(rejectToken),
    rejectFace.slice(0, 300));
  await rejectProvider.close();
  await rejectHttp.close();
}

// ===========================================================================
// F. pkulaw prompt linkage / 30s wait
// ===========================================================================
{
  const { McpToolProvider, shouldAwaitPkulawMcpInitialization, MCP_PKULAW_AWAIT_TIMEOUT_MS } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  const cfg = config.parseMcpConfig({
    enabled: true,
    servers: {
      'pkulaw-law': {
        transport: 'streamable-http',
        url: slowFakeHttp.streamableUrl,
        headers: { Authorization: `Bearer ${slowFakeHttp.state.token}` },
        timeoutMs: 10_000,
      },
      'yuandian-src': { transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp', timeoutMs: 200 },
    },
  });
  check('F1', 'prompt 门：四种关键词 × enabled pkulaw* server；无关键词/禁用/非 pkulaw server 均不等待',
    shouldAwaitPkulawMcpInitialization('请用北大法宝检索', cfg)
    && shouldAwaitPkulawMcpInitialization('PKULaw research', cfg)
    && shouldAwaitPkulawMcpInitialization('做一次法律调研', cfg)
    && shouldAwaitPkulawMcpInitialization('多源调研：民间借贷', cfg)
    && !shouldAwaitPkulawMcpInitialization('普通问答', cfg)
    && !shouldAwaitPkulawMcpInitialization('法律调研', { ...cfg, enabled: false })
    && MCP_PKULAW_AWAIT_TIMEOUT_MS === 30_000,
    '');

  const provider = new McpToolProvider({ config: cfg });
  const started = Date.now();
  const outcome = await provider.prepareForPrompt('请做北大法宝法律调研', 5_000);
  const waitElapsed = Date.now() - started;
  check('F2', '命中 prompt 时同步等待 pkulaw 初始化完成（慢源 500ms，上限内返回 ready）',
    outcome === 'ready' && waitElapsed >= 450 && provider.isInitialized(),
    jsonOf({ outcome, waitElapsed }));

  const skippedStart = Date.now();
  const skipped = await provider.prepareForPrompt('普通问题：明天天气', 5_000);
  check('F3', '非命中 prompt 零等待（<50ms skipped）',
    skipped === 'skipped' && Date.now() - skippedStart < 50,
    `skipped=${skipped}`);
  await provider.close();

  // timeout is bounded, never infinite
  const hangHttp = await startFakeMcpHttp({ token: 'fake-mcp-token-0123456789', toolCount: 3, delayMs: 2_000 });
  const hangConfig = config.parseMcpConfig({
    enabled: true,
    servers: {
      'pkulaw-hang': {
        transport: 'streamable-http',
        url: hangHttp.streamableUrl,
        headers: { Authorization: `Bearer ${hangHttp.state.token}` },
        timeoutMs: 30_000,
      },
    },
  });
  const hangProvider = new McpToolProvider({ config: hangConfig });
  const timeoutStart = Date.now();
  const timeoutOutcome = await hangProvider.waitForPkulawReady(120);
  const timeoutElapsed = Date.now() - timeoutStart;
  check('F4', '初始化未完成时等待有界：120ms 上限返回 timeout（默认常量 30s）',
    timeoutOutcome === 'timeout' && timeoutElapsed < 1_500,
    jsonOf({ timeoutOutcome, timeoutElapsed }));
  await hangProvider.close();
  await hangHttp.close();
}

// ===========================================================================
// G. BM25 catalog
// ===========================================================================
{
  const search = await imp('mcp/tool-search.js');
  const config = await imp('mcp/config.js');
  const base = config.normalizeMcpSearch({});
  const record = (name, description, annotations) => ({
    toolId: `srv/${name}`,
    serverId: 'srv',
    toolName: name,
    normalizedName: search.normalizeMcpToolName('srv', name),
    description,
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: '检索关键词' } }, required: ['query'] },
    annotations,
    policy: 'auto',
    transport: 'streamable-http',
    trustScope: 'workspace',
  });
  const records = [
    record('search_law', '法律法规检索：检索法律、行政法规与司法解释条文', { readOnlyHint: true }),
    record('get_case', '案例检索：裁判文书与典型案例', { openWorldHint: true }),
    record('weather', '天气预报：查询城市天气', { readOnlyHint: true }),
  ];
  const results = search.searchMcpTools(records, '法律法规检索', 5, base);
  check('G1', 'BM25 中文查询命中正确工具，结果过 minScore 且字段完整',
    results.length >= 1 && results[0].toolId === 'srv/search_law'
    && results.every((result) => result.score >= base.minScore && result.matchedKeywords.length > 0)
    && results[0].inputSummary.required.includes('query')
    && results[0].risk.readOnly === true,
    jsonOf(results));
  const filtered = search.searchMcpTools(records, '法律法规检索', 5, { ...base, minScore: 100 });
  check('G2', 'minScore 过滤生效（100 → 空结果）', filtered.length === 0, `results=${filtered.length}`);
  check('G3', 'topK 钳制：默认 5 / 上限 10 / 显式 99→10',
    search.clampTopK(undefined, base) === 5 && search.clampTopK(99, base) === 10 && search.clampTopK(2, base) === 2,
    jsonOf([search.clampTopK(undefined, base), search.clampTopK(99, base)]));
  check('G4', 'auto 阈值 24：23 不激活 / 24 激活；direct/search/disabled 语义',
    search.shouldUseMcpSearch(base, 23) === false
    && search.shouldUseMcpSearch(base, 24) === true
    && search.shouldUseMcpSearch({ ...base, mode: 'direct' }, 100) === false
    && search.shouldUseMcpSearch({ ...base, mode: 'search' }, 1) === true
    && search.shouldUseMcpSearch({ ...base, enabled: false }, 100) === false,
    '');
  check('G5', '元工具名与 normalizeMcpToolName 形：mcp_<server>_<tool>',
    search.MCP_PROXY_TOOL_NAMES.length === 4
    && search.normalizeMcpToolName('pkulaw-law-search', 'search_law') === 'mcp_pkulaw_law_search_search_law'
    && search.MCP_PROXY_TOOL_NAMES.includes(search.MCP_SEARCH_TOOL_NAME)
    && search.MCP_PROXY_TOOL_NAMES.includes(search.MCP_CALL_TOOL_NAME),
    '');

  // provider-level: 24-tool catalog activates search mode
  const { McpToolProvider } = await imp('mcp/provider.js');
  const bulkHttp = await startFakeMcpHttp({ token: 'bulk-token-0123456789abcdef', toolCount: 24 });
  const provider = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: {
        'bulk-src': {
          transport: 'streamable-http',
          url: bulkHttp.streamableUrl,
          headers: { Authorization: `Bearer ${bulkHttp.state.token}` },
          timeoutMs: 10_000,
        },
      },
      search: { enabled: true, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15 },
    }),
  });
  await provider.startInitialization();
  const diag = provider.snapshot();
  const found = provider.search('法律法规检索', undefined);
  check('G6', '24 工具 auto 激活：indexed=24 / advertised=4 元工具 / BM25 命中 search_law',
    diag.search.active === true && diag.search.indexedToolCount === 24 && diag.search.advertisedToolCount === 4
    && found.results.length >= 1 && found.results[0].toolName === 'search_law',
    jsonOf({ search: diag.search, top: found.results[0]?.toolId }));
  await provider.close();
  await bulkHttp.close();
}

// ===========================================================================
// H. research workflow prompt modes + primaryLegalSource guidance
// ===========================================================================
{
  const workflow = await imp('mcp/research-workflow.js');
  check('H1', '调研提示词模式：两种官方形态命中、普通问答不命中',
    workflow.isLegalResearchWorkflowPrompt('请对以下法律问题进行多源调研：民间借贷利率上限')
    && workflow.isLegalResearchWorkflowPrompt('最终报告必须作为最后一条独立回复')
    && !workflow.isLegalResearchWorkflowPrompt('帮我写一份合同'),
    '');
  const completeReport = [
    '# 结论',
    '民间借贷利率上限按 LPR 四倍确定。',
    '# 法律依据',
    '《最高人民法院关于审理民间借贷案件适用法律若干问题的规定》第二十五条。',
    '# 相关案例',
    '（2021）最高法民申XX号。',
    '# 分析与风险提示',
    '超过部分不受保护。',
    '# 来源',
    '北大法宝数据库。',
    '补充说明'.repeat(80),
  ].join('\n');
  check('H2', '调研规划 ≥3 编号项 + 成稿 ≥300 字/≥4 章节判定',
    workflow.isPublishedLegalResearchPlan('# 调研规划\n1. 检索规范\n2. 检索案例\n3. 归纳结论')
    && !workflow.isPublishedLegalResearchPlan('# 调研规划\n1. 单条')
    && workflow.isCompleteLegalResearchReport(completeReport)
    && !workflow.isCompleteLegalResearchReport('太短'),
    '');
  const advisory = workflow.legalResearchStageInstruction({ planPublished: false, reportComplete: false });
  check('H3', '调研阶段指引：规划约束 + 结论/法律依据/相关案例/分析/来源章节 + 局限标注',
    advisory.includes('<legal_research_advisory>') && advisory.includes('规划')
    && advisory.includes('结论') && advisory.includes('法律依据') && advisory.includes('相关案例')
    && advisory.includes('来源不足或工具失败时标注局限并继续'),
    '');
  const pk = workflow.primaryLegalSourceInstruction('pkulaw');
  const yd = workflow.primaryLegalSourceInstruction('yuandian');
  const wk = workflow.primaryLegalSourceInstruction('wk');
  check('H4', 'primaryLegalSource 指引：首选→失败换源→双败 web_search 并标注「未经权威数据库核实」',
    pk.includes('北大法宝(PKULaw)') && pk.includes('web_search') && pk.includes('未经权威数据库核实')
    && pk.includes('立即换用') && pk.includes('不要反复重试')
    && yd.includes('元典(Yuandian)') && wk.includes('威科先行(WK)'),
    pk.slice(0, 120));
}

// ===========================================================================
// I. full chain: spawned runtime + fake kernel + fake pkulaw + local MCP server
// ===========================================================================
function writeFakeKernel(dataDir) {
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  const script = String.raw`
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
try { fs.writeFileSync(path.join(process.cwd(), 'port.txt'), String(port)); } catch {}
const state = {
  prompts: [],
  requests: [],
  eventClients: 0,
  emitted: 0,
  toolIds: [
    'bash', 'edit', 'read', 'apply_patch', 'webfetch', 'pkulaw-search',
    'juscite-gui_create_goal', 'juscite-gui_user_input',
    'juscite-gui_mcp_pkulaw_law_search_search_law',
    'juscite-gui_mcp_pkulaw_law_search_get_case',
    'juscite-gui_mcp_pkulaw_law_search_auth_echo',
    'load_skill', 'compress_context',
  ],
};
const clients = new Set();
const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  state.requests.push(req.method + ' ' + req.url);
  if (req.url === '/global/health') return json(res, { healthy: true, version: 'b3-pkulaw-fake-kernel' });
  if (req.url === '/experimental/tool/ids') return json(res, state.toolIds);
  if (req.url === '/admin/state') return json(res, state);
  if (req.url === '/admin/emit' && req.method === 'POST') {
    let body = ''; req.on('data', (c) => body += c);
    req.on('end', () => {
      const payload = JSON.parse(body);
      for (const client of clients) client.write('data: ' + JSON.stringify(payload) + '\n\n');
      state.emitted += 1;
      json(res, { ok: true });
    });
    return;
  }
  if (req.url && req.url.includes('/event')) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': keepalive\n\n');
    clients.add(res);
    state.eventClients = clients.size;
    req.on('close', () => { clients.delete(res); state.eventClients = clients.size; });
    return;
  }
  if (req.method === 'POST') {
    let body = ''; req.on('data', (c) => body += c);
    req.on('end', () => {
      if (req.url && req.url.includes('/prompt_async')) {
        let parsed = null; try { parsed = body ? JSON.parse(body) : null; } catch {}
        state.prompts.push({ url: req.url, body: parsed, at: Date.now() });
      }
      // SDK 1.19.5 unwraps the HTTP body into data; a body-level data
      // wrapper would leave data.data.id and sessionCreate would abort.
      json(res, { id: 'ses_fake_1' });
    });
    return;
  }
  res.writeHead(404); res.end('{}');
}).listen(port, '127.0.0.1');
setInterval(() => {}, 30000);
`;
  writeFileSync(join(cfgDir, 'serve'), script, 'utf8');
  return { cfgDir };
}

function startLocalMcpServer(env) {
  const child = spawn(process.execPath, [join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js')], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  let stderr = '';
  const waiters = new Map();
  child.stdout.on('data', (chunk) => {
    buffer += String(chunk);
    for (;;) {
      const index = buffer.indexOf('\n');
      if (index < 0) break;
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (!line.trim()) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const waiter = waiters.get(message.id);
      if (waiter) {
        waiters.delete(message.id);
        waiter(message);
      }
    }
  });
  child.stderr.on('data', (chunk) => (stderr += String(chunk)));
  const rpc = (id, method, params) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`local MCP rpc timeout: ${method}`)), 20_000);
    waiters.set(id, (message) => { clearTimeout(timer); resolve(message); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const notify = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  return {
    child,
    rpc,
    notify,
    stderr: () => stderr,
    close: () => { try { child.kill('SIGKILL'); } catch { /* gone */ } },
  };
}

async function waitFor(fn, timeoutMs, label) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`timeout waiting for ${label} (${timeoutMs}ms)`);
}

{
  const full = await startFakeMcpHttp({ token: 'fullchain-user-token-0123456789', toolCount: 3, delayMs: 1_200 });
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b3-pkulaw-rt-'));
  cleanupPaths.push(dataDir);
  writeFakeKernel(dataDir);
  const mcpConfigPath = join(dataDir, 'mcp.json');
  writeFileSync(mcpConfigPath, JSON.stringify({
    enabled: true,
    primaryLegalSource: 'pkulaw',
    servers: {
      'pkulaw-law-search': {
        enabled: true,
        transport: 'streamable-http',
        url: full.streamableUrl,
        headers: { Authorization: `Bearer ${full.state.token}` },
        timeoutMs: 10_000,
      },
      'dead-source': {
        enabled: true,
        transport: 'streamable-http',
        url: 'http://127.0.0.1:9/mcp',
        timeoutMs: 250,
      },
    },
    search: { enabled: true, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15 },
  }, null, 2), 'utf8');

  const port = 18941;
  let rt = spawnRt({
    port,
    dataDir,
    extraEnv: {
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-b3-pkulaw-key',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_MCP_CONFIG: mcpConfigPath,
      // B4-2/D3 isolation: the pkulaw chain under test needs the STATIC tool
      // face; a machine's user skills declaring allowedTools would legitimately
      // narrow it (probe-b4-d3-toolface owns that face)
      JUSCITE_SKILLS: 'off',
    },
  });
  if (!(await waitReady(rt, 12_000))) {
    cleanupRt(rt);
    await sleep(3_000); // port-conflict discipline: wait 3s, retry once
    rt = spawnRt({
      port,
      dataDir,
      extraEnv: {
        JUSCITE_DELEGATE: 'opencode',
        JUSCITE_API_KEY: 'synthetic-b3-pkulaw-key',
        JUSCITE_OPENCODE_BIN: process.execPath,
        JUSCITE_MCP_CONFIG: mcpConfigPath,
        JUSCITE_SKILLS: 'off',
      },
    });
    if (!(await waitReady(rt, 12_000))) {
      throw new Error(`runtime not ready on ${port}: ${rt.stderr.slice(-400)}`);
    }
  }
  const runtimeReadyAt = Date.now();
  let localMcp;
  try {
    // create the research turn IMMEDIATELY (before the 250ms timer fires) so
    // the 30s prompt linkage has to wait for the slow fake source
    const thread = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'b3 pkulaw' } });
    const threadId = thread.json?.id;
    const turn = await req(rt, `/v1/threads/${threadId}/turns`, {
      method: 'POST',
      body: { prompt: '请对以下法律问题进行多源调研：民间借贷利率上限的相关规定' },
    });
    check('I1', 'opencode delegate 调研 turn 受理（POST 200/running）', turn.status === 200 && typeof turn.json?.turnId === 'string', `${turn.status}`);

    // The fake kernel port is dynamic (spawned by the sidecar); it publishes
    // port.txt into its cwd (the sidecar config dir).
    const kernelPort = await waitFor(async () => {
      try {
        const contents = readFileSync(join(dataDir, 'opencode-runtime', 'config', 'port.txt'), 'utf8').trim();
        return contents ? Number(contents) : null;
      } catch {
        return null;
      }
    }, 15_000, 'fake kernel port file');
    const kernelBase = `http://127.0.0.1:${kernelPort}`;

    // Start both observations in parallel: catalog readiness and the kernel
    // prompt receipt (the prompt is gated by the provider's 30s wait).
    const catalogPromise = waitFor(async () => {
      const response = await req(rt, '/v1/runtime/mcp/catalog');
      return response.status === 200 && response.json?.initialized === true && response.json?.tools?.length >= 3
        ? { at: Date.now(), catalog: response.json }
        : null;
    }, 25_000, 'mcp catalog ready');
    await waitFor(async () => {
      const response = await fetch(`${kernelBase}/admin/state`).then((r) => r.json()).catch(() => null);
      return response?.eventClients > 0;
    }, 15_000, 'kernel event pump');
    let promptRecord;
    try {
      promptRecord = await waitFor(async () => {
        const response = await fetch(`${kernelBase}/admin/state`).then((r) => r.json()).catch(() => null);
        return response?.prompts?.length ? response.prompts[0] : null;
      }, 25_000, 'kernel prompt');
    } catch (err) {
      const state = await fetch(`${kernelBase}/admin/state`).then((r) => r.text()).catch((e) => String(e));
      throw new Error(`${err.message}\nrt.stderr=${rt.stderr.slice(-2500)}\nkernel=${state.slice(0, 2500)}\nfake=${jsonOf(full.state).slice(0, 1200)}`);
    }
    const promptAt = promptRecord.at;
    const promptText = promptRecord.body?.parts?.map((part) => part.text ?? '').join('') ?? '';
    const restricted = promptRecord.body?.tools ?? {};
    const { at: catalogReadyAt, catalog } = await catalogPromise;

    check('I2', '调研 prompt 等待 pkulaw 初始化：prompt 晚于慢源 tools/list 完成（≥1s 延迟实证）',
      promptAt - runtimeReadyAt >= 1_000 && promptAt >= full.state.listCompletedAt,
      jsonOf({ runtimeReadyAt, listCompletedAt: full.state.listCompletedAt, catalogReadyAt, promptAt, delta: promptAt - runtimeReadyAt }));

    check('I3', '调研工作流 advisory 注入 kernel prompt（用户原文保留）',
      promptText.includes('请对以下法律问题进行多源调研')
      && promptText.includes('<legal_research_advisory>')
      && promptText.includes('法律依据'),
      promptText.slice(0, 180));

    check('I4', 'delegate 白名单同步放行动态外部工具（具名），内置/前缀猜测仍拒',
      restricted['juscite-gui_mcp_pkulaw_law_search_search_law'] === true
      && restricted['juscite-gui_mcp_pkulaw_law_search_auth_echo'] === true
      && restricted['bash'] === false
      && restricted['pkulaw-search'] === false,
      jsonOf(restricted));

    check('I5', 'capabilities.mcp 计数合并：configured=3 / connected=2 / search 面真实',
      await (async () => {
        const info = await waitFor(async () => {
          const response = await req(rt, '/v1/runtime/info');
          const mcp = response.json?.capabilities?.mcp;
          return mcp?.configuredServers === 3 && mcp?.connectedServers === 2 ? mcp : null;
        }, 15_000, 'capabilities.mcp');
        return info.search?.enabled === true && info.search?.indexedToolCount === 3;
      })(),
      '');

    const catalogText = jsonOf(catalog);
    const diagnosticsText = jsonOf((await req(rt, '/v1/runtime/tools')).json);
    check('I6', 'catalog/诊断脱敏：3 个工具在案，token 不出现在 catalog 或 /v1/runtime/tools',
      catalog?.tools?.some((tool) => tool.toolId === 'pkulaw-law-search/search_law')
      && !catalogText.includes(full.state.token)
      && !diagnosticsText.includes(full.state.token)
      && !rt.stderr.includes(full.state.token),
      `catalogTools=${catalog?.tools?.length ?? 0}`);

    check('I7', 'AGENTS.md 载入 primaryLegalSource 指引（北大法宝首选 + web_search + 未经权威数据库核实）',
      await (async () => {
        const agents = readFileSync(join(dataDir, 'opencode-runtime', 'config', 'AGENTS.md'), 'utf8');
        return agents.includes('北大法宝(PKULaw)') && agents.includes('web_search') && agents.includes('未经权威数据库核实');
      })(),
      '');

    // ---- local MCP server: dynamic tools + proxied call ----
    localMcp = startLocalMcpServer({ JUSCITE_RUNTIME_URL: rt.base, JUSCITE_RUNTIME_TOKEN: rt.token });
    const init = await localMcp.rpc(1, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'probe-b3-pkulaw', version: '1.0.0' },
    });
    localMcp.notify('notifications/initialized');
    const listed = await localMcp.rpc(2, 'tools/list', {});
    const names = (listed.result?.tools ?? []).map((tool) => tool.name);
    check('I8', '本地 MCP server tools/list 透出外部工具（direct 模式低阈值，无 BM25 元工具）',
      Boolean(init.result?.serverInfo)
      && names.includes('mcp_pkulaw_law_search_search_law')
      && names.includes('mcp_pkulaw_law_search_auth_echo')
      && names.includes('load_skill')
      && !names.includes('mcp_search'),
      jsonOf(names));

    // record the kernel tool-part sighting (thread affinity for the MCP call)
    const emitToolPart = (tool, partId) => fetch(`${kernelBase}/admin/emit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'message.part.updated',
        properties: {
          sessionID: 'ses_fake_1',
          part: { id: partId, type: 'tool', tool, state: { status: 'running', input: {} } },
        },
      }),
    });
    await emitToolPart('juscite-gui_mcp_pkulaw_law_search_search_law', 'part_search_law');
    await sleep(400);
    const callSearch = await localMcp.rpc(3, 'tools/call', {
      name: 'mcp_pkulaw_law_search_search_law',
      arguments: { query: '民间借贷利率' },
    });
    const searchText = jsonOf(callSearch.result);
    check('I9', '本地 MCP server tools/call 经 runtime 审批门真实调用外部工具（search_law）',
      callSearch.result?.isError !== true
      && searchText.includes('search_law')
      && searchText.includes('民法典'),
      searchText.slice(0, 220));

    await emitToolPart('juscite-gui_mcp_pkulaw_law_search_auth_echo', 'part_auth_echo');
    await sleep(400);
    const callAuth = await localMcp.rpc(4, 'tools/call', {
      name: 'mcp_pkulaw_law_search_auth_echo',
      arguments: {},
    });
    const authText = jsonOf(callAuth.result);
    check('I10', '工具输出脱敏：fake auth_echo 返回的 Bearer token 被 [redacted]（token 不落模型输出）',
      authText.includes('[redacted]') && !authText.includes(full.state.token),
      authText.slice(0, 200));

    // direct internal face call also passes the gate + redaction
    const directCall = await req(rt, '/v1/runtime/mcp/call', {
      method: 'POST',
      body: { toolId: 'pkulaw-law-search/auth_echo', arguments: {}, threadId },
    });
    check('I11', 'runtime /v1/runtime/mcp/call 直连：审批门放行（auto）+ 结果脱敏',
      directCall.status === 200 && directCall.json?.isError !== true
      && !directCall.text.includes(full.state.token)
      && directCall.text.includes('[redacted]'),
      directCall.text.slice(0, 200));

    const dead = (await req(rt, '/v1/runtime/mcp/catalog')).json?.servers?.find((server) => server.id === 'dead-source');
    check('I12', '坏源隔离在 capabilities 面如实：dead-source status=error，runtime 主流程存活',
      dead?.status === 'error' && Boolean(dead?.lastError),
      jsonOf(dead));

    // BM25 catalog surface: catalog carries search params + tool descriptors
    check('I13', 'catalog 面携带 BM25 参数与工具形状（topK/minScore/policy/transport）',
      catalog?.search?.topKDefault === 5 && catalog?.search?.topKMax === 10 && catalog?.search?.minScore === 0.15
      && catalog.tools.every((tool) => typeof tool.normalizedName === 'string' && typeof tool.policy === 'string')
      && catalog.tools.some((tool) => tool.annotations?.readOnlyHint === true),
      jsonOf(catalog?.search));

    // ---- I3b (B3-5/B5⑥ 2026-11-16): the ECHO face end to end ----
    // The kernel seeds the assistant text part with the message text it
    // RECEIVED (= the augmented promptText). The seed guard must compare
    // against that kernel-facing text (LiveTurn.seedPrompt) - a guard against
    // the raw user prompt fails here and the whole advisory block ships as
    // the assistant reply. Drive the real spawned delegate over the fake
    // kernel's /admin/emit pump and assert the ledger face. Runs LAST in this
    // section: the finish broadcast converges every live entry on this fake
    // kernel session, so I9-I11 (which need a running turn) must precede it.
    {
      const emit = async (payload) => {
        const r = await fetch(`${kernelBase}/admin/emit`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        return r.status;
      };
      await emit({ type: 'message.part.updated', properties: { part: { id: 'part_i3b_echo', type: 'text', text: promptText } } });
      await sleep(200);
      await emit({ type: 'message.part.updated', properties: { part: { id: 'part_i3b_reply', type: 'text', text: '调研回复正文（I3b）', time: { end: 1 } } } });
      await emit({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'msg_i3b', finish: 'stop' } } });
      const detailI3b = await waitFor(async () => {
        const r = await req(rt, `/v1/threads/${threadId}`);
        const t = r.json?.turns?.[0];
        return t?.status === 'completed' ? r.json : null;
      }, 10_000, 'I3b turn convergence');
      const textItems = (detailI3b?.turns?.[0]?.items ?? []).filter((i) => i.kind === 'assistant_text');
      check('I3b', '回显面端到端：增广 seed（内核实收全文）被守卫置空，assistant_text 只含真回复、advisory 全文不落库',
        Array.isArray(textItems) && textItems.length === 1 && textItems[0].text === '调研回复正文（I3b）'
          && !JSON.stringify(textItems).includes('legal_research_advisory'),
        JSON.stringify((textItems ?? []).map((i) => (i.text ?? '').slice(0, 80))));
    }
  } finally {
    localMcp?.close();
    cleanupRt(rt);
    await full.close();
  }
}

await slowFakeHttp.close();
await fakeHttp.close();

process.exit(finish('probe-b3-pkulaw'));
