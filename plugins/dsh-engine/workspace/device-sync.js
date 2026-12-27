/**
 * Juscite workspace — 个人多设备同步协调服务（P14-W53 / A0495）。
 *
 * 通过隐藏 Node 子进程（windowsHide:true、最小 env 白名单）驱动 ./upstream/device-sync/worker.mjs
 * JSON-lines 协议；群秘密存 keychain（'workspace.devicesync.groupkey'），UI 只显示 SHA-256 指纹；
 * 默认关闭、零监听、零后台轮次；变更主力须 CAS 且显式确认未上传原件/停旧主任务。
 */
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { nowIso, sha256Hex } from './lib/shared.js'
import { openSqlite } from './infra/common.js'
import { workspaceError } from './infra/auth/utils.js'

const GROUP_KEY_NAME = 'workspace.devicesync.groupkey'
const WORKER_PATH = join(dirname(fileURLToPath(import.meta.url)), 'upstream', 'device-sync', 'worker.mjs')
const ENV_ALLOWLIST = ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']

const SYNC_SCHEMA = `
  CREATE TABLE IF NOT EXISTS sync_group(
    id TEXT PRIMARY KEY, groupId TEXT NOT NULL, groupName TEXT NOT NULL,
    deviceId TEXT NOT NULL, deviceName TEXT NOT NULL, primaryDeviceId TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0, bindHost TEXT NOT NULL DEFAULT '127.0.0.1',
    pairingCodeHash TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1, updatedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sync_rounds(
    id TEXT PRIMARY KEY, roundNo INTEGER NOT NULL, status TEXT NOT NULL,
    startedAt TEXT NOT NULL, endedAt TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS sync_conflicts(
    id TEXT PRIMARY KEY, entityId TEXT NOT NULL, kind TEXT NOT NULL,
    localSnapshot TEXT NOT NULL, remoteSnapshot TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_merge', createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sync_pending_sources(
    documentId TEXT PRIMARY KEY, uploadedAt TEXT NOT NULL DEFAULT ''
  );
`

const makePairingCode = () => randomBytes(12).toString('hex').toUpperCase().match(/.{1,4}/g).join('-')
const safeEnv = () => Object.fromEntries(ENV_ALLOWLIST.filter((k) => process.env[k]).map((k) => [k, process.env[k]]))

function readGroup(s) {
  try {
    const row = s.db.prepare("SELECT * FROM sync_group WHERE id='default'").get()
    return row ? { ...row, enabled: Boolean(row.enabled) } : null
  } catch {
    s.identityCorrupted = true
    return null
  }
}

function isAutomationOwner(s) {
  if (s.identityCorrupted) return false
  const group = readGroup(s)
  if (!group || !group.enabled) return true
  return Boolean(group.primaryDeviceId) && group.primaryDeviceId === group.deviceId
}

async function ensureSecret(s) {
  if (s.keychain && typeof s.keychain.get === 'function') {
    const existing = await s.keychain.get(GROUP_KEY_NAME)
    if (existing) return existing
    const created = randomBytes(32).toString('hex')
    await s.keychain.set(GROUP_KEY_NAME, created)
    return created
  }
  return sha256Hex(resolve(s.dataDir))
}

function sendWorker(s, op, payload = {}, timeoutMs = 15_000) {
  if (!s.child || s.child.killed) throw workspaceError('同步工作进程未启动', 'worker_not_running', 503)
  const id = ++s.reqSeq
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      s.pending.delete(id)
      rejectPromise(workspaceError(`同步工作进程请求超时（${op}）`, 'worker_timeout', 504))
    }, timeoutMs)
    s.pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer })
    s.child.stdin.write(JSON.stringify({ id, op, ...payload }) + '\n')
  })
}

async function startWorker(s) {
  if (s.child && !s.child.killed) return s.child
  s.child = spawn(process.execPath, [WORKER_PATH], { windowsHide: true, env: safeEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
  s.rl = createInterface({ input: s.child.stdout, crlfDelay: Infinity })
  s.rl.on('line', (line) => {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    const entry = s.pending.get(msg.id)
    if (!entry) return
    clearTimeout(entry.timer)
    s.pending.delete(msg.id)
    if (msg.ok === false) entry.reject(workspaceError(msg.error || 'worker error', msg.code || 'worker_error', 400))
    else entry.resolve(msg)
  })
  s.child.on('exit', () => {
    for (const [, entry] of s.pending) {
      clearTimeout(entry.timer)
      entry.reject(workspaceError('同步工作进程已退出', 'worker_exited', 503))
    }
    s.pending.clear()
    s.child = null
    s.rl = null
  })
  return s.child
}

async function stopWorker(s) {
  if (!s.child) return { ok: true, stopped: true }
  const proc = s.child
  try { await sendWorker(s, 'shutdown', {}, 3000) } catch { try { proc.kill() } catch {} }
  if (proc.exitCode === null) {
    await new Promise((done) => {
      const t = setTimeout(() => { try { proc.kill() } catch {} done() }, 1500)
      proc.once('exit', () => { clearTimeout(t); done() })
    })
  }
  s.child = null
  s.rl = null
  return { ok: true, stopped: true }
}

async function configureGroup(s, {
  groupId = `grp_${randomUUID().slice(0, 8)}`,
  groupName = '我的个人设备组',
  deviceId = `dev_${randomUUID().slice(0, 8)}`,
  deviceName = '本机设备',
  primaryDeviceId = deviceId,
  enabled = false,
  bindHost = '127.0.0.1',
  secret = null,
} = {}) {
  if (bindHost === '0.0.0.0' || bindHost === '::') {
    throw workspaceError('禁止默认监听全部网卡；仅允许 127.0.0.1 或显式指定的私网 IP', 'bind_host_forbidden', 400)
  }
  const rawSecret = secret || await ensureSecret(s)
  if (s.keychain && secret) await s.keychain.set(GROUP_KEY_NAME, secret)
  const code = makePairingCode()
  s.db.prepare(`
    INSERT INTO sync_group(id,groupId,groupName,deviceId,deviceName,primaryDeviceId,enabled,bindHost,pairingCodeHash,revision,updatedAt)
    VALUES('default',?,?,?,?,?,?,?,?,1,?)
    ON CONFLICT(id) DO UPDATE SET
      groupId=excluded.groupId,groupName=excluded.groupName,deviceId=excluded.deviceId,
      deviceName=excluded.deviceName,primaryDeviceId=excluded.primaryDeviceId,enabled=excluded.enabled,
      bindHost=excluded.bindHost,revision=revision+1,updatedAt=excluded.updatedAt
  `).run(groupId, groupName, deviceId, deviceName, primaryDeviceId, enabled ? 1 : 0, bindHost, sha256Hex(code), nowIso(s.now))
  if (enabled) {
    await startWorker(s)
    await sendWorker(s, 'configure', {
      identity: { group_id: groupId, device_id: deviceId, device_name: deviceName, primary_device_id: primaryDeviceId },
      secret: rawSecret,
      inboxRoot: join(resolve(s.dataDir), 'device_sync', 'source_inbox'),
      targetRoot: join(resolve(s.dataDir), 'device_sync', 'received'),
    })
  } else {
    await stopWorker(s)
  }
  return { ok: true, group: syncStatus(s), pairingCode: code, keyFingerprint: sha256Hex(rawSecret).slice(0, 16) }
}

function consumeAndRotatePairingCode(s, submittedCode) {
  const row = readGroup(s)
  if (!row) throw workspaceError('尚未配置个人设备组', 'sync_group_missing', 404)
  const incomingHash = sha256Hex(String(submittedCode ?? '').trim().toUpperCase())
  if (!row.pairingCodeHash || incomingHash !== row.pairingCodeHash) {
    throw workspaceError('配对口令无效或已轮换', 'pairing_code_invalid', 403)
  }
  const nextCode = makePairingCode()
  const upd = s.db.prepare("UPDATE sync_group SET pairingCodeHash=?,revision=revision+1,updatedAt=? WHERE id='default' AND pairingCodeHash=?")
    .run(sha256Hex(nextCode), nowIso(s.now), row.pairingCodeHash)
  if (upd.changes !== 1) throw workspaceError('配对口令已被并发消费', 'pairing_code_used', 409)
  return { ok: true, rotated: true, nextPairingCode: nextCode }
}

function changePrimary(s, nextPrimaryDeviceId, { expectedRevision, confirmPendingSources = false, confirmStopOldPrimary = false } = {}) {
  const row = readGroup(s)
  if (!row) throw workspaceError('尚未配置个人设备组', 'sync_group_missing', 404)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== row.revision) {
    throw workspaceError('主力设备已被另一窗口修改（CAS 冲突）', 'primary_cas_conflict', 409)
  }
  const pendingSources = s.db.prepare("SELECT documentId FROM sync_pending_sources WHERE uploadedAt=''").all().map((r) => r.documentId)
  if (pendingSources.length > 0 && (!confirmPendingSources || !confirmStopOldPrimary)) {
    return {
      ok: false, needsConfirmation: true, code: 'primary_change_requires_confirmation', pendingSources,
      message: '存在未上传原件；须先停旧主任务并显式确认后才可变更主力设备，绝不自动抢主。',
    }
  }
  const upd = s.db.prepare("UPDATE sync_group SET primaryDeviceId=?,revision=revision+1,updatedAt=? WHERE id='default' AND revision=?")
    .run(String(nextPrimaryDeviceId), nowIso(s.now), expectedRevision)
  if (upd.changes !== 1) throw workspaceError('主力变更并发冲突', 'primary_cas_conflict', 409)
  return { ok: true, primaryDeviceId: String(nextPrimaryDeviceId), revision: row.revision + 1 }
}

function recordConflict(s, conflict) {
  s.db.prepare(`
    INSERT OR IGNORE INTO sync_conflicts(id,entityId,kind,localSnapshot,remoteSnapshot,status,createdAt)
    VALUES(?,?,?,?,?,?,?)
  `).run(conflict.id, conflict.entity_id, conflict.kind, JSON.stringify(conflict.local_snapshot), JSON.stringify(conflict.remote_snapshot), conflict.status || 'pending_merge', nowIso(s.now))
}

function syncStatus(s) {
  const row = readGroup(s)
  const conflicts = s.db.prepare('SELECT id,entityId,kind,status,createdAt FROM sync_conflicts ORDER BY createdAt DESC').all()
  const rounds = s.db.prepare('SELECT * FROM sync_rounds ORDER BY roundNo DESC LIMIT 20').all()
  if (!row) return { configured: false, enabled: false, running: Boolean(s.child), isAutomationOwner: isAutomationOwner(s), conflicts, rounds }
  return {
    configured: true, enabled: row.enabled, running: Boolean(s.child),
    groupId: row.groupId, groupName: row.groupName, deviceId: row.deviceId, deviceName: row.deviceName,
    primaryDeviceId: row.primaryDeviceId, isPrimary: row.primaryDeviceId === row.deviceId,
    bindHost: row.bindHost, revision: row.revision, isAutomationOwner: isAutomationOwner(s), conflicts, rounds,
  }
}

export function createDeviceSyncService({ dataDir, keychain = null, accessService = null, now = () => Date.now() } = {}) {
  const db = openSqlite(join(resolve(dataDir), 'modules', 'device-sync.sqlite'))
  db.exec(SYNC_SCHEMA)
  const s = { db, dataDir, keychain, accessService, now, child: null, rl: null, reqSeq: 0, pending: new Map(), identityCorrupted: false }
  return {
    configureGroup: (opts) => configureGroup(s, opts),
    startWorker: () => startWorker(s),
    sendWorker: (op, payload, timeoutMs) => sendWorker(s, op, payload, timeoutMs),
    stop: () => stopWorker(s),
    consumeAndRotatePairingCode: (code) => consumeAndRotatePairingCode(s, code),
    changePrimary: (nextId, opts) => changePrimary(s, nextId, opts),
    recordConflict: (c) => recordConflict(s, c),
    isAutomationOwner: () => isAutomationOwner(s),
    simulateCorruptIdentity: (corrupt = true) => { s.identityCorrupted = Boolean(corrupt) },
    status: () => syncStatus(s),
    close: () => { void stopWorker(s); try { s.db.close() } catch {} },
  }
}
