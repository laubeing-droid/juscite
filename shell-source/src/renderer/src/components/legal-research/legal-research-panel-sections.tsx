import type { MouseEvent, ReactElement, RefObject } from 'react'
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { BrainCircuit, CheckCircle2, CircleAlert, FilePenLine, FileText, MessageSquareText, Scale, Search, Square } from 'lucide-react'
import { AssistantMarkdown } from '../chat/AssistantMarkdown'
import { ThinkingOrbStatus } from '../chat/ThinkingOrbStatus'
import { orbStateForResearchLive, orbStateForResearchPhase, orbStateForResearchText } from './legal-research-orb'
import type { ResearchRecord, ResearchUpdate } from './useLegalResearch'
import { resolveLegalResearchMarkdown } from './legal-research-markdown'
import { extractStageNumber, formatResearchPlanIndex } from './legal-research-plan'
import { SlotOutlet } from '../../slots/SlotOutlet'

const StableAssistantMarkdown = memo(AssistantMarkdown)

export function scrollLegalResearchToLatest(el: HTMLDivElement | null): void {
  if (el) el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
}

export function nextSmoothResearchScrollTop(current: number, target: number, elapsedMs = 1000 / 60): number {
  const distance = target - current
  if (Math.abs(distance) <= 0.75) return target
  return current + distance * (1 - Math.exp(-Math.max(1, Math.min(elapsedMs, 50)) / 90))
}

export function shouldFollowLatestResearchContent(el: Pick<HTMLDivElement, 'clientHeight' | 'scrollHeight' | 'scrollTop'>, threshold = 12): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold
}

export function useResearchSmoothScroll(activeRecordId: string | undefined) {
  const scrollRef = useRef<HTMLDivElement>(null), scrollContentRef = useRef<HTMLDivElement>(null)
  const followRef = useRef(true), frameRef = useRef<number | null>(null), targetRef = useRef(0)
  const lastFrameRef = useRef<number | null>(null), autoRef = useRef(false), pointerRef = useRef(false)

  const cancel = useCallback(() => {
    if (frameRef.current !== null) { window.cancelAnimationFrame(frameRef.current); frameRef.current = null }
    lastFrameRef.current = null; autoRef.current = false
  }, [])
  const refreshTarget = useCallback(() => {
    const el = scrollRef.current; if (el) targetRef.current = Math.max(0, el.scrollHeight - el.clientHeight)
  }, [])
  const startFollow = useCallback(() => {
    refreshTarget()
    const el = scrollRef.current
    if (frameRef.current !== null || !followRef.current || !el) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { scrollLegalResearchToLatest(el); refreshTarget(); return }
    autoRef.current = true
    const step = (ts: number): void => {
      const cur = scrollRef.current
      if (!cur || !followRef.current) { cancel(); return }
      const prev = lastFrameRef.current ?? ts - 1000 / 60; lastFrameRef.current = ts
      const next = nextSmoothResearchScrollTop(cur.scrollTop, targetRef.current, ts - prev)
      cur.scrollTop = next
      if (next === targetRef.current) { cancel(); return }
      frameRef.current = window.requestAnimationFrame(step)
    }
    frameRef.current = window.requestAnimationFrame(step)
  }, [cancel, refreshTarget])

  useLayoutEffect(() => { cancel(); followRef.current = true; scrollLegalResearchToLatest(scrollRef.current); refreshTarget() }, [activeRecordId, cancel, refreshTarget])
  useEffect(() => {
    const vp = scrollRef.current, ct = scrollContentRef.current
    if (!vp || !ct || typeof ResizeObserver === 'undefined') return
    const obs = new ResizeObserver(() => { refreshTarget(); if (followRef.current) startFollow() })
    obs.observe(vp); obs.observe(ct); return () => obs.disconnect()
  }, [activeRecordId, refreshTarget, startFollow])
  useEffect(() => cancel, [cancel])

  return {
    scrollRef, scrollContentRef,
    onScroll: useCallback(() => {
      const el = scrollRef.current; if (!el || (autoRef.current && !pointerRef.current)) return
      if (pointerRef.current) cancel()
      followRef.current = shouldFollowLatestResearchContent(el)
      if (followRef.current) { refreshTarget(); startFollow() }
    }, [cancel, refreshTarget, startFollow]),
    onWheel: useCallback((e: React.WheelEvent<HTMLDivElement>) => { if (e.deltaY < 0) { cancel(); followRef.current = false } }, [cancel]),
    onPointerDown: useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      const el = scrollRef.current; if (!el) return
      pointerRef.current = e.pointerType === 'touch' || e.clientX >= el.getBoundingClientRect().right - Math.max(0, el.offsetWidth - el.clientWidth) - 4
    }, []),
    onPointerEnd: useCallback(() => { pointerRef.current = false }, [])
  }
}

function handleExternalOpen(event: MouseEvent<HTMLAnchorElement>): void {
  const href = event.currentTarget.getAttribute('href')
  if (!href || typeof window.dsGui?.openExternal !== 'function') return
  event.preventDefault(); void window.dsGui.openExternal(href).catch(() => undefined)
}

export function LegalResearchHeader({ inputRef, query, isResearching, legalSourcesMissingToken, onQueryChange, onComposition, onKeyDown, onStart, onStop }: {
  inputRef: RefObject<HTMLInputElement | null>; query: string; isResearching: boolean; legalSourcesMissingToken: boolean
  onQueryChange: (v: string) => void; onComposition: (v: boolean) => void
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void; onStart: () => void; onStop: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <header className="shrink-0 border-b border-[var(--ds-border)] px-6 py-5">
      <div className="mx-auto max-w-5xl">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-[var(--ds-border)] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)] shadow-sm"><Scale className="h-5 w-5" strokeWidth={1.75} /></span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-[var(--ds-ink)]">{t('legalResearch')}</h2>
            <p className="mt-0.5 text-[12px] text-[var(--ds-faint)]">{t('legalResearchSubtitle')}</p>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-card-soft)] p-1.5 shadow-sm">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ds-faint)]" strokeWidth={1.75} />
            <input ref={inputRef} type="text" value={query} onChange={(e) => onQueryChange(e.target.value)} onCompositionStart={() => onComposition(true)} onCompositionEnd={() => onComposition(false)} onKeyDown={onKeyDown} placeholder={t('legalResearchPlaceholder')} disabled={isResearching} className="h-10 w-full rounded-[12px] border border-transparent bg-transparent pl-9 pr-3 text-[14px] text-[var(--ds-ink)] outline-none transition focus:border-[var(--ds-border-strong)] focus:bg-[var(--ds-card-strong)] focus-visible:ring-1 focus-visible:ring-[var(--ds-accent)]/25 disabled:opacity-60" />
          </div>
          {isResearching ? (
            <button type="button" onClick={onStop} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-[12px] border border-[var(--ds-border)] bg-[var(--ds-card-strong)] px-4 text-[13px] font-medium text-[var(--ds-ink)] shadow-sm transition hover:bg-[var(--ds-sidebar-row-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]/30">
              <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.75} />{t('legalResearchStop')}
            </button>
          ) : (
            <button type="button" onClick={onStart} disabled={!query.trim()} className="inline-flex h-10 shrink-0 items-center justify-center rounded-[12px] border border-[var(--ds-accent)]/20 bg-[var(--ds-accent)] px-5 text-[13px] font-semibold text-white shadow-sm transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]/30 disabled:cursor-not-allowed disabled:opacity-45">
              {t('legalResearchStart')}
            </button>
          )}
        </div>
        <p className="mt-2 px-1 text-[11px] text-[var(--ds-faint)]">{t('legalResearchHint')}</p>
        {legalSourcesMissingToken ? (
          <div className="mt-2 flex items-start gap-1.5 rounded-[12px] border border-[var(--ds-accent)]/20 bg-[var(--ds-accent)]/[0.06] px-3 py-2 text-[11px] leading-4 text-[var(--ds-muted)]">
            <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ds-accent)]" strokeWidth={1.75} />
            <span>{t('legalResearchTokenTip')}<a href="https://mcp.pkulaw.com/console/apps" target="_blank" rel="noopener noreferrer" onClick={handleExternalOpen} className="ml-1 text-[var(--ds-accent)] underline hover:opacity-80">{t('legalResearchTokenTipConfigure')}</a></span>
          </div>
        ) : null}
      </div>
    </header>
  )
}

export function LegalResearchActionToolbar({ activeRecord, exportNotice, onEdit }: {
  activeRecord: ResearchRecord; exportNotice: { tone: 'success' | 'error'; text: string } | null; onEdit: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="shrink-0 border-b border-[var(--ds-border)] px-6 py-2.5">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
        <div className={`min-w-0 truncate text-[11px] ${exportNotice?.tone === 'error' ? 'text-[var(--ds-danger)]' : 'text-[var(--ds-faint)]'}`} title={exportNotice?.text}>{exportNotice?.text ?? ''}</div>
        <div data-control-hover-root className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={onEdit} disabled={activeRecord.status === 'running'} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[12px] border border-[var(--ds-border)] bg-[var(--ds-card-soft)] px-3 text-[12px] font-medium text-[var(--ds-ink)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-accent)]/30 disabled:cursor-not-allowed disabled:opacity-45">
            <FilePenLine className="h-3.5 w-3.5" strokeWidth={1.75} />{t('legalResearchEditReport')}
          </button>
          <SlotOutlet slot="legal-research.result.actions" ownerProps={{ reportKind: 'legal-research', recordId: activeRecord.id, title: activeRecord.query, markdown: resolveLegalResearchMarkdown(activeRecord), reportRevision: activeRecord.reportRevision ?? activeRecord.updatedAt ?? 0, recordStatus: activeRecord.status, threadId: activeRecord.threadId, turnId: activeRecord.turnId ?? null }} />
        </div>
      </div>
    </div>
  )
}

export function LegalResearchQuestionCard({ activeRecord, runningSince, currentTool }: {
  activeRecord: ResearchRecord; runningSince: number; currentTool: string
}): ReactElement {
  const { t } = useTranslation('common')
  const secs = Math.max(0, Math.floor(runningSince / 1000))
  const dur = secs < 60 ? `${secs}s` : secs < 3600 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`
  const badgeCls = activeRecord.status === 'running' ? 'border-[var(--ds-accent)]/20 bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]'
    : activeRecord.status === 'done' ? 'border-[var(--ds-success)]/20 bg-[var(--ds-success-soft)] text-[var(--ds-success)]'
      : 'border-[var(--ds-danger)]/20 bg-[var(--ds-danger-soft)] text-[var(--ds-danger)]'
  return (
    <>
      <section className="rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-card-soft)] px-5 py-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[var(--ds-faint)]">{t('legalResearchQuestion')}</p>
            <h3 className="mt-1 text-[16px] font-medium leading-6 text-[var(--ds-ink)]">{activeRecord.query}</h3>
          </div>
          <span className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium ${badgeCls}`}>
            {activeRecord.status === 'running' ? <ThinkingOrbStatus state={orbStateForResearchPhase(activeRecord)} size={20} /> : activeRecord.status === 'done' ? <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.9} /> : <CircleAlert className="h-3.5 w-3.5" strokeWidth={1.9} />}
            {activeRecord.status === 'running' ? t('legalResearchInProgress') : activeRecord.status === 'done' ? t('legalResearchStepDone') : t('legalResearchStepError')}
          </span>
        </div>
        <p className="mt-2 text-[11px] text-[var(--ds-faint)]">{activeRecord.timestamp}</p>
      </section>
      {activeRecord.status === 'running' ? (
        <div className="legal-research-live-strip sticky top-0 z-10 overflow-hidden rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-card-strong)] px-4 py-3 shadow-sm">
          <div className="relative z-[1] flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ds-muted)]">
            <span className="flex items-center gap-2 font-medium text-[var(--ds-ink)]"><ThinkingOrbStatus state={orbStateForResearchLive(activeRecord)} size={20} /><span className="ds-shiny-text">{t('legalResearchLiveStatus')}</span></span>
            <span>{t('legalResearchLastUpdate', { time: dur })}</span>
            {currentTool ? (
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate rounded-full border border-[var(--ds-accent)]/20 bg-[var(--ds-accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ds-accent)]">
                <span aria-hidden className="legal-research-stream-caret" /><span className="truncate">{t('legalResearchCurrentTool', { tool: currentTool })}</span>
              </span>
            ) : <span className="min-w-0 truncate text-[var(--ds-faint)]">{t('legalResearchWaitingForUpdate')}</span>}
          </div>
        </div>
      ) : null}
    </>
  )
}

export function LegalResearchPlanCard({ planItems, streaming }: { planItems: string[]; streaming: boolean }): ReactElement {
  const { t } = useTranslation('common')
  return (
    <section className="overflow-hidden rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-card-soft)] shadow-sm" aria-live="polite" aria-busy={streaming}>
      <div className="flex items-center justify-between gap-4 border-b border-[var(--ds-border-muted)] px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]"><BrainCircuit className="h-4 w-4" strokeWidth={1.75} /></span>
          <div className="min-w-0"><h3 className="text-[13px] font-semibold text-[var(--ds-ink)]">{t('legalResearchReasoning')}</h3><p className="mt-0.5 text-[11px] text-[var(--ds-faint)]">{t('legalResearchPlanHint')}</p></div>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-medium ${streaming ? 'bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]' : 'bg-[var(--ds-success-soft)] text-[var(--ds-success)]'}`}>
          {streaming ? <ThinkingOrbStatus state="solving" size={20} /> : <CheckCircle2 className="h-3 w-3" strokeWidth={1.9} />}
          {streaming ? t('legalResearchPlanStreaming') : t('legalResearchPlanReady')}
        </span>
      </div>
      <div className="px-4 py-2.5">
        {planItems.length > 0 ? (
          <div className="divide-y divide-[var(--ds-border-muted)]">
            {planItems.map((item, idx) => {
              const isStreamingItem = streaming && idx === planItems.length - 1
              return (
                <div key={formatResearchPlanIndex(idx)} className="flex items-start gap-3 py-3 first:pt-2 last:pb-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] border border-[var(--ds-accent)]/15 bg-[var(--ds-accent-soft)] text-[10px] font-semibold tabular-nums text-[var(--ds-accent)]">{formatResearchPlanIndex(idx)}</span>
                  <div className="min-w-0 flex-1 pt-0.5 text-[13px] leading-6 text-[var(--ds-muted)] [overflow-wrap:anywhere]">
                    <StableAssistantMarkdown text={item} streaming={isStreamingItem} />
                    {isStreamingItem ? <span aria-hidden className="legal-research-stream-caret ml-0.5" /> : null}
                  </div>
                </div>
              )
            })}
          </div>
        ) : <div className="flex items-center gap-2 py-2 text-[12px] text-[var(--ds-faint)]"><ThinkingOrbStatus state="solving" size={20} /><span>{t('legalResearchReasoningProcessing')}</span></div>}
      </div>
    </section>
  )
}

export function LegalResearchUpdatesAndReport({ activeRecord, updates, hasActiveReport, resolvedReport }: {
  activeRecord: ResearchRecord; updates: ResearchUpdate[]; hasActiveReport: boolean; resolvedReport: string
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <>
      {updates.length > 0 ? (
        <section className="overflow-hidden rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-card-soft)] shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--ds-border-muted)] px-4 py-3">
            <div className="flex items-center gap-2"><MessageSquareText className="h-4 w-4 text-[var(--ds-muted)]" strokeWidth={1.75} /><h3 className="text-[13px] font-semibold text-[var(--ds-ink)]">{t('legalResearchUpdatesTitle')}</h3></div>
            <span className="text-[11px] text-[var(--ds-faint)]">{t('legalResearchUpdateCount', { count: updates.length })}</span>
          </div>
          <div className="divide-y divide-[var(--ds-border-muted)]">
            {updates.map((update, idx) => {
              const isCurrent = activeRecord.status === 'running' && update.completed !== true
              const stageNum = extractStageNumber(update.text) ?? idx + 1
              return (
                <div key={update.id} className="legal-research-step flex gap-3 px-4 py-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--ds-border)] bg-[var(--ds-card-strong)] text-[11px] font-semibold text-[var(--ds-muted)]">{stageNum}</span>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <span className="text-[11px] font-medium text-[var(--ds-faint)]">{t('legalResearchUpdatesTitle')} {stageNum}</span>
                      {isCurrent ? <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--ds-accent)]"><ThinkingOrbStatus state={orbStateForResearchText(update.text)} size={20} />{t('legalResearchUpdateStreaming')}</span> : <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--ds-success)]" />}
                    </div>
                    <div className="ds-markdown max-w-none text-[13px] leading-6 text-[var(--ds-muted)] [overflow-wrap:anywhere]">
                      <StableAssistantMarkdown text={update.text} streaming={isCurrent} />
                      {isCurrent ? <span aria-hidden className="legal-research-stream-caret" /> : null}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}
      {hasActiveReport ? (
        <section className="legal-research-report overflow-hidden rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-card-soft)] shadow-sm" aria-live="polite">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--ds-border-muted)] px-4 py-3">
            <div className="flex items-center gap-2"><FileText className="h-4 w-4 text-[var(--ds-muted)]" strokeWidth={1.75} /><h3 className="text-[13px] font-semibold text-[var(--ds-ink)]">{t('legalResearchSummaryTitle')}</h3></div>
            {activeRecord.status === 'running' ? <ThinkingOrbStatus state="composing" size={20} /> : <CheckCircle2 className="h-4 w-4 text-[var(--ds-success)]" strokeWidth={1.75} />}
          </div>
          <div className="px-5 py-4">
            {resolvedReport ? (
              <div className="ds-markdown ds-chat-answer max-w-none text-[15px] leading-relaxed text-[var(--ds-ink)] [overflow-wrap:anywhere]">
                <StableAssistantMarkdown key={`${activeRecord.id}:${activeRecord.reportRevision ?? 'generated'}`} text={resolvedReport} streaming={activeRecord.status === 'running'} />
              </div>
            ) : (
              <div className="flex items-center gap-3 py-2" aria-label={t('legalResearchReportDrafting')}>
                <ThinkingOrbStatus state="composing" size={20} /><div className="legal-research-stream-placeholder flex-1"><span /><span /><span /></div>
              </div>
            )}
          </div>
        </section>
      ) : null}
    </>
  )
}
