import { useEffect, useState, type ReactElement } from 'react'

type CacheState = { bytes: number; scope: 'electron-http-cache'; lastClearedAt?: string }
type MaintenanceSummary = {
  appVersion: string
  userDataDir: string
  runtimeVersion: string
  backupState: { busy: boolean; blocked: boolean; phase: string; code: string }
  dataScope: Array<{ id: string; label: string; path: string; retainedOnUninstall: boolean }>
  runtimeStatus?: {
    state: 'not_configured' | 'not_started' | 'configured_unprobed' | 'probe_failed' | 'ready'
    modelConfigured: boolean
    generation: number
    lastProbedAt: string | null
    lastError: string
    availabilityHistory: null
  }
}
type MaintenanceRestartResult = {
  ok: boolean
  ready: boolean
  port: number
  generation: number
  activeTurn?: boolean
  restarted: boolean
  reason?: string
}
type NativeMaintenance = {
  getCacheState?: () => Promise<CacheState>
  clearHttpCache?: () => Promise<{ bytesBefore: number; bytesAfter: number; clearedAt: string; audit: { recorded: boolean; code?: string } }>
  maintenanceSummary?: () => Promise<MaintenanceSummary>
  openUninstall?: () => Promise<{ ok: boolean; target?: string; reason?: string }>
  restartRuntime?: (confirmed: boolean) => Promise<MaintenanceRestartResult>
}
const RUNTIME_STATE_LABELS: Record<NonNullable<MaintenanceSummary['runtimeStatus']>['state'], string> = {
  not_configured: '模型未配置',
  not_started: '服务未启动',
  configured_unprobed: '已配置未探测',
  probe_failed: '真实探测失败',
  ready: '运行中'
}
const button = 'rounded-md border border-ds-border px-3 py-2 text-[13px] disabled:opacity-40'
export function MaintenanceSummarySection(): ReactElement {
  const native = window.dsGui as unknown as NativeMaintenance
  const [summary, setSummary] = useState<MaintenanceSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [uninstallConfirm, setUninstallConfirm] = useState(false)
  const [restartConfirm, setRestartConfirm] = useState(false)
  const loadSummary = async (): Promise<void> => {
    if (!native.maintenanceSummary) throw new Error('维护摘要通道尚未装配。')
    setSummary(await native.maintenanceSummary())
  }
  useEffect(() => { void loadSummary().catch(err => setError(err instanceof Error ? err.message : '读取维护摘要失败')) }, [])
  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true); setError(''); setNotice('')
    try { await work() }
    catch (err) { setError(err instanceof Error ? err.message : '维护操作未完成') }
    finally { setBusy(false) }
  }
  const reconnectFirst = async (): Promise<void> => {
    setRestartConfirm(true)
    if (!native.restartRuntime) throw new Error('运行时重启通道尚未装配。')
    const result = await native.restartRuntime(false)
    await loadSummary().catch(() => undefined)
    if (result.ready) {
      setNotice(`健康重连成功（端口 ${result.port} · 代次 ${result.generation}），未重启进程。`)
    } else {
      setError('健康重连未恢复服务；确认没有正在进行的回答后，可选择强制重启。')
    }
  }
  const confirmForceRestart = async (): Promise<void> => {
    if (!native.restartRuntime) throw new Error('运行时重启通道尚未装配。')
    const result = await native.restartRuntime(true)
    if (result.activeTurn) {
      setNotice('有正在进行的回答，等它结束再重启')
      return
    }
    setRestartConfirm(false)
    await loadSummary().catch(() => undefined)
    if (result.ready) setNotice(`运行服务已重启（代次 ${result.generation}）。`)
    else setError('强制重启未成功，请导出诊断摘要后重试。')
  }
  const openSystemUninstall = async (): Promise<void> => {
    if (!native.openUninstall) throw new Error('卸载入口通道尚未装配。')
    const result = await native.openUninstall()
    setUninstallConfirm(false)
    if (result.ok) setNotice('已打开 Windows 应用卸载管理；本页未清除任何案件、材料或凭据。')
    else setError(`未能打开系统卸载设置（${result.reason || 'unknown'}）。`)
  }
  return <section className="space-y-3 rounded-md border border-ds-border p-4" data-p13-w37-maintenance>
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-medium text-ds-ink">运行状态与维护</h3>
      <button className={button} disabled={busy} onClick={() => void run(loadSummary)}>刷新摘要</button>
    </div>
    {summary ? <div className="space-y-2 text-[13px] text-ds-muted">
      <p>应用版本：<span className="font-mono text-ds-ink">{summary.appVersion}</span> · 运行服务版本：<span className="font-mono text-ds-ink">{summary.runtimeVersion}</span></p>
      <p className="break-all">用户数据目录：<span className="font-mono text-ds-ink">{summary.userDataDir}</span></p>
      <p>备份状态：<span className="text-ds-ink">{summary.backupState.phase}</span>{summary.backupState.busy ? '（忙碌）' : ''}{summary.backupState.blocked ? '（需恢复）' : ''}{summary.backupState.code ? ` · ${summary.backupState.code}` : ''}</p>
      {summary.runtimeStatus ? <p data-k0241-runtime-status>服务状态：<span className="text-ds-ink">{RUNTIME_STATE_LABELS[summary.runtimeStatus.state]}</span> · 模型配置：{summary.runtimeStatus.modelConfigured ? '已配置' : '未配置'} · 代次：{summary.runtimeStatus.generation}{summary.runtimeStatus.lastProbedAt ? ` · 最后探测 ${summary.runtimeStatus.lastProbedAt}` : ' · 尚未探测'} · 无历史可用率记录（不展示 100% 可用率）</p> : null}
      <div>
        <p className="font-medium text-ds-ink">卸载时保留的业务数据清单</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {summary.dataScope.map(item => <li key={item.id}>{item.label}：<code className="break-all font-mono text-[12px]">{item.path}</code>（{item.retainedOnUninstall ? '保留' : '随程序移除'}）</li>)}
        </ul>
      </div>
    </div> : <p className="text-[13px] text-ds-muted">尚未读取维护摘要。</p>}
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy} onClick={() => void run(reconnectFirst)}>重启 runtime（先关闭活动回答）</button>
      <button className={button} disabled={busy} onClick={() => { setError(''); setNotice(''); setUninstallConfirm(true) }}>打开系统卸载</button>
    </div>
    <p className="text-[12px] text-ds-muted">卸载在 Windows 系统设置完成，本页不清除案件与材料</p>
    {restartConfirm && <div role="dialog" aria-label="确认重启运行服务" className="space-y-2 rounded-md border border-ds-border p-3 text-[13px]">
      <p>已优先尝试健康重连。若需强制重启，系统会先确认无运行中或排队的回答；有正在进行的回答时不会强制终止。</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => void run(confirmForceRestart)}>强制重启</button>
        <button className={button} disabled={busy} onClick={() => setRestartConfirm(false)}>取消</button>
      </div>
    </div>}
    {uninstallConfirm && <div role="dialog" aria-label="确认打开系统卸载" className="space-y-2 rounded-md border border-ds-border p-3 text-[13px]">
      <p>即将打开 Windows 应用卸载管理（ms-settings:appsfeatures）。以上列出的案件、材料、凭据与本地历史将保留，本页不会执行任何删除。</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => void run(openSystemUninstall)}>前往系统卸载</button>
        <button className={button} disabled={busy} onClick={() => setUninstallConfirm(false)}>取消</button>
      </div>
    </div>}
    {error && <div role="alert" className="flex flex-wrap items-center gap-2 text-[13px] text-ds-ink"><span>{error}</span><button className={button} disabled={busy} onClick={() => void run(loadSummary)}>重试</button></div>}
    {notice && <p role="status" className="text-[13px] text-ds-muted">{notice}</p>}
  </section>
}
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
    <MaintenanceSummarySection />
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
