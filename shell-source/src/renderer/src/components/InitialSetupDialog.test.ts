import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { defaultClawSettings, defaultKeyboardShortcuts, defaultJusciteRuntimeSettings, defaultModelProviderSettings, defaultScheduleSettings, defaultWriteSettings, isJusciteModelAuthConfigured, type AppSettingsV1 } from '@shared/app-settings'

const actions = vi.hoisted(() => ({
  initialSetupMode: 'required', closeInitialSetup: vi.fn(), setRoute: vi.fn(),
  reloadUiSettings: vi.fn().mockResolvedValue(undefined), applyI18nFromSettings: vi.fn(), probeRuntime: vi.fn()
}))
const nativeSettings = vi.hoisted(() => ({ getSettings: vi.fn(), setSettings: vi.fn() }))
const hooks = vi.hoisted(() => ({ form: null as unknown, stateIndex: 0 }))
// Wiring-only unit: no renderer, native preload, model or privacy engine is mocked as accepted.
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: vi.fn(), useState: (initial: unknown) => [hooks.stateIndex++ === 0 ? hooks.form : initial, vi.fn()] }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../store/chat-store', () => ({ useChatStore: (select: (value: typeof actions) => unknown) => select(actions) }))
vi.mock('../agent/runtime-client', () => ({ rendererRuntimeClient: nativeSettings }))

import { InitialSetupDialog } from './InitialSetupDialog'

function localButton(node: ReactNode): ReactElement<{ children?: ReactNode; disabled?: boolean; onClick: () => void }> | undefined {
  if (Array.isArray(node)) return node.map(localButton).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<{ children?: ReactNode; disabled?: boolean; onClick: () => void }>
  return element.type === 'button' && element.props.children === 'firstRunLocalPrivacy' ? element : localButton(element.props.children)
}

const unconfigured: AppSettingsV1 = {
  version: 1, locale: 'zh', theme: 'system', uiFontScale: '100',
  provider: defaultModelProviderSettings(), agents: { juscite: defaultJusciteRuntimeSettings() },
  workspaceRoot: '/synthetic/workspace', log: { enabled: false, retentionDays: 7 },
  notifications: { turnComplete: true }, appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
  keyboardShortcuts: defaultKeyboardShortcuts(), write: defaultWriteSettings(),
  claw: defaultClawSettings(), schedule: defaultScheduleSettings(), guiUpdate: { channel: 'stable' }
}

describe('first-run local privacy entry', () => {
  beforeEach(() => { vi.clearAllMocks(); hooks.stateIndex = 0 })

  it.each([['loading', null], ['normal without a model key', unconfigured]] as const)('%s can open local privacy without saving or probing a model', (_state, form) => {
    hooks.form = form
    expect(isJusciteModelAuthConfigured(unconfigured)).toBe(false)
    const button = localButton(InitialSetupDialog())
    expect(button).toBeDefined()
    expect(button?.props.disabled).not.toBe(true)
    button!.props.onClick()
    expect(actions.closeInitialSetup).toHaveBeenCalledOnce()
    expect(actions.reloadUiSettings).toHaveBeenCalledOnce()
    expect(actions.setRoute).toHaveBeenCalledExactlyOnceWith('desensitize')
    expect(nativeSettings.setSettings).not.toHaveBeenCalled()
    expect(actions.probeRuntime).not.toHaveBeenCalled()
  })
})
