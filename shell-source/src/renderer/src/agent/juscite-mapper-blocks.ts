import type {
  ApprovalRequestPayload, ApprovalRisk, ChatBlock, ReviewBlock, ReviewEventPayload, ReviewOutput,
  ReviewTarget, UserInputQuestion, UserInputQuestionKind, UserInputRequestPayload, UserMessageEventPayload
} from './types'
import { redactSecrets, redactSecretText } from '@shared/secret-redaction'
import type {
  CoreChildRuntimeMetadataJson, CoreReviewOutputJson, CoreReviewTargetJson,
  CoreRuntimeEventJson, CoreTurnItemJson
} from './juscite-contract'
import { applyRuntimeDisclosureMeta, itemCreatedAt, toolBlockFromItem } from './juscite-mapper-tools'
import { classifyTransportError } from '../lib/transport-error-message'

const USER_INPUT_QUESTION_KINDS: readonly UserInputQuestionKind[] = ['choice', 'multi_choice', 'text', 'documents']
const SELF_CORRECTABLE_TOOL_ERROR_CODES = new Set([
  'read_before_edit_required', 'hook_denied', 'hook_failed',
  'approval_policy_blocked', 'budget_warning', 'compaction_summary_fallback', 'upstream_silent_waiting'
])

export function optionalApprovalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
export function optionalApprovalExpiry(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}
export function optionalApprovalRisk(value: unknown): ApprovalRisk | string | undefined {
  if (typeof value === 'string') return value.trim() ? value.trim() : undefined
  return value && typeof value === 'object' ? value as ApprovalRisk : undefined
}

export function upsertApprovalBlock(blocks: ChatBlock[], req: ApprovalRequestPayload): ChatBlock[] {
  const index = blocks.findIndex((block) => block.kind === 'approval' && block.approvalId === req.approvalId)
  const old = blocks[index]
  const oldApproval = old?.kind === 'approval' ? old : undefined
  const status = req.status ?? 'pending'
  if (!old && status !== 'pending' && !req.background) return blocks
  if (oldApproval && oldApproval.status !== 'pending' && status === 'pending') return blocks
  const source = optionalApprovalText(req.source) ?? oldApproval?.source
  const lane = optionalApprovalText(req.lane) ?? oldApproval?.lane
  const reason = optionalApprovalText(req.reason) ?? oldApproval?.reason
  const preview = optionalApprovalText(req.preview) ?? oldApproval?.preview
  const risk = optionalApprovalRisk(req.risk) ?? oldApproval?.risk
  const expiresAt = optionalApprovalExpiry(req.expiresAt) ?? oldApproval?.expiresAt
  const block: ChatBlock = {
    kind: 'approval', id: old?.id ?? 'approval-' + req.approvalId,
    createdAt: old?.createdAt ?? new Date().toISOString(), approvalId: req.approvalId,
    summary: req.summary, toolName: req.toolName, status,
    ...(req.meta ? { meta: req.meta } : {}), ...(risk ? { risk } : {}),
    ...(expiresAt ? { expiresAt } : {}), ...(source ? { source } : {}),
    ...(lane ? { lane } : {}), ...(reason ? { reason } : {}), ...(preview ? { preview } : {})
  }
  return index === -1 ? [...blocks, block] : blocks.map((item, i) => i === index ? { ...item, ...block } : item)
}

export function mergeChatBlocks(blocks: ChatBlock[]): ChatBlock[] {
  const merged: ChatBlock[] = []
  const toolIndexes = new Map<string, number>()
  for (const block of blocks) {
    if (block.kind !== 'tool') { merged.push(block); continue }
    const existingIndex = toolIndexes.get(block.id)
    if (existingIndex === undefined) { toolIndexes.set(block.id, merged.length); merged.push(block); continue }
    const existing = merged[existingIndex]
    if (!existing || existing.kind !== 'tool') { merged.push(block); continue }
    merged[existingIndex] = {
      ...existing, ...block,
      createdAt: existing.createdAt ?? block.createdAt,
      summary: block.summary || existing.summary,
      detail: block.detail ?? existing.detail,
      filePath: block.filePath ?? existing.filePath,
      toolKind: block.toolKind ?? existing.toolKind,
      meta: { ...(existing.meta ?? {}), ...(block.meta ?? {}) }
    }
  }
  return merged
}

function normalizeUserInputOption(option: unknown): UserInputQuestion['options'][number] | null {
  if (!option || typeof option !== 'object') return null
  const raw = option as Record<string, unknown>
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : null
  return label ? { label, description: typeof raw.description === 'string' ? raw.description : '' } : null
}

function normalizeUserInputQuestion(question: unknown): UserInputQuestion | null {
  if (!question || typeof question !== 'object') return null
  const raw = question as Record<string, unknown>
  const options = Array.isArray(raw.options)
    ? raw.options.map(normalizeUserInputOption).filter((o): o is UserInputQuestion['options'][number] => o !== null)
    : []
  const kind = typeof raw.kind === 'string' && USER_INPUT_QUESTION_KINDS.includes(raw.kind as UserInputQuestionKind)
    ? (raw.kind as UserInputQuestionKind) : undefined
  const accept = Array.isArray(raw.accept)
    ? raw.accept.filter((e): e is string => typeof e === 'string' && e.trim().length > 0) : []
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 4000) : ''
  return {
    header: typeof raw.header === 'string' && raw.header.trim() ? raw.header.trim() : 'Input',
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : 'input',
    question: typeof raw.question === 'string' && raw.question.trim() ? raw.question.trim() : 'Input requested',
    options, ...(kind ? { kind } : {}), ...(accept.length > 0 ? { accept } : {}), ...(note.length > 0 ? { note } : {})
  }
}

function questionsFromCore(
  questions: CoreTurnItemJson['questions'] | CoreRuntimeEventJson['questions'] | undefined,
  prompt: string | undefined,
  fallbackId: string
): UserInputQuestion[] {
  if (Array.isArray(questions) && questions.length > 0) {
    return questions.map(normalizeUserInputQuestion).filter((q): q is UserInputQuestion => q !== null)
  }
  return [{ header: 'Input', id: fallbackId, question: prompt?.trim() || 'Input requested', options: [{ label: 'Submit', description: 'Send the typed response.' }] }]
}

export function userInputRequestFromCore(input: {
  itemId?: string; inputId?: string; prompt?: string
  questions?: CoreTurnItemJson['questions'] | CoreRuntimeEventJson['questions']; seq?: number
}): UserInputRequestPayload {
  const fallbackId = input.inputId ?? input.itemId ?? `input_${input.seq ?? Date.now()}`
  return { itemId: input.itemId ?? fallbackId, requestId: input.inputId ?? fallbackId, questions: questionsFromCore(input.questions, input.prompt, input.inputId ?? fallbackId) }
}

export function userMessageEventFromItem(item: CoreTurnItemJson): UserMessageEventPayload {
  const meta: Record<string, unknown> = {}
  applyRuntimeDisclosureMeta(meta, item)
  return { itemId: item.id, turnId: item.turnId, createdAt: itemCreatedAt(item), text: item.text ?? '', ...(Object.keys(meta).length > 0 ? { meta } : {}) }
}

function approvalBlockFromItem(item: CoreTurnItemJson, child?: CoreChildRuntimeMetadataJson): ChatBlock {
  const meta: Record<string, unknown> = {}
  applyRuntimeDisclosureMeta(meta, item, child)
  const source = optionalApprovalText(item.source), lane = optionalApprovalText(item.lane)
  const reason = optionalApprovalText(item.reason), preview = optionalApprovalText(item.preview)
  const risk = optionalApprovalRisk(item.risk), expiresAt = optionalApprovalExpiry(item.expiresAt)
  const status = item.status === 'allowed' || item.status === 'denied' || item.status === 'expired' || item.status === 'cancelled'
    ? item.status : item.status === 'failed' ? 'error' : 'pending'
  return {
    kind: 'approval', id: item.id, createdAt: itemCreatedAt(item), approvalId: item.approvalId ?? item.id,
    summary: item.summary?.trim() || 'Approval required', toolName: item.toolName, status,
    ...(risk ? { risk } : {}), ...(expiresAt ? { expiresAt } : {}), ...(source ? { source } : {}),
    ...(lane ? { lane } : {}), ...(reason ? { reason } : {}), ...(preview ? { preview } : {}),
    ...(Object.keys(meta).length > 0 ? { meta } : {})
  }
}

function userInputAttachmentsFromItem(item: CoreTurnItemJson): Array<{ id: string; attachmentIds: string[]; label: string }> | undefined {
  const documentIds = new Set((item.questions ?? []).filter((q) => q.kind === 'documents').map((q) => q.id))
  if (documentIds.size === 0) return undefined
  const out: Array<{ id: string; attachmentIds: string[]; label: string }> = []
  for (const answer of item.answers ?? []) {
    if (!documentIds.has(answer.id)) continue
    let attachmentIds: string[] = []
    try {
      const parsed: unknown = JSON.parse(answer.value)
      if (Array.isArray(parsed)) attachmentIds = parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    } catch { /* legacy non-JSON answer */ }
    if (attachmentIds.length > 0) out.push({ id: answer.id, attachmentIds, label: answer.label })
  }
  return out.length > 0 ? out : undefined
}

function userInputBlockFromItem(item: CoreTurnItemJson): ChatBlock {
  const attachments = userInputAttachmentsFromItem(item)
  const skipped = Array.isArray(item.skipped) ? item.skipped.filter((id): id is string => typeof id === 'string' && id.trim().length > 0) : []
  const meta: Record<string, unknown> = { ...(attachments ? { attachments } : {}), ...(skipped.length > 0 ? { skipped } : {}) }
  return {
    kind: 'user_input', id: item.id, createdAt: itemCreatedAt(item), requestId: item.inputId ?? item.id,
    questions: questionsFromCore(item.questions, item.prompt, item.inputId ?? item.id),
    status: item.status === 'failed' ? 'error' : item.status === 'completed' ? 'submitted' : 'pending',
    ...(Object.keys(meta).length > 0 ? { meta } : {})
  }
}

function reviewTargetFromCore(target: CoreReviewTargetJson | undefined): ReviewTarget | undefined {
  if (!target || typeof target.kind !== 'string') return undefined
  if (target.kind === 'uncommittedChanges') return { kind: 'uncommittedChanges' }
  if (target.kind === 'baseBranch') return target.branch?.trim() ? { kind: 'baseBranch', branch: target.branch } : undefined
  if (target.kind === 'commit') return target.sha?.trim() ? { kind: 'commit', sha: target.sha } : undefined
  if (target.kind === 'custom') return target.instructions?.trim() ? { kind: 'custom', instructions: target.instructions } : undefined
  return undefined
}

function reviewOutputFromCore(output: unknown): ReviewOutput | undefined {
  if (!output || typeof output !== 'object') return undefined
  const raw = output as Partial<CoreReviewOutputJson>
  if (!Array.isArray(raw.findings) || (raw.overallCorrectness !== 'patch is correct' && raw.overallCorrectness !== 'patch is incorrect')
    || typeof raw.overallExplanation !== 'string' || typeof raw.overallConfidenceScore !== 'number') return undefined
  return {
    findings: raw.findings.map((f) => ({
      title: f.title, body: f.body, confidenceScore: f.confidenceScore, priority: f.priority,
      codeLocation: { absoluteFilePath: f.codeLocation.absoluteFilePath, lineRange: { start: f.codeLocation.lineRange.start, end: f.codeLocation.lineRange.end } }
    })),
    overallCorrectness: raw.overallCorrectness, overallExplanation: raw.overallExplanation, overallConfidenceScore: raw.overallConfidenceScore
  }
}

export function reviewBlockFromItem(item: CoreTurnItemJson): ReviewBlock {
  const status: ReviewEventPayload['status'] = item.status === 'pending' || item.status === 'running'
    ? 'running' : item.status === 'failed' || item.status === 'aborted' ? 'error' : 'success'
  return {
    kind: 'review', id: item.id, createdAt: itemCreatedAt(item),
    title: item.title?.trim() || 'Code review', status,
    target: reviewTargetFromCore(item.target), reviewText: item.reviewText, output: reviewOutputFromCore(item.output)
  }
}

export function errorSeverity(
  explicit: CoreTurnItemJson['severity'] | CoreRuntimeEventJson['severity'],
  code?: string
): 'info' | 'warning' | 'error' {
  if (explicit === 'info' || explicit === 'warning' || explicit === 'error') return explicit
  if (code === 'tool_catalog_changed' || code === 'tool_storm_suppressed') return 'info'
  return code !== undefined && SELF_CORRECTABLE_TOOL_ERROR_CODES.has(code) ? 'warning' : 'error'
}

function runtimeErrorDetail(message: string, code?: string, details?: unknown): string | undefined {
  const parts: string[] = []
  if (code) parts.push(`Code: ${code}`)
  if (message.trim()) parts.push(`Message:\n${redactSecretText(message)}`)
  if (details !== undefined) {
    try { parts.push(`Details:\n${JSON.stringify(redactSecrets(details), null, 2)}`) }
    catch { parts.push(`Details:\n${redactSecretText(String(details))}`) }
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined
}

export function chatBlockFromItem(item: CoreTurnItemJson, child?: CoreChildRuntimeMetadataJson): ChatBlock | null {
  switch (item.kind) {
    case 'user_message': {
      const meta: Record<string, unknown> = {}
      applyRuntimeDisclosureMeta(meta, item)
      return { kind: 'user', id: item.id, createdAt: itemCreatedAt(item), text: item.text ?? '', ...(Object.keys(meta).length > 0 ? { meta } : {}) }
    }
    case 'assistant_text': return item.text?.trim() ? { kind: 'assistant', id: item.id, createdAt: itemCreatedAt(item), text: item.text } : null
    case 'assistant_reasoning': return item.text?.trim() ? { kind: 'reasoning', id: item.id, createdAt: itemCreatedAt(item), text: item.text } : null
    case 'tool_call':
    case 'tool_result': return toolBlockFromItem(item, child)
    case 'approval': return approvalBlockFromItem(item, child)
    case 'user_input': return userInputBlockFromItem(item)
    case 'compaction':
      return {
        kind: 'compaction', id: item.id, createdAt: itemCreatedAt(item), summary: item.summary?.trim() || 'Context compacted',
        status: item.status === 'failed' ? 'error' : 'success', messagesBefore: item.replacedTokens, detail: item.pinnedConstraints?.join('\n')
      }
    case 'review': return reviewBlockFromItem(item)
    case 'error': {
      const message = item.message ?? 'Runtime error'
      const redacted = redactSecretText(message)
      const transport = classifyTransportError(redacted)
      const effectiveCode = item.code || transport?.code
      const detail = runtimeErrorDetail(message, effectiveCode, item.details)
      return {
        kind: 'system', id: item.id, createdAt: itemCreatedAt(item), text: transport ? transport.message : redacted,
        ...(effectiveCode ? { code: effectiveCode } : {}), ...(detail ? { detail } : {}), severity: errorSeverity(item.severity, effectiveCode)
      }
    }
    default: return null
  }
}
