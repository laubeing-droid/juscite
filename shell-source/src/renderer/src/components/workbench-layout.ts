import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { WorkspaceFileTarget } from '@shared/workspace-file'
import type { AppRoute } from '../store/chat-store-types'
import { readBrowserStorageItem, writeBrowserStorageItem } from '../lib/browser-storage'
import { WORKSPACE_FILE_PREVIEW_EVENT, type WorkspaceFilePreviewDetail } from '../lib/workspace-file-preview'
import {
  activateTab, closeTab, createTab, normalizeWorkspaceKey, openTab, restoreFileTabs,
  type RightPanelTab, type RightPanelTabType, type RightPanelTabsState
} from '../lib/right-panel-tabs'
import type { RightPanelMode } from './chat/WorkbenchTopBar'

const LEFT_PANEL_WIDTH_KEY = 'juscite.layout.leftSidebarWidth'
const LEFT_PANEL_COLLAPSED_KEY = 'juscite.layout.leftSidebarCollapsed'
const RIGHT_PANEL_WIDTH_KEY = 'juscite.layout.rightInspectorWidth'
const LEFT_PANEL_DEFAULT = 256
export const CODE_PANEL_PREFERRED = 560
const LEFT_PANEL_MIN = 224, LEFT_PANEL_MAX = 384, RIGHT_PANEL_MIN = 320, RIGHT_PANEL_MAX = 760
const RIGHT_PANEL_FIRST_OPEN_RATIO = 0.45, MAIN_MIN_WIDTH = 480, SIDEBAR_HARD_MIN = 180
const LEFT_RESIZE_HANDLE_WIDTH = 4, RIGHT_RESIZE_HANDLE_WIDTH = 3, ACTIVITY_RAIL_WIDTH = 48
const FOUR_COLUMN_MIN_WIDTH = ACTIVITY_RAIL_WIDTH + LEFT_PANEL_MIN + LEFT_RESIZE_HANDLE_WIDTH + MAIN_MIN_WIDTH + RIGHT_RESIZE_HANDLE_WIDTH + RIGHT_PANEL_MIN
const RIGHT_PANEL_OVERLAY_WIDTH = 1024

export const workbenchPanelMode = (containerWidth: number, rightPanelVisible: boolean) => ({
  autoCollapseLeft: rightPanelVisible && containerWidth < FOUR_COLUMN_MIN_WIDTH,
  rightPanelOverlay: rightPanelVisible && containerWidth < RIGHT_PANEL_OVERLAY_WIDTH
})

const clampWidth = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))
const readStoredWidth = (k: string, fb: number): number => { const n = Number(readBrowserStorageItem(k)); return Number.isFinite(n) && n > 0 ? Math.round(n) : fb }
const readStoredBoolean = (k: string, fb: boolean): boolean => { const r = readBrowserStorageItem(k); return r === '1' ? true : r === '0' ? false : fb }

function fitSingleSide(usableWidth: number, target: number, min: number, max: number): number {
  const safe = Math.max(usableWidth, MAIN_MIN_WIDTH + SIDEBAR_HARD_MIN)
  const floor = safe - MAIN_MIN_WIDTH >= min ? min : SIDEBAR_HARD_MIN
  return clampWidth(target, floor, Math.min(max, Math.max(floor, safe - MAIN_MIN_WIDTH)))
}

export function fitWorkbenchWidths(
  containerWidth: number, leftWidth: number, rightWidth: number,
  panels: { leftPanelVisible: boolean; rightPanelVisible: boolean }
): { left: number; right: number } {
  const handle = (panels.leftPanelVisible ? LEFT_RESIZE_HANDLE_WIDTH : 0) + (panels.rightPanelVisible ? RIGHT_RESIZE_HANDLE_WIDTH : 0)
  const usable = Math.max(0, containerWidth - ACTIVITY_RAIL_WIDTH - handle)
  if (!panels.leftPanelVisible && !panels.rightPanelVisible) return { left: clampWidth(leftWidth, LEFT_PANEL_MIN, LEFT_PANEL_MAX), right: clampWidth(rightWidth, RIGHT_PANEL_MIN, RIGHT_PANEL_MAX) }
  if (!panels.leftPanelVisible) return { left: clampWidth(leftWidth, LEFT_PANEL_MIN, LEFT_PANEL_MAX), right: fitSingleSide(usable, rightWidth, RIGHT_PANEL_MIN, RIGHT_PANEL_MAX) }
  if (!panels.rightPanelVisible) return { left: fitSingleSide(usable, leftWidth, LEFT_PANEL_MIN, LEFT_PANEL_MAX), right: clampWidth(rightWidth, RIGHT_PANEL_MIN, RIGHT_PANEL_MAX) }

  const safe = Math.max(usable, MAIN_MIN_WIDTH + SIDEBAR_HARD_MIN * 2)
  const avail = Math.max(SIDEBAR_HARD_MIN * 2, safe - MAIN_MIN_WIDTH)
  const lFloor = avail - SIDEBAR_HARD_MIN >= LEFT_PANEL_MIN ? LEFT_PANEL_MIN : SIDEBAR_HARD_MIN
  const rFloor = avail - SIDEBAR_HARD_MIN >= RIGHT_PANEL_MIN ? RIGHT_PANEL_MIN : SIDEBAR_HARD_MIN
  let nextLeft = clampWidth(leftWidth, lFloor, LEFT_PANEL_MAX), nextRight = clampWidth(rightWidth, rFloor, RIGHT_PANEL_MAX)
  if (nextLeft + nextRight > avail) {
    const overflow = nextLeft + nextRight - avail, rShrink = Math.min(overflow, nextRight - rFloor)
    nextRight -= rShrink
    if (overflow - rShrink > 0) nextLeft = Math.max(lFloor, nextLeft - (overflow - rShrink))
  }
  nextLeft = clampWidth(nextLeft, lFloor, Math.max(lFloor, Math.min(LEFT_PANEL_MAX, avail - rFloor)))
  nextRight = clampWidth(nextRight, rFloor, Math.max(rFloor, Math.min(RIGHT_PANEL_MAX, avail - nextLeft)))
  return { left: nextLeft, right: nextRight }
}

export function resizeWorkbenchPane(
  containerWidth: number, leftWidth: number, rightWidth: number,
  panels: { leftPanelVisible: boolean; rightPanelVisible: boolean }, pane: 'left' | 'right', key: string
): { left: number; right: number } | null {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return null
  const cur = pane === 'left' ? leftWidth : rightWidth
  const target = key === 'Home' ? 0 : key === 'End' ? Number.MAX_SAFE_INTEGER : cur + (key === 'ArrowRight' ? 16 : -16) * (pane === 'left' ? 1 : -1)
  return fitWorkbenchWidths(containerWidth, pane === 'left' ? target : leftWidth, pane === 'right' ? target : rightWidth, panels)
}

function startColumnDrag(
  event: ReactPointerEvent<HTMLDivElement>, shellRef: React.RefObject<HTMLDivElement | null>,
  onDelta: (containerWidth: number, delta: number) => void
): void {
  event.preventDefault()
  const startX = event.clientX, prevCursor = document.body.style.cursor, prevSelect = document.body.style.userSelect
  document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'
  const onMove = (e: PointerEvent): void => onDelta(shellRef.current?.clientWidth ?? window.innerWidth, e.clientX - startX)
  const onUp = (): void => {
    document.body.style.cursor = prevCursor; document.body.style.userSelect = prevSelect
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp)
}

function useRightPanelTabState(workspaceRoot: string, workspaceKey: string, activeThreadId: string | null, latestAutoOpenDevPreviewUrl: string | null, route: AppRoute) {
  const tabKey = workspaceKey && activeThreadId ? 'juscite.layout.fileTabs.' + JSON.stringify([workspaceKey, activeThreadId]) : ''
  const [scope, setScope] = useState(tabKey)
  const readFiles = () => restoreFileTabs(tabKey ? readBrowserStorageItem(tabKey) : null, workspaceKey)
  const [rightPanelTabs, setRightPanelTabs] = useState<RightPanelTabsState>(readFiles)
  const [filePreviewTarget, setFilePreviewTarget] = useState<WorkspaceFileTarget | null>(null)
  const previewThreadId = useRef<string | null>(activeThreadId), autoOpenedPreviewUrlRef = useRef<string | null>(null)

  if (scope !== tabKey) {
    setScope(tabKey)
    const loaded = readFiles()
    setRightPanelTabs((s) => {
      const retained = s.tabs.filter((t) => t.type !== 'file' && t.workspace === workspaceKey)
      return { tabs: [...retained, ...loaded.tabs], activeTabId: retained.find((t) => t.id === s.activeTabId)?.id ?? null }
    })
    setFilePreviewTarget(null)
  }
  const activeTab = rightPanelTabs.tabs.find((t) => t.id === rightPanelTabs.activeTabId) ?? null
  const rightPanelMode = (activeTab?.type as RightPanelMode | null) ?? null
  const openTabOfType = (type: RightPanelTabType, extras?: { filePath?: string; threadId?: string }): void =>
    setRightPanelTabs((s) => openTab(s, createTab(type, workspaceKey, extras)))

  useEffect(() => {
    if (!tabKey) return
    writeBrowserStorageItem(tabKey, JSON.stringify(rightPanelTabs.tabs.filter((t) => t.type === 'file' && t.workspace === workspaceKey && t.filePath).map((t) => t.filePath)))
  }, [tabKey, workspaceKey, rightPanelTabs.tabs])
  useEffect(() => {
    const onPreview = (ev: Event): void => {
      const detail = (ev as CustomEvent<WorkspaceFilePreviewDetail>).detail
      if (!detail?.path) return
      setFilePreviewTarget({ ...detail, workspaceRoot: detail.workspaceRoot ?? workspaceRoot })
      openTabOfType('file', { filePath: detail.path })
    }
    window.addEventListener(WORKSPACE_FILE_PREVIEW_EVENT, onPreview); return () => window.removeEventListener(WORKSPACE_FILE_PREVIEW_EVENT, onPreview)
  }, [workspaceRoot])
  useEffect(() => {
    if (previewThreadId.current === activeThreadId) return
    previewThreadId.current = activeThreadId; autoOpenedPreviewUrlRef.current = null
    if (rightPanelMode === 'browser' || rightPanelMode === 'file') {
      setRightPanelTabs((s) => closeTab(s, s.activeTabId ?? '')); setFilePreviewTarget(null)
    }
  }, [activeThreadId, rightPanelMode])
  useEffect(() => {
    if (!latestAutoOpenDevPreviewUrl || route !== 'chat' || autoOpenedPreviewUrlRef.current === latestAutoOpenDevPreviewUrl) return
    autoOpenedPreviewUrlRef.current = latestAutoOpenDevPreviewUrl; openTabOfType('browser')
  }, [latestAutoOpenDevPreviewUrl, route])

  return { rightPanelTabs, setRightPanelTabs, filePreviewTarget, setFilePreviewTarget, activeTab, rightPanelMode, openTabOfType, autoOpenedPreviewUrlRef }
}

function useWorkbenchPanelWidths(shellRef: React.RefObject<HTMLDivElement | null>, rightPanelVisible: boolean) {
  const [preferredLeftWidth, setLeftSidebarWidth] = useState(() => readStoredWidth(LEFT_PANEL_WIDTH_KEY, LEFT_PANEL_DEFAULT))
  const [userLeftCollapsed, setLeftSidebarCollapsed] = useState(() => readStoredBoolean(LEFT_PANEL_COLLAPSED_KEY, false))
  const hasStoredRight = useRef(Boolean(readBrowserStorageItem(RIGHT_PANEL_WIDTH_KEY)))
  const [preferredRightWidth, setPreferredRightWidth] = useState(() => readStoredWidth(RIGHT_PANEL_WIDTH_KEY, RIGHT_PANEL_MIN))
  const [containerWidth, setContainerWidth] = useState(() => window.innerWidth), [showNarrowSidebar, setShowNarrowSidebar] = useState(false)
  const setRightSidebarWidth = (w: number | ((c: number) => number)): void => { hasStoredRight.current = true; setPreferredRightWidth(w) }
  const { autoCollapseLeft, rightPanelOverlay } = workbenchPanelMode(containerWidth, rightPanelVisible)
  const leftSidebarCollapsed = userLeftCollapsed || (autoCollapseLeft && !showNarrowSidebar)

  useLayoutEffect(() => setShowNarrowSidebar(false), [autoCollapseLeft])
  useEffect(() => writeBrowserStorageItem(LEFT_PANEL_WIDTH_KEY, String(Math.round(preferredLeftWidth))), [preferredLeftWidth])
  useEffect(() => writeBrowserStorageItem(LEFT_PANEL_COLLAPSED_KEY, userLeftCollapsed ? '1' : '0'), [userLeftCollapsed])
  useEffect(() => writeBrowserStorageItem(RIGHT_PANEL_WIDTH_KEY, String(Math.round(preferredRightWidth))), [preferredRightWidth])
  useEffect(() => {
    if (!rightPanelVisible || hasStoredRight.current) return
    hasStoredRight.current = true
    const desired = clampWidth(Math.round((shellRef.current?.clientWidth ?? window.innerWidth) * RIGHT_PANEL_FIRST_OPEN_RATIO), RIGHT_PANEL_MIN, RIGHT_PANEL_MAX)
    setPreferredRightWidth((c) => (c === desired ? c : desired))
  }, [rightPanelVisible, shellRef])
  useLayoutEffect(() => {
    const sync = (): void => setContainerWidth(shellRef.current?.clientWidth ?? window.innerWidth)
    sync()
    const obs = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync)
    if (shellRef.current) obs?.observe(shellRef.current)
    window.addEventListener('resize', sync); return () => { obs?.disconnect(); window.removeEventListener('resize', sync) }
  }, [shellRef])

  return { preferredLeftWidth, setLeftSidebarWidth, setLeftSidebarCollapsed, preferredRightWidth, setRightSidebarWidth, containerWidth, autoCollapseLeft, rightPanelOverlay, leftSidebarCollapsed, setShowNarrowSidebar }
}

export function useWorkbenchLayout({ activeThreadId, latestAutoOpenDevPreviewUrl, latestDevPreviewUrl, route, workspaceRoot }: {
  activeThreadId: string | null; latestAutoOpenDevPreviewUrl: string | null; latestDevPreviewUrl: string | null; route: AppRoute; workspaceRoot: string
}) {
  const workspaceKey = normalizeWorkspaceKey(workspaceRoot), shellRef = useRef<HTMLDivElement | null>(null)
  const tabs = useRightPanelTabState(workspaceRoot, workspaceKey, activeThreadId, latestAutoOpenDevPreviewUrl, route)
  const rightPanelVisible = tabs.activeTab !== null
  const w = useWorkbenchPanelWidths(shellRef, rightPanelVisible)
  const resizePanels = { leftPanelVisible: !w.leftSidebarCollapsed, rightPanelVisible: rightPanelVisible && !w.rightPanelOverlay }
  const { left: leftSidebarWidth, right: rightSidebarWidth } = fitWorkbenchWidths(w.containerWidth, w.preferredLeftWidth, w.preferredRightWidth, resizePanels)

  const resizeWithKeyboard = (pane: 'left' | 'right', ev: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (ev.nativeEvent.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return
    const next = resizeWorkbenchPane(w.containerWidth, leftSidebarWidth, rightSidebarWidth, resizePanels, pane, ev.key)
    if (!next) return
    ev.preventDefault(); ev.stopPropagation()
    if (pane === 'left' || next.left !== leftSidebarWidth) w.setLeftSidebarWidth(next.left)
    if (pane === 'right' || next.right !== rightSidebarWidth) w.setRightSidebarWidth(next.right)
  }

  return {
    beginLeftResize: (ev: ReactPointerEvent<HTMLDivElement>) => {
      if (w.leftSidebarCollapsed || ev.button !== 0) return
      startColumnDrag(ev, shellRef, (cw, dx) => { const n = fitWorkbenchWidths(cw, leftSidebarWidth + dx, rightSidebarWidth, { leftPanelVisible: true, rightPanelVisible: rightPanelVisible && !w.rightPanelOverlay }); w.setLeftSidebarWidth(n.left); if (n.right !== rightSidebarWidth) w.setRightSidebarWidth(n.right) })
    },
    beginRightResize: (ev: ReactPointerEvent<HTMLDivElement>) => {
      if (ev.button !== 0 || !rightPanelVisible || w.rightPanelOverlay) return
      startColumnDrag(ev, shellRef, (cw, dx) => { const n = fitWorkbenchWidths(cw, leftSidebarWidth, rightSidebarWidth - dx, { leftPanelVisible: !w.leftSidebarCollapsed, rightPanelVisible: true }); if (n.left !== leftSidebarWidth) w.setLeftSidebarWidth(n.left); w.setRightSidebarWidth(n.right) })
    },
    resizeLeftWithKeyboard: (ev: ReactKeyboardEvent<HTMLDivElement>) => resizeWithKeyboard('left', ev),
    resizeRightWithKeyboard: (ev: ReactKeyboardEvent<HTMLDivElement>) => resizeWithKeyboard('right', ev),
    leftResizeMin: fitWorkbenchWidths(w.containerWidth, 0, rightSidebarWidth, resizePanels).left,
    leftResizeMax: fitWorkbenchWidths(w.containerWidth, LEFT_PANEL_MAX, rightSidebarWidth, resizePanels).left,
    rightResizeMin: fitWorkbenchWidths(w.containerWidth, leftSidebarWidth, 0, resizePanels).right,
    rightResizeMax: fitWorkbenchWidths(w.containerWidth, leftSidebarWidth, RIGHT_PANEL_MAX, resizePanels).right,
    containerWidth: w.containerWidth, leftSidebarCollapsed: w.leftSidebarCollapsed, leftSidebarWidth, rightSidebarWidth, rightPanelVisible, rightPanelOverlay: w.rightPanelOverlay, shellRef,
    rightPanelMode: tabs.rightPanelMode, rightPanelTab: tabs.activeTab as RightPanelTab | null, rightPanelTabs: tabs.rightPanelTabs,
    setRightPanelTabs: tabs.setRightPanelTabs, setFilePreviewTarget: tabs.setFilePreviewTarget, setRightSidebarWidth: w.setRightSidebarWidth, openTabOfType: tabs.openTabOfType,
    filePreviewTarget: tabs.activeTab?.type === 'file' && tabs.activeTab.filePath && tabs.activeTab.filePath !== tabs.filePreviewTarget?.path ? { path: tabs.activeTab.filePath, workspaceRoot } : tabs.filePreviewTarget,
    closeRightPanel: () => { tabs.setRightPanelTabs((s) => ({ tabs: s.tabs, activeTabId: null })); tabs.setFilePreviewTarget(null) },
    closeRightPanelTab: (id: string) => tabs.setRightPanelTabs((s) => closeTab(s, id)),
    selectRightPanelTab: (id: string) => tabs.setRightPanelTabs((s) => activateTab(s, id)),
    setRightPanelMode: (mode: RightPanelMode) => { if (mode === null) tabs.setRightPanelTabs((s) => ({ tabs: s.tabs, activeTabId: null })); else tabs.openTabOfType(mode) },
    toggleRightPanelMode: (m: Exclude<RightPanelMode, null>) => tabs.setRightPanelTabs((s) => { const cur = s.tabs.find((t) => t.id === s.activeTabId); return cur?.type === m ? closeTab(s, cur.id) : openTab(s, createTab(m, workspaceKey)) }),
    toggleLeftSidebar: () => { if (w.autoCollapseLeft) { w.setLeftSidebarCollapsed(false); w.setShowNarrowSidebar(w.leftSidebarCollapsed) } else w.setLeftSidebarCollapsed((c) => !c) },
    openDevPreview: () => { if (latestDevPreviewUrl) tabs.autoOpenedPreviewUrlRef.current = latestDevPreviewUrl; tabs.openTabOfType('browser') }
  }
}
