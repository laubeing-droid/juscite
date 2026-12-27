import { create } from 'zustand'
import { getProvider } from '../agent/registry'
import i18n from '../i18n'
import { applyDocumentLocale, applyTheme, applyUiFontScale } from '../lib/apply-theme'
import { formatRuntimeError } from '../lib/format-runtime-error'
import { readSidebarThreadCache } from '../lib/sidebar-thread-cache'
import { workspaceLabelFromPath } from '../lib/workspace-label'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'
import type { ChatState } from './chat-store-types'
import { createAppActions } from './chat-store-app-actions'
import { createClawActions } from './chat-store-claw-actions'
import { createSideActions } from './chat-store-side-actions'
import {
  activeClawChannel, mergeComposerPickList, newClawChannel, normalizeClawComposerModel,
  persistComposerModel, readStoredComposerModel
} from './chat-store-helpers'
import { clearedThreadSelection } from './chat-store-runtime-helpers'
import { clearBusyWatchdog } from './chat-store-schedulers'
import { shouldOpenSettingsForError } from './chat-store-runtime'
import { createNavigationActions } from './chat-store-navigation-actions'
import { createThreadActions } from './chat-store-thread-actions'
import { createMaintenanceActions } from './chat-store-maintenance-actions'

export type { AppRoute, SettingsRouteSection } from './chat-store-types'
export { CLAW_COMPOSER_MODEL_IDS } from './chat-store-helpers'

let sseAbort: AbortController | null = null
const sseAbortRef = {
  get current(): AbortController | null { return sseAbort },
  set current(value: AbortController | null) { sseAbort = value }
}
let composerModelLoadPromise: Promise<void> | null = null

function createInitialChatData() {
  return {
    route: 'chat' as const,
    applicationPage: 'workspace-home' as const,
    navigationTarget: undefined,
    settingsReturnRoute: 'chat' as const,
    pluginHostRoute: 'chat' as const,
    settingsSection: 'general' as const,
    initialSetupOpen: false,
    initialSetupMode: 'required' as const,
    workspaceRoot: '',
    workspaceLabel: i18n.t('common:workingDirectory'),
    runtimeConnection: 'idle' as const,
    codeWorkspaceRoots: [] as string[],
    threads: readSidebarThreadCache(),
    threadSearch: '',
    showArchivedThreads: false,
    activeThreadId: null,
    activeThreadGoal: null,
    activeThreadTodos: null,
    blocks: [],
    liveReasoning: '',
    liveAssistant: '',
    lastSeq: 0,
    appliedSeq: 0,
    usageRefreshKey: 0,
    busy: false,
    error: null,
    runtimeErrorDetail: null,
    currentTurnId: null,
    currentTurnUserId: null,
    turnStartedAtByUserId: {},
    turnDurationByUserId: {},
    turnReasoningFirstAtByUserId: {},
    turnReasoningLastAtByUserId: {},
    inspectorSelectedId: null,
    composerModel: '',
    composerProviderId: '',
    composerPickList: mergeComposerPickList(false, []),
    composerModelGroups: [],
    queuedMessages: [],
    watchTurnCompletion: {},
    unreadThreadIds: {},
    sideConversations: {},
    sidePanel: { open: false, activeSideId: null, carryContext: false },
    quoteTrace: null,
    clawChannels: [],
    activeClawChannelId: ''
  }
}

export const useChatStore = create<ChatState>((set, get) => ({
  ...createInitialChatData(),
  setQuoteTrace: (trace) => set({ quoteTrace: trace }),
  ...createClawActions({
    set, get, i18n, getProvider, newClawChannel, normalizeClawComposerModel, activeClawChannel,
    normalizeWorkspaceRoot: (w) => normalizeWorkspaceRoot(w ?? undefined),
    formatRuntimeError, shouldOpenSettingsForError, clearedThreadSelection, sseAbortRef, clearBusyWatchdog
  }),
  ...createAppActions({
    set, get, i18n, persistComposerModel, readStoredComposerModel, mergeComposerPickList,
    getComposerModelLoadPromise: () => composerModelLoadPromise,
    setComposerModelLoadPromise: (promise) => { composerModelLoadPromise = promise },
    applyTheme, applyUiFontScale, applyDocumentLocale, workspaceLabelFromPath,
    normalizeWorkspaceRoot: (w) => normalizeWorkspaceRoot(w ?? undefined)
  }),
  ...createSideActions({
    set, get, getProvider, t: (key) => i18n.t(key), formatRuntimeError, shouldOpenSettingsForError
  }),
  ...createNavigationActions({ set, get, sseAbortRef }),
  ...createThreadActions({ set, get, sseAbortRef }),
  ...createMaintenanceActions({ set, get, sseAbortRef })
}))
