/**
 * @juscite/dsh-cases — OA workflow job SQLite schema, secret scrubbing, attachment
 * boundary & deepest-binding validation, keychain cookie/credential storage, and CAS writes.
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { join, resolve, relative, dirname, isAbsolute } from 'node:path'
import { NamedApiError, parseJsonSafe } from '../shared.js'
import { SECRET_KEYS } from './oa-import.js'

export const OA_NOTICE = '对外法院提交须在 OA/官方界面人工完成'
export const OA_ACTIONS = new Set(['lookup-case-guid', 'sync-fields', 'create-draft', 'stamp-archive', 'open-oa', 'conflict-check'])
export const KNOWN_OA_CASE_TYPES = new Set([
  'civil_first', 'civil_second', 'criminal_first', 'administrative_first', 'nonlitigation', 'enforcement', 'advisory',
])

export function scrubSecretsDeep(value, secretValues = []) {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    let out = value
    for (const s of secretValues) {
      if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[REDACTED]')
    }
    return out
  }
  if (Array.isArray(value)) return value.map((item) => scrubSecretsDeep(item, secretValues))
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.test(k) || /credentials/i.test(k)) continue
      out[k] = scrubSecretsDeep(v, secretValues)
    }
    return out
  }
  return value
}

export function collectSecretValues(obj, out = []) {
  if (!obj) return out
  if (typeof obj === 'string') {
    const trimmed = obj.trim()
    if (trimmed.length >= 4) out.push(trimmed)
    return out
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectSecretValues(item, out)
    return out
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (/account|username|domain|path|site/i.test(k) && !SECRET_KEYS.test(k)) continue
      collectSecretValues(v, out)
    }
  }
  return out
}

export function sha256Json(obj) {
  return createHash('sha256').update(JSON.stringify(obj ?? {}), 'utf8').digest('hex')
}

export function defaultPythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

export function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.killed) return
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    try { child.kill('SIGKILL') } catch {}
  }
}

export function ensureOaJobsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oa_jobs (
      id TEXT PRIMARY KEY, action TEXT NOT NULL, case_id TEXT NOT NULL DEFAULT '',
      retainer_id TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
      idempotency_key TEXT NOT NULL DEFAULT '', snapshot_hash TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL DEFAULT '{}', payload_json TEXT NOT NULL DEFAULT '{}',
      progress_json TEXT NOT NULL DEFAULT '[]', receipt_json TEXT, error_json TEXT,
      fallback_mode TEXT NOT NULL DEFAULT '', pending_verify INTEGER NOT NULL DEFAULT 0,
      process_pid INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_oa_jobs_case ON oa_jobs(case_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_oa_jobs_status ON oa_jobs(status);
    CREATE INDEX IF NOT EXISTS idx_oa_jobs_idem ON oa_jobs(idempotency_key);
  `)
}

function safeRealPath(p) {
  try { return realpathSync(p) } catch { return resolve(p) }
}

function isPathInsideRoot(targetPath, rootPath) {
  if (!rootPath) return false
  const rel = relative(safeRealPath(rootPath), safeRealPath(targetPath))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function resolveDeepestAttachmentBinding(attachment = {}, knownBindings = []) {
  const targetPath = String(attachment.path || attachment.localPath || '').replace(/\\/g, '/')
  let best = null
  for (const b of knownBindings || []) {
    const folder = String(b.folderPath || b.root || '').replace(/\\/g, '/').replace(/\/+$/, '')
    if (!folder) continue
    if (targetPath === folder || targetPath.startsWith(`${folder}/`)) {
      if (!best || folder.length > best.folderPath.length) {
        best = {
          folderPath: folder, caseId: String(b.caseId || ''), retainerId: String(b.retainerId || ''),
          depth: folder.split('/').filter(Boolean).length,
        }
      }
    }
  }
  return best
}

export function rowToJob(row) {
  if (!row) return null
  return {
    id: row.id, action: row.action, caseId: row.case_id, retainerId: row.retainer_id,
    site: row.site, status: row.status, idempotencyKey: row.idempotency_key,
    snapshotHash: row.snapshot_hash, snapshot: parseJsonSafe(row.snapshot_json, {}),
    payload: parseJsonSafe(row.payload_json, {}), progress: parseJsonSafe(row.progress_json, []),
    receipt: parseJsonSafe(row.receipt_json, null), error: parseJsonSafe(row.error_json, null),
    fallbackMode: row.fallback_mode || '', pendingVerify: Boolean(row.pending_verify),
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export const getJobRow = (db, id) => db.prepare('SELECT * FROM oa_jobs WHERE id = ?').get(String(id ?? ''))

export function getJob(db, id) {
  const row = getJobRow(db, id)
  if (!row) throw new NamedApiError('oa_job_not_found', `OA 任务不存在：${id}`, 404)
  return rowToJob(row)
}

export function listJobs(svc, { caseId, retainerId, status } = {}) {
  const clauses = []
  const params = []
  if (caseId) { clauses.push('case_id = ?'); params.push(String(caseId)) }
  if (retainerId) { clauses.push('retainer_id = ?'); params.push(String(retainerId)) }
  if (status) { clauses.push('status = ?'); params.push(String(status)) }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = svc.db.prepare(`SELECT * FROM oa_jobs ${where} ORDER BY created_at DESC`).all(...params)
  return { jobs: rows.map(rowToJob), runningCount: svc.runningCount, queuedCount: svc.waitQueue.length, maxConcurrent: svc.maxConcurrent, notice: OA_NOTICE }
}

export function updateJob(db, id, patch = {}, secretValues = []) {
  const sets = ['updated_at = ?']
  const params = [Date.now()]
  if (patch.status !== undefined) { sets.push('status = ?'); params.push(patch.status) }
  if (patch.progress !== undefined) { sets.push('progress_json = ?'); params.push(JSON.stringify(scrubSecretsDeep(patch.progress, secretValues))) }
  if (patch.receipt !== undefined) { sets.push('receipt_json = ?'); params.push(patch.receipt === null ? null : JSON.stringify(scrubSecretsDeep(patch.receipt, secretValues))) }
  if (patch.error !== undefined) { sets.push('error_json = ?'); params.push(patch.error === null ? null : JSON.stringify(scrubSecretsDeep(patch.error, secretValues))) }
  if (patch.fallbackMode !== undefined) { sets.push('fallback_mode = ?'); params.push(String(patch.fallbackMode || '')) }
  if (patch.pendingVerify !== undefined) { sets.push('pending_verify = ?'); params.push(patch.pendingVerify ? 1 : 0) }
  if (patch.processPid !== undefined) { sets.push('process_pid = ?'); params.push(patch.processPid) }
  params.push(id)
  db.prepare(`UPDATE oa_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...params)
}

export function resolveSiteConfig(defaultSiteConfig, inputSite = '', explicitConfig = null) {
  if (explicitConfig && explicitConfig.siteUrl) return { site: inputSite || explicitConfig.site || 'default', ...explicitConfig }
  if (defaultSiteConfig && defaultSiteConfig.siteUrl) return { site: inputSite || defaultSiteConfig.site || 'default', ...defaultSiteConfig }
  return null
}

export function loadRetainerRow(db, retainerId) {
  if (!retainerId) return null
  try { return db.prepare('SELECT * FROM contracts WHERE id = ?').get(String(retainerId)) } catch { return null }
}

export function loadCaseRow(db, caseId) {
  if (!caseId) return null
  try { return db.prepare('SELECT * FROM cases WHERE id = ?').get(String(caseId)) } catch { return null }
}

export function loadClientsByName(registry, name) {
  if (!name) return []
  try {
    const all = registry?.clients?.list ? registry.clients.list({ limit: 500 }) : []
    return (Array.isArray(all) ? all : (all.clients || [])).filter((c) => String(c.name || '').trim() === String(name).trim())
  } catch { return [] }
}

export async function loadCookiesForAccount(keychain, site, account) {
  if (!keychain || typeof keychain.get !== 'function') return []
  try {
    const parsed = parseJsonSafe(await keychain.get(`oa.cookies.${site}.${account || 'default'}`), [])
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

export async function saveCookiesForAccount(keychain, site, account, cookies) {
  if (!keychain || typeof keychain.set !== 'function' || !Array.isArray(cookies)) return
  const safe = cookies.map((c) => ({
    name: String(c.name || ''), value: String(c.value || ''),
    domain: String(c.domain || ''), path: String(c.path || '/'), secure: Boolean(c.secure),
  })).filter((c) => c.name && c.domain)
  try { await keychain.set(`oa.cookies.${site}.${account || 'default'}`, JSON.stringify(safe)) } catch {}
}

export async function loadCredentials(keychain, site) {
  if (!keychain || typeof keychain.get !== 'function') return {}
  try {
    const raw = await keychain.get(`oa.${site}`)
    return raw ? (parseJsonSafe(raw, {}) || {}) : {}
  } catch { return {} }
}

export function validateAttachments(svc, attachments = [], { caseId = '', retainerId = '', bindings = [], roots = null } = {}) {
  const checkRoots = Array.isArray(roots) && roots.length > 0
    ? roots
    : (Array.isArray(svc.allowedAttachmentRoots) && svc.allowedAttachmentRoots.length > 0 ? svc.allowedAttachmentRoots : (svc.dataDir ? [svc.dataDir] : []))
  const issues = []
  const accepted = []
  for (const att of Array.isArray(attachments) ? attachments : []) {
    const rawPath = String(att.path || att.localPath || '')
    if (rawPath && (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(rawPath) || (checkRoots.length > 0 && !checkRoots.some((r) => isPathInsideRoot(rawPath, r))))) {
      issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'path_outside_root', message: '附件路径越界，已拒绝外带' })
      continue
    }
    const deepest = Array.isArray(bindings) && bindings.length > 0 ? resolveDeepestAttachmentBinding(att, bindings) : null
    if (deepest && ((retainerId && deepest.retainerId && deepest.retainerId !== retainerId) || (caseId && deepest.caseId && deepest.caseId !== caseId))) {
      issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'cross_retainer_attachment', deepest, message: '跨委托/跨案附件，已阻止混传' })
      continue
    }
    if (att.retainerId && retainerId && String(att.retainerId) !== String(retainerId)) {
      issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'cross_retainer_attachment', message: '附件归属其他委托，已拒绝' })
      continue
    }
    if (att.caseId && caseId && String(att.caseId) !== String(caseId)) {
      issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'cross_case_attachment', message: '附件归属其他案件，已拒绝' })
      continue
    }
    accepted.push({ fid: String(att.fid || ''), name: String(att.name || ''), revision: att.revision ?? null, path: rawPath, deepestBinding: deepest })
  }
  return { ok: issues.length === 0, accepted, issues }
}

/** Atomic CAS write for the 3 contract OA fields (A0480). */
export function applyContractOaFieldsCas(db, { retainerId, expectedRevision, oaUrl, oaCaseNumber, oaGuid, fillEmptyOnly = false }) {
  const cur = loadRetainerRow(db, retainerId)
  if (!cur) throw new NamedApiError('retainer_not_found', `委托合同不存在：${retainerId}`, 404)
  if (expectedRevision !== undefined && Number(cur.revision) !== Number(expectedRevision)) {
    throw new NamedApiError('revision_conflict', `委托合同版本冲突：当前 r${cur.revision}，期望 r${expectedRevision}`, 409, { currentRevision: cur.revision })
  }
  const targetRev = expectedRevision !== undefined ? Number(expectedRevision) : Number(cur.revision)
  const sql = fillEmptyOnly
    ? `UPDATE contracts SET
        law_firm_oa_url = CASE WHEN TRIM(law_firm_oa_url) = '' THEN ? ELSE law_firm_oa_url END,
        law_firm_oa_case_number = CASE WHEN TRIM(law_firm_oa_case_number) = '' THEN ? ELSE law_firm_oa_case_number END,
        law_firm_oa_guid = CASE WHEN TRIM(law_firm_oa_guid) = '' THEN ? ELSE law_firm_oa_guid END,
        revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`
    : `UPDATE contracts SET law_firm_oa_url = ?, law_firm_oa_case_number = ?, law_firm_oa_guid = ?,
        revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`
  const res = db.prepare(sql).run(
    String(oaUrl ?? cur.law_firm_oa_url ?? ''),
    String(oaCaseNumber ?? cur.law_firm_oa_case_number ?? ''),
    String(oaGuid ?? cur.law_firm_oa_guid ?? ''),
    Date.now(), retainerId, targetRev,
  )
  if (Number(res.changes) !== 1) throw new NamedApiError('revision_conflict', '委托合同已被人工修改，拒绝覆盖', 409)
  return loadRetainerRow(db, retainerId)
}
