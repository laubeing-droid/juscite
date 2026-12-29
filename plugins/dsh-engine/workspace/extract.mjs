/**
 * Juscite workspace — 材料解析（@module @juscite/dsh-workspace/extract）
 */
import { randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IMAGE_EXTENSION_SET, TEXT_EXTENSIONS, TEXT_EXTENSION_SET, sha256Hex } from './lib/shared.js'
import { assessExtractionQuality } from './upstream/quote-locator/extraction-quality.js'
import { parseDoclingChunk } from './upstream/opencontracts/parsers/docling_parser_rest.mjs'
import { parseWarpIngest } from './upstream/opencontracts/parsers/warp_ingest_parser.mjs'
import { parseDocxodus } from './upstream/opencontracts/parsers/docxodus_parser.mjs'
import { parseLlamaParse } from './upstream/opencontracts/parsers/llamaparse_parser.mjs'
import {
  decodeText, readZip, docxFootnotes, docxToText, xlsxToText, workbookFacts, workerPayloadToDetailed,
} from './materials-lib/extract-ooxml.mjs'
import {
  MAX_PROJECTION, TRUNCATED, hasUsablePdfTextLayer, extractPdfDetailed, pdfEncryptedState,
} from './materials-lib/extract-pdf.mjs'

export { summarizeTabularText, isSpreadsheetFilename } from './tabular-digest.js'
export { decodeText, readZip, docxFootnotes, docxToText, xlsxToText }
export { hasUsablePdfTextLayer, pdfEncryptedState }

export const MAX_EXTRACT_BYTES = 20 * 1024 * 1024
export const DOC_WORKER_EXTRACTOR_VERSION = 'doc_worker-worker/1'
export const EXTRACTABLE_EXTENSIONS = ['.pdf', '.docx', '.xlsx', '.xlsm', ...TEXT_EXTENSIONS]

const WORKER_EXTENSIONS = new Set(['.xls', '.xlsx', '.doc', '.docx', '.epub', '.pptx', '.html', '.htm'])
const REMOTE_BACKENDS = new Set(['docling', 'warp', 'docxodus', 'llamaparse'])
const doc_workerWorkerPath = fileURLToPath(new URL('./parsing/doc-worker/documentWorker.js', import.meta.url))
const doc_workerVendorPath = fileURLToPath(new URL('./vendor/doc-worker-deps', import.meta.url))

export function revisionKey(buffer) {
  return sha256Hex(buffer).slice(0, 16)
}

export async function tabularView(bytes, filename, signal) {
  const extension = extname(filename).toLowerCase()
  if (!['.xlsx', '.xls', '.xlsm', '.csv', '.tsv'].includes(extension) || bytes.length > MAX_EXTRACT_BYTES) {
    throw Error('表格过大或格式无效')
  }
  const directory = await mkdtemp(join(tmpdir(), 'juscite-sheet-'))
  try {
    const source = join(directory, 'source' + extension)
    await writeFile(source, bytes, { mode: 0o600, signal })
    return (await runDocWorkerWorker(source, { signal, type: 'tabular', filename })).payload
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {})
  }
}

function workerError(code, message) {
  return Object.assign(new Error(message), { code })
}

async function runDocWorkerWorker(filePath, { signal, timeoutMs = 90_000, type = 'parse', filename } = {}) {
  signal?.throwIfAborted()
  const requestId = randomUUID()
  const child = fork(doc_workerWorkerPath, [], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    windowsHide: true,
    ...(type === 'tabular' ? { execArgv: [...process.execArgv, '--max-old-space-size=384'] } : {}),
    env: { ...process.env, NODE_PATH: doc_workerVendorPath },
  })
  return await new Promise((resolve, reject) => {
    let stderr = '', timedOut = false
    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      if (!child.kill() && child.exitCode === null && child.signalCode === null) reject(workerError('extract_worker_stop_failed', '子进程结束未确认'))
    }
    const timer = setTimeout(() => { timedOut = true; kill() }, timeoutMs)
    signal?.addEventListener('abort', kill, { once: true })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-64 * 1024) })
    child.on('error', (err) => { clearTimeout(timer); reject(workerError('extract_worker_unavailable', `解析 worker 无法启动：${err.message}`)) })
    child.on('message', (msg) => {
      if (msg?.id !== requestId || timedOut || signal?.aborted) return
      clearTimeout(timer); signal?.removeEventListener('abort', kill); kill()
      if (msg.ok) return resolve(msg.result)
      const code = msg.error?.code ?? 'UNKNOWN_ERROR'
      reject(workerError(`extract_worker_${code}`, `解析 worker 失败（${code}）：${msg.error?.message ?? '未知原因'}`))
    })
    child.on('close', (code, sig) => {
      signal?.removeEventListener('abort', kill); clearTimeout(timer)
      if (signal?.aborted) reject(signal.reason ?? workerError('extract_cancelled', '解析已取消，子进程已退出'))
      else if (timedOut) reject(workerError('extract_worker_timeout', `解析 worker 超时（${timeoutMs}ms），子进程已终止`))
      else reject(workerError('extract_worker_died', `解析 worker 提前退出（code=${code}${sig ? ` signal=${sig}` : ''}${stderr ? `：${stderr.trim().slice(-400)}` : ''}）`))
    })
    child.send({ id: requestId, type, params: { filePath, filename } })
    if (signal?.aborted) kill()
  })
}

async function remoteBackendParse(backend, buffer, filename, options) {
  const { fetchExternal, remoteSettings: settings, signal } = options
  const empty = { pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }
  try {
    if (backend === 'docling') {
      const res = await parseDoclingChunk({ pdfBytes: buffer, filename, settings, fetchExternal, signal })
      return { kind: 'pdf', backend, text: typeof res.content === 'string' ? res.content : '', ...empty }
    }
    if (backend === 'warp') {
      const res = await parseWarpIngest({ pdfBytes: buffer, title: filename, settings, fetchExternal, signal })
      return { kind: 'pdf', backend, text: String(res.content ?? ''), ...empty }
    }
    if (backend === 'docxodus') {
      const res = await parseDocxodus({ docxBytes: buffer, title: filename, settings, fetchExternal, signal })
      return { kind: 'docx', backend, text: String(res.content ?? ''), ...empty }
    }
    const res = await parseLlamaParse({ fileBytes: buffer, filename, title: filename, settings, fetchExternal, signal })
    return { kind: 'pdf', backend: 'llamaparse', text: String(res.content ?? ''), ...empty }
  } catch (error) {
    if (error?.name === 'DocumentParsingError') {
      throw workerError(error.isTransient ? 'extract_backend_transient' : 'extract_backend_failed', `${backend} 解析失败：${error.message}`)
    }
    throw error
  }
}

function withQuality(parsed, buffer) {
  if (parsed.text.length > MAX_PROJECTION) {
    parsed.total_chars = parsed.text.length
    parsed.text = parsed.text.slice(0, MAX_PROJECTION).replace(/[\uD800-\uDBFF]$/, '')
    parsed.truncated = true
  }
  const facts = parsed.kind === 'pdf' ? { format: 'pdf', pages: parsed.page_count ?? parsed.pages.length }
    : parsed.kind === 'xlsx' && buffer.readUInt16LE(0) === 0x4b50 ? workbookFacts(buffer, parsed)
      : { format: parsed.kind }
  const partial = parsed.needs_ocr || parsed.truncated || parsed.degraded || facts.unread?.length ||
    parsed.coverage.some((c) => c.review || c.error) || parsed.total_chars_exact === false
  parsed.quality = assessExtractionQuality(parsed.text, facts, partial)
  if (parsed.truncated) parsed.notice = TRUNCATED
  return parsed
}

async function extractWithWorker(buffer, extension, options) {
  const directory = await mkdtemp(join(tmpdir(), 'juscite-extract-'))
  try {
    const filePath = join(directory, `source${extension}`)
    await writeFile(filePath, buffer, { mode: 0o600 })
    const { payload } = await runDocWorkerWorker(filePath, options)
    return workerPayloadToDetailed(payload, extension, buffer)
  } catch (err) {
    const noFallback = ['extract_worker_timeout', 'extract_worker_died', 'extract_worker_CORRUPTED_FILE', 'extract_worker_PASSWORD_PROTECTED']
    if (extension === '.doc' || noFallback.includes(err.code)) throw err
    if (options.signal?.aborted) throw options.signal.reason ?? err
    try {
      const fallback = await extractFile(buffer, `source${extension}`)
      if (fallback.available === false) throw err
      return { ...fallback, degraded: `worker 路径失败，已降级内置解析：${err.message}`, pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }
    } catch {
      throw err
    }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {})
  }
}

export async function extractFileDetailed(buffer, filename, options = {}) {
  if (buffer.length > MAX_EXTRACT_BYTES) throw new Error(`文件过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB，上限 20 MB）`)
  options.signal?.throwIfAborted()
  const extension = extname(String(filename)).toLowerCase()
  const base = { bytes: buffer.length, extractorVersion: DOC_WORKER_EXTRACTOR_VERSION, revision: revisionKey(buffer) }
  if (options.backend !== undefined && options.backend !== 'local') {
    if (!REMOTE_BACKENDS.has(options.backend)) throw new Error(`未知的解析后端：${options.backend}（可用：local / ${[...REMOTE_BACKENDS].join(' / ')}）`)
    if (typeof options.fetchExternal !== 'function') throw workerError('extract_backend_unauthorized', `解析后端 ${options.backend} 无出站授权，未发出任何请求；请先授权外发域`)
    return withQuality({ ...base, ...(await remoteBackendParse(options.backend, buffer, String(filename), options)) }, buffer)
  }
  if (extension === '.pdf') return withQuality({ ...base, ...(await extractPdfDetailed(buffer, options)) }, buffer)
  if (WORKER_EXTENSIONS.has(extension)) {
    const parsed = await extractWithWorker(buffer, extension, options)
    if (extension === '.docx' && !docxToText(buffer) && !parsed.footnotes.length) parsed.text = ''
    return withQuality({ ...base, ...parsed }, buffer)
  }
  const fallback = await extractFile(buffer, filename)
  if (fallback.available === false) throw workerError(fallback.reason, '解析组件不可用')
  return withQuality({ ...base, ...fallback, pages: [], sheets: [], footnotes: [], truncated: false, coverage: [] }, buffer)
}

export async function structuredPath(filePath, signal, type = 'parse') {
  const extension = extname(filePath).toLowerCase()
  if (!['parse', 'extractPages', 'extractPagesWithItems'].includes(type) || (type !== 'parse' && extension !== '.pdf')) throw Error('解析模式不支持')
  const result = await runDocWorkerWorker(filePath, { signal, type, timeoutMs: extension === '.pdf' ? 300000 : 90000 })
  if (result.payload?.error) throw workerError('extract_worker_' + result.payload.error, '页面抽取失败：' + result.payload.error)
  if (type !== 'parse') return result.payload
  const detailed = workerPayloadToDetailed(result.payload, extension)
  if (!detailed.text.trim() && !detailed.needs_ocr) throw Error('没有可核对正文')
  return detailed
}

export async function pdfToText(buffer, options = {}) {
  if (buffer.length > MAX_EXTRACT_BYTES) throw workerError('pdf_size_limit', 'PDF 超过 20 MiB')
  const { pages, ...result } = withQuality(await extractPdfDetailed(buffer, options), buffer)
  return { ...result, pages: result.page_count }
}

const mimeRules = {
  'application/pdf': '.pdf', 'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/csv': '.csv', 'text/plain': '.txt', 'application/json': '.json',
  'text/html': '.html', 'text/markdown': '.md', 'application/xml': '.xml',
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/tiff': '.tif', 'image/bmp': '.bmp',
}
export const parseDefaults = Object.freeze({
  parser: 'local', configVersion: 1, thumbnailer: null,
  enrichers: Object.freeze([]), options: Object.freeze({ ocr: true }), mime: Object.freeze(mimeRules),
})

export function resolveParserOptions(filename, jobOverrides = {}) {
  const ext = Object.hasOwn(mimeRules, filename) ? mimeRules[filename] : extname(String(filename)).toLowerCase()
  const image = IMAGE_EXTENSION_SET.has(ext)
  const parser = jobOverrides.parser ?? parseDefaults.parser
  const enrichers = jobOverrides.enrichers ?? parseDefaults.enrichers
  if (!image && !EXTRACTABLE_EXTENSIONS.includes(ext) && !WORKER_EXTENSIONS.has(ext)) return { available: false, reason: 'material_mime_unsupported' }
  if (!['local', 'native'].includes(parser) || (parser === 'native' && !EXTRACTABLE_EXTENSIONS.includes(ext)) ||
      jobOverrides.thumbnailer != null || !Array.isArray(enrichers) || enrichers.some((n) => n !== 'table')) {
    return { available: false, reason: 'material_component_unavailable' }
  }
  return Object.freeze({
    available: true, parser, extension: ext, thumbnailer: null,
    configVersion: jobOverrides.configVersion ?? parseDefaults.configVersion,
    options: Object.freeze({ ocr: jobOverrides.options?.ocr !== false }),
    enrichers: Object.freeze(['.xlsx', '.xlsm', '.csv', '.xls'].includes(ext) && enrichers.includes('table') ? ['table'] : []),
  })
}

export async function extractFile(buffer, filename, options) {
  const config = resolveParserOptions(filename, options)
  if (!config.available) return config
  if (Object.hasOwn(mimeRules, filename)) filename = 'input' + config.extension
  if (options && (config.extension === '.pdf' || (config.parser === 'local' && WORKER_EXTENSIONS.has(config.extension)))) {
    const parsed = await extractFileDetailed(buffer, filename, options)
    return parsed.degraded ? { available: false, reason: 'material_component_unavailable' } : parsed
  }
  if (!EXTRACTABLE_EXTENSIONS.includes(config.extension) && config.extension !== '.doc') return { available: false, reason: 'material_component_unavailable' }
  if (buffer.length > MAX_EXTRACT_BYTES) throw new Error(`文件过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB，上限 20 MB）`)
  const extension = extname(String(filename)).toLowerCase()
  if (extension === '.doc') throw new Error('老 .doc 暂不支持解析：请在 Word/WPS 里另存为 .docx 后重试')
  if (extension === '.pdf') return { ...(await pdfToText(buffer)), bytes: buffer.length }
  if (extension === '.docx') return { kind: 'docx', text: docxToText(buffer), bytes: buffer.length }
  if (extension === '.xlsx' || extension === '.xlsm') return { kind: 'xlsx', text: xlsxToText(buffer), bytes: buffer.length }
  if (TEXT_EXTENSION_SET.has(extension)) {
    const decoded = decodeText(buffer)
    return { kind: 'text', text: decoded.text, encoding: decoded.encoding, bytes: buffer.length }
  }
  throw new Error(`不支持的文件类型：${extension === '' ? '(无扩展名)' : extension}（可解析：${EXTRACTABLE_EXTENSIONS.join(' / ')}）`)
}
