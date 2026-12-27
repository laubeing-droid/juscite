/** Evidence board HTTP routes mounted on /api/juscite-cases/evidence*. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { API_PREFIX, NamedApiError, errorResponse, jsonResponse } from './shared.js'
import {
  EVIDENCE_MAX_TEXT_CHARS, EVIDENCE_TEXT_EXTENSIONS, EvidenceStore,
  assertSafeSegment, copyEvidenceFile, resolveEvidencePaths,
} from './evidence-store.js'
import { mountIntegrity } from '../evidence-integrity.js'
import { businessRequest } from '../leads.js'

async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined
  const text = await request.text()
  if (text === '') return undefined
  try { return JSON.parse(text) } catch { throw new NamedApiError('validation_error', 'request body must be valid JSON') }
}

function rewriteEvidenceText(store, cur, text, { reconfirm = false, expectedRevision } = {}) {
  if (reconfirm) {
    store.db.exec('BEGIN IMMEDIATE')
    try {
      const changed = store.db.prepare('UPDATE evidence SET revision = revision + 1 WHERE id = ? AND revision = ?').run(cur.id, expectedRevision)
      if (Number(changed.changes) !== 1) throw new NamedApiError('evidence_revision_conflict', '证据已被另一窗口修改，请刷新后重新确认', 409)
      store.putText(cur.id, text); store.db.exec('COMMIT')
    } catch (error) { store.db.exec('ROLLBACK'); throw error }
    return
  }
  if (cur.approvedBy) {
    store.db.exec('BEGIN IMMEDIATE')
    try {
      store.db.prepare("UPDATE evidence SET approved_by = '', approved_at = NULL, revision = revision + 1 WHERE id = ?").run(cur.id)
      store.appendAudit('evidence_confirmation_lost', cur.id, { reason: 'text changed without explicit reconfirm' })
      store.putText(cur.id, text); store.db.exec('COMMIT')
    } catch (error) { store.db.exec('ROLLBACK'); throw error }
    return
  }
  store.putText(cur.id, text)
}

function parsePageRangeFromText(queryText, snippet, fullText) {
  const src = String(fullText ?? '')
  if (!src.includes('\f')) return null
  const needle = String(queryText ?? '').trim()
  let hit = needle || '', idx = hit ? src.toLowerCase().indexOf(hit.toLowerCase()) : -1
  if (idx < 0 && snippet) { hit = String(snippet); idx = src.indexOf(hit) }
  if (idx < 0) return null
  return { firstPage: src.slice(0, idx).split('\f').length, lastPage: src.slice(0, idx + hit.length).split('\f').length }
}

async function handleEvidenceRegister(request, store, evidenceDirOf) {
  const b = await readBody(request)
  if (!b || typeof b !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
  const caseId = assertSafeSegment(String(b.caseId ?? ''), 'caseId')
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : ''
  if (!name) throw new NamedApiError('validation_error', 'evidence needs a non-empty string name')
  if (typeof b.fromPath !== 'string' || !b.fromPath.trim()) throw new NamedApiError('validation_error', 'evidence needs a non-empty string fromPath (dialog pick is a shell primitive; runtime takes from-path semantics)')
  const dir = evidenceDirOf(caseId); mkdirSync(dir, { recursive: true })
  const src = b.fromPath
  if (!existsSync(src) || !statSync(src).isFile()) throw new NamedApiError('validation_error', `fromPath is not an existing file: ${JSON.stringify(src.slice(-60))}`)
  const row = {
    id: `ev_${randomUUID()}`, caseId, name, fileName: `${randomUUID()}${extname(name) || extname(src)}`,
    sourcePath: src, tag: typeof b.tag === 'string' && b.tag.trim() ? b.tag.trim() : null,
    size: statSync(src).size, hasText: false, createdAt: Date.now(), updatedAt: Date.now(),
  }
  const target = join(dir, row.fileName), copied = await copyEvidenceFile(src, target, b.expectedSha256)
  row.size = copied.bytes; row.sha256 = copied.sha256
  store.db.exec('BEGIN IMMEDIATE')
  try {
    store.insert(row); store.appendAudit('evidence_registered', row.id, { caseId, name: row.name, size: row.size, sha256: row.sha256 }); store.db.exec('COMMIT')
  } catch (error) { store.db.exec('ROLLBACK'); rmSync(target, { force: true }); throw error }
  return row
}

async function handleEvidencePutText(request, store, evidenceDirOf) {
  const b = await readBody(request)
  if (!b || typeof b !== 'object' || typeof b.evidenceId !== 'string' || !b.evidenceId.trim()) throw new NamedApiError('validation_error', 'evidence text needs a non-empty string evidenceId')
  if (typeof b.text !== 'string' || !b.text) throw new NamedApiError('validation_error', 'evidence text needs a non-empty string text')
  if (b.text.length > EVIDENCE_MAX_TEXT_CHARS) throw new NamedApiError('validation_error', `evidence text exceeds ${EVIDENCE_MAX_TEXT_CHARS} chars`)
  if (b.reconfirm !== undefined && typeof b.reconfirm !== 'boolean') throw new NamedApiError('validation_error', 'reconfirm must be a boolean')
  if (b.reconfirm === true && (!Number.isSafeInteger(b.expectedRevision) || b.expectedRevision < 1)) throw new NamedApiError('validation_error', 'reconfirm requires a positive integer expectedRevision')
  const cur = store.get(b.evidenceId)
  if (!cur) throw new NamedApiError('not_found', `evidence not found: ${b.evidenceId}`, 404)
  if (b.reconfirm === true && b.expectedRevision !== cur.revision) throw new NamedApiError('evidence_revision_conflict', '证据已被另一窗口修改，请刷新后重新确认', 409)
  rewriteEvidenceText(store, cur, b.text, { reconfirm: b.reconfirm === true, expectedRevision: b.expectedRevision })
  try { writeFileSync(join(evidenceDirOf(cur.caseId), `${cur.fileName}.txt`), b.text, 'utf8') } catch {}
  return { evidenceId: cur.id, chars: b.text.length, indexed: true }
}

async function handleEvidenceConfirm(request, ctx, store) {
  const b = await readBody(request)
  if (!b || typeof b !== 'object' || typeof b.evidenceId !== 'string' || !b.evidenceId.trim()) throw new NamedApiError('validation_error', 'evidence confirm needs a non-empty string evidenceId')
  if (!Number.isSafeInteger(b.expectedRevision) || b.expectedRevision < 1) throw new NamedApiError('validation_error', 'evidence confirm needs a positive integer expectedRevision')
  if (b.note !== undefined && typeof b.note !== 'string') throw new NamedApiError('validation_error', 'evidence confirm note must be a string')
  const cur = store.get(b.evidenceId)
  if (!cur) throw new NamedApiError('not_found', `evidence not found: ${b.evidenceId}`, 404)
  const status = await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/status', undefined, ctx.connection.requestHeaders?.() ?? {}, request.signal)
  const approver = status?.authenticated === true ? String(status.username || '') : ''
  if (!approver) throw new NamedApiError('identity_unavailable', '未取得当前登录身份，证据确认必须由登录用户完成', 401)
  store.db.exec('BEGIN IMMEDIATE')
  try {
    const changed = store.db.prepare('UPDATE evidence SET approved_by = ?, approved_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?').run(approver, Date.now(), cur.id, b.expectedRevision)
    if (Number(changed.changes) !== 1) throw new NamedApiError('evidence_revision_conflict', '证据已被另一窗口修改，请刷新后重新确认', 409)
    store.appendAudit('evidence_confirmed', cur.id, { approvedBy: approver, revision: b.expectedRevision + 1, note: typeof b.note === 'string' ? b.note : '' })
    store.db.exec('COMMIT')
  } catch (error) { store.db.exec('ROLLBACK'); throw error }
  return store.get(cur.id)
}

function handleEvidenceSearch(request, store, access) {
  const q = new URL(request.url).searchParams.get('q') ?? '', needle = q.trim().toLowerCase()
  const hits = store.search(q).filter((row) => access.visible(row.evidence.caseId)).map((row) => {
    const ev = row.evidence || {}, titleMatch = Boolean(needle && String(ev.name ?? '').toLowerCase().includes(needle))
    const hitType = row.pageCard || row.hitType === 'pageCard' ? 'pageCard' : (titleMatch && !row.snippet ? 'title' : (row.hitType || 'fulltext'))
    const revision = Number(row.revision ?? ev.revision ?? 1), currentRevision = Number(ev.revision ?? revision)
    const fullText = row.text ?? ev.text ?? (ev.id ? store.getText(ev.id) : '')
    const pageRange = row.physicalPageRange ?? (Number.isInteger(row.firstPage) ? { firstPage: row.firstPage, lastPage: row.lastPage ?? row.firstPage } : null) ?? parsePageRangeFromText(q, row.snippet, fullText)
    return {
      ...row, sourceId: ev.id ?? row.sourceId ?? null, revision, currentRevision,
      volumeId: row.volumeId ?? ev.volumeId ?? ev.volume_id ?? null, physicalPageRange: pageRange,
      quote: row.snippet ?? row.quote ?? '', hitType, fullVolumeRead: false,
      pageRangeStatus: pageRange ? 'mapped' : 'unmapped_no_page_index',
      staleRevisionNotice: revision < currentRevision ? '旧版命中：可回技术储备原型查看，不静默跳转最新同页' : null,
    }
  })
  return { query: q, hits, count: hits.length, fullVolumeRead: false }
}

function handleSourceApprovalStatus(request, store) {
  const sp = new URL(request.url).searchParams, sourceId = String(sp.get('sourceId') ?? sp.get('evidenceId') ?? '').trim()
  if (!sourceId) throw new NamedApiError('validation_error', 'source approval status needs a non-empty sourceId')
  const db = store.db, hasTable = (name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  const items = []
  if (hasTable('evidence_records')) {
    for (const row of db.prepare('SELECT * FROM evidence_records WHERE deleted_at IS NULL ORDER BY created_at, rowid').all()) {
      let detail = {}; try { detail = JSON.parse(row.detail || '{}') } catch {}
      if (!(detail.sourceId === sourceId || row.fid === sourceId)) continue
      const approvalStatus = ['pending', 'approved', 'rejected'].includes(detail.approvalStatus) ? detail.approvalStatus : 'pending'
      const quote = typeof detail.quote === 'string' ? detail.quote : ''
      items.push({ evidenceId: row.id, revision: row.revision, approvalStatus, pending: approvalStatus !== 'approved', acked: approvalStatus === 'approved', quote, quoteEmpty: !quote.trim(), sourceRevision: detail.sourceRevision ?? null, ocrRevision: detail.ocrRevision ?? null })
    }
  }
  const sourceRow = store.get(sourceId), pending = items.filter((r) => r.pending).length
  const corrections = hasTable('evidence_source_corrections') ? db.prepare('SELECT id, old_revision AS oldRevision, created_at AS createdAt FROM evidence_source_corrections WHERE source_id=? ORDER BY created_at DESC LIMIT 20').all(sourceId) : []
  return { sourceId, items, counts: { total: items.length, pending, acked: items.length - pending }, sourceEvidence: sourceRow ? { id: sourceRow.id, revision: sourceRow.revision, approvedBy: sourceRow.approvedBy || '', approved: !!sourceRow.approvedBy } : null, corrections }
}

function handleResolveHit(request, store, access) {
  const sp = new URL(request.url).searchParams, sourceId = String(sp.get('sourceId') ?? '').trim()
  const reqRev = sp.get('revision') ? Number(sp.get('revision')) : null
  const fRaw = sp.get('firstPage') ?? sp.get('f'), sRaw = sp.get('lastPage') ?? sp.get('s')
  const firstPage = fRaw && Number.isInteger(Number(fRaw)) && Number(fRaw) >= 1 ? Number(fRaw) : null
  const lastPage = sRaw && Number.isInteger(Number(sRaw)) && Number(sRaw) >= 1 ? Number(sRaw) : firstPage
  const ev = sourceId ? store.get(sourceId) : null
  if (ev && !access.visible(ev.caseId)) throw new NamedApiError('forbidden', '无权访问该案件材料', 403)
  const currentRevision = ev ? Number(ev.revision ?? 1) : null
  const stale = Boolean(ev && reqRev !== null && reqRev < currentRevision)
  return {
    sourceId: sourceId || null, volumeId: sp.get('volumeId') || null, requestedRevision: reqRev, currentRevision,
    staleRevision: stale, silentJumpBlocked: stale,
    staleRevisionNotice: stale ? `当前已是 r${currentRevision}，命中来自旧版 r${reqRev}；已提供回技术储备原型入口，不静默跳转最新同页` : null,
    targetPage: firstPage ?? 1, physicalPageRange: firstPage ? { firstPage, lastPage } : null, fallbackToFirstPage: !firstPage,
  }
}

async function handleEvidenceExtract(req, store, evidenceDirOf) {
  const b = await readBody(req)
  if (!b || typeof b !== 'object' || typeof b.evidenceId !== 'string' || !b.evidenceId.trim()) throw new NamedApiError('validation_error', 'evidence extract needs a non-empty string evidenceId')
  const cur = store.get(b.evidenceId); if (!cur) throw new NamedApiError('not_found', `evidence not found: ${b.evidenceId}`, 404)
  const copy = join(evidenceDirOf(cur.caseId), cur.fileName); if (!existsSync(copy)) throw new NamedApiError('not_found', `evidence copy missing on disk: ${cur.fileName}`, 404)
  const ext = extname(cur.fileName).toLowerCase()
  if (!EVIDENCE_TEXT_EXTENSIONS.includes(ext)) throw new NamedApiError('not_implemented', `extraction for ${ext || '(no extension)'} belongs to the G1-G3 python pipeline (kept by ruling C-4); this face only reads plain-text copies (${EVIDENCE_TEXT_EXTENSIONS.join('/')})`, 501)
  const text = readFileSync(copy, 'utf8'); rewriteEvidenceText(store, cur, text)
  return { evidenceId: cur.id, chars: text.length, source: 'copy' }
}

async function handleEvidenceReadText(req, store) {
  const id = new URL(req.url).searchParams.get('evidenceId') ?? ''
  if (!id.trim()) throw new NamedApiError('validation_error', 'evidence text read needs a non-empty evidenceId')
  const cur = store.get(id); if (!cur) throw new NamedApiError('not_found', `evidence not found: ${id}`, 404)
  const text = store.getText(cur.id)
  if (text === undefined) throw new NamedApiError('not_found', `evidence has no registered fulltext (POST /text or /extract first): ${cur.id}`, 404)
  return { evidenceId: cur.id, name: cur.name, text }
}

async function handleEvidenceDelete(req, store, evidenceDirOf) {
  const b = await readBody(req)
  if (!b || typeof b !== 'object' || typeof b.evidenceId !== 'string' || !b.evidenceId.trim()) throw new NamedApiError('validation_error', 'evidence delete needs a non-empty string evidenceId')
  const cur = store.get(b.evidenceId); if (!cur) throw new NamedApiError('not_found', `evidence not found: ${b.evidenceId}`, 404)
  store.delete(cur.id)
  const dir = evidenceDirOf(cur.caseId)
  for (const f of [cur.fileName, `${cur.fileName}.txt`]) { try { rmSync(join(dir, f), { force: true }) } catch {} }
  store.appendAudit('evidence_deleted', cur.id, { caseId: cur.caseId, name: cur.name })
  return { deleted: true, id: cur.id }
}

export function mountEvidenceBoard(ctx, config, deps = {}) {
  const paths = resolveEvidencePaths({ ...config, dataDir: config?.dataDir ?? config?.evidenceDataDir })
  const store = deps.store ?? new EvidenceStore(paths.dbPath)
  if (!deps.store) ctx.effect(() => () => store.close())
  const evidenceDirOf = (caseId) => join(paths.caseRoot, 'cases', assertSafeSegment(caseId, 'caseId'), 'evidence')
  const evRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${API_PREFIX}${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => { try { return jsonResponse(await deps.access.route(path, request, () => handler(request))) } catch (e) { return errorResponse(e) } },
  }), `juscite-cases: ${API_PREFIX}${path}`)

  mountIntegrity({ evRoute, readBody, store, paths, comms: deps.comms })
  evRoute('/evidence', ['GET', 'HEAD', 'POST'], (req) => {
    if (req.method === 'POST') return handleEvidenceRegister(req, store, evidenceDirOf)
    const cid = new URL(req.url).searchParams.get('caseId'), rows = cid && cid.trim() ? store.listByCase(cid.trim()) : store.listAll()
    return { evidence: rows, count: rows.length }
  })
  evRoute('/evidence/text', ['GET', 'HEAD', 'POST'], (req) => (req.method === 'POST' ? handleEvidencePutText(req, store, evidenceDirOf) : handleEvidenceReadText(req, store)))
  evRoute('/evidence/extract', ['POST'], (req) => handleEvidenceExtract(req, store, evidenceDirOf))
  evRoute('/evidence/confirm', ['POST'], (req) => handleEvidenceConfirm(req, ctx, store))
  evRoute('/evidence/search', ['GET', 'HEAD'], (req) => handleEvidenceSearch(req, store, deps.access))
  evRoute('/evidence/resolve-hit', ['GET', 'HEAD'], (req) => handleResolveHit(req, store, deps.access))
  evRoute('/evidence/tag', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.evidenceId !== 'string' || !b.evidenceId.trim()) throw new NamedApiError('validation_error', 'evidence tag needs a non-empty string evidenceId')
    if (b.tag !== undefined && b.tag !== null && typeof b.tag !== 'string') throw new NamedApiError('validation_error', 'tag must be a string')
    const updated = store.setTag(b.evidenceId, typeof b.tag === 'string' && b.tag.trim() ? b.tag.trim() : null)
    if (!updated) throw new NamedApiError('not_found', `evidence not found: ${b.evidenceId}`, 404)
    store.appendAudit('evidence_tagged', updated.id, { tag: updated.tag }); return updated
  })
  evRoute('/evidence/delete', ['POST'], (req) => handleEvidenceDelete(req, store, evidenceDirOf))
  evRoute('/evidence/source-approval', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const sid = String(b.sourceId ?? b.evidenceId ?? '').trim()
    if (!sid) throw new NamedApiError('validation_error', 'source approval needs a non-empty sourceId')
    if (b.quotes !== undefined && !Array.isArray(b.quotes) && typeof b.quotes !== 'string') throw new NamedApiError('validation_error', 'quotes must be a string or string[]')
    return store.invalidateSourceApproval(sid, b.oldRevision ?? null, b.quotes ?? [])
  })
  evRoute('/evidence/source-approval-status', ['GET', 'HEAD'], (req) => handleSourceApprovalStatus(req, store))
  evRoute('/evidence/archive-run', ['POST'], async (req) => {
    const b = await readBody(req); if (!b || typeof b !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const caseId = assertSafeSegment(String(b.caseId ?? ''), 'caseId')
    return store.archiveEvidenceRun({ caseId, runId: b.runId, resultSha256: b.resultSha256, sourcePath: b.sourcePath, sourceSha256: b.sourceSha256, summary: b.summary, purpose: b.purpose, name: b.name, evidenceDir: evidenceDirOf(caseId) })
  })
  evRoute('/evidence/review-run', ['POST'], async (req) => {
    const b = await readBody(req); if (!b || typeof b !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    return { evidence: store.reviewEvidenceRun({ evidenceId: b.evidenceId, status: b.status, reviewer: b.reviewer, note: b.note }) }
  })
}
