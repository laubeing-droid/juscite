/**
 * Shared SSOT constants and pure utility helpers for @juscite/dsh-skills.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const FENCED_CODE_BLOCK_PATTERN = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*(?:\n|$)/gm
export const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g
export const FRONTMATTER_RE = /^---[\t ]*\r?\n([\s\S]*?)\r?\n---(?:[\t ]*\r?\n|$)/
export const DOCX_ASSET_SUFFIX = /\.docx$/i

export const ZIP_LOCAL_SIGNATURE = 0x04034b50
export const ZIP_CENTRAL_SIGNATURE = 0x02014b50
export const ZIP_EOCD_SIGNATURE = 0x06054b50

export const SCRIPT_SUFFIXES = Object.freeze(['.py', '.ps1', '.bat', '.cmd', '.sh', '.mjs', '.js'])
export const EXECUTABLE_SUFFIXES = Object.freeze(['.exe', '.dll', '.bin'])
export const RESERVED_ASSET_NAMES = Object.freeze(['auto', 'build', 'plan', 'general', 'explore', 'summary', 'title', 'compaction', 'triage'])
export const ASSET_NAME_RE = /^(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$)[a-z0-9][a-z0-9-]*$/
export const SKIP_DIR_NAMES = Object.freeze(['.git', '.venv', '__pycache__', 'node_modules', '.DS_Store'])
export const RM_RETRY_OPTIONS = Object.freeze({ recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

export const MANAGED_METHOD_PREFIX = 'juscite-method-'
export const CONTENT_TYPE_JSON = 'application/json'
export const LOOPBACK_HOSTNAME = '127.0.0.1'
export const SKILL_MD_FILE = 'SKILL.md'
export const MANIFEST_JSON_FILE = 'manifest.json'
export const SKILL_JSON_FILE = 'skill.json'

export const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
export const nowIso = () => new Date().toISOString()
export const errorMessage = (error) => (error instanceof Error ? error.message : String(error))

export async function readJsonBody(request) {
  try { return (await request.json()) ?? {} } catch { return {} }
}

export function writeFileSwap(filePath, content, options = 'utf8') {
  mkdirSync(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp`
  writeFileSync(tempPath, content, options)
  renameSync(tempPath, filePath)
}

/** Local loopback transport helper (127.0.0.1 only). */
export async function businessRequest(path, body, requestHeaders, signal) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw new Error('本机业务接口未接通')
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== LOOPBACK_HOSTNAME) throw new Error('业务请求仅允许本机127.0.0.1')
  const headers = { 'content-type': CONTENT_TYPE_JSON }
  const cookie = new Headers(requestHeaders).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
    redirect: 'error',
  })
  const result = await response.json()
  if (!response.ok) {
    throw new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || `业务接口HTTP ${response.status}`)
  }
  return result
}
