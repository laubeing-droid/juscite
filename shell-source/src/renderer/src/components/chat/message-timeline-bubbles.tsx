import type { ReactElement } from 'react'
import { lazy, Suspense } from 'react'
import type { DocumentCitationSource } from '../../agent/types'
import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, ChevronRight, Copy, FileEdit, ImageIcon, Loader2, MessageSquareQuote, PencilLine, Terminal, Wrench } from 'lucide-react'
import type { AttachmentReference, ChatBlock, QuotedRef, RuntimeDisclosureMetadata, ToolBlock, UserInputAnswer, UserInputQuestion } from '../../agent/types'
import { extractUnifiedDiffText } from '../../lib/diff-stats'
import { FileTypeIcon, fileTypeLabel } from '../../lib/file-type-icon'
import { useChatStore } from '../../store/chat-store'
import { getProvider } from '../../agent/registry'
import { parseClawUserPromptForDisplay, type ClawUserPromptDisplay } from '@shared/app-settings'
import { SlotOutlet } from '../../slots/SlotOutlet'
import { stripModelProtocolContent } from '../../lib/model-protocol-content'
import { DiffView } from '../DiffView'
import { AssistantMarkdown } from './AssistantMarkdown'
import { ModelMetaTag } from './message-timeline-cards'
import { readNumber, formatDuration, formatToolTitle } from './message-timeline-tools'

const COPY_FEEDBACK_RESET_MS = 1600

function quotedRefsOf(meta: RuntimeDisclosureMetadata | undefined): QuotedRef[] {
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

/**
 * #101 会话引用批注 - 用户气泡上方的引用卡片：默认折叠（标题=源会话+序位+批注
 * 预览），展开=引用全文+批注；溯源按钮打开源会话并定位到该条（quoteTrace 面）。
 */
function QuotedRefCards({ refs }: { refs: QuotedRef[] }): ReactElement {
  const { t } = useTranslation('common')
  const threads = useChatStore((s) => s.threads)
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  const selectThread = useChatStore((s) => s.selectThread)
  const setQuoteTrace = useChatStore((s) => s.setQuoteTrace)
  const [expanded, setExpanded] = useState<number[]>([])
  const titleOf = (threadId: string): string =>
    threads.find((thread) => thread.id === threadId)?.title?.trim() || t('quoteSourceMissing')
  const toggle = (index: number): void =>
    setExpanded((current) =>
      current.includes(index) ? current.filter((item) => item !== index) : [...current, index]
    )
  const trace = (ref: QuotedRef): void => {
    if (ref.sourceThread !== activeThreadId) {
      void selectThread(ref.sourceThread)
    }
    setQuoteTrace({ threadId: ref.sourceThread, seq: ref.sourceSeq, nonce: Date.now() })
  }
  return (
    <div className="mb-1.5 flex w-full max-w-[min(560px,calc(100vw-3rem))] flex-col gap-1.5" data-101-quote-cards>
      {refs.map((ref, index) => {
        const open = expanded.includes(index)
        return (
          <div
            key={`${ref.sourceThread}-${ref.sourceSeq}-${index}`}
            className="rounded-[14px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_82%,transparent)] px-3 py-2 text-left shadow-sm"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => toggle(index)}
                aria-expanded={open}
                data-101-quote-card-toggle
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {open ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.9} />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.9} />
                )}
                <MessageSquareQuote className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />
                <span className="min-w-0 truncate text-[12px] font-semibold text-ds-muted">
                  {titleOf(ref.sourceThread)}
                </span>
                <span className="shrink-0 rounded-md border border-ds-border-muted px-1.5 py-0 text-[10.5px] font-semibold text-ds-faint">
                  {t('quoteSeqBadge', { seq: ref.sourceSeq })}
                </span>
                {!open && ref.comment?.trim() ? (
                  <span className="min-w-0 truncate text-[11.5px] text-accent">
                    {t('quoteCommentPrefix')}
                    {ref.comment}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => trace(ref)}
                data-101-quote-trace
                className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
                title={t('quoteTraceTitle')}
              >
                {t('quoteTrace')}
              </button>
            </div>
            {open ? (
              <div className="mt-1.5 min-w-0">
                <div className="whitespace-pre-wrap break-words border-l-2 border-ds-border pl-2.5 text-[13px] leading-5 text-ds-muted [overflow-wrap:anywhere]">
                  {ref.text}
                </div>
                {ref.comment?.trim() ? (
                  <div className="mt-1.5 text-[12.5px] leading-5 text-accent">
                    {t('quoteCommentPrefix')}
                    {ref.comment}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function MarkdownBlock({
  text,
  className = ''
}: {
  text: string
  className?: string
}): ReactElement {
  return (
    <div className={`ds-markdown ${className}`.trim()}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  )
}

/**
 * User message bubble with hover affordance to rewind/edit. Click the rewind
 * pill, the bubble flips into a textarea, and Resend submits an edited
 * version of the message — locally truncating subsequent turns and starting
 * a fresh turn on the same thread (see chat-store `rewindAndResend`).
 */
function UserMessageBubble({
  block
}: {
  block: Extract<ChatBlock, { kind: 'user' }>
}): ReactElement {
  const { t } = useTranslation('common')
  const busy = useChatStore((s) => s.busy)
  const route = useChatStore((s) => s.route)
  const rewindAndResend = useChatStore((s) => s.rewindAndResend)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(block.text)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const parsedClawPrompt = useMemo(() => {
    const parsed = parseClawUserPromptForDisplay(block.text)
    if (!parsed.managed && !parsed.inbound && block.managedBy !== 'claw' && route !== 'claw') return null
    return parsed
  }, [block.managedBy, block.text, route])
  const metaDisplayText =
    typeof block.meta?.displayText === 'string' && block.meta.displayText.trim()
      ? block.meta.displayText.trim()
      : null
  const displayText = metaDisplayText ?? parsedClawPrompt?.text ?? block.text
  const canEdit = !metaDisplayText
  const showClawInboundCard = route === 'claw' && parsedClawPrompt?.inbound === true
  const quotedRefs = useMemo(() => quotedRefsOf(block.meta), [block.meta])
  const materialIds = [...new Set([block.text, ...quotedRefs.map(ref => ref.text)].flatMap(value =>
    [...value.matchAll(/【材料定位:([0-9a-f-]{36})】/g)].map(match => match[1]))) ]
  const [materialError, setMaterialError] = useState('')

  useEffect(() => {
    if (!editing) return
    const el = textareaRef.current
    if (!el) return
    el.focus()
    const len = el.value.length
    el.setSelectionRange(len, len)
    // Auto-size to content
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 360)}px`
  }, [editing])

  const startEdit = (): void => {
    if (busy || !canEdit) return
    setDraft(displayText)
    setEditing(true)
  }

  const cancelEdit = (): void => {
    setDraft(block.text)
    setEditing(false)
  }

  const submit = async (): Promise<void> => {
    const trimmed = draft.trim()
    if (!trimmed || busy) return
    setEditing(false)
    await rewindAndResend(block.id, trimmed)
  }

  if (editing) {
    return (
      <div className="ds-user-message" data-message-anchor={block.id}>
        <UserAttachmentPreviews meta={block.meta} />
        <div className="ds-user-message-bubble min-w-0 border border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--ds-accent)_15%,transparent)]">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              const el = e.currentTarget
              el.style.height = 'auto'
              el.style.height = `${Math.min(el.scrollHeight, 360)}px`
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                cancelEdit()
              } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void submit()
              }
            }}
            rows={2}
            className="block w-full min-w-0 resize-none break-words bg-transparent text-[15px] font-medium leading-[1.58] text-ds-ink outline-none [overflow-wrap:anywhere]"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-[12px] text-ds-faint">{t('rewindHint')}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cancelEdit}
                className="rounded-md px-3 py-1 text-[13px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
              >
                {t('rewindCancel')}
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!draft.trim() || busy}
                className="rounded-md bg-accent px-3 py-1 text-[13px] font-medium text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t('rewindResend')}
              </button>
            </div>
          </div>
        </div>
        <div className="mt-2 flex min-w-0 items-center justify-end">
          <ModelMetaTag label={block.modelLabel} />
        </div>
      </div>
    )
  }

  return (
    <div className="ds-user-message group relative" data-message-anchor={block.id}>
      {quotedRefs.length > 0 ? <QuotedRefCards refs={quotedRefs} /> : null}
      {materialIds.map((selectionId, index) => (
        <button key={selectionId} type="button" className="rounded border px-2 py-1" onClick={() => {
          const ok = useChatStore.getState().openApplicationPage('workspace-task-file', { selectionId })
          setMaterialError(ok ? '' : '材料定位入口未就绪')
        }}>核对并打开来源 {index + 1}</button>
      ))}
      {materialError && <span role="alert">{materialError}</span>}
      {[...new Set([...block.text.matchAll(/【选区:([0-9a-f-]{36})】/g)].map(match => match[1]))].map((refId, index) => (
        <button key={refId} type="button" className="rounded border px-2 py-1" onClick={() =>
          useChatStore.getState().openApplicationPage('workspace-quote', undefined, {
            id: crypto.randomUUID(), kind: 'quote', payload: { refId, messageId: block.id }
          })}>核对选区 {index + 1}</button>
      ))}
      <UserAttachmentPreviews meta={block.meta} />
      {showClawInboundCard && parsedClawPrompt ? (
        <ClawInboundMessageCard display={parsedClawPrompt} text={displayText} />
      ) : (
        <div className="ds-user-message-bubble min-w-0">
          <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-left">
            {displayText}
          </div>
          <RuntimeMetaChips meta={block.meta} align="right" hideAttachments />
        </div>
      )}
      <div className="mt-2 flex min-w-0 items-center justify-between gap-3 text-ds-faint opacity-90 transition group-hover:opacity-100">
        <ModelMetaTag label={block.modelLabel} className="flex-1 justify-start text-left" />
        <div className="flex items-center justify-end gap-3">
          <CopyFeedbackButton text={displayText} iconOnly />
          {canEdit ? (
            <button
              type="button"
              onClick={startEdit}
              disabled={busy}
              title={t('rewindEditMessage')}
              aria-label={t('rewindEditMessage')}
              className="rounded-md p-1 transition hover:bg-ds-hover hover:text-ds-muted disabled:cursor-not-allowed disabled:hover:text-ds-faint"
            >
              <PencilLine className="h-4 w-4" strokeWidth={1.8} />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function ClawInboundMessageCard({
  display,
  text
}: {
  display: ClawUserPromptDisplay
  text: string
}): ReactElement {
  const { t } = useTranslation('common')
  const meta = [
    display.sender ? t('clawTimelineSender', { sender: display.sender }) : '',
    display.chatType ? t('clawTimelineChatType', { chatType: display.chatType }) : '',
    display.messageType ? t('clawTimelineMessageType', { messageType: display.messageType }) : '',
    display.mentions ? t('clawTimelineMentions', { mentions: display.mentions }) : ''
  ].filter(Boolean)

  return (
    <div className="w-full max-w-[min(560px,calc(100vw-3rem))] rounded-[18px] border border-ds-border bg-ds-card px-4 py-3 text-left shadow-[0_14px_34px_rgba(86,103,136,0.08)]">
      <div className="flex items-center gap-2 text-[12px] font-semibold text-ds-muted">
        <MessageSquareQuote className="h-3.5 w-3.5" strokeWidth={1.8} />
        <span>{t('clawTimelineInbound', { source: display.sourceLabel ?? t('claw') })}</span>
      </div>
      <div className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-6 text-ds-ink [overflow-wrap:anywhere]">
        {text}
      </div>
      {meta.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {meta.map((item) => (
            <span
              key={item}
              className="rounded-md border border-ds-border-muted bg-ds-subtle px-2 py-0.5 text-[11px] text-ds-muted"
            >
              {item}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

const USER_INPUT_OTHER_LABEL = 'Other'

function metaStringArray(meta: Record<string, unknown> | undefined, key: string): string[] {
  const value = meta?.[key]
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
}

function metaString(meta: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = meta?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function metaAttachmentReferences(meta: RuntimeDisclosureMetadata | undefined): AttachmentReference[] {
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

function UserAttachmentPreviews({
  meta
}: {
  meta?: RuntimeDisclosureMetadata
}): ReactElement | null {
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const sourceAttachments = useMemo(() => {
    const attachmentIds = metaStringArray(meta, 'attachmentIds')
    const byId = new Map<string, AttachmentReference>()
    for (const attachment of metaAttachmentReferences(meta)) {
      byId.set(attachment.id, attachment)
    }
    for (const id of attachmentIds) {
      if (!byId.has(id)) byId.set(id, { id })
    }
    return [...byId.values()]
  }, [meta])
  const [resolvedAttachmentMetadata, setResolvedAttachmentMetadata] = useState<Record<string, AttachmentReference>>({})
  const [failedMetadataIds, setFailedMetadataIds] = useState<Record<string, true>>({})
  const attachments = useMemo(
    () => sourceAttachments.map((attachment) => ({
      ...(resolvedAttachmentMetadata[attachment.id] ?? {}),
      ...attachment
    })),
    [resolvedAttachmentMetadata, sourceAttachments]
  )
  const [resolvedPreviewUrls, setResolvedPreviewUrls] = useState<Record<string, string>>({})
  const [failedPreviewIds, setFailedPreviewIds] = useState<Record<string, true>>({})
  const missingMetadataKey = sourceAttachments
    .filter((attachment) =>
      (!attachment.name || !attachment.mimeType) &&
      !resolvedAttachmentMetadata[attachment.id] &&
      !failedMetadataIds[attachment.id]
    )
    .map((attachment) => attachment.id)
    .join('\n')
  const missingPreviewKey = attachments
    .filter((attachment) =>
      isImageAttachment(attachment) &&
      !attachment.previewUrl &&
      !resolvedPreviewUrls[attachment.id] &&
      !failedPreviewIds[attachment.id]
    )
    .map((attachment) => attachment.id)
    .join('\n')

  useEffect(() => {
    if (!missingMetadataKey) return
    const provider = getProvider()
    const getAttachmentMetadata = provider.getAttachmentMetadata?.bind(provider)
    if (!getAttachmentMetadata) return
    const missingIds = missingMetadataKey.split('\n').filter(Boolean)
    let cancelled = false
    void Promise.all(
      missingIds.map(async (id) => {
        try {
          const metadata = await getAttachmentMetadata(id)
          return metadata
            ? {
                id,
                attachment: {
                  id: metadata.id,
                  name: metadata.name,
                  mimeType: metadata.mimeType,
                  width: metadata.width,
                  height: metadata.height
                } satisfies AttachmentReference
              }
            : { id, failed: true as const }
        } catch {
          return { id, failed: true as const }
        }
      })
    ).then((results) => {
      if (cancelled) return
      setResolvedAttachmentMetadata((current) => {
        const next = { ...current }
        for (const result of results) {
          if ('attachment' in result && result.attachment) next[result.id] = result.attachment
        }
        return next
      })
      setFailedMetadataIds((current) => {
        const next = { ...current }
        for (const result of results) {
          if ('failed' in result) next[result.id] = true
        }
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [missingMetadataKey])

  useEffect(() => {
    if (!missingPreviewKey) return
    const provider = getProvider()
    if (typeof provider.getAttachmentContent !== 'function') return
    const missingIds = missingPreviewKey.split('\n').filter(Boolean)
    let cancelled = false
    void Promise.all(
      missingIds.map(async (id) => {
        try {
          const content = await provider.getAttachmentContent?.(id, {
            ...(activeThreadId ? { threadId: activeThreadId } : {}),
            ...(workspaceRoot ? { workspace: workspaceRoot } : {})
          })
          if (!content || !content.attachment.mimeType.toLowerCase().startsWith('image/')) {
            return { id, failed: true as const }
          }
          return {
            id,
            previewUrl: `data:${content.attachment.mimeType};base64,${content.dataBase64}`
          }
        } catch {
          return { id, failed: true as const }
        }
      })
    ).then((results) => {
      if (cancelled) return
      setResolvedPreviewUrls((current) => {
        const next = { ...current }
        for (const result of results) {
          if ('previewUrl' in result && typeof result.previewUrl === 'string') {
            next[result.id] = result.previewUrl
          }
        }
        return next
      })
      setFailedPreviewIds((current) => {
        const next = { ...current }
        for (const result of results) {
          if ('failed' in result) next[result.id] = true
        }
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [activeThreadId, missingPreviewKey, workspaceRoot])

  if (attachments.length === 0) return null

  return (
    <div className="mb-2 flex min-w-0 justify-end">
      <div className="flex max-w-[80%] flex-wrap justify-end gap-2">
        {attachments.map((attachment) => {
          const previewUrl = attachment.previewUrl ?? resolvedPreviewUrls[attachment.id]
          const title = attachment.name || attachment.id
          const showImage = isImageAttachment(attachment) && previewUrl
          return (
            <span
              key={attachment.id}
              className={`${showImage ? 'block h-28 w-36 overflow-hidden' : 'inline-flex h-8 max-w-72 items-center gap-1.5 px-2.5'} rounded-[14px] border border-ds-border-muted bg-ds-card text-[12px] font-medium text-ds-muted shadow-sm`}
              title={title}
            >
              {showImage ? (
                <span className="relative block h-full w-full">
                  <img
                    src={previewUrl}
                    alt={title}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                  <span className="absolute bottom-1 right-1 shrink-0 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white/90 backdrop-blur-sm">
                    {attachmentTypeLabel(attachment)}
                  </span>
                </span>
              ) : !isImageAttachment(attachment) ? (
                <>
                  <FileTypeIcon name={title} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{title}</span>
                  <span className="shrink-0 rounded bg-ds-subtle px-1.5 py-0.5 text-[10px] font-semibold leading-none text-ds-faint">
                    {attachmentTypeLabel(attachment)}
                  </span>
                </>
              ) : (
                <span className="flex h-full w-full items-center justify-center text-ds-faint">
                  <ImageIcon className="h-7 w-7" strokeWidth={1.6} />
                </span>
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}

function isImageAttachment(attachment: AttachmentReference): boolean {
  return attachment.mimeType?.toLowerCase().startsWith('image/') === true
}

function attachmentTypeLabel(attachment: AttachmentReference): string {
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

function RuntimeMetaChips({
  meta,
  align = 'left',
  hideAttachments = false
}: {
  meta?: Record<string, unknown>
  align?: 'left' | 'right'
  hideAttachments?: boolean
}): ReactElement | null {
  const { t } = useTranslation('common')
  const attachmentIds = metaStringArray(meta, 'attachmentIds')
  const activeSkillIds = metaStringArray(meta, 'activeSkillIds')
  const injectedMemoryIds = metaStringArray(meta, 'injectedMemoryIds')
  const sources = metaSources(meta)
  const citations=Array.isArray(meta?.refs)?meta.refs.filter(r=>r?.locator&&typeof r.sourceId==='string'&&typeof r.ref==='number') as DocumentCitationSource[]:[]
  const child = meta?.child && typeof meta.child === 'object' ? meta.child as Record<string, unknown> : null
  const childLabel =
    typeof child?.childLabel === 'string' && child.childLabel.trim()
      ? child.childLabel.trim()
      : typeof child?.childId === 'string'
        ? child.childId
        : ''
  if (
    (hideAttachments || attachmentIds.length === 0) &&
    activeSkillIds.length === 0 &&
    injectedMemoryIds.length === 0 &&
    citations.length === 0 && sources.length === 0 &&
    !childLabel
  ) {
    return null
  }
  const chipClass = 'inline-flex max-w-full items-center gap-1 rounded-md border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_75%,transparent)] px-1.5 py-0.5 text-[11px] font-medium text-ds-faint'
  return (
    <div className={`mt-2 flex min-w-0 flex-wrap gap-1.5 ${align === 'right' ? 'justify-end' : ''}`}>
      {!hideAttachments && attachmentIds.length > 0 ? (
        <span className={chipClass} title={attachmentIds.join(', ')}>
          {t('toolAttachments')} {attachmentIds.length}
        </span>
      ) : null}
      {activeSkillIds.length > 0 ? (
        <span className={chipClass} title={activeSkillIds.join(', ')}>
          {t('toolActiveSkills')} {activeSkillIds.length}
        </span>
      ) : null}
      {injectedMemoryIds.length > 0 ? (
        <span className={chipClass} title={injectedMemoryIds.join(', ')}>
          {t('toolInjectedMemories')} {injectedMemoryIds.length}
        </span>
      ) : null}
      {childLabel ? (
        <span className={chipClass} title={childLabel}>
          {t('toolChildAgent')} <span className="max-w-28 truncate font-mono text-ds-muted">{childLabel}</span>
        </span>
      ) : null}
      {citations.map((r,i)=><span key={i} className={chipClass}>[{r.ref}] {citationTypes[r.kind]??'来源'} {r.sourceId}
        {' · '+String(r.revision??'版本未知')+' · '+(r.sourceRead?'已读取':'UNKNOWN')+' · 逐字 '+(r.verifyStatus==='verified'?'命中':'UNKNOWN')+' · 效力 '+(r.legalEffect??'UNKNOWN')+' · 结论 UNKNOWN'}
      </span>)}
      {sources.slice(0, 4).map((source, index) =>
        source.url ? (
          <a
            key={`${source.url}-${index}`}
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className={chipClass}
            title={source.url}
          >
            {t('toolSources')} {index + 1}
          </a>
        ) : (
          <span key={`${source.title}-${index}`} className={chipClass} title={source.title}>
            {t('toolSources')} {index + 1}
          </span>
        )
      )}
    </div>
  )
}

function CopyFeedbackButton({
  text,
  iconOnly = false
}: {
  text: string
  iconOnly?: boolean
}): ReactElement {
  const { t } = useTranslation('common')
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle')
  const resetRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (resetRef.current !== null) window.clearTimeout(resetRef.current)
    },
    []
  )

  const scheduleReset = (): void => {
    if (resetRef.current !== null) window.clearTimeout(resetRef.current)
    resetRef.current = window.setTimeout(() => {
      setStatus('idle')
      resetRef.current = null
    }, COPY_FEEDBACK_RESET_MS)
  }

  const handleCopy = async (): Promise<void> => {
    try {
      if (!navigator?.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(text)
      setStatus('success')
    } catch {
      setStatus('error')
    }
    scheduleReset()
  }

  const success = status === 'success'
  const error = status === 'error'
  const label = success ? t('copySuccess') : error ? t('copyFailed') : t('copyMessage')
  const iconClassName = iconOnly ? 'h-4 w-4' : 'h-3.5 w-3.5'

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={label}
      aria-label={label}
      className={`flex shrink-0 items-center rounded-md transition ${
        iconOnly
          ? 'gap-0 p-1 hover:bg-ds-hover'
          : 'gap-1 px-1.5 py-0.5 hover:bg-ds-hover'
      } ${
        success
          ? 'text-emerald-500'
          : error
            ? 'text-rose-400'
            : 'text-ds-faint hover:text-ds-muted'
      }`}
    >
      {success ? (
        <Check className={iconClassName} strokeWidth={2} />
      ) : (
        <Copy className={iconClassName} strokeWidth={1.8} />
      )}
      {!iconOnly ? <span>{label}</span> : null}
    </button>
  )
}

/** P02-W57 A0634：多选题的本地状态（选中 label 集合 + Other 自由文本）。 */
type UserInputMultiState = { labels: string[]; otherOpen: boolean; otherText: string }

/** P02-W57 A0634：documents 项已上传附件（immutable attachmentID；文件名只展示）。 */
type UserInputUploadedFile = { attachmentId: string; name: string }

/** 提交后回显：多选/文件答案的 value 是 JSON 数组编码，展开为逗号串展示。 */
function userInputAnswerDisplayValue(answer: UserInputAnswer): string {
  if (answer.value.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(answer.value)
      if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) return parsed.join(', ')
    } catch {
      // 非 JSON 编码按原串展示
    }
  }
  return answer.value || answer.label
}

function UserInputBubble({
  block
}: {
  block: Extract<ChatBlock, { kind: 'user_input' }>
}): ReactElement {
  const { t } = useTranslation('common')
  const resolveUserInput = useChatStore((s) => s.resolveUserInput)
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  const [answers, setAnswers] = useState<Record<string, UserInputAnswer>>(() =>
    answersByQuestionId(block.answers)
  )
  // P02-W57 A0634 四型状态：多选选中集 / 逐题 skip / documents 项已传附件 /
  // 上传中与上传失败提示；提交防重（一次提交只回一次）。
  const [multiState, setMultiState] = useState<Record<string, UserInputMultiState>>({})
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => new Set())
  const [uploadsByQuestion, setUploadsByQuestion] = useState<Record<string, UserInputUploadedFile[]>>({})
  const [uploadingQuestionId, setUploadingQuestionId] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const submittedRef = useRef(false)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const hasRevealedRef = useRef(false)
  const pending = block.status === 'pending'
  const done = block.status !== 'pending'

  useEffect(() => {
    setAnswers(answersByQuestionId(block.answers))
  }, [block.id, block.answers])

  useEffect(() => {
    if (!pending || hasRevealedRef.current) return
    hasRevealedRef.current = true
    const frame = window.requestAnimationFrame(() => {
      bubbleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [pending])

  const chooseOption = (question: UserInputQuestion, label: string, value = label): void => {
    setAnswers((prev) => ({
      ...prev,
      [question.id]: { id: question.id, label, value }
    }))
  }

  const toggleSkipped = (questionId: string): void => {
    setSkippedIds((prev) => {
      const next = new Set(prev)
      if (next.has(questionId)) next.delete(questionId)
      else next.add(questionId)
      return next
    })
  }

  const toggleMultiLabel = (questionId: string, label: string): void => {
    setMultiState((prev) => {
      const current = prev[questionId] ?? { labels: [], otherOpen: false, otherText: '' }
      const labels = current.labels.includes(label)
        ? current.labels.filter((v) => v !== label)
        : [...current.labels, label]
      return { ...prev, [questionId]: { ...current, labels } }
    })
  }

  const setMultiOther = (questionId: string, patch: Partial<UserInputMultiState>): void => {
    setMultiState((prev) => {
      const current = prev[questionId] ?? { labels: [], otherOpen: false, otherText: '' }
      return { ...prev, [questionId]: { ...current, ...patch } }
    })
  }

  const uploadFiles = async (question: UserInputQuestion, files: FileList): Promise<void> => {
    if (!pending || files.length === 0) return
    const provider = getProvider()
    if (typeof provider.uploadAttachmentFile !== 'function') {
      setUploadError(t('runtimeUserInputUnsupported'))
      return
    }
    setUploadingQuestionId(question.id)
    setUploadError(null)
    const added: UserInputUploadedFile[] = []
    try {
      for (const file of Array.from(files)) {
        try {
          const attachment = await provider.uploadAttachmentFile(file, {
            name: file.name,
            mimeType: file.type || undefined,
            ...(activeThreadId ? { threadId: activeThreadId } : {})
          })
          added.push({ attachmentId: attachment.id, name: file.name })
        } catch {
          // 上传失败的文件不进入提交集：凭 filename 不能提交成功（门解析面同校验）
          setUploadError(`${file.name}`)
        }
      }
    } finally {
      setUploadingQuestionId(null)
    }
    if (added.length > 0) {
      setUploadsByQuestion((prev) => ({
        ...prev,
        [question.id]: [...(prev[question.id] ?? []), ...added]
      }))
    }
  }

  const removeUpload = (questionId: string, attachmentId: string): void => {
    setUploadsByQuestion((prev) => ({
      ...prev,
      [questionId]: (prev[questionId] ?? []).filter((upload) => upload.attachmentId !== attachmentId)
    }))
  }

  const questionAnswered = (question: UserInputQuestion): boolean => {
    if (skippedIds.has(question.id)) return true
    if (question.kind === 'multi_choice') {
      const state = multiState[question.id]
      return (state?.labels.length ?? 0) > 0 || (state?.otherOpen && !!state.otherText.trim())
    }
    if (question.kind === 'documents') {
      return (uploadsByQuestion[question.id]?.length ?? 0) > 0
    }
    const answer = answers[question.id]
    if (!answer) return false
    if (answer.label === USER_INPUT_OTHER_LABEL) return answer.value.trim().length > 0
    return true
  }

  const canSubmit = block.questions.length > 0 && block.questions.every(questionAnswered)

  const submit = (): void => {
    if (!canSubmit || !pending || submittedRef.current) return
    submittedRef.current = true
    const skipped: string[] = []
    const ordered = block.questions
      .map((question) => {
        if (skippedIds.has(question.id)) {
          skipped.push(question.id)
          return null
        }
        if (question.kind === 'multi_choice') {
          const state = multiState[question.id] ?? { labels: [], otherOpen: false, otherText: '' }
          const values = [...state.labels, ...(state.otherOpen && state.otherText.trim() ? [state.otherText.trim()] : [])]
          return { id: question.id, label: values.join(', '), value: JSON.stringify(values), values }
        }
        if (question.kind === 'documents') {
          const uploads = uploadsByQuestion[question.id] ?? []
          return {
            id: question.id,
            label: uploads.map((upload) => upload.name).join(', '),
            value: JSON.stringify(uploads.map((upload) => upload.attachmentId)),
            attachments: uploads
          }
        }
        return answers[question.id] ?? null
      })
      .filter((answer): answer is UserInputAnswer => answer !== null)
    void resolveUserInput(block.id, { kind: 'submit', answers: ordered, ...(skipped.length > 0 ? { skipped } : {}) })
  }

  const cancel = (): void => {
    if (!pending) return
    void resolveUserInput(block.id, { kind: 'cancel' })
  }

  const statusLabel =
    block.status === 'submitted'
      ? t('userInputSubmitted')
      : block.status === 'cancelled'
        ? t('userInputCancelled')
        : block.status === 'error'
          ? t('userInputFailed')
          : t('userInputPending')

  return (
    <div
      ref={bubbleRef}
      aria-live={pending ? 'assertive' : 'polite'}
      className={`scroll-mt-4 rounded-[22px] border px-4 py-4 leading-6 shadow-[0_12px_30px_rgba(86,103,136,0.04)] ${
        block.status === 'error'
          ? 'border-[color-mix(in_srgb,var(--ds-danger)_50%,transparent)] bg-[var(--ds-danger-soft)]'
          : 'border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] bg-[linear-gradient(180deg,var(--ds-approval-wash-from),var(--ds-approval-wash-to))] text-ds-ink'
      }`}
    >
      <div className="font-semibold text-accent">{t('userInputTitle')}</div>
      <p className="mt-1 text-[12px] text-ds-muted">{statusLabel}</p>

      <div className="mt-3 flex flex-col gap-4">
        {block.questions.map((question, index) => {
          const answer = answers[question.id]
          const otherSelected = answer?.label === USER_INPUT_OTHER_LABEL
          const skipped = skippedIds.has(question.id)
          const multi = question.kind === 'multi_choice' ? (multiState[question.id] ?? { labels: [], otherOpen: false, otherText: '' }) : null
          const uploads = question.kind === 'documents' ? (uploadsByQuestion[question.id] ?? []) : null
          const optionSelected = (label: string): boolean =>
            multi ? multi.labels.includes(label) : answer?.label === label && answer.value === label
          return (
            <div key={question.id} className="rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_60%,transparent)] p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-[12px] font-semibold uppercase tracking-[0.12em] text-ds-muted">
                  {question.header}
                </div>
                <div className="flex items-center gap-2 text-[12px] text-ds-faint">
                  {skipped ? <span>{t('userInputSkipped')}</span> : null}
                  <span>
                    {t('userInputQuestionProgress', {
                      current: index + 1,
                      total: block.questions.length
                    })}
                  </span>
                </div>
              </div>
              <MarkdownBlock
                text={question.question}
                className="mt-1.5 text-[14px] font-medium text-ds-ink"
              />
              {question.note ? (
                <div
                  className="mt-2 rounded-lg border border-dashed border-ds-border bg-ds-card px-3 py-2 text-[12px] leading-5 text-ds-muted"
                  data-user-input-note="reference"
                >
                  <div className="font-semibold">{t('userInputNoteLabel')}</div>
                  <MarkdownBlock text={question.note} className="mt-1" />
                </div>
              ) : null}
              <div className="mt-3 grid gap-2">
                {/* multi_choice：多选（含 Other）；choice/legacy：单选（原渲染不变） */}
                {question.options.map((option) => {
                  const selected = optionSelected(option.label)
                  return (
                    <button
                      key={option.label}
                      type="button"
                      disabled={done || skipped}
                      onClick={() =>
                        multi ? toggleMultiLabel(question.id, option.label) : chooseOption(question, option.label)
                      }
                      aria-pressed={selected}
                      className={`rounded-lg border px-3 py-2 text-left transition disabled:cursor-default ${
                        selected
                          ? 'border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-ds-ink'
                          : 'border-ds-border bg-ds-card text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
                      }`}
                    >
                      <span className="block text-[13px] font-semibold">
                        {multi && selected ? '✓ ' : ''}
                        {option.label}
                      </span>
                      <span className="mt-0.5 block text-[12px] leading-5 text-ds-faint">
                        {option.description}
                      </span>
                    </button>
                  )
                })}
                {/* documents 项：accept 类别只展示；走现上传器，提交 immutable attachmentID */}
                {question.kind === 'documents' ? (
                  <>
                    {(question.accept ?? []).map((category) => (
                      <div key={category} className="rounded-lg border border-dashed border-ds-border px-3 py-2 text-[12px] text-ds-muted">
                        {category}
                      </div>
                    ))}
                    {(uploads ?? []).map((upload) => (
                      <span
                        key={upload.attachmentId}
                        className="inline-flex items-center gap-1 rounded-[10px] bg-ds-card px-2 py-0.5 text-[12px] text-ds-ink"
                      >
                        <span className="max-w-[200px] truncate">{upload.name}</span>
                        {!done && !skipped ? (
                          <button
                            type="button"
                            aria-label={t('userInputRemoveFile')}
                            onClick={() => removeUpload(question.id, upload.attachmentId)}
                            className="rounded-full p-0.5 text-ds-faint hover:text-ds-ink"
                          >
                            ×
                          </button>
                        ) : null}
                      </span>
                    ))}
                    {!done && !skipped ? (
                      <label className="cursor-pointer rounded-lg border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-muted hover:bg-ds-hover hover:text-ds-ink">
                        {uploadingQuestionId === question.id ? t('userInputUploading') : t('userInputAddFiles')}
                        <input
                          type="file"
                          multiple
                          className="hidden"
                          disabled={uploadingQuestionId === question.id}
                          onChange={(e) => {
                            if (e.target.files) void uploadFiles(question, e.target.files)
                            e.target.value = ''
                          }}
                        />
                      </label>
                    ) : null}
                    {uploadError && question.kind === 'documents' ? (
                      <p className="text-[12px] text-red-700 dark:text-red-300">{uploadError}</p>
                    ) : null}
                  </>
                ) : (
                  <>
                    {/* Other：多选=可开文本框的自定义项；单选/文本=原行为 */}
                    <button
                      type="button"
                      disabled={done || skipped}
                      onClick={() =>
                        multi
                          ? setMultiOther(question.id, { otherOpen: !multi.otherOpen })
                          : chooseOption(
                              question,
                              USER_INPUT_OTHER_LABEL,
                              answer?.label === USER_INPUT_OTHER_LABEL ? answer.value : ''
                            )
                      }
                      aria-pressed={multi ? multi.otherOpen : otherSelected}
                      className={`rounded-lg border px-3 py-2 text-left transition disabled:cursor-default ${
                        (multi ? multi.otherOpen : otherSelected)
                          ? 'border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-ds-ink'
                          : 'border-ds-border bg-ds-card text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
                      }`}
                    >
                      <span className="block text-[13px] font-semibold">{t('userInputOther')}</span>
                      <span className="mt-0.5 block text-[12px] leading-5 text-ds-faint">
                        {t('userInputOtherDescription')}
                      </span>
                    </button>
                    {(multi ? multi.otherOpen : otherSelected) && !skipped ? (
                      <textarea
                        rows={2}
                        disabled={done}
                        value={multi ? multi.otherText : answer?.value ?? ''}
                        onChange={(e) =>
                          multi
                            ? setMultiOther(question.id, { otherText: e.target.value })
                            : chooseOption(question, USER_INPUT_OTHER_LABEL, e.target.value)
                        }
                        placeholder={t('userInputCustomPlaceholder')}
                        className="min-h-20 resize-y rounded-lg border border-ds-border bg-ds-card px-3 py-2 text-[13px] leading-5 text-ds-ink outline-none transition placeholder:text-ds-faint focus:border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)] disabled:cursor-default disabled:opacity-80"
                      />
                    ) : null}
                  </>
                )}
              </div>
              {/* 逐题 skip：单项跳过保其余题状态；整次取消仍走现取消链 */}
              {!done ? (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => toggleSkipped(question.id)}
                    className="px-1 text-[11px] text-ds-faint transition hover:text-ds-muted"
                  >
                    {skipped ? t('userInputUnskip') : t('userInputSkip')}
                  </button>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      {block.errorMessage ? (
        <p className="mt-3 text-[12px] text-red-700 dark:text-red-300">{block.errorMessage}</p>
      ) : null}

      {block.answers && block.answers.length > 0 && block.status === 'submitted' ? (
        <div className="mt-3 rounded-lg bg-ds-card px-3 py-2 text-[12px] text-ds-muted">
          {block.answers.map((answer) => (
            <div key={answer.id} className="flex gap-2">
              <span className="font-mono text-ds-faint">{answer.id}</span>
              <span className="min-w-0 flex-1 break-words">{userInputAnswerDisplayValue(answer)}</span>
            </div>
          ))}
        </div>
      ) : null}

      {pending ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!canSubmit}
            className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={submit}
          >
            {t('userInputSubmit')}
          </button>
          <button
            type="button"
            className="rounded-lg border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink hover:bg-ds-hover"
            onClick={cancel}
          >
            {t('userInputCancel')}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function answersByQuestionId(
  answers: UserInputAnswer[] | undefined
): Record<string, UserInputAnswer> {
  const out: Record<string, UserInputAnswer> = {}
  for (const answer of answers ?? []) {
    out[answer.id] = answer
  }
  return out
}

function formatMessageDateTime(input: string, locale: string): string {
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) return input
  const now = new Date()
  const sameYear = date.getFullYear() === now.getFullYear()
  return new Intl.DateTimeFormat(locale, {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

const CitationPdf = lazy(()=>import('../knowledge-base/PdfJsPreview').then(m=>({default:m.PdfJsPreview})))
type CitationPreview = DocumentCitationSource & { pdfBase64?:string; preview?:{cell?:string;text:string}[] }
const citationTypes={document:'材料',case:'判例',law:'法规',knowledge:'知识库',unknown:'未知来源'}
const reasons:Record<string,string>={
  citation_read_failed:'提取失败',citation_extraction_failed:'提取失败',citation_needs_ocr:'缺文字层，定位不可用',
  citation_not_found:'指定位置未找到引文',citation_ambiguous:'引文多处重复，需人工选择',
  historical_revision_unavailable:'该版本已不可读，未按新版替换',citation_width_candidate:'仅宽窄字符近似',
  citation_noncontiguous:'两页命中不连续，未按逐字引文确认',citation_case_denied:'材料不可用',citation_cell_invalid:'格址无效',citation_sheet_missing:'工作表不存在'
}
function CitationAnswer({block,text,streaming}:{block:Extract<ChatBlock,{kind:'assistant'}>;text:string;streaming:boolean}):ReactElement{
  const [selected,setSelected]=useState<CitationPreview>()
  const [notice,setNotice]=useState('')
  const request=useRef(0)
  const refs=block.refs??[]
  const payload=(r:DocumentCitationSource)=>({...r,sourceID:r.sourceId})
  const open=async(r:DocumentCitationSource)=>{
    const sequence=++request.current
    setSelected(undefined)
    if(!r.sourceId||!r.revision){setNotice('未绑定材料版本，不能定位');return}
    setNotice('正在回读指定版本…')
    try{
      const response=await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-docs/citations/verify','POST',
        JSON.stringify({caseId:r.caseId,refs:[payload(r)],preview:true}))
      if(sequence!==request.current)return
      const row=JSON.parse(response.body).refs?.[0]
      if(!response.ok||!row?.sourceRead)throw new Error(reasons[row?.reason]??'材料版本不可用')
      setSelected({...r,...row})
      setNotice(row.reason?reasons[row.reason]??row.reason:'已读取该版本，法律结论未核')
    }catch(error){if(sequence===request.current)setNotice(error instanceof Error?error.message:'读取失败')}
  }
  function download(){
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}))
    a.download='答复.md'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  return <>
    <AssistantMarkdown text={text} streaming={streaming} refs={refs} onCitation={open}/>
    {refs.length>0&&<section aria-label="引文核对" className="mt-3 text-sm">
      {Object.entries(citationTypes).map(([kind,label])=>{
        const group=refs.filter(r=>r.kind===kind)
        return group.length?<details open key={kind}><summary>{label} · {group.length}</summary>
          {group.map((r,i)=><div key={JSON.stringify([r.sourceId,r.revision,r.ref,i])} className="my-2 border-l pl-3">
            <button type="button" className="underline" onClick={()=>void open(r)}>[{r.ref}] {r.title||r.sourceId||'未绑定'} · {r.revision??'版本未知'}
              {r.locator.page?' · 顺序页 '+r.locator.page+(r.locator.printPage?'（印刷页 '+r.locator.printPage+'）':''):''}
              {r.locator.sheet?' · '+r.locator.sheet+'!'+(r.locator.mergedRange||r.locator.cell):''}</button>
            <p>{r.quote}</p>
            <p>来源 {r.sourceRead?'已读取':'UNKNOWN'} · 逐字 {r.verifyStatus==='verified'?'命中':'UNKNOWN'} · 法源效力 {r.legalEffect} · 法律结论 UNKNOWN</p>
            {r.reason&&<p>{reasons[r.reason]??r.reason}</p>}
          </div>)}
        </details>:null
      })}
      <p role="status">{notice}</p>
      {selected&&<div>
        {selected.preview?.map((p,i)=><pre key={i} className="whitespace-pre-wrap">{p.cell} {p.text}</pre>)}
        {selected.pdfBase64&&<Suspense fallback="载入原页…"><CitationPdf key={JSON.stringify([selected.sourceId,selected.revision])}
          sourceId={selected.sourceId} revision={selected.revision} fileName={selected.sourceId} base64Content={selected.pdfBase64}
          initialPage={selected.locator.page} endPage={selected.locator.endPage} initialQuote={selected.quote}/></Suspense>}
      </div>}
      {!streaming&&<><button type="button" onClick={download}>导出正文</button>
        <CopyFeedbackButton text={JSON.stringify({caseId:refs[0]?.caseId,refs:refs.map(payload)})}/>
        <span>复制引用到文书引证面板</span></>}
    </section>}
  </>
}

type ApprovalBlock = Extract<ChatBlock, { kind: 'approval' }>
const APPROVAL_HOLD_MS = 8000
const APPROVAL_TICK_MS = 50

function approvalRiskLevel(risk: ApprovalBlock['risk']): string | undefined {
  if (typeof risk === 'string') {
    const level = risk.trim().toLowerCase()
    return level || undefined
  }
  if (risk && typeof risk === 'object' && typeof risk.level === 'string') return risk.level
  return undefined
}

function approvalRiskImpact(risk: ApprovalBlock['risk']): Array<{ kind: string; path: string; value: string | number }> {
  if (!risk || typeof risk !== 'object' || !Array.isArray(risk.impact)) return []
  return risk.impact as Array<{ kind: string; path: string; value: string | number }>
}

function isSevereApprovalRisk(level: string | undefined): boolean {
  const normalized = (level ?? '').toLowerCase()
  return normalized === 'critical' || normalized === 'hard-deny' || normalized === 'hard_deny'
}

/**
 * P13-W38 K0189：审批卡（来源栏/剩余时长/严重动作 8 秒按住解锁/IME 理由防误
 * Enter/真实正文预览确认）。审批决定仍归宿主 resolveApproval；slot 只读。
 */
export function ApprovalBubble({ block }: { block: ApprovalBlock }): ReactElement {
  const { t } = useTranslation('common')
  const resolveApproval = useChatStore((s) => s.resolveApproval)
  const done = block.status !== 'pending'
  const hasExpiresAt = typeof block.expiresAt === 'number' && Number.isFinite(block.expiresAt)
  const [now, setNow] = useState(() => Date.now())
  const [reason, setReason] = useState('')
  const [composing, setComposing] = useState(false)
  const composingRef = useRef(false)
  const [previewConfirmed, setPreviewConfirmed] = useState(false)
  const [holdProgress, setHoldProgress] = useState(0)
  const [unlocked, setUnlocked] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const holdStartedAtRef = useRef<number | null>(null)
  const firedRef = useRef(false)

  useEffect(() => {
    if (done || !hasExpiresAt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [done, hasExpiresAt, block.expiresAt])

  const stopHold = (resetProgress: boolean): void => {
    if (holdTimerRef.current !== null) {
      clearInterval(holdTimerRef.current)
      holdTimerRef.current = null
    }
    holdStartedAtRef.current = null
    if (resetProgress) setHoldProgress(0)
  }

  useEffect(() => () => stopHold(false), [])

  const statusLabel =
    block.status === 'allowed'
      ? t('approvalAllowed')
      : block.status === 'denied'
        ? t('approvalDenied')
        : block.status === 'expired'
          ? t('approvalExpired', { defaultValue: '审批已过期' })
          : block.status === 'cancelled'
            ? t('approvalCancelled', { defaultValue: '审批已取消' })
            : block.status === 'error'
              ? t('approvalFailed')
              : t('approvalPending')

  const expiresAt = hasExpiresAt ? block.expiresAt! : null
  const remainingMs = expiresAt === null ? null : Math.max(0, expiresAt - now)
  const remainingSeconds = remainingMs === null ? null : Math.ceil(remainingMs / 1000)
  const locallyExpired = !done && remainingMs !== null && remainingMs <= 0
  const riskLevel = approvalRiskLevel(block.risk)
  const riskImpact = approvalRiskImpact(block.risk)
  const severe = isSevereApprovalRisk(riskLevel)
  const preview = typeof block.preview === 'string' && block.preview.trim() ? block.preview : ''
  const needsPreviewConfirm = preview.length > 0
  const buttonsDisabled = done || locallyExpired || submitting
  const canAllow = !buttonsDisabled && (!severe || unlocked) && (!needsPreviewConfirm || previewConfirmed)

  const submitDecision = async (decision: 'allow' | 'deny'): Promise<void> => {
    if (buttonsDisabled || firedRef.current) return
    if (decision === 'allow' && severe && !unlocked) return
    if (decision === 'allow' && needsPreviewConfirm && !previewConfirmed) return
    firedRef.current = true
    setSubmitting(true)
    try {
      await resolveApproval(block.id, decision, reason.trim() || undefined)
    } finally {
      setSubmitting(false)
    }
  }

  const beginHold = (): void => {
    if (buttonsDisabled || unlocked || holdStartedAtRef.current !== null) return
    holdStartedAtRef.current = Date.now()
    setHoldProgress(0)
    holdTimerRef.current = setInterval(() => {
      const startedAt = holdStartedAtRef.current
      if (startedAt === null) return
      const elapsed = Date.now() - startedAt
      if (elapsed >= APPROVAL_HOLD_MS) {
        setHoldProgress(1)
        setUnlocked(true)
        stopHold(false)
      } else {
        setHoldProgress(elapsed / APPROVAL_HOLD_MS)
      }
    }, APPROVAL_TICK_MS)
  }

  const cancelHold = (): void => {
    if (unlocked) return
    stopHold(true)
  }

  return (
    <div
      data-approval-card
      data-approval-status={block.status}
      data-approval-severe={severe ? 'true' : 'false'}
      className={`rounded-[22px] border px-4 py-4 leading-6 shadow-[0_12px_30px_rgba(86,103,136,0.04)] ${
        block.status === 'error' || block.status === 'denied'
          ? 'border-[color-mix(in_srgb,var(--ds-danger)_50%,transparent)] bg-[var(--ds-danger-soft)]'
          : 'border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] bg-[linear-gradient(180deg,var(--ds-approval-wash-from),var(--ds-approval-wash-to))] text-ds-ink'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2 font-semibold text-accent">
        {t('approvalTitle')}
        {block.source ? (
          <span data-approval-source={block.source} className="rounded border border-ds-border bg-ds-card px-1.5 text-[11px] font-medium text-ds-muted">
            来源：{block.source}
          </span>
        ) : null}
        {block.lane ? (
          <span data-approval-lane={block.lane} className="rounded border border-ds-border px-1.5 text-[11px] font-medium text-ds-muted">
            通道：{block.lane}
          </span>
        ) : null}
        {riskLevel ? (
          <span data-approval-risk={riskLevel} className={severe
            ? 'rounded border border-ds-danger px-1.5 text-[11px] text-ds-danger'
            : 'rounded border border-ds-border px-1.5 text-[11px] text-ds-muted'}>
            {t('approvalRisk.' + riskLevel, { defaultValue: { low: '低风险', medium: '中风险', high: '高风险', critical: '极高风险' }[riskLevel] ?? riskLevel })}
          </span>
        ) : null}
        {!done && remainingSeconds !== null ? (
          <span data-approval-remaining={remainingSeconds} className="ml-auto text-[11.5px] font-medium text-ds-muted">
            剩余 {remainingSeconds} 秒
          </span>
        ) : null}
      </div>
      {riskImpact.length ? (
        <dl className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-ds-muted">
          {riskImpact.map(({ kind, path, value }, index) => (
            <div key={path + ':' + index} className="flex gap-1">
              <dt>{t('approvalImpact.' + kind, { defaultValue: { count: '影响数量', amount: '金额', deadline: '期限', status: '变更状态' }[kind] ?? kind })}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {block.toolName ? (
        <div className="mt-1 text-[12px] text-ds-muted">
          {t('approvalTool', { name: block.toolName })}
        </div>
      ) : null}
      <MarkdownBlock text={block.summary} className="mt-2 text-[14px] text-ds-ink" />
      {block.reason ? (
        <div data-approval-reason-note className="mt-1 text-[12px] text-ds-muted">审批说明：{block.reason}</div>
      ) : null}
      {block.errorMessage ? (
        <MarkdownBlock text={block.errorMessage} className="mt-2 text-[12px] text-ds-danger" />
      ) : null}
      {preview ? (
        <div className="mt-2" data-approval-preview-section>
          <pre data-approval-content-preview className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-ds-border bg-ds-subtle p-2 text-[12px] text-ds-ink">{preview}</pre>
          <label className="mt-1.5 flex items-center gap-2 text-[12px] text-ds-muted">
            <input
              type="checkbox"
              data-approval-preview-confirm
              checked={previewConfirmed}
              disabled={buttonsDisabled}
              onChange={(event) => setPreviewConfirmed(event.target.checked)}
            />
            已核对工具正文
          </label>
        </div>
      ) : null}
      {!done ? (
        <>
          {/* 批4-01（issue #4 项 1）SLOT-5 审批详情：pending 态展开区（只读
              详情组件；审批/拒绝按钮与状态机永归宿主，插件不可代办——§7.2）。 */}
          <SlotOutlet
            slot="approval.detail"
            ownerProps={{
              approvalId: block.id,
              toolName: block.toolName ?? null,
              summary: block.summary
            }}
          />
          <div className="mt-3">
            <input
              type="text"
              data-approval-reason
              aria-label="审批理由（可选）"
              placeholder="审批理由（可选，回车提交拒绝）"
              className="w-full rounded-lg border border-ds-border bg-ds-card px-2.5 py-1.5 text-[13px] text-ds-ink focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none"
              value={reason}
              disabled={buttonsDisabled}
              onChange={(event) => setReason(event.target.value)}
              onCompositionStart={() => {
                composingRef.current = true
                setComposing(true)
              }}
              onCompositionEnd={() => {
                composingRef.current = false
                setComposing(false)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                const nativeComposing = (event.nativeEvent as KeyboardEvent & { isComposing?: boolean }).isComposing === true
                if (composingRef.current || composing || nativeComposing || event.keyCode === 229) {
                  // P13-W38 K0189：中文输入法选词中按 Enter 不提交拒绝。
                  event.preventDefault()
                  return
                }
                event.preventDefault()
                void submitDecision('deny')
              }}
            />
          </div>
          {severe ? (
            <div className="mt-2" data-approval-hold-section>
              <button
                type="button"
                data-approval-hold-confirm
                disabled={buttonsDisabled || unlocked}
                className="rounded-lg border border-ds-danger px-3 py-1.5 text-[12.5px] font-medium text-ds-danger disabled:opacity-50"
                onPointerDown={(event) => { event.preventDefault(); beginHold() }}
                onPointerUp={cancelHold}
                onPointerLeave={cancelHold}
                onPointerCancel={cancelHold}
                onMouseDown={(event) => { event.preventDefault(); beginHold() }}
                onMouseUp={cancelHold}
                onMouseLeave={cancelHold}
                onTouchStart={beginHold}
                onTouchEnd={cancelHold}
                onTouchCancel={cancelHold}
              >
                {unlocked
                  ? '已解锁，可执行'
                  : `按住确认 8 秒解锁（剩余 ${Math.max(0, Math.ceil((APPROVAL_HOLD_MS * (1 - holdProgress)) / 1000))} 秒）`}
              </button>
              <span data-approval-hold-progress={holdProgress.toFixed(2)} data-approval-unlocked={unlocked ? 'true' : 'false'} className="sr-only" />
            </div>
          ) : null}
          {locallyExpired ? (
            <p data-approval-local-expired="true" className="mt-2 text-[12px] font-medium text-ds-muted">
              倒计时已结束，等待服务端状态
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
          {/* 批4-01 令牌收敛：允许钮第三族绿（emerald-600）退役，归一 ds-success 正本
              ——审批卡是时间线里唯一实心彩按钮，色相随双主题语义令牌换血。 */}
          <button
            type="button"
            data-approval-allow
            disabled={!canAllow}
            aria-disabled={!canAllow}
            className="rounded-lg bg-ds-success px-3 py-1.5 text-[13px] font-medium text-white hover:bg-[color-mix(in_srgb,var(--ds-success)_85%,black)] disabled:opacity-50"
            onClick={() => void submitDecision('allow')}
          >
            {t('approvalAllow')}
          </button>
          <button
            type="button"
            data-approval-deny
            disabled={buttonsDisabled}
            aria-disabled={buttonsDisabled}
            className="rounded-lg border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink hover:bg-ds-hover disabled:opacity-50"
            onClick={() => void submitDecision('deny')}
          >
            {t('approvalDeny')}
          </button>
          </div>
        </>
      ) : (
        <p className="mt-2 text-[12px] font-medium text-ds-muted" data-approval-status-label>{statusLabel}</p>
      )}
    </div>
  )
}

export function MessageBubble({ block, nested = false }: { block: ChatBlock; nested?: boolean }): ReactElement {
  const { t, i18n } = useTranslation('common')
  const resolveApproval = useChatStore((s) => s.resolveApproval)
  if (block.kind === 'user') {
    return <UserMessageBubble block={block} />
  }
  if (block.kind === 'assistant') {
    const streaming = block.id === 'live-assistant'
    const displayText = stripModelProtocolContent(block.text)
    const createdAtLabel = block.createdAt
      ? formatMessageDateTime(block.createdAt, i18n.language)
      : null
    return (
      <div data-message-anchor={streaming ? undefined : block.id} className="group/message flex min-w-0 max-w-full flex-col">
        <div className="ds-markdown ds-chat-answer min-w-0 max-w-full text-ds-ink">
          <CitationAnswer block={block} text={displayText} streaming={streaming} />
        </div>
        {!streaming ? (
          <div className="mt-1 flex min-h-5 min-w-0 items-center justify-between gap-3 text-[11.5px] text-ds-faint opacity-0 transition duration-150 group-hover/message:opacity-100">
            <span className="min-w-0 truncate">{createdAtLabel ?? ''}</span>
            <CopyFeedbackButton text={displayText} />
          </div>
        ) : null}
      </div>
    )
  }
  if (block.kind === 'reasoning') {
    return (
      <div className="ds-card-soft rounded-[20px] px-4 py-3 text-[13.5px] leading-6 text-ds-muted">
        <div className="ds-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
        </div>
      </div>
    )
  }
  if (block.kind === 'tool') {
    // P02-W57 A0626：create_text_card 只读复制卡按纯文本卡渲染（换行原样、
    // 复制按钮取原始字节；React 文本节点不执行 HTML/Markdown 脚本）。
    if (metaString(block.meta, 'toolName') === 'create_text_card') {
      return <TextCardEntry block={block} />
    }
    return <ToolEntry block={block} nested={nested} />
  }
  if (block.kind === 'user_input') {
    return <UserInputBubble block={block} />
  }
  if (block.kind === 'approval') {
    return <ApprovalBubble block={block} />
  }
  if (block.kind === 'compaction') {
    return (
      <div className="ds-card-soft rounded-[18px] px-3 py-2 text-[13.5px] text-ds-muted">
        <MarkdownBlock text={block.detail || block.summary} />
      </div>
    )
  }
  if (block.kind === 'review') {
    return (
      <div className="ds-card-soft rounded-[18px] px-3 py-2 text-[13.5px] text-ds-muted">
        <MarkdownBlock text={block.reviewText || block.title} />
      </div>
    )
  }
  if (block.kind === 'system') {
    const errorTone = block.severity === 'error'
    const warningTone = block.severity === 'warning'
    return (
      <div
        className={`rounded-[18px] border px-3 py-2 text-[13.5px] leading-6 ${
          errorTone
            ? 'border-red-300/80 bg-red-500/10 text-red-800 dark:border-red-800/60 dark:bg-red-950/35 dark:text-red-200'
            : warningTone
              ? 'border-amber-300/80 bg-amber-500/10 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-100'
              : 'border-ds-border bg-ds-subtle text-ds-muted'
        }`}
      >
        <MarkdownBlock text={block.text} />
        {block.code ? (
          <p className="mt-1 font-mono text-[11px] opacity-70">{block.code}</p>
        ) : null}
      </div>
    )
  }
  return <></>
}

function ToolEntry({ block, nested = false }: { block: ToolBlock; nested?: boolean }): ReactElement {
  const { t } = useTranslation('common')
  const [open, setOpen] = useState(false)

  // 工具卡运行中展开；结束后（无论成功还是小错误）自动收起，与普通工具调用一致。
  // 小错误（超时/搜索失败等）不是软件故障，不需要默认摊开错误详情。
  useEffect(() => {
    setOpen(block.status === 'running')
  }, [block.status, block.id])

  const effectiveOpen = block.status === 'running' ? true : open

  // Tool errors don't break the software — the agent reads the message and
  // self-corrects, so they render neutral (not red/amber). Only a running tool
  // stays amber so the user can see the agent is still working on it.
  const tone =
    block.status === 'running'
      ? 'border-amber-300/80 bg-amber-500/10 text-amber-950 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-100'
      : 'border-ds-border bg-ds-subtle text-ds-ink'

  const Icon = block.toolKind === 'file_change' ? FileEdit : block.toolKind === 'command_execution' ? Terminal : Wrench
  const kindLabel =
    block.toolKind === 'file_change'
      ? t('toolKindFile')
      : block.toolKind === 'command_execution'
        ? t('toolKindCommand')
        : t('toolKindTool')

  const exitCode = readNumber(block.meta, 'exit_code')
  const durationMs = readNumber(block.meta, 'duration_ms')
  const sessionId = metaString(block.meta, 'session_id')
  const sessionStatus = metaString(block.meta, 'status')

  const hasDetail = !!(block.detail && block.detail.trim().length > 0)
  const patchText = block.toolKind === 'file_change' ? extractUnifiedDiffText(block.detail) : undefined
  const canExpand = hasDetail || block.status === 'running'

  return (
    <div className={`rounded-[22px] border shadow-[0_12px_30px_rgba(86,103,136,0.04)] ${tone}`}>
      <button
        type="button"
        onClick={() => {
          if (!canExpand || block.status === 'running') return
          setOpen((v) => !v)
        }}
        className={`flex w-full items-start gap-2 px-4 py-3 text-left text-[13.5px] leading-6 ${
          canExpand && block.status !== 'running' ? 'cursor-pointer' : 'cursor-default'
        }`}
      >
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold uppercase tracking-[0.12em] text-[11px] opacity-75">
              {kindLabel}
            </span>
            {block.status === 'running' ? (
              <span className="rounded-full bg-amber-200/40 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-700/30 dark:text-amber-100">
                {t('inspectorStatusRunning')}
              </span>
            ) : null}
            {/* Technical metadata (exit code, session id, duration) is only
                surfaced when the user expands the tool card. It is noise for
                end users and would otherwise clutter every command result. */}
            {effectiveOpen ? (
              <>
                {typeof exitCode === 'number' ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-mono ${
                      exitCode === 0
                        ? 'bg-ds-success-soft text-ds-success'
                        : 'bg-ds-danger-soft text-ds-danger'
                    }`}
                  >
                    exit {exitCode}
                  </span>
                ) : null}
                {sessionId ? (
                  <span className="rounded-full bg-ds-card px-2 py-0.5 text-[11px] font-mono text-ds-muted" title={sessionId}>
                    {sessionStatus === 'running' ? t('inspectorStatusRunning') : sessionStatus || 'session'} {sessionId.slice(0, 12)}
                  </span>
                ) : null}
                {typeof durationMs === 'number' ? (
                  <span className="rounded-full bg-ds-card px-2 py-0.5 text-[11px] font-mono text-ds-muted">
                    {formatDuration(durationMs)}
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="mt-0.5 break-words">
            {block.filePath ? (
              <span className="font-mono text-[12px] opacity-90">{block.filePath} — </span>
            ) : null}
            <span>{block.summary}</span>
          </div>
          <RuntimeMetaChips meta={block.meta} />
        </div>
        {canExpand ? (
          effectiveOpen ? (
            <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-70" strokeWidth={1.75} />
          ) : (
            <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-70" strokeWidth={1.75} />
          )
        ) : null}
      </button>
      {effectiveOpen && hasDetail ? (
        <div className="ds-panel-strip min-w-0 border-t border-[color-mix(in_srgb,var(--ds-border-muted)_60%,transparent)] px-4 py-3">
          {patchText !== undefined ? (
            <DiffView patch={patchText} filePath={block.filePath} />
          ) : (
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-6 text-ds-ink">
              {block.detail}
            </pre>
          )}
        </div>
      ) : null}
      {/* 批4-01（issue #4 项 1）SLOT-2 工具卡视图：按 wire 工具名 keyed 的业务
          内容区（design.md §7.2 tool.call.toolview；卡壳/展开逻辑/图标语义仍
          归宿主，未注册工具名回退宿主通用卡 = outlet 空渲染）。wire 工具名由
          mapper 落在 meta.toolName（juscite-mapper toolBlockFromItem）。 */}
      <SlotOutlet
        slot="tool.call.toolview"
        keyedValue={metaString(block.meta, 'toolName') || undefined}
        ownerProps={{
          toolName: metaString(block.meta, 'toolName') || null,
          status: block.status,
          toolKind: block.toolKind ?? null,
          summary: block.summary,
          filePath: block.filePath ?? null,
          meta: block.meta ?? null
        }}
      />
    </div>
  )
}

/**
 * P02-W57 A0626 create_text_card 只读复制卡：纯文本渲染（whitespace-pre-wrap
 * 保持换行；React 文本节点不执行 HTML/Markdown 脚本），复制按钮取原始字节。
 * 卡面来自 mapper 的 meta.textCard；正式文书回合的成稿不在卡内重贴——只显示
 * 文件链接（docs 工具结果照常走通用工具卡/文件面）。
 */
function TextCardEntry({ block }: { block: ToolBlock }): ReactElement {
  const { t } = useTranslation('common')
  const raw = block.meta?.textCard
  const card =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as { cardId?: string; title?: string; text: string })
      : undefined
  const text = card && typeof card.text === 'string' && card.text ? card.text : (block.detail ?? '')
  return (
    <div
      data-card-id={card?.cardId ?? metaString(block.meta, 'callId') ?? block.id}
      className="rounded-[22px] border border-ds-border bg-ds-card px-4 py-3 shadow-[0_12px_30px_rgba(86,103,136,0.04)]"
    >
      {card?.title ? (
        <div className="text-[13px] font-semibold text-ds-ink">{card.title}</div>
      ) : null}
      <div className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-words text-[13px] leading-6 text-ds-ink">
        {text}
      </div>
      <div className="mt-2 flex items-center justify-end">
        <CopyFeedbackButton text={text} />
      </div>
      {block.status === 'error' ? (
        <p className="mt-1 text-[12px] text-ds-muted">{t('userInputFailed')}</p>
      ) : null}
    </div>
  )
}
