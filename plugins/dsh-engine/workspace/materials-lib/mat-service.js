import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, rename, unlink, readdir, rmdir, readFile, writeFile, stat } from 'node:fs/promises'
import { dirname, join, extname } from 'node:path'
import { resolveInRoot, realpathGuard } from '../files.js'
import { SKIP_DIRS, normRel, wsErr } from './mat-common.js'
import { readMaterialSegment } from './mat-store.js'

const revisionOfStat = (st) => `${st.size}:${Math.round(st.mtimeMs)}`

async function assertNoSymlinkChain(root, absPath) {
  const rootNorm = String(root ?? '').replace(/[\\/]+$/, '')
  const rel = absPath.slice(rootNorm.length).replace(/^[\\/]+/, '')
  let cur = rootNorm
  for (const part of rel.split(/[\\/]+/).filter(Boolean)) {
    cur = join(cur, part)
    if (!existsSync(cur)) break
    if ((await lstat(cur)).isSymbolicLink()) throw wsErr('symlink_rejected', `拒绝访问符号链接: ${part}`, 400)
  }
}

function pickRoot(ctx, overrideRoot) {
  const r = overrideRoot || ctx.defaultRoot
  if (!r) throw wsErr('materials_root_missing', '未指定受管资料根目录', 400)
  return r
}

async function guardPath(root, relRaw) {
  const rel = normRel(relRaw)
  if (!rel) throw wsErr('material_path_required', '缺少受管相对路径', 400)
  const abs = resolveInRoot(root, rel)
  if (!abs || !realpathGuard(root, abs)) throw wsErr('path_escaped', `路径越界: ${rel}`, 400)
  await assertNoSymlinkChain(root, abs)
  return { rel, abs }
}

async function walkTree(ctx, dir, relBase, depth, state) {
  if (depth > ctx.maxDepth || state.truncated) return
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  entries.sort((a, b) => (a.isDirectory() !== b.isDirectory() ? (a.isDirectory() ? -1 : 1) : a.name.localeCompare(b.name)))
  for (const entry of entries) {
    if (state.items.length >= ctx.maxEntries) { state.truncated = true; return }
    if (entry.isDirectory() && ctx.skipDirs.has(entry.name)) continue
    const full = join(dir, entry.name)
    const st = await lstat(full).catch(() => null)
    if (!st || st.isSymbolicLink()) continue
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name
    if (st.isDirectory()) {
      state.items.push({ name: entry.name, path: rel, kind: 'folder', depth })
      await walkTree(ctx, full, rel, depth + 1, state)
    } else if (st.isFile()) {
      state.items.push({
        name: entry.name, path: rel, kind: 'file', extension: extname(entry.name).toLowerCase(),
        size: st.size, revision: revisionOfStat(st), depth,
      })
    }
  }
}

async function svcTree(ctx, subpath = '', opts = {}) {
  const root = pickRoot(ctx, opts.root)
  const relSub = normRel(subpath)
  if (!existsSync(root)) return { ok: true, subpath: relSub, items: [], count: 0, truncated: false }
  const startAbs = relSub ? (await guardPath(root, relSub)).abs : root
  const state = { items: [], truncated: false }
  await walkTree(ctx, startAbs, relSub, 1, state)
  return { ok: true, subpath: relSub, items: state.items, count: state.items.length, truncated: state.truncated }
}

async function svcMkdir(ctx, relPath, opts = {}) {
  const root = pickRoot(ctx, opts.root)
  if (!existsSync(root)) await mkdir(root, { recursive: true })
  const { rel, abs } = await guardPath(root, relPath)
  await mkdir(abs, { recursive: true })
  return { path: rel, ok: true, error: null }
}

async function svcRead(ctx, relPath, { encoding = 'utf8', offset = 0, maxBytes, root: overrideRoot } = {}) {
  const root = pickRoot(ctx, overrideRoot)
  const { rel, abs } = await guardPath(root, relPath)
  if (encoding === 'base64') {
    const st = await lstat(abs).catch((err) => {
      if (err?.code === 'ENOENT') throw wsErr('file_not_found', `文件不存在: ${rel}`, 404)
      throw err
    })
    if (!st.isFile()) throw wsErr('not_a_file', '目标不是普通文件', 400)
    const buf = await readFile(abs)
    return { path: rel, ok: true, encoding: 'base64', content: buf.toString('base64'), size: buf.length, revision: revisionOfStat(st), error: null }
  }
  const seg = await readMaterialSegment(root, rel, offset, maxBytes)
  const st = await stat(abs)
  return { ...seg, ok: true, encoding: 'utf8', content: seg.text, revision: revisionOfStat(st), error: null }
}

async function svcWrite(ctx, relPath, content, { encoding = 'utf8', expectedRevision, root: overrideRoot } = {}) {
  const root = pickRoot(ctx, overrideRoot)
  if (!existsSync(root)) await mkdir(root, { recursive: true })
  const { rel, abs } = await guardPath(root, relPath)
  let buf
  if (encoding === 'base64') {
    if (typeof content !== 'string') throw wsErr('invalid_content', 'base64 内容须为字符串', 400)
    buf = Buffer.from(content, 'base64')
  } else {
    const text = typeof content === 'string' ? content : String(content ?? '')
    if (text.includes('\0')) throw wsErr('binary_content_rejected', '文本写入拒绝包含 NUL 字节，请使用 encoding=base64', 400)
    buf = Buffer.from(text, 'utf8')
  }
  if (existsSync(abs)) {
    const cur = await lstat(abs)
    if (!cur.isFile()) throw wsErr('not_a_file', '目标不是普通文件', 400)
    const curRev = revisionOfStat(cur)
    if (expectedRevision != null && String(expectedRevision) !== curRev) {
      throw wsErr('revision_conflict', `文件版本已变（当前 ${curRev}，期望 ${expectedRevision}）`, 409)
    }
  }
  await mkdir(dirname(abs), { recursive: true })
  const tmp = `${abs}.${randomUUID()}.tmp`
  await writeFile(tmp, buf)
  await rename(tmp, abs)
  const nextStat = await stat(abs)
  return { path: rel, ok: true, sizeBytes: nextStat.size, revision: revisionOfStat(nextStat), error: null }
}

async function svcExtract(ctx, relPath, opts = {}) {
  const root = pickRoot(ctx, opts.root)
  const { rel, abs } = await guardPath(root, relPath)
  const st = await lstat(abs).catch((err) => {
    if (err?.code === 'ENOENT') throw wsErr('file_not_found', `文件不存在: ${rel}`, 404)
    throw err
  })
  if (!st.isFile()) throw wsErr('not_a_file', '目标不是普通文件', 400)
  const ext = extname(abs).toLowerCase()
  if (typeof ctx.extractFile === 'function') {
    const res = await ctx.extractFile(await readFile(abs), abs)
    return { path: rel, ok: true, extension: ext, text: typeof res === 'string' ? res : String(res?.text ?? ''), error: null }
  }
  const text = await readFile(abs, 'utf8')
  if (text.includes('\0')) throw wsErr('extractor_unavailable', '未注入二进制解析器', 501)
  return { path: rel, ok: true, extension: ext, text, error: null }
}

async function svcMove(ctx, srcRel, dstRel, opts = {}) {
  const root = pickRoot(ctx, opts.root)
  const src = await guardPath(root, srcRel), dst = await guardPath(root, dstRel)
  const srcStat = await lstat(src.abs).catch((err) => { if (err?.code === 'ENOENT') return null; throw err })
  if (!srcStat) return { path: src.rel, from: src.rel, to: dst.rel, ok: false, error: 'file_not_found', message: '源文件不存在' }
  if (src.rel === dst.rel) return { path: src.rel, from: src.rel, to: dst.rel, ok: true, idempotent: true, error: null }
  if (existsSync(dst.abs)) return { path: src.rel, from: src.rel, to: dst.rel, ok: false, error: 'conflict', message: '目标路径已存在，禁止覆盖' }
  await mkdir(dirname(dst.abs), { recursive: true })
  const renameFn = typeof opts.renameFn === 'function' ? opts.renameFn : rename
  try {
    await renameFn(src.abs, dst.abs)
    const cid = opts.caseId !== undefined ? opts.caseId : ctx.caseId
    if (ctx.materialsStore && cid) ctx.materialsStore.updateMaterialPath(cid, src.rel, dst.rel)
    return { path: dst.rel, from: src.rel, to: dst.rel, ok: true, error: null }
  } catch (err) {
    if (err?.code === 'EXDEV') return { path: src.rel, from: src.rel, to: dst.rel, ok: false, error: 'cross_volume', message: '不支持跨卷直接移动' }
    return { path: src.rel, from: src.rel, to: dst.rel, ok: false, error: err?.code || 'move_failed', message: err instanceof Error ? err.message : String(err) }
  }
}

async function svcRemove(ctx, relPath, { confirmed = false, root: overrideRoot } = {}) {
  const root = pickRoot(ctx, overrideRoot)
  if (confirmed !== true) return { path: normRel(relPath), ok: false, error: 'confirm_required', message: '删除操作必须经用户明确选中确认' }
  const { rel, abs } = await guardPath(root, relPath)
  const st = await lstat(abs).catch((err) => { if (err?.code === 'ENOENT') return null; throw err })
  if (!st) return { path: rel, ok: false, error: 'file_not_found', message: '目标不存在' }
  if (typeof ctx.isReferenced === 'function') {
    const ref = await ctx.isReferenced(rel, abs)
    if (ref?.referenced) {
      return { path: rel, ok: false, error: 'resource_referenced', usages: Array.isArray(ref.usages) ? ref.usages : [], message: '文件仍被引用（如证据原件/电子源/知识引用），禁止删除' }
    }
  }
  if (st.isDirectory()) {
    const entries = await readdir(abs)
    if (entries.length > 0) return { path: rel, ok: false, error: 'folder_not_empty', count: entries.length, message: '目录非空，禁止递归删除' }
    await rmdir(abs)
    return { path: rel, ok: true, kind: 'folder', error: null }
  }
  if (typeof ctx.cleanupEligible === 'function' && !(await ctx.cleanupEligible(rel, abs))) {
    return { path: rel, ok: false, error: 'cleanup_ineligible', message: '未通过清理资格校验，禁止删除' }
  }
  await unlink(abs)
  return { path: rel, ok: true, kind: 'file', error: null }
}

export function createMaterialsService({
  root: defaultRoot = null, extractFile = null, isReferenced = null, cleanupEligible = null,
  materialsStore = null, caseId = null, skipDirs = SKIP_DIRS, maxDepth = 5, maxEntries = 500,
} = {}) {
  const ctx = { defaultRoot, extractFile, isReferenced, cleanupEligible, materialsStore, caseId, skipDirs, maxDepth, maxEntries }
  return {
    tree: (subpath, opts) => svcTree(ctx, subpath, opts),
    mkdir: (relPath, opts) => svcMkdir(ctx, relPath, opts),
    read: (relPath, opts) => svcRead(ctx, relPath, opts),
    write: (relPath, content, opts) => svcWrite(ctx, relPath, content, opts),
    extract: (relPath, opts) => svcExtract(ctx, relPath, opts),
    move: (srcRel, dstRel, opts) => svcMove(ctx, srcRel, dstRel, opts),
    remove: (relPath, opts) => svcRemove(ctx, relPath, opts),
  }
}
