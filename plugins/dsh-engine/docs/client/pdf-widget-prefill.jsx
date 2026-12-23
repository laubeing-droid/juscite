/**
 * P13-W156（U0307 / U0314）：PDF 控件值预填面板与纯函数。
 *
 * 来源：Esign（**AGPL-3.0**，见 client/upstream/esign-canvas/LICENSE.txt，不得标为 MIT）。
 * 原路径参考：
 * - `apps/Esign/src/constant/Utils.js:1475-1488`（`widgetDataValue`）
 * - `apps/Esign/src/constant/Utils.js:4314-4383`（`updateDateWidgetsRes`）
 * - `apps/Esign/src/components/pdf/WidgetsValueModal.jsx:98-122`（`isSave` 同值编辑器两入口语义）
 *
 * 适配说明：
 * 1. 移除全局 `localStorage.Extand_Class` 优先级，改用显式 `roleProfile`；
 * 2. 重复名同步严格限定在同 `roleId` 且同 `type` 域内，两角色同名字段绝不串值；
 * 3. 同角色重复名出现冲突值时显式提示 `conflicts`，禁止首值静默覆盖；
 * 4. 保留 y 容差 5px 再按 x 排序与删最后 `prefill` 字段可删空 `prefill` 角色（其他角色保留）；
 * 5. 日期保留明确格式与时区，不做自动偏移；只读字段不可改；checkbox 校验实际选择数与 `minSelect`；
 * 6. 预填只经 `onCommit` 另存 PDF 副本，绝不写签章、不标签署完成、不发邮件；关闭/取消不改原件。
 */
import React from 'react'

const h = React.createElement
const Y_TOLERANCE = 5

/** 原 Esign Utils.js:1475 widgetDataValue + 预填控件类型规范化。 */
export function widgetDataValue(type, value) {
  const t = String(type || '').toLowerCase()
  if (t === 'name') return value?.Name || value?.name || (typeof value === 'string' ? value : '')
  if (t === 'company') return value?.Company || value?.company || (typeof value === 'string' ? value : '')
  if (t === 'job title') return value?.JobTitle || value?.jobTitle || (typeof value === 'string' ? value : '')
  if (t === 'email') return value?.Email || value?.email || (typeof value === 'string' ? value : '')
  if (t === 'checkbox') return Array.isArray(value) ? [...value] : (value ? [value] : [])
  if (t === 'radio button' || t === 'radio') return value == null ? '' : String(value)
  if (t === 'date') {
    if (value && typeof value === 'object') {
      return {
        value: String(value.value || ''),
        format: String(value.format || 'YYYY-MM-DD'),
        timezone: String(value.timezone || 'UTC'),
      }
    }
    return String(value || '')
  }
  if (t === 'image') {
    return value && typeof value === 'object'
      ? { dataUrl: String(value.dataUrl || ''), x: value.x ?? 0, y: value.y ?? 0, width: value.width ?? 0, height: value.height ?? 0 }
      : String(value || '')
  }
  if (t === 'text' || t === 'text input' || t === 'textbox') return value == null ? '' : String(value)
  return ''
}

function widgetSort(a, b) {
  const pa = Number(a.pageNumber || 1)
  const pb = Number(b.pageNumber || 1)
  if (pa !== pb) return pa - pb
  const yDiff = Number(a.yPosition ?? 0) - Number(b.yPosition ?? 0)
  if (Math.abs(yDiff) <= Y_TOLERANCE) {
    return Number(a.xPosition ?? 0) - Number(b.xPosition ?? 0)
  }
  return yDiff
}

function stableValueKey(val) {
  if (val && typeof val === 'object') return JSON.stringify(val)
  return String(val ?? '')
}

/**
 * 显式角色资料同步（移除 localStorage.Extand_Class 优先级）：
 * - 按 (pageNumber, yPosition tol=5, xPosition) 稳定排序
 * - 重复名仅在同 roleId + 同 type 域内同步
 * - 冲突值不首值静默覆盖，显式输出 conflicts
 * - 只读字段不改写
 * - 日期保明确格式与时区，不自动偏移
 */
export function syncDateWidgets(widgets = [], { roleId = '', roleProfile = null, values = {} } = {}) {
  const sorted = [...widgets].sort(widgetSort)
  const targetRole = String(roleId || '')
  const groupValues = new Map()
  const conflicts = []
  const conflictKeys = new Set()

  // First pass: collect explicit values inside (roleId, type, name) domains
  for (const w of sorted) {
    const wRole = String(w.roleId || w.recipientId || w.role || '')
    if (w.readOnly || w.options?.readOnly) continue
    const name = String(w.name || w.options?.name || w.key || '')
    const type = String(w.type || '').toLowerCase()
    const domainKey = `${wRole}::${type}::${name}`
    const hasExplicit = Object.prototype.hasOwnProperty.call(values, w.key)
    const rawVal = hasExplicit ? values[w.key] : (w.options?.response ?? w.options?.defaultValue)
    if (rawVal === undefined || rawVal === null || rawVal === '' || (Array.isArray(rawVal) && rawVal.length === 0)) continue
    const norm = widgetDataValue(type, rawVal)
    const vKey = stableValueKey(norm)
    if (!groupValues.has(domainKey)) {
      groupValues.set(domainKey, { value: norm, vKey, values: [norm], roleId: wRole, type, name, keys: [w.key] })
    } else {
      const rec = groupValues.get(domainKey)
      rec.keys.push(w.key)
      if (rec.vKey !== vKey) {
        if (!rec.values.some((x) => stableValueKey(x) === vKey)) rec.values.push(norm)
        conflictKeys.add(domainKey)
      }
    }
  }

  for (const dk of conflictKeys) {
    const rec = groupValues.get(dk)
    conflicts.push({
      roleId: rec.roleId,
      type: rec.type,
      name: rec.name,
      keys: rec.keys,
      values: rec.values,
      message: `角色 ${rec.roleId} 同名字段「${rec.name}」存在冲突值，未静默覆盖`,
    })
  }

  const nextWidgets = sorted.map((w) => {
    const wRole = String(w.roleId || w.recipientId || w.role || '')
    const isReadOnly = Boolean(w.readOnly || w.options?.readOnly)
    if (isReadOnly) {
      return { ...w, options: { ...(w.options || {}), readOnly: true } }
    }
    const type = String(w.type || '').toLowerCase()
    const name = String(w.name || w.options?.name || w.key || '')
    const domainKey = `${wRole}::${type}::${name}`
    const hasExplicit = Object.prototype.hasOwnProperty.call(values, w.key)

    let resolved = hasExplicit ? widgetDataValue(type, values[w.key]) : (w.options?.response ?? w.options?.defaultValue)
    // Only fill from explicit roleProfile (no localStorage.Extand_Class!) for the selected role
    if ((resolved === undefined || resolved === null || resolved === '') && roleProfile && (!targetRole || wRole === targetRole)) {
      if (['name', 'company', 'job title', 'email'].includes(type)) {
        resolved = widgetDataValue(type, roleProfile)
      }
    }
    // Sync duplicate-named fields strictly within same roleId + type if NO conflict exists
    if ((resolved === undefined || resolved === null || resolved === '') && !conflictKeys.has(domainKey) && groupValues.has(domainKey)) {
      resolved = groupValues.get(domainKey).value
    }
    // Preserve explicit date format & timezone without auto-shifting
    const nextOptions = {
      ...(w.options || {}),
      ...(resolved !== undefined ? { response: resolved } : {}),
    }
    if (type === 'date') {
      const fmt = w.options?.validation?.format || w.format || 'YYYY-MM-DD'
      const tz = w.options?.validation?.timezone || w.timezone || 'UTC'
      nextOptions.validation = { ...(w.options?.validation || {}), type: 'date', format: fmt, timezone: tz }
    }
    return {
      ...w,
      ...(conflictKeys.has(domainKey) ? { hasConflict: true } : { hasConflict: false }),
      options: nextOptions,
    }
  })

  return { widgets: nextWidgets, conflicts }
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
    if (isPrefill && !remainingPrefillRoles.has(rid)) {
      removedRoles.push(rid)
      return false
    }
    return true
  })
  return { widgets: nextWidgets, roles: nextRoles, removedRoles }
}

/** 预填校验：跳过只读；检查 required 与 checkbox minSelect；永不写签章/标签署完成/发邮件。 */
export function validatePrefillWidgets(widgets = [], values = {}) {
  const errors = []
  const readOnlySkipped = []
  for (const w of widgets) {
    if (w.readOnly || w.options?.readOnly) {
      readOnlySkipped.push(w.key)
      continue
    }
    const type = String(w.type || '').toLowerCase()
    const required = Boolean(w.required || w.options?.status === 'required')
    const raw = Object.prototype.hasOwnProperty.call(values, w.key) ? values[w.key] : (w.options?.response ?? w.options?.defaultValue)
    if (type === 'checkbox') {
      const selected = Array.isArray(raw) ? raw.filter((v) => v !== '' && v != null) : (raw ? [raw] : [])
      const minSelect = Number(w.minSelect ?? w.options?.minSelect ?? (required ? 1 : 0))
      if (selected.length < minSelect) {
        errors.push({
          key: w.key,
          type,
          code: 'checkbox_min_select_failed',
          message: `复选框「${w.name || w.key}」至少需选 ${minSelect} 项（当前仅选 ${selected.length} 项）`,
        })
      }
      continue
    }
    if (required) {
      const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')
      if (empty) {
        errors.push({
          key: w.key,
          type,
          code: 'required_field_empty',
          message: `必填字段「${w.name || w.key}」未填写`,
        })
      }
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    readOnlySkipped,
    writesSignature: false,
    marksSignedComplete: false,
    sendsEmail: false,
  }
}

/** 共享编辑器会话（template 与 document 两入口共用 isSave=true 语义）。 */
export function createPrefillSession({
  entry = 'document',
  pages = [],
  widgets = [],
  roles = [],
  initialValues = {},
  originalSha256 = '',
  onSaveCopy,
  onCancel,
} = {}) {
  let currentWidgets = [...widgets]
  let currentRoles = [...roles]
  let currentValues = { ...initialValues }
  let closed = false

  return {
    entry,
    isSave: true,
    getState: () => ({ entry, isSave: true, closed, pages, widgets: currentWidgets, roles: currentRoles, values: { ...currentValues } }),
    setValue: (key, value) => {
      const w = currentWidgets.find((x) => x.key === key)
      if (!w) return { ok: false, code: 'widget_not_found' }
      if (w.readOnly || w.options?.readOnly) {
        return { ok: false, code: 'readonly_field_immutable', key }
      }
      currentValues = { ...currentValues, [key]: value }
      return { ok: true, key, value }
    },
    sync: (roleId, roleProfile) => {
      const res = syncDateWidgets(currentWidgets, { roleId, roleProfile, values: currentValues })
      currentWidgets = res.widgets
      return res
    },
    removeWidget: (key) => {
      const res = removePrefillWidgetAndPruneRoles(currentWidgets, currentRoles, key)
      currentWidgets = res.widgets
      currentRoles = res.roles
      delete currentValues[key]
      return res
    },
    commit: async () => {
      const check = validatePrefillWidgets(currentWidgets, currentValues)
      if (!check.ok) {
        return { ok: false, blocked: true, errors: check.errors, savedCopy: false, writesSignature: false, marksSignedComplete: false, sendsEmail: false }
      }
      const synced = syncDateWidgets(currentWidgets, { values: currentValues })
      if (synced.conflicts.length > 0) {
        return { ok: false, blocked: true, conflicts: synced.conflicts, savedCopy: false, writesSignature: false, marksSignedComplete: false, sendsEmail: false }
      }
      const copyResult = typeof onSaveCopy === 'function'
        ? await onSaveCopy({
            entry,
            widgets: synced.widgets,
            roles: currentRoles,
            values: { ...currentValues },
            copyOnly: true,
            overwriteOriginal: false,
            writesSignature: false,
            marksSignedComplete: false,
            sendsEmail: false,
          })
        : { ok: true, copyOnly: true, overwriteOriginal: false }
      closed = true
      return {
        ...copyResult,
        ok: true,
        savedCopy: true,
        copyOnly: true,
        overwriteOriginal: false,
        originalSha256,
        writesSignature: false,
        marksSignedComplete: false,
        sendsEmail: false,
      }
    },
    cancel: () => {
      closed = true
      if (typeof onCancel === 'function') onCancel({ cancelled: true, originalUnchanged: true })
      return { ok: true, cancelled: true, savedCopy: false, originalUnchanged: true, originalSha256, writesSignature: false, marksSignedComplete: false, sendsEmail: false }
    },
  }
}

export function WidgetPrefillPanel(props = {}) {
  const { entry = 'document', pages = [], widgets = [], roles = [], conflicts = [], errors = [], isSave = true, onCommit, onCancel } = props
  return h('section', {
    className: 'jd-w156-prefill-panel',
    'data-p13-w156-prefill': '1',
    'data-entry': entry,
    'data-is-save': isSave ? '1' : '0',
    'data-writes-signature': '0',
  },
  h('header', null, h('strong', null, `PDF 控件值预填（${entry === 'template' ? '模板入口' : '文书入口'} · 仅另存副本，不写签章）`)),
  h('p', null, `页数：${pages.length} · 控件数：${widgets.length} · 角色数：${roles.length}`),
  conflicts.length > 0 && h('div', { className: 'jd-w156-conflict', role: 'alert', 'data-prefill-conflicts': '1' },
    conflicts.map((c, i) => h('div', { key: i }, c.message))),
  errors.length > 0 && h('ul', { role: 'alert', 'data-prefill-errors': '1' },
    errors.map((e, i) => h('li', { key: i }, e.message))),
  h('div', null,
    h('button', { type: 'button', 'data-prefill-commit': '1', onClick: () => onCommit?.() }, '确认并另存 PDF 副本'),
    h('button', { type: 'button', 'data-prefill-cancel': '1', onClick: () => onCancel?.() }, '取消（不改原件）')))
}

export default WidgetPrefillPanel
