import type { ReactElement, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { normalizeMcpServerDiagnostic } from '../mcp-server-policy'
import { SETTINGS_INPUT_CLASS } from '../lib/ui-constants'

export type JsonRecord = Record<string, unknown>
export type SettingsTranslate = (key: string, options?: Record<string, unknown>) => string

export type McpServerSummary = {
  id: string
  enabled: boolean
  transport: string
  target: string
  hasAuthHeader: boolean
  needsToken: boolean
  diagnosticStatus: string
  toolCount: number | null
  lastError: string
  requiresNetwork: boolean
}

export type McpPresetGroup = {
  key: 'wk' | 'qcc' | 'tyc'
  titleKey: string
  descKey: string
  placeholderKey: string
  addKey: string
  requiredKey: string
  bearerPrefix: boolean
  servers: readonly { id: string; labelKey: string; url: string }[]
}

export const MCP_PRESET_GROUPS: readonly McpPresetGroup[] = [
  {
    key: 'wk', titleKey: 'mcpWk', descKey: 'mcpWkDesc', placeholderKey: 'mcpWkKeyPlaceholder',
    addKey: 'mcpWkAdd', requiredKey: 'mcpWkKeyRequired', bearerPrefix: true,
    servers: [{ id: 'wk-integrated', labelKey: 'mcpWkIntegrated', url: 'https://mcp.wkinfo.com.cn/mcp-servers/integrated/' }]
  },
  {
    key: 'qcc', titleKey: 'mcpQcc', descKey: 'mcpQccDesc', placeholderKey: 'mcpQccKeyPlaceholder',
    addKey: 'mcpQccAdd', requiredKey: 'mcpQccKeyRequired', bearerPrefix: true,
    servers: [
      { id: 'qcc-company', labelKey: 'mcpQccCompany', url: 'https://agent.qcc.com/mcp/company/stream' },
      { id: 'qcc-risk', labelKey: 'mcpQccRisk', url: 'https://agent.qcc.com/mcp/risk/stream' },
      { id: 'qcc-legal-regulation', labelKey: 'mcpQccLegalRegulation', url: 'https://agent.qcc.com/mcp/regulation/stream' },
      { id: 'qcc-legal-case', labelKey: 'mcpQccLegalCase', url: 'https://agent.qcc.com/mcp/case/stream' },
      { id: 'qcc-tender', labelKey: 'mcpQccTender', url: 'https://agent.qcc.com/mcp/tender/stream' }
    ]
  },
  {
    key: 'tyc', titleKey: 'mcpTyc', descKey: 'mcpTycDesc', placeholderKey: 'mcpTycKeyPlaceholder',
    addKey: 'mcpTycAdd', requiredKey: 'mcpTycKeyRequired', bearerPrefix: false,
    servers: [{ id: 'tyc-mcp', labelKey: 'mcpTycMcp', url: 'https://mcp.tianyancha.com/mcp' }]
  }
]

export function statusPill(status: string | undefined): string {
  if (status === 'available') return 'border-emerald-400/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
  if (status === 'disabled') return 'border-ds-border-muted bg-ds-card text-ds-faint'
  return 'border-red-300/50 bg-red-500/10 text-red-700 dark:text-red-200'
}

export function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseMcpConfigText(content: string): { config: JsonRecord; servers: JsonRecord; error: string | null } {
  const trimmed = content.trim()
  if (!trimmed) return { config: {}, servers: {}, error: null }
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (!isJsonRecord(parsed)) return { config: {}, servers: {}, error: 'MCP config must be a JSON object.' }
    if (isJsonRecord(parsed.servers)) return { config: parsed, servers: parsed.servers, error: null }
    const capabilities = isJsonRecord(parsed.capabilities) ? parsed.capabilities : {}
    const mcp = isJsonRecord(capabilities.mcp) ? capabilities.mcp : {}
    return { config: parsed, servers: isJsonRecord(mcp.servers) ? mcp.servers : {}, error: null }
  } catch (error) {
    return { config: {}, servers: {}, error: 'MCP config must be JSON: ' + (error instanceof Error ? error.message : String(error)) }
  }
}

export function formatMcpConfig(config: JsonRecord, servers: JsonRecord): string {
  return JSON.stringify({ ...config, servers }, null, 2) + '\n'
}

export function parseJsonObjectInput(input: string, field: string): JsonRecord {
  const trimmed = input.trim()
  if (!trimmed) return {}
  const parsed = JSON.parse(trimmed) as unknown
  if (!isJsonRecord(parsed)) throw new Error(field + ' must be a JSON object.')
  return parsed
}

function mcpServerTarget(server: JsonRecord): string {
  if (typeof server.url === 'string' && server.url) return server.url
  const command = typeof server.command === 'string' ? server.command : ''
  const args = Array.isArray(server.args) ? server.args.filter((item): item is string => typeof item === 'string') : []
  return [command, ...args].filter(Boolean).join(' ')
}

function mcpServerSummaryEntry(id: string, rawConfig: unknown, diagnostic: JsonRecord): McpServerSummary {
  const config = isJsonRecord(rawConfig) ? rawConfig : {}
  const headers = isJsonRecord(config.headers) ? config.headers : {}
  const hasAuthHeader = Object.keys(headers).some((key) => key.toLowerCase() === 'authorization')
  const transport = typeof config.transport === 'string'
    ? config.transport
    : typeof config.command === 'string' ? 'stdio' : typeof config.url === 'string' ? 'streamable-http' : ''
  const toolCount = typeof diagnostic.toolCount === 'number' && Number.isFinite(diagnostic.toolCount) ? diagnostic.toolCount : null
  const enabled = config.enabled !== false && config.disabled !== true
  const policy = normalizeMcpServerDiagnostic(id, {
    status: typeof diagnostic.status === 'string' ? diagnostic.status : '',
    lastError: typeof diagnostic.lastError === 'string' ? diagnostic.lastError : '',
    enabled
  })
  const lower = id.toLowerCase()
  const legalNeedsToken = lower.startsWith('pkulaw-') || lower.startsWith('wk-') || lower.includes('faxin')
  const lastErrorStr = typeof diagnostic.lastError === 'string' ? diagnostic.lastError : ''
  const diagNeedsToken = /\b(401|403)\b|unauthori[sz]ed|forbidden|token|api key|apikey/i.test(lastErrorStr)
  return {
    id, enabled, transport, target: mcpServerTarget(config), hasAuthHeader,
    needsToken: (legalNeedsToken && !hasAuthHeader) || diagNeedsToken,
    diagnosticStatus: policy.status, toolCount, lastError: policy.lastError, requiresNetwork: policy.requiresNetwork
  }
}

export function summarizeMcpServers(configText: string, diagnostics: unknown): { servers: McpServerSummary[]; error: string | null } {
  const parsed = parseMcpConfigText(configText)
  const diagnosticServers = new Map<string, JsonRecord>()
  const rawList = isJsonRecord(diagnostics) && Array.isArray(diagnostics.mcpServers) ? diagnostics.mcpServers : []
  for (const item of rawList) {
    if (isJsonRecord(item) && typeof item.id === 'string') diagnosticServers.set(item.id, item)
  }
  const serverIds = [...new Set([...Object.keys(parsed.servers), ...diagnosticServers.keys()])].sort((a, b) => a.localeCompare(b))
  return {
    error: parsed.error,
    servers: serverIds.map((id) => mcpServerSummaryEntry(id, parsed.servers[id], diagnosticServers.get(id) ?? {}))
  }
}

export type ModelContextProfileSummary = {
  modelLabel: string
  contextWindowLabel: string
  softThresholdLabel: string
  hardThresholdLabel: string
  sourceLabelKey: string
}

const KNOWN_DEEPSEEK_MODELS = ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-v4-flash', 'deepseek-chat', 'deepseek-reasoner']
const formatNum = (value: number): string => new Intl.NumberFormat('en-US').format(value)

export function modelContextProfileSummary(input: {
  model: string | undefined
  fallbackSoftThreshold: number
  fallbackHardThreshold: number
}): ModelContextProfileSummary {
  const normalized = (input.model?.trim().toLowerCase() ?? '') === 'auto' ? '' : (input.model?.trim().toLowerCase() ?? '')
  const matched = normalized ? KNOWN_DEEPSEEK_MODELS.find((id) => normalized === id || normalized.endsWith(`/${id}`)) : undefined
  if (matched) {
    return {
      modelLabel: matched,
      contextWindowLabel: formatNum(1_000_000),
      softThresholdLabel: formatNum(980_000),
      hardThresholdLabel: formatNum(990_000),
      sourceLabelKey: 'jusciteModelContextSourceBuiltIn'
    }
  }
  return {
    modelLabel: input.model?.trim() || 'auto',
    contextWindowLabel: 'models.profiles',
    softThresholdLabel: formatNum(input.fallbackSoftThreshold),
    hardThresholdLabel: formatNum(input.fallbackHardThreshold),
    sourceLabelKey: 'jusciteModelContextSourceFallback'
  }
}

export function AdvancedSettingsDisclosure({
  title,
  description,
  children
}: {
  title: string
  description?: string
  children: ReactNode
}): ReactElement {
  return (
    <details className="group overflow-hidden rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_35%,transparent)]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_70%,transparent)] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-ds-ink">{title}</span>
          {description ? <span className="mt-1 block text-[12.5px] leading-5 text-ds-faint">{description}</span> : null}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-ds-faint transition group-open:rotate-180" strokeWidth={1.9} />
      </summary>
      <div className="border-t border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_45%,transparent)]">{children}</div>
    </details>
  )
}

export function NumericSettingField({
  label,
  value,
  min,
  max,
  step,
  disabled,
  onChange
}: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  onChange: (value: number) => void
}): ReactElement {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-[12px] font-medium text-ds-muted">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        className={SETTINGS_INPUT_CLASS}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}
