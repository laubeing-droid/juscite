export type JsonRecord = Record<string, unknown>

export const JUSCITE_SCHEDULE_MCP_SERVER_ID = 'juscite_schedule'
export const PKULAW_MCP_GROUP_ID = 'pkulaw'
export const YUANDIAN_MCP_GROUP_ID = 'yuandian'
export const WK_MCP_GROUP_ID = 'wk'
export const QCC_MCP_GROUP_ID = 'qcc'
export const TYC_MCP_GROUP_ID = 'tyc'
export const ANYSEARCH_ID = 'anysearch'
export const IMA_KB_ID = 'ima-knowledge-base'
export const TOLARIA_BRIDGE_SERVER_ID = 'tolaria'

export const PKULAW_MCP_ENDPOINTS = [
  { id: 'pkulaw-law-keyword', url: 'https://apim-gateway.pkulaw.com/mcp-law' },
  { id: 'pkulaw-case-keyword', url: 'https://apim-gateway.pkulaw.com/mcp-case' },
  { id: 'pkulaw-law-search', url: 'https://apim-gateway.pkulaw.com/mcp-law-search-service' },
  { id: 'pkulaw-case-semantic-search', url: 'https://apim-gateway.pkulaw.com/mcp-case-search-service' },
  { id: 'pkulaw-law-item-keyword', url: 'https://apim-gateway.pkulaw.com/mcp-fatiao' },
  { id: 'pkulaw-law-recognition', url: 'https://apim-gateway.pkulaw.com/law_recognition' },
  { id: 'pkulaw-case-number-recognition', url: 'https://apim-gateway.pkulaw.com/case_number_recognition' },
  { id: 'pkulaw-citation-validator', url: 'https://apim-gateway.pkulaw.com/pku_citation_validator' },
  { id: 'pkulaw-doc-link', url: 'https://apim-gateway.pkulaw.com/add-doc-link' },
  { id: 'pkulaw-law-agg', url: 'https://apim-gateway.pkulaw.com/mcp-law-agg/mcp' }
] as const
export const WK_MCP_ENDPOINTS = [{ id: 'wk-integrated', url: 'https://mcp.wkinfo.com.cn/mcp-servers/integrated/' }] as const
export const QCC_MCP_ENDPOINTS = [
  { id: 'qcc-company', url: 'https://agent.qcc.com/mcp/company/stream' },
  { id: 'qcc-risk', url: 'https://agent.qcc.com/mcp/risk/stream' },
  { id: 'qcc-legal-regulation', url: 'https://agent.qcc.com/mcp/regulation/stream' },
  { id: 'qcc-legal-case', url: 'https://agent.qcc.com/mcp/case/stream' },
  { id: 'qcc-tender', url: 'https://agent.qcc.com/mcp/tender/stream' }
] as const
export const TYC_MCP_ENDPOINTS = [{ id: 'tyc-mcp', url: 'https://mcp.tianyancha.com/mcp' }] as const

export const MCP_GROUP_ENDPOINT_IDS: Record<string, ReadonlySet<string>> = {
  [PKULAW_MCP_GROUP_ID]: new Set(PKULAW_MCP_ENDPOINTS.map((e) => e.id)),
  [YUANDIAN_MCP_GROUP_ID]: new Set(['yuandian-law', 'yuandian-case', 'yuandian-company']),
  [WK_MCP_GROUP_ID]: new Set(WK_MCP_ENDPOINTS.map((e) => e.id)),
  [QCC_MCP_GROUP_ID]: new Set(QCC_MCP_ENDPOINTS.map((e) => e.id)),
  [TYC_MCP_GROUP_ID]: new Set(TYC_MCP_ENDPOINTS.map((e) => e.id))
}

export const isJsonRecord = (v: unknown): v is JsonRecord => typeof v === 'object' && v !== null && !Array.isArray(v)
const normalizeAuthToken = (value: string): string => value.trim().replace(/^Bearer\s+/i, '').trim()

export function mcpGroupForEndpointId(id: string): string | null {
  for (const [groupId, ids] of Object.entries(MCP_GROUP_ENDPOINT_IDS)) if (ids.has(id)) return groupId
  return null
}

export function groupedMcpServerIds(serverIds: string[]): string[] {
  const out = new Set<string>()
  for (const id of serverIds) out.add(mcpGroupForEndpointId(id) ?? id)
  return [...out].sort((a, b) => a.localeCompare(b))
}

export function hasAuthorizationHeader(config: JsonRecord | undefined): boolean {
  const headers = isJsonRecord(config?.headers) ? config.headers : {}
  return Object.keys(headers).some((k) => k.toLowerCase() === 'authorization')
}

export function authErrorLooksTokenRelated(entries: Array<{ config?: JsonRecord; diagnostic?: JsonRecord }>): boolean {
  return entries.some(({ config, diagnostic }) => {
    const err = typeof diagnostic?.lastError === 'string' ? diagnostic.lastError : typeof config?.lastError === 'string' ? config.lastError : ''
    return /\b(401|403)\b|unauthori[sz]ed|forbidden|token|api key|apikey/i.test(err)
  })
}

export function parseMcpJsonConfig(content: string): JsonRecord {
  const trimmed = content.trim()
  if (!trimmed) return {}
  let parsed: unknown
  try { parsed = JSON.parse(trimmed) } catch (e) { throw new Error(`MCP config must be JSON: ${e instanceof Error ? e.message : String(e)}`) }
  if (!isJsonRecord(parsed)) throw new Error('MCP config must be a JSON object.')
  return parsed
}

export function readPrimaryLegalSourceFromConfig(content: string): 'pkulaw' | 'yuandian' | 'wk' {
  try {
    const v = parseMcpJsonConfig(content).primaryLegalSource
    return v === 'yuandian' ? 'yuandian' : v === 'wk' ? 'wk' : 'pkulaw'
  } catch { return 'pkulaw' }
}

export function mcpServersFromConfig(config: JsonRecord): JsonRecord {
  if (isJsonRecord(config.servers)) return config.servers
  const cap = isJsonRecord(config.capabilities) ? config.capabilities : undefined
  const mcp = isJsonRecord(cap?.mcp) ? cap.mcp : undefined
  return isJsonRecord(mcp?.servers) ? mcp.servers : {}
}

export function readTokenFromMcpConfig(mcpConfigText: string, url: string): string {
  if (!mcpConfigText) return ''
  try {
    const cfg = JSON.parse(mcpConfigText) as JsonRecord
    const servers = isJsonRecord(cfg.mcpServers ?? cfg.servers) ? (cfg.mcpServers ?? cfg.servers) as JsonRecord : {}
    for (const s of Object.values(servers)) {
      const srv = s as JsonRecord
      if (srv.url !== url) continue
      const headers = isJsonRecord(srv.headers) ? srv.headers as JsonRecord : {}
      const entry = Object.entries(headers).find(([k]) => k.toLowerCase() === 'authorization')
      if (!entry) continue
      const m = String(entry[1]).match(/^Bearer\s+(.+)$/i)
      if (m?.[1]) return m[1].trim()
      if (String(entry[1]).trim()) return String(entry[1]).trim()
    }
  } catch { /* ignore */ }
  return ''
}

function buildStreamableServers(endpoints: ReadonlyArray<{ id: string; url: string }>, headers: JsonRecord): JsonRecord {
  const servers: JsonRecord = {}
  for (const { id, url } of endpoints) servers[id] = { enabled: false, transport: 'streamable-http', url, headers, trustScope: 'user', timeoutMs: 30000 }
  return { servers }
}

export function buildMcpConfig(
  id: string, command: string, args: string[],
  options: { trustScope?: 'workspace' | 'user'; trustedWorkspaceRoots?: string[]; env?: JsonRecord; timeoutMs?: number } = {}
): JsonRecord {
  const trustScope = options.trustScope ?? 'user'
  return {
    servers: {
      [id]: {
        enabled: false, transport: 'stdio', command, args, env: options.env ?? {}, trustScope,
        ...(trustScope === 'workspace' ? { trustedWorkspaceRoots: options.trustedWorkspaceRoots?.length ? options.trustedWorkspaceRoots : ['/path/to/workspace'] } : {}),
        timeoutMs: options.timeoutMs ?? 30_000
      }
    }
  }
}

export function buildPkulawMcpConfig(token: string): JsonRecord {
  const norm = normalizeAuthToken(token)
  return buildStreamableServers(PKULAW_MCP_ENDPOINTS, norm ? { Authorization: `Bearer ${norm}` } : {})
}
export function buildAnysearchMcpConfig(apiKey: string): JsonRecord {
  const norm = normalizeAuthToken(apiKey)
  return buildStreamableServers([{ id: ANYSEARCH_ID, url: 'https://api.anysearch.com/mcp' }], norm ? { Authorization: `Bearer ${norm}` } : {})
}
export const buildWkMcpConfig = (apiKey: string): JsonRecord => buildStreamableServers(WK_MCP_ENDPOINTS, { Authorization: `Bearer ${normalizeAuthToken(apiKey)}` })
export const buildQccMcpConfig = (apiKey: string): JsonRecord => buildStreamableServers(QCC_MCP_ENDPOINTS, { Authorization: `Bearer ${normalizeAuthToken(apiKey)}` })
export const buildTycMcpConfig = (apiKey: string): JsonRecord => buildStreamableServers(TYC_MCP_ENDPOINTS, { Authorization: normalizeAuthToken(apiKey) })

export function mcpConfigHasServer(content: string, id: string): boolean {
  try {
    const servers = mcpServersFromConfig(parseMcpJsonConfig(content))
    const groupEndpoints = MCP_GROUP_ENDPOINT_IDS[id]
    return groupEndpoints ? Object.keys(servers).some((sid) => groupEndpoints.has(sid)) : Object.prototype.hasOwnProperty.call(servers, id)
  } catch { return false }
}

export function customMcpConfigFragment(id: string, raw: string, fallback: JsonRecord): JsonRecord {
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  const parsed = parseMcpJsonConfig(trimmed)
  if (isJsonRecord(parsed.servers)) return parsed
  if (isJsonRecord(parsed.capabilities) && isJsonRecord((parsed.capabilities.mcp as JsonRecord | undefined)?.servers)) {
    return { servers: (parsed.capabilities.mcp as JsonRecord).servers }
  }
  if (parsed.command !== undefined || parsed.url !== undefined || parsed.transport !== undefined) return { servers: { [id]: parsed } }
  throw new Error('MCP JSON config must include a servers object or a single server object.')
}

export function buildTolariaBridgeConfig(input: { command: string; args?: string[] | string; enabled?: boolean }): JsonRecord {
  const command = typeof input?.command === 'string' ? input.command.trim() : ''
  if (!command) throw Object.assign(new Error('需要 Tolaria 桥启动命令'), { code: 'tolaria_bridge_command_required' })
  const args = Array.isArray(input?.args) ? input.args.map(String).filter((v) => v.trim() !== '')
    : typeof input?.args === 'string' ? input.args.split('\n').map((v) => v.trim()).filter(Boolean) : []
  return { servers: { [TOLARIA_BRIDGE_SERVER_ID]: { enabled: input?.enabled === true, transport: 'stdio', command, args, env: {}, trustScope: 'user', timeoutMs: 120000 } } }
}

export function mergeTolariaBridgeConfig(content: string, input: { command: string; args?: string[] | string; enabled?: boolean }): { status: 'created' | 'unchanged'; changed: boolean; text: string; entry: JsonRecord } {
  const entry = mcpServersFromConfig(buildTolariaBridgeConfig(input))[TOLARIA_BRIDGE_SERVER_ID] as JsonRecord
  const current = parseMcpJsonConfig(content), currentServers = mcpServersFromConfig(current), existing = currentServers[TOLARIA_BRIDGE_SERVER_ID]
  if (existing !== undefined) {
    const rec = isJsonRecord(existing) ? existing : {}
    const same = (rec.transport ?? 'stdio') === 'stdio' && rec.command === entry.command && JSON.stringify(rec.args ?? []) === JSON.stringify(entry.args)
    if (!same) throw Object.assign(new Error('已有同名 Tolaria 条目但命令不同，拒绝覆盖：' + TOLARIA_BRIDGE_SERVER_ID), { code: 'tolaria_bridge_conflict' })
    return { status: 'unchanged', changed: false, text: content, entry: rec }
  }
  return { status: 'created', changed: true, text: `${JSON.stringify({ ...current, servers: { ...currentServers, [TOLARIA_BRIDGE_SERVER_ID]: entry } }, null, 2)}\n`, entry }
}

export function mergeMcpJsonConfig(content: string, fragment: JsonRecord): { alreadyExists: boolean; text: string } {
  const current = parseMcpJsonConfig(content), currentServers = mcpServersFromConfig(current), fragServers = mcpServersFromConfig(fragment)
  const ids = Object.keys(fragServers)
  if (!ids.length) throw new Error('MCP JSON config must include at least one server.')
  if (ids.some((id) => Object.prototype.hasOwnProperty.call(currentServers, id))) return { alreadyExists: true, text: `${JSON.stringify(current, null, 2)}\n` }
  const newServers = Object.fromEntries(Object.entries(fragServers).map(([id, v]) => {
    const s = v as JsonRecord
    return [id, { ...s, enabled: typeof s.enabled === 'boolean' ? s.enabled : s.disabled === false }]
  }))
  const { servers: _drop, ...rest } = fragment
  return { alreadyExists: false, text: `${JSON.stringify({ ...current, ...rest, servers: { ...currentServers, ...newServers } }, null, 2)}\n` }
}

export function upsertMcpJsonConfig(content: string, fragment: JsonRecord, options?: { preserveDisabled?: boolean }): string {
  const current = parseMcpJsonConfig(content), currentServers = mcpServersFromConfig(current), fragServers = mcpServersFromConfig(fragment)
  const ids = Object.keys(fragServers)
  if (!ids.length) throw new Error('MCP JSON config must include at least one server.')
  const nextServers = { ...currentServers }
  for (const id of ids) {
    const cur = isJsonRecord(nextServers[id]) ? nextServers[id] : {}, frag = isJsonRecord(fragServers[id]) ? fragServers[id] : {}
    const fragEnabled = typeof frag.enabled === 'boolean' ? frag.enabled : frag.disabled === false
    nextServers[id] = {
      ...cur, ...frag,
      enabled: options?.preserveDisabled === false ? fragEnabled : (Object.keys(cur).length ? cur.enabled !== false && cur.disabled !== true : fragEnabled)
    }
  }
  return `${JSON.stringify({ ...current, servers: nextServers }, null, 2)}\n`
}
