/* #135: plugin-owned reminder popover. Data remains in the existing butler facts. */
import React from 'react'
import { MaintenancePanel } from './maintenance-panel.js'
  const h = React.createElement
  const { useState, useEffect, useRef, useId, useSyncExternalStore } = React
  const API = '/v1/dsh/plugin-api/api/juscite-butler/notifications'
  // P13-W176：A0554 扩六类业务事件 + K0247 续期简报分类
  const labels = { todo: '待办', deadline: '期限', hearing: '开庭', intake: '材料', lead: '案源', advance: '垫付款', mail: '邮件', doc_share: '文书分享', comment: '评论', review_pending: '待复核', status_change: '状态改变', batch_done: '批次完成', batch_failed: '批次失败', renewal_brief: '续期简报' }
  const symbols = { todo: '待', deadline: '期', hearing: '庭', intake: '材', lead: '源', advance: '垫', mail: '邮', doc_share: '享', comment: '评', review_pending: '核', status_change: '变', batch_done: '成', batch_failed: '败', renewal_brief: '续' }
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
  // P07-W52：同事项聚合卡——正文最多列 3 条 + 『另有 N 条』摘要行，卡内保逐件展开入口；
  // 单行 detail 保持原渲染不变。
  function noticeBody(item, expanded, onToggle) {
    const lines = String(item.detail || '').split('\n').map(line => line.trim()).filter(Boolean)
    if (lines.length <= 1) return [h('p', null, [item.detail, item.target.caseId ? '关联案件' : '', '请及时办理'].filter(Boolean).join(' · '))]
    const parts = (expanded ? lines : lines.slice(0, 3)).map((line, index) => h('p', { key: index }, line))
    if (!expanded && lines.length > 3) parts.push(h('p', { key: 'more' }, `另有 ${lines.length - 3} 条`))
    parts.push(h('p', { key: 'meta' }, [item.target.caseId ? '关联案件' : '', '请及时办理'].filter(Boolean).join(' · ')))
    if (lines.length > 3) parts.push(button(expanded ? '收起逐件' : `展开逐件（共 ${lines.length} 条）`, onToggle, { 'aria-expanded': !!expanded }))
    return parts
  }
  function Notifications({ page = false, onNavigateApplication }) {
    const state = useSyncExternalStore(subscribe, () => model)
    const [open, setOpen] = useState(page), [kind, setKind] = useState(''), [unreadOnly, setUnreadOnly] = useState(false)
    const [number, setNumber] = useState(1), [listing, setListing] = useState(null), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
    // P07-W52：逐件展开状态 + 已投递（claim 删除）痕迹。来源材料被领取删除投递行
    // 只作已投递提示，绝不冒充律师已读（read 只由打开事项后的单独更新写入）。
    const [expanded, setExpanded] = useState({}), [delivered, setDelivered] = useState([])
    const seenIntakeIds = useRef(null)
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
        else {
          // P07-W52：同页同筛选下对比上一轮与这一轮的 intake 投递行，被来源领取删除的行
          // 给出「已投递」痕迹（不算已读，read_at 由服务端原样保留）；翻页/切筛选不比较。
          const nextTitles = new Map((value.items || []).filter(item => item.kind === 'intake').map(item => [item.id, item.title]))
          const previous = seenIntakeIds.current
          const viewKey = `${number}|${kind}|${unreadOnly ? 'u' : 'a'}`
          if (previous && previous.key === viewKey) {
            const deliveredNow = []
            for (const [id, title] of previous.titles) if (!nextTitles.has(id)) deliveredNow.push(title)
            if (deliveredNow.length) setDelivered(deliveredNow)
          }
          seenIntakeIds.current = { key: viewKey, titles: nextTitles }
          setListing(value)
        }
      }, failure => { if (current) setError(failure.message) }).finally(() => { if (current) setLoading(false) })
      return () => { current = false }
    }, [open, kind, unreadOnly, number, state.revision])
    const run = async action => { setBusy(true); setError(''); try { await action() } catch (failure) { setError(failure.message) } finally { setBusy(false) } }
    const navigate = item => run(async () => {
      if (typeof onNavigateApplication !== 'function' || await onNavigateApplication(item.route, item.target) === false) {
        throw new Error('来源页面暂不可用，请保留提醒并稍后重试')
      }
      setOpen(false)
      // P07-W52：用户打开该事项之后才单独更新这一条的已读；另一事项/案件不受影响，
      // 事件写入与来源领取也从不自动清未读。
      await markRead({ ids: [item.id] })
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
          delivered.length ? h('p', { role: 'status', className: 'juscite-notice-sources' }, `已投递（来源已领取，不算已读）：${delivered.join('、')}`) : null,
          error || state.error ? h('p', { role: 'alert', className: 'juscite-notice-error' }, error || state.error) : null,
          h('div', { id: identity + '-list', role: 'tabpanel', 'aria-labelledby': identity + '-tab-' + (kind || 'all'), className: 'juscite-notice-list', 'aria-busy': reading || busy },
            reading ? h('p', { className: 'juscite-notice-empty', role: 'status' }, '正在读取提醒…') : listing?.items.length ? listing.items.map(item =>
              h('article', { key: item.id, className: 'juscite-notice-row', 'data-notification-id': item.id },
                h('span', { className: 'juscite-notice-kind', 'aria-hidden': true }, symbols[item.kind]),
                h('div', { className: 'juscite-notice-content' }, h('h3', null, item.title), ...noticeBody(item, expanded[item.id], () => setExpanded(current => ({ ...current, [item.id]: !current[item.id] }))),
                  h('span', { className: 'juscite-notice-state' }, item.read_at === null ? h('i', { className: 'juscite-notice-unread-dot', 'aria-hidden': true }) : null, `${labels[item.kind]} · ${item.read_at === null ? '待查看' : '已查看'}`),
                  item.source_key ? h('span', { className: 'juscite-notice-source', 'data-notification-source': String(item.source_key), 'data-notification-revision': String(item.source_revision ?? '') }, `来源 ${item.source_key} · 版本 ${item.source_revision ?? '—'}`) : null),
                h('div', { className: 'juscite-notice-row-actions' }, button('查看', () => navigate(item), { disabled: busy, 'aria-label': `查看${item.title}` }),
                  button(item.read_at === null ? '标为已读' : '已读', () => run(() => markRead({ ids: [item.id] })), { disabled: busy || item.read_at !== null, 'aria-label': `标为已读：${item.title}` }))))
              : !error ? h('p', { className: 'juscite-notice-empty' }, '已连接的来源中，当前没有符合筛选条件的提醒。') : null),
          h('p', { className: 'juscite-notice-explanation' }, '标记已读只表示查看了提醒。待办完成、材料归档和邮件已读请到来源页面办理。本列表显示逾期和未来七天的事项。'),
          h('footer', { className: 'juscite-notice-footer' }, h('span', null, reading ? '正在读取本页…' : `共 ${listing?.total ?? 0} 条 · 第 ${number} / ${pages} 页`),
            h('div', null, button('上一页', () => setPage(number - 1), { disabled: reading || number <= 1 }), button('下一页', () => setPage(number + 1), { disabled: reading || number >= pages }))))))
  }
  async function taskRequest(path, body, external = false) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
      external ? path : '/v1/dsh/plugin-api/api/juscite-butler/tasks' + path,
      body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let value
    try { value = JSON.parse(response.body || '{}') } catch { throw new Error('服务响应暂不可读，请刷新重试') }
    if (!response.ok) throw new Error(response.status === 401 ? '请先登录账户与安全，然后重试' : value.message || (typeof value.error === 'string' ? value.error : value.error?.message) || '待办操作未完成，请重试')
    return value
  }
  const priorityNames = { high: '高', normal: '普通', low: '低' }, taskStates = { queued: '待办', done: '已完成', cancelled: '已取消' }
  // P14-W72：滴答清单连接区（仅个人、非案件待办；凭据只经 Keychain，不返显）。
  const tickNames = {
    ok: '已同步', pending: '待发送', creating: '创建待核实',
    unknown: '创建结果未知，请核对远端编号，勿重复新建', verify: '已提交，待复查', retry: '尚未确认，请重试',
    tombstone: '本地已删除，远端删除待核销', conflict: '两端不同，请选择',
    remote_missing: '远端未找到，可能已删除、完成或移出，待核实', out_of_scope: '已关联案件或取消，停止同步',
  }
  const tickText = value => value ? [value.title, value.due || '无日期', value.done ? '已完成' : '未完成'].join(' · ') : '—'
  function TickPanel({ tasks, refreshBoard }) {
    const [info, setInfo] = useState({}), [lists, setLists] = useState([]), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const [project, setProject] = useState(''), [auto, setAuto] = useState(false), [pending, setPending] = useState(null)
    const epoch = useRef(0), last = useRef(), editing = useRef(false)
    const base = '/v1/dsh/plugin-api/api/juscite-butler/ticktick/'
    async function invoke(action, body = {}) {
      const n = ++epoch.current
      setBusy(true); setError(''); setPending(null)
      const args = { account: info.account, project: info.project, ...body }
      try {
        const list = action === 'lists'
        const value = await taskRequest(base + action + (list ? '?account=' + encodeURIComponent(info.account) : ''),
          list || action === 'status' ? undefined : args, true)
        if (epoch.current !== n) return
        if (list) { setLists(value.lists); return }
        if (action === 'connect' || action === 'disconnect' || action === 'status') {
          setLists([]); setProject(value.project || ''); setAuto(!!value.auto); editing.current = false
        }
        setInfo(value)
        if (action === 'sync') refreshBoard()
      } catch (e) {
        if (epoch.current !== n) return
        if (/登录|session/.test(e.message)) { setInfo({}); setLists([]) }
        setError(({
          tick_offline: '外部访问已关闭', tick_network_unknown: '网络中断或超时，写入结果待核实，请复查',
          tick_account_exists: '账户名称或令牌已登记，请切换账户', tick_unavailable: '安全存储或连接暂不可用',
          tick_http_401: '口令失效，请先解除连接再添加',
        })[e.message] || e.message)
        if (action !== 'status' && action !== 'lists') {
          const now = await taskRequest(base + 'status', undefined, true).catch(() => null)
          if (now && epoch.current === n) setInfo(now)
        }
      } finally { if (epoch.current === n) setBusy(false) }
    }
    last.current = { invoke, refreshBoard }
    useEffect(() => { void invoke('status'); return () => { epoch.current++ } }, [])
    useEffect(() => {
      if (!info.auto || !info.project) return
      const focus = () => { if (!busy && !pending && !editing.current) void last.current.invoke('sync', { focus: true }) }
      window.addEventListener('focus', focus)
      return () => window.removeEventListener('focus', focus)
    }, [busy, pending, info.auto, info.account, info.project])
    const btn = (label, fn) => button(label, fn, { disabled: busy })
    const confirm = (text, action, body) => setPending({ text, action, body })
    const resolve = (item, choice, extra) => confirm('请确认处理 ' + (item.remote || item.local) + ' · ' +
      ({ remote: '以远端内容更新本地', local: '用本地内容覆盖远端', delete: '删除已变更的远端任务', detach: '仅解除条目链接，保留两端现有内容', match: '核对并绑定远端编号' })[choice],
      'sync', { resolve: { choice, local: item.local, observed: item.observed, expected: item.localValue, ...extra } })
    const linked = new Set((info.items || []).map(x => x.local))
    const options = [...lists, ...(info.inbox && !lists.some(x => x.id === info.inbox) ? [{ id: info.inbox, name: '收件箱' }] : [])]
    return h('details', { className: 'juscite-task-hint' },
      h('summary', null, '滴答清单 · ' + (info.label || '未连接') + (info.auto ? ' · 聚焦同步已启用' : '')),
      h('p', null, '仅个人、非案件待办。首次成功同步按当时的远端编号建立基线，连接后至首次同步间新增的任务也属于历史。此后自动拉取新任务，历史事项可逐项选取。'),
      h('form', { onSubmit: e => {
        e.preventDefault()
        const form = e.currentTarget, label = form.elements.label.value, token = form.elements.token.value
        form.reset(); void invoke('connect', { label, token })
      } },
        h('label', null, '账户别名 ', h('input', { name: 'label', required: true, maxLength: 60 })),
        h('label', null, ' API 口令 ', h('input', { name: 'token', type: 'password', autoComplete: 'off', required: true })),
        h('button', { type: 'submit', disabled: busy }, '保存到钥匙串')),
      info.accounts?.map(x => x.id !== info.account && h('button', { key: x.id, type: 'button', disabled: busy, onClick: () => invoke('connect', { account: x.id, project: undefined }) }, '切换至 ' + x.label)),
      info.account && h('div', null,
        btn('获取清单', () => invoke('lists')),
        !info.inbox && !info.probe && btn('探测收件箱', () => confirm('此操作会在滴答创建一项测试任务，识别后请清理。', 'connect', { inbox: 'discover', consent: true })),
        info.probe && h('p', null, info.probe === 'unknown' ? '测试写入结果未知，请到滴答手工复核并清理。' : btn('清理测试任务', () => invoke('connect', { inbox: 'cleanup', consent: true }))),
        h('label', null, '选择滴答清单 ', h('select', { value: project, disabled: busy, onChange: e => { setProject(e.target.value); setAuto(false); editing.current = true; setPending(null) } },
          h('option', { value: '' }, '请选择'), info.project && !options.some(x => x.id === info.project) && h('option', { value: info.project }, info.project),
          options.map(x => h('option', { key: x.id, value: x.id }, x.name)))),
        h('label', null, h('input', { type: 'checkbox', checked: auto, onChange: e => { setAuto(e.target.checked); editing.current = true; setPending(null) } }), '回到待办页窗口时同步'),
        project && btn('应用清单与设置', () => confirm('允许与 api.dida365.com 清单 ' + project + ' 双向同步已链接条目的标题、日期和完成状态。本地删除会请求远端删除。' + (auto ? '将启用聚焦同步。' : '仅手动。'), 'connect', { project, auto, consent: true })),
        button('解除连接', () => confirm('清除该账户的口令和全部同步关系，保留律师原任务。' + (info.probe ? '测试任务须手工清理。' : ''), 'disconnect', { acknowledgeProbe: true }))),
      info.project && h('div', null,
        h('p', null, '当前清单 ' + info.project + ' · ' + (info.baseline ? '历史基线 ' + info.history + ' 项' : '尚未建立基线') + (info.lastSync ? ' · 最近检查 ' + new Date(info.lastSync).toLocaleString() : '') + (info.error ? ' · 仍有待确认项' : '')),
        btn('立即同步 / 重试', () => invoke('sync')),
        tasks.filter(t => !linked.has(t.id) && !t.caseId && !t.origin && !t.threadId && t.status !== 'cancelled' && ['ticktick', 'manual'].includes(t.source)).map(t => {
          const expected = { title: t.title, due: t.due || null, done: t.status === 'done' }
          return h('div', { key: t.id }, btn('链接个人待办 · ' + t.title, () => confirm('向 ' + info.label + ' 的清单 ' + info.project + ' 发送 ' + tickText(expected), 'sync', { link: t.id, expected, consent: true })))
        }),
        info.items.map(item => h('div', { key: item.local }, h('strong', null, tickNames[item.state] || item.state), ' · ', item.remote || item.local,
          h('div', null, '本地 ' + tickText(item.localValue)), item.observed && h('div', null, '远端 ' + tickText(item.observed)),
          item.state === 'conflict' && [btn('采用本地', () => resolve(item, 'local')), btn('采用远端', () => resolve(item, 'remote'))],
          item.state === 'tombstone' && item.observed && btn('确认远端删除', () => resolve(item, 'delete')),
          ['creating', 'unknown'].includes(item.state) && info.candidates?.map(({ remote, ...value }) => h('div', { key: remote }, btn('核对编号 ' + remote + ' · ' + tickText(value), () => resolve(item, 'match', { remote, observed: value })))),
          btn('仅解除此项', () => resolve(item, 'detach')))),
        !info.items.some(x => ['creating', 'unknown'].includes(x.state)) && info.candidates?.map(x => h('div', { key: x.remote }, btn('导入历史 · ' + tickText(x), () => invoke('sync', { importIds: [x.remote] }))))),
      pending && h('div', { role: 'alert' }, pending.text, button('确认操作', () => invoke(pending.action, pending.body)), button('返回', () => setPending(null))),
      busy && h('p', { role: 'status' }, '正在核对清单…'), error && h('p', { role: 'alert' }, error))
  }
  function TasksPage({ navigationTarget, onNavigateApplication } = {}) {
    const [data, setData] = useState(null), [cases, setCases] = useState([]), [caseError, setCaseError] = useState('')
    const [status, setStatus] = useState('queued'), [priority, setPriority] = useState(''), [due, setDue] = useState(''), [query, setQuery] = useState('')
    const [caseId, setCaseId] = useState(navigationTarget?.caseId || ''), [page, setPage] = useState(1), [sort, setSort] = useState('due')
    const [form, setForm] = useState(null), [selected, setSelected] = useState(null), [deleting, setDeleting] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
    const [showMaintenance, setShowMaintenance] = useState(false)
    const sequence = useRef(0), formHeading = useId()
    async function load() {
      const current = ++sequence.current; setLoading(true)
      try {
        const value = await taskRequest('/board?' + new URLSearchParams({ status, priority, due, q: query, caseId, page, pageSize: 20, sort }))
        if (sequence.current === current) { setData(value); setError('') }
      } catch (failure) { if (sequence.current === current) setError(failure.message) }
      finally { if (sequence.current === current) setLoading(false) }
    }
    useEffect(() => { void load(); const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 30000); return () => { clearInterval(timer); sequence.current++ } }, [status, priority, due, query, caseId, page, sort])
    useEffect(() => {
      let active = true
      taskRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', undefined, true).then(value => { if (active) setCases(value.cases || []) }, failure => { if (active) setCaseError(failure.message) })
      return () => { active = false }
    }, [])
    useEffect(() => {
      let active = true
      if (navigationTarget?.sourceId) {
        const target = navigationTarget
        taskRequest('/item?' + new URLSearchParams({ id: target.sourceId, ...(target.caseId ? { caseId: target.caseId } : {}) })).then(value => {
          if (active) { setSelected(value.task); if (status !== 'all' || caseId !== (target.caseId || '') || page !== 1) { setData(null); setLoading(true) }; setStatus('all'); setCaseId(target.caseId || ''); setPage(1) }
        }, failure => { if (active) setError(failure.message) })
      } else if (navigationTarget?.caseId) { if (caseId !== navigationTarget.caseId || page !== 1) { setData(null); setLoading(true) }; setCaseId(navigationTarget.caseId); setPage(1) }
      return () => { active = false }
    }, [navigationTarget?.sourceId, navigationTarget?.caseId])
    const latestLoad = useRef(load)
    latestLoad.current = load
    const [streamError, setStreamError] = useState('')
    useEffect(() => {
      setStreamError('')
      if (!caseId) return
      let stopped = false, timer, since = 0
      const poll = async () => {
        let delay = 2500
        try {
          const page = await taskRequest('/events?' + new URLSearchParams({ caseId, since }))
          if (stopped) return
          if (page.events.length) {
            since = page.since
            if (page.more) delay = 50
            await latestLoad.current()
          }
          if (!stopped) setStreamError('')
        } catch (e) { if (!stopped) setStreamError('增量更新暂停，' + e.message) }
        if (!stopped) timer = setTimeout(poll, delay)
      }
      void poll()
      return () => { stopped = true; clearTimeout(timer) }
    }, [caseId])
    const caseName = id => cases.find(row => row.id === id)?.title || (id ? '关联案件 · ' + id.slice(-6) : '未关联案件')
    const edit = task => { setForm(task ? { ...task, due: task.due || '', caseId: task.caseId || '' } : { title: '', due: '', caseId, priority: 'normal' }); setError(''); setNotice('') }
    const sourceName = task => task.source === 'ticktick' ? '滴答清单' : !task.origin ? '手动' : task.origin.kind === 'lead-action' ? '委托派生' : '节点派生'
    async function run(action, message) {
      setBusy(true); setError(''); setNotice('')
      try {
        await action(); setForm(null); setDeleting(null); await load(); setNotice(message); void refresh()
        if (selected) { try { setSelected((await taskRequest('/item?id=' + encodeURIComponent(selected.id))).task) } catch { setSelected(null) } }
      } catch (failure) { setError(failure.message) }
      finally { setBusy(false) }
    }
    const change = (task, action) => run(() => taskRequest('/' + action, { id: task.id }), action === 'complete' ? '待办已完成，提醒已同步' : action === 'restore' ? '待办已恢复' : '待办已取消')
    const navigate = task => {
      const source = task.origin
      const id = source?.kind === 'lead-action' ? 'case-leads' : 'juscite-cases-workbench'
      if (!onNavigateApplication || onNavigateApplication(id, { ...(source ? { sourceId: source.id } : {}), ...(task.caseId ? { caseId: task.caseId } : {}) }) === false) setError('来源入口暂未就绪，已保存的待办不变，请稍后重试')
    }
    const rowActions = task => h('div', { className: 'juscite-task-actions' },
      task.status === 'queued' ? button('完成', () => change(task, 'complete'), { disabled: busy }) : button('恢复', () => change(task, 'restore'), { disabled: busy }),
      button('编辑', () => edit(task), { disabled: busy }),
      (task.origin || task.caseId) && button(task.origin ? '查看来源' : '关联案件', () => navigate(task), { disabled: busy }),
      task.status === 'queued' && button('取消待办', () => change(task, 'cancel'), { disabled: busy }),
      button('删除', () => setDeleting(task), { disabled: busy }))
    const pick = (setter, value, previous) => { if (value === previous && page === 1) return; setData(null); setLoading(true); setter(value); setPage(1); setSelected(null) }
    const turnPage = value => { setData(null); setLoading(true); setPage(value) }
    const pages = Math.max(1, Math.ceil((data?.total || 0) / 20)), counts = data?.counts || {}
    return h('section', { className: 'juscite-tasks-page', 'aria-label': '待办事项' },
      h('header', { className: 'juscite-task-heading' }, h('div', null, h('h1', null, '待办事项'), h('p', null, data ? `${counts.queued || 0} 项待办 · ${counts.overdue || 0} 项逾期 · ${counts.today || 0} 项今天到期` : loading ? '正在读取待办汇总…' : '待办汇总暂不可用')),
        h('div', { className: 'juscite-task-actions' },
          button(showMaintenance ? '收起任务维护与巡检' : '任务维护与巡检', () => setShowMaintenance(value => !value), { 'data-open-maintenance': '', 'aria-expanded': showMaintenance }),
          button('新增待办', () => edit(), { className: 'juscite-notice-button juscite-task-primary', disabled: busy }))),
      showMaintenance ? h(MaintenancePanel, { navigationTarget }) : null,
      h(TickPanel, { tasks: data?.tasks || [], refreshBoard: () => latestLoad.current() }),
      streamError && h('p', { role: 'status' }, streamError),
      notice && h('p', { role: 'status', className: 'juscite-task-notice' }, notice),
      error && h('p', { role: 'alert', className: 'juscite-task-error' }, error),
      caseError && h('p', { className: 'juscite-task-hint' }, '案件选择暂不可用：' + caseError + '；仍可登记未关联待办。'),
      form && h('form', { className: 'juscite-task-editor', 'aria-labelledby': formHeading, onKeyDown: event => { if (event.key === 'Escape' && !busy) setForm(null) }, onSubmit: event => {
        event.preventDefault(); void run(() => taskRequest(form.id ? '/update' : '', { ...(form.id ? { id: form.id } : {}), title: form.title, due: form.due || null, caseId: form.caseId || '', priority: form.priority }), form.id ? '待办已保存' : '待办已新增')
      } }, h('h2', { id: formHeading }, form.id ? '编辑待办' : '新增待办'),
        h('div', { className: 'juscite-task-form-grid' },
          h('label', { className: 'juscite-task-wide' }, '待办标题', h('input', { required: true, autoFocus: true, value: form.title, onChange: event => setForm({ ...form, title: event.target.value }) })),
          h('label', null, '到期日（可留空）', h('input', { type: 'date', value: form.due, onChange: event => setForm({ ...form, due: event.target.value }) })),
          h('label', null, '优先级', h('select', { 'aria-label': '优先级', value: form.priority, onChange: event => setForm({ ...form, priority: event.target.value }) }, Object.entries(priorityNames).map(([value, label]) => h('option', { key: value, value }, label)))),
          h('label', { className: 'juscite-task-wide' }, '关联案件', h('select', { 'aria-label': '关联案件', value: form.caseId, disabled: !!form.origin, onChange: event => setForm({ ...form, caseId: event.target.value }) }, h('option', { value: '' }, '未关联案件'), cases.map(row => h('option', { key: row.id, value: row.id }, [row.title, row.caseNo].filter(Boolean).join(' · ')))))),
        h('p', { className: 'juscite-task-hint' }, form.origin ? '来源案件保持关联；标题、优先级和日期可人工调整。来源重试不会覆盖这些调整。' : '日期由你登记；未指定时保持为空，不自动推算期限。'),
        h('div', { className: 'juscite-task-actions' }, h('button', { type: 'submit', disabled: busy, className: 'juscite-notice-button juscite-task-primary' }, busy ? '保存中…' : '保存待办'), button('取消编辑', () => setForm(null), { disabled: busy }))),
      deleting && h('section', { className: 'juscite-task-confirm', role: 'alertdialog', 'aria-label': '删除待办确认' }, h('h2', null, '删除“' + deleting.title + '”？'),
        h('p', null, deleting.origin ? '此派生待办会保留来源记录并取消，来源重试不会重新生成。' : '删除后将从待办列表移除。'),
        h('div', { className: 'juscite-task-actions' }, button('确认删除', () => run(() => taskRequest('/delete', { id: deleting.id }), '待办已删除'), { disabled: busy }), button('保留待办', () => setDeleting(null), { disabled: busy }))),
      selected && h('article', { className: 'juscite-task-detail', 'aria-label': '待办详情' }, h('div', { className: 'juscite-task-heading' }, h('h2', null, selected.title), button('收起详情', () => setSelected(null))),
        h('p', null, `${sourceName(selected)} · ${caseName(selected.caseId)} · ${taskStates[selected.status]} · ${selected.due || '未定日期'}`), rowActions(selected)),
      h('div', { className: 'juscite-task-tabs', role: 'group', 'aria-label': '待办状态筛选' }, [['queued','待办'],['done','已完成'],['cancelled','已取消'],['all','全部']].map(([value, label]) => button(label + ' ' + (!data ? '—' : value === 'all' ? (counts.queued || 0) + (counts.done || 0) + (counts.cancelled || 0) : counts[value] || 0), () => pick(setStatus, value, status), { key: value, 'aria-pressed': status === value }))),
      h('div', { className: 'juscite-task-filters' },
        h('label', null, '搜索待办', h('input', { value: query, placeholder: '标题或任务标识', onChange: event => pick(setQuery, event.target.value, query) })),
        h('label', null, '案件筛选', h('select', { 'aria-label': '案件筛选', value: caseId, onChange: event => pick(setCaseId, event.target.value, caseId) }, h('option', { value: '' }, '全部案件'), cases.map(row => h('option', { key: row.id, value: row.id }, row.title)))),
        h('label', null, '日期筛选', h('select', { 'aria-label': '日期筛选', value: due, onChange: event => pick(setDue, event.target.value, due) }, [['','全部日期'],['overdue','已逾期'],['today','今天到期'],['upcoming','未来到期'],['undated','未定日期']].map(([value,label]) => h('option',{key:value,value},label)))),
        h('label', null, '优先级筛选', h('select', { 'aria-label': '优先级筛选', value: priority, onChange: event => pick(setPriority, event.target.value, priority) }, h('option', { value: '' }, '全部优先级'), Object.entries(priorityNames).map(([value,label]) => h('option',{key:value,value},label)))),
        h('label', null, '排序', h('select', { 'aria-label': '排序', value: sort, onChange: event => pick(setSort, event.target.value, sort) }, [['due','到期日'],['priority','优先级'],['updatedAt','最近更新']].map(([value,label]) => h('option',{key:value,value},label)))),
        button('刷新', () => { void load() }, { disabled: loading || busy })),
      h('div', { className: 'juscite-task-table-wrap', 'aria-busy': loading || busy }, loading ? h('p', { className: 'juscite-task-empty', role: 'status' }, '正在读取待办…')
        : data?.tasks.length ? h('table', { className: 'juscite-task-table' }, h('thead', null, h('tr', null, ['待办 / 来源','优先级','到期 / 剩余','关联案件','状态','操作'].map(label => h('th',{key:label},label)))),
          h('tbody', null, data.tasks.map(task => h('tr', { key: task.id, 'data-task-id': task.id },
            h('td', { 'data-label': '待办 / 来源' }, button(task.title, () => setSelected(task), { className: 'juscite-task-title' }), h('small', null, sourceName(task))),
            h('td', { 'data-label': '优先级' }, h('span', { className: task.priority === 'high' ? 'juscite-task-high' : '' }, priorityNames[task.priority])),
            h('td', { 'data-label': '到期 / 剩余', className: task.remainingDays < 0 ? 'juscite-task-error' : '' }, task.due || '未定日期', h('small', null, task.remainingDays === null ? '—' : task.remainingDays < 0 ? `逾期 ${-task.remainingDays} 天` : task.remainingDays === 0 ? '今天到期' : `剩余 ${task.remainingDays} 天`)),
            h('td', { 'data-label': '关联案件' }, caseName(task.caseId)), h('td', { 'data-label': '状态' }, taskStates[task.status]), h('td', { 'data-label': '操作' }, rowActions(task))))))
          : h('p', { className: 'juscite-task-empty' }, error ? '列表暂不可读取，请刷新重试。' : '当前没有符合条件的待办；可新增待办或调整筛选。')),
      h('footer', { className: 'juscite-task-footer' }, h('span', null, loading ? '正在读取本页…' : data ? `共 ${data.total} 项 · 第 ${page} / ${pages} 页` : '未能读取列表'), h('div', { className: 'juscite-task-actions' }, button('上一页', () => turnPage(page - 1), { disabled: loading || page <= 1 }), button('下一页', () => turnPage(page + 1), { disabled: loading || page >= pages }))))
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
  export default { name: 'juscite-butler-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style); const changed = () => { void refresh() }; window.addEventListener('juscite-business-facts-changed', changed); return () => { window.removeEventListener('juscite-business-facts-changed', changed); style.remove(); stop() } }, undefined, 'application')
    ctx.slots.register({ name: 'application.toolbar', id: 'butler-notification-bell', scope: 'application', order: 10 }, props => h(Notifications, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-notifications', id: 'butler-notifications', scope: 'application', category: 'proactive', label: '提醒中心', order: 10 }, props => h(Notifications, { ...props, page: true }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'butler-tasks', id: 'butler-tasks', scope: 'application', category: 'cases', label: '待办事项', order: 30 }, props => h(TasksPage, props))
  } }
