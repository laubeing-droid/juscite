import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NamedApiError, parseJsonSafe } from '../shared.js'
import { runImmediate } from './tx.js'

export const VALID_CATEGORIES = new Set(['', 'party', 'non_party', 'our', 'opponent', 'court'])
export const VALID_SIDES = new Set(['', 'party', 'non_party', 'our', 'opponent', 'court'])

function assertSafeSeg(raw, label) {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s || s.length > 160 || s.includes('..') || /[\\/\0]/.test(s)) {
    throw new NamedApiError('validation_error', `${label} 非法或为空`, 400)
  }
  return s
}

export function rowToMaterial(row, extra = {}) {
  const meta = parseJsonSafe(row.metadata_json, {})
  // 永远不在列表/事件/返回 DTO 中带出任何 password 字段
  const { password: _p, pdfPassword: _pp, ...safeMeta } = (meta && typeof meta === 'object') ? meta : {}
  return {
    id: row.id, caseId: row.case_id, evidenceId: row.evidence_id,
    category: row.category, side: row.side, type: row.type,
    partyIds: parseJsonSafe(row.party_ids_json, []), authority: row.authority,
    groupOrder: Number(row.group_order), contentNote: row.content_note, purposeNote: row.purpose_note,
    metadata: safeMeta, tags: Array.isArray(safeMeta.tags) ? safeMeta.tags : [],
    favorite: Boolean(safeMeta.favorite), dateFrom: safeMeta.dateFrom ?? null, dateTo: safeMeta.dateTo ?? null,
    summary: safeMeta.summary ?? '', pendingReview: Boolean(safeMeta.pendingReview),
    receivedAt: safeMeta.receivedAt ?? null, sourceParty: safeMeta.sourceParty ?? '',
    locked: Boolean(safeMeta.locked), metadataRevision: Number(row.metadata_revision),
    source: row.source, createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    ...extra,
  }
}

export function caseEvidenceDir(s, caseId) {
  const safeCase = assertSafeSeg(caseId, 'caseId')
  if (s.evPaths?.caseRoot) return join(s.evPaths.caseRoot, 'cases', safeCase, 'evidence')
  if (s.evidenceStore.dbPath) return join(dirname(s.evidenceStore.dbPath), 'juscite.evidence.board', 'cases', safeCase, 'evidence')
  return join(process.cwd(), 'evidence', safeCase)
}

export function resolveEvidenceDiskPath(s, evRow) {
  if (!evRow) return null
  const ref = s.db.prepare('SELECT canonical_path FROM material_file_refs WHERE evidence_id = ?').get(evRow.id)
  if (ref?.canonical_path) return ref.canonical_path
  const local = join(caseEvidenceDir(s, evRow.caseId), evRow.fileName)
  if (existsSync(local)) return local
  // 兼容跨案共享原件（按 sha256 反查）
  if (evRow.sha256) {
    const other = s.db.prepare('SELECT canonical_path FROM material_file_refs WHERE sha256 = ? LIMIT 1').get(evRow.sha256)
    if (other?.canonical_path) return other.canonical_path
    for (const candidate of s.evidenceStore.db.prepare('SELECT case_id, file_name FROM evidence WHERE sha256 = ?').all(evRow.sha256)) {
      const p = join(caseEvidenceDir(s, candidate.case_id), candidate.file_name)
      if (existsSync(p)) return p
    }
  }
  return local
}

export function isFileMissing(s, evRow) {
  const p = resolveEvidenceDiskPath(s, evRow)
  return !p || !existsSync(p)
}

function normalizeBindItems(s, cleanCaseId, items) {
  const partyAllow = new Set((s.registry.cases.listParties(cleanCaseId) || []).map((p) => p.id))
  return items.map((item, idx) => {
    if (!item || typeof item !== 'object') throw new NamedApiError('validation_error', `items[${idx}] 必须为对象`, 400)
    const evidenceId = typeof item.evidenceId === 'string' ? item.evidenceId.trim() : ''
    if (!evidenceId) throw new NamedApiError('validation_error', `items[${idx}].evidenceId 不能为空`, 400)
    const ev = s.evidenceStore.get(evidenceId)
    if (!ev) throw new NamedApiError('not_found', `证据不存在: ${evidenceId}`, 404)
    if (ev.caseId !== cleanCaseId) {
      throw new NamedApiError('cross_case_evidence_rejected', `证据 ${evidenceId} 不属于案件 ${cleanCaseId}`, 400,
        { evidenceId, evidenceCaseId: ev.caseId, caseId: cleanCaseId })
    }
    const category = typeof item.category === 'string' ? item.category.trim() : ''
    if (!VALID_CATEGORIES.has(category)) throw new NamedApiError('validation_error', `非法材料大类 category: ${category}`, 400)
    const side = typeof item.side === 'string' ? item.side.trim() : 'party'
    if (!VALID_SIDES.has(side)) throw new NamedApiError('validation_error', `非法立场 side: ${side}`, 400)
    const partyIds = Array.isArray(item.partyIds) ? item.partyIds.map(String) : []
    for (const pid of partyIds) {
      if (!partyAllow.has(pid)) {
        throw new NamedApiError('cross_case_party_rejected', `当事人 ${pid} 不属于案件 ${cleanCaseId}，已整批拒绝`, 400,
          { partyId: pid, caseId: cleanCaseId, itemIndex: idx })
      }
    }
    return {
      evidenceId, category, side,
      type: typeof item.type === 'string' ? item.type.trim() : '',
      partyIds: [...new Set(partyIds)],
      authority: typeof item.authority === 'string' ? item.authority.trim() : '',
      groupOrder: Number.isInteger(item.groupOrder) ? item.groupOrder : null,
      contentNote: typeof item.contentNote === 'string' ? item.contentNote : '',
      purposeNote: typeof item.purposeNote === 'string' ? item.purposeNote : '',
      source: typeof item.source === 'string' && item.source.trim() ? item.source.trim() : 'manual',
      metadata: (item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)) ? item.metadata : null,
    }
  })
}

export function bindMaterialsOp(s, caseId, items = []) {
  const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
  if (!s.registry.cases.get(cleanCaseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  if (!Array.isArray(items) || items.length === 0) throw new NamedApiError('validation_error', 'bind materials 需要非空 items 数组', 400)
  const normalized = normalizeBindItems(s, cleanCaseId, items)
  return runImmediate(s.db, () => {
    const now = Date.now(), saved = []
    let maxOrder = Number(s.db.prepare('SELECT COALESCE(MAX(group_order), 0) AS m FROM case_materials WHERE case_id = ?').get(cleanCaseId).m)
    for (const item of normalized) {
      const existing = s.db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, item.evidenceId)
      if (existing) {
        const nextOrder = item.groupOrder !== null ? item.groupOrder : Number(existing.group_order)
        const curMeta = parseJsonSafe(existing.metadata_json, {})
        const nextMeta = item.metadata ? { ...curMeta, ...item.metadata } : curMeta
        delete nextMeta.password; delete nextMeta.pdfPassword
        s.db.prepare(`UPDATE case_materials SET category = ?, side = ?, type = ?, party_ids_json = ?, authority = ?,
          group_order = ?, content_note = ?, purpose_note = ?, metadata_json = ?, updated_at = ? WHERE id = ?`)
          .run(item.category, item.side, item.type, JSON.stringify(item.partyIds), item.authority,
            nextOrder, item.contentNote || existing.content_note, item.purposeNote || existing.purpose_note, JSON.stringify(nextMeta), now, existing.id)
        saved.push(rowToMaterial(s.db.prepare('SELECT * FROM case_materials WHERE id = ?').get(existing.id)))
      } else {
        const id = `mat_${randomUUID()}`, nextOrder = item.groupOrder !== null ? item.groupOrder : ++maxOrder
        const safeMeta = item.metadata ? { ...item.metadata } : {}
        delete safeMeta.password; delete safeMeta.pdfPassword
        s.db.prepare(`INSERT INTO case_materials (id, case_id, evidence_id, category, side, type, party_ids_json, authority, group_order,
          content_note, purpose_note, metadata_json, metadata_revision, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
          .run(id, cleanCaseId, item.evidenceId, item.category, item.side, item.type, JSON.stringify(item.partyIds),
            item.authority, nextOrder, item.contentNote, item.purposeNote, JSON.stringify(safeMeta), item.source, now, now)
        saved.push(rowToMaterial(s.db.prepare('SELECT * FROM case_materials WHERE id = ?').get(id)))
      }
    }
    s.registry.cases.appendAudit?.('case.material.bind', cleanCaseId, { count: saved.length, ids: saved.map((m) => m.id) })
    return { caseId: cleanCaseId, materials: saved, count: saved.length }
  })
}

export function reorderGroupsOp(s, caseId, orderedIds = []) {
  const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
  if (!s.registry.cases.get(cleanCaseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) throw new NamedApiError('validation_error', 'orderedIds 必须为非空数组', 400)
  return runImmediate(s.db, () => {
    const now = Date.now(), updated = []
    orderedIds.forEach((rawId, index) => {
      const id = String(rawId ?? '').trim()
      const row = s.db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND id = ?').get(cleanCaseId, id)
        || s.db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, id)
      if (!row) throw new NamedApiError('not_found', `材料不属于案件 ${cleanCaseId}: ${id}`, 404, { id, caseId: cleanCaseId })
      const nextOrder = index + 1
      s.db.prepare('UPDATE case_materials SET group_order = ?, updated_at = ? WHERE id = ?').run(nextOrder, now, row.id)
      updated.push({ id: row.id, evidenceId: row.evidence_id, groupOrder: nextOrder })
    })
    return { caseId: cleanCaseId, order: updated }
  })
}

export function unlinkMaterialOp(s, caseId, materialIdOrEvidenceId) {
  const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
  const key = typeof materialIdOrEvidenceId === 'string' ? materialIdOrEvidenceId.trim() : ''
  if (!key) throw new NamedApiError('validation_error', 'materialId/evidenceId 不能为空', 400)
  const mat = s.db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND (id = ? OR evidence_id = ?)').get(cleanCaseId, key, key)
  const evId = mat ? mat.evidence_id : key, ev = s.evidenceStore.get(evId)
  if (!mat && !ev) throw new NamedApiError('not_found', `材料关联不存在: ${key}`, 404)
  const sha = ev?.sha256 ?? null, diskPath = ev ? resolveEvidenceDiskPath(s, ev) : null
  return runImmediate(s.db, () => {
    s.db.prepare('DELETE FROM case_volume_items WHERE evidence_id = ? AND volume_id IN (SELECT id FROM case_volumes WHERE case_id = ?)').run(evId, cleanCaseId)
    if (mat) s.db.prepare('DELETE FROM case_materials WHERE id = ?').run(mat.id)
    s.db.prepare('DELETE FROM material_file_refs WHERE evidence_id = ?').run(evId)
    if (ev && ev.caseId === cleanCaseId) s.evidenceStore.delete(ev.id)
    let removedPhysicalFile = false
    if (sha && diskPath) {
      const remaining = Number(s.evidenceStore.db.prepare('SELECT COUNT(*) AS n FROM evidence WHERE sha256 = ?').get(sha).n)
      if (remaining === 0 && existsSync(diskPath)) { rmSync(diskPath, { force: true }); removedPhysicalFile = true }
    }
    s.registry.cases.appendAudit?.('case.material.unlink', mat?.id ?? evId, { caseId: cleanCaseId, evidenceId: evId, sha256: sha, removedPhysicalFile })
    return { unlinked: true, caseId: cleanCaseId, evidenceId: evId, removedPhysicalFile }
  })
}

export function listMaterialsViewOp(s, caseId, filters = {}) {
  const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
  const rows = s.db.prepare('SELECT * FROM case_materials WHERE case_id = ? ORDER BY group_order ASC, created_at ASC, id ASC').all(cleanCaseId)
  const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500), offset = Math.max(Number(filters.offset) || 0, 0)
  const matched = []
  for (const row of rows) {
    const ev = s.evidenceStore.get(row.evidence_id)
    const mat = rowToMaterial(row, {
      evidenceName: ev?.name ?? '', evidenceRevision: ev?.revision ?? null,
      sha256: ev?.sha256 ?? null, missingFile: !ev || isFileMissing(s, ev),
    })
    if (filters.partyId && !mat.partyIds.includes(String(filters.partyId))) continue
    if (filters.category && mat.category !== String(filters.category)) continue
    if (filters.side && mat.side !== String(filters.side)) continue
    if (filters.type && mat.type !== String(filters.type)) continue
    if (filters.dateFrom && (!mat.dateFrom || mat.dateFrom < String(filters.dateFrom))) continue
    if (filters.dateTo && (!mat.dateTo || mat.dateTo > String(filters.dateTo))) continue
    if (filters.pendingOnly && !mat.pendingReview) continue
    matched.push(mat)
  }
  const page = matched.slice(offset, offset + limit)
  return { caseId: cleanCaseId, view: filters.view || 'default', materials: page, total: matched.length, limit, offset, hasMore: offset + page.length < matched.length }
}
