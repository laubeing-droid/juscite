import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import type {
  AttachmentReference,
  DocumentCitationSource,
  QuotedRef,
  RuntimeDisclosureMetadata
} from '../../agent/types'
import { fileTypeLabel } from '../../lib/file-type-icon'

const COPY_FEEDBACK_RESET_MS = 1600
const CHIP_CLASS =
  'inline-flex max-w-full items-center gap-1 rounded-md border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_75%,transparent)] px-1.5 py-0.5 text-[11px] font-medium text-ds-faint'

export const CITATION_TYPES: Record<string, string> = {
  document: '材料',
  case: '判例',
  law: '法规',
  knowledge: '知识库',
  unknown: '未知来源'
}

export function quotedRefsOf(meta: RuntimeDisclosureMetadata | undefined): QuotedRef[] {
  const value = meta?.quoted
  if (!Array.isArray(value)) return []
  return value.filter(
    (ref): ref is QuotedRef =>
      Boolean(ref) &&
      typeof ref.sourceThread === 'string' &&
      ref.sourceThread.trim().length > 0 &&
      typeof ref.text === 'string' &&
      ref.text.trim().length > 0 &&
      typeof ref.sourceSeq === 'number' &&
      ref.sourceSeq >= 1
  )
}

export function metaStringArray(meta: Record<string, unknown> | undefined, key: string): string[] {
  const value = meta?.[key]
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
}

export function metaString(meta: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = meta?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function metaAttachmentReferences(meta: RuntimeDisclosureMetadata | undefined): AttachmentReference[] {
  const value = meta?.attachments
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const raw = entry as Record<string, unknown>
      const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : ''
      if (!id) return null
      const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined
      const mimeType = typeof raw.mimeType === 'string' && raw.mimeType.trim() ? raw.mimeType.trim() : undefined
      const previewUrl = typeof raw.previewUrl === 'string' && raw.previewUrl.trim() ? raw.previewUrl.trim() : undefined
      const width = typeof raw.width === 'number' && Number.isFinite(raw.width) ? raw.width : undefined
      const height = typeof raw.height === 'number' && Number.isFinite(raw.height) ? raw.height : undefined
      return {
        id,
        ...(name ? { name } : {}),
        ...(mimeType ? { mimeType } : {}),
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
        ...(previewUrl ? { previewUrl } : {})
      }
    })
    .filter((entry): entry is AttachmentReference => entry !== null)
}

export function isImageAttachment(attachment: AttachmentReference): boolean {
  return attachment.mimeType?.toLowerCase().startsWith('image/') === true
}

export function attachmentTypeLabel(attachment: AttachmentReference): string {
  const name = attachment.name?.trim()
  if (name) return fileTypeLabel(name)
  const mimeType = attachment.mimeType?.trim().toLowerCase() ?? ''
  if (mimeType === 'application/pdf') return 'PDF'
  if (mimeType.includes('/')) {
    const subtype = mimeType.split('/').pop()?.split(/[.+-]/)[0]?.toUpperCase()
    if (subtype) return subtype
  }
  return 'FILE'
}

function metaSources(meta: Record<string, unknown> | undefined): Array<{ title?: string; url?: string }> {
  const value = meta?.sources
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null
      const raw = entry as Record<string, unknown>
      const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : undefined
      const url = typeof raw.url === 'string' && raw.url.trim() ? raw.url.trim() : undefined
      return title || url ? { ...(title ? { title } : {}), ...(url ? { url } : {}) } : null
    })
    .filter((entry): entry is { title?: string; url?: string } => entry !== null)
}

export function formatMessageDateTime(input: string, locale: string): string {
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) return input
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat(locale, {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

export function MarkdownBlock({ text, className = '' }: { text: string; className?: string }): ReactElement {
  return (
    <div className={`ds-markdown ${className}`.trim()}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  )
}

function RuntimeSourceChip({ source, index, label }: { source: { title?: string; url?: string }; index: number; label: string }): ReactElement {
  if (source.url) {
    return (
      <a href={source.url} target="_blank" rel="noreferrer" className={CHIP_CLASS} title={source.url}>
        {label} {index + 1}
      </a>
    )
  }
  return (
    <span className={CHIP_CLASS} title={source.title}>
      {label} {index + 1}
    </span>
  )
}

function parseRuntimeChipsData(meta: Record<string, unknown> | undefined) {
  const attachmentIds = metaStringArray(meta, 'attachmentIds')
  const activeSkillIds = metaStringArray(meta, 'activeSkillIds')
  const injectedMemoryIds = metaStringArray(meta, 'injectedMemoryIds')
  const sources = metaSources(meta)
  const citations = Array.isArray(meta?.refs)
    ? (meta.refs.filter((r) => r?.locator && typeof r.sourceId === 'string' && typeof r.ref === 'number') as DocumentCitationSource[])
    : []
  const child = meta?.child && typeof meta.child === 'object' ? (meta.child as Record<string, unknown>) : null
  const childLabel = typeof child?.childLabel === 'string' && child.childLabel.trim()
    ? child.childLabel.trim()
    : typeof child?.childId === 'string' ? child.childId : ''
  return { attachmentIds, activeSkillIds, injectedMemoryIds, sources, citations, childLabel }
}

export function RuntimeMetaChips({
  meta,
  align = 'left',
  hideAttachments = false
}: {
  meta?: Record<string, unknown>
  align?: 'left' | 'right'
  hideAttachments?: boolean
}): ReactElement | null {
  const { t } = useTranslation('common')
  const { attachmentIds, activeSkillIds, injectedMemoryIds, sources, citations, childLabel } = parseRuntimeChipsData(meta)
  const showAttachments = !hideAttachments && attachmentIds.length > 0
  if (!showAttachments && !activeSkillIds.length && !injectedMemoryIds.length && !citations.length && !sources.length && !childLabel) {
    return null
  }
  return (
    <div className={`mt-2 flex min-w-0 flex-wrap gap-1.5 ${align === 'right' ? 'justify-end' : ''}`}>
      {showAttachments ? <span className={CHIP_CLASS} title={attachmentIds.join(', ')}>{t('toolAttachments')} {attachmentIds.length}</span> : null}
      {activeSkillIds.length > 0 ? <span className={CHIP_CLASS} title={activeSkillIds.join(', ')}>{t('toolActiveSkills')} {activeSkillIds.length}</span> : null}
      {injectedMemoryIds.length > 0 ? <span className={CHIP_CLASS} title={injectedMemoryIds.join(', ')}>{t('toolInjectedMemories')} {injectedMemoryIds.length}</span> : null}
      {childLabel ? (
        <span className={CHIP_CLASS} title={childLabel}>
          {t('toolChildAgent')} <span className="max-w-28 truncate font-mono text-ds-muted">{childLabel}</span>
        </span>
      ) : null}
      {citations.map((r, i) => (
        <span key={i} className={CHIP_CLASS}>
          [{r.ref}] {CITATION_TYPES[r.kind] ?? '来源'} {r.sourceId}
          {' · ' + String(r.revision ?? '版本未知') + ' · ' + (r.sourceRead ? '已读取' : 'UNKNOWN') + ' · 逐字 ' + (r.verifyStatus === 'verified' ? '命中' : 'UNKNOWN') + ' · 效力 ' + (r.legalEffect ?? 'UNKNOWN') + ' · 结论 UNKNOWN'}
        </span>
      ))}
      {sources.slice(0, 4).map((source, index) => (
        <RuntimeSourceChip key={`${source.url ?? source.title}-${index}`} source={source} index={index} label={t('toolSources')} />
      ))}
    </div>
  )
}

export function CopyFeedbackButton({ text, iconOnly = false }: { text: string; iconOnly?: boolean }): ReactElement {
  const { t } = useTranslation('common')
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle')
  const resetRef = useRef<number | null>(null)
  useEffect(() => () => { if (resetRef.current !== null) window.clearTimeout(resetRef.current) }, [])
  const handleCopy = async (): Promise<void> => {
    try {
      if (!navigator?.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(text)
      setStatus('success')
    } catch {
      setStatus('error')
    }
    if (resetRef.current !== null) window.clearTimeout(resetRef.current)
    resetRef.current = window.setTimeout(() => { setStatus('idle'); resetRef.current = null }, COPY_FEEDBACK_RESET_MS)
  }
  const success = status === 'success'
  const error = status === 'error'
  const label = success ? t('copySuccess') : error ? t('copyFailed') : t('copyMessage')
  const iconClassName = iconOnly ? 'h-4 w-4' : 'h-3.5 w-3.5'
  const toneClass = success ? 'text-emerald-500' : error ? 'text-rose-400' : 'text-ds-faint hover:text-ds-muted'
  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={label}
      aria-label={label}
      className={`flex shrink-0 items-center rounded-md transition ${iconOnly ? 'gap-0 p-1 hover:bg-ds-hover' : 'gap-1 px-1.5 py-0.5 hover:bg-ds-hover'} ${toneClass}`}
    >
      {success ? <Check className={iconClassName} strokeWidth={2} /> : <Copy className={iconClassName} strokeWidth={1.8} />}
      {!iconOnly ? <span>{label}</span> : null}
    </button>
  )
}
