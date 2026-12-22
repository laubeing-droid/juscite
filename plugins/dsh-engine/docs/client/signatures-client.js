/**
 * P01-W16（A0276 / A0446）：签署准备面板（页面工具栏/重排弹层/待签副本确认）与批量下载 ZIP 入口。
 *
 * 来源：esign（**AGPL-3.0**，见 upstream/esign/LICENSE.txt，不得标为 MIT）。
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
  const { request = null, onCopy, onUndo, onRedo, onesignatureModal, busy = false } = props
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
      h('button', { type: 'button', disabled: busy || frozen, onClick: () => onesignatureModal?.({ mode: captureTab, penColor }) }, '打开签名采集板')),
    h('div', { 'data-p03-w53-capture-tabs': '1', style: { display: 'flex', gap: 6, marginBottom: 8 } },
      ['draw', 'type', 'upload'].map((tab) => h('button', { key: tab, type: 'button', 'aria-pressed': captureTab === tab, onClick: () => setCaptureTab(tab) },
        tab === 'draw' ? '手绘' : tab === 'type' ? '打字' : '上传')),
      ['blue', 'red', 'black'].map((c) => h('button', { key: c, type: 'button', 'aria-pressed': penColor === c, onClick: () => setPenColor(c) },
        c === 'blue' ? '蓝笔' : c === 'red' ? '红笔' : '黑笔'))),
    request && h('div', { 'data-p03-w53-counts': '1' },
      `签署人 ${(request.activeRecipients || []).length} · 预填控件 ${request.prefillCount || 0} · 签署控件 ${request.signerWidgetCount || 0}`))
}
