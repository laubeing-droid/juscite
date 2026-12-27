// Shelf storage location resolution, CAS store, path guard, Python CLI runner, and delivery-check.
import { createHash } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync,
  renameSync, statSync, unlinkSync, writeSync,
} from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKER_TIMEOUT_MS } from '../shared/constants.js'

export class NamedApiError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

export const DOCUMENTS_MAX_CONTENT_CHARS = 5_000_000
const HEX_RE = /^[0-9a-f]{64}$/
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const envStr = (name) => { const v = typeof process.env[name] === 'string' ? process.env[name].trim() : ''; return v || undefined }
const pickConfig = (val, envName, fallback) => (typeof val === 'string' && val.trim() ? val.trim() : (envStr(envName) ?? fallback))

export function resolveShelfLocations(config = {}) {
  const dataDir = envStr('JUSCITE_DATA_DIR')
  const dbPath = pickConfig(config.shelfDbPath, 'JUSCITE_DOCUMENTS_SHELF_DB', dataDir ? join(dataDir, 'modules', 'juscite.documents.shelf.db') : undefined)
  if (!dbPath) {
    throw new NamedApiError(
      'module_bad_decl',
      'shelf storage location unresolved: need config.shelfDbPath / env JUSCITE_DOCUMENTS_SHELF_DB / env JUSCITE_DATA_DIR'
        + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；全链无着落 = 插件域不开第二份数据面，fail-closed）',
      500,
    )
  }
  const mirrorRoot = pickConfig(config.shelfMirrorRoot, 'JUSCITE_DOCUMENTS_SHELF_MIRROR', join(dirname(dbPath), 'juscite.documents.shelf', 'documents'))
  const deliveryRoot = pickConfig(config.shelfDeliveryRoot, 'JUSCITE_DOCUMENTS_SHELF_DELIVERIES', join(mirrorRoot, '..', 'deliveries'))
  const casRoot = pickConfig(config.shelfCasRoot, 'JUSCITE_DOCUMENTS_SHELF_CAS', join(mirrorRoot, '..', 'cas'))
  return { dbPath, mirrorRoot, deliveryRoot, casRoot }
}

export function resolveDeepCheckScript(config = {}) {
  if (typeof config.shelfDeepCheckScript === 'string' && config.shelfDeepCheckScript.trim()) return config.shelfDeepCheckScript.trim()
  const fromEnv = envStr('JUSCITE_DEEP_CHECK_SCRIPT')
  if (fromEnv) return fromEnv
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 7; i++) {
    const candidate = join(dir, 'runtime', 'scripts', 'docx_deep_check.py')
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

class CasError extends Error {
  constructor(code, message) { super(message); this.name = 'CasError'; this.code = code }
}

export class ShelfCasStore {
  constructor(root) {
    this.root = root
    mkdirSync(join(root, 'sha256'), { recursive: true })
  }
  static digest(content) { return createHash('sha256').update(content).digest('hex') }
  pathFor(sha256) {
    if (typeof sha256 !== 'string' || !HEX_RE.test(sha256)) throw new CasError('cas_sha256_invalid', `cas address must be 64 lowercase hex chars: ${JSON.stringify(sha256).slice(0, 80)}`)
    return join(this.root, 'sha256', sha256.slice(0, 2), sha256)
  }
  putBytes(content) {
    const sha256 = ShelfCasStore.digest(content), target = this.pathFor(sha256)
    mkdirSync(join(this.root, 'sha256', sha256.slice(0, 2)), { recursive: true })
    if (existsSync(target)) { this.verify(sha256); return { sha256, bytes: content.length, path: target, ref: `cas://${sha256}` } }
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`
    const fd = openSync(temporary, 'w')
    try { writeSync(fd, content); fsyncSync(fd) } finally { closeSync(fd) }
    renameSync(temporary, target)
    this.verify(sha256)
    return { sha256, bytes: content.length, path: target, ref: `cas://${sha256}` }
  }
  readOnce(sha256) {
    let content
    try { content = readFileSync(this.pathFor(sha256)) } catch { throw new CasError('cas_artifact_missing', `cas artifact missing: ${sha256}`) }
    if (ShelfCasStore.digest(content) !== sha256) throw new CasError('cas_artifact_corrupt', `cas_artifact_corrupt (read-once hash mismatch): ${sha256}`)
    return content
  }
  verify(sha256) {
    let content
    try { content = readFileSync(this.pathFor(sha256)) } catch { throw new CasError('cas_artifact_missing', `cas_artifact_missing: ${sha256}`) }
    const actual = ShelfCasStore.digest(content)
    if (actual !== sha256) throw new CasError('cas_artifact_corrupt', `cas_artifact_corrupt: ${sha256} (actual ${actual})`)
  }
}

export function resolveUnderRoot(root, relPath) {
  if (relPath.includes('\0')) return { ok: false, reason: 'path contains NUL byte' }
  const cleanRoot = resolve(root), abs = normalize(isAbsolute(relPath) ? resolve(relPath) : join(cleanRoot, relPath))
  const rel = relative(cleanRoot, abs)
  return (rel.startsWith('..') || isAbsolute(rel)) ? { ok: false, reason: `path escapes the managed root (resolved to ${abs})` } : { ok: true, abs }
}

export const defaultPythonLauncher = (platform = process.platform) => (platform === 'win32' ? 'py -3' : 'python3')

export function runPythonCli(opts) {
  return new Promise((resolveResult) => {
    const parts = (typeof opts.launcher === 'string' ? opts.launcher.trim() : '').split(/\s+/).filter(Boolean)
    if (!parts.length) { resolveResult({ code: -1, stdout: '', stderrTail: 'python launcher is empty', timedOut: false, aborted: false }); return }
    let stdout = '', stderr = '', settled = false, timedOut = false, child
    try {
      child = spawn(parts[0], [...parts.slice(1), ...opts.args], {
        ...(opts.cwd ? { cwd: opts.cwd } : {}),
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...(opts.env ?? {}) },
        stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      })
    } catch (error) {
      resolveResult({ code: -1, stdout: '', stderrTail: String(error?.message ?? error).slice(-600), timedOut: false, aborted: false }); return
    }
    const append = (cur, chunk) => { const next = cur + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk); return next.length <= 16_000 ? next : next.slice(-16_000) }
    child.stdout?.on('data', c => { stdout = append(stdout, c) })
    child.stderr?.on('data', c => { stderr = append(stderr, c) })
    child.stdin?.on('error', () => {})
    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin); else child.stdin?.end()
    const finish = (res) => { if (settled) return; settled = true; clearTimeout(timer); resolveResult(res) }
    const timer = setTimeout(() => { timedOut = true; try { child.kill() } catch {} }, opts.timeoutMs ?? WORKER_TIMEOUT_MS)
    child.on('error', e => finish({ code: -1, stdout, stderrTail: append(stderr, String(e?.message ?? e)).slice(-600), timedOut, aborted: false }))
    child.on('close', code => finish({ code: code ?? -1, stdout, stderrTail: stderr, timedOut, aborted: false }))
  })
}

function validateDeliveryCheckInput(body, deliveryRoot) {
  if (!isObj(body)) throw new NamedApiError('validation_error', 'delivery-check needs a JSON object body', 400)
  const ALLOWED = ['allowComments', 'allowRevisions', 'forbiddenValues', 'path', 'targetName']
  for (const key of Object.keys(body).sort()) if (!ALLOWED.includes(key)) throw new NamedApiError('validation_error', `delivery-check fields not closed (unexpected key: ${key})`, 400)
  if (typeof body.path !== 'string' || !body.path.trim()) throw new NamedApiError('validation_error', 'delivery-check needs a non-empty string path (relative to the managed delivery root)', 400)
  if (body.targetName !== undefined && (typeof body.targetName !== 'string' || !body.targetName.trim())) throw new NamedApiError('validation_error', 'delivery-check targetName must be a non-empty string', 400)
  if (body.forbiddenValues !== undefined && (!Array.isArray(body.forbiddenValues) || body.forbiddenValues.some(v => typeof v !== 'string' || !v.trim()))) throw new NamedApiError('validation_error', 'delivery-check forbiddenValues must be an array of non-empty strings', 400)
  if (body.allowComments !== undefined && typeof body.allowComments !== 'boolean') throw new NamedApiError('validation_error', 'delivery-check allowComments must be a boolean', 400)
  if (body.allowRevisions !== undefined && typeof body.allowRevisions !== 'boolean') throw new NamedApiError('validation_error', 'delivery-check allowRevisions must be a boolean', 400)
  const srcGuard = resolveUnderRoot(deliveryRoot, body.path)
  if (!srcGuard.ok) throw new NamedApiError('validation_error', `delivery-check path rejected: ${srcGuard.reason}`, 400)
  if (!/\.docx$/i.test(srcGuard.abs)) throw new NamedApiError('validation_error', 'delivery-check deep scan supports .docx only (txt/pdf faces are named not-built)', 400)
  try { if (!statSync(srcGuard.abs).isFile()) throw new Error('not a regular file') } catch { throw new NamedApiError('not_found', `delivery-check source not found: ${body.path}`, 404) }
  const targetName = typeof body.targetName === 'string' ? body.targetName.trim() : null
  if (targetName !== null && (/[\\/]/.test(targetName) || targetName === '..' || targetName.startsWith('.') || targetName.includes('\0'))) {
    throw new NamedApiError('validation_error', 'delivery-check targetName must be a bare file name (no separators/dotfiles)', 400)
  }
  return { srcPath: srcGuard.abs, targetName }
}

async function execDeepCheck({ deepCheckScript, pythonLauncher, body }, checkPath) {
  if (!deepCheckScript) throw new NamedApiError('provider_unavailable', 'delivery_check/engine_error: docx deep check CLI not found (runtime/scripts/docx_deep_check.py; set JUSCITE_DEEP_CHECK_SCRIPT) — named absence, not fabricated', 503)
  const result = await runPythonCli({
    launcher: pythonLauncher, args: [deepCheckScript], timeoutMs: 60_000,
    stdin: JSON.stringify({ path: checkPath, forbidden_values: Array.isArray(body.forbiddenValues) ? body.forbiddenValues : [], allow_comments: body.allowComments === true, allow_revisions: body.allowRevisions === true }),
  })
  if (result.timedOut || result.aborted) throw new NamedApiError('provider_unavailable', 'delivery_check/engine_error: docx deep check timed out or aborted', 503)
  let parsed
  try { parsed = JSON.parse(result.stdout) } catch { throw new NamedApiError('provider_unavailable', `delivery_check/engine_error: deep check CLI returned non-JSON (exit ${result.code}; stderr: ${result.stderrTail.slice(0, 200)})`, 503) }
  if (parsed.status !== 'PASS') throw new NamedApiError('validation_error', `delivery_check/failed: ${String(parsed.error ?? 'unknown deep check failure')}`, 400, { findings: parsed.findings ?? [] })
  return parsed
}

export async function runDeliveryCheck({ config, deliveryRoot, casStore, pythonLauncher, auditAppend }, body) {
  const { srcPath, targetName } = validateDeliveryCheckInput(body, deliveryRoot)
  const deepCheckScript = resolveDeepCheckScript(config)
  const check = (p) => execDeepCheck({ deepCheckScript, pythonLauncher, body }, p)
  const stagingPath = targetName ? join(deliveryRoot, `.${targetName}.${process.pid}.${Date.now()}.staging`) : null
  try {
    mkdirSync(deliveryRoot, { recursive: true })
    if (stagingPath) copyFileSync(srcPath, stagingPath)
    const firstCheck = await check(stagingPath ?? srcPath)
    if (!stagingPath) {
      const put = casStore.putBytes(readFileSync(srcPath))
      return { status: 'PASS', mode: 'check-only', casRef: put.ref, outputSha256: put.sha256, check: firstCheck }
    }
    const targetPath = join(deliveryRoot, targetName)
    try { statSync(targetPath); throw new NamedApiError('conflict', `delivery target already exists: ${targetName}`, 409) }
    catch (err) { if (err instanceof NamedApiError) throw err }
    renameSync(stagingPath, targetPath)
    const deliveredCheck = await check(targetPath)
    const sha1 = String(firstCheck.output_sha256), sha2 = String(deliveredCheck.output_sha256)
    if (sha1 !== sha2) throw new NamedApiError('internal_error', `delivery_check/final_output_hash_changed: staging sha ${sha1} != delivered sha ${sha2} — file mutated mid-delivery`, 500)
    const put = casStore.putBytes(readFileSync(targetPath))
    auditAppend({ kind: 'document_delivery_checked', subject: targetName, payload: { casRef: put.ref, outputSha256: put.sha256, scannedParts: deliveredCheck.scanned_parts } })
    return { status: 'PASS', mode: 'deliver', casRef: put.ref, outputSha256: put.sha256, firstCheck, deliveredCheck, deliveredPath: targetPath }
  } finally {
    if (stagingPath) { try { unlinkSync(stagingPath) } catch { /* staging 已 rename 走 */ } }
  }
}
