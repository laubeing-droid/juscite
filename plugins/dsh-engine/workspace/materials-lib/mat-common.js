import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  DATE_RE, IMAGE_EXTENSION_SET, SKIP_DIRS, TEXT_EXTENSION_SET,
  clamp, ensureDirSync, fail, isRecord, newId, nowIso, parseJsonSafe,
  readJsonSync, sha256Hex, str, throwFail, trimStr, writeJsonAtomicSync,
} from '../lib/shared.js'

export {
  DATE_RE, IMAGE_EXTENSION_SET, SKIP_DIRS, TEXT_EXTENSION_SET,
  clamp, ensureDirSync, fail, isRecord, newId, nowIso, parseJsonSafe,
  readJsonSync, sha256Hex, str, throwFail, trimStr, writeJsonAtomicSync,
}

export const err = (code, message, status = 400) => {
  throw fail(code, status, message)
}

export const wsErr = (code, message, status = 400) =>
  Object.assign(new Error(message), { code, workspaceStatus: status })

export const throwWs = (code, message = code, status = 400) => {
  throw wsErr(code, message, status)
}

export const normRel = (rel) =>
  String(rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '')

export const pathMaterialId = (absolutePath) =>
  'mat-' + sha256Hex(process.platform === 'win32'
    ? String(absolutePath ?? '').toLowerCase()
    : String(absolutePath ?? '')).slice(0, 12)

export const slugify = (value, max = 64, fallback = 'x') =>
  String(value || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, max) || fallback

export const isLocalHost = (hostname) =>
  hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'

export const isValidIsoDate = (value) =>
  DATE_RE.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value

export function writeJsonCompact600(filePath, value) {
  ensureDirSync(dirname(filePath))
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  renameSync(tmp, filePath)
}

export function readJsonOr(filePath, fallback = null) {
  if (!filePath || !existsSync(filePath)) return fallback
  return readJsonSync(filePath, fallback)
}
