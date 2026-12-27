import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { nowIso, parseJsonObject } from '../shared/utils.js'
import { signingError, sha256File } from './py-runner.js'

export function createAuditLogger(db) {
  return (requestId, action, actorId = '', actorRole = 'owner', detail = {}) => {
    const id = `aud_${randomUUID().slice(0, 12)}`
    db.prepare(`INSERT INTO signing_audit_log (id, request_id, action, actor_id, actor_role, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, String(requestId), String(action), String(actorId), String(actorRole), JSON.stringify(detail), nowIso())
    return id
  }
}

export function assertStrictOwner(req, actorId) {
  const actor = String(actorId || '').trim()
  if (!actor || actor !== String(req.owner_id)) {
    throw signingError('forbidden_not_owner', '仅请求 owner 可执行此生命周期操作', 403, { ownerId: req.owner_id, actorId: actor || null })
  }
}

export const listAuditOp = (db, requestId) =>
  db.prepare('SELECT * FROM signing_audit_log WHERE request_id = ? ORDER BY created_at ASC').all(String(requestId || ''))
    .map((r) => ({ id: r.id, requestId: r.request_id, action: r.action, actorId: r.actor_id, actorRole: r.actor_role, detail: parseJsonObject(r.detail_json), createdAt: r.created_at }))

export const listArtifactsOp = (db, requestId) =>
  db.prepare('SELECT * FROM signing_artifacts WHERE request_id = ? ORDER BY created_at ASC').all(String(requestId || ''))
    .map((r) => ({ id: r.id, requestId: r.request_id, documentId: r.document_id, kind: r.kind, filePath: r.file_path, sha256: r.sha256, preserved: Boolean(r.preserved), meta: parseJsonObject(r.meta_json), createdAt: r.created_at }))

export function createLifecycleOps(db, sigSvc, logAudit) {
  const createShareLink = ({ requestId, ownerId, expiresAt = '' } = {}) => {
    const req = sigSvc.getRequest(requestId)
    assertStrictOwner(req, ownerId)
    const token = `lnk_${randomUUID().replace(/-/g, '')}`, exp = String(expiresAt || req.expires_at || '')
    db.prepare('INSERT INTO signing_links (token, request_id, active, expires_at, revoked_at, created_at) VALUES (?, ?, 1, ?, ?, ?)').run(token, req.id, exp, '', nowIso())
    return { ok: true, token, requestId: req.id, active: true, expiresAt: exp }
  }
  const checkShareLink = ({ token, nowIso: nowStr = '' } = {}) => {
    const row = db.prepare('SELECT * FROM signing_links WHERE token = ?').get(String(token || ''))
    if (!row) throw signingError('link_not_found', '签署链接不存在', 404)
    const req = sigSvc.getRequest(row.request_id)
    if (!row.active || req.status === 'revoked') return { ok: false, valid: false, reason: 'revoked', requestId: req.id, status: req.status }
    const exp = req.expires_at || row.expires_at, nowMs = nowStr ? Date.parse(nowStr) : Date.now()
    if (exp && Number.isFinite(Date.parse(exp)) && Date.parse(exp) < nowMs) return { ok: false, valid: false, reason: 'expired', requestId: req.id, expiresAt: exp, status: req.status }
    return { ok: true, valid: true, requestId: req.id, expiresAt: exp, status: req.status }
  }
  const extendExpiry = ({ id, expiresAt, ownerId } = {}) => {
    const cur = sigSvc.getRequest(id); assertStrictOwner(cur, ownerId)
    const updated = sigSvc.extend({ id, expiresAt, ownerId })
    db.prepare('UPDATE signing_links SET expires_at = ? WHERE request_id = ?').run(String(expiresAt).trim(), cur.id)
    logAudit(cur.id, 'owner_extended', ownerId, 'owner', { expiresAt })
    return { ok: true, request: updated }
  }
  const revokeLink = ({ id, ownerId, reason = '' } = {}) => {
    const cur = sigSvc.getRequest(id); assertStrictOwner(cur, ownerId)
    const updated = sigSvc.revoke({ id, ownerId })
    db.prepare('UPDATE signing_links SET active = 0, revoked_at = ? WHERE request_id = ?').run(nowIso(), cur.id)
    logAudit(cur.id, 'owner_revoked', ownerId, 'owner', { reason })
    return { ok: true, request: updated, linksRevoked: true }
  }
  const declineRequest = ({ id, recipientId = '', reason = '' } = {}) => {
    const cur = sigSvc.getRequest(id)
    if (['completed', 'revoked', 'archived'].includes(cur.status)) throw signingError('draft_frozen', `请求状态为 ${cur.status}，无法拒签`, 409)
    db.prepare("UPDATE docx_signature_requests SET status = 'declined', revision = revision + 1, updated_at = ? WHERE id = ?").run(nowIso(), cur.id)
    logAudit(cur.id, 'recipient_declined', recipientId || 'recipient', 'recipient', { reason })
    return { ok: true, request: sigSvc.getRequest(cur.id) }
  }
  const recreateDocument = ({ id, ownerId } = {}) => {
    const cur = sigSvc.getRequest(id); assertStrictOwner(cur, ownerId)
    const preserved = []
    if (cur.result_path && existsSync(cur.result_path)) {
      const sha = sha256File(cur.result_path), aid = `art_hist_${randomUUID().slice(0, 10)}`
      db.prepare(`INSERT INTO signing_artifacts (id, request_id, document_id, kind, file_path, sha256, preserved, meta_json, created_at) VALUES (?, ?, ?, 'historical_signed', ?, ?, 1, ?, ?)`)
        .run(aid, cur.id, cur.document_id, cur.result_path, sha, JSON.stringify({ previousStatus: cur.status }), nowIso())
      preserved.push({ id: aid, filePath: cur.result_path, sha256: sha })
    }
    const existingArts = db.prepare('SELECT * FROM signing_artifacts WHERE request_id = ?').all(cur.id)
    for (const a of existingArts) db.prepare('UPDATE signing_artifacts SET preserved = 1 WHERE id = ?').run(a.id)
    const recreated = sigSvc.recreate({ id, ownerId })
    logAudit(cur.id, 'owner_recreated', ownerId, 'owner', { newRequestId: recreated.id, preservedCount: existingArts.length + preserved.length })
    return { ok: true, previousRequestId: cur.id, newRequest: recreated, signaturesCleared: Object.keys(recreated.responses || {}).length === 0 && !recreated.result_path, preservedArtifacts: listArtifactsOp(db, cur.id) }
  }
  return { createShareLink, checkShareLink, extendExpiry, revokeLink, declineRequest, recreateDocument }
}

export function createDocMetaOps(db, sigSvc, logAudit) {
  const renameDocument = ({ id, title, ownerId } = {}) => {
    const cur = sigSvc.getRequest(id); assertStrictOwner(cur, ownerId)
    const nextTitle = String(title || '').trim()
    if (!nextTitle) throw signingError('validation_error', '新标题不能为空', 400)
    const metaBefore = db.prepare('SELECT * FROM signing_doc_meta WHERE document_id = ?').get(cur.document_id)
    const lockedSha = metaBefore?.locked_signed_sha256 || (cur.result_path && existsSync(cur.result_path) ? sha256File(cur.result_path) : '')
    const now = nowIso()
    db.prepare('UPDATE docx_signature_requests SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, now, cur.id)
    db.prepare(`INSERT INTO signing_doc_meta (document_id, title, archived, locked_signed_sha256, locked_signed_request_id, updated_at) VALUES (?, ?, 0, ?, ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at`).run(cur.document_id, nextTitle, lockedSha, metaBefore?.locked_signed_request_id || cur.id, now)
    logAudit(cur.id, 'owner_renamed', ownerId, 'owner', { oldTitle: cur.title, newTitle: nextTitle, lockedSignedSha256: lockedSha })
    return { ok: true, request: sigSvc.getRequest(cur.id), lockedSignedSha256: lockedSha, forgedSignature: false, signedFactUnchanged: true }
  }
  const archiveDocument = ({ id, ownerId } = {}) => {
    const cur = sigSvc.getRequest(id); assertStrictOwner(cur, ownerId)
    const updated = sigSvc.archive({ id, ownerId })
    db.prepare(`INSERT INTO signing_doc_meta (document_id, title, archived, locked_signed_sha256, locked_signed_request_id, updated_at) VALUES (?, ?, 1, '', ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET archived = 1, updated_at = excluded.updated_at`).run(cur.document_id, cur.title, cur.id, nowIso())
    logAudit(cur.id, 'owner_archived', ownerId, 'owner', {})
    return { ok: true, request: updated }
  }
  return { renameDocument, archiveDocument }
}
