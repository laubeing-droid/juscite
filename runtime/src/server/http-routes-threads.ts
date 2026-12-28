/**
 * Thread sub-routes: delete, turn actions (get/interrupt/steer), turn inline attachment execution,
 * and thread-ops (fork/goal/todos/compact/resume-thread).
 */
import { RuntimeApiError } from '../contract/types.js';
import { toContractThread, toContractTurn } from '../store/db.js';
import { threadModelFace } from './model-face.js';
import {
  clearGoal,
  clearTodos,
  compactThread,
  forkThread,
  getGoal,
  getTodos,
  resumeThread,
  setGoal,
  setTodos,
} from './thread-ops.js';
import { uploadAttachmentFromFileFace, validateTurnAttachmentIds } from './attachments.js';
import type { Router } from './router.js';
import type { RuntimeContext } from './http-types.js';
import { compactionIntent, genericThreadOf } from './http-usage.js';

export function registerThreadListRoute(router: Router, ctx: RuntimeContext): void {
  router.get('/v1/threads', (_req, m) => {
    const limit = Number(m.query.get('limit') ?? 100);
    return {
      ...(m.query.get('marks') === '1' ? { marks: ctx.store.listMarks() } : {}),
      threads: ctx.store.listThreads(Number.isFinite(limit) ? limit : 100, m.query.get('sideParentId') || undefined)
        .map((t) => ({ ...toContractThread(t), model: threadModelFace(t.model, ctx.modelCatalog!) })),
    };
  });
}

export function validateTurnRequestBody(body: any): void {
  if (body?.background !== undefined && typeof body.background !== 'boolean') {
    throw new RuntimeApiError('validation_error', 'background must be a boolean', 400);
  }
  if (body?.classification !== undefined) {
    const classification = body.classification;
    if (!classification || typeof classification !== 'object' || Array.isArray(classification)
      || typeof classification.input !== 'string' || !classification.input.trim()
      || !Array.isArray(classification.questions) || classification.questions.length > 64) {
      throw new RuntimeApiError(
        'validation_error',
        'classification_invalid: classification must be an object with non-empty input and at most 64 questions',
        400,
      );
    }
  }
}

async function cleanupOrphanAttachments(ctx: RuntimeContext, threadId: string, uploadedOrphanIds: string[]): Promise<void> {
  if (uploadedOrphanIds.length === 0) return;
  const storeAny = ctx.attachmentStore as { discard?: (id: string) => Promise<unknown> } | undefined;
  const referenced = new Set(ctx.store.listItemsOfThread(threadId).flatMap((item) => item.attachmentIds ?? []));
  let discarded = 0;
  for (const id of uploadedOrphanIds) {
    if (referenced.has(id)) {
      discarded += 1;
      continue;
    }
    try {
      await storeAny?.discard?.(id);
      discarded += 1;
    } catch {
      /* 清理失败不掩盖原始错误；孤儿件具名留痕 */
    }
  }
  if (discarded < uploadedOrphanIds.length) {
    process.stderr.write(`[juscite runtime] ${uploadedOrphanIds.length - discarded} orphaned inline attachment(s) could not be discarded (ids: ${uploadedOrphanIds.join(',')})\n`);
  }
}

export async function executeTurnWithInlineAttachments(
  ctx: RuntimeContext,
  threadId: string,
  threadWorkspace: string | undefined,
  body: any,
  inline: unknown[],
  attachmentIds: string[],
  params: Parameters<RuntimeContext['turns']['startTurn']>[1],
  options: Parameters<RuntimeContext['turns']['startTurn']>[2],
  validateEntry: (entry: unknown) => void,
) {
  const uploadedOrphanIds: string[] = [];
  try {
    for (const entry of inline) {
      validateEntry(entry);
      const rec = entry as { path: string; name?: unknown; mimeType?: unknown };
      const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name : rec.path.split(/[\\/]/).at(-1) ?? 'attachment';
      const workspace = typeof body?.workspace === 'string' && body.workspace ? body.workspace : threadWorkspace;
      const uploaded = await uploadAttachmentFromFileFace(ctx.attachmentStore, ctx.store, {
        name,
        sourcePath: String(rec.path),
        ...(typeof rec.mimeType === 'string' ? { mimeType: rec.mimeType } : {}),
        threadId,
        ...(workspace ? { workspace } : {}),
      });
      attachmentIds.push(uploaded.id);
      uploadedOrphanIds.push(uploaded.id);
    }
    await validateTurnAttachmentIds(ctx.attachmentStore, attachmentIds);
    const response = ctx.turns.startTurn(threadId, params, options);
    if (!response.duplicate) uploadedOrphanIds.length = 0;
    return response;
  } finally {
    await cleanupOrphanAttachments(ctx, threadId, uploadedOrphanIds);
  }
}

export function registerThreadDeleteRoute(router: Router, ctx: RuntimeContext): void {
  const { store } = ctx;
  router.delete('/v1/threads/:id', (_req, m) => {
    genericThreadOf(store, m.params.id!);
    if (!store.getThread(m.params.id!)) throw { code: 'not_found', message: 'thread not found' } as any;
    if (m.query.get('archivedOnly') === '1') {
      const latest = store.getThread(m.params.id!);
      if (latest?.status !== 'archived' || (latest.case_id ?? '') !== m.query.get('caseId')) {
        throw new RuntimeApiError('conflict', 'thread changed before cleanup', 409);
      }
    }
    const busy = store.runningTurnOfThread(m.params.id!) || store.pendingTurnsOfThread(m.params.id!).length > 0;
    if (busy) {
      throw new RuntimeApiError('turn_in_progress', `thread ${m.params.id} has active or queued turns - deletion is blocked until they finish`, 409);
    }
    store.deleteThread(m.params.id!);
    return { ok: true };
  });
}

export function registerTurnActionRoutes(router: Router, ctx: RuntimeContext): void {
  const { store, turns } = ctx;
  router.get('/v1/threads/:id/turns/:turnId', (_req, m) => {
    genericThreadOf(store, m.params.id!);
    const turn = store.getTurn(m.params.turnId!);
    if (!turn || turn.thread_id !== m.params.id) throw { code: 'not_found', message: 'turn not found' } as any;
    return toContractTurn(turn, store.listItemsOfTurn(turn.id), turn.status === 'failed' ? store.turnTimeoutGuardrail(turn.thread_id, turn.id) : undefined);
  });

  router.post('/v1/threads/:id/turns/:turnId/interrupt', (_req, m, body: any) => {
    genericThreadOf(store, m.params.id!);
    const reason: unknown = body?.reason;
    if (reason !== 'user-stop' && reason !== 'disposed' && reason !== 'guardrail-timeout' && reason !== 'replaced') {
      throw new RuntimeApiError('validation_error', 'interrupt requires a valid reason', 400);
    }
    const discard = body?.discard === true;
    turns.interruptTurn(m.params.id!, m.params.turnId!, discard, reason);
    return { ok: true, discard };
  });

  router.post('/v1/threads/:id/turns/:turnId/steer', (_req, m, body: any) => {
    genericThreadOf(store, m.params.id!);
    const { mode = 'steer', ...payload } = body ?? {};
    if (mode !== 'steer' && mode !== 'follow_up' && mode !== 'clear_queue') {
      throw new RuntimeApiError('validation_error', 'unsupported turn control mode', 400);
    }
    return turns.steerTurn(m.params.id!, m.params.turnId!, payload, mode);
  });
}

export function registerThreadOpsRoutes(router: Router, ctx: RuntimeContext): void {
  const { store, bus } = ctx;
  router.post('/v1/threads/:id/fork', async (_req, m, body: any) => {
    genericThreadOf(store, m.params.id!);
    return forkThread(store, bus, m.params.id!, { relation: body?.relation, title: body?.title, beforeTurnId: body?.beforeTurnId }, ctx.servedModel, ctx.modelCatalog);
  });
  router.get('/v1/threads/:id/goal', (_req, m) => { genericThreadOf(store, m.params.id!); return { goal: getGoal(store, m.params.id!) }; });
  router.post('/v1/threads/:id/goal', (_req, m, body: any) => {
    genericThreadOf(store, m.params.id!);
    return { goal: setGoal(store, bus, m.params.id!, { objective: body?.objective, status: body?.status, tokenBudget: body?.tokenBudget }) };
  });
  router.delete('/v1/threads/:id/goal', (_req, m) => { genericThreadOf(store, m.params.id!); return { cleared: clearGoal(store, bus, m.params.id!) }; });
  router.get('/v1/threads/:id/todos', (_req, m) => { genericThreadOf(store, m.params.id!); return { todos: getTodos(store, m.params.id!) }; });
  router.post('/v1/threads/:id/todos', (_req, m, body: any) => {
    genericThreadOf(store, m.params.id!);
    return { todos: setTodos(store, bus, m.params.id!, { todos: body?.todos }) };
  });
  router.delete('/v1/threads/:id/todos', (_req, m) => { genericThreadOf(store, m.params.id!); return { cleared: clearTodos(store, bus, m.params.id!) }; });
  router.post('/v1/threads/:id/compact', async (_req, m, body: any) => {
    genericThreadOf(store, m.params.id!);
    const { keepRecent, mode } = compactionIntent(body);
    if (store.runningTurnOfThread(m.params.id!)) {
      ctx.compaction?.schedule(m.params.id!, { keepRecent, mode });
      return {
        threadId: m.params.id!,
        replacedTokens: 0,
        summary: '',
        pinnedConstraints: [],
        scheduled: true,
        message: '线程有进行中的回合：压缩已接纳待处理，将在下一模型请求安全边界执行（当前零已实现节省）。',
      };
    }
    return compactThread(store, bus, m.params.id!, {
      reason: body?.reason,
      budgetTokens: body?.budgetTokens,
      keepRecent,
      ...(ctx.compaction?.summarizer ? { summarizer: ctx.compaction.summarizer } : {}),
    });
  });
  router.post('/v1/sessions/:id/resume-thread', async (_req, m, body: any) =>
    resumeThread(store, bus, m.params.id!, { workspace: body?.workspace, model: body?.model, mode: body?.mode }, ctx.servedModel, ctx.modelCatalog),
  );
}
