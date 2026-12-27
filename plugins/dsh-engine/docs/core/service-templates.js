// Template CRUD, cloning, contract catalog, rendering, and export methods for DocsService.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import {
  CONTRACT_DOC_TYPES,
  CONTRACT_DOC_TYPE_LABELS,
  CONTRACT_REVIEW_DOC_TYPE,
  CONTRACT_SUBCATEGORIES,
} from '../upstream/doc-heuristics/contract-doc-types.js'
import { sanitizeTemplateInputs } from '../template-fields-safe.js'
import { str, nowIso, docsError } from '../shared/utils.js'
import {
  BUILTIN_REPORT_TEMPLATES,
  bodyText,
  builtinReportTemplate,
  deriveTitle,
  docsErrorNamed,
  extractPlaceholders,
  newDocsId,
  normalizeExportBlocks,
  normalizePlaceholders,
  normalizeVars,
  parseJsonObjectOrEmpty,
  parseStringArray,
  placeholderPattern,
} from './schemas.js'
import { buildDocx, safeExportName } from './zip-docx.js'

const TEMPLATE_SELECT = `SELECT id, name, kind, body, placeholders, revision, docx_document_id, field_schema,
  title_template, default_values, engine, theme_ref, frame_ref, export_blocks,
  folder_path, contract_subtype, folder_slot, signing_config, email_metadata, created_at, updated_at FROM doc_templates`
const RENDER_SELECT = 'SELECT id, template_id, case_id, title, content, created_at FROM doc_renders'
const VALID_ENGINES = ['text', 'legacy', 'docxtpl', 'mixed']

const toTemplate = (row) => !row ? undefined : {
  id: row.id, name: row.name, kind: row.kind ?? '', body: row.body ?? '',
  placeholders: parseStringArray(row.placeholders), revision: Number(row.revision ?? 1),
  docx_document_id: row.docx_document_id ?? '', field_schema: parseJsonObjectOrEmpty(row.field_schema),
  title_template: row.title_template ?? '', default_values: parseJsonObjectOrEmpty(row.default_values),
  engine: row.engine || 'text', theme_ref: parseJsonObjectOrEmpty(row.theme_ref),
  frame_ref: parseJsonObjectOrEmpty(row.frame_ref), exportBlocks: normalizeExportBlocks(row.export_blocks),
  folder_path: row.folder_path ?? '', contract_subtype: row.contract_subtype ?? '', folder_slot: row.folder_slot ?? '',
  signing_config: parseJsonObjectOrEmpty(row.signing_config), email_metadata: parseJsonObjectOrEmpty(row.email_metadata),
  builtin: false, readonly: false, created_at: row.created_at, updated_at: row.updated_at,
}

const toRender = (row) => !row ? undefined : {
  id: row.id, template_id: row.template_id, case_id: row.case_id ?? '',
  title: row.title ?? '', content: row.content ?? '', created_at: row.created_at,
}

const getTemplateRow = (db, id) => toTemplate(db.prepare(`${TEMPLATE_SELECT} WHERE id = ?`).get(str(id)))
const getRenderRow = (db, id) => toRender(db.prepare(`${RENDER_SELECT} WHERE id = ?`).get(str(id)))
const assertMutable = (id) => {
  if (builtinReportTemplate(id)) throw docsErrorNamed('内置报告模板只读，不能修改或删除；请先另存为自定义副本', 409, 'builtin_template_readonly')
}
const assertObj = (val, label) => {
  if (val !== undefined && val !== null && (typeof val !== 'object' || Array.isArray(val))) throw docsError(`${label} 必须是对象`, 400)
}
function cleanFolderPath(raw) {
  const clean = str(raw).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (clean && (clean.includes('..') || /^[A-Za-z]:/.test(clean))) throw docsErrorNamed('模板目录路径非法或越界', 400, 'invalid_folder_path')
  return clean
}

function validateCreateInput(input, source) {
  const name = str(input?.name) || (source ? `${source.name}（副本）` : '')
  if (!name) throw docsError('模板名称不能为空', 400)
  const body = bodyText(input?.body ?? source?.body ?? '')
  const docxDocumentId = str(input?.docx_document_id ?? input?.docxDocumentId) || str(source?.docx_document_id)
  const engine = str(input?.engine) || str(source?.engine) || (docxDocumentId ? 'legacy' : 'text')
  if (!VALID_ENGINES.includes(engine)) throw docsError(`engine 只能是 text/legacy/docxtpl/mixed: ${engine}`, 400)
  if (!body.trim() && !docxDocumentId) throw docsError('模板正文不能为空', 400)
  const fieldSchema = input?.field_schema ?? input?.fieldSchema ?? source?.field_schema
  const defaultValues = input?.default_values ?? input?.defaultValues ?? source?.default_values
  const themeRef = input?.theme_ref ?? input?.themeRef ?? source?.theme_ref
  const frameRef = input?.frame_ref ?? input?.frameRef ?? source?.frame_ref
  const signingConfig = input?.signing_config ?? input?.signingConfig ?? source?.signing_config
  const emailMetadata = input?.email_metadata ?? input?.emailMetadata ?? source?.email_metadata
  assertObj(fieldSchema, 'field_schema'); assertObj(defaultValues, 'default_values')
  assertObj(themeRef, 'theme_ref'); assertObj(frameRef, 'frame_ref')
  assertObj(signingConfig, 'signing_config'); assertObj(emailMetadata, 'email_metadata')
  const ebIn = input?.export_blocks ?? input?.exportBlocks ?? source?.exportBlocks
  return {
    name, body, docxDocumentId, engine, kind: str(input?.kind ?? source?.kind),
    placeholders: body.trim() ? normalizePlaceholders(input?.placeholders ?? source?.placeholders, body) : [],
    fieldSchema: fieldSchema ?? {}, defaultValues: defaultValues ?? {},
    titleTemplate: str(input?.title_template ?? input?.titleTemplate ?? source?.title_template),
    themeRef: themeRef ?? {}, frameRef: frameRef ?? {},
    exportBlocks: normalizeExportBlocks(ebIn, { strict: ebIn !== undefined }),
    folderPath: cleanFolderPath(input?.folder_path ?? input?.folderPath ?? source?.folder_path),
    contractSubtype: str(input?.contract_subtype ?? input?.contractSubtype ?? source?.contract_subtype),
    folderSlot: str(input?.folder_slot ?? input?.folderSlot ?? source?.folder_slot),
    signingConfig: signingConfig ?? {}, emailMetadata: emailMetadata ?? {},
  }
}

function collectTemplatePatch(patch, existing) {
  const fields = [], params = []
  const add = (col, val) => { fields.push(`${col} = ?`); params.push(val) }
  if (patch.name !== undefined) { const n = str(patch.name); if (!n) throw docsError('模板名称不能为空', 400); add('name', n) }
  if (patch.kind !== undefined) add('kind', str(patch.kind))
  let body = existing.body
  const bodyChanged = patch.body !== undefined
  if (bodyChanged) { body = bodyText(patch.body); if (!body.trim()) throw docsError('模板正文不能为空', 400); add('body', body) }
  if (bodyChanged || patch.placeholders !== undefined) add('placeholders', JSON.stringify(normalizePlaceholders(patch.placeholders, body)))
  if (patch.docx_document_id !== undefined || patch.docxDocumentId !== undefined) add('docx_document_id', str(patch.docx_document_id ?? patch.docxDocumentId))
  if (patch.engine !== undefined) { const e = str(patch.engine); if (!VALID_ENGINES.includes(e)) throw docsError(`engine 只能是 text/legacy/docxtpl/mixed: ${e}`, 400); add('engine', e) }
  for (const [snake, camel] of [['field_schema', 'fieldSchema'], ['default_values', 'defaultValues'], ['theme_ref', 'themeRef'], ['frame_ref', 'frameRef'], ['signing_config', 'signingConfig'], ['email_metadata', 'emailMetadata']]) {
    if (patch[snake] !== undefined || patch[camel] !== undefined) { const v = patch[snake] ?? patch[camel]; assertObj(v, snake); add(snake, JSON.stringify(v ?? {})) }
  }
  if (patch.title_template !== undefined || patch.titleTemplate !== undefined) add('title_template', str(patch.title_template ?? patch.titleTemplate))
  if (patch.export_blocks !== undefined || patch.exportBlocks !== undefined) add('export_blocks', JSON.stringify(normalizeExportBlocks(patch.export_blocks ?? patch.exportBlocks, { strict: true })))
  let nextFolderPath = existing.folder_path
  if (patch.folder_path !== undefined || patch.folderPath !== undefined) { nextFolderPath = cleanFolderPath(patch.folder_path ?? patch.folderPath); add('folder_path', nextFolderPath) }
  if (patch.contract_subtype !== undefined || patch.contractSubtype !== undefined) add('contract_subtype', str(patch.contract_subtype ?? patch.contractSubtype))
  if (patch.folder_slot !== undefined || patch.folderSlot !== undefined) add('folder_slot', str(patch.folder_slot ?? patch.folderSlot))
  return { fields, params, nextFolderPath }
}

function loadProfileDefaults() {
  const file = process.env.JUSCITE_DATA_DIR && `${process.env.JUSCITE_DATA_DIR}/modules/juscite.profile.json`
  if (!file || !existsSync(file)) return {}
  const p = JSON.parse(readFileSync(file, 'utf8'))
  const sign = [p.firm, p.role, p.name].filter(Boolean).join('　')
  const raw = { 律师姓名: p.name, 律师身份: p.role, 律所名称: p.firm, 律师事务所: p.firm, 执业证号: p.license, 律师证号: p.license, 律师电话: p.phone, 所在城市: p.city, 律师邮箱: p.email, 律师微信: p.wechat, 文书落款: sign, 落款: sign }
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string' && v.trim()))
}

function mergeCaseVars(cid, template, fieldValues) {
  const raw = fieldValues && typeof fieldValues === 'object' && !Array.isArray(fieldValues) ? fieldValues : {}
  const ctx = raw.caseContext && typeof raw.caseContext === 'object' && !Array.isArray(raw.caseContext) ? raw.caseContext : {}
  const explicit = Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'caseContext' && k !== 'requiredFields'))
  const mapped = cid ? { case_id: cid, 案件ID: cid } : {}
  const copy = (v, aliases) => { if (v != null && String(v).trim()) for (const a of aliases) mapped[a] = String(v) }
  copy(ctx.case_no ?? ctx.caseNo ?? ctx.案号, ['case_no', '案号'])
  copy(ctx.case_name ?? ctx.caseName ?? ctx.title ?? ctx.案名, ['case_name', '案名'])
  copy(ctx.party_name ?? ctx.partyName ?? ctx.当事人, ['party_name', '当事人'])
  copy(ctx.opponent ?? ctx.opponent_name ?? ctx.对方当事人, ['opponent', 'opponent_name', '对方当事人'])
  copy(ctx.court ?? ctx.法院, ['court', '法院'])
  const sanitized = sanitizeTemplateInputs({ ...(template.default_values ?? {}), ...mapped, ...explicit })
  const req = new Set([...(Array.isArray(raw.requiredFields) ? raw.requiredFields : []), ...(Array.isArray(template.placeholders) ? template.placeholders : []), ...extractPlaceholders(template.body)].map((k) => str(k)).filter(Boolean))
  const missing = [...req].filter((k) => !Object.prototype.hasOwnProperty.call(sanitized.values, k) || sanitized.values[k] == null || !String(sanitized.values[k]).trim())
  return { sanitized, missing }
}

function listTemplates() { return this._db.prepare(`${TEMPLATE_SELECT} ORDER BY updated_at DESC, rowid ASC`).all().map(toTemplate) }
function listBuiltinReportTemplates() { return BUILTIN_REPORT_TEMPLATES.map((t) => builtinReportTemplate(t.id)) }
function listReportTemplates() { return [...this.listBuiltinReportTemplates(), ...this.listTemplates().filter((t) => t.exportBlocks.blocks.length > 0 || t.kind === '报告模板')] }
function getTemplate(id) {
  const tid = str(id); if (!tid) throw docsError('缺少模板 id', 400)
  const builtin = builtinReportTemplate(tid); if (builtin) return builtin
  const tpl = getTemplateRow(this._db, tid); if (!tpl) throw docsError(`模板不存在: ${tid}`, 404)
  if (tpl.docx_document_id) tpl.source_revision = this.getDocument(tpl.docx_document_id).revision
  return tpl
}
function createTemplate(input = {}) {
  const copyId = str(input?.copyFrom ?? input?.copy_from ?? input?.copyFromTemplateId ?? input?.copy_from_template_id)
  const v = validateCreateInput(input, copyId ? this.getTemplate(copyId) : undefined)
  const ts = nowIso(), id = newDocsId('template')
  this._db.prepare(`INSERT INTO doc_templates (id, name, kind, body, placeholders, revision, docx_document_id, field_schema,
    title_template, default_values, engine, theme_ref, frame_ref, export_blocks, folder_path, contract_subtype,
    folder_slot, signing_config, email_metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, v.name, v.kind, v.body, JSON.stringify(v.placeholders), v.docxDocumentId, JSON.stringify(v.fieldSchema),
    v.titleTemplate, JSON.stringify(v.defaultValues), v.engine, JSON.stringify(v.themeRef), JSON.stringify(v.frameRef),
    JSON.stringify(v.exportBlocks), v.folderPath, v.contractSubtype, v.folderSlot,
    JSON.stringify(v.signingConfig), JSON.stringify(v.emailMetadata), ts, ts,
  )
  return getTemplateRow(this._db, id)
}
function updateTemplate(id, patchIn = {}) {
  const tid = str(id); if (!tid) throw docsError('缺少模板 id', 400)
  assertMutable(tid)
  const existing = getTemplateRow(this._db, tid); if (!existing) throw docsError(`模板不存在: ${tid}`, 404)
  const patch = patchIn ?? {}, exp = patch.expected_revision ?? patch.expectedRevision
  if (exp != null && Number(exp) !== existing.revision) throw docsErrorNamed(`模板版本冲突：当前 ${existing.revision}，请求 ${exp}`, 409, 'template_revision_conflict')
  const { fields, params, nextFolderPath } = collectTemplatePatch(patch, existing)
  const nextName = patch.name !== undefined ? str(patch.name) : existing.name
  if (patch.name !== undefined || patch.folder_path !== undefined || patch.folderPath !== undefined) {
    if (this._db.prepare('SELECT id FROM doc_templates WHERE name = ? AND folder_path = ? AND id != ?').get(nextName, nextFolderPath, tid)) {
      throw docsErrorNamed(`目标目录下已存在同名模板：${nextName}`, 409, 'template_name_conflict')
    }
  }
  if (!fields.length) return existing
  fields.push('revision = ?', 'updated_at = ?'); params.push(existing.revision + 1, nowIso(), tid)
  this._db.prepare(`UPDATE doc_templates SET ${fields.join(', ')} WHERE id = ?`).run(...params)
  return getTemplateRow(this._db, tid)
}
function deleteTemplate(id) {
  const tid = str(id); if (!tid) throw docsError('缺少模板 id', 400)
  assertMutable(tid)
  if (!getTemplateRow(this._db, tid)) throw docsError(`模板不存在: ${tid}`, 404)
  this._db.prepare('DELETE FROM doc_templates WHERE id = ?').run(tid)
  return { ok: true, id: tid }
}
function cloneTemplate(id, opts = {}) {
  const tid = str(id); if (!tid) throw docsError('缺少模板 id', 400)
  const source = builtinReportTemplate(tid) ?? getTemplateRow(this._db, tid)
  if (!source) throw docsError(`模板不存在: ${tid}`, 404)
  const exp = opts?.expected_revision ?? opts?.expectedRevision
  if (exp != null && Number(exp) !== source.revision) throw docsErrorNamed(`母本模板版本已变化：当前 ${source.revision}，请求 ${exp}`, 409, 'template_revision_conflict')
  if (source.docx_document_id) {
    let srcDoc = null
    try { srcDoc = this.getDocument(source.docx_document_id) } catch {}
    if (!srcDoc || srcDoc.deleted_at) throw docsErrorNamed('母本原件已缺失，拒绝静默用 HTML 替代克隆', 409, 'template_source_missing')
    if (srcDoc.attachment_path && !existsSync(srcDoc.attachment_path)) throw docsErrorNamed('母本原件文件不可读，拒绝静默用 HTML 替代克隆', 409, 'template_source_missing')
  }
  return this.createTemplate({
    copyFrom: tid, name: str(opts?.name) || `${source.name}（副本）`,
    folder_path: opts?.folder_path ?? opts?.folderPath ?? source.folder_path ?? '',
    contract_subtype: opts?.contract_subtype ?? source.contract_subtype ?? '',
    folder_slot: opts?.folder_slot ?? source.folder_slot ?? '',
  })
}
function listContractCatalog() {
  const templates = this.listTemplates()
  const items = [...CONTRACT_DOC_TYPES].map((docType) => {
    const matched = templates.filter((t) => t.contract_subtype === docType)
    return { docType, label: CONTRACT_DOC_TYPE_LABELS[docType] || docType, available: matched.length > 0, templateCount: matched.length, templates: matched.map((t) => ({ id: t.id, name: t.name, folder_path: t.folder_path, revision: t.revision })) }
  })
  return { ok: true, count: items.length, subcategories: CONTRACT_SUBCATEGORIES, excludedTypes: [CONTRACT_REVIEW_DOC_TYPE], items }
}
function renderTemplate(id, varsInput, options = {}) {
  const template = this.getTemplate(id), vars = { ...loadProfileDefaults(), ...normalizeVars(varsInput) }, missing = []
  const content = template.body.replace(placeholderPattern(), (match, rawKey) => {
    const key = str(rawKey)
    if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] != null) return String(vars[key])
    if (!missing.includes(key)) missing.push(key)
    return match
  })
  const renderId = newDocsId('render')
  this._db.prepare('INSERT INTO doc_renders (id, template_id, case_id, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(renderId, template.id, str(options?.caseId ?? options?.case_id), deriveTitle(content, template.name), content, nowIso())
  return { render: getRenderRow(this._db, renderId), content, missing }
}
function renderFromCase(caseId, templateId, fieldValues = {}) {
  const tid = str(templateId); if (!tid) throw docsErrorNamed('缺少模板 ID（templateId）', 400, 'template_id_missing')
  const template = this.getTemplate(tid), cid = str(caseId)
  const { sanitized, missing } = mergeCaseVars(cid, template, fieldValues)
  if (missing.length) return { ok: false, code: 'template_missing_fields', templateId: template.id, caseId: cid, missing, error: `缺少必填模板变量：${missing.join('、')}` }
  const res = this.renderTemplate(template.id, sanitized.values, { caseId: cid })
  return { ok: true, renderId: res.render.id, render: res.render, content: res.content, missing: [], caseId: cid, templateId: template.id, signatureStatus: sanitized.signatureStatus, missingSignatureImage: sanitized.missingSignatureImage }
}
function listRenders(input = {}) {
  const clauses = [], params = []
  const tid = str(input.templateId ?? input.template_id); if (tid) { clauses.push('template_id = ?'); params.push(tid) }
  const cid = str(input.caseId ?? input.case_id); if (cid) { clauses.push('case_id = ?'); params.push(cid) }
  const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 100)
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  return this._db.prepare(`${RENDER_SELECT} ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(...params, limit).map(toRender)
}
function getRender(id) {
  const rid = str(id); if (!rid) throw docsError('缺少渲染记录 id', 400)
  const r = getRenderRow(this._db, rid); if (!r) throw docsError(`渲染记录不存在: ${rid}`, 404)
  return r
}
function exportRender(renderId, filename = '', format = 'md') {
  const render = this.getRender(renderId), kind = str(format).toLowerCase() === 'docx' ? 'docx' : 'md'
  const safeName = safeExportName(filename, render.title, kind)
  mkdirSync(this._exportsDir, { recursive: true })
  const exportsRoot = resolve(this._exportsDir), target = resolve(exportsRoot, safeName)
  if (!target.startsWith(`${exportsRoot}${sep}`)) throw docsError('导出路径非法（必须位于导出目录内）', 400)
  const payload = kind === 'docx' ? buildDocx(render.content) : Buffer.from(render.content, 'utf8')
  writeFileSync(target, payload)
  return { path: target, bytes: payload.length, filename: safeName, format: kind, render }
}
function exportRoot() { return resolve(this._exportsDir) }

export const TEMPLATE_METHODS = {
  listTemplates, listBuiltinReportTemplates, listReportTemplates, getTemplate, createTemplate,
  updateTemplate, deleteTemplate, cloneTemplate, listContractCatalog, renderTemplate,
  renderFromCase, listRenders, getRender, exportRender, exportRoot,
}
