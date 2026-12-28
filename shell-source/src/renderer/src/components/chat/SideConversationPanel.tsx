import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Loader2, MessageCircleMore } from 'lucide-react'
import type { SideConversation } from '../../store/chat-store-types'
import { MessageBubble } from './message-timeline-bubbles'
import {
  formatInheritedTime,
  overlayStyle,
  SideBackgroundTurns,
  SideChatComposer,
  SideComparisonPanel,
  SideMessageBubble,
  SideMinimizedButton,
  sideScrollPositions
} from './scp-parts'
import { SidePanelHeader, useSidePanelController, type SidePanelController } from './scp-header'

export { sideOrdinalMap } from './scp-parts'

type Props = {
  className?: string
  rightOffset?: number
  embedded?: boolean
}

function SideActiveMessages({ activeSide, clock, locale, t }: { activeSide: SideConversation; clock: number; locale: string; t: TFunction<'common'> }): ReactElement {
  return (
    <>
      {activeSide.inherited ? (
        <div className="text-[11.5px] leading-4 text-ds-faint">
          {t('sidePanelInheritedAt', { time: formatInheritedTime(activeSide.inheritedAt, locale) })}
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
      {activeSide.backgroundTurns?.length ? <SideBackgroundTurns turns={activeSide.backgroundTurns} clock={clock} t={t} /> : null}
      {activeSide.blocks.map((block) => (
        <div key={block.id} id={'side-message-' + block.id}>
          {block.kind === 'approval' ? <MessageBubble block={block} /> : <SideMessageBubble block={block} />}
        </div>
      ))}
      {activeSide.liveReasoning ? (
        <SideMessageBubble block={{ kind: 'reasoning', id: `live-reasoning-${activeSide.lastSeq || Date.now()}`, text: activeSide.liveReasoning }} />
      ) : null}
      {activeSide.liveAssistant ? (
        <SideMessageBubble block={{ kind: 'assistant', id: 'live-assistant', text: activeSide.liveAssistant }} />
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
  )
}

function SidePanelFooter({ ctrl, t }: { ctrl: SidePanelController; t: TFunction<'common'> }): ReactElement {
  const { sideData, activeSide, background, setBackground, draftInput, setDraftInput } = ctrl
  const sendActiveSide = (): void => {
    if (!activeSide) return
    void sideData.sendSideMessage(activeSide.threadId, activeSide.input, background).then((sent) => { if (sent) setBackground(false) })
  }
  const sendDraft = (): void => {
    const text = draftInput.trim()
    if (!text) return
    setDraftInput('')
    void sideData.spawnSideConversation(text, { background }).then((id) => { if (id) setBackground(false) })
  }
  return (
    <footer className="shrink-0 border-t border-ds-border-muted px-2.5 pb-2.5 pt-2">
      <label className="mb-2 flex items-center gap-2 text-[12px] text-ds-muted">
        <input type="checkbox" checked={background} disabled={activeSide?.busy} onChange={(e) => setBackground(e.target.checked)} />
        {t('sideBackgroundSend', { defaultValue: '在后台运行本回合' })}
      </label>
      {activeSide ? (
        <SideChatComposer value={activeSide.input} onChange={(v) => sideData.setSideInput(activeSide.threadId, v)} onSend={sendActiveSide} busy={activeSide.busy} disabled={sideData.runtimeConnection !== 'ready'} placeholder={t('sidePanelComposerPlaceholder')} />
      ) : (
        <>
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
            <span className={`relative h-3.5 w-6 shrink-0 rounded-full transition ${sideData.panel.carryContext ? 'bg-accent' : 'bg-[color-mix(in_srgb,var(--ds-border-strong)_55%,transparent)]'}`} aria-hidden="true">
              <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow transition-all ${sideData.panel.carryContext ? 'left-3' : 'left-0.5'}`} />
            </span>
            <span className="min-w-0 flex-1 truncate">{t('sidePanelCarryContext')}</span>
          </button>
          <SideChatComposer value={draftInput} onChange={setDraftInput} onSend={sendDraft} disabled={sideData.runtimeConnection !== 'ready'} placeholder={t('sidePanelComposerPlaceholder')} />
        </>
      )}
    </footer>
  )
}

export function SideConversationPanel({ className, rightOffset = 24, embedded = false }: Props): ReactElement | null {
  const { t, i18n } = useTranslation('common')
  const ctrl = useSidePanelController(embedded)
  if (!ctrl.shouldRender) return null

  const { sideData, currentSides, comparisonLanes, activeSide } = ctrl
  const rightStyle = overlayStyle(rightOffset)
  if (ctrl.minimized && !embedded) {
    const runningCount = currentSides.reduce((count, side) => count + (side.busy ? 1 : 0), 0)
    return <SideMinimizedButton className={className} rightStyle={rightStyle} sideCount={currentSides.length} runningCount={runningCount} onExpand={() => ctrl.setMinimized(false)} t={t} />
  }
  if (sideData.panel.comparison && comparisonLanes.length > 0) {
    return (
      <SideComparisonPanel
        className={className}
        lanes={comparisonLanes}
        sides={sideData.sides}
        onClose={() => sideData.setSidePanelOpen(false)}
        onStopLane={(id) => void sideData.stopComparisonLane(id)}
        onAdoptLane={(id) => void sideData.adoptComparisonLane(id)}
      />
    )
  }

  const panelClass = embedded
    ? `ds-side-chat ds-no-drag flex h-full min-h-0 w-full flex-col overflow-hidden bg-ds-main text-ds-ink ${className ?? ''}`
    : `ds-side-chat ds-no-drag fixed bottom-[112px] z-40 flex max-h-[min(520px,calc(100vh-180px))] w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden rounded-[14px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_96%,transparent)] text-ds-ink shadow-[0_22px_64px_rgba(15,23,42,0.2)] backdrop-blur-xl dark:bg-[color-mix(in_srgb,var(--ds-surface-card)_96%,transparent)] dark:shadow-[0_24px_72px_rgba(0,0,0,0.46)] ${className ?? ''}`

  return (
    <aside data-98-side-panel="true" className={panelClass} style={embedded ? undefined : rightStyle} aria-label={t('sidePanelTitle')}>
      <SidePanelHeader ctrl={ctrl} embedded={embedded} t={t} />
      <div className="flex min-h-[190px] flex-1 flex-col overflow-hidden">
        <div
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
          data-u2-side-scroll={activeSide?.threadId ?? 'draft'}
          onScroll={(e) => { if (activeSide?.threadId) sideScrollPositions.set(activeSide.threadId, e.currentTarget.scrollTop) }}
          ref={(node) => {
            if (!embedded || !node || !activeSide?.threadId) return
            const saved = sideScrollPositions.get(activeSide.threadId)
            if (saved !== undefined && node.scrollTop !== saved) node.scrollTop = saved
          }}
        >
          {activeSide ? (
            <SideActiveMessages activeSide={activeSide} clock={ctrl.clock} locale={i18n.language} t={t} />
          ) : (
            <div className="flex min-h-[168px] flex-col items-center justify-center gap-2 text-center text-[12.5px] leading-5 text-ds-faint">
              <MessageCircleMore className="h-5 w-5 opacity-65" strokeWidth={1.7} />
              <p>{t('sidePanelDraftEmpty')}</p>
            </div>
          )}
        </div>
        <SidePanelFooter ctrl={ctrl} t={t} />
      </div>
    </aside>
  )
}
