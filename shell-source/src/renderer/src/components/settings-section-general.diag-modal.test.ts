// @vitest-environment jsdom
// #199（P2）防复发：诊断包导出失败/慢零可见反馈。
// 基线走查（probes/out/baseline-20261226/flow-F，S6 取证 + run0-smoke 19-diag-modal.png）：
// 「导出诊断包」点击后弹层仅在 collectDiagnostics 成功后才打开（原条件
// diagModalOpen && diagSummary），collect 慢（健康探针链路负载下可达几十秒，走查
// 实测 45s 零反馈）或失败时 diagError 渲染在「通用与高级设置」折叠 details 内
// 按钮正下方——弹层不开、折叠收起时错误不可见。
// 修复＝点击即开弹层（collect 挂起期间弹层内 role=status 具名收集态、页脚保存
// 动作不提前出现），失败具名错误落在弹层页脚既有 diagError 回执位（fixed 覆盖
// 层，不依赖折叠 details 展开与否）。
// 本测试以 jsdom 真渲染直驱真 DOM，复用票面同款挂载面（外观→通用与高级设置
// details→GeneralSettingsSection hideAppearance:true）：collect 挂起/拒绝/成功
// 三态 + 关闭后重开清除陈旧清单；修复前恰红在「点击后弹层不打开」「失败错误
// 不在弹层内」＝票面机制逐字同因。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import type { DiagnosticSummary } from '@shared/diagnostics-contract'

import { GeneralSettingsSection } from './settings-section-general'

// 与 locales/zh/settings.json 同源的关键字面（flow-F 驱动器弹层判据同款），
// 诊断链路断言锚真 UI 面；其余键回退键名。
const labels: Record<string, string> = {
  diagExportAction: '导出诊断包',
  diagModalTitle: '诊断包里有什么',
  diagCollecting: '正在收集诊断信息…',
  diagModalMeta: '{{version}} · {{platform}} · 最近 {{count}} 条错误记录',
  diagSaveAction: '选择保存位置…',
  diagSaveTextAction: '另存为 TXT',
  diagClose: '关闭'
}
const t = (key: string, values?: Record<string, unknown>): string =>
  (labels[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(values?.[name] ?? ''))

function makeSummary(version: string, entryMarker: string): DiagnosticSummary {
  return {
    generatedAt: '2026-12-27T00:00:00.000Z',
    app: { version, productName: 'Juscite' },
    system: { platform: 'win32', release: '10.0.26300', arch: 'x64', locale: 'zh-CN' },
    errors: [{
      ts: '2026-12-27T00:00:00.000Z',
      occurrenceCount: 1,
      feature: '诊断包导出',
      step: 'collect',
      code: 'diag_synthetic_code',
      summary: entryMarker
    }],
    health: { api: { status: 'ok', elapsedMs: 5 }, workspaceDb: { status: 'ok', elapsedMs: 7 } }
  }
}

const dsGuiStub: { collectDiagnostics: ReturnType<typeof vi.fn> } = { collectDiagnostics: vi.fn() }

let unmount: (() => Promise<void>) | null = null

async function mountSection(): Promise<void> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const ctx = {
    hideAppearance: true,
    t,
    tCommon: t,
    form: {
      locale: 'zh',
      theme: 'system',
      uiFontScale: 'medium',
      notifications: { turnComplete: false },
      workspaceRoot: '',
      appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
      log: { enabled: false, retentionDays: 7 }
    },
    selectControlClass: '',
    update: vi.fn(),
    openOnboardingPreview: vi.fn(),
    pickWorkspace: vi.fn(),
    resetWorkspaceToDefault: vi.fn(),
    workspacePickerError: null,
    logPath: '',
    logDirOpenError: null,
    setLogDirOpenError: vi.fn()
  }
  // 票面挂载面：外观分区「通用与高级设置」折叠 details（flow-F 驱动器展开后点击）
  const details = createElement('details', { open: true },
    createElement('summary', null, '通用与高级设置'),
    createElement('div', { className: 'mt-4' }, createElement(GeneralSettingsSection, { ctx })))
  await act(async () => {
    root.render(details)
  })
  unmount = async () => {
    await act(async () => { root.unmount() })
    container.remove()
  }
}

function diagExportButton(): HTMLButtonElement {
  const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('导出诊断包'))
  if (!btn) throw new Error('diag export button not mounted')
  return btn
}

function modalOverlay(): HTMLElement | null {
  const heading = [...document.querySelectorAll('h2')].find((h) => (h.textContent ?? '').includes('诊断包里有什么'))
  return heading ? heading.closest<HTMLElement>('.ds-no-drag') : null
}

async function clickExport(): Promise<void> {
  await act(async () => { diagExportButton().click(); await Promise.resolve(); await Promise.resolve() })
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { dsGui: unknown }).dsGui = { platform: 'win32', collectDiagnostics: dsGuiStub.collectDiagnostics }
  dsGuiStub.collectDiagnostics.mockReset()
})

afterEach(async () => {
  if (unmount) await unmount()
  unmount = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('#199 诊断包导出弹层打开即有反馈、失败具名错误可见', () => {
  it('collect 挂起期间弹层已在并显示具名收集态，成功落位后清单页照常渲染（修复前：弹层仅 collect 成功后打开，45s 零反馈）', async () => {
    let resolveCollect: (s: DiagnosticSummary) => void = () => {}
    dsGuiStub.collectDiagnostics.mockImplementation(
      () => new Promise<DiagnosticSummary>((resolve) => { resolveCollect = resolve }))
    await mountSection()
    await clickExport()
    // collect 未落位：弹层必须已在（票面机制锚），且收集态具名可见、页脚保存动作不提前出现
    const overlay = modalOverlay()
    expect(overlay).toBeTruthy()
    expect(overlay?.textContent).toContain('诊断包里有什么')
    expect(overlay?.querySelector('p[role="status"]')?.textContent).toContain('正在收集诊断信息')
    expect(overlay?.textContent).toContain('关闭')
    expect(overlay?.textContent).not.toContain('选择保存位置')
    // collect 成功落位：清单正文与元数据照常渲染（成功路径回归锚）
    await act(async () => { resolveCollect(makeSummary('0.9.0-synth', 'synthetic-fixed-entry-summary')) })
    expect(overlay?.textContent).toContain('0.9.0-synth')
    expect(overlay?.textContent).toContain('synthetic-fixed-entry-summary')
    expect(overlay?.textContent).toContain('选择保存位置')
    expect(overlay?.textContent).not.toContain('正在收集诊断信息')
  })

  it('collect 失败时具名错误渲染在打开的弹层覆盖层内（修复前：弹层不开，错误只落在折叠 details 内按钮正下方）', async () => {
    dsGuiStub.collectDiagnostics.mockRejectedValue(new Error('diag_collect_failed_named'))
    await mountSection()
    await clickExport()
    const overlay = modalOverlay()
    expect(overlay).toBeTruthy()
    expect(overlay?.textContent).toContain('诊断包里有什么')
    // 失败回执在弹层（fixed 覆盖层）内：不依赖「通用与高级设置」details 是否展开
    expect(overlay?.textContent).toContain('diag_collect_failed_named')
    // 收集态已退场（失败不是挂起）
    expect(overlay?.textContent).not.toContain('正在收集诊断信息')
  })

  it('collect 即时成功路径回归锚（对照例）：清单页元数据与保存动作照常、零错误回执', async () => {
    dsGuiStub.collectDiagnostics.mockResolvedValue(makeSummary('0.9.0-synth', 'synthetic-fixed-entry-summary'))
    await mountSection()
    await clickExport()
    const overlay = modalOverlay()
    expect(overlay).toBeTruthy()
    expect(overlay?.textContent).toContain('0.9.0-synth')
    expect(overlay?.textContent).toContain('win32')
    expect(overlay?.textContent).toContain('最近 1 条错误记录')
    expect(overlay?.textContent).toContain('另存为 TXT')
    expect(overlay?.textContent).toContain('选择保存位置')
    expect(overlay?.textContent).not.toContain('diag_collect_failed_named')
  })

  it('关闭后重新导出：陈旧清单被清除、收集态重新可见，弹层不残留上一份 summary', async () => {
    dsGuiStub.collectDiagnostics.mockResolvedValue(makeSummary('0.9.0-synth-v1', 'stale-v1-entry-summary'))
    await mountSection()
    await clickExport()
    expect(modalOverlay()?.textContent).toContain('0.9.0-synth-v1')
    // 关闭弹层
    const closeBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('关闭'))
    if (!closeBtn) throw new Error('close button not mounted')
    await act(async () => { closeBtn.click(); await Promise.resolve() })
    expect(modalOverlay()).toBeNull()
    // 重新导出，第二次 collect 挂起：弹层在位且显示收集态，不残留 v1 清单
    let resolveSecond: (s: DiagnosticSummary) => void = () => {}
    dsGuiStub.collectDiagnostics.mockImplementation(
      () => new Promise<DiagnosticSummary>((resolve) => { resolveSecond = resolve }))
    await clickExport()
    const reopened = modalOverlay()
    expect(reopened).toBeTruthy()
    expect(reopened?.querySelector('p[role="status"]')?.textContent).toContain('正在收集诊断信息')
    expect(reopened?.textContent).not.toContain('stale-v1-entry-summary')
    await act(async () => { resolveSecond(makeSummary('0.9.0-synth-v2', 'fresh-v2-entry-summary')) })
    expect(modalOverlay()?.textContent).toContain('0.9.0-synth-v2')
    expect(modalOverlay()?.textContent).toContain('fresh-v2-entry-summary')
  })
})
