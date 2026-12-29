/** #142 local document-to-text; reuse workspace extraction and the Office OCR router. */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { locks } from 'node:worker_threads'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tabularView, summarizeTabularText, isSpreadsheetFilename, EXTRACTABLE_EXTENSIONS, MAX_EXTRACT_BYTES, extractFile, extractFileDetailed } from './extract.mjs'
import { probeEncryption } from './material-jobs.js'
import { LAYOUT_TIMEOUT_MS, mapLayoutDocument, extractOptionalLayoutWithRunner } from './materials-lib/intake-doc-layout.js'

export { summarizeTabularText, isSpreadsheetFilename, LAYOUT_TIMEOUT_MS, mapLayoutDocument }
export const INTAKE_DOCUMENT_EXTENSIONS = [...EXTRACTABLE_EXTENSIONS, '.doc', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']
export const OCR_PAGE_BATCH = 8

const worker = fileURLToPath(new URL('./intake-document-worker.py', import.meta.url))
const failure = (code, message, status = 400) => Object.assign(new Error(message), { code, status })
const contractModes = new Set(['validate_review_answer', 'parse_answerability', 'validate_grounding', 'build_collaboration'])
const MODE_PYTHON_ERRORS = {
  document_page: ['document_page_unavailable', '选页渲染需要随包 Office Python'],
  citation_extract: ['citation_python_missing', '引文解析所需的 Office Python 未安装'],
  'law-review': ['review_python_missing', '本机规则审阅 Python 未安装'],
  watermark: ['material_watermark_unavailable', '水印处理组件未装配'],
  profile: ['electronic_python_missing', '电子表格读取所需的随包 Python 未安装'],
  rows: ['electronic_python_missing', '电子表格读取所需的随包 Python 未安装'],
  search: ['electronic_python_missing', '电子表格读取所需的随包 Python 未安装'],
}

export function officeRuntime() {
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied) { const root = dirname(dirname(supplied)); return { python: supplied, office: root, document: join(dirname(root), 'document') } }
  for (let dir = dirname(worker); ; dir = dirname(dir)) {
    const office = join(dir, 'office-runtime'), python = join(office, 'python', 'python.exe')
    if (existsSync(python)) return { python, office, document: join(dir, 'document') }
    if (dir === dirname(dir)) break
  }
  const dataDir = process.env.JUSCITE_DATA_DIR
  if (dataDir) for (let dir = dataDir; ; dir = dirname(dir)) {
    const assets = join(dir, 'packaging', 'assets-src'), python = join(assets, 'office-runtime', 'python', 'python.exe')
    if (existsSync(python)) return { python, office: join(assets, 'office-runtime'), document: join(assets, 'document') }
    if (dir === dirname(dir)) break
  }
  const assets = fileURLToPath(new URL('../../../packaging/assets-src/', import.meta.url))
  return { python: join(assets, 'office-runtime', 'python', 'python.exe'), office: join(assets, 'office-runtime'), document: join(assets, 'document') }
}

export function paddleAssets() {
  const home = process.env.JUSCITE_LAYOUT_HOME
  const root = process.env.JUSCITE_PADDLEOCR_MODEL_ROOT || join(homedir(), '.paddlex', 'official_models')
  const python = home && join(home, 'venv', 'Scripts', 'python.exe')
  const packages = process.env.JUSCITE_OCR_V6_PACKAGES
  if (!python || !existsSync(python)) return
  const site = packages || join(home, 'venv', 'Lib', 'site-packages')
  for (const [task, kind] of [['text_detection', 'det'], ['text_recognition', 'rec']]) {
    const list = join(site, 'paddlex', 'modules', task, 'model_list.py')
    if (!existsSync(list) || !readFileSync(list, 'utf8').includes('PP-OCRv6_medium_' + kind)) return
  }
  if (['det', 'rec'].every((k) => existsSync(join(root, 'PP-OCRv6_medium_' + k, 'inference.pdiparams')))) return { python, root, packages }
}

function validateWorkerEnv(request, runtime, executable) {
  const streaming = request.mode === 'ocr_pages', inspecting = request.mode === 'intake_probe'
  const layoutMode = request.mode === 'document_layout' || request.layout === 'docling'
  const contract = contractModes.has(request.mode)
  const hasPy = existsSync(runtime.python)
  if (layoutMode && !hasPy) throw failure('layout_python_missing', '布局解析所需的随包 Office Python 未安装', 503)
  if (contract && !hasPy) throw failure('review_python_missing', '材料问答所需的 Office Python 未安装', 503)
  const pyErr = MODE_PYTHON_ERRORS[request.mode]
  if (pyErr && !hasPy) throw failure(pyErr[0], pyErr[1], 503)
  if (!streaming && !inspecting && !layoutMode && !contract && !pyErr && (!hasPy || !existsSync(executable))) {
    throw failure('intake_ocr_unavailable', '随包本机OCR引擎缺失，请修复安装；未调用联网模型', 503)
  }
  const paddle = streaming && request.engine === 'pp-ocrv6'
  const assets = paddle && paddleAssets()
  if (paddle && !assets) throw failure('ocr_v6_unavailable', '本机未安装 PP-OCRv6 模型及运行环境', 503)
  if (streaming && request.engine === 'local' && !existsSync(executable)) throw failure('intake_ocr_unavailable', '本机 OCR 组件未安装', 503)
  return { streaming, inspecting, layoutMode, contract, render: request.mode === 'document_page', citation: request.mode === 'citation_extract', paddle, assets }
}

function spawnWorkerProcess(flags, { python, workerArgs, environment, directory, stdinPayload, signal, onPage }) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, workerArgs, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: environment, cwd: directory })
    let stdout = '', stderrTail = '', startError, stopping, timedOut = false, summary
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-4096) })
    const stop = () => {
      if (child.exitCode !== null || child.signalCode !== null || stopping) return
      if (!flags.contract && !flags.render && process.platform === 'win32' && child.pid) {
        stopping = new Promise((done) => {
          const killer = spawn(join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
          killer.on('error', (err) => { startError = err; child.kill('SIGKILL'); done() })
          killer.on('close', () => done())
        })
      } else { child.kill('SIGKILL'); stopping = Promise.resolve() }
    }
    const timeout = setTimeout(() => { timedOut = true; stop() }, flags.layoutMode ? 20000 : flags.streaming ? 600000 : 90000)
    signal?.addEventListener('abort', stop, { once: true })
    child.on('error', (err) => { startError = err })
    const limit = flags.streaming || flags.inspecting ? 32 * 1024 * 1024 : 2 * 1024 * 1024
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (stopping || signal?.aborted) return
      stdout += chunk
      if (stdout.length > limit) { startError = failure('intake_split_required', '输出过大，请缩小范围后分批处理', 413); stop(); return }
      if (!flags.streaming) return
      try {
        for (let end; (end = stdout.indexOf('\n')) !== -1 && !signal?.aborted;) {
          const row = JSON.parse(stdout.slice(0, end)); stdout = stdout.slice(end + 1)
          if ('ok' in row) summary = row
          else onPage?.(row)
        }
      } catch (err) { startError = err; stop() }
    })
    child.on('close', async (code) => {
      clearTimeout(timeout); signal?.removeEventListener('abort', stop)
      if (stopping) await stopping
      if (signal?.aborted) return reject(signal.reason)
      if (flags.contract && (timedOut || startError || stdout.length > 2 * 1024 * 1024 || !stdout)) {
        return reject(failure(timedOut ? 'review_contract_timeout' : 'review_worker_failed', timedOut ? '引用契约校验超时' : '引用契约进程启动失败或输出异常', timedOut ? 504 : 502))
      }
      if (timedOut) return reject(failure('intake_ocr_timeout', '本机OCR超时，请拆分文档后重试；原文未替换', 504))
      if (startError?.status) return reject(startError)
      if (startError) return reject(failure('intake_ocr_unavailable', '随包本机OCR运行环境无法启动，请修复安装', 503))
      const tail = stderrTail.trim() ? `（${stderrTail.trim().slice(-240)}）` : ''
      let result
      try { result = flags.streaming && summary ? summary : JSON.parse(stdout) }
      catch {
        return reject(flags.contract ? failure('review_worker_failed', '引用契约进程输出异常' + tail, 502)
          : failure('intake_ocr_failed', '本机OCR未正常完成（坏输出或异常退出），请核对文档或缩小文件后重试' + tail, 502))
      }
      if (code !== 0 || !result.ok) return reject(failure(result.code || 'intake_ocr_failed', (result.message || '本机OCR未完成，原文未替换') + tail, 422))
      resolve(result)
    })
    child.stdin.on('error', (err) => { if (err.code !== 'EPIPE') startError = err })
    child.stdin.end(stdinPayload)
    if (signal?.aborted) stop()
  })
}

export const cleanupTempDir = (directory, remove = rm) => (directory ? remove(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {}) : Promise.resolve())

export async function runOcrWorker(request, { signal, onPage, removeDir } = {}) {
  const networkMode = request.network_mode === undefined ? 'offline' : request.network_mode
  if (!['offline', 'loopback'].includes(networkMode)) throw failure('network_mode_invalid', '仅允许预定义的 offline 或 loopback 网络模式', 400)
  signal?.throwIfAborted()
  const runtime = officeRuntime(), executable = join(runtime.office, 'tesseract', 'tesseract.exe')
  const flags = validateWorkerEnv(request, runtime, executable)
  const directory = await mkdtemp(join(tmpdir(), 'juscite-intake-ocr-'))
  try {
    const allowed = new Set(['systemroot', 'windir', 'path', 'pathext', 'comspec'])
    const environment = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => allowed.has(k.toLowerCase()))), TEMP: directory, TMP: directory, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' }
    if (flags.paddle) {
      Object.assign(environment, {
        JUSCITE_OCR_V6_PACKAGES: flags.assets.packages, USERPROFILE: directory, LOCALAPPDATA: directory, APPDATA: directory,
        JUSCITE_PADDLEOCR_MODEL_ROOT: flags.assets.root, PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: 'True', PADDLE_PDX_CACHE_HOME: directory,
        PADDLE_HOME: directory, HF_HUB_OFFLINE: '1', FLAGS_allocator_strategy: 'auto_growth', OMP_NUM_THREADS: '1',
      })
    }
    const stdinPayload = JSON.stringify({
      ...request, network_mode: networkMode, documentRoot: runtime.document, executable,
      tessdata: join(runtime.office, 'tesseract', 'tessdata'),
      ...(flags.citation ? { eyeCiteRoot: join(runtime.office, 'addons', 'eyecite', 'py311-site') } : {}),
    })
    const workerArgs = ['-I', '-B', '-X', 'utf8', worker, ...(flags.layoutMode ? ['--layout', 'docling'] : [])]
    const run = () => spawnWorkerProcess(flags, { python: flags.paddle ? flags.assets.python : runtime.python, workerArgs, environment, directory, stdinPayload, signal, onPage })
    const value = await (flags.paddle ? locks.request('juscite:ppstructure:gpu0', { signal }, run) : run())
    if (flags.render) value.image = await readFile(join(directory, 'page.png'), 'base64')
    return value
  } finally {
    await cleanupTempDir(directory, removeDir)
  }
}

export async function extractDocumentCitations(input, { signal } = {}) {
  const { text, texts, jurisdiction } = input ?? {}
  const parts = Array.isArray(texts) ? texts : [text]
  if (!['US', 'EU', 'CN'].includes(jurisdiction) || parts.length > 10000 || parts.some((v) => typeof v !== 'string') ||
    parts.reduce((len, v) => len + v.length, 0) > 100000) throw failure('citation_input_invalid', '请指定法域及十万字以内的本地文本')
  signal?.throwIfAborted()
  return runOcrWorker({ mode: 'citation_extract', jurisdiction, ...(Array.isArray(texts) ? { texts } : { text }) }, { signal })
}

export function ocrPageBatches(pageNumbers) {
  return Array.from({ length: Math.ceil(pageNumbers.length / OCR_PAGE_BATCH) }, (_, i) => pageNumbers.slice(i * OCR_PAGE_BATCH, (i + 1) * OCR_PAGE_BATCH))
}

export function pdfPageRecognizer(bytes, { signal, renderScale } = {}) {
  return async (pageNumbers, abortSignal, pdfMode) => {
    const runtime = officeRuntime(), executable = join(runtime.office, 'tesseract', 'tesseract.exe')
    if (!existsSync(runtime.python) || !existsSync(executable)) throw failure('intake_ocr_unavailable', '随包本机OCR引擎缺失，请修复安装；未调用联网模型', 503)
    const directory = await mkdtemp(join(tmpdir(), 'juscite-intake-ocr-'))
    try {
      const source = join(directory, 'source.pdf')
      await writeFile(source, bytes, { mode: 0o600 })
      const detail = []
      for (const batch of ocrPageBatches(pageNumbers)) {
        const res = await runOcrWorker({ source, pages: batch, pdfMode, renderScale }, { signal: abortSignal ?? signal })
        detail.push(...res.pages_detail ?? (Array.isArray(res.pages) ? res.pages : []))
      }
      return detail
    } finally { await cleanupTempDir(directory) }
  }
}

export async function probeIntakeDocuments(inputs, { signal } = {}) {
  return Promise.all(inputs.map(async (input) => {
    try {
      const res = await extractIntakeDocument(input, { signal, stage: 'local' })
      return { name: input.name, pages: res.document.pages, textable: !!res.sourceText.trim() }
    } catch (error) {
      signal?.throwIfAborted()
      return { name: input?.name, pages: 0, textable: false, error: error.code ?? 'intake_probe_failed' }
    }
  }))
}

export const extractOptionalLayout = (options = {}, layout) => extractOptionalLayoutWithRunner(runOcrWorker, options, layout)

export async function extractIntakeDocument(input, options = {}, layoutOption) {
  const { original } = options, preview = { ready: false, reason: 'preview_pending' }
  try {
    const result = await extractIntakeBody(input, options)
    if (!result?.document || options.stage) return result
    const layout = layoutOption ?? options.layout
    if (layout?.enabled !== true) return { ...result, phase: 'parsed', originalSaved: Buffer.isBuffer(original), preview }
    const val = await extractOptionalLayout(options, layout)
    const withLayout = val.status === 'ready'
      ? { ...result, layout: { engine: 'docling', status: 'ready' }, structureBlocks: val.structureBlocks }
      : { ...result, layout: { engine: 'docling', status: val.status, notice: val.notice } }
    return { ...withLayout, phase: 'parsed', originalSaved: Buffer.isBuffer(original), preview }
  } catch (error) {
    if (Buffer.isBuffer(original)) Object.assign(error, { phase: 'saved', originalSaved: true, preview })
    throw error
  }
}

function pageStructureOf(pages) {
  return (Array.isArray(pages) ? pages : []).map((page) => {
    const lines = Array.isArray(page?.lines) ? page.lines : []
    const rect = lines.find((l) => l && l.rect)?.rect
    return { page: Number(page?.page) || 1, width: rect?.pageWidth ?? null, height: rect?.pageHeight ?? null, rotation: rect?.rotation ?? 0, blocks: lines.map((l) => ({ type: 'line', text: l.text, rect: l.rect ?? null })) }
  })
}

async function extractDetailedDoc(bytes, extension, input, { signal, config, renderScale }) {
  const pdfMode = input.pdfMode ?? config?.options?.pdfMode ?? 'auto'
  const detailed = await extractFileDetailed(bytes, input.name, {
    signal, pdfMode, recognizePages: extension === '.pdf' && config?.options?.ocr !== false ? pdfPageRecognizer(bytes, { signal, renderScale }) : undefined,
  })
  signal?.throwIfAborted()
  const pageTexts = Array.isArray(detailed.pages) ? detailed.pages : []
  if (detailed.text.length > 100000) throw failure('intake_document_text_too_long', '提取文字超过10万字，请拆分文档后重试')
  if (detailed.quality.status === 'no_readable_text') {
    const reason = detailed.coverage.find((r) => r.error)?.error
    throw Object.assign(failure(reason ?? 'no_readable_text', '没有可读正文，请核对原件或识别设置', 422), { quality: detailed.quality, coverage: detailed.coverage, needs_ocr: detailed.needs_ocr })
  }
  if (detailed.text.trim()) {
    const ocrPages = detailed.coverage?.filter((r) => r.source === 'ocr').length ?? 0
    return {
      sourceText: detailed.text,
      document: {
        name: input.name, kind: detailed.kind, truncated: detailed.truncated === true, method: ocrPages > 0 ? 'text-layer+local-ocr' : 'text-layer',
        pages: pageTexts.length || detailed.pages, coverage: detailed.coverage, pageStructure: pageStructureOf(pageTexts),
        quality: detailed.quality, riskPages: detailed.riskPages, needs_ocr: detailed.needs_ocr, covered_pages: detailed.covered_pages,
        ...(pdfMode === 'local' && { candidates: pageTexts.filter((p) => p.candidates).map((p) => ({ page: p.page, ...p.candidates })) }),
        perPage: (detailed.coverage ?? []).map((r) => ({ page: r.page, kind: r.source === 'ocr' ? 'ocr' : r.source === 'missing' ? 'needs-ocr' : 'text' })),
        local: true, manualReviewRequired: true,
      },
    }
  }
  throw failure('intake_document_empty', detailed.needs_ocr ? '文档没有可读取的文字（扫描页本机OCR未识别出内容），请核对清晰度后重试' : '文档没有可读取的文字，请核对源文件')
}

async function extractIntakeBody(input, { signal, mode, stage, model, config, original, renderScale } = {}) {
  if (stage !== undefined && !['local', 'model'].includes(stage)) throw failure('intake_stage_invalid', '抽取阶段无效')
  if (stage === 'model') {
    signal?.throwIfAborted()
    if (typeof model !== 'function' || !input?.text?.trim() || Buffer.byteLength(input.text) > MAX_EXTRACT_BYTES) throw failure('material_model_unavailable', '材料模型或页文不可用')
    return model({ ...input, signal })
  }
  if (!stage && mode === 'law-review') return (await runOcrWorker({ ...input, mode }, { signal })).output
  if (!stage && contractModes.has(mode ?? input?.mode)) {
    signal?.throwIfAborted()
    return { ok: true, contract: (await runOcrWorker({ ...input.payload, mode: mode ?? input.mode }, { signal })).result }
  }
  if (!Buffer.isBuffer(original) && (!input || typeof input.name !== 'string' || typeof input.dataBase64 !== 'string' || !input.dataBase64.length || input.dataBase64.length > Math.ceil(MAX_EXTRACT_BYTES / 3) * 4 || input.dataBase64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.dataBase64))) {
    throw failure('intake_document_invalid', '请选择20MiB以内的本机文档或图片')
  }
  const extension = extname(input.name).toLowerCase(), bytes = original ?? Buffer.from(input.dataBase64, 'base64')
  if (!INTAKE_DOCUMENT_EXTENSIONS.includes(extension) || !bytes.length || bytes.length > MAX_EXTRACT_BYTES) throw failure('intake_document_invalid', '文档类型不支持、为空或超过20MiB')
  signal?.throwIfAborted()
  const enc = await probeEncryption(bytes, extension)
  if (enc.state === 'locked' || enc.state === 'unsupported') {
    const locked = enc.state === 'locked'
    throw Object.assign(failure(locked ? 'intake_encryption_locked' : 'intake_encryption_unsupported',
      locked ? `材料已加密（${enc.reason ?? 'locked'}），请先解锁原件或提供可读副本；未进入解析与识别，未调用联网模型` : `材料加密格式不受支持（${enc.reason ?? 'unsupported'}），未进入解析与识别`, 422), { state: enc.state, reason: enc.reason ?? '' })
  }
  if (stage === 'local') {
    if (!EXTRACTABLE_EXTENSIONS.includes(extension) && extension !== '.doc') return { sourceText: '', document: { pages: 1 } }
    if (isSpreadsheetFilename(input.name) && config?.enrichers?.includes('table')) {
      const table = await tabularView(bytes, input.name, signal)
      return { sourceText: table.rows ? table.digest : '', table, document: { pages: 1, truncated: false, summaryOnly: true } }
    }
    const parsed = await extractFile(bytes, input.name, { ...config, signal })
    signal?.throwIfAborted()
    if (parsed.available === false) throw failure(parsed.reason, '解析组件不可用')
    const pages = Array.isArray(parsed.pages) ? parsed.pages : []
    return { sourceText: parsed.text, pageTexts: pages, document: { pages: pages.length || Number(parsed.pages) || 1, truncated: parsed.truncated === true, quality: parsed.quality, coverage: parsed.coverage, riskPages: parsed.riskPages, needs_ocr: parsed.needs_ocr, pageStructure: pageStructureOf(pages) } }
  }
  if (EXTRACTABLE_EXTENSIONS.includes(extension) || extension === '.doc') return extractDetailedDoc(bytes, extension, input, { signal, config, renderScale })
  if (config?.options?.ocr === false) throw failure('intake_ocr_disabled', '已关闭本机OCR')
  const value = await recognizeImageDocument(bytes, { signal }, extension)
  return { sourceText: value.text, document: { name: input.name, kind: extension.slice(1), method: 'local-ocr', engine: value.engine, pages: value.pages, pageStructure: pageStructureOf(value.pages_payload ?? value.pages_structure ?? []), perPage: [{ page: 1, kind: 'ocr' }], local: true, manualReviewRequired: true } }
}

export async function recognizeImageDocument(bytes, { signal } = {}, extension = '.png') {
  const runtime = officeRuntime(), executable = join(runtime.office, 'tesseract', 'tesseract.exe')
  if (!existsSync(runtime.python) || !existsSync(executable)) throw failure('intake_ocr_unavailable', '随包本机OCR引擎缺失，请修复安装；未调用联网模型', 503)
  const directory = await mkdtemp(join(tmpdir(), 'juscite-intake-ocr-'))
  try {
    const source = join(directory, 'source' + extension)
    await writeFile(source, bytes, { mode: 0o600 })
    return await runOcrWorker({ source }, { signal })
  } finally { await cleanupTempDir(directory) }
}

export async function probeFiles(inputs, { signal, waived = [] } = {}) {
  const sources = [], skipped = new Set(waived), seen = new Set()
  const result = { sources, read: 0, unread: 0, waived: 0, visualPages: 0 }
  for (const { name, sourceId, load } of inputs) {
    if (seen.has(sourceId)) continue
    seen.add(sourceId)
    if (signal?.aborted) { result.cancelled = true; break }
    const source = { name, sourceId, pages: [], readStatus: 'unread' }
    sources.push(source)
    let dir
    try {
      const bytes = await load(), ext = extname(name).toLowerCase()
      if (!INTAKE_DOCUMENT_EXTENSIONS.includes(ext) || !bytes.length) throw failure('intake_document_invalid', '类型不支持或为空')
      if (bytes.length > MAX_EXTRACT_BYTES) throw failure('intake_split_required', '单件超过 20MiB，请拆分')
      dir = await mkdtemp(join(tmpdir(), 'juscite-probe-file-'))
      const options = { mode: 'intake_probe', source: join(dir, 'source' + ext), waived: skipped.has(sourceId) }
      if (ext === '.doc') options.docReader = join(officeRuntime().document, '..', 'skills', 'viz-timeline-master', 'scripts', 'read_doc.py')
      else if (ext !== '.pdf' && EXTRACTABLE_EXTENSIONS.includes(ext)) {
        const parsed = await extractIntakeDocument({ name }, { signal, stage: 'local', original: bytes })
        if (parsed.document.truncated || parsed.sourceText.length > 100000) throw failure('intake_split_required', '文字超限，请拆分')
        options.text = parsed.sourceText
      }
      await writeFile(options.source, bytes, { mode: 0o600, signal })
      const { pages, visualPages } = await runOcrWorker(options, { signal })
      source.pages = pages
      source.readStatus = options.waived ? 'waived' : visualPages ? 'unread' : 'read'
      result.visualPages += visualPages
    } catch (error) {
      source.error = signal?.aborted ? 'intake_cancelled' : error.code || 'intake_probe_failed'
      if (signal?.aborted) result.cancelled = true
    } finally { await cleanupTempDir(dir) }
    result[source.readStatus]++
  }
  return result
}
