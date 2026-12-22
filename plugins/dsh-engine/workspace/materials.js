/**
 * P13-W11 稳定材料 ID、版本跟踪与分段读取（K0376 / K0441 / K0227）。
 *
 * materials.json 位于 dataDir 下，原子写（temp + rename，沿用 profile.js 样式）。
 * - registerMaterial(relPath, stat, opts): 生成并保存稳定 materialId 与 revision。
 * - resolveMaterial(caseId, materialId, opts): 按 FID 找回当前路径；若已移动/改名仍可定位并标 relocated。
 * - updateMaterialPath(caseId, fromRel, toRel): 文件/目录移动或重命名后同步路径（保持 FID 不变）。
 * - readMaterialSegment(root, relPath, offset, maxBytes): 按字节偏移分段读取 UTF-8 文本，
 *   拒绝二进制与越界/符号链接逃逸，无静默截断，返回 { text, next_offset, has_more }。
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { lstat, open, mkdir, rename, copyFile, unlink } from 'node:fs/promises'
import { dirname, join, extname, basename } from 'node:path'
import { resolveInRoot, realpathGuard } from './files.js'

const MAX_SEGMENT_BYTES = 1024 * 1024
const DEFAULT_SEGMENT_BYTES = 64 * 1024

function normRel(rel) {
  return String(rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '')
}

function storePathOf(dataDir) {
  if (!dataDir) return null
  return join(dataDir, 'materials.json')
}

function loadStore(filePath) {
  if (!filePath || !existsSync(filePath)) return { version: 1, items: {} }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
      return parsed
    }
  } catch {
    // 损坏文件按空表回退读出，写入时以原子替换修复
  }
  return { version: 1, items: {} }
}

function saveStore(filePath, data) {
  if (!filePath) return false
  mkdirSync(dirname(filePath), { recursive: true })
  const temp = `${filePath}.${randomUUID()}.tmp`
  writeFileSync(temp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, filePath)
  return true
}

function computeMaterialId(caseId, relPath, stat, explicitId) {
  if (typeof explicitId === 'string' && explicitId.trim()) return explicitId.trim()
  const seed = [
    String(caseId || 'default'),
    String(stat?.sha256 || stat?.revision || ''),
    normRel(relPath),
    stat?.size !== undefined ? String(stat.size) : '',
  ].join('|')
  return 'mat_' + createHash('sha256').update(seed).digest('hex').slice(0, 16)
}

function computeRevision(stat, explicitRevision) {
  if (typeof explicitRevision === 'string' && explicitRevision.trim()) return explicitRevision.trim()
  if (typeof stat?.revision === 'string' && stat.revision.trim()) return stat.revision.trim()
  if (typeof stat?.sha256 === 'string' && stat.sha256.trim()) return stat.sha256.slice(0, 16)
  const size = Number(stat?.size ?? 0)
  const mtime = Math.round(Number(stat?.mtimeMs ?? (stat?.mtime ? new Date(stat.mtime).getTime() : 0)))
  return createHash('sha256').update(`${size}:${mtime}`).digest('hex').slice(0, 16)
}

function looksBinary(buffer) {
  const end = Math.min(buffer.length, 1024)
  for (let i = 0; i < end; i += 1) {
    if (buffer[i] === 0) return true
  }
  return false
}

/**
 * 在给定的 UTF-8 buffer 结尾找最后一个完整码点边界，避免跨分段切坏多字节字符。
 */
function safeUtf8End(buffer, isEof) {
  if (isEof || buffer.length === 0) return buffer.length
  let i = buffer.length - 1
  let cont = 0
  while (i >= 0 && (buffer[i] & 0b11000000) === 0b10000000 && cont < 3) {
    i -= 1
    cont += 1
  }
  if (i < 0) return buffer.length
  const lead = buffer[i]
  let expected = 1
  if ((lead & 0b11100000) === 0b11000000) expected = 2
  else if ((lead & 0b11110000) === 0b11100000) expected = 3
  else if ((lead & 0b11111000) === 0b11110000) expected = 4
  const have = buffer.length - i
  return have < expected ? i : buffer.length
}

function matError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, workspaceStatus: status })
}

export function createMaterialsStore({ dataDir } = {}) {
  const filePath = storePathOf(dataDir)
  let state = loadStore(filePath)

  const persist = () => {
    if (filePath) saveStore(filePath, state)
  }

  function keyFor(caseId, materialId) {
    return `${String(caseId || '')}::${String(materialId || '')}`
  }

  function findByPath(caseId, relPath) {
    const target = normRel(relPath)
    const cid = String(caseId || '')
    for (const row of Object.values(state.items)) {
      if (row && row.caseId === cid && normRel(row.path) === target) return row
    }
    return null
  }

  function registerMaterial(relPath, stat = {}, opts = {}) {
    const caseId = String(opts.caseId || stat.caseId || 'default')
    const rel = normRel(relPath)
    if (!rel) throw matError('material_path_required', '缺少材料相对路径', 400)
    const existingByPath = findByPath(caseId, rel)
    const materialId = opts.materialId || existingByPath?.materialId || computeMaterialId(caseId, rel, stat, opts.explicitId)
    const revision = computeRevision(stat, opts.revision)
    const key = keyFor(caseId, materialId)
    const prev = state.items[key]
    const size = Number(stat?.size ?? prev?.size ?? 0)
    const mtime = stat?.mtimeMs !== undefined
      ? Number(stat.mtimeMs)
      : (stat?.mtime ? new Date(stat.mtime).getTime() : (prev?.mtime ?? Date.now()))
    const entry = {
      materialId,
      caseId,
      path: rel,
      revision,
      size,
      mtime,
      ...(prev?.relocated ? { relocated: prev.relocated } : {}),
    }
    state.items[key] = entry
    persist()
    return entry
  }

  function resolveMaterial(caseId, materialId, opts = {}) {
    const cid = String(caseId || '')
    const mid = String(materialId || '')
    const row = state.items[keyFor(cid, mid)]
    if (!row) {
      return { ok: false, error: 'material_not_found', materialId: mid, caseId: cid }
    }
    let abs = null
    let exists = false
    if (opts.root) {
      abs = resolveInRoot(opts.root, row.path)
      if (!abs || !realpathGuard(opts.root, abs)) {
        return { ok: false, error: 'material_path_escaped', materialId: mid, caseId: cid, path: row.path }
      }
      exists = existsSync(abs)
    }
    return {
      ok: true,
      materialId: row.materialId,
      caseId: row.caseId,
      path: row.path,
      abs,
      exists,
      revision: row.revision,
      size: row.size,
      mtime: row.mtime,
      ...(row.relocated ? { relocated: row.relocated } : {}),
    }
  }

  function updateMaterialPath(caseId, fromRel, toRel) {
    const cid = String(caseId || '')
    const from = normRel(fromRel)
    const to = normRel(toRel)
    if (!from || !to || from === to) return 0
    let count = 0
    const now = Date.now()
    for (const row of Object.values(state.items)) {
      if (!row || row.caseId !== cid) continue
      const cur = normRel(row.path)
      if (cur === from || cur.startsWith(`${from}/`)) {
        const nextPath = to + cur.slice(from.length)
        row.relocated = { from: cur, to: nextPath, at: now }
        row.path = nextPath
        count += 1
      }
    }
    if (count > 0) persist()
    return count
  }

  function listMaterials(caseId) {
    const cid = String(caseId || '')
    return Object.values(state.items).filter((row) => row && row.caseId === cid)
  }

  function documentRefFor(caseId, relPath, { coverage = 'full', revision = null } = {}) {
    const hit = findByPath(caseId, relPath)
    if (!hit) return { materialId: null }
    return {
      materialId: hit.materialId,
      revision: revision || hit.revision,
      coverage,
      ...(hit.relocated ? { relocated: hit.relocated } : {}),
    }
  }

  return {
    filePath,
    registerMaterial,
    resolveMaterial,
    findByPath,
    updateMaterialPath,
    listMaterials,
    documentRefFor,
  }
}

const defaultMemoryStore = createMaterialsStore({})

export function registerMaterial(relPath, stat, opts) {
  if (opts?.dataDir) return createMaterialsStore({ dataDir: opts.dataDir }).registerMaterial(relPath, stat, opts)
  return defaultMemoryStore.registerMaterial(relPath, stat, opts)
}

export function resolveMaterial(caseId, materialId, opts) {
  if (opts?.dataDir) return createMaterialsStore({ dataDir: opts.dataDir }).resolveMaterial(caseId, materialId, opts)
  return defaultMemoryStore.resolveMaterial(caseId, materialId, opts)
}

/**
 * 按字节偏移安全分段读取案卷内文本文件。
 * 拒绝越界、符号链接逃逸与二进制文件；返回精确的 next_offset 与 has_more。
 */
export async function readMaterialSegment(root, relPath, offset = 0, maxBytes = DEFAULT_SEGMENT_BYTES) {
  const rel = normRel(relPath)
  const resolved = resolveInRoot(root, rel)
  if (!resolved || !realpathGuard(root, resolved)) {
    throw matError('path_escaped', '路径越界：只能访问案卷目录内的文件', 400)
  }
  const info = await lstat(resolved).catch((err) => {
    if (err && err.code === 'ENOENT') throw matError('file_not_found', `文件不存在: ${rel}`, 404)
    throw err
  })
  if (info.isSymbolicLink()) {
    throw matError('symlink_rejected', '拒绝读取符号链接', 400)
  }
  if (!info.isFile()) {
    throw matError('not_a_file', '目标不是普通文件', 400)
  }
  const start = Math.max(0, Math.floor(Number(offset) || 0))
  const limit = Math.min(Math.max(Math.floor(Number(maxBytes) || DEFAULT_SEGMENT_BYTES), 1), MAX_SEGMENT_BYTES)
  const handle = await open(resolved, 'r')
  try {
    const fileStat = await handle.stat()
    if (!fileStat.isFile() || fileStat.dev !== info.dev || fileStat.ino !== info.ino) {
      throw matError('file_changed', '案卷路径在读取前发生变化', 400)
    }
    // 首段或跨段前先检测头部 1KB 是否为二进制
    if (start === 0) {
      const probeLen = Math.min(fileStat.size, 1024)
      const probeBuf = Buffer.alloc(probeLen)
      if (probeLen > 0) await handle.read(probeBuf, 0, probeLen, 0)
      if (looksBinary(probeBuf)) {
        throw matError('binary_file_rejected', '目标是二进制文件，无法作为文本读取', 400)
      }
    } else if (fileStat.size > 0) {
      const probeLen = Math.min(fileStat.size, 1024)
      const probeBuf = Buffer.alloc(probeLen)
      await handle.read(probeBuf, 0, probeLen, 0)
      if (looksBinary(probeBuf)) {
        throw matError('binary_file_rejected', '目标是二进制文件，无法作为文本读取', 400)
      }
    }

    if (start >= fileStat.size) {
      return {
        ok: true,
        path: rel,
        bytes: fileStat.size,
        offset: start,
        max_bytes: limit,
        read_bytes: 0,
        preview_bytes: 0,
        next_offset: fileStat.size,
        has_more: false,
        truncated: false,
        text: '',
      }
    }

    const toRead = Math.min(limit, fileStat.size - start)
    const buffer = Buffer.alloc(toRead)
    let totalRead = 0
    while (totalRead < toRead) {
      const { bytesRead } = await handle.read(buffer, totalRead, toRead - totalRead, start + totalRead)
      if (!bytesRead) break
      totalRead += bytesRead
    }
    const rawSlice = buffer.subarray(0, totalRead)
    const isEof = start + totalRead >= fileStat.size
    const validEnd = safeUtf8End(rawSlice, isEof)
    const finalBytes = validEnd > 0 ? validEnd : totalRead
    const slice = rawSlice.subarray(0, finalBytes)
    const nextOffset = start + finalBytes
    const hasMore = nextOffset < fileStat.size

    return {
      ok: true,
      path: rel,
      bytes: fileStat.size,
      offset: start,
      max_bytes: limit,
      read_bytes: finalBytes,
      preview_bytes: finalBytes,
      next_offset: nextOffset,
      has_more: hasMore,
      truncated: hasMore,
      text: slice.toString('utf8'),
    }
  } finally {
    await handle.close()
  }
}

function nonOverwriteTarget(root, rel) {
  const dir = dirname(rel) === '.' ? '' : `${dirname(rel).replace(/\\/g, '/')}/`
  const base = basename(rel)
  const ext = extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base
  let candidate = `${dir}${base}`
  let counter = 2
  while (existsSync(join(root, candidate)) && counter <= 100) {
    candidate = `${dir}${stem} (${counter})${ext}`
    counter += 1
  }
  return { rel: candidate, conflictRenamed: candidate !== `${dir}${base}` }
}

/**
 * 同案卷根内安全移动常规文件（K0079）：
 * - 越界/符号链接拒绝；同路径幂等无报错；
 * - 目标同名冲突自动加 (2) 序号后缀，不静默覆盖；
 * - 跨卷 EXDEV 时先 copyFile 到目标同目录临时名，再 rename 落位后 unlink 源；
 *   任何一步失败即清理临时文件、保留源文件并返回 { ok: false, error: 'exdev_copy_failed', sourcePreserved: true }。
 */
export async function moveMaterialFile(root, fromRel, toRel, ops = {}) {
  const fromNorm = normRel(fromRel)
  let toNorm = normRel(toRel)
  const fromAbs = resolveInRoot(root, fromNorm)
  const toInitialAbs = resolveInRoot(root, toNorm)
  if (!fromAbs || !toInitialAbs || !realpathGuard(root, fromAbs) || !realpathGuard(root, toInitialAbs)) {
    throw matError('path_escaped', '路径越界：只能访问案卷目录内的文件', 400)
  }
  const fromStat = await lstat(fromAbs).catch((err) => {
    if (err && err.code === 'ENOENT') throw matError('file_not_found', `源文件不存在: ${fromNorm}`, 404)
    throw err
  })
  if (fromStat.isSymbolicLink()) throw matError('symlink_rejected', '拒绝移动符号链接', 400)
  if (!fromStat.isFile()) throw matError('not_a_file', '只能移动常规文件', 400)

  const destStat = await lstat(toInitialAbs).catch(() => null)
  if (destStat && destStat.isDirectory()) {
    toNorm = normRel(`${toNorm}/${basename(fromNorm)}`)
  }
  if (fromNorm === toNorm) {
    return { ok: true, idempotent: true, from: fromNorm, to: toNorm, path: toNorm, conflictRenamed: false }
  }
  const safe = nonOverwriteTarget(root, toNorm)
  const finalToRel = safe.rel
  const finalToAbs = resolveInRoot(root, finalToRel)
  if (!finalToAbs || !realpathGuard(root, finalToAbs)) {
    throw matError('path_escaped', '目标路径越界', 400)
  }
  await mkdir(dirname(finalToAbs), { recursive: true })

  const renameFn = typeof ops.rename === 'function' ? ops.rename : rename
  const copyFn = typeof ops.copyFile === 'function' ? ops.copyFile : copyFile
  const unlinkFn = typeof ops.unlink === 'function' ? ops.unlink : unlink

  try {
    await renameFn(fromAbs, finalToAbs)
    return { ok: true, idempotent: false, from: fromNorm, to: finalToRel, path: finalToRel, conflictRenamed: safe.conflictRenamed }
  } catch (err) {
    if (!err || err.code !== 'EXDEV') throw err
    const tempAbs = `${finalToAbs}.part-${randomUUID()}`
    try {
      await copyFn(fromAbs, tempAbs)
      const copiedStat = await lstat(tempAbs)
      if (copiedStat.size !== fromStat.size) {
        throw matError('exdev_size_mismatch', '跨卷复制后文件大小不一致，已保留源文件', 500)
      }
      await rename(tempAbs, finalToAbs)
      await unlinkFn(fromAbs)
      return {
        ok: true,
        idempotent: false,
        exdevFallback: true,
        from: fromNorm,
        to: finalToRel,
        path: finalToRel,
        conflictRenamed: safe.conflictRenamed,
      }
    } catch (copyErr) {
      await unlinkFn(tempAbs).catch(() => {})
      return {
        ok: false,
        error: 'exdev_copy_failed',
        code: copyErr?.code || 'EXDEV_COPY_FAILED',
        message: copyErr instanceof Error ? copyErr.message : String(copyErr),
        from: fromNorm,
        to: finalToRel,
        sourcePreserved: existsSync(fromAbs),
      }
    }
  }
}
