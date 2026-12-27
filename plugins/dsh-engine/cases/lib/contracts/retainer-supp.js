/**
 * P12-W08 supplementary agreements and HTTP mounter (/api/juscite-cases/contracts/retainer*).
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError, invalid } from '../shared.js'
import { createRawRoute } from './http.js'
import {
  archiveContract, contractHistory, createContract, deleteContract, listContracts,
  updateContract, w08DocumentOf, w08EnsureSchema, w08Fail, w08Parties, w08Present,
  w08Row, w08Transaction,
} from './retainer-core.js'

const w08AgreementRow = (db, id) => {
  const row = db.prepare('SELECT * FROM supplementary_agreements WHERE id=?').get(String(id ?? ''))
  if (!row) throw w08Fail('not_found', '补充协议不存在', 404)
  return row
}

function w08AgreementView(db, row) {
  const parties = db.prepare('SELECT * FROM supplementary_agreement_parties WHERE agreement_id=? ORDER BY rowid').all(row.id)
    .map((p) => ({ id: p.id, clientId: p.client_id ?? '', role: p.role, name: p.name }))
  return {
    id: row.id, contractId: row.contract_id, name: row.name, documentId: row.document_id,
    documentRevision: row.document_revision === null || row.document_revision === undefined ? null : Number(row.document_revision),
    revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at, parties,
  }
}

export function listSupplementary(ledger, contractId) {
  const id = typeof contractId === 'object' && contractId ? contractId.contractId : contractId
  const contract = w08Row(ledger.db, id)
  const agreements = ledger.db.prepare('SELECT * FROM supplementary_agreements WHERE contract_id=? ORDER BY created_at,rowid').all(contract.id)
    .map((row) => w08AgreementView(ledger.db, row))
  return { contractId: contract.id, agreements, count: agreements.length }
}

export function createSupplementary(ledger, input = {}) {
  const { db, cases } = ledger
  return w08Transaction(db, () => {
    const contractId = String(input.contractId ?? '').trim()
    if (!contractId) throw invalid('请指定合同 contractId')
    const contract = w08Row(db, contractId)
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw invalid('新建补充协议须携带合同正整数 expectedRevision')
    if (contract.revision !== input.expectedRevision) throw w08Fail('revision_conflict', '合同已被另一窗口修改，请刷新核对后重试', 409, { currentRevision: contract.revision })
    if (contract.status !== 'active' || contract.archived) throw w08Fail('contract_not_writable', '合同已归档或非 active，不能新增补充协议', 409)
    let name = ''
    if (input.name !== undefined && input.name !== null) {
      if (typeof input.name !== 'string') throw invalid('补充协议名称须为文本（可空）')
      name = input.name.trim()
    }
    if (name) {
      const dup = db.prepare("SELECT id FROM supplementary_agreements WHERE contract_id=? AND name=? AND name<>''").get(contract.id, name)
      if (dup) throw w08Fail('supplementary_name_conflict', `同一合同下已有同名补充协议「${name}」`, 409, { agreementId: dup.id })
    }
    const doc = w08DocumentOf(input, { document_id: '', document_revision: null })
    const parties = w08Parties(input.parties, ledger, 'parties'), now = Date.now(), id = `sup_${randomUUID()}`
    try {
      db.prepare('INSERT INTO supplementary_agreements(id,contract_id,name,document_id,document_revision,revision,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)')
        .run(id, contract.id, name, doc.documentId, doc.documentRevision, now, now)
    } catch (error) {
      if (/supplementary_agreements|UNIQUE constraint/i.test(String(error?.message ?? ''))) throw w08Fail('supplementary_name_conflict', '同一合同下补充协议名称冲突，整次回滚', 409)
      throw error
    }
    const insertParty = db.prepare('INSERT INTO supplementary_agreement_parties(id,agreement_id,client_id,role,name) VALUES(?,?,?,?,?)')
    for (const p of parties) insertParty.run(`sap_${randomUUID()}`, id, p.clientId, p.role, p.name)
    cases.appendAudit?.('contract.supplementary.create', id, { contractId: contract.id, name })
    return { agreement: w08AgreementView(db, w08AgreementRow(db, id)), contractRevision: contract.revision }
  })
}

export function updateSupplementary(ledger, input = {}) {
  const { db, cases } = ledger
  return w08Transaction(db, () => {
    const id = String(input.id ?? '').trim()
    if (!id) throw invalid('请指定补充协议 id')
    const row = w08AgreementRow(db, id)
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw invalid('更新补充协议须携带正整数 expectedRevision')
    if (row.revision !== input.expectedRevision) throw w08Fail('revision_conflict', '补充协议已被另一窗口修改，请刷新核对后重试', 409, { currentRevision: row.revision })
    const contract = w08Row(db, row.contract_id)
    if (contract.status !== 'active' || contract.archived) throw w08Fail('contract_not_writable', '合同已归档或非 active，不能修改补充协议', 409)
    let name = row.name
    if (input.name !== undefined) {
      if (input.name !== null && typeof input.name !== 'string') throw invalid('补充协议名称须为文本（可空）')
      name = input.name === null ? '' : input.name.trim()
    }
    if (name) {
      const dup = db.prepare("SELECT id FROM supplementary_agreements WHERE contract_id=? AND name=? AND name<>'' AND id<>?").get(row.contract_id, name, row.id)
      if (dup) throw w08Fail('supplementary_name_conflict', `同一合同下已有同名补充协议「${name}」`, 409, { agreementId: dup.id })
    }
    const docInput = {}
    if (input.documentId !== undefined) docInput.documentId = input.documentId; else if (input.document_id !== undefined) docInput.document_id = input.document_id
    if (input.documentRevision !== undefined) docInput.documentRevision = input.documentRevision; else if (input.document_revision !== undefined) docInput.document_revision = input.document_revision
    const doc = w08DocumentOf(docInput, { document_id: row.document_id, document_revision: row.document_revision })
    const parties = input.parties === undefined ? null : w08Parties(input.parties, ledger, 'parties'), now = Date.now()
    try {
      db.prepare('UPDATE supplementary_agreements SET name=?,document_id=?,document_revision=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
        .run(name, doc.documentId, doc.documentRevision, now, row.id, row.revision)
    } catch (error) {
      if (/supplementary_agreements|UNIQUE constraint/i.test(String(error?.message ?? ''))) throw w08Fail('supplementary_name_conflict', '同一合同下补充协议名称冲突，整次回滚', 409)
      throw error
    }
    if (parties) {
      db.prepare('DELETE FROM supplementary_agreement_parties WHERE agreement_id=?').run(row.id)
      const insertParty = db.prepare('INSERT INTO supplementary_agreement_parties(id,agreement_id,client_id,role,name) VALUES(?,?,?,?,?)')
      for (const p of parties) insertParty.run(`sap_${randomUUID()}`, row.id, p.clientId, p.role, p.name)
    }
    cases.appendAudit?.('contract.supplementary.update', row.id, { contractId: row.contract_id })
    return { agreement: w08AgreementView(db, w08AgreementRow(db, row.id)) }
  })
}

export function deleteSupplementary(ledger, input = {}) {
  const { db, cases } = ledger
  return w08Transaction(db, () => {
    const id = String(input.id ?? '').trim()
    if (!id) throw invalid('请指定补充协议 id')
    const row = w08AgreementRow(db, id)
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw invalid('删除补充协议须携带正整数 expectedRevision')
    if (row.revision !== input.expectedRevision) throw w08Fail('revision_conflict', '补充协议已被另一窗口修改，请刷新核对后重试', 409, { currentRevision: row.revision })
    db.prepare('DELETE FROM supplementary_agreement_parties WHERE agreement_id=?').run(row.id)
    db.prepare('DELETE FROM supplementary_agreements WHERE id=?').run(row.id)
    cases.appendAudit?.('contract.supplementary.delete', row.id, { contractId: row.contract_id })
    return { deleted: true, id: row.id, contractId: row.contract_id }
  })
}

function createWithDeferredBinding(ledger, getBindingHook, input) {
  const contract = createContract(ledger, input)
  if (input.deferredBinding === undefined || input.deferredBinding === null) return { contract, contractCreated: true }
  const rootPath = typeof input.deferredBinding === 'string' ? input.deferredBinding : input.deferredBinding?.rootPath
  try {
    if (typeof rootPath !== 'string' || !rootPath.trim()) throw invalid('deferredBinding 须提供 rootPath')
    const hook = getBindingHook()
    if (!hook) throw new NamedApiError('binding_unavailable', '合同绑定能力未挂载', 503)
    return { contract, contractCreated: true, binding: { ok: true, ...hook(contract.id, rootPath, { expectedCategory: contract.category }) } }
  } catch (error) {
    return {
      contract, contractCreated: true,
      binding: { ok: false, error: { code: error.code || 'binding_failed', message: error.message, status: error.status || 400, ...(error.extra ?? {}) } },
    }
  }
}

export function p12w08MountContracts(ctx, registry) {
  const cases = registry?.cases, db = cases?.db
  if (!db) throw new NamedApiError('internal_error', '案件主档存储未挂载', 500)
  w08EnsureSchema(db)
  const ledger = { db, cases, clients: registry?.clients ?? null }
  let bindingHook = null
  const route = createRawRoute(ctx, '/api/juscite-cases/contracts/retainer', { queryOnGet: true })
  route('', ['GET', 'HEAD', 'POST'], (request, input) => {
    if (request.method === 'POST') return createWithDeferredBinding(ledger, () => bindingHook, input)
    const q = new URL(request.url).searchParams
    if (q.get('id') !== null) return { contract: w08Present(ledger, q.get('id')) }
    return listContracts(ledger, { q: q.get('q') ?? '', category: q.get('category') ?? '', archived: q.get('archived') ?? '' })
  })
  route('/update', ['POST'], (_req, input) => ({ contract: updateContract(ledger, input) }))
  route('/delete', ['POST'], (_req, input) => deleteContract(ledger, input))
  route('/archive', ['POST'], (_req, input) => archiveContract(ledger, input))
  route('/supplementary/create', ['POST'], (_req, input) => createSupplementary(ledger, input))
  route('/supplementary/update', ['POST'], (_req, input) => updateSupplementary(ledger, input))
  route('/supplementary/delete', ['POST'], (_req, input) => deleteSupplementary(ledger, input))
  route('/supplementary', ['GET', 'HEAD'], (req) => listSupplementary(ledger, new URL(req.url).searchParams.get('contractId') ?? ''))
  route('/history', ['GET', 'HEAD'], (req) => contractHistory(ledger, new URL(req.url).searchParams.get('contractId') ?? ''))
  return {
    db,
    getContractRow: (id) => { try { return db.prepare('SELECT * FROM contracts WHERE id=?').get(String(id ?? '')) ?? null } catch { return null } },
    getContract: (id) => w08Present(ledger, id),
    createContract: (input) => createContract(ledger, input),
    updateContract: (input) => updateContract(ledger, input),
    listContracts: (filters) => listContracts(ledger, filters),
    setBindingHook: (fn) => { bindingHook = typeof fn === 'function' ? fn : null },
  }
}
