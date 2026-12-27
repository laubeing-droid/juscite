import type { NormalizedThread } from '../agent/types'
import { getProvider } from '../agent/registry'
import { rendererRuntimeClient } from '../agent/runtime-client'
import i18n from '../i18n'
import { applyTheme, applyUiFontScale } from '../lib/apply-theme'
import { formatWorkspacePickerError } from '../lib/format-workspace-picker-error'
import { formatRuntimeError } from '../lib/format-runtime-error'
import { filterThreadsForSidebar } from '../lib/thread-sidebar-visibility'
import { saveSidebarThreadCache } from '../lib/sidebar-thread-cache'
import { enrichThreadsWithForkInfo, hydrateThreadForkRegistry, readThreadForkRegistry, saveThreadForkRegistry } from '../lib/thread-fork-registry'
import { workspaceLabelFromPath } from '../lib/workspace-label'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'
import { isJusciteModelAuthConfigured } from '@shared/app-settings'
import type { ChatState, ChatStoreGet, ChatStoreSet } from './chat-store-types'
import {
  compactCodeWorkspaceRoots, forgetCodeWorkspaceRoot, isClawThread,
  readCodeWorkspaceRoots, readStoredComposerModel, rememberCodeWorkspaceRoots
} from './chat-store-helpers'
import { clearedThreadSelection, threadBelongsToWorkspace } from './chat-store-runtime-helpers'
import { clearBusyWatchdog, scheduleStartupRuntimeProbe, stopTurnCompletionPoll } from './chat-store-schedulers'
import {
  clearWatchedCompletionNotification, isCodeThread, latestThread,
  runtimeErrorDetail, shouldOpenSettingsForError, syncTurnCompletionPoll, watchTurnCompletionNotification
} from './chat-store-runtime'

type SseAbortRef = { current: AbortController | null }
type StoreActionContext = { set: ChatStoreSet; get: ChatStoreGet; sseAbortRef: SseAbortRef }

let bootPromise: Promise<void> | null = null
let clawChannelActivityUnsubscribe: (() => void) | null = null
let runtimeProbeSequence = 0
export const RUNTIME_PROBE_BUDGET_MS = 10_000
const RUNTIME_RETRY_DELAY_MS = 2_000

const settingsRouteForError = (e: unknown) =>
  shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {}

export async function withinRuntimeProbeBudget<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(i18n.t('common:runtimeConnectionTimeout'))), RUNTIME_PROBE_BUDGET_MS)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function handleOpenCode({ set, get, sseAbortRef }: StoreActionContext): Promise<void> {
  const state = get()
  const activeThread = state.activeThreadId ? state.threads.find((t) => t.id === state.activeThreadId) ?? null : null
  if (activeThread && isCodeThread(activeThread, state.clawChannels)) { set({ route: 'chat' }); return }
  const codeThreads = state.threads.filter((t) => isCodeThread(t, state.clawChannels))
  const selectedWorkspace = normalizeWorkspaceRoot(state.workspaceRoot)
  const target = latestThread(codeThreads.filter((t) => threadBelongsToWorkspace(t, selectedWorkspace))) ?? latestThread(codeThreads)
  set({ route: 'chat' })
  if (target && state.runtimeConnection === 'ready') { await get().selectThread(target.id); return }
  sseAbortRef.current?.abort(); sseAbortRef.current = null; clearBusyWatchdog()
  const nextWatch = { ...state.watchTurnCompletion }
  if (state.activeThreadId && state.busy) {
    nextWatch[state.activeThreadId] = true
    watchTurnCompletionNotification(state.activeThreadId)
  }
  set({ ...clearedThreadSelection(), route: 'chat', watchTurnCompletion: nextWatch })
  syncTurnCompletionPoll(set, get)
}

async function handleProbeRuntime({ set, get }: StoreActionContext, mode: 'user' | 'startup' | 'background' = 'user'): Promise<void> {
  const prev = get().runtimeConnection
  const sequence = ++runtimeProbeSequence
  if (mode === 'user' || prev !== 'ready') set({ runtimeConnection: 'checking', error: null, runtimeErrorDetail: null })
  try {
    await withinRuntimeProbeBudget((async () => {
      if (typeof window.dsGui === 'undefined') {
        throw new Error('Preload bridge missing (window.dsGui). Restart the app or check BrowserWindow preload path.')
      }
      if (mode === 'user') await rendererRuntimeClient.reconnectRuntime()
      else { await rendererRuntimeClient.getSettings({ forceRefresh: true }); await getProvider().connect() }
    })())
    if (sequence !== runtimeProbeSequence) return
    set({ runtimeConnection: 'ready', error: null, runtimeErrorDetail: null })
    void get().loadComposerModels()
    if (prev !== 'ready' || mode === 'user') {
      try { await get().refreshThreads() } catch { /* refreshThreads sets state */ }
      if (get().activeThreadId) {
        try { await get().recoverActiveTurn() } catch { /* recovery renders its own error state */ }
      }
    }
  } catch (e) {
    if (sequence !== runtimeProbeSequence) return
    const needsSettings = shouldOpenSettingsForError(e)
    stopTurnCompletionPoll()
    set({ runtimeConnection: 'offline', error: formatRuntimeError(e), runtimeErrorDetail: runtimeErrorDetail(e), ...settingsRouteForError(e) })
    if (!needsSettings) scheduleStartupRuntimeProbe(get, RUNTIME_RETRY_DELAY_MS)
  }
}

function attachClawActivitySubscription({ set, get }: StoreActionContext): void {
  if (clawChannelActivityUnsubscribe || typeof window.dsGui.onClawChannelActivity !== 'function') return
  clawChannelActivityUnsubscribe = window.dsGui.onClawChannelActivity(({ channelId, threadId }) => {
    void (async () => {
      const state = get()
      if (typeof window.dsGui === 'undefined') return
      const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true })
      const channels = settings.claw.channels
      const activeChannelId = channels.some((c) => c.id === state.activeClawChannelId && c.enabled)
        ? state.activeClawChannelId : channels.find((c) => c.enabled)?.id ?? ''
      set({ clawChannels: channels, activeClawChannelId: activeChannelId })
      void get().refreshThreads()
      if (state.route === 'claw' && state.activeClawChannelId === channelId) {
        if (state.activeThreadId !== threadId) await get().selectThread(threadId)
        else await get().recoverActiveTurn()
      }
    })()
  })
}

async function runBootTask(ctx: StoreActionContext): Promise<void> {
  const { set, get } = ctx
  try {
    if (typeof window.dsGui === 'undefined') {
      const msg = 'Preload bridge missing (window.dsGui). Restart the app or check BrowserWindow preload path.'
      set({ error: formatRuntimeError(msg), runtimeConnection: 'offline', runtimeErrorDetail: msg, initialSetupOpen: false, initialSetupMode: 'required' })
      return
    }
    const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true })
    const workspaceRoot = normalizeWorkspaceRoot(settings.workspaceRoot)
    const codeWorkspaceRoots = rememberCodeWorkspaceRoots(readCodeWorkspaceRoots(), [workspaceRoot])
    const needsInitialSetup = !isJusciteModelAuthConfigured(settings)
    applyTheme(settings.theme); applyUiFontScale(settings.uiFontScale)
    await get().applyI18nFromSettings(settings.locale)
    attachClawActivitySubscription(ctx)
    set({
      route: 'chat', initialSetupOpen: needsInitialSetup, initialSetupMode: 'required', workspaceRoot,
      codeWorkspaceRoots, workspaceLabel: workspaceLabelFromPath(workspaceRoot), clawChannels: settings.claw.channels,
      activeClawChannelId: settings.claw.channels.find((c) => c.enabled)?.id ?? '',
      runtimeConnection: needsInitialSetup ? 'idle' : get().runtimeConnection,
      error: needsInitialSetup ? null : get().error, runtimeErrorDetail: needsInitialSetup ? null : get().runtimeErrorDetail
    })
    if (needsInitialSetup) return
    const fromStorage = readStoredComposerModel(get().composerPickList)
    if (fromStorage) set({ composerModel: fromStorage })
    scheduleStartupRuntimeProbe(get)
  } catch (e) {
    set({ error: formatRuntimeError(e), runtimeErrorDetail: runtimeErrorDetail(e), runtimeConnection: 'offline', initialSetupOpen: false, initialSetupMode: 'required', ...settingsRouteForError(e) })
  }
}

async function handleChooseWorkspace({ set, get }: StoreActionContext, { createThreadAfter = false, selectThreadAfter = true } = {}): Promise<string | null> {
  try {
    if (typeof window.dsGui === 'undefined' || typeof window.dsGui.pickWorkspaceDirectory !== 'function') {
      throw new Error(i18n.t('common:workspacePickerUnavailable'))
    }
    const picked = await window.dsGui.pickWorkspaceDirectory(get().workspaceRoot || undefined)
    if (picked.canceled || !picked.path) {
      if (createThreadAfter) set({ error: i18n.t('common:workspaceRequiredToCreateThread') })
      return null
    }
    const next = await rendererRuntimeClient.setSettings({ workspaceRoot: picked.path })
    const workspaceRoot = normalizeWorkspaceRoot(next.workspaceRoot)
    set({ workspaceRoot, codeWorkspaceRoots: rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]), workspaceLabel: workspaceLabelFromPath(workspaceRoot), error: null })
    await get().refreshThreads()
    if (workspaceRoot && selectThreadAfter) {
      const workspaceThreads = get().threads
        .filter((t) => isCodeThread(t, get().clawChannels) && threadBelongsToWorkspace(t, workspaceRoot))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      if (createThreadAfter || workspaceThreads.length === 0) await get().createThread({ workspaceRoot })
      else if (workspaceThreads[0]?.id && get().activeThreadId !== workspaceThreads[0].id) await get().selectThread(workspaceThreads[0].id)
    }
    return workspaceRoot
  } catch (e) {
    set({ error: formatWorkspacePickerError(e) })
    return null
  }
}

async function handleDeleteWorkspace({ set, get, sseAbortRef }: StoreActionContext, workspacePath: string): Promise<void> {
  const normalizedPath = normalizeWorkspaceRoot(workspacePath)
  if (!normalizedPath) return
  if (get().runtimeConnection !== 'ready') { set({ error: i18n.t('common:runtimeActionNeedsConnection') }); return }
  const { activeThreadId } = get()
  const p = getProvider()
  const workspaceThreads = get().threads.filter((t) => threadBelongsToWorkspace(t, normalizedPath))
  const deletingActive = workspaceThreads.some((th) => th.id === activeThreadId)
  if (deletingActive) { sseAbortRef.current?.abort(); sseAbortRef.current = null; clearBusyWatchdog() }
  try {
    for (const th of workspaceThreads) await p.deleteThread(th.id)
    const removeIds = new Set(workspaceThreads.map((th) => th.id))
    const codeWorkspaceRoots = forgetCodeWorkspaceRoot(get().codeWorkspaceRoots, normalizedPath)
    set((s) => {
      const w = { ...s.watchTurnCompletion }, u = { ...s.unreadThreadIds }
      for (const tid of removeIds) { delete w[tid]; delete u[tid]; clearWatchedCompletionNotification(tid) }
      return {
        threads: s.threads.filter((t) => !threadBelongsToWorkspace(t, normalizedPath)),
        codeWorkspaceRoots, watchTurnCompletion: w, unreadThreadIds: u,
        ...(deletingActive ? clearedThreadSelection() : {}), error: null
      }
    })
    if (normalizeWorkspaceRoot(get().workspaceRoot) === normalizedPath && typeof window.dsGui?.setSettings === 'function') {
      try {
        const next = await rendererRuntimeClient.setSettings({ workspaceRoot: '' })
        set({ workspaceRoot: normalizeWorkspaceRoot(next.workspaceRoot), codeWorkspaceRoots: get().codeWorkspaceRoots, workspaceLabel: workspaceLabelFromPath('') })
      } catch { /* keep workspaceRoot if clear fails */ }
    }
    await get().refreshThreads()
  } catch (e) {
    set({ error: formatRuntimeError(e), ...settingsRouteForError(e) })
    await get().refreshThreads()
  }
}

function applyRefreshedThreadsState(
  set: ChatStoreSet,
  displayThreads: NormalizedThread[],
  codeWorkspaceRoots: string[],
  shouldClearSelection: boolean
): void {
  const validIds = new Set(displayThreads.map((t) => t.id))
  set((s) => {
    const w: Record<string, boolean> = {}, u: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(s.watchTurnCompletion)) {
      if (v && validIds.has(k)) w[k] = true
      else clearWatchedCompletionNotification(k)
    }
    for (const [k, v] of Object.entries(s.unreadThreadIds)) if (v && validIds.has(k)) u[k] = true
    return {
      threads: displayThreads,
      codeWorkspaceRoots: compactCodeWorkspaceRoots([
        ...displayThreads.filter((t) => isCodeThread(t, s.clawChannels)).map((t) => t.workspace),
        ...codeWorkspaceRoots
      ]),
      watchTurnCompletion: w, unreadThreadIds: u, ...(shouldClearSelection ? clearedThreadSelection() : {})
    }
  })
}

async function handleRefreshThreads({ set, get, sseAbortRef }: StoreActionContext): Promise<void> {
  if (get().runtimeConnection !== 'ready') return
  try {
    const p = getProvider()
    let rawThreads: NormalizedThread[]
    try { rawThreads = await p.listThreads({ limit: 200, includeArchived: true }) }
    catch { rawThreads = await p.listThreads() }
    const threads = rawThreads.map((t) => ({ ...t, workspace: normalizeWorkspaceRoot(t.workspace) }))
    const codeWorkspaceRoots = rememberCodeWorkspaceRoots(
      get().codeWorkspaceRoots,
      threads.filter((t) => isCodeThread(t, get().clawChannels)).map((t) => t.workspace)
    )
    const sidebarThreads = await filterThreadsForSidebar(threads, p)
    const forkRegistry = hydrateThreadForkRegistry(sidebarThreads, readThreadForkRegistry())
    saveThreadForkRegistry(forkRegistry)
    const enrichedThreads = enrichThreadsWithForkInfo(sidebarThreads, forkRegistry)
    const activeId = get().activeThreadId
    const filteredOut = get().route === 'chat' && activeId != null && threads.some((t) => t.id === activeId) && !sidebarThreads.some((t) => t.id === activeId)
    const pendingActive = activeId != null && !filteredOut && !enrichedThreads.some((t) => t.id === activeId)
      ? get().threads.find((t) => t.id === activeId) ?? null : null
    const displayThreads = pendingActive ? [pendingActive, ...enrichedThreads] : enrichedThreads
    const activeThread = activeId ? displayThreads.find((t) => t.id === activeId) ?? null : null
    const shouldClearSelection = activeId != null && !displayThreads.some((t) => t.id === activeId)
    if (shouldClearSelection) { sseAbortRef.current?.abort(); sseAbortRef.current = null }
    applyRefreshedThreadsState(set, displayThreads, codeWorkspaceRoots, shouldClearSelection)
    saveSidebarThreadCache(displayThreads)
    syncTurnCompletionPoll(set, get)
    if (get().route === 'chat' && activeThread != null && isClawThread(activeThread, get().clawChannels)) await get().openCode()
  } catch (e) {
    stopTurnCompletionPoll()
    set({ runtimeConnection: 'offline', error: formatRuntimeError(e), ...settingsRouteForError(e) })
  }
}

export function createNavigationActions(
  ctx: StoreActionContext
): Pick<ChatState, 'openCode' | 'probeRuntime' | 'boot' | 'chooseWorkspace' | 'setWorkspaceRoot' | 'clearWorkspace' | 'deleteWorkspace' | 'refreshThreads' | 'setThreadSearch' | 'setShowArchivedThreads'> {
  const { set, get } = ctx
  return {
    openCode: () => handleOpenCode(ctx),
    probeRuntime: (mode) => handleProbeRuntime(ctx, mode),
    boot: () => {
      if (bootPromise) return bootPromise
      bootPromise = runBootTask(ctx).finally(() => { bootPromise = null })
      return bootPromise
    },
    chooseWorkspace: (opts) => handleChooseWorkspace(ctx, opts),
    setWorkspaceRoot: async (rawWorkspaceRoot) => {
      try {
        const next = await rendererRuntimeClient.setSettings({ workspaceRoot: normalizeWorkspaceRoot(rawWorkspaceRoot) })
        const workspaceRoot = normalizeWorkspaceRoot(next.workspaceRoot)
        set({ workspaceRoot, codeWorkspaceRoots: rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]), workspaceLabel: workspaceLabelFromPath(workspaceRoot), error: null })
        await get().refreshThreads()
        return workspaceRoot
      } catch (e) { set({ error: formatWorkspacePickerError(e) }); return null }
    },
    clearWorkspace: async () => {
      try {
        if (typeof window.dsGui?.setSettings !== 'function') return
        const next = await rendererRuntimeClient.setSettings({ workspaceRoot: '' })
        set({ workspaceRoot: normalizeWorkspaceRoot(next.workspaceRoot), codeWorkspaceRoots: get().codeWorkspaceRoots, workspaceLabel: workspaceLabelFromPath(''), error: null })
        await get().refreshThreads()
      } catch { /* keep workspace */ }
    },
    deleteWorkspace: (workspacePath) => handleDeleteWorkspace(ctx, workspacePath),
    refreshThreads: () => handleRefreshThreads(ctx),
    setThreadSearch: (query) => set({ threadSearch: query }),
    setShowArchivedThreads: (show) => {
      set({ showArchivedThreads: show })
      if (show && get().runtimeConnection === 'ready') void get().refreshThreads()
    }
  }
}
