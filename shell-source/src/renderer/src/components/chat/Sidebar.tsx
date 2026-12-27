import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock3, FileText, LayoutGrid, LoaderCircle, Plus, Puzzle, Scale, Settings, Smartphone } from 'lucide-react'
import { SlotOutlet, useSlotEntries } from '../../slots/SlotOutlet'
import { GuiUpdateBadge } from '../sidebar/GuiUpdateBadge'
import type { NormalizedThread, RuntimeConnectionStatus } from '../../agent/types'
import { useChatStore, type SettingsRouteSection } from '../../store/chat-store'
import { ClawSidebarContent } from './SidebarClaw'
import type { ClawImDialogMode } from './SidebarClawDialogHelpers'
import { ClawAddImDialog } from './SidebarClawDialog'
import { ConnectPhoneSidebarPanel } from './ConnectPhoneView'
import { SidebarProjectsSection } from './SidebarProjectsSection'
import { WorkspaceModeTabs } from './WorkspaceModeTabs'
import { SidebarCommandRow, SidebarFrame } from '../sidebar/SidebarPrimitives'
import { DataComplianceSidebarNav, DesensitizeSidebarNav, type DataComplianceSection, type DesensitizeSection } from '../data-compliance/DataCompliancePanel'
import { LegalResearchSidebar } from '../legal-research/LegalResearchSidebar'
import type { ResearchRecord } from '../legal-research/useLegalResearch'
import { DocumentWritingSidebarContent } from '../document-writing/DocumentWritingSidebarContent'
import { getWorkspaceModeView, isAgentWorkspaceView, type SidebarView } from './sidebar-navigation-model'

type Props = {
  threads: NormalizedThread[]; activeThreadId: string | null; activeView: SidebarView
  dataComplianceSection: DataComplianceSection; desensitizeSection: DesensitizeSection
  connectPhoneSidebarOpen: boolean; pluginsActive: boolean; runtimeConnection: RuntimeConnectionStatus
  runtimeReady: boolean; threadSearch: string; showArchivedThreads: boolean; legalResearchRecords: ResearchRecord[]
  activeLegalResearchRecordId: string | null; onThreadSearchChange: (q: string) => void; onShowArchivedThreadsChange: (s: boolean) => void
  onSelectThread: (id: string) => void; onRenameThread: (id: string, title: string) => Promise<void>
  onArchiveThread: (id: string) => Promise<void>; onDeleteThread: (id: string) => Promise<void>; onRestoreThread: (id: string) => Promise<void>
  onNewChat: () => void; onNewChatInWorkspace: (ws: string) => void; onOpenSettings: (section?: SettingsRouteSection) => void
  onOpenPlugins: () => void; onToggleConnectPhone: () => void; onCodeOpen: () => void; onDesensitizeOpen: () => void
  onDesensitizeSectionChange: (s: DesensitizeSection) => void; onDataComplianceOpen: () => void; onDataComplianceSectionChange: (s: DataComplianceSection) => void
  onScheduleOpen: () => void; onDocumentWritingOpen: () => void; onLegalResearchOpen: () => void
  onSelectLegalResearchRecord: (id: string) => void; onDeleteLegalResearchRecord: (id: string) => void
  onClearLegalResearchHistory: () => void; onStopLegalResearch: () => void; onToggleSidebar: () => void
  onApplicationPageOpen?: (key: string) => void
}

function SidebarAgentTopNav({ props, pluginPages, pluginPageId, setPluginPageId, t }: {
  props: Props; pluginPages: ReturnType<typeof useSlotEntries>; pluginPageId: string | null
  setPluginPageId: (k: string | null) => void; t: (k: string) => string
}): ReactElement | null {
  if (!isAgentWorkspaceView(props.activeView)) return null
  const { runtimeReady, runtimeConnection } = props
  return (
    <>
      <SidebarCommandRow icon={<Plus className="h-4 w-4" strokeWidth={2} />} label={t('newAgent')} onClick={runtimeReady ? props.onNewChat : undefined} disabled={!runtimeReady} disabledHint={t('runtimeActionNeedsConnection')} variant="accent" />
      {!runtimeReady && runtimeConnection === 'checking' ? <div className="mx-2 mb-1 mt-1 flex items-start gap-2 rounded-[8px] border border-ds-border-muted bg-ds-subtle px-2.5 py-2 text-[12px] leading-5 text-ds-muted"><LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-accent" strokeWidth={2} /><span className="min-w-0">{t('sidebarAgentStarting')}</span></div> : null}
      {!runtimeReady && runtimeConnection === 'idle' ? <button type="button" onClick={() => props.onOpenSettings('agents')} className="mx-2 mb-1 mt-1 flex w-[calc(100%-16px)] items-start gap-2 rounded-[8px] border border-ds-border-muted bg-ds-subtle px-2.5 py-2 text-left text-[12px] leading-5 text-ds-muted transition hover:text-ds-ink"><Settings className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} /><span className="min-w-0">{t('sidebarAgentNeedsSetup')}</span></button> : null}
      {!runtimeReady && runtimeConnection === 'offline' ? <div className="mx-2 mb-1 mt-1 flex items-start gap-2 rounded-[8px] border border-amber-200 bg-amber-50 px-2.5 py-2 text-[12px] leading-5 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"><LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={2} /><span className="min-w-0">{t('sidebarAgentRetrying')}</span></div> : null}
      <details className="mt-1">
        <summary className="cursor-pointer select-none rounded-md px-3 py-2 text-ds-muted hover:bg-ds-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">全部应用</summary>
        <SidebarCommandRow icon={<FileText className="h-4 w-4" strokeWidth={1.75} />} label={t('documentWriting')} onClick={props.onDocumentWritingOpen} active={props.activeView === 'documentWriting'} />
        <SidebarCommandRow icon={<Scale className="h-4 w-4" strokeWidth={1.75} />} label={t('legalResearch')} onClick={props.onLegalResearchOpen} active={props.activeView === 'legalResearch'} />
        <SidebarCommandRow icon={<LayoutGrid className="h-4 w-4" strokeWidth={1.75} />} label={t('plugins')} onClick={props.onOpenPlugins} active={props.pluginsActive} />
        <SidebarCommandRow icon={<Clock3 className="h-4 w-4" strokeWidth={1.75} />} label={t('schedule')} onClick={props.onScheduleOpen} active={props.activeView === 'schedule'} />
        {pluginPages.filter((e) => !e.decl.settingsTab).map((entry) => {
          let label: string
          try { label = typeof entry.decl.label === 'function' ? entry.decl.label() : (entry.decl.label ?? entry.decl.id) } catch { label = entry.decl.id }
          const key = entry.decl.key ?? entry.decl.id
          return <SidebarCommandRow key={entry.entryId} icon={<Puzzle className="h-4 w-4" strokeWidth={1.75} />} label={label} onClick={() => { if (entry.decl.scope === 'application' && props.onApplicationPageOpen) props.onApplicationPageOpen(key); else setPluginPageId(key) }} active={pluginPageId === key} />
        })}
      </details>
    </>
  )
}

function SidebarMainBody({ props, showPluginPage, pluginPageId, setImDialogMode, locale, t }: {
  props: Props; showPluginPage: boolean; pluginPageId: string | null
  setImDialogMode: (m: ClawImDialogMode | null) => void; locale: string; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const s = useChatStore()
  if (showPluginPage) return <div data-slot-page="" className="ds-no-drag flex min-h-0 flex-1 flex-col px-2 pt-1"><SlotOutlet slot="sidebar.pages" keyedValue={pluginPageId ?? undefined} ownerProps={{ activeThreadId: props.activeThreadId, onSelectThread: props.onSelectThread }} /></div>
  if (props.connectPhoneSidebarOpen) return <ConnectPhoneSidebarPanel channels={s.clawChannels} onAddProvider={async (p, a, c, o) => { await s.addClawChannel(p, a, c, o); props.onToggleConnectPhone() }} onDisconnect={(id) => s.deleteClawChannel(id)} onOpenSettings={() => props.onOpenSettings('claw')} />
  if (props.activeView === 'claw') return <ClawSidebarContent channels={s.clawChannels} activeChannelId={s.activeClawChannelId} activeThreadId={props.activeThreadId} runtimeReady={props.runtimeReady} onSelectChannel={(id) => void s.selectClawChannel(id)} onAddChannel={() => setImDialogMode('add')} onResetChannel={(id) => void s.resetClawChannelSession(id)} onOpenSettings={() => setImDialogMode('edit')} t={t} />
  if (props.activeView === 'documentWriting') return <DocumentWritingSidebarContent />
  if (props.activeView === 'legalResearch') return <LegalResearchSidebar records={props.legalResearchRecords} activeRecordId={props.activeLegalResearchRecordId} onSelectRecord={props.onSelectLegalResearchRecord} onDeleteRecord={props.onDeleteLegalResearchRecord} onClearHistory={props.onClearLegalResearchHistory} onStopResearch={props.onStopLegalResearch} />
  if (props.activeView === 'schedule') return <div className="ds-no-drag flex min-h-0 flex-1 flex-col px-2 pt-1"><div className="px-1 text-[13px] font-medium text-ds-faint">{t('schedule')}</div></div>
  if (props.activeView === 'desensitize') return <DesensitizeSidebarNav activeSection={props.desensitizeSection} onSectionChange={props.onDesensitizeSectionChange} />
  if (props.activeView === 'dataCompliance') return <DataComplianceSidebarNav activeSection={props.dataComplianceSection} onSectionChange={props.onDataComplianceSectionChange} />
  return (
    <SidebarProjectsSection
      threads={props.threads} activeView="chat" activeThreadId={props.activeThreadId} runtimeReady={props.runtimeReady}
      searchQuery={props.threadSearch} showArchived={props.showArchivedThreads} workspaceRoot={s.workspaceRoot}
      workspaceRoots={s.codeWorkspaceRoots} busy={s.busy} watchTurnCompletion={s.watchTurnCompletion}
      unreadThreadIds={s.unreadThreadIds} locale={locale} onPickWorkspace={() => void s.chooseWorkspace()}
      onRemoveWorkspace={s.deleteWorkspace} onCreateThreadInWorkspace={props.onNewChatInWorkspace}
      onSelectThread={props.onSelectThread} onRenameThread={props.onRenameThread} onArchiveThread={props.onArchiveThread}
      onDeleteThread={props.onDeleteThread} onRestoreThread={props.onRestoreThread}
      onSearchQueryChange={props.onThreadSearchChange} onShowArchivedChange={props.onShowArchivedThreadsChange} t={t}
    />
  )
}

export function Sidebar(props: Props): ReactElement {
  const { t, i18n } = useTranslation('common')
  const clawChannels = useChatStore((s) => s.clawChannels), activeClawChannelId = useChatStore((s) => s.activeClawChannelId)
  const addClawChannel = useChatStore((s) => s.addClawChannel), deleteClawChannel = useChatStore((s) => s.deleteClawChannel)
  const [imDialogMode, setImDialogMode] = useState<ClawImDialogMode | null>(null)
  const [pluginPageId, setPluginPageId] = useState<string | null>(null)
  const pluginPages = useSlotEntries('sidebar.pages')
  useEffect(() => { setPluginPageId(null) }, [props.activeView])
  const showPluginPage = pluginPageId != null && pluginPages.some((e) => e.decl.key === pluginPageId)
  const activeClawChannel = useMemo(() => clawChannels.find((c) => c.id === activeClawChannelId) ?? clawChannels[0] ?? null, [clawChannels, activeClawChannelId])

  return (
    <>
      <SidebarFrame
        title={t('appName')} onCollapse={props.onToggleSidebar}
        titlebarContent={<WorkspaceModeTabs activeView={getWorkspaceModeView(props.activeView)} onCodeOpen={props.onCodeOpen} onDesensitizeOpen={props.onDesensitizeOpen} onDataComplianceOpen={props.onDataComplianceOpen} />}
        footer={(
          <div className="space-y-1">
            <div className="px-3 py-1"><SlotOutlet slot="sidebar.identity" /></div>
            <GuiUpdateBadge />
            <SidebarCommandRow icon={<Smartphone className="h-4 w-4" strokeWidth={1.75} />} label={t('claw')} onClick={props.onToggleConnectPhone} active={props.connectPhoneSidebarOpen} variant="footer" />
            <SidebarCommandRow icon={<Settings className="h-4 w-4" strokeWidth={1.75} />} label={t('settings')} onClick={() => props.onOpenSettings('general')} variant="footer" />
          </div>
        )}
      >
        <div className="ds-no-drag flex min-h-0 flex-col overflow-y-auto px-1">
          <SidebarAgentTopNav props={props} pluginPages={pluginPages} pluginPageId={pluginPageId} setPluginPageId={setPluginPageId} t={t} />
        </div>
        <div className={`ds-no-drag mx-1 ${props.activeView === 'documentWriting' ? 'my-1' : 'my-3'}`} />
        <SidebarMainBody props={props} showPluginPage={showPluginPage} pluginPageId={pluginPageId} setImDialogMode={setImDialogMode} locale={i18n.language} t={t} />
      </SidebarFrame>
      {imDialogMode ? <ClawAddImDialog mode={imDialogMode} initialProvider={activeClawChannel?.provider} initialChannelId={imDialogMode === 'edit' ? activeClawChannel?.id : undefined} channels={clawChannels} onClose={() => setImDialogMode(null)} onAddProvider={(p, a, c, o) => addClawChannel(p, a, c, o)} onDeleteChannel={(id) => deleteClawChannel(id)} t={t} /> : null}
    </>
  )
}
