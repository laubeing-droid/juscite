// P12-W23 (A1047) 产品 MCP 目录三卡：默认停用零网络、真实 URL 与认证提示、
// QCC 同 id 去重、Hermes 不兼容条目与 2026 快照标注。数据 + 面板静态渲染断言。
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  HERMES_PLUGIN_INCOMPATIBLE_NOTICE,
  PRODUCT_MCP_CARDS,
  PRODUCT_MCP_PRICING_NOTE,
  PRODUCT_MCP_QCC_DEDUPE,
  buildProductMcpServerConfig
} from './product-mcp-catalog'
import { ProductMcpConfigPanel } from '../components/PluginMarketplaceView'

const byId = (id: string) => {
  const card = PRODUCT_MCP_CARDS.find((card) => card.id === id)
  if (!card) throw new Error(`missing product mcp card: ${id}`)
  return card
}

describe('product MCP catalog cards (P12-W23)', () => {
  it('ships exactly the three optional cards, default disabled with zero network', () => {
    expect(PRODUCT_MCP_CARDS.map((card) => card.id)).toEqual(['yuandian-open-platform', 'aixllaw', 'open-agreements'])
    for (const card of PRODUCT_MCP_CARDS) {
      const config = buildProductMcpServerConfig(card, '')
      const servers = config.servers as Record<string, Record<string, unknown>>
      expect(Object.keys(servers)).toEqual([card.id])
      expect(servers[card.id]?.enabled).toBe(false)
      expect(servers[card.id]?.url).toBe(card.transportUrl)
      expect(servers[card.id]?.transport).toBe('streamable-http')
    }
  })

  it('keeps manifest transport/auth metadata verbatim for each card', () => {
    const yuandian = byId('yuandian-open-platform')
    expect(yuandian.transportUrl).toBe('https://open.chineselaw.com/mcp')
    expect(yuandian.source).toBe('https://open.chineselaw.com')
    expect(yuandian.authEnvName).toBe('MCP_YUANDIAN_OPEN_PLATFORM_API_KEY')
    expect(yuandian.authPrompt).toContain('登录元典开放平台获取 API Key（Bearer Token）')

    const aixllaw = byId('aixllaw')
    expect(aixllaw.transportUrl).toBe('https://mcp.aixllaw.com/mcp')
    expect(aixllaw.authEnvName).toBe('MCP_AIXLLAW_API_KEY')
    expect(aixllaw.authPrompt).toContain('portal.aixllaw.com/app/settings')

    const openAgreements = byId('open-agreements')
    expect(openAgreements.transportUrl).toBe('https://openagreements.org/api/mcp')
    expect(openAgreements.authType).toBe('none')
    expect(openAgreements.needsToken).toBe(false)
  })

  it('builds bearer token headers only for api_key cards and normalizes the prefix', () => {
    const yuandian = buildProductMcpServerConfig(byId('yuandian-open-platform'), 'Bearer 假Key-合成') as {
      servers: Record<string, { headers: Record<string, string> }>
    }
    expect(yuandian.servers['yuandian-open-platform']?.headers?.Authorization).toBe('Bearer 假Key-合成')
    // 无 Key 的爱小律：headers 为空，不假连接。
    const aixllaw = buildProductMcpServerConfig(byId('aixllaw'), '') as {
      servers: Record<string, { headers: Record<string, string> }>
    }
    expect(aixllaw.servers.aixllaw?.headers).toEqual({})
    // OpenAgreements 免密：无 headers 字段值。
    const openAgreements = buildProductMcpServerConfig(byId('open-agreements'), 'Bearer 任意值') as {
      servers: Record<string, { headers: Record<string, string> }>
    }
    expect(openAgreements.servers['open-agreements']?.headers).toEqual({})
  })

  it('dedupes QCC manifests by real server id (single existing card, no second card)', () => {
    expect(PRODUCT_MCP_CARDS.some((card) => card.id.startsWith('qcc'))).toBe(false)
    expect(PRODUCT_MCP_QCC_DEDUPE).toHaveLength(2)
    for (const entry of PRODUCT_MCP_QCC_DEDUPE) {
      expect(entry.existingGroupId).toBe('qcc')
      expect(entry.manifestId).toBe(entry.existingEndpointId)
    }
    expect(PRODUCT_MCP_QCC_DEDUPE.map((entry) => entry.existingUrl)).toEqual([
      'https://agent.qcc.com/mcp/company/stream',
      'https://agent.qcc.com/mcp/risk/stream'
    ])
  })

  it('marks Hermes desktop plugin.js as incompatible without any installer', () => {
    expect(HERMES_PLUGIN_INCOMPATIBLE_NOTICE).toContain('Hermes desktop plugin.js')
    expect(HERMES_PLUGIN_INCOMPATIBLE_NOTICE).toContain('不兼容')
    expect(HERMES_PLUGIN_INCOMPATIBLE_NOTICE).toContain('不提供一键安装')
  })

  it('labels pricing copy as a 2026 snapshot, not a real-time promise', () => {
    expect(PRODUCT_MCP_PRICING_NOTE).toContain('2026 快照')
    expect(PRODUCT_MCP_PRICING_NOTE).toContain('非实时承诺')
    for (const card of PRODUCT_MCP_CARDS) expect(card.description.length).toBeGreaterThan(10)
  })
})

describe('ProductMcpConfigPanel static render (P12-W23)', () => {
  const t = (key: string): string => key

  it('renders token prompt for api_key cards and disables save without a key', () => {
    const html = renderToStaticMarkup(createElement(ProductMcpConfigPanel, {
      card: byId('aixllaw'),
      token: '',
      onTokenChange: () => undefined,
      onAdd: () => undefined,
      onCancel: () => undefined,
      busy: false,
      t
    }))
    expect(html).toContain('portal.aixllaw.com/app/settings')
    expect(html).toContain('MCP_AIXLLAW_API_KEY')
    expect(html).toContain(PRODUCT_MCP_PRICING_NOTE)
    expect(html).toContain('disabled=""')
  })

  it('renders the keyless OpenAgreements card as saveable', () => {
    const html = renderToStaticMarkup(createElement(ProductMcpConfigPanel, {
      card: byId('open-agreements'),
      token: '',
      onTokenChange: () => undefined,
      onAdd: () => undefined,
      onCancel: () => undefined,
      busy: false,
      t
    }))
    expect(html).toContain('免账号、免密钥')
    expect(html).not.toContain('disabled=""')
  })
})
