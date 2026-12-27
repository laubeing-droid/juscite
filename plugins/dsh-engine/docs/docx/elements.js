// P07-W14（A0962）：文书要素与要素-证据关联（doc_elements / doc_element_sources）。
import { randomUUID } from 'node:crypto'
import { nowIso } from '../shared/utils.js'

const elementError = (code, message, status = 400) => Object.assign(new Error(message), { code, reasonCode: code, docsStatus: status })

const elementSourceView = row => ({
  id: row.id, elementId: row.element_id, evId: row.ev_id, fid: row.fid, caseId: row.case_id,
  page: row.page === null || row.page === undefined ? null : Number(row.page), blockId: row.block_id,
  purpose: row.purpose, excerpt: row.excerpt, sourceType: row.source_type,
  confirmedBy: row.confirmed_by || '', confirmedAt: row.confirmed_at || '',
  createdAt: row.created_at, updatedAt: row.updated_at,
})

const elementView = (row, sources) => ({
  id: row.element_id, documentId: row.document_id, elementKey: row.element_key,
  revision: Number(row.revision), originRevision: Number(row.origin_revision),
  section: row.section, targetId: row.target_id, value: row.value, aiExcerpt: row.ai_excerpt,
  classification: row.classification, confirmed: row.confirmed === 1,
  confirmedBy: row.confirmed_by || '', confirmedAt: row.confirmed_at || '',
  needsReview: row.needs_review === 1, stale: Number(row.revision) !== undefined && row.needs_review === 1,
  sources: sources.map(elementSourceView), sourceCount: sources.length,
  createdAt: row.created_at, updatedAt: row.updated_at,
})

export function initDocElementsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_elements (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, element_id TEXT NOT NULL,
    element_key TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL, origin_revision INTEGER NOT NULL,
    section TEXT NOT NULL DEFAULT '', target_id TEXT NOT NULL DEFAULT '',
    value TEXT NOT NULL DEFAULT '', ai_excerpt TEXT NOT NULL DEFAULT '',
    classification TEXT NOT NULL DEFAULT '', confirmed INTEGER NOT NULL DEFAULT 0,
    confirmed_by TEXT NOT NULL DEFAULT '', confirmed_at TEXT NOT NULL DEFAULT '',
    needs_review INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_elements_document_element ON doc_elements(document_id, element_id);
    CREATE TABLE IF NOT EXISTS doc_element_sources (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, element_id TEXT NOT NULL,
    ev_id TEXT NOT NULL DEFAULT '', fid TEXT NOT NULL DEFAULT '', case_id TEXT NOT NULL DEFAULT '',
    page INTEGER, block_id TEXT NOT NULL DEFAULT '', purpose TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '', source_type TEXT NOT NULL DEFAULT '',
    confirmed_by TEXT NOT NULL DEFAULT '', confirmed_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_doc_element_sources_element ON doc_element_sources(document_id, element_id);`)
}

function validateElementSources(document, sourceRows) {
  for (const item of sourceRows ?? []) {
    if (!item || typeof item !== 'object') throw elementError('element_source_invalid', '证据来源项须为对象', 400)
    const caseId = String(item.caseId ?? item.case_id ?? '').trim()
    if (document.case_id && caseId !== '' && caseId !== document.case_id) {
      throw elementError('element_evidence_case_mismatch', `证据 ${String(item.evId ?? item.ev_id ?? item.fid ?? '')} 属于案件 ${caseId}，与文书案件 ${document.case_id} 不一致：拒绝跨案关联`, 403)
    }
    if (item.page !== undefined && item.page !== null && item.page !== '' && (!Number.isSafeInteger(Number(item.page)) || Number(item.page) < 1)) {
      throw elementError('element_source_invalid', '证据来源页码须为 1 起整数', 400)
    }
  }
}

function upsertElementSources(db, documentId, elementId, sourceRows, replaceSources, now, elementSourcesOf) {
  const kept = new Set()
  for (const item of sourceRows ?? []) {
    const evId = String(item.evId ?? item.ev_id ?? '').trim(), fid = String(item.fid ?? '').trim()
    const page = item.page === undefined || item.page === null || item.page === '' ? null : Number(item.page)
    const blockId = String(item.blockId ?? item.block_id ?? '').trim()
    let row = item.id ? db.prepare('SELECT * FROM doc_element_sources WHERE document_id=? AND element_id=? AND id=?').get(documentId, elementId, String(item.id)) : undefined
    if (!row) {
      row = db.prepare('SELECT * FROM doc_element_sources WHERE document_id=? AND element_id=? AND ev_id=? AND fid=? AND block_id=? AND COALESCE(page,-1)=COALESCE(?,-1) ORDER BY created_at, id LIMIT 1')
        .get(documentId, elementId, evId, fid, blockId, page)
    }
    const itemConfirmedBy = String(item.confirmedBy ?? item.confirmed_by ?? '').trim()
    if (row) {
      db.prepare('UPDATE doc_element_sources SET ev_id=?, fid=?, case_id=?, page=?, block_id=?, purpose=?, excerpt=?, source_type=?, confirmed_by=?, confirmed_at=?, updated_at=? WHERE id=?').run(
        evId || row.ev_id, fid || row.fid, String(item.caseId ?? item.case_id ?? '').trim() || row.case_id,
        page === null ? row.page : page, blockId || row.block_id,
        item.purpose === undefined ? row.purpose : String(item.purpose ?? ''),
        (item.excerpt ?? item.content) === undefined ? row.excerpt : String(item.excerpt ?? item.content ?? ''),
        (item.sourceType ?? item.source_type) === undefined ? row.source_type : String(item.sourceType ?? item.source_type ?? ''),
        itemConfirmedBy || row.confirmed_by, itemConfirmedBy ? now : row.confirmed_at, now, row.id,
      )
      kept.add(row.id)
    } else {
      const sourceId = `dels-${randomUUID()}`
      db.prepare('INSERT INTO doc_element_sources (id, document_id, element_id, ev_id, fid, case_id, page, block_id, purpose, excerpt, source_type, confirmed_by, confirmed_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
        sourceId, documentId, elementId, evId, fid, String(item.caseId ?? item.case_id ?? '').trim(), page, blockId,
        String(item.purpose ?? ''), String(item.excerpt ?? item.content ?? ''), String(item.sourceType ?? item.source_type ?? ''),
        itemConfirmedBy, itemConfirmedBy ? now : '', now, now,
      )
      kept.add(sourceId)
    }
  }
  if (replaceSources === true) {
    for (const row of elementSourcesOf(documentId, elementId)) if (!kept.has(row.id)) db.prepare('DELETE FROM doc_element_sources WHERE id=?').run(row.id)
  }
}

function doUpsertElement({ db, documentOf, elementSourcesOf }, input = {}) {
  const document = documentOf(input.documentId ?? input.document_id)
  const expectedRevision = input.expectedRevision ?? input.expected_revision
  if (expectedRevision !== undefined && expectedRevision !== null && expectedRevision !== '' && Number(expectedRevision) !== Number(document.revision)) {
    throw elementError('element_revision_conflict', `要素版本冲突：预期 r${expectedRevision}，当前 r${document.revision}；未写入`, 409)
  }
  const revision = Number(document.revision), explicitId = String(input.elementId ?? input.element_id ?? '').trim(), elementKey = String(input.elementKey ?? input.element_key ?? '').trim()
  let existing = explicitId ? db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_id=?').get(document.id, explicitId) : undefined
  if (!existing && !explicitId && elementKey !== '') existing = db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_key=? ORDER BY created_at, id LIMIT 1').get(document.id, elementKey)
  const elementId = existing ? existing.element_id : (explicitId || `el-${randomUUID()}`)
  if (existing && existing.element_key !== '' && elementKey !== '' && existing.element_key !== elementKey && explicitId) {
    const clash = db.prepare('SELECT element_id FROM doc_elements WHERE document_id=? AND element_key=? AND element_id<>?').get(document.id, elementKey, elementId)
    if (clash) throw elementError('element_key_conflict', `要素键 ${elementKey} 已属于另一要素 ${clash.element_id}`, 409)
  }
  const confirmedBy = String(input.confirmedBy ?? input.confirmed_by ?? '').trim()
  const wantsConfirm = input.confirmed === true || input.isConfirmed === true, wantsUnconfirm = input.confirmed === false || input.isConfirmed === false
  if (wantsConfirm && !confirmedBy) throw elementError('element_confirmation_actor_required', '确认要素需要律师 confirmedBy；模型摘录不自动勾确认', 400)
  const sourceRows = Array.isArray(input.sources) ? input.sources : null
  validateElementSources(document, sourceRows)
  const now = nowIso()
  const confirmed = wantsConfirm ? 1 : wantsUnconfirm ? 0 : (existing ? Number(existing.confirmed) : 0)
  const confirmedAt = wantsConfirm ? now : wantsUnconfirm ? '' : (existing ? existing.confirmed_at : '')
  const confirmedByStore = wantsConfirm ? confirmedBy : wantsUnconfirm ? '' : (existing ? existing.confirmed_by : '')
  const pick = (v, prev) => (v === undefined ? (existing ? prev : '') : String(v ?? ''))
  db.exec('SAVEPOINT doc_elements_write')
  try {
    if (existing) {
      db.prepare('UPDATE doc_elements SET element_key=?, revision=?, section=?, target_id=?, value=?, ai_excerpt=?, classification=?, confirmed=?, confirmed_by=?, confirmed_at=?, needs_review=0, updated_at=? WHERE document_id=? AND element_id=?')
        .run(elementKey || existing.element_key, revision, pick(input.section, existing.section), pick(input.targetId ?? input.target_id, existing.target_id), pick(input.value, existing.value), pick(input.aiExcerpt ?? input.ai_excerpt, existing.ai_excerpt), pick(input.classification, existing.classification), confirmed, confirmedByStore, confirmedAt, now, document.id, elementId)
    } else {
      db.prepare('INSERT INTO doc_elements (id, document_id, element_id, element_key, revision, origin_revision, section, target_id, value, ai_excerpt, classification, confirmed, confirmed_by, confirmed_at, needs_review, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)')
        .run(`dspe-${randomUUID()}`, document.id, elementId, elementKey, revision, revision, pick(input.section, ''), pick(input.targetId ?? input.target_id, ''), pick(input.value, ''), pick(input.aiExcerpt ?? input.ai_excerpt, ''), pick(input.classification, ''), confirmed, confirmedByStore, confirmedAt, now, now)
    }
    upsertElementSources(db, document.id, elementId, sourceRows, input.replaceSources, now, elementSourcesOf)
    db.exec('RELEASE doc_elements_write')
  } catch (error) {
    try { db.exec('ROLLBACK TO doc_elements_write') } catch {}
    try { db.exec('RELEASE doc_elements_write') } catch {}
    throw error
  }
  const row = db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_id=?').get(document.id, elementId)
  return { ok: true, element: elementView(row, elementSourcesOf(document.id, elementId)) }
}

export function createDocElementsOps({ db, documentOf }) {
  const elementSourcesOf = (documentId, elementId) => db.prepare('SELECT * FROM doc_element_sources WHERE document_id=? AND element_id=? ORDER BY created_at, id').all(documentId, elementId)
  return {
    listElements(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const requested = input.revision === undefined || input.revision === null || input.revision === '' ? Number(document.revision) : Number(input.revision)
      if (!Number.isSafeInteger(requested) || requested < 1) throw elementError('element_revision_not_found', '要素读取版本无效', 404)
      if (requested === Number(document.revision)) {
        db.prepare('UPDATE doc_elements SET needs_review=1, confirmed=0, updated_at=? WHERE document_id=? AND revision<>? AND (needs_review=0 OR confirmed=1)').run(nowIso(), document.id, document.revision)
      } else if (!db.prepare('SELECT revision FROM doc_versions WHERE document_id=? AND revision=?').get(document.id, requested)) {
        throw elementError('element_revision_not_found', `该文书不存在版本 r${requested}`, 404)
      }
      const rows = db.prepare('SELECT * FROM doc_elements WHERE document_id=? ORDER BY origin_revision, created_at, id').all(document.id)
        .filter(row => (requested === Number(document.revision) ? true : Number(row.origin_revision) <= requested))
      return {
        ok: true, documentId: document.id, revision: requested, currentRevision: Number(document.revision),
        staleCount: rows.filter(r => r.needs_review === 1 && Number(r.revision) !== Number(document.revision)).length,
        items: rows.map(r => elementView(r, elementSourcesOf(document.id, r.element_id))),
      }
    },
    upsertElement: (input = {}) => doUpsertElement({ db, documentOf, elementSourcesOf }, input),
    deleteElement(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const expectedRevision = input.expectedRevision ?? input.expected_revision
      if (expectedRevision !== undefined && expectedRevision !== null && expectedRevision !== '' && Number(expectedRevision) !== Number(document.revision)) {
        throw elementError('element_revision_conflict', `要素版本冲突：预期 r${expectedRevision}，当前 r${document.revision}；未删除`, 409)
      }
      const elementId = String(input.elementId ?? input.element_id ?? '').trim()
      if (!db.prepare('SELECT * FROM doc_elements WHERE document_id=? AND element_id=?').get(document.id, elementId)) throw elementError('element_not_found', `要素 ${elementId} 不存在`, 404)
      db.exec('SAVEPOINT doc_elements_delete')
      try {
        const removed = db.prepare('DELETE FROM doc_element_sources WHERE document_id=? AND element_id=?').run(document.id, elementId).changes
        db.prepare('DELETE FROM doc_elements WHERE document_id=? AND element_id=?').run(document.id, elementId)
        db.exec('RELEASE doc_elements_delete')
        return { ok: true, deleted: true, elementId, deletedSources: Number(removed) }
      } catch (error) {
        try { db.exec('ROLLBACK TO doc_elements_delete') } catch {}
        try { db.exec('RELEASE doc_elements_delete') } catch {}
        throw error
      }
    },
  }
}
