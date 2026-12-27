/**
 * Juscite workspace — 电子数据只读查看器（U0366 / P01-W61）。
 *
 * 原件只有压缩后的打包产物、没有可读源码，本组件按已定规格新写（不是复制）：
 * 显式 sourceId/caseId/selectedTable/rows 状态 + 公开 loadRows/search props；
 * 表切换与搜索带请求代次取消（迟到响应不覆盖新 source/table/query）；
 * 保留原 80 行/最多 24 列预览限制，但显示已展示/总数并接分页与列选择；
 * 搜索结果注明上限、不称穷尽；未支持格式只封存源/指纹/来源，不造聊天记录；
 * 单元格显示用 ?? 保住 0/false（不用 || 吞零值）。只读：原件不改。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import './electronic-data-viewer.css'

export const PREVIEW_ROWS_PER_PAGE = 80
export const PREVIEW_COLUMNS = 24

export interface ViewerCell { formula?:string; styleIndex?:number; rawTime?:string; dateSystem?:number; numberFormat?:string; v: string | number | boolean | null; c: 'number' | 'boolean' | 'string' | 'empty' | 'formula' | 'error' }
export interface ViewerRow { originalRowNumber: number; values: ViewerCell[] }
export interface ViewerRowsPage {
  ok: boolean
  table: string
  columns: Array<{ name: string; type?: string }>
  total: number
  offset: number
  displayed: number
  rows: ViewerRow[]
  matchedTotal?: number | null
  truncated?: boolean
  parseBoundary?: { rowsScanned?: number; truncated?: boolean } | null
  search?: { query: string; truncated: boolean }
  note?: string
}
export interface ViewerProfile {
  source: { id: string; caseId: string | null; displayName: string; fileName: string; kind: string | null; supported: boolean; sizeBytes: number; fingerprint: string; revision: number; registeredAt: string }
  supported: boolean
  message?: string
  kind?: string
  encoding?: string
  preview?: { rowsPerPage: number }
  tables?: Array<{ name: string; rowCount: number; columns: Array<{ name: string; type?: string }>; parseBoundary?: { rowsScanned?: number; truncated?: boolean } }>
}
export interface ViewerRowsParams { sourceId: string; table: string; offset: number; limit: number; q?: string }

const apiPrefix = '/v1/dsh/plugin-api/api/juscite-workspace/electronic/'
const request = async (path: string, method?: string, body?: string) => {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(apiPrefix + path, method ?? 'GET', body)
  const value = JSON.parse(response.body) as ViewerRowsPage & { ok: boolean; message?: string; error?: { message?: string } }
  if (!response.ok || value.ok === false) throw new Error(value.message || value.error?.message || '电子数据读取未完成')
  return value
}
export const defaultLoadRows = (params: ViewerRowsParams) => request(`rows?${new URLSearchParams({ sourceId: params.sourceId, table: params.table, offset: String(params.offset), limit: String(params.limit) })}`)
export const defaultSearch = (params: ViewerRowsParams) => request(`search?${new URLSearchParams({ sourceId: params.sourceId, table: params.table, offset: String(params.offset), limit: String(params.limit), q: params.q ?? '' })}`)

/** 单元格显示：?? 保住 0/false；空值（null）与空串分开显示，不冒充 0。 */
export const displayCell = (cell: ViewerCell | undefined): string => {
  if (!cell) return '—'
  if (cell.formula) return '='+cell.formula+' · 缓存 '+(cell.v??'无')+'（未重算）'
  if (cell.v===null) return 'NULL'
  if (cell.v==='') return '""'
  const value = cell.v
  if (cell?.c === 'boolean') return value ? 'TRUE' : 'FALSE'
  return String(value)
}

function ViewerBody({ profile, selectedTable, onSwitchTable, query, setQuery, load, busy, matched, boundary, displayed, total, offset, error, columns, visibleColumns, setVisibleColumns, shownColumns, rows }: {
  profile: ViewerProfile; selectedTable: string; onSwitchTable: (next: string) => void; query: string; setQuery: (q: string) => void
  load: (table: string, offset: number, query: string) => Promise<void>; busy: boolean; matched: { total: number; truncated: boolean } | null
  boundary: { rowsScanned?: number; truncated?: boolean } | null; displayed: number; total: number; offset: number; error: string
  columns: Array<{ name: string; type?: string }>; visibleColumns: boolean[]; setVisibleColumns: React.Dispatch<React.SetStateAction<boolean[]>>
  shownColumns: Array<{ index: number; column: { name: string; type?: string } }>; rows: ViewerRow[]
}) {
  const tables = profile.tables ?? []
  const pageCount = Math.max(1, Math.ceil((matched ? matched.total : total) / PREVIEW_ROWS_PER_PAGE))
  const currentPage = Math.floor(offset / PREVIEW_ROWS_PER_PAGE) + 1
  return <>
    <details><summary>列类型与解析边界</summary>{tables.map(t=><p key={t.name}>{t.name} · {t.rowCount} 行 · {t.columns.map(c=>c.name+' ('+(c.type||'未声明')+')').join('，')} · {t.parseBoundary?.truncated?'部分读取':'全表计数'}</p>)}</details>
    <div className="jv-viewer-controls">
      {tables.length > 1 && <label className="jv-viewer-label">数据表
        <select className="jv-viewer-select" value={selectedTable} aria-label="选择数据表" onChange={event => onSwitchTable(event.target.value)}>
          {tables.map(table => <option key={table.name} value={table.name}>{table.name}（{table.rowCount} 行）</option>)}
        </select></label>}
      <label className="jv-viewer-label">行内搜索
        <input className="jv-viewer-input" type="search" value={query} aria-label="行内搜索" placeholder="按原文行值搜索（结果受预览上限约束）"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void load(selectedTable, 0, query.trim()) }} /></label>
      <button type="button" className="jv-viewer-button" disabled={busy} onClick={() => void load(selectedTable, 0, query.trim())}>{busy ? '读取中…' : '搜索'}</button>
      {query !== '' && <button type="button" className="jv-viewer-button" disabled={busy} onClick={() => { setQuery(''); void load(selectedTable, 0, '') }}>清除搜索</button>}
    </div>
    {matched && <p role="status" className="jv-viewer-muted">搜索「{matched.total}」条命中{matched.truncated ? '（已达本机预览上限，结果不是全表穷尽）' : '（受本机预览上限约束；采用前请对照原件核对）'}</p>}
    {boundary?.truncated && <p role="status" className="jv-viewer-muted">解析边界：仅扫描前 {boundary.rowsScanned} 行，其后内容未读入预览。</p>}
    <p className="jv-viewer-muted" data-viewer-counts>已展示 {displayed} 行 / 总数 {matched ? matched.total : total} 行 · 第 {currentPage}/{pageCount} 页 · 每页 {PREVIEW_ROWS_PER_PAGE} 行{columns.length > PREVIEW_COLUMNS ? ` · 默认显示前 ${PREVIEW_COLUMNS} 列（可列选择）` : ''}</p>
    {error !== '' && <p role="alert" className="jv-viewer-error">{error}</p>}
    <details className="jv-viewer-columns">
      <summary>列选择（{shownColumns.length}/{columns.length} 列显示）</summary>
      {columns.map((column, index) => <label key={index} className="jv-viewer-column-choice">
        <input type="checkbox" checked={visibleColumns[index] ?? index < PREVIEW_COLUMNS}
          onChange={event => setVisibleColumns(previous => { const next = [...previous]; next[index] = event.target.checked; return next })} />
        {column.name}</label>)}
    </details>
    <table className="jv-viewer-table"><thead><tr>
      <th>原行号</th>{shownColumns.map(({ index, column }) => <th key={index}>{column.name}</th>)}
    </tr></thead><tbody>
      {rows.length === 0 && <tr><td colSpan={shownColumns.length + 1} className="jv-viewer-muted">当前页没有行；可翻页或调整搜索。</td></tr>}
      {rows.map(row => <tr key={row.originalRowNumber}>
        <td className="jv-viewer-row-number">{row.originalRowNumber}</td>
        {shownColumns.map(({ index }) => <td key={index}>{displayCell(row.values[index])}
          {row.values[index]?.numberFormat&&<small> · 格式 {row.values[index].numberFormat}</small>}
          {row.values[index]?.rawTime&&<small> · 原时间 {row.values[index].rawTime}（{row.values[index].dateSystem??'ISO'}）</small>}</td>)}
      </tr>)}
    </tbody></table>
    <div className="jv-viewer-controls">
      <button type="button" className="jv-viewer-button" disabled={busy || offset <= 0} onClick={() => void load(selectedTable, Math.max(0, offset - PREVIEW_ROWS_PER_PAGE), query)}>上一页</button>
      <button type="button" className="jv-viewer-button" disabled={busy || offset + PREVIEW_ROWS_PER_PAGE >= (matched ? matched.total : total)} onClick={() => void load(selectedTable, offset + PREVIEW_ROWS_PER_PAGE, query)}>下一页</button>
    </div>
  </>
}

export function DataViewer({ sourceId, caseId, loadRows, search }: {
  sourceId: string; caseId?: string | null
  loadRows?: (params: ViewerRowsParams) => Promise<ViewerRowsPage>
  search?: (params: ViewerRowsParams) => Promise<ViewerRowsPage>
}) {
  const [profile, setProfile] = useState<ViewerProfile | null>(null), [profileError, setProfileError] = useState('')
  const [selectedTable, setSelectedTable] = useState(''), [rows, setRows] = useState<ViewerRow[]>([])
  const [columns, setColumns] = useState<Array<{ name: string; type?: string }>>([]), [total, setTotal] = useState(0)
  const [displayed, setDisplayed] = useState(0), [offset, setOffset] = useState(0), [query, setQuery] = useState('')
  const [matched, setMatched] = useState<{ total: number; truncated: boolean } | null>(null)
  const [boundary, setBoundary] = useState<{ rowsScanned?: number; truncated?: boolean } | null>(null)
  const [visibleColumns, setVisibleColumns] = useState<boolean[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const generation = useRef(0)

  useEffect(() => {
    let live = true; const run = ++generation.current
    setBusy(false); setProfile(null); setProfileError(''); setSelectedTable(''); setRows([]); setQuery(''); setMatched(null); setError('')
    void (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(apiPrefix + `profile?sourceId=${encodeURIComponent(sourceId)}`, 'GET').then(response => {
      if (!live || run !== generation.current) return
      const value = JSON.parse(response.body) as ViewerProfile & { ok: boolean; message?: string }
      if (!response.ok || value.ok === false) { setProfileError(value.message || '来源画像读取未完成'); return }
      setProfile(value); setSelectedTable(value.tables?.[0]?.name ?? '')
      setVisibleColumns(Array.from({ length: value.tables?.[0]?.columns.length ?? 0 }, () => true))
    }).catch((failure: unknown) => { if (live) setProfileError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { live = false; generation.current++ }
  }, [sourceId])

  const load = async (nextTable: string, nextOffset: number, nextQuery: string) => {
    if (!profile?.supported || nextTable === '') return
    const run = ++generation.current; setBusy(true); setError('')
    try {
      const page = nextQuery !== ''
        ? await (search ?? defaultSearch)({ sourceId, table: nextTable, q: nextQuery, offset: nextOffset, limit: PREVIEW_ROWS_PER_PAGE })
        : await (loadRows ?? defaultLoadRows)({ sourceId, table: nextTable, offset: nextOffset, limit: PREVIEW_ROWS_PER_PAGE })
      if (run !== generation.current) return // 迟到响应不覆盖新 source/table/query
      setRows(page.rows); setColumns(page.columns); setTotal(page.total); setDisplayed(page.displayed); setOffset(page.offset)
      setMatched(page.search ? { total: page.matchedTotal ?? page.displayed, truncated: Boolean(page.truncated) } : null)
      setBoundary(page.parseBoundary ?? null)
      setVisibleColumns(previous => page.columns.map((_column, index) => previous[index] ?? index < PREVIEW_COLUMNS))
      if (page.note) setError('')
    } catch (failure) { if (run === generation.current) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (run === generation.current) setBusy(false) }
  }
  useEffect(() => { if (profile?.supported && selectedTable !== '') void load(selectedTable, 0, '') }, [profile?.source.id, selectedTable]) // eslint-disable-line react-hooks/exhaustive-deps
  const shownColumns = useMemo(() => columns.map((_column, index) => ({ index, column: _column, visible: visibleColumns[index] ?? index < PREVIEW_COLUMNS })).filter(entry => entry.visible), [columns, visibleColumns])

  if (profileError !== '') return <section className="jv-viewer" data-electronic-viewer=""><p role="alert" className="jv-viewer-error">{profileError}</p></section>
  if (!profile) return <section className="jv-viewer" data-electronic-viewer=""><p className="jv-viewer-muted">正在读取电子数据源画像…</p></section>
  const header = <header className="jv-viewer-head"><div>
    <h3 className="jv-viewer-title">{profile.source.displayName} <span className="jv-viewer-muted">· 只读查看，原件与指纹不变</span></h3>
    <p className="jv-viewer-muted">指纹 sha256:{profile.source.fingerprint.slice(0, 16)}… · 版本 r{profile.source.revision}{profile.source.caseId ? ` · 案件 ${profile.source.caseId}` : ''}{profile.encoding ? ` · ${profile.encoding}` : ''} · 分页预览不是完整导出</p>
  </div></header>
  if (!profile.supported) return <section className="jv-viewer" data-electronic-viewer="">{header}<p role="status" className="jv-viewer-muted">{profile.message ?? '未支持格式：只封存来源、指纹与原件信息，不解析内容。'}</p></section>
  return <section className="jv-viewer" data-electronic-viewer="">
    {header}
    <ViewerBody profile={profile} selectedTable={selectedTable} onSwitchTable={next => { generation.current++; setRows([]); setSelectedTable(next); setQuery('') }}
      query={query} setQuery={setQuery} load={load} busy={busy} matched={matched} boundary={boundary} displayed={displayed} total={total} offset={offset}
      error={error} columns={columns} visibleColumns={visibleColumns} setVisibleColumns={setVisibleColumns} shownColumns={shownColumns} rows={rows} />
  </section>
}

export default DataViewer
