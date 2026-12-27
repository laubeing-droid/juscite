/**
 * Pure functions & constants for contract-reviews.js:
 * profiles, sorting, strategy normalization, target input commits, sectioning/merging,
 * paragraph spans, staleness checks, and counterparty triage parsing.
 */
import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { invalid } from '../shared.js'
import { businessRequest } from '../../leads.js'

export const REVIEW_PROFILES = [
  'nda-review', 'bpo-agreement-review', 'commercial-lease-review', 'credit-agreement-review',
  'employment-agreement-review', 'guarantee-agreement-review', 'shareholder-agreement-review',
  'issues-list-draft', 'contract-risk-review', 'contract-clause-checklist',
  'claude-commercial-review-router', 'claude-commercial-nda-triage', 'claude-commercial-vendor-review',
  'claude-commercial-saas-overlay', 'claude-privacy-dpa-review', 'msa-review', 'dpa-review', 'design-partner-review',
]
export const ISSUE_PRIORITY = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 }
export const ISSUE_RATING = { critical: '阻断（须签署前解决）', high: '高（须谈判）', medium: '中（可控关切）', low: '低（仅供参考）', unknown: '待核' }
const SEVERITY_RANK = { high: 3, medium: 2, low: 1, unknown: 0 }
const profileCache = new Map()

export const profileText = (key) => {
  const cached = profileCache.get(key)
  if (cached !== undefined) return cached
  const roots = []
  const injected = process.env.JUSCITE_SKILL_ROOTS
  if (injected) for (const part of injected.split(delimiter)) { const v = part.trim(); if (v) roots.push(v) }
  roots.push(process.env.JUSCITE_USER_SKILL_ROOT || join(homedir(), '.juscite', 'skills'))
  const packaged = join(dirname(process.execPath), 'resources', 'skills')
  if (existsSync(packaged)) roots.push(packaged)
  let dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  for (let round = 0; round < 8; round++) {
    const candidate = join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills')
    if (existsSync(candidate)) { roots.push(candidate); break }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  for (const root of roots) {
    const file = join(root, key, 'SKILL.md')
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8')
    profileCache.set(key, text)
    return text
  }
  return ''
}

export const sortFindings = (findings) => [...findings].sort((a, b) => {
  if ((a?.start ?? 0) !== (b?.start ?? 0)) return (a?.start ?? 0) - (b?.start ?? 0)
  const order = (SEVERITY_RANK[b?.severity] ?? 0) - (SEVERITY_RANK[a?.severity] ?? 0)
  return order !== 0 ? order : (a?.quote || '').length - (b?.quote || '').length
})

export const normalizeContractStrategy = (value) => {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('合同审查策略格式无效')
  const result = {}
  if (value.reviewScale !== undefined) {
    if (['strict', 'balanced', 'fast'].includes(value.reviewScale)) result.reviewScale = value.reviewScale
    else { result.reviewScale = 'balanced'; result.reviewScaleRaw = String(value.reviewScale) }
  }
  if (value.ourPartyLabel !== undefined) {
    if (typeof value.ourPartyLabel !== 'string' || value.ourPartyLabel.length > 80) throw invalid('代表方设置无效（不超过80字符）')
    const label = value.ourPartyLabel.trim()
    if (label) result.ourPartyLabel = label
  }
  return result
}

export const commitReviewInputs = (existing, inputs, primaryIndex = 0) => {
  const prior = Array.isArray(existing) ? existing : [], list = Array.isArray(inputs) ? inputs : []
  if (list.length < 1 || list.length > 10) throw invalid('审核目标须为 1–10 份')
  if (!Number.isSafeInteger(primaryIndex) || primaryIndex < 0 || primaryIndex >= list.length) throw invalid('主文件索引须指向目标清单中的一项')
  if (list.filter((i) => i && i.role === 'target').length !== 1) throw invalid('目标文件须恰好一份（role=target），不能删除或重复主文件')
  if (list[primaryIndex]?.role !== 'target') throw invalid('主文件索引须指向主文件（role=target），不能指向参照文件')
  const clean = list.map((item) => {
    if (!item || !['target', 'reference'].includes(item.role)) throw invalid('文件角色只允许 target/reference')
    if (typeof item.documentId !== 'string' || !item.documentId.trim()) throw invalid('目标与参照文件须给出 documentId')
    if (!Number.isSafeInteger(item.revision) || item.revision < 1) throw invalid('目标与参照文件须给出创建时有效的 revision')
    if (item.label !== undefined && (typeof item.label !== 'string' || item.label.length > 120)) throw invalid('文件名标签须为不超过120字符的文本')
    return { role: item.role, documentId: item.documentId.trim(), revision: item.revision, ...(typeof item.label === 'string' && item.label.trim() ? { label: item.label.trim() } : {}) }
  })
  const seen = new Set()
  for (const item of clean) { if (seen.has(item.documentId)) throw invalid('同一文件不可重复加入（参照不可与主文件同一份）'); seen.add(item.documentId) }
  const kept = prior.filter((i) => i && typeof i.documentId === 'string' && seen.has(i.documentId)).map((i) => i.documentId)
  const added = clean.filter((i) => !prior.some((r) => r && r.documentId === i.documentId)).map((i) => i.documentId)
  return [...kept, ...added].map((id) => clean.find((i) => i.documentId === id))
}

export const splitIntoSections = (text, maxChars) => {
  if (typeof text !== 'string' || !Number.isSafeInteger(maxChars) || maxChars < 1) throw new Error('splitIntoSections 须给出字符串与正整数 maxChars')
  if (text.length <= maxChars) return [text]
  const lines = text.split('\n'), sections = []
  let current = ''
  const flush = () => { if (current) { sections.push(current); current = '' } }
  lines.forEach((paragraph, index) => {
    const more = index < lines.length - 1, need = paragraph.length + (more ? 1 : 0)
    if (need > maxChars) {
      flush()
      for (let offset = 0; offset < paragraph.length; offset += maxChars) sections.push(paragraph.slice(offset, offset + maxChars))
      if (more) current = '\n'
      return
    }
    if (current.length + need > maxChars) flush()
    current += paragraph + (more ? '\n' : '')
  })
  flush()
  return sections.length ? sections : [text.slice(0, maxChars)]
}

export const mergeReviews = (parts) => {
  const issues = [], seen = new Map(), coverage = [], errors = []
  for (const part of Array.isArray(parts) ? parts : []) {
    if (part?.coverage !== undefined) coverage.push(part.coverage)
    if (Array.isArray(part?.errors)) errors.push(...part.errors)
    else if (typeof part?.error === 'string' && part.error) errors.push(part.error)
    for (const issue of Array.isArray(part?.issues) ? part.issues : []) {
      const prior = issue && typeof issue.id === 'string' ? seen.get(issue.id) : undefined
      if (!prior) { if (issue && typeof issue.id === 'string') seen.set(issue.id, issue); issues.push(issue); continue }
      for (const [key, value] of Object.entries(issue)) if (prior[key] === undefined && key !== 'severity') prior[key] = value
      if ((SEVERITY_RANK[issue.severity] ?? 0) > (SEVERITY_RANK[prior.severity] ?? 0)) prior.severity = issue.severity
    }
  }
  return { issues, coverage, errors }
}

const paragraphNumberAt = (text, pos) => {
  let count = 1
  const limit = Math.min(pos, text.length)
  for (let i = 0; i < limit; i++) if (text[i] === '\n') count++
  return count
}

export const paragraphSpanOf = (text, start, end) => {
  const first = paragraphNumberAt(text, start), last = end > start ? paragraphNumberAt(text, end - 1) : first
  return first === last ? `第 ${first} 自然段` : `第 ${first}–${last} 自然段`
}

export const paragraphRange = (text, span) => {
  const match = /^第 (\d+)(?:–(\d+))? 自然段$/.exec(String(span ?? ''))
  if (!match) return null
  const first = Number(match[1]), last = match[2] ? Number(match[2]) : first
  if (first < 1 || last < first) return null
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  if (last > starts.length) return null
  return { start: starts[first - 1], end: last < starts.length ? starts[last] : text.length }
}

export async function staleReasons(row, headers, signal) {
  const stale = [], strategy = JSON.parse(row.strategy_json || '{}')
  if (strategy.reviewScaleRaw) stale.push({ strategy: 'reviewScale', from: strategy.reviewScaleRaw, to: strategy.reviewScale || 'balanced' })
  if (strategy.stance0 && strategy.stance0 !== row.stance) stale.push({ strategy: 'stance', from: strategy.stance0, to: row.stance })
  if (!headers) return stale
  for (const item of JSON.parse(row.inputs_json || '[]')) {
    if (!item || typeof item.documentId !== 'string' || !item.documentId) continue
    let current
    try { current = (await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(item.documentId), undefined, headers, signal))?.document?.revision } catch { current = undefined }
    if (current === undefined || current === null) stale.push({ documentId: item.documentId, ...(item.label !== undefined ? { label: item.label } : {}), unknown: true })
    else if (Number(current) !== Number(item.revision)) stale.push({ documentId: item.documentId, ...(item.label !== undefined ? { label: item.label } : {}), from: item.revision, to: Number(current) })
  }
  return stale
}

export const TRIAGE_PROMPT = '你在代表审阅方对合同对手方的修订稿做 AI 分诊（我方常用立场见随附规则快照，如有）。对每一条变更各输出一个结论：无害或改善我方立场输出 "accept"；需要律师人工查看输出 "review"；不利于我方、单方偏向对方或触碰交易底线输出 "reject"。规则快照缺失、某条变更缺少上下文或无法判断时，一律输出 "review" 并在理由中写明缺什么，不得自动放行。每条理由控制在14个词以内。只输出一个 JSON 数组，每条变更一个对象，形如 [{"changeId":"C-001","verdict":"accept","reason":"简短理由"}]；除该数组外不要输出任何内容。'

export const parseVerdicts = (text, changeIds) => {
  const stripped = String(text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  const start = stripped.indexOf('['), end = stripped.lastIndexOf(']')
  if (start < 0 || end <= start) return null
  let array
  try { array = JSON.parse(stripped.slice(start, end + 1)) } catch { return null }
  if (!Array.isArray(array)) return null
  const ids = (Array.isArray(changeIds) ? changeIds : []).map(String), byId = new Map(), conflicts = []
  for (const item of array) {
    const id = item && typeof item.changeId === 'string' ? item.changeId : '', verdict = item && item.verdict, reason = item && typeof item.reason === 'string' ? item.reason.trim() : ''
    if (!ids.includes(id) || /^\d+$/.test(id) || !['accept', 'review', 'reject'].includes(verdict) || !reason) continue
    if (byId.has(id)) { conflicts.push(id); continue }
    byId.set(id, { changeId: id, verdict, reason })
  }
  const missing = ids.filter((id) => !byId.has(id))
  const verdicts = [...byId.values(), ...missing.map((id) => ({ changeId: id, verdict: 'review', reason: '模型结果未覆盖该变更，按待审补录', inferred: true }))]
  return { verdicts, conflicts, missing }
}

export const triageDigest = (changes, rulesSnapshot) => 'triage:' + createHash('sha256').update(JSON.stringify({
  changes: (Array.isArray(changes) ? changes : []).map((i) => ({ changeId: i?.changeId ?? '', documentId: i?.documentId ?? '', baseRevision: i?.baseRevision ?? '', author: i?.author ?? '', type: i?.type ?? '', before: i?.before ?? '', after: i?.after ?? '', scope: i?.scope ?? '' })),
  rulesSnapshot: String(rulesSnapshot ?? ''),
})).digest('hex').slice(0, 24)
