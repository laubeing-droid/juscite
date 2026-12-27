import { docsError, nowIso, parseJsonArray, parseJsonObject } from '../shared/utils.js'
import { toStr } from './validation.js'

const FORMS_TABLES_SQL = [
  `CREATE TABLE IF NOT EXISTS docs_field_types (id TEXT PRIMARY KEY, name TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_fields (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, field_type_id TEXT NOT NULL, name TEXT NOT NULL, default_value TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_content_types (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, prefix TEXT NOT NULL DEFAULT '', template_id TEXT NOT NULL DEFAULT '', theme_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_content_type_fields (id TEXT PRIMARY KEY, content_type_id TEXT NOT NULL, field_id TEXT NOT NULL, machine_name TEXT NOT NULL, display_name TEXT NOT NULL DEFAULT '', order_no INTEGER NOT NULL DEFAULT 0, required INTEGER NOT NULL DEFAULT 0, validations TEXT NOT NULL DEFAULT '[]', meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_forms (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'template', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_form_fields (id TEXT PRIMARY KEY, form_id TEXT NOT NULL, field_id TEXT NOT NULL, machine_name TEXT NOT NULL DEFAULT '', order_no INTEGER NOT NULL DEFAULT 0, validations TEXT NOT NULL DEFAULT '[]', field_type TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_form_entries (id TEXT PRIMARY KEY, form_id TEXT NOT NULL, workspace_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', data TEXT NOT NULL DEFAULT '{}', snapshot TEXT NOT NULL DEFAULT '[]', materials TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_form_mappings (id TEXT PRIMARY KEY, form_id TEXT NOT NULL, workspace_id TEXT NOT NULL, target_template_id TEXT NOT NULL DEFAULT '', target_content_type_id TEXT NOT NULL DEFAULT '', mapping TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_themes (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, font_east_asia TEXT NOT NULL DEFAULT '', font_latin TEXT NOT NULL DEFAULT '', body_color TEXT NOT NULL DEFAULT '', primary_color TEXT NOT NULL DEFAULT '', secondary_color TEXT NOT NULL DEFAULT '', typescale TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS docs_frames (id TEXT PRIMARY KEY, template_id TEXT NOT NULL DEFAULT '', workspace_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'typst', fields TEXT NOT NULL DEFAULT '[]', frame_mapping TEXT NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE INDEX IF NOT EXISTS idx_docs_ct_workspace ON docs_content_types(workspace_id);`,
  `CREATE INDEX IF NOT EXISTS idx_docs_ctf_ct ON docs_content_type_fields(content_type_id);`,
  `CREATE INDEX IF NOT EXISTS idx_docs_form_fields_form ON docs_form_fields(form_id);`,
  `CREATE INDEX IF NOT EXISTS idx_docs_entries_form ON docs_form_entries(form_id);`,
]

export function ensureFormsSchema(db) {
  db.exec(FORMS_TABLES_SQL.join('\n'))
  const hasTemplates = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'doc_templates'").get() !== undefined
  if (hasTemplates) {
    const columns = new Set(db.prepare('PRAGMA table_info(doc_templates)').all().map((c) => c.name))
    if (!columns.has('theme_ref')) db.exec("ALTER TABLE doc_templates ADD COLUMN theme_ref TEXT NOT NULL DEFAULT '{}'")
    if (!columns.has('frame_ref')) db.exec("ALTER TABLE doc_templates ADD COLUMN frame_ref TEXT NOT NULL DEFAULT '{}'")
  }
}

export const toObj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : parseJsonObject(v))
export const toArr = (v) => (Array.isArray(v) ? v : parseJsonArray(v))

export const toFieldType = (row) => (row === undefined ? undefined : {
  id: row.id, name: row.name, meta: toObj(row.meta), created_at: row.created_at, updated_at: row.updated_at,
})

export const toField = (row) => (row === undefined ? undefined : {
  id: row.id, workspaceId: row.workspace_id, fieldTypeId: row.field_type_id, name: row.name,
  defaultValue: row.default_value === null || row.default_value === undefined ? undefined : JSON.parse(row.default_value),
  created_at: row.created_at, updated_at: row.updated_at,
})

export const toContentTypeField = (row) => ({
  id: row.id, contentTypeId: row.content_type_id, fieldId: row.field_id, machineName: row.machine_name,
  displayName: row.display_name, order: Number(row.order_no ?? 0), required: Number(row.required) === 1,
  validations: toArr(row.validations), meta: toObj(row.meta),
})

export const toForm = (row) => (row === undefined ? undefined : {
  id: row.id, workspaceId: row.workspace_id, name: row.name, description: row.description,
  kind: row.kind || 'template', created_at: row.created_at, updated_at: row.updated_at,
})

export const toFormField = (row) => ({
  id: row.id, formId: row.form_id, fieldId: row.field_id, machineName: row.machine_name,
  order: Number(row.order_no ?? 0), validations: toArr(row.validations), fieldType: row.field_type, meta: toObj(row.meta),
})

export const toEntry = (row) => (row === undefined ? undefined : {
  id: row.id, formId: row.form_id, workspaceId: row.workspace_id, status: row.status,
  data: toObj(row.data), snapshot: toArr(row.snapshot), materials: toArr(row.materials), created_at: row.created_at,
})

export const toMapping = (row) => (row === undefined ? undefined : {
  id: row.id, formId: row.form_id, workspaceId: row.workspace_id, targetTemplateId: row.target_template_id,
  targetContentTypeId: row.target_content_type_id, mapping: toArr(row.mapping),
  created_at: row.created_at, updated_at: row.updated_at,
})

export const toTheme = (row) => (row === undefined ? undefined : {
  id: row.id, workspaceId: row.workspace_id, name: row.name, fontEastAsia: row.font_east_asia,
  fontLatin: row.font_latin, bodyColor: row.body_color, primaryColor: row.primary_color,
  secondaryColor: row.secondary_color, typescale: toObj(row.typescale),
  created_at: row.created_at, updated_at: row.updated_at,
})

export const toFrame = (row) => (row === undefined ? undefined : {
  id: row.id, templateId: row.template_id, workspaceId: row.workspace_id, name: row.name, type: row.type,
  fields: toArr(row.fields), frameMapping: toArr(row.frame_mapping), version: Number(row.version ?? 1),
  created_at: row.created_at, updated_at: row.updated_at,
})

export const toFieldDefinition = (field) => ({
  id: field.id, workspace_id: field.workspaceId, field_type_id: field.fieldTypeId, name: field.name,
})

export function createFormsDb(db) {
  const getById = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(toStr(id))
  const assertWorkspace = (row, workspaceId, label) => {
    if (row === undefined) throw docsError(`${label}不存在: ${toStr(workspaceId === undefined ? '' : workspaceId)}`, 404)
    if (row.workspace_id !== toStr(workspaceId)) throw docsError(`${label}不属于该 workspace，拒绝访问`, 403)
    return row
  }
  const resolveFieldType = (input) => {
    const key = toStr(input?.fieldTypeId ?? input?.field_type_id ?? input?.name)
    if (key === '') throw docsError('缺少字段类型')
    const row = getById('docs_field_types', key) ?? db.prepare('SELECT * FROM docs_field_types WHERE name = ?').get(key)
    if (row === undefined) throw docsError(`无效字段类型: ${key}`)
    return row
  }
  const run = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try { const v = fn(); db.exec('COMMIT'); return v } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
  }
  const applyUpdate = (table, id, fields, params) => {
    if (fields.length === 0) return
    fields.push('updated_at = ?')
    params.push(nowIso(), id)
    db.prepare(`UPDATE ${table} SET ${fields.join(', ')} WHERE id = ?`).run(...params)
  }
  return { db, getById, assertWorkspace, resolveFieldType, run, applyUpdate }
}
