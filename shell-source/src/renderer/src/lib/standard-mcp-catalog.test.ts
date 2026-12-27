import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { NETWORK_DEPENDENT_MCP_SERVER_IDS } from '../mcp-server-policy'
import {
  STANDARD_MCP_PRESETS,
  STANDARD_MCP_SERVICE_LABELS,
  buildContext7McpConfig,
  buildFilesystemMcpConfig,
  buildGithubMcpConfig,
  buildPlaywrightMcpConfig
} from './standard-mcp-catalog'
import { McpSettingsSection } from '../components/settings-section-mcp'

describe('S2-C8 standard batch MCP catalog', () => {
  it('defines all four standard presets default disabled with exact transport and network policy', () => {
    expect(STANDARD_MCP_PRESETS.map((p) => p.id)).toEqual(['filesystem', 'github', 'context7', 'playwright'])
    for (const preset of STANDARD_MCP_PRESETS) {
      const cfg = preset.build('')
      const entry = cfg.servers[preset.id]
      expect(entry?.enabled).toBe(false)
      expect(entry?.transport).toBe('stdio')
      expect(STANDARD_MCP_SERVICE_LABELS[preset.id]).toBeTruthy()
    }

    const fsEntry = buildFilesystemMcpConfig().servers.filesystem
    expect(fsEntry.command).toBe('node')
    expect(fsEntry.args).toEqual(['juscite-bundled:filesystem'])
    expect(fsEntry.trustScope).toBe('workspace')
    expect(NETWORK_DEPENDENT_MCP_SERVER_IDS).not.toContain('filesystem')

    expect(NETWORK_DEPENDENT_MCP_SERVER_IDS).toEqual(['github', 'context7', 'playwright'])
    expect(buildGithubMcpConfig('Bearer probe-gh-token').servers.github.env).toEqual({
      GITHUB_PERSONAL_ACCESS_TOKEN: 'probe-gh-token'
    })
    expect(buildContext7McpConfig().servers.context7.args).toEqual(['-y', '@upstash/context7-mcp@latest'])
    expect(buildPlaywrightMcpConfig().servers.playwright.args).toEqual(['-y', '@playwright/mcp@latest'])
  })

  it('keeps PluginMarketplaceView.tsx completely free of npx literals', () => {
    const src = readFileSync(fileURLToPath(new URL('../components/PluginMarketplaceView.tsx', import.meta.url)), 'utf8')
    expect(src).not.toMatch(/['"]npx['"]/)
  })

  it('renders all 13 approved connector cards in McpSettingsSection without duplicates', () => {
    const html = renderToStaticMarkup(createElement(McpSettingsSection, {
      ctx: {
        mcpConfigText: JSON.stringify({ enabled: false, servers: {} }),
        loadMcpConfig: () => undefined,
        saveMcpConfig: async () => true,
        setMcpConfigText: () => undefined,
        refreshJusciteDiagnostics: () => undefined
      }
    }))
    const expectedCards = [
      '北大法宝连接器',
      '威科先行连接器',
      '企查查连接器',
      '天眼查连接器',
      '元典开放平台连接器',
      '爱小律连接器',
      'OpenAgreements连接器',
      'AnySearch连接器',
      '中国官方法规库连接器',
      '本机文件访问连接器',
      'GitHub连接器',
      'Context7连接器',
      'Playwright连接器'
    ]
    for (const label of expectedCards) {
      const count = html.split(`aria-label="${label}"`).length - 1
      expect(count, `card ${label}`).toBe(1)
    }
    expect(html).toContain('授权登录威科先行')
  })
})
