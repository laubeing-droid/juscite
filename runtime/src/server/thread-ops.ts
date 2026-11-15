/**
 * A4 会话管理 - the five endpoint bodies (fork / goal / todos / compact /
 * resume-thread). Semantics ported from the original runtime
 * (juscite-Kun版 dist/services/thread-service.js + routes) and adapted:
 *  - this store keys turns/items globally, so clones draw fresh ids (the
 *    original's per-thread session store kept ids verbatim);
 *  - conversation continuation lives in the opencode kernel session, so fork /
 *    resume also fork the KERNEL session (kernel.session.fork) and compact
 *    triggers the kernel's own context summarization (kernel.session.summarize)
 *    on top of the API-surface compaction item.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { EventBus } from './events.js';
import type { ModelCatalog } from './model-face.js';
import { threadModelFace } from './model-face.js';
import type { Store } from '../store/db.js';
import { toContractThread, toContractTurn } from '../store/db.js';
import {
  RuntimeApiError,
  type CompactResponse,
  type ContractThread,
  type ResumeThreadResponse,
  type ThreadGoal,
  type ThreadGoalStatus,
  type ThreadMode,
  type ThreadRecord,
  type ThreadRelation,
  type ThreadTodoItem,
  type ThreadTodoList,
  type ThreadTodoSource,
  type TurnItem,
} from '../contract/types.js';

/** Kernel-session continuation hooks (OpenCodeDelegate implements them; the
 * stub delegate has none - ops degrade to API-only semantics). Best-effort:
 * failures are logged, never surfaced as endpoint failures. */
export interface KernelSessionOps {
  forkSession(sessionId: string): Promise<string | undefined>;
  summarizeSession(threadId: string): Promise<boolean | undefined>;
}

const nowIso = () => new Date().toISOString();

const notFound = (what: string) => new RuntimeApiError('not_found', `${what} not found`, 404);
const bad = (message: string) => new RuntimeApiError('validation_error', message, 400);

// ---------------------------------------------------------------------------
// fork (POST /v1/threads/{id}/fork)
// ---------------------------------------------------------------------------

const THREAD_RELATIONS: ThreadRelation[] = ['primary', 'fork', 'side'];

export async function forkThread(
  store: Store,
  bus: EventBus,
  kernel: KernelSessionOps | undefined,
  threadId: string,
  options: { relation?: unknown; title?: unknown },
  servedModel?: string,
  modelCatalog?: ModelCatalog,
): Promise<ContractThread> {
  const parent = store.getThread(threadId);
  if (!parent) throw notFound(`thread ${threadId}`);
  if (options.title !== undefined && typeof options.title !== 'string') throw bad('fork title must be a string');
  let relation: ThreadRelation = 'fork';
  if (options.relation !== undefined) {
    if (!THREAD_RELATIONS.includes(options.relation as ThreadRelation)) {
      throw bad(`invalid fork relation: ${String(options.relation)}`);
    }
    relation = options.relation as ThreadRelation;
  }
  const title =
    (typeof options.title === 'string' && options.title.trim()) || (relation === 'side' ? `${parent.title} · side` : `${parent.title} fork`);

  const rec = cloneThread(store, parent, {
    relation,
    title,
    parentThreadId: parent.id,
    forkedFromThreadId: parent.id,
    forkedFromTitle: parent.title,
    forkedAt: nowIso(),
    copyTodos: true,
  });
  // continue the kernel conversation, not just the API history: the kernel
  // fork carries the full session context into the new session id
  const kernelSession = parent.opencode_session ? await kernelFork(kernel, parent.opencode_session) : undefined;
  if (kernelSession) store.setThreadSession(rec.id, kernelSession);
  bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });
  return threadDetail(store, rec.id, servedModel, modelCatalog);
}

// ---------------------------------------------------------------------------
// resume-thread (POST /v1/sessions/{id}/resume-thread)
// ---------------------------------------------------------------------------

export async function resumeThread(
  store: Store,
  bus: EventBus,
  kernel: KernelSessionOps | undefined,
  sessionId: string,
  options: { workspace?: unknown; model?: unknown; mode?: unknown },
  servedModel?: string,
  modelCatalog?: ModelCatalog,
): Promise<ResumeThreadResponse> {
  const source = store.getThread(sessionId) ?? store.findThreadBySession(sessionId);
  if (!source) throw notFound(`session ${sessionId}`);
  // the runtime serves exactly one model (servedModel pins the wire face); a
  // caller-supplied model is validated like the original but cannot re-point
  // the provider - it degrades to the served model
  if (options.model !== undefined && typeof options.model !== 'string') throw bad('resume model must be a string');
  if (options.workspace !== undefined && typeof options.workspace !== 'string') throw bad('resume workspace must be a string');
  let mode = source.mode;
  if (options.mode !== undefined) {
    if (options.mode !== 'agent' && options.mode !== 'plan') throw bad(`invalid resume mode: ${String(options.mode)}`);
    mode = options.mode;
  }
  const workspace = typeof options.workspace === 'string' && options.workspace.trim() ? options.workspace.trim() : source.workspace;

  const rec = cloneThread(store, source, {
    relation: 'primary',
    title: `${source.title} resumed`,
    forkedFromThreadId: source.id,
    forkedFromTitle: source.title,
    forkedAt: nowIso(),
    copyTodos: true,
    mode,
    ...(workspace !== undefined ? { workspace } : {}),
  });
  const kernelSession = source.opencode_session ? await kernelFork(kernel, source.opencode_session) : undefined;
  if (kernelSession) store.setThreadSession(rec.id, kernelSession);
  bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });

  const detail = threadDetail(store, rec.id, servedModel, modelCatalog);
  const messageCount = detail.turns.reduce<number>(
    (sum, t) => sum + (((t as { items?: unknown[] }).items?.length) ?? 0),
    0,
  );
  return { thread_id: rec.id, session_id: sessionId, message_count: messageCount, summary: rec.title };
}

/** Clone a thread with fresh turn/item ids (snapshot semantics: copy, never
 * borrow - the parent keeps mutating its own rows). Mirrors the original
 * cloneTurnForFork/cloneItemForThread finalization rules: in-flight turns end
 * 'completed' for fork/primary ('aborted', user prompt only, for side), open
 * approval items expire, open user_input items cancel. */
function cloneThread(
  store: Store,
  source: ThreadRecord,
  opts: {
    relation: ThreadRelation;
    title: string;
    parentThreadId?: string;
    forkedFromThreadId?: string;
    forkedFromTitle?: string;
    forkedAt?: string;
    copyTodos?: boolean;
    mode?: ThreadMode;
    workspace?: string;
  },
) {
  const forkId = `thread_${randomUUID()}`;
  const now = nowIso();
  const todosJson = opts.copyTodos && source.todos ? JSON.stringify(rethreadTodos(JSON.parse(source.todos) as ThreadTodoList, forkId, now)) : null;
  const sourceTurns = store.listTurnsOfThread(source.id);
  const userMessageCount = sourceTurns.reduce(
    (sum, t) => sum + store.listItemsOfTurn(t.id).filter((i) => i.kind === 'user_message').length,
    0,
  );
  // thread row FIRST: turns.thread_id has an FK to threads(id) - cloning turns
  // before the parent row exists violates the constraint
  const rec = store.createThread({
    id: forkId,
    title: opts.title,
    status: 'idle',
    mode: opts.mode ?? source.mode,
    workspace: opts.workspace ?? source.workspace,
    model: source.model,
    relation: opts.relation,
    parent_thread_id: opts.parentThreadId ?? null,
    forked_from_thread_id: opts.forkedFromThreadId ?? null,
    forked_from_title: opts.forkedFromTitle ?? null,
    forked_at: opts.forkedAt ?? null,
    ...(opts.forkedFromThreadId ? { forked_from_message_count: userMessageCount, forked_from_turn_count: sourceTurns.length } : {}),
    todos: todosJson,
  });
  for (const turn of sourceTurns) {
    const newTurnId = `turn_${randomUUID()}`;
    const inFlight = turn.status === 'queued' || turn.status === 'running';
    const turnStatus = opts.relation === 'side' && inFlight ? 'aborted' : inFlight ? 'completed' : turn.status;
    let items = store.listItemsOfTurn(turn.id);
    if (opts.relation === 'side' && inFlight) items = items.filter((i) => i.kind === 'user_message');
    const clonedItems = items.map((item) => finalizeClonedItem({ ...item, id: `item_${randomUUID()}`, threadId: forkId, turnId: newTurnId }, now));
    store.createTurn({ id: newTurnId, thread_id: forkId, status: turnStatus, error: turn.error });
    for (const item of clonedItems) store.createItem(item);
  }
  return rec;
}

function finalizeClonedItem(item: TurnItem, now: string): TurnItem {
  if (item.status !== 'pending' && item.status !== 'running') return item;
  if (item.kind === 'approval') return { ...item, status: 'expired', finishedAt: item.finishedAt ?? now };
  if (item.kind === 'user_input') return { ...item, status: 'cancelled', finishedAt: item.finishedAt ?? now };
  return { ...item, status: 'completed', finishedAt: item.finishedAt ?? now };
}

function rethreadTodos(todos: ThreadTodoList, threadId: string, now: string): ThreadTodoList {
  return { threadId, items: todos.items.map((item) => ({ ...item })), updatedAt: now };
}

/** GET /v1/threads/:id wire shape (turns[] hydrated + servedModel override) -
 * shared by fork/resume responses so the renderer's threadFromCore sees the
 * exact same object the detail endpoint serves. A3+K1: with the catalog the
 * override is the SAME face function as the list/detail endpoints
 * (catalog-member row reports its member; legacy/auto rows report the
 * primary) - BH-15/FIX-15 两面一致 invariant. */
function threadDetail(store: Store, threadId: string, servedModel?: string, modelCatalog?: ModelCatalog): ContractThread & { turns: unknown[]; latestSeq: number } {
  const thread = store.getThread(threadId)!;
  const turns = store.listTurnsOfThread(threadId).map((t) => toContractTurn(t, store.listItemsOfTurn(t.id)));
  return {
    ...toContractThread(thread),
    ...(servedModel
      ? { model: modelCatalog ? threadModelFace(thread.model, modelCatalog) : servedModel }
      : {}),
    turns,
    latestSeq: store.maxSeqOf(threadId),
  };
}

async function kernelFork(kernel: KernelSessionOps | undefined, sessionId: string): Promise<string | undefined> {
  if (!kernel) return undefined;
  try {
    return await kernel.forkSession(sessionId);
  } catch (err) {
    process.stderr.write(`[juscite] thread-ops: kernel session fork failed (continuing API-only): ${String((err as Error)?.message ?? err)}\n`);
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// goal (GET/POST/DELETE /v1/threads/{id}/goal)
// ---------------------------------------------------------------------------

const GOAL_STATUSES: ThreadGoalStatus[] = ['active', 'paused', 'blocked', 'usageLimited', 'budgetLimited', 'complete'];
export const MAX_THREAD_GOAL_OBJECTIVE_CHARS = 4_000;

export function getGoal(store: Store, threadId: string): ThreadGoal | null {
  const thread = store.getThread(threadId);
  if (!thread) throw notFound(`thread ${threadId}`);
  return parseColumn<ThreadGoal>(thread.goal);
}

export function setGoal(
  store: Store,
  bus: EventBus,
  threadId: string,
  request: { objective?: unknown; status?: unknown; tokenBudget?: unknown },
): ThreadGoal {
  const thread = store.getThread(threadId);
  if (!thread) throw notFound(`thread ${threadId}`);
  const existing = parseColumn<ThreadGoal>(thread.goal);
  if (!existing && request.objective === undefined) {
    // original guard: updating a nonexistent goal without creating one
    throw bad(`cannot update goal for thread ${threadId}: no goal exists`);
  }
  let objective: string | undefined;
  if (request.objective !== undefined) {
    if (typeof request.objective !== 'string') throw bad('goal objective must be a string');
    objective = request.objective.trim();
    if (!objective || objective.length > MAX_THREAD_GOAL_OBJECTIVE_CHARS) {
      throw bad(`goal objective must be 1..${MAX_THREAD_GOAL_OBJECTIVE_CHARS} chars`);
    }
  }
  let status: ThreadGoalStatus | undefined;
  if (request.status !== undefined) {
    if (!GOAL_STATUSES.includes(request.status as ThreadGoalStatus)) {
      throw bad(`unsupported goal status: ${String(request.status)}`);
    }
    status = request.status as ThreadGoalStatus;
  }
  let tokenBudget: number | null | undefined;
  if (request.tokenBudget !== undefined) {
    if (request.tokenBudget === null) tokenBudget = null;
    else if (typeof request.tokenBudget !== 'number' || !Number.isInteger(request.tokenBudget) || request.tokenBudget <= 0) {
      throw bad('goal tokenBudget must be a positive integer or null');
    } else tokenBudget = request.tokenBudget;
  }
  if (objective === undefined && status === undefined && tokenBudget === undefined) {
    throw bad('goal request must change at least one field');
  }
  const now = nowIso();
  const goal: ThreadGoal = {
    threadId,
    objective: objective ?? existing?.objective ?? '',
    status: status ?? (objective !== undefined ? 'active' : existing?.status ?? 'active'),
    ...(tokenBudget === null
      ? {}
      : tokenBudget !== undefined
        ? { tokenBudget }
        : existing?.tokenBudget !== undefined && existing?.tokenBudget !== null
          ? { tokenBudget: existing.tokenBudget }
          : {}),
    tokensUsed: existing?.tokensUsed ?? 0,
    timeUsedSeconds: existing?.timeUsedSeconds ?? 0,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  store.updateThreadGoal(threadId, JSON.stringify(goal));
  bus.emit(threadId, 'goal_updated', { goal });
  return goal;
}

export function clearGoal(store: Store, bus: EventBus, threadId: string): boolean {
  const thread = store.getThread(threadId);
  if (!thread) throw notFound(`thread ${threadId}`);
  const existing = parseColumn<ThreadGoal>(thread.goal);
  if (!existing) return false;
  store.updateThreadGoal(threadId, null);
  bus.emit(threadId, 'goal_cleared', { cleared: true });
  return true;
}

// ---------------------------------------------------------------------------
// todos (GET/POST/DELETE /v1/threads/{id}/todos)
// ---------------------------------------------------------------------------

export const MAX_THREAD_TODO_CONTENT_CHARS = 1_000;
export const MAX_THREAD_TODOS = 200;

export function getTodos(store: Store, threadId: string): ThreadTodoList | null {
  const thread = store.getThread(threadId);
  if (!thread) throw notFound(`thread ${threadId}`);
  return parseColumn<ThreadTodoList>(thread.todos);
}

export function setTodos(
  store: Store,
  bus: EventBus,
  threadId: string,
  request: { todos?: unknown },
): ThreadTodoList {
  const thread = store.getThread(threadId);
  if (!thread) throw notFound(`thread ${threadId}`);
  if (!Array.isArray(request.todos)) throw bad('todos must be an array');
  if (request.todos.length > MAX_THREAD_TODOS) throw bad(`at most ${MAX_THREAD_TODOS} todos per thread`);
  const existingItems = parseColumn<ThreadTodoList>(thread.todos)?.items ?? [];
  const items = normalizeTodoItems(request.todos as Record<string, unknown>[], existingItems);
  const now = nowIso();
  const todos: ThreadTodoList = { threadId, items, updatedAt: now };
  store.updateThreadTodos(threadId, JSON.stringify(todos));
  bus.emit(threadId, 'todos_updated', { todos });
  return todos;
}

export function clearTodos(store: Store, bus: EventBus, threadId: string): boolean {
  const thread = store.getThread(threadId);
  if (!thread) throw notFound(`thread ${threadId}`);
  const existing = parseColumn<ThreadTodoList>(thread.todos);
  if (!existing) return false;
  store.updateThreadTodos(threadId, null);
  bus.emit(threadId, 'todos_cleared', { cleared: true });
  return true;
}

function normalizeTodoItems(rawItems: Record<string, unknown>[], existingItems: ThreadTodoItem[]): ThreadTodoItem[] {
  const existingById = new Map(existingItems.map((item) => [item.id, item]));
  const usedIds = new Set<string>();
  let inProgressSeen = false;
  const now = nowIso();
  return rawItems.map((raw) => {
    const content = typeof raw.content === 'string' ? raw.content.replace(/\s+/g, ' ').trim() : '';
    if (!content) throw bad('todo content is required');
    if (content.length > MAX_THREAD_TODO_CONTENT_CHARS) {
      throw bad(`todo content must be at most ${MAX_THREAD_TODO_CONTENT_CHARS} chars`);
    }
    const status = raw.status;
    if (status !== 'pending' && status !== 'in_progress' && status !== 'completed') {
      throw bad(`unsupported todo status: ${String(status)}`);
    }
    if (status === 'in_progress') {
      if (inProgressSeen) throw bad('at most one todo can be in_progress');
      inProgressSeen = true;
    }
    const source = raw.source !== undefined ? normalizeTodoSource(raw.source as Record<string, unknown>) : undefined;
    const requestedId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : undefined;
    const existing =
      (requestedId ? existingById.get(requestedId) : undefined) ??
      (source
        ? existingItems.find((item) => item.source && sameTodoSource(item.source, source))
        : existingItems.find((item) => !item.source && !usedIds.has(item.id) && todoContentHash(item.content) === todoContentHash(content)));
    let id = requestedId ?? existing?.id ?? `todo_${randomUUID()}`;
    while (!id || usedIds.has(id)) id = `todo_${randomUUID()}`;
    const changed = !existing || existing.content !== content || existing.status !== status || !sameTodoSource(existing.source, source);
    usedIds.add(id);
    return {
      id,
      content,
      status,
      ...(source ? { source } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: changed ? now : existing!.updatedAt,
    };
  });
}

/** Plan-sourced todos must point at a direct .md under .juscitesdd/plan
 * (original normalizeTodoSource; GUI plan contract shared/gui-plan.js). */
function normalizeTodoSource(source: Record<string, unknown>): ThreadTodoSource {
  if (source?.kind !== 'plan') throw bad(`unsupported todo source kind: ${String(source?.kind)}`);
  const planId = typeof source.planId === 'string' && source.planId ? source.planId : undefined;
  const relativePath = typeof source.relativePath === 'string' ? source.relativePath.replaceAll('\\', '/').replace(/\/+$/, '') : '';
  const ordinal = source.ordinal;
  const contentHash = typeof source.contentHash === 'string' && source.contentHash ? source.contentHash : undefined;
  if (!planId || !Number.isInteger(ordinal) || Number(ordinal) < 0 || !contentHash) {
    throw bad('todo plan source requires planId, non-negative integer ordinal and contentHash');
  }
  const normalized = relativePath.toLowerCase().replace(/^\.\//, '');
  if (!normalized.endsWith('.md') || !normalized.startsWith('.juscitesdd/plan/') || normalized.slice('.juscitesdd/plan/'.length).includes('/')) {
    throw bad(`invalid GUI plan relative path: ${String(source.relativePath)}`);
  }
  return { kind: 'plan', planId, relativePath, ordinal: Number(ordinal), contentHash };
}

function sameTodoSource(a: ThreadTodoSource | undefined, b: ThreadTodoSource | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.kind === b.kind && a.planId === b.planId && a.relativePath === b.relativePath && a.ordinal === b.ordinal && a.contentHash === b.contentHash;
}

function todoContentHash(value: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function parseColumn<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// compact (POST /v1/threads/{id}/compact)
// ---------------------------------------------------------------------------

const COMPACT_KEEP_RECENT = 4;
const PINNED_CONSTRAINTS = ['user: preserve recent turns'];

export async function compactThread(
  store: Store,
  bus: EventBus,
  kernel: KernelSessionOps | undefined,
  threadId: string,
  request: { reason?: unknown; budgetTokens?: unknown; keepRecent?: unknown },
): Promise<CompactResponse> {
  const thread = store.getThread(threadId);
  if (!thread) throw notFound(`thread ${threadId}`);
  let reason: string | undefined;
  if (request.reason !== undefined) {
    if (typeof request.reason !== 'string') throw bad('compact reason must be a string');
    reason = request.reason.trim() || undefined;
  }
  let budgetTokens: number | undefined;
  if (request.budgetTokens !== undefined) {
    if (typeof request.budgetTokens !== 'number' || !Number.isInteger(request.budgetTokens) || request.budgetTokens <= 0) {
      throw bad('compact budgetTokens must be a positive integer');
    }
    budgetTokens = request.budgetTokens;
  }
  let explicitKeepRecent: number | undefined;
  if (request.keepRecent !== undefined) {
    if (typeof request.keepRecent !== 'number' || !Number.isInteger(request.keepRecent) || request.keepRecent < 1 || request.keepRecent > 20) {
      throw bad('compact keepRecent must be an integer between 1 and 20');
    }
    explicitKeepRecent = request.keepRecent;
  }

  const turns = store.listTurnsOfThread(threadId);
  const turnId = turns.at(-1)?.id ?? `turn_${randomUUID()}`;
  // original isSystemOnly: compaction/error items are not conversation content
  const history = store.listItemsOfThread(threadId).filter((item) => item.kind !== 'compaction' && item.kind !== 'error');
  // B3-4: an explicit keep_recent keeps exactly that many recent items (a
  // short history is a real no-op, never a forced fold). The A4 default keeps
  // its historical cap-at-(length-1) behavior.
  const keepRecent =
    explicitKeepRecent !== undefined
      ? Math.min(explicitKeepRecent, history.length)
      : history.length <= 1
        ? history.length
        : Math.min(COMPACT_KEEP_RECENT, history.length - 1);
  bus.emit(threadId, 'compaction_started', {});

  // kernel-side: fold the kernel session's own context (session.summarize is a
  // real model summarization; best-effort - the API-surface compaction below
  // stands on its own)
  let kernelCompacted = false;
  if (kernel && thread.opencode_session) {
    try {
      kernelCompacted = (await kernel.summarizeSession(threadId)) === true;
    } catch (err) {
      process.stderr.write(`[juscite] thread-ops: kernel summarize failed (API compaction stands): ${String((err as Error)?.message ?? err)}\n`);
    }
  }

  if (history.length === 0 || history.length - keepRecent <= 0) {
    // original noop tier: nothing foldable - honest zero, no item appended
    const response: CompactResponse = {
      threadId,
      replacedTokens: 0,
      summary: 'no compaction needed',
      pinnedConstraints: PINNED_CONSTRAINTS,
      kernelFolded: kernelCompacted,
    };
    bus.emit(threadId, 'compaction_completed', { ...response });
    return response;
  }

  const head = keepRecent === 0 ? history : history.slice(0, history.length - keepRecent);
  const tail = keepRecent === 0 ? [] : history.slice(-keepRecent);
  const replacedTokens = estimateItems(head);
  const sourceDigest = computeShortHash(stableStringify(head.map(compactionDigestShape)));
  const digestMarker = `<juscite:tool_digest sha256="${sourceDigest.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
  const summaryBase = buildCompactionSummary({ history, head, tail, reason, budgetTokens });
  const summary = `${summaryBase.trim()}\n\nCompaction digest marker: ${digestMarker}`;
  const item: TurnItem & Record<string, unknown> = {
    id: `compaction_${turnId}_${Date.now()}`,
    turnId,
    threadId,
    role: 'system',
    status: 'completed',
    createdAt: nowIso(),
    finishedAt: nowIso(),
    kind: 'compaction',
    summary,
    replacedTokens,
    pinnedConstraints: PINNED_CONSTRAINTS,
    sourceDigest,
    digestMarker,
    sourceItemIds: head.map((i) => i.id),
  };
  if (turns.length > 0) {
    store.createItem(item as TurnItem);
    bus.emit(threadId, 'item_created', { item }, { itemId: item.id });
  }
  const response: CompactResponse = {
    threadId,
    replacedTokens,
    summary,
    pinnedConstraints: PINNED_CONSTRAINTS,
    sourceDigest,
    digestMarker,
    sourceItemIds: item.sourceItemIds as string[],
    kernelFolded: kernelCompacted,
  };
  if (kernelCompacted) process.stderr.write('[juscite] thread-ops: kernel session context summarized\n');
  bus.emit(threadId, 'compaction_completed', { ...response });
  return response;
}

// --- compaction helpers (ported from the original loop/context-compactor.js +
// context-estimator.js + compaction-marker.js, reduced to what this runtime
// stores) ---

/** CJK-aware estimate: every CJK code point = 1 token, amortized Latin = /4
 * (original estimateTextTokens - deliberately pessimistic so compaction fires
 * before the provider rejects an oversized request). */
function estimateTextTokens(text: string, charsPerToken = 4): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const cp of text) {
    if (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(cp)) cjk += 1;
    else other += cp.length;
  }
  return cjk + Math.ceil(other / charsPerToken);
}

function itemText(item: TurnItem): string {
  switch (item.kind) {
    case 'user_message':
    case 'assistant_text':
    case 'assistant_reasoning':
      return item.text ?? '';
    case 'tool_call':
      return `${item.toolName ?? ''} ${JSON.stringify(item.arguments ?? {})}`;
    case 'tool_result':
      return typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '');
    case 'compaction':
      return item.summary ?? '';
    default:
      return item.message ?? item.summary ?? '';
  }
}

function estimateItems(items: TurnItem[]): number {
  return items.reduce((sum, item) => sum + Math.max(1, estimateTextTokens(itemText(item))), 0);
}

function computeShortHash(content: string, length = 16): string {
  return createHash('sha256').update(content).digest('hex').slice(0, Math.max(1, length));
}

function compactionDigestShape(item: TurnItem): Record<string, unknown> {
  switch (item.kind) {
    case 'user_message':
    case 'assistant_text':
    case 'assistant_reasoning':
      return { kind: item.kind, text: item.text };
    case 'tool_call':
      return { kind: item.kind, callId: item.callId, toolName: item.toolName, arguments: stableShape(item.arguments), summary: item.summary };
    case 'tool_result':
      return { kind: item.kind, callId: item.callId, toolName: item.toolName, output: stableShape(item.output), isError: item.isError };
    default:
      return { kind: item.kind, id: item.id, status: item.status };
  }
}

function stableShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableShape);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    out[key] = stableShape((value as Record<string, unknown>)[key]);
  }
  return out;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(stableShape(value));
}

function clipText(text: string, max = 360): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, Math.max(0, max - 3)).trim()}...`;
}

function summarizeLine(item: TurnItem): string {
  switch (item.kind) {
    case 'user_message':
      return `- User: ${clipText(item.text ?? '')}`;
    case 'assistant_text':
      return `- Assistant: ${clipText(item.text ?? '')}`;
    case 'assistant_reasoning':
      return '';
    case 'tool_call':
      return `- Tool call ${item.toolName ?? ''}: ${clipText(item.summary || JSON.stringify(item.arguments ?? {}))}`;
    case 'tool_result':
      return `- Tool result ${item.toolName ?? ''}${item.isError ? ' error' : ''}: ${clipText(typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? ''))}`;
    default:
      return '';
  }
}

function buildCompactionSummary(input: {
  history: TurnItem[];
  head: TurnItem[];
  tail: TurnItem[];
  reason?: string;
  budgetTokens?: number;
}): string {
  const lines: string[] = [];
  if (input.reason) lines.push(`Reason: ${input.reason}`);
  if (input.budgetTokens !== undefined) lines.push(`Budget: ${input.budgetTokens} tokens`);
  lines.push('Pinned constraints (preserved across compaction):');
  for (const pinned of PINNED_CONSTRAINTS) lines.push(`- ${pinned}`);
  const durableUserRequests = input.head.filter((item) => item.kind === 'user_message' && (item.text ?? '').trim());
  if (durableUserRequests.length > 0) {
    lines.push('Durable user requests (newest first; preserve as authoritative):');
    for (const item of [...durableUserRequests].reverse()) lines.push(`- ${clipText(item.text ?? '', 6_000)}`);
    lines.push('');
  }
  lines.push('');
  lines.push(`Summarized ${input.history.length} item(s); ${input.tail.length} recent item(s) are also kept verbatim for the current request.`);
  lines.push('Conversation and work summary:');
  const summaryLines = input.history.map(summarizeLine).filter((line) => line.length > 0);
  if (summaryLines.length === 0) lines.push('- No user-visible content before compaction.');
  else lines.push(...summaryLines);
  return lines.join('\n');
}
