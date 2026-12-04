import { useEffect, useState, type ReactElement } from 'react'

type CacheState = { bytes: number; scope: 'electron-http-cache'; lastClearedAt?: string }
type NativeMaintenance = {
  getCacheState?: () => Promise<CacheState>
  clearHttpCache?: () => Promise<{ bytesBefore: number; bytesAfter: number; clearedAt: string; audit: { recorded: boolean; code?: string } }>
}
const button = 'rounded-md border border-ds-border px-3 py-2 text-[13px] disabled:opacity-40'
export function CacheSettingsSection(): ReactElement {
  const native = window.dsGui as unknown as NativeMaintenance
  const [state, setState] = useState<CacheState | null>(null), [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const load = async (): Promise<void> => {
    if (!native.getCacheState) throw new Error('原生 HTTP 缓存通道尚未装配，未读取或清理数据。')
    setState(await native.getCacheState())
  }
  useEffect(() => { void load().catch(error => setError(error.message)) }, [])
  const run = async (work: () => Promise<void>): Promise<void> => { setBusy(true); setError(''); setNotice(''); try { await work() } catch (error) { setError(error instanceof Error ? error.message : '缓存操作未完成') } finally { setBusy(false) } }
  return <div className="space-y-5" data-settings-cache><h2 className="text-lg font-semibold text-ds-ink">数据与缓存</h2><p className="text-[13px] leading-6 text-ds-muted">这里只清理 Electron 原生 HTTP 缓存。不会清除登录状态、LocalStorage、IndexedDB、案件、原件、OCR 正文、知识库或索引。业务数据请使用其正常管理页；重要数据应先备份。</p>
    <section className="space-y-3 rounded-md border border-ds-border p-4"><h3 className="font-medium text-ds-ink">HTTP 缓存</h3><p className="text-[13px] text-ds-muted">{state ? `${state.bytes.toLocaleString()} 字节（约 ${(state.bytes / 1024 / 1024).toFixed(2)} MiB）` : '尚未读取缓存量'}{state?.lastClearedAt ? ` · 上次清理 ${state.lastClearedAt}` : ''}</p><div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => void run(load)}>刷新缓存量</button><button className={button} disabled={busy || !state} onClick={() => setConfirm(true)}>清理 HTTP 缓存</button></div></section>
    {confirm && <section role="dialog" aria-label="确认清理缓存" className="space-y-3 rounded-md border border-ds-border p-4"><p className="text-[13px]">确认清理上面列出的 HTTP 缓存？正在加载的网页可能需要重新获取资源。</p><button className={button} disabled={busy} onClick={() => void run(async () => { if (!native.clearHttpCache) throw new Error('原生清理通道尚未装配。'); const result = await native.clearHttpCache(); setConfirm(false); await load(); setNotice(`HTTP 缓存已清理：${result.bytesBefore.toLocaleString()} → ${result.bytesAfter.toLocaleString()} 字节 · ${result.clearedAt}${result.audit.recorded ? ' · 操作已记录' : ' · 清理已完成，但审计记录未写入（' + (result.audit.code || '审计通道不可达') + '）'}`) })}>确认清理 HTTP 缓存</button><button className={button} disabled={busy} onClick={() => setConfirm(false)}>取消清理</button></section>}
    {error && <p role="alert" className="text-[13px] text-ds-ink">{error}</p>}{notice && <p role="status" className="text-[13px] text-ds-muted">{notice}</p>}
  </div>
}

const auditSources = [
  { id: 'runtime', label: '敏感操作、策略与数据操作', path: '/v1/juscite.audit.ledger/entries?limit=200', field: 'entries' },
  { id: 'cases', label: '案件、证据与办案资料', path: '/v1/dsh/plugin-api/api/juscite-cases/audit-events?limit=200', field: 'events' },
  { id: 'privacy', label: '脱敏与出站复核', path: '/v1/dsh/plugin-api/api/juscite-workspace/privacy/audit', field: 'items' }
]
type AuditRow = { key: string; source: string; time: number; action: string; object: string; result: string }
export function OperationLogsSettingsSection(): ReactElement {
  const [rows, setRows] = useState<AuditRow[]>([]), [sources, setSources] = useState<string[]>([]), [busy, setBusy] = useState(false), [filter, setFilter] = useState('')
  const load = async (): Promise<void> => {
    setBusy(true)
    const statuses: string[] = []
    const results = await Promise.all(auditSources.map(async source => {
      try {
        const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(source.path, 'GET')
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const value = JSON.parse(response.body), items = value[source.field]
        if (!Array.isArray(items)) throw new Error('返回缺少日志列表')
        statuses.push(`${source.label}：已读取 ${items.length} 条（源窗口上限，不代表全部历史）`)
        return items.map((row: Record<string, any>) => { const timestamp = row.createdAt ?? row.created_at; return { key: source.id + ':' + row.id, source: source.label, time: typeof timestamp === 'number' ? timestamp : Date.parse(timestamp), action: String(row.kind || row.action || '未命名操作') + (row.payload?.method && row.payload?.path ? ` ${row.payload.method} ${row.payload.path}` : ''), object: String(row.subject || ''), result: String(row.outcome || row.payload?.outcome || row.payload?.result || (row.payload?.status !== undefined ? 'HTTP ' + row.payload.status : '已记录；无独立结果字段')) } })
      } catch (error) { statuses.push(`${source.label}：不可用（${error instanceof Error ? error.message : '读取失败'}），当前日志范围不完整`); return [] }
    }))
    setRows(results.flat().sort((a, b) => (Number.isFinite(b.time) ? b.time : 0) - (Number.isFinite(a.time) ? a.time : 0)))
    setSources(statuses); setBusy(false)
  }
  useEffect(() => { void load() }, [])
  const shown = rows.filter(row => `${row.source} ${row.action} ${row.object}`.toLowerCase().includes(filter.toLowerCase()))
  return <div className="space-y-4" data-operation-logs><h2 className="text-lg font-semibold text-ds-ink">操作日志</h2><p className="text-[13px] leading-6 text-ds-muted">只读当前本机实际审计源，不另建日志账。只显示时间、动作、对象与结果，不展开业务正文或凭据。源窗口外历史、未接入的模块和读取失败项不计作已覆盖。</p><div className="flex gap-2"><input aria-label="筛选操作日志" className="min-w-0 flex-1 rounded-md border border-ds-border bg-ds-card px-3 py-2 text-[13px]" value={filter} onChange={event => setFilter(event.target.value)} placeholder="筛选动作或对象" /><button className={button} disabled={busy} onClick={() => void load()}>刷新日志</button></div><div role="status" className="space-y-1 text-[12px] text-ds-muted">{sources.map(source => <p key={source}>{source}</p>)}</div><div className="overflow-x-auto"><table className="w-full text-left text-[13px]"><thead><tr>{['时间', '操作', '对象', '结果', '来源'].map(title => <th key={title} className="border-b border-ds-border p-2 font-medium">{title}</th>)}</tr></thead><tbody>{shown.map(row => <tr key={row.key}><td className="p-2">{Number.isFinite(row.time) ? new Date(row.time).toLocaleString() : '未记录时间'}</td><td className="p-2">{row.action}</td><td className="break-all p-2">{row.object || '—'}</td><td className="p-2">{row.result}</td><td className="p-2 text-ds-muted">{row.source}</td></tr>)}</tbody></table></div>{!busy && !shown.length && <p className="text-[13px] text-ds-muted">{filter ? '没有匹配的日志。' : '当前可读范围没有操作记录；上方列出每个源的读取状态。'}</p>}</div>
}
