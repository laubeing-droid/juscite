import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { Facet, StateField, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { CodeBlockWidget, HrWidget, ImageWidget, ListBulletWidget, TableWidget, TaskCheckboxWidget } from './markdown-live-widgets'
import { monoFontStack } from '../lib/platform-fonts'
import {
  addFencedCodeLineDecorations, collectActiveLinesFromState, collectMarkdownCodeBlockRangesFromState,
  collectMarkdownTableRangesFromState, collectRevealLinesFromState, markdownImageFromSource,
  parseMarkdownTable, rangeTouchesActiveLine, type BlockRange, type DecorationRange
} from './markdown-live-ranges'

type MarkdownImageContext = { filePath?: string | null }
const CONCEAL_MARKS = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'StrikethroughMark', 'LinkMark', 'URL', 'QuoteMark'])
const markdownImageContextFacet = Facet.define<MarkdownImageContext, MarkdownImageContext>({ combine: (v) => v[0] ?? {} })

const hideMark = Decoration.mark({ class: 'cm-write-md-hidden-mark' })
const centerLineDeco = Decoration.line({ class: 'cm-write-md-center-line' })
const blockquoteLineDeco = Decoration.line({ class: 'cm-write-md-blockquote-line' })
const autolinkDeco = Decoration.mark({ class: 'cm-write-md-link-text' })
const markDeco = Decoration.mark({ class: 'cm-write-md-mark' })

const writeMarkdownHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.95em', fontWeight: '700', letterSpacing: '-0.035em' },
  { tag: tags.heading2, fontSize: '1.45em', fontWeight: '650', letterSpacing: '-0.025em' },
  { tag: tags.heading3, fontSize: '1.18em', fontWeight: '650' },
  { tag: tags.heading4, fontSize: '1.05em', fontWeight: '650' },
  { tag: tags.heading5, fontSize: '1em', fontWeight: '650' },
  { tag: tags.heading6, fontSize: '0.96em', fontWeight: '650', color: 'var(--ds-text-muted)' },
  { tag: tags.processingInstruction, color: 'var(--ds-text-faint)', opacity: '0.58' },
  { tag: tags.strong, fontWeight: '700' }, { tag: tags.emphasis, fontStyle: 'italic' }, { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.monospace, fontFamily: monoFontStack(), fontSize: '0.9em', backgroundColor: 'color-mix(in srgb, var(--ds-text) 6%, transparent)', borderRadius: '5px' },
  { tag: tags.link, color: 'var(--ds-accent)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--ds-text-faint)', fontSize: '0.86em' },
  { tag: tags.quote, color: 'var(--ds-text-muted)', fontStyle: 'italic' }, { tag: tags.meta, color: 'var(--ds-text-faint)' }
])

const writeMarkdownLiveTheme = EditorView.theme({
  '&.cm-write-live-preview .cm-activeLine': { backgroundColor: 'transparent' },
  '&.cm-write-live-preview .cm-line': { paddingTop: '0.18rem', paddingBottom: '0.18rem' },
  '&.cm-write-live-preview .cm-write-md-center-line': { textAlign: 'center' },
  '&.cm-write-live-preview .cm-write-md-blockquote-line': { borderLeft: '3px solid color-mix(in srgb, var(--ds-accent) 42%, transparent)', color: 'var(--ds-text-muted)', paddingLeft: '0.9rem' },
  '&.cm-write-live-preview .cm-write-md-link-text': { color: 'var(--ds-accent)', textDecoration: 'underline', textUnderlineOffset: '3px' },
  '&.cm-write-live-preview .cm-write-md-mark': { borderRadius: '4px', backgroundColor: 'color-mix(in srgb, #f7d154 48%, transparent)', padding: '0 2px' }
})

export const markdownLivePreviewTestInternals = { collectMarkdownCodeBlockRangesFromState, collectRevealLinesFromState }

const isInsideBlocks = (from: number, to: number, blocks: BlockRange[]): boolean => blocks.some((b) => from >= b.from && to <= b.to)
const buildDecorationSet = (ranges: DecorationRange[]): DecorationSet =>
  Decoration.set(ranges.filter((r) => r.to >= r.from).map((r) => r.deco.range(r.from, r.to)), true)

function buildMarkdownBlockDecorations(state: EditorState): DecorationSet {
  const activeLines = collectActiveLinesFromState(state), ranges: DecorationRange[] = [], rendered: BlockRange[] = []
  for (const cr of collectMarkdownCodeBlockRangesFromState(state, 0, state.doc.length, activeLines)) {
    if (rangeTouchesActiveLine(state, cr.from, cr.to, activeLines)) continue
    rendered.push({ from: cr.from, to: cr.to })
    ranges.push({ from: cr.from, to: cr.to, deco: Decoration.replace({ widget: new CodeBlockWidget(cr.block, cr.from, cr.to), block: true }) })
  }
  for (const tr of collectMarkdownTableRangesFromState(state, 0, state.doc.length, activeLines)) {
    if (!isInsideBlocks(tr.from, tr.to, rendered)) ranges.push({ from: tr.from, to: tr.to, deco: Decoration.replace({ widget: new TableWidget(tr.table, tr.from, tr.to), block: true }) })
  }
  return buildDecorationSet(ranges)
}

const markdownBlockPreviewField = StateField.define<DecorationSet>({
  create: buildMarkdownBlockDecorations,
  update: (deco, tr) => (tr.docChanged || tr.selection ? buildMarkdownBlockDecorations(tr.state) : deco),
  provide: (field) => EditorView.decorations.from(field)
})

function decorateInactiveInlineNode(view: EditorView, name: string, from: number, to: number, lineTo: number, activeLines: Set<number>, filePath: string | null | undefined, ranges: DecorationRange[]): boolean | void {
  if (name === 'Image') {
    const parsed = markdownImageFromSource(view.state.doc.sliceString(from, to), filePath)
    if (!parsed) return
    ranges.push({ from, to, deco: Decoration.replace({ widget: new ImageWidget(parsed.src, parsed.alt, from, parsed.localPath) }) })
    return false
  }
  if (name === 'Table') {
    if (rangeTouchesActiveLine(view.state, from, to, activeLines) || parseMarkdownTable(view.state.doc.sliceString(from, to))) return false
    return
  }
  if (name === 'Autolink') {
    const src = view.state.doc.sliceString(from, to)
    if (src.startsWith('<') && src.endsWith('>')) {
      ranges.push({ from, to: from + 1, deco: hideMark }, { from: from + 1, to: to - 1, deco: autolinkDeco }, { from: to - 1, to, deco: hideMark })
      return false
    }
    return
  }
  if (name === 'ListMark') {
    const mark = view.state.doc.sliceString(from, to)
    if (mark !== '-' && mark !== '*' && mark !== '+') return
    const hideTo = to + (view.state.doc.sliceString(to, to + 1) === ' ' ? 1 : 0)
    const rest = view.state.doc.sliceString(to, Math.min(to + 5, lineTo))
    ranges.push({ from, to: hideTo, deco: /^ ?\[[ xX]\]/.test(rest) ? hideMark : Decoration.replace({ widget: new ListBulletWidget(from, hideTo) }) })
    return
  }
  if (name === 'Mark') { ranges.push({ from, to, deco: markDeco }); return }
  if (CONCEAL_MARKS.has(name)) {
    const hideTo = to + (name === 'HeaderMark' && view.state.doc.sliceString(to, to + 1) === ' ' ? 1 : 0)
    ranges.push({ from, to: hideTo, deco: hideMark })
  }
}

function buildMarkdownDecorations(view: EditorView): DecorationSet {
  const activeLines = collectRevealLinesFromState(view.state, view.hasFocus)
  const filePath = view.state.facet(markdownImageContextFacet).filePath
  const ranges: DecorationRange[] = [], rendered: BlockRange[] = []
  for (const { from, to } of view.visibleRanges) {
    for (const cr of collectMarkdownCodeBlockRangesFromState(view.state, from, to, activeLines)) {
      rendered.push({ from: cr.from, to: cr.to }); addFencedCodeLineDecorations(view, cr, activeLines, ranges)
    }
    for (const tr of collectMarkdownTableRangesFromState(view.state, from, to, activeLines)) rendered.push({ from: tr.from, to: tr.to })
  }
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from, to,
      enter(node) {
        if (node.name !== 'Document' && isInsideBlocks(node.from, node.to, rendered)) return false
        const line = view.state.doc.lineAt(node.from), isActive = activeLines.has(line.number)
        if (node.name === 'FencedCode' || node.name === 'CodeBlock') return false
        if (node.name === 'ATXHeading1') ranges.push({ from: line.from, to: line.from, deco: centerLineDeco })
        else if (node.name === 'Blockquote') ranges.push({ from: line.from, to: line.from, deco: blockquoteLineDeco })
        else if (node.name === 'HorizontalRule') {
          if (!isActive) ranges.push({ from: node.from, to: node.to, deco: Decoration.replace({ widget: new HrWidget(node.from) }) }, { from: line.from, to: line.from, deco: centerLineDeco })
          return false
        } else if (node.name === 'TaskMarker') {
          if (!isActive) ranges.push({ from: node.from, to: node.to, deco: Decoration.replace({ widget: new TaskCheckboxWidget(/\[[xX]\]/.test(view.state.doc.sliceString(node.from, node.to)), node.from, node.to) }) })
          return false
        }
        if (isActive) return
        return decorateInactiveInlineNode(view, node.name, node.from, node.to, line.to, activeLines, filePath, ranges)
      }
    })
  }
  return buildDecorationSet(ranges)
}

const markdownLivePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = buildMarkdownDecorations(view) }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.selectionSet || u.focusChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = buildMarkdownDecorations(u.view)
      }
    }
  },
  { decorations: (p) => p.decorations }
)

export function writeMarkdownLivePreviewExtensions(filePath?: string | null): Extension[] {
  return [EditorView.editorAttributes.of({ class: 'cm-write-live-preview' }), markdownImageContextFacet.of({ filePath }), syntaxHighlighting(writeMarkdownHighlight), writeMarkdownLiveTheme, markdownBlockPreviewField, markdownLivePreviewPlugin]
}
