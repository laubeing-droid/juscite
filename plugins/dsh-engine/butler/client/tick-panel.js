/* P14-W72：滴答清单连接区（仅个人、非案件待办；凭据只经 Keychain，不返显）。 */
import React from 'react'
import { BUTLER_API_BASE, butlerRequest, button, h } from './client-shared.js'

const { useState, useEffect, useRef } = React
const TICK_BASE = BUTLER_API_BASE + '/ticktick/'
const TICK_NAMES = {
  ok: '已同步', pending: '待发送', creating: '创建待核实',
  unknown: '创建结果未知，请核对远端编号，勿重复新建', verify: '已提交，待复查', retry: '尚未确认，请重试',
  tombstone: '本地已删除，远端删除待核销', conflict: '两端不同，请选择',
  remote_missing: '远端未找到，可能已删除、完成或移出，待核实', out_of_scope: '已关联案件或取消，停止同步',
}
const TICK_ERRORS = {
  tick_offline: '外部访问已关闭', tick_network_unknown: '网络中断或超时，写入结果待核实，请复查',
  tick_account_exists: '账户名称或令牌已登记，请切换账户', tick_unavailable: '安全存储或连接暂不可用',
  tick_http_401: '口令失效，请先解除连接再添加',
}
const RESOLVE_LABELS = {
  remote: '以远端内容更新本地', local: '用本地内容覆盖远端', delete: '删除已变更的远端任务',
  detach: '仅解除条目链接，保留两端现有内容', match: '核对并绑定远端编号',
}
const tickText = (v) => (v ? [v.title, v.due || '无日期', v.done ? '已完成' : '未完成'].join(' · ') : '—')
const tickReq = (path, body) => butlerRequest(path, body, { external: true, fallbackMsg: '待办操作未完成，请重试' })

function TickAccountControls({ info, lists, project, auto, busy, btn, confirm, invoke, onProject, onAuto }) {
  const options = [...lists, ...(info.inbox && !lists.some((x) => x.id === info.inbox) ? [{ id: info.inbox, name: '收件箱' }] : [])]
  return h('div', null,
    btn('获取清单', () => invoke('lists')),
    !info.inbox && !info.probe && btn('探测收件箱', () => confirm('此操作会在滴答创建一项测试任务，识别后请清理。', 'connect', { inbox: 'discover', consent: true })),
    info.probe && h('p', null, info.probe === 'unknown' ? '测试写入结果未知，请到滴答手工复核并清理。' : btn('清理测试任务', () => invoke('connect', { inbox: 'cleanup', consent: true }))),
    h('label', null, '选择滴答清单 ', h('select', { value: project, disabled: busy, onChange: (e) => onProject(e.target.value) },
      h('option', { value: '' }, '请选择'),
      info.project && !options.some((x) => x.id === info.project) && h('option', { value: info.project }, info.project),
      options.map((x) => h('option', { key: x.id, value: x.id }, x.name)))),
    h('label', null, h('input', { type: 'checkbox', checked: auto, onChange: (e) => onAuto(e.target.checked) }), '回到待办页窗口时同步'),
    project && btn('应用清单与设置', () => confirm('允许与 api.dida365.com 清单 ' + project + ' 双向同步已链接条目的标题、日期和完成状态。本地删除会请求远端删除。' + (auto ? '将启用聚焦同步。' : '仅手动。'), 'connect', { project, auto, consent: true })),
    button('解除连接', () => confirm('清除该账户的口令和全部同步关系，保留律师原任务。' + (info.probe ? '测试任务须手工清理。' : ''), 'disconnect', { acknowledgeProbe: true })))
}

function TickProjectSection({ info, tasks, btn, confirm, resolve, invoke }) {
  const linked = new Set((info.items || []).map((x) => x.local))
  const unlinked = tasks.filter((t) => !linked.has(t.id) && !t.caseId && !t.origin && !t.threadId && t.status !== 'cancelled' && ['ticktick', 'manual'].includes(t.source))
  return h('div', null,
    h('p', null, '当前清单 ' + info.project + ' · ' + (info.baseline ? '历史基线 ' + info.history + ' 项' : '尚未建立基线') + (info.lastSync ? ' · 最近检查 ' + new Date(info.lastSync).toLocaleString() : '') + (info.error ? ' · 仍有待确认项' : '')),
    btn('立即同步 / 重试', () => invoke('sync')),
    unlinked.map((t) => {
      const expected = { title: t.title, due: t.due || null, done: t.status === 'done' }
      return h('div', { key: t.id }, btn('链接个人待办 · ' + t.title, () => confirm('向 ' + info.label + ' 的清单 ' + info.project + ' 发送 ' + tickText(expected), 'sync', { link: t.id, expected, consent: true })))
    }),
    info.items.map((item) => h('div', { key: item.local }, h('strong', null, TICK_NAMES[item.state] || item.state), ' · ', item.remote || item.local,
      h('div', null, '本地 ' + tickText(item.localValue)), item.observed && h('div', null, '远端 ' + tickText(item.observed)),
      item.state === 'conflict' && [btn('采用本地', () => resolve(item, 'local')), btn('采用远端', () => resolve(item, 'remote'))],
      item.state === 'tombstone' && item.observed && btn('确认远端删除', () => resolve(item, 'delete')),
      ['creating', 'unknown'].includes(item.state) && info.candidates?.map(({ remote, ...value }) => h('div', { key: remote }, btn('核对编号 ' + remote + ' · ' + tickText(value), () => resolve(item, 'match', { remote, observed: value })))),
      btn('仅解除此项', () => resolve(item, 'detach')))),
    !info.items.some((x) => ['creating', 'unknown'].includes(x.state)) && info.candidates?.map((x) => h('div', { key: x.remote }, btn('导入历史 · ' + tickText(x), () => invoke('sync', { importIds: [x.remote] })))))
}

export function TickPanel({ tasks, refreshBoard }) {
  const [info, setInfo] = useState({}), [lists, setLists] = useState([]), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [project, setProject] = useState(''), [auto, setAuto] = useState(false), [pending, setPending] = useState(null)
  const epoch = useRef(0), last = useRef(), editing = useRef(false)
  async function invoke(action, body = {}) {
    const n = ++epoch.current
    setBusy(true); setError(''); setPending(null)
    try {
      const list = action === 'lists'
      const value = await tickReq(TICK_BASE + action + (list ? '?account=' + encodeURIComponent(info.account) : ''),
        list || action === 'status' ? undefined : { account: info.account, project: info.project, ...body })
      if (epoch.current !== n) return
      if (list) { setLists(value.lists); return }
      if (['connect', 'disconnect', 'status'].includes(action)) { setLists([]); setProject(value.project || ''); setAuto(!!value.auto); editing.current = false }
      setInfo(value)
      if (action === 'sync') refreshBoard()
    } catch (e) {
      if (epoch.current !== n) return
      if (/登录|session/.test(e.message)) { setInfo({}); setLists([]) }
      setError(TICK_ERRORS[e.message] || e.message)
      if (action !== 'status' && action !== 'lists') {
        const now = await tickReq(TICK_BASE + 'status').catch(() => null)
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
  const resolve = (item, choice, extra) => confirm(`请确认处理 ${item.remote || item.local} · ${RESOLVE_LABELS[choice]}`, 'sync', { resolve: { choice, local: item.local, observed: item.observed, expected: item.localValue, ...extra } })
  return h('details', { className: 'juscite-task-hint' },
    h('summary', null, '滴答清单 · ' + (info.label || '未连接') + (info.auto ? ' · 聚焦同步已启用' : '')),
    h('p', null, '仅个人、非案件待办。首次成功同步按当时的远端编号建立基线，连接后至首次同步间新增的任务也属于历史。此后自动拉取新任务，历史事项可逐项选取。'),
    h('form', { onSubmit: (e) => { e.preventDefault(); const f = e.currentTarget, label = f.elements.label.value, token = f.elements.token.value; f.reset(); void invoke('connect', { label, token }) } },
      h('label', null, '账户别名 ', h('input', { name: 'label', required: true, maxLength: 60 })),
      h('label', null, ' API 口令 ', h('input', { name: 'token', type: 'password', autoComplete: 'off', required: true })),
      h('button', { type: 'submit', disabled: busy }, '保存到钥匙串')),
    info.accounts?.map((x) => x.id !== info.account && h('button', { key: x.id, type: 'button', disabled: busy, onClick: () => invoke('connect', { account: x.id, project: undefined }) }, '切换至 ' + x.label)),
    info.account && h(TickAccountControls, { info, lists, project, auto, busy, btn, confirm, invoke, onProject: (v) => { setProject(v); setAuto(false); editing.current = true; setPending(null) }, onAuto: (v) => { setAuto(v); editing.current = true; setPending(null) } }),
    info.project && h(TickProjectSection, { info, tasks, btn, confirm, resolve, invoke }),
    pending && h('div', { role: 'alert' }, pending.text, button('确认操作', () => invoke(pending.action, pending.body)), button('返回', () => setPending(null))),
    busy && h('p', { role: 'status' }, '正在核对清单…'), error && h('p', { role: 'alert' }, error))
}
