/**
 * @juscite/dsh-cases — Team sync cryptographic primitives, roster ACL/signing,
 * snapshot whitelist filtering, keychain adapter, and HTTP raw body reader.
 */
import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { NamedApiError } from '../shared.js'

export const AUTH_HEADER = 'x-team-auth'
export const KEYCHAIN_ACCOUNT = 'juscite.cases.team_secret'
export const MAX_BODY_BYTES = 4 * 1024 * 1024
export const EDITS_PAGE_CAP = 500
const MAX_KEY_DATES = 20
const MAX_PARTIES = 4

export const EDITABLE_FIELDS = Object.freeze(['note'])
export const EDIT_STATUS_RANK = Object.freeze({
  pending: 0,
  applied: 1,
  rejected: 2,
  reverted: 2,
  cancelled: 2,
})

/** Explicit whitelist of registration snapshot fields eligible for team exchange. */
export const SNAPSHOT_ALLOWED_FIELDS = Object.freeze([
  'id', 'name', 'caseNo', 'caseType', 'stage', 'cause', 'court',
  'parties', 'claimAmount', 'filedAt', 'keyDates', 'latestEvent', 'summary', 'lastActivity',
])

export const STATE_KEYS = Object.freeze({
  IDENTITY: 'identity',
  ROSTER: 'roster',
  OWN_SEQ: 'own_seq',
  PAIRING_CODE: 'pairing_code',
  KICKED_NOTICE: 'kicked_notice',
  SELECTED_FIELDS: 'selected_fields',
  PEERS: 'peers',
  LAN_ENABLED: 'lan_enabled',
  DUPLICATE_NOTICE: 'duplicate_identity_notice',
})

const FORBIDDEN_FIELD_RE = /^(?:content|body|text|raw|document|documents|report|reports|chat|messages|path|filepath|source_?path|workspace_?root|api_?key|secret|team_?secret|token|password)$/i
const ABS_PATH_RE = /(?:^[a-zA-Z]:[\\/]|^\/(?:Users|home|var|etc|tmp|opt|mnt|Volumes)\/)/

export function hmacHex(secret, data) {
  return createHmac('sha256', String(secret ?? '')).update(data).digest('hex')
}

export function hmacMatches(secret, data, claimed) {
  if (typeof claimed !== 'string' || !claimed) return false
  const expected = Buffer.from(hmacHex(secret, data), 'utf8')
  const actual = Buffer.from(claimed.trim().toLowerCase(), 'utf8')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export function secretEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

export function sha256Hex(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex')
}

export function genSecret() {
  return (randomUUID() + randomUUID()).replaceAll('-', '')
}

export function genPairingCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

export function editStatusRank(status) {
  return Object.hasOwn(EDIT_STATUS_RANK, status) ? EDIT_STATUS_RANK[status] : -1
}

export function canView(roster, viewerId, targetId) {
  if (!roster || !Array.isArray(roster.members) || !viewerId || !targetId) return false
  if (viewerId === targetId) return true
  const viewer = roster.members.find((m) => m.memberId === viewerId)
  if (!viewer) return false
  if (viewer.role === 'leader' || viewer.view == null) return true
  return Array.isArray(viewer.view) && viewer.view.includes(targetId)
}

export function canEdit(roster, editorId, targetId) {
  if (!canView(roster, editorId, targetId)) return false
  const editor = roster.members.find((m) => m.memberId === editorId)
  if (!editor) return false
  return editor.role === 'leader' || (Array.isArray(editor.edit) && editor.edit.includes(targetId))
}

export function signRoster(roster, secret) {
  const rosterJson = JSON.stringify(roster)
  return { rosterJson, hmac: hmacHex(secret, rosterJson) }
}

export function verifySignedRoster(signed, secret) {
  if (!signed || typeof signed.rosterJson !== 'string' || typeof signed.hmac !== 'string') {
    throw new NamedApiError('invalid_roster', 'roster 签名结构无效', 403)
  }
  if (!hmacMatches(secret, signed.rosterJson, signed.hmac)) {
    throw new NamedApiError('roster_signature_invalid', 'roster 签名校验失败', 403)
  }
  const parsed = JSON.parse(signed.rosterJson)
  if (!parsed || typeof parsed.teamId !== 'string' || !Array.isArray(parsed.members)) {
    throw new NamedApiError('invalid_roster', 'roster 内容无效', 400)
  }
  return parsed
}

function sanitizeString(value) {
  if (typeof value !== 'string') return value
  return ABS_PATH_RE.test(value.trim()) ? '' : value
}

/** Strict whitelist filter guaranteeing no full text/paths/secrets leave the node. */
export function filterSnapshotCase(rawCase, selectedFields = SNAPSHOT_ALLOWED_FIELDS) {
  if (!rawCase || typeof rawCase !== 'object') return null
  const base = Array.isArray(selectedFields) && selectedFields.length ? selectedFields : SNAPSHOT_ALLOWED_FIELDS
  const allowed = new Set(base.filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f)))
  allowed.add('id')
  allowed.add('name')
  const out = {}
  for (const [k, v] of Object.entries(rawCase)) {
    if (FORBIDDEN_FIELD_RE.test(k) || !allowed.has(k)) continue
    if (k === 'keyDates' && Array.isArray(v)) {
      out.keyDates = v.slice(0, MAX_KEY_DATES).map((d) => ({
        date: sanitizeString(String(d?.date ?? '')),
        event: sanitizeString(String(d?.event ?? '关键日期')),
      }))
      if (v.length > MAX_KEY_DATES) out.keyDatesHasMore = true
    } else if (k === 'parties' && Array.isArray(v)) {
      out.parties = v.slice(0, MAX_PARTIES).map((p) => sanitizeString(typeof p === 'string' ? p : String(p?.name ?? '')))
      if (v.length > MAX_PARTIES) out.partiesHasMore = true
    } else if (k === 'latestEvent' && v && typeof v === 'object') {
      out.latestEvent = { date: sanitizeString(String(v.date ?? '')), event: sanitizeString(String(v.event ?? '')) }
    } else {
      out[k] = sanitizeString(v)
    }
  }
  return out
}

export function defaultExportSnapshot(cases, caseId) {
  if (typeof cases?.exportSnapshotFields === 'function') return cases.exportSnapshotFields(caseId)
  const row = cases?.get?.(caseId)
  if (!row) return null
  const parties = typeof cases?.listParties === 'function'
    ? cases.listParties(caseId).map((p) => p.name).filter(Boolean)
    : (row.party ? [row.party] : [])
  const stages = typeof cases?.listStages === 'function' ? cases.listStages(caseId) : []
  const keyDates = stages
    .filter((s) => s.dueDate)
    .map((s) => ({ date: String(s.dueDate), event: String(s.name || '节点') }))
    .sort((a, b) => a.date.localeCompare(b.date))
  const today = new Date().toISOString().slice(0, 10)
  const latestEvent = [...keyDates].reverse().find((d) => d.date.slice(0, 10) <= today) ?? null
  return {
    id: row.id,
    name: row.title || row.name || row.id,
    caseNo: row.caseNo ?? null,
    caseType: row.case_type || null,
    stage: row.case_status || row.stage || null,
    cause: row.cause || null,
    court: row.court || null,
    parties,
    claimAmount: Number.isFinite(row.amount_cents) ? row.amount_cents / 100 : null,
    filedAt: row.opened_on || null,
    keyDates,
    latestEvent,
    summary: row.summary || null,
    lastActivity: row.updatedAt ? `更新于 ${new Date(row.updatedAt).toISOString().slice(0, 10)}` : null,
  }
}

export function defaultKeychainAdapter(keychain) {
  if (keychain && typeof keychain.get === 'function' && typeof keychain.set === 'function') {
    return {
      async get() {
        const res = await keychain.get(KEYCHAIN_ACCOUNT)
        return typeof res === 'string' ? res : (res?.value ?? res?.secret ?? null)
      },
      async set(secret) { await keychain.set(KEYCHAIN_ACCOUNT, secret) },
      async delete() {
        if (typeof keychain.delete === 'function') await keychain.delete(KEYCHAIN_ACCOUNT)
        else if (typeof keychain.remove === 'function') await keychain.remove(KEYCHAIN_ACCOUNT)
        else await keychain.set(KEYCHAIN_ACCOUNT, '')
      },
    }
  }
  let memSecret = null
  return {
    async get() { return memSecret },
    async set(secret) { memSecret = secret || null },
    async delete() { memSecret = null },
  }
}

export function readRawBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > limit) {
        reject(new NamedApiError('payload_too_large', '请求体过大', 413))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}
