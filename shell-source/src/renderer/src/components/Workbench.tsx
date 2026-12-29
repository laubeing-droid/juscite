import type { ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SETTINGS_CHANGED_EVENT, useKeyboardShortcutSettings } from '../lib/keyboard-shortcut-settings'
import { resolveKeyboardShortcutBindings } from '@shared/keyboard-shortcuts'
import type { RuntimeCrashNotice } from '@shared/channels'
import type { ChatBlock } from '../agent/types'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { useChatStore } from '../store/chat-store'
import { recordManualThreadTitle } from '../lib/thread-title'
import { threadMarks } from './chat/ThreadMarks'
import { isClawThread, isLegalResearchThread } from '../store/chat-store-helpers'
import { extractLatestTurnAutoOpenDevPreviewUrls, extractLatestTurnDevPreviewUrls } from '../lib/dev-preview-detection'
import { Sidebar } from './chat/Sidebar'
import type { ComposerSkillSelection } from './chat/composer-skill-selection'
import type { ComposerReasoningEffort } from './chat/FloatingComposerModelPicker'
import { ActivityRail } from './ActivityRail'
import { AppDrawer, type AppDrawerEntry } from './AppDrawer'
import { useSlotEntries } from '../slots/SlotOutlet'
import { useWorkbenchLayout } from './workbench-layout'
import { useWorkbenchPlanController } from './workbench-plan-controller'
import { useWorkbenchShortcuts } from './workbench-shortcuts'
import type { DataComplianceSection, DesensitizeSection } from './data-compliance/DataCompliancePanel'
import { useLegalResearch } from './legal-research/useLegalResearch'
import { DocumentWritingProvider } from './document-writing/DocumentWritingContext'
import { deriveConversationFiles, type ConversationFile } from '../lib/conversation-files'
import { listWorkspaceArtifacts, registerThreadArtifacts } from '../lib/artifact-index'
import { normalizeWorkspaceKey } from '../lib/right-panel-tabs'
import {
  buildDeepLinkSearch, buildTurnContextSuffix, parseDeepLinkParams, useDeepLinkSync,
  useManualThreadTitleWatcher, usePluginBootFailures, useWindowResumeRecovery, type DeepLinkState
} from './workbench-helpers'
import { ThreadTitleGenerateControl, WorkbenchApplicationPage, WorkbenchBalanceChip } from './workbench-header-controls'
import { useWorkbenchAttachments } from './use-workbench-attachments'
import { useUpstreamReachability } from './use-upstream-reachability'
import { useWorkbenchSend } from './use-workbench-send'
import { WorkbenchChatStage, WorkbenchRightPane, WorkbenchSubrouteView } from './workbench-stage-views'

export { buildDeepLinkSearch, buildTurnContextSuffix, parseDeepLinkParams, ThreadTitleGenerateControl, WorkbenchBalanceChip }
export type { DeepLinkState }

function useWorkbenchInputs(inputKey: string) {
  const [inputs, setInputs] = useState<Map<string, string>>(() => new Map())
  const input = inputs.get(inputKey) ?? ''
  const setInput = useCallback((value: string | ((cur: string) => string)) => {
    setInputs((prev) => {
      const text = typeof value === 'function' ? value(prev.get(inputKey) ?? '') : value
      const next = new Map(prev); if (text) next.set(inputKey, text); else next.delete(inputKey); return next
    })
  }, [inputKey])
  const delivered = useRef(new Set<string>()), latestInput = useRef(setInput)
  latestInput.current = setInput
  useEffect(() => window.dsGui?.onQuickEntryDeliver?.(({ id, text }) => {
    if (typeof id !== 'string' || typeof text !== 'string' || !text.trim()) return
    if (!delivered.current.has(id)) { flushSync(() => latestInput.current((d) => (d ? `${d}\n${text}` : text))); delivered.current.add(id) }
    void window.dsGui.acknowledgeQuickEntry(id)
  }), [])
  return { input, setInput }
}

function useWorkbenchEffects(activeThreadId: string | null, route: string, sidePanelOpen: boolean, setSidePanelOpen: (v: boolean) => void, setApplicationPage: (k: string | null) => void, loadComposerModels: () => Promise<void>, setError: (e: string | null) => void) {
  const [runtimeLogPath, setRuntimeLogPath] = useState('')
  const [runtimeCrashes, setRuntimeCrashes] = useState<RuntimeCrashNotice[]>([])
  const prevThreadId = useRef<string | null>(null), applicationThreadRef = useRef(activeThreadId)

  useWindowResumeRecovery(); useManualThreadTitleWatcher()
  useEffect(() => window.dsGui?.onRuntimeCrashes?.(setRuntimeCrashes), [])
  useEffect(() => rendererRuntimeClient.onSseEvent(({ data }) => {
    const events = Array.isArray(data) ? data : [data]
    if (events.some((e) => (e?.kind === 'thread_updated' && e.attentionChanged) || e?.kind === 'turn_completed' || e?.kind === 'turn_failed')) void useChatStore.getState().refreshThreads()
  }), [])
  useEffect(() => {
    if (route !== 'chat' || applicationThreadRef.current !== activeThreadId) setApplicationPage(null)
    applicationThreadRef.current = activeThreadId
  }, [route, activeThreadId, setApplicationPage])
  useEffect(() => {
    const prev = prevThreadId.current; prevThreadId.current = activeThreadId
    if (prev !== null && prev !== activeThreadId && sidePanelOpen) setSidePanelOpen(false)
  }, [activeThreadId, setSidePanelOpen, sidePanelOpen])
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.dsGui?.getLogPath !== 'function') return
    let cancelled = false
    void window.dsGui.getLogPath().then((p) => { if (!cancelled) setRuntimeLogPath(p) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    const refresh = (): void => { void loadComposerModels().catch((e) => setError(e instanceof Error ? e.message : String(e))) }
    window.addEventListener(SETTINGS_CHANGED_EVENT, refresh); return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, refresh)
  }, [loadComposerModels, setError])
  return { runtimeLogPath, runtimeCrashes, applicationThreadRef }
}

function useWorkbenchState() {
  const { t } = useTranslation('common'), s = useChatStore()
  const inputKey = s.activeThreadId ?? `new:${s.workspaceRoot ?? ''}`, { input, setInput } = useWorkbenchInputs(inputKey)
  const [selectedSkill, setSelectedSkill] = useState<ComposerSkillSelection | null>(null), [mode, setMode] = useState<'plan' | 'agent'>('agent'), [reasoning, setReasoning] = useState<ComposerReasoningEffort>('high')
  const [quotePickerOpen, setQuotePickerOpen] = useState(false), [connectPhoneOpen, setConnectPhoneOpen] = useState(false), [appsDrawerOpen, setAppsDrawerOpen] = useState(false)
  const [dataComplianceSection, setDataComplianceSection] = useState<DataComplianceSection>('review'), [desensitizeSection, setDesensitizeSection] = useState<DesensitizeSection>('material'), [openedEditors, setOpenedEditors] = useState<string[]>([])
  const attachingTranscriptRef = useRef(false), legalResearch = useLegalResearch(), applicationPages = useSlotEntries('sidebar.pages'), boot = usePluginBootFailures()
  const fx = useWorkbenchEffects(s.activeThreadId, s.route, s.sidePanel.open, s.setSidePanelOpen, s.openApplicationPage, s.loadComposerModels, s.setError)
  useDeepLinkSync(s.applicationPage, s.navigationTarget, s.openApplicationPage)

  const hasMessages = s.blocks.length > 0 || Boolean(s.liveAssistant.trim()) || Boolean(s.liveReasoning.trim())
  const conversationFiles = useMemo(() => deriveConversationFiles(s.blocks), [s.blocks])
  const devPreviewBlocks = useMemo<ChatBlock[]>(() => (s.liveAssistant.trim() ? [...s.blocks, { kind: 'assistant', id: '__live-assistant-dev-preview', text: s.liveAssistant }] : s.blocks), [s.blocks, s.liveAssistant])
  const latestDevPreviewUrl = useMemo(() => extractLatestTurnDevPreviewUrls(devPreviewBlocks)[0] ?? null, [devPreviewBlocks])
  const latestAutoOpenDevPreviewUrl = useMemo(() => extractLatestTurnAutoOpenDevPreviewUrls(devPreviewBlocks)[0] ?? null, [devPreviewBlocks])
  const activeSkillWorkspace = useMemo(() => (!hasMessages ? s.workspaceRoot || '' : s.threads.find((th) => th.id === s.activeThreadId)?.workspace || s.workspaceRoot || ''), [s.activeThreadId, hasMessages, s.threads, s.workspaceRoot])
  const workspaceKey = normalizeWorkspaceKey(s.workspaceRoot)
  const layout = useWorkbenchLayout({ activeThreadId: s.activeThreadId, latestAutoOpenDevPreviewUrl, latestDevPreviewUrl, route: s.route, workspaceRoot: s.workspaceRoot })
  const plan = useWorkbenchPlanController({ blocks: s.blocks, busy: s.busy, mode, route: s.route, sendMessage: s.sendMessage, setError: s.setError, setMode, setRightPanelMode: layout.setRightPanelMode, setRightSidebarWidth: layout.setRightSidebarWidth, t, workspaceRoot: s.workspaceRoot })
  const shortcuts = useKeyboardShortcutSettings()
  useWorkbenchShortcuts({ chooseWorkspace: s.chooseWorkspace, createThread: s.createThread, handleGuiPlanCommand: plan.handleGuiPlanCommand, keyboardShortcutBindings: useMemo(() => resolveKeyboardShortcutBindings(shortcuts), [shortcuts]), mode, openSettings: s.openSettings, setMode })
  useEffect(() => { if (layout.rightPanelMode === 'plan' && !plan.activeGuiPlan) layout.setRightPanelMode(null) }, [plan.activeGuiPlan, layout.rightPanelMode, layout.setRightPanelMode])
  useEffect(() => { if (s.activeThreadId) registerThreadArtifacts(s.activeThreadId, workspaceKey, s.blocks) }, [s.activeThreadId, s.blocks, workspaceKey])

  const att = useWorkbenchAttachments({ inputKey, activeThreadId: s.activeThreadId, threads: s.threads, workspaceRoot: s.workspaceRoot, activeSkillWorkspace, runtimeConnection: s.runtimeConnection, route: s.route, mode, t })
  const activeClawChannel = useMemo(() => s.clawChannels.find((c) => c.id === s.activeClawChannelId) ?? null, [s.activeClawChannelId, s.clawChannels])
  const send = useWorkbenchSend({ input, inputKey, setInput, route: s.route, mode, activeThreadId: s.activeThreadId, threads: s.threads, workspaceRoot: s.workspaceRoot, composerModel: s.composerModel, composerProviderId: s.composerProviderId, composerModelGroups: s.composerModelGroups, composerReasoningEffort: reasoning, selectedComposerSkill: selectedSkill, setSelectedComposerSkill: setSelectedSkill, composerAttachments: att.composerAttachments, setComposerAttachments: att.setComposerAttachments, composerFileReferences: att.composerFileReferences, setComposerFileReferences: att.setComposerFileReferences, composerQuotedRefs: att.composerQuotedRefs, setComposerQuotedRefs: att.setComposerQuotedRefs, rightPanelMode: layout.rightPanelMode, filePreviewTarget: layout.filePreviewTarget, activeClawChannelId: s.activeClawChannelId, activeClawChannel, resetClawChannelSession: s.resetClawChannelSession, setClawChannelModel: s.setClawChannelModel, appendLocalClawTurn: s.appendLocalClawTurn, selectClawChannel: s.selectClawChannel, sendMessage: s.sendMessage, sendPlanTurn: plan.sendPlanTurn, handleGuiPlanCommand: plan.handleGuiPlanCommand, interrupt: s.interrupt, setError: s.setError, t })
  const workspaceArtifacts = useMemo(() => listWorkspaceArtifacts(workspaceKey), [workspaceKey, s.blocks])
  const codeThreads = useMemo(() => s.threads.filter((th) => !isClawThread(th, s.clawChannels) && !isLegalResearchThread(th)), [s.clawChannels, s.threads])
  const currentSides = useMemo(() => Object.values(s.sideConversations).filter((sc) => sc.parentThreadId === s.activeThreadId).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)), [s.activeThreadId, s.sideConversations])
  const currentAppEntry = applicationPages.find((e) => e.decl.key === s.applicationPage)
  if (s.applicationPage && currentAppEntry?.decl.keepAlive && !openedEditors.includes(s.applicationPage)) setOpenedEditors([...openedEditors, s.applicationPage])
  const retainedEditors = openedEditors.filter((k) => applicationPages.some((e) => e.decl.key === k && e.decl.keepAlive))

  const assistantBlockCount = useMemo(() => s.blocks.reduce((n, b) => n + (b.kind === 'assistant' ? 1 : 0), 0), [s.blocks])
  const upstreamReachability = useUpstreamReachability({
    runtimeConnection: s.runtimeConnection,
    hasLiveOutput: Boolean(s.liveAssistant.trim() || s.liveReasoning.trim()),
    assistantBlockCount
  })

  return { t, s, inputKey, input, setInput, selectedSkill, setSelectedSkill, mode, setMode, reasoning, setReasoning, quotePickerOpen, setQuotePickerOpen, connectPhoneOpen, setConnectPhoneOpen, appsDrawerOpen, setAppsDrawerOpen, dataComplianceSection, setDataComplianceSection, desensitizeSection, setDesensitizeSection, attachingTranscriptRef, legalResearch, boot, fx, hasMessages, conversationFiles, devPreviewBlocks, latestDevPreviewUrl, activeSkillWorkspace, workspaceKey, layout, plan, att, send, workspaceArtifacts, codeThreads, currentSides, currentAppEntry, retainedEditors, upstreamReachability }
}

function useWorkbenchNavigation(w: ReturnType<typeof useWorkbenchState>) {
  const { s, layout, att, t } = w
  const sidebarView: 'chat' | 'dataCompliance' | 'desensitize' | 'claw' | 'schedule' | 'documentWriting' | 'legalResearch' =
    s.route === 'claw' || (s.route === 'plugins' && s.pluginHostRoute === 'claw') ? 'claw'
      : s.route === 'schedule' || s.route === 'documentWriting' || s.route === 'legalResearch' || s.route === 'dataCompliance' || s.route === 'desensitize' ? s.route : 'chat'
  const openThread = (id: string): void => {
    w.setConnectPhoneOpen(false); w.setSelectedSkill(null); s.setRoute('chat')
    const seen = s.threads.find((th) => th.id === id)?.attention
    void s.selectThread(id).then(async () => {
      const cur = useChatStore.getState()
      if (seen?.unread && cur.activeThreadId === id && !cur.error) { await threadMarks(id, { read: { resultTurnId: seen.resultTurnId, readRevision: seen.readRevision } }); await cur.refreshThreads() }
    }).catch((e) => useChatStore.setState({ error: String(e) }))
  }
  const startNewChat = (ws?: string): void => { w.setConnectPhoneOpen(false); w.setSelectedSkill(null); s.setRoute('chat'); void s.createThread(ws ? { workspaceRoot: ws } : undefined) }
  const openReset = (fn: () => void): void => { w.setConnectPhoneOpen(false); fn() }
  const openSubPanel = (route: 'dataCompliance' | 'desensitize'): void => { w.setConnectPhoneOpen(false); if (layout.rightPanelMode !== null) layout.setRightPanelMode(null); useChatStore.setState({ route, error: null }) }
  const trySkillInNewConv = (skill: ComposerSkillSelection): void => { w.setConnectPhoneOpen(false); w.setInput(''); att.clearComposerAttachments(); att.clearComposerFileReferences(); w.setMode('agent'); w.setSelectedSkill(skill); s.setRoute('chat'); void s.createThread({ forceNew: true }) }
  const openConvFile = (f: ConversationFile): void => { if (f.kind === 'attachment') { layout.toggleRightPanelMode('files'); return }; layout.setFilePreviewTarget({ path: f.path, workspaceRoot: s.workspaceRoot }); layout.setRightSidebarWidth((x) => Math.max(x, 720)); layout.openTabOfType('file', { filePath: f.path }) }
  const downloadArtifact = async (a: { filePath: string; title: string }): Promise<void> => {
    if (typeof window.dsGui?.saveWorkspaceFileAs !== 'function') { s.setError('当前环境不支持保存文件。'); return }
    const r = await window.dsGui.saveWorkspaceFileAs({ workspaceRoot: s.workspaceRoot, path: a.filePath, suggestedName: a.filePath.replaceAll('\\', '/').split('/').filter(Boolean).pop() ?? 'artifact' })
    if (!r.ok) s.setError(r.message ?? '保存失败')
  }
  const drawerEntries: AppDrawerEntry[] = [
    { id: 'new-chat', label: t('newAgent'), category: 'knowledge', enabled: s.runtimeConnection === 'ready', ...(s.runtimeConnection === 'ready' ? {} : { disabledHint: t('runtimeActionNeedsConnection') }), open: () => startNewChat() },
    { id: 'document-writing', label: t('documentWriting'), category: 'documents', enabled: true, open: () => openReset(s.openDocumentWriting) },
    { id: 'legal-research', label: t('legalResearch'), category: 'research', enabled: true, open: () => openReset(s.openLegalResearch) },
    { id: 'automations', label: t('schedule'), category: 'proactive', enabled: true, open: () => openReset(s.openSchedule) },
    { id: 'artifacts', label: t('rightPanelTabArtifacts'), category: 'knowledge', enabled: s.route === 'chat', open: () => layout.openTabOfType('artifacts') },
    { id: 'settings', label: '设置', category: 'desktop', enabled: true, open: () => s.openSettings('general') },
    { id: 'plugins', label: '插件', category: 'desktop', enabled: true, open: () => s.openPlugins('chat') }
  ]
  return { sidebarView, openThread, startNewChat, openReset, openSubPanel, trySkillInNewConv, openConvFile, downloadArtifact, drawerEntries }
}

function WorkbenchSidebarPane({ w, nav }: { w: ReturnType<typeof useWorkbenchState>; nav: ReturnType<typeof useWorkbenchNavigation> }): ReactElement | null {
  const { s, layout } = w
  if (layout.leftSidebarCollapsed) return null
  return (
    <>
      <div id="workbench-projects-pane" className="min-h-0 shrink-0" style={{ width: layout.leftSidebarWidth }}>
        <Sidebar
          onApplicationPageOpen={s.openApplicationPage} threads={w.codeThreads} activeThreadId={s.activeThreadId} activeView={nav.sidebarView}
          dataComplianceSection={w.dataComplianceSection} desensitizeSection={w.desensitizeSection} connectPhoneSidebarOpen={w.connectPhoneOpen}
          pluginsActive={s.route === 'plugins'} runtimeConnection={s.runtimeConnection} runtimeReady={s.runtimeConnection === 'ready'}
          threadSearch={s.threadSearch} showArchivedThreads={s.showArchivedThreads} legalResearchRecords={w.legalResearch.records}
          activeLegalResearchRecordId={w.legalResearch.activeRecordId} onThreadSearchChange={s.setThreadSearch} onShowArchivedThreadsChange={s.setShowArchivedThreads}
          onSelectThread={nav.openThread} onRenameThread={async (id, title) => { recordManualThreadTitle(id, title); await s.renameThread(id, title) }}
          onArchiveThread={(id) => s.archiveThread(id, true)} onDeleteThread={s.deleteThread} onRestoreThread={(id) => s.archiveThread(id, false)}
          onNewChat={() => nav.startNewChat()} onNewChatInWorkspace={nav.startNewChat} onOpenSettings={s.openSettings}
          onOpenPlugins={() => nav.openReset(() => s.openPlugins(nav.sidebarView === 'claw' ? 'claw' : 'chat'))}
          onToggleConnectPhone={() => { s.openIm(); w.setConnectPhoneOpen((o) => !o) }} onCodeOpen={() => nav.openReset(() => void s.openCode())}
          onDesensitizeOpen={() => nav.openSubPanel('desensitize')} onDesensitizeSectionChange={w.setDesensitizeSection}
          onDataComplianceOpen={() => nav.openSubPanel('dataCompliance')} onDataComplianceSectionChange={w.setDataComplianceSection}
          onScheduleOpen={() => nav.openReset(s.openSchedule)} onDocumentWritingOpen={() => nav.openReset(s.openDocumentWriting)}
          onLegalResearchOpen={() => nav.openReset(s.openLegalResearch)} onSelectLegalResearchRecord={w.legalResearch.setActiveRecordId}
          onDeleteLegalResearchRecord={w.legalResearch.deleteRecord} onClearLegalResearchHistory={w.legalResearch.clearHistory}
          onStopLegalResearch={w.legalResearch.stopResearch} onToggleSidebar={layout.toggleLeftSidebar}
        />
      </div>
      <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="项目与会话栏宽度" aria-controls="workbench-projects-pane" aria-valuemin={layout.leftResizeMin} aria-valuemax={layout.leftResizeMax} aria-valuenow={layout.leftSidebarWidth} aria-valuetext={`${layout.leftSidebarWidth} 像素`} className="ds-workbench-divider ds-no-drag relative z-20 shrink-0 cursor-col-resize focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-ink" onPointerDown={layout.beginLeftResize} onKeyDown={layout.resizeLeftWithKeyboard} />
    </>
  )
}

export function Workbench(): ReactElement {
  const w = useWorkbenchState(), nav = useWorkbenchNavigation(w)
  const { s, layout, att, t } = w
  const usesSubfeatureRadius = ['plugins', 'schedule', 'documentWriting', 'legalResearch', 'dataCompliance', 'desensitize'].includes(s.route)
  const renderAppPage = (key: string, retained = false): ReactElement => (
    <WorkbenchApplicationPage key={key} pageKey={key} retained={retained} activeApplicationPage={s.applicationPage} activeThreadId={s.activeThreadId} navigationTarget={s.navigationTarget} pendingIntent={s.pendingIntent} setApplicationPage={s.openApplicationPage} openThread={nav.openThread} applicationThreadRef={w.fx.applicationThreadRef} attachingTranscriptRef={w.attachingTranscriptRef} attachmentUploadEnabled={att.attachmentUploadEnabled} composerAttachments={att.composerAttachments} handlePickAttachments={att.handlePickAttachments} setInput={w.setInput} bootFailures={w.boot.failures} reloadingPlugins={w.boot.reloading} onReloadPlugin={(p) => void w.boot.reloadPlugin(p)} />
  )
  return (
    <DocumentWritingProvider>
      <div ref={layout.shellRef} className={`ds-workbench-shell ds-drag relative flex h-full min-h-0 w-full min-w-0 bg-ds-main ${usesSubfeatureRadius ? 'ds-subfeature-controls' : ''}`}>
        <ActivityRail activeView={nav.sidebarView} activeRoute={s.route} appsDrawerOpen={w.appsDrawerOpen} phoneActive={w.connectPhoneOpen} onOpenWorkbench={() => { w.setAppsDrawerOpen(false); s.openApplicationPage(null); nav.startNewChat() }} onToggleAppsDrawer={() => w.setAppsDrawerOpen((o) => !o)} onOpenAutomations={() => { w.setAppsDrawerOpen(false); nav.openReset(s.openSchedule) }} onOpenPlugins={() => { w.setAppsDrawerOpen(false); nav.openReset(() => s.openPlugins(nav.sidebarView === 'claw' ? 'claw' : 'chat')) }} onTogglePhone={() => { w.setAppsDrawerOpen(false); s.openIm(); w.setConnectPhoneOpen((o) => !o) }} onOpenSettings={() => s.openSettings('general')} />
        <AppDrawer open={w.appsDrawerOpen} entries={nav.drawerEntries} onClose={() => w.setAppsDrawerOpen(false)} onOpenPluginPage={s.openApplicationPage} pluginBootStatus={w.boot.status} />
        <WorkbenchSidebarPane w={w} nav={nav} />
        <main className={`ds-drag ds-stage-surface relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${s.route === 'plugins' ? 'px-0' : ''}`}>
          {w.retainedEditors.map((k) => renderAppPage(k, true))}
          {s.applicationPage && w.currentAppEntry ? (w.currentAppEntry.decl.keepAlive ? null : renderAppPage(s.applicationPage))
            : s.route === 'plugins' || s.route === 'schedule' || s.route === 'documentWriting' || s.route === 'legalResearch' || s.route === 'dataCompliance' || s.route === 'desensitize' ? (
              <WorkbenchSubrouteView route={s.route} leftSidebarCollapsed={layout.leftSidebarCollapsed} onToggleLeftSidebar={layout.toggleLeftSidebar} onTrySkill={nav.trySkillInNewConv} onOpenThread={nav.openThread} legalResearch={w.legalResearch} dataComplianceSection={w.dataComplianceSection} setDataComplianceSection={w.setDataComplianceSection} desensitizeSection={w.desensitizeSection} setDesensitizeSection={w.setDesensitizeSection} t={t} />
            ) : (
              <WorkbenchChatStage
                s={s} layout={layout} plan={w.plan} att={att} send={w.send} input={w.input} setInput={w.setInput} inputKey={w.inputKey}
                mode={w.mode} setMode={w.setMode} reasoning={w.reasoning} setReasoning={w.setReasoning} selectedSkill={w.selectedSkill} setSelectedSkill={w.setSelectedSkill}
                quotePickerOpen={w.quotePickerOpen} setQuotePickerOpen={w.setQuotePickerOpen} hasMessages={w.hasMessages} activeSkillWorkspace={w.activeSkillWorkspace}
                codeThreads={w.codeThreads} conversationFiles={w.conversationFiles} latestDevPreviewUrl={w.latestDevPreviewUrl} devPreviewBlocks={w.devPreviewBlocks}
                currentSideCount={w.currentSides.length} currentSideRunning={w.currentSides.reduce((n, sc) => n + (sc.busy ? 1 : 0), 0)}
                onOpenSideChat={() => { const last = w.currentSides.at(-1); if (last) s.selectSideConversation(last.threadId); else s.openSideConversationDraft() }}
                runtimeLogPath={w.fx.runtimeLogPath} runtimeCrashes={w.fx.runtimeCrashes} appsDrawerOpen={w.appsDrawerOpen}
                upstreamReachability={w.upstreamReachability}
                workspaceKey={w.workspaceKey} workspaceArtifacts={w.workspaceArtifacts} onOpenThread={nav.openThread} onOpenConvFile={nav.openConvFile}
                onDownloadArtifact={nav.downloadArtifact}
                onSelectWorkspace={(ws) => { w.setConnectPhoneOpen(false); s.setRoute('chat'); void (async () => { await s.setWorkspaceRoot(ws); if (s.activeThreadId && !w.hasMessages) await s.createThread({ workspaceRoot: ws }) })() }}
                onPickWorkspace={() => { w.setConnectPhoneOpen(false); s.setRoute('chat'); void s.chooseWorkspace({ selectThreadAfter: false }) }}
                onClearWorkspace={() => { w.setConnectPhoneOpen(false); s.setRoute('chat'); void s.clearWorkspace() }} t={t}
              />
            )}
        </main>
      </div>
    </DocumentWritingProvider>
  )
}
