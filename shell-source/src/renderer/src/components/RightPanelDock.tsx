import { lazy, Suspense, useMemo, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { FileEdit, Files, Globe2, ListTodo, MessageCircleMore, Package, Plus, X } from 'lucide-react'
import type { WorkspaceFileTarget } from '@shared/workspace-file'
import type { ChatBlock } from '../agent/types'
import type { ConversationFile } from '../lib/conversation-files'
import type { ArtifactEntry } from '../lib/artifact-index'
import { launcherColumnsForWidth, visibleTabsForWorkspace, type RightPanelTab, type RightPanelTabType } from '../lib/right-panel-tabs'

const ChangeInspector = lazy(() => import('./ChangeInspector').then((m) => ({ default: m.ChangeInspector })))
const DevBrowserPanel = lazy(() => import('./DevBrowserPanel').then((m) => ({ default: m.DevBrowserPanel })))
const WorkspaceFilePreviewPanel = lazy(() => import('./WorkspaceFilePreviewPanel').then((m) => ({ default: m.WorkspaceFilePreviewPanel })))
const WorkspaceFileTreePanel = lazy(() => import('./WorkspaceFileTreePanel').then((m) => ({ default: m.WorkspaceFileTreePanel })))
const ConversationFilesPanel = lazy(() => import('./ConversationFilesPanel').then((m) => ({ default: m.ConversationFilesPanel })))
const PlanPanel = lazy(() => import('./plan/PlanPanel').then((m) => ({ default: m.PlanPanel })))
const TodoPanel = lazy(() => import('./todo/TodoPanel').then((m) => ({ default: m.TodoPanel })))
const ArtifactsPanel = lazy(() => import('./ArtifactsPanel').then((m) => ({ default: m.ArtifactsPanel })))
const SideConversationPanel = lazy(() => import('./chat/SideConversationPanel').then((m) => ({ default: m.SideConversationPanel })))

const TAB_TYPE_LABELS: Record<RightPanelTabType, string> = { side: '侧边对话', files: '文件', browser: '浏览器', artifacts: '产物', todo: 'Todo', changes: '变更', plan: '计划', file: '预览' }

function tabTypeIcon(type: RightPanelTabType): ReactElement {
  const cls = 'h-3.5 w-3.5', sw = 1.75
  if (type === 'side') return <MessageCircleMore className={cls} strokeWidth={sw} />
  if (type === 'files' || type === 'file') return <Files className={cls} strokeWidth={sw} />
  if (type === 'browser') return <Globe2 className={cls} strokeWidth={sw} />
  if (type === 'artifacts') return <Package className={cls} strokeWidth={sw} />
  if (type === 'todo') return <ListTodo className={cls} strokeWidth={sw} />
  return <FileEdit className={cls} strokeWidth={sw} />
}

type LauncherItem = { type: Exclude<RightPanelTabType, 'file'>; label: string; enabled: boolean; badge?: number }
type Props = {
  tabs: RightPanelTab[]; activeTabId: string | null; workspaceRoot: string; panelWidthPx: number
  onSelectTab: (tabId: string) => void; onCloseTab: (tabId: string) => void
  onOpenTabType: (type: Exclude<RightPanelTabType, 'file'>, extras?: { filePath?: string }) => void
  onClosePanel: () => void; blocks: ChatBlock[]; devPreviewBlocks: ChatBlock[]; latestDevPreviewUrl: string | null
  conversationFiles: ConversationFile[]; artifacts: ArtifactEntry[]; activeThreadId: string | null
  filePreviewTarget: WorkspaceFileTarget | null; workspaceRootRaw: string; busy: boolean; runtimeReady: boolean
  sidePanelOpen: boolean; onOpenSideChatDraft: () => void; onPreviewArtifact: (a: ArtifactEntry) => void
  onDownloadArtifact: (a: ArtifactEntry) => void; onBackToArtifactTask: (a: ArtifactEntry) => void
  onOpenWorkspaceFile: (path: string) => void; onOpenConversationFile: (file: ConversationFile) => void
  onOpenPlan: () => void; onBuildPlan: () => void
}

function sideOrdinalOf(tab: RightPanelTab, tabs: RightPanelTab[]): number {
  const ordered = tabs.filter((c) => c.type === 'side' && c.workspace === tab.workspace).sort((a, b) => a.openedAt - b.openedAt)
  const ordinal = ordered.findIndex((c) => c.id === tab.id) + 1
  return ordinal > 0 ? ordinal : 1
}

function RightPanelLauncher({ props, columns, t }: { props: Props; columns: number; t: (k: string) => string }): ReactElement {
  const items: LauncherItem[] = [
    { type: 'side', label: t('rightPanelTabSide'), enabled: props.runtimeReady && Boolean(props.activeThreadId) },
    { type: 'files', label: t('rightPanelTabFiles'), enabled: Boolean(props.workspaceRoot), badge: props.conversationFiles.length },
    { type: 'browser', label: t('rightPanelTabBrowser'), enabled: true, badge: props.latestDevPreviewUrl ? 1 : 0 },
    { type: 'artifacts', label: t('rightPanelTabArtifacts'), enabled: true, badge: props.artifacts.length },
    { type: 'todo', label: t('rightPanelTodo'), enabled: true },
    { type: 'changes', label: t('rightPanelChanges'), enabled: true }
  ]
  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-auto bg-ds-sidebar" data-u1-launcher="true">
      <div className="flex h-[50px] shrink-0 items-center gap-2 border-b border-ds-border-muted px-3">
        <div className="min-w-0 flex-1 text-[14px] font-semibold text-ds-ink">{t('rightPanelLauncherTitle')}</div>
        <button type="button" onClick={props.onClosePanel} className="ds-code-sidebar-icon-button" aria-label={t('rightPanelCollapse')} title={t('rightPanelCollapse')}><X className="h-4 w-4" strokeWidth={1.8} /></button>
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-1 p-4" style={{ gridTemplateColumns: columns === 2 ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)', gap: '4px 32px' }} role="listbox" aria-label={t('rightPanelLauncherTitle')}>
        {items.map((item) => (
          <button key={item.type} type="button" role="option" aria-disabled={!item.enabled} onClick={() => item.enabled && props.onOpenTabType(item.type)} disabled={!item.enabled} title={item.enabled ? item.label : t('rightPanelTabUnavailable')} className="flex min-h-[72px] flex-col items-start justify-center gap-1.5 rounded-[12px] border border-ds-border-muted bg-ds-card px-3 py-3 text-left transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-50">
            <span className="flex items-center gap-2 text-[13.5px] font-medium text-ds-ink">{tabTypeIcon(item.type)}{item.label}</span>
            {item.badge ? <span className="text-[11px] text-ds-faint">{item.badge}</span> : null}
          </button>
        ))}
        <button type="button" onClick={props.onOpenSideChatDraft} disabled={!props.runtimeReady || !props.activeThreadId} title={t('sidePanelNew')} className="flex min-h-[72px] flex-col items-start justify-center gap-1.5 rounded-[12px] border border-dashed border-ds-border-muted px-3 py-3 text-left text-ds-faint transition hover:bg-ds-hover hover:text-ds-muted">
          <span className="flex items-center gap-2 text-[13.5px] font-medium"><Plus className="h-3.5 w-3.5" strokeWidth={1.9} />{t('sidePanelNew')}</span>
        </button>
      </div>
    </div>
  )
}

function RightPanelTabContent({ activeTab, props }: { activeTab: RightPanelTab; props: Props }): ReactElement {
  const bodyCls = 'h-full max-h-full w-full flex-col'
  const content = activeTab.type === 'side' ? <SideConversationPanel embedded className={bodyCls} />
    : activeTab.type === 'files' ? (props.panelWidthPx >= 384
      ? <div className="flex h-full min-h-0 w-full"><WorkspaceFileTreePanel workspaceRoot={props.workspaceRootRaw} className="min-w-0 flex-1" conversationFiles={props.conversationFiles} onOpenWorkspaceFile={props.onOpenWorkspaceFile} onOpenConversationFile={props.onOpenConversationFile} onClose={props.onClosePanel} /></div>
      : <ConversationFilesPanel files={props.conversationFiles} activeThreadId={props.activeThreadId} workspaceRoot={props.workspaceRootRaw} className={bodyCls} onClose={props.onClosePanel} onOpenWorkspaceFile={props.onOpenWorkspaceFile} />)
    : activeTab.type === 'browser' ? <DevBrowserPanel blocks={props.devPreviewBlocks} preferredUrl={props.latestDevPreviewUrl} className={bodyCls} onCollapse={props.onClosePanel} />
    : activeTab.type === 'artifacts' ? <ArtifactsPanel artifacts={props.artifacts} activeThreadId={props.activeThreadId} className={bodyCls} onPreview={props.onPreviewArtifact} onDownload={props.onDownloadArtifact} onBackToTask={props.onBackToArtifactTask} />
    : activeTab.type === 'todo' ? <TodoPanel className="h-full max-h-full w-full" onCollapse={props.onClosePanel} onOpenPlan={props.onOpenPlan} />
    : activeTab.type === 'changes' ? <ChangeInspector blocks={props.blocks} className={bodyCls} onCollapse={props.onClosePanel} />
    : activeTab.type === 'plan' ? <PlanPanel workspaceRoot={props.workspaceRootRaw} activeThreadId={props.activeThreadId} runtimeReady={props.runtimeReady} busy={props.busy} className="h-full max-h-full w-full" onCollapse={props.onClosePanel} onBuildPlan={props.onBuildPlan} />
    : <WorkspaceFilePreviewPanel target={props.filePreviewTarget} workspaceRoot={props.workspaceRootRaw} className={bodyCls} onClose={props.onClosePanel} onBack={() => props.onOpenTabType('files')} />
  return <Suspense fallback={<div className="h-full w-full bg-ds-sidebar" />}>{content}</Suspense>
}

export function RightPanelDock(props: Props): ReactElement {
  const { t } = useTranslation('common')
  const visibleTabs = useMemo(() => visibleTabsForWorkspace(props.tabs, props.workspaceRoot), [props.tabs, props.workspaceRoot])
  const activeTab = visibleTabs.find((tab) => tab.id === props.activeTabId) ?? null
  const columns = launcherColumnsForWidth(props.panelWidthPx)

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (visibleTabs.length < 2) return
    const idx = visibleTabs.findIndex((t) => t.id === activeTab?.id)
    if (event.key === 'ArrowRight') { event.preventDefault(); props.onSelectTab(visibleTabs[(idx + 1) % visibleTabs.length]!.id) }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); props.onSelectTab(visibleTabs[(idx - 1 + visibleTabs.length) % visibleTabs.length]!.id) }
    else if (event.key === 'Home') { event.preventDefault(); props.onSelectTab(visibleTabs[0]!.id) }
    else if (event.key === 'End') { event.preventDefault(); props.onSelectTab(visibleTabs[visibleTabs.length - 1]!.id) }
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden" data-u1-right-dock="true">
      <div className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-ds-border-muted bg-ds-sidebar px-1" role="tablist" aria-label={t('rightPanelLauncherTitle')} data-u1-tabbar="true" onKeyDown={onTabKeyDown}>
        {visibleTabs.map((tab) => {
          const selected = tab.id === activeTab?.id
          const label = tab.type === 'side' ? t('sidePanelTabTitle', { ordinal: sideOrdinalOf(tab, props.tabs) }) : TAB_TYPE_LABELS[tab.type]
          return (
            <div key={tab.id} className={`group/tab relative flex h-7 min-w-[60px] shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] transition-colors duration-150 ${selected ? 'bg-ds-card text-ds-ink' : 'text-ds-muted hover:bg-ds-hover'}`}>
              <button id={`right-panel-tab-${tab.id}`} type="button" role="tab" aria-selected={selected} aria-controls="right-panel-tabpanel" onClick={() => props.onSelectTab(tab.id)} className="flex min-w-0 flex-1 items-center gap-1" title={label}>
                {tabTypeIcon(tab.type)}<span className="min-w-0 truncate" title={label}>{label}</span>
              </button>
              <button type="button" onClick={() => props.onCloseTab(tab.id)} aria-label={`${t('rightPanelCloseTab')}：${label}`} title={t('rightPanelCloseTab')} className="flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-0 transition group-hover/tab:opacity-100 focus-visible:opacity-100 data-[selected=true]:opacity-100" data-selected={selected}>
                <X className="h-3 w-3" strokeWidth={2} />
              </button>
            </div>
          )
        })}
        <button type="button" onClick={props.onClosePanel} aria-label={t('rightPanelCollapse')} title={t('rightPanelCollapse')} className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"><X className="h-3.5 w-3.5" strokeWidth={1.9} /></button>
      </div>
      <div id="right-panel-tabpanel" className="min-h-0 flex-1" role="tabpanel" aria-labelledby={activeTab ? `right-panel-tab-${activeTab.id}` : undefined}>
        {activeTab ? <RightPanelTabContent activeTab={activeTab} props={props} /> : <RightPanelLauncher props={props} columns={columns} t={t} />}
      </div>
    </div>
  )
}
