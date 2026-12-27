import type { NormalizedThread, ThreadGoal, ThreadTodoList, ThreadUsageSnapshot } from './types'
import type {
  CoreThreadGoalJson, CoreThreadSummaryJson, CoreThreadTodoListJson, CoreUsageSnapshotJson
} from './juscite-contract'

export { chatBlockFromItem, errorSeverity, mergeChatBlocks, upsertApprovalBlock } from './juscite-mapper-blocks'
export { dispatchJusciteRuntimeEvent } from './juscite-mapper-events'

export function buildQuery(options: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options)) {
    if (value == null) continue
    if (typeof value === 'string' && !value.trim()) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

export function threadFromCore(thread: CoreThreadSummaryJson): NormalizedThread {
  return {
    id: thread.id,
    ...(thread.attention ? { attention: thread.attention } : {}),
    title: thread.title?.trim() || thread.id.slice(0, 8),
    updatedAt: thread.updatedAt,
    model: thread.model,
    mode: thread.mode,
    workspace: thread.workspace,
    status: thread.status,
    archived: thread.status === 'archived',
    relation: thread.relation,
    parentThreadId: thread.parentThreadId,
    forkedFromThreadId: thread.forkedFromThreadId,
    forkedFromTitle: thread.forkedFromTitle,
    forkedAt: thread.forkedAt,
    forkedFromMessageCount: thread.forkedFromMessageCount,
    forkedFromTurnCount: thread.forkedFromTurnCount,
    goal: thread.goal ? goalFromCore(thread.goal) : null,
    todos: thread.todos ? todosFromCore(thread.todos) : null
  }
}

export function goalFromCore(goal: CoreThreadGoalJson): ThreadGoal {
  return {
    threadId: goal.threadId,
    objective: goal.objective,
    status: goal.status,
    tokenBudget: goal.tokenBudget ?? null,
    tokensUsed: goal.tokensUsed ?? 0,
    timeUsedSeconds: goal.timeUsedSeconds ?? 0,
    createdAt: goal.createdAt,
    updatedAt: goal.updatedAt
  }
}

export function todosFromCore(todos: CoreThreadTodoListJson): ThreadTodoList {
  return {
    threadId: todos.threadId,
    items: (todos.items ?? []).map((item) => ({
      id: item.id,
      content: item.content,
      status: item.status,
      ...(item.source ? { source: { ...item.source } } : {}),
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    })),
    updatedAt: todos.updatedAt
  }
}

export function usageFromCore(usage: CoreUsageSnapshotJson): ThreadUsageSnapshot {
  const inputTokens = usage.promptTokens ?? 0
  const outputTokens = usage.completionTokens ?? 0
  const hasHitTokens = typeof usage.cacheHitTokens === 'number' && Number.isFinite(usage.cacheHitTokens)
  const hasMissTokens = typeof usage.cacheMissTokens === 'number' && Number.isFinite(usage.cacheMissTokens)
  const cachedTokens = hasHitTokens ? usage.cacheHitTokens ?? 0 : 0
  const cacheMissTokens = hasMissTokens ? usage.cacheMissTokens ?? 0 : 0
  const cacheTotal = cachedTokens + cacheMissTokens
  const cacheHitRate = typeof usage.cacheHitRate === 'number' && Number.isFinite(usage.cacheHitRate)
    ? usage.cacheHitRate
    : hasHitTokens && hasMissTokens && cacheTotal > 0 ? cachedTokens / cacheTotal : null
  return {
    inputTokens, outputTokens, reasoningTokens: 0, cachedTokens, cacheMissTokens, cacheHitRate,
    totalTokens: usage.totalTokens ?? inputTokens + outputTokens,
    costUsd: usage.costUsd === 0 && usage.usageKnown !== true ? null : usage.costUsd ?? null,
    usageKnown: usage.usageKnown, usagePartial: usage.usagePartial,
    priceSource: usage.priceSource, estimatedCost: usage.estimatedCost,
    costCny: usage.costCny ?? null,
    cacheSavingsUsd: usage.cacheSavingsUsd ?? 0, cacheSavingsCny: usage.cacheSavingsCny ?? null,
    tokenEconomySavingsTokens: usage.tokenEconomySavingsTokens ?? 0,
    tokenEconomySavingsUsd: usage.tokenEconomySavingsUsd ?? 0,
    tokenEconomySavingsCny: usage.tokenEconomySavingsCny ?? null,
    turns: usage.turns ?? 0
  }
}
