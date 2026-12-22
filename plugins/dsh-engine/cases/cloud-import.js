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
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const MAX_CLOUD_IMPORT_BYTES = 128 * 1024 * 1024
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown'])
const MAX_TEXT_CHARS = 5_000_000
const FORBIDDEN_URL_KEYS = ['url', 'downloadUrl', 'signedUrl', 'presignedUrl', 'href', 'remoteUrl']

function defaultCreateError(code, message, status = 400, extra = undefined) {
  const err = new Error(message)
  err.code = code
  err.status = status
  if (extra !== undefined) err.extra = extra
  return err
}

function assertSafeCaseId(raw, createError) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw createError('validation_error', 'caseId must be a non-empty string', 400)
  }
  const value = raw.trim()
  if (value.length > 120 || !/^[A-Za-z0-9\u4e00-\u9fff._-]+$/.test(value) || value.startsWith('.') || value.includes('..')) {
    throw createError('validation_error', `caseId is not a safe path segment: ${JSON.stringify(value.slice(0, 40))}`, 400)
  }
  return value
}

function assertSafeFileName(raw, createError) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw createError('invalid_file_name', '文件名不能为空', 400)
  }
  const name = raw.trim()
  if (
    name.length > 120
    || name.startsWith('.')
    || name.includes('..')
    || /[\\/\0-\x1f<>:"|?*]/.test(name)
    || /[. ]$/.test(name)
  ) {
    throw createError('invalid_file_name', `文件名不安全或包含非法字符: ${JSON.stringify(name.slice(0, 40))}`, 400)
  }
  return name
}

function hasForbiddenUrlInput(input) {
  if (!input || typeof input !== 'object') return null
  for (const key of FORBIDDEN_URL_KEYS) {
    if (input[key] !== undefined && input[key] !== null && String(input[key]).trim() !== '') {
      return key
    }
  }
  return null
}

function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR'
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
  if (!objectId) return null
  const name = String(entry.name ?? entry.fileName ?? '').trim()
  if (!name) return null
  // 严格剥离任何 url / signedUrl / token 字段，不向调用方或元数据透传签名地址。
  return {
    objectId,
    name,
    version: entry.version !== undefined && entry.version !== null ? String(entry.version) : '',
    size: Number.isFinite(Number(entry.size)) ? Number(entry.size) : null,
    updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : null,
    hydrated: Boolean(entry.hydrated),
  }
}

function rowToCloudSource(row) {
  if (!row) return null
  return {
    sourceType: row.source_type,
    connectorId: row.connector_id || '',
    remoteObjectId: row.remote_object_id || '',
    sourceVersion: row.source_version || '',
    sourceUpdatedAt: row.source_updated_at ?? null,
    importedAt: row.imported_at,
    localFileName: row.local_file_name,
    sha256: row.sha256,
    size: Number(row.size),
  }
}

function ensureCloudSourceTable(db) {
  db.exec(`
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
  `)
}

/**
 * 创建网盘入件窄适配服务（可被 cases/index.js mountCloudImport 或测试套件直接复用）。
 *
 * connector 契约（只读消费方，不建签名服务、不支持上传）：
 * {
 *   id: string,
 *   label?: string,
 *   mode?: 'sync_dir' | 'remote',
 *   listEntries(opts: { caseId?: string, signal?: AbortSignal }): Promise<Array<{objectId,name,version?,size?,updatedAt?,hydrated?}>>,
 *   openDownload(opts: { caseId: string, objectId: string, expectedVersion?: string, signal?: AbortSignal }): Promise<{
 *     stream: NodeJS.ReadableStream,
 *     fileName?: string,
 *     version?: string,
 *     size?: number,
 *     sha256?: string,
 *     updatedAt?: number,
 *     expiresAt?: number,
 *   }>,
 * }
 */
export function createCloudImportService({
  evidenceStore,
  evPaths,
  access,
  recheck,
  connectors = [],
  createError = defaultCreateError,
}) {
  if (!evidenceStore?.db) throw new Error('cloud_import requires evidenceStore with db')
  if (!evPaths?.caseRoot) throw new Error('cloud_import requires evPaths.caseRoot')

  const db = evidenceStore.db
  ensureCloudSourceTable(db)

  const connectorMap = new Map()
  const addConnector = (conn) => {
    if (!conn || typeof conn !== 'object' || typeof conn.id !== 'string' || !conn.id.trim()) {
      throw createError('invalid_connector', '连接器必须提供非空 id', 400)
    }
    connectorMap.set(conn.id.trim(), conn)
  }
  for (const conn of connectors) addConnector(conn)

  const getCloudSource = (evidenceId) => {
    const row = db.prepare('SELECT * FROM evidence_cloud_sources WHERE evidence_id = ?').get(evidenceId)
    return rowToCloudSource(row)
  }

  // 挂钩 EvidenceStore.enrich，使材料行列表/详情自动回显数据源与版本（零 URL 字段）。
  evidenceStore._cloudSourceLookup = getCloudSource

  const stageRoot = () => {
    const dir = join(evPaths.caseRoot, '.cloud-import-stage')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  const evidenceDirOf = (caseId) => {
    const dir = join(evPaths.caseRoot, 'cases', caseId, 'evidence')
    mkdirSync(dir, { recursive: true })
    const st = lstatSync(dir)
    if (!st.isDirectory() || st.isSymbolicLink()) {
      throw createError('invalid_evidence_dir', '案件材料目录异常，拒绝写入', 500)
    }
    return dir
  }

  async function listEntries({ caseId, connectorId, signal }) {
    const safeCaseId = assertSafeCaseId(caseId, createError)
    if (access?.must) await access.must(safeCaseId, 'view')
    const filterId = typeof connectorId === 'string' && connectorId.trim() ? connectorId.trim() : ''
    const out = []
    for (const [id, conn] of connectorMap.entries()) {
      if (filterId && id !== filterId) continue
      signal?.throwIfAborted?.()
      const rawEntries = typeof conn.listEntries === 'function'
        ? await conn.listEntries({ caseId: safeCaseId, signal })
        : []
      const entries = (Array.isArray(rawEntries) ? rawEntries : [])
        .map(sanitizeEntry)
        .filter(Boolean)
      out.push({
        id,
        label: String(conn.label || id),
        mode: conn.mode === 'sync_dir' ? 'sync_dir' : 'remote',
        entries,
      })
    }
    return { caseId: safeCaseId, connectors: out }
  }

  async function streamToStage(stream, stagePath, { expectedSize, expectedSha256, signal, onProgress }) {
    let totalBytes = 0
    const hash = createHash('sha256')
    const out = createWriteStream(stagePath, { flags: 'w', highWaterMark: 64 * 1024 })
    try {
      for await (const rawChunk of stream) {
        if (signal?.aborted) throw createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
        totalBytes += chunk.length
        if (totalBytes > MAX_CLOUD_IMPORT_BYTES) {
          throw createError('file_too_large', '文件超过单件大小上限（128 MiB）', 413)
        }
        hash.update(chunk)
        if (!out.write(chunk)) {
          await new Promise((resolve, reject) => {
            out.once('drain', resolve)
            out.once('error', reject)
          })
        }
        if (onProgress) onProgress({ bytes: totalBytes })
      }
      await new Promise((resolve, reject) => {
        out.end((err) => (err ? reject(err) : resolve()))
      })
    } catch (error) {
      if (!out.closed) {
        await new Promise((resolve) => {
          out.once('close', resolve)
          out.destroy()
        })
      }
      if (isAbortError(error)) {
        throw createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
      }
      if (error?.code && typeof error.status === 'number') throw error
      throw createError('download_interrupted', `下载流中断或读取失败，已清理暂存且未登记：${error?.message || String(error)}`, 502)
    }

    if (totalBytes === 0) {
      throw createError('empty_file', '文件内容为空，拒绝登记空材料', 400)
    }
    if (expectedSize !== null && expectedSize !== undefined && Number.isFinite(Number(expectedSize)) && totalBytes !== Number(expectedSize)) {
      throw createError('download_incomplete', `文件字节不完整（期望 ${expectedSize}，实际 ${totalBytes}），已清理暂存且未登记`, 502)
    }
    const sha256 = hash.digest('hex')
    if (expectedSha256 && sha256 !== expectedSha256) {
      throw createError('integrity_mismatch', '文件完整性摘要校验失败，已清理暂存且未登记', 502)
    }
    return { bytes: totalBytes, sha256 }
  }

  async function stageSelectedCloudItem(input, { actor, signal, onProgress } = {}) {
    const urlKey = hasForbiddenUrlInput(input)
    if (urlKey) {
      throw createError('arbitrary_url_forbidden', `禁止传入任意下载 URL 字段（${urlKey}），只能选择已配置连接器的对象条目`, 400)
    }
    if (!input || typeof input !== 'object') {
      throw createError('validation_error', '请求体必须是对象', 400)
    }
    const caseId = assertSafeCaseId(input.caseId, createError)
    if (access?.must) await access.must(caseId, 'edit')

    const hasLocal = typeof input.localPath === 'string' && input.localPath.trim() !== ''
    const hasRemote = typeof input.connectorId === 'string' && input.connectorId.trim() !== ''
      && typeof input.remoteObjectId === 'string' && input.remoteObjectId.trim() !== ''

    if (hasLocal === hasRemote) {
      throw createError('invalid_source', '必须二选一指定 localPath（已同步文件）或 connectorId + remoteObjectId（远端授权对象）', 400)
    }

    // 团队模式禁本机路径导入（主审改口 2026-12-14）。
    if (hasLocal && access?.team && !actor?.local) {
      throw createError('local_sync_forbidden_in_team', '团队模式禁止直接导入本机路径文件', 403)
    }

    const dir = stageRoot()
    const stagePath = join(dir, `stage-${randomUUID()}.part`)
    const stageFd = openSync(stagePath, 'wx', 0o600)
    closeSync(stageFd)

    let createdTargetPath = null
    let committed = false
    let sourceMeta = null

    try {
      signal?.throwIfAborted?.()
      let rawFileName
      let staged
      let expectedVersion = input.expectedVersion !== undefined && input.expectedVersion !== null
        ? String(input.expectedVersion)
        : ''

      if (hasLocal) {
        const localPath = input.localPath.trim()
        if (!existsSync(localPath)) {
          throw createError('file_not_found', '选定的本机已同步文件不存在', 404)
        }
        const st = lstatSync(localPath)
        if (!st.isFile() || st.isSymbolicLink()) {
          throw createError('invalid_local_file', '仅允许导入普通本机已同步文件（拒绝符号链接或目录）', 400)
        }
        rawFileName = input.fileName || localPath.split(/[\\/]/).pop() || ''
        const safeName = assertSafeFileName(rawFileName, createError)
        const stream = createReadStream(localPath, { highWaterMark: 64 * 1024, signal })
        staged = await streamToStage(stream, stagePath, {
          expectedSize: st.size,
          expectedSha256: input.expectedSha256,
          signal,
          onProgress,
        })
        sourceMeta = {
          sourceType: 'local_sync',
          connectorId: '',
          remoteObjectId: typeof input.objectId === 'string' ? input.objectId.trim() : '',
          sourceVersion: typeof input.version === 'string' ? input.version.trim() : '',
          sourceUpdatedAt: Math.floor(st.mtimeMs),
          displayName: safeName,
        }
      } else {
        const connectorId = input.connectorId.trim()
        const remoteObjectId = input.remoteObjectId.trim()
        const conn = connectorMap.get(connectorId)
        if (!conn) {
          throw createError('connector_not_found', `未配置连接器：${connectorId}`, 404)
        }
        if (typeof conn.openDownload !== 'function') {
          throw createError('connector_unavailable', `连接器暂未提供授权下载能力：${connectorId}`, 501)
        }

        let dl
        try {
          dl = await conn.openDownload({
            caseId,
            objectId: remoteObjectId,
            expectedVersion: expectedVersion || undefined,
            signal,
          })
        } catch (error) {
          if (isAbortError(error)) {
            throw createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
          }
          if (error?.code === 'auth_expired' || error?.status === 401 || error?.status === 403) {
            throw createError('auth_expired', error.message || '远端授权已过期或被撤回，请重新授权', error.status || 401)
          }
          if (error?.code && typeof error.status === 'number') throw error
          throw createError('connector_error', error?.message || '远端授权下载失败', 502)
        }

        if (!dl || !dl.stream) {
          throw createError('download_stream_missing', '连接器未返回有效下载流', 502)
        }
        if (dl.expiresAt !== undefined && dl.expiresAt !== null && Number(dl.expiresAt) <= Date.now()) {
          // 若连接器已返回流但授权已过期，立即销毁流并拒绝。
          dl.stream.destroy?.()
          throw createError('auth_expired', '远端授权已过期，未导入且已清理暂存', 401)
        }

        const returnedVersion = dl.version !== undefined && dl.version !== null ? String(dl.version) : ''
        if (expectedVersion && returnedVersion && returnedVersion !== expectedVersion) {
          dl.stream.destroy?.()
          throw createError('source_version_changed', `远端版本已变更（期望 ${expectedVersion}，实际 ${returnedVersion}），请重读再导入`, 409)
        }

        const safeName = assertSafeFileName(dl.fileName || input.fileName || '', createError)
        staged = await streamToStage(dl.stream, stagePath, {
          expectedSize: dl.size,
          expectedSha256: dl.sha256,
          signal,
          onProgress,
        })

        // 注意：故意丢弃 dl.signedUrl / dl.url / dl.downloadUrl，绝不落库、绝不写审计、绝不返回。
        sourceMeta = {
          sourceType: 'remote_connector',
          connectorId,
          remoteObjectId,
          sourceVersion: returnedVersion || expectedVersion,
          sourceUpdatedAt: Number.isFinite(Number(dl.updatedAt)) ? Number(dl.updatedAt) : null,
          displayName: safeName,
        }
      }

      // 入案前复核取消与权限（捕获下载期间撤权/取消）。
      if (signal?.aborted) {
        throw createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
      }
      if (recheck && actor) {
        await recheck(actor, caseId, 'edit', signal)
      } else if (access?.must) {
        await access.must(caseId, 'edit')
      }

      // 独占占名落盘（同名不覆盖，沿 stem (2)ext 规则）。
      const evidenceDir = evidenceDirOf(caseId)
      const alloc = allocateUniqueEvidencePath(evidenceDir, sourceMeta.displayName)
      createdTargetPath = alloc.path
      try {
        await pipeline(
          createReadStream(stagePath, { highWaterMark: 64 * 1024 }),
          createWriteStream(null, { fd: alloc.fd, autoClose: true, highWaterMark: 64 * 1024 }),
        )
      } catch (error) {
        try { closeSync(alloc.fd) } catch { /* already closed by stream */ }
        throw error
      }

      // 同库原子事务登记 evidence + evidence_cloud_sources + 文本解析（P01 文本族） + 审计。
      const now = Date.now()
      const id = `ev_${randomUUID()}`
      const tag = typeof input.tag === 'string' && input.tag.trim()
        ? input.tag.trim()
        : (sourceMeta.sourceType === 'local_sync' ? '网盘同步 · 本机读取' : '网盘授权 · 远端导入')
      const ext = extname(alloc.fileName).toLowerCase()
      let parsedTextAvailable = false

      db.exec('BEGIN IMMEDIATE')
      try {
        // sourcePath 固定存 null，避免泄漏本机私有绝对路径或任何签名地址。
        evidenceStore.insert({
          id,
          caseId,
          name: sourceMeta.displayName,
          fileName: alloc.fileName,
          sourcePath: null,
          tag,
          size: staged.bytes,
          sha256: staged.sha256,
          createdAt: now,
          updatedAt: now,
        })
        db.prepare(
          `INSERT INTO evidence_cloud_sources
            (evidence_id, case_id, source_type, connector_id, remote_object_id, source_version, source_updated_at, imported_at, local_file_name, sha256, size)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          caseId,
          sourceMeta.sourceType,
          sourceMeta.connectorId,
          sourceMeta.remoteObjectId,
          sourceMeta.sourceVersion,
          sourceMeta.sourceUpdatedAt,
          now,
          alloc.fileName,
          staged.sha256,
          staged.bytes,
        )
        if (TEXT_EXTENSIONS.has(ext) && staged.bytes <= MAX_TEXT_CHARS && typeof evidenceStore.putText === 'function') {
          const text = readFileSync(alloc.path, 'utf8')
          evidenceStore.putText(id, text)
          parsedTextAvailable = true
        }
        evidenceStore.appendAudit('cloud_material_imported', id, {
          caseId,
          sourceType: sourceMeta.sourceType,
          connectorId: sourceMeta.connectorId,
          remoteObjectId: sourceMeta.remoteObjectId,
          sourceVersion: sourceMeta.sourceVersion,
          sourceUpdatedAt: sourceMeta.sourceUpdatedAt,
          localFileName: alloc.fileName,
          size: staged.bytes,
          sha256: staged.sha256,
        })
        db.exec('COMMIT')
        committed = true
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }

      const cloudSource = getCloudSource(id)
      const evidence = evidenceStore.get(id)
      return {
        evidence,
        cloudSource,
        parsedTextAvailable,
        localCopyPath: alloc.fileName,
      }
    } catch (error) {
      if (!committed && createdTargetPath) {
        try { rmSync(createdTargetPath, { force: true }) } catch { /* best-effort rollback */ }
      }
      if (isAbortError(error)) {
        throw createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
      }
      throw error
    } finally {
      // 无论成功、失败或取消，一律清理同文件系统暂存文件。
      try { rmSync(stagePath, { force: true }) } catch { /* best-effort cleanup */ }
    }
  }

  return {
    listEntries,
    stageSelectedCloudItem,
    getCloudSource,
    registerConnector: addConnector,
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
    evidenceStore,
    evPaths,
    access: cases?.access ?? comms?.access,
    recheck: comms?.recheck,
    connectors: Array.isArray(config?.cloudConnectors) ? config.cloudConnectors : [],
    createError,
  })

  comms.route('/cloud-import/entries', 'GET', (input, _actor, signal) =>
    service.listEntries({
      caseId: input?.caseId,
      connectorId: input?.connectorId,
      signal,
    }),
  )
  comms.route('/cloud-import/import', 'POST', (input, actor, signal) =>
    service.stageSelectedCloudItem(input, { actor, signal }),
  )

  return service
}
