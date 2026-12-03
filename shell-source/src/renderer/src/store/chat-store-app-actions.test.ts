import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defaultClawSettings,
  defaultKeyboardShortcuts,
  defaultJusciteRuntimeSettings,
  defaultModelProviderSettings,
  defaultScheduleSettings,
  defaultWriteSettings,
  type AppSettingsV1
} from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { createAppActions } from './chat-store-app-actions'
import type { ChatState, ChatStoreSet } from './chat-store-types'
import { registerSlot } from '../slots/slot-registry'

function settings(): AppSettingsV1 {
  const provider = defaultModelProviderSettings()
  return {
    version: 1,
    locale: 'zh',
    theme: 'system',
    uiFontScale: 'small',
    provider: {
      ...provider,
      providers: provider.providers.map((profile) => profile.id === 'openai'
        ? { ...profile, apiKey: 'sk-openai' }
        : profile)
    },
    agents: {
      juscite: {
        ...defaultJusciteRuntimeSettings(),
        providerId: 'deepseek',
        model: 'deepseek-chat'
      }
    },
    workspaceRoot: '/tmp/juscite',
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

afterEach(() => {
  vi.restoreAllMocks()
})

describe('composer model provider switching', () => {
  it('switches runtime credentials before marking a cross-provider model ready', async () => {
    const currentSettings = settings()
    const switchedSettings = {
      ...currentSettings,
      agents: {
        juscite: {
          ...currentSettings.agents.juscite,
          providerId: 'openai',
          model: 'gpt-5.2'
        }
      }
    }
    vi.spyOn(rendererRuntimeClient, 'getSettings').mockResolvedValue(currentSettings)
    const setSettings = vi.spyOn(rendererRuntimeClient, 'setSettings').mockResolvedValue(switchedSettings)
    // PIT #55：重连回执的真实形状是 {ready, port}（非设置对象——旧 mock 按
    // 错误的 AppSettingsV1 声明回填整个设置对象，正是被审计钉住的缓存污染形状）。
    const reconnectRuntime = vi.spyOn(rendererRuntimeClient, 'reconnectRuntime').mockResolvedValue({ ready: true, port: 8899 })

    let state = {
      composerModel: 'deepseek-chat',
      composerModelGroups: [
        { providerId: 'deepseek', label: 'DeepSeek', modelIds: ['deepseek-chat'] },
        { providerId: 'openai', label: 'GPT / OpenAI', modelIds: ['gpt-5.2'] }
      ],
      runtimeConnection: 'ready'
    } as ChatState
    const persistComposerModel = vi.fn()
    const actions = createAppActions({
      set: (partial) => {
        state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) }
      },
      get: () => state,
      i18n: { t: (_key: string, options?: { message?: string }) => options?.message ?? '' } as never,
      persistComposerModel,
      readStoredComposerModel: () => '',
      mergeComposerPickList: (_ok, ids) => ids,
      getComposerModelLoadPromise: () => null,
      setComposerModelLoadPromise: () => undefined,
      applyTheme: () => undefined,
      applyUiFontScale: () => undefined,
      applyDocumentLocale: () => undefined,
      workspaceLabelFromPath: (path) => path,
      normalizeWorkspaceRoot: (path) => path ?? ''
    })

    actions.setComposerModel('gpt-5.2', 'openai')

    expect(state.composerModel).toBe('gpt-5.2')
    expect(state.runtimeConnection).toBe('checking')
    expect(persistComposerModel).toHaveBeenCalledWith('gpt-5.2')
    await vi.waitFor(() => expect(reconnectRuntime).toHaveBeenCalledOnce())
    expect(setSettings).toHaveBeenCalledWith({
      agents: { juscite: { providerId: 'openai', model: 'gpt-5.2' } }
    })
    expect(state.runtimeConnection).toBe('ready')
  })
})

describe('registered business page navigation', () => {
  it('opens an application page from settings with an entity target and preserves the current thread', () => {
    let state = { route: 'settings', activeThreadId: 'case-thread', applicationPage: null } as ChatState
    const actions = createAppActions({ set: (partial: Parameters<ChatStoreSet>[0]) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) } }, get: () => state } as never)
    const remove = registerSlot('sidebar.pages', 'fixture-case', { name: 'sidebar.pages', id: 'case-page', key: 'case-page', scope: 'application' }, () => null as never)
    try {
      expect(actions.openApplicationPage('case-page', { caseId: 'synthetic-case', sourceId: 'reminder-1' })).toBe(true)
      expect(state).toMatchObject({ route: 'chat', applicationPage: 'case-page', activeThreadId: 'case-thread', navigationTarget: { caseId: 'synthetic-case', sourceId: 'reminder-1' } })
      const target = { section: 'history' as const, filters: { court: '合成法院', ourRole: '原告', ignored: 'discard' }, ignored: 'discard' }
      expect(actions.openApplicationPage('case-page', target)).toBe(true)
      expect(state.navigationTarget).toEqual({ section: 'history', filters: { court: '合成法院', ourRole: '原告' } })
      expect(actions.openApplicationPage(null)).toBe(true)
      expect(state.applicationPage).toBe(null)
      expect(state.navigationTarget).toBeUndefined()
      remove()
      expect(actions.openApplicationPage('case-page')).toBe(false)
    } finally { remove() }
  })

  it('rejects unknown, session-only and security settings destinations', () => {
    let state = { route: 'chat', applicationPage: null } as ChatState
    const actions = createAppActions({ set: (partial: Parameters<ChatStoreSet>[0]) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) } }, get: () => state } as never)
    const removals = [
      registerSlot('sidebar.pages', 'fixture', { name: 'sidebar.pages', id: 'session', key: 'session' }, () => null as never),
      registerSlot('sidebar.pages', 'fixture', { name: 'sidebar.pages', id: 'security', key: 'security', scope: 'application', settingsTab: true, accessGate: true }, () => null as never)
    ]
    try {
      for (const key of ['missing', 'session', 'security']) expect(actions.openApplicationPage(key, { sourceId: 'synthetic' })).toBe(false)
      expect(state.applicationPage).toBeNull()
    } finally { removals.forEach(remove => remove()) }
  })
})
