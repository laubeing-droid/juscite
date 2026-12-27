import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useChatStore } from '../../store/chat-store'
import { Sidebar } from './Sidebar'
import type { SidebarView } from './sidebar-navigation-model'

/**
 * #195 防复发：未配 Key 关闭首配向导后 runtimeConnection 停在 'idle'
 * （boot 对 needsInitialSetup 不调度探针，无任何启动在进行）——侧栏
 * 不得再显示「正在启动」的假启动提示；idle 必须说人话并给去设置跳转，
 * 「正在启动」只留给真正在途的 checking。
 *
 * 姿态：真 Sidebar + renderToStaticMarkup（同 Sidebar.plugin-label-guard
 * 骨架；i18n 桩返回键名，断言键出现/缺席即文案分支正确）。
 */

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rd-party', init: (): void => undefined, getResource: (): null => null },
  useTranslation: () => ({
    t: (key: string): string => key,
    i18n: { language: 'zh-CN' }
  })
}))

const noop = (): void => undefined

function renderSidebar(runtimeConnection: 'idle' | 'checking' | 'offline'): string {
  useChatStore.setState({ workspaceRoot: '/tmp/project', clawChannels: [], unreadThreadIds: {}, busy: false })
  return renderToStaticMarkup(
    createElement(Sidebar, {
      threads: [],
      activeThreadId: null,
      activeView: 'chat' satisfies SidebarView,
      dataComplianceSection: 'review',
      desensitizeSection: 'material',
      connectPhoneSidebarOpen: false,
      pluginsActive: false,
      runtimeConnection,
      runtimeReady: false,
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
    } as never)
  )
}

describe('Sidebar runtime connection hints (#195)', () => {
  it('idle (no-key, no probe scheduled) speaks the needs-setup hint instead of the fake starting hint', () => {
    const html = renderSidebar('idle')

    expect(html).toContain('sidebarAgentNeedsSetup')
    expect(html).not.toContain('sidebarAgentStarting')
  })

  it('checking keeps the starting hint and never shows the needs-setup hint', () => {
    const html = renderSidebar('checking')

    expect(html).toContain('sidebarAgentStarting')
    expect(html).not.toContain('sidebarAgentNeedsSetup')
  })

  it('offline keeps the background-retry hint (unchanged)', () => {
    const html = renderSidebar('offline')

    expect(html).toContain('sidebarAgentRetrying')
    expect(html).not.toContain('sidebarAgentStarting')
    expect(html).not.toContain('sidebarAgentNeedsSetup')
  })
})
