#!/usr/bin/env node
/**
 * probe-mcp-pkulaw — S2-C1 北大法宝连接器验收门
 * （官方聚合端点 mcp-law-agg/mcp + 10 端点白名单 + host.keychain 503 fail-closed
 * + Bearer 鉴权投影 + readOnlyHint:true 审批策略 + 401/403/429/90001/remaining points
 * 确定性错误分类 + 零密钥泄露）。
 *
 * 合成材料：全部凭据与本地回环端点均为探针合成值，零外网零真实凭据。
 * 用法：node probes/probe-mcp-pkulaw.mjs
 */
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, ensureAbiCompatibleNode, REPO_ROOT } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

const { Router } = await imp('server/router.js');
const { MCP_PLUGINS, makeRemotePlugin, mountMcpCenterModule } = await imp('modules/mcp-center.js');
const { McpToolProvider } = await imp('mcp/provider.js');
const { defaultMcpConfig } = await imp('mcp/config.js');
const { PKULAW_MCP_ENDPOINTS, isBundledPkulawEndpoint } = await imp('mcp/pkulaw-fallback-auth.js');
const { isMcpAuthQuotaErrorText } = await imp('mcp/research-workflow.js');

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c1-pkulaw-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

const SYNTH_TOKEN = 'PROBE-PKULAW-S2C1-TOKEN-9911';

function makeKeychain() {
  const m = new Map();
  return {
    map: m,
    has: async (k) => m.has(k),
    get: async (k) => (m.has(k) ? m.get(k) : null),
    set: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
  };
}

function startSyntheticPkulawServer() {
  const state = { hits: 0, lastAuth: '', lastPath: '' };
  const tools = [
    {
      name: 'search_article',
      description: 'Read-only PKULaw article lookup',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    },
    {
      name: 'sync_bookmark',
      description: 'Write action requiring explicit approval',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    },
  ];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      state.hits += 1;
      state.lastAuth = String(req.headers.authorization ?? '');
      state.lastPath = (req.url ?? '/').split('?')[0];
      if (state.lastAuth !== `Bearer ${SYNTH_TOKEN}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: '401 Unauthorized' }));
        return;
      }
      const msg = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (msg.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      let result = {};
      if (msg.method === 'initialize') {
        result = {
          protocolVersion: msg.params?.protocolVersion ?? '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'synthetic-pkulaw-agg', version: '1.0.0' },
        };
      } else if (msg.method === 'tools/list') {
        result = { tools };
      } else if (msg.method === 'tools/call') {
        result = {
          content: [{ type: 'text', text: JSON.stringify({ source: 'pkulaw-law-agg', query: msg.params?.arguments?.q ?? '' }) }],
        };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });
  return { server, state };
}

// 1) Official allowlist + catalog contract
const pkDef = MCP_PLUGINS.find((p) => p.id === 'pkulaw');
check('pkulaw/allowlist-agg', 'PKULAW_MCP_ENDPOINTS 包含官方聚合端点 mcp-law-agg/mcp（10 端点）且拒绝非官方域',
  PKULAW_MCP_ENDPOINTS.size === 10
    && PKULAW_MCP_ENDPOINTS.has('https://apim-gateway.pkulaw.com/mcp-law-agg/mcp')
    && isBundledPkulawEndpoint({ transport: 'streamable-http', url: 'https://apim-gateway.pkulaw.com/mcp-law-agg/mcp' })
    && !isBundledPkulawEndpoint({ transport: 'streamable-http', url: 'https://evil.invalid/mcp-law-agg/mcp' }),
  `size=${PKULAW_MCP_ENDPOINTS.size}`);

const builtAgg = pkDef.buildServers(['mcp-law-agg/mcp'], () => SYNTH_TOKEN);
check('pkulaw/catalog-agg', 'MCP_PLUGINS.pkulaw 含 mcp-law-agg/mcp -> pkulaw-law-agg 且 Bearer 投影精确',
  pkDef.servers.length === 10
    && builtAgg.length === 1
    && builtAgg[0].regName === 'pkulaw-law-agg'
    && builtAgg[0].url === 'https://apim-gateway.pkulaw.com/mcp-law-agg/mcp'
    && builtAgg[0].headers.Authorization === `Bearer ${SYNTH_TOKEN}`,
  JSON.stringify({ regName: builtAgg[0]?.regName, url: builtAgg[0]?.url }));

// 2) Deterministic auth/quota error classifier
check('pkulaw/error-classifier', '401/403/429/90001/remaining points 均归类为确定性鉴权/配额错误',
  ['HTTP 401 Unauthorized', 'HTTP 403 Forbidden', '429 Too Many Requests', 'code 90001 quota exceeded', 'insufficient remaining points']
    .every((sample) => isMcpAuthQuotaErrorText(sample))
    && !isMcpAuthQuotaErrorText('socket timeout transient'),
  'deterministic classifier verified');

// 3) Live projection + 503 fail-closed + readOnlyHint policy + zero leak
const { server, state } = startSyntheticPkulawServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const router = new Router();
const dbPath = join(TMP, 'pkulaw-center.db');
const localPkDef = makeRemotePlugin({
  ...pkDef,
  urlTemplate: `http://127.0.0.1:${port}/{server}`,
});
const center = mountMcpCenterModule(router, { dbPath, plugins: [localPkDef] });
const provider = new McpToolProvider({ config: defaultMcpConfig() });

const callRoute = async (method, path, body) => {
  const m = router.resolve(method, path);
  try {
    return await m.handler({}, { params: m.params ?? {}, query: new URLSearchParams() }, body, undefined);
  } catch (err) {
    return { thrown: true, status: err?.status, code: err?.code, message: err?.message };
  }
};

try {
  // Missing keychain -> 503 fail-closed
  const noKc = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'pkulaw',
    fields: { token: SYNTH_TOKEN },
    servers: ['mcp-law-agg/mcp'],
  });
  check('pkulaw/no-keychain-503', '缺失 host.keychain 时安装 pkulaw 返回 503 fail-closed',
    noKc.thrown === true && noKc.status === 503 && noKc.code === 'capability_unavailable', JSON.stringify(noKc));

  const kc = makeKeychain();
  center.setKeychain(kc);
  center.setOnRegistryChanged(async () => {
    const projected = await center.projectEnabledServers();
    await provider.syncProjectedServers(projected.servers, { awaitConnect: true, secretValues: projected.secretValues });
  });

  const inst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'pkulaw',
    fields: { token: `Bearer ${SYNTH_TOKEN}` },
    servers: ['mcp-law-agg/mcp'],
  });
  const snap = provider.catalogSnapshot();
  const aggSrv = snap.servers.find((s) => s.id === 'pkulaw-law-agg');
  const roTool = snap.tools.find((t) => t.toolName === 'search_article');
  const wrTool = snap.tools.find((t) => t.toolName === 'sync_bookmark');

  check('pkulaw/live-agg-connect', '安装 pkulaw(mcp-law-agg/mcp) 自动投影并连接，去除重复 Bearer 前缀',
    inst.ok === true && aggSrv?.status === 'connected' && state.lastPath === '/mcp-law-agg/mcp'
      && state.lastAuth === `Bearer ${SYNTH_TOKEN}` && (await kc.get('mcp.plugin.pkulaw.token')) === `Bearer ${SYNTH_TOKEN}`,
    JSON.stringify({ status: aggSrv?.status, path: state.lastPath }));

  check('pkulaw/readonly-policy', '只读工具 readOnlyHint:true -> auto；写工具 -> on-request',
    roTool?.policy === 'auto' && wrTool?.policy === 'on-request',
    JSON.stringify({ ro: roTool?.policy, wr: wrTool?.policy }));

  const toolRes = await provider.callTool(roTool.toolId, { q: '民法典第509条' });
  check('pkulaw/tool-call', '通过投影连接执行 search_article 返回预期正文',
    JSON.stringify(toolRes).includes('pkulaw-law-agg') && JSON.stringify(toolRes).includes('509'),
    JSON.stringify(toolRes));

  const dbBytes = ['', '-wal', '-shm'].map((s) => { try { return readFileSync(dbPath + s); } catch { return Buffer.alloc(0); } });
  const leakSurface = JSON.stringify(snap) + Buffer.concat(dbBytes).toString('latin1');
  check('pkulaw/zero-secret-leak', '目录快照与 SQLite 字节零 SYNTH_TOKEN 残留',
    !leakSurface.includes(SYNTH_TOKEN), 'clean');
} finally {
  await provider.close();
  center.store.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}

process.exit(finish('probe-mcp-pkulaw'));
