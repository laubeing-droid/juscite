#!/usr/bin/env node
/**
 * probe-mcp-qcc — S2-C7 企查查（qcc）连接器验收门
 * （官方 5 核心流式端点 /mcp/{company,risk,regulation,case,tender}/stream +
 * Bearer 鉴权经 host.keychain + 503 fail-closed + configure 增选端点动态投影 +
 * readOnlyHint:true 策略 + M21 离线拦截 + 零密钥泄露）。
 *
 * 合成材料：本地回环 Streamable HTTP 桩，零外网零真实凭据。
 * 用法：node probes/probe-mcp-qcc.mjs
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

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c7-qcc-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

const SYNTH_QCC_KEY = 'PROBE-QCC-S2C7-KEY-7755';
const CORE_KEYS = ['company', 'risk', 'regulation', 'case', 'tender'];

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

function startSyntheticQccServer() {
  const seenPaths = new Set();
  const seenAuths = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const urlPath = (req.url ?? '/').split('?')[0];
      const auth = String(req.headers.authorization ?? '');
      seenPaths.add(urlPath);
      seenAuths.push(auth);
      if (auth !== `Bearer ${SYNTH_QCC_KEY}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      const channel = urlPath.split('/')[2] ?? 'unknown';
      const msg = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (msg.id === undefined) { res.writeHead(202).end(); return; }
      let result = {};
      if (msg.method === 'initialize') {
        result = { protocolVersion: msg.params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: `synthetic-qcc-${channel}`, version: '1.0.0' } };
      } else if (msg.method === 'tools/list') {
        result = {
          tools: [
            {
              name: `qcc_${channel}_query`,
              description: `Read-only QCC ${channel} query`,
              inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
              annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
            },
            ...(channel === 'company'
              ? [{
                  name: 'qcc_company_export',
                  description: 'Write export requiring approval',
                  inputSchema: { type: 'object', properties: {} },
                  annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
                }]
              : []),
          ],
        };
      } else if (msg.method === 'tools/call') {
        result = { content: [{ type: 'text', text: JSON.stringify({ channel, q: msg.params?.arguments?.q ?? '' }) }] };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });
  return { server, seenPaths, seenAuths };
}

// 1) Official catalog contract
const qccDef = MCP_PLUGINS.find((p) => p.id === 'qcc');
const builtCore = qccDef.buildServers(CORE_KEYS, () => SYNTH_QCC_KEY);
check('qcc/catalog-5-core', 'MCP_PLUGINS.qcc 映射 5 个核心流式端点 URL 与 regName 精确',
  builtCore.length === 5
    && builtCore[0].url === 'https://agent.qcc.com/mcp/company/stream' && builtCore[0].regName === 'qcc-company'
    && builtCore[1].url === 'https://agent.qcc.com/mcp/risk/stream' && builtCore[1].regName === 'qcc-risk'
    && builtCore[2].url === 'https://agent.qcc.com/mcp/regulation/stream' && builtCore[2].regName === 'qcc-legal-regulation'
    && builtCore[3].url === 'https://agent.qcc.com/mcp/case/stream' && builtCore[3].regName === 'qcc-legal-case'
    && builtCore[4].url === 'https://agent.qcc.com/mcp/tender/stream' && builtCore[4].regName === 'qcc-tender'
    && builtCore.every((s) => s.headers.Authorization === `Bearer ${SYNTH_QCC_KEY}`),
  JSON.stringify(builtCore.map((s) => [s.regName, s.url])));

const { server, seenPaths, seenAuths } = startSyntheticQccServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const router = new Router();
const dbPath = join(TMP, 'qcc-center.db');
const localQccDef = makeRemotePlugin({
  ...qccDef,
  urlTemplate: `http://127.0.0.1:${port}/mcp/{server}/stream`,
});

const center = mountMcpCenterModule(router, { dbPath, plugins: [localQccDef] });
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
    pluginId: 'qcc',
    fields: { apiKey: SYNTH_QCC_KEY },
  });
  check('qcc/no-keychain-503', '缺失 host.keychain 时安装 qcc 返回 503 fail-closed',
    noKc.thrown === true && noKc.status === 503 && noKc.code === 'capability_unavailable', JSON.stringify(noKc));

  const kc = makeKeychain();
  center.setKeychain(kc);
  center.setOnRegistryChanged(async () => {
    const projected = await center.projectEnabledServers();
    await provider.syncProjectedServers(projected.servers, { awaitConnect: true, secretValues: projected.secretValues });
  });

  // 3) Default install connects company + risk (2 defaultOn servers)
  const inst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'qcc',
    fields: { apiKey: SYNTH_QCC_KEY },
  });
  const snapDefault = provider.catalogSnapshot();
  check('qcc/default-2-connect', '默认安装仅投影并连通 company + risk 两项默认服务',
    inst.ok === true
      && JSON.stringify(snapDefault.servers.map((s) => s.id).sort()) === JSON.stringify(['qcc-company', 'qcc-risk'])
      && snapDefault.servers.every((s) => s.status === 'connected'),
    JSON.stringify(snapDefault.servers.map((s) => [s.id, s.status])));

  // 4) Configure to all 5 core endpoints -> dynamically connects all 5!
  const cfg = await callRoute('POST', '/v1/juscite.mcp.center/plugins/qcc/configure', { servers: CORE_KEYS });
  const snap5 = provider.catalogSnapshot();
  const connected5 = snap5.servers.filter((s) => s.status === 'connected').map((s) => s.id).sort();
  check('qcc/configure-5-core', 'configure 增选 5 核心流式端点后全部动态投影连通',
    cfg.ok === true
      && JSON.stringify(connected5) === JSON.stringify(['qcc-company', 'qcc-legal-case', 'qcc-legal-regulation', 'qcc-risk', 'qcc-tender'])
      && CORE_KEYS.every((k) => seenPaths.has(`/mcp/${k}/stream`))
      && seenAuths.every((a) => a === `Bearer ${SYNTH_QCC_KEY}`),
    JSON.stringify({ connected5, seenPaths: [...seenPaths] }));

  const roTools = snap5.tools.filter((t) => t.toolName.endsWith('_query'));
  const wrTool = snap5.tools.find((t) => t.toolName === 'qcc_company_export');
  check('qcc/readonly-policy', '5 个只读查询工具为 auto；写工具为 on-request',
    roTools.length === 5 && roTools.every((t) => t.policy === 'auto') && wrTool?.policy === 'on-request',
    JSON.stringify({ ro: roTools.map((t) => [t.toolName, t.policy]), wr: wrTool?.policy }));

  // 5) M21 offline gate blocks QCC tool call
  provider.setAssertOutbound((domain) => { throw new Error(`policy_blocked: offline blocks ${domain}`); });
  let blockedErr = '';
  try {
    await provider.callTool('qcc-company/qcc_company_query', { q: '离线测试' });
  } catch (err) {
    blockedErr = String(err?.message ?? err);
  }
  check('qcc/m21-offline-block', 'M21 离线闸门拦截 QCC 出站调用',
    blockedErr.includes('policy_blocked'), blockedErr);

  const dbBytes = ['', '-wal', '-shm'].map((s) => { try { return readFileSync(dbPath + s); } catch { return Buffer.alloc(0); } });
  const leakSurface = JSON.stringify(snap5) + Buffer.concat(dbBytes).toString('latin1');
  check('qcc/zero-secret-leak', '目录快照与 SQLite 字节零 SYNTH_QCC_KEY 残留',
    !leakSurface.includes(SYNTH_QCC_KEY), 'clean');
} finally {
  await provider.close();
  center.store.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}

process.exit(finish('probe-mcp-qcc'));
