import { Annotation, EditorSelection, EditorState, type Extension } from '@codemirror/state'
import { EditorView, type ViewUpdate } from '@codemirror/view'
import { buildInlineCompletionExtension, buildInlineCompletionPayload } from '../../write/inline-completion'
import { createWriteRecentEdit, type WriteRecentEdit } from '../../write/recent-edits'
import { buildWriteTemplateShortcutExpansion } from '../../write/template-shortcuts'
import { buildWriteCanonicalTermPropagationChanges, buildWriteTermPropagationChanges, type WriteTermReplacementSeed } from '../../write/term-propagation'
import { monoFontStack, proseSerifStack } from '../../lib/platform-fonts'

export type WriteSelectionAnchorRect = { left: number; right: number; top: number; bottom: number; width: number; height: number }
export type WriteSelectionRange = { from: number; to: number; startLine: number; startColumn: number; endLine: number; endColumn: number; text: string; charCount: number }
export type WriteEditorSelectionState = { text: string; ranges: WriteSelectionRange[]; charCount: number; anchorRect?: WriteSelectionAnchorRect }

export type WriteMarkdownEditorProps = {
  value: string; workspaceRoot?: string | null; filePath?: string | null; imageDirectory?: string | null
  appearance?: 'source' | 'live'; livePreviewEnabled?: boolean; readOnly?: boolean
  completionModel?: string; completionEnabled?: boolean; completionDebounceMs?: number; completionMinAcceptScore?: number
  completionLongEnabled?: boolean; completionLongDebounceMs?: number; completionLongMinAcceptScore?: number
  recentEdits?: WriteRecentEdit[]; onChange: (value: string) => void; onDocumentEdit?: (edits: WriteRecentEdit[]) => void
  onSelectionChange?: (selection: WriteEditorSelectionState) => void; onSaveShortcut?: () => void
  onImagePasteSaved?: () => void; onImagePasteError?: (message: string) => void
}

export const externalValueSyncAnnotation = Annotation.define<boolean>()
const termPropagationAnnotation = Annotation.define<boolean>()
const RECENT_EDIT_CONTEXT_CHARS = 160

function clampOffset(state: EditorState, offset = 0): number {
  const value = Number(offset)
  return Number.isFinite(value) ? Math.max(0, Math.min(state.doc.length, Math.floor(value))) : 0
}

function positionForOffset(state: EditorState, offset: number): { line: number; column: number } {
  const pt = clampOffset(state, offset), line = state.doc.lineAt(pt)
  return { line: line.number, column: pt - line.from + 1 }
}

function selectionAnchorRect(view: EditorView, ranges: WriteSelectionRange[]): WriteSelectionAnchorRect | undefined {
  const rects: Array<{ left: number; right: number; top: number; bottom: number }> = []
  for (const r of ranges) {
    const start = view.coordsAtPos(r.from, 1), end = view.coordsAtPos(r.to, -1) ?? view.coordsAtPos(Math.max(r.from, r.to - 1), 1)
    if (start) rects.push(start)
    if (end) rects.push(end)
  }
  if (!rects.length) return undefined
  const left = Math.min(...rects.map((r) => r.left)), right = Math.max(...rects.map((r) => r.right))
  const top = Math.min(...rects.map((r) => r.top)), bottom = Math.max(...rects.map((r) => r.bottom))
  return [left, right, top, bottom].every(Number.isFinite) ? { left, right, top, bottom, width: right - left, height: bottom - top } : undefined
}

export function selectionState(view: EditorView): WriteEditorSelectionState {
  const ranges = view.state.selection.ranges.flatMap((range): WriteSelectionRange[] => {
    if (range.empty) return []
    const from = clampOffset(view.state, range.from), to = clampOffset(view.state, range.to)
    const start = positionForOffset(view.state, from), end = positionForOffset(view.state, Math.max(from, to - 1))
    return [{ from, to, startLine: start.line, startColumn: start.column, endLine: end.line, endColumn: end.column, text: view.state.sliceDoc(from, to), charCount: Math.max(0, to - from) }]
  })
  return { text: ranges.map((r) => r.text).join('\n\n'), ranges, charCount: ranges.reduce((sum, r) => sum + r.charCount, 0), anchorRect: selectionAnchorRect(view, ranges) }
}

export function buildEditorTheme(appearance: 'source' | 'live'): Extension {
  const src = appearance === 'source'
  return EditorView.theme({
    '&': { height: '100%', minWidth: '0', minHeight: '0', color: 'var(--ds-text)', backgroundColor: 'transparent', fontFamily: src ? monoFontStack() : proseSerifStack(), fontSize: src ? '14px' : '15px' },
    '.cm-scroller': { overflow: 'auto', lineHeight: src ? '1.75' : '1.85', backgroundColor: 'transparent' },
    '.cm-content': { minHeight: '100%', padding: '26px 24px 56px', caretColor: 'var(--ds-text)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ds-text)' },
    '.cm-selectionBackground': { backgroundColor: 'var(--write-selection-bg, var(--ds-selection))' },
    '.cm-content::selection, .cm-content *::selection': { backgroundColor: 'var(--write-selection-bg, var(--ds-selection))', color: 'var(--write-selection-text, inherit)' },
    '.cm-gutters': { display: 'none' },
    '.cm-activeLine': { backgroundColor: 'rgba(0, 0, 0, 0.025)' },
    '[data-theme="dark"] & .cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.04)' }
  })
}

export function buildInteractionExtensions(readOnly: boolean, appearance: 'source' | 'live'): Extension[] {
  return [
    EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({ spellcheck: readOnly ? 'false' : 'true', autocorrect: readOnly ? 'off' : 'on', autocapitalize: readOnly ? 'off' : 'sentences', 'data-write-editor-mode': appearance })
  ]
}

export function expandWriteTemplateShortcut(view: EditorView): boolean {
  const sel = view.state.selection.main
  if (!sel.empty) return false
  const exp = buildWriteTemplateShortcutExpansion({ text: view.state.doc.toString(), cursor: sel.head })
  if (!exp) return false
  view.dispatch({ changes: { from: exp.from, to: exp.to, insert: exp.insert }, selection: EditorSelection.cursor(exp.from + exp.insert.length), scrollIntoView: true })
  return true
}

export function buildWriteInlineCompletionExt(propsRef: React.MutableRefObject<WriteMarkdownEditorProps>): Extension {
  return buildInlineCompletionExtension({
    getDebounceMs: () => propsRef.current.completionDebounceMs ?? 600,
    getMinAcceptScore: () => propsRef.current.completionMinAcceptScore ?? 0.5,
    getLongDebounceMs: () => propsRef.current.completionLongDebounceMs ?? 1500,
    getLongMinAcceptScore: () => propsRef.current.completionLongMinAcceptScore ?? 0.5,
    isLongEnabled: () => Boolean(propsRef.current.completionLongEnabled),
    isEnabled: () => Boolean(propsRef.current.completionEnabled) && !propsRef.current.readOnly,
    getFilePath: () => propsRef.current.filePath ?? '',
    language: 'markdown',
    getModel: () => propsRef.current.completionModel ?? '',
    requestCompletion: async (context, mode) => {
      if (typeof window.dsGui?.requestWriteInlineCompletion !== 'function') return null
      const res = await window.dsGui.requestWriteInlineCompletion(buildInlineCompletionPayload(context, {
        model: propsRef.current.completionModel ?? '', workspaceRoot: propsRef.current.workspaceRoot ?? '', mode, recentEdits: propsRef.current.recentEdits ?? []
      }))
      if (!res.ok) return null
      if (res.action?.kind === 'edit') return { text: res.action.replacement, action: res.action, mode }
      const text = res.action ? res.action.text : res.completion
      return text ? { text, action: res.action, mode } : null
    }
  })
}

export function handleWriteEditorPaste(event: ClipboardEvent, view: EditorView, propsRef: React.MutableRefObject<WriteMarkdownEditorProps>): boolean {
  const p = propsRef.current
  if (p.readOnly || !Array.from(event.clipboardData?.items ?? []).some((it) => it.kind === 'file' && it.type.startsWith('image/'))) return false
  const ws = (p.workspaceRoot ?? '').trim(), fp = (p.filePath ?? '').trim()
  if (!ws || !fp) { p.onImagePasteError?.('Open a workspace file before pasting an image.'); event.preventDefault(); return true }
  if (typeof window.dsGui?.saveWorkspaceClipboardImage !== 'function') return false
  event.preventDefault()
  const imgDir = (p.imageDirectory ?? '').trim()
  void window.dsGui.saveWorkspaceClipboardImage({ workspaceRoot: ws, currentFilePath: fp, ...(imgDir ? { imageDirectory: imgDir } : {}) }).then((res) => {
    if (!res.ok) { propsRef.current.onImagePasteError?.(res.message); return }
    const sel = view.state.selection.main
    const before = sel.from > 0 ? view.state.sliceDoc(sel.from - 1, sel.from) : '', after = sel.to < view.state.doc.length ? view.state.sliceDoc(sel.to, sel.to + 1) : ''
    const insert = `${sel.from > 0 && before !== '\n' ? '\n' : ''}![Pasted image](${res.markdownPath})${after && after !== '\n' ? '\n' : ''}\n`
    view.focus()
    view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: EditorSelection.cursor(sel.from + insert.length), scrollIntoView: true })
    propsRef.current.onImagePasteSaved?.()
  }).catch((e) => propsRef.current.onImagePasteError?.(e instanceof Error ? e.message : String(e)))
  return true
}

export function handleWriteEditorUpdate(update: ViewUpdate, propsRef: React.MutableRefObject<WriteMarkdownEditorProps>): void {
  const extSync = update.transactions.some((tr) => tr.annotation(externalValueSyncAnnotation))
  const termSync = update.transactions.some((tr) => tr.annotation(termPropagationAnnotation))
  const p = propsRef.current
  if (update.docChanged && !extSync) {
    const path = (p.filePath ?? '').trim()
    if (path) {
      const edits: WriteRecentEdit[] = [], ts = Date.now()
      update.changes.iterChanges((fA, tA, _fB, tB, ins) => {
        const e = createWriteRecentEdit({
          source: 'user', timestamp: ts, filePath: path, from: fA, to: tA, deletedText: update.startState.sliceDoc(fA, tA), insertedText: ins.toString(),
          beforeContext: update.startState.sliceDoc(Math.max(0, fA - RECENT_EDIT_CONTEXT_CHARS), fA),
          afterContext: update.state.sliceDoc(tB, Math.min(update.state.doc.length, tB + RECENT_EDIT_CONTEXT_CHARS))
        })
        if (e) edits.push(e)
      })
      if (edits.length) p.onDocumentEdit?.(edits)
    }
    p.onChange(update.state.doc.toString())
  }
  if (update.docChanged || update.selectionSet) p.onSelectionChange?.(selectionState(update.view))
  if (!update.docChanged || extSync || termSync) return
  const seeds: WriteTermReplacementSeed[] = []
  update.changes.iterChanges((fA, tA, fB, tB, ins) => { seeds.push({ from: fB, to: tB, deletedText: update.startState.sliceDoc(fA, tA), insertedText: ins.toString() }) })
  if (seeds.length !== 1 || !seeds[0].deletedText || !seeds[0].insertedText) return
  const content = update.state.doc.toString(), seen = new Set<string>()
  const changes = [...buildWriteTermPropagationChanges(content, seeds[0]), ...buildWriteCanonicalTermPropagationChanges(content, seeds[0])].filter((c) => {
    const k = `${c.from}:${c.to}`; if (seen.has(k)) return false; seen.add(k); return true
  })
  if (changes.length) update.view.dispatch({ changes, annotations: termPropagationAnnotation.of(true) })
}
