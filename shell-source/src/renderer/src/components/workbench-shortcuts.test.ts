// @vitest-environment jsdom
// #197（P2）防复发：首配向导 aria-modal 遮罩打开时，应用级快捷键不得穿透遮罩
// 改底层路由/会话。基线走查（probes/out/baseline-20261226/blind-1 S5.4/S5.5）：
// 向导弹窗在位按 Ctrl+, → 底层路由切到设置页（遮罩仍在）；按 Ctrl+N → 底层会话
// 被创建/切换。根因＝Workbench window 捕获级 keydown 对弹窗无感知（AppShell 兄弟
// 挂载，遮罩只挡鼠标）。修复＝useWorkbenchShortcuts（自 Workbench.tsx 原位提取，
// 逻辑零改写）在命令解析后加模态守卫：[role="dialog"][aria-modal="true"] 在位即
// 让路——不执行命令、不 preventDefault（弹窗自身的 Tab 圈闭/Escape 由其 onKeyDown
// #196 处理，事件照常派发）。本测试 jsdom 真渲染真首配向导（与
// InitialSetupDialog.focus.test.ts 同配方）＋真 hook 探针直驱真 window 监听链：
// 修复前恰红在「遮罩在位命令照执行」，即票面机制逐字同因。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import {
  defaultClawSettings,
  defaultKeyboardShortcuts,
  defaultJusciteRuntimeSettings,
  defaultModelProviderSettings,
  defaultScheduleSettings,
  defaultWriteSettings,
  resolveKeyboardShortcutBindings,
  type AppSettingsV1
} from '@shared/app-settings'

const actions = vi.hoisted(() => ({
  initialSetupMode: 'required', closeInitialSetup: vi.fn(), setRoute: vi.fn(),
  reloadUiSettings: vi.fn().mockResolvedValue(undefined), applyI18nFromSettings: vi.fn().mockResolvedValue(undefined), probeRuntime: vi.fn(),
  busy: false
}))
const nativeSettings = vi.hoisted(() => ({ getSettings: vi.fn(), setSettings: vi.fn(), reconnectRuntime: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../store/chat-store', () => ({ useChatStore: (select: (value: typeof actions) => unknown) => select(actions) }))
vi.mock('../agent/runtime-client', () => ({ rendererRuntimeClient: nativeSettings }))

import { InitialSetupDialog } from './InitialSetupDialog'
import { useWorkbenchShortcuts } from './workbench-shortcuts'

const probeActions = vi.hoisted(() => ({
  chooseWorkspace: vi.fn().mockResolvedValue(null),
  createThread: vi.fn().mockResolvedValue(undefined),
  handleGuiPlanCommand: vi.fn().mockResolvedValue(undefined),
  openSettings: vi.fn(),
  setMode: vi.fn(),
  runDesktopCommand: vi.fn().mockResolvedValue(undefined)
}))

const defaultBindings = resolveKeyboardShortcutBindings(defaultKeyboardShortcuts())

// 照真实向导流造已配置表单（与 InitialSetupDialog.focus.test.ts 同配方；合成假
// 密钥取 publish-rules 登记表既有 fixture 值）。
function configuredWizardForm(): AppSettingsV1 {
  const unconfigured: AppSettingsV1 = {
    version: 1, locale: 'zh', theme: 'system', uiFontScale: '100',
    provider: defaultModelProviderSettings(), agents: { juscite: defaultJusciteRuntimeSettings() },
    workspaceRoot: '/synthetic/workspace', log: { enabled: false, retentionDays: 7 },
    notifications: { turnComplete: true }, appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
    keyboardShortcuts: defaultKeyboardShortcuts(), write: defaultWriteSettings(),
    claw: defaultClawSettings(), schedule: defaultScheduleSettings(), guiUpdate: { channel: 'stable' }
  }
  return {
    ...unconfigured,
    provider: {
      ...unconfigured.provider,
      providers: unconfigured.provider.providers.map((profile) => profile.id === 'ollama'
        ? { ...profile, apiKey: 'sk-synth-runtime-0123456789abcdef-B0R3', baseUrl: 'http://127.0.0.1:11434', endpointFormat: 'chat_completions', models: ['synthetic-model'] }
        : profile)
    },
    agents: { juscite: { ...defaultJusciteRuntimeSettings(), providerId: 'ollama', model: 'synthetic-model' } }
  }
}

// 底层 Workbench 侧探针：真挂 useWorkbenchShortcuts（与 Workbench.tsx 同一调用面），
// 动作面换桩，命令是否执行只看桩调用。
function ShortcutProbe(): React.ReactElement | null {
  useWorkbenchShortcuts({
    chooseWorkspace: probeActions.chooseWorkspace,
    createThread: probeActions.createThread,
    handleGuiPlanCommand: probeActions.handleGuiPlanCommand,
    keyboardShortcutBindings: defaultBindings,
    mode: 'agent',
    openSettings: probeActions.openSettings,
    setMode: probeActions.setMode
  })
  return null
}

let unmountProbe: (() => Promise<void>) | null = null
let unmountWizard: (() => Promise<void>) | null = null

async function mountProbe(): Promise<void> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(ShortcutProbe))
  })
  unmountProbe = async () => {
    await act(async () => { root.unmount() })
    container.remove()
  }
}

async function mountWizard(): Promise<void> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(InitialSetupDialog))
  })
  await act(async () => {})
  unmountWizard = async () => {
    await act(async () => { root.unmount() })
    container.remove()
  }
}

function wizardDialog(): HTMLElement {
  const section = document.querySelector<HTMLElement>('section[role="dialog"][aria-modal="true"]')
  if (!section) throw new Error('wizard dialog section not mounted')
  return section
}

function apiKeyInput(): HTMLInputElement {
  const input = wizardDialog().querySelector<HTMLInputElement>('input[type="text"]')
  if (!input) throw new Error('api key input not found')
  return input
}

// 票面路径：keydown 派发到 window（Workbench 监听挂 window 捕获级）。
function pressOnWindow(init: { key: string; ctrlKey?: boolean; shiftKey?: boolean }): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
  window.dispatchEvent(event)
  return event
}

beforeEach(async () => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  nativeSettings.getSettings.mockResolvedValue(configuredWizardForm())
  ;(window as unknown as { dsGui: unknown }).dsGui = { runDesktopCommand: probeActions.runDesktopCommand }
  await mountProbe()
})

afterEach(async () => {
  if (unmountWizard) await unmountWizard()
  if (unmountProbe) await unmountProbe()
  unmountWizard = null
  unmountProbe = null
  delete (window as unknown as { dsGui?: unknown }).dsGui
  document.body.innerHTML = ''
})

describe('#197 first-run wizard mask blocks app-level shortcuts', () => {
  it('Ctrl+, / Ctrl+N / Shift+Tab do not change route, session or plan mode while the wizard mask is open (repro S5.4/S5.5)', async () => {
    await mountWizard()
    const settingsEvent = pressOnWindow({ key: ',', ctrlKey: true })
    expect(probeActions.openSettings).not.toHaveBeenCalled()
    expect(settingsEvent.defaultPrevented).toBe(false)
    const newChatEvent = pressOnWindow({ key: 'n', ctrlKey: true })
    expect(probeActions.createThread).not.toHaveBeenCalled()
    expect(newChatEvent.defaultPrevented).toBe(false)
    const planEvent = pressOnWindow({ key: 'Tab', shiftKey: true })
    expect(probeActions.setMode).not.toHaveBeenCalled()
    expect(probeActions.handleGuiPlanCommand).not.toHaveBeenCalled()
    expect(planEvent.defaultPrevented).toBe(false)
  })

  it('reload (Ctrl+R) does not reach the desktop command channel while the mask is open', async () => {
    await mountWizard()
    const reloadEvent = pressOnWindow({ key: 'r', ctrlKey: true })
    expect(probeActions.runDesktopCommand).not.toHaveBeenCalled()
    expect(reloadEvent.defaultPrevented).toBe(false)
  })

  it('the same shortcuts work normally again once the wizard is closed (guard is live, not sticky)', async () => {
    const newChatEvent = pressOnWindow({ key: 'n', ctrlKey: true })
    expect(probeActions.createThread).toHaveBeenCalledOnce()
    expect(newChatEvent.defaultPrevented).toBe(true)
    const settingsEvent = pressOnWindow({ key: ',', ctrlKey: true })
    expect(probeActions.openSettings).toHaveBeenCalledOnce()
    expect(settingsEvent.defaultPrevented).toBe(true)
    const reloadEvent = pressOnWindow({ key: 'r', ctrlKey: true })
    expect(probeActions.runDesktopCommand).toHaveBeenCalledWith('reload')
    expect(reloadEvent.defaultPrevented).toBe(true)
  })

  it('the guard passes events through uncancelled so dialog-own keys still work (Escape closes the wizard while the guard is armed)', async () => {
    await mountWizard()
    const input = apiKeyInput()
    input.focus()
    const settingsEvent = new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true, cancelable: true })
    input.dispatchEvent(settingsEvent)
    expect(settingsEvent.defaultPrevented).toBe(false)
    expect(probeActions.openSettings).not.toHaveBeenCalled()
    const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.dispatchEvent(escapeEvent)
    expect(actions.closeInitialSetup).toHaveBeenCalledOnce()
  })
})
