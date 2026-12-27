/**
 * @juscite/dsh-cases — Team sync SQLite schema, KV state store, snapshot/edit
 * persistence, and atomic gossip merge logic.
 */
import { NamedApiError, parseJsonSafe } from '../shared.js'
import {
  EDITABLE_FIELDS,
  EDITS_PAGE_CAP,
  SNAPSHOT_ALLOWED_FIELDS,
  STATE_KEYS,
  canView,
  defaultExportSnapshot,
  editStatusRank,
  filterSnapshotCase,
  sha256Hex,
  verifySignedRoster,
} from './team-crypto.js'

export function runImmediate(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    try { db.exec('ROLLBACK') } catch {}
    throw err
  }
}

export function initTeamSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_members (
      member_id TEXT PRIMARY KEY, team_id TEXT NOT NULL, name TEXT NOT NULL,
      role TEXT NOT NULL, view_json TEXT, edit_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_snapshots (
      member_id TEXT PRIMARY KEY, team_id TEXT NOT NULL, name TEXT NOT NULL,
      seq INTEGER NOT NULL, updated_at TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_incoming_seq (
      member_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, payload_sha256 TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_edits (
      id TEXT PRIMARY KEY, team_id TEXT NOT NULL, editor_id TEXT NOT NULL, editor_name TEXT NOT NULL,
      target_member_id TEXT NOT NULL, case_id TEXT NOT NULL, case_name TEXT NOT NULL,
      field TEXT NOT NULL, value TEXT NOT NULL, prev_value TEXT, state TEXT NOT NULL,
      seq INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, applied_at TEXT, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_team_edits_scope ON team_edits(team_id, target_member_id, case_id, state);
    CREATE TABLE IF NOT EXISTS team_conflicts (
      id TEXT PRIMARY KEY, member_id TEXT NOT NULL, seq INTEGER NOT NULL,
      existing_payload TEXT NOT NULL, incoming_payload TEXT NOT NULL, reason TEXT NOT NULL, detected_at TEXT NOT NULL
    );
  `)
}

export const getState = (db, key) => db.prepare('SELECT value FROM team_state WHERE key = ?').get(key)?.value ?? null
export const setState = (db, key, value) => db.prepare(
  'INSERT INTO team_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
).run(key, String(value))

export const getIdentity = (db) => parseJsonSafe(getState(db, STATE_KEYS.IDENTITY), null)
export function setIdentity(db, identity) {
  const clean = { ...identity }
  delete clean.teamSecret
  delete clean.team_secret
  delete clean.pairingCode
  delete clean.pairing_code
  setState(db, STATE_KEYS.IDENTITY, JSON.stringify(clean))
}

export function getSelectedFields(db) {
  const arr = parseJsonSafe(getState(db, STATE_KEYS.SELECTED_FIELDS), null)
  return Array.isArray(arr) ? arr.filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f)) : [...SNAPSHOT_ALLOWED_FIELDS]
}

export function getPeers(db) {
  const arr = parseJsonSafe(getState(db, STATE_KEYS.PEERS), null)
  return Array.isArray(arr) ? arr.filter((u) => typeof u === 'string' && u.startsWith('http://')) : []
}

export function setPeers(db, urls) {
  const unique = [...new Set((Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string' && u.startsWith('http://')))]
  setState(db, STATE_KEYS.PEERS, JSON.stringify(unique))
}

export const getSignedRoster = (db) => parseJsonSafe(getState(db, STATE_KEYS.ROSTER), null)

export function saveSignedRosterAndMembers(db, signed, roster) {
  setState(db, STATE_KEYS.ROSTER, JSON.stringify(signed))
  db.prepare('DELETE FROM team_members').run()
  const insert = db.prepare(
    'INSERT INTO team_members (member_id, team_id, name, role, view_json, edit_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
  const now = roster.updatedAt || new Date().toISOString()
  for (const m of roster.members) {
    insert.run(
      m.memberId, roster.teamId, m.name, m.role || 'member',
      m.view == null ? null : JSON.stringify(m.view),
      JSON.stringify(Array.isArray(m.edit) ? m.edit : []), now,
    )
  }
}

export async function loadVerifiedRoster(db, secretStore) {
  const signed = getSignedRoster(db)
  if (!signed) return null
  let secret = null
  try { secret = await secretStore.get() } catch { return null }
  if (!secret) return null
  try { return verifySignedRoster(signed, secret) } catch { return null }
}

export const rowToEdit = (r) => ({
  id: r.id, teamId: r.team_id, editorId: r.editor_id, editorName: r.editor_name,
  targetMemberId: r.target_member_id, caseId: r.case_id, caseName: r.case_name,
  field: r.field, value: r.value, prevValue: r.prev_value ?? null, state: r.state,
  seq: Number(r.seq ?? 0), revision: Number(r.revision ?? 1),
  createdAt: r.created_at, appliedAt: r.applied_at ?? null, updatedAt: r.updated_at,
})

export function writeEditRow(db, e) {
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO team_edits (
      id, team_id, editor_id, editor_name, target_member_id, case_id,
      case_name, field, value, prev_value, state, seq, revision, created_at, applied_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      prev_value = excluded.prev_value, state = excluded.state,
      seq = MAX(team_edits.seq, excluded.seq), revision = MAX(team_edits.revision, excluded.revision),
      applied_at = COALESCE(excluded.applied_at, team_edits.applied_at), updated_at = excluded.updated_at
  `).run(
    e.id, e.teamId, e.editorId, e.editorName, e.targetMemberId, e.caseId,
    e.caseName || '', e.field, e.value, e.prevValue ?? null, e.state,
    Number(e.seq ?? 0), Number(e.revision ?? 1), e.createdAt || now, e.appliedAt ?? null, e.updatedAt || now,
  )
}

export function listEdits(db, { offset = 0, limit = EDITS_PAGE_CAP } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || EDITS_PAGE_CAP, EDITS_PAGE_CAP))
  const safeOffset = Math.max(0, Number(offset) || 0)
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM team_edits').get().n)
  const rows = db.prepare('SELECT * FROM team_edits ORDER BY created_at DESC, id LIMIT ? OFFSET ?').all(safeLimit, safeOffset)
  return { edits: rows.map(rowToEdit), total, offset: safeOffset, limit: safeLimit, hasMore: safeOffset + rows.length < total }
}

/** Exchange ALWAYS carries all pending/reverted/rejected/cancelled edits even past 500 cap. */
export function loadExchangeEdits(db, teamId) {
  const critical = db.prepare(
    "SELECT * FROM team_edits WHERE team_id = ? AND state IN ('pending','reverted','rejected','cancelled') ORDER BY created_at DESC, id",
  ).all(teamId)
  const recent = db.prepare('SELECT * FROM team_edits WHERE team_id = ? ORDER BY created_at DESC, id LIMIT ?').all(teamId, EDITS_PAGE_CAP)
  const byId = new Map()
  for (const r of critical) byId.set(r.id, rowToEdit(r))
  for (const r of recent) if (!byId.has(r.id)) byId.set(r.id, rowToEdit(r))
  return [...byId.values()]
}

export function loadAllSnapshots(db) {
  return db.prepare('SELECT member_id, team_id, name, seq, updated_at, payload FROM team_snapshots ORDER BY member_id')
    .all()
    .map((r) => ({ memberId: r.member_id, teamId: r.team_id, name: r.name, seq: Number(r.seq), updatedAt: r.updated_at, payload: r.payload }))
}

export function listConflicts(db) {
  return db.prepare('SELECT * FROM team_conflicts ORDER BY detected_at DESC, id').all().map((r) => ({
    id: r.id, memberId: r.member_id, seq: Number(r.seq),
    existingPayload: r.existing_payload, incomingPayload: r.incoming_payload, reason: r.reason, detectedAt: r.detected_at,
  }))
}

export function recordConflict(db, memberId, seq, existingPayload, incomingPayload, reason) {
  const id = `cf_${sha256Hex(`${memberId}|${seq}|${existingPayload}|${incomingPayload}`).slice(0, 24)}`
  const now = new Date().toISOString()
  db.prepare(`
    INSERT OR IGNORE INTO team_conflicts (id, member_id, seq, existing_payload, incoming_payload, reason, detected_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, memberId, seq, existingPayload, incomingPayload, reason, now)
  return { id, memberId, seq, reason, detectedAt: now }
}

function upsertSnapshotAndSeq(db, env, payloadHash, now) {
  db.prepare(`
    INSERT INTO team_snapshots (member_id, team_id, name, seq, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(member_id) DO UPDATE SET
      team_id = excluded.team_id, name = excluded.name, seq = excluded.seq,
      updated_at = excluded.updated_at, payload = excluded.payload
  `).run(env.memberId, env.teamId, env.name, env.seq, env.updatedAt, env.payload)
  db.prepare(`
    INSERT INTO team_incoming_seq (member_id, seq, payload_sha256, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(member_id) DO UPDATE SET
      seq = excluded.seq, payload_sha256 = excluded.payload_sha256, updated_at = excluded.updated_at
  `).run(env.memberId, env.seq, payloadHash, now)
}

export function clearTeamTables(db) {
  runImmediate(db, () => {
    for (const table of ['team_snapshots', 'team_edits', 'team_members', 'team_incoming_seq', 'team_conflicts', 'team_state']) {
      db.prepare(`DELETE FROM ${table}`).run()
    }
  })
}

/** Atomic own_seq increment + snapshot write inside a single SQLite BEGIN IMMEDIATE transaction. */
export function rebuildOwnSnapshot(svc, { selectedFields = null, forcedSeq = null } = {}) {
  const { db, cases } = svc
  const identity = getIdentity(db)
  if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
  const fields = Array.isArray(selectedFields) ? selectedFields : getSelectedFields(db)
  const rawCases = typeof cases?.list === 'function' ? cases.list({ limit: 500 }) : []
  const exported = rawCases.map((c) => defaultExportSnapshot(cases, c.id)).filter(Boolean)
    .map((c) => filterSnapshotCase(c, fields)).filter(Boolean)
  const payload = JSON.stringify({ cases: exported })
  const now = new Date().toISOString()

  return runImmediate(db, () => {
    const curSeq = Number.parseInt(getState(db, STATE_KEYS.OWN_SEQ) || '0', 10) || 0
    const nextSeq = forcedSeq !== null ? Number(forcedSeq) : curSeq + 1
    const existing = db.prepare('SELECT seq, payload FROM team_snapshots WHERE member_id = ?').get(identity.memberId)
    if (existing && Number(existing.seq) === nextSeq && existing.payload !== payload) {
      const conflictDetail = recordConflict(db, identity.memberId, nextSeq, existing.payload, payload, 'concurrent_same_seq_divergent_payload')
      return {
        conflict: true,
        conflictDetail,
        envelope: { memberId: identity.memberId, teamId: identity.teamId, name: identity.myName, seq: Number(existing.seq), updatedAt: now, payload: existing.payload },
      }
    }
    if (nextSeq > curSeq) setState(db, STATE_KEYS.OWN_SEQ, String(nextSeq))
    const env = { memberId: identity.memberId, teamId: identity.teamId, name: identity.myName, seq: nextSeq, updatedAt: now, payload }
    upsertSnapshotAndSeq(db, env, sha256Hex(env.payload), now)
    return { conflict: false, envelope: env }
  })
}

function mergeSingleSnapshot(db, env, identity, roster, now) {
  if (!env || typeof env.memberId !== 'string' || !Number.isSafeInteger(env.seq) || typeof env.payload !== 'string') return { status: 'skip' }
  if (env.teamId && env.teamId !== identity.teamId) return { status: 'skip' }
  if (!roster || !roster.members.some((m) => m.memberId === env.memberId)) return { status: 'non_roster' }
  let sanitizedPayload = env.payload
  try {
    const parsed = JSON.parse(env.payload)
    if (parsed && Array.isArray(parsed.cases)) {
      sanitizedPayload = JSON.stringify({ cases: parsed.cases.map((c) => filterSnapshotCase(c, SNAPSHOT_ALLOWED_FIELDS)).filter(Boolean) })
    }
  } catch { return { status: 'skip' } }
  const existingSnap = db.prepare('SELECT seq, payload FROM team_snapshots WHERE member_id = ?').get(env.memberId)
  const existingSeqRow = db.prepare('SELECT seq, payload_sha256 FROM team_incoming_seq WHERE member_id = ?').get(env.memberId)
  const curSeq = existingSeqRow ? Number(existingSeqRow.seq) : (existingSnap ? Number(existingSnap.seq) : null)
  const incHash = sha256Hex(sanitizedPayload)
  if (curSeq !== null && env.seq < curSeq) return { status: 'skip' }
  if (curSeq !== null && env.seq === curSeq) {
    const curHash = existingSeqRow ? existingSeqRow.payload_sha256 : sha256Hex(existingSnap?.payload)
    if (curHash !== incHash) {
      return { status: 'conflict', conflict: recordConflict(db, env.memberId, env.seq, existingSnap?.payload ?? '', sanitizedPayload, 'same_seq_divergent_payload') }
    }
    return { status: 'skip' }
  }
  upsertSnapshotAndSeq(db, {
    memberId: env.memberId, teamId: identity.teamId, name: String(env.name || ''),
    seq: env.seq, updatedAt: String(env.updatedAt || now), payload: sanitizedPayload,
  }, incHash, now)
  return { status: 'merged' }
}

/** Atomic merge of incoming snapshots against roster and team_incoming_seq. */
export function mergeSnapshots(db, incoming, { identity, roster }) {
  let merged = 0
  let rejectedNonRoster = 0
  const conflicts = []
  const now = new Date().toISOString()
  for (const env of Array.isArray(incoming) ? incoming : []) {
    const res = mergeSingleSnapshot(db, env, identity, roster, now)
    if (res.status === 'merged') merged += 1
    else if (res.status === 'non_roster') rejectedNonRoster += 1
    else if (res.status === 'conflict') conflicts.push(res.conflict)
  }
  return { merged, rejectedNonRoster, conflicts }
}

/** Monotonic merge of team edits: only `note`, rank strictly increases (reverted never resurrects). */
export function mergeEdits(db, incoming, identity) {
  let merged = 0
  for (const raw of Array.isArray(incoming) ? incoming : []) {
    if (!raw || typeof raw.id !== 'string' || !raw.id || raw.teamId !== identity.teamId) continue
    if (!EDITABLE_FIELDS.includes(raw.field)) continue
    const incomingRank = editStatusRank(raw.state)
    if (incomingRank < 0) continue
    const existing = db.prepare('SELECT state, revision FROM team_edits WHERE id = ?').get(raw.id)
    if (!existing || incomingRank > editStatusRank(existing.state)) {
      writeEditRow(db, {
        ...raw,
        revision: existing ? Math.max(Number(existing.revision ?? 1) + 1, Number(raw.revision ?? 1)) : Number(raw.revision ?? 1),
      })
      merged += 1
    }
  }
  return merged
}

export function applyMyPendingEdits(svc, identity, roster) {
  const { db, cases } = svc
  const rows = db.prepare("SELECT * FROM team_edits WHERE team_id = ? AND target_member_id = ? AND state = 'pending'")
    .all(identity.teamId, identity.memberId)
  let applied = 0
  let rejected = 0
  const now = new Date().toISOString()
  for (const row of rows) {
    const e = rowToEdit(row)
    const valid = EDITABLE_FIELDS.includes(e.field) && roster && canView(roster, e.editorId, identity.memberId) && Boolean(cases?.get?.(e.caseId))
    if (!valid) {
      writeEditRow(db, { ...e, state: 'rejected', revision: e.revision + 1, updatedAt: now })
      rejected += 1
      continue
    }
    writeEditRow(db, { ...e, state: 'applied', appliedAt: now, revision: e.revision + 1, updatedAt: now })
    applied += 1
  }
  return { applied, rejected }
}

export const buildExchangeBody = (db, identity) => ({
  teamId: identity.teamId,
  fromMember: identity.memberId,
  snapshots: loadAllSnapshots(db),
  roster: getSignedRoster(db),
  edits: loadExchangeEdits(db, identity.teamId),
})

function mergeIncomingRoster(db, identity, incomingRoster, secret) {
  let roster = null
  let localRosterSeq = -1
  const localSigned = getSignedRoster(db)
  if (localSigned) {
    try { roster = verifySignedRoster(localSigned, secret); localRosterSeq = roster.seq } catch { localRosterSeq = -1 }
  }
  let kicked = false
  if (incomingRoster) {
    try {
      const remote = verifySignedRoster(incomingRoster, secret)
      if (remote.teamId === identity.teamId && remote.seq > localRosterSeq) {
        saveSignedRosterAndMembers(db, incomingRoster, remote)
        roster = remote
        if (!remote.members.some((m) => m.memberId === identity.memberId)) {
          setState(db, STATE_KEYS.KICKED_NOTICE, remote.teamName || remote.teamId)
          kicked = true
        }
      }
    } catch {}
  }
  return { roster, kicked }
}

export async function mergeIncoming(svc, identity, incoming) {
  if (svc.failNextMergeError) {
    const msg = svc.failNextMergeError
    svc.failNextMergeError = null
    throw new NamedApiError('merge_failed', msg, 500, { partial: true })
  }
  const secret = await svc.secretStore.get()
  if (!secret) throw new NamedApiError('secret_missing', '缺少团队密钥', 403)
  if (incoming.teamId !== identity.teamId) throw new NamedApiError('team_mismatch', '团队不匹配', 403)
  const outcome = runImmediate(svc.db, () => {
    const { roster, kicked } = mergeIncomingRoster(svc.db, identity, incoming.roster, secret)
    if (kicked) return { kicked: true, merged: 0, editsMerged: 0, appliedCount: 0, rejectedNonRoster: 0, conflicts: [] }
    if (roster && !roster.members.some((m) => m.memberId === incoming.fromMember)) return { notInRoster: true }
    const snapResult = mergeSnapshots(svc.db, incoming.snapshots, { identity, roster })
    const editsMerged = mergeEdits(svc.db, incoming.edits, identity)
    const appliedCount = roster ? applyMyPendingEdits(svc, identity, roster).applied : 0
    return { kicked: false, merged: snapResult.merged, rejectedNonRoster: snapResult.rejectedNonRoster, conflicts: snapResult.conflicts, editsMerged, appliedCount }
  })
  if (outcome.notInRoster) throw new NamedApiError('not_in_roster', '发送者不在当前团队名单内', 403)
  return outcome
}
