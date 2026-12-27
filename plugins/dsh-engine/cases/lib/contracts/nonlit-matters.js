/**
 * Nonlit expansions (P02-W14) and settlement offer/acceptance/stale gates (P14-W58).
 */
import { randomUUID } from 'node:crypto'
import { invalid } from '../shared.js'
import { notFound } from './http.js'
import { requireCalendarDate } from '../../workbench.js'

const day = (value, label) => (value === '' || value === undefined ? '' : requireCalendarDate(value, label))
const text = (input, keys) => Object.fromEntries(keys.map((key) => {
  if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`)
  return [key, (input[key] ?? '').trim()]
}))
const parseArray = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
const STALE_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000

const getExpansion = (db, id) => {
  const row = db.prepare('SELECT * FROM nonlit_expansions WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('扩张计划不存在')
  return row
}
const expansionRowOf = (row) => ({ ...row, pe_risk_flagged: !!row.pe_risk_flagged, briefing: JSON.parse(row.briefing_json) })
const expansionItemRowOf = (row) => ({ ...row, questions: JSON.parse(row.questions_json) })

export function getExpansionDetail(db, id) {
  const parent = expansionRowOf(getExpansion(db, id))
  const items = db.prepare('SELECT * FROM nonlit_expansion_items WHERE expansion_id=? ORDER BY created_at,id').all(id).map(expansionItemRowOf)
  const statusOf = new Map(items.map((row) => [row.id, row.status]))
  const depsOf = (row) => String(row.depends_on || '').split(',').map((v) => v.trim()).filter((v) => v && statusOf.has(v))
  const blockedOf = (row) => depsOf(row).some((v) => statusOf.get(v) !== 'done')
  return {
    ...parent,
    items: items.map((row) => ({ ...row, blocked: blockedOf(row), unblockReady: blockedOf(row) && depsOf(row).every((v) => statusOf.get(v) === 'done') })),
    counts: { items: items.length, open: items.filter((r) => r.status === 'open').length, blocked: items.filter((r) => blockedOf(r)).length },
  }
}

function saveExpansion(state, input) {
  const { db, project, revision, transaction, cases } = state
  return transaction(() => {
    const parent = project(input.project_id), value = text(input, ['country', 'roles', 'first_hire_target', 'structure', 'outside_counsel', 'notes'])
    if (!value.country) throw invalid('请填写扩张国家')
    if (!['', 'EOR', 'entity', 'undecided'].includes(value.structure)) throw invalid('structure 只登记 EOR/entity/undecided；决定由 CFO/税务顾问作出，本面只存因素与问题')
    const headcount = input.headcount_12mo ?? 0
    if (!Number.isSafeInteger(headcount) || headcount < 0) throw invalid('12 个月计划人数须为非负整数')
    const row = input.id ? db.prepare('SELECT * FROM nonlit_expansions WHERE id=?').get(input.id) : null
    if (row) {
      if (row.project_id !== parent.id) throw invalid('扩张记录不属于该项目')
      revision(row, input.expectedRevision)
      if (value.country !== row.country) throw invalid('国家不可变：换国家请新建扩张计划，不覆盖旧项目记录')
    }
    const id = row?.id || `nxp_${randomUUID()}`, now = Date.now(), briefing = JSON.stringify(Array.isArray(input.briefing) ? input.briefing : [])
    if (row) {
      db.prepare('UPDATE nonlit_expansions SET roles=?,headcount_12mo=?,first_hire_target=?,structure=?,pe_risk_flagged=?,outside_counsel=?,briefing_json=?,status=?,notes=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(value.roles, headcount, value.first_hire_target, value.structure, input.pe_risk_flagged === true ? 1 : 0, value.outside_counsel, briefing, input.status ?? row.status, value.notes, now, id)
    } else {
      db.prepare("INSERT INTO nonlit_expansions(id,project_id,country,roles,headcount_12mo,first_hire_target,structure,pe_risk_flagged,outside_counsel,briefing_json,status,notes,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,'open',?,1,?,?)")
        .run(id, parent.id, value.country, value.roles, headcount, value.first_hire_target, value.structure, input.pe_risk_flagged === true ? 1 : 0, value.outside_counsel, briefing, value.notes, now, now)
    }
    cases.appendAudit(row ? 'nonlit.expansion.update' : 'nonlit.expansion.create', id, { projectId: parent.id, country: value.country, caseId: parent.case_id })
    return getExpansionDetail(db, id)
  })
}

function addExpansionItem(state, input) {
  const { db, transaction, cases } = state
  return transaction(() => {
    const parent = getExpansion(db, input.expansion_id), value = text(input, ['category', 'item', 'owner', 'notes', 'source', 'depends_on'])
    if (!value.item) throw invalid('请填写事项内容')
    if (!['open', 'in-progress', 'done', 'blocked'].includes(input.status ?? 'open')) throw invalid('状态闭集 open/in-progress/done/blocked')
    const due = day(input.due, '到期日'), id = `nxi_${randomUUID()}`, now = Date.now()
    db.prepare('INSERT INTO nonlit_expansion_items(id,expansion_id,category,item,owner,status,due,questions_json,notes,source,depends_on,reply,reply_state,reply_at,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)')
      .run(id, parent.id, value.category, value.item, value.owner, input.status ?? 'open', due, JSON.stringify(Array.isArray(input.questions) ? input.questions.map(String) : []), value.notes, value.source, value.depends_on, '', '', '', now, now)
    cases.appendAudit('nonlit.expansion.item.create', id, { expansionId: parent.id, owner: value.owner })
    return getExpansionDetail(db, parent.id)
  })
}

function saveExpansionItem(state, input) {
  const { db, revision, transaction, cases } = state
  return transaction(() => {
    const row = db.prepare('SELECT * FROM nonlit_expansion_items WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw notFound('扩张事项不存在（更新须按稳定 ID，不按相似名称命中）')
    revision(row, input.expectedRevision)
    const patch = text(input, ['item', 'owner', 'notes', 'source', 'depends_on', 'reply'])
    if (input.due !== undefined) patch.due = day(input.due, '到期日')
    if (input.status !== undefined) {
      if (!['open', 'in-progress', 'done', 'blocked'].includes(input.status)) throw invalid('状态闭集 open/in-progress/done/blocked')
      patch.status = input.status
    }
    const keys = Object.keys(patch)
    if (keys.length) db.prepare(`UPDATE nonlit_expansion_items SET ${keys.map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(patch), Date.now(), row.id)
    cases.appendAudit('nonlit.expansion.item.update', row.id, { expansionId: row.expansion_id, patch: keys })
    return getExpansionDetail(db, row.expansion_id)
  })
}

const parseClock = (raw) => {
  if (raw === undefined || raw === null || raw === '') return Date.now()
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const parsed = Date.parse(String(raw))
  if (!Number.isFinite(parsed)) throw invalid('now 时间参数无效')
  return parsed
}
const pushHistory = (row, entry) => { const h = parseArray(row.matter_history_json); h.push(entry); return JSON.stringify(h) }

function recordOffer(state, input) {
  const { db, project, revision, transaction, cases, detail } = state
  return transaction(() => {
    const row = project(input.id || input.project_id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const terms = typeof input.terms === 'string' ? input.terms.trim() : ''
    if (!terms) throw invalid('请填写要约内容（terms）')
    const nowMs = parseClock(input.now), nowIso = new Date(nowMs).toISOString()
    const offer = {
      id: `offer_${randomUUID()}`, direction: ['received', 'made', 'counter'].includes(input.direction) ? input.direction : 'received',
      terms, amount: input.amount ?? null, recorded_by: typeof input.recorded_by === 'string' ? input.recorded_by.trim() : '',
      recorded_at: nowIso, auto_closed: false,
    }
    const offers = parseArray(row.settlement_offers_json); offers.push(offer)
    const historyJson = pushHistory(row, { type: 'settlement_offer', offerId: offer.id, direction: offer.direction, at: nowIso, note: '登记要约（不自动结案）' })
    db.prepare('UPDATE nonlit_projects SET settlement_offers_json=?,matter_history_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(offers), historyJson, nowMs, row.id)
    cases.appendAudit('nonlit.settlement.offer', row.id, { offerId: offer.id, direction: offer.direction, autoClosed: false })
    return { offer, autoClosed: false, ...detail(row.id) }
  })
}

function recordAcceptance(state, input) {
  const { db, project, revision, transaction, cases, detail } = state
  return transaction(() => {
    const row = project(input.id || input.project_id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const terms = typeof input.terms === 'string' ? input.terms.trim() : ''
    const isNonLawyer = input.role === 'non-lawyer' || input.role === 'non_lawyer' || input.isLawyer === false
    if (isNonLawyer && input.attorney_reviewed !== true) {
      return {
        ok: false, gated: true, code: 'settlement_acceptance_gate', written: false,
        message: '接受和解具有法律后果（解决争议、通常含免责条款，并可能影响保险、税务及关联事项）。是否已与执业律师复核？',
        onePageSummary: {
          matter: { id: row.id, title: row.title, party: row.party_name, status: row.status },
          proposedSettlementTerms: terms || '待补充具体金额、免责范围与保密条款',
          exposure: typeof input.exposure === 'string' ? input.exposure.trim() : 'UNKNOWN（须与律师核对）',
          authorityLadderStatus: typeof input.authority_basis === 'string' && input.authority_basis.trim() ? input.authority_basis.trim() : '未确认授权层级',
          risks: ['解决争议并通常伴随免责/放弃诉权', '可能影响保险理赔、税务及关联案件', '重大性/披露状态需另行显式确认'],
          questionsForAttorney: ['拟议弃权/免责范围是否超出本案争议？', '谁具备本次和解的正式授权？', '是否触发财务拨备或披露评估？'],
        },
      }
    }
    if (input.confirmed !== true) throw invalid('和解接受须显式确认（confirmed=true），未写入接受记录')
    const authorizedBy = typeof input.authorized_by === 'string' ? input.authorized_by.trim() : ''
    const authorityBasis = typeof input.authority_basis === 'string' ? input.authority_basis.trim() : ''
    if (!authorizedBy || !authorityBasis) throw invalid('和解接受须留存授权痕迹（authorized_by 与 authority_basis 均必填）')
    const nowMs = parseClock(input.now), nowIso = new Date(nowMs).toISOString()
    const acceptance = {
      id: `accept_${randomUUID()}`, offer_id: typeof input.offer_id === 'string' ? input.offer_id.trim() : '',
      terms, authorized_by: authorizedBy, authority_basis: authorityBasis, role: typeof input.role === 'string' ? input.role.trim() : '',
      attorney_reviewed: input.attorney_reviewed === true, confirmed: true, confirmed_at: nowIso, legal_disclosure_auto_decided: false,
    }
    const acceptances = parseArray(row.settlement_acceptances_json); acceptances.push(acceptance)
    const historyJson = pushHistory(row, { type: 'settlement_acceptance', acceptanceId: acceptance.id, authorizedBy, authorityBasis, at: nowIso, note: '登记和解接受（含授权痕迹与确认时间；不自动判定重大性/披露事实）' })
    db.prepare('UPDATE nonlit_projects SET settlement_acceptances_json=?,matter_history_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(acceptances), historyJson, nowMs, row.id)
    cases.appendAudit('nonlit.settlement.acceptance', row.id, { acceptanceId: acceptance.id, authorizedBy, authorityBasis })
    return { acceptance, written: true, legalDisclosureAutoDecided: false, ...detail(row.id) }
  })
}

function markStale(state, input) {
  const { db, project, revision, transaction, cases, detail, evidence } = state
  return transaction(() => {
    const row = project(input.id || input.project_id), nowMs = parseClock(input.now), nowIso = new Date(nowMs).toISOString()
    if (input.action === 'clear') {
      if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
      const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
      if (!reason) throw invalid('清除陈旧旗须填写更新理由（reason）')
      const preservedStaleSince = row.stale_since || ''
      const historyJson = pushHistory(row, { type: 'stale_cleared', reason, previousStaleSince: preservedStaleSince, at: nowIso })
      db.prepare('UPDATE nonlit_projects SET stale_flag=0,last_update_reason=?,matter_history_json=?,revision=revision+1,updated_at=? WHERE id=?').run(reason, historyJson, nowMs, row.id)
      cases.appendAudit('nonlit.stale.clear', row.id, { reason, previousStaleSince: preservedStaleSince })
      return { cleared: true, stale_flag: false, preservedStaleSince, reason, autoLegalFactDecided: false, ...detail(row.id) }
    }
    const elapsedMs = nowMs - Number(row.updated_at || 0), elapsedDays = Math.floor(elapsedMs / 86400000)
    const shouldFlag = row.status !== 'closed' && elapsedMs >= STALE_THRESHOLD_MS
    let reminderSent = false, reminderMode = 'flag_only'
    if (shouldFlag) {
      const staleSince = row.stale_since || nowIso
      if (typeof evidence.deadlineNotifier === 'function') {
        try { evidence.deadlineNotifier({ projectId: row.id, staleSince, elapsedDays }); reminderSent = true; reminderMode = 'deadline_owner' }
        catch { reminderSent = false; reminderMode = 'flag_only_fallback' }
      }
      const historyJson = pushHistory(row, { type: 'stale_flagged', staleSince, elapsedDays, reminderMode, at: nowIso, note: '未结案超过 30 天未更新；不自动定法律/披露事实' })
      db.prepare('UPDATE nonlit_projects SET stale_flag=1,stale_since=?,matter_history_json=?,revision=revision+1 WHERE id=?').run(staleSince, historyJson, row.id)
      cases.appendAudit('nonlit.stale.flag', row.id, { staleSince, elapsedDays, reminderMode })
    }
    return { stale_flag: shouldFlag || Boolean(row.stale_flag), elapsedDays, reminderSent, reminderMode, autoLegalFactDecided: false, ...detail(row.id) }
  })
}

export function mountNonlitMatters(state) {
  const { db, route, revision, transaction, cases } = state
  db.exec(`CREATE TABLE IF NOT EXISTS nonlit_expansions(
    id TEXT PRIMARY KEY,project_id TEXT NOT NULL,country TEXT NOT NULL,roles TEXT NOT NULL DEFAULT '',
    headcount_12mo INTEGER NOT NULL DEFAULT 0,first_hire_target TEXT NOT NULL DEFAULT '',
    structure TEXT NOT NULL DEFAULT '',pe_risk_flagged INTEGER NOT NULL DEFAULT 0,
    outside_counsel TEXT NOT NULL DEFAULT '',briefing_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open',notes TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS nonlit_expansion_items(
    id TEXT PRIMARY KEY,expansion_id TEXT NOT NULL,category TEXT NOT NULL DEFAULT '',item TEXT NOT NULL,
    owner TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',due TEXT NOT NULL DEFAULT '',
    questions_json TEXT NOT NULL DEFAULT '[]',notes TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',
    depends_on TEXT NOT NULL DEFAULT '',reply TEXT NOT NULL DEFAULT '',reply_state TEXT NOT NULL DEFAULT '',
    reply_at TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS nonlit_expansion_items_owner ON nonlit_expansion_items(expansion_id,owner)`)
  route('/expansions', ['GET', 'HEAD'], (req) => {
    const pid = new URL(req.url).searchParams.get('project_id')
    const rows = db.prepare('SELECT * FROM nonlit_expansions ORDER BY updated_at DESC,id').all().map(expansionRowOf).filter((r) => !pid || r.project_id === pid)
    return { expansions: rows, count: rows.length }
  })
  route('/expansions/item', ['GET', 'HEAD'], (req) => getExpansionDetail(db, new URL(req.url).searchParams.get('id')))
  route('/expansions/save', ['POST'], (_, input) => saveExpansion(state, input))
  route('/expansions/items/add', ['POST'], (_, input) => addExpansionItem(state, input))
  route('/expansions/items/save', ['POST'], (_, input) => saveExpansionItem(state, input))
  route('/expansions/briefing/save', ['POST'], (_, input) => transaction(() => {
    const row = getExpansion(db, input.id); revision(row, input.expectedRevision)
    if (!Array.isArray(input.questions)) throw invalid('简报须为问题数组（questions）；每问一个 action，不合并')
    if (!input.questions.length) throw invalid('简报问题数组为空；13 问简报逐问登记')
    db.prepare('UPDATE nonlit_expansions SET briefing_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(input.questions.map(String)), Date.now(), row.id)
    cases.appendAudit('nonlit.expansion.briefing', row.id, { questions: input.questions.length })
    return getExpansionDetail(db, row.id)
  }))
  route('/expansions/items/reply', ['POST'], (_, input) => transaction(() => {
    const row = db.prepare('SELECT * FROM nonlit_expansion_items WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw notFound('扩张事项不存在（按稳定 ID 回收答复）')
    revision(row, input.expectedRevision)
    const reply = text(input, ['reply']).reply
    if (!reply) throw invalid('请填写答复内容（本地律师/owner 答复逐项核销）')
    const done = input.mark_done === true
    db.prepare('UPDATE nonlit_expansion_items SET reply=?,reply_state=?,reply_at=?,status=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(reply, 'received', new Date().toISOString(), done ? 'done' : row.status, Date.now(), row.id)
    cases.appendAudit('nonlit.expansion.item.reply', row.id, { expansionId: row.expansion_id, markDone: done })
    return getExpansionDetail(db, row.expansion_id)
  }))
  route('/matters/offer', ['POST'], (_, input) => recordOffer(state, input))
  route('/matters/acceptance', ['POST'], (_, input) => recordAcceptance(state, input))
  route('/matters/stale', ['POST'], (_, input) => markStale(state, input))
}
