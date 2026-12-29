// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { defaultWriteSettings } from '@shared/app-settings'
import zhSettings from '../locales/zh/settings.json'
import { ActivityRail } from './ActivityRail'
import { AppDrawer } from './AppDrawer'
import { buildCommandPaletteItems, filterCommandPaletteItems } from './CommandPalette'
import { RightPanelDock } from './RightPanelDock'
import { RuntimeBanner } from './RuntimeBanner'
import { InlineNoticeView, SecretInput } from './settings-controls'
import { WriteSettingsSection } from './settings-section-write'
import { SidebarCommandRow } from './sidebar/SidebarPrimitives'
import { ThreadContextMenu, ThreadRenameDialog, ThreadRow } from './chat/SidebarProjectsParts'
import { SidebarProjectsSection } from './chat/SidebarProjectsSection'
import { WorkbenchTopBar } from './chat/WorkbenchTopBar'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => undefined }
}))

vi.mock('./chat/ThreadMarks', () => ({
  ThreadMarks: () => null
}))

const sampleThread = {
  id: 't1',
  title: '测试案件：超长标题用于验证悬停提示完整性',
  workspace: '/cases/ws-case-a',
  model: 'auto',
  mode: 'agent',
  updatedAt: new Date().toISOString(),
  preview: '',
  archived: false
}

describe('#177 12-item UI accessibility/operability & #137 settings declutter guards', () => {
  it('Item 1: icon buttons expose readable aria-label and title text', () => {
    const railHtml = renderToStaticMarkup(createElement(ActivityRail, {
      activeView: 'chat', activeRoute: 'chat', appsDrawerOpen: false, phoneActive: false,
      onOpenWorkbench: vi.fn(), onToggleAppsDrawer: vi.fn(), onOpenAutomations: vi.fn(),
      onOpenPlugins: vi.fn(), onTogglePhone: vi.fn(), onOpenSettings: vi.fn()
    }))
    expect(railHtml).toContain('aria-label="railWorkbench"')
    expect(railHtml).toContain('aria-label="railApps"')
    expect(railHtml).toContain('title="settings"')
  })

  it('Item 2: operation feedback is announced via role=alert / role=status + aria-live', () => {
    const errHtml = renderToStaticMarkup(createElement(InlineNoticeView, { notice: { tone: 'error', message: '失败' } }))
    expect(errHtml).toContain('role="alert"')
    expect(errHtml).toContain('aria-live="assertive"')
    const okHtml = renderToStaticMarkup(createElement(InlineNoticeView, { notice: { tone: 'success', message: '已保存' } }))
    expect(okHtml).toContain('role="status"')
    expect(okHtml).toContain('aria-live="polite"')
  })

  it('Item 3: disclosures, dropdowns, tabs, and dialogs expose aria-expanded, aria-controls, aria-modal, role=dialog', () => {
    const railHtml = renderToStaticMarkup(createElement(ActivityRail, {
      activeView: 'chat', activeRoute: 'chat', appsDrawerOpen: true, phoneActive: false,
      onOpenWorkbench: vi.fn(), onToggleAppsDrawer: vi.fn(), onOpenAutomations: vi.fn(),
      onOpenPlugins: vi.fn(), onTogglePhone: vi.fn(), onOpenSettings: vi.fn()
    }))
    expect(railHtml).toContain('aria-expanded="true"')
    expect(railHtml).toContain('aria-controls="app-drawer-dialog"')

    const drawerHtml = renderToStaticMarkup(createElement(AppDrawer, {
      open: true, entries: [{ id: 'doc', label: '文书起草', category: 'knowledge', enabled: true, open: vi.fn() }],
      onClose: vi.fn(), pluginBootStatus: 'done'
    }))
    expect(drawerHtml).toContain('id="app-drawer-dialog"')
    expect(drawerHtml).toContain('role="dialog"')

    const bannerHtml = renderToStaticMarkup(createElement(RuntimeBanner, {
      message: 'offline', detail: 'stack', runtimeReady: false, stageInsetClass: 'px-4',
      t: (k) => k, onOpenSettings: vi.fn(), onRetryConnection: vi.fn()
    }))
    expect(bannerHtml).toContain('aria-expanded="false"')
    expect(bannerHtml).toContain('aria-controls="runtime-banner-details"')

    const renameHtml = renderToStaticMarkup(createElement(ThreadRenameDialog, {
      state: { thread: sampleThread, value: '新标题', submitting: false },
      onClose: vi.fn(), onValueChange: vi.fn(), onSubmit: vi.fn(), t: (k) => k
    }))
    expect(renameHtml).toContain('role="dialog"')
    expect(renameHtml).toContain('aria-modal="true"')
  })

  it('Item 4: status indicators pair color dots/spinners with role=status, aria-label, and sr-only text', () => {
    const unreadHtml = renderToStaticMarkup(createElement(ThreadRow, {
      thread: sampleThread, active: false, deleting: false, locale: 'zh-CN',
      showRunning: false, showUnread: true, onSelect: vi.fn(), onContextMenu: vi.fn(),
      onOpenMenu: vi.fn(), onRename: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(), onRestore: vi.fn()
    }))
    expect(unreadHtml).toContain('role="status"')
    expect(unreadHtml).toContain('aria-label="sidebarThreadUnread"')
    expect(unreadHtml).toContain('<span class="sr-only">sidebarThreadUnread</span>')

    const topbarHtml = renderToStaticMarkup(createElement(WorkbenchTopBar, {
      rightPanelMode: null, onToggleRightPanelMode: vi.fn(),
      sideChatCount: 1, sideChatRunningCount: 1, onOpenSideChat: vi.fn()
    }))
    expect(topbarHtml).toContain('role="status"')
    expect(topbarHtml).toContain('<span class="sr-only">running</span>')
  })

  it('Item 5: truncated sidebar/header/drawer labels provide title tooltips for full text', () => {
    const rowHtml = renderToStaticMarkup(createElement(SidebarCommandRow, {
      icon: createElement('span'), label: '超长侧栏菜单条目名称', onClick: vi.fn()
    }))
    expect(rowHtml).toContain('title="超长侧栏菜单条目名称"')

    const drawerHtml = renderToStaticMarkup(createElement(AppDrawer, {
      open: true, entries: [{ id: 'case-hub', label: '法律案件工作台扩展页', category: 'cases', enabled: true, open: vi.fn() }],
      onClose: vi.fn(), pluginBootStatus: 'done'
    }))
    expect(drawerHtml).toContain('title="法律案件工作台扩展页"')
  })

  it('Item 6: async slot toolbars reserve stable layout containers without jumping primary actions', () => {
    const topbarHtml = renderToStaticMarkup(createElement(WorkbenchTopBar, {
      rightPanelMode: null, onToggleRightPanelMode: vi.fn()
    }))
    expect(topbarHtml).toContain('min-h-[32px]')
    expect(topbarHtml).toContain('data-stable-slot-tray="header-actions"')
    const composerSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'chat', 'FloatingComposer.tsx'), 'utf8')
    expect(composerSrc).toContain('data-stable-slot-tray="composer-activity"')
  })

  it('Item 7: core navigation and panel chrome use standard DOM controls without custom canvas widgets', () => {
    const dockHtml = renderToStaticMarkup(createElement(RightPanelDock, {
      tabs: [{ id: 'tab-1', type: 'files', workspace: '/cases/ws', openedAt: 1 }],
      activeTabId: 'tab-1', workspaceRoot: '/cases/ws', panelWidthPx: 420,
      onSelectTab: vi.fn(), onCloseTab: vi.fn(), onOpenTabType: vi.fn(), onClosePanel: vi.fn(),
      blocks: [], devPreviewBlocks: [], latestDevPreviewUrl: null, conversationFiles: [],
      artifacts: [], activeThreadId: 't1', filePreviewTarget: null, workspaceRootRaw: '/cases/ws',
      busy: false, runtimeReady: true, sidePanelOpen: false, onOpenSideChatDraft: vi.fn(),
      onPreviewArtifact: vi.fn(), onDownloadArtifact: vi.fn(), onBackToArtifactTask: vi.fn(),
      onOpenWorkspaceFile: vi.fn(), onOpenConversationFile: vi.fn(), onOpenPlan: vi.fn(), onBuildPlan: vi.fn()
    }))
    expect(dockHtml).toContain('role="tablist"')
    expect(dockHtml).toContain('role="tab"')
    expect(dockHtml).toContain('aria-controls="right-panel-tabpanel"')
    expect(dockHtml).not.toContain('<canvas')
  })

  it('Item 8 & Item 9: command palette exposes searchable core actions and keyboard shortcut help (Ctrl+/)', () => {
    const items = buildCommandPaletteItems()
    const shortcutItem = items.find((i) => i.id === 'settings-shortcuts')
    expect(shortcutItem).toBeDefined()
    expect(shortcutItem?.shortcut).toBe('Ctrl+/')
    expect(filterCommandPaletteItems(items, '快捷键').map((i) => i.id)).toContain('settings-shortcuts')
    expect(filterCommandPaletteItems(items, '文书').map((i) => i.id)).toContain('doc-writing')

    const menuHtml = renderToStaticMarkup(createElement(ThreadContextMenu, {
      state: { thread: sampleThread, x: 10, y: 10 }, busy: false,
      onClose: vi.fn(), onRename: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(), onRestore: vi.fn(), t: (k) => k
    }))
    expect(menuHtml).toContain('role="menu"')
    expect(menuHtml).toContain('role="menuitem"')
  })

  it('Item 10: ThreadRow exposes explicit menu trigger and direct action buttons alongside onContextMenu', () => {
    const html = renderToStaticMarkup(createElement(ThreadRow, {
      thread: sampleThread, active: false, deleting: false, locale: 'zh-CN',
      showRunning: false, showUnread: false, onSelect: vi.fn(), onContextMenu: vi.fn(),
      onOpenMenu: vi.fn(), onRename: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(), onRestore: vi.fn()
    }))
    expect(html).toContain('aria-label="更多操作"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-label="sidebarThreadRename"')
    expect(html).toContain('aria-label="sidebarThreadArchive"')
    expect(html).toContain('aria-label="sidebarThreadDelete"')
  })

  it('Item 11: destructive thread delete/archive require confirmation and archiving offers inline Undo restore', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const onArchive = vi.fn().mockResolvedValue(undefined)
    const onDelete = vi.fn().mockResolvedValue(undefined)
    const onRestore = vi.fn().mockResolvedValue(undefined)

    try {
      act(() => {
        root.render(createElement(SidebarProjectsSection, {
          threads: [sampleThread], activeView: 'chat', activeThreadId: null, runtimeReady: true,
          searchQuery: '', showArchived: false, workspaceRoot: '/cases/ws-case-a', workspaceRoots: ['/cases/ws-case-a'],
          busy: false, watchTurnCompletion: {}, unreadThreadIds: {}, locale: 'zh-CN',
          onPickWorkspace: vi.fn(), onRemoveWorkspace: vi.fn().mockResolvedValue(undefined),
          onCreateThreadInWorkspace: vi.fn(), onSelectThread: vi.fn(),
          onRenameThread: vi.fn().mockResolvedValue(undefined),
          onArchiveThread: onArchive, onDeleteThread: onDelete, onRestoreThread: onRestore,
          onSearchQueryChange: vi.fn(), onShowArchivedChange: vi.fn(), t: (k) => k
        }))
      })
      const archiveBtn = host.querySelector<HTMLButtonElement>('button[aria-label="sidebarThreadArchive"]')
      expect(archiveBtn).not.toBeNull()
      await act(async () => { archiveBtn!.click() })
      expect(confirmSpy).toHaveBeenCalled()
      expect(onArchive).toHaveBeenCalledWith('t1')

      const undoBanner = host.querySelector('[data-undo-archive-banner="true"]')
      expect(undoBanner).not.toBeNull()
      const undoBtn = undoBanner!.querySelector<HTMLButtonElement>('button')
      expect(undoBtn?.textContent).toBe('撤销')
      await act(async () => { undoBtn!.click() })
      expect(onRestore).toHaveBeenCalledWith('t1')

      confirmSpy.mockReturnValue(false)
      const deleteBtn = host.querySelector<HTMLButtonElement>('button[aria-label="sidebarThreadDelete"]')
      await act(async () => { deleteBtn!.click() })
      expect(onDelete).not.toHaveBeenCalled()
    } finally {
      confirmSpy.mockRestore()
      act(() => root.unmount())
      host.remove()
    }
  })

  it('Item 12: SecretInput masks sensitive credentials by default (type=password)', () => {
    const html = renderToStaticMarkup(createElement(SecretInput, {
      value: 'sk-synthetic-secret', visible: false, onToggleVisibility: vi.fn(),
      onChange: vi.fn(), showLabel: '显示密钥', hideLabel: '隐藏密钥'
    }))
    expect(html).toContain('type="password"')
    expect(html).toContain('aria-label="显示密钥"')
  })

  it('removes maxTokens and longMaxTokens generation parameters from WriteSettingsSection (#137)', () => {
    const html = renderToStaticMarkup(createElement(WriteSettingsSection, {
      ctx: {
        t: (k: string) => k, form: { write: defaultWriteSettings() }, update: vi.fn(),
        showApiKey: false, setShowApiKey: vi.fn(), selectControlClass: 'select',
        pickWriteWorkspace: vi.fn(), resetWriteWorkspaceToDefault: vi.fn(), writeWorkspacePickerError: null,
        writeInlineApiKeyInherited: true, effectiveWriteInlineApiKey: 'sk-test',
        writeInlineBaseUrlInherited: true, effectiveWriteInlineBaseUrl: 'https://api.deepseek.com',
        writeInlineModelInherited: true, effectiveWriteInlineModel: 'deepseek-chat',
        setWriteDebugModalOpen: vi.fn(), loadWriteDebugEntries: vi.fn()
      }
    }))
    expect(html).not.toContain('writeInlineCompletionMaxTokens')
    expect(html).not.toContain('writeInlineLongCompletionMaxTokens')
  })

  it('keeps locales/zh/settings.json user-facing values free of SQLite, 沙箱, and raw token jargon (#137)', () => {
    const values = Object.values(zhSettings).filter((v): v is string => typeof v === 'string')
    for (const value of values) {
      const withoutPlaceholders = value.replace(/\{\{[^}]+\}\}/g, '')
      expect(withoutPlaceholders).not.toMatch(/SQLite/i)
      expect(withoutPlaceholders).not.toContain('沙箱')
      expect(withoutPlaceholders).not.toMatch(/\btokens?\b/i)
    }
  })
})
