#!/usr/bin/env node
/**
 * probe-mcp-yuandian — S2-C2 元典连接器验收门
 * （统一入口 /mcp + 三路分端点 /mcp/{law,case,company}/stream + host.keychain
 * 503 fail-closed + readOnlyHint:true 策略 + 5 章节法律调研报告契约 + 零密钥泄露）。
 *
 * 合成材料：全部凭据与本地回环端点均为探针合成值，零外网零真实凭据。
 * 用法：node probes/probe-mcp-yuandian.mjs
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
const { isCompleteLegalResearchReport } = await imp('mcp/research-workflow.js');

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c2-yuandian-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

const SYNTH_YD_KEY = 'PROBE-YUANDIAN-S2C2-KEY-8822';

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

function startSyntheticYuandianServer() {
  const seenPaths = new Set();
  const seenAuths = [];
  const toolsByPath = {
    '/mcp': [
      { name: 'yd_unified_search', description: 'Unified legal/case/company search', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false } },
      { name: 'yd_mutate_note', description: 'Write note', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true } },
    ],
    '/mcp/law/stream': [
      { name: 'yd_law_search', description: 'Statute search', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false } },
    ],
    '/mcp/case/stream': [
      { name: 'yd_case_search', description: 'Case search', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false } },
    ],
    '/mcp/company/stream': [
      { name: 'yd_company_search', description: 'Company search', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false } },
    ],
  };

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const urlPath = (req.url ?? '/').split('?')[0];
      const auth = String(req.headers.authorization ?? '');
      seenPaths.add(urlPath);
      seenAuths.push(auth);
      if (auth !== `Bearer ${SYNTH_YD_KEY}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      const msg = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (msg.id === undefined) { res.writeHead(202).end(); return; }
      let result = {};
      if (msg.method === 'initialize') {
        result = { protocolVersion: msg.params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'synthetic-yuandian', version: '1.0.0' } };
      } else if (msg.method === 'tools/list') {
        result = { tools: toolsByPath[urlPath] ?? [] };
      } else if (msg.method === 'tools/call') {
        result = { content: [{ type: 'text', text: JSON.stringify({ endpoint: urlPath, tool: msg.params?.name, ok: true }) }] };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });
  return { server, seenPaths, seenAuths };
}

// 1) Official catalog contract
const ydDef = MCP_PLUGINS.find((p) => p.id === 'yuandian');
const builtAll = ydDef.buildServers(['all', 'law', 'case', 'company'], () => SYNTH_YD_KEY);
check('yuandian/catalog-endpoints', 'MCP_PLUGINS.yuandian 映射统一入口 + 三路分端点 URL 精确且带 Bearer',
  builtAll.length === 4
    && builtAll[0].url === 'https://open.chineselaw.com/mcp'
    && builtAll[1].url === 'https://open.chineselaw.com/mcp/law/stream'
    && builtAll[2].url === 'https://open.chineselaw.com/mcp/case/stream'
    && builtAll[3].url === 'https://open.chineselaw.com/mcp/company/stream'
    && builtAll.every((s) => s.headers.Authorization === `Bearer ${SYNTH_YD_KEY}`),
  JSON.stringify(builtAll.map((s) => [s.regName, s.url])));

// 2) 5-section research report contract
const validReport = [
  '## 结论',
  '本案合同解除条件已成就，守约方有权主张解除合同并请求违约金及直接损失赔偿，但违约金过高部分存在司法酌减风险。',
  '## 法律依据',
  '《中华人民共和国民法典》第五百六十三条、第五百七十七条、第五百八十五条明确规定了法定解除条件与违约责任承担规则。',
  '## 相关案例',
  '参考最高人民法院及省高院同类商事买卖合同纠纷判例，逾期交付超过合理催告期且致合同目的落空的，法院通常支持解除。',
  '## 分析与风险提示',
  '需核验催告送达凭证、实际损失证据链及合同约定的管辖条款；如未能证明实际损失高于违约金，可能按实际损失百分之一百三十酌定。',
  '## 来源',
  '- 元典开放平台统一法律检索接口（合成测试来源，仅供探针验证 5 章节报告长度与结构契约）',
].join('\n');
check('yuandian/report-5-sections', '5 章节法律调研报告满足 isCompleteLegalResearchReport (>=300 字且含>=4 章节)',
  isCompleteLegalResearchReport(validReport) && !isCompleteLegalResearchReport('## 结论\n过短'),
  `len=${validReport.length}`);

// 3) Live projection + 503 fail-closed + readiness + zero leak
const { server, seenPaths, seenAuths } = startSyntheticYuandianServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const router = new Router();
const dbPath = join(TMP, 'yuandian-center.db');
const localYdDef = makeRemotePlugin({
  ...ydDef,
  urlTemplate: `http://127.0.0.1:${port}/mcp`,
  servers: [
    { key: 'all', regName: 'yuandian', label: '统一', defaultOn: true, url: `http://127.0.0.1:${port}/mcp` },
    { key: 'law', regName: 'yuandian-law', label: '法规', defaultOn: false, url: `http://127.0.0.1:${port}/mcp/law/stream` },
    { key: 'case', regName: 'yuandian-case', label: '案例', defaultOn: false, url: `http://127.0.0.1:${port}/mcp/case/stream` },
    { key: 'company', regName: 'yuandian-company', label: '企业', defaultOn: false, url: `http://127.0.0.1:${port}/mcp/company/stream` },
  ],
}, { Accept: 'application/json, text/event-stream' });

const center = mountMcpCenterModule(router, { dbPath, plugins: [localYdDef] });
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
  const noKc = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'yuandian',
    fields: { apiKey: SYNTH_YD_KEY },
  });
  check('yuandian/no-keychain-503', '缺失 host.keychain 时安装 yuandian 返回 503 fail-closed',
    noKc.thrown === true && noKc.status === 503 && noKc.code === 'capability_unavailable', JSON.stringify(noKc));

  const kc = makeKeychain();
  center.setKeychain(kc);
  center.setOnRegistryChanged(async () => {
    const projected = await center.projectEnabledServers();
    await provider.syncProjectedServers(projected.servers, { awaitConnect: true, secretValues: projected.secretValues });
  });

  const inst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
    pluginId: 'yuandian',
    fields: { apiKey: SYNTH_YD_KEY },
    servers: ['all', 'law', 'case', 'company'],
  });
  const snap = provider.catalogSnapshot();
  const connectedIds = snap.servers.filter((s) => s.status === 'connected').map((s) => s.id).sort();
  check('yuandian/live-4-endpoints', '统一入口与三路流式分端点全部投影连通',
    inst.ok === true
      && JSON.stringify(connectedIds) === JSON.stringify(['yuandian', 'yuandian-case', 'yuandian-company', 'yuandian-law'])
      && ['/mcp', '/mcp/law/stream', '/mcp/case/stream', '/mcp/company/stream'].every((p) => seenPaths.has(p))
      && seenAuths.every((a) => a === `Bearer ${SYNTH_YD_KEY}`),
    JSON.stringify({ connectedIds, seenPaths: [...seenPaths] }));

  const roTools = snap.tools.filter((t) => ['yd_unified_search', 'yd_law_search', 'yd_case_search', 'yd_company_search'].includes(t.toolName));
  const wrTool = snap.tools.find((t) => t.toolName === 'yd_mutate_note');
  check('yuandian/readonly-policy', '4 个只读工具均为 auto；写工具为 on-request',
    roTools.length === 4 && roTools.every((t) => t.policy === 'auto') && wrTool?.policy === 'on-request',
    JSON.stringify({ ro: roTools.map((t) => [t.toolName, t.policy]), wr: wrTool?.policy }));

  // Split case endpoint alone satisfies readiness
  await callRoute('POST', '/v1/juscite.mcp.center/plugins/yuandian/configure', { servers: ['case'] });
  center.setHealth(async () => ({ 'yuandian-case': { status: 'connected' } }));
  const readiness = await callRoute('GET', '/v1/juscite.mcp.center/readiness');
  check('yuandian/split-case-readiness', '仅选分端点 case 时案例就绪态返回 ready:true',
    readiness.ready === true, JSON.stringify(readiness));

  const dbBytes = ['', '-wal', '-shm'].map((s) => { try { return readFileSync(dbPath + s); } catch { return Buffer.alloc(0); } });
  const leakSurface = JSON.stringify(snap) + Buffer.concat(dbBytes).toString('latin1');
  check('yuandian/zero-secret-leak', '目录快照与 SQLite 字节零 SYNTH_YD_KEY 残留',
    !leakSurface.includes(SYNTH_YD_KEY), 'clean');
} finally {
  await provider.close();
  center.store.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}

process.exit(finish('probe-mcp-yuandian'));
