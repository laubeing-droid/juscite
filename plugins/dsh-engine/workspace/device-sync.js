/**
 * Juscite workspace — 个人多设备同步协调服务（P14-W53 / A0495）。
 *
 * 按 2026-12-14 主审改口：通过隐藏 Node 26 子进程（windowsHide:true、最小 env 白名单，
 * 同 backup.js:313-321 样式）驱动 ./upstream/case-ref-device-sync/worker.mjs JSON-lines 协议；
 * 群秘密存 keychain（'workspace.devicesync.groupkey'），UI 只显示 SHA-256 指纹；
 * 默认关闭、零监听、零后台轮次；变更主力须 CAS 且显式确认未上传原件/停旧主任务。
 */

import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const GROUP_KEY_NAME = 'workspace.devicesync.groupkey'
const WORKER_PATH = join(dirname(fileURLToPath(import.meta.url)), 'upstream', 'case-ref-device-sync', 'worker.mjs')

const sha256 = (s) => createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex')
const makePairingCode = () => {
  const raw = randomBytes(12).toString('hex').toUpperCase()
  return raw.match(/.{1,4}/g).join('-')
}

function syncError(message, code = 'device_sync_error', status = 400) {
  const err = new Error(message)
  err.code = code
  err.workspaceStatus = status
  return err
}

function safeEnv() {
  const out = {}
  for (const k of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) {
    if (process.env[k]) out[k] = process.env[k]
  }
  return out
}

export function createDeviceSyncService({ dataDir, keychain = null, accessService = null, now = () => Date.now() } = {}) {
  const modulesDir = join(resolve(dataDir), 'modules')
  mkdirSync(modulesDir, { recursive: true })
  const dbPath = join(modulesDir, 'device-sync.sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_group(
      id TEXT PRIMARY KEY,
      groupId TEXT NOT NULL,
      groupName TEXT NOT NULL,
      deviceId TEXT NOT NULL,
      deviceName TEXT NOT NULL,
      primaryDeviceId TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      bindHost TEXT NOT NULL DEFAULT '127.0.0.1',
      pairingCodeHash TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_rounds(
      id TEXT PRIMARY KEY,
      roundNo INTEGER NOT NULL,
      status TEXT NOT NULL,
      startedAt TEXT NOT NULL,
      endedAt TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS sync_conflicts(
      id TEXT PRIMARY KEY,
      entityId TEXT NOT NULL,
      kind TEXT NOT NULL,
      localSnapshot TEXT NOT NULL,
      remoteSnapshot TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_merge',
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_pending_sources(
      documentId TEXT PRIMARY KEY,
      uploadedAt TEXT NOT NULL DEFAULT ''
    );
  `)

  let child = null
  let rl = null
  let reqSeq = 0
  let pending = new Map()
  let identityCorrupted = false

  function readGroup() {
    try {
      const row = db.prepare("SELECT * FROM sync_group WHERE id='default'").get()
      return row ? { ...row, enabled: Boolean(row.enabled) } : null
    } catch {
      identityCorrupted = true
      return null
    }
  }

  // 身份读失败在已启同步时必须返回 false（暂停对外推送而非双发）
  function isAutomationOwner() {
    if (identityCorrupted) return false
    const group = readGroup()
    if (!group || !group.enabled) return true
    return Boolean(group.primaryDeviceId) && group.primaryDeviceId === group.deviceId
  }

  function simulateCorruptIdentity(corrupt = true) {
    identityCorrupted = Boolean(corrupt)
  }

  async function ensureSecret() {
    if (keychain && typeof keychain.get === 'function') {
      const existing = await keychain.get(GROUP_KEY_NAME)
      if (existing) return existing
      const created = randomBytes(32).toString('hex')
      await keychain.set(GROUP_KEY_NAME, created)
      return created
    }
    return sha256(resolve(dataDir))
  }

  function sendWorker(op, payload = {}, timeoutMs = 15_000) {
    if (!child || child.killed) throw syncError('同步工作进程未启动', 'worker_not_running', 503)
    const id = ++reqSeq
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        rejectPromise(syncError(`同步工作进程请求超时（${op}）`, 'worker_timeout', 504))
      }, timeoutMs)
      pending.set(id, { resolve: resolvePromise, reject: rejectPromise, timer })
      child.stdin.write(JSON.stringify({ id, op, ...payload }) + '\n')
    })
  }

  async function startWorker() {
    if (child && !child.killed) return child
    child = spawn(process.execPath, [WORKER_PATH], {
      windowsHide: true,
      env: safeEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
    rl.on('line', (line) => {
      let msg
      try { msg = JSON.parse(line) } catch { return }
      const entry = pending.get(msg.id)
      if (!entry) return
      clearTimeout(entry.timer)
      pending.delete(msg.id)
      if (msg.ok === false) entry.reject(syncError(msg.error || 'worker error', msg.code || 'worker_error', 400))
      else entry.resolve(msg)
    })
    child.on('exit', () => {
      for (const [, entry] of pending) {
        clearTimeout(entry.timer)
        entry.reject(syncError('同步工作进程已退出', 'worker_exited', 503))
      }
      pending.clear()
      child = null
      rl = null
    })
    return child
  }

  async function stop() {
    if (!child) return { ok: true, stopped: true }
    const proc = child
    try { await sendWorker('shutdown', {}, 3000) } catch { try { proc.kill() } catch {} }
    if (proc.exitCode === null) {
      await new Promise((done) => {
        const t = setTimeout(() => { try { proc.kill() } catch {} done() }, 1500)
        proc.once('exit', () => { clearTimeout(t); done() })
      })
    }
    child = null
    rl = null
    return { ok: true, stopped: true }
  }

  async function configureGroup({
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
      throw syncError('禁止默认监听全部网卡；仅允许 127.0.0.1 或显式指定的私网 IP', 'bind_host_forbidden', 400)
    }
    const rawSecret = secret || await ensureSecret()
    if (keychain && secret) await keychain.set(GROUP_KEY_NAME, secret)
    const code = makePairingCode()
    const ts = new Date(now()).toISOString()
    db.prepare(`
      INSERT INTO sync_group(id,groupId,groupName,deviceId,deviceName,primaryDeviceId,enabled,bindHost,pairingCodeHash,revision,updatedAt)
      VALUES('default',?,?,?,?,?,?,?,?,1,?)
      ON CONFLICT(id) DO UPDATE SET
        groupId=excluded.groupId,groupName=excluded.groupName,deviceId=excluded.deviceId,
        deviceName=excluded.deviceName,primaryDeviceId=excluded.primaryDeviceId,enabled=excluded.enabled,
        bindHost=excluded.bindHost,revision=revision+1,updatedAt=excluded.updatedAt
    `).run(groupId, groupName, deviceId, deviceName, primaryDeviceId, enabled ? 1 : 0, bindHost, sha256(code), ts)
    if (enabled) {
      await startWorker()
      await sendWorker('configure', {
        identity: { group_id: groupId, device_id: deviceId, device_name: deviceName, primary_device_id: primaryDeviceId },
        secret: rawSecret,
        inboxRoot: join(resolve(dataDir), 'device_sync', 'source_inbox'),
        targetRoot: join(resolve(dataDir), 'device_sync', 'received'),
      })
    } else {
      await stop()
    }
    return { ok: true, group: status(), pairingCode: code, keyFingerprint: sha256(rawSecret).slice(0, 16) }
  }

  function consumeAndRotatePairingCode(submittedCode) {
    const row = readGroup()
    if (!row) throw syncError('尚未配置个人设备组', 'sync_group_missing', 404)
    const incomingHash = sha256(String(submittedCode ?? '').trim().toUpperCase())
    if (!row.pairingCodeHash || incomingHash !== row.pairingCodeHash) {
      throw syncError('配对口令无效或已轮换', 'pairing_code_invalid', 403)
    }
    const nextCode = makePairingCode()
    const ts = new Date(now()).toISOString()
    const upd = db.prepare("UPDATE sync_group SET pairingCodeHash=?,revision=revision+1,updatedAt=? WHERE id='default' AND pairingCodeHash=?")
      .run(sha256(nextCode), ts, row.pairingCodeHash)
    if (upd.changes !== 1) throw syncError('配对口令已被并发消费', 'pairing_code_used', 409)
    return { ok: true, rotated: true, nextPairingCode: nextCode }
  }

  function changePrimary(nextPrimaryDeviceId, { expectedRevision, confirmPendingSources = false, confirmStopOldPrimary = false } = {}) {
    const row = readGroup()
    if (!row) throw syncError('尚未配置个人设备组', 'sync_group_missing', 404)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== row.revision) {
      throw syncError('主力设备已被另一窗口修改（CAS 冲突）', 'primary_cas_conflict', 409)
    }
    const pendingSources = db.prepare("SELECT documentId FROM sync_pending_sources WHERE uploadedAt=''").all().map((r) => r.documentId)
    if (pendingSources.length > 0 && (!confirmPendingSources || !confirmStopOldPrimary)) {
      return {
        ok: false,
        needsConfirmation: true,
        code: 'primary_change_requires_confirmation',
        pendingSources,
        message: '存在未上传原件；须先停旧主任务并显式确认后才可变更主力设备，绝不自动抢主。',
      }
    }
    const ts = new Date(now()).toISOString()
    const upd = db.prepare("UPDATE sync_group SET primaryDeviceId=?,revision=revision+1,updatedAt=? WHERE id='default' AND revision=?")
      .run(String(nextPrimaryDeviceId), ts, expectedRevision)
    if (upd.changes !== 1) throw syncError('主力变更并发冲突', 'primary_cas_conflict', 409)
    return { ok: true, primaryDeviceId: String(nextPrimaryDeviceId), revision: row.revision + 1 }
  }

  function recordConflict(conflict) {
    const ts = new Date(now()).toISOString()
    db.prepare(`
      INSERT OR IGNORE INTO sync_conflicts(id,entityId,kind,localSnapshot,remoteSnapshot,status,createdAt)
      VALUES(?,?,?,?,?,?,?)
    `).run(conflict.id, conflict.entity_id, conflict.kind, JSON.stringify(conflict.local_snapshot), JSON.stringify(conflict.remote_snapshot), conflict.status || 'pending_merge', ts)
  }

  function status() {
    const row = readGroup()
    const conflicts = db.prepare('SELECT id,entityId,kind,status,createdAt FROM sync_conflicts ORDER BY createdAt DESC').all()
    const rounds = db.prepare('SELECT * FROM sync_rounds ORDER BY roundNo DESC LIMIT 20').all()
    if (!row) {
      return { configured: false, enabled: false, running: Boolean(child), isAutomationOwner: isAutomationOwner(), conflicts, rounds }
    }
    // UI 只显示脱敏信息，严禁返回 secret 或明文 pairingCodeHash
    return {
      configured: true,
      enabled: row.enabled,
      running: Boolean(child),
      groupId: row.groupId,
      groupName: row.groupName,
      deviceId: row.deviceId,
      deviceName: row.deviceName,
      primaryDeviceId: row.primaryDeviceId,
      isPrimary: row.primaryDeviceId === row.deviceId,
      bindHost: row.bindHost,
      revision: row.revision,
      isAutomationOwner: isAutomationOwner(),
      conflicts,
      rounds,
    }
  }

  function close() {
    void stop()
    try { db.close() } catch {}
  }

  return {
    configureGroup,
    startWorker,
    sendWorker,
    stop,
    consumeAndRotatePairingCode,
    changePrimary,
    recordConflict,
    isAutomationOwner,
    simulateCorruptIdentity,
    status,
    close,
  }
}
