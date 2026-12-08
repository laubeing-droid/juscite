#!/usr/bin/env node
/**
 * probe-m21-outbound-gate — M21 离线闸出站穷举放行门（深水区轨道A批6·末站；
 * port-plan §5.3 M21 风险行「穷举出站调用点，漏一处即穿透」+ §9.2 M21 行
 * 「出站点全量过闸接线具名落 B7 收口」的本批消账）。
 *
 * 出站点清单（正本 = runtime/src/modules/airplane-gate.ts 头注 O1-O8；
 * 本探针断言其中 runtime 可机检面）：
 *   O1 law-library 远端更新链   ✅ 批6 M08 残余批（probe-m08-search-facets 离线 403 在案）
 *   O2 settings 远端模型探测     ✅ C3 乙批（probe-c3-settings）
 *   O3 support 工单/上传出口    ✅ C3 甲批（probe-c3-support）
 *   O4 mcp/provider 远程连接原语 ✅ 本批（B 组进程内逐点 + C 组 spawn 全链）；
 *      批5 mcp-center 三方插件远程槽位（登记面零 fetch 零 spawn）go-live 唯一
 *      连接点 = 本原语 → E 组覆盖面断言
 *   O5 knowledge 外部法源检索（juscite-gui 执行器 stdio 进程）✅ 本批（D 组）
 *   O6 应用级更新 = 壳侧 host.updater（壳自持，非 runtime 面）
 *   O7 遥测 = 代码实测零出站点（airplane-gate.ts 头注 grep 实证）
 *   O8 weixin iLink = 【批6-04（issue #18）退役注记：原 M15 juscite.weixin.link
 *      （transport 缺省未注入 503 fail-closed，probe-c3-weixin）随 E5 圈定砍
 *      退役（issue #7 评论 7046307247），该出站面不复存在；微信场景走生态
 *      iLink 插件承接，出站闸联动属插件宿主装配责任。】
 *
 * 断言：
 *   A. 过闸原语：离线 assertOutboundAllowed → policy_blocked 具名（message
 *      具名到 domain）；在线放行。
 *   B. O4 进程内逐点（stub clientFactory，三 transport：streamable-http /
 *      sse / stdio）——闸开=逐点放行记录（建连结算 lastConnectedAt + 每点
 *      factory 恰一次 + 目录落位）；闸关=逐点具名拒绝（connectOne 全候选
 *      零 factory 调用 + diagnostics.lastError 具名到 mcp:<id>:<transport>；
 *      refreshCatalog 重列具名拒绝；callTool 具名拒绝且零重连出站）；恢复
 *      在线=callTool/refresh 放行。
 *   C. O4 spawn 全链（HEAD 构建直跑 serve-entry + 官方 SDK 假 streamable-http
 *      server，真实装配态 over wire）：闸开 → catalog connected（放行记录）；
 *      POST airplane state ON → POST mcp/refresh → catalog lastError 具名；
 *      mcp/call → 503 provider_unavailable 具名；恢复在线 → mcp/call 真执行
 *      （假 server calls 计数 = 放行记录）。
 *   D. O5 spawn 全链（真 mcp-server.js stdio 进程 + 真 runtime 闸状态面）：
 *      闸关 → knowledge_legal_external_sources isError 具名 policy_blocked
 *      （flk.npc.gov.cn，零 NPC 出网）；闸开 → 放行（records[]+summary 指导语，
 *      既有 fail-soft 语义）。
 *   E. 批5 mcp-center 三方插件远程槽位覆盖面：REMOTE_SLOT_MAP 4 键 + 4 插件
 *      urlTemplate 全部 http(s) 远程（qcc/pkulaw/yuandian/tyc，批6-03 补录）→
 *      go-live 连接点 = B/C 组已过闸的
 *      sse/streamable-http 原语（登记面本体零出站，probe-c3-mcp-center 82
 *      checks 在案）。
 *
 * 口径：零模型额度、零真实外网依赖（假 MCP server 全本地；O5 闸开态的 NPC
 * 检索允许失败——fail-soft 形状断言与网络无关）；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-m21-outbound-gate.mjs   （全绿 exit 0；破线 exit 1）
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
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, ensureAbiCompatibleNode, seedFakeKernel } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const sdkUrl = (rel) => pathToFileURL(join(RT, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', rel)).href;
const requireRuntime = createRequire(join(RT, 'package.json'));

const TMP_ROOT = mkdtempSync(join(tmpdir(), 'juscite-m21-outbound-'));
process.on('exit', () => { try { rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { /* disposable */ } });

const jsonOf = (value) => { try { return JSON.stringify(value); } catch { return String(value); } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建（同 probe-c3-airplane 形态）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-m21-outbound-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  process.exit(finish('probe-m21-outbound-gate'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch { /* disposable */ } });

const { AIRPLANE_MODULE_NAME, createAirplaneGateModule } = await imp('modules/airplane-gate.js');
const { RuntimeApiError } = await imp('contract/types.js');
const { McpToolProvider } = await imp('mcp/provider.js');

// ---------------------------------------------------------------------------
// 2) 过闸原语（进程内；audit/state 细节归 probe-c3-airplane）
// ---------------------------------------------------------------------------
console.log('== 2) gate primitive ==');
const airplane = createAirplaneGateModule({ dbPath: join(TMP_ROOT, `${AIRPLANE_MODULE_NAME}.db`) });
const store = airplane.store;
{
  store.set({ enabled: true, reason: 'm21 probe' });
  let denied = null;
  try { store.assertOutboundAllowed('mcp:probe:x'); } catch (err) { denied = err; }
  check('gate/offline-named', '离线 assertOutboundAllowed → policy_blocked 具名（message 具名到 domain）',
    denied instanceof RuntimeApiError && denied.code === 'policy_blocked' && String(denied.message).includes('mcp:probe:x'),
    jsonOf({ code: denied?.code, message: denied?.message }));
  store.set({ enabled: false });
  let allowed = false;
  try { allowed = store.assertOutboundAllowed('mcp:probe:x').allowed === true; } catch { /* unreachable */ }
  check('gate/online-allow', '在线 assertOutboundAllowed → {allowed:true}（开关可逆）', allowed, jsonOf({ allowed }));
}

// 生产装配同款闭链（http-server.ts 装配段形状）
const gateClosure = (domain) => store.assertOutboundAllowed(domain);

const stubClient = (serverId, log) => ({
  listTools: async () => {
    log.lists.push(serverId);
    return { tools: [{ name: 'probe_tool', description: 'm21 gate probe tool', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] };
  },
  callTool: async (params) => {
    log.calls.push({ serverId, name: params.name });
    return { content: [{ type: 'text', text: JSON.stringify({ ok: true, serverId, echoed: params.name }) }] };
  },
  close: async () => { log.closes.push(serverId); },
});

const SERVER_IDS = { http: 'out-http', sse: 'out-sse', stdio: 'out-stdio' };
const providerConfig = (urls) => ({
  enabled: true,
  servers: {
    [SERVER_IDS.http]: { enabled: true, transport: 'streamable-http', url: urls.http, headers: {}, env: {}, args: [], timeoutMs: 5000 },
    [SERVER_IDS.sse]: { enabled: true, transport: 'sse', url: urls.sse, headers: {}, env: {}, args: [], timeoutMs: 5000 },
    [SERVER_IDS.stdio]: { enabled: true, transport: 'stdio', command: 'node', args: ['nonexistent-m21-stub.js'], headers: {}, env: {}, timeoutMs: 5000 },
  },
  primaryLegalSource: 'pkulaw',
  search: { enabled: false, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15 },
});

// ---------------------------------------------------------------------------
// 3) O4 闸关态建连：全候选零出站（新 provider 实例，离线先置）
// ---------------------------------------------------------------------------
console.log('== 3) O4 offline connect: zero outbound per point ==');
const offlineLog = { lists: [], calls: [], closes: [] };
{
  store.set({ enabled: true, reason: 'offline-connect phase' });
  const provider = new McpToolProvider({
    config: providerConfig({ http: 'http://127.0.0.1:1/mcp', sse: 'http://127.0.0.1:1/sse' }),
    clientFactory: async (serverId) => stubClient(serverId, offlineLog),
    assertOutbound: gateClosure,
  });
  await provider.startInitialization();
  await sleep(50);
  const snap = provider.snapshot();
  const byId = Object.fromEntries(snap.servers.map((s) => [s.id, s]));
  check('o4/offline-zero-factory', '闸关建连：三 transport（streamable-http/sse/stdio）factory 全程零调用（出站未发生）',
    offlineLog.lists.length === 0 && offlineLog.calls.length === 0 && offlineLog.closes.length === 0,
    jsonOf({ lists: offlineLog.lists.length, calls: offlineLog.calls.length }));
  check('o4/offline-named-http', '闸关 streamable-http 点：status=error + lastError 具名到 mcp:out-http:streamable-http',
    byId[SERVER_IDS.http]?.status === 'error' && String(byId[SERVER_IDS.http]?.lastError).includes(`airplane mode: outbound blocked (mcp:${SERVER_IDS.http}:streamable-http)`),
    jsonOf(byId[SERVER_IDS.http]));
  check('o4/offline-named-sse', '闸关 sse 点：status=error + lastError 具名到 mcp:out-sse:sse',
    byId[SERVER_IDS.sse]?.status === 'error' && String(byId[SERVER_IDS.sse]?.lastError).includes(`airplane mode: outbound blocked (mcp:${SERVER_IDS.sse}:sse)`),
    jsonOf(byId[SERVER_IDS.sse]));
  check('o4/offline-named-stdio', '闸关 stdio 点：status=error + lastError 具名到 mcp:out-stdio:stdio（spawn 未发生）',
    byId[SERVER_IDS.stdio]?.status === 'error' && String(byId[SERVER_IDS.stdio]?.lastError).includes(`airplane mode: outbound blocked (mcp:${SERVER_IDS.stdio}:stdio)`),
    jsonOf(byId[SERVER_IDS.stdio]));
  await provider.close();
}

// ---------------------------------------------------------------------------
// 4) O4 闸开态：逐点放行记录 + 闸关后逐点具名拒绝（重列/调用/重连零出站）
// ---------------------------------------------------------------------------
console.log('== 4) O4 online pass records -> offline named denies on live connections ==');
const log = { lists: [], calls: [], closes: [] };
let provider;
{
  store.set({ enabled: false });
  provider = new McpToolProvider({
    config: providerConfig({ http: 'http://127.0.0.1:1/mcp', sse: 'http://127.0.0.1:1/sse' }),
    clientFactory: async (serverId) => stubClient(serverId, log),
    assertOutbound: gateClosure,
  });
  await provider.startInitialization();
  await sleep(50);
  const snap = provider.snapshot();
  const byId = Object.fromEntries(snap.servers.map((s) => [s.id, s]));
  const allConnected = Object.values(SERVER_IDS).every((id) => byId[id]?.status === 'connected' && typeof byId[id]?.lastConnectedAt === 'string');
  check('o4/online-settled', '闸开建连：三 transport 全部结算 connected + lastConnectedAt（逐点放行记录）', allConnected, jsonOf(byId));
  check('o4/online-per-point', '闸开放行记录逐点：每 transport factory 恰一次（三目录落位，tools 共 3）',
    Object.values(SERVER_IDS).every((id) => log.lists.filter((x) => x === id).length === 1) && provider.recordsSnapshot().length === 3,
    jsonOf({ lists: log.lists, records: provider.recordsSnapshot().length }));

  // 闸关：重列出站具名拒绝（已连 transport 的 listTools 也是出站）
  store.set({ enabled: true, reason: 'offline-refresh phase' });
  await provider.refreshCatalog();
  const afterRefresh = Object.fromEntries(provider.snapshot().servers.map((s) => [s.id, s]));
  check('o4/offline-refresh-named', '闸关重列：refreshCatalog 对已连 server 具名拒绝（lastError 具名 mcp:<id>:<transport>，目录不静默沿用假成功）',
    Object.values(SERVER_IDS).every((id) => String(afterRefresh[id]?.lastError).includes('airplane mode: outbound blocked')),
    jsonOf(Object.values(SERVER_IDS).map((id) => ({ id, lastError: afterRefresh[id]?.lastError }))));

  // 闸关：callTool 具名拒绝 + 零重连出站（factory 计数不涨）
  const listsBefore = log.lists.length;
  let callErr = null;
  try { await provider.callTool(`${SERVER_IDS.http}/probe_tool`, { query: 'x' }); } catch (err) { callErr = err; }
  check('o4/offline-calltool-named', '闸关调用：callTool → 具名拒绝（message 含 airplane mode: outbound blocked (mcp:out-http:streamable-http)）',
    callErr instanceof Error && String(callErr.message).includes(`airplane mode: outbound blocked (mcp:${SERVER_IDS.http}:streamable-http)`),
    jsonOf({ message: callErr?.message }));
  check('o4/offline-no-reconnect', '闸关调用：重连路径同样被闸（factory 零新增出站，调用计数零）',
    log.lists.length === listsBefore && log.calls.length === 0, jsonOf({ lists: log.lists.length, calls: log.calls.length }));

  // 恢复在线：调用与重列放行（stub 真执行 = 放行记录）
  store.set({ enabled: false });
  const callsAfterDeny = log.calls.length;
  const callResult = await provider.callTool(`${SERVER_IDS.http}/probe_tool`, { query: 'x' });
  const callOk = log.calls.length === callsAfterDeny + 1 && jsonOf(callResult).includes('probe_tool');
  const refresh = await provider.refreshCatalog();
  check('o4/restore-call-refresh', '恢复在线：callTool 真执行（stub 收到调用 = 放行记录）+ refreshCatalog 放行（totalIndexed=3）',
    callOk && refresh.totalIndexed === 3, jsonOf({ callOk, refresh }));

  // 未接线放行（进程内探针既有形态）：两段式 setter 语义——undefined 闭链后
  // 闸关也不拦（stub 真执行 = 放行），回接闭链后闸关恢复具名拒绝
  provider.setAssertOutbound(undefined);
  store.set({ enabled: true, reason: 'unwired phase' });
  const callsBeforeUnwired = log.calls.length;
  const unwiredResult = await provider.callTool(`${SERVER_IDS.http}/probe_tool`, { query: 'unwired' });
  const unwiredOk = log.calls.length === callsBeforeUnwired + 1 && jsonOf(unwiredResult).includes('probe_tool');
  provider.setAssertOutbound(gateClosure);
  let reGatedErr = null;
  try { await provider.callTool(`${SERVER_IDS.http}/probe_tool`, { query: 'regated' }); } catch (err) { reGatedErr = err; }
  check('o4/unwired-allow-restore', '两段式 setter：undefined=未接线放行（闸关仍真执行）；回接闭链后闸关恢复具名拒绝',
    unwiredOk && reGatedErr instanceof Error && String(reGatedErr.message).includes('airplane mode: outbound blocked'),
    jsonOf({ unwiredOk, regated: reGatedErr?.message }));
  store.set({ enabled: false });
  await provider.close();
}

// ---------------------------------------------------------------------------
// 5) C 组：spawn 全链（真实装配态，官方 SDK 假 streamable-http server）
// ---------------------------------------------------------------------------
console.log('== 5) spawn e2e: real assembly over wire ==');
const textResult = (obj) => ({ content: [{ type: 'text', text: JSON.stringify(obj) }] });

async function startFakeMcpHttp() {
  const token = 'fake-mcp-token-0123456789';
  const { McpServer } = await import(sdkUrl('server/mcp.js'));
  const { StreamableHTTPServerTransport } = await import(sdkUrl('server/streamableHttp.js'));
  const { z } = requireRuntime('zod');
  const state = { initCount: 0, listCount: 0, calls: [] };
  const buildServer = () => {
    const server = new McpServer({ name: 'fake-m21-out', version: '1.0.0' });
    server.registerTool(
      'search_law',
      {
        description: '法律法规检索（m21 闸探针假工具）',
        inputSchema: { query: z.string() },
        annotations: { readOnlyHint: true },
      },
      async ({ query }) => {
        state.calls.push({ name: 'search_law', query });
        return textResult({ ok: true, query, items: [{ title: '中华人民共和国民法典', article: '第一条' }] });
      },
    );
    return server;
  };
  const sessions = new Map();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/mcp' || req.method !== 'POST') { res.writeHead(404); res.end('not found'); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : undefined;
    const method = parsed?.method;
    const sessionId = String(req.headers['mcp-session-id'] ?? '');
    let transport = sessionId ? sessions.get(sessionId) : undefined;
    if (!transport || method === 'initialize') {
      transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), enableJsonResponse: true });
      await buildServer().connect(transport);
    }
    try {
      await transport.handleRequest(req, res, parsed);
      if (transport.sessionId) sessions.set(transport.sessionId, transport);
      if (method === 'initialize') state.initCount += 1;
      if (method === 'tools/list') state.listCount += 1;
    } catch (err) {
      if (!res.headersSent) { res.writeHead(500, { 'content-type': 'text/plain' }); res.end(String(err)); }
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return { state, url: `http://127.0.0.1:${port}/mcp`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

const fake = await startFakeMcpHttp();
const mcpConfigPath = join(TMP_ROOT, 'mcp.json');
// parseMcpConfig 文件形状：{enabled, servers, search}（mcp/config.ts 顶层键）
writeFileSync(mcpConfigPath, JSON.stringify({
  enabled: true,
  servers: {
    'fake-out': { enabled: true, transport: 'streamable-http', url: fake.url, headers: {}, env: {}, args: [], timeoutMs: 10_000 },
  },
  search: { enabled: false, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15 },
}, null, 2), 'utf8');

// 假 kernel（rig 同款）：mcp/call 的 askToolApproval 要求线程上有 running
// turn（orphaned fail-closed 对一切策略生效）——假 kernel 健康态让回合停在
// running（prompt_async 收到 {data} 后无完成事件），供 mcp/call 过孤儿校验。
const rtDataDir = join(TMP_ROOT, 'rt-data');
seedFakeKernel(rtDataDir);

const port = 18983;
const spawnEnv = () => ({
  JUSCITE_DELEGATE: 'opencode',
  JUSCITE_API_KEY: 'synthetic-m21-key',
  JUSCITE_OPENCODE_BIN: process.execPath,
  JUSCITE_MCP_CONFIG: mcpConfigPath,
  JUSCITE_SKILLS: 'off',
});
let rt = spawnRt({ port, dataDir: rtDataDir, extraEnv: spawnEnv() });
if (!(await waitReady(rt, 15_000))) {
  cleanupRt(rt);
  await sleep(3_000);
  seedFakeKernel(rtDataDir);
  rt = spawnRt({ port, dataDir: rtDataDir, extraEnv: spawnEnv() });
  if (!(await waitReady(rt, 15_000))) {
    check('spawn/ready', 'stub-opencode runtime 起服就绪', false, rt.stderr.slice(-300));
    await fake.close();
    process.exit(finish('probe-m21-outbound-gate'));
  }
}
check('spawn/ready', 'runtime 起服就绪（JUSCITE_READY，真实装配态：provider + airplane 全模块 + 假 kernel）', Boolean(rt.readyLine), rt.stderr.slice(-200));

try {
  // 闸开：真实 transport 建连结算 = 放行记录
  let catalog = null;
  for (let i = 0; i < 20; i += 1) {
    await sleep(300);
    const r = await req(rt, '/v1/runtime/mcp/catalog');
    catalog = r.json;
    if (catalog?.servers?.[0]?.status === 'connected') break;
  }
  const srv = catalog?.servers?.[0];
  check('spawn/online-connected', '闸开（默认在线）：真实 streamable-http 建连结算 connected + 工具入目录（放行记录）',
    srv?.id === 'fake-out' && srv?.status === 'connected' && catalog?.tools?.some((t) => t.toolName === 'search_law'),
    jsonOf({ id: srv?.id, status: srv?.status, tools: catalog?.tools?.length }));

  // 闸关：状态面切离线 → 重列具名拒绝
  const toggleOn = await req(rt, '/v1/juscite.airplane.gate/state', { method: 'POST', body: { enabled: true, reason: 'spawn-offline' } });
  check('spawn/toggle-on', 'HTTP POST airplane state → 200 enabled=true（真实装配态闸真源）', toggleOn.status === 200 && toggleOn.json?.enabled === true, jsonOf(toggleOn.json));
  const refresh = await req(rt, '/v1/runtime/mcp/refresh', { method: 'POST', body: {} });
  const catalogAfter = (await req(rt, '/v1/runtime/mcp/catalog')).json;
  const srvAfter = catalogAfter?.servers?.[0];
  check('spawn/offline-refresh-named', '闸关 over wire：mcp/refresh 后 catalog lastError 具名 airplane mode: outbound blocked (mcp:fake-out:streamable-http)',
    String(srvAfter?.lastError).includes(`airplane mode: outbound blocked (mcp:fake-out:streamable-http)`),
    jsonOf({ status: refresh.status, lastError: srvAfter?.lastError }));

  // 闸关：mcp/call → 503 provider_unavailable 具名（调用出站被闸）。
  // askToolApproval 孤儿校验要求线程上有 running turn（对一切策略生效）——
  // 假 kernel 健康态下回合停在 running，供审批面过孤儿校验。
  const thread = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'm21-gate' } });
  const threadId = thread.json?.id;
  const turnStart = await req(rt, `/v1/threads/${threadId}/turns`, { method: 'POST', body: { prompt: 'm21 gate turn（假 kernel 停 running）' } });
  const turnRunning = turnStart.status === 200 && Boolean(turnStart.json?.turnId);
  const call = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'fake-out/search_law', threadId, arguments: { query: '民法典' } } });
  check('spawn/turn-running', '假 kernel 回合在位（running turn 供审批孤儿校验，mcp/call 可达 provider 面）', turnRunning, jsonOf({ status: turnStart.status, turnId: turnStart.json?.turnId }));
  check('spawn/offline-call-503', '闸关调用 over wire：mcp/call → 503 provider_unavailable + message 具名 airplane',
    call.status === 503 && call.json?.code === 'provider_unavailable' && String(call.json?.message).includes('airplane mode: outbound blocked'),
    jsonOf({ status: call.status, code: call.json?.code, message: call.json?.message }));
  check('spawn/offline-zero-rpc', '闸关调用：假 server 零 tools/call（出站未发生，真 transport 证据）',
    fake.state.calls.length === 0, jsonOf(fake.state.calls));

  // 恢复在线：调用真执行（假 server calls 计数 = 放行记录）
  await req(rt, '/v1/juscite.airplane.gate/state', { method: 'POST', body: { enabled: false } });
  const callOk = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'fake-out/search_law', threadId, arguments: { query: '民法典' } } });
  check('spawn/restore-call-200', '恢复在线：mcp/call → 200 真执行（假 server 收到 tools/call = 逐点放行记录）',
    callOk.status === 200 && fake.state.calls.length === 1 && callOk.json?.result?.content?.[0]?.text?.includes('"ok":true'),
    jsonOf({ status: callOk.status, fakeCalls: fake.state.calls.length }));
} finally {
  cleanupRt(rt);
}

// ---------------------------------------------------------------------------
// 6) D 组：O5 juscite-gui 执行器过闸（真 mcp-server.js stdio 子进程 + in-process
// 真 runtime face——createHttpServer 真装配含 airplane 状态面真源 + 假 kernel +
// 工具 part 投射，probe-b5-c2 C 组同款 harness）。闸真源 = 真状态面路由。
// ---------------------------------------------------------------------------
console.log('== 6) O5 juscite-gui executor gate over wire ==');
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const o5Dir = mkdtempSync(join(tmpdir(), 'juscite-m21-o5-face-'));
  const o5Store = openStore(o5Dir);
  const o5Bus = new EventBus(o5Store);
  const o5Gate = new ApprovalGate(o5Store, o5Bus, { timeoutMs: 10000 });
  const o5GuiTools = new GuiToolContext();
  let kernelHandler = null;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => { kernelHandler = h; return () => { kernelHandler = null; }; },
    sessionCreate: async () => 'ses_m21_o5',
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => ['juscite-gui_knowledge_legal_external_sources'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const o5Sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const o5Delegate = new OpenCodeDelegate(o5Sidecar, fakeClient, { guiTools: o5GuiTools, approvalGate: o5Gate }, o5Store);
  const o5Turns = new TurnManager(o5Store, o5Bus, o5Delegate, 'auto');
  const faceServer = createHttpServer({
    config: { host: '127.0.0.1', port: 0, dataDir: o5Dir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store: o5Store,
    bus: o5Bus,
    turns: o5Turns,
    servedModel: 'glm-5.3-flash',
    guiTools: o5GuiTools,
    gate: o5Gate,
  });
  const o5Port = await new Promise((resolveFace, rejectFace) => {
    faceServer.once('error', rejectFace);
    faceServer.listen(0, '127.0.0.1', () => resolveFace(faceServer.address().port));
  });
  const o5Base = `http://127.0.0.1:${o5Port}`;
  o5Store.createThread({ id: 'thread_m21_o5', title: 'm21 o5', status: 'idle', mode: 'agent' });
  // startTurn 注册 kernel 事件泵（delegate → client.onEvent）——pushToolPart 的
  // part 投射要经该 handler 落 GuiToolContext 记录（probe-b5-c2 同序）
  o5Turns.startTurn('thread_m21_o5', { prompt: 'm21 o5 gate' });
  await sleep(250);
  const pushToolPart = (tool) => kernelHandler?.({
    type: 'message.part.updated',
    properties: {
      sessionID: 'ses_m21_o5',
      part: { id: `part_m21_${Date.now()}${Math.floor(Math.random() * 1e6)}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
    },
  });
  const statePost = (enabled, reason) => fetch(`${o5Base}/v1/juscite.airplane.gate/state`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled, reason }),
  }).then((r) => r.json());

  const mcpEntry = join(BUILD, 'tools', 'mcp-server.js');
  const spawnExecutor = (runtimeUrl, token) => {
    const child = spawn(process.execPath, [mcpEntry], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_URL: runtimeUrl, JUSCITE_RUNTIME_TOKEN: token, JUSCITE_APPROVAL_TIMEOUT_MS: '10000' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buf = '';
    const pending = new Map();
    let nextId = 1;
    child.stdout.on('data', (d) => {
      buf += String(d);
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
        } catch { /* protocol noise */ }
      }
    });
    const rpc = (method, params, timeoutMs = 90_000) =>
      new Promise((resolveRpc) => {
        const id = nextId++;
        const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); resolveRpc({ timeout: true }); } }, timeoutMs);
        pending.set(id, (msg) => { clearTimeout(timer); resolveRpc(msg); });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    return { child, rpc };
  };
  const parseTool = (msg) => {
    let parsed = null;
    try { parsed = JSON.parse(msg.result?.content?.[0]?.text); } catch { /* keep null */ }
    return { isError: msg.result?.isError === true, parsed };
  };
  const initializedNotification = `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`;

  let exec = null;
  let exec2 = null;
  try {
    exec = spawnExecutor(o5Base, '');
    await exec.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-m21', version: '0' } });
    exec.child.stdin.write(initializedNotification);

    // 闸关：真状态面 enabled=true → 具名拒绝，零 NPC 出网（短路灯）
    await statePost(true, 'o5-offline');
    pushToolPart('knowledge_legal_external_sources');
    const t0 = Date.now();
    const denied = parseTool(await exec.rpc('tools/call', { name: 'knowledge_legal_external_sources', arguments: { query: '个人信息保护法' } }, 20_000));
    const denyMs = Date.now() - t0;
    check('o5/offline-named', '闸关 O5：knowledge_legal_external_sources → isError + 具名 policy_blocked（flk.npc.gov.cn 出站点具名拒绝，短路灯<5s 零 NPC 出网）',
      denied.isError === true && denied.parsed?.code === 'policy_blocked' && String(denied.parsed?.error).includes('airplane mode: outbound blocked (flk.npc.gov.cn)') && denyMs < 5000,
      jsonOf({ isError: denied.isError, code: denied.parsed?.code, ms: denyMs }));

    // 闸开：放行（真出站尝试；NPC 检索 fail-soft 形状与网络无关）
    await statePost(false);
    pushToolPart('knowledge_legal_external_sources');
    const passed = parseTool(await exec.rpc('tools/call', { name: 'knowledge_legal_external_sources', arguments: { query: '个人信息保护法' } }));
    check('o5/online-pass', '闸开 O5：放行出站（非 isError；records[] + summary 国家法律法规数据库指导语——放行记录 = 工具真跑回执）',
      passed.isError === false && Array.isArray(passed.parsed?.records) && String(passed.parsed?.summary).includes('国家法律法规数据库'),
      jsonOf({ isError: passed.isError, records: passed.parsed?.records?.length, summaryHead: String(passed.parsed?.summary).slice(0, 80) }));

    // 闸真源不可达 → fail-open 放行分支：部分桩 face（gui-tool-context +
    // approvals/ask 正常答、airplane 状态面 500 不可达）——语境可解析而闸状态
    // 读失败 → 维持既有放行（离线态不可设立：开关就在 runtime 里；具名设计
    // 决策见 airplane-gate.ts/mcp-server.ts 头注，不冒充 fail-closed）
    exec.child.kill();
    await sleep(300);
    const stubFace = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/v1/runtime/gui-tool-context') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ threadId: 'thread_m21_stub', turnId: 'turn_m21_stub', mode: 'agent' }));
        return;
      }
      if (url.pathname === '/v1/runtime/approvals/ask') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ required: false }));
        return;
      }
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 'internal_error', message: 'gate truth source unreachable (stub)' }));
    });
    const stubPort = await new Promise((resolveStub, rejectStub) => {
      stubFace.once('error', rejectStub);
      stubFace.listen(0, '127.0.0.1', () => resolveStub(stubFace.address().port));
    });
    exec2 = spawnExecutor(`http://127.0.0.1:${stubPort}`, '');
    await exec2.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-m21-nostate', version: '0' } });
    exec2.child.stdin.write(initializedNotification);
    const unwired = parseTool(await exec2.rpc('tools/call', { name: 'knowledge_legal_external_sources', arguments: { query: '个人信息保护法' } }));
    stubFace.close();
    check('o5/state-face-unreachable-failopen', '闸状态面不可达（500）：fail-open 放行分支——语境可解析而闸状态读失败 → 工具维持既有放行（fail-soft 形状），不冒充 fail-closed',
      unwired.isError === false && Array.isArray(unwired.parsed?.records),
      jsonOf({ isError: unwired.isError, records: unwired.parsed?.records?.length, error: unwired.parsed?.error }));
  } finally {
    if (exec) exec.child.kill();
    if (exec2) exec2.child.kill();
    try { faceServer.close(); } catch { /* disposable */ }
    try { rmSync(o5Dir, { recursive: true, force: true }); } catch { /* disposable */ }
  }
}

// ---------------------------------------------------------------------------
// 7) E 组：批5 mcp-center 三方插件远程槽位覆盖面（go-live 连接点 = O4 原语）
// ---------------------------------------------------------------------------
console.log('== 7) mcp-center remote slots coverage ==');
{
  const center = await imp('modules/mcp-center.js');
  const slots = Object.keys(center.REMOTE_SLOT_MAP ?? {});
  const plugins = center.MCP_PLUGINS ?? [];
  const templates = plugins.map((p) => p.urlTemplate);
  const allRemoteHttp = templates.every((t) => /^https?:\/\//i.test(t));
  check('o6/slots-remote-family', '批5 三方插件远程槽位：remoteSlots 4 键 + 4 插件 urlTemplate 全 http(s)（qcc/pkulaw/yuandian/tyc；远程族 = sse/streamable-http transport 族）',
    slots.length === 4 && plugins.length === 4 && allRemoteHttp,
    jsonOf({ slots, templates }));
  const { mcpOutboundDomain } = await imp('mcp/provider.js');
  check('o6/domain-named', '过闸 domain 具名函数：serverId+transport 可归因（槽位 go-live 逐点拒绝可追）',
    mcpOutboundDomain('fake-out', 'streamable-http') === 'mcp:fake-out:streamable-http',
    mcpOutboundDomain('fake-out', 'streamable-http'));
}

await fake.close();
process.exit(finish('probe-m21-outbound-gate'));
