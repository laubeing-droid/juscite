/**
 * S2-C8 标准批（Standard Batch）MCP 预设目录：
 *   - filesystem：本机随包 SDK stdio（离线可用，零 npx，不进入 NETWORK_DEPENDENT_MCP_SERVER_IDS）
 *   - github / context7 / playwright：标准 npx stdio 预设（全部默认停用、零首屏联网，
 *     与 mcp-server-policy.ts 的 NETWORK_DEPENDENT_MCP_SERVER_IDS 对齐）。
 *
 * 本模块独立于 PluginMarketplaceView.tsx，确保 PluginMarketplaceView.test.ts:148
 * 禁 npx 字面量守卫与 P13 源码切片标记零触碰。
 */
import type { ConnectorMcpPreset } from './connector-mcp-catalog'
import { normalizeConnectorToken } from './connector-mcp-catalog'

export function buildFilesystemMcpConfig(): { servers: Record<string, Record<string, unknown>> } {
  return {
    servers: {
      filesystem: {
        name: '本机文件访问',
        enabled: false,
        transport: 'stdio',
        command: 'node',
        args: ['juscite-bundled:filesystem'],
        trustScope: 'workspace',
        trustedWorkspaceRoots: [],
        timeoutMs: 30000
      }
    }
  }
}

export function buildGithubMcpConfig(token = ''): { servers: Record<string, Record<string, unknown>> } {
  const normalized = normalizeConnectorToken(token)
  return {
    servers: {
      github: {
        name: 'GitHub',
        enabled: false,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        env: normalized ? { GITHUB_PERSONAL_ACCESS_TOKEN: normalized } : {},
        trustScope: 'user',
        timeoutMs: 60000
      }
    }
  }
}

export function buildContext7McpConfig(): { servers: Record<string, Record<string, unknown>> } {
  return {
    servers: {
      context7: {
        name: 'Context7',
        enabled: false,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@upstash/context7-mcp@latest'],
        trustScope: 'user',
        timeoutMs: 60000
      }
    }
  }
}

export function buildPlaywrightMcpConfig(): { servers: Record<string, Record<string, unknown>> } {
  return {
    servers: {
      playwright: {
        name: 'Playwright',
        enabled: false,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@playwright/mcp@latest'],
        trustScope: 'user',
        timeoutMs: 60000
      }
    }
  }
}

export const STANDARD_MCP_SERVICE_LABELS: Record<string, string> = {
  filesystem: '本机文件访问（随包离线）',
  github: 'GitHub 仓库与 Issue',
  context7: 'Context7 技术文档检索',
  playwright: 'Playwright 浏览器自动化'
}

export const STANDARD_MCP_PRESETS: readonly ConnectorMcpPreset[] = [
  {
    id: 'filesystem',
    name: '本机文件访问',
    description: '随包本机文件系统 MCP（离线可用、零 npx，严格限制在授权工作区目录内；写操作需逐次审批）',
    help: 'https://modelcontextprotocol.io/docs',
    needsToken: false,
    build: buildFilesystemMcpConfig
  },
  {
    id: 'github',
    name: 'GitHub',
    description: '查询 GitHub 仓库、Issue 与 PR（需联网环境；默认关闭，可按需配置个人令牌）',
    help: 'https://github.com/settings/tokens',
    needsToken: false,
    build: buildGithubMcpConfig
  },
  {
    id: 'context7',
    name: 'Context7',
    description: '检索最新开源库与框架官方文档（免密、需联网环境，默认关闭）',
    help: 'https://github.com/upstash/context7',
    needsToken: false,
    build: buildContext7McpConfig
  },
  {
    id: 'playwright',
    name: 'Playwright',
    description: '浏览器页面检查与自动化操作（免密、需联网环境，默认关闭）',
    help: 'https://github.com/microsoft/playwright-mcp',
    needsToken: false,
    build: buildPlaywrightMcpConfig
  }
]
