/**
 * P14-W11 / P14-W12 / P02-W53 / P10-W58：签署路由、收件人排序/在线签署、批量向导与模板管理面板（Esign AGPL-3.0）。
 */
import React from 'react'

const h = React.createElement

export function BatchSendWizard({ batch = null, previewOnly = true, onPreview, onConfirm, onRetryFailed, onExportCsv, busy = false } = {}) {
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

export function NotificationSettingsPanel({ notifyOnSignatures = true, cc = '', bcc = '', replyTo = '', onToggle, onSave } = {}) {
  return h('section', { className: 'jd-p14-w12-notify', 'data-p14-w12-notify': '1' },
    h('h3', null, '签署事件通知设置（经 cases 邮件通道）'),
    h('label', null, h('input', { type: 'checkbox', checked: notifyOnSignatures, onChange: (e) => onToggle?.(e.target.checked) }), '逐签通知开关（完成信幂等仅发一次）'),
    h('p', null, `CC: ${cc || '—'} · BCC: ${bcc || '—'} · Reply-To: ${replyTo || '—'}`),
    h('button', { type: 'button', onClick: () => onSave?.() }, '保存通知范围预览'))
}

export function ReminderSettingsPanel({ reminder = null, onSave } = {}) {
  const stateLabel = !reminder?.senderConfigured ? '未配置发件人（未运行）'
    : reminder.lastResult === 'unknown' ? '待核（SMTP 断开未推进下次时间）'
    : reminder.enabled ? '已启用' : '已暂停'
  return h('section', { className: 'jd-p14-w12-reminder', 'data-p14-w12-reminder': '1', 'data-reminder-state': reminder?.runningState || 'unconfigured_no_sender' },
    h('h3', null, '自动催签提醒（上限 15 次）'),
    h('p', null, `状态：${stateLabel} · 间隔 ${reminder?.intervalDays ?? 1} 天 · 已发 ${reminder?.sentCount ?? 0}/${reminder?.maxReminders ?? 15}`),
    h('button', { type: 'button', onClick: () => onSave?.() }, '保存催签规则'))
}

/** A0216：六分支草稿状态路由（明确终态优先于布尔组合，绝不无限 loading）。 */
export function routeDraftState(state = {}) {
  if (!state || typeof state !== 'object') return { view: 'unknown-diagnostic', status: 'unknown', canSubmit: false, canPlace: false, diagnostic: '缺少签署请求状态' }
  const status = String(state.status || '').toLowerCase()
  if (state.deleted || status === 'deleted') return { view: 'unknown-diagnostic', status: 'deleted', canSubmit: false, canPlace: false, diagnostic: '签署请求已删除，不可操作' }
  if (state.revoked || status === 'revoked') return { view: 'unknown-diagnostic', status: 'revoked', canSubmit: false, canPlace: false, diagnostic: '签署链接已撤销，读写全部失效' }
  if (state.expired || status === 'expired') return { view: 'unknown-diagnostic', status: 'expired', canSubmit: false, canPlace: false, diagnostic: '签署链接已过期，不可提交' }
  if (state.isCompleted || state.IsCompleted || status === 'completed') return { view: 'recipient-completed', status: 'completed', canSubmit: false, canPlace: false, diagnostic: '' }
  if (state.isDeclined || state.IsDeclined || status === 'declined') return { view: 'recipient-declined', status: 'declined', canSubmit: false, canPlace: false, diagnostic: '' }
  const signers = Array.isArray(state.signers ?? state.Signers ?? state.participants) ? (state.signers ?? state.Signers ?? state.participants) : []
  const placeholders = Array.isArray(state.placeholders ?? state.Placeholders ?? state.fields) ? (state.placeholders ?? state.Placeholders ?? state.fields) : []
  if ((status === 'draft' || !status) && Boolean(state.isSignYourself || state.IsSignyourself || state.selfSign)) return { view: 'self-edit', status: 'draft', canSubmit: true, canPlace: true, diagnostic: '' }
  if (status === 'sent' || status === 'in_progress' || Boolean(state.signedUrl || state.SignedUrl)) return { view: 'recipient-sign', status: status || 'sent', canSubmit: true, canPlace: false, diagnostic: '' }
  if (status === 'draft' && (signers.length > 0 || placeholders.length > 0)) return { view: 'assign', status: 'draft', canSubmit: false, canPlace: true, diagnostic: '' }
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
  const nextPos = [...signerPos].sort((a, b) => (orderMap.has(a?.id ?? a?.Id) ? orderMap.get(a?.id ?? a?.Id) : 9999) - (orderMap.has(b?.id ?? b?.Id) ? orderMap.get(b?.id ?? b?.Id) : 9999))
  return { signers: [...prefill.map((p) => ({ ...p, sequence: 0 })), ...reindexed], signerPos: nextPos, order: reindexed.map((s) => s.id ?? s.Id) }
}

export function RecipientListPanel({ signers = [], signerPos = [], status = 'draft', onReorder, onRemove, onRoleChange } = {}) {
  const frozen = Boolean(status && status !== 'draft')
  const prefill = signers.filter((s) => String(s?.role || '').toLowerCase() === 'prefill')
  const active = signers.filter((s) => String(s?.role || '').toLowerCase() !== 'prefill')
  return h('section', { className: 'jd-p14-w11-recipients', 'data-p14-w11-recipients': '1', 'data-frozen': String(frozen) },
    h('h3', null, '签署人 / 角色列表'),
    frozen && h('p', { role: 'note', 'data-p14-w11-reorder-locked': '1' }, '已发送请求不可直接改顺序，请创建新版本草稿。'),
    prefill.length > 0 && h('div', { 'data-prefill-independent': '1' }, prefill.map((p) => h('span', { key: p.id, style: { marginRight: 8 } }, `预填：${p.display_name || p.email}`))),
    h('ul', null, active.map((s, idx) => h('li', { key: s.id, 'data-recipient-id': s.id, 'data-sequence': String(s.sequence ?? idx + 1) },
      h('span', null, `${idx + 1}. ${s.display_name || s.email}（${s.email_normalized || s.email}）`),
      h('select', { 'aria-label': '角色', value: s.role || 'signer', disabled: frozen, onChange: (e) => onRoleChange?.(s.id, e.target.value) }, ['signer', 'approver', 'viewer'].map((r) => h('option', { key: r, value: r }, r))),
      h('button', { type: 'button', disabled: frozen || idx === 0, onClick: () => onReorder?.(reorderRecipientsImmutable(signers, signerPos, idx, idx - 1)) }, '上移'),
      h('button', { type: 'button', disabled: frozen || idx === active.length - 1, onClick: () => onReorder?.(reorderRecipientsImmutable(signers, signerPos, idx, idx + 1)) }, '下移'),
      h('button', { type: 'button', disabled: frozen, onClick: () => onRemove?.(s.id) }, '移除')))))
}

export function RecipientSignPage({ viewData = null, draftValues = {}, conflict = null, onChangeValue, onSubmit } = {}) {
  const routed = routeDraftState(viewData?.request || {}), fields = Array.isArray(viewData?.fields) ? viewData.fields : []
  const canSubmit = Boolean(routed.canSubmit && viewData?.canSubmit !== false && !viewData?.readOnly)
  if (routed.view === 'unknown-diagnostic') return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': 'unknown-diagnostic' }, h('h2', null, '签署链接不可用'), h('p', { role: 'alert' }, routed.diagnostic || '未知状态'))
  if (routed.view === 'recipient-completed') return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': 'recipient-completed' }, h('h2', null, '已完成签署（只读结果视图）'), h('p', null, `结果哈希：${viewData?.request?.result_hash || '待生成'}`))
  if (routed.view === 'recipient-declined') return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': 'recipient-declined' }, h('h2', null, '该签署请求已被拒签终止'))
  return h('section', { className: 'jd-p14-w11-recipient-sign', 'data-p14-w11-view': routed.view },
    h('h2', null, `待签署：${viewData?.request?.title || ''}`),
    h('p', { role: 'note' }, '仅显示本人可见字段；画布控件未挂接时以字段行表降级显示。'),
    conflict && h('div', { role: 'alert', 'data-p14-w11-cas-conflict': '1' }, `并发冲突（已保留您填写的草稿内容，当前最新版本 r${conflict.currentRevision}），请确认后合并提交。`),
    h('ul', null, fields.map((f) => h('li', { key: f.id, 'data-field-id': f.id, 'data-field-page': String(f.page) },
      h('label', null, `第 ${f.page} 页 · ${f.type}（${f.id}）`),
      h('input', { value: draftValues[f.id] ?? f.value ?? '', disabled: !canSubmit, onChange: (e) => onChangeValue?.(f.id, e.target.value) })))),
    canSubmit && h('button', { type: 'button', 'data-p14-w11-submit': '1', onClick: () => onSubmit?.({ requestRevision: conflict?.currentRevision ?? viewData?.request?.row_revision, baseArtifactId: viewData?.request?.source_artifact_id, values: draftValues }) }, conflict ? '基于最新结果合并提交' : '确认签署并提交'))
}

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
    ? [['use', '使用发起'], ['duplicate', '复制'], ['rename', '改名'], ['edit', '编辑'], ['archive', '归档'], ['share', '分享'], ['revoke_share', '撤销分享'], ['resend', '重发指定人'], ['bulksend', '批量发送']]
    : [['use', '使用发起'], ['duplicate', '复制为私有']]
  return h('div', { className: 'jd-p02-w53-admin-actions', 'data-p02-w53-admin-actions': isOwner ? 'owner' : 'member', role: 'group' },
    actions.map(([code, label]) => h('button', { key: code, type: 'button', 'data-action': code, onClick: () => onAction?.(code, template) }, label)))
}

export function renderInviteMailDialog({ senderAddress = '', verified = false, mode = 'default', subject = '', body = '', onRequestOtp, onVerifyOtp, onSend } = {}) {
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

export function DefaultSignatureProfilePanel({ profile = null, onSave, onClear, busy = false } = {}) {
  const enabled = Array.isArray(profile?.enabledTypes) ? profile.enabledTypes : ['draw']
  const hasNonDefault = enabled.some((t) => t !== 'default')
  return h('section', { className: 'jd-p10-w58-sig-profile', 'data-p10-w58-sig-profile': '1' },
    h('h3', null, '默认签名资产（手绘 / 缩写 / 印章）'),
    h('p', { role: 'note' }, '默认资产仅作手动选用，不构成自动签署授权；PFX 私钥仍由密钥链保管。'),
    h('div', { 'data-p10-w58-assets': '1', style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
      [['签名图', 'signatureImage', '清除'], ['缩写', 'initials', '清除缩写'], ['印章', 'stamp', '清除印章']].map(([label, key, btn]) =>
        h('div', { key }, `${label}：${profile?.[key] ? '已设置' : '未设置'}`, h('button', { type: 'button', disabled: busy, onClick: () => onClear?.([key]) }, btn)))),
    !hasNonDefault && h('p', { role: 'alert' }, '请至少启用一种非 default 签名类型（draw/type/upload）。'),
    h('button', { type: 'button', disabled: busy || !hasNonDefault, onClick: () => onSave?.(profile) }, '保存默认签名'))
}
