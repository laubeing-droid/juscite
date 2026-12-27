/** Juscite docs — 提案去重服务（P02-W10 / U0070）与修订登记服务（P03-W03 / A0113）。 */
import { docsError, fail, nowIso, parseJsonArray } from './shared/utils.js'
import { newId } from './shared/server-utils.js'

const PROPOSAL_STATUSES = ['pending', 'recheck', 'accepted', 'rejected']
const REGISTRY_STATUSES = ['prepared', 'applied_native_pending', 'accepted_native', 'rejected', 'superseded']

const toItem = (row) => ({
  id: String(row.seq), document_id: row.document_id, anchor: row.anchor, kind: row.kind,
  before: row.before_text, after: row.after_text, author: row.author, status: row.status,
  base_revision: row.base_revision, revision: row.revision, verification: row.verification,
  verification_error: row.verification_error, reason: row.reason, call_id: row.call_id, created_at: row.created_at,
})

function registerDedupProposal(db, docs, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? '')
  if (documentId === '') fail('缺少文书 id（documentId）')
  const document = docs.getDocument(documentId)
  const anchor = String(input?.anchor ?? '').trim(), kind = String(input?.kind ?? '').trim()
  if (anchor === '') fail('缺少提案定位锚（anchor）')
  if (kind === '') fail('缺少提案类别（kind）')
  const baseRevision = Number(input?.baseRevision ?? input?.base_revision)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('提案需带有效的来源版本（baseRevision）')
  const readBackOk = input?.readBack === undefined || input?.readBack === null ? true : input?.readBack?.ok !== false
  const existing = db.prepare("SELECT * FROM docx_proposals WHERE document_id=? AND anchor=? AND kind=? AND status IN ('pending','recheck') ORDER BY seq DESC LIMIT 1").get(documentId, anchor, kind)
  const ts = nowIso()
  if (existing && Number(existing.base_revision) === baseRevision) return { ok: true, deduped: true, proposal: toItem(existing) }
  db.exec('BEGIN IMMEDIATE')
  let id
  try {
    if (existing) db.prepare("UPDATE docx_proposals SET status='recheck', updated_at=? WHERE seq=?").run(ts, existing.seq)
    id = db.prepare(`INSERT INTO docx_proposals (document_id,anchor,kind,before_text,after_text,author,status,base_revision,revision,verification,verification_error,reason,call_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(documentId, anchor, kind, String(input?.before ?? ''), String(input?.after ?? ''), String(input?.author ?? 'Juscite Agent'), 'pending', baseRevision, document.revision,
        readBackOk ? 'verified' : 'partial', readBackOk ? '' : String(input?.readBack?.error ?? '批表格回读未完成，无法确认全部生效'), String(input?.reason ?? ''), String(input?.callId ?? ''), ts).lastInsertRowid
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  return { ok: true, deduped: false, reverified: Boolean(existing), proposal: toItem(db.prepare('SELECT * FROM docx_proposals WHERE seq=?').get(Number(id))) }
}

function listPendingProposals(db, docs, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? '')
  if (documentId === '') fail('缺少文书 id（documentId）')
  const document = docs.getDocument(documentId)
  const scope = (input?.includeResolved === true || input?.includeResolved === '1') ? "('pending','recheck','accepted','rejected')" : "('pending','recheck')"
  const rows = db.prepare(`SELECT * FROM docx_proposals WHERE document_id=? AND status IN ${scope} ORDER BY seq LIMIT 500`).all(documentId)
  return {
    ok: true, document_id: documentId, revision: document.revision,
    pending_count: rows.filter((r) => r.status === 'pending').length,
    recheck_count: rows.filter((r) => r.status === 'recheck').length, items: rows.map(toItem),
  }
}

function decideProposal(db, docs, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? ''), document = docs.getDocument(documentId)
  const action = String(input?.action ?? '')
  if (!['accept', 'reject'].includes(action)) fail('需要 accept/reject 动作')
  const row = db.prepare('SELECT * FROM docx_proposals WHERE seq=?').get(Number(input?.id))
  if (!row || row.document_id !== documentId) fail('提案不存在', 404)
  if (row.status !== 'pending' && row.status !== 'recheck') fail('提案已处理，不能重复决定', 409)
  if (Number(input?.revision) !== document.revision) fail('文书已有新版本，请重新核对提案状态', 409)
  db.prepare('UPDATE docx_proposals SET status=?, revision=?, updated_at=? WHERE seq=?').run(action === 'accept' ? 'accepted' : 'rejected', document.revision, nowIso(), row.seq)
  return { ok: true, proposal: toItem(db.prepare('SELECT * FROM docx_proposals WHERE seq=?').get(Number(row.seq))), document, revision: document.revision }
}

export function createProposalService({ db, docs }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_proposals (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, anchor TEXT NOT NULL,
    kind TEXT NOT NULL, before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
    base_revision INTEGER NOT NULL, revision INTEGER, verification TEXT NOT NULL DEFAULT 'verified',
    verification_error TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
    call_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS idx_docx_proposals_document ON docx_proposals(document_id, status, seq)`)
  return {
    registerProposal: (input) => registerDedupProposal(db, docs, input),
    listPendingProposals: (input) => listPendingProposals(db, docs, input),
    decide: (input) => decideProposal(db, docs, input),
    PROPOSAL_STATUSES,
  }
}

export function mountProposals(ctx, { db, apiRoute, json, docs }) {
  const service = createProposalService({ db, docs })
  apiRoute('/proposals/register', ['POST'], async (req) => json(service.registerProposal(await req.json())))
  apiRoute('/proposals', ['GET', 'HEAD'], async (req) => json(service.listPendingProposals(Object.fromEntries(new URL(req.url).searchParams))))
  apiRoute('/proposals/decide', ['POST'], async (req) => json(service.decide(await req.json())))
  return service
}

export function conflictingRedlines(pending, next) {
  return pending.filter((row) => {
    const sameParagraph = row.target === next.target || String(row.target).includes(next.target) || String(next.target).includes(row.target)
    if (!sameParagraph) return false
    if (row.kind === 'clause' || next.kind === 'clause') return true
    if (Number(row.occurrence ?? 0) !== Number(next.occurrence ?? 0)) return false
    const existing = String(row.find_text ?? '').trim(), incoming = String(next.find_text ?? '').trim()
    return existing !== '' && incoming !== '' && (existing.includes(incoming) || incoming.includes(existing))
  })
}

const toAmendment = (row) => ({
  id: String(row.seq), batchId: row.batch_id, documentId: row.document_id, baseRevision: row.base_revision,
  kind: row.kind, target: row.target, occurrence: row.occurrence, find: row.find_text,
  before: row.before_text, after: row.after_text, reason: row.reason, sourceRefs: parseJsonArray(row.source_refs),
  status: row.status, revision: row.revision, changeIds: parseJsonArray(row.change_ids),
  author: row.author, created_at: row.created_at, decided_at: row.decided_at,
})

const countRegistryStatuses = (rows) => Object.fromEntries(REGISTRY_STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]))

function activeDocOf(docs, id) {
  const value = docs.getDocument(String(id || ''))
  if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
  return value
}

function withSavepoint(db, work) {
  db.exec('SAVEPOINT proposals_write')
  try { const res = work(); db.exec('RELEASE proposals_write'); return res }
  catch (err) { db.exec('ROLLBACK TO proposals_write'); db.exec('RELEASE proposals_write'); throw err }
}

function registerAmendments(db, docs, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? '')
  if (documentId === '') fail('缺少文书 id（documentId）')
  const document = activeDocOf(docs, documentId)
  const baseRevision = Number(input?.baseRevision ?? input?.base_revision ?? document.revision)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('提案需带有效来源版本（baseRevision）')
  if (!Array.isArray(input?.items) || !input.items.length) fail('请提供至少一条提案（items）')
  if (input.items.length > 24) fail('一次登记至多 24 条提案')
  const items = input.items.map((item, idx) => {
    const where = `第${idx + 1}条提案`
    if (!item || typeof item !== 'object') fail(`${where}无效`)
    const kind = String(item.kind ?? 'phrase'), target = String(item.target ?? '').trim(), occurrence = Number(item.occurrence ?? 0)
    if (!['phrase', 'clause'].includes(kind)) fail(`${where} 的 kind 只支持 phrase/clause（结构性提案走 structural 面）`)
    if (target === '') fail(`${where} 缺少段锚（target）`)
    if (!Number.isSafeInteger(occurrence) || occurrence < 0) fail(`${where} 的 occurrence 无效`)
    const before = String(item.before ?? ''), after = String(item.after ?? ''), find = String(item.find ?? '')
    if (kind === 'phrase' && (before === '' || after === '')) fail(`${where} 需要修改前（before）与修改后（after）原文`)
    return { kind, target, occurrence, find: find || before, beforeText: before, afterText: after, reason: String(item.reason ?? ''), sourceRefs: Array.isArray(item.sourceRefs) ? item.sourceRefs : [], author: String(item.author ?? input.author ?? 'Juscite Agent') }
  })
  const ts = nowIso(), batchId = input.batchId && String(input.batchId).trim() !== '' ? String(input.batchId).trim() : newId('batch')
  return withSavepoint(db, () => {
    const pending = db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND status IN ('prepared','applied_native_pending') ORDER BY seq").all(documentId)
    const supersededIds = new Set(), conflicts = []
    for (const item of items) {
      for (const row of conflictingRedlines(pending, item)) {
        supersededIds.add(row.seq)
        conflicts.push({ superseded: String(row.seq), by: `${item.kind}@${item.target}#${item.occurrence}` })
      }
    }
    db.prepare('INSERT INTO docx_amendment_batches (batch_id, document_id, base_revision, open_items, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(batchId, documentId, baseRevision, JSON.stringify(input.openItems ?? []), 'prepared', ts, ts)
    const ins = db.prepare(`INSERT INTO docx_amendment_proposals (batch_id, document_id, base_revision, kind, target, occurrence, find_text, before_text, after_text, reason, source_refs, status, author, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'prepared',?,?)`)
    const ids = items.map((it) => String(ins.run(batchId, documentId, baseRevision, it.kind, it.target, it.occurrence, it.find, it.beforeText, it.afterText, it.reason, JSON.stringify(it.sourceRefs), it.author, ts).lastInsertRowid))
    for (const seq of supersededIds) db.prepare("UPDATE docx_amendment_proposals SET status='superseded', decided_at=? WHERE seq=? AND status IN ('prepared','applied_native_pending')").run(ts, seq)
    return { ok: true, batchId, documentId, baseRevision, proposalIds: ids, superseded: [...supersededIds].map(String), conflicts, openItems: input.openItems ?? [] }
  })
}

function queryConflicts(db, docs, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? ''), document = activeDocOf(docs, documentId)
  const batchId = input?.batchId ? String(input.batchId) : null
  const rows = batchId
    ? db.prepare('SELECT * FROM docx_amendment_proposals WHERE document_id=? AND batch_id=? ORDER BY seq').all(documentId, batchId)
    : db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND status IN ('prepared','applied_native_pending','superseded') ORDER BY seq").all(documentId)
  const prepared = rows.filter((r) => r.status === 'prepared' || r.status === 'applied_native_pending')
  const overlapping = []
  for (let l = 0; l < prepared.length; l++) for (let r = l + 1; r < prepared.length; r++) {
    if (conflictingRedlines([prepared[r]], prepared[l]).length) overlapping.push({ left: String(prepared[l].seq), right: String(prepared[r].seq), reason: '同段同处提案重叠：先应用或决定其一' })
  }
  return { ok: true, documentId: document.id, batchId, conflicts: overlapping, superseded: rows.filter((r) => r.status === 'superseded').map(toAmendment), prepared: prepared.map(toAmendment) }
}

async function applyAmendments(db, docs, docx, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? ''), document = activeDocOf(docs, documentId)
  const baseRevision = Number(input?.baseRevision ?? input?.base_revision ?? document.revision)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('应用需带有效基准版本（baseRevision）')
  const batchId = input?.batchId ? String(input.batchId) : null, ids = Array.isArray(input?.proposalIds) ? input.proposalIds.map(String) : null
  let rows = batchId
    ? db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND batch_id=? AND status='prepared' ORDER BY seq").all(documentId, batchId)
    : db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND status='prepared' ORDER BY seq").all(documentId)
  if (ids) rows = rows.filter((r) => ids.includes(String(r.seq)))
  if (!rows.length) fail('没有可应用的 prepared 提案')
  if (rows.some((r) => Number(r.base_revision) !== baseRevision)) fail('成套应用要求同 baseRevision；请分批应用')
  const result = await docx.edit({
    document_id: documentId, expected_revision: baseRevision, author: String(input?.author ?? 'Juscite Agent'),
    edits: rows.map((r) => ({ type: 'replace', find: r.kind === 'clause' ? r.target : (r.find_text || r.before_text), replace: r.after_text, reason: r.reason })),
  }, {})
  if (!result.changes?.length) {
    fail('成套应用未写入任何修订（定位失败）：提案保持 prepared，请核对原文后重新登记'
      + (Array.isArray(result.errors) && result.errors.length ? '；引擎诊断：' + result.errors.map((r) => r && (r.error || r.message || JSON.stringify(r))).join('；') : ''))
  }
  const changeIds = result.changes.flatMap((c) => (Array.isArray(c.wIds) ? c.wIds : [c.delId, c.insId].filter(Boolean))).map(String)
  const appliedIds = rows.map((r) => r.seq), ts = nowIso()
  try {
    withSavepoint(db, () => {
      db.prepare(`UPDATE docx_amendment_proposals SET status='applied_native_pending', revision=?, change_ids=?, decided_at=? WHERE seq IN (${rows.map(() => '?').join(',')})`)
        .run(result.revision, JSON.stringify(changeIds), ts, ...appliedIds)
      if (batchId) db.prepare("UPDATE docx_amendment_batches SET status='applied', updated_at=? WHERE batch_id=?").run(ts, batchId)
    })
  } catch (error) {
    const err = docsError(`提案状态写入失败（修订 r${result.revision} 已写入原件，提案仍记 prepared）：${error.message}`, 500, 'proposal_state_write_failed')
    err.reasonCode = 'proposal_state_write_failed'; throw err
  }
  return {
    ok: true, batchId, documentId, baseRevision, applied: appliedIds.map(String), revision: result.revision, changeIds, errors: result.errors ?? [],
    note: '提案已按原生修订写入（applied_native_pending）；律师接受/拒绝原生修订后视图转为 accepted_native/rejected',
  }
}

function listAmendments(db, docs, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? ''), document = activeDocOf(docs, documentId)
  const includeAll = input?.includeAll === true || input?.includeAll === '1', batchId = input?.batchId ? String(input.batchId) : null
  const status = input?.status && REGISTRY_STATUSES.includes(String(input.status)) ? String(input.status) : null
  const batches = db.prepare('SELECT * FROM docx_amendment_batches WHERE document_id=? ORDER BY seq DESC LIMIT 100').all(documentId)
  const rows = db.prepare(`SELECT * FROM docx_amendment_proposals WHERE document_id=? ${batchId ? 'AND batch_id=?' : ''} ORDER BY seq`).all(...(batchId ? [documentId, batchId] : [documentId]))
  const visible = includeAll ? rows : rows.filter((r) => ['prepared', 'applied_native_pending', 'accepted_native'].includes(r.status))
  return {
    ok: true, documentId: document.id, revision: document.revision, batchId,
    batches: batches.map((r) => ({ batchId: r.batch_id, baseRevision: r.base_revision, status: r.status, openItems: parseJsonArray(r.open_items), created_at: r.created_at, updated_at: r.updated_at })),
    items: visible.filter((r) => !status || r.status === status).map(toAmendment), counts: countRegistryStatuses(rows),
  }
}

function amendmentStatus(db, docs, input) {
  const documentId = String(input?.documentId ?? input?.document_id ?? ''), document = activeDocOf(docs, documentId)
  const batchId = input?.batchId ? String(input.batchId) : (db.prepare('SELECT batch_id FROM docx_amendment_batches WHERE document_id=? ORDER BY seq DESC LIMIT 1').get(documentId)?.batch_id ?? null)
  const decidedSeqs = new Map()
  for (const row of db.prepare("SELECT seq, change_ids, status FROM docx_changes WHERE document_id=? AND status IN ('accepted','rejected') ORDER BY seq").all(documentId)) {
    for (const id of parseJsonArray(row.change_ids).map(String)) if (!decidedSeqs.has(id)) decidedSeqs.set(id, row.status)
  }
  const rows = batchId ? db.prepare('SELECT * FROM docx_amendment_proposals WHERE document_id=? AND batch_id=? ORDER BY seq').all(documentId, batchId) : []
  const view = rows.map((row) => {
    const item = toAmendment(row)
    if (item.status === 'applied_native_pending') {
      const states = item.changeIds.map((id) => decidedSeqs.get(id)).filter(Boolean)
      if (states.length && states.every((v) => v === 'accepted')) item.status = 'accepted_native'
      else if (states.length && states.every((v) => v === 'rejected')) item.status = 'rejected'
    }
    return item
  })
  const batch = batchId ? db.prepare('SELECT * FROM docx_amendment_batches WHERE batch_id=?').get(batchId) : null
  return {
    ok: true, documentId: document.id, revision: document.revision, batchId,
    batch: batch ? { batchId: batch.batch_id, baseRevision: batch.base_revision, status: batch.status, openItems: parseJsonArray(batch.open_items), created_at: batch.created_at, updated_at: batch.updated_at } : null,
    items: view, counts: countRegistryStatuses(view),
  }
}

export function createProposalsService({ db, docs, docx }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_amendment_proposals (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL, document_id TEXT NOT NULL,
    base_revision INTEGER NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, occurrence INTEGER NOT NULL DEFAULT 0,
    find_text TEXT NOT NULL DEFAULT '', before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '', source_refs TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'prepared',
    revision INTEGER, change_ids TEXT NOT NULL DEFAULT '[]', author TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, decided_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_docx_amendment_proposals ON docx_amendment_proposals(document_id, batch_id, status);
    CREATE TABLE IF NOT EXISTS docx_amendment_batches (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL UNIQUE, document_id TEXT NOT NULL,
      base_revision INTEGER NOT NULL, open_items TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'prepared',
      created_at TEXT NOT NULL, updated_at TEXT);`)
  return {
    register: (input) => registerAmendments(db, docs, input),
    conflicts: (input) => queryConflicts(db, docs, input),
    apply: (input) => applyAmendments(db, docs, docx, input),
    list: (input) => listAmendments(db, docs, input),
    status: (input) => amendmentStatus(db, docs, input),
    conflictingRedlines,
  }
}

export function mountProposalsService(ctx, { db, apiRoute, json, docs, docx }) {
  const service = createProposalsService({ db, docs, docx })
  const q = (req) => Object.fromEntries(new URL(req.url).searchParams)
  apiRoute('/proposals-register', ['POST'], async (req) => json(service.register(await req.json())))
  apiRoute('/proposals-conflicts', ['GET', 'POST'], async (req) => json(service.conflicts(q(req))))
  apiRoute('/proposals-apply', ['POST'], async (req) => json(await service.apply(await req.json())))
  apiRoute('/proposals-list', ['GET', 'HEAD'], async (req) => json(service.list(q(req))))
  apiRoute('/proposals-status', ['GET', 'HEAD'], async (req) => json(service.status(q(req))))
  return service
}
