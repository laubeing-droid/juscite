/** #175: source facts stay in the existing redaction DB; review/delivery stays with its public owner. */
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname, isAbsolute, extname, basename } from 'node:path'
import { PRIVACY_PREFIX, PRIVACY_TEXT_EXTENSIONS, PRIVACY_DOCUMENT_EXTENSIONS, privacyRequestOwner } from './privacy.js'
import { safeFileName } from './vendor/legaltech-cc/safe-filename.mjs'
import { pdfEncryptedState } from './extract.mjs'
import { sha256Hex } from './lib/shared.js'
import { assertInsideOwned, checkSameOrigin, decodeBase64Strict, invokePrivacyAction, runTx } from './infra/privacy/helpers.js'

const maxBytes = 20 * 1024 * 1024, prefix = '/v1/dsh/plugin-api/api/'
class SourceError extends Error { constructor(code, status = 400) { super(code); this.code = code; this.status = status } }
const error = (code, status) => { throw new SourceError(code, status) }
const owned = (root, path) => assertInsideOwned(root, path, error, 'privacy_source_path_invalid', 403, true)
const sourceDto = row => ({
  id: row.id, caseId: row.case_id, documentId: row.document_id, displayName: row.display_name, mime: row.mime,
  sizeBytes: row.size_bytes, sha256: row.source_sha256, createdAt: row.created_at, updatedAt: row.updated_at,
  legacySourceId: row.origin_source_id || null, ruleContextId: row.rule_context_id || null,
  ...(row.source_lineage_json ? { lineage: JSON.parse(row.source_lineage_json) } : {}),
  ...(row.rules_revision_json ? { ruleLineage: JSON.parse(row.rules_revision_json) } : {}),
  ...(row.origin.startsWith('workspace-') ? { legacy: false, reviewRef: row.latest_job_id, reviewKind: row.engine_ref_kind, deliveryAuthority: 'independent-public-review' } : { legacy: true, historicalStatus: row.status, deliveryAvailable: false, requiresCurrentReview: true }),
})
const getRow = (ctx, id, scope = {}) => {
  const row = ctx.db.prepare('SELECT * FROM redaction_source WHERE id=?').get(String(id || ''))
  if (!row) error('privacy_source_not_found', 404)
  if ((scope.caseId && scope.caseId !== row.case_id) || (scope.documentId && scope.documentId !== row.document_id)) error('privacy_source_scope_mismatch', 403)
  return row
}
const auditEvent = (ctx, kind, id, payload = {}) => ctx.db.prepare('INSERT INTO audit_events(id,kind,subject,payload_json,created_at)VALUES(?,?,?,?,?)').run(randomUUID(), kind, id, JSON.stringify(payload), Date.now())
const assertCase = async (ctx, caseId, request) => { if (caseId && (await ctx.readOwner(prefix + 'juscite-cases/workbench/case?id=' + encodeURIComponent(caseId), request)).case?.id !== caseId) error('privacy_source_case_not_found', 404) }
const snapshotBytes = (ctx, row) => {
  const legacyLeaf = basename(row.display_name).replace(/[^\w.\-\u4e00-\u9fff]+/g, '_').replace(/^\.+/, '_').slice(0, 120) || 'source'
  const bytes = readFileSync(owned(ctx.sourcesRoot, join(ctx.sourcesRoot, row.id, row.snapshot_leaf || legacyLeaf)))
  if (bytes.length !== row.size_bytes || sha256Hex(bytes) !== row.source_sha256) error('privacy_source_changed', 409)
  return bytes
}
async function readDocument(ctx, id, request, originKind) {
  if (originKind === 'docs-docx') {
    const opened = await ctx.readOwner(prefix + 'juscite-docs/docx/open?documentId=' + encodeURIComponent(id), request)
    if (opened.document?.id !== id || opened.document.revision !== opened.revision || !Number.isSafeInteger(opened.revision) || typeof opened.contentBase64 !== 'string') error('privacy_source_document_not_found', 404)
    return { caseId: opened.document.case_id || null, fileName: opened.filename || '文书.docx', contentBase64: opened.contentBase64, lineage: { originKind, docRevision: opened.revision, parseVersion: null } }
  }
  const doc = await ctx.readOwner(prefix + 'juscite-docs/shelf/documents/get?id=' + encodeURIComponent(id), request)
  if (doc.id !== id || typeof doc.content !== 'string') error('privacy_source_document_not_found', 404)
  return { caseId: doc.caseId || null, fileName: (doc.title || '已登记文书') + '.txt', contentBase64: Buffer.from(doc.content).toString('base64'), lineage: { originKind: 'parse', docRevision: doc.revision ?? doc.updatedAt ?? null, parseVersion: doc.parseVersion ?? doc.updatedAt ?? null } }
}
async function isStale(ctx, row, request) {
  try { snapshotBytes(ctx, row) } catch (f) { if (['privacy_source_changed', 'ENOENT'].includes(f.code)) return true; throw f }
  if (row.origin !== 'workspace-document') return false
  if (!row.source_lineage_json) return true
  const expected = JSON.parse(row.source_lineage_json)
  try {
    const cur = await readDocument(ctx, row.document_id, request, expected.originKind)
    return cur.caseId !== row.case_id || cur.lineage.originKind !== expected.originKind || cur.lineage.docRevision !== expected.docRevision || cur.lineage.parseVersion !== expected.parseVersion || sha256Hex(Buffer.from(cur.contentBase64, 'base64')) !== expected.docSha256
  } catch (f) { if ([404, 409].includes(f.status)) return true; throw f }
}
async function storeSource(ctx, input, request, origin = 'workspace-upload', sourceLineage) {
  if (typeof input.fileName !== 'string' || !input.fileName.trim() || typeof input.contentBase64 !== 'string') error('privacy_source_input_invalid')
  const displayName = safeFileName(input.fileName), ext = extname(displayName).toLowerCase()
  if (![...PRIVACY_TEXT_EXTENSIONS, ...PRIVACY_DOCUMENT_EXTENSIONS].includes(ext)) error('privacy_file_format_unsupported', 415)
  const bytes = decodeBase64Strict(input.contentBase64, maxBytes, { errFn: error })
  if (input.caseId !== undefined && input.caseId !== null && typeof input.caseId !== 'string') error('privacy_source_input_invalid')
  await assertCase(ctx, input.caseId, request)
  if (ext === '.pdf') { const st = await pdfEncryptedState(bytes); if (st !== 'ok') error('privacy_pdf_' + st) }
  const hash = sha256Hex(bytes), lineage = JSON.stringify({ ...(sourceLineage || { originKind: 'upload', docRevision: null, parseVersion: null }), docSha256: hash })
  const prior = origin === 'workspace-upload' ? null : ctx.db.prepare("SELECT * FROM redaction_source WHERE origin=? AND COALESCE(case_id,'')=? AND COALESCE(document_id,'')=? AND COALESCE(origin_source_id,'')=? AND source_sha256=? AND (source_lineage_json=? OR (origin='workspace-legacy-reprocess' AND source_lineage_json IS NULL))").get(origin, input.caseId || '', input.documentId || '', input.originSourceId || '', hash, lineage)
  if (prior) return { source: sourceDto(prior), created: false }
  const id = 'src_' + randomUUID(), dir = join(ctx.sourcesRoot, id), leaf = 'input' + ext, now = Date.now(); mkdirSync(dir)
  try {
    writeFileSync(join(dir, leaf), bytes, { flag: 'wx', mode: 0o600 })
    runTx(ctx.db, () => {
      ctx.db.prepare('INSERT INTO redaction_source(id,origin,case_id,document_id,display_name,mime,size_bytes,source_sha256,status,latest_job_id,latest_derivative_id,created_at,updated_at,snapshot_leaf,origin_source_id,source_lineage_json)VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, origin, input.caseId || null, input.documentId || null, displayName, PRIVACY_TEXT_EXTENSIONS.includes(ext) ? 'text/plain' : 'application/octet-stream', bytes.length, hash, 'registered', null, null, now, now, leaf, input.originSourceId || null, lineage)
      auditEvent(ctx, 'privacy.source.register', id, { bytes: bytes.length, origin })
    })
  } catch (f) { owned(ctx.sourcesRoot, dir); rmSync(dir, { recursive: true, force: true }); throw f }
  return { source: sourceDto(getRow(ctx, id)), created: true }
}
const importRecord = (ctx, row) => { const s = ctx.db.prepare("SELECT payload_json FROM audit_events WHERE kind='privacy.source.batch-import' AND subject=? ORDER BY created_at DESC,rowid DESC LIMIT 1").get(row.id); return s ? JSON.parse(s.payload_json) : null }

async function startReviewOp(ctx, service, input, request) {
  const row = getRow(ctx, input.id, input); await assertCase(ctx, row.case_id, request)
  if (!row.origin.startsWith('workspace-')) {
    const rep = await storeSource(ctx, { fileName: row.display_name, contentBase64: snapshotBytes(ctx, row).toString('base64'), caseId: row.case_id, documentId: row.document_id, originSourceId: row.id }, request, 'workspace-legacy-reprocess')
    return { ...await service.review({ ...input, id: rep.source.id }, request), legacySourceId: row.id }
  }
  if (await isStale(ctx, row, request)) error('source_revision_changed', 409)
  if (row.latest_job_id && !input.restart) { if (input.ruleContextId !== undefined && input.ruleContextId !== row.rule_context_id) error('privacy_review_cancel_required', 409); return service.status(input, request) }
  if (input.restart && row.latest_job_id && ['preparing', 'review_required', 'reviewing'].includes((await service.status(input, request)).review?.status)) error('privacy_review_cancel_required', 409)
  const bytes = snapshotBytes(ctx, row), action = PRIVACY_DOCUMENT_EXTENSIONS.includes(extname(row.display_name).toLowerCase()) ? 'document-submit' : 'review-submit'
  const rulesSnapshot = ctx.getRuleSnapshot ? await ctx.getRuleSnapshot(sourceDto(row), input, request) : undefined
  const result = await ctx.invokePrivacy(action, { fileName: row.display_name, contentBase64: bytes.toString('base64') }, request, { rulesSnapshot }), ref = result.documentId
  if (typeof ref !== 'string' || !ref) error('privacy_review_contract_invalid', 503)
  runTx(ctx.db, () => {
    ctx.db.prepare('UPDATE redaction_source SET latest_job_id=?,engine_ref_kind=?,rule_context_id=?,rules_revision_json=?,updated_at=? WHERE id=?').run(ref, 'document', rulesSnapshot?.lineage.contextId || null, rulesSnapshot ? JSON.stringify(rulesSnapshot.lineage) : null, Date.now(), row.id)
    auditEvent(ctx, 'privacy.source.review', row.id, { kind: 'document', reviewRef: ref, ...(rulesSnapshot ? { ruleLineage: rulesSnapshot.lineage } : {}) })
  })
  return { source: sourceDto(getRow(ctx, row.id)), review: result }
}

async function importBatchOp(ctx, input, request) {
  if (input.schemaVersion !== 'batch-report/v1' || !Array.isArray(input.results) || input.results.length > 500) error('privacy_batch_invalid')
  const results = []
  for (const item of input.results) {
    const file = typeof item?.file === 'string' ? safeFileName(item.file) : ''
    try {
      if (!file || !['done', 'failed', 'skipped'].includes(item.status)) error('privacy_batch_item_invalid')
      if (item.status !== 'done') { results.push({ file, status: item.status }); continue }
      const sel = item.selection, rep = item.report
      if (sel?.schema !== 'juscite-selection/v1' || sel.status !== 'pending-human-review' || sel.source !== file || !/^[0-9a-f]{64}$/.test(sel.sourceSha256) || rep?.sha256 !== sel.sourceSha256 || typeof rep.ref !== 'string' || !rep.ref.endsWith('.report.json') || rep.ref.length > 512 || rep.ref.split('/').length > 2 || rep.ref.split('/').some(p => !p || p === '.' || p === '..' || /[\\:\u0000-\u001f]/.test(p)) || !Array.isArray(sel.items) || sel.items.length > 20000) error('privacy_batch_provenance_invalid')
      const row = getRow(ctx, item.sourceId, item)
      if (row.source_sha256 !== sel.sourceSha256 || !row.origin.startsWith('workspace-')) error('privacy_batch_source_mismatch', 409)
      await assertCase(ctx, row.case_id, request)
      if (await isStale(ctx, row, request)) error('source_revision_changed', 409)
      const candidates = sel.items.map(c => { const [s, e] = Array.isArray(c?.offset) ? c.offset : []; if (!/^[A-Z0-9_]{1,80}$/.test(c?.type) || !Number.isSafeInteger(s) || !Number.isSafeInteger(e) || s < 0 || e <= s) error('privacy_batch_candidate_invalid'); return { type: c.type, start: s, end: e, status: 'pending-human-review' } })
      const prior = importRecord(ctx, row), record = { originSourceId: file, reportRef: rep.ref, sourceSha256: row.source_sha256, candidates }
      if (JSON.stringify(prior) !== JSON.stringify(record)) auditEvent(ctx, 'privacy.source.batch-import', row.id, record)
      results.push({ file, status: 'done', sourceId: row.id, reportRef: record.reportRef, pendingCandidates: candidates.length })
    } catch (f) { if (!(f instanceof SourceError)) throw f; results.push({ file, status: 'failed', reason: f.code }) }
  }
  return { results }
}

async function statusOp(ctx, input, request) {
  const row = getRow(ctx, input.id, input), imported = importRecord(ctx, row)
  if (!row.engine_ref_kind || !row.latest_job_id) return { source: sourceDto(row), review: null, ...(imported ? { importedCandidates: imported.candidates } : {}) }
  let review
  try { review = await ctx.invokePrivacy(row.engine_ref_kind === 'document' ? 'document-status' : 'collect', row.engine_ref_kind === 'document' ? { documentId: row.latest_job_id } : { jobId: row.latest_job_id }, request) }
  catch (f) { if (row.engine_ref_kind === 'document' && f.code === 'privacy_document_not_found') return { source: sourceDto(row), review: { status: 'interrupted', deliveryAvailable: false, restartReviewRequired: true } }; throw f }
  if (review.status === 'done' && review.deliveryAvailable === true && await isStale(ctx, row, request)) review = { ...review, deliveryAvailable: false, reason: 'source_revision_changed' }
  return { source: sourceDto(row), review: imported ? { ...review, importedCandidates: imported.candidates } : review }
}

async function collectOp(ctx, input, request) {
  const row = getRow(ctx, input.id, input); await assertCase(ctx, row.case_id, request)
  const stale = await isStale(ctx, row, request)
  if (!row.origin.startsWith('workspace-') || !row.engine_ref_kind || !row.latest_job_id) error(stale ? 'source_revision_changed' : 'privacy_review_required', 409)
  const res = await ctx.invokePrivacy(row.engine_ref_kind === 'document' ? 'document-collect' : 'collect', row.engine_ref_kind === 'document' ? { documentId: row.latest_job_id } : { jobId: row.latest_job_id }, request)
  auditEvent(ctx, 'privacy.source.collect', row.id, { reviewRef: row.latest_job_id, status: res.status })
  return { source: sourceDto(row), ...(res.redactedHint ? { hint: res.redactedHint } : {}), delivery: stale || await isStale(ctx, row, request) ? { ...res, deliveryAvailable: false, reason: 'source_revision_changed' } : res }
}

export function createPrivacySourceService({ dataDir, invokePrivacy, readOwner, getRuleSnapshot }) {
  if (!isAbsolute(dataDir || '')) error('privacy_storage_unavailable', 503)
  const dbPath = join(dataDir, 'modules', 'juscite.redaction.anonymizer.db'), sourcesRoot = join(dataDir, 'modules', 'juscite.redaction.anonymizer', 'sources')
  mkdirSync(dirname(dbPath), { recursive: true }); mkdirSync(sourcesRoot, { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS redaction_source(id TEXT PRIMARY KEY,origin TEXT NOT NULL,case_id TEXT,document_id TEXT,display_name TEXT NOT NULL,mime TEXT NOT NULL,size_bytes INTEGER NOT NULL,source_sha256 TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'none',latest_job_id TEXT,latest_derivative_id TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS audit_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject TEXT,payload_json TEXT,created_at INTEGER NOT NULL)`)
  const cols = new Set(db.prepare('PRAGMA table_info(redaction_source)').all().map(r => r.name))
  for (const [n, t] of [['engine_ref_kind', 'TEXT'], ['snapshot_leaf', 'TEXT'], ['rule_context_id', 'TEXT'], ['rules_revision_json', 'TEXT'], ['origin_source_id', 'TEXT'], ['source_lineage_json', 'TEXT']]) if (!cols.has(n)) db.exec('ALTER TABLE redaction_source ADD COLUMN ' + n + ' ' + t)
  const pendingReviews = new Map(), ctx = { db, sourcesRoot, invokePrivacy, readOwner, getRuleSnapshot }
  return {
    db,
    register: (input, req) => { if (input.documentId || input.originSourceId) error('privacy_source_document_requires_owner_read'); return storeSource(ctx, input, req) },
    async document(input, req) {
      if (typeof input.documentId !== 'string' || !input.documentId) error('privacy_source_document_required')
      if (input.originKind !== undefined && !['parse', 'docs-docx'].includes(input.originKind)) error('privacy_source_input_invalid')
      const source = await readDocument(ctx, input.documentId, req, input.originKind)
      if (input.expectedRevision !== undefined && input.expectedRevision !== source.lineage.docRevision) error('source_revision_changed', 409)
      if (input.caseId && input.caseId !== source.caseId) error('privacy_source_scope_mismatch', 403)
      return storeSource(ctx, { ...source, documentId: input.documentId }, req, 'workspace-document', source.lineage)
    },
    list(options = {}) {
      const page = Math.max(1, Number(options.page) || 1), pageSize = Math.min(500, Math.max(1, Number(options.pageSize) || 50)), where = options.caseId ? ' WHERE case_id=?' : '', args = options.caseId ? [options.caseId] : []
      return { sources: db.prepare('SELECT * FROM redaction_source' + where + ' ORDER BY updated_at DESC,id LIMIT ? OFFSET ?').all(...args, pageSize, (page - 1) * pageSize).map(sourceDto), total: Number(db.prepare('SELECT count(*) n FROM redaction_source' + where).get(...args).n), page, pageSize }
    },
    item: (id, scope) => ({ source: sourceDto(getRow(ctx, id, scope)) }),
    async review(input, req) {
      if (pendingReviews.has(input.id)) { const p = pendingReviews.get(input.id); if (p.contextId !== input.ruleContextId) error('privacy_review_scope_conflict', 409); return p.operation }
      const operation = this.startReview(input, req); pendingReviews.set(input.id, { operation, contextId: input.ruleContextId })
      try { return await operation } finally { pendingReviews.delete(input.id) }
    },
    startReview(input, req) { return startReviewOp(ctx, this, input, req) },
    status: (input, req) => statusOp(ctx, input, req),
    importBatch: (input, req) => importBatchOp(ctx, input, req),
    collect: (input, req) => collectOp(ctx, input, req),
    async cancel(input, req) {
      const row = getRow(ctx, input.id, input); if (!row.latest_job_id || !row.engine_ref_kind) error('privacy_review_required', 409)
      if (row.engine_ref_kind === 'text') error('privacy_text_cancel_owner_unavailable', 409)
      const review = await invokePrivacy('document-cancel', { documentId: row.latest_job_id }, req)
      auditEvent(ctx, 'privacy.source.cancel', row.id, { reviewRef: row.latest_job_id }); return { source: sourceDto(row), review }
    },
    history({ kind = 'jobs', id } = {}) {
      const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r => r.name)), table = kind === 'jobs' ? 'redaction_job' : kind === 'derivatives' ? 'redaction_derivative' : null
      if (!table) error('privacy_history_kind_invalid'); if (!tables.has(table)) return { items: [], count: 0 }
      const rows = id ? db.prepare('SELECT * FROM ' + table + ' WHERE id=?').all(id) : db.prepare('SELECT * FROM ' + table + ' ORDER BY created_at DESC LIMIT 500').all()
      return { items: rows.map(r => ({ id: r.id, sourceId: r.source_id || null, jobId: r.job_id || null, historicalStatus: r.status, createdAt: r.created_at, updatedAt: r.updated_at || null, legacy: true, deliveryAvailable: false, requiresCurrentReview: true })), count: rows.length }
    },
    drain: () => Promise.allSettled([...pendingReviews.values()].map(i => i.operation)),
    async close() { await this.drain(); db.close() },
  }
}

export function mountPrivacySourceRoutes(ctx, { dataDir = process.env.JUSCITE_DATA_DIR, privacyService, getRuleSnapshot } = {}) {
  const readOwner = (path, req) => privacyRequestOwner(req, [path])(path)
  const invokePrivacy = (action, input, req, opts) => { if (!privacyService) error('privacy_engine_unavailable', 503); return invokePrivacyAction(privacyService, PRIVACY_PREFIX, action, input, req, opts, (v, s) => error(v.error || 'privacy_operation_failed', s)) }
  const service = createPrivacySourceService({ dataDir, readOwner, invokePrivacy, getRuleSnapshot })
  const qs = req => Object.fromEntries(new URL(req.url).searchParams)
  const routes = [
    ['sources', ['GET', 'HEAD'], req => service.list(qs(req))], ['source', ['GET', 'HEAD'], req => service.item(new URL(req.url).searchParams.get('id'), qs(req))],
    ['source-register', ['POST'], async req => service.register(await req.json(), req)], ['source-document', ['POST'], async req => service.document(await req.json(), req)],
    ['source-review', ['POST'], async req => service.review(await req.json(), req)], ['job-review', ['POST'], async req => service.status(await req.json(), req)],
    ['job-collect', ['POST'], async req => service.collect(await req.json(), req)], ['job-cancel', ['POST'], async req => service.cancel(await req.json(), req)],
    ['batch-import', ['POST'], async req => service.importBatch(await req.json(), req)],
    ['history', ['GET', 'HEAD'], req => service.history(qs(req))], ['history-item', ['GET', 'HEAD'], req => service.history(qs(req))],
  ]
  for (const [action, methods, handler] of routes) ctx.effect(() => ctx.connection.fetch.register({
    path: PRIVACY_PREFIX + action, methods, requestBody: 'buffered',
    fetch: async req => { try { checkSameOrigin(req, 'privacy_origin_rejected', error); return Response.json({ ok: true, ...await handler(req) }, { headers: { 'cache-control': 'no-store' } }) } catch (f) { return Response.json({ ok: false, error: f.code || 'privacy_source_operation_failed' }, { status: f.status || 400 }) } },
  }))
  ctx.effect(() => () => service.close()); return service
}
