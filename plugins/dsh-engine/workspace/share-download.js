import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { sha256Hex, throwFail } from './lib/shared.js'
import { opaqueToken } from './infra/auth/utils.js'

function clearExpired(st) {
  for (const [id, row] of st.previews) if (row.deadline <= st.now()) st.previews.delete(id)
  st.db.prepare('UPDATE download_tokens SET copy=NULL WHERE expiresAt<=? AND copy IS NOT NULL').run(st.now())
}

function previewShare(st, actor, fileFid) {
  clearExpired(st)
  if (typeof fileFid !== 'string' || !fileFid) throwFail('share_no_confirmed_copy', 409)
  const { fileName, bytes } = st.readCopy(fileFid, actor)
  const previewId = randomUUID()
  st.previews.set(previewId, { actor, fileFid, version: sha256Hex(bytes), deadline: st.now() + 300000 })
  return { previewId, fileName, base64: bytes.toString('base64') }
}

function issueShare(st, actor, { previewId, confirmed, ttlMinutes }) {
  clearExpired(st)
  const pending = st.previews.get(previewId)
  if (!pending || pending.actor !== actor || confirmed !== true) throwFail('share_no_confirmed_copy', 409)
  if (!Number.isSafeInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1440) throwFail('share_expiry_invalid')
  const { fileName, bytes } = st.readCopy(pending.fileFid, actor)
  if (sha256Hex(bytes) !== pending.version) throwFail('share_copy_changed', 409)
  const token = opaqueToken(), id = randomUUID(), expiresAt = st.now() + ttlMinutes * 60000
  st.db.prepare(`INSERT INTO download_tokens(id,fileFid,fileName,tokenHash,expiresAt,createdBy,createdAt,copy)
    VALUES(?,?,?,?,?,?,?,?)`).run(id, pending.fileFid, fileName, sha256Hex(token), expiresAt, actor, st.now(), bytes)
  st.previews.delete(previewId)
  return { id, fileName, expiresAt, url: '/share/download/' + token }
}

function revokeShare(st, actor, id) {
  if (!st.db.prepare('UPDATE download_tokens SET revokedAt=?,copy=NULL WHERE id=? AND createdBy=?')
    .run(st.now(), id, actor).changes) throwFail('share_download_unavailable', 404)
  return { id, revoked: true }
}

function verifyShare(st, token) {
  clearExpired(st)
  const tokenHash = sha256Hex(token)
  const row = st.db.prepare(`SELECT id,createdBy FROM download_tokens WHERE tokenHash=? AND expiresAt>?
    AND revokedAt IS NULL AND usedAt IS NULL AND copy IS NOT NULL`).get(tokenHash, st.now())
  if (!row) throwFail('share_download_unavailable', 404)
  if (st.canRedeem(row.createdBy) !== true) {
    revokeShare(st, row.createdBy, row.id)
    throwFail('share_download_unavailable', 404)
  }
  const copy = st.db.prepare(`UPDATE download_tokens SET usedAt=? WHERE tokenHash=? AND expiresAt>?
    AND revokedAt IS NULL AND usedAt IS NULL AND copy IS NOT NULL RETURNING fileName,copy`)
    .get(st.now(), tokenHash, st.now())
  if (!copy) throwFail('share_download_unavailable', 404)
  st.db.prepare('UPDATE download_tokens SET copy=NULL WHERE id=?').run(row.id)
  return copy
}

export function createShareDownloadService({ dbFile, readCopy, canRedeem, now = Date.now }) {
  const db = new DatabaseSync(dbFile)
  db.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS download_tokens(
      id TEXT PRIMARY KEY,fileFid TEXT,fileName TEXT,tokenHash TEXT UNIQUE,
      expiresAt INTEGER,revokedAt INTEGER,createdBy TEXT,createdAt INTEGER,copy BLOB,usedAt INTEGER)`)
  const st = { db, previews: new Map(), readCopy, canRedeem, now }
  return {
    preview: (actor, fileFid) => previewShare(st, actor, fileFid),
    issue: (actor, opts) => issueShare(st, actor, opts),
    revoke: (actor, id) => revokeShare(st, actor, id),
    verify: token => verifyShare(st, token),
    withdraw(actor) {
      db.prepare('UPDATE download_tokens SET revokedAt=?,copy=NULL WHERE createdBy=? AND revokedAt IS NULL AND usedAt IS NULL').run(now(), actor)
      for (const [id, row] of st.previews) if (row.actor === actor) st.previews.delete(id)
    },
    list(actor) {
      clearExpired(st)
      return db.prepare('SELECT id,fileName,createdAt,expiresAt,revokedAt,usedAt FROM download_tokens WHERE createdBy=? ORDER BY createdAt DESC').all(actor)
    },
    close: () => db.close(),
  }
}
