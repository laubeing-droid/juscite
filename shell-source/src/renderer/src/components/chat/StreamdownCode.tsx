import type { Element } from 'hast'
import { Check, ChevronDown, ChevronUp, Copy, Download } from 'lucide-react'
import {
  isValidElement,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DetailedHTMLProps,
  type HTMLAttributes,
  type ReactNode
} from 'react'
import { StreamdownContext, useIsCodeFenceIncomplete } from 'streamdown'
import { findFileReferences, type FileReferenceTarget } from '../../lib/file-references'
import { useValidatedFileReference } from '../../lib/file-reference-validation'
import { openWorkspacePathInEditor } from '../../lib/open-workspace-path'
import { previewWorkspaceFile } from '../../lib/workspace-file-preview'
import { extensionForLanguage, highlightCodeHtml, renderFallbackCodeHtml } from '../../lib/code-highlighting'
import { COPY_RESET_MS } from '../../lib/ui-constants'
import { useChatStore } from '../../store/chat-store'
import { isMermaidLanguage, looksLikeMermaidSource, MermaidDiagram } from './MermaidDiagram'

const LANGUAGE_REGEX = /language-([^\s]+)/
const TRAILING_NEWLINES_REGEX = /\n+$/
const PLAIN_TEXT_LANGUAGES = new Set(['', 'plain', 'plaintext', 'text', 'txt'])
const COLLAPSE_HEIGHT = 200

type CodeProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  'data-block'?: string | boolean
  node?: Element | undefined
}
type MarkdownPoint = { line?: number; column?: number }
type MarkdownNode = { position?: { start?: MarkdownPoint; end?: MarkdownPoint } }

function sameNodePosition(prev?: MarkdownNode, next?: MarkdownNode): boolean {
  if (!(prev?.position || next?.position)) return true
  if (!(prev?.position && next?.position)) return false
  const prevStart = prev.position.start
  const nextStart = next.position.start
  const prevEnd = prev.position.end
  const nextEnd = next.position.end
  return (
    prevStart?.line === nextStart?.line &&
    prevStart?.column === nextStart?.column &&
    prevEnd?.line === nextEnd?.line &&
    prevEnd?.column === nextEnd?.column
  )
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode }
    return extractText(props.children)
  }
  return ''
}

function downloadCode(code: string, language: string): void {
  const ext = extensionForLanguage(language)
  const blob = new Blob([code], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `code.${ext}`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

function isPlainTextLanguage(language: string): boolean {
  return PLAIN_TEXT_LANGUAGES.has(language.trim().toLowerCase())
}

function PlainTextBlock({ code }: { code: string }): ReactNode {
  const trimmedCode = code.replace(TRAILING_NEWLINES_REGEX, '')
  if (!trimmedCode.trim()) return null
  return (
    <div className="ds-plain-text-block" data-streamdown="plain-text-block">
      {trimmedCode}
    </div>
  )
}

function inlineFileReference(text: string): { text: string; target: FileReferenceTarget } | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const matches = findFileReferences(trimmed)
  const match = matches.length === 1 ? matches[0] : null
  if (!match || match.start !== 0 || match.end !== trimmed.length) return null
  return { text: trimmed, target: match.target }
}

function InlineFileReferenceCode({
  text,
  target,
  className
}: {
  text: string
  target: FileReferenceTarget
  className?: string
}): ReactNode {
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const validation = useValidatedFileReference(target, workspaceRoot)

  if (validation.status !== 'valid') {
    return (
      <code className={className ? `ds-code-inline ${className}` : 'ds-code-inline'} data-streamdown="inline-code">
        {text}
      </code>
    )
  }

  const resolvedTarget = { ...target, path: validation.path }
  const handleOpenEditor = (): void => {
    void openWorkspacePathInEditor(resolvedTarget, workspaceRoot).then((result) => {
      if (!result.ok) {
        void window.dsGui?.logError?.('editor-open', 'Failed to open inline file reference', {
          message: result.message,
          target: resolvedTarget
        })?.catch(() => undefined)
      }
    })
  }

  return (
    <button
      type="button"
      className={`ds-code-inline ds-file-reference-code ${className ?? ''}`.trim()}
      data-streamdown="inline-code"
      title={target.line ? `${target.path}:${target.line}` : target.path}
      onClick={() => previewWorkspaceFile({ ...resolvedTarget, workspaceRoot })}
      onDoubleClick={handleOpenEditor}
    >
      {text}
    </button>
  )
}

function useCopyCode(code: string): { isCopied: boolean; handleCopy: () => Promise<void> } {
  const [isCopied, setIsCopied] = useState(false)
  const copyResetRef = useRef<number | null>(null)
  useEffect(() => () => { if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current) }, [])

  const handleCopy = async (): Promise<void> => {
    if (!navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(code)
      setIsCopied(true)
      if (copyResetRef.current !== null) window.clearTimeout(copyResetRef.current)
      copyResetRef.current = window.setTimeout(() => setIsCopied(false), COPY_RESET_MS)
    } catch {
      setIsCopied(false)
    }
  }
  return { isCopied, handleCopy }
}

function useCodeHighlightExpand(trimmedCode: string, language: string) {
  const [html, setHtml] = useState(() => renderFallbackCodeHtml(trimmedCode))
  const [expandable, setExpandable] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    setHtml(renderFallbackCodeHtml(trimmedCode))
    void highlightCodeHtml(trimmedCode, language).then((nextHtml) => { if (!cancelled) setHtml(nextHtml) })
    return () => { cancelled = true }
  }, [trimmedCode, language])

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const update = (): void => setExpandable(el.scrollHeight > COLLAPSE_HEIGHT)
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [html, trimmedCode])

  useEffect(() => { setExpanded(false) }, [trimmedCode, language])

  return { html, expandable, expanded, setExpanded, bodyRef }
}

function CodeBlockHeader({
  language,
  isAnimating,
  isCopied,
  expandable,
  expanded,
  onDownload,
  onCopy,
  onToggleExpand
}: {
  language: string
  isAnimating: boolean
  isCopied: boolean
  expandable: boolean
  expanded: boolean
  onDownload: () => void
  onCopy: () => void
  onToggleExpand: () => void
}): ReactNode {
  return (
    <div className="ds-code-block-header" data-streamdown="code-block-header">
      <span className="ds-code-block-language">{language || 'text'}</span>
      <div className="ds-code-block-actions">
        <button type="button" className="ds-code-block-action" title="Download code" aria-label="Download code" onClick={onDownload} disabled={isAnimating}>
          <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        <button type="button" className="ds-code-block-action" title="Copy code" aria-label="Copy code" onClick={onCopy} disabled={isAnimating}>
          {isCopied ? <Check className="h-3.5 w-3.5" strokeWidth={2.1} /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />}
        </button>
        {expandable ? (
          <button
            type="button"
            className="ds-code-block-action"
            title={expanded ? 'Collapse code' : 'Expand code'}
            aria-label={expanded ? 'Collapse code' : 'Expand code'}
            onClick={onToggleExpand}
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.9} /> : <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.9} />}
          </button>
        ) : null}
      </div>
    </div>
  )
}

function CodeBlock({ code, language }: { code: string; language: string }): ReactNode {
  const { isAnimating } = useContext(StreamdownContext)
  const trimmedCode = useMemo(() => code.replace(TRAILING_NEWLINES_REGEX, ''), [code])
  const { html, expandable, expanded, setExpanded, bodyRef } = useCodeHighlightExpand(trimmedCode, language)
  const { isCopied, handleCopy } = useCopyCode(trimmedCode)

  return (
    <div
      className="ds-code-block"
      data-language={language}
      data-streamdown="code-block"
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 220px' }}
    >
      <CodeBlockHeader
        language={language}
        isAnimating={isAnimating}
        isCopied={isCopied}
        expandable={expandable}
        expanded={expanded}
        onDownload={() => downloadCode(trimmedCode, language)}
        onCopy={() => void handleCopy()}
        onToggleExpand={() => setExpanded((value) => !value)}
      />
      <div className={`ds-code-block-body ${expandable && !expanded ? 'is-collapsed' : ''}`}>
        <div ref={bodyRef} className="ds-code-block-html" dangerouslySetInnerHTML={{ __html: html }} />
        {expandable && !expanded ? (
          <button type="button" className="ds-code-block-fade" aria-label="Expand code" onClick={() => setExpanded(true)} />
        ) : null}
      </div>
    </div>
  )
}

function CodeComponent({ node, className, children, ...props }: CodeProps) {
  const isIncomplete = useIsCodeFenceIncomplete()
  const text = extractText(children)
  const startLine = node?.position?.start?.line
  const endLine = node?.position?.end?.line
  const hasLanguageClass = LANGUAGE_REGEX.test(className ?? '')
  const isFencedBlock = props['data-block'] !== undefined
  const hasNodePosition = typeof startLine === 'number' && typeof endLine === 'number'
  const inline = !isFencedBlock && (hasNodePosition ? startLine === endLine : !hasLanguageClass && !text.includes('\n'))

  if (inline) {
    const fileReference = inlineFileReference(text)
    if (fileReference) {
      return <InlineFileReferenceCode text={fileReference.text} target={fileReference.target} className={className} />
    }
    return (
      <code className={className ? `ds-code-inline ${className}` : 'ds-code-inline'} data-streamdown="inline-code" {...props}>
        {children}
      </code>
    )
  }

  const language = className?.match(LANGUAGE_REGEX)?.[1] ?? ''
  if (isMermaidLanguage(language) || (isPlainTextLanguage(language) && looksLikeMermaidSource(text))) {
    return <MermaidDiagram code={text} isIncomplete={isIncomplete} />
  }
  if (isPlainTextLanguage(language)) return <PlainTextBlock code={text} />
  return <CodeBlock code={text} language={language} />
}

const MemoCode = memo(CodeComponent, (prev, next) => (
  prev.className === next.className &&
  sameNodePosition(prev.node, next.node) &&
  extractText(prev.children) === extractText(next.children)
))

MemoCode.displayName = 'StreamdownCode'

export { MemoCode as StreamdownCode }
