import { docsError, nowIso } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { assertKnownRules, buildValidations, normalizeMachineName, toStr } from './validation.js'
import { toContentTypeField, toField, toFieldDefinition, toFieldType, toObj } from './schema.js'

export function resolveFieldBinding(h, workspaceId, input, createField) {
  const fieldId = toStr(input.fieldId ?? input.field_id)
  let fieldRow
  if (fieldId !== '') {
    fieldRow = h.getById('docs_fields', fieldId)
    if (fieldRow === undefined) throw docsError(`共享字段不存在: ${fieldId}`)
    if (fieldRow.workspace_id !== workspaceId) throw docsError(`共享字段 ${fieldId} 不属于该 workspace，拒绝绑定`, 403)
  } else {
    fieldRow = toFieldDefinition(createField({ workspaceId, fieldTypeId: input.fieldTypeId, name: input.name, defaultValue: input.defaultValue }))
  }
  const fieldTypeRow = h.getById('docs_field_types', fieldRow.field_type_id)
  const ftMeta = fieldTypeRow === undefined ? undefined : toObj(fieldTypeRow.meta)
  const allowed = ftMeta === undefined ? undefined : (ftMeta.allowedValidations ?? ftMeta.allowed_validations)
  const rawValidations = Array.isArray(input.validations) ? input.validations : []
  const validations = buildValidations(rawValidations, input.required === true)
  assertKnownRules(validations)
  if (allowed !== undefined) {
    for (const v of rawValidations) {
      const rule = toStr(v?.validation?.rule ?? v?.rule)
      if (rule !== '' && !allowed.includes(rule)) throw docsError(`字段类型 ${fieldTypeRow.name} 不允许验证规则: ${rule}`)
    }
  }
  return { fieldRow, fieldTypeRow, validations }
}

function createFieldType(h, input = {}) {
  const name = toStr(input.name).trim()
  if (name === '') throw docsError('字段类型名称不能为空')
  const meta = input.meta ?? {}
  if (typeof meta !== 'object' || Array.isArray(meta)) throw docsError('meta 必须是对象')
  const allowed = meta.allowedValidations ?? meta.allowed_validations
  if (allowed !== undefined && !Array.isArray(allowed)) throw docsError('meta.allowedValidations 必须是数组')
  const ts = nowIso()
  const id = newId('fieldtype')
  h.db.prepare('INSERT INTO docs_field_types (id, name, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, name, JSON.stringify(meta), ts, ts)
  return toFieldType(h.getById('docs_field_types', id))
}

function updateFieldType(h, id, patch = {}) {
  const existing = h.getById('docs_field_types', id)
  if (existing === undefined) throw docsError(`无效字段类型: ${toStr(id)}`, 404)
  const fields = [], params = []
  if (patch.name !== undefined) {
    const name = toStr(patch.name).trim()
    if (name === '') throw docsError('字段类型名称不能为空')
    fields.push('name = ?'); params.push(name)
  }
  if (patch.meta !== undefined) {
    if (typeof patch.meta !== 'object' || Array.isArray(patch.meta)) throw docsError('meta 必须是对象')
    fields.push('meta = ?'); params.push(JSON.stringify(patch.meta))
  }
  h.applyUpdate('docs_field_types', existing.id, fields, params)
  return toFieldType(h.getById('docs_field_types', existing.id))
}

function deleteFieldType(h, id) {
  const existing = h.getById('docs_field_types', id)
  if (existing === undefined) throw docsError(`无效字段类型: ${toStr(id)}`, 404)
  const used = Number(h.db.prepare('SELECT COUNT(*) AS n FROM docs_fields WHERE field_type_id = ?').get(existing.id).n)
  if (used > 0) throw docsError(`字段类型仍被 ${used} 个共享字段使用，先解除引用再删除`)
  h.db.prepare('DELETE FROM docs_field_types WHERE id = ?').run(existing.id)
  return { ok: true, id: existing.id }
}

function createField(h, input = {}) {
  const workspaceId = toStr(input.workspaceId ?? input.workspace_id)
  if (workspaceId === '') throw docsError('缺少 workspaceId')
  const fieldType = h.resolveFieldType(input)
  const name = toStr(input.name).trim()
  if (name === '') throw docsError('字段名称不能为空')
  const ts = nowIso(), id = newId('field')
  h.db.prepare('INSERT INTO docs_fields (id, workspace_id, field_type_id, name, default_value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, workspaceId, fieldType.id, name, input.defaultValue === undefined ? null : JSON.stringify(input.defaultValue), ts, ts)
  return toField(h.getById('docs_fields', id))
}

function updateField(h, id, workspaceId, patch = {}) {
  const existing = h.assertWorkspace(h.getById('docs_fields', id), workspaceId, '共享字段')
  const fields = [], params = []
  if (patch.name !== undefined) {
    const name = toStr(patch.name).trim()
    if (name === '') throw docsError('字段名称不能为空')
    fields.push('name = ?'); params.push(name)
  }
  if (patch.defaultValue !== undefined || patch.default_value !== undefined) {
    const val = patch.defaultValue ?? patch.default_value
    fields.push('default_value = ?'); params.push(val === null ? null : JSON.stringify(val))
  }
  h.applyUpdate('docs_fields', existing.id, fields, params)
  return toField(h.getById('docs_fields', existing.id))
}

function deleteField(h, id, workspaceId) {
  const existing = h.assertWorkspace(h.getById('docs_fields', id), workspaceId, '共享字段')
  const used = Number(h.db.prepare('SELECT COUNT(*) AS n FROM docs_content_type_fields WHERE field_id = ?').get(existing.id).n)
  if (used > 0) throw docsError(`共享字段仍被 ${used} 个内容类型绑定，先在内容类型里解除绑定`)
  h.db.prepare('DELETE FROM docs_fields WHERE id = ?').run(existing.id)
  return { ok: true, id: existing.id }
}

function getContentType(h, id, workspaceId) {
  const row = h.assertWorkspace(h.getById('docs_content_types', id), workspaceId, '内容类型')
  const fields = h.db.prepare('SELECT * FROM docs_content_type_fields WHERE content_type_id = ? ORDER BY order_no, created_at').all(row.id)
  return {
    id: row.id, workspaceId: row.workspace_id, name: row.name, prefix: row.prefix,
    templateId: row.template_id, themeId: row.theme_id, fields: fields.map(toContentTypeField),
    created_at: row.created_at, updated_at: row.updated_at,
  }
}

function addContentTypeField(h, contentTypeId, workspaceId, input = {}) {
  const ctRow = h.assertWorkspace(h.getById('docs_content_types', contentTypeId), workspaceId, '内容类型')
  const { fieldRow, validations } = resolveFieldBinding(h, workspaceId, input, (inp) => createField(h, inp))
  const machineName = normalizeMachineName(input.machineName ?? input.machine_name ?? fieldRow.name)
  const dup = h.db.prepare('SELECT id FROM docs_content_type_fields WHERE content_type_id = ? AND machine_name = ?').get(ctRow.id, machineName)
  if (dup !== undefined && dup.id !== toStr(input.id)) throw docsError(`machineName 在该内容类型中重复: ${machineName}`)
  const ts = nowIso(), id = newId('ctfield')
  h.db.prepare(`INSERT INTO docs_content_type_fields
    (id, content_type_id, field_id, machine_name, display_name, order_no, required, validations, meta, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, ctRow.id, fieldRow.id, machineName, toStr(input.displayName ?? input.display_name ?? fieldRow.name),
      Number(input.order ?? 0), input.required === true ? 1 : 0, JSON.stringify(validations),
      JSON.stringify(input.meta ?? {}), ts, ts)
  return toContentTypeField(h.getById('docs_content_type_fields', id))
}

function createContentType(h, input = {}) {
  const workspaceId = toStr(input.workspaceId ?? input.workspace_id)
  if (workspaceId === '') throw docsError('缺少 workspaceId')
  const name = toStr(input.name).trim()
  if (name === '') throw docsError('内容类型名称不能为空')
  const fields = Array.isArray(input.fields) ? input.fields : []
  return h.run(() => {
    const ts = nowIso(), id = newId('contenttype')
    h.db.prepare('INSERT INTO docs_content_types (id, workspace_id, name, prefix, template_id, theme_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, workspaceId, name, toStr(input.prefix), toStr(input.templateId ?? input.template_id), toStr(input.themeId ?? input.theme_id), ts, ts)
    for (const f of fields) addContentTypeField(h, id, workspaceId, f)
    return getContentType(h, id, workspaceId)
  })
}

function updateContentType(h, id, workspaceId, patch = {}) {
  const existing = h.assertWorkspace(h.getById('docs_content_types', id), workspaceId, '内容类型')
  const fields = [], params = []
  if (patch.name !== undefined) {
    const name = toStr(patch.name).trim()
    if (name === '') throw docsError('内容类型名称不能为空')
    fields.push('name = ?'); params.push(name)
  }
  if (patch.prefix !== undefined) { fields.push('prefix = ?'); params.push(toStr(patch.prefix)) }
  if (patch.templateId !== undefined || patch.template_id !== undefined) {
    fields.push('template_id = ?'); params.push(toStr(patch.templateId ?? patch.template_id))
  }
  if (patch.themeId !== undefined || patch.theme_id !== undefined) {
    const themeId = toStr(patch.themeId ?? patch.theme_id)
    if (themeId !== '') h.assertWorkspace(h.getById('docs_themes', themeId), workspaceId, '主题')
    fields.push('theme_id = ?'); params.push(themeId)
  }
  h.applyUpdate('docs_content_types', existing.id, fields, params)
  return getContentType(h, existing.id, workspaceId)
}

function updateContentTypeField(h, id, workspaceId, patch = {}) {
  const row = h.getById('docs_content_type_fields', id)
  if (row === undefined) throw docsError(`内容类型字段不存在: ${toStr(id)}`, 404)
  h.assertWorkspace(h.getById('docs_content_types', row.content_type_id), workspaceId, '内容类型')
  if (patch.machineName !== undefined || patch.machine_name !== undefined) {
    if (toStr(patch.machineName ?? patch.machine_name) !== row.machine_name) {
      throw docsError(`machineName 是映射稳定键，不可改: ${row.machine_name}（改展示名请用 displayName）`)
    }
  }
  const fields = [], params = []
  if (patch.displayName !== undefined || patch.display_name !== undefined) {
    fields.push('display_name = ?'); params.push(toStr(patch.displayName ?? patch.display_name))
  }
  if (patch.required !== undefined) { fields.push('required = ?'); params.push(patch.required === true ? 1 : 0) }
  if (patch.order !== undefined) { fields.push('order_no = ?'); params.push(Number(patch.order) || 0) }
  if (patch.validations !== undefined) {
    assertKnownRules(patch.validations)
    const req = patch.required === undefined ? Number(row.required) === 1 : patch.required === true
    fields.push('validations = ?'); params.push(JSON.stringify(buildValidations(patch.validations, req)))
  }
  h.applyUpdate('docs_content_type_fields', row.id, fields, params)
  return toContentTypeField(h.getById('docs_content_type_fields', row.id))
}

export function createCatalogMethods(h) {
  return {
    createFieldType: (input) => createFieldType(h, input),
    listFieldTypes: () => h.db.prepare('SELECT * FROM docs_field_types ORDER BY created_at DESC').all().map(toFieldType),
    getFieldType: (idOrName) => {
      const row = h.getById('docs_field_types', idOrName) ?? h.db.prepare('SELECT * FROM docs_field_types WHERE name = ?').get(toStr(idOrName))
      if (row === undefined) throw docsError(`无效字段类型: ${toStr(idOrName)}`, 404)
      return toFieldType(row)
    },
    updateFieldType: (id, patch) => updateFieldType(h, id, patch),
    deleteFieldType: (id) => deleteFieldType(h, id),
    createField: (input) => createField(h, input),
    updateField: (id, ws, patch) => updateField(h, id, ws, patch),
    getField: (id, ws) => toField(h.assertWorkspace(h.getById('docs_fields', id), ws, '共享字段')),
    listFields: (ws) => h.db.prepare('SELECT * FROM docs_fields WHERE workspace_id = ? ORDER BY created_at DESC').all(toStr(ws)).map(toField),
    deleteField: (id, ws) => deleteField(h, id, ws),
    createContentType: (input) => createContentType(h, input),
    getContentType: (id, ws) => getContentType(h, id, ws),
    listContentTypes: (ws) => h.db.prepare('SELECT id FROM docs_content_types WHERE workspace_id = ? ORDER BY created_at DESC').all(toStr(ws)).map((r) => getContentType(h, r.id, ws)),
    updateContentType: (id, ws, patch) => updateContentType(h, id, ws, patch),
    deleteContentType: (id, ws) => {
      const existing = h.assertWorkspace(h.getById('docs_content_types', id), ws, '内容类型')
      return h.run(() => {
        h.db.prepare('DELETE FROM docs_content_type_fields WHERE content_type_id = ?').run(existing.id)
        h.db.prepare('DELETE FROM docs_content_types WHERE id = ?').run(existing.id)
        return { ok: true, id: existing.id }
      })
    },
    addContentTypeField: (ctId, ws, input) => addContentTypeField(h, ctId, ws, input),
    updateContentTypeField: (id, ws, patch) => updateContentTypeField(h, id, ws, patch),
    removeContentTypeField: (id, ws) => {
      const row = h.getById('docs_content_type_fields', id)
      if (row === undefined) throw docsError(`内容类型字段不存在: ${toStr(id)}`, 404)
      h.assertWorkspace(h.getById('docs_content_types', row.content_type_id), ws, '内容类型')
      h.db.prepare('DELETE FROM docs_content_type_fields WHERE id = ?').run(row.id)
      return { ok: true, id: row.id }
    },
  }
}
