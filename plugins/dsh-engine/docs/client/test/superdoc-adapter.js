window.__ModuleLoader__.load({ id: '@juscite/dsh-docs/client', factory: function (require) {
  const React = require('react'), h = React.createElement, { useEffect, useRef, useState } = React
  const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  const API = '/v1/dsh/plugin-api/api/juscite-docs/'
  let libraryPromise
  async function api(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '文书操作未完成')
    return value
  }
  const fromBase64 = text => Uint8Array.from(atob(text), value => value.charCodeAt(0))
  function toBase64(bytes) {
    let text = ''
    for (let index = 0; index < bytes.length; index += 32768) text += String.fromCharCode(...bytes.subarray(index, index + 32768))
    return btoa(text)
  }
  function loadLibrary(assetBase) {
    if (!libraryPromise) libraryPromise = new Promise((resolve, reject) => {
      const engineBase = new URL('docx-engine', assetBase)
      window.SUPERDOC_ENGINE_CDN_BASE_URL = engineBase.protocol === 'file:' ? engineBase.pathname : engineBase.href
      const css = document.createElement('link'), script = document.createElement('script')
      css.rel = 'stylesheet'; css.href = assetBase + 'superdoc/superdoc.min.css'; document.head.append(css)
      script.src = assetBase + 'superdoc/superdoc.min.js'
      script.onload = () => resolve(window.SuperDoc)
      script.onerror = () => { libraryPromise = undefined; reject(new Error('DOCX 编辑器静态资源未能加载')) }
      document.head.append(script)
    })
    return libraryPromise
  }
  function assertReceipt(receipt) {
    if (receipt?.success === false || receipt?.ok === false) throw new Error(receipt.failure?.message || receipt.reason || '编辑器拒绝了操作')
    return receipt
  }
  // Thin adapter over the shipped editor: the library owns OOXML, layout and revision decisions.
  async function createDocxEditor({ element, toolbar, bytes, filename, assetBase, onChange, onChanges, onError }) {
    const SuperDoc = await loadLibrary(assetBase)
    let instance, stopChanges
    await new Promise((resolve, reject) => {
      instance = new SuperDoc({
        selector: element, document: new File([bytes], filename || '文书.docx', { type: MIME }),
        documentMode: 'editing', user: { name: '文书编辑者' }, contained: true,
        ui: { toolbar: { container: toolbar } }, telemetry: { enabled: false },
        onReady: () => resolve(), onEditorUpdate: () => onChange?.(),
        onContentError: ({ error }) => reject(error),
        onException: ({ error, message }) => { const failure = error instanceof Error ? error : new Error(message || String(error)); onError?.(failure); reject(failure) },
      })
    })
    stopChanges = instance.ui.trackChanges.observe(snapshot => onChanges?.(snapshot))
    const doc = () => instance.getDocumentApi()
    return {
      instance,
      async save() { const blob = await instance.export({ triggerDownload: false, policies: { trackedChanges: 'review-preserving' } }); return new Uint8Array(await blob.arrayBuffer()) },
      async propose(change) {
        if (typeof change.before !== 'string' || !change.before.length || typeof change.after !== 'string') throw new Error('Agent 修改须提供非空原文与修改后正文')
        const previous = await doc().trackChanges.list({ in: 'all' })
        const matches = await doc().query.match({ select: { type: 'text', pattern: change.before }, require: 'all' })
        if (matches.items.length !== 1 || matches.total > 1) throw new Error(matches.items.length ? '原文存在多处，须提供唯一定位后重试' : '原文已变动，未应用此条 Agent 修改')
        assertReceipt(await doc().replace({ ref: matches.items[0].handle.ref, text: change.after }, { changeMode: 'tracked', expectedRevision: matches.evaluatedRevision, author: { name: change.author || 'Agent' }, ...(change.created_at ? { date: change.created_at } : {}) }))
        const current = await doc().trackChanges.list({ in: 'all' })
        const ids = current.items.filter(row => !previous.items.some(old => old.id === row.id)).map(row => row.id)
        if (!ids.length) throw new Error('编辑器未返回可审阅修订，未确认 Agent 修改')
        return ids
      },
      async decide(id, decision) {
        const current = await doc().trackChanges.list({ in: 'all' })
        assertReceipt(await doc().trackChanges.decide({ decision, target: { kind: 'id', id } }, { expectedRevision: current.evaluatedRevision }))
      },
      async locate(id) { instance.ui.trackChanges.setActive(id); const result = await instance.ui.trackChanges.scrollTo(id); if (result?.success === false || result?.ok === false) throw new Error('此项修订当前无法定位') },
      setMode(mode) { instance.setDocumentMode(mode) },
      destroy() { stopChanges?.(); instance.destroy() },
    }
  }
  return { createDocxEditor }
} })