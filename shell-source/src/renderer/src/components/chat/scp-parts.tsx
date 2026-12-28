import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react'
import { CornerDownLeft, Loader2, MessageCircleMore, Wrench, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { TFunction } from 'i18next'
import type { ChatBlock } from '../../agent/types'
import type { ComparisonLane, SideConversation } from '../../store/chat-store-types'

export type SideChatComposerProps = {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  busy?: boolean
  disabled?: boolean
  placeholder: string
}

export const sideScrollPositions = new Map<string, number>()

export function formatInheritedTime(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
    day: 'numeric'
  }).format(date)
}

export function compactSideTitle(value: string): string {
  const trimmed = value.replace(/\s*·\s*side$/i, '').trim()
  const prefix = Array.from(trimmed || value.trim()).slice(0, 5).join('')
  return prefix || value
}

export function sideOrdinalMap(
  sides: Array<{ threadId: string; parentThreadId: string | null; createdAt: string }>,
  parentThreadId: string | null
): Map<string, number> {
  const ordered = sides
    .filter((side) => side.parentThreadId === parentThreadId)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
  return new Map(ordered.map((side, index) => [side.threadId, index + 1]))
}

export function overlayStyle(rightOffset = 24): CSSProperties {
  const offset = Math.max(12, Math.round(rightOffset))
  return { right: `min(${offset}px, calc(12px + max(0px, 100vw - 760px)))` }
}

export function SideChatComposer({
  value,
  onChange,
  onSend,
  busy = false,
  disabled = false,
  placeholder
}: SideChatComposerProps): ReactElement {
  const sendDisabled = disabled || busy || value.trim().length === 0
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    if (!sendDisabled) onSend()
  }

  return (
    <div className="rounded-[10px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_80%,transparent)] px-2 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.42)] dark:bg-white/[0.045]">
      <div className="flex items-end gap-1.5">
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled || busy}
          rows={1}
          placeholder={placeholder}
          className="max-h-24 min-h-[30px] flex-1 resize-none bg-transparent px-1 py-1 text-[13px] leading-5 text-ds-ink outline-none placeholder:text-ds-faint disabled:cursor-not-allowed disabled:opacity-65"
        />
        <button
          type="button"
          onClick={onSend}
          disabled={sendDisabled}
          className="mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={placeholder}
          title={placeholder}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.9} /> : <CornerDownLeft className="h-3.5 w-3.5" strokeWidth={1.9} />}
        </button>
      </div>
    </div>
  )
}

export function SideMessageBubble({ block }: { block: ChatBlock }): ReactElement | null {
  if (block.kind === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[86%] rounded-[14px] bg-ds-card px-3 py-2 text-[13px] leading-5 text-ds-ink shadow-[0_6px_18px_rgba(15,23,42,0.06)]">
          <div className="ds-markdown whitespace-pre-wrap break-words">{block.text}</div>
        </div>
      </div>
    )
  }
  if (block.kind === 'assistant') {
    return (
      <div className="ds-markdown ds-chat-answer min-w-0 max-w-full leading-5 text-ds-ink">
        {block.id === 'live-assistant' ? <span>{block.text}</span> : <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>}
      </div>
    )
  }
  if (block.kind === 'reasoning') {
    return (
      <div className="rounded-[12px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_55%,transparent)] px-2.5 py-2 text-[12px] leading-5 text-ds-muted">
        <div className="ds-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown></div>
      </div>
    )
  }
  if (block.kind === 'tool') {
    return (
      <div className="flex items-center gap-2 rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_70%,transparent)] px-3 py-1.5 text-[12px] text-ds-muted">
        <Wrench className="h-3 w-3 shrink-0" strokeWidth={1.9} />
        <span className="min-w-0 flex-1 truncate">{block.summary || block.toolKind || 'tool'}</span>
        {block.status === 'running' ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" strokeWidth={1.9} /> : null}
      </div>
    )
  }
  if (block.kind === 'approval' || block.kind === 'compaction' || block.kind === 'user_input') {
    const label = block.kind === 'user_input' ? (block.questions.map((q) => q.question).join(' · ') || 'user input') : block.summary
    return <div className="rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_60%,transparent)] px-3 py-1.5 text-[12px] text-ds-muted">{label}</div>
  }
  if (block.kind === 'system') {
    return <div className="rounded-[12px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_55%,transparent)] px-3 py-2 text-[12px] text-ds-muted">{block.text}</div>
  }
  return null
}

const BG_STATUS_DEFAULTS: Record<string, string> = {
  queued: '排队中',
  running: '运行中',
  waiting: '等待审批',
  completed: '已完成',
  failed: '失败',
  aborted: '已取消'
}

export function SideBackgroundTurns({
  turns,
  clock,
  t
}: {
  turns: NonNullable<SideConversation['backgroundTurns']>
  clock: number
  t: TFunction<'common'>
}): ReactElement {
  return (
    <>
      {turns.map((turn) => (
        <div key={turn.id} className="rounded-xl border border-ds-border px-3 py-2 text-[12px] text-ds-muted">
          <div className="font-semibold text-ds-ink">{t('sideBackgroundTitle', { defaultValue: '后台回合' })}</div>
          <div>
            {t('sideBackground.' + turn.status, { defaultValue: BG_STATUS_DEFAULTS[turn.status] })}
            {turn.status === 'waiting' && turn.expiresAt !== undefined
              ? ' · ' + t('sideBackgroundApprovalTime', { defaultValue: '审批剩余 {{seconds}} 秒', seconds: Math.max(0, Math.ceil((turn.expiresAt - clock) / 1000)) })
              : ''}
          </div>
          {turn.assistantItemId ? (
            <a href={'#side-message-' + turn.assistantItemId} className="text-accent underline">
              {t('sideBackgroundResult', { defaultValue: '查看助手回复' })}
            </a>
          ) : null}
        </div>
      ))}
    </>
  )
}

export function SideMinimizedButton({
  className,
  rightStyle,
  sideCount,
  runningCount,
  onExpand,
  t
}: {
  className?: string
  rightStyle: CSSProperties
  sideCount: number
  runningCount: number
  onExpand: () => void
  t: TFunction<'common'>
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onExpand}
      className={`ds-side-chat-mini ds-no-drag fixed bottom-[112px] z-40 flex h-11 items-center gap-2 rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_94%,transparent)] px-3 text-ds-muted shadow-[0_16px_42px_rgba(15,23,42,0.18)] backdrop-blur-xl transition hover:bg-ds-card hover:text-ds-ink ${className ?? ''}`}
      style={rightStyle}
      aria-label={t('sidePanelExpand')}
      title={t('sidePanelExpand')}
    >
      <MessageCircleMore className="h-4 w-4" strokeWidth={1.85} />
      <span className="text-[12px] font-semibold">{Math.max(sideCount, 1)}</span>
      {runningCount > 0 ? <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.18)]" /> : null}
    </button>
  )
}

function ComparisonLaneCard({
  lane,
  laneSide,
  onStop,
  onAdopt
}: {
  lane: ComparisonLane
  laneSide: SideConversation | undefined
  onStop: () => void
  onAdopt: () => void
}): ReactElement {
  const bodyText =
    laneSide?.liveAssistant ||
    laneSide?.blocks
      .filter((b) => b.kind === 'assistant')
      .map((b) => ('text' in b ? String(b.text ?? '') : ''))
      .join('\n') ||
    ''
  return (
    <section data-comparison-lane={lane.threadId} className="flex flex-col rounded-lg border border-ds-border-muted bg-ds-card p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-ds-border-muted pb-1">
        <span className="truncate text-[12px] font-semibold">{lane.modelId}</span>
        <span className="text-[11px] text-ds-faint">{lane.status}</span>
      </div>
      <div className="min-h-[80px] flex-1 overflow-auto text-[12.5px] leading-5">
        {bodyText ? (
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{bodyText}</ReactMarkdown>
        ) : (
          <span className="text-ds-faint">{lane.status === 'streaming' ? '生成中…' : '暂无内容'}</span>
        )}
      </div>
      <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-ds-border-muted pt-1.5">
        {lane.status === 'streaming' ? (
          <button type="button" onClick={onStop} className="rounded border border-ds-border px-2 py-0.5 text-[11px] text-ds-muted hover:text-ds-ink">
            停止
          </button>
        ) : null}
        <button type="button" disabled={!bodyText} onClick={onAdopt} className="rounded bg-accent px-2 py-0.5 text-[11px] text-white disabled:opacity-50">
          采纳
        </button>
      </div>
    </section>
  )
}

export function SideComparisonPanel({
  className,
  lanes,
  sides,
  onClose,
  onStopLane,
  onAdoptLane
}: {
  className?: string
  lanes: ComparisonLane[]
  sides: Record<string, SideConversation>
  onClose: () => void
  onStopLane: (threadId: string) => void
  onAdoptLane: (threadId: string) => void
}): ReactElement {
  return (
    <aside
      data-comparison-panel="true"
      className={`ds-side-chat ds-no-drag flex h-full min-h-0 w-full flex-col overflow-hidden bg-ds-main text-ds-ink ${className ?? ''}`}
      aria-label="多栏并答对照视图"
    >
      <header className="flex shrink-0 items-center justify-between border-b border-ds-border-muted px-3 py-2">
        <span className="text-[13px] font-semibold">多栏并答对照（{lanes.length} 栏）</span>
        <button type="button" onClick={onClose} className="rounded p-1 text-ds-faint hover:text-ds-ink" aria-label="关闭对照视图">
          <X className="h-3.5 w-3.5" />
        </button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-auto p-2 md:grid-cols-2">
        {lanes.map((lane) => (
          <ComparisonLaneCard
            key={lane.threadId}
            lane={lane}
            laneSide={sides[lane.threadId]}
            onStop={() => onStopLane(lane.threadId)}
            onAdopt={() => onAdoptLane(lane.threadId)}
          />
        ))}
      </div>
    </aside>
  )
}
