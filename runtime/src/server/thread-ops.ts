/**
 * A4 会话管理 - the five endpoint bodies (fork / goal / todos / compact /
 * resume-thread). Semantics ported from the original runtime
 * (juscite-Kun版 dist/services/thread-service.js + routes) and adapted:
 *  - this store keys turns/items globally, so clones draw fresh ids (the
 *    original's per-thread session store kept ids verbatim);
 *  - #165 S4.2/§6.1 行3：会话连续性正本 = Juscite 持久历史（SQLite 已提交
 *    回合 + Pi 投影恢复）——fork/resume 不再 fork 旧 kernel session（旧
 *    KernelSessionOps 接口与 kernelFork/summarize 调用随旧核清退，fork/压缩
 *    /查找全部切 Juscite 已提交锚）；压缩摘要经注入的 summarizer（同一 Pi
 *    供应商流）或本地文摘回退（具名 summarySource）。
 */
import { randomUUID } from 'node:crypto';
import type { EventBus } from './events.js';
import type { ModelCatalog } from './model-face.js';
import { threadModelFace } from './model-face.js';
import type { Store } from '../store/db.js';
import { toContractThread, toContractTurn } from '../store/db.js';
import {
  RuntimeApiError,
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
import { compactThread, estimateItems, estimateTextTokens, itemText, type CompactionSummarizer } from './thread-compaction.js';

export { compactThread, estimateItems, estimateTextTokens, itemText, type CompactionSummarizer };

const nowIso = () => new Date().toISOString();
const notFound = (what: string) => new RuntimeApiError('not_found', `${what} not found`, 404);
const bad = (message: string) => new RuntimeApiError('validation_error', message, 400);

const THREAD_RELATIONS: ThreadRelation[] = ['primary', 'fork', 'side'];

export async function forkThread(
  store: Store, bus: EventBus, threadId: string,
  options: { relation?: unknown; title?: unknown; beforeTurnId?: unknown },
  servedModel?: string, modelCatalog?: ModelCatalog,
): Promise<ContractThread> {
  const parent = store.getThread(threadId);
  if (!parent) throw notFound(`thread ${threadId}`);
  if (options.title !== undefined && typeof options.title !== 'string') throw bad('fork title must be a string');
  let relation: ThreadRelation = 'fork';
  if (options.relation !== undefined) {
    if (!THREAD_RELATIONS.includes(options.relation as ThreadRelation)) throw bad(`invalid fork relation: ${String(options.relation)}`);
    relation = options.relation as ThreadRelation;
  }
  let beforeTurnId: string | undefined;
  if (options.beforeTurnId !== undefined) {
    if (typeof options.beforeTurnId !== 'string' || !options.beforeTurnId.trim()) throw bad('fork beforeTurnId must be a non-empty string');
    beforeTurnId = options.beforeTurnId.trim();
    if (!store.listTurnsOfThread(threadId).some((t) => t.id === beforeTurnId)) throw bad(`fork beforeTurnId does not reference a turn of thread ${threadId}`);
  }
  const title = (typeof options.title === 'string' && options.title.trim()) || (relation === 'side' ? `${parent.title} · side` : `${parent.title} fork`);
  const rec = cloneThread(store, parent, {
    relation, title, parentThreadId: parent.id, forkedFromThreadId: parent.id,
    forkedFromTitle: parent.title, forkedAt: nowIso(), copyTodos: true,
    ...(beforeTurnId ? { beforeTurnId } : {}),
  });
  bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });
  return threadDetail(store, rec.id, servedModel, modelCatalog);
}

export async function resumeThread(
  store: Store, bus: EventBus, sessionId: string,
  options: { workspace?: unknown; model?: unknown; mode?: unknown },
  servedModel?: string, modelCatalog?: ModelCatalog,
): Promise<ResumeThreadResponse> {
  const source = store.getThread(sessionId) ?? store.findThreadBySession(sessionId);
  if (!source) throw notFound(`session ${sessionId}`);
  if (options.model !== undefined && typeof options.model !== 'string') throw bad('resume model must be a string');
  if (options.workspace !== undefined && typeof options.workspace !== 'string') throw bad('resume workspace must be a string');
  let mode = source.mode;
  if (options.mode !== undefined) {
    if (options.mode !== 'agent' && options.mode !== 'plan') throw bad(`invalid resume mode: ${String(options.mode)}`);
    mode = options.mode;
  }
  const workspace = typeof options.workspace === 'string' && options.workspace.trim() ? options.workspace.trim() : source.workspace;
  const rec = cloneThread(store, source, {
    relation: 'primary', title: `${source.title} resumed`, forkedFromThreadId: source.id,
    forkedFromTitle: source.title, forkedAt: nowIso(), copyTodos: true, mode,
    ...(workspace !== undefined ? { workspace } : {}),
  });
  bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });
  const detail = threadDetail(store, rec.id, servedModel, modelCatalog);
  const messageCount = detail.turns.reduce<number>((sum, t) => sum + (((t as { items?: unknown[] }).items?.length) ?? 0), 0);
  return { thread_id: rec.id, session_id: sessionId, message_count: messageCount, summary: rec.title };
}

function cloneThread(
  store: Store, source: ThreadRecord,
  opts: {
    relation: ThreadRelation; title: string; parentThreadId?: string;
    forkedFromThreadId?: string; forkedFromTitle?: string; forkedAt?: string;
    copyTodos?: boolean; mode?: ThreadMode; workspace?: string; beforeTurnId?: string;
  },
) {
  const forkId = `thread_${randomUUID()}`, now = nowIso();
  const todosJson = opts.copyTodos && source.todos ? JSON.stringify(rethreadTodos(JSON.parse(source.todos) as ThreadTodoList, forkId, now)) : null;
  const allSourceTurns = store.listTurnsOfThread(source.id);
  const anchorIndex = opts.beforeTurnId ? allSourceTurns.findIndex((t) => t.id === opts.beforeTurnId) : -1;
  const sourceTurns = allSourceTurns.filter((t, index) => t.status !== 'queued' && t.status !== 'running' && (anchorIndex < 0 || index < anchorIndex));
  const userMessageCount = sourceTurns.reduce((sum, t) => sum + store.listItemsOfTurn(t.id).filter((i) => i.kind === 'user_message').length, 0);
  const rec = store.createThread({
    id: forkId, title: opts.title, status: 'idle', mode: opts.mode ?? source.mode,
    workspace: opts.workspace ?? source.workspace, case_id: source.case_id, model: source.model,
    relation: opts.relation, parent_thread_id: opts.parentThreadId ?? null,
    forked_from_thread_id: opts.forkedFromThreadId ?? null, forked_from_title: opts.forkedFromTitle ?? null,
    forked_at: opts.forkedAt ?? null,
    ...(opts.forkedFromThreadId ? { forked_from_message_count: userMessageCount, forked_from_turn_count: sourceTurns.length } : {}),
    todos: todosJson,
  });
  for (const turn of sourceTurns) {
    const newTurnId = `turn_${randomUUID()}`;
    const clonedItems = store.listItemsOfTurn(turn.id).map((item) => finalizeClonedItem({ ...item, id: `item_${randomUUID()}`, threadId: forkId, turnId: newTurnId }, now));
    store.createTurn({ id: newTurnId, thread_id: forkId, status: turn.status, error: turn.error });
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

function threadDetail(store: Store, threadId: string, servedModel?: string, modelCatalog?: ModelCatalog): ContractThread & { turns: unknown[]; latestSeq: number } {
  const thread = store.getThread(threadId)!;
  const turns = store.listTurnsOfThread(threadId).map((t) => toContractTurn(t, store.listItemsOfTurn(t.id)));
  return {
    ...toContractThread(thread),
    ...(servedModel ? { model: modelCatalog ? threadModelFace(thread.model, modelCatalog) : servedModel } : {}),
    turns,
    latestSeq: store.maxSeqOf(threadId),
  };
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
  try { return JSON.parse(raw) as T; }
  catch { return null; }
}
