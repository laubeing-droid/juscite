import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import type { TFunction } from 'i18next'
import { useChatStore } from '../../store/chat-store'
import { normalizeWorkspaceRoot } from '../../lib/workspace-path'
import { QUOTED_MAX_REFS } from '../../lib/quoted-refs'
import {
  filterWorkspaceFileMentionSuggestions, getFileMentionAtCursor, splitComposerMentionQuery,
  type ComposerFileMention, type ComposerFileReference, type ComposerMentionSource
} from '../../lib/composer-file-references'
import { getSlashQuery, type SlashCommand } from './floating-composer-commands'
import { loadWorkspaceFileIndex, positionComposerSuggestionIndicator } from './fc-file-index'
import { buildSlashCommands, filterSlashCommands } from './fc-slash-commands'
import type { FloatingComposerProps } from './fc-types'

export function useComposerStoreSlice() {
  const route = useChatStore((s) => s.route)
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  const usageRefreshKey = useChatStore((s) => s.usageRefreshKey)
  const threads = useChatStore((s) => s.threads)
  const compactActiveThread = useChatStore((s) => s.compactActiveThread)
  const forkActiveThread = useChatStore((s) => s.forkActiveThread)
  const archiveThread = useChatStore((s) => s.archiveThread)
  const activeThreadGoal = useChatStore((s) => s.activeThreadGoal)
  const setActiveThreadGoal = useChatStore((s) => s.setActiveThreadGoal)
  const setActiveThreadGoalStatus = useChatStore((s) => s.setActiveThreadGoalStatus)
  const clearActiveThreadGoal = useChatStore((s) => s.clearActiveThreadGoal)
  const clawChannels = useChatStore((s) => s.clawChannels)
  const activeClawChannelId = useChatStore((s) => s.activeClawChannelId)
  return {
    route, workspaceRoot, activeThreadId, usageRefreshKey, threads, compactActiveThread,
    forkActiveThread, archiveThread, activeThreadGoal, setActiveThreadGoal,
    setActiveThreadGoalStatus, clearActiveThreadGoal, clawChannels, activeClawChannelId
  }
}

export type ComposerStoreSlice = ReturnType<typeof useComposerStoreSlice>

function computePlaceholder(
  props: FloatingComposerProps, route: string, effectiveWorkspaceRoot: string,
  goalPanelOpen: boolean, clawHasInbound: boolean, clawAgentName: string, t: TFunction
): string {
  if (!props.runtimeReady) return t('runtimeActionNeedsConnection')
  if (!props.hasActiveThread && !effectiveWorkspaceRoot) return t('workspaceRequiredToCreateThread')
  if (goalPanelOpen && route !== 'claw') return t('goalComposerPlaceholder')
  if (props.busy) return t('composerQueuePlaceholder')
  if (route === 'claw') return clawHasInbound ? t('clawPlaceholder', { name: clawAgentName }) : t('clawPlaceholderNeedsInbound')
  if (props.selectedSkill) return t('composerSkillTaskPlaceholder', { name: props.selectedSkill.name })
  if (props.mode === 'plan') return t('composerPlanPlaceholder')
  return props.hasActiveThread ? t('placeholder') : t('composerStartsThread')
}

function computeFooterHint(
  runtimeReady: boolean, hasActiveThread: boolean, effectiveWorkspaceRoot: string,
  route: string, clawHasInbound: boolean, t: TFunction
): string {
  if (!runtimeReady) return t('composerOfflineHint')
  if (!hasActiveThread && !effectiveWorkspaceRoot) return t('composerWorkspaceHint')
  if (route === 'claw') return clawHasInbound ? t('clawComposerHint') : t('clawComposerHintNeedsInbound')
  return t('composerSlashHint')
}

export function useComposerDerived(props: FloatingComposerProps, store: ComposerStoreSlice, goalPanelOpen: boolean, t: TFunction) {
  const compact = (props.variant ?? 'default') === 'compact'
  const activeClawChannel = useMemo(
    () => store.clawChannels.find((c) => c.id === store.activeClawChannelId) ?? null,
    [store.activeClawChannelId, store.clawChannels]
  )
  const activeThread = store.activeThreadId ? store.threads.find((th) => th.id === store.activeThreadId) ?? null : null
  const effectiveWorkspaceRoot = normalizeWorkspaceRoot(activeThread?.workspace || props.workspaceRootOverride || store.workspaceRoot)
  const clawAgentName = activeClawChannel?.agentProfile.name.trim() || activeClawChannel?.label.trim() || t('clawEmptyHeroFallbackName')
  const clawHasInbound = Boolean(
    store.activeThreadId || activeClawChannel?.threadId.trim() ||
    activeClawChannel?.conversations.some((c) => c.localThreadId.trim()) ||
    activeClawChannel?.conversations.length || activeClawChannel?.remoteSession?.chatId?.trim()
  )
  const canCompose = props.runtimeReady && (store.route === 'claw' ? clawHasInbound : (props.hasActiveThread || !!effectiveWorkspaceRoot))
  const attachments = props.attachments ?? []
  const fileReferences = props.fileReferences ?? []
  const quotedRefs = props.quotedRefs ?? []
  const canSend = canCompose && (
    props.input.trim().length > 0 ||
    (Boolean(props.attachmentUploadEnabled) && attachments.length > 0) ||
    (Boolean(props.fileReferenceEnabled) && fileReferences.length > 0) ||
    quotedRefs.length > 0
  )
  const quoteFaceEnabled = !compact && store.route === 'chat' && Boolean(props.onOpenQuotePicker)
  const showComposerMenuButton = !compact && store.route === 'chat'
  const canTogglePlanMode = canCompose && Boolean(props.onPlanCommand)
  const canOpenGoalPanel = canCompose && store.route !== 'claw'
  return {
    compact, activeThreadArchived: activeThread?.archived === true, effectiveWorkspaceRoot,
    showThreadUsageFooter: !compact && store.route === 'chat' && Boolean(store.activeThreadId) && props.runtimeReady,
    canCompose, canChangeModel: canCompose && !props.busy, canSend,
    canPickAttachment: canCompose && Boolean(props.attachmentUploadEnabled) && !props.attachmentUploadBusy,
    quoteFaceEnabled, canOpenQuotePicker: canCompose && quoteFaceEnabled && quotedRefs.length < QUOTED_MAX_REFS,
    showComposerMenuButton, canTogglePlanMode, canOpenGoalPanel,
    canOpenComposerMenu: showComposerMenuButton && (canTogglePlanMode || canOpenGoalPanel),
    stretchModelPicker: compact && (props.modelPickerMode ?? 'select') === 'combobox' && !showComposerMenuButton && !props.hideModelPicker,
    placeholder: computePlaceholder(props, store.route, effectiveWorkspaceRoot, goalPanelOpen, clawHasInbound, clawAgentName, t),
    footerHint: computeFooterHint(props.runtimeReady, props.hasActiveThread, effectiveWorkspaceRoot, store.route, clawHasInbound, t)
  }
}

export type ComposerDerived = ReturnType<typeof useComposerDerived>

export function useGoalElapsedSeconds(busy: boolean, goal: ComposerStoreSlice['activeThreadGoal']): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const startedAtRef = useRef<number | null>(null)
  useEffect(() => {
    if (!(busy && goal?.status === 'active')) {
      startedAtRef.current = null
      setNowMs(Date.now())
      return
    }
    if (startedAtRef.current == null) {
      const started = Date.now()
      startedAtRef.current = started
      setNowMs(started)
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [busy, goal?.createdAt, goal?.objective, goal?.status])
  const live = busy && goal?.status === 'active' && startedAtRef.current != null
    ? Math.max(0, Math.floor((nowMs - startedAtRef.current) / 1000)) : 0
  return (goal?.timeUsedSeconds ?? 0) + live
}

export function useSuggestionIndicator<K>(
  listRef: RefObject<HTMLDivElement | null>,
  itemRefs: MutableRefObject<Map<K, HTMLButtonElement>>,
  highlightedKey: K | null,
  count: number,
  clearWhenEmpty = false
): void {
  useEffect(() => {
    if (!highlightedKey) {
      if (clearWhenEmpty) listRef.current?.removeAttribute('data-composer-suggestion-active')
      return
    }
    const frame = window.requestAnimationFrame(() => {
      positionComposerSuggestionIndicator(listRef.current, itemRefs.current.get(highlightedKey))
    })
    return () => window.cancelAnimationFrame(frame)
  }, [clearWhenEmpty, count, highlightedKey, itemRefs, listRef])
}

export function useOverlayDismiss(
  active: boolean,
  refs: Array<RefObject<HTMLElement | null>>,
  onClose: () => void
): void {
  useEffect(() => {
    if (!active) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || refs.some((r) => r.current?.contains(event.target as Node))) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('pointerdown', onPointerDown); window.removeEventListener('keydown', onKeyDown) }
  }, [active, onClose, refs])
}

export function useFileMentionState(
  props: FloatingComposerProps, derived: ComposerDerived, slashQuery: string | null,
  composerCursor: number, composerMenuOpen: boolean, goalPanelOpen: boolean
) {
  const fileReferences = props.fileReferences ?? []
  const [suggestions, setSuggestions] = useState<ComposerFileReference[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const activeMention = useMemo<ComposerFileMention | null>(() => {
    if (!props.fileReferenceEnabled || props.rich || slashQuery != null || !derived.effectiveWorkspaceRoot) return null
    return getFileMentionAtCursor(props.input, composerCursor)
  }, [composerCursor, derived.effectiveWorkspaceRoot, props.fileReferenceEnabled, props.input, props.rich, slashQuery])
  const mentionEntities = useMemo<ComposerMentionSource[]>(() => {
    if (!props.rich || !props.suggestEntities) return []
    const { category, text } = splitComposerMentionQuery(getFileMentionAtCursor(props.input, props.input.length)?.query ?? '')
    return props.suggestEntities({ category, text })
  }, [props.input, props.rich, props.suggestEntities])
  const activeKey = activeMention ? `${activeMention.start}:${activeMention.query}:${activeMention.quoted ? 'q' : 'p'}` : null
  const showMenu = derived.canCompose && Boolean(activeMention) && activeKey !== dismissedKey && !composerMenuOpen && !goalPanelOpen
  useEffect(() => { setSelectedIndex(0) }, [activeKey])
  useEffect(() => {
    if (!showMenu || !activeMention || !derived.effectiveWorkspaceRoot) { setSuggestions([]); setLoading(false); return }
    let cancelled = false
    const timer = window.setTimeout(() => {
      setLoading(true)
      void loadWorkspaceFileIndex(derived.effectiveWorkspaceRoot)
        .then((index) => { if (!cancelled) setSuggestions(filterWorkspaceFileMentionSuggestions(index.files, activeMention.query, fileReferences)) })
        .catch(() => { if (!cancelled) setSuggestions([]) })
        .finally(() => { if (!cancelled) setLoading(false) })
    }, 80)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [activeMention, derived.effectiveWorkspaceRoot, fileReferences, showMenu])
  const highlighted = suggestions.length > 0 ? suggestions[Math.min(selectedIndex, suggestions.length - 1)] : null
  return {
    suggestions, setSuggestions, loading, selectedIndex, setSelectedIndex,
    setDismissedKey, activeMention, activeKey, showMenu, highlighted, mentionEntities
  }
}

export function useSlashState(props: FloatingComposerProps, derived: ComposerDerived, store: ComposerStoreSlice, t: TFunction) {
  const slashQuery = getSlashQuery(props.input)
  const [skillMenuExpanded, setSkillMenuExpanded] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(0)
  useEffect(() => { if (slashQuery) setSkillMenuExpanded(false) }, [slashQuery])
  useEffect(() => { setSelectedIndex(0) }, [slashQuery])
  const commands = useMemo<SlashCommand[]>(() => buildSlashCommands({
    t, route: store.route, runtimeReady: props.runtimeReady, busy: props.busy,
    activeThreadId: store.activeThreadId, activeThreadArchived: derived.activeThreadArchived,
    canOpenGoalPanel: derived.canOpenGoalPanel, effectiveWorkspaceRoot: derived.effectiveWorkspaceRoot,
    skillCommands: props.skillCommands ?? [], onPlanCommand: props.onPlanCommand,
    onBtwCommand: props.onBtwCommand, hideBtwCommand: Boolean(props.hideBtwCommand)
  }), [
    derived.activeThreadArchived, derived.canOpenGoalPanel, derived.effectiveWorkspaceRoot,
    props.busy, props.hideBtwCommand, props.onBtwCommand, props.onPlanCommand,
    props.runtimeReady, props.skillCommands, store.activeThreadId, store.route, t
  ])
  const filtered = useMemo(
    () => filterSlashCommands(commands, slashQuery, skillMenuExpanded, t),
    [commands, slashQuery, skillMenuExpanded, t]
  )
  const highlighted = filtered.length > 0 ? filtered[Math.min(selectedIndex, filtered.length - 1)] : null
  return { slashQuery, commands, filtered, highlighted, selectedIndex, setSelectedIndex, setSkillMenuExpanded }
}

export function useComposerRefs() {
  return {
    fileInputRef: useRef<HTMLInputElement | null>(null),
    menuBtnRef: useRef<HTMLButtonElement | null>(null),
    menuPanelRef: useRef<HTMLDivElement | null>(null),
    goalPanelRef: useRef<HTMLDivElement | null>(null),
    slashListRef: useRef<HTMLDivElement | null>(null),
    slashItemRefs: useRef(new Map<string, HTMLButtonElement>()),
    mentionListRef: useRef<HTMLDivElement | null>(null),
    mentionItemRefs: useRef(new Map<string, HTMLButtonElement>())
  }
}

export function useComposerSideEffects(
  props: FloatingComposerProps, derived: ComposerDerived, focusComposer: () => void,
  textareaRef: RefObject<HTMLTextAreaElement | null>, slash: ReturnType<typeof useSlashState>,
  mention: ReturnType<typeof useFileMentionState>, goalPanelOpen: boolean, composerMenuOpen: boolean,
  setComposerMenuOpen: (v: boolean) => void, setInterruptChoice: (c: 'queue' | 'guide') => void,
  refs: ReturnType<typeof useComposerRefs>, closeOverlays: () => void
): void {
  const prevBusyRef = useRef(props.busy)
  useEffect(() => { if (prevBusyRef.current && !props.busy) setInterruptChoice('queue'); prevBusyRef.current = props.busy }, [props.busy, setInterruptChoice])
  useEffect(() => {
    if (props.rich || !derived.canCompose || typeof props.onAttachEntityMentions !== 'function' || !textareaRef.current) return
    const cleanup = props.onAttachEntityMentions(textareaRef.current)
    return () => { if (typeof cleanup === 'function') cleanup() }
  }, [derived.canCompose, props.onAttachEntityMentions, props.rich, textareaRef])
  const selectedSkillId = props.selectedSkill?.id
  useEffect(() => { if (selectedSkillId) focusComposer() }, [focusComposer, selectedSkillId])
  useEffect(() => { if (slash.slashQuery != null || goalPanelOpen) setComposerMenuOpen(false) }, [goalPanelOpen, setComposerMenuOpen, slash.slashQuery])
  useSuggestionIndicator(refs.slashListRef, refs.slashItemRefs, slash.highlighted?.disabled ? null : (slash.highlighted?.id ?? null), slash.filtered.length, true)
  useSuggestionIndicator(refs.mentionListRef, refs.mentionItemRefs, mention.highlighted?.relativePath ?? null, mention.suggestions.length)
  useOverlayDismiss(composerMenuOpen || goalPanelOpen, [refs.menuBtnRef, refs.menuPanelRef, refs.goalPanelRef], closeOverlays)
}
