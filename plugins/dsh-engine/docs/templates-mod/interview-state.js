import { docsError, nowIso } from '../shared/utils.js'

export const LEARN_MAX_CHARS = 30_000

export function interviewError(message, status = 400, code = 'interview_error', extra = undefined) {
  const err = docsError(message, status, code)
  if (extra) err.extra = extra
  return err
}

export function normalizeFieldId(value) {
  return String(value ?? '').normalize('NFC').replace(/[{}]/g, '').toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, '')
}

const hasRequiredValue = (state, field) => {
  const v = state.collectedValues?.[field.id]
  return typeof v === 'string' && v.trim() !== ''
}
const hasOptionalValueOrSkip = (state, field) => Object.prototype.hasOwnProperty.call(state.collectedValues ?? {}, field.id)

export function getNextField(state) {
  const fields = Array.isArray(state?.fields) ? state.fields : []
  return fields.find((f) => f.required && !hasRequiredValue(state, f))
    ?? fields.find((f) => !f.required && !hasOptionalValueOrSkip(state, f)) ?? null
}

export function getMissingRequiredFields(state) {
  return (Array.isArray(state?.fields) ? state.fields : [])
    .filter((f) => f.required && !hasRequiredValue(state, f))
    .map((f) => ({ id: f.id, label: f.label || f.id }))
}

function currentIndexFor(state) {
  const field = getNextField(state)
  return field ? state.fields.findIndex((c) => c.id === field.id) : state.fields.length
}

export function buildFieldQuestion(field) {
  const label = field.label || field.id
  const options = Array.isArray(field.options) && field.options.length ? ` 选项：${field.options.join('、')}。` : ''
  const hint = String(field.type || '').toLowerCase() === 'date' ? '（例如 2026-01-01）' : ''
  return `请填写「${label}」${hint}${options}${field.required ? '（必填）' : '（可选，可输入 skip 跳过）'}`
}

export function getNextQuestion(state) {
  const field = getNextField(state)
  return field ? buildFieldQuestion(field) : null
}

export const isInterviewComplete = (state) => getNextField(state) === null

export function advanceInterview(state, fieldId, value) {
  const next = { ...state, collectedValues: { ...(state.collectedValues ?? {}), [fieldId]: value }, updatedAt: nowIso() }
  return { ...next, currentFieldIndex: currentIndexFor(next) }
}

export function applySkip(state) {
  const field = getNextField(state)
  if (!field) return { state, skipped: false, required: false, field: null }
  if (field.required) return { state, skipped: false, required: true, field }
  return { state: advanceInterview(state, field.id, ''), skipped: true, required: false, field }
}

export function extractFieldAnswer(state, message, options = {}) {
  const out = {}, fieldByName = new Map()
  for (const field of (Array.isArray(state?.fields) ? state.fields : [])) {
    for (const raw of [field.id, field.label || field.id, field.placeholder]) {
      if (!raw) continue
      const key = normalizeFieldId(raw)
      if (key) fieldByName.set(key, field)
    }
  }
  for (const line of String(message ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s*([^:=：]{1,100})\s*[:=：]\s*(.+?)\s*$/)
    if (!match) continue
    const field = fieldByName.get(normalizeFieldId(match[1]))
    if (field) out[field.id] = match[2].trim()
  }
  const trimmed = String(message ?? '').trim()
  if (Object.keys(out).length === 0 && options.allowCurrentFieldFallback !== false && trimmed) {
    const field = getNextField(state)
    if (field) out[field.id] = trimmed
  }
  return out
}

export function normalizeFields(rawFields) {
  if (!Array.isArray(rawFields)) throw interviewError('fields 必须是数组', 400, 'fields_must_be_array')
  const seen = new Set()
  return rawFields.map((raw, idx) => {
    if (!raw || typeof raw !== 'object') throw interviewError(`fields[${idx}] 必须是对象`, 400, 'invalid_field')
    const label = String(raw.label ?? raw.name ?? raw.id ?? `字段${idx + 1}`).trim()
    let id = normalizeFieldId(raw.id ?? raw.name ?? label) || `field_${idx + 1}`
    if (seen.has(id)) {
      let s = 2
      while (seen.has(`${id}_${s}`)) s += 1
      id = `${id}_${s}`
    }
    seen.add(id)
    return {
      id, label, type: String(raw.type || 'text'), required: raw.required !== false,
      placeholder: raw.placeholder ? String(raw.placeholder) : `{{${label}}}`,
      options: Array.isArray(raw.options) ? raw.options.map(String) : undefined,
    }
  })
}

function buildTextBatches(sourceText, limit) {
  const truncated = sourceText.length > limit
  const batches = []
  if (truncated) {
    for (let offset = 0; offset < sourceText.length; offset += limit) {
      batches.push({ index: batches.length, start: offset, end: Math.min(offset + limit, sourceText.length) })
    }
  }
  return { truncated, uncoveredChars: truncated ? sourceText.length - limit : 0, batches }
}

export function extractTemplateLearnCandidate({ text = '', modelOutput = '', maxChars = LEARN_MAX_CHARS } = {}) {
  const limit = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : LEARN_MAX_CHARS
  const meta = buildTextBatches(String(text ?? ''), limit)
  const failRes = (code, error) => ({ ok: false, canApply: false, code, error, ...meta })
  let parsed = null
  if (typeof modelOutput === 'object' && modelOutput !== null) parsed = modelOutput
  else {
    try { parsed = JSON.parse(String(modelOutput ?? '').trim()) }
    catch { return failRes('non_json_output', '模型输出不是合法 JSON，未生成可填模板候选') }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return failRes('invalid_candidate_object', '模板学习候选须为 JSON 对象')
  if (!Array.isArray(parsed.fields)) return failRes('fields_must_be_array', 'fields 必须是数组')
  return {
    ok: true, canApply: true, requiresConfirmation: true,
    name: typeof parsed.name === 'string' ? parsed.name.trim() : '',
    body: typeof parsed.body === 'string' ? parsed.body : '',
    fields: normalizeFields(parsed.fields), ...meta, batchSuggested: meta.truncated,
    warning: meta.truncated ? `源文本超过 ${limit} 字符（未覆盖 ${meta.uncoveredChars} 字符），建议分批学习` : null,
  }
}
