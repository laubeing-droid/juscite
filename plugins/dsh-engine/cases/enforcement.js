/**
 * 强制执行全流程模型（P12-W12 / A0565 + LW27）。
 *
 * 结构参考：court-dir-org `EnforcementMeasure.java` 及伴生实体（AGPL-3.0；全文许可已在
 * `upstream/court-directory/LICENSE.txt` 随附；本文件仅参照实体结构与同步语义，不迁入德国
 * 750 欧/2 年/30 年规则或默认利率）。
 *
 * 原则：
 * - 执行依据 / 义务 / 措施落同一 cases.db，不绕过 calc 公开面。
 * - 只有 effective_judgment/mediation_agreement/arbitral_award/notarized_debt 且 confirmed_by 非空才标可申请执行。
 * - LW27：金钱义务严格用整数分 BigInt 区分本金、已确认履行、争议口头付款（另情景），
 *   主文金额由人工选定登记；生效日缺失保持 pending_review，不自动推导申请期。
 * - 措施以 stable_key=(measure_kind|obligation_id) 幂等 upsert；已 COMPLETED/RESCHEDULED 不覆盖。
 * - 期限同步经 businessRequest 调 schedule-links；不可用或失败返回可观察 pending/diffs，不假成功。
 */
import { randomUUID } from 'node:crypto'
import { bad, jsonResponse, parseJsonSafe } from './lib/shared.js'

const TITLE_KINDS = [
  'effective_judgment', 'mediation_agreement', 'arbitral_award', 'notarized_debt',
  'accepted_agreement', 'draft', 'offer', 'lawyer_conclusion',
]
const ENFORCEABLE_KINDS = new Set(['effective_judgment', 'mediation_agreement', 'arbitral_award', 'notarized_debt'])
const FINAL_OUTCOMES = new Set(['COMPLETED', 'RESCHEDULED'])

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS enforcement_titles (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN('effective_judgment','mediation_agreement','arbitral_award','notarized_debt','accepted_agreement','draft','offer','lawyer_conclusion')),
      doc_ref_json TEXT NOT NULL DEFAULT '', effective_on TEXT NOT NULL DEFAULT '', served_on TEXT NOT NULL DEFAULT '',
      confirmed_by TEXT NOT NULL DEFAULT '', amount_cents TEXT NOT NULL DEFAULT '0', holding_text TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS enforcement_obligations (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, title_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN('money','non_money')), content TEXT NOT NULL,
      conditions_json TEXT NOT NULL DEFAULT '[]', installments_json TEXT NOT NULL DEFAULT '[]',
      responsible TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', evidence_json TEXT NOT NULL DEFAULT '',
      principal_cents TEXT NOT NULL DEFAULT '0', confirmed_paid_cents TEXT NOT NULL DEFAULT '0', disputed_paid_cents TEXT NOT NULL DEFAULT '0',
      revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS enforcement_measures (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, obligation_id TEXT, stable_key TEXT NOT NULL,
      measure_kind TEXT NOT NULL, addressee TEXT NOT NULL DEFAULT '', outcome TEXT NOT NULL DEFAULT 'PENDING',
      outcome_date TEXT, doc_refs_json TEXT NOT NULL DEFAULT '[]', fee_note TEXT NOT NULL DEFAULT '',
      confirmed_by_calc INTEGER NOT NULL DEFAULT 0, deadlines_json TEXT NOT NULL DEFAULT '[]',
      revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      UNIQUE(case_id, stable_key)
    );
  `)
}

function centsBigInt(v, label) {
  if (v === undefined || v === null || v === '') return 0n
  const s = String(v)
  if (!/^-?\d+$/.test(s)) throw bad(`${label} 须为整数分字符串或整数`)
  const b = BigInt(s)
  if (b < 0n) throw bad(`${label} 不能为负数`)
  return b
}

function projectTitle(r) {
  return {
    id: r.id, caseId: r.case_id, kind: r.kind,
    docRef: parseJsonSafe(r.doc_ref_json, r.doc_ref_json || null),
    effectiveOn: r.effective_on || '', servedOn: r.served_on || '', confirmedBy: r.confirmed_by || '',
    amountCents: r.amount_cents || '0', holdingText: r.holding_text || '',
    isEnforceable: ENFORCEABLE_KINDS.has(r.kind) && Boolean(String(r.confirmed_by || '').trim()),
    applicationDeadlineStatus: r.effective_on ? 'manual_review_available' : 'pending_review',
    createdAt: r.created_at,
  }
}

function projectObligation(r) {
  const principal = BigInt(r.principal_cents || '0')
  const confirmedPaid = BigInt(r.confirmed_paid_cents || '0')
  const disputedPaid = BigInt(r.disputed_paid_cents || '0')
  const defaultRequest = principal > confirmedPaid ? principal - confirmedPaid : 0n
  const altScenario = defaultRequest > disputedPaid ? defaultRequest - disputedPaid : 0n
  return {
    id: r.id, caseId: r.case_id, titleId: r.title_id, kind: r.kind, content: r.content,
    conditions: parseJsonSafe(r.conditions_json, []), installments: parseJsonSafe(r.installments_json, []),
    responsible: r.responsible || '', status: r.status, evidence: parseJsonSafe(r.evidence_json, r.evidence_json || null),
    principalCents: principal.toString(), confirmedPaidCents: confirmedPaid.toString(), disputedPaidCents: disputedPaid.toString(),
    defaultRequestCents: r.kind === 'money' ? defaultRequest.toString() : null,
    altScenarioRequestCents: r.kind === 'money' ? altScenario.toString() : null,
    disputedPendingReview: r.kind === 'money' && disputedPaid > 0n,
    revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at,
  }
}

function projectMeasure(r) {
  const docRefs = parseJsonSafe(r.doc_refs_json, [])
  return {
    id: r.id, caseId: r.case_id, obligationId: r.obligation_id || null, stableKey: r.stable_key,
    measureKind: r.measure_kind, addressee: r.addressee || '', outcome: r.outcome, outcomeDate: r.outcome_date || null,
    docRefs, unlinkedDocs: docRefs.filter((d) => d && d.sourceLinked === false),
    feeNote: r.fee_note || '', confirmedByCalc: Number(r.confirmed_by_calc) === 1,
    deadlines: parseJsonSafe(r.deadlines_json, []), revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at,
  }
}

function requireCase(registry, caseId) {
  const cid = String(caseId || '').trim()
  if (!cid) throw bad('缺少 caseId')
  const row = registry.cases.get(cid)
  if (!row) throw bad(`案件不存在: ${cid}`, 'not_found', 404)
  return row
}

function listEnforcement(st, caseId) {
  requireCase(st.registry, caseId)
  const titles = st.db.prepare('SELECT * FROM enforcement_titles WHERE case_id = ? ORDER BY created_at, id').all(caseId).map(projectTitle)
  const obligations = st.db.prepare('SELECT * FROM enforcement_obligations WHERE case_id = ? ORDER BY created_at, id').all(caseId).map(projectObligation)
  const measures = st.db.prepare('SELECT * FROM enforcement_measures WHERE case_id = ? ORDER BY created_at, id').all(caseId).map(projectMeasure)
  return {
    ok: true, caseId, titles, obligations, measures,
    summary: {
      enforceableTitles: titles.filter((t) => t.isEnforceable).length,
      moneyObligations: obligations.filter((o) => o.kind === 'money').length,
      nonMoneyObligations: obligations.filter((o) => o.kind === 'non_money').length,
      totalMeasures: measures.length,
      calcNote: '费用建议仅作登记，入账须经 calc 公开面确认（不迁入德国执行法利率或抵扣顺序）。',
    },
  }
}

function addTitle(st, input = {}) {
  const caseId = String(input.caseId || '').trim()
  requireCase(st.registry, caseId)
  const kind = String(input.kind || '').trim()
  if (!TITLE_KINDS.includes(kind)) throw bad(`执行依据类型无效: ${kind}`)
  const confirmedBy = String(input.confirmedBy || '').trim()
  if (input.isEnforceable === true && (!ENFORCEABLE_KINDS.has(kind) || !confirmedBy)) {
    throw bad('未确认协议/草案/要约或未人工确认的执行依据不得标记为可申请执行', 'title_not_enforceable', 409)
  }
  const id = input.id ? String(input.id) : `et_${randomUUID().slice(0, 12)}`
  st.db.prepare(`
    INSERT INTO enforcement_titles (id, case_id, kind, doc_ref_json, effective_on, served_on, confirmed_by, amount_cents, holding_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      effective_on = excluded.effective_on, served_on = excluded.served_on, confirmed_by = excluded.confirmed_by,
      doc_ref_json = excluded.doc_ref_json, amount_cents = excluded.amount_cents, holding_text = excluded.holding_text
    WHERE enforcement_titles.case_id = excluded.case_id
  `).run(
    id, caseId, kind, input.docRef ? JSON.stringify(input.docRef) : '',
    String(input.effectiveOn || '').trim(), String(input.servedOn || '').trim(), confirmedBy,
    centsBigInt(input.amountCents ?? '0', '主文金额').toString(), String(input.holdingText || '').trim(), Date.now(),
  )
  const row = st.db.prepare('SELECT * FROM enforcement_titles WHERE id = ? AND case_id = ?').get(id, caseId)
  if (!row) throw bad('执行依据跨案冲突', 'cross_case_conflict', 403)
  return { ok: true, title: projectTitle(row) }
}

function addObligation(st, input = {}) {
  const caseId = String(input.caseId || '').trim()
  requireCase(st.registry, caseId)
  const titleId = String(input.titleId || '').trim()
  const titleRow = st.db.prepare('SELECT * FROM enforcement_titles WHERE id = ?').get(titleId)
  if (!titleRow) throw bad('执行依据不存在', 'not_found', 404)
  if (titleRow.case_id !== caseId) throw bad('禁止跨案关联执行依据', 'cross_case_conflict', 403)
  const kind = String(input.kind || '').trim(), content = String(input.content || '').trim()
  if (!['money', 'non_money'].includes(kind)) throw bad('义务类型须为 money 或 non_money')
  if (!content) throw bad('义务内容不能为空')
  const principal = kind === 'money' ? centsBigInt(input.principalCents ?? titleRow.amount_cents ?? '0', '本金').toString() : '0'
  const confirmedPaid = kind === 'money' ? centsBigInt(input.confirmedPaidCents ?? '0', '已确认付款').toString() : '0'
  const disputedPaid = kind === 'money' ? centsBigInt(input.disputedPaidCents ?? '0', '争议口头付款').toString() : '0'
  const id = `eo_${randomUUID().slice(0, 12)}`, now = Date.now()
  st.db.prepare(`
    INSERT INTO enforcement_obligations
      (id, case_id, title_id, kind, content, conditions_json, installments_json, responsible, status, evidence_json, principal_cents, confirmed_paid_cents, disputed_paid_cents, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id, caseId, titleId, kind, content,
    JSON.stringify(Array.isArray(input.conditions) ? input.conditions : []),
    JSON.stringify(Array.isArray(input.installments) ? input.installments : []),
    String(input.responsible || ''), String(input.status || 'open'), input.evidence ? JSON.stringify(input.evidence) : '',
    principal, confirmedPaid, disputedPaid, now, now,
  )
  return { ok: true, obligation: projectObligation(st.db.prepare('SELECT * FROM enforcement_obligations WHERE id = ?').get(id)) }
}

function updateObligationStatus(st, input = {}) {
  const id = String(input.id || '').trim()
  const row = st.db.prepare('SELECT * FROM enforcement_obligations WHERE id = ?').get(id)
  if (!row) throw bad('执行义务不存在', 'not_found', 404)
  if (input.caseId && row.case_id !== input.caseId) throw bad('禁止跨案修改义务', 'cross_case_conflict', 403)
  const expected = Number(input.expectedRevision)
  if (!Number.isSafeInteger(expected) || expected !== Number(row.revision)) {
    throw bad('执行义务已被修改，请刷新后重试', 'revision_conflict', 409)
  }
  const res = st.db.prepare(`
    UPDATE enforcement_obligations
    SET status = ?, evidence_json = ?, installments_json = ?, confirmed_paid_cents = ?, disputed_paid_cents = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND revision = ?
  `).run(
    String(input.status || row.status),
    input.evidence !== undefined ? JSON.stringify(input.evidence) : row.evidence_json,
    Array.isArray(input.installments) ? JSON.stringify(input.installments) : row.installments_json,
    input.confirmedPaidCents !== undefined ? centsBigInt(input.confirmedPaidCents, '已确认付款').toString() : row.confirmed_paid_cents,
    input.disputedPaidCents !== undefined ? centsBigInt(input.disputedPaidCents, '争议口头付款').toString() : row.disputed_paid_cents,
    Date.now(), id, expected,
  )
  if (Number(res.changes) !== 1) throw bad('并发冲突，请刷新重试', 'revision_conflict', 409)
  return { ok: true, obligation: projectObligation(st.db.prepare('SELECT * FROM enforcement_obligations WHERE id = ?').get(id)) }
}

function addMeasure(st, input = {}) {
  const caseId = String(input.caseId || '').trim()
  requireCase(st.registry, caseId)
  const measureKind = String(input.measureKind || '').trim()
  if (!measureKind) throw bad('措施类型不能为空')
  const obligationId = input.obligationId ? String(input.obligationId).trim() : null
  if (obligationId) {
    const ob = st.db.prepare('SELECT case_id FROM enforcement_obligations WHERE id = ?').get(obligationId)
    if (!ob) throw bad('关联义务不存在', 'not_found', 404)
    if (ob.case_id !== caseId) throw bad('禁止跨案关联义务', 'cross_case_conflict', 403)
  }
  const stableKey = `${measureKind}|${obligationId || ''}`
  const existing = st.db.prepare('SELECT * FROM enforcement_measures WHERE case_id = ? AND stable_key = ?').get(caseId, stableKey)
  if (existing && FINAL_OUTCOMES.has(existing.outcome)) {
    const diffs = []
    if (input.addressee !== undefined && input.addressee !== existing.addressee) diffs.push({ field: 'addressee', existing: existing.addressee, incoming: input.addressee })
    if (input.feeNote !== undefined && input.feeNote !== existing.fee_note) diffs.push({ field: 'feeNote', existing: existing.fee_note, incoming: input.feeNote })
    return { ok: true, skipped: true, reason: 'already_completed_or_rescheduled', diffs, measure: projectMeasure(existing) }
  }
  const now = Date.now()
  const docRefs = Array.isArray(input.docRefs) ? input.docRefs : (existing ? parseJsonSafe(existing.doc_refs_json, []) : [])
  const deadlines = Array.isArray(input.deadlines) ? input.deadlines : (existing ? parseJsonSafe(existing.deadlines_json, []) : [])
  const feeNote = input.feeNote !== undefined ? String(input.feeNote) : (existing?.fee_note || '')
  const outcome = input.outcome !== undefined ? String(input.outcome) : (existing?.outcome || 'PENDING')
  const outcomeDate = input.outcomeDate !== undefined ? input.outcomeDate : (existing?.outcome_date || null)
  const addressee = input.addressee !== undefined ? String(input.addressee) : (existing?.addressee || '')
  const confirmedByCalc = input.confirmedByCalc === true ? 1 : (existing?.confirmed_by_calc || 0)

  if (existing) {
    st.db.prepare(`
      UPDATE enforcement_measures
      SET addressee = ?, outcome = ?, outcome_date = ?, doc_refs_json = ?, fee_note = ?, confirmed_by_calc = ?, deadlines_json = ?, revision = revision + 1, updated_at = ?
      WHERE id = ?
    `).run(addressee, outcome, outcomeDate, JSON.stringify(docRefs), feeNote, confirmedByCalc, JSON.stringify(deadlines), now, existing.id)
    return { ok: true, updated: true, skipped: false, measure: projectMeasure(st.db.prepare('SELECT * FROM enforcement_measures WHERE id = ?').get(existing.id)) }
  }
  const id = `em_${randomUUID().slice(0, 12)}`
  st.db.prepare(`
    INSERT INTO enforcement_measures
      (id, case_id, obligation_id, stable_key, measure_kind, addressee, outcome, outcome_date, doc_refs_json, fee_note, confirmed_by_calc, deadlines_json, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(id, caseId, obligationId, stableKey, measureKind, addressee, outcome, outcomeDate, JSON.stringify(docRefs), feeNote, confirmedByCalc, JSON.stringify(deadlines), now, now)
  return { ok: true, created: true, skipped: false, measure: projectMeasure(st.db.prepare('SELECT * FROM enforcement_measures WHERE id = ?').get(id)) }
}

function linkDoc(st, input = {}) {
  const id = String(input.measureId || '').trim()
  const row = st.db.prepare('SELECT * FROM enforcement_measures WHERE id = ?').get(id)
  if (!row) throw bad('措施不存在', 'not_found', 404)
  if (input.caseId && row.case_id !== input.caseId) throw bad('禁止跨案关联文书', 'cross_case_conflict', 403)
  const docId = String(input.docId || '').trim(), revision = Number(input.revision ?? 1)
  if (!docId) throw bad('缺少 docId')
  const refs = parseJsonSafe(row.doc_refs_json, [])
  const idx = refs.findIndex((r) => r && r.docId === docId)
  const entry = { docId, revision, sourceLinked: input.sourceLinked !== false, linkedAt: new Date().toISOString() }
  if (idx >= 0) refs[idx] = entry; else refs.push(entry)
  st.db.prepare('UPDATE enforcement_measures SET doc_refs_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(JSON.stringify(refs), Date.now(), id)
  return { ok: true, measure: projectMeasure(st.db.prepare('SELECT * FROM enforcement_measures WHERE id = ?').get(id)) }
}

async function syncMeasureDeadlines(st, caseId, requestHeaders, signal) {
  requireCase(st.registry, caseId)
  const measures = st.db.prepare('SELECT * FROM enforcement_measures WHERE case_id = ?').all(caseId).map(projectMeasure)
  const reqFn = typeof st.deps.businessRequest === 'function' ? st.deps.businessRequest : null
  const results = [], diffs = [], pending = []
  let scheduleAvailable = true

  for (const m of measures) {
    if (FINAL_OUTCOMES.has(m.outcome)) {
      diffs.push({ measureId: m.id, stableKey: m.stableKey, outcome: m.outcome, reason: 'skipped_final_outcome' })
      results.push({ measureId: m.id, stableKey: m.stableKey, status: 'skipped', reason: 'already_completed_or_rescheduled' })
      continue
    }
    if (!reqFn) {
      scheduleAvailable = false
      pending.push({ measureId: m.id, stableKey: m.stableKey, reason: 'schedule_unavailable' })
      continue
    }
    try {
      const remote = await reqFn('/v1/dsh/plugin-api/api/juscite-schedule-links/deadlines', {
        caseId, sourceKey: `enforcement:${m.stableKey}`, title: `执行措施期限：${m.measureKind}`, deadlines: m.deadlines,
      }, requestHeaders, signal)
      results.push({ measureId: m.id, stableKey: m.stableKey, status: 'synced', remote })
    } catch (e) {
      scheduleAvailable = false
      pending.push({ measureId: m.id, stableKey: m.stableKey, reason: e?.message || 'schedule_unavailable' })
    }
  }
  return {
    ok: true, caseId, status: pending.length > 0 ? 'pending' : 'synced', scheduleAvailable,
    synced: results.filter((r) => r.status === 'synced').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    pending, diffs, results,
  }
}

export function createEnforcementService(registry, deps = {}) {
  const db = registry.cases.db
  ensureTables(db)
  const st = { db, registry, deps }
  return {
    list: (caseId) => listEnforcement(st, caseId),
    addTitle: (input) => addTitle(st, input),
    addObligation: (input) => addObligation(st, input),
    updateObligationStatus: (input) => updateObligationStatus(st, input),
    addMeasure: (input) => addMeasure(st, input),
    linkDoc: (input) => linkDoc(st, input),
    syncMeasureDeadlines: (caseId, headers, signal) => syncMeasureDeadlines(st, caseId, headers, signal),
  }
}

export function mountEnforcement(ctx, registry, deps = {}) {
  const svc = createEnforcementService(registry, deps)
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/enforcement${suffix}`, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        return jsonResponse(await registry.access.route(`/enforcement${suffix}`, request, () => handler(request, request.signal)))
      } catch (e) {
        return jsonResponse({ ok: false, code: e?.code || 'enforcement_error', message: e?.message || String(e), ...(e?.extra || {}) }, e?.status || 500)
      }
    },
  }), `juscite-cases: enforcement${suffix}`)
  const bodyOf = (req) => req.json().catch(() => ({}))

  route('', ['GET', 'HEAD'], (req) => svc.list(new URL(req.url).searchParams.get('caseId') || ''))
  route('/titles', ['POST'], async (req) => svc.addTitle(await bodyOf(req)))
  route('/obligations', ['POST'], async (req) => svc.addObligation(await bodyOf(req)))
  route('/obligation-status', ['POST'], async (req) => svc.updateObligationStatus(await bodyOf(req)))
  route('/measures', ['POST'], async (req) => svc.addMeasure(await bodyOf(req)))
  route('/link-doc', ['POST'], async (req) => svc.linkDoc(await bodyOf(req)))
  route('/sync-deadlines', ['POST'], async (req, signal) => {
    const body = await bodyOf(req)
    return svc.syncMeasureDeadlines(body.caseId, { ...(ctx.connection?.requestHeaders?.() ?? {}) }, signal)
  })
  return svc
}
