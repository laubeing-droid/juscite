import type { QuotedRef, ToolBlock } from './types'
import type { CoreChildRuntimeMetadataJson, CoreQuotedRefJson, CoreTurnItemJson } from './juscite-contract'
import { resolveCitationRefs } from '../lib/citation-content'

const FILE_PATH_KEYS = [
  'absolute_path', 'path', 'file_path', 'file', 'relative_path', 'target_path', 'destination_path'
] as const
const COMMAND_KEYS = ['command', 'cmd', 'script'] as const
const COMMAND_RESULT_META_KEYS = [
  'exit_code', 'session_id', 'status', 'pid', 'shell', 'cwd', 'started_at', 'finished_at', 'partial', 'stop_sent'
] as const
const TOOL_KIND_BY_NAME: ReadonlyMap<string, ToolBlock['toolKind']> = new Map([
  ['shell', 'command_execution'], ['bash', 'command_execution'], ['terminal', 'command_execution'],
  ['run_command', 'command_execution'], ['exec', 'command_execution'], ['read', 'tool_call'],
  ['write', 'file_change'], ['edit', 'file_change'], ['grep', 'tool_call'], ['find', 'tool_call'],
  ['ls', 'tool_call'], ['write_file', 'file_change'], ['read_file', 'tool_call'],
  ['edit_file', 'file_change'], ['apply_patch', 'file_change'], ['create_file', 'file_change'],
  ['create_plan', 'file_change']
])

export function itemCreatedAt(item: CoreTurnItemJson): string | undefined {
  return item.createdAt || item.finishedAt
}

function toolStatus(item: CoreTurnItemJson): ToolBlock['status'] {
  if (item.isError || item.status === 'failed' || item.status === 'aborted') return 'error'
  if (item.status === 'pending' || item.status === 'running') return 'running'
  return 'success'
}

function outputText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value == null) return ''
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}

function readableToolOutput(output: unknown): string {
  if (output == null) return ''
  if (typeof output !== 'object' || Array.isArray(output)) return outputText(output)
  const record = output as Record<string, unknown>
  if (typeof record.output === 'string' && 'exit_code' in record) {
    const body = record.output.trim()
    return body || (typeof record.error === 'string' && record.error.trim() ? record.error.trim() : '')
  }
  if (typeof record.error === 'string' && record.error.trim()) return record.error.trim()
  return outputText(output)
}

function toolBlockId(item: CoreTurnItemJson): string {
  return item.callId?.trim() ? `tool_${item.callId}` : item.id
}

function toolOutputErrorCode(item: CoreTurnItemJson): string | undefined {
  if (item.kind !== 'tool_result' || item.isError !== true || item.output == null) return undefined
  if (typeof item.output === 'object' && !Array.isArray(item.output)) {
    const code = (item.output as Record<string, unknown>).code
    if (typeof code === 'string' && code.trim()) return code.trim()
  }
  return typeof item.code === 'string' && item.code.trim() ? item.code.trim() : undefined
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const strings = value.filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
  return strings.length > 0 ? strings : undefined
}

function readStructuredString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function payloadFor(item: CoreTurnItemJson): Record<string, unknown> {
  if (item.kind === 'tool_result') {
    return item.output && typeof item.output === 'object' ? (item.output as Record<string, unknown>) : {}
  }
  return (item.arguments ?? {}) as Record<string, unknown>
}

function normalizeChildMetadata(child: CoreChildRuntimeMetadataJson | undefined): CoreChildRuntimeMetadataJson | undefined {
  if (!child?.childId || !child.parentThreadId || !child.parentTurnId) return undefined
  return {
    parentThreadId: child.parentThreadId, parentTurnId: child.parentTurnId, childId: child.childId,
    ...(child.childLabel ? { childLabel: child.childLabel } : {}),
    childStatus: child.childStatus, childSeq: child.childSeq
  }
}

function normalizeWebSources(value: unknown): Array<Record<string, string>> | undefined {
  if (!Array.isArray(value)) return undefined
  const sources = value
    .map((source) => {
      if (!source || typeof source !== 'object') return null
      const raw = source as Record<string, unknown>
      const normalized: Record<string, string> = {}
      for (const key of ['sourceId', 'url', 'title', 'retrievedAt'] as const) {
        const entry = raw[key]
        if (typeof entry === 'string' && entry.trim()) normalized[key] = entry.trim()
      }
      return Object.keys(normalized).length > 0 ? normalized : null
    })
    .filter((source): source is Record<string, string> => source !== null)
  return sources.length > 0 ? sources : undefined
}

function quotedRefsFromItem(item: CoreTurnItemJson): QuotedRef[] | undefined {
  if (!Array.isArray(item.quoted) || item.quoted.length === 0) return undefined
  const refs: QuotedRef[] = []
  for (const entry of item.quoted) {
    if (!entry || typeof entry !== 'object') continue
    const c = entry as Partial<CoreQuotedRefJson>
    const sourceThread = typeof c.sourceThread === 'string' ? c.sourceThread.trim() : ''
    const text = typeof c.text === 'string' ? c.text : ''
    if (!sourceThread || !text.trim() || typeof c.sourceSeq !== 'number' || c.sourceSeq < 1) continue
    const comment = typeof c.comment === 'string' && c.comment.trim() ? c.comment.trim() : undefined
    refs.push({ sourceThread, sourceSeq: c.sourceSeq, text, ...(comment ? { comment } : {}) })
  }
  return refs.length > 0 ? refs : undefined
}

export function applyRuntimeDisclosureMeta(
  meta: Record<string, unknown>,
  item: CoreTurnItemJson,
  child?: CoreChildRuntimeMetadataJson
): void {
  const attachmentIds = stringArray(item.attachmentIds)
  const activeSkillIds = stringArray(item.activeSkillIds)
  const injectedMemoryIds = stringArray(item.injectedMemoryIds)
  const normalizedChild = normalizeChildMetadata(child)
  const displayText = typeof item.displayText === 'string' ? item.displayText.trim() : ''
  if (displayText && displayText !== item.text?.trim()) meta.displayText = displayText
  if (attachmentIds) meta.attachmentIds = attachmentIds
  if (activeSkillIds) meta.activeSkillIds = activeSkillIds
  if (injectedMemoryIds) meta.injectedMemoryIds = injectedMemoryIds
  if (typeof item.skillInjectionBytes === 'number') meta.skillInjectionBytes = item.skillInjectionBytes
  if (normalizedChild) meta.child = normalizedChild
  const quoted = quotedRefsFromItem(item)
  if (quoted) meta.quoted = quoted
}

function applyCommandResultMeta(meta: Record<string, unknown>, item: CoreTurnItemJson): void {
  const payload = payloadFor(item)
  for (const key of COMMAND_RESULT_META_KEYS) {
    const value = payload[key]
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') meta[key] = value
  }
}

function inferToolPresentation(item: CoreTurnItemJson): { toolKind: ToolBlock['toolKind']; filePath?: string; command?: string } {
  const payload = payloadFor(item)
  const filePath = readStructuredString(payload, ...FILE_PATH_KEYS)
  const command = readStructuredString(payload, ...COMMAND_KEYS)
  if (item.toolKind === 'tool_call' || item.toolKind === 'command_execution' || item.toolKind === 'file_change') {
    return { toolKind: item.toolKind, ...(filePath ? { filePath } : {}), ...(command ? { command } : {}) }
  }
  const byName = TOOL_KIND_BY_NAME.get(item.toolName?.trim() ?? '')
  if (byName) return { toolKind: byName, ...(filePath ? { filePath } : {}), ...(command ? { command } : {}) }
  if (command) return { toolKind: 'command_execution', command }
  const hasExplicitDiff =
    (typeof payload.diffRef === 'string' && payload.diffRef.trim().length > 0) ||
    (typeof payload.diff === 'string' && payload.diff.trim().length > 0) ||
    (typeof payload.bytesChanged === 'number' && payload.bytesChanged > 0)
  if (filePath) return { toolKind: hasExplicitDiff ? 'file_change' : 'tool_call', filePath }
  return { toolKind: 'tool_call' }
}

function isPlanItem(item: CoreTurnItemJson): boolean {
  if (item.toolName === 'create_plan') return true
  if (item.kind !== 'tool_result' || !item.output || typeof item.output !== 'object') return false
  const c = item.output as Record<string, unknown>
  return typeof c.plan_id === 'string' && typeof c.relative_path === 'string'
    && typeof c.workspace_root === 'string' && (c.operation === 'draft' || c.operation === 'refine')
}

function extractPlanMetadata(item: CoreTurnItemJson): Record<string, unknown> | null {
  const source = item.kind === 'tool_result' ? item.output : item.arguments
  if (!source || typeof source !== 'object') return null
  const c = source as Record<string, unknown>
  const plan: Record<string, unknown> = {}
  for (const key of ['plan_id', 'workspace_root', 'relative_path', 'absolute_path', 'source_request', 'title', 'saved_at', 'content_hash']) {
    if (typeof c[key] === 'string') plan[key] = c[key]
  }
  if (c.operation === 'draft' || c.operation === 'refine') plan.operation = c.operation
  if (typeof c.byte_size === 'number') plan.byte_size = c.byte_size
  if (item.kind === 'tool_result' && item.isError) plan.error = typeof c.error === 'string' ? c.error : 'create_plan failed'
  return Object.keys(plan).length > 0 ? plan : null
}

function applyToolResultEnrichments(meta: Record<string, unknown>, item: CoreTurnItemJson): void {
  if (item.kind !== 'tool_result') return
  if (item.toolName === 'create_text_card' && item.output && typeof item.output === 'object' && !Array.isArray(item.output)) {
    const card = item.output as Record<string, unknown>
    if (typeof card.text === 'string' && card.text.trim()) {
      meta.textCard = {
        ...(typeof card.card_id === 'string' ? { cardId: card.card_id } : {}),
        ...(typeof card.title === 'string' && card.title.trim() ? { title: card.title.trim() } : {}),
        text: card.text
      }
    }
  }
  if (item.isError) return
  const trusted = item.toolName === 'cite_sources' || item.toolName === 'quote_back_check'
  let output: unknown = item.output
  if (typeof output === 'string' && trusted) {
    try { output = JSON.parse(output) }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; output = null }
  }
  if (output && typeof output === 'object') {
    const value = output as Record<string, unknown>
    if (item.toolName === 'cite_sources' && value.recorded === true) meta.citationProtocol = 'CITATIONS'
    const refs = resolveCitationRefs(value.refs ?? value.sources ?? value.citations, typeof value.caseId === 'string' ? value.caseId : undefined, trusted)
    if (refs.length) meta.refs = refs
  }
}

export function toolBlockFromItem(item: CoreTurnItemJson, child?: CoreChildRuntimeMetadataJson): ToolBlock {
  const detail = item.kind === 'tool_result' ? readableToolOutput(item.output) : outputText(item.arguments)
  const isPlan = isPlanItem(item)
  const summary = item.summary?.trim() || (isPlan ? 'Create plan' : null) || item.toolName?.trim() || (item.kind === 'tool_result' ? 'tool result' : 'tool')
  const meta: Record<string, unknown> = {
    sourceItemId: item.id,
    ...(item.callId ? { callId: item.callId } : {}),
    ...(item.toolName ? { toolName: item.toolName } : {})
  }
  applyToolResultEnrichments(meta, item)
  applyRuntimeDisclosureMeta(meta, item, child)
  const payload = payloadFor(item)
  const sources = normalizeWebSources(payload.sources) ?? normalizeWebSources(payload.citations)
  if (sources) meta.sources = sources
  const presentation = inferToolPresentation(item)
  if (presentation.command) meta.command = presentation.command
  if (presentation.toolKind === 'command_execution') applyCommandResultMeta(meta, item)
  if (isPlan) {
    const plan = extractPlanMetadata(item)
    if (plan) meta.plan = plan
  }
  const toolErrorCode = toolOutputErrorCode(item)
  return {
    kind: 'tool', id: toolBlockId(item), createdAt: itemCreatedAt(item), summary, status: toolStatus(item),
    toolKind: presentation.toolKind,
    ...(presentation.filePath ? { filePath: presentation.filePath } : {}),
    ...(detail ? { detail } : {}),
    ...(toolErrorCode ? { errorCode: toolErrorCode } : {}),
    meta
  }
}
