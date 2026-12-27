import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const WORKSPACE_PREFIX = '/api/juscite-workspace'
export const WORKSPACE_SUBDIRS = ['documents', 'evidence', 'notes', 'outputs']
export const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '__pycache__', '.idea', '.vscode'])
export const TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.csv', '.json', '.xml', '.html', '.htm']
export const TEXT_EXTENSION_SET = new Set(TEXT_EXTENSIONS)
export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']
export const IMAGE_EXTENSION_SET = new Set(IMAGE_EXTENSIONS)
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export const TAVILY_SEARCH_ENDPOINT = 'https://api.tavily.com/search'
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
export const MAX_SPLIT_DEPTH = 4
export const DEFAULT_TIMEOUT_MS = 15_000
export const REQUEST_TIMEOUT_MS = 15_000

export function fail(code, status = 400, extra) {
  const err = new Error(typeof extra === 'string' ? extra : String(code || 'error'))
  err.code = String(code || 'error')
  err.status = Number.isInteger(status) ? status : 400
  if (extra && typeof extra === 'object') Object.assign(err, extra)
  return err
}

export function throwFail(code, status = 400, extra) {
  throw fail(code, status, extra)
}

export function nowIso(now = Date.now) {
  return new Date(typeof now === 'function' ? now() : now).toISOString()
}

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

export function trimStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function clamp(value, min, max, fallback = min) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

export function parseJsonSafe(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try { return JSON.parse(raw) } catch { return fallback }
}

export function ensureDirSync(dirPath) {
  if (!existsSync(dirPath)) mkdirSync(dirPath, { recursive: true })
  return dirPath
}

export function readJsonSync(filePath, fallback = null) {
  try {
    return existsSync(filePath) ? JSON.parse(readFileSync(filePath, 'utf8')) : fallback
  } catch {
    return fallback
  }
}

export function writeJsonAtomicSync(filePath, value, mode) {
  ensureDirSync(dirname(filePath))
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  const opts = mode !== undefined ? { encoding: 'utf8', mode } : 'utf8'
  writeFileSync(tmp, JSON.stringify(value, null, 2), opts)
  renameSync(tmp, filePath)
}

export function sha256Hex(value) {
  return createHash('sha256').update(value ?? '').digest('hex')
}

export function newId(prefix = '') {
  return prefix ? `${prefix}_${randomUUID()}` : randomUUID()
}

export function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  })
}

export function errorResponse(error, fallbackCode = 'internal_error') {
  const status = Number.isInteger(error?.status) ? error.status : 500
  const code = typeof error?.code === 'string' && error.code ? error.code : fallbackCode
  const body = { error: code }
  if (error?.message && error.message !== code) body.message = error.message
  if (error?.details !== undefined) body.details = error.details
  return jsonResponse(body, status)
}
