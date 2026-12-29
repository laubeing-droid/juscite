import type { ReactElement } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Highlighter, Loader2, MessageSquareText } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import { locatePageQuote } from '../../lib/citation-content'
import {
  PDF_RENDER_TIMEOUT_MS, TEXT_LAYER_ROTATION, computePdfPageSelection, extractPdfTextFromBase64,
  mountCitationRanges, normalizedRectToViewport, pdfDocOptions, readingOrderedTextContent,
  renderPdfPageToDataUrl, sourceOverlay, viewportToNormalizedRect, withPdfTimeout,
  type ControlledPdfAnnotation, type PdfCitation, type PdfHighlightRect, type PdfPageSelection,
  type PdfRenderedPage, type PdfTextSelection, type SourceRect
} from './pdf-js-helpers'

export { extractPdfTextFromBase64, normalizedRectToViewport, sourceOverlay, viewportToNormalizedRect }
export type { ControlledPdfAnnotation, PdfTextSelection }

const CITATION_STATUS_LABEL: Record<string, string> = {
  exact: ' · 已核对逐字引文', ambiguous: ' · 引文在本页多处重复',
  mismatch: ' · 原页未匹配引文', candidate: ' · 定位候选（非逐字）'
}

function PdfSelectablePage({ page, fileName, onAskAI, citation, rects }: {
  rects?: SourceRect[]; page: PdfRenderedPage; fileName: string
  onAskAI?: (selection: PdfTextSelection) => void; citation?: PdfCitation
}): ReactElement {
  const pageRef = useRef<HTMLDivElement>(null), textLayerRef = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<PdfPageSelection | null>(null)
  const [highlights, setHighlights] = useState<Array<{ id: number; rects: PdfHighlightRect[] }>>([])
  const [citationRects, setCitationRects] = useState<PdfHighlightRect[]>([])
  const [citationStatus, setCitationStatus] = useState('unavailable')

  useEffect(() => {
    const container = textLayerRef.current; if (!container) return
    container.replaceChildren(); setCitationRects([]); setCitationStatus('unavailable')
    if (!page.textContent) return
    container.style.setProperty('--total-scale-factor', String(page.viewport.scale * page.viewport.userUnit))
    container.style.setProperty('--scale-round-x', '1px'); container.style.setProperty('--scale-round-y', '1px')
    container.style.transform = TEXT_LAYER_ROTATION[page.viewport.rotation] ?? ''
    const textLayer = new pdfjsLib.TextLayer({ textContentSource: readingOrderedTextContent(page.textContent, page.viewport), container, viewport: page.viewport })
    let alive = true, observer: ResizeObserver | undefined
    void textLayer.render().then(() => {
      if (alive && citation && pageRef.current) observer = mountCitationRanges(textLayer.textDivs, pageRef.current, citation, setCitationRects, setCitationStatus)
    }).catch(() => { if (alive && citation) setCitationStatus('unavailable') })
    return () => { alive = false; observer?.disconnect(); textLayer.cancel(); container.replaceChildren() }
  }, [page, citation])

  const clearSel = (): void => { window.getSelection()?.removeAllRanges(); setSelection(null) }
  const captureSelection = (): void => {
    window.setTimeout(() => {
      if (!pageRef.current || !textLayerRef.current) { setSelection(null); return }
      setSelection(computePdfPageSelection(pageRef.current, textLayerRef.current, Boolean(onAskAI)))
    }, 0)
  }

  return (
    <figure className="w-full">
      <div ref={pageRef} className="relative mx-auto overflow-hidden rounded-[4px] bg-white shadow-sm" style={{ width: page.width, height: page.height, maxWidth: '100%' }} onMouseUp={captureSelection}>
        <img src={page.dataUrl} alt={`${fileName} 第 ${page.pageNumber} 页`} className="block h-full w-full select-none" draggable={false} />
        <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">
          {citationRects.map((rect, i) => <span key={i} data-pdf-citation-highlight className="absolute rounded-sm bg-green-400/40 mix-blend-multiply" style={rect} />)}
          {rects?.map((r, i) => <div key={i} data-source-rect="" style={sourceOverlay(r, page.viewport)} />)}
          {(Array.isArray(highlights) ? highlights : []).flatMap((h) => (Array.isArray(h?.rects) ? h.rects : []).map((rect, i) => <span key={`${h.id}_${i}`} className="pdfjs-persistent-highlight absolute rounded-[2px] mix-blend-multiply" style={rect} />))}
        </div>
        <div ref={textLayerRef} className="textLayer pdfjs-text-layer" />
        {selection ? (
          <div data-pdf-selection-toolbar className="absolute z-[5] flex h-8 items-center gap-1 rounded-[12px] border border-ds-border bg-[var(--ds-elevated)] p-1 text-[11px] text-[var(--ds-ink)] shadow-[var(--ds-shadow-dropdown)] backdrop-blur-xl" style={{ left: selection.toolbarLeft, top: selection.toolbarTop }} onMouseDown={(e) => e.preventDefault()}>
            <button type="button" onClick={() => { setHighlights((c) => [...c, { id: Date.now(), rects: selection.rects }]); clearSel() }} className="flex h-6 items-center gap-1 rounded-[8px] px-2 font-medium transition hover:bg-ds-hover active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]" title="高亮选中文字">
              <Highlighter className="h-3.5 w-3.5" strokeWidth={1.8} />高亮
            </button>
            {onAskAI ? <button type="button" onClick={() => { onAskAI({ text: selection.text, pageNumber: page.pageNumber }); clearSel() }} className="flex h-6 items-center gap-1 rounded-[8px] px-2 font-medium text-[var(--ds-accent)] transition hover:bg-[var(--ds-accent-soft)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]" title="引用选中文字询问 AI"><MessageSquareText className="h-3.5 w-3.5" strokeWidth={1.8} />询问 AI</button> : null}
          </div>
        ) : null}
      </div>
      <figcaption className="mt-2 text-center text-[11px] text-[var(--ds-muted)]">
        第 {page.pageNumber} 页
        {citation ? <span role="status" data-pdf-citation={citationStatus} className={citationStatus === 'candidate' ? 'bg-yellow-300/30' : undefined}>{CITATION_STATUS_LABEL[citationStatus] ?? ' · 定位不可用，原页文字未核'}</span> : null}
      </figcaption>
    </figure>
  )
}

type Props = {
  sourceId?: string; revision?: string | number; rects?: SourceRect[]; initialPage?: number; initialQuote?: string; endPage?: number
  base64Content: string; fileName: string; onAskAI?: (selection: PdfTextSelection) => void; pageNumber?: number; citation?: PdfCitation
  annotations?: ControlledPdfAnnotation[]; onAnnotate?: (annotation: ControlledPdfAnnotation) => void
  annotationMode?: boolean; onDocumentProxy?: (proxy: pdfjsLib.PDFDocumentProxy | null) => void
  jumpTarget?: { pageNumber: number; rect?: { x: number; y: number; width: number; height: number } }
}

function usePdfRenderedPages(params: {
  base64Content: string; selectedPage?: number; selectedWidth: number; renderWidthRef: React.MutableRefObject<number>
  targets?: PdfCitation[]; endPage?: number; annotationMode?: boolean; onDocumentProxy?: Props['onDocumentProxy']
  deps: unknown[]
}) {
  const [pages, setPages] = useState<PdfRenderedPage[]>([])
  const [loading, setLoading] = useState(false)
  const [renderingMore, setRenderingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let task: ReturnType<typeof pdfjsLib.getDocument> | undefined
    let painting: ReturnType<pdfjsLib.PDFPageProxy['render']> | undefined
    let surface: HTMLCanvasElement | undefined
    const run = async (): Promise<void> => {
      const w = params.selectedPage === undefined ? params.renderWidthRef.current : params.selectedWidth
      if (!params.base64Content || w <= 0) return
      setLoading(true); setRenderingMore(false); setError(null); setPages([])
      const textPromises: Promise<void>[] = []
      try {
        task = pdfjsLib.getDocument(pdfDocOptions(params.base64Content))
        const pdf = await withPdfTimeout(task.promise, PDF_RENDER_TIMEOUT_MS, 'PDF 加载超时')
        if (params.annotationMode && params.onDocumentProxy) params.onDocumentProxy(pdf)
        if (params.selectedPage !== undefined && (params.selectedPage < 1 || params.selectedPage > pdf.numPages || !Number.isInteger(params.selectedPage))) throw new Error('原 PDF 没有此页')
        if (params.targets && (!params.selectedPage || params.targets.length > 2 || (params.targets.length === 2 && (params.endPage !== params.selectedPage + 1 || params.endPage > pdf.numPages)))) throw new Error('定位不可用，请核对原件顺序页范围')
        const first = params.selectedPage ?? 1, last = params.targets?.length === 2 ? first + 1 : params.selectedPage ?? pdf.numPages
        for (let num = first; num <= last; num += 1) {
          if (cancelled) break
          if (num > first) { setLoading(false); setRenderingMore(true) }
          const { page, rendered } = await renderPdfPageToDataUrl(pdf, num, w, (p) => { painting = p }, (c) => { surface = c })
          if (cancelled) break
          setPages((prev) => [...prev, rendered]); setLoading(false)
          textPromises.push(withPdfTimeout(page.getTextContent(), PDF_RENDER_TIMEOUT_MS, `第 ${num} 页文字解析超时`).then((tc) => {
            if (!cancelled) setPages((prev) => prev.map((it) => it.pageNumber === num ? { ...it, textContent: tc } : it))
          }).catch(() => undefined))
        }
      } catch (err) { if (!cancelled) setError(err instanceof Error ? err.message : 'PDF 预览渲染失败') }
      finally {
        await Promise.allSettled(textPromises)
        if (surface) surface.width = surface.height = 0
        if (!cancelled && !(params.annotationMode && params.onDocumentProxy)) void task?.destroy()
        task = undefined
        if (!cancelled) { setLoading(false); setRenderingMore(false) }
      }
    }
    void run()
    return () => { cancelled = true; painting?.cancel(); if (params.annotationMode && params.onDocumentProxy) params.onDocumentProxy(null); void task?.destroy() }
  }, params.deps)

  return { pages, loading, renderingMore, error }
}

export function PdfJsPreview({ base64Content, fileName, onAskAI, pageNumber, citation, initialPage, initialQuote, endPage, sourceId, revision, rects, annotations, onAnnotate, annotationMode, onDocumentProxy, jumpTarget }: Props): ReactElement {
  const selectedPage = jumpTarget?.pageNumber ?? initialPage ?? pageNumber
  const targets = useMemo(() => initialQuote?.split('[[PAGE_BREAK]]').map((quote) => ({ quote, verify: locatePageQuote })), [initialQuote])
  const containerRef = useRef<HTMLDivElement>(null), renderWidthRef = useRef(480)
  const [selectedWidth, setSelectedWidth] = useState(0)

  useEffect(() => {
    const el = containerRef.current; if (!el) return
    const updateWidth = (): void => {
      const width = Math.floor(el.clientWidth); if (width <= 0) return
      renderWidthRef.current = Math.min(Math.max(width - 32, 280), 960)
      if (selectedPage !== undefined) setSelectedWidth(renderWidthRef.current)
    }
    updateWidth()
    const obs = new ResizeObserver(updateWidth); obs.observe(el)
    return () => obs.disconnect()
  }, [selectedPage])

  const { pages, loading, renderingMore, error } = usePdfRenderedPages({
    base64Content, selectedPage, selectedWidth, renderWidthRef, targets, endPage, annotationMode, onDocumentProxy,
    deps: [base64Content, selectedPage, selectedWidth, sourceId, revision, targets, endPage, annotationMode, onDocumentProxy, annotations, onAnnotate]
  })

  return (
    <div ref={containerRef} className="min-h-full bg-[var(--ds-main)]">
      {loading && pages.length === 0 ? <div className="flex h-full min-h-[320px] items-center justify-center gap-2 text-[13px] text-[var(--ds-muted)]"><Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />正在渲染 PDF...</div> : null}
      {error ? <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 p-6 text-center text-[13px] text-[var(--ds-muted)]"><FileText className="h-10 w-10 text-slate-300" strokeWidth={1.4} /><div className="font-medium text-[var(--ds-ink)]">PDF 预览失败</div><div className="max-w-sm break-words">{error}</div></div> : null}
      {pages.length > 0 ? (
        <div className="flex flex-col items-center gap-4 p-4">
          {pages.map((page) => <PdfSelectablePage key={JSON.stringify([sourceId, revision, page.pageNumber])} page={page} fileName={fileName} rects={rects} onAskAI={onAskAI} citation={targets?.[page.pageNumber - (selectedPage ?? 1)] ?? citation} />)}
          {renderingMore ? <div className="flex items-center gap-2 pb-4 text-[12px] text-[var(--ds-muted)]"><Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />继续渲染...</div> : null}
        </div>
      ) : null}
    </div>
  )
}
