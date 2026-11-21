/**
 * Juscite docs — Host half (phase E1).
 *
 * Owns the document-template surface for the Juscite × DSH workbench:
 *
 *   doc_templates  one row per 文书模板 (name, kind, body, placeholders JSON)
 *   doc_renders    one row per 渲染结果 (template_id, case_id, title, content)
 *
 * Template bodies use `{{占位符}}` markers. Placeholders are extracted from the
 * body automatically (an explicit `placeholders` list is also accepted), render
 * substitution is a single pass (missing variables keep their `{{key}}` marker
 * and are reported back), and every render is persisted so it can later be
 * exported as Markdown under
 * `$DSH_HOME/data/juscite-docs/exports/<safe>.md`.
 *
 * Storage is `node:sqlite` (bundled with Node 22+, no native module to rebuild),
 * one database file under `$DSH_HOME/data/juscite-docs/docs.db`
 * (`config.dbPath` or `JUSCITE_DOCS_DB` overrides it). Two example templates
 * (民事起诉状 / 律师函) are seeded whenever the template table is empty.
 *
 * Consumers:
 *
 *   1. model-facing tools — `template_list`, `template_render`, `doc_export`
 *      (registered on `ctx.tools`);
 *   2. the Client docs panel (`@juscite/dsh-client-docs`) over the same-origin,
 *      Connection-authenticated JSON prefix below.
 *
 * HTTP API (same-origin, mounted on the DSH web server):
 *
 *   GET  /api/juscite-docs/state                   → { ok, templates, renders, stats, exportDir }
 *   POST /api/juscite-docs/templates/create        → { ok, template }
 *   POST /api/juscite-docs/templates/update        → { ok, template }
 *   POST /api/juscite-docs/templates/delete        → { ok, id }
 *   POST /api/juscite-docs/render                  → { ok, render, content, missing }
 *   GET  /api/juscite-docs/export?id=…&filename=…  → text/markdown attachment
 *
 * @module @juscite/dsh-docs
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-docs'

/** The tool registry and the authenticated API channel are the two services this row needs. */
export const inject = ['tools', 'connection']

const TEMPLATE_KINDS = ['诉讼文书', '函件', '合同', '意见书', '其他']

/** One `{{placeholder}}` marker; whitespace around the key is tolerated. */
const placeholderPattern = () => /\{\{\s*([^{}\n]+?)\s*\}\}/g

const TEMPLATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable template id, prefixed `template-`.' },
    name: { type: 'string', required: true, description: '模板名称，如「民事起诉状」.' },
    kind: { type: 'string', required: true, description: '模板类别 (诉讼文书/函件/合同/意见书/其他).' },
    body: { type: 'string', required: true, description: '模板正文（Markdown，含 {{占位符}}）.' },
    placeholders: {
      type: 'array',
      required: true,
      items: { type: 'string' },
      description: '占位符列表（从正文自动提取，按首次出现排序）.',
    },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
    updated_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

const RENDER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable render id, prefixed `render-`.' },
    template_id: { type: 'string', required: true, description: '来源模板 id.' },
    case_id: { type: 'string', required: true, description: '关联案件 id; empty when unset.' },
    title: { type: 'string', required: true, description: '渲染标题（取正文首个标题行，兜底模板名）.' },
    content: { type: 'string', required: true, description: '渲染后的正文.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

const DOCUMENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable document id, prefixed `document-`.' },
    title: { type: 'string', required: true, description: '文书标题.' },
    kind: { type: 'string', required: true, description: '文书类别; 未设置时为空串.' },
    case_id: { type: 'string', required: true, description: '关联案件 id; 未设置时为空串.' },
    content: { type: 'string', required: true, description: '文书正文.' },
    source: { type: 'string', required: true, description: '来源: manual（手写）/ render（渲染结果入库）.' },
    render_id: { type: 'string', required: true, description: '来源渲染记录 id; 手写时为空串.' },
    attachment_path: { type: 'string', required: true, description: '附件绝对路径; 未设置时为空串.' },
    revision: { type: 'integer', required: true, description: '当前版本号（每次改标题/正文/类别 +1）.' },
    deleted_at: { type: 'string', required: true, description: '进回收站的时间; 未删除时为空串.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
    updated_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

const VERSION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '版本 id.' },
    document_id: { type: 'string', required: true, description: '所属文书 id.' },
    revision: { type: 'integer', required: true, description: '版本号（被替换前的那一版）.' },
    title: { type: 'string', required: true, description: '当时的标题.' },
    kind: { type: 'string', required: true, description: '当时的类别.' },
    content: { type: 'string', required: true, description: '当时的正文.' },
    note: { type: 'string', required: true, description: '版本说明（update / restore rN）.' },
    created_at: { type: 'string', required: true, description: 'ISO 时间戳.' },
  },
}

/** Example templates seeded into an empty template table (idempotent). */
const DEFAULT_TEMPLATES = [
  {
    name: '民事起诉状',
    kind: '诉讼文书',
    body: `# 民事起诉状

当事人：{{当事人}}
案由：{{案由}}

## 诉讼请求
{{诉讼请求}}

## 事实与理由
{{事实与理由}}

具状人：{{具状人}}
`,
  },
  {
    name: '律师函',
    kind: '函件',
    body: `# 律师函

致：{{收件人}}

委托人：{{委托人}}
事项：{{事项}}

{{正文}}

落款：{{落款}}
`,
  },
]

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

/** Keep template bodies verbatim (whitespace is meaningful in Markdown). */
function bodyText(value) {
  return typeof value === 'string' ? value : ''
}

function nowIso() {
  return new Date().toISOString()
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** Build an Error carrying the HTTP status the route wrapper should answer with. */
function docsError(message, status = 400) {
  const error = new Error(message)
  error.docsStatus = status
  return error
}

/** Extract `{{key}}` placeholders from a body, first appearance order, unique. */
function extractPlaceholders(body) {
  const found = []
  for (const match of bodyText(body).matchAll(placeholderPattern())) {
    const key = str(match[1])
    if (key !== '' && !found.includes(key)) found.push(key)
  }
  return found
}

/** Parse a JSON-array text column into a list of non-empty strings. */
function parseJsonArray(value) {
  if (Array.isArray(value)) return value.map((entry) => str(entry)).filter((entry) => entry !== '')
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed.map((entry) => str(entry)).filter((entry) => entry !== '')
  } catch {}
  return []
}

/**
 * Resolve the template placeholders: an explicit list wins, otherwise extract
 * from the body. Accepts an array, a JSON-array string or a comma separated list.
 */
function normalizePlaceholders(input, body) {
  if (input === undefined || input === null) return extractPlaceholders(body)
  let list
  if (Array.isArray(input)) {
    list = input
  } else if (typeof input === 'string') {
    const text = input.trim()
    if (text === '') return []
    try {
      const parsed = JSON.parse(text)
      list = Array.isArray(parsed) ? parsed : text.split(/[,，]/)
    } catch {
      list = text.split(/[,，]/)
    }
  } else {
    throw docsError('placeholders 必须是字符串数组', 400)
  }
  const normalized = []
  for (const entry of list) {
    const key = str(entry)
    if (key !== '' && !normalized.includes(key)) normalized.push(key)
  }
  return normalized
}

/** Normalise render variables: a plain object or its JSON string form. */
function normalizeVars(input) {
  if (input === undefined || input === null) return {}
  if (Array.isArray(input)) throw docsError('渲染变量必须是 JSON 对象', 400)
  if (typeof input === 'string') {
    const text = input.trim()
    if (text === '') return {}
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw docsError('渲染变量必须是 JSON 对象（JSON 解析失败）', 400)
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw docsError('渲染变量必须是 JSON 对象', 400)
    }
    return parsed
  }
  if (typeof input === 'object') return input
  throw docsError('渲染变量必须是 JSON 对象', 400)
}

/** Derive the render title from the first non-empty heading/text line. */
function deriveTitle(content, fallback) {
  for (const line of str(content).split('\n')) {
    const text = line.trim().replace(/^#+\s*/, '').trim()
    if (text !== '') return text.slice(0, 80)
  }
  return str(fallback) || '未命名文书'
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/**
 * Build a safe Markdown export basename: no path separators, no `..`, no
 * Windows-reserved characters, forced `.md` suffix and a bounded length.
 * @param {string} filename - caller-supplied name (may be empty).
 * @param {string} fallbackBase - title-derived default base name.
 */
function safeExportName(filename, fallbackBase, extension = 'md') {
  const raw = str(filename)
  if (raw.includes('/') || raw.includes('\\')) {
    throw docsError('导出文件名不能包含路径分隔符', 400)
  }
  if (raw.includes('..')) {
    throw docsError('导出文件名不能包含 ..（防止路径穿越）', 400)
  }
  let base = raw === '' ? str(fallbackBase) : raw
  base = base.replace(/[<>:"|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim()
  base = base.replace(/\.+$/, '')
  if (base === '' || base === '.') base = str(fallbackBase) || 'document'
  if (WINDOWS_RESERVED.test(base)) base = `_${base}`
  const suffix = `.${extension}`
  if (base.toLowerCase().endsWith('.md') || base.toLowerCase().endsWith('.docx')) {
    base = base.slice(0, base.lastIndexOf('.'))
  }
  base = `${base}${suffix}`
  if (base.length > 120) base = `${base.slice(0, 120 - suffix.length)}${suffix}`
  return base
}

/* ------------------------------------------------------- DOCX (OOXML / ZIP) -- */

/** CRC-32 (IEEE 802.3) table for the ZIP entries written below. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
    table[index] = value >>> 0
  }
  return table
})()

/** @param {Buffer} buffer - bytes to checksum. @returns {number} CRC-32. */
function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Build a deflate ZIP archive. Deliberately minimal: fixed 1980-01-01 stamps, no
 * data descriptors, no zip64 — enough for an OOXML package and no dependency.
 * @param {Array<{ name: string, data: Buffer | string }>} files - entries in order.
 * @returns {Buffer} the archive bytes.
 */
function buildZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const file of files) {
    const nameBytes = Buffer.from(file.name, 'utf8')
    const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data), 'utf8')
    const deflated = deflateRawSync(raw)
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(deflated.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBytes, deflated)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(deflated.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + deflated.length
  }
  const centralSize = centrals.reduce((size, part) => size + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...locals, ...centrals, end])
}

/** Escape one text node for XML. */
function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * Turn a Markdown-ish body into WordprocessingML paragraphs: ATX headings become
 * bold runs, blank lines become empty paragraphs, everything else verbatim.
 * @param {string} content - rendered document body.
 */
function documentXml(content) {
  const paragraphs = []
  for (const line of String(content).replace(/\r\n/g, '\n').split('\n')) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    const text = heading === null ? line : heading[2]
    const bold = heading === null ? '' : '<w:rPr><w:b/></w:rPr>'
    const run = text.trim() === ''
      ? ''
      : `<w:r>${bold}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`
    paragraphs.push(`<w:p>${run}</w:p>`)
  }
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + paragraphs.join('')
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
    + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>'
    + '</w:body></w:document>'
}

/**
 * Build the OOXML package (three parts) for one document body.
 * @param {string} content - rendered document body.
 * @returns {Buffer} `.docx` bytes.
 */
function buildDocx(content) {
  return buildZip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '</Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        + '</Relationships>',
    },
    { name: 'word/document.xml', data: documentXml(content) },
  ])
}

/** Resolve the docs database path (config > env > DSH home). */
function resolveDbPath(config) {
  if (typeof config?.dbPath === 'string' && config.dbPath.trim() !== '') return config.dbPath
  if (typeof process.env.JUSCITE_DOCS_DB === 'string' && process.env.JUSCITE_DOCS_DB !== '') {
    return process.env.JUSCITE_DOCS_DB
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-docs', 'docs.db')
}

/**
 * Open (or create) the docs database, its schema, and the example templates.
 * @param {string} dbPath - path to `docs.db`.
 * @returns {DatabaseSync} the open writable database handle.
 */
export function openDocsDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      placeholders TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS doc_renders (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL,
      case_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT '',
      case_id TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      render_id TEXT NOT NULL DEFAULT '',
      attachment_path TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS doc_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_doc_templates_kind ON doc_templates(kind);
    CREATE INDEX IF NOT EXISTS idx_doc_renders_template ON doc_renders(template_id);
    CREATE INDEX IF NOT EXISTS idx_doc_renders_case ON doc_renders(case_id);
    CREATE INDEX IF NOT EXISTS idx_doc_renders_created ON doc_renders(created_at);
    CREATE INDEX IF NOT EXISTS idx_documents_case ON documents(case_id);
    CREATE INDEX IF NOT EXISTS idx_documents_created ON documents(created_at);
    CREATE INDEX IF NOT EXISTS idx_doc_versions_document ON doc_versions(document_id, revision);
  `)
  seedDefaultTemplates(db)
  migrateDocumentsSchema(db)
  return db
}

/**
 * Additive in-place migration for databases created before 文书库 v2: the
 * `documents` table gains `revision` / `deleted_at`. Existing rows keep working
 * (revision defaults to 1, deleted_at to '').
 * @param {DatabaseSync} db - open docs database handle.
 */
function migrateDocumentsSchema(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(documents)').all().map((column) => column.name))
  if (!columns.has('revision')) db.exec('ALTER TABLE documents ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
  if (!columns.has('deleted_at')) db.exec("ALTER TABLE documents ADD COLUMN deleted_at TEXT NOT NULL DEFAULT ''")
}

/**
 * Seed the two example templates when the template table is empty. Idempotent:
 * repeated opens (or a non-empty table) insert nothing; an intentionally
 * emptied table is re-seeded on the next start.
 * @param {DatabaseSync} db - open docs database handle.
 */
function seedDefaultTemplates(db) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const seeded = Number(db.prepare('SELECT COUNT(*) AS n FROM doc_templates').get().n) > 0
    if (!seeded) {
      const timestamp = nowIso()
      const insert = db.prepare(`INSERT INTO doc_templates
        (id, name, kind, body, placeholders, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
      for (const template of DEFAULT_TEMPLATES) {
        insert.run(
          newId('template'), template.name, template.kind, template.body,
          JSON.stringify(extractPlaceholders(template.body)), timestamp, timestamp,
        )
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

/**
 * Build the docs service over one open database.
 * @param {DatabaseSync} db - database handle from {@link openDocsDatabase}.
 * @param {string} dbPath - the database path (exports live next to it).
 */
export function createDocsService(db, dbPath) {
  const exportsDir = join(dirname(dbPath), 'exports')
  const templateSelect = `
    SELECT id, name, kind, body, placeholders, created_at, updated_at
      FROM doc_templates
  `
  const renderSelect = `
    SELECT id, template_id, case_id, title, content, created_at
      FROM doc_renders
  `
  const documentSelect = `
    SELECT id, title, kind, case_id, content, source, render_id, attachment_path,
           revision, deleted_at, created_at, updated_at
      FROM documents
  `
  const versionSelect = `
    SELECT id, document_id, revision, title, kind, content, note, created_at
      FROM doc_versions
  `
  const toTemplate = (row) => row === undefined ? undefined : {
    id: row.id,
    name: row.name,
    kind: row.kind ?? '',
    body: row.body ?? '',
    placeholders: parseJsonArray(row.placeholders),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
  const toRender = (row) => row === undefined ? undefined : {
    id: row.id,
    template_id: row.template_id,
    case_id: row.case_id ?? '',
    title: row.title ?? '',
    content: row.content ?? '',
    created_at: row.created_at,
  }
  const toVersion = (row) => row === undefined ? undefined : {
    id: row.id,
    document_id: row.document_id,
    revision: Number(row.revision ?? 1),
    title: row.title ?? '',
    kind: row.kind ?? '',
    content: row.content ?? '',
    note: row.note ?? '',
    created_at: row.created_at,
  }
  const toDocument = (row) => row === undefined ? undefined : {
    id: row.id,
    title: row.title,
    kind: row.kind ?? '',
    case_id: row.case_id ?? '',
    content: row.content ?? '',
    source: row.source ?? 'manual',
    render_id: row.render_id ?? '',
    attachment_path: row.attachment_path ?? '',
    revision: Number(row.revision ?? 1),
    deleted_at: row.deleted_at ?? '',
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
  const getTemplateRow = (id) => toTemplate(db.prepare(`${templateSelect} WHERE id = ?`).get(str(id)))
  const getRenderRow = (id) => toRender(db.prepare(`${renderSelect} WHERE id = ?`).get(str(id)))
  const getDocumentRow = (id) => toDocument(db.prepare(`${documentSelect} WHERE id = ?`).get(str(id)))
  /** Copy the current state of one document into `doc_versions` before overwriting it. */
  const snapshotDocument = (document, note = '') => {
    const id = newId('version')
    db.prepare(`INSERT INTO doc_versions (id, document_id, revision, title, kind, content, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, document.id, document.revision, document.title, document.kind,
      document.content, str(note), nowIso(),
    )
    return id
  }

  return {
    /**
     * List every template, newest updated first.
     * @returns {Array<object>}
     */
    listTemplates() {
      return db.prepare(`${templateSelect} ORDER BY updated_at DESC, rowid ASC`).all().map(toTemplate)
    },

    /**
     * Read one template by id.
     * @param {string} id - template id.
     */
    getTemplate(id) {
      const templateId = str(id)
      if (templateId === '') throw docsError('缺少模板 id', 400)
      const template = getTemplateRow(templateId)
      if (template === undefined) throw docsError(`模板不存在: ${templateId}`, 404)
      return template
    },

    /**
     * Create one template; placeholders are extracted from the body unless an
     * explicit list is provided.
     * @param {{ name: string, kind?: string, body: string,
     *   placeholders?: string[] | string }} input
     */
    createTemplate(input = {}) {
      const templateName = str(input?.name)
      if (templateName === '') throw docsError('模板名称不能为空', 400)
      const body = bodyText(input?.body)
      if (body.trim() === '') throw docsError('模板正文不能为空', 400)
      const placeholders = normalizePlaceholders(input?.placeholders, body)
      const timestamp = nowIso()
      const id = newId('template')
      db.prepare(`INSERT INTO doc_templates
        (id, name, kind, body, placeholders, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        id, templateName, str(input?.kind), body, JSON.stringify(placeholders), timestamp, timestamp,
      )
      return getTemplateRow(id)
    },

    /**
     * Update one template; changing the body without an explicit placeholder
     * list re-extracts the placeholders from the new body.
     * @param {string} id - template id.
     * @param {object} [patch]
     */
    updateTemplate(id, patchIn = {}) {
      const templateId = str(id)
      if (templateId === '') throw docsError('缺少模板 id', 400)
      const existing = getTemplateRow(templateId)
      if (existing === undefined) throw docsError(`模板不存在: ${templateId}`, 404)
      const patch = patchIn ?? {}
      const fields = []
      const params = []
      if (patch.name !== undefined) {
        const templateName = str(patch.name)
        if (templateName === '') throw docsError('模板名称不能为空', 400)
        fields.push('name = ?')
        params.push(templateName)
      }
      if (patch.kind !== undefined) {
        fields.push('kind = ?')
        params.push(str(patch.kind))
      }
      let body = existing.body
      const bodyChanged = patch.body !== undefined
      if (bodyChanged) {
        body = bodyText(patch.body)
        if (body.trim() === '') throw docsError('模板正文不能为空', 400)
        fields.push('body = ?')
        params.push(body)
      }
      if (bodyChanged || patch.placeholders !== undefined) {
        fields.push('placeholders = ?')
        params.push(JSON.stringify(normalizePlaceholders(patch.placeholders, body)))
      }
      if (fields.length === 0) return existing
      fields.push('updated_at = ?')
      params.push(nowIso(), templateId)
      db.prepare(`UPDATE doc_templates SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      return getTemplateRow(templateId)
    },

    /**
     * Delete one template; already rendered documents keep their own copy.
     * @param {string} id - template id.
     */
    deleteTemplate(id) {
      const templateId = str(id)
      if (templateId === '') throw docsError('缺少模板 id', 400)
      if (getTemplateRow(templateId) === undefined) throw docsError(`模板不存在: ${templateId}`, 404)
      db.prepare('DELETE FROM doc_templates WHERE id = ?').run(templateId)
      return { ok: true, id: templateId }
    },

    /**
     * Render one template with `vars`, persist the result and report variables
     * that were not supplied (their `{{key}}` markers stay in the content).
     * @param {string} id - template id.
     * @param {object | string} vars - variable map (object or JSON string).
     * @param {{ caseId?: string, case_id?: string }} [options]
     * @returns {{ render: object, content: string, missing: string[] }}
     */
    renderTemplate(id, varsInput, options = {}) {
      const template = this.getTemplate(id)
      const vars = normalizeVars(varsInput)
      const missing = []
      const content = template.body.replace(placeholderPattern(), (match, rawKey) => {
        const key = str(rawKey)
        if (Object.prototype.hasOwnProperty.call(vars, key)
          && vars[key] !== undefined && vars[key] !== null) {
          return String(vars[key])
        }
        if (!missing.includes(key)) missing.push(key)
        return match
      })
      const caseId = str(options?.caseId ?? options?.case_id)
      const renderId = newId('render')
      db.prepare(`INSERT INTO doc_renders (id, template_id, case_id, title, content, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(
        renderId, template.id, caseId, deriveTitle(content, template.name), content, nowIso(),
      )
      return { render: getRenderRow(renderId), content, missing }
    },

    /**
     * List rendered documents, newest first.
     * @param {{ templateId?: string, caseId?: string, limit?: number }} [input]
     */
    listRenders(input = {}) {
      const clauses = []
      const params = []
      const templateId = str(input.templateId ?? input.template_id)
      if (templateId !== '') {
        clauses.push('template_id = ?')
        params.push(templateId)
      }
      const caseId = str(input.caseId ?? input.case_id)
      if (caseId !== '') {
        clauses.push('case_id = ?')
        params.push(caseId)
      }
      const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 100)
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      return db.prepare(`${renderSelect} ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
        .all(...params, limit).map(toRender)
    },

    /**
     * Read one render by id.
     * @param {string} id - render id.
     */
    getRender(id) {
      const renderId = str(id)
      if (renderId === '') throw docsError('缺少渲染记录 id', 400)
      const render = getRenderRow(renderId)
      if (render === undefined) throw docsError(`渲染记录不存在: ${renderId}`, 404)
      return render
    },

    /**
     * Write one rendered document under `<db dir>/exports/` as Markdown (default)
     * or as a minimal OOXML `.docx`. The filename is sanitised to a basename (path
     * traversal is rejected), the export directory is the only writable location.
     * @param {string} renderId - render id.
     * @param {string} [filename] - optional caller-supplied file name.
     * @param {'md' | 'docx'} [format] - export format.
     * @returns {{ path: string, bytes: number, filename: string, format: string, render: object }}
     */
    exportRender(renderId, filename = '', format = 'md') {
      const render = this.getRender(renderId)
      const kind = str(format).toLowerCase() === 'docx' ? 'docx' : 'md'
      const safeName = safeExportName(filename, render.title, kind)
      mkdirSync(exportsDir, { recursive: true })
      const exportsRoot = resolve(exportsDir)
      const target = resolve(exportsRoot, safeName)
      if (!target.startsWith(`${exportsRoot}${sep}`)) {
        throw docsError('导出路径非法（必须位于导出目录内）', 400)
      }
      const payload = kind === 'docx' ? buildDocx(render.content) : Buffer.from(render.content, 'utf8')
      writeFileSync(target, payload)
      return {
        path: target,
        bytes: payload.length,
        filename: safeName,
        format: kind,
        render,
      }
    },

    /** The directory Markdown exports are written to (shown by `/state`). */
    exportRoot() {
      return resolve(exportsDir)
    },

    /* ---------------------------------------------------- documents (文书库) -- */

    /**
     * List 文书库 documents, newest updated first.
     * @param {{ query?: string, q?: string, caseId?: string, case_id?: string, limit?: number }} [input]
     */
    listDocuments(input = {}) {
      const clauses = []
      const params = []
      clauses.push(input.trashed === true ? "deleted_at <> ''" : "deleted_at = ''")
      const query = str(input.query ?? input.q)
      if (query !== '') {
        clauses.push('(title LIKE ? OR content LIKE ?)')
        params.push(`%${query}%`, `%${query}%`)
      }
      const caseId = str(input.caseId ?? input.case_id)
      if (caseId !== '') {
        clauses.push('case_id = ?')
        params.push(caseId)
      }
      const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200)
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      return db.prepare(`${documentSelect} ${where} ORDER BY updated_at DESC, rowid DESC LIMIT ?`)
        .all(...params, limit).map(toDocument)
    },

    /**
     * Read one 文书库 document by id.
     * @param {string} id - document id.
     * @param {{ includeDeleted?: boolean }} [options]
     */
    getDocument(id, options = {}) {
      const documentId = str(id)
      if (documentId === '') throw docsError('缺少文书 id', 400)
      const document = getDocumentRow(documentId)
      if (document === undefined) throw docsError(`文书不存在: ${documentId}`, 404)
      if (document.deleted_at !== '' && options.includeDeleted !== true) {
        throw docsError(`文书在回收站: ${documentId}（先 document_restore_trash 恢复）`, 404)
      }
      return document
    },

    /**
     * Create one 文书库 document.
     * @param {{ title: string, content?: string, kind?: string, case_id?: string,
     *   caseId?: string, attachment_path?: string, attachmentPath?: string }} input
     */
    createDocument(input = {}) {
      const title = str(input?.title)
      if (title === '') throw docsError('文书标题不能为空', 400)
      const timestamp = nowIso()
      const id = newId('document')
      db.prepare(`INSERT INTO documents
        (id, title, kind, case_id, content, source, render_id, attachment_path, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, title.slice(0, 200), str(input?.kind), str(input?.case_id ?? input?.caseId),
        bodyText(input?.content), 'manual', '',
        str(input?.attachment_path ?? input?.attachmentPath), timestamp, timestamp,
      )
      return getDocumentRow(id)
    },

    /**
     * Update one 文书库 document; only the supplied fields change. Editing the
     * title/kind/content snapshots the previous state into `doc_versions` and
     * bumps `revision`.
     * @param {string} id - document id.
     * @param {object} [patch]
     */
    updateDocument(id, patchIn = {}) {
      const documentId = str(id)
      if (documentId === '') throw docsError('缺少文书 id', 400)
      const existing = getDocumentRow(documentId)
      if (existing === undefined) throw docsError(`文书不存在: ${documentId}`, 404)
      if (existing.deleted_at !== '') throw docsError(`文书在回收站，不能编辑: ${documentId}`, 400)
      const patch = patchIn ?? {}
      const fields = []
      const params = []
      if (patch.title !== undefined) {
        const title = str(patch.title)
        if (title === '') throw docsError('文书标题不能为空', 400)
        fields.push('title = ?')
        params.push(title.slice(0, 200))
      }
      if (patch.kind !== undefined) {
        fields.push('kind = ?')
        params.push(str(patch.kind))
      }
      if (patch.case_id !== undefined || patch.caseId !== undefined) {
        fields.push('case_id = ?')
        params.push(str(patch.case_id ?? patch.caseId))
      }
      if (patch.content !== undefined) {
        fields.push('content = ?')
        params.push(bodyText(patch.content))
      }
      if (patch.attachment_path !== undefined || patch.attachmentPath !== undefined) {
        fields.push('attachment_path = ?')
        params.push(str(patch.attachment_path ?? patch.attachmentPath))
      }
      const contentChanged = patch.content !== undefined && bodyText(patch.content) !== existing.content
      const titleChanged = patch.title !== undefined && str(patch.title) !== existing.title
      const kindChanged = patch.kind !== undefined && str(patch.kind) !== existing.kind
      if (contentChanged || titleChanged || kindChanged) {
        snapshotDocument(existing, str(patch.note) || 'update')
        fields.push('revision = ?')
        params.push(existing.revision + 1)
      }
      if (fields.length === 0) return getDocumentRow(documentId)
      fields.push('updated_at = ?')
      params.push(nowIso(), documentId)
      db.prepare(`UPDATE documents SET ${fields.join(', ')} WHERE id = ?`).run(...params)
      return getDocumentRow(documentId)
    },

    /**
     * Move one 文书库 document to 回收站 (soft delete); `purgeDocument` erases it.
     * @param {string} id - document id.
     */
    deleteDocument(id) {
      const documentId = str(id)
      if (documentId === '') throw docsError('缺少文书 id', 400)
      const existing = getDocumentRow(documentId)
      if (existing === undefined) throw docsError(`文书不存在: ${documentId}`, 404)
      if (existing.deleted_at !== '') return { ok: true, id: documentId, already: true }
      const timestamp = nowIso()
      db.prepare('UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ?')
        .run(timestamp, timestamp, documentId)
      return { ok: true, id: documentId }
    },

    /**
     * Restore one document from 回收站.
     * @param {string} id - document id.
     */
    restoreDocument(id) {
      const documentId = str(id)
      if (documentId === '') throw docsError('缺少文书 id', 400)
      const existing = getDocumentRow(documentId)
      if (existing === undefined) throw docsError(`文书不存在: ${documentId}`, 404)
      if (existing.deleted_at === '') throw docsError(`文书不在回收站: ${documentId}`, 400)
      db.prepare("UPDATE documents SET deleted_at = '', updated_at = ? WHERE id = ?").run(nowIso(), documentId)
      return getDocumentRow(documentId)
    },

    /**
     * Permanently delete one document and every version of it.
     * @param {string} id - document id.
     */
    purgeDocument(id) {
      const documentId = str(id)
      if (documentId === '') throw docsError('缺少文书 id', 400)
      if (getDocumentRow(documentId) === undefined) throw docsError(`文书不存在: ${documentId}`, 404)
      db.prepare('DELETE FROM doc_versions WHERE document_id = ?').run(documentId)
      db.prepare('DELETE FROM documents WHERE id = ?').run(documentId)
      return { ok: true, id: documentId, purged: true }
    },

    /**
     * List the version history of one document, newest first.
     * @param {string} id - document id.
     * @param {{ limit?: number }} [input]
     */
    listVersions(id, input = {}) {
      const documentId = str(id)
      if (documentId === '') throw docsError('缺少文书 id', 400)
      if (getDocumentRow(documentId) === undefined) throw docsError(`文书不存在: ${documentId}`, 404)
      const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200)
      return db.prepare(`${versionSelect} WHERE document_id = ? ORDER BY revision DESC, created_at DESC LIMIT ?`)
        .all(documentId, limit).map(toVersion)
    },

    /**
     * Restore one historical version as the current content. The state being
     * replaced is snapshotted first, so the restore itself is undoable.
     * @param {string} id - document id.
     * @param {string} versionId - version id from `listVersions`.
     */
    restoreVersion(id, versionId) {
      const documentId = str(id)
      const versionKey = str(versionId)
      if (documentId === '') throw docsError('缺少文书 id', 400)
      if (versionKey === '') throw docsError('缺少版本 id', 400)
      const existing = this.getDocument(documentId)
      const version = toVersion(db.prepare(`${versionSelect} WHERE id = ? AND document_id = ?`).get(versionKey, documentId))
      if (version === undefined || version === null) throw docsError(`版本不存在: ${versionKey}`, 404)
      snapshotDocument(existing, `restore r${version.revision}`)
      db.prepare(`UPDATE documents SET title = ?, kind = ?, content = ?, revision = ?, updated_at = ?
        WHERE id = ?`).run(
        version.title || existing.title, version.kind, version.content,
        existing.revision + 1, nowIso(), documentId,
      )
      return getDocumentRow(documentId)
    },

    /**
     * Copy one render into the 文书库, keeping the render id for traceability.
     * @param {string} renderId - render id from `template_render`.
     * @param {string} [title] - optional title override.
     */
    documentFromRender(renderId, title = '') {
      const render = this.getRender(renderId)
      const timestamp = nowIso()
      const id = newId('document')
      db.prepare(`INSERT INTO documents
        (id, title, kind, case_id, content, source, render_id, attachment_path, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, str(title) || render.title || '未命名文书', '', render.case_id, render.content,
        'render', render.id, '', timestamp, timestamp,
      )
      return getDocumentRow(id)
    },

    /**
     * Read a bounded UTF-8 preview of one document attachment.
     * @param {string} id - document id.
     * @param {{ maxBytes?: number }} [options]
     */
    documentAttachment(id, options = {}) {
      const document = this.getDocument(id)
      const path = str(document.attachment_path)
      if (path === '') throw docsError(`文书没有附件: ${document.id}`, 404)
      const target = resolve(path)
      if (!existsSync(target) || !statSync(target).isFile()) {
        throw docsError(`附件不存在: ${path}`, 404)
      }
      const limit = Math.min(Math.max(Number(options.maxBytes) || 262144, 1024), 1048576)
      const size = statSync(target).size
      const fd = openSync(target, 'r')
      let buffer
      try {
        buffer = Buffer.alloc(Math.min(size, limit))
        const read = readSync(fd, buffer, 0, buffer.length, 0)
        buffer = buffer.subarray(0, read)
      } finally {
        closeSync(fd)
      }
      return {
        document_id: document.id,
        path: target,
        bytes: size,
        preview_bytes: buffer.length,
        truncated: size > buffer.length,
        text: buffer.toString('utf8'),
      }
    },

    /** Summary counts for the panel footer and `/state`. */
    stats() {
      const count = (sql) => Number(db.prepare(sql).get().n)
      return {
        templates: count('SELECT COUNT(*) AS n FROM doc_templates'),
        renders: count('SELECT COUNT(*) AS n FROM doc_renders'),
        documents: count("SELECT COUNT(*) AS n FROM documents WHERE deleted_at = ''"),
        documents_trash: count("SELECT COUNT(*) AS n FROM documents WHERE deleted_at <> ''"),
        versions: count('SELECT COUNT(*) AS n FROM doc_versions'),
      }
    },
  }
}

/**
 * Register the docs plugin: the tools and the HTTP API.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ dbPath?: string }} [config] - optional database path override.
 */
export function apply(ctx, config) {
  const dbPath = resolveDbPath(config)
  const db = openDocsDatabase(dbPath)
  const docs = createDocsService(db, dbPath)

  // Engine-owned resources are released with this plugin fiber.
  ctx.effect(() => () => { try { db.close() } catch {} })

  ctx.tools.register(defineTool({
    name: 'template_list',
    description:
      '列出 Juscite 文书模板（名称 / 类别 / 占位符 / 模板 id）。用户说「有哪些文书模板」「用民事起诉状起草」时先调用，'
      + '拿到的模板 id 传给 template_render。',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          templates: { type: 'array', required: true, items: TEMPLATE_SCHEMA },
          count: { type: 'integer', required: true, description: '模板总数.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '当前没有文书模板。'
          : `共 ${value.count} 个文书模板：\n${value.templates.map((template) => `- ${template.name}`
            + `（${template.kind || '未分类'}） · 占位符: ${template.placeholders.length === 0
              ? '无' : template.placeholders.join('、')} · id=${template.id}`).join('\n')}`,
      }],
    },
    execute() {
      const templates = docs.listTemplates()
      return Promise.resolve({ templates, count: templates.length })
    },
    presentCall: () => ({ card: 'generic', title: '文书模板', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'template_render',
    description:
      '用指定模板渲染一份文书：vars 是占位符变量对象（键为 {{占位符}} 中的名字，如 {"当事人":"张三"}）。'
      + '返回渲染正文与未提供变量的 missing 列表（缺失变量会保留 {{占位符}} 原文）。用户要求起草起诉状/律师函等文书时使用；'
      + '先 template_list 拿模板 id，缺失变量可追问用户后再渲染。',
    parameters: {
      template_id: { type: 'string', required: true, description: '模板 id，来自 template_list.' },
      vars: {
        type: 'object',
        additionalProperties: true,
        required: true,
        description: '占位符变量对象，键名与模板占位符一致（如 {"当事人":"张三","案由":"合同纠纷"}）.',
      },
      case_id: { type: 'string', description: '可选关联案件 id，便于归档.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          render: RENDER_SCHEMA,
          content: { type: 'string', required: true, description: '渲染后的正文.' },
          missing: {
            type: 'array',
            required: true,
            items: { type: 'string' },
            description: '未提供取值的占位符（正文中保留 {{占位符}}）.',
          },
        },
      },
      render: (_args, value) => {
        const lines = [
          `已渲染「${value.render.title}」（渲染记录 id=${value.render.id}，模板 id=${value.render.template_id}）：`,
          '',
          value.content,
          '',
        ]
        lines.push(value.missing.length === 0
          ? '所有占位符均已填充。'
          : `缺失变量 ${value.missing.length} 个：${value.missing.join('、')}（正文保留 {{…}} 占位，补充后可重新渲染）`)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute(args) {
      const templateId = str(args?.template_id)
      if (templateId === '') throw new Error('缺少模板 id')
      return Promise.resolve(docs.renderTemplate(templateId, args?.vars ?? {}, { caseId: args?.case_id }))
    },
    presentCall: () => ({ card: 'generic', title: '渲染文书', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'doc_export',
    description:
      '把已渲染的文书导出成文件：format=md（默认）导出 Markdown，format=docx 导出 Word（最小 OOXML，'
      + '可直接用 Word/WPS 打开）。写到 Juscite 的导出目录，文件名自动清洗并强制对应后缀。'
      + '用户说「导出这份文书」「下载起诉状」「给我 Word 版」时使用；render_id 来自 template_render 的 render.id。'
      + '返回导出文件的绝对路径、字节数与格式。',
    parameters: {
      render_id: { type: 'string', required: true, description: '渲染记录 id（template_render 返回的 render.id）.' },
      filename: {
        type: 'string',
        description: '可选文件名；只允许 base name（不能含路径分隔符或 ..），后缀按 format 自动补 .md / .docx.',
      },
      format: {
        type: 'string',
        enum: ['md', 'docx'],
        description: '导出格式，默认 md；docx 生成可打开的 Word 文档。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true, description: '导出文件的绝对路径.' },
          bytes: { type: 'integer', required: true, description: '文件字节数.' },
          filename: { type: 'string', required: true, description: '实际使用的文件名.' },
          format: { type: 'string', required: true, description: '实际导出格式（md / docx）.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已导出 ${value.format === 'docx' ? 'Word' : 'Markdown'}：${value.path}`
          + `（${value.filename}，${value.bytes} 字节）`,
      }],
    },
    execute(args) {
      const renderId = str(args?.render_id)
      if (renderId === '') throw new Error('缺少渲染记录 id')
      const exported = docs.exportRender(renderId, args?.filename, args?.format)
      return Promise.resolve({
        path: exported.path, bytes: exported.bytes, filename: exported.filename, format: exported.format,
      })
    },
    presentCall: () => ({ card: 'generic', title: '导出文书', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_list',
    description:
      '列出 Juscite 文书库（已有文书，不是模板）：可按关键词在标题/正文里筛选，也可按关联案件筛选。'
      + '用户说「我的文书」「找一下那份起诉状」时使用；拿到 id 后再用 document_get 看正文。',
    parameters: {
      query: { type: 'string', description: '关键词（匹配标题或正文，可留空）.' },
      case_id: { type: 'string', description: '只看某个案件的文书.' },
      limit: { type: 'integer', description: '返回条数上限，默认 50，最大 200.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          documents: { type: 'array', required: true, items: DOCUMENT_SCHEMA },
          count: { type: 'integer', required: true, description: '本次返回条数.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '文书库里没有匹配的文书。'
          : `共 ${value.count} 份：\n${value.documents.map((document) => `- ${document.title}`
            + `（${document.kind || '未分类'}${document.case_id === '' ? '' : ` · 案件 ${document.case_id}`}`
            + ` · ${document.source === 'render' ? '渲染入库' : '手写'} · id=${document.id}`).join('\n')}`,
      }],
    },
    execute(args) {
      const documents = docs.listDocuments(args ?? {})
      return Promise.resolve({ documents, count: documents.length })
    },
    presentCall: () => ({ card: 'generic', title: '文书库', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_get',
    description:
      '读取文书库里一份文书的完整正文与元信息。用户说「打开那份文书」「把起诉状全文给我」时使用；'
      + 'id 来自 document_list。',
    parameters: {
      id: { type: 'string', required: true, description: '文书 id，来自 document_list.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { document: DOCUMENT_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `# ${value.document.title}\n\n${value.document.content}`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      return Promise.resolve({ document: docs.getDocument(id) })
    },
    presentCall: () => ({ card: 'generic', title: '读取文书', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_create',
    description:
      '在文书库里新建一份文书（手写/粘贴正文，或登记一个已有附件）。标题必填。'
      + '用户说「把这份内容存进文书库」「记一份新文书」时使用。',
    parameters: {
      title: { type: 'string', required: true, description: '文书标题.' },
      content: { type: 'string', description: '正文（Markdown 即可）.' },
      kind: { type: 'string', description: '类别，如 诉讼文书/函件/合同/意见书/其他.' },
      case_id: { type: 'string', description: '可选关联案件 id.' },
      attachment_path: { type: 'string', description: '可选附件绝对路径（已有文件）.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { document: DOCUMENT_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已入库：${value.document.title}（id=${value.document.id}）`,
      }],
    },
    execute(args) {
      return Promise.resolve({ document: docs.createDocument(args ?? {}) })
    },
    presentCall: () => ({ card: 'generic', title: '新建文书', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_update',
    description: '修改文书库里一份文书的标题/正文/类别/关联案件/附件路径；只改传入的字段。',
    parameters: {
      id: { type: 'string', required: true, description: '文书 id.' },
      title: { type: 'string', description: '新标题.' },
      content: { type: 'string', description: '新正文.' },
      kind: { type: 'string', description: '新类别.' },
      case_id: { type: 'string', description: '新关联案件 id（空串表示解绑）.' },
      attachment_path: { type: 'string', description: '新附件绝对路径.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { document: DOCUMENT_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已更新：${value.document.title}（id=${value.document.id}）`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      const { id: _ignored, ...patch } = args ?? {}
      return Promise.resolve({ document: docs.updateDocument(id, patch) })
    },
    presentCall: () => ({ card: 'generic', title: '修改文书', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_delete',
    description: '把一份文书移入回收站（软删除，可恢复；彻底删除用 document_purge）。删除前应向用户确认。',
    parameters: {
      id: { type: 'string', required: true, description: '文书 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, id: { type: 'string', required: true } },
      },
      render: (_args, value) => [{ type: 'text', text: `已删除文书 ${value.id}` }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      return Promise.resolve(docs.deleteDocument(id))
    },
    presentCall: () => ({ card: 'generic', title: '删除文书', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_save_render',
    description:
      '把一次渲染结果（template_render 返回的 render.id）存进文书库，保留来源渲染 id。'
      + '用户说「这份渲染好的文书存起来」时使用。',
    parameters: {
      render_id: { type: 'string', required: true, description: '渲染记录 id.' },
      title: { type: 'string', description: '可选标题覆盖，默认用渲染标题.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { document: DOCUMENT_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已入库：${value.document.title}（id=${value.document.id}，来源渲染 ${value.document.render_id}）`,
      }],
    },
    execute(args) {
      const renderId = str(args?.render_id)
      if (renderId === '') throw new Error('缺少渲染记录 id')
      return Promise.resolve({ document: docs.documentFromRender(renderId, args?.title) })
    },
    presentCall: () => ({ card: 'generic', title: '渲染结果入库', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_attachment',
    description:
      '读取文书附件的文本预览（最多 256 KB，超出会标 truncated）。用户说「附件里写了什么」时使用；'
      + '只能读文书 attachment_path 指向的那一个文件。',
    parameters: {
      id: { type: 'string', required: true, description: '文书 id.' },
      max_bytes: { type: 'integer', description: '预览字节上限，默认 262144，最大 1048576.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          bytes: { type: 'integer', required: true, description: '附件总字节数.' },
          preview_bytes: { type: 'integer', required: true, description: '本次读到的字节数.' },
          truncated: { type: 'boolean', required: true, description: '是否被截断.' },
          text: { type: 'string', required: true, description: 'UTF-8 文本预览.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `附件 ${value.path}（${value.bytes} 字节${value.truncated ? '，已截断' : ''}）：\n\n${value.text}`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      const attachment = docs.documentAttachment(id, { maxBytes: args?.max_bytes })
      return Promise.resolve({
        path: attachment.path,
        bytes: attachment.bytes,
        preview_bytes: attachment.preview_bytes,
        truncated: attachment.truncated,
        text: attachment.text,
      })
    },
    presentCall: () => ({ card: 'generic', title: '读取附件', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_versions',
    description:
      '列出一份文书的版本历史（每次改标题/正文/类别都会留一版）。用户问「之前的版本」「改回上一稿」时使用；'
      + '拿到版本 id 后可用 document_restore_version 恢复。',
    parameters: {
      id: { type: 'string', required: true, description: '文书 id.' },
      limit: { type: 'integer', description: '最多返回几个版本，默认 50，最大 200.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          document: DOCUMENT_SCHEMA,
          versions: { type: 'array', required: true, items: VERSION_SCHEMA },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.versions.length === 0
          ? `「${value.document.title}」还没有历史版本（只改过附件不算新版本）。`
          : `「${value.document.title}」共 ${value.versions.length} 个历史版本：\n`
            + value.versions.map((version) => `- r${version.revision}`
              + `（${version.created_at.slice(0, 16).replace('T', ' ')} · ${version.note || 'edit'}`
              + ` · id=${version.id}）`).join('\n'),
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      const document = docs.getDocument(id)
      return Promise.resolve({ document, versions: docs.listVersions(id, { limit: args?.limit }) })
    },
    presentCall: () => ({ card: 'generic', title: '文书版本', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_restore_version',
    description:
      '把某个历史版本恢复成当前正文（恢复前的状态也会存成新版本，可再撤回）。'
      + '用户说「回到上一版」「用 r2 那稿」时使用；版本 id 来自 document_versions。',
    parameters: {
      id: { type: 'string', required: true, description: '文书 id.' },
      version_id: { type: 'string', required: true, description: '版本 id，来自 document_versions.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { document: DOCUMENT_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已恢复：${value.document.title}（现在 r${value.document.revision}）`,
      }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      return Promise.resolve({ document: docs.restoreVersion(id, args?.version_id) })
    },
    presentCall: () => ({ card: 'generic', title: '恢复版本', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_trash_list',
    description: '列出回收站里的文书（已软删除、可恢复或彻底删除）。',
    parameters: {
      query: { type: 'string', description: '可选关键词（标题或正文）.' },
      limit: { type: 'integer', description: '默认 50，最大 200.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          documents: { type: 'array', required: true, items: DOCUMENT_SCHEMA },
          count: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '回收站是空的。'
          : `回收站 ${value.count} 份：\n${value.documents.map((document) => `- ${document.title}`
            + `（删除于 ${document.deleted_at.slice(0, 16).replace('T', ' ')} · id=${document.id}）`).join('\n')}`,
      }],
    },
    execute(args) {
      const documents = docs.listDocuments({ ...args, trashed: true })
      return Promise.resolve({ documents, count: documents.length })
    },
    presentCall: () => ({ card: 'generic', title: '回收站', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_restore_trash',
    description: '把回收站里的文书恢复回文书库。用户说「把刚删的那份找回来」时使用。',
    parameters: {
      id: { type: 'string', required: true, description: '文书 id（来自 document_trash_list）.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { document: DOCUMENT_SCHEMA },
      },
      render: (_args, value) => [{ type: 'text', text: `已恢复：${value.document.title}（id=${value.document.id}）` }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      return Promise.resolve({ document: docs.restoreDocument(id) })
    },
    presentCall: () => ({ card: 'generic', title: '恢复文书', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'document_purge',
    description:
      '把文书从回收站彻底删除（连同全部历史版本，不可恢复）。只能在文书已进回收站后使用；'
      + '调用前必须向用户确认。',
    parameters: {
      id: { type: 'string', required: true, description: '回收站里的文书 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          id: { type: 'string', required: true },
          purged: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `已彻底删除文书 ${value.id}` }],
    },
    execute(args) {
      const id = str(args?.id)
      if (id === '') throw new Error('缺少文书 id')
      const existing = docs.getDocument(id, { includeDeleted: true })
      if (existing.deleted_at === '') throw new Error('文书还在文书库，先 document_delete 移入回收站')
      return Promise.resolve(docs.purgeDocument(id))
    },
    presentCall: () => ({ card: 'generic', title: '彻底删除', kind: 'other' }),
  }))

  /* ------------------------------------------------------------------ HTTP ---- */
  //
  // Exact Fetch routes under `/api`: the shared Connection channel authenticates
  // every request before dispatch, so the docs store is never reachable from
  // another local process or an arbitrary page.

  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

  /**
   * Register one authenticated route on the shared API channel.
   * @param {string} path - suffix below `/api/juscite-docs`.
   * @param {ReadonlyArray<'GET' | 'HEAD' | 'POST'>} methods - owned methods.
   * @param {(request: Request) => Promise<Response>} handler - route body.
   */
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-docs${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        const status = Number(error?.docsStatus) || 400
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, status)
      }
    },
  }), `juscite-docs: /api/juscite-docs${path}`)

  apiRoute('/state', ['GET', 'HEAD'], async () => json({
    ok: true,
    templates: docs.listTemplates(),
    renders: docs.listRenders({ limit: 20 }),
    documents: docs.listDocuments({ limit: 20 }),
    stats: docs.stats(),
    exportDir: docs.exportRoot(),
  }))
  apiRoute('/templates/create', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, template: docs.createTemplate(body) })
  })
  apiRoute('/templates/update', ['POST'], async (request) => {
    const { id, ...patch } = (await request.json()) ?? {}
    return json({ ok: true, template: docs.updateTemplate(id, patch) })
  })
  apiRoute('/templates/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(docs.deleteTemplate(body.id))
  })
  apiRoute('/render', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const templateId = body.templateId ?? body.template_id ?? body.id ?? ''
    if (str(templateId) === '') return json({ ok: false, error: '缺少模板 id' }, 400)
    return json({ ok: true, ...docs.renderTemplate(templateId, body.vars, { caseId: body.caseId ?? body.case_id }) })
  })
  apiRoute('/documents', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const documents = docs.listDocuments({
      query: url.searchParams.get('query') ?? url.searchParams.get('q') ?? '',
      caseId: url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '',
      limit: url.searchParams.get('limit') ?? undefined,
    })
    return json({ ok: true, documents, count: documents.length })
  })
  apiRoute('/documents/get', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    return json({ ok: true, document: docs.getDocument(url.searchParams.get('id') ?? '') })
  })
  apiRoute('/documents/create', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, document: docs.createDocument(body) })
  })
  apiRoute('/documents/update', ['POST'], async (request) => {
    const { id, ...patch } = (await request.json()) ?? {}
    return json({ ok: true, document: docs.updateDocument(id, patch) })
  })
  apiRoute('/documents/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(docs.deleteDocument(body.id))
  })
  apiRoute('/documents/versions', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const id = url.searchParams.get('id') ?? ''
    if (id.trim() === '') return json({ ok: false, error: '缺少文书 id' }, 400)
    return json({ ok: true, versions: docs.listVersions(id, { limit: url.searchParams.get('limit') }) })
  })
  apiRoute('/documents/restore-version', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, document: docs.restoreVersion(body.id, body.version_id ?? body.versionId) })
  })
  apiRoute('/documents/trash', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const documents = docs.listDocuments({
      trashed: true,
      query: url.searchParams.get('query') ?? '',
      limit: url.searchParams.get('limit') ?? undefined,
    })
    return json({ ok: true, documents, count: documents.length })
  })
  apiRoute('/documents/restore', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, document: docs.restoreDocument(body.id) })
  })
  apiRoute('/documents/purge', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const existing = docs.getDocument(body.id, { includeDeleted: true })
    if (existing.deleted_at === '') return json({ ok: false, error: '文书还在文书库，先移入回收站' }, 400)
    return json(docs.purgeDocument(body.id))
  })
  apiRoute('/documents/from-render', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const renderId = body.render_id ?? body.renderId ?? body.id ?? ''
    if (str(renderId) === '') return json({ ok: false, error: '缺少渲染记录 id' }, 400)
    return json({ ok: true, document: docs.documentFromRender(renderId, body.title) })
  })
  apiRoute('/documents/attachment', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const id = url.searchParams.get('id') ?? ''
    if (id.trim() === '') return json({ ok: false, error: '缺少文书 id' }, 400)
    return json({ ok: true, ...docs.documentAttachment(id, { maxBytes: url.searchParams.get('maxBytes') }) })
  })
  apiRoute('/export', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const renderId = url.searchParams.get('id') ?? ''
    if (renderId.trim() === '') return json({ ok: false, error: '缺少渲染记录 id' }, 400)
    const format = (url.searchParams.get('format') ?? 'md').toLowerCase() === 'docx' ? 'docx' : 'md'
    const exported = docs.exportRender(renderId, url.searchParams.get('filename') ?? '', format)
    const asciiName = exported.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")
    const body = format === 'docx' ? readFileSync(exported.path) : exported.render.content
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': format === 'docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(exported.filename)}`,
        'cache-control': 'no-store',
      },
    })
  })
}
