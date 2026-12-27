import { inflateRawSync } from 'node:zlib'

export function decodeText(buffer) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'utf-8' }
  } catch {
    return { text: new TextDecoder('gb18030').decode(buffer), encoding: 'gb18030' }
  }
}

export function readZip(buffer) {
  let eocd = -1
  const floor = Math.max(0, buffer.length - 66_000)
  for (let i = buffer.length - 22; i >= floor; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是合法的 ZIP/OOXML 文件（找不到目录结尾）')
  const count = buffer.readUInt16LE(eocd + 10)
  let offset = buffer.readUInt32LE(eocd + 16)
  const entries = new Map()
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break
    const method = buffer.readUInt16LE(offset + 10)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const nameLen = buffer.readUInt16LE(offset + 28)
    const extraLen = buffer.readUInt16LE(offset + 30)
    const commentLen = buffer.readUInt16LE(offset + 32)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen)
    const start = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
    const raw = buffer.subarray(start, start + compressedSize)
    try { entries.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw)) } catch { /* skip corrupt */ }
    offset += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function unescapeXml(value) {
  return value
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_all, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_all, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&')
}

export function docxFootnotes(buffer) {
  const footnotes = readZip(buffer).get('word/footnotes.xml')
  if (footnotes === undefined) return []
  const result = []
  for (const match of footnotes.toString('utf8').matchAll(/<w:footnote(?:\s[^>]*)?>([\s\S]*?)<\/w:footnote>/g)) {
    const text = [...match[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((e) => unescapeXml(e[1])).join('').trim()
    if (text !== '') result.push(text)
  }
  return result
}

export function docxToText(buffer) {
  const doc = readZip(buffer).get('word/document.xml')
  if (doc === undefined) throw new Error('docx 结构不完整（缺少 word/document.xml）')
  const xml = doc.toString('utf8').replace(/<w:(del|moveFrom)\b[^>]*(?<!\/)>[\s\S]*?<\/w:\1>/g, '')
  const paragraphs = []
  for (const chunk of xml.split(/<w:p[ >]/).slice(1)) {
    const text = [...chunk.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => unescapeXml(m[1])).join('').trim()
    if (text !== '') paragraphs.push(text)
  }
  return paragraphs.join('\n')
}

export function xlsxToText(buffer) {
  const entries = readZip(buffer)
  const shared = entries.get('xl/sharedStrings.xml')
  const strings = shared
    ? [...shared.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
      [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((e) => unescapeXml(e[1])).join(''))
    : []
  const sheetName = [...entries.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0]
  if (sheetName === undefined) throw new Error('xlsx 结构不完整（找不到工作表）')
  const rows = []
  for (const rowMatch of entries.get(sheetName).toString('utf8').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = []
    for (const [, attrs, body] of rowMatch[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n'
      if (type === 's') cells.push(strings[Number(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '-1')] ?? '')
      else if (type === 'inlineStr') cells.push([...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((e) => unescapeXml(e[1])).join(''))
      else cells.push(unescapeXml(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? ''))
    }
    if (cells.some((c) => c !== '')) rows.push(cells.join('\t'))
  }
  return rows.join('\n')
}

export function workbookFacts(buffer, parsed) {
  const facts = { format: 'workbook', cells: 0, formulasWithoutValue: 0, sheets: [] }
  for (const [name, bytes] of readZip(buffer)) {
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(name)) continue
    let cells = 0, formulasWithoutValue = 0
    for (const [, content] of bytes.toString('utf8').matchAll(/<c\b[^>]*(?<!\/)>([\s\S]*?)<\/c>/gu)) {
      const formula = /<f\b/.test(content)
      const value = /<v\b[^>]*(?<!\/)>\s*[^<\s]|<is\b/.test(content)
      if (formula || value) cells++
      if (formula && !value) formulasWithoutValue++
    }
    facts.cells += cells
    facts.formulasWithoutValue += formulasWithoutValue
    facts.sheets.push({ path: name, cells, formulasWithoutValue })
  }
  facts.read = parsed.sheets.map((s) => ({ name: s.name, range: s.range, rows: s.rows.length, partial: s.rowsTruncated }))
  facts.unread = parsed.sheets.length ? facts.sheets.slice(parsed.sheets.length).map((s) => s.path) : facts.sheets.slice(1).map((s) => s.path)
  return facts
}

function workerKind(payload, extension) {
  if (payload.parserType === 'excel') return 'xlsx'
  if (payload.parserType === 'word') return extension === '.doc' ? 'doc' : 'docx'
  if (payload.parserType === 'txt') return 'text'
  return payload.parserType ?? extension.slice(1)
}

export function workerPayloadToDetailed(payload, extension, buffer) {
  const metadata = payload.metadata ?? {}
  const sheets = Array.isArray(metadata.sheets)
    ? metadata.sheets.map((s) => ({
      name: s.name, range: s.range, rowStart: s.rowStart, colStart: s.colStart,
      rows: Array.isArray(s.rows) ? s.rows : [],
      merges: Array.isArray(s.merges) ? s.merges : [],
      cells: Array.isArray(s.cells) ? s.cells : undefined,
      rowCount: s.rowCount, colCount: s.colCount, rowsTruncated: s.rowsTruncated === true,
    }))
    : []
  const warnings = metadata.warnings || []
  const truncated = metadata.rowsTruncated === true || warnings.some((w) => w.code === 'TRUNCATED')
  const contentBlocks = (metadata.blocks || metadata.paragraphs || metadata.lines || []).map((block, i) => ({
    content: typeof block === 'string' ? block : block.text,
    positionRef: { type: block.type || 'line', index: block.index ?? i, charStart: block.charStart, charEnd: block.charEnd, anchor: block.anchor },
  }))
  const needs_ocr = extension === '.pptx' && metadata.slidesWithText < metadata.slideCount
  return {
    kind: workerKind(payload, extension),
    text: String(payload.content ?? ''),
    encoding: ['.txt', '.md', '.markdown', '.csv'].includes(extension) ? 'utf-8' : undefined,
    pages: [], sheets,
    footnotes: metadata.footnotes ?? (extension === '.docx' ? docxFootnotes(buffer) : []),
    contentBlocks, metadata, warnings, needs_ocr, truncated, coverage: [],
  }
}
