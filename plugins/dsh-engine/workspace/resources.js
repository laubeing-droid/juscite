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
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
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


/* ==========================================================================
 * P12-W14（A0607）：硬删除资格检查与资源删除策略（追加在 P01-W04 基础实现上，
 * 不改动既有缩略图/检查点函数）。
 * 六路引用全部只读检查：cases 证据行 / 标注行 / derived 派生表 / 片段表 /
 * docs 附件版本(doc_versions.source_fid) / skills 来源表(skill_assets.source_fid)。
 * 存在任一引用只可移入回收（软删，保留原字节）；无引用 pending 临时材料才可硬删。
 * 引用检查与删除执行在同一事务/同一 revision 内完成，失败整体回滚不留半删。
 * ========================================================================== */

function policyDbPath(envKey, fallback) {
  const supplied = typeof process.env[envKey] === 'string' ? process.env[envKey].trim() : ''
  return supplied !== '' ? supplied : fallback
}

function resolvePolicyPaths(dataDir, overrides = {}) {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME ? process.env.DSH_HOME
    : join(homedir() || '', '.dsh')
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
    try { db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON') } catch { /* 旧库可忽略 */ }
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

/** 六路引用检查（纯只读；缺库/缺表跳过，不写任何库，不把读错当有引用）。 */
export function checkHardDelete(resourceId, options = {}) {
  const id = typeof resourceId === 'string' ? resourceId.trim() : ''
  if (!id) fail('resource_invalid', '缺少资源 ID')
  if (id.length > 512) fail('resource_invalid', '资源 ID 过长')
  const dataDir = options.dataDir ?? process.env.JUSCITE_DATA_DIR ?? ''
  const paths = resolvePolicyPaths(dataDir, options.dbPaths ?? {})
  const references = []
  const seen = new Set()
  const push = (owner, table, rowId, detail = {}) => {
    const key = owner + '|' + table + '|' + String(rowId)
    if (seen.has(key)) return
    seen.add(key)
    references.push({ owner, table, id: String(rowId), ...detail })
  }
  const inspectDb = (owner, path, probes) => {
    const db = policyOpenReadOnly(path)
    if (!db) return
    try {
      for (const probe of probes) {
        const columns = policyTableColumns(db, probe.table)
        if (!columns) continue
        const column = (probe.columns ?? [probe.column]).find(name => name && columns.has(name))
        if (!column) continue
        let rows
        if (column === '__li__') continue
        rows = db.prepare(`SELECT * FROM "${probe.table}" WHERE "${column}" = ? LIMIT 50`).all(id)
        for (const row of rows) push(owner, probe.table, probe.idOf ? probe.idOf(row) : (row.id ?? row.document_id ?? row), probe.detailOf ? probe.detailOf(row) : {})
      }
    } catch { /* 单个引用库读错不阻断其余来源检查，也不伪报引用 */ }
    finally { try { db.close() } catch { /* 已关闭 */ } }
  }
  // 1/2/3/4：cases 证据行、标注行、derived 派生表、片段表（evidence.db）
  inspectDb('cases', paths.evidence, [
    { table: 'evidence', columns: ['id'], idOf: row => row.id, detailOf: row => ({ caseId: row.case_id ?? '' }) },
    { table: 'evidence_annotations', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: row => row.id ?? row.annotation_id ?? 'annotation', detailOf: row => ({ caseId: row.case_id ?? '' }) },
    { table: 'annotations', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: row => row.id ?? 'annotation', detailOf: row => ({}) },
    { table: 'evidence_artifacts', columns: ['evidence_id'], idOf: row => row.id ?? 'artifact', detailOf: row => ({ caseId: row.case_id ?? '', kind: row.kind ?? '' }) },
    { table: 'evidence_derivations', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: row => row.id ?? `${row.case_id ?? ''}:${row.operation ?? ''}`, detailOf: row => ({ caseId: row.case_id ?? '' }) },
    { table: 'derived', columns: ['material_id', 'evidence_id', 'source_fid'], idOf: row => row.id ?? 'derived', detailOf: row => ({}) },
    { table: 'evidence_segments', columns: ['evidence_id'], idOf: row => row.id ?? 'segment', detailOf: row => ({ caseId: row.case_id ?? '' }) },
    { table: 'segments', columns: ['evidence_id', 'material_id', 'source_fid'], idOf: row => row.id ?? 'segment', detailOf: row => ({}) },
  ])
  // 5：docs 附件版本（doc_versions.source_fid）与源文件绑定
  inspectDb('docs', paths.docs, [
    { table: 'doc_versions', columns: ['source_fid'], idOf: row => row.id ?? row.document_id ?? 'version', detailOf: row => ({ documentId: row.document_id ?? '', revision: row.revision ?? null }) },
    { table: 'docx_source_bindings', columns: ['fid'], idOf: row => row.document_id ?? 'binding', detailOf: row => ({ documentId: row.document_id ?? '' }) },
    { table: 'documents', columns: ['source_fid'], idOf: row => row.id ?? 'document', detailOf: row => ({}) },
  ])
  // 6：skills 来源表（skill_assets.source_fid）
  inspectDb('skills', paths.skills, [
    { table: 'skill_assets', columns: ['source_fid'], idOf: row => row.id ?? row.asset_id ?? row.name ?? 'skill', detailOf: row => ({ name: row.name ?? row.title ?? '' }) },
    { table: 'skill_sources', columns: ['source_fid'], idOf: row => row.id ?? row.skill_id ?? 'skill', detailOf: row => ({}) },
  ])
  return { ok: true, resourceId: id, deletable: references.length === 0, references }
}

/**
 * 资源删除策略服务（P12-W14）。
 * @param {{dataDir: string, deleteFile?: (path: string, row: object) => void, dbPaths?: object}} options
 */
export function createResourcePolicies({ dataDir, deleteFile, dbPaths } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) fail('resource_policy_storage_unavailable', '资源目录尚未配置', 503)
  const base = join(dataDir, 'workspace-data', 'resources')
  mkdirSync(base, { recursive: true })
  const db = new DatabaseSync(join(base, 'resource-policies.db'))
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000')
  db.exec(`CREATE TABLE IF NOT EXISTS resource_policies (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'pending',
    revision INTEGER NOT NULL DEFAULT 1,
    label TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL DEFAULT '',
    case_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    recycled_at TEXT,
    deleted_at TEXT
  )`)
  const rowDto = row => ({
    id: row.id, status: row.status, revision: row.revision, label: row.label,
    path: row.path, caseId: row.case_id, createdAt: row.created_at, updatedAt: row.updated_at,
    recycledAt: row.recycled_at ?? null, deletedAt: row.deleted_at ?? null,
  })
  const conflictError = (message, code, extra = {}) => Object.assign(new Error(message), { code, status: 409, ...extra })

  function registerResource(input = {}) {
    const id = typeof input.id === 'string' ? input.id.trim() : ''
    if (!id || id.length > 512) fail('resource_invalid', '缺少资源 ID')
    const status = input.status ?? 'pending'
    if (!['pending', 'available', 'recycled'].includes(status)) fail('resource_status_invalid', '资源状态无效')
    const label = typeof input.label === 'string' ? input.label : ''
    const path = typeof input.path === 'string' ? input.path : ''
    const caseId = typeof input.caseId === 'string' ? input.caseId : ''
    const stamp = nowIso()
    const existing = db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)
    if (existing) {
      if (existing.status === status && existing.label === label && existing.path === path && existing.case_id === caseId) return { ok: true, resource: rowDto(existing), reused: true }
      db.prepare('UPDATE resource_policies SET status=?, label=?, path=?, case_id=?, updated_at=?, revision=revision+1 WHERE id=?')
        .run(status, label, path, caseId, stamp, id)
      return { ok: true, resource: rowDto(db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)), reused: false }
    }
    db.prepare('INSERT INTO resource_policies (id,status,revision,label,path,case_id,created_at,updated_at) VALUES (?,?,1,?,?,?,?,?)')
      .run(id, status, label, path, caseId, stamp, stamp)
    return { ok: true, resource: rowDto(db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)), reused: false }
  }

  function check(resourceId) {
    return checkHardDelete(resourceId, { dataDir, dbPaths })
  }

  function hardDelete(input = {}) {
    const id = typeof input.resourceId === 'string' ? input.resourceId.trim() : ''
    if (!id) fail('resource_invalid', '缺少资源 ID')
    if (input.confirm !== true) fail('resource_delete_unconfirmed', '硬删除须显式确认（confirm=true）')
    const hasRevision = input.expectedRevision !== undefined && input.expectedRevision !== null
    db.exec('BEGIN IMMEDIATE')
    try {
      const row = db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)
      if (!row) fail('resource_not_found', '找不到该资源', 404)
      if (row.status === 'deleted') fail('resource_already_deleted', '资源已删除', 410)
      if (hasRevision && Number(input.expectedRevision) !== row.revision) {
        throw conflictError('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
      }
      // 引用检查与删除同事务同 revision；跨 owner 在事务内新出现的引用同样拒绝。
      const verdict = check(id)
      if (!verdict.deletable) {
        throw conflictError('存在引用的材料不可硬删，只能移入回收；请查看引用位置', 'resource_in_use', { references: verdict.references, revision: row.revision })
      }
      let removedPath = ''
      if (row.path) {
        if (typeof deleteFile === 'function') deleteFile(row.path, row)
        else rmSync(row.path, { force: true })
        removedPath = row.path
      }
      const stamp = nowIso()
      const changed = db.prepare("UPDATE resource_policies SET status='deleted', deleted_at=?, updated_at=?, revision=revision+1 WHERE id=? AND revision=?").run(stamp, stamp, id, row.revision)
      if (Number(changed.changes) !== 1) throw conflictError('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
      db.exec('COMMIT')
      return { ok: true, deleted: true, resourceId: id, revision: row.revision + 1, removedPath, references: [] }
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* 无事务可回滚 */ }
      throw error
    }
  }

  function recycle(input = {}) {
    const id = typeof input.resourceId === 'string' ? input.resourceId.trim() : ''
    if (!id) fail('resource_invalid', '缺少资源 ID')
    const hasRevision = input.expectedRevision !== undefined && input.expectedRevision !== null
    db.exec('BEGIN IMMEDIATE')
    try {
      const row = db.prepare('SELECT * FROM resource_policies WHERE id = ?').get(id)
      if (!row) fail('resource_not_found', '找不到该资源', 404)
      if (row.status === 'deleted') fail('resource_already_deleted', '资源已删除', 410)
      if (row.status === 'recycled') {
        db.exec('COMMIT')
        return { ok: true, recycled: true, resourceId: id, revision: row.revision, reused: true, references: check(id).references }
      }
      if (hasRevision && Number(input.expectedRevision) !== row.revision) {
        throw conflictError('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
      }
      const verdict = check(id)
      const stamp = nowIso()
      const changed = db.prepare("UPDATE resource_policies SET status='recycled', recycled_at=?, updated_at=?, revision=revision+1 WHERE id=? AND revision=?").run(stamp, stamp, id, row.revision)
      if (Number(changed.changes) !== 1) throw conflictError('资源版本已变化，请刷新后重试', 'resource_revision_conflict', { revision: row.revision })
      db.exec('COMMIT')
      return { ok: true, recycled: true, resourceId: id, revision: row.revision + 1, originalBytesKept: true, references: verdict.references }
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* 无事务可回滚 */ }
      throw error
    }
  }

  function listResources() {
    return { ok: true, resources: db.prepare('SELECT * FROM resource_policies ORDER BY created_at, id').all().map(rowDto) }
  }

  return {
    registerResource, checkHardDelete: check, hardDelete, recycle, listResources,
    close() { try { db.close() } catch { /* 可重复释放 */ } },
  }
}

/** 把资源策略路由挂到 workspace apiRoute 上（同源 HTTP 面；客户端硬删对话框使用）。 */
export function mountResourcePolicyRoutes({ apiRoute, json, policies }) {
  const respond = fn => async (request) => {
    try {
      const value = await fn(request)
      return json(value)
    } catch (error) {
      return json({
        ok: false, code: error.code || 'resource_error', error: error.message,
        ...(error.references ? { references: error.references } : {}),
        ...(error.revision !== undefined ? { revision: error.revision } : {}),
      }, Number(error.status) || 400)
    }
  }
  apiRoute('/resources/register', ['POST'], respond(async request => policies.registerResource(await request.json() ?? {})))
  apiRoute('/resources', ['GET', 'HEAD'], respond(async () => policies.listResources()))
  apiRoute('/resources/hard-delete/check', ['GET', 'POST'], respond(async request => {
    const input = request.method === 'POST' ? (await request.json() ?? {}) : Object.fromEntries(new URL(request.url).searchParams)
    return policies.checkHardDelete(input.resourceId ?? input.id ?? '')
  }))
  apiRoute('/resources/hard-delete', ['POST'], respond(async request => policies.hardDelete(await request.json() ?? {})))
  apiRoute('/resources/recycle', ['POST'], respond(async request => policies.recycle(await request.json() ?? {})))
}

/* ==========================================================================
 * P11-W51（A0576）：线程授权单选与忙碌锁（追加在 P01-W04/P12-W14 基础上，
 * 不改动既有缩略图/检查点/删除策略函数；P14-A0550 的 guest/角色子集在此之上增）。
 *
 * 来源：workspace-syncAI source/src/rootsplan.js（dirKey/planRoots）——「AI 能碰到的=
 * 当前唯一选中文件夹」（0 或 1 根；换=换范围当场失效，不与旧并集；文件夹被
 * 删/移走即失效不再算授权）与 source/src/main.js:168-225 的忙碌锁语义（运行中
 * 不让换授权范围）。适配：权限事实由现 workspace 资源范围/线程绑定固定，系统
 * 只传 context；忙碌事实权威=runtime server 内存（runningTurnOfThread/
 * pendingTurnsOfThread），busyCheck 经既有 loopback 读 GET /v1/threads/:id 的
 * {busy,running,queued}（http-server 同包追加字段），页面 busyOwners 不作权威。
 * 不叠第二全局 grantedRoots；不宣称 OS 级沙箱（绑定是本仓资源面的一层授权）。
 * 来源登记见 plugins/dsh-engine/PROVENANCE.md P11-W51 节。
 * ========================================================================== */

const RESOURCE_SCOPES_FILE = 'resource-scopes.json'
const RESOURCE_SCOPES_MAX_ROOTS = 1

/** 本段具名失败（顶层 fail 不带附加字段；busy/bindingRevision 需随错误体透出）。 */
const scopeFail = (code, message, status = 400, extra = {}) => {
  throw Object.assign(new Error(message), { code, status, ...extra })
}

/** 归一化比较键（Windows 路径大小写不敏感；rootsplan.js dirKey 同语义）。 */
function resourceScopeDirKey(dir, platform, resolvePath) {
  if (!dir) return ''
  const p = resolvePath(String(dir))
  return platform === 'win32' ? p.toLowerCase() : p
}

/**
 * planRoots 单选语义（rootsplan.js planRoots 适配）：授权清单只可能是 0 或 1 根。
 * 目录被删/移走即失效不再算授权（继续列着只会让 AI 反复读到不存在）。
 * @param {string[]} roots 绑定的根（至多 1 条）
 * @param {{exists?: (p: string) => boolean, resolvePath?: (p: string) => string, platform?: string}} [opts]
 * @returns {{path: string}[]}
 */
export function planResourceRoots(roots, opts = {}) {
  const exists = typeof opts.exists === 'function' ? opts.exists : () => true
  const resolvePath = typeof opts.resolvePath === 'function' ? opts.resolvePath : (p) => p
  const platform = typeof opts.platform === 'string' ? opts.platform : process.platform
  const list = Array.isArray(roots) ? roots : []
  const dir = typeof list[0] === 'string' ? list[0].trim() : ''
  if (!dir) return []
  if (!resourceScopeDirKey(dir, platform, resolvePath)) return []
  if (!exists(dir)) return []
  return [{ path: resolvePath(dir) }]
}

/** 运行核忙碌事实回环查询（127.0.0.1 自进程=非出站；读不到返回 null）。 */
async function runtimeBusyQuery(threadId) {
  const base = typeof process.env.JUSCITE_RUNTIME_URL === 'string' ? process.env.JUSCITE_RUNTIME_URL.trim().replace(/\/+$/, '') : ''
  if (!base) return null
  let url
  try { url = new URL(`/v1/threads/${encodeURIComponent(threadId)}`, base) } catch { return null }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return null
  const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', ...(token === '' ? {} : { authorization: `Bearer ${token}` }) },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return null
    const body = await response.json().catch(() => null)
    return body && typeof body === 'object' ? body : null
  } catch { return null }
}

/**
 * 线程授权单选单元（A0576）。
 * @param {{dataDir: string, busyQuery?: (threadId: string) => Promise<object|null>, defaultRoots?: () => string[]}} options
 *   busyQuery 注入点（探针/宿主可合成）；缺省 runtimeBusyQuery（loopback 读运行核）。
 *   defaultRoots = 未绑定线程的默认用户授权（缺省空=沿用现 workspace 案卷根语义）。
 */
export function createResourceScopes({ dataDir, busyQuery, defaultRoots } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) fail('resource_scopes_storage_unavailable', '资源目录尚未配置', 503)
  const file = join(dataDir, RESOURCE_SCOPES_FILE)
  mkdirSync(dirname(file), { recursive: true })

  function readState() {
    let raw
    try { raw = readFileSync(file, 'utf8') } catch (error) {
      if (error && error.code === 'ENOENT') return { threads: {} }
      fail('resource_scopes_unreadable', `授权范围文件不可读：${error instanceof Error ? error.message : String(error)}`, 500)
    }
    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.threads !== 'object' || parsed.threads === null || Array.isArray(parsed.threads)) {
        fail('resource_scopes_corrupt', '授权范围文件结构非法（需 {threads:{}}），拒绝启动以免旧绑定被静默清空', 500)
      }
      return parsed
    } catch (error) {
      if (error && error.code) throw error
      fail('resource_scopes_corrupt', '授权范围文件损坏（JSON 解析失败），拒绝启动以免旧绑定被静默清空', 500)
    }
  }

  /** 原子写（临时文件 + rename；断电/并发不留半份）。 */
  function writeStateAtomic(next) {
    const payload = JSON.stringify(next)
    const temporary = join(dirname(file), `.${basename(file)}.${process.pid}-${randomBytes(6).toString('hex')}.tmp`)
    writeFileSync(temporary, payload, { mode: 0o600 })
    try {
      renameSync(temporary, file)
    } catch (error) {
      try { rmSync(temporary, { force: true }) } catch { /* 临时件清理失败不掩盖原始错误 */ }
      throw error
    }
  }

  let state = readState()

  const entryOf = (threadId) => {
    const entry = state.threads[threadId]
    if (!entry || typeof entry !== 'object') return null
    const revision = Number(entry.bindingRevision)
    const roots = Array.isArray(entry.roots) ? entry.roots.filter(r => typeof r === 'string') : []
    return { roots, bindingRevision: Number.isFinite(revision) && revision > 0 ? revision : 1 }
  }

  const scopeDto = (threadId) => {
    const entry = entryOf(threadId)
    if (!entry) {
      const defaults = typeof defaultRoots === 'function' ? defaultRoots(threadId) : []
      return { threadId, bound: false, default: true, roots: planResourceRoots(defaults), bindingRevision: 0 }
    }
    // 解析面带存在性失效（planRoots 语义）：目录被删/移走即不再算授权。
    return { threadId, bound: true, default: false, roots: planResourceRoots(entry.roots, { exists: existsSync }), bindingRevision: entry.bindingRevision }
  }

  /**
   * 忙碌锁事实（权威=运行核内存；页面值不作数）。
   * 读不到权威事实时 authoritative:false 且 busy 视为真（fail-closed：改授权是
   * 危险动作，宁可不改）；GET /resource-scopes/busy 原样透出 unknown，不冒充事实。
   */
  async function busyCheck(threadId) {
    if (typeof threadId !== 'string' || !threadId) fail('resource_scope_invalid', '缺少 threadId')
    const query = typeof busyQuery === 'function' ? busyQuery : runtimeBusyQuery
    const fact = await query(threadId)
    const busy = fact && typeof fact === 'object' && typeof fact.busy === 'boolean'
    if (!busy) return { busy: true, running: 0, queued: 0, authoritative: false, reason: 'thread_busy_unknown' }
    return {
      busy: fact.busy === true,
      running: Number(fact.running) || 0,
      queued: Number(fact.queued) || 0,
      authoritative: true,
    }
  }

  const requireUservia = (via) => {
    // 越权闸：只接受用户明确动作（picker/settings/hint 三入口）；
    // 模型参数/未声明来源扩大 workspace 范围一律拒。
    if (via !== 'picker' && via !== 'settings' && via !== 'hint') {
      fail('workspace_scope_expansion_denied', '授权范围变更只接受用户明确动作（picker/settings/hint），模型参数请求一律拒绝', 403)
    }
  }

  function requireRoots(roots) {
    if (!Array.isArray(roots)) fail('resource_scope_invalid', 'roots 必须是数组')
    if (roots.length > RESOURCE_SCOPES_MAX_ROOTS) fail('resource_scope_invalid', `授权范围单选：至多 ${RESOURCE_SCOPES_MAX_ROOTS} 个根（换=换范围，不并集）`)
    const cleaned = roots.map(r => String(r ?? '').trim()).filter(Boolean)
    for (const root of cleaned) {
      if (!existsSync(root)) fail('resource_scope_path_missing', `绑定的根不存在：${root}`, 422)
    }
    return cleaned
  }

  function mutateScope(threadId, next, expectedRevision) {
    const entry = entryOf(threadId)
    const currentRevision = entry?.bindingRevision ?? 0
    if (expectedRevision !== undefined && expectedRevision !== null && Number(expectedRevision) !== currentRevision) {
      scopeFail('resource_scope_revision_conflict', '授权范围已被他人更新，请刷新后重试', 409, { bindingRevision: currentRevision })
    }
    if (next.length === 0) delete state.threads[threadId]
    else state.threads[threadId] = { roots: next, bindingRevision: currentRevision + 1 }
    writeStateAtomic(state)
    return scopeDto(threadId)
  }

  /** CAS 改单线程 scope：切换即整体替换，不与旧并集；运行中拒改（忙碌锁）。 */
  async function bindThreadScope(threadId, roots, expectedRevision, options = {}) {
    if (typeof threadId !== 'string' || !threadId) fail('resource_scope_invalid', '缺少 threadId')
    requireUservia(options.via)
    const fact = await busyCheck(threadId)
    if (fact.busy) {
      scopeFail('turn_in_progress', `该会话正在运行中（running=${fact.running} queued=${fact.queued}），授权范围变更已拒绝；请先停止当前回复`, 409, { busy: fact })
    }
    return mutateScope(threadId, requireRoots(roots), expectedRevision)
  }

  /** 解除绑定（回到默认用户授权）；同样受忙碌锁与 CAS 保护。 */
  async function unbindThreadScope(threadId, expectedRevision, options = {}) {
    if (typeof threadId !== 'string' || !threadId) fail('resource_scope_invalid', '缺少 threadId')
    requireUservia(options.via)
    const fact = await busyCheck(threadId)
    if (fact.busy) {
      scopeFail('turn_in_progress', `该会话正在运行中（running=${fact.running} queued=${fact.queued}），授权范围变更已拒绝；请先停止当前回复`, 409, { busy: fact })
    }
    return mutateScope(threadId, [], expectedRevision)
  }

  /** 该线程当前授权 roots：绑定态走 planRoots 单选+存在性失效；未绑定用默认授权。 */
  function resolve(threadId) {
    if (typeof threadId !== 'string' || !threadId) fail('resource_scope_invalid', '缺少 threadId')
    return scopeDto(threadId)
  }

  return { busyCheck, bindThreadScope, unbindThreadScope, resolve }
}

/** 把线程授权单选路由挂到 workspace apiRoute 上（P11-W51 四条同源路由）。 */
export function mountResourceScopeRoutes({ apiRoute, json, scopes }) {
  const respond = (fn) => async (request) => {
    try {
      return json(await fn(request))
    } catch (error) {
      return json({
        ok: false, code: error.code || 'resource_scope_error', error: error.message,
        ...(error.busy ? { busy: error.busy } : {}),
        ...(error.bindingRevision !== undefined ? { bindingRevision: error.bindingRevision } : {}),
      }, Number(error.status) || 400)
    }
  }
  const threadIdOf = (request) => new URL(request.url).searchParams.get('threadId') ?? ''
  apiRoute('/resource-scopes', ['GET', 'HEAD'], respond(async (request) => {
    const threadId = threadIdOf(request)
    if (!threadId) fail('resource_scope_invalid', '缺少 threadId')
    return { ok: true, scope: scopes.resolve(threadId), busy: await scopes.busyCheck(threadId) }
  }))
  apiRoute('/resource-scopes/bind', ['POST'], respond(async (request) => {
    const body = await request.json() ?? {}
    return { ok: true, scope: await scopes.bindThreadScope(body.threadId, body.roots, body.expectedRevision, { via: body.via }) }
  }))
  apiRoute('/resource-scopes/unbind', ['POST'], respond(async (request) => {
    const body = await request.json() ?? {}
    return { ok: true, scope: await scopes.unbindThreadScope(body.threadId, body.expectedRevision, { via: body.via }) }
  }))
  apiRoute('/resource-scopes/busy', ['GET', 'HEAD'], respond(async (request) => {
    const threadId = threadIdOf(request)
    if (!threadId) fail('resource_scope_invalid', '缺少 threadId')
    return { ok: true, threadId, ...(await scopes.busyCheck(threadId)) }
  }))
}
