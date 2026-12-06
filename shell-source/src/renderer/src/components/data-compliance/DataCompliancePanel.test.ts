import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { describeDataComplianceUnreachable, shapeDataComplianceStatus } from '@shared/ds-gui-api'
import { registerSlot } from '../../slots/slot-registry'
import {
  DataCompliancePanel,
  DataComplianceSidebarNav,
  DesensitizationPanel,
  DesensitizeSidebarNav
} from './DataCompliancePanel'

// #175 moved submission and history to the owning P pages; compatibility routes
// must render those pages rather than recreate the retired runtime UI.
describe('data compliance plugin navigation', () => {
  it('routes compliance history to the owning plugin page', () => {
    const remove = registerSlot('sidebar.pages', 'synthetic-compliance', { name: 'sidebar.pages', id: 'synthetic-compliance', key: 'workspace-compliance', scope: 'application' }, () => createElement('p', null, '合成合规任务页'))
    try {
      const html = renderToStaticMarkup(
        createElement(DataComplianceSidebarNav, {
          activeSection: 'history',
          onSectionChange: vi.fn()
        })
      )

      expect(html).toContain('本机合规审查')
      expect(renderToStaticMarkup(createElement(DataCompliancePanel, { activeSection: 'history', onSectionChange: vi.fn() }))).toContain('合成合规任务页')
    } finally { remove() }
  })

  it('routes desensitization history to the owning plugin page', () => {
    const remove = registerSlot('sidebar.pages', 'synthetic-privacy', { name: 'sidebar.pages', id: 'synthetic-privacy', key: 'workspace-privacy', scope: 'application' }, () => createElement('p', null, '合成脱敏复核页'))
    try {
      const html = renderToStaticMarkup(
        createElement(DesensitizeSidebarNav, {
          activeSection: 'results',
          onSectionChange: vi.fn()
        })
      )

      expect(html).toContain('本机脱敏')
      expect(renderToStaticMarkup(createElement(DesensitizationPanel, { activeSection: 'results', onSectionChange: vi.fn() }))).toContain('合成脱敏复核页')
    } finally { remove() }
  })

  it('names an unavailable plugin instead of advertising the retired submission UI', () => {
    const html = renderToStaticMarkup(
      createElement(DataCompliancePanel, {
        activeSection: 'review',
        onSectionChange: vi.fn(),
        modeScope: 'desensitize',
        desensitizeKind: 'material'
      })
    )

    expect(html).toContain('role="status"')
    expect(html).toContain('本机处理插件尚未就绪')
  })
})

// #123 空错误横幅修复（业主 2026-11-25 实测：材料脱敏/合规审查两页错误横幅
// 只剩感叹号图标空文案）。不变式：错误态必含非空具名文案 —— 主进程整形
// （shapeDataComplianceStatus）与通道异常分级（describeDataComplianceUnreachable）
// 两个入口对每一失败档位都产出非空文案，禁空横幅。
describe('data compliance error banner never renders empty (#123)', () => {
  it('shapes a 503 envelope with an empty/absent message into graded named text', () => {
    const named = shapeDataComplianceStatus({ ok: false, status: 503, body: '' })
    expect(named.ok).toBe(false)
    if (named.ok) return
    expect(named.message.length).toBeGreaterThan(0)
    expect(named.message).toContain('脱敏引擎')
  })

  it('shapes a 404 envelope into a named missing-backend text', () => {
    const named = shapeDataComplianceStatus({ ok: false, status: 404, body: 'not found' })
    expect(named.ok).toBe(false)
    if (named.ok) return
    expect(named.message).toContain('未装配')
    expect(named.message).toContain('404')
  })

  it('composes runtime reason + fix fields into the banner message', () => {
    const named = shapeDataComplianceStatus({
      ok: false,
      status: 503,
      body: JSON.stringify({ ok: false, reason: '未找到 Python 3.11-3.12 解释器', fix: '请点击重试' })
    })
    expect(named.ok).toBe(false)
    if (named.ok) return
    expect(named.message).toContain('未找到 Python 3.11-3.12 解释器')
    expect(named.message).toContain('请点击重试')
  })

  it('keeps a healthy environment passthrough intact', () => {
    const named = shapeDataComplianceStatus({
      ok: true,
      status: 200,
      body: JSON.stringify({ ok: true, python: 'py -3' })
    })
    expect(named.ok).toBe(true)
    expect(named.running).toBe(true)
    expect(named.installing).toBe(false)
  })

  it('maps an installing envelope so the banner is suppressed while installing', () => {
    const named = shapeDataComplianceStatus({
      ok: false,
      status: 503,
      body: JSON.stringify({ ok: false, installing: true, reason: '正在准备数据合规 Python 环境' })
    })
    expect(named.installing).toBe(true)
  })

  it('grades a runtime-offline channel failure as named unreachable text', () => {
    expect(describeDataComplianceUnreachable('runtime is not running')).toContain('不可达')
    expect(describeDataComplianceUnreachable('runtime_offline: ECONNREFUSED 127.0.0.1:1')).toContain('不可达')
    expect(describeDataComplianceUnreachable('')).toContain('数据合规服务启动失败')
    expect(describeDataComplianceUnreachable('some other ipc failure')).toContain('some other ipc failure')
  })

  it('never returns an empty message for any failure grade', () => {
    const grades: Array<{ ok: boolean; status: number; body: string }> = [
      { ok: false, status: 500, body: '' },
      { ok: false, status: 502, body: 'bad gateway' },
      { ok: false, status: 400, body: '{}' },
      { ok: false, status: 503, body: JSON.stringify({ reason: '' }) }
    ]
    for (const grade of grades) {
      const named = shapeDataComplianceStatus(grade)
      expect(named.ok).toBe(false)
      if (named.ok) continue
      expect(named.message.length).toBeGreaterThan(0)
    }
    for (const raw of ['', 'x']) {
      expect(describeDataComplianceUnreachable(raw).length).toBeGreaterThan(0)
    }
  })
})
