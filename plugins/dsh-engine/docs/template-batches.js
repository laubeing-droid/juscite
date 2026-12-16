/** 模板批处理：一个 DOCX 模板 × 一张表格数据，逐行批量生成独立 DOCX 成品
 * （循环/条件/表行模板走 docxtpl worker，legacy 方括号/optional 模板走已建
 * 叶子 fillTemplateDocx），产物按 role=deliverable 登记回原行号，失败行可只
 * 重试。字段/SQL/状态机/调用顺序/固定样本期望照抄固定决定
 * DOCS-TEMPLATE-BATCH-01 的 fixed_contract（施工方案-逐条归位/
 * 低成本施工-固定技术决定-docs.json）；三位置职责固定：upstream/redline/
 * template-batch.js 只有原纯映射，本文件只有本地批次业务，client/docs-client.js
 * 是编辑源。合成来源（见 PROVENANCE.md P02-W01 节）：redline
 * template-batch-routes.ts 的 read/preview/sample/create 语义与缺项/逐行结果、
 * response-schema documents.ex bulk_build 的每实例构建日志语义与 pipeline_runner.ex 的
 * 阶段顺序/部分成功/ZIP 排除失败项语义、element-templates fingerprint_service 的结构
 * 指纹纯函数（删 Django ORM/云 LLM）。 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, utils } from 'xlsx'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { autoMatch, batchDocumentName, identifyingKey, rowFill, templateBatchFields } from './upstream/redline/template-batch.js'
import { fillTemplateDocx } from './upstream/redline/template-fill-leaf.mjs'
import { docxodus } from './upstream/redline/docxodus.js'
import { csvFormulaGuard } from './tabular-export-guard.mjs'
import { documentSkillExecute } from './tools.js'

const fail = (message, status = 400, code = '') => {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  throw error
}
const MAX_ROWS = 1000
const MAX_COLUMNS = 200
const MAX_ENTERED = 2000
// legacy 叶子第 4 参：本次文书偏好快照（TPL-LEAF-01：按原 FirmPreferences 字段
// 传第 4 参数；ALS 已在实件包好，禁止全局单例可变作者——批次每行共用同一显式快照）。
const PREFERENCES_SNAPSHOT = Object.freeze({ attorney: 'juscite', firm: '' })

/* ─────────────────────────── 库表迁移（fixed_contract.sql 照抄） ─────────────────────────── */

// 逐列 PRAGMA table_info + ALTER，保旧正文模板；三张同库批次元数据表。
export function ensureBatchSchema(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(doc_templates)').all().map((column) => column.name))
  if (!columns.has('revision')) db.exec('ALTER TABLE doc_templates ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
  if (!columns.has('docx_document_id')) db.exec("ALTER TABLE doc_templates ADD COLUMN docx_document_id TEXT NOT NULL DEFAULT ''")
  if (!columns.has('field_schema')) db.exec("ALTER TABLE doc_templates ADD COLUMN field_schema TEXT NOT NULL DEFAULT '{}'")
  if (!columns.has('title_template')) db.exec("ALTER TABLE doc_templates ADD COLUMN title_template TEXT NOT NULL DEFAULT ''")
  if (!columns.has('default_values')) db.exec("ALTER TABLE doc_templates ADD COLUMN default_values TEXT NOT NULL DEFAULT '{}'")
  if (!columns.has('engine')) db.exec("ALTER TABLE doc_templates ADD COLUMN engine TEXT NOT NULL DEFAULT 'text'")
  db.exec(`CREATE TABLE IF NOT EXISTS doc_template_batches(id TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',template_id TEXT NOT NULL,template_revision INTEGER NOT NULL,source_document_id TEXT NOT NULL,source_revision INTEGER NOT NULL,input_json TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS doc_template_batch_rows(batch_id TEXT NOT NULL,row_number INTEGER NOT NULL,values_json TEXT NOT NULL,entered_json TEXT NOT NULL DEFAULT '{}',status TEXT NOT NULL DEFAULT 'queued',document_id TEXT NOT NULL DEFAULT '',document_revision INTEGER,missing_json TEXT NOT NULL DEFAULT '[]',missing_keys_json TEXT NOT NULL DEFAULT '[]',error_code TEXT NOT NULL DEFAULT '',error_message TEXT NOT NULL DEFAULT '',PRIMARY KEY(batch_id,row_number));
    CREATE TABLE IF NOT EXISTS doc_template_batch_mappings(template_id TEXT PRIMARY KEY,mapping_json TEXT NOT NULL,updated_at TEXT NOT NULL);`)
}

/* ─────────────────────────── 表格读取（原 routes 229–273 局部复制） ─────────────────────────── */

const BATCH_REQUEST = (message, status = 400, code = '') => {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  return error
}

// CSV 显式编码（fixed_contract.spreadsheet_reader）：仅 utf-8|gb18030，
// TextDecoder fatal——utf-8 坏字节具名 encoding_required 要求选 gb18030，不猜
// windows-1252，不按乱码继续。
function readCsvText(buffer, encoding) {
  const wanted = encoding === undefined || encoding === null || encoding === '' ? 'utf-8' : String(encoding).toLowerCase()
  if (wanted !== 'utf-8' && wanted !== 'gb18030') throw BATCH_REQUEST(`encoding 只支持 utf-8 或 gb18030（收到 ${encoding}）`)
  let text
  try {
    text = new TextDecoder(wanted, { fatal: true }).decode(buffer)
  } catch {
    if (wanted === 'utf-8') {
      const error = BATCH_REQUEST('这份 CSV 不是有效 UTF-8；请按 GB18030 编码重新导入（encoding_required）。', 400, 'encoding_required')
      // reason_code 随响应体透传：宿主对 400 的 code 字段按合同闭集归一
      // （runtime/src/server/router.ts projectApiError），自定义命名错误放 reason_code。
      error.reasonCode = 'encoding_required'
      throw error
    }
    throw BATCH_REQUEST('这份 CSV 无法按 GB18030 解码；请核对文件编码。')
  }
  return text.replace(/^\uFEFF/, '')
}

// The first sheet as text, each cell as the spreadsheet displays it. The first
// non-blank row is the header; the row numbers are the spreadsheet's own.
export function readSpreadsheet(fileName, buffer, encoding) {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
  if (!['.csv', '.xlsx', '.xls'].includes(ext)) throw BATCH_REQUEST('请选择 .csv / .xlsx / .xls 数据表。')
  const workbook = (() => {
    try {
      if (ext !== '.csv') return read(buffer, { type: 'buffer' })
      return read(readCsvText(buffer, encoding), { type: 'string', raw: true })
    } catch (error) {
      if (error?.code === 'encoding_required' || error?.docsStatus) throw error
      throw BATCH_REQUEST(`${fileName.slice(fileName.lastIndexOf('/') + 1).slice(fileName.lastIndexOf('\\') + 1) || fileName} 无法按表格读取。`)
    }
  })()
  const sheet = workbook.SheetNames[0] ? workbook.Sheets[workbook.SheetNames[0]] : undefined
  if (!sheet?.['!ref']) throw BATCH_REQUEST('这份数据表是空的。')
  const first = utils.decode_range(sheet['!ref']).s.r
  const grid = utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: true })
    .map((cells) => cells.map((cell) => String(cell ?? '').trim()))
  const blank = (cells) => cells.every((cell) => !cell)
  const headerAt = grid.findIndex((cells) => !blank(cells))
  if (headerAt < 0) throw BATCH_REQUEST('这份数据表是空的。')
  const lastAt = grid.findLastIndex((cells) => !blank(cells))
  const body = grid.slice(headerAt, lastAt + 1)
  const width = Math.max(0, ...body.map((cells) => cells.findLastIndex(Boolean) + 1))
  if (width > MAX_COLUMNS) throw BATCH_REQUEST(`这份数据表有 ${width} 列；一次最多 ${MAX_COLUMNS} 列。`)
  const header = Array.from({ length: width }, (_, index) => grid[headerAt][index] ?? '')
  const columns = []
  for (const [index, cell] of header.entries()) {
    const name = cell || `Column ${utils.encode_col(index)}`
    let unique = name
    for (let n = 2; columns.includes(unique); n++) unique = `${name} (${n})`
    columns.push(unique)
  }
  const dropped = { blank: 0, header: 0 }
  const rows = []
  for (let at = headerAt + 1; at <= lastAt; at++) {
    const values = Array.from({ length: width }, (_, index) => grid[at][index] ?? '')
    if (blank(values)) dropped.blank++
    else if (values.every((value, index) => value.toLowerCase() === header[index].toLowerCase())) dropped.header++
    else rows.push({ row: first + at + 1, values })
  }
  if (!rows.length) throw BATCH_REQUEST('表头行以下没有数据行。')
  if (rows.length > MAX_ROWS) throw BATCH_REQUEST(`这份数据表有 ${rows.length} 行；一次最多 ${MAX_ROWS} 行。`)
  return { columns, rows, dropped }
}

/* ─────────────────────── 外部模板结构指纹（element-templates fingerprint_service 纯函数） ─────────────────────── */

// 需要忽略的样式属性名后缀（字体、颜色、大小等；element-templates _STYLE_ATTR_PATTERNS）。
const STYLE_ATTR_RE = /(?:rFonts|sz|szCs|color|highlight|shd|lang|b|bCs|i|iCs|u|strike|dstrike|vanish|caps|smallCaps|spacing|kern|position|vertAlign|em|fitText)$/
// 需要移除的样式元素（element-templates _STYLE_ELEMENT_TAGS）。
const STYLE_ELEMENT_TAGS = new Set(['rFonts', 'sz', 'szCs', 'color', 'highlight', 'shd', 'lang', 'b', 'bCs', 'i', 'iCs', 'u',
  'strike', 'dstrike', 'vanish', 'caps', 'smallCaps', 'spacing', 'kern', 'position', 'vertAlign', 'em', 'fitText'])
const localTag = (name) => (name.indexOf(':') >= 0 ? name.slice(name.indexOf(':') + 1) : name)

/** 结构指纹：解析 word/document.xml → 清空全部文本内容（ElementTree
 * text/tail 清空语义）→ 移除样式元素与样式属性 → SHA-256。同结构模板同指纹，
 * 用于复用已确认映射（element-templates compute_fingerprint；删 Django ORM/云 LLM/文件
 * 读取——输入即 XML 文本）。 */
export function templateFingerprint(documentXml) {
  const doc = new DOMParser().parseFromString(documentXml, 'text/xml')
  const walk = (node) => {
    for (let index = node.childNodes.length - 1; index >= 0; index--) {
      const child = node.childNodes[index]
      if (child.nodeType === 3 || child.nodeType === 4) node.removeChild(child) // 文本/CDATA 全清
      else if (child.nodeType === 1) walk(child)
    }
    const doomed = []
    for (let index = 0; index < node.childNodes.length; index++) {
      const child = node.childNodes[index]
      if (child.nodeType === 1 && STYLE_ELEMENT_TAGS.has(localTag(child.tagName || ''))) doomed.push(child)
    }
    doomed.forEach((child) => node.removeChild(child))
  }
  walk(doc.documentElement)
  // @xmldom/xmldom 的 NodeList 无 Symbol.iterator——一律 index 循环（for...of 报
  // "not iterable"）。
  const allElements = doc.getElementsByTagName('*')
  for (let index = 0; index < allElements.length; index++) {
    const element = allElements[index]
    const doomed = []
    const attributes = element.attributes
    for (let at = 0; at < attributes.length; at++) {
      if (STYLE_ATTR_RE.test(localTag(attributes[at].nodeName))) doomed.push(attributes[at].nodeName)
    }
    doomed.forEach((name) => element.removeAttribute(name))
  }
  const stripped = new XMLSerializer().serializeToString(doc)
  return createHash('sha256').update(stripped, 'utf8').digest('hex')
}

/** docxtpl（纯 Jinja）字段提取：扫 <w:t> 文本中的 {{ 变量 }}（{% %} 控制标签
 * 不算字段）；唯一变量一项。 */
function jinjaFields(documentXml) {
  const text = [...documentXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((match) => match[1]).join('')
  const seen = new Set()
  const fields = []
  // {%tr for ...%} / {% for %}…{% endfor %} 循环体内变量（如 行.项目）由循环数据
  // 填充，不是表格列映射字段——按 for 深度跳过；{% if %} 块内的顶层变量照提取。
  let forDepth = 0
  for (const match of text.matchAll(/\{%\s*(?:tr\s+)?(endfor|for|if|endif|else|elif)\b[^%]*%\}|\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g)) {
    if (match[1]) {
      if (match[1] === 'for') {
        forDepth += 1
        // {% for X in SRC %} 的迭代源 SRC 是顶层变量（如 条款列表/明细），必须进
        // values 才能渲染——提取其首段（点路径/下标取顶层键）；嵌套循环源同样处理。
        const srcMatch = /\bfor\s+\S+\s+in\s+([A-Za-z_\p{L}][A-Za-z0-9_\p{L}.\[]*)/u.exec(match[0])
        if (srcMatch) {
          const srcKey = srcMatch[1].split('.')[0].replace(/\[.*/, '')
          if (!seen.has(srcKey)) {
            seen.add(srcKey)
            fields.push({ key: srcKey, label: srcKey, kind: 'fill' })
          }
        }
      } else if (match[1] === 'endfor') forDepth = Math.max(0, forDepth - 1)
      continue
    }
    if (forDepth > 0) continue
    const key = match[2]
    if (seen.has(key)) continue
    seen.add(key)
    fields.push({ key, label: key, kind: 'fill' })
  }
  // {% if 纯变量 %} 的条件变量不是输出槽但必须进 values（布尔开关）——提取为
  // 字段，经 field_schema boolean 由数据列提供真值；带运算符/函数调用的复杂
  // 条件不提取（缺变量由 StrictUndefined 具名，不猜）。
  for (const wmatch of documentXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)) {
    for (const tag of wmatch[1].matchAll(/\{%\s*(?:tr\s+)?if\s+([A-Za-z_\p{L}][A-Za-z0-9_\p{L}.\[\]]*)\s*%\}/gu)) {
      const key = tag[1]
      if (seen.has(key)) continue
      seen.add(key)
      fields.push({ key, label: key, kind: 'fill' })
    }
  }
  return { fields, unnamedBlanks: 0 }
}

/* ─────────────────────────── 输入形状校验（原 routes 局部复制） ─────────────────────────── */

function strings(value, field) {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) throw BATCH_REQUEST(`"${field}" 必须是文本列表。`)
  return value
}

function mappingOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw BATCH_REQUEST('"mapping" 必须把每个字段映射到一列或 null。')
  return Object.fromEntries(Object.entries(value).map(([key, column]) => [key, typeof column === 'string' ? column : null]))
}

function rowsOf(value) {
  if (!Array.isArray(value) || value.length > MAX_ROWS) throw BATCH_REQUEST(`"rows" 最多列 ${MAX_ROWS} 行。`)
  return value.map((row) => {
    const number = row?.row
    if (!Number.isSafeInteger(number) || number < 1) throw BATCH_REQUEST('每行都要带表格原行号。')
    return { row: number, values: strings(row.values, 'values'), entered: enteredOf(row.entered) }
  })
}

function enteredOf(value) {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value) || !Object.values(value).every((text) => typeof text === 'string' && text.length <= MAX_ENTERED))
    throw BATCH_REQUEST(`"entered" 必须把字段映射到不超过 ${MAX_ENTERED} 字的文本。`)
  return value
}

const csvCell = (value) => (/[",\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
const sourceName = (name) => {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\r\n\t]+/g, ' ').trim()
  return base.slice(0, 200) || 'spreadsheet'
}
const parseJsonObject = (text, fallback) => {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback
  } catch {
    return fallback
  }
}

/* ─────────────────────────── 批次服务 ─────────────────────────── */

/** 批次服务（fixed_contract.methods 同名同序）。docx=现 createDocxService 面
 * （open 读模板原字节、registerGenerated 登记逐行产物）；executeTemplateFill=
 * docxtpl worker 注入（mountTemplateBatches 给默认实现）。 */
export function createTemplateBatchesService({ db, docs, docx, executeTemplateFill }) {
  // 同 id 只允许一个执行者（fixed_contract row_commit_pseudocode：live Map 同 id
  // 只允许一个执行者）。
  const live = new Map()

  /* — 模板元数据（fixed_contract.metadata_rules）— */
  const getTemplateMeta = (templateRef) => {
    const templateId = String(templateRef?.templateId ?? '')
    if (templateId === '') fail('缺少模板 id（templateRef.templateId）', 400)
    const row = db.prepare('SELECT id, name, kind, revision, docx_document_id, field_schema, title_template, default_values, engine FROM doc_templates WHERE id = ?').get(templateId)
    if (row === undefined) fail(`模板不存在: ${templateId}`, 404)
    const meta = {
      id: row.id,
      name: row.name,
      kind: row.kind ?? '',
      revision: Number(row.revision ?? 1),
      documentId: row.docx_document_id ?? '',
      fieldSchema: parseJsonObject(row.field_schema, {}),
      titleTemplate: row.title_template ?? '',
      defaultValues: parseJsonObject(row.default_values, {}),
      engine: row.engine || 'text',
      sourceRevision: undefined,
    }
    // docx_document_id 非空时经 docs.getDocument 读 sourceRevision。
    if (meta.documentId !== '') meta.sourceRevision = docs.getDocument(meta.documentId).revision
    return meta
  }

  // read/preview/create 及每行最终登记前都核：模板元数据 revision 与源
  // documents.revision；变化即 409/template_changed（已成文保留，当前行不登记）。
  const checkTemplateRef = (templateRef) => {
    const meta = getTemplateMeta(templateRef)
    const wantedRevision = Number(templateRef?.templateRevision ?? 0)
    if (wantedRevision && wantedRevision !== meta.revision)
      fail(`${meta.name} 的模板元数据在读取后已改版（r${wantedRevision}→r${meta.revision}）；请重新导入数据表。`, 409, 'template_changed')
    const wantedDocument = String(templateRef?.documentId ?? '')
    if (wantedDocument && wantedDocument !== meta.documentId)
      fail(`${meta.name} 的源 DOCX 已换绑；请重新导入数据表。`, 409, 'template_changed')
    const wantedSource = Number(templateRef?.documentRevision ?? 0)
    if (meta.documentId !== '' && wantedSource && wantedSource !== meta.sourceRevision)
      fail(`${meta.name} 的源 DOCX 在读取后已改版（r${wantedSource}→r${meta.sourceRevision}）；请重新导入数据表。`, 409, 'template_changed')
    return meta
  }

  // 生成使用 read 时固定的源版本 bytes；模板原件从不被覆盖。
  const loadTemplateBytes = (meta, revision) => {
    if (meta.documentId === '') fail(`${meta.name} 是正文模板，没有可批处理的 DOCX 原件；请先在模板页导入 DOCX 模板。`, 409)
    const opened = docx.open({ documentId: meta.documentId, revision: revision ?? meta.sourceRevision })
    return { bytes: Buffer.from(opened.contentBase64, 'base64'), filename: opened.filename, revision: opened.revision }
  }

  const templateFieldsFor = async (meta, bytes) => {
    // docxtpl/mixed：字段提取合并正文+页眉/脚（worker 渲染页眉脚同一 context，
    // 页眉变量缺数据同样被 StrictUndefined 阻断——提取面必须与渲染面同 scope）。
    if (meta.engine === 'docxtpl') return jinjaFields(templateXmlsOf(bytes))
    if (meta.engine === 'mixed') return { ...jinjaFields(templateXmlsOf(bytes)), unnamedBlanks: 0 }
    // text/legacy：方括号/optional 占位符经 docxodus 分类器（原 routes loadTemplate 语义）。
    const dx = await docxodus()
    const session = dx.openDocxSession(new Uint8Array(bytes), {})
    try {
      const placeholders = session.findPlaceholders().map((placeholder) => ({ text: placeholder.match.text, kind: placeholder.kind, hint: placeholder.hint }))
      return templateBatchFields(placeholders)
    } finally {
      session.close()
    }
  }

  // docxtpl 字段提取的扫描面：word/document.xml + word/header*.xml + word/footer*.xml。
  const templateXmlsOf = (bytes) => {
    let xml = ''
    for (const entryName of zipEntryNames(bytes)) {
      if (!/^word\/(document|header\d+|footer\d+)\.xml$/i.test(entryName)) continue
      xml += zipEntryText(bytes, entryName)
    }
    return xml
  }

  // Minimal ZIP reader：中央目录遍历（index.js zipFindEntry 同口径的局部读取——
  // 本文件不导出宿主内私有函数，就近等价实现）。
  const zipEntriesOf = (bytes) => {
    let eocd = -1
    for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 66_000); offset--) {
      if (bytes.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break }
    }
    if (eocd < 0) fail('非有效 docx（ZIP 结尾记录缺失）', 400)
    let offset = bytes.readUInt32LE(eocd + 16)
    const entries = bytes.readUInt16LE(eocd + 10)
    const list = []
    for (let index = 0; index < entries; index++) {
      if (offset + 46 > bytes.length || bytes.readUInt32LE(offset) !== 0x02014b50) fail('非有效 docx（中央目录损坏）', 400)
      const compressedSize = bytes.readUInt32LE(offset + 20)
      const nameLength = bytes.readUInt16LE(offset + 28)
      const extraLength = bytes.readUInt16LE(offset + 30)
      const commentLength = bytes.readUInt16LE(offset + 32)
      const localOffset = bytes.readUInt32LE(offset + 42)
      const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength).replace(/\\/g, '/')
      list.push({ name, compressedSize, method: bytes.readUInt16LE(localOffset + 8), start: localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + bytes.readUInt16LE(localOffset + 28) })
      offset += 46 + nameLength + extraLength + commentLength
    }
    return list
  }
  const zipEntryNames = (bytes) => zipEntriesOf(bytes).map((entry) => entry.name)
  const zipEntryText = (bytes, entryName) => {
    const entry = zipEntriesOf(bytes).find((candidate) => candidate.name === entryName)
    if (!entry) return ''
    const raw = bytes.subarray(entry.start, entry.start + entry.compressedSize)
    return entry.method === 0 ? raw.toString('utf8') : inflateRawSync(raw).toString('utf8')
  }
  const documentXmlOf = (bytes) => {
    const xml = zipEntryText(bytes, 'word/document.xml')
    if (xml === '') fail('非有效 docx（缺少 word/document.xml）', 400)
    return xml
  }

  /* — 映射记忆（doc_template_batch_mappings；原 readMappings 语义 +
     element-templates matching_service「同指纹复用已确认映射」语义）— */
  const rememberedMapping = (templateId) => {
    const row = db.prepare('SELECT mapping_json FROM doc_template_batch_mappings WHERE template_id = ?').get(templateId)
    const value = row ? parseJsonObject(row.mapping_json, null) : null
    return value && Object.values(value).every((column) => typeof column === 'string' || column === null) ? value : {}
  }
  const rememberMapping = (templateId, mapping) => {
    const used = Object.fromEntries(Object.entries(mapping).filter((entry) => typeof entry[1] === 'string'))
    const timestamp = new Date().toISOString()
    db.prepare(`INSERT INTO doc_template_batch_mappings (template_id, mapping_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(template_id) DO UPDATE SET mapping_json = excluded.mapping_json, updated_at = excluded.updated_at`)
      .run(templateId, JSON.stringify(used), timestamp)
  }

  /* — docxtpl worker 渲染（fixed_contract.render_boundary.docxtpl）— */
  const renderDocxtpl = async (templateBytes, values, exec) => {
    if (!executeTemplateFill) fail('docxtpl 渲染 worker 未配置', 503)
    const dir = mkdtempSync(join(tmpdir(), 'juscite-tplbatch-'))
    const src = join(dir, 'template.docx')
    const out = join(dir, 'row.docx')
    const valuesPath = join(dir, 'values.json')
    try {
      writeFileSync(src, templateBytes, { flag: 'wx' })
      writeFileSync(valuesPath, JSON.stringify(values ?? {}), { flag: 'wx' })
      const outcome = await executeTemplateFill({
        kind: 'docx', operation: 'template-fill',
        args: ['--engine', 'docxtpl', '--input', src, '--values', valuesPath, '--output', out],
      }, exec)
      if (outcome?.isError || outcome?.output?.status !== 'ok') {
        return { ok: false, engine: 'docxtpl', code: String(outcome?.output?.code || 'render_failed'),
          message: String(outcome?.output?.error || outcome?.output?.reason || 'docxtpl 渲染未完成'), potentialMissing: [] }
      }
      const bytes = readFileSync(out)
      if (!bytes.length || bytes.subarray(0, 2).toString('ascii') !== 'PK') {
        return { ok: false, engine: 'docxtpl', code: 'render_failed', message: 'docxtpl 未产出可读 DOCX', potentialMissing: [] }
      }
      return { ok: true, engine: 'docxtpl', bytes, potentialMissing: Array.isArray(outcome.output.potential_missing) ? outcome.output.potential_missing : [] }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  // legacy 叶子渲染（fixed_contract.render_boundary.legacy：准确调用
  // fillTemplateDocx(templateBytes,{fills,include,missingKeys},{markFilled:false},
  // 本次 preferences 快照)）。
  const renderLegacy = async (templateBytes, fill, exec) => {
    if (exec?.signal?.aborted) return { ok: false, cancelled: true, engine: 'legacy' }
    const filled = await fillTemplateDocx(new Uint8Array(templateBytes),
      { fills: fill.fills, include: fill.include, missingKeys: fill.missingKeys },
      { markFilled: false }, PREFERENCES_SNAPSHOT)
    const bytes = Buffer.from(filled.bytes)
    if (!bytes.length || bytes.subarray(0, 2).toString('ascii') !== 'PK') {
      return { ok: false, engine: 'legacy', code: 'render_failed', message: 'legacy 叶子未产出可读 DOCX', potentialMissing: [] }
    }
    return { ok: true, engine: 'legacy', bytes, potentialMissing: [] }
  }

  // engine 分派（fixed_contract.template_engine.dispatch）：text 具名拒绝；
  // docxtpl=worker；legacy=叶子；mixed=先 docxtpl 后 legacy（两段都成功才登记）。
  const renderRow = async (meta, templateBytes, fill, schema, exec) => {
    if (meta.engine === 'text') fail(`${meta.name} 是正文模板（engine=text），不在 DOCX 批处理范围`, 409)
    const values = buildRenderValues(schema, fill.fills)
    if (meta.engine === 'docxtpl' || meta.engine === 'mixed') {
      const first = await renderDocxtpl(templateBytes, values, exec)
      if (!first.ok) return first
      if (meta.engine === 'docxtpl') return first
      const second = await renderLegacy(first.bytes, fill, exec)
      return second.ok ? { ...second, engine: 'mixed' } : second
    }
    return renderLegacy(templateBytes, fill, exec)
  }

  // 结构 context 来自显式 field_schema（fixed_contract.data_rules）：array/object
  // 单元格必须合法 JSON 并按 schema 验证；普通字符串绝不 JSON.parse 成别的类型。
  const buildRenderValues = (schema, fills) => {
    const values = {}
    for (const [key, raw] of Object.entries(fills)) {
      const node = schema && typeof schema === 'object' ? schema[key] : undefined
      const type = node && typeof node === 'object' ? String(node.type || 'string') : 'string'
      if (type === 'array' || type === 'object') {
        let parsed
        try {
          parsed = JSON.parse(raw)
        } catch {
          fail(`字段 ${key} 的 schema 类型是 ${type}，单元格必须是合法 JSON`, 400)
        }
        if (type === 'array' && !Array.isArray(parsed)) fail(`字段 ${key} 的 schema 类型是 array，单元格 JSON 不是数组`, 400)
        if (type === 'object' && (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))) fail(`字段 ${key} 的 schema 类型是 object，单元格 JSON 不是对象`, 400)
        values[key] = parsed
      } else if (type === 'boolean') {
        const text = String(raw).trim().toLowerCase()
        if (['true', '1', '是', '包含'].includes(text)) values[key] = true
        else if (['false', '0', '否', '不含'].includes(text)) values[key] = false
        else fail(`字段 ${key} 的 schema 类型是 boolean，单元格需是 true/false（或 是/否）`, 400)
      } else {
        values[key] = raw
      }
    }
    return values
  }

  /* — 批次/行的读面 — */
  const batchRow = (id) => db.prepare('SELECT * FROM doc_template_batches WHERE id = ?').get(id)
  const rowsOfBatch = (id) => db.prepare('SELECT * FROM doc_template_batch_rows WHERE batch_id = ? ORDER BY row_number').all(id)
  const toRowView = (row) => ({
    row: row.row_number,
    status: row.status,
    documentId: row.document_id || undefined,
    revision: row.document_revision ?? undefined,
    missing: parseJsonArray(row.missing_json),
    missingKeys: parseJsonArray(row.missing_keys_json),
    ...(row.error_code || row.error_message ? { error: { code: row.error_code || 'failed', message: row.error_message } } : {}),
  })
  const parseJsonArray = (text) => {
    try {
      const value = JSON.parse(text)
      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  }
  const countsOf = (rows) => {
    const counts = { completed: 0, failed: 0, cancelled: 0, interrupted: 0, skipped: 0, queued: 0, running: 0 }
    for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1
    return counts
  }

  /* — 服务方法（fixed_contract.methods 同名同序）— */
  const read = async (input) => {
    const meta = checkTemplateRef(input?.templateRef)
    if (typeof input?.filename !== 'string' || !/\.(csv|xlsx|xls)$/i.test(input.filename)) throw BATCH_REQUEST('请选择 .csv / .xlsx / .xls 数据表。')
    if (typeof input?.contentBase64 !== 'string' || !input.contentBase64) throw BATCH_REQUEST('缺少数据表内容（contentBase64）。')
    const buffer = Buffer.from(input.contentBase64, 'base64')
    const sheet = readSpreadsheet(input.filename, buffer, input.encoding)
    // 生成/读取用当前源版本 bytes 固定快照（metadata_rules）。
    const template = loadTemplateBytes(meta)
    const fields = await templateFieldsFor(meta, template.bytes)
    const remembered = rememberedMapping(meta.id)
    const mapping = autoMatch(fields.fields, sheet.columns, remembered)
    const documentXml = documentXmlOf(template.bytes)
    const fingerprint = templateFingerprint(documentXml)
    return {
      ok: true,
      template: {
        id: meta.id,
        name: meta.name,
        revision: meta.revision,
        documentId: meta.documentId,
        sourceRevision: meta.sourceRevision,
        engine: meta.engine,
        sha256: createHash('sha256').update(template.bytes).digest('hex'),
      },
      // fixed_contract.create_request：templateRef 四字段完整对象——客户端把
      // read 响应的 templateRef 原样回传 create/preview，不再自行拼装。
      templateRef: {
        templateId: meta.id,
        templateRevision: meta.revision,
        documentId: meta.documentId,
        documentRevision: meta.sourceRevision ?? null,
      },
      fields: fields.fields,
      unnamedBlanks: fields.unnamedBlanks,
      columns: sheet.columns,
      rows: sheet.rows,
      dropped: sheet.dropped,
      mapping,
      remembered: Object.entries(remembered).some(([key, column]) => mapping[key] === column),
      fingerprint,
      identifyingKey: identifyingKey(fields.fields, mapping),
      source: sourceName(input.filename),
    }
  }

  const preview = async (input, exec = {}) => {
    const meta = checkTemplateRef(input?.templateRef)
    const columns = strings(input?.columns, 'columns')
    const template = loadTemplateBytes(meta)
    const fields = await templateFieldsFor(meta, template.bytes)
    const mapping = mappingOf(input?.mapping)
    const row = rowsOf([input?.row])[0]
    const fill = rowFill(fields.fields, columns, row.values, mapping, row.entered)
    const rendered = await renderRow(meta, template.bytes, fill, meta.fieldSchema, exec)
    if (rendered.cancelled) fail('预览已取消（未产出内容）', 499)
    if (!rendered.ok) fail(rendered.message, 422, rendered.code)
    return {
      ok: true,
      engine: rendered.engine,
      contentBase64: rendered.bytes.toString('base64'),
      missing: fill.missing,
      missingKeys: fill.missingKeys,
      potentialMissing: rendered.potentialMissing,
    }
  }

  const sample = (input) => {
    const meta = checkTemplateRef(input?.templateRef)
    const template = loadTemplateBytes(meta)
    return templateFieldsFor(meta, template.bytes).then((fields) => {
      // sample CSV 先走现 legal.csv_export_guard（公式注入守卫）再原 csvCell 引号
      // 转义；BOM 让 Excel 按 UTF-8 读。
      const labels = [...fields.fields.filter((field) => field.kind === 'fill'), ...fields.fields.filter((field) => field.kind === 'optional')]
        .map((field) => csvFormulaGuard(field.label))
      return {
        ok: true,
        filename: `${meta.name.replace(/\.docx$/i, '')} – spreadsheet.csv`,
        csv: `\uFEFF${labels.join(',')}\r\n`,
      }
    })
  }

  // create：冻结输入（原请求原样入库），批次与所有行同事务原子持久化；输入重复
  // 行号具名拒绝（row_identity：PRIMARY KEY(batch_id,row_number)，不能用文件名
  // 作身份）。
  const create = (request) => {
    const meta = checkTemplateRef(request?.templateRef)
    const columns = strings(request?.columns, 'columns')
    const mapping = mappingOf(request?.mapping)
    const rows = rowsOf(request?.rows)
    const seen = new Set()
    for (const row of rows) {
      if (seen.has(row.row)) fail(`第 ${row.row} 行在请求里重复；每一行只能出现一次。`, 400)
      seen.add(row.row)
    }
    const skippedInput = Array.isArray(request?.skipped) ? request.skipped.filter((n) => Number.isSafeInteger(n)) : []
    const skip = new Set(skippedInput.filter((row) => rows.some((entry) => entry.row === row)))
    const source = sourceName(typeof request?.source === 'string' ? request.source : '')
    const caseId = String(request?.caseId ?? '')
    const id = request?.id !== undefined && request?.id !== null && String(request.id) !== '' ? String(request.id) : randomUUID()
    if (batchRow(id)) fail(`批次 ${id} 已存在（客户端重发沿用同 ID 时会返回已有批次）`, 409)
    const frozen = {
      id,
      caseId,
      templateRef: {
        templateId: meta.id, templateRevision: meta.revision,
        documentId: meta.documentId, documentRevision: meta.sourceRevision ?? null,
      },
      columns, mapping, source,
      engine: meta.engine,
      sourceName: meta.name,
      identifyingKey: identifyingKey(
        (meta.engine === 'docxtpl' || meta.engine === 'mixed' ? jinjaFields(documentXmlOf(loadTemplateBytes(meta).bytes)).fields : []),
        mapping),
    }
    const timestamp = new Date().toISOString()
    db.exec('SAVEPOINT batch_create')
    try {
      db.prepare(`INSERT INTO doc_template_batches
        (id, case_id, template_id, template_revision, source_document_id, source_revision, input_json, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`)
        .run(id, caseId, meta.id, meta.revision, meta.documentId, meta.sourceRevision ?? 0, JSON.stringify(frozen), timestamp, timestamp)
      const insert = db.prepare(`INSERT INTO doc_template_batch_rows
        (batch_id, row_number, values_json, entered_json, status) VALUES (?, ?, ?, ?, ?)`)
      for (const row of rows) insert.run(id, row.row, JSON.stringify(row.values), JSON.stringify(row.entered), skip.has(row.row) ? 'skipped' : 'queued')
      db.exec('RELEASE batch_create')
    } catch (error) {
      try { db.exec('ROLLBACK TO batch_create') } catch { /* SAVEPOINT 已不存在时幂等 */ }
      try { db.exec('RELEASE batch_create') } catch { /* 同上 */ }
      throw error
    }
    rememberMapping(meta.id, mapping)
    return { ok: true, id, status: 'queued', counts: countsOf(rowsOfBatch(id)) }
  }

  // start：启动 frozenRequest 的逐行作业并返回（调用方按 202 语义回 id）。
  // 重启恢复面：启动时 running 行/批标 interrupted，只有用户明确继续才跑。
  const start = (input, exec = {}) => {
    const id = String(input?.id ?? '')
    const mode = input?.mode === undefined || input?.mode === null || input?.mode === '' ? 'all' : String(input.mode)
    if (!['all', 'failed', 'interrupted'].includes(mode)) fail(`mode 只支持 all/failed/interrupted（收到 ${mode}）`, 400)
    const batch = batchRow(id)
    if (!batch) fail(`批次不存在: ${id}`, 404)
    if (live.has(id)) fail(`批次 ${id} 正在生成中；请先停止再重新开始`, 409)
    const frozen = parseJsonObject(batch.input_json, null)
    if (!frozen || !frozen.templateRef) fail(`批次 ${id} 的冻结输入损坏`, 500)
    // 重启恢复：上次进程中断留下的 running 行/批一律标 interrupted。
    db.prepare("UPDATE doc_template_batch_rows SET status='interrupted' WHERE batch_id=? AND status='running'").run(id)
    const rows = rowsOfBatch(id)
    const selectable = mode === 'all' ? ['queued', 'failed', 'interrupted']
      : mode === 'failed' ? ['failed'] : ['interrupted']
    const pending = rows.filter((row) => selectable.includes(row.status))
    db.prepare("UPDATE doc_template_batches SET status='running', updated_at=? WHERE id=?").run(new Date().toISOString(), id)
    if (!pending.length) {
      const settled = rowsOfBatch(id)
      const counts = countsOf(settled)
      db.prepare("UPDATE doc_template_batches SET status='completed', updated_at=? WHERE id=?").run(new Date().toISOString(), id)
      return { ok: true, id, status: 'completed', counts }
    }
    const controller = new AbortController()
    const state = { cancelled: false, controller }
    live.set(id, state)
    // 原地 Promise 作业（不 await 完成）：逐行短事务标 running → 事务外渲染 →
    // SAVEPOINT docs_template_row 内登记 → 失败行具名保原因继续下一行。
    void (async () => {
      try {
        const meta = getTemplateMeta(frozen.templateRef)
        const template = loadTemplateBytes(meta, Number(batch.source_revision) || meta.sourceRevision)
        const fields = await templateFieldsFor(meta, template.bytes)
        const width = Math.max(3, String(Math.max(0, ...rows.map((row) => row.row_number))).length)
        const taken = new Set()
        for (const row of pending) {
          // 作业生命周期与 HTTP 请求解耦（202 语义）：只认 cancel() 的 controller
          // 与 live state，不读请求的 request.signal（请求返回即 abort，会误停作业）。
          if (state.cancelled || controller.signal.aborted) break
          db.prepare("UPDATE doc_template_batch_rows SET status='running' WHERE batch_id=? AND row_number=?").run(id, row.row_number)
          try {
            const values = JSON.parse(row.values_json)
            const entered = parseJsonObject(row.entered_json, {})
            const fill = rowFill(fields.fields, frozen.columns, values, frozen.mapping, entered)
            if (fill.missing.length) {
              // 缺必填字段具名失败（缺字段名入 error_message/missing）。
              db.prepare(`UPDATE doc_template_batch_rows SET status='failed', missing_json=?, missing_keys_json=?,
                error_code='missing_fields', error_message=? WHERE batch_id=? AND row_number=?`)
                .run(JSON.stringify(fill.missing), JSON.stringify(fill.missingKeys),
                  `缺少必填字段：${fill.missing.join('、')}`, id, row.row_number)
              continue
            }
            const rendered = await renderRow(meta, template.bytes, fill, meta.fieldSchema, { signal: controller.signal })
            if (state.cancelled || controller.signal.aborted) {
              // 取消后不登记：该行保 running→interrupted（下次明确继续再跑）。
              db.prepare("UPDATE doc_template_batch_rows SET status='interrupted' WHERE batch_id=? AND row_number=?").run(id, row.row_number)
              break
            }
            if (!rendered.ok) {
              db.prepare(`UPDATE doc_template_batch_rows SET status='failed', error_code=?, error_message=?
                WHERE batch_id=? AND row_number=?`).run(rendered.code || 'render_failed', rendered.message, id, row.row_number)
              continue
            }
            const name = batchDocumentName(meta.name, frozen.identifyingKey ? fill.fills[frozen.identifyingKey] : undefined, row.row_number, width)
            const title = freeTitle(name, taken)
            taken.add(title)
            await commitRow(id, row.row_number, frozen.templateRef, meta, rendered.bytes, fill, title)
          } catch (error) {
            if (state.cancelled || controller.signal.aborted) {
              db.prepare("UPDATE doc_template_batch_rows SET status='interrupted' WHERE batch_id=? AND row_number=?").run(id, row.row_number)
              break
            }
            db.prepare(`UPDATE doc_template_batch_rows SET status='failed', error_code=?, error_message=?
              WHERE batch_id=? AND row_number=?`)
              .run(String(error?.code || 'failed'), error instanceof Error ? error.message : String(error), id, row.row_number)
          }
        }
        const settled = rowsOfBatch(id)
        const counts = countsOf(settled)
        // 按行实数收尾：无排队/在跑且无中断行=completed；有中断行按是否用户取消
        // 分 cancelled/interrupted；仍有排队/在跑残留=interrupted。
        const status = counts.queued > 0 || counts.running > 0 ? 'interrupted'
          : counts.interrupted > 0 ? (state.cancelled ? 'cancelled' : 'interrupted')
          : 'completed'
        db.prepare('UPDATE doc_template_batches SET status=?, updated_at=? WHERE id=?').run(status, new Date().toISOString(), id)
      } catch (error) {
        // 批级异常：批标 interrupted/failed，未终态行统一具名 failed（错误原因入行）。
        db.prepare('UPDATE doc_template_batches SET status=?, updated_at=? WHERE id=?')
          .run(error?.code === 'template_changed' ? 'failed' : 'interrupted', new Date().toISOString(), id)
        db.prepare(`UPDATE doc_template_batch_rows SET status='failed', error_code=?, error_message=?
          WHERE batch_id=? AND status IN ('queued','running')`)
          .run(String(error?.code || 'batch_failed'), error instanceof Error ? error.message : String(error), id)
      } finally {
        live.delete(id)
      }
    })()
    return { ok: true, id, status: 'running', started: pending.length, counts: countsOf(rowsOfBatch(id)) }
  }

  // 行登记：SAVEPOINT docs_template_row 内重核 templateRef → registerGenerated
  // → 写行 documentId/revision/missing/status=completed → 一起 RELEASE。成功行
  // 不重造；模板已改版时该行不登记（409/template_changed 向上冒泡），已成文保留。
  const commitRow = async (id, rowNumber, templateRef, meta, bytes, fill, title) => {
    db.exec('SAVEPOINT docs_template_row')
    try {
      checkTemplateRef(templateRef)
      const written = await docx.registerGenerated({
        filename: title,
        contentBase64: bytes.toString('base64'),
        caseId: batchRow(id).case_id || '',
        sourceOf: `模板批处理：${meta.name} · 表格行 ${rowNumber}（批次 ${id}）`,
        deliverableBatch: id,
      })
      db.prepare(`UPDATE doc_template_batch_rows SET status='completed', document_id=?, document_revision=?,
        missing_json=?, missing_keys_json=?, error_code='', error_message='' WHERE batch_id=? AND row_number=?`)
        .run(written.document.id, written.revision, JSON.stringify(fill.missing), JSON.stringify(fill.missingKeys), id, rowNumber)
      db.exec('RELEASE docs_template_row')
      return written
    } catch (error) {
      try { db.exec('ROLLBACK TO docs_template_row') } catch { /* SAVEPOINT 已不存在时幂等 */ }
      try { db.exec('RELEASE docs_template_row') } catch { /* 同上 */ }
      throw error
    }
  }

  // 同批内与既有文书都不重名的产物标题（原 freeName 语义："<name> (2).docx" 起）。
  const freeTitle = (name, taken) => {
    const base = name.replace(/\.docx$/i, '')
    let candidate = name
    // deleted_at 字面量用单引号——node:sqlite 默认不启用双引号字符串字面量（"" 会被当列名）。
    for (let n = 2; taken.has(candidate) || db.prepare("SELECT COUNT(*) AS n FROM documents WHERE title=? AND deleted_at=''").get(candidate).n > 0; n++) {
      candidate = `${base} (${n}).docx`
    }
    return candidate
  }

  const get = (input) => {
    const id = String(input?.id ?? input ?? '')
    const batch = batchRow(id)
    if (!batch) fail(`批次不存在: ${id}`, 404)
    const rows = rowsOfBatch(id)
    const frozen = parseJsonObject(batch.input_json, {})
    return {
      ok: true,
      batch: {
        id: batch.id,
        status: batch.status,
        caseId: batch.case_id || '',
        templateRef: frozen.templateRef ?? {
          templateId: batch.template_id, templateRevision: batch.template_revision,
          documentId: batch.source_document_id, documentRevision: batch.source_revision,
        },
        source: frozen.source || 'spreadsheet',
        engine: frozen.engine || 'text',
        createdAt: batch.created_at,
        updatedAt: batch.updated_at,
      },
      rows: rows.map(toRowView),
      counts: countsOf(rows),
    }
  }

  const list = (input) => {
    const caseId = String(input?.caseId ?? '')
    const rows = caseId === ''
      ? db.prepare('SELECT * FROM doc_template_batches ORDER BY created_at DESC LIMIT 200').all()
      : db.prepare('SELECT * FROM doc_template_batches WHERE case_id=? ORDER BY created_at DESC LIMIT 200').all(caseId)
    return {
      ok: true,
      items: rows.map((batch) => {
        const counts = countsOf(rowsOfBatch(batch.id))
        return { id: batch.id, status: batch.status, caseId: batch.case_id || '', templateId: batch.template_id,
          source: parseJsonObject(batch.input_json, {}).source || 'spreadsheet', createdAt: batch.created_at, updatedAt: batch.updated_at, counts }
      }),
    }
  }

  // cancel：置取消标志并 abort 在跑 worker；未开始行不跑（→cancelled），取消行
  // 不登记结果，成功行保留。
  const cancel = (input) => {
    const id = String(input?.id ?? '')
    const batch = batchRow(id)
    if (!batch) fail(`批次不存在: ${id}`, 404)
    const state = live.get(id)
    if (!state) {
      db.prepare("UPDATE doc_template_batch_rows SET status='cancelled' WHERE batch_id=? AND status IN ('queued','failed','interrupted')").run(id)
      db.prepare("UPDATE doc_template_batches SET status='cancelled', updated_at=? WHERE id=? AND status IN ('queued','running')").run(new Date().toISOString(), id)
      return { ok: true, id, status: batchRow(id).status }
    }
    state.cancelled = true
    state.controller.abort()
    db.prepare("UPDATE doc_template_batch_rows SET status='cancelled' WHERE batch_id=? AND status IN ('queued','failed','interrupted')").run(id)
    db.prepare("UPDATE doc_template_batches SET status='cancelled', updated_at=? WHERE id=?").run(new Date().toISOString(), id)
    return { ok: true, id, status: 'cancelling' }
  }

  const close = () => {
    for (const state of live.values()) {
      state.cancelled = true
      state.controller.abort()
    }
    live.clear()
  }

  return { read, preview, sample, create, start, get, list, cancel, close }
}

/* ─────────────────────────── 挂载面 ─────────────────────────── */

/** 挂 8 条固定路由（fixed_contract.http_routes，POST/GET 同名同表），并在此执行
 * doc_templates 六列迁移与三张批次表建立（调用点在 index.js mountDocx 之后）。 */
export function mountTemplateBatches(ctx, { db, docs, docxService, apiRoute, json, defineTool }) {
  ensureBatchSchema(db)
  // docxtpl worker 默认实现：现 documentSkillExecute（同一 Python 进程/原
  // skill_runner；取消经 exec.signal 透传——tools.js 的取消面）。
  const executeTemplateFill = (args, exec) => documentSkillExecute(args, exec)
  const service = createTemplateBatchesService({ db, docs, docx: docxService, executeTemplateFill })
  // P02-W05（A0653）：专用材料包服务串行叠加在批次服务之上（授权/保全/补充协议
  // 三类；复用同一 docxtpl worker 与 docs 登记面）。
  const specialized = createSpecializedPackagesService({ db, docs, docx: docxService, executeTemplateFill })
  apiRoute('/template-batches/read', ['POST'], async (request) => json(await service.read(await request.json())))
  apiRoute('/template-batches/preview', ['POST'], async (request) => json(await service.preview(await request.json(), { signal: request.signal })))
  apiRoute('/template-batches/sample', ['POST'], async (request) => json(service.sample(await request.json())))
  apiRoute('/template-batches/create', ['POST'], async (request) => json(service.create(await request.json())))
  apiRoute('/template-batches/start', ['POST'], async (request) => json(service.start(await request.json())))
  apiRoute('/template-batches/cancel', ['POST'], async (request) => json(service.cancel(await request.json())))
  apiRoute('/template-batches/get', ['GET'], async (request) => json(service.get(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/template-batches/list', ['GET'], async (request) => json(service.list(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/specialized-packages/build', ['POST'], async (request) => json(await specialized.buildSpecializedPackage(await request.json(), { signal: request.signal })))
  apiRoute('/specialized-packages/get', ['GET'], async (request) => json(specialized.getSpecializedPackage(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/specialized-packages/list', ['GET'], async (request) => json(specialized.listSpecializedPackages(Object.fromEntries(new URL(request.url).searchParams))))
  ctx.effect(() => () => service.close())
  return { ...service, specialized }
}

/* ─────────────────── P02-W05：专用材料包（A0653） ───────────────────
 * element-templates authorization/preservation/supplementary 三服务函数转写：上下文选择/
 * 模板选择/缺件清单语义保原，宿主依赖换成现 docxtpl worker + docs 登记 +
 * 律师确认输入。六份真实模板与字段映射在 packaging/assets-src/skills/
 * legal_document_formatting/templates/element-templates-specialized（SOURCE.md 登记）。
 * 边界：缺项标 partial 不整套假成功；一次落盘失败不返回上次路径（每次落盘
 * 返回本次真实 documentId/revision）；授权权限（代理事项）空白阻止外发；
 * 保全不自动决定冻结额或送达；补充协议参与方由律师确认、可不同于主合同；
 * 同名当事人各自独立列缺、产物文件名带姓名区分不覆盖；不代签章不代立案。
 * retainer 独立 party 关系待 P12-W08/W12 落地后接（当前参与方=律师确认输入）。 */

const SPECIALIZED_TEMPLATE_LABELS = {
  '授权委托书.docx': '授权委托书',
  '所函.docx': '所函',
  '法定代表人身份证明书.docx': '法定代表人身份证明书',
  '财产保全申请书.docx': '财产保全申请书',
  '暂缓送达申请书.docx': '暂缓送达申请书',
  '补充协议.docx': '补充协议',
}
// 原授权服务证件要求（_OUR_LEGAL_REQUIRED 等四组，label 见 _DOC_TYPE_LABELS）。
const SPECIALIZED_REQUIRED_CERTS = {
  our: { legal: ['营业执照', '法定代表人身份证'], natural: ['身份证'] },
  opposing: { legal: ['营业执照'], natural: ['身份证'] },
}
const SPECIALIZED_KINDS = ['authorization', 'preservation', 'supplementary']

/** 六份专用模板目录定位：自本文件向上找开发树 packaging/assets-src 布局
 * （探针 staged 副本更深，同 index.js formatWorkerScript 9 级口径）；进程内缓存。 */
let specializedTemplatesRootCache
function specializedTemplatesRoot() {
  if (specializedTemplatesRootCache) return specializedTemplatesRootCache
  const relative = join('packaging', 'assets-src', 'skills', 'legal_document_formatting', 'templates', 'element-templates-specialized')
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let level = 0; level < 9; level++) {
    const candidate = join(dir, relative)
    if (existsSync(candidate)) { specializedTemplatesRootCache = candidate; return candidate }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

function specializedFail(message, code = '', status = 400) {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  throw error
}

const todaySpecializedStamp = () => {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
}

/** 待核占位与缺项登记：模板变量缺失处一律【待核实】（不静默空白），字段名入缺项。 */
const PENDING_VALUE = '【待核实】'
const fillValue = (value, missing, label) => {
  const text = value === undefined || value === null ? '' : String(value).trim()
  if (text === '') { if (label && !missing.includes(label)) missing.push(label); return PENDING_VALUE }
  return text
}

/** 专用材料包服务：buildSpecializedPackage(kind) + get/list。 */
export function createSpecializedPackagesService({ db, docs, docx, executeTemplateFill }) {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_specialized_packages(
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL,
    status TEXT NOT NULL, external_send_blocked INTEGER NOT NULL DEFAULT 0,
    files_json TEXT NOT NULL DEFAULT '[]', missing_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)

  const rowToView = (row) => ({
    ok: true, packageId: row.id, caseId: row.case_id, kind: row.kind, status: row.status,
    externalSendBlocked: !!row.external_send_blocked,
    files: JSON.parse(row.files_json || '[]'), missing: JSON.parse(row.missing_json || '[]'),
    createdAt: row.created_at, updatedAt: row.updated_at,
  })
  const packageRow = (id) => db.prepare('SELECT * FROM doc_specialized_packages WHERE id = ?').get(id)

  // 单模板渲染：docxtpl worker（同 W01 renderDocxtpl 口径：临时目录、取消透传、
  // worker 失败具名）。模板名限六份白名单，路径由服务端定位，不接受客户端路径。
  const renderSpecialized = async (templateName, values, exec) => {
    const root = specializedTemplatesRoot()
    if (!root) specializedFail('专用材料模板目录缺失（element-templates-specialized）', 'specialized_templates_missing', 503)
    const available = Array.isArray(exec?.availableTemplates) ? exec.availableTemplates : null
    if (available && !available.includes(templateName)) {
      specializedFail(`未绑定模板「${SPECIALIZED_TEMPLATE_LABELS[templateName] ?? templateName}」`, 'specialized_template_missing', 409)
    }
    const dir = mkdtempSync(join(tmpdir(), 'juscite-specialized-'))
    const src = join(dir, templateName)
    const out = join(dir, 'out.docx')
    const valuesPath = join(dir, 'values.json')
    try {
      writeFileSync(src, readFileSync(join(root, templateName)), { flag: 'wx' })
      writeFileSync(valuesPath, JSON.stringify(values ?? {}), { flag: 'wx' })
      const outcome = await executeTemplateFill({
        kind: 'docx', operation: 'template-fill',
        args: ['--engine', 'docxtpl', '--input', src, '--values', valuesPath, '--output', out],
      }, exec?.exec)
      if (outcome?.isError || outcome?.output?.status !== 'ok') {
        specializedFail(String(outcome?.output?.error || outcome?.output?.reason || 'docxtpl 渲染未完成'),
          String(outcome?.output?.code || 'specialized_render_failed'), 422)
      }
      const bytes = readFileSync(out)
      if (!bytes.length || bytes.subarray(0, 2).toString('ascii') !== 'PK') {
        specializedFail('docxtpl 未产出可读 DOCX', 'specialized_render_failed', 422)
      }
      return bytes
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  // 产物登记：registerGenerated 走现 documents/doc_versions；成功后立刻读回核对。
  const registerSpecializedFile = async (packageId, caseId, filename, bytes, label) => {
    const written = await docx.registerGenerated({
      filename, contentBase64: bytes.toString('base64'), caseId,
      sourceOf: `专用材料包：${label}（${packageId}）`, deliverableBatch: packageId,
    })
    return { label, filename, documentId: written.document.id, revision: written.revision, status: 'ok' }
  }

  // 单文件失败不整包抛错：产物以 status:'failed' 入 files（本次真实结果，无占位成功）。
  const tryFile = async (packageId, caseId, filename, label, renderPromise) => {
    try {
      const bytes = await renderPromise
      return await registerSpecializedFile(packageId, caseId, filename, bytes, label)
    } catch (error) {
      return { label, filename, status: 'failed', code: String(error?.code || 'specialized_render_failed'),
        error: error instanceof Error ? error.message : String(error) }
    }
  }

  // 缺件清单落成文档（原 _zip_add_missing_markdown 语义：只列缺项，不编已备项）。
  const registerMissingList = async (packageId, caseId, title, missing) => {
    const body = `# ${title}\n\n` + missing.map((line) => `- ${line}`).join('\n') + '\n'
    const created = docs.createDocument({ title, kind: '清单', case_id: caseId, content: body, artifact_role: 'deliverable', source_of: `专用材料包缺件清单（${packageId}）`, deliverable_batch: packageId })
    return { label: '缺件清单', filename: `${title}.md`, documentId: created.id, revision: created.revision, status: 'ok' }
  }

  const buildAuthorization = async (input, missing, files, exec, packageId) => {
    const clients = Array.isArray(input.clients) ? input.clients : []
    if (!clients.length) specializedFail('没有我方当事人，无法生成授权委托材料', 'no_our_parties')
    const opponents = Array.isArray(input.opponents) ? input.opponents : []
    const lawyer = input.lawyer && typeof input.lawyer === 'object' ? input.lawyer : {}
    const cause = String(input.cause ?? '').trim()
    const court = String(input.court ?? '').trim()
    const today = todaySpecializedStamp()
    const caseName = String(input.caseName ?? '').trim() || '案件'
    // 证件缺失逐人列明（我方+对方；自然人与法人要求不同，原 _zip_add_identity_docs_flat）。
    const certificates = Array.isArray(input.certificates) ? input.certificates : []
    const hasCert = (name, label) => certificates.some((row) => row && String(row.holder ?? '').trim() === name && String(row.type ?? '') === label && row.present === true)
    for (const [groupKey, group] of [['our', clients], ['opposing', opponents]]) {
      for (const party of group) {
        const name = String(party?.name ?? '').trim()
        if (!name) specializedFail('当事人缺少姓名/名称', 'party_name_required')
        const kindKey = party.type === 'legal' ? 'legal' : 'natural'
        for (const label of SPECIALIZED_REQUIRED_CERTS[groupKey][kindKey]) {
          if (!hasCert(name, label)) missing.push(`缺少${name}的${label}`)
        }
      }
    }
    const clientNames = clients.map((party) => String(party.name).trim())
    const opponentNames = opponents.map((party) => String(party.name).trim()).filter(Boolean)
    const clientInfo = (party) => {
      const bits = [String(party.name ?? '').trim()]
      if (party.idNumber) bits.push(`身份证号/信用代码：${String(party.idNumber).trim()}`)
      if (party.address) bits.push(`住所地：${String(party.address).trim()}`)
      return bits.filter(Boolean).join('，')
    }
    const combined = input.mode === 'combined'
    // 单份=逐委托人各一份（多委托人文件名带姓名区分，同名不覆盖，原
    // _build_power_of_attorney_filename 规则）；联合=多委托人合并一份。
    const poaValuesFor = (clientLabel) => ({
      授权委托书_委托人信息: clientLabel,
      授权委托书_受托人信息: fillValue(lawyer.name, missing, '受托律师（不得从附件猜测）') +
        (lawyer.license ? `（执业证号：${String(lawyer.license).trim()}）` : ''),
      案件对方当事人名称: opponentNames.join('、') || PENDING_VALUE,
      案件案由: fillValue(cause, missing, '案件案由'),
      授权委托书_代理事项: fillValue(input.matters, missing, '授权权限（代理事项）——空白不外发'),
      授权委托书_委托人签名盖章信息: '（待委托人签名/盖章）',
    })
    if (combined) {
      files.push(await tryFile(packageId, input.caseId, `授权委托书V1_${today}.docx`, '授权委托书',
        renderSpecialized('授权委托书.docx', poaValuesFor(clients.map(clientInfo).join('；')), exec)))
    } else {
      for (const party of clients) {
        const name = String(party.name ?? '').trim()
        const poaName = clients.length === 1 ? `授权委托书V1_${today}.docx` : `授权委托书（${name}）V1_${today}.docx`
        files.push(await tryFile(packageId, input.caseId, poaName, '授权委托书',
          renderSpecialized('授权委托书.docx', poaValuesFor(clientInfo(party)), exec)))
      }
    }
    const externalSendBlocked = String(input.matters ?? '').trim() === ''
    const letterValues = {
      年份: String(new Date().getFullYear()),
      案件审理机构: fillValue(court, missing, '案件审理机构'),
      案件委托人名称: clientNames.join('、') || PENDING_VALUE,
      案件律师姓名: fillValue(lawyer.name, missing, '案件律师姓名'),
      案件对方当事人名称: opponentNames.join('、') || PENDING_VALUE,
      案件案由: fillValue(cause, missing, '案件案由'),
      案件当前阶段: fillValue(input.stage, missing, '案件当前阶段'),
      律师姓名及联系方式: fillValue(lawyer.name, missing, '案件律师姓名') + (lawyer.phone ? `，电话 ${String(lawyer.phone).trim()}` : ''),
      指定日期: fillValue(input.issueDate, missing, '签发日期（律师确认）'),
    }
    files.push(await tryFile(packageId, input.caseId, `所函V1_${today}.docx`, '所函',
      renderSpecialized('所函.docx', letterValues, exec)))
    for (const party of clients) {
      if (party.type !== 'legal') continue
      const legalRepValues = {
        法定代表人姓名: fillValue(party.legalRep, missing, `${party.name}的法定代表人姓名`),
        法人名称: String(party.name ?? '').trim(),
        指定日期: fillValue(input.issueDate, missing, '签发日期（律师确认）'),
      }
      const certName = `法定代表人身份证明书（${party.name}）V1_${today}.docx`
      files.push(await tryFile(packageId, input.caseId, certName, '法定代表人身份证明书',
        renderSpecialized('法定代表人身份证明书.docx', legalRepValues, exec)))
    }
    return { externalSendBlocked }
  }

  const buildPreservation = async (input, missing, files, exec, packageId) => {
    const respondents = (Array.isArray(input.respondents) ? input.respondents : []).map((row) => String(row?.name ?? row ?? '').trim()).filter(Boolean)
    if (!respondents.length) specializedFail('案件没有被申请人，无法生成财产保全材料', 'no_respondents')
    const today = todaySpecializedStamp()
    const court = String(input.court ?? '').trim()
    const clues = Array.isArray(input.clues) ? input.clues : []
    const clueText = (name) => clues.filter((row) => String(row?.respondent ?? '').trim() === name)
      .map((row) => String(row.clue ?? '').trim()).filter(Boolean).join('；')
    const partyInfo = (Array.isArray(input.applicants) ? input.applicants : []).map((row) => String(row ?? '').trim()).filter(Boolean).join('；')
      || fillValue(input.applicant, missing, '申请人（我方当事人）')
    // 原语义：被申请人无财产线索逐名列入缺项报告（get_respondents_without_clues）。
    for (const name of respondents) {
      if (!clueText(name)) missing.push(`被申请人${name}暂无财产线索，请补充`)
    }
    const preservationValues = {
      财产保全申请书当事人信息: `申请人：${partyInfo}；被申请人：${respondents.join('、')}`,
      // 律师确认的保全金额；不自动决定冻结额（空白→缺项【待核实】+partial）。
      财产保全申请书保全金额: fillValue(input.preserveAmount, missing, '保全金额（律师确认，不自动决定冻结额）'),
      审理机构: fillValue(court, missing, '案件审理机构'),
      财产保全申请书签名盖章信息: '（待申请人签名/盖章）',
      财产保全申请书财产线索: respondents.map((name) => `${name}：${clueText(name) || PENDING_VALUE}`).join('\n'),
    }
    files.push(await tryFile(packageId, input.caseId, `财产保全申请书V1_${today}.docx`, '财产保全申请书',
      renderSpecialized('财产保全申请书.docx', preservationValues, exec)))
    // 暂缓送达：模板未绑定（availableTemplates 限制）→ 缺项不整套假成功（原 NotFoundError 跳过留痕）。
    const delayAvailable = !exec.availableTemplates || exec.availableTemplates.includes('暂缓送达申请书.docx')
    if (!delayAvailable) missing.push('暂缓送达申请书（案件未绑定模板）')
    const delayValues = {
      财产保全申请书当事人信息: preservationValues['财产保全申请书当事人信息'],
      审理机构: preservationValues['审理机构'],
      财产保全申请书签名盖章信息: '（待申请人签名/盖章）',
    }
    files.push(await tryFile(packageId, input.caseId, `暂缓送达申请书V1_${today}.docx`, '暂缓送达申请书',
      renderSpecialized('暂缓送达申请书.docx', delayValues, exec)))
    return {}
  }

  const buildSupplementary = async (input, missing, files, exec, packageId) => {
    const today = todaySpecializedStamp()
    const agreementName = String(input.agreementName ?? '').trim()
    if (!agreementName) specializedFail('请提供补充协议名称', 'agreement_name_required')
    const principals = Array.isArray(input.principals) ? input.principals : []
    const opposing = Array.isArray(input.opposing) ? input.opposing : []
    if (!principals.length || !opposing.length) specializedFail('请确认补充协议双方参与方（独立于主合同，如实照录）', 'parties_required')
    const principalNames = principals.map((row) => String(row?.name ?? row ?? '').trim()).filter(Boolean)
    const opposingNames = opposing.map((row) => String(row?.name ?? row ?? '').trim()).filter(Boolean)
    const principalInfo = principals.map((row) => typeof row === 'object' && row !== null
      ? [String(row.name ?? '').trim(), row.info ? String(row.info).trim() : ''].filter(Boolean).join('，') : String(row ?? '')).join('；')
    const opposingInfo = opposing.map((row) => typeof row === 'object' && row !== null
      ? [String(row.name ?? '').trim(), row.info ? String(row.info).trim() : ''].filter(Boolean).join('，') : String(row ?? '')).join('；')
    const contractName = String(input.contractName ?? '').trim() || '未命名合同'
    const values = {
      补充协议名称: agreementName,
      年份: String(new Date().getFullYear()),
      补充协议委托人信息: principalInfo || PENDING_VALUE,
      补充协议委托人主体信息条款: fillValue(input.principalClause, missing, '委托人主体信息条款'),
      // 对方条款未给时回退到律师确认的对方当事人信息（对方=合同相对方，如实照录）。
      补充协议对方当事人主体信息条款: fillValue(input.opposingClause || opposingInfo, missing, '对方当事人主体信息条款'),
      补充协议份数: fillValue(input.copies, missing, '补充协议份数'),
      补充协议委托人数量: String(principalNames.length),
      补充协议委托人签名盖章信息: '（待委托人签名/盖章）',
      指定日期: fillValue(input.signDate, missing, '签署日期'),
    }
    const filename = `补充协议${agreementName}（${contractName}）V1_${today}.docx`
    files.push(await tryFile(packageId, input.caseId, filename, '补充协议',
      renderSpecialized('补充协议.docx', values, exec)))
    return {}
  }

  /** 三类专用材料一键成包。缺项标 partial；单文件落盘失败不回滚整包登记状态：
   * 失败文件以 status:'failed' 入 files，本次返回本次真实结果（无 last_saved_path）。 */
  const buildSpecializedPackage = async (input = {}, exec = {}) => {
    const kind = String(input.kind ?? '')
    if (!SPECIALIZED_KINDS.includes(kind)) specializedFail(`kind 只支持 ${SPECIALIZED_KINDS.join('/')}（收到 ${kind}）`)
    const caseId = String(input.caseId ?? '')
    const packageId = `sp-${randomUUID()}`
    const files = []
    const missing = []
    let externalSendBlocked = false
    const startedAt = new Date().toISOString()
    // 白名单模板可用面（模拟案件绑定差异：缺缓送模板场景由调用方声明）。
    const renderExec = { availableTemplates: Array.isArray(input.availableTemplates) ? input.availableTemplates : null, exec: { signal: exec.signal } }
    const builders = { authorization: buildAuthorization, preservation: buildPreservation, supplementary: buildSupplementary }
    const builderFlags = await builders[kind](input, missing, files, renderExec, packageId)
    externalSendBlocked = Boolean(builderFlags.externalSendBlocked)
    // 缺项清单落成文档（三类同用；无缺项不出清单）。
    if (missing.length) {
      const titles = { authorization: '当前授权手续所缺材料', preservation: '当前保全手续所缺材料', supplementary: '本次补充协议所缺信息' }
      files.push(await registerMissingList(packageId, caseId, titles[kind], missing))
    }
    const failed = files.filter((row) => row.status !== 'ok')
    const status = missing.length || failed.length ? 'partial' : 'complete'
    const stamp = new Date().toISOString()
    db.prepare(`INSERT INTO doc_specialized_packages
      (id, case_id, kind, status, external_send_blocked, files_json, missing_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(packageId, caseId, kind, status, externalSendBlocked ? 1 : 0, JSON.stringify(files), JSON.stringify(missing), startedAt, stamp)
    return { ok: true, packageId, kind, caseId, status, externalSendBlocked, files, missing, savedAt: stamp }
  }

  const getSpecializedPackage = (query = {}) => {
    const row = packageRow(String(query.id ?? ''))
    if (!row) specializedFail(`专用材料包不存在: ${query.id ?? ''}`, '', 404)
    return rowToView(row)
  }

  const listSpecializedPackages = (query = {}) => {
    const caseId = String(query.caseId ?? '')
    const rows = caseId === ''
      ? db.prepare('SELECT * FROM doc_specialized_packages ORDER BY created_at DESC LIMIT 200').all()
      : db.prepare('SELECT * FROM doc_specialized_packages WHERE case_id = ? ORDER BY created_at DESC LIMIT 200').all(caseId)
    return { ok: true, items: rows.map(rowToView) }
  }

  return { buildSpecializedPackage, getSpecializedPackage, listSpecializedPackages }
}
