import { randomUUID, randomBytes, createHash } from 'node:crypto'
import { nowIso, parseJsonArray } from '../shared/utils.js'
import { sigError, hashToken, safeEqualHex, normalizeSignerEmail, SIGN_ROLES } from './common.js'

export const OTP_EXPIRY_MS = 10 * 60 * 1000
export const OTP_COOLDOWN_MS = 60 * 1000
export const OTP_MAX_ATTEMPTS = 5
export const SESSION_TTL_MS = 30 * 60 * 1000

export const hashOtp = (requestId, participantId, code) =>
  createHash('sha256').update(`${requestId}:${participantId}:${String(code)}`).digest('hex')

export const parseOtpConfig = (raw) => {
  if (!raw) return {}
  if (typeof raw === 'object') return raw
  try { return JSON.parse(raw) || {} } catch { return {} }
}

const EXTRA_WORKFLOW_COLS = [
  ['sign_requests', 'origin_ip TEXT'], ['sign_requests', 'time_to_complete_days INTEGER'],
  ['sign_requests', 'sent_at TEXT'], ['sign_requests', 'declined_by TEXT'],
  ['sign_requests', 'declined_reason TEXT'], ['sign_requests', 'declined_at TEXT'],
  ['sign_requests', 'decline_notify_status TEXT'], ['sign_requests', 'decline_notify_error TEXT'],
  ['sign_participants', 'otp_hash TEXT'], ['sign_participants', 'otp_expires_at TEXT'],
  ['sign_participants', 'otp_attempts INTEGER NOT NULL DEFAULT 0'], ['sign_participants', 'otp_last_sent_at TEXT'],
  ['sign_participants', 'otp_consumed_at TEXT'], ['sign_participants', 'session_hash TEXT'],
  ['sign_participants', 'session_expires_at TEXT'], ['sign_requests', 'signing_profile_id TEXT'],
  ['sign_requests', 'result_artifact_path TEXT'], ['sign_requests', 'result_hash TEXT'],
  ['sign_requests', 'certificate_status TEXT'], ['sign_requests', 'certificate_artifact_path TEXT'],
  ['sign_requests', 'certificate_hash TEXT'], ['sign_requests', 'finalizing INTEGER NOT NULL DEFAULT 0'],
  ['sign_requests', 'completed_at TEXT'],
]

export function ensureSignWorkflowSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sign_requests (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
      source_artifact_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft',
      send_in_order INTEGER NOT NULL DEFAULT 0, strict_order INTEGER NOT NULL DEFAULT 0,
      expiry_at TEXT, owner_principal TEXT NOT NULL DEFAULT 'local', org_id TEXT NOT NULL DEFAULT 'local',
      row_revision INTEGER NOT NULL DEFAULT 1, allowed_actions_json TEXT NOT NULL DEFAULT '["Signed"]',
      identity_basis TEXT NOT NULL DEFAULT 'local_single_user', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_requests_doc ON sign_requests(document_id, revision);
    CREATE TABLE IF NOT EXISTS sign_participants (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL DEFAULT '', email TEXT NOT NULL, email_normalized TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'signer', sequence INTEGER NOT NULL DEFAULT 1,
      required INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'pending', token_hash TEXT NOT NULL,
      otp_config TEXT, revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_participants_req ON sign_participants(request_id, sequence);
    CREATE TABLE IF NOT EXISTS sign_fields (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      participant_id TEXT NOT NULL, page INTEGER NOT NULL DEFAULT 1,
      x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0, w REAL NOT NULL DEFAULT 100, h REAL NOT NULL DEFAULT 36,
      type TEXT NOT NULL DEFAULT 'signature', value_json TEXT, state TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_fields_req ON sign_fields(request_id);
    CREATE TABLE IF NOT EXISTS sign_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      participant_id TEXT, action TEXT NOT NULL, ip TEXT, meta_json TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_events_req ON sign_events(request_id, id);
    CREATE TABLE IF NOT EXISTS sign_artifacts (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES sign_requests(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL, source_revision INTEGER NOT NULL, kind TEXT NOT NULL,
      file_path TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sign_artifacts_req ON sign_artifacts(request_id, kind);`)
  for (const [table, colDef] of EXTRA_WORKFLOW_COLS) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`) } catch {}
  }
}

export function stripParticipant(p) {
  if (!p) return null
  const { token_hash, otp_hash, session_hash, ...pub } = p
  return {
    ...pub, required: Boolean(pub.required), otp_enabled: Boolean(parseOtpConfig(pub.otp_config).enabled),
    otp_consumed: Boolean(pub.otp_consumed_at), otp_locked: Number(pub.otp_attempts || 0) >= OTP_MAX_ATTEMPTS,
  }
}

export const getRequestRow = (db, id) => db.prepare('SELECT * FROM sign_requests WHERE id = ?').get(String(id ?? ''))

export function getRequest(db, id) {
  const row = getRequestRow(db, id)
  if (!row) throw sigError('sign_request_not_found', `未找到签署请求：${id}`, 404)
  const participants = db.prepare('SELECT * FROM sign_participants WHERE request_id = ? ORDER BY sequence ASC, created_at ASC').all(row.id).map(stripParticipant)
  const fields = db.prepare('SELECT * FROM sign_fields WHERE request_id = ? ORDER BY page ASC, id ASC').all(row.id)
  const events = db.prepare('SELECT * FROM sign_events WHERE request_id = ? ORDER BY id ASC').all(row.id)
  const allowedActions = parseJsonArray(row.allowed_actions_json)
  return {
    ...row, send_in_order: Boolean(row.send_in_order), strict_order: Boolean(row.strict_order),
    allowed_actions: allowedActions.length ? allowedActions : ['Signed'], participants, fields, events,
  }
}

export function verifyDocAndRevision(db, docs, documentId, revision) {
  const docId = String(documentId ?? '').trim(), rev = Number(revision)
  if (!docId || !Number.isInteger(rev) || rev < 1) throw sigError('document_ref_invalid', 'document_id 与正整数 revision 必填', 400)
  let doc = null
  try { doc = docs?.getDocument ? docs.getDocument(docId) : db.prepare('SELECT id, revision FROM documents WHERE id = ?').get(docId) }
  catch { doc = db.prepare('SELECT id, revision FROM documents WHERE id = ?').get(docId) }
  if (!doc) throw sigError('document_not_found', `文书不存在：${docId}`, 404)
  if (Number(doc.revision) === rev) return { docId, revision: rev }
  if (!db.prepare('SELECT revision FROM doc_versions WHERE document_id = ? AND revision = ?').get(docId, rev)) {
    throw sigError('document_revision_mismatch', `文书 ${docId} 不存在版本 r${rev}`, 409)
  }
  return { docId, revision: rev }
}

export function assertWorkflowOwner(reqRow, actorPrincipal) {
  if (actorPrincipal && actorPrincipal !== reqRow.owner_principal) throw sigError('owner_forbidden', '非请求所有者，拒绝操作', 403)
}

export function addParticipantInner(db, requestId, input = {}, now = nowIso()) {
  const emailRaw = String(input.email ?? '').trim(), emailNormalized = normalizeSignerEmail(emailRaw)
  const role = String(input.role ?? 'signer').trim()
  if (!SIGN_ROLES.has(role)) throw sigError('invalid_role', `无效参与人角色：${role}`, 400)
  const resolution = input.conflictResolution ?? input.conflict_resolution ?? null
  const existing = db.prepare('SELECT * FROM sign_participants WHERE request_id = ?').all(requestId)
  const exactDup = existing.find((e) => e.email_normalized === emailNormalized)
  const caseDup = !exactDup && existing.find((e) => e.email_normalized.toLowerCase() === emailNormalized.toLowerCase())
  if ((exactDup || caseDup) && resolution !== 'merge' && resolution !== 'separate_role') {
    throw sigError('email_conflict', `邮箱规范化冲突：${emailNormalized}，请显式选择 merge 或 separate_role`, 409, {
      email_normalized: emailNormalized, requireExplicitChoice: true, existingParticipantId: (exactDup || caseDup).id,
    })
  }
  if (exactDup && resolution === 'merge') return { participant: stripParticipant(exactDup), token: null, merged: true }
  const pid = input.id ? String(input.id) : `sp_${randomUUID().slice(0, 12)}`, rawToken = randomBytes(24).toString('base64url')
  const seq = Number.isInteger(Number(input.sequence)) ? Number(input.sequence) : existing.length + 1
  const required = role === 'viewer' || role === 'prefill' ? 0 : (input.required === false ? 0 : 1)
  db.prepare(`INSERT INTO sign_participants (id, request_id, contact_id, email, email_normalized, display_name, role, sequence, required, state, token_hash, otp_config, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?)`).run(
    pid, requestId, String(input.contact_id ?? input.contactId ?? ''), emailRaw, emailNormalized,
    String(input.display_name ?? input.displayName ?? emailRaw), role, seq, required, hashToken(rawToken),
    input.otp_config ? JSON.stringify(input.otp_config) : null, now, now,
  )
  return { participant: stripParticipant(db.prepare('SELECT * FROM sign_participants WHERE id = ?').get(pid)), token: rawToken, merged: false }
}

export function updateFieldsInner(db, requestId, fields = [], now = nowIso()) {
  const validPids = new Set(db.prepare('SELECT id FROM sign_participants WHERE request_id = ?').all(requestId).map((r) => r.id))
  const saved = []
  for (const f of Array.isArray(fields) ? fields : []) {
    const pid = String(f.participant_id ?? f.participantId ?? '')
    if (!validPids.has(pid)) throw sigError('participant_not_in_request', `字段关联参与人不在本请求内：${pid}`, 400)
    const fid = f.id ? String(f.id) : `sf_${randomUUID().slice(0, 12)}`
    db.prepare(`INSERT INTO sign_fields (id, request_id, participant_id, page, x, y, w, h, type, value_json, state, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      ON CONFLICT(id) DO UPDATE SET page=excluded.page, x=excluded.x, y=excluded.y, w=excluded.w, h=excluded.h, type=excluded.type, value_json=excluded.value_json, updated_at=excluded.updated_at`).run(
      fid, requestId, pid, Number(f.page ?? 1), Number(f.x ?? 0), Number(f.y ?? 0), Number(f.w ?? 100), Number(f.h ?? 36),
      String(f.type ?? 'signature'), f.value !== undefined ? JSON.stringify(f.value) : null, now, now,
    )
    saved.push(fid)
  }
  return saved
}

export function assertSessionIfRequired(pRow, sessionToken, nowMs) {
  if (!parseOtpConfig(pRow.otp_config).enabled) return
  if (!sessionToken || !pRow.session_hash || !pRow.session_expires_at) throw sigError('otp_session_required', '此参与人启用了 OTP，请先完成 OTP 验证', 403)
  if (Date.parse(pRow.session_expires_at) <= nowMs()) throw sigError('otp_session_expired', 'OTP 资源会话已过期，请重新验证', 403)
  if (!safeEqualHex(hashToken(sessionToken), pRow.session_hash)) throw sigError('otp_session_invalid', 'OTP 资源会话无效或与本请求不匹配', 403)
}
