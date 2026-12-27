/**
 * P01-W16 / P03-W53 / P14-W08 / P12-W22：签署准备、控件工作台、对外签署与六分类视图（Esign AGPL-3.0）。
 */
import React from 'react'
import { DOCS_API_PREFIX } from '../shared/constants.js'
import {
  BatchSendWizard, NotificationSettingsPanel, ReminderSettingsPanel,
  routeDraftState, reorderRecipientsImmutable, RecipientListPanel, RecipientSignPage,
  renderSigningPanel, renderTemplateAdminActions, renderInviteMailDialog, DefaultSignatureProfilePanel,
} from './signatures/recipient-panels.js'

const h = React.createElement
const SIGN_API_BASE = `/v1/dsh/plugin-api${DOCS_API_PREFIX}`

export {
  BatchSendWizard, NotificationSettingsPanel, ReminderSettingsPanel,
  routeDraftState, reorderRecipientsImmutable, RecipientListPanel, RecipientSignPage,
  renderSigningPanel, renderTemplateAdminActions, renderInviteMailDialog, DefaultSignatureProfilePanel,
}

export function SignaturesPanel({ draft = null, onReorder, onDeletePage, onPrepareCopy, onDownload, busy = false } = {}) {
  const frozen = draft && draft.status && draft.status !== 'draft'
  return h('section', { className: 'jd-w16-signatures', 'data-p01-w16-signatures': '1' },
    h('h3', null, '签署准备 · PDF 页面工具'),
    frozen && h('p', { role: 'note', 'data-draft-frozen': '1' }, '此请求已发送或已签署，页面与控件已冻结不可修改。'),
    draft && h('div', null,
      h('span', null, `草稿 ${draft.id} · r${draft.revision} · 共 ${(draft.page_map || []).length} 页`),
      Array.isArray(draft.removed_fields) && draft.removed_fields.length > 0 && h('p', null, '已移除旧签名/字段：' + draft.removed_fields.join('、'))),
    h('div', { className: 'jd-w16-toolbar' },
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onReorder?.() }, '重排页面'),
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onDeletePage?.() }, '删除当前页'),
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onPrepareCopy?.() }, '生成待签副本'),
      h('button', { type: 'button', disabled: busy || !draft, onClick: () => onDownload?.(draft) }, '下载当前版本')))
}

export function BatchDownloadPanel({ requests = [], selectedIds = [], scope = 'both', partial = false, missing = [], onToggle, onScope, onPartial, onDownload, busy = false } = {}) {
  return h('section', { className: 'jd-w16-batch-download', 'data-p01-w16-batch-download': '1' },
    h('h3', null, '批量下载签署件 / 证书 ZIP'),
    h('ul', null, requests.map((r) => h('li', { key: r.id }, h('label', null, h('input', { type: 'checkbox', checked: selectedIds.includes(r.id), onChange: () => onToggle?.(r.id) }), r.title + '（' + r.id + '）')))),
    h('select', { 'aria-label': '下载范围', value: scope, onChange: (e) => onScope?.(e.target.value) },
      h('option', { value: 'both' }, '成套（签署件 + 证书）'), h('option', { value: 'signed' }, '仅签署件 PDF'), h('option', { value: 'certificates' }, '仅完成证书 PDF')),
    h('label', null, h('input', { type: 'checkbox', checked: partial, onChange: (e) => onPartial?.(e.target.checked) }), '允许缺证书时导出 PARTIAL 包并附缺项清单'),
    h('button', { type: 'button', disabled: busy || !selectedIds.length, onClick: () => onDownload?.() }, '批量下载 ZIP'),
    missing.length > 0 && h('ul', { role: 'alert', 'data-batch-missing': '1' }, missing.map((m, i) => h('li', { key: i }, `${m.title || m.requestId}：缺失 ${m.missing}`))))
}

export const placeholderEditor = {
  getSignerPos: (signerId, widgets = []) => widgets.filter((w) => w.recipientId === signerId || w.role === signerId),
  handleStop: (widgets = [], key, xPosition, yPosition, pageNumber) => widgets.map((w) => (w.key === key ? { ...w, xPosition, yPosition, ...(pageNumber ? { pageNumber } : {}) } : w)),
  DeleteWidget: (widgets = [], key) => widgets.filter((w) => w.key !== key),
  AddUser: (recipients = [], user) => [...recipients, user],
  UnlinkSigner: (widgets = [], signerId) => widgets.map((w) => (w.recipientId === signerId ? { ...w, recipientId: '' } : w)),
}

export function signatureDialog({ mode = 'draw', penColor = 'blue', onConfirm, onCancel } = {}) {
  const validColor = ['blue', 'red', 'black'].includes(penColor) ? penColor : 'blue'
  return { mode, penColor: validColor, autoSend: false, autoSign: false, confirm: (dataUrl) => onConfirm?.({ mode, penColor: validColor, dataUrl }), cancel: () => onCancel?.({ cancelled: true, autoSend: false }) }
}

export function widgetHistoryBinding({ onUndo, onRedo, modalOpen = false } = {}) {
  return (event) => {
    if (!event || event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || modalOpen) return
    const tag = String(event.target?.tagName || '').toUpperCase()
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || event.target?.isContentEditable) return
    const key = String(event.key || '').toLowerCase()
    if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault?.(); onRedo?.() }
    else if (key === 'z' && !event.shiftKey) { event.preventDefault?.(); onUndo?.() }
  }
}

export const documentReportHandlers = {
  onExtend: (api, id, expiresAt) => api?.('signatures/extend', { id, expiresAt }),
  onRevoke: (api, id) => api?.('signatures/revoke', { id }),
  onRecreate: (api, id) => api?.('signatures/recreate', { id }),
  onArchive: (api, id) => api?.('signatures/archive', { id }),
}

export function SignaturesPage({ request = null, onCopy, onUndo, onRedo, onShowSignatureModal, busy = false, batchProps, notifyProps, reminderProps } = {}) {
  const [penColor, setPenColor] = React.useState('blue'), [captureTab, setCaptureTab] = React.useState('draw')
  const frozen = Boolean(request && request.status && request.status !== 'draft')
  return h('section', { className: 'jd-w53-signatures-page', 'data-p03-w53-signatures-page': '1' },
    h('h2', null, '电子签署 · 16 类控件工作台'),
    frozen && h('p', { role: 'note', 'data-p03-w53-frozen': '1' }, '已提交或已签署，布局与历史栈已锁定。'),
    h('div', { 'data-p03-w53-toolbar': '1', style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onUndo?.() }, '撤销'),
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onRedo?.() }, '重做'),
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onCopy?.() }, '批量复制占位'),
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onShowSignatureModal?.({ mode: captureTab, penColor }) }, '打开签名采集板')),
    h('div', { 'data-p03-w53-capture-tabs': '1', style: { display: 'flex', gap: 6, marginBottom: 8 } },
      [['draw', '手绘'], ['type', '打字'], ['upload', '上传']].map(([t, l]) => h('button', { key: t, type: 'button', 'aria-pressed': captureTab === t, onClick: () => setCaptureTab(t) }, l)),
      [['blue', '蓝笔'], ['red', '红笔'], ['black', '黑笔']].map(([c, l]) => h('button', { key: c, type: 'button', 'aria-pressed': penColor === c, onClick: () => setPenColor(c) }, l))),
    request && h('div', { 'data-p03-w53-counts': '1' }, `签署人 ${(request.activeRecipients || []).length} · 预填控件 ${request.prefillCount || 0} · 签署控件 ${request.signerWidgetCount || 0}`),
    h(BatchSendWizard, batchProps || {}), h(NotificationSettingsPanel, notifyProps || {}), h(ReminderSettingsPanel, reminderProps || {}))
}

export function RequestList({ requests = [], onSelect, onSend, onRevoke, busy = false } = {}) {
  return h('div', { className: 'jd-w08-request-list', 'data-p14-w08-request-list': '1' },
    requests.length === 0 ? h('p', null, '暂无签署请求。') : requests.map((req) => h('div', { key: req.id, 'data-sign-request': req.id, style: { borderBottom: '1px solid var(--ds-border)', padding: '6px 0' } },
      h('strong', null, `${req.title || req.id} · ${req.status} · r${req.revision}`),
      h('span', { style: { marginLeft: 8, fontSize: 12 } }, `参与人 ${(req.participants || []).length} · 字段 ${(req.fields || []).length}`),
      h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
        h('button', { type: 'button', onClick: () => onSelect?.(req) }, '详情'),
        req.status === 'draft' && h('button', { type: 'button', disabled: busy, onClick: () => onSend?.(req.id) }, '发送'),
        req.status !== 'completed' && req.status !== 'revoked' && h('button', { type: 'button', disabled: busy, onClick: () => onRevoke?.(req.id) }, '撤销')))))
}

export function ParticipantEditor({ onAdd, conflict = null, busy = false } = {}) {
  const [email, setEmail] = React.useState(''), [role, setRole] = React.useState('signer'), [sequence, setSequence] = React.useState(1), [required, setRequired] = React.useState(true)
  return h('div', { className: 'jd-w08-participant-editor', 'data-p14-w08-participant-editor': '1', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
    h('input', { value: email, placeholder: '参与人邮箱（服务端规范化）', onChange: (e) => setEmail(e.target.value) }),
    h('select', { value: role, onChange: (e) => setRole(e.target.value) }, ['signer', 'approver', 'viewer', 'prefill'].map((r) => h('option', { key: r, value: r }, r))),
    h('input', { type: 'number', min: 1, value: sequence, style: { width: 56 }, onChange: (e) => setSequence(Number(e.target.value) || 1) }),
    h('label', null, h('input', { type: 'checkbox', checked: required, onChange: (e) => setRequired(e.target.checked) }), '必填'),
    h('button', { type: 'button', disabled: busy || !email.trim(), onClick: () => onAdd?.({ email, role, sequence, required }) }, '添加参与人'),
    conflict && h('span', { role: 'alert', style: { fontSize: 12 } }, `邮箱冲突（${conflict.email_normalized}），请显式选择归并或独立角色`))
}

async function callSigningApi(path, body) {
  const reqFn = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
  if (typeof reqFn !== 'function') throw new Error('runtime_bridge_unavailable')
  const r = await reqFn(SIGN_API_BASE + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const parsed = r?.body ? JSON.parse(r.body) : {}
  if (!r?.ok || parsed?.ok === false) { const e = new Error(parsed?.error || '请求失败'); e.payload = parsed; throw e }
  return parsed
}

export function SigningWorkflowPage() {
  const [items, setItems] = React.useState([]), [selected, setSelected] = React.useState(null), [msg, setMsg] = React.useState(''), [conflict, setConflict] = React.useState(null), [busy, setBusy] = React.useState(false)
  const load = async () => {
    setBusy(true); setMsg('')
    try { const res = await callSigningApi('/sign/requests'); setItems(Array.isArray(res.items) ? res.items : []) }
    catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  React.useEffect(() => { void load() }, [])
  return h('section', { className: 'jd-w08-signing-page', 'data-p14-w08-signing-page': '1', style: { padding: 12 } },
    h('h2', null, '对外签署'), h('button', { type: 'button', disabled: busy, onClick: load }, '刷新请求'),
    h(RequestList, { requests: items, busy, onSelect: setSelected, onSend: (id) => callSigningApi('/sign/send', { request_id: id }).then(load, (e) => setMsg(e.message)), onRevoke: (id) => callSigningApi('/sign/revoke', { request_id: id, reason: 'manual_revoke' }).then(load, (e) => setMsg(e.message)) }),
    selected && h('div', { 'data-p14-w08-detail': selected.id, style: { marginTop: 10 } },
      h('h3', null, `详情 · ${selected.title}（${selected.status}）`),
      h(ParticipantEditor, { busy, conflict, onAdd: (p) => { setConflict(null); callSigningApi('/sign/participants', { request_id: selected.id, ...p }).then(load, (e) => { if (e.payload?.requireExplicitChoice) setConflict(e.payload); setMsg(e.message) }) } }),
      h('p', { style: { fontSize: 12 } }, `已存字段行：${(selected.fields || []).length} 条`),
      h('div', { 'data-p14-w09-security': selected.id, style: { marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--ds-border)', display: 'flex', flexDirection: 'column', gap: 6 } },
        h('div', { style: { fontSize: 12 } }, `有效期：${selected.expiry_at || '未设置'} · 来源 IP：${selected.origin_ip || 'unknown'}`),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          h('button', { type: 'button', disabled: busy, onClick: () => callSigningApi(`/sign/audit?id=${encodeURIComponent(selected.id)}`).then((r) => setMsg(`审计轨迹共 ${(r.events || []).length} 条；通知：${r.decline_notify_status || '无'}`), (e) => setMsg(e.message)) }, '查看审计轨迹'),
          h('button', { type: 'button', disabled: busy, onClick: () => callSigningApi('/sign/extend', { request_id: selected.id, days: 7, reason: 'manual_extend' }).then(load, (e) => setMsg(e.message)) }, '延期 7 天'),
          selected.status === 'declined' && selected.decline_notify_status === 'failed' && h('button', { type: 'button', disabled: busy, onClick: () => callSigningApi('/sign/decline/resend', { request_id: selected.id }).then(load, (e) => setMsg(e.message)) }, '重发拒签通知')),
        (selected.events || []).slice(-6).map((ev, i) => h('div', { key: ev.id || i, style: { fontSize: 11.5 } }, `${ev.created_at} · ${ev.action} · IP: ${ev.ip || 'unknown'}`)),
        selected.status === 'declined' && h('div', { role: 'note', 'data-p14-w09-declined': '1', style: { fontSize: 12 } }, `已拒签：${selected.declined_by || 'unknown'} · 理由：${selected.declined_reason || '无'} · 通知状态：${selected.decline_notify_status || 'failed'}`))),
    msg && h('p', { role: 'status' }, msg))
}

export const VIEW_META = Object.freeze([
  { key: 'awaiting_me', label: '待我签', order: 1 }, { key: 'in_progress', label: '进行中', order: 2 },
  { key: 'completed', label: '已完成', order: 3 }, { key: 'draft', label: '草稿', order: 4 },
  { key: 'rejected', label: '已拒', order: 5 }, { key: 'expired', label: '已过期', order: 6 },
])

export function SignaturesView({ items = [], counts = {}, view = 'awaiting_me', search = '', onView, onSearch, onPage, page = 1, total = 0, busy = false } = {}) {
  return h('section', { className: 'jd-w22-signatures-view', 'data-p12-w22-signatures-view': '1' },
    h('div', { role: 'tablist', style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
      VIEW_META.map((m) => h('button', { key: m.key, type: 'button', role: 'tab', 'aria-selected': view === m.key, disabled: busy, onClick: () => onView?.(m.key) }, `${m.label}（${counts[m.key] ?? 0}）`))),
    h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
      h('input', { 'aria-label': '搜索签署文书', value: search, placeholder: '按标题/文书 ID 搜索', onChange: (e) => onSearch?.(e.target.value) }),
      h('span', { style: { fontSize: 12 } }, `第 ${page} 页 · 共 ${total} 条`)),
    h('table', { className: 'jd-w22-signatures-table' },
      h('thead', null, h('tr', null, ['标题', '状态', '参与人', '期限', '拒签原因', '撤回原因'].map((col) => h('th', { key: col }, col)))),
      h('tbody', null, items.length === 0 ? h('tr', null, h('td', { colSpan: 6 }, '当前视图暂无记录。'))
        : items.map((row) => h('tr', { key: row.id, 'data-sign-view-row': row.id },
          h('td', null, row.title || row.doc_id || row.id), h('td', null, row.status),
          h('td', null, (row.participants || []).map((p) => `${p.participant}(${p.state})`).join('、') || '—'),
          h('td', null, row.deadline || '—'), h('td', null, row.reject_reason || '—'), h('td', null, row.withdraw_reason || '—'))))),
    h('div', { style: { display: 'flex', gap: 6, marginTop: 6 } },
      h('button', { type: 'button', disabled: busy || page <= 1, onClick: () => onPage?.(page - 1) }, '上一页'),
      h('button', { type: 'button', disabled: busy, onClick: () => onPage?.(page + 1) }, '下一页')))
}

export default {
  name: 'juscite-docs-signatures-client', inject: ['slots'],
  BatchSendWizard, NotificationSettingsPanel, ReminderSettingsPanel, routeDraftState, reorderRecipientsImmutable,
  RecipientListPanel, RecipientSignPage, renderSigningPanel, renderTemplateAdminActions, renderInviteMailDialog,
  apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-signing', id: 'docs-signing', scope: 'application', category: 'documents', label: '对外签署', order: 25 }, (props) => h(SigningWorkflowPage, props))
  },
}
