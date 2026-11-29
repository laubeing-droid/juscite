/**
 * #152 U3 产物索引（净室；WB artifact-index 同款形状，只取结构）。
 *
 * 来源=既有 EventBus 工具事件落账（ChatBlock[]）——工具卡带 filePath 的
 * 交付物按业务域归类浮出为产物卡；不开第二注册面（DSH 铁律 1）。
 * 四个业务域各至少一张卡（计算 legal-calc／图表 viz／文书 docs 导出／
 * 巡检 butler 报告），其余文件交付物按 evidence/other 兜底。
 */

import type { ChatBlock, ToolBlock } from '../agent/types'

export type ArtifactDomain = 'calc' | 'viz' | 'doc' | 'patrol' | 'evidence' | 'other'

export interface ArtifactEntry {
  id: string
  domain: ArtifactDomain
  /** 卡片主标题：工具摘要或文件名。 */
  title: string
  /** 工作区相对路径（预览/下载走既有文件链）。 */
  filePath: string
  /** 产物来源会话（回到原任务用）。 */
  threadId: string
  createdAt: string
}

const DOMAIN_BY_TOOL_HINT: ReadonlyArray<{ pattern: RegExp; domain: ArtifactDomain }> = [
  { pattern: /legal[_-]?calc|calc[_-]?interest|利息|计算/i, domain: 'calc' },
  { pattern: /viz|chart|图表|关系图|timeline|render_chart/i, domain: 'viz' },
  { pattern: /docs|doc_export|template_render|文书|export.*docx|export.*pdf/i, domain: 'doc' },
  { pattern: /butler|patrol|巡检/i, domain: 'patrol' },
  { pattern: /evidence|证据|清单/i, domain: 'evidence' }
]

export function classifyArtifactDomain(toolSummary: string, toolKind?: string, filePath?: string): ArtifactDomain {
  const haystack = `${toolSummary ?? ''} ${toolKind ?? ''} ${filePath ?? ''}`
  for (const hint of DOMAIN_BY_TOOL_HINT) {
    if (hint.pattern.test(haystack)) return hint.domain
  }
  return 'other'
}

function isDeliverablePath(filePath: string): boolean {
  // 埋点产物须是可定位文件（扩展名粗过滤：排除明显过程件）。
  const normalized = filePath.replaceAll('\\', '/')
  const base = normalized.split('/').filter(Boolean).pop() ?? ''
  if (!/\.[a-z][a-z0-9]{0,9}$/i.test(base)) return false
  if (/^(?:events|metadata)\.jsonl$/i.test(base)) return false
  if (/(?:^|[/\\])(?:scratch|tmp|temp)[/\\]/i.test(normalized)) return false
  return true
}

function fromToolBlock(block: ToolBlock, threadId: string): ArtifactEntry | null {
  const filePath = typeof block.filePath === 'string' ? block.filePath.trim() : ''
  if (!filePath || !isDeliverablePath(filePath)) return null
  const domain = classifyArtifactDomain(block.summary ?? '', block.toolKind, filePath)
  const base = filePath.replaceAll('\\', '/').split('/').filter(Boolean).pop() ?? filePath
  return {
    id: `artifact_${block.id}`,
    domain,
    title: (block.summary ?? '').trim() || base,
    filePath,
    threadId,
    createdAt: block.createdAt ?? new Date().toISOString()
  }
}

/** 从线程 blocks 推导产物索引（新→旧：按 createdAt 倒序；跨线程去重同域同路径）。 */
export function deriveArtifacts(
  entriesByThread: ReadonlyArray<{ threadId: string; blocks: ChatBlock[] }>
): ArtifactEntry[] {
  const seen = new Set<string>()
  const entries: ArtifactEntry[] = []
  for (const { threadId, blocks } of entriesByThread) {
    for (const block of blocks) {
      if (block.kind !== 'tool') continue
      const entry = fromToolBlock(block, threadId)
      if (!entry) continue
      const dedupeKey = `${entry.filePath}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      entries.push(entry)
    }
  }
  return entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

// ———— 会话内跨线程产物登记面（U3「artifact-index 模块」；纯内存，重启清零） ————
// 工具交付物经既有 EventBus 事件落账为 ChatBlock；用户打开过的线程其产物登记
// 进索引（按工作区作用域），产物栏可跨线程列出并「回到原任务」。

interface RegisteredArtifact extends ArtifactEntry {
  workspaceKey: string
}

const registeredArtifacts = new Map<string, RegisteredArtifact>()

/** 登记一个线程当前 blocks 的产物（幂等：同线程重复登记覆盖同 id 项）。 */
export function registerThreadArtifacts(threadId: string, workspaceKey: string, blocks: ChatBlock[]): void {
  if (!threadId) return
  for (const block of blocks) {
    if (block.kind !== 'tool') continue
    const entry = fromToolBlock(block, threadId)
    if (!entry) continue
    registeredArtifacts.set(entry.id, { ...entry, workspaceKey: normalizeKey(workspaceKey) })
  }
}

function normalizeKey(root: string): string {
  return root.replaceAll('\\', '/').replace(/\/+$/, '').trim().toLowerCase()
}

/** 列出工作区产物索引（新→旧）。 */
export function listWorkspaceArtifacts(workspaceKey: string): ArtifactEntry[] {
  const key = normalizeKey(workspaceKey)
  return [...registeredArtifacts.values()]
    .filter((entry) => entry.workspaceKey === key)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

export const ARTIFACT_DOMAIN_LABELS: Record<ArtifactDomain, string> = {
  calc: '计算报告',
  viz: '图表',
  doc: '文书',
  patrol: '巡检报告',
  evidence: '证据清单',
  other: '其他产物'
}
