#!/usr/bin/env node
/**
 * probe-mcp-wk — S2-C5 威科先行（wk）连接器验收门
 * （官方端点 mcp.wkinfo.com.cn/mcp-servers/integrated/ + OAuth 授权登录全链
 * start -> callback -> keychain 令牌持久化 -> 投影连通 + 手动 Bearer 回退 +
 * 缺 host.keychain 时 503 fail-closed + readOnlyHint:true 策略 + 零令牌泄露）。
 *
 * 合成材料：本地回环 OAuth + Streamable HTTP 桩，零外网零真实凭据。
 * 用法：node probes/probe-mcp-wk.mjs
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

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c5-wk-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

const SYNTH_OAUTH_ACCESS = 'PROBE-WK-OAUTH-ACCESS-TOKEN-5511';
const SYNTH_MANUAL_BEARER = 'PROBE-WK-MANUAL-BEARER-TOKEN-5522';
const SYNTH_AUTH_CODE = 'probe-wk-auth-code-5533';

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

function startSyntheticWkOauthServer() {
  let origin = '';
  const seenAuths = [];
  const tools = [
    {
      name: 'wk_legal_search',
      description: 'Read-only WK legal and citation search',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    },
    {
      name: 'wk_save_folder',
      description: 'Write folder action requiring approval',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    },
  ];

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const urlPath = (req.url ?? '/').split('?')[0];
      const raw = Buffer.concat(chunks).toString('utf8');

      if (urlPath === '/.well-known/oauth-protected-resource' || urlPath === '/.well-known/oauth-protected-resource/mcp-servers/integrated/') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ resource: `${origin}/mcp-servers/integrated/`, authorization_servers: [origin] }));
        return;
      }
      if (urlPath === '/.well-known/oauth-authorization-server') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        }));
        return;
      }
      if (urlPath === '/register') {
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ client_id: 'wk-synth-client', token_endpoint_auth_method: 'none' }));
        return;
      }
      if (urlPath === '/token') {
        const params = new URLSearchParams(raw);
        if (params.get('code') !== SYNTH_AUTH_CODE) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ access_token: SYNTH_OAUTH_ACCESS, token_type: 'Bearer', expires_in: 3600 }));
        return;
      }

      if (urlPath === '/mcp-servers/integrated/') {
        const auth = String(req.headers.authorization ?? '');
        seenAuths.push(auth);
        if (auth !== `Bearer ${SYNTH_OAUTH_ACCESS}` && auth !== `Bearer ${SYNTH_MANUAL_BEARER}`) {
          res.writeHead(401, {
            'content-type': 'application/json',
            'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
        const msg = raw ? JSON.parse(raw) : {};
        if (msg.id === undefined) { res.writeHead(202).end(); return; }
        let result = {};
        if (msg.method === 'initialize') {
          result = { protocolVersion: msg.params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'synthetic-wk', version: '1.0.0' } };
        } else if (msg.method === 'tools/list') {
          result = { tools };
        } else if (msg.method === 'tools/call') {
          result = { content: [{ type: 'text', text: JSON.stringify({ provider: 'wk-integrated', authedBy: auth.includes(SYNTH_OAUTH_ACCESS) ? 'oauth' : 'bearer' }) }] };
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
        return;
      }
      res.writeHead(404).end();
    });
  });

  return { server, seenAuths, setOrigin: (o) => { origin = o; } };
}

const wkDef = MCP_PLUGINS.find((p) => p.id === 'wk');
check('wk/catalog-oauth', 'MCP_PLUGINS.wk 声明官方 URL + authMode=oauth + issuer=https://mcp.wkinfo.com.cn',
  wkDef?.urlTemplate === 'https://mcp.wkinfo.com.cn/mcp-servers/integrated/'
    && wkDef?.authMode === 'oauth'
    && wkDef?.oauth?.issuer === 'https://mcp.wkinfo.com.cn'
    && wkDef?.servers[0]?.regName === 'wk-integrated',
  JSON.stringify({ url: wkDef?.urlTemplate, authMode: wkDef?.authMode, oauth: wkDef?.oauth }));

const { server, seenAuths, setOrigin } = startSyntheticWkOauthServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
setOrigin(origin);

const router = new Router();
const dbPath = join(TMP, 'wk-center.db');
const localWkDef = makeRemotePlugin({
  ...wkDef,
  urlTemplate: `${origin}/mcp-servers/integrated/`,
  oauth: { issuer: origin, clientId: 'wk-synth-client' },
  servers: [{ key: 'integrated', regName: 'wk-integrated', label: '威科先行综合服务', defaultOn: true, url: `${origin}/mcp-servers/integrated/` }],
}, { Accept: 'application/json, text/event-stream' });

const center = mountMcpCenterModule(router, { dbPath, plugins: [localWkDef] });
const provider = new McpToolProvider({ config: defaultMcpConfig() });
center.setOauthProvider(provider);

const callRoute = async (method, path, body) => {
  const m = router.resolve(method, path);
  try {
    return await m.handler({}, { params: m.params ?? {}, query: new URLSearchParams() }, body, undefined);
  } catch (err) {
    return { thrown: true, status: err?.status, code: err?.code, message: err?.message };
  }
};

try {
  // 1) Missing keychain -> 503 fail-closed on install AND oauth.start
  const noKcInst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', { pluginId: 'wk', fields: {} });
  let oauthNoKcStatus = 0;
  try { await center.oauth.start({ serverId: 'wk-integrated', redirectUri: 'http://127.0.0.1:49999/cb' }); } catch (e) { oauthNoKcStatus = e?.status ?? 0; }
  check('wk/no-keychain-503', '缺 host.keychain 时安装 wk 与 oauth.start 均返回 503 fail-closed',
    noKcInst.thrown === true && noKcInst.status === 503 && oauthNoKcStatus === 503,
    JSON.stringify({ inst: noKcInst.status, oauth: oauthNoKcStatus }));

  const kc = makeKeychain();
  center.setKeychain(kc);
  center.setOnRegistryChanged(async () => {
    const projected = await center.projectEnabledServers();
    await provider.syncProjectedServers(projected.servers, { awaitConnect: true, secretValues: projected.secretValues });
  });

  // 2) Install wk (OAuth mode) -> project server with oauth config
  const inst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', { pluginId: 'wk', fields: {} });
  check('wk/install-projected-oauth', '安装 wk 后投影 wk-integrated 且携带 oauth.issuer 配置',
    inst.ok === true && provider.getConfig().servers['wk-integrated']?.oauth?.issuer === origin,
    JSON.stringify(provider.getConfig().servers['wk-integrated']?.oauth));

  // 3) OAuth start -> callback -> keychain stores OAuth access token -> refresh & connect!
  const started = await center.oauth.start({ serverId: 'wk-integrated', redirectUri: 'http://127.0.0.1:49999/cb' });
  const cb = await center.oauth.callback({
    serverId: 'wk-integrated',
    state: started.state,
    code: SYNTH_AUTH_CODE,
    issuer: origin,
    clientId: 'wk-synth-client',
  });
  await provider.refreshCatalog();
  const snap = provider.catalogSnapshot();
  const wkSrv = snap.servers.find((s) => s.id === 'wk-integrated');
  const roTool = snap.tools.find((t) => t.toolName === 'wk_legal_search');
  const wrTool = snap.tools.find((t) => t.toolName === 'wk_save_folder');
  const oauthCall = await provider.callTool(roTool.toolId, { q: '威科案例' });

  check('wk/oauth-full-flow', 'OAuth start -> callback -> host.keychain 令牌持久化 -> 连通并成功调用工具',
    started.status === 'pending' && Boolean(started.authorizationUrl)
      && cb.status === 'connected'
      && wkSrv?.status === 'connected'
      && [...kc.map.values()].some((v) => String(v).includes(SYNTH_OAUTH_ACCESS))
      && String(oauthCall?.content?.[0]?.text ?? '').includes('"authedBy":"oauth"'),
    JSON.stringify({ started: started.status, cb: cb.status, srv: wkSrv?.status }));

  check('wk/readonly-policy', '只读工具 readOnlyHint:true -> auto；写工具 -> on-request',
    roTool?.policy === 'auto' && wrTool?.policy === 'on-request',
    JSON.stringify({ ro: roTool?.policy, wr: wrTool?.policy }));

  // 4) Manual Bearer fallback via configure
  const cfg = await callRoute('POST', '/v1/juscite.mcp.center/plugins/wk/configure', {
    fields: { token: SYNTH_MANUAL_BEARER },
  });
  check('wk/manual-bearer-fallback', '手动配置 Bearer Token 落 host.keychain（mcp.plugin.wk.token）',
    cfg.ok === true && (await kc.get('mcp.plugin.wk.token')) === SYNTH_MANUAL_BEARER,
    JSON.stringify(cfg));

  const dbBytes = ['', '-wal', '-shm'].map((s) => { try { return readFileSync(dbPath + s); } catch { return Buffer.alloc(0); } });
  const leakSurface = JSON.stringify(provider.catalogSnapshot()) + Buffer.concat(dbBytes).toString('latin1');
  check('wk/zero-secret-leak', '目录快照与 SQLite 字节零 OAuth/Bearer 令牌残留',
    !leakSurface.includes(SYNTH_OAUTH_ACCESS) && !leakSurface.includes(SYNTH_MANUAL_BEARER),
    'clean');
} finally {
  await provider.close();
  center.store.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}

process.exit(finish('probe-mcp-wk'));
