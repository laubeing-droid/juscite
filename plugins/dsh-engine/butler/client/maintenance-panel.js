/* P13-W176: 任务维护与巡检面板（任务启停/清理预览、通知偏好、续期简报、巡检报告）。
 * 只通过既有 /v1/dsh/plugin-api/api/juscite-butler/* 读取/写入本包自身账本；
 * 业务面只读；清理只经授权 owner 预览后按令牌精确执行。 */
import React from 'react'
const h = React.createElement
const { useState, useEffect, useCallback } = React
const BASE = '/v1/dsh/plugin-api/api/juscite-butler'

async function panelRequest(path, body) {
  const call = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
  if (typeof call !== 'function') throw new Error('界面运行通道暂不可用')
  const response = await call(BASE + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let value
  try { value = JSON.parse(response.body || '{}') } catch { throw new Error('服务响应暂不可读，请刷新重试') }
  if (!response.ok) throw new Error(response.status === 401 ? '请先登录账户与安全，然后重试' : (value.error || value.message || '操作未完成，请重试'))
  return value
}

const BUCKET_LABELS = { '0-13': '0–13 天（即时）', '14-44': '14–44 天', '45-89': '45–89 天' }
const PREF_LABELS = {
  todo: '待办', deadline: '期限', hearing: '开庭', intake: '材料', lead: '案源', advance: '垫付款', mail: '邮件',
  doc_share: '文书分享', comment: '评论', review_pending: '待复核', status_change: '状态改变', batch_done: '批次完成', batch_failed: '批次失败', renewal_brief: '续期简报',
}

function taskStateLabel(status) {
  return ({ idle: '待机', stopped: '已停止', running: '运行中', ok: '成功', blocked: 'blocked（权限/接口不可用）', failed: '失败' })[status] || status || '—'
}
function formatTime(value) {
  if (value === null || value === undefined) return '—'
  try { return new Date(Number(value)).toLocaleString('zh-CN', { hour12: false }) } catch { return String(value) }
}

export function MaintenancePanel({ navigationTarget } = {}) {
  const [tasks, setTasks] = useState([])
  const [brief, setBrief] = useState(null)
  const [report, setReport] = useState(null)
  const [prefs, setPrefs] = useState([])
  const [catalog, setCatalog] = useState(null)
  const [preview, setPreview] = useState({})
  const [launchDays, setLaunchDays] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const caseId = navigationTarget?.caseId || ''

  const load = useCallback(async () => {
    setBusy(true); setError('')
    try {
      const [taskValue, briefValue, prefsValue, catalogValue] = await Promise.all([
        panelRequest('/maint/tasks'),
        panelRequest('/renewal/brief'),
        panelRequest('/notifications/prefs'),
        panelRequest('/notifications/catalog'),
      ])
      setTasks(taskValue.tasks || [])
      setBrief(briefValue.brief || null)
      setPrefs(prefsValue.prefs || [])
      setCatalog(catalogValue)
      if (caseId) {
        try { setReport(await panelRequest('/patrol/report?caseId=' + encodeURIComponent(caseId))) } catch (failure) { setReport({ ok: false, error: failure.message }) }
      } else setReport(null)
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }, [caseId])

  useEffect(() => { void load() }, [load])

  const run = async (action, message) => {
    setBusy(true); setError(''); setNotice('')
    try { await action(); await load(); setNotice(message) } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  const toggleTask = task => run(() => panelRequest('/maint/tasks', { taskId: task.task_id, enabled: task.enabled !== true }), task.enabled === true ? `已停用：${task.label}` : `已启用：${task.label}`)
  const previewClean = task => run(async () => {
    const value = await panelRequest('/maint/preview-cleanup', { taskId: task.task_id })
    setPreview(current => ({ ...current, [task.task_id]: value.preview }))
  }, `已出预览：${task.label}`)
  const executeClean = task => run(async () => {
    const value = preview[task.task_id]
    if (!value || !value.previewToken) throw new Error('请先预览数量（预览不跨进程保存，重启后需重新预览）')
    const result = await panelRequest('/maint/clean', { taskId: task.task_id, previewToken: value.previewToken })
    setPreview(current => ({ ...current, [task.task_id]: null }))
    return result
  }, `已按预览精确清理：${task.label}`)
  const setPref = (kind, channel, enabled) => run(() => panelRequest('/notifications/prefs', { kind, channel, enabled, scope: 'personal' }), '通知偏好已保存（仅本人身份）')
  const saveLaunchDays = () => run(() => panelRequest('/settings', { launchWindowDays: Number(launchDays) }), 'launch 窗口天数已保存')

  const prefOf = (kind, channel) => prefs.find(row => row.kind === kind && row.channel === channel)
  const channels = catalog?.channels || [
    { id: 'inApp', label: '应用内', configured: true },
    { id: 'desktop', label: '桌面', configured: true },
    { id: 'email', label: '邮件', configured: false },
  ]

  const header = h('div', { className: 'juscite-maint-heading', key: 'head' },
    h('div', null,
      h('h2', null, '任务维护与巡检'),
      h('p', null, '宿主关闭后不会继续定时；后台任务使用独立服务身份，不借用页面登录；清理先预览后精确执行。')),
    h('button', { type: 'button', className: 'juscite-notice-button', onClick: () => void load(), disabled: busy }, busy ? '刷新中…' : '刷新'))

  const renderTask = task => {
    const pv = preview[task.task_id]
    const actions = [
      h('button', { key: 'toggle', type: 'button', className: 'juscite-notice-button', disabled: busy, onClick: () => void toggleTask(task) }, task.enabled === true ? '停用' : '启用'),
    ]
    if (task.kind === 'cleanup') {
      actions.push(h('button', { key: 'preview', type: 'button', className: 'juscite-notice-button', disabled: busy, 'data-preview-cleanup': task.task_id, onClick: () => void previewClean(task) }, '预览数量'))
      if (pv?.status === 'ready') actions.push(h('button', { key: 'clean', type: 'button', className: 'juscite-notice-button', disabled: busy, 'data-execute-cleanup': task.task_id, onClick: () => void executeClean(task) }, '启用清理'))
    }
    return h('li', { key: task.task_id, 'data-maint-task': task.task_id, 'data-task-enabled': String(task.enabled === true), 'data-task-timer': String(task.timer === true) },
      h('strong', null, task.label || task.task_id),
      h('span', { className: 'juscite-maint-meta' }, `周期 ${Math.round((task.interval_ms || 0) / 1000)} 秒 · 状态 ${taskStateLabel(task.status)} · 最近运行 ${formatTime(task.last_finished)} · 最后错误 ${task.last_error || '无'}`),
      h('div', { className: 'juscite-task-actions' }, actions),
      pv ? h('p', { role: 'status', 'data-cleanup-preview': task.task_id }, pv.status === 'ready'
        ? `预览数量：候选 ${pv.counts.candidates} · 可清 ${pv.counts.removable} · 保留受保护 ${pv.counts.protected}（预览不跨进程保存，重启后需重新预览）`
        : `清理不可用（${pv.status}）：${pv.reason || '缺授权 owner 或身份不可用'}`) : null)
  }
  const tasksSection = h('section', { key: 'tasks', 'data-butler-maint-tasks': '', 'aria-label': '七类维护任务' },
    h('h3', null, '维护任务（七类，独立周期与启停）'),
    tasks.length === 0
      ? h('p', { className: 'juscite-task-empty' }, '正在读取维护任务…')
      : h('ul', { className: 'juscite-maint-list' }, tasks.map(renderTask)))

  const prefsSection = h('section', { key: 'prefs', 'data-butler-notification-prefs': '', 'aria-label': '通知偏好' },
    h('h3', null, '通知偏好 ', h('span', { className: 'juscite-maint-badge', 'data-pref-scope': 'personal' }, '个人作用域')),
    h('p', null, '按事件与通道开关；偏好只影响当前本机身份；组织级设置不冒充个人；邮件通道未配置。'),
    h('div', { className: 'juscite-maint-prefs' }, (catalog?.kinds || []).map(entry => h('div', { key: entry.kind, 'data-pref-kind': entry.kind, className: 'juscite-maint-pref-row' },
      h('span', { key: 'label' }, PREF_LABELS[entry.kind] || entry.label || entry.kind),
      channels.map(channel => channel.configured === false
        ? h('span', { key: channel.id, className: 'juscite-maint-muted', 'data-pref-unconfigured': channel.id }, `${channel.label}：未配置`)
        : h('label', { key: channel.id, className: 'juscite-maint-check' },
          h('input', {
            type: 'checkbox', checked: prefOf(entry.kind, channel.id)?.enabled !== false, disabled: busy,
            'data-pref-toggle': entry.kind + ':' + channel.id,
            onChange: event => void setPref(entry.kind, channel.id, event.target.checked),
          }),
          channel.label))))))

  let renewalBody
  if (!brief) {
    renewalBody = h('p', { className: 'juscite-task-empty' }, '正在读取续期简报…')
  } else if (brief.status !== 'ok') {
    renewalBody = h('p', { role: 'alert', 'data-renewal-status': brief.status },
      `${brief.status === 'unauthorized' ? '未授权读取续期台账' : '续期台账读取失败'}：${brief.error || brief.status}（不是全清，不推进）`)
  } else {
    const bucketEls = ['0-13', '14-44', '45-89'].map(id => h('div', { key: id, 'data-bucket': id, className: 'juscite-maint-bucket' },
      h('h4', null, `${BUCKET_LABELS[id]} · ${brief.buckets?.[id]?.length || 0} 项`),
      (brief.buckets?.[id] || []).length === 0
        ? h('p', { className: 'juscite-maint-muted' }, '无')
        : h('ul', null, brief.buckets[id].map(item => h('li', { key: item.id, 'data-renewal-item': item.id },
          `${item.contract} · cancel-by ${item.cancelBy} · ${item.daysUntil} 天 · 负责人 ${item.owner || '未填'} · 锚点 ${item.anchor}`,
          h('button', {
            type: 'button', className: 'juscite-notice-button', 'data-open-anchor': item.anchor,
            onClick: () => {
              if (typeof window !== 'undefined') window.dispatchEvent(new window.CustomEvent('juscite-open-anchor', { detail: { anchor: item.anchor, caseId: item.caseId, taskId: item.taskId } }))
            },
          }, '打开签署原件'))))))
    renewalBody = h(React.Fragment, null,
      brief.stale ? h('p', { role: 'status', 'data-renewal-stale': 'true', className: 'juscite-task-error' }, `数据过旧：最近同步超过 ${brief.staleDays || 30} 天，不显示全清，请重新确认台账。`) : null,
      brief.allClear ? h('p', { role: 'status', 'data-renewal-all-clear': 'true', className: 'juscite-task-notice' }, '全清：已成功读取续期台账，当前无待续期事项。') : null,
      brief.missingDate?.length ? h('p', { 'data-renewal-missing-date': String(brief.missingDate.length) }, `缺日期单列：${brief.missingDate.map(item => item.contract || item.id).join('、')}`) : null,
      brief.overdue?.length ? h('p', { 'data-renewal-overdue': String(brief.overdue.length) }, `已过取消/到期日：${brief.overdue.map(item => `${item.contract}(${item.cancelBy})`).join('、')}`) : null,
      bucketEls)
  }

  let patrolBody
  if (!caseId) patrolBody = h('p', { className: 'juscite-task-hint' }, '请从案件页打开以查看该案 VDR 差量摘要。')
  else if (!report) patrolBody = h('p', { className: 'juscite-task-empty' }, '正在读取巡检报告…')
  else if (report.ok === false) patrolBody = h('p', { role: 'alert', 'data-patrol-status': 'error' }, `巡检报告不可用：${report.error || '读取失败'}`)
  else {
    const vdr = report.vdr || {}
    patrolBody = h('div', { 'data-butler-patrol-report': '', 'data-vdr-status': vdr.status || '' },
      h('p', { 'data-vdr-summary': vdr.status || '' }, vdr.status === 'ok'
        ? `VDR 本地清单：水位 ${vdr.scanId} · 新增 ${vdr.newCount} 项（高优 ${vdr.highPriorityCount}，到期 ${vdr.due?.length || 0}）· 分类 ${JSON.stringify(vdr.categories || {})}`
        : `VDR 本地清单：${vdr.status || '不可用'} · ${vdr.reason || '缺授权或来源，不推进水位、不伪称全清'}`),
      h('p', { 'data-skills-summary': report.skills?.status || '' }, report.skills?.status === 'ok'
        ? `技能目录（仅本地比较，不联网）：已装 ${report.skills.installed} · 可装 ${report.skills.installable} · 未自动更新`
        : `技能目录：${report.skills?.status || '不可用'}`),
      h('p', { 'data-special-review': String(report.specialReview?.stats?.exceptions ?? 0) }, `专项复盘：历史 ${report.specialReview?.stats?.total ?? 0} 条，一次性例外 ${report.specialReview?.stats?.exceptions ?? 0} 条（排除出统计），计入统计 ${report.specialReview?.stats?.counted ?? 0} 条`),
      h('p', { 'data-employment-status': report.employment?.status || '' }, report.employment?.status === 'not_configured' ? '雇佣核对：未配置合法授权/域，不运行（不接 HRIS）' : `雇佣核对：${report.employment?.status}`),
      h('p', { 'data-launch-window': String(report.launch?.defaultWindowDays ?? '') },
        `launch 单独 agent 默认窗口：${report.launch?.defaultWindowDays ?? '—'} 天（可见可改）`,
        h('input', {
          type: 'number', min: 1, max: 365,
          value: launchDays === '' ? String(report.launch?.defaultWindowDays ?? 30) : launchDays,
          'aria-label': 'launch 窗口天数', 'data-launch-window-input': '',
          onChange: event => setLaunchDays(event.target.value),
        }),
        h('button', { type: 'button', className: 'juscite-notice-button', disabled: busy, onClick: () => void saveLaunchDays() }, '保存窗口天数')),
      h('p', { 'data-reg-status': report.reg?.status || '' }, `reg 报告：${report.reg?.status || '草稿'}（已应用 ${report.reg?.applied === true ? '是' : '否'}；只生成 policy-diff 草稿不改制度）`),
      h('p', { 'data-playbook-status': report.playbook?.status || '' }, `playbook：${report.playbook?.status || '拟议'}（拟议 ${report.playbook?.proposalCount ?? 0} 条，排除一次性例外 ${report.playbook?.excludedExceptions ?? 0} 条）`))
  }

  const renewalSection = h('section', { key: 'renewal', 'data-butler-renewal-brief': '', 'aria-label': '续期简报' },
    h('h3', null, '续期只读简报（0–13 / 14–44 / 45–89 天）'),
    renewalBody,
    h('h3', null, '巡检只读报告'),
    patrolBody)

  return h('section', { className: 'juscite-maint-panel', 'data-butler-maint-panel': '', 'aria-label': '任务维护与巡检' },
    header,
    notice ? h('p', { role: 'status', className: 'juscite-task-notice' }, notice) : null,
    error ? h('p', { role: 'alert', className: 'juscite-task-error' }, error) : null,
    tasksSection,
    prefsSection,
    renewalSection)
}

export default MaintenancePanel
