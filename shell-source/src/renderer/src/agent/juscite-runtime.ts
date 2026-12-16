import type {
  AgentProvider,
  BackgroundTurn,
  ChatBlock,
  NormalizedThread,
  QuotedRef,
  ThreadDeltaEvent,
  ThreadEventSink,
  ThreadListOptions,
  ThreadUsageSnapshot,
  UserInputAnswer
} from './types'
import { getJusciteRuntimeSettings } from '@shared/app-settings'
import {
  JUSCITE_ATTACHMENT_DIAGNOSTICS_PATH,
  JUSCITE_ATTACHMENTS_PATH,
  JUSCITE_MEMORY_DIAGNOSTICS_PATH,
  JUSCITE_MEMORY_PATH,
  JUSCITE_RUNTIME_INFO_PATH,
  JUSCITE_RUNTIME_TOOLS_PATH,
  JUSCITE_SKILLS_PATH,
  jusciteApprovalPath,
  jusciteThreadCompactPath,
  jusciteThreadEventsPath,
  jusciteThreadForkPath,
  jusciteThreadGoalPath,
  jusciteThreadTodosPath,
  jusciteThreadInterruptPath,
  jusciteThreadPath,
  jusciteThreadSteerPath,
  jusciteThreadTurnsPath,
  jusciteAttachmentPath,
  jusciteAttachmentContentPath,
  jusciteUserInputPath,
  jusciteMemoryRecordPath,
  jusciteSessionResumePath,
  normalizeThreadMode,
  type JusciteThreadMode
} from '@shared/juscite-endpoints'
import { parseRuntimeErrorBody, runtimeErrorToError, type RuntimeError } from '@shared/runtime-error'
import type {
  CoreAttachmentDiagnosticsJson,
  CoreAttachmentContentResponseJson,
  CoreAttachmentMetadataJson,
  CoreAttachmentTextFallbackJson,
  CoreAttachmentUploadResponseJson,
  CoreMemoryDiagnosticsJson,
  CoreMemoryListResponseJson,
  CoreMemoryRecordJson,
  CoreResumeSessionResponseJson,
  CoreRuntimeInfoJson,
  CoreRuntimeEventJson,
  CoreRuntimeSkillJson,
  CoreRuntimeSkillsResponseJson,
  CoreRuntimeToolDiagnosticsJson,
  CoreClearThreadGoalResponseJson,
  CoreClearThreadTodosResponseJson,
  CoreStartTurnResponseJson,
  CoreThreadGoalResponseJson,
  CoreThreadJson,
  CoreThreadSummaryJson,
  CoreThreadTodosResponseJson
} from './juscite-contract'
import {
  buildQuery,
  chatBlockFromItem,
  dispatchJusciteRuntimeEvent,
  goalFromCore,
  mergeChatBlocks,
  todosFromCore,
  threadFromCore
} from './juscite-mapper'
import { rendererRuntimeClient } from './runtime-client'

function createSseStreamId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `sse-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// Keep renderer-side coalescing within one 60 Hz frame. The main-process
// bridge already bounds large replays, so a longer delay only makes live
// answers arrive in visibly discrete chunks.
const SSE_DELTA_FLUSH_MS = 16

function readRuntimeError(body: string, fallback: string): RuntimeError {
  return parseRuntimeErrorBody(body, fallback)
}

function readRuntimeJson<T>(body: string, fallback: string): T {
  try {
    return JSON.parse(body) as T
  } catch {
    throw runtimeErrorToError({ code: 'unknown', message: fallback })
  }
}

function deltaFromRuntimeEvent(event: CoreRuntimeEventJson): ThreadDeltaEvent | null {
  const text = event.item?.text ?? ''
  if (!text) return null
  if (event.kind === 'assistant_text_delta') {
    return {
      text,
      kind: 'agent_message',
      itemId: event.item?.id ?? event.itemId,
      seq: event.seq
    }
  }
  if (event.kind === 'assistant_reasoning_delta') {
    return {
      text,
      kind: 'agent_reasoning',
      itemId: event.item?.id ?? event.itemId,
      seq: event.seq
    }
  }
  return null
}

/**
 * GUI-side adapter for the Juscite HTTP/SSE contract.
 *
 * The provider owns renderer orchestration only: HTTP calls, SSE
 * reconnection, and approval policy decisions. DTO and chat-block
 * mapping live in `juscite-contract.ts` and `juscite-mapper.ts`.
 */
export class JusciteRuntimeProvider implements AgentProvider {
  readonly id = 'juscite' as const
  readonly displayName = 'Juscite'

  getCapabilities(): {
    interrupt: boolean
    stream: boolean
    approvals: boolean
    attachFiles: boolean
    review: boolean
  } {
    return { interrupt: true, stream: true, approvals: true, attachFiles: true, review: true }
  }

  async connect(): Promise<void> {
    const health = await rendererRuntimeClient.runtimeRequest('/health', 'GET')
    if (!health.ok) {
      throw runtimeErrorToError(readRuntimeError(health.body, `runtime unhealthy (${health.status || 0})`))
    }
    const threads = await rendererRuntimeClient.runtimeRequest('/v1/threads?limit=1', 'GET')
    if (!threads.ok) {
      throw runtimeErrorToError(readRuntimeError(threads.body, `failed to list threads (${threads.status || 0})`))
    }
  }

  async listThreads(options: ThreadListOptions = {}): Promise<NormalizedThread[]> {
    const query = buildQuery({
      limit: options.limit ?? 50,
      sideParentId: options.sideParentId,
      search: options.search,
      include_archived: options.includeArchived,
      archived_only: options.archivedOnly
    })
    const response = await rendererRuntimeClient.runtimeRequest(`/v1/threads${query}`, 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to list threads'))
    }
    const body = readRuntimeJson<{ threads: CoreThreadSummaryJson[] }>(
      response.body,
      'runtime returned an invalid thread list response'
    )
    return body.threads.map(threadFromCore)
  }

  async createThread(input: {
    workspace?: string
    title?: string
    mode?: JusciteThreadMode
    model?: string
    sideParentId?: string
  }): Promise<NormalizedThread> {
    const settings = await rendererRuntimeClient.getSettings()
    const runtime = getJusciteRuntimeSettings(settings)
    const response = await rendererRuntimeClient.runtimeRequest(
      '/v1/threads',
      'POST',
      JSON.stringify({
        workspace: input.workspace || settings.workspaceRoot || '~',
        title: input.title,
        sideParentId: input.sideParentId,
        model: input.model?.trim() || runtime.model,
        mode: normalizeThreadMode(input.mode),
        approvalPolicy: runtime.approvalPolicy,
        sandboxMode: runtime.sandboxMode
      })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to create thread'))
    }
    return threadFromCore(readRuntimeJson<CoreThreadJson>(
      response.body,
      'runtime returned an invalid thread response'
    ))
  }

  async getThreadDetail(threadId: string): Promise<{
    blocks: ChatBlock[]
    latestSeq: number
    threadStatus?: string
    latestTurnId?: string
    backgroundTurns?: BackgroundTurn[]
    latestUserMessageId?: string
    turnDurationByUserId?: Record<string, number>
    usage?: ThreadUsageSnapshot
    goal?: NormalizedThread['goal']
    todos?: NormalizedThread['todos']
  }> {
    const response = await rendererRuntimeClient.runtimeRequest(jusciteThreadPath(threadId), 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load thread'))
    }
    const thread = readRuntimeJson<CoreThreadJson>(
      response.body,
      'runtime returned an invalid thread response'
    )
    const turns = Array.isArray(thread.turns) ? thread.turns : []
    const abortLabels: Record<import('./types').InterruptReason, string> = {
      'user-stop': '已由用户停止',
      disposed: '所属组件或任务已结束',
      'guardrail-timeout': '已超时停止',
      replaced: '已由新的操作替换'
    }
    const blocks = mergeChatBlocks(turns.flatMap((turn) => {
      const turnBlocks = (turn.items ?? []).flatMap((item) => {
        const block = chatBlockFromItem({
          ...item,
          attachmentIds: turn.attachmentIds,
          activeSkillIds: turn.activeSkillIds,
          injectedMemoryIds: turn.injectedMemoryIds,
          skillInjectionBytes: turn.skillInjectionBytes
        })
        return block ? [block] : []
      })
      if (turn.status === 'aborted' || (turn.status === 'failed' && turn.reason === 'guardrail-timeout')) {
        turnBlocks.push({
          kind: 'system',
          id: `turn-interrupted-${turn.id}`,
          createdAt: turn.finishedAt,
          text: (turn.reason && abortLabels[turn.reason]) || '已中断，原因未知'
        })
      }
      return turnBlocks
    }))
    const latestTurn = turns.at(-1)
    const latestUserMessageId = turns.flatMap(turn => turn.items ?? []).reverse().find((item) => item.kind === 'user_message')?.id
    return {
      blocks,
      latestSeq: thread.latestSeq ?? 0,
      threadStatus: thread.status ?? latestTurn?.status,
      latestTurnId: latestTurn?.id,
      backgroundTurns: turns.filter((turn) => turn.background).map((turn) => {
        const active = turn.items?.filter((item) => item.kind === 'approval' && item.status === 'pending') ?? []
        const expirations = active.flatMap((item) => item.expiresAt === undefined ? [] : [item.expiresAt])
        const assistant = turn.items?.findLast((item) => item.kind === 'assistant_text' && item.text?.trim())
        return {
          id: turn.id,
          status: turn.status === 'running' && active.length ? 'waiting' : turn.status,
          ...(assistant ? { assistantItemId: assistant.id } : {}),
          ...(expirations.length ? { expiresAt: Math.min(...expirations) } : {})
        }
      }),
      latestUserMessageId,
      goal: thread.goal ? goalFromCore(thread.goal) : null,
      todos: thread.todos ? todosFromCore(thread.todos) : null
    }
  }

  async sendUserMessage(
    threadId: string,
    text: string,
    options?: {
      mode?: JusciteThreadMode
      model?: string
      reasoningEffort?: string
      displayText?: string
      background?: boolean
      /** P13-W38 K0230：空侧回合（AI 标题等）无工具/无跨案记忆。 */
      toolPolicy?: 'none'
      memoryPolicy?: 'none'
      guiPlan?: {
        operation: 'draft' | 'refine'
        workspaceRoot: string
        relativePath: string
        planId: string
        sourceRequest?: string
        title?: string
      }
      attachmentIds?: string[]
      quoted?: QuotedRef[]
      /**
       * #165 S4.1：忙线程显式申请排队（服务端接纳 turns.status='queued'；闲线程
       * 同请求直接开始）——前端本地排队的第二次派发随服务端队列退役。
       */
      queue?: boolean
      /** #165 S4.1：稳定请求 ID（重复 POST 幂等返回原接纳记录）。 */
      clientRequestId?: string
    }
  ): Promise<{ turnId: string; threadId: string; userMessageItemId?: string; queued?: boolean }> {
    const body: Record<string, unknown> = { prompt: text, model: options?.model }
    if (options?.background === true) body.background = true
    if (options?.toolPolicy === 'none') body.toolPolicy = 'none'
    if (options?.memoryPolicy === 'none') body.memoryPolicy = 'none'
    if (options?.queue === true) {
      body.queue = true
    }
    if (options?.clientRequestId?.trim()) {
      body.clientRequestId = options.clientRequestId.trim()
    }
    if (options?.reasoningEffort?.trim()) {
      body.reasoningEffort = options.reasoningEffort.trim()
    }
    if (options?.displayText?.trim() && options.displayText.trim() !== text.trim()) {
      body.displayText = options.displayText.trim()
    }
    const mode = options?.mode
    if (mode === 'agent' || mode === 'plan') {
      body.mode = mode
    }
    if (options?.guiPlan) {
      body.guiPlan = {
        operation: options.guiPlan.operation,
        workspaceRoot: options.guiPlan.workspaceRoot,
        relativePath: options.guiPlan.relativePath,
        planId: options.guiPlan.planId,
        sourceRequest: options.guiPlan.sourceRequest,
        title: options.guiPlan.title
      }
    }
    if (options?.attachmentIds?.length) {
      body.attachmentIds = options.attachmentIds
    }
    if (options?.quoted?.length) {
      body.quoted = options.quoted
    }
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTurnsPath(threadId),
      'POST',
      JSON.stringify(body)
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to start turn'))
    }
    const parsed = readRuntimeJson<CoreStartTurnResponseJson>(
      response.body,
      'runtime returned an invalid turn response'
    )
    return {
      threadId: parsed.threadId,
      turnId: parsed.turnId,
      userMessageItemId: parsed.userMessageItemId,
      queued: parsed.queued === true
    }
  }

  async steerUserMessage(threadId: string, turnId: string, text: string): Promise<void> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadSteerPath(threadId, turnId),
      'POST',
      JSON.stringify({ text })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to queue message'))
    }
  }

  async interruptTurn(threadId: string, turnId: string, options: import('./types').InterruptTurnOptions): Promise<void> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadInterruptPath(threadId, turnId),
      'POST',
      JSON.stringify({ discard: options.discard === true, reason: options.reason })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to interrupt turn'))
    }
  }

  async renameThread(threadId: string, title: string): Promise<void> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadPath(threadId),
      'PATCH',
      JSON.stringify({ title })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'rename thread failed'))
    }
  }

  async archiveThread(threadId: string, archived: boolean): Promise<void> {
    const response = await window.dsGui.runtimeRequest(
      jusciteThreadPath(threadId),
      'PATCH',
      JSON.stringify({ status: archived ? 'archived' : 'idle' })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'archive thread failed'))
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    const response = await rendererRuntimeClient.runtimeRequest(jusciteThreadPath(threadId), 'DELETE')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'delete thread failed'))
    }
  }

  async compactThread(threadId: string, reason?: string): Promise<void> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadCompactPath(threadId),
      'POST',
      JSON.stringify({ reason: reason?.trim() || undefined })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'compact thread failed'))
    }
  }

  async getThreadGoal(threadId: string): Promise<NonNullable<NormalizedThread['goal']> | null> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadGoalPath(threadId),
      'GET'
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load thread goal'))
    }
    const body = readRuntimeJson<CoreThreadGoalResponseJson>(
      response.body,
      'runtime returned an invalid thread goal response'
    )
    return body.goal ? goalFromCore(body.goal) : null
  }

  async setThreadGoal(
    threadId: string,
    patch: {
      objective?: string
      status?: NonNullable<NormalizedThread['goal']>['status']
      tokenBudget?: number | null
    }
  ): Promise<NonNullable<NormalizedThread['goal']>> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadGoalPath(threadId),
      'POST',
      JSON.stringify(patch)
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to set thread goal'))
    }
    const body = readRuntimeJson<CoreThreadGoalResponseJson>(
      response.body,
      'runtime returned an invalid thread goal response'
    )
    if (!body.goal) {
      throw runtimeErrorToError({
        code: 'unknown',
        message: 'set thread goal returned an invalid response'
      })
    }
    return goalFromCore(body.goal)
  }

  async clearThreadGoal(threadId: string): Promise<boolean> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadGoalPath(threadId),
      'DELETE'
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to clear thread goal'))
    }
    return readRuntimeJson<CoreClearThreadGoalResponseJson>(
      response.body,
      'runtime returned an invalid clear thread goal response'
    ).cleared
  }

  async getThreadTodos(threadId: string): Promise<NonNullable<NormalizedThread['todos']> | null> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTodosPath(threadId),
      'GET'
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load thread todos'))
    }
    const body = readRuntimeJson<CoreThreadTodosResponseJson>(
      response.body,
      'runtime returned an invalid thread todos response'
    )
    return body.todos ? todosFromCore(body.todos) : null
  }

  async setThreadTodos(
    threadId: string,
    todos: Parameters<NonNullable<AgentProvider['setThreadTodos']>>[1]
  ): Promise<NonNullable<NormalizedThread['todos']>> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTodosPath(threadId),
      'POST',
      JSON.stringify({ todos })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to set thread todos'))
    }
    const body = readRuntimeJson<CoreThreadTodosResponseJson>(
      response.body,
      'runtime returned an invalid thread todos response'
    )
    if (!body.todos) {
      throw runtimeErrorToError({
        code: 'unknown',
        message: 'set thread todos returned an invalid response'
      })
    }
    return todosFromCore(body.todos)
  }

  async clearThreadTodos(threadId: string): Promise<boolean> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTodosPath(threadId),
      'DELETE'
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to clear thread todos'))
    }
    return readRuntimeJson<CoreClearThreadTodosResponseJson>(
      response.body,
      'runtime returned an invalid clear thread todos response'
    ).cleared
  }

  async submitApprovalDecision(
    approvalId: string,
    decision: 'allow' | 'deny',
    _remember?: boolean,
    reason?: string
  ): Promise<void> {
    const body: Record<string, unknown> = { decision }
    if (typeof reason === 'string' && reason.trim()) body.reason = reason.trim()
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteApprovalPath(approvalId),
      'POST',
      JSON.stringify(body)
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'approval decision failed'))
    }
  }

  async submitUserInputResponse(inputId: string, answers: UserInputAnswer[], skipped?: string[]): Promise<void> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteUserInputPath(inputId),
      'POST',
      // P02-W57 A0634：逐题 skip 列表随提交体走（单项 skip 与整次取消区分）
      JSON.stringify({ answers, ...(skipped && skipped.length > 0 ? { skipped } : {}) })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'request_user_input response failed'))
    }
  }

  async cancelUserInput(inputId: string): Promise<void> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteUserInputPath(inputId),
      'POST',
      JSON.stringify({ cancelled: true })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'request_user_input cancel failed'))
    }
  }

  async getRuntimeInfo(): Promise<CoreRuntimeInfoJson> {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_RUNTIME_INFO_PATH, 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load runtime info'))
    }
    return readRuntimeJson<CoreRuntimeInfoJson>(
      response.body,
      'runtime returned an invalid runtime info response'
    )
  }

  async getToolDiagnostics(): Promise<CoreRuntimeToolDiagnosticsJson> {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_RUNTIME_TOOLS_PATH, 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load runtime diagnostics'))
    }
    return readRuntimeJson<CoreRuntimeToolDiagnosticsJson>(
      response.body,
      'runtime returned an invalid runtime diagnostics response'
    )
  }

  async listSkills(): Promise<CoreRuntimeSkillJson[]> {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_SKILLS_PATH, 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to list skills'))
    }
    return readRuntimeJson<CoreRuntimeSkillsResponseJson>(
      response.body,
      'runtime returned an invalid skills response'
    ).skills ?? []
  }

  async uploadAttachment(input: {
    name: string
    mimeType?: string
    dataBase64: string
    textFallback?: CoreAttachmentTextFallbackJson
    threadId?: string
    workspace?: string
  }): Promise<CoreAttachmentMetadataJson> {
    const response = await rendererRuntimeClient.runtimeRequest(
      JUSCITE_ATTACHMENTS_PATH,
      'POST',
      JSON.stringify(input)
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'attachment upload failed'))
    }
    return readRuntimeJson<CoreAttachmentUploadResponseJson>(
      response.body,
      'runtime returned an invalid attachment upload response'
    ).attachment
  }

  async uploadAttachmentFile(file: File, input: {
    name: string
    mimeType?: string
    threadId?: string
    workspace?: string
  }): Promise<CoreAttachmentMetadataJson> {
    const response = await window.dsGui.uploadAttachmentFile(file, input)
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'attachment upload failed'))
    }
    return readRuntimeJson<CoreAttachmentUploadResponseJson>(
      response.body,
      'runtime returned an invalid attachment upload response'
    ).attachment
  }

  async getAttachmentDiagnostics(): Promise<CoreAttachmentDiagnosticsJson> {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_ATTACHMENT_DIAGNOSTICS_PATH, 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load attachment diagnostics'))
    }
    return readRuntimeJson<CoreAttachmentDiagnosticsJson>(
      response.body,
      'runtime returned an invalid attachment diagnostics response'
    )
  }

  async getAttachmentMetadata(attachmentId: string): Promise<CoreAttachmentMetadataJson> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteAttachmentPath(attachmentId),
      'GET'
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load attachment metadata'))
    }
    return readRuntimeJson<CoreAttachmentUploadResponseJson>(
      response.body,
      'runtime returned an invalid attachment metadata response'
    ).attachment
  }

  async getAttachmentContent(
    attachmentId: string,
    options: { threadId?: string; workspace?: string } = {}
  ): Promise<CoreAttachmentContentResponseJson> {
    const query = buildQuery({
      thread_id: options.threadId,
      workspace: options.workspace
    })
    const response = await rendererRuntimeClient.runtimeRequest(
      `${jusciteAttachmentContentPath(attachmentId)}${query}`,
      'GET'
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load attachment content'))
    }
    return readRuntimeJson<CoreAttachmentContentResponseJson>(
      response.body,
      'runtime returned an invalid attachment content response'
    )
  }

  async listMemories(options: {
    workspace?: string
    includeDeleted?: boolean
    query?: string
    scope?: CoreMemoryRecordJson['scope']
    category?: CoreMemoryRecordJson['category']
    state?: 'active' | 'disabled' | 'deleted'
  } = {}): Promise<CoreMemoryRecordJson[]> {
    const query = buildQuery({
      workspace: options.workspace,
      project: options.workspace,
      include_deleted: options.includeDeleted,
      query: options.query,
      scope: options.scope,
      category: options.category,
      state: options.state
    })
    const response = await rendererRuntimeClient.runtimeRequest(`${JUSCITE_MEMORY_PATH}${query}`, 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to list memories'))
    }
    return readRuntimeJson<CoreMemoryListResponseJson>(
      response.body,
      'runtime returned an invalid memory list response'
    ).memories ?? []
  }

  async listDraftPreferences(project?: string): Promise<CoreMemoryRecordJson[]> {
    const query = buildQuery({ taskType: 'documentGenerate', scope: project ? 'project' : 'user', project, includeInactive: '1' })
    const response = await rendererRuntimeClient.runtimeRequest(`${JUSCITE_MEMORY_PATH}/task-preferences${query}`, 'GET')
    if (!response.ok) throw runtimeErrorToError(readRuntimeError(response.body, '起草偏好暂不可用'))
    return readRuntimeJson<{ memories: CoreMemoryRecordJson[] }>(response.body, '起草偏好读取失败').memories
  }

  async listDraftCases(): Promise<{ id: string; title: string }[]> {
    const response = await rendererRuntimeClient.runtimeRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', 'GET')
    if (!response.ok) throw runtimeErrorToError(readRuntimeError(response.body, '案件列表暂不可用'))
    return readRuntimeJson<{ cases: { id: string; title: string }[] }>(response.body, '案件列表读取失败').cases
  }

  async createMemory(input: {
    taskType?: 'documentGenerate'
    confirmed?: true
    expectedRevision?: number
    content: string
    scope: CoreMemoryRecordJson['scope']
    category: CoreMemoryRecordJson['category']
    recallPolicy: CoreMemoryRecordJson['recallPolicy']
    workspace?: string
    project?: string
    tags?: string[]
    confidence?: number
  }): Promise<CoreMemoryRecordJson> {
    const response = await rendererRuntimeClient.runtimeRequest(
      JUSCITE_MEMORY_PATH,
      'POST',
      JSON.stringify({
        ...input,
        captureSource: 'manual'
      })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to create memory'))
    }
    return readRuntimeJson<{ memory: CoreMemoryRecordJson }>(
      response.body,
      'runtime returned an invalid memory response'
    ).memory
  }

  async updateMemory(
    memoryId: string,
    patch: {
      taskType?: 'documentGenerate'
      confirmed?: true
      content?: string
      scope?: CoreMemoryRecordJson['scope']
      category?: CoreMemoryRecordJson['category']
      recallPolicy?: CoreMemoryRecordJson['recallPolicy']
      workspace?: string
      project?: string
      tags?: string[]
      confidence?: number
      disabled?: boolean
      restore?: true
      // P15-W02：编辑基线版本（调用方从记录读取时得到）；409 memory_revision_conflict
      // 经 readRuntimeError 原样透传错误码给面板，不改错误协议。
      expectedRevision?: number
    }
  ): Promise<CoreMemoryRecordJson> {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteMemoryRecordPath(memoryId),
      'PATCH',
      JSON.stringify(patch)
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to update memory'))
    }
    return readRuntimeJson<{ memory: CoreMemoryRecordJson }>(
      response.body,
      'runtime returned an invalid memory response'
    ).memory
  }

  async purgeMemory(memoryId: string, options?: { expectedRevision?: number }): Promise<void> {
    const query = buildQuery({ permanent: true, expectedRevision: options?.expectedRevision })
    const response = await rendererRuntimeClient.runtimeRequest(
      `${jusciteMemoryRecordPath(memoryId)}${query}`,
      'DELETE'
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to permanently delete memory'))
    }
  }

  async deleteMemory(memoryId: string, options?: { expectedRevision?: number }): Promise<CoreMemoryRecordJson> {
    const query = buildQuery({ expectedRevision: options?.expectedRevision })
    const response = await rendererRuntimeClient.runtimeRequest(`${jusciteMemoryRecordPath(memoryId)}${query}`, 'DELETE')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to delete memory'))
    }
    return readRuntimeJson<{ memory: CoreMemoryRecordJson }>(
      response.body,
      'runtime returned an invalid memory response'
    ).memory
  }

  async getMemoryDiagnostics(): Promise<CoreMemoryDiagnosticsJson> {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_MEMORY_DIAGNOSTICS_PATH, 'GET')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'failed to load memory diagnostics'))
    }
    return readRuntimeJson<CoreMemoryDiagnosticsJson>(
      response.body,
      'runtime returned an invalid memory diagnostics response'
    )
  }

  async forkThread(
    threadId: string,
    options?: {
      relation?: 'primary' | 'fork' | 'side'
      title?: string
      /** #165 S4.2 ⑩：编辑后重发分支锚——只克隆该回合之前的已提交历史。 */
      beforeTurnId?: string
    }
  ): Promise<NormalizedThread> {
    const body: Record<string, unknown> = {}
    if (options?.relation) body.relation = options.relation
    if (options?.title) body.title = options.title
    if (options?.beforeTurnId?.trim()) body.beforeTurnId = options.beforeTurnId.trim()
    const url = jusciteThreadForkPath(threadId)
    const response =
      Object.keys(body).length > 0
        ? await rendererRuntimeClient.runtimeRequest(url, 'POST', JSON.stringify(body))
        : await rendererRuntimeClient.runtimeRequest(url, 'POST')
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'fork thread failed'))
    }
    return threadFromCore(readRuntimeJson<CoreThreadJson>(
      response.body,
      'runtime returned an invalid thread response'
    ))
  }

  async resumeSession(
    sessionId: string,
    options?: { model?: string; mode?: JusciteThreadMode }
  ): Promise<{ threadId: string; sessionId: string }> {
    const settings = await rendererRuntimeClient.getSettings()
    const runtime = getJusciteRuntimeSettings(settings)
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteSessionResumePath(sessionId),
      'POST',
      JSON.stringify({
        workspace: settings.workspaceRoot || undefined,
        model: options?.model?.trim() || runtime.model,
        mode: options?.mode
      })
    )
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, 'resume session failed'))
    }
    const body = readRuntimeJson<CoreResumeSessionResponseJson>(
      response.body,
      'runtime returned an invalid resume session response'
    )
    const threadId = body.thread_id ?? body.threadId
    if (!threadId) {
      throw runtimeErrorToError({
        code: 'unknown',
        message: 'resume session returned an invalid response'
      })
    }
    return { threadId, sessionId: body.session_id ?? body.sessionId ?? sessionId }
  }

  async subscribeThreadEvents(
    threadId: string,
    sinceSeq: number,
    sink: ThreadEventSink,
    signal: AbortSignal
  ): Promise<void> {
    const streamId = createSseStreamId()
    await new Promise<void>(async (resolve) => {
      let settled = false
      const pendingDispatches = new Set<Promise<void>>()
      let pendingDeltas: ThreadDeltaEvent[] = []
      let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null
      const clearDeltaTimer = (): void => {
        if (deltaFlushTimer === null) return
        clearTimeout(deltaFlushTimer)
        deltaFlushTimer = null
      }
      const flushDeltas = (): void => {
        clearDeltaTimer()
        if (pendingDeltas.length === 0) return
        const deltas = pendingDeltas
        pendingDeltas = []
        sink.onDeltas(deltas)
      }
      const scheduleDeltaFlush = (): void => {
        if (deltaFlushTimer !== null) return
        deltaFlushTimer = setTimeout(flushDeltas, SSE_DELTA_FLUSH_MS)
      }
      const finish = (): void => {
        if (settled) return
        settled = true
        flushDeltas()
        offData()
        offEnd()
        offErr()
        signal.removeEventListener('abort', onAbort)
        void Promise.allSettled([...pendingDispatches]).then(() => resolve())
      }
      const handleSseEvent = (event: CoreRuntimeEventJson): void => {
        const delta = deltaFromRuntimeEvent(event)
        if (delta) {
          pendingDeltas.push(delta)
          scheduleDeltaFlush()
          return
        }
        flushDeltas()
        if (settled) return
        if (typeof event.seq === 'number') {
          sink.onSeq(event.seq)
        }
        const task = dispatchJusciteRuntimeEvent(event, sink, (runtimeEvent, eventSink) =>
          this.handleApprovalRequest(runtimeEvent, eventSink)
        ).finally(() => {
          pendingDispatches.delete(task)
        })
        pendingDispatches.add(task)
      }
      const offData = rendererRuntimeClient.onSseEvent(({ streamId: sid, data }) => {
        if (sid !== streamId) return
        if (Array.isArray(data)) {
          // Main-process bridge batches backlog events to avoid an IPC burst
          // that saturates the renderer and drops the tail of a long stream.
          for (const item of data) {
            if (item && typeof item === 'object') handleSseEvent(item as CoreRuntimeEventJson)
          }
          return
        }
        const event = data && typeof data === 'object' ? (data as CoreRuntimeEventJson) : {}
        handleSseEvent(event)
      })
      const offErr = rendererRuntimeClient.onSseError(({ streamId: sid, message, status }) => {
        if (sid !== streamId) return
        flushDeltas()
        if (settled) return
        sink.onError(new Error(message ?? `sse error ${status ?? ''}`))
        finish()
      })
      const offEnd = rendererRuntimeClient.onSseEnd(({ streamId: sid }) => {
        if (sid !== streamId) return
        finish()
      })
      const onAbort = (): void => {
        void rendererRuntimeClient.stopSse(streamId)
        finish()
      }
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
      try {
        await rendererRuntimeClient.startSse(threadId, sinceSeq, streamId)
      } catch (error) {
        sink.onError(error instanceof Error ? error : new Error(String(error)))
        finish()
      }
    })
    void rendererRuntimeClient.stopSse(streamId)
  }

  private async handleApprovalRequest(event: CoreRuntimeEventJson, sink: ThreadEventSink): Promise<void> {
    const approvalId = event.approvalId ?? event.itemId ?? ''
    if (!approvalId) return
    if (!event.background) try {
      const settings = await rendererRuntimeClient.getSettings()
      const policy = getJusciteRuntimeSettings(settings).approvalPolicy
      switch (policy) {
        case 'auto':
          await this.submitApprovalDecision(approvalId, 'allow')
          return
        case 'never':
          await this.submitApprovalDecision(approvalId, 'deny')
          return
        case 'on-request':
        case 'suggest':
        case 'untrusted':
          break
      }
    } catch {
      /* Fall through and render the approval card. */
    }
    sink.onApproval({
      approvalId,
      summary: event.summary ?? 'Approval required',
      toolName: event.toolName,
      background: event.background,
      risk: event.risk,
      expiresAt: event.expiresAt,
      ...(event.source?.trim() ? { source: event.source.trim() } : {}),
      ...(event.lane?.trim() ? { lane: event.lane.trim() } : {}),
      ...(event.reason?.trim() ? { reason: event.reason.trim() } : {}),
      ...(event.preview?.trim() ? { preview: event.preview.trim() } : {}),
      ...(event.child ? { meta: { child: event.child } } : {})
    })
  }
}

export { jusciteThreadEventsPath }
