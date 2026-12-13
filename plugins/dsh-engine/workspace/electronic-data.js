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
import { pathToFileURL } from 'node:url'
import { setImmediate as yieldPage } from 'node:timers/promises'
import { readZip } from './extract.mjs'
import { runOcrWorker } from './intake-document.js'
import { loopback } from './research.js'

export const ELECTRONIC_PREFIX = '/api/juscite-workspace/electronic/'

/** 与原查看器一致的预览限制：每页 80 行；列不截断存储，展示上限由查看器选择。 */
export const PREVIEW_ROWS_PER_PAGE = 80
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

/** 解析 OOXML 全部工作表：单元格保类型（number/boolean/string/formula/error/empty）。 */
function parseXlsx(buffer) {
  const entries = readZip(buffer)
  const styles=entries.get('xl/styles.xml')?.toString('utf8')??''
  const formats=new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map(([tag])=>[
    /\bnumFmtId="(\d+)"/.exec(tag)?.[1],unescapeXml(/\bformatCode="([^"]*)"/.exec(tag)?.[1]??'')]))
  const cellStyles=/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1]??''
  const numbers=[...cellStyles.matchAll(/<xf\b[^>]*>/g)].map(([tag])=>/\bnumFmtId="(\d+)"/.exec(tag)?.[1])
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
    for (const rowMatch of xml.matchAll(/<row\b[^>]*\br="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rowNumber = Number(rowMatch[1])
      if (rowNumber > MAX_PARSE_ROWS) { truncated=true; break }
      maxRow = Math.max(maxRow, rowNumber)
      for (const cellMatch of (rowMatch[2]??'').matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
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
        const formula = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(body)
        const style = /\bs="(\d+)"/.exec(cellMatch[1])?.[1]
        if (style!==undefined) {
          cell.styleIndex=Number(style)
          const id=numbers[cell.styleIndex]
          if (id) cell.numberFormat=formats.get(id)??'内置 #'+id
          if (rawValue && (/^(1[4-9]|2[0-2]|4[5-7])$/.test(id)||/[ydhs]/i.test(formats.get(id)??''))) {
            cell.rawTime=rawValue
            cell.dateSystem=/\bdate1904="(?:1|true)"/.test(workbook)?1904:1900
          }
        }
        if (type==='d') cell = {...cell,c:'string',rawTime:rawValue}
        if (formula) cell = {...cell,c:'formula',formula:unescapeXml(formula[1]),cached:cell.v,recalculated:false}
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

function checkSealed(path) {
  if (['-journal','-wal','-shm'].some(suffix=>existsSync(path+suffix))) {
    fail('electronic_unsealed_database','数据库有活动日志，请关闭写入并登记完整静态副本',503)
  }
}
function openSqlite(path) {
  const db = new DatabaseSync(pathToFileURL(path).href+'?mode=ro&immutable=1',{readOnly:true})
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    return db
  } catch(error) { db.close(); throw error }
}

const sqlName = name => '"'+name.replaceAll('"','""')+'"'
function sqliteTables(db) {
  return db.prepare("SELECT name,wr FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map(({name,wr})=>{
      const columns=db.prepare('SELECT name,type,pk FROM pragma_table_info(?) ORDER BY cid').all(name)
      const rowCount=db.prepare('SELECT COUNT(*) AS n FROM '+sqlName(name)).get().n
      return {name,columns,rowCount,withoutRowid:!!wr,parseBoundary:{rowsScanned:rowCount,truncated:false}}
    })
}

function sqliteCell(value,column) {
  if (value===null) return {v:null,c:'empty'}
  if (value instanceof Uint8Array) return {v:Buffer.from(value).toString('base64'),c:'blob'}
  if (typeof value==='bigint') {
    if (/^bool(ean)?$/i.test(column.type) && (value===0n||value===1n)) return {v:value===1n,c:'boolean',raw:Number(value)}
    if (!Number.isSafeInteger(Number(value))) return {v:String(value),c:'integer64'}
    value=Number(value)
  }
  if (typeof value==='string' && value.includes('\uFFFD')) fail('electronic_encoding_invalid','文本编码损坏，不能可靠定位',422)
  if (typeof value==='number' && !Number.isFinite(value)) fail('electronic_non_finite','存在不可表示数值',422)
  return {v:value,c:typeof value,...(/date|time/i.test(column.type)?{rawTime:value}:{})}
}

export function createElectronicDataService({ dataDir } = {}) {
  if (!isAbsolute(dataDir || '')) fail('electronic_storage_unavailable', '电子数据存储目录尚未配置', 503)
  const registryDir = join(dataDir, 'electronic'), registryPath = join(registryDir, 'sources.json')
  mkdirSync(registryDir, { recursive: true })
  const loadRegistry = () => {
    try { const rows = JSON.parse(readFileSync(registryPath, 'utf8')); return Array.isArray(rows.sources) ? rows : { sources: [] } }
    catch (error) { if (error.code==='ENOENT') return {sources:[]}; fail('electronic_registry_unavailable','电子源登记簿不可读',503) }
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
    if (source.superseded) fail('electronic_source_changed','来源已换版',409)
    return source
  }

  /** 读回时校验原件仍在且字节未变；变了就拒绝读面（封存态如实报）。 */
  const verifySource = source => {
    if (!existsSync(source.path)) fail('electronic_source_missing', '原件文件已不在所选路径；请重新登记', 404)
    if (realpathSync(source.path)!==source.path) fail('electronic_source_changed','原件路径已改向',409)
    if (source.kind==='sqlite') checkSealed(source.path)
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
    const owner = typeof caseId==='string' && caseId ? caseId : null
    const active = registry.sources.find(entry => !entry.superseded && entry.path===resolved && entry.caseId===owner)
    if (active?.fingerprint===fingerprint) return {ok:true,source:active,reused:true}
    const revision = (active?.revision??0)+1
    if (active) active.superseded=true
    const source = {
      id:createHash('sha256').update(JSON.stringify([owner,resolved,revision,fingerprint])).digest('hex').slice(0,16),
      caseId:owner,
      displayName: basename(resolved), fileName: basename(resolved), path: resolved,
      sizeBytes: info.size, fingerprint, kind, supported: kind !== null,
      revision, registeredAt: now(),
    }
    registry.sources.push(source); saveRegistry(registry)
    return { ok: true, source }
  }

  const listSources = () => ({ ok: true, sources: loadRegistry().sources.filter(entry => !entry.superseded) })

  /** 表画像：表名/真实行数/列名/解析边界；未支持格式只封存源/指纹/来源。 */
  const inspect = async (mode,input,signal) => {
    signal?.throwIfAborted()
    const source=readSource(input.sourceId)
    const {path,...publicSource}=source
    const base={ok:true,source:publicSource,sourceId:source.id,revision:source.revision,kind:source.kind,
      supported:source.supported,preview:{rowsPerPage:PREVIEW_ROWS_PER_PAGE}}
    if (!source.supported) {
      if (mode!=='profile') fail('electronic_source_unsupported','此格式仅封存来源',422)
      return {...base,message:'未支持格式：仅封存来源。'}
    }
    const offset=Number(input.offset??0),limit=Number(input.limit??PREVIEW_ROWS_PER_PAGE),q=String(input.q??'')
    if (!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>500) fail('electronic_range_invalid','分页须为正整数，每页至多 500 行')
    if (mode==='search' && !q) fail('electronic_query_required','缺少检索词')
    if (input.revision!=null && Number(input.revision)!==source.revision) fail('electronic_source_changed','来源版本不符',409)
    const name=input.table
    let db
    try {
      verifySource(source)
      let page
      if (source.kind==='csv') {
        if (name && name!=='csv') fail('electronic_table_not_found','表不存在',404)
        page=await runOcrWorker({mode,source:path,table:'csv',offset,limit,q},{signal})
      } else {
        const sqlite=source.kind==='sqlite'
        if (sqlite) db=openSqlite(path)
        const sheets=sqlite?[]:parseXlsx(readFileSync(path))
        const tables=sqlite?sqliteTables(db):sheets.map(sheet=>({name:sheet.name,rowCount:sheet.rowCount,
          columns:sheet.header.map(name=>({name,type:'mixed'})),
          parseBoundary:{rowsScanned:sheet.rowCount+1,truncated:sheet.truncated}}))
        if (mode==='profile') { signal?.throwIfAborted();verifySource(source);return {...base,tables} }
        const index=name?tables.findIndex(t=>t.name===name):0
        const table=tables[index]
        if (!table) fail('electronic_table_not_found','表不存在',404)
        const {columns,rowCount}=table
        let records
        if (sqlite) {
          const order=table.withoutRowid?columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>sqlName(c.name)).join(','):
            ['rowid','_rowid_','oid'].find(key=>!columns.some(c=>c.name.toLowerCase()===key))
          if (!order) fail('electronic_order_unavailable','无法确定原始行序',422)
          const sql='SELECT '+columns.map(c=>sqlName(c.name)).join(',')+' FROM '+sqlName(table.name)+' ORDER BY '+order
          const stmt=db.prepare(sql)
          stmt.setReadBigInts(true)
          stmt.setReturnArrays(true)
          records=stmt.iterate()
        }
        const rows=[]
        let matched=0
        const needle=q.toLocaleLowerCase()
        for (let i=0;i<rowCount;i++) {
          if (i%128===0) await yieldPage(undefined,{signal})
          const originalRowNumber=i+(sqlite?1:2)
          const record=records?.next().value
          if (!needle && i<offset) continue
          const values=sqlite?record.map((value,col)=>sqliteCell(value,columns[col])):
            columns.map((_,col)=>sheets[index].grid.get(originalRowNumber)?.get(col)??{v:null,c:'empty'})
          if (needle && !values.some(cell=>[cell.v,cell.formula,cell.raw].some(value=>value!=null&&String(value).toLocaleLowerCase().includes(needle)))) continue
          if (needle && matched++<offset) continue
          if (rows.length<limit) rows.push({originalRowNumber,values})
          if (!needle && rows.length===limit) break
        }
        page={table:table.name,columns,total:rowCount,matchedTotal:needle?matched:null,rows,parseBoundary:table.parseBoundary}
      }
      signal?.throwIfAborted()
      verifySource(source)
      if (mode==='profile') return {...base,...page}
      const rows=page.rows.map(row=>({...row,sourceId:source.id,revision:source.revision,table:page.table}))
      const next=offset+rows.length
      const truncated=next<(page.matchedTotal??page.total)
      return {...base,...page,rows,offset,displayed:rows.length,truncated,nextOffset:truncated?next:null,
        ...(q?{search:{query:q,truncated}}:{}),note:'本机分页预览，受每页上限约束，使用前请核对原件。'}
    } catch(error) {
      signal?.throwIfAborted()
      if (error.status) throw error
      fail('electronic_parse_failed','无法读取或解码该数据源，请检查是否已损坏或加密',503)
    } finally {db?.close()}
  }
  return {registerSource,listSources,readSource,
    getSourceProfile:(sourceId,signal)=>inspect('profile',{sourceId},signal),
    listRows:(input,signal)=>inspect(input.q?'search':'rows',input,signal),
    searchRows:(input,signal)=>inspect('search',input,signal)}
}

export function mountElectronicDataRoutes(ctx, options = {}) {
  const service = createElectronicDataService(options)
  const access = async (caseId,request,action='view')=>{
    if (process.env.JUSCITE_TEAM_MODE!=='1') return
    if (!caseId) fail('electronic_case_required','团队模式须先选择案件',403)
    const result=await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check',{
      method:'POST',body:{resourceType:'case',resourceId:caseId,action},
      requestHeaders:new Headers(ctx.connection.requestHeaders?.()??request.headers),signal:request.signal})
    if (!result.allowed || result.caseId!==caseId) fail('electronic_case_denied','案件不可访问',403)
  }
  const routes = [
    ...['profile','rows','search'].map(mode=>[mode,['GET','HEAD'],async request=>{
      const input=Object.fromEntries(new URL(request.url).searchParams)
      const source=service.readSource(input.sourceId)
      if (input.caseId && input.caseId!==source.caseId) fail('electronic_case_denied','来源不属于此案',403)
      await access(source.caseId,request)
      return mode==='profile'?service.getSourceProfile(input.sourceId,request.signal):
        mode==='rows'?service.listRows(input,request.signal):service.searchRows(input,request.signal)
    }]),
    ['sources',['GET','HEAD','POST'],async request=>{
      if (request.method==='POST') {
        const input=await request.json()
        await access(input.caseId,request,'edit')
        return service.registerSource(input)
      }
      const caseId=new URL(request.url).searchParams.get('caseId')
      await access(caseId,request)
      const {sources}=service.listSources()
      return {ok:true,sources:sources.filter(source=>!caseId||source.caseId===caseId)}
    }],
  ]
  for (const [path, methods, handler] of routes) ctx.effect(() => ctx.connection.fetch.register({ path: ELECTRONIC_PREFIX + path, methods, requestBody: 'buffered', async fetch(request) {
    try { return Response.json(await handler(request), { headers: { 'cache-control': 'no-store' } }) }
    catch (error) {
      if (request.signal.aborted) return Response.json({ok:false,error:'electronic_cancelled'},{status:499})
      return Response.json({ok:false,error:error.code||'electronic_operation_failed',message:error.message},
        {status:error.status||error.workspaceStatus||400})
    }
  } }))
  return service
}
