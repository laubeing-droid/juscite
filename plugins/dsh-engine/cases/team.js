/**
 * @juscite/dsh-cases — Team LAN gossip relay & note-edit relay service (P14-W59: A0561 / A0494).
 *
 * Host adapter managing:
 *   1. Optional Rust helper binary (`upstream/case-ref-team`, PolyForm-Noncommercial-1.0.0) via stdio/JSONL,
 *      with `team_secret` passed ONLY over stdin (never CLI args, env, logs, or status DTOs);
 *   2. Built-in loopback HTTP `/exchange` & `/join` relay matching the exact `x-team-auth: hex(hmac_sha256(secret, body))`
 *      protocol when no compiled Rust binary is present (honestly reporting `binaryBuilt: false`, `mdnsAvailable: false`);
 *   3. Auxiliary tables inside the existing `cases` SQLite DB (`team_state`, `team_members`, `team_snapshots`,
 *      `team_incoming_seq`, `team_edits`, `team_conflicts`) — never creates a second case master DB;
 *   4. Six authenticated routes under `/api/juscite-cases`: `/team/status`, `/team/join`, `/team/leave`,
 *      `/team/edits`, `/team/edits/apply`, `/team/clear`.
 *
 * Security / trust model:
 *   Shared `team_secret` HMAC ONLY distinguishes team members from outside the team.
 *   It is NOT independent author authentication or per-member end-to-end encryption.
 *   Local `cases` facts/status/documents remain the sole local owner authority.
 */
import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import http from 'node:http'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NamedApiError } from './index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const AUTH_HEADER = 'x-team-auth'
const KEYCHAIN_ACCOUNT = 'juscite.cases.team_secret'
const MAX_BODY_BYTES = 4 * 1024 * 1024
const EDITS_PAGE_CAP = 500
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
  'id',
  'name',
  'caseNo',
  'caseType',
  'stage',
  'cause',
  'court',
  'parties',
  'claimAmount',
  'filedAt',
  'keyDates',
  'latestEvent',
  'summary',
  'lastActivity',
])

const FORBIDDEN_FIELD_RE = /^(?:content|body|text|raw|document|documents|report|reports|chat|messages|path|filepath|source_?path|workspace_?root|api_?key|secret|team_?secret|token|password)$/i
const ABS_PATH_RE = /(?:^[a-zA-Z]:[\\/]|^\/(?:Users|home|var|etc|tmp|opt|mnt|Volumes)\/)/

const STATE_IDENTITY = 'identity'
const STATE_ROSTER = 'roster'
const STATE_OWN_SEQ = 'own_seq'
const STATE_PAIRING_CODE = 'pairing_code'
const STATE_KICKED_NOTICE = 'kicked_notice'
const STATE_SELECTED_FIELDS = 'selected_fields'
const STATE_PEERS = 'peers'
const STATE_LAN_ENABLED = 'lan_enabled'
const STATE_DUPLICATE_NOTICE = 'duplicate_identity_notice'

export function hmacHex(secret, data) {
  return createHmac('sha256', String(secret ?? '')).update(data).digest('hex')
}

export function hmacMatches(secret, data, claimed) {
  if (typeof claimed !== 'string' || !claimed) return false
  const expected = Buffer.from(hmacHex(secret, data), 'utf8')
  const actual = Buffer.from(claimed.trim().toLowerCase(), 'utf8')
  if (expected.length !== actual.length) return false
  return timingSafeEqual(expected, actual)
}

export function secretEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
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
  if (!roster || !Array.isArray(roster.members)) return false
  if (!viewerId || !targetId) return false
  if (viewerId === targetId) return true
  const viewer = roster.members.find((m) => m.memberId === viewerId)
  if (!viewer) return false
  if (viewer.role === 'leader') return true
  if (viewer.view == null) return true
  return Array.isArray(viewer.view) && viewer.view.includes(targetId)
}

export function canEdit(roster, editorId, targetId) {
  if (!canView(roster, editorId, targetId)) return false
  const editor = roster.members.find((m) => m.memberId === editorId)
  if (!editor) return false
  if (editor.role === 'leader') return true
  return Array.isArray(editor.edit) && editor.edit.includes(targetId)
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

function sha256Hex(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex')
}

function sanitizeString(value) {
  if (typeof value !== 'string') return value
  if (ABS_PATH_RE.test(value.trim())) return ''
  return value
}

/** Strict whitelist filter guaranteeing no full text/paths/secrets leave the node. */
export function filterSnapshotCase(rawCase, selectedFields = SNAPSHOT_ALLOWED_FIELDS) {
  if (!rawCase || typeof rawCase !== 'object') return null
  const allowed = new Set(
    (Array.isArray(selectedFields) && selectedFields.length ? selectedFields : SNAPSHOT_ALLOWED_FIELDS)
      .filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f)),
  )
  // id & name are always required to locate the case without cross-case collision
  allowed.add('id')
  allowed.add('name')
  const out = {}
  for (const [k, v] of Object.entries(rawCase)) {
    if (FORBIDDEN_FIELD_RE.test(k)) continue
    if (!allowed.has(k)) continue
    if (k === 'keyDates' && Array.isArray(v)) {
      out.keyDates = v.slice(0, MAX_KEY_DATES).map((d) => ({
        date: sanitizeString(String(d?.date ?? '')),
        event: sanitizeString(String(d?.event ?? '关键日期')),
      }))
      if (v.length > MAX_KEY_DATES) out.keyDatesHasMore = true
      continue
    }
    if (k === 'parties' && Array.isArray(v)) {
      out.parties = v.slice(0, MAX_PARTIES).map((p) => sanitizeString(typeof p === 'string' ? p : String(p?.name ?? '')))
      if (v.length > MAX_PARTIES) out.partiesHasMore = true
      continue
    }
    if (k === 'latestEvent' && v && typeof v === 'object') {
      out.latestEvent = {
        date: sanitizeString(String(v.date ?? '')),
        event: sanitizeString(String(v.event ?? '')),
      }
      continue
    }
    out[k] = sanitizeString(v)
  }
  return out
}

function defaultKeychainAdapter(keychain) {
  if (keychain && typeof keychain.get === 'function' && typeof keychain.set === 'function') {
    return {
      async get() {
        const res = await keychain.get(KEYCHAIN_ACCOUNT)
        return typeof res === 'string' ? res : (res?.value ?? res?.secret ?? null)
      },
      async set(secret) {
        await keychain.set(KEYCHAIN_ACCOUNT, secret)
      },
      async delete() {
        if (typeof keychain.delete === 'function') await keychain.delete(KEYCHAIN_ACCOUNT)
        else if (typeof keychain.remove === 'function') await keychain.remove(KEYCHAIN_ACCOUNT)
        else await keychain.set(KEYCHAIN_ACCOUNT, '')
      },
    }
  }
  // In-memory secret holder when host keychain is not injected (never persisted to SQLite).
  let memSecret = null
  return {
    async get() { return memSecret },
    async set(secret) { memSecret = secret || null },
    async delete() { memSecret = null },
  }
}

function defaultExportSnapshot(cases, caseId) {
  if (typeof cases?.exportSnapshotFields === 'function') return cases.exportSnapshotFields(caseId)
  const row = cases?.get?.(caseId)
  if (!row) return null
  const parties = typeof cases?.listParties === 'function'
    ? cases.listParties(caseId).map((p) => p.name).filter(Boolean)
    : (row.party ? [row.party] : [])
  const stages = typeof cases?.listStages === 'function'
    ? cases.listStages(caseId)
    : []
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

function initTeamSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_members (
      member_id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      view_json TEXT,
      edit_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_snapshots (
      member_id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      name TEXT NOT NULL,
      seq INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_incoming_seq (
      member_id TEXT PRIMARY KEY,
      seq INTEGER NOT NULL,
      payload_sha256 TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_edits (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL,
      editor_id TEXT NOT NULL,
      editor_name TEXT NOT NULL,
      target_member_id TEXT NOT NULL,
      case_id TEXT NOT NULL,
      case_name TEXT NOT NULL,
      field TEXT NOT NULL,
      value TEXT NOT NULL,
      prev_value TEXT,
      state TEXT NOT NULL,
      seq INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      applied_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_team_edits_scope ON team_edits(team_id, target_member_id, case_id, state);
    CREATE TABLE IF NOT EXISTS team_conflicts (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      existing_payload TEXT NOT NULL,
      incoming_payload TEXT NOT NULL,
      reason TEXT NOT NULL,
      detected_at TEXT NOT NULL
    );
  `)
}

function readRawBody(req, limit = MAX_BODY_BYTES) {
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

function defaultHelperBinPath() {
  const exe = process.platform === 'win32' ? 'case-ref-team-helper.exe' : 'case-ref-team-helper'
  return join(HERE, 'upstream', 'case-ref-team', 'target', 'release', exe)
}

export function createTeamSyncService({ cases, keychain, config = {}, access = null }) {
  const db = cases.db
  initTeamSchema(db)
  const secretStore = defaultKeychainAdapter(keychain)
  const helperBin = config?.helperBin || defaultHelperBinPath()
  const binaryBuilt = existsSync(helperBin)
  let server = null
  let port = null
  let helperProc = null
  let failNextMergeError = null
  let outboundAllowed = config?.outboundAllowed !== false

  const getState = (key) => {
    const row = db.prepare('SELECT value FROM team_state WHERE key = ?').get(key)
    return row ? row.value : null
  }
  const setState = (key, value) => {
    db.prepare('INSERT INTO team_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, String(value))
  }
  const delState = (key) => {
    db.prepare('DELETE FROM team_state WHERE key = ?').run(key)
  }

  const getIdentity = () => {
    const raw = getState(STATE_IDENTITY)
    if (!raw) return null
    try { return JSON.parse(raw) } catch { return null }
  }
  const setIdentity = (identity) => {
    // Strip any accidental secret before writing SQLite.
    const clean = { ...identity }
    delete clean.teamSecret
    delete clean.team_secret
    delete clean.pairingCode
    delete clean.pairing_code
    setState(STATE_IDENTITY, JSON.stringify(clean))
  }

  const getSelectedFields = () => {
    const raw = getState(STATE_SELECTED_FIELDS)
    if (!raw) return [...SNAPSHOT_ALLOWED_FIELDS]
    try {
      const arr = JSON.parse(raw)
      return Array.isArray(arr) ? arr.filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f)) : [...SNAPSHOT_ALLOWED_FIELDS]
    } catch {
      return [...SNAPSHOT_ALLOWED_FIELDS]
    }
  }

  const getPeers = () => {
    const raw = getState(STATE_PEERS)
    if (!raw) return []
    try {
      const arr = JSON.parse(raw)
      return Array.isArray(arr) ? arr.filter((u) => typeof u === 'string' && u.startsWith('http://')) : []
    } catch {
      return []
    }
  }
  const setPeers = (urls) => {
    const unique = [...new Set((Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string' && u.startsWith('http://')))]
    setState(STATE_PEERS, JSON.stringify(unique))
  }

  const getSignedRoster = () => {
    const raw = getState(STATE_ROSTER)
    if (!raw) return null
    try { return JSON.parse(raw) } catch { return null }
  }
  const saveSignedRosterAndMembers = (signed, roster) => {
    setState(STATE_ROSTER, JSON.stringify(signed))
    db.prepare('DELETE FROM team_members').run()
    const insert = db.prepare(
      'INSERT INTO team_members (member_id, team_id, name, role, view_json, edit_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    const now = roster.updatedAt || new Date().toISOString()
    for (const m of roster.members) {
      insert.run(
        m.memberId,
        roster.teamId,
        m.name,
        m.role || 'member',
        m.view == null ? null : JSON.stringify(m.view),
        JSON.stringify(Array.isArray(m.edit) ? m.edit : []),
        now,
      )
    }
  }

  const loadVerifiedRoster = async () => {
    const signed = getSignedRoster()
    if (!signed) return null
    let secret = null
    try { secret = await secretStore.get() } catch { return null }
    if (!secret) return null
    try {
      return verifySignedRoster(signed, secret)
    } catch {
      return null
    }
  }

  const rowToEdit = (r) => ({
    id: r.id,
    teamId: r.team_id,
    editorId: r.editor_id,
    editorName: r.editor_name,
    targetMemberId: r.target_member_id,
    caseId: r.case_id,
    caseName: r.case_name,
    field: r.field,
    value: r.value,
    prevValue: r.prev_value ?? null,
    state: r.state,
    seq: Number(r.seq ?? 0),
    revision: Number(r.revision ?? 1),
    createdAt: r.created_at,
    appliedAt: r.applied_at ?? null,
    updatedAt: r.updated_at,
  })

  const writeEditRow = (e) => {
    const now = new Date().toISOString()
    db.prepare(`
      INSERT INTO team_edits (
        id, team_id, editor_id, editor_name, target_member_id, case_id,
        case_name, field, value, prev_value, state, seq, revision, created_at, applied_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        prev_value = excluded.prev_value,
        state = excluded.state,
        seq = MAX(team_edits.seq, excluded.seq),
        revision = MAX(team_edits.revision, excluded.revision),
        applied_at = COALESCE(excluded.applied_at, team_edits.applied_at),
        updated_at = excluded.updated_at
    `).run(
      e.id, e.teamId, e.editorId, e.editorName, e.targetMemberId, e.caseId,
      e.caseName || '', e.field, e.value, e.prevValue ?? null, e.state,
      Number(e.seq ?? 0), Number(e.revision ?? 1), e.createdAt || now, e.appliedAt ?? null, e.updatedAt || now,
    )
  }

  const listEdits = ({ offset = 0, limit = EDITS_PAGE_CAP } = {}) => {
    const safeLimit = Math.max(1, Math.min(Number(limit) || EDITS_PAGE_CAP, EDITS_PAGE_CAP))
    const safeOffset = Math.max(0, Number(offset) || 0)
    const total = Number(db.prepare('SELECT COUNT(*) AS n FROM team_edits').get().n)
    const rows = db.prepare('SELECT * FROM team_edits ORDER BY created_at DESC, id LIMIT ? OFFSET ?').all(safeLimit, safeOffset)
    return {
      edits: rows.map(rowToEdit),
      total,
      offset: safeOffset,
      limit: safeLimit,
      hasMore: safeOffset + rows.length < total,
    }
  }

  /** Exchange ALWAYS carries all pending/reverted/rejected/cancelled edits even past 500 cap. */
  const loadExchangeEdits = (teamId) => {
    const critical = db.prepare(
      "SELECT * FROM team_edits WHERE team_id = ? AND state IN ('pending','reverted','rejected','cancelled') ORDER BY created_at DESC, id",
    ).all(teamId)
    const recent = db.prepare(
      'SELECT * FROM team_edits WHERE team_id = ? ORDER BY created_at DESC, id LIMIT ?',
    ).all(teamId, EDITS_PAGE_CAP)
    const byId = new Map()
    for (const r of critical) byId.set(r.id, rowToEdit(r))
    for (const r of recent) if (!byId.has(r.id)) byId.set(r.id, rowToEdit(r))
    return [...byId.values()]
  }

  const loadAllSnapshots = () => {
    return db.prepare('SELECT member_id, team_id, name, seq, updated_at, payload FROM team_snapshots ORDER BY member_id')
      .all()
      .map((r) => ({
        memberId: r.member_id,
        teamId: r.team_id,
        name: r.name,
        seq: Number(r.seq),
        updatedAt: r.updated_at,
        payload: r.payload,
      }))
  }

  const listConflicts = () => {
    return db.prepare('SELECT * FROM team_conflicts ORDER BY detected_at DESC, id').all().map((r) => ({
      id: r.id,
      memberId: r.member_id,
      seq: Number(r.seq),
      existingPayload: r.existing_payload,
      incomingPayload: r.incoming_payload,
      reason: r.reason,
      detectedAt: r.detected_at,
    }))
  }

  const recordConflict = (memberId, seq, existingPayload, incomingPayload, reason) => {
    const id = `cfl_${sha256Hex(`${memberId}|${seq}|${existingPayload}|${incomingPayload}`).slice(0, 24)}`
    const now = new Date().toISOString()
    db.prepare(`
      INSERT OR IGNORE INTO team_conflicts (id, member_id, seq, existing_payload, incoming_payload, reason, detected_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, memberId, seq, existingPayload, incomingPayload, reason, now)
    return { id, memberId, seq, reason, detectedAt: now }
  }

  /** Atomic own_seq increment + snapshot write inside a single SQLite BEGIN IMMEDIATE transaction. */
  const rebuildOwnSnapshot = ({ selectedFields = null, forcedSeq = null } = {}) => {
    const identity = getIdentity()
    if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    const fields = Array.isArray(selectedFields) ? selectedFields : getSelectedFields()
    const rawCases = typeof cases?.list === 'function' ? cases.list({ limit: 500 }) : []
    const exported = rawCases
      .map((c) => defaultExportSnapshot(cases, c.id))
      .filter(Boolean)
      .map((c) => filterSnapshotCase(c, fields))
      .filter(Boolean)
    const payload = JSON.stringify({ cases: exported })
    const now = new Date().toISOString()

    db.exec('BEGIN IMMEDIATE')
    try {
      const curRow = db.prepare('SELECT value FROM team_state WHERE key = ?').get(STATE_OWN_SEQ)
      const curSeq = curRow ? Number.parseInt(curRow.value, 10) || 0 : 0
      const nextSeq = forcedSeq !== null ? Number(forcedSeq) : curSeq + 1
      const existing = db.prepare('SELECT seq, payload FROM team_snapshots WHERE member_id = ?').get(identity.memberId)

      if (existing && Number(existing.seq) === nextSeq && existing.payload !== payload) {
        const conflict = recordConflict(
          identity.memberId,
          nextSeq,
          existing.payload,
          payload,
          'concurrent_same_seq_divergent_payload',
        )
        db.exec('COMMIT')
        return { conflict: true, conflictDetail: conflict, envelope: { memberId: identity.memberId, teamId: identity.teamId, name: identity.myName, seq: Number(existing.seq), updatedAt: now, payload: existing.payload } }
      }

      if (nextSeq > curSeq) setState(STATE_OWN_SEQ, String(nextSeq))
      const env = {
        memberId: identity.memberId,
        teamId: identity.teamId,
        name: identity.myName,
        seq: nextSeq,
        updatedAt: now,
        payload,
      }
      db.prepare(`
        INSERT INTO team_snapshots (member_id, team_id, name, seq, updated_at, payload)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(member_id) DO UPDATE SET
          team_id = excluded.team_id, name = excluded.name, seq = excluded.seq,
          updated_at = excluded.updated_at, payload = excluded.payload
      `).run(env.memberId, env.teamId, env.name, env.seq, env.updatedAt, env.payload)
      db.prepare(`
        INSERT INTO team_incoming_seq (member_id, seq, payload_sha256, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(member_id) DO UPDATE SET
          seq = excluded.seq, payload_sha256 = excluded.payload_sha256, updated_at = excluded.updated_at
      `).run(env.memberId, env.seq, sha256Hex(env.payload), now)
      db.exec('COMMIT')
      return { conflict: false, envelope: env }
    } catch (err) {
      try { db.exec('ROLLBACK') } catch {}
      throw err
    }
  }

  /** Atomic merge of incoming snapshots against roster and team_incoming_seq. */
  const mergeSnapshots = (incoming, { identity, roster }) => {
    let merged = 0
    let rejectedNonRoster = 0
    const conflicts = []
    const now = new Date().toISOString()

    for (const env of Array.isArray(incoming) ? incoming : []) {
      if (!env || typeof env.memberId !== 'string' || !Number.isSafeInteger(env.seq) || typeof env.payload !== 'string') {
        continue
      }
      if (env.teamId && env.teamId !== identity.teamId) continue
      if (!roster || !roster.members.some((m) => m.memberId === env.memberId)) {
        rejectedNonRoster += 1
        continue
      }
      // Re-sanitize incoming snapshot payload defensively on ingest
      let sanitizedPayload = env.payload
      try {
        const parsed = JSON.parse(env.payload)
        if (parsed && Array.isArray(parsed.cases)) {
          sanitizedPayload = JSON.stringify({
            cases: parsed.cases.map((c) => filterSnapshotCase(c, SNAPSHOT_ALLOWED_FIELDS)).filter(Boolean),
          })
        }
      } catch {
        continue
      }
      const existingSnap = db.prepare('SELECT seq, payload FROM team_snapshots WHERE member_id = ?').get(env.memberId)
      const existingSeqRow = db.prepare('SELECT seq, payload_sha256 FROM team_incoming_seq WHERE member_id = ?').get(env.memberId)
      const curSeq = existingSeqRow ? Number(existingSeqRow.seq) : (existingSnap ? Number(existingSnap.seq) : null)
      const curPayload = existingSnap ? existingSnap.payload : null
      const incHash = sha256Hex(sanitizedPayload)

      if (curSeq !== null && env.seq < curSeq) continue
      if (curSeq !== null && env.seq === curSeq) {
        const curHash = existingSeqRow ? existingSeqRow.payload_sha256 : sha256Hex(curPayload)
        if (curHash !== incHash) {
          conflicts.push(recordConflict(
            env.memberId,
            env.seq,
            curPayload ?? '',
            sanitizedPayload,
            'same_seq_divergent_payload',
          ))
        }
        continue
      }

      db.prepare(`
        INSERT INTO team_snapshots (member_id, team_id, name, seq, updated_at, payload)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(member_id) DO UPDATE SET
          team_id = excluded.team_id, name = excluded.name, seq = excluded.seq,
          updated_at = excluded.updated_at, payload = excluded.payload
      `).run(env.memberId, identity.teamId, String(env.name || ''), env.seq, String(env.updatedAt || now), sanitizedPayload)
      db.prepare(`
        INSERT INTO team_incoming_seq (member_id, seq, payload_sha256, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(member_id) DO UPDATE SET
          seq = excluded.seq, payload_sha256 = excluded.payload_sha256, updated_at = excluded.updated_at
      `).run(env.memberId, env.seq, incHash, now)
      merged += 1
    }
    return { merged, rejectedNonRoster, conflicts }
  }

  /** Monotonic merge of team edits: only `note`, rank strictly increases (reverted never resurrects). */
  const mergeEdits = (incoming, identity) => {
    let merged = 0
    for (const raw of Array.isArray(incoming) ? incoming : []) {
      if (!raw || typeof raw.id !== 'string' || !raw.id) continue
      if (raw.teamId !== identity.teamId) continue
      if (!EDITABLE_FIELDS.includes(raw.field)) continue
      const existing = db.prepare('SELECT state, revision FROM team_edits WHERE id = ?').get(raw.id)
      const incomingRank = editStatusRank(raw.state)
      if (incomingRank < 0) continue
      const should = !existing || incomingRank > editStatusRank(existing.state)
      if (should) {
        writeEditRow({
          ...raw,
          revision: existing ? Math.max(Number(existing.revision ?? 1) + 1, Number(raw.revision ?? 1)) : Number(raw.revision ?? 1),
        })
        merged += 1
      }
    }
    return merged
  }

  const applyMyPendingEdits = (identity, roster) => {
    const rows = db.prepare(
      "SELECT * FROM team_edits WHERE team_id = ? AND target_member_id = ? AND state = 'pending'",
    ).all(identity.teamId, identity.memberId)
    let applied = 0
    let rejected = 0
    const now = new Date().toISOString()
    for (const row of rows) {
      const e = rowToEdit(row)
      if (!EDITABLE_FIELDS.includes(e.field)) {
        // Historical workflow_status or unknown fields are ALWAYS rejected; never touch local cases.
        writeEditRow({ ...e, state: 'rejected', revision: e.revision + 1, updatedAt: now })
        rejected += 1
        continue
      }
      if (!roster || !canView(roster, e.editorId, identity.memberId)) {
        writeEditRow({ ...e, state: 'rejected', revision: e.revision + 1, updatedAt: now })
        rejected += 1
        continue
      }
      if (!cases?.get?.(e.caseId)) {
        writeEditRow({ ...e, state: 'rejected', revision: e.revision + 1, updatedAt: now })
        rejected += 1
        continue
      }
      // Team note application marks it visible in team layer ONLY — never mutates local case status or Word files.
      writeEditRow({ ...e, state: 'applied', appliedAt: now, revision: e.revision + 1, updatedAt: now })
      applied += 1
    }
    return { applied, rejected }
  }

  const buildExchangeBody = (identity) => ({
    teamId: identity.teamId,
    fromMember: identity.memberId,
    snapshots: loadAllSnapshots(),
    roster: getSignedRoster(),
    edits: loadExchangeEdits(identity.teamId),
  })

  const mergeIncoming = async (identity, incoming) => {
    if (failNextMergeError) {
      const msg = failNextMergeError
      failNextMergeError = null
      throw new NamedApiError('merge_failed', msg, 500, { partial: true })
    }
    const secret = await secretStore.get()
    if (!secret) throw new NamedApiError('secret_missing', '缺少团队密钥', 403)
    if (incoming.teamId !== identity.teamId) {
      throw new NamedApiError('team_mismatch', '团队不匹配', 403)
    }

    let kicked = false
    let snapResult = { merged: 0, rejectedNonRoster: 0, conflicts: [] }
    let editsMerged = 0
    let appliedCount = 0

    db.exec('BEGIN IMMEDIATE')
    try {
      // 1) Verify and merge signed roster if seq is higher
      let roster = null
      const localSigned = getSignedRoster()
      let localRosterSeq = -1
      if (localSigned) {
        try {
          roster = verifySignedRoster(localSigned, secret)
          localRosterSeq = roster.seq
        } catch {
          localRosterSeq = -1
        }
      }
      if (incoming.roster) {
        try {
          const remote = verifySignedRoster(incoming.roster, secret)
          if (remote.teamId === identity.teamId && remote.seq > localRosterSeq) {
            saveSignedRosterAndMembers(incoming.roster, remote)
            roster = remote
            if (!remote.members.some((m) => m.memberId === identity.memberId)) {
              setState(STATE_KICKED_NOTICE, remote.teamName || remote.teamId)
              kicked = true
            }
          }
        } catch {
          // Ignore invalid signed roster from peer
        }
      }

      if (kicked) {
        db.exec('COMMIT')
        return { kicked: true, merged: 0, editsMerged: 0, appliedCount: 0, rejectedNonRoster: 0, conflicts: [] }
      }

      // Check sender membership once roster exists
      if (roster && !roster.members.some((m) => m.memberId === incoming.fromMember)) {
        db.exec('COMMIT')
        throw new NamedApiError('not_in_roster', '发送者不在当前团队名单内', 403)
      }

      snapResult = mergeSnapshots(incoming.snapshots, { identity, roster })
      editsMerged = mergeEdits(incoming.edits, identity)
      if (roster) {
        const res = applyMyPendingEdits(identity, roster)
        appliedCount = res.applied
      }
      db.exec('COMMIT')
    } catch (err) {
      try { db.exec('ROLLBACK') } catch {}
      throw err
    }
    return {
      kicked: false,
      merged: snapResult.merged,
      rejectedNonRoster: snapResult.rejectedNonRoster,
      conflicts: snapResult.conflicts,
      editsMerged,
      appliedCount,
    }
  }

  const clearTeamData = async ({ clearSecret = true } = {}) => {
    await stopListener()
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM team_snapshots').run()
      db.prepare('DELETE FROM team_edits').run()
      db.prepare('DELETE FROM team_members').run()
      db.prepare('DELETE FROM team_incoming_seq').run()
      db.prepare('DELETE FROM team_conflicts').run()
      db.prepare('DELETE FROM team_state').run()
      db.exec('COMMIT')
    } catch (err) {
      try { db.exec('ROLLBACK') } catch {}
      throw err
    }
    if (clearSecret) {
      try { await secretStore.delete() } catch (err) {
        if (!/bridge_unsupported_service|unavailable/i.test(String(err?.message ?? ''))) throw err
      }
    }
    return { cleared: true, listening: false }
  }

  const stopListener = async () => {
    if (helperProc) {
      try { helperProc.stdin.write(JSON.stringify({ cmd: 'stop' }) + '\n') } catch {}
      try { helperProc.kill() } catch {}
      helperProc = null
    }
    if (server) {
      const s = server
      server = null
      port = null
      await new Promise((resolve) => s.close(() => resolve()))
    }
  }

  const handleHttpRequest = async (req, res) => {
    const send = (status, obj, auth = null) => {
      const body = JSON.stringify(obj)
      const headers = {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(body)),
        connection: 'close',
      }
      if (auth) headers[AUTH_HEADER] = auth
      res.writeHead(status, headers)
      res.end(body)
    }

    try {
      if (req.method !== 'POST') {
        send(400, { ok: false, error: '只支持 POST' })
        return
      }
      const rawBuf = await readRawBody(req)
      const urlPath = (req.url || '').split('?')[0]

      if (urlPath === '/exchange') {
        const identity = getIdentity()
        const secret = await secretStore.get()
        if (!identity || !secret) {
          send(403, { ok: false, error: 'not in team' })
          return
        }
        const claimed = req.headers[AUTH_HEADER]
        if (!hmacMatches(secret, rawBuf, typeof claimed === 'string' ? claimed : '')) {
          send(403, { ok: false, error: 'auth failed' })
          return
        }
        let incoming
        try { incoming = JSON.parse(rawBuf.toString('utf8')) } catch {
          send(400, { ok: false, error: 'bad body' })
          return
        }
        if (incoming.teamId !== identity.teamId) {
          send(403, { ok: false, error: 'team mismatch' })
          return
        }
        let mergeRes
        try {
          mergeRes = await mergeIncoming(identity, incoming)
        } catch (err) {
          if (err instanceof NamedApiError && err.status === 403) {
            send(403, { ok: false, code: err.code, error: err.message })
            return
          }
          const errPayload = { ok: false, partial: true, code: err.code || 'merge_failed', error: err.message }
          const mac = hmacHex(secret, JSON.stringify(errPayload))
          send(err.status || 500, errPayload, mac)
          return
        }
        if (mergeRes.kicked) {
          await stopListener()
          const kickedPayload = { ok: false, code: 'kicked', error: '已被移出团队' }
          send(403, kickedPayload, hmacHex(secret, JSON.stringify(kickedPayload)))
          return
        }
        const reply = buildExchangeBody(identity)
        const replyStr = JSON.stringify(reply)
        const mac = hmacHex(secret, replyStr)
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-length': String(Buffer.byteLength(replyStr)),
          [AUTH_HEADER]: mac,
          connection: 'close',
        })
        res.end(replyStr)
        return
      }

      if (urlPath === '/join') {
        const identity = getIdentity()
        const secret = await secretStore.get()
        if (!identity || !secret) {
          send(403, { ok: false, error: 'not in team' })
          return
        }
        if (identity.role !== 'leader') {
          send(404, { ok: false, error: '仅团队长可批准入队，请联系团队长' })
          return
        }
        let join
        try { join = JSON.parse(rawBuf.toString('utf8')) } catch {
          send(400, { ok: false, error: 'bad body' })
          return
        }
        if (join.teamId !== identity.teamId) {
          send(403, { ok: false, error: 'team mismatch' })
          return
        }
        const currentCode = getState(STATE_PAIRING_CODE)
        if (!secretEquals(currentCode, String(join.code ?? '').trim())) {
          send(403, { ok: false, error: '配对码不正确' })
          return
        }
        const memberId = String(join.memberId || randomUUID()).trim()
        const name = String(join.name || '').trim()
        if (!name) {
          send(400, { ok: false, error: '需要成员名称' })
          return
        }
        // Atomically rotate pairing code AND re-sign roster before replying 200.
        let newSigned
        db.exec('BEGIN IMMEDIATE')
        try {
          const curSigned = getSignedRoster()
          const roster = verifySignedRoster(curSigned, secret)
          const existingMember = roster.members.find((m) => m.memberId === memberId)
          if (existingMember) existingMember.name = name
          else roster.members.push({ memberId, name, role: 'member', view: null, edit: [] })
          roster.seq += 1
          roster.updatedAt = new Date().toISOString()
          newSigned = signRoster(roster, secret)
          saveSignedRosterAndMembers(newSigned, roster)
          // One-time pairing code rotated atomically before returning 200.
          setState(STATE_PAIRING_CODE, genPairingCode())
          db.exec('COMMIT')
        } catch (err) {
          try { db.exec('ROLLBACK') } catch {}
          send(500, { ok: false, error: `入队轮换失败: ${err.message}` })
          return
        }
        send(200, { ok: true, teamSecret: secret, roster: newSigned })
        return
      }

      send(404, { ok: false, error: 'not found' })
    } catch (err) {
      send(err.status || 500, { ok: false, error: err.message })
    }
  }

  const startListener = async () => {
    const identity = getIdentity()
    if (!identity) throw new NamedApiError('not_in_team', '未加入团队，无法启动团队监听', 400)
    if (getState(STATE_LAN_ENABLED) === '0') {
      throw new NamedApiError('lan_disabled', '局域网同步开关已关闭', 403)
    }
    if (binaryBuilt && config?.preferRustHelper !== false && !helperProc) {
      const secret = await secretStore.get()
      const proc = spawn(helperBin, [], { stdio: ['pipe', 'pipe', 'pipe'] })
      helperProc = proc
      // Secret passed ONLY over stdin JSONL — never CLI args or env.
      proc.stdin.write(JSON.stringify({
        cmd: 'init',
        db_path: config?.casesDbPath || '',
        team: {
          team_id: identity.teamId,
          team_name: identity.teamName,
          team_secret: secret,
          member_id: identity.memberId,
          my_name: identity.myName,
          role: identity.role,
          pairing_code: identity.role === 'leader' ? getState(STATE_PAIRING_CODE) : null,
        },
        lan_enabled: true,
      }) + '\n')
      proc.stdin.write(JSON.stringify({ cmd: 'start' }) + '\n')
      proc.on('exit', () => { if (helperProc === proc) helperProc = null })
    }
    if (server) return { port, listening: true }
    const srv = http.createServer((req, res) => { handleHttpRequest(req, res) })
    await new Promise((resolve, reject) => {
      srv.once('error', reject)
      srv.listen(0, '127.0.0.1', resolve)
    })
    server = srv
    port = srv.address().port
    return { port, listening: true }
  }

  const createTeam = async ({ teamName, myName, selectedFields = null, start = true, memberId = null }) => {
    const name = String(teamName ?? '').trim()
    const mine = String(myName ?? '').trim()
    if (!name || !mine) throw new NamedApiError('validation_error', '需要团队名称和本人名称', 400)
    await clearTeamData({ clearSecret: true })
    const secret = genSecret()
    const teamId = `team_${randomUUID()}`
    const mid = memberId ? String(memberId) : `mem_${randomUUID()}`
    const code = genPairingCode()
    const identity = { teamId, teamName: name, memberId: mid, myName: mine, role: 'leader' }
    const roster = {
      teamId,
      teamName: name,
      seq: 1,
      updatedAt: new Date().toISOString(),
      members: [{ memberId: mid, name: mine, role: 'leader', view: null, edit: [] }],
    }
    const signed = signRoster(roster, secret)
    await secretStore.set(secret)
    setIdentity(identity)
    setState(STATE_PAIRING_CODE, code)
    setState(STATE_LAN_ENABLED, '1')
    if (Array.isArray(selectedFields)) {
      setState(STATE_SELECTED_FIELDS, JSON.stringify(selectedFields.filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f))))
    }
    saveSignedRosterAndMembers(signed, roster)
    rebuildOwnSnapshot()
    if (start) await startListener()
    return getStatus()
  }

  const joinTeam = async ({ teamId, code, myName, peerUrl, memberId = null, selectedFields = null, start = true }) => {
    const tid = String(teamId ?? '').trim()
    const pcode = String(code ?? '').trim()
    const mine = String(myName ?? '').trim()
    const url = String(peerUrl ?? '').trim().replace(/\/+$/, '')
    if (!tid || !pcode || !mine || !url) {
      throw new NamedApiError('validation_error', '需要 teamId、配对码、本人名称与团队长地址', 400)
    }
    if (!outboundAllowed) throw new NamedApiError('outbound_denied', '出站策略拒绝局域网连接', 403)
    const mid = memberId ? String(memberId) : `mem_${randomUUID()}`
    const resp = await fetch(`${url}/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ teamId: tid, code: pcode, memberId: mid, name: mine }),
    })
    const data = await resp.json().catch(() => ({}))
    if (!resp.ok) {
      throw new NamedApiError('join_rejected', data.error || `HTTP ${resp.status}`, resp.status)
    }
    const roster = verifySignedRoster(data.roster, data.teamSecret)
    if (roster.teamId !== tid) throw new NamedApiError('team_mismatch', '团队长响应团队不匹配', 403)
    await clearTeamData({ clearSecret: true })
    await secretStore.set(data.teamSecret)
    const identity = { teamId: roster.teamId, teamName: roster.teamName, memberId: mid, myName: mine, role: 'member' }
    setIdentity(identity)
    setState(STATE_LAN_ENABLED, '1')
    setPeers([url])
    if (Array.isArray(selectedFields)) {
      setState(STATE_SELECTED_FIELDS, JSON.stringify(selectedFields.filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f))))
    }
    saveSignedRosterAndMembers(data.roster, roster)
    rebuildOwnSnapshot()
    if (start) await startListener()
    return getStatus()
  }

  const exchangeWith = async (peerUrl) => {
    const identity = getIdentity()
    const secret = await secretStore.get()
    if (!identity || !secret) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    if (!outboundAllowed) throw new NamedApiError('outbound_denied', '出站策略拒绝局域网连接', 403)
    const body = buildExchangeBody(identity)
    const jsonStr = JSON.stringify(body)
    const mac = hmacHex(secret, jsonStr)
    const target = `${String(peerUrl).replace(/\/+$/, '')}/exchange`
    const resp = await fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [AUTH_HEADER]: mac },
      body: jsonStr,
    })
    const respText = await resp.text()
    const respAuth = resp.headers.get(AUTH_HEADER) || ''
    if (!resp.ok) {
      let parsed = null
      try { parsed = JSON.parse(respText) } catch {}
      const err = new NamedApiError(
        parsed?.code || 'exchange_failed',
        parsed?.error || `HTTP ${resp.status}`,
        resp.status,
        { partial: parsed?.partial === true || resp.status >= 500 },
      )
      throw err
    }
    if (!hmacMatches(secret, respText, respAuth)) {
      throw new NamedApiError('response_auth_failed', '响应 HMAC 校验失败', 403)
    }
    const incoming = JSON.parse(respText)
    if (incoming.fromMember === identity.memberId) {
      setState(STATE_DUPLICATE_NOTICE, '检测到复制身份（同 memberId），请重新配成员。')
    }
    return mergeIncoming(identity, incoming)
  }

  const syncWithPeers = async (peerUrls = null) => {
    const identity = getIdentity()
    if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    if (getState(STATE_KICKED_NOTICE)) throw new NamedApiError('kicked', '已被移出团队，停止同步', 403)
    const rebuild = rebuildOwnSnapshot()
    const targets = Array.isArray(peerUrls) && peerUrls.length ? peerUrls : getPeers()
    const report = {
      peersFound: targets.length,
      peersSynced: 0,
      snapshotsMerged: 0,
      editsMerged: 0,
      appliedCount: 0,
      rejectedNonRoster: 0,
      conflicts: rebuild.conflict ? [rebuild.conflictDetail] : [],
      errors: [],
      partial: false,
    }
    for (const url of targets) {
      try {
        const res = await exchangeWith(url)
        report.peersSynced += 1
        report.snapshotsMerged += res.merged
        report.editsMerged += res.editsMerged
        report.appliedCount += res.appliedCount
        report.rejectedNonRoster += res.rejectedNonRoster
        report.conflicts.push(...res.conflicts)
        if (res.kicked) {
          await stopListener()
          report.partial = true
          report.errors.push(`${url}: 已被移出团队`)
          break
        }
      } catch (err) {
        report.partial = true
        report.errors.push(`${url}: ${err.message}`)
      }
    }
    return report
  }

  const updateRoster = async (mutator) => {
    const identity = getIdentity()
    const secret = await secretStore.get()
    if (!identity || !secret) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    if (identity.role !== 'leader') throw new NamedApiError('forbidden', '仅团队长可修改成员与权限', 403)
    db.exec('BEGIN IMMEDIATE')
    try {
      const roster = verifySignedRoster(getSignedRoster(), secret)
      mutator(roster)
      roster.seq += 1
      roster.updatedAt = new Date().toISOString()
      const signed = signRoster(roster, secret)
      saveSignedRosterAndMembers(signed, roster)
      db.exec('COMMIT')
      return roster
    } catch (err) {
      try { db.exec('ROLLBACK') } catch {}
      throw err
    }
  }

  const submitEdit = async ({ id = null, targetMemberId, caseId, caseName = '', field = 'note', value }) => {
    const identity = getIdentity()
    if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    if (getState(STATE_KICKED_NOTICE)) throw new NamedApiError('kicked', '已被移出团队', 403)
    if (!EDITABLE_FIELDS.includes(field)) {
      throw new NamedApiError('editable_field_rejected', `不支持的编辑字段：${field}（仅允许备注 note，拒绝 workflow_status 等案件主字段）`, 400)
    }
    const target = String(targetMemberId ?? '').trim()
    const cid = String(caseId ?? '').trim()
    const text = String(value ?? '').trim()
    if (!target || !cid || !text) {
      throw new NamedApiError('validation_error', '需要 targetMemberId、caseId 与备注正文', 400)
    }
    const roster = await loadVerifiedRoster()
    if (!roster) throw new NamedApiError('roster_unavailable', '团队名单不可用', 403)
    if (!roster.members.some((m) => m.memberId === identity.memberId)) {
      throw new NamedApiError('not_in_roster', '当前成员不在团队名单内', 403)
    }
    if (!roster.members.some((m) => m.memberId === target)) {
      throw new NamedApiError('unknown_member', '目标成员不在当前团队名单内', 404)
    }
    if (!canView(roster, identity.memberId, target)) {
      throw new NamedApiError('forbidden', '无权向该成员提交备注', 403)
    }
    // Verify case exists in target's latest snapshot (or local cases if self).
    let caseExists = false
    let resolvedCaseName = caseName
    if (target === identity.memberId) {
      const local = cases?.get?.(cid)
      if (local) {
        caseExists = true
        resolvedCaseName = resolvedCaseName || local.title || local.name || ''
      }
    } else {
      const snapRow = db.prepare('SELECT payload FROM team_snapshots WHERE member_id = ?').get(target)
      if (snapRow) {
        try {
          const parsed = JSON.parse(snapRow.payload)
          const match = (parsed.cases || []).find((c) => c.id === cid)
          if (match) {
            caseExists = true
            resolvedCaseName = resolvedCaseName || match.name || ''
          }
        } catch {}
      }
    }
    if (!caseExists) {
      throw new NamedApiError('unknown_case', `目标成员不存在该案件 ID：${cid}`, 404)
    }

    const now = new Date().toISOString()
    const edit = {
      id: id ? String(id) : `tedit_${randomUUID()}`,
      teamId: identity.teamId,
      editorId: identity.memberId,
      editorName: identity.myName,
      targetMemberId: target,
      caseId: cid,
      caseName: resolvedCaseName,
      field: 'note',
      value: text,
      prevValue: null,
      state: 'pending',
      seq: Number.parseInt(getState(STATE_OWN_SEQ) || '0', 10) || 0,
      revision: 1,
      createdAt: now,
      appliedAt: null,
      updatedAt: now,
    }
    writeEditRow(edit)
    return edit
  }

  const revertEdit = async (editId) => {
    const identity = getIdentity()
    if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    const row = db.prepare('SELECT * FROM team_edits WHERE id = ?').get(String(editId ?? ''))
    if (!row) throw new NamedApiError('not_found', '未找到该团队备注记录', 404)
    const e = rowToEdit(row)
    if (e.targetMemberId !== identity.memberId) {
      throw new NamedApiError('forbidden', '只能撤销对本人案件的团队备注', 403)
    }
    if (e.state !== 'pending' && e.state !== 'applied') {
      throw new NamedApiError('invalid_state', `当前状态 ${e.state} 不可撤销`, 409)
    }
    const updated = { ...e, state: 'reverted', revision: e.revision + 1, updatedAt: new Date().toISOString() }
    writeEditRow(updated)
    return updated
  }

  const cancelEdit = async (editId) => {
    const identity = getIdentity()
    if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    const row = db.prepare('SELECT * FROM team_edits WHERE id = ?').get(String(editId ?? ''))
    if (!row) throw new NamedApiError('not_found', '未找到该团队备注记录', 404)
    const e = rowToEdit(row)
    if (e.editorId !== identity.memberId) {
      throw new NamedApiError('forbidden', '只能取消本人发起的待处理备注', 403)
    }
    if (e.state !== 'pending') {
      throw new NamedApiError('invalid_state', '仅待处理备注可取消', 409)
    }
    const updated = { ...e, state: 'cancelled', revision: e.revision + 1, updatedAt: new Date().toISOString() }
    writeEditRow(updated)
    return updated
  }

  const convertEditToNote = async (editId) => {
    const identity = getIdentity()
    if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
    const row = db.prepare('SELECT * FROM team_edits WHERE id = ?').get(String(editId ?? ''))
    if (!row) throw new NamedApiError('not_found', '未找到该团队备注记录', 404)
    const e = rowToEdit(row)
    if (e.targetMemberId !== identity.memberId) {
      throw new NamedApiError('forbidden', '仅本案所有人可转为本地工作笔记', 403)
    }
    if (e.state !== 'applied') {
      throw new NamedApiError('invalid_state', '仅已应用的团队备注可转为工作笔记', 409)
    }
    if (!cases?.get?.(e.caseId)) {
      throw new NamedApiError('unknown_case', '本机案件不存在', 404)
    }
    const note = cases.addNote({
      caseId: e.caseId,
      body: `[团队备注 · ${e.editorName} (${e.editorId})]\n${e.value}`,
    })
    return { ok: true, note, editId: e.id, caseId: e.caseId }
  }

  const getStatus = async ({ offset = 0, limit = EDITS_PAGE_CAP } = {}) => {
    const identity = getIdentity()
    const roster = await loadVerifiedRoster()
    const page = listEdits({ offset, limit })
    const snapshots = loadAllSnapshots()
    // Filter visible snapshots by roster view permissions (UI/read layer).
    const visibleSnapshots = identity && roster
      ? snapshots.filter((s) => canView(roster, identity.memberId, s.memberId))
      : snapshots
    const pendingCount = Number(db.prepare("SELECT COUNT(*) AS n FROM team_edits WHERE state = 'pending'").get().n)
    const kickedNotice = getState(STATE_KICKED_NOTICE)
    const duplicateNotice = getState(STATE_DUPLICATE_NOTICE)
    // NEVER include team_secret / teamSecret in status output!
    return {
      ok: true,
      joined: !!identity,
      teamId: identity?.teamId ?? null,
      teamName: identity?.teamName ?? null,
      memberId: identity?.memberId ?? null,
      myName: identity?.myName ?? null,
      role: identity?.role ?? null,
      isLeader: identity?.role === 'leader',
      pairingCode: identity?.role === 'leader' ? getState(STATE_PAIRING_CODE) : null,
      listening: !!server || !!helperProc,
      port,
      peerUrl: port ? `http://127.0.0.1:${port}` : null,
      peers: getPeers(),
      transport: helperProc ? 'rust-helper' : 'local-http-relay',
      binaryBuilt,
      mdnsAvailable: !!helperProc,
      lanEnabled: getState(STATE_LAN_ENABLED) !== '0',
      selectedFields: getSelectedFields(),
      availableFields: [...SNAPSHOT_ALLOWED_FIELDS],
      trustModel: '全包接力（共享密钥仅挡队外请求，非逐人保密隔离，非端到端加密，非独立作者认证）',
      roster,
      snapshots: visibleSnapshots.map((s) => {
        let parsed = { cases: [] }
        try { parsed = JSON.parse(s.payload) } catch {}
        return { memberId: s.memberId, name: s.name, seq: s.seq, updatedAt: s.updatedAt, cases: parsed.cases || [] }
      }),
      edits: page.edits.filter((e) => !identity || !roster || canView(roster, identity.memberId, e.targetMemberId) || e.editorId === identity.memberId),
      editsTotal: page.total,
      editsHasMore: page.hasMore,
      pendingCount,
      conflicts: listConflicts(),
      kickedNotice: kickedNotice || null,
      duplicateNotice: duplicateNotice || null,
    }
  }

  return {
    getStatus,
    createTeam,
    joinTeam,
    leaveTeam: () => clearTeamData({ clearSecret: true }),
    dissolveTeam: () => clearTeamData({ clearSecret: true }),
    clearTeamData,
    startListener,
    stopListener,
    setLanEnabled: async (enabled) => {
      setState(STATE_LAN_ENABLED, enabled ? '1' : '0')
      if (!enabled) await stopListener()
      else if (getIdentity()) await startListener()
      return getStatus()
    },
    setSelectedFields: (fields) => {
      const clean = (Array.isArray(fields) ? fields : []).filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f))
      setState(STATE_SELECTED_FIELDS, JSON.stringify(clean))
      return rebuildOwnSnapshot({ selectedFields: clean })
    },
    setPeers,
    setOutboundAllowed: (v) => { outboundAllowed = v !== false },
    setFailNextMergeError: (msg) => { failNextMergeError = msg || null },
    rebuildOwnSnapshot,
    mergeSnapshots,
    mergeIncoming,
    mergeEdits,
    applyMyPendingEdits: async () => {
      const identity = getIdentity()
      const roster = await loadVerifiedRoster()
      if (!identity || !roster) return { applied: 0, rejected: 0 }
      return applyMyPendingEdits(identity, roster)
    },
    submitEdit,
    revertEdit,
    cancelEdit,
    convertEditToNote,
    updateRoster,
    exchangeWith,
    syncWithPeers,
    buildExchangeBody: () => {
      const identity = getIdentity()
      if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
      return buildExchangeBody(identity)
    },
    listEdits,
    listConflicts,
    getIdentity,
    getPairingCode: () => getState(STATE_PAIRING_CODE),
    exportSnapshotFields: (caseId) => filterSnapshotCase(defaultExportSnapshot(cases, caseId), getSelectedFields()),
    getPort: () => port,
    isListening: () => !!server || !!helperProc,
  }
}

export function mountTeamSync(ctx, { cases, apiRoute, json: jsonFn, keychain, config = {} }) {
  const registryCases = cases?.cases ?? cases
  const access = cases?.access ?? registryCases?.access ?? null
  const json = jsonFn || ((body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  }))
  const service = createTeamSyncService({ cases: registryCases, keychain, config, access })

  const wrap = (handler) => async (request) => {
    try {
      const run = async () => handler(request)
      const data = access?.team && typeof access.asActor === 'function'
        ? await access.asActor(request.signal, run)
        : await run()
      return json(data, 200)
    } catch (error) {
      if (error instanceof NamedApiError) {
        return json({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status || 400)
      }
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  }

  // Exact 6 routes per P14-W59 spec
  apiRoute('/team/status', ['GET', 'HEAD'], wrap(async (request) => {
    const sp = new URL(request.url).searchParams
    return service.getStatus({
      offset: Number(sp.get('offset') ?? 0),
      limit: Number(sp.get('limit') ?? EDITS_PAGE_CAP),
    })
  }))

  apiRoute('/team/join', ['POST'], wrap(async (request) => {
    const body = await request.json()
    const action = body?.action || 'join'
    if (action === 'create') return service.createTeam(body)
    if (action === 'sync') return { ok: true, report: await service.syncWithPeers(body?.peers) }
    if (action === 'enable') return service.setLanEnabled(body?.enabled !== false)
    if (action === 'fields') return { ok: true, ...service.setSelectedFields(body?.fields) }
    if (action === 'peers') {
      service.setPeers(body?.peers)
      return service.getStatus()
    }
    if (action === 'permissions') {
      const roster = await service.updateRoster((r) => {
        if (body?.removeMemberId) {
          r.members = r.members.filter((m) => m.memberId !== body.removeMemberId)
          return
        }
        const m = r.members.find((x) => x.memberId === body?.memberId)
        if (!m) throw new NamedApiError('unknown_member', '成员不存在', 404)
        if ('view' in body) m.view = body.view === null ? null : (Array.isArray(body.view) ? body.view : [])
        if ('edit' in body) m.edit = Array.isArray(body.edit) ? body.edit : []
      })
      return { ok: true, roster }
    }
    return service.joinTeam(body)
  }))

  apiRoute('/team/leave', ['POST'], wrap(async (request) => {
    const body = await request.json().catch(() => ({}))
    const res = body?.action === 'dissolve' ? await service.dissolveTeam() : await service.leaveTeam()
    return { ok: true, ...res }
  }))

  apiRoute('/team/edits', ['POST'], wrap(async (request) => {
    const body = await request.json()
    const edit = await service.submitEdit(body || {})
    return { ok: true, edit }
  }))

  apiRoute('/team/edits/apply', ['POST'], wrap(async (request) => {
    const body = await request.json().catch(() => ({}))
    const action = body?.action || 'apply'
    if (action === 'revert') return { ok: true, edit: await service.revertEdit(body?.editId) }
    if (action === 'cancel') return { ok: true, edit: await service.cancelEdit(body?.editId) }
    if (action === 'convert_to_note') return service.convertEditToNote(body?.editId)
    return { ok: true, ...(await service.applyMyPendingEdits()) }
  }))

  apiRoute('/team/clear', ['POST'], wrap(async (request) => {
    const body = await request.json().catch(() => ({}))
    const res = await service.clearTeamData({ clearSecret: body?.clearSecret !== false })
    return { ok: true, ...res }
  }))

  ctx.effect?.(() => () => { void service.stopListener() })
  return service
}
