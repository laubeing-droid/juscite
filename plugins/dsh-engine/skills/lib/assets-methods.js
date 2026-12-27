/**
 * Method entry library (P05-W20), case-type skill map (P04-W13), and distill schema checks (P12-W06).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import methodology from '../upstream/defense-templates/methodology.json' with { type: 'json' }
import { parseSkillDistillCandidate, overlapRatio as distillOverlapRatio } from '../upstream/distill-checks/distill-checks.js'

const METHOD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/i

function methodError(message, code, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

function normalizeMethodDir(options = {}) {
  const base = typeof options.rootDir === 'string' && options.rootDir.trim()
    ? resolve(options.rootDir.trim())
    : resolve(import.meta.dirname, '..', '.method-entries-empty')
  return join(base, 'method-entries')
}

function readImportedMethodEntries(dir) {
  if (!existsSync(dir)) return []
  const items = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const meta = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (meta && typeof meta.id === 'string') {
        const mdPath = join(dir, `${meta.id}.md`)
        const content = existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : ''
        items.push({ ...meta, content, imported: true, plaintextReviewed: Boolean(meta.plaintextReviewed), legalVerified: false })
      }
    } catch { /* skip corrupt metadata */ }
  }
  return items
}

function builtinMethodEntries() {
  return (Array.isArray(methodology) ? methodology : []).map((m) => ({
    id: String(m.id || m.skill_id),
    skillId: String(m.skill_id || m.id),
    name: String(m.name || m.id),
    description: String(m.description || ''),
    tags: [String(m.法域 || ''), String(m.适用对象 || '')].filter(Boolean),
    source: m.source ? `${m.source.archive}/${m.source.file}` : 'defense_tpl/methodology.json',
    imported: false,
    plaintextReviewed: false,
    legalVerified: false,
    content: [m.法域, m.适用对象 ? `适用：${m.适用对象}` : '', ...(Array.isArray(m.steps) ? m.steps : [])].filter(Boolean).join('\n'),
  }))
}

export function searchMethodEntries(query = '', options = {}) {
  const q = String(query ?? '').trim().toLocaleLowerCase()
  const includeBuiltins = options.includeBuiltins !== false
  const imported = readImportedMethodEntries(normalizeMethodDir(options))
  const pool = includeBuiltins ? [...imported, ...builtinMethodEntries()] : imported
  const items = q
    ? pool.filter((it) => [it.id, it.name, it.description, ...(it.tags || []), it.source, it.content || ''].join(' ').toLocaleLowerCase().includes(q))
    : pool
  return { ok: true, items, total: items.length, empty: items.length === 0, legalVerified: false }
}

export function readMethodEntry(id, options = {}) {
  const entryId = String(id ?? '').trim()
  if (!METHOD_ID_RE.test(entryId)) throw methodError(`方法条目 ID 非法或越界：${entryId}`, 'invalid_method_id', 400)
  const dir = normalizeMethodDir(options)
  const metaPath = resolve(dir, `${entryId}.json`)
  const mdPath = resolve(dir, `${entryId}.md`)
  if (metaPath.startsWith(resolve(dir) + sep) && existsSync(metaPath)) {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
    const content = mdPath.startsWith(resolve(dir) + sep) && existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : ''
    return { ok: true, entry: { ...meta, content, imported: true, legalVerified: false } }
  }
  const builtin = builtinMethodEntries().find((m) => m.id === entryId || m.skillId === entryId)
  if (builtin) return { ok: true, entry: builtin }
  throw methodError(`方法条目不存在：${entryId}`, 'method_entry_not_found', 404)
}

export function importMethodEntry(input = {}, options = {}) {
  const entryId = String(input.id ?? '').trim()
  const name = String(input.name ?? '').trim()
  const content = String(input.content ?? '')
  if (!METHOD_ID_RE.test(entryId)) throw methodError(`方法条目 ID 非法：${entryId}`, 'invalid_method_id', 400)
  if (!name) throw methodError('方法条目名称不能为空', 'invalid_method_name', 400)
  const dir = normalizeMethodDir(options)
  mkdirSync(dir, { recursive: true })
  const metaPath = resolve(dir, `${entryId}.json`)
  const mdPath = resolve(dir, `${entryId}.md`)
  if (!metaPath.startsWith(resolve(dir) + sep) || !mdPath.startsWith(resolve(dir) + sep)) throw methodError('方法条目路径越界', 'invalid_method_id', 400)
  const existing = readImportedMethodEntries(dir)
  if ((existsSync(metaPath) || existing.find((it) => it.name === name && it.id !== entryId)) && input.confirmOverwrite !== true) {
    throw methodError(`存在同名或同 ID 方法条目（${name}），须显式确认覆盖（confirmOverwrite: true）`, 'duplicate_method_entry', 409)
  }
  const tags = Array.isArray(input.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean) : []
  const meta = {
    id: entryId, name, description: String(input.description ?? '').trim(), tags,
    source: String(input.source ?? 'user-import').trim() || 'user-import',
    plaintextReviewed: Boolean(input.plaintextReviewed), legalVerified: false, updatedAt: new Date().toISOString(),
  }
  writeFileSync(mdPath, content, 'utf8')
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8')
  return { ok: true, entry: { ...meta, content, imported: true } }
}

export function removeMethodEntry(id, options = {}) {
  const entryId = String(id ?? '').trim()
  if (!METHOD_ID_RE.test(entryId)) throw methodError(`方法条目 ID 非法：${entryId}`, 'invalid_method_id', 400)
  const dir = normalizeMethodDir(options)
  const metaPath = resolve(dir, `${entryId}.json`)
  const mdPath = resolve(dir, `${entryId}.md`)
  let removed = false
  if (metaPath.startsWith(resolve(dir) + sep) && existsSync(metaPath)) { rmSync(metaPath); removed = true }
  if (mdPath.startsWith(resolve(dir) + sep) && existsSync(mdPath)) { rmSync(mdPath); removed = true }
  return { ok: true, id: entryId, removed, memoryTouched: false, caseDataTouched: false }
}

export const CASE_TYPE_SKILL_MAP = Object.freeze({
  '合同纠纷': Object.freeze(['legal-research', 'contract-risk-review', 'litigation-prep']),
  '劳动争议': Object.freeze(['legal-research', 'contract-domain-labor', 'litigation-prep']),
  '合规审查': Object.freeze(['legal-research', 'compliance-review', 'legal-risk-assessment']),
  '一般民事': Object.freeze(['legal-research', 'legal-case-analysis', 'evidence-evaluation', 'document-drafting']),
})

export function classifyCaseType(caseTypeOrPrompt = '') {
  const s = String(caseTypeOrPrompt ?? '').trim()
  if (!s) return ''
  const lower = s.toLowerCase()
  if (s.includes('合同') || lower.includes('contract')) return '合同纠纷'
  if (s.includes('劳动') || s.includes('解雇') || s.includes('辞退') || s.includes('手册') || s.includes('工时') || lower.includes('employment') || lower.includes('termination')) return '劳动争议'
  if (s.includes('合规') || s.includes('发布审查') || s.includes('营销') || s.includes('广告') || lower.includes('compliance') || lower.includes('launch review')) return '合规审查'
  if (s.includes('民事') || s.includes('咨询') || s.includes('起诉') || s.includes('纠纷')) return '一般民事'
  return ''
}

export function recommendedSkillsForCaseType(caseTypeOrPrompt, options = {}) {
  const map = options.map ?? CASE_TYPE_SKILL_MAP
  const direct = Object.prototype.hasOwnProperty.call(map, caseTypeOrPrompt) ? caseTypeOrPrompt : ''
  const classification = direct || classifyCaseType(caseTypeOrPrompt)
  const expected = classification && Array.isArray(map[classification]) ? [...map[classification]] : []
  if (!classification || expected.length === 0) {
    return { classification: classification || null, skills: [], missing: [], configured: false, installHint: '未配置该案型推荐技能，请手工选择已安装技能。' }
  }
  const hasFilter = options.installedIds != null
  const installed = hasFilter ? new Set([...options.installedIds].map(String)) : null
  const skills = [], missing = []
  for (const id of expected) {
    if (!hasFilter || installed.has(id)) skills.push(id)
    else missing.push(id)
  }
  return {
    classification, skills, missing, configured: true,
    installHint: missing.length > 0 ? `映射中以下技能未安装或已停用：${missing.join('、')}；请安装对应技能或手工选择替代方法（不静默缩减）。` : null,
  }
}

export const DISTILL_SCOPE_MAP = Object.freeze({
  agentL0: 'agent',
  documentGen: 'drafting',
  evidence: 'evidence',
  evidenceCatalog: 'evidence',
  caseQA: 'analysis',
  claimBasis: 'research',
  caseFramework: 'analysis',
  caseAnalysis: 'analysis',
  projectFile: 'workspace',
  crossExam: 'litigation',
})

export function validateDistillSchema(candidate) {
  const parsed = parseSkillDistillCandidate(candidate)
  if (!parsed.ok) return { ok: false, reason: parsed.reason, mappedCategory: null }
  const scope = parsed.candidate?.classification?.moduleScope
  return { ok: true, reviewOnly: parsed.reviewOnly, moduleScope: scope, mappedCategory: DISTILL_SCOPE_MAP[scope] || null, candidate: parsed.candidate }
}

const staleQueueState = new Map()
export function queueStaleCheck(assetId, version, { currentRevision } = {}) {
  const key = String(assetId || '')
  const recorded = staleQueueState.get(key)
  if (currentRevision !== undefined && version !== undefined && String(currentRevision) !== String(version)) {
    return { assetId: key, stale: true, reason: 'source_version_stale', startedVersion: version, currentRevision }
  }
  if (currentRevision !== undefined) staleQueueState.set(key, String(currentRevision))
  if (recorded && version !== undefined && recorded !== String(version)) {
    return { assetId: key, stale: true, reason: 'source_version_stale', startedVersion: version, currentRevision: recorded }
  }
  return { assetId: key, stale: false, reason: null, version: version ?? recorded ?? null }
}

export function overlapHint(candidateText, others = []) {
  const ratio = distillOverlapRatio(typeof candidateText === 'string' ? candidateText : JSON.stringify(candidateText || ''), others)
  return { hasOverlapHint: ratio > 0.6, ratio, privacyAuditPassed: false }
}
