/* #135: plugin-owned reminder popover. Data remains in the existing butler facts. */
window.__ModuleLoader__.load({ id: '@juscite/dsh-butler/client', factory: function (require) {
  const React = require('react'), h = React.createElement
  const { useState, useEffect, useRef, useId, useSyncExternalStore } = React
  const API = '/v1/dsh/plugin-api/api/juscite-butler/notifications'
  const labels = { todo: '待办', deadline: '期限', hearing: '开庭', intake: '材料', lead: '案源', advance: '垫付款', mail: '邮件' }
  const symbols = { todo: '待', deadline: '期', hearing: '庭', intake: '材', lead: '源', advance: '垫', mail: '邮' }
  async function api(path = '', body) {
    const response = await window.dsGui.runtimeRequest(API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let value
    try { value = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的提醒，请刷新重试') }
    if (!response.ok) throw new Error(response.status === 401 ? '请先在账户与安全登录，然后刷新提醒' : typeof value.error === 'string' ? value.error : value.message || '提醒暂时无法更新，请重试')
    return value
  }
  // Toolbar and application entry are two actual consumers of one polling cycle.
  let model = { summary: null, error: '', revision: 0, refreshing: false }, pending = null, timer = null
  const listeners = new Set()
  const publish = patch => { model = { ...model, ...patch }; for (const listener of listeners) listener() }
  async function refresh() {
    if (pending) return pending
    publish({ refreshing: true })
    pending = api('/refresh', {}).then(summary => {
      publish({ summary, error: '', revision: model.revision + 1 }); return true
    }, error => { publish({ error: error.message }); return false }).finally(() => { pending = null; publish({ refreshing: false }) })
    return pending
  }
  const stop = () => { if (timer !== null) clearInterval(timer); timer = null }
  const subscribe = listener => {
    listeners.add(listener)
    if (listeners.size === 1) { void refresh(); timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh() }, 30000) }
    return () => { listeners.delete(listener); if (!listeners.size) stop() }
  }
  async function markRead(body) {
    await api('/read', body)
    if (pending) await pending
    await refresh()
  }
  const button = (text, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-notice-button', onClick, ...extra }, text)
  function BellIcon() {
    return h('svg', { width: 19, height: 19, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true },
      h('path', { d: 'M6 9a6 6 0 0 1 12 0v6l2 3H4l2-3V9Z' }), h('path', { d: 'M9.5 21h5M12 1v2' }))
  }
  function SourceState({ sourceStatus = {} }) {
    const auth = [], unavailable = [], partial = []
    for (const [kind, value] of Object.entries(sourceStatus)) {
      if (value.state === 'authorization_required') auth.push(labels[kind])
      else if (value.state !== 'available') unavailable.push(labels[kind])
      if (value.completeness === 'PARTIAL') {
        const details = value.partial || {}, missing = []
        if (details.missing_due_on) missing.push(`${details.missing_due_on} 笔未约定回收日`)
        if (details.missing_paid_on) missing.push(`${details.missing_paid_on} 笔未登记付款日`)
        partial.push(`${labels[kind]}：${missing.join('、') || '部分资料尚不完整'}，仅列日期明确的项目。`)
      }
    }
    if (!auth.length && !unavailable.length && !partial.length) return null
    return h('div', { className: 'juscite-notice-sources', role: 'status' },
      auth.length ? h('p', null, `登录后可刷新${auth.join('、')}。`) : null,
      unavailable.length ? h('p', null, `${unavailable.join('、')}暂不可用；已有提醒保留，请在来源就绪后刷新。`) : null,
      partial.map(text => h('p', { key: text }, text)))
  }
  function Notifications({ page = false, onNavigateApplication }) {
    const state = useSyncExternalStore(subscribe, () => model)
    const [open, setOpen] = useState(page), [kind, setKind] = useState(''), [unreadOnly, setUnreadOnly] = useState(false)
    const [number, setNumber] = useState(1), [listing, setListing] = useState(null), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
    const dialog = useRef(null), trigger = useRef(null), filters = useRef(null), identity = useId().replaceAll(':', '')
    const summary = state.summary, unread = summary?.unread ?? 0, counts = summary?.counts ?? {}
    const pages = Math.max(1, Math.ceil((listing?.total ?? 0) / 20))
    const reading = loading || (open && listing === null && !error)
    useEffect(() => {
      if (open && !dialog.current.open) dialog.current.showModal()
      else if (!open && dialog.current.open) dialog.current.close()
    }, [open])
    useEffect(() => {
      if (!open) return
      let current = true
      setLoading(true); setListing(null); setError('')
      const query = new URLSearchParams({ page: String(number), pageSize: '20', ...(kind ? { kind } : {}), ...(unreadOnly ? { unread: '1' } : {}) })
      api('?' + query).then(value => {
        if (!current) return
        const finalPage = Math.max(1, Math.ceil(value.total / 20))
        if (number > finalPage) setNumber(finalPage)
        else setListing(value)
      }, failure => { if (current) setError(failure.message) }).finally(() => { if (current) setLoading(false) })
      return () => { current = false }
    }, [open, kind, unreadOnly, number, state.revision])
    const run = async action => { setBusy(true); setError(''); try { await action() } catch (failure) { setError(failure.message) } finally { setBusy(false) } }
    const navigate = item => run(async () => {
      if (typeof onNavigateApplication !== 'function' || await onNavigateApplication(item.route, item.target) === false) {
        throw new Error('来源页面暂不可用，请保留提醒并稍后重试')
      }
      setOpen(false)
    })
    const close = () => { setOpen(false); trigger.current?.focus() }
    const setFilter = selected => { if (selected !== kind || number !== 1) { setLoading(true); setListing(null); setKind(selected); setNumber(1) } }
    const setPage = selected => { if (selected !== number) { setLoading(true); setListing(null); setNumber(selected) } }
    const tabs = ['', ...Object.keys(labels)]
    const heading = state.error ? `消息与提醒 · 更新失败${summary ? `，上次 ${unread} 条未读` : ''}` : summary ? `消息与提醒 · ${unread} 条未读` : '消息与提醒 · 正在读取'
    return h(React.Fragment, null,
      page ? h('section', { className: 'juscite-notice-entry', 'aria-label': '提醒中心' },
        h('h1', null, '提醒中心'), h('p', null, '集中查看待办、期限、开庭、材料、案源、垫付款与邮件提醒。'),
        button('打开消息与提醒', () => setOpen(true))) : null,
      !page ? button(h(React.Fragment, null, h(BellIcon), unread > 0 ? h('span', { className: 'juscite-notice-badge', 'aria-hidden': true }, unread > 99 ? '99+' : String(unread)) : null),
        () => setOpen(true), { ref: trigger, className: 'juscite-notice-bell', title: heading, 'aria-label': heading, 'aria-haspopup': 'dialog', 'aria-expanded': open }) : null,
      h('dialog', { ref: dialog, className: 'juscite-notice-dialog', 'aria-labelledby': identity + '-title',
        onCancel: event => { event.preventDefault(); close() }, onClose: () => setOpen(false), onClick: event => { if (event.target === dialog.current) close() } },
        h('div', { className: 'juscite-notice-panel' },
          h('header', { className: 'juscite-notice-header' }, h('div', null, h('h2', { id: identity + '-title' }, '消息与提醒'),
            h('p', null, summary ? `${unread} 条未读，显示逾期与未来七天事项` : '正在读取提醒')),
            button('×', close, { 'aria-label': '关闭消息与提醒', autoFocus: true })),
          h('div', { className: 'juscite-notice-tabs', ref: filters, role: 'tablist', 'aria-label': '通知分类', onKeyDown: event => {
            const index = tabs.indexOf(kind)
            const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
            if (next >= 0) { event.preventDefault(); setFilter(tabs[next]); filters.current.querySelectorAll('[role=tab]')[next].focus() }
          } }, tabs.map(value => {
            const count = value ? counts[value] || 0 : unread
            return button(h(React.Fragment, null, value ? labels[value] : '全部', h('span', { className: 'juscite-notice-tab-count' }, count)), () => setFilter(value), {
              key: value, role: 'tab', id: identity + '-tab-' + (value || 'all'), 'aria-selected': kind === value, 'aria-controls': identity + '-list', tabIndex: kind === value ? 0 : -1,
              className: 'juscite-notice-tab' + (kind === value ? ' is-selected' : '') })
          })),
          h('div', { className: 'juscite-notice-tools' }, h('label', null, h('input', { type: 'checkbox', checked: unreadOnly, onChange: event => { setLoading(true); setListing(null); setUnreadOnly(event.target.checked); setNumber(1) } }), '只看未读'),
            h('span', { className: 'juscite-notice-tool-spacer' }), button('全部已读', () => run(() => markRead({ all_active: true })), { disabled: busy || !unread }),
            button(state.refreshing ? '刷新中…' : '刷新', () => { void refresh() }, { disabled: state.refreshing })),
          h(SourceState, { sourceStatus: summary?.sourceStatus }),
          error || state.error ? h('p', { role: 'alert', className: 'juscite-notice-error' }, error || state.error) : null,
          h('div', { id: identity + '-list', role: 'tabpanel', 'aria-labelledby': identity + '-tab-' + (kind || 'all'), className: 'juscite-notice-list', 'aria-busy': reading || busy },
            reading ? h('p', { className: 'juscite-notice-empty', role: 'status' }, '正在读取提醒…') : listing?.items.length ? listing.items.map(item =>
              h('article', { key: item.id, className: 'juscite-notice-row', 'data-notification-id': item.id },
                h('span', { className: 'juscite-notice-kind', 'aria-hidden': true }, symbols[item.kind]),
                h('div', { className: 'juscite-notice-content' }, h('h3', null, item.title), h('p', null, [item.detail, item.target.caseId ? '关联案件' : '', '请及时办理'].filter(Boolean).join(' · ')),
                  h('span', { className: 'juscite-notice-state' }, item.read_at === null ? h('i', { className: 'juscite-notice-unread-dot', 'aria-hidden': true }) : null, `${labels[item.kind]} · ${item.read_at === null ? '待查看' : '已查看'}`)),
                h('div', { className: 'juscite-notice-row-actions' }, button('查看', () => navigate(item), { disabled: busy, 'aria-label': `查看${item.title}` }),
                  button(item.read_at === null ? '标为已读' : '已读', () => run(() => markRead({ ids: [item.id] })), { disabled: busy || item.read_at !== null, 'aria-label': `标为已读：${item.title}` }))))
              : !error ? h('p', { className: 'juscite-notice-empty' }, '已连接的来源中，当前没有符合筛选条件的提醒。') : null),
          h('p', { className: 'juscite-notice-explanation' }, '标记已读只表示查看了提醒。待办完成、材料归档和邮件已读请到来源页面办理。本列表显示逾期和未来七天的事项。'),
          h('footer', { className: 'juscite-notice-footer' }, h('span', null, reading ? '正在读取本页…' : `共 ${listing?.total ?? 0} 条 · 第 ${number} / ${pages} 页`),
            h('div', null, button('上一页', () => setPage(number - 1), { disabled: reading || number <= 1 }), button('下一页', () => setPage(number + 1), { disabled: reading || number >= pages }))))))
  }
  const css = `
    .juscite-notice-button,.juscite-notice-tab,.juscite-notice-bell{font:inherit;color:var(--ds-text);border:1px solid var(--ds-border);background:var(--ds-surface-card);border-radius:6px;padding:6px 10px;cursor:pointer;min-height:32px}
    .juscite-notice-button:disabled{opacity:.5;cursor:default}.juscite-notice-button:hover:not(:disabled),.juscite-notice-tab:hover{background:var(--ds-surface-hover)}
    .juscite-notice-button:focus-visible,.juscite-notice-tab:focus-visible,.juscite-notice-bell:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}
    .juscite-notice-bell{position:relative;display:flex;align-items:center;justify-content:center;width:34px;height:34px;padding:6px;background:transparent;border-color:transparent}
    .juscite-notice-badge{position:absolute;right:-5px;top:-4px;border-radius:12px;background:var(--ds-danger);color:white;font-size:10px;line-height:16px;min-width:16px;padding:0 3px;font-variant-numeric:tabular-nums}
    .juscite-notice-dialog{position:fixed;inset:56px 16px auto auto;margin:0;padding:0;width:min(690px,calc(100vw - 24px));max-height:calc(100vh - 72px);border:1px solid var(--ds-border);border-radius:10px;background:var(--ds-surface-elevated);color:var(--ds-text);font:inherit;box-shadow:0 12px 36px rgb(0 0 0 / .16)}
    .juscite-notice-dialog::backdrop{background:rgb(0 0 0 / .16)}.juscite-notice-panel{display:flex;flex-direction:column;max-height:calc(100vh - 76px)}
    .juscite-notice-header{display:flex;justify-content:space-between;align-items:flex-start;padding:16px 18px 12px}.juscite-notice-header h2{font-size:18px;font-weight:600;margin:0}.juscite-notice-header p{margin:5px 0 0;font-size:12px;color:var(--ds-text-muted)}
    .juscite-notice-tabs{display:flex;gap:4px;flex-wrap:wrap;padding:0 14px 12px;border-bottom:1px solid var(--ds-border)}.juscite-notice-tab{display:flex;gap:5px;align-items:center;border-color:transparent;background:transparent;padding:5px 8px;font-size:13px}.juscite-notice-tab.is-selected{color:var(--ds-accent);background:var(--ds-accent-soft);font-weight:600}.juscite-notice-tab-count{font-size:11px;font-variant-numeric:tabular-nums;opacity:.8}
    .juscite-notice-tools{display:flex;gap:8px;align-items:center;padding:12px 18px}.juscite-notice-tools label{display:flex;align-items:center;gap:7px;font-size:13px}.juscite-notice-tool-spacer{flex:1}
    .juscite-notice-sources{padding:0 18px 8px;color:var(--ds-text-muted);font-size:12px}.juscite-notice-sources p{margin:3px 0;line-height:1.5}.juscite-notice-error{color:var(--ds-danger);margin:4px 18px 10px;font-size:13px}
    .juscite-notice-list{overflow:auto;min-height:160px;flex:1;border-top:1px solid var(--ds-border)}.juscite-notice-row{display:flex;gap:11px;align-items:flex-start;padding:13px 18px;border-bottom:1px solid var(--ds-border-muted)}
    .juscite-notice-kind{display:flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;border:1px solid var(--ds-border);border-radius:5px;color:var(--ds-text-muted);font-size:13px}.juscite-notice-content{flex:1;min-width:0}.juscite-notice-content h3{font-size:14px;line-height:1.5;font-weight:600;margin:0;overflow-wrap:anywhere}.juscite-notice-content p{font-size:12px;line-height:1.6;color:var(--ds-text-muted);margin:4px 0;overflow-wrap:anywhere}
    .juscite-notice-state{font-size:12px;color:var(--ds-text-muted);display:flex;align-items:center;gap:5px}.juscite-notice-unread-dot{display:inline-block;background:var(--ds-accent);width:6px;height:6px;border-radius:50%}.juscite-notice-row-actions{display:flex;gap:6px;flex:none}.juscite-notice-row-actions button{font-size:12px;padding:4px 8px}
    .juscite-notice-empty{padding:28px 18px;color:var(--ds-text-muted);font-size:13px;text-align:center}.juscite-notice-explanation{padding:11px 18px;margin:0;color:var(--ds-text-muted);font-size:12px;line-height:1.6;border-top:1px solid var(--ds-border)}.juscite-notice-footer{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:10px 18px 14px;font-size:12px;color:var(--ds-text-muted)}.juscite-notice-footer>div{display:flex;gap:6px}
    .juscite-notice-entry{padding:24px;max-width:740px;color:var(--ds-text)}.juscite-notice-entry h1{font-size:20px;margin:0 0 12px}.juscite-notice-entry p{color:var(--ds-text-muted);line-height:1.7}
    @media(max-width:540px){.juscite-notice-dialog{inset:12px 12px auto 12px;max-height:calc(100vh - 24px)}.juscite-notice-panel{max-height:calc(100vh - 28px)}.juscite-notice-row{flex-wrap:wrap;padding:12px}.juscite-notice-row-actions{margin-left:39px}.juscite-notice-content{flex-basis:calc(100% - 40px)}}
  `
  return { name: 'juscite-butler-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style); return () => { style.remove(); stop() } })
    ctx.slots.register({ name: 'application.toolbar', id: 'butler-notification-bell', scope: 'application', order: 10 }, props => h(Notifications, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-notifications', id: 'butler-notifications', scope: 'application', category: 'proactive', label: '提醒中心', order: 10 }, props => h(Notifications, { ...props, page: true }))
  } }
} })
