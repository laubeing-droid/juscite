/** Shared client helpers and UI primitives for @juscite/dsh-schedule-links/client. */
import React from 'react'

export const h = React.createElement
export const API = '/v1/dsh/plugin-api/api/juscite-schedule-links'
export const TRAY_ENABLED_STORAGE_KEY = 'juscite.schedule.trayEnabled'
export const states = { queued: '未完成', done: '已完成', cancelled: '已取消' }
export const hearingStates = { planned: '计划中', confirmed: '已确认', held: '已开庭', rescheduled: '已改期', cancelled: '已取消' }
export const transitions = { planned: ['confirmed', 'rescheduled', 'cancelled'], confirmed: ['held', 'rescheduled', 'cancelled'], held: ['confirmed'], rescheduled: ['planned', 'confirmed', 'cancelled'], cancelled: ['planned'] }

export async function request(path, body, external = false) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
    external ? path : API + path,
    body === undefined ? 'GET' : 'POST',
    body === undefined ? undefined : JSON.stringify(body),
  )
  let value
  try { value = JSON.parse(response.body || '{}') } catch { throw new Error('服务响应无法读取，请刷新重试') }
  if (!response.ok) {
    const error = new Error(response.status === 401 ? '请先登录账户与安全，再读取日程' : value.message || (typeof value.error === 'string' ? value.error : value.error?.message) || '日程操作未完成')
    error.status = response.status
    throw error
  }
  return value
}

export const button = (label, onClick, options = {}) => h('button', { type: 'button', className: 'juscite-schedule-button', onClick, ...options }, label)
export const Field = ({ label, ...props }) => h('label', null, label, h('input', props))
export const caseRead = (id) => request('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(id), undefined, true)
export const factsChanged = () => window.dispatchEvent(new Event('juscite-business-facts-changed'))
export const dateOf = (date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
export const shiftDay = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
export const readTrayEnabled = () => { try { return window.localStorage?.getItem(TRAY_ENABLED_STORAGE_KEY) !== 'false' } catch { return true } }
export const reportReminderTrayStatus = (count, enabled) => {
  const sender = window.dsGui?.setReminderTrayStatus ?? window.juscite?.setReminderTrayStatus
  if (typeof sender === 'function') sender(Number.isInteger(count) && count > 0 ? count : 0, Boolean(enabled))
}

export function Calculation({ value }) {
  if (!value) return null
  return h('section', { className: 'juscite-schedule-calculation', 'aria-label': '期间计算与来源' },
    h('h3', null, '推算到期日：' + value.result.due),
    h('p', null, `起算日 ${value.input.start} · 规则复核时点 ${value.input.applicableOn}`),
    h('p', null, '具体期间依据：' + value.input.rule.law),
    h('ol', null, value.result.trace.map((line, i) => h('li', { key: i }, line))),
    value.calendars.length ? h('ul', null, value.calendars.map((c) => h('li', { key: c.year },
      `${c.country || 'CN'} / ${c.region || '全国'} · ${c.year} 年 · ${c.version} · ${c.source.notice} `,
      c.source.url && h('a', { href: c.source.url, target: '_blank', rel: 'noreferrer' }, '查看年度来源'),
      h('small', null, `来源发布日期 ${c.source.published_on || '未列明'} · 来源核对日期 ${c.source.fetched_on || '未列明'}`))))
      : h('p', { className: 'muted' }, '本次为明确不顺延的自然日运算，未借用缺年日历。'),
    h('p', { className: 'muted' }, value.confirmation ? `用户确认于 ${new Date(value.confirmation.confirmedAt).toLocaleString()}；具体法律适用未由系统自动认证。` : '请复核规则、起算事实、适用时点和日历来源；计算不会自动认定本案法定期限。'))
}

export function CalendarModal({ title, close, children }) {
  const panel = React.useRef(null), [full, setFull] = React.useState(false)
  React.useEffect(() => {
    const before = document.activeElement, overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'; panel.current?.querySelector('input,button,select')?.focus()
    return () => { document.body.style.overflow = overflow; if (before?.isConnected) before.focus() }
  }, [])
  return h('div', { className: 'juscite-calendar-overlay', onKeyDown: (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    if (e.key === 'Tab') {
      const nodes = [...panel.current.querySelectorAll('input:not([disabled]),button:not([disabled]),select:not([disabled]),textarea:not([disabled])')]
      const next = e.shiftKey && document.activeElement === nodes[0] ? nodes.at(-1) : !e.shiftKey && document.activeElement === nodes.at(-1) ? nodes[0] : null
      if (next) { e.preventDefault(); next.focus() }
    }
  } }, h('section', { ref: panel, role: 'dialog', 'aria-modal': true, 'aria-label': title, className: 'juscite-calendar-modal' + (full ? ' fullscreen' : '') },
    h('header', { className: 'juscite-schedule-heading' }, h('h2', null, title), h('div', { className: 'juscite-schedule-actions' }, button(full ? '退出全屏' : '全屏编辑', () => setFull(!full)), button('关闭', close))),
    children))
}
