import {
  CLAW_MANAGED_INSTRUCTIONS_HEADING, type ClawImAgentProfileV1, type ClawImChannelV1,
  type ClawImPlatformCredentialV1, type ClawImProvider
} from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import type { ChatState, ChatStoreGet, ChatStoreSet } from './chat-store-types'
import type { ChatBlock, NormalizedThread } from '../agent/types'
import { clawThreadIdsFromChannels, clawThreadTitleLooksManaged } from './chat-store-helpers'

type ClawAgentProviderLike = {
  createThread: (input: { workspace: string; title: string; mode: 'agent' | 'plan' }) => Promise<NormalizedThread>
  getThreadDetail: (threadId: string) => Promise<{ blocks: ChatBlock[] }>
  deleteThread: (threadId: string) => Promise<void>
}

type CreateClawActionsOptions = {
  set: ChatStoreSet; get: ChatStoreGet
  i18n: { t: (key: string, options?: Record<string, unknown>) => string }
  getProvider: () => ClawAgentProviderLike
  newClawChannel: (provider: ClawImProvider, agentProfile?: Partial<ClawImAgentProfileV1>, platformCredential?: ClawImPlatformCredentialV1) => ClawImChannelV1
  normalizeClawComposerModel: (raw: string) => string
  activeClawChannel: (state: Pick<ChatState, 'clawChannels' | 'activeClawChannelId'>) => ClawImChannelV1 | null
  normalizeWorkspaceRoot: (workspaceRoot?: string | null) => string
  formatRuntimeError: (error: unknown) => string
  shouldOpenSettingsForError: (error: unknown) => boolean
  clearedThreadSelection: () => Pick<ChatState, 'activeThreadId' | 'blocks' | 'liveReasoning' | 'liveAssistant' | 'busy' | 'lastSeq' | 'currentTurnId' | 'currentTurnUserId' | 'inspectorSelectedId'>
  sseAbortRef: { current: AbortController | null }
  clearBusyWatchdog: () => void
}

const PROVIDER_LABELS: Record<ClawImProvider, string> = {
  weixin: 'WeChat', qq: 'QQ', dingtalk: 'DingTalk', wecom: 'WeCom', feishu: 'Feishu / Lark'
}

const clawChannelTitle = (ch: ClawImChannelV1) => `[Claw:${ch.label}]`
const clawThreadPlaceholder = (ch: ClawImChannelV1, id: string, workspace: string): NormalizedThread =>
  ({ id, title: clawChannelTitle(ch), updatedAt: ch.updatedAt, model: ch.model, mode: 'agent', workspace })

export function clawThreadIdForProvider(channel: ClawImChannelV1, conversation?: ClawImChannelV1['conversations'][number] | null): string {
  return conversation?.localThreadId.trim() || channel.threadId.trim() || ''
}

export function findRecoverableClawThread(threads: NormalizedThread[], channels: ClawImChannelV1[], channel: ClawImChannelV1): NormalizedThread | null {
  const knownIds = clawThreadIdsFromChannels(channels)
  const candidates = threads
    .filter((t) => t.archived !== true && !knownIds.has(t.id) && clawThreadTitleLooksManaged(t.title))
    .sort((a, b) => (Number.isFinite(Date.parse(b.updatedAt)) ? Date.parse(b.updatedAt) : 0) - (Number.isFinite(Date.parse(a.updatedAt)) ? Date.parse(a.updatedAt) : 0))
  return candidates.find((t) => t.title.trim().startsWith(CLAW_MANAGED_INSTRUCTIONS_HEADING))
    ?? candidates.find((t) => t.title.trim().startsWith(clawChannelTitle(channel)) || t.title.trim().startsWith(`[Claw IM:${channel.label}]`))
    ?? null
}

export function resolveClawThreadId(input: {
  configuredThreadId: string; recoveredThreadId?: string | null; configuredThreadExists: boolean; configuredThreadHasUserMessages: boolean
}): string {
  const configured = input.configuredThreadId.trim(), recovered = input.recoveredThreadId?.trim() ?? ''
  if (!configured || !input.configuredThreadExists) return recovered
  return recovered && !input.configuredThreadHasUserMessages ? recovered : configured
}

async function threadExists(provider: ClawAgentProviderLike, threadId: string): Promise<boolean> {
  try { await provider.getThreadDetail(threadId); return true } catch { return false }
}

async function threadHasUserMessages(provider: ClawAgentProviderLike, threadId: string): Promise<boolean> {
  try { return (await provider.getThreadDetail(threadId)).blocks.some((b) => b.kind === 'user') } catch { return true }
}

export function channelWithClawThreadMapping(channel: ClawImChannelV1, threadId: string, now: string, conversationId?: string): ClawImChannelV1 {
  const next: ClawImChannelV1 = { ...channel, threadId, updatedAt: now }
  if (!conversationId) return next
  return { ...next, conversations: channel.conversations.map((c) => c.id === conversationId ? { ...c, localThreadId: threadId, updatedAt: now } : c) }
}

function setClawError(ctx: CreateClawActionsOptions, error: unknown): void {
  ctx.set({
    error: ctx.formatRuntimeError(error),
    ...(ctx.shouldOpenSettingsForError(error) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {})
  })
}

async function persistClawThreadMapping(
  ctx: CreateClawActionsOptions,
  channels: ClawImChannelV1[],
  channelId: string,
  threadId: string,
  conversationId?: string
): Promise<void> {
  const now = new Date().toISOString()
  const nextChannels = channels.map((item) => item.id === channelId ? channelWithClawThreadMapping(item, threadId, now, conversationId) : item)
  const saved = await rendererRuntimeClient.setSettings({ claw: { channels: nextChannels } })
  ctx.set({ clawChannels: saved.claw.channels })
}

async function handleAddClawChannel(
  ctx: CreateClawActionsOptions,
  provider: ClawImProvider,
  agentProfile?: Partial<ClawImAgentProfileV1>,
  platformCredential?: ClawImPlatformCredentialV1,
  optionsArg?: Parameters<ChatState['addClawChannel']>[3]
): Promise<void> {
  if (typeof window.dsGui === 'undefined') return
  const preserveRoute = optionsArg?.preserveRoute === true
  const settings = await rendererRuntimeClient.getSettings()
  const targetId = optionsArg?.channelId?.trim() ?? ''
  const existing = targetId ? settings.claw.channels.find((c) => c.id === targetId) : null
  let channels: ClawImChannelV1[]
  let activeId: string
  if (existing) {
    const profileName = agentProfile?.name?.trim() ?? ''
    const updated: ClawImChannelV1 = {
      ...existing, label: profileName || existing.label, model: optionsArg?.model ?? existing.model,
      workspaceRoot: optionsArg?.workspaceRoot?.trim() ?? existing.workspaceRoot, enabled: optionsArg?.enabled ?? existing.enabled,
      agentProfile: {
        name: profileName, description: agentProfile?.description?.trim() ?? '', identity: agentProfile?.identity ?? '',
        personality: agentProfile?.personality ?? '', userContext: agentProfile?.userContext ?? '', replyRules: agentProfile?.replyRules ?? ''
      },
      platformCredential: platformCredential ?? existing.platformCredential, updatedAt: new Date().toISOString()
    }
    channels = settings.claw.channels.map((c) => c.id === existing.id ? updated : c)
    activeId = existing.id
  } else {
    if (settings.claw.channels.some((c) => c.provider === provider)) {
      throw new Error(ctx.i18n.t('common:connectPhoneProviderAlreadyConnected', { provider: PROVIDER_LABELS[provider] }))
    }
    const base = ctx.newClawChannel(provider, agentProfile, platformCredential)
    const nextChannel: ClawImChannelV1 = {
      ...base, model: optionsArg?.model ?? base.model,
      workspaceRoot: optionsArg?.workspaceRoot?.trim() ?? base.workspaceRoot, enabled: optionsArg?.enabled ?? base.enabled
    }
    channels = [...settings.claw.channels, nextChannel]
    activeId = nextChannel.id
  }
  const saved = await rendererRuntimeClient.setSettings({ claw: { enabled: true, im: { enabled: true, provider, ...(optionsArg?.im ?? {}) }, channels } })
  ctx.set({ clawChannels: saved.claw.channels, activeClawChannelId: activeId, ...(preserveRoute ? {} : { route: 'claw' as const }) })
  if (!preserveRoute) await ctx.get().selectClawChannel(activeId)
}

async function handleSelectClawChannel(ctx: CreateClawActionsOptions, channelId: string): Promise<void> {
  if (ctx.get().runtimeConnection !== 'ready') { ctx.set({ activeClawChannelId: channelId, error: ctx.i18n.t('common:runtimeActionNeedsConnection') }); return }
  if (typeof window.dsGui === 'undefined') return
  const settings = await rendererRuntimeClient.getSettings()
  const channels = settings.claw.channels
  const channel = channels.find((item) => item.id === channelId)
  if (!channel) { ctx.set({ clawChannels: channels, activeClawChannelId: '' }); return }
  ctx.set({ route: 'claw', clawChannels: channels, activeClawChannelId: channel.id, composerModel: channel.model })
  const provider = ctx.getProvider()
  const latestConv = [...channel.conversations].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ?? null
  const workspace = ctx.normalizeWorkspaceRoot(latestConv?.workspaceRoot || channel.workspaceRoot || settings.claw.im.workspaceRoot || settings.workspaceRoot)
  const configuredThreadId = clawThreadIdForProvider(channel, latestConv)
  const recovered = findRecoverableClawThread(ctx.get().threads, channels, channel)
  const exists = configuredThreadId ? await threadExists(provider, configuredThreadId) : false
  let threadId = resolveClawThreadId({
    configuredThreadId, recoveredThreadId: recovered?.id ?? '', configuredThreadExists: exists,
    configuredThreadHasUserMessages: configuredThreadId && exists ? await threadHasUserMessages(provider, configuredThreadId) : false
  })
  let created: NormalizedThread | null = null
  if (!threadId) {
    if (!latestConv) {
      if (configuredThreadId) await persistClawThreadMapping(ctx, channels, channel.id, '')
      ctx.sseAbortRef.current?.abort(); ctx.sseAbortRef.current = null; ctx.clearBusyWatchdog()
      ctx.set({ ...ctx.clearedThreadSelection(), route: 'claw', activeClawChannelId: channel.id, composerModel: channel.model, error: null })
      return
    }
    try { created = await provider.createThread({ workspace, title: clawChannelTitle(channel), mode: 'agent' }); threadId = created.id }
    catch (err) { setClawError(ctx, err); return }
  }
  if (!channel.threadId.trim() || (latestConv && !latestConv.localThreadId.trim()) || threadId !== configuredThreadId) {
    await persistClawThreadMapping(ctx, channels, channel.id, threadId, latestConv?.id)
  }
  const entry = created ?? recovered ?? clawThreadPlaceholder(channel, threadId, workspace)
  ctx.set((s) => ({ threads: s.threads.some((t) => t.id === threadId) ? s.threads : [entry, ...s.threads] }))
  await ctx.get().selectThread(threadId)
  ctx.set({ route: 'claw', activeClawChannelId: channel.id })
}

async function handleSelectClawConversation(ctx: CreateClawActionsOptions, channelId: string, threadId: string): Promise<void> {
  if (ctx.get().runtimeConnection !== 'ready') { ctx.set({ activeClawChannelId: channelId, error: ctx.i18n.t('common:runtimeActionNeedsConnection') }); return }
  if (typeof window.dsGui === 'undefined') return
  const settings = await rendererRuntimeClient.getSettings()
  const channels = settings.claw.channels
  const channel = channels.find((item) => item.id === channelId)
  if (!channel) { ctx.set({ clawChannels: channels, activeClawChannelId: '' }); return }
  const conversation = channel.conversations.find((item) => item.localThreadId.trim() === threadId.trim())
  if (!conversation) { await ctx.get().selectClawChannel(channelId); return }
  ctx.set({ route: 'claw', clawChannels: channels, activeClawChannelId: channel.id, composerModel: channel.model })
  const provider = ctx.getProvider()
  const workspace = ctx.normalizeWorkspaceRoot(conversation.workspaceRoot || channel.workspaceRoot || settings.claw.im.workspaceRoot || settings.workspaceRoot)
  const configuredId = clawThreadIdForProvider(channel, conversation)
  let targetId = configuredId && await threadExists(provider, configuredId) ? configuredId : ''
  let created: NormalizedThread | null = null
  if (!targetId) {
    try { created = await provider.createThread({ workspace, title: clawChannelTitle(channel), mode: 'agent' }); targetId = created.id }
    catch (err) { setClawError(ctx, err); return }
  }
  const entry = created ?? clawThreadPlaceholder(channel, targetId, workspace)
  ctx.set((s) => ({ threads: s.threads.some((t) => t.id === targetId) ? s.threads : [entry, ...s.threads] }))
  if (!conversation.localThreadId.trim() || targetId !== configuredId) await persistClawThreadMapping(ctx, channels, channel.id, targetId, conversation.id)
  await ctx.get().selectThread(targetId)
  ctx.set({ route: 'claw', activeClawChannelId: channel.id })
}

async function handleResetClawChannelSession(ctx: CreateClawActionsOptions, channelId: string): Promise<void> {
  if (ctx.get().runtimeConnection !== 'ready') { ctx.set({ error: ctx.i18n.t('common:runtimeActionNeedsConnection') }); return }
  if (typeof window.dsGui === 'undefined') return
  const settings = await rendererRuntimeClient.getSettings()
  const channel = settings.claw.channels.find((item) => item.id === channelId)
  if (!channel) return
  const provider = ctx.getProvider(), oldThreadId = clawThreadIdForProvider(channel)
  try {
    const workspace = ctx.normalizeWorkspaceRoot(channel.workspaceRoot || settings.claw.im.workspaceRoot || settings.workspaceRoot)
    const thread = await provider.createThread({ workspace, title: clawChannelTitle(channel), mode: 'agent' })
    const now = new Date().toISOString()
    const channels = settings.claw.channels.map((item) => item.id === channel.id
      ? { ...item, threadId: thread.id, conversations: item.conversations.map((c) => ({ ...c, localThreadId: thread.id, updatedAt: now })), updatedAt: now }
      : item)
    const saved = await rendererRuntimeClient.setSettings({ claw: { channels } })
    ctx.set((s) => ({
      route: 'claw', activeClawChannelId: channel.id, clawChannels: saved.claw.channels,
      threads: s.threads.some((i) => i.id === thread.id) ? s.threads : [thread, ...s.threads]
    }))
    await ctx.get().selectThread(thread.id)
    if (oldThreadId && oldThreadId !== thread.id) { await provider.deleteThread(oldThreadId).catch(() => undefined); await ctx.get().refreshThreads() }
    ctx.set({ error: ctx.i18n.t('common:clawSessionCleared') })
  } catch (error) { setClawError(ctx, error) }
}

export function createClawActions(options: CreateClawActionsOptions): Pick<
  ChatState,
  'appendLocalClawTurn' | 'refreshClawChannels' | 'addClawChannel' | 'selectClawChannel' |
  'selectClawConversation' | 'deleteClawChannel' | 'resetClawChannelSession' | 'setClawChannelModel'
> {
  const { set, get, i18n, getProvider, normalizeClawComposerModel, clearedThreadSelection, sseAbortRef, clearBusyWatchdog } = options
  return {
    appendLocalClawTurn: (userText, replyText) => set((state) => {
      const now = Date.now()
      return {
        blocks: [
          ...state.blocks,
          { kind: 'user', id: `local-user-${now}`, createdAt: new Date(now).toISOString(), text: userText },
          { kind: 'assistant', id: `local-assistant-${now}`, createdAt: new Date(now + 1).toISOString(), text: replyText }
        ],
        liveReasoning: '', liveAssistant: '', error: null
      }
    }),
    refreshClawChannels: async () => {
      if (typeof window.dsGui === 'undefined') return
      const channels = (await rendererRuntimeClient.getSettings()).claw.channels
      const current = get().activeClawChannelId
      const activeId = current && channels.some((c) => c.id === current && c.enabled) ? current : channels.find((c) => c.enabled)?.id ?? ''
      set({ clawChannels: channels, activeClawChannelId: activeId })
      if (get().route === 'claw' && !activeId) {
        sseAbortRef.current?.abort(); sseAbortRef.current = null; clearBusyWatchdog()
        set({ ...clearedThreadSelection(), route: 'claw', clawChannels: channels, activeClawChannelId: '' })
      } else if (get().route === 'claw' && activeId) void get().selectClawChannel(activeId)
    },
    addClawChannel: (provider, profile, cred, opts) => handleAddClawChannel(options, provider, profile, cred, opts),
    selectClawChannel: (channelId) => handleSelectClawChannel(options, channelId),
    selectClawConversation: (channelId, threadId) => handleSelectClawConversation(options, channelId, threadId),
    deleteClawChannel: async (channelId) => {
      if (typeof window.dsGui === 'undefined') return
      const settings = await rendererRuntimeClient.getSettings()
      const channel = settings.claw.channels.find((i) => i.id === channelId)
      const saved = await rendererRuntimeClient.setSettings({ claw: { channels: settings.claw.channels.filter((i) => i.id !== channelId) } })
      const next = saved.claw.channels.find((i) => i.enabled) ?? null
      set({ clawChannels: saved.claw.channels, activeClawChannelId: next?.id ?? '' })
      if (channel && get().runtimeConnection === 'ready') {
        const tid = clawThreadIdForProvider(channel)
        if (tid) await getProvider().deleteThread(tid).catch(() => undefined)
      }
      if (next) await get().selectClawChannel(next.id)
      else { sseAbortRef.current?.abort(); sseAbortRef.current = null; clearBusyWatchdog(); set({ ...clearedThreadSelection(), route: 'claw' }) }
    },
    resetClawChannelSession: (channelId) => handleResetClawChannelSession(options, channelId),
    setClawChannelModel: async (channelId, model) => {
      if (typeof window.dsGui === 'undefined') return
      const normalized = normalizeClawComposerModel(model), now = new Date().toISOString()
      const channels = (await rendererRuntimeClient.getSettings()).claw.channels.map((c) => c.id === channelId ? { ...c, model: normalized, updatedAt: now } : c)
      const saved = await rendererRuntimeClient.setSettings({ claw: { channels } })
      set({ clawChannels: saved.claw.channels, composerModel: normalized, error: i18n.t('common:clawModelChanged', { model: normalized }) })
    }
  }
}
