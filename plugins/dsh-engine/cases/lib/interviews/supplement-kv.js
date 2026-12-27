import {randomUUID} from 'node:crypto'
import {NamedApiError} from '../shared.js'
import {txImmediate,authorizeInterviewSession} from './utils.js'

const INTERVIEW_KV_SCOPES = new Set(['user', 'session', 'device', 'global'])
const INTERVIEW_KV_KEYCHAIN_PREFIX = 'interviews.kv.'

export function initSupplementSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS interview_kv (
      scope TEXT NOT NULL, scope_id TEXT NOT NULL, key TEXT NOT NULL, value_json TEXT,
      ciphertext BLOB, encrypted INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL, UNIQUE(scope, scope_id, key)
    );
    CREATE TABLE IF NOT EXISTS interview_jobs (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, action_id TEXT NOT NULL, params_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'only_running', result_json TEXT, expected_revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_interview_jobs_running ON interview_jobs(session_id, action_id, status);
    CREATE TABLE IF NOT EXISTS interview_chat_messages (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL,
      body TEXT NOT NULL, client_message_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      UNIQUE(session_id, client_message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_interview_chat_session ON interview_chat_messages(session_id, created_at, id);
    CREATE TABLE IF NOT EXISTS interview_tts_cache (
      question_revision TEXT PRIMARY KEY, audio BLOB NOT NULL, voice TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS interview_install_identity (
      kind TEXT PRIMARY KEY, value TEXT NOT NULL, created_at INTEGER NOT NULL
    );
  `)
}

export async function keychainGetQuiet(keychain, name) {
  if (!keychain || typeof keychain.get !== 'function') return null
  try { return await keychain.get(name) } catch { return null }
}

async function keychainSetStrict(keychain, name, value) {
  if (!keychain || typeof keychain.set !== 'function')
    throw new NamedApiError('interview_keychain_unavailable', '密钥链不可用：加密值未写入，原值保持不变', 503, { preserved: true })
  try { await keychain.set(name, value) }
  catch { throw new NamedApiError('interview_keychain_unavailable', '密钥链写入失败：加密值未写入，原值保持不变', 503, { preserved: true }) }
}

function kvKey(value) {
  if (typeof value !== 'string' || !value || value.length > 256) throw new NamedApiError('validation_error', 'key 须为非空文本（≤256）', 400)
  return value
}

function kvEncryptedKeyName(scope, key) {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(key) || key.includes('..') || key.length > 100)
    throw new NamedApiError('validation_error', '加密项 key 仅支持字母数字与 ._-', 400)
  const name = INTERVIEW_KV_KEYCHAIN_PREFIX + scope + '.' + key
  if (name.length > 120) throw new NamedApiError('validation_error', '加密项 key 过长', 400)
  return name
}

function resolveScope(s, actor, input, scope) {
  if (typeof scope !== 'string' || !INTERVIEW_KV_SCOPES.has(scope))
    throw new NamedApiError('invalid_scope', 'scope 仅允许 user/session/device/global', 400)
  if (scope === 'global') return 'plugin'
  if (scope === 'device') {
    return txImmediate(s.db, () => {
      const row = s.db.prepare("SELECT value FROM interview_install_identity WHERE kind = 'device'").get()
      if (row) return row.value
      const value = 'device:' + randomUUID()
      s.db.prepare("INSERT INTO interview_install_identity (kind, value, created_at) VALUES ('device', ?, ?)").run(value, s.clock())
      return value
    })
  }
  if (scope === 'user') {
    const principal = typeof actor?.principalId === 'string' ? actor.principalId : ''
    if (!principal) throw new NamedApiError('interview_authentication_required', '需要已认证用户', 401)
    return principal
  }
  return authorizeInterviewSession(s.db, actor, input?.sessionId ?? input?.session).sessionId
}

async function withKeyLock(locks, name, task) {
  const previous = locks.get(name) ?? Promise.resolve()
  let release
  const held = new Promise((resolve) => { release = resolve })
  const chained = previous.then(() => held)
  locks.set(name, chained)
  await previous
  try { return await task() }
  finally { release(); if (locks.get(name) === chained) locks.delete(name) }
}

async function applyKvWrite(s, { scope, scopeId, key, encrypt, keyName, plain, expected }) {
  const { db, keychain, clock } = s
  const existing = db.prepare('SELECT revision FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
  if (existing) {
    if (expected === null || expected !== existing.revision)
      throw new NamedApiError('interview_kv_conflict', '版本冲突：expectedRevision 与当前版本不符', 409, { current: existing.revision })
  } else if (expected !== null && expected !== 0) {
    throw new NamedApiError('interview_kv_conflict', '版本冲突：键尚不存在，expectedRevision 应为 0', 409, { current: 0 })
  }
  let valueJson = null, ciphertext = null
  if (encrypt) { await keychainSetStrict(keychain, keyName, plain); ciphertext = Buffer.from(keyName, 'utf8') }
  else valueJson = plain
  const time = clock()
  return txImmediate(db, () => {
    if (existing) {
      const res = db.prepare('UPDATE interview_kv SET value_json = ?, ciphertext = ?, encrypted = ?, revision = revision + 1, updated_at = ? WHERE scope = ? AND scope_id = ? AND key = ? AND revision = ?').run(valueJson, ciphertext, encrypt ? 1 : 0, time, scope, scopeId, key, expected)
      if (res.changes !== 1) {
        const nowRow = db.prepare('SELECT revision FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
        throw new NamedApiError('interview_kv_conflict', '版本冲突：并发写入已更新该键', 409, { current: nowRow?.revision ?? 0 })
      }
      return { scope, key, revision: expected + 1, encrypted: encrypt, updatedAt: time }
    }
    try { db.prepare('INSERT INTO interview_kv (scope, scope_id, key, value_json, ciphertext, encrypted, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(scope, scopeId, key, valueJson, ciphertext, encrypt ? 1 : 0, time) }
    catch (error) {
      const nowRow = db.prepare('SELECT revision FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
      if (nowRow) throw new NamedApiError('interview_kv_conflict', '版本冲突：并发写入已创建该键', 409, { current: nowRow.revision })
      throw error
    }
    return { scope, key, revision: 1, encrypted: encrypt, updatedAt: time }
  })
}

async function kvSet(s, keyLocks, input = {}) {
  const scope = input.scope, scopeId = resolveScope(s, input.actor, input, scope), key = kvKey(input.key)
  if (!Object.hasOwn(input, 'value')) throw new NamedApiError('validation_error', 'value 必填', 400)
  const encrypt = input.encrypt === true || input.encrypt === 1 || input.encrypt === 'true'
  let plain; try { plain = JSON.stringify(input.value) } catch { plain = undefined }
  if (plain === undefined) throw new NamedApiError('validation_error', 'value 须为可序列化 JSON 值', 400)
  if (plain.length > 1_000_000) throw new NamedApiError('validation_error', 'value 过大', 400)
  let expected = null
  if (input.expectedRevision !== undefined && input.expectedRevision !== null && input.expectedRevision !== '') {
    expected = Number(input.expectedRevision)
    if (!Number.isSafeInteger(expected) || expected < 0) throw new NamedApiError('validation_error', 'expectedRevision 须为非负整数', 400)
  }
  const args = { scope, scopeId, key, encrypt, keyName: encrypt ? kvEncryptedKeyName(scope, key) : null, plain, expected }
  return encrypt ? withKeyLock(keyLocks, scope + '|' + scopeId + '|' + key, () => applyKvWrite(s, args)) : applyKvWrite(s, args)
}

async function kvGet(s, input = {}) {
  const scope = input.scope, scopeId = resolveScope(s, input.actor, input, scope), key = kvKey(input.key)
  const row = s.db.prepare('SELECT * FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
  if (!row) return { scope, key, defined: false }
  let value
  if (row.encrypted) {
    const raw = await keychainGetQuiet(s.keychain, Buffer.from(row.ciphertext || []).toString('utf8'))
    if (raw === null || raw === undefined) throw new NamedApiError('interview_kv_keychain_unavailable', '加密值无法读取：密钥链不可用或密钥缺失（保原值，不降级为明文）', 503)
    try { value = JSON.parse(raw) } catch { throw new NamedApiError('interview_kv_corrupt', '加密值损坏或与密钥不匹配（保原值）', 500) }
  } else {
    try { value = row.value_json === null ? null : JSON.parse(row.value_json) } catch { throw new NamedApiError('interview_kv_corrupt', '存储值损坏', 500) }
  }
  return { scope, key, defined: true, value, revision: row.revision, encrypted: !!row.encrypted, updatedAt: row.updated_at }
}

async function kvDelete(s, input = {}) {
  const scope = input.scope, scopeId = resolveScope(s, input.actor, input, scope)
  if (!Object.hasOwn(input, 'key') || input.key === undefined || input.key === null || input.key === '') {
    if (scope !== 'session') throw new NamedApiError('validation_error', '仅 session 支持整域清空', 400)
    return { scope: 'session', cleared: Number(s.db.prepare("DELETE FROM interview_kv WHERE scope = 'session' AND scope_id = ?").run(scopeId).changes) }
  }
  const key = kvKey(input.key), row = s.db.prepare('SELECT revision, encrypted, ciphertext FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)
  if (!row) return { scope, key, deleted: false }
  if (input.expectedRevision !== undefined && input.expectedRevision !== null && input.expectedRevision !== '') {
    const expected = Number(input.expectedRevision)
    if (!Number.isSafeInteger(expected) || expected !== row.revision) throw new NamedApiError('interview_kv_conflict', '版本冲突：expectedRevision 与当前版本不符', 409, { current: row.revision })
  }
  const removed = s.db.prepare('DELETE FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ? AND revision = ?').run(scope, scopeId, key, row.revision)
  if (removed.changes === 1 && row.encrypted && s.keychain && typeof s.keychain.delete === 'function') {
    try { await s.keychain.delete(Buffer.from(row.ciphertext || []).toString('utf8')) } catch {}
  }
  return { scope, key, deleted: removed.changes === 1 }
}

export function createKvHandlers(s) {
  const keyLocks = new Map()
  return {
    kvSet: (input) => kvSet(s, keyLocks, input),
    kvGet: (input) => kvGet(s, input),
    kvDelete: (input) => kvDelete(s, input),
    async kvKeys(input = {}) {
      const scope = input.scope, scopeId = resolveScope(s, input.actor, input, scope)
      const rows = s.db.prepare('SELECT key FROM interview_kv WHERE scope = ? AND scope_id = ? ORDER BY key ASC').all(scope, scopeId)
      return { scope, keys: rows.map((r) => r.key), count: rows.length }
    },
    async kvDefined(input = {}) {
      const scope = input.scope, scopeId = resolveScope(s, input.actor, input, scope), key = kvKey(input.key)
      return { scope, key, defined: Boolean(s.db.prepare('SELECT 1 AS ok FROM interview_kv WHERE scope = ? AND scope_id = ? AND key = ?').get(scope, scopeId, key)) }
    },
  }
}
