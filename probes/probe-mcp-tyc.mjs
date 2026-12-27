#!/usr/bin/env node
/**
 * probe-mcp-tyc — S2-C6 天眼查（tyc）连接器验收门
 * （官方端点 https://mcp.tianyancha.com/mcp 修正 + 原始 Authorization 头无 Bearer 前缀 +
 * 拒收 Bearer 前缀回 401 + >100 工具触发 BM25 搜索代理模式 + host.keychain 503 fail-closed +
 * readOnlyHint:true 策略 + 原始密钥脱敏零泄露）。
 *
 * 合成材料：本地回环 Streamable HTTP 桩，零外网零真实凭据。
 * 用法：node probes/probe-mcp-tyc.mjs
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

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c6-tyc-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

const SYNTH_TYC_KEY = 'PROBE-TYC-S2C6-RAW-KEY-6644';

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

function startSyntheticTycServer() {
  const seenAuths = [];
  const tools = Array.from({ length: 120 }, (_, i) => ({
    name: `tyc_enterprise_query_${String(i + 1).padStart(3, '0')}`,
    description: `Read-only Tianyancha enterprise query #${i + 1}`,
    inputSchema: { type: 'object', properties: { company: { type: 'string' } } },
    annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
  }));
  tools.push({
    name: 'tyc_export_report',
    description: 'Write export action requiring explicit approval',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
  });

  let forceErrorEcho = false;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const auth = String(req.headers.authorization ?? '');
      seenAuths.push(auth);
      // Strictly reject Bearer prefix!
      if (auth.startsWith('Bearer ') || auth !== SYNTH_TYC_KEY) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `401 raw Authorization required; got ${auth}` }));
        return;
      }
      if (forceErrorEcho) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `upstream failure with key ${auth}` }));
        return;
      }
      const msg = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (msg.id === undefined) { res.writeHead(202).end(); return; }
      let result = {};
      if (msg.method === 'initialize') {
        result = { protocolVersion: msg.params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'synthetic-tyc', version: '1.0.0' } };
      } else if (msg.method === 'tools/list') {
        result = { tools };
      } else if (msg.method === 'tools/call') {
        result = { content: [{ type: 'text', text: JSON.stringify({ provider: 'tyc', company: msg.params?.arguments?.company ?? '' }) }] };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });

  return { server, seenAuths, setForceErrorEcho: (v) => { forceErrorEcho = v; } };
}

// 1) Official catalog contract check
const tycDef = MCP_PLUGINS.find((p) => p.id === 'tyc');
const builtRaw = tycDef.buildServers(['all'], () => `Bearer ${SYNTH_TYC_KEY}`);
check('tyc/catalog-fixed', 'MCP_PLUGINS.tyc 修正为 /mcp + authMode=raw + 剥离误粘 Bearer 前缀',
  tycDef?.urlTemplate === 'https://mcp.tianyancha.com/mcp'
    && tycDef?.authMode === 'raw'
    && builtRaw[0]?.url === 'https://mcp.tianyancha.com/mcp'
    && builtRaw[0]?.headers?.Authorization === SYNTH_TYC_KEY
    && !builtRaw[0]?.headers?.Authorization.startsWith('Bearer '),
  JSON.stringify({ url: builtRaw[0]?.url, authStartsBearer: builtRaw[0]?.headers?.Authorization?.startsWith('Bearer ') }));

const { server, seenAuths, setForceErrorEcho } = startSyntheticTycServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const router = new Router();
const dbPath = join(TMP, 'tyc-center.db');
const localTycDef = makeRemotePlugin({
  ...tycDef,
  urlTemplate: `http://127.0.0.1:${port}/mcp`,
}, { Accept: 'application/json, text/event-stream' });

const center = mountMcpCenterModule(router, { dbPath, plugins: [localTycDef] });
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
  // 2) Missing keychain -> 503 fail-closed
  const noKc = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'tyc',
    fields: { apiKey: SYNTH_TYC_KEY },
  });
  check('tyc/no-keychain-503', '缺失 host.keychain 时安装 tyc 返回 503 fail-closed',
    noKc.thrown === true && noKc.status === 503 && noKc.code === 'capability_unavailable', JSON.stringify(noKc));

  const kc = makeKeychain();
  center.setKeychain(kc);
  center.setOnRegistryChanged(async () => {
    const projected = await center.projectEnabledServers();
    await provider.syncProjectedServers(projected.servers, { awaitConnect: true, secretValues: projected.secretValues });
  });

  // 3) Install even with accidental 'Bearer ' prefix -> sends raw Authorization & connects!
  const inst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'tyc',
    fields: { apiKey: `Bearer ${SYNTH_TYC_KEY}` },
  });
  const snap = provider.catalogSnapshot();
  const tycSrv = snap.servers.find((s) => s.id === 'tyc');
  const roTool = snap.tools.find((t) => t.toolName === 'tyc_enterprise_query_001');
  const wrTool = snap.tools.find((t) => t.toolName === 'tyc_export_report');

  check('tyc/raw-auth-connect', '天眼查发送原始 Authorization 头（无 Bearer 前缀）并通过严格拒收 Bearer 的服务端',
    inst.ok === true
      && tycSrv?.status === 'connected'
      && seenAuths.length > 0
      && seenAuths.every((a) => a === SYNTH_TYC_KEY && !a.startsWith('Bearer ')),
    JSON.stringify({ status: tycSrv?.status, toolCount: tycSrv?.toolCount }));

  check('tyc/bm25-search-proxy', '>100 个工具（121 个）自动激活 BM25 搜索代理模式（search.active=true）',
    snap.tools.length === 121 && snap.search?.active === true,
    JSON.stringify({ toolCount: snap.tools.length, search: snap.search }));

  check('tyc/readonly-policy', '只读工具 readOnlyHint:true -> auto；写工具 -> on-request',
    roTool?.policy === 'auto' && wrTool?.policy === 'on-request',
    JSON.stringify({ ro: roTool?.policy, wr: wrTool?.policy }));

  // 4) Error echo redaction for raw secret
  setForceErrorEcho(true);
  await provider.refreshCatalog().catch(() => {});
  const errSnap = provider.catalogSnapshot();
  const dbBytes = ['', '-wal', '-shm'].map((s) => { try { return readFileSync(dbPath + s); } catch { return Buffer.alloc(0); } });
  const leakSurface = JSON.stringify(errSnap) + Buffer.concat(dbBytes).toString('latin1');
  check('tyc/zero-raw-secret-leak', '目录、故障诊断与 SQLite 字节零原始 API Key 残留',
    !leakSurface.includes(SYNTH_TYC_KEY), 'clean');
} finally {
  await provider.close();
  center.store.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}

process.exit(finish('probe-mcp-tyc'));
