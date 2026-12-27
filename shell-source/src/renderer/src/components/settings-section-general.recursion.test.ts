// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeAppSettings, type AppSettingsV1 } from '@shared/app-settings'

const chatStoreState = vi.hoisted(() => ({
  busy: false,
  settingsSection: 'general' as const,
  settingsReturnRoute: 'chat' as const,
  mcpThreadId: null as string | null,
  activeThreadId: null as string | null,
  applyI18n: vi.fn().mockResolvedValue(undefined),
  reloadUiSettings: vi.fn().mockResolvedValue(undefined),
  probeRuntime: vi.fn().mockResolvedValue(undefined),
  openInitialSetup: vi.fn(),
  openPlugins: vi.fn(),
  openIm: vi.fn(),
  openSchedule: vi.fn(),
  openCode: vi.fn().mockResolvedValue(undefined),
  setRoute: vi.fn()
}))

const runtimeClientStub = vi.hoisted(() => ({
  getSettings: vi.fn(),
  reconnectRuntime: vi.fn().mockResolvedValue({ ready: true })
}))

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'zh' }
  })
}))

vi.mock('../store/chat-store', () => ({
  useChatStore: Object.assign(
    (selector: (s: typeof chatStoreState) => unknown) => selector(chatStoreState),
    { getState: () => chatStoreState }
  )
}))

vi.mock('../slots/SlotOutlet', () => ({
  SlotOutlet: () => null,
  useSlotEntries: () => []
}))

vi.mock('../agent/runtime-client', () => ({
  rendererRuntimeClient: runtimeClientStub
}))

import { AppearanceSettingsSection, GeneralSettingsSection } from './settings-section-general'
import { SettingsView } from './SettingsView'

const t = (key: string): string => key

function makeCtx(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    t,
    tCommon: t,
    form: {
      locale: 'zh',
      theme: 'system',
      uiFontScale: '100',
      documentLayoutEngine: 'modern',
      notifications: { turnComplete: false },
      workspaceRoot: '',
      appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
      log: { enabled: false, retentionDays: 2 }
    },
    selectControlClass: '',
    update: vi.fn(),
    openOnboardingPreview: vi.fn(),
    pickWorkspace: vi.fn(),
    resetWorkspaceToDefault: vi.fn(),
    workspacePickerError: null,
    logPath: '',
    logDirOpenError: null,
    setLogDirOpenError: vi.fn(),
    ...extra
  }
}

let unmount: (() => Promise<void>) | null = null

async function mountElement(element: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(element)
  })
  unmount = async () => {
    await act(async () => { root.unmount() })
    host.remove()
  }
  return host
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const initialSettings = normalizeAppSettings({} as AppSettingsV1)
  vi.clearAllMocks()
  runtimeClientStub.getSettings.mockResolvedValue(initialSettings)
  runtimeClientStub.reconnectRuntime.mockResolvedValue({ ready: true })
  ;(window as unknown as { dsGui: Record<string, unknown> }).dsGui = {
    platform: 'linux',
    getSettings: vi.fn().mockResolvedValue(initialSettings),
    setSettings: vi.fn().mockResolvedValue(initialSettings),
    getLogPath: vi.fn().mockResolvedValue(''),
    getAirplaneState: vi.fn().mockResolvedValue({ ok: true, status: 200, body: JSON.stringify({ enabled: false }) }),
    setAirplaneState: vi.fn().mockResolvedValue({ ok: true, status: 200, body: JSON.stringify({ enabled: false }) }),
    getRuntimeDiagnostics: vi.fn().mockResolvedValue({ ok: false }),
    getGuiUpdateState: vi.fn().mockResolvedValue(null),
    onGuiUpdateState: vi.fn().mockReturnValue(() => undefined)
  }
})

afterEach(async () => {
  if (unmount) await unmount()
  unmount = null
  document.body.innerHTML = ''
})

describe('BUG-01 regression: AppearanceSettingsSection / GeneralSettingsSection recursion guard', () => {
  it('renders AppearanceSettingsSection without mutual recursion even when appearanceWrapper is true', async () => {
    const host = await mountElement(createElement(AppearanceSettingsSection, { ctx: makeCtx({ appearanceWrapper: true }) }))
    expect(host.querySelectorAll('[data-97-airplane-toggle]').length).toBe(1)
    expect(host.textContent).toContain('外观')
    expect(host.textContent).toContain('通用与高级设置')
    expect(host.querySelectorAll('details').length).toBe(1)
  })

  it('renders GeneralSettingsSection with appearanceWrapper:true and plain ctx without recursion', async () => {
    const wrapped = await mountElement(createElement(GeneralSettingsSection, { ctx: makeCtx({ appearanceWrapper: true }) }))
    expect(wrapped.querySelectorAll('[data-97-airplane-toggle]').length).toBe(1)
    expect(wrapped.querySelectorAll('details').length).toBe(1)
    await unmount!()
    unmount = null

    const plain = await mountElement(createElement(GeneralSettingsSection, { ctx: makeCtx() }))
    expect(plain.querySelectorAll('[data-97-airplane-toggle]').length).toBe(1)
    expect(plain.querySelectorAll('details').length).toBe(0)
  })

  it('mounts SettingsView on Appearance/General and switches tabs back without freezing', async () => {
    const host = await mountElement(createElement(SettingsView))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(host.querySelector('#settings-tab-general')?.getAttribute('aria-selected')).toBe('true')
    expect(host.querySelectorAll('[data-97-airplane-toggle]').length).toBe(1)
    expect(host.textContent).toContain('通用与高级设置')

    const licenseTab = host.querySelector<HTMLButtonElement>('#settings-tab-license')!
    await act(async () => { licenseTab.click() })
    expect(host.textContent).toContain('授权激活')
    expect(host.querySelectorAll('[data-97-airplane-toggle]').length).toBe(0)

    const generalTab = host.querySelector<HTMLButtonElement>('#settings-tab-general')!
    await act(async () => { generalTab.click() })
    expect(host.querySelectorAll('[data-97-airplane-toggle]').length).toBe(1)
    expect(host.textContent).toContain('通用与高级设置')
  })
})
