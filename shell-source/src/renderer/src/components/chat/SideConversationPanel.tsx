import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement
} from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import {
  ArrowDownToLine,
  ChevronDown,
  CornerDownLeft,
  Loader2,
  MessageCircleMore,
  Minus,
  MoreHorizontal,
  Plus,
  Trash2,
  Wrench,
  X
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useChatStore } from '../../store/chat-store'
import type { ChatBlock } from '../../agent/types'
import { MessageBubble } from './message-timeline-bubbles'

type Props = {
  className?: string
  rightOffset?: number
  /**
   * #151 U2：右栏 tab 内嵌形态（U1 容器）——去掉浮层定位/投影/最小化钮，
   * 撑满 tab 体；行为面（空白独立/上下文开关/转正/丢弃）零变化。
   */
  embedded?: boolean
}

type SideChatComposerProps = {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  busy?: boolean
  disabled?: boolean
  placeholder: string
}

function formatInheritedTime(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
    day: 'numeric'
  }).format(date)
}

function compactSideTitle(value: string): string {
  const trimmed = value.replace(/\s*·\s*side$/i, '').trim()
  const prefix = Array.from(trimmed || value.trim()).slice(0, 5).join('')
  return prefix || value
}

/** #151 U2：同父侧聊开启序号表（1..N，按 createdAt 升序）——dock 标签条与
 * 面板下拉共用同一序号源，防两处漂移。 */
export function sideOrdinalMap(
  sides: Array<{ threadId: string; parentThreadId: string | null; createdAt: string }>,
  parentThreadId: string | null
): Map<string, number> {
  const ordered = sides
    .filter((side) => side.parentThreadId === parentThreadId)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
  return new Map(ordered.map((side, index) => [side.threadId, index + 1]))
}

function overlayStyle(rightOffset = 24): CSSProperties {
  const offset = Math.max(12, Math.round(rightOffset))
  return {
    right: `min(${offset}px, calc(12px + max(0px, 100vw - 760px)))`
  }
}

/** #151 U2 连续办案场景：侧聊阅读位置跨 tab 切换保留（模块级表；tab 体卸载
 * 重挂后按会话恢复 scrollTop——同一会话不丢阅读位置）。 */
const sideScrollPositions = new Map<string, number>()

function SideChatComposer({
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
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.9} />
          ) : (
            <CornerDownLeft className="h-3.5 w-3.5" strokeWidth={1.9} />
          )}
        </button>
      </div>
    </div>
  )
}

function SideMessageBubble({ block }: { block: ChatBlock }): ReactElement | null {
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
    const streaming = block.id === 'live-assistant'
    return (
      <div className="ds-markdown ds-chat-answer min-w-0 max-w-full leading-5 text-ds-ink">
        {streaming ? (
          <span>{block.text}</span>
        ) : (
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
        )}
      </div>
    )
  }
  if (block.kind === 'reasoning') {
    return (
      <div className="rounded-[12px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_55%,transparent)] px-2.5 py-2 text-[12px] leading-5 text-ds-muted">
        <div className="ds-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
        </div>
      </div>
    )
  }
  if (block.kind === 'tool') {
    return (
      <div className="flex items-center gap-2 rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_70%,transparent)] px-3 py-1.5 text-[12px] text-ds-muted">
        <Wrench className="h-3 w-3 shrink-0" strokeWidth={1.9} />
        <span className="min-w-0 flex-1 truncate">
          {block.summary || block.toolKind || 'tool'}
        </span>
        {block.status === 'running' ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" strokeWidth={1.9} />
        ) : null}
      </div>
    )
  }
  if (block.kind === 'approval' || block.kind === 'compaction') {
    return (
      <div className="rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_60%,transparent)] px-3 py-1.5 text-[12px] text-ds-muted">
        {block.summary}
      </div>
    )
  }
  if (block.kind === 'user_input') {
    return (
      <div className="rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_60%,transparent)] px-3 py-1.5 text-[12px] text-ds-muted">
        {block.questions.map((q) => q.question).join(' · ') || 'user input'}
      </div>
    )
  }
  if (block.kind === 'system') {
    return (
      <div className="rounded-[12px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_55%,transparent)] px-3 py-2 text-[12px] text-ds-muted">
        {block.text}
      </div>
    )
  }
  return null
}

export function SideConversationPanel({
  className,
  rightOffset = 24,
  embedded = false
}: Props): ReactElement | null {
  const { t, i18n } = useTranslation('common')
  const [draftInput, setDraftInput] = useState('')
  const [background, setBackground] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const [minimized, setMinimized] = useState(false)
  const [switchMenuOpen, setSwitchMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const switchMenuRef = useRef<HTMLDivElement | null>(null)
  const moreMenuRef = useRef<HTMLDivElement | null>(null)
  const prevOpenRef = useRef(false)

  const sideData = useChatStore(
    useShallow((s) => ({
      sides: s.sideConversations,
      panel: s.sidePanel,
      parentThreadId: s.activeThreadId,
      threads: s.threads,
      runtimeConnection: s.runtimeConnection,
      spawnSideConversation: s.spawnSideConversation,
      sendSideMessage: s.sendSideMessage,
      recoverBackgroundSides: s.recoverBackgroundSides,
      refreshBackgroundSide: s.refreshBackgroundSide,
      interruptSide: s.interruptSide,
      setSideInput: s.setSideInput,
      selectSideConversation: s.selectSideConversation,
      setSidePanelOpen: s.setSidePanelOpen,
      setSideCarryContext: s.setSideCarryContext,
      openSideConversationDraft: s.openSideConversationDraft,
      discardSideConversation: s.discardSideConversation,
      promoteSideConversation: s.promoteSideConversation,
      stopComparisonLane: s.stopComparisonLane,
      adoptComparisonLane: s.adoptComparisonLane
    }))
  )

  const currentSides = useMemo(
    () =>
      Object.values(sideData.sides)
        .filter((side) => side.parentThreadId === sideData.parentThreadId)
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [sideData.parentThreadId, sideData.sides]
  )
  const sideIds = currentSides.map((side) => side.threadId)
  const activeId =
    sideData.panel.activeSideId && sideIds.includes(sideData.panel.activeSideId)
      ? sideData.panel.activeSideId
      : null
  const activeSide = activeId ? sideData.sides[activeId] : null
  const parentThread = sideData.parentThreadId
    ? sideData.threads.find((thread) => thread.id === sideData.parentThreadId) ?? null
    : null
  const runningCount = currentSides.reduce((count, side) => count + (side.busy ? 1 : 0), 0)
  const shouldRender = Boolean(sideData.parentThreadId && sideData.panel.open)
  const showDraft = shouldRender && !activeSide
  const rightStyle = overlayStyle(rightOffset)
  const activeBackground = Boolean(activeSide?.backgroundTurns?.some((turn) => turn.status === 'queued' || turn.status === 'running' || turn.status === 'waiting'))
  const waitingBackground = Boolean(activeSide?.backgroundTurns?.some((turn) => turn.status === 'waiting'))

  useEffect(() => {
    if (sideData.panel.open && sideData.parentThreadId && sideData.runtimeConnection === 'ready') {
      void sideData.recoverBackgroundSides?.(sideData.parentThreadId)
    }
  }, [sideData.panel.open, sideData.parentThreadId, sideData.recoverBackgroundSides, sideData.runtimeConnection])

  useEffect(() => {
    if (!shouldRender || !activeId || !activeBackground) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      await sideData.refreshBackgroundSide?.(activeId)
      if (!stopped) timer = setTimeout(() => void refresh(), 3000)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [shouldRender, activeId, activeBackground, sideData.refreshBackgroundSide])

  useEffect(() => {
    if (!shouldRender || !waitingBackground) return
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [shouldRender, waitingBackground])

  useEffect(() => {
    if (sideData.panel.open && !prevOpenRef.current) {
      setMinimized(false)
    }
    prevOpenRef.current = sideData.panel.open
  }, [sideData.panel.open])

  useEffect(() => {
    if (!shouldRender) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setSwitchMenuOpen(false)
        setMoreMenuOpen(false)
        // U2 内嵌形态：Esc 只收菜单/弹层，不关 tab（关闭走标签钮/快捷键）。
        if (embedded) return
        setMinimized(false)
        sideData.setSidePanelOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [shouldRender, sideData, embedded])

  useEffect(() => {
    if (!switchMenuOpen && !moreMenuOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (
        target instanceof Node &&
        (switchMenuRef.current?.contains(target) || moreMenuRef.current?.contains(target))
      ) {
        return
      }
      setSwitchMenuOpen(false)
      setMoreMenuOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [switchMenuOpen, moreMenuOpen])

  if (!shouldRender) return null

  const titleCount = sideIds.length > 0 ? ` · ${sideIds.length}` : ''
  const title = `${t('sidePanelTitle')}${titleCount}`
  const subtitle = parentThread
    ? t('sidePanelParentLabel', { title: parentThread.title })
    : t('sidePanelParentMissing')

  const closeWindow = (): void => {
    setMinimized(false)
    setSwitchMenuOpen(false)
    setMoreMenuOpen(false)
    sideData.setSidePanelOpen(false)
  }

  const openDraft = (): void => {
    setSwitchMenuOpen(false)
    setMoreMenuOpen(false)
    sideData.openSideConversationDraft()
  }

  const sendDraft = (): void => {
    const text = draftInput.trim()
    if (!text) return
    setDraftInput('')
    void sideData.spawnSideConversation(text, { background }).then((id) => { if (id) setBackground(false) })
  }

  const sendActiveSide = (): void => {
    if (!activeSide) return
    void sideData.sendSideMessage(activeSide.threadId, activeSide.input, background).then((sent) => { if (sent) setBackground(false) })
  }

  const discardActiveSide = (): void => {
    if (!activeSide) return
    setMoreMenuOpen(false)
    void sideData.discardSideConversation(activeSide.threadId)
  }

  const promoteActiveSide = (): void => {
    if (!activeSide) return
    setMoreMenuOpen(false)
    void sideData.promoteSideConversation(activeSide.threadId)
  }

  if (minimized && !embedded) {
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        className={`ds-side-chat-mini ds-no-drag fixed bottom-[112px] z-40 flex h-11 items-center gap-2 rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_94%,transparent)] px-3 text-ds-muted shadow-[0_16px_42px_rgba(15,23,42,0.18)] backdrop-blur-xl transition hover:bg-ds-card hover:text-ds-ink ${className ?? ''}`}
        style={rightStyle}
        aria-label={t('sidePanelExpand')}
        title={t('sidePanelExpand')}
      >
        <MessageCircleMore className="h-4 w-4" strokeWidth={1.85} />
        <span className="text-[12px] font-semibold">{Math.max(sideIds.length, 1)}</span>
        {runningCount > 0 ? (
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.18)]" />
        ) : null}
      </button>
    )
  }

  // #151 U2 同父多开序号：同一父会话按开启顺序 1..N（tab 标题「侧聊 N」；
  // 运行时分配会话 ID=threadId，renderer 不自造 sessionId）。序号源=sideOrdinalMap
  // （createdAt 序，与 dock 的 tab openedAt 序同向）。
  const ordinalByThreadId = sideOrdinalMap(currentSides, sideData.parentThreadId)
  const comparison = sideData.panel.comparison
  const comparisonLanes = useMemo(() => {
    if (!comparison) return []
    const laneSides = comparison.lanes
      .map((lane) => sideData.sides[lane.threadId])
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
    const laneOrdinals = sideOrdinalMap(laneSides, comparison.parentThreadId)
    return [...comparison.lanes].sort(
      (a, b) => (laneOrdinals.get(a.threadId) ?? 999) - (laneOrdinals.get(b.threadId) ?? 999)
    )
  }, [comparison, sideData.sides])

  if (comparison && comparisonLanes.length > 0) {
    return (
      <aside
        data-comparison-panel="true"
        className={`ds-side-chat ds-no-drag flex h-full min-h-0 w-full flex-col overflow-hidden bg-ds-main text-ds-ink ${className ?? ''}`}
        aria-label="多栏并答对照视图"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-ds-border-muted px-3 py-2">
          <span className="text-[13px] font-semibold">多栏并答对照（{comparisonLanes.length} 栏）</span>
          <button
            type="button"
            onClick={() => sideData.setSidePanelOpen(false)}
            className="rounded p-1 text-ds-faint hover:text-ds-ink"
            aria-label="关闭对照视图"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-auto p-2 md:grid-cols-2">
          {comparisonLanes.map((lane) => {
            const laneSide = sideData.sides[lane.threadId]
            const bodyText =
              laneSide?.liveAssistant ||
              laneSide?.blocks
                .filter((b) => b.kind === 'assistant')
                .map((b) => ('text' in b ? String(b.text ?? '') : ''))
                .join('\n') ||
              ''
            return (
              <section
                key={lane.threadId}
                data-comparison-lane={lane.threadId}
                className="flex flex-col rounded-lg border border-ds-border-muted bg-ds-card p-2.5"
              >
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
                    <button
                      type="button"
                      onClick={() => void sideData.stopComparisonLane(lane.threadId)}
                      className="rounded border border-ds-border px-2 py-0.5 text-[11px] text-ds-muted hover:text-ds-ink"
                    >
                      停止
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={!bodyText}
                    onClick={() => void sideData.adoptComparisonLane(lane.threadId)}
                    className="rounded bg-accent px-2 py-0.5 text-[11px] text-white disabled:opacity-50"
                  >
                    采纳
                  </button>
                </div>
              </section>
            )
          })}
        </div>
      </aside>
    )
  }

  return (
    <aside
      data-98-side-panel="true"
      className={
        embedded
          ? `ds-side-chat ds-no-drag flex h-full min-h-0 w-full flex-col overflow-hidden bg-ds-main text-ds-ink ${className ?? ''}`
          : `ds-side-chat ds-no-drag fixed bottom-[112px] z-40 flex max-h-[min(520px,calc(100vh-180px))] w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden rounded-[14px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_96%,transparent)] text-ds-ink shadow-[0_22px_64px_rgba(15,23,42,0.2)] backdrop-blur-xl dark:bg-[color-mix(in_srgb,var(--ds-surface-card)_96%,transparent)] dark:shadow-[0_24px_72px_rgba(0,0,0,0.46)] ${className ?? ''}`
      }
      style={embedded ? undefined : rightStyle}
      aria-label={t('sidePanelTitle')}
    >
      <header className="flex shrink-0 items-start gap-2 border-b border-ds-border-muted px-3 py-2.5">
        <MessageCircleMore className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.85} />
        <div ref={switchMenuRef} className="relative min-w-0 flex-1">
          <button
            type="button"
            onClick={() => sideIds.length > 0 && setSwitchMenuOpen((open) => !open)}
            className="flex max-w-full items-center gap-1 rounded-md text-left text-[13px] font-semibold text-ds-ink transition hover:text-accent disabled:hover:text-ds-ink"
            disabled={sideIds.length === 0}
            aria-expanded={switchMenuOpen}
            title={title}
          >
            <span className="min-w-0 truncate">{title}</span>
            {sideIds.length > 0 ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-ds-faint" strokeWidth={1.9} />
            ) : null}
          </button>
          <div className="truncate text-[11.5px] leading-4 text-ds-faint" title={subtitle}>
            {subtitle}
          </div>

          {switchMenuOpen ? (
            <div className="absolute left-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-[12px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_98%,transparent)] p-1 shadow-[0_18px_46px_rgba(15,23,42,0.18)] backdrop-blur-xl">
              {currentSides.map((side) => {
                const selected = side.threadId === activeSide?.threadId
                const sideOrdinal = ordinalByThreadId.get(side.threadId) ?? 1
                return (
                  <button
                    key={side.threadId}
                    type="button"
                    onClick={() => {
                      sideData.selectSideConversation(side.threadId)
                      setSwitchMenuOpen(false)
                    }}
                    className={`flex min-h-[34px] w-full items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition ${
                      selected ? 'bg-ds-hover text-ds-ink' : 'text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate" title={side.title}>
                      {t('sidePanelTabTitle', { ordinal: sideOrdinal })} · {compactSideTitle(side.title)}
                    </span>
                    {side.busy ? (
                      <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                    ) : null}
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={openDraft}
            className="flex h-7 w-7 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
            aria-label={t('sidePanelNew')}
            title={t('sidePanelNew')}
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
          {activeSide ? (
            <button
              type="button"
              onClick={discardActiveSide}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ds-faint transition hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-300"
              aria-label={t('sidePanelDiscardTitle')}
              title={t('sidePanelDiscardTitle')}
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
            </button>
          ) : null}
          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((open) => !open)}
              disabled={!activeSide}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink disabled:cursor-not-allowed disabled:opacity-35"
              aria-label={t('sidePanelMore')}
              title={t('sidePanelMore')}
              aria-expanded={moreMenuOpen}
            >
              <MoreHorizontal className="h-3.5 w-3.5" strokeWidth={1.9} />
            </button>
            {moreMenuOpen && activeSide ? (
              <div className="absolute right-0 top-full z-50 mt-2 w-44 overflow-hidden rounded-[12px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_98%,transparent)] p-1 text-[12.5px] shadow-[0_18px_46px_rgba(15,23,42,0.18)] backdrop-blur-xl">
                <button
                  type="button"
                  onClick={promoteActiveSide}
                  className="flex min-h-[32px] w-full items-center gap-2 rounded-lg px-2 text-left text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"
                >
                  <ArrowDownToLine className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span className="min-w-0 flex-1 truncate">{t('sidePanelPromote')}</span>
                </button>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setMinimized(true)}
            className={embedded ? 'hidden' : 'flex h-7 w-7 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink'}
            aria-label={t('sidePanelMinimize')}
            title={t('sidePanelMinimize')}
          >
            <Minus className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
          <button
            type="button"
            onClick={closeWindow}
            className="flex h-7 w-7 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
            aria-label={t('sidePanelHide')}
            title={t('sidePanelHide')}
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
        </div>
      </header>

      <div className="flex min-h-[190px] flex-1 flex-col overflow-hidden">
        <div
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
          data-u2-side-scroll={activeSide?.threadId ?? 'draft'}
          onScroll={(event) => {
            const key = activeSide?.threadId
            if (key) sideScrollPositions.set(key, event.currentTarget.scrollTop)
          }}
          ref={(node) => {
            // 重挂/切换会话时恢复该会话的阅读位置（仅内嵌 tab 形态需要）。
            if (!embedded || !node) return
            const key = activeSide?.threadId
            const saved = key ? sideScrollPositions.get(key) : undefined
            if (saved !== undefined && node.scrollTop !== saved) {
              node.scrollTop = saved
            }
          }}
        >
          {activeSide ? (
            <>
              {activeSide.inherited ? (
                <div className="text-[11.5px] leading-4 text-ds-faint">
                  {t('sidePanelInheritedAt', {
                    time: formatInheritedTime(activeSide.inheritedAt, i18n.language)
                  })}
                </div>
              ) : (
                <div className="text-[11.5px] leading-4 text-ds-faint">{t('sidePanelIndependent')}</div>
              )}
              {activeSide.blocks.length === 0 && !activeSide.liveAssistant && !activeSide.liveReasoning ? (
                <div className="flex min-h-[132px] flex-col items-center justify-center gap-2 text-center text-[12.5px] text-ds-faint">
                  <MessageCircleMore className="h-5 w-5 opacity-60" strokeWidth={1.7} />
                  <p>{t('sidePanelEmpty')}</p>
                </div>
              ) : null}
              {activeSide.backgroundTurns?.map((turn) => (
                <div key={turn.id} className="rounded-xl border border-ds-border px-3 py-2 text-[12px] text-ds-muted">
                  <div className="font-semibold text-ds-ink">{t('sideBackgroundTitle', { defaultValue: '后台回合' })}</div>
                  <div>
                    {t('sideBackground.' + turn.status, { defaultValue: {
                      queued: '排队中', running: '运行中', waiting: '等待审批', completed: '已完成', failed: '失败', aborted: '已取消'
                    }[turn.status] })}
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
              {activeSide.blocks.map((block) => (
                <div key={block.id} id={'side-message-' + block.id}>
                  {block.kind === 'approval' ? <MessageBubble block={block} /> : <SideMessageBubble block={block} />}
                </div>
              ))}
              {activeSide.liveReasoning ? (
                <SideMessageBubble
                  block={{
                    kind: 'reasoning',
                    id: `live-reasoning-${activeSide.lastSeq || Date.now()}`,
                    text: activeSide.liveReasoning
                  }}
                />
              ) : null}
              {activeSide.liveAssistant ? (
                <SideMessageBubble
                  block={{
                    kind: 'assistant',
                    id: 'live-assistant',
                    text: activeSide.liveAssistant
                  }}
                />
              ) : null}
              {activeSide.busy ? (
                <div className="flex items-center gap-2 text-[12px] text-ds-faint">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.9} />
                  <span>{t('sidePanelThinking')}</span>
                </div>
              ) : null}
              {activeSide.error ? (
                <div className="rounded-[12px] border border-red-300/70 bg-red-500/10 px-3 py-2 text-[12px] text-red-700 dark:border-red-800/60 dark:bg-red-950/35 dark:text-red-200">
                  {activeSide.error}
                </div>
              ) : null}
            </>
          ) : (
            <div className="flex min-h-[168px] flex-col items-center justify-center gap-2 text-center text-[12.5px] leading-5 text-ds-faint">
              <MessageCircleMore className="h-5 w-5 opacity-65" strokeWidth={1.7} />
              <p>{t('sidePanelDraftEmpty')}</p>
            </div>
          )}
        </div>

        <footer className="shrink-0 border-t border-ds-border-muted px-2.5 pb-2.5 pt-2">
          <label className="mb-2 flex items-center gap-2 text-[12px] text-ds-muted">
            <input type="checkbox" checked={background} disabled={activeSide?.busy} onChange={(event) => setBackground(event.target.checked)} />
            {t('sideBackgroundSend', { defaultValue: '在后台运行本回合' })}
          </label>
          {activeSide ? (
            <SideChatComposer
              value={activeSide.input}
              onChange={(value) => sideData.setSideInput(activeSide.threadId, value)}
              onSend={sendActiveSide}
              busy={activeSide.busy}
              disabled={sideData.runtimeConnection !== 'ready'}
              placeholder={t('sidePanelComposerPlaceholder')}
            />
          ) : (
            <>
              {/* #98 业主边界①：默认空白独立；开关只作用于下一条侧会话的 spawn 路 */}
              <button
                type="button"
                data-98-carry-context-toggle="true"
                onClick={() => sideData.setSideCarryContext(!sideData.panel.carryContext)}
                aria-pressed={sideData.panel.carryContext}
                title={t('sidePanelCarryContext')}
                className={`mb-1.5 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition ${
                  sideData.panel.carryContext
                    ? 'bg-[color-mix(in_srgb,var(--ds-accent)_12%,transparent)] text-accent'
                    : 'text-ds-faint hover:bg-ds-hover hover:text-ds-muted'
                }`}
              >
                <span
                  className={`relative h-3.5 w-6 shrink-0 rounded-full transition ${
                    sideData.panel.carryContext ? 'bg-accent' : 'bg-[color-mix(in_srgb,var(--ds-border-strong)_55%,transparent)]'
                  }`}
                  aria-hidden="true"
                >
                  <span
                    className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow transition-all ${
                      sideData.panel.carryContext ? 'left-3' : 'left-0.5'
                    }`}
                  />
                </span>
                <span className="min-w-0 flex-1 truncate">{t('sidePanelCarryContext')}</span>
              </button>
              <SideChatComposer
                value={draftInput}
                onChange={setDraftInput}
                onSend={sendDraft}
                disabled={sideData.runtimeConnection !== 'ready'}
                placeholder={t('sidePanelComposerPlaceholder')}
              />
            </>
          )}
        </footer>
      </div>
    </aside>
  )
}
