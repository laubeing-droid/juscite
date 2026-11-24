import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AirplaneModeCard, GeneralSettingsSection } from './settings-section-general'

// #97 全局离线开关：设置首屏专门开关（跑路版 A26 交互正本）。vitest 节点环境
// 无 jsdom（仓库既有口径=SSR 静态断言），效果回调链的真行为由票面探针
// probes/probe-97-airplane-switch.mjs 覆盖（壳 handler 编译产物 ↔ 真 runtime）。

const labels: Record<string, string> = {
  sectionGeneral: 'Basics',
  airplaneMode: 'Offline mode',
  airplaneModeDesc:
    'Enable offline mode to stop Juscite from reaching the network. Model chats go through the kernel own network channel and are not gated here.',
  airplaneModeOn: 'On: offline, all outbound requests denied',
  airplaneModeOff: 'Off: online, outbound allowed',
  airplaneModeBridgeMissing: 'bridge missing',
  airplaneModeLoadFailed: 'load failed: {{message}}'
}

const t = ((key: string) => labels[key] ?? key) as (key: string, values?: Record<string, unknown>) => string

describe('AirplaneModeCard (#97 全局离线开关)', () => {
  it('renders the dedicated settings-first-screen switch (跑路版 A26 文案锚)', () => {
    const html = renderToStaticMarkup(createElement(AirplaneModeCard, { t }))
    expect(html).toContain('Offline mode')
    expect(html).toContain('Enable offline mode to stop Juscite from reaching the network.')
    // 探针锚点：开关可被 DOM 定位（真壳验收同款纪律）
    expect(html).toContain('data-97-airplane-toggle')
  })

  it('states the kernel-channel boundary honestly (不冒充全断网)', () => {
    const html = renderToStaticMarkup(createElement(AirplaneModeCard, { t }))
    expect(html).toContain('not gated here')
  })

  it('starts undisabled-state-free while loading (闸状态未回读前开关不可点)', () => {
    const html = renderToStaticMarkup(createElement(AirplaneModeCard, { t }))
    // SSR 不跑 effect：enabled 仍为 null → 状态行不渲染，开关渲染为禁用
    expect(html).not.toContain('On: offline, all outbound requests denied')
    expect(html).not.toContain('Off: online, outbound allowed')
    expect(html).toContain('disabled')
  })

  it('renders as the FIRST card of the general section (设置首屏第一卡位次钉)', () => {
    // node 环境无 window：general 段渲染期既有裸 `typeof window.dsGui` 访问
    // （日志目录/诊断包按钮 disabled 判定）需要最小窗体垫片——组件运行环境本来就有。
    ;(globalThis as Record<string, unknown>).window = { dsGui: { platform: 'win32' } }
    const ctx = {
      t,
      tCommon: t,
      form: {
        locale: 'en',
        theme: 'system',
        uiFontScale: 'medium',
        notifications: { turnComplete: false },
        workspaceRoot: '/tmp/ws',
        appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
        log: { enabled: false, retentionDays: 3 }
      },
      selectControlClass: '',
      update: () => {},
      openOnboardingPreview: () => {},
      pickWorkspace: () => {},
      resetWorkspaceToDefault: () => {},
      workspacePickerError: null,
      logPath: '',
      logDirOpenError: null,
      setLogDirOpenError: () => {}
    }
    const html = renderToStaticMarkup(createElement(GeneralSettingsSection, { ctx }))
    const toggleAt = html.indexOf('data-97-airplane-toggle')
    const basicsAt = html.indexOf('Basics')
    expect(toggleAt).toBeGreaterThanOrEqual(0)
    expect(basicsAt).toBeGreaterThan(toggleAt)
  })
})
