/**
 * P01-W16（A0276 / A0446）：签署准备面板（页面工具栏/重排弹层/待签副本确认）与批量下载 ZIP 入口。
 *
 * 来源：Esign（**AGPL-3.0**，见 upstream/esign-prep/LICENSE.txt，不得标为 MIT）。
 */
import React from 'react'

const h = React.createElement

export function SignaturesPanel(props = {}) {
  const { draft = null, onReorder, onDeletePage, onPrepareCopy, onDownload, busy = false } = props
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

export function BatchDownloadPanel(props = {}) {
  const { requests = [], selectedIds = [], scope = 'both', partial = false, missing = [], onToggle, onScope, onPartial, onDownload, busy = false } = props
  return h('section', { className: 'jd-w16-batch-download', 'data-p01-w16-batch-download': '1' },
    h('h3', null, '批量下载签署件 / 证书 ZIP'),
    h('ul', null, requests.map((r) => h('li', { key: r.id },
      h('label', null,
        h('input', { type: 'checkbox', checked: selectedIds.includes(r.id), onChange: () => onToggle?.(r.id) }),
        r.title + '（' + r.id + '）')))),
    h('select', { 'aria-label': '下载范围', value: scope, onChange: (e) => onScope?.(e.target.value) },
      h('option', { value: 'both' }, '成套（签署件 + 证书）'),
      h('option', { value: 'signed' }, '仅签署件 PDF'),
      h('option', { value: 'certificates' }, '仅完成证书 PDF')),
    h('label', null,
      h('input', { type: 'checkbox', checked: partial, onChange: (e) => onPartial?.(e.target.checked) }),
      '允许缺证书时导出 PARTIAL 包并附缺项清单'),
    h('button', { type: 'button', disabled: busy || !selectedIds.length, onClick: () => onDownload?.() }, '批量下载 ZIP'),
    missing.length > 0 && h('ul', { role: 'alert', 'data-batch-missing': '1' },
      missing.map((m, i) => h('li', { key: i }, `${m.title || m.requestId}：缺失 ${m.missing}`))))
}

/* ── P03-W53（A0218/A0219/A0220/A0272/A0274/A0295/A0296）：签署页面与五组导出 ── */

export const placeholderEditor = {
  getSignerPos(signerId, widgets = []) {
    return widgets.filter((w) => w.recipientId === signerId || w.role === signerId)
  },
  handleStop(widgets = [], key, xPosition, yPosition, pageNumber) {
    return widgets.map((w) => w.key === key ? { ...w, xPosition, yPosition, ...(pageNumber ? { pageNumber } : {}) } : w)
  },
  DeleteWidget(widgets = [], key) {
    return widgets.filter((w) => w.key !== key)
  },
  AddUser(recipients = [], user) {
    return [...recipients, user]
  },
  UnlinkSigner(widgets = [], signerId) {
    return widgets.map((w) => w.recipientId === signerId ? { ...w, recipientId: '' } : w)
  },
}

export function signatureDialog({ mode = 'draw', penColor = 'blue', onConfirm, onCancel } = {}) {
  const validColor = ['blue', 'red', 'black'].includes(penColor) ? penColor : 'blue'
  return {
    mode,
    penColor: validColor,
    autoSend: false,
    autoSign: false,
    confirm: (dataUrl) => onConfirm?.({ mode, penColor: validColor, dataUrl }),
    cancel: () => onCancel?.({ cancelled: true, autoSend: false }),
  }
}

export function widgetHistoryBinding({ onUndo, onRedo, modalOpen = false } = {}) {
  return (event) => {
    if (!event || event.defaultPrevented || event.isComposing || event.altKey) return
    if (!(event.ctrlKey || event.metaKey) || modalOpen) return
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

export function SignaturesPage(props = {}) {
  const { request = null, onCopy, onUndo, onRedo, onShowSignatureModal, busy = false } = props
  const [penColor, setPenColor] = React.useState('blue')
  const [captureTab, setCaptureTab] = React.useState('draw')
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
      ['draw', 'type', 'upload'].map((tab) => h('button', { key: tab, type: 'button', 'aria-pressed': captureTab === tab, onClick: () => setCaptureTab(tab) },
        tab === 'draw' ? '手绘' : tab === 'type' ? '打字' : '上传')),
      ['blue', 'red', 'black'].map((c) => h('button', { key: c, type: 'button', 'aria-pressed': penColor === c, onClick: () => setPenColor(c) },
        c === 'blue' ? '蓝笔' : c === 'red' ? '红笔' : '黑笔'))),
    request && h('div', { 'data-p03-w53-counts': '1' },
      `签署人 ${(request.activeRecipients || []).length} · 预填控件 ${request.prefillCount || 0} · 签署控件 ${request.signerWidgetCount || 0}`),
    h(BatchSendWizard, props.batchProps || {}),
    h(NotificationSettingsPanel, props.notifyProps || {}),
    h(ReminderSettingsPanel, props.reminderProps || {}))
}

/* ── P14-W08（A0280 / A0221 / A0362）：对外签署请求列表、参与人编辑与 docs-signing 入口 ── */

export function RequestList(props = {}) {
  const { requests = [], onSelect, onSend, onRevoke, busy = false } = props
  return h('div', { className: 'jd-w08-request-list', 'data-p14-w08-request-list': '1' },
    requests.length === 0
      ? h('p', null, '暂无签署请求。')
      : requests.map((req) => h('div', { key: req.id, 'data-sign-request': req.id, style: { borderBottom: '1px solid var(--ds-border)', padding: '6px 0' } },
        h('strong', null, `${req.title || req.id} · ${req.status} · r${req.revision}`),
        h('span', { style: { marginLeft: 8, fontSize: 12 } }, `参与人 ${(req.participants || []).length} · 字段 ${(req.fields || []).length}`),
        h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
          h('button', { type: 'button', onClick: () => onSelect?.(req) }, '详情'),
          req.status === 'draft' && h('button', { type: 'button', disabled: busy, onClick: () => onSend?.(req.id) }, '发送'),
          req.status !== 'completed' && req.status !== 'revoked' && h('button', { type: 'button', disabled: busy, onClick: () => onRevoke?.(req.id) }, '撤销')))))
}

export function ParticipantEditor(props = {}) {
  const { onAdd, conflict = null, busy = false } = props
  const [email, setEmail] = React.useState('')
  const [role, setRole] = React.useState('signer')
  const [sequence, setSequence] = React.useState(1)
  const [required, setRequired] = React.useState(true)
  return h('div', { className: 'jd-w08-participant-editor', 'data-p14-w08-participant-editor': '1', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
    h('input', { value: email, placeholder: '参与人邮箱（服务端规范化）', onChange: (e) => setEmail(e.target.value) }),
    h('select', { value: role, onChange: (e) => setRole(e.target.value) },
      ['signer', 'approver', 'viewer', 'prefill'].map((r) => h('option', { key: r, value: r }, r))),
    h('input', { type: 'number', min: 1, value: sequence, style: { width: 56 }, onChange: (e) => setSequence(Number(e.target.value) || 1) }),
    h('label', null, h('input', { type: 'checkbox', checked: required, onChange: (e) => setRequired(e.target.checked) }), '必填'),
    h('button', { type: 'button', disabled: busy || !email.trim(), onClick: () => onAdd?.({ email, role, sequence, required }) }, '添加参与人'),
    conflict && h('span', { role: 'alert', style: { fontSize: 12 } }, `邮箱冲突（${conflict.email_normalized}），请显式选择归并或独立角色`))
}

export function SigningWorkflowPage() {
  const [items, setItems] = React.useState([])
  const [selected, setSelected] = React.useState(null)
  const [msg, setMsg] = React.useState('')
  const [conflict, setConflict] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const call = async (path, body) => {
    const reqFn = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
    if (typeof reqFn !== 'function') throw new Error('runtime_bridge_unavailable')
    const r = await reqFn('/v1/dsh/plugin-api/api/juscite-docs' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const parsed = r?.body ? JSON.parse(r.body) : {}
    if (!r?.ok || parsed?.ok === false) {
      const e = new Error(parsed?.error || '请求失败')
      e.payload = parsed
      throw e
    }
    return parsed
  }
  const load = async () => {
    setBusy(true); setMsg('')
    try {
      const res = await call('/sign/requests')
      setItems(Array.isArray(res.items) ? res.items : [])
    } catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  React.useEffect(() => { void load() }, [])
  return h('section', { className: 'jd-w08-signing-page', 'data-p14-w08-signing-page': '1', style: { padding: 12 } },
    h('h2', null, '对外签署'),
    h('button', { type: 'button', disabled: busy, onClick: load }, '刷新请求'),
    h(RequestList, {
      requests: items, busy, onSelect: setSelected,
      onSend: (id) => call('/sign/send', { request_id: id }).then(load, (e) => setMsg(e.message)),
      onRevoke: (id) => call('/sign/revoke', { request_id: id, reason: 'manual_revoke' }).then(load, (e) => setMsg(e.message)),
    }),
    selected && h('div', { 'data-p14-w08-detail': selected.id, style: { marginTop: 10 } },
      h('h3', null, `详情 · ${selected.title}（${selected.status}）`),
      h(ParticipantEditor, {
        busy, conflict,
        onAdd: (p) => {
          setConflict(null)
          call('/sign/participants', { request_id: selected.id, ...p }).then(
            () => load(),
            (e) => { if (e.payload?.requireExplicitChoice) setConflict(e.payload); setMsg(e.message) },
          )
        },
      }),
      h('p', { style: { fontSize: 12 } }, `已存字段行：${(selected.fields || []).length} 条`),
      h('div', { 'data-p14-w09-security': selected.id, style: { marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--ds-border)', display: 'flex', flexDirection: 'column', gap: 6 } },
        h('div', { style: { fontSize: 12 } }, `有效期：${selected.expiry_at || '未设置'} · 来源 IP：${selected.origin_ip || 'unknown'}`),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          h('button', { type: 'button', disabled: busy, onClick: () => call(`/sign/audit?id=${encodeURIComponent(selected.id)}`).then((r) => setMsg(`审计轨迹共 ${(r.events || []).length} 条；通知：${r.decline_notify_status || '无'}`), (e) => setMsg(e.message)) }, '查看审计轨迹'),
          h('button', { type: 'button', disabled: busy, onClick: () => call('/sign/extend', { request_id: selected.id, days: 7, reason: 'manual_extend' }).then(() => load(), (e) => setMsg(e.message)) }, '延期 7 天'),
          selected.status === 'declined' && selected.decline_notify_status === 'failed' && h('button', { type: 'button', disabled: busy, onClick: () => call('/sign/decline/resend', { request_id: selected.id }).then(() => load(), (e) => setMsg(e.message)) }, '重发拒签通知')),
        (selected.events || []).slice(-6).map((ev, i) => h('div', { key: ev.id || i, style: { fontSize: 11.5 } }, `${ev.created_at} · ${ev.action} · IP: ${ev.ip || 'unknown'}`)),
        selected.status === 'declined' && h('div', { role: 'note', 'data-p14-w09-declined': '1', style: { fontSize: 12 } }, `已拒签：${selected.declined_by || 'unknown'} · 理由：${selected.declined_reason || '无'} · 通知状态：${selected.decline_notify_status || 'failed'}`))),
    msg && h('p', { role: 'status' }, msg))
}

/* ── P12-W22（A0443）：签署六分类视图组件（esign menuJson 语义，AGPL-3.0） ── */
export const VIEW_META = Object.freeze([
  { key: 'awaiting_me', label: '待我签', order: 1 },
  { key: 'in_progress', label: '进行中', order: 2 },
  { key: 'completed', label: '已完成', order: 3 },
  { key: 'draft', label: '草稿', order: 4 },
  { key: 'rejected', label: '已拒', order: 5 },
  { key: 'expired', label: '已过期', order: 6 },
])

export function SignaturesView(props = {}) {
  const { items = [], counts = {}, view = 'awaiting_me', search = '', onView, onSearch, onPage, page = 1, total = 0, busy = false } = props
  return h('section', { className: 'jd-w22-signatures-view', 'data-p12-w22-signatures-view': '1' },
    h('div', { role: 'tablist', style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
      VIEW_META.map((m) => h('button', { key: m.key, type: 'button', role: 'tab', 'aria-selected': view === m.key, disabled: busy, onClick: () => onView?.(m.key) },
        `${m.label}（${counts[m.key] ?? 0}）`))),
    h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
      h('input', { 'aria-label': '搜索签署文书', value: search, placeholder: '按标题/文书 ID 搜索', onChange: (e) => onSearch?.(e.target.value) }),
      h('span', { style: { fontSize: 12 } }, `第 ${page} 页 · 共 ${total} 条`)),
    h('table', { className: 'jd-w22-signatures-table' },
      h('thead', null, h('tr', null,
        ['标题', '状态', '参与人', '期限', '拒签原因', '撤回原因'].map((col) => h('th', { key: col }, col)))),
      h('tbody', null, items.length === 0
        ? h('tr', null, h('td', { colSpan: 6 }, '当前视图暂无记录。'))
        : items.map((row) => h('tr', { key: row.id, 'data-sign-view-row': row.id },
          h('td', null, row.title || row.doc_id || row.id),
          h('td', null, row.status),
          h('td', null, (row.participants || []).map((p) => `${p.participant}(${p.state})`).join('、') || '—'),
          h('td', null, row.deadline || '—'),
          h('td', null, row.reject_reason || '—'),
          h('td', null, row.withdraw_reason || '—'))))),
    h('div', { style: { display: 'flex', gap: 6, marginTop: 6 } },
      h('button', { type: 'button', disabled: busy || page <= 1, onClick: () => onPage?.(page - 1) }, '上一页'),
      h('button', { type: 'button', disabled: busy, onClick: () => onPage?.(page + 1) }, '下一页')))
}

/* ── P14-W12（A0503 / C032 / A0277 / A0444）：批量发起向导、通知设置区与催签设置面板 ── */

export function BatchSendWizard(props = {}) {
  const { batch = null, previewOnly = true, onPreview, onConfirm, onRetryFailed, onExportCsv, busy = false } = props
  const rows = Array.isArray(batch?.rows) ? batch.rows : []
  return h('section', { className: 'jd-p14-w12-batch', 'data-p14-w12-batch': '1' },
    h('h3', null, '批量签署发起向导'),
    h('div', null,
      h('button', { type: 'button', disabled: busy, onClick: () => onPreview?.() }, '预览映射（零外发）'),
      h('button', { type: 'button', disabled: busy || previewOnly, onClick: () => onConfirm?.() }, '确认整批发起'),
      rows.some((r) => r.status === 'failed') && h('button', { type: 'button', disabled: busy, onClick: () => onRetryFailed?.(batch?.batch_id) }, '仅重试明确失败行'),
      rows.length > 0 && h('button', { type: 'button', onClick: () => onExportCsv?.(batch?.batch_id) }, '导出完整失败清单 CSV')),
    batch && h('p', null, `总计 ${batch.total ?? rows.length} · 成功 ${batch.created_count ?? 0} · 失败 ${batch.failed_count ?? 0} · 待核(unknown) ${batch.unknown_count ?? 0}`))
}

export function NotificationSettingsPanel(props = {}) {
  const { notifyOnSignatures = true, cc = '', bcc = '', replyTo = '', onToggle, onSave } = props
  return h('section', { className: 'jd-p14-w12-notify', 'data-p14-w12-notify': '1' },
    h('h3', null, '签署事件通知设置（经 cases 邮件通道）'),
    h('label', null,
      h('input', { type: 'checkbox', checked: notifyOnSignatures, onChange: (e) => onToggle?.(e.target.checked) }),
      '逐签通知开关（完成信幂等仅发一次）'),
    h('p', null, `CC: ${cc || '—'} · BCC: ${bcc || '—'} · Reply-To: ${replyTo || '—'}`),
    h('button', { type: 'button', onClick: () => onSave?.() }, '保存通知范围预览'))
}

export function ReminderSettingsPanel(props = {}) {
  const { reminder = null, onSave } = props
  const stateLabel = !reminder?.senderConfigured
    ? '未配置发件人（未运行）'
    : reminder.lastResult === 'unknown'
      ? '待核（SMTP 断开未推进下次时间）'
      : reminder.enabled ? '已启用' : '已暂停'
  return h('section', { className: 'jd-p14-w12-reminder', 'data-p14-w12-reminder': '1', 'data-reminder-state': reminder?.runningState || 'unconfigured_no_sender' },
    h('h3', null, '自动催签提醒（上限 15 次）'),
    h('p', null, `状态：${stateLabel} · 间隔 ${reminder?.intervalDays ?? 1} 天 · 已发 ${reminder?.sentCount ?? 0}/${reminder?.maxReminders ?? 15}`),
    h('button', { type: 'button', onClick: () => onSave?.() }, '保存催签规则'))
}

/* ── P14-W11（A0216 / A0271 / A0275）：草稿六分支路由、签署人不可变排序列表与收件人在线签署页 ──
 * 来源：Esign（**AGPL-3.0**，全文见 ../upstream/esign-prep/LICENSE.txt，不得改标为 MIT）
 * 原路径：
 *   - apps/Esign/src/components/pdf/DraftDocument.jsx:50-86（handleDraftDoc）
 *   - apps/Esign/src/components/pdf/RecipientList.jsx:39-86 & SignerListComponent.jsx
 *   - apps/Esign/src/pages/PlaceHolderSign.jsx
 */

/** A0216：六分支草稿状态路由（明确终态优先于布尔组合，绝不无限 loading）。 */
export function routeDraftState(state = {}) {
  if (!state || typeof state !== 'object') {
    return { view: 'unknown-diagnostic', status: 'unknown', canSubmit: false, canPlace: false, diagnostic: '缺少签署请求状态' }
  }
  const status = String(state.status || '').toLowerCase()
  if (state.deleted || status === 'deleted') {
    return { view: 'unknown-diagnostic', status: 'deleted', canSubmit: false, canPlace: false, diagnostic: '签署请求已删除，不可操作' }
  }
  if (state.revoked || status === 'revoked') {
    return { view: 'unknown-diagnostic', status: 'revoked', canSubmit: false, canPlace: false, diagnostic: '签署链接已撤销，读写全部失效' }
  }
  if (state.expired || status === 'expired') {
    return { view: 'unknown-diagnostic', status: 'expired', canSubmit: false, canPlace: false, diagnostic: '签署链接已过期，不可提交' }
  }
  if (state.isCompleted || state.IsCompleted || status === 'completed') {
    // completed 的 self 也不得再落可编辑放置
    return { view: 'recipient-completed', status: 'completed', canSubmit: false, canPlace: false, diagnostic: '' }
  }
  if (state.isDeclined || state.IsDeclined || status === 'declined') {
    return { view: 'recipient-declined', status: 'declined', canSubmit: false, canPlace: false, diagnostic: '' }
  }
  const signers = Array.isArray(state.signers ?? state.Signers ?? state.participants)
    ? (state.signers ?? state.Signers ?? state.participants)
    : []
  const placeholders = Array.isArray(state.placeholders ?? state.Placeholders ?? state.fields)
    ? (state.placeholders ?? state.Placeholders ?? state.fields)
    : []
  const isSelf = Boolean(state.isSignYourself || state.IsSignyourself || state.selfSign)
  if ((status === 'draft' || !status) && isSelf) {
    return { view: 'self-edit', status: 'draft', canSubmit: true, canPlace: true, diagnostic: '' }
  }
  if (status === 'sent' || status === 'in_progress' || Boolean(state.signedUrl || state.SignedUrl)) {
    return { view: 'recipient-sign', status: status || 'sent', canSubmit: true, canPlace: false, diagnostic: '' }
  }
  if (status === 'draft' && (signers.length > 0 || placeholders.length > 0)) {
    return { view: 'assign', status: 'draft', canSubmit: false, canPlace: true, diagnostic: '' }
  }
  return { view: 'unknown-diagnostic', status: status || 'unknown', canSubmit: false, canPlace: false, diagnostic: '空签署人/占位或未知状态组合，请检查请求配置' }
}

/** A0275：修复 Esign RecipientList.jsx:76 原地 sort 缺陷，返回新数组并保持 prefill 独立。 */
export function reorderRecipientsImmutable(signers = [], signerPos = [], fromIndex, toIndex) {
  const prefill = signers.filter((s) => String(s?.role || s?.Role || '').toLowerCase() === 'prefill')
  const active = signers.filter((s) => String(s?.role || s?.Role || '').toLowerCase() !== 'prefill')
  if (fromIndex < 0 || fromIndex >= active.length || toIndex < 0 || toIndex >= active.length || fromIndex === toIndex) {
    return { signers: [...prefill, ...active], signerPos: [...signerPos], order: active.map((s) => s.id ?? s.Id) }
  }
  const nextActive = [...active]
  const [moved] = nextActive.splice(fromIndex, 1)
  nextActive.splice(toIndex, 0, moved)
  const reindexed = nextActive.map((s, idx) => ({ ...s, sequence: idx + 1 }))
  const orderMap = new Map(reindexed.map((s, idx) => [s.id ?? s.Id, idx]))
  const nextPos = [...signerPos].sort((a, b) => {
    const ia = orderMap.has(a?.id ?? a?.Id) ? orderMap.get(a?.id ?? a?.Id) : 9999
    const ib = orderMap.has(b?.id ?? b?.Id) ? orderMap.get(b?.id ?? b?.Id) : 9999
    return ia - ib
  })
  return {
    signers: [...prefill.map((p) => ({ ...p, sequence: 0 })), ...reindexed],
    signerPos: nextPos,
    order: reindexed.map((s) => s.id ?? s.Id),
  }
}

export function RecipientListPanel({
  signers = [],
  signerPos = [],
  status = 'draft',
  onReorder,
  onRemove,
  onRoleChange,
} = {}) {
  const frozen = Boolean(status && status !== 'draft')
  const prefill = signers.filter((s) => String(s?.role || '').toLowerCase() === 'prefill')
  const active = signers.filter((s) => String(s?.role || '').toLowerCase() !== 'prefill')
  return h('section', { className: 'jd-p14-w11-recipients', 'data-p14-w11-recipients': '1', 'data-frozen': String(frozen) },
    h('h3', null, '签署人 / 角色列表'),
    frozen && h('p', { role: 'note', 'data-p14-w11-reorder-locked': '1' }, '已发送请求不可直接改顺序，请创建新版本草稿。'),
    prefill.length > 0 && h('div', { 'data-prefill-independent': '1' },
      prefill.map((p) => h('span', { key: p.id, style: { marginRight: 8 } }, `预填：${p.display_name || p.email}`))),
    h('ul', null, active.map((s, idx) => h('li', { key: s.id, 'data-recipient-id': s.id, 'data-sequence': String(s.sequence ?? idx + 1) },
      h('span', null, `${idx + 1}. ${s.display_name || s.email}（${s.email_normalized || s.email}）`),
      h('select', { 'aria-label': '角色', value: s.role || 'signer', disabled: frozen, onChange: (e) => onRoleChange?.(s.id, e.target.value) },
        ['signer', 'approver', 'viewer'].map((r) => h('option', { key: r, value: r }, r))),
      h('button', { type: 'button', disabled: frozen || idx === 0, onClick: () => onReorder?.(reorderRecipientsImmutable(signers, signerPos, idx, idx - 1)) }, '上移'),
      h('button', { type: 'button', disabled: frozen || idx === active.length - 1, onClick: () => onReorder?.(reorderRecipientsImmutable(signers, signerPos, idx, idx + 1)) }, '下移'),
      h('button', { type: 'button', disabled: frozen, onClick: () => onRemove?.(s.id) }, '移除')))))
}

export function RecipientSignPage({
  viewData = null,
  draftValues = {},
  conflict = null,
  onChangeValue,
  onSubmit,
} = {}) {
  const routed = routeDraftState(viewData?.request || {})
  const fields = Array.isArray(viewData?.fields) ? viewData.fields : []
  const canSubmit = Boolean(routed.canSubmit && viewData?.canSubmit !== false && !viewData?.readOnly)
  if (routed.view === 'unknown-diagnostic') {
    return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': 'unknown-diagnostic' },
      h('h2', null, '签署链接不可用'),
      h('p', { role: 'alert' }, routed.diagnostic || '未知状态'))
  }
  if (routed.view === 'recipient-completed') {
    return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': 'recipient-completed' },
      h('h2', null, '已完成签署（只读结果视图）'),
      h('p', null, `结果哈希：${viewData?.request?.result_hash || '待生成'}`))
  }
  if (routed.view === 'recipient-declined') {
    return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': 'recipient-declined' },
      h('h2', null, '该签署请求已被拒签终止'))
  }
  return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': routed.view },
    h('h2', null, `待签署：${viewData?.request?.title || ''}`),
    h('p', { role: 'note' }, '仅显示本人可见字段；画布控件未挂接时以字段行表降级显示。'),
    conflict && h('div', { role: 'alert', 'data-p14-w11-cas-conflict': '1' },
      `并发冲突（已保留您填写的草稿内容，当前最新版本 r${conflict.currentRevision}），请确认后合并提交。`),
    h('ul', null, fields.map((f) => h('li', { key: f.id, 'data-field-id': f.id, 'data-field-page': String(f.page) },
      h('label', null, `第 ${f.page} 页 · ${f.type}（${f.id}）`),
      h('input', {
        value: draftValues[f.id] ?? f.value ?? '',
        disabled: !canSubmit,
        onChange: (e) => onChangeValue?.(f.id, e.target.value),
      })))),
    canSubmit && h('button', {
      type: 'button',
      'data-p14-w11-submit': '1',
      onClick: () => onSubmit?.({
        requestRevision: conflict?.currentRevision ?? viewData?.request?.row_revision,
        baseArtifactId: viewData?.request?.source_artifact_id,
        values: draftValues,
      }),
    }, conflict ? '基于最新结果合并提交' : '确认签署并提交'))
}

export default {
  name: 'juscite-docs-signatures-client',
  inject: ['slots'],
  BatchSendWizard,
  NotificationSettingsPanel,
  ReminderSettingsPanel,
  routeDraftState,
  reorderRecipientsImmutable,
  RecipientListPanel,
  RecipientSignPage,
  renderSigningPanel,
  renderTemplateAdminActions,
  renderInviteMailDialog,
  apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-signing', id: 'docs-signing', scope: 'application', category: 'documents', label: '对外签署', order: 25 }, props => h(SigningWorkflowPage, props))
  },
}

/* ── P02-W53（A0278 / A0502 / A0505）：签署模板面板、9 操作管理菜单与邀请邮件对话框（Esign AGPL-3.0） ── */

export function renderSigningPanel({ template = null, onInstantiate, onSave } = {}) {
  const roles = Array.isArray(template?.roles) ? template.roles : []
  return h('section', { className: 'jd-p02-w53-signing-panel', 'data-p02-w53-signing-panel': '1' },
    h('h3', null, `签署模板配置：${template?.name || '新建模板'}`),
    h('p', null, `版本 v${template?.version ?? 1} · 角色数 ${roles.length} · 顺序签 ${template?.send_in_order ? '是' : '否'} · OTP ${template?.otp_enabled ? '开' : '关'}`),
    h('button', { type: 'button', onClick: () => onSave?.(template) }, '保存为签署模板'),
    h('button', { type: 'button', onClick: () => onInstantiate?.(template) }, '实例化新签署请求'))
}

export function renderTemplateAdminActions({ template = null, isOwner = false, onAction } = {}) {
  const actions = isOwner
    ? [
      ['use', '使用发起'], ['duplicate', '复制'], ['rename', '改名'], ['edit', '编辑'],
      ['archive', '归档'], ['share', '分享'], ['revoke_share', '撤销分享'],
      ['resend', '重发指定人'], ['bulksend', '批量发送'],
    ]
    : [['use', '使用发起'], ['duplicate', '复制为私有']]
  return h('div', { className: 'jd-p02-w53-admin-actions', 'data-p02-w53-admin-actions': isOwner ? 'owner' : 'member', role: 'group' },
    actions.map(([code, label]) => h('button', { key: code, type: 'button', 'data-action': code, onClick: () => onAction?.(code, template) }, label)))
}

export function renderInviteMailDialog({
  senderAddress = '',
  verified = false,
  mode = 'default',
  subject = '',
  body = '',
  onRequestOtp,
  onVerifyOtp,
  onSend,
} = {}) {
  return h('div', { className: 'jd-p02-w53-invite-dialog', 'data-p02-w53-invite-dialog': '1', 'data-verified': String(Boolean(verified)), role: 'dialog', 'aria-label': '发送邀请邮件' },
    h('h4', null, `邀请邮件（${mode === 'custom' ? '自定义' : '默认预览'}）`),
    h('p', null, `发件地址：${senderAddress || '未填写'} · 状态：${verified ? '已预验证' : '未验证（服务端拦截发送）'}`),
    !verified && h('div', { 'data-p02-w53-verify-prompt': '1' },
      h('button', { type: 'button', onClick: () => onRequestOtp?.(senderAddress) }, '发送验证码'),
      h('button', { type: 'button', onClick: () => onVerifyOtp?.(senderAddress) }, '确认验证')),
    h('div', null, h('strong', null, subject || '默认签署邀请主题')),
    h('div', null, body || '默认签署邀请正文'),
    h('button', { type: 'button', disabled: !verified, onClick: () => onSend?.() }, '发送邀请'))
}

/* ── P10-W58（A0217）：个人默认签名资产面板（Esign Managesign.jsx AGPL-3.0） ── */
export function DefaultSignatureProfilePanel({ profile = null, onSave, onClear, busy = false } = {}) {
  const enabled = Array.isArray(profile?.enabledTypes) ? profile.enabledTypes : ['draw']
  const hasNonDefault = enabled.some((t) => t !== 'default')
  return h('section', { className: 'jd-p10-w58-sig-profile', 'data-p10-w58-sig-profile': '1' },
    h('h3', null, '默认签名资产（手绘 / 缩写 / 印章）'),
    h('p', { role: 'note' }, '默认资产仅作手动选用，不构成自动签署授权；PFX 私钥仍由密钥链保管。'),
    h('div', { 'data-p10-w58-assets': '1', style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
      h('div', null, `签名图：${profile?.signatureImage ? '已设置' : '未设置'}`,
        h('button', { type: 'button', disabled: busy, onClick: () => onClear?.(['signatureImage']) }, '清除')),
      h('div', null, `缩写：${profile?.initials ? '已设置' : '未设置'}`,
        h('button', { type: 'button', disabled: busy, onClick: () => onClear?.(['initials']) }, '清除缩写')),
      h('div', null, `印章：${profile?.stamp ? '已设置' : '未设置'}`,
        h('button', { type: 'button', disabled: busy, onClick: () => onClear?.(['stamp']) }, '清除印章'))),
    !hasNonDefault && h('p', { role: 'alert' }, '请至少启用一种非 default 签名类型（draw/type/upload）。'),
    h('button', { type: 'button', disabled: busy || !hasNonDefault, onClick: () => onSave?.(profile) }, '保存默认签名'))
}
