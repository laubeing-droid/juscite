import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { read, utils } from 'xlsx'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { MAX_COLUMNS, MAX_ROWS } from '../shared/constants.js'
import { docsError, fail } from '../shared/utils.js'

const MAX_ENTERED = 2000

const TEMPLATE_COLS = [
  ['revision', 'INTEGER NOT NULL DEFAULT 1'],
  ['docx_document_id', "TEXT NOT NULL DEFAULT ''"],
  ['field_schema', "TEXT NOT NULL DEFAULT '{}'"],
  ['title_template', "TEXT NOT NULL DEFAULT ''"],
  ['default_values', "TEXT NOT NULL DEFAULT '{}'"],
  ['engine', "TEXT NOT NULL DEFAULT 'text'"],
]

export function ensureBatchSchema(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(doc_templates)').all().map((c) => c.name))
  for (const [col, def] of TEMPLATE_COLS) {
    if (!columns.has(col)) db.exec(`ALTER TABLE doc_templates ADD COLUMN ${col} ${def}`)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS doc_template_batches(id TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',template_id TEXT NOT NULL,template_revision INTEGER NOT NULL,source_document_id TEXT NOT NULL,source_revision INTEGER NOT NULL,input_json TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS doc_template_batch_rows(batch_id TEXT NOT NULL,row_number INTEGER NOT NULL,values_json TEXT NOT NULL,entered_json TEXT NOT NULL DEFAULT '{}',status TEXT NOT NULL DEFAULT 'queued',document_id TEXT NOT NULL DEFAULT '',document_revision INTEGER,missing_json TEXT NOT NULL DEFAULT '[]',missing_keys_json TEXT NOT NULL DEFAULT '[]',error_code TEXT NOT NULL DEFAULT '',error_message TEXT NOT NULL DEFAULT '',PRIMARY KEY(batch_id,row_number));
    CREATE TABLE IF NOT EXISTS doc_template_batch_mappings(template_id TEXT PRIMARY KEY,mapping_json TEXT NOT NULL,updated_at TEXT NOT NULL);`)
}

function readCsvText(buffer, encoding) {
  const wanted = encoding === undefined || encoding === null || encoding === '' ? 'utf-8' : String(encoding).toLowerCase()
  if (wanted !== 'utf-8' && wanted !== 'gb18030') throw docsError(`encoding 只支持 utf-8 或 gb18030（收到 ${encoding}）`)
  try {
    return new TextDecoder(wanted, { fatal: true }).decode(buffer).replace(/^\uFEFF/, '')
  } catch {
    if (wanted === 'utf-8') {
      const error = docsError('这份 CSV 不是有效 UTF-8；请按 GB18030 编码重新导入（encoding_required）。', 400, 'encoding_required')
      error.reasonCode = 'encoding_required'
      throw error
    }
    throw docsError('这份 CSV 无法按 GB18030 解码；请核对文件编码。')
  }
}

function openWorkbook(fileName, buffer, encoding, ext) {
  try {
    return ext !== '.csv' ? read(buffer, { type: 'buffer' }) : read(readCsvText(buffer, encoding), { type: 'string', raw: true })
  } catch (error) {
    if (error?.code === 'encoding_required' || error?.docsStatus) throw error
    throw docsError(`${fileName.slice(fileName.lastIndexOf('/') + 1).slice(fileName.lastIndexOf('\\') + 1) || fileName} 无法按表格读取。`)
  }
}

export function readSpreadsheet(fileName, buffer, encoding) {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
  if (!['.csv', '.xlsx', '.xls'].includes(ext)) throw docsError('请选择 .csv / .xlsx / .xls 数据表。')
  const workbook = openWorkbook(fileName, buffer, encoding, ext)
  const sheet = workbook.SheetNames[0] ? workbook.Sheets[workbook.SheetNames[0]] : undefined
  if (!sheet?.['!ref']) throw docsError('这份数据表是空的。')
  const first = utils.decode_range(sheet['!ref']).s.r
  const grid = utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: true })
    .map((cells) => cells.map((cell) => String(cell ?? '').trim()))
  const blank = (cells) => cells.every((c) => !c)
  const headerAt = grid.findIndex((cells) => !blank(cells))
  if (headerAt < 0) throw docsError('这份数据表是空的。')
  const lastAt = grid.findLastIndex((cells) => !blank(cells))
  const width = Math.max(0, ...grid.slice(headerAt, lastAt + 1).map((c) => c.findLastIndex(Boolean) + 1))
  if (width > MAX_COLUMNS) throw docsError(`这份数据表有 ${width} 列；一次最多 ${MAX_COLUMNS} 列。`)
  const header = Array.from({ length: width }, (_, i) => grid[headerAt][i] ?? '')
  const columns = []
  for (const [index, cell] of header.entries()) {
    const name = cell || `Column ${utils.encode_col(index)}`
    let unique = name
    for (let n = 2; columns.includes(unique); n++) unique = `${name} (${n})`
    columns.push(unique)
  }
  const dropped = { blank: 0, header: 0 }, rows = []
  for (let at = headerAt + 1; at <= lastAt; at++) {
    const values = Array.from({ length: width }, (_, i) => grid[at][i] ?? '')
    if (blank(values)) dropped.blank++
    else if (values.every((v, i) => v.toLowerCase() === header[i].toLowerCase())) dropped.header++
    else rows.push({ row: first + at + 1, values })
  }
  if (!rows.length) throw docsError('表头行以下没有数据行。')
  if (rows.length > MAX_ROWS) throw docsError(`这份数据表有 ${rows.length} 行；一次最多 ${MAX_ROWS} 行。`)
  return { columns, rows, dropped }
}

const STYLE_ATTR_RE = /(?:rFonts|sz|szCs|color|highlight|shd|lang|b|bCs|i|iCs|u|strike|dstrike|vanish|caps|smallCaps|spacing|kern|position|vertAlign|em|fitText)$/
const STYLE_ELEMENT_TAGS = new Set(['rFonts', 'sz', 'szCs', 'color', 'highlight', 'shd', 'lang', 'b', 'bCs', 'i', 'iCs', 'u',
  'strike', 'dstrike', 'vanish', 'caps', 'smallCaps', 'spacing', 'kern', 'position', 'vertAlign', 'em', 'fitText'])
const localTag = (name) => (name.indexOf(':') >= 0 ? name.slice(name.indexOf(':') + 1) : name)

export function templateFingerprint(documentXml) {
  const doc = new DOMParser().parseFromString(documentXml, 'text/xml')
  const walk = (node) => {
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
      const child = node.childNodes[i]
      if (child.nodeType === 3 || child.nodeType === 4) node.removeChild(child)
      else if (child.nodeType === 1) walk(child)
    }
    const doomed = []
    for (let i = 0; i < node.childNodes.length; i++) {
      const child = node.childNodes[i]
      if (child.nodeType === 1 && STYLE_ELEMENT_TAGS.has(localTag(child.tagName || ''))) doomed.push(child)
    }
    doomed.forEach((c) => node.removeChild(c))
  }
  walk(doc.documentElement)
  const all = doc.getElementsByTagName('*')
  for (let i = 0; i < all.length; i++) {
    const el = all[i], doomed = []
    for (let a = 0; a < el.attributes.length; a++) {
      if (STYLE_ATTR_RE.test(localTag(el.attributes[a].nodeName))) doomed.push(el.attributes[a].nodeName)
    }
    doomed.forEach((n) => el.removeAttribute(n))
  }
  return createHash('sha256').update(new XMLSerializer().serializeToString(doc), 'utf8').digest('hex')
}

export function jinjaFields(documentXml) {
  const text = [...documentXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]).join('')
  const seen = new Set(), fields = []
  const add = (key) => { if (!seen.has(key)) { seen.add(key); fields.push({ key, label: key, kind: 'fill' }) } }
  let forDepth = 0
  for (const m of text.matchAll(/\{%\s*(?:tr\s+)?(endfor|for|if|endif|else|elif)\b[^%]*%\}|\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g)) {
    if (m[1]) {
      if (m[1] === 'for') {
        forDepth += 1
        const srcMatch = /\bfor\s+\S+\s+in\s+([A-Za-z_\p{L}][A-Za-z0-9_\p{L}.\[]*)/u.exec(m[0])
        if (srcMatch) add(srcMatch[1].split('.')[0].replace(/\[.*/, ''))
      } else if (m[1] === 'endfor') forDepth = Math.max(0, forDepth - 1)
      continue
    }
    if (forDepth === 0) add(m[2])
  }
  for (const wm of documentXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)) {
    for (const tag of wm[1].matchAll(/\{%\s*(?:tr\s+)?if\s+([A-Za-z_\p{L}][A-Za-z0-9_\p{L}.\[\]]*)\s*%\}/gu)) add(tag[1])
  }
  return { fields, unnamedBlanks: 0 }
}

export function zipEntriesOf(bytes) {
  let eocd = -1
  for (let o = bytes.length - 22; o >= Math.max(0, bytes.length - 66_000); o--) {
    if (bytes.readUInt32LE(o) === 0x06054b50) { eocd = o; break }
  }
  if (eocd < 0) fail('非有效 docx（ZIP 结尾记录缺失）', 400)
  let o = bytes.readUInt32LE(eocd + 16)
  const count = bytes.readUInt16LE(eocd + 10), list = []
  for (let i = 0; i < count; i++) {
    if (o + 46 > bytes.length || bytes.readUInt32LE(o) !== 0x02014b50) fail('非有效 docx（中央目录损坏）', 400)
    const compressedSize = bytes.readUInt32LE(o + 20), nameLen = bytes.readUInt16LE(o + 28)
    const extraLen = bytes.readUInt16LE(o + 30), commentLen = bytes.readUInt16LE(o + 32)
    const localOffset = bytes.readUInt32LE(o + 42)
    const name = bytes.toString('utf8', o + 46, o + 46 + nameLen).replace(/\\/g, '/')
    list.push({ name, compressedSize, method: bytes.readUInt16LE(localOffset + 8), start: localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + bytes.readUInt16LE(localOffset + 28) })
    o += 46 + nameLen + extraLen + commentLen
  }
  return list
}

export function zipEntryText(bytes, entryName) {
  const entry = zipEntriesOf(bytes).find((c) => c.name === entryName)
  if (!entry) return ''
  const raw = bytes.subarray(entry.start, entry.start + entry.compressedSize)
  return entry.method === 0 ? raw.toString('utf8') : inflateRawSync(raw).toString('utf8')
}

export function documentXmlOf(bytes) {
  const xml = zipEntryText(bytes, 'word/document.xml')
  if (xml === '') fail('非有效 docx（缺少 word/document.xml）', 400)
  return xml
}

export function templateXmlsOf(bytes) {
  let xml = ''
  for (const e of zipEntriesOf(bytes)) {
    if (/^word\/(document|header\d+|footer\d+)\.xml$/i.test(e.name)) xml += zipEntryText(bytes, e.name)
  }
  return xml
}

export function strings(value, field) {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) throw docsError(`"${field}" 必须是文本列表。`)
  return value
}

export function mappingOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw docsError('"mapping" 必须把每个字段映射到一列或 null。')
  return Object.fromEntries(Object.entries(value).map(([k, col]) => [k, typeof col === 'string' ? col : null]))
}

export function enteredOf(value) {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value) || !Object.values(value).every((t) => typeof t === 'string' && t.length <= MAX_ENTERED)) {
    throw docsError(`"entered" 必须把字段映射到不超过 ${MAX_ENTERED} 字的文本。`)
  }
  return value
}

export function rowsOf(value) {
  if (!Array.isArray(value) || value.length > MAX_ROWS) throw docsError(`"rows" 最多列 ${MAX_ROWS} 行。`)
  return value.map((row) => {
    const number = row?.row
    if (!Number.isSafeInteger(number) || number < 1) throw docsError('每行都要带表格原行号。')
    return { row: number, values: strings(row.values, 'values'), entered: enteredOf(row.entered) }
  })
}

export const sourceName = (name) => String(name || '').split(/[\\/]/).pop().replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200) || 'spreadsheet'
