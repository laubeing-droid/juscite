import { randomUUID } from 'node:crypto'
import { nowIso, sha256Hex, trimStr } from '../../lib/shared.js'
import { STRICT_HEADERS, noStoreJson, opaqueToken } from './utils.js'
import {
  PROVIDERS, SsoError, VALID_RESOURCE_KINDS, VALID_ROLES,
  normalizeEmail, normalizeIssuer, ssoFail,
} from './sso-providers.js'

const COMPLETION_CODE_TTL_MS = 60_000
const SESSION_TTL_MS = 2 * 60 * 60_000

const LOGIN_FLOW_CODES = new Set([
  'sso_state_invalid', 'sso_state_reused', 'sso_state_expired',
  'sso_pkce_invalid', 'sso_subject_missing', 'sso_email_mismatch',
  'sso_email_unverified', 'sso_issuer_mismatch', 'sso_not_linked',
  'sso_timeout', 'sso_code_invalid', 'sso_code_reused', 'sso_code_expired',
  'sso_code_missing', 'sso_id_token_invalid', 'sso_id_token_signature_invalid',
  'sso_id_token_audience_invalid', 'sso_id_token_expired', 'sso_id_token_not_yet_valid',
  'sso_id_token_unverifiable', 'sso_principal_disabled', 'sso_login_failed',
])

export function issueExternalSession(s, {
  principalId, source = 'sso', provider = null, issuer = null, subject = null,
  resourceKind = null, resourceId = null, role = 'viewer', returnTarget = null, ttlMs = SESSION_TTL_MS,
}) {
  s.assertOpen()
  if (!VALID_ROLES.has(role)) ssoFail('sso_role_invalid', 400)
  if (resourceKind && !VALID_RESOURCE_KINDS.has(resourceKind)) ssoFail('sso_resource_invalid', 400)
  if (typeof s.issueGuestToken === 'function' && resourceKind && resourceId) {
    const delegated = s.issueGuestToken({ principalId, source, provider, resourceKind, resourceId, role, returnTarget, ttlMs })
    if (delegated && delegated.sessionToken) return delegated
  }
  const token = opaqueToken(32), id = randomUUID(), createdAt = s.now(), expiresAt = createdAt + ttlMs
  s.run(
    'INSERT INTO external_sessions(id, principalId, source, provider, issuer, subject, resourceKind, resourceId, role, returnTarget, tokenHash, expiresAt, revokedAt, createdAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)',
    id, principalId, source, provider, issuer, subject, resourceKind, resourceId, role, returnTarget, sha256Hex(token), expiresAt, createdAt,
  )
  return { id, sessionToken: token, tokenType: 'narrow_resource_session', principalId, source, resourceKind, resourceId, role, returnTarget, expiresAt }
}

export function verifyExternalSession(s, token, { resourceKind, resourceId } = {}) {
  s.assertOpen()
  const raw = trimStr(token)
  if (!raw) ssoFail('sso_session_invalid', 401)
  if (typeof s.verifyGuestToken === 'function') {
    const delegated = s.verifyGuestToken(raw, { resourceKind, resourceId })
    if (delegated) return delegated
  }
  const row = s.get(
    `SELECT s.*, p.disabledAt AS principalDisabledAt, m.role AS memberRole
     FROM external_sessions s LEFT JOIN principals p ON p.id = s.principalId
     LEFT JOIN memberships m ON m.principalId = s.principalId WHERE s.tokenHash = ?`,
    sha256Hex(raw),
  )
  if (!row) ssoFail('sso_session_invalid', 401)
  if (row.revokedAt !== null) ssoFail('sso_session_revoked', 401)
  if (row.principalDisabledAt !== null && row.principalDisabledAt !== undefined) ssoFail('sso_principal_disabled', 403)
  if (row.expiresAt <= s.now()) ssoFail('sso_session_expired', 401)
  if ((resourceKind && row.resourceKind && row.resourceKind !== resourceKind)
    || (resourceId && row.resourceId && row.resourceId !== resourceId)) ssoFail('sso_scope_denied', 403)
  return {
    ok: true, id: row.id, principalId: row.principalId, source: row.source, provider: row.provider,
    resourceKind: row.resourceKind, resourceId: row.resourceId, role: row.role,
    memberRole: row.memberRole || null, returnTarget: row.returnTarget, expiresAt: row.expiresAt,
    tokenType: 'narrow_resource_session',
  }
}

export function revokePrincipalSessions(s, principalId) {
  s.assertOpen()
  const info = s.run('UPDATE external_sessions SET revokedAt = ? WHERE principalId = ? AND revokedAt IS NULL', s.now(), trimStr(principalId))
  return { revoked: Number(info.changes || 0) }
}

function createCompletionCode(s, { principalId, provider, issuer, subject, resourceKind, resourceId, returnTarget }) {
  const code = opaqueToken(24), expiresAt = s.now() + COMPLETION_CODE_TTL_MS
  s.run(
    'INSERT INTO sso_completion_codes(codeHash, principalId, provider, issuer, subject, resourceKind, resourceId, returnTarget, expiresAt, consumedAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
    sha256Hex(code), principalId, provider, issuer, subject, resourceKind || null, resourceId || null, returnTarget || null, expiresAt,
  )
  return { code, expiresAt }
}

export function exchangeCompletionCode(s, code) {
  s.assertOpen()
  const raw = trimStr(code)
  if (!raw) ssoFail('sso_code_invalid', 401)
  const codeHash = sha256Hex(raw), ts = s.now()
  const row = s.tx(() => {
    const updated = s.run('UPDATE sso_completion_codes SET consumedAt = ? WHERE codeHash = ? AND consumedAt IS NULL AND expiresAt > ?', ts, codeHash, ts)
    if (Number(updated.changes) === 1) return s.get('SELECT * FROM sso_completion_codes WHERE codeHash = ?', codeHash)
    const existing = s.get('SELECT expiresAt, consumedAt FROM sso_completion_codes WHERE codeHash = ?', codeHash)
    if (!existing) ssoFail('sso_code_invalid', 401)
    if (existing.consumedAt !== null) ssoFail('sso_code_reused', 401)
    if (existing.expiresAt <= ts) ssoFail('sso_code_expired', 401)
    ssoFail('sso_code_invalid', 401)
  })
  const principal = s.get('SELECT p.id, p.disabledAt, m.role FROM principals p LEFT JOIN memberships m ON m.principalId = p.id WHERE p.id = ?', row.principalId)
  if (!principal) ssoFail('sso_not_linked', 401)
  if (principal.disabledAt !== null) ssoFail('sso_principal_disabled', 403)
  const session = issueExternalSession(s, {
    principalId: principal.id, source: 'sso', provider: row.provider, issuer: row.issuer, subject: row.subject,
    resourceKind: row.resourceKind, resourceId: row.resourceId, role: 'viewer', returnTarget: row.returnTarget,
  })
  return { ok: true, ...session, memberRole: principal.role || 'member' }
}

export function linkIdentity(s, principalId, identity) {
  s.assertOpen()
  const pid = trimStr(principalId), provider = trimStr(identity?.provider)
  const issuer = normalizeIssuer(identity?.issuer), subject = trimStr(identity?.subject)
  if (!pid || !PROVIDERS[provider] || !issuer || !subject) ssoFail('sso_identity_invalid', 400)
  const principal = s.get('SELECT id, disabledAt FROM principals WHERE id = ?', pid)
  if (!principal) ssoFail('sso_principal_not_found', 404)
  if (principal.disabledAt !== null) ssoFail('sso_principal_disabled', 403)
  const existing = s.get('SELECT principalId, linkedAt FROM identities WHERE provider = ? AND issuer = ? AND subject = ?', provider, issuer, subject)
  if (existing) {
    if (existing.principalId !== pid) ssoFail('sso_identity_conflict', 409)
    return { ok: true, linked: true, alreadyLinked: true, principalId: pid, provider, issuer, subject, linkedAt: existing.linkedAt }
  }
  const linkedAt = nowIso(s.now)
  s.run('INSERT INTO identities(principalId, provider, issuer, subject, linkedAt) VALUES(?, ?, ?, ?, ?)', pid, provider, issuer, subject, linkedAt)
  return { ok: true, linked: true, alreadyLinked: false, principalId: pid, provider, issuer, subject, linkedAt }
}

export function unlinkIdentity(s, principalId, identity) {
  s.assertOpen()
  const pid = trimStr(principalId), provider = trimStr(identity?.provider)
  const issuer = normalizeIssuer(identity?.issuer), subject = trimStr(identity?.subject)
  if (!pid || !provider || !subject) ssoFail('sso_identity_invalid', 400)
  const info = issuer
    ? s.run('DELETE FROM identities WHERE principalId = ? AND provider = ? AND issuer = ? AND subject = ?', pid, provider, issuer, subject)
    : s.run('DELETE FROM identities WHERE principalId = ? AND provider = ? AND subject = ?', pid, provider, subject)
  const ts = s.now()
  if (issuer) s.run('UPDATE external_sessions SET revokedAt = ? WHERE principalId = ? AND provider = ? AND issuer = ? AND subject = ? AND revokedAt IS NULL', ts, pid, provider, issuer, subject)
  else s.run('UPDATE external_sessions SET revokedAt = ? WHERE principalId = ? AND provider = ? AND subject = ? AND revokedAt IS NULL', ts, pid, provider, subject)
  return { ok: true, unlinked: Number(info.changes || 0) > 0 }
}

export function listIdentities(s, principalId) {
  s.assertOpen()
  const pid = trimStr(principalId)
  const rows = pid
    ? s.all('SELECT principalId, provider, issuer, subject, linkedAt FROM identities WHERE principalId = ? ORDER BY linkedAt DESC', pid)
    : s.all('SELECT principalId, provider, issuer, subject, linkedAt FROM identities ORDER BY linkedAt DESC')
  return { identities: rows }
}

export function loginByIdentity(s, identity, { returnTarget = null, resourceKind = null, resourceId = null, issueCompletionCode = false, expectedEmail = '' } = {}) {
  s.assertOpen()
  const provider = trimStr(identity?.provider), issuer = normalizeIssuer(identity?.issuer), subject = trimStr(identity?.subject)
  if (!provider || !issuer || !subject) ssoFail('sso_subject_missing', 401)
  if (expectedEmail && identity.email && normalizeEmail(expectedEmail) !== normalizeEmail(identity.email)) ssoFail('sso_email_mismatch', 401)
  const row = s.get(
    `SELECT i.principalId, p.emailNorm, p.disabledAt, m.role FROM identities i
     LEFT JOIN principals p ON p.id = i.principalId LEFT JOIN memberships m ON m.principalId = i.principalId
     WHERE i.provider = ? AND i.issuer = ? AND i.subject = ?`,
    provider, issuer, subject,
  )
  const identityOut = { provider, issuer, subject, email: identity.email || null, emailVerified: Boolean(identity.emailVerified) }
  if (!row) ssoFail('sso_not_linked', 401, { manualBindRequired: true, identity: identityOut })
  if (row.disabledAt !== null && row.disabledAt !== undefined) ssoFail('sso_principal_disabled', 403)
  if (identity.email && row.emailNorm && normalizeEmail(identity.email) !== normalizeEmail(row.emailNorm)) ssoFail('sso_email_mismatch', 401)
  if (issueCompletionCode) {
    const issued = createCompletionCode(s, { principalId: row.principalId, provider, issuer, subject, resourceKind, resourceId, returnTarget })
    return { ok: true, mode: 'completion_code', principalId: row.principalId, memberRole: row.role || 'member', provider, issuer, subject, completionCode: issued.code, expiresAt: issued.expiresAt, returnTarget }
  }
  const session = issueExternalSession(s, { principalId: row.principalId, source: 'sso', provider, issuer, subject, resourceKind, resourceId, role: 'viewer', returnTarget })
  return { ok: true, ...session, memberRole: row.role || 'member', identity: identityOut }
}

export function ssoErrorResponse(error) {
  if (error instanceof SsoError) {
    return noStoreJson({
      ok: false, code: LOGIN_FLOW_CODES.has(error.code) ? 'sso_login_failed' : error.code, reason: error.code,
      ...(error.extra?.manualBindRequired ? { manualBindRequired: true } : {}),
      ...(error.extra?.identity ? { identity: error.extra.identity } : {}),
    }, error.status, STRICT_HEADERS)
  }
  return noStoreJson({ ok: false, code: 'sso_login_failed', reason: 'sso_internal_error' }, 500, STRICT_HEADERS)
}
