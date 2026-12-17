import { useEffect, useState, type ReactElement } from 'react'
import { buildPkulawMcpConfig, buildWkMcpConfig, buildQccMcpConfig, buildTycMcpConfig } from './PluginMarketplaceView'
import { PRODUCT_MCP_CARDS, buildProductMcpServerConfig } from '../lib/product-mcp-catalog'
import { SecretInput } from './settings-controls'

type Server = Record<string, any>
type Document = Record<string, any> & { servers: Record<string, Server> }
type Preset = { id: string; name: string; description: string; help: string; build: (token: string) => Record<string, unknown>; needsToken?: boolean }
const presets: Preset[] = [
  { id: 'pkulaw', name: '北大法宝', description: '法规、案例与法条检索', help: 'https://mcp.pkulaw.com/docs', build: buildPkulawMcpConfig },
  { id: 'wk', name: '威科先行', description: '法规、案例与法律引用核对', help: 'https://mcp.wkinfo.com.cn/docs', build: buildWkMcpConfig },
  { id: 'qcc', name: '企查查', description: '企业、风险与司法信息', help: 'https://agent.qcc.com/guide', build: buildQccMcpConfig },
  { id: 'tyc', name: '天眼查', description: '企业信息与风险查询', help: 'https://github.com/tyc-tech/tyc-cli', build: buildTycMcpConfig },
  // P12-W23：元典/爱小律/OpenAgreements 三卡与插件目录共享同一常量模块（勿两处各写）。
  // default disabled；未配置凭据时只显示提示，启用后才会真实连接。
  ...PRODUCT_MCP_CARDS.map((card): Preset => ({
    id: card.id,
    name: card.name,
    description: card.description,
    help: card.source,
    needsToken: card.needsToken,
    build: (token: string) => buildProductMcpServerConfig(card, token)
  }))
]
const services: Record<string, string> = { 'pkulaw-law-keyword': '法规关键词', 'pkulaw-case-keyword': '案例关键词', 'pkulaw-law-search': '法规检索', 'pkulaw-case-semantic-search': '案例语义检索', 'pkulaw-law-item-keyword': '法条关键词', 'pkulaw-law-recognition': '法规识别', 'pkulaw-case-number-recognition': '案号识别', 'pkulaw-citation-validator': '引用核对', 'pkulaw-doc-link': '原文链接', 'wk-integrated': '综合服务', 'qcc-company': '企业信息', 'qcc-risk': '企业风险', 'qcc-legal-regulation': '法规', 'qcc-legal-case': '案例', 'qcc-tender': '招投标', 'tyc-mcp': '企业信息服务', 'yuandian-open-platform': '元典开放平台', 'aixllaw': '爱小律', 'open-agreements': 'OpenAgreements 合同模板' }
const button = 'rounded-md border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-ink hover:bg-ds-hover disabled:opacity-40'
const input = 'w-full min-w-0 rounded-md border border-ds-border bg-ds-card px-3 py-2 text-[13px] text-ds-ink'
const enabled = (server: Server): boolean => server.enabled !== false && server.disabled !== true
export function parseGatewayMcp(content: string): Document {
  const value = content.trim() ? JSON.parse(content) : { enabled: false, servers: {} }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !value.servers || typeof value.servers !== 'object' || Array.isArray(value.servers)) throw new Error('连接配置须包含 servers 对象，请在高级设置中核对。')
  return value
}
const auth = (server: Server): string => String(Object.entries(server.headers || {}).find(([key]) => key.toLowerCase() === 'authorization')?.[1] || '').replace(/^Bearer\s+/i, '')
export type McpExposureLabel = '未配置' | '已配置' | '已连接' | '有权返回' | '未请求'
/** P13-W110：把 ctx.mcpStatus / GET /v1/mcp/servers/status 的多种回执形状归一为 id→记录。 */
export function normalizeMcpStatusSource(source: unknown): Record<string, Server> | null {
  if (!source || typeof source !== 'object') return null
  const record = source as Record<string, any>
  const rows = Array.isArray(source) ? source : Array.isArray(record.servers) ? record.servers : Array.isArray(record.statuses) ? record.statuses : null
  if (rows) {
    const map: Record<string, Server> = {}
    for (const row of rows) {
      if (row && typeof row === 'object' && typeof row.id === 'string') map[row.id] = row as Server
    }
    return map
  }
  if (record.servers && typeof record.servers === 'object' && !Array.isArray(record.servers)) return record.servers as Record<string, Server>
  if (record.statuses && typeof record.statuses === 'object' && !Array.isArray(record.statuses)) return record.statuses as Record<string, Server>
  return record as Record<string, Server>
}
/** P13-W110（K0118/K0061）：未配置 / 已配置未连 / 已连接 / 实际有权返回 四态；缺状态记录或字段缺失=未请求，不假报。 */
export function mcpExposureState({ id, configured, record, tools }: { id: string; configured: boolean; record?: Server | null; tools?: Server[] }): McpExposureLabel {
  if (!configured) return '未配置'
  if (!record || typeof record !== 'object') return '未请求'
  const status = typeof record.status === 'string' ? record.status.trim().toLowerCase() : ''
  const hasResult = record.authorized === true || record.actualResult === true || record.hasResult === true || record.lastCall === 'success'
    || (Array.isArray(tools) && tools.some(tool => tool && tool.serverId === id && tool.lastCall === 'success'))
  if (status === 'connected' || status === 'available') return hasResult ? '有权返回' : '已连接'
  if (status === 'authorized' || status === 'returned' || status === 'has_result' || status === 'result') return '有权返回'
  if (['configured', 'disabled', 'error', 'deferred', 'pending', 'connecting', 'not_connected', 'unavailable'].includes(status)) return '已配置'
  if (status === 'unconfigured') return '未配置'
  return hasResult ? '有权返回' : '未请求'
}
export function McpSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const [selected, setSelected] = useState<Record<string, string>>({}), [tokens, setTokens] = useState<Record<string, string>>({}), [visible, setVisible] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [diagnostics, setDiagnostics] = useState<Server[]>([])
  const [tools, setTools] = useState<Server[]>([])
  const [targets, setTargets] = useState<Record<string, string>>({})
  const [custom, setCustom] = useState({ name: '', url: '', token: '' }), [remove, setRemove] = useState('')
  const [remoteStatus, setRemoteStatus] = useState<Record<string, Server> | null>(null)
  let document: Document, parseError = ''
  try { document = parseGatewayMcp(ctx.mcpConfigText || '') } catch (e) { document = { enabled: false, servers: {} }; parseError = e instanceof Error ? e.message : String(e) }
  useEffect(() => { setVisible({}); setDiagnostics([]); setTools([]); setNotice('') }, [ctx.mcpConfigText])
  useEffect(() => {
    const clear = (): void => { setTokens({}); setVisible({}); setTools([]); setDiagnostics([]); setNotice(''); setCustom({ name: '', url: '', token: '' }); void ctx.loadMcpConfig() }
    window.addEventListener('juscite:access-changed', clear)
    return () => window.removeEventListener('juscite:access-changed', clear)
  }, [ctx.loadMcpConfig])
  const act = async (work: () => Promise<void>): Promise<void> => { setBusy(true); setError(''); setNotice(''); try { await work() } catch (e) { setError(e instanceof Error ? e.message : '连接操作未完成') } finally { setBusy(false) } }
  const request = async (path: string, body?: object): Promise<any> => {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let value: any
    try { value = JSON.parse(response.body || '{}') } catch { throw new Error('本机连接诊断返回无法读取的结果。') }
    if (!response.ok) throw new Error(response.status === 401 ? '配置已保存；访问保护要求重新登录后才能测试。' : value.error?.message || value.message || value.error || '本机连接诊断不可用')
    return value
  }
  const suppliedStatus = ctx.mcpStatus !== undefined && ctx.mcpStatus !== null
  useEffect(() => {
    setRemoteStatus(null)
    if (suppliedStatus) return
    if (typeof window === 'undefined' || (!window.jusciteRuntimeRequest && !window.dsGui?.runtimeRequest)) return
    let cancelled = false
    void (async () => {
      try {
        const value = await request('/v1/mcp/servers/status')
        if (!cancelled) setRemoteStatus(normalizeMcpStatusSource(value))
      } catch { /* 状态端点未就绪：保持缺状态（显示「未请求」），不假报已连接。 */ }
    })()
    return () => { cancelled = true }
  }, [suppliedStatus, ctx.mcpConfigText])
  const readCatalog = async (): Promise<Server[]> => {
    const catalog = await request('/v1/runtime/mcp/catalog')
    if (!Array.isArray(catalog.servers)) throw new Error('MCP 目录缺少服务器状态，未报告连接成功。')
    setDiagnostics(catalog.servers)
    setTools(Array.isArray(catalog.tools) ? catalog.tools.filter((tool: Server) => tool.transport !== 'plugin') : [])
    return catalog.servers
  }
  const persist = async (next: Document): Promise<void> => {
    if (parseError) throw new Error(parseError)
    setTools([]); setDiagnostics([])
    if (!await ctx.saveMcpConfig(JSON.stringify(next, null, 2))) throw new Error('配置保存或重新连接未完成，请核对上方提示。')
  }
  const update = async (id: string, original: Server, mode: 'save' | 'on' | 'off' | 'test', rawAuth = false): Promise<void> => {
    const server = { ...original }
    if (tokens[id] !== undefined) {
      server.headers = Object.fromEntries(Object.entries(server.headers || {}).filter(([key]) => key.toLowerCase() !== 'authorization'))
      const token = tokens[id].trim().replace(/^Bearer\s+/i, '').trim()
      if (token) server.headers.Authorization = rawAuth ? token : 'Bearer ' + token
    }
    if (mode !== 'save') { server.enabled = mode !== 'off'; delete server.disabled }
    const next = { ...document, ...(mode === 'on' || mode === 'test' ? { enabled: true } : {}), servers: { ...document.servers, [id]: server } }
    await persist(next)
    setTokens(old => { const next = { ...old }; delete next[id]; return next })
    if (mode === 'test') {
      await request('/v1/runtime/mcp/refresh', {})
      const end = Date.now() + 30_000
      let row: Server | undefined
      do {
        row = (await readCatalog()).find(value => value.id === id)
        if (row && ['connected', 'error', 'disabled'].includes(row.status)) break
        await new Promise(done => setTimeout(done, 200))
      } while (Date.now() < end)
      if (row?.status !== 'connected') throw new Error(row?.lastError || '连接尚未就绪，请检查隐私保护、地址和凭据后再试。')
      setNotice(`${String(server.name || services[id] || id)}连接成功，实际读取 ${row.toolCount ?? 0} 个工具；未调用业务查询。`)
      void ctx.refreshJusciteDiagnostics()
    } else setNotice(mode === 'off' ? '连接已停用并重新连接。' : mode === 'on' ? '连接已启用；请测试实际服务状态。' : '连接配置已保存在本机，已重新连接。')
  }
  const connection = (id: string, server: Server, label: string, rawAuth = false): ReactElement => {
    const diagnostic = diagnostics.find(row => row.id === id) || ctx.toolDiagnostics?.mcpServers?.find((row: Server) => row.id === id), exists = Object.hasOwn(document.servers, id)
    const live = exists && enabled(server) && document.enabled !== false && tokens[id] === undefined
    const row = live && diagnostics.find(item => item.id === id)
    const connected = row && row.status === 'connected' && !row.lastError
    const available = connected ? tools.filter(tool => tool.serverId === id) : []
    const target = targets[id] ?? (id === 'pkulaw-law-item-keyword' || id === 'pkulaw' ? 'search_article' : '')
    const match = available.find(tool => tool.toolName === target)
    const last = match?.lastCall
    return <div data-mcp-connection={id} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[13px] text-ds-muted">{exists ? enabled(server) && document.enabled !== false ? '已启用' : '已停用' : '尚未添加，默认关闭'}{diagnostic?.status === 'connected' ? ` · ${diagnostic.toolCount ?? 0} 个工具` : ''}</span><label className="flex items-center gap-2 text-[13px]"><input type="checkbox" aria-label={'启用' + label} checked={exists && document.enabled !== false && enabled(server)} disabled={busy || ctx.mcpLoading || !!parseError} onChange={e => void act(() => update(id, server, e.target.checked ? 'on' : 'off', rawAuth))} />启用</label></div>
      <p className="break-all text-[12px] text-ds-muted">{server.url || '本机程序 · ' + String(server.command || '')}</p>
      {needsTokenIds.has(id) && !auth(server) && tokens[id] === undefined && server.transport !== 'stdio' && <p className="text-[12px] text-ds-faint">未配置凭据——启用后才会连接。</p>}
      {server.transport !== 'stdio' && <label className="block text-[13px]">{rawAuth ? 'API Key' : builtinIds.has(id) ? 'Bearer Key' : 'Bearer Key（可选）'}<SecretInput value={tokens[id] ?? auth(server)} onChange={value => { setTokens(old => ({ ...old, [id]: value })); setNotice('') }} visible={visible[id] === true} onToggleVisibility={() => setVisible(old => ({ ...old, [id]: !old[id] }))} autoComplete="off" placeholder="粘贴此连接的 Token" showLabel={'显示' + label + '密钥'} hideLabel={'隐藏' + label + '密钥'} /></label>}
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy || ctx.mcpLoading || !!parseError} onClick={() => void act(() => update(id, server, 'save', rawAuth))}>保存{label}</button><button type="button" className={button} disabled={busy || ctx.mcpLoading || !!parseError} onClick={() => void act(() => update(id, server, 'test', rawAuth))}>启用并测试{label}</button>{exists && <button type="button" className={button} disabled={busy} onClick={() => setRemove(id)}>移除{label}</button>}</div>
      <div className="space-y-2 text-[12px] text-ds-muted" data-mcp-capability={id}>
        <p>连接状态 · {connected ? '已连接' : row ? '连接未就绪' : '未核验'}</p>
        <label className="block">目标工具
          <input className={input} aria-label={label + '目标工具'} list={'tools-' + id} value={target} placeholder="选择或输入工具原名"
            onChange={e => setTargets(old => ({ ...old, [id]: e.target.value.trim() }))} />
          <datalist id={'tools-' + id}>{available.map(tool => <option key={tool.toolId} value={tool.toolName} />)}</datalist>
        </label>
        <p>工具目录 · {!connected ? '未核验' : !target ? '未选择工具' : match ? '已列出' : '缺能力，未列出目标工具'}</p>
        <p>本连接最近实调 · {last === 'success' ? '调用成功' : last === 'error' ? '调用失败' : last === 'cancelled' ? '已取消' : '未调用'}</p>
        <p data-mcp-exposure-modes={id}>暴露方式 · {[...new Set(tools.filter(tool => tool.serverId === id && typeof tool.exposure === 'string').map(tool => String(tool.exposure)))].join(' / ') || '未请求'}</p>
        <button className={button} type="button" disabled={!live || busy || !!parseError}
          onClick={() => void act(async () => { setTools([]); setDiagnostics([]); await readCatalog() })}>刷新目录与实调记录</button>
        <p>仅查看本机目录和已授权调用的结果，不发起查询。检索需另行确认，可能扣费。</p>
      </div>
      {diagnostic?.lastError && <p className="break-words text-[12px] text-ds-muted">{diagnostic.lastError}</p>}
      {remove === id && <div className="flex flex-wrap items-center gap-2 text-[13px]"><span>移除此连接及本机保存的凭据？</span><button type="button" className={button} disabled={busy} onClick={() => void act(async () => { const servers = { ...document.servers }; delete servers[id]; await persist({ ...document, servers }); setRemove(''); setNotice('连接已移除，其他连接保留。') })}>确认移除连接</button><button type="button" className={button} onClick={() => setRemove('')}>取消移除连接</button></div>}
    </div>
  }
  const builtinIds = new Set(presets.flatMap(preset => Object.keys(preset.build('').servers as object)))
  const statusMap = suppliedStatus ? normalizeMcpStatusSource(ctx.mcpStatus) : remoteStatus
  const statusFor = (id: string): Server | null => {
    if (statusMap) {
      if (!Object.hasOwn(statusMap, id)) return null
      const row: any = statusMap[id]
      return typeof row === 'string' ? { id, status: row } : row && typeof row === 'object' ? row : null
    }
    return diagnostics.find(item => item.id === id) || ctx.toolDiagnostics?.mcpServers?.find((item: Server) => item.id === id) || null
  }
  const exposureBadge = (id: string, configured: boolean): ReactElement => {
    const label = mcpExposureState({ id, configured, record: statusFor(id), tools })
    return <span data-mcp-exposure={id} className="rounded border border-ds-border px-1.5 py-0.5 text-[11px] text-ds-muted">{label}</span>
  }
  // P12-W23：api_key 必填的三卡（元典/爱小律）——未配 Key 时显示「未配置凭据」提示。
  const needsTokenIds = new Set(presets.filter(preset => preset.needsToken === true).flatMap(preset => Object.keys(preset.build('').servers as object)))
  const addCustom = async (): Promise<void> => {
    const name = custom.name.trim(), url = custom.url.trim(); if (!name) throw new Error('请填写连接名称。')
    let parsed: URL; try { parsed = new URL(url) } catch { throw new Error('请填写有效的 MCP HTTP 地址。') }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('MCP 地址须为 HTTP/HTTPS，凭据请填在独立密钥框。')
    const id = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom-' + Date.now()
    if (Object.hasOwn(document.servers, id)) throw new Error('已有同名连接，请编辑原连接或更换名称。')
    await persist({ ...document, servers: { ...document.servers, [id]: { name, enabled: false, transport: 'streamable-http', url, headers: custom.token.trim() ? { Authorization: 'Bearer ' + custom.token.trim().replace(/^Bearer\s+/i, '') } : {}, trustScope: 'user', timeoutMs: 30000 } } })
    setCustom({ name: '', url: '', token: '' }); setNotice('自定义连接已保存在本机，默认关闭；可按需启用并测试。')
  }
  return <div data-mcp-gateway className="space-y-5">
    <p className="text-[13px] leading-6 text-ds-muted">凭据仅保存在本机。新增连接默认关闭；测试会启用所选连接并重新连接，进行中的模型任务会中止。隐私保护开启时禁止外发，访问保护开启时重连后请重新登录。</p>
    {(parseError || error) && <p role="alert" className="break-words border-l-2 border-ds-danger p-3 text-[13px] text-ds-ink">{parseError || error}</p>}
    {ctx.mcpNotice && <p role={ctx.mcpNotice.tone === 'error' ? 'alert' : 'status'} className="text-[13px] text-ds-muted">{ctx.mcpNotice.message}</p>}
    {notice && <p role="status" className="bg-ds-subtle p-3 text-[13px] text-ds-ink">{notice}</p>}
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">{presets.map(preset => {
      const defaults = preset.build('').servers as Record<string, Server>, ids = Object.keys(defaults), id = selected[preset.id] || ids.find(id => Object.hasOwn(document.servers, id)) || ids[0], server = document.servers[id] || defaults[id]
      return <section key={preset.id} aria-label={preset.name + '连接器'} className="min-w-0 space-y-3 rounded-md border border-ds-border p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-[15px] font-semibold text-ds-ink">{preset.name}</h2>{exposureBadge(id, Object.hasOwn(document.servers, id))}</div><p className="mt-1 text-[12px] text-ds-muted">{preset.description}</p></div><div className="text-right"><span className="block text-[11px] text-ds-faint">来源：内置预设</span><a className="text-[12px] text-ds-muted underline" href={preset.help} target="_blank" rel="noreferrer">申请 Token · 官方说明</a></div></div>{ids.length > 1 && <label className="block text-[13px]">服务<select aria-label={preset.name + '服务'} className={input} value={id} disabled={busy} onChange={e => { setNotice(''); setSelected(old => ({ ...old, [preset.id]: e.target.value })) }}>{ids.map(id => <option key={id} value={id}>{services[id] || id}{Object.hasOwn(document.servers, id) ? ' · 已添加' : ''}</option>)}</select></label>}{connection(id, server, preset.name, preset.id === 'tyc')}</section>
    })}</div>
    <section aria-label="自定义 MCP 连接" className="space-y-4 rounded-md border border-ds-border p-4"><h2 className="text-[15px] font-semibold text-ds-ink">自定义 MCP Server</h2><p className="text-[13px] text-ds-muted">连接支持 Streamable HTTP 的服务。名称与地址由你提供，Bearer Key 可留空。</p><div className="grid gap-3 sm:grid-cols-2"><label className="text-[13px]">连接名称<input aria-label="自定义MCP名称" className={input} value={custom.name} onChange={e => setCustom({ ...custom, name: e.target.value })} /></label><label className="text-[13px]">Server URL<input aria-label="自定义MCP地址" className={input} value={custom.url} onChange={e => setCustom({ ...custom, url: e.target.value })} placeholder="https://你的服务/mcp" /></label></div><label className="block text-[13px]">Bearer Key（可选）<SecretInput value={custom.token} onChange={token => setCustom({ ...custom, token })} visible={visible.custom === true} onToggleVisibility={() => setVisible(old => ({ ...old, custom: !old.custom }))} showLabel="显示自定义密钥" hideLabel="隐藏自定义密钥" autoComplete="off" /></label><button type="button" className={button} disabled={busy || ctx.mcpLoading || !!parseError} onClick={() => void act(addCustom)}>保存自定义连接</button></section>
    {Object.entries(document.servers).filter(([id]) => !builtinIds.has(id)).map(([id, server]) => <section key={id} aria-label={'已添加连接' + id} className="space-y-3 rounded-md border border-ds-border p-4"><div className="flex flex-wrap items-center gap-2"><h2 className="text-[15px] font-semibold text-ds-ink">{server.name || id}</h2>{exposureBadge(id, true)}</div>{connection(id, server, String(server.name || id))}</section>)}
    <details className="rounded-md border border-ds-border p-4"><summary className="cursor-pointer text-[13px] text-ds-muted">外部工具高级设置</summary><p className="my-3 text-[12px] leading-6 text-ds-muted">保留原生 stdio、SSE 和 Streamable HTTP 配置。编辑会覆盖本机连接文件，请核对每个连接；保存会重新连接。</p><textarea aria-label="MCP 配置 JSON" rows={12} className={input + ' font-mono'} value={ctx.mcpConfigText} onChange={e => ctx.setMcpConfigText(e.target.value)} /><div className="mt-3 flex flex-wrap gap-2"><button type="button" className={button} disabled={busy || ctx.mcpBusy} onClick={() => void act(async () => { if (!await ctx.saveMcpConfig(ctx.mcpConfigText)) throw new Error('配置未完成保存和重新连接。') })}>保存并重新连接</button><button type="button" className={button} disabled={busy} onClick={() => void ctx.loadMcpConfig()}>重新读取本机配置</button></div></details>
  </div>
}
