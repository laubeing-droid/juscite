/**
 * P13-W156（U0307 / U0314）：PDF 控件值预填面板与纯函数。
 *
 * 来源：Esign（**AGPL-3.0**，见 client/upstream/esign-canvas/LICENSE.txt，不得标为 MIT）。
 * 适配说明：移除 localStorage.Extand_Class，改用显式 roleProfile；重复名仅同 roleId+type 同步，
 * 冲突显式输出 conflicts；只读不可改；日期保明确格式与时区；预填仅经 onCommit 另存副本，不写签章。
 */
import React from 'react'

const h = React.createElement
const Y_TOLERANCE = 5
const NO_SIGN_FLAGS = { writesSignature: false, marksSignedComplete: false, sendsEmail: false }
const PROFILE_FIELDS = { name: ['Name', 'name'], company: ['Company', 'company'], 'job title': ['JobTitle', 'jobTitle'], email: ['Email', 'email'] }
const widgetMeta = (w) => {
  const role = String(w.roleId || w.recipientId || w.role || ''), type = String(w.type || '').toLowerCase(), name = String(w.name || w.options?.name || w.key || '')
  return { role, type, name, domainKey: `${role}::${type}::${name}` }
}
const stableValueKey = (val) => (val && typeof val === 'object' ? JSON.stringify(val) : String(val ?? ''))
const isEmptyVal = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)

export function widgetDataValue(type, value) {
  const t = String(type || '').toLowerCase()
  if (PROFILE_FIELDS[t]) {
    const [u, l] = PROFILE_FIELDS[t]
    return value?.[u] || value?.[l] || (typeof value === 'string' ? value : '')
  }
  if (t === 'checkbox') return Array.isArray(value) ? [...value] : (value ? [value] : [])
  if (t === 'radio button' || t === 'radio' || t === 'text' || t === 'text input' || t === 'textbox') return value == null ? '' : String(value)
  if (t === 'date') {
    return value && typeof value === 'object'
      ? { value: String(value.value || ''), format: String(value.format || 'YYYY-MM-DD'), timezone: String(value.timezone || 'UTC') }
      : String(value || '')
  }
  if (t === 'image') {
    return value && typeof value === 'object'
      ? { dataUrl: String(value.dataUrl || ''), x: value.x ?? 0, y: value.y ?? 0, width: value.width ?? 0, height: value.height ?? 0 }
      : String(value || '')
  }
  return ''
}

function widgetSort(a, b) {
  const pa = Number(a.pageNumber || 1), pb = Number(b.pageNumber || 1)
  if (pa !== pb) return pa - pb
  const yDiff = Number(a.yPosition ?? 0) - Number(b.yPosition ?? 0)
  return Math.abs(yDiff) <= Y_TOLERANCE ? Number(a.xPosition ?? 0) - Number(b.xPosition ?? 0) : yDiff
}

function collectDomainValues(sorted, values) {
  const groupValues = new Map(), conflictKeys = new Set()
  for (const w of sorted) {
    if (w.readOnly || w.options?.readOnly) continue
    const { role, type, name, domainKey } = widgetMeta(w)
    const rawVal = Object.prototype.hasOwnProperty.call(values, w.key) ? values[w.key] : (w.options?.response ?? w.options?.defaultValue)
    if (isEmptyVal(rawVal)) continue
    const norm = widgetDataValue(type, rawVal), vKey = stableValueKey(norm)
    if (!groupValues.has(domainKey)) {
      groupValues.set(domainKey, { value: norm, vKey, values: [norm], roleId: role, type, name, keys: [w.key] })
    } else {
      const rec = groupValues.get(domainKey)
      rec.keys.push(w.key)
      if (rec.vKey !== vKey) {
        if (!rec.values.some((x) => stableValueKey(x) === vKey)) rec.values.push(norm)
        conflictKeys.add(domainKey)
      }
    }
  }
  const conflicts = [...conflictKeys].map((dk) => {
    const rec = groupValues.get(dk)
    return { roleId: rec.roleId, type: rec.type, name: rec.name, keys: rec.keys, values: rec.values, message: `角色 ${rec.roleId} 同名字段「${rec.name}」存在冲突值，未静默覆盖` }
  })
  return { groupValues, conflictKeys, conflicts }
}

function resolveSyncedWidget(w, { targetRole, roleProfile, values, groupValues, conflictKeys }) {
  if (w.readOnly || w.options?.readOnly) return { ...w, options: { ...(w.options || {}), readOnly: true } }
  const { role, type, domainKey } = widgetMeta(w)
  const hasExplicit = Object.prototype.hasOwnProperty.call(values, w.key)
  let resolved = hasExplicit ? widgetDataValue(type, values[w.key]) : (w.options?.response ?? w.options?.defaultValue)
  if ((resolved === undefined || resolved === null || resolved === '') && roleProfile && (!targetRole || role === targetRole) && PROFILE_FIELDS[type]) {
    resolved = widgetDataValue(type, roleProfile)
  }
  if ((resolved === undefined || resolved === null || resolved === '') && !conflictKeys.has(domainKey) && groupValues.has(domainKey)) {
    resolved = groupValues.get(domainKey).value
  }
  const nextOptions = { ...(w.options || {}), ...(resolved !== undefined ? { response: resolved } : {}) }
  if (type === 'date') {
    const fmt = w.options?.validation?.format || w.format || 'YYYY-MM-DD'
    const tz = w.options?.validation?.timezone || w.timezone || 'UTC'
    nextOptions.validation = { ...(w.options?.validation || {}), type: 'date', format: fmt, timezone: tz }
  }
  return { ...w, hasConflict: conflictKeys.has(domainKey), options: nextOptions }
}

export function syncDateWidgets(widgets = [], { roleId = '', roleProfile = null, values = {} } = {}) {
  const sorted = [...widgets].sort(widgetSort)
  const { groupValues, conflictKeys, conflicts } = collectDomainValues(sorted, values)
  const ctx = { targetRole: String(roleId || ''), roleProfile, values, groupValues, conflictKeys }
  return { widgets: sorted.map((w) => resolveSyncedWidget(w, ctx)), conflicts }
}

/** 删最后 prefill 字段时移除空 prefill 角色，其他角色身份原样保留。 */
export function removePrefillWidgetAndPruneRoles(widgets = [], roles = [], widgetKey) {
  const nextWidgets = widgets.filter((w) => w.key !== widgetKey)
  const remainingPrefillRoles = new Set(
    nextWidgets
      .filter((w) => String(w.role || '').toLowerCase() === 'prefill' || String(w.roleId || '').toLowerCase().startsWith('prefill'))
      .map((w) => String(w.roleId || w.recipientId || w.role || '')),
  )
  const removedRoles = []
  const nextRoles = roles.filter((r) => {
    const rid = String(r.id || r.roleId || '')
    const isPrefill = String(r.role || r.type || '').toLowerCase() === 'prefill' || rid.toLowerCase().startsWith('prefill')
    if (isPrefill && !remainingPrefillRoles.has(rid)) { removedRoles.push(rid); return false }
    return true
  })
  return { widgets: nextWidgets, roles: nextRoles, removedRoles }
}

/** 预填校验：跳过只读；检查 required 与 checkbox minSelect；永不写签章/标签署完成/发邮件。 */
export function validatePrefillWidgets(widgets = [], values = {}) {
  const errors = [], readOnlySkipped = []
  for (const w of widgets) {
    if (w.readOnly || w.options?.readOnly) { readOnlySkipped.push(w.key); continue }
    const type = String(w.type || '').toLowerCase()
    const required = Boolean(w.required || w.options?.status === 'required')
    const raw = Object.prototype.hasOwnProperty.call(values, w.key) ? values[w.key] : (w.options?.response ?? w.options?.defaultValue)
    if (type === 'checkbox') {
      const selected = Array.isArray(raw) ? raw.filter((v) => v !== '' && v != null) : (raw ? [raw] : [])
      const minSelect = Number(w.minSelect ?? w.options?.minSelect ?? (required ? 1 : 0))
      if (selected.length < minSelect) {
        errors.push({ key: w.key, type, code: 'checkbox_min_select_failed', message: `复选框「${w.name || w.key}」至少需选 ${minSelect} 项（当前仅选 ${selected.length} 项）` })
      }
      continue
    }
    if (required && (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === ''))) {
      errors.push({ key: w.key, type, code: 'required_field_empty', message: `必填字段「${w.name || w.key}」未填写` })
    }
  }
  return { ok: errors.length === 0, errors, readOnlySkipped, ...NO_SIGN_FLAGS }
}

async function runPrefillCommit(state, { entry, originalSha256, onSaveCopy }) {
  const check = validatePrefillWidgets(state.widgets, state.values)
  if (!check.ok) return { ok: false, blocked: true, errors: check.errors, savedCopy: false, ...NO_SIGN_FLAGS }
  const synced = syncDateWidgets(state.widgets, { values: state.values })
  if (synced.conflicts.length > 0) return { ok: false, blocked: true, conflicts: synced.conflicts, savedCopy: false, ...NO_SIGN_FLAGS }
  const copyResult = typeof onSaveCopy === 'function'
    ? await onSaveCopy({ entry, widgets: synced.widgets, roles: state.roles, values: { ...state.values }, copyOnly: true, overwriteOriginal: false, ...NO_SIGN_FLAGS })
    : { ok: true, copyOnly: true, overwriteOriginal: false }
  state.closed = true
  return { ...copyResult, ok: true, savedCopy: true, copyOnly: true, overwriteOriginal: false, originalSha256, ...NO_SIGN_FLAGS }
}

/** 共享编辑器会话（template 与 document 两入口共用 isSave=true 语义）。 */
export function createPrefillSession({ entry = 'document', pages = [], widgets = [], roles = [], initialValues = {}, originalSha256 = '', onSaveCopy, onCancel } = {}) {
  const state = { widgets: [...widgets], roles: [...roles], values: { ...initialValues }, closed: false }
  return {
    entry, isSave: true,
    getState: () => ({ entry, isSave: true, closed: state.closed, pages, widgets: state.widgets, roles: state.roles, values: { ...state.values } }),
    setValue: (key, value) => {
      const w = state.widgets.find((x) => x.key === key)
      if (!w) return { ok: false, code: 'widget_not_found' }
      if (w.readOnly || w.options?.readOnly) return { ok: false, code: 'readonly_field_immutable', key }
      state.values = { ...state.values, [key]: value }
      return { ok: true, key, value }
    },
    sync: (roleId, roleProfile) => {
      const res = syncDateWidgets(state.widgets, { roleId, roleProfile, values: state.values })
      state.widgets = res.widgets
      return res
    },
    removeWidget: (key) => {
      const res = removePrefillWidgetAndPruneRoles(state.widgets, state.roles, key)
      state.widgets = res.widgets; state.roles = res.roles; delete state.values[key]
      return res
    },
    commit: () => runPrefillCommit(state, { entry, originalSha256, onSaveCopy }),
    cancel: () => {
      state.closed = true
      if (typeof onCancel === 'function') onCancel({ cancelled: true, originalUnchanged: true })
      return { ok: true, cancelled: true, savedCopy: false, originalUnchanged: true, originalSha256, ...NO_SIGN_FLAGS }
    },
  }
}

export function WidgetPrefillPanel(props = {}) {
  const { entry = 'document', pages = [], widgets = [], roles = [], conflicts = [], errors = [], isSave = true, onCommit, onCancel } = props
  return h('section', { className: 'jd-w156-prefill-panel', 'data-p13-w156-prefill': '1', 'data-entry': entry, 'data-is-save': isSave ? '1' : '0', 'data-writes-signature': '0' },
    h('header', null, h('strong', null, `PDF 控件值预填（${entry === 'template' ? '模板入口' : '文书入口'} · 仅另存副本，不写签章）`)),
    h('p', null, `页数：${pages.length} · 控件数：${widgets.length} · 角色数：${roles.length}`),
    conflicts.length > 0 && h('div', { className: 'jd-w156-conflict', role: 'alert', 'data-prefill-conflicts': '1' }, conflicts.map((c, i) => h('div', { key: i }, c.message))),
    errors.length > 0 && h('ul', { role: 'alert', 'data-prefill-errors': '1' }, errors.map((e, i) => h('li', { key: i }, e.message))),
    h('div', null,
      h('button', { type: 'button', 'data-prefill-commit': '1', onClick: () => onCommit?.() }, '确认并另存 PDF 副本'),
      h('button', { type: 'button', 'data-prefill-cancel': '1', onClick: () => onCancel?.() }, '取消（不改原件）')))
}

export default WidgetPrefillPanel
