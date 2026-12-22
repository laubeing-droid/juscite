/**
 * Juscite workspace — 局域网/移动端设备配对与回环只读监听（P14-W53 / A0555）。
 *
 * 端点形态参照billing-ref R5-billing-ref-受控会话/openapi.json（只引用，零代码复制）。
 * 按 2026-12-14 主审改口：移动端监听显式启用后仅绑定 127.0.0.1:0（回环只读），
 * 跨设备需另有可信转发；配对码短时单用原子消费；配对设备不取得 runtime bearer；
 * 禁止任意 URL 代理、/v1 模型与 Keychain 读。
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const hashToken = (value) => createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex')
const makePairCode = () => randomBytes(4).toString('hex').toUpperCase() // 8 chars
const makeDeviceToken = () => randomBytes(32).toString('base64url')

function deviceError(message, code = 'device_error', status = 400) {
  const err = new Error(message)
  err.code = code
  err.workspaceStatus = status
  return err
}

export function createDevicesService({ dataDir, accessService = null, now = () => Date.now(), readResource = null } = {}) {
  const modulesDir = join(resolve(dataDir), 'modules')
  mkdirSync(modulesDir, { recursive: true })
  const db = new DatabaseSync(join(modulesDir, 'devices.sqlite'))
  db.exec(`
    CREATE TABLE IF NOT EXISTS paired_devices(
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      tokenHash TEXT UNIQUE NOT NULL,
      scopeJson TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      lastSeenAt TEXT NOT NULL DEFAULT '',
      revokedAt TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pairing_codes(
      codeHash TEXT PRIMARY KEY,
      scopeJson TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      usedAt TEXT NOT NULL DEFAULT ''
    );
  `)

  let lanServer = null
  let lanPort = null

  async function requireAdmin(request) {
    if (!accessService || typeof accessService.authorizeRequest !== 'function') return true
    if (!request) return true
    const auth = await accessService.authorizeRequest(request)
    if (!auth?.ok) throw deviceError(auth?.error || '未登录或无权管理设备', 'forbidden', auth?.status || 401)
    return true
  }

  function normalizeScope(raw) {
    const src = raw && typeof raw === 'object' ? raw : {}
    const caseIds = Array.isArray(src.caseIds) ? [...new Set(src.caseIds.map(String).filter(Boolean))] : []
    return {
      caseIds,
      readOnly: true, // 移动页恒只读
    }
  }

  async function beginPairing(scope = {}, ttlMinutes = 5, request = null) {
    await requireAdmin(request)
    const ttl = Number(ttlMinutes)
    if (!Number.isFinite(ttl) || ttl <= 0 || ttl > 60) throw deviceError('配对码 TTL 须在 1–60 分钟之间', 'invalid_ttl', 400)
    const code = makePairCode()
    const codeHash = hashToken(code)
    const expiresAt = new Date(now() + ttl * 60_000).toISOString()
    const cleanScope = normalizeScope(scope)
    db.prepare('INSERT INTO pairing_codes(codeHash,scopeJson,expiresAt,usedAt) VALUES(?,?,?,\'\')')
      .run(codeHash, JSON.stringify(cleanScope), expiresAt)
    return { ok: true, code, expiresAt, scope: cleanScope }
  }

  function claim(code, deviceLabel = '移动设备', ttlDays = 30) {
    const trimmedCode = String(code ?? '').trim().toUpperCase()
    if (!trimmedCode) throw deviceError('请输入配对码', 'pairing_code_required', 400)
    const codeHash = hashToken(trimmedCode)
    const ts = new Date(now()).toISOString()

    db.exec('BEGIN IMMEDIATE')
    try {
      const row = db.prepare('SELECT * FROM pairing_codes WHERE codeHash=?').get(codeHash)
      if (!row) throw deviceError('配对码无效', 'pairing_code_invalid', 400)
      if (row.usedAt) throw deviceError('配对码已被使用（单次消费）', 'pairing_code_used', 409)
      if (Date.parse(row.expiresAt) <= now()) throw deviceError('配对码已过期', 'pairing_code_expired', 410)
      const upd = db.prepare("UPDATE pairing_codes SET usedAt=? WHERE codeHash=? AND usedAt=''").run(ts, codeHash)
      if (upd.changes !== 1) throw deviceError('配对码并发冲突（已被消费）', 'pairing_code_used', 409)

      const id = `dev_${randomUUID().slice(0, 12)}`
      const token = makeDeviceToken()
      const tokenHash = hashToken(token)
      const expiresAt = new Date(now() + Math.max(1, Number(ttlDays) || 30) * 86_400_000).toISOString()
      const label = String(deviceLabel || '移动设备').trim().slice(0, 80) || '移动设备'
      db.prepare('INSERT INTO paired_devices(id,label,tokenHash,scopeJson,expiresAt,lastSeenAt,revokedAt,createdAt) VALUES(?,?,?,?,?,?,?,?)')
        .run(id, label, tokenHash, row.scopeJson, expiresAt, '', '', ts)
      db.exec('COMMIT')
      // 严禁返回 runtime bearer 或任何全局令牌
      return {
        ok: true,
        device: { id, label, scope: JSON.parse(row.scopeJson), expiresAt, createdAt: ts },
        deviceToken: token,
      }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function authenticateDevice(rawToken) {
    const token = String(rawToken ?? '').trim()
    if (!token) throw deviceError('缺少设备凭据', 'device_token_required', 401)
    const tokenHash = hashToken(token)
    const row = db.prepare('SELECT * FROM paired_devices WHERE tokenHash=?').get(tokenHash)
    if (!row) throw deviceError('设备凭据无效', 'device_token_invalid', 401)
    if (row.revokedAt) throw deviceError('设备已被撤销', 'device_revoked', 401)
    if (Date.parse(row.expiresAt) <= now()) throw deviceError('设备凭据已过期', 'device_expired', 401)
    const ts = new Date(now()).toISOString()
    db.prepare('UPDATE paired_devices SET lastSeenAt=? WHERE id=?').run(ts, row.id)
    return {
      id: row.id,
      label: row.label,
      scope: JSON.parse(row.scopeJson),
      expiresAt: row.expiresAt,
      lastSeenAt: ts,
    }
  }

  async function revokeDevice(id, request = null) {
    await requireAdmin(request)
    const row = db.prepare('SELECT * FROM paired_devices WHERE id=?').get(String(id ?? ''))
    if (!row) throw deviceError('设备不存在', 'device_not_found', 404)
    const ts = new Date(now()).toISOString()
    db.prepare('UPDATE paired_devices SET revokedAt=? WHERE id=?').run(ts, row.id)
    return { ok: true, revoked: true, id: row.id, revokedAt: ts }
  }

  function listDevices() {
    return db.prepare('SELECT id,label,scopeJson,expiresAt,lastSeenAt,revokedAt,createdAt FROM paired_devices ORDER BY createdAt DESC').all()
      .map((r) => ({
        id: r.id,
        label: r.label,
        scope: JSON.parse(r.scopeJson),
        expiresAt: r.expiresAt,
        lastSeenAt: r.lastSeenAt,
        revokedAt: r.revokedAt,
        revoked: Boolean(r.revokedAt),
        createdAt: r.createdAt,
      }))
  }

  async function stopLanListener() {
    if (!lanServer) { lanPort = null; return { ok: true, listening: false } }
    const srv = lanServer
    lanServer = null
    lanPort = null
    await new Promise((done) => {
      try { srv.closeAllConnections?.() } catch {}
      srv.close(() => done())
    })
    return { ok: true, listening: false }
  }

  async function startLanListener({ port = 0, request = null } = {}) {
    await requireAdmin(request)
    await stopLanListener()
    const srv = createServer(async (req, res) => {
      const send = (status, body, contentType = 'application/json; charset=utf-8') => {
        res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' })
        res.end(typeof body === 'string' ? body : JSON.stringify(body))
      }
      try {
        const url = new URL(req.url || '/', 'http://127.0.0.1')
        const pathname = url.pathname

        // 严格拒绝任意 URL 代理、/v1 模型、Keychain 读
        if (pathname.startsWith('/v1') || pathname.includes('proxy') || pathname.includes('keychain') || url.searchParams.has('url')) {
          return send(403, { ok: false, code: 'forbidden_path', error: '移动监听仅允许配对与已授权只读资源' })
        }

        if (pathname === '/pair' && req.method === 'GET') {
          return send(200, { ok: true, mode: 'loopback_only', note: '仅回环监听；跨设备需另有可信转发' })
        }

        if (pathname === '/pair/claim' && req.method === 'POST') {
          const chunks = []
          for await (const c of req) chunks.push(c)
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
          const result = claim(body.code, body.label || body.deviceLabel)
          return send(200, result)
        }

        if (pathname === '/m/app' && req.method === 'GET') {
          const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Juscite 移动端只读视图</title></head><body><h1>Juscite 只读状态页</h1><p>仅访问已授权共享材料；不持有全局令牌；跨设备需另有可信转发。</p></body></html>'
          return send(200, html, 'text/html; charset=utf-8')
        }

        if (pathname.startsWith('/m/')) {
          const token = req.headers['x-device-token']
          const device = authenticateDevice(token)
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            return send(403, { ok: false, code: 'read_only', error: '移动端仅限只读访问' })
          }
          const caseId = url.searchParams.get('caseId') || ''
          if (caseId && !device.scope.caseIds.includes(caseId)) {
            return send(403, { ok: false, code: 'case_not_shared', error: '该案件未授权共享给此设备' })
          }
          if (pathname === '/m/status') {
            return send(200, { ok: true, device: { id: device.id, label: device.label, scope: device.scope }, mode: 'read_only' })
          }
          if (pathname === '/m/materials') {
            const items = typeof readResource === 'function' ? await readResource({ device, caseId }) : []
            return send(200, { ok: true, readOnly: true, scope: device.scope, items })
          }
          return send(404, { ok: false, error: 'not_found' })
        }

        return send(404, { ok: false, error: 'not_found' })
      } catch (error) {
        return send(error.workspaceStatus || 400, { ok: false, code: error.code || 'device_error', error: error.message })
      }
    })

    await new Promise((done, reject) => {
      srv.once('error', reject)
      // 按 2026-12-14 主审改口：显式启用后仅监听 127.0.0.1:0（绝不默认广播 LAN）
      srv.listen(Number(port) || 0, '127.0.0.1', () => {
        lanServer = srv
        lanPort = srv.address().port
        done()
      })
    })
    return {
      ok: true,
      listening: true,
      host: '127.0.0.1',
      port: lanPort,
      note: '仅监听 127.0.0.1（回环）；跨设备需另有可信转发',
    }
  }

  function close() {
    void stopLanListener()
    try { db.close() } catch {}
  }

  return {
    beginPairing,
    claim,
    authenticateDevice,
    revokeDevice,
    listDevices,
    startLanListener,
    stopLanListener,
    status: () => ({ listening: Boolean(lanServer), host: lanServer ? '127.0.0.1' : null, port: lanPort }),
    close,
  }
}

export function mountDeviceRoutes(ctx, { service }) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
  const reg = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/devices${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try { return await handler(request) } catch (error) {
        return json({ ok: false, code: error.code || 'device_error', error: error.message }, error.workspaceStatus || 400)
      }
    },
  }))
  reg('', ['GET', 'HEAD'], async () => json({ ok: true, ...service.status(), devices: service.listDevices() }))
  reg('/begin-pairing', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return json(await service.beginPairing(b.scope, b.ttlMinutes ?? 5, req))
  })
  reg('/claim', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return json(service.claim(b.code, b.label || b.deviceLabel, b.ttlDays))
  })
  reg('/revoke', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return json(await service.revokeDevice(b.id, req))
  })
  reg('/lan/start', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return json(await service.startLanListener({ port: b.port ?? 0, request: req }))
  })
  reg('/lan/stop', ['POST'], async () => json(await service.stopLanListener()))
}
