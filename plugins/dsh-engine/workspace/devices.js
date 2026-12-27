/**
 * Juscite workspace — 局域网/移动端设备配对与回环只读监听（P14-W53 / A0555）。
 *
 * 移动端监听显式启用后仅绑定 127.0.0.1:0（回环只读），跨设备需另有可信转发；
 * 配对码短时单用原子消费；配对设备不取得 runtime bearer；禁止任意 URL 代理、/v1 模型与 Keychain 读。
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { nowIso, sha256Hex } from './lib/shared.js'
import { openSqlite, readJsonBody } from './infra/common.js'
import { noStoreJson, opaqueToken, runTx, workspaceError } from './infra/auth/utils.js'

const makePairCode = () => randomBytes(4).toString('hex').toUpperCase()
const MOBILE_APP_HTML = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Juscite 移动端只读视图</title></head><body><h1>Juscite 只读状态页</h1><p>仅访问已授权共享材料；不持有全局令牌；跨设备需另有可信转发。</p></body></html>'

const DEVICES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS paired_devices(
    id TEXT PRIMARY KEY, label TEXT NOT NULL, tokenHash TEXT UNIQUE NOT NULL,
    scopeJson TEXT NOT NULL, expiresAt TEXT NOT NULL, lastSeenAt TEXT NOT NULL DEFAULT '',
    revokedAt TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pairing_codes(
    codeHash TEXT PRIMARY KEY, scopeJson TEXT NOT NULL,
    expiresAt TEXT NOT NULL, usedAt TEXT NOT NULL DEFAULT ''
  );
`

async function requireAdmin(accessService, request) {
  if (!accessService || typeof accessService.authorizeRequest !== 'function' || !request) return true
  const auth = await accessService.authorizeRequest(request)
  if (!auth?.ok) throw workspaceError(auth?.error || '未登录或无权管理设备', 'forbidden', auth?.status || 401)
  return true
}

function normalizeScope(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const caseIds = Array.isArray(src.caseIds) ? [...new Set(src.caseIds.map(String).filter(Boolean))] : []
  return { caseIds, readOnly: true }
}

async function beginPairing(s, scope = {}, ttlMinutes = 5, request = null) {
  await requireAdmin(s.accessService, request)
  const ttl = Number(ttlMinutes)
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > 60) throw workspaceError('配对码 TTL 须在 1–60 分钟之间', 'invalid_ttl', 400)
  const code = makePairCode()
  const expiresAt = nowIso(s.now() + ttl * 60_000)
  const cleanScope = normalizeScope(scope)
  s.db.prepare("INSERT INTO pairing_codes(codeHash,scopeJson,expiresAt,usedAt) VALUES(?,?,?,'')")
    .run(sha256Hex(code), JSON.stringify(cleanScope), expiresAt)
  return { ok: true, code, expiresAt, scope: cleanScope }
}

function claimDevice(s, code, deviceLabel = '移动设备', ttlDays = 30) {
  const trimmedCode = String(code ?? '').trim().toUpperCase()
  if (!trimmedCode) throw workspaceError('请输入配对码', 'pairing_code_required', 400)
  const codeHash = sha256Hex(trimmedCode)
  const ts = nowIso(s.now)
  return runTx(s.db, () => {
    const row = s.db.prepare('SELECT * FROM pairing_codes WHERE codeHash=?').get(codeHash)
    if (!row) throw workspaceError('配对码无效', 'pairing_code_invalid', 400)
    if (row.usedAt) throw workspaceError('配对码已被使用（单次消费）', 'pairing_code_used', 409)
    if (Date.parse(row.expiresAt) <= s.now()) throw workspaceError('配对码已过期', 'pairing_code_expired', 410)
    const upd = s.db.prepare("UPDATE pairing_codes SET usedAt=? WHERE codeHash=? AND usedAt=''").run(ts, codeHash)
    if (upd.changes !== 1) throw workspaceError('配对码并发冲突（已被消费）', 'pairing_code_used', 409)
    const id = `dev_${randomUUID().slice(0, 12)}`
    const token = opaqueToken(32)
    const expiresAt = nowIso(s.now() + Math.max(1, Number(ttlDays) || 30) * 86_400_000)
    const label = String(deviceLabel || '移动设备').trim().slice(0, 80) || '移动设备'
    s.db.prepare('INSERT INTO paired_devices(id,label,tokenHash,scopeJson,expiresAt,lastSeenAt,revokedAt,createdAt) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, label, sha256Hex(token), row.scopeJson, expiresAt, '', '', ts)
    return {
      ok: true,
      device: { id, label, scope: JSON.parse(row.scopeJson), expiresAt, createdAt: ts },
      deviceToken: token,
    }
  })
}

function authenticateDevice(s, rawToken) {
  const token = String(rawToken ?? '').trim()
  if (!token) throw workspaceError('缺少设备凭据', 'device_token_required', 401)
  const row = s.db.prepare('SELECT * FROM paired_devices WHERE tokenHash=?').get(sha256Hex(token))
  if (!row) throw workspaceError('设备凭据无效', 'device_token_invalid', 401)
  if (row.revokedAt) throw workspaceError('设备已被撤销', 'device_revoked', 401)
  if (Date.parse(row.expiresAt) <= s.now()) throw workspaceError('设备凭据已过期', 'device_expired', 401)
  const ts = nowIso(s.now)
  s.db.prepare('UPDATE paired_devices SET lastSeenAt=? WHERE id=?').run(ts, row.id)
  return { id: row.id, label: row.label, scope: JSON.parse(row.scopeJson), expiresAt: row.expiresAt, lastSeenAt: ts }
}

async function revokeDevice(s, id, request = null) {
  await requireAdmin(s.accessService, request)
  const row = s.db.prepare('SELECT * FROM paired_devices WHERE id=?').get(String(id ?? ''))
  if (!row) throw workspaceError('设备不存在', 'device_not_found', 404)
  const ts = nowIso(s.now)
  s.db.prepare('UPDATE paired_devices SET revokedAt=? WHERE id=?').run(ts, row.id)
  return { ok: true, revoked: true, id: row.id, revokedAt: ts }
}

function listDevices(s) {
  return s.db.prepare('SELECT id,label,scopeJson,expiresAt,lastSeenAt,revokedAt,createdAt FROM paired_devices ORDER BY createdAt DESC').all()
    .map((r) => ({
      id: r.id, label: r.label, scope: JSON.parse(r.scopeJson), expiresAt: r.expiresAt,
      lastSeenAt: r.lastSeenAt, revokedAt: r.revokedAt, revoked: Boolean(r.revokedAt), createdAt: r.createdAt,
    }))
}

async function stopLanListener(s) {
  if (!s.lanServer) { s.lanPort = null; return { ok: true, listening: false } }
  const srv = s.lanServer
  s.lanServer = null
  s.lanPort = null
  await new Promise((done) => {
    try { srv.closeAllConnections?.() } catch {}
    srv.close(() => done())
  })
  return { ok: true, listening: false }
}

async function handleLanRequest(s, req, res) {
  const send = (status, body, contentType = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const { pathname } = url
    if (pathname.startsWith('/v1') || pathname.includes('proxy') || pathname.includes('keychain') || url.searchParams.has('url')) {
      return send(403, { ok: false, code: 'forbidden_path', error: '移动监听仅允许配对与已授权只读资源' })
    }
    if (pathname === '/pair' && req.method === 'GET') return send(200, { ok: true, mode: 'loopback_only', note: '仅回环监听；跨设备需另有可信转发' })
    if (pathname === '/pair/claim' && req.method === 'POST') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      return send(200, claimDevice(s, body.code, body.label || body.deviceLabel))
    }
    if (pathname === '/m/app' && req.method === 'GET') return send(200, MOBILE_APP_HTML, 'text/html; charset=utf-8')
    if (pathname.startsWith('/m/')) {
      const device = authenticateDevice(s, req.headers['x-device-token'])
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(403, { ok: false, code: 'read_only', error: '移动端仅限只读访问' })
      const caseId = url.searchParams.get('caseId') || ''
      if (caseId && !device.scope.caseIds.includes(caseId)) return send(403, { ok: false, code: 'case_not_shared', error: '该案件未授权共享给此设备' })
      if (pathname === '/m/status') return send(200, { ok: true, device: { id: device.id, label: device.label, scope: device.scope }, mode: 'read_only' })
      if (pathname === '/m/materials') {
        const items = typeof s.readResource === 'function' ? await s.readResource({ device, caseId }) : []
        return send(200, { ok: true, readOnly: true, scope: device.scope, items })
      }
    }
    return send(404, { ok: false, error: 'not_found' })
  } catch (error) {
    return send(error.workspaceStatus || 400, { ok: false, code: error.code || 'device_error', error: error.message })
  }
}

async function startLanListener(s, { port = 0, request = null } = {}) {
  await requireAdmin(s.accessService, request)
  await stopLanListener(s)
  const srv = createServer((req, res) => { void handleLanRequest(s, req, res) })
  await new Promise((done, reject) => {
    srv.once('error', reject)
    srv.listen(Number(port) || 0, '127.0.0.1', () => {
      s.lanServer = srv
      s.lanPort = srv.address().port
      done()
    })
  })
  return { ok: true, listening: true, host: '127.0.0.1', port: s.lanPort, note: '仅监听 127.0.0.1（回环）；跨设备需另有可信转发' }
}

export function createDevicesService({ dataDir, accessService = null, now = () => Date.now(), readResource = null } = {}) {
  const db = openSqlite(join(resolve(dataDir), 'modules', 'devices.sqlite'))
  db.exec(DEVICES_SCHEMA)
  const s = { db, accessService, now, readResource, lanServer: null, lanPort: null }
  return {
    beginPairing: (scope, ttlMinutes, request) => beginPairing(s, scope, ttlMinutes, request),
    claim: (code, deviceLabel, ttlDays) => claimDevice(s, code, deviceLabel, ttlDays),
    authenticateDevice: (rawToken) => authenticateDevice(s, rawToken),
    revokeDevice: (id, request) => revokeDevice(s, id, request),
    listDevices: () => listDevices(s),
    startLanListener: (opts) => startLanListener(s, opts),
    stopLanListener: () => stopLanListener(s),
    status: () => ({ listening: Boolean(s.lanServer), host: s.lanServer ? '127.0.0.1' : null, port: s.lanPort }),
    close: () => { void stopLanListener(s); try { s.db.close() } catch {} },
  }
}

export function mountDeviceRoutes(ctx, { service }) {
  const reg = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/devices${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return noStoreJson(await handler(request)) } catch (error) {
        return noStoreJson({ ok: false, code: error.code || 'device_error', error: error.message }, error.workspaceStatus || 400)
      }
    },
  }))
  reg('', ['GET', 'HEAD'], async () => ({ ok: true, ...service.status(), devices: service.listDevices() }))
  reg('/begin-pairing', ['POST'], async (req) => { const b = await readJsonBody(req); return service.beginPairing(b.scope, b.ttlMinutes ?? 5, req) })
  reg('/claim', ['POST'], async (req) => { const b = await readJsonBody(req); return service.claim(b.code, b.label || b.deviceLabel, b.ttlDays) })
  reg('/revoke', ['POST'], async (req) => service.revokeDevice((await readJsonBody(req)).id, req))
  reg('/lan/start', ['POST'], async (req) => service.startLanListener({ port: (await readJsonBody(req)).port ?? 0, request: req }))
  reg('/lan/stop', ['POST'], () => service.stopLanListener())
}
