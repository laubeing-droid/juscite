import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import { nowIso, sha256Hex } from '../../lib/shared.js'
import { authBearer, cloudError, endpoints, getAccount, outboundFetch, safeJoin } from './drives-oauth.js'
import { downloadFile, listAllFiles, onedriveUploadChunked, writeAtomic } from './drives-files.js'

function scanLocalDir(localRoot) {
  const map = new Map()
  if (!localRoot || !existsSync(localRoot)) return map
  const base = resolve(localRoot)
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (['.recycle', '.sync-conflicts', '.tmp'].includes(entry.name) || entry.name.startsWith('~') || entry.name.endsWith('.syncpart')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        const rel = relative(base, full).replaceAll('\\', '/'), st = statSync(full)
        map.set(rel, { path: rel, fullPath: full, size: st.size, mtime: st.mtimeMs, hash: st.size > 0 ? sha256Hex(readFileSync(full)) : '' })
      }
    }
  }
  walk(base)
  return map
}

function recycleLocalFile(localRoot, relPath, tag = 'deleted') {
  const src = safeJoin(localRoot, relPath)
  if (!existsSync(src)) return null
  const stamp = nowIso().replace(/[:.]/g, '-')
  const dest = safeJoin(join(resolve(localRoot), '.recycle', `${stamp}_${tag}`), relPath)
  mkdirSync(resolve(dest, '..'), { recursive: true })
  renameSync(src, dest)
  return relative(resolve(localRoot), dest).replaceAll('\\', '/')
}

function classifyPath(rel, loc, rem, base, diff) {
  if (loc && !rem) {
    if (loc.size === 0) diff.zeroByte.push({ path: rel, side: 'local' })
    else if (base) diff.deletedRemote.push({ path: rel, remoteId: base.remoteId, remoteVersion: base.remoteVersion })
    else diff.localAdded.push({ path: rel, size: loc.size, mtime: loc.mtime, hash: loc.hash })
  } else if (rem && !loc) {
    if (rem.size === 0) diff.zeroByte.push({ path: rel, side: 'remote', remoteId: rem.id })
    else if (base) diff.deletedLocal.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version })
    else diff.remoteAdded.push({ path: rel, remoteId: rem.id, version: rem.version, size: rem.size, modifiedTime: rem.modifiedTime })
  } else if (loc && rem) {
    const remMtime = rem.modifiedTime ? Date.parse(rem.modifiedTime) : 0
    if (loc.size === 0 && rem.size === 0) { diff.zeroByte.push({ path: rel, side: 'both', remoteId: rem.id }); return }
    const locChanged = base ? (loc.hash !== base.localHash || Math.abs(loc.mtime - base.localMtime) > 3000) : loc.mtime - remMtime > 3000
    const remChanged = base ? (rem.version !== base.remoteVersion || Math.abs(remMtime - base.remoteMtime) > 3000) : remMtime - loc.mtime > 3000
    if (locChanged && remChanged) diff.bothModified.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version, localHash: loc.hash, localMtime: loc.mtime, remoteMtime: remMtime })
    else if (locChanged) diff.localModified.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version, localHash: loc.hash, localMtime: loc.mtime })
    else if (remChanged) diff.remoteModified.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version, modifiedTime: rem.modifiedTime })
  }
}

export async function planSync(st, { accountId, principalId, localRoot, remoteRoot = 'root', direction = 'bidirectional', conflictPolicy = 'keep_both', signal }) {
  const account = getAccount(st, accountId, principalId, true)
  if (account.provider === 'dropbox') throw cloudError('dropbox_import_only', 400)
  const localMap = scanLocalDir(localRoot)
  const remoteRes = await listAllFiles(st, { accountId, principalId, folderId: remoteRoot === 'root' ? undefined : remoteRoot, signal })
  const remoteMap = new Map(remoteRes.files.filter(f => !f.isFolder).map(f => [f.name, f]))
  const planKey = `${account.provider}:${resolve(localRoot)}:${remoteRoot}`
  const baseline = new Map(st.db.prepare('SELECT * FROM sync_baselines WHERE planKey=?').all(planKey).map(r => [r.relPath, r]))
  const diff = { localAdded: [], remoteAdded: [], localModified: [], remoteModified: [], bothModified: [], deletedLocal: [], deletedRemote: [], zeroByte: [] }
  for (const rel of [...new Set([...localMap.keys(), ...remoteMap.keys(), ...baseline.keys()])].sort()) {
    classifyPath(rel, localMap.get(rel), remoteMap.get(rel), baseline.get(rel), diff)
  }
  const id = randomUUID(), stamp = nowIso()
  st.db.prepare('INSERT INTO sync_plans VALUES(?,?,?,?,?,?,?,?,?,?,NULL,?,?)')
    .run(id, account.provider, accountId, principalId, resolve(localRoot), remoteRoot, direction, conflictPolicy, 'planned', JSON.stringify(diff), stamp, stamp)
  return { id, provider: account.provider, localRoot: resolve(localRoot), remoteRoot, direction, conflictPolicy, status: 'planned', diff }
}

function recordBaseline(st, planKey, relPath, remoteId, remoteVersion, remoteMtime, fullPath) {
  const fstat = existsSync(fullPath) ? statSync(fullPath) : null
  const hash = fstat && fstat.size > 0 ? sha256Hex(readFileSync(fullPath)) : ''
  st.db.prepare('INSERT OR REPLACE INTO sync_baselines VALUES(?,?,?,?,?,?,?,?)')
    .run(planKey, relPath, remoteId || null, remoteVersion || null, remoteMtime || 0, fstat?.size || 0, fstat?.mtimeMs || 0, hash)
}

async function pullSyncItem(st, plan, principalId, item, signal, targetRel = item.path) {
  const dl = await downloadFile(st, { accountId: plan.accountId, principalId, fileId: item.remoteId, fileName: basename(item.path), signal })
  const dest = safeJoin(plan.localRoot, targetRel)
  writeAtomic(dest, dl.buffer)
  return dest
}

async function applyConflicts(st, { plan, planKey, principalId, diff, conflictMode, results, signal }) {
  for (const item of diff.bothModified) {
    if (signal?.aborted) { results.push({ path: item.path, status: 'cancelled' }); continue }
    if (conflictMode === 'manual') {
      results.push({ path: item.path, action: 'both_modified', status: 'conflict', conflict: true, remoteId: item.remoteId, localHash: item.localHash, remoteVersion: item.remoteVersion })
    } else if (conflictMode === 'keep_both') {
      const ext = extname(item.path), copyRel = `${item.path.slice(0, item.path.length - ext.length)}.conflict-remote${ext}`
      await pullSyncItem(st, plan, principalId, item, signal, copyRel)
      results.push({ path: item.path, action: 'both_modified', status: 'conflict_kept_both', conflict: true, conflictCopy: copyRel, remoteId: item.remoteId })
    } else if (conflictMode === 'remote_wins') {
      const dest = await pullSyncItem(st, plan, principalId, item, signal)
      recordBaseline(st, planKey, item.path, item.remoteId, item.remoteVersion, item.remoteMtime, dest)
      results.push({ path: item.path, action: 'both_modified', status: 'resolved_remote', remoteId: item.remoteId })
    } else {
      results.push({ path: item.path, action: 'both_modified', status: 'kept_local_pending_push', remoteId: item.remoteId })
    }
  }
}

async function applyPullPhase(st, { plan, planKey, principalId, diff, results, signal }) {
  for (const item of [...diff.remoteAdded, ...diff.remoteModified]) {
    if (signal?.aborted) { results.push({ path: item.path, status: 'cancelled' }); continue }
    try {
      const dest = await pullSyncItem(st, plan, principalId, item, signal)
      recordBaseline(st, planKey, item.path, item.remoteId, item.version || item.remoteVersion, item.modifiedTime ? Date.parse(item.modifiedTime) : 0, dest)
      results.push({ path: item.path, action: 'pull', status: 'ok', remoteId: item.remoteId })
    } catch (err) { results.push({ path: item.path, action: 'pull', status: 'failed', error: err.code || err.message, remoteId: item.remoteId }) }
  }
  for (const item of diff.deletedRemote) {
    if (signal?.aborted) { results.push({ path: item.path, status: 'cancelled' }); continue }
    // Never permanently delete evidence originals: move into .recycle/.
    results.push({ path: item.path, action: 'deleted_remote', status: 'recycled', recycledTo: recycleLocalFile(plan.localRoot, item.path, 'remote_deleted'), remoteId: item.remoteId })
  }
}

async function applyPushPhase(st, { plan, planKey, principalId, diff, results, signal }) {
  for (const item of [...diff.localAdded, ...diff.localModified]) {
    if (signal?.aborted) { results.push({ path: item.path, status: 'cancelled' }); continue }
    const full = safeJoin(plan.localRoot, item.path), buf = readFileSync(full)
    if (plan.provider === 'onedrive') {
      const res = await onedriveUploadChunked(st, { accountId: plan.accountId, principalId, folderId: plan.remoteRoot, fileName: basename(item.path), buffer: buf, signal })
      if (res.ok) {
        recordBaseline(st, planKey, item.path, res.id, String(Date.now()), Date.now(), full)
        results.push({ path: item.path, action: 'push', status: 'ok', remoteId: res.id, bytes: res.bytes, ranges: res.ranges })
      } else results.push({ path: item.path, action: 'push', status: res.cancelled ? 'cancelled' : 'failed', error: res.error, uncertain: !!res.uncertain, ranges: res.ranges })
    } else {
      const { accessToken } = await authBearer(st, plan.accountId, principalId), ep = endpoints(st, 'google_drive')
      const url = item.remoteId ? `${ep.uploadUrl}/files/${encodeURIComponent(item.remoteId)}?uploadType=media` : `${ep.uploadUrl}/files?uploadType=media`
      const res = await outboundFetch(st, url, { method: item.remoteId ? 'PATCH' : 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/octet-stream' }, body: buf }, signal)
      if (res.ok) {
        const body = await res.json().catch(() => ({}))
        recordBaseline(st, planKey, item.path, body.id || item.remoteId, String(body.version || Date.now()), Date.now(), full)
        results.push({ path: item.path, action: 'push', status: 'ok', remoteId: body.id || item.remoteId, bytes: buf.length })
      } else results.push({ path: item.path, action: 'push', status: 'failed', error: `google_upload_${res.status}`, uncertain: res.status >= 500 })
    }
  }
  for (const item of diff.deletedLocal) results.push({ path: item.path, action: 'deleted_local', status: 'preserved_remote_evidence', remoteId: item.remoteId })
}

export async function executeSync(st, { planId, principalId, direction, conflictPolicy, signal }) {
  const plan = st.db.prepare('SELECT * FROM sync_plans WHERE id=?').get(planId)
  if (!plan) throw cloudError('sync_plan_not_found', 404)
  if (plan.principalId !== principalId) throw cloudError('cloud_forbidden', 403)
  const dirMode = direction || plan.direction, conflictMode = conflictPolicy || plan.conflictPolicy
  const diff = JSON.parse(plan.diffJson), results = [], planKey = `${plan.provider}:${plan.localRoot}:${plan.remoteRoot}`
  for (const item of diff.zeroByte) results.push({ path: item.path, action: 'zero_byte', status: 'skipped', error: 'zero_byte_file' })
  await applyConflicts(st, { plan, planKey, principalId, diff, conflictMode, results, signal })
  if (['bidirectional', 'pull'].includes(dirMode)) await applyPullPhase(st, { plan, planKey, principalId, diff, results, signal })
  if (['bidirectional', 'push'].includes(dirMode)) await applyPushPhase(st, { plan, planKey, principalId, diff, results, signal })
  const status = signal?.aborted ? 'cancelled' : results.some(r => r.status === 'failed') ? 'partial' : 'completed'
  st.db.prepare('UPDATE sync_plans SET status=?, resultJson=?, updatedAt=? WHERE id=?').run(status, JSON.stringify(results), nowIso(), planId)
  return { id: planId, status, results }
}

export const listPlans = (st, principalId = undefined) =>
  st.db.prepare('SELECT * FROM sync_plans ORDER BY createdAt DESC').all()
    .filter(r => principalId === undefined || r.principalId === principalId)
    .map(r => ({ ...r, diff: JSON.parse(r.diffJson), results: r.resultJson ? JSON.parse(r.resultJson) : null }))

export async function runWorker(st, payload, signal) {
  if (payload.provider === 'dropbox') throw cloudError('dropbox_import_only', 400)
  const pythonCmd = process.platform === 'win32' ? 'py' : 'python3'
  const args = process.platform === 'win32' ? ['-3', '-X', 'utf8', st.workerScript] : ['-X', 'utf8', st.workerScript]
  return await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(pythonCmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = ''
    const onAbort = () => { try { child.kill('SIGTERM') } catch {} }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', chunk => { out += chunk.toString('utf8') })
    child.stderr.on('data', chunk => { err += chunk.toString('utf8') })
    child.on('error', rejectPromise)
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort)
      const lines = out.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return { raw: l } } })
      const summary = lines.findLast(l => l.type === 'summary') || { ok: code === 0, error: err || 'worker_failed' }
      resolvePromise({ exitCode: code, events: lines.filter(l => l.type !== 'summary'), summary })
    })
    child.stdin.end(JSON.stringify(payload))
  })
}
