/* 开庭日历（HearingCalendarPage）、编辑弹框、人工改期与外部日历连接。 */
import React from 'react'
import { CalendarModal, Field, button, dateOf, factsChanged, h, hearingStates, request, shiftDay, transitions } from './client-shared.js'

const { useState, useEffect, useRef } = React
const blankHearing = (v) => ({ caseId: '', type: '开庭', date: '', time: '', court: '', courtroom: '', chiefJudge: '', judge: '', clerk: '', notes: '', ...v })
const CONFLICT_REASONS = {
  both_changed: '本机与远端均有修改，保留双方内容', remote_changed_during_write: '写入前远端再次修改，未覆盖',
  remote_deleted_local_changed: '远端删除而本机有修改，未自动取消', etag_unavailable: '远端缺少并发版本，未强行写入',
  no_synchronization_baseline: '缺少可核对的同步基线，请核对两端记录',
}

function RescheduleModal({ initial, save, close, busy, error }) {
  const [value, setValue] = useState(initial)
  const set = (k, next) => setValue((p) => ({ ...p, [k]: next }))
  return h(CalendarModal, { title: '人工改期 · ' + ((value.hearing.caseTitle || '未关联案件') + ' · ' + (value.hearing.type || '庭期')), close: () => { if (!busy) close() } },
    h('form', { onSubmit: (e) => { e.preventDefault(); save(value) } },
      h('p', { className: 'muted' }, '人工日期仅在本机生效：抽取刷新后不被覆盖，可随时恢复抽取源值。以法院通知为准。'),
      h('div', { className: 'juscite-schedule-grid' },
        h(Field, { label: '人工日期', type: 'date', required: true, value: value.date, onChange: (e) => set('date', e.target.value) }),
        h(Field, { label: '时间（北京时间，可沿用原时刻）', type: 'time', required: true, value: value.time, onChange: (e) => set('time', e.target.value) })),
      error && h('p', { role: 'alert', className: 'error' }, error),
      h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy }, busy ? '保存中…' : '确认人工改期'), button('取消', close, { disabled: busy }))))
}

function HearingEditor({ initial, cases, save, close, busy, error }) {
  const [value, setValue] = useState(initial), [query, setQuery] = useState(''), [review, reviewed] = useState(null)
  const [note, explain] = useState(''), [override, approve] = useState(false), [issue, warn] = useState(''), [located, locate] = useState(null)
  const sequence = useRef(0)
  const set = (k, next) => { sequence.current++; reviewed(null); approve(false); explain(''); setValue((p) => ({ ...p, [k]: next, ...(p.externalId && k !== 'courtNoticeConfirmed' ? { courtNoticeConfirmed: false } : {}) })) }
  const submit = async (e) => {
    e.preventDefault(); const seq = ++sequence.current; warn('')
    try {
      const input = { ...value, estimatedMinutes: value.estimatedMinutes ? Number(value.estimatedMinutes) : null }
      const result = await request('/conflicts', { date: value.date, time: value.time, assignee: value.assignee, actualEnd: value.actualEnd, estimatedMinutes: input.estimatedMinutes, excludeId: value.id })
      if (seq !== sequence.current) return
      if ((result.incomplete || result.items.length) && (!override || !note.trim() || JSON.stringify(result) !== JSON.stringify(review))) { reviewed(result); approve(false); return }
      save({ ...input, reviewedConflicts: result.items, conflictNote: note })
    } catch (err) { warn(err.message) }
  }
  useEffect(() => () => { sequence.current++ }, [])
  return h(CalendarModal, { title: value.id ? '编辑传票庭期' : '新增开庭（传票录入）', close: () => { if (!busy) close() } }, h('form', { onSubmit: submit },
    h('p', { className: 'muted' }, '请核对法院通知后登记。日期或时间改变后标为「已改期」，须按实际事实重新确认。'),
    h('div', { className: 'juscite-schedule-grid' },
      h(Field, { label: '搜索关联案件', value: query, onChange: (e) => setQuery(e.target.value), placeholder: '案号、案件名或当事人' }),
      h('label', null, '关联案件', h('select', { 'aria-label': '关联案件', value: value.caseId, onChange: (e) => set('caseId', e.target.value) }, h('option', { value: '' }, '未关联案件（按新建处理）'), cases.filter((r) => r.id === value.caseId || !query || [r.title, r.caseNo, r.party].filter(Boolean).some((t) => t.includes(query))).map((r) => h('option', { key: r.id, value: r.id }, [r.caseNo, r.title, r.party].filter(Boolean).join(' · '))))),
      h('label', null, '庭期类型', h('select', { 'aria-label': '庭期类型', value: value.type, onChange: (e) => set('type', e.target.value) }, ['开庭', '谈话', '宣判', '庭前会议'].map((t) => h('option', { key: t }, t)))),
      h(Field, { label: '日期', type: 'date', required: true, value: value.date, onChange: (e) => set('date', e.target.value) }),
      h(Field, { label: '时间（北京时间）', type: 'time', required: true, value: value.time, onChange: (e) => set('time', e.target.value) }),
      h(Field, { label: '承办标识', value: value.assignee || '', onChange: (e) => set('assignee', e.target.value) }),
      h(Field, { label: '承办显示名（自填，未验证）', value: value.assigneeName || '', onChange: (e) => set('assigneeName', e.target.value) }),
      h(Field, { label: '实际结束（北京时间）', type: 'datetime-local', value: value.actualEnd || '', onChange: (e) => set('actualEnd', e.target.value) }),
      h(Field, { label: '预计分钟数', type: 'number', min: 1, max: 10080, disabled: !!value.actualEnd, value: value.estimatedMinutes ?? '', onChange: (e) => set('estimatedMinutes', e.target.value) }),
      review && h('section', { className: 'wide' }, h('strong', null, review.incomplete ? '结束时间不明确，覆盖不足，请人工核对' : '发现排期冲突'),
        review.items.map((v) => h('details', { key: v.eventId }, h('summary', null, v.title + ' · ' + v.start + ' · ' + v.coverage), h('p', null, (v.caseId || '未关联案件') + ' / ' + v.eventId + ' · 版本 ' + v.revision + ' · ' + (v.end || '结束未明')),
          v.kind === 'hearing' && button('查看冲突庭期', async () => { try { locate((await request('/hearings/item?id=' + encodeURIComponent(v.eventId))).hearing) } catch (e) { warn(e.message) } }),
          located?.id === v.eventId && h('p', null, [located.caseNo, located.court, located.courtroom, located.time, located.notes].join(' · ')))),
        h(Field, { label: '仍要登记的原因', required: true, value: note, onChange: (e) => explain(e.target.value) }),
        h('label', null, h('input', { type: 'checkbox', required: true, checked: override, onChange: (e) => approve(e.target.checked) }), '已核对，仍要登记')),
      issue && h('p', { role: 'alert' }, issue),
      ...[['court', '承办法院'], ['courtroom', '法庭 / 房间'], ['chiefJudge', '审判长'], ['judge', '承办法官'], ['clerk', '书记员']].map(([k, l]) => h(Field, { key: k, label: l, value: value[k], onChange: (e) => set(k, e.target.value) })),
      h('label', { className: 'wide' }, '备注', h('textarea', { rows: 3, value: value.notes, onChange: (e) => set('notes', e.target.value) }))),
    value.externalId && h(React.Fragment, null, h('p', { className: 'muted' }, '以下外部提示尚未核对；请以法院通知复核每项内容。'),
      h('label', null, '核对后的庭期状态', h('select', { 'aria-label': '核对后的庭期状态', value: value.confirmedState || 'planned', onChange: (e) => set('confirmedState', e.target.value) }, Object.entries(hearingStates).map(([k, l]) => h('option', { key: k, value: k }, l)))),
      h('label', { className: 'juscite-schedule-confirm' }, h('input', { type: 'checkbox', checked: value.courtNoticeConfirmed === true, onChange: (e) => set('courtNoticeConfirmed', e.target.checked) }), '我已核对法院通知并确认本次登记')),
    error && h('p', { role: 'alert', className: 'error' }, error),
    h('div', { className: 'juscite-schedule-actions' }, h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy || (value.externalId && !value.courtNoticeConfirmed) }, busy ? '保存中…' : '保存庭期'), button('取消编辑', close, { disabled: busy }))))
}

function CalendarConnections({ close }) {
  const blank = () => ({ kind: 'ics', name: '', url: '', username: '', password: '' })
  const [form, setForm] = useState(blank), [visible, setVisible] = useState(false), [rows, setRows] = useState([]), [error, setError] = useState('')
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [result, setResult] = useState(null), [deleting, setDeleting] = useState(null)
  const run = async (work, msg) => { setBusy(true); setError(''); setNotice(''); try { await work(); setRows((await request('/calendars/status')).connections); if (msg) setNotice(msg) } catch (f) { setError(f.message) } finally { setBusy(false) } }
  useEffect(() => { void run(async () => {}, '') }, [])
  const field = (k, v) => setForm((p) => ({ ...p, [k]: v }))
  const select = (id, calId, k, v) => setRows((p) => p.map((r) => (r.id === id ? { ...r, calendars: r.calendars.map((c) => ({ ...c, ...(c.id === calId ? { [k]: v, ...(k === 'selected' && !v ? { defaultWrite: false } : {}) } : k === 'defaultWrite' && v ? { defaultWrite: false } : {}) })) } : r)))
  return h(CalendarModal, { title: '连接外部日历', close: () => { if (!busy) close() } },
    h('p', { className: 'muted' }, '私有链接和应用密码仅存本机保险库，不随业务备份导出。使用密码必须采用 HTTPS。日历导入不会自动建立开庭或法定期限，请核对法院通知。飞书、钉钉可先导出 ICS 文件再导入。'),
    h('form', { className: 'juscite-schedule-grid', onSubmit: (e) => { e.preventDefault(); void run(async () => { await request('/calendars/connect', form); setForm(blank()) }, '连接已保存，请选择日历并同步') } },
      h('label', null, '接入方式', h('select', { 'aria-label': '接入方式', value: form.kind, onChange: (e) => field('kind', e.target.value) }, h('option', { value: 'ics' }, '日历订阅链接（ICS，只读）'), h('option', { value: 'caldav' }, 'CalDAV 账户'), h('option', { value: 'google' }, 'Google 日历（经已连接的 Google Workspace）'), h('option', { value: 'feishu-cli' }, '飞书 CLI'))),
      ...[['name', '显示名称', 'text', true], ['url', '日历链接 / 账户或集合地址', 'url', true], ['username', '用户名（可留空）', 'text', false], ['password', '应用专用密码 / 授权码（可留空）', visible ? 'text' : 'password', false]].map(([k, l, t, req]) => h(Field, { key: k, label: l, type: t, required: req, value: form[k], autoComplete: k === 'password' ? 'new-password' : 'off', onChange: (e) => field(k, e.target.value) })),
      h('label', { className: 'inline' }, h('input', { type: 'checkbox', checked: visible, onChange: (e) => setVisible(e.target.checked) }), '显示本次填写的密码'),
      h('button', { type: 'submit', className: 'juscite-schedule-button primary', disabled: busy }, busy ? '正在处理…' : '保存并发现日历')),
    error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice),
    rows.map((row) => h('article', { key: row.id, className: 'juscite-schedule-detail', 'aria-label': row.name },
      h('h3', null, row.name + ' · ' + (row.kind === 'ics' ? 'ICS只读订阅' : 'CalDAV账户')),
      h('p', { className: 'muted' }, row.lastSync ? '上次同步返回：' + new Date(row.lastSync).toLocaleString() : '尚未同步'),
      row.calendars.map((c) => h('div', { key: c.id, className: 'juscite-calendar-connection-row' }, h('label', null, h('input', { type: 'checkbox', checked: c.selected, onChange: (e) => select(row.id, c.id, 'selected', e.target.checked) }), '接入 ' + c.name), row.kind === 'caldav' && h('label', null, h('input', { type: 'checkbox', checked: c.defaultWrite, disabled: !c.selected, onChange: (e) => select(row.id, c.id, 'defaultWrite', e.target.checked) }), '默认写入日历（同步本机庭期）'))),
      h('div', { className: 'juscite-schedule-actions' }, button('保存接入选择', () => { void run(() => request('/calendars/select', { id: row.id, selectedIds: row.calendars.filter((i) => i.selected).map((i) => i.id), defaultId: row.calendars.find((i) => i.defaultWrite)?.id || null }), '接入选择已保存') }, { disabled: busy }),
        button('立即同步', () => { void run(async () => { setResult(await request('/calendars/sync', { id: row.id })); factsChanged() }, '同步已返回，请查看实际结果') }, { disabled: busy }),
        button('断开连接', () => setDeleting(row.id), { disabled: busy })),
      deleting === row.id && h('div', { role: 'alertdialog', 'aria-label': '断开日历确认' }, h('p', null, '断开将删除此连接和它的外部日程投影，本机庭期保留。'), button('保留连接', () => setDeleting(null)), button('确认断开', () => { void run(async () => { await request('/calendars/disconnect', { id: row.id }); setDeleting(null); factsChanged() }, '已断开连接，本机庭期保留') }, { disabled: busy })))),
    result && h('section', { 'aria-label': '同步结果' }, h('h3', null, result.skipped ? '未选择接入日历，未进行联网同步' : result.complete ? '本轮同步完成' : '存在冲突，未覆盖冲突庭期'),
      h('p', null, `外部导入 ${result.imported ?? result.created ?? 0} 项 · 推送 ${result.pushed || 0} 项 · 回写 ${result.pulled || 0} 项`),
      result.conflicts?.length > 0 && h('ul', null, result.conflicts.map((it) => h('li', { key: it.id }, it.id + ' · ' + (CONFLICT_REASONS[it.reason] || '需要人工核对'))))),
    h('section', { 'aria-label': '只读 ICS 订阅与本地导入', style: { marginTop: 12, borderTop: '1px solid var(--ds-border)', paddingTop: 10 } },
      h('h3', null, '对外只读 ICS 订阅'), h('p', { className: 'muted' }, '应用关闭时订阅源离线，不提供云端常驻。重签后旧链接立即失效。远端改动将通知参与者（sendUpdates=all），同步前请核对计划预览。'),
      h('div', { className: 'juscite-schedule-actions' },
        button('签发订阅', () => { void run(async () => { setNotice('订阅路径（仅显示一次）：' + (await request('/calendar-feed/issue', { scope: 'all' })).path) }, '') }, { disabled: busy }),
        button('重签订阅', () => { void run(async () => { setNotice('旧链接已失效；新订阅路径（仅显示一次）：' + (await request('/calendar-feed/rotate', { scope: 'all' })).path) }, '') }, { disabled: busy }))))
}

function CalendarViews({ view, data, listing, month, selected, today, from, loading, error, status, query, sort, direction, page, filters, overrides, choose, move, keyDay, open, items, itemView, setFilters, setPage, setListing, setQuery, setStatus, sortButton, countdown, actions, Advanced }) {
  const dates = Array.from({ length: 42 }, (_, i) => shiftDay(from, i)), pages = Math.max(1, Math.ceil((listing?.total || 0) / 20)), culture = data?.culture
  const monthView = h('div', { className: 'juscite-calendar-layout' },
    h('div', null, h('nav', { className: 'juscite-calendar-monthnav', 'aria-label': '月份导航' }, button('‹', () => move(-1), { 'aria-label': '上个月' }), h('h2', null, month.slice(0, 4) + '年' + Number(month.slice(5)) + '月'), button('›', () => move(1), { 'aria-label': '下个月' }), button('回到今天', () => choose(today))),
      h('div', { role: 'grid', 'aria-label': '开庭月历', 'aria-busy': loading, className: 'juscite-calendar-grid' },
        h('div', { role: 'row', className: 'juscite-calendar-week' }, ['日', '一', '二', '三', '四', '五', '六'].map((d) => h('span', { role: 'columnheader', key: d }, d))),
        ...Array.from({ length: 6 }, (_, w) => h('div', { role: 'row', key: w, className: 'juscite-calendar-week' }, ...dates.slice(w * 7, w * 7 + 7).map((date) => {
          const day = data?.days.find((r) => r.date === date), pack = data?.calendars.find((r) => r.year === Number(date.slice(0, 4))), holiday = pack?.holidays?.find((r) => r.date === date), makeup = pack?.makeup?.find((r) => r.date === date), counts = {}
          for (const it of items(date)) { const l = { hearing: '庭期', todo: '待办', deadline: '期限', external: '外部', event: '日程' }[it.kind]; counts[l] = (counts[l] || 0) + 1 }
          return h('button', { type: 'button', role: 'gridcell', key: date, 'data-calendar-date': date, 'aria-label': date + ' ' + (day?.lunar.monthText || '') + (day?.lunar.dayText || '') + (holiday ? ' 休 ' + holiday.name : makeup ? ' 班 ' + makeup.name : ''), 'aria-selected': selected === date, 'aria-current': date === today ? 'date' : undefined, tabIndex: selected === date ? 0 : -1, className: 'juscite-calendar-day' + (date.slice(0, 7) !== month ? ' outside' : ''), onClick: () => choose(date), onKeyDown: (e) => keyDay(e, date) },
            h('span', { className: 'juscite-calendar-date' }, Number(date.slice(8)), holiday ? h('em', { className: 'holiday', title: holiday.name }, '休') : makeup ? h('em', { className: 'makeup', title: makeup.name }, '班') : null),
            h('small', null, day ? (day.lunar.day === 1 ? day.lunar.monthText : day.lunar.dayText) : loading ? '历法读取中' : '—'),
            h('span', { className: 'juscite-calendar-badges' }, Object.entries(counts).map(([l, n]) => h('i', { key: l }, l + ' ' + n))))
        })))),
      h('p', { className: 'muted' }, '休＝年度公告放假日；班＝年度公告调休上班日。外部日程须核对法院通知。'),
      h('details', { className: 'muted' }, h('summary', null, '年度休班来源'), data?.calendars.map((pack) => h('p', { key: pack.year }, pack.available ? h(React.Fragment, null, pack.year + '年 · ' + pack.calendar_version + ' · ', h('a', { href: pack.source.url, target: '_blank', rel: 'noreferrer' }, pack.source.notice), h('small', null, pack.source.note)) : pack.year + '年安排尚未纳入')))),
    h('aside', { className: 'juscite-calendar-daypanel', 'aria-label': '当日事项' }, h('header', { className: 'juscite-schedule-heading' }, h('h2', null, selected + ' ' + new Date(selected + 'T12:00:00Z').toLocaleDateString('zh-CN', { weekday: 'long', timeZone: 'UTC' })), button('+', () => open(), { 'aria-label': '为所选日新增开庭' })),
      loading ? h('p', { role: 'status' }, '正在读取当日事项…') : !data ? h('p', null, '当日事项暂不可读取') : items(selected).length ? items(selected).map((it) => itemView(it)) : h('p', { className: 'muted' }, '当日无事项')))
  const listView = h('section', { 'aria-label': '排期列表' },
    h(Advanced, { filters, change: (v) => { setFilters(v); setPage(1); setListing(null) }, path: '/hearings', params: { status, q: query, sort, direction } }),
    h('label', { className: 'juscite-calendar-search' }, '搜索案号 / 当事人 / 法庭 / 审判长', h('input', { value: query, onChange: (e) => { setQuery(e.target.value); setPage(1); setListing(null) } })),
    h('div', { role: 'tablist', 'aria-label': '庭期状态', className: 'juscite-calendar-tabs' }, [['all', '全部'], ...Object.entries(hearingStates)].map(([k, l]) => button(l, () => { if (status !== k || page !== 1) { setStatus(k); setPage(1); setListing(null) } }, { key: k, role: 'tab', 'aria-selected': status === k }))),
    h('div', { className: 'juscite-schedule-table-wrap' }, !listing ? h('p', { role: 'status', className: 'juscite-schedule-empty' }, error ? '排期暂不可读取，请刷新重试。' : '正在读取排期…') : !listing.hearings.length ? h('p', { className: 'juscite-schedule-empty' }, '暂无开庭记录——点击右上角「新增开庭」录入传票信息')
      : h('table', null, h('thead', null, h('tr', null, [['start', '开庭时间'], ['type', '类型'], ['case', '案件'], ['court', '承办法院'], ['courtroom', '法庭'], ['chiefJudge', '审判长'], ['status', '状态'], ['countdown', '倒计时'], ['actions', '操作']].map(([k, l]) => h('th', { key: k }, sortButton(k, l))))),
        h('tbody', null, listing.hearings.map((r) => h('tr', { key: r.id, 'data-hearing-id': r.id }, h('td', { 'data-label': '开庭时间' }, r.date, h('small', null, r.time)), h('td', { 'data-label': '类型' }, r.type), h('td', { 'data-label': '案件' }, r.caseTitle || '未关联案件', h('small', null, r.caseNo)), h('td', { 'data-label': '承办法院' }, r.court || '未登记'), h('td', { 'data-label': '法庭' }, r.courtroom || '未登记'), h('td', { 'data-label': '审判长' }, r.chiefJudge || '未登记'), h('td', { 'data-label': '状态' }, hearingStates[r.status], overrides[r.id]?.manualDeleted ? h('small', null, '人工删除') : overrides[r.id]?.manualDate ? h('small', null, '人工 ' + overrides[r.id].manualDate.replace('T', ' ')) : null), h('td', { 'data-label': '倒计时' }, countdown(r)), h('td', { 'data-label': '操作' }, actions(r))))))),
    h('footer', { className: 'juscite-schedule-footer' }, h('span', null, listing ? `共 ${listing.total} 场 · 第 ${page} / ${pages} 页` : '排期总数暂不可读取'), h('div', { className: 'juscite-schedule-actions' }, button('上一页', () => { setPage(page - 1); setListing(null) }, { disabled: !listing || page <= 1 }), button('下一页', () => { setPage(page + 1); setListing(null) }, { disabled: !listing || page >= pages }))))
  const bottom = h('div', { className: 'juscite-calendar-bottom' },
    h('section', { 'aria-label': '传统历法', className: 'juscite-calendar-culture' }, h('h2', null, '传统历法 · ' + selected), culture ? h(React.Fragment, null, h('p', null, '农历' + culture.lunar.monthText + culture.lunar.dayText + ' · ' + culture.lunar.yearGanZhi + '年 · ' + culture.lunar.zodiac + '年 · ' + culture.lunar.dayGanZhi + '日'), h('h3', null, culture.hexagram.name + '卦 → ' + culture.hexagram.changedName + '卦'), h('p', null, '上' + culture.hexagram.upper + '下' + culture.hexagram.lower + ' · 第' + culture.hexagram.movingLine + '爻动'), h('p', null, '宜（民俗）：' + culture.yi.join('、')), h('p', null, '忌（民俗）：' + culture.ji.join('、')), h('details', null, h('summary', null, '公开起卦口径与历书来源'), h('p', null, culture.rule), h('a', { href: culture.source.url, target: '_blank', rel: 'noreferrer' }, culture.source.name)), h('p', { className: 'muted' }, culture.disclaimer)) : h('p', null, '历法来源尚不可读取')),
    h('section', { 'aria-label': '自所选日起7日内', className: 'juscite-calendar-weekpanel' }, h('h2', null, '自所选日起7日内'), h('p', { className: 'muted' }, selected + ' 至 ' + shiftDay(selected, 6) + '；待办和期限只读呈现。'), data ? Array.from({ length: 7 }, (_, i) => shiftDay(selected, i)).map((d) => (items(d).length ? h('div', { key: d }, h('h3', null, d + ' · ' + items(d).length + ' 项'), items(d).map((it) => itemView(it, d + ':' + (it.occurrenceId || it.id)))) : null)) : h('p', null, '事项来源暂不可读取')))
  return h(React.Fragment, null, view === 'month' ? monthView : listView, bottom)
}

export function HearingCalendarPage({ navigationTarget, onNavigateApplication, ScanPanel, Advanced } = {}) {
  const [now, setNow] = useState(Date.now()), today = dateOf(new Date(now)), [month, setMonth] = useState(today.slice(0, 7)), [selected, setSelected] = useState(today), [view, setView] = useState('month')
  const [data, setData] = useState(null), [listing, setListing] = useState(null), [status, setStatus] = useState('all'), [query, setQuery] = useState(''), [sort, setSort] = useState('start'), [direction, setDirection] = useState('asc'), [page, setPage] = useState(1)
  const [form, setForm] = useState(null), [detail, setDetail] = useState(null), [connections, setConnections] = useState(false), [cases, setCases] = useState([]), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({}), [overrides, setOverrides] = useState({}), [reschedule, setReschedule] = useState(null)
  const calendarSerial = useRef(0), listSerial = useRef(0), file = useRef(null), first = month + '-01', from = shiftDay(first, -new Date(first + 'T12:00:00Z').getUTCDay()), last = shiftDay(from, 41), to = last > shiftDay(selected, 6) ? last : shiftDay(selected, 6)
  const loadOverrides = async () => { try { setOverrides(Object.fromEntries(((await request('/hearings/overrides')).items || []).map((r) => [r.id, r]))) } catch { setOverrides({}) } }
  const loadCalendar = async () => { const s = ++calendarSerial.current; setLoading(true); try { const v = await request('/calendar?' + new URLSearchParams({ from, to, selected })); if (s === calendarSerial.current) { setData(v); setError('') } } catch (f) { if (s === calendarSerial.current) { setData(null); setError(f.message) } } finally { if (s === calendarSerial.current) setLoading(false) } }
  const loadList = async () => { const s = ++listSerial.current; try { const v = await request('/hearings?' + new URLSearchParams({ ...filters, status, q: query, sort, direction, page, pageSize: 20 })); if (s === listSerial.current) setListing(v) } catch (f) { if (s === listSerial.current) { setListing(null); setError(f.message) } } }
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  useEffect(() => { void loadCalendar(); return () => { calendarSerial.current++ } }, [month, selected])
  useEffect(() => { void loadList(); void loadOverrides(); return () => { listSerial.current++ } }, [filters, status, query, sort, direction, page])
  useEffect(() => { const refresh = () => { void loadCalendar(); void loadList(); void loadOverrides() }; window.addEventListener('juscite-business-facts-changed', refresh); const t = setInterval(() => { if (document.visibilityState !== 'hidden') refresh() }, 30000); return () => { window.removeEventListener('juscite-business-facts-changed', refresh); clearInterval(t) } }, [month, selected, filters, status, query, sort, direction, page])
  useEffect(() => { let live = true; request('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', undefined, true).then((v) => { if (live) setCases(v.cases || []) }, (f) => { if (live) setError('案件列表不可读取：' + f.message) }); return () => { live = false } }, [])
  const choose = (d) => { if (d !== selected || d.slice(0, 7) !== month) setData(null); setSelected(d); setMonth(d.slice(0, 7)) }
  useEffect(() => { let live = true; const target = navigationTarget; if (target?.sourceId) void (async () => { try { let v; try { v = await request('/hearings/item?' + new URLSearchParams({ id: target.sourceId, ...(target.caseId ? { caseId: target.caseId } : {}) })) } catch (f) { if (f.status !== 404) throw f; const old = await request('/deadlines/item?id=' + encodeURIComponent(target.sourceId)); if (!old.legacyEvent || target.caseId) throw f; v = old }; if (live) { setDetail(v); choose(v.hearing?.date || v.legacyEvent.start.slice(0, 10)); setError('') } } catch (f) { if (live) setError(f.message) } })(); return () => { live = false } }, [navigationTarget?.sourceId, navigationTarget?.caseId])
  const run = async (work, msg) => { setBusy(true); setError(''); setNotice(''); try { await work(); if (msg) setNotice(msg) } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const open = (hearing) => { setForm(blankHearing({ date: selected, ...hearing, expectedRevision: hearing?.revision })); setError(''); setNotice('') }
  const show = (id) => run(async () => { const v = await request('/hearings/item?id=' + encodeURIComponent(id)); setDetail(v); choose(v.hearing.date) }, '')
  const overrideRun = (work, msg) => run(async () => { await work(); await loadOverrides(); factsChanged() }, msg)
  const actions = (hearing) => {
    const cur = overrides[hearing.id] || null
    return h('div', { className: 'juscite-schedule-actions' }, button('详情', () => { void show(hearing.id) }), button('编辑', () => open(hearing), { disabled: busy }),
      ...transitions[hearing.status].map((n) => button(hearingStates[n], () => { void run(async () => { await request('/hearings/state', { id: hearing.id, status: n, expectedRevision: hearing.revision }); setDetail(await request('/hearings/item?id=' + encodeURIComponent(hearing.id))); factsChanged() }, '庭期状态已更新') }, { key: n, disabled: busy })),
      button('改期…', () => { if (!cur) { setError('来源键未就绪，请刷新后再改期'); return }; setReschedule({ hearing, date: cur.manualDate && !cur.manualDate.includes('T') ? cur.manualDate : hearing.date, time: cur.manualDate && cur.manualDate.includes('T') ? cur.manualDate.slice(11, 16) : hearing.time }) }, { disabled: busy || !cur }),
      !cur?.manualDeleted && button('标记删除', () => { if (!cur) { setError('来源键未就绪，请刷新后再操作'); return }; void overrideRun(() => request('/hearings/override', { id: hearing.id, manualDeleted: true, expectedSourceKey: cur.sourceKey }), '已标记删除；抽取刷新后不会被覆盖，恢复源值可回退。') }, { disabled: busy || !cur }),
      cur && (cur.manualDate || cur.manualDeleted) && button('恢复源值', () => { void overrideRun(() => request('/hearings/clear-override', { id: hearing.id }), '已恢复抽取源值；人工标记已清除。') }, { disabled: busy }),
      hearing.caseId && button('关联案件', () => { if (!onNavigateApplication || onNavigateApplication('juscite-cases-workbench', { caseId: hearing.caseId }) === false) setError('来源页面暂不可用，记录保留不变') }))
  }
  const other = [...(data?.tasks || []), ...(data?.deadlines || []), ...(data?.external || []), ...(data?.events || [])], items = (d) => [...(data?.hearings || []).filter((r) => r.date === d), ...other.filter((r) => r.date === d)]
  const itemView = (it, key) => h('article', { key: key || it.occurrenceId || it.id, className: 'juscite-calendar-item', 'data-calendar-item': it.id }, h('strong', null, it.title),
    h('p', null, it.kind === 'hearing' ? `${it.time} · ${hearingStates[it.status]} · ${it.court} ${it.courtroom}` : it.kind === 'todo' ? '待办 · 只读来源' : it.kind === 'deadline' ? '期限 · 只读来源' : it.kind === 'external' ? `外部日程 ${it.time || '全天'} · 尚未核对法院通知` : '历史日程 · 未认定法律性质'),
    it.kind === 'hearing' ? button('查看庭期', () => { void show(it.id) }) : ['todo', 'deadline'].includes(it.kind) ? button('查看来源', () => { if (!onNavigateApplication || onNavigateApplication(it.kind === 'todo' ? 'butler-tasks' : 'butler-deadlines', { sourceId: it.id, caseId: it.caseId || null }) === false) setError('来源页面暂不可用，记录保留不变') }) : button('核对通知后登记庭期', () => open({ date: it.date, time: it.time || '', notes: it.description || '', ...(it.kind === 'external' ? { ...it.registrationHint, externalId: it.id, externalRevision: it.revision, courtNoticeConfirmed: false } : { notes: '参考历史日程：' + it.title + '。请核对法院通知后登记。' }) })))
  const countdown = (hr) => { if (!['planned', 'confirmed'].includes(hr.status)) return '—'; const sec = Math.ceil((Date.parse(hr.start) - now) / 1000), n = Math.abs(sec); return (sec < 0 ? '已过 ' : '剩余 ') + Math.floor(n / 86400) + '天 ' + Math.floor(n % 86400 / 3600) + '时 ' + Math.floor(n % 3600 / 60) + '分 ' + n % 60 + '秒' }
  const summary = data?.summary || listing?.summary
  const problems = data ? [data.sourceStatus.todo !== 'available' ? '待办来源暂不可用，未按空清单展示' : '', data.issues.length ? '部分外部重复或时区日程未完整展开，请核对原日历' : '', ...data.calendars.filter((r) => !r.available).map((r) => r.year + '年节假日尚未纳入，未推测休班')].filter(Boolean) : []
  return h('section', { className: 'juscite-schedule-page juscite-calendar-page', 'aria-label': '开庭日历' },
    h('header', { className: 'juscite-schedule-heading' }, h('div', null, h('h1', null, '开庭日历'), h('p', { className: 'muted' }, summary ? `共 ${summary.count} 场记录 · 近30日 ${summary.near30} 场待办 · 节假日按已纳入的国务院公告标注` : '正在读取庭期来源')), h('time', { 'aria-label': '当前时间', dateTime: new Date(now).toISOString(), className: 'juscite-calendar-clock' }, new Date(now).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }))),
    h('div', { className: 'juscite-calendar-toolbar' }, button('月历', () => setView('month'), { 'aria-pressed': view === 'month' }), button('排期列表', () => setView('list'), { 'aria-pressed': view === 'list' }), button('刷新节假日', () => { void loadCalendar(); void loadList() }, { disabled: loading || busy }), button('连接日历', () => setConnections(true), { disabled: busy }), button('导入日程', () => file.current.click(), { disabled: busy }),
      button('导出日历', () => { void run(async () => { const v = await request('/ics/export'), u = URL.createObjectURL(new Blob([v.text], { type: v.contentType })), a = document.createElement('a'); a.href = u; a.download = v.fileName; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000) }, '日历文件已生成，请查看下载位置') }, { disabled: busy }),
      button('新增开庭', () => open(), { className: 'juscite-schedule-button primary', disabled: busy }),
      h('input', { ref: file, type: 'file', hidden: true, accept: '.ics,text/calendar', 'aria-label': '选择ICS日程文件', onChange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(async () => { if (f.size > 2 * 1024 * 1024) throw Error('ICS文件不能超过2MiB'); let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer()).replace(/^\uFEFF/, '') } catch { throw Error('ICS文件须为有效UTF-8编码，请重新导出后导入') }; const v = await request('/ics/import', { text }); factsChanged(); setNotice(`已导入外部日程：新增 ${v.created} 项，更新 ${v.updated} 项；未自动建立开庭或法定期限。`) }, '') } })),
    h(ScanPanel, { cases, preservation: true }),
    !form && error && h('p', { role: 'alert', className: 'error' }, error), notice && h('p', { role: 'status', className: 'notice' }, notice), problems.map((t) => h('p', { key: t, role: 'status', className: 'muted' }, t)),
    h(CalendarViews, { view, data, listing, month, selected, today, from, loading, error, status, query, sort, direction, page, filters, overrides, choose, move: (n) => { const d = new Date(month + '-15T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); choose(d.toISOString().slice(0, 7) + '-01'); setData(null) }, keyDay: (e, d) => { const off = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -new Date(d + 'T12:00:00Z').getUTCDay(), End: 6 - new Date(d + 'T12:00:00Z').getUTCDay() }[e.key]; if (off === undefined) return; e.preventDefault(); const n = shiftDay(d, off); choose(n); requestAnimationFrame(() => document.querySelector('[data-calendar-date="' + n + '"]')?.focus()) }, open, items, itemView, setFilters, setPage, setListing, setQuery, setStatus, sortButton: (k, l) => button(l + (k === sort ? (direction === 'asc' ? ' ↑' : ' ↓') : ' ⇅'), () => { setSort(k); setDirection(k === sort && direction === 'asc' ? 'desc' : 'asc'); setPage(1); setListing(null) }, { className: 'juscite-calendar-sort' }), countdown, actions, Advanced }),
    detail && h('article', { 'aria-label': '庭期详情', className: 'juscite-schedule-detail' }, h('header', { className: 'juscite-schedule-heading' }, h('h2', null, detail.hearing?.title || detail.legacyEvent.title), button('收起详情', () => setDetail(null))), detail.hearing ? h(React.Fragment, null, h('p', null, `${detail.hearing.date} ${detail.hearing.time}（北京时间） · ${hearingStates[detail.hearing.status]} · ${countdown(detail.hearing)}`), h('p', null, `${detail.hearing.court} ${detail.hearing.courtroom} · 审判长 ${detail.hearing.chiefJudge || '未登记'} · 承办法官 ${detail.hearing.judge || '未登记'} · 书记员 ${detail.hearing.clerk || '未登记'}`), h('p', null, detail.hearing.notes), actions(detail.hearing), h('details', null, h('summary', null, '修改与状态历史（' + detail.history.length + '）'), detail.history.map((en, i) => h('p', { key: i }, new Date(en.at).toLocaleString() + ' · ' + en.kind + ' · ' + (en.before?.date || '未登记') + ' → ' + en.after.date + ' ' + hearingStates[en.after.status])))) : h('p', null, detail.note + ' 原日程时间：' + detail.legacyEvent.start)),
    form && h(HearingEditor, { initial: form, cases, busy, error, save: (v) => { void run(async () => { const r = await request('/hearings/save', v); setForm(null); choose(r.hearing.date); setDetail(await request('/hearings/item?id=' + encodeURIComponent(r.hearing.id))); factsChanged(); setNotice(r.preserved ? '该UID已有庭期，已保留原记录；请查看原记录复核，不会重复登记。' : '庭期已保存；以已核对的法院通知为准') }, '') }, close: () => setForm(null) }),
    connections && h(CalendarConnections, { close: () => setConnections(false) }),
    reschedule && h(RescheduleModal, { initial: reschedule, busy, error, save: (v) => { void overrideRun(async () => { await request('/hearings/override', { id: v.hearing.id, manualDate: v.date + 'T' + v.time, expectedSourceKey: overrides[v.hearing.id]?.sourceKey }); setReschedule(null) }, '已按人工日期覆盖；抽取刷新后不会被覆盖，恢复源值可回退。') }, close: () => setReschedule(null) }))
}
