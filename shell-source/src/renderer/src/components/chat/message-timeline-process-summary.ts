import type { ChatBlock } from '../../agent/types'

export type ProcessAttentionLevel = 'none' | 'action' | 'warning' | 'error'
type TranslateFn = (key: string, opts?: Record<string, unknown>) => string

export function getProcessAttentionLevel(block: ChatBlock): ProcessAttentionLevel {
  if (block.kind === 'tool' || block.kind === 'compaction') {
    return block.status === 'error' ? 'error' : 'none'
  }
  if (block.kind === 'approval') {
    if (block.status === 'error' || block.status === 'denied') return 'error'
    return block.status === 'pending' ? 'action' : 'none'
  }
  if (block.kind === 'user_input') {
    if (block.status === 'error') return 'error'
    return block.status === 'pending' ? 'action' : 'none'
  }
  if (block.kind === 'system') {
    if (block.severity === 'error') return 'error'
    if (block.severity === 'warning') return 'warning'
  }
  return 'none'
}

export function processBlockNeedsAttention(block: ChatBlock): boolean {
  return getProcessAttentionLevel(block) !== 'none'
}

function collectProcessStats(blocks: ChatBlock[], t: TranslateFn) {
  const stats = {
    fileCount: 0,
    commandCount: 0,
    toolCount: 0,
    approvalCount: 0,
    inputCount: 0,
    errorCount: 0,
    warningCount: 0,
    compactionStatus: ''
  }
  for (const block of blocks) {
    if (block.kind === 'compaction') {
      const key =
        block.status === 'running'
          ? 'compactionRunning'
          : block.status === 'error'
            ? 'compactionFailed'
            : block.auto === true
              ? 'compactionAutoCompleted'
              : 'compactionManualCompleted'
      stats.compactionStatus = t(key)
    }
    const attention = getProcessAttentionLevel(block)
    if (attention === 'error') stats.errorCount += 1
    if (attention === 'warning') stats.warningCount += 1
    if (block.kind === 'approval') { stats.approvalCount += 1; continue }
    if (block.kind === 'user_input') { stats.inputCount += 1; continue }
    if (block.kind !== 'tool') continue
    if (block.toolKind === 'file_change') stats.fileCount += 1
    else if (block.toolKind === 'command_execution') stats.commandCount += 1
    else stats.toolCount += 1
  }
  return stats
}

export function summarizeProcessBlocks(blocks: ChatBlock[], t: TranslateFn): string {
  const stats = collectProcessStats(blocks, t)
  const parts: string[] = []
  if (stats.compactionStatus) parts.push(stats.compactionStatus)
  if (blocks.length > 0) parts.push(t('processStepCount', { count: blocks.length }))
  const counters: [number, string, string][] = [
    [stats.fileCount, 'groupEditedFile', 'groupEditedFiles'],
    [stats.commandCount, 'groupRanCommand', 'groupRanCommands'],
    [stats.toolCount, 'groupUsedTool', 'groupUsedTools'],
    [stats.approvalCount, 'groupApproval', 'groupApprovals'],
    [stats.inputCount, 'groupInputRequest', 'groupInputRequests'],
    [stats.errorCount, 'groupError', 'groupErrors'],
    [stats.warningCount, 'groupWarning', 'groupWarnings']
  ]
  for (const [count, singleKey, pluralKey] of counters) {
    if (count > 0) parts.push(count === 1 ? t(singleKey) : t(pluralKey, { count }))
  }
  return parts.join(' · ') || t('processSteps', { count: blocks.length })
}

export function defaultWorkExpanded(processing = false, requiresAction = false): boolean {
  return processing || requiresAction
}
