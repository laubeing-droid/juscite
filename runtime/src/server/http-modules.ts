/**
 * Module mounting pipeline, DSH plugin API dispatcher, and static /app web-asset server.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { RuntimeApiError } from '../contract/types.js';
import { currentRequestPrincipal } from './request-context.js';
import { mountHostCapabilitiesModule } from '../modules/host-capabilities.js';
import { AUDIT_MODULE_NAME, mountAuditLedgerModule } from '../modules/audit-ledger.js';
import { LAW_MODULE_NAME, mountLawLibraryModule } from '../modules/law-library.js';
import { ONBOARDING_MODULE_NAME, mountOnboardingChecklistModule } from '../modules/onboarding-checklist.js';
import { mountMcpJcModule } from '../modules/mcp-jc.js';
import { AIRPLANE_MODULE_NAME, mountAirplaneGateModule } from '../modules/airplane-gate.js';
import { CASES_MODULE_NAME, CLIENTS_MODULE_NAME, TASKS_MODULE_NAME, openCasesBridgeRead, type CasesBridgeRead } from './cases-bridge-read.js';
import { mountChatsBridgeModule } from '../modules/chats-bridge.js';
import { SETTINGS_MODULE_NAME, mountSettingsBookModule } from '../modules/settings-book.js';
import { MCP_CENTER_MODULE_NAME, mountMcpCenterModule } from '../modules/mcp-center.js';
import { mountDeadlineLawModule } from '../modules/deadline-law.js';
import { mountLegalCalcModule } from '../modules/legal-calc.js';
import { defaultPythonLauncher } from './python-subprocess.js';
import { listTaskPreferencesFace } from './memory.js';
import type { Router } from './router.js';
import type { DshPluginApiFace, RuntimeContext } from './http-types.js';
import { memoryPluginForwarderOf, sendDshPluginResponse, sendJson } from './http-security.js';

export type CoreModulesState = ReturnType<typeof mountCoreModules>;

export function mountCoreModules(router: Router, ctx: RuntimeContext) {
  ctx.hostCallGate = mountHostCapabilitiesModule(router, ctx).gate;
  const c3ModuleDb = (id: string): string => join(ctx.config.dataDir, 'modules', `${id}.db`);
  const auditMounted = mountAuditLedgerModule(router, { dbPath: c3ModuleDb(AUDIT_MODULE_NAME) });
  ctx.dshPluginApi?.setToolAudit?.((event) => { auditMounted.store.append(event); });
  const lawMounted = mountLawLibraryModule(router, {
    dbPath: c3ModuleDb(LAW_MODULE_NAME),
    mirrorRoot: ctx.config.lawMirrorRoot,
    opsBase: ctx.config.lawOpsBase,
    lcccReleaseBase: ctx.config.lawLcccReleaseBase,
  });
  mountOnboardingChecklistModule(router, { dbPath: c3ModuleDb(ONBOARDING_MODULE_NAME) });
  const pythonLauncher = ctx.config.pythonLauncher ?? defaultPythonLauncher();
  mountMcpJcModule(router, { repoRoot: ctx.config.jcRoot, pythonLauncher });
  const airplaneMounted = mountAirplaneGateModule(router, {
    dbPath: c3ModuleDb(AIRPLANE_MODULE_NAME),
    auditAppend: (input) => auditMounted.store.append(input),
  });
  ctx.mcpProvider?.bindExposure?.(ctx.config.dataDir);
  ctx.mcpProvider?.setAssertOutbound?.((domain) => airplaneMounted.store.assertOutboundAllowed(domain));
  ctx.setPiOutboundGate?.(
    (domain) => airplaneMounted.store.assertOutboundAllowed(domain),
    { signal: () => airplaneMounted.store.networkSignal() },
  );
  lawMounted.handle.setIsOffline(() => airplaneMounted.store.isOffline());
  return { auditMounted, airplaneMounted, c3ModuleDb };
}

export function openSupportCasesBridge(c3ModuleDb: (id: string) => string): () => CasesBridgeRead | null {
  let casesBridge: CasesBridgeRead | null = null;
  return () => {
    if (!casesBridge) {
      casesBridge = openCasesBridgeRead({
        cases: c3ModuleDb(CASES_MODULE_NAME),
        clients: c3ModuleDb(CLIENTS_MODULE_NAME),
        tasks: c3ModuleDb(TASKS_MODULE_NAME),
      });
    }
    return casesBridge;
  };
}

function registerMcpOauthRoutes(router: Router, oauth: ReturnType<typeof mountMcpCenterModule>['oauth']): void {
  router.post('/v1/runtime/mcp/oauth/start', async (_req, _m, body: any) => {
    const serverId = typeof body?.serverId === 'string' ? body.serverId.trim() : '';
    if (!serverId) throw new RuntimeApiError('validation_error', 'oauth/start requires serverId', 400);
    const redirectUri = typeof body?.redirectUri === 'string' && body.redirectUri.trim() ? body.redirectUri.trim() : undefined;
    return oauth.start({ serverId, redirectUri, principalId: currentRequestPrincipal() });
  });
  router.post('/v1/runtime/mcp/oauth/callback', async (_req, _m, body: any) => {
    const serverId = typeof body?.serverId === 'string' ? body.serverId.trim() : '';
    const state = typeof body?.state === 'string' ? body.state : '';
    if (!serverId) throw new RuntimeApiError('validation_error', 'oauth/callback requires serverId', 400);
    const code = typeof body?.code === 'string' ? body.code : undefined;
    const issuer = typeof body?.issuer === 'string' && body.issuer.trim() ? body.issuer.trim() : undefined;
    const clientId = typeof body?.clientId === 'string' && body.clientId.trim() ? body.clientId.trim() : undefined;
    const error = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : undefined;
    return oauth.callback({ serverId, state, code, issuer, clientId, error, principalId: currentRequestPrincipal() });
  });
  router.post('/v1/runtime/mcp/oauth/cancel', async (_req, _m, body: any) => {
    const serverId = typeof body?.serverId === 'string' ? body.serverId.trim() : '';
    if (!serverId) throw new RuntimeApiError('validation_error', 'oauth/cancel requires serverId', 400);
    return oauth.cancel({ serverId, principalId: currentRequestPrincipal() });
  });
}

function wireMcpCenter(router: Router, ctx: RuntimeContext, state: CoreModulesState): void {
  const mcpCenterMounted = mountMcpCenterModule(router, { dbPath: state.c3ModuleDb(MCP_CENTER_MODULE_NAME) });
  mcpCenterMounted.setAuditAppend((input) => state.auditMounted.store.append(input));
  mcpCenterMounted.setHealth(async () => {
    const provider = ctx.mcpProvider;
    if (!provider) return null;
    const snapshot = provider.snapshot();
    return Object.fromEntries(
      snapshot.servers.map((s) => [
        s.id,
        { status: s.status === 'connected' ? 'connected' : s.status === 'error' ? 'failed' : s.status, ...(s.lastError ? { error: s.lastError } : {}) },
      ]),
    );
  });
  if (ctx.hostKeychain) mcpCenterMounted.setKeychain(ctx.hostKeychain);
  mcpCenterMounted.setOauthProvider(ctx.mcpProvider ?? null);
  if (ctx.mcpProvider) {
    const syncProjectedMcpServers = async (): Promise<void> => {
      const provider = ctx.mcpProvider;
      if (!provider) return;
      const projected = await mcpCenterMounted.projectEnabledServers();
      await provider.syncProjectedServers(projected.servers, { awaitConnect: false, secretValues: projected.secretValues });
    };
    mcpCenterMounted.setOnRegistryChanged(syncProjectedMcpServers);
    const bootProjectionTimer = setTimeout(() => { void syncProjectedMcpServers().catch(() => {}); }, 0);
    bootProjectionTimer.unref?.();
  }
  registerMcpOauthRoutes(router, mcpCenterMounted.oauth);
}

export function mountPostSupportModules(router: Router, ctx: RuntimeContext, state: CoreModulesState): void {
  mountChatsBridgeModule(router);
  const settingsMounted = mountSettingsBookModule(router, {
    dbPath: state.c3ModuleDb(SETTINGS_MODULE_NAME),
    modelAuth: ctx.modelAuth,
    probe: ctx.modelConcurrencyProbe,
  });
  ctx.bindPersonalisation?.(() => settingsMounted.store.getPersonalisation());
  settingsMounted.setAuditAppend((input) => state.auditMounted.store.append(input));
  settingsMounted.setIsOffline(() => state.airplaneMounted.store.isOffline());
  if (ctx.hostKeychain) settingsMounted.setKeychain(ctx.hostKeychain);

  wireMcpCenter(router, ctx, state);
  mountDeadlineLawModule(router);
  mountLegalCalcModule(router);

  router.get('/v1/memory/task-preferences', async (_req, m) =>
    listTaskPreferencesFace(memoryPluginForwarderOf(ctx, _req.headers.cookie), m.query),
  );
  router.get('/v1/dsh/client-bundles', async () => {
    const phase = ctx.dshClientBundlesPhase?.() ?? 'final';
    const entries = ctx.dshClientBundles?.() ?? [];
    const bundles = await Promise.all(
      entries.map(async (entry) => {
        try {
          const code = await readFile(entry.file, 'utf8');
          return { plugin: entry.plugin, platform: entry.platform ?? null, code, error: null as string | null };
        } catch (err) {
          return {
            plugin: entry.plugin,
            platform: entry.platform ?? null,
            code: null as string | null,
            error: `cannot read client entry ${entry.file}: ${String((err as Error)?.message ?? err)}`,
          };
        }
      }),
    );
    return { bundles, phase };
  });
}

type AuditOperationFn = (pluginId: string, path: string, status: number) => void;

async function dispatchG2Plugin(
  dshApi: DshPluginApiFace,
  g2: NonNullable<ReturnType<DshPluginApiFace['connectionResolve']>>,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  suffix: string,
  method: string,
  body: unknown,
  auditOperation: AuditOperationFn,
): Promise<void> {
  if (!g2.methods.includes(method)) {
    sendJson(res, 405, { code: 'validation_error', message: `dsh plugin api: method ${method} not declared for ${suffix} (declared: ${g2.methods.join(', ')})` });
    return;
  }
  const controller = new AbortController();
  const abortRequest = () => controller.abort();
  const abortResponse = () => { if (!res.writableFinished) controller.abort(); };
  req.once('aborted', abortRequest);
  res.once('close', abortResponse);
  if (req.aborted) abortRequest();
  if (res.destroyed) abortResponse();
  try {
    if (controller.signal.aborted) return;
    const forwardedHeaders = Object.fromEntries(
      Object.entries(req.headers as Record<string, string | string[] | undefined>)
        .filter(([k]) => k !== 'host' && k !== 'connection' && k !== 'content-length')
        .map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')]),
    );
    const response = await g2.fetch(new Request(new URL(`${url.pathname}${url.search}`, `http://${String(req.headers.host ?? '127.0.0.1')}`).href, {
      method,
      signal: controller.signal,
      headers: forwardedHeaders,
      ...(method === 'GET' || method === 'HEAD' || body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    if (controller.signal.aborted) return;
    auditOperation(g2.pluginId, g2.path, response instanceof Response ? response.status : 502);
    const zipAttachment = g2.pluginId === 'juscite.bridge.juscite-docs'
      && g2.path === '/api/juscite-docs/zip/download' && (method === 'GET' || method === 'HEAD');
    await sendDshPluginResponse(res, response, (outcome) => dshApi.auditResponse?.(g2.pluginId, outcome), zipAttachment);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    req.off('aborted', abortRequest);
    res.off('close', abortResponse);
  }
}

export async function dispatchDshPluginApi(
  ctx: RuntimeContext,
  auditStore: CoreModulesState['auditMounted']['store'],
  req: IncomingMessage,
  body: unknown,
  res: ServerResponse,
): Promise<void> {
  const dshApi = ctx.dshPluginApi;
  if (!dshApi) throw new RuntimeApiError('not_found', 'dsh plugin dispatch face not wired (manifest absent)', 404);
  const url = new URL(req.url ?? '/', 'http://juscite.invalid');
  const suffix = url.pathname.slice('/v1/dsh/plugin-api'.length) || '/';
  const method = (req.method ?? 'GET').toUpperCase();
  const auditOperation: AuditOperationFn = (pluginId, path, status) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      auditStore.append({ kind: 'plugin.http.operation', subject: pluginId, payload: { method, path, status } });
    }
  };
  const rejection = dshApi.requestRejection(req.headers);
  if (rejection) {
    sendJson(res, rejection, { code: rejection === 403 ? 'forbidden' : 'unauthorized', message: 'dsh plugin api: host rejected (loopback-only face)' });
    return;
  }
  const g2 = dshApi.connectionResolve(suffix);
  if (g2) {
    await dispatchG2Plugin(dshApi, g2, req, res, url, suffix, method, body, auditOperation);
    return;
  }
  const g1 = dshApi.webServerResolve(method, suffix);
  if (g1?.kind === 'method-not-allowed') {
    sendJson(res, 405, { code: 'validation_error', message: `dsh plugin api: resource ${suffix} allows ${g1.allow} only` });
    return;
  }
  if (g1?.kind === 'match') {
    if (g1.route.resource) {
      const response = await g1.route.resource(new Request(new URL(`${url.pathname}${url.search}`, `http://${String(req.headers.host ?? '127.0.0.1')}`).href, { method, headers: {} }));
      auditOperation(g1.route.pluginId, g1.route.path, response instanceof Response ? response.status : 502);
      await sendDshPluginResponse(res, response, (outcome) => dshApi.auditResponse?.(g1.route.pluginId, outcome));
      return;
    }
    if (g1.route.handler) {
      const reqLike = Object.create(req) as IncomingMessage;
      reqLike.url = suffix;
      await g1.route.handler(reqLike, res);
      auditOperation(g1.route.pluginId, g1.route.path, res.statusCode);
      if (!res.headersSent) sendJson(res, 200, {});
      return;
    }
  }
  throw new RuntimeApiError('not_found', `no dsh plugin route ${suffix}`, 404);
}

const WEB_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

async function serveWebAsset(webAppRoot: string, res: ServerResponse, rawRel: string): Promise<void> {
  if (!webAppRoot) { sendJson(res, 404, { code: 'web_app_not_configured', message: '浏览器镜像静态目录未配置' }); return; }
  const root = resolve(webAppRoot);
  let rel = rawRel.replace(/^\/+/, '');
  if (!rel) rel = 'index.html';
  if (rel.includes('\0') || rel.includes('\\')) { sendJson(res, 400, { code: 'web_path_invalid' }); return; }
  let decoded: string;
  try { decoded = decodeURIComponent(rel); } catch { sendJson(res, 400, { code: 'web_path_invalid' }); return; }
  const target = resolve(root, decoded);
  if (target !== root && !target.startsWith(root + sep)) { sendJson(res, 403, { code: 'web_path_forbidden' }); return; }
  try {
    const content = await readFile(target);
    res.writeHead(200, {
      'content-type': WEB_MIME[extname(target).toLowerCase()] || 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'cache-control': decoded === 'index.html' ? 'no-store' : 'public, max-age=300',
    });
    res.end(content);
  } catch {
    sendJson(res, 404, { code: 'web_asset_not_found' });
  }
}

export function registerPostDshRoutes(router: Router, ctx: RuntimeContext): void {
  router.post('/v1/threads/:id/marks', (_req, m, body: any) => {
    const markedThread = ctx.store.getThread(m.params.id!);
    if (markedThread && markedThread.scope === 'document') {
      throw new RuntimeApiError('forbidden', 'document_thread_isolated: 文书专属会话只经文书文档入口访问，通用会话 HTTP 面不读取也不写入', 403);
    }
    const result = ctx.store.markThread(m.params.id!, body);
    ctx.bus.emit(m.params.id!, 'thread_updated', { attentionChanged: true });
    return result;
  });

  const webAppRoot = (ctx.webAppDir || process.env.JUSCITE_WEB_APP_DIR || '').trim();
  router.get('/app', async (_req, _m, _body, res) => { await serveWebAsset(webAppRoot, res, 'index.html'); });
  router.get('/app/*', async (req, _m, _body, res) => {
    const pathname = new URL(req.url || '/app/', 'http://127.0.0.1').pathname;
    await serveWebAsset(webAppRoot, res, pathname.slice('/app/'.length));
  });
}

export async function handleCalendarFeed(ctx: RuntimeContext, res: ServerResponse, url: URL): Promise<void> {
  const feedRoute = ctx.dshPluginApi?.connectionResolve('/api/juscite-schedule-links/calendar-feed/content');
  if (!feedRoute) {
    sendJson(res, 503, { code: 'calendar_feed_unavailable', message: 'calendar feed unavailable' });
    return;
  }
  const feedResponse = await feedRoute.fetch(new Request('http://127.0.0.1' + url.pathname + url.search, {
    method: 'GET',
    headers: { 'cache-control': 'no-store' },
  }));
  await sendDshPluginResponse(res, feedResponse instanceof Response ? feedResponse : Response.json({ ok: false, code: 'calendar_feed_unavailable' }, { status: 503 }));
}
