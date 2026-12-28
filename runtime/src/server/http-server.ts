/**
 * HTTP server: router + Bearer auth + core/module route assembly + SSE endpoint.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { RuntimeEvent, RuntimeInfoResponse } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import { Router, parseJsonBytes, readBodyWithPolicy, readJsonBody, readRawBody, type BodyReadPolicy } from './router.js';
import { initSseResponse, writeSseEvent } from './sse.js';
import { requestCredentials, type RequestCredentials } from './request-context.js';
import { toContractThread, toContractTurn } from '../store/db.js';
import { stubMcpFace } from './mcp-face.js';
import { OfficeFallbackRegistry } from './office-fallback.js';
import { delegationCapabilityFace } from '../delegation/delegation-runtime.js';
import { skillsCapabilityFace } from './skills-bridge.js';
import { resolveModelCatalog, resolveSelectionModel, threadModelFace } from './model-face.js';
import { memoryCapabilityFace } from './memory.js';
import { attachmentsCapabilityFace } from './attachments.js';
import { mountSupportDiagnosticsModule } from '../modules/support-diagnostics.js';
import type { RuntimeContext } from './http-types.js';
import { handleRequestError, isAllowedHost, isAuthorized, memoryPluginForwarderOf, sendDshPluginResponse, sendJson } from './http-security.js';
import { buildDatedUsageGrouping, buildDefaultUsage, genericThreadOf, splitUsage, stub501, usageBucket } from './http-usage.js';
import { executeTurnWithInlineAttachments, registerThreadDeleteRoute, registerThreadListRoute, registerThreadOpsRoutes, registerTurnActionRoutes, validateTurnRequestBody } from './http-routes-threads.js';
import { registerGateAndStorageRoutes } from './http-routes-gates.js';
import { registerRuntimePostModelRoutes, registerRuntimeToolRoutes } from './http-routes-runtime.js';
import { dispatchDshPluginApi, handleCalendarFeed, mountCoreModules, mountPostSupportModules, openSupportCasesBridge, registerPostDshRoutes } from './http-modules.js';

export type { ServerConfig, RuntimeContext, DshPluginApiFace, DshClientBundleEntry } from './http-types.js';
export { sendDshPluginResponse, sendJson, bearerToken, isAuthorized, isAllowedHost } from './http-security.js';
export { teamMemberCaseRoute, shareDelegateFor, teamDelegateFor } from './http-delegates.js';

const SSE_RE = /^\/v1\/threads\/([^/]+)\/events$/;

export function createHttpServer(ctx: RuntimeContext): Server {
  const router = new Router();
  const effectiveCtx: RuntimeContext = {
    ...ctx,
    officeFallback: ctx.officeFallback ?? new OfficeFallbackRegistry(),
    modelCatalog: ctx.modelCatalog ?? resolveModelCatalog(ctx.servedModel),
  };
  registerRoutes(router, effectiveCtx);

  const coreState = mountCoreModules(router, effectiveCtx);
  const { auditMounted, airplaneMounted, c3ModuleDb } = coreState;
  const casesBridgeNow = openSupportCasesBridge(c3ModuleDb);
  mountSupportDiagnosticsModule(router, {
    tableCounts: () => ({
      // PIT #73: diagnostics reads COUNT(*) via count(), never full-chain verify.
      audit: auditMounted.store.count(),
      ...(casesBridgeNow()?.counts() ?? {}),
    }),
    isOffline: () => airplaneMounted.store.isOffline(),
  });
  mountPostSupportModules(router, effectiveCtx, coreState);
  router.add('*', '/v1/dsh/plugin-api/*', (req, _match, body, res) => dispatchDshPluginApi(effectiveCtx, auditMounted.store, req, body, res));
  registerPostDshRoutes(router, effectiveCtx);

  return createServer((req, res) => {
    const id = req.headers['x-request-id'];
    res.setHeader('x-request-id', typeof id === 'string' && /^[A-Za-z0-9_.-]{8,80}$/.test(id) ? id : randomUUID());
    void requestCredentials.run({ cookie: req.headers.cookie || '' }, () => handle(effectiveCtx, router, req, res)).catch((err) => {
      if (!res.headersSent) sendJson(res, 500, { code: 'internal_error', message: String(err?.message ?? err) });
      else res.end();
    });
  });
}

const NARROW_WORKSPACE_API_PREFIX = '/v1/dsh/plugin-api/api/juscite-workspace/';
const NARROW_JSON_WRITE_POLICY: BodyReadPolicy = { maxBytes: 8 * 1024 * 1024, idleTimeoutMs: 30_000, allowTransferEncoding: false };
const DOC_RECEIPT_JSON_ROUTE = '/v1/dsh/plugin-api/api/juscite-docs/docx/chat/receipt';
const DOC_RECEIPT_JSON_POLICY: BodyReadPolicy = { maxBytes: 2 * 1024 * 1024, idleTimeoutMs: 30_000, allowTransferEncoding: false };
const INTAKE_DOCUMENT_JSON_ROUTE = '/v1/dsh/plugin-api/api/juscite-workspace/intake/document-text';
const INTAKE_DOCUMENT_JSON_POLICY: BodyReadPolicy = { maxBytes: Math.ceil(20 * 1024 * 1024 / 3) * 4 + 4096, idleTimeoutMs: 30_000, allowTransferEncoding: false };

function narrowBodyPolicy(ctx: RuntimeContext, method: string, pathname: string): BodyReadPolicy | undefined {
  if (method === 'POST' && pathname === DOC_RECEIPT_JSON_ROUTE) return DOC_RECEIPT_JSON_POLICY;
  if (method === 'POST' && pathname === INTAKE_DOCUMENT_JSON_ROUTE) return INTAKE_DOCUMENT_JSON_POLICY;
  if (method !== 'POST' || !pathname.startsWith(NARROW_WORKSPACE_API_PREFIX)) return undefined;
  const route = ctx.dshPluginApi?.connectionResolve(pathname.slice('/v1/dsh/plugin-api'.length) || '/');
  if (!route || !route.methods.includes('POST') || route.requestBody !== 'buffered') return undefined;
  return NARROW_JSON_WRITE_POLICY;
}

async function handle(ctx: RuntimeContext, router: Router, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isAllowedHost(ctx, req.headers)) {
    sendJson(res, 403, { code: 'forbidden', message: 'host header not allowed (dns rebinding guard)' });
    return;
  }
  const url = new URL(req.url ?? '/', `http://${ctx.config.host}`);
  if (url.pathname === '/health') { if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('allow', 'GET, HEAD'); sendJson(res, 405, { code: 'method_not_allowed', message: 'GET or HEAD only' }); return; } sendJson(res, 200, { status: 'ok', service: 'juscite', mode: 'serve' }); return; }
  if (ctx.teamDelegate && url.pathname.startsWith('/api/juscite-workspace/team/')) {
    await sendDshPluginResponse(res, await ctx.teamDelegate(req, url));
    return;
  }
  if (ctx.shareDelegate && (url.pathname.startsWith('/share/') || url.pathname === '/oauth2/callback' || url.pathname === '/sso/authorize' || url.pathname === '/sso/callback' || url.pathname === '/otp/request' || url.pathname === '/otp/verify')) {
    const shared = await ctx.shareDelegate(req, url);
    if (shared) { await sendDshPluginResponse(res, shared); return; }
  }
  if (req.method === 'GET' && url.pathname === '/api/juscite-schedule-links/calendar-feed/content') {
    await handleCalendarFeed(ctx, res, url);
    return;
  }
  let verifiedIdentity: { principalId?: string; identityRequired?: boolean } | undefined;
  if (ctx.authorizeRequest && isAuthorized(ctx, req.headers)) {
    const denial = await ctx.authorizeRequest(req, (identity) => { verifiedIdentity = identity; });
    if (denial) { await sendDshPluginResponse(res, denial); return; }
  }
  const baseCreds = requestCredentials.getStore() ?? { cookie: req.headers.cookie || '' };
  const effectiveCreds: RequestCredentials = verifiedIdentity
    ? {
        cookie: baseCreds.cookie,
        ...(verifiedIdentity.principalId ? { principalId: verifiedIdentity.principalId } : {}),
        identityRequired: Boolean(verifiedIdentity.identityRequired ?? verifiedIdentity.principalId),
      }
    : baseCreds;
  await requestCredentials.run(effectiveCreds, () => dispatchAuthorized(ctx, router, req, res, url));
}

async function dispatchAuthorized(ctx: RuntimeContext, router: Router, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const sseMatch = SSE_RE.exec(url.pathname);
  if (sseMatch) {
    if (!isAuthorized(ctx, req.headers)) { sendJson(res, 401, { code: 'unauthorized', message: 'bearer token required' }); return; }
    let threadId: string;
    try { threadId = decodeURIComponent(sseMatch[1]!); } catch {
      sendJson(res, 404, { code: 'not_found', message: `thread ${sseMatch[1]} not found` });
      return;
    }
    handleSse(ctx, req, res, threadId, url.searchParams);
    return;
  }
  try {
    if (!isAuthorized(ctx, req.headers)) { sendJson(res, 401, { code: 'unauthorized', message: 'bearer token required' }); return; }
    const resolved = router.resolve(req.method ?? 'GET', url.pathname);
    if (resolved === null) { sendJson(res, 404, { code: 'not_found', message: `未注册的请求：${req.method ?? 'GET'} ${url.pathname}` }); return; }
    if (resolved === 'method_mismatch') { sendJson(res, 405, { code: 'method_not_allowed', message: 'method not allowed for this route' }); return; }
    const contentType = String(req.headers['content-type'] ?? '');
    const narrowPolicy = narrowBodyPolicy(ctx, req.method ?? 'GET', url.pathname);
    let body: unknown;
    try {
      if (narrowPolicy) {
        const raw = await readBodyWithPolicy(req, narrowPolicy);
        body = raw.length === 0 ? undefined : parseJsonBytes(raw);
      } else {
        body = req.method === 'GET' || req.method === 'DELETE'
          ? undefined
          : /^multipart\/form-data/i.test(contentType) ? await readRawBody(req) : await readJsonBody(req);
      }
    } catch (err) {
      if ((err as { httpStatus?: unknown })?.httpStatus === 413 || (err as { code?: unknown })?.code === 'body_too_large') {
        res.setHeader('connection', 'close');
        sendJson(res, 413, { code: 'body_too_large', message: String((err as Error)?.message ?? err) });
        return;
      }
      if (url.pathname === '/v1/skills/install') { sendJson(res, 400, { error: 'Invalid JSON body' }); return; }
      throw err;
    }
    const result = await resolved.handler(req, { params: resolved.params, query: url.searchParams }, body, res);
    if (!res.headersSent && !res.destroyed) sendJson(res, 200, result ?? {});
  } catch (err: any) {
    handleRequestError(res, err);
  }
}

function handleSse(ctx: RuntimeContext, req: IncomingMessage, res: ServerResponse, threadId: string, query: URLSearchParams): void {
  const sseThread = ctx.store.getThread(threadId);
  if (!sseThread) { sendJson(res, 404, { code: 'not_found', message: `thread ${threadId} not found` }); return; }
  if (sseThread.scope === 'document') {
    sendJson(res, 403, { code: 'forbidden', message: 'document_thread_isolated: 文书专属会话只经文书文档入口访问' });
    return;
  }
  const sinceHeader = req.headers['last-event-id'];
  const raw = query.get('since_seq') ?? (typeof sinceHeader === 'string' ? sinceHeader : '0');
  const sinceSeq = Number(raw) || 0;
  const replayed = ctx.store.eventsSince(threadId, sinceSeq);
  initSseResponse(res);
  for (const ev of replayed) writeSseEvent(res, ev);
  const liveFrom = replayed.at(-1)?.seq ?? sinceSeq;
  const unsubscribe = ctx.bus.subscribe(threadId, (ev) => {
    if (ev.seq > liveFrom) writeSseEvent(res, ev);
  });
  const heartbeat = setInterval(() => {
    try { res.write(ctx.bus.heartbeatFrame(threadId)); } catch { clearInterval(heartbeat); }
  }, 15_000);
  heartbeat.unref?.();
  req.on('close', () => { unsubscribe(); clearInterval(heartbeat); });
}

function registerRuntimeInfoRoute(router: Router, ctx: RuntimeContext): void {
  const { config } = ctx;
  router.get('/v1/runtime/info', async (): Promise<RuntimeInfoResponse> => ({
    host: config.host,
    port: config.port,
    dataDir: config.dataDir,
    model: config.model,
    models: {
      primary: ctx.modelCatalog!.primary,
      pro: ctx.modelCatalog!.pro,
      flash: ctx.modelCatalog!.flash,
      entries: ctx.modelCatalog!.entries,
    },
    approvalPolicy: config.approvalPolicy,
    sandboxMode: config.sandboxMode,
    tokenEconomyMode: config.tokenEconomyMode,
    insecure: config.insecure,
    startedAt: config.startedAt.toISOString(),
    pid: process.pid,
    capabilities: {
      web: { fetch: { available: false }, search: { available: false } },
      chat: { status: 'available', enabled: true },
      tools: { status: 'available', enabled: true },
      mcp: ctx.mcpFace ? await ctx.mcpFace.capability() : stubMcpFace(),
      skills: await skillsCapabilityFace(() => ctx.dshPluginApi),
      attachments: await attachmentsCapabilityFace(ctx.attachmentStore),
      memory: await memoryCapabilityFace(memoryPluginForwarderOf(ctx), ctx.memoryStore),
      delegation: delegationCapabilityFace(ctx.delegation),
    },
  }));
}

function registerCoreThreadRoutes(router: Router, ctx: RuntimeContext): void {
  const { store, bus } = ctx;
  router.post('/v1/threads', (_req, _m, body: any) => {
    const sideParentId = body?.sideParentId;
    if (sideParentId !== undefined) {
      const parent = typeof sideParentId === 'string' && store.getThread(sideParentId);
      if (!parent || parent.relation === 'side' || parent.status === 'archived') {
        throw new RuntimeApiError('validation_error', 'side conversation requires a current parent thread', 400);
      }
    }
    const selection = typeof body?.model === 'string' ? body.model.trim() : '';
    const resolvedModel = selection.toLowerCase() === 'auto' ? 'auto' : resolveSelectionModel(selection || undefined, ctx.modelCatalog!);
    const rec = store.createThread({
      id: `thread_${randomUUID()}`,
      ...(sideParentId !== undefined ? { relation: 'side', parent_thread_id: sideParentId } : {}),
      title: typeof body?.title === 'string' && body.title ? body.title : '新会话',
      status: 'idle',
      mode: body?.mode === 'plan' ? 'plan' : 'agent',
      workspace: typeof body?.workspace === 'string' ? body.workspace : undefined,
      model: resolvedModel,
    });
    bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });
    return { ...toContractThread(rec), model: threadModelFace(rec.model, ctx.modelCatalog!) };
  });

  router.get('/v1/threads/:id', (_req, m) => {
    const thread = genericThreadOf(store, m.params.id!);
    if (!thread) throw { code: 'not_found', message: `thread ${m.params.id} not found` } as any;
    const running = store.runningTurnOfThread(thread.id);
    const pending = store.pendingTurnsOfThread(thread.id);
    const turns = store.listTurnsOfThread(thread.id).map((t) =>
      toContractTurn(t, store.listItemsOfTurn(t.id), t.status === 'failed' ? store.turnTimeoutGuardrail(t.thread_id, t.id) : undefined),
    );
    const latestSeq = store.maxSeqOf(thread.id);
    return {
      ...toContractThread(thread),
      model: threadModelFace(thread.model, ctx.modelCatalog!),
      status: running ? 'running' : pending.length > 0 ? 'queued' : thread.status,
      turns,
      latestSeq,
      runningTurnId: running?.id,
      pendingTurnIds: pending.map((t) => t.id),
      latestAssistantText: store.latestAssistantText(thread.id),
      busy: Boolean(running) || pending.length > 0,
      running: running ? 1 : 0,
      queued: pending.length,
    };
  });
}

function registerThreadPatchRoute(router: Router, ctx: RuntimeContext): void {
  const { store, bus } = ctx;
  router.patch('/v1/threads/:id', (_req, m, body: any) => {
    genericThreadOf(store, m.params.id!);
    const THREAD_RELATIONS_PATCH = ['primary', 'fork', 'side'];
    if (body?.relation !== undefined && !THREAD_RELATIONS_PATCH.includes(body.relation)) {
      throw new RuntimeApiError('validation_error', `invalid thread relation: ${String(body.relation)}`, 400);
    }
    if (body?.expectedStatus !== undefined) {
      const latest = store.getThread(m.params.id!);
      if (latest?.status !== body.expectedStatus || (latest?.case_id ?? '') !== body.expectedCaseId) {
        throw new RuntimeApiError('conflict', 'thread changed before archive or restore', 409);
      }
    }
    if (body?.caseId !== undefined || body?.status === 'archived') {
      const busy = store.runningTurnOfThread(m.params.id!) || store.pendingTurnsOfThread(m.params.id!).length > 0;
      if (busy && body?.status === 'archived') throw new RuntimeApiError('turn_in_progress', 'cannot archive a running or queued thread', 409);
      if (busy) throw new RuntimeApiError('turn_in_progress', `thread ${m.params.id} has active or queued turns - case rebinding is blocked until they finish (use a new conversation for another case)`, 409);
    }
    const updated = store.updateThread(m.params.id!, {
      ...(typeof body?.title === 'string' ? { title: body.title } : {}),
      ...(body?.status === 'idle' || body?.status === 'archived' ? { status: body.status } : {}),
      ...(body?.mode === 'agent' || body?.mode === 'plan' ? { mode: body.mode } : {}),
      ...(body?.caseId === null || typeof body?.caseId === 'string' ? { case_id: body.caseId === null ? null : body.caseId.trim() || null } : {}),
      ...(body?.relation !== undefined ? { relation: body.relation } : {}),
    });
    if (!updated) throw { code: 'not_found', message: 'thread not found' } as any;
    bus.emit(updated.id, 'thread_updated', { title: updated.title, status: updated.status });
    const patchedRunning = store.runningTurnOfThread(updated.id);
    const patchedPending = store.pendingTurnsOfThread(updated.id);
    return { ...toContractThread(updated), busy: Boolean(patchedRunning) || patchedPending.length > 0, running: patchedRunning ? 1 : 0, queued: patchedPending.length };
  });
}

function registerThreadTurnsRoute(router: Router, ctx: RuntimeContext): void {
  const { store, turns } = ctx;
  router.post('/v1/threads/:id/turns', async (_req, m, body: any) => {
    const thread = genericThreadOf(store, m.params.id!);
    if (!thread) throw { code: 'not_found', message: `thread ${m.params.id} not found` } as any;
    validateTurnRequestBody(body);
    const clientRequestId = typeof body?.clientRequestId === 'string' && body.clientRequestId.trim() ? body.clientRequestId.trim() : undefined;
    const inline = Array.isArray(body?.attachments) ? body.attachments : [];
    const attachmentIds: string[] = Array.isArray(body?.attachmentIds)
      ? body.attachmentIds.map((v: unknown) => String(v)).filter((v: string) => v.trim())
      : [];
    const turnSelection = typeof body?.model === 'string' ? body.model.trim() : '';
    const publicModelSelection = turnSelection.toLowerCase() === 'auto' ? 'auto' : turnSelection || null;
    const options = { queue: body?.queue === true, clientRequestId, inlineAttachments: inline, publicModelSelection };
    const existing = clientRequestId && store.findTurnByClientRequest(m.params.id!, clientRequestId);
    if (body?.responseSchema && !existing && publicModelSelection && publicModelSelection !== 'auto' && !ctx.modelCatalog?.entries.includes(publicModelSelection)) {
      throw new RuntimeApiError('validation_error', 'model_unavailable', 400);
    }
    const turnModel = existing || publicModelSelection === null
      ? undefined
      : publicModelSelection === 'auto' ? 'auto' : resolveSelectionModel(publicModelSelection, ctx.modelCatalog!);
    const params = {
      prompt: String(body?.prompt ?? ''),
      displayText: typeof body?.displayText === 'string' ? body.displayText : undefined,
      model: turnModel,
      mode: typeof body?.mode === 'string' ? body.mode : undefined,
      ...(body?.responseSchema !== undefined ? { responseSchema: body.responseSchema } : {}),
      ...(body?.allowSchemaFallback !== undefined ? { allowSchemaFallback: body.allowSchemaFallback } : {}),
      ...(body?.toolPolicy !== undefined ? { toolPolicy: body.toolPolicy } : {}),
      ...(body?.memoryPolicy !== undefined ? { memoryPolicy: body.memoryPolicy } : {}),
      ...(body?.classification !== undefined ? { classification: body.classification } : {}),
      ...(body?.requestMetadata !== undefined ? { requestMetadata: body.requestMetadata } : {}),
      ...(body?.budget !== undefined ? { budget: body.budget } : {}),
      ...(body?.background !== undefined ? { background: body.background } : {}),
      ...(body?.guiPlan !== undefined && body?.guiPlan !== null ? { guiPlan: body.guiPlan } : {}),
      ...(body?.quoted !== undefined && body?.quoted !== null ? { quoted: body.quoted } : {}),
      attachmentIds,
    };
    if (existing) return turns.existingTurnResponse(existing, params, options);
    return executeTurnWithInlineAttachments(ctx, m.params.id!, thread.workspace, body, inline, attachmentIds, params, options, validateInlineAttachmentEntry);
  });
}

function validateInlineAttachmentEntry(entry: unknown): void {
  if (entry === null || typeof entry !== 'object' || typeof (entry as any).path !== 'string' || !(entry as any).path.trim()) {
    throw new RuntimeApiError('attachment_validation_failed', 'inline attachments entries must be {path,name}', 400);
  }
}

function buildThreadUsageGrouping(rows: RuntimeEvent[]) {
  const buckets = [...splitUsage(rows, (row) => row.threadId)]
    .map(([id, events]) => usageBucket(events, id))
    .sort((left, right) => right.total_tokens - left.total_tokens || left.thread_id.localeCompare(right.thread_id));
  return { group_by: 'thread', buckets, totals: usageBucket(rows, '') };
}

function registerUsageRoute(router: Router, ctx: RuntimeContext): void {
  router.get('/v1/usage', (_req, m) => {
    const groupBy = m.query.get('group_by');
    if (groupBy && !['thread', 'runtime', 'day', 'model'].includes(groupBy)) {
      throw new RuntimeApiError('validation_error', `unsupported usage grouping: ${groupBy}`, 400);
    }
    const role = m.query.get('role');
    if (role && role !== 'primary' && role !== 'fallback') {
      throw new RuntimeApiError('validation_error', 'usage role must be primary or fallback', 400);
    }
    const threadId = m.query.get('threadId') ?? undefined;
    const ledger = ctx.store.usageEvents(threadId).filter((event) =>
      !role || (event as RuntimeEvent & { modelRole?: string }).modelRole === role,
    );
    if (groupBy === 'thread') return buildThreadUsageGrouping(ledger);
    if (groupBy === 'day' || groupBy === 'model') return buildDatedUsageGrouping(ledger, groupBy, m.query);
    return buildDefaultUsage(ledger);
  });
}

function registerRoutes(router: Router, ctx: RuntimeContext): void {
  registerRuntimeInfoRoute(router, ctx);
  registerThreadListRoute(router, ctx);
  registerCoreThreadRoutes(router, ctx);
  registerThreadPatchRoute(router, ctx);
  registerThreadDeleteRoute(router, ctx);
  registerThreadTurnsRoute(router, ctx);
  registerTurnActionRoutes(router, ctx);
  registerUsageRoute(router, ctx);
  registerThreadOpsRoutes(router, ctx);
  registerGateAndStorageRoutes(router, ctx);
  registerRuntimeToolRoutes(router, ctx);
  // T08 模型直调 review 退役注记：三条 501 评审桩已随 #103 移除；POST /v1/model/generate 桩原样保留。
  router.post('/v1/model/generate', stub501('model generate'));
  registerRuntimePostModelRoutes(router, ctx);
}
