/**
 * P12-W17（A0912）：通用 @实体提及选择器（纯 JS，零框架依赖）。
 */
const SAFE_URL_PREFIXES = ['/case/', '/doc/', '/evidence/', '/material/', '/note/', '/agent/']
const FILE_REF_RE = /^(?:\.\/|\.\.\/|\/|[A-Za-z]:\\|.*\.(?:pdf|docx?|xlsx?|pptx?|txt|md|png|jpe?g|csv|json)$)/i

export function isSafeMentionUrl(url) {
  const s = String(url ?? '').trim()
  if (!s || s.includes('..') || /^[a-z]+:/i.test(s) || s.startsWith('//')) return false
  return SAFE_URL_PREFIXES.some((p) => s.startsWith(p))
}

export function extractMentionAtCursor(value, cursor) {
  const text = String(value ?? '')
  const pos = Number.isInteger(cursor) ? Math.max(0, Math.min(cursor, text.length)) : text.length
  const prefix = text.slice(0, pos)
  const atIdx = prefix.lastIndexOf('@')
  if (atIdx < 0 || (atIdx > 0 && /[A-Za-z0-9._-]/.test(prefix[atIdx - 1]))) return null
  const query = prefix.slice(atIdx + 1)
  if (/\s/.test(query) || FILE_REF_RE.test(query)) return null
  return { start: atIdx, end: pos, query }
}

function renderDropdown(ctrl) {
  const { textarea, state } = ctrl
  if (typeof document === 'undefined' || !textarea?.parentElement) return
  if (!state.open) { if (ctrl.dropdownEl) ctrl.dropdownEl.style.display = 'none'; return }
  if (!ctrl.dropdownEl) {
    const el = document.createElement('div')
    el.setAttribute('data-p12-w17-mention-dropdown', 'true')
    el.setAttribute('role', 'listbox')
    el.style.cssText = 'position:relative;z-index:50;border:1px solid #cbd5e1;border-radius:6px;background:#fff;padding:4px;max-height:240px;overflow:auto;font-size:12px;'
    textarea.parentElement.appendChild(el)
    ctrl.dropdownEl = el
  }
  const dd = ctrl.dropdownEl
  dd.style.display = 'block'; dd.innerHTML = ''
  if (state.loading || state.items.length === 0) {
    const el = document.createElement('div')
    el.textContent = state.loading ? '搜索中…' : '无匹配实体'
    dd.appendChild(el); return
  }
  state.items.forEach((item, idx) => {
    const btn = document.createElement('button')
    btn.type = 'button'; btn.setAttribute('role', 'option')
    btn.setAttribute('aria-selected', String(idx === state.selectedIndex))
    btn.setAttribute('data-mention-key', `${item.type}:${item.id}`)
    btn.style.cssText = `display:block;width:100%;text-align:left;padding:4px 8px;border:none;border-radius:4px;cursor:pointer;background:${idx === state.selectedIndex ? '#e2e8f0' : 'transparent'};`
    btn.textContent = `[${item.type}] ${item.label} (${item.id})${item.preview ? ' — ' + item.preview.slice(0, 60) : ''}`
    btn.addEventListener('mousedown', (ev) => { ev.preventDefault(); ctrl.selectIndex(idx) })
    dd.appendChild(btn)
  })
}

async function fetchMentionItems(opts, query, signal) {
  if (typeof opts.fetchMentions === 'function') return opts.fetchMentions(query, { signal })
  if (typeof fetch === 'function') {
    const r = await fetch(`${opts.endpoint}?q=${encodeURIComponent(query)}`, { signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json()
  }
  return { items: [], mode: 'single_user_mode', unavailable: [{ type: 'all', status: 'unavailable', reason: 'no_fetcher' }] }
}

function scheduleMentionFetch(ctrl, opts) {
  if (ctrl.composing) return
  const range = extractMentionAtCursor(ctrl.textarea.value, ctrl.textarea.selectionStart)
  if (!range) { ctrl.close(); return }
  Object.assign(ctrl.state, { open: true, query: range.query, range, loading: true })
  renderDropdown(ctrl)
  ctrl.cancelInFlight()
  const seq = ++ctrl.reqSeq, abortCtrl = new AbortController()
  ctrl.activeAbort = abortCtrl
  const run = async () => {
    try {
      const res = await fetchMentionItems(opts, range.query, abortCtrl.signal)
      if (seq !== ctrl.reqSeq || abortCtrl.signal.aborted) return
      Object.assign(ctrl.state, {
        items: Array.isArray(res?.items) ? res.items : [], mode: res?.mode || 'single_user_mode',
        unavailable: Array.isArray(res?.unavailable) ? res.unavailable : [], selectedIndex: 0, loading: false,
      })
      renderDropdown(ctrl)
    } catch (err) {
      if (abortCtrl.signal.aborted || seq !== ctrl.reqSeq) return
      Object.assign(ctrl.state, { items: [], loading: false, unavailable: [{ type: 'all', status: 'unavailable', reason: err instanceof Error ? err.message : String(err) }] })
      renderDropdown(ctrl)
    }
  }
  if (opts.debounceMs <= 0) void run()
  else ctrl.timer = setTimeout(run, opts.debounceMs)
}

function createKeyHandler(ctrl) {
  return (ev) => {
    if (ctrl.composing || !ctrl.state.open) return
    if (ev.key === 'Escape') { ev.preventDefault?.(); ctrl.close() }
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault?.()
      const n = ctrl.state.items.length
      if (n > 0) { ctrl.state.selectedIndex = (ctrl.state.selectedIndex + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n; renderDropdown(ctrl) }
    } else if (ev.key === 'Enter' && ctrl.state.items.length > 0) {
      ev.preventDefault?.(); ctrl.selectIndex(ctrl.state.selectedIndex)
    }
  }
}

export function attachMentionPicker(textarea, rawOpts = {}) {
  const opts = { debounceMs: 150, endpoint: '/v1/dsh/plugin-api/api/juscite-workspace/mentions', ...rawOpts }
  const ctrl = {
    textarea, composing: false, timer: null, activeAbort: null, reqSeq: 0, dropdownEl: null,
    state: { open: false, query: '', range: null, items: [], selectedIndex: 0, loading: false, mode: 'single_user_mode', unavailable: [] },
    cancelInFlight() {
      if (ctrl.timer) { clearTimeout(ctrl.timer); ctrl.timer = null }
      if (ctrl.activeAbort) { ctrl.activeAbort.abort(); ctrl.activeAbort = null }
    },
    close() {
      ctrl.cancelInFlight()
      Object.assign(ctrl.state, { open: false, loading: false, items: [], query: '', range: null, selectedIndex: 0 })
      renderDropdown(ctrl)
    },
    selectIndex(index) {
      const item = ctrl.state.items[index]
      if (!item || !ctrl.state.range) return null
      const text = String(textarea.value ?? ''), tag = `@[${item.label}](${item.type}:${item.id})`
      const nextValue = text.slice(0, ctrl.state.range.start) + tag + ' ' + text.slice(ctrl.state.range.end)
      const nextCursor = ctrl.state.range.start + tag.length + 1
      textarea.value = nextValue
      if (typeof textarea.setSelectionRange === 'function') { try { textarea.setSelectionRange(nextCursor, nextCursor) } catch {} }
      const payload = { item, tag, start: ctrl.state.range.start, end: ctrl.state.range.end, value: nextValue, cursor: nextCursor }
      ctrl.close()
      if (typeof opts.onInsert === 'function') opts.onInsert(payload)
      return payload
    },
  }
  const triggerCheck = () => scheduleMentionFetch(ctrl, opts)
  const onCompositionStart = () => { ctrl.composing = true; ctrl.cancelInFlight() }
  const onCompositionEnd = () => { ctrl.composing = false; triggerCheck() }
  const onKeyDown = createKeyHandler(ctrl)
  const listeners = [['compositionstart', onCompositionStart], ['compositionend', onCompositionEnd], ['input', triggerCheck], ['keydown', onKeyDown]]
  if (textarea && typeof textarea.addEventListener === 'function') for (const [ev, fn] of listeners) textarea.addEventListener(ev, fn)
  return {
    getState: () => ({ ...ctrl.state, composing: ctrl.composing }),
    triggerCheck, selectIndex: ctrl.selectIndex, cancel: ctrl.close,
    openUrl: (item) => { const url = item?.url || ''; if (!isSafeMentionUrl(url)) return false; if (typeof opts.onOpen === 'function') opts.onOpen(url, item); return true },
    destroy() {
      ctrl.cancelInFlight()
      if (textarea && typeof textarea.removeEventListener === 'function') for (const [ev, fn] of listeners) textarea.removeEventListener(ev, fn)
      if (ctrl.dropdownEl?.parentElement) ctrl.dropdownEl.parentElement.removeChild(ctrl.dropdownEl)
      ctrl.dropdownEl = null
    },
  }
}
