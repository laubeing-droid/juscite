/**
 * Internal gate routes (gui-tool-context, office-fallback, approvals, user-inputs, tool-updates)
 * plus attachment and memory REST route families.
 */
import { RuntimeApiError } from '../contract/types.js';
import { mcpContextToolNameOf } from './gui-tools.js';
import { runToolWithApproval } from './approval-gate.js';
import { JUSCITE_GUI_TOOL_DEFS } from '../tools/juscite-gui-tools.js';
import { toolUpdateFace, type ToolStreamUpdate } from './tool-stream.js';
import { askUserInput, parseUserInputResolveBody } from './user-input-gate.js';
import {
  createMemoryFace,
  deleteMemoryFace,
  listMemoriesFace,
  memoryDiagnosticsFace,
  updateMemoryFace,
} from './memory.js';
import {
  attachmentDiagnosticsFace,
  getAttachmentContentFace,
  getAttachmentMetaFace,
  uploadAttachmentFace,
  uploadAttachmentFromFileFace,
} from './attachments.js';
import type { Router } from './router.js';
import type { RuntimeContext } from './http-types.js';
import { memoryPluginForwarderOf, sendJson } from './http-security.js';
import { stub501 } from './http-usage.js';

function handleResolveApproval(ctx: RuntimeContext, approvalId: string, body: any) {
  if (body === null || typeof body !== 'object' || (body.decision !== 'allow' && body.decision !== 'deny')) {
    throw new RuntimeApiError(
      'validation_error',
      `invalid approval body: decision must be 'allow' or 'deny'`,
      400,
      [{ path: ['decision'], message: "required, one of 'allow' | 'deny'" }],
    );
  }
  const reason = body.reason !== undefined ? (typeof body.reason === 'string' ? body.reason : undefined) : undefined;
  if (body.reason !== undefined && reason === undefined) {
    throw new RuntimeApiError('validation_error', 'approval reason must be a string', 400, [{ path: ['reason'], message: 'must be a string' }]);
  }
  const approval = ctx.gate.get(approvalId);
  if (!approval) {
    const saved = ctx.store.getItem('item_' + approvalId);
    if (saved?.kind === 'approval' && saved.approvalId === approvalId && saved.status !== 'pending') {
      throw new RuntimeApiError('conflict', 'approval already decided: ' + approvalId, 409);
    }
    throw new RuntimeApiError('not_found', 'approval not found: ' + approvalId, 404);
  }
  if (approval.status !== 'pending' || !ctx.gate.decide(approvalId, body.decision, reason)) {
    throw new RuntimeApiError('conflict', `approval already decided: ${approvalId}`, 409);
  }
  return { approvalId, decision: body.decision, status: body.decision === 'allow' ? 'allowed' : 'denied' };
}

function handleResolveUserInput(ctx: RuntimeContext, inputId: string, body: any) {
  const parsed = parseUserInputResolveBody(body);
  if (!parsed.ok) {
    throw new RuntimeApiError('validation_error', 'invalid user input body', 400, parsed.issues);
  }
  const pending = ctx.userInputGate.get(inputId);
  if (!pending) throw new RuntimeApiError('not_found', `user input not found: ${inputId}`, 404);
  if (!ctx.userInputGate.resolve(inputId, parsed.resolution)) {
    throw new RuntimeApiError('conflict', `user input already resolved: ${inputId}`, 409, {
      inputId,
      threadId: pending.threadId,
      status: pending.status,
      resolvedAt: pending.resolvedAt,
      ...(pending.status === 'submitted' ? { answers: pending.answers, skipped: pending.skipped } : { code: 'question_cancelled' }),
    });
  }
  return {
    inputId,
    status: parsed.resolution.status,
    ...(parsed.resolution.status === 'submitted' ? { answers: parsed.resolution.answers } : {}),
  };
}

function registerOfficeFallbackRoutes(router: Router, ctx: RuntimeContext): void {
  const { store } = ctx;
  router.post('/v1/runtime/office-fallback/mark', (_req, _m, body: any) => {
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const turnId = typeof body?.turnId === 'string' ? body.turnId.trim() : '';
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    const operation = typeof body?.operation === 'string' ? body.operation.trim() : '';
    if (!threadId || !turnId || !reason) {
      throw new RuntimeApiError('validation_error', 'office fallback mark requires threadId, turnId, reason', 400);
    }
    const turn = store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) {
      throw new RuntimeApiError('not_found', `turn ${turnId} not found on thread ${threadId}`, 404);
    }
    ctx.officeFallback!.mark(threadId, turnId, { reason, operation });
    return { marked: true, scope: 'turn' };
  });

  router.post('/v1/runtime/office-fallback/consume', (_req, _m, body: any) => {
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const turnId = typeof body?.turnId === 'string' ? body.turnId.trim() : '';
    if (!threadId || !turnId) {
      throw new RuntimeApiError('validation_error', 'office fallback consume requires threadId, turnId', 400);
    }
    const turn = store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) {
      throw new RuntimeApiError('not_found', `turn ${turnId} not found on thread ${threadId}`, 404);
    }
    const evidence = ctx.officeFallback!.consume(threadId, turnId);
    if (!evidence) return { eligible: false };
    ctx.officeFallback!.grant(threadId, turnId);
    return { eligible: true, scope: 'turn', ...evidence };
  });

  router.get('/v1/runtime/office-fallback/status', () => ({ eligible: ctx.officeFallback!.hasAnyEligible() }));
}

function registerApprovalAndInputRoutes(router: Router, ctx: RuntimeContext): void {
  const { store, bus, turns } = ctx;
  router.post('/v1/runtime/approvals/ask', (req, _m, body: any) => {
    const definition = JUSCITE_GUI_TOOL_DEFS.find((tool) => tool.name === body?.tool);
    if (!definition) throw new RuntimeApiError('not_found', 'unknown GUI tool', 404);
    if (body?.policy !== definition.policy) throw new RuntimeApiError('forbidden', 'GUI tool policy does not match its registered definition', 403);
    if (body.args !== undefined && (!body.args || typeof body.args !== 'object' || Array.isArray(body.args))) {
      throw new RuntimeApiError('validation_error', 'GUI tool args must be an object', 400);
    }
    return runToolWithApproval(ctx.gate, store, bus, ctx.config.approvalPolicy ?? 'auto', {
      threadId: typeof body.threadId === 'string' ? body.threadId : '',
      turnId: typeof body.turnId === 'string' ? body.turnId : undefined,
      callId: typeof body.callId === 'string' ? body.callId : undefined,
      tool: definition.name,
      toolPolicy: definition.policy,
      schema: definition.inputSchema,
      readOnly: definition.readOnly,
      ...(body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? { args: body.args as Record<string, unknown> } : {}),
    }, async (approval) => {
      if (req.socket.destroyed) throw new RuntimeApiError('aborted', 'GUI tool executor disconnected before approval was delivered', 499);
      return approval;
    }, { replay: 'unknown', signal: turns.signalOfRun(typeof body.turnId === 'string' ? body.turnId : undefined) });
  });

  router.post('/v1/runtime/tool-updates', (_req, _m, body: any) => toolUpdateFace(store, bus, body as ToolStreamUpdate));
  router.post('/v1/approvals/:id', (_req, m, body: any) => handleResolveApproval(ctx, m.params.id!, body));
  const resolveUserInputRoute = (_req: any, m: any, body: any) => handleResolveUserInput(ctx, m.params.id!, body);
  router.post('/v1/user-inputs/:id', resolveUserInputRoute);
  router.post('/v1/user-input/:id', resolveUserInputRoute);
  router.post('/v1/runtime/user-inputs/ask', (_req, _m, body: any) =>
    askUserInput(ctx.userInputGate, store, bus, {
      threadId: String(body?.threadId ?? ''),
      ...(body?.prompt !== undefined ? { prompt: body.prompt } : {}),
      ...(body?.question !== undefined ? { question: body.question } : {}),
      ...(body?.message !== undefined ? { message: body.message } : {}),
      ...(body?.questions !== undefined ? { questions: body.questions } : {}),
    }),
  );
}

function registerAttachmentAndMemoryRoutes(router: Router, ctx: RuntimeContext): void {
  const attachments = () => ctx.attachmentStore;
  router.get('/v1/attachments', stub501('attachments list (not in the original attachment contract - see /v1/attachments/diagnostics)'));
  router.post('/v1/attachments', async (_req, _m, body: unknown, res) => {
    const attachment = await uploadAttachmentFace(attachments(), body);
    sendJson(res, 201, { attachment });
    return undefined;
  });
  router.post('/v1/attachments/from-file', async (_req, _m, body: unknown, res) => {
    const attachment = await uploadAttachmentFromFileFace(attachments(), ctx.store, body);
    sendJson(res, 201, { attachment });
    return undefined;
  });
  // Static diagnostics route must register before /v1/attachments/:id.
  router.get('/v1/attachments/diagnostics', async () => attachmentDiagnosticsFace(attachments()));
  router.get('/v1/attachments/:id', async (_req, m) => getAttachmentMetaFace(attachments(), m.params.id!));
  router.get('/v1/attachments/:id/content', async (_req, m) => getAttachmentContentFace(attachments(), m.params.id!, m.query));

  router.get('/v1/memory', async (_req, m) => listMemoriesFace(memoryPluginForwarderOf(ctx), m.query));
  router.post('/v1/memory', async (_req, _m, body: unknown, res) => {
    const memory = await createMemoryFace(memoryPluginForwarderOf(ctx, _req.headers.cookie), ctx.memoryStore, body);
    sendJson(res, 201, { memory });
    return undefined;
  });
  router.get('/v1/memory/diagnostics', async (_req, m) => memoryDiagnosticsFace(
    memoryPluginForwarderOf(ctx), ctx.memoryStore, m.query.get('threadId') ?? undefined, m.query.get('turnId') ?? undefined,
  ));
  router.patch('/v1/memory/:id', async (_req, m, body: unknown) => ({
    memory: await updateMemoryFace(memoryPluginForwarderOf(ctx, _req.headers.cookie), ctx.memoryStore, m.params.id!, body),
  }));
  router.delete('/v1/memory/:id', async (_req, m) => {
    const permanent = m.query.get('permanent') === 'true';
    const expectedRevisionRaw = m.query.get('expectedRevision');
    const expectedRevision = expectedRevisionRaw !== null && expectedRevisionRaw !== '' ? Number(expectedRevisionRaw) : undefined;
    if (permanent) {
      return await deleteMemoryFace(memoryPluginForwarderOf(ctx, _req.headers.cookie), ctx.memoryStore, m.params.id!, true, expectedRevision);
    }
    return { memory: await deleteMemoryFace(memoryPluginForwarderOf(ctx, _req.headers.cookie), ctx.memoryStore, m.params.id!, false, expectedRevision) };
  });
}

export function registerGateAndStorageRoutes(router: Router, ctx: RuntimeContext): void {
  router.get('/v1/runtime/gui-tool-context', (_req, m) => {
    const asked = m.query.get('tool') ?? '';
    const tool = mcpContextToolNameOf(asked);
    const resolved = tool ? ctx.guiTools?.resolve(tool, ctx.store) : undefined;
    if (!resolved) throw { code: 'conflict', message: `no thread context for gui tool ${asked}` } as any;
    const background = resolved.turnId
      ? ctx.store.listItemsOfTurn(resolved.turnId).some((item) => item.kind === 'user_message' && item.background === true)
      : false;
    return { ...resolved, ...(background ? { background: true } : {}) };
  });
  registerOfficeFallbackRoutes(router, ctx);
  registerApprovalAndInputRoutes(router, ctx);
  registerAttachmentAndMemoryRoutes(router, ctx);
}
