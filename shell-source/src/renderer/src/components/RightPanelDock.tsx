import { lazy, Suspense, useMemo, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { FileEdit, Files, Globe2, ListTodo, MessageCircleMore, Package, Plus, X } from 'lucide-react'
import type { WorkspaceFileTarget } from '@shared/workspace-file'
import type { ChatBlock } from '../agent/types'
import type { ConversationFile } from '../lib/conversation-files'
import type { ArtifactEntry } from '../lib/artifact-index'
import {
  launcherColumnsForWidth,
  visibleTabsForWorkspace,
  type RightPanelTab,
  type RightPanelTabType
} from '../lib/right-panel-tabs'

const ChangeInspector = lazy(() =>
  import('./ChangeInspector').then((module) => ({ default: module.ChangeInspector }))
)
const DevBrowserPanel = lazy(() =>
  import('./DevBrowserPanel').then((module) => ({ default: module.DevBrowserPanel }))
)
const WorkspaceFilePreviewPanel = lazy(() =>
  import('./WorkspaceFilePreviewPanel').then((module) => ({
    default: module.WorkspaceFilePreviewPanel
  }))
)
const WorkspaceFileTreePanel = lazy(() =>
  import('./WorkspaceFileTreePanel').then((module) => ({
    default: module.WorkspaceFileTreePanel
  }))
)
const ConversationFilesPanel = lazy(() =>
  import('./ConversationFilesPanel').then((module) => ({
    default: module.ConversationFilesPanel
  }))
)
const PlanPanel = lazy(() =>
  import('./plan/PlanPanel').then((module) => ({ default: module.PlanPanel }))
)
const TodoPanel = lazy(() =>
  import('./todo/TodoPanel').then((module) => ({ default: module.TodoPanel }))
)
const ArtifactsPanel = lazy(() =>
  import('./ArtifactsPanel').then((module) => ({ default: module.ArtifactsPanel }))
)
const SideConversationPanel = lazy(() =>
  import('./chat/SideConversationPanel').then((module) => ({
    default: module.SideConversationPanel
  }))
)

const TAB_TYPE_LABELS: Record<RightPanelTabType, string> = {
  side: '侧边对话',
  files: '文件',
  browser: '浏览器',
  artifacts: '产物',
  todo: 'Todo',
  changes: '变更',
  plan: '计划',
  file: '预览'
}

function tabTypeIcon(type: RightPanelTabType): ReactElement {
  const className = 'h-3.5 w-3.5'
  const strokeWidth = 1.75
  switch (type) {
    case 'side':
      return <MessageCircleMore className={className} strokeWidth={strokeWidth} />
    case 'files':
    case 'file':
      return <Files className={className} strokeWidth={strokeWidth} />
    case 'browser':
      return <Globe2 className={className} strokeWidth={strokeWidth} />
    case 'artifacts':
      return <Package className={className} strokeWidth={strokeWidth} />
    case 'todo':
      return <ListTodo className={className} strokeWidth={strokeWidth} />
    case 'changes':
    case 'plan':
      return <FileEdit className={className} strokeWidth={strokeWidth} />
  }
}

type LauncherItem = { type: Exclude<RightPanelTabType, 'file'>; label: string; enabled: boolean; badge?: number }

type Props = {
  /** 全量 tab 集（宿主持有；本组件按工作区过滤展示）。 */
  tabs: RightPanelTab[]
  activeTabId: string | null
  workspaceRoot: string
  /** 面板容器实际宽度（px）——36rem 启动页断点与窄栏切换判定。 */
  panelWidthPx: number
  onSelectTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onOpenTabType: (type: Exclude<RightPanelTabType, 'file'>, extras?: { filePath?: string }) => void
  onClosePanel: () => void
  // —— tab 体所需宿主面（透传） ——
  blocks: ChatBlock[]
  devPreviewBlocks: ChatBlock[]
  latestDevPreviewUrl: string | null
  conversationFiles: ConversationFile[]
  artifacts: ArtifactEntry[]
  activeThreadId: string | null
  filePreviewTarget: WorkspaceFileTarget | null
  workspaceRootRaw: string
  busy: boolean
  runtimeReady: boolean
  sidePanelOpen: boolean
  onOpenSideChatDraft: () => void
  onPreviewArtifact: (artifact: ArtifactEntry) => void
  onDownloadArtifact: (artifact: ArtifactEntry) => void
  onBackToArtifactTask: (artifact: ArtifactEntry) => void
  onOpenWorkspaceFile: (path: string) => void
  onOpenConversationFile: (file: ConversationFile) => void
  onOpenPlan: () => void
  onBuildPlan: () => void
}

/**
 * #150 U1 右栏容器：多 tab 面板系统（净室，形状按 ZCode 工作区面板收敛）。
 * - tab 栏：总览（启动页）+ 已开 tab + 关闭；关闭键在选中/悬停/焦点时可达。
 * - 启动页：侧边对话第一个可用项，其后文件、浏览器、产物；36rem 断点切
 *   单列/双列（行距 4px、列距 32px）。
 * - workspace 作用域：tab 按归属工作区过滤，另一案件面板不串栏。
 * - 重启不复活：tab 纯内存态（openTab 全在会话内），重启从启动页开始。
 */
export function RightPanelDock({
  tabs,
  activeTabId,
  workspaceRoot,
  panelWidthPx,
  onSelectTab,
  onCloseTab,
  onOpenTabType,
  onClosePanel,
  blocks,
  devPreviewBlocks,
  latestDevPreviewUrl,
  conversationFiles,
  artifacts,
  activeThreadId,
  filePreviewTarget,
  workspaceRootRaw,
  busy,
  runtimeReady,
  sidePanelOpen,
  onOpenSideChatDraft,
  onPreviewArtifact,
  onDownloadArtifact,
  onBackToArtifactTask,
  onOpenWorkspaceFile,
  onOpenConversationFile,
  onOpenPlan,
  onBuildPlan
}: Props): ReactElement {
  const { t } = useTranslation('common')
  const visibleTabs = useMemo(() => visibleTabsForWorkspace(tabs, workspaceRoot), [tabs, workspaceRoot])
  const activeTab = visibleTabs.find((tab) => tab.id === activeTabId) ?? null
  const columns = launcherColumnsForWidth(panelWidthPx)

  const launcherItems: LauncherItem[] = [
    { type: 'side', label: t('rightPanelTabSide'), enabled: runtimeReady && Boolean(activeThreadId) },
    { type: 'files', label: t('rightPanelTabFiles'), enabled: Boolean(workspaceRoot), badge: conversationFiles.length },
    { type: 'browser', label: t('rightPanelTabBrowser'), enabled: true, badge: latestDevPreviewUrl ? 1 : 0 },
    { type: 'artifacts', label: t('rightPanelTabArtifacts'), enabled: true, badge: artifacts.length },
    { type: 'todo', label: t('rightPanelTodo'), enabled: true },
    { type: 'changes', label: t('rightPanelChanges'), enabled: true }
  ]

  const renderTabBody = (): ReactElement => {
    if (!activeTab) {
      return (
        <div className="flex h-full min-h-0 w-full flex-col overflow-auto bg-ds-sidebar" data-u1-launcher="true">
          <div className="flex h-[50px] shrink-0 items-center gap-2 border-b border-ds-border-muted px-3">
            <div className="min-w-0 flex-1 text-[14px] font-semibold text-ds-ink">{t('rightPanelLauncherTitle')}</div>
            <button
              type="button"
              onClick={onClosePanel}
              className="ds-code-sidebar-icon-button"
              aria-label={t('rightPanelCollapse')}
              title={t('rightPanelCollapse')}
            >
              <X className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>
          <div
            className="grid min-h-0 flex-1 content-start gap-1 p-4"
            style={{
              gridTemplateColumns: columns === 2 ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)',
              gap: '4px 32px'
            }}
            role="listbox"
            aria-label={t('rightPanelLauncherTitle')}
          >
            {launcherItems.map((item) => (
              <button
                key={item.type}
                type="button"
                role="option"
                aria-disabled={!item.enabled}
                onClick={() => item.enabled && onOpenTabType(item.type)}
                className={`flex min-h-[72px] flex-col items-start justify-center gap-1.5 rounded-[12px] border border-ds-border-muted bg-ds-card px-3 py-3 text-left transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-50`}
                disabled={!item.enabled}
                title={item.enabled ? item.label : t('rightPanelTabUnavailable')}
              >
                <span className="flex items-center gap-2 text-[13.5px] font-medium text-ds-ink">
                  {tabTypeIcon(item.type)}
                  {item.label}
                </span>
                {item.badge ? (
                  <span className="text-[11px] text-ds-faint">{item.badge}</span>
                ) : null}
              </button>
            ))}
            <button
              type="button"
              onClick={onOpenSideChatDraft}
              className="flex min-h-[72px] flex-col items-start justify-center gap-1.5 rounded-[12px] border border-dashed border-ds-border-muted px-3 py-3 text-left text-ds-faint transition hover:bg-ds-hover hover:text-ds-muted"
              disabled={!runtimeReady || !activeThreadId}
              title={t('sidePanelNew')}
            >
              <span className="flex items-center gap-2 text-[13.5px] font-medium">
                <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />
                {t('sidePanelNew')}
              </span>
            </button>
          </div>
        </div>
      )
    }
    const bodyClass = 'h-full max-h-full w-full flex-col'
    switch (activeTab.type) {
      case 'side':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            <SideConversationPanel embedded className={bodyClass} />
          </Suspense>
        )
      case 'files':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            {panelWidthPx >= 384 ? (
              <div className="flex h-full min-h-0 w-full">
                <WorkspaceFileTreePanel
                  workspaceRoot={workspaceRoot}
                  className="min-w-0 flex-1"
                  conversationFiles={conversationFiles}
                  onOpenWorkspaceFile={(path) => onOpenWorkspaceFile(path)}
                  onOpenConversationFile={onOpenConversationFile}
                  onClose={onClosePanel}
                />
              </div>
            ) : (
              // 窄栏（<24rem）紧凑浏览：预览链为主，目录树由「对话文件」组承接
              // （v3：文件面板小于 24rem 在树和当前预览间切换）。
              <ConversationFilesPanel
                files={conversationFiles}
                activeThreadId={activeThreadId}
                workspaceRoot={workspaceRoot}
                className={bodyClass}
                onClose={onClosePanel}
                onOpenWorkspaceFile={onOpenWorkspaceFile}
              />
            )}
          </Suspense>
        )
      case 'browser':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            <DevBrowserPanel
              blocks={devPreviewBlocks}
              preferredUrl={latestDevPreviewUrl}
              className={bodyClass}
              onCollapse={onClosePanel}
            />
          </Suspense>
        )
      case 'artifacts':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            <ArtifactsPanel
              artifacts={artifacts}
              activeThreadId={activeThreadId}
              className={bodyClass}
              onPreview={onPreviewArtifact}
              onDownload={onDownloadArtifact}
              onBackToTask={onBackToArtifactTask}
            />
          </Suspense>
        )
      case 'todo':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            <TodoPanel className="h-full max-h-full w-full" onCollapse={onClosePanel} onOpenPlan={onOpenPlan} />
          </Suspense>
        )
      case 'changes':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            <ChangeInspector blocks={blocks} className={bodyClass} onCollapse={onClosePanel} />
          </Suspense>
        )
      case 'plan':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            <PlanPanel
              workspaceRoot={workspaceRootRaw}
              activeThreadId={activeThreadId}
              runtimeReady={runtimeReady}
              busy={busy}
              className="h-full max-h-full w-full"
              onCollapse={onClosePanel}
              onBuildPlan={onBuildPlan}
            />
          </Suspense>
        )
      case 'file':
        return (
          <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>
            <WorkspaceFilePreviewPanel
              target={filePreviewTarget}
              workspaceRoot={workspaceRoot}
              className={bodyClass}
              onClose={onClosePanel}
              onBack={() => onOpenTabType('files')}
            />
          </Suspense>
        )
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden" data-u1-right-dock="true">
      <div
        className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-ds-border-muted bg-ds-sidebar px-1"
        role="tablist"
        aria-label={t('rightPanelLauncherTitle')}
        data-u1-tabbar="true"
      >
        {visibleTabs.map((tab) => {
          const selected = tab.id === activeTab?.id
          const sideOrdinal = tab.type === 'side' ? sideOrdinalOf(tab, tabs) : null
          const label = sideOrdinal !== null ? t('sidePanelTabTitle', { ordinal: sideOrdinal }) : TAB_TYPE_LABELS[tab.type]
          return (
            <div
              key={tab.id}
              className={`group/tab relative flex h-7 min-w-[60px] shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] transition-colors duration-150 ${
                selected
                  ? 'bg-ds-card text-ds-ink'
                  : 'text-ds-muted hover:bg-ds-hover'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectTab(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-1"
                title={label}
              >
                {tabTypeIcon(tab.type)}
                <span className="min-w-0 truncate">{label}</span>
              </button>
              <button
                type="button"
                onClick={() => onCloseTab(tab.id)}
                aria-label={`${t('rightPanelCloseTab')}：${label}`}
                title={t('rightPanelCloseTab')}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-0 transition group-hover/tab:opacity-100 focus-visible:opacity-100 data-[selected=true]:opacity-100"
                data-selected={selected}
              >
                <X className="h-3 w-3" strokeWidth={2} />
              </button>
            </div>
          )
        })}
        <button
          type="button"
          onClick={onClosePanel}
          aria-label={t('rightPanelCollapse')}
          title={t('rightPanelCollapse')}
          className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
      </div>
      <div className="min-h-0 flex-1" role="tabpanel">
        {renderTabBody()}
      </div>
    </div>
  )
}

/** side tab 同工作区开启序号（1..N，按 tab openedAt 升序；与面板 createdAt 序同源
 * ——同父会话都按时间序）。 */
function sideOrdinalOf(tab: RightPanelTab, tabs: RightPanelTab[]): number {
  const sideTabs = tabs.filter((candidate) => candidate.type === 'side' && candidate.workspace === tab.workspace)
  const ordered = [...sideTabs].sort((a, b) => a.openedAt - b.openedAt)
  const ordinal = ordered.findIndex((candidate) => candidate.id === tab.id) + 1
  return ordinal > 0 ? ordinal : 1
}
