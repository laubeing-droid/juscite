import { randomUUID, randomBytes, randomInt } from 'node:crypto'
import { findPlaceholderIndex, findPendingPriorSigner } from '../upstream/esign-prep/workflow-utils.js'
import { nowIso, parseJson, parseJsonArray } from '../shared/utils.js'
import { sigError, hashToken, safeEqualHex, inImmediateTx } from './common.js'
import {
  OTP_EXPIRY_MS, OTP_COOLDOWN_MS, OTP_MAX_ATTEMPTS, SESSION_TTL_MS, hashOtp,
  stripParticipant, getRequestRow, getRequest, verifyDocAndRevision, assertWorkflowOwner,
  addParticipantInner, updateFieldsInner, assertSessionIfRequired,
} from './workflow-schema.js'

export function createRequestOp(c, input = {}, serverPrincipal = 'local') {
  const { docId, revision } = verifyDocAndRevision(c.db, c.docs, input.document_id ?? input.documentId, input.revision)
  const artifactId = String(input.source_artifact_id ?? input.sourceArtifactId ?? '').trim()
  if (!artifactId) throw sigError('source_artifact_required', 'source_artifact_id（固定 revision PDF 快照引用）必填', 400)
  const owner = String(serverPrincipal || 'local').trim() || 'local'
  if (input.owner_principal && String(input.owner_principal) !== owner) throw sigError('owner_spoof_rejected', 'owner_principal 由服务端确定，拒绝客户端伪造', 403)
  const id = `sreq_${randomUUID().slice(0, 12)}`, now = nowIso()
  const allowedActions = Array.isArray(input.allowed_actions) && input.allowed_actions.length > 0 ? input.allowed_actions.map(String) : ['Signed']
  const orgId = String(input.org_id ?? input.orgId ?? 'local').trim() || 'local', issuedTokens = {}
  inImmediateTx(c.db, () => {
    c.db.prepare(`INSERT INTO sign_requests (id, document_id, revision, source_artifact_id, title, status, send_in_order, strict_order, expiry_at, owner_principal, org_id, row_revision, allowed_actions_json, identity_basis, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, 1, ?, 'local_single_user', ?, ?)`).run(
      id, docId, revision, artifactId, String(input.title ?? '').trim() || `签署请求 ${docId}`,
      input.send_in_order || input.sendInOrder ? 1 : 0, input.strict_order || input.strictOrder ? 1 : 0,
      input.expiry_at ?? input.expiryAt ?? null, owner, orgId, JSON.stringify(allowedActions), now, now,
    )
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, NULL, ?, ?)')
      .run(id, 'created', JSON.stringify({ document_id: docId, revision, owner }), now)
    if (Array.isArray(input.participants)) {
      for (const p of input.participants) { const added = addParticipantInner(c.db, id, p, now); if (added.token) issuedTokens[added.participant.id] = added.token }
    }
    if (Array.isArray(input.fields)) updateFieldsInner(c.db, id, input.fields, now)
  })
  return { request: getRequest(c.db, id), tokens: issuedTokens }
}

export function sendRequestOp(c, requestId, actorPrincipal = 'local', expectedRevision, opts = {}) {
  return inImmediateTx(c.db, () => {
    const reqRow = getRequestRow(c.db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertWorkflowOwner(reqRow, actorPrincipal)
    if (reqRow.status !== 'draft') throw sigError('request_already_sent', `请求已处于 ${reqRow.status} 状态`, 409)
    if (expectedRevision !== undefined && Number(reqRow.row_revision) !== Number(expectedRevision)) throw sigError('revision_conflict', '签署请求版本冲突', 409, { currentRevision: reqRow.row_revision })
    if (Number(c.db.prepare('SELECT COUNT(*) AS n FROM sign_participants WHERE request_id = ?').get(requestId).n) === 0) throw sigError('participants_required', '发送前至少需要一名参与人', 400)
    const nowMsVal = c.nowMs(), now = nowIso(nowMsVal)
    const daysRaw = opts?.timeToCompleteDays ?? opts?.time_to_complete_days ?? reqRow.time_to_complete_days
    const days = daysRaw !== undefined && daysRaw !== null && Number(daysRaw) > 0 ? Math.floor(Number(daysRaw)) : null
    const expiryAt = opts?.expiryAt ?? opts?.expiry_at ?? reqRow.expiry_at ?? (days ? nowIso(nowMsVal + days * 86_400_000) : null)
    const originIp = reqRow.origin_ip || (opts?.ip ? c.serverIpOf(opts.ip) : null)
    c.db.prepare("UPDATE sign_requests SET status = 'sent', sent_at = ?, expiry_at = ?, time_to_complete_days = ?, origin_ip = ?, row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(now, expiryAt, days, originIp, now, requestId)
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)')
      .run(requestId, 'sent', originIp || 'unknown', JSON.stringify({ strict_order: Boolean(reqRow.strict_order), send_in_order: Boolean(reqRow.send_in_order), expiry_at: expiryAt, time_to_complete_days: days }), now)
    return { request: getRequest(c.db, requestId) }
  })
}

export function revokeRequestOp(c, requestId, actorPrincipal = 'local', reason = '') {
  return inImmediateTx(c.db, () => {
    const reqRow = getRequestRow(c.db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertWorkflowOwner(reqRow, actorPrincipal)
    if (reqRow.status === 'completed') throw sigError('request_already_completed', '已完成的签署请求不可撤销', 409)
    if (reqRow.status === 'revoked') return { request: getRequest(c.db, requestId), alreadyRevoked: true }
    const now = c.nowIso()
    c.db.prepare("UPDATE sign_requests SET status = 'revoked', row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(now, requestId)
    c.db.prepare('UPDATE sign_participants SET otp_hash = NULL, otp_expires_at = NULL, otp_consumed_at = ?, session_hash = NULL, session_expires_at = NULL, updated_at = ? WHERE request_id = ?').run(now, now, requestId)
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, NULL, ?, ?)').run(requestId, 'revoked', JSON.stringify({ reason: String(reason || '') }), now)
    return { request: getRequest(c.db, requestId) }
  })
}

function validateAndApplyFieldValues(c, requestId, pRow, values) {
  const valueMap = Array.isArray(values) ? Object.fromEntries(values.map((v) => [String(v.fieldId ?? v.id ?? ''), v.value])) : (typeof values === 'object' ? values : {})
  const ownFields = c.db.prepare('SELECT * FROM sign_fields WHERE request_id = ?').all(requestId).filter((f) => f.participant_id === pRow.id)
  const ownIds = new Set(ownFields.map((f) => f.id))
  for (const fid of Object.keys(valueMap)) if (!ownIds.has(fid)) throw sigError('field_forbidden', `禁止修改他人或不存在的字段：${fid}`, 403, { fieldId: fid })
  for (const f of ownFields) {
    const v = valueMap[f.id]
    if ((f.type === 'signature' || f.required !== 0) && (v === undefined || v === null || String(v).trim() === '')) {
      throw sigError('required_field_missing', `第 ${f.page} 页必填字段 ${f.id} 尚未填写`, 400, { fieldId: f.id, page: Number(f.page) })
    }
  }
  const nowField = c.nowIso()
  for (const [fid, val] of Object.entries(valueMap)) {
    c.db.prepare("UPDATE sign_fields SET value_json = ?, state = 'filled', updated_at = ? WHERE id = ? AND request_id = ? AND participant_id = ?").run(JSON.stringify(val), nowField, fid, requestId, pRow.id)
  }
}

function checkStrictOrderGate(db, requestId, pRow, allowedActions) {
  const allP = db.prepare('SELECT * FROM sign_participants WHERE request_id = ? ORDER BY sequence ASC, created_at ASC').all(requestId)
  const placeholders = allP.map((p) => ({ signerObjId: p.id, Role: p.role }))
  const idx = findPlaceholderIndex(placeholders, pRow.id)
  if (idx <= 0) return
  const auditTrail = db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(requestId).map((ev) => ({ UserPtr: { objectId: ev.participant_id }, Activity: ev.action }))
  const pendingPrior = findPendingPriorSigner(placeholders, idx, auditTrail, allowedActions)
  if (pendingPrior) throw sigError('OPERATION_FORBIDDEN', `按序签署门拒绝：请等待前序参与人 ${pendingPrior} 完成签署`, 409, { pendingPriorSigner: pendingPrior })
}

function verifyActiveParticipant(c, requestId, { participantId, token, sessionToken, actorPrincipal }) {
  const reqRow = getRequestRow(c.db, requestId)
  if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
  if (reqRow.status === 'revoked') throw sigError('request_revoked', '签署请求已撤销，拒绝任何签署动作', 409)
  if (reqRow.status === 'declined') throw sigError('request_declined', '签署请求已被拒签终止，不可继续签署', 409)
  if (reqRow.status === 'expired' || (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= c.nowMs())) throw sigError('request_expired', '签署请求已过期', 409)
  if (reqRow.status === 'draft') throw sigError('request_not_sent', '签署请求尚未发送', 409)
  if (actorPrincipal && actorPrincipal !== reqRow.owner_principal && !token) throw sigError('owner_forbidden', '伪造 owner 身份或缺少参与人令牌，拒绝提交', 403)
  const pRow = c.db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
  if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) throw sigError('participant_unauthorized', pRow ? '参与人令牌无效' : '参与人不存在或不属于本签署请求', 403)
  assertSessionIfRequired(pRow, sessionToken, c.nowMs)
  return { reqRow, pRow }
}

export function submitActionOp(c, requestId, opts = {}) {
  const { action = 'Signed', ip, meta, requestRevision, expectedRevision, values } = opts
  return inImmediateTx(c.db, () => {
    const { reqRow, pRow } = verifyActiveParticipant(c, requestId, opts)
    const normAction = String(action ?? 'Signed').trim()
    const allowedActions = parseJsonArray(reqRow.allowed_actions_json)
    const actionsList = allowedActions.length ? allowedActions : ['Signed']
    const lowerAllowed = actionsList.map((a) => String(a).toLowerCase())
    const nextState = normAction.toLowerCase() === 'approved' ? 'approved' : normAction.toLowerCase() === 'declined' ? 'declined' : normAction.toLowerCase() === 'viewed' ? 'viewed' : 'signed'
    const safeIp = c.serverIpOf(ip), now = c.nowIso()
    if (nextState === 'viewed' && (pRow.state === 'signed' || pRow.state === 'approved')) {
      c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(requestId, pRow.id, 'Viewed', safeIp, JSON.stringify({ actor_participant_id: pRow.id, preserved_state: pRow.state }), now)
      if (!reqRow.origin_ip) c.db.prepare('UPDATE sign_requests SET origin_ip = ?, updated_at = ? WHERE id = ?').run(safeIp, now, requestId)
      return { ok: true, duplicate: false, state: pRow.state, request: getRequest(c.db, requestId) }
    }
    if ((pRow.state === nextState && (nextState === 'signed' || nextState === 'approved')) || reqRow.status === 'completed') return { ok: true, duplicate: true, state: pRow.state, request: getRequest(c.db, requestId) }
    const wantedRev = requestRevision ?? expectedRevision
    if (wantedRev !== undefined && wantedRev !== null && Number(reqRow.row_revision) !== Number(wantedRev)) {
      throw sigError('revision_conflict', `签署请求版本冲突（提交 r${wantedRev}，当前 r${reqRow.row_revision}），请基于最新结果合并重试`, 409, { currentRevision: Number(reqRow.row_revision), latestRequest: getRequest(c.db, requestId) })
    }
    if (values !== undefined && values !== null && (nextState === 'signed' || nextState === 'approved')) validateAndApplyFieldValues(c, requestId, pRow, values)
    if (Number(reqRow.strict_order) === 1 && (nextState === 'signed' || nextState === 'approved')) checkStrictOrderGate(c.db, requestId, pRow, actionsList)
    const safeMeta = { ...(meta && typeof meta === 'object' ? { note: meta.note ? String(meta.note) : undefined } : {}), actor_participant_id: pRow.id, actor_email: pRow.email_normalized, source_artifact_id: reqRow.source_artifact_id, source_revision: reqRow.revision }
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(requestId, pRow.id, normAction, safeIp, JSON.stringify(safeMeta), now)
    if (!reqRow.origin_ip) c.db.prepare('UPDATE sign_requests SET origin_ip = ?, updated_at = ? WHERE id = ?').run(safeIp, now, requestId)
    c.db.prepare('UPDATE sign_participants SET state = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(nextState, now, pRow.id)
    const requiredSigners = c.db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId).filter((p) => Number(p.required) === 1 && p.role !== 'viewer' && p.role !== 'prefill')
    const completedDistinct = new Set(requiredSigners.filter((p) => lowerAllowed.includes(p.state.toLowerCase())).map((p) => p.id))
    if (nextState === 'declined') c.db.prepare("UPDATE sign_requests SET status = 'declined', declined_by = ?, declined_at = ?, row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(pRow.id, now, now, requestId)
    else if (requiredSigners.length > 0 && completedDistinct.size === requiredSigners.length) c.db.prepare("UPDATE sign_requests SET status = 'completed', row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(now, requestId)
    else if (nextState === 'signed' || nextState === 'approved') c.db.prepare('UPDATE sign_requests SET row_revision = row_revision + 1, updated_at = ? WHERE id = ?').run(now, requestId)
    return { ok: true, duplicate: false, state: nextState, completedCount: completedDistinct.size, requiredCount: requiredSigners.length, request: getRequest(c.db, requestId) }
  })
}

export async function issueOtpOp(c, requestId, participantId, { token, sendMail } = {}) {
  const reqRow = getRequestRow(c.db, requestId)
  if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
  if (['revoked', 'declined', 'completed', 'expired'].includes(reqRow.status)) throw sigError(`request_${reqRow.status}`, `当前请求状态 ${reqRow.status} 不可发放 OTP`, 409)
  if (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= c.nowMs()) throw sigError('request_expired', '签署请求已过期，不可发放 OTP', 409)
  const pRow = c.db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
  if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) throw sigError('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
  const curMs = c.nowMs()
  if (pRow.otp_last_sent_at && curMs - Date.parse(pRow.otp_last_sent_at) < OTP_COOLDOWN_MS) throw sigError('otp_cooldown', 'OTP 发送过于频繁，请 60 秒后重试', 429)
  const sender = typeof sendMail === 'function' ? sendMail : (typeof c.mailer?.sendOtp === 'function' ? c.mailer.sendOtp : null)
  if (!sender) throw sigError('smtp_not_configured', '邮件发送通道未配置，未发放可用 OTP', 503)
  const code = String(randomInt(100000, 1000000)), expiresAt = nowIso(curMs + OTP_EXPIRY_MS)
  try { await sender({ to: pRow.email, requestId, participantId: pRow.id, code, expiresAt }) }
  catch (err) { throw sigError('otp_send_failed', `OTP 邮件发送失败：${err instanceof Error ? err.message : String(err)}`, 502) }
  const now = nowIso(curMs)
  c.db.prepare('UPDATE sign_participants SET otp_hash = ?, otp_expires_at = ?, otp_attempts = 0, otp_last_sent_at = ?, otp_consumed_at = NULL, updated_at = ? WHERE id = ?').run(hashOtp(requestId, pRow.id, code), expiresAt, now, now, pRow.id)
  c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(requestId, pRow.id, 'otp_issued', 'unknown', JSON.stringify({ expires_at: expiresAt, channel: 'email' }), now)
  return { ok: true, request_id: requestId, participant_id: pRow.id, expires_at: expiresAt, cooldown_seconds: 60 }
}

export function verifyOtpOp(c, requestId, participantId, { token, code, ip } = {}) {
  const reqRow = getRequestRow(c.db, requestId)
  if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
  if (reqRow.status === 'revoked') throw sigError('request_revoked', '签署请求已撤销，OTP 已失效', 409)
  if (reqRow.status === 'declined') throw sigError('request_declined', '签署请求已拒签终止', 409)
  if (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= c.nowMs()) throw sigError('request_expired', '签署请求已过期', 409)
  const pRow = c.db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
  if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) throw sigError('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
  if (pRow.otp_consumed_at) throw sigError('otp_already_consumed', '该 OTP 已消费，禁止重放', 409)
  if (!pRow.otp_hash) throw sigError('otp_not_issued', '尚未发放有效 OTP', 400)
  const attempts = Number(pRow.otp_attempts || 0)
  if (attempts >= OTP_MAX_ATTEMPTS) throw sigError('otp_max_attempts_exceeded', 'OTP 错误次数已达上限，已锁定', 429)
  const curMs = c.nowMs(), validTime = pRow.otp_expires_at && Date.parse(pRow.otp_expires_at) > curMs
  if (!validTime || !safeEqualHex(hashOtp(requestId, pRow.id, String(code ?? '').trim()), pRow.otp_hash)) {
    const next = attempts + 1
    c.db.prepare('UPDATE sign_participants SET otp_attempts = ?, updated_at = ? WHERE id = ?').run(next, nowIso(curMs), pRow.id)
    if (!validTime) throw sigError('otp_expired', 'OTP 已过期，请重新获取', 400)
    if (next >= OTP_MAX_ATTEMPTS) throw sigError('otp_max_attempts_exceeded', 'OTP 连续错误 5 次，已锁定', 429)
    throw sigError('otp_invalid', `验证码错误（剩余 ${OTP_MAX_ATTEMPTS - next} 次机会）`, 400, { attempts: next, remaining: OTP_MAX_ATTEMPTS - next })
  }
  const now = nowIso(curMs), sessionToken = randomBytes(24).toString('base64url'), sessionExpiresAt = nowIso(curMs + SESSION_TTL_MS)
  c.db.prepare('UPDATE sign_participants SET otp_hash = NULL, otp_expires_at = NULL, otp_consumed_at = ?, session_hash = ?, session_expires_at = ?, updated_at = ? WHERE id = ?').run(now, hashToken(sessionToken), sessionExpiresAt, now, pRow.id)
  c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(requestId, pRow.id, 'otp_verified', c.serverIpOf(ip), JSON.stringify({ session_expires_at: sessionExpiresAt }), now)
  return { ok: true, request_id: requestId, participant_id: pRow.id, sessionToken, expires_at: sessionExpiresAt }
}

export function extendExpiryOp(c, requestId, { actorPrincipal = 'local', days, newExpiryAt, reason = '', ip } = {}) {
  return inImmediateTx(c.db, () => {
    const reqRow = getRequestRow(c.db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertWorkflowOwner(reqRow, actorPrincipal)
    if (['completed', 'revoked', 'declined'].includes(reqRow.status)) throw sigError(`request_${reqRow.status}`, `当前状态 ${reqRow.status} 不可延期`, 409)
    const prevExpiry = reqRow.expiry_at || null
    let nextExpiry = null
    if (newExpiryAt && !Number.isNaN(Date.parse(newExpiryAt))) nextExpiry = nowIso(Date.parse(newExpiryAt))
    else {
      const d = Number(days)
      if (!Number.isFinite(d) || d <= 0) throw sigError('expiry_extension_invalid', '请提供正数延期天数或有效新截止时间', 400)
      const base = prevExpiry && Date.parse(prevExpiry) > c.nowMs() ? Date.parse(prevExpiry) : c.nowMs()
      nextExpiry = nowIso(base + Math.floor(d * 86_400_000))
    }
    const now = c.nowIso()
    c.db.prepare("UPDATE sign_requests SET expiry_at = ?, status = CASE WHEN status = 'expired' THEN 'sent' ELSE status END, row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(nextExpiry, now, requestId)
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, NULL, ?, ?, ?, ?)').run(requestId, 'expiry_extended', c.serverIpOf(ip), JSON.stringify({ previous_expiry_at: prevExpiry, new_expiry_at: nextExpiry, reason: String(reason || '') }), now)
    return { ok: true, previous_expiry_at: prevExpiry, expiry_at: nextExpiry, request: getRequest(c.db, requestId) }
  })
}

export async function declineRequestOp(c, requestId, { participantId, token, sessionToken, reason = '', ip, sendMail } = {}) {
  const cleanReason = String(reason ?? '').trim()
  const info = inImmediateTx(c.db, () => {
    const reqRow = getRequestRow(c.db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    if (reqRow.status === 'completed') throw sigError('request_already_completed', '已完成请求不可拒签', 409)
    if (reqRow.status === 'revoked') throw sigError('request_revoked', '请求已撤销', 409)
    if (reqRow.status === 'declined') throw sigError('request_already_declined', '请求已拒签终止', 409)
    const pRow = c.db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId ?? ''), requestId)
    if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) throw sigError('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
    assertSessionIfRequired(pRow, sessionToken, c.nowMs)
    const now = c.nowIso()
    c.db.prepare("UPDATE sign_participants SET state = 'declined', revision = revision + 1, updated_at = ? WHERE id = ?").run(now, pRow.id)
    c.db.prepare("UPDATE sign_requests SET status = 'declined', declined_by = ?, declined_reason = ?, declined_at = ?, decline_notify_status = 'pending', decline_notify_error = NULL, row_revision = row_revision + 1, updated_at = ? WHERE id = ?").run(pRow.id, cleanReason, now, now, requestId)
    c.db.prepare('INSERT INTO sign_events (request_id, participant_id, action, ip, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(requestId, pRow.id, 'Declined', c.serverIpOf(ip), JSON.stringify({ actor_participant_id: pRow.id, email: pRow.email_normalized, reason: cleanReason }), now)
    return { pRow, owner: reqRow.owner_principal, declinedAt: now }
  })
  const notifier = typeof sendMail === 'function' ? sendMail : (typeof c.mailer?.sendDecline === 'function' ? c.mailer.sendDecline : null)
  let notifyStatus = 'failed', notifyError = 'smtp_not_configured'
  if (notifier) {
    try { await notifier({ requestId, owner: info.owner, declinedBy: info.pRow.email, reason: cleanReason, declinedAt: info.declinedAt }); notifyStatus = 'sent'; notifyError = null }
    catch (err) { notifyStatus = 'failed'; notifyError = err instanceof Error ? err.message : String(err) }
  }
  c.db.prepare('UPDATE sign_requests SET decline_notify_status = ?, decline_notify_error = ?, updated_at = ? WHERE id = ?').run(notifyStatus, notifyError, c.nowIso(), requestId)
  return { ok: true, status: 'declined', declined_by: info.pRow.id, declined_reason: cleanReason, declined_at: info.declinedAt, decline_notify_status: notifyStatus, decline_notify_error: notifyError, request: getRequest(c.db, requestId) }
}

export async function resendDeclineNotificationOp(c, requestId, { actorPrincipal = 'local', sendMail } = {}) {
  const reqRow = getRequestRow(c.db, requestId)
  if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
  assertWorkflowOwner(reqRow, actorPrincipal)
  if (reqRow.status !== 'declined') throw sigError('request_not_declined', '仅已拒签请求可重发拒签通知', 409)
  const notifier = typeof sendMail === 'function' ? sendMail : (typeof c.mailer?.sendDecline === 'function' ? c.mailer.sendDecline : null)
  if (!notifier) throw sigError('smtp_not_configured', '邮件发送通道未配置', 503)
  try {
    await notifier({ requestId, owner: reqRow.owner_principal, declinedBy: reqRow.declined_by, reason: reqRow.declined_reason || '', declinedAt: reqRow.declined_at })
    c.db.prepare("UPDATE sign_requests SET decline_notify_status = 'sent', decline_notify_error = NULL, updated_at = ? WHERE id = ?").run(c.nowIso(), requestId)
    return { ok: true, decline_notify_status: 'sent' }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    c.db.prepare("UPDATE sign_requests SET decline_notify_status = 'failed', decline_notify_error = ?, updated_at = ? WHERE id = ?").run(msg, c.nowIso(), requestId)
    throw sigError('decline_notify_failed', `拒签通知重发失败：${msg}`, 502)
  }
}

export function getParticipantViewOp(c, requestId, { participantId, token, sessionToken } = {}) {
  const reqRow = getRequestRow(c.db, requestId)
  if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
  if (reqRow.status === 'revoked') throw sigError('request_revoked', '签署链接已撤销，读写全部失效', 409)
  if (reqRow.status === 'declined') throw sigError('request_declined', '签署请求已拒签终止', 409)
  if (reqRow.status === 'expired' || (reqRow.expiry_at && Date.parse(reqRow.expiry_at) <= c.nowMs())) throw sigError('request_expired', '签署链接已过期', 409)
  let pRow = participantId ? c.db.prepare('SELECT * FROM sign_participants WHERE id = ? AND request_id = ?').get(String(participantId), requestId) : null
  if (!pRow && !participantId && token) {
    const th = hashToken(token)
    pRow = c.db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId).find((r) => safeEqualHex(th, r.token_hash)) || null
  }
  if (!pRow || !token || !safeEqualHex(hashToken(token), pRow.token_hash)) throw sigError('participant_unauthorized', '参与人令牌无效或不属于本签署请求', 403)
  assertSessionIfRequired(pRow, sessionToken, c.nowMs)
  const ownFields = c.db.prepare('SELECT id, request_id, participant_id, page, x, y, w, h, type, value_json, state FROM sign_fields WHERE request_id = ? AND participant_id = ? ORDER BY page ASC, id ASC')
    .all(requestId, pRow.id).map((f) => ({ ...f, value: parseJson(f.value_json, null) }))
  const isTerminal = reqRow.status === 'completed' || pRow.state === 'signed' || pRow.state === 'approved'
  return {
    ok: true,
    request: {
      id: reqRow.id, document_id: reqRow.document_id, revision: Number(reqRow.revision), row_revision: Number(reqRow.row_revision),
      source_artifact_id: reqRow.source_artifact_id, title: reqRow.title, status: reqRow.status, expiry_at: reqRow.expiry_at,
      result_artifact_path: reqRow.status === 'completed' ? (reqRow.result_artifact_path || null) : null,
      result_hash: reqRow.status === 'completed' ? (reqRow.result_hash || null) : null,
    },
    participant: stripParticipant(pRow), fields: ownFields, canSubmit: reqRow.status === 'sent' && !isTerminal, readOnly: isTerminal, fieldRendererFallback: 'table',
  }
}

export function reorderParticipantsOp(c, requestId, orderedIds = [], { actorPrincipal = 'local', expectedRevision } = {}) {
  return inImmediateTx(c.db, () => {
    const reqRow = getRequestRow(c.db, requestId)
    if (!reqRow) throw sigError('sign_request_not_found', `未找到签署请求：${requestId}`, 404)
    assertWorkflowOwner(reqRow, actorPrincipal)
    if (reqRow.status !== 'draft') throw sigError('reorder_requires_new_revision', '已发送请求不可直接改签署顺序，请创建新版本草稿', 409)
    if (expectedRevision !== undefined && Number(reqRow.row_revision) !== Number(expectedRevision)) throw sigError('revision_conflict', '签署请求版本冲突', 409, { currentRevision: Number(reqRow.row_revision) })
    const all = c.db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId), byId = new Map(all.map((p) => [p.id, p]))
    const cleanOrder = (Array.isArray(orderedIds) ? orderedIds : []).map(String).filter((id) => { const r = byId.get(id); return r && r.role !== 'prefill' })
    const now = c.nowIso()
    cleanOrder.forEach((id, i) => c.db.prepare('UPDATE sign_participants SET sequence = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND request_id = ?').run(i + 1, now, id, requestId))
    for (const p of all) if (p.role === 'prefill') c.db.prepare('UPDATE sign_participants SET sequence = 0, updated_at = ? WHERE id = ? AND request_id = ?').run(now, p.id, requestId)
    c.db.prepare('UPDATE sign_requests SET row_revision = row_revision + 1, updated_at = ? WHERE id = ?').run(now, requestId)
    return { ok: true, request: getRequest(c.db, requestId) }
  })
}
