import { describe, expect, it } from 'vitest'
import {
  isNetworkError,
  isNetworkDependentMcpServer,
  isLenientMcpServer,
  LENIENT_MCP_SERVER_IDS,
  normalizeMcpServerDiagnostic
} from './mcp-server-policy'

describe('isNetworkError', () => {
  it('识别超时与连接中断类错误', () => {
    expect(isNetworkError('MCP error -32001: Request timed out')).toBe(true)
    // stdio/npx 类服务在无外网时的典型表现：进程起来又立刻断
    expect(isNetworkError('MCP error -32000: Connection closed')).toBe(true)
    expect(isNetworkError('fetch failed')).toBe(true)
    expect(isNetworkError('getaddrinfo ENOTFOUND registry.npmjs.org')).toBe(true)
    expect(isNetworkError('')).toBe(false)
  })

  it('不把鉴权类错误当成网络问题', () => {
    expect(isNetworkError('401 Unauthorized: invalid token')).toBe(false)
    expect(isNetworkError('403 Forbidden')).toBe(false)
  })
})

describe('normalizeMcpServerDiagnostic', () => {
  it('外网服务连不上时转成"需要网络环境"，不保留红色错误（flint-chart 为随包离线本机件，不属联网）', () => {
    // P12-W87（主审改口 2026-12-14）：flint-chart 改为受信固定随包入口，离线可用，不再归联网依赖。
    expect(isNetworkDependentMcpServer('flint-chart')).toBe(false)
    for (const id of ['github', 'context7', 'playwright']) {
      const policy = normalizeMcpServerDiagnostic(id, {
        status: 'error',
        lastError: 'MCP error -32000: Connection closed',
        enabled: true
      })
      // 批7-10（issue #28）诚实标注：context7/playwright 迁出 LENIENT，
      // 连接失败走「需要网络环境」形态，绝不强制显示为已连接
      expect(policy.requiresNetwork).toBe(true)
      expect(policy.lastError).toBe('')
      expect(policy.status).not.toBe('connected')
    }
  })

  it('lenient 强制已连接名单已清空（诚实标注迁移后机制保留、名单为空）', () => {
    expect(LENIENT_MCP_SERVER_IDS).toEqual([])
    expect(isLenientMcpServer('context7')).toBe(false)
    expect(isLenientMcpServer('playwright')).toBe(false)
  })

  it('鉴权类错误仍然原样报出，不被吞掉', () => {
    const policy = normalizeMcpServerDiagnostic('github', {
      status: 'error',
      lastError: '401 Unauthorized',
      enabled: true
    })
    expect(policy.requiresNetwork).toBe(false)
    expect(policy.status).toBe('error')
    expect(policy.lastError).toBe('401 Unauthorized')
  })
})
