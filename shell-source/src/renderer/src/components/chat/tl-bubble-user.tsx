import type { ReactElement, RefObject } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, MessageSquareQuote, PencilLine } from 'lucide-react'
import type { ChatBlock, QuotedRef } from '../../agent/types'
import { useChatStore } from '../../store/chat-store'
import { parseClawUserPromptForDisplay, type ClawUserPromptDisplay } from '@shared/app-settings'
import { ModelMetaTag } from './message-timeline-cards'
import { CopyFeedbackButton, quotedRefsOf, RuntimeMetaChips } from './tl-bubble-shared'
import { UserAttachmentPreviews } from './tl-bubble-attachments'

function QuotedRefCardItem({
  refItem,
  title,
  open,
  onToggle,
  onTrace
}: {
  refItem: QuotedRef
  title: string
  open: boolean
  onToggle: () => void
  onTrace: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="rounded-[14px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_82%,transparent)] px-3 py-2 text-left shadow-sm">
      <div className="flex min-w-0 items-center gap-1.5">
        <button type="button" onClick={onToggle} aria-expanded={open} data-101-quote-card-toggle className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
          {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.9} /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.9} />}
          <MessageSquareQuote className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />
          <span className="min-w-0 truncate text-[12px] font-semibold text-ds-muted">{title}</span>
          <span className="shrink-0 rounded-md border border-ds-border-muted px-1.5 py-0 text-[10.5px] font-semibold text-ds-faint">
            {t('quoteSeqBadge', { seq: refItem.sourceSeq })}
          </span>
          {!open && refItem.comment?.trim() ? (
            <span className="min-w-0 truncate text-[11.5px] text-accent">
              {t('quoteCommentPrefix')}{refItem.comment}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          onClick={onTrace}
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
            {refItem.text}
          </div>
          {refItem.comment?.trim() ? (
            <div className="mt-1.5 text-[12.5px] leading-5 text-accent">
              {t('quoteCommentPrefix')}{refItem.comment}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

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
    setExpanded((cur) => (cur.includes(index) ? cur.filter((item) => item !== index) : [...cur, index]))
  const trace = (refItem: QuotedRef): void => {
    if (refItem.sourceThread !== activeThreadId) void selectThread(refItem.sourceThread)
    setQuoteTrace({ threadId: refItem.sourceThread, seq: refItem.sourceSeq, nonce: Date.now() })
  }
  return (
    <div className="mb-1.5 flex w-full max-w-[min(560px,calc(100vw-3rem))] flex-col gap-1.5" data-101-quote-cards>
      {refs.map((refItem, index) => (
        <QuotedRefCardItem
          key={`${refItem.sourceThread}-${refItem.sourceSeq}-${index}`}
          refItem={refItem}
          title={titleOf(refItem.sourceThread)}
          open={expanded.includes(index)}
          onToggle={() => toggle(index)}
          onTrace={() => trace(refItem)}
        />
      ))}
    </div>
  )
}

function ClawInboundMessageCard({ display, text }: { display: ClawUserPromptDisplay; text: string }): ReactElement {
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
      <div className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-6 text-ds-ink [overflow-wrap:anywhere]">{text}</div>
      {meta.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {meta.map((item) => (
            <span key={item} className="rounded-md border border-ds-border-muted bg-ds-subtle px-2 py-0.5 text-[11px] text-ds-muted">{item}</span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function UserMessageEditor({
  block,
  draft,
  busy,
  textareaRef,
  onChange,
  onCancel,
  onSubmit
}: {
  block: Extract<ChatBlock, { kind: 'user' }>
  draft: string
  busy: boolean
  textareaRef: RefObject<HTMLTextAreaElement | null>
  onChange: (value: string) => void
  onCancel: () => void
  onSubmit: () => Promise<void>
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="ds-user-message" data-message-anchor={block.id}>
      <UserAttachmentPreviews meta={block.meta} />
      <div className="ds-user-message-bubble min-w-0 border border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--ds-accent)_15%,transparent)]">
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => {
            onChange(e.target.value)
            const el = e.currentTarget
            el.style.height = 'auto'
            el.style.height = `${Math.min(el.scrollHeight, 360)}px`
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); onCancel() }
            else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void onSubmit() }
          }}
          rows={2}
          className="block w-full min-w-0 resize-none break-words bg-transparent text-[15px] font-medium leading-[1.58] text-ds-ink outline-none [overflow-wrap:anywhere]"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className="text-[12px] text-ds-faint">{t('rewindHint')}</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onCancel} className="rounded-md px-3 py-1 text-[13px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
              {t('rewindCancel')}
            </button>
            <button
              type="button"
              onClick={() => void onSubmit()}
              disabled={!draft.trim() || busy}
              className="rounded-md bg-accent px-3 py-1 text-[13px] font-medium text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('rewindResend')}
            </button>
          </div>
        </div>
      </div>
      <div className="mt-2 flex min-w-0 items-center justify-end"><ModelMetaTag label={block.modelLabel} /></div>
    </div>
  )
}

function UserMessageLocatorLinks({ block, quotedRefs }: { block: Extract<ChatBlock, { kind: 'user' }>; quotedRefs: QuotedRef[] }): ReactElement {
  const [materialError, setMaterialError] = useState('')
  const materialIds = [...new Set([block.text, ...quotedRefs.map((ref) => ref.text)].flatMap((v) => [...v.matchAll(/【材料定位:([0-9a-f-]{36})】/g)].map((m) => m[1])))]
  const selectionIds = [...new Set([...block.text.matchAll(/【选区:([0-9a-f-]{36})】/g)].map((m) => m[1]))]
  return (
    <>
      {materialIds.map((selectionId, index) => (
        <button key={selectionId} type="button" className="rounded border px-2 py-1" onClick={() => {
          const ok = useChatStore.getState().openApplicationPage('workspace-task-file', { selectionId })
          setMaterialError(ok ? '' : '材料定位入口未就绪')
        }}>核对并打开来源 {index + 1}</button>
      ))}
      {materialError && <span role="alert">{materialError}</span>}
      {selectionIds.map((refId, index) => (
        <button key={refId} type="button" className="rounded border px-2 py-1" onClick={() =>
          useChatStore.getState().openApplicationPage('workspace-quote', undefined, {
            id: crypto.randomUUID(), kind: 'quote', payload: { refId, messageId: block.id }
          })}>核对选区 {index + 1}</button>
      ))}
    </>
  )
}

function UserMessageFooter({
  modelLabel,
  displayText,
  canEdit,
  busy,
  onStartEdit
}: {
  modelLabel?: string
  displayText: string
  canEdit: boolean
  busy: boolean
  onStartEdit: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="mt-2 flex min-w-0 items-center justify-between gap-3 text-ds-faint opacity-90 transition group-hover:opacity-100">
      <ModelMetaTag label={modelLabel} className="flex-1 justify-start text-left" />
      <div className="flex items-center justify-end gap-3">
        <CopyFeedbackButton text={displayText} iconOnly />
        {canEdit ? (
          <button
            type="button"
            onClick={onStartEdit}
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
  )
}

export function UserMessageBubble({ block }: { block: Extract<ChatBlock, { kind: 'user' }> }): ReactElement {
  const busy = useChatStore((s) => s.busy)
  const route = useChatStore((s) => s.route)
  const rewindAndResend = useChatStore((s) => s.rewindAndResend)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(block.text)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const parsedClawPrompt = useMemo(() => {
    const parsed = parseClawUserPromptForDisplay(block.text)
    return !parsed.managed && !parsed.inbound && block.managedBy !== 'claw' && route !== 'claw' ? null : parsed
  }, [block.managedBy, block.text, route])
  const metaDisplayText = typeof block.meta?.displayText === 'string' && block.meta.displayText.trim() ? block.meta.displayText.trim() : null
  const displayText = metaDisplayText ?? parsedClawPrompt?.text ?? block.text
  const canEdit = !metaDisplayText
  const quotedRefs = useMemo(() => quotedRefsOf(block.meta), [block.meta])

  useEffect(() => {
    const el = editing ? textareaRef.current : null
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 360)}px`
  }, [editing])

  const submit = async (): Promise<void> => {
    const trimmed = draft.trim()
    if (!trimmed || busy) return
    setEditing(false)
    await rewindAndResend(block.id, trimmed)
  }

  if (editing) {
    return (
      <UserMessageEditor
        block={block} draft={draft} busy={busy} textareaRef={textareaRef}
        onChange={setDraft} onCancel={() => { setDraft(block.text); setEditing(false) }} onSubmit={submit}
      />
    )
  }

  return (
    <div className="ds-user-message group relative" data-message-anchor={block.id}>
      {quotedRefs.length > 0 ? <QuotedRefCards refs={quotedRefs} /> : null}
      <UserMessageLocatorLinks block={block} quotedRefs={quotedRefs} />
      <UserAttachmentPreviews meta={block.meta} />
      {route === 'claw' && parsedClawPrompt?.inbound === true ? (
        <ClawInboundMessageCard display={parsedClawPrompt} text={displayText} />
      ) : (
        <div className="ds-user-message-bubble min-w-0">
          <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-left">{displayText}</div>
          <RuntimeMetaChips meta={block.meta} align="right" hideAttachments />
        </div>
      )}
      <UserMessageFooter modelLabel={block.modelLabel} displayText={displayText} canEdit={canEdit} busy={busy} onStartEdit={() => { if (!busy && canEdit) { setDraft(displayText); setEditing(true) } }} />
    </div>
  )
}
