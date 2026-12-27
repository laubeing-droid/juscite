// Shelf metadata operations: template provenance, export destination, work product header, research report state.
import { nowIso, parseJsonObject } from '../shared/utils.js'
import { NamedApiError } from './cas-and-check.js'

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

const headerView = (sourceNote, confidentiality, legalStatus, updatedAt) => ({
  sourceNote, confidentiality, legalStatus,
  lines: [`来源：${sourceNote || '未登记'}`, `保密标记：${confidentiality}`, `法律地位：${legalStatus}`],
  autoPrivilegeAssertion: false, updatedAt,
})

function registerProvenance(db, templateId, provenance = {}) {
  const id = String(templateId || '').trim()
  if (!id) throw new NamedApiError('validation_error', 'templateId is required', 400)
  const p = isObj(provenance) ? provenance : {}, updatedAt = nowIso()
  const commit = String(p.commit ?? p.commit_pin ?? p.commitPin ?? '').trim()
  const author = String(p.author ?? '').trim(), license = String(p.license ?? '').trim()
  const acquiredVersion = String(p.acquiredVersion ?? p.acquired_version ?? p.version ?? '').trim()
  const source = String(p.source ?? '').trim(), attribution = String(p.attribution ?? '').trim()
  const redistributionGrant = String(p.redistributionGrant ?? p.redistribution_grant ?? '').trim()
  db.prepare(`INSERT INTO template_provenance (template_id, commit_pin, author, license, acquired_version, source, attribution, redistribution_grant, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(template_id) DO UPDATE SET commit_pin=excluded.commit_pin, author=excluded.author, license=excluded.license,
    acquired_version=excluded.acquired_version, source=excluded.source, attribution=excluded.attribution,
    redistribution_grant=excluded.redistribution_grant, updated_at=excluded.updated_at`)
    .run(id, commit, author, license, acquiredVersion, source, attribution, redistributionGrant, updatedAt)
  return { ok: true, templateId: id, provenance: { templateId: id, commit, author, license, acquiredVersion, source, attribution, redistributionGrant, updatedAt } }
}

function getProvenance(db, templateId) {
  const r = db.prepare('SELECT * FROM template_provenance WHERE template_id = ?').get(String(templateId || '').trim())
  return !r ? null : {
    templateId: r.template_id, commit: r.commit_pin, author: r.author, license: r.license,
    acquiredVersion: r.acquired_version, source: r.source, attribution: r.attribution,
    redistributionGrant: r.redistribution_grant, updatedAt: r.updated_at,
  }
}

function saveExportDestination(db, docId, input = {}) {
  const id = String(docId || '').trim()
  if (!id) throw new NamedApiError('validation_error', 'docId is required', 400)
  const destination = String(input?.destination ?? '').trim(), audience = String(input?.audience ?? '').trim()
  const confidentiality = String(input?.confidentiality ?? 'internal').trim() || 'internal'
  const confirmed = input?.confirmed === true ? 1 : 0, updatedAt = nowIso()
  db.prepare(`INSERT INTO export_destinations (doc_id, destination, audience, confidentiality, confirmed, auto_send, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(doc_id) DO UPDATE SET destination=excluded.destination, audience=excluded.audience,
    confidentiality=excluded.confidentiality, confirmed=excluded.confirmed, auto_send=0, updated_at=excluded.updated_at`)
    .run(id, destination, audience, confidentiality, confirmed, updatedAt)
  return { ok: true, docId: id, destination, audience, confidentiality, confirmed: Boolean(confirmed), promptRequired: !confirmed || !destination, autoSend: false, localDraftAllowed: true, updatedAt }
}

function getExportDestination(db, docId) {
  const r = db.prepare('SELECT * FROM export_destinations WHERE doc_id = ?').get(String(docId || '').trim())
  if (!r) return null
  const confirmed = Boolean(r.confirmed)
  return { docId: r.doc_id, destination: r.destination, audience: r.audience, confidentiality: r.confidentiality, confirmed, promptRequired: !confirmed || !r.destination, autoSend: false, localDraftAllowed: true, updatedAt: r.updated_at }
}

function applyWorkProductHeader(db, docId, input = {}) {
  const id = String(docId || '').trim()
  if (!id) throw new NamedApiError('validation_error', 'docId is required', 400)
  const defaultLegal = '该标记不自动成立特权，依所属法域另行判断'
  const sourceNote = String(input?.sourceNote ?? input?.source_note ?? '').trim()
  const confidentiality = String(input?.confidentiality ?? 'PRIVILEGED & CONFIDENTIAL').trim()
  const rawLegal = String(input?.legalStatus ?? input?.legal_status ?? '').trim()
  const legalStatus = rawLegal ? `${rawLegal}（${defaultLegal}）` : defaultLegal, updatedAt = nowIso()
  db.prepare(`INSERT INTO work_product_headers (doc_id, source_note, confidentiality, legal_status, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(doc_id) DO UPDATE SET source_note=excluded.source_note,
    confidentiality=excluded.confidentiality, legal_status=excluded.legal_status, updated_at=excluded.updated_at`)
    .run(id, sourceNote, confidentiality, legalStatus, updatedAt)
  return { ok: true, docId: id, header: headerView(sourceNote, confidentiality, legalStatus, updatedAt) }
}

function getWorkProductHeader(db, docId) {
  const r = db.prepare('SELECT * FROM work_product_headers WHERE doc_id = ?').get(String(docId || '').trim())
  return !r ? null : headerView(r.source_note, r.confidentiality, r.legal_status, r.updated_at)
}

function saveResearchReportState(db, input = {}) {
  const id = String(input?.docId ?? '').trim()
  if (!id) throw new NamedApiError('validation_error', 'docId is required', 400)
  const structureState = String(input?.structureState ?? 'partial').trim() || 'partial'
  const continueCount = Math.min(5, Math.max(0, Math.floor(Number(input?.continueCount ?? 0))))
  const rawScope = (input?.sourceScope && typeof input.sourceScope === 'object') ? input.sourceScope : {}
  const sourceScope = { ...rawScope, sourcesAssessed: false, officialVerificationSuppressed: false }, updatedAt = nowIso()
  db.prepare(`INSERT INTO research_report_states (doc_id, structure_state, continue_count, source_scope_json, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(doc_id) DO UPDATE SET structure_state=excluded.structure_state,
    continue_count=excluded.continue_count, source_scope_json=excluded.source_scope_json, updated_at=excluded.updated_at`)
    .run(id, structureState, continueCount, JSON.stringify(sourceScope), updatedAt)
  return { docId: id, structureState, continueCount, remainingRounds: Math.max(0, 5 - continueCount), sourceScope, updatedAt }
}

function getResearchReportState(db, docId) {
  const id = String(docId || '').trim()
  if (!id) return null
  const r = db.prepare('SELECT * FROM research_report_states WHERE doc_id = ?').get(id)
  if (!r) return null
  const sourceScope = { ...parseJsonObject(r.source_scope_json), sourcesAssessed: false }
  const count = Math.min(5, Math.max(0, Number(r.continue_count || 0)))
  return { docId: r.doc_id, structureState: r.structure_state, continueCount: count, remainingRounds: Math.max(0, 5 - count), sourceScope, updatedAt: r.updated_at }
}

export function createShelfMetadataOps(db) {
  return {
    registerProvenance: (id, p) => registerProvenance(db, id, p),
    getProvenance: (id) => getProvenance(db, id),
    saveExportDestination: (id, input) => saveExportDestination(db, id, input),
    getExportDestination: (id) => getExportDestination(db, id),
    applyWorkProductHeader: (id, input) => applyWorkProductHeader(db, id, input),
    getWorkProductHeader: (id) => getWorkProductHeader(db, id),
    saveResearchReportState: (input) => saveResearchReportState(db, input),
    getResearchReportState: (id) => getResearchReportState(db, id),
  }
}
