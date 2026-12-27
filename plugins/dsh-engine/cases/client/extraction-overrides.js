/**
 * P07-W02 / A1169：抽取值/用户值双层覆盖纯算法（来源 CaseWorkspace userOverrides.ts；
 * PolyForm-Noncommercial-1.0.0，按记录卡反例改用稳定实体 ID、BigInt 整数分与
 * 具名损坏错误）。纯函数无 IO，服务端 extraction.js、客户端与探针共用同一实现。
 */

/** 具名差量损坏错误：不把坏 JSON 兜成空对象（避免隐去人工值）。 */
export class OverridesCorruptError extends Error {
  constructor(message = '画像人工差量 JSON 损坏；原差量保留，请修复或明确重置') {
    super(message)
    this.name = 'OverridesCorruptError'
    this.code = 'extraction_overrides_corrupt'
    this.extractionStatus = 422
  }
}

/** 解析 overrides_json：空值/空串 → 空覆盖；坏 JSON/非对象 → 具名抛错（不兜空）。 */
export function parseOverrides(json) {
  if (json === null || json === undefined || json === '') return {}
  if (typeof json === 'object' && !Array.isArray(json)) return json
  let parsed
  try { parsed = JSON.parse(String(json)) } catch { throw new OverridesCorruptError() }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new OverridesCorruptError()
  return parsed
}

/** 序列化覆盖层：保留 null（用户清空字段）与全部差量。 */
export function serializeOverrides(o) {
  const value = o && typeof o === 'object' && !Array.isArray(o) ? o : {}
  return JSON.stringify(value)
}

/** 取字段覆盖：undefined=未改（用 AI 值）；null=用户清空；字符串=人工值。 */
export function getFieldOverride(o, path) {
  return o?.fields?.[path]
}

/** 不可变设置字段覆盖（null=清空）。 */
export function setFieldOverride(o, path, value) {
  return { ...o, fields: { ...(o?.fields ?? {}), [path]: value } }
}

/** 移除字段覆盖（恢复 AI 原值）；未设置时原样返回。 */
export function clearFieldOverride(o, path) {
  if (!o?.fields || !(path in o.fields)) return o
  const next = { ...o.fields }
  delete next[path]
  return { ...o, fields: next }
}

export function toggleHiddenSection(o, title) {
  const cur = o?.hidden_sections ?? []
  return { ...o, hidden_sections: cur.includes(title) ? cur.filter((t) => t !== title) : [...cur, title] }
}

/** 稳定实体 ID：优先 row.id / stableId / entityId；无稳定 ID 才退回旧复合键（仅兼容旧数据）。 */
export function rowKeyOf(field, row) {
  const r = row ?? {}
  const stable = r.id ?? r.stableId ?? r.entityId
  if (stable !== undefined && stable !== null && String(stable) !== '') return String(stable)
  const s = (key) => r[key] == null ? '' : String(r[key])
  switch (field) {
    case 'agg_party_contacts':
    case 'agg_court_contacts':
    case 'party_contacts':
    case 'court_contacts':
      return `${s('name')}|${s('role')}`
    case 'agg_key_dates':
    case 'key_dates':
      return `${s('event_type') || s('event')}|${s('date')}`
    case 'agg_fees':
    case 'fees':
      return `${s('item')}|${s('amount')}`
    default:
      return s('id') || s('name')
  }
}

/** 子表字段路径：`<field>.{<stable row id>}.<inner>`。 */
export function subtableFieldPath(field, rowKey, inner) {
  return `${field}.{${rowKey}}.${inner}`
}

/** 解析子表路径；非子表返回 null。 */
export function parseSubtablePath(path) {
  const match = typeof path === 'string' ? path.match(/^([A-Za-z_][A-Za-z0-9_]*)\.\{([^}]*)\}\.([A-Za-z_][A-Za-z0-9_]*)$/) : null
  return match ? { field: match[1], rowKey: match[2], inner: match[3] } : null
}

export function markRowDeleted(o, field, rowKey) {
  const cur = o?.deleted_rows ?? {}
  const list = cur[field] ?? []
  if (list.includes(rowKey)) return o
  return { ...o, deleted_rows: { ...cur, [field]: [...list, rowKey] } }
}

export function unmarkRowDeleted(o, field, rowKey) {
  const cur = o?.deleted_rows
  if (!cur?.[field]) return o
  const filtered = cur[field].filter((k) => k !== rowKey)
  if (filtered.length === cur[field].length) return o
  const next = { ...cur }
  if (filtered.length === 0) delete next[field]
  else next[field] = filtered
  return { ...o, deleted_rows: next }
}

export function isRowDeleted(o, field, rowKey) {
  return o?.deleted_rows?.[field]?.includes(rowKey) ?? false
}

export function setSectionOrder(o, order) {
  return { ...o, section_order: Array.isArray(order) ? order.map(String) : [] }
}

export function setRowOrder(o, field, order) {
  const cur = o?.row_order ?? {}
  return { ...o, row_order: { ...cur, [field]: Array.isArray(order) ? order.map(String) : [] } }
}

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 贰: 2, 两: 2, 三: 3, 叁: 3, 四: 4, 肆: 4, 五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9 }
const CN_UNITS = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 }
const CN_BIG = { 万: 10000n, 萬: 10000n, 亿: 100000000n, 億: 100000000n }

/** 中文大写/小写金额整数部分 → BigInt 元；解析失败 null。 */
function cnYuanToBigInt(text) {
  let total = 0n, section = 0n, number = 0n, saw = false, digit = false
  for (const ch of text) {
    if (ch in CN_DIGITS) { number = BigInt(CN_DIGITS[ch]); saw = true; digit = true; continue }
    if (ch in CN_UNITS) { section += (number === 0n ? 1n : number) * BigInt(CN_UNITS[ch]); number = 0n; saw = true; continue }
    if (ch in CN_BIG) {
      if (!digit && section === 0n) return null
      section = (section + number) * CN_BIG[ch]
      total += section
      section = 0n; number = 0n; saw = true; digit = false; continue
    }
    if (ch === '元' || ch === '圆' || ch === '点' || ch === '點') break
  }
  return saw ? total + section + number : null
}

/** 文本金额 → 精确整数分字符串（BigInt），未知/矛盾返回 null（绝不默读前缀）。
 * 支持「5万元」「5 万元」「伍万元整」「人民币伍万元整（¥50,000.00）」「100.00元」。 */
export function centsTextOf(input) {
  if (input === null || input === undefined) return null
  const text = String(input).trim()
  if (text === '') return null
  const values = new Set()
  const numeric = /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(万|萬|亿|億)?\s*(?:元|圆)?/g
  for (const match of text.matchAll(numeric)) {
    const whole = match[1].replace(/,/g, '')
    if (!/^\d+(?:\.\d{1,2})?$/.test(whole)) continue
    const [intPart, frac = ''] = whole.split('.')
    if (frac.length > 2) continue
    let cents = BigInt(intPart) * 100n + BigInt(frac.padEnd(2, '0'))
    if (match[2] === '万' || match[2] === '萬') cents *= 10000n
    else if (match[2] === '亿' || match[2] === '億') cents *= 100000000n
    values.add(cents.toString())
  }
  const cnPattern = /[零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万萬亿億]+(?:[元圆])?(?:[零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖][角分]?|[零〇]?[零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖]分)?/g
  for (const match of text.matchAll(cnPattern)) {
    const token = match[0]
    if (!/[元圆万萬亿億十拾百佰千仟]/.test(token)) continue
    if (![...token].some((ch) => ch in CN_DIGITS)) continue
    const yuanPart = token.split(/[元圆]/)[0]
    const yuan = cnYuanToBigInt(yuanPart)
    if (yuan === null) continue
    let cents = yuan * 100n
    const jiao = token.match(/([零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖])角/)
    const fen = token.match(/([零〇一壹二贰两三叁四肆五伍六陆七柒八捌九玖])分/)
    if (jiao) cents += BigInt(CN_DIGITS[jiao[1]] * 10)
    if (fen) cents += BigInt(CN_DIGITS[fen[1]])
    values.add(cents.toString())
  }
  if (values.size === 0) return null
  if (values.size > 1) return null
  return [...values][0]
}

function projectScalars(aiFields, fieldsOverride, handledPaths) {
  const scalarBuckets = new Map()
  for (const field of aiFields) {
    if (!field || typeof field.path !== 'string' || field.path === '') continue
    const key = field.path.includes(':') ? field.path.split(':')[0] : field.path
    if (!scalarBuckets.has(key)) scalarBuckets.set(key, [])
    scalarBuckets.get(key).push(field)
  }
  const scalars = {}
  for (const [key, list] of scalarBuckets) {
    const distinct = [...new Set(list.map((f) => String(f.value)))]
    const overrideKey = Object.hasOwn(fieldsOverride, key) ? key : list.find((f) => Object.hasOwn(fieldsOverride, f.path))?.path
    let value = distinct.length === 1 ? distinct[0] : list[0]?.value ?? null
    let origin = 'ai'
    const aiValues = list.map((f) => ({ value: String(f.value), path: f.path, source: f.source ?? null }))
    if (overrideKey !== undefined) {
      handledPaths.add(overrideKey)
      const ov = fieldsOverride[overrideKey]
      if (ov === null) { value = null; origin = 'cleared' } else { value = String(ov); origin = 'lawyer' }
    }
    const sameValueDuplicates = aiValues.filter((entry) => entry.value === aiValues[0]?.value).length > 1
    scalars[key] = {
      key, aiValues, value, origin, source: list[0]?.source ?? null,
      overridden: overrideKey !== undefined, conflict: distinct.length > 1,
      duplicate: sameValueDuplicates, pendingReview: distinct.length > 1 || sameValueDuplicates,
    }
  }
  return scalars
}

function projectSingleRow(table, row, o, fieldsOverride, handledPaths) {
  const id = rowKeyOf(table, row)
  const cells = {}
  for (const [inner, aiValue] of Object.entries(row)) {
    if (inner === 'id' || inner === 'stableId' || inner === 'entityId' || inner === 'source' || inner === 'sourceRefs') continue
    const path = subtableFieldPath(table, id, inner)
    const ov = fieldsOverride[path]
    let value = aiValue === null || aiValue === undefined ? '' : String(aiValue), origin = 'ai'
    if (ov !== undefined) {
      handledPaths.add(path)
      if (ov === null) { value = null; origin = 'cleared' } else { value = String(ov); origin = 'lawyer' }
    }
    const source = row.source?.[inner] ?? row.source?.[inner + 'Source'] ?? row.source ?? null
    cells[inner] = { field: path, aiValue: String(aiValue ?? ''), value, origin, source }
  }
  return { id, deleted: isRowDeleted(o, table, id), duplicate: false, pendingReview: false, ai: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, v.aiValue])), cells }
}

function projectTableRows(rawRows, o, fieldsOverride, handledPaths) {
  const rows = {}, rowIndex = new Map()
  for (const [table, list] of Object.entries(rawRows)) {
    if (!Array.isArray(list)) continue
    const projected = list.filter((row) => row && typeof row === 'object').map((row) => projectSingleRow(table, row, o, fieldsOverride, handledPaths))
    const counts = new Map(), byId = new Map()
    for (const row of projected) {
      counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
      if (!byId.has(row.id)) byId.set(row.id, [])
      byId.get(row.id).push(row)
    }
    for (const row of projected) if (counts.get(row.id) > 1) { row.duplicate = true; row.pendingReview = true }
    const ordered = []
    for (const id of Array.isArray(o.row_order?.[table]) ? o.row_order[table].map(String) : []) {
      if (byId.has(id)) { ordered.push(...byId.get(id)); byId.delete(id) }
    }
    for (const row of projected) if (byId.has(row.id)) { ordered.push(...byId.get(row.id)); byId.delete(row.id) }
    rows[table] = ordered
    rowIndex.set(table, new Set(projected.map((row) => row.id)))
  }
  return { rows, rowIndex }
}

function collectOrphans(fieldsOverride, handledPaths, rowIndex) {
  const orphans = []
  for (const path of Object.keys(fieldsOverride)) {
    if (handledPaths.has(path)) continue
    const sub = parseSubtablePath(path)
    if (sub && rowIndex.get(sub.field)?.has(sub.rowKey)) handledPaths.add(path)
    if (!handledPaths.has(path)) orphans.push(path)
  }
  return orphans
}

/** 双层覆盖投影（AI 原值只读 + 人工差量合成；不修改 raw/overrides）。
 * 稳定实体 ID 定位子表行；重复候选/孤儿差量保留并标记待人核。 */
export function aggregateEffectiveProfile(rawProfile, overrides = {}, meta = {}) {
  const raw = rawProfile && typeof rawProfile === 'object' ? rawProfile : {}
  const o = overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? overrides : {}
  const fieldsOverride = o.fields && typeof o.fields === 'object' && !Array.isArray(o.fields) ? o.fields : {}
  const handledPaths = new Set()
  const scalars = projectScalars(Array.isArray(raw.fields) ? raw.fields : [], fieldsOverride, handledPaths)
  const rawRows = raw.rows && typeof raw.rows === 'object' && !Array.isArray(raw.rows) ? raw.rows : {}
  const { rows, rowIndex } = projectTableRows(rawRows, o, fieldsOverride, handledPaths)
  const orphans = collectOrphans(fieldsOverride, handledPaths, rowIndex)
  return {
    scalars, rows, orphans,
    hiddenSections: Array.isArray(o.hidden_sections) ? o.hidden_sections.map(String) : [],
    sectionOrder: Array.isArray(o.section_order) ? o.section_order.map(String) : [],
    gaps: Array.isArray(raw.gaps) ? raw.gaps : [],
    report: raw.report ?? '',
    coverage: Array.isArray(raw.coverage) ? raw.coverage : [],
    pendingReview: [...Object.values(scalars)].some((s) => s.pendingReview) || Object.values(rows).some((list) => list.some((r) => r.pendingReview)),
    ...meta,
  }
}

/** 展示/导出/提醒共用同一有效值投影文本（人工值优先；清空显式标注；未知不填 0）。 */
export function effectiveProfileNotice(profile) {
  const view = profile && typeof profile === 'object' ? profile : {}
  const lines = []
  for (const entry of Object.values(view.scalars ?? {}).sort((a, b) => String(a.key).localeCompare(String(b.key)))) {
    if (entry.origin === 'cleared') lines.push(`${entry.key}: （人工清空）`)
    else lines.push(`${entry.key}: ${entry.value === null || entry.value === undefined ? '（未知）' : entry.value}${entry.origin === 'lawyer' ? '（人工）' : ''}`)
  }
  for (const [table, list] of Object.entries(view.rows ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    for (const row of list) {
      if (row.deleted) { lines.push(`${table}[${row.id}]: （已隐藏）`); continue }
      const cells = Object.entries(row.cells ?? {}).map(([key, cell]) => `${key}=${cell.origin === 'cleared' ? '（清空）' : cell.value}`)
      lines.push(`${table}[${row.id}]: ${cells.join('; ')}`)
    }
  }
  for (const gap of view.gaps ?? []) lines.push(`缺口: ${gap}`)
  return lines.join('\n')
}
