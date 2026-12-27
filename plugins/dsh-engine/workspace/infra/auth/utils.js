import { randomBytes } from 'node:crypto'

export const NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'no-store' })
export const STRICT_HEADERS = Object.freeze({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })

export const opaqueToken = (bytes = 32) => randomBytes(bytes).toString('base64url')

export function noStoreJson(body, status = 200, extraHeaders) {
  const headers = extraHeaders ? { 'cache-control': 'no-store', ...extraHeaders } : NO_STORE_HEADERS
  return Response.json(body, { status, headers })
}

export function runTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

export function workspaceError(message, code, status = 400) {
  return Object.assign(new Error(message), { code, workspaceStatus: status })
}

export function assertSameOrigin(request, failFn, code, checkSecFetch = false) {
  const origin = request.headers.get('origin')
  if ((origin && origin !== new URL(request.url).origin)
    || (checkSecFetch && request.headers.get('sec-fetch-site') === 'cross-site')) {
    failFn(code, 403)
  }
}
