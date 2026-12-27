#!/usr/bin/env node
/**
 * probe-mcp-anysearch — S2-C3 AnySearch 连接器验收门
 * （匿名免费免密连通 + 可选 API Key 经 host.keychain 升档 Bearer + 缺 keychain
 * 提交密钥时 503 fail-closed + readOnlyHint:true 策略 + 零密钥泄露）。
 *
 * 合成材料：全部凭据与本地回环端点均为探针合成值，零外网零真实凭据。
 * 用法：node probes/probe-mcp-anysearch.mjs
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

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c3-anysearch-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

const SYNTH_KEY = 'PROBE-ANYSEARCH-S2C3-KEY-7733';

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

function startSyntheticAnysearchServer() {
  const seenAuths = [];
  const tools = [
    {
      name: 'anysearch_web_legal',
      description: 'Read-only web and legal vertical search',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    },
    {
      name: 'anysearch_open_crawl',
      description: 'Open-world tool requiring explicit approval',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
      annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    },
  ];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const auth = req.headers.authorization ?? null;
      seenAuths.push(auth);
      if (auth !== null && auth !== `Bearer ${SYNTH_KEY}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid API Key' }));
        return;
      }
      const msg = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (msg.id === undefined) { res.writeHead(202).end(); return; }
      let result = {};
      if (msg.method === 'initialize') {
        result = { protocolVersion: msg.params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'synthetic-anysearch', version: '1.0.0' } };
      } else if (msg.method === 'tools/list') {
        result = { tools };
      } else if (msg.method === 'tools/call') {
        result = { content: [{ type: 'text', text: JSON.stringify({ authed: auth !== null, q: msg.params?.arguments?.q ?? '' }) }] };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });
  return { server, seenAuths };
}

const anyDef = MCP_PLUGINS.find((p) => p.id === 'anysearch');
check('anysearch/catalog-def', 'MCP_PLUGINS.anysearch 定义官方 URL + optional-bearer + 可选 apiKey 字段',
  anyDef?.urlTemplate === 'https://api.anysearch.com/mcp'
    && anyDef?.authMode === 'optional-bearer'
    && anyDef?.fields[0]?.required === false
    && anyDef?.buildServers(['all'], () => '')[0]?.headers?.Authorization === undefined
    && anyDef?.buildServers(['all'], () => SYNTH_KEY)[0]?.headers?.Authorization === `Bearer ${SYNTH_KEY}`,
  JSON.stringify({ url: anyDef?.urlTemplate, authMode: anyDef?.authMode }));

const { server, seenAuths } = startSyntheticAnysearchServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const router = new Router();
const dbPath = join(TMP, 'anysearch-center.db');
const localDef = makeRemotePlugin({
  ...anyDef,
  urlTemplate: `http://127.0.0.1:${port}/mcp`,
}, { Accept: 'application/json, text/event-stream' });

const center = mountMcpCenterModule(router, { dbPath, plugins: [localDef] });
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
  // 1) Submitting an API Key without keychain MUST fail-closed 503
  const fail503 = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'anysearch',
    fields: { apiKey: SYNTH_KEY },
  });
  check('anysearch/key-without-keychain-503', '缺 keychain 提交可选 API Key 返回 503 fail-closed',
    fail503.thrown === true && fail503.status === 503 && fail503.code === 'capability_unavailable', JSON.stringify(fail503));

  center.setOnRegistryChanged(async () => {
    const projected = await center.projectEnabledServers();
    await provider.syncProjectedServers(projected.servers, { awaitConnect: true, secretValues: projected.secretValues });
  });

  // 2) Anonymous install without keychain succeeds & sends zero Authorization header
  const anonInst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'anysearch',
    fields: {},
  });
  const anonSnap = provider.catalogSnapshot();
  const roTool = anonSnap.tools.find((t) => t.toolName === 'anysearch_web_legal');
  const owTool = anonSnap.tools.find((t) => t.toolName === 'anysearch_open_crawl');
  const anonCall = await provider.callTool(roTool.toolId, { q: '公司法' });

  check('anysearch/anonymous-connect', '无密钥匿名安装成功连通且不发 Authorization 头',
    anonInst.ok === true
      && anonSnap.servers.find((s) => s.id === 'anysearch')?.status === 'connected'
      && seenAuths.length > 0 && seenAuths.every((a) => a === null)
      && String(anonCall?.content?.[0]?.text ?? '').includes('"authed":false'),
    JSON.stringify({ auths: seenAuths.length, call: anonCall }));

  check('anysearch/readonly-policy', '只读工具 readOnlyHint:true -> auto；openWorld -> on-request',
    roTool?.policy === 'auto' && owTool?.policy === 'on-request',
    JSON.stringify({ ro: roTool?.policy, ow: owTool?.policy }));

  // 3) Configuring key without keychain MUST still fail-closed 503
  const cfgFail503 = await callRoute('POST', '/v1/juscite.mcp.center/plugins/anysearch/configure', {
    fields: { apiKey: SYNTH_KEY },
  });
  check('anysearch/configure-key-503', '缺 keychain 配置可选 API Key 返回 503 fail-closed',
    cfgFail503.thrown === true && cfgFail503.status === 503, JSON.stringify(cfgFail503));

  // 4) Upgrade to Bearer via host.keychain
  const kc = makeKeychain();
  center.setKeychain(kc);
  const cfgOk = await callRoute('POST', '/v1/juscite.mcp.center/plugins/anysearch/configure', {
    fields: { apiKey: SYNTH_KEY },
  });
  const authedCall = await provider.callTool(roTool.toolId, { q: '证券法' });
  check('anysearch/upgrade-bearer', '注入 host.keychain 配置可选 API Key 后自动升档 Bearer 鉴权',
    cfgOk.ok === true
      && (await kc.get('mcp.plugin.anysearch.apiKey')) === SYNTH_KEY
      && seenAuths.includes(`Bearer ${SYNTH_KEY}`)
      && String(authedCall?.content?.[0]?.text ?? '').includes('"authed":true'),
    JSON.stringify({ call: authedCall }));

  const dbBytes = ['', '-wal', '-shm'].map((s) => { try { return readFileSync(dbPath + s); } catch { return Buffer.alloc(0); } });
  const leakSurface = JSON.stringify(provider.catalogSnapshot()) + Buffer.concat(dbBytes).toString('latin1');
  check('anysearch/zero-secret-leak', '目录快照与 SQLite 字节零 SYNTH_KEY 残留',
    !leakSurface.includes(SYNTH_KEY), 'clean');
} finally {
  await provider.close();
  center.store.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}

process.exit(finish('probe-mcp-anysearch'));
