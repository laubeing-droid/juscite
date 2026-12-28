import { Check, Copy, Download, Maximize2, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  adaptiveFontSize,
  cacheMermaidResult,
  diagramWidthFromSvg,
  downloadSvg,
  ensureMermaidLabelVisibility,
  estimateLabelChars,
  expandSvgViewBox,
  getCachedMermaid,
  renderMermaid,
  type DiagramTheme,
  type MermaidRenderResult
} from './mmd-render'

export {
  adaptiveFontSize,
  diagramWidthFromSvg,
  ensureMermaidLabelVisibility,
  estimateLabelChars,
  expandSvgViewBox,
  renderMermaid
}

const COPY_RESET_MS = 2000
const MIN_ZOOM = 0.55
const MAX_ZOOM = 2
const ZOOM_STEP = 0.15
const MERMAID_SOURCE_REGEX =
  /^\s*(?:---[\s\S]*?---\s*)?(?:flowchart|graph|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|C4Context|mindmap|timeline|zenuml|sankey-beta|xychart-beta|block-beta|packet-beta|kanban|architecture-beta)\b/i

type RenderState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; svg: string; width: number }
  | { status: 'error'; message: string }

type LastReadyDiagram = MermaidRenderResult & { source: string; theme: DiagramTheme }

export function isMermaidLanguage(language: string): boolean {
  return ['mermaid', 'mmd'].includes(language.trim().toLowerCase())
}

export function looksLikeMermaidSource(source: string): boolean {
  return MERMAID_SOURCE_REGEX.test(source)
}

function currentTheme(): DiagramTheme {
  if (typeof document === 'undefined') return 'light'
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

function useDiagramTheme(): DiagramTheme {
  const [theme, setTheme] = useState<DiagramTheme>(currentTheme)
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(currentTheme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])
  return theme
}

function useCopySource(source: string): { copied: boolean; handleCopy: () => Promise<void> } {
  const [copied, setCopied] = useState(false)
  const resetRef = useRef<number | null>(null)
  useEffect(() => () => { if (resetRef.current !== null) window.clearTimeout(resetRef.current) }, [])

  const handleCopy = async (): Promise<void> => {
    if (!navigator.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(source)
      setCopied(true)
      if (resetRef.current !== null) window.clearTimeout(resetRef.current)
      resetRef.current = window.setTimeout(() => setCopied(false), COPY_RESET_MS)
    } catch {
      setCopied(false)
    }
  }
  return { copied, handleCopy }
}

function useMermaidRender(
  source: string,
  theme: DiagramTheme,
  isIncomplete: boolean,
  retryKey: number
): { renderState: RenderState; shownReady: MermaidRenderResult | null } {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const renderAttemptRef = useRef(0)
  const [renderState, setRenderState] = useState<RenderState>({ status: 'idle' })
  const lastReadyRef = useRef<LastReadyDiagram | null>(null)

  const lastReadyMatches =
    lastReadyRef.current !== null && lastReadyRef.current.source === source && lastReadyRef.current.theme === theme
  const shownReady: MermaidRenderResult | null =
    renderState.status === 'ready' ? renderState : lastReadyMatches ? lastReadyRef.current : null

  useEffect(() => {
    if (isIncomplete || !source.trim()) {
      setRenderState({ status: 'idle' })
      return
    }
    const cached = getCachedMermaid(source, theme)
    if (cached) {
      lastReadyRef.current = { source, theme, ...cached }
      setRenderState({ status: 'ready', ...cached })
      return
    }
    let cancelled = false
    const attempt = ++renderAttemptRef.current
    setRenderState({ status: 'loading' })
    void renderMermaid(source, theme, `juscite-mermaid-${reactId}-${attempt}`).then(
      (result) => {
        if (cancelled) return
        cacheMermaidResult(source, theme, result)
        lastReadyRef.current = { source, theme, ...result }
        setRenderState({ status: 'ready', ...result })
      },
      (error: unknown) => {
        if (cancelled) return
        setRenderState({ status: 'error', message: error instanceof Error ? error.message : '无法解析这张流程图' })
      }
    )
    return () => { cancelled = true }
  }, [isIncomplete, reactId, retryKey, source, theme])

  return { renderState, shownReady }
}

function IconButton({
  title,
  onClick,
  children,
  disabled = false
}: {
  title: string
  onClick: () => void
  children: ReactElement
  disabled?: boolean
}): ReactElement {
  return (
    <button type="button" className="ds-mermaid-action" title={title} aria-label={title} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}

function DiagramViewport({ svg, width, fullscreen = false }: { svg: string; width: number; fullscreen?: boolean }): ReactElement {
  const { t } = useTranslation()
  const [zoom, setZoom] = useState(1)
  const changeZoom = (delta: number): void => setZoom((value) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value + delta)))

  return (
    <div className={`ds-mermaid-viewport${fullscreen ? ' is-fullscreen' : ''}`} data-streamdown="mermaid">
      <div className="ds-mermaid-zoom-controls" aria-label={t('mermaidZoomControls')}>
        <IconButton title={t('mermaidZoomOut')} disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(-ZOOM_STEP)}>
          <Minus className="h-3.5 w-3.5" strokeWidth={2} />
        </IconButton>
        <span className="ds-mermaid-zoom-value">{Math.round(zoom * 100)}%</span>
        <IconButton title={t('mermaidZoomIn')} disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(ZOOM_STEP)}>
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
        </IconButton>
        <IconButton title={t('mermaidZoomReset')} onClick={() => setZoom(1)}>
          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.9} />
        </IconButton>
      </div>
      <div className="ds-mermaid-scroll">
        <div
          className="ds-mermaid-canvas"
          style={{ width: `${Math.round(width * zoom)}px` }}
          role="img"
          aria-label={t('mermaidDiagramLabel')}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>
  )
}

function MermaidHeader({
  copied,
  ready,
  onCopy,
  onDownload,
  onFullscreen
}: {
  copied: boolean
  ready: boolean
  onCopy: () => void
  onDownload: () => void
  onFullscreen: () => void
}): ReactElement {
  const { t } = useTranslation()
  return (
    <div className="ds-mermaid-header">
      <div className="ds-mermaid-title">
        <span className="ds-mermaid-title-mark" aria-hidden="true" />
        <span>{t('mermaidTitle')}</span>
        <span className="ds-mermaid-format">Mermaid</span>
      </div>
      <div className="ds-mermaid-actions">
        <IconButton title={copied ? t('mermaidSourceCopied') : t('mermaidCopySource')} onClick={onCopy}>
          {copied ? <Check className="h-3.5 w-3.5" strokeWidth={2.1} /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />}
        </IconButton>
        <IconButton title={t('mermaidDownloadSvg')} disabled={!ready} onClick={onDownload}>
          <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
        </IconButton>
        <IconButton title={t('mermaidViewFullscreen')} disabled={!ready} onClick={onFullscreen}>
          <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.9} />
        </IconButton>
      </div>
    </div>
  )
}

function MermaidFullscreenModal({ diagram, onClose }: { diagram: MermaidRenderResult; onClose: () => void }): ReactElement | null {
  const { t } = useTranslation()
  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="ds-mermaid-fullscreen" role="dialog" aria-modal="true" aria-label={t('mermaidFullscreenLabel')}>
      <div className="ds-mermaid-fullscreen-header">
        <span>{t('mermaidTitle')}</span>
        <IconButton title={t('mermaidExitFullscreen')} onClick={onClose}>
          <X className="h-4 w-4" strokeWidth={1.9} />
        </IconButton>
      </div>
      <DiagramViewport svg={diagram.svg} width={diagram.width} fullscreen />
    </div>,
    document.body
  )
}

export function MermaidDiagram({ code, isIncomplete = false }: { code: string; isIncomplete?: boolean }): ReactElement {
  const { t } = useTranslation()
  const source = useMemo(() => code.replace(/\n+$/, ''), [code])
  const theme = useDiagramTheme()
  const [retryKey, setRetryKey] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const { renderState, shownReady } = useMermaidRender(source, theme, isIncomplete, retryKey)
  const { copied, handleCopy } = useCopySource(source)
  const ready = renderState.status === 'ready' ? renderState : null

  return (
    <div className="ds-mermaid-block" data-streamdown="mermaid-block">
      <MermaidHeader
        copied={copied}
        ready={ready !== null}
        onCopy={() => void handleCopy()}
        onDownload={() => ready && downloadSvg(ready.svg)}
        onFullscreen={() => ready && setFullscreen(true)}
      />
      {isIncomplete ? (
        <div className="ds-mermaid-status">{t('mermaidReceiving')}</div>
      ) : shownReady ? (
        <DiagramViewport svg={shownReady.svg} width={shownReady.width} />
      ) : renderState.status === 'error' ? (
        <div className="ds-mermaid-error" role="alert">
          <div>
            <strong>{t('mermaidRenderFailed')}</strong>
            <p>{renderState.message}</p>
          </div>
          <button type="button" onClick={() => setRetryKey((value) => value + 1)}>{t('mermaidRetry')}</button>
          <details>
            <summary>{t('mermaidViewSource')}</summary>
            <pre>{source}</pre>
          </details>
        </div>
      ) : (
        <div className="ds-mermaid-status">
          <span className="ds-mermaid-spinner" aria-hidden="true" />
          {t('mermaidRendering')}
        </div>
      )}
      {fullscreen && ready ? <MermaidFullscreenModal diagram={ready} onClose={() => setFullscreen(false)} /> : null}
    </div>
  )
}
