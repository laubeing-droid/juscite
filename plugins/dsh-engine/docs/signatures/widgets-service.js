import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso, parseJsonArray, parseJsonObject } from '../shared/utils.js'
import {
  OPEN_SIGN_WIDGETS, addWidgetOptions, validateWidgetValue, handleCheckResponse,
  filterOutPrefillRecipients, participantCompletion, embedPrefilllWidgets,
  copyPlaceholder, computeStampRect, assertDraftEditable,
} from '../client/upstream/esign-canvas/pdf-widgets.js'
import { sigError, sha256File, makeErrorWrap, actorHeader } from './common.js'
import { stampPdfWithWidgets, verifyStampedPdf } from './pdf-stamp.js'

function initWidgetsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS docx_signature_requests (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, owner_id TEXT NOT NULL DEFAULT 'local',
      revision INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'draft', title TEXT NOT NULL DEFAULT '',
      original_pdf_path TEXT NOT NULL DEFAULT '', original_sha256 TEXT NOT NULL DEFAULT '',
      widgets_json TEXT NOT NULL DEFAULT '[]', recipients_json TEXT NOT NULL DEFAULT '[]',
      responses_json TEXT NOT NULL DEFAULT '{}', result_path TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docx_signature_fields (
      request_id TEXT NOT NULL, field_key TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'signer',
      page INTEGER NOT NULL DEFAULT 1, pos_json TEXT NOT NULL DEFAULT '{}',
      value_json TEXT NOT NULL DEFAULT 'null', required INTEGER NOT NULL DEFAULT 0,
      read_only INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (request_id, field_key)
    );`)
}

function toReq(row) {
  if (!row) return null
  const recipients = parseJsonArray(row.recipients_json), widgets = parseJsonArray(row.widgets_json), responses = parseJsonObject(row.responses_json)
  const prefillCount = widgets.filter((w) => String(w.role || '').toLowerCase() === 'prefill').length
  return {
    id: row.id, document_id: row.document_id, owner_id: row.owner_id, revision: Number(row.revision),
    status: row.status, title: row.title, original_pdf_path: row.original_pdf_path, original_sha256: row.original_sha256,
    widgets, recipients, responses, result_path: row.result_path, expires_at: row.expires_at,
    prefillCount, signerWidgetCount: widgets.length - prefillCount,
    activeRecipients: filterOutPrefillRecipients(recipients), created_at: row.created_at, updated_at: row.updated_at,
  }
}

function getRequestOp(db, id) {
  const row = db.prepare('SELECT * FROM docx_signature_requests WHERE id = ?').get(String(id ?? ''))
  if (!row) throw sigError('signature_request_not_found', `签署请求不存在：${id}`, 404)
  return toReq(row)
}

function assertOwner(req, actorId) {
  if (actorId && String(req.owner_id) !== String(actorId)) {
    throw sigError('forbidden_not_owner', '仅请求 owner 可执行此生命周期操作', 403, { ownerId: req.owner_id, actorId })
  }
}

function syncFieldsTable(db, requestId, widgets = [], responses = {}) {
  db.prepare('DELETE FROM docx_signature_fields WHERE request_id = ?').run(requestId)
  const ins = db.prepare('INSERT INTO docx_signature_fields (request_id, field_key, role, page, pos_json, value_json, required, read_only) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  for (const w of widgets) {
    const val = Object.prototype.hasOwnProperty.call(responses, w.key) ? responses[w.key] : (w.options?.response ?? null)
    ins.run(requestId, String(w.key), String(w.role || 'signer'), Number(w.pageNumber || 1),
      JSON.stringify({ xPosition: w.xPosition, yPosition: w.yPosition, Width: w.Width ?? w.width, Height: w.Height ?? w.height, type: w.type }),
      JSON.stringify(val), w.options?.status === 'required' ? 1 : 0, w.options?.readOnly === true ? 1 : 0)
  }
}

function createReqOp(db, outDir, { documentId, pdfPath, title = '', ownerId = 'local', widgets = [], recipients = [], expiresAt = '' } = {}) {
  const src = String(pdfPath ?? '').trim()
  if (!src || !existsSync(src)) throw sigError('pdf_missing', '找不到指定的源 PDF 文件', 400)
  const id = `sig_${randomUUID().slice(0, 12)}`, origSha = sha256File(src), origCopy = join(outDir, `${id}_original.pdf`), now = nowIso()
  copyFileSync(src, origCopy)
  const normalizedWidgets = widgets.map((w) => addWidgetOptions(w.type, w))
  db.prepare(`INSERT INTO docx_signature_requests (id, document_id, owner_id, revision, status, title, original_pdf_path, original_sha256, widgets_json, recipients_json, responses_json, result_path, expires_at, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'draft', ?, ?, ?, ?, ?, '{}', '', ?, ?, ?)`).run(
    id, String(documentId || id), String(ownerId || 'local'), String(title || ''), origCopy, origSha,
    JSON.stringify(normalizedWidgets), JSON.stringify(recipients), String(expiresAt || ''), now, now,
  )
  syncFieldsTable(db, id, normalizedWidgets, {})
  return getRequestOp(db, id)
}

function saveDocumentDetailsOp(db, { id, expectedRevision, widgets, recipients, responses, ownerId } = {}) {
  const cur = getRequestOp(db, id); assertOwner(cur, ownerId); assertDraftEditable(cur.status)
  if (expectedRevision !== undefined && Number(expectedRevision) !== cur.revision) {
    throw sigError('revision_conflict', `草稿版本冲突：当前 r${cur.revision}，提交基线 r${expectedRevision}`, 409, { currentRevision: cur.revision })
  }
  const nextWidgets = Array.isArray(widgets) ? widgets.map((w) => addWidgetOptions(w.type, w)) : cur.widgets
  const nextRecipients = Array.isArray(recipients) ? recipients : cur.recipients
  const nextResponses = responses && typeof responses === 'object' ? { ...cur.responses, ...responses } : cur.responses
  const changed = db.prepare(`UPDATE docx_signature_requests SET revision = ?, widgets_json = ?, recipients_json = ?, responses_json = ?, updated_at = ? WHERE id = ? AND revision = ? AND status = 'draft'`)
    .run(cur.revision + 1, JSON.stringify(nextWidgets), JSON.stringify(nextRecipients), JSON.stringify(nextResponses), nowIso(), cur.id, cur.revision)
  if (Number(changed.changes) !== 1) throw sigError('revision_conflict', '草稿已被其他窗口修改，未覆盖', 409)
  syncFieldsTable(db, cur.id, nextWidgets, nextResponses)
  return getRequestOp(db, cur.id)
}

function validateRecipientsOp({ recipients = [], widgets = [] } = {}) {
  const knownIds = new Set(recipients.map((r) => String(r?.id ?? r?.recipientId ?? '')).filter(Boolean))
  const unknownWidgets = []
  for (const w of widgets) {
    const role = String(w?.role || '').toLowerCase()
    if (role === 'prefill' || role === 'self') continue
    const rid = String(w?.recipientId ?? '')
    if (rid && !knownIds.has(rid)) unknownWidgets.push({ fieldKey: w.key, page: Number(w.pageNumber || 1), recipientId: rid })
  }
  const invitable = filterOutPrefillRecipients(recipients)
  return { ok: unknownWidgets.length === 0, unknownWidgets, invitableCount: invitable.length, prefillRecipientCount: recipients.length - invitable.length, invitable }
}

function validateFieldResponsesOp({ widgets = [], responses = {}, explicitClears = [] } = {}) {
  const clearSet = new Set(explicitClears), errors = [], accepted = {}
  for (const w of widgets) {
    if (!Object.prototype.hasOwnProperty.call(responses, w.key) && !clearSet.has(w.key)) continue
    const res = validateWidgetValue(w, responses[w.key], { explicitClear: clearSet.has(w.key) })
    if (!res.ok) errors.push(res)
    else accepted[w.key] = res.value
  }
  return { ok: errors.length === 0, errors, accepted }
}

function draftPlaceholderOp(db, { id, expectedRevision, widgets, recipients, prefillValues = {}, send = false, ownerId } = {}) {
  const cur = getRequestOp(db, id); assertOwner(cur, ownerId); assertDraftEditable(cur.status)
  const nextWidgets = Array.isArray(widgets) ? widgets : cur.widgets, nextRecipients = Array.isArray(recipients) ? recipients : cur.recipients
  const recCheck = validateRecipientsOp({ recipients: nextRecipients, widgets: nextWidgets })
  if (send && !recCheck.ok) throw sigError('unknown_recipient', '存在未绑定联系人的签署控件，已阻止发送', 400, { unknownWidgets: recCheck.unknownWidgets })
  const nextResponses = { ...cur.responses }
  if (Object.keys(prefillValues).length > 0) {
    const pf = embedPrefilllWidgets(nextWidgets, prefillValues)
    if (!pf.ok) throw sigError('prefill_validation_failed', '预填控件校验失败', 400, { errors: pf.errors })
    for (const pw of pf.widgets) nextResponses[pw.key] = pw.options.response
  }
  const saved = saveDocumentDetailsOp(db, { id: cur.id, expectedRevision, widgets: nextWidgets, recipients: nextRecipients, responses: nextResponses, ownerId })
  if (send) db.prepare("UPDATE docx_signature_requests SET status = 'sent', updated_at = ? WHERE id = ?").run(nowIso(), cur.id)
  return { request: getRequestOp(db, cur.id), recipientsCheck: recCheck, savedRevision: saved.revision }
}

function respondOp(db, { id, recipientId = '', responses = {}, explicitClears = [], cancel = false, policy = {} } = {}) {
  const cur = getRequestOp(db, id)
  if (['completed', 'revoked', 'archived'].includes(cur.status)) throw sigError('draft_frozen', `请求状态为 ${cur.status}，无法继续填写`, 409)
  if (cancel === true) return { request: cur, cancelled: true, sent: false, signed: false }
  const check = validateFieldResponsesOp({ widgets: cur.widgets, responses, explicitClears })
  if (!check.ok) throw sigError('field_validation_failed', check.errors[0].message, 400, { errors: check.errors })
  const nextResponses = { ...cur.responses, ...check.accepted }
  db.prepare('UPDATE docx_signature_requests SET responses_json = ?, revision = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(nextResponses), cur.revision + 1, nowIso(), cur.id)
  syncFieldsTable(db, cur.id, cur.widgets, nextResponses)
  const completion = participantCompletion(cur.recipients, recipientId ? { [recipientId]: { signed: true, completed: true } } : {}, policy)
  return { request: getRequestOp(db, cur.id), accepted: check.accepted, completion }
}

function finalizeOp(db, outDir, { id, fontPath = '', ownerId, policy = {} } = {}) {
  const cur = getRequestOp(db, id); assertOwner(cur, ownerId)
  const fullCheck = handleCheckResponse(cur.widgets, cur.responses)
  if (!fullCheck.ok) throw sigError('field_validation_failed', fullCheck.errors[0].message, 400, { errors: fullCheck.errors })
  const dst = join(outDir, `${cur.id}_signed_r${cur.revision}.pdf`)
  const stampReport = stampPdfWithWidgets({ srcPath: cur.original_pdf_path, dstPath: dst, widgets: cur.widgets, responses: fullCheck.values, fontPath })
  const verify = verifyStampedPdf(dst)
  if (sha256File(cur.original_pdf_path) !== cur.original_sha256) throw sigError('original_corrupted', '原件 PDF 校验和变化', 500)
  db.prepare("UPDATE docx_signature_requests SET status = 'completed', result_path = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(dst, nowIso(), cur.id)
  return { request: getRequestOp(db, cur.id), stampReport, verify, originalIntact: true, completion: participantCompletion(cur.recipients, {}, policy) }
}

export function createSignaturesService({ db, docs }) {
  initWidgetsSchema(db)
  const outDir = join(docs.exportRoot(), '..', 'signature-stamped')
  mkdirSync(outDir, { recursive: true })
  const setStatus = (id, ownerId, status) => {
    const cur = getRequestOp(db, id); assertOwner(cur, ownerId)
    db.prepare('UPDATE docx_signature_requests SET status = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(status, nowIso(), cur.id)
    return getRequestOp(db, cur.id)
  }
  return {
    OPEN_SIGN_WIDGETS, getRequest: (id) => getRequestOp(db, id),
    create: (o) => createReqOp(db, outDir, o), saveDocumentDetails: (o) => saveDocumentDetailsOp(db, o),
    draftPlaceholder: (o) => draftPlaceholderOp(db, o), validateRecipients: validateRecipientsOp,
    validateFieldResponses: validateFieldResponsesOp, respond: (o) => respondOp(db, o), finalize: (o) => finalizeOp(db, outDir, o),
    extend: ({ id, expiresAt, ownerId }) => {
      const cur = getRequestOp(db, id); assertOwner(cur, ownerId)
      if (!String(expiresAt || '').trim()) throw sigError('validation_error', 'expiresAt 必填', 400)
      db.prepare('UPDATE docx_signature_requests SET expires_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(String(expiresAt).trim(), nowIso(), cur.id)
      return getRequestOp(db, cur.id)
    },
    revoke: ({ id, ownerId }) => setStatus(id, ownerId, 'revoked'),
    recreate: ({ id, ownerId }) => { const c = getRequestOp(db, id); assertOwner(c, ownerId); return createReqOp(db, outDir, { documentId: c.document_id, pdfPath: c.original_pdf_path, title: c.title, ownerId: c.owner_id, widgets: c.widgets, recipients: c.recipients, expiresAt: c.expires_at }) },
    archive: ({ id, ownerId }) => setStatus(id, ownerId, 'archived'),
    participantCompletion, copyPlaceholder, computeStampRect,
  }
}

export function mountSignatureWidgetsRoutes(ctx, { db, apiRoute, json, docs }) {
  const svc = createSignaturesService({ db, docs })
  const actorOf = (req, b = {}) => actorHeader(req, b.actorId || b.ownerId || '')
  const wrap = makeErrorWrap(json, 'invalid_request', {
    extraFields: (e) => ({
      ...(e.unknownWidgets ? { unknownWidgets: e.unknownWidgets } : {}),
      ...(e.errors ? { errors: e.errors } : {}),
      ...(e.currentRevision !== undefined ? { currentRevision: e.currentRevision } : {}),
      ...(e.latestRequest !== undefined ? { latestRequest: e.latestRequest } : {}),
      ...(e.fieldId !== undefined ? { fieldId: e.fieldId } : {}),
      ...(e.page !== undefined ? { page: e.page } : {}),
      ...(e.ownerId !== undefined ? { ownerId: e.ownerId } : {}),
    }),
  })
  const post = (p, fn) => apiRoute(p, ['POST'], wrap(async (req) => json({ ok: true, ...(await fn((await req.json()) ?? {}, req)) })))
  post('/signatures/create', (b, req) => ({ request: svc.create({ ...b, ownerId: b.ownerId || actorOf(req, b) || 'local' }) }))
  apiRoute('/signatures/get', ['GET', 'HEAD'], wrap(async (req) => json({ ok: true, request: svc.getRequest(new URL(req.url).searchParams.get('id') || '') })))
  apiRoute('/signatures/original', ['GET', 'HEAD'], wrap(async (req) => {
    const r = svc.getRequest(new URL(req.url).searchParams.get('id') || ''), sha = sha256File(r.original_pdf_path)
    return json({ ok: true, id: r.id, path: r.original_pdf_path, sha256: sha, intact: sha === r.original_sha256 })
  }))
  post('/signatures/draft', (b, req) => ({ request: svc.saveDocumentDetails({ ...b, ownerId: actorOf(req, b) || undefined }) }))
  post('/signatures/recipients', (b, req) => svc.draftPlaceholder({ ...b, ownerId: actorOf(req, b) || undefined }))
  post('/signatures/fields', (b, req) => {
    if (b.action !== 'copy') return { request: svc.saveDocumentDetails({ ...b, ownerId: actorOf(req, b) || undefined }) }
    const cur = svc.getRequest(b.id); assertDraftEditable(cur.status)
    const copied = copyPlaceholder({ mode: b.mode, widgets: cur.widgets, sourceKey: b.sourceKey, totalPages: b.totalPages, fromPage: b.fromPage, toPage: b.toPage, pdfOriginalWH: b.pdfOriginalWH || [] })
    return { request: svc.saveDocumentDetails({ id: cur.id, expectedRevision: b.expectedRevision ?? cur.revision, widgets: copied.widgets, ownerId: actorOf(req, b) || undefined }), copied: copied.copied, targetPages: copied.targetPages }
  })
  post('/signatures/respond', (b) => svc.respond(b))
  post('/signatures/finalize', (b, req) => svc.finalize({ ...b, ownerId: actorOf(req, b) || undefined }))
  post('/signatures/extend', (b, req) => ({ request: svc.extend({ ...b, ownerId: actorOf(req, b) || undefined }) }))
  post('/signatures/revoke', (b, req) => ({ request: svc.revoke({ ...b, ownerId: actorOf(req, b) || undefined }) }))
  post('/signatures/recreate', (b, req) => ({ request: svc.recreate({ ...b, ownerId: actorOf(req, b) || undefined }) }))
  post('/signatures/archive', (b, req) => ({ request: svc.archive({ ...b, ownerId: actorOf(req, b) || undefined }) }))
  return svc
}
