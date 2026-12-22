/**
 * P03-W12（A0099 / A0215 / A0273 / A0393 / A0507）：
 * PDF 批注/表单查看器挂载桥（包装 doc-bridge office-pdf vendor 资源，AGPL-3.0 / Apache-2.0）、
 * 自签面板、PKCS#7/CMS 验签面板（含「未比对」状态，绝不伪造全绿章）。
 *
 * 边界（DOCS-ONLYOFFICE-PRESERVE-01）：
 * DOCX 仍由 OnlyOffice 主编辑；本查看器遇到 DOCX 明确显示只读提示「完整编辑请用文书页」。
 */
import React from 'react'

const h = React.createElement
export const DOCX_READONLY_HINT = '完整编辑请用文书页'
export const VENDOR_BASE = './vendor/doc-bridge-pdf'
const API_PREFIX = '/v1/dsh/plugin-api/api/juscite-docs/'

function defaultRequest(path, method = 'GET', body) {
  const fn = (typeof window !== 'undefined' && (window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest))
  if (!fn) return Promise.reject(new Error('runtimeRequest 不可用'))
  return fn(API_PREFIX + path, method, body === undefined ? undefined : JSON.stringify(body))
    .then((res) => JSON.parse(res.body))
}

export function isDocxTarget({ fileName = '', mimeType = '' } = {}) {
  const name = String(fileName || '').toLowerCase()
  const mime = String(mimeType || '').toLowerCase()
  return name.endsWith('.docx') || name.endsWith('.doc') || mime.includes('wordprocessingml') || mime === 'application/msword'
}

export function mountPdf({
  element = null,
  bytes = null,
  mode = 'annotate',
  fileName = 'document.pdf',
  mimeType = 'application/pdf',
  encrypted = false,
  skipped = [],
  onSave,
  onExport,
  createWorker,
} = {}) {
  if (isDocxTarget({ fileName, mimeType })) {
    return {
      ok: false,
      mode: 'readonly',
      readonly: true,
      code: 'viewer_readonly_docx',
      hint: DOCX_READONLY_HINT,
      editorBase: VENDOR_BASE,
    }
  }
  if (encrypted) {
    return {
      ok: false,
      mode: 'readonly',
      code: 'pdf_encrypted',
      error: '加密 PDF 不可保存，已阻止假成功写入',
      editorBase: VENDOR_BASE,
    }
  }
  const assets = {
    base: VENDOR_BASE,
    editorCss: `${VENDOR_BASE}/editor/editor.css`,
    overridesCss: `${VENDOR_BASE}/pdf-overrides.css`,
    worker: `${VENDOR_BASE}/editor/pdf-worker.js`,
    pdfiumWasm: `${VENDOR_BASE}/editor/runtime/pdfium.wasm`,
    hbSubsetWasm: `${VENDOR_BASE}/editor/runtime/hb-subset.wasm`,
    cjkFont: `${VENDOR_BASE}/editor/runtime/NotoSansCJKsc-Regular-subset.otf`,
  }
  const worker = typeof createWorker === 'function' ? createWorker(assets.worker) : null
  const handle = {
    ok: true,
    mode,
    fileName,
    byteLength: bytes ? (bytes.byteLength ?? bytes.length ?? 0) : 0,
    assets,
    worker,
    skipped: Array.isArray(skipped) ? skipped : [],
    elementAttached: Boolean(element),
    save: async (payload = {}) => {
      if (encrypted) return { ok: false, code: 'pdf_encrypted', error: '加密 PDF 禁止保存' }
      if (typeof onSave === 'function') return onSave({ ...payload, fileName, mimeType: 'application/pdf' })
      return defaultRequest('signing/annotations/save', 'POST', { ...payload, fileName })
    },
    exportCopy: async (payload = {}) => {
      if (typeof onExport === 'function') return onExport({ ...payload, copyOnly: true, overwriteOriginal: false })
      return { ok: true, copyOnly: true, overwriteOriginal: false, fileName }
    },
    dispose: () => {
      try { worker?.terminate?.() } catch { /* idempotent */ }
    },
  }
  return handle
}

export function verifyPanel(props = {}) {
  const { result = null, onVerify, busy = false } = props
  const hashLabel = !result
    ? '未核验'
    : result.hashComparison === 'match'
      ? '库内哈希一致'
      : result.hashComparison === 'mismatch'
        ? '库内哈希不一致'
        : '未比对（不得视为全绿通过）'
  const showGreen = Boolean(result && result.allGreen === true && result.hashComparison === 'match')
  return h('section', { className: 'jd-w12-verify-panel', 'data-p03-w12-verify': '1', 'data-all-green': showGreen ? '1' : '0' },
    h('h3', null, 'PDF 签署核验（PKCS#7 / CMS）'),
    h('button', { type: 'button', disabled: busy, onClick: () => onVerify?.() }, '核验 PDF 签名'),
    result && h('div', null,
      h('p', { 'data-hash-comparison': result.hashComparison || 'not_compared' }, `哈希状态：${hashLabel}`),
      h('p', { 'data-sig-count': String(result.signatureCount || 0) }, `签名字段数：${result.signatureCount || 0}`),
      result.modifiedAfterSign && h('p', { role: 'alert', 'data-modified-after-sign': '1' }, '警告：签名后存在未签尾字节修改'),
      (result.signatures || []).map((sig, i) => h('div', { key: i, 'data-sig-status': sig.status, 'data-chain-status': sig.chainStatus || 'UNKNOWN' },
        h('strong', null, `${sig.name} · ${sig.status}`),
        h('span', null, ` · 数学验签：${sig.mathValid ? '通过' : '失败'} · 证书链：${sig.chainStatus || 'UNKNOWN'} · 覆盖字节：${sig.coveredBytes ?? '-'} / ${sig.totalBytes ?? '-'}`)))))
}

export function selfSignPanel(props = {}) {
  const { widgets = [], status = 'draft', missingField = '', onUpload, onAddWidget, onConfirm, onDownload, busy = false } = props
  const canDownload = status === 'completed'
  return h('section', { className: 'jd-w12-self-sign-panel', 'data-p03-w12-self-sign': '1', 'data-status': status },
    h('h3', null, '自签（上传 → 放置控件 → 立即完成）'),
    h('div', null,
      h('button', { type: 'button', disabled: busy, onClick: () => onUpload?.() }, '上传 PDF'),
      h('button', { type: 'button', disabled: busy, onClick: () => onAddWidget?.('signature') }, '添加签名框'),
      h('button', { type: 'button', disabled: busy, onClick: () => onAddWidget?.('date') }, '添加日期框'),
      h('button', { type: 'button', disabled: busy, onClick: () => onConfirm?.() }, '确认签署并完成'),
      canDownload && h('button', { type: 'button', onClick: () => onDownload?.() }, '下载已完成 PDF')),
    missingField && h('p', { role: 'alert', 'data-missing-field': missingField }, `必填项未填写：${missingField}（已阻止完成）`),
    h('p', null, `当前控件数：${widgets.length} · 无需其他收件人`))
}

export function PdfViewerPage(props = {}) {
  const { fileName = '', mode = 'annotate', verifyResult = null, skipped = [], onVerify, onSelfSign } = props
  const isDocx = isDocxTarget({ fileName })
  return h('main', { className: 'jd-w12-pdf-page', 'data-p03-w12-pdf-page': '1' },
    h('header', null, h('h2', null, 'PDF 批注与签署核验')),
    isDocx && h('p', { role: 'alert', 'data-docx-readonly-hint': '1' }, DOCX_READONLY_HINT),
    !isDocx && h('p', { 'data-vendor-base': VENDOR_BASE, 'data-mode': mode }, `编辑器资产：${VENDOR_BASE}`),
    skipped.length > 0 && h('ul', { role: 'alert', 'data-skipped-edits': '1' },
      skipped.map((s, i) => h('li', { key: i }, `未应用：${typeof s === 'string' ? s : s.field}`))),
    verifyPanel({ result: verifyResult, onVerify }),
    selfSignPanel({ onConfirm: onSelfSign }))
}

export function registerPdfPage(ctx) {
  if (!ctx?.slots?.register) return
  ctx.slots.register(
    {
      name: 'sidebar.pages',
      key: 'docs-pdf',
      id: 'docs-pdf',
      scope: 'application',
      keepAlive: true,
      category: 'documents',
      label: 'PDF 批注与签署',
      order: 26,
    },
    (props) => h(PdfViewerPage, props),
  )
}
