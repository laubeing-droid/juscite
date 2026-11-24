import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, MessageSquareQuote, X } from 'lucide-react'
import type { ChatBlock } from '../../agent/types'
import { getProvider } from '../../agent/registry'
import { useChatStore } from '../../store/chat-store'
import {
  messageSeqMap,
  QUOTED_MAX_COMMENT_CHARS,
  QUOTED_MAX_REFS,
  QUOTED_MAX_TEXT_CHARS,
  type ComposerQuotedRef
} from '../../lib/quoted-refs'

type QuotedMessageDraft = {
  threadId: string
  seq: number
  text: string
  comment: string
}

/**
 * #101 会话引用批注 - composer 引用入口的选片对话框：
 * 左列=A05 会话列表（当前会话置顶，标题过滤），右列=所选会话的 user/assistant
 * 消息（seq=源会话 1-based 序位）。选消息→可改片段文本（预填全文）→行内批注→
 * 添加为 composer 引用芯片。探针锚：data-101-quote-*。
 */
export function QuotePickerDialog({
  open,
  onClose,
  onAdd,
  existingCount
}: {
  open: boolean
  onClose: () => void
  onAdd: (ref: ComposerQuotedRef) => void
  existingCount: number
}): ReactElement {
  const { t } = useTranslation('common')
  const threads = useChatStore((s) => s.threads)
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  const activeBlocks = useChatStore((s) => s.blocks)
  const [filter, setFilter] = useState('')
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null)
  const [selectedBlocks, setSelectedBlocks] = useState<ChatBlock[] | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [draft, setDraft] = useState<QuotedMessageDraft | null>(null)

  const candidates = useMemo(() => {
    const query = filter.trim().toLowerCase()
    return threads
      .filter((thread) => thread.relation !== 'side')
      .filter((thread) => !query || thread.title.toLowerCase().includes(query))
      .slice(0, 50)
  }, [threads, filter])

  // 打开时默认选当前会话，消息直接复用时间线 blocks（零重复拉取）。
  // 只在 open 翻转时重置——流式期间 blocks 高频变化不得清掉正在编辑的草稿。
  useEffect(() => {
    if (!open) return
    const state = useChatStore.getState()
    setSelectedThreadId(state.activeThreadId)
    setSelectedBlocks(state.blocks)
    setDraft(null)
    setDetailError(null)
  }, [open])

  const selectThread = async (threadId: string): Promise<void> => {
    setSelectedThreadId(threadId)
    setDraft(null)
    setDetailError(null)
    if (threadId === activeThreadId) {
      setSelectedBlocks(activeBlocks)
      return
    }
    setLoadingDetail(true)
    try {
      const detail = await getProvider().getThreadDetail(threadId)
      setSelectedBlocks(detail.blocks)
    } catch (error) {
      setSelectedBlocks([])
      setDetailError(error instanceof Error ? error.message : String(error))
    } finally {
      setLoadingDetail(false)
    }
  }

  const seqMap = useMemo(() => messageSeqMap(selectedBlocks ?? []), [selectedBlocks])
  const messages = useMemo(
    () =>
      (selectedBlocks ?? [])
        .filter((block) => block.kind === 'user' || block.kind === 'assistant')
        .map((block) => ({ block, seq: seqMap.get(block.id) ?? 0 })),
    [selectedBlocks, seqMap]
  )

  if (!open) return <></>

  const canAdd =
    draft !== null &&
    draft.text.trim().length > 0 &&
    draft.text.length <= QUOTED_MAX_TEXT_CHARS &&
    draft.comment.length <= QUOTED_MAX_COMMENT_CHARS &&
    existingCount < QUOTED_MAX_REFS

  const addDraft = (): void => {
    if (!draft || !canAdd || !selectedThreadId) return
    const sourceThread = threads.find((thread) => thread.id === selectedThreadId)
    onAdd({
      sourceThread: selectedThreadId,
      sourceSeq: draft.seq,
      text: draft.text.trim(),
      ...(draft.comment.trim() ? { comment: draft.comment.trim() } : {}),
      ...(sourceThread?.title?.trim() ? { sourceTitle: sourceThread.title.trim() } : {})
    })
    setDraft(null)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-6" data-101-quote-picker>
      <div className="ds-frosted flex h-[min(560px,calc(100vh-6rem))] w-full max-w-3xl flex-col overflow-hidden rounded-[24px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_96%,transparent)] shadow-[0_24px_64px_rgba(15,23,42,0.22)]">
        <div className="flex items-center gap-2 border-b border-ds-border-muted px-5 py-3.5">
          <MessageSquareQuote className="h-4 w-4 text-ds-muted" strokeWidth={1.9} />
          <span className="flex-1 text-[15px] font-semibold text-ds-ink">{t('quotePickerTitle')}</span>
          <span className="text-[12px] text-ds-faint">
            {t('quotePickerCount', { count: existingCount, max: QUOTED_MAX_REFS })}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
            aria-label={t('close')}
            title={t('close')}
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-64 shrink-0 flex-col border-r border-ds-border-muted">
            <div className="p-2.5">
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={t('quotePickerSearch')}
                data-101-quote-search
                className="h-8 w-full rounded-lg border border-ds-border-muted bg-transparent px-2.5 text-[13px] text-ds-ink outline-none placeholder:text-ds-faint focus:border-ds-border"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {candidates.map((thread) => (
                <button
                  key={thread.id}
                  type="button"
                  data-101-quote-thread
                  data-thread-id={thread.id}
                  onClick={() => void selectThread(thread.id)}
                  className={`mb-0.5 flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left transition ${
                    selectedThreadId === thread.id
                      ? 'bg-ds-hover text-ds-ink'
                      : 'text-ds-muted hover:bg-ds-hover/60 hover:text-ds-ink'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{thread.title}</span>
                  {thread.id === activeThreadId ? (
                    <span className="shrink-0 rounded-md bg-ds-hover px-1.5 py-0 text-[10px] font-semibold text-ds-muted">
                      {t('quotePickerCurrentTag')}
                    </span>
                  ) : null}
                </button>
              ))}
              {candidates.length === 0 ? (
                <div className="px-2.5 py-3 text-[12px] text-ds-faint">{t('quotePickerNoThreads')}</div>
              ) : null}
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
              {loadingDetail ? (
                <div className="flex items-center gap-2 px-1 py-3 text-[13px] text-ds-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                  {t('quotePickerLoading')}
                </div>
              ) : detailError ? (
                <div className="px-1 py-3 text-[12.5px] text-red-600 dark:text-red-300">{detailError}</div>
              ) : messages.length === 0 ? (
                <div className="px-1 py-3 text-[12.5px] text-ds-faint">{t('quotePickerNoMessages')}</div>
              ) : (
                messages.map(({ block, seq }) => {
                  const selected = draft?.threadId === selectedThreadId && draft?.seq === seq
                  return (
                    <button
                      key={block.id}
                      type="button"
                      data-101-quote-message
                      data-seq={seq}
                      onClick={() =>
                        setDraft({
                          threadId: selectedThreadId ?? '',
                          seq,
                          text: block.text,
                          comment: ''
                        })
                      }
                      className={`mb-1 flex w-full items-start gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition ${
                        selected ? 'bg-ds-hover ring-1 ring-ds-border' : 'hover:bg-ds-hover/60'
                      }`}
                    >
                      <span className="mt-0.5 shrink-0 rounded-md border border-ds-border-muted px-1.5 py-0 text-[10.5px] font-semibold text-ds-faint">
                        #{seq}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-ds-faint">
                          {block.kind === 'user' ? t('quotePickerUserTag') : t('quotePickerAssistantTag')}
                        </span>
                        <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-[13px] leading-5 text-ds-muted">
                          {block.text}
                        </span>
                      </span>
                    </button>
                  )
                })
              )}
            </div>
            {draft ? (
              <div className="shrink-0 border-t border-ds-border-muted px-4 py-3">
                <label className="block text-[11.5px] font-semibold text-ds-muted" htmlFor="quote-fragment-text">
                  {t('quoteFragmentLabel')}
                </label>
                <textarea
                  id="quote-fragment-text"
                  value={draft.text}
                  maxLength={QUOTED_MAX_TEXT_CHARS}
                  onChange={(event) => setDraft({ ...draft, text: event.target.value })}
                  rows={3}
                  data-101-quote-text
                  className="mt-1 block w-full resize-none rounded-[10px] border border-ds-border-muted bg-transparent px-2.5 py-2 text-[13px] leading-5 text-ds-ink outline-none focus:border-ds-border"
                />
                <label className="mt-2 block text-[11.5px] font-semibold text-ds-muted" htmlFor="quote-fragment-comment">
                  {t('quoteCommentLabel')}
                </label>
                <input
                  id="quote-fragment-comment"
                  value={draft.comment}
                  maxLength={QUOTED_MAX_COMMENT_CHARS}
                  onChange={(event) => setDraft({ ...draft, comment: event.target.value })}
                  placeholder={t('quoteCommentPlaceholder')}
                  data-101-quote-comment
                  className="mt-1 h-8 w-full rounded-[10px] border border-ds-border-muted bg-transparent px-2.5 text-[13px] text-ds-ink outline-none placeholder:text-ds-faint focus:border-ds-border"
                />
                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft(null)}
                    className="rounded-md px-3 py-1.5 text-[12.5px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
                  >
                    {t('quoteCancelDraft')}
                  </button>
                  <button
                    type="button"
                    disabled={!canAdd}
                    onClick={addDraft}
                    data-101-quote-add
                    className="rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t('quoteAddChip')}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
