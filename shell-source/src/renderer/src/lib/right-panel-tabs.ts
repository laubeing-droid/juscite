/**
 * #150 U1 右栏容器：多 tab 面板系统状态模型（净室，形状按 UI-WAVE-TICKETS
 * U1 票面 §teardown 4.1 收敛口径）。
 *
 * 纪律边界：
 * - 重启仍从启动页开始。P13-W14 只恢复同会话的文件标签，选中后才读取文件。
 *   其余标签只保留在内存中，宽度与开合由 workbench-layout 持久化。
 * - workspace 作用域过滤：tab 记录其归属 workspaceRoot，切到另一工作区时仅
 *   显示该工作区的 tab（另一案件的同名材料/产物不串栏）。
 * - 不新立注册机制（DSH 铁律 1）：插件面入口复用既有 slots sidebar.pages。
 */

export type RightPanelTabType =
  | 'side'
  | 'files'
  | 'browser'
  | 'artifacts'
  /** 兼容既有右栏面：todo / 变更对照 / 计划 / 单文件预览沿用为 tab 形态。 */
  | 'todo'
  | 'changes'
  | 'plan'
  | 'file'

export interface RightPanelTab {
  id: string
  type: RightPanelTabType
  /** 归属工作区根（规范化后）；空串=未选工作区的全局 tab。 */
  workspace: string
  openedAt: number
  /** file 形态的预览目标（相对路径）。 */
  filePath?: string
  /** side 形态的侧聊会话 ID（运行时分配，renderer 不自造）。 */
  threadId?: string
}

/** 启动页清单（设计稿 §四列：侧边对话第一个可用项，其后文件、浏览器、产物）。 */
export const LAUNCHER_ORDER: ReadonlyArray<{ type: RightPanelTabType; count: 'single' | 'dual' }> = [
  { type: 'side', count: 'dual' },
  { type: 'files', count: 'dual' },
  { type: 'browser', count: 'dual' },
  { type: 'artifacts', count: 'dual' },
  { type: 'todo', count: 'single' },
  { type: 'changes', count: 'single' }
]

/** 右栏容器 36rem 断点（设计稿：启动页低于 36rem 单列，自 36rem 起双列）。 */
export const LAUNCHER_DUAL_COLUMN_BREAKPOINT_REM = 36
export const REM_PX = 16
export const LAUNCHER_DUAL_COLUMN_BREAKPOINT_PX = LAUNCHER_DUAL_COLUMN_BREAKPOINT_REM * REM_PX

export function launcherColumnsForWidth(containerWidthPx: number): 1 | 2 {
  return containerWidthPx >= LAUNCHER_DUAL_COLUMN_BREAKPOINT_PX ? 2 : 1
}

/** Only file locations survive a restart. Never replay a browser or side task. */
export function restoreFileTabs(raw: string | null, workspace: string): RightPanelTabsState {
  let paths: unknown
  try {
    paths = JSON.parse(raw || '[]')
  } catch {
    paths = []
  }
  const files = Array.isArray(paths) ? paths.filter((path): path is string =>
    typeof path === 'string' && !!path.trim() && !path.includes('\0')) : []
  return {
    tabs: [...new Set(files)].map(filePath => createTab('file', workspace, { filePath })),
    activeTabId: null
  }
}

let tabSeq = 0

function nextTabId(type: RightPanelTabType): string {
  tabSeq += 1
  return `rptab_${type}_${Date.now().toString(36)}_${tabSeq}`
}

/** 规范化工作区键（与 lib/workspace-path 的显示归一一刀切：正斜杠 + 去尾斜杠 + 小写）。 */
export function normalizeWorkspaceKey(root: string | null | undefined): string {
  const value = (root ?? '').replaceAll('\\', '/').replace(/\/+$/, '').trim()
  return value.toLowerCase()
}

export function createTab(
  type: RightPanelTabType,
  workspace: string,
  extras?: { filePath?: string; threadId?: string }
): RightPanelTab {
  return {
    id: nextTabId(type),
    type,
    workspace: normalizeWorkspaceKey(workspace),
    openedAt: Date.now(),
    ...(extras?.filePath ? { filePath: extras.filePath } : {}),
    ...(extras?.threadId ? { threadId: extras.threadId } : {})
  }
}

/** 该工作区当前可见 tab 集（workspace 作用域过滤；全局空串 tab 恒可见）。 */
export function visibleTabsForWorkspace(tabs: RightPanelTab[], workspace: string | null | undefined): RightPanelTab[] {
  const key = normalizeWorkspaceKey(workspace)
  return tabs.filter((tab) => tab.workspace === '' || tab.workspace === key)
}

export interface RightPanelTabsState {
  tabs: RightPanelTab[]
  activeTabId: string | null
}

export function openTab(
  state: RightPanelTabsState,
  tab: RightPanelTab,
  options?: { activate?: boolean }
): RightPanelTabsState {
  // 同型同标（file 型含路径；side 型含会话）已开 → 复位 openedAt 并激活，不重复开。
  const existing = state.tabs.find(
    (candidate) =>
      candidate.type === tab.type &&
      candidate.workspace === tab.workspace &&
      (tab.type !== 'file' || candidate.filePath === tab.filePath) &&
      (tab.type !== 'side' || candidate.threadId === tab.threadId)
  )
  if (existing) {
    return {
      tabs: state.tabs.map((candidate) =>
        candidate.id === existing.id ? { ...candidate, openedAt: tab.openedAt, ...(tab.filePath ? { filePath: tab.filePath } : {}) } : candidate
      ),
      activeTabId: existing.id
    }
  }
  const activate = options?.activate !== false
  return {
    tabs: [...state.tabs, tab],
    activeTabId: activate ? tab.id : state.activeTabId
  }
}

export function closeTab(state: RightPanelTabsState, tabId: string): RightPanelTabsState {
  const index = state.tabs.findIndex((tab) => tab.id === tabId)
  if (index < 0) return state
  const tabs = state.tabs.filter((tab) => tab.id !== tabId)
  if (state.activeTabId !== tabId) return { tabs, activeTabId: state.activeTabId }
  const remaining = tabs.filter((tab) => tab.workspace === state.tabs[index].workspace)
  const fallback = remaining[index] ?? remaining[index - 1] ?? remaining[remaining.length - 1] ?? null
  return { tabs, activeTabId: fallback ? fallback.id : null }
}

export function activateTab(state: RightPanelTabsState, tabId: string): RightPanelTabsState {
  const exists = state.tabs.some((tab) => tab.id === tabId)
  if (!exists) return state
  return { tabs: state.tabs, activeTabId: tabId }
}

/** 工作区切换时保留各工作区 tab（不清理）——可见性由 visibleTabsForWorkspace 过滤。 */
export function pruneOrphanTabs(state: RightPanelTabsState, keepTypes: ReadonlySet<RightPanelTabType>): RightPanelTabsState {
  const tabs = state.tabs.filter((tab) => keepTypes.has(tab.type))
  const activeTabId = state.activeTabId && tabs.some((tab) => tab.id === state.activeTabId) ? state.activeTabId : tabs[0]?.id ?? null
  return { tabs, activeTabId }
}
