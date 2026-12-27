/**
 * Deals post-closing updates, disclosure schedule, renewal grading, clause rounds,
 * createContractsService, and mountContracts (/api/juscite-cases/deals*).
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { invalid } from '../shared.js'
import { createBufferedRoute, jsonArrayField, notFound, runImmediate } from './http.js'
import {
  activeDefinition, addDeal, addDealConsent, addDealContract, addPostClosingItem, addPeriod,
  csvOf, day, daysBetween, dealRowOf, getDeal, gradeRenewalWindow, initDealsSchema, presentDeal,
  renewalBasisOf, setContractProng, setPaDefinition, shiftDate, updateDealConsent, updateDealContract,
  updatePostClosingItem,
} from './deals-core.js'

const CLAUSE_MASTER_STATUSES = ['proposed', 'agreed', 'rejected', 'parked']
const CLAUSE_SOURCES = ['model', 'lawyer', 'counterparty', 'import']

function postClosingUpdateOp(db, cases, input) {
  const parent = getDeal(db, input?.dealId), updates = jsonArrayField(input?.updates, 'updates')
  if (!updates.length) throw invalid('updates 须为非空数组（上传状态文档的逐条更新）')
  const items = db.prepare('SELECT * FROM post_closing_items WHERE deal_id=?').all(parent.id).map((r) => ({ id: r.id, description: r.description, status: r.status }))
  const contracts = db.prepare('SELECT * FROM deal_contracts WHERE deal_id=?').all(parent.id).map((r) => ({ id: r.id, name: r.name, counterparty: r.counterparty, status: r.status }))
  const candidates = updates.map((u, idx) => {
    if (!u || typeof u !== 'object') throw invalid(`updates[${idx}] 须为对象`)
    const ref = u.ref ?? `#${idx}`, statedId = String(u.id ?? '').trim(), name = String(u.name ?? '').trim(), cp = String(u.counterparty ?? '').trim()
    if (statedId) {
      const hit = items.find((i) => i.id === statedId) || contracts.find((c) => c.id === statedId)
      if (!hit) return { ref, status: 'unmatched', reason: `稳定 ID ${statedId} 在本交易不存在；不按名称猜测命中` }
      return { ref, status: 'matched', matchId: statedId, matchKind: items.some((i) => i.id === statedId) ? 'item' : 'contract' }
    }
    if (!name && !cp) return { ref, status: 'ambiguous', reason: '缺稳定 ID 且缺名称，须人工定位' }
    const exactItem = items.filter((i) => i.description === name), exactContract = contracts.filter((c) => c.name === name && (!cp || c.counterparty === cp))
    if (exactItem.length === 1 || exactContract.length === 1) {
      const hit = exactItem[0] ?? exactContract[0]
      return { ref, status: 'matched', matchId: hit.id, matchKind: exactItem.length ? 'item' : 'contract' }
    }
    const lower = name.toLocaleLowerCase()
    const suggestions = [...items.filter((i) => lower && i.description.toLocaleLowerCase().includes(lower)), ...contracts.filter((c) => lower && c.name.toLocaleLowerCase().includes(lower))]
      .slice(0, 5).map((r) => ({ id: r.id, label: r.description ?? r.name, kind: r.description ? 'item' : 'contract' }))
    return { ref, status: 'ambiguous', reason: '名称相似但非完全一致；相似名称更新须回稳定 ID 消歧', suggestions }
  })
  cases.appendAudit('deal.post-closing.candidates', parent.id, { total: candidates.length })
  return { dealId: parent.id, candidates, applied: 0, note: '候选未落库；逐条确认走 postClosingConfirm（稳定 ID + expectedRevision）' }
}

function postClosingConfirmOp(db, cases, input) {
  const parent = getDeal(db, input?.dealId), confirmations = jsonArrayField(input?.confirmations, 'confirmations')
  if (!confirmations.length) throw invalid('confirmations 须为非空数组（逐条确认）')
  const results = confirmations.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') throw invalid(`confirmations[${idx}] 须为对象`)
    try {
      const kind = String(entry.matchKind ?? 'item'), payload = { id: entry.matchId, expectedRevision: entry.expectedRevision, status: entry.status, notes: entry.notes }
      if (kind === 'item') updatePostClosingItem(db, cases, payload)
      else if (kind === 'consent') updateDealConsent(db, cases, payload)
      else if (kind === 'contract') updateDealContract(db, cases, payload)
      else throw invalid(`confirmations[${idx}].matchKind 须为 item/consent/contract`)
      return { ref: entry.ref ?? `#${idx}`, matchId: entry.matchId, applied: true }
    } catch (error) {
      return { ref: entry.ref ?? `#${idx}`, matchId: entry.matchId, applied: false, code: error.code ?? 'internal_error', message: error.message }
    }
  })
  cases.appendAudit('deal.post-closing.confirm', parent.id, { applied: results.filter((r) => r.applied).length })
  return { dealId: parent.id, results, applied: results.filter((r) => r.applied).length }
}

function scheduleGenerateOp(db, input) {
  const parent = getDeal(db, input?.dealId), definition = activeDefinition(db, parent.id)
  const contracts = db.prepare('SELECT * FROM deal_contracts WHERE deal_id=? ORDER BY schedule_number,id').all(parent.id).map(dealRowOf)
  const prongs = db.prepare('SELECT * FROM contract_prongs WHERE deal_id=?').all(parent.id)
  const prongsOf = (cid) => prongs.filter((r) => r.contract_id === cid)
  const generatedAt = new Date().toISOString(), scheduleVersion = `${definition ? definition.id : 'no-definition'}@${generatedAt}`
  const unknownPending = contracts.some((r) => prongsOf(r.id).some((p) => !!p.pending))
  const external = contracts.map((r) => ({
    scheduleNumber: r.schedule_number || r.id, contractName: r.name, counterparty: r.counterparty, contractType: r.contract_type,
    dateOfContract: r.source || '', termOrExpiration: '', annualValueCents: r.annual_value_cents,
    prongsMet: prongsOf(r.id).filter((p) => p.verdict === 'yes').map((p) => p.prong),
    prongsUnknown: prongsOf(r.id).filter((p) => p.verdict === 'unknown').map((p) => p.prong),
    crossRefs: r.cross_refs, documentId: r.document_id, sourceRow: r.source,
  }))
  const internal = {
    consentOverlay: db.prepare('SELECT * FROM deal_consents WHERE deal_id=?').all(parent.id).map(dealRowOf)
      .map((r) => ({ id: r.id, counterparty: r.counterparty, required: r.required, paDeadline: r.pa_deadline, status: r.status, assignedTo: r.assigned_to, obtainedDate: r.obtained_date, source: r.source })),
    consentEvaluation: contracts.map((r) => ({ id: r.id, name: r.name, counterparty: r.counterparty, mechanism: r.assignment_mechanism, mechanismNote: r.mechanism_note, legalBasis: r.legal_basis, basisPending: !!r.basis_pending, tier: r.tier, cocTriggered: !!r.coc_triggered })),
  }
  const csv = csvOf([
    ['schedule_number', 'contract_name', 'counterparty', 'contract_type', 'annual_value_cents', 'prongs_met', 'prongs_unknown', 'cross_refs', 'document_id'],
    ...external.map((r) => [r.scheduleNumber, r.contractName, r.counterparty, r.contractType, r.annualValueCents === null ? 'unknown' : String(r.annualValueCents), r.prongsMet.join(';'), r.prongsUnknown.join(';'), r.crossRefs, r.documentId]),
  ])
  return {
    dealId: parent.id, scheduleVersion, generatedAt, definitionId: definition?.id ?? '',
    counts: { contracts: contracts.length, prongRows: prongs.length, unknownPending, tiers: [1, 2, 3, 4].map((tier) => ({ tier, count: contracts.filter((r) => r.tier === tier).length })), notReviewed: contracts.filter((r) => r.assignment_mechanism === 'not_reviewed').length },
    external: { formatBasis: '按 PA 约定清单编号与字段；缺值留空不猜', rows: external, csv }, internal,
    caveat: definition ? '' : '本交易尚无现行 PA 定义行；清单按已登记合同产出，Material prong 判定待 PA 定义登记后复核',
  }
}

function renewalGradeOp(db, cases, input) {
  const parent = getDeal(db, input?.dealId)
  const today = input?.today === undefined || input?.today === null || input?.today === '' ? new Date().toLocaleDateString('sv-SE') : day(input.today, '批处理基准日')
  const rows = db.prepare('SELECT * FROM deal_contracts WHERE deal_id=? ORDER BY tier,created_at,id').all(parent.id)
  const windows = { '0-13': [], '14-44': [], '45-89': [] }, missed = [], unknown = [], notListed = []
  const graded = rows.map((raw) => {
    const basis = renewalBasisOf(raw)
    const conflict = basis.clm && typeof basis.clm.term_end === 'string' && basis.clm.term_end && basis.clm.term_end !== raw.term_end
      ? { clmTermEnd: basis.clm.term_end, signedTermEnd: raw.term_end, pending: true, note: 'CLM 与签署件冲突：两条并存待人工确认，任务按确认日期更新，不取消原合同' } : null
    const currentTermEnd = (raw.term_end && raw.term_end < today && String(raw.renewal_period ?? '').trim() !== '' ? addPeriod(raw.term_end, raw.renewal_period) : null) || raw.term_end || ''
    const anchor = raw.cancel_effective || currentTermEnd, receipt = typeof basis.receipt === 'string' && basis.receipt.trim() !== '' ? basis.receipt.trim() : '未见证据'
    const bufferDays = Number.isFinite(Number(raw.transit_buffer_days)) ? Number(raw.transit_buffer_days) : 0
    const computedSendBy = anchor && bufferDays > 0 ? shiftDate(anchor, -bufferDays) : '', sendBy = raw.send_by || computedSendBy
    const alertBasis = bufferDays > 0 && sendBy ? sendBy : anchor
    let grade = '', daysUntil = null
    if (basis.calendar === 'UNKNOWN') grade = 'UNKNOWN'
    else if (anchor) { daysUntil = daysBetween(today, anchor); grade = gradeRenewalWindow(daysUntil) ?? (daysUntil < 0 ? 'missed' : '') }
    const row = {
      contractId: raw.id, name: raw.name, counterparty: raw.counterparty, termEnd: raw.term_end || '', renewalPeriod: raw.renewal_period || '',
      noticeMethod: raw.notice_method || '', cancelEffective: raw.cancel_effective || '', currentTermEnd, transitBufferDays: bufferDays, sendBy, computedSendBy,
      alertBasis, daysUntil, grade, dateBasis: basis, receipt, ...(conflict ? { clmConflict: conflict } : {}),
      clauseQuote: typeof basis.clause_quote === 'string' ? basis.clause_quote : '', sourceVersion: typeof basis.source_version === 'string' ? basis.source_version : '',
    }
    if (grade === 'UNKNOWN') unknown.push(row)
    else if (grade === 'missed') missed.push(row)
    else if (grade === '') notListed.push(row)
    else windows[grade].push(row)
    return row
  })
  for (const row of graded) {
    if (row.grade === '' && row.daysUntil !== null && row.daysUntil >= 90) { db.prepare('UPDATE deal_contracts SET window_grade=? WHERE id=?').run('', row.contractId); continue }
    const keepSendBy = row.sendBy && !row.computedSendBy
    db.prepare(`UPDATE deal_contracts SET window_grade=?${keepSendBy ? '' : ',send_by=?'} WHERE id=?`).run(...(keepSendBy ? [row.grade, row.contractId] : [row.grade, row.sendBy || '', row.contractId]))
  }
  cases.appendAudit('deal.renewal.grade', parent.id, { today, graded: graded.length, missed: missed.length, unknown: unknown.length })
  return {
    dealId: parent.id, today, rows: graded, windows, missed, unknown, notListed,
    counts: { graded: graded.length, inWindow: graded.filter((r) => ['0-13', '14-44', '45-89'].includes(r.grade)).length, missed: missed.length, unknown: unknown.length, notListed: notListed.length },
    scope: '人工批处理一次分级；结果为待核安排；真正取消/发送由律师控制；迟到报告保留条款 quote 与版本（dateBasis.clause_quote/source_version）。',
  }
}

const clauseContract = (db, contractId) => {
  const row = db.prepare('SELECT * FROM deal_contracts WHERE id=?').get(String(contractId ?? ''))
  if (!row) throw notFound('合同行不存在（条款状态挂在已登记合同行下）')
  return row
}
const clauseNow = (row) => ({
  contractId: row.contract_id, clauseKey: row.clause_key, status: row.status, source: row.source,
  confirmedBy: row.confirmed_by ?? '', roundId: row.round_id ?? '', updatedAt: row.updated_at,
  suggested: row.source === 'model' && !(row.confirmed_by ?? ''),
})

function recordRoundOp(db, cases, input) {
  return runImmediate(db, () => {
    const contract = clauseContract(db, input?.contractId), clauseKey = String(input?.clauseKey ?? '').trim()
    if (!clauseKey) throw invalid('请填写 clauseKey（稳定条款键：稳定 ID+occurrence，同文重复条款不并键）')
    const status = String(input?.status ?? '').trim(), source = String(input?.source ?? '').trim(), actor = String(input?.actor ?? '').trim()
    if (!CLAUSE_MASTER_STATUSES.includes(status)) throw invalid('status 闭集：' + CLAUSE_MASTER_STATUSES.join('/'))
    if (!CLAUSE_SOURCES.includes(source)) throw invalid('source 闭集：' + CLAUSE_SOURCES.join('/'))
    if (!actor) throw invalid('请填写 actor（谁作出的本轮状态）')
    const confirmedBy = String(input?.confirmedBy ?? '').trim(), basis = String(input?.basis ?? '').trim()
    if (confirmedBy && source === 'model') throw invalid('模型建议不是人工确认：model 来源不带 confirmedBy，请由律师另行 recordRound 确认')
    if (confirmedBy && source !== 'lawyer') throw invalid('人工确认（confirmedBy）只随 lawyer 来源登记')
    if (source === 'counterparty' && ['agreed', 'rejected'].includes(status) && !basis) throw invalid('对方来源的 agreed/rejected 必须登记依据（basis，可回原回稿/EML）')
    const now = Date.now(), roundId = `rnd_${randomUUID()}`
    db.prepare('INSERT INTO case_contract_rounds(id,contract_id,clause_key,status,actor,source,confirmed_by,basis,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(roundId, contract.id, clauseKey, status, actor, source, confirmedBy, basis, now)
    db.prepare(`INSERT INTO case_contract_clauses(id,contract_id,clause_key,status,source,confirmed_by,round_id,updated_at) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(contract_id,clause_key) DO UPDATE SET status=excluded.status,source=excluded.source,confirmed_by=excluded.confirmed_by,round_id=excluded.round_id,updated_at=excluded.updated_at`)
      .run(`ccl_${randomUUID()}`, contract.id, clauseKey, status, source, confirmedBy || null, roundId, now)
    cases.appendAudit('contract.clause.round', `${contract.id}:${clauseKey}`, { status, source, actor })
    return { ok: true, clause: clauseNow(db.prepare('SELECT * FROM case_contract_clauses WHERE contract_id=? AND clause_key=?').get(contract.id, clauseKey)), roundId }
  })
}

function clauseStatusOp(db, cases, input) {
  const contract = clauseContract(db, input?.contractId), clauseKey = String(input?.clauseKey ?? '').trim()
  if (input?.status === undefined || input?.status === null || input?.status === '') {
    const rows = db.prepare('SELECT * FROM case_contract_clauses WHERE contract_id=? ORDER BY clause_key').all(contract.id).filter((r) => !clauseKey || r.clause_key === clauseKey)
    return { ok: true, contractId: contract.id, items: rows.map(clauseNow), count: rows.length }
  }
  return recordRoundOp(db, cases, { ...input, contractId: contract.id })
}

function clauseHistoryOp(db, input) {
  const contract = clauseContract(db, input?.contractId), clauseKey = String(input?.clauseKey ?? '').trim()
  if (!clauseKey) throw invalid('请填写 clauseKey（轮次链按条款键回放）')
  const rows = db.prepare('SELECT * FROM case_contract_rounds WHERE contract_id=? AND clause_key=? ORDER BY created_at,id').all(contract.id, clauseKey)
  return { ok: true, contractId: contract.id, clauseKey, rounds: rows.map((r) => ({ id: r.id, status: r.status, actor: r.actor, source: r.source, confirmedBy: r.confirmed_by ?? '', basis: r.basis ?? '', createdAt: r.created_at })), count: rows.length }
}

function dealExportOp(db, input) {
  const view = presentDeal(db, input?.dealId)
  const csv = csvOf([
    ['section', 'id', 'label', 'counterparty', 'phase_or_tier', 'status', 'deadline_or_mechanism', 'source'],
    ...view.items.map((r) => ['workplan', r.id, r.description, '', r.phase, r.status, `${r.deadline || r.planned_on} (${r.deadline_basis || 'suggested-plan'})`, r.source]),
    ...view.consents.map((r) => ['consent', r.id, r.counterparty, r.contract_type, r.required ? 'required' : 'desired', r.status, r.pa_deadline, r.source]),
    ...view.contracts.map((r) => ['contract', r.id, r.name, r.counterparty, `tier-${r.tier}`, r.status, r.assignment_mechanism, r.source]),
  ])
  return { ok: true, contentType: 'text/csv', filename: `deal-${view.deal.id}-post-closing-${new Date().toISOString().slice(0, 10)}.csv`, base64: Buffer.from(csv, 'utf8').toString('base64'), counts: view.counts }
}

export function createContractsService({ cases }) {
  const db = cases.db
  initDealsSchema(db)
  return {
    db,
    dealAdd: (i) => addDeal(db, cases, i), paDefinitionSet: (i) => setPaDefinition(db, cases, i),
    itemAdd: (i) => addPostClosingItem(db, cases, i), itemUpdate: (i) => updatePostClosingItem(db, cases, i),
    consentAdd: (i) => addDealConsent(db, cases, i), consentUpdate: (i) => updateDealConsent(db, cases, i),
    contractAdd: (i) => addDealContract(db, cases, i), contractUpdate: (i) => updateDealContract(db, cases, i),
    prongSet: (i) => setContractProng(db, cases, i),
    postClosingUpdate: (i) => postClosingUpdateOp(db, cases, i), postClosingConfirm: (i) => postClosingConfirmOp(db, cases, i),
    scheduleGenerate: (i) => scheduleGenerateOp(db, i), renewalGrade: (i) => renewalGradeOp(db, cases, i),
    dealGet: (id) => presentDeal(db, id),
    dealsList: (f = {}) => { const rows = db.prepare('SELECT id,title,target,close_date,case_id,required_consents_deadline,updated_at FROM contract_deals ORDER BY updated_at DESC,id').all().filter((r) => !f.caseId || r.case_id === f.caseId); return { deals: rows, count: rows.length } },
    obligationList: (f = {}) => { const rows = db.prepare('SELECT * FROM post_closing_items ORDER BY updated_at DESC,id').all().filter((r) => (!f.dealId || r.deal_id === f.dealId) && (!f.phase || r.phase === f.phase)); return { items: rows, count: rows.length } },
    consentList: (f = {}) => { const rows = db.prepare('SELECT * FROM deal_consents ORDER BY updated_at DESC,id').all().map(dealRowOf).filter((r) => (!f.dealId || r.deal_id === f.dealId) && (f.required === undefined || f.required === '' || !!r.required === (f.required === 'true' || f.required === true))); return { consents: rows, count: rows.length } },
    dealExport: (i) => dealExportOp(db, i),
    clauseStatus: (i) => clauseStatusOp(db, cases, i), recordRound: (i) => recordRoundOp(db, cases, i), history: (i) => clauseHistoryOp(db, i),
  }
}

function registerDealPostClosingTool(ctx, service) {
  ctx.tools.register(defineTool({
    name: 'deal_post_closing_update',
    description: '交割后整合跟踪（A0098）：上传状态更新只产候选（按稳定 ID 精确匹配，相似名称返回待消歧候选），逐条确认走 CAS 落库。不做 Day1+N 日期暗改；silent 合同须查适用法待核；不外发任何信函。',
    parameters: {
      dealId: { type: 'string', required: true, description: '交易主档 id.' },
      updates: {
        type: 'array', required: true, description: '上传更新候选数组.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            ref: { type: 'string', required: false, description: '定位串（如行号）.' },
            id: { type: 'string', required: false, description: '稳定 ID（事项/同意/合同行）；给 ID 即精确匹配.' },
            name: { type: 'string', required: false, description: '名称（仅在完全一致时命中）.' },
            counterparty: { type: 'string', required: false, description: '相对方（合同消歧用）.' },
            status: { type: 'string', required: false, description: '拟更新状态.' },
            notes: { type: 'string', required: false, description: '备注.' },
          },
        },
      },
    },
    async execute(args) { return service.postClosingUpdate(args) },
    presentCall: () => ({ card: 'generic', title: '交割后更新候选', kind: 'read' }),
  }))
}

export function mountContracts(ctx, service) {
  const route = createBufferedRoute(ctx, '/api/juscite-cases/deals')
  route('', ['GET', 'HEAD'], (req) => service.dealsList({ caseId: new URL(req.url).searchParams.get('caseId') ?? '' }))
  route('/item', ['GET', 'HEAD'], (req) => service.dealGet(new URL(req.url).searchParams.get('id')))
  route('/save', ['POST'], (_req, input) => service.dealAdd(input))
  route('/pa-definition', ['POST'], (_req, input) => service.paDefinitionSet(input))
  route('/obligations', ['GET', 'HEAD', 'POST'], (req, input) => {
    if (req.method === 'POST') return service.itemAdd(input)
    const q = new URL(req.url).searchParams
    return service.obligationList({ dealId: q.get('dealId') ?? '', phase: q.get('phase') ?? '' })
  })
  route('/obligations/update', ['POST'], (_req, input) => service.itemUpdate(input))
  route('/consents', ['GET', 'HEAD', 'POST'], (req, input) => {
    if (req.method === 'POST') return service.consentAdd(input)
    const q = new URL(req.url).searchParams
    return service.consentList({ dealId: q.get('dealId') ?? '', required: q.get('required') ?? '' })
  })
  route('/consents/update', ['POST'], (_req, input) => service.consentUpdate(input))
  route('/contracts', ['POST'], (_req, input) => service.contractAdd(input))
  route('/contracts/update', ['POST'], (_req, input) => service.contractUpdate(input))
  route('/prongs', ['POST'], (_req, input) => service.prongSet(input))
  route('/post-closing/update', ['POST'], (_req, input) => service.postClosingUpdate(input))
  route('/post-closing/confirm', ['POST'], (_req, input) => service.postClosingConfirm(input))
  route('/renewals/grade', ['POST'], (_req, input) => service.renewalGrade(input))
  route('/clauses/status', ['GET', 'HEAD', 'POST'], (req, input) => {
    if (req.method === 'POST') return service.clauseStatus(input)
    const q = new URL(req.url).searchParams
    return service.clauseStatus({ contractId: q.get('contractId') ?? '', clauseKey: q.get('clauseKey') ?? '' })
  })
  route('/clauses/round', ['POST'], (_req, input) => service.recordRound(input))
  route('/clauses/history', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams
    return service.history({ contractId: q.get('contractId') ?? '', clauseKey: q.get('clauseKey') ?? '' })
  })
  route('/schedule', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams, schedule = service.scheduleGenerate({ dealId: q.get('dealId') ?? '' })
    return (q.get('format') ?? '') === 'csv'
      ? { ok: true, contentType: 'text/csv', filename: `schedule-${schedule.dealId}.csv`, base64: Buffer.from(schedule.external.csv, 'utf8').toString('base64'), scheduleVersion: schedule.scheduleVersion }
      : { schedule }
  })
  route('/export', ['GET', 'HEAD'], (req) => service.dealExport({ dealId: new URL(req.url).searchParams.get('dealId') ?? '' }))
  registerDealPostClosingTool(ctx, service)
}
