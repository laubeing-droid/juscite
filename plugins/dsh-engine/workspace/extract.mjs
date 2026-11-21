/**
 * Juscite workspace — 材料解析（G-①）。
 *
 * 把案卷目录里的常见法律材料抽成纯文本，供模型/证据目录使用：
 *
 *   .pdf   → vendored `unpdf`（MIT；自带 serverless 版 pdfjs，无需 worker）
 *   .docx  → 自己解 OOXML（zip + word/document.xml），不引 mammoth，不产 HTML
 *   .xlsx  → 自己解 OOXML（zip + sharedStrings + sheet），按行输出 tab 分隔
 *   .txt/.md/.csv/.json/.xml/.html → 解码后原样返回
 *
 * 编码：先按严格 UTF-8 解；抛错则回退 `gb18030`（Node 内置 TextDecoder 支持），
 * 覆盖判决书/老 Word 导出的 GBK 文本。
 *
 * 边界：单文件 ≤ 20 MB；.doc（老二进制）暂不支持，返回明确提示；扫描件 PDF 无文本层时
 * 返回空文本 + `needs_ocr: true`，由调用方提示用户（OCR 属 P2）。
 *
 * @module @juscite/dsh-workspace/extract
 */

import { extname } from 'node:path'
import { inflateRawSync } from 'node:zlib'

/** Hard cap for one parsed file. */
export const MAX_EXTRACT_BYTES = 20 * 1024 * 1024

/** Extensions this module can turn into text. */
export const EXTRACTABLE_EXTENSIONS = [
  '.pdf', '.docx', '.xlsx', '.xlsm',
  '.txt', '.md', '.markdown', '.csv', '.json', '.xml', '.html', '.htm',
]

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.json', '.xml', '.html', '.htm'])

/** Decode bytes as strict UTF-8 first, then gb18030 (GBK superset). */
export function decodeText(buffer) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'utf-8' }
  } catch {
    return { text: new TextDecoder('gb18030').decode(buffer), encoding: 'gb18030' }
  }
}

/**
 * Minimal ZIP reader (central-directory driven, deflate/store only).
 * @param {Buffer} buffer - archive bytes.
 * @returns {Map<string, Buffer>} entry name → uncompressed bytes.
 */
export function readZip(buffer) {
  let eocd = -1
  const floor = Math.max(0, buffer.length - 66_000)
  for (let index = buffer.length - 22; index >= floor; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) { eocd = index; break }
  }
  if (eocd < 0) throw new Error('不是合法的 ZIP/OOXML 文件（找不到目录结尾）')
  const count = buffer.readUInt16LE(eocd + 10)
  let offset = buffer.readUInt32LE(eocd + 16)
  const entries = new Map()
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break
    const method = buffer.readUInt16LE(offset + 10)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localNameLength + localExtraLength
    const raw = buffer.subarray(start, start + compressedSize)
    try {
      entries.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw))
    } catch {
      // A corrupt entry must not kill the whole document.
    }
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** Decode the five XML entities OOXML uses. */
function unescapeXml(value) {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_all, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_all, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&')
}

/** Flatten `word/document.xml` into paragraphs (table cells become their own lines). */
export function docxToText(buffer) {
  const entries = readZip(buffer)
  const document = entries.get('word/document.xml')
  if (document === undefined) throw new Error('docx 结构不完整（缺少 word/document.xml）')
  const xml = document.toString('utf8')
  const paragraphs = []
  for (const chunk of xml.split(/<w:p[ >]/).slice(1)) {
    const runs = [...chunk.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((match) => unescapeXml(match[1]))
    const text = runs.join('').trim()
    if (text !== '') paragraphs.push(text)
  }
  return paragraphs.join('\n')
}

/** Flatten the first worksheet of an xlsx into tab-separated rows. */
export function xlsxToText(buffer) {
  const entries = readZip(buffer)
  const shared = entries.get('xl/sharedStrings.xml')
  const strings = []
  if (shared !== undefined) {
    for (const match of shared.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      const runs = [...match[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((entry) => unescapeXml(entry[1]))
      strings.push(runs.join(''))
    }
  }
  const sheetName = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort()[0]
  if (sheetName === undefined) throw new Error('xlsx 结构不完整（找不到工作表）')
  const rows = []
  for (const rowMatch of entries.get(sheetName).toString('utf8').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = []
    for (const cellMatch of rowMatch[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attributes = cellMatch[1]
      const body = cellMatch[2]
      const type = /\bt="([^"]+)"/.exec(attributes)?.[1] ?? 'n'
      if (type === 's') {
        const index = Number(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '-1')
        cells.push(strings[index] ?? '')
      } else if (type === 'inlineStr') {
        cells.push([...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((entry) => unescapeXml(entry[1])).join(''))
      } else {
        cells.push(unescapeXml(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? ''))
      }
    }
    if (cells.some((cell) => cell !== '')) rows.push(cells.join('\t'))
  }
  return rows.join('\n')
}

/** Lazily bind the vendored pdfjs bundle once. */
let pdfReady = null
async function loadPdf() {
  if (pdfReady === null) {
    pdfReady = (async () => {
      const module = await import('./vendor/unpdf/index.mjs')
      await module.definePDFJSModule(() => import('./vendor/unpdf/pdfjs.mjs'))
      return module
    })()
  }
  return pdfReady
}

/** Extract text from a PDF via the vendored unpdf/pdfjs. */
export async function pdfToText(buffer) {
  const pdf = await loadPdf()
  const doc = await pdf.getDocumentProxy(new Uint8Array(buffer))
  try {
    const result = await pdf.extractText(doc, { mergePages: true })
    const text = Array.isArray(result.text) ? result.text.join('\n\n') : String(result.text ?? '')
    return { text: text.replace(/[ \t]+\n/g, '\n').trim(), pages: Number(result.totalPages ?? 0) }
  } finally {
    try { await doc.destroy() } catch {}
  }
}

/**
 * Extract one file's text by extension.
 * @param {Buffer} buffer - file bytes.
 * @param {string} filename - used for the extension only.
 * @returns {Promise<{ kind: string, text: string, encoding?: string, pages?: number,
 *   needs_ocr?: boolean, bytes: number }>}
 */
export async function extractFile(buffer, filename) {
  if (buffer.length > MAX_EXTRACT_BYTES) {
    throw new Error(`文件过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB，上限 20 MB）`)
  }
  const extension = extname(String(filename)).toLowerCase()
  if (extension === '.doc') {
    throw new Error('老 .doc 暂不支持解析：请在 Word/WPS 里另存为 .docx 后重试')
  }
  if (extension === '.pdf') {
    const result = await pdfToText(buffer)
    if (result.text === '') {
      return { kind: 'pdf', text: '', pages: result.pages, needs_ocr: true, bytes: buffer.length }
    }
    return { kind: 'pdf', text: result.text, pages: result.pages, bytes: buffer.length }
  }
  if (extension === '.docx') {
    return { kind: 'docx', text: docxToText(buffer), bytes: buffer.length }
  }
  if (extension === '.xlsx' || extension === '.xlsm') {
    return { kind: 'xlsx', text: xlsxToText(buffer), bytes: buffer.length }
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    const decoded = decodeText(buffer)
    return { kind: 'text', text: decoded.text, encoding: decoded.encoding, bytes: buffer.length }
  }
  throw new Error(`不支持的文件类型：${extension === '' ? '(无扩展名)' : extension}`
    + `（可解析：${EXTRACTABLE_EXTENSIONS.join(' / ')}）`)
}
