/**
 * P02-W02 模板对象与字段建模：内容类型/字段类型/组织级共享字段/表单/条目/映射/
 * 采集表（kind=collection）/主题/frame 元数据/token 导入归一/17 规则验证引擎。
 * 全部落在 docs.db 同库（不另建库、不起表单 SaaS、不动 runtime）。
 */
import { statSync } from 'node:fs'

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function nowIso() {
  return new Date().toISOString()
}

function str(value) {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
}

function formsError(message, status = 400) {
  const error = new Error(message)
  error.docsStatus = status
  return error
}

/** JSON 对象列读取；损坏/非对象回 {} 不抛。 */
function parseJsonObjectOrEmpty(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {}
  return {}
}

/** JSON 数组列读取；损坏/非数组回 []。 */
function parseJsonArrayOrEmpty(value) {
  if (Array.isArray(value)) return value
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed
  } catch {}
  return []
}

/* ---------------------------------------------------------------- 17 规则验证引擎 ---- */
// 原 response-schema validator.ex：validate(validation, user_input) → :ok | {:error, error_message}。
// 17 种里 7 种真实规则照原逻辑（required/email/url/max_length/min_length/min_value/max_value），
// 10 种原件是 true 桩（regex/range/decimal/date/date_min/date_max/date_range/options/
// phone_number/file_size），按标准库等价真实现；未知 rule 具名失败不放行。
// 自定义跨字段规则 date_after_field：挂在「结束日」字段上，value=开始日字段键；
// 失败定位到挂规则的字段，输入不改动；字段值永远只是数据，不做任何代码执行。
export const FIELD_RULES = [
  'required', 'email', 'url', 'regex', 'max_length', 'min_length', 'min_value', 'max_value',
  'range', 'decimal', 'date', 'date_min', 'date_max', 'date_range', 'options', 'phone_number',
  'file_size', 'date_after_field',
]

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DECIMAL_NUMBER = /^[+-]?\d+(\.\d+)?$/
const PHONE_NUMBER = /^(?:1[3-9]\d{9}|0\d{2,3}-?\d{7,8})$/

/** 真实日历日校验：ISO 形 + 月日存在（2026-02-30 不放行）。 */
function isValidDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** 数字先明确解析：布尔/非数值字样不跨类型排序，NaN 具名失败。 */
function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (typeof value === 'boolean' || value === undefined || value === null) return NaN
  const text = String(value).trim()
  if (text === '' || !DECIMAL_NUMBER.test(text)) return NaN
  return Number(text)
}

/**
 * Validate one field value against one validation rule.
 * @param {{ validation?: { rule?: string, value?: any }, error_message?: string,
 *     errorMessage?: string, field_id?: string, fieldId?: string }} validation
 * @param {any} userInput
 * @param {{ context?: Record<string, any> }} [options] - context 供 date_after_field
 *   跨字段取值（键与表单 data_map 同形：machineName/名称/fieldId）。
 * @returns {{ ok: boolean, fieldId: string, message?: string }}
 */
export function validateField(validation, userInput, options = {}) {
  const rule = str(validation?.validation?.rule)
  const standard = validation?.validation?.value
  const fieldId = str(validation?.field_id ?? validation?.fieldId)
  const customMessage = str(validation?.error_message ?? validation?.errorMessage)
  const fail = (message) => ({ ok: false, fieldId, message: customMessage !== '' ? customMessage : message })

  if (rule === '') return fail('验证规则缺失')
  if (!FIELD_RULES.includes(rule)) return fail(`未知验证规则: ${rule}`)

  switch (rule) {
    case 'required': {
      // 照原逻辑：value=true 时输入不得是 undefined/null/''；value 非 true 一律放行。
      if (standard !== true) return { ok: true, fieldId }
      const blank = userInput === undefined || userInput === null || userInput === ''
      return blank ? fail('不能为空') : { ok: true, fieldId }
    }
    case 'email':
      return typeof userInput === 'string' && userInput.includes('@') ? { ok: true, fieldId } : fail('须为合法邮箱')
    case 'url': {
      if (typeof userInput !== 'string') return fail('须为合法 URL')
      try {
        const parsed = new URL(userInput)
        return parsed.protocol !== '' && parsed.hostname !== '' ? { ok: true, fieldId } : fail('须为合法 URL')
      } catch {
        return fail('须为合法 URL')
      }
    }
    case 'regex': {
      // 原件 true 桩 → re.fullmatch 等价：整串匹配，非法 pattern 具名失败。
      const pattern = typeof standard === 'string' ? standard : str(standard?.pattern ?? '')
      if (pattern === '') return fail('regex 规则缺少 pattern')
      try {
        const matched = new RegExp(`^(?:${pattern})$`).test(String(userInput ?? ''))
        return matched ? { ok: true, fieldId } : fail('格式不符合要求')
      } catch {
        return fail(`regex 规则不可用: ${pattern}`)
      }
    }
    case 'max_length': {
      const length = Array.from(String(userInput ?? '')).length
      return length <= Number(standard) ? { ok: true, fieldId } : fail(`长度不得超过 ${standard}`)
    }
    case 'min_length': {
      const length = Array.from(String(userInput ?? '')).length
      return length >= Number(standard) ? { ok: true, fieldId } : fail(`长度不得少于 ${standard}`)
    }
    case 'min_value': {
      const value = toNumber(userInput)
      if (Number.isNaN(value)) return fail('须为数字')
      return value >= Number(standard) ? { ok: true, fieldId } : fail(`不得小于 ${standard}`)
    }
    case 'max_value': {
      const value = toNumber(userInput)
      if (Number.isNaN(value)) return fail('须为数字')
      return value <= Number(standard) ? { ok: true, fieldId } : fail(`不得大于 ${standard}`)
    }
    case 'range': {
      const value = toNumber(userInput)
      if (Number.isNaN(value)) return fail('须为数字')
      const bounds = Array.isArray(standard) ? { min: standard[0], max: standard[1] } : standard ?? {}
      const min = toNumber(bounds?.min)
      const max = toNumber(bounds?.max)
      if (Number.isNaN(min) || Number.isNaN(max)) return fail('range 规则缺少 min/max')
      return value >= min && value <= max ? { ok: true, fieldId } : fail(`须在 ${min} 到 ${max} 之间`)
    }
    case 'decimal': {
      // 原件 true 桩 → 须是十进制数字字样；value（可选）=最大小数位数。
      const text = typeof userInput === 'string' || typeof userInput === 'number' ? String(userInput).trim() : ''
      if (text === '' || !DECIMAL_NUMBER.test(text)) return fail('须为十进制数字')
      if (standard !== undefined && standard !== null && standard !== '') {
        const scale = String(text).split('.')[1]?.length ?? 0
        if (scale > Number(standard)) return fail(`小数位不得超过 ${standard} 位`)
      }
      return { ok: true, fieldId }
    }
    case 'date':
      return isValidDate(typeof userInput === 'string' ? userInput.trim() : '') ? { ok: true, fieldId } : fail('须为合法日期（YYYY-MM-DD）')
    case 'date_min': {
      const value = typeof userInput === 'string' ? userInput.trim() : ''
      if (!isValidDate(value)) return fail('须为合法日期（YYYY-MM-DD）')
      if (!isValidDate(String(standard ?? ''))) return fail('date_min 规则缺少合法日期')
      return value >= String(standard) ? { ok: true, fieldId } : fail(`不得早于 ${standard}`)
    }
    case 'date_max': {
      const value = typeof userInput === 'string' ? userInput.trim() : ''
      if (!isValidDate(value)) return fail('须为合法日期（YYYY-MM-DD）')
      if (!isValidDate(String(standard ?? ''))) return fail('date_max 规则缺少合法日期')
      return value <= String(standard) ? { ok: true, fieldId } : fail(`不得晚于 ${standard}`)
    }
    case 'date_range': {
      const value = typeof userInput === 'string' ? userInput.trim() : ''
      if (!isValidDate(value)) return fail('须为合法日期（YYYY-MM-DD）')
      const bounds = Array.isArray(standard) ? { min: standard[0], max: standard[1] } : standard ?? {}
      if (!isValidDate(String(bounds?.min ?? '')) || !isValidDate(String(bounds?.max ?? ''))) return fail('date_range 规则缺少 min/max 合法日期')
      return value >= String(bounds.min) && value <= String(bounds.max) ? { ok: true, fieldId } : fail(`须在 ${bounds.min} 到 ${bounds.max} 之间`)
    }
    case 'options': {
      const allowed = Array.isArray(standard) ? standard.map((entry) => str(entry)) : []
      if (allowed.length === 0) return fail('options 规则缺少可选项')
      return allowed.includes(String(userInput ?? '')) ? { ok: true, fieldId } : fail('不在可选项中')
    }
    case 'phone_number':
      return PHONE_NUMBER.test(String(userInput ?? '').replace(/\s+/g, '')) ? { ok: true, fieldId } : fail('须为合法电话号码')
    case 'file_size': {
      // 原件 true 桩 → 读实际文件 os.stat 等价；路径不存在/超限具名失败。
      const path = typeof userInput === 'string' ? userInput.trim() : ''
      if (path === '') return fail('须提供文件路径')
      let size
      try {
        size = statSync(path).size
      } catch {
        return fail(`文件不存在: ${path}`)
      }
      const limit = Number(standard)
      if (!Number.isFinite(limit) || limit <= 0) return fail('file_size 规则缺少字节上限')
      return size <= limit ? { ok: true, fieldId } : fail(`文件超过 ${limit} 字节`)
    }
    case 'date_after_field': {
      // 可信跨字段规则：本字段（结束日）不得早于 value 指向字段（开始日）。
      const sourceKey = str(standard)
      if (sourceKey === '') return fail('date_after_field 规则缺少开始日字段')
      const context = options.context ?? {}
      const start = context[sourceKey]
      const end = typeof userInput === 'string' ? userInput.trim() : ''
      if (!isValidDate(end)) return fail('须为合法日期（YYYY-MM-DD）')
      const startText = typeof start === 'string' ? start.trim() : ''
      if (!isValidDate(startText)) return fail(`开始日字段 ${sourceKey} 缺少合法日期`)
      return end >= startText ? { ok: true, fieldId } : fail(`不得早于开始日（${startText}）`)
    }
    default:
      return fail(`未知验证规则: ${rule}`)
  }
}

/** 按字段级 validation 元数据列表跑一个值，返回第一条失败（原 validate 单规则合同）。 */
function validateEntryField(field, value, context) {
  for (const validation of field.validations ?? []) {
    const result = validateField({ ...validation, field_id: field.fieldId }, value, { context })
    if (!result.ok) return result
  }
  return { ok: true, fieldId: field.fieldId }
}

/* ---------------------------------------------------------------- schema ---- */

/**
 * 建 forms/blocks 家族的表（全部同 docs.db）。doc_templates 只追加 theme_ref/frame_ref
 * 两个 JSON 引用列（不改老字段；field_schema 由 P02-W01 已加）。
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function ensureFormsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS docs_field_types (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      meta TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_fields (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      field_type_id TEXT NOT NULL,
      name TEXT NOT NULL,
      default_value TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_content_types (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      prefix TEXT NOT NULL DEFAULT '',
      template_id TEXT NOT NULL DEFAULT '',
      theme_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_content_type_fields (
      id TEXT PRIMARY KEY,
      content_type_id TEXT NOT NULL,
      field_id TEXT NOT NULL,
      machine_name TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      order_no INTEGER NOT NULL DEFAULT 0,
      required INTEGER NOT NULL DEFAULT 0,
      validations TEXT NOT NULL DEFAULT '[]',
      meta TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_forms (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'template',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_form_fields (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      field_id TEXT NOT NULL,
      machine_name TEXT NOT NULL DEFAULT '',
      order_no INTEGER NOT NULL DEFAULT 0,
      validations TEXT NOT NULL DEFAULT '[]',
      field_type TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_form_entries (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      data TEXT NOT NULL DEFAULT '{}',
      snapshot TEXT NOT NULL DEFAULT '[]',
      materials TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_form_mappings (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      target_template_id TEXT NOT NULL DEFAULT '',
      target_content_type_id TEXT NOT NULL DEFAULT '',
      mapping TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_themes (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      font_east_asia TEXT NOT NULL DEFAULT '',
      font_latin TEXT NOT NULL DEFAULT '',
      body_color TEXT NOT NULL DEFAULT '',
      primary_color TEXT NOT NULL DEFAULT '',
      secondary_color TEXT NOT NULL DEFAULT '',
      typescale TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docs_frames (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'typst',
      fields TEXT NOT NULL DEFAULT '[]',
      frame_mapping TEXT NOT NULL DEFAULT '[]',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_docs_ct_workspace ON docs_content_types(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_docs_ctf_ct ON docs_content_type_fields(content_type_id);
    CREATE INDEX IF NOT EXISTS idx_docs_form_fields_form ON docs_form_fields(form_id);
    CREATE INDEX IF NOT EXISTS idx_docs_entries_form ON docs_form_entries(form_id);
  `)
  const hasTemplatesTable = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'doc_templates'").get() !== undefined
  if (hasTemplatesTable) {
    const columns = new Set(db.prepare('PRAGMA table_info(doc_templates)').all().map((column) => column.name))
    // 模板 CRUD 扩展引用（存 JSON 列，不改老字段；field_schema 已由 P02-W01 加）。
    if (!columns.has('theme_ref')) db.exec("ALTER TABLE doc_templates ADD COLUMN theme_ref TEXT NOT NULL DEFAULT '{}'")
    if (!columns.has('frame_ref')) db.exec("ALTER TABLE doc_templates ADD COLUMN frame_ref TEXT NOT NULL DEFAULT '{}'")
  }
}

/* ---------------------------------------------------------------- 工具 ---- */

/** machineName 归一：response-schema 原样保留，仅要求非空且不含空白。 */
function normalizeMachineName(value, label = 'machineName') {
  const name = str(value).trim()
  if (name === '') throw formsError(`${label} 不能为空`)
  if (/\s/.test(name)) throw formsError(`${label} 不能含空白: ${name}`)
  return name
}

/**
 * build_validations_from_params 移植：required 开关与 validations 列表同步——
 * required=true 且无 required 规则时补一条；required=false 时剔除 required 规则。
 */
export function buildValidations(validationsInput, required) {
  const validations = Array.isArray(validationsInput) ? validationsInput : []
  const isRequiredRule = (entry) => entry?.validation?.rule === 'required' || entry?.rule === 'required'
  const hasRequired = validations.some(isRequiredRule)
  if (required && !hasRequired) {
    return [{ validation: { rule: 'required', value: true }, error_message: "can't be blank" }, ...validations]
  }
  if (!required && hasRequired) return validations.filter((entry) => !isRequiredRule(entry))
  return validations
}

/** 校验 validation 规则名都在闭集里（未知规则具名失败，不静默放行）。 */
function assertKnownRules(validations) {
  for (const validation of validations) {
    const rule = str(validation?.validation?.rule ?? validation?.rule)
    if (rule !== '' && !FIELD_RULES.includes(rule)) throw formsError(`未知验证规则: ${rule}`)
  }
}

/* ---------------------------------------------------------------- 行映射 ---- */

const toFieldType = (row) => row === undefined ? undefined : {
  id: row.id,
  name: row.name,
  meta: parseJsonObjectOrEmpty(row.meta),
  created_at: row.created_at,
  updated_at: row.updated_at,
}

const toField = (row) => row === undefined ? undefined : {
  id: row.id,
  workspaceId: row.workspace_id,
  fieldTypeId: row.field_type_id,
  name: row.name,
  defaultValue: row.default_value === null || row.default_value === undefined ? undefined : JSON.parse(row.default_value),
  created_at: row.created_at,
  updated_at: row.updated_at,
}

const toContentTypeField = (row) => ({
  id: row.id,
  contentTypeId: row.content_type_id,
  fieldId: row.field_id,
  machineName: row.machine_name,
  displayName: row.display_name,
  order: Number(row.order_no ?? 0),
  required: Number(row.required) === 1,
  validations: parseJsonArrayOrEmpty(row.validations),
  meta: parseJsonObjectOrEmpty(row.meta),
})

const toForm = (row) => row === undefined ? undefined : {
  id: row.id,
  workspaceId: row.workspace_id,
  name: row.name,
  description: row.description,
  kind: row.kind || 'template',
  created_at: row.created_at,
  updated_at: row.updated_at,
}

const toFormField = (row) => ({
  id: row.id,
  formId: row.form_id,
  fieldId: row.field_id,
  machineName: row.machine_name,
  order: Number(row.order_no ?? 0),
  validations: parseJsonArrayOrEmpty(row.validations),
  fieldType: row.field_type,
  meta: parseJsonObjectOrEmpty(row.meta),
})

const toEntry = (row) => row === undefined ? undefined : {
  id: row.id,
  formId: row.form_id,
  workspaceId: row.workspace_id,
  status: row.status,
  data: parseJsonObjectOrEmpty(row.data),
  snapshot: parseJsonArrayOrEmpty(row.snapshot),
  materials: parseJsonArrayOrEmpty(row.materials),
  created_at: row.created_at,
}

const toMapping = (row) => row === undefined ? undefined : {
  id: row.id,
  formId: row.form_id,
  workspaceId: row.workspace_id,
  targetTemplateId: row.target_template_id,
  targetContentTypeId: row.target_content_type_id,
  mapping: parseJsonArrayOrEmpty(row.mapping),
  created_at: row.created_at,
  updated_at: row.updated_at,
}

const toTheme = (row) => row === undefined ? undefined : {
  id: row.id,
  workspaceId: row.workspace_id,
  name: row.name,
  fontEastAsia: row.font_east_asia,
  fontLatin: row.font_latin,
  bodyColor: row.body_color,
  primaryColor: row.primary_color,
  secondaryColor: row.secondary_color,
  typescale: parseJsonObjectOrEmpty(row.typescale),
  created_at: row.created_at,
  updated_at: row.updated_at,
}

const toFrame = (row) => row === undefined ? undefined : {
  id: row.id,
  templateId: row.template_id,
  workspaceId: row.workspace_id,
  name: row.name,
  type: row.type,
  fields: parseJsonArrayOrEmpty(row.fields),
  frameMapping: parseJsonArrayOrEmpty(row.frame_mapping),
  version: Number(row.version ?? 1),
  created_at: row.created_at,
  updated_at: row.updated_at,
}

/* ---------------------------------------------------------------- 服务 ---- */

/**
 * Build the forms service over the open docs database.
 * @param {{ db: import('node:sqlite').DatabaseSync }} input
 */
export function createFormsService({ db }) {
  ensureFormsSchema(db)

  const getFieldTypeRow = (id) => db.prepare('SELECT * FROM docs_field_types WHERE id = ?').get(str(id))
  const getFieldRow = (id) => db.prepare('SELECT * FROM docs_fields WHERE id = ?').get(str(id))
  const getContentTypeRow = (id) => db.prepare('SELECT * FROM docs_content_types WHERE id = ?').get(str(id))
  const getFormRow = (id) => db.prepare('SELECT * FROM docs_forms WHERE id = ?').get(str(id))
  const getFormMappingRow = (id) => db.prepare('SELECT * FROM docs_form_mappings WHERE id = ?').get(str(id))
  const getThemeRow = (id) => db.prepare('SELECT * FROM docs_themes WHERE id = ?').get(str(id))
  const getFrameRow = (id) => db.prepare('SELECT * FROM docs_frames WHERE id = ?').get(str(id))

  const assertWorkspace = (row, workspaceId, label) => {
    if (row === undefined) throw formsError(`${label}不存在: ${str(workspaceId === undefined ? '' : workspaceId)}`, 404)
    if (row.workspace_id !== str(workspaceId)) throw formsError(`${label}不属于该 workspace，拒绝访问`, 403)
    return row
  }

  /** 字段类型引用解析：id 或名称；不存在具名失败（原件静默 nil 在此改为具名）。 */
  const resolveFieldType = (input) => {
    const key = str(input?.fieldTypeId ?? input?.field_type_id ?? input?.name)
    if (key === '') throw formsError('缺少字段类型')
    const row = getFieldTypeRow(key) ?? db.prepare('SELECT * FROM docs_field_types WHERE name = ?').get(key)
    if (row === undefined) throw formsError(`无效字段类型: ${key}`)
    return row
  }

  const run = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (error) {
      try { db.exec('ROLLBACK') } catch {}
      throw error
    }
  }

  return {
    /* ---- 字段类型（第二层） ---- */
    createFieldType(input = {}) {
      const name = str(input.name).trim()
      if (name === '') throw formsError('字段类型名称不能为空')
      const meta = input.meta ?? {}
      if (typeof meta !== 'object' || Array.isArray(meta)) throw formsError('meta 必须是对象')
      const allowed = meta.allowedValidations ?? meta.allowed_validations
      if (allowed !== undefined && !Array.isArray(allowed)) throw formsError('meta.allowedValidations 必须是数组')
      const timestamp = nowIso()
      const id = newId('fieldtype')
      db.prepare('INSERT INTO docs_field_types (id, name, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, name, JSON.stringify(meta), timestamp, timestamp)
      return toFieldType(getFieldTypeRow(id))
    },
    listFieldTypes() {
      return db.prepare('SELECT * FROM docs_field_types ORDER BY created_at DESC').all().map(toFieldType)
    },
    getFieldType(idOrName) {
      const row = getFieldTypeRow(str(idOrName)) ?? db.prepare('SELECT * FROM docs_field_types WHERE name = ?').get(str(idOrName))
      if (row === undefined) throw formsError(`无效字段类型: ${str(idOrName)}`, 404)
      return toFieldType(row)
    },
    updateFieldType(id, patch = {}) {
      const existing = getFieldTypeRow(str(id))
      if (existing === undefined) throw formsError(`无效字段类型: ${str(id)}`, 404)
      const fields = []
      const params = []
      if (patch.name !== undefined) {
        const name = str(patch.name).trim()
        if (name === '') throw formsError('字段类型名称不能为空')
        fields.push('name = ?')
        params.push(name)
      }
      if (patch.meta !== undefined) {
        if (typeof patch.meta !== 'object' || Array.isArray(patch.meta)) throw formsError('meta 必须是对象')
        fields.push('meta = ?')
        params.push(JSON.stringify(patch.meta))
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_field_types SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toFieldType(getFieldTypeRow(existing.id))
    },
    deleteFieldType(id) {
      const existing = getFieldTypeRow(str(id))
      if (existing === undefined) throw formsError(`无效字段类型: ${str(id)}`, 404)
      const used = Number(db.prepare('SELECT COUNT(*) AS n FROM docs_fields WHERE field_type_id = ?').get(existing.id).n)
      if (used > 0) throw formsError(`字段类型仍被 ${used} 个共享字段使用，先解除引用再删除`)
      db.prepare('DELETE FROM docs_field_types WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },

    /* ---- 组织级共享字段（第三层） ---- */
    createField(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      if (workspaceId === '') throw formsError('缺少 workspaceId')
      const fieldType = resolveFieldType(input)
      const name = str(input.name).trim()
      if (name === '') throw formsError('字段名称不能为空')
      const timestamp = nowIso()
      const id = newId('field')
      db.prepare('INSERT INTO docs_fields (id, workspace_id, field_type_id, name, default_value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, workspaceId, fieldType.id, name, input.defaultValue === undefined ? null : JSON.stringify(input.defaultValue), timestamp, timestamp)
      return toField(getFieldRow(id))
    },
    updateField(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getFieldRow(str(id)), workspaceId, '共享字段')
      const fields = []
      const params = []
      if (patch.name !== undefined) {
        const name = str(patch.name).trim()
        if (name === '') throw formsError('字段名称不能为空')
        fields.push('name = ?')
        params.push(name)
      }
      if (patch.defaultValue !== undefined || patch.default_value !== undefined) {
        const value = patch.defaultValue ?? patch.default_value
        fields.push('default_value = ?')
        params.push(value === null ? null : JSON.stringify(value))
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_fields SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toField(getFieldRow(existing.id))
    },
    /** 原件 get_field 不校组织——这里 workspace 不匹配一律具名拒绝。 */
    getField(id, workspaceId) {
      return toField(assertWorkspace(getFieldRow(str(id)), workspaceId, '共享字段'))
    },
    listFields(workspaceId) {
      return db.prepare('SELECT * FROM docs_fields WHERE workspace_id = ? ORDER BY created_at DESC').all(str(workspaceId)).map(toField)
    },
    /** 删除共享字段：仍被内容类型引用时具名拒绝（只断模板关联走 removeContentTypeField）。 */
    deleteField(id, workspaceId) {
      const existing = assertWorkspace(getFieldRow(str(id)), workspaceId, '共享字段')
      const used = Number(db.prepare('SELECT COUNT(*) AS n FROM docs_content_type_fields WHERE field_id = ?').get(existing.id).n)
      if (used > 0) throw formsError(`共享字段仍被 ${used} 个内容类型绑定，先在内容类型里解除绑定`)
      db.prepare('DELETE FROM docs_fields WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },

    /* ---- 内容类型（第一层）+ 模板绑定字段 ---- */
    /** 原 create_content_type + fetch_and_associate_fields 移植：同事务建类型+字段，
     * 任一字段失败整体回滚并具名 fieldId（修原件 {:ok,[nil,:error]} 假成功）。 */
    createContentType(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      if (workspaceId === '') throw formsError('缺少 workspaceId')
      const name = str(input.name).trim()
      if (name === '') throw formsError('内容类型名称不能为空')
      const templateId = str(input.templateId ?? input.template_id)
      const fields = Array.isArray(input.fields) ? input.fields : []
      return run(() => {
        const timestamp = nowIso()
        const id = newId('contenttype')
        db.prepare('INSERT INTO docs_content_types (id, workspace_id, name, prefix, template_id, theme_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, workspaceId, name, str(input.prefix), templateId, str(input.themeId ?? input.theme_id), timestamp, timestamp)
        for (const fieldInput of fields) {
          this.addContentTypeField(id, workspaceId, fieldInput)
        }
        return this.getContentType(id, workspaceId)
      })
    },
    getContentType(id, workspaceId) {
      const row = assertWorkspace(getContentTypeRow(str(id)), workspaceId, '内容类型')
      const fields = db.prepare('SELECT * FROM docs_content_type_fields WHERE content_type_id = ? ORDER BY order_no, created_at').all(row.id)
      return {
        id: row.id,
        workspaceId: row.workspace_id,
        name: row.name,
        prefix: row.prefix,
        templateId: row.template_id,
        themeId: row.theme_id,
        fields: fields.map(toContentTypeField),
        created_at: row.created_at,
        updated_at: row.updated_at,
      }
    },
    listContentTypes(workspaceId) {
      return db.prepare('SELECT id FROM docs_content_types WHERE workspace_id = ? ORDER BY created_at DESC')
        .all(str(workspaceId)).map((row) => this.getContentType(row.id, workspaceId))
    },
    updateContentType(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getContentTypeRow(str(id)), workspaceId, '内容类型')
      const fields = []
      const params = []
      if (patch.name !== undefined) {
        const name = str(patch.name).trim()
        if (name === '') throw formsError('内容类型名称不能为空')
        fields.push('name = ?')
        params.push(name)
      }
      if (patch.prefix !== undefined) {
        fields.push('prefix = ?')
        params.push(str(patch.prefix))
      }
      if (patch.templateId !== undefined || patch.template_id !== undefined) {
        fields.push('template_id = ?')
        params.push(str(patch.templateId ?? patch.template_id))
      }
      if (patch.themeId !== undefined || patch.theme_id !== undefined) {
        const themeId = str(patch.themeId ?? patch.theme_id)
        if (themeId !== '') assertWorkspace(getThemeRow(themeId), workspaceId, '主题')
        fields.push('theme_id = ?')
        params.push(themeId)
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_content_types SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return this.getContentType(existing.id, workspaceId)
    },
    deleteContentType(id, workspaceId) {
      const existing = assertWorkspace(getContentTypeRow(str(id)), workspaceId, '内容类型')
      return run(() => {
        db.prepare('DELETE FROM docs_content_type_fields WHERE content_type_id = ?').run(existing.id)
        db.prepare('DELETE FROM docs_content_types WHERE id = ?').run(existing.id)
        return { ok: true, id: existing.id }
      })
    },
    /** 绑定一个字段到内容类型：共享字段存在/类型允许规则/字段创建失败一律具名，
     * 不静默丢弃（修原件 create_field_for_content_type 静默 nil）。 */
    addContentTypeField(contentTypeId, workspaceId, input = {}) {
      const ctRow = assertWorkspace(getContentTypeRow(str(contentTypeId)), workspaceId, '内容类型')
      const fieldId = str(input.fieldId ?? input.field_id)
      let fieldRow
      if (fieldId !== '') {
        fieldRow = getFieldRow(fieldId)
        if (fieldRow === undefined) throw formsError(`共享字段不存在: ${fieldId}`)
        if (fieldRow.workspace_id !== workspaceId) throw formsError(`共享字段 ${fieldId} 不属于该 workspace，拒绝绑定`, 403)
      } else {
        fieldRow = { ...toFieldDefinition(this.createField({ workspaceId, fieldTypeId: input.fieldTypeId, name: input.name, defaultValue: input.defaultValue })) }
      }
      const fieldTypeRow = getFieldTypeRow(fieldRow.field_type_id)
      const allowed = fieldTypeRow === undefined ? undefined : (parseJsonObjectOrEmpty(fieldTypeRow.meta).allowedValidations ?? parseJsonObjectOrEmpty(fieldTypeRow.meta).allowed_validations)
      let validations = Array.isArray(input.validations) ? input.validations : []
      assertKnownRules(buildValidations(validations, input.required === true))
      if (allowed !== undefined) {
        for (const validation of validations) {
          const rule = str(validation?.validation?.rule ?? validation?.rule)
          if (rule !== '' && !allowed.includes(rule)) throw formsError(`字段类型 ${fieldTypeRow.name} 不允许验证规则: ${rule}`)
        }
      }
      validations = buildValidations(validations, input.required === true)
      const machineName = normalizeMachineName(input.machineName ?? input.machine_name ?? fieldRow.name)
      const duplicate = db.prepare('SELECT id FROM docs_content_type_fields WHERE content_type_id = ? AND machine_name = ?')
        .get(ctRow.id, machineName)
      if (duplicate !== undefined && duplicate.id !== str(input.id)) throw formsError(`machineName 在该内容类型中重复: ${machineName}`)
      const timestamp = nowIso()
      const id = newId('ctfield')
      db.prepare(`INSERT INTO docs_content_type_fields
        (id, content_type_id, field_id, machine_name, display_name, order_no, required, validations, meta, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, ctRow.id, fieldRow.id, machineName, str(input.displayName ?? input.display_name ?? fieldRow.name),
          Number(input.order ?? 0), input.required === true ? 1 : 0, JSON.stringify(validations),
          JSON.stringify(input.meta ?? {}), timestamp, timestamp)
      return toContentTypeField(db.prepare('SELECT * FROM docs_content_type_fields WHERE id = ?').get(id))
    },
    /** 改展示名/required/顺序/验证；machineName 映射稳定——请求改 machine_name 具名拒绝。 */
    updateContentTypeField(id, workspaceId, patch = {}) {
      const row = db.prepare('SELECT * FROM docs_content_type_fields WHERE id = ?').get(str(id))
      if (row === undefined) throw formsError(`内容类型字段不存在: ${str(id)}`, 404)
      assertWorkspace(getContentTypeRow(row.content_type_id), workspaceId, '内容类型')
      if (patch.machineName !== undefined || patch.machine_name !== undefined) {
        const requested = str(patch.machineName ?? patch.machine_name)
        if (requested !== row.machine_name) throw formsError(`machineName 是映射稳定键，不可改: ${row.machine_name}（改展示名请用 displayName）`)
      }
      const fields = []
      const params = []
      if (patch.displayName !== undefined || patch.display_name !== undefined) {
        fields.push('display_name = ?')
        params.push(str(patch.displayName ?? patch.display_name))
      }
      if (patch.required !== undefined) {
        fields.push('required = ?')
        params.push(patch.required === true ? 1 : 0)
      }
      if (patch.order !== undefined) {
        fields.push('order_no = ?')
        params.push(Number(patch.order) || 0)
      }
      if (patch.validations !== undefined) {
        assertKnownRules(patch.validations)
        const validations = buildValidations(patch.validations, patch.required === undefined ? Number(row.required) === 1 : patch.required === true)
        fields.push('validations = ?')
        params.push(JSON.stringify(validations))
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), row.id)
        db.prepare(`UPDATE docs_content_type_fields SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toContentTypeField(db.prepare('SELECT * FROM docs_content_type_fields WHERE id = ?').get(row.id))
    },
    /** 删一模板的字段绑定：只断关联，共享字段与其他模板不受影响。 */
    removeContentTypeField(id, workspaceId) {
      const row = db.prepare('SELECT * FROM docs_content_type_fields WHERE id = ?').get(str(id))
      if (row === undefined) throw formsError(`内容类型字段不存在: ${str(id)}`, 404)
      assertWorkspace(getContentTypeRow(row.content_type_id), workspaceId, '内容类型')
      db.prepare('DELETE FROM docs_content_type_fields WHERE id = ?').run(row.id)
      return { ok: true, id: row.id }
    },

    /* ---- 表单（kind=template|collection） ---- */
    createForm(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      if (workspaceId === '') throw formsError('缺少 workspaceId')
      const name = str(input.name).trim()
      if (name === '') throw formsError('表单名称不能为空')
      const kind = str(input.kind || 'template')
      if (!['template', 'collection'].includes(kind)) throw formsError(`kind 只能是 template/collection: ${kind}`)
      const fields = Array.isArray(input.fields) ? input.fields : []
      return run(() => {
        const timestamp = nowIso()
        const id = newId('form')
        db.prepare('INSERT INTO docs_forms (id, workspace_id, name, description, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(id, workspaceId, name, str(input.description), kind, timestamp, timestamp)
        // form_field_ordering 移植：order 从 1 起连续编号。
        fields.forEach((fieldInput, index) => {
          this.addFormField(id, workspaceId, { ...fieldInput, order: fieldInput.order ?? index + 1 })
        })
        return this.getForm(id, workspaceId)
      })
    },
    getForm(id, workspaceId) {
      const row = assertWorkspace(getFormRow(str(id)), workspaceId, '表单')
      const fields = db.prepare('SELECT * FROM docs_form_fields WHERE form_id = ? ORDER BY order_no, created_at').all(row.id)
      return { ...toForm(row), fields: fields.map(toFormField) }
    },
    listForms(workspaceId, options = {}) {
      const kind = str(options.kind)
      const rows = kind === ''
        ? db.prepare('SELECT * FROM docs_forms WHERE workspace_id = ? ORDER BY created_at DESC').all(str(workspaceId))
        : db.prepare('SELECT * FROM docs_forms WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC').all(str(workspaceId), kind)
      return rows.map((row) => {
        const fields = db.prepare('SELECT * FROM docs_form_fields WHERE form_id = ? ORDER BY order_no, created_at').all(row.id)
        return { ...toForm(row), fields: fields.map(toFormField) }
      })
    },
    /** 表单改版不覆旧条目：改 fields 只动定义表，条目保自己的 snapshot。 */
    updateForm(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getFormRow(str(id)), workspaceId, '表单')
      const fields = []
      const params = []
      if (patch.name !== undefined) {
        const name = str(patch.name).trim()
        if (name === '') throw formsError('表单名称不能为空')
        fields.push('name = ?')
        params.push(name)
      }
      if (patch.description !== undefined) {
        fields.push('description = ?')
        params.push(str(patch.description))
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_forms SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      if (Array.isArray(patch.fields)) {
        // response-schema 语义：形如 { fieldId } 单键条目=删除该表单字段，其余建/改；order 重排。
        const kept = patch.fields.filter((entry) => !(entry && str(entry.fieldId ?? entry.field_id) !== '' && Object.keys(entry).length === 1))
        for (const entry of patch.fields) {
          const fieldId = str(entry?.fieldId ?? entry?.field_id)
          if (fieldId !== '' && Object.keys(entry).length === 1) {
            db.prepare('DELETE FROM docs_form_fields WHERE form_id = ? AND field_id = ?').run(existing.id, fieldId)
          }
        }
        kept.forEach((entry, index) => {
          const fieldId = str(entry?.fieldId ?? entry?.field_id)
          const existingField = fieldId === '' ? undefined
            : db.prepare('SELECT * FROM docs_form_fields WHERE form_id = ? AND field_id = ?').get(existing.id, fieldId)
          if (existingField !== undefined) {
            const updates = []
            const values = []
            if (entry.machineName !== undefined || entry.machine_name !== undefined) {
              updates.push('machine_name = ?')
              values.push(normalizeMachineName(entry.machineName ?? entry.machine_name))
            }
            if (entry.validations !== undefined) {
              assertKnownRules(entry.validations)
              updates.push('validations = ?')
              values.push(JSON.stringify(entry.validations))
            }
            updates.push('order_no = ?')
            values.push(Number(entry.order ?? index + 1))
            updates.push('updated_at = ?')
            values.push(nowIso(), existingField.id)
            db.prepare(`UPDATE docs_form_fields SET ${updates.join(', ')} WHERE id = ?`).run(...values)
          } else {
            this.addFormField(existing.id, workspaceId, { ...entry, order: entry.order ?? index + 1 })
          }
        })
        db.prepare('UPDATE docs_forms SET updated_at = ? WHERE id = ?').run(nowIso(), existing.id)
      }
      return this.getForm(existing.id, workspaceId)
    },
    deleteForm(id, workspaceId) {
      const existing = assertWorkspace(getFormRow(str(id)), workspaceId, '表单')
      const entries = Number(db.prepare('SELECT COUNT(*) AS n FROM docs_form_entries WHERE form_id = ?').get(existing.id).n)
      if (entries > 0) throw formsError(`表单已有 ${entries} 条填报条目，不能删除（条目历史保留）`)
      return run(() => {
        db.prepare('DELETE FROM docs_form_fields WHERE form_id = ?').run(existing.id)
        db.prepare('DELETE FROM docs_form_mappings WHERE form_id = ?').run(existing.id)
        db.prepare('DELETE FROM docs_forms WHERE id = ?').run(existing.id)
        return { ok: true, id: existing.id }
      })
    },
    addFormField(formId, workspaceId, input = {}) {
      const formRow = assertWorkspace(getFormRow(str(formId)), workspaceId, '表单')
      const fieldId = str(input.fieldId ?? input.field_id)
      let fieldRow
      if (fieldId !== '') {
        fieldRow = getFieldRow(fieldId)
        if (fieldRow === undefined) throw formsError(`共享字段不存在: ${fieldId}`)
        if (fieldRow.workspace_id !== workspaceId) throw formsError(`共享字段 ${fieldId} 不属于该 workspace，拒绝绑定`, 403)
      } else {
        fieldRow = toFieldDefinition(this.createField({ workspaceId, fieldTypeId: input.fieldTypeId, name: input.name, defaultValue: input.defaultValue }))
      }
      const fieldTypeRow = getFieldTypeRow(fieldRow.field_type_id)
      const allowed = fieldTypeRow === undefined ? undefined : (parseJsonObjectOrEmpty(fieldTypeRow.meta).allowedValidations ?? parseJsonObjectOrEmpty(fieldTypeRow.meta).allowed_validations)
      let validations = Array.isArray(input.validations) ? input.validations : []
      assertKnownRules(buildValidations(validations, input.required === true))
      if (allowed !== undefined) {
        for (const validation of validations) {
          const rule = str(validation?.validation?.rule ?? validation?.rule)
          if (rule !== '' && !allowed.includes(rule)) throw formsError(`字段类型 ${fieldTypeRow.name} 不允许验证规则: ${rule}`)
        }
      }
      validations = buildValidations(validations, input.required === true)
      const machineName = input.machineName === undefined && input.machine_name === undefined ? '' : normalizeMachineName(input.machineName ?? input.machine_name)
      const timestamp = nowIso()
      const id = newId('formfield')
      db.prepare(`INSERT INTO docs_form_fields
        (id, form_id, field_id, machine_name, order_no, validations, field_type, meta, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, formRow.id, fieldRow.id, machineName, Number(input.order ?? 0), JSON.stringify(validations),
          str(input.fieldType ?? input.field_type ?? (fieldTypeRow?.name ?? '')), JSON.stringify(input.meta ?? {}), timestamp, timestamp)
      return toFormField(db.prepare('SELECT * FROM docs_form_fields WHERE id = ?').get(id))
    },

    /* ---- 表单条目 ---- */
    /** create_form_entry 移植 + 修三处原件缺陷：
     * ①条目字段 ID 集合须完全相等 → 未知 fieldId 具名单列，必填缺失逐字段报；
     * ②映射缺值静默跳过 → transformDataByMapping 显式 missing/errors；
     * ③同目的字段覆盖 → 目的地重复具名失败。 */
    createFormEntry(formId, workspaceId, input = {}) {
      const form = this.getForm(str(formId), workspaceId)
      const data = Array.isArray(input.data) ? input.data : []
      const fields = form.fields
      const fieldById = new Map(fields.map((field) => [field.fieldId, field]))
      const dataMap = {}
      for (const item of data) {
        const key = str(item?.fieldId ?? item?.field_id)
        const value = item?.value
        if (key === '') throw formsError('条目数据缺少 fieldId')
        if (!fieldById.has(key)) throw formsError(`条目字段不在表单定义中: ${key}`)
        const field = fieldById.get(key)
        const displayKey = field.machineName !== '' ? field.machineName : (fieldById.get(key)?.fieldId ?? '')
        // data_map 同原件双键：machineName（或字段名）与 fieldId 并存；0/false 原样保留。
        if (displayKey !== '') dataMap[displayKey] = value
        dataMap[key] = value
      }
      // 逐字段验证（validate_form_entry 移植）：错误按 fieldId 回显。
      const fieldErrors = []
      for (const field of fields) {
        const lookupKey = field.machineName !== '' ? field.machineName : field.fieldId
        const hasValue = Object.prototype.hasOwnProperty.call(dataMap, lookupKey)
        const value = hasValue ? dataMap[lookupKey] : undefined
        const result = validateEntryField(field, value, dataMap)
        if (!result.ok) fieldErrors.push({ fieldId: field.fieldId, machineName: field.machineName, message: result.message })
      }
      if (fieldErrors.length > 0) return { ok: false, fieldErrors }
      const timestamp = nowIso()
      const id = newId('entry')
      const snapshot = fields.map((field) => ({
        fieldId: field.fieldId, machineName: field.machineName, order: field.order, validations: field.validations,
      }))
      const materials = Array.isArray(input.materials) ? input.materials : []
      db.prepare('INSERT INTO docs_form_entries (id, form_id, workspace_id, status, data, snapshot, materials, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, form.id, workspaceId, 'draft', JSON.stringify(dataMap), JSON.stringify(snapshot), JSON.stringify(materials), timestamp)
      return { ok: true, entry: toEntry(db.prepare('SELECT * FROM docs_form_entries WHERE id = ?').get(id)) }
    },
    getFormEntry(id, workspaceId) {
      const row = db.prepare('SELECT * FROM docs_form_entries WHERE id = ?').get(str(id))
      if (row === undefined) throw formsError(`条目不存在: ${str(id)}`, 404)
      assertWorkspace(row, workspaceId, '条目')
      return toEntry(row)
    },
    listFormEntries(formId, workspaceId) {
      assertWorkspace(getFormRow(str(formId)), workspaceId, '表单')
      return db.prepare('SELECT * FROM docs_form_entries WHERE form_id = ? ORDER BY created_at DESC, rowid DESC').all(str(formId)).map(toEntry)
    },

    /* ---- 表单→模板字段映射 ---- */
    createFormMapping(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      const form = this.getForm(str(input.formId ?? input.form_id), workspaceId)
      const mapping = Array.isArray(input.mapping) ? input.mapping : []
      if (mapping.length === 0) throw formsError('映射不能为空')
      for (const entry of mapping) {
        const source = entry?.source ?? {}
        const destination = entry?.destination ?? {}
        if (str(source.machineName ?? source.machine_name ?? source.name) === '') throw formsError('映射缺少 source')
        if (str(destination.machineName ?? destination.machine_name ?? destination.name) === '') throw formsError('映射缺少 destination')
      }
      const timestamp = nowIso()
      const id = newId('mapping')
      db.prepare(`INSERT INTO docs_form_mappings
        (id, form_id, workspace_id, target_template_id, target_content_type_id, mapping, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, form.id, workspaceId, str(input.targetTemplateId ?? input.target_template_id),
          str(input.targetContentTypeId ?? input.target_content_type_id), JSON.stringify(mapping), timestamp, timestamp)
      return toMapping(getFormMappingRow(id))
    },
    getFormMapping(id, workspaceId) {
      return toMapping(assertWorkspace(getFormMappingRow(str(id)), workspaceId, '映射'))
    },
    updateFormMapping(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getFormMappingRow(str(id)), workspaceId, '映射')
      const fields = []
      const params = []
      if (patch.mapping !== undefined) {
        if (!Array.isArray(patch.mapping) || patch.mapping.length === 0) throw formsError('映射不能为空')
        fields.push('mapping = ?')
        params.push(JSON.stringify(patch.mapping))
      }
      if (patch.targetTemplateId !== undefined || patch.target_template_id !== undefined) {
        fields.push('target_template_id = ?')
        params.push(str(patch.targetTemplateId ?? patch.target_template_id))
      }
      if (patch.targetContentTypeId !== undefined || patch.target_content_type_id !== undefined) {
        fields.push('target_content_type_id = ?')
        params.push(str(patch.targetContentTypeId ?? patch.target_content_type_id))
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_form_mappings SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toMapping(getFormMappingRow(existing.id))
    },
    listFormMappings(formId, workspaceId) {
      assertWorkspace(getFormRow(str(formId)), workspaceId, '表单')
      return db.prepare('SELECT * FROM docs_form_mappings WHERE form_id = ? ORDER BY created_at DESC').all(str(formId)).map(toMapping)
    },

    /* ---- 主题 ---- */
    createTheme(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      if (workspaceId === '') throw formsError('缺少 workspaceId')
      const name = str(input.name).trim()
      if (name === '') throw formsError('主题名称不能为空')
      const typescale = input.typescale ?? {}
      if (typeof typescale !== 'object' || Array.isArray(typescale)) throw formsError('typescale 必须是对象')
      const timestamp = nowIso()
      const id = newId('theme')
      db.prepare(`INSERT INTO docs_themes
        (id, workspace_id, name, font_east_asia, font_latin, body_color, primary_color, secondary_color, typescale, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, workspaceId, name, str(input.fontEastAsia ?? input.font_east_asia), str(input.fontLatin ?? input.font_latin),
          str(input.bodyColor ?? input.body_color), str(input.primaryColor ?? input.primary_color),
          str(input.secondaryColor ?? input.secondary_color), JSON.stringify(typescale), timestamp, timestamp)
      return toTheme(getThemeRow(id))
    },
    getTheme(id, workspaceId) {
      return toTheme(assertWorkspace(getThemeRow(str(id)), workspaceId, '主题'))
    },
    listThemes(workspaceId) {
      return db.prepare('SELECT * FROM docs_themes WHERE workspace_id = ? ORDER BY created_at DESC').all(str(workspaceId)).map(toTheme)
    },
    updateTheme(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getThemeRow(str(id)), workspaceId, '主题')
      const columns = {
        name: 'name', fontEastAsia: 'font_east_asia', font_east_asia: 'font_east_asia',
        fontLatin: 'font_latin', font_latin: 'font_latin', bodyColor: 'body_color', body_color: 'body_color',
        primaryColor: 'primary_color', primary_color: 'primary_color', secondaryColor: 'secondary_color', secondary_color: 'secondary_color',
      }
      const fields = []
      const params = []
      for (const [key, column] of Object.entries(columns)) {
        if (patch[key] !== undefined) {
          fields.push(`${column} = ?`)
          params.push(str(patch[key]))
        }
      }
      if (patch.typescale !== undefined) {
        if (typeof patch.typescale !== 'object' || Array.isArray(patch.typescale)) throw formsError('typescale 必须是对象')
        fields.push('typescale = ?')
        params.push(JSON.stringify(patch.typescale))
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_themes SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toTheme(getThemeRow(existing.id))
    },
    deleteTheme(id, workspaceId) {
      const existing = assertWorkspace(getThemeRow(str(id)), workspaceId, '主题')
      db.prepare('DELETE FROM docs_themes WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },

    /* ---- frame 元数据 ---- */
    createFrame(input = {}) {
      const workspaceId = str(input.workspaceId ?? input.workspace_id)
      if (workspaceId === '') throw formsError('缺少 workspaceId')
      const name = str(input.name).trim()
      if (name === '') throw formsError('frame 名称不能为空')
      const type = str(input.type || 'typst')
      if (!['typst', 'latex'].includes(type)) throw formsError(`type 只能是 typst/latex: ${type}`)
      const fields = Array.isArray(input.fields) ? input.fields.map((entry) => str(entry)) : []
      if (fields.length === 0) throw formsError('frame 字段清单不能为空')
      assertFrameFieldNamesUnique(fields)
      const timestamp = nowIso()
      const id = newId('frame')
      db.prepare('INSERT INTO docs_frames (id, template_id, workspace_id, name, type, fields, frame_mapping, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(id, str(input.templateId ?? input.template_id), workspaceId, name, type, JSON.stringify(fields), JSON.stringify(input.frameMapping ?? []), timestamp, timestamp)
      return toFrame(getFrameRow(id))
    },
    getFrame(id, workspaceId) {
      return toFrame(assertWorkspace(getFrameRow(str(id)), workspaceId, 'frame'))
    },
    listFrames(workspaceId, templateId) {
      const rows = str(templateId) === ''
        ? db.prepare('SELECT * FROM docs_frames WHERE workspace_id = ? ORDER BY created_at DESC').all(str(workspaceId))
        : db.prepare('SELECT * FROM docs_frames WHERE workspace_id = ? AND template_id = ? ORDER BY version DESC').all(str(workspaceId), str(templateId))
      return rows.map(toFrame)
    },
    /** 字段清单相同的更新就地保存 mapping；字段清单变化=新版本行，不覆盖旧版本。 */
    updateFrame(id, workspaceId, patch = {}) {
      const existing = assertWorkspace(getFrameRow(str(id)), workspaceId, 'frame')
      const incomingFields = Array.isArray(patch.fields) ? patch.fields.map((entry) => str(entry)) : undefined
      if (incomingFields !== undefined) {
        const sortedExisting = [...existing.fields].sort()
        const sortedIncoming = [...incomingFields].sort()
        if (sortedExisting.join('\n') !== sortedIncoming.join('\n')) {
          // validate_fields 移植：字段集合变化不允许就地覆盖 → 派生新版本。
          assertFrameFieldNamesUnique(incomingFields)
          const timestamp = nowIso()
          const newIdValue = newId('frame')
          const version = Number(db.prepare('SELECT MAX(version) AS v FROM docs_frames WHERE workspace_id = ? AND name = ?')
            .get(workspaceId, existing.name)?.v ?? existing.version) + 1
          db.prepare('INSERT INTO docs_frames (id, template_id, workspace_id, name, type, fields, frame_mapping, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(newIdValue, existing.template_id, workspaceId, existing.name, existing.type, JSON.stringify(incomingFields),
              JSON.stringify(patch.frameMapping ?? existing.frameMapping), version, timestamp, timestamp)
          return toFrame(getFrameRow(newIdValue))
        }
      }
      const fields = []
      const params = []
      if (patch.frameMapping !== undefined) {
        fields.push('frame_mapping = ?')
        params.push(JSON.stringify(patch.frameMapping))
      }
      if (patch.templateId !== undefined || patch.template_id !== undefined) {
        fields.push('template_id = ?')
        params.push(str(patch.templateId ?? patch.template_id))
      }
      if (fields.length > 0) {
        fields.push('updated_at = ?')
        params.push(nowIso(), existing.id)
        db.prepare(`UPDATE docs_frames SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      }
      return toFrame(getFrameRow(existing.id))
    },
    deleteFrame(id, workspaceId) {
      const existing = assertWorkspace(getFrameRow(str(id)), workspaceId, 'frame')
      db.prepare('DELETE FROM docs_frames WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },
  }
}

/** createField 返回值展开为内部字段行形状（addFormField/addContentTypeField 共用）。 */
function toFieldDefinition(field) {
  return { id: field.id, workspace_id: field.workspaceId, field_type_id: field.fieldTypeId, name: field.name }
}

function assertFrameFieldNamesUnique(fields) {
  const seen = new Map()
  for (const name of fields) {
    const normalized = formatFrameName(name)
    if (seen.has(normalized)) throw formsError(`frame 字段名归一后碰撞: "${seen.get(normalized)}" 与 "${name}" 都归一为 ${normalized}`)
    seen.set(normalized, name)
  }
}

/** response-schema frames format_name 语义（lower+空格转下划线）——只用于碰撞检测报告。 */
function formatFrameName(value) {
  return str(value).toLowerCase().replace(/ /g, '_')
}

/* ---------------------------------------------------------------- 帧映射检查与变换 ---- */

/**
 * check_frame_mapping 移植 + 修两处原件缺陷：
 * ①lower/空格转下划线导致字段碰撞 → 归一后撞名具名报出（不把两字段归并成一个）；
 * ②nil 静默跳过 → 映射缺失逐项列出。
 * @param {{ fields: string[] }} frame
 * @param {Array<{ machineName: string, displayName?: string }>} contentTypeFields
 * @param {Array<{ source: string, destination: string }>} mappings
 * @returns {{ ok: boolean, fieldsJsonReady?: boolean, unmapped?: string[], missingSource?: string[], missingDestination?: string[] }}
 */
export function checkFrameMapping(frame, contentTypeFields, mappings) {
  const frameFields = Array.isArray(frame?.fields) ? frame.fields : []
  const list = Array.isArray(mappings) ? mappings : []
  const ctFields = Array.isArray(contentTypeFields) ? contentTypeFields : []

  // 碰撞检测：内容类型字段归一名重复 → 具名（修原件 format_name 碰撞缺陷）。
  const normalizedCt = new Map()
  for (const field of ctFields) {
    const name = str(field?.machineName ?? field?.name)
    const normalized = formatFrameName(name)
    if (normalizedCt.has(normalized) && normalizedCt.get(normalized) !== name) {
      throw formsError(`frame 映射字段碰撞: "${normalizedCt.get(normalized)}" 与 "${name}" 归一后都是 ${normalized}，请改用 machineName 区分`)
    }
    normalizedCt.set(normalized, name)
  }

  const frameFieldNames = frameFields.map((entry) => str(entry))
  const ctFieldNames = ctFields.map((field) => str(field?.machineName ?? field?.name))
  const sourceNames = list.map((entry) => formatFrameName(entry?.source))
  const destinationNames = list.map((entry) => str(entry?.destination))
  const duplicateDestination = destinationNames.find((name, index) => destinationNames.indexOf(name) !== index)
  if (duplicateDestination !== undefined) throw formsError(`frame 映射目的字段重复: ${duplicateDestination}`)

  const missingSource = [...new Set(sourceNames)].filter((name) => !ctFieldNames.some((ct) => formatFrameName(ct) === name))
  const missingDestination = destinationNames.filter((name) => !frameFieldNames.includes(name))
  const unmapped = frameFieldNames.filter((name) => !destinationNames.includes(name))
  if (missingSource.length > 0 || missingDestination.length > 0 || unmapped.length > 0) {
    const detail = []
    if (unmapped.length > 0) detail.push(`frame 字段未映射: ${unmapped.join(', ')}`)
    if (missingSource.length > 0) detail.push(`映射源不在内容类型字段中: ${missingSource.join(', ')}`)
    if (missingDestination.length > 0) detail.push(`映射目的不在 frame 字段中: ${missingDestination.join(', ')}`)
    throw formsError(detail.join('；'))
  }
  return { ok: true, fieldsJsonReady: true }
}

/**
 * transform_data_by_mapping（frame 版）移植：按 frame_mapping 把模板字段值变换成
 * fields.json 对象（只给指定 frame 后端）。修原件缺陷：nil 不静默跳过——缺失源字段
 * 列入 missing；0/false 原样保留；归一碰撞在建映射时已由 checkFrameMapping 拒绝。
 * @param {Array<{ source: string, destination: string }>} mappings
 * @param {Record<string, any>} data - 模板字段值（键=machineName/展示名）。
 * @returns {{ fieldsJson: Record<string, any>, missing: string[] }}
 */
export function transformFrameData(mappings, data) {
  const list = Array.isArray(mappings) ? mappings : []
  const source = data && typeof data === 'object' ? data : {}
  const fieldsJson = {}
  const missing = []
  for (const entry of list) {
    const destination = str(entry?.destination)
    const sourceKey = str(entry?.source)
    const value = source[sourceKey] !== undefined ? source[sourceKey] : source[formatFrameName(sourceKey)]
    if (value === undefined || value === null) {
      missing.push(destination)
      continue
    }
    fieldsJson[formatFrameName(destination)] = value
  }
  return { fieldsJson, missing }
}

/* ---------------------------------------------------------------- 表单映射变换 ---- */

/**
 * transform_data_by_mapping（表单→模板字段）移植。mapping 条目形如
 * { source: { machineName?, name? }, destination: { machineName?, name? }, required? }；
 * data 为表单条目 data_map（machineName/名称/fieldId 多键并存）。
 * 返回 { values, missing, errors }；errors 非空时调用方应停止生成（缺值不静默少字段）。
 */
export function transformDataByMapping(mapping, data) {
  const list = Array.isArray(mapping) ? mapping : []
  const source = data && typeof data === 'object' ? data : {}
  const values = {}
  const missing = []
  const errors = []
  const seenDestinations = new Map()
  for (const entry of list) {
    const sourceDef = entry?.source ?? {}
    const destinationDef = entry?.destination ?? {}
    const destinationName = str(destinationDef.machineName ?? destinationDef.machine_name ?? destinationDef.name)
    const sourceName = str(sourceDef.machineName ?? sourceDef.machine_name ?? sourceDef.name)
    if (destinationName === '' || sourceName === '') throw formsError('映射条目缺少 source/destination')
    if (seenDestinations.has(destinationName)) {
      // 修原件同目的字段 Map.put 覆盖：重复目的具名失败（原字段位置可见）。
      errors.push({ fieldId: destinationName, message: `映射目的字段重复: ${destinationName}（与 ${seenDestinations.get(destinationName)} 冲突）` })
      continue
    }
    seenDestinations.set(destinationName, sourceName)
    const value = Object.prototype.hasOwnProperty.call(source, sourceName) ? source[sourceName] : undefined
    if (value === undefined || value === null) {
      // 修原件映射缺值静默跳过：缺值逐条报告；required 目的算硬错误。
      const report = { fieldId: destinationName, message: `映射源 ${sourceName} 缺少值` }
      if (entry.required === true) errors.push(report)
      else missing.push(destinationName)
      continue
    }
    values[destinationName] = value
  }
  return { values, missing, errors }
}

/* ---------------------------------------------------------------- token 导入归一 ---- */
// 只固定三类 token 语义（SMART_TABLE 值/表行、SIGNATURE_FIELD 签名占位、holder 原节点
// 属性），machineName 优先级照原件；不引入通用 registry、不建第二编辑器。

/** holder resolve 移植：machineName 优先 → name → 转换名回退；0/false 原样不丢；
 * 未命中返回 resolved=false（调用方保原标记并列未解析，不清空正文）。 */
export function resolveHolderToken(params, context) {
  const source = context && typeof context === 'object' ? context : {}
  const machineName = params?.machineName ?? params?.machine_name
  const name = params?.name
  if (machineName !== undefined && machineName !== null && Object.prototype.hasOwnProperty.call(source, machineName)) {
    return { resolved: true, value: source[machineName], key: machineName }
  }
  if (name !== undefined && name !== null && Object.prototype.hasOwnProperty.call(source, name)) {
    return { resolved: true, value: source[name], key: name }
  }
  if (name !== undefined && name !== null) {
    const converted = convertToVariableName(String(name))
    if (converted !== name && Object.prototype.hasOwnProperty.call(source, converted)) {
      return { resolved: true, value: source[converted], key: converted }
    }
  }
  return { resolved: false, value: undefined, key: machineName ?? name ?? '' }
}

/** StringHelper.convert_to_variable_name 等价：CamelCase/空格 → snake_case。 */
function convertToVariableName(name) {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .replace(/ /g, '_')
    .toLowerCase()
}

/** smart_table resolve 移植：machineName 优先 → tableName 回退；validate_table_map
 * 等价（必须 { type:'table', rows:[...] }），不合法或缺表返回 null（缺表数据不让模板表消失）。 */
export function resolveSmartTableToken(params, context) {
  const source = context && typeof context === 'object' ? context : {}
  const machineName = params?.machineName ?? params?.machine_name
  const tableName = params?.tableName ?? params?.table_name
  let data
  if (machineName !== undefined && machineName !== null && Object.prototype.hasOwnProperty.call(source, machineName)) {
    data = source[machineName]
  } else if (tableName !== undefined && tableName !== null && Object.prototype.hasOwnProperty.call(source, tableName)) {
    data = source[tableName]
  } else {
    data = null
  }
  if (data === null || data === undefined) return null
  if (typeof data === 'object' && !Array.isArray(data) && data.type === 'table' && Array.isArray(data.rows)) return data
  return null
}

/**
 * smart_table markdown render 移植（补原件缺陷：原 MD 输出无分隔行、无竖线转义；
 * 本函数输出标准 MD 表：表头/分隔行/数据行/footer，| 与换行转义，0/false 原样字符串化）。
 * data=null 时返回 undefined（调用方保留原 token，不让表消失为空串）。
 */
export function renderSmartTableMarkdown(data) {
  if (data === null || data === undefined) return undefined
  const escapeCell = (value) => String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
  const headers = Array.isArray(data.headers) ? data.headers : []
  const rows = Array.isArray(data.rows) ? data.rows : []
  const footer = Array.isArray(data.footer) && data.footer.length > 0 ? data.footer : null
  const lines = []
  lines.push(`| ${headers.map(escapeCell).join(' | ')} |`)
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`)
  for (const row of rows) lines.push(`| ${row.map(escapeCell).join(' | ')} |`)
  if (footer) lines.push(`| ${footer.map(escapeCell).join(' | ')} |`)
  return `\n${lines.join('\n')}\n`
}

/**
 * 旧 response-schema 模板 token 导入归一：tokens 数组逐个按类型分发到当前 Word 模板值/表行/
 * 签名占位。未知类型列 unresolved（保原标记，不显示已签署，不静默丢弃）。
 * @param {Array<{ type: string, params?: object }>} tokens
 * @param {{ context?: Record<string, any> }} [options] - context=SMART_TABLE 表数据与
 *   holder 值共享的数据面（键=machineName/表名/字段名）。
 * @returns {{ values: Record<string, any>, signatures: object[], unresolved: object[], markdown: Record<string, string> }}
 */
export function normalizeTokenImport(tokens, options = {}) {
  const context = options.context ?? {}
  const values = {}
  const markdown = {}
  const signatures = []
  const unresolved = []
  for (const token of Array.isArray(tokens) ? tokens : []) {
    const type = str(token?.type)
    const params = token?.params ?? {}
    if (type === 'SMART_TABLE') {
      const data = resolveSmartTableToken(params, context)
      const key = str(params.machineName ?? params.machine_name ?? params.tableName ?? params.table_name)
      if (data === null) {
        // 缺表数据：不产生假空表，token 进 unresolved 保原样（模板表不消失）。
        unresolved.push({ type, key, reason: '缺少表数据' })
        continue
      }
      values[key] = data
      const md = renderSmartTableMarkdown(data)
      if (md !== undefined) markdown[key] = md
    } else if (type === 'SIGNATURE_FIELD') {
      // 签名只占位置/尺寸，未签署状态明确；绝不产出「已签署」。
      signatures.push({
        machineName: str(params.machineName ?? params.machine_name ?? params.name),
        name: str(params.name),
        width: params.width ?? null,
        height: params.height ?? null,
        signed: false,
      })
    } else if (type === 'HOLDER') {
      const result = resolveHolderToken(params, context)
      const key = str(params.machineName ?? params.machine_name ?? params.name)
      if (!result.resolved) unresolved.push({ type, key, reason: '缺少字段值' })
      else values[key] = result.value
    } else {
      unresolved.push({ type: type === '' ? '未知' : type, key: str(params.machineName ?? params.machine_name ?? params.name ?? ''), reason: `不支持的 token 类型: ${type === '' ? '（空）' : type}` })
    }
  }
  return { values, signatures, unresolved, markdown }
}

/* ---------------------------------------------------------------- 路由挂载 ---- */

/**
 * Mount the /forms/*、/content-types/* routes on the shared apiRoute channel.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ formsService: ReturnType<typeof createFormsService>, apiRoute: Function, json: Function }} input
 */
export function mountFormsRoutes(ctx, { formsService, apiRoute, json }) {
  apiRoute('/forms/field-types/create', ['POST'], async (request) => json({ ok: true, fieldType: formsService.createFieldType(await request.json()) }))
  apiRoute('/forms/field-types/list', ['GET', 'HEAD'], async () => json({ ok: true, fieldTypes: formsService.listFieldTypes() }))
  apiRoute('/forms/field-types/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, fieldType: formsService.updateFieldType(body.id, body.patch ?? {}) })
  })
  apiRoute('/forms/field-types/delete', ['POST'], async (request) => json(formsService.deleteFieldType((await request.json()).id)))
  apiRoute('/forms/fields/create', ['POST'], async (request) => json({ ok: true, field: formsService.createField(await request.json()) }))
  apiRoute('/forms/fields/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, fields: formsService.listFields(url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/forms/fields/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, field: formsService.getField(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/forms/fields/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, field: formsService.updateField(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/forms/fields/delete', ['POST'], async (request) => {
    const body = await request.json()
    return json(formsService.deleteField(body.id, body.workspaceId))
  })
  apiRoute('/content-types/create', ['POST'], async (request) => json({ ok: true, contentType: formsService.createContentType(await request.json()) }))
  apiRoute('/content-types/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, contentTypes: formsService.listContentTypes(url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/content-types/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, contentType: formsService.getContentType(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/content-types/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, contentType: formsService.updateContentType(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/content-types/delete', ['POST'], async (request) => {
    const body = await request.json()
    return json(formsService.deleteContentType(body.id, body.workspaceId))
  })
  apiRoute('/content-types/fields/add', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, field: formsService.addContentTypeField(body.contentTypeId, body.workspaceId, body.field ?? {}) })
  })
  apiRoute('/content-types/fields/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, field: formsService.updateContentTypeField(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/content-types/fields/remove', ['POST'], async (request) => {
    const body = await request.json()
    return json(formsService.removeContentTypeField(body.id, body.workspaceId))
  })
  apiRoute('/forms/create', ['POST'], async (request) => json({ ok: true, form: formsService.createForm(await request.json()) }))
  apiRoute('/forms/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, forms: formsService.listForms(url.searchParams.get('workspaceId') ?? '', { kind: url.searchParams.get('kind') ?? '' }) })
  })
  apiRoute('/forms/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, form: formsService.getForm(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/forms/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, form: formsService.updateForm(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/forms/delete', ['POST'], async (request) => {
    const body = await request.json()
    return json(formsService.deleteForm(body.id, body.workspaceId))
  })
  apiRoute('/forms/entries/create', ['POST'], async (request) => {
    const body = await request.json()
    return json(formsService.createFormEntry(body.formId, body.workspaceId, { data: body.data, materials: body.materials }))
  })
  apiRoute('/forms/entries/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, entry: formsService.getFormEntry(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/forms/entries/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, entries: formsService.listFormEntries(url.searchParams.get('formId') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/forms/mappings/create', ['POST'], async (request) => json({ ok: true, mapping: formsService.createFormMapping(await request.json()) }))
  apiRoute('/forms/mappings/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, mapping: formsService.getFormMapping(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/forms/mappings/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, mappings: formsService.listFormMappings(url.searchParams.get('formId') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/forms/mappings/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, mapping: formsService.updateFormMapping(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/forms/transform', ['POST'], async (request) => {
    const body = await request.json()
    const mappingRecord = formsService.getFormMapping(body.mappingId, body.workspaceId)
    const result = transformDataByMapping(mappingRecord.mapping, body.data ?? {})
    return json({ ok: result.errors.length === 0, ...result })
  })
  apiRoute('/forms/validate', ['POST'], async (request) => {
    const body = await request.json()
    // 收两种形：response-schema 原形 { validation: { rule, value }, error_message, field_id }
    // 与裸规则形 { rule, value, error_message?, field_id? }（外层或内层任一）。
    const spec = body?.validation ?? {}
    const validation = spec.validation ? spec : {
      validation: spec,
      error_message: body?.error_message ?? body?.errorMessage ?? spec.error_message ?? spec.errorMessage,
      field_id: body?.field_id ?? body?.fieldId ?? spec.field_id ?? spec.fieldId,
    }
    return json(validateField(validation, body.value, { context: body.context ?? {} }))
  })
  apiRoute('/forms/tokens/normalize', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, ...normalizeTokenImport(body.tokens, { context: body.context ?? {} }) })
  })
  apiRoute('/forms/collections/create', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, form: formsService.createForm({ ...body, kind: 'collection' }) })
  })
  apiRoute('/themes/create', ['POST'], async (request) => json({ ok: true, theme: formsService.createTheme(await request.json()) }))
  apiRoute('/themes/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, theme: formsService.getTheme(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/themes/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, themes: formsService.listThemes(url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/themes/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, theme: formsService.updateTheme(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/themes/delete', ['POST'], async (request) => {
    const body = await request.json()
    return json(formsService.deleteTheme(body.id, body.workspaceId))
  })
  apiRoute('/frames/create', ['POST'], async (request) => json({ ok: true, frame: formsService.createFrame(await request.json()) }))
  apiRoute('/frames/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, frame: formsService.getFrame(url.searchParams.get('id') ?? '', url.searchParams.get('workspaceId') ?? '') })
  })
  apiRoute('/frames/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, frames: formsService.listFrames(url.searchParams.get('workspaceId') ?? '', url.searchParams.get('templateId') ?? '') })
  })
  apiRoute('/frames/update', ['POST'], async (request) => {
    const body = await request.json()
    return json({ ok: true, frame: formsService.updateFrame(body.id, body.workspaceId, body.patch ?? {}) })
  })
  apiRoute('/frames/delete', ['POST'], async (request) => {
    const body = await request.json()
    return json(formsService.deleteFrame(body.id, body.workspaceId))
  })
  apiRoute('/frames/check-mapping', ['POST'], async (request) => {
    const body = await request.json()
    const frame = formsService.getFrame(body.frameId, body.workspaceId)
    return json(checkFrameMapping(frame, body.contentTypeFields ?? [], body.mapping ?? []))
  })
  apiRoute('/frames/transform', ['POST'], async (request) => {
    const body = await request.json()
    const frame = formsService.getFrame(body.frameId, body.workspaceId)
    return json(transformFrameData(frame.frameMapping, body.data ?? {}))
  })
}
