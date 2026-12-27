import { EditorSelection, type EditorState } from '@codemirror/state'
import { EditorView, WidgetType } from '@codemirror/view'
export {
  CodeBlockToolbarWidget, CodeBlockWidget, closingFencePattern, openingFence, parseFencedCodeBlock,
  type BlockRange, type CodeBlockRange, type ParsedCodeBlock
} from './markdown-live-code-widgets'

export type ParsedTable = { headers: string[]; rows: string[][] }

const clampOffset = (state: EditorState, offset: number): number =>
  Number.isFinite(offset) ? Math.max(0, Math.min(state.doc.length, Math.floor(offset))) : 0

function focusSourceAt(view: EditorView, offset: number): void {
  view.focus()
  view.dispatch({ selection: EditorSelection.cursor(clampOffset(view.state, offset)), scrollIntoView: true })
}

function preventEditorMouseHandling(event: MouseEvent): void { event.preventDefault(); event.stopPropagation() }

function tableCellContentBounds(lineText: string, cellIndex: number): { from: number; to: number } | null {
  const pipes: number[] = []
  for (let i = 0; i < lineText.length; i += 1) if (lineText[i] === '|') pipes.push(i)
  if (cellIndex < 0 || pipes.length < cellIndex + 2) return null
  let from = pipes[cellIndex] + 1, to = pipes[cellIndex + 1]
  while (from < to && /\s/.test(lineText[from] ?? '')) from += 1
  while (to > from && /\s/.test(lineText[to - 1] ?? '')) to -= 1
  return { from, to }
}

function proportionalOffsetFromRect(bounds: { from: number; to: number }, rect: DOMRect, clientX: number): number {
  if (bounds.to <= bounds.from || rect.width <= 0) return bounds.from
  return bounds.from + Math.round((bounds.to - bounds.from) * Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)))
}

export class HrWidget extends WidgetType {
  constructor(private from: number) { super() }
  eq(o: HrWidget): boolean { return o.from === this.from }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div'); el.className = 'cm-write-md-hr'; el.title = 'Click to edit divider'
    el.addEventListener('mousedown', (e) => { if (e.button === 0) { preventEditorMouseHandling(e); focusSourceAt(view, this.from) } })
    return el
  }
}

export class ListBulletWidget extends WidgetType {
  constructor(private from: number, private to: number) { super() }
  eq(o: ListBulletWidget): boolean { return o.from === this.from && o.to === this.to }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span'); el.className = 'cm-write-md-list-bullet'; el.title = 'Click to edit list marker'
    el.addEventListener('mousedown', (e) => { if (e.button === 0) { preventEditorMouseHandling(e); focusSourceAt(view, this.to) } })
    return el
  }
}

export class TaskCheckboxWidget extends WidgetType {
  constructor(private checked: boolean, private from: number, private to: number) { super() }
  eq(o: TaskCheckboxWidget): boolean { return o.checked === this.checked && o.from === this.from && o.to === this.to }
  toDOM(view: EditorView): HTMLElement {
    const label = document.createElement('label'); label.className = 'cm-write-md-task'
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = this.checked; cb.tabIndex = -1
    cb.addEventListener('mousedown', (e) => {
      preventEditorMouseHandling(e)
      const insert = this.checked ? '[ ]' : '[x]'
      view.focus(); view.dispatch({ changes: { from: this.from, to: this.to, insert }, selection: EditorSelection.cursor(this.from + insert.length) })
    })
    label.appendChild(cb); return label
  }
}

export class ImageWidget extends WidgetType {
  constructor(private src: string, private alt: string, private from: number, private localPath?: string) { super() }
  eq(o: ImageWidget): boolean { return o.src === this.src && o.alt === this.alt && o.from === this.from && o.localPath === this.localPath }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span'); wrap.className = 'cm-write-md-image-wrap'; wrap.title = 'Click to edit image markdown'
    wrap.addEventListener('mousedown', (e) => { if (e.button === 0) { preventEditorMouseHandling(e); focusSourceAt(view, this.from) } })
    const img = document.createElement('img'); img.className = 'cm-write-md-image'; img.src = this.src; img.alt = this.alt; img.loading = 'lazy'
    wrap.appendChild(img)
    if (this.localPath && typeof window.dsGui?.readWorkspaceImage === 'function') {
      void window.dsGui.readWorkspaceImage({ path: this.localPath }).then((r) => { if (r.ok) img.src = r.dataUrl }).catch(() => undefined)
    }
    return wrap
  }
}

export class TableWidget extends WidgetType {
  constructor(private table: ParsedTable, private from: number, private to: number) { super() }
  eq(o: TableWidget): boolean { return o.from === this.from && o.to === this.to && JSON.stringify(o.table) === JSON.stringify(this.table) }

  private sourceOffsetFromClick(view: EditorView, event: MouseEvent, table: HTMLTableElement): number {
    const startLine = view.state.doc.lineAt(this.from), endLine = view.state.doc.lineAt(Math.max(this.from, this.to - 1))
    const target = event.target instanceof Element ? event.target : null, row = target?.closest('tr') ?? null
    const rowIdx = row ? Array.from(table.querySelectorAll('tr')).indexOf(row) : -1
    const srcLine = view.state.doc.line(rowIdx <= 0 ? startLine.number : Math.min(endLine.number, startLine.number + rowIdx + 1))
    const cell = target?.closest('th,td') ?? null
    if (!(cell instanceof HTMLElement)) return srcLine.from
    const bounds = tableCellContentBounds(srcLine.text, row ? Array.from(row.querySelectorAll('th,td')).indexOf(cell) : -1)
    return bounds ? srcLine.from + proportionalOffsetFromRect(bounds, cell.getBoundingClientRect(), event.clientX) : srcLine.from
  }

  toDOM(view: EditorView): HTMLElement {
    const table = document.createElement('table'); table.className = 'cm-write-md-table'; table.title = 'Click to edit table markdown'
    const thead = document.createElement('thead'), hr = document.createElement('tr')
    for (const h of this.table.headers) { const c = document.createElement('th'); c.textContent = h; hr.appendChild(c) }
    thead.appendChild(hr); table.appendChild(thead)
    const tbody = document.createElement('tbody')
    for (const r of this.table.rows) {
      const tr = document.createElement('tr')
      for (const cellText of r) { const c = document.createElement('td'); c.textContent = cellText; tr.appendChild(c) }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    table.addEventListener('mousedown', (e) => { if (e.button === 0) { preventEditorMouseHandling(e); focusSourceAt(view, this.sourceOffsetFromClick(view, e, table)) } })
    return table
  }
}
