/** Portable V2/V3 import-export state application and legal delivery scoped-export helpers for backup.js. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { writeJsonAtomicSync } from '../../lib/shared.js'
import { errorOf } from './config.js'
import { runBackupWorker } from './assets.js'

const EMPTY_PORTABLE = () => ({
  version: 3, entities: {}, conflicts: [], relations: [], folders: [],
  pathTree: [], structuralSets: [], conversations: [], actionTrail: [], missing: [], sidecar: {},
})

export function readPortableState(filePath) {
  if (!existsSync(filePath)) return EMPTY_PORTABLE()
  try { return JSON.parse(readFileSync(filePath, 'utf8')) } catch { return EMPTY_PORTABLE() }
}

export function savePortableState(filePath, state) {
  writeJsonAtomicSync(filePath, state, 0o600)
  return state
}

function mergeUnique(arr, incoming, keyFn) {
  const seen = new Set(arr.map(keyFn))
  for (const item of incoming || []) {
    const k = keyFn(item)
    if (!seen.has(k)) { arr.push(item); seen.add(k) }
  }
}

export async function runPortableImportPreview(ctx, zipPath) {
  const pathStr = typeof zipPath === 'string' ? zipPath : zipPath?.zipPath
  if (!pathStr || !isAbsolute(pathStr) || !existsSync(pathStr)) {
    throw errorOf('portable_archive_missing', '请选择存在的迁移包 ZIP 文件。', 400)
  }
  const existing = readPortableState(ctx.portableStatePath).entities
  const result = await runBackupWorker({ operation: 'portable-prepare', zipPath: pathStr, existing }, { python: ctx.python })
  const id = `backup_${randomUUID()}`
  const now = new Date().toISOString()
  ctx.persist({ id, operation: 'portable-prepare', status: 'prepared', zipPath: pathStr, result, startedAt: now, finishedAt: now })
  return { ok: true, job: id, ...result }
}

async function applyPortableEntities(state, preview, { failAt, portableOwners }) {
  const done = [], skipped = [], conflicts = [], failed = [], missing = []
  for (const mapItem of preview.mapping || []) {
    const eid = mapItem.id
    if (failAt && eid === failAt) { failed.push({ id: eid, error: 'apply_write_failed' }); continue }
    const sourceEnt = (preview.entities || []).find(e => String(e.id || e.stableId || '') === eid) || mapItem
    if (mapItem.missing) missing.push({ id: eid, revision: mapItem.revision, reason: 'missing_history_bytes' })
    const prev = state.entities[eid]
    if (prev) {
      const sameHash = prev.sha256 && mapItem.sha256 && prev.sha256 === mapItem.sha256
      const sameNoBytes = !prev.sha256 && !mapItem.sha256 && prev.revision === mapItem.revision
      if (sameHash || sameNoBytes) { skipped.push({ id: eid, reason: 'idempotent' }); continue }
      const conflictRec = {
        id: eid, existingRevision: prev.revision, incomingRevision: mapItem.revision,
        existingSha256: prev.sha256 || null, incomingSha256: mapItem.sha256 || null,
        conflictRevision: `${mapItem.revision}-conflict`, recordedAt: new Date().toISOString(),
      }
      state.conflicts.push(conflictRec)
      conflicts.push(conflictRec)
      continue
    }
    const record = { ...sourceEnt, id: eid, revision: mapItem.revision, sha256: mapItem.sha256 ?? null, missing: Boolean(mapItem.missing), importedAt: new Date().toISOString() }
    if (typeof portableOwners?.applyEntity === 'function') {
      try { await portableOwners.applyEntity(record) } catch (err) {
        failed.push({ id: eid, error: err?.code || 'owner_write_failed', message: err instanceof Error ? err.message : String(err) })
        continue
      }
    }
    state.entities[eid] = record
    done.push(eid)
  }
  return { done, skipped, conflicts, failed, missing }
}

export async function runPortableImportApply(ctx, jobId, opts = {}) {
  const targetId = typeof jobId === 'string' ? jobId : jobId?.jobId || jobId?.job
  const failAt = typeof jobId === 'object' && jobId !== null ? (jobId.failAt ?? opts.failAt) : opts.failAt
  const loaded = ctx.status(targetId).job
  if (loaded.operation !== 'portable-prepare' || !loaded.result?.ok) {
    throw errorOf('portable_plan_invalid', '迁移预览已失效，请重新执行 prepare。', 400)
  }
  const state = readPortableState(ctx.portableStatePath)
  const preview = loaded.result
  const { done, skipped, conflicts, failed, missing } = await applyPortableEntities(state, preview, { failAt, portableOwners: ctx.portableOwners })
  mergeUnique(state.relations, preview.relations, r => JSON.stringify([r.from || r.sourceId, r.to || r.targetId, r.type || '']))
  mergeUnique(state.folders, preview.folders, f => JSON.stringify(f.id || f.path || f))
  mergeUnique(state.pathTree, preview.pathTree, p => JSON.stringify(p))
  mergeUnique(state.structuralSets, preview.structuralSets, s => JSON.stringify(s.id || s))
  mergeUnique(state.conversations, preview.conversations, c => JSON.stringify(c.id || c))
  mergeUnique(state.actionTrail, (preview.actionTrail || []).map(a => ({ ...a, archiveOnly: true, replayAllowed: false })), a => JSON.stringify(a.id || a))
  state.missing = missing
  state.sidecar = { ...(state.sidecar || {}), ...(preview.sidecar || {}) }
  state.compatMode = preview.compatMode
  state.missingV3Fields = preview.missingV3Fields || []
  savePortableState(ctx.portableStatePath, state)
  const applyStatus = failed.length > 0 ? 'PARTIAL' : 'completed'
  const result = {
    ok: failed.length === 0, status: applyStatus, compatMode: preview.compatMode,
    missingV3Fields: preview.missingV3Fields || [], done, skipped, conflicts, failed, missing,
    replayedActions: 0, actionTrailArchiveOnly: (preview.actionTrail || []).length,
  }
  const now = new Date().toISOString()
  const applyJob = { id: `backup_${randomUUID()}`, operation: 'portable-apply', sourceJob: targetId, status: applyStatus, result, startedAt: now, finishedAt: now }
  ctx.persist(applyJob)
  return { ...result, job: applyJob.id }
}

function classifyDeliveryItems(rawItems) {
  const included = [], denied = [], missing = [], manifestItems = []
  for (const item of rawItems) {
    const filePath = item?.path ? String(item.path) : ''
    const base = {
      id: String(item?.id ?? item?.path ?? randomUUID()), kind: String(item?.kind ?? 'doc'), path: filePath,
      revision: item?.revision ?? 1, isShared: Boolean(item?.isShared), isExternal: Boolean(item?.isExternal),
    }
    if (item?.authorized === false) {
      const entry = { ...base, status: 'denied', reason: String(item?.reason ?? 'permission_denied') }
      denied.push(entry); manifestItems.push(entry)
    } else if (!filePath || !existsSync(filePath)) {
      const entry = { ...base, status: 'missing', reason: String(item?.reason ?? 'missing_bytes') }
      missing.push(entry); manifestItems.push(entry)
    } else {
      const entry = { ...base, status: 'included', reason: null }
      included.push(entry); manifestItems.push(entry)
    }
  }
  return { included, denied, missing, manifestItems }
}

export async function runScopedExport(ctx, params = {}, owner) {
  const id = `backup_${randomUUID()}`
  const outDir = params.outDir && isAbsolute(params.outDir) ? params.outDir : join(ctx.exportsDir, id)
  mkdirSync(outDir, { recursive: true })
  const rawItems = Array.isArray(params.items) ? params.items : []
  const actor = owner ?? params.actor ?? null
  const { included, denied, missing, manifestItems } = classifyDeliveryItems(rawItems)
  const status = (denied.length > 0 || missing.length > 0) ? 'partial' : 'completed'
  const manifest = {
    id, type: 'legal_delivery', status, scope: params.scope && typeof params.scope === 'object' ? params.scope : {},
    actor, requested: rawItems.length, included: included.length, denied: denied.length, missing: missing.length,
    summary: `${included.length}/${rawItems.length}`, items: manifestItems, createdAt: new Date().toISOString(),
  }
  const archivePath = join(outDir, `${id}.zip`)
  const workerRes = await runBackupWorker({ operation: 'scoped-export', archive: archivePath, manifest, items: included }, { python: ctx.python })
  const job = {
    id, type: 'legal_delivery', operation: 'scoped-export', status, actor, target: outDir,
    archive: workerRes.archive || archivePath, manifest, startedAt: manifest.createdAt, finishedAt: new Date().toISOString(),
  }
  ctx.persist(job)
  return { ok: true, id, type: 'legal_delivery', status, archive: job.archive, manifest }
}

export function verifyDeliveryReadable(stateDir, id, actor) {
  const path = join(stateDir, `${String(id).replace(/[^a-zA-Z0-9_-]/g, '')}.json`)
  if (!existsSync(path)) throw errorOf('delivery_not_found', '未找到交付包记录。', 404)
  const job = JSON.parse(readFileSync(path, 'utf8'))
  if (job.type !== 'legal_delivery') throw errorOf('delivery_type_mismatch', '该作业不是法律交付包。', 400)
  if (job.actor && actor && String(job.actor) !== String(actor)) throw errorOf('delivery_forbidden', '无权下载该交付包。', 403)
  return { ok: true, id: job.id, type: job.type, status: job.status, archive: job.archive, manifest: job.manifest }
}
