import type { ChatBlock, NormalizedThread, RuntimeStatusEventPayload, UserInputQuestion } from '../agent/types'
import { getProvider } from '../agent/registry'
import i18n from '../i18n'
import { describeRuntimeError, getRuntimeErrorCode } from '../lib/format-runtime-error'
import { canonicalErrorCauseKey } from '../lib/transport-error-message'
import { isClawWorkspacePath, isInternalTemporaryWorkspace, normalizeWorkspaceRoot } from '../lib/workspace-path'
import type { ClawImChannelV1 } from '@shared/app-settings'
import type { ChatState, ChatStoreGet, ChatStoreSet } from './chat-store-types'
import { isClawThread } from './chat-store-helpers'
import { settlePendingRuntimeWorkAfterInterrupt, threadSnapshotLooksRunning } from './chat-store-runtime-helpers'
import { armBusyWatchdog as armBusyWatchdogImpl, syncTurnCompletionPoll as syncTurnCompletionPollImpl } from './chat-store-schedulers'

export { buildThreadEventSink, type ThreadEventSinkBinding } from './chat-store-runtime-sink'

const BUSY_WATCHDOG_MS = 180_000
const MAX_BUSY_RECOVERY_ATTEMPTS = 3
const MAX_RUNTIME_EVENT_TIMER_AGE_MS = 30 * 60_000
const CLOCK_SKEW_TOLERANCE_MS = 5_000
const RUNTIME_STREAM_RECOVERING_KEY = 'common:runtimeStreamRecovering'
const LEGACY_RUNTIME_STREAM_RECOVERING_VALUE = 'runtimeStreamRecovering'
const COMPLETION_NOTIFICATION_DEDUPE_LIMIT = 200
export const MAX_WATCHED_COMPLETION_NOTIFICATIONS = 200
export const MAX_PENDING_CLAW_FEISHU_MIRRORS = 50
const completionNotificationKeys: string[] = []
const completionNotificationKeySet = new Set<string>()
const watchCompletionNotificationKeys = new Map<string, string>()

export type PendingClawFeishuMirror = { threadId: string; userBlockId: string; userText: string }
const pendingClawFeishuMirrors = new Map<string, PendingClawFeishuMirror>()

export function watchTurnCompletionNotification(threadId: string, now = Date.now()): void {
  const id = threadId.trim()
  if (!id) return
  watchCompletionNotificationKeys.delete(id)
  watchCompletionNotificationKeys.set(id, `watch:${id}:${now}`)
  while (watchCompletionNotificationKeys.size > MAX_WATCHED_COMPLETION_NOTIFICATIONS) {
    const oldest = watchCompletionNotificationKeys.keys().next().value
    if (!oldest) break
    watchCompletionNotificationKeys.delete(oldest)
  }
}

export function completionNotificationDedupeKeyForWatchedThread(threadId: string | null | undefined, now = Date.now()): string {
  const id = threadId?.trim()
  return id ? (watchCompletionNotificationKeys.get(id) ?? `watch:${id}:${now}`) : `watch:unknown:${now}`
}

export function clearWatchedCompletionNotifications(): void { watchCompletionNotificationKeys.clear() }

export function rememberPendingClawFeishuMirror(turnId: string, mirror: PendingClawFeishuMirror): void {
  const id = turnId.trim()
  const norm = { threadId: mirror.threadId.trim(), userBlockId: mirror.userBlockId.trim(), userText: mirror.userText.trim() }
  if (!id || !norm.threadId || !norm.userBlockId || !norm.userText) return
  pendingClawFeishuMirrors.delete(id)
  pendingClawFeishuMirrors.set(id, norm)
  while (pendingClawFeishuMirrors.size > MAX_PENDING_CLAW_FEISHU_MIRRORS) {
    const oldest = pendingClawFeishuMirrors.keys().next().value
    if (!oldest) break
    pendingClawFeishuMirrors.delete(oldest)
  }
}

export function takePendingClawFeishuMirror(turnId: string | null | undefined): PendingClawFeishuMirror | undefined {
  const id = turnId?.trim()
  if (!id) return undefined
  const mirror = pendingClawFeishuMirrors.get(id)
  pendingClawFeishuMirrors.delete(id)
  return mirror
}

export function clearPendingClawFeishuMirrors(): void { pendingClawFeishuMirrors.clear() }

export function buildFollowupMessageFromUserInput(
  questions: UserInputQuestion[],
  answers: Array<{ id: string; label: string; value?: string }>
): string {
  const isZh = i18n.language.toLowerCase().startsWith('zh')
  const title = isZh
    ? '上一个回合请求了 request_user_input，但当前运行时无法通过 HTTP 直接提交该工具结果。请把下面的用户回答当作 request_user_input 的结果继续执行：'
    : 'The previous turn requested request_user_input, but this runtime cannot submit that tool result over HTTP. Please treat the answers below as the request_user_input result and continue:'
  const unansweredLabel = isZh ? '（未回答）' : '(not answered)'
  const answerPrefix = isZh ? '回答: ' : 'Answer: '
  if (questions.length === 0 || answers.length === 0) return isZh ? '用户未提供问题回答。' : 'User did not provide answers.'
  const answerById = new Map<string, string>(answers.map((a) => [a.id, a.value || a.label]))
  const lines = [title]
  for (const q of questions) {
    const val = answerById.get(q.id)
    lines.push(`${q.header}: ${q.question}`, val ? `${answerPrefix}${val}` : unansweredLabel)
  }
  return lines.join('\n')
}

export function isUserInputInterruptError(message: string | undefined): boolean {
  const lowered = message?.toLowerCase() ?? ''
  return lowered.includes('cancel') && lowered.includes('awaiting user input')
}

export function isInterruptSettledError(error: unknown, message: string): boolean {
  if (getRuntimeErrorCode(error) === 'aborted' || isUserInputInterruptError(message)) return true
  const lowered = message.toLowerCase()
  return lowered.includes('interrupted') || lowered.includes('aborted') || lowered.includes('cancelled') || lowered.includes('canceled')
}

export function isInsufficientBalanceError(error: unknown): boolean {
  return getRuntimeErrorCode(error) === 'insufficient_balance'
}

export function runtimeErrorDetail(error: unknown): string {
  const view = describeRuntimeError(error)
  if (view.detail) return view.detail
  const raw = error instanceof Error ? error.message : String(error ?? '')
  return raw === view.summary ? '' : raw
}

export function runtimeStreamRecoveringMessage(): string { return i18n.t(RUNTIME_STREAM_RECOVERING_KEY) }

export function clearRuntimeStreamRecoveringError(error: string | null): string | null {
  return (error === runtimeStreamRecoveringMessage() || error === LEGACY_RUNTIME_STREAM_RECOVERING_VALUE || error === RUNTIME_STREAM_RECOVERING_KEY)
    ? null : error
}

export function runtimeEventStartedAt(createdAt: string | undefined, now = Date.now()): number {
  if (!createdAt) return now
  const parsed = Date.parse(createdAt)
  if (!Number.isFinite(parsed) || parsed > now + CLOCK_SKEW_TOLERANCE_MS || now - parsed > MAX_RUNTIME_EVENT_TIMER_AGE_MS) return now
  return parsed
}

export function forkedMessageCount(blocks: ChatBlock[]): number {
  return blocks.filter((b) => b.kind === 'user' || b.kind === 'assistant').length
}
export function forkedTurnCount(blocks: ChatBlock[]): number {
  return blocks.filter((b) => b.kind === 'user').length
}

export function rememberCompletionNotificationKey(key: string): boolean {
  if (!key) return true
  if (completionNotificationKeySet.has(key)) return false
  completionNotificationKeySet.add(key)
  completionNotificationKeys.push(key)
  while (completionNotificationKeys.length > COMPLETION_NOTIFICATION_DEDUPE_LIMIT) {
    const stale = completionNotificationKeys.shift()
    if (stale) completionNotificationKeySet.delete(stale)
  }
  return true
}

export function clearWatchedCompletionNotification(threadId: string): void {
  const id = threadId.trim()
  if (id) watchCompletionNotificationKeys.delete(id)
}

export function notifyTurnComplete(threadId: string | null, state: ChatState, dedupeKey: string): void {
  if (!threadId || typeof window.dsGui?.showTurnCompleteNotification !== 'function') return
  if (!rememberCompletionNotificationKey(dedupeKey)) return
  const threadTitle = state.threads.find((t) => t.id === threadId)?.title?.trim() || i18n.t('common:untitledThread')
  void window.dsGui.showTurnCompleteNotification({
    threadId, title: i18n.t('common:turnCompleteNotificationTitle'),
    body: i18n.t('common:turnCompleteNotificationBody', { title: threadTitle })
  }).then((res) => {
    if (!res.ok && typeof window.dsGui?.logError === 'function') {
      void window.dsGui.logError('notification', 'Turn completion notification failed', { message: res.message, threadId }).catch(() => undefined)
    }
  }).catch((err: unknown) => {
    if (typeof window.dsGui?.logError === 'function') {
      void window.dsGui.logError('notification', 'Turn completion notification failed', { message: err instanceof Error ? err.message : String(err), threadId }).catch(() => undefined)
    }
  })
}

export function finalizeTurnTiming(state: ChatState): Partial<ChatState> {
  const userId = state.currentTurnUserId
  if (!userId) return {}
  const startedAt = state.turnStartedAtByUserId[userId]
  if (typeof startedAt !== 'number') return { currentTurnUserId: null }
  return {
    currentTurnUserId: null,
    turnDurationByUserId: { ...state.turnDurationByUserId, [userId]: Math.max(0, Date.now() - startedAt) }
  }
}

export function flushLiveBlocks(state: ChatState, base: Partial<ChatState> = {}): Partial<ChatState> {
  const nextBlocks = [...state.blocks]
  const now = Date.now()
  const createdAt = new Date(now).toISOString()
  if (state.liveReasoning.trim()) nextBlocks.push({ kind: 'reasoning', id: `r-${now}`, createdAt, text: state.liveReasoning })
  if (state.liveAssistant.trim()) nextBlocks.push({ kind: 'assistant', id: `a-${now}`, createdAt, text: state.liveAssistant })
  if (nextBlocks.length === state.blocks.length) return base
  return { ...base, blocks: nextBlocks, liveReasoning: '', liveAssistant: '' }
}

const GOAL_STATUS_I18N: Record<string, string> = {
  active: 'common:goalStatusActive', paused: 'common:goalStatusPaused', blocked: 'common:goalStatusBlocked',
  usageLimited: 'common:goalStatusUsageLimited', budgetLimited: 'common:goalStatusBudgetLimited', complete: 'common:goalStatusComplete'
}

export function goalTimelineText(goal: NonNullable<ChatState['activeThreadGoal']> | null, cleared?: boolean): string {
  if (!goal || cleared) return i18n.t('common:goalClearedTimeline')
  const status = GOAL_STATUS_I18N[goal.status] ? i18n.t(GOAL_STATUS_I18N[goal.status]) : goal.status
  return i18n.t('common:goalUpdatedTimeline', { status, objective: goal.objective })
}

export function shouldOpenSettingsForError(error: unknown): boolean {
  return describeRuntimeError(error).settingsAction === 'agents'
}

export function looksLikeActiveTurnError(error: unknown): boolean {
  return (error instanceof Error ? error.message : String(error ?? '')).toLowerCase().includes('active turn')
}

export function isCodeThread(thread: NormalizedThread, clawChannels: ClawImChannelV1[] = []): boolean {
  if (/^文书写作：/.test(thread.title ?? '')) return false
  return Boolean(normalizeWorkspaceRoot(thread.workspace)) && thread.archived !== true
    && !isInternalTemporaryWorkspace(thread.workspace) && !isClawWorkspacePath(thread.workspace)
    && !isClawThread(thread, clawChannels)
}

export function latestThread(threads: NormalizedThread[]): NormalizedThread | null {
  return [...threads].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ?? null
}

export function runtimeStatusText(event: RuntimeStatusEventPayload): string {
  if (event.kind === 'tool_result_upload_wait') return i18n.t('common:toolUploadWaitStatus', { count: event.toolResultCount ?? 0 })
  if (event.kind === 'tool_catalog_changed') return event.message?.trim() || i18n.t('common:toolCatalogChangedStatus')
  if (event.kind === 'tool_storm_suppressed') return event.message?.trim() || i18n.t('common:toolStormSuppressedStatus', { tool: event.toolName ?? 'tool' })
  if (event.kind === 'compaction_summary_fallback') return event.message?.trim() || i18n.t('common:compactionSummaryFallbackStatus')
  if (event.kind === 'upstream_silent_waiting') return event.message?.trim() || '上游模型服务暂未响应，仍在等待中，可随时点击停止'
  return event.message?.trim() || ''
}

export function runtimeErrorPayloadToError(event: { message: string; code?: string; details?: unknown; severity?: string }): Error {
  return new Error(JSON.stringify({
    ...(event.code ? { code: event.code } : {}), message: event.message,
    ...(event.details !== undefined ? { details: event.details } : {}),
    ...(event.severity ? { severity: event.severity } : {})
  }))
}

export function upsertRuntimeErrorBlock(blocks: ChatBlock[], block: Extract<ChatBlock, { kind: 'system' }>): ChatBlock[] {
  const index = blocks.findIndex((c) => c.kind === 'system' && c.id === block.id)
  if (index >= 0) {
    const next = [...blocks]; next[index] = block; return next
  }
  if (block.severity === 'error') {
    let lastUserIndex = -1
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i]?.kind === 'user') { lastUserIndex = i; break }
    }
    const targetKey = canonicalErrorCauseKey(block)
    for (let i = lastUserIndex + 1; i < blocks.length; i += 1) {
      const candidate = blocks[i]
      if (candidate && candidate.kind === 'system' && candidate.severity === 'error' && canonicalErrorCauseKey(candidate) === targetKey) {
        const next = [...blocks]
        next[i] = { ...candidate, ...block, id: candidate.id, code: block.code ?? candidate.code, detail: block.detail ?? candidate.detail }
        return next
      }
    }
  }
  return [...blocks, block]
}

export function isTerminalTurnFailure(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { terminalTurnFailure?: unknown }).terminalTurnFailure === true)
}

export function armBusyWatchdog(set: ChatStoreSet, get: ChatStoreGet): void {
  armBusyWatchdogImpl(set, get, {
    timeoutMs: BUSY_WATCHDOG_MS, maxAttempts: MAX_BUSY_RECOVERY_ATTEMPTS, finalizeBusyState: finalizeTurnTiming,
    flushLiveBlocks: (state, base) => {
      const flushed = flushLiveBlocks(state, base)
      return { ...flushed, blocks: settlePendingRuntimeWorkAfterInterrupt(flushed.blocks ?? state.blocks) }
    },
    busyTimeoutMessage: () => i18n.t('common:busyTimeout', { minutes: Math.round((BUSY_WATCHDOG_MS * MAX_BUSY_RECOVERY_ATTEMPTS) / 60_000) })
  })
}

export function syncTurnCompletionPoll(set: ChatStoreSet, get: ChatStoreGet): void {
  syncTurnCompletionPollImpl(set, get, {
    loadThreadState: async (_state, threadId) => getProvider().getThreadDetail(threadId),
    threadLooksRunning: threadSnapshotLooksRunning,
    onCompletedThreads: async (doneIds, state, setState, getState) => {
      for (const id of doneIds) {
        notifyTurnComplete(id, state, completionNotificationDedupeKeyForWatchedThread(id))
        clearWatchedCompletionNotification(id)
      }
      setState((snapshot) => {
        const watchTurnCompletion = { ...snapshot.watchTurnCompletion }
        const unreadThreadIds = { ...snapshot.unreadThreadIds }
        for (const id of doneIds) { delete watchTurnCompletion[id]; unreadThreadIds[id] = true }
        return { watchTurnCompletion, unreadThreadIds }
      })
      void getState().refreshThreads()
    }
  })
}
