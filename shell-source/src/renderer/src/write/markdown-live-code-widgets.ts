import { EditorSelection } from '@codemirror/state'
import { EditorView, WidgetType } from '@codemirror/view'
import { highlightCodeHtml, renderFallbackCodeHtml } from '../lib/code-highlighting'
import { COPY_RESET_MS } from '../lib/ui-constants'

export type BlockRange = { from: number; to: number }
export type ParsedCodeBlock = { code: string; language: string }
export type CodeBlockRange = BlockRange & { block: ParsedCodeBlock }

const escapeRegExp = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function parseFencedCodeBlock(source: string): ParsedCodeBlock {
  const normalized = source.replace(/\r\n?/g, '\n'), lines = normalized.split('\n')
  const match = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(lines[0] ?? '')
  if (!match) return { code: normalized, language: '' }
  const fence = match[2], language = match[3].trim().split(/\s+/)[0] ?? '', body = lines.slice(1)
  if (body.length > 0 && new RegExp(`^\\s*${escapeRegExp(fence[0])}{${fence.length},}\\s*$`).test(body[body.length - 1] ?? '')) body.pop()
  return { code: body.join('\n'), language }
}

export function openingFence(line: string): { marker: string; language: string } | null {
  const m = /^(?: {0,3})(`{3,}|~{3,})(.*)$/.exec(line)
  return m ? { marker: m[1], language: m[2].trim().split(/\s+/)[0] ?? '' } : null
}

export function closingFencePattern(marker: string): RegExp {
  return new RegExp(`^(?: {0,3})${escapeRegExp(marker[0])}{${marker.length},}\\s*$`)
}

function fallbackCopyText(text: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = text; ta.setAttribute('readonly', 'true'); ta.style.cssText = 'position:fixed;left:-9999px;top:0'
  document.body.appendChild(ta); ta.focus(); ta.select()
  const ok = document.execCommand('copy'); document.body.removeChild(ta)
  return ok
}

function wireCopyButton(button: HTMLButtonElement, code: string): void {
  const setButtonState = (copied: string, failed: string, text: string, title: string): void => {
    button.dataset.copied = copied; button.dataset.copyFailed = failed
    button.textContent = text; button.title = title; button.setAttribute('aria-label', title)
  }
  const reset = (): void => setButtonState('false', 'false', 'copy', 'Copy code')
  const markCopied = (): void => { setButtonState('true', 'false', 'copied', 'Copied'); window.setTimeout(reset, COPY_RESET_MS) }
  const markFailed = (): void => { setButtonState('false', 'true', 'failed', 'Copy failed'); window.setTimeout(reset, COPY_RESET_MS) }
  button.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation() })
  button.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation()
    if (navigator?.clipboard?.writeText) {
      void navigator.clipboard.writeText(code).then(markCopied).catch(() => { if (fallbackCopyText(code)) markCopied(); else markFailed() })
      return
    }
    if (fallbackCopyText(code)) markCopied(); else markFailed()
  })
}

export class CodeBlockWidget extends WidgetType {
  constructor(private block: ParsedCodeBlock, private from: number, private to: number) { super() }
  eq(o: CodeBlockWidget): boolean { return o.block.code === this.block.code && o.block.language === this.block.language && o.from === this.from && o.to === this.to }

  private lineIndexFromClick(event: MouseEvent, html: HTMLElement): number {
    const lines = Array.from(html.querySelectorAll<HTMLElement>('.line'))
    if (!lines.length) return 0
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.line') : null
    const idx = target ? lines.indexOf(target) : -1
    if (idx >= 0) return idx
    if (event.clientY <= lines[0].getBoundingClientRect().top) return 0
    if (event.clientY >= lines[lines.length - 1].getBoundingClientRect().bottom) return lines.length - 1
    return Math.max(0, lines.findIndex((l) => { const r = l.getBoundingClientRect(); return event.clientY >= r.top && event.clientY <= r.bottom }))
  }

  private editSourceAtClick(view: EditorView, event: MouseEvent, html: HTMLElement): void {
    const startLine = view.state.doc.lineAt(this.from), endLine = view.state.doc.lineAt(Math.max(this.from, this.to - 1))
    const codeLineIdx = this.lineIndexFromClick(event, html)
    const sourceLine = view.state.doc.line(Math.min(endLine.number, startLine.number + 1 + codeLineIdx))
    const rect = Array.from(html.querySelectorAll<HTMLElement>('.line'))[codeLineIdx]?.getBoundingClientRect()
    const col = rect ? Math.min(sourceLine.length, Math.max(0, Math.round((event.clientX - rect.left) / 8))) : 0
    view.focus(); view.dispatch({ selection: EditorSelection.cursor(sourceLine.from + col), scrollIntoView: true })
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div')
    wrapper.className = 'cm-write-md-code-block'; wrapper.tabIndex = -1; wrapper.title = 'Click to edit code'
    if (this.block.language) {
      const label = document.createElement('div'); label.className = 'cm-write-md-code-lang'; label.textContent = this.block.language; wrapper.appendChild(label)
    }
    const body = document.createElement('div'); body.className = 'cm-write-md-code-block-body'
    const html = document.createElement('div'); html.className = 'cm-write-md-code-block-html'; html.innerHTML = renderFallbackCodeHtml(this.block.code)
    body.appendChild(html); wrapper.appendChild(body)
    wrapper.addEventListener('mousedown', (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); this.editSourceAtClick(view, e, html) })
    void highlightCodeHtml(this.block.code, this.block.language).then((next) => { if (wrapper.isConnected) html.innerHTML = next })
    return wrapper
  }
}

export class CodeBlockToolbarWidget extends WidgetType {
  constructor(private block: ParsedCodeBlock) { super() }
  eq(o: CodeBlockToolbarWidget): boolean { return o.block.code === this.block.code && o.block.language === this.block.language }
  toDOM(): HTMLElement {
    const toolbar = document.createElement('span'); toolbar.className = 'cm-write-md-codeblock-toolbar'
    if (this.block.language) {
      const lang = document.createElement('span'); lang.className = 'cm-write-md-codeblock-lang'; lang.textContent = this.block.language; toolbar.appendChild(lang)
    }
    const button = document.createElement('button')
    button.type = 'button'; button.className = 'cm-write-md-codeblock-copy'; button.title = 'Copy code'
    button.setAttribute('aria-label', 'Copy code'); button.textContent = 'copy'
    wireCopyButton(button, this.block.code)
    toolbar.appendChild(button)
    return toolbar
  }
}
