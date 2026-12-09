/**
 * Juscite workspace — 电子数据只读读面（U0366 / A0287-A0288 接口子集）。
 *
 * 只读 CSV / XLSX / SQLite 的表画像、分页行读取与行内搜索；未支持格式只封存
 * 来源/指纹/文件信息，不解析也不造聊天记录。原件字节永不改写：登记与读取都
 * 只读打开（SQLite readOnly；XLSX/CSV 读入内存），指纹校验保证「读回的原件」
 * 与「登记时的原件」一致。分类候选不在本读面：由 cases 显式采纳（P06-W10/
 * P12-W14），这里既不写分类也不改原件。
 *
 * HTTP API (same-origin, mounted on the DSH web server)：
 *   POST /api/juscite-workspace/electronic/sources    { caseId?, path }        登记（只读指纹）
 *   GET  /api/juscite-workspace/electronic/sources                              列表（重启恢复读回）
 *   GET  /api/juscite-workspace/electronic/profile?sourceId=
 *   GET  /api/juscite-workspace/electronic/rows?sourceId=&table=&offset=&limit=&q=
 *
 * @module @juscite/dsh-workspace/electronic-data
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, renameSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { basename, extname, isAbsolute, join } from 'node:path'
import { realpathSync } from 'node:fs'
import { decodeText, readZip } from './extract.mjs'

export const ELECTRONIC_PREFIX = '/api/juscite-workspace/electronic/'

/** 与原查看器一致的预览限制：每页 80 行；列不截断存储，展示上限由查看器选择。 */
export const PREVIEW_ROWS_PER_PAGE = 80
const MAX_SEARCH_MATCHES = 2000
const MAX_PARSE_ROWS = 100000
const MAX_SOURCE_BYTES = 64 * 1024 * 1024
const SUPPORTED_EXTENSIONS = new Map([
  ['.csv', 'csv'], ['.xlsx', 'xlsx'], ['.xlsm', 'xlsx'],
  ['.sqlite', 'sqlite'], ['.sqlite3', 'sqlite'], ['.db', 'sqlite'],
])

class ElectronicError extends Error { constructor(code, message, status = 400) { super(message); this.code = code; this.status = status } }
const fail = (code, message, status) => { throw new ElectronicError(code, message, status) }
const now = () => new Date().toISOString()

/** Decode the five XML entities OOXML uses.（与 extract.mjs 同款） */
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

/** Excel 列字母（A、AA…）→ 0 基列号。 */
function columnIndex(reference) {
  const letters = /^[A-Z]+/.exec(reference)?.[0] ?? ''
  let index = 0
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64)
  return index - 1
}

/** 一行 RFC4180 CSV 文本 → 单元格数组（引号内逗号/换行/转义引号保留）。 */
function splitCsvLine(line) {
  const cells = []
  let current = '', inQuotes = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (inQuotes) {
      if (char === '"' && line[index + 1] === '"') { current += '"'; index += 1 }
      else if (char === '"') inQuotes = false
      else current += char
    } else if (char === '"') inQuotes = true
    else if (char === ',') { cells.push(current); current = '' }
    else current += char
  }
  cells.push(current)
  return cells
}

function parseCsv(buffer) {
  const { text, encoding } = decodeText(buffer)
  const rows = []
  let field = '', row = [], inQuotes = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inQuotes) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1 }
      else if (char === '"') inQuotes = false
      else field += char
    } else if (char === '"') inQuotes = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      row.push(field); field = ''
      rows.push(row); row = []
      if (rows.length >= MAX_PARSE_ROWS) break
    } else field += char
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row) }
  return { rows: rows.filter(entry => entry.length > 1 || entry[0] !== ''), encoding }
}

/** 解析 OOXML 全部工作表：单元格保类型（number/boolean/string/formula/error/empty）。 */
function parseXlsx(buffer) {
  const entries = readZip(buffer)
  const sharedXml = entries.get('xl/sharedStrings.xml')
  const strings = []
  if (sharedXml !== undefined) {
    for (const match of sharedXml.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      strings.push([...match[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(entry => unescapeXml(entry[1])).join(''))
    }
  }
  const workbook = entries.get('xl/workbook.xml')?.toString('utf8')
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8')
  if (workbook === undefined || relsXml === undefined) throw new Error('xlsx 结构不完整（缺少 workbook 或关系文件）')
  const relationshipTarget = rid => {
    const relationship = [...relsXml.matchAll(/<Relationship[^>]*\/>/g)].find(entry => /Id="([^"]+)"/.exec(entry[0])?.[1] === rid)
    return relationship ? /Target="([^"]+)"/.exec(relationship[0])?.[1] : undefined
  }
  const sheets = []
  for (const match of workbook.matchAll(/<sheet[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"[^>]*\/>/g)) {
    const target = relationshipTarget(match[2])
    const path = target === undefined ? undefined : 'xl/' + String(target).replace(/^\//, '').replace(/^xl\//, '')
    if (path !== undefined && entries.get(path) !== undefined) sheets.push({ name: unescapeXml(match[1]), path })
  }
  if (sheets.length === 0) throw new Error('xlsx 结构不完整（找不到工作表）')
  const tables = []
  for (const sheet of sheets) {
    const xml = entries.get(sheet.path).toString('utf8')
    const grid = new Map()
    let maxRow = 0, maxColumn = 0, scanned = 0, truncated = false
    for (const rowMatch of xml.matchAll(/<row[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
      const rowNumber = Number(rowMatch[1])
      maxRow = Math.max(maxRow, rowNumber)
      for (const cellMatch of rowMatch[2].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const reference = /\br="([A-Z]+\d+)"/.exec(cellMatch[1])?.[1]
        if (reference === undefined) continue
        const column = columnIndex(reference)
        maxColumn = Math.max(maxColumn, column + 1)
        const type = /\bt="([^"]+)"/.exec(cellMatch[1])?.[1] ?? 'n'
        const body = cellMatch[2] ?? ''
        const rawValue = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
        let cell
        if (type === 's') cell = { v: strings[Number(rawValue)] ?? '', c: 'string' }
        else if (type === 'inlineStr') cell = { v: [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(entry => unescapeXml(entry[1])).join(''), c: 'string' }
        else if (type === 'b') cell = { v: rawValue === '1', c: 'boolean' }
        else if (type === 'str') cell = { v: unescapeXml(rawValue ?? ''), c: 'formula' }
        else if (type === 'e') cell = { v: unescapeXml(rawValue ?? ''), c: 'error' }
        else if (rawValue === undefined || rawValue === '') cell = { v: null, c: 'empty' }
        else { const number = Number(rawValue); cell = { v: Number.isFinite(number) ? number : unescapeXml(rawValue), c: 'number' } }
        if (!grid.has(rowNumber)) grid.set(rowNumber, new Map())
        grid.get(rowNumber).set(column, cell)
      }
      scanned += 1
      if (scanned >= MAX_PARSE_ROWS) { truncated = true; break }
    }
    const header = []
    const firstRow = grid.get(1)
    if (firstRow) for (const [column, cell] of firstRow) header[column] = String(cell.v ?? '')
    for (let column = 0; column < maxColumn; column += 1) if (header[column] === undefined || header[column] === '') header[column] = `列${column + 1}`
    tables.push({ name: sheet.name, grid, header, rowCount: Math.max(0, maxRow - 1), columnCount: maxColumn, truncated })
  }
  return tables
}

function openSqlite(path) {
  const db = new DatabaseSync(path, { readOnly: true })
  db.exec('PRAGMA query_only = 1')
  return db
}

function sqliteTables(db) {
  const tables = []
  for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
    const name = String(row.name)
    const columns = db.prepare(`PRAGMA table_info(${JSON.stringify(name).slice(1, -1)})`).all()
      .map(column => ({ name: String(column.name), type: String(column.type ?? '') }))
    let rowCount = 0
    try { rowCount = Number(db.prepare(`SELECT COUNT(*) AS total FROM "${name.replaceAll('"', '""')}"`).get().total) } catch { rowCount = 0 }
    tables.push({ name, columns, rowCount })
  }
  return tables
}

export function createElectronicDataService({ dataDir } = {}) {
  if (!isAbsolute(dataDir || '')) fail('electronic_storage_unavailable', '电子数据存储目录尚未配置', 503)
  const registryDir = join(dataDir, 'electronic'), registryPath = join(registryDir, 'sources.json')
  mkdirSync(registryDir, { recursive: true })
  const loadRegistry = () => {
    try { const rows = JSON.parse(readFileSync(registryPath, 'utf8')); return Array.isArray(rows.sources) ? rows : { sources: [] } }
    catch { return { sources: [] } }
  }
  const saveRegistry = registry => {
    const temporary = registryPath + '.tmp'
    writeFileSync(temporary, JSON.stringify(registry, null, 2), { mode: 0o600 })
    renameSync(temporary, registryPath)
  }

  const readSource = id => {
    const registry = loadRegistry()
    const source = registry.sources.find(entry => entry.id === String(id || ''))
    if (!source) fail('electronic_source_not_found', '找不到该电子数据源；请重新登记原件', 404)
    return source
  }

  /** 读回时校验原件仍在且字节未变；变了就拒绝读面（封存态如实报）。 */
  const verifySource = source => {
    if (!existsSync(source.path)) fail('electronic_source_missing', '原件文件已不在所选路径；请重新登记', 404)
    const info = statSync(source.path)
    if (!info.isFile() || info.size !== source.sizeBytes) fail('electronic_source_changed', '原件已改变或替换；请重新登记后查看', 409)
    const fingerprint = createHash('sha256').update(readFileSync(source.path)).digest('hex')
    if (fingerprint !== source.fingerprint) fail('electronic_source_changed', '原件内容已改变；请重新登记后查看', 409)
    return fingerprint
  }

  const registerSource = ({ caseId, path } = {}) => {
    if (typeof path !== 'string' || !isAbsolute(path)) fail('electronic_path_required', '请选择本机电子数据文件的绝对路径')
    const resolved = realpathSync(path), info = statSync(resolved)
    if (!info.isFile()) fail('electronic_file_required', '所选路径不是文件')
    if (info.size > MAX_SOURCE_BYTES) fail('electronic_file_too_large', '文件超过 64 MB 登记上限')
    const buffer = readFileSync(resolved)
    const fingerprint = createHash('sha256').update(buffer).digest('hex')
    const kind = SUPPORTED_EXTENSIONS.get(extname(resolved).toLowerCase()) ?? null
    const registry = loadRegistry()
    const previous = registry.sources.find(entry => entry.path === resolved && entry.fingerprint === fingerprint)
    if (previous) return { ok: true, source: previous, reused: true }
    const stale = registry.sources.find(entry => entry.path === resolved && entry.fingerprint !== fingerprint)
    const revision = (stale ? stale.revision : 0) + 1
    if (stale) stale.superseded = true
    const source = {
      id: createHash('sha256').update(fingerprint + resolved).digest('hex').slice(0, 16),
      caseId: typeof caseId === 'string' && caseId !== '' ? caseId : null,
      displayName: basename(resolved), fileName: basename(resolved), path: resolved,
      sizeBytes: info.size, fingerprint, kind, supported: kind !== null,
      revision, registeredAt: now(),
    }
    registry.sources.push(source); saveRegistry(registry)
    return { ok: true, source }
  }

  const listSources = () => ({ ok: true, sources: loadRegistry().sources.filter(entry => !entry.superseded) })

  /** 表画像：表名/真实行数/列名/解析边界；未支持格式只封存源/指纹/来源。 */
  const getSourceProfile = id => {
    const source = readSource(id)
    const base = { source: { id: source.id, caseId: source.caseId, displayName: source.displayName, fileName: source.fileName, kind: source.kind, supported: source.supported, sizeBytes: source.sizeBytes, fingerprint: source.fingerprint, revision: source.revision, registeredAt: source.registeredAt }, preview: { rowsPerPage: PREVIEW_ROWS_PER_PAGE } }
    if (!source.supported) return { ...base, supported: false, message: '未支持格式：只封存来源、指纹与原件信息，不解析内容。' }
    verifySource(source)
    try {
      if (source.kind === 'sqlite') {
        const db = openSqlite(source.path)
        try {
          const tables = sqliteTables(db)
          return { ...base, supported: true, kind: 'sqlite', tables: tables.map(table => ({ name: table.name, rowCount: table.rowCount, columns: table.columns })) }
        } finally { db.close() }
      }
      if (source.kind === 'xlsx') {
        const tables = parseXlsx(readFileSync(source.path))
        return { ...base, supported: true, kind: 'xlsx', tables: tables.map(table => ({ name: table.name, rowCount: table.rowCount, columns: table.header.map(name => ({ name, type: '' })), parseBoundary: table.truncated ? { rowsScanned: MAX_PARSE_ROWS, truncated: true } : { rowsScanned: table.rowCount + 1, truncated: false } })) }
      }
      const { rows, encoding } = parseCsv(readFileSync(source.path))
      const header = rows[0]?.map((name, index) => name === '' ? `列${index + 1}` : name) ?? []
      return { ...base, supported: true, kind: 'csv', encoding,
        tables: [{ name: 'csv', rowCount: Math.max(0, rows.length - 1), columns: header.map(name => ({ name, type: '' })) }] }
    } catch (error) {
      fail('electronic_parse_failed', `解析未完成：${error instanceof Error ? error.message : String(error)}`, 422)
    }
  }

  const cellText = cell => cell === null || cell === undefined ? '' : typeof cell.v === 'string' ? cell.v : String(cell.v ?? '')

  const csvGrid = source => {
    const { rows } = parseCsv(readFileSync(source.path))
    const header = rows[0]?.map((name, index) => name === '' ? `列${index + 1}` : name) ?? []
    return rows.slice(1).map((entry, index) => ({ originalRowNumber: index + 2, values: entry.map(value => value === '' ? { v: null, c: 'empty' } : { v: value, c: 'string' }), columnCount: Math.max(header.length, entry.length) }))
  }

  const xlsxGrid = (source, tableName) => {
    const tables = parseXlsx(readFileSync(source.path))
    const table = tables.find(entry => entry.name === tableName) ?? tables[0]
    const rows = []
    for (const [rowNumber, cells] of table.grid) {
      if (rowNumber === 1) continue
      const values = []
      for (let column = 0; column < table.columnCount; column += 1) values.push(cells.get(column) ?? { v: null, c: 'empty' })
      rows.push({ originalRowNumber: rowNumber, values, columnCount: table.columnCount })
    }
    return { header: table.header, rows, truncated: table.truncated }
  }

  const sqliteRows = (source, tableName, offset, limit, query) => {
    const db = openSqlite(source.path)
    try {
      const tables = sqliteTables(db)
      const table = tables.find(entry => entry.name === tableName) ?? tables[0]
      if (!table) fail('electronic_table_not_found', '该源没有可读数据表', 404)
      const safeName = table.name.replaceAll('"', '""')
      const columns = table.columns.map(column => column.name)
      let matchedTotal = table.rowCount, truncated = false, matchedRows = null
      if (query) {
        const clauses = table.columns.map(column => `"${column.name.replaceAll('"', '""')}" LIKE ? ESCAPE '\\'`).join(' OR ')
        const pattern = `%${query.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
        const filter = query === '' ? '' : ` WHERE ${clauses}`
        const patternPerColumn = table.columns.map(() => pattern) // 每列一个 LIKE ?，逐列绑定
        const total = Number(db.prepare(`SELECT COUNT(*) AS total FROM "${safeName}"${filter}`).get(...patternPerColumn).total)
        matchedTotal = total
        const page = db.prepare(`SELECT rowid AS _rowid, * FROM "${safeName}"${filter} ORDER BY rowid LIMIT ? OFFSET ?`).all(...patternPerColumn, limit, offset)
        truncated = offset + page.length < total
        matchedRows = page.map(row => ({ originalRowNumber: Number(row._rowid), values: columns.map(name => toSqliteCell(row[name])) }))
      } else {
        const page = db.prepare(`SELECT rowid AS _rowid, * FROM "${safeName}" ORDER BY rowid LIMIT ? OFFSET ?`).all(limit, offset).map(row => ({ originalRowNumber: Number(row._rowid), values: columns.map(name => toSqliteCell(row[name])) }))
        truncated = offset + page.length < table.rowCount
        return { ok: true, table: table.name, columns, total: table.rowCount, offset, displayed: page.length, preview: { rowsPerPage: PREVIEW_ROWS_PER_PAGE }, rows: page, matchedTotal: null, truncated, note: '行读取受本机预览上限限制；分页可继续读取，不是完整导出。' }
      }
      return { ok: true, table: table.name, columns, total: table.rowCount, offset, displayed: matchedRows.length, preview: { rowsPerPage: PREVIEW_ROWS_PER_PAGE }, rows: matchedRows, matchedTotal, truncated, search: { query, truncated }, note: truncated ? '搜索命中已达本机预览上限，结果不是全表穷尽。' : '搜索结果受本机预览上限限制；采用前请对照原件核对。' }
    } finally { db.close() }
  }

  const toSqliteCell = value => value === null || value === undefined ? { v: null, c: 'empty' }
    : typeof value === 'number' ? { v: value, c: 'number' }
    : typeof value === 'boolean' ? { v: value, c: 'boolean' }
    : value instanceof Uint8Array ? { v: `<BLOB ${value.length} 字节>`, c: 'string' }
    : { v: String(value), c: 'string' }

  /** 行读取/搜索：分页显式（已展示/总数/截断），迟到的新请求由查看器代次保证，不在此做会话。 */
  const listRows = ({ sourceId, table, offset, limit, q } = {}) => {
    const source = readSource(sourceId)
    if (!source.supported) fail('electronic_source_unsupported', '未支持格式只封存来源信息，没有可读行', 422)
    verifySource(source)
    const pageOffset = Math.max(0, Number(offset) || 0)
    const pageLimit = Math.min(Math.max(1, Number(limit) || PREVIEW_ROWS_PER_PAGE), PREVIEW_ROWS_PER_PAGE)
    const query = typeof q === 'string' ? q : ''
    if (source.kind === 'sqlite') return sqliteRows(source, table, pageOffset, pageLimit, query)
    const grid = source.kind === 'xlsx' ? xlsxGrid(source, table) : { header: null, rows: csvGrid(source) }
    const columns = grid.header ?? firstHeaderOf(grid.rows)
    let candidates = grid.rows
    let searchMeta
    if (query !== '') {
      const needle = query.toLowerCase()
      const matched = []
      let more = false
      for (const row of candidates) {
        const hit = row.values.some(cell => cellText(cell).toLowerCase().includes(needle))
        if (!hit) continue
        if (matched.length >= MAX_SEARCH_MATCHES) { more = true; break }
        matched.push(row)
      }
      searchMeta = { query, truncated: more, matchedTotal: matched.length + (more ? 1 : 0) }
      candidates = matched
    }
    const total = candidates.length
    const page = candidates.slice(pageOffset, pageOffset + pageLimit)
    return { ok: true, table: table || (source.kind === 'csv' ? 'csv' : 'sheet'), columns, total: grid.rows.length, offset: pageOffset, displayed: page.length,
      preview: { rowsPerPage: PREVIEW_ROWS_PER_PAGE }, rows: page, parseBoundary: grid.truncated ? { truncated: true, rowsScanned: MAX_PARSE_ROWS } : null,
      ...(searchMeta ? { search: searchMeta, note: searchMeta.truncated ? '搜索命中已达本机预览上限，结果不是全表穷尽。' : '搜索结果受本机预览上限限制；采用前请对照原件核对。' } : { note: '行读取受本机预览上限限制；分页可继续读取，不是完整导出。' }) }
  }

  const firstHeaderOf = rows => {
    const width = rows.reduce((max, row) => Math.max(max, row.values.length), 0)
    return Array.from({ length: width }, (_item, index) => `列${index + 1}`)
  }

  return { registerSource, listSources, getSourceProfile, listRows }
}

/** 挂只读叶子：profile / rows，外加登记与读回（重启恢复；同一路径 GET/POST 同权一面）。 */
export function mountElectronicDataRoutes(ctx, options = {}) {
  const service = createElectronicDataService(options)
  const routes = [
    ['profile', ['GET', 'HEAD'], request => service.getSourceProfile(new URL(request.url).searchParams.get('sourceId'))],
    ['rows', ['GET', 'HEAD'], request => { const url = new URL(request.url); return service.listRows({ sourceId: url.searchParams.get('sourceId'), table: url.searchParams.get('table'), offset: url.searchParams.get('offset'), limit: url.searchParams.get('limit'), q: url.searchParams.get('q') }) }],
    ['sources', ['GET', 'HEAD', 'POST'], async request => request.method === 'POST' ? service.registerSource(await request.json()) : service.listSources()],
  ]
  for (const [path, methods, handler] of routes) ctx.effect(() => ctx.connection.fetch.register({ path: ELECTRONIC_PREFIX + path, methods, requestBody: 'buffered', async fetch(request) {
    try { return Response.json(await handler(request), { headers: { 'cache-control': 'no-store' } }) }
    catch (error) { return Response.json({ ok: false, error: error.code || 'electronic_operation_failed', message: error.message }, { status: error.status || 400 }) }
  } }))
  return service
}
