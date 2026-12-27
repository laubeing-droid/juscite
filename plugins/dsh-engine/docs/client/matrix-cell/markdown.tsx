// 矩阵单元格 Markdown 与引文/标签解析渲染子模块（P06-W51 / A0048）。
import type { ReactNode } from 'react'

declare const require: (id: string) => any
let _mdDeps: { ReactMarkdown: any; remarkGfm: any } | null = null
function getMarkdownDeps() {
  if (!_mdDeps) {
    const hadDoc = typeof (globalThis as any).document !== 'undefined'
    if (!hadDoc) (globalThis as any).document = { createElement: () => ({ innerHTML: '', textContent: '' }) }
    try {
      const rm = require('react-markdown'), gfm = require('remark-gfm')
      _mdDeps = { ReactMarkdown: rm?.default ?? rm, remarkGfm: gfm?.default ?? gfm }
    } finally {
      if (!hadDoc) delete (globalThis as any).document
    }
  }
  return _mdDeps
}

export type CellFlag = 'green' | 'grey' | 'yellow' | 'red'
export interface ParsedCitation { page: number | string; quote: string; document?: string; sheet?: string; cell?: string; raw?: string }
export interface MatrixCellColumn { id?: string; name?: string; format?: string; tags?: string[] }

const TAG_COLORS = ['mc-pill-tag-0', 'mc-pill-tag-1', 'mc-pill-tag-2', 'mc-pill-tag-3', 'mc-pill-tag-4', 'mc-pill-tag-5', 'mc-pill-tag-6', 'mc-pill-tag-7']

function preprocessCitations(text: string): { processed: string; citations: ParsedCitation[] } {
  const citations: ParsedCitation[] = []
  const processed = String(text ?? '').replace(/\[\[([^\]]+)\]\]/g, (raw, content: string) => {
    const body = content.trim()
    if (!/\|\|\s*page\s*:/i.test(body) && !/\|\|\s*quote\s*:/i.test(body) && !/^document\s*:/i.test(body) && !/^page\s*:/i.test(body)) return raw
    let page: number | string = '', quote = '', document: string | undefined, sheet: string | undefined, cell: string | undefined, quoteSeen = false
    for (const part of body.split('||').map((p) => p.trim())) {
      if (/^document\s*:/i.test(part)) document = part.replace(/^document\s*:\s*/i, '')
      else if (/^page\s*:/i.test(part)) { const v = part.replace(/^page\s*:\s*/i, ''); page = /^\d+$/.test(v) ? parseInt(v, 10) : v }
      else if (/^quote\s*:/i.test(part)) { quote = part.replace(/^quote\s*:\s*/i, ''); quoteSeen = true }
      else if (quoteSeen) quote = `${quote}||${part}`
      else if (/^sheet\s*:/i.test(part)) sheet = part.replace(/^sheet\s*:\s*/i, '')
      else if (/^cell\s*:/i.test(part)) cell = part.replace(/^cell\s*:\s*/i, '')
    }
    if (!quoteSeen && !page) return raw
    const idx = citations.length
    citations.push({ page, quote: quote.trim(), document, sheet, cell, raw })
    return `§${idx}§`
  })
  return { processed, citations }
}

export function preprocessCellMarkdown(text: string): { processed: string; citations: ParsedCitation[]; pills: string[] } {
  const { processed: withCits, citations } = preprocessCitations(text)
  const pills: string[] = []
  const out = withCits
    .replace(/\[\[([^\]]+)\]\]/g, (_, content: string) => { const idx = pills.length; pills.push(content); return `\`§p${idx}§\`\u200B` })
    .replace(/§(\d+)§/g, (_, idx: string) => `\`§c${idx}§\`\u200B`)
  return { processed: out, citations, pills }
}

export function getPillClass(content: string, column?: MatrixCellColumn): string {
  const value = String(content ?? '')
  if (column?.format === 'yes_no') {
    const lower = value.toLowerCase()
    return lower === 'yes' ? 'mc-pill mc-pill-yes' : lower === 'no' ? 'mc-pill mc-pill-no' : 'mc-pill mc-pill-muted'
  }
  if (column?.format === 'currency') return 'mc-pill mc-pill-currency'
  if (column?.format === 'tag' && Array.isArray(column.tags) && column.tags.length) {
    const idx = column.tags.findIndex((tag) => tag.toLowerCase() === value.toLowerCase())
    if (idx >= 0) return `mc-pill ${TAG_COLORS[idx % TAG_COLORS.length]}`
  }
  return 'mc-pill mc-pill-muted'
}

function CitationMarker({ citation, idx, onCitationClick, onExpand }: { citation: ParsedCitation; idx: number; onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void; onExpand?: () => void }) {
  return (
    <span
      role="button" tabIndex={0} className="mc-citation-marker"
      data-citation-marker={String(idx + 1)} data-citation-page={String(citation.page ?? '')} data-citation-quote={citation.quote}
      title={`Page ${citation.page}: "${citation.quote}"`}
      onClick={(event) => { event.stopPropagation(); if (onCitationClick) onCitationClick(Number(citation.page) || 0, citation.quote, citation); else onExpand?.() }}
    >
      {idx + 1}
    </span>
  )
}

export function CellPills({ pills = [], column }: { pills?: string[]; column?: MatrixCellColumn }): ReactNode {
  if (!Array.isArray(pills) || pills.length === 0) return null
  return (
    <span className="mc-pills" data-cell-pills="1">
      {pills.map((content, idx) => <span key={`${idx}-${content}`} className={getPillClass(content, column)} data-cell-pill={content}>{content}</span>)}
    </span>
  )
}

export function CellCitations({ citations = [], onCitationClick, onExpand }: { citations?: ParsedCitation[]; onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void; onExpand?: () => void }): ReactNode {
  if (!Array.isArray(citations) || citations.length === 0) return null
  return (
    <span className="mc-citations" data-cell-citations={String(citations.length)}>
      {citations.map((citation, idx) => <CitationMarker key={idx} citation={citation} idx={idx} onCitationClick={onCitationClick} onExpand={onExpand} />)}
    </span>
  )
}

function renderInlineCode(children: any, props: any, ctx: { citations: ParsedCitation[]; pills: string[]; column?: MatrixCellColumn; onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void; onExpand?: () => void }) {
  const t = String(children)
  const citMatch = t.match(/^§c(\d+)§$/)
  if (citMatch) {
    const idx = parseInt(citMatch[1], 10), citation = ctx.citations[idx]
    if (citation) return <CitationMarker citation={citation} idx={idx} onCitationClick={ctx.onCitationClick} onExpand={ctx.onExpand} />
  }
  const pillMatch = t.match(/^§p(\d+)§$/)
  if (pillMatch) {
    const content = ctx.pills[parseInt(pillMatch[1], 10)]
    if (content !== undefined) return <span className={getPillClass(content, ctx.column)} data-cell-pill={content}>{content}</span>
  }
  return <code className="mc-md-code" {...props}>{children}</code>
}

export function CellMarkdown({ text, citations, pills, column, onCitationClick, onExpand, inline }: {
  text: string; citations: ParsedCitation[]; pills: string[]; column?: MatrixCellColumn
  onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void; onExpand?: () => void; inline?: boolean
}) {
  const ctx = { citations, pills, column, onCitationClick, onExpand }
  const components = {
    p: ({ children, ...p }: any) => (inline ? <span {...p}>{children}</span> : <p className="mc-md-p" {...p}>{children}</p>),
    ul: ({ children, ...p }: any) => <ul className="mc-md-ul" {...p}>{children}</ul>,
    ol: ({ children, ...p }: any) => <ol className="mc-md-ol" {...p}>{children}</ol>,
    li: ({ children, ...p }: any) => <li {...p}>{children}</li>,
    strong: ({ children, ...p }: any) => <strong className="mc-md-strong" {...p}>{children}</strong>,
    em: ({ children, ...p }: any) => <em className="mc-md-em" {...p}>{children}</em>,
    a: ({ href, children, ...p }: any) => <a href={href} target="_blank" rel="noopener noreferrer" className="mc-md-link" {...p}>{children}</a>,
    code: ({ children, ...p }: any) => renderInlineCode(children, p, ctx),
  }
  const { ReactMarkdown, remarkGfm } = getMarkdownDeps()
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={components as any}>{String(text ?? '')}</ReactMarkdown>
}
