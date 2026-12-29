// @vitest-environment jsdom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => ({
      railLabel: '功能栏',
      railWorkbench: '工作台',
      railApps: '应用',
      railProactive: '主动服务',
      railProactiveUnavailable: '即将上线',
      railAutomations: '自动化',
      railPlugins: '插件',
      claw: '手机连接',
      settings: '设置',
      appDrawerSearch: '搜索应用',
      appDrawerClose: '关闭',
      appDrawerEmpty: '暂无可用应用',
      appDrawerNoResults: '无匹配应用',
      appDrawerPinned: '已固定',
      appDrawerRecent: '最近使用',
      appDrawerPin: '固定',
      appDrawerUnpin: '取消固定'
    }[key] ?? key)
  })
}))

import { ActivityRail } from './ActivityRail'
import { AppDrawer } from './AppDrawer'

function RailWithDrawerHarness() {
  const [open, setOpen] = useState(false)
  return createElement(
    'div',
    null,
    createElement(ActivityRail, {
      activeView: 'chat',
      activeRoute: 'chat',
      appsDrawerOpen: open,
      phoneActive: false,
      onOpenWorkbench: vi.fn(),
      onToggleAppsDrawer: () => setOpen((v) => !v),
      onOpenAutomations: vi.fn(),
      onOpenPlugins: vi.fn(),
      onTogglePhone: vi.fn(),
      onOpenSettings: vi.fn()
    }),
    createElement(AppDrawer, {
      open,
      entries: [{ id: 'settings', label: '设置', category: 'desktop', enabled: true, open: vi.fn() }],
      onClose: () => setOpen(false),
      pluginBootStatus: 'done'
    })
  )
}

describe('ActivityRail Apps drawer state (#228)', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('syncs aria-expanded and data-state on click toggle and Escape close', () => {
    act(() => root.render(createElement(RailWithDrawerHarness)))

    const appsBtn = host.querySelector<HTMLButtonElement>('button[aria-label="应用"]')
    expect(appsBtn).not.toBeNull()
    expect(appsBtn?.getAttribute('aria-expanded')).toBe('false')
    expect(appsBtn?.getAttribute('data-state')).toBe('closed')
    expect(host.querySelector('[data-u6-app-drawer="true"]')).toBeNull()

    // First click opens drawer
    act(() => { appsBtn!.click() })
    expect(appsBtn?.getAttribute('aria-expanded')).toBe('true')
    expect(appsBtn?.getAttribute('data-state')).toBe('open')
    const drawer = host.querySelector<HTMLDivElement>('[data-u6-app-drawer="true"]')
    expect(drawer).not.toBeNull()

    // Second click explicitly toggles closed
    act(() => { appsBtn!.click() })
    expect(appsBtn?.getAttribute('aria-expanded')).toBe('false')
    expect(appsBtn?.getAttribute('data-state')).toBe('closed')
    expect(host.querySelector('[data-u6-app-drawer="true"]')).toBeNull()

    // Re-open, then Escape closes drawer and syncs button attributes
    act(() => { appsBtn!.click() })
    expect(appsBtn?.getAttribute('aria-expanded')).toBe('true')
    expect(appsBtn?.getAttribute('data-state')).toBe('open')
    const reopened = host.querySelector<HTMLDivElement>('[data-u6-app-drawer="true"]')!
    act(() => {
      reopened.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(appsBtn?.getAttribute('aria-expanded')).toBe('false')
    expect(appsBtn?.getAttribute('data-state')).toBe('closed')
    expect(host.querySelector('[data-u6-app-drawer="true"]')).toBeNull()
  })
})
