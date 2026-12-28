import { useEffect, useState, type ReactElement } from 'react'
import { buildPkulawMcpConfig, buildWkMcpConfig, buildQccMcpConfig, buildTycMcpConfig } from './PluginMarketplaceView'
import { PRODUCT_MCP_CARDS, buildProductMcpServerConfig } from '../lib/product-mcp-catalog'
import { CONNECTOR_EXTRA_PRESETS, CONNECTOR_SERVICE_LABELS, buildYuandianEndpointsConfig } from '../lib/connector-mcp-catalog'
import { STANDARD_MCP_PRESETS, STANDARD_MCP_SERVICE_LABELS } from '../lib/standard-mcp-catalog'
import { SecretInput } from './settings-controls'

type Server = Record<string, any>
type Document = Record<string, any> & { servers: Record<string, Server> }
type Preset = { id: string; name: string; description: string; help: string; build: (token: string) => Record<string, unknown>; needsToken?: boolean; supportsOauth?: boolean }
type LocalDraft = { name: string; command: string; args: string }
type CustomDraft = { name: string; url: string; token: string }
type ActFn = (work: () => Promise<void>) => Promise<void>
const presets: Preset[] = [
  { id: 'pkulaw', name: '北大法宝', description: '法规、案例与法条检索', help: 'https://mcp.pkulaw.com/docs', build: buildPkulawMcpConfig },
  { id: 'wk', name: '威科先行', description: '法规、案例与法律引用核对（支持 OAuth 授权登录）', help: 'https://mcp.wkinfo.com.cn/docs', build: buildWkMcpConfig, supportsOauth: true },
  { id: 'qcc', name: '企查查', description: '企业、风险与司法信息', help: 'https://agent.qcc.com/guide', build: buildQccMcpConfig },
  { id: 'tyc', name: '天眼查', description: '企业信息与风险查询', help: 'https://github.com/tyc-tech/tyc-cli', build: buildTycMcpConfig },
  ...PRODUCT_MCP_CARDS.map((card): Preset => ({
    id: card.id,
    name: card.name,
    description: card.description,
    help: card.source,
    needsToken: card.needsToken,
    build: (token: string) => card.id === 'yuandian-open-platform' ? buildYuandianEndpointsConfig(token) : buildProductMcpServerConfig(card, token)
  })),
  ...CONNECTOR_EXTRA_PRESETS,
  ...STANDARD_MCP_PRESETS
]
const builtinIds = new Set(presets.flatMap(preset => Object.keys(preset.build('').servers as object)))
const needsTokenIds = new Set(presets.filter(preset => preset.needsToken === true).flatMap(preset => Object.keys(preset.build('').servers as object)))
const services: Record<string, string> = { 'pkulaw-law-keyword': '法规关键词', 'pkulaw-case-keyword': '案例关键词', 'pkulaw-law-search': '法规检索', 'pkulaw-case-semantic-search': '案例语义检索', 'pkulaw-law-item-keyword': '法条关键词', 'pkulaw-law-recognition': '法规识别', 'pkulaw-case-number-recognition': '案号识别', 'pkulaw-citation-validator': '引用核对', 'pkulaw-doc-link': '原文链接', 'wk-integrated': '综合服务', 'qcc-company': '企业信息', 'qcc-risk': '企业风险', 'qcc-legal-regulation': '法规', 'qcc-legal-case': '案例', 'qcc-tender': '招投标', 'tyc-mcp': '企业信息服务', 'yuandian-open-platform': '元典开放平台', 'aixllaw': '爱小律', 'open-agreements': 'OpenAgreements 合同模板', ...CONNECTOR_SERVICE_LABELS, ...STANDARD_MCP_SERVICE_LABELS }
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
const localEmpty: LocalDraft = { name: '', command: '', args: '[]' }
const customEmpty: CustomDraft = { name: '', url: '', token: '' }

async function mcpRuntimeRequest(path: string, body?: object): Promise<any> {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let value: any
  try { value = JSON.parse(response.body || '{}') } catch { throw new Error('本机连接诊断返回无法读取的结果。') }
  if (!response.ok) throw new Error(response.status === 401 ? '配置已保存；访问保护要求重新登录后才能测试。' : value.error?.message || value.message || value.error || '本机连接诊断不可用')
  return value
}

function useRemoteMcpStatus(suppliedStatus: boolean, configText: string): Record<string, Server> | null {
  const [remoteStatus, setRemoteStatus] = useState<Record<string, Server> | null>(null)
  useEffect(() => {
    setRemoteStatus(null)
    if (suppliedStatus) return
    if (typeof window === 'undefined' || (!window.jusciteRuntimeRequest && !window.dsGui?.runtimeRequest)) return
    let cancelled = false
    void (async () => {
      try {
        const value = await mcpRuntimeRequest('/v1/mcp/servers/status')
        if (!cancelled) setRemoteStatus(normalizeMcpStatusSource(value))
      } catch { /* 状态端点未就绪：保持缺状态（显示「未请求」），不假报已连接。 */ }
    })()
    return () => { cancelled = true }
  }, [suppliedStatus, configText])
  return remoteStatus
}

function applyServerUpdate(original: Server, tokenInput: string | undefined, mode: 'save' | 'on' | 'off' | 'test', rawAuth: boolean): Server {
  const server = { ...original }
  if (tokenInput !== undefined) {
    server.headers = Object.fromEntries(Object.entries(server.headers || {}).filter(([key]) => key.toLowerCase() !== 'authorization'))
    const token = tokenInput.trim().replace(/^Bearer\s+/i, '').trim()
    if (token) server.headers.Authorization = rawAuth ? token : 'Bearer ' + token
  }
  if (mode !== 'save') { server.enabled = mode !== 'off'; delete server.disabled }
  return server
}

function buildCustomServerEntry(custom: CustomDraft, doc: Document): { id: string; entry: Server } {
  const name = custom.name.trim(), url = custom.url.trim()
  if (!name) throw new Error('请填写连接名称。')
  let parsed: URL
  try { parsed = new URL(url) } catch { throw new Error('请填写有效的 MCP HTTP 地址。') }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('MCP 地址须为 HTTP/HTTPS，凭据请填在独立密钥框。')
  const id = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom-' + Date.now()
  if (Object.hasOwn(doc.servers, id)) throw new Error('已有同名连接，请编辑原连接或更换名称。')
  const entry = { name, enabled: false, transport: 'streamable-http', url, headers: custom.token.trim() ? { Authorization: 'Bearer ' + custom.token.trim().replace(/^Bearer\s+/i, '') } : {}, trustScope: 'user', timeoutMs: 30000 }
  return { id, entry }
}

function ChartTable({ ctx, request, act, busy }: { ctx: Record<string, any>; request: (path: string, body: object) => Promise<any>; act: ActFn; busy: boolean }): ReactElement {
  const [source, setSource] = useState(''), [table, setTable] = useState('')
  const [output, setOutput] = useState<{ image: string; raw: string; format: string }>()
  const threadId = ctx.mcpThreadId
  useEffect(() => () => { if (output) { URL.revokeObjectURL(output.image); URL.revokeObjectURL(output.raw) } }, [output])
  useEffect(() => { setOutput(undefined); setSource(''); setTable('') }, [threadId])
  const render = async (format: 'svg' | 'png'): Promise<void> => {
    setOutput(undefined)
    if (!threadId || !source.trim()) throw Error('请先打开会话并填写材料来源。')
    const lines = table.trim().split(/\r?\n/)
    if (lines.length < 2 || lines.length > 201) throw Error('请粘贴表头及 1 至 200 行数据。')
    const split = (line: string): string[] => line.split(/\t|,|，/).map(v => v.trim())
    const headers = split(lines.shift()!)
    if (headers.length !== 2 || headers[0] === headers[1] || headers.some(v => !v || v.length > 48 || /[<>&]/.test(v) || v in Object.prototype)) throw Error('需要两个不同的列名。')
    const [x, y] = headers as [string, string]
    const values = lines.map((line, i) => {
      const row = split(line)
      if (row.length !== 2 || !row[0] || row[0].length > 80 || /[<>&]/.test(row[0]) || !/^-?\d+(?:\.\d+)?$/.test(row[1]) || Math.abs(Number(row[1])) > Number.MAX_SAFE_INTEGER) throw Error('请检查表格第 ' + (i + 2) + ' 行的标签和数值。')
      return { [x]: row[0], [y]: Number(row[1]) }
    })
    if (new Set(values.map(v => v[x])).size !== values.length) throw Error('标签重复，请先区分各行。')
    const args = { data: { values }, semantic_types: { [x]: 'Category', [y]: 'Quantity' }, chart_spec: { chartType: 'Bar Chart', encodings: { x: { field: x }, y: { field: y } } }, backend: 'echarts', format }
    const reply = await request('/v1/runtime/mcp/call', { threadId, toolId: 'flint-chart/render_chart', arguments: args })
    if ((ctx.getMcpThreadId ? ctx.getMcpThreadId() : threadId) !== threadId || reply.isError || reply.serverId !== 'flint-chart') throw Error('图表未生成，请检查会话与调用授权。')
    const svg = reply.result?.content?.find((v: Server) => v.text?.startsWith('<svg'))?.text
    const png = reply.result?.content?.find((v: Server) => v.type === 'image' && v.mimeType === 'image/png')?.data
    const blob = format === 'svg' && svg && !/<(?:script|foreignObject|image)\b|\son\w+=/i.test(svg)
      ? new Blob([svg], { type: 'image/svg+xml' })
      : format === 'png' && png?.startsWith('iVBORw0KGgo') ? new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }) : null
    if (!blob) throw Error('未收到可用的图像。')
    const raw = new Blob([JSON.stringify({ source, table, values, format, tool: reply.toolId }, null, 2)], { type: 'application/json' })
    setOutput({ image: URL.createObjectURL(blob), raw: URL.createObjectURL(raw), format })
  }
  return <div data-chart-table className="space-y-2 text-[13px]">
    <p>粘贴两列表格，首行为表头，用制表符或逗号分隔。第一列为标签，第二列为数值。表格通过当前会话的本机工具处理，来源仅用于导出。</p>
    <input className={input} disabled={busy} aria-label="材料来源" placeholder="材料来源及页码" value={source} onChange={e => { setSource(e.target.value); setOutput(undefined) }} />
    <textarea rows={6} disabled={busy} className={input} aria-label="图表数据" value={table} placeholder={'季度,收支\n第一季度,120'} onChange={e => { setTable(e.target.value); setOutput(undefined) }} />
    {(['svg', 'png'] as const).map(f => <button key={f} type="button" className={button} disabled={busy} onClick={() => void act(() => render(f))}>生成 {f.toUpperCase()}</button>)}
    {output && <div className="space-y-2"><img src={output.image} className="max-w-full" alt={source} /><a className={button} href={output.image} download={'图表.' + output.format}>下载图表</a> <a className={button} href={output.raw} download="来源与原始数值.json">下载来源与数值</a></div>}
  </div>
}

function FlintChartSection({ ctx, doc, busy, parseError, verified, setVerified, act, readCatalog }: { ctx: Record<string, any>; doc: Document; busy: boolean; parseError: string; verified: string; setVerified: (v: string) => void; act: ActFn; readCatalog: () => Promise<Server[]> }): ReactElement {
  return <section data-bundled-flint aria-label="随包图表" className="space-y-3 rounded-md border border-ds-border p-4">
    <h2 className="text-[15px] font-semibold">本机图表 · Flint Chart</h2>
    <p className="text-[13px] text-ds-muted">仅使用随包程序（离线可用，不运行 npx/npm）。请等待当前任务结束。启用时将重新连接运行时并核验工具。</p>
    <button data-enable-bundled-flint type="button" className={button} disabled={busy || !!parseError} onClick={() => void act(async () => {
      setVerified('')
      if (ctx.mcpConfigDirty || ctx.mcpBusy || ctx.mcpLoading) throw Error('请先保存或取消配置编辑。')
      if (ctx.canRestartMcp && !await ctx.canRestartMcp()) throw Error('请完成身份验证并等待当前任务结束后再启用。')
      const result = await window.dsGui.installOptionalMcpPackage('flint-chart')
      if (!result.ok) throw Error(result.message)
      await ctx.loadMcpConfig()
      await readCatalog()
      setVerified(result.version)
    })}>启用并核验随包图表</button>
    {verified && doc.enabled && doc.servers['flint-chart']?.enabled && <><p role="status">已核验 {verified} · 9 个工具</p><ChartTable ctx={ctx} request={mcpRuntimeRequest} busy={busy} act={act} /></>}
  </section>
}

function LocalStdioSection({ doc, local, setLocal, busy, parseError, act, persist }: { doc: Document; local: LocalDraft; setLocal: (v: LocalDraft) => void; busy: boolean; parseError: string; act: ActFn; persist: (next: Document) => Promise<void> }): ReactElement {
  return <section data-local-stdio aria-label="新增本机程序" className="space-y-3 rounded-md border border-ds-border p-4">
    <h2 className="text-[15px] font-semibold">本机程序 · stdio</h2>
    <p className="text-[13px] text-ds-muted">仅配置已安装且信任的程序。参数逐项传递，不要填写密钥。</p>
    {(['name', 'command', 'args'] as const).map((k, i) => <input key={k} className={input} disabled={busy} aria-label={['程序名称', '程序绝对路径', '参数 JSON 数组'][i]} placeholder={['程序名称', '程序绝对路径', '参数 JSON 数组'][i]} value={local[k]} onChange={e => setLocal({ ...local, [k]: e.target.value })} />)}
    <button className={button} type="button" disabled={busy || !!parseError} onClick={() => void act(async () => {
      const name = local.name.trim(), command = local.command.trim(), id = 'local-' + name.replace(/[^a-zA-Z0-9_-]/g, '-')
      if (!name || Object.hasOwn(doc.servers, id)) throw Error('请填写不重复的程序名。')
      if (!/^[a-z]:[\\/].+\.exe$/i.test(command) || /[\\/](?:npx|npm)\.exe$/i.test(command)) throw Error('请指定本机程序的完整 exe 路径。')
      const args = JSON.parse(local.args || '[]')
      if (!Array.isArray(args) || args.some(a => typeof a !== 'string')) throw Error('参数必须是字符串数组。')
      await persist({ ...doc, servers: { ...doc.servers, [id]: { name, command, args, transport: 'stdio', enabled: false, trustScope: 'user' } } })
      setLocal(localEmpty)
    })}>保存本机连接（默认关闭）</button>
    <button data-cancel-local-edit className={button} type="button" disabled={busy} onClick={() => setLocal(localEmpty)}>取消编辑</button>
  </section>
}

function CustomMcpSection({ custom, setCustom, visible, setVisible, busy, loading, parseError, act, onAdd }: { custom: CustomDraft; setCustom: (v: CustomDraft) => void; visible: Record<string, boolean>; setVisible: (fn: (old: Record<string, boolean>) => Record<string, boolean>) => void; busy: boolean; loading: boolean; parseError: string; act: ActFn; onAdd: () => Promise<void> }): ReactElement {
  return <section aria-label="自定义 MCP 连接" className="space-y-4 rounded-md border border-ds-border p-4">
    <h2 className="text-[15px] font-semibold text-ds-ink">自定义 MCP Server</h2>
    <p className="text-[13px] text-ds-muted">连接支持 Streamable HTTP 的服务。名称与地址由你提供，Bearer Key 可留空。</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-[13px]">连接名称<input aria-label="自定义MCP名称" className={input} value={custom.name} onChange={e => setCustom({ ...custom, name: e.target.value })} /></label>
      <label className="text-[13px]">Server URL<input aria-label="自定义MCP地址" className={input} value={custom.url} onChange={e => setCustom({ ...custom, url: e.target.value })} placeholder="https://你的服务/mcp" /></label>
    </div>
    <label className="block text-[13px]">Bearer Key（可选）<SecretInput value={custom.token} onChange={token => setCustom({ ...custom, token })} visible={visible.custom === true} onToggleVisibility={() => setVisible(old => ({ ...old, custom: !old.custom }))} showLabel="显示自定义密钥" hideLabel="隐藏自定义密钥" autoComplete="off" /></label>
    <button type="button" className={button} disabled={busy || loading || !!parseError} onClick={() => void act(onAdd)}>保存自定义连接</button>
  </section>
}

type ConnectionPanelProps = {
  id: string; server: Server; label: string; rawAuth?: boolean; supportsOauth?: boolean
  ctx: Record<string, any>; doc: Document; busy: boolean; parseError: string
  tokens: Record<string, string>; setTokens: (fn: (old: Record<string, string>) => Record<string, string>) => void
  visible: Record<string, boolean>; setVisible: (fn: (old: Record<string, boolean>) => Record<string, boolean>) => void
  diagnostics: Server[]; tools: Server[]; targets: Record<string, string>; setTargets: (fn: (old: Record<string, string>) => Record<string, string>) => void
  remove: string; setRemove: (v: string) => void; setNotice: (v: string) => void; setTools: (v: Server[]) => void; setDiagnostics: (v: Server[]) => void
  act: ActFn; readCatalog: () => Promise<Server[]>; persist: (next: Document) => Promise<void>
  update: (id: string, original: Server, mode: 'save' | 'on' | 'off' | 'test', rawAuth?: boolean) => Promise<void>
  startOauthLogin: (id: string, server: Server, label: string) => Promise<void>
}

function McpConnectionPanel({ id, server, label, rawAuth = false, supportsOauth = false, ctx, doc, busy, parseError, tokens, setTokens, visible, setVisible, diagnostics, tools, targets, setTargets, remove, setRemove, setNotice, setTools, setDiagnostics, act, readCatalog, persist, update, startOauthLogin }: ConnectionPanelProps): ReactElement {
  const diagnostic = diagnostics.find(row => row.id === id) || ctx.toolDiagnostics?.mcpServers?.find((row: Server) => row.id === id)
  const exists = Object.hasOwn(doc.servers, id)
  const live = exists && enabled(server) && doc.enabled !== false && tokens[id] === undefined
  const row = live && diagnostics.find(item => item.id === id)
  const connected = row && row.status === 'connected' && !row.lastError
  const available = connected ? tools.filter(tool => tool.serverId === id) : []
  const target = targets[id] ?? (id === 'pkulaw-law-item-keyword' || id === 'pkulaw' ? 'search_article' : '')
  const match = available.find(tool => tool.toolName === target)
  const last = match?.lastCall
  return <div data-mcp-connection={id} className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[13px] text-ds-muted">{exists ? enabled(server) && doc.enabled !== false ? '已启用' : '已停用' : '尚未添加，默认关闭'}{diagnostic?.status === 'connected' ? ` · ${diagnostic.toolCount ?? 0} 个工具` : ''}</span><label className="flex items-center gap-2 text-[13px]"><input type="checkbox" aria-label={'启用' + label} checked={exists && doc.enabled !== false && enabled(server)} disabled={busy || ctx.mcpLoading || !!parseError} onChange={e => void act(() => update(id, server, e.target.checked ? 'on' : 'off', rawAuth))} />启用</label></div>
    <p className="break-all text-[12px] text-ds-muted">{server.url || '本机程序 · ' + String(server.command || '')}</p>
    {needsTokenIds.has(id) && !auth(server) && tokens[id] === undefined && server.transport !== 'stdio' && <p className="text-[12px] text-ds-faint">未配置凭据——启用后才会连接。</p>}
    {server.transport !== 'stdio' && <label className="block text-[13px]">{rawAuth ? 'API Key' : builtinIds.has(id) ? 'Bearer Key' : 'Bearer Key（可选）'}<SecretInput value={tokens[id] ?? auth(server)} onChange={value => { setTokens(old => ({ ...old, [id]: value })); setNotice('') }} visible={visible[id] === true} onToggleVisibility={() => setVisible(old => ({ ...old, [id]: !old[id] }))} autoComplete="off" placeholder="粘贴此连接的 Token" showLabel={'显示' + label + '密钥'} hideLabel={'隐藏' + label + '密钥'} /></label>}
    <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy || ctx.mcpLoading || !!parseError} onClick={() => void act(() => update(id, server, 'save', rawAuth))}>保存{label}</button><button type="button" className={button} disabled={busy || ctx.mcpLoading || !!parseError} onClick={() => void act(() => update(id, server, 'test', rawAuth))}>启用并测试{label}</button>{supportsOauth && <button type="button" className={button} disabled={busy || ctx.mcpLoading || !!parseError} onClick={() => void act(() => startOauthLogin(id, server, label))}>授权登录{label}</button>}{exists && <button type="button" className={button} disabled={busy} onClick={() => setRemove(id)}>移除{label}</button>}</div>
    <div className="space-y-2 text-[12px] text-ds-muted" data-mcp-capability={id}>
      <p>连接状态 · {connected ? '已连接' : row ? '连接未就绪' : '未核验'}</p>
      <label className="block">目标工具
        <input className={input} aria-label={label + '目标工具'} list={'tools-' + id} value={target} placeholder="选择或输入工具原名" onChange={e => setTargets(old => ({ ...old, [id]: e.target.value.trim() }))} />
        <datalist id={'tools-' + id}>{available.map(tool => <option key={tool.toolId} value={tool.toolName} />)}</datalist>
      </label>
      <p>工具目录 · {!connected ? '未核验' : !target ? '未选择工具' : match ? '已列出' : '缺能力，未列出目标工具'}</p>
      <p>本连接最近实调 · {last === 'success' ? '调用成功' : last === 'error' ? '调用失败' : last === 'cancelled' ? '已取消' : '未调用'}</p>
      <p data-mcp-exposure-modes={id}>暴露方式 · {[...new Set(tools.filter(tool => tool.serverId === id && typeof tool.exposure === 'string').map(tool => String(tool.exposure)))].join(' / ') || '未请求'}</p>
      <button className={button} type="button" disabled={!live || busy || !!parseError} onClick={() => void act(async () => { setTools([]); setDiagnostics([]); await readCatalog() })}>刷新目录与实调记录</button>
      <p>仅查看本机目录和已授权调用的结果，不发起查询。检索需另行确认，可能扣费。</p>
    </div>
    {diagnostic?.lastError && <p className="break-words text-[12px] text-ds-muted">{diagnostic.lastError}</p>}
    {remove === id && <div className="flex flex-wrap items-center gap-2 text-[13px]"><span>移除此连接及本机保存的凭据？</span><button type="button" className={button} disabled={busy} onClick={() => void act(async () => { const servers = { ...doc.servers }; delete servers[id]; await persist({ ...doc, servers }); setRemove(''); setNotice('连接已移除，其他连接保留。') })}>确认移除连接</button><button type="button" className={button} onClick={() => setRemove('')}>取消移除连接</button></div>}
  </div>
}

function useMcpActions({ ctx, doc, parseError, tokens, setTokens, setBusy, setError, setNotice, setDiagnostics, setTools, setVerified }: {
  ctx: Record<string, any>; doc: Document; parseError: string; tokens: Record<string, string>
  setTokens: (fn: (old: Record<string, string>) => Record<string, string>) => void
  setBusy: (v: boolean) => void; setError: (v: string) => void; setNotice: (v: string) => void
  setDiagnostics: (v: Server[]) => void; setTools: (v: Server[]) => void; setVerified: (v: string) => void
}) {
  const act: ActFn = async (work) => { setBusy(true); setError(''); setNotice(''); try { await work() } catch (e) { setError(e instanceof Error ? e.message : '连接操作未完成') } finally { setBusy(false) } }
  const readCatalog = async (): Promise<Server[]> => {
    const catalog = await mcpRuntimeRequest('/v1/runtime/mcp/catalog')
    if (!Array.isArray(catalog.servers)) throw new Error('MCP 目录缺少服务器状态，未报告连接成功。')
    setDiagnostics(catalog.servers)
    setTools(Array.isArray(catalog.tools) ? catalog.tools.filter((tool: Server) => tool.transport !== 'plugin') : [])
    return catalog.servers
  }
  const persist = async (next: Document): Promise<void> => {
    if (parseError) throw new Error(parseError)
    setTools([]); setDiagnostics([]); setVerified('')
    if (!await ctx.saveMcpConfig(JSON.stringify(next, null, 2))) throw new Error('配置保存或重新连接未完成，请核对上方提示。')
  }
  const update = async (id: string, original: Server, mode: 'save' | 'on' | 'off' | 'test', rawAuth = false): Promise<void> => {
    const server = applyServerUpdate(original, tokens[id], mode, rawAuth)
    await persist({ ...doc, ...(mode === 'on' || mode === 'test' ? { enabled: true } : {}), servers: { ...doc.servers, [id]: server } })
    setTokens(old => { const next = { ...old }; delete next[id]; return next })
    if (mode === 'test') {
      await mcpRuntimeRequest('/v1/runtime/mcp/refresh', {})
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
  const startOauthLogin = async (id: string, server: Server, label: string): Promise<void> => {
    const issuer = typeof server.oauth?.issuer === 'string' && server.oauth.issuer ? server.oauth.issuer : (typeof server.url === 'string' ? new URL(server.url).origin : '')
    const withOauth = { ...server, enabled: true, oauth: { ...(server.oauth || {}), ...(issuer ? { issuer } : {}) } }
    if (!Object.hasOwn(doc.servers, id) || !doc.servers[id]?.oauth?.issuer) await persist({ ...doc, enabled: true, servers: { ...doc.servers, [id]: withOauth } })
    const res = await mcpRuntimeRequest('/v1/runtime/mcp/oauth/start', { serverId: id })
    setNotice(res.status === 'connected' ? `${label} OAuth 授权已完成并已连接。` : res.authorizationUrl ? `已发起 ${label} OAuth 授权，请在浏览器完成登录：${String(res.authorizationUrl)}` : `已发起 ${label} OAuth 授权流程。`)
  }
  return { act, readCatalog, persist, update, startOauthLogin }
}

export function McpSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const [selected, setSelected] = useState<Record<string, string>>({}), [tokens, setTokens] = useState<Record<string, string>>({}), [visible, setVisible] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [diagnostics, setDiagnostics] = useState<Server[]>([]), [tools, setTools] = useState<Server[]>([])
  const [local, setLocal] = useState(localEmpty), [verified, setVerified] = useState(''), [targets, setTargets] = useState<Record<string, string>>({}), [custom, setCustom] = useState(customEmpty), [remove, setRemove] = useState('')
  let doc: Document, parseError = ''
  try { doc = parseGatewayMcp(ctx.mcpConfigText || '') } catch (e) { doc = { enabled: false, servers: {} }; parseError = e instanceof Error ? e.message : String(e) }
  useEffect(() => { setVisible({}); setDiagnostics([]); setTools([]); setNotice(''); setVerified('') }, [ctx.mcpConfigText])
  useEffect(() => {
    const clear = (): void => { setLocal(localEmpty); setVerified(''); setTokens({}); setVisible({}); setTools([]); setDiagnostics([]); setNotice(''); setCustom(customEmpty); void ctx.loadMcpConfig() }
    window.addEventListener('juscite:access-changed', clear)
    return () => window.removeEventListener('juscite:access-changed', clear)
  }, [ctx.loadMcpConfig])
  const suppliedStatus = ctx.mcpStatus !== undefined && ctx.mcpStatus !== null
  const remoteStatus = useRemoteMcpStatus(suppliedStatus, ctx.mcpConfigText || '')
  const actions = useMcpActions({ ctx, doc, parseError, tokens, setTokens, setBusy, setError, setNotice, setDiagnostics, setTools, setVerified })
  const statusMap = suppliedStatus ? normalizeMcpStatusSource(ctx.mcpStatus) : remoteStatus
  const statusFor = (id: string): Server | null => {
    if (statusMap) {
      if (!Object.hasOwn(statusMap, id)) return null
      const row: any = statusMap[id]
      return typeof row === 'string' ? { id, status: row } : row && typeof row === 'object' ? row : null
    }
    return diagnostics.find(item => item.id === id) || ctx.toolDiagnostics?.mcpServers?.find((item: Server) => item.id === id) || null
  }
  const exposureBadge = (id: string, configured: boolean): ReactElement => <span data-mcp-exposure={id} className="rounded border border-ds-border px-1.5 py-0.5 text-[11px] text-ds-muted">{mcpExposureState({ id, configured, record: statusFor(id), tools })}</span>
  const addCustom = async (): Promise<void> => {
    const { id, entry } = buildCustomServerEntry(custom, doc)
    await actions.persist({ ...doc, servers: { ...doc.servers, [id]: entry } })
    setCustom(customEmpty); setNotice('自定义连接已保存在本机，默认关闭；可按需启用并测试。')
  }
  const connShared = { ctx, doc, busy, parseError, tokens, setTokens, visible, setVisible, diagnostics, tools, targets, setTargets, remove, setRemove, setNotice, setTools, setDiagnostics, ...actions }
  return <div data-mcp-gateway className="space-y-5">
    <p className="text-[13px] leading-6 text-ds-muted">凭据仅保存在本机。新增连接默认关闭；测试会启用所选连接并重新连接，进行中的模型任务会中止。隐私保护开启时禁止外发，访问保护开启时重连后请重新登录。</p>
    {(parseError || error) && <p role="alert" className="break-words border-l-2 border-ds-danger p-3 text-[13px] text-ds-ink">{parseError || error}</p>}
    {ctx.mcpNotice && <p role={ctx.mcpNotice.tone === 'error' ? 'alert' : 'status'} className="text-[13px] text-ds-muted">{ctx.mcpNotice.message}</p>}
    {notice && <p role="status" className="bg-ds-subtle p-3 text-[13px] text-ds-ink">{notice}</p>}
    <FlintChartSection ctx={ctx} doc={doc} busy={busy} parseError={parseError} verified={verified} setVerified={setVerified} act={actions.act} readCatalog={actions.readCatalog} />
    <LocalStdioSection doc={doc} local={local} setLocal={setLocal} busy={busy} parseError={parseError} act={actions.act} persist={actions.persist} />
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">{presets.map(preset => {
      const defaults = preset.build('').servers as Record<string, Server>, ids = Object.keys(defaults), id = selected[preset.id] || ids.find(item => Object.hasOwn(doc.servers, item)) || ids[0], server = doc.servers[id] || defaults[id]
      return <section key={preset.id} aria-label={preset.name + '连接器'} className="min-w-0 space-y-3 rounded-md border border-ds-border p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-[15px] font-semibold text-ds-ink">{preset.name}</h2>{exposureBadge(id, Object.hasOwn(doc.servers, id))}</div><p className="mt-1 text-[12px] text-ds-muted">{preset.description}</p></div><div className="text-right"><span className="block text-[11px] text-ds-faint">来源：内置预设</span><a className="text-[12px] text-ds-muted underline" href={preset.help} target="_blank" rel="noreferrer">申请 Token · 官方说明</a></div></div>{ids.length > 1 && <label className="block text-[13px]">服务<select aria-label={preset.name + '服务'} className={input} value={id} disabled={busy} onChange={e => { setNotice(''); setSelected(old => ({ ...old, [preset.id]: e.target.value })) }}>{ids.map(item => <option key={item} value={item}>{services[item] || item}{Object.hasOwn(doc.servers, item) ? ' · 已添加' : ''}</option>)}</select></label>}<McpConnectionPanel {...connShared} id={id} server={server} label={preset.name} rawAuth={preset.id === 'tyc'} supportsOauth={preset.supportsOauth === true} /></section>
    })}</div>
    <CustomMcpSection custom={custom} setCustom={setCustom} visible={visible} setVisible={setVisible} busy={busy} loading={ctx.mcpLoading} parseError={parseError} act={actions.act} onAdd={addCustom} />
    {Object.entries(doc.servers).filter(([id]) => !builtinIds.has(id)).map(([id, server]) => <section key={id} aria-label={'已添加连接' + id} className="space-y-3 rounded-md border border-ds-border p-4"><div className="flex flex-wrap items-center gap-2"><h2 className="text-[15px] font-semibold text-ds-ink">{server.name || id}</h2>{exposureBadge(id, true)}</div><McpConnectionPanel {...connShared} id={id} server={server} label={String(server.name || id)} /></section>)}
    <details className="rounded-md border border-ds-border p-4"><summary className="cursor-pointer text-[13px] text-ds-muted">外部工具高级设置</summary><p className="my-3 text-[12px] leading-6 text-ds-muted">保留原生 stdio、SSE 和 Streamable HTTP 配置。编辑会覆盖本机连接文件，请核对每个连接；保存会重新连接。</p><textarea aria-label="MCP 配置 JSON" rows={12} className={input + ' font-mono'} value={ctx.mcpConfigText} onChange={e => { setVerified(''); ctx.setMcpConfigText(e.target.value) }} /><div className="mt-3 flex flex-wrap gap-2"><button type="button" className={button} disabled={busy || ctx.mcpBusy} onClick={() => void actions.act(async () => { if (!await ctx.saveMcpConfig(ctx.mcpConfigText)) throw new Error('配置未完成保存和重新连接。') })}>保存并重新连接</button><button type="button" className={button} disabled={busy} onClick={() => void ctx.loadMcpConfig()}>重新读取本机配置</button></div></details>
  </div>
}
