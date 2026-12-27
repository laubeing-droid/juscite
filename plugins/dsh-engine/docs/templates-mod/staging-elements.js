import { fail, nowIso } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'

export function ensureElementStagingSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS element_field_stagings (
    id TEXT PRIMARY KEY, template_id TEXT NOT NULL DEFAULT '', template_name TEXT NOT NULL DEFAULT '',
    case_id TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'staged',
    fields_json TEXT NOT NULL DEFAULT '[]', missing_json TEXT NOT NULL DEFAULT '[]',
    projection_json TEXT NOT NULL DEFAULT '{}', generation_request_json TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
}

function normalizeStagingFields(templateFields) {
  const list = Array.isArray(templateFields) ? templateFields
    : Array.isArray(templateFields?.fields) ? templateFields.fields
      : Object.entries(templateFields?.properties ?? {}).map(([key, prop]) => ({ key, label: prop?.title || key, required: false }))
  return list.map((raw, i) => ({
    key: String(raw?.key ?? raw?.name ?? `field_${i + 1}`),
    label: String(raw?.label ?? raw?.title ?? raw?.key ?? `字段 ${i + 1}`),
    required: raw?.required === true,
  }))
}

function normalizeSource(source) {
  if (!source || typeof source !== 'object') return { id: '', revision: null, page: null, quote: '' }
  return {
    id: String(source.id ?? source.source_id ?? source.material_id ?? source.fid ?? ''),
    revision: source.revision === undefined || source.revision === null ? null : Number(source.revision),
    page: source.page === undefined || source.page === null ? null : Number(source.page),
    quote: String(source.quote ?? source.excerpt ?? ''),
  }
}

function collectProjectionCandidates(projection) {
  const provided = new Map()
  const accept = (key, raw) => {
    if (key === undefined || key === null || key === '') return
    const rec = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { value: raw }
    if (rec.confirmed === true) return
    const value = rec.value === undefined || rec.value === null ? '' : String(rec.value).trim()
    if (value === '' || provided.has(String(key))) return
    provided.set(String(key), {
      value, source: normalizeSource(rec.source ?? rec),
      original_value: rec.original_value !== undefined ? String(rec.original_value) : value,
      confidence: Number.isFinite(Number(rec.confidence)) ? Number(rec.confidence) : null,
      confidence_source: rec.confidence !== undefined && rec.confidence !== null ? 'model_self_report' : null,
    })
  }
  if (projection.values && typeof projection.values === 'object' && !Array.isArray(projection.values)) {
    for (const [k, v] of Object.entries(projection.values)) accept(k, v)
  }
  if (Array.isArray(projection.candidates)) for (const item of projection.candidates) accept(item?.key ?? item?.field ?? item?.field_key, item)
  if (Array.isArray(projection.selectedMaterials)) for (const item of projection.selectedMaterials) accept(item?.field_key ?? item?.key, item)
  return provided
}

export function stageElementFields(db, templateFields, caseProjection = {}, options = {}) {
  ensureElementStagingSchema(db)
  const fields = normalizeStagingFields(templateFields)
  const projection = caseProjection && typeof caseProjection === 'object' ? caseProjection : {}
  const provided = collectProjectionCandidates(projection)
  const allFields = fields.map((spec) => {
    const hit = provided.get(spec.key)
    return hit
      ? { key: spec.key, label: spec.label, required: spec.required, status: 'candidate', value: hit.value, candidate_value: hit.value, original_value: hit.original_value, source: hit.source, confidence: hit.confidence, confidence_source: hit.confidence_source, confirmed: false, reviewed: false }
      : { key: spec.key, label: spec.label, required: spec.required, status: 'missing', value: '', candidate_value: '', original_value: '', source: null, confidence: null, confidence_source: null, confirmed: false, reviewed: false }
  })
  const candidates = allFields.filter((r) => r.status === 'candidate')
  const missing = allFields.filter((r) => r.status === 'missing').map((r) => ({ key: r.key, label: r.label, required: r.required }))
  const missingRequired = missing.filter((r) => r.required).map((r) => r.label)
  const now = nowIso(), id = newId('element-stage')
  const templateId = String(options.templateId ?? options.mbid ?? projection.mbid ?? projection.templateId ?? '')
  const templateName = String(options.templateName ?? options.name ?? projection.name ?? templateId)
  const caseId = String(options.caseId ?? options.case_id ?? projection.caseId ?? projection.case_id ?? '')
  const revision = Number.isSafeInteger(Number(options.revision ?? projection.revision)) ? Number(options.revision ?? projection.revision) : 1
  db.prepare(`INSERT INTO element_field_stagings (id, template_id, template_name, case_id, revision, status, fields_json, missing_json, projection_json, generation_request_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'staged', ?, ?, ?, '', ?, ?)`)
    .run(id, templateId, templateName, caseId, revision, JSON.stringify(allFields), JSON.stringify(missing),
      JSON.stringify({ stance: projection.stance ?? '', summary: projection.summary ?? '', materialCount: Array.isArray(projection.selectedMaterials) ? projection.selectedMaterials.length : 0 }), now, now)
  return {
    ok: true, stagingId: id, id, status: 'staged', templateId, templateName, caseId, revision,
    fields: allFields, candidates, missing, missing_keys: missing.map((r) => r.key), missing_required: missingRequired,
    counts: { total: allFields.length, candidates: candidates.length, missing: missing.length },
    unconfirmed: true, written_to_document: false,
  }
}

const mapStagingRow = (row, withProjection) => ({
  id: row.id, templateId: row.template_id, templateName: row.template_name, caseId: row.case_id,
  revision: row.revision, status: row.status, fields: JSON.parse(row.fields_json || '[]'),
  missing: JSON.parse(row.missing_json || '[]'),
  ...(withProjection ? { projection: JSON.parse(row.projection_json || '{}') } : {}),
  generationRequest: row.generation_request_json ? JSON.parse(row.generation_request_json) : null,
  created_at: row.created_at, updated_at: row.updated_at,
})

export function getElementStaging(db, id) {
  ensureElementStagingSchema(db)
  const row = db.prepare('SELECT * FROM element_field_stagings WHERE id = ?').get(String(id || ''))
  return row ? mapStagingRow(row, true) : null
}

export function listElementStaging(db, query = {}) {
  ensureElementStagingSchema(db)
  const clauses = [], params = []
  if (query.templateId || query.template_id || query.mbid) {
    clauses.push('template_id = ?'); params.push(String(query.templateId ?? query.template_id ?? query.mbid))
  }
  if (query.caseId || query.case_id) { clauses.push('case_id = ?'); params.push(String(query.caseId ?? query.case_id)) }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  return db.prepare(`SELECT * FROM element_field_stagings ${where} ORDER BY created_at DESC, rowid DESC LIMIT 100`).all(...params)
    .map((r) => mapStagingRow(r, false))
}

export function cancelElementStaging(db, id) {
  ensureElementStagingSchema(db)
  const row = db.prepare('SELECT * FROM element_field_stagings WHERE id = ?').get(String(id || ''))
  if (!row) fail('要素预填暂存记录不存在', 404)
  if (row.status === 'confirmed') fail('已确认的要素预填不可取消', 409)
  db.prepare("UPDATE element_field_stagings SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), row.id)
  return { ok: true, id: row.id, status: 'cancelled' }
}

function collectConfirmations(input) {
  const list = []
  if (Array.isArray(input?.confirmations)) list.push(...input.confirmations)
  else if (input?.values && typeof input.values === 'object' && !Array.isArray(input.values)) {
    for (const [key, value] of Object.entries(input.values)) list.push({ key, value, confirmed: true })
  } else if (input?.fields && typeof input.fields === 'object' && !Array.isArray(input.fields)) {
    for (const [key, value] of Object.entries(input.fields)) list.push({ key, ...(value && typeof value === 'object' ? value : { value, confirmed: true }) })
  }
  if (Array.isArray(input?.unconfirmed)) for (const key of input.unconfirmed) list.push({ key, confirmed: false })
  return list
}

function applyConfirmations(fields, confirmations) {
  const byKey = new Map(fields.map((item) => [item.key, item]))
  const rejectEmpty = []
  for (const entry of confirmations) {
    const key = String(entry?.key ?? entry?.field ?? ''), field = byKey.get(key)
    if (!field) continue
    if (entry?.confirmed !== true) {
      if (entry?.confirmed === false) { field.confirmed = false; field.status = field.candidate_value ? 'candidate' : 'missing'; field.value = '' }
      continue
    }
    const raw = entry?.value !== undefined ? entry.value : field.candidate_value
    const value = raw === undefined || raw === null ? '' : String(raw).trim()
    if (value === '') {
      rejectEmpty.push(key); field.confirmed = false; field.status = field.candidate_value ? 'candidate' : 'missing'; field.value = ''
      continue
    }
    field.value = value; field.confirmed = true; field.reviewed = true; field.status = 'confirmed'
    if (entry?.value !== undefined) field.confirmed_value = value
    if (entry?.source && typeof entry.source === 'object') field.source = normalizeSource(entry.source)
  }
  return rejectEmpty
}

export function confirmStagedFields(db, id, input = {}) {
  ensureElementStagingSchema(db)
  const row = db.prepare('SELECT * FROM element_field_stagings WHERE id = ?').get(String(id || ''))
  if (!row) fail('要素预填暂存记录不存在', 404)
  if (row.status === 'cancelled') fail('该要素预填已取消，不能确认', 409)
  const expected = input?.expected_revision ?? input?.revision
  if (expected !== undefined && expected !== null && Number(expected) !== Number(row.revision)) {
    fail('要素预填暂存版本已变化，请重新读取后再确认', 409, 'revision_conflict')
  }
  const fields = JSON.parse(row.fields_json || '[]').map((item) => ({ ...item }))
  const rejectEmpty = applyConfirmations(fields, collectConfirmations(input))
  const isConfirmed = (f) => f.confirmed === true && String(f.value ?? '').trim() !== ''
  const missing = fields.filter((f) => !isConfirmed(f)).map((f) => ({ key: f.key, label: f.label, required: f.required }))
  const missingRequired = missing.filter((r) => r.required).map((r) => r.label)
  const values = Object.fromEntries(fields.filter(isConfirmed).map((f) => [f.key, f.value]))
  const complete = missing.length === 0, status = complete ? 'confirmed' : 'partial'
  const generationRequest = {
    templateId: row.template_id, templateName: row.template_name, caseId: row.case_id, values,
    missing_keys: missing.map((i) => i.key), missing_labels: missing.map((i) => i.label),
    missing_required: missingRequired, complete, confirmed_only: true,
  }
  db.prepare('UPDATE element_field_stagings SET status=?, fields_json=?, missing_json=?, generation_request_json=?, updated_at=? WHERE id=?')
    .run(status, JSON.stringify(fields), JSON.stringify(missing), JSON.stringify(generationRequest), nowIso(), row.id)
  return {
    ok: true, stagingId: row.id, status, fields, values, confirmed: Object.keys(values).length,
    missing, missing_keys: missing.map((i) => i.key), missing_required: missingRequired,
    complete, generationRequest, rejected_empty: rejectEmpty, written_to_document: false,
  }
}
