import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BookOpen,
  Clock3,
  FileText,
  LayoutGrid,
  LoaderCircle,
  Plus,
  Puzzle,
  Scale,
  Settings,
  Smartphone
} from 'lucide-react'
import { SlotOutlet, useSlotEntries } from '../../slots/SlotOutlet'
import { GuiUpdateBadge } from '../sidebar/GuiUpdateBadge'
import type { NormalizedThread, RuntimeConnectionStatus } from '../../agent/types'
import { useChatStore, type SettingsRouteSection } from '../../store/chat-store'
import type {
  ClawImChannelV1,
} from '@shared/app-settings'
import {
  ClawSidebarContent
} from './SidebarClaw'
import type { ClawImDialogMode } from './SidebarClawDialogHelpers'
import { ClawAddImDialog } from './SidebarClawDialog'
import { ConnectPhoneSidebarPanel } from './ConnectPhoneView'
import { SidebarProjectsSection } from './SidebarProjectsSection'
import { WorkspaceModeTabs } from './WorkspaceModeTabs'
import {
  SidebarCommandRow,
  SidebarFrame
} from '../sidebar/SidebarPrimitives'
import {
  DataComplianceSidebarNav,
  DesensitizeSidebarNav,
  type DataComplianceSection,
  type DesensitizeSection
} from '../data-compliance/DataCompliancePanel'
import { LegalResearchSidebar } from '../legal-research/LegalResearchSidebar'
import type { ResearchRecord } from '../legal-research/useLegalResearch'
import { DocumentWritingSidebarContent } from '../document-writing/DocumentWritingSidebarContent'
import {
  getWorkspaceModeView,
  isAgentWorkspaceView,
  type SidebarView
} from './sidebar-navigation-model'

type Props = {
  threads: NormalizedThread[]
  activeThreadId: string | null
  activeView: SidebarView
  dataComplianceSection: DataComplianceSection
  desensitizeSection: DesensitizeSection
  connectPhoneSidebarOpen: boolean
  pluginsActive: boolean
  runtimeConnection: RuntimeConnectionStatus
  runtimeReady: boolean
  threadSearch: string
  showArchivedThreads: boolean
  legalResearchRecords: ResearchRecord[]
  activeLegalResearchRecordId: string | null
  onThreadSearchChange: (query: string) => void
  onShowArchivedThreadsChange: (show: boolean) => void
  onSelectThread: (id: string) => void
  onRenameThread: (id: string, title: string) => Promise<void>
  onArchiveThread: (id: string) => Promise<void>
  onDeleteThread: (id: string) => Promise<void>
  onRestoreThread: (id: string) => Promise<void>
  onNewChat: () => void
  onNewChatInWorkspace: (workspaceRoot: string) => void
  onOpenSettings: (section?: SettingsRouteSection) => void
  onOpenPlugins: () => void
  onToggleConnectPhone: () => void
  onCodeOpen: () => void
  onDesensitizeOpen: () => void
  onDesensitizeSectionChange: (section: DesensitizeSection) => void
  onDataComplianceOpen: () => void
  onDataComplianceSectionChange: (section: DataComplianceSection) => void
  onScheduleOpen: () => void
  onDocumentWritingOpen: () => void
  onLegalResearchOpen: () => void
  onSelectLegalResearchRecord: (id: string) => void
  onDeleteLegalResearchRecord: (id: string) => void
  onClearLegalResearchHistory: () => void
  onStopLegalResearch: () => void
  onToggleSidebar: () => void
  onApplicationPageOpen?: (key: string) => void
}

export function Sidebar({
  onApplicationPageOpen,
  threads,
  activeThreadId,
  activeView,
  dataComplianceSection,
  desensitizeSection,
  connectPhoneSidebarOpen,
  pluginsActive,
  runtimeConnection,
  runtimeReady,
  threadSearch,
  showArchivedThreads,
  legalResearchRecords,
  activeLegalResearchRecordId,
  onThreadSearchChange,
  onShowArchivedThreadsChange,
  onSelectThread,
  onRenameThread,
  onArchiveThread,
  onDeleteThread,
  onRestoreThread,
  onNewChat,
  onNewChatInWorkspace,
  onOpenSettings,
  onOpenPlugins,
  onToggleConnectPhone,
  onCodeOpen,
  onDesensitizeOpen,
  onDesensitizeSectionChange,
  onDataComplianceOpen,
  onDataComplianceSectionChange,
  onScheduleOpen,
  onDocumentWritingOpen,
  onLegalResearchOpen,
  onSelectLegalResearchRecord,
  onDeleteLegalResearchRecord,
  onClearLegalResearchHistory,
  onStopLegalResearch,
  onToggleSidebar
}: Props): ReactElement {
  const { t, i18n } = useTranslation('common')
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const codeWorkspaceRoots = useChatStore((s) => s.codeWorkspaceRoots)
  const chooseWorkspace = useChatStore((s) => s.chooseWorkspace)
  const deleteWorkspace = useChatStore((s) => s.deleteWorkspace)
  const busy = useChatStore((s) => s.busy)
  const watchTurnCompletion = useChatStore((s) => s.watchTurnCompletion)
  const unreadThreadIds = useChatStore((s) => s.unreadThreadIds)
  const clawChannels = useChatStore((s) => s.clawChannels)
  const activeClawChannelId = useChatStore((s) => s.activeClawChannelId)
  const selectClawChannel = useChatStore((s) => s.selectClawChannel)
  const addClawChannel = useChatStore((s) => s.addClawChannel)
  const deleteClawChannel = useChatStore((s) => s.deleteClawChannel)
  const resetClawChannelSession = useChatStore((s) => s.resetClawChannelSession)

  const [imDialogMode, setImDialogMode] = useState<ClawImDialogMode | null>(null)
  // 批4-01（issue #4 项 1）SLOT-3 侧栏页：插件一级页行 + 整页内容换装
  // （design.md §7.2 sidebar.pages）。激活态 Sidebar 本地受管：点插件页行
  // → 覆盖内容区；点任一内置行 → activeView 变化 → effect 复位（宿主管
  // 选中态/滑行高亮，§7.2）。
  const [pluginPageId, setPluginPageId] = useState<string | null>(null)
  const pluginPages = useSlotEntries('sidebar.pages')
  useEffect(() => {
    setPluginPageId(null)
  }, [activeView])
  const showPluginPage = pluginPageId != null && pluginPages.some((e) => e.decl.key === pluginPageId)
  // #195：idle（未配 Key、boot 不调度探针）≠ 启动中——「正在启动」只留给
  // checking；idle 说人话并指去设置，否则关掉首配向导后侧栏在空转撒谎。
  const showAgentStartingHint = !runtimeReady && runtimeConnection === 'checking'
  const showAgentSetupHint = !runtimeReady && runtimeConnection === 'idle'
  const showAgentRetryingHint = !runtimeReady && runtimeConnection === 'offline'

  const activeClawChannel = useMemo(
    () => clawChannels.find((channel) => channel.id === activeClawChannelId) ?? clawChannels[0] ?? null,
    [clawChannels, activeClawChannelId]
  )

  return (
    <>
    <SidebarFrame
      title={t('appName')}
      onCollapse={onToggleSidebar}
      titlebarContent={
        <WorkspaceModeTabs
          activeView={getWorkspaceModeView(activeView)}
          onCodeOpen={onCodeOpen}
          onDesensitizeOpen={onDesensitizeOpen}
          onDataComplianceOpen={onDataComplianceOpen}
        />
      }
      footer={
        <div className="space-y-1">
          <div className="px-3 py-1"><SlotOutlet slot="sidebar.identity" /></div>
          <GuiUpdateBadge />
          <SidebarCommandRow
            icon={<Smartphone className="h-4 w-4" strokeWidth={1.75} />}
            label={t('claw')}
            onClick={onToggleConnectPhone}
            active={connectPhoneSidebarOpen}
            variant="footer"
          />
          <SidebarCommandRow
            icon={<Settings className="h-4 w-4" strokeWidth={1.75} />}
            label={t('settings')}
            onClick={() => onOpenSettings('general')}
            variant="footer"
          />
        </div>
      }
    >
      {/* #210：顶块是普通 flex 项时 min 高度地板=内容高，披露展开＋插件页行多时
          顶块吃光侧栏高度，下方 flex-1 内容区（文书写作模板库等）被压到 0 高。
          收敛为可滚动区：空间不足时顶块内部滚让位，下方内容区始终有高度。 */}
      <div className="ds-no-drag flex min-h-0 flex-col overflow-y-auto px-1">
        {isAgentWorkspaceView(activeView) ? (
          <>
            <SidebarCommandRow
              icon={<Plus className="h-4 w-4" strokeWidth={2} />}
              label={t('newAgent')}
              onClick={runtimeReady ? onNewChat : undefined}
              disabled={!runtimeReady}
              disabledHint={t('runtimeActionNeedsConnection')}
              variant="accent"
            />
            {showAgentStartingHint ? (
              <div className="mx-2 mb-1 mt-1 flex items-start gap-2 rounded-[8px] border border-ds-border-muted bg-ds-subtle px-2.5 py-2 text-[12px] leading-5 text-ds-muted">
                <LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-accent" strokeWidth={2} />
                <span className="min-w-0">{t('sidebarAgentStarting')}</span>
              </div>
            ) : null}
            {showAgentSetupHint ? (
              <button
                type="button"
                onClick={() => onOpenSettings('agents')}
                className="mx-2 mb-1 mt-1 flex w-[calc(100%-16px)] items-start gap-2 rounded-[8px] border border-ds-border-muted bg-ds-subtle px-2.5 py-2 text-left text-[12px] leading-5 text-ds-muted transition hover:text-ds-ink"
              >
                <Settings className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
                <span className="min-w-0">{t('sidebarAgentNeedsSetup')}</span>
              </button>
            ) : null}
            {showAgentRetryingHint ? (
              <div className="mx-2 mb-1 mt-1 flex items-start gap-2 rounded-[8px] border border-amber-200 bg-amber-50 px-2.5 py-2 text-[12px] leading-5 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={2} />
                <span className="min-w-0">{t('sidebarAgentRetrying')}</span>
              </div>
            ) : null}
            <details className="mt-1">
              <summary className="cursor-pointer select-none rounded-md px-3 py-2 text-ds-muted hover:bg-ds-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                全部应用
              </summary>
            <SidebarCommandRow
              icon={<FileText className="h-4 w-4" strokeWidth={1.75} />}
              label={t('documentWriting')}
              onClick={onDocumentWritingOpen}
              active={activeView === 'documentWriting'}
            />
            <SidebarCommandRow
              icon={<Scale className="h-4 w-4" strokeWidth={1.75} />}
              label={t('legalResearch')}
              onClick={onLegalResearchOpen}
              active={activeView === 'legalResearch'}
            />
            <SidebarCommandRow
              icon={<LayoutGrid className="h-4 w-4" strokeWidth={1.75} />}
              label={t('plugins')}
              onClick={onOpenPlugins}
              active={pluginsActive}
            />
            <SidebarCommandRow
              icon={<Clock3 className="h-4 w-4" strokeWidth={1.75} />}
              label={t('schedule')}
              onClick={onScheduleOpen}
              active={activeView === 'schedule'}
            />
            {/* 批4-01（issue #4 项 1）SLOT-3：插件一级侧栏页行（§7.2——一行
                命令行 + 整页内容组件；宿主管选中态，页体经 keyed outlet 换装） */}
            {pluginPages.filter(entry => !entry.decl.settingsTab).map((entry) => {
              // PIT #59（RV-12）：decl.label() 是插件回调，本行求值属 Sidebar
              // 自身 render，不在 SlotOutlet 的 SlotErrorBoundary 子树内——
              // 抛错会一路塌到 AppShell 级 AppErrorBoundary（整壳降级）。
              // 求值处捕获 + 稳定 fallback（宿主自有 decl.id，不经插件回调）：
              // 只有该导航行降级，侧栏与聊天照常。
              let label: string
              try {
                label = typeof entry.decl.label === 'function' ? entry.decl.label() : (entry.decl.label ?? entry.decl.id)
              } catch {
                label = entry.decl.id
              }
              return (
                <SidebarCommandRow
                  key={entry.entryId}
                  icon={<Puzzle className="h-4 w-4" strokeWidth={1.75} />}
                  label={label}
                  onClick={() => {
                    const key = entry.decl.key ?? entry.decl.id
                    if (entry.decl.scope === 'application' && onApplicationPageOpen) onApplicationPageOpen(key)
                    else setPluginPageId(key)
                  }}
                  active={pluginPageId === (entry.decl.key ?? entry.decl.id)}
                />
              )
            })}
            </details>
          </>
        ) : null}
      </div>

      <div className={`ds-no-drag mx-1 ${activeView === 'documentWriting' ? 'my-1' : 'my-3'}`} />

      {showPluginPage ? (
        /* 批4-01 SLOT-3 页体：插件整页内容组件（keyed by decl.key） */
        <div data-slot-page="" className="ds-no-drag flex min-h-0 flex-1 flex-col px-2 pt-1">
          <SlotOutlet slot="sidebar.pages" keyedValue={pluginPageId ?? undefined} ownerProps={{ activeThreadId, onSelectThread }} />
        </div>
      ) : connectPhoneSidebarOpen ? (
        <ConnectPhoneSidebarPanel
          channels={clawChannels}
          onAddProvider={async (provider, agentProfile, platformCredential, options) => {
            await addClawChannel(provider, agentProfile, platformCredential, options)
            onToggleConnectPhone()
          }}
          onDisconnect={(channelId) => deleteClawChannel(channelId)}
          onOpenSettings={() => onOpenSettings('claw')}
        />
      ) : activeView === 'claw' ? (
        <ClawSidebarContent
          channels={clawChannels}
          activeChannelId={activeClawChannelId}
          activeThreadId={activeThreadId}
          runtimeReady={runtimeReady}
          onSelectChannel={(channelId) => void selectClawChannel(channelId)}
          onAddChannel={() => setImDialogMode('add')}
          onResetChannel={(channelId) => void resetClawChannelSession(channelId)}
          onOpenSettings={() => setImDialogMode('edit')}
          t={t}
        />
      ) : activeView === 'documentWriting' ? (
        <DocumentWritingSidebarContent />
      ) : activeView === 'legalResearch' ? (
        <LegalResearchSidebar
          records={legalResearchRecords}
          activeRecordId={activeLegalResearchRecordId}
          onSelectRecord={onSelectLegalResearchRecord}
          onDeleteRecord={onDeleteLegalResearchRecord}
          onClearHistory={onClearLegalResearchHistory}
          onStopResearch={onStopLegalResearch}
        />
      ) : activeView === 'schedule' ? (
        <div className="ds-no-drag flex min-h-0 flex-1 flex-col px-2 pt-1">
          <div className="px-1 text-[13px] font-medium text-ds-faint">
            {t('schedule')}
          </div>
        </div>
      ) : activeView === 'desensitize' ? (
        <DesensitizeSidebarNav
          activeSection={desensitizeSection}
          onSectionChange={onDesensitizeSectionChange}
        />
      ) : activeView === 'dataCompliance' ? (
        <DataComplianceSidebarNav
          activeSection={dataComplianceSection}
          onSectionChange={onDataComplianceSectionChange}
        />
      ) : (
      <SidebarProjectsSection
        threads={threads}
        activeView="chat"
        activeThreadId={activeThreadId}
        runtimeReady={runtimeReady}
        searchQuery={threadSearch}
        showArchived={showArchivedThreads}
        workspaceRoot={workspaceRoot}
        workspaceRoots={codeWorkspaceRoots}
        busy={busy}
        watchTurnCompletion={watchTurnCompletion}
        unreadThreadIds={unreadThreadIds}
        locale={i18n.language}
        onPickWorkspace={() => void chooseWorkspace()}
        onRemoveWorkspace={deleteWorkspace}
        onCreateThreadInWorkspace={onNewChatInWorkspace}
        onSelectThread={onSelectThread}
        onRenameThread={onRenameThread}
        onArchiveThread={onArchiveThread}
        onDeleteThread={onDeleteThread}
        onRestoreThread={onRestoreThread}
        onSearchQueryChange={onThreadSearchChange}
        onShowArchivedChange={onShowArchivedThreadsChange}
        t={t}
      />
      )}

    </SidebarFrame>

    {imDialogMode ? (
      <ClawAddImDialog
        mode={imDialogMode}
        initialProvider={activeClawChannel?.provider}
        initialChannelId={imDialogMode === 'edit' ? activeClawChannel?.id : undefined}
        channels={clawChannels}
        onClose={() => setImDialogMode(null)}
        onAddProvider={(provider, agentProfile, platformCredential, options) =>
          addClawChannel(provider, agentProfile, platformCredential, options)
        }
        onDeleteChannel={(channelId) => deleteClawChannel(channelId)}
        t={t}
      />
    ) : null}
    </>
  )
}
