import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso, parseJsonArray } from '../shared/utils.js'
import {
  normalizePageOrder, reorderWidgets, removeWidgetsForDeletedPage, assertDraftEditable, buildBatchZipPlan,
} from '../client/upstream/esign-canvas/pdf-widgets.js'
import { sigError, sha256File } from './common.js'
import { inspectPdf, transformPdf } from './pdf-stamp.js'

function initDraftsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_drafts (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL DEFAULT 1,
      revision INTEGER NOT NULL DEFAULT 1, page_map_json TEXT NOT NULL, widgets_json TEXT NOT NULL DEFAULT '[]',
      removed_fields_json TEXT NOT NULL DEFAULT '[]', pdf_path TEXT NOT NULL, original_pdf_path TEXT NOT NULL,
      original_sha256 TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_signature_requests (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, document_revision INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'completed',
      signed_pdf_path TEXT NOT NULL DEFAULT '', certificate_pdf_path TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );`)
}

const toDraft = (row) => row ? {
  id: row.id, document_id: row.document_id, base_revision: Number(row.base_revision), revision: Number(row.revision),
  page_map: parseJsonArray(row.page_map_json), widgets: parseJsonArray(row.widgets_json),
  removed_fields: parseJsonArray(row.removed_fields_json), pdf_path: row.pdf_path,
  original_pdf_path: row.original_pdf_path, original_sha256: row.original_sha256,
  status: row.status, created_at: row.created_at, updated_at: row.updated_at,
} : null

function getDraft(db, id) {
  const row = db.prepare('SELECT * FROM doc_drafts WHERE id = ?').get(String(id ?? ''))
  if (!row) throw sigError('draft_not_found', `未找到签署草稿：${id}`, 404)
  return toDraft(row)
}

function createDraftOp(db, draftDir, body) {
  const pdfPath = String(body.pdfPath ?? body.pdf_path ?? '').trim()
  if (!pdfPath || !existsSync(pdfPath)) throw sigError('pdf_missing', '找不到指定的源 PDF 文件', 400)
  const info = inspectPdf(pdfPath), id = `draft_${randomUUID().slice(0, 12)}`, origSha = sha256File(pdfPath)
  const workCopy = join(draftDir, `${id}_r1.pdf`), now = nowIso()
  copyFileSync(pdfPath, workCopy)
  const pageMap = Array.from({ length: info.pageCount }, (_, i) => i + 1)
  db.prepare(`INSERT INTO doc_drafts (id, document_id, base_revision, revision, page_map_json, widgets_json, removed_fields_json, pdf_path, original_pdf_path, original_sha256, status, created_at, updated_at)
    VALUES (?, ?, ?, 1, ?, ?, '[]', ?, ?, ?, 'draft', ?, ?)`).run(
    id, String(body.documentId ?? body.document_id ?? id), Number(body.baseRevision ?? body.base_revision ?? 1),
    JSON.stringify(pageMap), JSON.stringify(body.widgets ?? []), workCopy, pdfPath, origSha, now, now,
  )
  return { ok: true, draft: getDraft(db, id), detected: info }
}

function prepareCopyOp(db, draftDir, body) {
  const draft = getDraft(db, body.id ?? body.draftId)
  assertDraftEditable(draft.status)
  const detected = inspectPdf(draft.pdf_path)
  const removed = [...detected.signatureFields, ...detected.formFields]
  if (body.confirm !== true && removed.length > 0) {
    return { status: 409, body: { ok: false, code: 'confirm_strip_required', reason_code: 'confirm_strip_required', error: '待签副本将移除旧数字签名/交互表单字段，请先确认清单', removed_fields: removed } }
  }
  const nextRev = draft.revision + 1, nextPdf = join(draftDir, `${draft.id}_r${nextRev}.pdf`)
  transformPdf({ srcPath: draft.pdf_path, dstPath: nextPdf, stripAcroForm: true })
  db.prepare('UPDATE doc_drafts SET revision = ?, pdf_path = ?, removed_fields_json = ?, updated_at = ? WHERE id = ?').run(nextRev, nextPdf, JSON.stringify(removed), nowIso(), draft.id)
  return { status: 200, body: { ok: true, draft: getDraft(db, draft.id), removed_fields: removed, remainingSignatureFields: inspectPdf(nextPdf).signatureFields } }
}

function deletePageOp(db, draftDir, body) {
  const draft = getDraft(db, body.id ?? body.draftId)
  assertDraftEditable(draft.status)
  const delPage = Number(body.pageNumber ?? body.page)
  if (!Number.isInteger(delPage) || delPage < 1 || delPage > draft.page_map.length) throw sigError('invalid_page_number', '页码越界', 400)
  if (draft.page_map.length <= 1) throw sigError('cannot_delete_last_page', '不能删除最后一页', 400)
  const keepOrder = Array.from({ length: draft.page_map.length }, (_, i) => i + 1).filter((i) => i !== delPage)
  const nextPageMap = keepOrder.map((i) => draft.page_map[i - 1])
  const nextWidgets = removeWidgetsForDeletedPage(draft.widgets, delPage)
  const nextRev = draft.revision + 1, nextPdf = join(draftDir, `${draft.id}_r${nextRev}.pdf`)
  transformPdf({ srcPath: draft.pdf_path, dstPath: nextPdf, order: keepOrder })
  db.prepare('UPDATE doc_drafts SET revision = ?, page_map_json = ?, widgets_json = ?, pdf_path = ?, updated_at = ? WHERE id = ?')
    .run(nextRev, JSON.stringify(nextPageMap), JSON.stringify(nextWidgets), nextPdf, nowIso(), draft.id)
  return { ok: true, draft: getDraft(db, draft.id), deletedPage: delPage }
}

function downloadZipOp(db, buildZip, json, params) {
  const rawIds = Array.isArray(params.requests) ? params.requests : String(params.requests || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (rawIds.length === 0) throw sigError('requests_required', '请至少选择一份签署请求', 400)
  const scope = String(params.scope || 'both'), partial = params.partial === true || params.partial === 'true' || params.partial === '1'
  const loaded = rawIds.map((id) => {
    const row = db.prepare('SELECT * FROM doc_signature_requests WHERE id = ?').get(id)
    if (!row) return { id, title: id, signedExists: false, certExists: false, signed_pdf_path: '', certificate_pdf_path: '' }
    return { ...row, signedExists: Boolean(row.signed_pdf_path && existsSync(row.signed_pdf_path)), certExists: Boolean(row.certificate_pdf_path && existsSync(row.certificate_pdf_path)) }
  })
  const plan = buildBatchZipPlan(loaded, { scope, partial })
  if (!plan.ok) return json(plan, plan.status || 409)
  const zipEntries = [
    ...plan.entries.map((e) => ({ name: e.name, data: readFileSync(e.sourcePath) })),
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(plan.manifest, null, 2), 'utf8') },
  ]
  const filename = plan.status === 'PARTIAL' ? 'signatures-batch.PARTIAL.zip' : 'signatures-batch.zip'
  return new Response(buildZip(zipEntries), {
    status: 200,
    headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${filename}"`, 'x-juscite-export-status': plan.status, 'cache-control': 'no-store' },
  })
}

export function mountSignatures(ctx, { db, apiRoute, json, docs, buildZip }) {
  initDraftsSchema(db)
  const draftDir = join(docs.exportRoot(), '..', 'signature-drafts')
  mkdirSync(draftDir, { recursive: true })
  apiRoute('/signatures/drafts/create', ['POST'], async (req) => json(createDraftOp(db, draftDir, (await req.json()) ?? {})))
  apiRoute('/signatures/drafts/get', ['GET', 'HEAD'], async (req) => json({ ok: true, draft: getDraft(db, new URL(req.url).searchParams.get('id') || '') }))
  apiRoute('/signatures/drafts/prepare-copy', ['POST'], async (req) => { const r = prepareCopyOp(db, draftDir, (await req.json()) ?? {}); return json(r.body, r.status) })
  apiRoute('/signatures/drafts/reorder', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, draft = getDraft(db, b.id ?? b.draftId)
    assertDraftEditable(draft.status)
    const perm = normalizePageOrder(draft.page_map.length, b.order)
    const nextRev = draft.revision + 1, nextPdf = join(draftDir, `${draft.id}_r${nextRev}.pdf`)
    transformPdf({ srcPath: draft.pdf_path, dstPath: nextPdf, order: perm })
    db.prepare('UPDATE doc_drafts SET revision = ?, page_map_json = ?, widgets_json = ?, pdf_path = ?, updated_at = ? WHERE id = ?')
      .run(nextRev, JSON.stringify(perm.map((p) => draft.page_map[p - 1])), JSON.stringify(reorderWidgets(draft.widgets, draft.page_map.length, perm)), nextPdf, nowIso(), draft.id)
    return json({ ok: true, draft: getDraft(db, draft.id), permutation: perm })
  })
  apiRoute('/signatures/drafts/delete-page', ['POST'], async (req) => json(deletePageOp(db, draftDir, (await req.json()) ?? {})))
  apiRoute('/signatures/drafts/freeze', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, draft = getDraft(db, b.id ?? b.draftId)
    db.prepare('UPDATE doc_drafts SET status = ?, updated_at = ? WHERE id = ?').run(['sent', 'signed'].includes(b.status) ? b.status : 'sent', nowIso(), draft.id)
    return json({ ok: true, draft: getDraft(db, draft.id) })
  })
  apiRoute('/signatures/requests/register', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, id = String(b.id || `sigreq_${randomUUID().slice(0, 12)}`)
    db.prepare(`INSERT OR REPLACE INTO doc_signature_requests (id, document_id, document_revision, title, status, signed_pdf_path, certificate_pdf_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, String(b.documentId ?? b.document_id ?? ''), Number(b.documentRevision ?? b.document_revision ?? 1), String(b.title || '签署文档'), String(b.status || 'completed'), String(b.signedPdfPath ?? b.signed_pdf_path ?? ''), String(b.certificatePdfPath ?? b.certificate_pdf_path ?? ''), nowIso())
    return json({ ok: true, request: db.prepare('SELECT * FROM doc_signature_requests WHERE id = ?').get(id) })
  })
  apiRoute('/signatures/download-zip', ['GET', 'POST'], async (req) => {
    const params = req.method === 'POST' ? ((await req.json()) ?? {}) : Object.fromEntries(new URL(req.url).searchParams)
    return downloadZipOp(db, buildZip, json, params)
  })
}
