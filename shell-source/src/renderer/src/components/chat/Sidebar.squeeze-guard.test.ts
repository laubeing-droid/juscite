// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerSlot, type SlotComponentFactory } from '../../slots/slot-registry'
import { useChatStore } from '../../store/chat-store'
import { DocumentWritingProvider } from '../document-writing/DocumentWritingContext'
import { Sidebar } from './Sidebar'
import type { SidebarView } from './sidebar-navigation-model'

/**
 * #210（P2）防复发：侧栏「全部应用」披露展开且挂载大量插件页行时，
 * 顶块必须通过 `min-h-0 overflow-y-auto` 内部滚让位，且文书写作侧栏根容器
 * 必须保有 `min-h-[220px] flex-1 flex-col` 可操作地板，确保模板库首行卡片
 * （如 `button[title="民事起诉状"]`）不被 flex 挤压到 0 高或推出视口。
 *
 * 姿态：真 Sidebar + 真 DocumentWritingProvider + 真 SlotRegistry（合成登记，
 * 零 electron/零网络请求）+ renderToStaticMarkup + jsdom DOM 结构断言。
 */

const disposers: Array<() => void> = []
afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.()
})

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rd-party', init: (): void => undefined, getResource: (): null => null },
  useTranslation: () => ({
    t: (key: string): string => key,
    i18n: { language: 'zh-CN' }
  })
}))

const noop = (): void => undefined
const syntheticFactory: SlotComponentFactory = () => createElement('div', null, 'synthetic-page')

function makeSidebarProps(activeView: SidebarView): Record<string, unknown> {
  return {
    threads: [],
    activeThreadId: null,
    activeView,
    dataComplianceSection: 'review',
    desensitizeSection: 'material',
    connectPhoneSidebarOpen: false,
    pluginsActive: false,
    runtimeConnection: 'ready',
    runtimeReady: true,
    threadSearch: '',
    showArchivedThreads: false,
    legalResearchRecords: [],
    activeLegalResearchRecordId: null,
    onThreadSearchChange: noop,
    onShowArchivedThreadsChange: noop,
    onSelectThread: noop,
    onRenameThread: noop,
    onArchiveThread: noop,
    onDeleteThread: noop,
    onRestoreThread: noop,
    onNewChat: noop,
    onNewChatInWorkspace: noop,
    onOpenSettings: noop,
    onOpenPlugins: noop,
    onToggleConnectPhone: noop,
    onCodeOpen: noop,
    onDesensitizeOpen: noop,
    onDesensitizeSectionChange: noop,
    onDataComplianceOpen: noop,
    onDataComplianceSectionChange: noop,
    onScheduleOpen: noop,
    onDocumentWritingOpen: noop,
    onLegalResearchOpen: noop,
    onSelectLegalResearchRecord: noop,
    onDeleteLegalResearchRecord: noop,
    onClearLegalResearchHistory: noop,
    onStopLegalResearch: noop,
    onToggleSidebar: noop
  }
}

function registerSyntheticPluginPages(count: number): void {
  for (let i = 0; i < count; i += 1) {
    const id = `syn-210-page-${i}`
    const unsub = registerSlot(
      'sidebar.pages',
      'synthetic-plugin-210',
      {
        name: 'sidebar.pages',
        key: `page-210-${i}`,
        id,
        label: `合成插件页 ${i + 1}`
      },
      syntheticFactory
    )
    disposers.push(unsub)
  }
}

function renderSidebarDom(activeView: SidebarView): HTMLDivElement {
  useChatStore.setState({ workspaceRoot: '', clawChannels: [], unreadThreadIds: {}, busy: false })
  const tree = createElement(
    DocumentWritingProvider,
    null,
    createElement(Sidebar, makeSidebarProps(activeView) as never)
  )
  const html = renderToStaticMarkup(tree)
  const host = document.createElement('div')
  host.innerHTML = html
  return host
}

function directChildOf(parent: Element, descendant: Element): Element | null {
  let cur: Element | null = descendant
  while (cur && cur.parentElement !== parent) {
    cur = cur.parentElement
  }
  return cur
}

describe('Sidebar squeeze guard (#210)', () => {
  it('顶块带 min-h-0+overflow-y-auto 让位且文书写作根保底 min-h-[220px]（插件页行挂载时防 0 高挤压）', () => {
    registerSyntheticPluginPages(24)
    const host = renderSidebarDom('documentWriting')

    // 1. SidebarFrame 外框骨架未动（UI 冻结守卫）
    const aside = host.querySelector('aside[data-liquid-surface="sidebar"]')
    expect(aside).not.toBeNull()
    expect(aside!.classList.contains('flex')).toBe(true)
    expect(aside!.classList.contains('h-full')).toBe(true)
    expect(aside!.classList.contains('flex-col')).toBe(true)
    expect(aside!.classList.contains('overflow-hidden')).toBe(true)

    // 2. 顶块包裹「全部应用」<details> 及其内部合成插件行，且具备滚动让位约束
    const summary = Array.from(aside!.querySelectorAll('summary')).find((el) =>
      (el.textContent ?? '').includes('全部应用')
    )
    expect(summary).toBeDefined()
    const details = summary!.parentElement
    expect(details?.tagName.toLowerCase()).toBe('details')
    expect(details!.textContent).toContain('合成插件页 1')
    expect(details!.textContent).toContain('合成插件页 24')

    const topBlock = details!.parentElement
    expect(topBlock).not.toBeNull()
    expect(topBlock!.parentElement).toBe(aside)
    expect(topBlock!.classList.contains('flex')).toBe(true)
    expect(topBlock!.classList.contains('flex-col')).toBe(true)
    expect(topBlock!.classList.contains('min-h-0')).toBe(true)
    expect(topBlock!.classList.contains('overflow-y-auto')).toBe(true)

    // 3. 文书写作模板库卡片在 DOM 且落在可滚动网格内，其侧栏根具备 min-h-[220px] 地板
    const card = aside!.querySelector('button[title="民事起诉状"]')
    expect(card).not.toBeNull()
    const grid = card!.closest('.grid.grid-cols-2')
    expect(grid).not.toBeNull()
    const scrollRegion = grid!.parentElement
    expect(scrollRegion).not.toBeNull()
    expect(scrollRegion!.classList.contains('flex-1')).toBe(true)
    expect(scrollRegion!.classList.contains('overflow-y-auto')).toBe(true)

    const contentRoot = directChildOf(aside!, card!)
    expect(contentRoot).not.toBeNull()
    expect(contentRoot).not.toBe(topBlock)
    expect(contentRoot!.classList.contains('flex')).toBe(true)
    expect(contentRoot!.classList.contains('flex-1')).toBe(true)
    expect(contentRoot!.classList.contains('flex-col')).toBe(true)
    expect(contentRoot!.classList.contains('min-h-[220px]')).toBe(true)
  })

  it('chat 视图下保持原有项目列表结构且顶块延续滚动让位（无回归）', () => {
    registerSyntheticPluginPages(6)
    const host = renderSidebarDom('chat')

    const aside = host.querySelector('aside[data-liquid-surface="sidebar"]')
    expect(aside).not.toBeNull()
    expect(aside!.querySelector('button[title="民事起诉状"]')).toBeNull()
    expect(aside!.textContent).toContain('newAgent')
    expect(aside!.textContent).toContain('sidebarProjects')

    const summary = Array.from(aside!.querySelectorAll('summary')).find((el) =>
      (el.textContent ?? '').includes('全部应用')
    )
    const topBlock = summary?.parentElement?.parentElement
    expect(topBlock).not.toBeNull()
    expect(topBlock!.classList.contains('min-h-0')).toBe(true)
    expect(topBlock!.classList.contains('overflow-y-auto')).toBe(true)
  })
})
