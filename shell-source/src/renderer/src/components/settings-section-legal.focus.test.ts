// @vitest-environment jsdom
// #198（P2）防复发：法律同意门 autofocus 冷启动竞态 + 夺焦后 Escape 失效。
// 基线走查（probes/out/baseline-20261226/blind-1，v3/v4/v6/v7/v8/v9 多跑实录）：
// A（竞态）——试焦只在 rAF 里单次执行，getClientRects 为空即静默放弃，冷启动
//   activeElement=BODY（v7/v8 两跑复现），第一次 Tab 直接逃出遮罩落到窗口标题栏
//   （S2.3 trace '1:<BUTTON><<ESCAPED'）；热启动对照 S7c autofocus 正常（focusTag=H2）
//   ＝启动期布局竞速。B（夺焦后 Escape 死）——真鼠标点遮罩空白区后 activeElement=BODY，
//   按 Escape 门不关（v3/v4/v6/v9 四跑一致，focusTag=BODY escapeDismissed=false）：
//   Escape 分支只挂在面板 onKeyDown 上，焦点在 body 时事件不经过面板。
// 修复＝有界重试（250ms tick、4s 预算、已在框内不夺焦）＋ window 级 Escape 兜底
// （焦点在面板内时让位给面板 onKeyDown 防双触发）。本测试以 jsdom 真渲染直驱真
// DOM 焦点链断言该机制面；jsdom 不做布局，getClientRects 以桩面模拟「布局未就绪/
// 就绪」两态——修复前恰红在「布局就绪后焦点仍不入框」与「焦点在 body 时 Escape
// 不关门」＝票面机制逐字同因。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'

const nativeSettings = vi.hoisted(() => ({ getSettings: vi.fn(), setSettings: vi.fn() }))
vi.mock('../agent/runtime-client', () => ({ rendererRuntimeClient: nativeSettings }))

import { LegalConsentBoundary } from './settings-section-legal'

// jsdom 无布局：getClientRects 恒空列表，代码里的布局守卫读不到真值；
// 以桩面显式切换「布局未就绪（冷启动竞速败局）/已就绪」两态。
let layoutReady = false
const EMPTY_RECTS = { length: 0, item: () => null } as unknown as DOMRectList
const READY_RECTS = { length: 1, item: () => null } as unknown as DOMRectList

let unmountGate: (() => Promise<void>) | null = null

async function mountGate(): Promise<void> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(LegalConsentBoundary, null, createElement('button', { type: 'button', 'data-legal-child-probe': 'true' }, '底层会话内容')))
  })
  // getSettings 异步落位（pending 定形、遮罩挂载），再等一拍让首试 rAF 跑完。
  await act(async () => {})
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)) })
  unmountGate = async () => {
    await act(async () => { root.unmount() })
    container.remove()
  }
}

afterEach(async () => {
  if (unmountGate) await unmountGate()
  unmountGate = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  nativeSettings.getSettings.mockResolvedValue({ legalConsent: null })
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => (layoutReady ? READY_RECTS : EMPTY_RECTS))
  layoutReady = false
})

function gatePanel(): HTMLElement {
  const panel = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
  if (!panel) throw new Error('legal consent dialog not mounted')
  return panel
}

async function settle(ms = 400): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

describe('#198 legal consent gate autofocus race and Escape at any focus state', () => {
  it('cold-start layout race: when the first attempt lands empty, the gate retries instead of giving up (repro A: focus stuck on BODY, first Tab escaped the overlay)', async () => {
    await mountGate()
    const panel = gatePanel()
    // 布局未就绪期：首试落空（票面 v7/v8 实录形态，焦点滞留 body）。
    expect(panel.contains(document.activeElement)).toBe(false)
    // 布局就绪后（重试窗内）：焦点必须被收进对话框，不得静默放弃。
    layoutReady = true
    await settle()
    expect(document.activeElement).toBe(panel.querySelector('h2'))
  })

  it('warm start: autofocus lands on the dialog heading as usual (baseline S7c 对照)', async () => {
    layoutReady = true
    await mountGate()
    expect(document.activeElement).toBe(gatePanel().querySelector('h2'))
  })

  it('Escape still defers after a mask click stole focus to BODY (repro B: escapeDismissed=false in v3/v4/v6/v9)', async () => {
    layoutReady = true
    await mountGate()
    const panel = gatePanel()
    expect(document.activeElement).toBe(panel.querySelector('h2'))
    // 真鼠标点遮罩空白区的可观察面：焦点离框落到 body（遮罩自身无 tabIndex 停点）。
    ;(panel.querySelector('h2') as HTMLElement).blur()
    expect(document.activeElement).toBe(document.body)
    const defer = panel.querySelector<HTMLButtonElement>('button[data-legal-defer]')
    if (!defer) throw new Error('defer button not found')
    let deferClicks = 0
    defer.addEventListener('click', () => { deferClicks++ })
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { document.body.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
    expect(deferClicks).toBe(1)
    expect(document.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull()
    // 门放行：底层内容重新可见（「暂不确认」语义＝不写同意记录、放行使用）。
    expect(document.querySelector('[data-legal-child-probe]')).toBeTruthy()
    expect(nativeSettings.setSettings).not.toHaveBeenCalled()
  })

  it('Escape with focus inside the panel still defers via the panel handler and fires exactly once (window fallback must not double-fire)', async () => {
    layoutReady = true
    await mountGate()
    const panel = gatePanel()
    const defer = panel.querySelector<HTMLButtonElement>('button[data-legal-defer]')
    if (!defer) throw new Error('defer button not found')
    defer.focus()
    let deferClicks = 0
    defer.addEventListener('click', () => { deferClicks++ })
    await act(async () => { defer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(deferClicks).toBe(1)
    expect(document.querySelector('[role="dialog"][aria-modal="true"]')).toBeNull()
  })

  it('retries and access-state-refreshed never steal focus from a control the user already reached inside the panel', async () => {
    layoutReady = true
    await mountGate()
    const panel = gatePanel()
    const checkbox = panel.querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (!checkbox) throw new Error('consent checkbox not found')
    checkbox.focus()
    window.dispatchEvent(new Event('juscite:access-state-refreshed'))
    await settle()
    expect(document.activeElement).toBe(checkbox)
  })
})
