import type { EditorState } from '@codemirror/state'
import { Decoration, type EditorView } from '@codemirror/view'
import { resolveWriteMarkdownResource, resolveWriteMarkdownResourcePath } from '../components/write/WriteMarkdownPreview'
import {
  CodeBlockToolbarWidget, closingFencePattern, openingFence, parseFencedCodeBlock,
  type CodeBlockRange, type ParsedTable
} from './markdown-live-widgets'

export type DecorationRange = { from: number; to: number; deco: Decoration }
export type BlockRange = { from: number; to: number }

const codeBlockLineDeco = Decoration.line({ class: 'cm-write-md-codeblock-line' })

export function collectActiveLinesFromState(state: EditorState): Set<number> {
  const active = new Set<number>()
  for (const r of state.selection.ranges) {
    for (let l = state.doc.lineAt(r.from).number, end = state.doc.lineAt(r.to).number; l <= end; l += 1) active.add(l)
  }
  return active
}

export function collectRevealLinesFromState(state: EditorState, hasFocus: boolean): Set<number> {
  return !hasFocus || state.selection.ranges.some((r) => !r.empty) ? new Set() : collectActiveLinesFromState(state)
}

export function rangeTouchesActiveLine(state: EditorState, from: number, to: number, activeLines: Set<number>): boolean {
  for (let l = state.doc.lineAt(from).number, end = state.doc.lineAt(Math.max(from, to - 1)).number; l <= end; l += 1) {
    if (activeLines.has(l)) return true
  }
  return false
}

export function markdownImageFromSource(source: string, filePath?: string | null): { src: string; alt: string; localPath?: string } | null {
  const m = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)$/.exec(source.trim())
  if (!m) return null
  const src = resolveWriteMarkdownResource(m[2], filePath)
  if (!src) return null
  const localPath = resolveWriteMarkdownResourcePath(m[2], filePath)
  return { alt: m[1] || '', src, ...(localPath ? { localPath } : {}) }
}

const splitTableLine = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
const looksLikeTableRow = (line: string): boolean => { const t = line.trim(); return t.startsWith('|') && t.endsWith('|') && splitTableLine(t).length >= 2 }
const looksLikeTableDelimiter = (line: string, cells: number): boolean => { const d = splitTableLine(line); return d.length === cells && d.every((c) => /^:?-{3,}:?$/.test(c)) }

export function parseMarkdownTable(source: string): ParsedTable | null {
  const lines = source.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length < 2) return null
  const headers = splitTableLine(lines[0]), delimiter = splitTableLine(lines[1])
  if (!headers.length || delimiter.length !== headers.length || !delimiter.every((c) => /^:?-{3,}:?$/.test(c))) return null
  return {
    headers,
    rows: lines.slice(2).map((l) => { const c = splitTableLine(l); while (c.length < headers.length) c.push(''); return c.slice(0, headers.length) })
  }
}

export function collectMarkdownTableRangesFromState(state: EditorState, from: number, to: number, activeLines: Set<number>): Array<BlockRange & { table: ParsedTable }> {
  const tables: Array<BlockRange & { table: ParsedTable }> = []
  let line = state.doc.lineAt(from)
  const endLine = state.doc.lineAt(to).number
  while (line.number < endLine) {
    if (!looksLikeTableRow(line.text)) { if (line.to >= to) break; line = state.doc.line(line.number + 1); continue }
    const delim = state.doc.line(line.number + 1)
    if (!looksLikeTableDelimiter(delim.text, splitTableLine(line.text).length)) { if (line.to >= to) break; line = state.doc.line(line.number + 1); continue }
    let last = delim, nextNum = delim.number + 1
    while (nextNum <= state.doc.lines && looksLikeTableRow(state.doc.line(nextNum).text)) { last = state.doc.line(nextNum); nextNum += 1 }
    if (!rangeTouchesActiveLine(state, line.from, last.to, activeLines)) {
      const table = parseMarkdownTable(state.doc.sliceString(line.from, last.to))
      if (table) tables.push({ from: line.from, to: last.to, table })
    }
    if (last.number >= endLine || last.to >= to) break
    line = state.doc.line(last.number + 1)
  }
  return tables
}

export function collectMarkdownCodeBlockRangesFromState(state: EditorState, from: number, to: number, _activeLines: Set<number>): CodeBlockRange[] {
  const blocks: CodeBlockRange[] = []
  let line = state.doc.line(1)
  const rFrom = Math.max(0, from), rTo = Math.max(rFrom, to)
  while (line.number <= state.doc.lines) {
    const fence = openingFence(line.text)
    if (!fence) { if (line.number >= state.doc.lines) break; line = state.doc.line(line.number + 1); continue }
    const closeRe = closingFencePattern(fence.marker)
    let last = line, nextNum = line.number + 1
    while (nextNum <= state.doc.lines) { last = state.doc.line(nextNum); if (closeRe.test(last.text)) break; nextNum += 1 }
    if (last.to >= rFrom && line.from <= rTo) blocks.push({ from: line.from, to: last.to, block: parseFencedCodeBlock(state.doc.sliceString(line.from, last.to)) })
    if (last.number >= state.doc.lines) break
    line = state.doc.line(last.number + 1)
  }
  return blocks
}

export function addFencedCodeLineDecorations(view: EditorView, block: CodeBlockRange, activeLines: Set<number>, ranges: DecorationRange[]): void {
  const start = view.state.doc.lineAt(block.from), end = view.state.doc.lineAt(Math.max(block.from, block.to - 1))
  let active = false
  for (let n = start.number; n <= end.number; n += 1) if (activeLines.has(n)) { active = true; break }
  if (!active) return
  for (let n = start.number; n <= end.number; n += 1) { const l = view.state.doc.line(n); ranges.push({ from: l.from, to: l.from, deco: codeBlockLineDeco }) }
  if (start.from < start.to) ranges.push({ from: start.from, to: start.to, deco: Decoration.replace({ widget: new CodeBlockToolbarWidget(block.block) }) })
  if (end.number !== start.number && end.from < end.to) ranges.push({ from: end.from, to: end.to, deco: Decoration.replace({}) })
}
