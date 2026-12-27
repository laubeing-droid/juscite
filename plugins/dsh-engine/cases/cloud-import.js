/**
 * Juscite cases — 网盘文件入件窄适配面（P14-W60 / C091）。
 *
 * 设计要点（按施工单 + 2026-12-14 主审改口）：
 * - 复用现 cases `comms`、`evPaths`、`evidenceStore` 同库原子登记，不建第二库、不建签名服务；
 * - 仅挂两条路由：GET /cloud-import/entries、POST /cloud-import/import；
 * - 本机已同步文件（local_sync）：仅本地模式显式选择，团队模式禁本机路径，零网络签名请求；
 * - 远端授权对象（remote_connector）：仅消费已配置连接器对所选对象返回的授权下载流，
 *   禁止用户传入任意 URL，绝不将签名 URL / token 写入数据库、审计或响应；
 * - 先落同文件系统暂存（evPaths.caseRoot/.cloud-import-stage）→ 校验完整性、文件名、版本与权限
 *   → 独占占名（open 'wx' + stem (n)ext 防同名覆盖）→ 同库事务登记 evidence + evidence_cloud_sources；
 * - 任何失败/取消/过期/撤权均 rollback 并清理暂存，不落空材料；全程零上传。
 *
 * 本模块零裸依赖导入（可被运行时宿主挂载，也可被探针直接 import 做完整集成测试）。
 */
import { randomUUID } from 'node:crypto'
import { closeSync, createReadStream, createWriteStream, lstatSync, mkdirSync, openSync, rmSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { isAbortError, stageLocalFile, stageRemoteConnector, commitImportedEvidence } from './lib/materials/cloud-import-stage.js'

const FORBIDDEN_URL_KEYS = ['url', 'downloadUrl', 'signedUrl', 'presignedUrl', 'href', 'remoteUrl']

function defaultCreateError(code, message, status = 400, extra = undefined) {
  const err = new Error(message)
  err.code = code
  err.status = status
  if (extra !== undefined) err.extra = extra
  return err
}

function assertSafeCaseId(raw, createError) {
  if (typeof raw !== 'string' || !raw.trim()) throw createError('validation_error', 'caseId must be a non-empty string', 400)
  const value = raw.trim()
  if (value.length > 120 || !/^[A-Za-z0-9\u4e00-\u9fff._-]+$/.test(value) || value.startsWith('.') || value.includes('..')) {
    throw createError('validation_error', `caseId is not a safe path segment: ${JSON.stringify(value.slice(0, 40))}`, 400)
  }
  return value
}

function hasForbiddenUrlInput(input) {
  if (!input || typeof input !== 'object') return null
  for (const key of FORBIDDEN_URL_KEYS) {
    if (input[key] !== undefined && input[key] !== null && String(input[key]).trim() !== '') return key
  }
  return null
}

/** 独占创建唯一目标路径（stem (2)ext 递增，消除同名并发覆盖）。 */
export function allocateUniqueEvidencePath(dir, fileName) {
  const ext = extname(fileName)
  const stem = fileName.slice(0, fileName.length - ext.length)
  let candidateName = fileName
  for (let n = 2; ; n += 1) {
    const candidatePath = join(dir, candidateName)
    try {
      const fd = openSync(candidatePath, 'wx', 0o600)
      return { fd, fileName: candidateName, path: candidatePath }
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      candidateName = `${stem} (${n})${ext}`
    }
  }
}

function sanitizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null
  const objectId = String(entry.objectId ?? entry.id ?? '').trim()
  const name = String(entry.name ?? entry.fileName ?? '').trim()
  if (!objectId || !name) return null
  // 严格剥离任何 url / signedUrl / token 字段，不向调用方或元数据透传签名地址。
  return {
    objectId, name,
    version: entry.version !== undefined && entry.version !== null ? String(entry.version) : '',
    size: Number.isFinite(Number(entry.size)) ? Number(entry.size) : null,
    updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : null,
    hydrated: Boolean(entry.hydrated),
  }
}

function rowToCloudSource(row) {
  if (!row) return null
  return {
    sourceType: row.source_type, connectorId: row.connector_id || '', remoteObjectId: row.remote_object_id || '',
    sourceVersion: row.source_version || '', sourceUpdatedAt: row.source_updated_at ?? null,
    importedAt: row.imported_at, localFileName: row.local_file_name, sha256: row.sha256, size: Number(row.size),
  }
}

const CLOUD_SOURCE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS evidence_cloud_sources (
    evidence_id TEXT PRIMARY KEY REFERENCES evidence(id) ON DELETE CASCADE,
    case_id TEXT NOT NULL,
    source_type TEXT NOT NULL,
    connector_id TEXT NOT NULL DEFAULT '',
    remote_object_id TEXT NOT NULL DEFAULT '',
    source_version TEXT NOT NULL DEFAULT '',
    source_updated_at INTEGER,
    imported_at INTEGER NOT NULL,
    local_file_name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_evidence_cloud_sources_case
    ON evidence_cloud_sources(case_id, imported_at);
`

async function listCloudEntries(s, { caseId, connectorId, signal }) {
  const safeCaseId = assertSafeCaseId(caseId, s.createError)
  if (s.access?.must) await s.access.must(safeCaseId, 'view')
  const filterId = typeof connectorId === 'string' && connectorId.trim() ? connectorId.trim() : ''
  const out = []
  for (const [id, conn] of s.connectorMap.entries()) {
    if (filterId && id !== filterId) continue
    signal?.throwIfAborted?.()
    const rawEntries = typeof conn.listEntries === 'function' ? await conn.listEntries({ caseId: safeCaseId, signal }) : []
    const entries = (Array.isArray(rawEntries) ? rawEntries : []).map(sanitizeEntry).filter(Boolean)
    out.push({ id, label: String(conn.label || id), mode: conn.mode === 'sync_dir' ? 'sync_dir' : 'remote', entries })
  }
  return { caseId: safeCaseId, connectors: out }
}

function evidenceDirOf(s, caseId) {
  const dir = join(s.evPaths.caseRoot, 'cases', caseId, 'evidence')
  mkdirSync(dir, { recursive: true })
  const st = lstatSync(dir)
  if (!st.isDirectory() || st.isSymbolicLink()) throw s.createError('invalid_evidence_dir', '案件材料目录异常，拒绝写入', 500)
  return dir
}

async function stageSelectedCloudItemOp(s, input, { actor, signal, onProgress } = {}) {
  const urlKey = hasForbiddenUrlInput(input)
  if (urlKey) throw s.createError('arbitrary_url_forbidden', `禁止传入任意下载 URL 字段（${urlKey}），只能选择已配置连接器的对象条目`, 400)
  if (!input || typeof input !== 'object') throw s.createError('validation_error', '请求体必须是对象', 400)
  const caseId = assertSafeCaseId(input.caseId, s.createError)
  if (s.access?.must) await s.access.must(caseId, 'edit')
  const hasLocal = typeof input.localPath === 'string' && input.localPath.trim() !== ''
  const hasRemote = typeof input.connectorId === 'string' && input.connectorId.trim() !== '' && typeof input.remoteObjectId === 'string' && input.remoteObjectId.trim() !== ''
  if (hasLocal === hasRemote) throw s.createError('invalid_source', '必须二选一指定 localPath（已同步文件）或 connectorId + remoteObjectId（远端授权对象）', 400)
  // 团队模式禁本机路径导入（主审改口 2026-12-14）。
  if (hasLocal && s.access?.team && !actor?.local) throw s.createError('local_sync_forbidden_in_team', '团队模式禁止直接导入本机路径文件', 403)
  const stagePath = join(s.stageRoot(), `stage-${randomUUID()}.part`)
  closeSync(openSync(stagePath, 'wx', 0o600))
  let createdTargetPath = null, committed = false
  try {
    signal?.throwIfAborted?.()
    const { staged, sourceMeta } = hasLocal
      ? await stageLocalFile(s, input, stagePath, { signal, onProgress })
      : await stageRemoteConnector(s, caseId, input, stagePath, { signal, onProgress })
    // 入案前复核取消与权限（捕获下载期间撤权/取消）。
    if (signal?.aborted) throw s.createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
    if (s.recheck && actor) await s.recheck(actor, caseId, 'edit', signal)
    else if (s.access?.must) await s.access.must(caseId, 'edit')
    const alloc = allocateUniqueEvidencePath(evidenceDirOf(s, caseId), sourceMeta.displayName)
    createdTargetPath = alloc.path
    try {
      await pipeline(createReadStream(stagePath, { highWaterMark: 64 * 1024 }), createWriteStream(null, { fd: alloc.fd, autoClose: true, highWaterMark: 64 * 1024 }))
    } catch (error) {
      try { closeSync(alloc.fd) } catch {}
      throw error
    }
    const { id, parsedTextAvailable } = commitImportedEvidence(s, { caseId, input, alloc, staged, sourceMeta })
    committed = true
    return { evidence: s.evidenceStore.get(id), cloudSource: s.getCloudSource(id), parsedTextAvailable, localCopyPath: alloc.fileName }
  } catch (error) {
    if (!committed && createdTargetPath) try { rmSync(createdTargetPath, { force: true }) } catch {}
    if (isAbortError(error)) throw s.createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
    throw error
  } finally {
    // 无论成功、失败或取消，一律清理同文件系统暂存文件。
    try { rmSync(stagePath, { force: true }) } catch {}
  }
}

/**
 * 创建网盘入件窄适配服务（可被 cases/index.js mountCloudImport 或测试套件直接复用）。
 */
export function createCloudImportService({ evidenceStore, evPaths, access, recheck, connectors = [], createError = defaultCreateError }) {
  if (!evidenceStore?.db) throw new Error('cloud_import requires evidenceStore with db')
  if (!evPaths?.caseRoot) throw new Error('cloud_import requires evPaths.caseRoot')
  const db = evidenceStore.db
  db.exec(CLOUD_SOURCE_SCHEMA_SQL)
  const connectorMap = new Map()
  const registerConnector = (conn) => {
    if (!conn || typeof conn !== 'object' || typeof conn.id !== 'string' || !conn.id.trim()) {
      throw createError('invalid_connector', '连接器必须提供非空 id', 400)
    }
    connectorMap.set(conn.id.trim(), conn)
  }
  for (const conn of connectors) registerConnector(conn)
  const getCloudSource = (evidenceId) => rowToCloudSource(db.prepare('SELECT * FROM evidence_cloud_sources WHERE evidence_id = ?').get(evidenceId))
  // 挂钩 EvidenceStore.enrich，使材料行列表/详情自动回显数据源与版本（零 URL 字段）。
  evidenceStore._cloudSourceLookup = getCloudSource
  const stageRoot = () => {
    const dir = join(evPaths.caseRoot, '.cloud-import-stage')
    mkdirSync(dir, { recursive: true })
    return dir
  }
  const s = { db, evidenceStore, evPaths, access, recheck, createError, connectorMap, getCloudSource, stageRoot }
  return {
    listEntries: (opts) => listCloudEntries(s, opts),
    stageSelectedCloudItem: (input, opts) => stageSelectedCloudItemOp(s, input, opts),
    getCloudSource,
    registerConnector,
    stageRoot,
  }
}

/**
 * 在 cases 插件挂载两条固定路由（沿现 comms.route 认证/CSRF/错码面）：
 * - GET  /api/juscite-cases/cloud-import/entries
 * - POST /api/juscite-cases/cloud-import/import
 */
export function mountCloudImport(ctx, { cases, comms, evidenceStore, evPaths, config = {}, createError = defaultCreateError }) {
  const service = createCloudImportService({
    evidenceStore, evPaths,
    access: cases?.access ?? comms?.access,
    recheck: comms?.recheck,
    connectors: Array.isArray(config?.cloudConnectors) ? config.cloudConnectors : [],
    createError,
  })
  comms.route('/cloud-import/entries', 'GET', (input, _actor, signal) =>
    service.listEntries({ caseId: input?.caseId, connectorId: input?.connectorId, signal }),
  )
  comms.route('/cloud-import/import', 'POST', (input, actor, signal) =>
    service.stageSelectedCloudItem(input, { actor, signal }),
  )
  return service
}
