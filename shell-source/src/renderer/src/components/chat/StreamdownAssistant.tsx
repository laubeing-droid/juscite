import type { ComponentPropsWithRef, MouseEvent, ReactElement } from 'react'
import type { DocumentCitationSource } from '../../agent/types'
import { markerLinks } from '../../lib/citation-content'
import { Streamdown, type AnimateOptions, type StreamdownProps } from 'streamdown'
import remarkGfm from 'remark-gfm'
import { harden } from 'rehype-harden'
import 'streamdown/styles.css'
import { parseFileReferenceHref, rehypeFileReferences, type FileReferenceTarget } from '../../lib/file-references'
import { rehypeHeadingIds } from '../../lib/rehype-heading-ids'
import { remarkRepairInlineEmphasis } from '../../lib/remark-repair-inline-emphasis'
import { useValidatedFileReference } from '../../lib/file-reference-validation'
import { openWorkspacePathInEditor } from '../../lib/open-workspace-path'
import { previewWorkspaceFile } from '../../lib/workspace-file-preview'
import { useChatStore } from '../../store/chat-store'
import { StreamdownCode } from './StreamdownCode'

const STREAMING_ANIMATED: AnimateOptions = {
  sep: 'char',
  duration: 120,
  stagger: 8,
  easing: 'ease-out',
  animation: 'fadeIn'
}

const rehypePlugins = [
  rehypeHeadingIds,
  rehypeFileReferences,
  [harden, { allowedLinkPrefixes: ['*'] }]
] satisfies StreamdownProps['rehypePlugins']

const components = {
  code: StreamdownCode,
  a: StreamdownLink
} satisfies StreamdownProps['components']

type StreamdownLinkProps = ComponentPropsWithRef<'a'> & { node?: unknown }

export function isExternalMarkdownHref(href: string | undefined): boolean {
  if (!href) return false
  try {
    const protocol = new URL(href).protocol.toLowerCase()
    return protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:'
  } catch {
    return false
  }
}

function openLinkFileInEditor(target: FileReferenceTarget, workspaceRoot: string | undefined): void {
  void openWorkspacePathInEditor(target, workspaceRoot).then((result) => {
    if (!result.ok) {
      void window.dsGui?.logError?.('editor-open', 'Failed to open file reference', {
        message: result.message,
        target
      })?.catch(() => undefined)
    }
  })
}

function StreamdownLink({ href, children, className, title }: StreamdownLinkProps): ReactElement {
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const fileTarget = parseFileReferenceHref(href)
  const validation = useValidatedFileReference(fileTarget, workspaceRoot)
  const isExternal = isExternalMarkdownHref(href)
  const cleanClassName = className?.replace(/\bds-file-reference-link\b/g, '').trim()

  if (fileTarget && validation.status !== 'valid') {
    return <span className={cleanClassName} title={title}>{children}</span>
  }

  const resolvedFileTarget = fileTarget && validation.status === 'valid'
    ? { ...fileTarget, path: validation.path }
    : null

  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (resolvedFileTarget) {
      event.preventDefault()
      previewWorkspaceFile({ ...resolvedFileTarget, workspaceRoot })
      return
    }
    if (isExternal && href && typeof window.dsGui?.openExternal === 'function') {
      event.preventDefault()
      void window.dsGui.openExternal(href).catch(() => undefined)
    }
  }

  const handleDoubleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (!resolvedFileTarget) return
    event.preventDefault()
    openLinkFileInEditor(resolvedFileTarget, workspaceRoot)
  }

  const linkClass = [resolvedFileTarget ? 'ds-file-reference-link' : '', isExternal ? 'ds-external-link' : '', cleanClassName]
    .filter(Boolean)
    .join(' ')

  return (
    <a
      href={href}
      title={title}
      className={linkClass}
      rel={isExternal ? 'noopener noreferrer' : undefined}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      {children}
    </a>
  )
}

const BLOCK_MARKDOWN_REGEX =
  /(^|\n)\s{0,3}(#{1,6}\s|[-+*]\s|\d+\.\s|>\s|```|~~~)|(^|\n)\|.+\|/m

const INLINE_STRUCTURED_MARKDOWN_REGEX =
  /\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|!\[[^\]]*]\([^)\n]+\)|\[[^\]]+]\([^)\n]+\)/
const MULTILINE_TEXT_REGEX = /\r?\n/
const MAX_ANIMATED_STREAMING_CHARS = 600

export function shouldAnimateStreamingText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > MAX_ANIMATED_STREAMING_CHARS || MULTILINE_TEXT_REGEX.test(trimmed)) return false
  return !(BLOCK_MARKDOWN_REGEX.test(trimmed) || INLINE_STRUCTURED_MARKDOWN_REGEX.test(trimmed))
}

type Props = {
  text: string
  streaming: boolean
  refs?: DocumentCitationSource[]
  onCitation?: (ref: DocumentCitationSource) => void
  className?: string
}

export function StreamdownAssistant({ text, streaming, className, refs, onCitation }: Props): ReactElement {
  const animated = streaming && shouldAnimateStreamingText(text) ? STREAMING_ANIMATED : false
  const isAnimating = animated !== false
  const link = (props: StreamdownLinkProps) => {
    const row = refs?.find((r) => props.href === '#juscite-ref-' + r.ref)
    if (row && onCitation) return <sup><button type="button" onClick={() => onCitation(row)}>{props.children}</button></sup>
    return <StreamdownLink {...props} />
  }

  return (
    <Streamdown
      className={className}
      mode={streaming ? 'streaming' : 'static'}
      parseIncompleteMarkdown={streaming}
      isAnimating={isAnimating}
      animated={animated}
      remarkPlugins={[remarkGfm, remarkRepairInlineEmphasis, ...(refs?.length ? [markerLinks(refs)] : [])]}
      rehypePlugins={rehypePlugins}
      components={refs?.length ? { ...components, a: link } : components}
    >
      {text}
    </Streamdown>
  )
}
