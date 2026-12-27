import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, lstatSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { runImmediate } from './tx.js'

const MAX_CLOUD_IMPORT_BYTES = 128 * 1024 * 1024
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown'])
const MAX_TEXT_CHARS = 5_000_000

export const isAbortError = (error) => error?.name === 'AbortError' || error?.code === 'ABORT_ERR'

export function assertSafeFileName(raw, createError) {
  if (typeof raw !== 'string' || !raw.trim()) throw createError('invalid_file_name', '文件名不能为空', 400)
  const name = raw.trim()
  if (name.length > 120 || name.startsWith('.') || name.includes('..') || /[\\/\0-\x1f<>:"|?*]/.test(name) || /[. ]$/.test(name)) {
    throw createError('invalid_file_name', `文件名不安全或包含非法字符: ${JSON.stringify(name.slice(0, 40))}`, 400)
  }
  return name
}

export async function streamToStage(stream, stagePath, { expectedSize, expectedSha256, signal, onProgress, createError }) {
  let totalBytes = 0
  const hash = createHash('sha256')
  const out = createWriteStream(stagePath, { flags: 'w', highWaterMark: 64 * 1024 })
  try {
    for await (const rawChunk of stream) {
      if (signal?.aborted) throw createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
      totalBytes += chunk.length
      if (totalBytes > MAX_CLOUD_IMPORT_BYTES) throw createError('file_too_large', '文件超过单件大小上限（128 MiB）', 413)
      hash.update(chunk)
      if (!out.write(chunk)) {
        await new Promise((resolve, reject) => { out.once('drain', resolve); out.once('error', reject) })
      }
      if (onProgress) onProgress({ bytes: totalBytes })
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())))
  } catch (error) {
    if (!out.closed) await new Promise((resolve) => { out.once('close', resolve); out.destroy() })
    if (isAbortError(error)) throw createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
    if (error?.code && typeof error.status === 'number') throw error
    throw createError('download_interrupted', `下载流中断或读取失败，已清理暂存且未登记：${error?.message || String(error)}`, 502)
  }
  if (totalBytes === 0) throw createError('empty_file', '文件内容为空，拒绝登记空材料', 400)
  if (expectedSize !== null && expectedSize !== undefined && Number.isFinite(Number(expectedSize)) && totalBytes !== Number(expectedSize)) {
    throw createError('download_incomplete', `文件字节不完整（期望 ${expectedSize}，实际 ${totalBytes}），已清理暂存且未登记`, 502)
  }
  const sha256 = hash.digest('hex')
  if (expectedSha256 && sha256 !== expectedSha256) throw createError('integrity_mismatch', '文件完整性摘要校验失败，已清理暂存且未登记', 502)
  return { bytes: totalBytes, sha256 }
}

export async function stageLocalFile(s, input, stagePath, { signal, onProgress }) {
  const localPath = input.localPath.trim()
  if (!existsSync(localPath)) throw s.createError('file_not_found', '选定的本机已同步文件不存在', 404)
  const st = lstatSync(localPath)
  if (!st.isFile() || st.isSymbolicLink()) {
    throw s.createError('invalid_local_file', '仅允许导入普通本机已同步文件（拒绝符号链接或目录）', 400)
  }
  const safeName = assertSafeFileName(input.fileName || localPath.split(/[\\/]/).pop() || '', s.createError)
  const stream = createReadStream(localPath, { highWaterMark: 64 * 1024, signal })
  const staged = await streamToStage(stream, stagePath, {
    expectedSize: st.size, expectedSha256: input.expectedSha256, signal, onProgress, createError: s.createError,
  })
  return {
    staged,
    sourceMeta: {
      sourceType: 'local_sync', connectorId: '',
      remoteObjectId: typeof input.objectId === 'string' ? input.objectId.trim() : '',
      sourceVersion: typeof input.version === 'string' ? input.version.trim() : '',
      sourceUpdatedAt: Math.floor(st.mtimeMs), displayName: safeName,
    },
  }
}

export async function stageRemoteConnector(s, caseId, input, stagePath, { signal, onProgress }) {
  const connectorId = input.connectorId.trim(), remoteObjectId = input.remoteObjectId.trim()
  const expectedVersion = input.expectedVersion !== undefined && input.expectedVersion !== null ? String(input.expectedVersion) : ''
  const conn = s.connectorMap.get(connectorId)
  if (!conn) throw s.createError('connector_not_found', `未配置连接器：${connectorId}`, 404)
  if (typeof conn.openDownload !== 'function') throw s.createError('connector_unavailable', `连接器暂未提供授权下载能力：${connectorId}`, 501)
  let dl
  try {
    dl = await conn.openDownload({ caseId, objectId: remoteObjectId, expectedVersion: expectedVersion || undefined, signal })
  } catch (error) {
    if (isAbortError(error)) throw s.createError('import_cancelled', '导入已取消，已清理暂存且未登记', 499)
    if (error?.code === 'auth_expired' || error?.status === 401 || error?.status === 403) {
      throw s.createError('auth_expired', error.message || '远端授权已过期或被撤回，请重新授权', error.status || 401)
    }
    if (error?.code && typeof error.status === 'number') throw error
    throw s.createError('connector_error', error?.message || '远端授权下载失败', 502)
  }
  if (!dl || !dl.stream) throw s.createError('download_stream_missing', '连接器未返回有效下载流', 502)
  if (dl.expiresAt !== undefined && dl.expiresAt !== null && Number(dl.expiresAt) <= Date.now()) {
    dl.stream.destroy?.()
    throw s.createError('auth_expired', '远端授权已过期，未导入且已清理暂存', 401)
  }
  const returnedVersion = dl.version !== undefined && dl.version !== null ? String(dl.version) : ''
  if (expectedVersion && returnedVersion && returnedVersion !== expectedVersion) {
    dl.stream.destroy?.()
    throw s.createError('source_version_changed', `远端版本已变更（期望 ${expectedVersion}，实际 ${returnedVersion}），请重读再导入`, 409)
  }
  const safeName = assertSafeFileName(dl.fileName || input.fileName || '', s.createError)
  const staged = await streamToStage(dl.stream, stagePath, {
    expectedSize: dl.size, expectedSha256: dl.sha256, signal, onProgress, createError: s.createError,
  })
  // 注意：故意丢弃 dl.signedUrl / dl.url / dl.downloadUrl，绝不落库、绝不写审计、绝不返回。
  return {
    staged,
    sourceMeta: {
      sourceType: 'remote_connector', connectorId, remoteObjectId,
      sourceVersion: returnedVersion || expectedVersion,
      sourceUpdatedAt: Number.isFinite(Number(dl.updatedAt)) ? Number(dl.updatedAt) : null, displayName: safeName,
    },
  }
}

export function commitImportedEvidence(s, { caseId, input, alloc, staged, sourceMeta }) {
  const now = Date.now(), id = `ev_${randomUUID()}`
  const tag = typeof input.tag === 'string' && input.tag.trim()
    ? input.tag.trim()
    : (sourceMeta.sourceType === 'local_sync' ? '网盘同步 · 本机读取' : '网盘授权 · 远端导入')
  const ext = extname(alloc.fileName).toLowerCase()
  let parsedTextAvailable = false
  runImmediate(s.db, () => {
    // sourcePath 固定存 null，避免泄漏本机私有绝对路径或任何签名地址。
    s.evidenceStore.insert({
      id, caseId, name: sourceMeta.displayName, fileName: alloc.fileName, sourcePath: null, tag,
      size: staged.bytes, sha256: staged.sha256, createdAt: now, updatedAt: now,
    })
    s.db.prepare(
      `INSERT INTO evidence_cloud_sources
        (evidence_id, case_id, source_type, connector_id, remote_object_id, source_version, source_updated_at, imported_at, local_file_name, sha256, size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, caseId, sourceMeta.sourceType, sourceMeta.connectorId, sourceMeta.remoteObjectId,
      sourceMeta.sourceVersion, sourceMeta.sourceUpdatedAt, now, alloc.fileName, staged.sha256, staged.bytes)
    if (TEXT_EXTENSIONS.has(ext) && staged.bytes <= MAX_TEXT_CHARS && typeof s.evidenceStore.putText === 'function') {
      s.evidenceStore.putText(id, readFileSync(alloc.path, 'utf8'))
      parsedTextAvailable = true
    }
    s.evidenceStore.appendAudit('cloud_material_imported', id, {
      caseId, sourceType: sourceMeta.sourceType, connectorId: sourceMeta.connectorId,
      remoteObjectId: sourceMeta.remoteObjectId, sourceVersion: sourceMeta.sourceVersion,
      sourceUpdatedAt: sourceMeta.sourceUpdatedAt, localFileName: alloc.fileName, size: staged.bytes, sha256: staged.sha256,
    })
  })
  return { id, parsedTextAvailable }
}
