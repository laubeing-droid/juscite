import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { WorkspaceFileTarget } from '@shared/workspace-file'
import type { AppRoute } from '../store/chat-store-types'
import {
  readBrowserStorageItem,
  writeBrowserStorageItem
} from '../lib/browser-storage'
import { WORKSPACE_FILE_PREVIEW_EVENT, type WorkspaceFilePreviewDetail } from '../lib/workspace-file-preview'
import {
  activateTab,
  closeTab,
  createTab,
  normalizeWorkspaceKey,
  restoreFileTabs,
  openTab,
  type RightPanelTab,
  type RightPanelTabType,
  type RightPanelTabsState
} from '../lib/right-panel-tabs'
import type { RightPanelMode } from './chat/WorkbenchTopBar'

const LEFT_PANEL_WIDTH_KEY = 'juscite.layout.leftSidebarWidth'
const LEFT_PANEL_COLLAPSED_KEY = 'juscite.layout.leftSidebarCollapsed'
const RIGHT_PANEL_WIDTH_KEY = 'juscite.layout.rightInspectorWidth'
const LEFT_PANEL_DEFAULT = 256
export const CODE_PANEL_PREFERRED = 560
const LEFT_PANEL_MIN = 224
const LEFT_PANEL_MAX = 384
/** v3 布局：并排时主区至少 480px，右栏至少 320px，首次并排开启取 45%。 */
const RIGHT_PANEL_MIN = 320
const RIGHT_PANEL_MAX = 760
const RIGHT_PANEL_FIRST_OPEN_RATIO = 0.45
const MAIN_MIN_WIDTH = 480
const SIDEBAR_HARD_MIN = 180
const LEFT_RESIZE_HANDLE_WIDTH = 4
const RIGHT_RESIZE_HANDLE_WIDTH = 3
const ACTIVITY_RAIL_WIDTH = 48
// 先收项目列（四列最小宽 1079px），再在原生可达的 1024px 以下覆盖右栏。
const FOUR_COLUMN_MIN_WIDTH = ACTIVITY_RAIL_WIDTH + LEFT_PANEL_MIN + LEFT_RESIZE_HANDLE_WIDTH + MAIN_MIN_WIDTH + RIGHT_RESIZE_HANDLE_WIDTH + RIGHT_PANEL_MIN
const RIGHT_PANEL_OVERLAY_WIDTH = 1024

export function workbenchPanelMode(containerWidth: number, rightPanelVisible: boolean) {
  return {
    autoCollapseLeft: rightPanelVisible && containerWidth < FOUR_COLUMN_MIN_WIDTH,
    rightPanelOverlay: rightPanelVisible && containerWidth < RIGHT_PANEL_OVERLAY_WIDTH
  }
}

function clampWidth(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readStoredWidth(key: string, fallback: number): number {
  const raw = readBrowserStorageItem(key)
  if (!raw) return fallback
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return fallback
  return Math.round(parsed)
}

function persistWidth(key: string, width: number): void {
  writeBrowserStorageItem(key, String(Math.round(width)))
}

function readStoredBoolean(key: string, fallback: boolean): boolean {
  const raw = readBrowserStorageItem(key)
  if (raw === '1') return true
  if (raw === '0') return false
  return fallback
}

function persistBoolean(key: string, value: boolean): void {
  writeBrowserStorageItem(key, value ? '1' : '0')
}

export function fitWorkbenchWidths(
  containerWidth: number,
  leftWidth: number,
  rightWidth: number,
  panels: { leftPanelVisible: boolean; rightPanelVisible: boolean }
): { left: number; right: number } {
  const handleWidth =
    (panels.leftPanelVisible ? LEFT_RESIZE_HANDLE_WIDTH : 0) +
    (panels.rightPanelVisible ? RIGHT_RESIZE_HANDLE_WIDTH : 0)
  const usableWidth = Math.max(0, containerWidth - ACTIVITY_RAIL_WIDTH - handleWidth)

  if (!panels.leftPanelVisible) {
    if (!panels.rightPanelVisible) {
      return {
        left: clampWidth(leftWidth, LEFT_PANEL_MIN, LEFT_PANEL_MAX),
        right: clampWidth(rightWidth, RIGHT_PANEL_MIN, RIGHT_PANEL_MAX)
      }
    }
    const safeContainer = Math.max(usableWidth, MAIN_MIN_WIDTH + SIDEBAR_HARD_MIN)
    const rightFloor =
      safeContainer - MAIN_MIN_WIDTH >= RIGHT_PANEL_MIN ? RIGHT_PANEL_MIN : SIDEBAR_HARD_MIN
    const rightCeil = Math.min(
      RIGHT_PANEL_MAX,
      Math.max(rightFloor, safeContainer - MAIN_MIN_WIDTH)
    )
    return {
      left: clampWidth(leftWidth, LEFT_PANEL_MIN, LEFT_PANEL_MAX),
      right: clampWidth(rightWidth, rightFloor, rightCeil)
    }
  }

  const safeContainer = Math.max(
    usableWidth,
    MAIN_MIN_WIDTH + SIDEBAR_HARD_MIN + (panels.rightPanelVisible ? SIDEBAR_HARD_MIN : 0)
  )
  if (!panels.rightPanelVisible) {
    const leftFloor =
      safeContainer - MAIN_MIN_WIDTH >= LEFT_PANEL_MIN ? LEFT_PANEL_MIN : SIDEBAR_HARD_MIN
    const leftCeil = Math.min(
      LEFT_PANEL_MAX,
      Math.max(leftFloor, safeContainer - MAIN_MIN_WIDTH)
    )
    return {
      left: clampWidth(leftWidth, leftFloor, leftCeil),
      right: clampWidth(rightWidth, RIGHT_PANEL_MIN, RIGHT_PANEL_MAX)
    }
  }

  const availableSides = Math.max(
    SIDEBAR_HARD_MIN * 2,
    safeContainer - MAIN_MIN_WIDTH
  )
  const leftFloor =
    availableSides - SIDEBAR_HARD_MIN >= LEFT_PANEL_MIN ? LEFT_PANEL_MIN : SIDEBAR_HARD_MIN
  const rightFloor =
    availableSides - SIDEBAR_HARD_MIN >= RIGHT_PANEL_MIN ? RIGHT_PANEL_MIN : SIDEBAR_HARD_MIN

  let nextLeft = clampWidth(leftWidth, leftFloor, LEFT_PANEL_MAX)
  let nextRight = clampWidth(rightWidth, rightFloor, RIGHT_PANEL_MAX)

  if (nextLeft + nextRight > availableSides) {
    const overflow = nextLeft + nextRight - availableSides
    const rightShrink = Math.min(overflow, nextRight - rightFloor)
    nextRight -= rightShrink
    const remaining = overflow - rightShrink
    if (remaining > 0) {
      nextLeft = Math.max(leftFloor, nextLeft - remaining)
    }
  }

  const maxLeft = Math.min(LEFT_PANEL_MAX, availableSides - rightFloor)
  nextLeft = clampWidth(nextLeft, leftFloor, Math.max(leftFloor, maxLeft))
  const maxRight = Math.min(RIGHT_PANEL_MAX, availableSides - nextLeft)
  nextRight = clampWidth(nextRight, rightFloor, Math.max(rightFloor, maxRight))

  return { left: nextLeft, right: nextRight }
}

export function resizeWorkbenchPane(
  containerWidth: number,
  leftWidth: number,
  rightWidth: number,
  panels: { leftPanelVisible: boolean; rightPanelVisible: boolean },
  pane: 'left' | 'right',
  key: string
): { left: number; right: number } | null {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return null
  const current = pane === 'left' ? leftWidth : rightWidth
  const delta = (key === 'ArrowRight' ? 16 : -16) * (pane === 'left' ? 1 : -1)
  const target = key === 'Home' ? 0 : key === 'End' ? Number.MAX_SAFE_INTEGER : current + delta
  return fitWorkbenchWidths(containerWidth, pane === 'left' ? target : leftWidth, pane === 'right' ? target : rightWidth, panels)
}

export function useWorkbenchLayout({
  activeThreadId,
  latestAutoOpenDevPreviewUrl,
  latestDevPreviewUrl,
  route,
  workspaceRoot
}: {
  activeThreadId: string | null
  latestAutoOpenDevPreviewUrl: string | null
  latestDevPreviewUrl: string | null
  route: AppRoute
  workspaceRoot: string
}) {
  const workspaceKey = normalizeWorkspaceKey(workspaceRoot)
  const tabKey = workspaceKey && activeThreadId
    ? 'juscite.layout.fileTabs.' + JSON.stringify([workspaceKey, activeThreadId])
    : ''
  const [scope, setScope] = useState(tabKey)
  const readFiles = () => restoreFileTabs(tabKey ? readBrowserStorageItem(tabKey) : null, workspaceKey)
  const [rightPanelTabs, setRightPanelTabs] = useState<RightPanelTabsState>(readFiles)
  const [filePreviewTarget, setFilePreviewTarget] = useState<WorkspaceFileTarget | null>(null)
  if (scope !== tabKey) {
    setScope(tabKey)
    const loaded = readFiles()
    setRightPanelTabs(state => {
      const retained = state.tabs.filter(tab => tab.type !== 'file' && tab.workspace === workspaceKey)
      return { tabs: [...retained, ...loaded.tabs],
        activeTabId: retained.find(tab => tab.id === state.activeTabId)?.id ?? null }
    })
    setFilePreviewTarget(null)
  }
  useEffect(() => {
    if (!tabKey) return
    const files = rightPanelTabs.tabs
      .filter(tab => tab.type === 'file' && tab.workspace === workspaceKey && tab.filePath)
      .map(tab => tab.filePath)
    writeBrowserStorageItem(tabKey, JSON.stringify(files))
  }, [tabKey, workspaceKey, rightPanelTabs.tabs])
  const [preferredLeftWidth, setLeftSidebarWidth] = useState(() =>
    readStoredWidth(LEFT_PANEL_WIDTH_KEY, LEFT_PANEL_DEFAULT)
  )
  const [userLeftSidebarCollapsed, setLeftSidebarCollapsed] = useState(() =>
    readStoredBoolean(LEFT_PANEL_COLLAPSED_KEY, false)
  )
  // v3：宽度偏好持久（用户拖动优先）；无偏好时首开按 45% 现算。
  const hasStoredRightWidth = useRef(Boolean(readBrowserStorageItem(RIGHT_PANEL_WIDTH_KEY)))
  const [preferredRightWidth, setPreferredRightWidth] = useState(() =>
    readStoredWidth(RIGHT_PANEL_WIDTH_KEY, RIGHT_PANEL_MIN)
  )
  const setRightSidebarWidth = (width: number | ((current: number) => number)): void => {
    hasStoredRightWidth.current = true
    setPreferredRightWidth(width)
  }
  const shellRef = useRef<HTMLDivElement | null>(null)
  const previewThreadId = useRef<string | null>(activeThreadId)
  const autoOpenedPreviewUrlRef = useRef<string | null>(null)
  const activeTab = rightPanelTabs.tabs.find((tab) => tab.id === rightPanelTabs.activeTabId) ?? null
  const rightPanelMode: RightPanelMode | null = (activeTab?.type as RightPanelMode | null) ?? null
  const rightPanelVisible = activeTab !== null
  const [containerWidth, setContainerWidth] = useState(() => window.innerWidth)
  const [showNarrowSidebar, setShowNarrowSidebar] = useState(false)
  const { autoCollapseLeft, rightPanelOverlay } = workbenchPanelMode(containerWidth, rightPanelVisible)
  const leftSidebarCollapsed = userLeftSidebarCollapsed || (autoCollapseLeft && !showNarrowSidebar)
  const resizePanels = { leftPanelVisible: !leftSidebarCollapsed, rightPanelVisible: rightPanelVisible && !rightPanelOverlay }
  const { left: leftSidebarWidth, right: rightSidebarWidth } = fitWorkbenchWidths(containerWidth, preferredLeftWidth, preferredRightWidth, resizePanels)
  const leftResizeMin = fitWorkbenchWidths(containerWidth, 0, rightSidebarWidth, resizePanels).left
  const leftResizeMax = fitWorkbenchWidths(containerWidth, LEFT_PANEL_MAX, rightSidebarWidth, resizePanels).left
  const rightResizeMin = fitWorkbenchWidths(containerWidth, leftSidebarWidth, 0, resizePanels).right
  const rightResizeMax = fitWorkbenchWidths(containerWidth, leftSidebarWidth, RIGHT_PANEL_MAX, resizePanels).right

  useLayoutEffect(() => setShowNarrowSidebar(false), [autoCollapseLeft])

  useEffect(() => {
    persistWidth(LEFT_PANEL_WIDTH_KEY, preferredLeftWidth)
  }, [preferredLeftWidth])

  useEffect(() => {
    persistBoolean(LEFT_PANEL_COLLAPSED_KEY, userLeftSidebarCollapsed)
  }, [userLeftSidebarCollapsed])

  useEffect(() => {
    persistWidth(RIGHT_PANEL_WIDTH_KEY, preferredRightWidth)
  }, [preferredRightWidth])

  // 从关闭态打开首个 tab：v3 首开比率 45%（无持久偏好时），夹在 [320, 760]。
  useEffect(() => {
    if (!rightPanelVisible || hasStoredRightWidth.current) return
    hasStoredRightWidth.current = true
    const containerWidth = shellRef.current?.clientWidth ?? window.innerWidth
    const desired = clampWidth(
      Math.round(containerWidth * RIGHT_PANEL_FIRST_OPEN_RATIO),
      RIGHT_PANEL_MIN,
      RIGHT_PANEL_MAX
    )
    setPreferredRightWidth((current) => (current === desired ? current : desired))
    // 只在首开动作时计算一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightPanelVisible])

  useEffect(() => {
    const onPreview = (event: Event): void => {
      const detail = (event as CustomEvent<WorkspaceFilePreviewDetail>).detail
      if (!detail?.path) return
      setFilePreviewTarget({
        ...detail,
        workspaceRoot: detail.workspaceRoot ?? workspaceRoot
      })
      openTabOfType('file', { filePath: detail.path })
    }

    window.addEventListener(WORKSPACE_FILE_PREVIEW_EVENT, onPreview)
    return () => window.removeEventListener(WORKSPACE_FILE_PREVIEW_EVENT, onPreview)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceRoot])

  useEffect(() => {
    if (previewThreadId.current === activeThreadId) return
    previewThreadId.current = activeThreadId
    autoOpenedPreviewUrlRef.current = null
    if (rightPanelMode === 'browser' || rightPanelMode === 'file') {
      setRightPanelTabs((state) => {
        let next = state
        if (rightPanelMode === 'browser') next = closeTab(next, state.activeTabId ?? '')
        if (rightPanelMode === 'file') next = closeTab(next, state.activeTabId ?? '')
        return next
      })
      setFilePreviewTarget(null)
    }
  }, [activeThreadId, rightPanelMode])

  useEffect(() => {
    if (!latestAutoOpenDevPreviewUrl || route !== 'chat') return
    if (autoOpenedPreviewUrlRef.current === latestAutoOpenDevPreviewUrl) return
    autoOpenedPreviewUrlRef.current = latestAutoOpenDevPreviewUrl
    openTabOfType('browser')
  }, [latestAutoOpenDevPreviewUrl, route])

  useLayoutEffect(() => {
    const sync = (): void => {
      setContainerWidth(shellRef.current?.clientWidth ?? window.innerWidth)
    }
    sync()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync)
    if (shellRef.current) observer?.observe(shellRef.current)
    window.addEventListener('resize', sync)
    return () => { observer?.disconnect(); window.removeEventListener('resize', sync) }
  }, [])

  /** #150 U1：按类型开 tab（同型已开→激活不重复；file 型同路径去重）。 */
  const openTabOfType = (type: RightPanelTabType, extras?: { filePath?: string; threadId?: string }): void => {
    setRightPanelTabs((state) => openTab(state, createTab(type, workspaceKey, extras)))
  }

  const toggleRightPanelMode = (nextMode: Exclude<RightPanelMode, null>): void => {
    setRightPanelTabs((state) => {
      const current = state.tabs.find((tab) => tab.id === state.activeTabId) ?? null
      if (current && current.type === nextMode) return closeTab(state, current.id)
      return openTab(state, createTab(nextMode, workspaceKey))
    })
  }

  /** 兼容缝（计划控制器/事件面沿用旧形态）：null=收面板，非 null=开对应 tab。 */
  const setRightPanelMode = (mode: RightPanelMode): void => {
    if (mode === null) {
      setRightPanelTabs((state) => ({ tabs: state.tabs, activeTabId: null }))
      return
    }
    openTabOfType(mode)
  }

  const selectRightPanelTab = (tabId: string): void => {
    setRightPanelTabs((state) => activateTab(state, tabId))
  }

  const closeRightPanelTab = (tabId: string): void => {
    setRightPanelTabs((state) => closeTab(state, tabId))
  }

  const closeRightPanel = (): void => {
    setRightPanelTabs((state) => ({ tabs: state.tabs, activeTabId: null }))
    setFilePreviewTarget(null)
  }

  const toggleLeftSidebar = (): void => {
    if (autoCollapseLeft) {
      setLeftSidebarCollapsed(false)
      setShowNarrowSidebar(leftSidebarCollapsed)
    } else setLeftSidebarCollapsed((current) => !current)
  }

  const resizeWithKeyboard = (pane: 'left' | 'right', event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    const next = resizeWorkbenchPane(containerWidth, leftSidebarWidth, rightSidebarWidth, resizePanels, pane, event.key)
    if (!next) return
    event.preventDefault()
    event.stopPropagation()
    if (pane === 'left' || next.left !== leftSidebarWidth) setLeftSidebarWidth(next.left)
    if (pane === 'right' || next.right !== rightSidebarWidth) setRightSidebarWidth(next.right)
  }

  const openDevPreview = (): void => {
    if (latestDevPreviewUrl) {
      autoOpenedPreviewUrlRef.current = latestDevPreviewUrl
    }
    openTabOfType('browser')
  }

  const beginLeftResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (leftSidebarCollapsed || event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX
    const startLeft = leftSidebarWidth
    const startRight = rightSidebarWidth
    const prevCursor = document.body.style.cursor
    const prevUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (moveEvent: PointerEvent): void => {
      const containerWidth = shellRef.current?.clientWidth ?? window.innerWidth
      const delta = moveEvent.clientX - startX
      const next = fitWorkbenchWidths(
        containerWidth,
        startLeft + delta,
        startRight,
        {
          leftPanelVisible: true,
          rightPanelVisible: rightPanelVisible && !rightPanelOverlay
        }
      )
      setLeftSidebarWidth(next.left)
      if (next.right !== rightSidebarWidth) setRightSidebarWidth(next.right)
    }

    const onUp = (): void => {
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevUserSelect
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const beginRightResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !rightPanelVisible || rightPanelOverlay) return
    event.preventDefault()
    const startX = event.clientX
    const startLeft = leftSidebarWidth
    const startRight = rightSidebarWidth
    const prevCursor = document.body.style.cursor
    const prevUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (moveEvent: PointerEvent): void => {
      const containerWidth = shellRef.current?.clientWidth ?? window.innerWidth
      const delta = moveEvent.clientX - startX
      const next = fitWorkbenchWidths(
        containerWidth,
        startLeft,
        startRight - delta,
        {
          leftPanelVisible: !leftSidebarCollapsed,
          rightPanelVisible: true
        }
      )
      if (next.left !== leftSidebarWidth) setLeftSidebarWidth(next.left)
      setRightSidebarWidth(next.right)
    }

    const onUp = (): void => {
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevUserSelect
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return {
    beginLeftResize,
    beginRightResize,
    resizeLeftWithKeyboard: (event: ReactKeyboardEvent<HTMLDivElement>) => resizeWithKeyboard('left', event),
    resizeRightWithKeyboard: (event: ReactKeyboardEvent<HTMLDivElement>) => resizeWithKeyboard('right', event),
    leftResizeMin,
    leftResizeMax,
    rightResizeMin,
    rightResizeMax,
    containerWidth,
    closeRightPanel,
    closeRightPanelTab,
    filePreviewTarget: activeTab?.type === 'file' && activeTab.filePath && activeTab.filePath !== filePreviewTarget?.path
      ? { path: activeTab.filePath, workspaceRoot }
      : filePreviewTarget,
    leftSidebarCollapsed,
    leftSidebarWidth,
    openDevPreview,
    openTabOfType,
    rightPanelMode,
    rightPanelTab: activeTab as RightPanelTab | null,
    rightPanelTabs,
    rightPanelVisible,
    rightPanelOverlay,
    rightSidebarWidth,
    selectRightPanelTab,
    setFilePreviewTarget,
    setRightPanelMode,
    setRightPanelTabs,
    setRightSidebarWidth,
    shellRef,
    toggleLeftSidebar,
    toggleRightPanelMode
  }
}
