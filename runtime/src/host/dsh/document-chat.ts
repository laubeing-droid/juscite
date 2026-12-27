/**
 * P03-W06：文书专属会话宿主入口（host.ts / serve-entry / absorb-rig 共用）。
 */
import { randomUUID } from 'node:crypto';
import type { Store } from '../../store/db.js';
import type { DshDocumentChatFace, DshDocumentSnapshot } from './context.js';

export interface DocumentTurnPort {
  startTurn(threadId: string, params: Parameters<import('../../delegate/turn-manager.js').TurnManager['startTurn']>[1], options?: Parameters<import('../../delegate/turn-manager.js').TurnManager['startTurn']>[2]): { turnId: string };
  interruptTurn(threadId: string, turnId: string, discard?: boolean, reason?: import('../../delegate/turn-manager.js').InterruptReason): void;
}

function docFail(code: string, message: string, status: number): never {
  throw Object.assign(new Error(message), { code, status, docsStatus: status });
}

function requireBoundedId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) docFail('validation_error', `${field} is required`, 400);
  return value.trim();
}

function requireBoundThread(store: Store, documentId: string, threadId: string) {
  const thread = store.getThread(threadId);
  if (!thread) docFail('not_found', 'document thread not found', 404);
  if (thread.scope !== 'document') docFail('forbidden', 'document_thread_forbidden: 目标不是文书专属会话', 403);
  if (thread.document_id !== documentId) docFail('forbidden', 'document_thread_forbidden: 会话与文书绑定不匹配', 403);
  return thread;
}

function parseFrozenReferences(rawRefs: unknown): DshDocumentSnapshot['frozenReferences'] {
  if (rawRefs === undefined) return undefined;
  if (!Array.isArray(rawRefs) || rawRefs.length > 8) docFail('validation_error', 'invalid_document_context_frozen_references', 400);
  let total = 0;
  return rawRefs.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) docFail('validation_error', 'invalid_frozen_reference', 400);
    const ref = raw as { anchorId?: unknown; start?: unknown; end?: unknown; text?: unknown };
    if (typeof ref.text !== 'string' || !ref.text || ref.text.length > 24000) docFail('validation_error', 'invalid_frozen_reference_text', 400);
    if (!Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end) || Number(ref.start) < 0 || Number(ref.end) <= Number(ref.start)) docFail('validation_error', 'invalid_frozen_reference_range', 400);
    if (ref.anchorId !== undefined && (typeof ref.anchorId !== 'string' || !ref.anchorId.trim() || ref.anchorId.length > 200)) docFail('validation_error', 'invalid_frozen_reference_anchor', 400);
    total += ref.text.length;
    if (total > 200000) docFail('validation_error', 'invalid_document_context_frozen_references', 400);
    return { ...(typeof ref.anchorId === 'string' ? { anchorId: ref.anchorId.trim() } : {}), start: Number(ref.start), end: Number(ref.end), text: ref.text };
  });
}

function parseDocumentSnapshot(documentId: string, input: unknown): DshDocumentSnapshot | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) docFail('validation_error', 'invalid_document_context', 400);
  const v = input as Record<string, unknown>;
  if (typeof v.documentId !== 'string' || v.documentId !== documentId) docFail('forbidden', 'document_context_binding_mismatch', 403);
  if (!Number.isSafeInteger(v.revision) || Number(v.revision) < 1) docFail('validation_error', 'invalid_document_context_revision', 400);
  if (typeof v.text !== 'string') docFail('validation_error', 'invalid_document_context_text', 400);
  if (v.title !== undefined && typeof v.title !== 'string') docFail('validation_error', 'invalid_document_context_title', 400);
  const frozenReferences = parseFrozenReferences(v.frozenReferences);
  return {
    documentId, revision: Number(v.revision), text: v.text,
    ...(typeof v.title === 'string' ? { title: v.title } : {}),
    ...(v.contentComplete === false ? { contentComplete: false } : {}),
    ...(frozenReferences ? { frozenReferences } : {}),
  };
}

function projectDocumentTurns(store: Store, threadId: string) {
  return store.listTurnsOfThread(threadId).map((turn) => {
    let document: { documentId: string; revision: number; title?: string; contentComplete: boolean } | undefined;
    if (turn.document_meta) {
      try {
        const meta = JSON.parse(turn.document_meta) as Record<string, unknown>;
        if (typeof meta.documentId === 'string' && typeof meta.revision === 'number') {
          document = { documentId: meta.documentId, revision: meta.revision, ...(typeof meta.title === 'string' ? { title: meta.title } : {}), contentComplete: meta.contentComplete !== false };
        }
      } catch {}
    }
    const items = store.listItemsOfTurn(turn.id).map((item) => ({
      id: item.id, turnId: item.turnId, kind: item.kind,
      ...(item.role ? { role: item.role } : {}), ...(item.status ? { status: item.status } : {}),
      ...(typeof item.text === 'string' ? { text: item.text } : {}),
      ...(typeof item.displayText === 'string' ? { displayText: item.displayText } : {}),
      ...(typeof item.message === 'string' ? { message: item.message } : {}),
    }));
    return { id: turn.id, status: turn.status, ...(turn.error ? { error: turn.error } : {}), ...(turn.mode ? { mode: turn.mode } : {}), ...(document ? { document } : {}), items };
  });
}

function rethrowWithDocsStatus(error: unknown, fallback: string): never {
  const err = error as { status?: number; message?: string; code?: string };
  if (typeof err?.status === 'number') throw Object.assign(new Error(err.message ?? fallback), { code: err.code, status: err.status, docsStatus: err.status });
  throw error;
}

export function createDocumentChatHost(deps: { store: Store; turns: DocumentTurnPort }): DshDocumentChatFace {
  const { store, turns } = deps;
  const requireObj = (i: unknown) => { if (!i || typeof i !== 'object') docFail('validation_error', 'input required', 400); return i as Record<string, unknown>; };
  return {
    async createThread(input) {
      const b = requireObj(input), documentId = requireBoundedId(b.documentId, 'documentId'), id = `thread_${randomUUID()}`;
      const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 120) : '文书对话';
      store.createThread({ id, title, status: 'idle', mode: 'agent', scope: 'document', document_id: documentId } as Parameters<Store['createThread']>[0]);
      return { ok: true as const, threadId: id };
    },
    async read(input) {
      const b = requireObj(input), documentId = requireBoundedId(b.documentId, 'documentId'), threadId = requireBoundedId(b.threadId, 'threadId');
      const thread = requireBoundThread(store, documentId, threadId);
      const status = store.runningTurnOfThread(thread.id) ? 'running' : store.pendingTurnsOfThread(thread.id).length > 0 ? 'queued' : thread.status;
      return { ok: true as const, threadId: thread.id, documentId, status, turns: projectDocumentTurns(store, thread.id) };
    },
    async turn(input) {
      const b = requireObj(input), documentId = requireBoundedId(b.documentId, 'documentId'), threadId = requireBoundedId(b.threadId, 'threadId');
      requireBoundThread(store, documentId, threadId);
      if (typeof b.prompt !== 'string' || !b.prompt.trim() || b.prompt.length > 20_000) docFail('validation_error', 'prompt is required (<=20,000 chars)', 400);
      const displayText = typeof b.displayText === 'string' ? b.displayText : b.prompt;
      const snapshot = parseDocumentSnapshot(documentId, b.documentContext);
      if (b.toolPolicy !== undefined && b.toolPolicy !== 'none') {
        const allow = (b.toolPolicy as { allow?: unknown })?.allow;
        if (!snapshot || !Array.isArray(allow) || !allow.length || allow.some((n) => n !== 'docx_read' && n !== 'docx_edit')) docFail('validation_error', 'document_turn_tools_forbidden', 400);
      }
      const toolPolicy = b.toolPolicy === undefined ? 'none' : (b.toolPolicy as 'none' | { allow: string[] });
      try { return { ok: true as const, turnId: turns.startTurn(threadId, { prompt: b.prompt, displayText, mode: 'agent', toolPolicy, memoryPolicy: 'none', ...(snapshot ? { documentContext: snapshot } : {}) }, { queue: false }).turnId }; }
      catch (err) { rethrowWithDocsStatus(err, 'document turn rejected'); }
    },
    async interrupt(input) {
      const b = requireObj(input), documentId = requireBoundedId(b.documentId, 'documentId'), threadId = requireBoundedId(b.threadId, 'threadId');
      requireBoundThread(store, documentId, threadId);
      const turnId = typeof b.turnId === 'string' ? b.turnId.trim() : '';
      if (!turnId) docFail('validation_error', 'turnId is required', 400);
      const turn = store.getTurn(turnId);
      if (!turn || turn.thread_id !== threadId) docFail('not_found', 'turn not found on document thread', 404);
      const allowed = new Set(['user-stop', 'disposed', 'guardrail-timeout', 'replaced']);
      const reason = typeof b.reason === 'string' && allowed.has(b.reason) ? (b.reason as 'user-stop' | 'disposed' | 'guardrail-timeout' | 'replaced') : 'user-stop';
      try { turns.interruptTurn(threadId, turnId, false, reason); }
      catch (err) { rethrowWithDocsStatus(err, 'document turn interrupt rejected'); }
      return { ok: true as const };
    },
    async clear(input) {
      const b = requireObj(input), documentId = requireBoundedId(b.documentId, 'documentId'), threadId = requireBoundedId(b.threadId, 'threadId');
      requireBoundThread(store, documentId, threadId);
      if (store.runningTurnOfThread(threadId) || store.pendingTurnsOfThread(threadId).length > 0) docFail('conflict', 'document_thread_busy: 有进行中回合时不能清空对话', 409);
      const cleared = store.listTurnsOfThread(threadId).length;
      store.clearThreadConversation(threadId);
      return { ok: true as const, cleared };
    },
    async events(input) {
      const b = requireObj(input), documentId = requireBoundedId(b.documentId, 'documentId'), threadId = requireBoundedId(b.threadId, 'threadId');
      const thread = requireBoundThread(store, documentId, threadId);
      const sinceSeq = b.sinceSeq === undefined || b.sinceSeq === null ? 0 : Number(b.sinceSeq);
      if (!Number.isSafeInteger(sinceSeq) || sinceSeq < 0) docFail('validation_error', 'sinceSeq must be a non-negative integer', 400);
      return { ok: true as const, threadId: thread.id, documentId, events: store.eventsSince(thread.id, sinceSeq) as unknown as Array<Record<string, unknown>> };
    },
  };
}
