// P06-W51 / A0048：矩阵单元格组件（四色 flag 附文字、pill、引文 marker、首行折叠与悬浮详情）。
import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Expand } from 'lucide-react'
import {
  CellCitations, CellMarkdown, CellPills, getPillClass, preprocessCellMarkdown,
  type CellFlag, type MatrixCellColumn, type ParsedCitation,
} from './matrix-cell/markdown'

export { CellCitations, CellMarkdown, CellPills, getPillClass, preprocessCellMarkdown }
export type { CellFlag, MatrixCellColumn, ParsedCitation }

export interface MatrixCellDto {
  id?: string; status?: string; content?: unknown; summary?: string; flag?: string; reasoning?: string; error?: string; stale?: boolean
  sourceRevision?: number; generation?: number
  source?: { documentId?: string; revision?: number } | null
  version?: { generation?: number; sourceRevision?: number } | null
  verification?: { status?: string; reasons?: string[]; format_guaranteed?: boolean } | string | null
  reported_confidence?: number; confidence?: number; [key: string]: unknown
}

export const FLAG_VALUES: readonly CellFlag[] = ['green', 'grey', 'yellow', 'red']
export const FLAG_STYLES: Record<CellFlag, string> = { green: 'mc-flag-green', grey: 'mc-flag-grey', yellow: 'mc-flag-yellow', red: 'mc-flag-red' }
export const FLAG_LABELS: Record<CellFlag, string> = { green: '已确认', grey: '待核', yellow: '需复核', red: '风险' }

function validFlag(value: unknown): CellFlag | undefined {
  return typeof value === 'string' && (FLAG_VALUES as readonly string[]).includes(value) ? (value as CellFlag) : undefined
}

function parseCellObject(value: Record<string, unknown>, trimSummary: boolean) {
  const confidence = typeof value.reported_confidence === 'number' ? value.reported_confidence : typeof value.confidence === 'number' ? value.confidence : undefined
  const rawSummary = String(value.summary ?? value.value ?? '')
  return {
    summary: trimSummary ? rawSummary.trim() : rawSummary,
    flag: validFlag(value.flag),
    reasoning: typeof value.reasoning === 'string' ? value.reasoning : '',
    ...(confidence !== undefined ? { confidence } : {}),
  }
}

/** UI 侧解析（与服务端 matrix.js parseCellContent 同规则；不把坏 JSON 截断）。 */
export function parseCellContentForUi(raw: unknown): { summary: string; flag?: CellFlag; reasoning: string; confidence?: number; legacyRaw?: boolean } | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw === 'object') {
    const value = raw as Record<string, unknown>
    return ('summary' in value || 'value' in value) ? parseCellObject(value, false) : null
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parseCellObject(parsed as Record<string, unknown>, true)
      return { summary: raw, flag: 'grey', reasoning: '', legacyRaw: true }
    } catch { return { summary: raw, flag: 'grey', reasoning: '', legacyRaw: true } }
  }
  return null
}

function normalizeVerification(value: MatrixCellDto['verification']): { status: string; reasons: string[]; format_guaranteed?: boolean } | null {
  if (!value) return null
  if (typeof value === 'string') return { status: value, reasons: [] }
  if (typeof value === 'object') {
    return { status: String(value.status ?? 'unverified'), reasons: Array.isArray(value.reasons) ? value.reasons.map(String) : [], ...(value.format_guaranteed !== undefined ? { format_guaranteed: Boolean(value.format_guaranteed) } : {}) }
  }
  return null
}

function renderNonReadyState(status: string, summaryText: string, errorText: string) {
  if (status === 'generating') return <div className="mc-cell mc-cell-generating" data-cell-state="generating" data-matrix-cell-render="generating"><div className="mc-skeleton" aria-label="生成中" /></div>
  if (status === 'error') return <div className="mc-cell mc-cell-error" data-cell-state="error" data-matrix-cell-render="error"><AlertCircle className="mc-error-icon" aria-hidden="true" /><span className="mc-error-reason" data-cell-error-reason="1">{errorText || '生成失败'}</span></div>
  if (status === 'pending' || status === 'queued') return <div className="mc-cell mc-cell-pending" data-cell-state="pending" data-matrix-cell-render="pending" data-cell-not-generated="1" />
  if (!summaryText) return status === 'done'
    ? <div className="mc-cell mc-cell-empty" data-cell-state="empty-fact" data-matrix-cell-render="empty-fact" data-cell-empty-fact="1" />
    : <div className="mc-cell mc-cell-pending" data-cell-state="pending" data-matrix-cell-render="pending" data-cell-not-generated="1" />
  return null
}

function CellOverlay({ flagDot, processed, citations, pills, reasoning, column, errorText, onCitClick, onSeeDetails }: any) {
  return (
    <div className="mc-cell-overlay" data-cell-overlay="1">
      <div className="mc-cell-overlay-body">
        {flagDot}
        <CellMarkdown text={processed} citations={citations} pills={pills} column={column} onCitationClick={onCitClick} onExpand={onSeeDetails} />
        {reasoning ? (
          <details className="mc-reasoning" data-cell-reasoning="1">
            <summary>解释与依据</summary>
            <CellMarkdown text={reasoning.processed} citations={reasoning.citations} pills={reasoning.pills} column={column} onCitationClick={onCitClick} onExpand={onSeeDetails} />
          </details>
        ) : null}
        {citations.length > 0 ? <div className="mc-cell-citations-row"><CellCitations citations={citations} onCitationClick={onCitClick} onExpand={onSeeDetails} /></div> : null}
        {errorText ? <p className="mc-error-reason" data-cell-error-reason="1">{errorText}</p> : null}
      </div>
      <div className="mc-cell-overlay-footer">
        <button type="button" className="mc-see-details" onClick={onSeeDetails}><Expand className="mc-expand-icon" aria-hidden="true" />查看详情</button>
      </div>
    </div>
  )
}

export function MatrixCell({ cell, column, onExpand, onCitationClick }: {
  cell: MatrixCellDto; column?: MatrixCellColumn; onExpand?: () => void
  onCitationClick?: (page: number, quote: string, citation?: ParsedCitation) => void
}) {
  const [inlineExpanded, setInlineExpanded] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!inlineExpanded) return undefined
    const handleClickOutside = (e: MouseEvent) => { if (containerRef.current && !containerRef.current.contains(e.target as Node)) setInlineExpanded(false) }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [inlineExpanded])

  const status = String(cell?.status ?? (cell?.content ? 'done' : 'pending'))
  const parsed = parseCellContentForUi(cell?.content ?? (cell?.summary !== undefined ? { summary: cell.summary, flag: cell.flag, reasoning: cell.reasoning } : null))
  const verification = normalizeVerification(cell?.verification), flag = parsed?.flag
  const errorText = cell?.error || (status === 'error' ? (parsed?.summary || '生成失败') : ''), summaryText = parsed?.summary ?? ''
  const nonReady = renderNonReadyState(status, summaryText, errorText)
  if (nonReady) return nonReady

  const { processed, citations, pills } = preprocessCellMarkdown(summaryText)
  const reasoning = parsed?.reasoning ? preprocessCellMarkdown(parsed.reasoning) : null
  const collapsedDisplay = (processed.split('\n').find((l) => l.trim()) ?? processed).replace(/^[-*•]\s+/, '')
  const onCitClick = (page: number, quote: string, c?: ParsedCitation) => { setInlineExpanded(false); onCitationClick?.(page, quote, c) }
  const onSeeDetails = () => { setInlineExpanded(false); onExpand?.() }
  const flagDot = flag ? <span className={`mc-flag ${FLAG_STYLES[flag]}`} data-flag={flag} title={flag}><span className="mc-flag-label" data-flag-label={flag}>{FLAG_LABELS[flag]}</span></span> : null
  const verificationBadge = verification ? (
    <span className={`mc-verification mc-verification-${verification.status}`} data-cell-verification={verification.status} title={verification.reasons.join('；')}>
      {verification.status === 'ok' ? '格式已核' : verification.status === 'needs_review' ? '需复核' : '未核'}{verification.reasons.length ? `: ${verification.reasons.join(', ')}` : ''}
    </span>
  ) : null

  return (
    <div ref={containerRef} className="mc-cell mc-cell-ready" data-cell-state="done" data-matrix-cell-render="ready">
      <div className="mc-cell-row" data-cell-toggle="1" onClick={() => setInlineExpanded((v) => !v)}>
        {flagDot}
        <div className="mc-cell-collapsed"><CellMarkdown text={collapsedDisplay} citations={citations} pills={pills} column={column} onCitationClick={onCitationClick} onExpand={onExpand} inline /></div>
        {verificationBadge}
        {cell?.stale ? <small className="mc-stale" data-cell-stale="1">待复核(stale)</small> : null}
      </div>
      {inlineExpanded && <CellOverlay flagDot={flagDot} processed={processed} citations={citations} pills={pills} reasoning={reasoning} column={column} errorText={errorText} onCitClick={onCitClick} onSeeDetails={onSeeDetails} />}
    </div>
  )
}

export default MatrixCell
