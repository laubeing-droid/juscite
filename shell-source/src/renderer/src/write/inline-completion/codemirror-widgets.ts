import { StateEffect, StateField, type EditorState } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { InlineCompletionFeedback, InlineCompletionRequestContext } from './types'
import type { WriteInlineCompletionAction, WriteInlineCompletionMode } from '@shared/write-inline-completion'
import { INLINE_COMPLETION_MIN_REQUEST_INTERVAL_MS, INLINE_LONG_COMPLETION_MIN_REQUEST_INTERVAL_MS } from './constants'

export type InlineCompletionEntry = { text: string; action: WriteInlineCompletionAction; anchor: number; feedback: InlineCompletionFeedback }
export type InlineEditAction = Extract<WriteInlineCompletionAction, { kind: 'edit' }>

export const setInlineCompletionEffect = StateEffect.define<InlineCompletionEntry>()
export const clearInlineCompletionEffect = StateEffect.define<null>()

export const inlineCompletionState = StateField.define<InlineCompletionEntry | null>({
  create: () => null,
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setInlineCompletionEffect)) return eff.value
      if (eff.is(clearInlineCompletionEffect)) return null
    }
    return value
  }
})

const inlineEditOriginalMark = Decoration.mark({ class: 'cm-inline-edit-original' })

function clipSignaturePart(text = '', head = 120, tail = 120): string {
  const src = String(text || '').replace(/\r\n?/g, '\n')
  return src.length <= head + tail ? src : `${src.slice(0, head)}…${src.slice(src.length - tail)}`
}

export function inlineCompletionRequestSignature(context: InlineCompletionRequestContext, mode: WriteInlineCompletionMode): string {
  const editCandidate = context.editCandidate ? `${context.editCandidate.from}:${context.editCandidate.to}:${clipSignaturePart(context.editCandidate.original, 80, 80)}` : ''
  return [mode, context.filePath, context.head, context.docLength, clipSignaturePart(context.currentLinePrefix, 0, 160), clipSignaturePart(context.currentLineSuffix, 160, 0), clipSignaturePart(context.previousNonEmptyLineText, 0, 120), clipSignaturePart(context.nextLineText, 120, 0), editCandidate].join('\u001f')
}

export function inlineCompletionMinRequestInterval(mode: WriteInlineCompletionMode): number {
  return mode === 'long' ? INLINE_LONG_COMPLETION_MIN_REQUEST_INTERVAL_MS : INLINE_COMPLETION_MIN_REQUEST_INTERVAL_MS
}

export const isInlineCompletionEmptyFeedback = (reason = ''): boolean => reason === 'empty-candidate' || reason === 'blank-candidate'

export function editActionMatches(state: EditorState, action: WriteInlineCompletionAction): boolean {
  return action.kind === 'edit' && action.from >= 0 && action.to >= action.from && action.to <= state.doc.length && state.sliceDoc(action.from, action.to) === action.original
}

export function inlineEditReplacementAnchor(state: EditorState, action: InlineEditAction): { position: number; leading: boolean } {
  const multiline = state.doc.lineAt(action.from).number !== state.doc.lineAt(Math.max(action.from, action.to - 1)).number
  return multiline ? { position: action.from, leading: true } : { position: action.to, leading: false }
}

export function clearInlineCompletion(view: EditorView): void {
  if (view.state.field(inlineCompletionState)) view.dispatch({ effects: clearInlineCompletionEffect.of(null) })
}

export function feedbackFromInteraction(decision: 'accept' | 'dismiss', completion: { feedback: InlineCompletionFeedback } | null): InlineCompletionFeedback {
  return { phase: 'interaction', decision, reason: decision === 'accept' ? 'tab-applied' : 'escape-dismissed', score: completion?.feedback.score || 0, preview: completion?.feedback.preview || '', mode: completion?.feedback.mode }
}

class InlineCompletionWidget extends WidgetType {
  constructor(private readonly text: string) { super() }
  override eq(o: InlineCompletionWidget): boolean { return o.text === this.text }
  override toDOM(): HTMLElement { const s = document.createElement('span'); s.className = 'cm-inline-completion'; s.textContent = this.text; return s }
  override get lineBreaks(): number { return this.text.split('\n').length - 1 }
}

class InlineEditReplacementWidget extends WidgetType {
  constructor(private readonly text: string, private readonly leading = false) { super() }
  override eq(o: InlineEditReplacementWidget): boolean { return o.text === this.text && o.leading === this.leading }
  override toDOM(): HTMLElement {
    const s = document.createElement('span')
    s.className = this.leading ? 'cm-inline-completion cm-inline-edit-replacement cm-inline-edit-replacement-leading' : 'cm-inline-completion cm-inline-edit-replacement'
    const a = document.createElement('span'); a.className = 'cm-inline-edit-arrow'; a.textContent = '=>'
    const r = document.createElement('span'); r.className = 'cm-inline-edit-text'; r.textContent = this.text
    s.append(a, r); return s
  }
  override get lineBreaks(): number { return this.text.split('\n').length - 1 }
}

export const inlineCompletionRenderPlugin = ViewPlugin.fromClass(
  class {
    decorations = Decoration.none
    constructor(view: EditorView) { this.update({ state: view.state } as never) }
    update(u: { state: EditorState }): void {
      const c = u.state.field(inlineCompletionState)
      if (!c?.text || c.anchor !== u.state.selection.main.head || !u.state.selection.main.empty) { this.decorations = Decoration.none; return }
      if (c.action.kind === 'edit') {
        if (!editActionMatches(u.state, c.action)) { this.decorations = Decoration.none; return }
        const anchor = inlineEditReplacementAnchor(u.state, c.action)
        const rep = Decoration.widget({ widget: new InlineEditReplacementWidget(c.text, anchor.leading), side: anchor.leading ? -1 : 1 })
        this.decorations = Decoration.set([inlineEditOriginalMark.range(c.action.from, c.action.to), rep.range(anchor.position)], true)
        return
      }
      this.decorations = Decoration.set([Decoration.widget({ widget: new InlineCompletionWidget(c.text), side: 1 }).range(u.state.selection.main.head)], true)
    }
  },
  { decorations: (v) => v.decorations }
)
