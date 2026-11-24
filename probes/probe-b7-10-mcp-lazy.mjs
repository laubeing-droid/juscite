#!/usr/bin/env node
/**
 * probe-b7-10-mcp-lazy - 批7-10「stdio MCP 懒连接性能处置」固化守卫（2026-11-21，issue #28）。
 *
 * 依据：issue #28（批3-01 工具面首字延迟隐患处置；跑路版决策文档 P4 实测警告——
 *       挂 5 个 stdio MCP → 首字延迟 1-3 分钟）。处置=按需懒连接（连接时机
 *       延后到首次调用 / 按白名单预热可配置），不改工具注册链形状
 *       （connectOne → records → publishCatalogNames → 目录事件逐点原样）。
 *
 * 守卫面：
 *   A. 配置归一（dist/mcp/config.js）：McpServerConfig.prewarm 缺省/true/非法值
 *      → 吸收（沿既有全预热行为，fail toward current）；显式 false 才入懒连接。
 *   B. in-process 真 McpToolProvider + 假 clientFactory（零配额）：
 *      B1 冷启动只连预热白名单（prewarm 非 false），懒 server 诚实标
 *      deferred（非 connecting/disabled）、factory 零调用、目录只含预热工具；
 *      B2 首次调用（具名 toolId）→ 按需建连 → 结算 connected + 目录落位 +
 *      onCatalogChanged(connected)（注册链形状原样）；B3 并发首调用去重
 *      （同一 server factory 恰一次）；B4/B5 未知记录具名错误原样（懒 server
 *      建连后 toolName 不存在仍 unknown MCP tool；未配置前缀零建连零猜测）；
 *      B6 refreshCatalog 显式重列补建连缺席懒 server（逐 server 独立结算同构，
 *      建连失败不阻断其余重列）。
 *   C. M21 离线闸贯通新触发点：闸关时懒 server 首调用建连逐候选具名拒绝
 *      （factory 零调用；diagnostics.lastError 具名 mcp:<id>:<transport>），
 *      refreshCatalog 同闸不崩不静默。
 *   D. pkulaw 懒 server 研究提示等待即首次调用：waitForPkulawReady 按需触发
 *      建连后照旧等结算（ready，非 30s 超时；research-workflow 契约保持）。
 *   E. 冷启动前后对照实测（同机同条件、合成慢 stdio server×5，真 SDK
 *      StdioServerTransport + 真 serve-entry 子进程）：eager 冷启动
 *      HTTP 就绪 → 工具面全就绪（5 连接 10 工具）耗时 ≥ 冷启动 sleep 下限；
 *      lazy 冷启动 HTTP 就绪同时工具面诚实 deferred（0 连接 0 工具）且
 *      就绪耗时 < sleep 下限；lazy 首调用/refresh 补全耗时 ≥ sleep 下限
 *      （按需建连成本如实记账）；stderr 具名 lazy 行。
 *
 * 全程零外网零配额（合成材料）。Usage: node probes/probe-b7-10-mcp-lazy.mjs
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { makeChecks, sleep, spawnRt, req, cleanupRt, seedFakeKernel, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const sdkUrl = (rel) => pathToFileURL(join(REPO_ROOT, 'runtime', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', rel)).href;

const TMP_ROOT = mkdtempSync(join(tmpdir(), 'juscite-b7-10-lazy-'));
const jsonOf = (value) => { try { return JSON.stringify(value); } catch { return String(value); } };

// 杀进程按命令行匹配（合成 stdio server 具名脚本，Windows 兜底清场）
const STDIO_FIXTURE = join(TMP_ROOT, 'b7-10-stdio-mcp.mjs');
function sweepStdioFixture() {
  try {
    if (process.platform === 'win32') {
      execSync(`wmic process where "CommandLine like '%${STDIO_FIXTURE.replace(/\\/g, '\\\\')}%' and name='node.exe'" call terminate`, { stdio: 'ignore', timeout: 15000 });
    }
  } catch { /* already gone / wmic absent */ }
}
process.on('exit', () => {
  sweepStdioFixture();
  try { rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { /* disposable */ }
});

// 合成慢 stdio MCP server（真 SDK StdioServerTransport；argv[2]=冷启动 sleep ms，
// 模拟 npx 冷启动；2 工具无 annotations → policy on-request）
writeFileSync(STDIO_FIXTURE, `
import { createRequire } from 'node:module';
import { McpServer } from ${JSON.stringify(sdkUrl('server/mcp.js'))};
import { StdioServerTransport } from ${JSON.stringify(sdkUrl('server/stdio.js'))};
const require = createRequire(${JSON.stringify(join(REPO_ROOT, 'runtime', 'package.json'))});
const { z } = require('zod');
const coldMs = Number(process.argv[2] ?? 2000);
await new Promise((r) => setTimeout(r, coldMs));
const server = new McpServer({ name: 'b7-10-slow-stdio', version: '1.0.0' });
server.registerTool('echo', { description: '回声工具', inputSchema: { text: z.string() } }, async ({ text }) => ({
  content: [{ type: 'text', text: JSON.stringify({ echo: text }) }],
}));
server.registerTool('ping', { description: '存活探针', inputSchema: {} }, async () => ({
  content: [{ type: 'text', text: JSON.stringify({ pong: true }) }],
}));
await server.connect(new StdioServerTransport());
setInterval(() => {}, 30000);
`, 'utf8');

const SLEEP_MS = 2000;
const slowServerConfig = (prewarmFalse) => ({
  enabled: true,
  transport: 'stdio',
  command: process.execPath,
  args: [STDIO_FIXTURE, String(SLEEP_MS)],
  headers: {},
  env: {},
  trustScope: 'workspace',
  trustedWorkspaceRoots: [],
  timeoutMs: 60_000,
  ...(prewarmFalse ? { prewarm: false } : {}),
});

// ===========================================================================
// A. 配置归一：prewarm 只有显式 false 才入懒连接
// ===========================================================================
{
  const config = await imp('mcp/config.js');
  const parsed = config.parseMcpConfig({
    enabled: true,
    servers: {
      absent: { transport: 'stdio', command: 'x', args: [] },
      lazy: { transport: 'stdio', command: 'x', args: [], prewarm: false },
      eagerExplicit: { transport: 'stdio', command: 'x', args: [], prewarm: true },
      garbage: { transport: 'stdio', command: 'x', args: [], prewarm: 'no' },
    },
  });
  check('A1', 'prewarm 归一：缺省/true/非法值吸收（既有全预热行为原样，fail toward current）；显式 false 保留',
    parsed.servers.absent?.prewarm === undefined
    && parsed.servers.lazy?.prewarm === false
    && parsed.servers.eagerExplicit?.prewarm === undefined
    && parsed.servers.garbage?.prewarm === undefined,
    jsonOf({ absent: parsed.servers.absent?.prewarm, lazy: parsed.servers.lazy?.prewarm, eagerExplicit: parsed.servers.eagerExplicit?.prewarm, garbage: parsed.servers.garbage?.prewarm }));
  check('A2', '归一其余字段零漂移（transport/enabled/timeoutMs 与批3 形状逐位同）',
    parsed.servers.lazy?.transport === 'stdio' && parsed.servers.lazy?.enabled === true
    && parsed.servers.lazy?.timeoutMs === 30_000 && parsed.servers.lazy?.trustScope === 'workspace',
    jsonOf(parsed.servers.lazy ?? null));
}

// ===========================================================================
// B. in-process 真 provider + 假 factory：懒连接逻辑面
// ===========================================================================
const fakeClientsOf = new Map(); // serverId -> call count (plain number)
function fakeFactoryFor(names) {
  return async (serverId) => {
    fakeClientsOf.set(serverId, (fakeClientsOf.get(serverId) ?? 0) + 1);
    const toolName = names[serverId] ?? 'tool_a';
    return {
      listTools: async () => ({ tools: [{ name: toolName, description: `${serverId} 工具`, inputSchema: { type: 'object' } }] }),
      callTool: async () => ({ ok: true, server: serverId }),
      close: async () => {},
    };
  };
}
{
  const { McpToolProvider } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  fakeClientsOf.clear();
  const provider = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: {
        warm1: { transport: 'stdio', command: 'warm1-fake', args: [] },
        lazy1: { transport: 'stdio', command: 'lazy1-fake', args: [], prewarm: false },
        lazy2: { transport: 'stdio', command: 'lazy2-fake', args: [], prewarm: false },
        lazy3: { transport: 'stdio', command: 'lazy3-fake', args: [], prewarm: false },
      },
    }),
    clientFactory: fakeFactoryFor({ warm1: 'w_tool', lazy1: 'l1_tool', lazy2: 'l2_tool', lazy3: 'l3_tool' }),
    resolvePkulawFallbackToken: () => undefined,
  });
  const hooks = [];
  // onCatalogChanged 经构造注入不可变，改用公开面：重新构造带 hook 的同形 provider
  const hooked = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: {
        warm1: { transport: 'stdio', command: 'warm1-fake', args: [] },
        lazy1: { transport: 'stdio', command: 'lazy1-fake', args: [], prewarm: false },
        lazy2: { transport: 'stdio', command: 'lazy2-fake', args: [], prewarm: false },
        lazy3: { transport: 'stdio', command: 'lazy3-fake', args: [], prewarm: false },
      },
    }),
    clientFactory: fakeFactoryFor({ warm1: 'w_tool', lazy1: 'l1_tool', lazy2: 'l2_tool', lazy3: 'l3_tool' }),
    resolvePkulawFallbackToken: () => undefined,
    onCatalogChanged: (info) => hooks.push(info),
  });

  await hooked.startInitialization();
  const snap = hooked.snapshot();
  const byId = Object.fromEntries(snap.servers.map((server) => [server.id, server]));
  check('B1', '冷启动只连预热白名单：warm1 connected；懒 server 诚实 deferred（available=false/零 lastError）；factory 恰 warm1 一次；目录只含预热工具',
    snap.connectedServers === 1 && snap.toolCount === 1
    && byId.warm1?.status === 'connected'
    && byId.lazy1?.status === 'deferred' && byId.lazy2?.status === 'deferred' && byId.lazy3?.status === 'deferred'
    && byId.lazy1?.available === false && byId.lazy1?.enabled === true && !byId.lazy1?.lastError
    && (fakeClientsOf.get('warm1') ?? 0) === 1
    && !fakeClientsOf.has('lazy1') && !fakeClientsOf.has('lazy2') && !fakeClientsOf.has('lazy3')
    && hooked.recordsSnapshot().every((record) => record.serverId === 'warm1'),
    jsonOf({ connected: snap.connectedServers, tools: snap.toolCount, statuses: snap.servers.map((s) => `${s.id}:${s.status}`), factories: [...fakeClientsOf.entries()].map(([id, c]) => `${id}:${c}`) }));

  // B2: 首次调用（具名 toolId）→ 按需建连 → 结算 + 目录落位 + connected 事件
  const b2 = await hooked.callTool('lazy1/l1_tool', {});
  const snap2 = hooked.snapshot();
  const byId2 = Object.fromEntries(snap2.servers.map((server) => [server.id, server]));
  check('B2', '首次调用按需建连：lazy1 调用成功 + factory 恰一次 + 诊断 connected + 目录落位（mcp_lazy1_l1_tool）+ onCatalogChanged(reason=connected, serverId=lazy1)（注册链形状原样）',
    b2?.ok === true && b2?.server === 'lazy1'
    && (fakeClientsOf.get('lazy1') ?? 0) === 1
    && byId2.lazy1?.status === 'connected' && byId2.lazy1?.toolCount === 1
    && hooked.recordsSnapshot().some((record) => record.normalizedName === 'mcp_lazy1_l1_tool')
    && hooks.some((h) => h.reason === 'connected' && h.serverId === 'lazy1'),
    jsonOf({ result: b2, status: byId2.lazy1?.status, hooks: hooks.map((h) => `${h.reason}:${h.serverId ?? '*'}`) }));

  // B3: 并发首调用去重（lazy2 两路并发 → factory 恰一次）
  const [p1, p2] = [hooked.callTool('lazy2/l2_tool', {}), hooked.callTool('lazy2/l2_tool', {})];
  const [r1, r2] = await Promise.all([p1, p2]);
  check('B3', '并发首调用共享同一在建建连：两路调用都成功且 lazy2 factory 恰一次',
    r1?.ok === true && r2?.ok === true && (fakeClientsOf.get('lazy2') ?? 0) === 1,
    `lazy2 factory=${fakeClientsOf.get('lazy2') ?? 0}`);

  // B4: 已连懒 server 上未知 toolName → 建连后复解析仍缺席 → 具名错误原样
  let b4err = null;
  try { await hooked.callTool('lazy1/missing_tool', {}); } catch (err) { b4err = err; }
  check('B4', '懒 server 已连后未知 toolName → 具名 unknown MCP tool（零重连零猜测，factory 计数不涨）',
    b4err instanceof Error && b4err.message === 'unknown MCP tool: lazy1/missing_tool'
    && (fakeClientsOf.get('lazy1') ?? 0) === 1,
    String(b4err?.message ?? b4err));

  // B5: 未配置 serverId 前缀 → 具名错误 + 零建连（零前缀猜测）
  let b5err = null;
  try { await hooked.callTool('nocontext/whatever', {}); } catch (err) { b5err = err; }
  check('B5', '未配置前缀具名 unknown MCP tool（零建连：factory 全表仍恰 warm1/lazy1/lazy2 各一次）',
    b5err instanceof Error && b5err.message === 'unknown MCP tool: nocontext/whatever'
    && (fakeClientsOf.get('warm1') ?? 0) === 1 && (fakeClientsOf.get('lazy1') ?? 0) === 1 && (fakeClientsOf.get('lazy2') ?? 0) === 1
    && ![...fakeClientsOf.keys()].includes('nocontext'),
    String(b5err?.message ?? b5err));

  // B6: refreshCatalog 显式重列补建连缺席懒 server（lazy3），漂移入账
  const refreshed = await hooked.refreshCatalog();
  const byId3 = Object.fromEntries(hooked.snapshot().servers.map((server) => [server.id, server]));
  check('B6', 'refreshCatalog 补建连缺席懒 server：lazy3 connected + 目录落位（totalIndexed=4 含 lazy3 工具）+ catalogDrift=true + connected 事件具名 lazy3',
    (fakeClientsOf.get('lazy3') ?? 0) === 1
    && byId3.lazy3?.status === 'connected'
    && refreshed?.totalIndexed === 4 && refreshed?.catalogDrift === true
    && hooked.recordsSnapshot().some((record) => record.normalizedName === 'mcp_lazy3_l3_tool')
    && hooks.some((h) => h.reason === 'connected' && h.serverId === 'lazy3'),
    jsonOf({ refreshed, lazy3: byId3.lazy3?.status, hooks: hooks.map((h) => `${h.reason}:${h.serverId ?? '*'}`) }));

  await provider.close().catch(() => {});
  await hooked.close().catch(() => {});
}

// ===========================================================================
// C. M21 离线闸贯通懒连接新触发点
// ===========================================================================
{
  const { McpToolProvider } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  fakeClientsOf.clear();
  let factoryCalls = 0;
  const provider = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: { lz: { transport: 'stdio', command: 'lz-fake', args: [], prewarm: false } },
    }),
    clientFactory: async () => { factoryCalls += 1; return { listTools: async () => ({ tools: [{ name: 't', inputSchema: { type: 'object' } }] }), callTool: async () => ({ ok: true }), close: async () => {} }; },
    resolvePkulawFallbackToken: () => undefined,
    assertOutbound: (domain) => { throw new Error(`airplane mode: outbound blocked (${domain})`); },
  });
  let c1err = null;
  try { await provider.callTool('lz/t', {}); } catch (err) { c1err = err; }
  const diag = provider.snapshot().servers.find((server) => server.id === 'lz');
  check('C1', '闸关懒首调用：建连逐候选具名拒绝（factory 零调用；诊断 lastError 含 airplane mode + mcp:lz:stdio；调用面收敛具名 unknown MCP tool——记录未落位）',
    factoryCalls === 0 && c1err instanceof Error && c1err.message === 'unknown MCP tool: lz/t'
    && diag?.status === 'error' && typeof diag?.lastError === 'string'
    && diag.lastError.includes('airplane mode') && diag.lastError.includes('mcp:lz:stdio'),
    jsonOf({ err: String(c1err?.message ?? c1err), diag: { status: diag?.status, lastError: diag?.lastError }, factoryCalls }));

  const refreshed = await provider.refreshCatalog();
  const diag2 = provider.snapshot().servers.find((server) => server.id === 'lz');
  check('C2', '闸关懒 refresh 补建连同闸具名拒绝：不崩不静默（totalIndexed=0；lastError 具名 mcp:lz:stdio；factory 仍零调用）',
    refreshed?.totalIndexed === 0 && factoryCalls === 0
    && diag2?.status === 'error' && diag2?.lastError?.includes('mcp:lz:stdio') === true,
    jsonOf({ refreshed, factoryCalls, lastError: diag2?.lastError }));
  await provider.close().catch(() => {});
}

// ===========================================================================
// D. pkulaw 懒 server：研究提示等待即首次调用（契约保持）
// ===========================================================================
{
  const { McpToolProvider } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  fakeClientsOf.clear();
  const provider = new McpToolProvider({
    config: config.parseMcpConfig({
      enabled: true,
      servers: { 'pkulaw-lazy': { transport: 'stdio', command: 'pkulaw-lazy-fake', args: [], prewarm: false } },
    }),
    clientFactory: fakeFactoryFor({ 'pkulaw-lazy': 'search_law' }),
    resolvePkulawFallbackToken: () => undefined,
  });
  await provider.startInitialization();
  const deferredSnap = provider.snapshot();
  const t0 = Date.now();
  const waited = await provider.waitForPkulawReady(8000);
  const elapsed = Date.now() - t0;
  const diag = provider.snapshot().servers.find((server) => server.id === 'pkulaw-lazy');
  check('D1', '懒 pkulaw 冷启动 deferred（不建连）→ waitForPkulawReady 按需触发建连后 ready（远小于 30s 上限；factory 恰一次；诊断 connected）',
    deferredSnap.servers.find((server) => server.id === 'pkulaw-lazy')?.status === 'deferred'
    && waited === 'ready' && elapsed < 8000 && (fakeClientsOf.get('pkulaw-lazy') ?? 0) === 1
    && diag?.status === 'connected',
    jsonOf({ waited, elapsed, factory: fakeClientsOf.get('pkulaw-lazy') ?? 0, status: diag?.status }));
  const again = await provider.waitForPkulawReady(1000);
  check('D2', '结算后再等待立即 ready（pending 集合已清；无重复建连）',
    again === 'ready' && (fakeClientsOf.get('pkulaw-lazy') ?? 0) === 1,
    `factory=${fakeClientsOf.get('pkulaw-lazy') ?? 0}`);
  await provider.close().catch(() => {});
}

// ===========================================================================
// E. 冷启动前后对照实测（同机同条件；真 serve-entry 子进程 + 真 SDK stdio×5）
// ===========================================================================
const measure = { eager: {}, lazy: {} };
try {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b7-10-rt-'));
  seedFakeKernel(dataDir);
  const mcpConfigEager = {
    enabled: true,
    servers: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`s${n}`, slowServerConfig(false)])),
  };
  const mcpConfigLazy = {
    enabled: true,
    servers: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`s${n}`, slowServerConfig(true)])),
  };
  const eagerCfgPath = join(TMP_ROOT, 'mcp-eager.json');
  const lazyCfgPath = join(TMP_ROOT, 'mcp-lazy.json');
  writeFileSync(eagerCfgPath, JSON.stringify(mcpConfigEager), 'utf8');
  writeFileSync(lazyCfgPath, JSON.stringify(mcpConfigLazy), 'utf8');

  const spawnOpencodeRt = (port, cfgPath) => spawnRt({
    port,
    dataDir,
    extraEnv: {
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-b7-10-probe-key',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_MCP_CONFIG: cfgPath,
    },
  });
  const pollUntil = async (rt, path, predicate, timeoutMs) => {
    const t0 = Date.now();
    let last = null;
    for (;;) {
      try { last = await req(rt, path); } catch { last = null; }
      if (last && predicate(last)) return { ms: Date.now() - t0, res: last };
      if (Date.now() - t0 > timeoutMs) return { ms: Date.now() - t0, res: last };
      await sleep(50);
    }
  };

  // E-eager: 既有全预热行为（对照基线）。catalog 面 servers[].status + tools[]
  // 数组长度即目录真值（snapshot 的 connectedServers/toolCount 是 /center 面）。
  // #122 步4（2026-11-24）探针扩展（具名）：/v1/runtime/mcp/catalog 响应体并段
  // juscite-dsh 插件工具记录（41 条，serverId='juscite-dsh'）后，本段原有
  // 「外部 MCP 工具=10 / deferred=0」判据改为按 serverId!=='juscite-dsh' 过滤
  // 后计数——判据对象不变（外部 MCP 面），插件并段独立于外部配置不混入。
  const externalToolCount = (json) => Array.isArray(json?.tools) ? json.tools.filter((t) => t?.serverId !== 'juscite-dsh').length : -1;
  {
    const t0 = Date.now();
    const rt = spawnOpencodeRt(18995, eagerCfgPath);
    try {
      const boot = await pollUntil(rt, '/v1/runtime/mcp/catalog', (r) => r.status === 200, 20000);
      const full = await pollUntil(rt, '/v1/runtime/mcp/catalog', (r) => r.status === 200 && Array.isArray(r.json?.servers) && r.json.servers.length === 5 && r.json.servers.every((s) => s.status === 'connected') && externalToolCount(r.json) === 10, 30000);
      measure.eager.bootFaceMs = boot.res ? Date.now() - t0 : -1;
      measure.eager.toolsAllMs = full.res ? Date.now() - t0 : -1;
      measure.eager.fullOk = Boolean(full.res && full.res.json?.servers?.length === 5 && full.res.json.servers.every((s) => s.status === 'connected') && externalToolCount(full.res.json) === 10);
      measure.eager.stderr = rt.stderr;
    } finally {
      cleanupRt(rt);
    }
  }

  // E-lazy: prewarm:false ×5（处置面）
  {
    const t0 = Date.now();
    const rt = spawnOpencodeRt(18996, lazyCfgPath);
    try {
      const face = await pollUntil(rt, '/v1/runtime/mcp/catalog', (r) => r.status === 200, 20000);
      measure.lazy.bootFaceMs = face.res ? Date.now() - t0 : -1;
      measure.lazy.deferredOk = Boolean(face.res?.json?.servers?.length === 5
        && face.res.json.servers.every((server) => server.status === 'deferred' && server.enabled === true)
        && externalToolCount(face.res?.json) === 0);
      measure.lazy.stderr = rt.stderr;
    } finally {
      cleanupRt(rt);
    }
  }
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
} catch (err) {
  process.stderr.write(`[probe-b7-10] measure phase error: ${err?.message ?? err}\n`);
}

check('E1', '对照（真 serve-entry 子进程，同机同条件）：eager 冷启动工具面全就绪（5 连接 10 工具）耗时 ≥ 冷启动 sleep 下限（合成 npx 冷启动不可绕过）+ HTTP 就绪面在窗口内 200',
  measure.eager.fullOk === true
  && measure.eager.toolsAllMs >= SLEEP_MS
  && measure.eager.bootFaceMs > 0,
  jsonOf({ bootFaceMs: measure.eager.bootFaceMs, toolsAllMs: measure.eager.toolsAllMs, sleepFloor: SLEEP_MS, fullOk: measure.eager.fullOk }));

check('E2', '处置面（lazy）：冷启动 HTTP 就绪同时工具面诚实 deferred（0 连接 0 工具 ×5）且就绪耗时 < sleep 下限（启动零建连——工具面就绪不再等 MCP 握手）',
  measure.lazy.deferredOk === true
  && measure.lazy.bootFaceMs > 0 && measure.lazy.bootFaceMs < SLEEP_MS,
  jsonOf({ bootFaceMs: measure.lazy.bootFaceMs, sleepFloor: SLEEP_MS, deferredOk: measure.lazy.deferredOk }));

check('E3', '对照数字入账：处置前后差 = eager.toolsAllMs - lazy.bootFaceMs > 0（同机同条件实测，ms；lazy 工具面就绪不再等 MCP 握手）',
  measure.eager.toolsAllMs > measure.lazy.bootFaceMs,
  jsonOf({ before_toolsAllMs: measure.eager.toolsAllMs, after_bootFaceMs: measure.lazy.bootFaceMs, deltaMs: measure.eager.toolsAllMs - measure.lazy.bootFaceMs }));

check('E4', 'serve-entry stderr 具名懒行：lazy 相含 "5 lazy - first use connects"，eager 相不含 lazy 行（配置面诚实透出）',
  measure.lazy.stderr.includes('5 lazy - first use connects')
  && !measure.eager.stderr.includes('lazy'),
  jsonOf({ lazyLine: (measure.lazy.stderr.split('\n').find((l) => l.includes('mcp:')) ?? '').trim(), eagerHasLazy: measure.eager.stderr.includes('lazy') }));

// E5: 首调用/refresh 补全时延（in-process 真 SDK stdio×5，同 fixture 同 sleep）
{
  const { McpToolProvider } = await imp('mcp/provider.js');
  const config = await imp('mcp/config.js');
  const servers = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`s${n}`, slowServerConfig(true)]));
  const provider = new McpToolProvider({
    config: config.parseMcpConfig({ enabled: true, servers }),
    resolvePkulawFallbackToken: () => undefined,
  });
  const t0 = Date.now();
  const call = await provider.callTool('s3/echo', { text: 'b7-10' }); // 首次调用 = 按需建连 + 工具调用
  const firstCallMs = Date.now() - t0;
  const t1 = Date.now();
  const refreshed = await provider.refreshCatalog(); // 显式重列补建连其余 4 个
  const refreshMs = Date.now() - t1;
  const snap = provider.snapshot();
  check('E5', '懒首调用/refresh 补全（真 SDK stdio×5）：首调用耗时 ≥ sleep 下限（含按需建连）且回声成功；refresh 补全 ≥ sleep 下限且 totalIndexed=10 全连通',
    jsonOf(call).includes('b7-10') && jsonOf(call).includes('echo') && firstCallMs >= SLEEP_MS
    && refreshed?.totalIndexed === 10 && refreshMs >= SLEEP_MS
    && snap.connectedServers === 5,
    jsonOf({ firstCallMs, refreshMs, totalIndexed: refreshed?.totalIndexed, connected: snap.connectedServers, sleepFloor: SLEEP_MS, callText: jsonOf(call).slice(0, 120) }));
  await provider.close().catch(() => {});
}

process.stdout.write(`\n[measure] 同机同条件对照数字（ms）：${jsonOf(measure)}\n`);
process.exit(finish('probe-b7-10-mcp-lazy'));
