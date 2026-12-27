/**
 * Shared SSOT for Stage 2 connector MCP preset metadata & service labels.
 * Kept outside PluginMarketplaceView.tsx so P13 literal-slice markers and
 * PluginMarketplaceView.test.ts no-npx guards remain completely untouched.
 */

export type ConnectorMcpPreset = {
  id: string
  name: string
  description: string
  help: string
  build: (token: string) => { servers: Record<string, Record<string, unknown>> }
  needsToken?: boolean
  supportsOauth?: boolean
}

export function normalizeConnectorToken(token: string): string {
  return token.trim().replace(/^Bearer\s+/i, '').trim()
}

export const CONNECTOR_SERVICE_LABELS: Record<string, string> = {
  'pkulaw-law-agg': '法律综合聚合服务'
}

export const CONNECTOR_EXTRA_PRESETS: readonly ConnectorMcpPreset[] = []
