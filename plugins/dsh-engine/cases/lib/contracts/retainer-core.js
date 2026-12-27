/**
 * P12-W08 (A0176/A0085) lawyer retainer / enterprise_trade contract ledger core.
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError, invalid } from '../shared.js'

export const W08_CATEGORIES = ['retainer', 'enterprise_trade']
const W08_STAGE_STATUSES = ['planned', 'delivered_file', 'delivered_confirmed']
const W08_AMOUNT_RE = /^\d+(?:\.\d{1,4})?$/
const W08_A0022_FEE_MESSAGE = '企业交易合同归 A0022 交易义务域，不登记律师费/风险比例/代理阶段/律所 OA 字段（字段保持为空，不混用）'

export const w08Fail = (code, message, status = 400, extra = undefined) => new NamedApiError(code, message, status, extra)

export function w08EnsureSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS contracts(
    id TEXT PRIMARY KEY,category TEXT NOT NULL DEFAULT 'retainer',title TEXT NOT NULL,contract_no TEXT UNIQUE,
    client_id TEXT NOT NULL,case_id TEXT NOT NULL DEFAULT '',fixed_amount TEXT NOT NULL DEFAULT '',
    risk_rate TEXT NOT NULL DEFAULT '',representation_stages_json TEXT NOT NULL DEFAULT '[]',
    law_firm_oa_url TEXT NOT NULL DEFAULT '',law_firm_oa_case_number TEXT NOT NULL DEFAULT '',
    law_firm_oa_guid TEXT NOT NULL DEFAULT '',document_id TEXT NOT NULL DEFAULT '',document_revision INTEGER,
    status TEXT NOT NULL DEFAULT 'active',archived INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS contract_parties(
    id TEXT PRIMARY KEY,contract_id TEXT NOT NULL,client_id TEXT,role TEXT NOT NULL,name TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_contract_parties_contract ON contract_parties(contract_id,created_at);
    CREATE TABLE IF NOT EXISTS contract_history(
    id TEXT PRIMARY KEY,contract_id TEXT NOT NULL,changed_by TEXT NOT NULL,before_json TEXT NOT NULL,
    after_json TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_contract_history_contract ON contract_history(contract_id,created_at);
    CREATE TABLE IF NOT EXISTS supplementary_agreements(
    id TEXT PRIMARY KEY,contract_id TEXT NOT NULL,name TEXT NOT NULL,document_id TEXT NOT NULL DEFAULT '',
    document_revision INTEGER,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_supplementary_agreements_name ON supplementary_agreements(contract_id,name) WHERE name <> '';
    CREATE TABLE IF NOT EXISTS supplementary_agreement_parties(
    id TEXT PRIMARY KEY,agreement_id TEXT NOT NULL,client_id TEXT,role TEXT NOT NULL,name TEXT NOT NULL,
    UNIQUE(agreement_id,client_id,role,name));
    CREATE INDEX IF NOT EXISTS idx_supplementary_parties_agreement ON supplementary_agreement_parties(agreement_id);`)
}

export function w08Transaction(db, work) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT w08_contract')
    try { const v = work(); db.exec('RELEASE w08_contract'); return v }
    catch (error) { try { db.exec('ROLLBACK TO w08_contract; RELEASE w08_contract') } catch {} throw error }
  }
  db.exec('BEGIN IMMEDIATE')
  try { const v = work(); db.exec('COMMIT'); return v }
  catch (error) { try { db.exec('ROLLBACK') } catch {} throw error }
}

const w08ChangedBy = (input) => { const v = input?.changedBy ?? input?.changed_by; return typeof v === 'string' && v.trim() ? v.trim() : 'lawyer' }

function w08Amount(value, label) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') throw invalid(`${label} 须为非负十进制字符串（不入浮点）`)
  const text = value.trim()
  if (text === '') return ''
  if (text.startsWith('-')) throw invalid(`${label} 须为非负数（不接受负号）`)
  if (!W08_AMOUNT_RE.test(text)) throw invalid(`${label} 须为非负十进制数，最多 4 位小数（如 12000.00 / 0.15）`)
  return text
}

function w08Stages(value, manualConfirm, where = 'representationStages') {
  if (value === undefined || value === null || value === '') return []
  if (!Array.isArray(value)) throw invalid(`${where} 须为数组（每项 {name,status}）`)
  const confirmAll = manualConfirm === true, result = []
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid(`${where}[${index}] 须为对象 {name,status}`)
    if (typeof item.name !== 'string' || !item.name.trim()) throw invalid(`${where}[${index}].name 不得为空`)
    const name = item.name.trim()
    let status = String(item.status ?? 'planned').trim()
    if (!W08_STAGE_STATUSES.includes(status)) throw invalid(`${where}[${index}].status 闭集：${W08_STAGE_STATUSES.join('/')}`)
    const fileDetected = item.deliveredFile === true || item.hasDeliveredFile === true ||
      (item.fileCount !== undefined && item.fileCount !== null && item.fileCount !== '' && Number.isFinite(Number(item.fileCount)) && Number(item.fileCount) > 0)
    if (status === 'delivered_confirmed' && !(confirmAll || item.manualConfirm === true || item.confirmed === true)) {
      throw w08Fail('manual_confirm_required', `代理阶段「${name}」delivered_confirmed 必须由人工点确认（manualConfirm:true）；有交付文件只落 delivered_file`, 400, { index, name })
    }
    if (fileDetected && status === 'planned') status = 'delivered_file'
    result.push({ name, status, ...(fileDetected ? { derivedHint: '已发现实际交付文件（派生提示；人工交付状态独立，须人工确认）' } : {}) })
  }
  return result
}

export function w08Parties(list, ledger, where = 'parties') {
  if (list === undefined || list === null) return []
  if (!Array.isArray(list)) throw invalid(`${where} 须为数组`)
  const seen = new Set(), result = []
  for (const [index, item] of list.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid(`${where}[${index}] 须为对象`)
    if (typeof item.role !== 'string' || !item.role.trim()) throw invalid(`${where}[${index}].role 不得为空`)
    const role = item.role.trim(), rawClient = item.clientId ?? item.client_id ?? ''
    if (rawClient !== '' && rawClient !== null && typeof rawClient !== 'string') throw invalid(`${where}[${index}].clientId 须为文本`)
    const clientId = String(rawClient ?? '').trim()
    if (item.name !== undefined && item.name !== null && typeof item.name !== 'string') throw invalid(`${where}[${index}].name 须为文本`)
    let name = typeof item.name === 'string' ? item.name.trim() : ''
    if (clientId) {
      const client = ledger.clients?.get?.(clientId)
      if (!client) throw w08Fail('invalid_client', `${where}[${index}] 客户不存在：${clientId}`, 400, { index, clientId })
      if (!name) name = client.name
    }
    if (!name) throw invalid(`${where}[${index}].name 不得为空（或提供有效 clientId）`)
    const key = `${clientId}\u0000${role}\u0000${name}`
    if (seen.has(key)) continue
    seen.add(key); result.push({ clientId: clientId || null, role, name })
  }
  return result
}

export function w08DocumentOf(input, current) {
  const hasId = input?.documentId !== undefined || input?.document_id !== undefined
  const hasRev = input?.documentRevision !== undefined || input?.document_revision !== undefined
  let documentId = hasId ? (input.documentId ?? input.document_id) : (current?.document_id ?? '')
  if (documentId === null || documentId === undefined) documentId = ''
  if (typeof documentId !== 'string') throw invalid('关联文书 documentId 须为文本')
  documentId = documentId.trim()
  let revision = current?.document_revision === null || current?.document_revision === undefined ? null : Number(current.document_revision)
  if (hasRev) {
    const raw = input.documentRevision !== undefined ? input.documentRevision : input.document_revision
    if (raw === null || raw === '' || raw === undefined) revision = null
    else {
      const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw
      if (!Number.isSafeInteger(value) || value < 1) throw invalid('documentRevision 须为正整数版本号')
      revision = value
    }
  }
  if (documentId) { if (!Number.isSafeInteger(revision) || revision < 1) throw invalid('关联文书 documentId 须同时填写正整数 documentRevision（只填引用）') }
  else revision = null
  return { documentId, documentRevision: revision }
}

function w08ContractFields(input, ledger, current) {
  const pick = (c, s) => (input?.[c] !== undefined ? input[c] : input?.[s])
  const category = String(pick('category') ?? current?.category ?? 'retainer').trim()
  if (!W08_CATEGORIES.includes(category)) throw invalid('合同类别 category 闭集：' + W08_CATEGORIES.join('/'))
  let title = current?.title ?? ''
  const titleRaw = pick('title')
  if (titleRaw !== undefined || !current) { if (typeof titleRaw !== 'string' || !titleRaw.trim()) throw invalid('请填写合同标题'); title = titleRaw.trim() }
  let clientId = current?.client_id ?? ''
  const clientRaw = pick('clientId', 'client_id')
  if (clientRaw !== undefined || !current) { if (typeof clientRaw !== 'string' || !clientRaw.trim()) throw invalid('请选择委托客户'); clientId = clientRaw.trim() }
  if (!ledger.clients?.get?.(clientId)) throw w08Fail('invalid_client', `客户不存在：${clientId}`, 400, { clientId })
  let caseId = current?.case_id ?? ''
  const caseRaw = pick('caseId', 'case_id')
  if (caseRaw !== undefined || !current) {
    if (caseRaw !== null && caseRaw !== undefined && typeof caseRaw !== 'string') throw invalid('关联案件 caseId 须为文本（可空）')
    caseId = (caseRaw ?? '').trim()
  }
  if (caseId && !ledger.cases?.get?.(caseId)) throw invalid('关联案件不存在：' + caseId)
  const fixedRaw = pick('fixedAmount', 'fixed_amount'), riskRaw = pick('riskRate', 'risk_rate')
  const fixedAmount = fixedRaw !== undefined || !current ? w08Amount(fixedRaw, 'fixedAmount') : (current?.fixed_amount ?? '')
  const riskRate = riskRaw !== undefined || !current ? w08Amount(riskRaw, 'riskRate') : (current?.risk_rate ?? '')
  const stagesRaw = pick('representationStages', 'representation_stages')
  let representationStages = []
  if (stagesRaw !== undefined || !current) representationStages = w08Stages(stagesRaw, input?.manualConfirm === true)
  else { try { const p = JSON.parse(current.representation_stages_json || '[]'); representationStages = Array.isArray(p) ? p : [] } catch {} }
  const oa = (c, s) => { const r = pick(c, s); if (r === undefined) return current?.[s] ?? ''; if (r === null) return ''; if (typeof r !== 'string') throw invalid(`${c} 须为文本`); return r.trim() }
  const lawFirmOaUrl = oa('lawFirmOaUrl', 'law_firm_oa_url'), lawFirmOaCaseNumber = oa('lawFirmOaCaseNumber', 'law_firm_oa_case_number'), lawFirmOaGuid = oa('lawFirmOaGuid', 'law_firm_oa_guid')
  const docInput = {}
  if (input?.documentId !== undefined) docInput.documentId = input.documentId; else if (input?.document_id !== undefined) docInput.document_id = input.document_id
  if (input?.documentRevision !== undefined) docInput.documentRevision = input.documentRevision; else if (input?.document_revision !== undefined) docInput.document_revision = input.document_revision
  const doc = w08DocumentOf(docInput, { document_id: current?.document_id ?? '', document_revision: current?.document_revision ?? null })
  let status = current?.status ?? 'active'
  const statusRaw = pick('status')
  if (statusRaw !== undefined) { status = String(statusRaw).trim(); if (!['active', 'closed'].includes(status)) throw invalid('合同 status 闭集：active/closed') }
  if (category === 'enterprise_trade' && (fixedAmount !== '' || riskRate !== '' || representationStages.length > 0 || lawFirmOaUrl || lawFirmOaCaseNumber || lawFirmOaGuid)) {
    throw w08Fail('invalid_request', W08_A0022_FEE_MESSAGE, 400)
  }
  return { category, title, clientId, caseId, fixedAmount, riskRate, representationStages, lawFirmOaUrl, lawFirmOaCaseNumber, lawFirmOaGuid, documentId: doc.documentId, documentRevision: doc.documentRevision, status }
}

export function w08Row(db, id) {
  const row = db.prepare('SELECT * FROM contracts WHERE id=?').get(String(id ?? ''))
  if (!row) throw w08Fail('not_found', '合同不存在', 404)
  return row
}
const w08CheckRevision = (row, expected, label) => {
  if (!Number.isSafeInteger(expected) || expected < 1) throw invalid(`${label}写操作须携带正整数 expectedRevision`)
  if (row.revision !== expected) throw w08Fail('revision_conflict', `${label}已被另一窗口修改，请刷新核对后重试`, 409, { currentRevision: row.revision })
}
function w08RowToContract(row) {
  let stages = []; try { const p = JSON.parse(row.representation_stages_json || '[]'); stages = Array.isArray(p) ? p : [] } catch {}
  const retainer = row.category === 'retainer'
  return {
    id: row.id, category: row.category, title: row.title, contractNo: row.contract_no, clientId: row.client_id, caseId: row.case_id,
    fixedAmount: retainer ? row.fixed_amount : '', riskRate: retainer ? row.risk_rate : '', representationStages: retainer ? stages : [],
    feeSemantics: retainer ? 'lawyer_retainer' : 'enterprise_trade_a0022',
    lawFirmOaUrl: row.law_firm_oa_url, lawFirmOaCaseNumber: row.law_firm_oa_case_number, lawFirmOaGuid: row.law_firm_oa_guid,
    documentId: row.document_id, documentRevision: row.document_revision === null || row.document_revision === undefined ? null : Number(row.document_revision),
    status: row.status, archived: !!row.archived, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}
const w08PartiesOf = (db, contractId) => db.prepare('SELECT * FROM contract_parties WHERE contract_id=? ORDER BY created_at,rowid').all(contractId).map((r) => ({ id: r.id, clientId: r.client_id ?? '', role: r.role, name: r.name, createdAt: r.created_at }))
const w08BindingOf = (db, contractId) => {
  try {
    const r = db.prepare('SELECT * FROM contract_folder_bindings WHERE contract_id=?').get(contractId)
    return r ? { id: r.id, contractId: r.contract_id, rootPath: r.root_path, bindingStatus: r.binding_status, createdAt: r.created_at, updatedAt: r.updated_at } : null
  } catch { return null }
}
export const w08Present = (ledger, id) => {
  const row = w08Row(ledger.db, id)
  return { ...w08RowToContract(row), clientName: ledger.clients?.get?.(row.client_id)?.name ?? '', parties: w08PartiesOf(ledger.db, row.id), binding: w08BindingOf(ledger.db, row.id) }
}
const w08Snapshot = (ledger, id) => { const { binding: _b, ...rest } = w08Present(ledger, id); return rest }
const w08HistoryRecord = (db, cid, by, before, after, now) => db.prepare('INSERT INTO contract_history(id,contract_id,changed_by,before_json,after_json,created_at) VALUES(?,?,?,?,?,?)').run(`chg_${randomUUID()}`, cid, by, JSON.stringify(before), JSON.stringify(after), now)
const w08IsConflict = (e) => {
  const m = String(e?.message ?? ''), c = String(e?.code ?? e?.errcode ?? '')
  return /contract_no|UNIQUE constraint failed|SQLITE_CONSTRAINT|SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(m) || /SQLITE_BUSY|SQLITE_LOCKED|SQLITE_CONSTRAINT/.test(c)
}

export function generateContractNo(db, year = new Date().getFullYear()) {
  const y = Number.isSafeInteger(Number(year)) ? Number(year) : new Date().getFullYear(), prefix = `HT${y}-`
  let max = 0
  for (const row of db.prepare('SELECT contract_no FROM contracts WHERE contract_no LIKE ?').all(prefix + '%')) {
    const m = /^HT\d{4}-(\d+)$/.exec(String(row.contract_no ?? ''))
    if (m) max = Math.max(max, Number(m[1]))
  }
  return prefix + String(max + 1).padStart(4, '0')
}

export function createContract(ledger, input = {}) {
  const { db, cases } = ledger
  return w08Transaction(db, () => {
    const fields = w08ContractFields(input, ledger, null), parties = w08Parties(input.parties, ledger, 'parties')
    const now = Date.now(), id = `ctr_${randomUUID()}`, year = Number.isSafeInteger(Number(input.year)) ? Number(input.year) : new Date().getFullYear()
    const contractNo = generateContractNo(db, year)
    try {
      db.prepare('INSERT INTO contracts(id,category,title,contract_no,client_id,case_id,fixed_amount,risk_rate,representation_stages_json,law_firm_oa_url,law_firm_oa_case_number,law_firm_oa_guid,document_id,document_revision,status,archived,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,1,?,?)')
        .run(id, fields.category, fields.title, contractNo, fields.clientId, fields.caseId, fields.fixedAmount, fields.riskRate, JSON.stringify(fields.representationStages), fields.lawFirmOaUrl, fields.lawFirmOaCaseNumber, fields.lawFirmOaGuid, fields.documentId, fields.documentRevision, fields.status, now, now)
    } catch (error) {
      if (w08IsConflict(error)) throw w08Fail('contract_no_conflict', `同年度合同编号生成冲突（${contractNo}），整次回滚，请重试`, 409, { contractNo })
      throw error
    }
    const insertParty = db.prepare('INSERT INTO contract_parties(id,contract_id,client_id,role,name,created_at) VALUES(?,?,?,?,?,?)')
    for (const p of parties) insertParty.run(`ctp_${randomUUID()}`, id, p.clientId, p.role, p.name, now)
    w08HistoryRecord(db, id, w08ChangedBy(input), {}, w08Snapshot(ledger, id), now)
    cases.appendAudit?.('contract.create', id, { category: fields.category, contractNo, caseId: fields.caseId })
    return w08Present(ledger, id)
  })
}

export function updateContract(ledger, input = {}) {
  const { db, cases } = ledger
  return w08Transaction(db, () => {
    const id = String(input.id ?? '').trim()
    if (!id) throw invalid('请指定合同 id')
    const row = w08Row(db, id); w08CheckRevision(row, input.expectedRevision, '合同')
    const before = w08Snapshot(ledger, id), fields = w08ContractFields(input, ledger, row), now = Date.now()
    const changed = db.prepare('UPDATE contracts SET category=?,title=?,client_id=?,case_id=?,fixed_amount=?,risk_rate=?,representation_stages_json=?,law_firm_oa_url=?,law_firm_oa_case_number=?,law_firm_oa_guid=?,document_id=?,document_revision=?,status=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
      .run(fields.category, fields.title, fields.clientId, fields.caseId, fields.fixedAmount, fields.riskRate, JSON.stringify(fields.representationStages), fields.lawFirmOaUrl, fields.lawFirmOaCaseNumber, fields.lawFirmOaGuid, fields.documentId, fields.documentRevision, fields.status, now, id, row.revision)
    if (Number(changed.changes) !== 1) throw w08Fail('revision_conflict', '合同已被另一窗口修改，请刷新核对后重试', 409)
    const after = w08Snapshot(ledger, id)
    w08HistoryRecord(db, id, w08ChangedBy(input), before, after, now)
    cases.appendAudit?.('contract.update', id, { revision: after.revision })
    return w08Present(ledger, id)
  })
}

export function deleteContract(ledger, input = {}) {
  const { db, cases } = ledger
  return w08Transaction(db, () => {
    const id = String(input.id ?? '').trim()
    if (!id) throw invalid('请指定合同 id')
    const row = w08Row(db, id); w08CheckRevision(row, input.expectedRevision, '合同')
    if (row.case_id && cases.get?.(row.case_id)) throw w08Fail('contract_case_linked', '合同仍关联案件，请先逐案解除关联后再删除', 409, { caseId: row.case_id })
    db.prepare('DELETE FROM supplementary_agreement_parties WHERE agreement_id IN (SELECT id FROM supplementary_agreements WHERE contract_id=?)').run(id)
    db.prepare('DELETE FROM supplementary_agreements WHERE contract_id=?').run(id)
    db.prepare('DELETE FROM contract_parties WHERE contract_id=?').run(id)
    db.prepare('DELETE FROM contract_history WHERE contract_id=?').run(id)
    try { db.prepare('DELETE FROM contract_folder_bindings WHERE contract_id=?').run(id) } catch {}
    db.prepare('DELETE FROM contracts WHERE id=?').run(id)
    cases.appendAudit?.('contract.delete', id, { contractNo: row.contract_no })
    return { deleted: true, id }
  })
}

export function archiveContract(ledger, input = {}) {
  const { db, cases } = ledger
  return w08Transaction(db, () => {
    const id = String(input.id ?? '').trim()
    if (!id) throw invalid('请指定合同 id')
    const row = w08Row(db, id); w08CheckRevision(row, input.expectedRevision, '合同')
    const before = w08Snapshot(ledger, id), now = Date.now(), archived = input.archived === false ? 0 : 1
    const changed = db.prepare('UPDATE contracts SET archived=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(archived, now, id, row.revision)
    if (Number(changed.changes) !== 1) throw w08Fail('revision_conflict', '合同已被另一窗口修改，请刷新核对后重试', 409)
    w08HistoryRecord(db, id, w08ChangedBy(input), before, w08Snapshot(ledger, id), now)
    cases.appendAudit?.('contract.archive', id, { archived })
    const linked = row.case_id ? cases.get?.(row.case_id) : null
    return {
      contract: w08Present(ledger, id),
      linkedCase: linked ? { id: linked.id, case_status: linked.case_status ?? '', lifecycle: linked.lifecycle || 'active', revision: linked.revision } : null,
      note: '归档仅更新合同台账 archived 标记，不静默结案、不改案件状态',
    }
  })
}

export function listContracts(ledger, filters = {}) {
  const { db, clients } = ledger, q = String(filters.q ?? '').trim().toLocaleLowerCase(), category = String(filters.category ?? '').trim()
  if (category && !W08_CATEGORIES.includes(category)) throw invalid('category 闭集：' + W08_CATEGORIES.join('/'))
  const archivedRaw = String(filters.archived ?? '').trim().toLowerCase()
  const archivedFilter = archivedRaw === '1' || archivedRaw === 'true' ? 1 : archivedRaw === '0' || archivedRaw === 'false' ? 0 : null
  const contracts = db.prepare('SELECT * FROM contracts ORDER BY updated_at DESC,id DESC').all()
    .filter((row) => (!category || row.category === category) && (archivedFilter === null || !!row.archived === !!archivedFilter))
    .map((row) => ({ row, clientName: clients?.get?.(row.client_id)?.name ?? '' }))
    .filter(({ row, clientName }) => !q || [row.title, row.contract_no, clientName, row.law_firm_oa_case_number, row.id].some((v) => String(v ?? '').toLocaleLowerCase().includes(q)))
    .map(({ row, clientName }) => ({ ...w08RowToContract(row), clientName, parties: w08PartiesOf(db, row.id), binding: w08BindingOf(db, row.id) }))
  return { contracts, count: contracts.length }
}

export function contractHistory(ledger, contractId) {
  const id = typeof contractId === 'object' && contractId ? contractId.contractId : contractId
  const contract = w08Row(ledger.db, id)
  const history = ledger.db.prepare('SELECT * FROM contract_history WHERE contract_id=? ORDER BY created_at DESC,rowid DESC').all(contract.id)
    .map((r) => ({ id: r.id, contractId: r.contract_id, changedBy: r.changed_by, before: JSON.parse(r.before_json || '{}'), after: JSON.parse(r.after_json || '{}'), createdAt: r.created_at }))
  return { contractId: contract.id, history, count: history.length }
}
