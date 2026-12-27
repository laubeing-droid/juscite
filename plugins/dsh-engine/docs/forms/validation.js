import { statSync } from 'node:fs'
import { docsError } from '../shared/utils.js'

export const toStr = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v))

export const FIELD_RULES = [
  'required', 'email', 'url', 'regex', 'max_length', 'min_length', 'min_value', 'max_value',
  'range', 'decimal', 'date', 'date_min', 'date_max', 'date_range', 'options', 'phone_number',
  'file_size', 'date_after_field',
]

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DECIMAL_NUMBER = /^[+-]?\d+(\.\d+)?$/
const PHONE_NUMBER = /^(?:1[3-9]\d{9}|0\d{2,3}-?\d{7,8})$/

function isValidDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (typeof value === 'boolean' || value === undefined || value === null) return NaN
  const text = String(value).trim()
  return text === '' || !DECIMAL_NUMBER.test(text) ? NaN : Number(text)
}

const trimStr = (v) => (typeof v === 'string' ? v.trim() : '')

function checkUrl(input) {
  if (typeof input !== 'string') return '须为合法 URL'
  try {
    const parsed = new URL(input)
    return parsed.protocol !== '' && parsed.hostname !== '' ? null : '须为合法 URL'
  } catch { return '须为合法 URL' }
}

function checkRegex(input, std) {
  const pattern = typeof std === 'string' ? std : toStr(std?.pattern ?? '')
  if (pattern === '') return 'regex 规则缺少 pattern'
  try {
    return new RegExp(`^(?:${pattern})$`).test(String(input ?? '')) ? null : '格式不符合要求'
  } catch { return `regex 规则不可用: ${pattern}` }
}

function checkRange(input, std) {
  const val = toNumber(input)
  if (Number.isNaN(val)) return '须为数字'
  const b = Array.isArray(std) ? { min: std[0], max: std[1] } : std ?? {}
  const [min, max] = [toNumber(b?.min), toNumber(b?.max)]
  if (Number.isNaN(min) || Number.isNaN(max)) return 'range 规则缺少 min/max'
  return val >= min && val <= max ? null : `须在 ${min} 到 ${max} 之间`
}

function checkDecimal(input, std) {
  const text = typeof input === 'string' || typeof input === 'number' ? String(input).trim() : ''
  if (text === '' || !DECIMAL_NUMBER.test(text)) return '须为十进制数字'
  if (std !== undefined && std !== null && std !== '') {
    const scale = String(text).split('.')[1]?.length ?? 0
    if (scale > Number(std)) return `小数位不得超过 ${std} 位`
  }
  return null
}

function checkDateBound(input, std, cmp, ruleName, label) {
  const val = trimStr(input)
  if (!isValidDate(val)) return '须为合法日期（YYYY-MM-DD）'
  if (!isValidDate(String(std ?? ''))) return `${ruleName} 规则缺少合法日期`
  return cmp(val, String(std)) ? null : `不得${label} ${std}`
}

function checkDateRange(input, std) {
  const val = trimStr(input)
  if (!isValidDate(val)) return '须为合法日期（YYYY-MM-DD）'
  const b = Array.isArray(std) ? { min: std[0], max: std[1] } : std ?? {}
  if (!isValidDate(String(b?.min ?? '')) || !isValidDate(String(b?.max ?? ''))) return 'date_range 规则缺少 min/max 合法日期'
  return val >= String(b.min) && val <= String(b.max) ? null : `须在 ${b.min} 到 ${b.max} 之间`
}

function checkFileSize(input, std) {
  const p = trimStr(input)
  if (p === '') return '须提供文件路径'
  let size
  try { size = statSync(p).size } catch { return `文件不存在: ${p}` }
  const limit = Number(std)
  if (!Number.isFinite(limit) || limit <= 0) return 'file_size 规则缺少字节上限'
  return size <= limit ? null : `文件超过 ${limit} 字节`
}

function checkDateAfterField(input, std, options) {
  const sourceKey = toStr(std)
  if (sourceKey === '') return 'date_after_field 规则缺少开始日字段'
  const end = trimStr(input)
  if (!isValidDate(end)) return '须为合法日期（YYYY-MM-DD）'
  const startText = trimStr((options.context ?? {})[sourceKey])
  if (!isValidDate(startText)) return `开始日字段 ${sourceKey} 缺少合法日期`
  return end >= startText ? null : `不得早于开始日（${startText}）`
}

const RULE_CHECKS = {
  required: (v, s) => (s !== true || (v !== undefined && v !== null && v !== '') ? null : '不能为空'),
  email: (v) => (typeof v === 'string' && v.includes('@') ? null : '须为合法邮箱'),
  url: (v) => checkUrl(v),
  regex: checkRegex,
  max_length: (v, s) => (Array.from(String(v ?? '')).length <= Number(s) ? null : `长度不得超过 ${s}`),
  min_length: (v, s) => (Array.from(String(v ?? '')).length >= Number(s) ? null : `长度不得少于 ${s}`),
  min_value: (v, s) => { const n = toNumber(v); return Number.isNaN(n) ? '须为数字' : n >= Number(s) ? null : `不得小于 ${s}` },
  max_value: (v, s) => { const n = toNumber(v); return Number.isNaN(n) ? '须为数字' : n <= Number(s) ? null : `不得大于 ${s}` },
  range: checkRange,
  decimal: checkDecimal,
  date: (v) => (isValidDate(trimStr(v)) ? null : '须为合法日期（YYYY-MM-DD）'),
  date_min: (v, s) => checkDateBound(v, s, (a, b) => a >= b, 'date_min', '早于'),
  date_max: (v, s) => checkDateBound(v, s, (a, b) => a <= b, 'date_max', '晚于'),
  date_range: checkDateRange,
  options: (v, s) => {
    const allowed = Array.isArray(s) ? s.map((e) => toStr(e)) : []
    return allowed.length === 0 ? 'options 规则缺少可选项' : allowed.includes(String(v ?? '')) ? null : '不在可选项中'
  },
  phone_number: (v) => (PHONE_NUMBER.test(String(v ?? '').replace(/\s+/g, '')) ? null : '须为合法电话号码'),
  file_size: checkFileSize,
  date_after_field: checkDateAfterField,
}

export function validateField(validation, userInput, options = {}) {
  const rule = toStr(validation?.validation?.rule)
  const fieldId = toStr(validation?.field_id ?? validation?.fieldId)
  const customMessage = toStr(validation?.error_message ?? validation?.errorMessage)
  const failMsg = (msg) => ({ ok: false, fieldId, message: customMessage !== '' ? customMessage : msg })
  if (rule === '') return failMsg('验证规则缺失')
  const check = RULE_CHECKS[rule]
  if (!check) return failMsg(`未知验证规则: ${rule}`)
  const err = check(userInput, validation?.validation?.value, options)
  return err === null ? { ok: true, fieldId } : failMsg(err)
}

export function validateEntryField(field, value, context) {
  for (const validation of field.validations ?? []) {
    const result = validateField({ ...validation, field_id: field.fieldId }, value, { context })
    if (!result.ok) return result
  }
  return { ok: true, fieldId: field.fieldId }
}

export function normalizeMachineName(value, label = 'machineName') {
  const name = toStr(value).trim()
  if (name === '') throw docsError(`${label} 不能为空`)
  if (/\s/.test(name)) throw docsError(`${label} 不能含空白: ${name}`)
  return name
}

export function buildValidations(validationsInput, required) {
  const validations = Array.isArray(validationsInput) ? validationsInput : []
  const isReq = (e) => e?.validation?.rule === 'required' || e?.rule === 'required'
  const hasReq = validations.some(isReq)
  if (required && !hasReq) return [{ validation: { rule: 'required', value: true }, error_message: "can't be blank" }, ...validations]
  if (!required && hasReq) return validations.filter((e) => !isReq(e))
  return validations
}

export function assertKnownRules(validations) {
  for (const v of validations) {
    const rule = toStr(v?.validation?.rule ?? v?.rule)
    if (rule !== '' && !FIELD_RULES.includes(rule)) throw docsError(`未知验证规则: ${rule}`)
  }
}
