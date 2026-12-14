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
 * 逐页/逐表回查（P01-W01）：`extractFileDetailed` 在现契约之上提供逐页文本（PDF 页级
 * 路由：文本层页走本地快路，无文本层页交给注入的本机 OCR，无引擎时如实标 needs_ocr）、
 * 逐表结构（工作表名/坐标/空列/公式显示值，来自随包 doc-worker worker）、脚注与解析覆盖标注；
 * 老 .doc 走 worker 的 word-extractor 不再要求另存。远程解析后端（docling/warp/
 * docxodus/llamaparse，A1320）的所有 fetch 走调用方注入的出站授权通道，默认 local。
 *
 * @module @juscite/dsh-workspace/extract
 */

import { layoutPageText } from './pdf-text-order.mjs'
import { assessExtractionQuality } from './upstream/redline/extraction-quality.js'
import { createHash, randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { parseDoclingChunk } from './upstream/opencontracts/parsers/docling_parser_rest.mjs'
import { parseWarpIngest } from './upstream/opencontracts/parsers/warp_ingest_parser.mjs'
import { parseDocxodus } from './upstream/opencontracts/parsers/docxodus_parser.mjs'
import { parseLlamaParse } from './upstream/opencontracts/parsers/llamaparse_parser.mjs'

/** Hard cap for one parsed file. */
export const MAX_EXTRACT_BYTES = 20 * 1024 * 1024

/** 解析器版本标注（A0636：材料状态机与结果都带这个版本）. */
export const doc-worker_EXTRACTOR_VERSION = 'doc-worker-worker/1'

/** worker 解析的扩展名（doc-worker 结构化解析：Office/PDF 已单列/B1 的 EPUB/PPTX/HTML）.
 * 文本类（txt/md/markdown/csv）不进 worker：worker 的 txtParser 硬解 UTF-8，
 * 会丢掉现 decodeText 的 GBK 回退（编码契约以现 extractFile 为准，K0066 不接受该功能损失）。 */
const WORKER_EXTENSIONS = new Set([
  '.xls', '.xlsx', '.doc', '.docx', '.epub', '.pptx', '.html', '.htm',
])

/** 远程解析后端名（A1320；远程须显式选择且出示站授权）. */
const REMOTE_BACKENDS = new Set(['docling', 'warp', 'docxodus', 'llamaparse'])

const doc-workerWorkerPath = fileURLToPath(new URL('./parsing/doc-worker/documentWorker.js', import.meta.url))
const doc-workerVendorPath = fileURLToPath(new URL('./vendor/doc-worker-worker', import.meta.url))

/** A0636 revision 键：同一字节内容同一键（sha256 前 16 hex）. */
export function revisionKey(buffer) {
  return createHash('sha256').update(buffer).digest('hex').slice(0, 16)
}

/**
 * 隔离子进程运行 doc-worker documentWorker（Node IPC 收发）。
 * 90 秒超时与 options.signal 取消时 kill 子进程并具名报错。
 * @param {string} filePath - 已落盘的临时文件路径.
 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [options]
 * @returns {Promise<{ kind: 'document'|'pageText'|'pageItems', payload: object }>}
 */
export {summarizeTabularText,isSpreadsheetFilename} from './tabular-digest.js'
export async function tabularView(bytes,filename,signal){
  const extension=extname(filename).toLowerCase()
  if(!['.xlsx','.xls','.xlsm','.csv','.tsv'].includes(extension)||bytes.length>MAX_EXTRACT_BYTES)throw Error('表格过大或格式无效')
  const directory=await mkdtemp(join(tmpdir(),'juscite-sheet-'))
  try{
    const source=join(directory,'source'+extension)
    await writeFile(source,bytes,{mode:0o600,signal})
    return (await rundoc-workerWorker(source,{signal,type:'tabular',filename})).payload
  }finally{await rm(directory,{recursive:true,force:true})}
}
async function rundoc-workerWorker(filePath, { signal, timeoutMs = 90_000, type='parse', filename } = {}) {
  const workerError = (code, message) => Object.assign(new Error(message), { code })
  signal?.throwIfAborted()
  const requestId = randomUUID()
  const child = fork(doc-workerWorkerPath, [], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    windowsHide: true,
    ...(type==='tabular'?{execArgv:[...process.execArgv,'--max-old-space-size=384']}:{}),
    env: { ...process.env, NODE_PATH: doc-workerVendorPath },
  })
  return await new Promise((resolve, reject) => {
    let stderr = ''
    let timedOut = false
    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      if(!child.kill()&&child.exitCode===null&&child.signalCode===null)reject(workerError('extract_worker_stop_failed','子进程结束未确认'))
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, timeoutMs)
    signal?.addEventListener('abort', kill, { once: true })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk) => {
      stderr += chunk
      if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(workerError('extract_worker_unavailable', `解析 worker 无法启动：${error.message}`))
    })
    child.on('message', (message) => {
      if (message?.id !== requestId || timedOut || signal?.aborted) return
      clearTimeout(timer)
      signal?.removeEventListener('abort', kill)
      kill()
      if (message.ok) {
        resolve(message.result)
        return
      }
      reject(workerError(`extract_worker_${message.error?.code ?? 'UNKNOWN_ERROR'}`,
        `解析 worker 失败（${message.error?.code ?? 'UNKNOWN_ERROR'}）：${message.error?.message ?? '未知原因'}`))
    })
    child.on('close', (code, signalName) => {
      signal?.removeEventListener('abort', kill)
      clearTimeout(timer)
      if (signal?.aborted) {
        reject(signal.reason ?? workerError('extract_cancelled', '解析已取消，子进程已退出'))
      } else if (timedOut) {
        reject(workerError('extract_worker_timeout', `解析 worker 超时（${timeoutMs}ms），子进程已终止`))
      } else {
        reject(workerError('extract_worker_died',
          `解析 worker 提前退出（code=${code}${signalName ? ` signal=${signalName}` : ''}${stderr ? `：${stderr.trim().slice(-400)}` : ''}）`))
      }
    })
    child.send({ id: requestId, type, params: { filePath, filename } })
    if (signal?.aborted) kill()
  })
}

/**
 * 逐页/逐表解析：按原格式给出可回查的页号、工作表、脚注、截断与覆盖标注。
 *
 * - PDF（K0080/K0443）：同一 getDocumentProxy 会话逐页判文本层；文本页走本地快路，
 *   无文本层页交给 options.recognizePages 注入的本机 OCR（按原页号合并，顺序 1..N）；
 *   无 OCR 注入时如实标 needs_ocr 页，不假称识别。空页保留页码与原页数。
 * - worker 类型（K0066）：docx/doc/xlsx/xls/txt/md/markdown/csv/epub/pptx/html；
 *   多 sheet（工作表名/坐标/空列/公式显示值）、老 .doc（word-extractor）、坏件报
 *   具体 entry 错误。worker 失败且现 extractFile 可用时降级并附 degraded 原因。
 * - 远程后端（A1320）：backend 指定时全部字节交给出站授权通道外发；无授权具名失败，
 *   一次请求都不发出。默认 local。
 *
 * @param {Buffer} buffer - 文件字节.
 * @param {string} filename - 文件名（扩展名路由）.
 * @param {{ signal?: AbortSignal, backend?: 'local'|'docling'|'warp'|'docxodus'|'llamaparse',
 *   remoteSettings?: object, fetchExternal?: (url: string, init: RequestInit) => Promise<Response>,
 *   recognizePages?: (pageNumbers: number[], signal?: AbortSignal) => Promise<Array<{page: number, text: string, engine: string}>> }} [options]
 * @returns {Promise<{ kind: string, text: string, encoding?: string, pages: Array<{page: number, text: string}>,
 *   sheets: Array<object>, footnotes: string[], truncated: boolean,
 *   coverage: Array<{page: number, source: string}>, needs_ocr?: boolean, bytes: number,
 *   extractorVersion: string, revision: string, degraded?: string, engine?: string }>}
 */
export async function extractFileDetailed(buffer, filename, options = {}) {
  if (buffer.length > MAX_EXTRACT_BYTES) {
    throw new Error(`文件过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB，上限 20 MB）`)
  }
  options.signal?.throwIfAborted()
  const extension = extname(String(filename)).toLowerCase()
  const base = {
    bytes: buffer.length,
    extractorVersion: doc-worker_EXTRACTOR_VERSION,
    revision: revisionKey(buffer),
  }

  if (options.backend !== undefined && options.backend !== 'local') {
    if (!REMOTE_BACKENDS.has(options.backend)) {
      throw new Error(`未知的解析后端：${options.backend}（可用：local / ${[...REMOTE_BACKENDS].join(' / ')}）`)
    }
    if (typeof options.fetchExternal !== 'function') {
      const error = new Error(`解析后端 ${options.backend} 无出站授权，未发出任何请求；请先授权外发域`)
      error.code = 'extract_backend_unauthorized'
      throw error
    }
    const remote = await remoteBackendParse(options.backend, buffer, String(filename), options)
    return withQuality({ ...base, ...remote }, buffer)
  }

  if (extension === '.pdf') {
    const result = await extractPdfDetailed(buffer, options)
    return withQuality({ ...base, ...result }, buffer)
  }
  if (WORKER_EXTENSIONS.has(extension)) {
    const parsed = await extractWithWorker(buffer, extension, options)
    if (extension === '.docx' && !docxToText(buffer) && !parsed.footnotes.length) parsed.text = ''
    return withQuality({ ...base, ...parsed }, buffer)
  }
  // 兜底走现 extractFile（json/xml 等纯文本类型，保持现行为与编码契约）
  const fallback = await extractFile(buffer, filename)
  if (fallback.available === false) throw Object.assign(new Error('解析组件不可用'), { code: fallback.reason })
  return withQuality({ ...base, ...fallback, pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }, buffer)
}

/** A1320：远程解析后端分派（全部 fetch 走注入的出站授权通道）. */
async function remoteBackendParse(backend, buffer, filename, options) {
  const { fetchExternal, remoteSettings, signal } = options
  try {
    if (backend === 'docling') {
      const normalized = await parseDoclingChunk({
        pdfBytes: buffer, filename, settings: remoteSettings, fetchExternal, signal,
      })
      const content = typeof normalized.content === 'string' ? normalized.content : ''
      return { kind: 'pdf', backend, text: content, pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }
    }
    if (backend === 'warp') {
      const exportData = await parseWarpIngest({
        pdfBytes: buffer, title: filename, settings: remoteSettings, fetchExternal, signal,
      })
      return { kind: 'pdf', backend, text: String(exportData.content ?? ''), pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }
    }
    if (backend === 'docxodus') {
      const normalized = await parseDocxodus({
        docxBytes: buffer, title: filename, settings: remoteSettings, fetchExternal, signal,
      })
      return { kind: 'docx', backend, text: String(normalized.content ?? ''), pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }
    }
    const result = await parseLlamaParse({
      fileBytes: buffer, filename, title: filename, settings: remoteSettings, fetchExternal, signal,
    })
    return { kind: 'pdf', backend: 'llamaparse', text: String(result.content ?? ''), pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }
  } catch (error) {
    if (error?.name === 'DocumentParsingError') {
      throw Object.assign(new Error(`${backend} 解析失败：${error.message}`), {
        code: error.isTransient ? 'extract_backend_transient' : 'extract_backend_failed',
      })
    }
    throw error
  }
}

const MAX_PROJECTION = 5_000_000
const TRUNCATED = '[文本超出提取上限，已截断]'

function cleanLayer(text) {
  // Bare amounts, account numbers and dates are evidence, even on separate lines.
  return text.split(/\r?\n/).filter(line=>!/^(?:(?:由\s*)?扫描全能王(?:\s*扫描)?|(?:scanned\s+(?:by|with)\s+)?camscanner|第\s*\d+\s*页(?:\s*共\s*\d+\s*页)?|page\s+\d+(?:\s*of\s*\d+)?)$/iu.test(line.trim())).join('\n').trim()
    .replace(/^(?:[-–—]\s*\d+\s*[-–—]|\d{1,3}\s*\/\s*\d{1,3})$/u, '')
}

const usableLayer = /(?:[\p{L}\p{N}][^\p{L}\p{N}]*){10}/u
export function hasUsablePdfTextLayer(text) {
  return usableLayer.test(cleanLayer(text))
}

async function extractPdfDetailed(buffer, options) {
  const { signal, pdfMode = 'auto', startPage = 1, endPage } = options
  if (!['auto', 'off', 'native', 'local'].includes(pdfMode)) {
    throw Object.assign(new Error('不支持的 PDF 识别方式'), {code:'pdf_mode_unsupported'})
  }
  const pdf = await loadPdf()
  const doc = await pdf.getDocumentProxy(new Uint8Array(buffer))
  try {
    const total = doc.numPages, end = endPage ?? total
    if (total > 500) throw Object.assign(new Error('PDF 超过 500 页，请拆分后再读取'), {code:'pdf_page_limit'})
    if (!Number.isInteger(startPage) || !Number.isInteger(end) || startPage < 1 || startPage > end || end > total) {
      throw Object.assign(new Error('所选页超出 PDF 实际范围'), {code:'pdf_page_range'})
    }
    const pages = [], riskPages = [], candidates = [], coverage = []
    let projected = 0, truncated = false
    for (let number = startPage; number <= end; number++) {
      // PDF.js may resolve an entire document through microtasks. Yield for cancellation.
      if (signal && (number-startPage)%8 === 7) await new Promise(resolve=>setImmediate(resolve))
      signal?.throwIfAborted()
      const page = await doc.getPage(number)
      const { items } = await page.getTextContent()
      signal?.throwIfAborted()
      const raw = layoutPageText(items)
      const layer = cleanLayer(raw)
      const usable = usableLayer.test(layer)
      const risk = layer.replace(/\s/gu,'').length < 80
      if (risk) riskPages.push(number)
      if (pdfMode === 'local' ? risk : pdfMode === 'auto' && !usable) candidates.push(number)
      const [left, bottom, right, top] = page.view
      const lines = []
      for (const item of items) {
        if (!item.str?.trim()) continue
        const [a,b,c,d,x,y] = item.transform
        const rect = a>0 && d>0 && b===0 && c===0 && item.width>0 && item.height>0
          ? {x:x-left,y:top-y-item.height,width:item.width,height:item.height,pageWidth:right-left,pageHeight:top-bottom,
            rotation:page.rotate,space:'pdf'} : null
        lines.push({text:item.str,rect})
      }
      const source = usable ? 'text-layer' : 'missing'
      coverage.push({page:number, source, ...(!usable && {reason: layer ? 'short_text' : 'no_body'})})
      pages.push({page:number, text:usable ? layer : '', lines, ...(!usable || raw !== layer ? {rawLayer:raw} : {})})
      page.cleanup?.()
      if (usable) projected += layer.length + (projected ? 2 : 0)
      if (projected >= MAX_PROJECTION) {
        truncated = projected > MAX_PROJECTION || number < end
        break
      }
    }
    if (candidates.length && options.recognizePages) {
      signal?.throwIfAborted()
      let results
      try {
        results = await options.recognizePages(candidates, signal, pdfMode)
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw error
        results = candidates.map(page => ({page, error:error.code || 'intake_ocr_failed'}))
      }
      signal?.throwIfAborted()
      const byPage = new Map(results.map(r => [Number(r.page), r]))
      for (const number of candidates) {
        const row = byPage.get(number), info = coverage[number-startPage], page = pages[number-startPage]
        const recognized = cleanLayer(row?.text ?? '')
        const barePageNumber = recognized === String(number) && recognized === page.rawLayer?.trim()
        if (pdfMode === 'local') {
          page.candidates = {native:page.rawLayer ?? page.text, tesseract:row?.text ?? '', confidence:row?.confidence ?? null, dpi:row?.dpi, language:row?.language}
          info.review = !recognized || recognized !== cleanLayer(page.candidates.native)
        }
        if (recognized && info.review && cleanLayer(page.candidates.native) && !page.text) {
          info.reason = 'native_ocr_conflict'
          continue
        }
        if (!recognized || barePageNumber) info.error = row?.error ?? 'intake_ocr_empty'
        else if (!page.text) {
          page.text = recognized
          if (row.layout) page.layout = row.layout
          info.source = 'ocr'
        }
      }
    }
    const parts = []
    let chars = 0
    for (const [i,page] of pages.entries()) {
      signal?.throwIfAborted()
      if (!page.text) continue
      const before = chars + (parts.length ? 2 : 0)
      chars = before + page.text.length
      if (chars > MAX_PROJECTION) {
        const room = Math.max(0, MAX_PROJECTION - before)
        page.text = page.text.slice(0, room).replace(/[\uD800-\uDBFF]$/, '')
        coverage[i].partial = truncated = true
        coverage.length = pages.length = i + 1
      }
      if (page.text) parts.push(page.text)
      if (chars > MAX_PROJECTION) break
    }
    return {
      kind:'pdf', text:parts.join('\n\n'), pages, sheets:[], footnotes:[], coverage,
      page_count:total, riskPages, truncated, total_chars:chars,
      total_chars_exact:!truncated && startPage === 1 && end === total,
      covered_pages:coverage.filter(r=>r.source !== 'missing' && !r.partial).map(r=>r.page),
      ...((truncated || end < total) && {next_page:truncated ? pages.at(-1).page + (coverage.at(-1).partial ? 0 : 1) : end+1}),
      needs_ocr:coverage.some(r=>r.source === 'missing')
    }
  } finally {
    await doc.loadingTask.destroy()
  }
}

function workbookFacts(buffer, parsed) {
  const facts = {format:'workbook', cells:0, formulasWithoutValue:0, sheets:[]}
  for (const [name, bytes] of readZip(buffer)) {
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(name)) continue
    let cells = 0, formulasWithoutValue = 0
    for (const [,content] of bytes.toString('utf8').matchAll(/<c\b[^>]*(?<!\/)>([\s\S]*?)<\/c>/gu)) {
      const formula = /<f\b/.test(content)
      const value = /<v\b[^>]*(?<!\/)>\s*[^<\s]|<is\b/.test(content)
      if (formula || value) cells++
      if (formula && !value) formulasWithoutValue++
    }
    facts.cells += cells
    facts.formulasWithoutValue += formulasWithoutValue
    facts.sheets.push({path:name,cells,formulasWithoutValue})
  }
  facts.read = parsed.sheets.map(s=>({name:s.name, range:s.range, rows:s.rows.length, partial:s.rowsTruncated}))
  facts.unread = parsed.sheets.length ? facts.sheets.slice(parsed.sheets.length).map(s=>s.path) : facts.sheets.slice(1).map(s=>s.path)
  return facts
}

function withQuality(parsed, buffer) {
  if (parsed.text.length > MAX_PROJECTION) {
    parsed.total_chars = parsed.text.length
    parsed.text = parsed.text.slice(0, MAX_PROJECTION).replace(/[\uD800-\uDBFF]$/, '')
    parsed.truncated = true
  }
  const facts = parsed.kind === 'pdf' ? {format:'pdf', pages:parsed.page_count ?? parsed.pages.length}
    : parsed.kind === 'xlsx' && buffer.readUInt16LE(0) === 0x4b50 ? workbookFacts(buffer, parsed)
    : {format:parsed.kind}
  const partial = parsed.needs_ocr || parsed.truncated || parsed.degraded || facts.unread?.length ||
    parsed.coverage.some(c=>c.review || c.error) || parsed.total_chars_exact === false
  parsed.quality = assessExtractionQuality(parsed.text, facts, partial)
  if (parsed.truncated) parsed.notice = TRUNCATED
  return parsed
}

/**
 * K0066：worker 路径（多 sheet / 老 .doc / 坏件具体 entry 错误）。
 * worker 失败且现 extractFile 可处理该类型时降级并附 degraded 原因，不假成功。
 */
async function extractWithWorker(buffer, extension, options) {
  const directory = await mkdtemp(join(tmpdir(), 'juscite-extract-'))
  let filePath
  try {
    filePath = join(directory, `source${extension}`)
    await writeFile(filePath, buffer, { mode: 0o600 })
    const { kind: messageKind, payload } = await rundoc-workerWorker(filePath, options)
    const detailed = workerPayloadToDetailed(payload, extension, buffer)
    return detailed
  } catch (workerError) {
    // .doc 只有 worker 能读（现 extractFile 是拒绝分支），失败就具名上抛，不降级不假成功
    if (extension === '.doc') throw workerError
    if (options.signal?.aborted) throw options.signal.reason ?? workerError
    // 坏件/加密是文件本身的问题，worker 已报具体 entry 错误（K0066），不降级掩盖
    if (['extract_worker_timeout','extract_worker_died'].includes(workerError.code)) throw workerError
    if (workerError.code === 'extract_worker_CORRUPTED_FILE' || workerError.code === 'extract_worker_PASSWORD_PROTECTED') throw workerError
    try {
      const fallback = await extractFile(buffer, `source${extension}`)
      if (fallback.available === false) throw workerError
      return { ...fallback, degraded: `worker 路径失败，已降级内置解析：${workerError.message}`, pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }
    } catch {
      throw workerError
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** worker payload → detailed 返回体（sheets 透传、docx 脚注补抽、b1 类型映射）. */
export async function structuredPath(filePath,signal,type='parse'){
  const extension=extname(filePath).toLowerCase()
  if(!['parse','extractPages','extractPagesWithItems'].includes(type)||type!=='parse'&&extension!=='.pdf')throw Error('解析模式不支持')
  const result=await rundoc-workerWorker(filePath,{signal,type,timeoutMs:extension==='.pdf'?300000:90000})
  if(result.payload?.error)throw Object.assign(Error('页面抽取失败：'+result.payload.error),{code:'extract_worker_'+result.payload.error})
  if(type!=='parse')return result.payload
  const detailed=workerPayloadToDetailed(result.payload,extension)
  if(!detailed.text.trim()&&!detailed.needs_ocr)throw Error('没有可核对正文')
  return detailed
}

function workerPayloadToDetailed(payload, extension, buffer) {
  const metadata = payload.metadata ?? {}
  const kind = workerKind(payload, extension)
  const sheets = Array.isArray(metadata.sheets)
    ? metadata.sheets.map((sheet) => ({
      name: sheet.name,range:sheet.range,rowStart:sheet.rowStart,colStart:sheet.colStart,
      rows: Array.isArray(sheet.rows) ? sheet.rows : [],
      merges: Array.isArray(sheet.merges) ? sheet.merges : [],
      cells: Array.isArray(sheet.cells) ? sheet.cells : undefined,
      rowCount: sheet.rowCount,
      colCount: sheet.colCount,
      range: sheet.range,
      rowsTruncated: sheet.rowsTruncated === true,
    }))
    : []
  const warnings=metadata.warnings||[]
  const truncated=metadata.rowsTruncated===true||warnings.some(w=>w.code==='TRUNCATED')
  const contentBlocks=(metadata.blocks||metadata.paragraphs||metadata.lines||[]).map((block,i)=>({
    content:typeof block==='string'?block:block.text,
    positionRef:{type:block.type||'line',index:block.index??i,charStart:block.charStart,charEnd:block.charEnd,anchor:block.anchor}
  }))
  const needs_ocr=extension==='.pptx'&&metadata.slidesWithText<metadata.slideCount
  return {
    kind,
    text: String(payload.content ?? ''),
    encoding: extension === '.txt' || extension === '.md' || extension === '.markdown' || extension === '.csv' ? 'utf-8' : undefined,
    pages: [],
    sheets,
    footnotes: metadata.footnotes ?? (extension === '.docx' ? docxFootnotes(buffer) : []),
    contentBlocks,metadata,warnings,needs_ocr,
    truncated,
    coverage: [],
  }
}

function workerKind(payload, extension) {
  if (payload.parserType === 'excel') return 'xlsx'
  if (payload.parserType === 'word') return extension === '.doc' ? 'doc' : 'docx'
  if (payload.parserType === 'txt') return 'text'
  return payload.parserType ?? extension.slice(1)
}

/** 从 OOXML 的 word/footnotes.xml 补抽脚注文本（坏 entry 报具体名字，不吞）. */
export function docxFootnotes(buffer) {
  const entries = readZip(buffer)
  const footnotes = entries.get('word/footnotes.xml')
  if (footnotes === undefined) return []
  const xml = footnotes.toString('utf8')
  const footnotesResult = []
  for (const match of xml.matchAll(/<w:footnote(?:\s[^>]*)?>([\s\S]*?)<\/w:footnote>/g)) {
    const body = match[1]
    const runs = [...body.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((entry) => unescapeXml(entry[1]))
    const text = runs.join('').trim()
    if (text !== '') footnotesResult.push(text)
  }
  return footnotesResult
}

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
  const xml = document.toString('utf8').replace(/<w:(del|moveFrom)\b[^>]*(?<!\/)>[\s\S]*?<\/w:\1>/g, '')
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
export async function pdfToText(buffer, options = {}) {
  if (buffer.length > MAX_EXTRACT_BYTES) throw Object.assign(new Error('PDF 超过 20 MiB'), {code:'pdf_size_limit'})
  const {pages, ...result} = withQuality(await extractPdfDetailed(buffer, options), buffer)
  return {...result, pages:result.page_count}
}

/**
 * Extract one file's text by extension.
 * @param {Buffer} buffer - file bytes.
 * @param {string} filename - used for the extension only.
 * @returns {Promise<{ kind: string, text: string, encoding?: string, pages?: number,
 *   needs_ocr?: boolean, bytes: number }>}
 */
const mimeRules = {
  'application/pdf': '.pdf', 'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/csv': '.csv', 'text/plain': '.txt', 'application/json': '.json',
  'text/html': '.html', 'text/markdown': '.md', 'application/xml': '.xml',
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/tiff': '.tif', 'image/bmp': '.bmp',
}
export const parseDefaults = Object.freeze({ parser: 'local', configVersion: 1, thumbnailer: null,
  enrichers: Object.freeze([]), options: Object.freeze({ ocr: true }), mime: Object.freeze(mimeRules) })

export function resolveParserOptions(filename, jobOverrides = {}) {
  const ext = Object.hasOwn(mimeRules, filename) ? mimeRules[filename] : extname(String(filename)).toLowerCase()
  const image = ['.jpg','.jpeg','.png','.webp','.bmp','.tiff','.tif'].includes(ext)
  const parser = jobOverrides.parser ?? parseDefaults.parser
  const enrichers = jobOverrides.enrichers ?? parseDefaults.enrichers
  if (!image && !EXTRACTABLE_EXTENSIONS.includes(ext) && !WORKER_EXTENSIONS.has(ext)) {
    return { available: false, reason: 'material_mime_unsupported' }
  }
  if (!['local','native'].includes(parser) || (parser === 'native' && !EXTRACTABLE_EXTENSIONS.includes(ext)) ||
      jobOverrides.thumbnailer != null || !Array.isArray(enrichers) || enrichers.some(name => name !== 'table')) {
    return { available: false, reason: 'material_component_unavailable' }
  }
  return Object.freeze({ available: true, parser, extension: ext, thumbnailer: null,
    configVersion: jobOverrides.configVersion ?? parseDefaults.configVersion,
    options: Object.freeze({ ocr: jobOverrides.options?.ocr !== false }),
    enrichers: Object.freeze(['.xlsx','.xlsm','.csv','.xls'].includes(ext) && enrichers.includes('table') ? ['table'] : []) })
}

export async function extractFile(buffer, filename, options) {
  const config = resolveParserOptions(filename, options)
  if (!config.available) return config
  if (Object.hasOwn(mimeRules,filename)) filename = 'input' + config.extension
  if (options && (config.extension === '.pdf' || (config.parser === 'local' && WORKER_EXTENSIONS.has(config.extension)))) {
    const parsed = await extractFileDetailed(buffer, filename, options)
    if (parsed.degraded) return {available:false,reason:'material_component_unavailable'}
    return parsed
  }
  if (!EXTRACTABLE_EXTENSIONS.includes(config.extension) && config.extension !== '.doc') {
    return { available: false, reason: 'material_component_unavailable' }
  }
  if (buffer.length > MAX_EXTRACT_BYTES) {
    throw new Error(`文件过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB，上限 20 MB）`)
  }
  const extension = extname(String(filename)).toLowerCase()
  if (extension === '.doc') {
    throw new Error('老 .doc 暂不支持解析：请在 Word/WPS 里另存为 .docx 后重试')
  }
  if (extension === '.pdf') {
    return { ...(await pdfToText(buffer)), bytes:buffer.length }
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

/** Inspect encryption before a PDF can enter the review job or the vault. */
export async function pdfEncryptedState(buffer) {
  let task
  try {
    if (!buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return 'uninspectable'
    const pdf = await loadPdf()
    const { getDocument } = await pdf.getResolvedPDFJS()
    task = getDocument({ data: new Uint8Array(buffer), stopAtErrors: true, isEvalSupported: false })
    const doc = await task.promise
    const { info } = await doc.getMetadata()
    if (info.EncryptFilterName) return 'encrypted'
    if (info.EncryptFilterName !== null || !Number.isSafeInteger(doc.numPages) || doc.numPages < 1) return 'uninspectable'
    await doc.getPage(1)
    return 'ok'
  } catch (failure) {
    return failure.name === 'PasswordException' ? 'encrypted' : 'uninspectable'
  } finally {
    await task?.destroy()
  }
}
