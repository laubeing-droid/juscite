// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const storeActions = vi.hoisted(() => ({
  createThread: vi.fn().mockResolvedValue(undefined),
  openDocumentWriting: vi.fn(),
  openLegalResearch: vi.fn(),
  setRoute: vi.fn(),
  openSchedule: vi.fn(),
  openSideConversationDraft: vi.fn(),
  chooseWorkspace: vi.fn().mockResolvedValue(null),
  openPlugins: vi.fn(),
  openSettings: vi.fn()
}))

vi.mock('../store/chat-store', () => ({
  useChatStore: { getState: () => storeActions }
}))

import { CommandPalette, buildCommandPaletteItems, filterCommandPaletteItems } from './CommandPalette'

let unmount: (() => Promise<void>) | null = null

async function mountPalette(initialOpen = false): Promise<void> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(createElement(CommandPalette, { initialOpen }))
  })
  unmount = async () => {
    await act(async () => { root.unmount() })
    host.remove()
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
})

afterEach(async () => {
  if (unmount) await unmount()
  unmount = null
  document.body.innerHTML = ''
})

describe('CommandPalette (#177 item 9)', () => {
  it('opens on Ctrl+K, announces count via aria-live status, and closes on Escape', async () => {
    await mountPalette(false)
    expect(document.querySelector('[data-command-palette="true"]')).toBeNull()

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    const dialog = document.querySelector<HTMLElement>('[data-command-palette="true"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('role')).toBe('dialog')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    const status = dialog?.querySelector('[role="status"][aria-live="polite"]')
    expect(status?.textContent).toContain('找到')

    await act(async () => {
      dialog!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-command-palette="true"]')).toBeNull()
  })

  it('navigates with ArrowDown/Enter and executes the selected high-frequency product action', async () => {
    await mountPalette(true)
    const dialog = document.querySelector<HTMLElement>('[data-command-palette="true"]')!
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    expect(storeActions.openDocumentWriting).toHaveBeenCalledOnce()
    expect(document.querySelector('[data-command-palette="true"]')).toBeNull()
  })

  it('does not open when another modal dialog is active', async () => {
    const otherModal = document.createElement('div')
    otherModal.setAttribute('role', 'dialog')
    otherModal.setAttribute('aria-modal', 'true')
    document.body.appendChild(otherModal)
    await mountPalette(false)

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-command-palette="true"]')).toBeNull()
  })

  it('filters by Chinese and English keywords and never exposes raw internal tool identifiers', () => {
    const items = buildCommandPaletteItems()
    expect(items.length).toBeGreaterThanOrEqual(10)
    for (const item of items) {
      expect(item.label).not.toMatch(/mcp__|tool_|bash|sqlite/i)
    }
    expect(filterCommandPaletteItems(items, '脱敏').map((i) => i.id)).toEqual(['desensitize'])
    expect(filterCommandPaletteItems(items, 'law').map((i) => i.id)).toEqual(['legal-research'])
    expect(filterCommandPaletteItems(items, '不存在的命令xyz')).toEqual([])
  })

  it('routes data-compliance item to valid AppRoute "dataCompliance" (BUG-05)', async () => {
    await mountPalette(true)
    const option = document.querySelector<HTMLButtonElement>('#command-palette-option-data-compliance')
    expect(option).not.toBeNull()
    await act(async () => { option!.click() })
    expect(storeActions.setRoute).toHaveBeenCalledWith('dataCompliance')
    expect(document.querySelector('[data-command-palette="true"]')).toBeNull()
  })

  it('traps Tab and Shift+Tab focus strictly inside the aria-modal dialog (BUG-07)', async () => {
    const bgMenuButton = document.createElement('button')
    bgMenuButton.type = 'button'
    bgMenuButton.textContent = '编辑'
    document.body.appendChild(bgMenuButton)

    await mountPalette(true)
    const dialog = document.querySelector<HTMLElement>('[data-command-palette="true"]')!
    const input = dialog.querySelector<HTMLInputElement>('#command-palette-input')!
    const focusables = [...dialog.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])')]
    expect(focusables.length).toBeGreaterThan(2)
    expect(document.activeElement).toBe(input)

    // Shift+Tab from first focusable wraps to the last focusable inside dialog
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(focusables[focusables.length - 1])
    expect(dialog.contains(document.activeElement)).toBe(true)

    // Tab from last focusable wraps back to the first focusable (input), never escaping to bgMenuButton
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(input)
    expect(document.activeElement).not.toBe(bgMenuButton)

    // Repeated Tab presses stay strictly inside dialog across a full cycle
    for (let i = 0; i < focusables.length + 3; i += 1) {
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      })
      expect(dialog.contains(document.activeElement)).toBe(true)
      expect(document.activeElement).not.toBe(bgMenuButton)
    }
  })
})

