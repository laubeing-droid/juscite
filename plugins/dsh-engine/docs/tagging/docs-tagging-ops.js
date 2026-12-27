import { randomUUID } from 'node:crypto'

export const DOMAIN = 'document'

export class TagApiError extends Error {
  constructor(code, message, status = 400, extra = undefined) {
    super(message)
    this.code = code
    this.status = status
    this.extra = extra
  }
}

export function withTx(db, fn) {
  if (db.isTransaction) return fn()
  db.exec('BEGIN IMMEDIATE')
  try { const out = fn(); db.exec('COMMIT'); return out }
  catch (error) { try { if (db.isTransaction) db.exec('ROLLBACK') } catch {} throw error }
}

export function rowToDef(db, row) {
  const valueRows = db.prepare('SELECT id, value, status, created_at FROM tag_def_values WHERE tag_id = ? AND domain = ? ORDER BY created_at ASC, rowid ASC').all(row.id, DOMAIN)
  const activeValues = valueRows.filter((v) => v.status === 'active').map((v) => v.value)
  const retiredValues = valueRows.filter((v) => v.status !== 'active').map((v) => v.value)
  let fallbackValues = []
  try { const p = JSON.parse(row.values_json || '[]'); if (Array.isArray(p)) fallbackValues = p.map(String) } catch {}
  return {
    domain: row.domain, id: row.id, name: row.name, kind: row.kind,
    values: valueRows.length ? activeValues : fallbackValues, retiredValues,
    options: valueRows.map((v) => ({ id: v.id, value: v.value, status: v.status })),
    status: row.status, createdAt: Number(row.created_at),
  }
}

export function syncValuesJson(db, tagId) {
  const active = db.prepare("SELECT value FROM tag_def_values WHERE tag_id = ? AND domain = ? AND status = 'active' ORDER BY created_at ASC, rowid ASC").all(tagId, DOMAIN).map((r) => r.value)
  db.prepare('UPDATE tag_defs SET values_json = ? WHERE id = ? AND domain = ?').run(JSON.stringify(active), tagId, DOMAIN)
  return active
}

export function createTagDefOp(db, { name, kind, values = [] } = {}) {
  const cleanName = typeof name === 'string' ? name.trim() : ''
  if (!cleanName) throw new TagApiError('validation_error', '标签名称不能为空', 400)
  if (kind !== 'boolean' && kind !== 'enum') throw new TagApiError('validation_error', `不支持的标签类型: ${kind}`, 400)
  const rawValues = kind === 'enum' ? (Array.isArray(values) ? values.map(String) : []) : []
  if (kind === 'enum' && rawValues.some((v) => v === '')) throw new TagApiError('validation_error', '枚举标签值不能为空字符串', 400)
  const uniqueValues = [...new Set(rawValues)]
  return withTx(db, () => {
    const existing = db.prepare('SELECT * FROM tag_defs WHERE domain = ? AND name = ?').get(DOMAIN, cleanName)
    if (existing) {
      if (existing.kind !== kind) throw new TagApiError('tag_kind_conflict', `同域标签「${cleanName}」已存在为 ${existing.kind}，不得同时定义为 ${kind}`, 409, { domain: DOMAIN, name: cleanName, existingKind: existing.kind, requestedKind: kind })
      throw new TagApiError('tag_already_exists', `同域标签「${cleanName}」已存在`, 409, { domain: DOMAIN, id: existing.id, name: cleanName, kind: existing.kind })
    }
    const id = `tag_${randomUUID()}`, now = Date.now()
    db.prepare('INSERT INTO tag_defs (id, domain, name, kind, values_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, DOMAIN, cleanName, kind, JSON.stringify(uniqueValues), 'active', now)
    const insVal = db.prepare('INSERT OR IGNORE INTO tag_def_values (id, tag_id, domain, value, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    for (const val of uniqueValues) insVal.run(`tv_${randomUUID()}`, id, DOMAIN, val, 'active', now)
    return rowToDef(db, db.prepare('SELECT * FROM tag_defs WHERE id = ?').get(id))
  })
}

export function setTagOp(db, { entityId, tagId, value, source = 'manual', actor = '' } = {}) {
  const docId = typeof entityId === 'string' ? entityId.trim() : ''
  if (!docId) throw new TagApiError('validation_error', 'entityId 不能为空', 400)
  if (!db.prepare("SELECT id FROM documents WHERE id = ? AND deleted_at = ''").get(docId)) throw new TagApiError('not_found', `文书不存在: ${docId}`, 404)
  return withTx(db, () => {
    const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
    if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
    let storedValue = null
    if (def.kind !== 'boolean') {
      if (value === undefined || value === null || String(value) === '') {
        db.prepare('DELETE FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?').run(DOMAIN, docId, def.id)
        return { domain: DOMAIN, entityId: docId, tagId: def.id, cleared: true }
      }
      storedValue = String(value)
      if (!db.prepare("SELECT 1 FROM tag_def_values WHERE tag_id = ? AND domain = ? AND value = ? AND status = 'active'").get(def.id, DOMAIN, storedValue)) {
        throw new TagApiError('invalid_tag_value', `值「${storedValue}」不在标签「${def.name}」的允许值集合内`, 400, { tagId: def.id, value: storedValue })
      }
    }
    const prev = db.prepare('SELECT * FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?').get(DOMAIN, docId, def.id)
    const now = Date.now(), cleanSource = source === 'auto' ? 'auto' : 'manual'
    if (prev) db.prepare('UPDATE tag_assignments SET value = ?, source = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(storedValue, cleanSource, String(actor ?? ''), now, prev.id)
    else db.prepare('INSERT INTO tag_assignments (id, domain, entity_id, tag_id, value, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(`ta_${randomUUID()}`, DOMAIN, docId, def.id, storedValue, cleanSource, String(actor ?? ''), now)
    return { domain: DOMAIN, entityId: docId, tagId: def.id, tagName: def.name, kind: def.kind, value: storedValue, source: cleanSource, previousValue: prev ? prev.value : undefined, previousSource: prev ? prev.source : undefined, updatedAt: now }
  })
}

export function renameTagDefOp(db, { tagId, newName, mode } = {}) {
  const cleanName = typeof newName === 'string' ? newName.trim() : ''
  if (!cleanName) throw new TagApiError('validation_error', '新标签名称不能为空', 400)
  return withTx(db, () => {
    const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
    if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
    const clash = db.prepare('SELECT id, kind FROM tag_defs WHERE domain = ? AND name = ? AND id <> ?').get(DOMAIN, cleanName, def.id)
    if (clash) throw new TagApiError('tag_name_conflict', `同域已存在标签「${cleanName}」`, 409, { existingId: clash.id })
    const affectedCount = Number(db.prepare('SELECT COUNT(*) AS n FROM tag_assignments WHERE domain = ? AND tag_id = ?').get(DOMAIN, def.id).n)
    if (!mode) return { preview: true, domain: DOMAIN, tagId: def.id, oldName: def.name, newName: cleanName, affectedCount }
    if (mode !== 'update' && mode !== 'retire') throw new TagApiError('validation_error', `无效的 mode: ${mode}（须为 'update' 或 'retire'）`, 400)
    db.prepare('UPDATE tag_defs SET name = ?, status = ? WHERE id = ? AND domain = ?').run(cleanName, mode === 'retire' ? 'retired' : 'active', def.id, DOMAIN)
    return { updated: true, domain: DOMAIN, tagId: def.id, oldName: def.name, name: cleanName, mode, affectedCount, owners: [{ domain: DOMAIN, updated: mode === 'update' ? affectedCount : 0, retained: mode === 'retire' ? affectedCount : 0 }] }
  })
}

export function retireTagValueOp(db, { tagId, value, mode, replacement } = {}) {
  const val = value === undefined || value === null ? '' : String(value)
  if (!val) throw new TagApiError('validation_error', 'value 不能为空', 400)
  return withTx(db, () => {
    const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
    if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
    const affectedRows = db.prepare('SELECT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ? AND value = ?').all(DOMAIN, def.id, val)
    const affectedCount = affectedRows.length
    if (!mode) return { preview: true, domain: DOMAIN, tagId: def.id, value: val, affectedCount }
    if (mode !== 'update' && mode !== 'retire') throw new TagApiError('validation_error', `无效的 mode: ${mode}（须为 'update' 或 'retire'）`, 400)
    db.prepare("UPDATE tag_def_values SET status = 'retired' WHERE tag_id = ? AND domain = ? AND value = ?").run(def.id, DOMAIN, val)
    let updatedCount = 0, orphanCount = affectedCount
    if (mode === 'update' && replacement !== undefined && replacement !== null && String(replacement) !== '') {
      const rep = String(replacement)
      if (!db.prepare("SELECT 1 FROM tag_def_values WHERE tag_id = ? AND domain = ? AND value = ? AND status = 'active'").get(def.id, DOMAIN, rep)) {
        throw new TagApiError('invalid_tag_value', `替换值「${rep}」不在允许值集合内`, 400)
      }
      updatedCount = db.prepare('UPDATE tag_assignments SET value = ?, updated_at = ? WHERE domain = ? AND tag_id = ? AND value = ?').run(rep, Date.now(), DOMAIN, def.id, val).changes
      orphanCount = 0
    }
    syncValuesJson(db, def.id)
    return { domain: DOMAIN, tagId: def.id, value: val, mode, retired: true, updatedCount, orphanCount, orphanEntityIds: orphanCount ? affectedRows.map((r) => r.entity_id) : [], owners: [{ domain: DOMAIN, updated: updatedCount, orphanCount }] }
  })
}

export function queryByTagsOp(db, { conds = [], mode = 'OR' } = {}) {
  const topMode = String(mode || 'OR').toUpperCase() === 'AND' ? 'AND' : 'OR'
  if (!Array.isArray(conds) || conds.length === 0) return { domain: DOMAIN, mode: topMode, entityIds: [], count: 0, items: [] }
  const sets = []
  for (const cond of conds) {
    if (!cond || typeof cond !== 'object' || !cond.tagId) continue
    const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(cond.tagId), DOMAIN)
    if (!def) { sets.push(new Set()); continue }
    const rawVals = cond.values ?? cond.value
    if (def.kind === 'boolean' || rawVals === undefined || rawVals === null || (Array.isArray(rawVals) && rawVals.length === 0)) {
      sets.push(new Set(db.prepare('SELECT DISTINCT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ?').all(DOMAIN, def.id).map((r) => r.entity_id)))
    } else {
      const vals = Array.isArray(rawVals) ? rawVals.map(String) : [String(rawVals)]
      const rows = db.prepare(`SELECT DISTINCT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ? AND value IN (${vals.map(() => '?').join(',')})`).all(DOMAIN, def.id, ...vals)
      sets.push(new Set(rows.map((r) => r.entity_id)))
    }
  }
  let result = new Set()
  if (sets.length > 0) {
    if (topMode === 'AND') {
      result = new Set(sets[0])
      for (let i = 1; i < sets.length; i++) for (const id of result) if (!sets[i].has(id)) result.delete(id)
    } else for (const s of sets) for (const id of s) result.add(id)
  }
  const entityIds = [...result].sort()
  const items = entityIds.map((entityId) => ({
    entityId,
    tags: db.prepare(`SELECT a.tag_id AS tagId, d.name AS tagName, d.kind, a.value, a.source,
      CASE WHEN d.kind = 'enum' AND NOT EXISTS (SELECT 1 FROM tag_def_values v WHERE v.tag_id = a.tag_id AND v.value = a.value AND v.status = 'active') THEN 1 ELSE 0 END AS orphan
      FROM tag_assignments a JOIN tag_defs d ON d.id = a.tag_id WHERE a.domain = ? AND a.entity_id = ? ORDER BY d.name ASC`).all(DOMAIN, entityId).map((r) => ({ ...r, orphan: Boolean(r.orphan) })),
  }))
  return { domain: DOMAIN, mode: topMode, entityIds, count: entityIds.length, items }
}
