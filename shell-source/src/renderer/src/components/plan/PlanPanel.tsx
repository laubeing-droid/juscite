import { useEffect, type ReactElement } from 'react'
import { ClipboardList, ExternalLink, Hammer, Loader2, PanelRightClose, Save } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WriteMarkdownEditor } from '../write/WriteMarkdownEditor'
import { useWriteWorkspaceStore } from '../../write/write-workspace-store'
import { useChatStore } from '../../store/chat-store'
import { guiPlanMatchesContext, readRememberedGuiPlan, useGuiPlanStore } from '../../plan/plan-store'
import { openWorkspacePathInEditor } from '../../lib/open-workspace-path'

type Props = { workspaceRoot: string; activeThreadId: string | null; runtimeReady: boolean; busy: boolean; className?: string; onCollapse: () => void; onBuildPlan: () => void }

const normalizeWs = (v: string): string => v.trim().replaceAll('\\', '/').replace(/\/+$/, '')
const statusLabelKey = (saveStatus: string, opStatus: string): string =>
  opStatus === 'drafting' ? 'planStatusDrafting' : opStatus === 'refining' ? 'planStatusRefining' : opStatus === 'building' ? 'planStatusBuilding'
    : opStatus === 'error' || saveStatus === 'error' ? 'planStatusError' : saveStatus === 'saving' ? 'planStatusSaving' : saveStatus === 'dirty' ? 'planStatusDirty' : 'planStatusSaved'

function usePlanPersistence(workspaceRoot: string, activeThreadId: string | null, runtimeReady: boolean) {
  const plan = useGuiPlanStore(useShallow((s) => ({
    activePlan: s.activePlan, content: s.content, saveStatus: s.saveStatus, operationStatus: s.operationStatus, error: s.error,
    setActivePlan: s.setActivePlan, setContent: s.setContent, setSaveStatus: s.setSaveStatus, markSaved: s.markSaved,
    setOperationStatus: s.setOperationStatus, clearActivePlan: s.clearActivePlan
  })))
  const { activePlan, content, saveStatus, setActivePlan, setSaveStatus, markSaved, setOperationStatus, clearActivePlan } = plan

  useEffect(() => {
    const ws = normalizeWs(workspaceRoot)
    if (!ws) { if (activePlan) clearActivePlan(); return }
    if (activePlan && guiPlanMatchesContext(activePlan, ws, activeThreadId)) return
    const remembered = readRememberedGuiPlan(ws, activeThreadId)
    if (!remembered) { if (activePlan) clearActivePlan(); return }
    let cancelled = false
    setOperationStatus('idle')
    void window.dsGui.readWorkspaceFile({ workspaceRoot: ws, path: remembered.relativePath })
      .then((res) => { if (!cancelled) { if (!res.ok) setOperationStatus('error', res.message); else setActivePlan({ ...remembered, absolutePath: res.path }, res.content) } })
      .catch((e) => { if (!cancelled) setOperationStatus('error', e instanceof Error ? e.message : String(e)) })
    return () => { cancelled = true }
  }, [activePlan, activeThreadId, clearActivePlan, setActivePlan, setOperationStatus, workspaceRoot])

  useEffect(() => {
    if (!activePlan || saveStatus !== 'dirty') return
    const timer = window.setTimeout(() => {
      const snap = useGuiPlanStore.getState()
      if (snap.activePlan?.id !== activePlan.id || snap.saveStatus !== 'dirty') return
      const toSave = snap.content
      setSaveStatus('saving')
      void window.dsGui.writeWorkspaceFile({ workspaceRoot: activePlan.workspaceRoot, path: activePlan.relativePath, content: toSave })
        .then((res) => {
          const latest = useGuiPlanStore.getState()
          if (latest.activePlan?.id !== activePlan.id) return
          if (!res.ok) { setSaveStatus('error', res.message); return }
          if (latest.content === toSave) { markSaved(toSave); if (activeThreadId && runtimeReady) void useChatStore.getState().syncPlanTodosFromMarkdown(activePlan, toSave) }
          else setSaveStatus('dirty')
        })
        .catch((e) => setSaveStatus('error', e instanceof Error ? e.message : String(e)))
    }, 650)
    return () => window.clearTimeout(timer)
  }, [activePlan, activeThreadId, content, markSaved, runtimeReady, saveStatus, setSaveStatus])

  return plan
}

function PlanPanelHeader({ activePlan, saveStatus, operationStatus, onCollapse, onOpenFile, t }: {
  activePlan: ReturnType<typeof usePlanPersistence>['activePlan']; saveStatus: string; operationStatus: string
  onCollapse: () => void; onOpenFile: () => void; t: (k: string) => string
}): ReactElement {
  const spinning = saveStatus === 'saving' || operationStatus === 'drafting' || operationStatus === 'refining' || operationStatus === 'building'
  return (
    <div className="shrink-0 border-b border-ds-border-muted bg-white/92 dark:bg-ds-card">
      <div className="flex h-12 min-w-0 items-center gap-2 px-4">
        <button type="button" onClick={onCollapse} className="ds-sidebar-toggle-button shrink-0" aria-label={t('rightPanelCollapse')} title={t('rightPanelCollapse')}><PanelRightClose className="h-4 w-4" strokeWidth={1.85} /></button>
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-[12px] bg-ds-surface-subtle px-3 py-1.5 dark:bg-white/8">
          <ClipboardList className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.8} />
          <span className="min-w-0 truncate text-[13px] font-medium text-ds-ink">{activePlan?.featureName || t('planPanelTitle')}</span>
        </div>
        <button type="button" onClick={onOpenFile} disabled={!activePlan} className="ds-sidebar-toggle-button shrink-0 disabled:cursor-not-allowed disabled:opacity-45" aria-label={t('planOpenFile')} title={t('planOpenFile')}><ExternalLink className="h-4 w-4" strokeWidth={1.9} /></button>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 px-4 pb-3">
        <div className="min-w-0 flex-1 truncate rounded-full border border-ds-border-muted bg-ds-surface-subtle px-3 py-1.5 text-[11.5px] font-medium text-ds-muted dark:bg-white/6">{activePlan?.relativePath ?? t('planNoActiveFile')}</div>
        <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-ds-border-muted bg-ds-card px-2.5 py-1.5 text-[11.5px] font-medium text-ds-muted">
          {spinning ? <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} /> : <Save className="h-3 w-3" strokeWidth={1.85} />}
          <span>{t(statusLabelKey(saveStatus, operationStatus))}</span>
        </div>
      </div>
    </div>
  )
}

export function PlanPanel({ workspaceRoot, activeThreadId, runtimeReady, busy, className = '', onCollapse, onBuildPlan }: Props): ReactElement {
  const { t } = useTranslation('common')
  const plan = usePlanPersistence(workspaceRoot, activeThreadId, runtimeReady)
  const write = useWriteWorkspaceStore(useShallow((s) => ({
    inlineCompletion: s.inlineCompletion, inlineCompletionApiReady: s.inlineCompletionApiReady, recentEdits: s.recentEdits,
    loadWriteSettings: s.loadWriteSettings, setSelection: s.setSelection, recordRecentEdits: s.recordRecentEdits
  })))
  useEffect(() => { void write.loadWriteSettings() }, [write.loadWriteSettings])

  const readOnly = plan.operationStatus === 'drafting' || plan.operationStatus === 'refining' || plan.operationStatus === 'building'
  const hasPlan = Boolean(plan.activePlan), canUseAgent = runtimeReady && !busy && hasPlan && !readOnly

  return (
    <aside className={`ds-no-drag flex min-h-0 flex-col border-l border-ds-border-muted bg-white dark:bg-ds-canvas ${className}`}>
      <PlanPanelHeader activePlan={plan.activePlan} saveStatus={plan.saveStatus} operationStatus={plan.operationStatus} onCollapse={onCollapse} onOpenFile={() => { if (plan.activePlan) void openWorkspacePathInEditor({ path: plan.activePlan.relativePath }, plan.activePlan.workspaceRoot) }} t={t} />
      <div className="min-h-0 flex-1 overflow-hidden bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] dark:bg-transparent">
        {!normalizeWs(workspaceRoot) ? (
          <div className="flex h-full items-center justify-center px-5 text-center text-[13.5px] leading-6 text-ds-muted">{t('planNoWorkspace')}</div>
        ) : !hasPlan ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-accent"><ClipboardList className="h-5 w-5" strokeWidth={1.9} /></div>
            <div className="mt-4 text-[16px] font-semibold text-ds-ink">{t('planEmptyTitle')}</div>
            <p className="mt-2 max-w-[22rem] text-[13px] leading-6 text-ds-muted">{t('planEmptySub')}</p>
          </div>
        ) : (
          <div className="flex h-full min-h-0 min-w-0">
            <div className="min-h-0 min-w-0 flex-1 bg-white dark:bg-ds-canvas">
              <WriteMarkdownEditor
                value={plan.content} workspaceRoot={plan.activePlan!.workspaceRoot} filePath={plan.activePlan!.absolutePath ?? plan.activePlan!.relativePath}
                appearance="live" livePreviewEnabled readOnly={readOnly} completionModel={write.inlineCompletion.model}
                completionEnabled={write.inlineCompletion.enabled && write.inlineCompletionApiReady} completionDebounceMs={write.inlineCompletion.debounceMs}
                completionMinAcceptScore={write.inlineCompletion.minAcceptScore} completionLongEnabled={write.inlineCompletion.longCompletionEnabled}
                completionLongDebounceMs={write.inlineCompletion.longDebounceMs} completionLongMinAcceptScore={write.inlineCompletion.longMinAcceptScore}
                recentEdits={write.recentEdits} onChange={plan.setContent} onDocumentEdit={write.recordRecentEdits} onSelectionChange={write.setSelection}
                onSaveShortcut={() => { const snap = useGuiPlanStore.getState(); if (snap.activePlan?.id === plan.activePlan!.id && snap.saveStatus === 'dirty') plan.setSaveStatus('dirty') }}
                onImagePasteSaved={() => plan.setOperationStatus('idle')} onImagePasteError={(msg) => plan.setOperationStatus('error', msg)}
              />
            </div>
          </div>
        )}
      </div>
      {hasPlan ? (
        <div className="shrink-0 border-t border-ds-border-muted bg-white/94 p-3 dark:bg-ds-card">
          {plan.error ? <div className="mb-2 rounded-lg border border-red-300/70 bg-red-500/10 px-3 py-2 text-[12px] leading-5 text-red-700 dark:border-red-800/60 dark:text-red-300">{plan.error}</div> : null}
          <p className="mb-2 text-[12px] leading-5 text-ds-muted">{t('planRefineHint')}</p>
          <button type="button" disabled={!canUseAgent} onClick={onBuildPlan} className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent px-3 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"><Hammer className="h-3.5 w-3.5" strokeWidth={1.9} />{t('planBuild')}</button>
        </div>
      ) : null}
    </aside>
  )
}
