import type i18next from 'i18next'
import type { AppSettingsV1 } from '@shared/app-settings'
import type { ModelProviderModelGroup } from '@shared/ds-gui-api'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { listFamilyEntries } from '../slots/slot-registry'
import type { ChatState, ChatStoreGet, ChatStoreSet, InitialSetupMode, PluginHostRoute, SettingsRouteSection } from './chat-store-types'

type CreateAppActionsOptions = {
  set: ChatStoreSet
  get: ChatStoreGet
  i18n: typeof i18next
  persistComposerModel: (model: string) => void
  readStoredComposerModel: (allowedIds: readonly string[]) => string
  mergeComposerPickList: (upstreamOk: boolean, upstreamIds: string[]) => string[]
  getComposerModelLoadPromise: () => Promise<void> | null
  setComposerModelLoadPromise: (promise: Promise<void> | null) => void
  applyTheme: (theme: AppSettingsV1['theme']) => void
  applyUiFontScale: (scale: AppSettingsV1['uiFontScale']) => void
  applyDocumentLocale: (locale: AppSettingsV1['locale']) => void
  workspaceLabelFromPath: (workspaceRoot: string) => string
  normalizeWorkspaceRoot: (workspaceRoot?: string | null) => string
}

export function createAppActions(options: CreateAppActionsOptions): Pick<
  ChatState,
  | 'setError'
  | 'setComposerModel'
  | 'loadComposerModels'
  | 'setRoute'
  | 'openApplicationPage'
  | 'ackApplicationIntent'
  | 'claimApplicationIntent'
  | 'openSettings'
  | 'openPlugins'
  | 'openIm'
  | 'openSchedule'
  | 'openDocumentWriting'
  | 'openLegalResearch'
  | 'openInitialSetup'
  | 'closeInitialSetup'
  | 'selectInspectorItem'
  | 'applyI18nFromSettings'
  | 'reloadUiSettings'
> {
  const {
    set,
    get,
    i18n,
    persistComposerModel,
    getComposerModelLoadPromise,
    setComposerModelLoadPromise,
    applyTheme,
    applyUiFontScale,
    applyDocumentLocale,
    workspaceLabelFromPath,
    normalizeWorkspaceRoot
  } = options
  let modelSwitchSequence = 0
  const handledIntents = new Set<string>()
  const intentKey = (pageId: string, id: string) => JSON.stringify([pageId, id])

  return {
    claimApplicationIntent: (intentId, pageId) => {
      const state = get()
      if (state.applicationPage !== pageId || state.pendingIntent?.id !== intentId) return false
      const key = intentKey(pageId, intentId)
      if (handledIntents.has(key)) return false
      handledIntents.add(key)
      if (handledIntents.size > 256) handledIntents.delete(handledIntents.values().next().value!)
      return true
    },
    ackApplicationIntent: (intentId, pageId) => {
      if (get().applicationPage === pageId && get().pendingIntent?.id === intentId) set({ pendingIntent: undefined })
    },
    openApplicationPage: (pageId, target, intent) => {
      if (intent !== undefined && (!intent || typeof intent.id !== 'string' || !intent.id.trim() || intent.id.length > 128 ||
          typeof intent.kind !== 'string' || !intent.kind.trim() || intent.kind.length > 80 ||
          typeof intent.payload !== 'object' || !intent.payload || Array.isArray(intent.payload))) return false
      if (pageId === null) {
        set({ applicationPage: null, navigationTarget: undefined, pendingIntent: undefined })
        return true
      }
      if (!listFamilyEntries('sidebar.pages').some(({ decl }) => decl.key === pageId
        && decl.scope === 'application' && !decl.settingsTab && !decl.accessGate)) return false
      if (intent && ((get().applicationPage === pageId && get().pendingIntent?.id === intent.id) ||
          handledIntents.has(intentKey(pageId, intent.id)))) return true
      set({ route: 'chat', applicationPage: pageId, pendingIntent: intent, navigationTarget: target ? {
        ...(typeof target.sourceId === 'string' ? { sourceId: target.sourceId } : {}),
        ...((pageId === 'workspace-video' || pageId === 'workspace-task-file') && typeof target.selectionId === 'string'
          ? { selectionId: target.selectionId } : {}),
        ...(pageId === 'workspace-video' && typeof target.jobId === 'string' && typeof target.revision === 'string' ? {
          jobId: target.jobId, revision: target.revision,
          ...(typeof target.timeMs === 'number' && Number.isSafeInteger(target.timeMs) && target.timeMs >= 0 ? { timeMs: target.timeMs } : {})
        } : {}),
        ...(typeof target.caseId === 'string' ? { caseId: target.caseId } : {}),
        ...(pageId === 'juscite-knowledge' && typeof target.materialAnchor?.revision === 'string'
          && Number.isSafeInteger(target.materialAnchor.page) && target.materialAnchor.page > 0 ? {
            materialAnchor: { revision: target.materialAnchor.revision, page: target.materialAnchor.page,
              candidate: target.materialAnchor.candidate === true }
          } : {}),
        ...(target.section === 'history' ? { section: 'history' as const } : {}),
        ...(target.filters ? { filters: {
          ...(typeof target.filters.court === 'string' ? { court: target.filters.court } : {}),
          ...(typeof target.filters.ourRole === 'string' ? { ourRole: target.filters.ourRole } : {})
        } } : {})
      } : undefined })
      return true
    },
    setError: (message) => set({ error: message, runtimeErrorDetail: null }),

    setComposerModel: (modelId, requestedProviderId) => {
      const previousModel = get().composerModel
      const previousProviderId = get().composerProviderId
      const providerId = requestedProviderId?.trim()
        || get().composerModelGroups.find((group) => group.modelIds.includes(modelId))?.providerId
        || ''
      persistComposerModel(modelId)
      set({ composerModel: modelId, ...(providerId ? { composerProviderId: providerId } : {}) })
      if (!modelId.trim() || modelId.trim() === 'auto') return
      if (!providerId) return

      const sequence = ++modelSwitchSequence
      set({ runtimeConnection: 'checking', error: null, runtimeErrorDetail: null })
      void (async () => {
        try {
          const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true })
          if (
            settings.agents.juscite.providerId !== providerId
            || settings.agents.juscite.model !== modelId
          ) {
            await rendererRuntimeClient.setSettings({
              agents: { juscite: { providerId, model: modelId } }
            })
            // #165 S2 换核退役（S1 挂账落地）：Pi 运行时每回合从服务目录解析
            // 模型（turn body.model），同厂商的模型切换不再重启健康进程。仅
            // providerId 变更（凭据域换厂商：端点/密钥经 spawn env 进子进程）
            // 才显式强制重启；与点击重连的健康优先语义分道——绝不因读取/健康
            // 请求重启健康进程。
            if (settings.agents.juscite.providerId !== providerId || !get().composerModelGroups.some(group => group.providerId === providerId && group.modelIds.includes(settings.agents.juscite.model))) {
              await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
            }
          }
          if (sequence === modelSwitchSequence) {
            set({ runtimeConnection: 'ready', error: null, runtimeErrorDetail: null })
          }
        } catch (error) {
          if (sequence !== modelSwitchSequence) return
          const message = error instanceof Error ? error.message : String(error)
          persistComposerModel(previousModel)
          set({
            composerModel: previousModel,
            composerProviderId: previousProviderId,
            runtimeConnection: 'offline',
            error: i18n.t('common:modelProviderSwitchFailed', { message }),
            runtimeErrorDetail: message
          })
        }
      })()
    },

    loadComposerModels: async () => {
      if (getComposerModelLoadPromise()) return getComposerModelLoadPromise()!
      if (typeof window.dsGui === 'undefined') return
      const task = (async () => {
        const settings = await rendererRuntimeClient.getSettings()
        const jusciteRuntime = settings.agents.juscite
        const groups: ModelProviderModelGroup[] = settings.provider.providers.flatMap((profile, index) => {
          const configured = settings.credentialStatus?.[`provider.providers[${index}].apiKey`]?.configured ?? Boolean(profile.apiKey.trim());
          if (!configured || !profile.baseUrl.trim() || !profile.models.length) return [];
          return [{ providerId: profile.id, label: profile.name, modelIds: profile.models }];
        });
        const pick = [...new Set(groups.flatMap(group => group.modelIds))];
        set(state => ({
          composerPickList: pick,
          composerModel: state.composerModel || jusciteRuntime.model,
          composerProviderId: state.composerProviderId || jusciteRuntime.providerId,
          composerModelGroups: groups,
        }));
      })().finally(() => {
        setComposerModelLoadPromise(null)
      })
      setComposerModelLoadPromise(task)
      return task
    },

    setRoute: (route) => set({ route }),

    openSettings: (section: SettingsRouteSection = 'general') =>
      set((state) => ({
        route: 'settings',
        settingsSection: section,
        settingsReturnRoute: state.route === 'settings' ? state.settingsReturnRoute : state.route
      })),

    openPlugins: (host?: PluginHostRoute) =>
      set((state) => ({
        route: 'plugins',
        pluginHostRoute: host ?? (state.route === 'claw' ? 'claw' : 'chat')
      })),

    openIm: () => {
      set({ route: 'claw' })
      void get().refreshClawChannels()
    },

    openSchedule: () => {
      set({ route: 'schedule' })
    },

    openDocumentWriting: () => {
      set({ route: 'documentWriting' })
    },

    openLegalResearch: () => {
      set({ route: 'legalResearch' })
    },

    openInitialSetup: (mode: InitialSetupMode = 'required') =>
      set({ initialSetupOpen: true, initialSetupMode: mode }),

    closeInitialSetup: () => set({ initialSetupOpen: false, initialSetupMode: 'required' }),

    selectInspectorItem: (id) => set({ inspectorSelectedId: id }),

    applyI18nFromSettings: async (locale) => {
      await i18n.changeLanguage(locale)
      applyDocumentLocale(locale)
    },

    reloadUiSettings: async () => {
      if (typeof window.dsGui === 'undefined') return
      const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true })
      const workspaceRoot = normalizeWorkspaceRoot(settings.workspaceRoot)
      applyTheme(settings.theme)
      applyUiFontScale(settings.uiFontScale)
      set({
        workspaceRoot,
        workspaceLabel: workspaceLabelFromPath(workspaceRoot),
        clawChannels: settings.claw.channels,
        activeClawChannelId: settings.claw.channels.some(
          (channel) => channel.id === get().activeClawChannelId && channel.enabled
        )
          ? get().activeClawChannelId
          : settings.claw.channels.find((channel) => channel.enabled)?.id ?? ''
      })
      await get().applyI18nFromSettings(settings.locale)
      if (get().runtimeConnection === 'ready') {
        void get().refreshThreads()
      }
      void get().loadComposerModels()
    }
  }
}
