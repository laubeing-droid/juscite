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

/** #165 S4.2 ⑪：压缩摘要来源注入缝——生产=同一 Pi 供应商流的真实摘要请求
 *（piDelegate.summarizeItems，出站策略/飞行模式闸同流；独立预算+取消信号由
 * 调用方沿用）；stub/探针/未配置 = 不注入 → 本地文摘回退（summarySource
 * 'local-digest' 具名）。摘要只用于上下文，事实按原始证据判断。 */
export type CompactionSummarizer = (
  head: TurnItem[],
  signal?: AbortSignal,
) => Promise<{ summary: string; usage?: { input: number; output: number } }>;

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
  threadId: string,
  options: { relation?: unknown; title?: unknown; beforeTurnId?: unknown },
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
  // #165 S4.2 ⑩（编辑后重发分支锚）：可选 beforeTurnId——只克隆该回合之前的
  // 已提交历史（源回合及其后留在原账可查询）。回合不存在 = 具名 400。
  let beforeTurnId: string | undefined;
  if (options.beforeTurnId !== undefined) {
    if (typeof options.beforeTurnId !== 'string' || !options.beforeTurnId.trim()) throw bad('fork beforeTurnId must be a non-empty string');
    beforeTurnId = options.beforeTurnId.trim();
    const anchor = store.listTurnsOfThread(threadId).find((t) => t.id === beforeTurnId);
    if (!anchor) throw bad(`fork beforeTurnId does not reference a turn of thread ${threadId}`);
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
    ...(beforeTurnId ? { beforeTurnId } : {}),
  });
  bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });
  return threadDetail(store, rec.id, servedModel, modelCatalog);
}

// ---------------------------------------------------------------------------
// resume-thread (POST /v1/sessions/{id}/resume-thread)
// ---------------------------------------------------------------------------

export async function resumeThread(
  store: Store,
  bus: EventBus,
  sessionId: string,
  options: { workspace?: unknown; model?: unknown; mode?: unknown },
  servedModel?: string,
  modelCatalog?: ModelCatalog,
): Promise<ResumeThreadResponse> {
  // #165 S4.2/§6.1 行3：查找切 Juscite 持久历史——线程 id 直查；旧 session id
  // 经 threads.opencode_session 的具名只读映射回查（导入/旧客户端兼容；只读，
  // 新线程零写入）。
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
  bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });

  const detail = threadDetail(store, rec.id, servedModel, modelCatalog);
  const messageCount = detail.turns.reduce<number>(
    (sum, t) => sum + (((t as { items?: unknown[] }).items?.length) ?? 0),
    0,
  );
  return { thread_id: rec.id, session_id: sessionId, message_count: messageCount, summary: rec.title };
}

/** Clone a thread with fresh turn/item ids (snapshot semantics: copy, never
 * borrow - the parent keeps mutating its own rows). #165 S4.2 ⑩（恢复、分叉）：
 *  - 正在运行或排队的输入不入分支已执行历史（queued/running 回合一律跳过——
 *    旧「克隆进行中记录为 completed/aborted」随本口径退役）；
 *  - beforeTurnId 锚：只克隆该回合之前的已提交历史（编辑后重发分支）；
 *  - 分支保持经验证的 case/workspace 归属（parent 行原样带过）；interrupted
 *    工具与审计保留真实状态（failed/aborted 项按原状态克隆，open approval
 *    过期、open user_input 取消同原语义）。 */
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
    beforeTurnId?: string;
  },
) {
  const forkId = `thread_${randomUUID()}`;
  const now = nowIso();
  const todosJson = opts.copyTodos && source.todos ? JSON.stringify(rethreadTodos(JSON.parse(source.todos) as ThreadTodoList, forkId, now)) : null;
  const allSourceTurns = store.listTurnsOfThread(source.id);
  const anchorIndex = opts.beforeTurnId ? allSourceTurns.findIndex((t) => t.id === opts.beforeTurnId) : -1;
  const sourceTurns = allSourceTurns.filter((t, index) => {
    // 在途（queued/running）不入分支已执行历史
    if (t.status === 'queued' || t.status === 'running') return false;
    // beforeTurnId 锚：源回合及其后不入克隆（按 listTurnsOfThread 的 created_at
    // 升序位次精确切，避免同毫秒误切）
    if (anchorIndex >= 0 && index >= anchorIndex) return false;
    return true;
  });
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
    case_id: source.case_id,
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
    const items = store.listItemsOfTurn(turn.id);
    const clonedItems = items.map((item) => finalizeClonedItem({ ...item, id: `item_${randomUUID()}`, threadId: forkId, turnId: newTurnId }, now));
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

/**
 * #165 S4.2 ⑪（真实压缩，方案 §3.4 4.2 第四条）：手动 /compact、自动空间检查、
 * 模型 compress_context 共用的同一应用压缩原语。
 *
 *  - 边界 = 完整已提交回合（queued/running 不折叠；keep_recent 兼容面按 item
 *    数取尾，再外扩到回合边界——工具请求与结果不拆开）。
 *  - 摘要经注入 summarizer（同一 Pi 供应商流，独立请求；在对话请求取得模型流
 *    名额前独立取得并释放额度——调用方时序保证）；不注入或失败回退本地文摘
 *    （具名 summarySource='local-digest'，绝不冒充真实摘要）。
 *  - compaction item 沿既有形状存摘要/覆盖 source IDs/边界，另带 coveredTurnIds
 *    （回合级边界）——多次压缩从上次有效边界推进（投影取最新一条 compaction
 *    item 生效，旧摘要合并进新摘要）。
 *  - 忙线程不在本原语内排队：调用方（HTTP 路由/压缩意图调度）先判 strict
 *    running 并自行接纳待处理（scheduled 回执，零已实现节省）。
 */
export async function compactThread(
  store: Store,
  bus: EventBus,
  threadId: string,
  request: { reason?: unknown; budgetTokens?: unknown; keepRecent?: unknown; summarizer?: CompactionSummarizer; signal?: AbortSignal },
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

  // #165 S4.2 ⑪：以完整已提交回合切旧前缀——在途（queued/running）回合不在
  // 折叠范围；折叠锚点 = 最后一条已提交回合。
  const committedTurns = store.listTurnsOfThread(threadId).filter((t) => t.status !== 'queued' && t.status !== 'running');
  const turnId = committedTurns.at(-1)?.id ?? `turn_${randomUUID()}`;
  // original isSystemOnly: compaction/error items are not conversation content
  // #165 S4.2 ⑪：多次压缩从上次有效边界推进——最新既有 compaction item 的
  // 覆盖面（sourceItemIds）不再重复装入（旧摘要已并档，重复折叠=虚报节省）
  const committedItemsAll: TurnItem[] = [];
  for (const t of committedTurns) committedItemsAll.push(...store.listItemsOfTurn(t.id));
  let lastCompaction: TurnItem | undefined;
  for (let i = committedItemsAll.length - 1; i >= 0; i -= 1) {
    if (committedItemsAll[i]!.kind === 'compaction') {
      lastCompaction = committedItemsAll[i]!;
      break;
    }
  }
  const alreadyCovered = new Set<string>(
    lastCompaction ? (((lastCompaction as unknown as Record<string, unknown>).sourceItemIds as string[] | undefined) ?? []) : [],
  );
  const history = store
    .listItemsOfThread(threadId)
    .filter((item) => item.kind !== 'compaction' && item.kind !== 'error')
    // 在途回合的 items 不入折叠范围（本原语只动已提交前缀）
    .filter((item) => committedTurns.some((t) => t.id === item.turnId))
    // 上次压缩已覆盖的 items 不重复装入
    .filter((item) => !alreadyCovered.has(item.id));
  // B3-4: an explicit keep_recent keeps exactly that many recent items (a
  // short history is a real no-op, never a forced fold). The A4 default keeps
  // its historical cap-at-(length-1) behavior.
  const keepRecent =
    explicitKeepRecent !== undefined
      ? Math.min(explicitKeepRecent, history.length)
      : history.length <= 1
        ? history.length
        : Math.min(COMPACT_KEEP_RECENT, history.length - 1);

  if (history.length === 0 || history.length - keepRecent <= 0) {
    // original noop tier: nothing foldable - honest zero, no item appended
    const response: CompactResponse = {
      threadId,
      replacedTokens: 0,
      summary: 'no compaction needed',
      pinnedConstraints: PINNED_CONSTRAINTS,
      summarySource: 'local-digest',
    };
    bus.emit(threadId, 'compaction_completed', { ...response });
    return response;
  }
  bus.emit(threadId, 'compaction_started', {});

  // item 数切尾 → 外扩到完整回合边界（工具请求与结果不拆开；queued/running
  // 的 items 已被 history 过滤排除）
  const headByItems = keepRecent === 0 ? history : history.slice(0, history.length - keepRecent);
  const boundaryTurnIds = new Set<string>();
  for (const item of keepRecent === 0 ? history : history.slice(history.length - keepRecent)) boundaryTurnIds.add(item.turnId);
  const head = headByItems.filter((item) => !boundaryTurnIds.has(item.turnId));
  const tail = history.filter((item) => boundaryTurnIds.has(item.turnId));
  if (head.length === 0) {
    // 外扩后无可折叠（keep_recent 吃掉了最早的整回合）——诚实零
    const response: CompactResponse = {
      threadId,
      replacedTokens: 0,
      summary: 'no compaction needed',
      pinnedConstraints: PINNED_CONSTRAINTS,
      summarySource: 'local-digest',
    };
    bus.emit(threadId, 'compaction_completed', { ...response });
    return response;
  }

  const replacedTokens = estimateItems(head);
  const sourceDigest = computeShortHash(stableStringify(head.map(compactionDigestShape)));
  const digestMarker = `<juscite:tool_digest sha256="${sourceDigest.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
  // 摘要：summarizer 在场 = 真实供应商流摘要请求（独立预算+信号）；缺席/失败
  // = 本地文摘回退（具名，绝不冒充真实摘要）
  let summarySource: CompactResponse['summarySource'] = 'local-digest';
  let summaryBase: string;
  if (request.summarizer) {
    try {
      const summarized = await request.summarizer(head, request.signal);
      if (summarized?.summary?.trim()) {
        summaryBase = summarized.summary.trim();
        summarySource = 'pi-stream';
      } else {
        process.stderr.write('[juscite] thread-ops: compaction summarizer returned empty summary (local digest fallback)\n');
        summaryBase = buildCompactionSummary({ history, head, tail, reason, budgetTokens });
      }
    } catch (err) {
      process.stderr.write(`[juscite] thread-ops: compaction summarizer failed (local digest fallback; last valid view kept): ${String((err as Error)?.message ?? err)}\n`);
      summaryBase = buildCompactionSummary({ history, head, tail, reason, budgetTokens });
    }
  } else {
    summaryBase = buildCompactionSummary({ history, head, tail, reason, budgetTokens });
  }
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
    // #165 S4.2 ⑪：回合级边界 + 摘要来源（多次压缩从上次有效边界推进的依据）
    coveredTurnIds: [...new Set(head.map((i) => i.turnId))],
    summarySource,
  };
  if (committedTurns.length > 0) {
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
    summarySource,
  };
  bus.emit(threadId, 'compaction_completed', { ...response });
  return response;
}

// --- compaction helpers (ported from the original loop/context-compactor.js +
// context-estimator.js + compaction-marker.js, reduced to what this runtime
// stores) ---

/** CJK-aware estimate: every CJK code point = 1 token, amortized Latin = /4
 * (original estimateTextTokens - deliberately pessimistic so compaction fires
 * before the provider rejects an oversized request). #165 S4.2 ⑪：导出共享——
 * 自动空间检查（execute 前预算）与压缩原语同一量纲。 */
export function estimateTextTokens(text: string, charsPerToken = 4): number {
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

export function estimateItems(items: TurnItem[]): number {
  return items.reduce((sum, item) => sum + Math.max(1, estimateTextTokens(itemText(item))), 0);
}

export { itemText };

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
