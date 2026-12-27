import type { WorkspaceBinaryReadResult, WorkspaceFileReadResult, WorkspaceFileTarget } from '@shared/workspace-file'
import { ArrowLeft, Check, ChevronRight, Copy, ExternalLink, FileCode2, Loader2, PanelRightClose } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { formatFilePathForDisplay } from '../lib/diff-stats'
import { openWorkspacePathInEditor } from '../lib/open-workspace-path'
import { highlightCodeHtml, languageFromFilePath, renderFallbackCodeHtml } from '../lib/code-highlighting'
import { FileTypeIcon } from '../lib/file-type-icon'
import { COPY_RESET_MS } from '../lib/ui-constants'
import { DocxPreview } from './knowledge-base/DocxPreview'
import { PdfJsPreview } from './knowledge-base/PdfJsPreview'

type Props = { target: WorkspaceFileTarget | null; workspaceRoot: string; className?: string; onClose: () => void; onBack?: () => void }
const RICH_PREVIEW_EXTENSION = /\.(?:docx?|pdf|xlsx?|pptx?|png|jpe?g|gif|webp|bmp|avif|ico|mp3|wav|m4a|mp4)$/i

const formatBytes = (b: number): string => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`
const splitPath = (p: string): string[] => p.split(/[/\\]/).filter(Boolean)
const fileNameFromPath = (p: string): string => splitPath(p).pop() ?? p
const relativeSegments = (p: string, root: string): string[] => {
  const np = p.replaceAll('\\', '/'), nr = root.replaceAll('\\', '/').replace(/\/+$/, '')
  return nr && np.startsWith(`${nr}/`) ? splitPath(np.slice(nr.length + 1)) : splitPath(p)
}

function useWorkspacePreviewLoader(target: WorkspaceFileTarget | null, workspaceRoot: string) {
  const [result, setResult] = useState<WorkspaceFileReadResult | null>(null)
  const [binaryResult, setBinaryResult] = useState<WorkspaceBinaryReadResult | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!target) { setResult(null); setBinaryResult(null); setLoading(false); return }
    let cancelled = false
    setLoading(true); setResult(null); setBinaryResult(null)
    const req = { ...target, workspaceRoot: target.workspaceRoot ?? workspaceRoot }
    const rich = RICH_PREVIEW_EXTENSION.test(target.path)
    const applyErr = (message: string, userMessage?: string): void => {
      const failed = userMessage ? { ok: false as const, message, userMessage } : { ok: false as const, message }
      if (rich) setBinaryResult(failed); else setResult(failed)
    }
    void (rich ? window.dsGui.readWorkspaceBinary(req) : window.dsGui.readWorkspaceFile(req)).then((next) => {
      if (cancelled) return
      if (next.ok) { if (rich && 'dataBase64' in next) setBinaryResult(next); else if (!rich && 'content' in next) setResult(next); return }
      applyErr(next.message, next.userMessage)
    }).catch((e) => { if (!cancelled) applyErr(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [target, workspaceRoot])

  return { result, binaryResult, loading }
}

function BinaryPreviewBody({ binaryResult, currentFileName, openInEditor }: {
  binaryResult: Extract<WorkspaceBinaryReadResult, { ok: true }>; currentFileName: string; openInEditor: () => void
}): ReactElement {
  const { mimeType, path, dataBase64 } = binaryResult
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {mimeType.includes('wordprocessingml') || path.toLowerCase().endsWith('.docx') ? <DocxPreview base64Content={dataBase64} fileName={currentFileName} fallbackText="" />
        : mimeType === 'application/pdf' ? <PdfJsPreview base64Content={dataBase64} fileName={currentFileName} />
        : mimeType.startsWith('image/') ? <div className="flex min-h-full items-center justify-center bg-[color-mix(in_srgb,var(--ds-surface-subtle)_70%,transparent)] p-5"><img src={`data:${mimeType};base64,${dataBase64}`} alt={currentFileName} className="max-h-full max-w-full rounded-lg object-contain shadow-sm" /></div>
        : mimeType.startsWith('audio/') ? <div className="flex min-h-full items-center justify-center p-6"><audio src={`data:${mimeType};base64,${dataBase64}`} controls className="w-full" /></div>
        : mimeType.startsWith('video/') ? <div className="flex min-h-full items-center justify-center bg-black p-3"><video src={`data:${mimeType};base64,${dataBase64}`} controls className="max-h-full max-w-full" /></div>
        : <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center"><FileTypeIcon name={currentFileName} className="h-12 w-12" /><div className="font-medium text-ds-ink">暂不支持此格式的内嵌预览</div><button type="button" onClick={openInEditor} className="mt-1 rounded-lg border border-ds-border bg-ds-card px-3 py-2 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">使用本机应用打开</button></div>}
    </div>
  )
}

function CodePreviewBody({ result, language, t }: { result: Extract<WorkspaceFileReadResult, { ok: true }>; language: string; t: (k: string) => string }): ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [highlightHtml, setHighlightHtml] = useState(() => renderFallbackCodeHtml(result.content))
  const lines = useMemo(() => result.content.split('\n'), [result.content])
  const activeLine = result.line && result.line >= 1 && result.line <= lines.length ? result.line : null

  useEffect(() => {
    let cancelled = false; setHighlightHtml(renderFallbackCodeHtml(result.content))
    void highlightCodeHtml(result.content, language).then((html) => { if (!cancelled) setHighlightHtml(html) })
    return () => { cancelled = true }
  }, [result.content, language])

  useEffect(() => {
    if (!result.line) return
    const id = window.requestAnimationFrame(() => scrollRef.current?.querySelector(`[data-line="${result.line}"]`)?.scrollIntoView({ block: 'center' }))
    return () => window.cancelAnimationFrame(id)
  }, [result])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {result.truncated ? <div className="shrink-0 border-b border-[color-mix(in_srgb,var(--ds-border-muted)_70%,transparent)] px-4 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">{t('filePreviewTruncated')}</div> : null}
      <div ref={scrollRef} className="ds-file-preview-scroll min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[22px] text-ds-ink">
        <div className="ds-file-preview-code-surface" style={activeLine ? ({ '--ds-file-preview-active-line': activeLine - 1 } as CSSProperties) : undefined}>
          {activeLine ? <div className="ds-file-preview-active-line" aria-hidden="true" /> : null}
          <div className="ds-file-preview-gutter">
            {lines.map((_, i) => <div key={i + 1} data-line={i + 1} className={`ds-file-preview-line-number ${activeLine === i + 1 ? 'is-active' : ''}`}>{i + 1}</div>)}
          </div>
          <div className="ds-file-preview-code-html" dangerouslySetInnerHTML={{ __html: highlightHtml }} />
        </div>
      </div>
    </div>
  )
}

function PreviewBreadcrumbs({ segments, result, binaryResult, language, emptyText }: {
  segments: string[]; result: WorkspaceFileReadResult | null; binaryResult: WorkspaceBinaryReadResult | null; language: string; emptyText: string
}): ReactElement {
  return (
    <div className="ds-code-sidebar-breadcrumbs">
      <div className="min-w-0 flex flex-1 items-center gap-1 overflow-hidden">
        {segments.length ? segments.map((seg, i) => (
          <span key={`${seg}-${i}`} className="contents">
            {i > 0 ? <ChevronRight className="h-3 w-3 shrink-0 text-[color-mix(in_srgb,var(--ds-text-faint)_70%,transparent)]" strokeWidth={1.8} /> : null}
            <span className={`truncate ${i === segments.length - 1 ? 'text-ds-ink' : 'text-ds-muted'}`} title={seg}>{seg}</span>
          </span>
        )) : <span className="truncate text-ds-muted">{emptyText}</span>}
      </div>
      {result?.ok || binaryResult?.ok ? (
        <span className="shrink-0 font-mono text-[10px] text-ds-faint">
          {formatBytes(result?.ok ? result.size : binaryResult?.ok ? binaryResult.size : 0)}{result?.ok && language ? ` · ${language}` : ''}
        </span>
      ) : null}
    </div>
  )
}

export function WorkspaceFilePreviewPanel({ target, workspaceRoot, className, onClose, onBack }: Props): ReactElement {
  const { t } = useTranslation('common')
  const { result, binaryResult, loading } = useWorkspacePreviewLoader(target, workspaceRoot)
  const [copied, setCopied] = useState(false)
  const copyResetRef = useRef<number | null>(null)
  useEffect(() => () => { if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current) }, [])

  const resolvedPath = result?.ok ? result.path : binaryResult?.ok ? binaryResult.path : target?.path ?? ''
  const displayPath = resolvedPath ? (formatFilePathForDisplay(resolvedPath, workspaceRoot) ?? resolvedPath) : ''
  const language = resolvedPath ? languageFromFilePath(resolvedPath) : ''
  const currentFileName = displayPath ? fileNameFromPath(displayPath) : t('filePreviewTitle')
  const segments = useMemo(() => (resolvedPath ? ['Project', workspaceRoot ? fileNameFromPath(workspaceRoot) : 'Project', ...relativeSegments(resolvedPath, workspaceRoot)] : []), [resolvedPath, workspaceRoot])
  const badge = ((currentFileName.includes('.') ? currentFileName.split('.').pop() : '') || language || 'txt').slice(0, 3).toUpperCase()

  const openInEditor = (): void => {
    if (!resolvedPath) return
    if (binaryResult?.ok && typeof window.dsGui?.openLocalPath === 'function') { void window.dsGui.openLocalPath(resolvedPath); return }
    void openWorkspacePathInEditor({ path: resolvedPath, line: result?.ok ? result.line : target?.line, column: result?.ok ? result.column : target?.column }, target?.workspaceRoot ?? workspaceRoot)
      .then((n) => { if (!n.ok) void window.dsGui?.logError?.('editor-open', 'Failed to open previewed file', { message: n.message, target })?.catch(() => undefined) })
  }
  const copyPath = async (): Promise<void> => {
    if (!resolvedPath || !navigator?.clipboard?.writeText) return
    try { await navigator.clipboard.writeText(resolvedPath); setCopied(true); if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current); copyResetRef.current = window.setTimeout(() => setCopied(false), COPY_RESET_MS) }
    catch { setCopied(false) }
  }

  return (
    <aside className={`ds-no-drag ds-code-sidebar flex min-h-0 flex-col border-l border-ds-border-muted ${className ?? ''}`}>
      <div className="ds-code-sidebar-topbar">
        {onBack ? <button type="button" onClick={onBack} className="ds-code-sidebar-icon-button ml-1" title="返回文件列表" aria-label="返回文件列表"><ArrowLeft className="h-4 w-4" strokeWidth={1.8} /></button> : null}
        <button type="button" onDoubleClick={openInEditor} className="ds-code-sidebar-tab" title={displayPath} disabled={!target}>
          {currentFileName ? <FileTypeIcon name={currentFileName} className="h-[18px] w-[18px] shrink-0" /> : <span className="ds-code-sidebar-file-badge">{badge}</span>}
          <span className="truncate">{currentFileName}</span>
        </button>
        <div className="ds-code-sidebar-actions">
          <button type="button" onClick={openInEditor} disabled={!target} className="ds-code-sidebar-icon-button" title={t('filePreviewOpenEditor')} aria-label={t('filePreviewOpenEditor')}><ExternalLink className="h-4 w-4" strokeWidth={1.75} /></button>
          <button type="button" onClick={() => void copyPath()} disabled={!target} className="ds-code-sidebar-icon-button" title={copied ? t('copySuccess') : t('filePreviewCopyPath')} aria-label={copied ? t('copySuccess') : t('filePreviewCopyPath')}>
            {copied ? <Check className="h-4 w-4 text-emerald-600" strokeWidth={2} /> : <Copy className="h-4 w-4" strokeWidth={1.75} />}
          </button>
          <button type="button" onClick={onClose} className="ds-code-sidebar-icon-button" title={t('rightPanelCollapse')} aria-label={t('rightPanelCollapse')}><PanelRightClose className="h-4 w-4" strokeWidth={1.85} /></button>
        </div>
      </div>
      <PreviewBreadcrumbs segments={segments} result={result} binaryResult={binaryResult} language={language} emptyText={t('filePreviewEmpty')} />
      <div className="flex min-h-0 flex-1 flex-col">
        {!target ? <div className="flex flex-1 items-center justify-center px-6 text-center text-[12px] leading-6 text-ds-muted"><div className="flex flex-col items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg border border-ds-border-muted text-ds-faint"><FileCode2 className="h-5 w-5" strokeWidth={1.7} /></div>{t('filePreviewEmpty')}</div></div>
          : loading ? <div className="flex flex-1 items-center justify-center gap-2 text-[12px] text-ds-muted"><Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />{t('filePreviewLoading')}</div>
          : binaryResult?.ok ? <BinaryPreviewBody binaryResult={binaryResult} currentFileName={currentFileName} openInEditor={openInEditor} />
          : result?.ok ? <CodePreviewBody result={result} language={language} t={t} />
          : <div className="flex flex-1 items-center justify-center px-6 text-center text-[12px] leading-6 text-red-700 dark:text-red-300">{result?.userMessage ?? result?.message ?? binaryResult?.userMessage ?? binaryResult?.message ?? t('filePreviewFailed')}</div>}
      </div>
    </aside>
  )
}
