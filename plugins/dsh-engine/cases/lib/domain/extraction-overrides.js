import { aggregateCaseProfile } from '../../client/extraction-shared.js'
import {
  parseOverrides, serializeOverrides, setFieldOverride, clearFieldOverride,
  markRowDeleted, unmarkRowDeleted, setSectionOrder, setRowOrder, centsTextOf,
  aggregateEffectiveProfile, effectiveProfileNotice,
} from '../../client/extraction-overrides.js'
import { fail } from './extraction-runner.js'

export const USER_PATCH_KEYS = ['fields', 'remove_fields', 'deleted_rows', 'restored_rows', 'row_order', 'hidden_sections', 'section_order']
const IDENTITY_KEYS = ['title', 'caseNo', 'party', 'owner', 'stage']
const WORKBENCH_KEYS = ['title', 'party', 'opponent', 'caseNo', 'owner', 'case_type', 'cause', 'court', 'our_role', 'opened_on', 'closed_on', 'case_status', 'amount_cents', 'agency_fee_cents', 'procedure_code', 'required_event_kinds', 'review_waiver_reason']
const ALLOWED_APPLY_KEYS = [...new Set([...IDENTITY_KEYS, ...WORKBENCH_KEYS])]

const rawProfileOf = (row) => { try { return JSON.parse(row?.raw_json || '{}') } catch { return { fields: [], gaps: ['raw_json 解析失败：以空画像处理（原件保留待修复）'] } } }
const isPlainObj = (v) => v && typeof v === 'object' && !Array.isArray(v)
const isStrArr = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')

export function buildProfileView(ctx, caseId) {
  const row = ctx.profileRow(caseId)
  if (row === undefined) return { caseId, present: false, effectiveProfile: null }
  const raw = rawProfileOf(row), overrides = parseOverrides(row?.overrides ?? '{}'), userOverrides = parseOverrides(row?.overrides_json ?? '{}')
  const aggregated = aggregateCaseProfile(raw, overrides)
  const known = new Set(aggregated.diff.ai.map((r) => r.path))
  for (const [key, value] of Object.entries(aggregated.effective)) {
    const delta = overrides[key]
    if (!delta) continue
    value.hidden = delta.hidden; value.order = delta.order
    if (delta.value === undefined) { value.value = aggregated.diff.ai.find((f) => f.path === key)?.value; value.origin = 'ai' }
    if (!known.has(key)) value.orphan = true
  }
  aggregated.report = raw.report; aggregated.coverage = raw.coverage; aggregated.stale = raw.basis && ctx.stale(caseId, raw.basis)
  const meta = { basisRevision: row.basis_revision ?? 0, revision: row.revision ?? 1, effectiveRevision: row.effective_revision, stale: aggregated.stale, basis: raw.basis ?? null }
  const effectiveProfile = aggregateEffectiveProfile(raw, userOverrides, meta)
  effectiveProfile.notice = effectiveProfileNotice(effectiveProfile)
  effectiveProfile.amountCents = raw.amountText !== undefined ? null : centsTextOf(effectiveProfile.scalars.amount?.value ?? effectiveProfile.scalars.claim_amount?.value ?? '')
  return { caseId, present: true, effectiveRevision: row.effective_revision, basisRevision: row.basis_revision ?? 0, revision: row.revision ?? 1, reportDocId: row.report_doc_id, ...aggregated, effectiveProfile }
}

function applyRowMapPatch(next, map, label, fn) {
  if (!isPlainObj(map)) throw fail(`${label} 须为对象`, 400)
  for (const [table, ids] of Object.entries(map)) {
    if (!isStrArr(ids)) throw fail(`${label}.${table} 须为实体 ID 数组`, 400)
    for (const id of ids) next = fn(next, table, id)
  }
  return next
}

export function applyUserOverridesPatch(ctx, caseId, patch = {}, expectedRevision) {
  const row = ctx.profileRow(caseId)
  if (row === undefined) throw fail('还没有画像抽取结果，不能写人工差量', 409)
  const revision = Number(expectedRevision)
  if (!Number.isSafeInteger(revision) || revision < 1) throw fail('需要读取时的画像版本（expectedRevision）', 400)
  if (!isPlainObj(patch)) throw fail('差量必须是对象', 400)
  for (const key of Object.keys(patch)) if (!USER_PATCH_KEYS.includes(key)) throw fail('人工差量包含未知字段：' + key, 400)
  let next = { ...parseOverrides(row?.overrides_json ?? '{}') }
  if (patch.fields !== undefined) {
    if (!isPlainObj(patch.fields)) throw fail('fields 须为对象', 400)
    for (const [path, value] of Object.entries(patch.fields)) {
      if (typeof path !== 'string' || !path.trim()) throw fail('字段路径无效', 400)
      if (value !== null && typeof value !== 'string') throw fail('字段值须为字符串或 null（清空）', 400)
      next = setFieldOverride(next, path, value === null ? null : value)
    }
  }
  if (patch.remove_fields !== undefined) {
    if (!isStrArr(patch.remove_fields)) throw fail('remove_fields 须为路径数组', 400)
    for (const path of patch.remove_fields) next = clearFieldOverride(next, path)
  }
  if (patch.deleted_rows !== undefined) next = applyRowMapPatch(next, patch.deleted_rows, 'deleted_rows', markRowDeleted)
  if (patch.restored_rows !== undefined) next = applyRowMapPatch(next, patch.restored_rows, 'restored_rows', unmarkRowDeleted)
  if (patch.row_order !== undefined) {
    if (!isPlainObj(patch.row_order)) throw fail('row_order 须为对象', 400)
    for (const [table, ids] of Object.entries(patch.row_order)) {
      if (!isStrArr(ids)) throw fail('row_order.' + table + ' 须为实体 ID 数组', 400)
      next = setRowOrder(next, table, ids)
    }
  }
  if (patch.hidden_sections !== undefined) {
    if (!isStrArr(patch.hidden_sections)) throw fail('hidden_sections 须为字符串数组', 400)
    next = { ...next, hidden_sections: [...patch.hidden_sections] }
  }
  if (patch.section_order !== undefined) {
    if (!isStrArr(patch.section_order)) throw fail('section_order 须为字符串数组', 400)
    next = setSectionOrder(next, patch.section_order)
  }
  const changed = ctx.cases.db.prepare('UPDATE case_extraction_profiles SET overrides_json = ?, effective_revision = effective_revision + 1, revision = revision + 1, updated_at = ? WHERE case_id = ? AND effective_revision = ?')
    .run(serializeOverrides(next), Date.now(), caseId, revision)
  if (changed.changes !== 1) throw fail('画像已被另一窗口修改，请刷新后核对再保存（revision_conflict）', 409)
  ctx.cases.appendAudit('case.profile.overrides', caseId, { kind: 'user_overrides', keys: Object.keys(patch), revision: revision + 1 })
  return buildProfileView(ctx, caseId)
}

export function applyLegacyOverrides(ctx, caseId, patchOverrides = {}, expectedRevision) {
  const row = ctx.profileRow(caseId)
  if (row === undefined) throw fail('还没有画像抽取结果，不能写人工差量', 409)
  if (!Number.isSafeInteger(Number(expectedRevision)) || Number(expectedRevision) < 1) throw fail('需要读取时的画像版本（expectedRevision）', 400)
  if (!isPlainObj(patchOverrides)) throw fail('差量必须是 {path: {value, note?}} 对象', 400)
  const merged = { ...parseOverrides(row?.overrides ?? '{}') }, known = new Set(rawProfileOf(row).fields.map((f) => f.path))
  for (const [path, entry] of Object.entries(patchOverrides)) {
    if (!known.has(path) && !Object.hasOwn(merged, path)) fail('字段路径不属于当前画像')
    if (entry === null) { delete merged[path]; continue }
    if (!entry || typeof entry !== 'object') fail('差量无效')
    const delta = { ...merged[path], at: Date.now() }
    if (entry.value !== undefined) {
      if (!String(entry.value).trim()) fail('人工值不能为空')
      delta.value = String(entry.value); delta.note = String(entry.note || '')
    }
    if (typeof entry.hidden === 'boolean') delta.hidden = entry.hidden
    if (Number.isSafeInteger(entry.order)) delta.order = entry.order
    merged[path] = delta
  }
  const result = ctx.cases.db.prepare('UPDATE case_extraction_profiles SET overrides = ?, effective_revision = effective_revision + 1, revision = revision + 1, updated_at = ? WHERE case_id = ? AND effective_revision = ?')
    .run(JSON.stringify(merged), Date.now(), caseId, Number(expectedRevision))
  if (result.changes !== 1) throw fail('画像已被另一窗口修改，请刷新后核对再保存（revision_conflict）', 409)
  ctx.cases.appendAudit('case.profile.overrides', caseId, { paths: Object.keys(patchOverrides), revision: Number(expectedRevision) + 1 })
  return buildProfileView(ctx, caseId)
}

export function applyProfileToCase(cases, workbench, caseId, fields = {}, expectedRevision) {
  const current = cases.get(caseId)
  if (current === undefined) throw fail(`案件不存在: ${caseId}`, 404)
  const patch = {}
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (!ALLOWED_APPLY_KEYS.includes(key)) throw fail(`主档回写只接受 ${ALLOWED_APPLY_KEYS.join('/')}，收到：${key}`, 400)
    if (key === 'amount_cents') {
      if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) patch[key] = value
      else {
        const text = String(value ?? '').trim(), cents = /^\d+$/.test(text) ? text : centsTextOf(text)
        if (cents === null) throw fail('标的额无法解析为精确整数分；未知留空不填 0', 400)
        const number = Number(cents)
        if (!Number.isSafeInteger(number)) throw fail('标的额超出现案件精确整数分范围', 400)
        patch[key] = number
      }
    } else patch[key] = String(value ?? '')
  }
  if (Object.keys(patch).length === 0) throw fail('没有要回写的主档字段', 400)
  const extended = Object.keys(patch).filter((k) => WORKBENCH_KEYS.includes(k) && k !== 'stage')
  if (!extended.length) {
    const saved = cases.update(caseId, patch, Number(expectedRevision))
    if (saved === undefined) throw fail(`案件不存在: ${caseId}`, 404)
    cases.appendAudit('case.profile.apply', caseId, { fields: Object.keys(patch), revision: saved.revision })
    return saved
  }
  if (typeof workbench?.save !== 'function') throw fail('主档扩展字段回写需要 workbench 公开写入口', 500)
  const base = {
    title: current.title || '', party: current.party || '', opponent: current.opponent || '', caseNo: current.caseNo || '', owner: current.owner || '',
    case_type: current.case_type || '', cause: current.cause || '', court: current.court || '', our_role: current.our_role || '',
    opened_on: current.opened_on || '', closed_on: current.closed_on || '', case_status: current.case_status || 'draft',
    amount_cents: Number(current.amount_cents || 0), agency_fee_cents: current.agency_fee_cents ?? '',
  }
  const { stage, ...patchWork } = patch
  let result = workbench.save({ ...base, ...patchWork, id: caseId, expectedRevision: Number(expectedRevision) }).case
  if (stage !== undefined) {
    const updated = cases.update(caseId, { stage }, result.revision)
    if (updated === undefined) throw fail(`案件不存在: ${caseId}`, 404)
    result = updated
  }
  cases.appendAudit('case.profile.apply', caseId, { fields: Object.keys(patch), revision: result.revision })
  return result
}
