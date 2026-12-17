/**
 * P12-W23 (A1047)：桌面插件目录与 MCP 设置共享的三张产品 MCP 卡常量。
 *
 * 元数据照抄自 agentor-ref juscite-agentor-ref-261206-v3.0.6
 * source/assets/product-mcps/{yuandian,aixllaw,open-agreements}/manifest.yaml
 * 的 transport/auth 提示/suggest 字段；免费额度/价格是 2026 原快照，UI 标注
 * 「非实时承诺」。token 沿现 SettingsStore secure-store 修补保存，不落 .env 明文。
 * PluginMarketplaceView 与 settings-section-mcp 从本模块消费同一份数据，勿两处各写。
 */

export type ProductMcpCard = {
  /** server id：目录卡 id 与 MCP 配置 server id 一致（真实 server id 去重依据）。 */
  id: string
  name: string
  description: string
  /** 官方平台链接（manifest source 字段）。 */
  source: string
  transportUrl: string
  authType: 'api_key' | 'none'
  /** api_key 时的环境变量名（提示文案，非明文落盘）。 */
  authEnvName?: string
  /** 认证提示（manifest auth env prompt 字段）。 */
  authPrompt?: string
  /** 卡片分类（目录过滤用）。 */
  category: 'legal' | 'research'
  /** 未配置凭据即不可用（api_key 必填）→ 目录卡与设置面标 needsToken。 */
  needsToken: boolean
  keywords: string[]
}

/**
 * 免费额度/价格是 2026 原快照，非实时承诺（manifest post_install 口径）。
 */
export const PRODUCT_MCP_PRICING_NOTE = '额度/价格为 2026 快照，非实时承诺'

export const PRODUCT_MCP_CARDS: ProductMcpCard[] = [
  {
    id: 'yuandian-open-platform',
    name: '元典开放平台',
    description: '元典开放平台 —— 法规原文与时效、案例（指导性/公报/典型）、企业工商与涉诉、证券监管等 49 个工具。注册送每月 3500 积分，超出自行充值。',
    source: 'https://open.chineselaw.com',
    transportUrl: 'https://open.chineselaw.com/mcp',
    authType: 'api_key',
    authEnvName: 'MCP_YUANDIAN_OPEN_PLATFORM_API_KEY',
    authPrompt: '登录元典开放平台获取 API Key（Bearer Token）并粘贴',
    category: 'legal',
    needsToken: true,
    keywords: ['法规检索', '法条', '类案检索', '企业工商', '涉诉', '元典']
  },
  {
    id: 'aixllaw',
    name: '爱小律',
    description: '法律法规 / 司法解释 / 指导案例语义检索（search_law）。注册送 1688 积分，超出后由用户自行充值。',
    source: 'https://portal.aixllaw.com',
    transportUrl: 'https://mcp.aixllaw.com/mcp',
    authType: 'api_key',
    authEnvName: 'MCP_AIXLLAW_API_KEY',
    authPrompt: '在 https://portal.aixllaw.com/app/settings 注册后生成 API Key（sk- 开头）并粘贴',
    category: 'legal',
    needsToken: true,
    keywords: ['法律检索', '查法条', '类案检索']
  },
  {
    id: 'open-agreements',
    name: 'OpenAgreements',
    description: '免费开源合同模板库 —— 列表、关键词检索、读取字段、填充生成 DOCX，适合合同起草与条款比对。',
    source: 'https://openagreements.org',
    transportUrl: 'https://openagreements.org/api/mcp',
    authType: 'none',
    category: 'research',
    needsToken: false,
    keywords: ['合同模板', '协议模板', '劳动合同模板']
  }
]

/**
 * 企查查 manifest（qcc-company / qcc-risk）按真实 server id 与既有 QCC 连接组
 * （buildQccMcpConfig 的 QCC_MCP_ENDPOINTS）去重：两份 manifest 的 transport URL
 * 与现有端点逐字一致，不另建第二张 QCC 卡。此表只作来源展示与断言依据。
 */
export const PRODUCT_MCP_QCC_DEDUPE = [
  { manifestId: 'qcc-company', existingGroupId: 'qcc', existingEndpointId: 'qcc-company', existingUrl: 'https://agent.qcc.com/mcp/company/stream' },
  { manifestId: 'qcc-risk', existingGroupId: 'qcc', existingEndpointId: 'qcc-risk', existingUrl: 'https://agent.qcc.com/mcp/risk/stream' }
] as const

/**
 * Hermes desktop plugin.js（hermes-agent 技能模板，依赖 @hermes/plugin-sdk）非
 * Cordis/DSH 包：目录只读展示不兼容，不提供一键安装、不做安装器。
 */
export const HERMES_PLUGIN_INCOMPATIBLE_NOTICE = 'Hermes desktop plugin.js 与 Cordis/DSH 包不兼容，仅作来源展示，不提供一键安装。'

/** 生成默认停用的 MCP 配置（servers.{id}），与现 builders 同形（streamable-http + Bearer）。 */
export function buildProductMcpServerConfig(
  card: ProductMcpCard,
  token: string
): { servers: Record<string, Record<string, unknown>> } {
  const normalizedToken = token.trim().replace(/^Bearer\s+/i, '').trim()
  return {
    servers: {
      [card.id]: {
        name: card.name,
        // 三卡 default disabled：零网络，直到用户显式启用。
        enabled: false,
        transport: 'streamable-http',
        url: card.transportUrl,
        headers: card.authType === 'api_key' && normalizedToken ? { Authorization: `Bearer ${normalizedToken}` } : {},
        trustScope: 'user',
        timeoutMs: 30000
      }
    }
  }
}
