/**
 * P12-W09 (A0376) closing checklist items driver (/api/juscite-cases/closing*).
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError, invalid } from '../shared.js'
import { createRawRoute } from './http.js'
import { day } from './deals-core.js'
import { w08Fail, w08Transaction } from './retainer-core.js'

const CLOSING_STATUSES = new Set(['open', 'satisfied', 'waived', 'replaced', 'pending_countersignature'])
const CLOSING_EVIDENCE_REQUIRED = new Set(['satisfied', 'waived', 'replaced'])
const CLOSING_NOTE = '估算余量非关键路径算法'

function closingEnsureSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS closing_checklist_items (
    id TEXT PRIMARY KEY, contract_id TEXT NOT NULL, action_type TEXT NOT NULL, source_kind TEXT NOT NULL,
    source_ref TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, blocking INTEGER NOT NULL DEFAULT 0,
    waiver_json TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', evidence_json TEXT NOT NULL DEFAULT '',
    due_on TEXT NOT NULL DEFAULT '', estimate_days INTEGER, guarantor TEXT NOT NULL DEFAULT '',
    conditions TEXT NOT NULL DEFAULT '', notice_deadline TEXT NOT NULL DEFAULT '', approval_body TEXT NOT NULL DEFAULT '',
    approval_threshold TEXT NOT NULL DEFAULT '', statutory_or_charter_source TEXT NOT NULL DEFAULT '',
    must_occur_before TEXT NOT NULL DEFAULT '', conflicts_json TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE(contract_id, action_type, source_kind, source_ref));`)
}

const closingParseJson = (raw, fallback) => { if (!raw) return fallback; try { return JSON.parse(raw) } catch { return fallback } }

function closingRowView(row) {
  return {
    id: row.id, contractId: row.contract_id, actionType: row.action_type, sourceKind: row.source_kind, sourceRef: row.source_ref,
    title: row.title, category: row.category, blocking: Boolean(row.blocking), waiver: closingParseJson(row.waiver_json, null),
    status: row.status, evidence: closingParseJson(row.evidence_json, row.evidence_json ? { note: row.evidence_json } : null),
    dueOn: row.due_on, estimateDays: row.estimate_days ?? null, guarantor: row.guarantor, conditions: row.conditions,
    noticeDeadline: row.notice_deadline, approvalBody: row.approval_body, approvalThreshold: row.approval_threshold,
    statutoryOrCharterSource: row.statutory_or_charter_source, mustOccurBefore: row.must_occur_before,
    conflicts: closingParseJson(row.conflicts_json, []), revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

function insertClosingItem(db, cases, { contractId, actionType, sourceKind, sourceRef, dueOn, estimateDays, now }, input) {
  const id = `cli_${randomUUID()}`, title = String(input.title ?? `${actionType}:${sourceRef}`).trim()
  const category = String(input.category ?? 'Third-party consents').trim(), blocking = input.blocking === true || input.blocking === 1 ? 1 : 0
  const waiverJson = input.waiver ? JSON.stringify(input.waiver) : ''
  const evidenceJson = input.evidence ? (typeof input.evidence === 'string' ? JSON.stringify({ note: input.evidence }) : JSON.stringify(input.evidence)) : ''
  db.prepare(`INSERT INTO closing_checklist_items (
    id, contract_id, action_type, source_kind, source_ref, title, category, blocking, waiver_json, status, evidence_json,
    due_on, estimate_days, guarantor, conditions, notice_deadline, approval_body, approval_threshold,
    statutory_or_charter_source, must_occur_before, conflicts_json, revision, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 1, ?, ?)`)
    .run(id, contractId, actionType, sourceKind, sourceRef, title, category, blocking, waiverJson, evidenceJson, dueOn, estimateDays,
      String(input.guarantor ?? '').trim(), String(input.conditions ?? '').trim(),
      String(input.noticeDeadline ?? input.notice_deadline ?? '').trim(), String(input.approvalBody ?? input.approval_body ?? '').trim(),
      String(input.approvalThreshold ?? input.approval_threshold ?? '').trim(), String(input.statutoryOrCharterSource ?? input.statutory_or_charter_source ?? '').trim(),
      String(input.mustOccurBefore ?? input.must_occur_before ?? '').trim(), now, now)
  cases?.appendAudit?.('closing.item.create', id, { contractId, actionType, sourceKind, sourceRef, blocking: Boolean(blocking) })
  return { item: closingRowView(db.prepare('SELECT * FROM closing_checklist_items WHERE id=?').get(id)), created: true, conflicts: [] }
}

function mergeClosingItem(db, existing, { sourceRef, dueOn, estimateDays, now }, input) {
  const conflicts = closingParseJson(existing.conflicts_json, []), updates = [], params = [], newConflicts = []
  const incomingSrc = String(input.incomingSource ?? sourceRef)
  const patchable = [
    ['guarantor', String(input.guarantor ?? '').trim()], ['conditions', String(input.conditions ?? '').trim()],
    ['notice_deadline', String(input.noticeDeadline ?? input.notice_deadline ?? '').trim()],
    ['approval_body', String(input.approvalBody ?? input.approval_body ?? '').trim()],
    ['approval_threshold', String(input.approvalThreshold ?? input.approval_threshold ?? '').trim()],
    ['statutory_or_charter_source', String(input.statutoryOrCharterSource ?? input.statutory_or_charter_source ?? '').trim()],
    ['must_occur_before', String(input.mustOccurBefore ?? input.must_occur_before ?? '').trim()], ['due_on', dueOn],
  ]
  for (const [col, incoming] of patchable) {
    if (!incoming) continue
    const current = String(existing[col] ?? '').trim()
    if (!current) { updates.push(`${col}=?`); params.push(incoming) }
    else if (current !== incoming) newConflicts.push({ field: col, keptValue: current, rejectedValue: incoming, incomingSource: incomingSrc, recordedAt: now })
  }
  if (estimateDays !== null) {
    if (existing.estimate_days === null || existing.estimate_days === undefined) { updates.push('estimate_days=?'); params.push(estimateDays) }
    else if (existing.estimate_days !== estimateDays) newConflicts.push({ field: 'estimate_days', keptValue: existing.estimate_days, rejectedValue: estimateDays, incomingSource: incomingSrc, recordedAt: now })
  }
  if (newConflicts.length > 0) conflicts.push(...newConflicts)
  if (updates.length > 0 || newConflicts.length > 0) {
    updates.push('conflicts_json=?', 'revision=revision+1', 'updated_at=?')
    params.push(JSON.stringify(conflicts), now, existing.id)
    db.prepare(`UPDATE closing_checklist_items SET ${updates.join(', ')} WHERE id=?`).run(...params)
  }
  return { item: closingRowView(db.prepare('SELECT * FROM closing_checklist_items WHERE id=?').get(existing.id)), created: false, conflicts: newConflicts }
}

export function upsertClosingItem(db, input = {}, cases = null) {
  closingEnsureSchema(db)
  const contractId = String(input.contractId ?? input.contract_id ?? '').trim()
  const actionType = String(input.actionType ?? input.action_type ?? '').trim()
  const sourceKind = String(input.sourceKind ?? input.source_kind ?? 'pa').trim()
  const sourceRef = String(input.sourceRef ?? input.source_ref ?? '').trim()
  if (!contractId || !actionType || !sourceKind || !sourceRef) throw invalid('contractId、actionType、sourceKind、sourceRef 四元组不能为空')
  const dueOn = day(input.dueOn ?? input.due_on ?? '', 'dueOn')
  const rawEst = input.estimateDays ?? input.estimate_days
  const estimateDays = rawEst === undefined || rawEst === null || rawEst === '' ? null : Number(rawEst)
  if (estimateDays !== null && (!Number.isSafeInteger(estimateDays) || estimateDays < 0)) throw invalid('estimateDays 须为非负整数')
  const meta = { contractId, actionType, sourceKind, sourceRef, dueOn, estimateDays, now: Date.now() }
  return w08Transaction(db, () => {
    const existing = db.prepare('SELECT * FROM closing_checklist_items WHERE contract_id=? AND action_type=? AND source_kind=? AND source_ref=?').get(contractId, actionType, sourceKind, sourceRef)
    return existing ? mergeClosingItem(db, existing, meta, input) : insertClosingItem(db, cases, meta, input)
  })
}

export function updateClosingItemStatus(db, input = {}, cases = null) {
  closingEnsureSchema(db)
  const id = String(input.id ?? '').trim(), expectedRevision = input.expectedRevision, status = String(input.status ?? '').trim()
  if (!id) throw invalid('缺少交割项 id')
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw invalid('更新交割项状态须携带正整数 expectedRevision')
  if (!CLOSING_STATUSES.has(status)) throw invalid(`不支持的状态：${status}`)
  const evidence = input.evidence
  const hasEvidence = typeof evidence === 'string'
    ? evidence.trim().length > 0
    : Boolean(evidence && typeof evidence === 'object' && Object.keys(evidence).length > 0 && String(evidence.fileId ?? evidence.note ?? evidence.text ?? evidence.basis ?? '').trim().length > 0)
  if (CLOSING_EVIDENCE_REQUIRED.has(status) && !hasEvidence) throw invalid(`状态 ${status} 必须提供完成/豁免/替代凭据 evidence`)
  const now = Date.now()
  return w08Transaction(db, () => {
    const row = db.prepare('SELECT * FROM closing_checklist_items WHERE id=?').get(id)
    if (!row) throw w08Fail('not_found', '未找到交割清单项', 404)
    if (row.revision !== expectedRevision) throw w08Fail('revision_conflict', '交割项已被其他操作修改，请刷新核对后重试', 409, { currentRevision: row.revision })
    const evidenceJson = hasEvidence ? (typeof evidence === 'string' ? JSON.stringify({ note: evidence.trim() }) : JSON.stringify(evidence)) : row.evidence_json
    const waiverJson = status === 'waived' ? JSON.stringify(typeof evidence === 'string' ? { basis: evidence.trim(), recordedAt: now } : { ...evidence, recordedAt: now }) : row.waiver_json
    const changed = db.prepare('UPDATE closing_checklist_items SET status=?, evidence_json=?, waiver_json=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?').run(status, evidenceJson, waiverJson, now, id, expectedRevision)
    if (Number(changed.changes) !== 1) throw w08Fail('revision_conflict', '交割项版本冲突', 409)
    cases?.appendAudit?.('closing.item.status', id, { contractId: row.contract_id, from: row.status, to: status })
    return { item: closingRowView(db.prepare('SELECT * FROM closing_checklist_items WHERE id=?').get(id)) }
  })
}

export function computeClosingBlocking(items, asOf = '') {
  const refDate = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : new Date().toISOString().slice(0, 10)
  const refMs = Date.parse(refDate + 'T00:00:00Z')
  const openIds = items.filter((i) => i.blocking && (i.status === 'open' || i.status === 'pending_countersignature')).map((i) => i.id)
  const notReadyItems = items.filter((i) => i.status === 'open' || i.status === 'pending_countersignature').map((i) => ({ id: i.id, title: i.title, status: i.status, blocking: i.blocking }))
  const enriched = items.map((item) => {
    const daysToDue = item.dueOn ? Math.floor((Date.parse(item.dueOn + 'T00:00:00Z') - refMs) / 86_400_000) : null
    const slackDays = daysToDue !== null && item.estimateDays !== null ? daysToDue - item.estimateDays : null
    const isPending = item.status === 'open' || item.status === 'pending_countersignature'
    return { ...item, daysToDue, slackDays, atRisk: Boolean(item.blocking && isPending && slackDays !== null && slackDays < 0), blockedBy: item.blocking && isPending ? [item.id] : [], note: CLOSING_NOTE }
  })
  return { asOf: refDate, ready: items.length > 0 && notReadyItems.length === 0, notReadyItems, blockedBy: openIds, items: enriched, note: CLOSING_NOTE }
}

export function mountClosingChecklist(ctx, registry) {
  const cases = registry?.cases, db = cases?.db
  if (!db) throw new NamedApiError('internal_error', '案件主档存储未挂载', 500)
  closingEnsureSchema(db)
  const route = createRawRoute(ctx, '/api/juscite-cases/closing')
  const list = (contractId, asOf) => {
    const rows = db.prepare('SELECT * FROM closing_checklist_items WHERE contract_id=? ORDER BY created_at, rowid').all(contractId).map(closingRowView)
    return { contractId, ...computeClosingBlocking(rows, asOf) }
  }
  route('', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams, contractId = (q.get('contractId') ?? '').trim()
    if (!contractId) throw invalid('缺少 contractId')
    return list(contractId, q.get('asOf') ?? '')
  })
  route('/upsert', ['POST'], (_req, input) => upsertClosingItem(db, input, cases))
  route('/status', ['POST'], (_req, input) => updateClosingItemStatus(db, input, cases))
  return {
    upsertClosingItem: (input) => upsertClosingItem(db, input, cases),
    updateClosingItemStatus: (input) => updateClosingItemStatus(db, input, cases),
    list,
  }
}
