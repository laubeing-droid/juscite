import React from 'react'

const h = React.createElement
const { useEffect, useState } = React

const VIZ_MODULE_ID = '@juscite/dsh-cases/viz-client'
const LEGACY_VIZ_MODULE_ID = '@juscite/dsh-viz/client'
const VIZ_BUNDLE_ROUTE = '/v1/dsh/plugin-api/api/juscite-viz/client-bundle'

let cachedPageFactory = null
let inflightLoad = null
const activeDisposers = []

function parseErrorBody(body, status) {
  try {
    const parsed = JSON.parse(body)
    if (parsed && typeof parsed.message === 'string' && parsed.message) return parsed.message
  } catch { /* non-JSON error body */ }
  return `可视化模块加载失败（状态 ${status ?? 'unknown'}）`
}

async function fetchVizBundleCode() {
  const req = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
  if (typeof req !== 'function') throw new Error('宿主请求通道未就绪')
  const res = await req(VIZ_BUNDLE_ROUTE, 'GET')
  if (!res || !res.ok || typeof res.body !== 'string' || !res.body.trim()) {
    throw new Error(parseErrorBody(res?.body || '', res?.status))
  }
  return res.body
}

async function injectAndCaptureFactory(code) {
  const loader = window.__ModuleLoader__
  if (!loader || typeof loader.load !== 'function' || typeof loader.require !== 'function') {
    throw new Error('宿主模块加载器未就绪')
  }
  let captured = null
  const origLoad = loader.load
  loader.load = (entry) => {
    if (entry && (entry.id === VIZ_MODULE_ID || entry.id === LEGACY_VIZ_MODULE_ID)) {
      captured = entry
    }
    return origLoad.call(loader, entry)
  }
  const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  const script = document.createElement('script')
  try {
    await new Promise((resolve, reject) => {
      script.src = blobUrl
      script.dataset.dshPlugin = VIZ_MODULE_ID
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('可视化按需脚本注入失败'))
      document.head.appendChild(script)
    })
  } finally {
    loader.load = origLoad
    URL.revokeObjectURL(blobUrl)
    script.remove()
  }
  if (!captured || typeof captured.factory !== 'function') {
    throw new Error('可视化按需包未注册有效模块工厂')
  }
  return { factory: captured.factory, requireFn: loader.require }
}

function materializeVizPage({ factory, requireFn }) {
  const mod = factory(requireFn)
  if (!mod || typeof mod.apply !== 'function') {
    throw new Error('可视化模块缺少 apply 入口')
  }
  let pageFactory = null
  const localDisposers = []
  const miniCtx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') localDisposers.push(dispose)
      return dispose
    },
    slots: {
      register(_decl, component) {
        pageFactory = component
        return () => {}
      },
      inject(_name, registrar) {
        return registrar()
      },
    },
    locale: { register() {}, bind: () => (key) => key },
  }
  try {
    mod.apply(miniCtx)
    if (typeof pageFactory !== 'function') throw new Error('可视化模块未注册页面组件')
    activeDisposers.push(...localDisposers)
    return pageFactory
  } catch (err) {
    for (let i = localDisposers.length - 1; i >= 0; i--) {
      try { localDisposers[i]() } catch { /* ignore cleanup errors */ }
    }
    throw err
  }
}

function loadVizPageFactory() {
  if (cachedPageFactory) return Promise.resolve(cachedPageFactory)
  if (!inflightLoad) {
    inflightLoad = fetchVizBundleCode()
      .then(injectAndCaptureFactory)
      .then(materializeVizPage)
      .then((fn) => { cachedPageFactory = fn; return fn })
      .finally(() => { inflightLoad = null })
  }
  return inflightLoad
}

export function VizLazyPage(props) {
  const [pageFactory, setPageFactory] = useState(() => cachedPageFactory)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (cachedPageFactory) {
      setPageFactory(() => cachedPageFactory)
      return
    }
    let alive = true
    setError('')
    loadVizPageFactory()
      .then((fn) => { if (alive) setPageFactory(() => fn) })
      .catch((err) => { if (alive) setError(String(err?.message || err || '可视化模块加载失败')) })
    return () => { alive = false }
  }, [attempt])

  if (pageFactory) return pageFactory(props)
  if (error) {
    return h('section', { className: 'jv-lazy-state', role: 'alert', style: { padding: 24 } },
      h('p', { style: { marginBottom: 12 } }, error),
      h('button', { type: 'button', onClick: () => setAttempt((n) => n + 1) }, '重试加载案件可视化'))
  }
  return h('section', { className: 'jv-lazy-state', role: 'status', style: { padding: 24 } },
    '正在按需加载案件可视化工作台…')
}
