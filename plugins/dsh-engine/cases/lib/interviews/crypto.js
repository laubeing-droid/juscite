import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto'
import {NamedApiError} from '../shared.js'
import {txImmediate} from './utils.js'

const INTERVIEW_KEY_PREFIX = 'interview-content-key-'

const interviewEnvelope = (text) => {
  if (typeof text !== 'string' || !text) return null
  try {
    const v = JSON.parse(text)
    return v && v.v === 1 && typeof v.key_id === 'string' && v.key_id && typeof v.iv === 'string' && typeof v.tag === 'string' && typeof v.ct === 'string' ? v : null
  } catch { return null }
}

const interviewCodec = (material) => {
  const keyBytes = Buffer.from(material, 'base64')
  return {
    encrypt: (text, keyId) => {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyBytes, iv)
      const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return JSON.stringify({ v: 1, key_id: keyId, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') })
    },
    decrypt: (env) => {
      const decipher = createDecipheriv('aes-256-gcm', keyBytes, Buffer.from(env.iv, 'base64'))
      decipher.setAuthTag(Buffer.from(env.tag, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(env.ct, 'base64')), decipher.final()]).toString('utf8')
    },
  }
}

const keyName = (keyId) => INTERVIEW_KEY_PREFIX + keyId
const stateRow = (db) => db.prepare('SELECT * FROM interview_crypto_state WHERE id = 1').get()

function kcOp(keychain, op, name, value) {
  if (!keychain || typeof keychain[op] !== 'function') {
    throw new NamedApiError('interview_keychain_unavailable',
      '密钥链不可用：内容密钥只存宿主 keychain，无 keychain 不启用加密、不解密（fail-closed）', 503)
  }
  return Promise.resolve(keychain[op](name, ...(value === undefined ? [] : [value]))).catch((error) => {
    throw new NamedApiError('interview_keychain_unavailable', '密钥链操作未完成：' + (error?.message ?? '未知错误'), 503)
  })
}

async function mintKey(s) {
  const keyId = 'k_' + randomUUID()
  await kcOp(s.keychain, 'set', keyName(keyId), randomBytes(32).toString('base64'))
  s.db.prepare('INSERT INTO interview_crypto_keys (key_id, created_at, retired_at) VALUES (?, ?, NULL) ON CONFLICT(key_id) DO NOTHING').run(keyId, Date.now())
  return keyId
}

const cryptoGroups = (db) => [
  { name: 'answers', wired: true, table: 'interview_answers', key: 'session_id, revision', columns: ['answers_json'], rows: () => db.prepare('SELECT session_id, revision, answers_json FROM interview_answers ORDER BY session_id, revision').all() },
  { name: 'history', wired: false, table: 'interview_sessions', key: 'id', columns: ['answers_json', 'answers_history_json', 'snapshot'], rows: () => db.prepare('SELECT id, answers_json, answers_history_json, snapshot FROM interview_sessions').all() },
  { name: 'chat', wired: false, table: 'interview_chat', key: 'message_id', columns: ['body'], rows: () => db.prepare('SELECT message_id, body FROM interview_chat').all() },
  { name: 'files', wired: false, table: 'interview_files', key: 'session_id, number', columns: [], rows: () => db.prepare('SELECT session_id, number, filename FROM interview_files').all() },
]

const saveProgress = (db, group, done, total) => db.prepare(
  'INSERT INTO interview_crypto_progress (group_name, done, total, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(group_name) DO UPDATE SET done = excluded.done, total = excluded.total, updated_at = excluded.updated_at',
).run(group, done, total, Date.now())

function migratePlaintextRound(s, material, activeKey) {
  const codec = interviewCodec(material), group = s.groups[0]
  return txImmediate(s.db, () => {
    const rows = group.rows().filter((r) => !interviewEnvelope(r.answers_json))
    saveProgress(s.db, group.name, 0, rows.length)
    let done = 0
    for (const row of rows) {
      s.db.prepare('UPDATE interview_answers SET answers_json = ? WHERE session_id = ? AND revision = ?').run(codec.encrypt(row.answers_json, activeKey), row.session_id, row.revision)
      const back = s.db.prepare('SELECT answers_json FROM interview_answers WHERE session_id = ? AND revision = ?').get(row.session_id, row.revision)
      const env = interviewEnvelope(back?.answers_json)
      if (!env || codec.decrypt(env) !== row.answers_json) throw new NamedApiError('interview_crypto_migration_failed', '明文原位迁移核验失败：该轮已回滚', 500)
      done++
    }
    saveProgress(s.db, group.name, done, rows.length)
    return done
  })
}

function cryptoStatus(s) {
  const state = stateRow(s.db)
  const groups = s.groups.map((group) => {
    const rows = group.rows()
    let encrypted = 0, plaintext = 0
    for (const row of rows) for (const col of group.columns) {
      if (interviewEnvelope(row[col])) encrypted++
      else if (row[col]) plaintext++
    }
    return { group: group.name, wired: group.wired, rows: rows.length, encrypted, plaintext,
      ...(group.wired ? {} : { note: 'not_wired：写入点不在本包点名文件内，明文不属加密清单，不冒全量加密' }) }
  })
  return { enabled: !!state.enabled, activeKeyId: state.active_key_id, rotating: !!state.rotating, rotationKeyId: state.rotation_key_id, groups }
}

async function enableCrypto(s, { actor = '' } = {}) {
  const state = stateRow(s.db)
  let activeKey = state.active_key_id
  if (state.enabled) {
    const material = await kcOp(s.keychain, 'get', keyName(activeKey))
    if (!material) throw new NamedApiError('interview_crypto_key_missing', '现行内容密钥不可读（keychain 丢失或未解锁）：不自动生成新 key 覆盖，请先恢复 keychain', 503)
    const migrated = migratePlaintextRound(s, material, activeKey)
    if (migrated === 0) throw new NamedApiError('interview_crypto_already_enabled', '内容加密已启用（无待迁移明文）', 409)
    s.audit?.('interview.crypto.enabled', null, { actor, keyId: activeKey, migrated, resumed: true })
    return cryptoStatus(s)
  }
  if (activeKey) {
    const material = await kcOp(s.keychain, 'get', keyName(activeKey))
    const hasCipher = s.db.prepare("SELECT 1 FROM interview_answers WHERE answers_json LIKE '{\"v\":1,\"key_id\":%' LIMIT 1").get()
    if (!material && hasCipher) throw new NamedApiError('interview_crypto_key_missing', '现行内容密钥不可读（keychain 丢失或未解锁）且已有密文对象：不自动生成新 key 覆盖，请先恢复 keychain', 503)
    if (!material) activeKey = ''
  }
  if (!activeKey) { activeKey = await mintKey(s); s.db.prepare('UPDATE interview_crypto_state SET active_key_id = ? WHERE id = 1').run(activeKey) }
  const material = await kcOp(s.keychain, 'get', keyName(activeKey))
  if (!material) throw new NamedApiError('interview_crypto_key_missing', '现行内容密钥不可读：不自动生成新 key 覆盖', 503)
  s.db.prepare('UPDATE interview_crypto_state SET enabled = 1 WHERE id = 1').run()
  let migrated = 0
  for (;;) { const round = migratePlaintextRound(s, material, activeKey); migrated += round; if (round === 0) break }
  s.audit?.('interview.crypto.enabled', null, { actor, keyId: activeKey, migrated })
  return cryptoStatus(s)
}

function rotateGroupRows(s, group, oldKey, targetKey, oldCodec, targetCodec, pending) {
  const writes = []
  let done = 0, total = 0
  for (const row of group.rows()) {
    for (const column of group.columns) {
      const env = interviewEnvelope(row[column])
      if (!env) continue
      total++
      if (env.key_id === targetKey) { done++; continue }
      if (env.key_id !== oldKey) { pending.push({ group: group.name, column, reason: 'foreign_key_id', keyId: env.key_id }); continue }
      try { writes.push({ row, column, envelopeText: targetCodec.encrypt(oldCodec.decrypt(env), targetKey) }) }
      catch { pending.push({ group: group.name, column, reason: 'decrypt_failed', keyId: env.key_id }) }
    }
  }
  txImmediate(s.db, () => {
    const where = group.key.split(', ').map((part) => `${part} = ?`).join(' AND ')
    for (const w of writes) s.db.prepare(`UPDATE ${group.table} SET ${w.column} = ? WHERE ${where}`).run(w.envelopeText, ...group.key.split(', ').map((p) => w.row[p]))
  })
  saveProgress(s.db, group.name, done + writes.length, total)
}

async function rotateCrypto(s, { actor = '' } = {}) {
  const state = stateRow(s.db)
  if (!state.enabled) throw new NamedApiError('interview_crypto_not_enabled', '尚未启用内容加密，无需轮换', 409)
  const oldKey = state.active_key_id
  if (!oldKey) throw new NamedApiError('interview_crypto_key_missing', '无现行内容密钥：轮换不可能安全推进', 503)
  let targetKey = state.rotation_key_id
  if (!state.rotating || !targetKey) {
    targetKey = await mintKey(s)
    s.db.prepare('UPDATE interview_crypto_state SET rotating = 1, rotation_key_id = ? WHERE id = 1').run(targetKey)
  } else if (!s.db.prepare('SELECT 1 FROM interview_crypto_keys WHERE key_id = ?').get(targetKey)) {
    throw new NamedApiError('interview_crypto_key_missing', '轮换目标密钥记录缺失：不另起钥覆盖，请核实 keychain 后重试', 503)
  }
  const oldMaterial = await kcOp(s.keychain, 'get', keyName(oldKey))
  if (!oldMaterial) throw new NamedApiError('interview_crypto_key_missing', '旧内容密钥不可读：旧密文无法解出，轮换中止并保留旧 key', 503)
  const targetMaterial = await kcOp(s.keychain, 'get', keyName(targetKey))
  if (!targetMaterial) throw new NamedApiError('interview_crypto_key_missing', '轮换目标密钥不可读：中止并保留旧 key（断点已存）', 503)
  const oldCodec = interviewCodec(oldMaterial), targetCodec = interviewCodec(targetMaterial), pending = []
  for (const group of s.groups) rotateGroupRows(s, group, oldKey, targetKey, oldCodec, targetCodec, pending)
  if (pending.length) {
    s.audit?.('interview.crypto.rotate_pending', null, { actor, targetKey, pendingCount: pending.length })
    return { ok: false, pending, activeKeyId: oldKey, targetKey, message: '轮换未完成：待处理对象已列出，旧 key 保留（全部成功才清旧 key）。' }
  }
  await kcOp(s.keychain, 'delete', keyName(oldKey))
  s.db.prepare('UPDATE interview_crypto_keys SET retired_at = ? WHERE key_id = ?').run(Date.now(), oldKey)
  s.db.prepare("UPDATE interview_crypto_state SET active_key_id = ?, rotating = 0, rotation_key_id = '' WHERE id = 1").run(targetKey)
  s.db.exec('DELETE FROM interview_crypto_progress')
  s.audit?.('interview.crypto.rotated', null, { actor, oldKeyId: oldKey, newKeyId: targetKey })
  return { ok: true, activeKeyId: targetKey, retiredKeyId: oldKey }
}

export function createInterviewCrypto({ keychain, db, audit }) {
  db.exec(`CREATE TABLE IF NOT EXISTS interview_crypto_state (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 0, active_key_id TEXT NOT NULL DEFAULT '', rotating INTEGER NOT NULL DEFAULT 0, rotation_key_id TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS interview_crypto_keys (key_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, retired_at INTEGER);
    CREATE TABLE IF NOT EXISTS interview_crypto_progress (group_name TEXT PRIMARY KEY, done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);`)
  if (!db.prepare('SELECT 1 FROM interview_crypto_state WHERE id = 1').get()) {
    db.prepare("INSERT INTO interview_crypto_state (id, enabled, active_key_id, rotating, rotation_key_id) VALUES (1, 0, '', 0, '')").run()
  }
  const s = { keychain, db, audit, groups: cryptoGroups(db) }
  const writeKeyIdOf = () => { const st = stateRow(db); return !st.enabled ? null : st.rotating && st.rotation_key_id ? st.rotation_key_id : st.active_key_id }
  const encodeWithKey = async (text) => {
    const keyId = writeKeyIdOf()
    if (!keyId) return { text, keyId: null }
    const material = await kcOp(keychain, 'get', keyName(keyId))
    if (!material) throw new NamedApiError('interview_crypto_key_missing', '现行内容密钥不可读：拒写密文（不自动换钥）', 503)
    return { text: interviewCodec(material).encrypt(text, keyId), keyId }
  }
  const decodeText = async (text) => {
    const env = interviewEnvelope(text)
    if (!env) return text
    const material = await kcOp(keychain, 'get', keyName(env.key_id))
    if (material === null || material === undefined) throw new NamedApiError('interview_crypto_key_missing', '内容密钥不可读（keychain 丢失或未解锁）：按 key_id 拒读，不返回空内容', 503)
    try { return interviewCodec(material).decrypt(env) }
    catch { throw new NamedApiError('interview_crypto_tampered', '密文校验失败（被篡改或密钥不符）：拒读，不返回空内容', 422) }
  }
  const rotate = (opts) => rotateCrypto(s, opts)
  return {
    encodeText: async (text) => (await encodeWithKey(text)).text,
    encodeWithKey, writeKeyIdOf, decodeText,
    enable: (opts) => enableCrypto(s, opts),
    rotate, rotateContentKey: rotate,
    status: () => cryptoStatus(s),
    enabled: () => !!stateRow(db).enabled,
  }
}
