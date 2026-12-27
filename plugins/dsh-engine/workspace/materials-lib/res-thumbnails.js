import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { officeRuntime } from '../intake-document.js'
import { ensureDirSync, err, nowIso, sha256Hex, slugify } from './mat-common.js'

const slug = (value) => slugify(value, 90)

export const THUMBNAIL_DEFAULT_WIDTH = 320
export const THUMBNAIL_MIN_WIDTH = 64
export const THUMBNAIL_MAX_WIDTH = 640
export const THUMBNAIL_MAX_PIXELS = 320 * 4000

export function clampThumbnailWidth(width) {
  const number = Number(width)
  if (!Number.isFinite(number)) return THUMBNAIL_DEFAULT_WIDTH
  return Math.max(THUMBNAIL_MIN_WIDTH, Math.min(THUMBNAIL_MAX_WIDTH, Math.trunc(number)))
}

/** 缓存键 = sha256(resourceFID|revision|page|width)[:32]；不含文件名/size。 */
export function thumbnailCacheKey(resourceId, revision, page, width) {
  const raw = [String(resourceId), String(revision), String(Math.trunc(page)), String(clampThumbnailWidth(width))].join('|')
  return sha256Hex(raw).slice(0, 32)
}

function jpegDimensions(buffer) {
  if (!buffer || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null
  let offset = 2
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset += 1; continue }
    const marker = buffer[offset + 1]
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
    const length = buffer.readUInt16BE(offset + 2)
    if (length < 8 || offset + 2 + length > buffer.length) break
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
    }
    offset += 2 + length
  }
  return null
}

function readCachedThumb(file, metaFile, expected) {
  if (!existsSync(file) || !existsSync(metaFile)) return null
  const info = statSync(file)
  if (!info.isFile() || info.size <= 32) return null
  try {
    const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
    if (meta.cacheKey !== expected.cacheKey || meta.resourceId !== expected.resourceId ||
        meta.revision !== expected.revision || meta.page !== expected.page || meta.width !== expected.width) return null
    return meta
  } catch { return null }
}

async function renderAndCacheThumb(input, { resourceId, revision, page, width, cacheKey, folder, file, metaFile }) {
  if (typeof input.render !== 'function') err('material_thumbnail_unavailable', '缩略图渲染器未接线', 503)
  await mkdir(folder, { recursive: true })
  const temporary = join(folder, `.thumb-${process.pid}-${randomBytes(6).toString('hex')}.tmp`)
  try {
    const rendered = await input.render({ resourceId, revision, page, width, output: temporary, signal: input.signal, resource: input.resource })
    let bytes
    if (rendered?.bytes) bytes = Buffer.from(rendered.bytes)
    else if (existsSync(temporary)) bytes = await readFile(temporary)
    if (!bytes || bytes.length <= 32) err('material_thumbnail_unavailable', '缩略图渲染没有产出可用 JPEG（不返回空图）', 422)
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8)) err('material_thumbnail_unavailable', '缩略图渲染结果不是 JPEG', 422)
    await writeFile(temporary, bytes)
    await rename(temporary, file)
    const dims = jpegDimensions(bytes)
    const meta = {
      cacheKey, resourceId, revision, page, width,
      widthPx: Number.isFinite(rendered?.width) ? rendered.width : dims?.width ?? null,
      heightPx: Number.isFinite(rendered?.height) ? rendered.height : dims?.height ?? null,
      bytes: bytes.length, createdAt: nowIso(),
    }
    await writeFile(metaFile + '.tmp', JSON.stringify(meta), { mode: 0o600 })
    await rename(metaFile + '.tmp', metaFile)
    return {
      ok: true, resourceId, revision, page, width, cached: false, etag: cacheKey,
      mediaType: 'image/jpeg', widthPx: meta.widthPx, heightPx: meta.heightPx, bytes, _buffer: bytes,
    }
  } catch (error) {
    if (error && typeof error === 'object' && !error.code) {
      error.code = 'material_thumbnail_unavailable'
      error.previewable = false
    }
    throw error
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

async function getThumb(ctx, input = {}) {
  const { resourceId, revision } = input
  if (typeof resourceId !== 'string' || !resourceId) err('material_resource_invalid', '缺少资源 ID')
  if (typeof revision !== 'string' || !revision) err('material_resource_invalid', '缺少内容版本 revision')
  const page = input.page === undefined || input.page === null ? 1 : Number(input.page)
  if (!Number.isSafeInteger(page) || page < 1) err('material_thumbnail_page_invalid', '缩略图页码必须是从 1 开始的整数')
  const width = clampThumbnailWidth(input.width)
  if (typeof input.authorize === 'function') {
    const allowed = await input.authorize({ resourceId, revision, page, width })
    if (!allowed) err('material_resource_denied', '未授权读取该材料缩略图', 403)
  }
  input.signal?.throwIfAborted?.()
  const cacheKey = thumbnailCacheKey(resourceId, revision, page, width)
  const folder = join(ctx.thumbnailRoot, slug(resourceId), slug(revision))
  const file = join(folder, `${page}@${width}.jpg`), metaFile = file + '.json'
  const cachedMeta = readCachedThumb(file, metaFile, { cacheKey, resourceId, revision, page, width })
  if (cachedMeta) {
    const bytes = readFileSync(file)
    return { ok: true, resourceId, revision, page, width, cached: true, etag: cacheKey, mediaType: 'image/jpeg', widthPx: cachedMeta.widthPx ?? null, heightPx: cachedMeta.heightPx ?? null, bytes, _buffer: bytes }
  }
  const existing = ctx.requestsInFlight.get(file)
  if (existing) {
    const result = await existing
    input.signal?.throwIfAborted?.()
    return { ...result, bytes: result._buffer, cached: true }
  }
  const task = renderAndCacheThumb(input, { resourceId, revision, page, width, cacheKey, folder, file, metaFile })
  ctx.requestsInFlight.set(file, task)
  try { return await task } finally { ctx.requestsInFlight.delete(file) }
}

function countDirFiles(dir) {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    total += entry.isDirectory() ? countDirFiles(join(dir, entry.name)) : 1
  }
  return total
}

function invalidateThumbs(ctx, resourceId, options = {}) {
  if (typeof resourceId !== 'string' || !resourceId) err('material_resource_invalid', '缺少资源 ID')
  const resourceDir = join(ctx.thumbnailRoot, slug(resourceId))
  if (!existsSync(resourceDir)) return { ok: true, removed: 0 }
  let removed = 0
  const revision = typeof options.revision === 'string' && options.revision ? options.revision : null
  if (revision) {
    const target = join(resourceDir, slug(revision))
    if (existsSync(target)) { removed = countDirFiles(target); rmSync(target, { recursive: true, force: true }) }
  } else if (typeof options.keepRevision === 'string' && options.keepRevision) {
    const keep = slug(options.keepRevision)
    for (const entry of readdirSync(resourceDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === keep) continue
      const target = join(resourceDir, entry.name)
      removed += countDirFiles(target)
      rmSync(target, { recursive: true, force: true })
    }
  } else {
    removed = countDirFiles(resourceDir)
    rmSync(resourceDir, { recursive: true, force: true })
  }
  return { ok: true, removed }
}

function nextUnreadPage(donePages, pageTo) {
  const doneSet = new Set(donePages)
  for (let page = 1; page <= pageTo; page += 1) if (!doneSet.has(page)) return page
  return null
}

function checkpointDto(row) {
  const donePages = JSON.parse(row.done_pages), pageTo = row.page_to
  const nextPage = nextUnreadPage(donePages, pageTo)
  const state = nextPage === null ? 'completed' : (row.state === 'completed' ? 'reading' : row.state)
  return { threadId: row.thread_id, turnId: row.turn_id, materialId: row.material_id, revision: row.revision, pageTo, donePages, nextPage, state, bounded: true, updatedAt: row.updated_at }
}

function saveCp(ctx, input = {}) {
  const { threadId, turnId, materialId, revision } = input
  if (typeof threadId !== 'string' || !threadId) err('material_checkpoint_invalid', '缺少 threadId')
  if (typeof turnId !== 'string' || !turnId) err('material_checkpoint_invalid', '缺少 turnId')
  if (typeof materialId !== 'string' || !materialId) err('material_checkpoint_invalid', '缺少材料 ID')
  if (typeof revision !== 'string' || !revision) err('material_checkpoint_invalid', '缺少材料版本 revision')
  const pageTo = Number(input.pageTo)
  if (!Number.isSafeInteger(pageTo) || pageTo < 1) err('material_checkpoint_invalid', 'pageTo 必须是正整数')
  const rawDone = input.donePages === undefined || input.donePages === null ? [] : input.donePages
  if (!Array.isArray(rawDone)) err('material_checkpoint_invalid', 'donePages 必须是数组')
  const donePages = [...new Set(rawDone.map(value => {
    const number = Number(value)
    if (!Number.isSafeInteger(number) || number < 1 || number > pageTo) err('material_checkpoint_invalid', 'donePages 页码超出范围')
    return number
  }))].sort((a, b) => a - b)
  const nextPage = nextUnreadPage(donePages, pageTo)
  const state = nextPage === null ? 'completed'
    : input.cancelled === true || input.state === 'cancelled' ? 'cancelled'
      : input.paused === true || input.state === 'paused' ? 'paused' : 'reading'
  const stamp = nowIso()
  const existing = ctx.db.prepare('SELECT created_at FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? AND material_id = ?').get(threadId, turnId, materialId)
  ctx.db.prepare(`INSERT INTO read_checkpoints
    (thread_id, turn_id, material_id, revision, page_to, done_pages, next_page, state, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(thread_id, turn_id, material_id) DO UPDATE SET
      revision = excluded.revision, page_to = excluded.page_to, done_pages = excluded.done_pages,
      next_page = excluded.next_page, state = excluded.state, updated_at = excluded.updated_at`)
    .run(threadId, turnId, materialId, revision, pageTo, JSON.stringify(donePages), nextPage, state, existing?.created_at ?? stamp, stamp)
  const row = ctx.db.prepare('SELECT * FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? AND material_id = ?').get(threadId, turnId, materialId)
  const checkpoint = checkpointDto(row)
  return { ok: true, checkpoint, continueAvailable: checkpoint.nextPage !== null }
}

function getCp(ctx, input = {}) {
  const { threadId, turnId, materialId } = input
  if (typeof threadId !== 'string' || !threadId) err('material_checkpoint_invalid', '缺少 threadId')
  if (typeof turnId !== 'string' || !turnId) err('material_checkpoint_invalid', '缺少 turnId')
  if (typeof materialId !== 'string' || !materialId) err('material_checkpoint_invalid', '缺少材料 ID')
  const row = ctx.db.prepare('SELECT * FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? AND material_id = ?').get(threadId, turnId, materialId)
  if (!row) return { ok: true, checkpoint: null, continueAvailable: false }
  const checkpoint = checkpointDto(row)
  const requestedRevision = typeof input.revision === 'string' && input.revision ? input.revision : null
  if (requestedRevision && requestedRevision !== checkpoint.revision) {
    return { ok: true, checkpoint: { ...checkpoint, stale: true, selectRange: true }, continueAvailable: false, stale: true, message: '材料版本已变化，请重新选择阅读范围' }
  }
  return { ok: true, checkpoint: { ...checkpoint, stale: false }, continueAvailable: checkpoint.nextPage !== null, stale: false }
}

export function createWorkspaceResources({ dataDir } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) err('material_resources_storage_unavailable', '资源目录尚未配置', 503)
  const base = join(dataDir, 'workspace-data', 'materials')
  const thumbnailRoot = ensureDirSync(join(base, 'thumbnails'))
  const db = new DatabaseSync(join(base, 'resources.db'))
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000')
  db.exec(`CREATE TABLE IF NOT EXISTS read_checkpoints (
    thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, material_id TEXT NOT NULL, revision TEXT NOT NULL,
    page_to INTEGER NOT NULL, done_pages TEXT NOT NULL DEFAULT '[]', next_page INTEGER,
    state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (thread_id, turn_id, material_id))`)
  const ctx = { thumbnailRoot, db, requestsInFlight: new Map() }
  return {
    getResourceThumbnail: input => getThumb(ctx, input),
    invalidateThumbnails: (resourceId, options) => invalidateThumbs(ctx, resourceId, options),
    getCheckpoint: input => getCp(ctx, input),
    saveCheckpoint: input => saveCp(ctx, input),
    listCheckpoints: ({ threadId, turnId } = {}) => (typeof threadId === 'string' && threadId && typeof turnId === 'string' && turnId)
      ? db.prepare('SELECT * FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? ORDER BY updated_at DESC').all(threadId, turnId).map(checkpointDto) : [],
    thumbnailPath: (resourceId, revision, page, width) => join(thumbnailRoot, slug(resourceId), slug(revision), `${Math.trunc(page)}@${clampThumbnailWidth(width)}.jpg`),
    close() { try { db.close() } catch { /* 可重复释放 */ } },
  }
}

/** 找随包/源码树里的 pdf_worker.py（thumbnail 分支宿主）。 */
export function resolvePdfWorkerScript() {
  const rel = ['skills', 'legal_document_formatting', 'scripts', 'pdf_worker.py']
  const candidates = []
  try { candidates.push(join(dirname(officeRuntime().office), ...rel)) } catch { /* ignore */ }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
  if (process.env.JUSCITE_BUILD_REPO) candidates.push(join(process.env.JUSCITE_BUILD_REPO, 'packaging', 'assets-src', ...rel))
  if (process.env.JUSCITE_DATA_DIR) {
    for (let dir = resolve(process.env.JUSCITE_DATA_DIR); ; dir = dirname(dir)) {
      candidates.push(join(dir, 'packaging', 'assets-src', ...rel))
      if (dir === dirname(dir)) break
    }
  }
  candidates.push(join(repoRoot, 'packaging', 'assets-src', ...rel), join(repoRoot, 'packaging', 'out', 'app-dir', 'resources', ...rel))
  return candidates.find(existsSync) ?? null
}

/** 调现 pdf_worker.py thumbnail（request.mode:'thumbnail'，stdin JSON 给 page/width）。 */
export async function renderThumbnailWithWorker({ sourcePath, output, page = 1, width = THUMBNAIL_DEFAULT_WIDTH, signal, scriptPath } = {}) {
  const runtime = officeRuntime()
  if (!existsSync(runtime.python)) err('material_thumbnail_unavailable', '随包 Office Python 未安装，缩略图不可用', 503)
  const script = scriptPath || resolvePdfWorkerScript()
  if (!script || !existsSync(script)) err('material_thumbnail_unavailable', 'pdf_worker.py 未装配，缩略图不可用', 503)
  signal?.throwIfAborted?.()
  const allowed = new Set(['systemroot', 'windir', 'path', 'pathext', 'comspec'])
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => allowed.has(k.toLowerCase()))), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' }
  const args = ['-I', '-B', '-X', 'utf8', script, 'thumbnail', '--input', sourcePath, '--output', output]
  const err422 = new Set(['THUMBNAIL_PAGE_OUT_OF_RANGE', 'THUMBNAIL_ENCRYPTED', 'THUMBNAIL_RENDER_FAILED', 'THUMBNAIL_UNSUPPORTED'])
  const result = await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(runtime.python, args, { cwd: dirname(output), env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let stdout = '', settled = false
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); fn(value) }
    const mkErr = (msg, code, status, extra = {}) => Object.assign(new Error(msg), { code, status, ...extra })
    const abort = () => { if (child.exitCode === null) child.kill(); finish(rejectPromise, mkErr('缩略图已取消', 'material_thumbnail_cancelled', 409, { name: 'AbortError' })) }
    const timer = setTimeout(() => { if (child.exitCode === null) child.kill(); finish(rejectPromise, mkErr('缩略图渲染超时', 'material_thumbnail_unavailable', 504, { previewable: false })) }, 60_000)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdout += chunk
      if (stdout.length > 512 * 1024) { child.kill(); finish(rejectPromise, mkErr('缩略图输出过大', 'material_thumbnail_unavailable', 422, { previewable: false })) }
    })
    child.on('error', () => finish(rejectPromise, mkErr('缩略图进程无法启动', 'material_thumbnail_unavailable', 503, { previewable: false })))
    child.on('close', code => {
      if (settled) return
      let payload = null
      try { payload = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '') } catch { /* ignore */ }
      if (code !== 0 || !payload?.ok) {
        const errorCode = payload?.error?.code || 'material_thumbnail_unavailable'
        return finish(rejectPromise, mkErr('该材料暂不可预览（' + errorCode + '）', errorCode, err422.has(errorCode) ? 422 : 503, { previewable: false }))
      }
      finish(resolvePromise, payload)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ mode: 'thumbnail', page, width }))
  })
  return { width: result.width, height: result.height, mediaType: result.mediaType || 'image/jpeg' }
}
