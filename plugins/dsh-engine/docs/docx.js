/** Original DOCX files, revisions and agent edits belong to the existing docs database. */
// P02-W54 改动注记（来源义务）：本文件在 docs 原件 CAS 版本库（import/save/
// readBytes/transaction，见 PROVENANCE.md docs 节）上新增三面——
// ① A0003/G045 copy-template：mike backend toolSchemas.ts:188-217 replicate_document
//   （MIT）复制控制流适配现版本库（先存源原字节再公开新文书、源只读、count≤20、
//   失败清理）；
// ② A0875 版本化下载名：mike backend/src/lib/documentVersions.ts:122-133
//   downloadFilenameForVersion（MIT）纯格式函数类型擦除后就近改写为
//   versionedFilename/resolveDownloadFilename（原名 [Edited V<revision>].docx、
//   显式显示名优先、缺后缀补 .docx、未保存稿显式标识不暗建 revision）；
// ③ U0362 版本写 SAVEPOINT 薄改落在本文件 save 的调用面（index.js updateDocument
//   本体内，见该文件注记）；本文件只保持 expected_revision 传参不变。
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync, unlinkSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
// P03-W04（G011/G012）：写入协调面导入三件——宿主引擎 applyDocxEdits（引擎打不开
// 或段视图对不齐时模块自带回退 legacyApply 只做替换，结构/字体项逐条具名拒绝）、
// extractTrackedChangeDetails（w:id/作者/类型/文字/日期四字段枚举）、同文书进程内
// 互斥锁 createKeyedLock（documentLocks.ts 纯 Node erasable 语法，Node 26 类型剥离
// 直接加载）；extractTrackedChangeIds/readDocxParagraphTexts 供 docx_read 诊断面。
import { resolveTrackedChange, extractTrackedChangeDetails, extractTrackedChangeIds, readDocxParagraphTexts } from './upstream/mike/docx-tracked-changes.mjs'
import { applyDocxEdits } from './upstream/mike/docx-edit-engine.mjs'
import { findPastListLabel } from './upstream/ooxml-redline/list-label.js'
import { readComparisonParagraphs } from './upstream/ooxml-redline/version-compare.js'
import { createKeyedLock } from './upstream/mike/documentLocks.ts'
// P02-W10 U0142：外边界预算校验（OfficeDoc plugins/office/docx.js 原函数照搬，
// 见 upstream/doc-bridge/docx-validation.js 头注；≤64MiB 原件、展开 ≤128MiB、≤10000
// 部件、15s inflate 时限；超预算抛 OFFICE_INVALID_DOCX 同名错误）。
import { validateDocx } from './upstream/doc-bridge/docx-validation.js'
// P01-W12 导入面：.doc 工作副本走现 legacy/convert 通道（review.js 复用 tools.js 同款出线）。
import { documentSkillExecute } from './tools.js'
// P02-W54 A0875：显式下载名清洗复用 index.js 现成 safeExportName（function 声明，
// ESM 循环引用在运行时调用安全；index.js 顶层 import 本文件，两文件无顶层互调）。
import { safeExportName, extractDocxCitationStories } from './index.js'
// P13-W152 A0861：编辑器上下文封套（封闭变体）校验——docx_read 接受 envelope.selection 限定范围，
// 超预算/跨文书/旧版/空选区具名拒绝；不改文档字节与既有修订审阅路径。
import { validateEnvelope } from './editor-context.mjs'
// P10-W08（A0063/A0294/G034）：文书真删脱敏与包级复扫（cleanCopy 在派生副本上执行）。
import { cleanCopy } from './docx-metadata.js'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
// P03-W50（A0969）：补丁预览幂等 id——同 (document_id, expected_revision, edits)
// 输入恒得同 id（纯哈希无状态表）；edit 侧用同一函数校验「已批准 patchId」与本次
// edits 的绑定（预览内容 ≠ 执行内容即具名拒绝）。
const patchIdOf = (documentId, expectedRevision, edits) =>
  'patch_' + createHash('sha256').update(JSON.stringify({ document_id: documentId, expected_revision: expectedRevision, edits })).digest('hex').slice(0, 32)
const MAX_BYTES = 64 * 1024 * 1024
const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

// P02-W10 U0142：外边界预算校验的边界划分（单次中央目录遍历，decode 与 index.js
// 模板暂存守卫共用）。返回 { legacyBackslash, declarationOk }：
//   · legacyBackslash=true：条目名含 '\' 的老版 Windows Word 归档（A0058 等价查找
//     兼容面，P01-W12 已落地「导入原字节保留」语义）——OfficeDoc 原 validateDocx 对反斜杠
//     条目名一律抛 OFFICE_INVALID_DOCX，硬上会推翻该兼容语义；此类件走原读链。
//   · declarationOk：document.xml 的 XML 声明检查结果（false=尝试写了声明但非法，
//     具名拒绝 OFFICE_INVALID_DOCX_XML_DECLARATION；XML 声明按规范可选——无声明
//     是合法 XML 放行，写了就必须首个非 BOM 序列且合法）；null=结构读不动，交
//     现有解析链具名报错。
export function inspectDocxBoundary(bytes) {
  const boundary = { legacyBackslash: false, declarationOk: null }
  let end = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054B50) { end = offset; break }
  }
  if (end < 0) return boundary
  const count = bytes.readUInt16LE(end + 10)
  const directoryStart = bytes.readUInt32LE(end + 16)
  const directoryEnd = end
  for (let index = 0, offset = directoryStart; index < count; index += 1) {
    if (offset + 46 > directoryEnd || bytes.readUInt32LE(offset) !== 0x02014B50) return boundary
    const nameLength = bytes.readUInt16LE(offset + 28)
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength)
    if (name.includes('\\')) boundary.legacyBackslash = true
    if (name.replace(/\\/g, '/') === 'word/document.xml') {
      const localOffset = bytes.readUInt32LE(offset + 42)
      if (localOffset + 30 > directoryStart || bytes.readUInt32LE(localOffset) !== 0x04034B50) return boundary
      const compressedSize = bytes.readUInt32LE(offset + 20)
      const localName = bytes.readUInt16LE(localOffset + 26), localExtra = bytes.readUInt16LE(localOffset + 28)
      const raw = bytes.subarray(localOffset + 30 + localName + localExtra, localOffset + 30 + localName + localExtra + compressedSize)
      let head = ''
      if (bytes.readUInt16LE(localOffset + 8) === 0) head = raw.toString('utf8', 0, Math.min(raw.length, 256))
      else { try { head = inflateRawSync(raw).toString('utf8', 0, 256) } catch { head = '' } }
      // XML 声明可选（XML 规范）：尝试写了声明（<?xml 前缀）就必须是合法声明
      // （版本号在前、引号包裹、以 ?> 收束；大小写按规范敏感）；无声明=合法 XML 放行。
      const headNoBom = head.replace(/^\uFEFF/, '')
      boundary.declarationOk = /^<\?xml/i.test(headNoBom)
        ? /^<\?xml\s+version\s*=\s*["'][\d.]+["'][^>]*\?>/.test(headNoBom)
        : true
      return boundary
    }
    offset += 46 + nameLength + bytes.readUInt16LE(offset + 30, true) + bytes.readUInt16LE(offset + 32, true)
  }
  return boundary
}

// P09-W05（A0100）：同 docs 二进制 CAS 扩 xlsx/pptx——容器校验（ZIP 头 +
// [Content_Types].xml 含 spreadsheetml/presentationml）、各自 plainText 提取
// （xlsx 读 sharedStrings；pptx 按 slide 序号读文本框 <a:t>），不复用 DOCX
// extractDocxParagraphs 误读；MIME 与扩展名按实际格式。
const OFFICE_MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
const OFFICE_CONTAINER = {
  xlsx: { marker: 'spreadsheetml', part: '/xl/workbook.xml', label: 'XLSX' },
  pptx: { marker: 'presentationml', part: '/ppt/presentation.xml', label: 'PPTX' },
}

/** 从文件名/路径取可识别的 Office 扩展名（返回 '' 表示非本族）。 */
export function officeFormatOf(name) {
  const m = String(name || '').toLowerCase().match(/\.(docx|doc|xlsx|pptx)$/)
  return m ? m[1] : ''
}

/** 读 ZIP 中央目录中一个条目的原始字节（支持 stored/deflate）。 */
function readZipEntry(bytes, wanted) {
  let end = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054B50) { end = offset; break }
  }
  if (end < 0) return null
  const count = bytes.readUInt16LE(end + 10)
  const directoryStart = bytes.readUInt32LE(end + 16)
  let offset = directoryStart
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014B50) return null
    const nameLength = bytes.readUInt16LE(offset + 28)
    const extraLength = bytes.readUInt16LE(offset + 30)
    const commentLength = bytes.readUInt16LE(offset + 32)
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength).replace(/\\/g, '/')
    if (name === wanted) {
      const method = bytes.readUInt16LE(offset + 10)
      const compressedSize = bytes.readUInt32LE(offset + 20)
      const localOffset = bytes.readUInt32LE(offset + 42)
      if (localOffset + 30 > directoryStart || bytes.readUInt32LE(localOffset) !== 0x04034B50) return null
      const localName = bytes.readUInt16LE(localOffset + 26)
      const localExtra = bytes.readUInt16LE(localOffset + 28)
      const start = localOffset + 30 + localName + localExtra
      const raw = bytes.subarray(start, start + compressedSize)
      if (method === 0) return raw
      if (method === 8) return inflateRawSync(raw)
      return null
    }
    offset += 46 + nameLength + extraLength + commentLength
  }
  return null
}

/** 列出 ZIP 中央目录条目名（slide 顺序等用）。 */
function listZipEntries(bytes) {
  const names = []
  let end = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054B50) { end = offset; break }
  }
  if (end < 0) return names
  const count = bytes.readUInt16LE(end + 10)
  let offset = bytes.readUInt32LE(end + 16)
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014B50) break
    const nameLength = bytes.readUInt16LE(offset + 28)
    names.push(bytes.toString('utf8', offset + 46, offset + 46 + nameLength).replace(/\\/g, '/'))
    offset += 46 + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32)
  }
  return names
}

function xmlUnescape(text) {
  return String(text).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

/** xlsx/pptx 容器与扩展名核对：ZIP 头 + [Content_Types].xml 含对应标记。 */
export function validateOfficeContainer(bytes, format) {
  const spec = OFFICE_CONTAINER[format]
  if (!spec) throw Object.assign(new Error(`不是可校验的 Office 格式: ${format}`), { docsStatus: 400 })
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034B50) {
    const error = new Error(`${spec.label} 文件不是有效 ZIP/OOXML 容器（缺少 ZIP 头）`)
    error.docsStatus = 400; error.code = 'office_invalid_container'; throw error
  }
  let contentTypes = ''
  try {
    const entry = readZipEntry(bytes, '[Content_Types].xml')
    if (!entry) throw new Error('missing')
    contentTypes = entry.toString('utf8')
  } catch {
    const error = new Error(`${spec.label} 缺少 [Content_Types].xml，不能按 ${spec.label} 原件保存`)
    error.docsStatus = 400; error.code = 'office_invalid_container'; throw error
  }
  // 只认主部件声明：pptx 内嵌图表会带 spreadsheetml 部件，只看 marker 子串会误放行。
  if (!contentTypes.includes(spec.marker) || !contentTypes.includes(`PartName="${spec.part}"`)) {
    const error = new Error(`实际容器与扩展名不符：[Content_Types].xml 缺 ${spec.marker} 主部件声明 ${spec.part}，拒绝写入 ${spec.label} 主档`)
    error.docsStatus = 400; error.code = 'office_format_mismatch'; throw error
  }
  return true
}

/** xlsx/pptx 的 plainText 提取（不复用 DOCX 段落提取）：xlsx 读 sharedStrings，
 * pptx 按 presentation.xml 中的真实 slide 顺序读文本框 <a:t>。 */
export function extractOfficePlainText(bytes, format) {
  const texts = []
  if (format === 'xlsx') {
    let xml = ''
    try { xml = readZipEntry(bytes, 'xl/sharedStrings.xml')?.toString('utf8') ?? '' } catch { xml = '' }
    for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const parts = [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => xmlUnescape(x[1]))
      if (parts.length) texts.push(parts.join(''))
    }
    if (!texts.length) {
      // openpyxl 等写出器把字符串放 worksheet 的 inlineStr <is><t>，不写 sharedStrings；
      // sharedStrings 缺失时按工作表 XML 提取 inlineStr（仍是独立 xlsx 提取，不复用 DOCX 段落）。
      const sheets = listZipEntries(bytes).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/sheet(\d+)/)[1]) - Number(b.match(/sheet(\d+)/)[1]))
      for (const name of sheets) {
        let sheetXml = ''
        try { sheetXml = readZipEntry(bytes, name)?.toString('utf8') ?? '' } catch { continue }
        for (const m of sheetXml.matchAll(/<is\b[^>]*>([\s\S]*?)<\/is>/g)) {
          const parts = [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => xmlUnescape(x[1]))
          if (parts.length) texts.push(parts.join(''))
        }
      }
    }
    return texts.join('\n')
  }
  if (format === 'pptx') {
    const names = listZipEntries(bytes)
    let order = []
    try {
      const pres = readZipEntry(bytes, 'ppt/presentation.xml')?.toString('utf8') ?? ''
      const rels = readZipEntry(bytes, 'ppt/_rels/presentation.xml.rels')?.toString('utf8') ?? ''
      const targets = new Map()
      for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
        const id = m[0].match(/\bId="([^"]+)"/)?.[1]
        const target = m[0].match(/\bTarget="([^"]+)"/)?.[1]
        if (id && target) targets.set(id, target.replace(/^\.\.\//, '').replace(/^\/+/, ''))
      }
      for (const m of pres.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)) {
        const target = targets.get(m[1])
        if (target) order.push(target.startsWith('ppt/') ? target : `ppt/${target}`)
      }
    } catch { order = [] }
    if (!order.length) {
      order = names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/slide(\d+)/)[1]) - Number(b.match(/slide(\d+)/)[1]))
    }
    for (const name of order) {
      let xml = ''
      try { xml = readZipEntry(bytes, name)?.toString('utf8') ?? '' } catch { continue }
      const parts = [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map(x => xmlUnescape(x[1]))
      if (parts.length) texts.push(parts.join(''))
    }
    return texts.join('\n')
  }
  return ''
}

const officeExtOfDocument = document => {
  const fromPath = officeFormatOf(document?.attachment_path)
  if (fromPath && fromPath !== 'doc') return fromPath
  const fromTitle = officeFormatOf(document?.title)
  return fromTitle || 'docx'
}
const docFormatOfDocument = document => {
  const ext = officeExtOfDocument(document)
  return ext === 'xlsx' ? 'xlsx' : ext === 'pptx' ? 'pptx' : 'docx'
}

export function createDocxService({ db, docs, dbPath, extractDocxParagraphs }) {
  const filesDir = join(dirname(dbPath), 'docx')
  mkdirSync(filesDir, { recursive: true })
  // P03-W04（PS03 R2）：同文书进程内写互斥——docx_edit 面按文书 ID 串行化，
  // 第二个并发写入在锁内 expected_revision 校验兜底具名 409；不同文书互不阻塞。
  const docLock = createKeyedLock()
  db.exec(`CREATE TABLE IF NOT EXISTS docx_changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    revision INTEGER NOT NULL, before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL, status TEXT NOT NULL, change_ids TEXT NOT NULL DEFAULT '[]',
    reason TEXT NOT NULL DEFAULT '', call_id TEXT NOT NULL DEFAULT '', turn_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    context_before TEXT NOT NULL DEFAULT '', context_after TEXT NOT NULL DEFAULT '', paragraph_index INTEGER);
    CREATE INDEX IF NOT EXISTS idx_docx_changes_document ON docx_changes(document_id, seq)`)
  const eventColumns = new Set(db.prepare('PRAGMA table_info(docx_changes)').all().map(column => column.name))
  for (const [name, declaration] of [['context_before', "TEXT NOT NULL DEFAULT ''"], ['context_after', "TEXT NOT NULL DEFAULT ''"], ['paragraph_index', 'INTEGER'], ['turn_id', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!eventColumns.has(name)) db.exec(`ALTER TABLE docx_changes ADD COLUMN ${name} ${declaration}`)
  }
  // P01-W12 派生面：同库附属记录（rendition）——PDF/工作副本派生状态按
  // (document_id, revision, kind) 固定来源版本；原件保存成功不因派生失败回滚，
  // 失败行保留 error 供界面重试。
  db.exec(`CREATE TABLE IF NOT EXISTS doc_renditions (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'pdf', pdf_path TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '', engine TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    UNIQUE(document_id, revision, kind));
    CREATE INDEX IF NOT EXISTS idx_doc_renditions_document ON doc_renditions(document_id, seq)`)
  const documentOf = id => {
    const value = docs.getDocument(String(id || ''))
    if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
    return value
  }
  // P03-W06（A1000/A0963）：docs 库只加薄绑定/分段投影表——不建第二正文/会话库：
  //   docx_threads  文书→现 runtime 线程绑定（thread id 由宿主 createThread 生成并授权，
  //                 此处只存映射；清空/切换不动原件版本）；
  //   docx_sections 段落投影（anchor 存段落 index+revision，原件仍 canonical，不转 MD）。
  db.exec(`CREATE TABLE IF NOT EXISTS docx_threads (
    document_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, base_revision INTEGER,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docx_sections (
    document_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL,
    title TEXT NOT NULL, anchor_json TEXT NOT NULL, PRIMARY KEY(document_id, seq))`)
  const threadRowOf = documentId => {
    const row = db.prepare('SELECT * FROM docx_threads WHERE document_id=?').get(String(documentId || ''))
    return row ? { documentId: row.document_id, threadId: row.thread_id, baseRevision: row.base_revision,
      createdAt: row.created_at, updatedAt: row.updated_at } : null
  }
  const bindThread = input => {
    const document = documentOf(input?.documentId ?? input?.document_id)
    const threadId = String(input?.threadId ?? input?.thread_id ?? '').trim()
    if (!threadId || threadId.length > 200) fail('文书会话绑定需要 threadId')
    const baseRevision = input?.baseRevision === undefined || input?.baseRevision === null
      ? document.revision : Number(input.baseRevision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('文书会话绑定的版本无效')
    const now = new Date().toISOString()
    const existing = threadRowOf(document.id)
    db.prepare(`INSERT INTO docx_threads (document_id, thread_id, base_revision, created_at, updated_at)
      VALUES (?,?,?,?,?) ON CONFLICT(document_id) DO UPDATE SET thread_id=excluded.thread_id,
      base_revision=excluded.base_revision, updated_at=excluded.updated_at`)
      .run(document.id, threadId, baseRevision, existing?.createdAt ?? now, now)
    return { ok: true, ...threadRowOf(document.id) }
  }
  const threadOf = input => ({ ok: true, documentId: String(input?.documentId ?? input?.document_id ?? ''), thread: threadRowOf(input?.documentId ?? input?.document_id) })
  const projectSections = (documentId, revision, bytes, persist = true) => {
    const paragraphs = extractDocxParagraphs(bytes)
    const sections = []
    let current = null
    const close = endIndex => { if (current) { current.endParagraphIndex = endIndex; sections.push(current); current = null } }
    for (let index = 0; index < paragraphs.length; index += 1) {
      const paragraph = paragraphs[index]
      const text = String(paragraph?.text ?? '')
      if (paragraph?.type === 'heading' && text.trim()) {
        close(index - 1)
        current = { seq: sections.length, kind: 'heading', title: text.trim().slice(0, 200), level: Number(paragraph.level) || 1,
          paragraphIndex: index, endParagraphIndex: index }
        continue
      }
      if (!current) {
        current = { seq: sections.length, kind: 'body', title: '正文', level: 0, paragraphIndex: index, endParagraphIndex: index }
      }
    }
    close(paragraphs.length - 1)
    const rows = sections.map(section => {
      const texts = paragraphs.slice(section.paragraphIndex, section.endParagraphIndex + 1).map(p => String(p?.text ?? ''))
      return {
        seq: section.seq, kind: section.kind, title: section.title, level: section.level,
        paragraphIndex: section.paragraphIndex, endParagraphIndex: section.endParagraphIndex,
        baseRevision: revision, quote: texts.find(value => value.trim()) ?? '',
        text: texts.join('\n'),
        anchor: { paragraphIndex: section.paragraphIndex, endParagraphIndex: section.endParagraphIndex, revision },
      }
    })
    if (persist) {
      db.prepare('DELETE FROM docx_sections WHERE document_id=?').run(documentId)
      const insert = db.prepare('INSERT INTO docx_sections (document_id, seq, kind, title, anchor_json) VALUES (?,?,?,?,?)')
      for (const row of rows) insert.run(documentId, row.seq, row.kind, row.title, JSON.stringify(row.anchor))
    }
    return rows
  }
  // P03-W13（A0165）：锁稿面——docx_locks 一文一锁；docx_lock_events 记操作者/原因/
  // flow 历史（A0165「锁/解锁有操作者/原因历史；历史可回溯」）；documents 业务不动。
  // save/edit/decide 统一走 save()（edit/decide 内部调 save），restore 经下方对
  // docs.restoreVersion 的入口包裹——锁稿后四类写面全部具名拒绝（423）不升版。
  db.exec(`CREATE TABLE IF NOT EXISTS docx_locks (
    document_id TEXT PRIMARY KEY, locked_by TEXT NOT NULL, locked_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docx_lock_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, action TEXT NOT NULL,
    by TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', flow TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_docx_lock_events_document ON docx_lock_events(document_id, seq);
    CREATE TABLE IF NOT EXISTS docx_source_bindings (
    fid TEXT PRIMARY KEY, document_id TEXT NOT NULL, last_published_revision INTEGER)`)
  // P12-W22（A0041）：跨案复制溯源列（幂等补齐，不影响既有记录）。
  const docColsW22 = new Set(db.prepare('PRAGMA table_info(documents)').all().map(column => column.name))
  if (!docColsW22.has('source_document')) db.exec("ALTER TABLE documents ADD COLUMN source_document TEXT NOT NULL DEFAULT ''")
  if (!docColsW22.has('source_revision')) db.exec('ALTER TABLE documents ADD COLUMN source_revision INTEGER')
  const lockRowOf = documentId => db.prepare('SELECT * FROM docx_locks WHERE document_id=?').get(documentId) ?? null
  const assertNotLocked = documentId => {
    const row = lockRowOf(documentId)
    if (row) fail(`文书已被 ${row.locked_by} 锁稿（${row.locked_at}）：保存/修改/恢复被拒绝，请先解锁`, 423)
  }
  const lastLockFlow = documentId =>
    db.prepare("SELECT flow FROM docx_lock_events WHERE document_id=? AND action='lock' ORDER BY seq DESC LIMIT 1").get(documentId)?.flow ?? ''
  const lockEvent = (documentId, action, by, reason, flow) =>
    db.prepare('INSERT INTO docx_lock_events (document_id, action, by, reason, flow, created_at) VALUES (?,?,?,?,?,?)')
      .run(documentId, action, String(by || ''), String(reason || ''), String(flow || ''), new Date().toISOString())
  // P03-W13（A0165）：restore 入口同样查锁（版本恢复在锁稿后具名拒绝不升版）；
  // 解锁后原未决修订仍在（docx_changes 行不因锁/解锁变动）。
  const restoreVersionWithLock = docs.restoreVersion.bind(docs)
  docs.restoreVersion = (id, versionId, expectedRevision) => { assertNotLocked(String(id || '')); return restoreVersionWithLock(id, versionId, expectedRevision) }
  const decodeBase64 = (value, label) => {
    if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_BYTES / 3) * 4) fail(`请选择不超过64MiB的${label}原文件`, 413)
    const bytes = Buffer.from(value, 'base64')
    if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== value) fail(`${label}文件数据无效`)
    return bytes
  }
  const validateByFormat = (bytes, format) => {
    if (format === 'docx') {
      // P02-W10 U0142：导入/保存外边界预算校验（边界划分见 inspectDocxBoundary 注；
      // 超 10000 部件/展开超 128MiB/inflate 超时限抛 OFFICE_INVALID_DOCX 同名错误，
      // 非法 XML 声明具名拒绝；原 64MiB 与 base64 校验保留在前；原 CAS 不重写）。
      const boundary = inspectDocxBoundary(bytes)
      if (!boundary.legacyBackslash) validateDocx(bytes)
      if (boundary.declarationOk === false) fail('DOCX 的 document.xml 缺少合法 XML 声明（OFFICE_INVALID_DOCX_XML_DECLARATION）')
      // Reuse the existing ZIP/OOXML reader; JSON or a renamed text file is not a DOCX.
      extractDocxParagraphs(bytes)
      return bytes
    }
    validateOfficeContainer(bytes, format)
    return bytes
  }
  const decode = value => validateByFormat(decodeBase64(value, 'DOCX'), 'docx')
  const plainTextFor = (bytes, format) => format === 'docx'
    ? extractDocxParagraphs(bytes).map(value => value.text).join('\n')
    : extractOfficePlainText(bytes, format)
  const plainText = bytes => plainTextFor(bytes, 'docx')
  const assertDocxFormat = (document, action) => {
    const format = docFormatOfDocument(document)
    if (format !== 'docx') {
      const error = new Error(`${format.toUpperCase()} 文书不能按 Word 原件打开/编辑（${action} 仅支持 DOCX）：请用对应格式编辑器或现有 xlsx 方法`)
      error.docsStatus = 415; error.code = 'office_format_not_docx'; throw error
    }
  }
  const writeBlob = (bytes, extension = '.docx') => {
    const path = join(filesDir, randomUUID() + extension)
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 })
    return path
  }
  // P02-W01（fixed_contract.row_commit_pseudocode）：事务 helper 由
  // BEGIN IMMEDIATE/COMMIT 改 SAVEPOINT/RELEASE 包裹——批次逐行登记
  // （SAVEPOINT docs_template_row）可与外层事务共存，嵌套不炸；行为语义不变
  // （work() 抛错 ROLLBACK TO 后向上抛）。readBytes 的原件 CAS 与 64MiB 上限不动。
  const transaction = work => {
    db.exec('SAVEPOINT docx_write')
    try { const result = work(); db.exec('RELEASE docx_write'); return result }
    catch (error) { db.exec('ROLLBACK TO docx_write'); db.exec('RELEASE docx_write'); throw error }
  }
  const event = (document, baseRevision, change = {}) => {
    const result = db.prepare(`INSERT INTO docx_changes
      (document_id,base_revision,revision,before_text,after_text,author,status,change_ids,reason,call_id,turn_id,created_at,context_before,context_after,paragraph_index)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(document.id, baseRevision, document.revision,
      String(change.before || ''), String(change.after || ''), String(change.author || '用户'),
      String(change.status || 'saved'), JSON.stringify(change.changeIds || []),
      String(change.reason || ''), String(change.callId || ''), String(change.turnId || ''), new Date().toISOString(),
      String(change.contextBefore || ''), String(change.contextAfter || ''), change.paragraphIndex ?? null)
    return String(result.lastInsertRowid)
  }
  // P13-W158（A0245）：归档快照行的 content_sha256 写点——按归档原件 bytes 真算
  // 落 doc_versions.content_sha256（save 成功路径事务内调用）；原件读不到/超限
  // 保持 NULL 不谎填（导出清单对 NULL 标 unverifiable，绝不以其他版本 hash 冒充）。
  const archiveContentDigest = (documentId, revision) => {
    const row = db.prepare('SELECT id, attachment_path FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1')
      .get(documentId, Number(revision))
    if (!row) return null
    if (!row.attachment_path || !existsSync(row.attachment_path)) return null
    let bytes
    try {
      // fd 直读（不走 readFileSync）：P13-W26 的原件缓存探针以 readFileSync 计数
      // 断言 docx_read 的按回合/版本缓存语义；digest 写点是同一事务里另一 IO
      // 关注面，不掺入该计数口径。
      const descriptor = openSync(row.attachment_path, 'r')
      try {
        const size = fstatSync(descriptor).size
        if (size <= 0 || size > MAX_BYTES) return null
        bytes = Buffer.alloc(size)
        let offset = 0
        while (offset < size) {
          const read = readSync(descriptor, bytes, offset, size - offset, offset)
          if (read <= 0) break
          offset += read
        }
        if (offset !== size) return null
      } finally { closeSync(descriptor) }
    } catch { return null }
    if (!bytes.length || bytes.length > MAX_BYTES) return null
    db.prepare('UPDATE doc_versions SET content_sha256=? WHERE id=?')
      .run(createHash('sha256').update(bytes).digest('hex'), row.id)
    return row.id
  }
  // P02-W54：readBytes 拆出无 OOXML 校验的字节读取——copy-template 复制
  // PDF/xlsx 源按原字节搬运（不跑 DOCX 解析）；readBytes 保持原 DOCX 语义。
  const attachmentForRevision = (document, revision, managedOnly = false) => {
    let filePath = document.attachment_path
    if (revision !== undefined && Number(revision) !== document.revision) {
      const row = db.prepare('SELECT attachment_path FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(document.id, Number(revision))
      if (!row) fail('所选文书版本不存在', 404)
      filePath = row.attachment_path
    }
    if (!filePath) fail('这个历史版本只有正文，没有对应原件', 409)
    if (!existsSync(filePath)) fail('原件文件已不存在', 404)
    if (!managedOnly) return filePath
    const canonical = realpathSync(filePath)
    if (!canonical.startsWith(realpathSync(filesDir) + sep)) fail('原件不在受管文书目录', 403)
    return canonical
  }
  const readAttachmentBytes = (document, revision) => {
    const bytes = readFileSync(attachmentForRevision(document, revision))
    if (bytes.length > MAX_BYTES) fail('原件超过64MiB', 413)
    return bytes
  }
  const turnOriginals = new WeakMap()
  const original = (document, revision, exec) => {
    const signal = exec.turnSignal
    const version = revision === undefined ? document.revision : Number(revision)
    let originals
    if (signal && !signal.aborted) {
      originals = turnOriginals.get(signal)
      if (!originals) {
        originals = new Map()
        turnOriginals.set(signal, originals)
      }
      const prior = originals.get(document.id)
      if (prior?.version === version) return prior
    }
    const bytes = readAttachmentBytes(document, revision)
    const paragraphs = extractDocxParagraphs(bytes)
    const source = { bytes, paragraphs, version }
    originals?.set(document.id, source)
    return source
  }
  const readBytes = (document, revision) => {
    const bytes = readAttachmentBytes(document, revision)
    const format = docFormatOfDocument(document)
    validateByFormat(bytes, format)
    return bytes
  }
  const normalizeNumberedEdits = async (bytes, edits) => {
    if (!bytes.includes(Buffer.from('word/numbering.xml')) ||
        !edits.some(edit => typeof edit.find === 'string' && typeof edit.replace === 'string' && !edit.type)) return edits
    const paragraphs = (await readComparisonParagraphs(bytes)).map((paragraph, index) => ({
      id: String(index), text: paragraph.text, autoNumberPrefix: paragraph.number,
    }))
    const search = text => paragraphs.filter(row => row.text.includes(text))
    return edits.map(edit => {
      if (edit.type || typeof edit.find !== 'string' || typeof edit.replace !== 'string') return edit
      const located = findPastListLabel(edit.find, edit.replace, search, id => paragraphs[Number(id)]?.text, { recorded: true })
      if (located.error) fail(located.error, 422)
      const adjusted = located.find !== edit.find || located.replace !== edit.replace
      if (adjusted && located.targets.length !== 1) fail('自动编号后的文字必须唯一定位到同一段落', 422)
      return adjusted ? { ...edit, find: located.find, replace: located.replace } : edit
    })
  }
  // P01-W12 派生面：rendition 登记/查询（失败可见可重试；成功行固定来源版本与产物路径）。
  const renditionRow = seq => {
    const row = db.prepare('SELECT * FROM doc_renditions WHERE seq=?').get(seq)
    return row && { id: String(row.seq), document_id: row.document_id, revision: row.revision, kind: row.kind,
      status: row.status, pdf_path: row.pdf_path, error: row.error, engine: row.engine, created_at: row.created_at }
  }
  const recordRendition = input => {
    const document = documentOf(input.documentId)
    const revision = Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) fail('rendition 来源版本无效')
    const kind = String(input.kind || 'pdf')
    const status = String(input.status || 'error')
    const timestamp = new Date().toISOString()
    const existing = db.prepare('SELECT seq FROM doc_renditions WHERE document_id=? AND revision=? AND kind=?')
      .get(document.id, revision, kind)
    if (existing) {
      db.prepare('UPDATE doc_renditions SET pdf_path=?,status=?,error=?,engine=?,created_at=? WHERE seq=?')
        .run(String(input.pdfPath || ''), status, String(input.error || ''), String(input.engine || ''), timestamp, existing.seq)
      return { ...renditionRow(existing.seq), updated: true }
    }
    const result = db.prepare(`INSERT INTO doc_renditions (document_id,revision,kind,pdf_path,status,error,engine,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(document.id, revision, kind, String(input.pdfPath || ''), status,
      String(input.error || ''), String(input.engine || ''), timestamp)
    return { ...renditionRow(result.lastInsertRowid), updated: false }
  }
  const listRenditions = input => {
    const document = documentOf(input.documentId)
    const rows = db.prepare('SELECT * FROM doc_renditions WHERE document_id=? ORDER BY seq DESC LIMIT 200').all(document.id)
    return { ok: true, document_id: document.id, revision: document.revision,
      items: rows.map(row => ({ id: String(row.seq), document_id: row.document_id, revision: row.revision, kind: row.kind,
        status: row.status, pdf_path: row.pdf_path, error: row.error, engine: row.engine, created_at: row.created_at })) }
  }
  // P03-W02：save 增加可选 exec（取消面）——decode 之后、入事务之前检查
  // exec.signal.aborted，已取消则不写库，抛 docsStatus 499 具名错误。
  // P03-W04 A0102（绑定决定写面）：input.boundDecision={ids,action} 存在时，把
  // 这些 w:id 出现在 change_ids 的 docx_changes 行状态置为 accepted/rejected，
  // 与本次保存同 SAVEPOINT（exact 语义：只动点名集合，未选与历史版不变）；
  // 保存失败事务整体回滚并删除新 blob——原事件与当前版本均不变；成功后二者
  // 共同变化。不加 hash 协议、不引入第二引擎。
  const save = (input, exec = {}) => {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) fail('保存需要读取时的文书版本')
    exec.authorizeWrite?.()
    // P03-W13（A0165）：锁稿后写面具名拒绝不升版（save 是 save/edit/decide 的统一写入口）
    assertNotLocked(input.documentId)
    // P09-W05 A0100：收到编辑器回传二进制后，先核实际容器与文书格式/声明格式一致，
    // 再写同主档；源 revision 冲突仍由下方事务内 expectedRevision 校验 409 兜底。
    const currentDoc = documentOf(input.documentId)
    const format = docFormatOfDocument(currentDoc)
    if (input.expectedFormat !== undefined && input.expectedFormat !== null && input.expectedFormat !== '') {
      const declared = String(input.expectedFormat).toLowerCase().replace(/^\./, '')
      const normalized = declared === 'word' || declared === 'docx' ? 'docx'
        : declared === 'cell' || declared === 'xlsx' ? 'xlsx'
        : declared === 'slide' || declared === 'pptx' ? 'pptx' : declared
      if (normalized !== format) {
        const error = new Error(`保存格式与文书格式不符：文书为 ${format.toUpperCase()}，收到 ${declared.toUpperCase()}；拒绝写错格式 canonical`)
        error.docsStatus = 409; error.code = 'office_format_mismatch'; throw error
      }
    }
    const bytes = validateByFormat(decodeBase64(input.contentBase64, format.toUpperCase()), format)
    const plain = plainTextFor(bytes, format)
    const path = writeBlob(bytes, '.' + format)
    if (exec.signal?.aborted) { unlinkSync(path); fail('保存已取消（未写入任何内容）', 499) }
    const bound = input.boundDecision && typeof input.boundDecision === 'object' ? input.boundDecision : null
    if (bound && (!['accept', 'reject'].includes(bound.action) || !Array.isArray(bound.ids) || !bound.ids.length)) fail('boundDecision 需要 ids 与 accept/reject 动作')
    try {
      return transaction(() => {
        let previous = documentOf(input.documentId)
        if (previous.revision !== input.expectedRevision) fail('文书已有新版本；当前编辑已保留，请重新读取或另存', 409)
        // Freeze an old, externally located attachment before its first in-app edit.
        if (previous.attachment_path && !resolve(previous.attachment_path).startsWith(resolve(filesDir) + sep)) {
          const captured = writeBlob(readBytes(previous), '.' + docFormatOfDocument(previous))
          db.prepare('UPDATE documents SET attachment_path=? WHERE id=?').run(captured, previous.id)
          previous = documentOf(previous.id)
        }
        const document = docs.updateDocument(previous.id, {
          attachment_path: path, content: plain, expected_revision: input.expectedRevision,
          note: input.note || `原${format.toUpperCase()}编辑`,
        })
        // P13-W158（A0245）：本 save 归档进 doc_versions 的上一版快照行落逐字节
        // digest（同事务原子可见；缺失原件保持 NULL 不谎填）。
        archiveContentDigest(document.id, previous.revision)
        const changes = input.changes?.length ? input.changes : [{ author: input.author, status: 'saved', reason: input.note }]
        const changeIds = changes.map(change => event(document, previous.revision, change))
        if (bound) {
          const wanted = new Set(bound.ids.map(String))
          const boundStatus = bound.action === 'accept' ? 'accepted' : 'rejected'
          for (const row of db.prepare('SELECT seq,change_ids FROM docx_changes WHERE document_id=?').all(document.id)) {
            if (JSON.parse(row.change_ids || '[]').map(String).some(id => wanted.has(id))) {
              db.prepare('UPDATE docx_changes SET status=? WHERE seq=?').run(boundStatus, row.seq)
            }
          }
        }
        // P03-W13（A1025）：input.sourceFid 存在时记录 FID↔documentId 绑定（一份
        // canonical：同 FID 已绑定另一文书=分叉，具名拒绝）。发布回原路径由
        // external-edit 的 publish 执行（只读失败返回两状态），本处只登记绑定。
        let sourceFid
        if (typeof input.sourceFid === 'string' && input.sourceFid.trim() !== '') {
          sourceFid = input.sourceFid.trim()
          const existing = db.prepare('SELECT document_id FROM docx_source_bindings WHERE fid=?').get(sourceFid)
          if (existing && existing.document_id !== document.id) {
            fail(`项目文件（${sourceFid}）已绑定另一文书（${existing.document_id}）：一个项目文件只绑定一份 canonical`, 409)
          }
          if (!existing) {
            db.prepare('INSERT INTO docx_source_bindings (fid, document_id, last_published_revision) VALUES (?,?,NULL)').run(sourceFid, document.id)
          }
        }
        return { ok: true, document, revision: document.revision, changeIds, ...(sourceFid !== undefined ? { sourceFid } : {}) }
      })
    } catch (error) { unlinkSync(path); throw error }
  }
  // P03-W13（A0165）：锁稿/解锁与历史读面——普通未选流程文书（无锁）仍直接编辑；
  // 解锁只允许锁稿作者或宿主有权者（owner=true）；解锁不隐式接受未决修订。
  const lockDocument = input => {
    const document = documentOf(input?.documentId ?? input?.document_id)
    const by = String(input?.by ?? '').trim()
    if (by === '') fail('锁稿需要操作者（by）')
    const flow = String(input?.flow ?? '').trim()
    const existing = lockRowOf(document.id)
    if (existing) {
      const lockedFlow = lastLockFlow(document.id)
      fail(flow !== '' && lockedFlow !== '' && flow !== lockedFlow
        ? `文书已被 ${existing.locked_by} 按 flow=${lockedFlow} 锁稿：不能按其他 flow（${flow}）重复加锁或改状态`
        : `文书已被 ${existing.locked_by} 锁稿（${existing.locked_at}）：不能重复加锁`, 409)
    }
    const timestamp = new Date().toISOString()
    db.prepare('INSERT INTO docx_locks (document_id, locked_by, locked_at) VALUES (?,?,?)').run(document.id, by, timestamp)
    lockEvent(document.id, 'lock', by, input?.reason, flow)
    return { ok: true, document_id: document.id, locked_by: by, locked_at: timestamp, flow }
  }
  const unlockDocument = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    const by = String(input?.by ?? '').trim()
    if (by === '') fail('解锁需要操作者（by）')
    const row = lockRowOf(documentId)
    if (!row) fail('该文书没有锁稿记录', 404)
    const lockedFlow = lastLockFlow(documentId), flow = String(input?.flow ?? '').trim()
    if (flow !== '' && lockedFlow !== '' && flow !== lockedFlow) {
      fail(`锁稿按 flow=${lockedFlow} 登记：拒绝按其他 flow（${flow}）解锁`, 409)
    }
    const authorized = by === row.locked_by || input?.owner === true
    if (!authorized) fail(`只有锁稿作者（${row.locked_by}）或宿主有权者可解锁`, 403)
    db.prepare('DELETE FROM docx_locks WHERE document_id=?').run(documentId)
    lockEvent(documentId, 'unlock', by, input?.reason, lockedFlow)
    return { ok: true, document_id: documentId, unlocked_by: by }
  }
  const lockState = documentId => {
    const row = lockRowOf(String(documentId || ''))
    return row ? { locked: true, locked_by: row.locked_by, locked_at: row.locked_at, flow: lastLockFlow(row.document_id) }
      : { locked: false }
  }
  const lockHistory = documentId => {
    const document = documentOf(documentId)
    const rows = db.prepare('SELECT * FROM docx_lock_events WHERE document_id=? ORDER BY seq DESC LIMIT 100').all(document.id)
    return { ok: true, document_id: document.id, items: rows.map(row => ({ seq: row.seq, action: row.action,
      by: row.by, reason: row.reason, flow: row.flow, created_at: row.created_at })) }
  }
  // P01-W12 导入面：旧 .doc 先用现 legacy/convert（本机 soffice）生成 DOCX 工作
  // 副本再进库；.doc 二进制不交 docx.decode/OOXML 解析；原 DOC 来源字节另存并
  // 以 rendition（kind=doc-source）挂到同一版本。无 soffice 具名受限，不改后缀冒充。
  const importLegacyDoc = async input => {
    if (typeof input.contentBase64 !== 'string' || !input.contentBase64
      || input.contentBase64.length > Math.ceil(MAX_BYTES / 3) * 4) fail('请选择不超过64MiB的DOC原文件', 413)
    const sourceBytes = Buffer.from(input.contentBase64, 'base64')
    if (!sourceBytes.length || sourceBytes.length > MAX_BYTES || sourceBytes.toString('base64') !== input.contentBase64) fail('DOC文件数据无效')
    const sourcePath = writeBlob(sourceBytes, '.doc')
    const workingPath = join(filesDir, randomUUID() + '.docx')
    try {
      const outcome = await documentSkillExecute({ kind: 'legacy', operation: 'convert', args: ['--input', sourcePath, '--output', workingPath] }, {})
      if (outcome.output?.status === 'unsupported') {
        if (outcome.output?.detail?.converter_found === false) {
          fail('本机未检测到可用的 LibreOffice（libreoffice_unavailable）：旧 .doc 需先转换为 DOCX 工作副本才能编辑', 503)
        }
        fail(`.doc 本机转换未成功（libreoffice_convert_failed）：${outcome.output?.reason || '请核对文件是否为有效 .doc'}`, 503)
      }
      if (outcome.isError || outcome.output?.status !== 'ok') {
        fail(`.doc 转换未完成：${outcome.output?.error || outcome.output?.reason || 'legacy convert 未产出工作副本'}`, 502)
      }
      const bytes = readFileSync(workingPath)
      if (bytes.length > MAX_BYTES) fail('转换出的DOCX超过64MiB', 413)
      extractDocxParagraphs(bytes)
      let document
      try {
        document = transaction(() => {
          const created = docs.createDocument({ title: basename(input.filename.replaceAll('\\', '/')), content: plainText(bytes),
            attachment_path: workingPath, case_id: input.caseId || '', kind: '其他' })
          event(created, 0, { status: 'imported', author: '用户' })
          return created
        })
      } catch (error) { unlinkSync(workingPath); throw error }
      recordRendition({ documentId: document.id, revision: document.revision, kind: 'doc-source', status: 'ok',
        pdfPath: sourcePath, engine: outcome.output?.converter || 'legacy-convert' })
      return { ok: true, document, revision: document.revision, source_path: sourcePath, source_kind: 'doc', converted:true }
    } catch (error) {
      try { unlinkSync(sourcePath) } catch { /* 原件已清理时幂等 */ }
      try { unlinkSync(workingPath) } catch { /* 工作副本未产出时幂等 */ }
      throw error
    }
  }
  // P02-W54 A0003/G045：模板复制起草（mike replicate_document 控制流适配现 docs
  // 版本库）。入参 sourceDocId+revision：先按同请求 revision 读源原字节（PDF/xlsx
  // 按原行为照字节搬，不跑 DOCX 解析）→ writeBlob 新文件 → createDocument（复制
  // 出处记 source_of 与 docx_changes.reason「复制自 sourceDocId@revision」）→
  // 失败 unlink 清理。源 document 任何字段不改；count 1–20，一项失败清理该项、
  // 已成功的保留并报 partial（mike「失败回滚可见记录并报告部分失败」语义）。
  const copyTemplate = input => {
    const sourceId = String(input.sourceDocId ?? input.sourceDocumentId ?? '').trim()
    if (sourceId === '') fail('缺少源文书 id（sourceDocId）')
    const source = documentOf(sourceId)
    const revision = input.revision === undefined || input.revision === null || input.revision === ''
      ? source.revision : Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) fail('复制来源版本无效')
    const count = input.count === undefined ? 1 : Number(input.count)
    if (!Number.isSafeInteger(count) || count < 1 || count > 20) fail('复制数量为 1–20 份（count 上限 20）')
    const sourcePath = attachmentForRevision(source, revision, input.includeRenditions === true)
    const sourceBytes = readFileSync(sourcePath)
    if (sourceBytes.length > MAX_BYTES) fail('原件超过64MiB', 413)
    const sourceExt = (sourcePath.match(/\.(docx|doc|pdf|xlsx|pptx)$/i) || ['.docx'])[0].toLowerCase()
    const base = String(input.filename ?? input.newFilename ?? '').trim().replace(/\.(docx|doc|pdf|xlsx|pptx)$/i, '')
      || `${(source.title || '文书').replace(/\.(docx|doc|pdf|xlsx|pptx)$/i, '')} 副本`
    const provenance = `复制自 ${sourceId}@${revision}`
    const isDocxSource = sourceExt === '.docx'
    const content = isDocxSource ? plainText(sourceBytes) : ''
    const sourceRenditions = input.includeRenditions === true
      ? listRenditions({ documentId: sourceId }).items.filter(row => row.revision === revision && row.status === 'ok' && /\.pdf$/i.test(row.pdf_path))
      : []
    const renditions = {}
    const copyOnce = name => {
      const path = writeBlob(sourceBytes, sourceExt)
      try {
        return transaction(() => {
          const document = docs.createDocument({ title: name, content, attachment_path: path,
            case_id: input.caseId || source.case_id || '', kind: input.kind || source.kind || '其他',
            source_of: provenance })
          event(document, 0, { status: 'copied', reason: provenance, author: '用户' })
          return document
        })
      } catch (error) { unlinkSync(path); throw error }
    }
    const created = [], failed = []
    for (let index = 1; index <= count; index += 1) {
      const name = count === 1 ? `${base}${sourceExt}` : `${base}（${index}）${sourceExt}`
      try {
        const document = copyOnce(name)
        created.push(document)
        if (input.includeRenditions !== true) continue
        renditions[document.id] = sourceRenditions.map(row => {
          let pdfPath
          try {
            const sourcePath = realpathSync(row.pdf_path)
            const roots = [filesDir, docs.exportRoot()].filter(existsSync).map(root => realpathSync(root) + sep)
            if (!roots.some(root => sourcePath.startsWith(root))) fail('派生件不在受管目录', 403)
            pdfPath = writeBlob(readFileSync(sourcePath), '.pdf')
            recordRendition({ documentId: document.id, revision: document.revision, kind: row.kind, pdfPath, status: 'ok', engine: row.engine })
            return { kind: row.kind, status: 'copied' }
          } catch {
            if (pdfPath) unlinkSync(pdfPath)
            return { kind: row.kind, status: 'rendition_skipped' }
          }
        })
      } catch (error) { failed.push({ filename: name, error: error instanceof Error ? error.message : String(error) }) }
    }
    if (!created.length && failed.length) fail(`复制未完成：${failed[0].error}`)
    return { ok: true, source: { documentId: sourceId, revision }, count: created.length,
      partial: failed.length > 0, documents: created, failed, ...(input.includeRenditions === true ? { renditions } : {}) }
  }
  // P02-W01：import 实现提取为具名函数——registerGenerated 与人工导入共用同一
  // 私有写入路径（对象字面量内 `import(...)` 会被解析成动态 import 语法，无法
  // 按方法名自引用）。
  const importDocument = async input => {
    // P02-W54：copy-template 复用现 import 事务面——带 sourceDocId 即分流（清单接口
    // /documents/copy-template 同走这里）。
    if (input.sourceDocId !== undefined || input.sourceDocumentId !== undefined) return copyTemplate(input)
    const declared = typeof input.filename === 'string' ? officeFormatOf(input.filename) : ''
    if (!declared) fail('请选择 DOCX、DOC、XLSX 或 PPTX 文件')
    if (declared === 'doc') return importLegacyDoc(input)
    // P09-W05 A0100：xlsx/pptx 走同一 docs 二进制 CAS——各自容器校验、各自 plainText
    // 提取（不复用 DOCX 段落提取），bytes 不被误标/误存成 .docx；XLSX/PPTX 不被
    // docx_read/docx_edit 当 Word 打开。
    const format = declared
    const bytes = validateByFormat(decodeBase64(input.contentBase64, format.toUpperCase()), format)
    const path = writeBlob(bytes, '.' + format)
    try {
      return transaction(() => {
        // P02-W54 A0036：生成 DOCX 产物入库可显式登记 deliverable 角色/生成来源/批关联
        // （不传时维持原 manual 导入语义，老数据不自动当任何证据角色）。
        const document = docs.createDocument({ title: basename(input.filename.replaceAll('\\', '/')), content: plainTextFor(bytes, format),
          attachment_path: path, case_id: input.caseId || '', kind: '其他',
          artifact_role: input.artifactRole, source_of: input.sourceOf, deliverable_batch: input.deliverableBatch })
        event(document, 0, { status: 'imported', author: '用户' })
        return { ok: true, document, revision: document.revision }
      })
    } catch (error) { unlinkSync(path); throw error }
  }
  // P10-W08：脱敏副本读写面——cleanCopy 只用现 docx CAS 读源版本字节；应用成功
  // 才写新 blob 并登记为独立 deliverable 文书（源文书字节与版本永不经此路径写入）。
  const redactDeps = {
    async readRevision(input) {
      const document = documentOf(input.docId ?? input.documentId)
      assertDocxFormat(document, 'docx_redact')
      const current = document.revision
      const expected = input.expectedRevision === undefined || input.expectedRevision === null || input.expectedRevision === ''
        ? (input.revision === undefined || input.revision === null || input.revision === '' ? current : Number(input.revision))
        : Number(input.expectedRevision)
      if (!Number.isSafeInteger(expected) || expected !== current) {
        fail('文书已有新版本，请重新读取后再生成脱敏副本', 409)
      }
      const revision = input.revision === undefined || input.revision === null || input.revision === '' ? current : Number(input.revision)
      if (!Number.isSafeInteger(revision) || revision < 1) fail('脱敏源版本无效')
      if (revision !== current) fail('脱敏只能基于当前版本生成副本，请重新读取当前版本', 409)
      return { bytes: readBytes(document, revision), revision, documentId: document.id, title: document.title, caseId: document.case_id || '' }
    },
    async registerCopy({ bytes, source }) {
      const path = writeBlob(bytes, '.docx')
      try {
        return transaction(() => {
          const stem = String(source.title || '文书').replace(/\.docx$/i, '')
          const document = docs.createDocument({
            title: `${stem}（脱敏副本）.docx`,
            content: plainTextFor(bytes, 'docx'),
            attachment_path: path,
            case_id: source.caseId || '',
            kind: '其他',
            artifact_role: 'deliverable',
            source_of: `redact:${source.documentId}@r${source.revision}`,
          })
          event(document, 0, { status: 'imported', author: '脱敏副本', reason: `redact:${source.documentId}@r${source.revision}` })
          return { documentId: document.id, revision: document.revision, title: document.title }
        })
      } catch (error) { try { unlinkSync(path) } catch { /* 幂等 */ } throw error }
    },
  }
  /* ── P07-W14（A0962）：文书要素与要素-证据关联（docs 同库两附属表 doc_elements /
   * doc_element_sources）。行为素材来源 juscite-文书规则-261205-v0.3.24（无许可文件）
   * 的 document-elements.ts / element-evidence.ts；按现 docs 版本库重写：
   * element_id 稳定（不以显示顺序做身份）、同事务更新要素与所选证据、换版标待复核
   * 不悄悄沿用 isConfirmed、删除要素才级联删其引用、跨 case 证据拒绝、模型摘录
   * 永不自动勾确认、原要素保留旧 revision 供追溯。 ── */
  db.exec(`CREATE TABLE IF NOT EXISTS doc_elements (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, element_id TEXT NOT NULL,
    element_key TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL, origin_revision INTEGER NOT NULL,
    section TEXT NOT NULL DEFAULT '', target_id TEXT NOT NULL DEFAULT '',
    value TEXT NOT NULL DEFAULT '', ai_excerpt TEXT NOT NULL DEFAULT '',
    classification TEXT NOT NULL DEFAULT '', confirmed INTEGER NOT NULL DEFAULT 0,
    confirmed_by TEXT NOT NULL DEFAULT '', confirmed_at TEXT NOT NULL DEFAULT '',
    needs_review INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_elements_document_element ON doc_elements(document_id, element_id);
    CREATE TABLE IF NOT EXISTS doc_element_sources (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, element_id TEXT NOT NULL,
    ev_id TEXT NOT NULL DEFAULT '', fid TEXT NOT NULL DEFAULT '', case_id TEXT NOT NULL DEFAULT '',
    page INTEGER, block_id TEXT NOT NULL DEFAULT '', purpose TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '', source_type TEXT NOT NULL DEFAULT '',
    confirmed_by TEXT NOT NULL DEFAULT '', confirmed_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_doc_element_sources_element ON doc_element_sources(document_id, element_id);`)
  const elementError = (code, message, status = 400) =>
    Object.assign(new Error(message), { code, reasonCode: code, docsStatus: status })
  const elementSourceView = row => ({
    id: row.id, elementId: row.element_id, evId: row.ev_id, fid: row.fid, caseId: row.case_id,
    page: row.page === null || row.page === undefined ? null : Number(row.page), blockId: row.block_id,
    purpose: row.purpose, excerpt: row.excerpt, sourceType: row.source_type,
    confirmedBy: row.confirmed_by || '', confirmedAt: row.confirmed_at || '',
    createdAt: row.created_at, updatedAt: row.updated_at,
  })
  const elementView = (row, sources) => ({
    id: row.element_id, documentId: row.document_id, elementKey: row.element_key,
    revision: Number(row.revision), originRevision: Number(row.origin_revision),
    section: row.section, targetId: row.target_id, value: row.value, aiExcerpt: row.ai_excerpt,
    classification: row.classification, confirmed: row.confirmed === 1,
    confirmedBy: row.confirmed_by || '', confirmedAt: row.confirmed_at || '',
    needsReview: row.needs_review === 1, stale: Number(row.revision) !== undefined && row.needs_review === 1,
    sources: sources.map(elementSourceView), sourceCount: sources.length,
    createdAt: row.created_at, updatedAt: row.updated_at,
  })
  const elementSourcesOf = (documentId, elementId) =>
    db.prepare('SELECT * FROM doc_element_sources WHERE document_id=? AND element_id=? ORDER BY created_at, id').all(documentId, elementId)
  /** 原件换版：旧 revision 的要素标待复核并不沿用 isConfirmed（confirmed 清零，确认历史保留）。 */
  const markStaleElements = document => {
    db.prepare('UPDATE doc_elements SET needs_review=1, confirmed=0, updated_at=? WHERE document_id=? AND revision<>? AND (needs_review=0 OR confirmed=1)')
      .run(new Date().toISOString(), document.id, document.revision)
  }
  const listElements = (input = {}) => {
    const document = documentOf(input.documentId ?? input.document_id)
    const requested = input.revision === undefined || input.revision === null || input.revision === ''
      ? Number(document.revision) : Number(input.revision)
    if (!Number.isSafeInteger(requested) || requested < 1) throw elementError('element_revision_not_found', '要素读取版本无效', 404)
    if (requested === Number(document.revision)) markStaleElements(document)
    else if (!db.prepare('SELECT revision FROM doc_versions WHERE document_id=? AND revision=?').get(document.id, requested)) {
      throw elementError('element_revision_not_found', `该文书不存在版本 r${requested}`, 404)
    }
    const rows = db.prepare('SELECT * FROM doc_elements WHERE document_id=? ORDER BY origin_revision, created_at, id').all(document.id)
      .filter(row => requested === Number(document.revision) ? true : Number(row.origin_revision) <= requested)
    return {
      ok: true, documentId: document.id, revision: requested, currentRevision: Number(document.revision),
      staleCount: rows.filter(row => row.needs_review === 1 && Number(row.revision) !== Number(document.revision)).length,
      items: rows.map(row => elementView(row, elementSourcesOf(document.id, row.element_id))),
    }
  }
  const upsertElement = (input = {}) => {
    const document = documentOf(input.documentId ?? input.document_id)
    const expectedRevision = input.expectedRevision ?? input.expected_revision
    if (expectedRevision !== undefined && expectedRevision !== null && expectedRevision !== '') {
      if (Number(expectedRevision) !== Number(document.revision)) {
        throw elementError('element_revision_conflict', `要素版本冲突：预期 r${expectedRevision}，当前 r${document.revision}；未写入`, 409)
      }
    }
    const revision = Number(document.revision)
    const explicitId = String(input.elementId ?? input.element_id ?? '').trim()
    const elementKey = String(input.elementKey ?? input.element_key ?? '').trim()
    let existing = explicitId ? db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_id=?').get(document.id, explicitId) : undefined
    if (!existing && !explicitId && elementKey !== '') {
      existing = db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_key=? ORDER BY created_at, id LIMIT 1').get(document.id, elementKey)
    }
    const elementId = existing ? existing.element_id : (explicitId || `el-${randomUUID()}`)
    if (existing && existing.element_key !== '' && elementKey !== '' && existing.element_key !== elementKey && explicitId) {
      // 显式 elementId 可改 elementKey，但同一文书内不得撞另一要素。
      const clash = db.prepare('SELECT element_id FROM doc_elements WHERE document_id=? AND element_key=? AND element_id<>?').get(document.id, elementKey, elementId)
      if (clash) throw elementError('element_key_conflict', `要素键 ${elementKey} 已属于另一要素 ${clash.element_id}`, 409)
    }
    const value = input.value === undefined ? (existing ? existing.value : '') : String(input.value ?? '')
    const aiExcerpt = input.aiExcerpt === undefined && input.ai_excerpt === undefined
      ? (existing ? existing.ai_excerpt : '') : String(input.aiExcerpt ?? input.ai_excerpt ?? '')
    const classification = input.classification === undefined ? (existing ? existing.classification : '') : String(input.classification ?? '')
    const section = input.section === undefined ? (existing ? existing.section : '') : String(input.section ?? '')
    const targetId = input.targetId === undefined && input.target_id === undefined
      ? (existing ? existing.target_id : '') : String(input.targetId ?? input.target_id ?? '')
    const confirmedBy = String(input.confirmedBy ?? input.confirmed_by ?? '').trim()
    const wantsConfirm = input.confirmed === true || input.isConfirmed === true
    const wantsUnconfirm = input.confirmed === false || input.isConfirmed === false
    if (wantsConfirm && confirmedBy === '') {
      throw elementError('element_confirmation_actor_required', '确认要素需要律师 confirmedBy；模型摘录不自动勾确认', 400)
    }
    const now = new Date().toISOString()
    let confirmed = existing ? Number(existing.confirmed) : 0
    let confirmedAt = existing ? existing.confirmed_at : ''
    let confirmedByStore = existing ? existing.confirmed_by : ''
    if (wantsConfirm) { confirmed = 1; confirmedAt = now; confirmedByStore = confirmedBy }
    else if (wantsUnconfirm) { confirmed = 0; confirmedAt = ''; confirmedByStore = '' }
    const sourceRows = Array.isArray(input.sources) ? input.sources : null
    for (const item of sourceRows ?? []) {
      if (!item || typeof item !== 'object') throw elementError('element_source_invalid', '证据来源项须为对象', 400)
      const caseId = String(item.caseId ?? item.case_id ?? '').trim()
      if (document.case_id && caseId !== '' && caseId !== document.case_id) {
        throw elementError('element_evidence_case_mismatch',
          `证据 ${String(item.evId ?? item.ev_id ?? item.fid ?? '')} 属于案件 ${caseId}，与文书案件 ${document.case_id} 不一致：拒绝跨案关联`, 403)
      }
      if (item.page !== undefined && item.page !== null && item.page !== '' && (!Number.isSafeInteger(Number(item.page)) || Number(item.page) < 1)) {
        throw elementError('element_source_invalid', '证据来源页码须为 1 起整数', 400)
      }
    }
    db.exec('SAVEPOINT doc_elements_write')
    try {
      if (existing) {
        db.prepare(`UPDATE doc_elements SET element_key=?, revision=?, section=?, target_id=?, value=?, ai_excerpt=?,
          classification=?, confirmed=?, confirmed_by=?, confirmed_at=?, needs_review=0, updated_at=?
          WHERE document_id=? AND element_id=?`).run(
          elementKey || existing.element_key, revision, section, targetId, value, aiExcerpt, classification,
          confirmed, confirmedByStore, confirmedAt, now, document.id, elementId)
      } else {
        db.prepare(`INSERT INTO doc_elements
          (id, document_id, element_id, element_key, revision, origin_revision, section, target_id, value, ai_excerpt,
           classification, confirmed, confirmed_by, confirmed_at, needs_review, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`).run(
          `dspe-${randomUUID()}`, document.id, elementId, elementKey, revision, revision, section, targetId,
          value, aiExcerpt, classification, confirmed, confirmedByStore, confirmedAt, now, now)
      }
      const kept = new Set()
      for (const item of sourceRows ?? []) {
        const evId = String(item.evId ?? item.ev_id ?? '').trim()
        const fid = String(item.fid ?? '').trim()
        const page = item.page === undefined || item.page === null || item.page === '' ? null : Number(item.page)
        const blockId = String(item.blockId ?? item.block_id ?? '').trim()
        let row
        if (item.id) row = db.prepare('SELECT * FROM doc_element_sources WHERE document_id=? AND element_id=? AND id=?').get(document.id, elementId, String(item.id))
        if (!row) {
          row = db.prepare(`SELECT * FROM doc_element_sources WHERE document_id=? AND element_id=?
            AND ev_id=? AND fid=? AND block_id=? AND COALESCE(page,-1)=COALESCE(?,-1) ORDER BY created_at, id LIMIT 1`)
            .get(document.id, elementId, evId, fid, blockId, page)
        }
        const itemConfirmedBy = String(item.confirmedBy ?? item.confirmed_by ?? '').trim()
        if (row) {
          const next = {
            ev_id: evId || row.ev_id, fid: fid || row.fid,
            case_id: String(item.caseId ?? item.case_id ?? '').trim() || row.case_id,
            page: page === null ? row.page : page, block_id: blockId || row.block_id,
            purpose: item.purpose === undefined ? row.purpose : String(item.purpose ?? ''),
            excerpt: (item.excerpt ?? item.content) === undefined ? row.excerpt : String(item.excerpt ?? item.content ?? ''),
            source_type: (item.sourceType ?? item.source_type) === undefined ? row.source_type : String(item.sourceType ?? item.source_type ?? ''),
            confirmed_by: itemConfirmedBy || row.confirmed_by,
            confirmed_at: itemConfirmedBy ? now : row.confirmed_at,
          }
          db.prepare(`UPDATE doc_element_sources SET ev_id=?, fid=?, case_id=?, page=?, block_id=?, purpose=?, excerpt=?,
            source_type=?, confirmed_by=?, confirmed_at=?, updated_at=? WHERE id=?`).run(
            next.ev_id, next.fid, next.case_id, next.page, next.block_id, next.purpose, next.excerpt,
            next.source_type, next.confirmed_by, next.confirmed_at, now, row.id)
          kept.add(row.id)
        } else {
          const sourceId = `dels-${randomUUID()}`
          db.prepare(`INSERT INTO doc_element_sources
            (id, document_id, element_id, ev_id, fid, case_id, page, block_id, purpose, excerpt, source_type,
             confirmed_by, confirmed_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
            sourceId, document.id, elementId, evId, fid, String(item.caseId ?? item.case_id ?? '').trim(), page, blockId,
            String(item.purpose ?? ''), String(item.excerpt ?? item.content ?? ''), String(item.sourceType ?? item.source_type ?? ''),
            itemConfirmedBy, itemConfirmedBy ? now : '', now, now)
          kept.add(sourceId)
        }
      }
      if (input.replaceSources === true) {
        for (const row of elementSourcesOf(document.id, elementId)) {
          if (!kept.has(row.id)) db.prepare('DELETE FROM doc_element_sources WHERE id=?').run(row.id)
        }
      }
      db.exec('RELEASE doc_elements_write')
    } catch (error) {
      try { db.exec('ROLLBACK TO doc_elements_write') } catch { /* 幂等 */ }
      try { db.exec('RELEASE doc_elements_write') } catch { /* 幂等 */ }
      throw error
    }
    const row = db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_id=?').get(document.id, elementId)
    return { ok: true, element: elementView(row, elementSourcesOf(document.id, elementId)) }
  }
  const deleteElement = (input = {}) => {
    const document = documentOf(input.documentId ?? input.document_id)
    const expectedRevision = input.expectedRevision ?? input.expected_revision
    if (expectedRevision !== undefined && expectedRevision !== null && expectedRevision !== ''
      && Number(expectedRevision) !== Number(document.revision)) {
      throw elementError('element_revision_conflict', `要素版本冲突：预期 r${expectedRevision}，当前 r${document.revision}；未删除`, 409)
    }
    const elementId = String(input.elementId ?? input.element_id ?? '').trim()
    const row = db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_id=?').get(document.id, elementId)
    if (!row) throw elementError('element_not_found', `要素 ${elementId} 不存在`, 404)
    db.exec('SAVEPOINT doc_elements_delete')
    try {
      const removed = db.prepare('DELETE FROM doc_element_sources WHERE document_id=? AND element_id=?').run(document.id, elementId).changes
      db.prepare('DELETE FROM doc_elements WHERE document_id=? AND element_id=?').run(document.id, elementId)
      db.exec('RELEASE doc_elements_delete')
      return { ok: true, deleted: true, elementId, deletedSources: Number(removed) }
    } catch (error) {
      try { db.exec('ROLLBACK TO doc_elements_delete') } catch { /* 幂等 */ }
      try { db.exec('RELEASE doc_elements_delete') } catch { /* 幂等 */ }
      throw error
    }
  }
  // P12-W22（A0041）：文档跨案转移（move）与复制（copy，reviewAnchor assign-or-copy + mike copyFiles 控制流）。
  const transferDocument = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '').trim()
    const targetCaseId = String(input?.targetCaseId ?? input?.target_case_id ?? '').trim()
    const mode = String(input?.mode || 'move').trim().toLowerCase()
    const reason = String(input?.reason || '').trim()
    if (!documentId) fail('缺少文书 ID（documentId）', 400)
    if (!targetCaseId) fail('缺少目标事项 ID（targetCaseId）', 400)
    if (!['move', 'copy'].includes(mode)) fail(`不支持的转移模式: ${mode}（仅支持 move / copy）`, 400)
    const source = documentOf(documentId)
    if (mode === 'move') {
      if (input?.expectedRevision !== undefined && input?.expectedRevision !== null && Number(input.expectedRevision) !== Number(source.revision)) {
        const err = new Error(`文书已有新版本（预期 r${input.expectedRevision}，当前 r${source.revision}），请重新读取后再移入事项`)
        err.docsStatus = 409; err.code = 'revision_conflict'; throw err
      }
      if (source.case_id && source.case_id !== targetCaseId) {
        const err = new Error(`文书 ${source.id} 已绑定另一事项（${source.case_id}），请使用 copy 模式复制到新事项`)
        err.docsStatus = 409; err.code = 'doc_bound_to_other_case'; throw err
      }
      if (source.case_id === targetCaseId) {
        return { ok: true, mode: 'move', moved: false, documentId: source.id, document: source, targetCaseId }
      }
      return transaction(() => {
        const fresh = documentOf(documentId)
        if (input?.expectedRevision !== undefined && input?.expectedRevision !== null && Number(input.expectedRevision) !== Number(fresh.revision)) {
          const err = new Error('文书版本冲突'); err.docsStatus = 409; err.code = 'revision_conflict'; throw err
        }
        if (fresh.case_id && fresh.case_id !== targetCaseId) {
          const err = new Error(`文书 ${fresh.id} 已绑定另一事项（${fresh.case_id}）`); err.docsStatus = 409; err.code = 'doc_bound_to_other_case'; throw err
        }
        db.prepare('UPDATE documents SET case_id=?, updated_at=? WHERE id=?').run(targetCaseId, new Date().toISOString(), fresh.id)
        event(fresh, fresh.revision, { status: 'moved', reason: reason || `移入事项 ${targetCaseId}`, author: String(input?.author || '用户') })
        const updated = documentOf(fresh.id)
        return { ok: true, mode: 'move', moved: true, documentId: updated.id, revision: updated.revision, targetCaseId, document: updated }
      })
    }
    const revision = input?.revision === undefined || input?.revision === null || input?.revision === ''
      ? source.revision : Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) fail('复制来源版本无效', 400)
    const srcPath = attachmentForRevision(source, revision, false)
    const srcBytes = readFileSync(srcPath)
    if (srcBytes.length > MAX_BYTES) fail('原件超过64MiB', 413)
    const srcExt = (srcPath.match(/\.(docx|doc|pdf|xlsx|pptx)$/i) || ['.docx'])[0].toLowerCase()
    const content = srcExt === '.docx' ? plainText(srcBytes) : ''
    const tempBlobs = []
    let newPdfPath = null
    let pdfRenditions = []
    try {
      const mainBlob = writeBlob(srcBytes, srcExt)
      tempBlobs.push(mainBlob)
      if (input?.simulateFailureAfterBlob === true) {
        const err = new Error('模拟复制中途失败（断电/写盘异常）')
        err.docsStatus = 500; err.code = 'transfer_copy_simulated_failure'; throw err
      }
      pdfRenditions = listRenditions({ documentId: source.id }).items
        .filter(row => row.revision === revision && row.status === 'ok' && row.pdf_path && existsSync(row.pdf_path))
      if (pdfRenditions.length > 0) {
        const r = pdfRenditions[0]
        const pBytes = readFileSync(r.pdf_path)
        newPdfPath = writeBlob(pBytes, '.pdf')
        tempBlobs.push(newPdfPath)
      }
      return transaction(() => {
        const provenance = `复制自 ${source.id}@${revision}`
        const copyTitle = String(input?.title || '').trim() || source.title
        const copied = docs.createDocument({
          title: copyTitle,
          content,
          attachment_path: mainBlob,
          case_id: targetCaseId,
          kind: input?.kind || source.kind || '其他',
          artifact_role: source.artifact_role,
          source_of: provenance,
        })
        db.prepare('UPDATE documents SET source_document=?, source_revision=? WHERE id=?').run(source.id, revision, copied.id)
        if (newPdfPath) {
          recordRendition({ documentId: copied.id, revision: copied.revision, kind: 'pdf', pdfPath: newPdfPath, status: 'ok', engine: pdfRenditions[0].engine || 'copied' })
        }
        event(copied, 0, { status: 'copied', reason: reason || provenance, author: String(input?.author || '用户') })
        const hydrated = documentOf(copied.id)
        return {
          ok: true,
          mode: 'copy',
          documentId: hydrated.id,
          revision: hydrated.revision,
          source_document: source.id,
          source_revision: revision,
          sourceDocumentId: source.id,
          sourceRevision: revision,
          targetCaseId,
          pdfRenditionCopied: Boolean(newPdfPath),
          document: hydrated,
        }
      })
    } catch (error) {
      for (const p of tempBlobs) { try { if (existsSync(p)) unlinkSync(p) } catch { /* ignore cleanup error */ } }
      throw error
    }
  }
  return {
    transferDocument,
    redactPreview(input = {}) {
      return cleanCopy({ ...(input ?? {}), preview: true }, redactDeps)
    },
    redactApply(input = {}) {
      return cleanCopy({ ...(input ?? {}), preview: false }, redactDeps)
    },
    listElements,
    upsertElement,
    deleteElement,
    attachmentForRevision,
    filesDir,
    // P03-W06（A1000/A0963）：文书→宿主生成的 runtime 线程绑定与分段投影读面。
    bindThread,
    threadOf,
    sections(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      assertDocxFormat(document, 'docx_sections')
      const revision = input.revision === undefined || input.revision === null || input.revision === ''
        ? document.revision : Number(input.revision)
      if (!Number.isSafeInteger(revision) || revision < 1) fail('分段投影版本无效')
      const bytes = readBytes(document, revision)
      const rows = projectSections(document.id, revision, bytes, revision === document.revision)
      return { ok: true, documentId: document.id, document_id: document.id, revision,
        baseRevision: revision, contentComplete: true,
        note: '分段为原件段落投影（anchor=段落 index+revision）；原件 DOCX 仍为 canonical，不转 Markdown 主稿',
        sections: rows.map(row => ({ ...row, anchor: { ...row.anchor, revision } })) }
    },
    sectionTarget(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const seq = Number(input.seq)
      if (!Number.isSafeInteger(seq) || seq < 0) fail('需要有效的段序号（seq）')
      if (input.expectedRevision !== undefined && Number(input.expectedRevision) !== document.revision) {
        fail('分段基线已过期：文书已有新版本，请重新读取分段后再定位或应用', 409)
      }
      const bytes = readBytes(document)
      let rows = db.prepare('SELECT * FROM docx_sections WHERE document_id=? ORDER BY seq').all(document.id)
        .map(row => ({ seq: row.seq, kind: row.kind, title: row.title, ...JSON.parse(row.anchor_json || '{}') }))
      if (!rows.length || rows.some(row => row.revision !== document.revision)) {
        rows = projectSections(document.id, document.revision, bytes)
      }
      const found = rows.find(row => row.seq === seq)
      if (!found) fail('分段序号不存在，请重新读取分段投影', 404)
      const paragraphs = extractDocxParagraphs(bytes)
      const slice = paragraphs.slice(found.paragraphIndex, found.endParagraphIndex + 1)
      const bodyOffset = slice.findIndex(paragraph => paragraph?.type !== 'heading' && String(paragraph?.text ?? '').trim())
      const quoteOffset = bodyOffset >= 0 ? bodyOffset : 0
      const quote = String(slice[quoteOffset]?.text ?? '')
      const quoteParagraphIndex = found.paragraphIndex + quoteOffset
      return { ok: true, documentId: document.id, revision: document.revision,
        seq: found.seq, kind: found.kind, title: found.title,
        baseRevision: document.revision,
        anchor: { paragraphIndex: found.paragraphIndex, endParagraphIndex: found.endParagraphIndex, revision: document.revision },
        quote, text: slice.map(paragraph => String(paragraph?.text ?? '')).join('\n'),
        target: { documentId: document.id, revision: document.revision, paragraphIndex: quoteParagraphIndex,
          sectionParagraphIndex: found.paragraphIndex,
          expectedRevision: document.revision, mode: 'docx_edit', note: '改章节走原件目标（docx_edit find/context），不做 Markdown 替换' } }
    },
    lockDocument,
    unlockDocument,
    lockState,
    lockHistory,
    copyTemplate,
    import: importDocument,
    // P02-W01（fixed_contract.document_registration）：批量生成产物登记面——复用
    // 现 import 的 decode/writeBlob/createDocument/event 私有写入路径（人工导入
    // 与生成共用同一链），按 A0036 写 artifact_role='deliverable' 及生成出处
    // （derived_from：模板引用+批次+行，落 source_of/deliverable_batch 同一文书），
    // 不进旧 shelf 表；模板原件字节从不被覆盖。
    registerGenerated(input) {
      return importDocument({
        filename: input.filename,
        contentBase64: input.contentBase64,
        caseId: input.caseId || '',
        artifactRole: 'deliverable',
        sourceOf: input.sourceOf || '',
        deliverableBatch: input.deliverableBatch || '',
      })
    },
    open(input) {
      const document = documentOf(input.documentId)
      const revision = input.revision === undefined ? document.revision : Number(input.revision)
      const bytes = readBytes(document, input.revision)
      const format = docFormatOfDocument(document)
      // P02-W54 A0875：open 带同请求 revision 的版本化下载名——历史版本用
      // doc_versions.title，不把当前 title 套到旧 bytes；未暗建任何新 revision。
      const requestedRevision = input.revision === undefined ? document.revision : Number(input.revision)
      const versionTitle = requestedRevision !== document.revision
        ? (db.prepare('SELECT title FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1')
          .get(document.id, requestedRevision)?.title ?? '') : ''
      return { ok: true, document, documentId: document.id, revision, contentBase64: bytes.toString('base64'),
        mimeType: OFFICE_MIME[format] || MIME, format,
        filename: resolveDownloadFilename({ ...document, title: versionTitle || document.title }, requestedRevision) }
    },
    derivative(documentId,revision,bytes){
      if(documentOf(documentId).revision!==revision)fail('文书版本已更新',409)
      const pdfPath=writeBlob(bytes,'.pdf')
      try{return recordRendition({documentId,revision,kind:'pdf-lo',pdfPath,status:'ok',engine:'libreoffice'})}
      catch(error){unlinkSync(pdfPath);throw error}
    },
    recordRendition,
    listRenditions,
    // P03-W04（G012）：tracked-change 详情枚举读面——extractTrackedChangeDetails
    // 的 {id,kind,author,date,text} 列表（document.xml 顺序；页眉/页脚修订不在
    // body 枚举内；缺日期为 null 不伪造）。author 按作者、kinds=ins,del 按类型过滤。
    async trackedChanges(input) {
      const document = documentOf(input.document_id ?? input.documentId)
      assertDocxFormat(document, 'docx_tracked_changes')
      const bytes = readBytes(document, input.revision)
      const kinds = String(input.kinds || '').split(',').filter(kind => ['ins', 'del'].includes(kind))
      const items = await extractTrackedChangeDetails(bytes, { author: input.author || undefined, kinds: kinds.length ? kinds : undefined })
      return { ok: true, document_id: document.id, revision: document.revision,
        scope: 'word/document.xml（页眉/页脚修订不在 body 枚举内）', items }
    },
    // P03-W04（A0039/A0120/A0130）：read 改 async——返回体在原广义读取
    // （paragraphs/text，保留不动）之上追加三面：
    //   trackedChangeIds      word/document.xml 的 w:id 有序诊断清单（A0039；
    //                         页眉/页脚修订不在 body 枚举内）；
    //   editableCoordinates   accepted-view 段文本（A0120；docx_edit 的
    //                         find/anchor 即此坐标空间）；
    //   editScope             supported 边界说明（A0130）：超链接/域/图片等
    //                         不可定向写的对象照常读取，写入逐项具名拒绝；
    //                         sections 投影字段名留给 P03-W06，本包不占名。
    async read(input, exec = {}) {
      const document = documentOf(input.document_id ?? input.documentId)
      assertDocxFormat(document, 'docx_read')
      const source = original(document, input.revision, exec)
      source.scope ??= Promise.all([extractTrackedChangeIds(source.bytes), readDocxParagraphTexts(source.bytes)])
      let trackedChangeIds, editableCoordinates
      try {
        [trackedChangeIds, editableCoordinates] = await source.scope
      } catch (error) {
        const originals = turnOriginals.get(exec.turnSignal)
        if (originals?.get(document.id) === source) originals.delete(document.id)
        throw error
      }
      // P13-W152 A0861：带封闭封套的只读读取——只返回封套选区限定范围（不返回全文），
      // 绑定当前文书/revision；空选区/超预算/跨文书/旧版/残缺代理对由 validateEnvelope 具名拒绝。
      if (input.envelope !== undefined && input.envelope !== null) {
        let checked
        try {
          checked = validateEnvelope(input.envelope, { expectedDocumentId: document.id, currentRevision: source.version })
        } catch (error) {
          error.docsStatus = error?.code === 'editor_context_stale_selection' ? 409 : 400
          throw error
        }
        if (checked.selected_text === null) {
          const error = new Error('封套未附选区，不能限定读取范围')
          error.code = 'editor_context_empty_selection'; error.docsStatus = 400; throw error
        }
        const fullText = source.paragraphs.map(value => String(value?.text ?? '')).join('\n')
        const points = Array.from(fullText)
        const { start, end } = checked.selection_range
        const slice = points.slice(start, end).join('')
        if (slice !== checked.selected_text) {
          const error = new Error('封套选区与当前文书版本内容不一致，拒绝返回错位范围')
          error.code = 'editor_context_selection_mismatch'; error.docsStatus = 409; throw error
        }
        const limitedParagraphs = []
        let offset = 0
        for (const paragraph of source.paragraphs) {
          const text = String(paragraph?.text ?? '')
          const len = Array.from(text).length
          const pStart = offset, pEnd = offset + len
          if (pEnd > start && pStart < end) {
            const localStart = Math.max(0, start - pStart), localEnd = Math.min(len, end - pStart)
            limitedParagraphs.push({ ...paragraph, text: Array.from(text).slice(localStart, localEnd).join('') })
          }
          offset = pEnd + 1
        }
        return { document, documentId: document.id, revision: source.version, paragraphs: limitedParagraphs,
          text: slice, selected_text: slice, selection_range: checked.selection_range, selection_anchor: checked.selection_anchor,
          selectionLimited: true, trackedChangeIds, editableCoordinates: [slice],
          editScope: '封套选区限定读取：仅返回选区范围文本；接受改写仍走 docx_edit 的 expected_revision 与既有修订审阅' }
      }
      return { document, documentId: document.id, revision: source.version, paragraphs: source.paragraphs,
        text: source.paragraphs.map(value => value.text).join('\n'), trackedChangeIds, editableCoordinates,
        ...(input.citation_stories === '1' ? { stories: extractDocxCitationStories(source.bytes) } : {}),
        editScope: '原件正文及表格中的段落（含替换、整段插入/删除与字体修改，皆写原生修订）；应用编辑器提供版式和其他受支持对象编辑；超链接、域、图片等对象不可定向写——此类内容照常读取，写入会逐项具名拒绝，不删读到的内容冒充已齐' }
    },
    save,
    changes(input) {
      const document = documentOf(input.documentId), after = Number(input.after || 0)
      if (!Number.isSafeInteger(after) || after < 0) fail('修改游标无效')
      const rows = db.prepare('SELECT * FROM docx_changes WHERE document_id=? AND seq>? ORDER BY seq LIMIT 200').all(document.id, after)
      return { ok: true, revision: document.revision, items: rows.map(row => ({ id: String(row.seq), document_id: row.document_id,
        base_revision: row.base_revision, revision: row.revision, before: row.before_text, after: row.after_text,
        author: row.author, status: row.status, changeIds: JSON.parse(row.change_ids), reason: row.reason,
        callId: row.call_id, turnId: row.turn_id, contextBefore: row.context_before, contextAfter: row.context_after,
        paragraphIndex: row.paragraph_index, created_at: row.created_at })), cursor: rows.at(-1)?.seq || after }
    },
    ack(input) {
      const document = documentOf(input.documentId)
      if (!['pending', 'applied', 'accepted', 'rejected'].includes(input.status)) fail('修改状态无效')
      if (input.revision !== document.revision) fail('文书已有新版本，请重新核对修订状态', 409)
      const row = db.prepare('SELECT * FROM docx_changes WHERE document_id=? AND seq=?').get(document.id, Number(input.id))
      if (!row) fail('修改记录不存在', 404)
      db.prepare('UPDATE docx_changes SET status=?,change_ids=? WHERE seq=?').run(input.status,
        JSON.stringify(input.changeIds || JSON.parse(row.change_ids)), row.seq)
      // P13-W158（A0245）：决策历史由纯覆盖改双写——原行 status 仍作 current 态读面
      //（现 /docx/changes 读面不变），另追加一行 decision 事件保存接受/拒绝轨迹
      //（原状态→新状态在 reason；不另建修订正文表，docx_changes 现表复用）。
      const decisionSeq = event(document, row.base_revision, {
        author: input.author || '用户', status: 'decision',
        reason: `ack:${row.status}→${input.status}`,
        changeIds: JSON.parse(row.change_ids || '[]').map(String),
      })
      return { ok: true, document, revision: document.revision, decisionEvent: decisionSeq }
    },
    // P13-W158（A0245）：存量版本 digest 一次明确迁移——逐行真实读算旧版原件
    // bytes 落 content_sha256 并标 migrated_at；缺失/超限原件保持 NULL 不谎填
    //（导出清单对未迁移旧版如实标 unverifiable）。幂等可重跑（重算覆盖）。
    backfillContentDigest() {
      const rows = db.prepare("SELECT id, attachment_path FROM doc_versions WHERE attachment_path <> ''").all()
      const migratedAt = new Date().toISOString()
      let digested = 0
      let missing = 0
      for (const row of rows) {
        let bytes = null
        try { bytes = existsSync(row.attachment_path) ? readFileSync(row.attachment_path) : null } catch { bytes = null }
        if (!bytes || !bytes.length || bytes.length > MAX_BYTES) { missing += 1; continue }
        db.prepare('UPDATE doc_versions SET content_sha256=?, migrated_at=? WHERE id=?')
          .run(createHash('sha256').update(bytes).digest('hex'), migratedAt, row.id)
        digested += 1
      }
      return { ok: true, scanned: rows.length, digested, missing, migrated_at: migratedAt }
    },
    // P03-W04（G011/A0121）：docx_edit 走宿主引擎——整体包进 docLock.run(文书ID)，
    // PS03 R2 进程内按文书互斥+expected_revision 锁内校验兜底（第二个并发写入得
    // 具名 409，不同文书互不阻塞）。edits 为判别联合：缺省/find+replace 与
    // insert_paragraph{anchor,position,text,format_like?}/delete_paragraph{anchor}/
    // format{find,context_before,context_after,font} 分别透传 applyDocxEdits；
    // 引擎打不开时模块自回退 legacyApply 只做替换，结构/字体项在 result.errors
    // 逐条具名拒绝（不伪造 replay）。changes 事件带 wIds/paragraphIndex 与
    // exec.turnId/callId（A0121 逻辑 change-set：一回合多次调用同 turn_id 归组，
    // 每次调用各自的实际 revision 不可变）。既有取消检查沿用（apply 之后、save 之前）。
    // P03-W50（A0969）：补丁预览面——preparePatch 只读算预览不写库：与 edit 同一
    // 定位逻辑（applyDocxEdits 纯 bytes→bytes 变换，不落库不升版）算出每条
    // before/after/fidelity 与目标段落，返回 {patchId,documentId,baseRevision,items}。
    // fidelity：引擎路径（replay 非空）= 'exact'（原生修订落在原件）；legacy 回退
    // = 'content_only'（仅文本替换）。patchId 幂等：同输入同 id（patchIdOf）。
    // 确认后的执行仍走现有 edit（工具入参为已批准 patchId+expected_revision，
    // edit 侧校验 patchId 与 edits 绑定；基线过期具名 409）。
    async preparePatch(input) {
      const document = documentOf(input.document_id)
      assertDocxFormat(document, 'docx_edit')
      if (document.revision !== input.expected_revision) fail('文书已有新版本，请先docx_read再修改', 409)
      if (!Array.isArray(input.edits) || !input.edits.length || input.edits.length > 100) fail('请提供1至100条定向修改')
      const bytes = readBytes(document)
      const result = await applyDocxEdits(bytes, await normalizeNumberedEdits(bytes, input.edits), { author: input.author || 'Juscite Agent' })
      const fidelity = result.replay ? 'exact' : 'content_only'
      const paraOfWId = new Map((await extractTrackedChangeDetails(result.bytes)).map(row => [String(row.id), row.paragraphIndex]))
      const items = result.changes.map(change => ({ index: change.index, op: change.op, before: change.deletedText, after: change.insertedText,
        fidelity, wIds: change.wIds, reason: change.reason,
        paragraphIndex: change.paragraphIndex ?? (Array.isArray(change.wIds) ? change.wIds.map(id => paraOfWId.get(String(id))).find(value => value !== undefined) : undefined) ?? null }))
      return { ok: true, patchId: patchIdOf(document.id, input.expected_revision, input.edits),
        documentId: document.id, baseRevision: input.expected_revision, author: input.author || 'Juscite Agent',
        items, errors: result.errors }
    },
    async edit(input, exec = {}) {
      const entry = documentOf(input.document_id)
      assertDocxFormat(entry, 'docx_edit')
      return docLock.run(entry.id, async () => {
        const document = documentOf(input.document_id)
        assertDocxFormat(document, 'docx_edit')
        if (document.revision !== input.expected_revision) fail('文书已有新版本，请先docx_read再修改', 409)
        if (!Array.isArray(input.edits) || !input.edits.length || input.edits.length > 100) fail('请提供1至100条定向修改')
        // P03-W50（A0969）：可选 patchId 绑定——入参带已批准 patchId 时校验它与本次
        // edits 的幂等绑定（同 preparePatch 哈希），预览与执行内容不一致具名拒绝；
        // 基线过期仍走原 409 具名冲突。不传 patchId 行为零变化。
        if (input.patchId !== undefined && input.patchId !== patchIdOf(document.id, input.expected_revision, input.edits)) {
          fail('补丁预览与执行内容不一致：请按批准时的原始修改重新执行', 409)
        }
        input.edits.forEach((value, index) => {
          const where = `第${index + 1}条修改`
          if (!value || typeof value !== 'object') fail(`${where}无效`)
          if (value.type === 'insert_paragraph') {
            if (typeof value.anchor !== 'string' || !value.anchor.trim() || !['before', 'after'].includes(value.position)
              || typeof value.text !== 'string' || !value.text.trim()) fail(`${where} 需要 anchor、position（before/after）与 text`)
          } else if (value.type === 'delete_paragraph') {
            if (typeof value.anchor !== 'string' || !value.anchor.trim()) fail(`${where} 需要 anchor（引用要删除的段落原文）`)
          } else if (value.type === 'format') {
            if (typeof value.find !== 'string' || !value.find || !value.font || typeof value.font !== 'object') fail(`${where} 需要 find 与 font（family/size/bold/italic/underline 至少一项）`)
          } else {
            if (typeof value.find !== 'string' || typeof value.replace !== 'string') fail('每条修改都需要find/replace文本')
          }
        })
        const bytes = original(document, undefined, exec).bytes
        const result = await applyDocxEdits(bytes, await normalizeNumberedEdits(bytes, input.edits), { author: input.author || 'Juscite Agent' })
        if (exec.signal?.aborted) return { ok: true, document, revision: document.revision, status: 'cancelled', changes: [], errors: [] }
        if (!result.changes.length) return { ok: true, document, revision: document.revision, status: 'not_applied', changes: [], errors: result.errors }
        // 引擎路径的 changes 不带 paragraphIndex（只有 legacyApply 路径自带）——按
        // 写回字段的 wrapper 段序回填，保持事件行的段落位置语义（W01 读面不变）。
        const paraOfWId = new Map((await extractTrackedChangeDetails(result.bytes)).map(row => [String(row.id), row.paragraphIndex]))
        const saved = save({ documentId: document.id, expectedRevision: input.expected_revision, contentBase64: result.bytes.toString('base64'),
          note: 'Agent定向修订', changes: result.changes.map(change => ({ before: change.deletedText, after: change.insertedText,
            author: input.author || 'Juscite Agent', status: 'applied',
            changeIds: Array.isArray(change.wIds) && change.wIds.length ? change.wIds : [change.delId, change.insId].filter(Boolean),
            contextBefore: change.contextBefore, contextAfter: change.contextAfter,
            paragraphIndex: change.paragraphIndex ?? (Array.isArray(change.wIds) ? change.wIds.map(id => paraOfWId.get(String(id))).find(value => value !== undefined) : undefined) ?? null,
            reason: change.reason, callId: exec.callId, turnId: exec.turnId })) }, exec)
        return { ...saved, status: result.errors.length ? 'partial' : 'applied', changes: result.changes, errors: result.errors }
      })
    },
    // P03-W04（G012/A0102）：decide 保持 resolveTrackedChange 循环；change_ids
    // 全量一次提交（中途错 ID/旧版本具名 409 时字节未落任何保存，整批拒绝）。
    // 决定经 boundDecision 与保存同 SAVEPOINT 绑定——保存失败原事件与当前版本
    // 均不变，成功后二者共同变化。
    async decide(input) {
      const document = documentOf(input.document_id)
      assertDocxFormat(document, 'docx_decide')
      if (document.revision !== input.expected_revision) fail('文书已有新版本，请重新读取修订', 409)
      if (!['accept', 'reject'].includes(input.action) || !Array.isArray(input.change_ids) || !input.change_ids.length) fail('需要修订编号及accept/reject动作')
      let bytes = readBytes(document)
      for (const id of input.change_ids) {
        const result = await resolveTrackedChange(bytes, [String(id)], input.action)
        if (!result.found) fail('修订已不存在，请重新读取后核对', 409)
        bytes = result.bytes
      }
      return save({ documentId: document.id, expectedRevision: input.expected_revision, contentBase64: bytes.toString('base64'),
        note: input.action === 'accept' ? '接受修订' : '拒绝修订',
        boundDecision: { ids: input.change_ids, action: input.action },
        changes: [{ status: input.action === 'accept' ? 'accepted' : 'rejected', author: '用户', changeIds: input.change_ids, reason: input.action === 'accept' ? '接受修订' : '拒绝修订' }] })
    },
  }
}

// P02-W54 A0875：版本化下载文件名（mike documentVersions.ts:122-133
// downloadFilenameForVersion 纯格式函数类型擦除后就近改写；综合 A0036 显式
// display_name 优先语义与未保存稿标识，不新增持久 display_name 状态）。
//   versionedFilename        纯格式：已保存版「原名 [Edited V<revision>].docx」；
//                            显式本次显示名原样优先；revision 无效（未保存 buffer）
//                            名标「（未保存）」，不暗建新 revision。
//   resolveDownloadFilename  在前者之上做落盘名清洗：显式名走现 safeExportName
//                            （缺后缀补 .docx、禁路径分隔/保留名、限长），派生名同清洗。
export function versionedFilename(document, revision, displayTitle) {
  const explicit = typeof displayTitle === 'string' ? displayTitle.trim() : ''
  if (explicit !== '') return explicit
  // P09-W05 A0100：xlsx/pptx 保留原扩展名（不把导出 bytes 标成 .docx）
  const rawExt = (String(document?.attachment_path || document?.title || '').toLowerCase()
    .match(/\.(xlsx|pptx|docx|doc|pdf)$/) || ['.docx'])[0]
  const ext = rawExt === '.xlsx' ? '.xlsx' : rawExt === '.pptx' ? '.pptx' : '.docx'
  const stem = String(document?.title ?? '').trim().replace(/\.(docx|doc|pdf|xlsx|pptx)$/i, '') || '文书'
  const rev = Number(revision)
  if (!Number.isSafeInteger(rev) || rev < 1) return `${stem}（未保存）${ext}`
  // 版本 1 恒为导入技术储备原型（mike edited=false 语义）：不带 Edited 标记。
  if (rev === 1) return `${stem}${ext}`
  return `${stem} [Edited V${rev}]${ext}`
}

export function resolveDownloadFilename(document, revision, displayTitle) {
  const rawExt = (String(document?.attachment_path || document?.title || '').toLowerCase()
    .match(/\.(xlsx|pptx|docx|doc|pdf)$/) || ['.docx'])[0]
  const ext = rawExt === '.xlsx' ? 'xlsx' : rawExt === '.pptx' ? 'pptx' : 'docx'
  const explicit = typeof displayTitle === 'string' ? displayTitle.trim() : ''
  if (explicit !== '') {
    const suffix = `.${ext}`
    const base = explicit.toLowerCase().endsWith(suffix) ? explicit.slice(0, -suffix.length) : explicit
    return safeExportName(base, String(document?.title ?? '') || '文书', ext)
  }
  const versioned = versionedFilename(document, revision)
  const suffix = `.${ext}`
  const base = versioned.toLowerCase().endsWith(suffix) ? versioned.slice(0, -suffix.length) : versioned
  return safeExportName(base, String(document?.title ?? '') || '文书', ext)
}

export function mountDocx(ctx, options) {
  const service = createDocxService(options), { apiRoute, json, defineTool } = options
  const input = request => Object.fromEntries(new URL(request.url).searchParams)
  // P01-W12：import 改 async（.doc 工作副本转换），路由面随 /docx/decide 同款加 await。
  apiRoute('/docx/import', ['POST'], async request => json(await service.import(await request.json())))
  apiRoute('/docx/open', ['GET'], async request => json(service.open(input(request))))
  apiRoute('/docx/read', ['GET'], async request => {
    const query = input(request)
    const { document, revision, text, stories } = await service.read({ ...query, document_id: query.documentId ?? query.document_id }, { signal: request.signal })
    return json({ document_id: document.id, revision, text, ...(stories ? { stories } : {}) })
  })
  apiRoute('/docx/save', ['POST'], async request => json(service.save(await request.json(), { signal: request.signal })))
  apiRoute('/docx/changes', ['GET'], async request => json(service.changes(input(request))))
  apiRoute('/docx/changes/ack', ['POST'], async request => json(service.ack(await request.json())))
  // P13-W158（A0245）：存量版本 digest 一次明确迁移的触发面（缺失原件如实报
  // missing 不谎填；未迁移旧版在导出清单里标 unverifiable）。
  apiRoute('/docx/digests/backfill', ['POST'], async () => json(service.backfillContentDigest()))
  apiRoute('/docx/decide', ['POST'], async request => json(await service.decide(await request.json())))
  // P03-W04（G012）：tracked-change 详情枚举端点——service.trackedChanges 读面
  // 出 {id,kind,author,date,text} 列表（document.xml 顺序；页眉/页脚修订不在 body
  // 枚举内；缺日期为 null 不伪造）。query: document_id/documentId、revision 可选、
  // author 可选（按作者过滤）、kinds=ins,del 可选。
  apiRoute('/docx/tracked-changes', ['GET'], async request => json(await service.trackedChanges(input(request))))
  // P03-W50（A0969）：补丁预览端点——/api/juscite-docs/docx/patch/prepare（拟新增）。
  // service.preparePatch 只读算预览不写库（patchId 幂等）；确认后的执行仍走现有
  // docx_edit（patchId+expected_revision 绑定，基线过期具名 409）。
  apiRoute('/docx/patch/prepare', ['POST'], async request => json(await service.preparePatch(await request.json())))
  // P10-W08（A0063/A0294/G034）：真删脱敏两段式路由——预览按部件计数（不写库），
  // 应用前校验预期 revision 未变（并发变化 409 保留本地）、复扫零残留才登记
  // 独立派生副本；任何残留阻断（redact_residual_blocked）且清暂存、不新增版本/下载。
  const redactErrorBody = (error) => ({
    ok: false, error: error instanceof Error ? error.message : String(error), code: error?.code,
    ...(error?.code ? { reason_code: error.code } : {}),
    ...(error?.trackingPrior !== undefined ? { tracking: { prior: error.trackingPrior, restored: error.trackingRestored === true } } : {}),
  })
  apiRoute('/docx/redact-preview', ['POST'], async request => {
    try { return json(await service.redactPreview((await request.json()) ?? {})) }
    catch (error) {
      if (typeof error?.code === 'string' && error.code.startsWith('redact_')) return json(redactErrorBody(error), Number(error.docsStatus) || 400)
      throw error
    }
  })
  apiRoute('/docx/redact-apply', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    try { return json(await service.redactApply(body)) }
    catch (error) {
      // 残留/未处置修订阻断：返回具名原因与逐部件明细（不含原敏感值，审计只留部件/数量/原因码）。
      if (error?.code === 'redact_residual_blocked') {
        const residual = error.residual ?? {}
        const revisions = error.revisions ?? {}
        return json({
          ok: false, error: error.message, code: error.code,
          reasons: [...new Set([...(error.audit?.reasons ?? []), ...(residual.hits ?? []).map((hit) => hit.reason)])],
          residual: { parts: residual.parts ?? {}, hits: residual.hits ?? [], opaqueParts: residual.opaqueParts ?? [] },
          revisions: { count: revisions.count ?? 0, ins: revisions.ins ?? 0, del: revisions.del ?? 0, moveFrom: revisions.moveFrom ?? 0, moveTo: revisions.moveTo ?? 0, parts: revisions.parts ?? {} },
          audit: error.audit ?? null,
        }, Number(error.docsStatus) || 409)
      }
      if (typeof error?.code === 'string' && error.code.startsWith('redact_')) return json(redactErrorBody(error), Number(error.docsStatus) || 400)
      throw error
    }
  })
  // P03-W06（A0963）：分段投影/原件目标读面——?documentId=&revision= 列分段；
  // 带 seq 时返回该段原件定位（sectionTarget；expectedRevision 过期具名 409）。
  apiRoute('/docx/sections', ['GET'], async request => {
    const query = input(request)
    if (query.seq !== undefined && query.seq !== '') {
      const expectedRevision = query.expectedRevision === undefined || query.expectedRevision === '' ? undefined : Number(query.expectedRevision)
      return json(service.sectionTarget({ ...query, expectedRevision }))
    }
    return json(service.sections(query))
  })
  // P07-W14（A0962）：文书要素与要素-证据关联（docs 同库；expectedRevision CAS）。
  apiRoute('/elements/list', ['GET'], async request => json(service.listElements(input(request))))
  apiRoute('/elements/upsert', ['POST'], async request => json(service.upsertElement(await request.json())))
  apiRoute('/elements/delete', ['POST'], async request => json(service.deleteElement(await request.json())))
  // P12-W22（A0041）：文书跨案转移（move）与复制（copy，201）。
  apiRoute('/docx/transfer', ['POST'], async request => {
    try {
      const res = service.transferDocument((await request.json()) ?? {})
      return json(res, res.mode === 'copy' ? 201 : 200)
    } catch (error) {
      if (error?.code) {
        return json({ ok: false, code: error.code, error: error.message }, Number(error.docsStatus) || 400)
      }
      throw error
    }
  })
  for (const [name, description, parameters, run] of [
    ['docx_read', '读取原DOCX的当前版本、正文/表格段落、正文修订编号清单与可编辑段落坐标，编辑前先读。可带封闭封套 envelope 以只读返回其选区限定范围。', { document_id: { type: 'string', required: true }, envelope: { type: 'object', additionalProperties: true, required: false } }, (args, exec) => service.read(args, exec)],
    ['docx_edit', '在原DOCX中写入Word原生修订：替换（find/replace）、整段插入 insert_paragraph{anchor,position,text,format_like?}、整段删除 delete_paragraph{anchor}、字体 format{find,context_before,context_after,font}；插段续接相邻列表编号，段删含段落标记；重叠未决修订会具名拒绝，不覆盖用户新版本。', {
      document_id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true }, author: { type: 'string' },
      edits: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        type: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' }, context_before: { type: 'string' }, context_after: { type: 'string' }, reason: { type: 'string' },
        anchor: { type: 'string' }, position: { type: 'string' }, text: { type: 'string' }, format_like: { type: 'string' },
        font: { type: 'object', additionalProperties: false, properties: { family: { type: 'string' }, size: { type: 'number' }, bold: { type: 'boolean' }, italic: { type: 'boolean' }, underline: { type: 'boolean' } } },
      } } },
    }, (args, exec) => service.edit(args, exec)],
  ]) ctx.tools.register(defineTool({ name, description, parameters, policy: 'auto',
    output: { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: (args, exec) => run(args, exec) }))
  return service
}
