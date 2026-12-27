// @vitest-environment jsdom
// #196（P2）防复发：首配向导 aria-modal 弹窗焦点圈闭与 Escape 关闭。
// 基线走查（probes/out/baseline-20261226/blind-1 S5.2/S5.3，v7/v8 两跑一致）：
// role=dialog aria-modal 的 <section> 无 onKeyDown——真鼠标点 API Key 输入框使
// 焦点入弹窗后连按 Tab，第 9 步 activeElement 逃出遮罩落到窗口标题栏「最小化」
// （<<ESCAPED），键盘用户可把焦点移到被遮罩盖住的底层控件；弹窗内 Escape 零响应。
// 修复对照同仓同意门 settings-section-legal.tsx LegalConsentBoundary（:34）同款
// 实现：Tab 在对话框内首尾圈闭（中间停点照常走原生）、打开即焦点入对话框（h1
// tabIndex=-1 为焦点锚）、向导卸载时还原焦点、Escape 走 handleClose（等价「关闭」
// 按钮）。本测试以 jsdom 真渲染直驱真 DOM 焦点链断言该机制面；jsdom 不做原生
// Tab 走查（不发生真实焦点移动），圈闭的可观察面即首尾 preventDefault＋focus
// 改写——与实机走查同一 onKeyDown 机制，修复前恰红在「Escape 不关闭/圈闭不
// 发生/焦点不入弹窗」＝票面机制逐字同因。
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

// 照真实向导流造已配置表单：本地 Ollama 预设 + loopback http 端点 + 合成 Key +
// 非空模型清单（与 InitialSetupDialog.test.ts #193 同配方；activeProvider 成形，
// API Key 输入框与三个 select 停点齐全，即票面走查的弹窗形态）。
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

let unmountWizard: (() => Promise<void>) | null = null

async function mountWizard(): Promise<void> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(InitialSetupDialog))
  })
  // 表单经 getSettings 异步落位（loading 面→主弹窗），再冲一次 act 让 setForm 成形。
  await act(async () => {})
  unmountWizard = async () => {
    await act(async () => { root.unmount() })
    container.remove()
  }
}

afterEach(async () => {
  if (unmountWizard) await unmountWizard()
  unmountWizard = null
  document.body.innerHTML = ''
})

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  nativeSettings.getSettings.mockResolvedValue(configuredWizardForm())
})

function dialogSection(): HTMLElement {
  const section = document.querySelector<HTMLElement>('section[role="dialog"][aria-modal="true"]')
  if (!section) throw new Error('wizard dialog section not mounted')
  return section
}

// 与组件 onKeyDown 圈闭同一选择器口径（button/input/select/a[href]，含三个下拉停点）。
function focusables(): HTMLElement[] {
  return [...dialogSection().querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')]
}

function apiKeyInput(): HTMLInputElement {
  const input = dialogSection().querySelector<HTMLInputElement>('input[type="text"]')
  if (!input) throw new Error('api key input not found')
  return input
}

// 从当前焦点元素派发 keydown（bubbles 穿过 section，React onKeyDown 捕获）；
// 焦点在弹窗外时直接派发到 section 本体。
function press(key: string, shiftKey = false): KeyboardEvent {
  const active = document.activeElement
  const target = active instanceof HTMLElement && dialogSection().contains(active) ? active : dialogSection()
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, shiftKey })
  target.dispatchEvent(event)
  return event
}

describe('#196 first-run wizard modal focus trap and Escape', () => {
  it('Escape closes the wizard like the close button (repro step 5: Escape had zero response)', async () => {
    await mountWizard()
    apiKeyInput().focus()
    expect(document.activeElement).toBe(apiKeyInput())
    const event = press('Escape')
    expect(event.defaultPrevented).toBe(true)
    expect(actions.closeInitialSetup).toHaveBeenCalledOnce()
    expect(actions.reloadUiSettings).toHaveBeenCalledOnce()
    // Escape 是关闭语义，不走保存面。
    expect(nativeSettings.setSettings).not.toHaveBeenCalled()
    expect(actions.probeRuntime).not.toHaveBeenCalled()
  })

  it('Tab cycle from the API key input never escapes the dialog (repro steps 2-4: step 9 landed on the titlebar minimize)', async () => {
    await mountWizard()
    const section = dialogSection()
    apiKeyInput().focus()
    for (let step = 1; step <= 20; step++) {
      press('Tab')
      expect(section.contains(document.activeElement), `tab step ${step} escaped the dialog`).toBe(true)
    }
  })

  it('Tab on the last focusable wraps back to the first inside the dialog', async () => {
    await mountWizard()
    const nodes = focusables()
    expect(nodes.length).toBeGreaterThan(1)
    nodes.at(-1)!.focus()
    const event = press('Tab')
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(nodes[0])
  })

  it('Shift+Tab on the first focusable wraps to the last inside the dialog', async () => {
    await mountWizard()
    const nodes = focusables()
    nodes[0]!.focus()
    const event = press('Tab', true)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(nodes.at(-1)!)
  })

  it('Shift+Tab on the dialog heading wraps to the last focusable (heading is the focus anchor, not a dead end)', async () => {
    await mountWizard()
    const nodes = focusables()
    const heading = dialogSection().querySelector<HTMLElement>('h1')
    heading!.focus()
    const event = press('Tab', true)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(nodes.at(-1)!)
  })

  it('Tab between mid-dialog stops stays native (trap only guards the two ends)', async () => {
    await mountWizard()
    const nodes = focusables()
    const mid = nodes[Math.floor(nodes.length / 2)]!
    mid.focus()
    const event = press('Tab')
    expect(event.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(mid)
  })

  it('the wizard opens with focus inside the dialog and restores it to the opener on close', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)
    await mountWizard()
    const section = dialogSection()
    expect(section.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(section.querySelector('h1'))
    await unmountWizard!()
    unmountWizard = null
    expect(document.activeElement).toBe(trigger)
  })
})
