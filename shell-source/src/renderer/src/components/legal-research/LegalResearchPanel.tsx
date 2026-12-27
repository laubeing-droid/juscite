import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, Scale } from 'lucide-react'
import type { ReturnUseLegalResearch } from './useLegalResearch'
import { preprocessLegalResearchSummary, resolveLegalResearchMarkdown } from './legal-research-markdown'
import { shouldStartLegalResearchFromKeyboard } from './legal-research-keyboard'
import { extractResearchPlanItems } from './legal-research-plan'
import { MarkdownEditorDialog } from '../MarkdownEditorDialog'
import {
  LegalResearchActionToolbar, LegalResearchHeader, LegalResearchPlanCard,
  LegalResearchQuestionCard, LegalResearchUpdatesAndReport,
  nextSmoothResearchScrollTop, scrollLegalResearchToLatest,
  shouldFollowLatestResearchContent, useResearchSmoothScroll
} from './legal-research-panel-sections'

export { nextSmoothResearchScrollTop, scrollLegalResearchToLatest, shouldFollowLatestResearchContent }

export type LegalResearchPanelProps = { legalResearch: ReturnUseLegalResearch }

const LEGAL_SOURCE_SERVER_ID_PREFIXES = ['pkulaw', 'yuandian']

export function hasAnyLegalSourceToken(configContent: string): boolean {
  try {
    const parsed = JSON.parse(configContent) as {
      servers?: Record<string, { headers?: Record<string, string> }>
      capabilities?: { mcp?: { servers?: Record<string, { headers?: Record<string, string> }> } }
    }
    const servers = (typeof parsed === 'object' && parsed !== null && parsed.servers ? parsed.servers : parsed.capabilities?.mcp?.servers) ?? {}
    return LEGAL_SOURCE_SERVER_ID_PREFIXES.some((prefix) =>
      Object.entries(servers).filter(([id]) => id.startsWith(prefix)).some(([, srv]) => {
        const auth = Object.entries(srv?.headers ?? {}).find(([k]) => k.toLowerCase() === 'authorization')?.[1]
        return typeof auth === 'string' && auth.trim().length > 0
      })
    )
  } catch { return true }
}

function useLegalResearchPanelEffects(activeRecordId: string | undefined, activeStatus: string | undefined, isResearching: boolean) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [clockNow, setClockNow] = useState(Date.now())
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null)
  const [legalSourcesMissingToken, setLegalSourcesMissingToken] = useState(false)

  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => {
    let cancelled = false
    if (typeof window.dsGui?.getDeepseekConfigFile !== 'function') return
    void window.dsGui.getDeepseekConfigFile().then((file) => {
      if (!cancelled && file?.content) setLegalSourcesMissingToken(!hasAnyLegalSourceToken(file.content))
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!isResearching || activeStatus !== 'running') return
    setClockNow(Date.now())
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeRecordId, activeStatus, isResearching])
  useEffect(() => { setEditingRecordId(null) }, [activeRecordId])

  return { inputRef, clockNow, editingRecordId, setEditingRecordId, legalSourcesMissingToken }
}

export function LegalResearchPanel({ legalResearch }: LegalResearchPanelProps): ReactElement {
  const { t } = useTranslation('common')
  const { activeRecord, isResearching, runResearch, stopResearch, saveEditedSummary } = legalResearch
  const [query, setQuery] = useState('')
  const composingRef = useRef(false)
  const [exportNotice, setExportNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const fx = useLegalResearchPanelEffects(activeRecord?.id, activeRecord?.status, isResearching)
  const scroll = useResearchSmoothScroll(activeRecord?.id)

  const handleStart = useCallback(() => { if (!query.trim() || isResearching) return; void runResearch(query.trim()); setQuery('') }, [query, isResearching, runResearch])
  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!shouldStartLegalResearchFromKeyboard({ key: e.key, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }, composingRef.current)) return
    e.preventDefault(); handleStart()
  }, [handleStart])
  const handleSaveEditedReport = useCallback((markdown: string) => {
    if (!activeRecord || fx.editingRecordId !== activeRecord.id) return
    saveEditedSummary(activeRecord.id, markdown); fx.setEditingRecordId(null); setExportNotice({ tone: 'success', text: t('legalResearchEditSaved') })
  }, [activeRecord, fx, saveEditedSummary, t])

  const hasActiveReport = Boolean(activeRecord && (activeRecord.summary || activeRecord.editedSummary !== undefined))
  const resolvedReport = useMemo(() => (hasActiveReport && activeRecord ? preprocessLegalResearchSummary(resolveLegalResearchMarkdown(activeRecord)) : ''), [activeRecord, hasActiveReport])
  const planItems = useMemo(() => (activeRecord?.reasoning || activeRecord?.planning ? extractResearchPlanItems(activeRecord.planning || activeRecord.reasoning || '') : []), [activeRecord?.reasoning, activeRecord?.planning])
  const updates = activeRecord?.updates ?? []
  const currentTool = useMemo(() => {
    if (activeRecord?.status !== 'running') return ''
    return [...(activeRecord.steps ?? [])].reverse().find((s) => s.status !== 'done' && s.status !== 'error' && s.tool)?.tool ?? ''
  }, [activeRecord])
  const planStreaming = activeRecord?.status === 'running' && (planItems.length === 0 || ((activeRecord.steps?.length ?? 0) === 0 && updates.length === 0))

  return (
    <div className="legal-research-stage ds-subfeature-controls flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--ds-main)]">
      <LegalResearchHeader inputRef={fx.inputRef} query={query} isResearching={isResearching} legalSourcesMissingToken={fx.legalSourcesMissingToken} onQueryChange={setQuery} onComposition={(v) => { composingRef.current = v }} onKeyDown={handleKeyDown} onStart={handleStart} onStop={stopResearch} />
      {hasActiveReport && activeRecord && activeRecord.status !== 'running' ? <LegalResearchActionToolbar activeRecord={activeRecord} exportNotice={exportNotice} onEdit={() => fx.setEditingRecordId(activeRecord.id)} /> : null}
      <div ref={scroll.scrollRef} onScroll={scroll.onScroll} onWheel={scroll.onWheel} onPointerDown={scroll.onPointerDown} onPointerUp={scroll.onPointerEnd} onPointerCancel={scroll.onPointerEnd} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-6 py-5">
        {!activeRecord ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-[16px] border border-[var(--ds-border)] bg-[var(--ds-card-soft)] text-[var(--ds-muted)] shadow-sm"><Scale className="h-6 w-6" strokeWidth={1.6} /></span>
            <p className="text-[15px] font-medium text-[var(--ds-ink)]">{t('legalResearchEmptyState')}</p>
            <p className="mt-1 text-[12px] text-[var(--ds-faint)]">{t('legalResearchEmptyStateHint')}</p>
          </div>
        ) : (
          <div ref={scroll.scrollContentRef} className="mx-auto max-w-5xl space-y-4">
            <LegalResearchQuestionCard activeRecord={activeRecord} runningSince={activeRecord.status === 'running' ? fx.clockNow - (activeRecord.updatedAt ?? Date.now()) : 0} currentTool={currentTool} />
            {(activeRecord.status === 'running' || Boolean(activeRecord.planning || activeRecord.reasoning)) ? <LegalResearchPlanCard planItems={planItems} streaming={planStreaming} /> : null}
            <LegalResearchUpdatesAndReport activeRecord={activeRecord} updates={updates} hasActiveReport={hasActiveReport} resolvedReport={resolvedReport} />
            {activeRecord.error ? <div className="flex items-start gap-2 rounded-[16px] border border-[var(--ds-danger)]/25 bg-[var(--ds-danger-soft)] px-4 py-3"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ds-danger)]" strokeWidth={1.8} /><p className="text-[13px] leading-5 text-[var(--ds-danger)]">{activeRecord.error}</p></div> : null}
          </div>
        )}
      </div>
      {activeRecord && fx.editingRecordId === activeRecord.id ? (
        <MarkdownEditorDialog initialMarkdown={resolveLegalResearchMarkdown(activeRecord)} keyPrefix="legalResearchEdit" titleId="legal-research-editor-title" roundedVariant="pill" onClose={() => fx.setEditingRecordId(null)} onSave={handleSaveEditedReport} />
      ) : null}
    </div>
  )
}
