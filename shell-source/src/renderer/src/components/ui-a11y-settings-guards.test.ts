import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { defaultWriteSettings } from '@shared/app-settings'
import zhSettings from '../locales/zh/settings.json'
import { InlineNoticeView } from './settings-controls'
import { WriteSettingsSection } from './settings-section-write'
import { ThreadRow } from './chat/SidebarProjectsParts'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => undefined }
}))

vi.mock('./chat/ThreadMarks', () => ({
  ThreadMarks: () => null
}))

describe('#177 & #137 UI accessibility and settings declutter guards', () => {
  it('announces InlineNoticeView via role=alert for errors and role=status aria-live=polite otherwise', () => {
    const errHtml = renderToStaticMarkup(createElement(InlineNoticeView, { notice: { tone: 'error', message: '失败' } }))
    expect(errHtml).toContain('role="alert"')
    expect(errHtml).toContain('aria-live="assertive"')

    const okHtml = renderToStaticMarkup(createElement(InlineNoticeView, { notice: { tone: 'success', message: '已保存' } }))
    expect(okHtml).toContain('role="status"')
    expect(okHtml).toContain('aria-live="polite"')
  })

  it('exposes visible rename button parity on ThreadRow alongside archive and delete (#177 item 10)', () => {
    const html = renderToStaticMarkup(createElement(ThreadRow, {
      thread: {
        id: 't1',
        title: '测试案件',
        workspace: '/tmp/ws',
        updatedAt: new Date().toISOString(),
        preview: '',
        archived: false
      },
      active: false,
      deleting: false,
      locale: 'zh-CN',
      showRunning: false,
      showUnread: false,
      onSelect: vi.fn(),
      onContextMenu: vi.fn(),
      onRename: vi.fn(),
      onArchive: vi.fn(),
      onDelete: vi.fn(),
      onRestore: vi.fn()
    }))
    expect(html).toContain('aria-label="sidebarThreadRename"')
    expect(html).toContain('aria-label="sidebarThreadArchive"')
    expect(html).toContain('aria-label="sidebarThreadDelete"')
  })

  it('removes maxTokens and longMaxTokens generation parameters from WriteSettingsSection (#137)', () => {
    const html = renderToStaticMarkup(createElement(WriteSettingsSection, {
      ctx: {
        t: (k: string) => k,
        form: { write: defaultWriteSettings() },
        update: vi.fn(),
        showApiKey: false,
        setShowApiKey: vi.fn(),
        selectControlClass: 'select',
        pickWriteWorkspace: vi.fn(),
        resetWriteWorkspaceToDefault: vi.fn(),
        writeWorkspacePickerError: null,
        writeInlineApiKeyInherited: true,
        effectiveWriteInlineApiKey: 'sk-test',
        writeInlineBaseUrlInherited: true,
        effectiveWriteInlineBaseUrl: 'https://api.deepseek.com',
        writeInlineModelInherited: true,
        effectiveWriteInlineModel: 'deepseek-chat',
        setWriteDebugModalOpen: vi.fn(),
        loadWriteDebugEntries: vi.fn()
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
