/**
 * 多工作表 .xlsx（OOXML）构建器：按工作表名/表头/二维字符串值生成 inlineStr 纯文本单元格。
 * 来源登记见 plugins/dsh-engine/PROVENANCE.md P06-W52 节。
 */
import { createRequire } from 'node:module'
import { DEFAULT_DOC_AUTHOR } from './shared/constants.js'
import { docsError, nowIso, xmlEscape as baseXmlEscape } from './shared/utils.js'

const MAX_SHEETS = 32, MAX_COLUMNS = 256, MAX_ROWS = 50_000, MAX_CELLS = 200_000, MAX_CELL_CHARS = 32_767, MAX_TITLE_CHARS = 200
const XML_HDR = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const XML_INVALID_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
const xlsxError = (message, code = 'xlsx_invalid_input') => docsError(message, 400, code)

export function xmlEscape(value) {
  return baseXmlEscape(String(value ?? '').replace(XML_INVALID_RE, ''))
}

export function excelColumnName(index) {
  let n = Math.trunc(Number(index) || 0) + 1, name = ''
  while (n > 0) {
    const mod = (n - 1) % 26
    name = String.fromCharCode(65 + mod) + name
    n = Math.floor((n - mod) / 26)
  }
  return name
}

export function normalizeSheetName(value, fallback = 'Sheet', used) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : fallback
  const base = raw.replace(/[:\\/?*[\]]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || fallback
  if (!used) return base
  if (!used.has(base.toLowerCase())) { used.add(base.toLowerCase()); return base }
  for (let n = 2; ; n += 1) {
    const suffix = ` (${n})`
    const stem = base.slice(0, Math.max(0, 31 - suffix.length)).replace(/\s+$/, '') || base.slice(0, 1)
    const candidate = `${stem}${suffix}`
    if (!used.has(candidate.toLowerCase())) { used.add(candidate.toLowerCase()); return candidate }
  }
}

export function normalizeRows(rows, colCount) {
  if (!Array.isArray(rows)) return []
  const width = Math.max(0, Math.trunc(Number(colCount) || 0))
  return rows.filter(row => Array.isArray(row))
    .map(row => Array.from({ length: width }, (_, i) => (row[i] == null ? '' : String(row[i]))))
}

function resolveArgs(titleOrInput, sheetsInput) {
  const isObject = titleOrInput !== null && typeof titleOrInput === 'object' && !Array.isArray(titleOrInput)
  const title = String(isObject ? (titleOrInput.title ?? '') : (titleOrInput ?? '')).slice(0, MAX_TITLE_CHARS)
  const sheets = Array.isArray(sheetsInput) ? sheetsInput : isObject && Array.isArray(titleOrInput.sheets) ? titleOrInput.sheets : []
  return { title, sheets }
}

export function sheetNamesOf(titleOrInput, sheetsInput) {
  const { title, sheets } = resolveArgs(titleOrInput, sheetsInput), used = new Set()
  return (sheets.length ? sheets : [{ name: title }]).map((sheet, index) => normalizeSheetName(
    sheet && typeof sheet === 'object' && !Array.isArray(sheet) ? sheet.name : undefined, `Sheet ${index + 1}`, used,
  ))
}

function normalizeOneSheet(sheet, index, used, state) {
  if (sheet !== null && sheet !== undefined && (typeof sheet !== 'object' || Array.isArray(sheet))) throw xlsxError(`sheets[${index}] 必须是对象`, 'xlsx_invalid_input')
  const raw = sheet && typeof sheet === 'object' ? sheet : {}
  if (raw.rows !== undefined && !Array.isArray(raw.rows)) throw xlsxError(`sheets[${index}].rows 必须是二维数组`, 'xlsx_invalid_input')
  const rowsInput = Array.isArray(raw.rows) ? raw.rows : []
  if (rowsInput.length > MAX_ROWS) throw xlsxError(`工作表「${String(raw.name ?? index + 1)}」行数超限（${rowsInput.length} > ${MAX_ROWS}）`, 'xlsx_limit_exceeded')
  let maxRowLen = 0
  for (const [rowIndex, row] of rowsInput.entries()) {
    if (!Array.isArray(row)) throw xlsxError(`sheets[${index}].rows[${rowIndex}] 必须是数组`, 'xlsx_invalid_input')
    if (row.length > maxRowLen) maxRowLen = row.length
  }
  const headerGiven = raw.header !== undefined ? raw.header : raw.columns
  if (headerGiven !== undefined && !Array.isArray(headerGiven)) throw xlsxError(`sheets[${index}].header 必须是字符串数组`, 'xlsx_invalid_input')
  let header = Array.isArray(headerGiven) ? headerGiven.map(col => String(col ?? '')) : []
  if (header.length === 0 && maxRowLen === 0) header = ['Value']
  const width = Math.max(header.length, maxRowLen, 1)
  if (width > MAX_COLUMNS) throw xlsxError(`工作表「${String(raw.name ?? index + 1)}」列数超限（${width} > ${MAX_COLUMNS}）`, 'xlsx_limit_exceeded')
  const paddedHeader = Array.from({ length: width }, (_, i) => header[i] ?? ''), rows = normalizeRows(rowsInput, width)
  state.totalCells += width * (rows.length + 1)
  if (state.totalCells > MAX_CELLS) throw xlsxError(`单元格总数超限（> ${MAX_CELLS}）`, 'xlsx_limit_exceeded')
  for (const row of [paddedHeader, ...rows]) {
    for (const cell of row) {
      if (cell.length > MAX_CELL_CHARS) throw xlsxError(`单元格文本超限（${cell.length} > ${MAX_CELL_CHARS} 字符）`, 'xlsx_limit_exceeded')
    }
  }
  return { name: normalizeSheetName(raw.name, `Sheet ${index + 1}`, used), header: paddedHeader, rows }
}

function normalizeWorkbookSheets(title, sheetsInput) {
  const input = Array.isArray(sheetsInput) ? sheetsInput : []
  if (input.length > MAX_SHEETS) throw xlsxError(`工作表数量超限（${input.length} > ${MAX_SHEETS}）`, 'xlsx_limit_exceeded')
  const rawSheets = input.length ? input : [{ name: title, header: [], rows: [] }]
  const used = new Set(), state = { totalCells: 0 }
  return rawSheets.map((sheet, index) => normalizeOneSheet(sheet, index, used, state))
}

function cellXml(ref, value) {
  const text = String(value ?? '')
  const preserve = /^\s|\s$|[\t\r\n]|\s{2,}/.test(text) ? ' xml:space="preserve"' : ''
  return `<c r="${ref}" t="inlineStr"><is><t${preserve}>${xmlEscape(text)}</t></is></c>`
}

async function loadJSZip() {
  try {
    const mod = await import('jszip')
    return mod.default ?? mod
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    return createRequire(import.meta.url)('jszip')
  }
}

function writeWorkbookPackageFiles(zip, title, normalizedSheets, stamp) {
  zip.file('[Content_Types].xml', `${XML_HDR}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
${normalizedSheets.map((_, i) => `  <Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`)
  zip.file('_rels/.rels', `${XML_HDR}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`)
  zip.file('docProps/core.xml', `${XML_HDR}
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${xmlEscape(title)}</dc:title><dc:creator>${DEFAULT_DOC_AUTHOR}</dc:creator><cp:lastModifiedBy>${DEFAULT_DOC_AUTHOR}</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>
</cp:coreProperties>`)
  zip.file('docProps/app.xml', `${XML_HDR}
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Application>${DEFAULT_DOC_AUTHOR}</Application>
</Properties>`)
  zip.file('xl/workbook.xml', `${XML_HDR}
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
${normalizedSheets.map((s, i) => `    <sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n')}
  </sheets>
</workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', `${XML_HDR}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${normalizedSheets.map((_, i) => `  <Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
</Relationships>`)
}

export async function buildXlsxWorkbook(titleOrInput, sheetsInput) {
  const { title, sheets } = resolveArgs(titleOrInput, sheetsInput)
  const normalizedSheets = normalizeWorkbookSheets(title, sheets)
  const JSZip = await loadJSZip(), zip = new JSZip()
  writeWorkbookPackageFiles(zip, title, normalizedSheets, nowIso())
  for (const [sheetIndex, sheet] of normalizedSheets.entries()) {
    const allRows = [sheet.header, ...sheet.rows]
    const rowXml = allRows.map((row, rowIndex) => {
      const rowNumber = rowIndex + 1
      return `<row r="${rowNumber}">${row.map((v, colIndex) => cellXml(`${excelColumnName(colIndex)}${rowNumber}`, v)).join('')}</row>`
    }).join('')
    const lastRef = `${excelColumnName(Math.max(sheet.header.length - 1, 0))}${Math.max(allRows.length, 1)}`
    zip.file(`xl/worksheets/sheet${sheetIndex + 1}.xml`, `${XML_HDR}
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${lastRef}"/>
  <sheetData>${rowXml}</sheetData>
</worksheet>`)
  }
  return zip.generateAsync({ type: 'nodebuffer' })
}
