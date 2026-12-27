import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nowIso as sharedNowIso, parseJson } from '../shared/utils.js'
import { sigError, inImmediateTx, normalizeSignerEmail, makeErrorWrap, actorHeader } from './common.js'
import { ensureSignWorkflowSchema, getRequestRow, getRequest, assertWorkflowOwner, addParticipantInner, updateFieldsInner } from './workflow-schema.js'
import {
  createRequestOp, sendRequestOp, revokeRequestOp, submitActionOp, issueOtpOp, verifyOtpOp,
  extendExpiryOp, declineRequestOp, resendDeclineNotificationOp, getParticipantViewOp, reorderParticipantsOp,
} from './workflow-actions.js'
import { finalizeWorkflowOp, retryCertificateOp } from './workflow-finalize.js'

function listRequestsOp(db, { documentId, orgId } = {}) {
  const clauses = [], params = []
  if (documentId) { clauses.push('document_id = ?'); params.push(String(documentId)) }
  if (orgId) { clauses.push('org_id = ?'); params.push(String(orgId)) }
  const rows = db.prepare(`SELECT id FROM sign_requests ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY created_at DESC`).all(...params)
  return { items: rows.map((r) => getRequest(db, r.id)), total: rows.length, identity_basis: 'local_single_user' }
}

function getAuditOp(db, requestId, { actorPrincipal = 'local' } = {}) {
  const reqRow = getRequestRow(db, requestId)
  if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
  assertWorkflowOwner(reqRow, actorPrincipal)
  const events = db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(requestId)
  return {
    ok: true, request_id: requestId, status: reqRow.status, expiry_at: reqRow.expiry_at,
    origin_ip: reqRow.origin_ip || 'unknown', declined_by: reqRow.declined_by, declined_reason: reqRow.declined_reason,
    declined_at: reqRow.declined_at, decline_notify_status: reqRow.decline_notify_status, decline_notify_error: reqRow.decline_notify_error,
    events: events.map((ev) => ({ ...ev, ip: ev.ip || 'unknown', meta: parseJson(ev.meta_json, null) })),
    disclaimer: '本轨迹为本机服务追加事件投影，不声称法定可信时间戳或电子签名法律效力',
  }
}

export function createSignWorkflowService({ db, docs, mailer = null, keychain = null, nowFn = () => Date.now(), trustedProxy = false, artifactDir = null } = {}) {
  ensureSignWorkflowSchema(db)
  const resolvedArtifactDir = artifactDir || (typeof docs?.exportRoot === 'function' ? join(docs.exportRoot(), '..', 'sign-final-artifacts') : join(tmpdir(), 'juscite-sign-final-artifacts'))
  const nowMs = () => Number(nowFn()), nowIso = () => sharedNowIso(nowMs())
  const serverIpOf = (ip) => (trustedProxy && typeof ip === 'string' && ip.trim() ? ip.split(',')[0].trim() : 'unknown')
  const c = { db, docs, mailer, keychain, nowMs, nowIso, serverIpOf, resolvedArtifactDir }
  const submitAction = (id, opts) => submitActionOp(c, id, opts)
  const addParticipant = (requestId, input = {}, actorPrincipal = 'local') => inImmediateTx(db, () => {
    const reqRow = getRequestRow(db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertWorkflowOwner(reqRow, actorPrincipal)
    if (reqRow.status !== 'draft') throw sigError('request_not_editable', `当前状态 ${reqRow.status} 不可新增参与人`, 409)
    return addParticipantInner(db, requestId, input)
  })
  const updateFields = (requestId, fields, actorPrincipal = 'local') => inImmediateTx(db, () => {
    const reqRow = getRequestRow(db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertWorkflowOwner(reqRow, actorPrincipal)
    if (reqRow.status !== 'draft') throw sigError('request_not_editable', `当前状态 ${reqRow.status} 不可修改字段`, 409)
    return { request: getRequest(db, requestId), savedFieldIds: updateFieldsInner(db, requestId, fields) }
  })
  return {
    createRequest: (inData, p) => createRequestOp(c, inData, p), addParticipant, updateFields,
    reorderParticipants: (id, ids, o) => reorderParticipantsOp(c, id, ids, o),
    send: (id, p, rev, o) => sendRequestOp(c, id, p, rev, o), revoke: (id, p, r) => revokeRequestOp(c, id, p, r),
    submitAction, getParticipantView: (id, o) => getParticipantViewOp(c, id, o),
    viewRequest: (id, { participantId, token, sessionToken, ip } = {}) => submitAction(id, { participantId, token, sessionToken, action: 'Viewed', ip }),
    issueOtp: (id, pid, o) => issueOtpOp(c, id, pid, o), verifyOtp: (id, pid, o) => verifyOtpOp(c, id, pid, o),
    extendExpiry: (id, o) => extendExpiryOp(c, id, o), declineRequest: (id, o) => declineRequestOp(c, id, o),
    resendDeclineNotification: (id, o) => resendDeclineNotificationOp(c, id, o),
    finalize: (id, o) => finalizeWorkflowOp(c, id, o), retryCertificate: (id, o) => retryCertificateOp(c, id, o),
    getAudit: (id, o) => getAuditOp(db, id, o), getRequest: (id) => getRequest(db, id),
    listRequests: (o) => listRequestsOp(db, o), normalizeSignerEmail,
    stats: () => ({ sign_requests: Number(db.prepare('SELECT COUNT(*) AS n FROM sign_requests').get().n) }),
  }
}

function mountWorkflowFinalizeAndOtpRoutes(apiRoute, json, wrap, wf, actorOf) {
  const post = (p, fn) => apiRoute(p, ['POST'], wrap(async (req) => json(await fn((await req.json()) ?? {}, req))))
  post('/sign/otp', (b) => wf.issueOtp(b.request_id ?? b.requestId, b.participant_id ?? b.participantId, { token: b.token }))
  post('/sign/verify', (b, req) => wf.verifyOtp(b.request_id ?? b.requestId, b.participant_id ?? b.participantId, { token: b.token, code: b.code ?? b.otp, ip: req.headers.get('x-forwarded-for') || null }))
  apiRoute('/sign/audit', ['GET', 'HEAD'], wrap(async (req) => {
    const q = new URL(req.url).searchParams
    return json(wf.getAudit(q.get('id') || q.get('request_id') || '', { actorPrincipal: actorHeader(req, 'local') }))
  }))
  post('/sign/extend', (b, req) => wf.extendExpiry(b.request_id ?? b.requestId, { actorPrincipal: actorOf(req, b), days: b.days, newExpiryAt: b.new_expiry_at ?? b.newExpiryAt ?? b.expiry_at, reason: b.reason, ip: req.headers.get('x-forwarded-for') || null }))
  post('/sign/decline', (b, req) => wf.declineRequest(b.request_id ?? b.requestId, { participantId: b.participant_id ?? b.participantId, token: b.token, sessionToken: b.session_token ?? b.sessionToken, reason: b.reason, ip: req.headers.get('x-forwarded-for') || null }))
  post('/sign/decline/resend', (b, req) => wf.resendDeclineNotification(b.request_id ?? b.requestId, { actorPrincipal: actorOf(req, b) }))
  const pfxOpts = (b, req) => ({ actorPrincipal: actorOf(req, b), signingProfileId: b.signing_profile_id ?? b.signingProfileId ?? null, pfxBytes: b.pfx_base64 ? Buffer.from(b.pfx_base64, 'base64') : null, passphrase: b.passphrase ?? '', fontPath: b.font_path ?? b.fontPath, logoPath: b.logo_path ?? b.logoPath ?? '', organization: b.organization ?? '' })
  post('/sign/finalize', (b, req) => wf.finalize(b.request_id ?? b.requestId, { ...pfxOpts(b, req), sourcePdfPath: b.source_pdf_path ?? b.sourcePdfPath ?? null, reason: b.reason, signatureLength: b.signature_length ?? b.signatureLength ?? 8192, isQES: b.isQES ?? b.is_qes ?? false }))
  post('/sign/certificate/retry', (b, req) => wf.retryCertificate(b.request_id ?? b.requestId, pfxOpts(b, req)))
}

export function mountSignWorkflowRoutes(ctx, { db, docs, apiRoute, json, mailer = null, keychain = null, nowFn = undefined, trustedProxy = false, artifactDir = null }) {
  const wf = createSignWorkflowService({ db, docs, mailer, keychain, ...(nowFn ? { nowFn } : {}), trustedProxy, artifactDir })
  const actorOf = (req, b = {}) => actorHeader(req, b.actor_principal || b.owner_principal || 'local')
  const wrap = makeErrorWrap(json, 'invalid_request', {
    extraFields: (e) => ({
      ...(e.pendingPriorSigner ? { pendingPriorSigner: e.pendingPriorSigner } : {}),
      ...(e.requireExplicitChoice ? { requireExplicitChoice: true, email_normalized: e.email_normalized, existingParticipantId: e.existingParticipantId } : {}),
      ...(e.currentRevision !== undefined ? { currentRevision: e.currentRevision } : {}),
      ...(e.latestRequest !== undefined ? { latestRequest: e.latestRequest } : {}),
      ...(e.fieldId !== undefined ? { fieldId: e.fieldId } : {}),
      ...(e.page !== undefined ? { page: e.page } : {}),
    }),
  })
  apiRoute('/sign/requests', ['GET', 'HEAD'], wrap(async (req) => {
    const q = new URL(req.url).searchParams
    return json({ ok: true, ...wf.listRequests({ documentId: q.get('document_id') || undefined, orgId: q.get('org_id') || undefined }) })
  }))
  apiRoute('/sign/requests/create', ['POST'], wrap(async (req) => json({ ok: true, ...wf.createRequest((await req.json()) ?? {}, actorHeader(req, 'local')) }, 201)))
  apiRoute('/sign/requests/get', ['GET', 'HEAD'], wrap(async (req) => json({ ok: true, request: wf.getRequest(new URL(req.url).searchParams.get('id') || ''), identity_basis: 'local_single_user' })))
  apiRoute('/sign/participants', ['POST'], wrap(async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, ...wf.addParticipant(b.request_id ?? b.requestId, b, actorOf(req, b)) }, 201) }))
  apiRoute('/sign/fields', ['POST'], wrap(async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, ...wf.updateFields(b.request_id ?? b.requestId, b.fields, actorOf(req, b)) }) }))
  apiRoute('/sign/send', ['POST'], wrap(async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, ...wf.send(b.request_id ?? b.requestId, actorOf(req, b), b.expected_revision ?? b.expectedRevision) }) }))
  apiRoute('/sign/action', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json(wf.submitAction(b.request_id ?? b.requestId, {
      participantId: b.participant_id ?? b.participantId, token: b.token, sessionToken: b.session_token ?? b.sessionToken,
      action: b.action, actorPrincipal: req.headers.get('x-juscite-actor') || b.owner_principal || undefined,
      ip: req.headers.get('x-forwarded-for') || null, meta: b.meta, requestRevision: b.requestRevision ?? b.request_revision,
      expectedRevision: b.expectedRevision ?? b.expected_revision, baseArtifactId: b.baseArtifactId ?? b.base_artifact_id, values: b.values,
    }))
  }))
  apiRoute('/sign/view', ['GET', 'HEAD'], wrap(async (req) => {
    const q = new URL(req.url).searchParams
    return json(wf.getParticipantView(q.get('id') || q.get('request_id') || '', { participantId: q.get('participant_id') || q.get('participantId') || undefined, token: q.get('token') || req.headers.get('x-sign-token') || undefined, sessionToken: q.get('session_token') || req.headers.get('x-sign-session') || undefined }))
  }))
  apiRoute('/sign/participants/reorder', ['POST'], wrap(async (req) => { const b = (await req.json()) ?? {}; return json(wf.reorderParticipants(b.request_id ?? b.requestId, b.ordered_ids ?? b.orderedIds ?? [], { actorPrincipal: actorOf(req, b), expectedRevision: b.expected_revision ?? b.expectedRevision })) }))
  apiRoute('/sign/revoke', ['POST'], wrap(async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, ...wf.revoke(b.request_id ?? b.requestId, actorOf(req, b), b.reason) }) }))
  mountWorkflowFinalizeAndOtpRoutes(apiRoute, json, wrap, wf, actorOf)
  return wf
}
