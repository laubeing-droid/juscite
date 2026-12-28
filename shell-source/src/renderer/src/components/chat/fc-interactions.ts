import { useCallback, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { LocalPathHintCandidate, LocalPathHintResult } from '@shared/ds-gui-api'
import {
  relativeWorkspacePath, removeComposerFileMentionToken, replaceFileMentionInInput,
  type ComposerFileReference
} from '../../lib/composer-file-references'
import {
  getGoalPanelDraftObjective, parseBtwCommand, parseCompactCommand, parseGoalCommand, type SlashCommandId
} from './floating-composer-commands'
import { executeGoalCommand, executeSlashCommand } from './fc-slash-commands'
import type { ComposerDerived, ComposerStoreSlice, useFileMentionState, useSlashState } from './fc-hooks'
import type { FloatingComposerProps, RoutingCandidate } from './fc-types'
import type { useComposerDraft } from './use-composer-draft'

type DraftApi = ReturnType<typeof useComposerDraft>

function handleRoutingMatch(
  input: string,
  sessionKey: string,
  setFixed: (id: string) => void,
  setDecided: (v: boolean) => void,
  setCandidates: (c: RoutingCandidate[]) => void,
  onSend: () => void
): void {
  void fetch('/v1/dsh/plugin-api/api/juscite-cases/routing/match', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: input, sessionKey })
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data) { onSend(); return }
      if (data.fixed && data.boundCaseId) { setFixed(String(data.boundCaseId)); setDecided(true); onSend(); return }
      if (Array.isArray(data.candidates) && data.candidates.length > 0 && data.autoBind === false) { setCandidates(data.candidates); return }
      onSend()
    })
    .catch(() => onSend())
}

function stepIndex(key: string, length: number, setIdx: (fn: (cur: number) => number) => void): boolean {
  if (length === 0) return false
  if (key === 'ArrowDown') { setIdx((cur) => (cur + 1) % length); return true }
  if (key === 'ArrowUp') { setIdx((cur) => (cur === 0 ? length - 1 : cur - 1)); return true }
  return false
}

export function useComposerSubmitActions({
  props, derived, store, draft, slash, goalPanelOpen, setGoalPanelOpen
}: {
  props: FloatingComposerProps; derived: ComposerDerived; store: ComposerStoreSlice; draft: DraftApi
  slash: ReturnType<typeof useSlashState>; goalPanelOpen: boolean; setGoalPanelOpen: (v: boolean) => void
}) {
  const [routingCandidates, setRoutingCandidates] = useState<RoutingCandidate[]>([])
  const [routingFixedCaseId, setRoutingFixedCaseId] = useState('')
  const [routingDecided, setRoutingDecided] = useState(false)
  const goalPanelDraftObjective = getGoalPanelDraftObjective(props.input, goalPanelOpen)
  const canSetGoalPanelDraft = store.route !== 'claw' && props.runtimeReady && derived.canOpenGoalPanel && goalPanelDraftObjective.length > 0

  const applySlashCommand = (commandId: SlashCommandId): void => executeSlashCommand(commandId, {
    slashCommands: slash.commands, skillCommands: props.skillCommands ?? [], activeThreadId: store.activeThreadId,
    setInput: props.setInput, setMode: props.setMode, setSkillMenuExpanded: slash.setSkillMenuExpanded,
    setSelectedCommandIndex: slash.setSelectedIndex, setGoalPanelOpen, onSelectSkill: props.onSelectSkill,
    onPlanCommand: props.onPlanCommand, onBtwCommand: props.onBtwCommand,
    compactActiveThread: store.compactActiveThread, forkActiveThread: store.forkActiveThread,
    archiveThread: store.archiveThread, focusComposer: draft.focusComposer
  })

  const setGoalFromComposerInput = (): boolean => {
    if (!canSetGoalPanelDraft) return false
    props.setInput(''); setGoalPanelOpen(false); void store.setActiveThreadGoal(goalPanelDraftObjective); draft.focusComposer()
    return true
  }

  const handlePrimaryAction = (): void => {
    if (slash.highlighted) { if (!slash.highlighted.disabled) applySlashCommand(slash.highlighted.id); return }
    if (setGoalFromComposerInput()) return
    if (executeGoalCommand(parseGoalCommand(props.input), {
      canOpenGoalPanel: derived.canOpenGoalPanel, setInput: props.setInput, setGoalPanelOpen,
      setActiveThreadGoal: store.setActiveThreadGoal, setActiveThreadGoalStatus: store.setActiveThreadGoalStatus,
      clearActiveThreadGoal: store.clearActiveThreadGoal, focusComposer: draft.focusComposer
    })) return
    const compactCmd = parseCompactCommand(props.input)
    if (compactCmd) {
      if (slash.commands.find((c) => c.id === 'compact')?.disabled) return
      props.setInput(''); void store.compactActiveThread(compactCmd.reason); draft.focusComposer(); return
    }
    if (props.onBtwCommand && !props.hideBtwCommand) {
      const btw = parseBtwCommand(props.input)
      if (btw !== false) { props.setInput(''); void props.onBtwCommand(btw ?? undefined); return }
    }
    if (!props.boundCaseId && props.routingSessionKey && !routingDecided && props.input.trim()) {
      handleRoutingMatch(props.input, props.routingSessionKey, setRoutingFixedCaseId, setRoutingDecided, setRoutingCandidates, props.onSend)
      return
    }
    props.onSend()
  }

  return {
    routingCandidates, setRoutingCandidates, routingFixedCaseId, setRoutingDecided,
    canSetGoalPanelDraft, applySlashCommand, setGoalFromComposerInput, handlePrimaryAction
  }
}

function useComposerKeyHandlers(
  props: FloatingComposerProps,
  draft: DraftApi,
  slash: ReturnType<typeof useSlashState>,
  mention: ReturnType<typeof useFileMentionState>,
  applyFileMention: (reference: ComposerFileReference | null) => void,
  handlePrimaryAction: () => void
) {
  const handleComposerKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    const composing = draft.isComposingEvent(event)
    if (!composing && mention.showMenu) {
      if (stepIndex(event.key, mention.suggestions.length, mention.setSelectedIndex)) { event.preventDefault(); return }
      if ((event.key === 'Enter' || event.key === 'Tab') && mention.highlighted) { event.preventDefault(); applyFileMention(mention.highlighted); return }
      if (event.key === 'Escape') { event.preventDefault(); mention.setDismissedKey(mention.activeKey); mention.setSuggestions([]); return }
    }
    if (!composing && slash.slashQuery != null) {
      if (stepIndex(event.key, slash.filtered.length, slash.setSelectedIndex)) { event.preventDefault(); return }
      if (event.key === 'Escape') { event.preventDefault(); props.setInput(''); return }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !composing) {
      event.preventDefault(); handlePrimaryAction()
    }
  }

  const handleRichComposerKeyDown = useCallback((event: KeyboardEvent): boolean => {
    const composing = event.isComposing || event.keyCode === 229
    if (!composing && slash.slashQuery != null) {
      if (stepIndex(event.key, slash.filtered.length, slash.setSelectedIndex)) { event.preventDefault(); return true }
      if (event.key === 'Escape') { event.preventDefault(); props.setInput(''); return true }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !composing) {
      event.preventDefault(); handlePrimaryAction(); return true
    }
    return event.defaultPrevented
  }, [handlePrimaryAction, props.setInput, slash.filtered.length, slash.setSelectedIndex, slash.slashQuery])

  return { handleComposerKeyDown, handleRichComposerKeyDown }
}

export function useComposerInputHandlers({
  props, derived, draft, slash, mention, setComposerCursor, pathHint, handlePrimaryAction
}: {
  props: FloatingComposerProps; derived: ComposerDerived; draft: DraftApi
  slash: ReturnType<typeof useSlashState>; mention: ReturnType<typeof useFileMentionState>
  setComposerCursor: (n: number) => void; pathHint: LocalPathHintResult | null; handlePrimaryAction: () => void
}) {
  const syncComposerCursor = (el = draft.textareaRef.current): void => {
    if (el) setComposerCursor(el.selectionStart ?? props.input.length)
  }

  const applyFileMention = (reference: ComposerFileReference | null): void => {
    if (!reference || !mention.activeMention) return
    const next = replaceFileMentionInInput(props.input, mention.activeMention, reference)
    props.setInput(next.input); props.onAddFileReference?.(reference); mention.setDismissedKey(null)
    window.requestAnimationFrame(() => {
      const el = draft.textareaRef.current
      if (el) { el.focus(); el.setSelectionRange(next.cursor, next.cursor); setComposerCursor(next.cursor) }
    })
  }

  const removeFileReference = (relativePath: string): void => {
    props.onRemoveFileReference?.(relativePath)
    const nextInput = removeComposerFileMentionToken(props.input, relativePath)
    if (nextInput !== props.input) { props.setInput(nextInput); window.requestAnimationFrame(() => syncComposerCursor()) }
    draft.focusComposer()
  }

  const applyPathHintCandidate = (candidate: LocalPathHintCandidate): void => {
    const relativePath = relativeWorkspacePath(candidate.path, derived.effectiveWorkspaceRoot) || candidate.path
    if (candidate.kind === 'file') {
      props.onAddFileReference?.({ path: candidate.path, relativePath, name: candidate.path.split(/[\\/]/).at(-1) || candidate.path })
      draft.focusComposer(); return
    }
    const el = draft.textareaRef.current
    const cursor = el ? el.selectionStart ?? props.input.length : props.input.length
    const token = ` ${relativePath} `
    props.setInput(props.input.slice(0, cursor) + token + props.input.slice(cursor))
    window.requestAnimationFrame(() => { syncComposerCursor(el); el?.focus(); el?.setSelectionRange(cursor + token.length, cursor + token.length) })
  }

  const pickHintRoot = (): void => {
    const suggested = pathHint && typeof (pathHint as { rawPath?: unknown }).rawPath === 'string' ? (pathHint as { rawPath: string }).rawPath : ''
    if (!suggested || typeof window.dsGui?.hintRoot !== 'function') { props.onPickWorkspace?.(); return }
    void window.dsGui.hintRoot(suggested.slice(0, 4096)).then((r) => { if (r?.admitted !== true) props.onPickWorkspace?.() }).catch(() => props.onPickWorkspace?.())
  }

  const keys = useComposerKeyHandlers(props, draft, slash, mention, applyFileMention, handlePrimaryAction)
  return { syncComposerCursor, applyFileMention, removeFileReference, applyPathHintCandidate, pickHintRoot, ...keys }
}
