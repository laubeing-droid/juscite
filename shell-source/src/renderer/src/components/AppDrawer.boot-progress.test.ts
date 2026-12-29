// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}))

import { AppDrawer } from './AppDrawer'
import { SLOT_KEYS, listFamilyEntries, registerSlot, removeSlotEntry } from '../slots/slot-registry'

describe('AppDrawer plugin boot progress indicator (#212)', () => {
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
    for (const key of SLOT_KEYS) for (const entry of listFamilyEntries(key)) removeSlotEntry(entry.entryId)
  })

  it('shows role=status loading notice while running and clears it once done with plugin rows visible', () => {
    const baseEntries = [
      { id: 'settings', label: '设置', category: 'desktop' as const, enabled: true, open: vi.fn() }
    ]

    act(() => {
      root.render(createElement(AppDrawer, {
        open: true,
        entries: baseEntries,
        onClose: vi.fn(),
        onOpenPluginPage: vi.fn(),
        pluginBootStatus: 'running'
      }))
    })

    const status = host.querySelector('[role="status"]')
    expect(status).not.toBeNull()
    expect(status?.textContent).toContain('正在加载扩展应用…')
    expect(host.querySelector('[data-app-drawer-row="plugin:cases-workbench"]')).toBeNull()

    // Plugin finishes mounting and registers its sidebar.pages slot, status transitions to done
    act(() => {
      registerSlot(
        'sidebar.pages',
        'juscite-cases',
        { name: 'sidebar.pages', id: 'cases-workbench', key: 'cases-workbench', scope: 'application', category: 'cases', label: '案件工作台' },
        () => createElement('div')
      )
      root.render(createElement(AppDrawer, {
        open: true,
        entries: baseEntries,
        onClose: vi.fn(),
        onOpenPluginPage: vi.fn(),
        pluginBootStatus: 'done'
      }))
    })

    expect(host.querySelector('[role="status"]')).toBeNull()
    const pluginRow = host.querySelector('[data-app-drawer-row="plugin:cases-workbench"]')
    expect(pluginRow).not.toBeNull()
    expect(pluginRow?.textContent).toContain('案件工作台')
  })
})
