import type { CSSProperties } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'
import { orderTextItemLines, type TextItemGeometry } from '../../lib/pdf-text-order'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export const PDF_RENDER_TIMEOUT_MS = 20000
export const TEXT_LAYER_ROTATION: Partial<Record<number, string>> = {
  90: 'rotate(90deg) translateY(-100%)',
  180: 'rotate(180deg) translate(-100%, -100%)',
  270: 'rotate(270deg) translateX(-100%)'
}
export const PDFJS_ASSET_BASE_URL = new URL('pdfjs/', window.location.href).toString()

export type PdfRenderedPage = {
  pageNumber: number; width: number; height: number; dataUrl: string
  textContent: Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>> | null
  viewport: ReturnType<pdfjsLib.PDFPageProxy['getViewport']>
}
export type PdfHighlightRect = { left: number; top: number; width: number; height: number }
export type PdfPageSelection = { text: string; rects: PdfHighlightRect[]; toolbarLeft: number; toolbarTop: number }
export type PdfTextSelection = { text: string; pageNumber: number }
export type CitationMatch = { status: string; charStart?: number; charEnd?: number }
export type PdfCitation = { quote: string; verify: (text: string, quote: string) => CitationMatch }
export type SourceRect = { x: number; y: number; width: number; height: number; pageWidth: number; pageHeight: number; space: 'image' | 'pdf' }
export type ControlledPdfAnnotation = { id: string; pageNumber: number; text?: string; rect: { x: number; y: number; width: number; height: number }; label?: string }

export function pdfDocOptions(base64Content: string) {
  return {
    data: base64ToBytes(base64Content),
    cMapUrl: `${PDFJS_ASSET_BASE_URL}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_ASSET_BASE_URL}standard_fonts/`
  }
}

export function withPdfTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then((v) => { window.clearTimeout(timeout); resolve(v) }, (e: unknown) => { window.clearTimeout(timeout); reject(e) })
  })
}

export function base64ToBytes(base64Content: string): Uint8Array {
  const byteString = atob(base64Content)
  const bytes = new Uint8Array(byteString.length)
  for (let i = 0; i < byteString.length; i += 1) bytes[i] = byteString.charCodeAt(i)
  return bytes
}

export function readingOrderedTextContent(
  textContent: NonNullable<PdfRenderedPage['textContent']>,
  viewport: PdfRenderedPage['viewport']
): NonNullable<PdfRenderedPage['textContent']> {
  const items = textContent.items, geometries: TextItemGeometry[] = []
  const rotated = viewport.rotation % 180 !== 0
  for (const item of items) {
    if (!('transform' in item)) return textContent
    const [viewX, viewY] = viewport.convertToViewportPoint(item.transform[4]!, item.transform[5]!)
    geometries.push({ x: viewX, y: -viewY, w: (rotated ? item.height : item.width) * viewport.scale, h: (rotated ? item.width : item.height) * viewport.scale })
  }
  const order = orderTextItemLines(geometries).flat()
  return order.length === items.length ? { ...textContent, items: order.map((i) => items[i]!) } : textContent
}

export function sourceOverlay(r: SourceRect, viewport: PdfRenderedPage['viewport']): CSSProperties {
  const [left, bottom, right, top] = viewport.viewBox
  const x = (v: number) => left + v * (right - left) / r.pageWidth
  const y = (v: number) => top - v * (top - bottom) / r.pageHeight
  const [x1, y1, x2, y2] = r.space === 'image'
    ? [r.x * viewport.width / r.pageWidth, r.y * viewport.height / r.pageHeight, (r.x + r.width) * viewport.width / r.pageWidth, (r.y + r.height) * viewport.height / r.pageHeight]
    : viewport.convertToViewportRectangle([x(r.x), y(r.y), x(r.x + r.width), y(r.y + r.height)])
  return {
    position: 'absolute', background: '#ffc10755', outline: '1px solid #cd7600',
    left: Math.min(x1, x2) * 100 / viewport.width + '%', top: Math.min(y1, y2) * 100 / viewport.height + '%',
    width: Math.abs(x2 - x1) * 100 / viewport.width + '%', height: Math.abs(y2 - y1) * 100 / viewport.height + '%'
  }
}

export function viewportToNormalizedRect(rect: { left: number; top: number; width: number; height: number }, viewport: { width: number; height: number }) {
  const vw = Math.max(1, viewport.width), vh = Math.max(1, viewport.height)
  return {
    x: Math.max(0, Math.min(1, rect.left / vw)), y: Math.max(0, Math.min(1, rect.top / vh)),
    width: Math.max(0, Math.min(1, rect.width / vw)), height: Math.max(0, Math.min(1, rect.height / vh))
  }
}

export function normalizedRectToViewport(rect: { x: number; y: number; width: number; height: number }, viewport: { width: number; height: number }) {
  return { left: rect.x * viewport.width, top: rect.y * viewport.height, width: rect.width * viewport.width, height: rect.height * viewport.height }
}

export async function extractPdfTextFromBase64(base64Content: string, maxChars = 30000): Promise<string> {
  if (!base64Content) return ''
  let pdf: pdfjsLib.PDFDocumentProxy | null = null
  try {
    pdf = await withPdfTimeout(pdfjsLib.getDocument(pdfDocOptions(base64Content)).promise, PDF_RENDER_TIMEOUT_MS, 'PDF 文本读取超时')
    const chunks: string[] = []
    let totalLength = 0
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await withPdfTimeout(pdf.getPage(pageNumber), PDF_RENDER_TIMEOUT_MS, `第 ${pageNumber} 页文本读取超时`)
      const textContent = await withPdfTimeout(page.getTextContent(), PDF_RENDER_TIMEOUT_MS, `第 ${pageNumber} 页文本解析超时`)
      const pageText = textContent.items.map((item) => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim()
      if (pageText) { const chunk = `第 ${pageNumber} 页：\n${pageText}`; chunks.push(chunk); totalLength += chunk.length }
      if (totalLength >= maxChars) break
    }
    return chunks.join('\n\n').slice(0, maxChars)
  } finally { if (pdf) void pdf.destroy() }
}

export function computePdfPageSelection(pageEl: HTMLDivElement, textLayer: HTMLDivElement, hasAskAI: boolean): PdfPageSelection | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  if (!sel.anchorNode || !textLayer.contains(sel.anchorNode) || !sel.focusNode || !textLayer.contains(sel.focusNode)) return null
  const text = sel.toString().replace(/\s+/g, ' ').trim()
  if (!text) return null
  const pageRect = pageEl.getBoundingClientRect()
  const rawRects = Array.from(sel.getRangeAt(0).getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5)
  if (!rawRects.length) return null
  const rects = rawRects.map((r) => ({ left: Math.max(0, r.left - pageRect.left), top: Math.max(0, r.top - pageRect.top), width: Math.min(pageRect.width, r.width), height: Math.min(pageRect.height, r.height) }))
  const bounds = sel.getRangeAt(0).getBoundingClientRect(), tbWidth = hasAskAI ? 150 : 78
  const toolbarLeft = Math.max(8, Math.min(pageRect.width - tbWidth - 8, bounds.left - pageRect.left + (bounds.width - tbWidth) / 2))
  const above = bounds.top - pageRect.top - 42
  return { text: text.slice(0, 6000), rects, toolbarLeft, toolbarTop: above >= 8 ? above : Math.min(pageRect.height - 40, bounds.bottom - pageRect.top + 8) }
}

export function mountCitationRanges(
  textDivs: HTMLElement[], pageEl: HTMLDivElement, citation: PdfCitation,
  setRects: (r: PdfHighlightRect[]) => void, setStatus: (s: string) => void
): ResizeObserver | undefined {
  const spans = textDivs.flatMap((span) => (span.firstChild instanceof Text ? [span.firstChild] : []))
  const match = citation.verify(spans.map((n) => n.data).join(''), citation.quote)
  if (!['exact', 'candidate'].includes(match.status) || match.charStart == null || match.charEnd == null) { setStatus(match.status); return undefined }
  let offset = 0
  const ranges: Range[] = []
  for (const node of spans) {
    const from = Math.max(0, match.charStart - offset), to = Math.min(node.length, match.charEnd - offset)
    if (from < to) { const r = document.createRange(); r.setStart(node, from); r.setEnd(node, to); ranges.push(r) }
    offset += node.length
  }
  const measure = (): void => {
    const b = pageEl.getBoundingClientRect()
    const rects = ranges.flatMap((r) => Array.from(r.getClientRects())).filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ left: r.left - b.left, top: r.top - b.top, width: r.width, height: r.height }))
    setRects(rects); setStatus(rects.length ? match.status : 'unavailable')
  }
  measure()
  const obs = new ResizeObserver(measure); obs.observe(pageEl)
  return obs
}

export async function renderPdfPageToDataUrl(
  pdf: pdfjsLib.PDFDocumentProxy, pageNumber: number, targetWidth: number,
  setPainting: (p: ReturnType<pdfjsLib.PDFPageProxy['render']> | undefined) => void,
  setSurface: (c: HTMLCanvasElement | undefined) => void
): Promise<{ page: pdfjsLib.PDFPageProxy; rendered: PdfRenderedPage }> {
  const page = await withPdfTimeout(pdf.getPage(pageNumber), PDF_RENDER_TIMEOUT_MS, `第 ${pageNumber} 页读取超时`)
  const viewport = page.getViewport({ scale: targetWidth / page.getViewport({ scale: 1 }).width })
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 PDF 预览画布')
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.floor(viewport.width * ratio); canvas.height = Math.floor(viewport.height * ratio)
  canvas.style.width = `${viewport.width}px`; canvas.style.height = `${viewport.height}px`
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); setSurface(canvas)
  const painting = page.render({ canvas, canvasContext: ctx, viewport }); setPainting(painting)
  await withPdfTimeout(painting.promise, PDF_RENDER_TIMEOUT_MS, `第 ${pageNumber} 页渲染超时`)
  const dataUrl = canvas.toDataURL('image/png')
  canvas.width = canvas.height = 0
  return { page, rendered: { pageNumber, width: viewport.width, height: viewport.height, dataUrl, textContent: null, viewport } }
}
