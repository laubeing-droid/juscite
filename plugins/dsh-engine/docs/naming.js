/**
 * Juscite docs — 文档命名模板服务（P12-W21 / A0459）。
 * 来源语义参考：wopi-spec `FileNameGenerator.java` / `DocumentNameTemplate.java`（AGPL-3.0，仅参考设计语义，未复制源码）。
 */
import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { WINDOWS_RESERVED_RE } from './shared/constants.js'

const ILLEGAL_CHARS = /[<>:"/\\|?*\0-\x1f]/
const FIELD_ALIASES = {
  案号: ['案号', 'caseNo', 'case_no', 'caseId', 'case_id'],
  文种: ['文种', 'docType', 'doc_type', 'kind', 'type'],
  当事人: ['当事人', 'party', 'client'],
  日期: ['日期', 'date'],
  标题: ['标题', 'title'],
  原名: ['原名', 'origName', 'stem'],
}

function namingError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

function withTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try { const out = fn(); db.exec('COMMIT'); return out }
  catch (err) { if (db.isTransaction) db.exec('ROLLBACK'); throw err }
}

function parseDateParts(raw) {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const pad = (n) => String(n).padStart(2, '0')
    return { YYYY: String(raw.getUTCFullYear()), MM: pad(raw.getUTCMonth() + 1), DD: pad(raw.getUTCDate()), HH: pad(raw.getUTCHours()), mm: pad(raw.getUTCMinutes()), ss: pad(raw.getUTCSeconds()) }
  }
  const s = String(raw ?? '').trim()
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/)
  if (m) {
    const pad = (n) => String(Number(n || 0)).padStart(2, '0')
    return { YYYY: m[1], MM: pad(m[2]), DD: pad(m[3]), HH: pad(m[4]), mm: pad(m[5]), ss: pad(m[6]) }
  }
  const d = s ? new Date(s) : null
  return d && !Number.isNaN(d.getTime()) ? parseDateParts(d) : null
}

function formatDateToken(format, parts) {
  return format.replace(/YYYY/g, parts.YYYY).replace(/MM/g, parts.MM).replace(/DD/g, parts.DD).replace(/HH/g, parts.HH).replace(/mm/g, parts.mm).replace(/ss/g, parts.ss)
}

function resolveField(key, fields) {
  if (fields && fields[key] !== undefined && fields[key] !== null && String(fields[key]).trim() !== '') return String(fields[key]).trim()
  for (const a of FIELD_ALIASES[key] || []) {
    const v = fields?.[a]
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim()
  }
  return ''
}

function checkSafeOutputName(name) {
  if (!name || typeof name !== 'string') throw namingError('invalid_file_name', '命名结果为空')
  if (name.includes('..') || /^[a-zA-Z]:/.test(name) || name.startsWith('/') || name.startsWith('\\')) {
    throw namingError('path_traversal_forbidden', `拒绝目录穿越或绝对路径命名: ${name}`, 400)
  }
  if (ILLEGAL_CHARS.test(name)) throw namingError('illegal_file_name', `命名含非法文件名字符: ${name}`, 400)
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
  if (WINDOWS_RESERVED_RE.test(stem) || WINDOWS_RESERVED_RE.test(name)) {
    throw namingError('reserved_file_name', `拒绝 Windows 保留文件名: ${name}`, 400)
  }
  return name
}

/** 渲染文档命名（单件/观察目录/批量三入口共享同一纯函数）。 */
export function renderDocumentName(templatePattern, fields = {}, { originalName = '', unverifiedPrefix = '' } = {}) {
  const pattern = String(templatePattern ?? '').trim()
  if (!pattern) throw namingError('naming_pattern_required', '命名模板不能为空', 400)
  const oldName = String(originalName || fields?.originalName || fields?.origName || fields?.filename || '').trim()
  const ext = oldName ? extname(oldName) : ''
  const origStem = oldName && ext ? oldName.slice(0, oldName.length - ext.length) : oldName
  const enriched = { ...fields, origName: origStem || oldName, stem: origStem }
  const dateParts = parseDateParts(fields?.date ?? fields?.日期)
  const missing = []
  let rendered = pattern.replace(/\{([^{}]+)\}/g, (_match, rawToken) => {
    const token = String(rawToken).trim()
    const dateMatch = token.match(/^(?:日期|date):?([YMDHms_\-./]+)$/)
    if (dateMatch && dateMatch[1]) {
      if (!dateParts) { missing.push(token); return `{${token}}` }
      return formatDateToken(dateMatch[1], dateParts)
    }
    const val = resolveField(token, enriched)
    if (!val) { missing.push(token); return `{${token}}` }
    return val
  })
  let unverifiedPrefixApplied = false
  if (missing.length > 0 && unverifiedPrefix) { rendered = `${unverifiedPrefix}${rendered}`; unverifiedPrefixApplied = true }
  checkSafeOutputName(rendered)
  let finalName = rendered
  if (ext && !finalName.toLowerCase().endsWith(ext.toLowerCase())) finalName = `${finalName}${ext}`
  checkSafeOutputName(finalName)
  return { oldName, newName: finalName, missing, complete: missing.length === 0, unverifiedPrefixApplied }
}

export function ensureNamingSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS naming_template (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, pattern TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_naming_template_single_default ON naming_template(is_default) WHERE is_default = 1;`)
}

const rowToDto = (r) => r ? ({ id: r.id, name: r.name, pattern: r.pattern, isDefault: Boolean(r.is_default), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) }) : null

function createTemplateOp(db, checkPerm, { name, pattern, isDefault = false }) {
  checkPerm('edit')
  const cleanName = String(name ?? '').trim(), cleanPattern = String(pattern ?? '').trim()
  if (!cleanName || !cleanPattern) throw namingError('naming_invalid', '模板名称与 pattern 不能为空')
  const id = `nmt_${randomUUID().slice(0, 12)}`, now = Date.now()
  withTx(db, () => {
    if (isDefault) db.prepare('UPDATE naming_template SET is_default = 0 WHERE is_default = 1').run()
    db.prepare('INSERT INTO naming_template (id, name, pattern, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, cleanName, cleanPattern, isDefault ? 1 : 0, now, now)
  })
  return { template: rowToDto(db.prepare('SELECT * FROM naming_template WHERE id = ?').get(id)) }
}

function setDefaultOp(db, checkPerm, templateId) {
  checkPerm('edit')
  const id = String(templateId ?? '').trim()
  if (!db.prepare('SELECT * FROM naming_template WHERE id = ?').get(id)) throw namingError('naming_not_found', `命名模板不存在: ${id}`, 404)
  withTx(db, () => {
    db.prepare('UPDATE naming_template SET is_default = 0 WHERE is_default = 1').run()
    db.prepare('UPDATE naming_template SET is_default = 1, updated_at = ? WHERE id = ?').run(Date.now(), id)
  })
  return { template: rowToDto(db.prepare('SELECT * FROM naming_template WHERE id = ?').get(id)) }
}

function previewOp(db, checkPerm, getDefault, templateId, items = [], { unverifiedPrefix = '' } = {}) {
  checkPerm('view')
  const tmpl = templateId ? rowToDto(db.prepare('SELECT * FROM naming_template WHERE id = ?').get(String(templateId))) : getDefault()
  if (!tmpl) throw namingError('naming_not_found', '找不到可用命名模板', 404)
  const results = items.map((item) => ({
    id: item.id ?? null,
    ...renderDocumentName(tmpl.pattern, item.fields || item, { originalName: item.originalName || item.oldName || item.filename || '', unverifiedPrefix }),
    conflict: false,
  }))
  const counts = new Map()
  const keyOf = (r) => (process.platform === 'win32' ? r.newName.toLowerCase() : r.newName)
  for (const r of results) counts.set(keyOf(r), (counts.get(keyOf(r)) || 0) + 1)
  for (const r of results) if ((counts.get(keyOf(r)) || 0) > 1) r.conflict = true
  return { template: tmpl, items: results, hasConflicts: results.some((r) => r.conflict), hasMissing: results.some((r) => r.missing.length > 0) }
}

export function createNamingService({ db, authorize }) {
  ensureNamingSchema(db)
  const checkPerm = (action) => { if (typeof authorize === 'function' && !authorize(action)) throw namingError('no_permission', `缺少命名模板操作权限: ${action}`, 403) }
  const getDefault = () => rowToDto(db.prepare('SELECT * FROM naming_template WHERE is_default = 1 LIMIT 1').get())
  return {
    listTemplates: () => { checkPerm('view'); return { templates: db.prepare('SELECT * FROM naming_template ORDER BY is_default DESC, updated_at DESC, id').all().map(rowToDto) } },
    createTemplate: (opts) => createTemplateOp(db, checkPerm, opts),
    setDefault: (id) => setDefaultOp(db, checkPerm, id),
    getDefault,
    preview: (templateId, items, opts) => previewOp(db, checkPerm, getDefault, templateId, items, opts),
    renderDocumentName,
  }
}
