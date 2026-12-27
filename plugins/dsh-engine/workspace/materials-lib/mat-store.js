import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, open, mkdir, rename, copyFile, unlink } from 'node:fs/promises'
import { dirname, join, extname, basename } from 'node:path'
import { resolveInRoot, realpathGuard } from '../files.js'
import { normRel, readJsonOr, sha256Hex, writeJsonAtomicSync, wsErr } from './mat-common.js'

const MAX_SEGMENT_BYTES = 1024 * 1024
const DEFAULT_SEGMENT_BYTES = 64 * 1024

function loadStore(filePath) {
  const parsed = readJsonOr(filePath, null)
  if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') return parsed
  return { version: 1, items: {} }
}

function computeMaterialId(caseId, relPath, stat, explicitId) {
  if (typeof explicitId === 'string' && explicitId.trim()) return explicitId.trim()
  const seed = [
    String(caseId || 'default'),
    String(stat?.sha256 || stat?.revision || ''),
    normRel(relPath),
    stat?.size !== undefined ? String(stat.size) : '',
  ].join('|')
  return 'mat_' + sha256Hex(seed).slice(0, 16)
}

function computeRevision(stat, explicitRevision) {
  if (typeof explicitRevision === 'string' && explicitRevision.trim()) return explicitRevision.trim()
  if (typeof stat?.revision === 'string' && stat.revision.trim()) return stat.revision.trim()
  if (typeof stat?.sha256 === 'string' && stat.sha256.trim()) return stat.sha256.slice(0, 16)
  const size = Number(stat?.size ?? 0)
  const mtime = Math.round(Number(stat?.mtimeMs ?? (stat?.mtime ? new Date(stat.mtime).getTime() : 0)))
  return sha256Hex(`${size}:${mtime}`).slice(0, 16)
}

function looksBinary(buffer) {
  const end = Math.min(buffer.length, 1024)
  for (let i = 0; i < end; i += 1) if (buffer[i] === 0) return true
  return false
}

/** 在给定的 UTF-8 buffer 结尾找最后一个完整码点边界，避免跨分段切坏多字节字符。 */
function safeUtf8End(buffer, isEof) {
  if (isEof || buffer.length === 0) return buffer.length
  let i = buffer.length - 1, cont = 0
  while (i >= 0 && (buffer[i] & 0b11000000) === 0b10000000 && cont < 3) { i -= 1; cont += 1 }
  if (i < 0) return buffer.length
  const lead = buffer[i]
  const expected = (lead & 0b11111000) === 0b11110000 ? 4
    : (lead & 0b11110000) === 0b11100000 ? 3
    : (lead & 0b11100000) === 0b11000000 ? 2 : 1
  return buffer.length - i < expected ? i : buffer.length
}

const keyFor = (caseId, materialId) => `${String(caseId || '')}::${String(materialId || '')}`

function findByPath(ctx, caseId, relPath) {
  const target = normRel(relPath), cid = String(caseId || '')
  return Object.values(ctx.state.items).find((row) => row && row.caseId === cid && normRel(row.path) === target) ?? null
}

function storeRegister(ctx, relPath, stat = {}, opts = {}) {
  const caseId = String(opts.caseId || stat.caseId || 'default')
  const rel = normRel(relPath)
  if (!rel) throw wsErr('material_path_required', '缺少材料相对路径', 400)
  const existingByPath = findByPath(ctx, caseId, rel)
  const materialId = opts.materialId || existingByPath?.materialId || computeMaterialId(caseId, rel, stat, opts.explicitId)
  const revision = computeRevision(stat, opts.revision)
  const key = keyFor(caseId, materialId)
  const prev = ctx.state.items[key]
  const size = Number(stat?.size ?? prev?.size ?? 0)
  const mtime = stat?.mtimeMs !== undefined ? Number(stat.mtimeMs)
    : (stat?.mtime ? new Date(stat.mtime).getTime() : (prev?.mtime ?? Date.now()))
  const entry = { materialId, caseId, path: rel, revision, size, mtime, ...(prev?.relocated ? { relocated: prev.relocated } : {}) }
  ctx.state.items[key] = entry
  ctx.persist()
  return entry
}

function storeResolve(ctx, caseId, materialId, opts = {}) {
  const cid = String(caseId || ''), mid = String(materialId || '')
  const row = ctx.state.items[keyFor(cid, mid)]
  if (!row) return { ok: false, error: 'material_not_found', materialId: mid, caseId: cid }
  let abs = null, exists = false
  if (opts.root) {
    abs = resolveInRoot(opts.root, row.path)
    if (!abs || !realpathGuard(opts.root, abs)) {
      return { ok: false, error: 'material_path_escaped', materialId: mid, caseId: cid, path: row.path }
    }
    exists = existsSync(abs)
  }
  return {
    ok: true, materialId: row.materialId, caseId: row.caseId, path: row.path, abs, exists,
    revision: row.revision, size: row.size, mtime: row.mtime, ...(row.relocated ? { relocated: row.relocated } : {}),
  }
}

function storeUpdatePath(ctx, caseId, fromRel, toRel) {
  const cid = String(caseId || ''), from = normRel(fromRel), to = normRel(toRel)
  if (!from || !to || from === to) return 0
  let count = 0
  const now = Date.now()
  for (const row of Object.values(ctx.state.items)) {
    if (!row || row.caseId !== cid) continue
    const cur = normRel(row.path)
    if (cur === from || cur.startsWith(`${from}/`)) {
      const nextPath = to + cur.slice(from.length)
      row.relocated = { from: cur, to: nextPath, at: now }
      row.path = nextPath
      count += 1
    }
  }
  if (count > 0) ctx.persist()
  return count
}

export function createMaterialsStore({ dataDir } = {}) {
  const filePath = dataDir ? join(dataDir, 'materials.json') : null
  const ctx = {
    state: loadStore(filePath),
    persist: () => { if (filePath) writeJsonAtomicSync(filePath, ctx.state, 0o600) },
  }
  return {
    filePath,
    registerMaterial: (relPath, stat, opts) => storeRegister(ctx, relPath, stat, opts),
    resolveMaterial: (caseId, materialId, opts) => storeResolve(ctx, caseId, materialId, opts),
    findByPath: (caseId, relPath) => findByPath(ctx, caseId, relPath),
    updateMaterialPath: (caseId, fromRel, toRel) => storeUpdatePath(ctx, caseId, fromRel, toRel),
    listMaterials: (caseId) => Object.values(ctx.state.items).filter((row) => row && row.caseId === String(caseId || '')),
    documentRefFor(caseId, relPath, { coverage = 'full', revision = null } = {}) {
      const hit = findByPath(ctx, caseId, relPath)
      if (!hit) return { materialId: null }
      return { materialId: hit.materialId, revision: revision || hit.revision, coverage, ...(hit.relocated ? { relocated: hit.relocated } : {}) }
    },
  }
}

const defaultMemoryStore = createMaterialsStore({})

export function registerMaterial(relPath, stat, opts) {
  return (opts?.dataDir ? createMaterialsStore({ dataDir: opts.dataDir }) : defaultMemoryStore).registerMaterial(relPath, stat, opts)
}

export function resolveMaterial(caseId, materialId, opts) {
  return (opts?.dataDir ? createMaterialsStore({ dataDir: opts.dataDir }) : defaultMemoryStore).resolveMaterial(caseId, materialId, opts)
}

async function readHandleSegment(handle, rel, fileStat, start, limit) {
  if (fileStat.size > 0) {
    const probeBuf = Buffer.alloc(Math.min(fileStat.size, 1024))
    await handle.read(probeBuf, 0, probeBuf.length, 0)
    if (looksBinary(probeBuf)) throw wsErr('binary_file_rejected', '目标是二进制文件，无法作为文本读取', 400)
  }
  if (start >= fileStat.size) {
    return { ok: true, path: rel, bytes: fileStat.size, offset: start, max_bytes: limit, read_bytes: 0, preview_bytes: 0, next_offset: fileStat.size, has_more: false, truncated: false, text: '' }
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
  const validEnd = safeUtf8End(rawSlice, start + totalRead >= fileStat.size)
  const finalBytes = validEnd > 0 ? validEnd : totalRead
  const nextOffset = start + finalBytes
  const hasMore = nextOffset < fileStat.size
  return {
    ok: true, path: rel, bytes: fileStat.size, offset: start, max_bytes: limit,
    read_bytes: finalBytes, preview_bytes: finalBytes, next_offset: nextOffset,
    has_more: hasMore, truncated: hasMore, text: rawSlice.subarray(0, finalBytes).toString('utf8'),
  }
}

export async function readMaterialSegment(root, relPath, offset = 0, maxBytes = DEFAULT_SEGMENT_BYTES) {
  const rel = normRel(relPath)
  const resolved = resolveInRoot(root, rel)
  if (!resolved || !realpathGuard(root, resolved)) throw wsErr('path_escaped', '路径越界：只能访问案卷目录内的文件', 400)
  const info = await lstat(resolved).catch((err) => {
    if (err?.code === 'ENOENT') throw wsErr('file_not_found', `文件不存在: ${rel}`, 404)
    throw err
  })
  if (info.isSymbolicLink()) throw wsErr('symlink_rejected', '拒绝读取符号链接', 400)
  if (!info.isFile()) throw wsErr('not_a_file', '目标不是普通文件', 400)
  const start = Math.max(0, Math.floor(Number(offset) || 0))
  const limit = Math.min(Math.max(Math.floor(Number(maxBytes) || DEFAULT_SEGMENT_BYTES), 1), MAX_SEGMENT_BYTES)
  const handle = await open(resolved, 'r')
  try {
    const fileStat = await handle.stat()
    if (!fileStat.isFile() || fileStat.dev !== info.dev || fileStat.ino !== info.ino) {
      throw wsErr('file_changed', '案卷路径在读取前发生变化', 400)
    }
    return await readHandleSegment(handle, rel, fileStat, start, limit)
  } finally {
    await handle.close()
  }
}

function nonOverwriteTarget(root, rel) {
  const dir = dirname(rel) === '.' ? '' : `${dirname(rel).replace(/\\/g, '/')}/`
  const base = basename(rel), ext = extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base
  let candidate = `${dir}${base}`, counter = 2
  while (existsSync(join(root, candidate)) && counter <= 100) {
    candidate = `${dir}${stem} (${counter})${ext}`
    counter += 1
  }
  return { rel: candidate, conflictRenamed: candidate !== `${dir}${base}` }
}

async function exdevFallbackMove(fromAbs, finalToAbs, fromStat, fromNorm, finalToRel, conflictRenamed, copyFn, unlinkFn) {
  const tempAbs = `${finalToAbs}.part-${randomUUID()}`
  try {
    await copyFn(fromAbs, tempAbs)
    if ((await lstat(tempAbs)).size !== fromStat.size) {
      throw wsErr('exdev_size_mismatch', '跨卷复制后文件大小不一致，已保留源文件', 500)
    }
    await rename(tempAbs, finalToAbs)
    await unlinkFn(fromAbs)
    return { ok: true, idempotent: false, exdevFallback: true, from: fromNorm, to: finalToRel, path: finalToRel, conflictRenamed }
  } catch (copyErr) {
    await unlinkFn(tempAbs).catch(() => {})
    return {
      ok: false, error: 'exdev_copy_failed', code: copyErr?.code || 'EXDEV_COPY_FAILED',
      message: copyErr instanceof Error ? copyErr.message : String(copyErr),
      from: fromNorm, to: finalToRel, sourcePreserved: existsSync(fromAbs),
    }
  }
}

export async function moveMaterialFile(root, fromRel, toRel, ops = {}) {
  const fromNorm = normRel(fromRel)
  let toNorm = normRel(toRel)
  const fromAbs = resolveInRoot(root, fromNorm), toInitialAbs = resolveInRoot(root, toNorm)
  if (!fromAbs || !toInitialAbs || !realpathGuard(root, fromAbs) || !realpathGuard(root, toInitialAbs)) {
    throw wsErr('path_escaped', '路径越界：只能访问案卷目录内的文件', 400)
  }
  const fromStat = await lstat(fromAbs).catch((err) => {
    if (err?.code === 'ENOENT') throw wsErr('file_not_found', `源文件不存在: ${fromNorm}`, 404)
    throw err
  })
  if (fromStat.isSymbolicLink()) throw wsErr('symlink_rejected', '拒绝移动符号链接', 400)
  if (!fromStat.isFile()) throw wsErr('not_a_file', '只能移动常规文件', 400)
  const destStat = await lstat(toInitialAbs).catch(() => null)
  if (destStat?.isDirectory()) toNorm = normRel(`${toNorm}/${basename(fromNorm)}`)
  if (fromNorm === toNorm) return { ok: true, idempotent: true, from: fromNorm, to: toNorm, path: toNorm, conflictRenamed: false }
  const safe = nonOverwriteTarget(root, toNorm)
  const finalToAbs = resolveInRoot(root, safe.rel)
  if (!finalToAbs || !realpathGuard(root, finalToAbs)) throw wsErr('path_escaped', '目标路径越界', 400)
  await mkdir(dirname(finalToAbs), { recursive: true })
  const renameFn = typeof ops.rename === 'function' ? ops.rename : rename
  const copyFn = typeof ops.copyFile === 'function' ? ops.copyFile : copyFile
  const unlinkFn = typeof ops.unlink === 'function' ? ops.unlink : unlink
  try {
    await renameFn(fromAbs, finalToAbs)
    return { ok: true, idempotent: false, from: fromNorm, to: safe.rel, path: safe.rel, conflictRenamed: safe.conflictRenamed }
  } catch (err) {
    if (err?.code !== 'EXDEV') throw err
    return exdevFallbackMove(fromAbs, finalToAbs, fromStat, fromNorm, safe.rel, safe.conflictRenamed, copyFn, unlinkFn)
  }
}
