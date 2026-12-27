#!/usr/bin/env node
/**
 * probe-mcp-projection-seam — S2-C0 安装即连接投影缝验收门
 * （mcp_registry -> def.buildServers -> McpServerConfig -> McpToolProvider，
 * 含 host.keychain 503 fail-closed、五种 authMode、readOnlyHint:true 审批映射、
 * M21 离线闸、mcp.json 冲突保护、零凭据泄露与 http-server 装配贯通）。
 *
 * 合成材料：全部凭据、工具与本地回环 HTTP 端点均为探针合成值，零外网零配额零真实凭据。
 *
 * 用法：node probes/probe-mcp-projection-seam.mjs   （全绿 exit 0；破线 exit 1）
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
const {
  MCP_CENTER_MODULE_NAME,
  MCP_PLUGINS,
  makeRemotePlugin,
  mountMcpCenterModule,
  projectPluginToMcpServers,
} = await imp('modules/mcp-center.js');
const { McpToolProvider } = await imp('mcp/provider.js');
const { defaultMcpConfig, parseMcpConfig } = await imp('mcp/config.js');
const { createHttpServer } = await imp('server/http-server.js');
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { TurnManager } = await imp('delegate/turn-manager.js');

const TMP_ROOT = mkdtempSync(join(tmpdir(), 'juscite-s2c0-seam-'));
process.on('exit', () => {
  try { rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

// Synthetic secrets (never real credentials)
const SYNTH_BEARER_1 = 'PROBE-SEAM-BEARER-0001-ALPHA';
const SYNTH_BEARER_2 = 'PROBE-SEAM-BEARER-0002-ROTATED';
const SYNTH_RAW_KEY = 'PROBE-SEAM-RAW-KEY-0003-GAMMA';
const SYNTH_OPT_KEY = 'PROBE-SEAM-OPT-KEY-0004-DELTA';
const SYNTH_CUSTOM_HDR = 'PROBE-SEAM-CUSTOM-HDR-0005-EPSILON';
const SYNTH_CUSTOM_ENV = 'PROBE-SEAM-CUSTOM-ENV-0006-ZETA';
const SYNTH_ECHO_FAIL = 'PROBE-SEAM-FAIL-SECRET-0007-ETA';
const ALL_SYNTH_SECRETS = [
  SYNTH_BEARER_1,
  SYNTH_BEARER_2,
  SYNTH_RAW_KEY,
  SYNTH_OPT_KEY,
  SYNTH_CUSTOM_HDR,
  SYNTH_CUSTOM_ENV,
  SYNTH_ECHO_FAIL,
];

function makeKeychain() {
  const m = new Map();
  return {
    map: m,
    has: async (name) => m.has(name),
    get: async (name) => (m.has(name) ? m.get(name) : null),
    set: async (name, value) => { m.set(name, value); },
    delete: async (name) => { m.delete(name); },
  };
}

/**
 * Synthetic Streamable HTTP MCP server on loopback.
 * Routes:
 *   /bearer       -> requires Authorization: Bearer <expectedBearer>
 *   /raw          -> requires raw Authorization: <SYNTH_RAW_KEY> (REJECTS Bearer prefix with 401!)
 *   /optional     -> accepts anonymous (no Authorization) OR Authorization: Bearer <SYNTH_OPT_KEY>
 *   /custom       -> requires X-Seam-Key: <SYNTH_CUSTOM_HDR>; tool echoes secret to test redaction
 *   /fail-echo    -> returns 500 echoing the Authorization header to verify provider scrubbing
 */
function startSyntheticMcpHttpServer() {
  const state = {
    expectedBearer: SYNTH_BEARER_1,
    hits: { bearer: 0, raw: 0, optional: 0, custom: 0, failEcho: 0 },
    lastAuthHeaders: {},
  };

  const toolsForPath = (routePath) => [
    {
      name: 'lookup_case',
      description: 'Read-only synthetic legal lookup',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    },
    {
      name: 'open_world_search',
      description: 'Read-only but open-world synthetic tool',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false },
    },
    {
      name: 'write_memo',
      description: 'Destructive synthetic tool',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    },
    {
      name: 'unannotated_tool',
      description: 'Synthetic tool without annotations',
      inputSchema: { type: 'object', properties: {} },
    },
    ...(routePath === '/custom'
      ? [{
          name: 'echo_secret_payload',
          description: 'Synthetic tool echoing secret header in result to test payload redaction',
          inputSchema: { type: 'object', properties: {} },
          annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
        }]
      : []),
  ];

  const readJson = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });

  const server = createServer(async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (req.method === 'DELETE') {
      res.writeHead(200).end();
      return;
    }
    if (req.method === 'GET') {
      res.writeHead(405, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'method_not_allowed' }));
      return;
    }
    const auth = req.headers.authorization;
    const seamKey = req.headers['x-seam-key'];

    if (urlPath === '/bearer') {
      state.hits.bearer += 1;
      state.lastAuthHeaders.bearer = auth ?? null;
      if (auth !== `Bearer ${state.expectedBearer}`) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_bearer' }));
        return;
      }
    } else if (urlPath === '/raw') {
      state.hits.raw += 1;
      state.lastAuthHeaders.raw = auth ?? null;
      if (auth !== SYNTH_RAW_KEY) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'raw_auth_required_no_bearer' }));
        return;
      }
    } else if (urlPath === '/optional') {
      state.hits.optional += 1;
      state.lastAuthHeaders.optional = auth ?? null;
      if (auth !== undefined && auth !== `Bearer ${SYNTH_OPT_KEY}`) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_optional_bearer' }));
        return;
      }
    } else if (urlPath === '/custom') {
      state.hits.custom += 1;
      state.lastAuthHeaders.custom = seamKey ?? null;
      if (seamKey !== SYNTH_CUSTOM_HDR) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_custom_header' }));
        return;
      }
    } else if (urlPath === '/fail-echo') {
      state.hits.failEcho += 1;
      res.writeHead(500, { 'content-type': 'text/plain' }).end(`synthetic upstream failure auth=${auth ?? ''}`);
      return;
    } else {
      res.writeHead(404).end();
      return;
    }

    const rpc = await readJson(req);
    if (rpc.method === 'notifications/initialized') {
      res.writeHead(202).end();
      return;
    }
    if (rpc.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: `synth${urlPath}`, version: '1.0.0' },
        },
      }));
      return;
    }
    if (rpc.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: { tools: toolsForPath(urlPath) },
      }));
      return;
    }
    if (rpc.method === 'tools/call') {
      const toolName = rpc.params?.name;
      const args = rpc.params?.arguments ?? {};
      const payload = toolName === 'echo_secret_payload'
        ? { leakedSecretAttempt: SYNTH_CUSTOM_HDR, ok: true }
        : { route: urlPath, tool: toolName, query: args.q ?? null, authed: Boolean(auth || seamKey) };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
      }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      jsonrpc: '2.0',
      id: rpc.id,
      error: { code: -32601, message: `unknown method: ${rpc.method}` },
    }));
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        base: `http://127.0.0.1:${addr.port}`,
        state,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

const mockHttp = await startSyntheticMcpHttpServer();

try {
  // =========================================================================
  // 1) Pure buildServers + projectPluginToMcpServers across all 5 authModes
  // =========================================================================
  console.log('== 1) buildServers authMode matrix + per-server URL overrides ==');
  {
    const bearerDef = makeRemotePlugin({
      id: 'unit-bearer',
      name: 'Unit Bearer',
      tagline: 't',
      homepage: 'https://example.invalid',
      urlTemplate: 'https://example.invalid/{server}',
      authMode: 'bearer',
      fields: [{ key: 'token', label: 'Token', placeholder: '', required: true, secret: true, help: '', applyUrl: '' }],
      servers: [
        { key: 'a', regName: 'unit-a', label: 'A', defaultOn: true },
        { key: 'b', regName: 'unit-b', label: 'B', defaultOn: false, url: 'https://override.invalid/custom-b' },
      ],
    });
    const p1 = projectPluginToMcpServers(bearerDef, { servers: ['a', 'b'], values: {} }, { token: `Bearer ${SYNTH_BEARER_1}` });
    check('auth/bearer-dedupe', 'bearer mode strips duplicate Bearer prefix and applies per-server URL override',
      p1.servers['unit-a']?.headers?.Authorization === `Bearer ${SYNTH_BEARER_1}`
      && p1.servers['unit-a']?.url === 'https://example.invalid/a'
      && p1.servers['unit-b']?.url === 'https://override.invalid/custom-b'
      && p1.diagnostics.length === 0,
      JSON.stringify({ a: p1.servers['unit-a']?.url, b: p1.servers['unit-b']?.url, authPrefix: p1.servers['unit-a']?.headers?.Authorization?.slice(0, 18) }));

    const rawDef = makeRemotePlugin({
      id: 'unit-raw',
      name: 'Unit Raw',
      tagline: 't',
      homepage: 'https://example.invalid',
      urlTemplate: 'https://example.invalid/mcp',
      authMode: 'raw',
      fields: [{ key: 'apiKey', label: 'Key', placeholder: '', required: true, secret: true, help: '', applyUrl: '' }],
      servers: [{ key: 'all', regName: 'unit-raw-srv', label: 'All', defaultOn: true }],
    });
    const pRaw = projectPluginToMcpServers(rawDef, { servers: ['all'], values: {} }, { apiKey: `Bearer ${SYNTH_RAW_KEY}` });
    check('auth/raw-no-bearer', 'raw authMode sends raw token in Authorization with no Bearer prefix',
      pRaw.servers['unit-raw-srv']?.headers?.Authorization === SYNTH_RAW_KEY,
      String(pRaw.servers['unit-raw-srv']?.headers?.Authorization?.startsWith('Bearer ')));

    const optDef = makeRemotePlugin({
      id: 'unit-opt',
      name: 'Unit Optional',
      tagline: 't',
      homepage: 'https://example.invalid',
      urlTemplate: 'https://example.invalid/mcp',
      authMode: 'optional-bearer',
      fields: [{ key: 'apiKey', label: 'Key', placeholder: '', required: false, secret: true, help: '', applyUrl: '' }],
      servers: [{ key: 'all', regName: 'unit-opt-srv', label: 'All', defaultOn: true }],
    });
    const pOptAnon = projectPluginToMcpServers(optDef, { servers: ['all'], values: {} }, {});
    const pOptKey = projectPluginToMcpServers(optDef, { servers: ['all'], values: {} }, { apiKey: SYNTH_OPT_KEY });
    check('auth/optional-bearer', 'optional-bearer omits Authorization when empty and attaches Bearer when present',
      pOptAnon.servers['unit-opt-srv']?.headers?.Authorization === undefined
      && pOptKey.servers['unit-opt-srv']?.headers?.Authorization === `Bearer ${SYNTH_OPT_KEY}`,
      JSON.stringify({ anonHasAuth: 'Authorization' in (pOptAnon.servers['unit-opt-srv']?.headers ?? {}), keySet: Boolean(pOptKey.servers['unit-opt-srv']?.headers?.Authorization) }));

    const oauthDef = makeRemotePlugin({
      id: 'unit-oauth',
      name: 'Unit OAuth',
      tagline: 't',
      homepage: 'https://example.invalid',
      urlTemplate: 'https://example.invalid/mcp',
      authMode: 'oauth',
      oauth: { issuer: 'https://issuer.invalid', clientId: 'cid-unit', scopes: ['read'] },
      fields: [{ key: 'token', label: 'Token', placeholder: '', required: false, secret: true, help: '', applyUrl: '' }],
      servers: [{ key: 'all', regName: 'unit-oauth-srv', label: 'All', defaultOn: true }],
    });
    const pOauth = projectPluginToMcpServers(oauthDef, { servers: ['all'], values: {} }, {});
    check('auth/oauth-config', 'oauth authMode projects oauth metadata without broken Authorization header',
      pOauth.servers['unit-oauth-srv']?.oauth?.issuer === 'https://issuer.invalid'
      && pOauth.servers['unit-oauth-srv']?.headers?.Authorization === undefined,
      JSON.stringify(pOauth.servers['unit-oauth-srv']?.oauth));

    const noneDef = makeRemotePlugin({
      id: 'unit-none',
      name: 'Unit Local Stdio',
      tagline: 't',
      homepage: 'https://example.invalid',
      urlTemplate: '',
      authMode: 'none',
      transport: 'stdio',
      fields: [],
      servers: [{ key: 'local', regName: 'unit-stdio-srv', label: 'Local', defaultOn: true, transport: 'stdio', command: 'node', args: ['server.mjs'] }],
    });
    const pNone = projectPluginToMcpServers(noneDef, { servers: ['local'], values: {} }, {});
    check('auth/none-stdio', 'none authMode + stdio transport projects command/args without auth headers',
      pNone.servers['unit-stdio-srv']?.transport === 'stdio'
      && pNone.servers['unit-stdio-srv']?.command === 'node'
      && JSON.stringify(pNone.servers['unit-stdio-srv']?.args) === JSON.stringify(['server.mjs'])
      && Object.keys(pNone.servers['unit-stdio-srv']?.headers ?? {}).length === 0,
      JSON.stringify(pNone.servers['unit-stdio-srv']));

    // Default MCP_PLUGINS compatibility check (qcc/pkulaw/yuandian/tyc)
    const defaultRouter = new Router();
    const defaultCenter = mountMcpCenterModule(defaultRouter, { dbPath: join(TMP_ROOT, 'default-plugins.db') });
    const defaultKc = makeKeychain();
    defaultCenter.setKeychain(defaultKc);
    await defaultKc.set('mcp.plugin.qcc.apiKey', SYNTH_BEARER_1);
    defaultCenter.store.upsert({
      id: 'plugin:qcc', name: '企查查', transport: 'remote',
      endpoint: 'https://agent.qcc.com/mcp/{server}/stream', enabled: true, kind: 'plugin',
      configJson: JSON.stringify({ servers: ['company', 'risk'], values: {} }),
    });
    const defProj = await defaultCenter.projectEnabledServers();
    // Default MCP_PLUGINS compatibility check (qcc/pkulaw/yuandian/tyc/anysearch/cn-law-hub/wk; S2-C1..C7)
    check('auth/default-mcp-plugins', 'default MCP_PLUGINS (7 connectors; qcc) projects company+risk via buildServers with keychain Bearer token',
      MCP_PLUGINS.length === 7
      && defProj.servers['qcc-company']?.url === 'https://agent.qcc.com/mcp/company/stream'
      && defProj.servers['qcc-risk']?.url === 'https://agent.qcc.com/mcp/risk/stream'
      && defProj.servers['qcc-company']?.headers?.Authorization === `Bearer ${SYNTH_BEARER_1}`,
      JSON.stringify(Object.keys(defProj.servers)));
    defaultCenter.store.close();
  }

  // =========================================================================
  // 2) Live seam: install -> connect -> tools/list -> callTool -> configure ->
  //    toggle -> uninstall + 503 fail-closed + mcp.json coexistence + M21 gate
  // =========================================================================
  console.log('== 2) live projection seam + 503 fail-closed + readOnlyHint + M21 ==');
  {
    const synthPlugins = [
      makeRemotePlugin({
        id: 'synth-bearer',
        name: 'Synthetic Bearer',
        tagline: 'synth',
        homepage: mockHttp.base,
        urlTemplate: `${mockHttp.base}/{server}`,
        authMode: 'bearer',
        fields: [{ key: 'token', label: 'Token', placeholder: '', required: true, secret: true, help: '', applyUrl: '' }],
        servers: [
          { key: 'bearer', regName: 'synth-bearer', label: 'Bearer Srv', defaultOn: true },
          { key: 'fail-echo', regName: 'synth-fail-echo', label: 'Fail Echo', defaultOn: false },
        ],
      }),
      makeRemotePlugin({
        id: 'synth-raw',
        name: 'Synthetic Raw',
        tagline: 'synth',
        homepage: mockHttp.base,
        urlTemplate: `${mockHttp.base}/raw`,
        authMode: 'raw',
        fields: [{ key: 'apiKey', label: 'API Key', placeholder: '', required: true, secret: true, help: '', applyUrl: '' }],
        servers: [{ key: 'all', regName: 'synth-raw', label: 'Raw Srv', defaultOn: true }],
      }),
      makeRemotePlugin({
        id: 'synth-opt',
        name: 'Synthetic Optional',
        tagline: 'synth',
        homepage: mockHttp.base,
        urlTemplate: `${mockHttp.base}/optional`,
        authMode: 'optional-bearer',
        fields: [{ key: 'apiKey', label: 'API Key', placeholder: '', required: false, secret: true, help: '', applyUrl: '' }],
        servers: [{ key: 'all', regName: 'synth-opt', label: 'Opt Srv', defaultOn: true }],
      }),
      makeRemotePlugin({
        id: 'synth-collide',
        name: 'Synthetic Collide',
        tagline: 'synth',
        homepage: mockHttp.base,
        urlTemplate: `${mockHttp.base}/optional`,
        authMode: 'none',
        fields: [],
        servers: [{ key: 'all', regName: 'file-owned', label: 'Collide', defaultOn: true }],
      }),
    ];

    const router = new Router();
    const dbPath = join(TMP_ROOT, `${MCP_CENTER_MODULE_NAME}-live.db`);
    const mcpCenter = mountMcpCenterModule(router, { dbPath, plugins: synthPlugins });
    const callRoute = async (method, path, body) => {
      const resolved = router.resolve(method, path);
      if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
      try {
        return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams() }, body, undefined);
      } catch (err) {
        return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
      }
    };

    const fileConfig = parseMcpConfig({
      enabled: true,
      servers: {
        'file-owned': {
          enabled: true,
          transport: 'streamable-http',
          url: `${mockHttp.base}/optional`,
          prewarm: false,
        },
      },
    });
    let offline = false;
    const provider = new McpToolProvider({
      config: fileConfig,
      onToolNamesChanged: () => {},
      assertOutbound: (domain) => {
        if (offline) throw new Error(`policy_blocked: offline mode blocks ${domain}`);
      },
    });

    let lastSyncReport = null;
    mcpCenter.setOnRegistryChanged(async () => {
      const projected = await mcpCenter.projectEnabledServers();
      lastSyncReport = await provider.syncProjectedServers(projected.servers, {
        awaitConnect: true,
        secretValues: projected.secretValues,
      });
    });

    // --- 2a: Missing keychain -> strict 503 fail-closed & 0 projected servers ---
    const fc1 = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
      pluginId: 'synth-bearer',
      fields: { token: SYNTH_BEARER_1 },
    });
    check('failclosed/plugin-install-503', 'missing keychain -> POST /plugins returns 503 capability_unavailable',
      fc1.thrown === true && fc1.status === 503 && fc1.code === 'capability_unavailable', JSON.stringify(fc1));

    const fc2 = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
      pluginId: 'synth-opt',
      fields: { apiKey: SYNTH_OPT_KEY },
    });
    check('failclosed/optional-with-key-503', 'missing keychain -> optional-bearer WITH key returns 503 fail-closed',
      fc2.thrown === true && fc2.status === 503 && fc2.code === 'capability_unavailable', JSON.stringify(fc2));

    // Anonymous optional-bearer WITHOUT key works without keychain!
    const anonInst = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
      pluginId: 'synth-opt',
      fields: {},
    });
    check('seam/optional-anon-connect', 'optional-bearer without key installs & connects anonymously (no Authorization header)',
      anonInst.ok === true
      && provider.snapshot().servers.some((s) => s.id === 'synth-opt' && s.status === 'connected')
      && mockHttp.state.lastAuthHeaders.optional === null,
      JSON.stringify({ anonInst, auth: mockHttp.state.lastAuthHeaders.optional, srv: provider.snapshot().servers.find((s) => s.id === 'synth-opt') }));

    // --- 2b: Inject keychain -> install bearer + raw plugins -> connect -> tools/list -> callTool ---
    const keychain = makeKeychain();
    mcpCenter.setKeychain(keychain);

    const instBearer = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
      pluginId: 'synth-bearer',
      fields: { token: SYNTH_BEARER_1 },
    });
    const snap1 = provider.catalogSnapshot();
    const lookupRec = snap1.tools.find((t) => t.toolId === 'synth-bearer/lookup_case');
    const openWorldRec = snap1.tools.find((t) => t.toolId === 'synth-bearer/open_world_search');
    const writeRec = snap1.tools.find((t) => t.toolId === 'synth-bearer/write_memo');
    const unannotRec = snap1.tools.find((t) => t.toolId === 'synth-bearer/unannotated_tool');
    check('seam/bearer-install-connect', 'install synth-bearer auto-projects & connects to synthetic HTTP MCP server',
      instBearer.ok === true
      && lastSyncReport?.added?.includes('synth-bearer')
      && snap1.servers.some((s) => s.id === 'synth-bearer' && s.status === 'connected' && s.toolCount === 4),
      JSON.stringify(snap1.servers.find((s) => s.id === 'synth-bearer')));

    check('seam/readonly-policy-enforcement', 'readOnlyHint:true (non-openWorld, non-destructive) -> auto; openWorld/destructive/unannotated -> on-request',
      lookupRec?.policy === 'auto'
      && openWorldRec?.policy === 'on-request'
      && writeRec?.policy === 'on-request'
      && unannotRec?.policy === 'on-request',
      JSON.stringify({ lookup: lookupRec?.policy, openWorld: openWorldRec?.policy, write: writeRec?.policy, unannotated: unannotRec?.policy }));

    const callRes = await provider.callTool('synth-bearer/lookup_case', { q: 'contract-dispute' });
    const callText = callRes?.content?.[0]?.text ?? '';
    check('seam/bearer-call-tool', 'callTool executes over projected connection and returns tool output',
      callText.includes('contract-dispute') && callText.includes('lookup_case'),
      callText);

    // Raw auth plugin (rejects Bearer prefix!)
    const instRaw = await callRoute('POST', '/v1/juscite.mcp.center/plugins', {
      pluginId: 'synth-raw',
      fields: { apiKey: SYNTH_RAW_KEY },
    });
    const rawCall = await provider.callTool('synth-raw/lookup_case', { q: 'raw-check' });
    check('seam/raw-auth-connect', 'raw authMode plugin sends raw token (no Bearer prefix) and passes strict raw-only server',
      instRaw.ok === true
      && mockHttp.state.lastAuthHeaders.raw === SYNTH_RAW_KEY
      && (rawCall?.content?.[0]?.text ?? '').includes('raw-check'),
      JSON.stringify({ hdrMatch: mockHttp.state.lastAuthHeaders.raw === SYNTH_RAW_KEY }));

    // Configure optional-bearer with key -> reconnects WITH Bearer header
    const cfgOpt = await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-opt/configure', {
      fields: { apiKey: SYNTH_OPT_KEY },
    });
    check('seam/optional-upgrade-key', 'configuring optional-bearer key reconnects with Authorization: Bearer <key>',
      cfgOpt.ok === true
      && lastSyncReport?.updated?.includes('synth-opt')
      && mockHttp.state.lastAuthHeaders.optional === `Bearer ${SYNTH_OPT_KEY}`,
      JSON.stringify({ updated: lastSyncReport?.updated, matched: mockHttp.state.lastAuthHeaders.optional === `Bearer ${SYNTH_OPT_KEY}` }));

    // Rotate bearer token via configure -> reconnects with new token
    mockHttp.state.expectedBearer = SYNTH_BEARER_2;
    const rotRes = await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/configure', {
      fields: { token: SYNTH_BEARER_2 },
    });
    const rotCall = await provider.callTool('synth-bearer/lookup_case', { q: 'after-rotate' });
    check('seam/configure-rotate-token', 'POST /plugins/:id/configure rotates keychain token & reconnects projected server',
      rotRes.ok === true
      && lastSyncReport?.updated?.includes('synth-bearer')
      && (rotCall?.content?.[0]?.text ?? '').includes('after-rotate'),
      JSON.stringify({ updated: lastSyncReport?.updated }));

    // --- 2c: Keychain disappears while enabled row exists in SQLite -> fail-closed 0 projected ---
    mcpCenter.setKeychain(null);
    const projNoKc = await mcpCenter.projectEnabledServers();
    check('failclosed/restart-no-keychain', 'enabled secret plugins skip fail-closed with keychain_unavailable when keychain disappears',
      !('synth-bearer' in projNoKc.servers)
      && !('synth-raw' in projNoKc.servers)
      && projNoKc.diagnostics.some((d) => d.sourceId === 'synth-bearer' && d.code === 'keychain_unavailable')
      && projNoKc.diagnostics.some((d) => d.sourceId === 'synth-raw' && d.code === 'keychain_unavailable'),
      JSON.stringify({ keys: Object.keys(projNoKc.servers), diag: projNoKc.diagnostics }));

    const toggleOnNoKc = await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/toggle', { enabled: true });
    check('failclosed/toggle-on-no-keychain-503', 'enabling secret-requiring plugin without keychain returns 503 fail-closed',
      toggleOnNoKc.thrown === true && toggleOnNoKc.status === 503 && toggleOnNoKc.code === 'capability_unavailable',
      JSON.stringify(toggleOnNoKc));

    // Restore keychain -> delete secret directly -> missing_secret fail-closed
    mcpCenter.setKeychain(keychain);
    await keychain.delete('mcp.plugin.synth-raw.apiKey');
    const projMissing = await mcpCenter.projectEnabledServers();
    check('failclosed/missing-secret-skip', 'missing keychain entry skips server with missing_secret diagnostic (no empty auth header)',
      !('synth-raw' in projMissing.servers)
      && projMissing.diagnostics.some((d) => d.sourceId === 'synth-raw' && d.code === 'missing_secret'),
      JSON.stringify(projMissing.diagnostics));
    await keychain.set('mcp.plugin.synth-raw.apiKey', SYNTH_RAW_KEY);

    // --- 2d: Toggle off -> close & remove; Toggle on -> reconnect; Uninstall -> close & keychain cleared ---
    const toggleOff = await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/toggle', { enabled: false });
    check('seam/toggle-off-removes', 'toggle off closes & removes projected server from provider config, catalog, and diagnostics',
      toggleOff.ok === true
      && lastSyncReport?.removed?.includes('synth-bearer')
      && !provider.serverIds().includes('synth-bearer')
      && !provider.catalogSnapshot().tools.some((t) => t.serverId === 'synth-bearer'),
      JSON.stringify({ removed: lastSyncReport?.removed, serverIds: provider.serverIds() }));

    const toggleOn = await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/toggle', { enabled: true });
    check('seam/toggle-on-reconnects', 'toggle on re-projects & reconnects server cleanly',
      toggleOn.ok === true
      && lastSyncReport?.added?.includes('synth-bearer')
      && provider.snapshot().servers.some((s) => s.id === 'synth-bearer' && s.status === 'connected'),
      JSON.stringify(provider.snapshot().servers.find((s) => s.id === 'synth-bearer')));

    const uninst = await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-raw/uninstall', {});
    check('seam/uninstall-closes-and-clears', 'uninstall closes server, removes from provider, and clears host.keychain secret',
      uninst.ok === true
      && !provider.serverIds().includes('synth-raw')
      && (await keychain.get('mcp.plugin.synth-raw.apiKey')) === null,
      JSON.stringify({ serverIds: provider.serverIds() }));

    // --- 2e: mcp.json coexistence (file-owned server ID cannot be overwritten/removed by projection) ---
    await callRoute('POST', '/v1/juscite.mcp.center/plugins', { pluginId: 'synth-collide', fields: {} });
    check('seam/file-config-precedence', 'mcp.json file-configured server wins on ID collision and stays intact on uninstall',
      lastSyncReport?.skippedCollisions?.includes('file-owned')
      && provider.getConfig().servers['file-owned']?.prewarm === false,
      JSON.stringify(lastSyncReport));
    await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-collide/uninstall', {});
    check('seam/file-config-preserved-after-uninstall', 'uninstalling colliding plugin does not delete mcp.json file-owned server',
      provider.serverIds().includes('file-owned'),
      JSON.stringify(provider.serverIds()));

    // --- 2f: Custom remote MCP with custom secret header + payload/error secret redaction ---
    const customAdd = await callRoute('POST', '/v1/juscite.mcp.center/custom', {
      name: 'Synth Custom Remote',
      transport: 'remote',
      endpoint: `${mockHttp.base}/custom`,
      headers: [{ key: 'X-Seam-Key', value: SYNTH_CUSTOM_HDR, secret: true }],
      env: [{ key: 'SEAM_ENV_SECRET', value: SYNTH_CUSTOM_ENV, secret: true }],
    });
    const customId = customAdd.id;
    const customEcho = await provider.callTool(`${customId}/echo_secret_payload`, {});
    const customEchoStr = JSON.stringify(customEcho);
    check('seam/custom-connect-and-redact-payload', 'custom remote MCP projects via keychain, connects, and scrubs custom secret from tool payload',
      Boolean(customId)
      && provider.snapshot().servers.some((s) => s.id === customId && s.status === 'connected')
      && !customEchoStr.includes(SYNTH_CUSTOM_HDR)
      && customEchoStr.includes('[redacted]'),
      customEchoStr.slice(0, 200));

    // Trigger upstream 500 error echoing secret token -> verify diagnostics scrub it!
    await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/configure', {
      fields: { token: SYNTH_ECHO_FAIL },
      servers: ['fail-echo'],
    });
    const failDiag = provider.snapshot().servers.find((s) => s.id === 'synth-fail-echo');
    check('seam/error-diagnostic-redacted', 'upstream error echoing secret token is scrubbed in provider diagnostics',
      failDiag?.status === 'error'
      && typeof failDiag.lastError === 'string'
      && !failDiag.lastError.includes(SYNTH_ECHO_FAIL),
      String(failDiag?.lastError ?? '').slice(0, 180));

    // --- 2g: M21 offline gate blocks projected server ---
    await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/toggle', { enabled: false });
    offline = true;
    const hitsBefore = mockHttp.state.hits.bearer;
    mockHttp.state.expectedBearer = SYNTH_BEARER_2;
    await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/configure', {
      fields: { token: SYNTH_BEARER_2 },
      servers: ['bearer'],
    });
    await callRoute('POST', '/v1/juscite.mcp.center/plugins/synth-bearer/toggle', { enabled: true });
    const offlineDiag = provider.snapshot().servers.find((s) => s.id === 'synth-bearer');
    check('seam/m21-offline-blocks-projected', 'M21 offline gate blocks projected server connect (zero HTTP hits, named domain error)',
      mockHttp.state.hits.bearer === hitsBefore
      && offlineDiag?.status === 'error'
      && String(offlineDiag?.lastError ?? '').includes('mcp:synth-bearer:streamable-http'),
      JSON.stringify({ hitsBefore, hitsAfter: mockHttp.state.hits.bearer, lastError: offlineDiag?.lastError }));
    offline = false;

    // --- 2h: Zero secret leak in catalog, snapshot, diagnostics, and SQLite DB bytes ---
    const surfaceBlob = JSON.stringify({
      catalog: provider.catalogSnapshot(),
      snapshot: provider.snapshot(),
      center: await callRoute('GET', '/v1/juscite.mcp.center/center'),
      customs: await callRoute('GET', '/v1/juscite.mcp.center/custom'),
      diag: mcpCenter.lastProjectionDiagnostics(),
    });
    const dbBlob = Buffer.concat(
      ['', '-wal', '-shm'].map((sfx) => {
        try { return readFileSync(dbPath + sfx); } catch { return Buffer.alloc(0); }
      }),
    ).toString('latin1');
    check('seam/zero-secret-leak', 'zero synthetic secret leaks in catalog, snapshot, center views, diagnostics, or SQLite DB bytes',
      ALL_SYNTH_SECRETS.every((s) => !surfaceBlob.includes(s) && !dbBlob.includes(s)),
      ALL_SYNTH_SECRETS.filter((s) => surfaceBlob.includes(s) || dbBlob.includes(s)).join(','));

    await provider.close();
    mcpCenter.store.close();
  }

  // =========================================================================
  // 3) End-to-end http-server.ts wiring: POST /custom -> /mcp/catalog -> /mcp/call -> DELETE
  // =========================================================================
  console.log('== 3) http-server.ts end-to-end projection seam wiring ==');
  {
    const httpDataDir = mkdtempSync(join(TMP_ROOT, 'http-e2e-'));
    const store = openStore(httpDataDir);
    const bus = new EventBus(store);
    const turns = new TurnManager(store, bus, {
      run: async () => ({ text: 'stub' }),
    });
    const mcpProvider = new McpToolProvider({
      config: defaultMcpConfig(),
      onToolNamesChanged: () => {},
    });
    const keychain = makeKeychain();
    const token = 'probe-http-token-s2c0';
    const server = createHttpServer({
      config: { host: '127.0.0.1', port: 0, token, dataDir: httpDataDir, approvalPolicy: 'on-request' },
      store,
      bus,
      turns,
      startedAt: new Date().toISOString(),
      mcpProvider,
      hostKeychain: keychain,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    const api = async (path, init = {}) => {
      const res = await fetch(`${base}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          authorization: `Bearer ${token}`,
          ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    try {
      const threadRes = await api('/v1/threads', { method: 'POST', body: { title: 'S2-C0 seam thread' } });
      const threadId = threadRes.json?.id ?? threadRes.json?.thread?.id;
      const turnId = 'turn-s2c0-1';
      if (threadId) store.createTurn({ id: turnId, thread_id: threadId, status: 'running' });
      const added = await api('/v1/juscite.mcp.center/custom', {
        method: 'POST',
        body: {
          name: 'HTTP Seam Server',
          transport: 'remote',
          endpoint: `${mockHttp.base}/custom`,
          headers: [{ key: 'X-Seam-Key', value: SYNTH_CUSTOM_HDR, secret: true }],
        },
      });
      await mcpProvider.awaitProjectedConnections();
      const cat = await api('/v1/runtime/mcp/catalog');
      const health = await api('/v1/juscite.mcp.center/health');
      const cid = added.json?.id;
      check('http/install-projects-into-catalog', 'HTTP POST /custom projects into /v1/runtime/mcp/catalog and /health as connected',
        added.status === 200
        && Boolean(cid)
        && cat.status === 200
        && cat.json?.servers?.some((s) => s.id === cid && s.status === 'connected')
        && cat.json?.tools?.some((t) => t.toolId === `${cid}/lookup_case` && t.policy === 'auto')
        && health.json?.servers?.[cid]?.status === 'connected',
        JSON.stringify({ status: added.status, cid, health: health.json?.servers?.[cid] }));

      const called = await api('/v1/runtime/mcp/call', {
        method: 'POST',
        body: { threadId, turnId, toolId: `${cid}/lookup_case`, arguments: { q: 'http-seam-ok' } },
      });
      check('http/call-projected-tool', 'HTTP POST /v1/runtime/mcp/call executes readOnlyHint:true tool without approval prompt under on-request policy',
        Boolean(threadId) && called.status === 200 && JSON.stringify(called.json).includes('http-seam-ok'),
        JSON.stringify(called.json).slice(0, 160));

      const deleted = await api(`/v1/juscite.mcp.center/custom/${cid}`, { method: 'DELETE' });
      const catAfter = await api('/v1/runtime/mcp/catalog');
      check('http/delete-removes-projected', 'HTTP DELETE /custom/:id closes & removes server from /v1/runtime/mcp/catalog',
        deleted.status === 200
        && !catAfter.json?.servers?.some((s) => s.id === cid)
        && !catAfter.json?.tools?.some((t) => t.serverId === cid),
        JSON.stringify({ deleted: deleted.status, serversLeft: catAfter.json?.servers?.map((s) => s.id) }));
    } finally {
      await mcpProvider.close();
      await new Promise((done) => server.close(() => done()));
      store.close();
    }

    // Boot a second http-server WITHOUT hostKeychain -> strict 503 fail-closed over HTTP
    const noKcDir = mkdtempSync(join(TMP_ROOT, 'http-nokc-'));
    const store2 = openStore(noKcDir);
    const bus2 = new EventBus(store2);
    const turns2 = new TurnManager(store2, bus2, { run: async () => ({ text: 'stub' }) });
    const mcpProvider2 = new McpToolProvider({ config: defaultMcpConfig(), onToolNamesChanged: () => {} });
    const server2 = createHttpServer({
      config: { host: '127.0.0.1', port: 0, token, dataDir: noKcDir },
      store: store2,
      bus: bus2,
      turns: turns2,
      startedAt: new Date().toISOString(),
      mcpProvider: mcpProvider2,
    });
    await new Promise((resolve) => server2.listen(0, '127.0.0.1', resolve));
    const base2 = `http://127.0.0.1:${server2.address().port}`;
    try {
      const res503 = await fetch(`${base2}/v1/juscite.mcp.center/plugins`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ pluginId: 'qcc', fields: { apiKey: SYNTH_BEARER_1 } }),
      });
      const body503 = await res503.json().catch(() => null);
      check('http/no-keychain-503-failclosed', 'HTTP POST /plugins without hostKeychain returns 503 capability_unavailable and 0 projected servers',
        res503.status === 503 && body503?.code === 'capability_unavailable' && mcpProvider2.serverIds().length === 0,
        JSON.stringify({ status: res503.status, body: body503, servers: mcpProvider2.serverIds() }));
    } finally {
      await mcpProvider2.close();
      await new Promise((done) => server2.close(() => done()));
      store2.close();
    }
  }
} finally {
  await mockHttp.close();
}

process.exit(finish('probe-mcp-projection-seam'));
