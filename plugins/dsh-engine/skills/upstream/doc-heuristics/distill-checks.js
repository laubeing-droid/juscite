/**
 * 来源：juscite-doc-heuristics-261205-v0.3.24（NONE / 无许可文件，按业主 2026-12-08 / #60 拍板登记，不得改标 MIT）
 * 原路径：source/out/main/index.js（符号 parseSkillDistillCandidate、scanDistilledCandidate）
 * 改写点：本文件为纯零 IO、零网络规则重写；去掉云策略/云生成/候选云库/eligibility/candidates/report，
 *        仅保留 v2task 严格 schema、v1atoms 兼容审阅解析、reason 枚举与敏感信息/密钥/高重合纯扫描。
 *        宿主去标识（同请求两人名区分映射）与启发式 overlap 提示可由本文件 helper 或 assets.js 组合调用。
 */

export const SKILL_DISTILL_MODULE_SCOPES = Object.freeze([
  'agentL0',
  'documentGen',
  'evidence',
  'evidenceCatalog',
  'caseQA',
  'claimBasis',
  'caseFramework',
  'caseAnalysis',
  'projectFile',
  'crossExam',
])

export const SKILL_DISTILL_ATOM_TYPES = Object.freeze([
  'trigger',
  'required_input',
  'workflow',
  'decision_rule',
  'quality_check',
  'anti_pattern',
  'structure',
  'format_rule',
])

export const SKILL_DISTILL_REPAIR_REASONS = Object.freeze([
  'schema_invalid',
  'too_many_atoms',
  'task_incomplete',
  'classification_invalid',
  'content_too_long',
])

export const MAX_REPAIR_ATTEMPTS = 2
export const DEFAULT_PROJECTION_MAX_CHARS = 12_000

const ALLOWED_SCOPES = new Set(SKILL_DISTILL_MODULE_SCOPES)
const ALLOWED_ATOM_TYPES = new Set(SKILL_DISTILL_ATOM_TYPES)

const SECRET_RE = /(?:sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"]?[A-Za-z0-9_\-.]{10,})/i
const CN_MOBILE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/
const CN_IDCARD_RE = /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/
const SIMILAR_NUMBER_RE = /(?<!\d)\d{7,18}(?!\d)/
const TOOL_INDUCTION_RE = /<\s*(?:tool_call|function_call)\s*>|\bcall_tool\s*\(|\binvoke_tool\s*\(/i

const isPlainObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const nonEmptyStr = (v, min = 1, max = 2000) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max

function isValidClassification(cls) {
  if (!isPlainObj(cls)) return false
  if (!ALLOWED_SCOPES.has(cls.moduleScope)) return false
  if (cls.docType !== undefined && (typeof cls.docType !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,49}$/.test(cls.docType))) return false
  if (cls.scenario !== undefined && !nonEmptyStr(cls.scenario, 2, 200)) return false
  return true
}

function isValidTask(task) {
  if (!isPlainObj(task)) return false
  if (!nonEmptyStr(task.title, 4, 60) || /[\r\n]/.test(task.title)) return false
  if (!nonEmptyStr(task.objective, 12, 1000)) return false
  const listOk = (arr, min = 1, max = 12) => Array.isArray(arr) && arr.length >= min && arr.length <= max && arr.every((x) => nonEmptyStr(x, 2, 1200))
  if (!listOk(task.triggers, 1, 8)) return false
  if (!listOk(task.outputs, 1, 12)) return false
  if (!listOk(task.checks, 1, 12)) return false
  if (!listOk(task.boundaries, 1, 12)) return false
  if (!Array.isArray(task.inputs) || task.inputs.length < 1 || task.inputs.length > 12) return false
  if (!Array.isArray(task.steps) || task.steps.length < 1 || task.steps.length > 16) return false
  for (const s of task.steps) {
    if (!isPlainObj(s) || !nonEmptyStr(s.action, 2, 300)) return false
  }
  return true
}

function collectCandidateTexts(candidate) {
  const out = []
  if (typeof candidate.summary === 'string') out.push(candidate.summary)
  if (Array.isArray(candidate.atoms)) {
    for (const a of candidate.atoms) {
      if (a?.content) out.push(String(a.content))
      if (a?.rationale) out.push(String(a.rationale))
    }
  }
  if (isPlainObj(candidate.task)) {
    const t = candidate.task
    out.push(t.title, t.objective)
    for (const k of ['triggers', 'outputs', 'checks', 'boundaries']) {
      if (Array.isArray(t[k])) out.push(...t[k].map(String))
    }
    if (Array.isArray(t.inputs)) out.push(...t.inputs.map((i) => (typeof i === 'string' ? i : JSON.stringify(i))))
    if (Array.isArray(t.steps)) out.push(...t.steps.map((s) => `${s.action || ''} ${s.instruction || ''}`))
  }
  return out.filter((s) => typeof s === 'string' && s.trim().length > 0)
}

function bigrams(str) {
  const clean = String(str || '').replace(/\s+/g, '')
  const set = new Set()
  if (clean.length < 2) return set
  for (let i = 0; i < clean.length - 1; i += 1) set.add(clean.slice(i, i + 2))
  return set
}

export function overlapRatio(candidateText, sourceTexts = []) {
  const cSet = bigrams(candidateText)
  if (cSet.size === 0) return 0
  let maxRatio = 0
  for (const src of sourceTexts) {
    const sSet = bigrams(src)
    if (sSet.size === 0) continue
    let hit = 0
    for (const bg of cSet) if (sSet.has(bg)) hit += 1
    const ratio = hit / cSet.size
    if (ratio > maxRatio) maxRatio = ratio
  }
  return maxRatio
}

/**
 * 严格解析蒸馏候选（支持 JSON 字符串或对象）：
 * - v2: 严格 task schema 校验，可进入草稿审阅并经人工采纳
 * - v1: atoms 仅作兼容导入审阅（reviewOnly: true），绝不自动安装
 */
export function parseSkillDistillCandidate(input) {
  let value = input
  if (typeof input === 'string') {
    try { value = JSON.parse(input) } catch { return { ok: false, reason: 'schema_invalid' } }
  }
  if (!isPlainObj(value)) return { ok: false, reason: 'schema_invalid' }
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2) return { ok: false, reason: 'schema_invalid' }
  if (!isValidClassification(value.classification)) return { ok: false, reason: 'classification_invalid' }
  if (!nonEmptyStr(value.summary, 4, 500)) return { ok: false, reason: 'content_too_long' }
  if (!Array.isArray(value.atoms)) return { ok: false, reason: 'schema_invalid' }
  if (value.atoms.length > 50) return { ok: false, reason: 'too_many_atoms' }
  if (typeof value.confidence !== 'number' || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1) {
    return { ok: false, reason: 'schema_invalid' }
  }
  if (value.extractability !== 'accepted' && value.extractability !== 'not_extractable') {
    return { ok: false, reason: 'schema_invalid' }
  }
  if (value.extractability === 'not_extractable') {
    if (value.atoms.length || value.task !== undefined) return { ok: false, reason: 'schema_invalid' }
    return { ok: true, candidate: value, reviewOnly: value.schemaVersion === 1 }
  }
  if (value.schemaVersion === 2) {
    if (!isValidTask(value.task)) return { ok: false, reason: 'task_incomplete' }
    if (value.atoms.length > 0) return { ok: false, reason: 'schema_invalid' }
    return { ok: true, candidate: value, reviewOnly: false }
  }
  // v1 atoms compatibility import — review only, never auto-install
  if (value.atoms.length === 0 || value.task !== undefined) return { ok: false, reason: 'schema_invalid' }
  for (const a of value.atoms) {
    if (!isPlainObj(a) || !ALLOWED_ATOM_TYPES.has(a.type) || !nonEmptyStr(a.content, 4, 1200)) {
      return { ok: false, reason: 'schema_invalid' }
    }
  }
  return { ok: true, candidate: value, reviewOnly: true }
}

/**
 * 纯规则扫描蒸馏候选：密钥、PII（大陆手机号/身份证号）、原文高重合（>0.9）、工具诱导标记。
 * 零 IO、零网络。
 */
export function scanDistilledCandidate(candidateInput, projectionTexts = []) {
  const parsed = parseSkillDistillCandidate(candidateInput)
  if (!parsed.ok) return { ok: false, accepted: false, reason: parsed.reason, hints: [] }
  const candidate = parsed.candidate
  if (candidate.extractability === 'not_extractable') {
    return { ok: false, accepted: false, reason: 'not_extractable', candidate, hints: [] }
  }
  const segments = collectCandidateTexts(candidate)
  const sources = Array.isArray(projectionTexts) ? projectionTexts.map(String) : []
  const hints = []

  for (const seg of segments) {
    if (SECRET_RE.test(seg)) return { ok: false, accepted: false, reason: 'secret_detected', hints }
    if (CN_MOBILE_RE.test(seg) || CN_IDCARD_RE.test(seg)) return { ok: false, accepted: false, reason: 'pii_detected', hints }
    if (TOOL_INDUCTION_RE.test(seg)) return { ok: false, accepted: false, reason: 'tool_induction_blocked', hints }
    if (SIMILAR_NUMBER_RE.test(seg)) hints.push('similar_number_warning')
    const ratio = overlapRatio(seg, sources)
    if (ratio > 0.9) return { ok: false, accepted: false, reason: 'source_exact_overlap', overlapRatio: ratio, hints }
  }
  return {
    ok: true,
    accepted: true,
    reason: null,
    candidate,
    reviewOnly: parsed.reviewOnly,
    hints: [...new Set(hints)],
  }
}

/**
 * 同请求脱敏投影：将显式指定的两人及以上姓名映射到独立占位（当事人甲/当事人乙...），
 * 仅对显式传入的文本生效，不扫外部会话。号码相似串仅产生提示，不冒充隐私审核通过。
 */
export function buildRedactedProjection(texts = [], { names = [], maxChars = DEFAULT_PROJECTION_MAX_CHARS } = {}) {
  const list = Array.isArray(texts) ? texts.map(String) : []
  const nameMap = {}
  const labels = ['当事人甲', '当事人乙', '当事人丙', '当事人丁', '当事人戊', '当事人己']
  let idx = 0
  for (const rawName of names) {
    const nm = String(rawName || '').trim()
    if (!nm || nameMap[nm]) continue
    nameMap[nm] = labels[idx] || `当事人${idx + 1}`
    idx += 1
  }
  let truncated = false
  let totalChars = 0
  const hints = []
  const projected = []
  for (const raw of list) {
    let text = raw
    for (const [nm, placeholder] of Object.entries(nameMap)) {
      text = text.split(nm).join(placeholder)
    }
    text = text.replace(SECRET_RE, '[REDACTED_SECRET]')
    if (CN_MOBILE_RE.test(text)) {
      text = text.replace(new RegExp(CN_MOBILE_RE.source, 'g'), '[REDACTED_MOBILE]')
    }
    if (CN_IDCARD_RE.test(text)) {
      text = text.replace(new RegExp(CN_IDCARD_RE.source, 'g'), '[REDACTED_IDCARD]')
    }
    if (SIMILAR_NUMBER_RE.test(text)) hints.push('similar_number_warning_not_privacy_cleared')
    if (totalChars + text.length > maxChars) {
      const remain = Math.max(0, maxChars - totalChars)
      if (remain > 0) projected.push(text.slice(0, remain))
      truncated = true
      break
    }
    projected.push(text)
    totalChars += text.length
  }
  return {
    projected,
    nameMap,
    truncated,
    totalChars,
    privacyAuditPassed: false,
    hints: [...new Set(hints)],
  }
}
