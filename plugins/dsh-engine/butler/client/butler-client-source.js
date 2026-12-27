/* #135: plugin-owned reminder popover and tasks board client. */
import React from 'react'
import { MaintenancePanel } from './maintenance-panel.js'
import { TickPanel } from './tick-panel.js'
import { NOTICE_LABELS as labels, NOTICE_SYMBOLS as symbols, butlerRequest, button, h } from './client-shared.js'

const { useState, useEffect, useRef, useId, useSyncExternalStore } = React
const api = (path = '', body) => butlerRequest('/notifications' + path, body, {
  preferDsGui: true, authMsg: '请先在账户与安全登录，然后刷新提醒', fallbackMsg: '提醒暂时无法更新，请重试', parseMsg: '未收到可读取的提醒，请刷新重试',
})
const taskRequest = (path, body, external = false) => butlerRequest(external ? path : '/tasks' + path, body, { external, fallbackMsg: '待办操作未完成，请重试' })
const priorityNames = { high: '高', normal: '普通', low: '低' }
const taskStates = { queued: '待办', done: '已完成', cancelled: '已取消' }

let model = { summary: null, error: '', revision: 0, refreshing: false }, pending = null, timer = null
const listeners = new Set()
const publish = (patch) => { model = { ...model, ...patch }; for (const listener of listeners) listener() }
async function refresh() {
  if (pending) return pending
  publish({ refreshing: true })
  pending = api('/refresh', {}).then(
    (summary) => { publish({ summary, error: '', revision: model.revision + 1 }); return true },
    (error) => { publish({ error: error.message }); return false },
  ).finally(() => { pending = null; publish({ refreshing: false }) })
  return pending
}
const stop = () => { if (timer !== null) clearInterval(timer); timer = null }
const subscribe = (listener) => {
  listeners.add(listener)
  if (listeners.size === 1) { void refresh(); timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh() }, 30000) }
  return () => { listeners.delete(listener); if (!listeners.size) stop() }
}
async function markRead(body) { await api('/read', body); if (pending) await pending; await refresh() }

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
    partial.map((text) => h('p', { key: text }, text)))
}

function noticeBody(item, expanded, onToggle) {
  const lines = String(item.detail || '').split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length <= 1) return [h('p', null, [item.detail, item.target.caseId ? '关联案件' : '', '请及时办理'].filter(Boolean).join(' · '))]
  const parts = (expanded ? lines : lines.slice(0, 3)).map((line, i) => h('p', { key: i }, line))
  if (!expanded && lines.length > 3) parts.push(h('p', { key: 'more' }, `另有 ${lines.length - 3} 条`))
  parts.push(h('p', { key: 'meta' }, [item.target.caseId ? '关联案件' : '', '请及时办理'].filter(Boolean).join(' · ')))
  if (lines.length > 3) parts.push(button(expanded ? '收起逐件' : `展开逐件（共 ${lines.length} 条）`, onToggle, { 'aria-expanded': !!expanded }))
  return parts
}

function NotificationDialogPanel({ identity, summary, unread, counts, kind, unreadOnly, number, pages, listing, reading, busy, error, state, delivered, expanded, filtersRef, onClose, onFilter, onUnreadOnly, onMarkAll, onNavigate, onMarkOne, onToggleExpand, onPage }) {
  const tabs = ['', ...Object.keys(labels)]
  return h('div', { className: 'juscite-notice-panel' },
    h('header', { className: 'juscite-notice-header' }, h('div', null, h('h2', { id: identity + '-title' }, '消息与提醒'),
      h('p', null, summary ? `${unread} 条未读，显示逾期与未来七天事项` : '正在读取提醒')), button('×', onClose, { 'aria-label': '关闭消息与提醒', autoFocus: true })),
    h('div', { className: 'juscite-notice-tabs', ref: filtersRef, role: 'tablist', 'aria-label': '通知分类', onKeyDown: (e) => {
      const idx = tabs.indexOf(kind), next = e.key === 'ArrowRight' ? (idx + 1) % tabs.length : e.key === 'ArrowLeft' ? (idx + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1
      if (next >= 0) { e.preventDefault(); onFilter(tabs[next]); filtersRef.current.querySelectorAll('[role=tab]')[next].focus() }
    } }, tabs.map((v) => button(h(React.Fragment, null, v ? labels[v] : '全部', h('span', { className: 'juscite-notice-tab-count' }, v ? counts[v] || 0 : unread)), () => onFilter(v), {
      key: v, role: 'tab', id: identity + '-tab-' + (v || 'all'), 'aria-selected': kind === v, 'aria-controls': identity + '-list', tabIndex: kind === v ? 0 : -1, className: 'juscite-notice-tab' + (kind === v ? ' is-selected' : ''),
    }))),
    h('div', { className: 'juscite-notice-tools' }, h('label', null, h('input', { type: 'checkbox', checked: unreadOnly, onChange: (e) => onUnreadOnly(e.target.checked) }), '只看未读'),
      h('span', { className: 'juscite-notice-tool-spacer' }), button('全部已读', onMarkAll, { disabled: busy || !unread }),
      button(state.refreshing ? '刷新中…' : '刷新', () => { void refresh() }, { disabled: state.refreshing })),
    h(SourceState, { sourceStatus: summary?.sourceStatus }),
    delivered.length ? h('p', { role: 'status', className: 'juscite-notice-sources' }, `已投递（来源已领取，不算已读）：${delivered.join('、')}`) : null,
    error || state.error ? h('p', { role: 'alert', className: 'juscite-notice-error' }, error || state.error) : null,
    h('div', { id: identity + '-list', role: 'tabpanel', 'aria-labelledby': identity + '-tab-' + (kind || 'all'), className: 'juscite-notice-list', 'aria-busy': reading || busy },
      reading ? h('p', { className: 'juscite-notice-empty', role: 'status' }, '正在读取提醒…') : listing?.items.length ? listing.items.map((item) =>
        h('article', { key: item.id, className: 'juscite-notice-row', 'data-notification-id': item.id },
          h('span', { className: 'juscite-notice-kind', 'aria-hidden': true }, symbols[item.kind]),
          h('div', { className: 'juscite-notice-content' }, h('h3', null, item.title), ...noticeBody(item, expanded[item.id], () => onToggleExpand(item.id)),
            h('span', { className: 'juscite-notice-state' }, item.read_at === null ? h('i', { className: 'juscite-notice-unread-dot', 'aria-hidden': true }) : null, `${labels[item.kind]} · ${item.read_at === null ? '待查看' : '已查看'}`),
            item.source_key ? h('span', { className: 'juscite-notice-source', 'data-notification-source': String(item.source_key), 'data-notification-revision': String(item.source_revision ?? '') }, `来源 ${item.source_key} · 版本 ${item.source_revision ?? '—'}`) : null),
          h('div', { className: 'juscite-notice-row-actions' }, button('查看', () => onNavigate(item), { disabled: busy, 'aria-label': `查看${item.title}` }),
            button(item.read_at === null ? '标为已读' : '已读', () => onMarkOne(item), { disabled: busy || item.read_at !== null, 'aria-label': `标为已读：${item.title}` }))))
        : !error ? h('p', { className: 'juscite-notice-empty' }, '已连接的来源中，当前没有符合筛选条件的提醒。') : null),
    h('p', { className: 'juscite-notice-explanation' }, '标记已读只表示查看了提醒。待办完成、材料归档和邮件已读请到来源页面办理。本列表显示逾期和未来七天的事项。'),
    h('footer', { className: 'juscite-notice-footer' }, h('span', null, reading ? '正在读取本页…' : `共 ${listing?.total ?? 0} 条 · 第 ${number} / ${pages} 页`),
      h('div', null, button('上一页', () => onPage(number - 1), { disabled: reading || number <= 1 }), button('下一页', () => onPage(number + 1), { disabled: reading || number >= pages }))))
}

function Notifications({ page = false, onNavigateApplication }) {
  const state = useSyncExternalStore(subscribe, () => model)
  const [open, setOpen] = useState(page), [kind, setKind] = useState(''), [unreadOnly, setUnreadOnly] = useState(false)
  const [number, setNumber] = useState(1), [listing, setListing] = useState(null), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [expanded, setExpanded] = useState({}), [delivered, setDelivered] = useState([])
  const seenIntakeIds = useRef(null), dialog = useRef(null), trigger = useRef(null), filters = useRef(null), identity = useId().replaceAll(':', '')
  const summary = state.summary, unread = summary?.unread ?? 0, counts = summary?.counts ?? {}, pages = Math.max(1, Math.ceil((listing?.total ?? 0) / 20))
  const reading = loading || (open && listing === null && !error)
  useEffect(() => { if (open && !dialog.current.open) dialog.current.showModal(); else if (!open && dialog.current.open) dialog.current.close() }, [open])
  useEffect(() => {
    if (!open) return
    let current = true; setLoading(true); setListing(null); setError('')
    const query = new URLSearchParams({ page: String(number), pageSize: '20', ...(kind ? { kind } : {}), ...(unreadOnly ? { unread: '1' } : {}) })
    api('?' + query).then((value) => {
      if (!current) return
      const finalPage = Math.max(1, Math.ceil(value.total / 20))
      if (number > finalPage) { setNumber(finalPage); return }
      const nextTitles = new Map((value.items || []).filter((i) => i.kind === 'intake').map((i) => [i.id, i.title]))
      const prev = seenIntakeIds.current, viewKey = `${number}|${kind}|${unreadOnly ? 'u' : 'a'}`
      if (prev && prev.key === viewKey) {
        const gone = [...prev.titles.entries()].filter(([id]) => !nextTitles.has(id)).map(([, t]) => t)
        if (gone.length) setDelivered(gone)
      }
      seenIntakeIds.current = { key: viewKey, titles: nextTitles }
      setListing(value)
    }, (f) => { if (current) setError(f.message) }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [open, kind, unreadOnly, number, state.revision])
  const run = async (action) => { setBusy(true); setError(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const navigate = (item) => run(async () => {
    if (typeof onNavigateApplication !== 'function' || await onNavigateApplication(item.route, item.target) === false) throw new Error('来源页面暂不可用，请保留提醒并稍后重试')
    setOpen(false); await markRead({ ids: [item.id] })
  })
  const close = () => { setOpen(false); trigger.current?.focus() }
  const heading = state.error ? `消息与提醒 · 更新失败${summary ? `，上次 ${unread} 条未读` : ''}` : summary ? `消息与提醒 · ${unread} 条未读` : '消息与提醒 · 正在读取'
  return h(React.Fragment, null,
    page ? h('section', { className: 'juscite-notice-entry', 'aria-label': '提醒中心' }, h('h1', null, '提醒中心'), h('p', null, '集中查看待办、期限、开庭、材料、案源、垫付款与邮件提醒。'), button('打开消息与提醒', () => setOpen(true))) : null,
    !page ? button(h(React.Fragment, null, h(BellIcon), unread > 0 ? h('span', { className: 'juscite-notice-badge', 'aria-hidden': true }, unread > 99 ? '99+' : String(unread)) : null),
      () => setOpen(true), { ref: trigger, className: 'juscite-notice-bell', title: heading, 'aria-label': heading, 'aria-haspopup': 'dialog', 'aria-expanded': open }) : null,
    h('dialog', { ref: dialog, className: 'juscite-notice-dialog', 'aria-labelledby': identity + '-title', onCancel: (e) => { e.preventDefault(); close() }, onClose: () => setOpen(false), onClick: (e) => { if (e.target === dialog.current) close() } },
      h(NotificationDialogPanel, {
        identity, summary, unread, counts, kind, unreadOnly, number, pages, listing, reading, busy, error, state, delivered, expanded, filtersRef: filters,
        onClose: close, onFilter: (s) => { if (s !== kind || number !== 1) { setLoading(true); setListing(null); setKind(s); setNumber(1) } },
        onUnreadOnly: (v) => { setLoading(true); setListing(null); setUnreadOnly(v); setNumber(1) },
        onMarkAll: () => run(() => markRead({ all_active: true })), onNavigate: navigate, onMarkOne: (i) => run(() => markRead({ ids: [i.id] })),
        onToggleExpand: (id) => setExpanded((c) => ({ ...c, [id]: !c[id] })), onPage: (p) => { if (p !== number) { setLoading(true); setListing(null); setNumber(p) } },
      })))
}

function TaskEditorForm({ form, cases, busy, formHeading, onChange, onCancel, onSubmit }) {
  return h('form', { className: 'juscite-task-editor', 'aria-labelledby': formHeading, onKeyDown: (e) => { if (e.key === 'Escape' && !busy) onCancel() }, onSubmit },
    h('h2', { id: formHeading }, form.id ? '编辑待办' : '新增待办'),
    h('div', { className: 'juscite-task-form-grid' },
      h('label', { className: 'juscite-task-wide' }, '待办标题', h('input', { required: true, autoFocus: true, value: form.title, onChange: (e) => onChange({ ...form, title: e.target.value }) })),
      h('label', null, '到期日（可留空）', h('input', { type: 'date', value: form.due, onChange: (e) => onChange({ ...form, due: e.target.value }) })),
      h('label', null, '优先级', h('select', { 'aria-label': '优先级', value: form.priority, onChange: (e) => onChange({ ...form, priority: e.target.value }) }, Object.entries(priorityNames).map(([v, l]) => h('option', { key: v, value: v }, l)))),
      h('label', { className: 'juscite-task-wide' }, '关联案件', h('select', { 'aria-label': '关联案件', value: form.caseId, disabled: !!form.origin, onChange: (e) => onChange({ ...form, caseId: e.target.value }) },
        h('option', { value: '' }, '未关联案件'), cases.map((r) => h('option', { key: r.id, value: r.id }, [r.title, r.caseNo].filter(Boolean).join(' · ')))))),
    h('p', { className: 'juscite-task-hint' }, form.origin ? '来源案件保持关联；标题、优先级和日期可人工调整。来源重试不会覆盖这些调整。' : '日期由你登记；未指定时保持为空，不自动推算期限。'),
    h('div', { className: 'juscite-task-actions' }, h('button', { type: 'submit', disabled: busy, className: 'juscite-notice-button juscite-task-primary' }, busy ? '保存中…' : '保存待办'), button('取消编辑', onCancel, { disabled: busy })))
}

function TasksBoardSection({ data, counts, cases, status, priority, due, query, caseId, sort, page, pages, loading, busy, error, pick, setStatus, setQuery, setCaseId, setDue, setPriority, setSort, load, turnPage, setSelected, caseName, sourceName, rowActions }) {
  return h(React.Fragment, null,
    h('div', { className: 'juscite-task-tabs', role: 'group', 'aria-label': '待办状态筛选' }, [['queued', '待办'], ['done', '已完成'], ['cancelled', '已取消'], ['all', '全部']].map(([v, l]) =>
      button(l + ' ' + (!data ? '—' : v === 'all' ? (counts.queued || 0) + (counts.done || 0) + (counts.cancelled || 0) : counts[v] || 0), () => pick(setStatus, v, status), { key: v, 'aria-pressed': status === v }))),
    h('div', { className: 'juscite-task-filters' },
      h('label', null, '搜索待办', h('input', { value: query, placeholder: '标题或任务标识', onChange: (e) => pick(setQuery, e.target.value, query) })),
      h('label', null, '案件筛选', h('select', { 'aria-label': '案件筛选', value: caseId, onChange: (e) => pick(setCaseId, e.target.value, caseId) }, h('option', { value: '' }, '全部案件'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title)))),
      h('label', null, '日期筛选', h('select', { 'aria-label': '日期筛选', value: due, onChange: (e) => pick(setDue, e.target.value, due) }, [['', '全部日期'], ['overdue', '已逾期'], ['today', '今天到期'], ['upcoming', '未来到期'], ['undated', '未定日期']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
      h('label', null, '优先级筛选', h('select', { 'aria-label': '优先级筛选', value: priority, onChange: (e) => pick(setPriority, e.target.value, priority) }, h('option', { value: '' }, '全部优先级'), Object.entries(priorityNames).map(([v, l]) => h('option', { key: v, value: v }, l)))),
      h('label', null, '排序', h('select', { 'aria-label': '排序', value: sort, onChange: (e) => pick(setSort, e.target.value, sort) }, [['due', '到期日'], ['priority', '优先级'], ['updatedAt', '最近更新']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
      button('刷新', () => { void load() }, { disabled: loading || busy })),
    h('div', { className: 'juscite-task-table-wrap', 'aria-busy': loading || busy }, loading ? h('p', { className: 'juscite-task-empty', role: 'status' }, '正在读取待办…')
      : data?.tasks.length ? h('table', { className: 'juscite-task-table' },
        h('thead', null, h('tr', null, ['待办 / 来源', '优先级', '到期 / 剩余', '关联案件', '状态', '操作'].map((l) => h('th', { key: l }, l)))),
        h('tbody', null, data.tasks.map((task) => h('tr', { key: task.id, 'data-task-id': task.id },
          h('td', { 'data-label': '待办 / 来源' }, button(task.title, () => setSelected(task), { className: 'juscite-task-title' }), h('small', null, sourceName(task))),
          h('td', { 'data-label': '优先级' }, h('span', { className: task.priority === 'high' ? 'juscite-task-high' : '' }, priorityNames[task.priority])),
          h('td', { 'data-label': '到期 / 剩余', className: task.remainingDays < 0 ? 'juscite-task-error' : '' }, task.due || '未定日期', h('small', null, task.remainingDays === null ? '—' : task.remainingDays < 0 ? `逾期 ${-task.remainingDays} 天` : task.remainingDays === 0 ? '今天到期' : `剩余 ${task.remainingDays} 天`)),
          h('td', { 'data-label': '关联案件' }, caseName(task.caseId)), h('td', { 'data-label': '状态' }, taskStates[task.status]), h('td', { 'data-label': '操作' }, rowActions(task))))))
        : h('p', { className: 'juscite-task-empty' }, error ? '列表暂不可读取，请刷新重试。' : '当前没有符合条件的待办；可新增待办或调整筛选。')),
    h('footer', { className: 'juscite-task-footer' }, h('span', null, loading ? '正在读取本页…' : data ? `共 ${data.total} 项 · 第 ${page} / ${pages} 页` : '未能读取列表'),
      h('div', { className: 'juscite-task-actions' }, button('上一页', () => turnPage(page - 1), { disabled: loading || page <= 1 }), button('下一页', () => turnPage(page + 1), { disabled: loading || page >= pages }))))
}

function useTaskEventsStream(caseId, latestLoad) {
  const [streamError, setStreamError] = useState('')
  useEffect(() => {
    setStreamError('')
    if (!caseId) return
    let stopped = false, t, since = 0
    const poll = async () => {
      let delay = 2500
      try {
        const p = await taskRequest('/events?' + new URLSearchParams({ caseId, since }))
        if (stopped) return
        if (p.events.length) { since = p.since; if (p.more) delay = 50; await latestLoad.current() }
        if (!stopped) setStreamError('')
      } catch (e) { if (!stopped) setStreamError('增量更新暂停，' + e.message) }
      if (!stopped) t = setTimeout(poll, delay)
    }
    void poll()
    return () => { stopped = true; clearTimeout(t) }
  }, [caseId])
  return streamError
}

function TaskOverlays({ form, deleting, selected, cases, busy, formHeading, setForm, setDeleting, setSelected, run, caseName, sourceName, rowActions }) {
  return h(React.Fragment, null,
    form && h(TaskEditorForm, { form, cases, busy, formHeading, onChange: setForm, onCancel: () => setForm(null), onSubmit: (e) => { e.preventDefault(); void run(() => taskRequest(form.id ? '/update' : '', { ...(form.id ? { id: form.id } : {}), title: form.title, due: form.due || null, caseId: form.caseId || '', priority: form.priority }), form.id ? '待办已保存' : '待办已新增') } }),
    deleting && h('section', { className: 'juscite-task-confirm', role: 'alertdialog', 'aria-label': '删除待办确认' }, h('h2', null, '删除“' + deleting.title + '”？'),
      h('p', null, deleting.origin ? '此派生待办会保留来源记录并取消，来源重试不会重新生成。' : '删除后将从待办列表移除。'),
      h('div', { className: 'juscite-task-actions' }, button('确认删除', () => run(() => taskRequest('/delete', { id: deleting.id }), '待办已删除'), { disabled: busy }), button('保留待办', () => setDeleting(null), { disabled: busy }))),
    selected && h('article', { className: 'juscite-task-detail', 'aria-label': '待办详情' }, h('div', { className: 'juscite-task-heading' }, h('h2', null, selected.title), button('收起详情', () => setSelected(null))),
      h('p', null, `${sourceName(selected)} · ${caseName(selected.caseId)} · ${taskStates[selected.status]} · ${selected.due || '未定日期'}`), rowActions(selected)))
}

function TasksPage({ navigationTarget, onNavigateApplication } = {}) {
  const [data, setData] = useState(null), [cases, setCases] = useState([]), [caseError, setCaseError] = useState('')
  const [status, setStatus] = useState('queued'), [priority, setPriority] = useState(''), [due, setDue] = useState(''), [query, setQuery] = useState('')
  const [caseId, setCaseId] = useState(navigationTarget?.caseId || ''), [page, setPage] = useState(1), [sort, setSort] = useState('due')
  const [form, setForm] = useState(null), [selected, setSelected] = useState(null), [deleting, setDeleting] = useState(null)
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [showMaintenance, setShowMaintenance] = useState(false)
  const sequence = useRef(0), formHeading = useId()
  async function load() {
    const current = ++sequence.current; setLoading(true)
    try { const value = await taskRequest('/board?' + new URLSearchParams({ status, priority, due, q: query, caseId, page, pageSize: 20, sort })); if (sequence.current === current) { setData(value); setError('') } }
    catch (f) { if (sequence.current === current) setError(f.message) } finally { if (sequence.current === current) setLoading(false) }
  }
  const latestLoad = useRef(load); latestLoad.current = load
  const streamError = useTaskEventsStream(caseId, latestLoad)
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 30000); return () => { clearInterval(t); sequence.current++ } }, [status, priority, due, query, caseId, page, sort])
  useEffect(() => { let a = true; taskRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', undefined, true).then((v) => { if (a) setCases(v.cases || []) }, (f) => { if (a) setCaseError(f.message) }); return () => { a = false } }, [])
  useEffect(() => {
    let a = true
    if (navigationTarget?.sourceId) {
      const target = navigationTarget
      taskRequest('/item?' + new URLSearchParams({ id: target.sourceId, ...(target.caseId ? { caseId: target.caseId } : {}) })).then((v) => {
        if (a) { setSelected(v.task); if (status !== 'all' || caseId !== (target.caseId || '') || page !== 1) { setData(null); setLoading(true) }; setStatus('all'); setCaseId(target.caseId || ''); setPage(1) }
      }, (f) => { if (a) setError(f.message) })
    } else if (navigationTarget?.caseId) { if (caseId !== navigationTarget.caseId || page !== 1) { setData(null); setLoading(true) }; setCaseId(navigationTarget.caseId); setPage(1) }
    return () => { a = false }
  }, [navigationTarget?.sourceId, navigationTarget?.caseId])
  const caseName = (id) => cases.find((r) => r.id === id)?.title || (id ? '关联案件 · ' + id.slice(-6) : '未关联案件')
  const edit = (t) => { setForm(t ? { ...t, due: t.due || '', caseId: t.caseId || '' } : { title: '', due: '', caseId, priority: 'normal' }); setError(''); setNotice('') }
  const sourceName = (t) => (t.source === 'ticktick' ? '滴答清单' : !t.origin ? '手动' : t.origin.kind === 'lead-action' ? '委托派生' : '节点派生')
  async function run(action, msg) {
    setBusy(true); setError(''); setNotice('')
    try { await action(); setForm(null); setDeleting(null); await load(); setNotice(msg); void refresh(); if (selected) { try { setSelected((await taskRequest('/item?id=' + encodeURIComponent(selected.id))).task) } catch { setSelected(null) } } }
    catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  const change = (task, action) => run(() => taskRequest('/' + action, { id: task.id }), action === 'complete' ? '待办已完成，提醒已同步' : action === 'restore' ? '待办已恢复' : '待办已取消')
  const navigate = (task) => {
    const id = task.origin?.kind === 'lead-action' ? 'case-leads' : 'juscite-cases-workbench'
    if (!onNavigateApplication || onNavigateApplication(id, { ...(task.origin ? { sourceId: task.origin.id } : {}), ...(task.caseId ? { caseId: task.caseId } : {}) }) === false) setError('来源入口暂未就绪，已保存的待办不变，请稍后重试')
  }
  const rowActions = (task) => h('div', { className: 'juscite-task-actions' },
    task.status === 'queued' ? button('完成', () => change(task, 'complete'), { disabled: busy }) : button('恢复', () => change(task, 'restore'), { disabled: busy }),
    button('编辑', () => edit(task), { disabled: busy }),
    (task.origin || task.caseId) && button(task.origin ? '查看来源' : '关联案件', () => navigate(task), { disabled: busy }),
    task.status === 'queued' && button('取消待办', () => change(task, 'cancel'), { disabled: busy }), button('删除', () => setDeleting(task), { disabled: busy }))
  const pick = (setter, v, prev) => { if (v === prev && page === 1) return; setData(null); setLoading(true); setter(v); setPage(1); setSelected(null) }
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 20)), counts = data?.counts || {}
  return h('section', { className: 'juscite-tasks-page', 'aria-label': '待办事项' },
    h('header', { className: 'juscite-task-heading' }, h('div', null, h('h1', null, '待办事项'), h('p', null, data ? `${counts.queued || 0} 项待办 · ${counts.overdue || 0} 项逾期 · ${counts.today || 0} 项今天到期` : loading ? '正在读取待办汇总…' : '待办汇总暂不可用')),
      h('div', { className: 'juscite-task-actions' },
        button(showMaintenance ? '收起任务维护与巡检' : '任务维护与巡检', () => setShowMaintenance((v) => !v), { 'data-open-maintenance': '', 'aria-expanded': showMaintenance }),
        button('新增待办', () => edit(), { className: 'juscite-notice-button juscite-task-primary', disabled: busy }))),
    showMaintenance ? h(MaintenancePanel, { navigationTarget }) : null,
    h(TickPanel, { tasks: data?.tasks || [], refreshBoard: () => latestLoad.current() }),
    streamError && h('p', { role: 'status' }, streamError), notice && h('p', { role: 'status', className: 'juscite-task-notice' }, notice),
    error && h('p', { role: 'alert', className: 'juscite-task-error' }, error),
    caseError && h('p', { className: 'juscite-task-hint' }, '案件选择暂不可用：' + caseError + '；仍可登记未关联待办。'),
    h(TaskOverlays, { form, deleting, selected, cases, busy, formHeading, setForm, setDeleting, setSelected, run, caseName, sourceName, rowActions }),
    h(TasksBoardSection, { data, counts, cases, status, priority, due, query, caseId, sort, page, pages, loading, busy, error, pick, setStatus, setQuery, setCaseId, setDue, setPriority, setSort, load, turnPage: (v) => { setData(null); setLoading(true); setPage(v) }, setSelected, caseName, sourceName, rowActions }))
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
  .juscite-tasks-page{max-width:1240px;padding:24px;color:var(--ds-text)}.juscite-task-heading{display:flex;justify-content:space-between;align-items:center;gap:16px}.juscite-task-heading h1{font-size:22px;margin:0}.juscite-task-heading h2{font-size:16px;margin:0}.juscite-task-heading p,.juscite-task-hint{color:var(--ds-text-muted);font-size:12px;line-height:1.7}.juscite-task-primary{background:var(--ds-accent);border-color:var(--ds-accent);color:var(--ds-accent-foreground,#fff)}
  .juscite-task-actions,.juscite-task-tabs{display:flex;flex-wrap:wrap;gap:6px}.juscite-task-tabs{margin:18px 0 12px}.juscite-task-tabs [aria-pressed=true]{background:var(--ds-accent-soft);color:var(--ds-accent);border-color:var(--ds-accent)}.juscite-task-filters{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin:12px 0 18px}.juscite-task-filters label,.juscite-task-form-grid label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:130px}.juscite-task-filters input,.juscite-task-filters select,.juscite-task-editor input,.juscite-task-editor select{font:inherit;padding:8px 10px;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;min-height:36px;max-width:100%}
  .juscite-task-editor,.juscite-task-detail,.juscite-task-confirm{padding:18px;margin:16px 0;background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:8px}.juscite-task-editor h2,.juscite-task-confirm h2{margin:0 0 14px;font-size:16px}.juscite-task-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:720px}.juscite-task-wide{grid-column:1/-1}.juscite-task-notice{color:var(--ds-accent);font-size:13px}.juscite-task-error{color:var(--ds-danger);font-size:13px}.juscite-task-high{color:var(--ds-danger);font-weight:600}
  .juscite-task-table-wrap{border:1px solid var(--ds-border);border-radius:8px;overflow:auto;background:var(--ds-surface-card)}.juscite-task-table{border-collapse:collapse;width:100%;font-size:13px;min-width:800px}.juscite-task-table th,.juscite-task-table td{padding:13px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--ds-border-muted)}.juscite-task-table th{font-weight:500;color:var(--ds-text-muted);white-space:nowrap}.juscite-task-table tr:last-child td{border-bottom:0}.juscite-task-table small{display:block;margin-top:5px;color:var(--ds-text-muted);font-size:11px}.juscite-task-title{font:inherit;cursor:pointer;color:var(--ds-text);padding:0;background:none;border:0;text-align:left;max-width:300px;overflow-wrap:anywhere}.juscite-task-title:hover{text-decoration:underline}.juscite-task-table .juscite-task-actions{min-width:190px}.juscite-task-table .juscite-task-actions button{font-size:11px;padding:4px 7px;min-height:29px}.juscite-task-empty{text-align:center;padding:28px 16px;color:var(--ds-text-muted);font-size:13px}.juscite-task-footer{display:flex;justify-content:space-between;gap:12px;align-items:center;font-size:12px;color:var(--ds-text-muted);padding:14px 0}
  .juscite-tasks-page input:focus-visible,.juscite-tasks-page select:focus-visible,.juscite-task-title:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}@media(max-width:640px){.juscite-tasks-page{padding:16px}.juscite-task-heading{align-items:flex-start}.juscite-task-filters{display:grid;grid-template-columns:1fr 1fr}.juscite-task-filters label{min-width:0}.juscite-task-table{min-width:0}.juscite-task-table thead{display:none}.juscite-task-table tr{display:block;padding:10px 12px;border-bottom:1px solid var(--ds-border)}.juscite-task-table td{display:block;border:0;padding:5px 0}.juscite-task-table td:before{content:attr(data-label);display:inline-block;min-width:85px;color:var(--ds-text-muted);font-size:11px}.juscite-task-table small{display:inline-block;margin:0 0 0 8px}.juscite-task-table .juscite-task-actions{margin-top:6px;min-width:0}.juscite-task-form-grid{grid-template-columns:1fr}.juscite-task-wide{grid-column:auto}.juscite-task-heading h1{font-size:20px}}
  .juscite-maint-panel{margin:18px 0;padding:18px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card)}.juscite-maint-panel h2{margin:0 0 6px;font-size:18px}.juscite-maint-panel h3{margin:16px 0 8px;font-size:15px}.juscite-maint-panel h4{margin:8px 0 4px;font-size:13px}.juscite-maint-panel p{color:var(--ds-text-muted);font-size:12px;line-height:1.65;margin:4px 0}
  .juscite-maint-heading{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start;justify-content:space-between}.juscite-maint-list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px}.juscite-maint-list li{padding:10px 12px;border:1px solid var(--ds-border-muted);border-radius:6px}.juscite-maint-meta{display:block;color:var(--ds-text-muted);font-size:12px;margin:4px 0 6px;line-height:1.6}.juscite-maint-badge{font-size:11px;padding:2px 6px;border-radius:10px;background:var(--ds-accent-soft);color:var(--ds-accent);vertical-align:middle}.juscite-maint-pref-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;font-size:12px;padding:4px 0}.juscite-maint-check{display:flex;align-items:center;gap:4px}.juscite-maint-muted{color:var(--ds-text-muted);font-size:12px}.juscite-maint-bucket ul{margin:4px 0 8px;padding-left:18px;font-size:12px;line-height:1.7}.juscite-notice-source{display:block;font-size:11px;color:var(--ds-text-muted);margin-top:2px}
`

export default {
  name: 'juscite-butler-client',
  inject: ['slots'],
  apply(ctx) {
    ctx.effect(() => {
      const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style)
      const changed = () => { void refresh() }
      window.addEventListener('juscite-business-facts-changed', changed)
      return () => { window.removeEventListener('juscite-business-facts-changed', changed); style.remove(); stop() }
    }, undefined, 'application')
    ctx.slots.register({ name: 'application.toolbar', id: 'butler-notification-bell', scope: 'application', order: 10 }, (props) => h(Notifications, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-notifications', id: 'butler-notifications', scope: 'application', category: 'proactive', label: '提醒中心', order: 10 }, (props) => h(Notifications, { ...props, page: true }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-tasks', id: 'butler-tasks', scope: 'application', category: 'cases', label: '待办事项', order: 30 }, (props) => h(TasksPage, props))
  },
}
