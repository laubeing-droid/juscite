import { describe, expect, it } from 'vitest'
import {
  activateTab,
  closeTab,
  createTab,
  launcherColumnsForWidth,
  normalizeWorkspaceKey,
  openTab,
  pruneOrphanTabs,
  visibleTabsForWorkspace,
  type RightPanelTabsState
} from './right-panel-tabs'

// #150 U1 右栏容器：tab 模型状态机验收（workspace 作用域/同型去重/关闭回落/
// 重启不复活=纯内存无持久化路径）。

describe('right-panel-tabs', () => {
  it('createTab 记录归属工作区并规范化工作区键', () => {
    const tab = createTab('files', 'D:\\案卷\\甲案件')
    expect(tab.type).toBe('files')
    expect(tab.workspace).toBe('d:/案卷/甲案件')
    expect(tab.openedAt).toBeGreaterThan(0)
  })

  it('同型 tab 已开→激活不重复开（file 型按路径去重）', () => {
    let state: RightPanelTabsState = { tabs: [], activeTabId: null }
    const first = createTab('files', 'D:/ws')
    state = openTab(state, first)
    const duplicate = createTab('files', 'd:/ws')
    const deduped = openTab(state, duplicate)
    expect(deduped.tabs).toHaveLength(1)
    expect(deduped.activeTabId).toBe(first.id)

    const fileA = createTab('file', 'D:/ws', { filePath: '诉状.docx' })
    state = openTab(deduped, fileA)
    const fileADup = createTab('file', 'D:/ws', { filePath: '诉状.docx' })
    const fileDedup = openTab(state, fileADup)
    expect(fileDedup.tabs.filter((tab) => tab.type === 'file')).toHaveLength(1)
    const fileB = createTab('file', 'D:/ws', { filePath: '证据清单.pdf' })
    const fileTwo = openTab(fileDedup, fileB)
    expect(fileTwo.tabs.filter((tab) => tab.type === 'file')).toHaveLength(2)
  })

  it('visibleTabsForWorkspace 只显示当前工作区 tab（另一案件不串栏）', () => {
    const wsA = createTab('files', 'D:/案卷/甲案件')
    const wsB = createTab('browser', 'D:/案卷/乙案件')
    const globalTab = createTab('todo', 'D:/案卷/甲案件')
    const state: RightPanelTabsState = {
      tabs: [wsA, wsB, { ...globalTab, workspace: '' }],
      activeTabId: wsA.id
    }
    const visibleA = visibleTabsForWorkspace(state.tabs, 'D:/案卷/甲案件')
    expect(visibleA.map((tab) => tab.id)).toEqual([wsA.id, globalTab.id])
    const visibleB = visibleTabsForWorkspace(state.tabs, 'D:/案卷/乙案件')
    // 全局（空工作区）tab 恒可见；工作区归属 tab 不跨案串栏。
    expect(visibleB.map((tab) => tab.id).sort()).toEqual([wsB.id, globalTab.id].sort())
  })

  it('closeTab 关闭活动 tab 回落到相邻 tab；关完回落启动页（null）', () => {
    const a = createTab('files', 'D:/ws')
    const b = createTab('browser', 'D:/ws')
    let state: RightPanelTabsState = openTab({ tabs: [], activeTabId: null }, a)
    state = openTab(state, b)
    expect(state.activeTabId).toBe(b.id)
    state = closeTab(state, b.id)
    expect(state.activeTabId).toBe(a.id)
    state = closeTab(state, a.id)
    expect(state.activeTabId).toBeNull()
    expect(state.tabs).toHaveLength(0)
  })

  it('activateTab 忽略未知 id', () => {
    const a = createTab('files', 'D:/ws')
    const state = openTab({ tabs: [], activeTabId: null }, a)
    expect(activateTab(state, 'rptab_missing').activeTabId).toBe(a.id)
  })

  it('pruneOrphanTabs 剔除未知类型（安全网），活动指向同步收敛', () => {
    const a = createTab('files', 'D:/ws')
    const b = createTab('browser', 'D:/ws')
    const state: RightPanelTabsState = {
      tabs: [
        a,
        b,
        // 模拟异常来源注入的未知类型（如旧版持久化残留）。
        { id: 'orphan', type: 'terminal' as never, workspace: '', openedAt: 1 },
        { ...createTab('todo', 'D:/ws'), id: 'kept-todo' }
      ],
      activeTabId: 'orphan'
    }
    const pruned = pruneOrphanTabs(state, new Set(['files', 'browser', 'todo']))
    expect(pruned.tabs.map((tab) => tab.id).sort()).toEqual([a.id, b.id, 'kept-todo'].sort())
    expect(['files', 'browser', 'todo']).toContain(
      pruned.tabs.find((tab) => tab.id === pruned.activeTabId)?.type
    )
  })

  it('36rem 断点：低于单列，达到双列', () => {
    expect(launcherColumnsForWidth(36 * 16 - 1)).toBe(1)
    expect(launcherColumnsForWidth(36 * 16)).toBe(2)
    expect(launcherColumnsForWidth(575)).toBe(1)
    expect(launcherColumnsForWidth(576)).toBe(2)
  })

  it('normalizeWorkspaceKey 大小写与尾斜杠不敏感', () => {
    expect(normalizeWorkspaceKey('D:/案卷/甲/')).toBe(normalizeWorkspaceKey('d:\\案卷\\甲'))
  })
})
