// Safe export filenames, RFC 5987 Content-Disposition, minimal ZIP & OOXML DOCX helpers.
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { DEFAULT_DOC_AUTHOR, DEFAULT_REVIEW_AUTHOR, WINDOWS_RESERVED_RE } from '../shared/constants.js'
import { str, docsError } from '../shared/utils.js'

export function safeExportName(filename, fallbackBase, extension = 'md') {
  const raw = str(filename)
  if (raw.includes('/') || raw.includes('\\')) throw docsError('导出文件名不能包含路径分隔符', 400)
  if (raw.includes('..')) throw docsError('导出文件名不能包含 ..（防止路径穿越）', 400)
  let base = (raw === '' ? str(fallbackBase) : raw).replace(/[<>:"|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().replace(/\.+$/, '')
  if (base === '' || base === '.') base = str(fallbackBase) || 'document'
  if (WINDOWS_RESERVED_RE.test(base)) base = `_${base}`
  const suffix = `.${extension}`
  if (base.toLowerCase().endsWith('.md') || base.toLowerCase().endsWith('.docx')) base = base.slice(0, base.lastIndexOf('.'))
  base = `${base}${suffix}`
  return base.length > 120 ? `${base.slice(0, 120 - suffix.length)}${suffix}` : base
}

export function normalizeDownloadFilename(name) {
  const base = String(name ?? '').trim() || 'download'
  return base.replace(/[\x00-\x1F\x7F]/g, '_').replace(/[\\/]/g, '_')
}

export function sanitizeDispositionFilename(name) {
  return normalizeDownloadFilename(name).replace(/["\\]/g, '_')
}

export function encodeRFC5987(strValue) {
  return encodeURIComponent(strValue).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

export function buildContentDisposition(kind, filename) {
  const normalized = normalizeDownloadFilename(filename)
  const ascii = sanitizeDispositionFilename(normalized).replace(/[^\x20-\x7e]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeRFC5987(normalized)}`
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let v = i
    for (let b = 0; b < 8; b += 1) v = (v & 1) === 1 ? (0xedb88320 ^ (v >>> 1)) : (v >>> 1)
    table[i] = v >>> 0
  }
  return table
})()

export function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function makeZipHeaders(nameBytes, crc, deflatedLen, rawLen, offset) {
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6)
  local.writeUInt16LE(8, 8); local.writeUInt16LE(0x21, 12); local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(deflatedLen, 18); local.writeUInt32LE(rawLen, 22); local.writeUInt16LE(nameBytes.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt16LE(0x21, 14)
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(deflatedLen, 20); central.writeUInt32LE(rawLen, 24)
  central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42)
  return { local, central }
}

export function buildZip(files) {
  const locals = [], centrals = []
  let offset = 0
  for (const file of files) {
    const nameBytes = Buffer.from(file.name, 'utf8')
    const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data), 'utf8')
    const deflated = deflateRawSync(raw)
    const { local, central } = makeZipHeaders(nameBytes, crc32(raw), deflated.length, raw.length, offset)
    locals.push(local, nameBytes, deflated)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + deflated.length
  }
  const centralSize = centrals.reduce((s, p) => s + p.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

export function xmlEscapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function documentXml(content) {
  const paragraphs = String(content).replace(/\r\n/g, '\n').split('\n').map((line) => {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    const text = heading === null ? line : heading[2]
    const bold = heading === null ? '' : '<w:rPr><w:b/></w:rPr>'
    const run = text.trim() === '' ? '' : `<w:r>${bold}<w:t xml:space="preserve">${xmlEscapeText(text)}</w:t></w:r>`
    return `<w:p>${run}</w:p>`
  })
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + paragraphs.join('')
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>'
    + '</w:body></w:document>'
}

const DOCX_CORE_PROPS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">'
  + `<dc:creator>${DEFAULT_DOC_AUTHOR}</dc:creator><cp:lastModifiedBy>${DEFAULT_DOC_AUTHOR}</cp:lastModifiedBy></cp:coreProperties>`
const DOCX_APP_PROPS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
  + `<Application>${DEFAULT_DOC_AUTHOR}</Application><Company>${DEFAULT_DOC_AUTHOR}</Company></Properties>`

export function buildDocx(content, bodyXml) {
  return buildZip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
        + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>',
    },
    { name: 'docProps/core.xml', data: DOCX_CORE_PROPS_XML },
    { name: 'docProps/app.xml', data: DOCX_APP_PROPS_XML },
    { name: 'word/document.xml', data: bodyXml || documentXml(content) },
  ])
}

export function buildTrackedDocx(input = {}) {
  if (!input || typeof input !== 'object') throw docsError('请提供合同修订对象', 400)
  const { text, edits, author: rawAuthor, date = '2000-01-01T00:00:00Z' } = input
  const author = rawAuthor === undefined || rawAuthor === null || (typeof rawAuthor === 'string' && !rawAuthor.trim()) ? DEFAULT_REVIEW_AUTHOR : rawAuthor
  if (typeof text !== 'string' || !text.trim() || text.length > 500_000) throw docsError('合同全文须为1至500000字符', 400)
  if (!Array.isArray(edits) || edits.some((e) => !e || typeof e !== 'object') || typeof author !== 'string' || !author.trim()) throw docsError('请提供所选修订及审阅署名', 400)
  if (!author.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(author)) throw docsError('修订署名含Word XML不支持的字符', 400)
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(date) || Number.isNaN(Date.parse(date))) throw docsError('修订时间须为UTC ISO时间', 400)
  const sorted = [...edits].sort((a, b) => a.start - b.start), parts = []
  let cursor = 0, revision = 0
  const run = (value, deleted = false) => {
    if (!value.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw docsError('合同含Word XML不支持的字符，请核对文本', 400)
    return `<w:r><w:${deleted ? 'delText' : 't'} xml:space="preserve">${xmlEscapeText(value).replace(/\r/g, '&#13;')}</w:${deleted ? 'delText' : 't'}></w:r>`
  }
  for (const edit of sorted) {
    if (!Number.isSafeInteger(edit.start) || !Number.isSafeInteger(edit.end) || edit.start < cursor || edit.end <= edit.start || edit.end > text.length || typeof edit.before !== 'string' || text.slice(edit.start, edit.end) !== edit.before || typeof edit.after !== 'string') throw docsError('修订定位失效或重叠，请核对原文与所选建议', 400)
    if (/[\r\n]/.test(edit.before) || /[\r\n]/.test(edit.after)) throw docsError('一条修订须位于同一原文段落，请按段拆分跨段替换', 400)
    parts.push(run(text.slice(cursor, edit.start)), `<w:del w:id="${revision++}" w:author="${xmlEscapeText(author.trim())}" w:date="${date}">${run(edit.before, true)}</w:del>`)
    if (edit.after) parts.push(`<w:ins w:id="${revision++}" w:author="${xmlEscapeText(author.trim())}" w:date="${date}">${run(edit.after)}</w:ins>`)
    cursor = edit.end
  }
  parts.push(run(text.slice(cursor)))
  const body = parts.join('').split('\n').map((line, i, arr) => (i ? '<w:r><w:t xml:space="preserve">' : '') + line + (i < arr.length - 1 ? '</w:t></w:r>' : '')).map((l) => `<w:p>${l}</w:p>`).join('')
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>'
  return buildDocx(text, xml)
}

function readZipLocalData(buffer, localOffset, compressedSize, entryName) {
  if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
    throw docsError(`非有效 docx（条目 ${entryName} 局部头损坏）`, 400)
  }
  const method = buffer.readUInt16LE(localOffset + 8)
  const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
  const raw = buffer.subarray(dataStart, dataStart + compressedSize)
  if (method === 0) return raw
  if (method === 8) {
    try { const inflated = inflateRawSync(raw); if (inflated.includes('<w:')) return inflated } catch {}
    if (raw.includes('<w:')) return raw
    throw docsError(`非有效 docx（条目 ${entryName} 数据不可读）`, 400)
  }
  throw docsError(`非有效 docx（条目 ${entryName} 压缩方法 ${method} 不支持）`, 400)
}

export function zipFindEntry(buffer, entryName) {
  const tailStart = Math.max(0, buffer.length - 66_000)
  let eocd = -1
  for (let i = buffer.length - 22; i >= tailStart; i -= 1) { if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break } }
  if (eocd < 0) throw docsError('非有效 docx（ZIP 结尾记录缺失）', 400)
  let offset = buffer.readUInt32LE(eocd + 16)
  const entries = buffer.readUInt16LE(eocd + 10)
  const targetNorm = entryName.replace(/\\/g, '/')
  for (let n = 0; n < entries; n += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw docsError('非有效 docx（中央目录损坏）', 400)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const nameLen = buffer.readUInt16LE(offset + 28)
    const extraLen = buffer.readUInt16LE(offset + 30)
    const commentLen = buffer.readUInt16LE(offset + 32)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen)
    if (name === entryName || name.replace(/\\/g, '/') === targetNorm) return readZipLocalData(buffer, localOffset, compressedSize, entryName)
    offset += 46 + nameLen + extraLen + commentLen
  }
  return undefined
}

export function xmlTextDecode(value) {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

const HEADING_STYLE = /^(?:Heading|标题)\s*([1-9])/i

function parseDocxParagraph(block) {
  const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(block)?.[1] ?? ''
  const parts = []
  for (const runMatch of block.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
    let text = ''
    for (const t of runMatch[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)) text += t[1]
    if (text) parts.push({ text: xmlTextDecode(text), bold: /<w:b\s*\/>/.test(runMatch[1]) })
  }
  const text = parts.map((p) => p.text).join('')
  const headingStyle = HEADING_STYLE.exec(style)
  const numbered = /<w:numPr\b/.test(block)
  const allBold = parts.length > 0 && parts.every((p) => p.bold)
  let type = 'text', level = 0, label = '', key = '', value = ''
  if (headingStyle) { type = 'heading'; level = Number(headingStyle[1]) }
  else if (style === 'Title' || style === '标题') { type = 'heading'; level = 1 }
  else if (allBold && text && text.length <= 40 && !/[。；，,.；!！?？:：]/.test(text)) { type = 'heading'; level = 2 }
  if (type === 'text' && !numbered) {
    const m = /^([^：:，。！？\n]{1,20}[：:])(.*)$/.exec(text)
    if (m) { type = 'field'; label = m[1]; key = label.replace(/[：:]\s*$/, ''); value = m[2].trim() }
  }
  return { type, level, numbered, text, label, key, value }
}

export function extractDocxParagraphs(docxBuffer) {
  const bytes = zipFindEntry(docxBuffer, 'word/document.xml')
  if (bytes === undefined) throw docsError('非有效 docx（缺少 word/document.xml）', 400)
  const xml = bytes.toString('utf8')
  const scope = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml
  return [...scope.matchAll(/<w:p\b[^>]*(?:\/>|>[\s\S]*?<\/w:p>)/g)].map((m) => parseDocxParagraph(m[0]))
}

export function extractDocxCitationStories(bytes) {
  const xml = zipFindEntry(bytes, 'word/document.xml')?.toString('utf8')
  if (!xml) throw docsError('非有效 docx（缺少 word/document.xml）', 400)
  const body = /<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/.exec(xml)?.[1] ?? xml
  const notes = zipFindEntry(bytes, 'word/footnotes.xml')?.toString('utf8') ?? ''
  const noteById = new Map()
  for (const n of notes.matchAll(/<w:footnote\b([^>]*)>([\s\S]*?)<\/w:footnote>/g)) {
    const id = /\bw:id=["'](-?\d+)["']/.exec(n[1])?.[1]
    if (id !== undefined && !/\bw:type=/.test(n[1])) noteById.set(id, n[2])
  }
  const settings = zipFindEntry(bytes, 'word/settings.xml')?.toString('utf8') ?? ''
  const fnPr = /<w:footnotePr\b[^>]*>([\s\S]*?)<\/w:footnotePr>/.exec(settings)?.[1] ?? ''
  const numberStart = Number(/<w:numStart\b[^>]*w:val=["'](\d+)["']/.exec(fnPr)?.[1] ?? 1)
  const customNum = /<w:footnotePr\b/.test(body) || /<w:numRestart\b/.test(fnPr)
  const stories = [], seen = new Set()
  let tableField = false, noteOrder = 0
  const textOf = (v) => [...v.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/?>/g)]
    .map((m) => (m[1] !== undefined ? xmlTextDecode(m[1]) : m[2] === 'tab' ? '\t' : '\n')).join('')
  const paras = (v) => [...v.matchAll(/<w:p\b[^>]*(?:\/>|>[\s\S]*?<\/w:p>)/g)]
  for (const [paragraphIndex, paragraph] of paras(body).entries()) {
    const part = paragraph[0]
    tableField ||= /(?:<w:instrText\b[^>]*>\s*TOA\b|<w:fldSimple\b[^>]*w:instr=["']\s*TOA\b)/i.test(part)
    const text = textOf(part)
    if (text) stories.push({ story: tableField ? 'table_of_authorities' : 'body', part: 'word/document.xml', paragraphIndex, text })
    if (/<w:fldChar\b[^>]*w:fldCharType=["']end["']/.test(part) || /<\/w:fldSimple>/.test(part)) tableField = false
    for (const ref of part.matchAll(/<w:footnoteReference\b([^>]*)\/?>/g)) {
      const id = /\bw:id=["'](-?\d+)["']/.exec(ref[1])?.[1]
      if (!noteById.has(id) || seen.has(id)) continue
      seen.add(id)
      const footnoteNumber = customNum || /w:customMarkFollows=["'](?:1|true)["']/.test(ref[1]) ? null : numberStart + noteOrder++
      const bodyAnchor = { paragraphIndex, offset: textOf(part.slice(0, ref.index)).length }
      for (const [pi, np] of paras(noteById.get(id)).entries()) {
        const nt = textOf(np[0])
        if (nt) stories.push({ story: 'footnote', part: 'word/footnotes.xml', paragraphIndex: pi, footnoteId: id, footnoteNumber, bodyAnchor, text: nt })
      }
    }
  }
  return stories
}

export function paragraphsToTemplateBody(paragraphs) {
  const usedKeys = new Set(), lines = []
  for (const node of paragraphs) {
    if (node.type === 'heading') lines.push(`${'#'.repeat(Math.min(Math.max(node.level, 1), 6))} ${node.text}`)
    else if (node.type === 'field') {
      let key = node.key, suffix = 2
      while (usedKeys.has(key)) { key = `${node.key}${suffix}`; suffix += 1 }
      usedKeys.add(key)
      lines.push(`${node.label}{{${key}}}`)
    } else if (node.numbered) lines.push(`- ${node.text}`)
    else lines.push(node.text)
  }
  return { body: `${lines.join('\n')}\n`, placeholders: [...usedKeys] }
}

export function resolveDocxSource(path) {
  const raw = str(path)
  if (!raw) throw docsError('缺少文书路径（path）', 400)
  const target = resolve(raw)
  if (!existsSync(target) || !statSync(target).isFile()) throw docsError(`文书不存在: ${raw}`, 404)
  if (!target.toLowerCase().endsWith('.docx')) throw docsError(`仅支持 .docx 文书（收到: ${target.split(/[\\/]/).pop()}）`, 400)
  return target
}
