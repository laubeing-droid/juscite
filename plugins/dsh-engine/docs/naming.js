/**
 * Juscite docs — 文档命名模板服务（P12-W21 / A0459）。
 *
 * 来源语义参考：court-directory-org `FileNameGenerator.java` / `DocumentNameTemplate.java` /
 * `BulkSaveEntry.setNameTemplate`（AGPL-3.0，仅参考设计语义，未复制源码）。
 *
 * 特点：
 * - 变量替换支持 `{案号}`/`{文种}`/`{日期}`/`{日期YYYY-MM-DD}`/`{当事人}` 等及英文别名；
 * - 日期 token 按明确大小写（`YYYY`/`MM`/`DD`/`HH`/`mm`/`ss`）替换，绝不使用 `eval`；
 * - 严格保留原扩展名（多点文件名取最后一个点后缀）；
 * - 未知/缺失变量保留在 `missing` 数组且不输出伪完整名；
 * - 拒绝目录穿越字符（`..`、`/`、`\`、绝对路径、Windows 保留名如 `CON`/`NUL`/`PRN`/`AUX`/`COM1`）；
 * - `setDefault` 单事务唯一切换；`preview` 同批重名逐件标 `conflict`（不按时间戳盲覆盖）。
 *
 * 零裸依赖导入。
 */
import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'

const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i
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
  const err = new Error(message)
  err.code = code
  err.status = status
  return err
}

function parseDateParts(raw) {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return {
      YYYY: String(raw.getUTCFullYear()),
      MM: String(raw.getUTCMonth() + 1).padStart(2, '0'),
      DD: String(raw.getUTCDate()).padStart(2, '0'),
      HH: String(raw.getUTCHours()).padStart(2, '0'),
      mm: String(raw.getUTCMinutes()).padStart(2, '0'),
      ss: String(raw.getUTCSeconds()).padStart(2, '0'),
    }
  }
  const s = String(raw ?? '').trim()
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/)
  if (m) {
    return {
      YYYY: m[1],
      MM: String(Number(m[2])).padStart(2, '0'),
      DD: String(Number(m[3])).padStart(2, '0'),
      HH: String(Number(m[4] || 0)).padStart(2, '0'),
      mm: String(Number(m[5] || 0)).padStart(2, '0'),
      ss: String(Number(m[6] || 0)).padStart(2, '0'),
    }
  }
  const d = s ? new Date(s) : null
  if (d && !Number.isNaN(d.getTime())) return parseDateParts(d)
  return null
}

function formatDateToken(format, parts) {
  // 严格按明确大小写 token 替换（YYYY/MM/DD/HH/mm/ss），不用 eval。
  return format
    .replace(/YYYY/g, parts.YYYY)
    .replace(/MM/g, parts.MM)
    .replace(/DD/g, parts.DD)
    .replace(/HH/g, parts.HH)
    .replace(/mm/g, parts.mm)
    .replace(/ss/g, parts.ss)
}

function resolveField(key, fields) {
  if (fields && fields[key] !== undefined && fields[key] !== null && String(fields[key]).trim() !== '') {
    return String(fields[key]).trim()
  }
  const aliases = FIELD_ALIASES[key]
  if (aliases) {
    for (const a of aliases) {
      const v = fields?.[a]
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim()
    }
  }
  return ''
}

function checkSafeOutputName(name) {
  if (!name || typeof name !== 'string') throw namingError('invalid_file_name', '命名结果为空')
  if (name.includes('..') || /^[a-zA-Z]:/.test(name) || name.startsWith('/') || name.startsWith('\\')) {
    throw namingError('path_traversal_forbidden', `拒绝目录穿越或绝对路径命名: ${name}`, 400)
  }
  if (ILLEGAL_CHARS.test(name)) {
    throw namingError('illegal_file_name', `命名含非法文件名字符: ${name}`, 400)
  }
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name
  if (WINDOWS_RESERVED.test(stem) || WINDOWS_RESERVED.test(name)) {
    throw namingError('reserved_file_name', `拒绝 Windows 保留文件名: ${name}`, 400)
  }
  return name
}

/**
 * 渲染文档命名（单件/观察目录/批量三入口共享同一纯函数）。
 * @returns {{ newName: string, oldName: string, missing: string[], complete: boolean, unverifiedPrefixApplied: boolean }}
 */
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
    // 支持 {日期YYYY-MM-DD} 或 {date:YYYY-MM-DD} 明确大小写格式
    const dateMatch = token.match(/^(?:日期|date):?([YMDHms_\-./]+)$/)
    if (dateMatch && dateMatch[1]) {
      if (!dateParts) {
        missing.push(token)
        return `{${token}}`
      }
      return formatDateToken(dateMatch[1], dateParts)
    }
    const val = resolveField(token, enriched)
    if (!val) {
      missing.push(token)
      return `{${token}}`
    }
    return val
  })

  let unverifiedPrefixApplied = false
  if (missing.length > 0 && unverifiedPrefix) {
    rendered = `${unverifiedPrefix}${rendered}`
    unverifiedPrefixApplied = true
  }

  // 安全检查（穿越/绝对路径/Windows 保留名/非法字符）
  checkSafeOutputName(rendered)

  // 严格保留原扩展名（原名多点取最后一个点后缀）
  let finalName = rendered
  if (ext && !finalName.toLowerCase().endsWith(ext.toLowerCase())) {
    finalName = `${finalName}${ext}`
  }
  checkSafeOutputName(finalName)

  return {
    oldName,
    newName: finalName,
    missing,
    complete: missing.length === 0,
    unverifiedPrefixApplied,
  }
}

export function ensureNamingSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS naming_template (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      pattern TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_naming_template_single_default
      ON naming_template(is_default) WHERE is_default = 1;
  `)
}

export function createNamingService({ db, authorize }) {
  ensureNamingSchema(db)
  const checkPerm = (action) => {
    if (typeof authorize === 'function' && !authorize(action)) {
      throw namingError('no_permission', `缺少命名模板操作权限: ${action}`, 403)
    }
  }

  const rowToDto = (r) => r ? ({
    id: r.id,
    name: r.name,
    pattern: r.pattern,
    isDefault: Boolean(r.is_default),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }) : null

  function listTemplates() {
    checkPerm('view')
    return {
      templates: db.prepare('SELECT * FROM naming_template ORDER BY is_default DESC, updated_at DESC, id').all().map(rowToDto),
    }
  }

  function createTemplate({ name, pattern, isDefault = false }) {
    checkPerm('edit')
    const cleanName = String(name ?? '').trim()
    const cleanPattern = String(pattern ?? '').trim()
    if (!cleanName || !cleanPattern) throw namingError('naming_invalid', '模板名称与 pattern 不能为空')
    const id = `nmt_${randomUUID().slice(0, 12)}`
    const now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      if (isDefault) db.prepare('UPDATE naming_template SET is_default = 0 WHERE is_default = 1').run()
      db.prepare('INSERT INTO naming_template (id, name, pattern, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, cleanName, cleanPattern, isDefault ? 1 : 0, now, now)
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
    return { template: rowToDto(db.prepare('SELECT * FROM naming_template WHERE id = ?').get(id)) }
  }

  function setDefault(templateId) {
    checkPerm('edit')
    const id = String(templateId ?? '').trim()
    const target = db.prepare('SELECT * FROM naming_template WHERE id = ?').get(id)
    if (!target) throw namingError('naming_not_found', `命名模板不存在: ${id}`, 404)
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('UPDATE naming_template SET is_default = 0 WHERE is_default = 1').run()
      db.prepare('UPDATE naming_template SET is_default = 1, updated_at = ? WHERE id = ?').run(Date.now(), id)
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
    return { template: rowToDto(db.prepare('SELECT * FROM naming_template WHERE id = ?').get(id)) }
  }

  function getDefault() {
    const r = db.prepare('SELECT * FROM naming_template WHERE is_default = 1 LIMIT 1').get()
    return rowToDto(r)
  }

  function preview(templateId, items = [], { unverifiedPrefix = '' } = {}) {
    checkPerm('view')
    const tmpl = templateId
      ? rowToDto(db.prepare('SELECT * FROM naming_template WHERE id = ?').get(String(templateId)))
      : getDefault()
    if (!tmpl) throw namingError('naming_not_found', '找不到可用命名模板', 404)

    const results = items.map((item) => {
      const rendered = renderDocumentName(tmpl.pattern, item.fields || item, {
        originalName: item.originalName || item.oldName || item.filename || '',
        unverifiedPrefix,
      })
      return { id: item.id ?? null, ...rendered, conflict: false }
    })

    // 同批重名逐件标 conflict（不按时间戳盲覆盖）。
    const counts = new Map()
    for (const r of results) {
      const key = process.platform === 'win32' ? r.newName.toLowerCase() : r.newName
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    for (const r of results) {
      const key = process.platform === 'win32' ? r.newName.toLowerCase() : r.newName
      if ((counts.get(key) || 0) > 1) r.conflict = true
    }

    return {
      template: tmpl,
      items: results,
      hasConflicts: results.some((r) => r.conflict),
      hasMissing: results.some((r) => r.missing.length > 0),
    }
  }

  return {
    listTemplates,
    createTemplate,
    setDefault,
    getDefault,
    preview,
    renderDocumentName,
  }
}
