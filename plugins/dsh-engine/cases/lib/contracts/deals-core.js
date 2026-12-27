/**
 * Deals & post-closing core schema, date/CSV utilities, and CRUD operations (P02-W14 / P08-W06).
 */
import { randomUUID } from 'node:crypto'
import { invalid } from '../shared.js'
import { checkRevision, jsonArrayField, notFound, patchTexts, pickTexts, runImmediate } from './http.js'

export const PHASES = ['day_1', 'day_30', 'day_90', 'day_180']
export const ITEM_STATUSES = ['not_started', 'in_progress', 'complete', 'blocked', 'deferred']
export const CONSENT_STATUSES = ['not_started', 'outreach_sent', 'in_negotiation', 'obtained', 'waived', 'refused']
export const MECHANISMS = ['consent-required', 'coc-provision', 'auto-assign', 'silent', 'not_reviewed']
export const CONTRACT_STATUSES = ['not_reviewed', 'no_action', 'consent_pending', 'outreach_sent', 'in_negotiation',
  'consent_obtained', 'assignment_complete', 'waived', 'refused', 'coc_triggered']
export const VERDICTS = ['yes', 'no', 'unknown']

export const day = (value, label) => {
  const s = String(value ?? '').trim()
  if (s === '') return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw invalid(`${label} 须为 YYYY-MM-DD 日历日`)
  return s
}

export function gradeRenewalWindow(days) {
  if (!Number.isFinite(days) || days < 0) return null
  if (days <= 13) return '0-13'
  if (days <= 44) return '14-44'
  if (days <= 89) return '45-89'
  return null
}

export const addPeriod = (dateText, period) => {
  const match = /^(\d+)\s*(y|a|年|m|月|d|日|天)$/i.exec(String(period ?? '').trim())
  if (!match) return null
  const date = new Date(`${dateText}T00:00:00Z`)
  if (!Number.isFinite(date.getTime())) return null
  const n = Number(match[1]), unit = match[2].toLowerCase()
  if (['y', 'a', '年'].includes(unit)) date.setUTCFullYear(date.getUTCFullYear() + n)
  else if (['m', '月'].includes(unit)) date.setUTCMonth(date.getUTCMonth() + n)
  else date.setUTCDate(date.getUTCDate() + n)
  return date.toISOString().slice(0, 10)
}
export const shiftDate = (dateText, days) => {
  const date = new Date(`${dateText}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
export const daysBetween = (fromText, toText) => Math.round((Date.parse(`${toText}T00:00:00Z`) - Date.parse(`${fromText}T00:00:00Z`)) / 86_400_000)

export const renewalBasisOf = (row) => {
  if (!row.date_basis_json) return {}
  const value = JSON.parse(row.date_basis_json)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('date_basis_json 须为对象（日历未知/回执/条款原文/版本/CLM 对照）')
  return value
}

const cents = (value, where) => {
  if (value === undefined || value === null || value === '') return null
  if (!Number.isSafeInteger(value) || value < 0) throw invalid(`${where} 须为非负整数（单位：分）；未知留空`)
  return value
}

export function csvOf(rows) {
  return rows.map((cells) => cells.map((cell) => {
    let s = String(cell ?? '')
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }).join(',')).join('\r\n')
}

export const dealRowOf = (row) => row && {
  ...row, required: !!row.required, coc_triggered: !!row.coc_triggered, basis_pending: !!row.basis_pending,
  annual_value_cents: row.annual_value_cents === null ? null : Number(row.annual_value_cents),
}
export const getDeal = (db, id) => {
  const row = db.prepare('SELECT * FROM contract_deals WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('交易主档不存在')
  return row
}
export const dealRev = (row, expected) => checkRevision(row, expected, '修改须携带 expectedRevision 版本号', '记录已被另一窗口修改，请刷新核对后保稿')

export const activeDefinition = (db, dealId) => {
  const row = db.prepare('SELECT * FROM pa_definitions WHERE deal_id=? AND superseded=0 ORDER BY created_at DESC,id LIMIT 1').get(dealId)
  return row && {
    ...row, obligation: JSON.parse(row.obligation_json), consent: JSON.parse(row.consent_json),
    transferMachinery: JSON.parse(row.transfer_mechanism_json), materialProngs: JSON.parse(row.material_prong_json),
  }
}

export function initDealsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS contract_deals(
    id TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',title TEXT NOT NULL,target TEXT NOT NULL DEFAULT '',
    close_date TEXT NOT NULL DEFAULT '',deal_lead TEXT NOT NULL DEFAULT '',outside_counsel TEXT NOT NULL DEFAULT '',
    pa_document_id TEXT NOT NULL DEFAULT '',pa_revision TEXT NOT NULL DEFAULT '',
    required_consents_deadline TEXT NOT NULL DEFAULT '',rep_survival_expires TEXT NOT NULL DEFAULT '',escrow_release TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pa_definitions(
    id TEXT PRIMARY KEY,deal_id TEXT NOT NULL,pa_document_id TEXT NOT NULL DEFAULT '',pa_revision TEXT NOT NULL DEFAULT '',
    obligation_json TEXT NOT NULL DEFAULT '[]',consent_json TEXT NOT NULL DEFAULT '[]',
    transfer_mechanism_json TEXT NOT NULL DEFAULT '[]',material_prong_json TEXT NOT NULL DEFAULT '[]',
    superseded INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_pa_definitions_deal ON pa_definitions(deal_id,superseded,created_at);
    CREATE TABLE IF NOT EXISTS post_closing_items(
    id TEXT PRIMARY KEY,deal_id TEXT NOT NULL,description TEXT NOT NULL,phase TEXT NOT NULL,
    owner TEXT NOT NULL DEFAULT '',workstream TEXT NOT NULL DEFAULT '',priority TEXT NOT NULL DEFAULT 'medium',
    deadline TEXT NOT NULL DEFAULT '',deadline_basis TEXT NOT NULL DEFAULT '',planned_on TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'not_started',blocker TEXT NOT NULL DEFAULT '',depends_on TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_post_closing_deal ON post_closing_items(deal_id,phase);
    CREATE TABLE IF NOT EXISTS deal_consents(
    id TEXT PRIMARY KEY,deal_id TEXT NOT NULL,counterparty TEXT NOT NULL,contract_type TEXT NOT NULL DEFAULT '',
    required INTEGER NOT NULL DEFAULT 0,pa_deadline TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'not_started',
    assigned_to TEXT NOT NULL DEFAULT '',outreach_date TEXT NOT NULL DEFAULT '',obtained_date TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_deal_consents_deal ON deal_consents(deal_id,required);
    CREATE TABLE IF NOT EXISTS deal_contracts(
    id TEXT PRIMARY KEY,deal_id TEXT NOT NULL,name TEXT NOT NULL,counterparty TEXT NOT NULL DEFAULT '',
    contract_type TEXT NOT NULL DEFAULT '',annual_value_cents INTEGER,assignment_mechanism TEXT NOT NULL DEFAULT 'not_reviewed',
    mechanism_note TEXT NOT NULL DEFAULT '',tier INTEGER NOT NULL DEFAULT 0,coc_triggered INTEGER NOT NULL DEFAULT 0,
    legal_basis TEXT NOT NULL DEFAULT '',basis_pending INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL DEFAULT 'not_reviewed',
    document_id TEXT NOT NULL DEFAULT '',schedule_number TEXT NOT NULL DEFAULT '',cross_refs TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_deal_contracts_deal ON deal_contracts(deal_id,tier);
    CREATE TABLE IF NOT EXISTS contract_prongs(
    id TEXT PRIMARY KEY,deal_id TEXT NOT NULL,contract_id TEXT NOT NULL,prong TEXT NOT NULL,
    verdict TEXT NOT NULL DEFAULT 'unknown',reason TEXT NOT NULL DEFAULT '',evidence TEXT NOT NULL DEFAULT '',
    pending INTEGER NOT NULL DEFAULT 1,read_state TEXT NOT NULL DEFAULT 'unread',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(contract_id,prong));
    CREATE INDEX IF NOT EXISTS idx_contract_prongs_deal ON contract_prongs(deal_id,contract_id);
    CREATE TABLE IF NOT EXISTS case_contract_clauses(
    id TEXT PRIMARY KEY,contract_id TEXT NOT NULL,clause_key TEXT NOT NULL,status TEXT NOT NULL,
    source TEXT NOT NULL,confirmed_by TEXT,round_id TEXT,updated_at INTEGER NOT NULL,UNIQUE(contract_id,clause_key));
    CREATE TABLE IF NOT EXISTS case_contract_rounds(
    id TEXT PRIMARY KEY,contract_id TEXT NOT NULL,clause_key TEXT NOT NULL,status TEXT NOT NULL,
    actor TEXT NOT NULL,source TEXT NOT NULL,confirmed_by TEXT NOT NULL DEFAULT '',basis TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_case_contract_rounds ON case_contract_rounds(contract_id,clause_key,created_at)`)
  const cols = new Set(db.prepare('PRAGMA table_info(deal_contracts)').all().map((c) => c.name))
  for (const [name, type] of Object.entries({
    term_end: "TEXT DEFAULT ''", renewal_period: "TEXT DEFAULT ''", notice_method: "TEXT DEFAULT ''",
    cancel_effective: "TEXT DEFAULT ''", transit_buffer_days: 'INTEGER DEFAULT 0', send_by: "TEXT DEFAULT ''",
    date_basis_json: "TEXT DEFAULT ''", window_grade: "TEXT DEFAULT ''",
  })) if (!cols.has(name)) db.exec(`ALTER TABLE deal_contracts ADD COLUMN ${name} ${type}`)
}

export function presentDeal(db, id) {
  const row = getDeal(db, id)
  const items = db.prepare('SELECT * FROM post_closing_items WHERE deal_id=? ORDER BY phase,created_at,id').all(id)
  const consents = db.prepare('SELECT * FROM deal_consents WHERE deal_id=? ORDER BY required DESC,created_at,id').all(id).map(dealRowOf)
  const contracts = db.prepare('SELECT * FROM deal_contracts WHERE deal_id=? ORDER BY tier,created_at,id').all(id).map(dealRowOf)
  const prongs = db.prepare('SELECT * FROM contract_prongs WHERE deal_id=?').all(id)
  return {
    deal: row, definition: activeDefinition(db, id), items, consents, contracts, prongRows: prongs,
    counts: {
      items: items.length, consents: consents.length,
      consentsRequired: consents.filter((e) => e.required).length, consentsDesired: consents.filter((e) => !e.required).length,
      contracts: contracts.length, contractsNotReviewed: contracts.filter((e) => e.assignment_mechanism === 'not_reviewed').length,
      contractsPendingBasis: contracts.filter((e) => e.basis_pending).length,
      prongRows: prongs.length, prongPending: prongs.filter((e) => !!e.pending).length,
    },
  }
}

export function addDeal(db, cases, input) {
  return runImmediate(db, () => {
    const value = pickTexts(input, ['title', 'target', 'deal_lead', 'outside_counsel', 'pa_document_id', 'pa_revision', 'notes'], 'deal')
    if (!value.title) throw invalid('请填写交易名称')
    const caseId = String(input?.caseId ?? '').trim()
    if (caseId && !cases.get(caseId)) throw invalid('关联案件不存在')
    Object.assign(value, {
      case_id: caseId, close_date: day(input?.closeDate, '交割日'),
      required_consents_deadline: day(input?.requiredConsentsDeadline, 'Required Consents 硬期限'),
      rep_survival_expires: day(input?.repSurvivalExpires, '陈述保证存活期届满日'), escrow_release: day(input?.escrowRelease, '托管释放日'),
    })
    const now = Date.now(), id = `deal_${randomUUID()}`
    db.prepare('INSERT INTO contract_deals(id,case_id,title,target,close_date,deal_lead,outside_counsel,pa_document_id,pa_revision,required_consents_deadline,rep_survival_expires,escrow_release,notes,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)')
      .run(id, value.case_id, value.title, value.target, value.close_date, value.deal_lead, value.outside_counsel, value.pa_document_id, value.pa_revision, value.required_consents_deadline, value.rep_survival_expires, value.escrow_release, value.notes, now, now)
    cases.appendAudit('deal.create', id, { caseId, title: value.title })
    return presentDeal(db, id)
  })
}

export function setPaDefinition(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getDeal(db, input?.dealId)
    const def = {
      obligation: jsonArrayField(input?.obligation, 'obligation'), consent: jsonArrayField(input?.consent, 'consent'),
      transferMachinery: jsonArrayField(input?.transferMechanism, 'transferMechanism'), materialProngs: jsonArrayField(input?.materialProngs, 'materialProngs'),
    }
    const now = Date.now(), id = `padef_${randomUUID()}`
    db.prepare('UPDATE pa_definitions SET superseded=1,updated_at=? WHERE deal_id=? AND superseded=0').run(now, parent.id)
    db.prepare('INSERT INTO pa_definitions(id,deal_id,pa_document_id,pa_revision,obligation_json,consent_json,transfer_mechanism_json,material_prong_json,superseded,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,0,?,?)')
      .run(id, parent.id, String(input?.paDocumentId ?? parent.pa_document_id ?? '').trim(), String(input?.paRevision ?? '').trim(), JSON.stringify(def.obligation), JSON.stringify(def.consent), JSON.stringify(def.transferMachinery), JSON.stringify(def.materialProngs), now, now)
    cases.appendAudit('deal.pa-definition', id, { dealId: parent.id, paRevision: String(input?.paRevision ?? '') })
    return presentDeal(db, parent.id)
  })
}

export function addPostClosingItem(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getDeal(db, input?.dealId)
    const value = pickTexts(input, ['description', 'owner', 'workstream', 'blocker', 'depends_on', 'notes', 'source'], 'item')
    if (!value.description) throw invalid('请填写交割后事项描述')
    const phase = String(input?.phase ?? ''), deadlineBasis = String(input?.deadlineBasis ?? '')
    if (!PHASES.includes(phase)) throw invalid(`phase 必须是 ${PHASES.join('/')}；日期推算不在服务端发生`)
    if (!ITEM_STATUSES.includes(input?.status ?? 'not_started')) throw invalid('status 闭集：' + ITEM_STATUSES.join('/'))
    if (!['pa-obligation', 'regulatory', 'best-practice'].includes(deadlineBasis)) throw invalid('deadline_basis 必须是 pa-obligation/regulatory/best-practice；硬日期与建议计划分开登记')
    const now = Date.now(), id = `pci_${randomUUID()}`
    db.prepare('INSERT INTO post_closing_items(id,deal_id,description,phase,owner,workstream,priority,deadline,deadline_basis,planned_on,status,blocker,depends_on,notes,source,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)')
      .run(id, parent.id, value.description, phase, value.owner, value.workstream, String(input?.priority ?? 'medium'), day(input?.deadline, '硬期限'), deadlineBasis, day(input?.plannedOn, '建议计划日期'), input?.status ?? 'not_started', value.blocker, value.depends_on, value.notes, value.source, now, now)
    cases.appendAudit('deal.item.create', id, { dealId: parent.id, phase })
    return presentDeal(db, parent.id)
  })
}

export function updatePostClosingItem(db, cases, input) {
  return runImmediate(db, () => {
    const row = db.prepare('SELECT * FROM post_closing_items WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw notFound('交割后事项不存在')
    dealRev(row, input?.expectedRevision)
    const patch = patchTexts(input, ['description', 'owner', 'workstream', 'blocker', 'depends_on', 'notes', 'source'], 'item')
    if (input?.phase !== undefined && !PHASES.includes(input.phase)) throw invalid('phase 闭集：' + PHASES.join('/'))
    if (input?.status !== undefined && !ITEM_STATUSES.includes(input.status)) throw invalid('status 闭集：' + ITEM_STATUSES.join('/'))
    if (input?.plannedOn !== undefined) patch.planned_on = day(input.plannedOn, '建议计划日期')
    if (input?.deadline !== undefined) patch.deadline = day(input.deadline, '硬期限')
    if (input?.deadlineBasis !== undefined) {
      if (!['pa-obligation', 'regulatory', 'best-practice'].includes(input.deadlineBasis)) throw invalid('deadline_basis 闭集不符')
      patch.deadline_basis = input.deadlineBasis
    }
    const keys = Object.keys(patch)
    if (keys.length) db.prepare(`UPDATE post_closing_items SET ${keys.map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(patch), Date.now(), row.id)
    cases.appendAudit('deal.item.update', row.id, { dealId: row.deal_id, patch: keys })
    return presentDeal(db, row.deal_id)
  })
}

export function addDealConsent(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getDeal(db, input?.dealId), value = pickTexts(input, ['counterparty', 'contract_type', 'assigned_to', 'notes', 'source'], 'consent')
    if (!value.counterparty) throw invalid('请填写相对方')
    const required = input?.required === true, paDeadline = day(input?.paDeadline, 'Required Consent 硬日期')
    if (required && !paDeadline) throw invalid('Required Consent 必须登记 PA 硬日期（从 Required Consents schedule 提取）')
    if (!CONSENT_STATUSES.includes(input?.status ?? 'not_started')) throw invalid('status 闭集：' + CONSENT_STATUSES.join('/'))
    const now = Date.now(), id = `con_${randomUUID()}`
    db.prepare('INSERT INTO deal_consents(id,deal_id,counterparty,contract_type,required,pa_deadline,status,assigned_to,outreach_date,obtained_date,notes,source,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)')
      .run(id, parent.id, value.counterparty, value.contract_type, required ? 1 : 0, required ? paDeadline : '', input?.status ?? 'not_started', value.assigned_to, day(input?.outreachDate, '外联日'), day(input?.obtainedDate, '取得日'), value.notes, value.source, now, now)
    cases.appendAudit('deal.consent.create', id, { dealId: parent.id, required })
    return presentDeal(db, parent.id)
  })
}

export function updateDealConsent(db, cases, input) {
  return runImmediate(db, () => {
    const row = db.prepare('SELECT * FROM deal_consents WHERE id=?').get(String(input?.id ?? ''))
    if (!row) throw notFound('同意行不存在')
    dealRev(row, input?.expectedRevision)
    const patch = patchTexts(input, ['counterparty', 'contract_type', 'assigned_to', 'notes', 'source'], 'consent')
    if (input?.status !== undefined) { if (!CONSENT_STATUSES.includes(input.status)) throw invalid('status 闭集：' + CONSENT_STATUSES.join('/')); patch.status = input.status }
    if (input?.outreachDate !== undefined) patch.outreach_date = day(input.outreachDate, '外联日')
    if (input?.obtainedDate !== undefined) patch.obtained_date = day(input.obtainedDate, '取得日')
    if (input?.paDeadline !== undefined) {
      const paDeadline = day(input.paDeadline, 'Required Consent 硬日期')
      if (!row.required && paDeadline) throw invalid('Desired 同意无 PA 硬期限；如属 Required Consent 请先改登记')
      patch.pa_deadline = paDeadline
    }
    const keys = Object.keys(patch)
    if (keys.length) db.prepare(`UPDATE deal_consents SET ${keys.map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(patch), Date.now(), row.id)
    cases.appendAudit('deal.consent.update', row.id, { dealId: row.deal_id, patch: keys })
    return presentDeal(db, row.deal_id)
  })
}

export function addDealContract(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getDeal(db, input?.dealId)
    const value = pickTexts(input, ['name', 'counterparty', 'contract_type', 'mechanism_note', 'legal_basis', 'document_id', 'schedule_number', 'cross_refs', 'notes', 'source'], 'contract')
    if (!value.name) throw invalid('请填写合同名或文件名')
    const mechanism = String(input?.assignmentMechanism ?? 'not_reviewed')
    if (!MECHANISMS.includes(mechanism)) throw invalid('assignment_mechanism 闭集：' + MECHANISMS.join('/'))
    if (mechanism === 'silent' && !value.mechanism_note) throw invalid('silent（无转让条款）必须登记适用法查证说明并保持待核；不得默认判可自动转让')
    if (!CONTRACT_STATUSES.includes(input?.status ?? (mechanism === 'not_reviewed' ? 'not_reviewed' : 'consent_pending'))) throw invalid('status 闭集：' + CONTRACT_STATUSES.join('/'))
    const existing = db.prepare('SELECT * FROM deal_contracts WHERE deal_id=? AND name=? AND counterparty=?').get(parent.id, value.name, value.counterparty)
    const basisPending = mechanism === 'silent' || mechanism === 'not_reviewed' ? 1 : (input?.basisPending === false ? 0 : 1)
    const status = input?.status ?? (mechanism === 'not_reviewed' ? 'not_reviewed' : mechanism === 'auto-assign' ? 'no_action' : mechanism === 'coc-provision' ? 'coc_triggered' : 'consent_pending')
    const now = Date.now(), annualVal = cents(input?.annualValueCents, 'annualValueCents'), coc = input?.cocTriggered === true ? 1 : 0
    let id
    if (existing) {
      id = existing.id; dealRev(existing, input?.expectedRevision ?? existing.revision)
      db.prepare('UPDATE deal_contracts SET contract_type=?,annual_value_cents=?,assignment_mechanism=?,mechanism_note=?,coc_triggered=?,legal_basis=?,basis_pending=?,status=?,document_id=?,schedule_number=?,cross_refs=?,notes=?,source=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(value.contract_type, annualVal, mechanism, value.mechanism_note, coc, value.legal_basis, basisPending, status, value.document_id, value.schedule_number, value.cross_refs, value.notes, value.source, now, id)
      cases.appendAudit('deal.contract.merge', id, { dealId: parent.id, name: value.name })
    } else {
      id = `dctr_${randomUUID()}`
      db.prepare('INSERT INTO deal_contracts(id,deal_id,name,counterparty,contract_type,annual_value_cents,assignment_mechanism,mechanism_note,tier,coc_triggered,legal_basis,basis_pending,status,document_id,schedule_number,cross_refs,notes,source,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)')
        .run(id, parent.id, value.name, value.counterparty, value.contract_type, annualVal, mechanism, value.mechanism_note, Number(input?.tier ?? 0) || 0, coc, value.legal_basis, basisPending, status, value.document_id, value.schedule_number, value.cross_refs, value.notes, value.source, now, now)
      cases.appendAudit('deal.contract.create', id, { dealId: parent.id, name: value.name })
    }
    if (input?.requiredConsent === true) db.prepare('UPDATE deal_contracts SET tier=1,revision=revision+1,updated_at=? WHERE id=?').run(Date.now(), id)
    return { ...presentDeal(db, parent.id), merged: !!existing, contractId: id }
  })
}

export function updateDealContract(db, cases, input) {
  return runImmediate(db, () => {
    const raw = db.prepare('SELECT * FROM deal_contracts WHERE id=?').get(String(input?.id ?? ''))
    if (!raw) throw notFound('合同行不存在（更新须按稳定 ID，不按相似名称命中）')
    const row = dealRowOf(raw); dealRev(raw, input?.expectedRevision)
    const patch = patchTexts(input, ['name', 'counterparty', 'contract_type', 'mechanism_note', 'legal_basis', 'document_id', 'schedule_number', 'cross_refs', 'notes', 'source'], 'contract')
    if (input?.assignmentMechanism !== undefined) {
      if (!MECHANISMS.includes(input.assignmentMechanism)) throw invalid('assignment_mechanism 闭集：' + MECHANISMS.join('/'))
      if (input.assignmentMechanism === 'silent' && !(patch.mechanism_note ?? row.mechanismNote ?? '')) throw invalid('silent 必须登记适用法查证说明并保持待核')
      patch.assignment_mechanism = input.assignmentMechanism
    }
    if (input?.status !== undefined) { if (!CONTRACT_STATUSES.includes(input.status)) throw invalid('status 闭集：' + CONTRACT_STATUSES.join('/')); patch.status = input.status }
    if (input?.annualValueCents !== undefined) patch.annual_value_cents = cents(input.annualValueCents, 'annualValueCents')
    if (input?.cocTriggered !== undefined) patch.coc_triggered = input.cocTriggered === true ? 1 : 0
    if (input?.basisPending !== undefined) patch.basis_pending = input.basisPending === true ? 1 : 0
    if (input?.tier !== undefined) { if (![0, 1, 2, 3, 4].includes(input.tier)) throw invalid('tier 闭集：0=未审 1=Required 2=material 3=CoC 4=auto'); patch.tier = input.tier }
    for (const [k, label] of [['term_end', '当期期末'], ['cancel_effective', '取消生效日'], ['send_by', '寄送基准日']]) if (input?.[k] !== undefined) patch[k] = day(input[k], label)
    for (const k of ['renewal_period', 'notice_method']) if (input?.[k] !== undefined) patch[k] = String(input[k] ?? '').trim()
    if (input?.transit_buffer_days !== undefined) {
      if (!Number.isSafeInteger(Number(input.transit_buffer_days)) || Number(input.transit_buffer_days) < 0) throw invalid('寄送缓冲须为非负整数天（电子 0；挂号/国际按合同）')
      patch.transit_buffer_days = Number(input.transit_buffer_days)
    }
    if (input?.dateBasis !== undefined) {
      if (!input.dateBasis || typeof input.dateBasis !== 'object' || Array.isArray(input.dateBasis)) throw invalid('dateBasis 须为对象（calendar/receipt/clause_quote/source_version/clm）')
      patch.date_basis_json = JSON.stringify(input.dateBasis)
    }
    const keys = Object.keys(patch)
    if (keys.length) db.prepare(`UPDATE deal_contracts SET ${keys.map((k) => k + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(patch), Date.now(), row.id)
    cases.appendAudit('deal.contract.update', row.id, { dealId: row.deal_id, patch: keys })
    return presentDeal(db, row.deal_id)
  })
}

export function setContractProng(db, cases, input) {
  return runImmediate(db, () => {
    const parent = getDeal(db, input?.dealId)
    const contract = db.prepare('SELECT * FROM deal_contracts WHERE id=? AND deal_id=?').get(String(input?.contractId ?? ''), parent.id)
    if (!contract) throw notFound('合同行不存在（先按稳定 ID 登记合同）')
    const prong = String(input?.prong ?? '').trim()
    if (!prong) throw invalid('请填写 prong（取 PA Material Contract 定义的逐分支名）')
    const verdict = String(input?.verdict ?? 'unknown'), readState = String(input?.readState ?? 'unread')
    if (!VERDICTS.includes(verdict)) throw invalid('verdict 闭集 yes/no/unknown；未读/口头/side letter 用 unknown 保待核')
    if (!['read', 'unread', 'oral', 'side-letter'].includes(readState)) throw invalid('read_state 闭集 read/unread/oral/side-letter；口头与 side letter 保持待核')
    const pending = readState !== 'read' || verdict === 'unknown', value = pickTexts(input, ['reason', 'evidence'], 'prong')
    if (verdict !== 'unknown' && !value.reason) throw invalid('yes/no 判定必须给触发理由；unknown 留待核说明')
    const now = Date.now(), id = `prong_${randomUUID()}`
    db.prepare(`INSERT INTO contract_prongs(id,deal_id,contract_id,prong,verdict,reason,evidence,pending,read_state,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)
      ON CONFLICT(contract_id,prong) DO UPDATE SET verdict=excluded.verdict,reason=excluded.reason,evidence=excluded.evidence,pending=excluded.pending,read_state=excluded.read_state,revision=revision+1,updated_at=excluded.updated_at`)
      .run(id, parent.id, contract.id, prong, verdict, value.reason, value.evidence, pending ? 1 : 0, readState, now, now)
    cases.appendAudit('deal.prong.set', `${contract.id}:${prong}`, { dealId: parent.id, verdict, pending })
    return presentDeal(db, parent.id)
  })
}
