import type { ThreadGoal, ThreadGoalStatus, ThreadTodoList, ThreadTodoStatus } from '../agent/types'
import { getProvider } from '../agent/registry'
import i18n from '../i18n'
import { forgetThreadFork, markThreadFork, readThreadForkRegistry, saveThreadForkRegistry } from '../lib/thread-fork-registry'
import { extractPlanTodos, mergePlanTodosForRenderer, sameTodoWriteItems, threadTodoWriteItems } from '../plan/plan-todo-sync'
import type { ChatState, ChatStoreSet } from './chat-store-types'
import { clearedThreadSelection } from './chat-store-runtime-helpers'
import { clearBusyWatchdog } from './chat-store-schedulers'
import { clearWatchedCompletionNotification, forkedMessageCount, forkedTurnCount } from './chat-store-runtime'
import {
  runInterrupt, runResolveApproval, runResolveUserInput, runRewindAndResend,
  setMaintenanceError, type MaintenanceCtx
} from './chat-store-turn-maintenance'

function applyGoalSnapshot(set: ChatStoreSet, threadId: string, goal: ThreadGoal | null, updatedAt = new Date().toISOString()): void {
  set((s) => ({
    activeThreadGoal: s.activeThreadId === threadId ? goal : s.activeThreadGoal,
    threads: s.threads.map((t) => t.id === threadId ? { ...t, goal, updatedAt: goal?.updatedAt ?? updatedAt } : t)
  }))
}

function applyTodosSnapshot(set: ChatStoreSet, threadId: string, todos: ThreadTodoList | null, updatedAt = new Date().toISOString()): void {
  set((s) => ({
    activeThreadTodos: s.activeThreadId === threadId ? todos : s.activeThreadTodos,
    threads: s.threads.map((t) => t.id === threadId ? { ...t, todos, updatedAt: todos?.updatedAt ?? updatedAt } : t)
  }))
}

function requireReady({ set, get }: MaintenanceCtx): boolean {
  if (get().runtimeConnection === 'ready') return true
  set({ error: i18n.t('common:runtimeActionNeedsConnection') })
  return false
}

async function runRenameThread(ctx: MaintenanceCtx, threadId: string, title: string): Promise<void> {
  const targetId = threadId.trim(), nextTitle = title.trim()
  if (!targetId || !nextTitle || !requireReady(ctx)) return
  try {
    await getProvider().renameThread(targetId, nextTitle)
    ctx.set((s) => ({ threads: s.threads.map((t) => t.id === targetId ? { ...t, title: nextTitle } : t), error: null }))
    await ctx.get().refreshThreads()
  } catch (e) { setMaintenanceError(ctx.set, e) }
}

async function runArchiveThread(ctx: MaintenanceCtx, threadId: string, archived: boolean): Promise<void> {
  const targetId = threadId.trim()
  if (!targetId || !requireReady(ctx)) return
  const p = getProvider(), archivingActive = archived && ctx.get().activeThreadId === targetId
  try {
    if (typeof p.archiveThread === 'function') await p.archiveThread(targetId, archived)
    else if (archived) await p.deleteThread(targetId)
    else throw new Error(i18n.t('common:runtimeFeatureUnsupported'))
    if (archivingActive) { ctx.sseAbortRef.current?.abort(); ctx.sseAbortRef.current = null; clearBusyWatchdog() }
    ctx.set((s) => {
      const w = { ...s.watchTurnCompletion }, u = { ...s.unreadThreadIds }
      if (archived) { delete w[targetId]; delete u[targetId]; clearWatchedCompletionNotification(targetId) }
      return {
        threads: s.threads.map((t) => t.id === targetId ? { ...t, archived } : t),
        watchTurnCompletion: w, unreadThreadIds: u, ...(archivingActive ? clearedThreadSelection() : {}), error: null
      }
    })
    await ctx.get().refreshThreads()
  } catch (e) { setMaintenanceError(ctx.set, e) }
}

async function runCompactActiveThread(ctx: MaintenanceCtx, reason?: string): Promise<void> {
  const { activeThreadId, busy } = ctx.get()
  if (!activeThreadId) return
  if (busy) { ctx.set({ error: i18n.t('common:threadActionBusy') }); return }
  if (!requireReady(ctx)) return
  const p = getProvider()
  if (typeof p.compactThread !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return }
  try {
    await p.compactThread(activeThreadId, reason)
    await ctx.get().refreshThreads(); await ctx.get().selectThread(activeThreadId)
  } catch (e) { setMaintenanceError(ctx.set, e) }
}

async function runForkActiveThread(ctx: MaintenanceCtx): Promise<void> {
  const { activeThreadId, busy, blocks } = ctx.get()
  if (!activeThreadId) return
  if (busy) { ctx.set({ error: i18n.t('common:threadActionBusy') }); return }
  if (!requireReady(ctx)) return
  const p = getProvider()
  if (typeof p.forkThread !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return }
  try {
    const parent = ctx.get().threads.find((t) => t.id === activeThreadId) ?? { id: activeThreadId, title: activeThreadId.slice(0, 8) }
    const forked = await p.forkThread(activeThreadId)
    saveThreadForkRegistry(markThreadFork(forked.id, parent, {
      createdAt: forked.forkedAt ?? new Date().toISOString(),
      forkedFromMessageCount: forked.forkedFromMessageCount ?? forkedMessageCount(blocks),
      forkedFromTurnCount: forked.forkedFromTurnCount ?? forkedTurnCount(blocks)
    }, readThreadForkRegistry()))
    await ctx.get().refreshThreads(); await ctx.get().selectThread(forked.id)
  } catch (e) { setMaintenanceError(ctx.set, e) }
}

async function runSetActiveThreadGoal(ctx: MaintenanceCtx, objective: string): Promise<boolean> {
  const trimmed = objective.trim()
  if (!trimmed || !requireReady(ctx)) return false
  let { activeThreadId } = ctx.get()
  if (!activeThreadId) { await ctx.get().createThread(); activeThreadId = ctx.get().activeThreadId }
  if (!activeThreadId) return false
  const p = getProvider()
  if (typeof p.setThreadGoal !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return false }
  try {
    const goal = await p.setThreadGoal(activeThreadId, { objective: trimmed, status: 'active' })
    applyGoalSnapshot(ctx.set, activeThreadId, goal)
    await ctx.get().refreshThreads()
    return ctx.get().sendMessage(goal.objective, 'agent', { displayText: i18n.t('common:goalUserMessage', { objective: goal.objective }) })
  } catch (e) { setMaintenanceError(ctx.set, e); return false }
}

async function runSetActiveThreadTodoStatus(ctx: MaintenanceCtx, todoId: string, status: ThreadTodoStatus): Promise<boolean> {
  const { activeThreadId, activeThreadTodos } = ctx.get()
  if (!activeThreadId || !activeThreadTodos || !requireReady(ctx)) return false
  const p = getProvider()
  if (typeof p.setThreadTodos !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return false }
  try {
    const items = activeThreadTodos.items.map((item) =>
      item.id === todoId ? { ...item, status } : status === 'in_progress' && item.status === 'in_progress' ? { ...item, status: 'pending' as const } : item
    )
    const todos = await p.setThreadTodos(activeThreadId, threadTodoWriteItems({ ...activeThreadTodos, items }))
    applyTodosSnapshot(ctx.set, activeThreadId, todos)
    return true
  } catch (e) { setMaintenanceError(ctx.set, e); return false }
}

async function runSyncPlanTodos(ctx: MaintenanceCtx, plan: { id: string; relativePath: string }, markdown: string): Promise<boolean> {
  const { activeThreadId, activeThreadTodos } = ctx.get()
  if (!activeThreadId || ctx.get().runtimeConnection !== 'ready') return false
  const p = getProvider()
  if (typeof p.setThreadTodos !== 'function') return false
  const now = new Date().toISOString()
  const planItems = extractPlanTodos({ markdown, threadId: activeThreadId, planId: plan.id, relativePath: plan.relativePath, now })
  const nextTodos = mergePlanTodosForRenderer({ threadId: activeThreadId, existing: activeThreadTodos, planItems, now })
  const nextWriteItems = threadTodoWriteItems(nextTodos)
  if (sameTodoWriteItems(activeThreadTodos ? threadTodoWriteItems(activeThreadTodos) : [], nextWriteItems)) return true
  try { applyTodosSnapshot(ctx.set, activeThreadId, await p.setThreadTodos(activeThreadId, nextWriteItems)); return true }
  catch (e) { setMaintenanceError(ctx.set, e); return false }
}

async function runDeleteThread(ctx: MaintenanceCtx, threadId: string): Promise<void> {
  const targetId = threadId.trim()
  if (!targetId || !requireReady(ctx)) return
  const deletingActive = ctx.get().activeThreadId === targetId
  try {
    await getProvider().deleteThread(targetId)
    saveThreadForkRegistry(forgetThreadFork(targetId))
    if (deletingActive) { ctx.sseAbortRef.current?.abort(); ctx.sseAbortRef.current = null; clearBusyWatchdog() }
    ctx.set((s) => {
      const w = { ...s.watchTurnCompletion }, u = { ...s.unreadThreadIds }
      delete w[targetId]; delete u[targetId]; clearWatchedCompletionNotification(targetId)
      return {
        threads: s.threads.filter((t) => t.id !== targetId),
        watchTurnCompletion: w, unreadThreadIds: u, ...(deletingActive ? clearedThreadSelection() : {}), error: null
      }
    })
    await ctx.get().refreshThreads()
  } catch (e) { setMaintenanceError(ctx.set, e) }
}

export function createMaintenanceActions(
  ctx: MaintenanceCtx
): Pick<ChatState, 'renameActiveThread' | 'renameThread' | 'archiveThread' | 'compactActiveThread' | 'forkActiveThread' | 'setActiveThreadGoal' | 'setActiveThreadGoalStatus' | 'clearActiveThreadGoal' | 'setActiveThreadTodoStatus' | 'clearActiveThreadTodos' | 'syncPlanTodosFromMarkdown' | 'resumeSessionIntoThread' | 'deleteThread' | 'rewindAndResend' | 'resolveApproval' | 'resolveUserInput' | 'interrupt'> {
  return {
    renameActiveThread: async (title) => { const id = ctx.get().activeThreadId; if (id) await ctx.get().renameThread(id, title) },
    renameThread: (threadId, title) => runRenameThread(ctx, threadId, title),
    archiveThread: (threadId, archived) => runArchiveThread(ctx, threadId, archived),
    compactActiveThread: (reason) => runCompactActiveThread(ctx, reason),
    forkActiveThread: () => runForkActiveThread(ctx),
    setActiveThreadGoal: (objective) => runSetActiveThreadGoal(ctx, objective),
    setActiveThreadGoalStatus: async (status: ThreadGoalStatus) => {
      const id = ctx.get().activeThreadId, p = getProvider()
      if (!id || !requireReady(ctx)) return false
      if (typeof p.setThreadGoal !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return false }
      try { applyGoalSnapshot(ctx.set, id, await p.setThreadGoal(id, { status })); await ctx.get().refreshThreads(); return true }
      catch (e) { setMaintenanceError(ctx.set, e); return false }
    },
    clearActiveThreadGoal: async () => {
      const id = ctx.get().activeThreadId, p = getProvider()
      if (!id || !requireReady(ctx)) return false
      if (typeof p.clearThreadGoal !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return false }
      try { const cleared = await p.clearThreadGoal(id); if (cleared) applyGoalSnapshot(ctx.set, id, null); await ctx.get().refreshThreads(); return cleared }
      catch (e) { setMaintenanceError(ctx.set, e); return false }
    },
    setActiveThreadTodoStatus: (todoId, status) => runSetActiveThreadTodoStatus(ctx, todoId, status),
    clearActiveThreadTodos: async () => {
      const id = ctx.get().activeThreadId, p = getProvider()
      if (!id || !requireReady(ctx)) return false
      if (typeof p.clearThreadTodos !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return false }
      try { const cleared = await p.clearThreadTodos(id); if (cleared) applyTodosSnapshot(ctx.set, id, null); return cleared }
      catch (e) { setMaintenanceError(ctx.set, e); return false }
    },
    syncPlanTodosFromMarkdown: (plan, markdown) => runSyncPlanTodos(ctx, plan, markdown),
    resumeSessionIntoThread: async (sessionId, options) => {
      const id = sessionId.trim(), p = getProvider()
      if (!id || !requireReady(ctx)) return null
      if (typeof p.resumeSession !== 'function') { ctx.set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return null }
      try { const r = await p.resumeSession(id, options); await ctx.get().refreshThreads(); await ctx.get().selectThread(r.threadId); return r.threadId }
      catch (e) { setMaintenanceError(ctx.set, e); return null }
    },
    deleteThread: (threadId) => runDeleteThread(ctx, threadId),
    rewindAndResend: (userBlockId, newText) => runRewindAndResend(ctx, userBlockId, newText),
    resolveApproval: (blockId, decision, reason) => runResolveApproval(ctx, blockId, decision, reason),
    resolveUserInput: (blockId, action) => runResolveUserInput(ctx, blockId, action),
    interrupt: (options) => runInterrupt(ctx, options)
  }
}
