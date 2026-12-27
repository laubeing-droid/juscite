import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setImmediate as yieldPage } from 'node:timers/promises'
import { readZip } from '../extract.mjs'
import { runOcrWorker } from '../intake-document.js'
import { SKIP_DIRS, nowIso, sha256Hex, throwFail } from '../lib/shared.js'

export const ELECTRONIC_PREFIX = '/api/juscite-workspace/electronic/'
export const PREVIEW_ROWS_PER_PAGE = 80
export const MAX_SOURCE_BYTES = 64 * 1024 * 1024
export const SUPPORTED_EXTENSIONS = new Map([
  ['.csv', 'csv'], ['.xlsx', 'xlsx'], ['.xlsm', 'xlsx'],
  ['.sqlite', 'sqlite'], ['.sqlite3', 'sqlite'], ['.db', 'sqlite'],
])
const MAX_PARSE_ROWS = 100000
const SCAN_MAX_FILES = 500
const SCAN_MAX_DEPTH = 4

export const failEdata = (code, message, status = 400) => throwFail(code, status, message)

function unescapeXml(value) {
  return value
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_a, c) => String.fromCodePoint(Number(c)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_a, c) => String.fromCodePoint(Number.parseInt(c, 16)))
    .replace(/&amp;/g, '&')
}

function columnIndex(reference) {
  const letters = /^[A-Z]+/.exec(reference)?.[0] ?? ''
  let index = 0
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64)
  return index - 1
}

function parseXlsxCell(attrs, body, ctx) {
  const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n'
  const rawValue = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
  let cell
  if (type === 's') cell = { v: ctx.strings[Number(rawValue)] ?? '', c: 'string' }
  else if (type === 'inlineStr') cell = { v: [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(e => unescapeXml(e[1])).join(''), c: 'string' }
  else if (type === 'b') cell = { v: rawValue === '1', c: 'boolean' }
  else if (type === 'str') cell = { v: unescapeXml(rawValue ?? ''), c: 'formula' }
  else if (type === 'e') cell = { v: unescapeXml(rawValue ?? ''), c: 'error' }
  else if (rawValue === undefined || rawValue === '') cell = { v: null, c: 'empty' }
  else { const num = Number(rawValue); cell = { v: Number.isFinite(num) ? num : unescapeXml(rawValue), c: 'number' } }
  const style = /\bs="(\d+)"/.exec(attrs)?.[1]
  if (style !== undefined) {
    cell.styleIndex = Number(style)
    const id = ctx.numbers[cell.styleIndex]
    if (id) cell.numberFormat = ctx.formats.get(id) ?? '内置 #' + id
    if (rawValue && (/^(1[4-9]|2[0-2]|4[5-7])$/.test(id) || /[ydhs]/i.test(ctx.formats.get(id) ?? ''))) {
      cell.rawTime = rawValue
      cell.dateSystem = ctx.dateSystem
    }
  }
  if (type === 'd') cell = { ...cell, c: 'string', rawTime: rawValue }
  const formula = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(body)
  return formula ? { ...cell, c: 'formula', formula: unescapeXml(formula[1]), cached: cell.v, recalculated: false } : cell
}

function parseXlsxSheet(name, xml, ctx) {
  const grid = new Map()
  let maxRow = 0, maxColumn = 0, scanned = 0, truncated = false
  for (const rowMatch of xml.matchAll(/<row\b[^>]*\br="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNumber = Number(rowMatch[1])
    if (rowNumber > MAX_PARSE_ROWS) { truncated = true; break }
    maxRow = Math.max(maxRow, rowNumber)
    for (const cellMatch of (rowMatch[2] ?? '').matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+\d+)"/.exec(cellMatch[1])?.[1]
      if (ref === undefined) continue
      const col = columnIndex(ref)
      maxColumn = Math.max(maxColumn, col + 1)
      if (!grid.has(rowNumber)) grid.set(rowNumber, new Map())
      grid.get(rowNumber).set(col, parseXlsxCell(cellMatch[1], cellMatch[2] ?? '', ctx))
    }
    if (++scanned >= MAX_PARSE_ROWS) { truncated = true; break }
  }
  const header = []
  const firstRow = grid.get(1)
  if (firstRow) for (const [col, cell] of firstRow) header[col] = String(cell.v ?? '')
  for (let col = 0; col < maxColumn; col += 1) if (!header[col]) header[col] = `列${col + 1}`
  return { name, grid, header, rowCount: Math.max(0, maxRow - 1), columnCount: maxColumn, truncated }
}

export function parseXlsx(buffer) {
  const entries = readZip(buffer)
  const styles = entries.get('xl/styles.xml')?.toString('utf8') ?? ''
  const formats = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map(([t]) => [
    /\bnumFmtId="(\d+)"/.exec(t)?.[1], unescapeXml(/\bformatCode="([^"]*)"/.exec(t)?.[1] ?? ''),
  ]))
  const cellStyles = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? ''
  const numbers = [...cellStyles.matchAll(/<xf\b[^>]*>/g)].map(([t]) => /\bnumFmtId="(\d+)"/.exec(t)?.[1])
  const sharedXml = entries.get('xl/sharedStrings.xml')
  const strings = sharedXml ? [...sharedXml.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map(m => [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(e => unescapeXml(e[1])).join('')) : []
  const workbook = entries.get('xl/workbook.xml')?.toString('utf8')
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8')
  if (workbook === undefined || relsXml === undefined) throw new Error('xlsx 结构不完整（缺少 workbook 或关系文件）')
  const rels = [...relsXml.matchAll(/<Relationship[^>]*\/>/g)]
  const relTarget = rid => {
    const rel = rels.find(e => /Id="([^"]+)"/.exec(e[0])?.[1] === rid)
    return rel ? /Target="([^"]+)"/.exec(rel[0])?.[1] : undefined
  }
  const sheets = []
  for (const m of workbook.matchAll(/<sheet[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"[^>]*\/>/g)) {
    const target = relTarget(m[2])
    const path = target === undefined ? undefined : 'xl/' + String(target).replace(/^\//, '').replace(/^xl\//, '')
    if (path !== undefined && entries.get(path) !== undefined) sheets.push({ name: unescapeXml(m[1]), path })
  }
  if (!sheets.length) throw new Error('xlsx 结构不完整（找不到工作表）')
  const ctx = { strings, formats, numbers, dateSystem: /\bdate1904="(?:1|true)"/.test(workbook) ? 1904 : 1900 }
  return sheets.map(s => parseXlsxSheet(s.name, entries.get(s.path).toString('utf8'), ctx))
}

export function checkSealed(path) {
  if (['-journal', '-wal', '-shm'].some(suffix => existsSync(path + suffix))) {
    failEdata('electronic_unsealed_database', '数据库有活动日志，请关闭写入并登记完整静态副本', 503)
  }
}

export function openSqlite(path) {
  const db = new DatabaseSync(pathToFileURL(path).href + '?mode=ro&immutable=1', { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    return db
  } catch (error) { db.close(); throw error }
}

const sqlName = name => '"' + name.replaceAll('"', '""') + '"'

function sqliteTables(db) {
  return db.prepare("SELECT name,wr FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map(({ name, wr }) => {
      const columns = db.prepare('SELECT name,type,pk FROM pragma_table_info(?) ORDER BY cid').all(name)
      const rowCount = db.prepare('SELECT COUNT(*) AS n FROM ' + sqlName(name)).get().n
      return { name, columns, rowCount, withoutRowid: !!wr, parseBoundary: { rowsScanned: rowCount, truncated: false } }
    })
}

function sqliteCell(value, column) {
  if (value === null) return { v: null, c: 'empty' }
  if (value instanceof Uint8Array) return { v: Buffer.from(value).toString('base64'), c: 'blob' }
  if (typeof value === 'bigint') {
    if (/^bool(ean)?$/i.test(column.type) && (value === 0n || value === 1n)) return { v: value === 1n, c: 'boolean', raw: Number(value) }
    if (!Number.isSafeInteger(Number(value))) return { v: String(value), c: 'integer64' }
    value = Number(value)
  }
  if (typeof value === 'string' && value.includes('\uFFFD')) failEdata('electronic_encoding_invalid', '文本编码损坏，不能可靠定位', 422)
  if (typeof value === 'number' && !Number.isFinite(value)) failEdata('electronic_non_finite', '存在不可表示数值', 422)
  return { v: value, c: typeof value, ...(/date|time/i.test(column.type) ? { rawTime: value } : {}) }
}

export function parseCsvText(text) {
  const rows = []
  let row = [], field = '', quoted = false, sawAny = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i += 1 } else quoted = false }
      else field += ch
    } else if (ch === '"' && field === '') { quoted = true; sawAny = true }
    else if (ch === ',') { row.push(field); field = ''; sawAny = true }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1
      row.push(field); rows.push(row); row = []; field = ''; sawAny = false
    } else { field += ch; sawAny = true }
  }
  if (sawAny || field !== '' || row.length) { row.push(field); rows.push(row) }
  while (rows.length && rows[rows.length - 1].every(v => v === '')) rows.pop()
  return rows
}

function scanParseFile(kind, filePath) {
  const info = statSync(filePath)
  if (info.size > MAX_SOURCE_BYTES) failEdata('electronic_file_too_large', '文件超过 64 MB 解析上限', 422)
  if (kind === 'csv') {
    const buffer = readFileSync(filePath)
    const raw = buffer.toString('utf8')
    const decoded = raw.includes('\uFFFD')
      ? { text: new TextDecoder('gb18030').decode(buffer), encoding: 'gb18030' }
      : { text: raw.replace(/^\uFEFF/, ''), encoding: 'utf-8' }
    const grid = parseCsvText(decoded.text)
    const header = grid[0] ?? []
    const width = Math.max(header.length, ...grid.map(r => r.length), 0)
    const columns = Array.from({ length: width }, (_, i) => ({ name: header[i] || ('列' + (i + 1)), type: 'text' }))
    const rowCount = Math.max(0, grid.length - 1)
    return { encoding: decoded.encoding, rowCount, tables: [{ name: 'csv', rowCount, columns }] }
  }
  if (kind === 'xlsx') {
    const tables = parseXlsx(readFileSync(filePath)).map(s => ({
      name: s.name, rowCount: s.rowCount, truncated: s.truncated,
      columns: s.header.map(name => ({ name, type: 'mixed' })),
    }))
    return { rowCount: tables.reduce((s, t) => s + t.rowCount, 0), tables }
  }
  checkSealed(filePath)
  const db = openSqlite(filePath)
  try {
    const tables = sqliteTables(db).map(t => ({
      name: t.name, rowCount: t.rowCount, withoutRowid: t.withoutRowid,
      columns: t.columns.map(c => ({ name: c.name, type: c.type || 'mixed', pk: c.pk || 0 })),
    }))
    return { rowCount: tables.reduce((s, t) => s + t.rowCount, 0), tables }
  } finally { db.close() }
}

function resolveScanRoot(caseRoot, subpath) {
  if (typeof caseRoot !== 'string' || !isAbsolute(caseRoot)) failEdata('electronic_scan_root_required', '请选择案件根目录的绝对路径')
  let root, rootInfo
  try { root = realpathSync(caseRoot) } catch (e) { failEdata('electronic_scan_root_missing', '案件根目录不存在或不可访问（' + (e?.code || 'stat') + '）', 404) }
  try { rootInfo = statSync(root) } catch (e) { failEdata('electronic_scan_root_unreadable', '案件根目录不可读（' + (e?.code || 'stat') + '）', 403) }
  if (!rootInfo.isDirectory()) failEdata('electronic_scan_root_invalid', '案件根目录不是目录')
  let start = root
  if (typeof subpath === 'string' && subpath.trim() !== '' && subpath.trim() !== '.') {
    const resolved = resolve(root, subpath.trim()), rel = relative(root, resolved)
    if (rel.startsWith('..') || isAbsolute(rel)) failEdata('electronic_scan_outside_root', '只允许扫描案件根目录内的子目录；未遍历根外路径', 403)
    let real
    try { real = realpathSync(resolved) } catch (e) { failEdata('electronic_scan_subpath_missing', '所选子目录不存在（' + (e?.code || 'stat') + '）', 404) }
    if (real !== root && !real.startsWith(root + sep)) failEdata('electronic_scan_outside_root', '子目录链接指向案件根外；未遍历根外路径', 403)
    if (!statSync(real).isDirectory()) failEdata('electronic_scan_subpath_not_dir', '所选子路径不是目录')
    start = real
  }
  return { root, start }
}

function walkScanDir(root, start) {
  const warnings = [], files = [], queue = [{ dir: start, depth: 0 }]
  while (queue.length > 0 && files.length < SCAN_MAX_FILES) {
    const { dir, depth } = queue.shift()
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch (e) {
      warnings.push({ path: relative(root, dir).split(sep).join('/') || '.', code: e.code || 'EACCES', outcome: 'unreadable', message: '目录不可读；未把其中内容当作删除' })
      continue
    }
    for (const entry of entries) {
      if (files.length >= SCAN_MAX_FILES) break
      if (SKIP_DIRS.has(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        let real
        try { real = realpathSync(full) } catch { warnings.push({ path: relative(root, full).split(sep).join('/'), code: 'link_broken', outcome: 'skipped', message: '悬空链接，未遍历' }); continue }
        if (real !== root && !real.startsWith(root + sep)) { warnings.push({ path: relative(root, full).split(sep).join('/'), code: 'link_outside_root', outcome: 'skipped', message: '链接指向案件根外，未遍历' }); continue }
      }
      if (entry.isDirectory()) { if (depth + 1 <= SCAN_MAX_DEPTH) queue.push({ dir: full, depth: depth + 1 }); continue }
      if (entry.isFile()) files.push(full)
    }
  }
  return { files, warnings }
}

export function scanElectronicDirectory(caseRoot, subpath = '') {
  const { root, start } = resolveScanRoot(caseRoot, subpath)
  const { files, warnings } = walkScanDir(root, start)
  const sources = []
  for (const full of files) {
    const rel = relative(root, full).split(sep).join('/')
    let info
    try { info = statSync(full) } catch (e) {
      sources.push({ sourceId: null, revision: null, path: rel, name: basename(full), format: 'unknown', status: 'failed', parse: 'failed', error: e.code || 'stat_failed', message: '文件不可读；保留失败路径，未当作删除' })
      continue
    }
    if (!info.isFile()) continue
    const ext = extname(full).toLowerCase(), kind = SUPPORTED_EXTENSIONS.get(ext) ?? null
    const sourceId = sha256Hex(JSON.stringify([process.platform === 'win32' ? full.toLowerCase() : full, info.size, Math.trunc(info.mtimeMs)])).slice(0, 16)
    const row = { sourceId, revision: 1, path: rel, name: basename(full), format: kind ?? (ext ? ext.slice(1) : 'binary'), sizeBytes: info.size, mtimeMs: Math.trunc(info.mtimeMs), status: 'registered', parse: 'unsupported' }
    if (kind) {
      try {
        const parsed = scanParseFile(kind, full)
        Object.assign(row, { status: 'parsed', parse: 'parsed', rowCount: parsed.rowCount, tables: parsed.tables, ...(parsed.encoding ? { encoding: parsed.encoding } : {}) })
      } catch (e) {
        Object.assign(row, { status: 'failed', parse: 'failed', error: e.code || 'electronic_parse_failed', message: String(e?.message || '解析失败；保留原项，未当作删除').slice(0, 300) })
      }
    }
    sources.push(row)
  }
  const counts = {
    total: sources.length,
    parsed: sources.filter(r => r.status === 'parsed').length,
    unsupported: sources.filter(r => r.parse === 'unsupported').length,
    failed: sources.filter(r => r.status === 'failed').length,
  }
  return { ok: true, caseRoot: root, subpath: start === root ? '' : relative(root, start).split(sep).join('/'), scannedAt: nowIso(), truncated: files.length >= SCAN_MAX_FILES, counts, sources, warnings }
}

async function readNonCsvPage(source, db, opts, signal) {
  const sqlite = source.kind === 'sqlite'
  const sheets = sqlite ? [] : parseXlsx(readFileSync(source.path))
  const tables = sqlite ? sqliteTables(db) : sheets.map(s => ({
    name: s.name, rowCount: s.rowCount, columns: s.header.map(n => ({ name: n, type: 'mixed' })),
    parseBoundary: { rowsScanned: s.rowCount + 1, truncated: s.truncated },
  }))
  if (opts.mode === 'profile') return { tables }
  const index = opts.name ? tables.findIndex(t => t.name === opts.name) : 0
  const table = tables[index]
  if (!table) failEdata('electronic_table_not_found', '表不存在', 404)
  const { columns, rowCount } = table
  let records
  if (sqlite) {
    const order = table.withoutRowid
      ? columns.filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => sqlName(c.name)).join(',')
      : ['rowid', '_rowid_', 'oid'].find(k => !columns.some(c => c.name.toLowerCase() === k))
    if (!order) failEdata('electronic_order_unavailable', '无法确定原始行序', 422)
    const stmt = db.prepare('SELECT ' + columns.map(c => sqlName(c.name)).join(',') + ' FROM ' + sqlName(table.name) + ' ORDER BY ' + order)
    stmt.setReadBigInts(true); stmt.setReturnArrays(true); records = stmt.iterate()
  }
  const rows = [], needle = opts.q.toLocaleLowerCase()
  let matched = 0
  for (let i = 0; i < rowCount; i++) {
    if (i % 128 === 0) await yieldPage(undefined, { signal })
    const originalRowNumber = i + (sqlite ? 1 : 2)
    const record = records?.next().value
    if (!needle && i < opts.offset) continue
    const values = sqlite
      ? record.map((v, col) => sqliteCell(v, columns[col]))
      : columns.map((_, col) => sheets[index].grid.get(originalRowNumber)?.get(col) ?? { v: null, c: 'empty' })
    if (needle && !values.some(c => [c.v, c.formula, c.raw].some(v => v != null && String(v).toLocaleLowerCase().includes(needle)))) continue
    if (needle && matched++ < opts.offset) continue
    if (rows.length < opts.limit) rows.push({ originalRowNumber, values })
    if (!needle && rows.length === opts.limit) break
  }
  return { table: table.name, columns, total: rowCount, matchedTotal: needle ? matched : null, rows, parseBoundary: table.parseBoundary }
}

export async function inspectElectronicSource(readSource, verifySource, mode, input, signal) {
  signal?.throwIfAborted()
  const source = readSource(input.sourceId)
  const { path, ...publicSource } = source
  const base = { ok: true, source: publicSource, sourceId: source.id, revision: source.revision, kind: source.kind, supported: source.supported, preview: { rowsPerPage: PREVIEW_ROWS_PER_PAGE } }
  if (!source.supported) {
    if (mode !== 'profile') failEdata('electronic_source_unsupported', '此格式仅封存来源', 422)
    return { ...base, message: '未支持格式：仅封存来源。' }
  }
  const offset = Number(input.offset ?? 0), limit = Number(input.limit ?? PREVIEW_ROWS_PER_PAGE), q = String(input.q ?? '')
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) failEdata('electronic_range_invalid', '分页须为正整数，每页至多 500 行')
  if (mode === 'search' && !q) failEdata('electronic_query_required', '缺少检索词')
  if (input.revision != null && Number(input.revision) !== source.revision) failEdata('electronic_source_changed', '来源版本不符', 409)
  let db
  try {
    verifySource(source)
    let page
    if (source.kind === 'csv') {
      if (input.table && input.table !== 'csv') failEdata('electronic_table_not_found', '表不存在', 404)
      page = await runOcrWorker({ mode, source: path, table: 'csv', offset, limit, q }, { signal })
    } else {
      if (source.kind === 'sqlite') db = openSqlite(path)
      page = await readNonCsvPage(source, db, { mode, name: input.table, offset, limit, q }, signal)
    }
    signal?.throwIfAborted(); verifySource(source)
    if (mode === 'profile') return { ...base, ...page }
    const rows = page.rows.map(row => ({ ...row, sourceId: source.id, revision: source.revision, table: page.table }))
    const next = offset + rows.length, truncated = next < (page.matchedTotal ?? page.total)
    return { ...base, ...page, rows, offset, displayed: rows.length, truncated, nextOffset: truncated ? next : null, ...(q ? { search: { query: q, truncated } } : {}), note: '本机分页预览，受每页上限约束，使用前请核对原件。' }
  } catch (error) {
    signal?.throwIfAborted()
    if (error.status) throw error
    failEdata('electronic_parse_failed', '无法读取或解码该数据源，请检查是否已损坏或加密', 503)
  } finally { db?.close() }
}
