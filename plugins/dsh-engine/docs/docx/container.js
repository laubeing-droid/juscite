// Office container inspection/validation (DOCX/XLSX/PPTX), plain-text extraction, and versioned download filenames.
import { inflateRawSync } from 'node:zlib'
import { DOCX_MIME } from '../shared/constants.js'
import { safeExportName } from '../index.js'

export const OFFICE_MIME = {
  docx: DOCX_MIME,
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

const OFFICE_CONTAINER = {
  xlsx: { marker: 'spreadsheetml', part: '/xl/workbook.xml', label: 'XLSX' },
  pptx: { marker: 'presentationml', part: '/ppt/presentation.xml', label: 'PPTX' },
}

export function officeFormatOf(name) {
  const m = String(name || '').toLowerCase().match(/\.(docx|doc|xlsx|pptx)$/)
  return m ? m[1] : ''
}

export const officeExtOfDocument = document => {
  const fromPath = officeFormatOf(document?.attachment_path)
  if (fromPath && fromPath !== 'doc') return fromPath
  return officeFormatOf(document?.title) || 'docx'
}

export const docFormatOfDocument = document => {
  const ext = officeExtOfDocument(document)
  return ext === 'xlsx' ? 'xlsx' : ext === 'pptx' ? 'pptx' : 'docx'
}

function findZipEocd(bytes) {
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054B50) return offset
  }
  return -1
}

function iterZipEntries(bytes, visitor) {
  const end = findZipEocd(bytes)
  if (end < 0) return
  const count = bytes.readUInt16LE(end + 10), directoryStart = bytes.readUInt32LE(end + 16)
  for (let index = 0, offset = directoryStart; index < count; index += 1) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014B50) return
    const nameLen = bytes.readUInt16LE(offset + 28)
    const rawName = bytes.toString('utf8', offset + 46, offset + 46 + nameLen)
    const stop = visitor({ rawName, name: rawName.replace(/\\/g, '/'), offset, directoryStart })
    if (stop === true) return
    offset += 46 + nameLen + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32)
  }
}

function extractEntryBytes(bytes, offset, directoryStart) {
  const method = bytes.readUInt16LE(offset + 10), compressedSize = bytes.readUInt32LE(offset + 20)
  const localOffset = bytes.readUInt32LE(offset + 42)
  if (localOffset + 30 > directoryStart || bytes.readUInt32LE(localOffset) !== 0x04034B50) return null
  const start = localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + bytes.readUInt16LE(localOffset + 28)
  const raw = bytes.subarray(start, start + compressedSize)
  if (method === 0) return raw
  if (method === 8) return inflateRawSync(raw)
  return null
}

export function inspectDocxBoundary(bytes) {
  const boundary = { legacyBackslash: false, declarationOk: null }
  iterZipEntries(bytes, ({ rawName, name, offset, directoryStart }) => {
    if (rawName.includes('\\')) boundary.legacyBackslash = true
    if (name !== 'word/document.xml') return false
    let head = ''
    try { const data = extractEntryBytes(bytes, offset, directoryStart); if (data) head = data.toString('utf8', 0, Math.min(data.length, 256)) } catch { head = '' }
    const headNoBom = head.replace(/^\uFEFF/, '')
    boundary.declarationOk = /^<\?xml/i.test(headNoBom) ? /^<\?xml\s+version\s*=\s*["'][\d.]+["'][^>]*\?>/.test(headNoBom) : true
    return true
  })
  return boundary
}

function readZipEntry(bytes, wanted) {
  let found = null
  iterZipEntries(bytes, ({ name, offset, directoryStart }) => {
    if (name !== wanted) return false
    found = extractEntryBytes(bytes, offset, directoryStart)
    return true
  })
  return found
}

function listZipEntries(bytes) {
  const names = []
  iterZipEntries(bytes, ({ name }) => { names.push(name); return false })
  return names
}

const xmlUnescape = (text) => String(text)
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

export function validateOfficeContainer(bytes, format) {
  const spec = OFFICE_CONTAINER[format]
  if (!spec) throw Object.assign(new Error(`不是可校验的 Office 格式: ${format}`), { docsStatus: 400 })
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034B50) {
    throw Object.assign(new Error(`${spec.label} 文件不是有效 ZIP/OOXML 容器（缺少 ZIP 头）`), { docsStatus: 400, code: 'office_invalid_container' })
  }
  let contentTypes = ''
  try {
    const entry = readZipEntry(bytes, '[Content_Types].xml')
    if (!entry) throw new Error('missing')
    contentTypes = entry.toString('utf8')
  } catch {
    throw Object.assign(new Error(`${spec.label} 缺少 [Content_Types].xml，不能按 ${spec.label} 原件保存`), { docsStatus: 400, code: 'office_invalid_container' })
  }
  if (!contentTypes.includes(spec.marker) || !contentTypes.includes(`PartName="${spec.part}"`)) {
    throw Object.assign(new Error(`实际容器与扩展名不符：[Content_Types].xml 缺 ${spec.marker} 主部件声明 ${spec.part}，拒绝写入 ${spec.label} 主档`), { docsStatus: 400, code: 'office_format_mismatch' })
  }
  return true
}

function extractXlsxPlainText(bytes) {
  const texts = []
  let xml = ''
  try { xml = readZipEntry(bytes, 'xl/sharedStrings.xml')?.toString('utf8') ?? '' } catch { xml = '' }
  for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const parts = [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => xmlUnescape(x[1]))
    if (parts.length) texts.push(parts.join(''))
  }
  if (!texts.length) {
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

function extractPptxPlainText(bytes) {
  const names = listZipEntries(bytes), texts = []
  let order = []
  try {
    const pres = readZipEntry(bytes, 'ppt/presentation.xml')?.toString('utf8') ?? ''
    const rels = readZipEntry(bytes, 'ppt/_rels/presentation.xml.rels')?.toString('utf8') ?? ''
    const targets = new Map()
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = m[0].match(/\bId="([^"]+)"/)?.[1], target = m[0].match(/\bTarget="([^"]+)"/)?.[1]
      if (id && target) targets.set(id, target.replace(/^\.\.\//, '').replace(/^\/+/, ''))
    }
    for (const m of pres.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)) {
      const target = targets.get(m[1])
      if (target) order.push(target.startsWith('ppt/') ? target : `ppt/${target}`)
    }
  } catch { order = [] }
  if (!order.length) order = names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/slide(\d+)/)[1]) - Number(b.match(/slide(\d+)/)[1]))
  for (const name of order) {
    let xml = ''
    try { xml = readZipEntry(bytes, name)?.toString('utf8') ?? '' } catch { continue }
    const parts = [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map(x => xmlUnescape(x[1]))
    if (parts.length) texts.push(parts.join(''))
  }
  return texts.join('\n')
}

export function extractOfficePlainText(bytes, format) {
  if (format === 'xlsx') return extractXlsxPlainText(bytes)
  if (format === 'pptx') return extractPptxPlainText(bytes)
  return ''
}

export function versionedFilename(document, revision, displayTitle) {
  const explicit = typeof displayTitle === 'string' ? displayTitle.trim() : ''
  if (explicit !== '') return explicit
  const rawExt = (String(document?.attachment_path || document?.title || '').toLowerCase().match(/\.(xlsx|pptx|docx|doc|pdf)$/) || ['.docx'])[0]
  const ext = rawExt === '.xlsx' ? '.xlsx' : rawExt === '.pptx' ? '.pptx' : '.docx'
  const stem = String(document?.title ?? '').trim().replace(/\.(docx|doc|pdf|xlsx|pptx)$/i, '') || '文书'
  const rev = Number(revision)
  if (!Number.isSafeInteger(rev) || rev < 1) return `${stem}（未保存）${ext}`
  return rev === 1 ? `${stem}${ext}` : `${stem} [Edited V${rev}]${ext}`
}

export function resolveDownloadFilename(document, revision, displayTitle) {
  const rawExt = (String(document?.attachment_path || document?.title || '').toLowerCase().match(/\.(xlsx|pptx|docx|doc|pdf)$/) || ['.docx'])[0]
  const ext = rawExt === '.xlsx' ? 'xlsx' : rawExt === '.pptx' ? 'pptx' : 'docx'
  const explicit = typeof displayTitle === 'string' ? displayTitle.trim() : ''
  const target = explicit || versionedFilename(document, revision)
  const suffix = `.${ext}`
  const base = target.toLowerCase().endsWith(suffix) ? target.slice(0, -suffix.length) : target
  return safeExportName(base, String(document?.title ?? '') || '文书', ext)
}
