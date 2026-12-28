import type { ChatBlock, ToolBlock } from '../../agent/types'
import { extractUnifiedDiffText } from '../../lib/diff-stats'
import { splitThink } from './message-timeline-turns'
import { formatToolTitle, isSelfCorrectableToolError } from './message-timeline-tools'
import { extractToolName } from './tool-summary'

export type TranslateFn = (key: string, opts?: Record<string, unknown>) => string

export type ProcessDetail =
  | { kind: 'none' }
  | { kind: 'reasoning'; text: string }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; text: string; isPatch: boolean; isError: boolean; filePath?: string }
  | { kind: 'approval' }
  | { kind: 'user_input' }
  | { kind: 'text'; text: string }

const BUILT_IN_TOOL_KEYS: Record<string, string> = {
  read: 'toolBuiltinRead',
  read_file: 'toolBuiltinRead',
  write: 'toolBuiltinWrite',
  write_file: 'toolBuiltinWrite',
  edit: 'toolBuiltinEdit',
  edit_file: 'toolBuiltinEdit',
  grep: 'toolBuiltinGrep',
  grep_files: 'toolBuiltinGrep',
  search_files: 'toolBuiltinGrep',
  find: 'toolBuiltinFind',
  ls: 'toolBuiltinLs',
  bash: 'toolBuiltinBash',
  shell: 'toolBuiltinBash'
}

const FILE_PATH_TOOLS = new Set(['read', 'read_file', 'write', 'write_file', 'edit', 'edit_file', 'ls'])
const SEARCH_TOOLS = new Set(['grep', 'grep_files', 'search_files', 'find'])

export function splitVerb(summary: string): { verb: string; rest: string } {
  const trimmed = summary.trim()
  if (!trimmed) return { verb: '', rest: '' }
  const space = trimmed.search(/\s/)
  if (space < 0) return { verb: trimmed, rest: '' }
  return { verb: trimmed.slice(0, space), rest: trimmed.slice(space + 1).trim() }
}

function extractQuotedField(text: string, field: string): string | undefined {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const attr = new RegExp(`${escaped}="([^"]+)"`, 'i').exec(text)
  if (attr?.[1]) return attr[1]
  const json = new RegExp(`"${escaped}"\\s*:\\s*"([^"]+)"`, 'i').exec(text)
  return json?.[1] || undefined
}

export function toolFilePath(block: ToolBlock): string | undefined {
  const sourceText = [block.summary, block.detail ?? ''].filter(Boolean).join('\n')
  return (
    block.filePath ||
    extractQuotedField(sourceText, 'path') ||
    extractQuotedField(sourceText, 'file_path') ||
    extractQuotedField(sourceText, 'file')
  )
}

function summarizeProcessText(text: string, max = 96): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  if (!oneLine) return ''
  if (oneLine.length <= max) return oneLine
  return `${oneLine.slice(0, max - 1).trimEnd()}…`
}

function humanizeToolName(name: string): string {
  const trimmed = name.trim().replace(/[_-]+/g, ' ')
  return trimmed ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1) : ''
}

function readMetaString(meta: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = meta?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function readMetaStringArray(meta: Record<string, unknown> | undefined, key: string): string[] {
  const value = meta?.[key]
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
}

export function readMetaSources(meta: Record<string, unknown> | undefined): Array<{ title?: string; url?: string }> {
  const value = meta?.sources
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const raw = entry as Record<string, unknown>
      const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : undefined
      const url = typeof raw.url === 'string' && raw.url.trim() ? raw.url.trim() : undefined
      return title || url ? { ...(title ? { title } : {}), ...(url ? { url } : {}) } : null
    })
    .filter((entry): entry is { title?: string; url?: string } => entry !== null)
}

export function summarizeToolBlock(block: ToolBlock, t: TranslateFn): string {
  const rawSummary = block.summary?.trim() ?? ''
  const toolName = extractToolName(rawSummary) || readMetaString(block.meta, 'toolName') || ''
  const builtInKey = BUILT_IN_TOOL_KEYS[toolName]
  const label = (builtInKey ? t(builtInKey) : undefined) || humanizeToolName(toolName) || formatToolTitle(block, t)
  const sourceText = [rawSummary, block.detail ?? ''].filter(Boolean).join('\n')
  const filePath = toolFilePath(block)
  const pattern =
    extractQuotedField(sourceText, 'pattern') ||
    extractQuotedField(sourceText, 'query') ||
    readMetaString(block.meta, 'pattern')
  const command = readMetaString(block.meta, 'command')

  if (FILE_PATH_TOOLS.has(toolName) && filePath) return `${label} ${filePath}`
  if (SEARCH_TOOLS.has(toolName) && pattern) {
    return filePath ? `${label} ${pattern} · ${filePath}` : `${label} ${pattern}`
  }
  if (command && block.toolKind === 'command_execution') {
    return `${formatToolTitle(block, t)} ${summarizeProcessText(command, 72)}`
  }
  if (filePath) return `${label} ${filePath}`
  if (pattern) return `${label} ${pattern}`
  if (rawSummary) {
    const compact = toolName ? rawSummary.replace(/^([a-z0-9_-]+)\s*:\s*/i, '') : rawSummary
    const summary = summarizeProcessText(compact, 72)
    return summary ? `${label} ${summary}` : label
  }
  return label
}

function normalizeProcessText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

export function getProcessDetail(block: ChatBlock, summaryText?: string): ProcessDetail {
  if (block.kind === 'reasoning') {
    return block.text.trim() ? { kind: 'reasoning', text: block.text } : { kind: 'none' }
  }
  if (block.kind === 'assistant') {
    const split = splitThink(block.text)
    const text = split.content || split.think
    return text.trim() ? { kind: 'assistant', text } : { kind: 'none' }
  }
  if (block.kind === 'tool') {
    const detailText = block.detail?.trim() ?? ''
    if (!detailText) return { kind: 'none' }
    if (summaryText && normalizeProcessText(detailText) === normalizeProcessText(summaryText)) return { kind: 'none' }
    const isError = block.status === 'error' && !isSelfCorrectableToolError(block)
    const patchText =
      block.toolKind === 'file_change' && block.status !== 'error' ? extractUnifiedDiffText(detailText) : undefined
    return {
      kind: 'tool',
      text: patchText ?? block.detail!,
      isPatch: patchText !== undefined,
      isError,
      filePath: block.filePath
    }
  }
  if (block.kind === 'compaction') {
    const detailText = block.detail?.trim() ?? ''
    if (!detailText) return { kind: 'none' }
    if (summaryText && normalizeProcessText(detailText) === normalizeProcessText(summaryText)) return { kind: 'none' }
    return { kind: 'text', text: detailText }
  }
  if (block.kind === 'approval') return { kind: 'approval' }
  if (block.kind === 'user_input') return { kind: 'user_input' }
  if (block.kind === 'system' && block.text.trim()) {
    if (block.detail?.trim()) return { kind: 'text', text: block.detail }
    if (block.text.length <= 140) return { kind: 'none' }
    return { kind: 'text', text: block.text }
  }
  return { kind: 'none' }
}

export function describeProcessBlock(block: ChatBlock, t: TranslateFn): string {
  if (block.kind === 'reasoning') return t('thinkingLabel')
  if (block.kind === 'assistant') return t('processTextLabel')
  if (block.kind === 'tool') return summarizeToolBlock(block, t)
  if (block.kind === 'compaction') {
    if (block.status === 'running') return t('compactionRunning')
    if (block.status === 'error') return block.summary || t('compactionFailed')
    if (typeof block.messagesBefore === 'number' && typeof block.messagesAfter === 'number') {
      return t('compactionCompletedWithCounts', { before: block.messagesBefore, after: block.messagesAfter })
    }
    return block.auto === true ? t('compactionAutoCompleted') : t('compactionManualCompleted')
  }
  if (block.kind === 'approval') return block.summary || t('approvalTitle')
  if (block.kind === 'user_input') return t('userInputTitle')
  if (block.kind === 'system') return block.text
  return 'text' in block ? block.text : t('processed')
}
