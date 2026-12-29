import type {
  AgentProvider, BackgroundTurn, ChatBlock, InterruptReason, InterruptTurnOptions, NormalizedThread,
  QuotedRef, ThreadEventSink, ThreadListOptions, ThreadUsageSnapshot, UserInputAnswer
} from './types'
import { getJusciteRuntimeSettings } from '@shared/app-settings'
import {
  JUSCITE_ATTACHMENT_DIAGNOSTICS_PATH, JUSCITE_ATTACHMENTS_PATH, JUSCITE_MEMORY_DIAGNOSTICS_PATH,
  JUSCITE_MEMORY_PATH, JUSCITE_RUNTIME_INFO_PATH, JUSCITE_RUNTIME_TOOLS_PATH, JUSCITE_SKILLS_PATH,
  jusciteApprovalPath, jusciteAttachmentContentPath, jusciteAttachmentPath, jusciteMemoryRecordPath,
  jusciteSessionResumePath, jusciteThreadCompactPath, jusciteThreadEventsPath, jusciteThreadForkPath,
  jusciteThreadGoalPath, jusciteThreadInterruptPath, jusciteThreadPath, jusciteThreadSteerPath,
  jusciteThreadTodosPath, jusciteThreadTurnsPath, jusciteUserInputPath, normalizeThreadMode, type JusciteThreadMode
} from '@shared/juscite-endpoints'
import { parseRuntimeErrorBody, runtimeErrorToError } from '@shared/runtime-error'
import type {
  CoreAttachmentContentResponseJson, CoreAttachmentDiagnosticsJson, CoreAttachmentMetadataJson,
  CoreAttachmentTextFallbackJson, CoreAttachmentUploadResponseJson, CoreClearThreadGoalResponseJson,
  CoreClearThreadTodosResponseJson, CoreMemoryDiagnosticsJson, CoreMemoryListResponseJson, CoreMemoryRecordJson,
  CoreResumeSessionResponseJson, CoreRuntimeEventJson, CoreRuntimeInfoJson, CoreRuntimeSkillJson,
  CoreRuntimeSkillsResponseJson, CoreRuntimeToolDiagnosticsJson, CoreStartTurnResponseJson,
  CoreThreadGoalResponseJson, CoreThreadJson, CoreThreadSummaryJson, CoreThreadTodosResponseJson, CoreTurnJson
} from './juscite-contract'
import { buildQuery, chatBlockFromItem, goalFromCore, mergeChatBlocks, threadFromCore, todosFromCore } from './juscite-mapper'
import { subscribeJusciteThreadEvents } from './juscite-runtime-sse'
import { rendererRuntimeClient } from './runtime-client'

const ABORT_LABELS: Record<InterruptReason, string> = {
  'user-stop': '已由用户停止',
  disposed: '所属组件或任务已结束',
  'guardrail-timeout': '已超时停止',
  replaced: '已由新的操作替换'
}

function readRuntimeJson<T>(body: string, fallback: string): T {
  try { return JSON.parse(body) as T }
  catch { throw runtimeErrorToError({ code: 'unknown', message: fallback }) }
}

async function requestOk(path: string, method: string, errorFallback: string, payload?: unknown): Promise<string> {
  const res = payload === undefined
    ? await rendererRuntimeClient.runtimeRequest(path, method)
    : await rendererRuntimeClient.runtimeRequest(path, method, JSON.stringify(payload))
  if (!res.ok) throw runtimeErrorToError(parseRuntimeErrorBody(res.body, errorFallback))
  return res.body
}

async function requestJson<T>(path: string, method: string, errorFallback: string, invalidFallback: string, payload?: unknown): Promise<T> {
  return readRuntimeJson<T>(await requestOk(path, method, errorFallback, payload), invalidFallback)
}

function mapThreadTurns(turns: CoreTurnJson[]): ChatBlock[] {
  const safeTurns = Array.isArray(turns) ? turns : []
  return mergeChatBlocks(safeTurns.flatMap((turn) => {
    const items = Array.isArray(turn?.items) ? turn.items : []
    const turnBlocks = items.flatMap((item) => {
      const block = chatBlockFromItem({
        ...item, attachmentIds: turn.attachmentIds, activeSkillIds: turn.activeSkillIds,
        injectedMemoryIds: turn.injectedMemoryIds, skillInjectionBytes: turn.skillInjectionBytes
      })
      return block ? [block] : []
    })
    if (turn?.status === 'aborted' || (turn?.status === 'failed' && turn?.reason === 'guardrail-timeout')) {
      turnBlocks.push({
        kind: 'system', id: `turn-interrupted-${turn.id}`, createdAt: turn.finishedAt,
        text: (turn.reason && ABORT_LABELS[turn.reason]) || '已中断，原因未知'
      })
    }
    return turnBlocks
  }))
}

function mapBackgroundTurns(turns: CoreTurnJson[]): BackgroundTurn[] {
  const safeTurns = Array.isArray(turns) ? turns : []
  return safeTurns.filter((turn) => turn?.background).map((turn) => {
    const items = Array.isArray(turn?.items) ? turn.items : []
    const active = items.filter((item) => item.kind === 'approval' && item.status === 'pending')
    const expirations = active.flatMap((item) => item.expiresAt === undefined ? [] : [item.expiresAt])
    const assistant = items.filter((item) => item.kind === 'assistant_text' && item.text?.trim()).at(-1)
    return {
      id: turn.id,
      status: turn.status === 'running' && active.length ? 'waiting' : turn.status,
      ...(assistant ? { assistantItemId: assistant.id } : {}),
      ...(expirations.length ? { expiresAt: Math.min(...expirations) } : {})
    }
  })
}

type SendUserMessageOptions = {
  mode?: JusciteThreadMode; model?: string; reasoningEffort?: string; displayText?: string; background?: boolean
  toolPolicy?: 'none'; memoryPolicy?: 'none'
  guiPlan?: { operation: 'draft' | 'refine'; workspaceRoot: string; relativePath: string; planId: string; sourceRequest?: string; title?: string }
  attachmentIds?: string[]; quoted?: QuotedRef[]; queue?: boolean; clientRequestId?: string
}

function buildSendTurnBody(text: string, options?: SendUserMessageOptions): Record<string, unknown> {
  const body: Record<string, unknown> = { prompt: text, model: options?.model }
  if (options?.background === true) body.background = true
  if (options?.toolPolicy === 'none') body.toolPolicy = 'none'
  if (options?.memoryPolicy === 'none') body.memoryPolicy = 'none'
  if (options?.queue === true) body.queue = true
  if (options?.clientRequestId?.trim()) body.clientRequestId = options.clientRequestId.trim()
  if (options?.reasoningEffort?.trim()) body.reasoningEffort = options.reasoningEffort.trim()
  if (options?.displayText?.trim() && options.displayText.trim() !== text.trim()) body.displayText = options.displayText.trim()
  if (options?.mode === 'agent' || options?.mode === 'plan') body.mode = options.mode
  if (options?.guiPlan) body.guiPlan = { ...options.guiPlan }
  if (options?.attachmentIds?.length) body.attachmentIds = options.attachmentIds
  if (options?.quoted?.length) body.quoted = options.quoted
  return body
}

export class JusciteRuntimeProvider implements AgentProvider {
  readonly id = 'juscite' as const
  readonly displayName = 'Juscite'

  getCapabilities() {
    return { interrupt: true, stream: true, approvals: true, attachFiles: true, review: true }
  }

  async connect(): Promise<void> {
    const health = await rendererRuntimeClient.runtimeRequest('/health', 'GET')
    if (!health.ok) throw runtimeErrorToError(parseRuntimeErrorBody(health.body, `runtime unhealthy (${health.status || 0})`))
    const threads = await rendererRuntimeClient.runtimeRequest('/v1/threads?limit=1', 'GET')
    if (!threads.ok) throw runtimeErrorToError(parseRuntimeErrorBody(threads.body, `failed to list threads (${threads.status || 0})`))
  }

  async listThreads(options: ThreadListOptions = {}): Promise<NormalizedThread[]> {
    const query = buildQuery({
      limit: options.limit ?? 50, sideParentId: options.sideParentId, search: options.search,
      include_archived: options.includeArchived, archived_only: options.archivedOnly
    })
    const body = await requestJson<{ threads?: CoreThreadSummaryJson[] }>(`/v1/threads${query}`, 'GET', 'failed to list threads', 'runtime returned an invalid thread list response')
    return (Array.isArray(body?.threads) ? body.threads : []).map(threadFromCore)
  }

  async createThread(input: { workspace?: string; title?: string; mode?: JusciteThreadMode; model?: string; sideParentId?: string }): Promise<NormalizedThread> {
    const settings = await rendererRuntimeClient.getSettings()
    const runtime = getJusciteRuntimeSettings(settings)
    const thread = await requestJson<CoreThreadJson>('/v1/threads', 'POST', 'failed to create thread', 'runtime returned an invalid thread response', {
      workspace: input.workspace || settings.workspaceRoot || '~', title: input.title, sideParentId: input.sideParentId,
      model: input.model?.trim() || runtime.model, mode: normalizeThreadMode(input.mode),
      approvalPolicy: runtime.approvalPolicy, sandboxMode: runtime.sandboxMode
    })
    return threadFromCore(thread)
  }

  async getThreadDetail(threadId: string): Promise<{
    blocks: ChatBlock[]; latestSeq: number; threadStatus?: string; latestTurnId?: string
    backgroundTurns?: BackgroundTurn[]; latestUserMessageId?: string; turnDurationByUserId?: Record<string, number>
    usage?: ThreadUsageSnapshot; goal?: NormalizedThread['goal']; todos?: NormalizedThread['todos']
  }> {
    const thread = await requestJson<CoreThreadJson>(jusciteThreadPath(threadId), 'GET', 'failed to load thread', 'runtime returned an invalid thread response')
    const turns = Array.isArray(thread?.turns) ? thread.turns : []
    const latestTurn = turns.at(-1)
    const latestUserMessageId = turns.flatMap((t) => (Array.isArray(t?.items) ? t.items : [])).reverse().find((i) => i?.kind === 'user_message')?.id
    return {
      blocks: mapThreadTurns(turns), latestSeq: thread.latestSeq ?? 0,
      threadStatus: thread.status ?? latestTurn?.status, latestTurnId: latestTurn?.id,
      backgroundTurns: mapBackgroundTurns(turns), latestUserMessageId,
      goal: thread.goal ? goalFromCore(thread.goal) : null, todos: thread.todos ? todosFromCore(thread.todos) : null
    }
  }

  async sendUserMessage(threadId: string, text: string, options?: SendUserMessageOptions) {
    const parsed = await requestJson<CoreStartTurnResponseJson>(
      jusciteThreadTurnsPath(threadId), 'POST', 'failed to start turn', 'runtime returned an invalid turn response',
      buildSendTurnBody(text, options)
    )
    return { threadId: parsed.threadId, turnId: parsed.turnId, userMessageItemId: parsed.userMessageItemId, queued: parsed.queued === true }
  }

  async steerUserMessage(threadId: string, turnId: string, text: string): Promise<void> {
    await requestOk(jusciteThreadSteerPath(threadId, turnId), 'POST', 'failed to queue message', { text })
  }

  async interruptTurn(threadId: string, turnId: string, options: InterruptTurnOptions): Promise<void> {
    await requestOk(jusciteThreadInterruptPath(threadId, turnId), 'POST', 'failed to interrupt turn', { discard: options.discard === true, reason: options.reason })
  }

  async renameThread(threadId: string, title: string): Promise<void> {
    await requestOk(jusciteThreadPath(threadId), 'PATCH', 'rename thread failed', { title })
  }

  async archiveThread(threadId: string, archived: boolean): Promise<void> {
    const res = await window.dsGui.runtimeRequest(jusciteThreadPath(threadId), 'PATCH', JSON.stringify({ status: archived ? 'archived' : 'idle' }))
    if (!res.ok) throw runtimeErrorToError(parseRuntimeErrorBody(res.body, 'archive thread failed'))
  }

  async deleteThread(threadId: string): Promise<void> {
    await requestOk(jusciteThreadPath(threadId), 'DELETE', 'delete thread failed')
  }

  async compactThread(threadId: string, reason?: string): Promise<void> {
    await requestOk(jusciteThreadCompactPath(threadId), 'POST', 'compact thread failed', { reason: reason?.trim() || undefined })
  }

  async getThreadGoal(threadId: string): Promise<NonNullable<NormalizedThread['goal']> | null> {
    const body = await requestJson<CoreThreadGoalResponseJson>(jusciteThreadGoalPath(threadId), 'GET', 'failed to load thread goal', 'runtime returned an invalid thread goal response')
    return body.goal ? goalFromCore(body.goal) : null
  }

  async setThreadGoal(threadId: string, patch: { objective?: string; status?: NonNullable<NormalizedThread['goal']>['status']; tokenBudget?: number | null }) {
    const body = await requestJson<CoreThreadGoalResponseJson>(jusciteThreadGoalPath(threadId), 'POST', 'failed to set thread goal', 'runtime returned an invalid thread goal response', patch)
    if (!body.goal) throw runtimeErrorToError({ code: 'unknown', message: 'set thread goal returned an invalid response' })
    return goalFromCore(body.goal)
  }

  async clearThreadGoal(threadId: string): Promise<boolean> {
    return (await requestJson<CoreClearThreadGoalResponseJson>(jusciteThreadGoalPath(threadId), 'DELETE', 'failed to clear thread goal', 'runtime returned an invalid clear thread goal response')).cleared
  }

  async getThreadTodos(threadId: string): Promise<NonNullable<NormalizedThread['todos']> | null> {
    const body = await requestJson<CoreThreadTodosResponseJson>(jusciteThreadTodosPath(threadId), 'GET', 'failed to load thread todos', 'runtime returned an invalid thread todos response')
    return body.todos ? todosFromCore(body.todos) : null
  }

  async setThreadTodos(threadId: string, todos: Parameters<NonNullable<AgentProvider['setThreadTodos']>>[1]) {
    const body = await requestJson<CoreThreadTodosResponseJson>(jusciteThreadTodosPath(threadId), 'POST', 'failed to set thread todos', 'runtime returned an invalid thread todos response', { todos })
    if (!body.todos) throw runtimeErrorToError({ code: 'unknown', message: 'set thread todos returned an invalid response' })
    return todosFromCore(body.todos)
  }

  async clearThreadTodos(threadId: string): Promise<boolean> {
    return (await requestJson<CoreClearThreadTodosResponseJson>(jusciteThreadTodosPath(threadId), 'DELETE', 'failed to clear thread todos', 'runtime returned an invalid clear thread todos response')).cleared
  }

  async submitApprovalDecision(approvalId: string, decision: 'allow' | 'deny', _remember?: boolean, reason?: string): Promise<void> {
    const body: Record<string, unknown> = { decision, ...(typeof reason === 'string' && reason.trim() ? { reason: reason.trim() } : {}) }
    await requestOk(jusciteApprovalPath(approvalId), 'POST', 'approval decision failed', body)
  }

  async submitUserInputResponse(inputId: string, answers: UserInputAnswer[], skipped?: string[]): Promise<void> {
    await requestOk(jusciteUserInputPath(inputId), 'POST', 'request_user_input response failed', { answers, ...(skipped?.length ? { skipped } : {}) })
  }

  async cancelUserInput(inputId: string): Promise<void> {
    await requestOk(jusciteUserInputPath(inputId), 'POST', 'request_user_input cancel failed', { cancelled: true })
  }

  getRuntimeInfo(): Promise<CoreRuntimeInfoJson> {
    return requestJson(JUSCITE_RUNTIME_INFO_PATH, 'GET', 'failed to load runtime info', 'runtime returned an invalid runtime info response')
  }

  getToolDiagnostics(): Promise<CoreRuntimeToolDiagnosticsJson> {
    return requestJson(JUSCITE_RUNTIME_TOOLS_PATH, 'GET', 'failed to load runtime diagnostics', 'runtime returned an invalid runtime diagnostics response')
  }

  async listSkills(): Promise<CoreRuntimeSkillJson[]> {
    return (await requestJson<CoreRuntimeSkillsResponseJson>(JUSCITE_SKILLS_PATH, 'GET', 'failed to list skills', 'runtime returned an invalid skills response')).skills ?? []
  }

  async uploadAttachment(input: { name: string; mimeType?: string; dataBase64: string; textFallback?: CoreAttachmentTextFallbackJson; threadId?: string; workspace?: string }): Promise<CoreAttachmentMetadataJson> {
    return (await requestJson<CoreAttachmentUploadResponseJson>(JUSCITE_ATTACHMENTS_PATH, 'POST', 'attachment upload failed', 'runtime returned an invalid attachment upload response', input)).attachment
  }

  async uploadAttachmentFile(file: File, input: { name: string; mimeType?: string; threadId?: string; workspace?: string }): Promise<CoreAttachmentMetadataJson> {
    const res = await window.dsGui.uploadAttachmentFile(file, input)
    if (!res.ok) throw runtimeErrorToError(parseRuntimeErrorBody(res.body, 'attachment upload failed'))
    return readRuntimeJson<CoreAttachmentUploadResponseJson>(res.body, 'runtime returned an invalid attachment upload response').attachment
  }

  getAttachmentDiagnostics(): Promise<CoreAttachmentDiagnosticsJson> {
    return requestJson(JUSCITE_ATTACHMENT_DIAGNOSTICS_PATH, 'GET', 'failed to load attachment diagnostics', 'runtime returned an invalid attachment diagnostics response')
  }

  async getAttachmentMetadata(attachmentId: string): Promise<CoreAttachmentMetadataJson> {
    return (await requestJson<CoreAttachmentUploadResponseJson>(jusciteAttachmentPath(attachmentId), 'GET', 'failed to load attachment metadata', 'runtime returned an invalid attachment metadata response')).attachment
  }

  getAttachmentContent(attachmentId: string, options: { threadId?: string; workspace?: string } = {}): Promise<CoreAttachmentContentResponseJson> {
    const query = buildQuery({ thread_id: options.threadId, workspace: options.workspace })
    return requestJson(`${jusciteAttachmentContentPath(attachmentId)}${query}`, 'GET', 'failed to load attachment content', 'runtime returned an invalid attachment content response')
  }

  async listMemories(options: { workspace?: string; includeDeleted?: boolean; query?: string; scope?: CoreMemoryRecordJson['scope']; category?: CoreMemoryRecordJson['category']; state?: 'active' | 'disabled' | 'deleted' } = {}): Promise<CoreMemoryRecordJson[]> {
    const query = buildQuery({
      workspace: options.workspace, project: options.workspace, include_deleted: options.includeDeleted,
      query: options.query, scope: options.scope, category: options.category, state: options.state
    })
    return (await requestJson<CoreMemoryListResponseJson>(`${JUSCITE_MEMORY_PATH}${query}`, 'GET', 'failed to list memories', 'runtime returned an invalid memory list response')).memories ?? []
  }

  async listDraftPreferences(project?: string): Promise<CoreMemoryRecordJson[]> {
    const query = buildQuery({ taskType: 'documentGenerate', scope: project ? 'project' : 'user', project, includeInactive: '1' })
    return (await requestJson<{ memories: CoreMemoryRecordJson[] }>(`${JUSCITE_MEMORY_PATH}/task-preferences${query}`, 'GET', '起草偏好暂不可用', '起草偏好读取失败')).memories
  }

  async listDraftCases(): Promise<{ id: string; title: string }[]> {
    return (await requestJson<{ cases: { id: string; title: string }[] }>('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', 'GET', '案件列表暂不可用', '案件列表读取失败')).cases
  }

  async createMemory(input: Parameters<NonNullable<AgentProvider['createMemory']>>[0]): Promise<CoreMemoryRecordJson> {
    return (await requestJson<{ memory: CoreMemoryRecordJson }>(JUSCITE_MEMORY_PATH, 'POST', 'failed to create memory', 'runtime returned an invalid memory response', { ...input, captureSource: 'manual' })).memory
  }

  async updateMemory(memoryId: string, patch: Parameters<NonNullable<AgentProvider['updateMemory']>>[1]): Promise<CoreMemoryRecordJson> {
    return (await requestJson<{ memory: CoreMemoryRecordJson }>(jusciteMemoryRecordPath(memoryId), 'PATCH', 'failed to update memory', 'runtime returned an invalid memory response', patch)).memory
  }

  async purgeMemory(memoryId: string, options?: { expectedRevision?: number }): Promise<void> {
    const query = buildQuery({ permanent: true, expectedRevision: options?.expectedRevision })
    await requestOk(`${jusciteMemoryRecordPath(memoryId)}${query}`, 'DELETE', 'failed to permanently delete memory')
  }

  async deleteMemory(memoryId: string, options?: { expectedRevision?: number }): Promise<CoreMemoryRecordJson> {
    const query = buildQuery({ expectedRevision: options?.expectedRevision })
    return (await requestJson<{ memory: CoreMemoryRecordJson }>(`${jusciteMemoryRecordPath(memoryId)}${query}`, 'DELETE', 'failed to delete memory', 'runtime returned an invalid memory response')).memory
  }

  getMemoryDiagnostics(): Promise<CoreMemoryDiagnosticsJson> {
    return requestJson(JUSCITE_MEMORY_DIAGNOSTICS_PATH, 'GET', 'failed to load memory diagnostics', 'runtime returned an invalid memory diagnostics response')
  }

  async forkThread(threadId: string, options?: { relation?: 'primary' | 'fork' | 'side'; title?: string; beforeTurnId?: string }): Promise<NormalizedThread> {
    const body: Record<string, unknown> = {
      ...(options?.relation ? { relation: options.relation } : {}),
      ...(options?.title ? { title: options.title } : {}),
      ...(options?.beforeTurnId?.trim() ? { beforeTurnId: options.beforeTurnId.trim() } : {})
    }
    const thread = await requestJson<CoreThreadJson>(
      jusciteThreadForkPath(threadId), 'POST', 'fork thread failed', 'runtime returned an invalid thread response',
      Object.keys(body).length > 0 ? body : undefined
    )
    return threadFromCore(thread)
  }

  async resumeSession(sessionId: string, options?: { model?: string; mode?: JusciteThreadMode }): Promise<{ threadId: string; sessionId: string }> {
    const settings = await rendererRuntimeClient.getSettings()
    const runtime = getJusciteRuntimeSettings(settings)
    const body = await requestJson<CoreResumeSessionResponseJson>(
      jusciteSessionResumePath(sessionId), 'POST', 'resume session failed', 'runtime returned an invalid resume session response',
      { workspace: settings.workspaceRoot || undefined, model: options?.model?.trim() || runtime.model, mode: options?.mode }
    )
    const threadId = body.thread_id ?? body.threadId
    if (!threadId) throw runtimeErrorToError({ code: 'unknown', message: 'resume session returned an invalid response' })
    return { threadId, sessionId: body.session_id ?? body.sessionId ?? sessionId }
  }

  subscribeThreadEvents(threadId: string, sinceSeq: number, sink: ThreadEventSink, signal: AbortSignal): Promise<void> {
    return subscribeJusciteThreadEvents(threadId, sinceSeq, sink, signal, (e, s) => this.handleApprovalRequest(e, s))
  }

  private async handleApprovalRequest(event: CoreRuntimeEventJson, sink: ThreadEventSink): Promise<void> {
    const approvalId = event.approvalId ?? event.itemId ?? ''
    if (!approvalId) return
    if (!event.background) try {
      const policy = getJusciteRuntimeSettings(await rendererRuntimeClient.getSettings()).approvalPolicy
      if (policy === 'auto') { await this.submitApprovalDecision(approvalId, 'allow'); return }
      if (policy === 'never') { await this.submitApprovalDecision(approvalId, 'deny'); return }
    } catch { /* Fall through and render the approval card. */ }
    sink.onApproval({
      approvalId, summary: event.summary ?? 'Approval required', toolName: event.toolName,
      background: event.background, risk: event.risk, expiresAt: event.expiresAt,
      ...(event.source?.trim() ? { source: event.source.trim() } : {}),
      ...(event.lane?.trim() ? { lane: event.lane.trim() } : {}),
      ...(event.reason?.trim() ? { reason: event.reason.trim() } : {}),
      ...(event.preview?.trim() ? { preview: event.preview.trim() } : {}),
      ...(event.child ? { meta: { child: event.child } } : {})
    })
  }
}

export { jusciteThreadEventsPath }
