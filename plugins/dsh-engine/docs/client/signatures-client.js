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
