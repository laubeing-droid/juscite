/**
 * #229 法律法规页一键回跳来源案件守卫。
 * 加载真实构建产物 legal/client/index.js，在 JSDOM + React 下验证：
 *   1. 携带 navigationTarget.caseId 时渲染「返回案件」按钮，1 次点击即调用 onNavigateApplication('juscite-cases-workbench', { caseId })。
 *   2. 打开法规原文详情后，详情面板内同样具备一键回跳案件入口。
 *   3. 未携带 caseId 或空白 caseId 时隐藏回跳按钮。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const BUNDLE_PATH = join(REPO_ROOT, 'plugins/dsh-engine/legal/client/index.js')
const shellRequire = createRequire(join(REPO_ROOT, 'shell-source/package.json'))
const React = shellRequire('react')
const jsxRuntime = shellRequire('react/jsx-runtime')
const { JSDOM } = shellRequire('jsdom')

function createRuntimeStub() {
  const sampleDoc = {
    id: 'law-doc-1', title: '中华人民共和国民法典', status: '01', documentNumber: '主席令第45号',
    issuingAuthority: '全国人民代表大会', publicationDate: '2020-05-28', effectiveDate: '2021-01-01',
    sourceUrl: 'https://flk.npc.gov.cn/detail2.html', contentAvailability: 'full_text',
    preamble: '', history: [], articles: [{ index: 1, context: [], articleNo: '第一条', content: '为了保护民事主体的合法权益……' }],
  }
  return async (path) => {
    if (path.includes('/source-settings')) return { ok: true, status: 200, body: JSON.stringify({ enabled: false, lastClaimDate: '', lastError: '' }) }
    if (path.includes('/laws/status') || path.includes('/juscite.law.library/status')) return { ok: true, status: 200, body: JSON.stringify({ available: true, complete: true, dataVersion: '2026.12', documentCount: 1, updatePhase: 'current' }) }
    if (path.includes('/facets')) return { ok: true, status: 200, body: JSON.stringify({ categories: [] }) }
    if (path.includes('/search')) return { ok: true, status: 200, body: JSON.stringify({ total: 1, items: [{ id: sampleDoc.id, title: sampleDoc.title, status: '01', category: '法律', articleCount: 1, snippet: '保护民事主体合法权益' }] }) }
    if (path.includes('/document') || path.includes('/get')) return { ok: true, status: 200, body: JSON.stringify(sampleDoc) }
    return { ok: true, status: 200, body: '{}' }
  }
}

function setupLegalBundleHarness() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://127.0.0.1/' })
  dom.window.document.oninput = null
  const globals = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Element', 'IS_REACT_ACT_ENVIRONMENT']
  const saved = new Map(globals.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  const defineGlobal = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true })
  defineGlobal('window', dom.window)
  defineGlobal('document', dom.window.document)
  defineGlobal('navigator', dom.window.navigator)
  defineGlobal('HTMLElement', dom.window.HTMLElement)
  defineGlobal('Node', dom.window.Node)
  defineGlobal('Element', dom.window.Element)
  defineGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const ReactDOMClient = shellRequire('react-dom/client')

  const slots = new Map()
  const cleanups = []
  dom.window.jusciteRuntimeRequest = createRuntimeStub()
  dom.window.dsGui = { runtimeRequest: dom.window.jusciteRuntimeRequest, nativeWindowCommand: async () => ({}) }
  let plugin
  dom.window.__ModuleLoader__ = {
    load: ({ factory }) => {
      plugin = factory((id) => {
        if (id === 'react') return React
        if (id === 'react/jsx-runtime') return jsxRuntime
        if (id === 'react-dom') return ReactDOMClient
        throw new Error(`unexpected external require: ${id}`)
      })
    },
  }
  new Function('window', 'document', readFileSync(BUNDLE_PATH, 'utf8'))(dom.window, dom.window.document)
  plugin.apply({
    slots: { register: (decl, renderer) => slots.set(decl.key, renderer) },
    effect: (fn) => { const stop = fn(); if (typeof stop === 'function') cleanups.push(stop) },
  })
  const rootEl = dom.window.document.getElementById('root')
  const root = ReactDOMClient.createRoot(rootEl)
  const teardown = async () => {
    await React.act(async () => { root.unmount() })
    for (const stop of cleanups) stop()
    dom.window.close()
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc)
      else delete globalThis[k]
    }
  }
  return { dom, root, rootEl, renderLegalLibrary: slots.get('legal-library'), teardown }
}

test('法律法规页携带 navigationTarget.caseId 时渲染一键回跳按钮并在详情内可用', async () => {
  const { dom, root, rootEl, renderLegalLibrary, teardown } = setupLegalBundleHarness()
  try {
    assert.equal(typeof renderLegalLibrary, 'function', 'legal-library slot 须已注册')
    const calls = []
    const onNavigateApplication = (appKey, target) => { calls.push({ appKey, target }); return true }

    await React.act(async () => {
      root.render(renderLegalLibrary({ navigationTarget: { caseId: 'case-alpha-229' }, onNavigateApplication }))
    })
    await React.act(async () => { await new Promise((r) => setTimeout(r, 30)) })

    const headerBtn = rootEl.querySelector('header.legal-data-head button[data-action="back-to-case"]')
    assert.ok(headerBtn, '页头应渲染「返回案件」按钮')
    assert.equal(headerBtn.getAttribute('data-case-id'), 'case-alpha-229')
    assert.ok(headerBtn.textContent.includes('返回案件'))

    await React.act(async () => { headerBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    assert.deepEqual(calls, [{ appKey: 'juscite-cases-workbench', target: { caseId: 'case-alpha-229' } }])

    const card = rootEl.querySelector('.legal-result-card')
    assert.ok(card, '法规检索结果卡应已加载')
    await React.act(async () => { card.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    await React.act(async () => { await new Promise((r) => setTimeout(r, 30)) })

    const detailBtn = rootEl.querySelector('aside.legal-detail-panel button[data-action="back-to-case"]')
    assert.ok(detailBtn, '法规原文详情面板内应渲染「返回案件」按钮')
    await React.act(async () => { detailBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[1], { appKey: 'juscite-cases-workbench', target: { caseId: 'case-alpha-229' } })
  } finally {
    await teardown()
  }
})

test('法律法规页未携带 caseId 或为空白时隐藏回跳按钮', async () => {
  const { root, rootEl, renderLegalLibrary, teardown } = setupLegalBundleHarness()
  try {
    const onNavigateApplication = () => true
    for (const target of [undefined, {}, { caseId: '' }, { caseId: '   ' }]) {
      await React.act(async () => {
        root.render(renderLegalLibrary({ navigationTarget: target, onNavigateApplication }))
      })
      await React.act(async () => { await new Promise((r) => setTimeout(r, 20)) })
      assert.equal(rootEl.querySelectorAll('button[data-action="back-to-case"]').length, 0, `target=${JSON.stringify(target)} 不应渲染回跳按钮`)
    }
  } finally {
    await teardown()
  }
})
