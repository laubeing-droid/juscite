/* P13-W176: 任务维护与巡检面板（任务启停/清理预览、通知偏好、续期简报、巡检报告）。 */
import React from 'react'
import { NOTICE_LABELS, butlerRequest, h } from './client-shared.js'

const { useState, useEffect, useCallback } = React
const BUCKET_LABELS = { '0-13': '0–13 天（即时）', '14-44': '14–44 天', '45-89': '45–89 天' }
const TASK_STATE_LABELS = { idle: '待机', stopped: '已停止', running: '运行中', ok: '成功', blocked: 'blocked（权限/接口不可用）', failed: '失败' }
const DEFAULT_CHANNELS = [{ id: 'inApp', label: '应用内', configured: true }, { id: 'desktop', label: '桌面', configured: true }, { id: 'email', label: '邮件', configured: false }]

const formatTime = (value) => {
  if (value === null || value === undefined) return '—'
  try { return new Date(Number(value)).toLocaleString('zh-CN', { hour12: false }) } catch { return String(value) }
}

function MaintTasksSection({ tasks, preview, busy, onToggle, onPreview, onClean }) {
  return h('section', { 'data-butler-maint-tasks': '', 'aria-label': '七类维护任务' },
    h('h3', null, '维护任务（七类，独立周期与启停）'),
    tasks.length === 0 ? h('p', { className: 'juscite-task-empty' }, '正在读取维护任务…') : h('ul', { className: 'juscite-maint-list' }, tasks.map((task) => {
      const pv = preview[task.task_id]
      const actions = [h('button', { key: 'toggle', type: 'button', className: 'juscite-notice-button', disabled: busy, onClick: () => void onToggle(task) }, task.enabled === true ? '停用' : '启用')]
      if (task.kind === 'cleanup') {
        actions.push(h('button', { key: 'preview', type: 'button', className: 'juscite-notice-button', disabled: busy, 'data-preview-cleanup': task.task_id, onClick: () => void onPreview(task) }, '预览数量'))
        if (pv?.status === 'ready') actions.push(h('button', { key: 'clean', type: 'button', className: 'juscite-notice-button', disabled: busy, 'data-execute-cleanup': task.task_id, onClick: () => void onClean(task) }, '启用清理'))
      }
      return h('li', { key: task.task_id, 'data-maint-task': task.task_id, 'data-task-enabled': String(task.enabled === true), 'data-task-timer': String(task.timer === true) },
        h('strong', null, task.label || task.task_id),
        h('span', { className: 'juscite-maint-meta' }, `周期 ${Math.round((task.interval_ms || 0) / 1000)} 秒 · 状态 ${TASK_STATE_LABELS[task.status] || task.status || '—'} · 最近运行 ${formatTime(task.last_finished)} · 最后错误 ${task.last_error || '无'}`),
        h('div', { className: 'juscite-task-actions' }, actions),
        pv ? h('p', { role: 'status', 'data-cleanup-preview': task.task_id }, pv.status === 'ready'
          ? `预览数量：候选 ${pv.counts.candidates} · 可清 ${pv.counts.removable} · 保留受保护 ${pv.counts.protected}（预览不跨进程保存，重启后需重新预览）`
          : `清理不可用（${pv.status}）：${pv.reason || '缺授权 owner 或身份不可用'}`) : null)
    })))
}

function NotificationPrefsSection({ catalog, prefs, busy, onSetPref }) {
  const channels = catalog?.channels || DEFAULT_CHANNELS
  const prefOf = (kind, channel) => prefs.find((row) => row.kind === kind && row.channel === channel)
  return h('section', { 'data-butler-notification-prefs': '', 'aria-label': '通知偏好' },
    h('h3', null, '通知偏好 ', h('span', { className: 'juscite-maint-badge', 'data-pref-scope': 'personal' }, '个人作用域')),
    h('p', null, '按事件与通道开关；偏好只影响当前本机身份；组织级设置不冒充个人；邮件通道未配置。'),
    h('div', { className: 'juscite-maint-prefs' }, (catalog?.kinds || []).map((entry) => h('div', { key: entry.kind, 'data-pref-kind': entry.kind, className: 'juscite-maint-pref-row' },
      h('span', { key: 'label' }, NOTICE_LABELS[entry.kind] || entry.label || entry.kind),
      channels.map((ch) => ch.configured === false
        ? h('span', { key: ch.id, className: 'juscite-maint-muted', 'data-pref-unconfigured': ch.id }, `${ch.label}：未配置`)
        : h('label', { key: ch.id, className: 'juscite-maint-check' },
          h('input', { type: 'checkbox', checked: prefOf(entry.kind, ch.id)?.enabled !== false, disabled: busy, 'data-pref-toggle': entry.kind + ':' + ch.id, onChange: (e) => void onSetPref(entry.kind, ch.id, e.target.checked) }),
          ch.label))))))
}

function RenewalBriefBody({ brief }) {
  if (!brief) return h('p', { className: 'juscite-task-empty' }, '正在读取续期简报…')
  if (brief.status !== 'ok') {
    return h('p', { role: 'alert', 'data-renewal-status': brief.status }, `${brief.status === 'unauthorized' ? '未授权读取续期台账' : '续期台账读取失败'}：${brief.error || brief.status}（不是全清，不推进）`)
  }
  const openAnchor = (item) => {
    if (typeof window !== 'undefined') window.dispatchEvent(new window.CustomEvent('juscite-open-anchor', { detail: { anchor: item.anchor, caseId: item.caseId, taskId: item.taskId } }))
  }
  return h(React.Fragment, null,
    brief.stale ? h('p', { role: 'status', 'data-renewal-stale': 'true', className: 'juscite-task-error' }, `数据过旧：最近同步超过 ${brief.staleDays || 30} 天，不显示全清，请重新确认台账。`) : null,
    brief.allClear ? h('p', { role: 'status', 'data-renewal-all-clear': 'true', className: 'juscite-task-notice' }, '全清：已成功读取续期台账，当前无待续期事项。') : null,
    brief.missingDate?.length ? h('p', { 'data-renewal-missing-date': String(brief.missingDate.length) }, `缺日期单列：${brief.missingDate.map((i) => i.contract || i.id).join('、')}`) : null,
    brief.overdue?.length ? h('p', { 'data-renewal-overdue': String(brief.overdue.length) }, `已过取消/到期日：${brief.overdue.map((i) => `${i.contract}(${i.cancelBy})`).join('、')}`) : null,
    ['0-13', '14-44', '45-89'].map((id) => h('div', { key: id, 'data-bucket': id, className: 'juscite-maint-bucket' },
      h('h4', null, `${BUCKET_LABELS[id]} · ${brief.buckets?.[id]?.length || 0} 项`),
      (brief.buckets?.[id] || []).length === 0 ? h('p', { className: 'juscite-maint-muted' }, '无')
        : h('ul', null, brief.buckets[id].map((item) => h('li', { key: item.id, 'data-renewal-item': item.id },
          `${item.contract} · cancel-by ${item.cancelBy} · ${item.daysUntil} 天 · 负责人 ${item.owner || '未填'} · 锚点 ${item.anchor}`,
          h('button', { type: 'button', className: 'juscite-notice-button', 'data-open-anchor': item.anchor, onClick: () => openAnchor(item) }, '打开签署原件')))))))
}

function PatrolReportBody({ caseId, report, launchDays, busy, onLaunchDays, onSaveLaunchDays }) {
  if (!caseId) return h('p', { className: 'juscite-task-hint' }, '请从案件页打开以查看该案 VDR 差量摘要。')
  if (!report) return h('p', { className: 'juscite-task-empty' }, '正在读取巡检报告…')
  if (report.ok === false) return h('p', { role: 'alert', 'data-patrol-status': 'error' }, `巡检报告不可用：${report.error || '读取失败'}`)
  const vdr = report.vdr || {}
  return h('div', { 'data-butler-patrol-report': '', 'data-vdr-status': vdr.status || '' },
    h('p', { 'data-vdr-summary': vdr.status || '' }, vdr.status === 'ok'
      ? `VDR 本地清单：水位 ${vdr.scanId} · 新增 ${vdr.newCount} 项（高优 ${vdr.highPriorityCount}，到期 ${vdr.due?.length || 0}）· 分类 ${JSON.stringify(vdr.categories || {})}`
      : `VDR 本地清单：${vdr.status || '不可用'} · ${vdr.reason || '缺授权或来源，不推进水位、不伪称全清'}`),
    h('p', { 'data-skills-summary': report.skills?.status || '' }, report.skills?.status === 'ok'
      ? `技能目录（仅本地比较，不联网）：已装 ${report.skills.installed} · 可装 ${report.skills.installable} · 未自动更新` : `技能目录：${report.skills?.status || '不可用'}`),
    h('p', { 'data-special-review': String(report.specialReview?.stats?.exceptions ?? 0) }, `专项复盘：历史 ${report.specialReview?.stats?.total ?? 0} 条，一次性例外 ${report.specialReview?.stats?.exceptions ?? 0} 条（排除出统计），计入统计 ${report.specialReview?.stats?.counted ?? 0} 条`),
    h('p', { 'data-employment-status': report.employment?.status || '' }, report.employment?.status === 'not_configured' ? '雇佣核对：未配置合法授权/域，不运行（不接 HRIS）' : `雇佣核对：${report.employment?.status}`),
    h('p', { 'data-launch-window': String(report.launch?.defaultWindowDays ?? '') },
      `launch 单独 agent 默认窗口：${report.launch?.defaultWindowDays ?? '—'} 天（可见可改）`,
      h('input', { type: 'number', min: 1, max: 365, value: launchDays === '' ? String(report.launch?.defaultWindowDays ?? 30) : launchDays, 'aria-label': 'launch 窗口天数', 'data-launch-window-input': '', onChange: (e) => onLaunchDays(e.target.value) }),
      h('button', { type: 'button', className: 'juscite-notice-button', disabled: busy, onClick: () => void onSaveLaunchDays() }, '保存窗口天数')),
    h('p', { 'data-reg-status': report.reg?.status || '' }, `reg 报告：${report.reg?.status || '草稿'}（已应用 ${report.reg?.applied === true ? '是' : '否'}；只生成 policy-diff 草稿不改制度）`),
    h('p', { 'data-playbook-status': report.playbook?.status || '' }, `playbook：${report.playbook?.status || '拟议'}（拟议 ${report.playbook?.proposalCount ?? 0} 条，排除一次性例外 ${report.playbook?.excludedExceptions ?? 0} 条）`))
}

export function MaintenancePanel({ navigationTarget } = {}) {
  const [tasks, setTasks] = useState([]), [brief, setBrief] = useState(null), [report, setReport] = useState(null)
  const [prefs, setPrefs] = useState([]), [catalog, setCatalog] = useState(null), [preview, setPreview] = useState({})
  const [launchDays, setLaunchDays] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const caseId = navigationTarget?.caseId || ''
  const load = useCallback(async () => {
    setBusy(true); setError('')
    try {
      const [tv, bv, pv, cv] = await Promise.all([butlerRequest('/maint/tasks'), butlerRequest('/renewal/brief'), butlerRequest('/notifications/prefs'), butlerRequest('/notifications/catalog')])
      setTasks(tv.tasks || []); setBrief(bv.brief || null); setPrefs(pv.prefs || []); setCatalog(cv)
      if (caseId) {
        try { setReport(await butlerRequest('/patrol/report?caseId=' + encodeURIComponent(caseId))) } catch (f) { setReport({ ok: false, error: f.message }) }
      } else setReport(null)
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }, [caseId])
  useEffect(() => { void load() }, [load])
  const run = async (action, msg) => {
    setBusy(true); setError(''); setNotice('')
    try { await action(); await load(); setNotice(msg) } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  const toggleTask = (t) => run(() => butlerRequest('/maint/tasks', { taskId: t.task_id, enabled: t.enabled !== true }), t.enabled === true ? `已停用：${t.label}` : `已启用：${t.label}`)
  const previewClean = (t) => run(async () => { const v = await butlerRequest('/maint/preview-cleanup', { taskId: t.task_id }); setPreview((c) => ({ ...c, [t.task_id]: v.preview })) }, `已出预览：${t.label}`)
  const executeClean = (t) => run(async () => {
    const v = preview[t.task_id]
    if (!v?.previewToken) throw new Error('请先预览数量（预览不跨进程保存，重启后需重新预览）')
    const r = await butlerRequest('/maint/clean', { taskId: t.task_id, previewToken: v.previewToken })
    setPreview((c) => ({ ...c, [t.task_id]: null }))
    return r
  }, `已按预览精确清理：${t.label}`)
  return h('section', { className: 'juscite-maint-panel', 'data-butler-maint-panel': '', 'aria-label': '任务维护与巡检' },
    h('div', { className: 'juscite-maint-heading' },
      h('div', null, h('h2', null, '任务维护与巡检'), h('p', null, '宿主关闭后不会继续定时；后台任务使用独立服务身份，不借用页面登录；清理先预览后精确执行。')),
      h('button', { type: 'button', className: 'juscite-notice-button', onClick: () => void load(), disabled: busy }, busy ? '刷新中…' : '刷新')),
    notice ? h('p', { role: 'status', className: 'juscite-task-notice' }, notice) : null,
    error ? h('p', { role: 'alert', className: 'juscite-task-error' }, error) : null,
    h(MaintTasksSection, { tasks, preview, busy, onToggle: toggleTask, onPreview: previewClean, onClean: executeClean }),
    h(NotificationPrefsSection, { catalog, prefs, busy, onSetPref: (kind, channel, enabled) => run(() => butlerRequest('/notifications/prefs', { kind, channel, enabled, scope: 'personal' }), '通知偏好已保存（仅本人身份）') }),
    h('section', { 'data-butler-renewal-brief': '', 'aria-label': '续期简报' },
      h('h3', null, '续期只读简报（0–13 / 14–44 / 45–89 天）'), h(RenewalBriefBody, { brief }),
      h('h3', null, '巡检只读报告'), h(PatrolReportBody, { caseId, report, launchDays, busy, onLaunchDays: setLaunchDays, onSaveLaunchDays: () => run(() => butlerRequest('/settings', { launchWindowDays: Number(launchDays) }), 'launch 窗口天数已保存') })))
}
export default MaintenancePanel
