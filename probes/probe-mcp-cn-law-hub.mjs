#!/usr/bin/env node
/**
 * probe-mcp-cn-law-hub — S2-C4 中国官方法规库（cn-law-hub）验收门
 * （10 个官方数据源注册 + 无密钥免 keychain 安装 + 真 stdio MCP 握手 + 5 只读工具
 * 全部 readOnlyHint:true -> auto + 合成回环官方 API 查询 + M21 离线闸门拦截）。
 *
 * 合成材料：全部查询走本地回环模拟官方接口，零外网零凭据。
 * 用法：node probes/probe-mcp-cn-law-hub.mjs
 */
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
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
const { CN_LAW_HUB_SOURCES } = await imp('mcp/cn-law-hub-server.js');

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c4-cnlawhub-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

check('cn-law-hub/ten-sources', '注册全部 10 个官方公开法律数据源',
  CN_LAW_HUB_SOURCES.length === 10
    && ['npc', 'gov_rules', 'treaty', 'gov_policy', 'moj', 'party', 'mod', 'tax', 'mee', 'court']
      .every((id) => CN_LAW_HUB_SOURCES.some((s) => s.id === id)),
  JSON.stringify(CN_LAW_HUB_SOURCES.map((s) => s.id)));

const def = MCP_PLUGINS.find((p) => p.id === 'cn-law-hub');
check('cn-law-hub/catalog-keyless', 'MCP_PLUGINS.cn-law-hub 为免密 stdio（authMode=none, fields=[]）',
  def?.authMode === 'none' && def?.transport === 'stdio' && def?.fields.length === 0,
  JSON.stringify({ authMode: def?.authMode, transport: def?.transport, fields: def?.fields?.length }));

// Synthetic loopback official law API
let apiHits = 0;
const apiServer = createServer((req, res) => {
  apiHits += 1;
  const u = new URL(req.url ?? '/', 'http://127.0.0.1');
  res.writeHead(200, { 'content-type': 'application/json' });
  if (u.pathname === '/api/search') {
    res.end(JSON.stringify({ code: 200, rows: [{ id: 'synth-civil-code', title: '中华人民共和国民法典（合成桩）', source: u.searchParams.get('source') }] }));
    return;
  }
  if (u.pathname === '/api/article') {
    res.end(JSON.stringify({ id: u.searchParams.get('id'), article: u.searchParams.get('article'), text: '当事人应当按照约定全面履行自己的义务。（合成条文）' }));
    return;
  }
  res.end(JSON.stringify({ ok: true, path: u.pathname }));
});
await new Promise((r) => apiServer.listen(0, '127.0.0.1', r));
const port = apiServer.address().port;

const router = new Router();
const dbPath = join(TMP, 'cnlawhub.db');
const localDef = makeRemotePlugin({
  ...def,
  servers: [{
    ...def.servers[0],
    env: { JUSCITE_CN_LAW_HUB_BASE_URL: `http://127.0.0.1:${port}` },
  }],
});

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
  center.setOnRegistryChanged(async () => {
    const projected = await center.projectEnabledServers();
    await provider.syncProjectedServers(projected.servers, { awaitConnect: true, secretValues: projected.secretValues });
  });

  // 1) Keyless install WITHOUT host.keychain succeeds & connects over real stdio
  const inst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', { pluginId: 'cn-law-hub', fields: {} });
  const snap = provider.catalogSnapshot();
  const srv = snap.servers.find((s) => s.id === 'cn-law-hub');
  const expectedTools = ['search_laws', 'get_law_detail', 'query_article', 'preview_law', 'article_search'];
  const actualTools = snap.tools.filter((t) => t.serverId === 'cn-law-hub');

  check('cn-law-hub/stdio-handshake', '无 keychain 免密安装并完成真实 stdio MCP 握手',
    inst.ok === true && srv?.status === 'connected' && actualTools.length === 5,
    JSON.stringify({ status: srv?.status, tools: actualTools.map((t) => t.toolName) }));

  check('cn-law-hub/all-readonly-auto', '全部 5 个工具声明 readOnlyHint:true 且映射 policy=auto',
    expectedTools.every((name) => actualTools.some((t) => t.toolName === name && t.policy === 'auto')),
    JSON.stringify(actualTools.map((t) => [t.toolName, t.policy])));

  // 2) Execute search_laws + query_article against loopback fixture
  const searchRes = await provider.callTool('cn-law-hub/search_laws', { keyword: '民法典', source: 'npc' });
  const articleRes = await provider.callTool('cn-law-hub/query_article', { id: 'synth-civil-code', article: '第五百零九条' });
  check('cn-law-hub/loopback-query', 'search_laws 与 query_article 正常返回结构化官方法规数据',
    apiHits >= 2
      && String(searchRes?.content?.[0]?.text ?? '').includes('synth-civil-code')
      && String(articleRes?.content?.[0]?.text ?? '').includes('全面履行'),
    `hits=${apiHits}`);

  // 3) M21 offline gate blocks cn-law-hub calls & reconnects
  provider.setAssertOutbound((domain) => { throw new Error(`policy_blocked: offline mode blocks ${domain}`); });
  let blockedErr = '';
  try {
    await provider.callTool('cn-law-hub/search_laws', { keyword: '离线拦截' });
  } catch (err) {
    blockedErr = String(err?.message ?? err);
  }
  check('cn-law-hub/m21-offline-block', 'M21 离线闸门拦截 cn-law-hub 调用并返回 policy_blocked',
    blockedErr.includes('policy_blocked'), blockedErr);
} finally {
  await provider.close();
  center.store.close();
  apiServer.closeAllConnections();
  await new Promise((r) => apiServer.close(r));
}

process.exit(finish('probe-mcp-cn-law-hub'));
