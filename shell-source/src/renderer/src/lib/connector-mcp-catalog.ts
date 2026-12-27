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

export const YUANDIAN_STREAM_ENDPOINTS = [
  { id: 'yuandian-open-platform', name: '元典开放平台', url: 'https://open.chineselaw.com/mcp' },
  { id: 'yuandian-law', name: '元典 · 法规流式', url: 'https://open.chineselaw.com/mcp/law/stream' },
  { id: 'yuandian-case', name: '元典 · 案例流式', url: 'https://open.chineselaw.com/mcp/case/stream' },
  { id: 'yuandian-company', name: '元典 · 企业流式', url: 'https://open.chineselaw.com/mcp/company/stream' }
] as const

export function buildYuandianEndpointsConfig(token: string): { servers: Record<string, Record<string, unknown>> } {
  const normalized = normalizeConnectorToken(token)
  const headers = normalized ? { Authorization: `Bearer ${normalized}` } : {}
  const servers: Record<string, Record<string, unknown>> = {}
  for (const ep of YUANDIAN_STREAM_ENDPOINTS) {
    servers[ep.id] = {
      name: ep.name,
      enabled: false,
      transport: 'streamable-http',
      url: ep.url,
      headers: { ...headers },
      trustScope: 'user',
      timeoutMs: 30000
    }
  }
  return { servers }
}

export function buildAnysearchPresetConfig(token: string): { servers: Record<string, Record<string, unknown>> } {
  const normalized = normalizeConnectorToken(token)
  return {
    servers: {
      anysearch: {
        name: 'AnySearch',
        enabled: false,
        transport: 'streamable-http',
        url: 'https://api.anysearch.com/mcp',
        headers: normalized ? { Authorization: `Bearer ${normalized}` } : {},
        trustScope: 'user',
        timeoutMs: 30000
      }
    }
  }
}

export function buildCnLawHubPresetConfig(): { servers: Record<string, Record<string, unknown>> } {
  return {
    servers: {
      'cn-law-hub': {
        name: '中国官方法规库',
        enabled: false,
        transport: 'stdio',
        command: 'node',
        args: ['juscite-bundled:cn-law-hub'],
        trustScope: 'user',
        timeoutMs: 30000
      }
    }
  }
}

export const CONNECTOR_SERVICE_LABELS: Record<string, string> = {
  'pkulaw-law-agg': '法律综合聚合服务',
  'yuandian-law': '元典 · 法规流式',
  'yuandian-case': '元典 · 案例流式',
  'yuandian-company': '元典 · 企业流式',
  anysearch: 'AnySearch 检索',
  'cn-law-hub': '中国官方法规库（免密）',
  'qcc-ipr': '知产（专利/商标/软著）',
  'qcc-operation': '经营罗盘（招投标/舆情）',
  'qcc-history': '历史档案',
  'qcc-executive': '董监高画像',
  'qcc-document': '智能文档解析'
}

export const CONNECTOR_EXTRA_PRESETS: readonly ConnectorMcpPreset[] = [
  {
    id: 'anysearch',
    name: 'AnySearch',
    description: '网页与法律垂直检索（支持匿名免费 1000 次/天，API Key 可选）',
    help: 'https://anysearch.com',
    needsToken: false,
    build: buildAnysearchPresetConfig
  },
  {
    id: 'cn-law-hub',
    name: '中国官方法规库',
    description: '10 个官方法律数据源只读检索（无密钥本机 stdio，默认关闭，受隐私离线闸门管控）',
    help: 'https://flk.npc.gov.cn',
    needsToken: false,
    build: buildCnLawHubPresetConfig
  }
]
