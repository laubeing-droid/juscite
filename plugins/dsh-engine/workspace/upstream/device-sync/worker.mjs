/**
 * Juscite workspace — 个人多设备同步 Node 26 隐藏子进程工作器（P14-W53 / A0495）。
 *
 * 按 2026-12-14 主审改口：随包 Node 26 隐藏子进程、JSON-lines 协议、真实 XChaCha20-Poly1305
 * （标准 HChaCha20 密钥派生 + Node 26 内置 chacha20-poly1305 AEAD，零外部依赖）。
 * 保持 TabularRef src-tauri/src/device_sync 全部核心算法语义（四处主力/副约束、2MiB 分块续传、
 * .part 截断恢复、SHA-256 校验、冲突 packet、墓碑遇编辑保编辑、DTO 剔除绝对路径与密钥）。
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import {
  closeSync,
  existsSync,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
  copyFileSync,
} from 'node:fs'
import { basename, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const CHUNK_BYTES = 2 * 1024 * 1024
const AAD_PREFIX = 'juscite-device-sync-v1'
const FORBIDDEN_DTO_KEYS = new Set([
  'source_folder', 'source_path', 'extracted_text_path', 'id_doc_path',
  'case_report_path', 'risk_assessment_path', 'deep_dive_report_path', 'full_report_path',
  'api_key', 'apiKey', 'apikey', 'token', 'secret', 'password', 'group_secret', 'groupSecret',
  'authorization', 'cookie',
])

// ---- 标准 HChaCha20（draft-irtf-cfrg-xchacha §2.2）+ Node 26 内置 chacha20-poly1305 ----

function rotl32(v, n) {
  return ((v << n) | (v >>> (32 - n))) >>> 0
}

function quarterRound(s, a, b, c, d) {
  s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl32(s[d] ^ s[a], 16)
  s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl32(s[b] ^ s[c], 12)
  s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl32(s[d] ^ s[a], 8)
  s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl32(s[b] ^ s[c], 7)
}

export function hchacha20(key32, nonce16) {
  if (key32.length !== 32 || nonce16.length !== 16) throw new Error('hchacha20 requires 32-byte key and 16-byte nonce')
  const s = new Uint32Array(16)
  s[0] = 0x61707865; s[1] = 0x3320646e; s[2] = 0x79622d32; s[3] = 0x6b206574
  for (let i = 0; i < 8; i++) s[4 + i] = key32.readUInt32LE(i * 4)
  for (let i = 0; i < 4; i++) s[12 + i] = nonce16.readUInt32LE(i * 4)
  for (let i = 0; i < 10; i++) {
    quarterRound(s, 0, 4, 8, 12); quarterRound(s, 1, 5, 9, 13); quarterRound(s, 2, 6, 10, 14); quarterRound(s, 3, 7, 11, 15)
    quarterRound(s, 0, 5, 10, 15); quarterRound(s, 1, 6, 11, 12); quarterRound(s, 2, 7, 8, 13); quarterRound(s, 3, 4, 9, 14)
  }
  const out = Buffer.allocUnsafe(32)
  for (let i = 0; i < 4; i++) out.writeUInt32LE(s[i], i * 4)
  for (let i = 0; i < 4; i++) out.writeUInt32LE(s[12 + i], 16 + i * 4)
  return out
}

function keyFromSecret(secret) {
  return createHash('sha256').update(String(secret ?? '').trim(), 'utf8').digest()
}

function makeAad(groupId, deviceId) {
  return Buffer.from(`${AAD_PREFIX}\0${groupId}\0${deviceId}`, 'utf8')
}

export function encryptEnvelope(secret, groupId, deviceId, value, fixedNonce = null) {
  const key = keyFromSecret(secret)
  const nonce = fixedNonce ? Buffer.from(fixedNonce) : randomBytes(24)
  if (nonce.length !== 24) throw new Error('XChaCha20 nonce must be 24 bytes')
  const subKey = hchacha20(key, nonce.subarray(0, 16))
  const subNonce = Buffer.alloc(12)
  nonce.subarray(16, 24).copy(subNonce, 4)
  const plain = Buffer.from(JSON.stringify(value), 'utf8')
  const cipher = createCipheriv('chacha20-poly1305', subKey, subNonce, { authTagLength: 16 })
  cipher.setAAD(makeAad(groupId, deviceId))
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    group_id: String(groupId),
    device_id: String(deviceId),
    nonce: nonce.toString('base64'),
    ciphertext: Buffer.concat([encrypted, tag]).toString('base64'),
  }
}

export function decryptEnvelope(secret, env, { expectedGroupId = null, expectedDeviceId = null } = {}) {
  if (!env || typeof env !== 'object') throw new Error('同步信封无效')
  if (expectedGroupId && env.group_id !== expectedGroupId) throw new Error('设备组不一致（拒绝解密）')
  if (expectedDeviceId && env.device_id !== expectedDeviceId) throw new Error('源设备身份不一致（拒绝解密）')
  const nonce = Buffer.from(String(env.nonce ?? ''), 'base64')
  if (nonce.length !== 24) throw new Error('同步消息 nonce 长度无效')
  const raw = Buffer.from(String(env.ciphertext ?? ''), 'base64')
  if (raw.length < 16) throw new Error('同步消息正文无效')
  const encrypted = raw.subarray(0, raw.length - 16)
  const tag = raw.subarray(raw.length - 16)
  const key = keyFromSecret(secret)
  const subKey = hchacha20(key, nonce.subarray(0, 16))
  const subNonce = Buffer.alloc(12)
  nonce.subarray(16, 24).copy(subNonce, 4)
  const decipher = createDecipheriv('chacha20-poly1305', subKey, subNonce, { authTagLength: 16 })
  decipher.setAAD(makeAad(env.group_id, env.device_id))
  decipher.setAuthTag(tag)
  try {
    const plain = Buffer.concat([decipher.update(encrypted), decipher.final()])
    return JSON.parse(plain.toString('utf8'))
  } catch {
    throw new Error('同步消息认证失败（设备密钥不一致或数据被篡改）')
  }
}

// ---- 路径安全与 DTO 脱敏 ----

export function safeRelativePath(relPath, fallback = 'untitled') {
  const raw = String(relPath ?? '').trim()
  if (!raw) return fallback.replace(/[<>:"/\\|?*\0]/g, '_')
  if (raw.includes('\0') || isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith('/') || raw.startsWith('\\')) {
    throw new Error(`越界绝对远端路径被拒绝：${raw}`)
  }
  const normalized = normalize(raw).replace(/\\/g, '/')
  const parts = normalized.split('/')
  if (parts.some((p) => p === '..' || p === '')) {
    throw new Error(`越界相对路径被拒绝：${raw}`)
  }
  return parts.map((p) => p.replace(/[<>:"/\\|?*\0]/g, '_').slice(0, 120)).join('/')
}

export function isInsideRoot(targetPath, rootPath) {
  const t = resolve(targetPath)
  const r = resolve(rootPath)
  const rel = relative(r, t)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export function stripSensitiveDto(obj) {
  if (obj === null || typeof obj !== 'object') return obj
  if (Array.isArray(obj)) return obj.map(stripSensitiveDto)
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_DTO_KEYS.has(k)) continue
    if (typeof v === 'string' && (/^[A-Za-z]:\\/.test(v) || /^\/(Users|home|var|etc|tmp|mnt|opt)\//.test(v))) {
      continue
    }
    out[k] = stripSensitiveDto(v)
  }
  return out
}

export function sha256File(filePath) {
  const fd = openSync(filePath, 'r')
  const hash = createHash('sha256')
  const buf = Buffer.allocUnsafe(256 * 1024)
  try {
    let read
    while ((read = readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(read === buf.length ? buf : buf.subarray(0, read))
    }
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

// ---- 四处主力/副约束 + 2MiB 分块续传与同名保留 ----

export function buildCandidates(identity, items = []) {
  // 约束 1：主力设备始终返回空数组（绝不向外分发原件）
  if (identity.primary_device_id === identity.device_id) return []
  const out = []
  for (const item of items) {
    if (!item || !item.localPath || !item.rootPath) continue
    if (!isInsideRoot(item.localPath, item.rootPath)) continue
    if (!existsSync(item.localPath)) continue
    const stat = statSync(item.localPath)
    if (!stat.isFile()) continue
    const contentHash = item.contentHash || sha256File(item.localPath)
    const rel = safeRelativePath(relative(resolve(item.rootPath), resolve(item.localPath)).replace(/\\/g, '/'), item.filename)
    out.push({
      summary: stripSensitiveDto({
        document_id: String(item.documentId),
        case_sync_key: String(item.caseSyncKey || 'default'),
        filename: basename(item.filename || item.localPath),
        relative_path: rel,
        content_hash: contentHash,
        size_bytes: stat.size,
        origin_device_id: identity.device_id,
        origin_device_name: identity.device_name || identity.device_id,
      }),
      localPath: item.localPath,
    })
  }
  return out
}

export function planNeeds(identity, incoming = [], { completedMap = {}, inboxMap = {} } = {}) {
  // 约束 2：仅主力设备返回 needs；副设备始终返回空数组
  if (identity.primary_device_id !== identity.device_id) return []
  const needs = []
  for (const summary of incoming) {
    const done = completedMap[summary.document_id]
    if (done && done.content_hash === summary.content_hash && done.path && existsSync(done.path)) {
      continue
    }
    const partial = inboxMap[summary.document_id]
    let offset = 0
    if (partial && partial.content_hash === summary.content_hash && partial.temp_path && existsSync(partial.temp_path)) {
      const size = statSync(partial.temp_path).size
      const dbBytes = Math.max(0, Number(partial.received_bytes || 0))
      offset = Math.min(size, dbBytes)
    }
    needs.push({
      source: { document_id: summary.document_id, content_hash: summary.content_hash },
      offset,
    })
  }
  return needs
}

export function readChunk(localPath, summary, offset) {
  const safeOffset = Math.max(0, Number(offset || 0))
  if (safeOffset > summary.size_bytes) throw new Error('源文件断点超过文件大小')
  const len = Math.min(CHUNK_BYTES, summary.size_bytes - safeOffset)
  const buf = Buffer.allocUnsafe(len)
  const fd = openSync(localPath, 'r')
  try {
    readSync(fd, buf, 0, len, safeOffset)
  } finally {
    closeSync(fd)
  }
  return { summary: stripSensitiveDto(summary), offset: safeOffset, data_base64: buf.toString('base64') }
}

function collisionSafeTarget(desiredPath, summary) {
  if (!existsSync(desiredPath)) return desiredPath
  if (statSync(desiredPath).isFile() && sha256File(desiredPath) === summary.content_hash) return desiredPath
  const ext = extname(desiredPath)
  const stem = basename(desiredPath, ext)
  const dir = desiredPath.slice(0, desiredPath.length - basename(desiredPath).length)
  const safeOrigin = String(summary.origin_device_name || summary.origin_device_id).replace(/[<>:"/\\|?*\0]/g, '_').slice(0, 24)
  const suffix = `${stem}（来自${safeOrigin}-${summary.content_hash.slice(0, 8)}-${String(summary.document_id).slice(0, 8)}）${ext}`
  return join(dir, suffix)
}

export function applyChunks(identity, chunks = [], { inboxRoot, targetRoot, inboxMap = {}, completedMap = {} } = {}) {
  // 约束 3：仅主力设备可接收源文件
  if (identity.primary_device_id !== identity.device_id && chunks.length > 0) {
    throw new Error('只有主力设备可以接收源文件')
  }
  const report = { completed: [], acceptedBytes: 0, errors: [], inboxUpdates: [], completedUpdates: [] }
  mkdirSync(inboxRoot, { recursive: true })
  mkdirSync(targetRoot, { recursive: true })

  for (const chunk of chunks) {
    const summary = chunk.summary
    if (!/^[0-9a-f]{64}$/i.test(String(summary?.content_hash ?? ''))) {
      report.errors.push('源文件哈希格式无效'); continue
    }
    if (summary.origin_device_id === identity.device_id) {
      report.errors.push('主力设备不会向自己归集源文件'); continue
    }
    let relPath
    try { relPath = safeRelativePath(summary.relative_path, summary.filename) } catch (e) { report.errors.push(e.message); continue }
    const data = Buffer.from(String(chunk.data_base64 ?? ''), 'base64')
    if (data.length > CHUNK_BYTES) { report.errors.push('源文件分块超过 2MiB 限制'); continue }
    const offset = Number(chunk.offset || 0)
    if (offset + data.length > summary.size_bytes) { report.errors.push('源文件分块越界'); continue }

    const partName = `${String(summary.document_id).replace(/[^A-Za-z0-9._-]/g, '_')}-${summary.content_hash.slice(0, 12)}.part`
    const tempPath = join(inboxRoot, partName)
    if (!isInsideRoot(tempPath, inboxRoot)) { report.errors.push('暂存路径越界'); continue }

    // 恢复时先截断到已确认偏移，再追加（防脏尾）
    const prev = inboxMap[summary.document_id]
    const confirmed = prev && prev.content_hash === summary.content_hash ? Math.min(Number(prev.received_bytes || 0), existsSync(tempPath) ? statSync(tempPath).size : 0) : 0
    const writeOffset = Math.min(offset, confirmed)
    const fd = openSync(tempPath, existsSync(tempPath) ? 'r+' : 'w+')
    try {
      const actualSize = fstatSync(fd).size
      if (actualSize > writeOffset) ftruncateSync(fd, writeOffset)
      writeSync(fd, data, 0, data.length, writeOffset)
    } finally {
      closeSync(fd)
    }
    const receivedBytes = writeOffset + data.length
    report.acceptedBytes += data.length
    inboxMap[summary.document_id] = { document_id: summary.document_id, content_hash: summary.content_hash, received_bytes: receivedBytes, temp_path: tempPath }
    report.inboxUpdates.push({ ...inboxMap[summary.document_id] })

    if (receivedBytes === summary.size_bytes) {
      const actualHash = sha256File(tempPath)
      if (actualHash !== summary.content_hash) {
        report.errors.push(`源文件完整性校验失败：${summary.document_id}`)
        continue
      }
      const desired = join(targetRoot, relPath)
      if (!isInsideRoot(desired, targetRoot)) { report.errors.push('目标路径越界'); continue }
      const existing = completedMap[summary.document_id]
      if (existing && existing.content_hash === summary.content_hash && existing.path && existsSync(existing.path)) {
        rmSync(tempPath, { force: true })
        delete inboxMap[summary.document_id]
        report.completed.push({ document_id: summary.document_id, path: existing.path, content_hash: actualHash, deduplicated: true })
        continue
      }
      const target = collisionSafeTarget(desired, summary)
      mkdirSync(target.slice(0, target.length - basename(target).length), { recursive: true })
      try { renameSync(tempPath, target) } catch { copyFileSync(tempPath, target); rmSync(tempPath, { force: true }) }
      delete inboxMap[summary.document_id]
      const record = { document_id: summary.document_id, content_hash: actualHash, size_bytes: summary.size_bytes, path: target, origin_device_id: summary.origin_device_id }
      completedMap[summary.document_id] = record
      report.completedUpdates.push(record)
      report.completed.push({ ...record, deduplicated: false })
    }
  }
  return report
}

// ---- 逻辑记录合并与冲突 packet（墓碑遇编辑保编辑） ----

export function mergeRecordPacket(localRecord, remotePacket) {
  const remote = stripSensitiveDto(remotePacket)
  if (!localRecord) {
    return { action: 'accept', record: remote, conflict: null }
  }
  if (localRecord.content_hash === remote.content_hash) {
    return { action: 'noop', record: localRecord, conflict: null }
  }
  // 共同父版本快进（CAS 通过）
  if (remote.parent_hash && remote.parent_hash === localRecord.content_hash) {
    return { action: 'fast_forward', record: remote, conflict: null }
  }
  if (localRecord.parent_hash && localRecord.parent_hash === remote.content_hash) {
    return { action: 'keep_local', record: localRecord, conflict: null }
  }
  // 墓碑遇本地后继编辑 → 保留编辑并生成冲突记录
  const localDeleted = localRecord.deleted === true
  const remoteDeleted = remote.deleted === true
  if (remoteDeleted && !localDeleted) {
    return {
      action: 'conflict_keep_edit',
      record: localRecord,
      conflict: {
        id: `cf_${createHash('sha256').update(`${localRecord.entity_id}\0${localRecord.content_hash}\0${remote.content_hash}`).digest('hex').slice(0, 16)}`,
        entity_id: localRecord.entity_id,
        kind: 'tombstone_vs_edit',
        local_snapshot: stripSensitiveDto(localRecord),
        remote_snapshot: remote,
        status: 'pending_merge',
      },
    }
  }
  if (localDeleted && !remoteDeleted) {
    return {
      action: 'conflict_keep_edit',
      record: remote,
      conflict: {
        id: `cf_${createHash('sha256').update(`${localRecord.entity_id}\0${localRecord.content_hash}\0${remote.content_hash}`).digest('hex').slice(0, 16)}`,
        entity_id: localRecord.entity_id,
        kind: 'tombstone_vs_edit',
        local_snapshot: stripSensitiveDto(localRecord),
        remote_snapshot: remote,
        status: 'pending_merge',
      },
    }
  }
  // 双端同父并发修改 → 保双方快照待人工合并（绝不静默 remote_wins）
  return {
    action: 'conflict_pending',
    record: localRecord,
    conflict: {
      id: `cf_${createHash('sha256').update(`${localRecord.entity_id}\0${localRecord.content_hash}\0${remote.content_hash}`).digest('hex').slice(0, 16)}`,
      entity_id: localRecord.entity_id,
      kind: 'concurrent_edit',
      local_snapshot: stripSensitiveDto(localRecord),
      remote_snapshot: remote,
      status: 'pending_merge',
    },
  }
}

// ---- stdin/stdout JSON-lines 守护协议（仅直接作为子进程运行时激活） ----

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  let state = {
    identity: null,
    secret: '',
    inboxRoot: '',
    targetRoot: '',
    server: null,
    port: null,
    bindHost: null,
    inboxMap: {},
    completedMap: {},
  }
  const reply = (id, payload) => process.stdout.write(JSON.stringify({ id, ...payload }) + '\n')
  const stopListener = () => new Promise((done) => {
    if (!state.server) { state.port = null; state.bindHost = null; return done() }
    const srv = state.server
    state.server = null; state.port = null; state.bindHost = null
    try { srv.closeAllConnections?.() } catch {}
    srv.close(() => done())
  })
  const startListener = (host = '127.0.0.1', port = 0) => new Promise((done, reject) => {
    // 只允许回环或显式指定私网网卡地址，拒绝 0.0.0.0 默认广播
    const safeHost = String(host || '127.0.0.1').trim()
    if (safeHost === '0.0.0.0' || safeHost === '::') {
      return reject(new Error('禁止默认监听全部网卡；仅允许 127.0.0.1 或显式指定的私网 IP'))
    }
    const srv = createServer(async (req, res) => {
      try {
        if (req.method !== 'POST' || req.url !== '/sync/envelope') {
          res.writeHead(404, { 'content-type': 'application/json' })
          return res.end(JSON.stringify({ ok: false, error: 'not_found' }))
        }
        const chunks = []
        for await (const c of req) chunks.push(c)
        const env = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const msg = decryptEnvelope(state.secret, env, { expectedGroupId: state.identity?.group_id })
        let out = { ok: true }
        if (msg.op === 'source-list') {
          out = { ok: true, needs: planNeeds(state.identity, msg.summaries || [], { completedMap: state.completedMap, inboxMap: state.inboxMap }) }
        } else if (msg.op === 'source-chunks') {
          out = { ok: true, report: applyChunks(state.identity, msg.chunks || [], { inboxRoot: state.inboxRoot, targetRoot: state.targetRoot, inboxMap: state.inboxMap, completedMap: state.completedMap }) }
        } else if (msg.op === 'record-sync') {
          out = { ok: true, merged: mergeRecordPacket(msg.local || null, msg.remote) }
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(encryptEnvelope(state.secret, state.identity.group_id, state.identity.device_id, out)))
      } catch (error) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: error.message }))
      }
    })
    srv.once('error', reject)
    srv.listen(port, safeHost, () => {
      state.server = srv
      state.port = srv.address().port
      state.bindHost = safeHost
      done({ port: state.port, host: safeHost })
    })
  })

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', async (line) => {
    let req
    try { req = JSON.parse(line) } catch { return }
    const id = req.id ?? null
    try {
      switch (req.op) {
        case 'configure':
          state.identity = req.identity
          state.secret = String(req.secret || '')
          state.inboxRoot = req.inboxRoot || ''
          state.targetRoot = req.targetRoot || ''
          if (req.inboxMap) state.inboxMap = req.inboxMap
          if (req.completedMap) state.completedMap = req.completedMap
          reply(id, { ok: true, configured: true, isPrimary: state.identity.primary_device_id === state.identity.device_id })
          break
        case 'status':
          reply(id, { ok: true, listening: Boolean(state.server), host: state.bindHost, port: state.port, isPrimary: state.identity ? state.identity.primary_device_id === state.identity.device_id : null })
          break
        case 'start-listener': {
          await stopListener()
          const info = await startListener(req.host || '127.0.0.1', req.port || 0)
          reply(id, { ok: true, ...info })
          break
        }
        case 'stop-listener':
        case 'stop':
          await stopListener()
          reply(id, { ok: true, listening: false })
          break
        case 'build-candidates':
          reply(id, { ok: true, candidates: buildCandidates(state.identity, req.items || []) })
          break
        case 'plan-needs':
          reply(id, { ok: true, needs: planNeeds(state.identity, req.summaries || [], { completedMap: state.completedMap, inboxMap: state.inboxMap }) })
          break
        case 'apply-chunks':
          reply(id, { ok: true, report: applyChunks(state.identity, req.chunks || [], { inboxRoot: state.inboxRoot, targetRoot: state.targetRoot, inboxMap: state.inboxMap, completedMap: state.completedMap }) })
          break
        case 'encrypt':
          reply(id, { ok: true, envelope: encryptEnvelope(state.secret, state.identity.group_id, state.identity.device_id, req.payload) })
          break
        case 'decrypt':
          reply(id, { ok: true, payload: decryptEnvelope(state.secret, req.envelope, { expectedGroupId: req.expectedGroupId ?? state.identity.group_id, expectedDeviceId: req.expectedDeviceId ?? null }) })
          break
        case 'push-sources': {
          // 约束 4：sync_round 副设备仅向所指主力推送；主力不推送；副副不传
          if (state.identity.primary_device_id === state.identity.device_id) {
            reply(id, { ok: false, code: 'primary_cannot_push_sources', error: '主力设备不向外分发源文件' })
            break
          }
          if (req.targetDeviceId !== state.identity.primary_device_id) {
            reply(id, { ok: false, code: 'secondary_target_not_primary', error: '副设备只能向所指主力推送源文件，禁止副副交换' })
            break
          }
          const cands = buildCandidates(state.identity, req.items || [])
          const listEnv = encryptEnvelope(state.secret, state.identity.group_id, state.identity.device_id, {
            op: 'source-list',
            summaries: cands.map((c) => c.summary),
          })
          const listResp = await fetch(req.targetUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(listEnv), redirect: 'error' })
          const listRaw = await listResp.json()
          const listDec = decryptEnvelope(state.secret, listRaw, { expectedGroupId: state.identity.group_id, expectedDeviceId: state.identity.primary_device_id })
          const reports = []
          for (const need of listDec.needs || []) {
            const cand = cands.find((c) => c.summary.document_id === need.source.document_id && c.summary.content_hash === need.source.content_hash)
            if (!cand) continue
            let off = need.offset || 0
            while (off < cand.summary.size_bytes) {
              const chunk = readChunk(cand.localPath, cand.summary, off)
              const env = encryptEnvelope(state.secret, state.identity.group_id, state.identity.device_id, { op: 'source-chunks', chunks: [chunk] })
              const resp = await fetch(req.targetUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(env), redirect: 'error' })
              const dec = decryptEnvelope(state.secret, await resp.json(), { expectedGroupId: state.identity.group_id, expectedDeviceId: state.identity.primary_device_id })
              reports.push(dec.report)
              off += Buffer.from(chunk.data_base64, 'base64').length
              if (req.stopAfterChunks && reports.length >= req.stopAfterChunks) break
            }
          }
          reply(id, { ok: true, candidates: cands.map((c) => c.summary), needs: listDec.needs || [], reports })
          break
        }
        case 'shutdown':
          await stopListener()
          reply(id, { ok: true, shuttingDown: true })
          process.exit(0)
          break
        default:
          reply(id, { ok: false, error: `unknown op: ${req.op}` })
      }
    } catch (error) {
      reply(id, { ok: false, error: error.message })
    }
  })
}
