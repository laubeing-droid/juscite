/**
 * 资源读面与续读检查点（P01-W04；A0654/A0602）。
 *
 * 来源登记（PROVENANCE.md P01-W04 节）：
 * - element-templatesHybridSystem `backend/apps/message_hub/services/attachment_thumbnail_service.py`
 *   （MIT，20261206 克隆）：clamp_width / thumbnail_cache_key / build_attachment_thumbnail /
 *   _fit_size / _write_atomic 的缓存键、宽度钳制（64..640，默认 320）、像素预算
 *   （320*4000，超长图等比限高不拉伸）与原子落盘语义。改点：键只用
 *   resourceId+revision+page+width（revision 为内容哈希，不用文件名/size 当身份）；
 *   授权检查先于缓存读取；渲染走现 pdf_worker thumbnail 分支；缓存/授权失败具名。
 * - doc-heuristics `source/out/main/index.js`（NONE 无许可文件，未授予复制权，不设 LICENSE.txt）
 *   的渲染结果登记/读取任务附属状态构形（A0602 :32168）；检查点字段
 *   {materialId,revision,pageTo,donePages:[],nextPage} 与取消保已读/超 pageTo 完成/
 *   换 revision 标 stale 语义由本文件自写。
 */
import { createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { officeRuntime } from './intake-document.js'

const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }) }
const nowIso = () => new Date().toISOString()
const slug = (value, max = 90) => String(value).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, max) || 'x'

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
  return createHash('sha256').update(raw).digest('hex').slice(0, 32)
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

/**
 * @param {{dataDir: string}} options
 */
export function createWorkspaceResources({ dataDir } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) fail('material_resources_storage_unavailable', '资源目录尚未配置', 503)
  const base = join(dataDir, 'workspace-data', 'materials')
  const thumbnailRoot = join(base, 'thumbnails')
  mkdirSync(thumbnailRoot, { recursive: true })
  const db = new DatabaseSync(join(base, 'resources.db'))
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000')
  db.exec(`CREATE TABLE IF NOT EXISTS read_checkpoints (
    thread_id    TEXT NOT NULL,
    turn_id      TEXT NOT NULL,
    material_id  TEXT NOT NULL,
    revision     TEXT NOT NULL,
    page_to      INTEGER NOT NULL,
    done_pages   TEXT NOT NULL DEFAULT '[]',
    next_page    INTEGER,
    state        TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    PRIMARY KEY (thread_id, turn_id, material_id)
  )`)
  const requestsInFlight = new Map()

  async function getResourceThumbnail(input = {}) {
    const { resourceId, revision } = input
    if (typeof resourceId !== 'string' || !resourceId) fail('material_resource_invalid', '缺少资源 ID')
    if (typeof revision !== 'string' || !revision) fail('material_resource_invalid', '缺少内容版本 revision')
    const page = input.page === undefined || input.page === null ? 1 : Number(input.page)
    if (!Number.isSafeInteger(page) || page < 1) fail('material_thumbnail_page_invalid', '缩略图页码必须是从 1 开始的整数')
    const width = clampThumbnailWidth(input.width)
    // 先授权、后读缓存：未授权请求不得因缓存存在而得到任何字节或元数据。
    if (typeof input.authorize === 'function') {
      const allowed = await input.authorize({ resourceId, revision, page, width })
      if (!allowed) fail('material_resource_denied', '未授权读取该材料缩略图', 403)
    }
    input.signal?.throwIfAborted?.()
    const cacheKey = thumbnailCacheKey(resourceId, revision, page, width)
    const folder = join(thumbnailRoot, slug(resourceId), slug(revision))
    const file = join(folder, `${page}@${width}.jpg`)
    const metaFile = file + '.json'
    const readCached = () => {
      if (!existsSync(file)) return null
      const info = statSync(file)
      if (!info.isFile() || info.size <= 32) return null
      if (!existsSync(metaFile)) return null
      try {
        const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
        if (meta.cacheKey !== cacheKey || meta.resourceId !== resourceId || meta.revision !== revision ||
            meta.page !== page || meta.width !== width) return null
        return meta
      } catch { return null }
    }
    const cachedMeta = readCached()
    if (cachedMeta) {
      const bytes = readFileSync(file)
      return {
        ok: true, resourceId, revision, page, width,
        cached: true, etag: cacheKey, mediaType: 'image/jpeg',
        widthPx: cachedMeta.widthPx ?? null, heightPx: cachedMeta.heightPx ?? null,
        bytes, _buffer: bytes,
      }
    }
    const inflightKey = file
    const existing = requestsInFlight.get(inflightKey)
    if (existing) {
      const result = await existing
      input.signal?.throwIfAborted?.()
      return { ...result, bytes: result._buffer, cached: true }
    }
    const task = (async () => {
      if (typeof input.render !== 'function') fail('material_thumbnail_unavailable', '缩略图渲染器未接线', 503)
      await mkdir(folder, { recursive: true })
      const temporary = join(folder, `.thumb-${process.pid}-${randomBytes(6).toString('hex')}.tmp`)
      try {
        const rendered = await input.render({
          resourceId, revision, page, width, output: temporary, signal: input.signal,
          resource: input.resource,
        })
        let bytes
        if (rendered?.bytes) bytes = Buffer.from(rendered.bytes)
        else if (existsSync(temporary)) bytes = await readFile(temporary)
        if (!bytes || bytes.length <= 32) {
          fail('material_thumbnail_unavailable', '缩略图渲染没有产出可用 JPEG（不返回空图）', 422)
        }
        if (!(bytes[0] === 0xff && bytes[1] === 0xd8)) {
          fail('material_thumbnail_unavailable', '缩略图渲染结果不是 JPEG', 422)
        }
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
          ok: true, resourceId, revision, page, width,
          cached: false, etag: cacheKey, mediaType: 'image/jpeg',
          widthPx: meta.widthPx, heightPx: meta.heightPx, bytes, _buffer: bytes,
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
    })()
    requestsInFlight.set(inflightKey, task)
    try {
      return await task
    } finally {
      requestsInFlight.delete(inflightKey)
    }
  }

  function invalidateThumbnails(resourceId, options = {}) {
    if (typeof resourceId !== 'string' || !resourceId) fail('material_resource_invalid', '缺少资源 ID')
    const resourceDir = join(thumbnailRoot, slug(resourceId))
    if (!existsSync(resourceDir)) return { ok: true, removed: 0 }
    let removed = 0
    const countFiles = (dir) => {
      let total = 0
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) total += countFiles(join(dir, entry.name))
        else total += 1
      }
      return total
    }
    const revision = typeof options.revision === 'string' && options.revision ? options.revision : null
    if (revision) {
      const target = join(resourceDir, slug(revision))
      if (existsSync(target)) { removed = countFiles(target); rmSync(target, { recursive: true, force: true }) }
    } else if (typeof options.keepRevision === 'string' && options.keepRevision) {
      const keep = slug(options.keepRevision)
      for (const entry of readdirSync(resourceDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === keep) continue
        const target = join(resourceDir, entry.name)
        removed += countFiles(target)
        rmSync(target, { recursive: true, force: true })
      }
    } else {
      removed = countFiles(resourceDir)
      rmSync(resourceDir, { recursive: true, force: true })
    }
    return { ok: true, removed }
  }

  const checkpointDto = (row) => {
    const donePages = JSON.parse(row.done_pages)
    const pageTo = row.page_to
    const doneSet = new Set(donePages)
    let nextPage = null
    for (let page = 1; page <= pageTo; page += 1) {
      if (!doneSet.has(page)) { nextPage = page; break }
    }
    const completed = nextPage === null
    const storedState = row.state
    const state = completed ? 'completed' : (storedState === 'completed' ? 'reading' : storedState)
    return {
      threadId: row.thread_id, turnId: row.turn_id, materialId: row.material_id,
      revision: row.revision, pageTo, donePages,
      nextPage, state,
      bounded: true,
      updatedAt: row.updated_at,
    }
  }

  function saveCheckpoint(input = {}) {
    const { threadId, turnId, materialId, revision } = input
    if (typeof threadId !== 'string' || !threadId) fail('material_checkpoint_invalid', '缺少 threadId')
    if (typeof turnId !== 'string' || !turnId) fail('material_checkpoint_invalid', '缺少 turnId')
    if (typeof materialId !== 'string' || !materialId) fail('material_checkpoint_invalid', '缺少材料 ID')
    if (typeof revision !== 'string' || !revision) fail('material_checkpoint_invalid', '缺少材料版本 revision')
    const pageTo = Number(input.pageTo)
    if (!Number.isSafeInteger(pageTo) || pageTo < 1) fail('material_checkpoint_invalid', 'pageTo 必须是正整数')
    const rawDone = input.donePages === undefined || input.donePages === null ? [] : input.donePages
    if (!Array.isArray(rawDone)) fail('material_checkpoint_invalid', 'donePages 必须是数组')
    const donePages = [...new Set(rawDone.map((value) => {
      const number = Number(value)
      if (!Number.isSafeInteger(number) || number < 1 || number > pageTo) fail('material_checkpoint_invalid', 'donePages 页码超出范围')
      return number
    }))].sort((a, b) => a - b)
    const doneSet = new Set(donePages)
    let nextPage = null
    for (let page = 1; page <= pageTo; page += 1) {
      if (!doneSet.has(page)) { nextPage = page; break }
    }
    const state = nextPage === null ? 'completed'
      : input.cancelled === true || input.state === 'cancelled' ? 'cancelled'
        : input.paused === true || input.state === 'paused' ? 'paused'
          : 'reading'
    const stamp = nowIso()
    const existing = db.prepare('SELECT created_at FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? AND material_id = ?')
      .get(threadId, turnId, materialId)
    db.prepare(`INSERT INTO read_checkpoints
      (thread_id, turn_id, material_id, revision, page_to, done_pages, next_page, state, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(thread_id, turn_id, material_id) DO UPDATE SET
        revision = excluded.revision, page_to = excluded.page_to, done_pages = excluded.done_pages,
        next_page = excluded.next_page, state = excluded.state, updated_at = excluded.updated_at`)
      .run(threadId, turnId, materialId, revision, pageTo, JSON.stringify(donePages), nextPage, state,
        existing?.created_at ?? stamp, stamp)
    const row = db.prepare('SELECT * FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? AND material_id = ?')
      .get(threadId, turnId, materialId)
    const checkpoint = checkpointDto(row)
    return {
      ok: true,
      checkpoint,
      continueAvailable: checkpoint.nextPage !== null,
    }
  }

  function getCheckpoint(input = {}) {
    const { threadId, turnId, materialId } = input
    if (typeof threadId !== 'string' || !threadId) fail('material_checkpoint_invalid', '缺少 threadId')
    if (typeof turnId !== 'string' || !turnId) fail('material_checkpoint_invalid', '缺少 turnId')
    if (typeof materialId !== 'string' || !materialId) fail('material_checkpoint_invalid', '缺少材料 ID')
    const row = db.prepare('SELECT * FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? AND material_id = ?')
      .get(threadId, turnId, materialId)
    if (!row) return { ok: true, checkpoint: null, continueAvailable: false }
    const checkpoint = checkpointDto(row)
    const requestedRevision = typeof input.revision === 'string' && input.revision ? input.revision : null
    const stale = Boolean(requestedRevision && requestedRevision !== checkpoint.revision)
    if (stale) {
      return {
        ok: true,
        checkpoint: { ...checkpoint, stale: true, selectRange: true },
        continueAvailable: false,
        stale: true,
        message: '材料版本已变化，请重新选择阅读范围',
      }
    }
    return {
      ok: true,
      checkpoint: { ...checkpoint, stale: false },
      continueAvailable: checkpoint.nextPage !== null,
      stale: false,
    }
  }

  function listCheckpoints({ threadId, turnId } = {}) {
    if (typeof threadId !== 'string' || !threadId || typeof turnId !== 'string' || !turnId) return []
    return db.prepare('SELECT * FROM read_checkpoints WHERE thread_id = ? AND turn_id = ? ORDER BY updated_at DESC')
      .all(threadId, turnId).map(checkpointDto)
  }

  return {
    getResourceThumbnail,
    invalidateThumbnails,
    getCheckpoint,
    saveCheckpoint,
    listCheckpoints,
    thumbnailPath: (resourceId, revision, page, width) =>
      join(thumbnailRoot, slug(resourceId), slug(revision), `${Math.trunc(page)}@${clampThumbnailWidth(width)}.jpg`),
    close() { try { db.close() } catch { /* 可重复释放 */ } },
  }
}

export const getResourceThumbnail = (resources, input) => resources.getResourceThumbnail(input)
export const invalidateThumbnails = (resources, resourceId, options) => resources.invalidateThumbnails(resourceId, options)
export const getCheckpoint = (resources, input) => resources.getCheckpoint(input)
export const saveCheckpoint = (resources, input) => resources.saveCheckpoint(input)

/** 找随包/源码树里的 pdf_worker.py（thumbnail 分支宿主）。 */
export function resolvePdfWorkerScript() {
  const candidates = []
  try {
    const runtime = officeRuntime()
    // 现 officeRuntime().office 指向 <assets-src|resources>/office-runtime；同层 skills 即脚本树。
    candidates.push(join(dirname(runtime.office), 'skills', 'legal_document_formatting', 'scripts', 'pdf_worker.py'))
  } catch { /* 未配置 office 运行时则继续按源码树候选查找 */ }
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  if (process.env.JUSCITE_BUILD_REPO) {
    candidates.push(join(process.env.JUSCITE_BUILD_REPO, 'packaging', 'assets-src', 'skills', 'legal_document_formatting', 'scripts', 'pdf_worker.py'))
  }
  const dataDir = process.env.JUSCITE_DATA_DIR
  if (dataDir) {
    for (let directory = resolve(dataDir); ; directory = dirname(directory)) {
      candidates.push(join(directory, 'packaging', 'assets-src', 'skills', 'legal_document_formatting', 'scripts', 'pdf_worker.py'))
      if (directory === dirname(directory)) break
    }
  }
  candidates.push(
    join(repoRoot, 'packaging', 'assets-src', 'skills', 'legal_document_formatting', 'scripts', 'pdf_worker.py'),
    join(repoRoot, 'packaging', 'out', 'app-dir', 'resources', 'skills', 'legal_document_formatting', 'scripts', 'pdf_worker.py'),
  )
  for (const candidate of candidates) if (existsSync(candidate)) return candidate
  return null
}

/** 调现 pdf_worker.py thumbnail（request.mode:'thumbnail'，stdin JSON 给 page/width）。 */
export async function renderThumbnailWithWorker({ sourcePath, output, page = 1, width = THUMBNAIL_DEFAULT_WIDTH, signal, scriptPath } = {}) {
  const runtime = officeRuntime()
  if (!existsSync(runtime.python)) fail('material_thumbnail_unavailable', '随包 Office Python 未安装，缩略图不可用', 503)
  const script = scriptPath || resolvePdfWorkerScript()
  if (!script || !existsSync(script)) fail('material_thumbnail_unavailable', 'pdf_worker.py 未装配，缩略图不可用', 503)
  signal?.throwIfAborted?.()
  const allowed = new Set(['systemroot', 'windir', 'path', 'pathext', 'comspec'])
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase()))),
    PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8',
  }
  const args = ['-I', '-B', '-X', 'utf8', script, 'thumbnail', '--input', sourcePath, '--output', output]
  const result = await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(runtime.python, args, {
      cwd: dirname(output), env: environment, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })
    let stdout = ''
    let settled = false
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); fn(value) }
    const abort = () => { if (child.exitCode === null) child.kill(); finish(rejectPromise, Object.assign(new Error('缩略图已取消'), { name: 'AbortError', code: 'material_thumbnail_cancelled', status: 409 })) }
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill()
      finish(rejectPromise, Object.assign(new Error('缩略图渲染超时'), { code: 'material_thumbnail_unavailable', status: 504, previewable: false }))
    }, 60_000)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > 512 * 1024) { child.kill(); finish(rejectPromise, Object.assign(new Error('缩略图输出过大'), { code: 'material_thumbnail_unavailable', status: 422, previewable: false })) }
    })
    child.on('error', () => finish(rejectPromise, Object.assign(new Error('缩略图进程无法启动'), { code: 'material_thumbnail_unavailable', status: 503, previewable: false })))
    child.on('close', (code) => {
      if (settled) return
      let payload
      try { payload = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '') }
      catch { payload = null }
      if (code !== 0 || !payload?.ok) {
        const errorCode = payload?.error?.code || 'material_thumbnail_unavailable'
        finish(rejectPromise, Object.assign(new Error('该材料暂不可预览（' + errorCode + '）'), {
          code: errorCode, status: errorCode === 'THUMBNAIL_PAGE_OUT_OF_RANGE' || errorCode === 'THUMBNAIL_ENCRYPTED' ||
            errorCode === 'THUMBNAIL_RENDER_FAILED' || errorCode === 'THUMBNAIL_UNSUPPORTED' ? 422 : 503,
          previewable: false,
        }))
        return
      }
      finish(resolvePromise, payload)
    })
    child.stdin.on('error', () => { /* 子进程提前退出 */ })
    child.stdin.end(JSON.stringify({ mode: 'thumbnail', page, width }))
  })
  return { width: result.width, height: result.height, mediaType: result.mediaType || 'image/jpeg' }
}
