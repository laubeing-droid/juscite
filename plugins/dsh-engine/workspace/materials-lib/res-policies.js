import { existsSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ensureDirSync, err, fail, nowIso } from './mat-common.js'

const policyDbPath = (envKey, fallback) => {
  const supplied = typeof process.env[envKey] === 'string' ? process.env[envKey].trim() : ''
  return supplied !== '' ? supplied : fallback
}

function resolvePolicyPaths(dataDir, overrides = {}) {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME ? process.env.DSH_HOME : join(homedir() || '', '.dsh')
  return {
    evidence: overrides.evidence ?? policyDbPath('JUSCITE_EVIDENCE_DB', join(dataDir || '', 'modules', 'juscite.evidence.board.db')),
    docs: overrides.docs ?? policyDbPath('JUSCITE_DOCS_DB', join(home, 'data', 'juscite-docs', 'docs.db')),
    skills: overrides.skills ?? policyDbPath('JUSCITE_SKILLS_DB', join(dataDir || '', 'modules', 'juscite.skills.db')),
    cases: overrides.cases ?? policyDbPath('JUSCITE_CASES_DB', join(home, 'data', 'juscite-cases', 'cases.db')),
  }
}

function policyOpenReadOnly(path) {
  if (typeof path !== 'string' || path === '' || !existsSync(path)) return null
  try {
    const db = new DatabaseSync(path, { readOnly: true })
    try { db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON') } catch { /* ignore */ }
    return db
  } catch { return null }
}

function policyTableColumns(db, table) {
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) return null
    const columns = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => row.name))
    return columns.size ? columns : null
  } catch { return null }
}

const POLICY_PROBES = [
  ['cases', 'evidence', [
    { table: 'evidence', columns: ['id'], idOf: r => r.id, detailOf: r => ({ caseId: r.case_id ?? '' }) },
    { table: 'evidence_annotations', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: r => r.id ?? r.annotation_id ?? 'annotation', detailOf: r => ({ caseId: r.case_id ?? '' }) },
    { table: 'annotations', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: r => r.id ?? 'annotation' },
    { table: 'evidence_artifacts', columns: ['evidence_id'], idOf: r => r.id ?? 'artifact', detailOf: r => ({ caseId: r.case_id ?? '', kind: r.kind ?? '' }) },
    { table: 'evidence_derivations', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: r => r.id ?? `${r.case_id ?? ''}:${r.operation ?? ''}`, detailOf: r => ({ caseId: r.case_id ?? '' }) },
    { table: 'derived', columns: ['material_id', 'evidence_id', 'source_fid'], idOf: r => r.id ?? 'derived' },
    { table: 'evidence_segments', columns: ['evidence_id'], idOf: r => r.id ?? 'segment', detailOf: r => ({ caseId: r.case_id ?? '' }) },
    { table: 'segments', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: r => r.id ?? 'segment' },
  ]],
  ['docs', 'docs', [
    { table: 'doc_versions', columns: ['source_fid'], idOf: r => r.id ?? r.document_id ?? 'version', detailOf: r => ({ documentId: r.document_id ?? '', revision: r.revision ?? null }) },
    { table: 'docx_source_bindings', columns: ['fid'], idOf: r => r.document_id ?? 'binding', detailOf: r => ({ documentId: r.document_id ?? '' }) },
    { table: 'documents', columns: ['source_fid'], idOf: r => r.id ?? 'document' },
  ]],
  ['skills', 'skills', [
    { table: 'skill_assets', columns: ['source_fid'], idOf: r => r.id ?? r.asset_id ?? r.name ?? 'skill', detailOf: r => ({ name: r.name ?? r.title ?? '' }) },
    { table: 'skill_sources', columns: ['source_fid'], idOf: r => r.id ?? r.skill_id ?? 'skill' },
  ]],
]

function inspectPolicyDb(id, owner, path, probes, seen, references) {
  const db = policyOpenReadOnly(path)
  if (!db) return
  try {
    for (const probe of probes) {
      const columns = policyTableColumns(db, probe.table)
      if (!columns) continue
      const column = (probe.columns ?? [probe.column]).find(name => name && columns.has(name))
      if (!column || column === '__li__') continue
      for (const row of db.prepare(`SELECT * FROM "${probe.table}" WHERE "${column}" = ? LIMIT 50`).all(id)) {
        const rowId = probe.idOf ? probe.idOf(row) : (row.id ?? row.document_id ?? row)
        const key = `${owner}|${probe.table}|${String(rowId)}`
        if (seen.has(key)) continue
        seen.add(key)
        references.push({ owner, table: probe.table, id: String(rowId), ...(probe.detailOf ? probe.detailOf(row) : {}) })
      }
    }
  } catch { /* 单个引用库读错不阻断其余来源检查 */ }
  finally { try { db.close() } catch { /* ignore */ } }
}

/** 六路引用检查（纯只读；缺库/缺表跳过，不写任何库，不把读错当有引用）。 */
export function checkHardDelete(resourceId, options = {}) {
  const id = typeof resourceId === 'string' ? resourceId.trim() : ''
  if (!id) err('resource_invalid', '缺少资源 ID')
  if (id.length > 512) err('resource_invalid', '资源 ID 过长')
  const paths = resolvePolicyPaths(options.dataDir ?? process.env.JUSCITE_DATA_DIR ?? '', options.dbPaths ?? {})
  const references = [], seen = new Set()
  for (const [owner, pathKey, probes] of POLICY_PROBES) inspectPolicyDb(id, owner, paths[pathKey], probes, seen, references)
  return { ok: true, resourceId: id, deletable: references.length === 0, references }
}

const rowDto = row => ({
  id: row.id, status: row.status, revision: row.revision, label: row.label,
  path: row.path, caseId: row.case_id, createdAt: row.created_at, updatedAt: row.updated_at,
  recycledAt: row.recycled_at ?? null, deletedAt: row.deleted_at ?? null,
})

const conflictErr = (message, code, extra = {}) => Object.assign(fail(code, 409, message), extra)

function withPolicyTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* ignore */ }
    throw error
  }
}

function registerRes(ctx, input = {}) {
  const id = typeof input.id === 'string' ? input.id.trim() : ''
  if (!id || id.length > 512) err('resource_invalid', '缺少资源 ID')
  const status = input.status ?? 'pending'
  if (!['pending', 'available', 'recycled'].includes(status)) err('resource_status_invalid', '资源状态无效')
  const label = typeof input.label === 'string' ? input.label : ''
  const path = typeof input.path === 'string' ? input.path : ''
  const caseId = typeof input.caseId === 'string' ? input.caseId : ''
  const stamp = nowIso()
  const existing = ctx.db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)
  if (existing) {
    if (existing.status === status && existing.label === label && existing.path === path && existing.case_id === caseId) {
      return { ok: true, resource: rowDto(existing), reused: true }
    }
    ctx.db.prepare('UPDATE resource_policies SET status=?, label=?, path=?, case_id=?, updated_at=?, revision=revision+1 WHERE id=?')
      .run(status, label, path, caseId, stamp, id)
    return { ok: true, resource: rowDto(ctx.db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)), reused: false }
  }
  ctx.db.prepare('INSERT INTO resource_policies (id,status,revision,label,path,case_id,created_at,updated_at) VALUES (?,?,1,?,?,?,?,?)')
    .run(id, status, label, path, caseId, stamp, stamp)
  return { ok: true, resource: rowDto(ctx.db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)), reused: false }
}

function hardDeleteRes(ctx, input = {}) {
  const id = typeof input.resourceId === 'string' ? input.resourceId.trim() : ''
  if (!id) err('resource_invalid', '缺少资源 ID')
  if (input.confirm !== true) err('resource_delete_unconfirmed', '硬删除须显式确认（confirm=true）')
  const hasRevision = input.expectedRevision !== undefined && input.expectedRevision !== null
  return withPolicyTx(ctx.db, () => {
    const row = ctx.db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)
    if (!row) err('resource_not_found', '找不到该资源', 404)
    if (row.status === 'deleted') err('resource_already_deleted', '资源已删除', 410)
    if (hasRevision && Number(input.expectedRevision) !== row.revision) throw conflictErr('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
    const verdict = ctx.check(id)
    if (!verdict.deletable) throw conflictErr('存在引用的材料不可硬删，只能移入回收；请查看引用位置', 'resource_in_use', { references: verdict.references, revision: row.revision })
    let removedPath = ''
    if (row.path) {
      if (typeof ctx.deleteFile === 'function') ctx.deleteFile(row.path, row)
      else rmSync(row.path, { force: true })
      removedPath = row.path
    }
    const stamp = nowIso()
    const changed = ctx.db.prepare("UPDATE resource_policies SET status='deleted', deleted_at=?, updated_at=?, revision=revision+1 WHERE id=? AND revision=?").run(stamp, stamp, id, row.revision)
    if (Number(changed.changes) !== 1) throw conflictErr('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
    return { ok: true, deleted: true, resourceId: id, revision: row.revision + 1, removedPath, references: [] }
  })
}

function recycleRes(ctx, input = {}) {
  const id = typeof input.resourceId === 'string' ? input.resourceId.trim() : ''
  if (!id) err('resource_invalid', '缺少资源 ID')
  const hasRevision = input.expectedRevision !== undefined && input.expectedRevision !== null
  return withPolicyTx(ctx.db, () => {
    const row = ctx.db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)
    if (!row) err('resource_not_found', '找不到该资源', 404)
    if (row.status === 'deleted') err('resource_already_deleted', '资源已删除', 410)
    if (row.status === 'recycled') return { ok: true, recycled: true, resourceId: id, revision: row.revision, reused: true, references: ctx.check(id).references }
    if (hasRevision && Number(input.expectedRevision) !== row.revision) throw conflictErr('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
    const verdict = ctx.check(id), stamp = nowIso()
    const changed = ctx.db.prepare("UPDATE resource_policies SET status='recycled', recycled_at=?, updated_at=?, revision=revision+1 WHERE id=? AND revision=?").run(stamp, stamp, id, row.revision)
    if (Number(changed.changes) !== 1) throw conflictErr('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
    return { ok: true, recycled: true, resourceId: id, revision: row.revision + 1, originalBytesKept: true, references: verdict.references }
  })
}

export function createResourcePolicies({ dataDir, deleteFile, dbPaths } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) err('resource_policy_storage_unavailable', '资源目录尚未配置', 503)
  const base = ensureDirSync(join(dataDir, 'workspace-data', 'resources'))
  const db = new DatabaseSync(join(base, 'resource-policies.db'))
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000')
  db.exec(`CREATE TABLE IF NOT EXISTS resource_policies (
    id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'pending', revision INTEGER NOT NULL DEFAULT 1,
    label TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', case_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, recycled_at TEXT, deleted_at TEXT)`)
  const check = resourceId => checkHardDelete(resourceId, { dataDir, dbPaths })
  const ctx = { db, deleteFile, check }
  return {
    registerResource: input => registerRes(ctx, input),
    checkHardDelete: check,
    hardDelete: input => hardDeleteRes(ctx, input),
    recycle: input => recycleRes(ctx, input),
    listResources: () => ({ ok: true, resources: db.prepare('SELECT * FROM resource_policies ORDER BY created_at, id').all().map(rowDto) }),
    close() { try { db.close() } catch { /* 可重复释放 */ } },
  }
}

/** 把资源策略路由挂到 workspace apiRoute 上（同源 HTTP 面；客户端硬删对话框使用）。 */
export function mountResourcePolicyRoutes({ apiRoute, json, policies }) {
  const respond = fn => async request => {
    try { return json(await fn(request)) } catch (error) {
      return json({
        ok: false, code: error.code || 'resource_error', error: error.message,
        ...(error.references ? { references: error.references } : {}),
        ...(error.revision !== undefined ? { revision: error.revision } : {}),
      }, Number(error.status) || 400)
    }
  }
  apiRoute('/resources/register', ['POST'], respond(async req => policies.registerResource(await req.json() ?? {})))
  apiRoute('/resources', ['GET', 'HEAD'], respond(async () => policies.listResources()))
  apiRoute('/resources/hard-delete/check', ['GET', 'POST'], respond(async req => {
    const input = req.method === 'POST' ? (await req.json() ?? {}) : Object.fromEntries(new URL(req.url).searchParams)
    return policies.checkHardDelete(input.resourceId ?? input.id ?? '')
  }))
  apiRoute('/resources/hard-delete', ['POST'], respond(async req => policies.hardDelete(await req.json() ?? {})))
  apiRoute('/resources/recycle', ['POST'], respond(async req => policies.recycle(await req.json() ?? {})))
}
