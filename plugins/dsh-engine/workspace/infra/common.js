import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_TIMEOUT_MS, ensureDirSync, fail, jsonResponse, errorResponse } from '../lib/shared.js'

export function openSqlite(dbPath, { wal = true, foreignKeys = true, busyTimeout = 5000 } = {}) {
  ensureDirSync(dirname(dbPath))
  const db = new DatabaseSync(dbPath)
  if (wal) db.exec('PRAGMA journal_mode = WAL')
  if (busyTimeout > 0) db.exec(`PRAGMA busy_timeout = ${busyTimeout}`)
  if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  return db
}

export function timingSafeStrEqual(a, b) {
  const left = Buffer.isBuffer(a) ? a : Buffer.from(String(a ?? ''))
  const right = Buffer.isBuffer(b) ? b : Buffer.from(String(b ?? ''))
  return left.length === right.length && timingSafeEqual(left, right)
}

export function sha256B64u(value) {
  return createHash('sha256').update(value ?? '').digest('base64url')
}

export function createPkcePair() {
  const codeVerifier = randomBytes(32).toString('base64url')
  return { codeVerifier, codeChallenge: sha256B64u(codeVerifier), method: 'S256' }
}

export function safePathInRoot(root, relPath, errorCode = 'invalid_path') {
  const norm = String(relPath || '').replaceAll('\\', '/').replace(/^\/+/, '')
  if (!norm || norm.includes('\u0000') || norm.split('/').includes('..')) throw fail(errorCode, 400)
  const base = resolve(root)
  const target = resolve(base, norm)
  if (target !== base && !target.startsWith(base + sep)) throw fail(errorCode, 400)
  return target
}

export async function readJsonBody(req, fallback = {}) {
  try { return (await req.json()) ?? fallback } catch { return fallback }
}

export function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const timer = AbortSignal.timeout(timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal, timer]) : timer
  return fetchImpl(url, { ...init, signal })
}

export function sha256FileStream(filePath) {
  return new Promise((res, rej) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => res(hash.digest('hex')))
    stream.on('error', rej)
  })
}

export function jsonRouteHandler(fn, fallbackCode = 'internal_error', onError) {
  return async (req) => {
    try {
      const result = await fn(req)
      return result instanceof Response ? result : jsonResponse(result)
    } catch (err) {
      return onError ? onError(err) : errorResponse(err, fallbackCode)
    }
  }
}
