import { layoutPageText } from '../pdf-text-order.mjs'

export const MAX_PROJECTION = 5_000_000
export const TRUNCATED = '[文本超出提取上限，已截断]'

const usableLayer = /(?:[\p{L}\p{N}][^\p{L}\p{N}]*){10}/u

let pdfReady = null
export async function loadPdf() {
  if (pdfReady === null) {
    pdfReady = (async () => {
      const mod = await import('../vendor/unpdf/index.mjs')
      await mod.definePDFJSModule(() => import('../vendor/unpdf/pdfjs.mjs'))
      return mod
    })()
  }
  return pdfReady
}

export function cleanLayer(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^(?:(?:由\s*)?扫描全能王(?:\s*扫描)?|(?:scanned\s+(?:by|with)\s+)?camscanner|第\s*\d+\s*页(?:\s*共\s*\d+\s*页)?|page\s+\d+(?:\s*of\s*\d+)?)$/iu.test(line.trim()))
    .join('\n').trim()
    .replace(/^(?:[-–—]\s*\d+\s*[-–—]|\d{1,3}\s*\/\s*\d{1,3})$/u, '')
}

export function hasUsablePdfTextLayer(text) {
  return usableLayer.test(cleanLayer(text))
}

function buildPageLines(page, items) {
  const [left, bottom, right, top] = page.view
  const lines = []
  for (const item of items) {
    if (!item.str?.trim()) continue
    const [a, b, c, d, x, y] = item.transform
    const rect = a > 0 && d > 0 && b === 0 && c === 0 && item.width > 0 && item.height > 0
      ? { x: x - left, y: top - y - item.height, width: item.width, height: item.height, pageWidth: right - left, pageHeight: top - bottom, rotation: page.rotate, space: 'pdf' }
      : null
    lines.push({ text: item.str, rect })
  }
  return lines
}

async function scanPdfPages(doc, startPage, end, pdfMode, signal) {
  const pages = [], riskPages = [], candidates = [], coverage = []
  let projected = 0, truncated = false
  for (let number = startPage; number <= end; number++) {
    if (signal && (number - startPage) % 8 === 7) await new Promise((r) => setImmediate(r))
    signal?.throwIfAborted()
    const page = await doc.getPage(number)
    const { items } = await page.getTextContent()
    signal?.throwIfAborted()
    const raw = layoutPageText(items)
    const layer = cleanLayer(raw)
    const usable = usableLayer.test(layer)
    const risk = layer.replace(/\s/gu, '').length < 80
    if (risk) riskPages.push(number)
    if (pdfMode === 'local' ? risk : pdfMode === 'auto' && !usable) candidates.push(number)
    const lines = buildPageLines(page, items)
    coverage.push({ page: number, source: usable ? 'text-layer' : 'missing', ...(!usable && { reason: layer ? 'short_text' : 'no_body' }) })
    pages.push({ page: number, text: usable ? layer : '', lines, ...(!usable || raw !== layer ? { rawLayer: raw } : {}) })
    page.cleanup?.()
    if (usable) projected += layer.length + (projected ? 2 : 0)
    if (projected >= MAX_PROJECTION) {
      truncated = projected > MAX_PROJECTION || number < end
      break
    }
  }
  return { pages, riskPages, candidates, coverage, truncated }
}

async function applyOcrToPages(candidates, pages, coverage, startPage, pdfMode, options) {
  const { signal, recognizePages } = options
  if (!candidates.length || !recognizePages) return
  signal?.throwIfAborted()
  let results
  try {
    results = await recognizePages(candidates, signal, pdfMode)
  } catch (error) {
    if (signal?.aborted || error.name === 'AbortError') throw error
    results = candidates.map((page) => ({ page, error: error.code || 'intake_ocr_failed' }))
  }
  signal?.throwIfAborted()
  const byPage = new Map(results.map((r) => [Number(r.page), r]))
  for (const number of candidates) {
    const row = byPage.get(number), info = coverage[number - startPage], page = pages[number - startPage]
    const recognized = cleanLayer(row?.text ?? '')
    const barePageNumber = recognized === String(number) && recognized === page.rawLayer?.trim()
    if (pdfMode === 'local') {
      page.candidates = { native: page.rawLayer ?? page.text, tesseract: row?.text ?? '', confidence: row?.confidence ?? null, dpi: row?.dpi, language: row?.language }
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

function assembleProjectedPages(pages, coverage, truncated, signal) {
  const parts = []
  let chars = 0
  for (const [i, page] of pages.entries()) {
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
  return { parts, chars, truncated }
}

export async function extractPdfDetailed(buffer, options) {
  const { signal, pdfMode = 'auto', startPage = 1, endPage } = options
  if (!['auto', 'off', 'native', 'local'].includes(pdfMode)) {
    throw Object.assign(new Error('不支持的 PDF 识别方式'), { code: 'pdf_mode_unsupported' })
  }
  const pdf = await loadPdf()
  const doc = await pdf.getDocumentProxy(new Uint8Array(buffer))
  try {
    const total = doc.numPages, end = endPage ?? total
    if (total > 500) throw Object.assign(new Error('PDF 超过 500 页，请拆分后再读取'), { code: 'pdf_page_limit' })
    if (!Number.isInteger(startPage) || !Number.isInteger(end) || startPage < 1 || startPage > end || end > total) {
      throw Object.assign(new Error('所选页超出 PDF 实际范围'), { code: 'pdf_page_range' })
    }
    const scanned = await scanPdfPages(doc, startPage, end, pdfMode, signal)
    await applyOcrToPages(scanned.candidates, scanned.pages, scanned.coverage, startPage, pdfMode, options)
    const { parts, chars, truncated } = assembleProjectedPages(scanned.pages, scanned.coverage, scanned.truncated, signal)
    const { pages, coverage, riskPages } = scanned
    return {
      kind: 'pdf', text: parts.join('\n\n'), pages, sheets: [], footnotes: [], coverage,
      page_count: total, riskPages, truncated, total_chars: chars,
      total_chars_exact: !truncated && startPage === 1 && end === total,
      covered_pages: coverage.filter((r) => r.source !== 'missing' && !r.partial).map((r) => r.page),
      ...((truncated || end < total) && { next_page: truncated ? pages.at(-1).page + (coverage.at(-1).partial ? 0 : 1) : end + 1 }),
      needs_ocr: coverage.some((r) => r.source === 'missing'),
    }
  } finally {
    await doc.loadingTask.destroy()
  }
}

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
