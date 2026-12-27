import { Prec, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, keymap } from '@codemirror/view'
import type { WriteInlineCompletionMode } from '@shared/write-inline-completion'
import { buildInlineCompletionRequestContext } from './context'
import {
  INLINE_COMPLETION_DEBOUNCE_MS, INLINE_COMPLETION_EMPTY_BURST_LIMIT, INLINE_COMPLETION_EMPTY_BURST_WINDOW_MS,
  INLINE_COMPLETION_EMPTY_COOLDOWN_MS, INLINE_COMPLETION_EMPTY_GLOBAL_COOLDOWN_MS, INLINE_LONG_COMPLETION_DEBOUNCE_MS
} from './constants'
import { evaluateInlineCompletionCandidate } from './feedback'
import { shouldRequestInlineCompletion, shouldRequestLongInlineCompletion } from './policy'
import type { InlineCompletionFeedback, InlineCompletionRequestContext, InlineCompletionSuggestion } from './types'
import {
  clearInlineCompletion, clearInlineCompletionEffect, editActionMatches, feedbackFromInteraction,
  inlineCompletionMinRequestInterval, inlineCompletionRenderPlugin, inlineCompletionRequestSignature,
  inlineCompletionState, inlineEditReplacementAnchor, isInlineCompletionEmptyFeedback, setInlineCompletionEffect
} from './codemirror-widgets'

export { inlineCompletionMinRequestInterval, inlineCompletionRequestSignature, inlineEditReplacementAnchor, isInlineCompletionEmptyFeedback }

type InlineCompletionConfig = {
  debounceMs?: number; getDebounceMs?: () => number; getMinAcceptScore?: () => number
  getLongDebounceMs?: () => number; getLongMinAcceptScore?: () => number; isLongEnabled?: () => boolean
  isEnabled?: () => boolean; getFilePath?: () => string; language?: string; getModel?: () => string
  requestCompletion: (context: InlineCompletionRequestContext, mode: WriteInlineCompletionMode) => Promise<InlineCompletionSuggestion | null>
  onError?: (error: unknown) => void; onFeedback?: (feedback: InlineCompletionFeedback) => void
}

class InlineCompletionController {
  private sequence = 0
  private shortTimer: number | null = null
  private longTimer: number | null = null
  private readonly inFlightModes = new Set<WriteInlineCompletionMode>()
  private readonly pendingAfterInFlight = new Set<WriteInlineCompletionMode>()
  private readonly lastRequestStartedAt = new Map<WriteInlineCompletionMode, number>()
  private readonly emptyCooldowns = new Map<string, number>()
  private emptyEvents: number[] = []
  private globalEmptyCooldownUntil = 0

  constructor(private readonly view: EditorView, private readonly config: InlineCompletionConfig) { this.schedule(view.state) }

  update(u: { docChanged: boolean; selectionSet: boolean; focusChanged: boolean; state: EditorState }): void {
    if (u.docChanged || u.selectionSet || u.focusChanged) this.schedule(u.state)
  }

  private buildCtx(state: EditorState): InlineCompletionRequestContext {
    return buildInlineCompletionRequestContext(state, { filePath: this.config.getFilePath?.() || '', language: this.config.language || 'markdown' })
  }

  private schedule(state: EditorState): void {
    this.sequence += 1; this.clearTimers()
    const ctx = this.buildCtx(state)
    const reqShort = shouldRequestInlineCompletion(ctx, this.config.isEnabled)
    const reqLong = shouldRequestLongInlineCompletion(ctx, this.config.isEnabled, this.config.isLongEnabled)
    if (!reqShort && !reqLong) { clearInlineCompletion(this.view); return }
    const reqId = this.sequence
    if (reqShort) this.shortTimer = window.setTimeout(() => { this.shortTimer = null; void this.requestAndRender('short', reqId) }, this.config.getDebounceMs?.() ?? this.config.debounceMs ?? INLINE_COMPLETION_DEBOUNCE_MS)
    if (reqLong) this.longTimer = window.setTimeout(() => { this.longTimer = null; void this.requestAndRender('long', reqId) }, this.config.getLongDebounceMs?.() ?? INLINE_LONG_COMPLETION_DEBOUNCE_MS)
  }

  private async requestAndRender(mode: WriteInlineCompletionMode, requestId: number): Promise<void> {
    const latestState = this.view.state, ctx = this.buildCtx(latestState)
    const ok = mode === 'long' ? shouldRequestLongInlineCompletion(ctx, this.config.isEnabled, this.config.isLongEnabled) : shouldRequestInlineCompletion(ctx, this.config.isEnabled)
    if (!ok) { clearInlineCompletion(this.view); return }
    const sig = inlineCompletionRequestSignature(ctx, mode), now = Date.now()
    this.pruneEmptyCooldowns(now)
    if (now < this.globalEmptyCooldownUntil || now < (this.emptyCooldowns.get(sig) ?? 0)) { clearInlineCompletion(this.view); return }
    const waitMs = inlineCompletionMinRequestInterval(mode) - (now - (this.lastRequestStartedAt.get(mode) ?? 0))
    if (waitMs > 0) { window.setTimeout(() => { if (requestId === this.sequence) void this.requestAndRender(mode, requestId) }, waitMs); return }
    if (this.inFlightModes.has(mode)) { this.pendingAfterInFlight.add(mode); return }
    const suggestion = await this.fetchSuggestion(mode, ctx, now)
    if (requestId === this.sequence && this.view.state === latestState) this.applySuggestion(mode, ctx, sig, suggestion)
  }

  private async fetchSuggestion(mode: WriteInlineCompletionMode, ctx: InlineCompletionRequestContext, now: number): Promise<InlineCompletionSuggestion | null> {
    this.inFlightModes.add(mode); this.lastRequestStartedAt.set(mode, now)
    try { return await this.config.requestCompletion(ctx, mode).catch((e: unknown) => { this.config.onError?.(e); return null }) }
    finally { this.inFlightModes.delete(mode); if (this.pendingAfterInFlight.delete(mode)) this.schedule(this.view.state) }
  }

  private applySuggestion(mode: WriteInlineCompletionMode, ctx: InlineCompletionRequestContext, sig: string, suggestion: InlineCompletionSuggestion | null): void {
    const decision = evaluateInlineCompletionCandidate(ctx, suggestion, {
      minAcceptScore: mode === 'long' ? this.config.getLongMinAcceptScore?.() : this.config.getMinAcceptScore?.(),
      longMinAcceptScore: this.config.getLongMinAcceptScore?.(), mode
    })
    this.config.onFeedback?.(decision.feedback)
    if (!decision.accepted && isInlineCompletionEmptyFeedback(decision.feedback.reason)) this.recordEmptyResponse(sig, Date.now())
    if (!decision.accepted || (decision.action?.kind === 'long' && this.config.isLongEnabled?.() === false)) { clearInlineCompletion(this.view); return }
    this.view.dispatch({ effects: setInlineCompletionEffect.of({ text: decision.text, action: decision.action ?? { kind: 'short', text: decision.text }, anchor: ctx.head, feedback: decision.feedback }) })
  }

  private clearTimers(): void {
    if (this.shortTimer) window.clearTimeout(this.shortTimer)
    if (this.longTimer) window.clearTimeout(this.longTimer)
    this.shortTimer = null; this.longTimer = null
  }

  private pruneEmptyCooldowns(now: number): void {
    for (const [sig, until] of this.emptyCooldowns) if (until <= now) this.emptyCooldowns.delete(sig)
    const cutoff = now - INLINE_COMPLETION_EMPTY_BURST_WINDOW_MS
    this.emptyEvents = this.emptyEvents.filter((t) => t >= cutoff)
  }

  private recordEmptyResponse(sig: string, now: number): void {
    this.pruneEmptyCooldowns(now); this.emptyCooldowns.set(sig, now + INLINE_COMPLETION_EMPTY_COOLDOWN_MS); this.emptyEvents.push(now)
    if (this.emptyEvents.length >= INLINE_COMPLETION_EMPTY_BURST_LIMIT) { this.globalEmptyCooldownUntil = now + INLINE_COMPLETION_EMPTY_GLOBAL_COOLDOWN_MS; this.emptyEvents = [] }
  }

  destroy(): void { this.sequence += 1; this.clearTimers() }
}

function acceptInlineCompletionFactory(config: InlineCompletionConfig) {
  return (view: EditorView): boolean => {
    const c = view.state.field(inlineCompletionState), head = view.state.selection.main.head
    if (!c?.text || c.anchor !== head) return false
    if (c.action.kind === 'edit') {
      if (!editActionMatches(view.state, c.action)) { view.dispatch({ effects: clearInlineCompletionEffect.of(null) }); return false }
      view.dispatch({ changes: { from: c.action.from, to: c.action.to, insert: c.text }, selection: { anchor: c.action.from + c.text.length }, effects: clearInlineCompletionEffect.of(null) })
    } else {
      view.dispatch({ changes: { from: head, insert: c.text }, selection: { anchor: head + c.text.length }, effects: clearInlineCompletionEffect.of(null) })
    }
    config.onFeedback?.(feedbackFromInteraction('accept', c))
    return true
  }
}

function rejectInlineCompletionFactory(config: InlineCompletionConfig) {
  return (view: EditorView): boolean => {
    const c = view.state.field(inlineCompletionState)
    if (!c || c.anchor !== view.state.selection.main.head) return false
    view.dispatch({ effects: clearInlineCompletionEffect.of(null) })
    config.onFeedback?.(feedbackFromInteraction('dismiss', c))
    return true
  }
}

export function buildInlineCompletionExtension(config: InlineCompletionConfig): Extension {
  return [
    inlineCompletionState, inlineCompletionRenderPlugin,
    ViewPlugin.fromClass(class extends InlineCompletionController { constructor(view: EditorView) { super(view, config) } }),
    Prec.highest(keymap.of([{ key: 'Tab', run: acceptInlineCompletionFactory(config) }, { key: 'Escape', run: rejectInlineCompletionFactory(config) }]))
  ]
}
