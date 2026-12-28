import type { ChatBlock } from '../../agent/types'
import { blockHasPendingRuntimeWork } from './message-timeline-turns'
import { formatDuration, isSelfCorrectableToolError } from './message-timeline-tools'
import { describeProcessBlock, getProcessDetail, type TranslateFn } from './tl-proc-tool'

export type ProcessSection = {
  id: string
  kind: 'reasoning' | 'execution' | 'output'
  blocks: ChatBlock[]
}

export function groupProcessSections(blocks: ChatBlock[]): ProcessSection[] {
  const sections: ProcessSection[] = []
  for (const block of blocks) {
    const kind =
      block.kind === 'reasoning' ? 'reasoning' : block.kind === 'assistant' ? 'output' : 'execution'
    const last = sections[sections.length - 1]
    if (last && last.kind === kind) {
      last.blocks.push(block)
      continue
    }
    sections.push({ id: `${kind}-${block.id}`, kind, blocks: [block] })
  }
  return sections
}

export function getReasoningSectionText(section: ProcessSection): string {
  if (section.kind !== 'reasoning') return ''
  return section.blocks
    .filter((block): block is Extract<ChatBlock, { kind: 'reasoning' }> => block.kind === 'reasoning')
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join('\n\n')
}

export function sectionHasDetails(section: ProcessSection, t: TranslateFn): boolean {
  if (section.kind === 'reasoning') return getReasoningSectionText(section).length > 0
  if (section.kind === 'output') {
    return section.blocks.some((block) => getProcessDetail(block, describeProcessBlock(block, t)).kind === 'assistant')
  }
  if (section.blocks.length > 1) return true
  const [block] = section.blocks
  return block ? getProcessDetail(block, describeProcessBlock(block, t)).kind !== 'none' : false
}

export function isProcessSectionActive(section: ProcessSection, processing: boolean): boolean {
  if (!processing) return false
  if (section.kind === 'reasoning') return section.blocks.some((block) => block.id === 'live-reasoning')
  if (section.kind === 'output') return section.blocks.some((block) => block.id === 'live-assistant')
  return section.blocks.some((block) => block.id === 'live-assistant' || blockHasPendingRuntimeWork(block))
}

export function sectionNeedsImmediateAction(section: ProcessSection): boolean {
  return section.blocks.some(
    (block) =>
      (block.kind === 'approval' && block.status === 'pending') ||
      (block.kind === 'user_input' && block.status === 'pending')
  )
}

export function sectionHasError(section: ProcessSection): boolean {
  return section.blocks.some(
    (block) =>
      (block.kind === 'tool' && block.status === 'error' && !isSelfCorrectableToolError(block)) ||
      (block.kind === 'approval' && block.status === 'error') ||
      (block.kind === 'user_input' && block.status === 'error') ||
      (block.kind === 'system' && block.severity === 'error')
  )
}

export function processBlockIsRunningTool(block: ChatBlock, processing: boolean): boolean {
  return processing && block.kind === 'tool' && block.status === 'running'
}

export function processBlockIsAutoOpenPending(block: ChatBlock, processing: boolean): boolean {
  return (
    (processing && block.kind === 'compaction' && block.status === 'running') ||
    (block.kind === 'approval' && block.status === 'pending') ||
    (block.kind === 'user_input' && block.status === 'pending')
  )
}

export function processBlockIsActive(block: ChatBlock, processing: boolean): boolean {
  return (
    processBlockIsRunningTool(block, processing) ||
    processBlockIsAutoOpenPending(block, processing) ||
    (processing && block.kind === 'reasoning' && block.id === 'live-reasoning') ||
    (processing && block.kind === 'assistant' && block.id === 'live-assistant')
  )
}

export function processBlockHasError(block: ChatBlock): boolean {
  return (
    (block.kind === 'tool' && block.status === 'error' && !isSelfCorrectableToolError(block)) ||
    (block.kind === 'compaction' && block.status === 'error') ||
    (block.kind === 'approval' && block.status === 'error') ||
    (block.kind === 'user_input' && block.status === 'error') ||
    (block.kind === 'system' && block.severity === 'error')
  )
}

function summarizeExecutionSection(blocks: ChatBlock[], t: TranslateFn): string {
  let fileCount = 0
  let commandCount = 0
  let toolCount = 0
  let approvalCount = 0

  for (const block of blocks) {
    if (block.kind === 'approval') approvalCount += 1
    else if (block.kind === 'tool') {
      if (block.toolKind === 'file_change') fileCount += 1
      else if (block.toolKind === 'command_execution') commandCount += 1
      else toolCount += 1
    }
  }

  const parts: string[] = []
  if (fileCount > 0) parts.push(fileCount === 1 ? t('groupEditedFile') : t('groupEditedFiles', { count: fileCount }))
  if (commandCount > 0) {
    parts.push(commandCount === 1 ? t('groupRanCommand') : t('groupRanCommands', { count: commandCount }))
  }
  if (toolCount > 0) parts.push(toolCount === 1 ? t('groupUsedTool') : t('groupUsedTools', { count: toolCount }))
  if (approvalCount > 0) {
    parts.push(approvalCount === 1 ? t('groupApproval') : t('groupApprovals', { count: approvalCount }))
  }
  return parts.length > 0 ? parts.join(' · ') : t('processSteps', { count: blocks.length })
}

export function describeProcessSection(
  section: ProcessSection,
  t: TranslateFn,
  opts: { processing: boolean; reasoningDurationMs?: number; singleReasoningSection: boolean }
): string {
  if (section.kind === 'reasoning') {
    if (opts.processing && isProcessSectionActive(section, true)) return t('thinkingNow')
    if (opts.singleReasoningSection && typeof opts.reasoningDurationMs === 'number' && opts.reasoningDurationMs >= 1000) {
      return t('thoughtFor', { duration: formatDuration(opts.reasoningDurationMs) })
    }
    return section.blocks.length > 1 ? t('thoughtSteps', { count: section.blocks.length }) : t('thinkingLabel')
  }
  if (section.kind === 'output') return t('processTextLabel')
  if (section.blocks.length === 1) return describeProcessBlock(section.blocks[0], t)
  return summarizeExecutionSection(section.blocks, t)
}
