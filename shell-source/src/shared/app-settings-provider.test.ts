import { describe, expect, it } from 'vitest'
import {
  BUILTIN_MODEL_PROVIDER_PRESETS,
  computeJusciteRuntimeCredentialPatch,
  defaultClawSettings,
  defaultJusciteRuntimeSettings,
  defaultModelProviderSettings,
  defaultScheduleSettings,
  defaultWriteSettings,
  defaultKeyboardShortcuts,
  getModelProviderProfile,
  normalizeModelProviderSettings,
  resolveJusciteRuntimeSettings,
  type AppSettingsV1
} from './app-settings'

function settings(): AppSettingsV1 {
  return {
    version: 1,
    locale: 'en',
    theme: 'system',
    uiFontScale: 'small',
    provider: {
      ...defaultModelProviderSettings(),
      providers: [
        ...defaultModelProviderSettings().providers,
        {
          id: 'custom',
          name: 'Custom Provider',
          apiKey: 'sk-custom',
          baseUrl: 'https://custom.example/v1',
          models: ['custom-model']
        }
      ]
    },
    agents: {
      juscite: {
        ...defaultJusciteRuntimeSettings(),
        providerId: 'custom',
        model: 'custom-model'
      }
    },
    workspaceRoot: '/tmp/workspace',
    log: { enabled: false, retentionDays: 7 },
    notifications: { turnComplete: true },
    appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
    keyboardShortcuts: defaultKeyboardShortcuts(),
    write: defaultWriteSettings(),
    claw: defaultClawSettings(),
    schedule: defaultScheduleSettings(),
    guiUpdate: { channel: 'stable' }
  }
}

it('keeps a saved legacy MiniMax endpoint and key on its vendor when new defaults change', () => {
  const provider = normalizeModelProviderSettings({ apiKey: 'synthetic-legacy-minimax', baseUrl: 'https://api.minimax.chat/v1', providers: [] })
  expect(provider.providers.find(row => row.id === 'minimax')).toMatchObject({ apiKey: 'synthetic-legacy-minimax', baseUrl: 'https://api.minimax.chat/v1' })
  expect(provider.providers.find(row => row.id === 'deepseek')?.apiKey).toBe('')
  expect(defaultModelProviderSettings().providers.find(row => row.id === 'minimax')?.baseUrl).toBe('https://api.minimax.cn/v1')
})

describe('model provider settings', () => {
  it('migrates legacy DeepSeek flash aliases out of the normal provider model list', () => {
    const provider = normalizeModelProviderSettings({
      providers: [{
        id: 'deepseek',
        name: 'DeepSeek',
        apiKey: 'sk-test',
        baseUrl: 'https://api.deepseek.com',
        endpointFormat: 'chat_completions',
        models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-v4-flash', 'deepseek-v4-pro']
      }]
    })

    expect(provider.providers.find((item) => item.id === 'deepseek')?.models).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro'
    ])
  })

  it('resolves Juscite runtime credentials from the selected provider', () => {
    const runtime = resolveJusciteRuntimeSettings(settings())

    expect(runtime.apiKey).toBe('sk-custom')
    expect(runtime.baseUrl).toBe('https://custom.example/v1')
  })

  it('defaults Juscite file access to the whole computer', () => {
    const runtime = resolveJusciteRuntimeSettings(settings())

    expect(runtime.restrictFileAccessToWorkspace).toBe(false)
    expect(runtime.sandboxMode).toBe('danger-full-access')
  })

  it('restricts file access only when the explicit project-files switch is on', () => {
    const base = settings()
    base.agents.juscite = {
      ...base.agents.juscite,
      restrictFileAccessToWorkspace: true,
      sandboxMode: 'workspace-write'
    }

    const runtime = resolveJusciteRuntimeSettings(base)

    expect(runtime.restrictFileAccessToWorkspace).toBe(true)
    expect(runtime.sandboxMode).toBe('workspace-write')
  })

  it('ignores legacy workspace sandbox values when the explicit switch is absent', () => {
    const base = settings()
    base.agents.juscite = {
      ...base.agents.juscite,
      restrictFileAccessToWorkspace: false,
      sandboxMode: 'workspace-write'
    }

    const runtime = resolveJusciteRuntimeSettings(base)

    expect(runtime.restrictFileAccessToWorkspace).toBe(false)
    expect(runtime.sandboxMode).toBe('danger-full-access')
  })

  it('resolves Kimi Code with its Anthropic-compatible endpoint format', () => {
    const base = settings()
    base.provider.providers = base.provider.providers.map((provider) =>
      provider.id === 'kimi-code'
        ? { ...provider, apiKey: 'sk-kimi' }
        : provider
    )
    base.agents.juscite = {
      ...base.agents.juscite,
      providerId: 'kimi-code',
      model: 'kimi-for-coding'
    }

    const runtime = resolveJusciteRuntimeSettings(base)

    expect(runtime.apiKey).toBe('sk-kimi')
    expect(runtime.baseUrl).toBe('https://api.kimi.com/coding/v1')
    expect(runtime.endpointFormat).toBe('messages')
  })

  it('migrates the official OpenAI provider to Responses for reasoning summaries', () => {
    const base = settings()
    base.provider.providers = base.provider.providers.map((provider) =>
      provider.id === 'openai'
        ? { ...provider, apiKey: 'sk-openai', endpointFormat: 'chat_completions' }
        : provider
    )
    base.agents.juscite = {
      ...base.agents.juscite,
      providerId: 'openai',
      model: 'o3-mini',
      endpointFormat: 'chat_completions'
    }

    const runtime = resolveJusciteRuntimeSettings(base)

    expect(runtime.baseUrl).toBe('https://api.openai.com/v1')
    expect(runtime.endpointFormat).toBe('responses')
  })

  it.each([
    ['mimo', 'mimo-v2.5-pro', 'https://api.xiaomimimo.com/v1'],
    ['longcat', 'LongCat-2.0', 'https://api.longcat.chat/openai/v1']
  ] as const)('resolves the built-in %s provider profile', (providerId, model, baseUrl) => {
    const base = settings()
    base.provider.providers = base.provider.providers.map((provider) =>
      provider.id === providerId
        ? { ...provider, apiKey: `sk-${providerId}` }
        : provider
    )
    base.agents.juscite = {
      ...base.agents.juscite,
      providerId,
      model
    }

    const runtime = resolveJusciteRuntimeSettings(base)
    const preset = BUILTIN_MODEL_PROVIDER_PRESETS.find((item) => item.id === providerId)

    expect(preset?.models).toContain(model)
    expect(runtime.apiKey).toBe(`sk-${providerId}`)
    expect(runtime.baseUrl).toBe(baseUrl)
    expect(runtime.endpointFormat).toBe('chat_completions')
  })

  it('resolves endpoint format from a custom provider profile', () => {
    const base = settings()
    base.provider.providers.push({
      id: 'custom-messages',
      name: 'Custom Messages',
      apiKey: 'sk-messages',
      baseUrl: 'https://api.kimi.com/coding/',
      endpointFormat: 'messages',
      models: ['kimi-for-coding']
    })
    base.agents.juscite = {
      ...base.agents.juscite,
      providerId: 'custom-messages',
      model: 'kimi-for-coding'
    }

    const runtime = resolveJusciteRuntimeSettings(base)

    expect(runtime.baseUrl).toBe('https://api.kimi.com/coding/')
    expect(runtime.endpointFormat).toBe('messages')
  })
})

describe('computeJusciteRuntimeCredentialPatch', () => {
  it('keeps unknown providers and unconfigured custom endpoints away from other credentials', () => {
    const prev = settings(); prev.provider.apiKey = 'synthetic-default-secret'
    expect(getModelProviderProfile(prev, 'missing-provider').apiKey).toBe('')
    expect(getModelProviderProfile(prev, 'missing-provider').baseUrl).toBe('')
    const defaults = defaultModelProviderSettings()
    expect(defaults.providers.find(row => row.id === 'ollama')?.apiKey).toBe('')
    expect(defaults.providers.find(row => row.id === 'custom')?.baseUrl).toBe('')
  })
  it('clears the runtime key when switching to an empty provider instead of borrowing the default provider key', () => {
    const prev = settings()
    prev.provider.apiKey = 'synthetic-default-key'
    prev.agents.juscite = { ...prev.agents.juscite, providerId: 'deepseek', apiKey: 'synthetic-default-key' }
    const patch = computeJusciteRuntimeCredentialPatch(prev, { agents: { juscite: { providerId: 'kimi-code' } } })
    expect(patch.juscite.apiKey).toBe('')
  })
  it('clears an explicitly deleted active profile key while preserving unrelated manual overrides', () => {
    const prev = settings()
    prev.agents.juscite = { ...prev.agents.juscite, providerId: 'custom', apiKey: 'sk-custom' }
    const patch = computeJusciteRuntimeCredentialPatch(prev, { provider: { providers: prev.provider.providers.map(row => row.id === 'custom' ? { ...row, apiKey: '' } : row) } })
    expect(patch.juscite.apiKey).toBe('')
  })
  it('inherits the active provider API key when the user edits the profile key', () => {
    const prev = settings()
    prev.agents.juscite = {
      ...prev.agents.juscite,
      providerId: 'kimi-code',
      model: 'kimi-for-coding',
      apiKey: ''
    }
    prev.provider.providers = prev.provider.providers.map((provider) =>
      provider.id === 'kimi-code'
        ? { ...provider, apiKey: 'sk-kimi-new', baseUrl: 'https://api.kimi.com/coding/v1' }
        : provider
    )

    const patch = computeJusciteRuntimeCredentialPatch(prev, {
      provider: {
        providers: prev.provider.providers
      }
    })

    expect(patch.juscite.apiKey).toBe('sk-kimi-new')
    expect(patch.juscite.baseUrl).toBe('https://api.kimi.com/coding/v1')
  })

  it('inherits the active provider API key when the user switches provider', () => {
    const prev = settings()
    prev.agents.juscite = {
      ...prev.agents.juscite,
      providerId: 'deepseek',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-deepseek'
    }
    prev.provider.providers = prev.provider.providers.map((provider) =>
      provider.id === 'kimi-code'
        ? { ...provider, apiKey: 'sk-kimi', baseUrl: 'https://api.kimi.com/coding/v1' }
        : provider
    )

    const patch = computeJusciteRuntimeCredentialPatch(prev, {
      provider: {
        providers: prev.provider.providers
      },
      agents: {
        juscite: {
          providerId: 'kimi-code',
          model: 'kimi-for-coding'
        }
      }
    })

    expect(patch.juscite.apiKey).toBe('sk-kimi')
    expect(patch.juscite.baseUrl).toBe('https://api.kimi.com/coding/v1')
    expect(patch.juscite.endpointFormat).toBe('messages')
    expect(patch.juscite.providerId).toBe('kimi-code')
  })

  it('preserves a user-edited runtime API key override', () => {
    const prev = settings()
    prev.agents.juscite = {
      ...prev.agents.juscite,
      providerId: 'kimi-code',
      model: 'kimi-for-coding',
      apiKey: 'sk-runtime-override'
    }
    prev.provider.providers = prev.provider.providers.map((provider) =>
      provider.id === 'kimi-code'
        ? { ...provider, apiKey: 'sk-kimi' }
        : provider
    )

    const patch = computeJusciteRuntimeCredentialPatch(prev, {
      agents: {
        juscite: {
          apiKey: 'sk-runtime-override-edited'
        }
      }
    })

    expect(patch.juscite.apiKey).toBe('sk-runtime-override-edited')
  })

  it('does not overwrite the runtime key when the active provider key is empty and the user did not edit it', () => {
    const prev = settings()
    prev.agents.juscite = {
      ...prev.agents.juscite,
      providerId: 'kimi-code',
      model: 'kimi-for-coding',
      apiKey: 'sk-kimi'
    }
    prev.provider.providers = prev.provider.providers.map((provider) =>
      provider.id === 'kimi-code'
        ? { ...provider, apiKey: '' }
        : provider
    )

    const patch = computeJusciteRuntimeCredentialPatch(prev, {
      provider: {
        providers: prev.provider.providers
      }
    })

    expect(patch.juscite.apiKey).toBeUndefined()
  })

  it('inherits the active provider key when the renderer sends the full snapshot unchanged', () => {
    const prev = settings()
    prev.agents.juscite = {
      ...prev.agents.juscite,
      providerId: 'kimi-code',
      model: 'kimi-for-coding',
      apiKey: 'sk-kimi-old'
    }
    prev.provider.providers = prev.provider.providers.map((provider) =>
      provider.id === 'kimi-code'
        ? { ...provider, apiKey: 'sk-kimi-new', baseUrl: 'https://api.kimi.com/coding/v1' }
        : provider
    )

    // SettingsView sends the whole settings object, so agents.juscite.apiKey is
    // present but unchanged from prev. We should still inherit the new profile key.
    const patch = computeJusciteRuntimeCredentialPatch(prev, {
      provider: {
        providers: prev.provider.providers
      },
      agents: {
        juscite: prev.agents.juscite
      }
    })

    expect(patch.juscite.apiKey).toBe('sk-kimi-new')
    expect(patch.juscite.baseUrl).toBe('https://api.kimi.com/coding/v1')
  })

  // ---- #132 首启错配（#165 S2）：三组合成样本对照厂商/模型/端点/凭据一致 ----

  it('attributions a legacy top-level GLM coding pair to the GLM profile instead of polluting DeepSeek', () => {
    // 原 #132 实测形态：旧顶层 GLM coding 默认地址 + deepseek 选中 → DeepSeek
    // 行显示 GLM coding 地址、保存后首请求走错端点。归属修正后：GLM 键值对归
    // GLM 行；DeepSeek 行保持自身预设端点。
    const provider = normalizeModelProviderSettings({
      apiKey: 'glm-key-legacy',
      baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
      providers: []
    })
    const deepseek = provider.providers.find((item) => item.id === 'deepseek')
    const glm = provider.providers.find((item) => item.id === 'glm')
    expect(deepseek?.baseUrl).toBe('https://api.deepseek.com')
    expect(deepseek?.apiKey).toBe('')
    expect(glm?.baseUrl).toBe('https://open.bigmodel.cn/api/coding/paas/v4')
    expect(glm?.apiKey).toBe('glm-key-legacy')
  })

  it('keeps the GLM coding preset selection, save and reopen on one vendor profile', () => {
    // 样本 2：GLM coding 预设——选择/保存/重开/首请求的厂商、模型、端点、凭据一致。
    const prev = settings()
    prev.provider = normalizeModelProviderSettings({
      apiKey: 'glm-key-legacy',
      baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4'
    })
    prev.agents.juscite = {
      ...prev.agents.juscite,
      providerId: 'glm',
      model: 'glm-4.5',
      apiKey: '',
      baseUrl: '',
      endpointFormat: ''
    }
    const runtime = resolveJusciteRuntimeSettings(prev)
    expect(runtime.apiKey).toBe('glm-key-legacy')
    expect(runtime.baseUrl).toBe('https://open.bigmodel.cn/api/coding/paas/v4')
    expect(runtime.endpointFormat).toBe('chat_completions')
    expect(runtime.model).toBe('glm-4.5')
  })

  it('keeps a legitimate custom gateway attributed to the default provider (no false migration)', () => {
    // 样本 3：合法自定义地址——不可识别为某厂商预设端点 → 维持既有默认归属
    // deepseek（fuzzy matching 不做，绝不误迁移）。
    const provider = normalizeModelProviderSettings({
      apiKey: 'sk-custom-gateway',
      baseUrl: 'https://gateway.example.internal/v1',
      providers: []
    })
    const deepseek = provider.providers.find((item) => item.id === 'deepseek')
    expect(deepseek?.baseUrl).toBe('https://gateway.example.internal/v1')
    expect(deepseek?.apiKey).toBe('sk-custom-gateway')
  })

  it('follows the endpoint-attribution vendor when providerId is empty', () => {
    // 厂商 profile 是端点/凭据的归属来源：providerId 空缺省时运行时选择跟随
    // 顶层键值对端点所属厂商（GLM 配置不再错落 DeepSeek 行）。
    const prev = settings()
    prev.provider = normalizeModelProviderSettings({
      apiKey: 'glm-key-legacy',
      baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4'
    })
    prev.agents.juscite = { ...prev.agents.juscite, providerId: '' }
    const runtime = resolveJusciteRuntimeSettings(prev)
    expect(runtime.apiKey).toBe('glm-key-legacy')
    expect(runtime.baseUrl).toBe('https://open.bigmodel.cn/api/coding/paas/v4')
  })

  it('resolves a real DeepSeek configuration to the DeepSeek endpoint for the first request', () => {
    // 原 #132 的验收面：DeepSeek 真实配置的厂商/模型/端点/凭据首请求一致。
    const prev = settings()
    prev.provider = normalizeModelProviderSettings({
      apiKey: 'sk-deepseek-real',
      baseUrl: 'https://api.deepseek.com'
    })
    prev.agents.juscite = {
      ...prev.agents.juscite,
      providerId: 'deepseek',
      model: 'deepseek-flash',
      apiKey: '',
      baseUrl: ''
    }
    const runtime = resolveJusciteRuntimeSettings(prev)
    expect(runtime.apiKey).toBe('sk-deepseek-real')
    expect(runtime.baseUrl).toBe('https://api.deepseek.com')
    expect(runtime.endpointFormat).toBe('chat_completions')
  })
})
