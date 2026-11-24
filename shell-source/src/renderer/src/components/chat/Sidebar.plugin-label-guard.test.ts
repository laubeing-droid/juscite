import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerSlot, type SlotComponentFactory } from '../../slots/slot-registry'
import { useChatStore } from '../../store/chat-store'
import { Sidebar } from './Sidebar'
import type { SidebarView } from './sidebar-navigation-model'

/**
 * PIT #59（RV-12）票面验收：sidebar.pages 的函数 label 不得在 Sidebar 自身
 * render 中无围栏执行——decl.label() 抛错只允许降级该导航行（稳定 fallback），
 * 不得中断 Sidebar render 塌到 AppShell 级 AppErrorBoundary。
 *
 * 姿态：真 Sidebar + 真 SlotRegistry（合成登记，零 electron/零配额）+
 * renderToStaticMarkup（SSR 无错误边界，无围栏时 label 抛错即整树中断，
 * 与票面「异常中断 Sidebar render」同形态）。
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
const factory: SlotComponentFactory = () => {
  throw new Error('component face is fenced by SlotOutlet - not this test')
}

function baseProps(): Record<string, unknown> {
  return {
    threads: [],
    activeThreadId: null,
    activeView: 'chat' satisfies SidebarView,
    dataComplianceSection: 'review',
    desensitizeSection: 'material',
    connectPhoneSidebarOpen: false,
    pluginsActive: false,
    runtimeConnection: 'idle',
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

/** 票面锚合成件：throwing label + 合法 key（keyed 族必填）。 */
function registerThrowingLabelEntry(id: string, label: () => string): void {
  const unsubscribe = registerSlot('sidebar.pages', 'synthetic-plugin-59', {
    name: 'sidebar.pages',
    key: `page-${id}`,
    id,
    label
  }, factory)
  disposers.push(unsubscribe)
}

describe('Sidebar plugin label fence (#59 RV-12)', () => {
  it('defect shape: the unguarded label expression throws in isolation', () => {
    // 票面「原表达式复现」锚：无围栏时插件 label 回调抛错直接冒泡——
    // 修复前该异常发生在 Sidebar render 内，SSR/DOM 均整树中断。
    const throwing = (): string => {
      throw new Error('SYNTHETIC label failure')
    }
    expect(() => throwing()).toThrow('SYNTHETIC label failure')
    const decl = { name: 'sidebar.pages', key: 'page-x', id: 'syn-x', label: throwing as string | (() => string) }
    expect(() => (typeof decl.label === 'function' ? decl.label() : (decl.label ?? decl.id))).toThrow()
  })

  it('a throwing plugin label degrades to the stable fallback and the rest of the sidebar keeps rendering', () => {
    let calls = 0
    const throwingLabel = (): string => {
      calls += 1
      throw new Error('SYNTHETIC label failure')
    }
    registerThrowingLabelEntry('syn-throw', throwingLabel)
    // 正常插件行（静态 label）同族共存
    const normalUnsub = registerSlot('sidebar.pages', 'synthetic-plugin-59', {
      name: 'sidebar.pages',
      key: 'page-ok',
      id: 'syn-ok',
      label: '正常插件页'
    }, factory)
    disposers.push(normalUnsub)

    useChatStore.setState({ workspaceRoot: '', clawChannels: [], unreadThreadIds: {}, busy: false })

    let html: string
    expect(() => {
      html = renderToStaticMarkup(createElement(Sidebar, baseProps() as never))
    }).not.toThrow()

    expect(calls).toBeGreaterThanOrEqual(1) // 围栏覆盖的是调用点，不是吞掉注册
    expect(html!).toContain('syn-throw') // 该导航行降级为宿主自有 decl.id（稳定 fallback）
    expect(html!).toContain('正常插件页') // 正常插件行照常
    expect(html!).toContain('newAgent') // 宿主自有行照常（侧栏继续工作）
    expect(html!).not.toContain('SYNTHETIC label failure')
  })

  it('a plugin entry without label keeps falling back to decl.id (unchanged behavior)', () => {
    const unsub = registerSlot('sidebar.pages', 'synthetic-plugin-59', {
      name: 'sidebar.pages',
      key: 'page-nolabel',
      id: 'syn-nolabel'
    }, factory)
    disposers.push(unsub)
    const html = renderToStaticMarkup(createElement(Sidebar, baseProps() as never))
    expect(html).toContain('syn-nolabel')
  })
})
