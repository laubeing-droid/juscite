import type { ReactElement } from 'react'
import { locatePageQuote } from '../../lib/citation-content'
import { useEffect, useRef, useState, useMemo } from 'react'
import { FileText, Highlighter, Loader2, MessageSquareText } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'
import { orderTextItemLines, type TextItemGeometry } from '../../lib/pdf-text-order'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

const PDF_RENDER_TIMEOUT_MS = 20000
const TEXT_LAYER_ROTATION: Partial<Record<number, string>> = {
  90: 'rotate(90deg) translateY(-100%)',
  180: 'rotate(180deg) translate(-100%, -100%)',
  270: 'rotate(270deg) translateX(-100%)'
}
const PDFJS_ASSET_BASE_URL = new URL('pdfjs/', window.location.href).toString()

type PdfRenderedPage = {
  pageNumber: number
  width: number
  height: number
  dataUrl: string
  textContent: Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>> | null
  viewport: ReturnType<pdfjsLib.PDFPageProxy['getViewport']>
}

type PdfHighlightRect = {
  left: number
  top: number
  width: number
  height: number
}

type PdfPageSelection = {
  text: string
  rects: PdfHighlightRect[]
  toolbarLeft: number
  toolbarTop: number
}

export type PdfTextSelection = {
  text: string
  pageNumber: number
}

type CitationMatch = { status: string; charStart?: number; charEnd?: number }
type PdfCitation = { quote: string; verify: (text: string, quote: string) => CitationMatch }

type PdfTextContent = NonNullable<PdfRenderedPage['textContent']>

/**
 * Rebuild the page's text content in visual reading order (P01-W55/U0092).
 *
 * A PDF content stream emits text in drawing order, which on multi-column
 * pages is not reading order; the pure-geometry module sorts items into
 * columns left to right and lines top to bottom. It expects PDF user space
 * with y growing upward, so every item origin is normalized through the SAME
 * render viewport first — on a 90/270 rotated page raw user-space coordinates
 * would mix axes, viewport coordinates do not. Items keep their own transform,
 * so the text layer still places each span at its original spot; only the DOM
 * order (what select/copy reads back) follows the sorted lines.
 */
function readingOrderedTextContent(textContent: PdfTextContent, viewport: PdfRenderedPage['viewport']): PdfTextContent {
  const items = textContent.items
  const geometries: TextItemGeometry[] = []
  for (const item of items) {
    // Marked-content-only items carry no geometry; bail to drawing order
    // rather than guessing a placement (pdf.js never emits these by default).
    if (!('transform' in item)) return textContent
    const [viewX, viewY] = viewport.convertToViewportPoint(item.transform[4]!, item.transform[5]!)
    // Viewport y grows downward from the page top; the ordering module wants
    // PDF-style y-up, and a rotated run extends along the other display axis.
    const rotated = viewport.rotation % 180 !== 0
    geometries.push({
      x: viewX,
      y: -viewY,
      w: (rotated ? item.height : item.width) * viewport.scale,
      h: (rotated ? item.width : item.height) * viewport.scale
    })
  }
  const order = orderTextItemLines(geometries).flat()
  if (order.length !== items.length) return textContent
  return { ...textContent, items: order.map((index) => items[index]!) }
}

type SourceRect = { x:number; y:number; width:number; height:number; pageWidth:number; pageHeight:number; space:'image'|'pdf' }

export function sourceOverlay(r:SourceRect, viewport:PdfRenderedPage['viewport']): React.CSSProperties {
  const [left,bottom,right,top] = viewport.viewBox
  // 版面识别使用已按页旋转的原图像素。数字文本框来自未旋转 PDF 原页左上角。
  const x=(v:number)=>left+v*(right-left)/r.pageWidth
  const y=(v:number)=>top-v*(top-bottom)/r.pageHeight
  const [x1,y1,x2,y2]=r.space==='image'
    ? [r.x*viewport.width/r.pageWidth,r.y*viewport.height/r.pageHeight,
      (r.x+r.width)*viewport.width/r.pageWidth,(r.y+r.height)*viewport.height/r.pageHeight]
    : viewport.convertToViewportRectangle([x(r.x),y(r.y),x(r.x+r.width),y(r.y+r.height)])
  return {position:'absolute',background:'#ffc10755',outline:'1px solid #cd7600',
    left:Math.min(x1,x2)*100/viewport.width+'%',top:Math.min(y1,y2)*100/viewport.height+'%',
    width:Math.abs(x2-x1)*100/viewport.width+'%',height:Math.abs(y2-y1)*100/viewport.height+'%'}
}

function PdfSelectablePage({
  page,
  fileName,
  onAskAI,
  citation, rects
}: {
  rects?: SourceRect[]
  page: PdfRenderedPage
  fileName: string
  onAskAI?: (selection: PdfTextSelection) => void
  citation?: PdfCitation
}): ReactElement {
  const pageRef = useRef<HTMLDivElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<PdfPageSelection | null>(null)
  const [highlights, setHighlights] = useState<Array<{ id: number; rects: PdfHighlightRect[] }>>([])

  const [citationRects, setCitationRects] = useState<PdfHighlightRect[]>([])
  const [citationStatus, setCitationStatus] = useState('unavailable')

  useEffect(() => {
    const container = textLayerRef.current
    if (!container) return
    container.replaceChildren()
    setCitationRects([])
    setCitationStatus('unavailable')
    if (!page.textContent) return
    container.style.setProperty('--total-scale-factor', String(page.viewport.scale * page.viewport.userUnit))
    container.style.setProperty('--scale-round-x', '1px')
    container.style.setProperty('--scale-round-y', '1px')
    container.style.transform = TEXT_LAYER_ROTATION[page.viewport.rotation] ?? ''
    const textLayer = new pdfjsLib.TextLayer({
      textContentSource: readingOrderedTextContent(page.textContent, page.viewport),
      container,
      viewport: page.viewport
    })
    let alive = true
    let observer: ResizeObserver | undefined
    void textLayer.render().then(() => {
      const pageElement = pageRef.current
      if (!alive || !citation || !pageElement) return
      const spans = textLayer.textDivs.flatMap((span) => {
        const node = span.firstChild
        return node instanceof Text ? [node] : []
      })
      const text = spans.map(node => node.data).join('')
      const match = citation.verify(text, citation.quote)
      if (!['exact','candidate'].includes(match.status) || match.charStart == null || match.charEnd == null) {
        setCitationStatus(match.status)
        return
      }
      let offset = 0
      const start = match.charStart
      const end = match.charEnd
      const ranges: Range[] = []
      for (const node of spans) {
        const from = Math.max(0, start - offset)
        const to = Math.min(node.length, end - offset)
        if (from < to) {
          const range = document.createRange()
          range.setStart(node, from)
          range.setEnd(node, to)
          ranges.push(range)
        }
        offset += node.length
      }
      const measure = (): void => {
        const bounds = pageElement.getBoundingClientRect()
        const rects = ranges.flatMap(range => Array.from(range.getClientRects()))
          .filter(rect => rect.width > 0 && rect.height > 0)
          .map(rect => ({ left: rect.left - bounds.left, top: rect.top - bounds.top, width: rect.width, height: rect.height }))
        setCitationRects(rects)
        setCitationStatus(rects.length ? match.status : 'unavailable')
      }
      measure()
      observer = new ResizeObserver(measure)
      observer.observe(pageElement)
    }).catch(() => {
      if (alive && citation) setCitationStatus('unavailable')
    })
    return () => {
      alive = false
      observer?.disconnect()
      textLayer.cancel()
      container.replaceChildren()
    }
  }, [page, citation])

  const captureSelection = (): void => {
    window.setTimeout(() => {
      const browserSelection = window.getSelection()
      const pageElement = pageRef.current
      const textLayer = textLayerRef.current
      if (!browserSelection || browserSelection.isCollapsed || !pageElement || !textLayer) {
        setSelection(null)
        return
      }
      const anchorInside = Boolean(browserSelection.anchorNode && textLayer.contains(browserSelection.anchorNode))
      const focusInside = Boolean(browserSelection.focusNode && textLayer.contains(browserSelection.focusNode))
      if (!anchorInside || !focusInside || browserSelection.rangeCount === 0) return

      const text = browserSelection.toString().replace(/\s+/g, ' ').trim()
      if (!text) {
        setSelection(null)
        return
      }

      const pageRect = pageElement.getBoundingClientRect()
      const clientRects = Array.from(browserSelection.getRangeAt(0).getClientRects())
        .filter((rect) => rect.width > 0.5 && rect.height > 0.5)
      if (clientRects.length === 0) return

      const rects = clientRects.map((rect) => ({
        left: Math.max(0, rect.left - pageRect.left),
        top: Math.max(0, rect.top - pageRect.top),
        width: Math.min(pageRect.width, rect.width),
        height: Math.min(pageRect.height, rect.height)
      }))
      const bounds = browserSelection.getRangeAt(0).getBoundingClientRect()
      const toolbarWidth = onAskAI ? 150 : 78
      const centeredLeft = bounds.left - pageRect.left + (bounds.width - toolbarWidth) / 2
      const toolbarLeft = Math.max(8, Math.min(pageRect.width - toolbarWidth - 8, centeredLeft))
      const above = bounds.top - pageRect.top - 42
      const toolbarTop = above >= 8
        ? above
        : Math.min(pageRect.height - 40, bounds.bottom - pageRect.top + 8)

      setSelection({
        text: text.slice(0, 6000),
        rects,
        toolbarLeft,
        toolbarTop
      })
    }, 0)
  }

  const clearBrowserSelection = (): void => {
    window.getSelection()?.removeAllRanges()
    setSelection(null)
  }

  const addHighlight = (): void => {
    if (!selection) return
    setHighlights((current) => [
      ...current,
      { id: Date.now(), rects: selection.rects }
    ])
    clearBrowserSelection()
  }

  const askAI = (): void => {
    if (!selection || !onAskAI) return
    onAskAI({ text: selection.text, pageNumber: page.pageNumber })
    clearBrowserSelection()
  }

  return (
    <figure className="w-full">
      <div
        ref={pageRef}
        className="relative mx-auto overflow-hidden rounded-[4px] bg-white shadow-sm"
        style={{ width: page.width, height: page.height, maxWidth: '100%' }}
        onMouseUp={captureSelection}
      >
        <img
          src={page.dataUrl}
          alt={`${fileName} 第 ${page.pageNumber} 页`}
          className="block h-full w-full select-none"
          draggable={false}
        />
        <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">
          {citationRects.map((rect, index) => (
            <span key={index} data-pdf-citation-highlight className="absolute rounded-sm bg-green-400/40 mix-blend-multiply" style={rect} />
          ))}
          {rects?.map((r,i)=><div key={i} data-source-rect="" style={sourceOverlay(r,page.viewport)} />)}
          {highlights.flatMap((highlight) => highlight.rects.map((rect, index) => (
            <span
              key={`${highlight.id}_${index}`}
              className="pdfjs-persistent-highlight absolute rounded-[2px] mix-blend-multiply"
              style={rect}
            />
          )))}
        </div>
        <div ref={textLayerRef} className="textLayer pdfjs-text-layer" />
        {selection ? (
          <div
            data-pdf-selection-toolbar
            className="absolute z-[5] flex h-8 items-center gap-1 rounded-[12px] border border-ds-border bg-[var(--ds-elevated)] p-1 text-[11px] text-[var(--ds-ink)] shadow-[var(--ds-shadow-dropdown)] backdrop-blur-xl"
            style={{ left: selection.toolbarLeft, top: selection.toolbarTop }}
            onMouseDown={(event) => event.preventDefault()}
          >
            <button
              type="button"
              onClick={addHighlight}
              className="flex h-6 items-center gap-1 rounded-[8px] px-2 font-medium transition hover:bg-ds-hover active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]"
              title="高亮选中文字"
            >
              <Highlighter className="h-3.5 w-3.5" strokeWidth={1.8} />
              高亮
            </button>
            {onAskAI ? (
              <button
                type="button"
                onClick={askAI}
                className="flex h-6 items-center gap-1 rounded-[8px] px-2 font-medium text-[var(--ds-accent)] transition hover:bg-[var(--ds-accent-soft)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]"
                title="引用选中文字询问 AI"
              >
                <MessageSquareText className="h-3.5 w-3.5" strokeWidth={1.8} />
                询问 AI
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <figcaption className="mt-2 text-center text-[11px] text-[var(--ds-muted)]">
        第 {page.pageNumber} 页
        {citation ? <span role="status" data-pdf-citation={citationStatus}
          className={citationStatus === 'candidate' ? 'bg-yellow-300/30' : undefined}>
          {citationStatus === 'exact' ? ' · 已核对逐字引文' : citationStatus === 'ambiguous'
            ? ' · 引文在本页多处重复' : citationStatus === 'mismatch' ? ' · 原页未匹配引文'
              : citationStatus === 'candidate' ? ' · 定位候选（非逐字）' : ' · 定位不可用，原页文字未核'}
        </span> : null}
      </figcaption>
    </figure>
  )
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      (value) => {
        window.clearTimeout(timeout)
        resolve(value)
      },
      (error: unknown) => {
        window.clearTimeout(timeout)
        reject(error)
      }
    )
  })
}

function base64ToBytes(base64Content: string): Uint8Array {
  const byteString = atob(base64Content)
  const bytes = new Uint8Array(byteString.length)
  for (let i = 0; i < byteString.length; i += 1) {
    bytes[i] = byteString.charCodeAt(i)
  }
  return bytes
}

export async function extractPdfTextFromBase64(base64Content: string, maxChars = 30000): Promise<string> {
  if (!base64Content) return ''
  let pdf: pdfjsLib.PDFDocumentProxy | null = null
  try {
    pdf = await withTimeout(
      pdfjsLib.getDocument({
        data: base64ToBytes(base64Content),
        cMapUrl: `${PDFJS_ASSET_BASE_URL}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${PDFJS_ASSET_BASE_URL}standard_fonts/`
      }).promise,
      PDF_RENDER_TIMEOUT_MS,
      'PDF 文本读取超时'
    )
    const chunks: string[] = []
    let totalLength = 0
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await withTimeout(pdf.getPage(pageNumber), PDF_RENDER_TIMEOUT_MS, `第 ${pageNumber} 页文本读取超时`)
      const textContent = await withTimeout(page.getTextContent(), PDF_RENDER_TIMEOUT_MS, `第 ${pageNumber} 页文本解析超时`)
      const pageText = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (pageText) {
        const chunk = `第 ${pageNumber} 页：\n${pageText}`
        chunks.push(chunk)
        totalLength += chunk.length
      }
      if (totalLength >= maxChars) break
    }
    return chunks.join('\n\n').slice(0, maxChars)
  } finally {
    if (pdf) void pdf.destroy()
  }
}

export type ControlledPdfAnnotation = {
  id: string
  pageNumber: number
  text?: string
  rect: { x: number; y: number; width: number; height: number }
  label?: string
}

/** OpenContracts 0.1.4 convert.ts coordinate semantics: viewport pixels -> normalized [0,1] box. */
export function viewportToNormalizedRect(
  rect: { left: number; top: number; width: number; height: number },
  viewport: { width: number; height: number }
): { x: number; y: number; width: number; height: number } {
  const vw = Math.max(1, viewport.width)
  const vh = Math.max(1, viewport.height)
  return {
    x: Math.max(0, Math.min(1, rect.left / vw)),
    y: Math.max(0, Math.min(1, rect.top / vh)),
    width: Math.max(0, Math.min(1, rect.width / vw)),
    height: Math.max(0, Math.min(1, rect.height / vh))
  }
}

export function normalizedRectToViewport(
  rect: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number }
): { left: number; top: number; width: number; height: number } {
  return {
    left: rect.x * viewport.width,
    top: rect.y * viewport.height,
    width: rect.width * viewport.width,
    height: rect.height * viewport.height
  }
}

type Props = {
  sourceId?: string
  revision?: string | number
  rects?: SourceRect[]
  initialPage?: number
  initialQuote?: string
  endPage?: number
  base64Content: string
  fileName: string
  onAskAI?: (selection: PdfTextSelection) => void
  pageNumber?: number
  citation?: PdfCitation
  annotations?: ControlledPdfAnnotation[]
  onAnnotate?: (annotation: ControlledPdfAnnotation) => void
  annotationMode?: boolean
  onDocumentProxy?: (proxy: pdfjsLib.PDFDocumentProxy | null) => void
  jumpTarget?: { pageNumber: number; rect?: { x: number; y: number; width: number; height: number } }
}

export function PdfJsPreview({base64Content,fileName,onAskAI,pageNumber,citation,initialPage,initialQuote,endPage,sourceId,revision,rects,annotations,onAnnotate,annotationMode,onDocumentProxy,jumpTarget}: Props): ReactElement {
  const selectedPage = jumpTarget?.pageNumber ?? initialPage ?? pageNumber
  const targets=useMemo(()=>initialQuote?.split('[[PAGE_BREAK]]').map(quote=>({quote,verify:locatePageQuote})),[initialQuote])
  const containerRef = useRef<HTMLDivElement>(null)
  const renderWidthRef = useRef(480)
  const [selectedWidth, setSelectedWidth] = useState(0)
  const [pages, setPages] = useState<PdfRenderedPage[]>([])
  const [loading, setLoading] = useState(false)
  const [renderingMore, setRenderingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Measure container width once on mount via a ref; ResizeObserver updates
  // the ref but never re-renders, preventing the flash-loop from PDF re-render.
  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const updateWidth = (): void => {
      const width = Math.floor(element.clientWidth)
      if (width <= 0) return
      renderWidthRef.current = Math.min(Math.max(width - 32, 280), 960)
      if (selectedPage !== undefined) setSelectedWidth(renderWidthRef.current)
    }
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [selectedPage])

  useEffect(() => {
    let cancelled = false
    let task: ReturnType<typeof pdfjsLib.getDocument> | undefined
    let painting: ReturnType<pdfjsLib.PDFPageProxy['render']> | undefined
    let surface: HTMLCanvasElement | undefined
    const renderPdf = async (): Promise<void> => {
      if (!base64Content) return
      const w = selectedPage === undefined ? renderWidthRef.current : selectedWidth
      if (w <= 0) return
      setLoading(true)
      setRenderingMore(false)
      setError(null)
      setPages([])
      let pdf: pdfjsLib.PDFDocumentProxy | null = null
      const textLayerPromises: Promise<void>[] = []
      try {
        task = pdfjsLib.getDocument({
            data: base64ToBytes(base64Content),
            cMapUrl: `${PDFJS_ASSET_BASE_URL}cmaps/`,
            cMapPacked: true,
            standardFontDataUrl: `${PDFJS_ASSET_BASE_URL}standard_fonts/`
          })
        pdf = await withTimeout(
          task.promise,
          PDF_RENDER_TIMEOUT_MS,
          'PDF 加载超时'
        )
        if (annotationMode && onDocumentProxy) onDocumentProxy(pdf)
        if (selectedPage !== undefined && (selectedPage < 1 || selectedPage > pdf.numPages || !Number.isInteger(selectedPage))) {
          throw new Error('原 PDF 没有此页')
        }
        if(targets && (!selectedPage || targets.length>2 || (targets.length===2 && (endPage!==selectedPage+1 || endPage>pdf.numPages)))){
          throw new Error('定位不可用，请核对原件顺序页范围')
        }
        const firstPage = selectedPage ?? 1
        for (let pageNumber = firstPage; pageNumber <= (targets?.length===2?firstPage+1:selectedPage ?? pdf.numPages); pageNumber += 1) {
          if (cancelled) break
          if (pageNumber > firstPage) {
            setLoading(false)
            setRenderingMore(true)
          }
          const page = await withTimeout(pdf.getPage(pageNumber), PDF_RENDER_TIMEOUT_MS, `第 ${pageNumber} 页读取超时`)
          if (cancelled) break
          const baseViewport = page.getViewport({ scale: 1 })
          const scale = w / baseViewport.width
          const viewport = page.getViewport({ scale })
          const canvas = document.createElement('canvas')
          const context = canvas.getContext('2d')
          if (!context) throw new Error('无法创建 PDF 预览画布')
          const ratio = window.devicePixelRatio || 1
          canvas.width = Math.floor(viewport.width * ratio)
          canvas.height = Math.floor(viewport.height * ratio)
          canvas.style.width = `${viewport.width}px`
          canvas.style.height = `${viewport.height}px`
          context.setTransform(ratio, 0, 0, ratio, 0, 0)
          surface = canvas
          painting = page.render({ canvas, canvasContext: context, viewport })
          await withTimeout(
            painting.promise,
            PDF_RENDER_TIMEOUT_MS,
            `第 ${pageNumber} 页渲染超时`
          )
          if (cancelled) break

          const renderedPage: PdfRenderedPage = {
            pageNumber,
            width: viewport.width,
            height: viewport.height,
            dataUrl: canvas.toDataURL('image/png'),
            textContent: null,
            viewport
          }
          canvas.width=canvas.height=0
          setPages((prev) => [...prev, renderedPage])
          setLoading(false)

          const textLayerPromise = withTimeout(
            page.getTextContent(),
            PDF_RENDER_TIMEOUT_MS,
            `第 ${pageNumber} 页文字解析超时`
          ).then((textContent) => {
            if (cancelled) return
            setPages((prev) =>
              prev.map((item) =>
                item.pageNumber === pageNumber ? { ...item, textContent } : item
              )
            )
          }).catch(() => undefined)
          textLayerPromises.push(textLayerPromise)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'PDF 预览渲染失败')
      } finally {
        await Promise.allSettled(textLayerPromises)
        if(surface)surface.width=surface.height=0
        if (!cancelled && !(annotationMode && onDocumentProxy)) void task?.destroy()
        task=undefined
        if (!cancelled) setLoading(false)
        if (!cancelled) setRenderingMore(false)
      }
    }
    void renderPdf()
    return () => {
      cancelled = true
      painting?.cancel()
      if (annotationMode && onDocumentProxy) onDocumentProxy(null)
      void task?.destroy()
    }
  }, [base64Content, selectedPage, selectedWidth, sourceId, revision, targets, endPage, annotationMode, onDocumentProxy, annotations, onAnnotate])

  return (
    <div ref={containerRef} className="min-h-full bg-[var(--ds-main)]">
      {loading && pages.length === 0 ? (
        <div className="flex h-full min-h-[320px] items-center justify-center gap-2 text-[13px] text-[var(--ds-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />
          正在渲染 PDF...
        </div>
      ) : null}
      {error ? (
        <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 p-6 text-center text-[13px] text-[var(--ds-muted)]">
          <FileText className="h-10 w-10 text-slate-300" strokeWidth={1.4} />
          <div className="font-medium text-[var(--ds-ink)]">PDF 预览失败</div>
          <div className="max-w-sm break-words">{error}</div>
        </div>
      ) : null}
      {pages.length > 0 ? (
        <div className="flex flex-col items-center gap-4 p-4">
          {pages.map((page) => (
            <PdfSelectablePage
              key={JSON.stringify([sourceId,revision,page.pageNumber])}
              page={page}
              fileName={fileName}
              rects={rects}
              onAskAI={onAskAI}
              citation={targets?.[page.pageNumber-(selectedPage??1)]??citation}
            />
          ))}
          {renderingMore ? (
            <div className="flex items-center gap-2 pb-4 text-[12px] text-[var(--ds-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
              继续渲染...
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
