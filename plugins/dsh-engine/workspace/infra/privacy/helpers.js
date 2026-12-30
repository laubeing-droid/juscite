/** Shared low-level helpers for workspace privacy & compliance modules. */
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const BASE_CHILD_ENV_KEYS = [
  'PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP',
  'COMSPEC', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
]

export function cleanChildEnv(extraKeys = []) {
  const keys = extraKeys.length ? [...BASE_CHILD_ENV_KEYS, ...extraKeys] : BASE_CHILD_ENV_KEYS
  return Object.fromEntries(keys.filter(k => process.env[k]).map(k => [k, process.env[k]]))
}

export function decodeBase64Strict(encoded, maxBytes, {
  errFn,
  badCode = 'privacy_file_base64_invalid',
  largeCode = 'privacy_file_too_large',
  utf8 = false,
  encCode = 'privacy_file_encoding_invalid',
  allowEmpty = false,
} = {}) {
  if (typeof encoded !== 'string') errFn(badCode, 400)
  if (encoded.length > Math.ceil(maxBytes / 3) * 4) errFn(largeCode, 413)
  if (!encoded.length || encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded)) errFn(badCode, 400)
  const bytes = Buffer.from(encoded, 'base64')
  if ((!allowEmpty && !bytes.length) || bytes.length > maxBytes) errFn(bytes.length > maxBytes ? largeCode : badCode, bytes.length > maxBytes ? 413 : 400)
  if (bytes.toString('base64') !== encoded) errFn(badCode, 400)
  if (!utf8) return bytes
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { errFn(encCode, 415) }
  if (text.includes('\0')) errFn(encCode, 415)
  return { bytes, text }
}

const normFs = value => (process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value))

// Windows may give us an 8.3 spelling of TEMP. Only accept a differing spelling
// when each component denotes the same file and none is a symlink or junction.
function matchesNativePath(path) {
  let actual = realpathSync.native(path), requested = resolve(path)
  if (normFs(actual) === normFs(requested)) return true
  if (process.platform !== 'win32') return false
  while (normFs(actual) !== normFs(requested)) {
    if (dirname(requested) === requested || dirname(actual) === actual) return false
    if (basename(requested).toLowerCase() !== basename(actual).toLowerCase() &&
        !/^[^\\/]{1,6}~[0-9]+(?:\.[^.]{1,3})?$/.test(basename(requested))) return false
    const a = lstatSync(requested, { bigint: true }), b = lstatSync(actual, { bigint: true })
    if (a.isSymbolicLink() || b.isSymbolicLink() || !a.ino || a.dev !== b.dev || a.ino !== b.ino) return false
    requested = dirname(requested)
    actual = dirname(actual)
  }
  return true
}

export function assertOwnedExact(targetPath, errFn, code = 'privacy_document_path_invalid', status = 503) {
  if (!matchesNativePath(targetPath) || lstatSync(targetPath).isSymbolicLink()) {
    errFn(code, status)
  }
}

export function assertInsideOwned(root, targetPath, errFn, code, status = 403, mustExist = true) {
  const abs = resolve(targetPath)
  const rel = relative(root, abs)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) errFn(code, status)
  if (mustExist || existsSync(abs)) {
    for (let cur = abs; normFs(cur) !== normFs(root); cur = dirname(cur)) {
      if (lstatSync(cur).isSymbolicLink()) errFn(code, status)
    }
    if (!matchesNativePath(abs)) errFn(code, status)
  }
  return abs
}

export async function killChildProcess(child, closedPromise, isExited) {
  if (!isExited() && process.platform === 'win32') {
    const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    await new Promise(done => {
      const killer = spawn(exe, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      killer.once('error', done)
      killer.once('close', done)
    })
  }
  if (!isExited()) child.kill('SIGTERM')
  const timer = setTimeout(() => { if (!isExited()) child.kill('SIGKILL') }, 3000)
  try { await closedPromise } finally { clearTimeout(timer) }
}

export function runTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (failure) {
    db.exec('ROLLBACK')
    throw failure
  }
}

export function checkSameOrigin(request, code, errFn) {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) errFn(code, 403)
}

export function assertPassword(input, errFn, code = 'privacy_rule_password_invalid') {
  if (typeof input?.password !== 'string' || input.password.length < 8 || input.password.length > 128) errFn(code)
  return input.password
}

export async function invokePrivacyAction(privacyService, prefix, action, input, request, options, onFailure) {
  if (options?.rulesSnapshot) {
    return privacyService.submitReview(input, request, { textReview: action === 'review-submit', rulesSnapshot: options.rulesSnapshot })
  }
  const response = await privacyService.handle(new Request(new URL(prefix + action, request.url), {
    method: 'POST', headers: request.headers, body: JSON.stringify(input),
  }))
  const value = await response.json()
  if (!response.ok || value.ok === false) onFailure(value, response.status)
  return value
}
