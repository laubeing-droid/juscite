import { lazy, Suspense, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react'
import type { RuntimeCrashNotice } from '@shared/channels'
import type { WorkspaceFileTarget } from '@shared/workspace-file'
import type { ChatBlock } from '../agent/types'
import type { ChatState } from '../store/chat-store-types'
import { hasPendingRuntimeWork } from '../store/chat-store-runtime-helpers'
import type { ConversationFile } from '../lib/conversation-files'
import type { ArtifactEntry } from '../lib/artifact-index'
import type { RightPanelTabType, RightPanelTabsState } from '../lib/right-panel-tabs'
import { workspaceLabelFromPath } from '../lib/workspace-label'
import { RightPanelDock } from './RightPanelDock'
import { SidebarTitlebarToggleButton } from './sidebar/SidebarPrimitives'
import { SessionHeader } from './SessionHeader'
import { WorkbenchTopBar } from './chat/WorkbenchTopBar'
import { MessageTimeline } from './chat/MessageTimeline'
import { FloatingComposer } from './chat/FloatingComposer'
import { QuotePickerDialog } from './chat/QuotePickerDialog'
import { DevPreviewLaunchCard } from './DevPreviewLaunchCard'
import { RuntimeBanner } from './RuntimeBanner'
import { UpstreamOfflineBanner } from './UpstreamOfflineBanner'
import type { UpstreamReachabilityState } from './use-upstream-reachability'
import { ThreadTitleGenerateControl, WorkbenchBalanceChip } from './workbench-header-controls'
import type { useWorkbenchLayout } from './workbench-layout'
import type { useWorkbenchPlanController } from './workbench-plan-controller'
import type { useWorkbenchAttachments } from './use-workbench-attachments'
import type { useWorkbenchSend } from './use-workbench-send'
import type { DataComplianceSection, DesensitizeSection } from './data-compliance/DataCompliancePanel'
import type { useLegalResearch } from './legal-research/useLegalResearch'
import type { ComposerSkillSelection } from './chat/composer-skill-selection'
import type { ComposerReasoningEffort } from './chat/FloatingComposerModelPicker'

const PluginMarketplaceView = lazy(() => import('./PluginMarketplaceView').then((m) => ({ default: m.PluginMarketplaceView })))
const ScheduleTasksView = lazy(() => import('./schedule/ScheduleTasksView').then((m) => ({ default: m.ScheduleTasksView })))
const DataCompliancePanel = lazy(() => import('./data-compliance/DataCompliancePanel').then((m) => ({ default: m.DataCompliancePanel })))
const DesensitizationPanel = lazy(() => import('./data-compliance/DataCompliancePanel').then((m) => ({ default: m.DesensitizationPanel })))
const DocumentWritingView = lazy(() => import('./document-writing/DocumentWritingView').then((m) => ({ default: m.DocumentWritingView })))
const LegalResearchPanel = lazy(() => import('./legal-research/LegalResearchPanel').then((m) => ({ default: m.LegalResearchPanel })))
const TerminalPanel = lazy(() => import('./TerminalPanel').then((m) => ({ default: m.TerminalPanel })))

function SubrouteShell({ leftSidebarCollapsed, onToggleLeftSidebar, expandLabel, children }: {
  leftSidebarCollapsed: boolean; onToggleLeftSidebar: () => void; expandLabel: string; children: ReactNode
}): ReactElement {
  return (
    <>
      <div className="ds-no-drag shrink-0 px-4 pt-4">
        {leftSidebarCollapsed ? <SidebarTitlebarToggleButton onClick={onToggleLeftSidebar} title={expandLabel} ariaLabel={expandLabel} /> : null}
      </div>
      <div className="ds-no-drag flex min-h-0 flex-1 overflow-hidden">
        <Suspense fallback={<div className="h-full flex-1 bg-ds-main" />}>{children}</Suspense>
      </div>
    </>
  )
}

export function WorkbenchSubrouteView(p: {
  route: 'plugins' | 'schedule' | 'documentWriting' | 'legalResearch' | 'dataCompliance' | 'desensitize'
  leftSidebarCollapsed: boolean; onToggleLeftSidebar: () => void; onTrySkill: (s: ComposerSkillSelection) => void
  onOpenThread: (id: string) => void; legalResearch: ReturnType<typeof useLegalResearch>
  dataComplianceSection: DataComplianceSection; setDataComplianceSection: (s: DataComplianceSection) => void
  desensitizeSection: DesensitizeSection; setDesensitizeSection: (s: DesensitizeSection) => void
  t: (k: string) => string
}): ReactElement {
  if (p.route === 'plugins') {
    return (
      <>
        <div className="ds-no-drag shrink-0 px-4 pt-4">
          <SidebarTitlebarToggleButton onClick={p.onToggleLeftSidebar} title={p.leftSidebarCollapsed ? p.t('sidebarExpand') : p.t('sidebarCollapse')} ariaLabel={p.leftSidebarCollapsed ? p.t('sidebarExpand') : p.t('sidebarCollapse')} />
        </div>
        <Suspense fallback={<div className="h-full bg-ds-main" />}><PluginMarketplaceView onTrySkill={p.onTrySkill} /></Suspense>
      </>
    )
  }
  if (p.route === 'schedule') return <Suspense fallback={<div className="h-full bg-ds-main" />}><ScheduleTasksView leftSidebarCollapsed={p.leftSidebarCollapsed} onToggleLeftSidebar={p.onToggleLeftSidebar} onOpenThread={p.onOpenThread} /></Suspense>
  const inner = p.route === 'documentWriting' ? <DocumentWritingView /> : p.route === 'legalResearch' ? <LegalResearchPanel legalResearch={p.legalResearch} />
    : p.route === 'dataCompliance' ? <DataCompliancePanel activeSection={p.dataComplianceSection} onSectionChange={p.setDataComplianceSection} />
    : <DesensitizationPanel activeSection={p.desensitizeSection} onSectionChange={p.setDesensitizeSection} />
  return <SubrouteShell leftSidebarCollapsed={p.leftSidebarCollapsed} onToggleLeftSidebar={p.onToggleLeftSidebar} expandLabel={p.t('sidebarExpand')}>{inner}</SubrouteShell>
}

export function WorkbenchRightPane(p: {
  visible: boolean; overlay: boolean; appsDrawerOpen: boolean; rightSidebarWidth: number; containerWidth: number
  rightResizeMin: number; rightResizeMax: number; onBeginResize: (e: ReactPointerEvent<HTMLDivElement>) => void
  onKeyboardResize: (e: ReactKeyboardEvent<HTMLDivElement>) => void; rightPanelTabs: RightPanelTabsState
  workspaceKey: string; workspaceRoot: string; blocks: ChatBlock[]; devPreviewBlocks: ChatBlock[]
  latestDevPreviewUrl: string | null; conversationFiles: ConversationFile[]; artifacts: ArtifactEntry[]
  activeThreadId: string | null; filePreviewTarget: WorkspaceFileTarget | null; busy: boolean
  runtimeReady: boolean; sidePanelOpen: boolean
  onSelectTab: (id: string) => void; onCloseTab: (id: string) => void
  onOpenTabType: (type: Exclude<RightPanelTabType, 'file'>, extras?: { filePath?: string }) => void
  onClosePanel: () => void; onOpenSideChatDraft: () => void; onPreviewFile: (path: string, widen: boolean) => void
  onDownloadArtifact: (a: ArtifactEntry) => void; onOpenThread: (id: string) => void
  onOpenConversationFile: (file: ConversationFile) => void; onOpenPlan: () => void; onBuildPlan: () => void
}): ReactElement | null {
  if (!p.visible || (p.overlay && p.appsDrawerOpen)) return null
  const panelWidth = p.overlay ? Math.min(p.rightSidebarWidth, Math.max(320, p.containerWidth - 320)) : p.rightSidebarWidth
  const dock = (
    <RightPanelDock
      tabs={p.rightPanelTabs.tabs} activeTabId={p.rightPanelTabs.activeTabId} workspaceRoot={p.workspaceKey} panelWidthPx={panelWidth}
      onSelectTab={p.onSelectTab} onCloseTab={p.onCloseTab} onOpenTabType={(type) => p.onOpenTabType(type)} onClosePanel={p.onClosePanel}
      blocks={p.blocks} devPreviewBlocks={p.devPreviewBlocks} latestDevPreviewUrl={p.latestDevPreviewUrl}
      conversationFiles={p.conversationFiles} artifacts={p.artifacts} activeThreadId={p.activeThreadId}
      filePreviewTarget={p.filePreviewTarget} workspaceRootRaw={p.workspaceRoot} busy={p.busy}
      runtimeReady={p.runtimeReady} sidePanelOpen={p.sidePanelOpen} onOpenSideChatDraft={p.onOpenSideChatDraft}
      onPreviewArtifact={(a) => p.onPreviewFile(a.filePath, !p.overlay)} onDownloadArtifact={p.onDownloadArtifact}
      onBackToArtifactTask={(a) => { if (a.threadId) p.onOpenThread(a.threadId) }}
      onOpenWorkspaceFile={(path) => p.onPreviewFile(path, !p.overlay)} onOpenConversationFile={p.onOpenConversationFile}
      onOpenPlan={p.onOpenPlan} onBuildPlan={p.onBuildPlan}
    />
  )
  if (p.overlay) return <div id="workbench-inspector-pane" className="absolute inset-y-0 right-0 z-30 flex min-h-0 flex-col border-l border-ds-border bg-ds-main shadow-[0_10px_15px_-3px_rgb(0_0_0/10%),0_4px_6px_-4px_rgb(0_0_0/10%)]" style={{ width: panelWidth }} data-u1-right-overlay="true">{dock}</div>
  return (
    <>
      <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="右侧标签栏宽度" aria-controls="workbench-inspector-pane" aria-valuemin={p.rightResizeMin} aria-valuemax={p.rightResizeMax} aria-valuenow={p.rightSidebarWidth} aria-valuetext={`${p.rightSidebarWidth} 像素`} className="ds-workbench-divider ds-no-drag relative z-20 shrink-0 cursor-col-resize focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-ink" onPointerDown={p.onBeginResize} onKeyDown={p.onKeyboardResize} />
      <div id="workbench-inspector-pane" className="h-full min-h-0 shrink-0" style={{ width: p.rightSidebarWidth }}><Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>{dock}</Suspense></div>
    </>
  )
}

export type WorkbenchChatStageProps = {
  s: ChatState; layout: ReturnType<typeof useWorkbenchLayout>; plan: ReturnType<typeof useWorkbenchPlanController>
  att: ReturnType<typeof useWorkbenchAttachments>; send: ReturnType<typeof useWorkbenchSend>
  input: string; setInput: (v: string | ((c: string) => string)) => void; inputKey: string
  mode: 'plan' | 'agent'; setMode: React.Dispatch<React.SetStateAction<'plan' | 'agent'>>
  reasoning: ComposerReasoningEffort; setReasoning: (e: ComposerReasoningEffort) => void
  selectedSkill: ComposerSkillSelection | null; setSelectedSkill: (s: ComposerSkillSelection | null) => void
  quotePickerOpen: boolean; setQuotePickerOpen: (v: boolean) => void; hasMessages: boolean; activeSkillWorkspace: string
  codeThreads: ChatState['threads']; conversationFiles: ConversationFile[]; latestDevPreviewUrl: string | null
  devPreviewBlocks: ChatBlock[]; currentSideCount: number; currentSideRunning: number; onOpenSideChat: () => void
  runtimeLogPath: string; runtimeCrashes: RuntimeCrashNotice[]; appsDrawerOpen: boolean; workspaceKey: string
  upstreamReachability?: UpstreamReachabilityState
  workspaceArtifacts: ArtifactEntry[]; onOpenThread: (id: string) => void; onOpenConvFile: (f: ConversationFile) => void
  onDownloadArtifact: (a: { filePath: string; title: string }) => void; onSelectWorkspace: (ws: string) => void
  onPickWorkspace: () => void; onClearWorkspace: () => void; t: (k: string, v?: Record<string, unknown>) => string
}

function ChatStageTopBar({ s, layout, plan, currentSideCount, currentSideRunning, conversationFiles, onOpenSideChat, t }: Pick<WorkbenchChatStageProps, 's' | 'layout' | 'plan' | 'currentSideCount' | 'currentSideRunning' | 'conversationFiles' | 'onOpenSideChat' | 't'>): ReactElement {
  const waiting = s.blocks.some((b) => b.kind === 'user_input' && b.status === 'pending')
  return (
    <header className="chat-topbar ds-topbar-surface relative z-10 mt-3 flex min-h-[46px] w-full shrink-0 items-stretch overflow-visible rounded-[24px]">
      <div className="chat-topbar-grid grid w-full min-w-0 items-start gap-2.5 px-3 py-2 sm:px-4 md:pl-5 md:pr-2">
        <div className={`chat-topbar-session flex min-w-0 items-center gap-2.5 ${layout.leftSidebarCollapsed ? 'ds-window-controls-safe-inset' : ''}`}>
          {layout.leftSidebarCollapsed ? <SidebarTitlebarToggleButton onClick={layout.toggleLeftSidebar} title={t('sidebarExpand')} ariaLabel={t('sidebarExpand')} /> : null}
          <SessionHeader compact className="min-w-0 flex-1" /><ThreadTitleGenerateControl threadId={s.activeThreadId} />
        </div>
        <div className="chat-topbar-actions flex min-w-0 flex-wrap items-center justify-end gap-2 self-start">
          {s.busy ? <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${waiting ? 'bg-[color-mix(in_srgb,var(--ds-accent)_12%,transparent)] text-accent' : 'bg-amber-500/16 text-amber-950 dark:text-amber-100'}`}>{t(waiting ? 'waitingForUserInput' : 'running')}</span> : null}
          <WorkbenchBalanceChip />
          <WorkbenchTopBar rightPanelMode={layout.rightPanelMode} onToggleRightPanelMode={layout.toggleRightPanelMode} planPanelEnabled={Boolean(plan.activeGuiPlan)} sideChatCount={currentSideCount} sideChatRunningCount={currentSideRunning} sideChatOpen={s.sidePanel.open} sideChatEnabled={s.runtimeConnection === 'ready' && Boolean(s.activeThreadId)} onOpenSideChat={onOpenSideChat} conversationFileCount={conversationFiles.length} onToggleFilesPanel={() => layout.toggleRightPanelMode('files')} />
        </div>
      </div>
    </header>
  )
}

function ChatStageComposerArea(p: WorkbenchChatStageProps): ReactElement {
  const { s, plan, att, send } = p
  return (
    <div className={`flex justify-center px-2 pt-0 transition-all duration-300 ease-in-out sm:px-4 md:px-6 lg:px-8 ${p.hasMessages ? 'shrink-0 pb-3' : 'flex-1 flex-col items-center justify-center'}`}>
      {!p.hasMessages ? <div className="mb-6 text-center text-2xl font-medium text-ds-muted">我们需要在"{workspaceLabelFromPath(p.activeSkillWorkspace)}"中做什么？</div> : null}
      <FloatingComposer
        workspaceRootOverride={!p.hasMessages ? s.workspaceRoot : undefined} input={p.input} setInput={p.setInput} mode={p.mode} setMode={p.setMode} busy={s.busy} hasActiveWork={s.busy || s.blocks.some(hasPendingRuntimeWork)} runtimeReady={s.runtimeConnection === 'ready'} hasActiveThread={Boolean(s.activeThreadId)}
        composerModel={s.route === 'claw' ? s.clawChannels.find((c) => c.id === s.activeClawChannelId)?.model ?? 'auto' : s.composerModel}
        composerProviderId={s.route === 'claw' ? undefined : s.composerProviderId} composerPickList={s.composerPickList} composerModelGroups={s.composerModelGroups}
        composerReasoningEffort={s.route === 'chat' || s.route === 'claw' ? p.reasoning : undefined}
        onComposerModelChange={(m, prov) => { if (s.route === 'claw' && s.activeClawChannelId) void s.setClawChannelModel(s.activeClawChannelId, m); else s.setComposerModel(m, prov) }}
        onModelMenuOpen={() => { void s.loadComposerModels() }} onComposerReasoningEffortChange={s.route === 'chat' || s.route === 'claw' ? p.setReasoning : undefined}
        draftKey={p.inputKey} restoreDraftResources={(ids) => att.setComposerAttachments((c) => (c.length ? c : ids.map((id) => ({ id }))))} draftBridge={send.draftBridge} onSend={send.handleSend}
        attachments={att.composerAttachments} attachmentUploadEnabled={att.attachmentUploadEnabled} attachmentUploadBusy={att.attachmentUploadBusy} attachmentUploadError={att.attachmentUploadError}
        fileReferenceEnabled={s.route === 'chat'} fileReferences={att.composerFileReferences} webAccessAvailable={att.webAccessAvailable} skillCommands={att.runtimeSkills}
        selectedSkill={s.route === 'chat' ? p.selectedSkill : null} onSelectSkill={p.setSelectedSkill} onRemoveSelectedSkill={() => p.setSelectedSkill(null)}
        onPickAttachments={(f) => void att.handlePickAttachments(f)} onPasteClipboardImage={(o) => void att.handlePasteClipboardImage(o)} onPasteLongText={(txt) => void att.handlePasteLongText(txt)}
        onRemoveAttachment={att.removeComposerAttachment} onAddFileReference={att.addComposerFileReference} onRemoveFileReference={att.removeComposerFileReference}
        quotedRefs={att.composerQuotedRefs} onOpenQuotePicker={() => p.setQuotePickerOpen(true)} onRemoveQuotedRef={(idx) => att.setComposerQuotedRefs((c) => c.filter((_, i) => i !== idx))}
        queuedMessages={s.queuedMessages} onRemoveQueuedMessage={s.removeQueuedMessage} onGuideQueuedMessage={send.handleGuideQueuedMessage}
        onInterrupt={(o) => void s.interrupt(o)} onInterruptAndSend={send.handleInterruptAndSend} onPlanCommand={() => void plan.handleGuiPlanCommand()}
        onBtwCommand={(seed) => { if (seed?.trim()) void s.spawnSideConversation(seed, { carryContext: true }); else p.onOpenSideChat() }}
        threads={!p.hasMessages ? p.codeThreads : undefined} workspaceRoots={!p.hasMessages ? s.codeWorkspaceRoots : undefined}
        onSelectWorkspace={!p.hasMessages ? p.onSelectWorkspace : undefined} onPickWorkspace={!p.hasMessages ? p.onPickWorkspace : undefined} onClearWorkspace={p.onClearWorkspace}
      />
    </div>
  )
}

export function WorkbenchChatStage(p: WorkbenchChatStageProps): ReactElement {
  const { s, layout, plan, att, t } = p
  const renderBanner = (message: string, detail?: string | null, crash?: RuntimeCrashNotice) => (
    <RuntimeBanner key={crash?.key} code={crash?.category} message={message} detail={detail} logPath={p.runtimeLogPath || null} runtimeReady={s.runtimeConnection === 'ready'} stageInsetClass="ds-stage-inset" t={t} onOpenLogDir={typeof window !== 'undefined' && typeof window.dsGui?.openLogDir === 'function' ? () => window.dsGui.openLogDir() : undefined} onOpenSettings={() => s.openSettings('agents')} onRetryConnection={() => void s.probeRuntime('user')} />
  )
  return (
    <>
      {p.runtimeCrashes.map((c) => renderBanner(t('runtimeCrashBurst', { count: c.count, exitCode: c.exitCode, reason: t(c.category === 'runtime_abi_failure' ? 'runtimeCrashAbi' : 'runtimeCrashExit') }), null, c))}
      {s.error && !(s.runtimeConnection !== 'ready' && !s.activeThreadId) ? renderBanner(s.error, s.runtimeErrorDetail) : null}
      {p.upstreamReachability?.status === 'unreachable' ? (
        <UpstreamOfflineBanner
          checking={p.upstreamReachability.checking}
          onRetry={p.upstreamReachability.retry}
          onOpenSettings={() => s.openSettings('agents')}
        />
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="ds-stage-inset flex min-h-0 min-w-0 flex-1">
          <section className="ds-chat-stage ds-drag flex min-h-0 min-w-0 flex-1 flex-col">
            <ChatStageTopBar s={s} layout={layout} plan={plan} currentSideCount={p.currentSideCount} currentSideRunning={p.currentSideRunning} conversationFiles={p.conversationFiles} onOpenSideChat={p.onOpenSideChat} t={t} />
            <div className={p.hasMessages ? 'flex min-h-0 flex-1 flex-col' : 'flex-shrink-0'}>
              <MessageTimeline blocks={s.blocks} liveReasoning={s.liveReasoning} live={s.liveAssistant} activeThreadId={s.activeThreadId} runtimeConnection={s.runtimeConnection} runtimeError={s.error} onRetryConnection={() => void s.probeRuntime('user')} onOpenSettings={() => s.openSettings('agents')} onSelectSuggestion={(txt) => p.setInput(txt)} planActionsBusy={s.busy} onBuildPlan={() => void plan.buildGuiPlan()} onOpenPlan={plan.openGuiPlanPanel} devPreviewCard={s.route === 'chat' && p.latestDevPreviewUrl ? <DevPreviewLaunchCard url={p.latestDevPreviewUrl} opened={layout.rightPanelMode === 'browser'} onOpen={layout.openDevPreview} /> : null} />
            </div>
            <ChatStageComposerArea {...p} />
          </section>
        </div>
        <QuotePickerDialog open={p.quotePickerOpen} onClose={() => p.setQuotePickerOpen(false)} onAdd={(r) => att.setComposerQuotedRefs((c) => [...c, r])} existingCount={att.composerQuotedRefs.length} />
        <WorkbenchRightPane
          visible={layout.rightPanelVisible} overlay={layout.rightPanelOverlay} appsDrawerOpen={p.appsDrawerOpen}
          rightSidebarWidth={layout.rightSidebarWidth} containerWidth={layout.containerWidth} rightResizeMin={layout.rightResizeMin} rightResizeMax={layout.rightResizeMax}
          onBeginResize={layout.beginRightResize} onKeyboardResize={layout.resizeRightWithKeyboard} rightPanelTabs={layout.rightPanelTabs}
          workspaceKey={p.workspaceKey} workspaceRoot={s.workspaceRoot} blocks={s.blocks} devPreviewBlocks={p.devPreviewBlocks} latestDevPreviewUrl={p.latestDevPreviewUrl}
          conversationFiles={p.conversationFiles} artifacts={p.workspaceArtifacts} activeThreadId={s.activeThreadId} filePreviewTarget={layout.filePreviewTarget}
          busy={s.busy} runtimeReady={s.runtimeConnection === 'ready'} sidePanelOpen={s.sidePanel.open}
          onSelectTab={layout.selectRightPanelTab} onCloseTab={layout.closeRightPanelTab} onOpenTabType={layout.openTabOfType} onClosePanel={layout.closeRightPanel}
          onOpenSideChatDraft={() => s.openSideConversationDraft()} onPreviewFile={(path, widen) => { layout.setFilePreviewTarget({ path, workspaceRoot: s.workspaceRoot }); if (widen) layout.setRightSidebarWidth((w) => Math.max(w, 720)); layout.openTabOfType('file', { filePath: path }) }}
          onDownloadArtifact={(a) => void p.onDownloadArtifact(a)} onOpenThread={p.onOpenThread} onOpenConversationFile={p.onOpenConvFile}
          onOpenPlan={plan.openGuiPlanPanel} onBuildPlan={() => void plan.buildGuiPlan()}
        />
        <TerminalPanel onSendToComposer={(sel) => p.setInput((c) => `${c ? `${c}\n` : ''}${sel.split('\n').map((l) => `> ${l}`).join('\n')}\n`)} />
      </div>
    </>
  )
}
