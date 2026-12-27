import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { DOCX_READONLY_HINT } from '../shared/constants.js'
import { nowIso, parseJson, parseJsonArray, parseJsonObject } from '../shared/utils.js'
import { addWidgetSelfsignOptions, handleCheckResponse, validateSignatureImageData } from '../client/upstream/esign-canvas/pdf-widgets.js'
import { signingError, sha256File, runPythonJson, PY_FILL_SIG_FIELDS } from './py-runner.js'
import { PY_SAVE_ANNOTATIONS } from './py-annotations.js'

export function initSigningSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pdf_annotations (
      document_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1,
      annotations_json TEXT NOT NULL DEFAULT '[]', form_values_json TEXT NOT NULL DEFAULT '{}',
      skipped_json TEXT NOT NULL DEFAULT '[]', source_path TEXT NOT NULL DEFAULT '',
      source_sha256 TEXT NOT NULL DEFAULT '', derived_path TEXT NOT NULL DEFAULT '',
      derived_sha256 TEXT NOT NULL DEFAULT '', page_count INTEGER NOT NULL DEFAULT 0,
      encrypted INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT 'local', updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pdf_annotation_ops (
      document_id TEXT NOT NULL, op_id TEXT NOT NULL, revision INTEGER NOT NULL,
      result_json TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (document_id, op_id)
    );
    CREATE TABLE IF NOT EXISTS signing_audit_log (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL, action TEXT NOT NULL,
      actor_id TEXT NOT NULL DEFAULT '', actor_role TEXT NOT NULL DEFAULT 'owner',
      detail_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_links (
      token TEXT PRIMARY KEY, request_id TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT NOT NULL DEFAULT '', revoked_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_artifacts (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL, document_id TEXT NOT NULL, kind TEXT NOT NULL,
      file_path TEXT NOT NULL, sha256 TEXT NOT NULL, preserved INTEGER NOT NULL DEFAULT 1,
      meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signing_doc_meta (
      document_id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0,
      locked_signed_sha256 TEXT NOT NULL DEFAULT '', locked_signed_request_id TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
    );`)
}

export function getAnnotationsOp(db, documentId) {
  const row = db.prepare('SELECT * FROM pdf_annotations WHERE document_id = ?').get(String(documentId || ''))
  if (!row) return null
  return {
    documentId: row.document_id, revision: Number(row.revision),
    annotations: parseJsonArray(row.annotations_json), formValues: parseJsonObject(row.form_values_json),
    skipped: parseJsonArray(row.skipped_json), sourcePath: row.source_path, sourceSha256: row.source_sha256,
    derivedPath: row.derived_path, derivedSha256: row.derived_sha256, pageCount: Number(row.page_count),
    encrypted: Boolean(row.encrypted), updatedBy: row.updated_by, updatedAt: row.updated_at,
  }
}

function persistSavedAnnotations(db, docId, nextRev, pyRes, namedSkipped, sourceFile, origSha, derivedPath, derivedSha, actorId, opId) {
  const now = nowIso()
  db.prepare(`INSERT INTO pdf_annotations (document_id, revision, annotations_json, form_values_json, skipped_json, source_path, source_sha256, derived_path, derived_sha256, page_count, encrypted, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(document_id) DO UPDATE SET revision = excluded.revision, annotations_json = excluded.annotations_json, form_values_json = excluded.form_values_json,
      skipped_json = excluded.skipped_json, source_path = excluded.source_path, source_sha256 = excluded.source_sha256, derived_path = excluded.derived_path,
      derived_sha256 = excluded.derived_sha256, page_count = excluded.page_count, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(
    docId, nextRev, JSON.stringify(pyRes.appliedAnnotations || []), JSON.stringify(pyRes.storedFormValues || {}),
    JSON.stringify(namedSkipped), sourceFile, origSha, derivedPath, derivedSha, Number(pyRes.pageCount || 0), String(actorId || 'local'), now,
  )
  const result = {
    ok: true, documentId: docId, revision: nextRev, pageCount: Number(pyRes.pageCount || 0), annotCount: Number(pyRes.annotCount || 0),
    annotations: pyRes.appliedAnnotations || [], formValues: pyRes.storedFormValues || {}, readBackForms: pyRes.readBackForms || {},
    skipped: namedSkipped, sourcePath: sourceFile, sourceSha256: origSha, sourceUnchanged: true, derivedPath, derivedSha256: derivedSha,
    encrypted: false, idempotentReplay: false,
  }
  if (opId) db.prepare('INSERT INTO pdf_annotation_ops (document_id, op_id, revision, result_json, created_at) VALUES (?, ?, ?, ?, ?)').run(docId, String(opId), nextRev, JSON.stringify(result), now)
  return result
}

export function saveAnnotationsOp(db, outDir, opts = {}) {
  const { documentId, fileName = '', srcPath = '', expectedRevision, annotations = [], formValues = {}, skipped = [], opId = '', insertBlankPage = false, simulateInsertFailure = false, actorId = 'local' } = opts
  const docId = String(documentId || '').trim()
  if (!docId) throw signingError('validation_error', 'documentId 必填', 400)
  const ext = extname(fileName || srcPath || '').toLowerCase()
  if (ext === '.docx' || ext === '.doc') throw signingError('viewer_readonly_docx', DOCX_READONLY_HINT, 400, { mode: 'readonly', hint: DOCX_READONLY_HINT })
  if (opId) {
    const prev = db.prepare('SELECT result_json FROM pdf_annotation_ops WHERE document_id = ? AND op_id = ?').get(docId, String(opId))
    if (prev) return { ...parseJson(prev.result_json, {}), idempotentReplay: true }
  }
  const existing = getAnnotationsOp(db, docId), currentRev = existing ? existing.revision : 0
  if (expectedRevision !== undefined && Number(expectedRevision) !== currentRev) {
    throw signingError('revision_conflict', `PDF 已被外部修改：当前 r${currentRev}，提交基线 r${expectedRevision}`, 409, { currentRevision: currentRev, expectedRevision: Number(expectedRevision) })
  }
  const sourceFile = String(srcPath || existing?.sourcePath || '').trim()
  if (!sourceFile || !existsSync(sourceFile)) throw signingError('pdf_missing', '找不到源 PDF 文件', 400)
  const origSha = sha256File(sourceFile), nextRev = currentRev + 1, derivedPath = join(outDir, `${docId}_annot_r${nextRev}.pdf`)
  const pyRes = runPythonJson(PY_SAVE_ANNOTATIONS, [sourceFile, derivedPath, JSON.stringify({ annotations, formValues, insertBlankPage, simulateInsertFailure })])
  if (!pyRes?.ok) throw signingError(pyRes?.code || 'pdf_save_failed', pyRes?.error || 'PDF 保存失败', pyRes?.code === 'pdf_encrypted' ? 422 : 400)
  if (sha256File(sourceFile) !== origSha) throw signingError('original_corrupted', '源 PDF 字节发生意外改变', 500)
  const namedSkipped = (Array.isArray(skipped) ? skipped : []).map((s) => (typeof s === 'string' ? { field: s, reason: '未应用文本编辑' } : s))
  return persistSavedAnnotations(db, docId, nextRev, pyRes, namedSkipped, sourceFile, origSha, derivedPath, sha256File(derivedPath), actorId, opId)
}

export function fillPdfSignatureFieldsOp(outDir, { documentId, pdfPath, fields = {}, sigImages = {}, fontPath = '' } = {}) {
  const src = String(pdfPath || '').trim()
  if (!src || !existsSync(src)) throw signingError('pdf_missing', '找不到待签模板 PDF', 400)
  const origSha = sha256File(src), dst = join(outDir, `${String(documentId || 'sigfill')}_filled_${randomUUID().slice(0, 8)}.pdf`)
  const pyRes = runPythonJson(PY_FILL_SIG_FIELDS, [src, dst, JSON.stringify({ fields, sigImages, fontPath })])
  if (!pyRes?.ok) {
    const code = pyRes?.code || 'fill_failed'
    throw signingError(code, pyRes?.error || '签名域嵌入失败', code === 'pdf_encrypted' ? 422 : 400, { missingFields: pyRes?.missingFields })
  }
  if (sha256File(src) !== origSha) throw signingError('original_corrupted', '原 PDF 字节意外变更', 500)
  return {
    ok: true, documentId: String(documentId || ''), sourcePath: src, sourceSha256: origSha, originalIntact: true,
    derivedPath: dst, derivedSha256: sha256File(dst), placements: pyRes.placements || [], sigFieldCount: Number(pyRes.sigFieldCount || 0),
    textFieldsAfter: pyRes.textFieldsAfter || {}, identityVerified: false, p12Verified: false,
    statusLabel: pyRes.statusLabel || '视觉签名嵌入（未进行 P12/身份验证）',
  }
}

function validateSelfSign(db, logAudit, req, ownerId, responses) {
  const markFail = (reason, detail) => {
    db.prepare("UPDATE docx_signature_requests SET status = 'failed', updated_at = ? WHERE id = ?").run(nowIso(), req.id)
    logAudit(req.id, 'self_sign_failed', ownerId, 'owner', { reason, ...detail })
  }
  const check = handleCheckResponse(req.widgets, responses)
  if (!check.ok) {
    markFail('field_validation_failed', { errors: check.errors })
    throw signingError('field_validation_failed', check.errors[0].message, 400, { requestId: req.id, status: 'failed', errors: check.errors })
  }
  for (const w of req.widgets) {
    if (!['signature', 'stamp', 'initials', 'image', 'draw'].includes(String(w.type).toLowerCase())) continue
    const val = check.values[w.key]
    if (!val) continue
    const imgCheck = validateSignatureImageData(val)
    if (!imgCheck.ok) {
      markFail('invalid_signature_image', { fieldKey: w.key })
      throw signingError('invalid_signature_image', imgCheck.message || '签名图像非法', 400, { requestId: req.id, status: 'failed', fieldKey: w.key })
    }
  }
  return check.values
}

export function selfSignOp(db, sigSvc, logAudit, { documentId, pdfPath, title = '', ownerId = 'local', widgets = [], responses = {}, fontPath = '' } = {}) {
  const src = String(pdfPath || '').trim()
  if (!src || !existsSync(src)) throw signingError('pdf_missing', '找不到待自签 PDF', 400)
  if (fontPath && !existsSync(fontPath)) throw signingError('font_missing', `指定字体缺失：${fontPath}`, 400)
  const req = sigSvc.create({
    documentId: documentId || `self_${randomUUID().slice(0, 8)}`, pdfPath: src, title: title || '自签文件',
    ownerId, widgets: widgets.map((w) => addWidgetSelfsignOptions(w.type, { ...w, role: 'self' })), recipients: [],
  })
  const values = validateSelfSign(db, logAudit, req, ownerId, responses)
  try {
    sigSvc.respond({ id: req.id, responses: values })
    const finalized = sigSvc.finalize({ id: req.id, fontPath, ownerId })
    const signedSha = sha256File(finalized.request.result_path), artifactId = `art_${randomUUID().slice(0, 12)}`, now = nowIso()
    db.prepare(`INSERT INTO signing_artifacts (id, request_id, document_id, kind, file_path, sha256, preserved, meta_json, created_at) VALUES (?, ?, ?, 'self_signed', ?, ?, 1, ?, ?)`)
      .run(artifactId, req.id, req.document_id, finalized.request.result_path, signedSha, JSON.stringify({ title: req.title }), now)
    db.prepare(`INSERT INTO signing_doc_meta (document_id, title, archived, locked_signed_sha256, locked_signed_request_id, updated_at) VALUES (?, ?, 0, ?, ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET locked_signed_sha256 = excluded.locked_signed_sha256, locked_signed_request_id = excluded.locked_signed_request_id, updated_at = excluded.updated_at`)
      .run(req.document_id, req.title, signedSha, req.id, now)
    logAudit(req.id, 'self_signed', ownerId, 'owner', { artifactId, signedSha })
    return {
      ok: true, request: finalized.request, status: 'completed', otherRecipientsRequired: false, artifactId,
      signedPath: finalized.request.result_path, signedSha256: signedSha, originalIntact: finalized.originalIntact,
      verify: finalized.verify, stampReport: finalized.stampReport, identityVerified: false, p12Verified: false,
    }
  } catch (err) {
    db.prepare("UPDATE docx_signature_requests SET status = 'failed', updated_at = ? WHERE id = ?").run(nowIso(), req.id)
    logAudit(req.id, 'self_sign_failed', ownerId, 'owner', { reason: err?.code || err?.message })
    throw err
  }
}
