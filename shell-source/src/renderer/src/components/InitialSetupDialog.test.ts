import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { defaultClawSettings, defaultKeyboardShortcuts, defaultJusciteRuntimeSettings, defaultModelProviderSettings, defaultScheduleSettings, defaultWriteSettings, isJusciteModelAuthConfigured, type AppSettingsV1 } from '@shared/app-settings'

const actions = vi.hoisted(() => ({
  initialSetupMode: 'required', closeInitialSetup: vi.fn(), setRoute: vi.fn(),
  reloadUiSettings: vi.fn().mockResolvedValue(undefined), applyI18nFromSettings: vi.fn(), probeRuntime: vi.fn(),
  busy: false
}))
const nativeSettings = vi.hoisted(() => ({ getSettings: vi.fn(), setSettings: vi.fn(), reconnectRuntime: vi.fn() }))
const hooks = vi.hoisted(() => ({ form: null as unknown, stateIndex: 0 }))
// Wiring-only unit: no renderer, native preload, model or privacy engine is mocked as accepted.
// #196：组件新增 useRef（对话框焦点锚），wiring 无渲染器，桩面与 useState/useEffect 同口径。
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: vi.fn(), useRef: () => ({ current: null }), useState: (initial: unknown) => [hooks.stateIndex++ === 0 ? hooks.form : initial, vi.fn()] }))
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

function saveButton(node: ReactNode): ReactElement<{ children?: ReactNode; disabled?: boolean; onClick: () => void }> | undefined {
  if (Array.isArray(node)) return node.map(saveButton).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<{ children?: ReactNode; disabled?: boolean; onClick: () => void }>
  return element.type === 'button' && element.props.children === 'firstRunSave' ? element : saveButton(element.props.children)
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

// ==== #193：首配保存必须让运行中 runtime 拿到新端点配置 ====
// 端点/凭据只经 runtime spawn env 注入、settings:set 只落盘——保存后必须走一次
// 显式 forceRestart 重连（与模型切换/设置页同一条通道），否则健康旧进程带着保存前
// 的空端点 env 继续跑，不重启首次生成即被阻断（基线 run0-smoke-dev5/6/7 实录）。
describe('first-run save applies model config to the running runtime (#193)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hooks.stateIndex = 0
    actions.busy = false
  })

  // 照真实向导流造已配置表单：本地 Ollama 预设 + loopback http 端点 + 合成 Key
  // （票面配方；loopback http 只在 ollama/local 档放行）。
  function configuredWizardForm(): AppSettingsV1 {
    return {
      ...unconfigured,
      provider: {
        ...unconfigured.provider,
        providers: unconfigured.provider.providers.map((profile) => profile.id === 'ollama'
          ? { ...profile, apiKey: 'sk-synth-runtime-0123456789abcdef-B0R3', baseUrl: 'http://127.0.0.1:11434', endpointFormat: 'chat_completions', models: ['synthetic-model'] }
          : profile)
      },
      agents: {
        juscite: {
          ...defaultJusciteRuntimeSettings(),
          providerId: 'ollama',
          model: 'synthetic-model'
        }
      }
    }
  }

  it('save applies through the forceRestart reconnect channel, then closes the wizard', async () => {
    hooks.form = configuredWizardForm()
    expect(isJusciteModelAuthConfigured(configuredWizardForm())).toBe(true)
    nativeSettings.setSettings.mockResolvedValue(configuredWizardForm())
    nativeSettings.reconnectRuntime.mockResolvedValue({ ready: true, port: 38899, generation: 2 })
    const button = saveButton(InitialSetupDialog())
    expect(button).toBeDefined()
    await button!.props.onClick()
    expect(nativeSettings.setSettings).toHaveBeenCalledOnce()
    expect(nativeSettings.reconnectRuntime).toHaveBeenCalledExactlyOnceWith({ forceRestart: true })
    expect(actions.closeInitialSetup).toHaveBeenCalledOnce()
    expect(actions.probeRuntime).toHaveBeenCalledExactlyOnceWith('background')
  })

  it('reconnect failure at save keeps the wizard open (named error at save, not at first generation)', async () => {
    hooks.form = configuredWizardForm()
    nativeSettings.setSettings.mockResolvedValue(configuredWizardForm())
    nativeSettings.reconnectRuntime.mockRejectedValue(new Error('byok_invalid_base_url: not https'))
    const button = saveButton(InitialSetupDialog())
    await button!.props.onClick()
    expect(nativeSettings.reconnectRuntime).toHaveBeenCalledOnce()
    expect(actions.closeInitialSetup).not.toHaveBeenCalled()
    expect(actions.probeRuntime).not.toHaveBeenCalled()
  })

  it('an active turn (preview reopened from settings) is never killed by save', async () => {
    hooks.form = configuredWizardForm()
    actions.busy = true
    nativeSettings.setSettings.mockResolvedValue(configuredWizardForm())
    const button = saveButton(InitialSetupDialog())
    await button!.props.onClick()
    expect(nativeSettings.reconnectRuntime).not.toHaveBeenCalled()
    expect(actions.closeInitialSetup).toHaveBeenCalledOnce()
    expect(actions.probeRuntime).toHaveBeenCalledExactlyOnceWith('background')
  })
})

// ==== #194：向导保存必须落一份可发送的模型清单 ====
// ollama/custom/google/siliconflow 预设不带模型清单——保存若不落 profile.models，
// composer 模型组为空（loadComposerModels 只收非空清单），发送守卫对一切发送具名
// 拒绝「所选模型已失效…」且选择器无从选择、零出路（基线 flow-F run-guard-proof 实录）。
// 修复：保存时现场经 fetchEndpointModels（与模型清单选择器/设置页「测试连接」同一
// IPC 通道）拉取端点真实清单落盘；失败具名抛出、向导保持打开（#193 同款失败面）。
describe('first-run save lands a sendable model list (#194)', () => {
  const fetchEndpointModels = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    hooks.stateIndex = 0
    actions.busy = false
    vi.stubGlobal('window', { dsGui: { fetchEndpointModels } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // 照真实向导流造「清单为空」的已配置表单：本地 Ollama 预设（preset models=[]）
  // + loopback http 端点 + 合成 Key + 缺省残留模型 deepseek-flash（切厂商后
  // selectModelProviderPatch 对空 preset 清单沿旧模型——保存前真实落盘形态）。
  function emptyModelListWizardForm(): AppSettingsV1 {
    return {
      ...unconfigured,
      provider: {
        ...unconfigured.provider,
        providers: unconfigured.provider.providers.map((profile) => profile.id === 'ollama'
          ? { ...profile, apiKey: 'sk-synth-runtime-0123456789abcdef-B0R3', baseUrl: 'http://127.0.0.1:11434', endpointFormat: 'chat_completions', models: [] }
          : profile)
      },
      agents: {
        juscite: {
          ...defaultJusciteRuntimeSettings(),
          providerId: 'ollama',
          model: 'deepseek-flash'
        }
      }
    }
  }

  function modelsPresentWizardForm(): AppSettingsV1 {
    return {
      ...unconfigured,
      provider: {
        ...unconfigured.provider,
        providers: unconfigured.provider.providers.map((profile) => profile.id === 'ollama'
          ? { ...profile, apiKey: 'sk-synth-runtime-0123456789abcdef-B0R3', baseUrl: 'http://127.0.0.1:11434', endpointFormat: 'chat_completions', models: ['synthetic-model'] }
          : profile)
      },
      agents: {
        juscite: {
          ...defaultJusciteRuntimeSettings(),
          providerId: 'ollama',
          model: 'synthetic-model'
        }
      }
    }
  }

  it('save fetches the endpoint model list when the provider ships none and lands it before saving', async () => {
    hooks.form = emptyModelListWizardForm()
    fetchEndpointModels.mockResolvedValue({ ok: true, modelIds: ['synthetic-model-a', 'synthetic-model-b'] })
    nativeSettings.setSettings.mockResolvedValue(emptyModelListWizardForm())
    nativeSettings.reconnectRuntime.mockResolvedValue({ ready: true, port: 38899, generation: 2 })
    const button = saveButton(InitialSetupDialog())
    await button!.props.onClick()
    // 红对照（修复前）：保存不经拉清单直接落盘，本断言即红（fetch 未被调用）。
    expect(fetchEndpointModels).toHaveBeenCalledExactlyOnceWith(
      'http://127.0.0.1:11434',
      'sk-synth-runtime-0123456789abcdef-B0R3',
      { providerId: 'ollama', endpointFormat: 'chat_completions' }
    )
    expect(nativeSettings.setSettings).toHaveBeenCalledOnce()
    const saved = nativeSettings.setSettings.mock.calls[0][0] as AppSettingsV1
    const ollama = saved.provider.providers.find((profile) => profile.id === 'ollama')
    expect(ollama?.models).toEqual(['synthetic-model-a', 'synthetic-model-b'])
    // 缺省残留模型不在清单内 → 默认模型收敛到实拉清单首项（composer 模型组即非空）。
    expect(saved.agents.juscite.model).toBe('synthetic-model-a')
    expect(nativeSettings.reconnectRuntime).toHaveBeenCalledExactlyOnceWith({ forceRestart: true })
    expect(actions.closeInitialSetup).toHaveBeenCalledOnce()
    expect(actions.probeRuntime).toHaveBeenCalledExactlyOnceWith('background')
  })

  it('model-list fetch failure keeps the wizard open without saving (named error at save, not a dead session)', async () => {
    hooks.form = emptyModelListWizardForm()
    fetchEndpointModels.mockResolvedValue({ ok: false, message: '本地 Ollama：fetch failed' })
    const button = saveButton(InitialSetupDialog())
    await button!.props.onClick()
    expect(fetchEndpointModels).toHaveBeenCalledOnce()
    expect(nativeSettings.setSettings).not.toHaveBeenCalled()
    expect(nativeSettings.reconnectRuntime).not.toHaveBeenCalled()
    expect(actions.closeInitialSetup).not.toHaveBeenCalled()
    expect(actions.probeRuntime).not.toHaveBeenCalled()
  })

  it('a provider that already carries models saves without a fetch (existing path untouched)', async () => {
    hooks.form = modelsPresentWizardForm()
    nativeSettings.setSettings.mockResolvedValue(modelsPresentWizardForm())
    const button = saveButton(InitialSetupDialog())
    await button!.props.onClick()
    expect(fetchEndpointModels).not.toHaveBeenCalled()
    expect(nativeSettings.setSettings).toHaveBeenCalledOnce()
    expect(nativeSettings.reconnectRuntime).toHaveBeenCalledExactlyOnceWith({ forceRestart: true })
    expect(actions.closeInitialSetup).toHaveBeenCalledOnce()
  })
})
