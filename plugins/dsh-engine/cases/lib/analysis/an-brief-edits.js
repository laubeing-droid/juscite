import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import { safeJson, tx } from './an-common.js'

/* ── P03-W14（A0953）：案件简报更正链（留痕更正、有条件撤销、稳定事实 ID、CAS）──
 * 来源登记见 plugins/dsh-engine/PROVENANCE.md（juscite-上游参考-261205-v0.3.24 无许可文件）。 */

export const BRIEF_EDIT_SOURCE_KINDS = Object.freeze({
  source_fact: '资料原文',
  statement: '当事人陈述',
  court_finding: '裁判认定',
  counsel_judgment: '律师判断',
})
const BRIEF_EDIT_CONTEXT_CHARS = 60
const BRIEF_EDIT_CORRECTED_CHARS = 160
const BRIEF_EDIT_NARROW_CHARS = 40
const BRIEF_EDIT_SHORT_CHARS = 16
const EDIT_COLS = 'id, brief_id, case_id, revision, base_revision, field_path, target_id, old_value, new_value, reason, source_kind, operator, status, action, supersedes, restored, context_before, context_after, created_at, updated_at'
const EDIT_INSERT_SQL = `INSERT INTO case_brief_edits(${EDIT_COLS}) VALUES(${Array(20).fill('?').join(',')})`

function briefTruncate(text, max) {
  const trimmed = String(text ?? '').trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`
}

function briefDiffMiddle(before, after) {
  const minLen = Math.min(before.length, after.length)
  let start = 0, end = 0
  while (start < minLen && before[start] === after[start]) start += 1
  while (end < minLen - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1
  return { changedBefore: before.slice(start, before.length - end), changedAfter: after.slice(start, after.length - end) }
}

function briefNarrowValueEdit(before, after, changedBefore, changedAfter) {
  if (!changedBefore || !changedAfter) return false
  if (changedBefore.length > BRIEF_EDIT_NARROW_CHARS || changedAfter.length > BRIEF_EDIT_NARROW_CHARS) return false
  if (!/\d/.test(changedBefore) || !/\d/.test(changedAfter)) return false
  const local = changedBefore.length * 2 <= before.length && changedAfter.length * 2 <= after.length
  const short = changedBefore.length <= BRIEF_EDIT_SHORT_CHARS && changedAfter.length <= BRIEF_EDIT_SHORT_CHARS
  return local || short
}

function briefSectionLabel(target) {
  const path = typeof target === 'string' ? target : String(target?.fieldPath ?? target?.field_path ?? '')
  if (path === 'summary') return '简报摘要'
  if (path.startsWith('timeline')) return '关键事实脉络'
  if (path.startsWith('sections')) return '简报条目'
  return '案件简报'
}

export function renderEditText(target, before, after, day) {
  const head = `【${briefSectionLabel(target)}】用户于 ${day} 直接修改`
  const b = String(before), a = String(after)
  const { changedBefore, changedAfter } = briefDiffMiddle(b, a)
  if (briefNarrowValueEdit(b, a, changedBefore, changedAfter)) {
    return `${head}：「${changedBefore}」应为「${changedAfter}」。所在条目：${briefTruncate(a, BRIEF_EDIT_CONTEXT_CHARS)}`
  }
  return `${head}为：${briefTruncate(a, BRIEF_EDIT_CORRECTED_CHARS)}（原表述：${briefTruncate(b, BRIEF_EDIT_CONTEXT_CHARS)}）`
}

export function findSupersedable(edits, targetId, currentText) {
  const needle = String(currentText ?? '').trim()
  return (Array.isArray(edits) ? edits : []).find((item) => {
    if (item?.status !== 'active') return false
    const id = item.targetId ?? item.target_id ?? item.target?.id
    const after = item.replaces?.after ?? item.newValue ?? item.new_value
    return id === targetId && String(after ?? '').trim() === needle
  }) ?? null
}

function resolveSectionField(content, match, path) {
  const sectionIndex = Number(match[1])
  if (!Array.isArray(content.sections) || sectionIndex >= content.sections.length) {
    reject('field_path_out_of_range', `field_path 下标越界：sections[${sectionIndex}] 不存在`, 422)
  }
  const section = content.sections[sectionIndex]
  if (match[2] === 'title') {
    if (typeof section.title !== 'string') reject('field_path_missing', `sections[${sectionIndex}].title 不是文本`, 422)
    return { targetId: path, context: () => ({ sectionIndex }), get: () => section.title, set: (v) => { section.title = v } }
  }
  const pointIndex = Number(match[3])
  if (!Array.isArray(section.points) || pointIndex >= section.points.length) {
    reject('field_path_out_of_range', `field_path 下标越界：sections[${sectionIndex}].points[${pointIndex}] 不存在`, 422)
  }
  const item = section.points[pointIndex]
  const readItem = () => (typeof item === 'string' ? item : (item && typeof item === 'object' && typeof item.text === 'string' ? item.text : null))
  if (readItem() === null) reject('field_path_missing', `sections[${sectionIndex}].points[${pointIndex}] 不是文本条目`, 422)
  return {
    targetId: path, context: () => ({ sectionIndex, sectionTitle: section.title, pointIndex }),
    get: readItem, set: (v) => { if (typeof item === 'string') section.points[pointIndex] = v; else item.text = v },
  }
}

function resolveBriefField(content, fieldPath) {
  if (typeof fieldPath !== 'string' || !fieldPath.trim()) reject('field_path_invalid', 'field_path 不能为空', 422)
  const path = fieldPath.trim()
  if (path === 'summary') {
    if (typeof content.summary !== 'string') reject('field_path_missing', '简报缺少 summary 文本', 422)
    return { targetId: 'summary', context: () => ({}), get: () => content.summary, set: (v) => { content.summary = v } }
  }
  const secMatch = /^sections\[(\d+)\]\.(title|points\[(\d+)\])$/.exec(path)
  if (secMatch) return resolveSectionField(content, secMatch, path)
  const tlMatch = /^timeline\[([^\]\s]+)\]\.([A-Za-z0-9_]+)$/.exec(path)
  if (tlMatch) {
    const [, factId, field] = tlMatch
    if (/^\d+$/.test(factId)) reject('timeline_index_forbidden', 'timeline 须用稳定事实 ID 定位，不能用排序下标', 422)
    if (!Array.isArray(content.timeline)) reject('field_path_out_of_range', '简报没有 timeline 条目', 422)
    const item = content.timeline.find((entry) => entry && entry.id === factId)
    if (!item) reject('timeline_fact_missing', `未找到时间线事实 ID：${factId}`, 404)
    if (typeof item[field] !== 'string') reject('field_path_missing', `timeline[${factId}].${field} 不是文本`, 422)
    return { targetId: `timeline:${factId}:${field}`, context: () => ({ factId, field, dateOrPeriod: item.dateOrPeriod ?? null }), get: () => item[field], set: (v) => { item[field] = v } }
  }
  reject('field_path_invalid', `无法识别的 field_path：${path}`, 422)
}

function initBriefEditsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_brief_edits(
    id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, case_id TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0, base_revision INTEGER NOT NULL DEFAULT 0,
    field_path TEXT NOT NULL, target_id TEXT NOT NULL DEFAULT '',
    old_value TEXT NOT NULL, new_value TEXT NOT NULL, reason TEXT NOT NULL,
    source_kind TEXT NOT NULL DEFAULT 'source_fact', operator TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active', action TEXT NOT NULL DEFAULT 'edit',
    supersedes TEXT, restored INTEGER NOT NULL DEFAULT 0,
    context_before TEXT NOT NULL DEFAULT '', context_after TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
  CREATE UNIQUE INDEX IF NOT EXISTS case_brief_edits_revision ON case_brief_edits(brief_id, revision);
  CREATE INDEX IF NOT EXISTS case_brief_edits_brief ON case_brief_edits(brief_id, created_at)`)
}

const headRevision = (db, briefId) => Number(db.prepare('SELECT COALESCE(MAX(revision), 0) AS revision FROM case_brief_edits WHERE brief_id = ?').get(briefId)?.revision ?? 0)

function briefRow(db, { briefId, caseId } = {}, { required = true } = {}) {
  let row
  if (typeof briefId === 'string' && briefId.trim()) row = db.prepare('SELECT * FROM case_briefings WHERE id = ?').get(briefId.trim())
  else if (typeof caseId === 'string' && caseId.trim()) row = db.prepare('SELECT * FROM case_briefings WHERE case_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(caseId.trim())
  if (!row) { if (!required) return null; reject('brief_missing', '尚未生成案件简报，无法更正', 404) }
  if (caseId && row.case_id !== caseId) reject('brief_not_in_case', '简报不属于该案件', 404)
  return row
}

function parseBriefContent(row) {
  let content
  try { content = JSON.parse(row.content_json) } catch { reject('brief_content_invalid', '简报正文不是可解析 JSON', 409) }
  if (!content || typeof content !== 'object' || Array.isArray(content)) reject('brief_content_invalid', '简报正文不是对象', 409)
  return content
}

const viewBriefEdit = (row) => ({
  id: row.id, briefId: row.brief_id, caseId: row.case_id, revision: row.revision, baseRevision: row.base_revision,
  fieldPath: row.field_path, targetId: row.target_id, oldValue: row.old_value, newValue: row.new_value,
  reason: row.reason, sourceKind: row.source_kind, sourceLabel: BRIEF_EDIT_SOURCE_KINDS[row.source_kind] ?? row.source_kind,
  operator: row.operator, status: row.status, action: row.action, supersedes: row.supersedes ?? null,
  restored: Boolean(row.restored), contextBefore: safeJson(row.context_before, {}), contextAfter: safeJson(row.context_after, {}),
  createdAt: row.created_at, updatedAt: row.updated_at,
})

function validateEditInput(input) {
  const briefId = input.briefId ?? input.brief_id, caseId = input.caseId ?? input.case_id
  const fieldPath = input.fieldPath ?? input.field_path, newValue = input.newValue ?? input.new_value ?? input.text
  const reason = input.reason, sourceKind = input.sourceKind ?? input.source_kind
  const expectedRevision = input.expectedRevision ?? input.expected_revision ?? input.baseRevision ?? input.base_revision
  const operator = String(input.operator ?? input.actor ?? '')
  if (!briefId && !caseId) reject('invalid_request', '需要 briefId 或 caseId', 400)
  if (typeof newValue !== 'string') reject('invalid_request', '修改后的内容须为文本', 400)
  const value = newValue.trim()
  if (!value) reject('invalid_request', '修改后的内容不能为空', 400)
  if (value.length > 4000) reject('invalid_request', '单条内容不能超过 4000 字', 400)
  if (typeof reason !== 'string' || !reason.trim()) reject('invalid_request', '更正须填写原因', 400)
  if (typeof sourceKind !== 'string' || !Object.hasOwn(BRIEF_EDIT_SOURCE_KINDS, sourceKind)) {
    reject('source_kind_required', '请选择更正来源：资料原文/当事人陈述/认定/律师判断', 400)
  }
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) reject('invalid_request', '更正须携带 expectedRevision 版本号', 400)
  return { briefId, caseId, fieldPath, value, reason: reason.trim(), sourceKind, expectedRevision, operator }
}

function applyManualBriefEdit(svc, input = {}) {
  const { briefId, caseId, fieldPath, value, reason, sourceKind, expectedRevision, operator } = validateEditInput(input)
  return tx(svc.db, () => {
    const row = briefRow(svc.db, { briefId, caseId })
    const content = parseBriefContent(row)
    const head = headRevision(svc.db, row.id)
    if (head !== expectedRevision) reject('brief_revision_conflict', '案件简报已有新版本，请刷新后重试', 409)
    const resolved = resolveBriefField(content, fieldPath), before = resolved.get()
    if (typeof before !== 'string') reject('field_path_missing', '目标位置不是文本', 422)
    if (before.trim() === value) return { changed: false, briefId: row.id, caseId: row.case_id, revision: head, edit: null }
    const rows = svc.db.prepare('SELECT * FROM case_brief_edits WHERE brief_id = ? ORDER BY revision ASC').all(row.id)
    const previous = findSupersedable(rows.map(viewBriefEdit), resolved.targetId, before)
    const nextRevision = head + 1, id = randomUUID(), stampIso = svc.stamp()
    resolved.set(value)
    if (svc.db.prepare('UPDATE case_briefings SET content_json = ? WHERE id = ?').run(JSON.stringify(content), row.id).changes !== 1) {
      reject('brief_write_failed', '简报主档未更新', 409)
    }
    if (previous && svc.db.prepare('UPDATE case_brief_edits SET status = ?, updated_at = ? WHERE id = ? AND brief_id = ? AND status = ?').run('superseded', stampIso, previous.id, row.id, 'active').changes !== 1) {
      reject('brief_revision_conflict', '更正链已变化，请刷新后重试', 409)
    }
    const ctx = resolved.context?.() ?? {}
    svc.db.prepare(EDIT_INSERT_SQL).run(
      id, row.id, row.case_id, nextRevision, expectedRevision, fieldPath, resolved.targetId, before, value,
      reason, sourceKind, operator, 'active', 'edit', previous ? previous.id : null, 0,
      JSON.stringify({ fieldPath, targetId: resolved.targetId, ...ctx, value: before }),
      JSON.stringify({ fieldPath, targetId: resolved.targetId, ...ctx, value }), stampIso, stampIso,
    )
    const editRow = svc.db.prepare('SELECT * FROM case_brief_edits WHERE id = ?').get(id)
    return { changed: true, briefId: row.id, caseId: row.case_id, revision: nextRevision, baseRevision: expectedRevision, supersedes: previous ? previous.id : null, edit: viewBriefEdit(editRow) }
  })
}

function revokeManualBriefCorrection(svc, input = {}) {
  const correctionId = input.correctionId ?? input.correction_id ?? input.id
  const briefId = input.briefId ?? input.brief_id, caseId = input.caseId ?? input.case_id
  const expectedRevision = input.expectedRevision ?? input.expected_revision ?? input.baseRevision ?? input.base_revision
  const operator = String(input.operator ?? input.actor ?? '')
  if (typeof correctionId !== 'string' || !correctionId.trim()) reject('invalid_request', '需要 correctionId', 400)
  if (!briefId && !caseId) reject('invalid_request', '需要 briefId 或 caseId', 400)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) reject('invalid_request', '撤销须携带 expectedRevision 版本号', 400)
  return tx(svc.db, () => {
    const row = briefRow(svc.db, { briefId, caseId })
    const edit = svc.db.prepare('SELECT * FROM case_brief_edits WHERE id = ? AND brief_id = ?').get(correctionId.trim(), row.id)
    if (!edit) reject('correction_missing', '该更正已不存在', 404)
    if (edit.action !== 'edit') reject('correction_invalid', '只能撤销更正记录', 409)
    if (edit.status === 'revoked') reject('correction_revoked', '该更正已撤销', 409)
    const head = headRevision(svc.db, row.id)
    if (head !== expectedRevision) reject('brief_revision_conflict', '案件简报已有新版本，请刷新后重试', 409)
    const content = parseBriefContent(row), resolved = resolveBriefField(content, edit.field_path), current = resolved.get()
    const restored = typeof current === 'string' && current.trim() === String(edit.new_value).trim()
    const restoredText = restored ? edit.old_value : null
    if (restored) {
      resolved.set(edit.old_value)
      if (svc.db.prepare('UPDATE case_briefings SET content_json = ? WHERE id = ?').run(JSON.stringify(content), row.id).changes !== 1) reject('brief_write_failed', '简报主档未更新', 409)
    }
    const stampIso = svc.stamp(), nextRevision = head + 1, opId = randomUUID()
    if (svc.db.prepare('UPDATE case_brief_edits SET status = ?, updated_at = ? WHERE id = ? AND brief_id = ?').run('revoked', stampIso, edit.id, row.id).changes !== 1) reject('brief_revision_conflict', '更正链已变化，请刷新后重试', 409)
    const currentText = typeof current === 'string' ? current : ''
    const nextText = restored && restoredText !== null ? restoredText : currentText
    const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : 'user-revoked'
    svc.db.prepare(EDIT_INSERT_SQL).run(
      opId, row.id, row.case_id, nextRevision, expectedRevision, edit.field_path, edit.target_id, currentText, nextText,
      reason, edit.source_kind, operator, 'applied', 'revoke', edit.id, restored ? 1 : 0,
      JSON.stringify({ fieldPath: edit.field_path, previousRevision: edit.revision, value: currentText }),
      JSON.stringify({ fieldPath: edit.field_path, restored, notOverwritten: !restored }), stampIso, stampIso,
    )
    const correction = svc.db.prepare('SELECT * FROM case_brief_edits WHERE id = ?').get(edit.id)
    const operation = svc.db.prepare('SELECT * FROM case_brief_edits WHERE id = ?').get(opId)
    return { revoked: true, restored, restoredText, notOverwritten: !restored, briefId: row.id, revision: nextRevision, correction: viewBriefEdit(correction), operation: viewBriefEdit(operation) }
  })
}

function listBriefEdits(svc, input = {}) {
  const row = briefRow(svc.db, { briefId: input.briefId ?? input.brief_id, caseId: input.caseId ?? input.case_id }, { required: false })
  if (!row) return { brief: null, headRevision: 0, edits: [], chain: [], sourceKinds: BRIEF_EDIT_SOURCE_KINDS }
  const edits = svc.db.prepare('SELECT * FROM case_brief_edits WHERE brief_id = ? ORDER BY revision ASC, rowid ASC').all(row.id).map(viewBriefEdit)
  const supersededBy = new Map(), revokedBy = new Map()
  for (const item of edits) {
    if (!item.supersedes) continue
    if (item.action === 'edit') supersededBy.set(item.supersedes, item.id)
    if (item.action === 'revoke') revokedBy.set(item.supersedes, item.id)
  }
  const chain = edits.filter((i) => i.action === 'edit').map((i) => ({ ...i, supersededBy: supersededBy.get(i.id) ?? null, revokedBy: revokedBy.get(i.id) ?? null }))
  const head = headRevision(svc.db, row.id)
  return { brief: { id: row.id, caseId: row.case_id, revision: head, createdAt: row.created_at, content: parseBriefContent(row) }, headRevision: head, edits, chain, sourceKinds: BRIEF_EDIT_SOURCE_KINDS }
}

export function createAnalysisService({ db, docs, now = () => Date.now() } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createAnalysisService 需要 db')
  initBriefEditsSchema(db)
  const stamp = () => {
    const value = typeof now === 'function' ? now() : now
    return new Date(typeof value === 'string' ? value : (value ?? Date.now())).toISOString()
  }
  const svc = { db, docs, stamp }
  return {
    applyManualBriefEdit: (input) => applyManualBriefEdit(svc, input),
    revokeManualBriefCorrection: (input) => revokeManualBriefCorrection(svc, input),
    listBriefEdits: (input) => listBriefEdits(svc, input),
    renderEditText,
    findSupersedable,
    docs,
    sourceKinds: BRIEF_EDIT_SOURCE_KINDS,
  }
}
