/** Conflict check, professional resolution, and firm-wide conflict scan for CasesRegistryStore. */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from '../shared.js'
import {
  ROLES, SEVERITY_RANK, bumpForIdMatch, matchKey, nameMatchKeys, nameMatchLevel,
  normalizeIdNumber, pickSeverity, reasonOfHit, severityOfNameHit,
} from './conflict-rules.js'
import { rowToConflict } from './helpers.js'

export const CONFLICT_QUERY_ROLE = 'OPPOSING_PARTY'
export const toStoredPartyRole = (role) => (ROLES.includes(role) ? { storedRole: role, roleRaw: null } : { storedRole: 'OTHER', roleRaw: role })

function matchOneCandidate(queryName, queryRole, queryId, queryType, options, detailed, name, clientId, subject, storedRole, caseRow, sourceId) {
  const profile = subject?.profile || {}, credit = profile.entityType !== 'person' && profile.creditCode
  const known = { value: normalizeIdNumber(credit || profile.idNumber || ''), type: credit ? 'credit_code' : profile.idType || '' }
  const differentTypes = Boolean(queryType && known.type && queryType !== known.type)
  const idMatch = Boolean(detailed && queryId && known.value === queryId && !differentTypes)
  const m = nameMatchLevel(queryName, name) || (idMatch ? { level: 'EXACT', ratio: 1 } : null)
  if (!m) return null
  const severity = idMatch ? bumpForIdMatch(pickSeverity(queryRole, storedRole)) : severityOfNameHit(m.level, queryRole, storedRole)
  const identity = options.clientId && clientId && options.clientId === clientId ? { status: 'same', basis: 'registered_client_id' }
    : idMatch ? { status: 'same', basis: 'identifier_text' }
      : queryId && known.value && !differentTypes ? { status: 'different', basis: 'different_identifier_text' }
        : { status: 'unknown', basis: differentTypes ? 'different_document_types' : 'name_only' }
  const classification = caseRow && ['closed', 'archived'].includes(caseRow.case_status) ? 'historical'
    : caseRow?.case_status === 'active' && identity.status === 'same' && SEVERITY_RANK[severity] >= SEVERITY_RANK.HIGH ? 'direct' : 'unknown'
  return {
    matchLevel: m.level, matchedRatio: m.ratio, severity,
    reason: reasonOfHit({ matchedField: idMatch ? 'idNumber' : 'name', matchLevel: m.level, matchedRatio: m.ratio, storedRole }),
    ...(detailed ? { sourceId, clientId: clientId || '', matchedField: idMatch ? 'idNumber' : 'name', identity, classification, caseStatus: caseRow?.case_status || '', caseTitle: caseRow?.title || '', authority_status: 'UNKNOWN' } : {}),
  }
}

export function checkConflictImpl(store, queryName, rosterNames, options = {}) {
  const detailed = options.detailed === true, queryRole = options.queryRole || CONFLICT_QUERY_ROLE
  const subjects = (store.access?.team ? [] : rosterNames).map((v) => (typeof v === 'string' ? { name: v } : v))
  const subjectsById = new Map(subjects.filter((s) => s.id).map((s) => [s.id, s]))
  const queryId = normalizeIdNumber(options.idNumber || ''), queryType = options.idType || '', hits = []
  const partyRows = store.access?.team
    ? store.db.prepare('SELECT p.* FROM case_parties p JOIN case_organizations o ON p.case_id=o.case_id WHERE o.org=? ORDER BY p.created_at,p.id').all(store.access.state().actor.organizationId)
    : store.db.prepare('SELECT id,name,case_id,role,client_name,client_id FROM case_parties ORDER BY created_at ASC,id').all()
  for (const row of partyRows) {
    const { storedRole, roleRaw } = toStoredPartyRole(row.role)
    const matched = matchOneCandidate(queryName, queryRole, queryId, queryType, options, detailed, row.name, row.client_id, subjectsById.get(row.client_id), storedRole, detailed ? store.get(row.case_id) : null, row.id)
    if (matched) hits.push({ source: 'case_party', caseId: row.case_id, name: row.name, ...matched, storedRole, roleRaw, clientName: row.client_name })
  }
  for (const raw of subjects) {
    const name = String(raw.name ?? '').trim()
    if (!name) continue
    const storedRole = detailed ? 'OTHER' : 'CLIENT'
    const matched = matchOneCandidate(queryName, queryRole, queryId, queryType, options, detailed, name, raw.id, raw, storedRole, null, raw.id)
    if (matched) hits.push({ source: 'client_roster', caseId: null, name, ...matched, storedRole, roleRaw: null, clientName: null })
  }
  const byKey = new Map()
  for (const h of hits) {
    const key = `${h.source}\u0000${h.caseId ?? ''}\u0000${h.name}${detailed ? '\u0000' + h.sourceId : ''}`
    if (!byKey.has(key) || SEVERITY_RANK[h.severity] > SEVERITY_RANK[byKey.get(key).severity]) byKey.set(key, h)
  }
  const ranked = [...byKey.values()].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
  const partyHits = ranked.filter((h) => h.source === 'case_party'), rosterHits = ranked.filter((h) => h.source === 'client_roster')
  const hitDetailJson = JSON.stringify({ queryRole, hits: ranked, ...(detailed ? { detailed: true, revision: 1, query: { name: queryName, role: queryRole, idNumber: queryId, idType: queryType, clientId: options.clientId || '' }, authority_status: 'UNKNOWN' } : {}) })
  const id = `conflict_${randomUUID()}`
  store.db.prepare('INSERT INTO conflict_checks (id, query_name, hit_party, hit_case_id, hit_source, status, created_at, resolved_at, hit_detail) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)')
    .run(id, queryName, partyHits[0]?.name ?? null, partyHits[0]?.caseId ?? null, partyHits.length ? 'case_party' : rosterHits.length ? 'client_roster' : null, 'open', Date.now(), hitDetailJson)
  store.access?.recordCheck(id)
  return store.getConflict(id)
}

export function resolveConflictImpl(store, id, decision) {
  const record = store.db.prepare('SELECT * FROM conflict_checks WHERE id=?').get(id), cur = record ? rowToConflict(record) : undefined
  if (!cur) return undefined
  if (cur.hitDetail?.detailed && !decision) throw new NamedApiError('validation_error', '完整冲突检索须填写专业处置结论、理由和署名')
  if (decision) {
    const detail = cur.hitDetail || { queryRole: CONFLICT_QUERY_ROLE, hits: [] }, expected = detail.revision || 1
    if (!['SAME_SUBJECT', 'DIFFERENT', 'NEED_INFO'].includes(decision.conclusion) || typeof decision.note !== 'string' || !decision.note.trim() || typeof decision.reviewer !== 'string' || !decision.reviewer.trim()) {
      throw new NamedApiError('validation_error', '专业处置须选择结论并填写核对理由与审阅署名')
    }
    if (!Number.isSafeInteger(decision.expectedRevision) || decision.expectedRevision < 1) throw new NamedApiError('validation_error', '专业处置须携带expectedRevision版本号')
    if (decision.expectedRevision !== expected) throw new NamedApiError('revision_conflict', '冲突处置已被另一窗口修改，请刷新核对', 409)
    const now = Date.now(), note = decision.note.trim(), reviewer = decision.reviewer.trim()
    const res = store.db.prepare('UPDATE conflict_checks SET status=?,resolved_at=?,hit_detail=? WHERE id=? AND hit_detail IS ?')
      .run(decision.conclusion === 'NEED_INFO' ? 'open' : 'resolved', decision.conclusion === 'NEED_INFO' ? null : now, JSON.stringify({ ...detail, revision: expected + 1, review: { conclusion: decision.conclusion, note, reviewer, reviewedAt: now }, authority_status: 'UNKNOWN' }), id, record.hit_detail)
    if (!res.changes) throw new NamedApiError('revision_conflict', '冲突处置已被另一窗口修改，请刷新核对', 409)
    store.appendAudit('conflict.professional-review', id, { conclusion: decision.conclusion, note, reviewer })
    store.appendAudit('conflict.override-record', id, { basis: 'resolve', conclusion: decision.conclusion, note, reviewer, reviewedAt: now, authorityStatus: 'UNKNOWN', priorHitCount: (detail.hits || []).length, priorHits: detail.hits || [], scope: detail.scope || 'default' })
    return store.getConflict(id)
  }
  store.db.prepare("UPDATE conflict_checks SET status = 'resolved', resolved_at = ? WHERE id = ?").run(Date.now(), id)
  return store.getConflict(id)
}

function matchFirmBasis(qName, qId, qType, qKeys, name, profile) {
  const creditVal = normalizeIdNumber(profile.creditCode || ''), idVal = normalizeIdNumber(profile.idNumber || '')
  const knownVal = creditVal || idVal, knownType = creditVal ? 'credit_code' : String(profile.idType || '')
  const diffTypes = Boolean(qType && knownType && qType !== knownType)
  const idMatch = Boolean(qId && knownVal && qId === knownVal && !diffTypes)
  if (idMatch) return { hitBasis: knownType === 'credit_code' ? 'credit_code' : 'id_number', level: 'EXACT', matchedRatio: 1, idMatch, knownVal, diffTypes }
  const nm = nameMatchLevel(qName, name)
  if (nm) return { hitBasis: 'name', level: nm.level, matchedRatio: nm.ratio, idMatch: false, knownVal, diffTypes }
  const cKeys = nameMatchKeys(name, profile.formerNames || [])
  if ([...qKeys].some((k) => cKeys.has(k))) return { hitBasis: matchKey(qName) === matchKey(name) ? 'name' : 'former_name', level: 'KEY_EQUAL', matchedRatio: 1, idMatch: false, knownVal, diffTypes }
  const rel = Array.isArray(profile.relatedNames) ? profile.relatedNames : []
  if (rel.some((rn) => nameMatchLevel(qName, rn) || [...qKeys].some((k) => nameMatchKeys(rn).has(k)))) return { hitBasis: 'name', level: 'RELATED', matchedRatio: 0.8, idMatch: false, knownVal, diffTypes }
  return null
}

function evaluateFirmCandidate(ctx, query, cand) {
  const cRow = cand.caseId ? ctx.caseById.get(cand.caseId) : null
  if (ctx.scanScope === 'active' && cRow && (['closed', 'archived'].includes(cRow.case_status) || ['archived', 'trash'].includes(cRow.lifecycle))) return
  const hit = matchFirmBasis(query.qName, query.qId, query.qType, query.qKeys, cand.name, cand.profile)
  if (!hit) return
  const isIsolated = Boolean(cand.caseId && (ctx.isolatedSet.has(cand.caseId) || (ctx.access?.team && !ctx.access.visible(cand.caseId))))
  if (isIsolated && !ctx.allowIsolatedDetail) { ctx.maskedCounts.set(cand.caseId, (ctx.maskedCounts.get(cand.caseId) ?? 0) + 1); return }
  const isSameRole = query.qRole === cand.storedRole
  const isPair = (query.qRole === 'CLIENT' && cand.storedRole === 'OPPOSING_PARTY') || (query.qRole === 'OPPOSING_PARTY' && cand.storedRole === 'CLIENT')
  const conflictKind = hit.level === 'RELATED' ? 'related' : isPair ? 'direct' : 'none'
  const identity = hit.idMatch ? 'same' : (query.qId && hit.knownVal && !hit.diffTypes && query.qId !== hit.knownVal) ? 'different' : 'unknown'
  const severity = hit.idMatch ? bumpForIdMatch(pickSeverity(query.qRole, cand.storedRole)) : isSameRole ? 'LOW' : (hit.level === 'KEY_EQUAL' || hit.level === 'RELATED') ? 'MEDIUM' : severityOfNameHit(hit.level, query.qRole, cand.storedRole)
  if (cand.caseId && cRow) ctx.partyRevisions[cand.caseId] = Number(cRow.revision ?? 1)
  if (cand.clientId && ctx.rosterById.has(cand.clientId)) ctx.subjectRevisions[cand.clientId] = Number(ctx.rosterById.get(cand.clientId).revision ?? 1)
  ctx.rawHits.push({ source: cand.source, sourceId: cand.sourceId, caseId: cand.caseId || null, caseStatus: cRow?.case_status || '', name: cand.name, storedRole: cand.storedRole, queryRole: query.qRole, hitBasis: hit.hitBasis, matchLevel: hit.level, matchedRatio: hit.matchedRatio, conflictKind, identity, severity, isolated: isIsolated, authority_status: 'UNKNOWN' })
}

export function scanFirmConflictsImpl(store, { queries = [], scope = 'all', roster = [], isolatedCaseIds = [], allowIsolatedDetail = false } = {}) {
  if (!Array.isArray(queries) || !queries.length) throw new NamedApiError('validation_error', 'scanFirmConflicts 需要非空 queries 数组', 400)
  const scanScope = scope === 'active' ? 'active' : 'all'
  const caseById = new Map(store.db.prepare('SELECT id, title, case_status, lifecycle, revision FROM cases').all().map((c) => [c.id, c]))
  const partyRows = store.db.prepare('SELECT id, case_id, name, role, client_id FROM case_parties ORDER BY created_at ASC, id').all()
  const rosterById = new Map((Array.isArray(roster) ? roster : []).filter((c) => c?.id).map((c) => [c.id, c]))
  const ctx = { scanScope, isolatedSet: new Set(Array.isArray(isolatedCaseIds) ? isolatedCaseIds.map(String) : []), allowIsolatedDetail, access: store.access, caseById, rosterById, rawHits: [], maskedCounts: new Map(), partyRevisions: {}, subjectRevisions: {} }
  for (const q of queries) {
    const qName = String(q?.name ?? q?.queryName ?? '').trim(), qRole = ROLES.includes(q?.role) ? q.role : 'OPPOSING_PARTY'
    const query = { qName, qRole, qId: normalizeIdNumber(q?.idNumber || q?.creditCode || ''), qType: String(q?.idType || (q?.creditCode ? 'credit_code' : '')).trim(), qKeys: nameMatchKeys(qName, Array.isArray(q?.formerNames) ? q.formerNames : []) }
    for (const row of partyRows) evaluateFirmCandidate(ctx, query, { source: 'case_party', caseId: row.case_id, sourceId: row.id, name: row.name, storedRole: toStoredPartyRole(row.role).storedRole, clientId: row.client_id || '', profile: (row.client_id ? rosterById.get(row.client_id) : null)?.profile || {} })
    for (const c of rosterById.values()) evaluateFirmCandidate(ctx, query, { source: 'client_roster', caseId: null, sourceId: c.id, name: c.name, storedRole: c.profile?.category === 'supplier' ? 'OTHER' : 'CLIENT', clientId: c.id, profile: c.profile || {} })
  }
  const maskedHits = [...ctx.maskedCounts.values()].map((hitCount) => ({ masked: true, hitCount })), scannedAt = Date.now(), id = `conflict_${randomUUID()}`
  const hitDetail = { detailed: true, revision: 1, scope: scanScope, scannedAt, subjectRevisions: ctx.subjectRevisions, partyRevisions: ctx.partyRevisions, hits: ctx.rawHits, maskedHits, authority_status: 'UNKNOWN', staleOnNewSubject: true }
  const firstHit = ctx.rawHits[0] ?? null, maskedHitCount = maskedHits.reduce((s, m) => s + m.hitCount, 0)
  store.db.prepare('INSERT INTO conflict_checks (id, query_name, hit_party, hit_case_id, hit_source, status, created_at, resolved_at, hit_detail) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)')
    .run(id, String(queries[0]?.name ?? queries[0]?.queryName ?? ''), firstHit?.name ?? null, firstHit?.caseId ?? null, firstHit?.source ?? (maskedHits.length ? 'isolated_case' : null), 'open', scannedAt, JSON.stringify(hitDetail))
  store.appendAudit('conflict.scan-or-resolve', id, { basis: 'scan', scope: scanScope, hitCount: ctx.rawHits.length, maskedCount: maskedHitCount })
  return { check: store.getConflict(id), scope: scanScope, hits: ctx.rawHits, maskedHits, hitCount: ctx.rawHits.length, maskedHitCount, authority_status: 'UNKNOWN', scannedAt }
}
