import { Component, useEffect, useRef, useState, type ComponentPropsWithoutRef, type DetailedHTMLProps, type HTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { harden } from 'rehype-harden'
import type { PluggableList } from 'unified'
import { useTranslation } from 'react-i18next'
import { resolveWriteMarkdownResource, resolveWriteMarkdownResourcePath } from '@shared/write-markdown-resource'
import { highlightCodeHtml, renderFallbackCodeHtml } from '../../lib/code-highlighting'
import { COPY_RESET_MS } from '../../lib/ui-constants'

export { resolveWriteMarkdownResource, resolveWriteMarkdownResourcePath, writePathToFileUrl } from '@shared/write-markdown-resource'

type Props = { content: string; isMarkdown: boolean; filePath?: string | null; previewErrorMessage?: string }
type CodeProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { node?: { tagName?: string } }

export const writeMarkdownHardenOptions = { defaultOrigin: 'https://juscite.local', allowedLinkPrefixes: ['*'], allowedImagePrefixes: ['*'] }
const rehypePlugins = [[harden, writeMarkdownHardenOptions]] as unknown as PluggableList
const LANGUAGE_REGEX = /language-([^\s]+)/
const TRAILING_NEWLINES_REGEX = /\n+$/
const COLLAPSE_HEIGHT = 200

const plainTextFallback = (content: string): ReactElement => (
  <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[13.5px] leading-6 text-ds-ink">{content}</pre>
)

function isMissingImageIpc(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return msg.includes('No handler registered for') || msg.includes('readWorkspaceImage is not a function')
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (node && typeof node === 'object' && 'props' in node) return extractText((node.props as { children?: ReactNode }).children)
  return ''
}

function copyTextFallback(text: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = text; ta.setAttribute('readonly', 'true'); ta.style.cssText = 'position:fixed;left:-9999px;top:0'
  document.body.appendChild(ta); ta.focus(); ta.select()
  const ok = document.execCommand('copy'); document.body.removeChild(ta)
  return ok
}

function useCodeBlockState(trimmedCode: string, language: string) {
  const [html, setHtml] = useState(() => renderFallbackCodeHtml(trimmedCode))
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [expandable, setExpandable] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const copyResetRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false; setHtml(renderFallbackCodeHtml(trimmedCode))
    void highlightCodeHtml(trimmedCode, language).then((next) => { if (!cancelled) setHtml(next) })
    return () => { cancelled = true }
  }, [trimmedCode, language])

  useEffect(() => {
    const el = bodyRef.current; if (!el) return
    const update = (): void => setExpandable(el.scrollHeight > COLLAPSE_HEIGHT)
    update()
    if (typeof ResizeObserver === 'undefined') return
    const obs = new ResizeObserver(update); obs.observe(el)
    return () => obs.disconnect()
  }, [html, trimmedCode])

  useEffect(() => { setExpanded(false) }, [trimmedCode, language])
  useEffect(() => () => { if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current) }, [])

  const handleCopy = async (): Promise<void> => {
    try {
      if (navigator?.clipboard?.writeText) await navigator.clipboard.writeText(trimmedCode)
      else if (!copyTextFallback(trimmedCode)) throw new Error('copy-failed')
      setCopied(true); setCopyFailed(false)
    } catch { setCopyFailed(true); return }
    if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current)
    copyResetRef.current = window.setTimeout(() => { setCopied(false); setCopyFailed(false) }, COPY_RESET_MS)
  }

  return { html, copied, copyFailed, expandable, expanded, setExpanded, bodyRef, handleCopy }
}

function PreviewCodeBlock({ code, language }: { code: string; language: string }): ReactElement {
  const { t } = useTranslation('common')
  const trimmedCode = code.replace(TRAILING_NEWLINES_REGEX, '')
  const s = useCodeBlockState(trimmedCode, language)
  const copyLabel = s.copied ? t('copySuccess') : s.copyFailed ? t('copyFailed') : t('copyMessage')
  return (
    <div className="ds-code-block" data-language={language}>
      <div className="ds-code-block-header">
        <span className="ds-code-block-language">{language || 'text'}</span>
        <div className="ds-code-block-actions">
          <button type="button" className="ds-code-block-action" title={copyLabel} aria-label={copyLabel} onClick={() => void s.handleCopy()}>
            {s.copied ? <Check className="h-3.5 w-3.5" strokeWidth={2.1} /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />}
          </button>
          {s.expandable ? (
            <button type="button" className="ds-code-block-action" title={s.expanded ? 'Collapse code' : 'Expand code'} aria-label={s.expanded ? 'Collapse code' : 'Expand code'} onClick={() => s.setExpanded((v) => !v)}>
              {s.expanded ? <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.9} /> : <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.9} />}
            </button>
          ) : null}
        </div>
      </div>
      <div className={`ds-code-block-body ${s.expandable && !s.expanded ? 'is-collapsed' : ''}`}>
        <div ref={s.bodyRef} className="ds-code-block-html" dangerouslySetInnerHTML={{ __html: s.html }} />
        {s.expandable && !s.expanded ? <button type="button" className="ds-code-block-fade" aria-label="Expand code" onClick={() => s.setExpanded(true)} /> : null}
      </div>
    </div>
  )
}

function PreviewCode({ className, children, node, ...props }: CodeProps): ReactNode {
  const text = extractText(children)
  if (node?.tagName !== 'code' || (!LANGUAGE_REGEX.test(className ?? '') && !text.includes('\n'))) {
    return <code className={className ? `ds-code-inline ${className}` : 'ds-code-inline'} {...props}>{children}</code>
  }
  return <PreviewCodeBlock code={text} language={className?.match(LANGUAGE_REGEX)?.[1] ?? ''} />
}

type ResolvedMarkdownImageProps = { src?: string; alt?: string | null; filePath?: string | null } & Omit<ComponentPropsWithoutRef<'img'>, 'src' | 'alt'>

function ResolvedMarkdownImage({ src, alt, filePath, ...props }: ResolvedMarkdownImageProps): ReactElement {
  const [resolvedSrc, setResolvedSrc] = useState(() => resolveWriteMarkdownResource(src, filePath))
  const [loadFailed, setLoadFailed] = useState(false)
  useEffect(() => {
    let cancelled = false; setLoadFailed(false)
    const localPath = resolveWriteMarkdownResourcePath(src, filePath)
    setResolvedSrc(resolveWriteMarkdownResource(src, filePath))
    if (!localPath || typeof window.dsGui?.readWorkspaceImage !== 'function') return
    void window.dsGui.readWorkspaceImage({ path: localPath }).then((res) => {
      if (!cancelled) { if (res.ok) setResolvedSrc(res.dataUrl); else setLoadFailed(true) }
    }).catch((e) => { if (!cancelled && !isMissingImageIpc(e)) setLoadFailed(true) })
    return () => { cancelled = true }
  }, [src, filePath])

  if (loadFailed) return <span className="inline-flex max-w-full items-center rounded-lg border border-red-200/70 bg-red-50/80 px-2 py-1 text-[12px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">{alt || src || 'Image could not be loaded'}</span>
  return <img {...props} src={resolvedSrc} alt={alt ?? ''} />
}

type PreviewBoundaryProps = { content: string; filePath?: string | null; previewErrorMessage: string; children: ReactNode }
class PreviewErrorBoundary extends Component<PreviewBoundaryProps, { error: string | null }> {
  state = { error: null as string | null }
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error.message : String(error) } }
  override componentDidUpdate(prev: PreviewBoundaryProps): void {
    if (this.state.error && (prev.content !== this.props.content || prev.filePath !== this.props.filePath)) this.setState({ error: null })
  }
  override render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="min-h-full px-6 py-6">
        <div className="mb-4 rounded-2xl border border-amber-200/80 bg-amber-50/90 px-4 py-3 text-[13px] leading-5 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-100">{this.props.previewErrorMessage}</div>
        {plainTextFallback(this.props.content)}
      </div>
    )
  }
}

function WriteMarkdownPreviewContent({ content, isMarkdown, filePath }: Props): ReactElement {
  if (!isMarkdown) return plainTextFallback(content)
  return (
    <div className="ds-markdown write-markdown-preview min-h-full text-ds-ink">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins}
        components={{
          a: ({ href, children, ...props }): ReactNode => <a {...props} href={href} onClick={(e) => { if (!href) return; e.preventDefault(); void window.dsGui?.openExternal?.(href)?.catch(() => undefined) }}>{children}</a>,
          img: ({ src, alt, ...props }): ReactNode => <ResolvedMarkdownImage {...props} src={src} alt={alt} filePath={filePath} />,
          code: ({ className, children, node, ...props }): ReactNode => <PreviewCode className={className} node={node} {...props}>{children}</PreviewCode>
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}

export function WriteMarkdownPreview(props: Props): ReactElement {
  return (
    <PreviewErrorBoundary content={props.content} filePath={props.filePath} previewErrorMessage={props.previewErrorMessage ?? 'Markdown preview failed, showing source text instead.'}>
      <WriteMarkdownPreviewContent {...props} />
    </PreviewErrorBoundary>
  )
}
