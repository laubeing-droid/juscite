/**
 * P01-W16（A0276 / A0446）：Esign PDF 页操作控件映射与批量下载组包纯函数。
 *
 * 来源：esign/apps/Esign/src/constant/Utils.js（handleRemoveWidgets/deletePdfPage/reorderPdfPages）
 *      与 PageReorderModal.jsx。
 * 许可：**AGPL-3.0**（见同目录 LICENSE.txt，不得标为 MIT）。
 * 改法：纯函数无 React/Parse 依赖；修正 PageReorderModal 反复开合累积错位问题；错误显式上抛不吞异常。
 */

/** 校验并规范化 1-based 页面排列（无重复、无越界）。 */
export function normalizePageOrder(totalPages, order) {
  const n = Number(totalPages)
  if (!Number.isInteger(n) || n < 1) throw new Error('invalid_total_pages')
  if (!Array.isArray(order) || order.length !== n) {
    throw new Error(`page_order_length_mismatch: expected ${n}`)
  }
  const seen = new Set()
  const normalized = []
  for (const raw of order) {
    const p = Number(raw)
    if (!Number.isInteger(p) || p < 1 || p > n || seen.has(p)) {
      throw new Error(`invalid_page_order_entry: ${raw}`)
    }
    seen.add(p)
    normalized.push(p)
  }
  return normalized
}

/**
 * 按新页序同步重映射所有角色的控件 pageNumber。
 * 例：order = [3, 1, 2] 表示原第 3 页变为新第 1 页，原第 1 页变为新第 2 页，原第 2 页变为新第 3 页。
 */
export function reorderWidgets(signerPos = [], totalPages, order) {
  const perm = normalizePageOrder(totalPages, order)
  const oldToNew = new Map()
  for (let newIdx = 0; newIdx < perm.length; newIdx += 1) {
    oldToNew.set(perm[newIdx], newIdx + 1)
  }
  const mapList = (list = []) => list.map((w) => {
    const nextPage = oldToNew.get(Number(w?.pageNumber))
    return nextPage ? { ...w, pageNumber: nextPage } : { ...w }
  })
  return (Array.isArray(signerPos) ? signerPos : []).map((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) {
      return { ...entry, placeHolder: mapList(entry.placeHolder) }
    }
    const nextPage = oldToNew.get(Number(entry?.pageNumber))
    return nextPage ? { ...entry, pageNumber: nextPage } : { ...entry }
  })
}

/**
 * 删除指定页并移除该页控件、将后续页控件 pageNumber 减 1（保留 Esign handleRemoveWidgets 语义）。
 */
export function removeWidgetsForDeletedPage(signerPos = [], pageNumber) {
  const delPage = Number(pageNumber)
  if (!Number.isInteger(delPage) || delPage < 1) throw new Error('invalid_delete_page')
  const filterAndShift = (list = []) => list
    .filter((w) => Number(w?.pageNumber) !== delPage)
    .map((w) => {
      const p = Number(w?.pageNumber)
      return p > delPage ? { ...w, pageNumber: p - 1 } : { ...w }
    })
  return (Array.isArray(signerPos) ? signerPos : []).map((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) {
      return { ...entry, placeHolder: filterAndShift(entry.placeHolder) }
    }
    return entry
  }).filter((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) return true
    return Number(entry?.pageNumber) !== delPage
  }).map((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) return entry
    const p = Number(entry?.pageNumber)
    return p > delPage ? { ...entry, pageNumber: p - 1 } : { ...entry }
  })
}

/**
 * 重入安全的 PageReorderModal 状态机：
 * 每次打开始终从当前已提交的 pageMap 快照初始化，关闭/取消不残留未保存变更，
 * 避免反复开合弹层产生累积错位。
 */
export function computeReorderModalState(committedPageMap = []) {
  const snapshot = [...committedPageMap]
  return {
    initialOrder: [...snapshot],
    workingOrder: [...snapshot],
    move(index, dir) {
      const swap = index + dir
      if (swap < 0 || swap >= this.workingOrder.length) return this.workingOrder
      const next = [...this.workingOrder]
      ;[next[index], next[swap]] = [next[swap], next[index]]
      this.workingOrder = next
      return this.workingOrder
    },
    cancel() {
      this.workingOrder = [...this.initialOrder]
      return [...this.initialOrder]
    },
    commit() {
      const perm = this.workingOrder.map((pageId) => this.initialOrder.indexOf(pageId) + 1)
      return { nextPageMap: [...this.workingOrder], permutation: perm }
    },
  }
}

/** 仅允许未发送草稿（draft）执行页面修改；已发/已签状态必须冻结拒绝。 */
export function assertDraftEditable(status) {
  const s = String(status || 'draft')
  if (s !== 'draft') {
    throw Object.assign(new Error(`请求状态为 ${s}，已冻结，禁止修改页面或控件`), {
      docsStatus: 409,
      code: 'draft_frozen',
    })
  }
}

function safeSegment(raw) {
  const cleaned = String(raw ?? 'document').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  return cleaned.slice(0, 80) || 'document'
}

/**
 * 批量下载 ZIP 组包规划（A0446）：
 * - scope = 'signed' | 'certificates' | 'both'
 * - 每个请求独立目录 `<stableId>_<safeTitle>/`，同名文书永不覆盖
 * - scope='both' 且任一请求缺证书：默认 partial=false 整体失败并返回 code:'certificates_missing'
 */
export function buildBatchZipPlan(requests = [], { scope = 'both', partial = false } = {}) {
  const mode = ['signed', 'certificates', 'both'].includes(scope) ? scope : 'both'
  const entries = []
  const missing = []
  const manifestItems = []

  for (const req of requests) {
    const dir = `${safeSegment(req.id)}_${safeSegment(req.title)}`
    const rec = {
      requestId: req.id,
      documentId: req.document_id ?? req.documentId ?? '',
      revision: req.document_revision ?? req.revision ?? 1,
      title: req.title,
      dir,
      signed: null,
      certificate: null,
      missing: [],
    }
    if (mode === 'signed' || mode === 'both') {
      if (req.signedExists) {
        const arc = `${dir}/${safeSegment(req.title)}_signed.pdf`
        entries.push({ name: arc, sourcePath: req.signed_pdf_path, kind: 'signed', requestId: req.id })
        rec.signed = arc
      } else {
        rec.missing.push('signed_pdf')
        missing.push({ requestId: req.id, title: req.title, missing: 'signed_pdf' })
      }
    }
    if (mode === 'certificates' || mode === 'both') {
      if (req.certExists) {
        const arc = `${dir}/${safeSegment(req.title)}_certificate.pdf`
        entries.push({ name: arc, sourcePath: req.certificate_pdf_path, kind: 'certificate', requestId: req.id })
        rec.certificate = arc
      } else {
        rec.missing.push('certificate_pdf')
        missing.push({ requestId: req.id, title: req.title, missing: 'certificate_pdf' })
      }
    }
    manifestItems.push(rec)
  }

  const hasMissingCert = missing.some((m) => m.missing === 'certificate_pdf')
  if (missing.length > 0 && !partial) {
    return {
      ok: false,
      code: hasMissingCert ? 'certificates_missing' : 'signed_artifacts_missing',
      status: 409,
      scope: mode,
      missing,
      items: manifestItems,
    }
  }
  return {
    ok: true,
    status: missing.length > 0 ? 'PARTIAL' : 'complete',
    scope: mode,
    entries,
    missing,
    manifest: {
      version: 1,
      status: missing.length > 0 ? 'PARTIAL' : 'complete',
      scope: mode,
      partial: Boolean(partial),
      generatedAt: new Date().toISOString(),
      items: manifestItems,
      missing,
    },
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * P03-W53（A0218/A0219/A0220/A0272/A0274/A0295/A0296）：
 * Esign 16 类签署控件族、校验、prefill、5 模式批量复制、撤销/重做纯 reducer 与坐标/盖章引擎。
 * 来源：esign（**AGPL-3.0**，见同目录 LICENSE.txt，不得标为 MIT）
 *   - apps/Esign/src/constant/Utils.js（16 widgets / default factory / copy / CropBox+rotate）
 *   - apps/Esign/src/hook/useWidgetHistory.js（pure diff undo/redo reducer）
 *   - apps/Esign/src/components/pdf/WidgetHistoryControls.jsx（keyboard/focus guard）
 *   - apps/Esign/src/components/pdf/PlaceholderCopy.jsx（5 copy modes + A0219 3 fixes）
 *   - apps/EsignServer/Utils.js + utils/workflowUtils.js（prefill whitelist & completion）
 * ═══════════════════════════════════════════════════════════════════════════ */

import { randomUUID } from 'node:crypto'

export const OPEN_SIGN_WIDGETS = [
  'signature',
  'stamp',
  'initials',
  'text input',
  'name',
  'job title',
  'company',
  'email',
  'date',
  'text',
  'cells',
  'checkbox',
  'dropdown',
  'radio button',
  'image',
  'draw',
]

export const WIDGET_TYPE_SET = new Set(OPEN_SIGN_WIDGETS)
export const PREFILL_DOC_WIDGET_TYPES = ['date', 'textbox', 'text input', 'checkbox', 'radio button', 'image']
export const PREFILL_TEMPLATE_WIDGET_TYPES = [...PREFILL_DOC_WIDGET_TYPES, 'dropdown']
export const PREFILL_WIDGET_SET = new Set(PREFILL_TEMPLATE_WIDGET_TYPES)
export const IMAGE_WIDGET_TYPES = new Set(['signature', 'stamp', 'initials', 'image', 'draw'])
export const PEN_COLORS = ['blue', 'red', 'black']
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function makeWidgetKey(prefix = 'w') {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

/** Esign 默认控件工厂（16 类各带合理宽高与选项；支持 self-sign 与多签署人）。 */
export function addWidgetOptions(type, overrides = {}) {
  const widgetType = String(type || '').trim()
  if (!WIDGET_TYPE_SET.has(widgetType)) {
    throw new Error(`unsupported_widget_type: ${widgetType}`)
  }
  const baseWidth = widgetType === 'checkbox' || widgetType === 'radio button' ? 24
    : widgetType === 'initials' ? 88
      : widgetType === 'stamp' ? 110
        : widgetType === 'cells' ? 180
          : 150
  const baseHeight = widgetType === 'checkbox' || widgetType === 'radio button' ? 24
    : widgetType === 'signature' ? 56
      : widgetType === 'stamp' ? 110
        : widgetType === 'image' || widgetType === 'draw' ? 72
          : 28
  const defaultOpts = {
    name: `${widgetType}-${makeWidgetKey('n').slice(-6)}`,
    status: widgetType === 'text' ? 'optional' : 'required',
    readOnly: false,
    defaultValue: widgetType === 'checkbox' ? [] : '',
    response: undefined,
    hint: widgetType,
    fontSize: 12,
    fontColor: 'black',
    ...(widgetType === 'date' ? { validation: { type: 'date', format: 'YYYY-MM-DD' } } : {}),
    ...(widgetType === 'email' ? { validation: { type: 'email' } } : {}),
    ...(widgetType === 'dropdown' || widgetType === 'checkbox' || widgetType === 'radio button'
      ? { values: ['选项A', '选项B'] }
      : {}),
    ...(widgetType === 'cells' ? { cellCount: 6 } : {}),
  }
  return {
    key: overrides.key || makeWidgetKey('w'),
    type: widgetType,
    isMobile: false,
    pageNumber: Number(overrides.pageNumber || 1),
    xPosition: Number(overrides.xPosition ?? 72),
    yPosition: Number(overrides.yPosition ?? 72),
    Width: Number(overrides.Width ?? overrides.width ?? baseWidth),
    Height: Number(overrides.Height ?? overrides.height ?? baseHeight),
    zIndex: Number(overrides.zIndex ?? 1),
    role: overrides.role || 'signer',
    ...(overrides.recipientId !== undefined ? { recipientId: String(overrides.recipientId ?? '') } : {}),
    options: {
      ...defaultOpts,
      ...(overrides.options || {}),
    },
  }
}

export function addWidgetSelfsignOptions(type, overrides = {}) {
  return addWidgetOptions(type, { ...overrides, role: 'self' })
}

/**
 * 校验日期字符串真实存在（YYYY-MM-DD / DD-MM-YYYY / MM/DD/YYYY / DD.MM.YYYY 等）。
 */
export function isValidWidgetDate(raw, format = 'YYYY-MM-DD') {
  const s = String(raw ?? '').trim()
  if (!s) return false
  let y, m, d
  const fmt = String(format || 'YYYY-MM-DD').toUpperCase()
  let match
  if (fmt === 'DD-MM-YYYY' || fmt === 'DD/MM/YYYY' || fmt === 'DD.MM.YYYY') {
    match = /^(\d{2})[-/.](\d{2})[-/.](\d{4})$/.exec(s)
    if (!match) return false
    ;[d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])]
  } else if (fmt === 'MM/DD/YYYY' || fmt === 'MM-DD-YYYY') {
    match = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(s)
    if (!match) return false
    ;[m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])]
  } else {
    match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
    if (!match) return false
    ;[y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  }
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** 判断值是否视作“空”（重要：0 与 false 是合法非空值！）。 */
export function isEmptyWidgetValue(value) {
  if (value === 0 || value === false) return false
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

/** 检测图片 data URL / base64 魔数合法性（仅 PNG/JPEG；拒绝坏头/伪装文本/过短内容）。 */
export function validateSignatureImageData(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, error: 'invalid_image_empty' }
  const s = raw.trim()
  let b64 = s
  let declaredMime = ''
  const dataUrl = /^data:([^;,]+);base64,(.*)$/is.exec(s)
  if (dataUrl) {
    declaredMime = dataUrl[1].toLowerCase()
    b64 = dataUrl[2].replace(/\s+/g, '')
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(declaredMime)) {
      return { ok: false, error: `unsupported_image_mime:${declaredMime}` }
    }
  }
  let buf
  try {
    buf = Buffer.from(b64, 'base64')
  } catch {
    return { ok: false, error: 'invalid_image_base64' }
  }
  if (!buf || buf.length < 16) return { ok: false, error: 'invalid_image_too_short' }
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  if (!isPng && !isJpeg) return { ok: false, error: 'invalid_image_magic' }
  return { ok: true, mime: isPng ? 'image/png' : 'image/jpeg', bytes: buf }
}

/**
 * 16 类控件值校验（客户端与服务端同一真源，A0295 / A0220）：
 * - 拒绝只读篡改（readOnly && value !== defaultValue）
 * - 必填校验保留 0 与 false 为合法非空值；空数组/空串/null 视为空
 * - 校验 email、日期格式、自定义 regex pattern、minLength/maxLength、checkbox maxSelections、图片魔数
 */
export function validateWidgetValue(widget, value, { explicitClear = false } = {}) {
  const fieldKey = widget?.key || widget?.fieldKey || 'unknown'
  const type = String(widget?.type || '')
  const opts = widget?.options || {}
  if (!WIDGET_TYPE_SET.has(type)) {
    return { ok: false, fieldKey, code: 'unsupported_widget_type', message: `不支持的控件类型：${type}` }
  }
  const hasDefault = Object.prototype.hasOwnProperty.call(opts, 'defaultValue') && opts.defaultValue !== undefined
  const effectiveDefault = hasDefault ? opts.defaultValue : ''
  const finalValue = explicitClear ? (type === 'checkbox' ? [] : '') : value

  // 只读字段禁止篡改
  if (opts.readOnly === true && value !== undefined) {
    const same = JSON.stringify(finalValue) === JSON.stringify(effectiveDefault)
    if (!same) {
      return { ok: false, fieldKey, code: 'readonly_field_tampered', message: `只读字段 ${fieldKey} 不允许修改` }
    }
  }

  const required = opts.status === 'required' || widget?.required === true
  if (isEmptyWidgetValue(finalValue)) {
    if (required) {
      return { ok: false, fieldKey, page: Number(widget?.pageNumber || 1), code: 'required_field_empty', message: `必填字段 ${fieldKey} 不能为空` }
    }
    return { ok: true, fieldKey, value: finalValue }
  }

  // 0 / false 布尔与数字合法值直通
  if (finalValue === 0 || finalValue === false) {
    return { ok: true, fieldKey, value: finalValue }
  }

  if (type === 'email' && !EMAIL_RE.test(String(finalValue).trim())) {
    return { ok: false, fieldKey, code: 'invalid_email', message: `字段 ${fieldKey} 邮箱格式无效` }
  }
  if (type === 'date') {
    const fmt = opts.validation?.format || opts.format || 'YYYY-MM-DD'
    if (!isValidWidgetDate(finalValue, fmt)) {
      return { ok: false, fieldKey, code: 'invalid_date', message: `字段 ${fieldKey} 日期无效（期望格式 ${fmt}）` }
    }
  }
  if (IMAGE_WIDGET_TYPES.has(type)) {
    const check = validateSignatureImageData(String(finalValue))
    if (!check.ok) {
      return { ok: false, fieldKey, code: 'invalid_image', message: `字段 ${fieldKey} 签名/图片无效：${check.error}` }
    }
  }
  if (type === 'checkbox') {
    if (!Array.isArray(finalValue)) {
      return { ok: false, fieldKey, code: 'invalid_checkbox_value', message: `字段 ${fieldKey} 多选值须为数组` }
    }
    const maxSel = Number(opts.maxSelections ?? opts.validation?.max ?? 0)
    const minSel = Number(opts.minSelections ?? opts.validation?.min ?? 0)
    if (maxSel > 0 && finalValue.length > maxSel) {
      return { ok: false, fieldKey, code: 'checkbox_max_exceeded', message: `字段 ${fieldKey} 选择数量超出上限 ${maxSel}` }
    }
    if (minSel > 0 && finalValue.length < minSel) {
      return { ok: false, fieldKey, code: 'checkbox_min_not_met', message: `字段 ${fieldKey} 选择数量低于下限 ${minSel}` }
    }
  }
  if (type === 'cells' && opts.cellCount && String(finalValue).length > Number(opts.cellCount)) {
    return { ok: false, fieldKey, code: 'cells_overflow', message: `字段 ${fieldKey} 超出格子上限 ${opts.cellCount}` }
  }
  if (type === 'dropdown' && Array.isArray(opts.values) && opts.values.length && !opts.values.includes(finalValue)) {
    return { ok: false, fieldKey, code: 'invalid_dropdown_option', message: `字段 ${fieldKey} 不在可选列表内` }
  }
  if (type === 'radio button' && Array.isArray(opts.values) && opts.values.length && finalValue !== false && finalValue !== 0 && !opts.values.includes(finalValue)) {
    return { ok: false, fieldKey, code: 'invalid_radio_option', message: `字段 ${fieldKey} 不在单选列表内` }
  }
  if (typeof finalValue === 'string') {
    const minLen = Number(opts.validation?.minLength ?? opts.minLength ?? 0)
    const maxLen = Number(opts.validation?.maxLength ?? opts.maxLength ?? 0)
    if (minLen > 0 && finalValue.length < minLen) {
      return { ok: false, fieldKey, code: 'min_length_violation', message: `字段 ${fieldKey} 长度不足 ${minLen}` }
    }
    if (maxLen > 0 && finalValue.length > maxLen) {
      return { ok: false, fieldKey, code: 'max_length_violation', message: `字段 ${fieldKey} 长度超过 ${maxLen}` }
    }
    const pattern = opts.validation?.pattern || opts.pattern || ''
    if (pattern) {
      let re
      try {
        re = new RegExp(pattern)
      } catch {
        return { ok: false, fieldKey, code: 'invalid_pattern_def', message: `字段 ${fieldKey} 正则规则无效` }
      }
      if (!re.test(finalValue)) {
        return { ok: false, fieldKey, code: 'pattern_mismatch', message: `字段 ${fieldKey} 不符合格式要求` }
      }
    }
  }
  return { ok: true, fieldKey, value: finalValue }
}

/** 兼容 Esign handleCheckResponse：批量校验全部控件值并返回首错或全部错误列表。 */
export function handleCheckResponse(widgets = [], responses = {}) {
  const errors = []
  const values = {}
  for (const w of widgets) {
    const hasResp = Object.prototype.hasOwnProperty.call(responses, w.key)
    const raw = hasResp ? responses[w.key] : (w.options?.response !== undefined ? w.options.response : w.options?.defaultValue)
    const res = validateWidgetValue(w, raw)
    if (!res.ok) errors.push(res)
    else values[w.key] = res.value
  }
  return { ok: errors.length === 0, errors, values }
}

/* ── A0220 prefill 与完成数判定（沿 EsignServer workflowUtils.js 语义，补显式 viewer/approver 策略） ── */

export function isParticipantBasic(placeholder) {
  return String(placeholder?.Role || placeholder?.role || '').toLowerCase() !== 'prefill'
}

export function isCompletionRelevant(placeholder, { includeViewer = false, includeApprover = true } = {}) {
  if (!isParticipantBasic(placeholder)) return false
  const role = String(placeholder?.Role || placeholder?.role || 'signer').toLowerCase()
  if (role === 'viewer') return includeViewer === true
  if (role === 'approver' || role === 'approved') return includeApprover !== false
  return true
}

export function filterOutPrefillRecipients(recipients = []) {
  return (Array.isArray(recipients) ? recipients : []).filter((r) => String(r?.Role || r?.role || '').toLowerCase() !== 'prefill')
}

export function findPendingPriorSigner(placeholders = [], idx = 0, auditTrail = []) {
  for (let i = 0; i < idx; i += 1) {
    const ph = placeholders[i]
    if (!isCompletionRelevant(ph)) continue
    const sid = ph?.signerObjId || ph?.id || ph?.recipientId
    if (!sid) continue
    const done = auditTrail.some((a) => (a?.userId === sid || a?.recipientId === sid) && ['Signed', 'Approved'].includes(a?.activity))
    if (!done) return sid
  }
  return null
}

export function participantCompletion(recipients = [], responsesByRecipient = {}, policy = {}) {
  const relevant = recipients.filter((r) => isCompletionRelevant(r, policy))
  const prefillCount = recipients.filter((r) => !isParticipantBasic(r)).length
  const completed = relevant.filter((r) => {
    const entry = responsesByRecipient[r.id || r.signerObjId]
    if (!entry) return false
    const role = String(r.Role || r.role || 'signer').toLowerCase()
    if (role === 'approver') return entry.approved === true || entry.completed === true
    if (role === 'viewer') return entry.viewed === true || entry.completed === true
    return entry.completed === true || entry.signed === true
  })
  return {
    totalRecipients: recipients.length,
    prefillCount,
    requiredCount: relevant.length,
    completedCount: completed.length,
    allComplete: relevant.length > 0 && completed.length === relevant.length,
  }
}

export function embedPrefilllWidgets(widgets = [], prefillValues = {}) {
  const errors = []
  const applied = []
  for (const w of widgets) {
    const isPrefill = String(w.role || w.Role || '').toLowerCase() === 'prefill'
    if (!isPrefill) continue
    if (!PREFILL_WIDGET_SET.has(String(w.type || ''))) {
      errors.push({ fieldKey: w.key, code: 'prefill_type_not_allowed', message: `预填不支持控件类型：${w.type}` })
      continue
    }
    const val = Object.prototype.hasOwnProperty.call(prefillValues, w.key) ? prefillValues[w.key] : w.options?.response ?? w.options?.defaultValue
    const check = validateWidgetValue(w, val)
    if (!check.ok) {
      errors.push(check)
      continue
    }
    applied.push({ ...w, options: { ...(w.options || {}), response: check.value } })
  }
  return { ok: errors.length === 0, errors, widgets: applied }
}

/* ── A0219 PlaceholderCopy 五模式与三处修正 ── */

export function getCopyPlaceholderPosition({
  type,
  sourcePageNumber,
  targetPageNumber,
  totalPages,
  sourceWidget,
  existingPos = [],
  pdfOriginalWH = [],
}) {
  const srcDim = pdfOriginalWH.find((x) => Number(x?.pageNumber) === Number(sourcePageNumber))
  const tgtDim = pdfOriginalWH.find((x) => Number(x?.pageNumber) === Number(targetPageNumber))
  const widgetWidth = Number(sourceWidget?.Width ?? sourceWidget?.width ?? 150)
  const widgetHeight = Number(sourceWidget?.Height ?? sourceWidget?.height ?? 60)

  let x = Number(sourceWidget?.xPosition ?? 0)
  let y = Number(sourceWidget?.yPosition ?? 0)
  if (srcDim?.width && srcDim?.height && tgtDim?.width && tgtDim?.height && Number(targetPageNumber) !== Number(sourcePageNumber)) {
    x *= tgtDim.width / srcDim.width
    y *= tgtDim.height / srcDim.height
    if (x + widgetWidth > tgtDim.width) x = Math.max(0, tgtDim.width - widgetWidth - 10)
    if (y + widgetHeight > tgtDim.height) y = Math.max(0, tgtDim.height - widgetHeight - 10)
    if (x < 0) x = 0
    if (y < 0) y = 0
  }

  // A0219 修正 1：按 widget.key 过滤，绝不按 xPosition 误删同 x 的其他控件
  const filteredExisting = (Array.isArray(existingPos) ? existingPos : []).filter((item) => item?.key !== sourceWidget?.key)

  if (Number(targetPageNumber) === 1 && Number(type) === 3) {
    return Number(sourcePageNumber) === 1 ? [...existingPos] : filteredExisting
  }
  if (Number(targetPageNumber) === Number(totalPages) && Number(type) === 2) {
    return Number(sourcePageNumber) === Number(totalPages) ? [...existingPos] : filteredExisting
  }
  if (Number(targetPageNumber) === Number(sourcePageNumber)) {
    return [...existingPos]
  }
  return [
    ...existingPos,
    {
      ...sourceWidget,
      key: makeWidgetKey('cpy'),
      pageNumber: Number(targetPageNumber),
      xPosition: x,
      yPosition: y,
      Width: widgetWidth,
      Height: widgetHeight,
      options: { ...(sourceWidget?.options || {}) },
    },
  ]
}

/** A0219 修正 2：next 模式兼容 Width/width 大小写并在页宽内安全放置。 */
export function handleCopyNextToWidget({ widget, pageWidth = 595, gap = 12 }) {
  const wWidth = Number(widget?.Width ?? widget?.width ?? 150)
  const wHeight = Number(widget?.Height ?? widget?.height ?? 60)
  let nextX = Number(widget?.xPosition ?? 0) + wWidth + Number(gap)
  if (pageWidth && nextX + wWidth > pageWidth) {
    nextX = Math.max(0, pageWidth - wWidth - 10)
  }
  return {
    ...widget,
    key: makeWidgetKey('nxt'),
    xPosition: nextX,
    Width: wWidth,
    Height: wHeight,
    options: { ...(widget?.options || {}) },
  }
}

/**
 * 5 模式批量复制：
 *  mode 1 = all pages
 *  mode 2 = all pages except last
 *  mode 3 = all pages except first
 *  mode 4 = next to current widget (same page)
 *  mode 5 = explicit page range [fromPage, toPage]
 */
export function copyPlaceholder({
  mode = 1,
  widgets = [],
  sourceKey,
  totalPages = 1,
  fromPage = 1,
  toPage = totalPages,
  pdfOriginalWH = [],
}) {
  const list = Array.isArray(widgets) ? widgets : []
  const src = list.find((w) => w.key === sourceKey)
  if (!src) throw new Error(`copy_source_widget_not_found: ${sourceKey}`)
  const srcPage = Number(src.pageNumber || 1)
  const copied = []
  const result = list.map((w) => ({ ...w, options: { ...(w.options || {}) } }))

  if (Number(mode) === 4) {
    const dim = pdfOriginalWH.find((x) => Number(x?.pageNumber) === srcPage)
    const next = handleCopyNextToWidget({ widget: src, pageWidth: dim?.width || 595 })
    result.push(next)
    copied.push(next)
    return { widgets: result, copied, targetPages: [srcPage] }
  }

  let start = 1
  let end = Number(totalPages)
  if (Number(mode) === 5) {
    start = Math.max(1, Number(fromPage || 1))
    end = Math.min(Number(totalPages), Number(toPage || totalPages))
  }
  const targetPages = []
  for (let p = start; p <= end; p += 1) {
    if (p === srcPage) continue
    if (Number(mode) === 2 && p === Number(totalPages)) continue
    if (Number(mode) === 3 && p === 1) continue
    targetPages.push(p)
    const existingOnPage = result.filter((w) => Number(w.pageNumber) === p)
    const updated = getCopyPlaceholderPosition({
      type: mode,
      sourcePageNumber: srcPage,
      targetPageNumber: p,
      totalPages,
      sourceWidget: src,
      existingPos: existingOnPage,
      pdfOriginalWH,
    })
    const added = updated.filter((w) => !existingOnPage.some((e) => e.key === w.key))
    for (const item of added) {
      result.push(item)
      copied.push(item)
    }
  }
  return { widgets: result, copied, targetPages }
}

/* ── A0218 控件撤销/重做纯 reducer 与键盘焦点守卫 ── */

export function createWidgetHistory(initialWidgets = [], { locked = false } = {}) {
  let state = {
    past: [],
    present: structuredClone(initialWidgets),
    future: [],
    locked: Boolean(locked),
  }
  const snapshot = () => ({
    value: structuredClone(state.present),
    canUndo: !state.locked && state.past.length > 0,
    canRedo: !state.locked && state.future.length > 0,
    locked: state.locked,
    pastDepth: state.past.length,
    futureDepth: state.future.length,
  })
  return {
    state: snapshot,
    update(nextOrFn) {
      if (state.locked) throw new Error('history_locked_after_submit')
      const next = typeof nextOrFn === 'function' ? nextOrFn(structuredClone(state.present)) : structuredClone(nextOrFn)
      state.past.push(structuredClone(state.present))
      state.present = next
      state.future = [] // 新动作截断 future
      return snapshot()
    },
    undo() {
      if (state.locked || state.past.length === 0) return snapshot()
      const prev = state.past.pop()
      state.future.push(structuredClone(state.present))
      state.present = prev
      return snapshot()
    },
    redo() {
      if (state.locked || state.future.length === 0) return snapshot()
      const nxt = state.future.pop()
      state.past.push(structuredClone(state.present))
      state.present = nxt
      return snapshot()
    },
    lock() {
      state.locked = true
      state.past = []
      state.future = []
      return snapshot()
    },
  }
}

export function shouldHandleHistoryShortcut(event, { modalOpen = false } = {}) {
  if (!event || event.defaultPrevented || event.isComposing || event.altKey) return null
  if (!(event.ctrlKey || event.metaKey)) return null
  if (modalOpen) return null
  const tag = String(event.target?.tagName || '').toUpperCase()
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return null
  if (event.target?.isContentEditable) return null
  const role = String(event.target?.getAttribute?.('role') || '')
  if (['textbox', 'dialog'].includes(role)) return null
  const key = String(event.key || '').toLowerCase()
  if ((key === 'z' && event.shiftKey) || key === 'y') return 'redo'
  if (key === 'z' && !event.shiftKey) return 'undo'
  return null
}

/* ── A0296 坐标换算（修正 CropBox x0 与 0/90/180/270 四旋转）── */

export function computeStampRect(widget, pageBox = {}) {
  const cropX = Number(pageBox.cropX ?? pageBox.x0 ?? 0)
  const cropY = Number(pageBox.cropY ?? pageBox.y0 ?? 0)
  const width = Number(pageBox.width ?? 595)
  const height = Number(pageBox.height ?? 842)
  const rotation = (((Number(pageBox.rotation ?? 0)) % 360) + 360) % 360
  const x = Number(widget?.xPosition ?? 0)
  const y = Number(widget?.yPosition ?? 0)
  const w = Number(widget?.Width ?? widget?.width ?? 150)
  const h = Number(widget?.Height ?? widget?.height ?? 28)

  if (rotation === 90) {
    return { x: cropX + y, y: cropY + x, width: h, height: w, rotation }
  }
  if (rotation === 180) {
    return { x: cropX + width - x - w, y: cropY + y, width: w, height: h, rotation }
  }
  if (rotation === 270) {
    return { x: cropX + width - y - h, y: cropY + height - x - w, width: h, height: w, rotation }
  }
  // 0°：左上角坐标系转 PDF 左下角坐标系（同时计入 cropX 与 cropY！）
  return { x: cropX + x, y: cropY + height - y - h, width: w, height: h, rotation: 0 }
}

/** Esign 客户端盖章引擎适配器（委托服务端真实 Python pypdf/pymupdf/Pillow 引擎落盘）。 */
export async function embedWidgetsToDoc({ pdfBytes, widgets = [], stampExecutor }) {
  if (typeof stampExecutor === 'function') {
    return stampExecutor({ pdfBytes, widgets })
  }
  throw new Error('stamp_executor_required')
}

export async function flattenPdf({ pdfBytes, preserveUnrelated = true }) {
  // 显式保留非本次对象（链接/评论/旧签名）；不在纯 JS fallback 中暴力删除 /Annots。
  return { pdfBytes, flattened: false, preserveUnrelated }
}

export { randomUUID as _esignRandomUuid }
