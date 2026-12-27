import { NamedApiError, parseJsonSafe } from '../shared.js'
import { runImmediate } from './tx.js'
import { VALID_CATEGORIES, VALID_SIDES, rowToMaterial } from './materials-bind.js'

const COL_SPECS = [
  ['category', 'category'], ['side', 'side'], ['type', 'type'],
  ['authority', 'authority'], ['contentNote', 'content_note'], ['purposeNote', 'purpose_note'],
]

function applyTagsPatch(curMeta, patchTags) {
  const before = Array.isArray(curMeta.tags) ? [...curMeta.tags] : []
  if (patchTags === null) return { before, after: [] }
  if (Array.isArray(patchTags)) return { before, after: [...new Set(patchTags.map(String))] }
  if (patchTags && typeof patchTags === 'object' && typeof patchTags.op === 'string') {
    const op = patchTags.op.toUpperCase()
    const vals = Array.isArray(patchTags.values) ? patchTags.values.map(String) : []
    if (op === 'ADD') return { before, after: [...new Set([...before, ...vals])] }
    if (op === 'REMOVE') { const drop = new Set(vals); return { before, after: before.filter((t) => !drop.has(t)) } }
    if (op === 'SET') return { before, after: [...new Set(vals)] }
    throw new NamedApiError('validation_error', `不支持的 tags 操作: ${patchTags.op}`, 400)
  }
  return { before, after: before }
}

function applyPatchToRow(registry, row, patch) {
  const curMeta = parseJsonSafe(row.metadata_json, {}), nextMeta = { ...curMeta }
  delete nextMeta.password; delete nextMeta.pdfPassword
  const nextCols = {
    category: row.category, side: row.side, type: row.type, party_ids_json: row.party_ids_json,
    authority: row.authority, content_note: row.content_note, purpose_note: row.purpose_note,
  }
  const diff = {}
  const recordDiff = (field, before, after) => { if (JSON.stringify(before) !== JSON.stringify(after)) diff[field] = { before, after } }
  for (const [key, col] of COL_SPECS) {
    if (!(key in patch) || patch[key] === undefined) continue
    const after = patch[key] === null ? '' : String(patch[key])
    if (key === 'category' && !VALID_CATEGORIES.has(after)) throw new NamedApiError('validation_error', `非法 category: ${after}`, 400)
    if (key === 'side' && !VALID_SIDES.has(after)) throw new NamedApiError('validation_error', `非法 side: ${after}`, 400)
    recordDiff(key, row[col], after); nextCols[col] = after
  }
  if ('partyIds' in patch && patch.partyIds !== undefined) {
    const before = parseJsonSafe(row.party_ids_json, [])
    const after = patch.partyIds === null ? [] : (Array.isArray(patch.partyIds) ? [...new Set(patch.partyIds.map(String))] : before)
    if (after.length) {
      const allow = new Set((registry.cases.listParties(row.case_id) || []).map((p) => p.id))
      for (const pid of after) if (!allow.has(pid)) throw new NamedApiError('cross_case_party_rejected', `当事人 ${pid} 不属于案件 ${row.case_id}`, 400)
    }
    recordDiff('partyIds', before, after); nextCols.party_ids_json = JSON.stringify(after)
  }
  for (const key of ['dateFrom', 'dateTo', 'summary', 'receivedAt', 'sourceParty']) {
    if (!(key in patch) || patch[key] === undefined) continue
    const before = curMeta[key] ?? null, after = (patch[key] === null || patch[key] === '') ? null : String(patch[key])
    if (after === null) delete nextMeta[key]; else nextMeta[key] = after
    recordDiff(key, before, after)
  }
  for (const key of ['favorite', 'pendingReview']) {
    if (!(key in patch) || patch[key] === undefined) continue
    const before = Boolean(curMeta[key]), after = patch[key] === null ? false : Boolean(patch[key])
    nextMeta[key] = after; recordDiff(key, before, after)
  }
  if ('tags' in patch && patch.tags !== undefined) {
    const { before, after } = applyTagsPatch(curMeta, patch.tags)
    nextMeta.tags = after; recordDiff('tags', before, after)
  }
  return { nextCols, nextMeta, diff }
}

function writeRowPatch(s, row, expected, patch, now) {
  const { nextCols, nextMeta, diff } = applyPatchToRow(s.registry, row, patch)
  if (Object.keys(diff).length === 0) return { material: rowToMaterial(row), changed: false, diff: {} }
  const nextRev = expected + 1
  s.db.prepare(
    `UPDATE case_materials SET category = ?, side = ?, type = ?, party_ids_json = ?, authority = ?,
      content_note = ?, purpose_note = ?, metadata_json = ?, metadata_revision = ?, updated_at = ?
     WHERE id = ? AND metadata_revision = ?`,
  ).run(nextCols.category, nextCols.side, nextCols.type, nextCols.party_ids_json, nextCols.authority,
    nextCols.content_note, nextCols.purpose_note, JSON.stringify(nextMeta), nextRev, now, row.id, expected)
  s.registry.cases.appendAudit?.('case.material.metadata', row.id, {
    caseId: row.case_id, evidenceId: row.evidence_id, beforeRevision: expected, afterRevision: nextRev, diff,
  })
  return { material: rowToMaterial(s.db.prepare('SELECT * FROM case_materials WHERE id = ?').get(row.id)), changed: true, diff }
}

export function patchMaterialMetadataOp(s, id, patch = {}, expectedMetadataRevision) {
  if (!Number.isInteger(expectedMetadataRevision) || expectedMetadataRevision < 1) {
    throw new NamedApiError('expected_metadata_revision_required', 'expectedMetadataRevision 必传且须为正整数', 400)
  }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new NamedApiError('validation_error', 'patch 须为对象', 400)
  return runImmediate(s.db, () => {
    const key = String(id ?? '')
    const row = s.db.prepare('SELECT * FROM case_materials WHERE id = ?').get(key)
      || s.db.prepare('SELECT * FROM case_materials WHERE evidence_id = ?').get(key)
    if (!row) throw new NamedApiError('not_found', `材料不存在: ${id}`, 404)
    if (Number(row.metadata_revision) !== expectedMetadataRevision) {
      throw new NamedApiError('metadata_version_conflict', `材料元数据版本冲突（期望 ${expectedMetadataRevision}，当前 ${row.metadata_revision}）`, 409,
        { id: row.id, expectedMetadataRevision, currentMetadataRevision: Number(row.metadata_revision) })
    }
    return writeRowPatch(s, row, expectedMetadataRevision, patch, Date.now())
  })
}

export function batchPatchMetadataOp(s, ids = [], patch = {}, perItemExpected = {}, options = {}) {
  if (!Array.isArray(ids) || ids.length === 0) throw new NamedApiError('validation_error', 'ids 须为非空数组', 400)
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new NamedApiError('validation_error', 'patch 须为对象', 400)
  return runImmediate(s.db, () => {
    const rows = [], conflicts = []
    for (const rawId of ids) {
      const key = String(rawId ?? '')
      const row = s.db.prepare('SELECT * FROM case_materials WHERE id = ?').get(key)
        || s.db.prepare('SELECT * FROM case_materials WHERE evidence_id = ?').get(key)
      if (!row) { conflicts.push({ id: key, reason: 'not_found' }); continue }
      if (options.caseId && row.case_id !== options.caseId) { conflicts.push({ id: key, reason: 'cross_case_forbidden' }); continue }
      const expected = perItemExpected?.[key] ?? perItemExpected?.[row.id]
      if (!Number.isInteger(expected) || expected < 1) { conflicts.push({ id: row.id, reason: 'expected_metadata_revision_required' }); continue }
      if (Number(row.metadata_revision) !== expected) {
        conflicts.push({ id: row.id, reason: 'version_conflict', expectedMetadataRevision: expected, currentMetadataRevision: Number(row.metadata_revision) })
        continue
      }
      rows.push({ row, expected })
    }
    if (conflicts.length > 0) throw new NamedApiError('metadata_batch_conflict', `批改校验失败（${conflicts.length} 项），整批未修改`, 409, { conflicts })
    const now = Date.now(), updated = rows.map(({ row, expected }) => writeRowPatch(s, row, expected, patch, now))
    return { updated, count: updated.length, changedCount: updated.filter((u) => u.changed).length }
  })
}
