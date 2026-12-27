import { docsError, nowIso } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { assertKnownRules, normalizeMachineName, toStr, validateEntryField } from './validation.js'
import { toEntry, toForm, toFormField, toFrame, toMapping, toTheme } from './schema.js'
import { resolveFieldBinding } from './catalog.js'
import { assertFrameFieldNamesUnique } from './tokens-and-mapping.js'

function getForm(h, id, ws) {
  const row = h.assertWorkspace(h.getById('docs_forms', id), ws, '表单')
  const fields = h.db.prepare('SELECT * FROM docs_form_fields WHERE form_id = ? ORDER BY order_no, created_at').all(row.id)
  return { ...toForm(row), fields: fields.map(toFormField) }
}

function addFormField(h, formId, ws, input, createField) {
  const formRow = h.assertWorkspace(h.getById('docs_forms', formId), ws, '表单')
  const { fieldRow, fieldTypeRow, validations } = resolveFieldBinding(h, ws, input, createField)
  const machineName = input.machineName === undefined && input.machine_name === undefined
    ? '' : normalizeMachineName(input.machineName ?? input.machine_name)
  const ts = nowIso(), id = newId('formfield')
  h.db.prepare(`INSERT INTO docs_form_fields
    (id, form_id, field_id, machine_name, order_no, validations, field_type, meta, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, formRow.id, fieldRow.id, machineName, Number(input.order ?? 0), JSON.stringify(validations),
      toStr(input.fieldType ?? input.field_type ?? (fieldTypeRow?.name ?? '')), JSON.stringify(input.meta ?? {}), ts, ts)
  return toFormField(h.getById('docs_form_fields', id))
}

function createForm(h, input, createField) {
  const ws = toStr(input.workspaceId ?? input.workspace_id)
  if (ws === '') throw docsError('缺少 workspaceId')
  const name = toStr(input.name).trim()
  if (name === '') throw docsError('表单名称不能为空')
  const kind = toStr(input.kind || 'template')
  if (!['template', 'collection'].includes(kind)) throw docsError(`kind 只能是 template/collection: ${kind}`)
  const fields = Array.isArray(input.fields) ? input.fields : []
  return h.run(() => {
    const ts = nowIso(), id = newId('form')
    h.db.prepare('INSERT INTO docs_forms (id, workspace_id, name, description, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, ws, name, toStr(input.description), kind, ts, ts)
    fields.forEach((f, i) => addFormField(h, id, ws, { ...f, order: f.order ?? i + 1 }, createField))
    return getForm(h, id, ws)
  })
}

function syncFormFields(h, formId, ws, entries, createField) {
  const isDeleteOnly = (e) => e && toStr(e.fieldId ?? e.field_id) !== '' && Object.keys(e).length === 1
  for (const e of entries) {
    if (isDeleteOnly(e)) h.db.prepare('DELETE FROM docs_form_fields WHERE form_id = ? AND field_id = ?').run(formId, toStr(e.fieldId ?? e.field_id))
  }
  entries.filter((e) => !isDeleteOnly(e)).forEach((entry, index) => {
    const fieldId = toStr(entry?.fieldId ?? entry?.field_id)
    const existing = fieldId === '' ? undefined : h.db.prepare('SELECT * FROM docs_form_fields WHERE form_id = ? AND field_id = ?').get(formId, fieldId)
    if (existing !== undefined) {
      const updates = [], values = []
      if (entry.machineName !== undefined || entry.machine_name !== undefined) {
        updates.push('machine_name = ?'); values.push(normalizeMachineName(entry.machineName ?? entry.machine_name))
      }
      if (entry.validations !== undefined) {
        assertKnownRules(entry.validations)
        updates.push('validations = ?'); values.push(JSON.stringify(entry.validations))
      }
      updates.push('order_no = ?'); values.push(Number(entry.order ?? index + 1))
      h.applyUpdate('docs_form_fields', existing.id, updates, values)
    } else {
      addFormField(h, formId, ws, { ...entry, order: entry.order ?? index + 1 }, createField)
    }
  })
  h.db.prepare('UPDATE docs_forms SET updated_at = ? WHERE id = ?').run(nowIso(), formId)
}

function updateForm(h, id, ws, patch, createField) {
  const existing = h.assertWorkspace(h.getById('docs_forms', id), ws, '表单')
  const fields = [], params = []
  if (patch.name !== undefined) {
    const name = toStr(patch.name).trim()
    if (name === '') throw docsError('表单名称不能为空')
    fields.push('name = ?'); params.push(name)
  }
  if (patch.description !== undefined) { fields.push('description = ?'); params.push(toStr(patch.description)) }
  h.applyUpdate('docs_forms', existing.id, fields, params)
  if (Array.isArray(patch.fields)) syncFormFields(h, existing.id, ws, patch.fields, createField)
  return getForm(h, existing.id, ws)
}

function createFormEntry(h, formId, ws, input = {}) {
  const form = getForm(h, formId, ws)
  const fieldById = new Map(form.fields.map((f) => [f.fieldId, f]))
  const dataMap = {}
  for (const item of Array.isArray(input.data) ? input.data : []) {
    const key = toStr(item?.fieldId ?? item?.field_id)
    if (key === '') throw docsError('条目数据缺少 fieldId')
    if (!fieldById.has(key)) throw docsError(`条目字段不在表单定义中: ${key}`)
    const field = fieldById.get(key)
    const displayKey = field.machineName !== '' ? field.machineName : (fieldById.get(key)?.fieldId ?? '')
    if (displayKey !== '') dataMap[displayKey] = item?.value
    dataMap[key] = item?.value
  }
  const fieldErrors = []
  for (const field of form.fields) {
    const lookupKey = field.machineName !== '' ? field.machineName : field.fieldId
    const value = Object.prototype.hasOwnProperty.call(dataMap, lookupKey) ? dataMap[lookupKey] : undefined
    const res = validateEntryField(field, value, dataMap)
    if (!res.ok) fieldErrors.push({ fieldId: field.fieldId, machineName: field.machineName, message: res.message })
  }
  if (fieldErrors.length > 0) return { ok: false, fieldErrors }
  const ts = nowIso(), id = newId('entry')
  const snapshot = form.fields.map((f) => ({ fieldId: f.fieldId, machineName: f.machineName, order: f.order, validations: f.validations }))
  const materials = Array.isArray(input.materials) ? input.materials : []
  h.db.prepare('INSERT INTO docs_form_entries (id, form_id, workspace_id, status, data, snapshot, materials, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, form.id, ws, 'draft', JSON.stringify(dataMap), JSON.stringify(snapshot), JSON.stringify(materials), ts)
  return { ok: true, entry: toEntry(h.getById('docs_form_entries', id)) }
}

function createFormMapping(h, input = {}) {
  const ws = toStr(input.workspaceId ?? input.workspace_id)
  const form = getForm(h, input.formId ?? input.form_id, ws)
  const mapping = Array.isArray(input.mapping) ? input.mapping : []
  if (mapping.length === 0) throw docsError('映射不能为空')
  for (const e of mapping) {
    const s = e?.source ?? {}, d = e?.destination ?? {}
    if (toStr(s.machineName ?? s.machine_name ?? s.name) === '') throw docsError('映射缺少 source')
    if (toStr(d.machineName ?? d.machine_name ?? d.name) === '') throw docsError('映射缺少 destination')
  }
  const ts = nowIso(), id = newId('mapping')
  h.db.prepare(`INSERT INTO docs_form_mappings
    (id, form_id, workspace_id, target_template_id, target_content_type_id, mapping, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, form.id, ws, toStr(input.targetTemplateId ?? input.target_template_id),
      toStr(input.targetContentTypeId ?? input.target_content_type_id), JSON.stringify(mapping), ts, ts)
  return toMapping(h.getById('docs_form_mappings', id))
}

function updateFormMapping(h, id, ws, patch = {}) {
  const existing = h.assertWorkspace(h.getById('docs_form_mappings', id), ws, '映射')
  const fields = [], params = []
  if (patch.mapping !== undefined) {
    if (!Array.isArray(patch.mapping) || patch.mapping.length === 0) throw docsError('映射不能为空')
    fields.push('mapping = ?'); params.push(JSON.stringify(patch.mapping))
  }
  if (patch.targetTemplateId !== undefined || patch.target_template_id !== undefined) {
    fields.push('target_template_id = ?'); params.push(toStr(patch.targetTemplateId ?? patch.target_template_id))
  }
  if (patch.targetContentTypeId !== undefined || patch.target_content_type_id !== undefined) {
    fields.push('target_content_type_id = ?'); params.push(toStr(patch.targetContentTypeId ?? patch.target_content_type_id))
  }
  h.applyUpdate('docs_form_mappings', existing.id, fields, params)
  return toMapping(h.getById('docs_form_mappings', existing.id))
}

function createTheme(h, input = {}) {
  const ws = toStr(input.workspaceId ?? input.workspace_id)
  if (ws === '') throw docsError('缺少 workspaceId')
  const name = toStr(input.name).trim()
  if (name === '') throw docsError('主题名称不能为空')
  const typescale = input.typescale ?? {}
  if (typeof typescale !== 'object' || Array.isArray(typescale)) throw docsError('typescale 必须是对象')
  const ts = nowIso(), id = newId('theme')
  h.db.prepare(`INSERT INTO docs_themes
    (id, workspace_id, name, font_east_asia, font_latin, body_color, primary_color, secondary_color, typescale, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, ws, name, toStr(input.fontEastAsia ?? input.font_east_asia), toStr(input.fontLatin ?? input.font_latin),
      toStr(input.bodyColor ?? input.body_color), toStr(input.primaryColor ?? input.primary_color),
      toStr(input.secondaryColor ?? input.secondary_color), JSON.stringify(typescale), ts, ts)
  return toTheme(h.getById('docs_themes', id))
}

const THEME_COLS = {
  name: 'name', fontEastAsia: 'font_east_asia', font_east_asia: 'font_east_asia',
  fontLatin: 'font_latin', font_latin: 'font_latin', bodyColor: 'body_color', body_color: 'body_color',
  primaryColor: 'primary_color', primary_color: 'primary_color', secondaryColor: 'secondary_color', secondary_color: 'secondary_color',
}

function updateTheme(h, id, ws, patch = {}) {
  const existing = h.assertWorkspace(h.getById('docs_themes', id), ws, '主题')
  const fields = [], params = []
  for (const [k, col] of Object.entries(THEME_COLS)) {
    if (patch[k] !== undefined) { fields.push(`${col} = ?`); params.push(toStr(patch[k])) }
  }
  if (patch.typescale !== undefined) {
    if (typeof patch.typescale !== 'object' || Array.isArray(patch.typescale)) throw docsError('typescale 必须是对象')
    fields.push('typescale = ?'); params.push(JSON.stringify(patch.typescale))
  }
  h.applyUpdate('docs_themes', existing.id, fields, params)
  return toTheme(h.getById('docs_themes', existing.id))
}

function createFrame(h, input = {}) {
  const ws = toStr(input.workspaceId ?? input.workspace_id)
  if (ws === '') throw docsError('缺少 workspaceId')
  const name = toStr(input.name).trim()
  if (name === '') throw docsError('frame 名称不能为空')
  const type = toStr(input.type || 'typst')
  if (!['typst', 'latex'].includes(type)) throw docsError(`type 只能是 typst/latex: ${type}`)
  const fields = Array.isArray(input.fields) ? input.fields.map((e) => toStr(e)) : []
  if (fields.length === 0) throw docsError('frame 字段清单不能为空')
  assertFrameFieldNamesUnique(fields)
  const ts = nowIso(), id = newId('frame')
  h.db.prepare('INSERT INTO docs_frames (id, template_id, workspace_id, name, type, fields, frame_mapping, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(id, toStr(input.templateId ?? input.template_id), ws, name, type, JSON.stringify(fields), JSON.stringify(input.frameMapping ?? []), ts, ts)
  return toFrame(h.getById('docs_frames', id))
}

function updateFrame(h, id, ws, patch = {}) {
  const existing = h.assertWorkspace(h.getById('docs_frames', id), ws, 'frame')
  const incoming = Array.isArray(patch.fields) ? patch.fields.map((e) => toStr(e)) : undefined
  if (incoming !== undefined && [...existing.fields].sort().join('\n') !== [...incoming].sort().join('\n')) {
    assertFrameFieldNamesUnique(incoming)
    const ts = nowIso(), nextId = newId('frame')
    const ver = Number(h.db.prepare('SELECT MAX(version) AS v FROM docs_frames WHERE workspace_id = ? AND name = ?').get(ws, existing.name)?.v ?? existing.version) + 1
    h.db.prepare('INSERT INTO docs_frames (id, template_id, workspace_id, name, type, fields, frame_mapping, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(nextId, existing.template_id, ws, existing.name, existing.type, JSON.stringify(incoming), JSON.stringify(patch.frameMapping ?? existing.frameMapping), ver, ts, ts)
    return toFrame(h.getById('docs_frames', nextId))
  }
  const fields = [], params = []
  if (patch.frameMapping !== undefined) { fields.push('frame_mapping = ?'); params.push(JSON.stringify(patch.frameMapping)) }
  if (patch.templateId !== undefined || patch.template_id !== undefined) {
    fields.push('template_id = ?'); params.push(toStr(patch.templateId ?? patch.template_id))
  }
  h.applyUpdate('docs_frames', existing.id, fields, params)
  return toFrame(h.getById('docs_frames', existing.id))
}

function deleteForm(h, id, ws) {
  const existing = h.assertWorkspace(h.getById('docs_forms', id), ws, '表单')
  const entries = Number(h.db.prepare('SELECT COUNT(*) AS n FROM docs_form_entries WHERE form_id = ?').get(existing.id).n)
  if (entries > 0) throw docsError(`表单已有 ${entries} 条填报条目，不能删除（条目历史保留）`)
  return h.run(() => {
    for (const t of ['docs_form_fields', 'docs_form_mappings']) h.db.prepare(`DELETE FROM ${t} WHERE form_id = ?`).run(existing.id)
    h.db.prepare('DELETE FROM docs_forms WHERE id = ?').run(existing.id)
    return { ok: true, id: existing.id }
  })
}

function listForms(h, ws, opts = {}) {
  const kind = toStr(opts.kind)
  const rows = kind === ''
    ? h.db.prepare('SELECT * FROM docs_forms WHERE workspace_id = ? ORDER BY created_at DESC').all(toStr(ws))
    : h.db.prepare('SELECT * FROM docs_forms WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC').all(toStr(ws), kind)
  return rows.map((r) => ({ ...toForm(r), fields: h.db.prepare('SELECT * FROM docs_form_fields WHERE form_id = ? ORDER BY order_no, created_at').all(r.id).map(toFormField) }))
}

export function createFormsAndAssetMethods(h, createField) {
  return {
    createForm: (input = {}) => createForm(h, input, createField),
    getForm: (id, ws) => getForm(h, id, ws),
    listForms: (ws, opts) => listForms(h, ws, opts),
    updateForm: (id, ws, patch = {}) => updateForm(h, id, ws, patch, createField),
    deleteForm: (id, ws) => deleteForm(h, id, ws),
    addFormField: (formId, ws, input = {}) => addFormField(h, formId, ws, input, createField),
    createFormEntry: (formId, ws, input) => createFormEntry(h, formId, ws, input),
    getFormEntry: (id, ws) => {
      const row = h.getById('docs_form_entries', id)
      if (row === undefined) throw docsError(`条目不存在: ${toStr(id)}`, 404)
      return toEntry(h.assertWorkspace(row, ws, '条目'))
    },
    listFormEntries: (formId, ws) => {
      h.assertWorkspace(h.getById('docs_forms', formId), ws, '表单')
      return h.db.prepare('SELECT * FROM docs_form_entries WHERE form_id = ? ORDER BY created_at DESC, rowid DESC').all(toStr(formId)).map(toEntry)
    },
    createFormMapping: (input) => createFormMapping(h, input),
    getFormMapping: (id, ws) => toMapping(h.assertWorkspace(h.getById('docs_form_mappings', id), ws, '映射')),
    updateFormMapping: (id, ws, patch) => updateFormMapping(h, id, ws, patch),
    listFormMappings: (formId, ws) => {
      h.assertWorkspace(h.getById('docs_forms', formId), ws, '表单')
      return h.db.prepare('SELECT * FROM docs_form_mappings WHERE form_id = ? ORDER BY created_at DESC').all(toStr(formId)).map(toMapping)
    },
    createTheme: (input) => createTheme(h, input),
    getTheme: (id, ws) => toTheme(h.assertWorkspace(h.getById('docs_themes', id), ws, '主题')),
    listThemes: (ws) => h.db.prepare('SELECT * FROM docs_themes WHERE workspace_id = ? ORDER BY created_at DESC').all(toStr(ws)).map(toTheme),
    updateTheme: (id, ws, patch) => updateTheme(h, id, ws, patch),
    deleteTheme: (id, ws) => {
      const existing = h.assertWorkspace(h.getById('docs_themes', id), ws, '主题')
      h.db.prepare('DELETE FROM docs_themes WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },
    createFrame: (input) => createFrame(h, input),
    getFrame: (id, ws) => toFrame(h.assertWorkspace(h.getById('docs_frames', id), ws, 'frame')),
    listFrames: (ws, tplId) => (toStr(tplId) === ''
      ? h.db.prepare('SELECT * FROM docs_frames WHERE workspace_id = ? ORDER BY created_at DESC').all(toStr(ws))
      : h.db.prepare('SELECT * FROM docs_frames WHERE workspace_id = ? AND template_id = ? ORDER BY version DESC').all(toStr(ws), toStr(tplId))
    ).map(toFrame),
    updateFrame: (id, ws, patch) => updateFrame(h, id, ws, patch),
    deleteFrame: (id, ws) => {
      const existing = h.assertWorkspace(h.getById('docs_frames', id), ws, 'frame')
      h.db.prepare('DELETE FROM docs_frames WHERE id = ?').run(existing.id)
      return { ok: true, id: existing.id }
    },
  }
}
