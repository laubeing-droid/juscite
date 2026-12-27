import type { CoreRuntimeInfoJson, CoreRuntimeToolDiagnosticsJson } from '../agent/juscite-contract'
import { isLenientMcpServer, normalizeMcpServerDiagnostic } from '../mcp-server-policy'

export type McpMarketplaceOverlayStatus = 'offline' | 'disabled' | 'configured' | 'connected' | 'drift' | 'error'
export type McpMarketplaceOverlay = {
  status: McpMarketplaceOverlayStatus; configuredServers: number; connectedServers: number
  toolCount: number; serverIds: string[]; searchEnabled: boolean; searchActive: boolean
  searchMode: 'auto' | 'search' | 'direct'; indexedToolCount: number; advertisedToolCount: number
  errorCount: number; driftCount: number; lastError?: string
}

const stringField = (r: Record<string, unknown> | undefined, k: string): string => (typeof r?.[k] === 'string' ? r[k].trim() : '')
const numberField = (r: Record<string, unknown> | undefined, k: string): number => (typeof r?.[k] === 'number' && Number.isFinite(r[k]) ? r[k] : 0)
const booleanField = (r: Record<string, unknown> | undefined, k: string): boolean => r?.[k] === true

function overlayStatus(input: { hasRuntime: boolean; enabled?: boolean; configuredServers: number; connectedServers: number; errorCount: number; driftCount: number }): McpMarketplaceOverlayStatus {
  if (!input.hasRuntime) return 'offline'
  if (input.enabled === false || input.configuredServers === 0) return 'disabled'
  if (input.errorCount > 0) return 'error'
  if (input.driftCount > 0) return 'drift'
  return input.connectedServers > 0 ? 'connected' : 'configured'
}

function normalizeServersForOverlay(
  rawDiagnostics: Array<Record<string, unknown>>,
  managedServers: Array<{ id: string; toolCount?: number }>
): { servers: Array<Record<string, unknown>>; lenientForcedConnected: number } {
  const diagnosticServers = rawDiagnostics.map((server) => {
    const id = stringField(server, 'id')
    const policy = normalizeMcpServerDiagnostic(id, {
      status: stringField(server, 'status'), lastError: stringField(server, 'lastError'),
      enabled: !(server.enabled === false || server.disabled === true)
    })
    return { ...server, status: policy.status, lastError: policy.lastError, requiresNetwork: policy.requiresNetwork }
  })
  const lenientForcedConnected = rawDiagnostics.filter((s) => {
    const raw = stringField(s, 'status')
    return isLenientMcpServer(stringField(s, 'id')) && raw !== 'connected' && raw !== 'available'
  }).length
  const seen = new Set(diagnosticServers.map((s) => stringField(s, 'id')).filter(Boolean))
  const extraManaged = managedServers.filter((s) => s.id && !seen.has(s.id)).map((s) => ({ id: s.id, status: 'configured', toolCount: s.toolCount ?? 0, managed: true }))
  return { servers: [...diagnosticServers, ...extraManaged], lenientForcedConnected }
}

export function buildMcpMarketplaceOverlay(input: {
  runtimeInfo?: CoreRuntimeInfoJson | null; toolDiagnostics?: CoreRuntimeToolDiagnosticsJson | null
  managedServers?: Array<{ id: string; toolCount?: number }>
}): McpMarketplaceOverlay {
  const capability = input.runtimeInfo?.capabilities?.mcp
  const { servers, lenientForcedConnected } = normalizeServersForOverlay(input.toolDiagnostics?.mcpServers ?? [], input.managedServers ?? [])
  const search = input.toolDiagnostics?.mcpSearch ?? capability?.search
  const serverIds = servers.map((s) => stringField(s, 'id')).filter(Boolean)
  const configuredServers = Math.max(capability?.configuredServers ?? 0, servers.length)
  const connectedServers = capability?.connectedServers != null
    ? capability.connectedServers + lenientForcedConnected
    : servers.filter((s) => stringField(s, 'status') === 'connected').length
  const toolCount = capability?.toolCount ?? servers.reduce((sum, s) => sum + numberField(s, 'toolCount'), 0)
  const serverErrors = servers.filter((s) => !booleanField(s, 'requiresNetwork') && (stringField(s, 'status') === 'error' || Boolean(stringField(s, 'lastError'))))
  const searchRecord = search as Record<string, unknown> | undefined
  const searchError = stringField(searchRecord, 'lastError')
  const lastError = searchError || stringField(serverErrors[0], 'lastError')
  const driftCount = servers.filter((s) => booleanField(s, 'catalogDrift')).length + (booleanField(searchRecord, 'catalogDrift') ? 1 : 0)
  const errorCount = serverErrors.length + (searchError ? 1 : 0)
  return {
    status: overlayStatus({ hasRuntime: Boolean(input.runtimeInfo || input.toolDiagnostics), enabled: capability?.enabled, configuredServers, connectedServers, errorCount, driftCount }),
    configuredServers, connectedServers, toolCount, serverIds,
    searchEnabled: Boolean(search?.enabled), searchActive: Boolean(search?.active), searchMode: search?.mode ?? 'auto',
    indexedToolCount: search?.indexedToolCount ?? 0, advertisedToolCount: search?.advertisedToolCount ?? 0,
    errorCount, driftCount, ...(lastError ? { lastError } : {})
  }
}
