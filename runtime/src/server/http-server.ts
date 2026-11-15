/**
 * HTTP server: router + Bearer auth + P0 routes + SSE endpoint.
 * Contract: docs/spec-shim-runtime.md §1-§3 (facts from docs/archaeology/01).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Router, readJsonBody, type RouteMatch } from './router.js';
import { initSseResponse, writeSseEvent } from './sse.js';
import { EventBus } from './events.js';
import { toContractThread, toContractTurn, type Store } from '../store/db.js';
import { workspaceStatus } from './workspace.js';
import type { RuntimeApiError, RuntimeInfoResponse } from '../contract/types.js';
import { STATUS_OF_CODE } from '../contract/types.js';

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  model?: string;
  approvalPolicy?: string;
  sandboxMode?: string;
  tokenEconomyMode?: boolean;
  insecure: boolean;
  token: string;
  startedAt: Date;
}

export interface RuntimeContext {
  config: ServerConfig;
  /** The one model this runtime actually serves (resolved provider model). */
  servedModel: string;
  store: Store;
  bus: EventBus;
  turns: import('../delegate/turn-manager.js').TurnManager;
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length });
  res.end(buf);
}

export function bearerToken(headers: IncomingMessage['headers']): string | undefined {
  const h = headers['authorization'];
  if (typeof h !== 'string') return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m?.[1];
}

export function isAuthorized(ctx: RuntimeContext, headers: IncomingMessage['headers']): boolean {
  if (ctx.config.insecure) return true;
  const expected = ctx.config.token;
  if (!expected) return true;
  return bearerToken(headers) === expected;
}

const SSE_RE = /^\/v1\/threads\/([^/]+)\/events$/;

export function createHttpServer(ctx: RuntimeContext): Server {
  const router = new Router();
  registerRoutes(router, ctx);

  return createServer((req, res) => {
    void handle(ctx, router, req, res).catch((err) => {
      if (!res.headersSent) sendJson(res, 500, { code: 'internal_error', message: String(err?.message ?? err) });
      else res.end();
    });
  });
}

async function handle(ctx: RuntimeContext, router: Router, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${ctx.config.host}`);

  // /health is unauthenticated; body shape is asserted by the shell
  if (url.pathname === '/health') {
    sendJson(res, 200, { status: 'ok', service: 'juscite', mode: 'serve' });
    return;
  }

  // SSE endpoint (takes over the response; must run before generic auth flow
  // uses its own auth semantics identical to the generic one)
  const sseMatch = SSE_RE.exec(url.pathname);
  if (sseMatch) {
    if (!isAuthorized(ctx, req.headers)) {
      sendJson(res, 401, { code: 'unauthorized', message: 'bearer token required' });
      return;
    }
    // BH-17/FIX-16: bad percent-encoding in the thread id is a caller error -
    // answer 404 (no such thread), never a 500 "URI malformed"
    let threadId: string;
    try {
      threadId = decodeURIComponent(sseMatch[1]!);
    } catch {
      sendJson(res, 404, { code: 'not_found', message: `thread ${sseMatch[1]} not found` });
      return;
    }
    handleSse(ctx, req, res, threadId, url.searchParams);
    return;
  }

  try {
    if (!isAuthorized(ctx, req.headers)) {
      // shell detects this message via /bearer token required/i
      sendJson(res, 401, { code: 'unauthorized', message: 'bearer token required' });
      return;
    }

    const resolved = router.resolve(req.method ?? 'GET', url.pathname);
    if (resolved === null) {
      sendJson(res, 404, { code: 'not_found', message: `no route ${url.pathname}` });
      return;
    }
    if (resolved === 'method_mismatch') {
      sendJson(res, 400, { code: 'validation_error', message: 'method not allowed for this route' });
      return;
    }

    const body = req.method === 'GET' || req.method === 'DELETE' ? undefined : await readJsonBody(req);
    const result = await resolved.handler(req, { params: resolved.params, query: url.searchParams }, body);
    sendJson(res, 200, result ?? {});
  } catch (err: any) {
    if (err?.code && typeof err.code === 'string' && STATUS_OF_CODE[err.code as keyof typeof STATUS_OF_CODE]) {
      const code = err.code as keyof typeof STATUS_OF_CODE;
      sendJson(res, STATUS_OF_CODE[code], {
        code,
        message: String(err.message ?? ''),
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
      return;
    }
    sendJson(res, 500, { code: 'internal_error', message: String(err?.message ?? err) });
  }
}

function handleSse(
  ctx: RuntimeContext,
  req: IncomingMessage,
  res: ServerResponse,
  threadId: string,
  query: URLSearchParams,
): void {
  if (!ctx.store.getThread(threadId)) {
    sendJson(res, 404, { code: 'not_found', message: `thread ${threadId} not found` });
    return;
  }
  const sinceHeader = req.headers['last-event-id'];
  const raw = query.get('since_seq') ?? (typeof sinceHeader === 'string' ? sinceHeader : '0');
  const sinceSeq = Number(raw) || 0;

  // replay persisted events first, then live events with seq > last replayed.
  // BH-10/FIX-10: map the whole replay batch BEFORE the SSE headers go out -
  // if reading/parsing ever throws again, the request must die as a normal
  // JSON error via the catch face, never a 200 that opens and closes with
  // zero frames (which the shell proxy retries 60 times into a dead loop).
  const replayed = ctx.store.eventsSince(threadId, sinceSeq);
  initSseResponse(res);
  for (const ev of replayed) writeSseEvent(res, ev);
  const liveFrom = replayed.at(-1)?.seq ?? sinceSeq;
  const unsubscribe = ctx.bus.subscribe(threadId, (ev) => {
    if (ev.seq > liveFrom) writeSseEvent(res, ev);
  });
  // heartbeat = full event frame (kind=heartbeat) - the shell proxy only
  // counts parsed data frames as connection liveness, comments never mark it
  const heartbeat = setInterval(() => {
    try {
      res.write(ctx.bus.heartbeatFrame(threadId));
    } catch {
      clearInterval(heartbeat);
    }
  }, 15_000);
  heartbeat.unref?.();
  req.on('close', () => {
    unsubscribe();
    clearInterval(heartbeat);
  });
}

function registerRoutes(router: Router, ctx: RuntimeContext): void {
  const { store, bus, turns, config } = ctx;

  router.get('/v1/runtime/info', () => {
    const info: RuntimeInfoResponse = {
      host: config.host,
      port: config.port,
      dataDir: config.dataDir,
      model: config.model,
      approvalPolicy: config.approvalPolicy,
      sandboxMode: config.sandboxMode,
      tokenEconomyMode: config.tokenEconomyMode,
      insecure: config.insecure,
      startedAt: config.startedAt.toISOString(),
      pid: process.pid,
      capabilities: {
        // Shell Workbench reads capabilities.web.{fetch,search}.available
        // unguarded (missing key crashes the renderer - visual probe
        // 2026-11-14). The runtime implements neither web feature: both
        // honestly false.
        web: { fetch: { available: false }, search: { available: false } },
        chat: { status: 'available', enabled: true },
        tools: { status: 'available', enabled: true },
        // decision #9 (NEXT-SESSION-PROMPT): these endpoints are not in this
        // build - report honestly instead of advertising routes that 404
        skills: { status: 'unavailable', enabled: false },
        attachments: { status: 'unavailable', enabled: false },
        memory: { status: 'unavailable', enabled: false },
        knowledge: { status: 'unavailable', enabled: false },
        mcp: { status: 'unavailable', enabled: false },
        delegation: { status: 'unavailable', enabled: false },
        review: { status: 'unavailable', enabled: false },
      },
    };
    // shell compares `model` against its expectation -> mismatch means runtime_config_mismatch
    return info;
  });

  router.get('/v1/threads', (_req, m) => {
    const limit = Number(m.query.get('limit') ?? 100);
    // same clamp as the detail endpoint: legacy rows carry pre-pin preset ids,
    // the list face must agree with GET /v1/threads/:id (BH-15/FIX-15)
    return { threads: store.listThreads(Number.isFinite(limit) ? limit : 100).map((t) => ({ ...toContractThread(t), model: ctx.servedModel })) };
  });

  router.post('/v1/threads', (_req, _m, body: any) => {
    const rec = store.createThread({
      id: `thread_${randomUUID()}`,
      title: typeof body?.title === 'string' && body.title ? body.title : '新会话',
      status: 'idle',
      mode: body?.mode === 'plan' ? 'plan' : 'agent',
      workspace: typeof body?.workspace === 'string' ? body.workspace : undefined,
      // the runtime serves exactly one model (servedModel); the shell composer
      // sends legacy preset ids (glm-4.5/glm-4-air) that the provider rejects
      model: ctx.servedModel,
    });
    bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });
    return toContractThread(rec);
  });

  router.get('/v1/threads/:id', (_req, m) => {
    const thread = store.getThread(m.params.id!);
    if (!thread) throw { code: 'not_found', message: `thread ${m.params.id} not found` } as any;
    const running = store.runningTurnOfThread(thread.id);
    // turns[] with hydrated items (original getThread semantics: ThreadSchema
    // turns[] + per-turn items, dist/server/routes/threads.js) - the shell IM
    // poll loop (waitForAssistantResult) finds its target turn here and the
    // renderer builds history blocks from turns[].items (BH-01/FIX-01)
    const turns = store.listTurnsOfThread(thread.id).map((t) => toContractTurn(t, store.listItemsOfTurn(t.id)));
    // SSE resume watermark: shells subscribe since_seq=latestSeq instead of
    // replaying the whole ledger from 0 (renderer thread.latestSeq ?? 0)
    const latestSeq = store.maxSeqOf(thread.id);
    // shell IM polls this endpoint (1.5s cadence) for result status + latest text
    return {
      ...toContractThread(thread),
      // threads created before the model pin carry legacy preset ids - report
      // what the runtime actually serves so the shell labels stay truthful
      model: ctx.servedModel,
      status: running ? 'running' : thread.status,
      turns,
      latestSeq,
      runningTurnId: running?.id,
      latestAssistantText: store.latestAssistantText(thread.id),
    };
  });

  router.patch('/v1/threads/:id', (_req, m, body: any) => {
    const updated = store.updateThread(m.params.id!, {
      ...(typeof body?.title === 'string' ? { title: body.title } : {}),
      ...(body?.status === 'idle' || body?.status === 'archived' ? { status: body.status } : {}),
      ...(body?.mode === 'agent' || body?.mode === 'plan' ? { mode: body.mode } : {}),
    });
    if (!updated) throw { code: 'not_found', message: 'thread not found' } as any;
    bus.emit(updated.id, 'thread_updated', { title: updated.title, status: updated.status });
    return toContractThread(updated);
  });

  router.delete('/v1/threads/:id', (_req, m) => {
    if (!store.getThread(m.params.id!)) throw { code: 'not_found', message: 'thread not found' } as any;
    store.deleteThread(m.params.id!);
    return { ok: true };
  });

  router.post('/v1/threads/:id/turns', (_req, m, body: any) => {
    // attachments upload is a named stub (decision #9) - never silently drop
    // submitted content: fail the request instead of losing it. BH-21/FIX-20:
    // intercept `attachmentIds` (the renderer's real field name, AppShell:4783)
    // alongside the legacy `attachments` alias.
    const attachmentIds = Array.isArray(body?.attachmentIds) ? body.attachmentIds : [];
    const attachments = Array.isArray(body?.attachments) ? body.attachments : [];
    if (attachmentIds.length > 0 || attachments.length > 0) {
      throw {
        code: 'not_implemented',
        message: 'turn attachments: the attachments endpoints are not in this build (named stub, spec §2/decision #9)',
      } as any;
    }
    return turns.startTurn(m.params.id!, {
      prompt: String(body?.prompt ?? ''),
      displayText: typeof body?.displayText === 'string' ? body.displayText : undefined,
      // pinned to the served model - the kernel never forwards shell preset ids
      model: ctx.servedModel,
      mode: typeof body?.mode === 'string' ? body.mode : undefined,
      attachmentIds: Array.isArray(body?.attachmentIds) ? body.attachmentIds : undefined,
    });
  });

  router.get('/v1/threads/:id/turns/:turnId', (_req, m) => {
    const turn = store.getTurn(m.params.turnId!);
    if (!turn || turn.thread_id !== m.params.id) throw { code: 'not_found', message: 'turn not found' } as any;
    // same wire shape as thread-detail turns[] entries (TurnSchema + hydrate)
    return toContractTurn(turn, store.listItemsOfTurn(turn.id));
  });

  router.post('/v1/threads/:id/turns/:turnId/interrupt', (_req, m, body: any) => {
    const discard = body?.discard === true;
    turns.interruptTurn(m.params.id!, m.params.turnId!, discard);
    return { ok: true, discard };
  });

  router.post('/v1/threads/:id/turns/:turnId/steer', (_req, m, body: any) => {
    turns.steerTurn(m.params.id!, m.params.turnId!, body ?? {});
    return { ok: true };
  });

  // GET /v1/usage - minimal aggregate over persisted usage events (A10; the
  // events themselves are emitted per turn since the SPEC §11 usage guardrail)
  router.get('/v1/usage', (_req, m) => {
    const threadId = m.query.get('threadId') ?? undefined;
    const events = store.usageEvents(threadId ?? undefined);
    const sum = (list: typeof events) => {
      const acc = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0, turns: 0 };
      for (const ev of list) {
        const t = (ev as any).tokens ?? {};
        acc.inputTokens += Number(t.input ?? 0);
        acc.outputTokens += Number(t.output ?? 0);
        acc.reasoningTokens += Number(t.reasoning ?? 0);
        acc.cacheReadTokens += Number(t.cache?.read ?? 0);
        acc.cacheWriteTokens += Number(t.cache?.write ?? 0);
        acc.cost += Number((ev as any).cost ?? 0);
        acc.turns += 1;
      }
      return acc;
    };
    const byThread = new Map<string, typeof events>();
    for (const ev of events) {
      const list = byThread.get(ev.threadId) ?? [];
      list.push(ev);
      byThread.set(ev.threadId, list);
    }
    return {
      threads: [...byThread.entries()].map(([id, list]) => ({ threadId: id, ...sum(list) })),
      total: sum(events),
    };
  });

  // GET /v1/workspace/status - H3 (feature-checklist §H): real implementation
  // replacing the decision-#9 stub. Shape/semantics ported from the original
  // (dist/server/routes/workspace.js + LocalWorkspaceInspector): ?path= query
  // (missing -> empty status), git fields best-effort null outside a repo.
  router.get('/v1/workspace/status', (_req, m) => workspaceStatus(m.query.get('path')));

  // P1/P2 named stubs - decision #9 (NEXT-SESSION-PROMPT): P1 memory/knowledge/
  // attachments/skills are not in this build; every unimplemented route answers
  // 501 not_implemented so callers never see a bare 404 (spec §2 P2 纪律)
  const stub501 = (what: string) => () => {
    throw { code: 'not_implemented', message: `${what}: implemented in a later build (named stub, spec §2/decision #9)` } as any;
  };
  router.post('/v1/threads/:id/fork', stub501('thread fork'));
  router.post('/v1/threads/:id/goal', stub501('thread goal'));
  router.get('/v1/threads/:id/goal', stub501('thread goal'));
  router.delete('/v1/threads/:id/goal', stub501('thread goal'));
  router.get('/v1/threads/:id/todos', stub501('thread todos'));
  router.post('/v1/threads/:id/todos', stub501('thread todos'));
  router.delete('/v1/threads/:id/todos', stub501('thread todos'));
  router.post('/v1/threads/:id/compact', stub501('thread compact'));
  router.post('/v1/approvals/:id', stub501('approvals'));
  router.post('/v1/user-inputs/:id', stub501('user-inputs'));
  router.post('/v1/user-input/:id', stub501('user-inputs (legacy spelling)'));
  router.post('/v1/sessions/:id/resume-thread', stub501('session resume'));
  router.get('/v1/attachments', stub501('attachments list'));
  router.post('/v1/attachments', stub501('attachments upload'));
  router.post('/v1/attachments/from-file', stub501('attachments from-file'));
  // BH-18/FIX-17: static diagnostics route must register BEFORE /v1/attachments/:id
  // (first registered match wins) or the :id param swallows it with the wrong message
  router.get('/v1/attachments/diagnostics', stub501('attachment diagnostics'));
  router.get('/v1/attachments/:id', stub501('attachment meta'));
  router.get('/v1/attachments/:id/content', stub501('attachment content'));
  router.get('/v1/attachments/:id/diagnostics', stub501('attachment diagnostics'));
  router.get('/v1/memory', stub501('memory list'));
  router.post('/v1/memory', stub501('memory create'));
  router.get('/v1/memory/diagnostics', stub501('memory diagnostics'));
  router.patch('/v1/memory/:id', stub501('memory update'));
  router.delete('/v1/memory/:id', stub501('memory delete'));
  router.get('/v1/knowledge/:action', stub501('knowledge'));
  router.post('/v1/knowledge/:action', stub501('knowledge'));
  router.delete('/v1/knowledge/:action', stub501('knowledge'));
  router.get('/v1/knowledge/:action/:sub', stub501('knowledge'));
  router.post('/v1/knowledge/:action/:sub', stub501('knowledge'));
  router.delete('/v1/knowledge/:action/:sub', stub501('knowledge'));
  router.get('/v1/skills', stub501('skills list'));
  router.post('/v1/skills/refresh', stub501('skills refresh'));
  router.post('/v1/skills/install', stub501('skills install'));
  router.get('/v1/runtime/tools', stub501('runtime tools diagnostics'));
  router.post('/v1/model/generate', stub501('model generate'));
  router.get('/v1/threads/:id/review', stub501('thread review (spec §2 P2)'));
  router.post('/v1/threads/:id/review', stub501('thread review (spec §2 P2)'));
  router.delete('/v1/threads/:id/review', stub501('thread review (spec §2 P2)'));
  router.get('/data-compliance/:action', stub501('data-compliance (spec §2 P2)'));
  router.post('/data-compliance/:action', stub501('data-compliance (spec §2 P2)'));
  router.get('/data-compliance/:action/:sub', stub501('data-compliance (spec §2 P2)'));
  router.post('/data-compliance/:action/:sub', stub501('data-compliance (spec §2 P2)'));
}
