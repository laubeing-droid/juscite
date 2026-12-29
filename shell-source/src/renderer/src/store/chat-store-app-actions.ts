import type i18next from 'i18next'
import type { AppSettingsV1 } from '@shared/app-settings'
import type { ModelProviderModelGroup } from '@shared/ds-gui-api'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { listFamilyEntries } from '../slots/slot-registry'
import type {
  ApplicationNavigationTarget, ChatState, ChatStoreGet, ChatStoreSet,
  InitialSetupMode, PluginHostRoute, SettingsRouteSection
} from './chat-store-types'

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

type AppActionState = CreateAppActionsOptions & {
  nextModelSwitchSeq: () => number
  currentModelSwitchSeq: () => number
  handledIntents: Set<string>
}

const intentKey = (pageId: string, id: string) => JSON.stringify([pageId, id])

function isValidApplicationIntent(intent: unknown): boolean {
  if (intent === undefined) return true
  const raw = intent as Record<string, unknown> | null
  return Boolean(
    raw && typeof raw.id === 'string' && raw.id.trim() && raw.id.length <= 128 &&
    typeof raw.kind === 'string' && raw.kind.trim() && raw.kind.length <= 80 &&
    typeof raw.payload === 'object' && raw.payload && !Array.isArray(raw.payload)
  )
}

function sanitizeNavigationTarget(pageId: string, target: ApplicationNavigationTarget | undefined): ApplicationNavigationTarget | undefined {
  if (!target) return undefined
  return {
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
        materialAnchor: { revision: target.materialAnchor.revision, page: target.materialAnchor.page, candidate: target.materialAnchor.candidate === true }
      } : {}),
    ...(target.section === 'history' ? { section: 'history' as const } : {}),
    ...(target.filters ? { filters: {
      ...(typeof target.filters.court === 'string' ? { court: target.filters.court } : {}),
      ...(typeof target.filters.ourRole === 'string' ? { ourRole: target.filters.ourRole } : {})
    } } : {})
  }
}

function handleOpenApplicationPage(
  ctx: AppActionState,
  pageId: Parameters<ChatState['openApplicationPage']>[0],
  target: Parameters<ChatState['openApplicationPage']>[1],
  intent: Parameters<ChatState['openApplicationPage']>[2]
): boolean {
  if (!isValidApplicationIntent(intent)) return false
  if (pageId === null) {
    ctx.set({ applicationPage: null, navigationTarget: undefined, pendingIntent: undefined })
    return true
  }
  if (!listFamilyEntries('sidebar.pages').some(({ decl }) => decl.key === pageId
    && decl.scope === 'application' && !decl.settingsTab && !decl.accessGate)) return false
  if (intent && ((ctx.get().applicationPage === pageId && ctx.get().pendingIntent?.id === intent.id) ||
      ctx.handledIntents.has(intentKey(pageId, intent.id)))) return true
  ctx.set({ route: 'chat', applicationPage: pageId, pendingIntent: intent, navigationTarget: sanitizeNavigationTarget(pageId, target) })
  return true
}

function handleSetComposerModel(ctx: AppActionState, modelId: string, requestedProviderId?: string): void {
  const previousModel = ctx.get().composerModel
  const previousProviderId = ctx.get().composerProviderId
  const providerId = requestedProviderId?.trim()
    || ctx.get().composerModelGroups.find((g) => g.modelIds.includes(modelId))?.providerId || ''
  ctx.persistComposerModel(modelId)
  ctx.set({ composerModel: modelId, ...(providerId ? { composerProviderId: providerId } : {}) })
  if (!modelId.trim() || modelId.trim() === 'auto' || !providerId) return

  const sequence = ctx.nextModelSwitchSeq()
  ctx.set({ runtimeConnection: 'checking', error: null, runtimeErrorDetail: null })
  void (async () => {
    try {
      const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true })
      if (settings.agents.juscite.providerId !== providerId || settings.agents.juscite.model !== modelId) {
        await rendererRuntimeClient.setSettings({ agents: { juscite: { providerId, model: modelId } } })
        if (settings.agents.juscite.providerId !== providerId
          || !ctx.get().composerModelGroups.some((g) => g.providerId === providerId && g.modelIds.includes(settings.agents.juscite.model))) {
          await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
        }
      }
      if (sequence === ctx.currentModelSwitchSeq()) ctx.set({ runtimeConnection: 'ready', error: null, runtimeErrorDetail: null })
    } catch (error) {
      if (sequence !== ctx.currentModelSwitchSeq()) return
      const message = error instanceof Error ? error.message : String(error)
      ctx.persistComposerModel(previousModel)
      ctx.set({
        composerModel: previousModel, composerProviderId: previousProviderId, runtimeConnection: 'offline',
        error: ctx.i18n.t('common:modelProviderSwitchFailed', { message }), runtimeErrorDetail: message
      })
    }
  })()
}

async function handleLoadComposerModels(ctx: AppActionState): Promise<void> {
  if (ctx.getComposerModelLoadPromise()) return ctx.getComposerModelLoadPromise()!
  if (typeof window.dsGui === 'undefined') return
  const task = (async () => {
    const settings = await rendererRuntimeClient.getSettings()
    const jusciteRuntime = settings?.agents?.juscite
    const rawProviders = Array.isArray(settings?.provider?.providers) ? settings.provider.providers : []
    const groups: ModelProviderModelGroup[] = rawProviders.flatMap((profile, index) => {
      const configured = settings?.credentialStatus?.[`provider.providers[${index}].apiKey`]?.configured ?? Boolean((profile?.apiKey ?? '').trim())
      const models = Array.isArray(profile?.models) ? profile.models : []
      return configured && (profile?.baseUrl ?? '').trim() && models.length ? [{ providerId: profile.id, label: profile.name, modelIds: models }] : []
    })
    const pick = [...new Set(groups.flatMap((g) => (Array.isArray(g?.modelIds) ? g.modelIds : [])))]
    ctx.set((state) => ({
      composerPickList: pick,
      composerModel: state.composerModel || jusciteRuntime?.model || '',
      composerProviderId: state.composerProviderId || jusciteRuntime?.providerId || '',
      composerModelGroups: groups
    }))
  })().finally(() => ctx.setComposerModelLoadPromise(null))
  ctx.setComposerModelLoadPromise(task)
  return task
}

async function handleReloadUiSettings(ctx: AppActionState): Promise<void> {
  if (typeof window.dsGui === 'undefined') return
  const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true })
  const workspaceRoot = ctx.normalizeWorkspaceRoot(settings.workspaceRoot)
  ctx.applyTheme(settings.theme)
  ctx.applyUiFontScale(settings.uiFontScale)
  ctx.set({
    workspaceRoot, workspaceLabel: ctx.workspaceLabelFromPath(workspaceRoot), clawChannels: settings.claw.channels,
    activeClawChannelId: settings.claw.channels.some((c) => c.id === ctx.get().activeClawChannelId && c.enabled)
      ? ctx.get().activeClawChannelId
      : settings.claw.channels.find((c) => c.enabled)?.id ?? ''
  })
  await ctx.get().applyI18nFromSettings(settings.locale)
  if (ctx.get().runtimeConnection === 'ready') void ctx.get().refreshThreads()
  void ctx.get().loadComposerModels()
}

export function createAppActions(options: CreateAppActionsOptions): Pick<
  ChatState,
  | 'setError' | 'setComposerModel' | 'loadComposerModels' | 'setRoute' | 'openApplicationPage'
  | 'ackApplicationIntent' | 'claimApplicationIntent' | 'openSettings' | 'openPlugins' | 'openIm'
  | 'openSchedule' | 'openDocumentWriting' | 'openLegalResearch' | 'openInitialSetup'
  | 'closeInitialSetup' | 'selectInspectorItem' | 'applyI18nFromSettings' | 'reloadUiSettings'
> {
  let modelSwitchSequence = 0
  const handledIntents = new Set<string>()
  const ctx: AppActionState = {
    ...options, handledIntents,
    nextModelSwitchSeq: () => ++modelSwitchSequence,
    currentModelSwitchSeq: () => modelSwitchSequence
  }
  const { set, get, i18n, applyDocumentLocale } = options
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
    openApplicationPage: (pageId, target, intent) => handleOpenApplicationPage(ctx, pageId, target, intent),
    setError: (message) => set({ error: message, runtimeErrorDetail: null }),
    setComposerModel: (modelId, providerId) => handleSetComposerModel(ctx, modelId, providerId),
    loadComposerModels: () => handleLoadComposerModels(ctx),
    setRoute: (route) => set({ route }),
    openSettings: (section: SettingsRouteSection = 'general') =>
      set((s) => ({ route: 'settings', settingsSection: section, settingsReturnRoute: s.route === 'settings' ? s.settingsReturnRoute : s.route })),
    openPlugins: (host?: PluginHostRoute) =>
      set((s) => ({ route: 'plugins', pluginHostRoute: host ?? (s.route === 'claw' ? 'claw' : 'chat') })),
    openIm: () => { set({ route: 'claw' }); void get().refreshClawChannels() },
    openSchedule: () => set({ route: 'schedule' }),
    openDocumentWriting: () => set({ route: 'documentWriting' }),
    openLegalResearch: () => set({ route: 'legalResearch' }),
    openInitialSetup: (mode: InitialSetupMode = 'required') => set({ initialSetupOpen: true, initialSetupMode: mode }),
    closeInitialSetup: () => set({ initialSetupOpen: false, initialSetupMode: 'required' }),
    selectInspectorItem: (id) => set({ inspectorSelectedId: id }),
    applyI18nFromSettings: async (locale) => { await i18n.changeLanguage(locale); applyDocumentLocale(locale) },
    reloadUiSettings: () => handleReloadUiSettings(ctx)
  }
}
