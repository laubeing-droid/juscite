// 来源登记（P06-W51 / A0048；细目见 plugins/dsh-engine/PROVENANCE.md 本包节）：
// 单元格 UI 母本 = review-anchor frontend/src/app/components/tabular/TabularCell.tsx
// （AGPL-3.0，20261206_克隆）+ citation-utils.ts preprocessCitations + pillUtils.ts
// getPillClass；本文件复制适配为现仓 client TSX 组件：React/react-markdown/
// remark-gfm/lucide-react 走现 client 构建（react 保持宿主 external），原 Tailwind
// 类映到现壳 mc-* token（CSS 由 docs-client.js 的 ctx.effect 注入），事件回调改
// props 样式；保四色 flag（附文字，不唯颜色）、pill、引文 marker 点击、首行折叠/
// 点击展开悬浮层、展开详情回调、generating 骨架/error 原因/pending 空态。
// 另按 A0048/A0082 DTO 扩展：status/error/source/version/verification 分开显示；
// 无来源版本字段的老格不显示 verification 徽标；未生成与已生成的空值分开。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Expand } from 'lucide-react'

declare const require: (id: string) => any
let _mdDeps: { ReactMarkdown: any; remarkGfm: any } | null = null
function getMarkdownDeps() {
  if (!_mdDeps) {
    const hadDoc = typeof (globalThis as any).document !== 'undefined'
    if (!hadDoc) {
      ;(globalThis as any).document = { createElement: () => ({ innerHTML: '', textContent: '' }) }
    }
    try {
      const rm = require('react-markdown')
      const gfm = require('remark-gfm')
      _mdDeps = { ReactMarkdown: rm?.default ?? rm, remarkGfm: gfm?.default ?? gfm }
    } finally {
      if (!hadDoc) delete (globalThis as any).document
    }
  }
  return _mdDeps
}

export type CellFlag = 'green' | 'grey' | 'yellow' | 'red'

export interface ParsedCitation {
  page: number | string
  quote: string
  document?: string
  sheet?: string
  cell?: string
  raw?: string
}

export interface MatrixCellColumn {
  id?: string
  name?: string
  format?: string
  tags?: string[]
}

export interface MatrixCellDto {
  id?: string
  status?: string
  content?: unknown
  summary?: string
  flag?: string
  reasoning?: string
  error?: string
  stale?: boolean
  sourceRevision?: number
  generation?: number
  source?: { documentId?: string; revision?: number } | null
  version?: { generation?: number; sourceRevision?: number } | null
  verification?: { status?: string; reasons?: string[]; format_guaranteed?: boolean } | string | null
  reported_confidence?: number
  confidence?: number
  [key: string]: unknown
}

export const FLAG_VALUES: readonly CellFlag[] = ['green', 'grey', 'yellow', 'red']
export const FLAG_STYLES: Record<CellFlag, string> = {
  green: 'mc-flag-green',
  grey: 'mc-flag-grey',
  yellow: 'mc-flag-yellow',
  red: 'mc-flag-red',
}
export const FLAG_LABELS: Record<CellFlag, string> = {
  green: '已确认',
  grey: '待核',
  yellow: '需复核',
  red: '风险',
}

function validFlag(value: unknown): CellFlag | undefined {
  return typeof value === 'string' && (FLAG_VALUES as readonly string[]).includes(value)
    ? (value as CellFlag)
    : undefined
}

/** review-anchor citation-utils.ts preprocessCitations 扩展：支持 page 与 sheet/cell 引文形状。 */
function preprocessCitations(text: string): { processed: string; citations: ParsedCitation[] } {
  const citations: ParsedCitation[] = []
  const processed = String(text ?? '').replace(/\[\[([^\]]+)\]\]/g, (raw, content: string) => {
    const body = content.trim()
    const isCitation = /\|\|\s*page\s*:/i.test(body) || /\|\|\s*quote\s*:/i.test(body) || /^document\s*:/i.test(body) || /^page\s*:/i.test(body)
    if (!isCitation) return raw
    const parts = body.split('||').map(part => part.trim())
    let page: number | string = ''
    let quote = ''
    let document: string | undefined
    let sheet: string | undefined
    let cell: string | undefined
    let quoteSeen = false
    for (const part of parts) {
      if (/^document\s*:/i.test(part)) document = part.replace(/^document\s*:\s*/i, '')
      else if (/^page\s*:/i.test(part)) {
        const value = part.replace(/^page\s*:\s*/i, '')
        page = /^\d+$/.test(value) ? parseInt(value, 10) : value
      } else if (/^quote\s*:/i.test(part)) {
        quote = part.replace(/^quote\s*:\s*/i, '')
        quoteSeen = true
      } else if (quoteSeen) quote = `${quote}||${part}`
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

// Replace citations and pills with inline-code tokens so ReactMarkdown passes
// them through its `code` component, where we render the final UI.
export function preprocessCellMarkdown(text: string): {
  processed: string
  citations: ParsedCitation[]
  pills: string[]
} {
  const { processed: withCits, citations } = preprocessCitations(text)
  const pills: string[] = []
  let out = withCits.replace(/\[\[([^\]]+)\]\]/g, (_, content: string) => {
    const idx = pills.length
    pills.push(content)
    return `\`§p${idx}§\`\u200B`
  })
  out = out.replace(/§(\d+)§/g, (_, idx: string) => `\`§c${idx}§\`\u200B`)
  return { processed: out, citations, pills }
}

const TAG_COLORS = ['mc-pill-tag-0', 'mc-pill-tag-1', 'mc-pill-tag-2', 'mc-pill-tag-3', 'mc-pill-tag-4', 'mc-pill-tag-5', 'mc-pill-tag-6', 'mc-pill-tag-7']

export function getPillClass(content: string, column?: MatrixCellColumn): string {
  const value = String(content ?? '')
  if (column?.format === 'yes_no') {
    const lower = value.toLowerCase()
    if (lower === 'yes') return 'mc-pill mc-pill-yes'
    if (lower === 'no') return 'mc-pill mc-pill-no'
    return 'mc-pill mc-pill-muted'
  }
  if (column?.format === 'currency') return 'mc-pill mc-pill-currency'
  if (column?.format === 'tag' && Array.isArray(column.tags) && column.tags.length) {
    const idx = column.tags.findIndex(tag => tag.toLowerCase() === value.toLowerCase())
    if (idx >= 0) return `mc-pill ${TAG_COLORS[idx % TAG_COLORS.length]}`
  }
  return 'mc-pill mc-pill-muted'
}

export function CellPills({ pills = [], column }: { pills?: string[]; column?: MatrixCellColumn }): ReactNode {
  if (!Array.isArray(pills) || pills.length === 0) return null
  return (
    <span className="mc-pills" data-cell-pills="1">
      {pills.map((content, idx) => (
        <span key={`${idx}-${content}`} className={getPillClass(content, column)} data-cell-pill={content}>
          {content}
        </span>
      ))}
    </span>
  )
}

export function CellCitations({
  citations = [],
  onCitationClick,
  onExpand,
}: {
  citations?: ParsedCitation[]
  onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void
  onExpand?: () => void
}): ReactNode {
  if (!Array.isArray(citations) || citations.length === 0) return null
  return (
    <span className="mc-citations" data-cell-citations={String(citations.length)}>
      {citations.map((citation, idx) => (
        <span
          key={idx}
          role="button"
          tabIndex={0}
          className="mc-citation-marker"
          data-citation-marker={String(idx + 1)}
          data-citation-page={String(citation.page ?? '')}
          data-citation-quote={citation.quote}
          title={`Page ${citation.page}: "${citation.quote}"`}
          onClick={event => {
            event.stopPropagation()
            if (onCitationClick) onCitationClick(Number(citation.page) || 0, citation.quote, citation)
            else onExpand?.()
          }}
        >
          {idx + 1}
        </span>
      ))}
    </span>
  )
}

export function CellMarkdown({
  text,
  citations,
  pills,
  column,
  onCitationClick,
  onExpand,
  inline,
}: {
  text: string
  citations: ParsedCitation[]
  pills: string[]
  column?: MatrixCellColumn
  onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void
  onExpand?: () => void
  inline?: boolean
}) {
  const components = {
    p: ({ children, ...props }: any) =>
      inline ? <span {...props}>{children}</span> : <p className="mc-md-p" {...props}>{children}</p>,
    ul: ({ children, ...props }: any) => <ul className="mc-md-ul" {...props}>{children}</ul>,
    ol: ({ children, ...props }: any) => <ol className="mc-md-ol" {...props}>{children}</ol>,
    li: ({ children, ...props }: any) => <li {...props}>{children}</li>,
    strong: ({ children, ...props }: any) => <strong className="mc-md-strong" {...props}>{children}</strong>,
    em: ({ children, ...props }: any) => <em className="mc-md-em" {...props}>{children}</em>,
    a: ({ href, children, ...props }: any) => (
      <a href={href} target="_blank" rel="noopener noreferrer" className="mc-md-link" {...props}>{children}</a>
    ),
    code: ({ children, ...props }: any) => {
      const t = String(children)
      const citMatch = t.match(/^§c(\d+)§$/)
      if (citMatch) {
        const idx = parseInt(citMatch[1], 10)
        const citation = citations[idx]
        if (citation) {
          return (
            <span
              role="button"
              tabIndex={0}
              title={`Page ${citation.page}: "${citation.quote}"`}
              data-citation-marker={String(idx + 1)}
              data-citation-page={String(citation.page ?? '')}
              data-citation-quote={citation.quote}
              onClick={event => {
                event.stopPropagation()
                if (onCitationClick) onCitationClick(Number(citation.page) || 0, citation.quote, citation)
                else onExpand?.()
              }}
              className="mc-citation-marker"
            >
              {idx + 1}
            </span>
          )
        }
      }
      const pillMatch = t.match(/^§p(\d+)§$/)
      if (pillMatch) {
        const content = pills[parseInt(pillMatch[1], 10)]
        if (content !== undefined) {
          return (
            <span className={getPillClass(content, column)} data-cell-pill={content}>
              {content}
            </span>
          )
        }
      }
      return <code className="mc-md-code" {...props}>{children}</code>
    },
  }
  const { ReactMarkdown, remarkGfm } = getMarkdownDeps()
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components as any}>
      {String(text ?? '')}
    </ReactMarkdown>
  )
}

/** UI 侧解析（与服务端 matrix.js parseCellContent 同规则；不把坏 JSON 截断）。 */
export function parseCellContentForUi(raw: unknown): { summary: string; flag?: CellFlag; reasoning: string; confidence?: number; legacyRaw?: boolean } | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw === 'object') {
    const value = raw as Record<string, unknown>
    if ('summary' in value || 'value' in value) {
      const confidence = typeof value.reported_confidence === 'number' ? value.reported_confidence
        : typeof value.confidence === 'number' ? value.confidence : undefined
      return {
        summary: String(value.summary ?? value.value ?? ''),
        flag: validFlag(value.flag),
        reasoning: typeof value.reasoning === 'string' ? value.reasoning : '',
        ...(confidence !== undefined ? { confidence } : {}),
      }
    }
    return null
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const value = parsed as Record<string, unknown>
        const confidence = typeof value.reported_confidence === 'number' ? value.reported_confidence
          : typeof value.confidence === 'number' ? value.confidence : undefined
        return {
          summary: String(value.summary ?? value.value ?? '').trim(),
          flag: validFlag(value.flag),
          reasoning: typeof value.reasoning === 'string' ? value.reasoning : '',
          ...(confidence !== undefined ? { confidence } : {}),
        }
      }
      return { summary: raw, flag: 'grey', reasoning: '', legacyRaw: true }
    } catch {
      return { summary: raw, flag: 'grey', reasoning: '', legacyRaw: true }
    }
  }
  return null
}

function normalizeVerification(value: MatrixCellDto['verification']): { status: string; reasons: string[]; format_guaranteed?: boolean } | null {
  if (!value) return null
  if (typeof value === 'string') return { status: value, reasons: [] }
  if (typeof value === 'object') {
    return {
      status: String(value.status ?? 'unverified'),
      reasons: Array.isArray(value.reasons) ? value.reasons.map(String) : [],
      ...(value.format_guaranteed !== undefined ? { format_guaranteed: Boolean(value.format_guaranteed) } : {}),
    }
  }
  return null
}

/**
 * 单元格内容组件（A0048）：summary 仅值 + 行内引文；reasoning 独立可展开；
 * 四色 flag 附文字；首行折叠、点击展开悬浮层、「查看详情」走 onExpand；
 * generating 骨架 / error 可见原因 / pending 空态 / done 空值分开显示；
 * verification 徽标仅当 DTO 带 verification 字段（无来源版本字段的老格不显示）。
 */
export function MatrixCell({
  cell,
  column,
  onExpand,
  onCitationClick,
}: {
  cell: MatrixCellDto
  column?: MatrixCellColumn
  onExpand?: () => void
  onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void
}) {
  const [inlineExpanded, setInlineExpanded] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!inlineExpanded) return undefined
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setInlineExpanded(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [inlineExpanded])

  const status = String(cell?.status ?? (cell?.content ? 'done' : 'pending'))
  const parsed = parseCellContentForUi(cell?.content ?? (cell?.summary !== undefined ? { summary: cell.summary, flag: cell.flag, reasoning: cell.reasoning } : null))
  const verification = normalizeVerification(cell?.verification)
  const flag = parsed?.flag
  const errorText = cell?.error || (status === 'error' ? (parsed?.summary || '生成失败') : '')

  if (status === 'generating') {
    return (
      <div className="mc-cell mc-cell-generating" data-cell-state="generating" data-matrix-cell-render="generating">
        <div className="mc-skeleton" aria-label="生成中" />
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div className="mc-cell mc-cell-error" data-cell-state="error" data-matrix-cell-render="error">
        <AlertCircle className="mc-error-icon" aria-hidden="true" />
        <span className="mc-error-reason" data-cell-error-reason="1">{errorText || '生成失败'}</span>
      </div>
    )
  }
  if (status === 'pending' || status === 'queued') {
    return <div className="mc-cell mc-cell-pending" data-cell-state="pending" data-matrix-cell-render="pending" data-cell-not-generated="1" />
  }
  const summaryText = parsed?.summary ?? ''
  if (!summaryText) {
    if (status === 'done') {
      return <div className="mc-cell mc-cell-empty" data-cell-state="empty-fact" data-matrix-cell-render="empty-fact" data-cell-empty-fact="1" />
    }
    return <div className="mc-cell mc-cell-pending" data-cell-state="pending" data-matrix-cell-render="pending" data-cell-not-generated="1" />
  }

  const { processed, citations, pills } = preprocessCellMarkdown(summaryText)
  const reasoning = parsed?.reasoning ? preprocessCellMarkdown(parsed.reasoning) : null
  const firstLine = processed.split('\n').find(length => length.trim()) ?? processed
  const collapsedDisplay = firstLine.replace(/^[-*•]\s+/, '')

  function handleCitationClickInOverlay(page: number, quote: string, citation?: ParsedCitation) {
    setInlineExpanded(false)
    onCitationClick?.(page, quote, citation)
  }
  function handleSeeDetails() {
    setInlineExpanded(false)
    onExpand?.()
  }

  const flagDot = flag ? (
    <span className={`mc-flag ${FLAG_STYLES[flag]}`} data-flag={flag} title={flag}>
      <span className="mc-flag-label" data-flag-label={flag}>{FLAG_LABELS[flag]}</span>
    </span>
  ) : null
  const verificationBadge = verification ? (
    <span
      className={`mc-verification mc-verification-${verification.status}`}
      data-cell-verification={verification.status}
      title={verification.reasons.join('；')}
    >
      {verification.status === 'ok' ? '格式已核' : verification.status === 'needs_review' ? '需复核' : '未核'}
      {verification.reasons.length ? `: ${verification.reasons.join(', ')}` : ''}
    </span>
  ) : null

  return (
    <div ref={containerRef} className="mc-cell mc-cell-ready" data-cell-state="done" data-matrix-cell-render="ready">
      <div
        className="mc-cell-row"
        data-cell-toggle="1"
        onClick={() => setInlineExpanded(value => !value)}
      >
        {flagDot}
        <div className="mc-cell-collapsed">
          <CellMarkdown
            text={collapsedDisplay}
            citations={citations}
            pills={pills}
            column={column}
            onCitationClick={onCitationClick}
            onExpand={onExpand}
            inline
          />
        </div>
        {verificationBadge}
        {cell?.stale ? <small className="mc-stale" data-cell-stale="1">待复核(stale)</small> : null}
      </div>
      {inlineExpanded && (
        <div className="mc-cell-overlay" data-cell-overlay="1">
          <div className="mc-cell-overlay-body">
            {flagDot}
            <CellMarkdown
              text={processed}
              citations={citations}
              pills={pills}
              column={column}
              onCitationClick={handleCitationClickInOverlay}
              onExpand={handleSeeDetails}
            />
            {reasoning ? (
              <details className="mc-reasoning" data-cell-reasoning="1">
                <summary>解释与依据</summary>
                <CellMarkdown
                  text={reasoning.processed}
                  citations={reasoning.citations}
                  pills={reasoning.pills}
                  column={column}
                  onCitationClick={handleCitationClickInOverlay}
                  onExpand={handleSeeDetails}
                />
              </details>
            ) : null}
            {citations.length > 0 ? (
              <div className="mc-cell-citations-row">
                <CellCitations citations={citations} onCitationClick={handleCitationClickInOverlay} onExpand={handleSeeDetails} />
              </div>
            ) : null}
            {errorText ? <p className="mc-error-reason" data-cell-error-reason="1">{errorText}</p> : null}
          </div>
          <div className="mc-cell-overlay-footer">
            <button type="button" className="mc-see-details" onClick={handleSeeDetails}>
              <Expand className="mc-expand-icon" aria-hidden="true" />
              查看详情
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default MatrixCell
