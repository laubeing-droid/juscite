/**
 * P12-W17（A0912）：通用 @实体提及选择器（纯 JS，零框架依赖）。
 *
 * - 支持真实 `<textarea>` 与单元测试受控桩；
 * - 中文 IME compositionstart / compositionend 期间绝不误触发；
 * - 普通文件引用（如 `@./a.pdf`、`@/abs`、`@C:\...`、`@file.docx`）不触发实体选择器；
 * - 防抖调用 fetchMentions(query, { signal })，每次新输入/Esc/销毁自动 abort 在途请求；
 * - 键盘上下选择、Enter 插入、Esc 取消；插入后按 `type+id` 唯一标识并支持安全点击回跳。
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
  if (atIdx < 0) return null
  // 邮箱地址等词内 @ 不触发
  if (atIdx > 0 && /[A-Za-z0-9._-]/.test(prefix[atIdx - 1])) return null
  const query = prefix.slice(atIdx + 1)
  if (/\s/.test(query)) return null
  // 普通文件引用不触发实体选择器
  if (FILE_REF_RE.test(query)) return null
  return { start: atIdx, end: pos, query }
}

export function attachMentionPicker(textarea, {
  fetchMentions,
  onInsert,
  onOpen,
  debounceMs = 150,
  endpoint = '/v1/dsh/plugin-api/api/juscite-workspace/mentions',
} = {}) {
  let composing = false
  let timer = null
  let activeAbort = null
  let reqSeq = 0
  let dropdownEl = null
  const state = {
    open: false,
    query: '',
    range: null,
    items: [],
    selectedIndex: 0,
    loading: false,
    mode: 'single_user_mode',
    unavailable: [],
  }

  const doFetch = async (query, signal) => {
    if (typeof fetchMentions === 'function') {
      return fetchMentions(query, { signal })
    }
    if (typeof fetch === 'function') {
      const r = await fetch(`${endpoint}?q=${encodeURIComponent(query)}`, { signal })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r.json()
    }
    return { items: [], mode: 'single_user_mode', unavailable: [{ type: 'all', status: 'unavailable', reason: 'no_fetcher' }] }
  }

  const cancelInFlight = () => {
    if (timer) { clearTimeout(timer); timer = null }
    if (activeAbort) { activeAbort.abort(); activeAbort = null }
  }

  const render = () => {
    if (typeof document === 'undefined' || !textarea?.parentElement) return
    if (!state.open) {
      if (dropdownEl) dropdownEl.style.display = 'none'
      return
    }
    if (!dropdownEl) {
      dropdownEl = document.createElement('div')
      dropdownEl.setAttribute('data-p12-w17-mention-dropdown', 'true')
      dropdownEl.setAttribute('role', 'listbox')
      dropdownEl.style.cssText = 'position:relative;z-index:50;border:1px solid #cbd5e1;border-radius:6px;background:#fff;padding:4px;max-height:240px;overflow:auto;font-size:12px;'
      textarea.parentElement.appendChild(dropdownEl)
    }
    dropdownEl.style.display = 'block'
    dropdownEl.innerHTML = ''
    if (state.loading) {
      const el = document.createElement('div')
      el.textContent = '搜索中…'
      dropdownEl.appendChild(el)
      return
    }
    if (state.items.length === 0) {
      const el = document.createElement('div')
      el.textContent = '无匹配实体'
      dropdownEl.appendChild(el)
      return
    }
    state.items.forEach((item, idx) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.setAttribute('role', 'option')
      btn.setAttribute('aria-selected', String(idx === state.selectedIndex))
      btn.setAttribute('data-mention-key', `${item.type}:${item.id}`)
      btn.style.cssText = `display:block;width:100%;text-align:left;padding:4px 8px;border:none;border-radius:4px;cursor:pointer;background:${idx === state.selectedIndex ? '#e2e8f0' : 'transparent'};`
      btn.textContent = `[${item.type}] ${item.label} (${item.id})${item.preview ? ' — ' + item.preview.slice(0, 60) : ''}`
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault()
        selectIndex(idx)
      })
      dropdownEl.appendChild(btn)
    })
  }

  const close = () => {
    cancelInFlight()
    state.open = false
    state.loading = false
    state.items = []
    state.query = ''
    state.range = null
    state.selectedIndex = 0
    render()
  }

  const selectIndex = (index) => {
    const item = state.items[index]
    if (!item || !state.range) return null
    const text = String(textarea.value ?? '')
    const tag = `@[${item.label}](${item.type}:${item.id})`
    const nextValue = text.slice(0, state.range.start) + tag + ' ' + text.slice(state.range.end)
    const nextCursor = state.range.start + tag.length + 1
    textarea.value = nextValue
    if (typeof textarea.setSelectionRange === 'function') {
      try { textarea.setSelectionRange(nextCursor, nextCursor) } catch {}
    }
    const payload = { item, tag, start: state.range.start, end: state.range.end, value: nextValue, cursor: nextCursor }
    close()
    if (typeof onInsert === 'function') onInsert(payload)
    return payload
  }

  const openUrl = (item) => {
    const url = item?.url || ''
    if (!isSafeMentionUrl(url)) return false
    if (typeof onOpen === 'function') onOpen(url, item)
    return true
  }

  const triggerCheck = () => {
    if (composing) return
    const range = extractMentionAtCursor(textarea.value, textarea.selectionStart)
    if (!range) {
      close()
      return
    }
    state.open = true
    state.query = range.query
    state.range = range
    state.loading = true
    render()
    cancelInFlight()
    const seq = ++reqSeq
    const ctrl = new AbortController()
    activeAbort = ctrl
    const run = async () => {
      try {
        const res = await doFetch(range.query, ctrl.signal)
        if (seq !== reqSeq || ctrl.signal.aborted) return
        state.items = Array.isArray(res?.items) ? res.items : []
        state.mode = res?.mode || 'single_user_mode'
        state.unavailable = Array.isArray(res?.unavailable) ? res.unavailable : []
        state.selectedIndex = 0
        state.loading = false
        render()
      } catch (err) {
        if (ctrl.signal.aborted || seq !== reqSeq) return
        state.items = []
        state.loading = false
        state.unavailable = [{ type: 'all', status: 'unavailable', reason: err instanceof Error ? err.message : String(err) }]
        render()
      }
    }
    if (debounceMs <= 0) void run()
    else timer = setTimeout(run, debounceMs)
  }

  const onCompositionStart = () => {
    composing = true
    cancelInFlight()
  }
  const onCompositionEnd = () => {
    composing = false
    triggerCheck()
  }
  const onInput = () => triggerCheck()
  const onKeyDown = (ev) => {
    if (composing || !state.open) return
    if (ev.key === 'Escape') {
      ev.preventDefault?.()
      close()
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault?.()
      if (state.items.length > 0) {
        state.selectedIndex = (state.selectedIndex + 1) % state.items.length
        render()
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault?.()
      if (state.items.length > 0) {
        state.selectedIndex = (state.selectedIndex - 1 + state.items.length) % state.items.length
        render()
      }
    } else if (ev.key === 'Enter' && state.items.length > 0) {
      ev.preventDefault?.()
      selectIndex(state.selectedIndex)
    }
  }

  if (textarea && typeof textarea.addEventListener === 'function') {
    textarea.addEventListener('compositionstart', onCompositionStart)
    textarea.addEventListener('compositionend', onCompositionEnd)
    textarea.addEventListener('input', onInput)
    textarea.addEventListener('keydown', onKeyDown)
  }

  const destroy = () => {
    cancelInFlight()
    if (textarea && typeof textarea.removeEventListener === 'function') {
      textarea.removeEventListener('compositionstart', onCompositionStart)
      textarea.removeEventListener('compositionend', onCompositionEnd)
      textarea.removeEventListener('input', onInput)
      textarea.removeEventListener('keydown', onKeyDown)
    }
    if (dropdownEl && dropdownEl.parentElement) {
      dropdownEl.parentElement.removeChild(dropdownEl)
    }
    dropdownEl = null
  }

  return {
    getState: () => ({ ...state, composing }),
    triggerCheck,
    selectIndex,
    cancel: close,
    openUrl,
    destroy,
  }
}
