import { createHash, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SIGN_ROLES = new Set(['signer', 'approver', 'viewer', 'prefill'])

export function sigError(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message), {
    code, docsStatus: status, reasonCode: status === 400 ? code : undefined, ...extra,
  })
}

export const sha256File = (filePath) => createHash('sha256').update(readFileSync(filePath)).digest('hex')
export const hashToken = (tok) => createHash('sha256').update(String(tok ?? '')).digest('hex')

export function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8')
  const bb = Buffer.from(String(b ?? ''), 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

export function pythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

export function inImmediateTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try { const out = fn(); db.exec('COMMIT'); return out }
  catch (err) { db.exec('ROLLBACK'); throw err }
}

/** A0362: trim + lowercase domain ONLY; preserve local-part dots, plus tags, and casing. */
export function normalizeSignerEmail(raw) {
  const trimmed = String(raw ?? '').trim()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1) throw sigError('invalid_email', `邮箱格式无效：${trimmed || '(空)'}`, 400)
  return `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`
}

export const queryParam = (req, k) => new URL(req.url, 'http://localhost').searchParams.get(k) || ''
export const actorHeader = (req, fallback = '') => req.headers.get('x-juscite-actor') || fallback

export function makeErrorWrap(json, defaultCode, { rethrowUnknown = true, includeReasonCode = false, extraFields = null } = {}) {
  return (fn) => async (req) => {
    try { return await fn(req) }
    catch (err) {
      if (err?.docsStatus) {
        const code = err.code || defaultCode
        const body = { ok: false, code, ...(includeReasonCode ? { reason_code: code } : {}), error: err.message }
        if (extraFields) Object.assign(body, extraFields(err))
        return json(body, err.docsStatus)
      }
      if (!rethrowUnknown) {
        const code = err?.code || defaultCode
        return json({ ok: false, code, ...(includeReasonCode ? { reason_code: code } : {}), error: err?.message || String(err) }, Number(err?.docsStatus) || 400)
      }
      throw err
    }
  }
}
