import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { ensureDirSync, err, nowIso, sha256Hex, slugify } from './mat-common.js'

const OCR_RANKS = { 'parse-waiting': 0, 'user-active': 1, background: 2 }

async function drainOcrQueue(ctx) {
  if (ctx.draining) return
  ctx.draining = true
  try {
    for (;;) {
      let next
      for (const entry of ctx.entries.values()) {
        if (ctx.busy && entry.job.priority === 'background') continue
        if (!next || OCR_RANKS[entry.job.priority] < OCR_RANKS[next.job.priority]) next = entry
      }
      if (!next) return
      const { key, job, controller } = next
      const shouldAbort = () => ctx.entries.get(key) !== next
      const update = patch => { if (!shouldAbort()) { Object.assign(job, patch); ctx.persist(job) } }
      try {
        update({ status: 'running' })
        const result = await ctx.runner(job, { signal: controller.signal, shouldAbort, update })
        update(job.id.startsWith('parse-') ? { status: 'completed' } : result)
        next.resolve(result)
      } catch (error) {
        update({ status: 'failed', error: error.code || 'ocr_failed' })
        next.reject(error)
      } finally {
        if (!shouldAbort()) ctx.entries.delete(key)
      }
    }
  } finally { ctx.draining = false }
}

/** 同一材料与配置只有一个活动代次。用对象身份隔离取消后晚到的页。 */
export function createOcrQueue({ runner, persist }) {
  const ctx = { runner, persist, entries: new Map(), busy: false, draining: false }
  const schedule = () => { if (!ctx.draining) queueMicrotask(() => drainOcrQueue(ctx)) }
  return {
    enqueue(job) {
      const key = JSON.stringify([job.caseId, job.materialId, job.revision, job.configVersion])
      const existing = ctx.entries.get(key)
      if (existing) {
        if (OCR_RANKS[job.priority] < OCR_RANKS[existing.job.priority]) {
          existing.job.priority = job.priority; persist(existing.job); schedule()
        }
        return existing
      }
      const entry = { ...Promise.withResolvers(), controller: new AbortController(), job, key }
      job.status = 'queued'; persist(job); ctx.entries.set(key, entry); schedule()
      return entry
    },
    stop(id) {
      for (const [key, entry] of ctx.entries) {
        if (id && entry.job.id !== id) continue
        ctx.entries.delete(key); entry.controller.abort(); entry.job.status = 'stopped'
        persist(entry.job); entry.resolve({ status: 'stopped' })
      }
    },
    setForegroundBusy(value) { ctx.busy = value; if (!ctx.busy) schedule() },
  }
}

/* ── P01-W04（A0227/A0285）：页图渲染缓存 ── */
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pageCacheKeyFor = (materialId, revision, page, dpi, width) =>
  sha256Hex(JSON.stringify([materialId, revision, page, dpi, width ?? null])).slice(0, 32)
const pageCachePaths = (root, materialId, revision, page, dpi, width) => {
  const folder = join(root, slugify(materialId, 64), slugify(revision, 64))
  const file = join(folder, width === undefined || width === null ? `${page}@${dpi}.png` : `${page}@${dpi}w${width}.png`)
  return { folder, file, metaFile: file + '.json' }
}

function readPageState(stateFile) {
  try { return JSON.parse(readFileSync(stateFile, 'utf8')) } catch { return { entries: {} } }
}

function registerPageState(ctx, key, value) {
  const state = readPageState(ctx.stateFile)
  if (!state.entries || typeof state.entries !== 'object') state.entries = {}
  state.entries[key] = value
  const keys = Object.keys(state.entries)
  for (let i = 0; i < keys.length - ctx.stateLimit; i += 1) delete state.entries[keys[i]]
  try {
    writeFileSync(ctx.stateFile + '.tmp', JSON.stringify(state), { mode: 0o600 })
    renameSync(ctx.stateFile + '.tmp', ctx.stateFile)
  } catch { /* 状态登记失败不推翻已成功落盘的派生页图 */ }
}

function readCachedPage(file, metaFile, expected) {
  if (!existsSync(file) || !existsSync(metaFile)) return null
  try {
    const info = statSync(file)
    if (!info.isFile() || info.size <= 8) return null
    const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
    if (meta.cacheKey !== expected.cacheKey || meta.materialId !== expected.materialId || meta.revision !== expected.revision ||
        meta.page !== expected.page || meta.dpi !== expected.dpi || (meta.width ?? null) !== expected.width) return null
    return meta
  } catch { return null }
}

async function executePageRender(ctx, input, { materialId, revision, pageNumber, dpi, width, cacheKey, folder, file, metaFile }) {
  ensureDirSync(folder)
  const temporary = join(folder, `.render-${process.pid}-${randomBytes(6).toString('hex')}.tmp`)
  try {
    const rendered = await ctx.render({ materialId, revision, page: pageNumber, dpi, width, outputPath: temporary, signal: input.signal, source: input.source })
    if (input.signal?.aborted) throw input.signal.reason ?? Object.assign(new Error('已取消'), { name: 'AbortError' })
    if (!existsSync(temporary)) {
      if (rendered?.bytes) writeFileSync(temporary, Buffer.from(rendered.bytes), { mode: 0o600 })
      else err('material_page_render_failed', '页渲染没有产出 PNG', 502)
    }
    const bytes = readFileSync(temporary)
    if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_MAGIC)) err('material_page_render_failed', '页渲染结果不是有效 PNG（不返回空图）', 502)
    const widthPx = Number.isSafeInteger(rendered?.width) ? rendered.width : bytes.readUInt32BE(16)
    const heightPx = Number.isSafeInteger(rendered?.height) ? rendered.height : bytes.readUInt32BE(20)
    renameSync(temporary, file)
    const meta = { cacheKey, materialId, revision, page: pageNumber, dpi, width, widthPx, heightPx, rotated: rendered?.rotated ?? null, bytes: bytes.length, createdAt: nowIso() }
    writeFileSync(metaFile + '.tmp', JSON.stringify(meta), { mode: 0o600 })
    renameSync(metaFile + '.tmp', metaFile)
    registerPageState(ctx, cacheKey, { materialId, revision, page: pageNumber, dpi, width, widthPx, heightPx, rotated: meta.rotated, bytes: bytes.length, cachedAt: meta.createdAt })
    return { ok: true, materialId, revision, page: pageNumber, dpi, width, widthPx, heightPx, rotated: meta.rotated, cached: false, cacheKey, bytes: bytes.length, _buffer: bytes, path: file }
  } catch (error) {
    if (error && typeof error === 'object' && !error.code) { error.code = 'material_page_render_failed'; error.status = error.status ?? 502 }
    throw error
  } finally { try { unlinkSync(temporary) } catch { /* ignore */ } }
}

async function renderPageImpl(ctx, input = {}) {
  const { materialId, revision, page } = input
  if (typeof materialId !== 'string' || !materialId) err('material_page_invalid', '缺少材料 ID')
  if (typeof revision !== 'string' || !revision) err('material_page_invalid', '缺少材料版本 revision')
  const pageNumber = Number(page)
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) err('material_page_invalid', '页码必须是从 1 开始的整数（第 0 页/负页拒绝）')
  const dpi = input.dpi === undefined || input.dpi === null ? 150 : Number(input.dpi)
  if (!Number.isSafeInteger(dpi) || dpi < 36 || dpi > 600) err('material_page_invalid', 'dpi 须在 36..600 之间')
  const width = input.width === undefined || input.width === null ? null : Number(input.width)
  if (width !== null && (!Number.isSafeInteger(width) || width < 16 || width > 4000)) err('material_page_invalid', '宽度须为 16..4000 的整数')
  const cacheKey = pageCacheKeyFor(materialId, revision, pageNumber, dpi, width)
  const paths = pageCachePaths(ctx.root, materialId, revision, pageNumber, dpi, width)
  input.signal?.throwIfAborted?.()
  const cached = readCachedPage(paths.file, paths.metaFile, { cacheKey, materialId, revision, page: pageNumber, dpi, width })
  if (cached) {
    const bytes = readFileSync(paths.file)
    return { ok: true, materialId, revision, page: pageNumber, dpi, width, widthPx: cached.widthPx, heightPx: cached.heightPx, rotated: cached.rotated ?? null, cached: true, cacheKey, bytes: bytes.length, _buffer: bytes, path: paths.file }
  }
  const pending = ctx.inFlight.get(paths.file)
  if (pending) {
    const result = await pending
    input.signal?.throwIfAborted?.()
    return { ...result, _buffer: result._buffer, bytes: result.bytes, cached: true }
  }
  const task = executePageRender(ctx, input, { materialId, revision, pageNumber, dpi, width, cacheKey, ...paths })
  ctx.inFlight.set(paths.file, task)
  try { return await task } finally { ctx.inFlight.delete(paths.file) }
}

function invalidatePages(root, materialId, revision) {
  if (typeof materialId !== 'string' || !materialId) err('material_page_invalid', '缺少材料 ID')
  const target = revision ? join(root, slugify(materialId, 64), slugify(revision, 64)) : join(root, slugify(materialId, 64))
  if (!existsSync(target)) return { ok: true, removed: 0 }
  let removed = 0
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.png')) removed += 1
    }
  }
  try { walk(target) } catch { /* ignore */ }
  try { rmSync(target, { recursive: true, force: true }) } catch { /* ignore */ }
  return { ok: true, removed }
}

export function createMaterialPageRenderer({ dataDir, render, stateLimit = 500 } = {}) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) err('material_pages_storage_unavailable', '页图缓存目录尚未配置', 503)
  if (typeof render !== 'function') err('material_pages_renderer_missing', '页图渲染器未接线', 503)
  const root = ensureDirSync(join(dataDir, 'workspace-data', 'materials', 'pages'))
  const ctx = { root, render, stateLimit, stateFile: join(root, 'state.json'), inFlight: new Map() }
  return {
    renderPage: input => renderPageImpl(ctx, input),
    invalidate: (materialId, revision) => invalidatePages(root, materialId, revision),
    cacheKeyFor: pageCacheKeyFor,
    cachePath: (materialId, revision, page, dpi = 150, width = null) => pageCachePaths(root, materialId, revision, page, dpi, width),
    state: () => readPageState(ctx.stateFile),
  }
}

/* ── P11-W05（A0412）：人工验证码通道 ── */
function captchaTaskView(task, { image = false } = {}) {
  return {
    id: task.id, taskId: task.taskId, caseId: task.caseId, title: task.title, status: task.status,
    code: task.code, createdAt: task.createdAt, updatedAt: task.updatedAt, expiresAt: task.expiresAt,
    captcha: { required: true, taskId: task.taskId, ...(image && task.status === 'waiting_captcha' && task.imageBase64 ? { imageBase64: task.imageBase64 } : {}) },
    auto: task.auto, submittedBy: task.submittedBy, siteCheck: task.siteCheck,
  }
}

function getOwnedCaptcha(ctx, id, owner, mismatchMsg) {
  const task = ctx.captchaTasks.get(String(id ?? ''))
  if (!task) err('captcha_task_not_found', '找不到验证码任务', 404)
  if (task.owner !== owner) err('captcha_task_owner_mismatch', mismatchMsg, 403)
  return task
}

function clearCaptchaTimer(ctx, id) {
  const timer = ctx.captchaTimers.get(id)
  if (timer) clearTimeout(timer)
  ctx.captchaTimers.delete(id)
}

function startCaptcha(ctx, { caseId, owner, imageBase64, timeoutMs = 120_000, title = '站点验证码' } = {}) {
  if (ctx.closed) err('material_jobs_closed_error', '材料作业服务已关闭', 503)
  if (typeof caseId !== 'string' || !caseId) err('captcha_case_required', '缺少案件 id')
  if (typeof owner !== 'string' || !owner) err('captcha_owner_required', '缺少任务归属用户')
  if (typeof imageBase64 !== 'string' || !imageBase64) err('captcha_image_required', '缺少验证码图像')
  const bytes = Buffer.from(imageBase64, 'base64')
  if (!bytes.length || bytes.toString('base64').replace(/=+$/, '') !== imageBase64.replace(/=+$/, '')) err('captcha_image_invalid', '验证码图像编码无效')
  if (bytes.length > 2 * 1024 * 1024) err('captcha_image_too_large', '验证码图像超过 2MiB 上限', 413)
  const ms = Number.isFinite(Number(timeoutMs)) ? Math.min(Math.max(Number(timeoutMs), 1), 600_000) : 120_000
  const id = 'cap-' + randomBytes(6).toString('hex'), taskId = 'captcha-' + randomBytes(6).toString('hex')
  const task = {
    id, taskId, caseId, owner, title, status: 'waiting_captcha', imageBase64, createdAt: nowIso(), updatedAt: nowIso(),
    expiresAt: new Date(Date.now() + ms).toISOString(),
    auto: { available: false, reason: 'captcha_ocr_unavailable', approved: false },
    siteCheck: { verified: false, reason: 'site_response_required' }, submittedBy: null,
  }
  ctx.captchaTasks.set(id, task)
  const timer = setTimeout(() => {
    ctx.captchaTimers.delete(id)
    if (task.status !== 'waiting_captcha') return
    Object.assign(task, { status: 'timed_out', code: 'captcha_waiting_timeout', imageBase64: undefined, updatedAt: nowIso() })
  }, ms)
  if (timer.unref) timer.unref()
  ctx.captchaTimers.set(id, timer)
  return captchaTaskView(task, { image: false })
}

function answerCaptcha(ctx, { id, owner, answer } = {}) {
  const task = getOwnedCaptcha(ctx, id, owner, '不能提交到他人的验证码任务')
  if (task.status !== 'waiting_captcha') err('captcha_task_closed', `验证码任务已收口（${task.status}${task.code ? ':' + task.code : ''}），不再接受提交`, 409)
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 512) err('captcha_answer_invalid', '请输入验证码答案')
  clearCaptchaTimer(ctx, task.id)
  const resumedAt = nowIso()
  Object.assign(task, { imageBase64: undefined, submittedBy: owner, status: 'resumed', code: undefined, resumedAt, updatedAt: resumedAt, siteCheck: { verified: false, reason: 'site_response_required' } })
  return captchaTaskView(task, { image: false })
}

function cancelCaptcha(ctx, { id, owner } = {}) {
  const task = getOwnedCaptcha(ctx, id, owner, '不能操作他人的验证码任务')
  if (task.status === 'waiting_captcha') {
    clearCaptchaTimer(ctx, task.id)
    Object.assign(task, { status: 'cancelled', code: 'captcha_cancelled', imageBase64: undefined, updatedAt: nowIso() })
  }
  return captchaTaskView(task, { image: false })
}

async function autoTryCaptcha(ctx, { id, owner } = {}) {
  const task = getOwnedCaptcha(ctx, id, owner, '不能操作他人的验证码任务')
  if (task.status !== 'waiting_captcha') {
    task.auto = { ...(task.auto || {}), available: typeof ctx.captchaAutoRecognize === 'function', approved: false, reason: 'captcha_task_closed' }
    return { available: task.auto.available, approved: false, reason: 'captcha_task_closed' }
  }
  if (typeof ctx.captchaAutoRecognize !== 'function') {
    task.auto = { available: false, reason: 'captcha_ocr_unavailable', approved: false }
    return { available: false, approved: false, reason: 'captcha_ocr_unavailable', note: '私有验证码 OCR 未配置，请走人工输入通道' }
  }
  let result = null
  try { result = await ctx.captchaAutoRecognize({ imageBase64: task.imageBase64, caseId: task.caseId, taskId: task.taskId }) } catch { /* ignore */ }
  if (task.status !== 'waiting_captcha') return { available: true, approved: false, reason: 'captcha_task_closed' }
  const text = typeof result === 'string' ? result : (typeof result?.text === 'string' ? result.text : '')
  task.auto = {
    available: true, attempted: true, approved: false,
    candidate: { text, correctable: true, confidence: Number.isFinite(Number(result?.confidence)) ? Number(result.confidence) : null },
    note: '自动识别结果仅作可校正候选，未经站点验证，不显示通过/登录成功',
  }
  return { available: true, approved: false, candidate: task.auto.candidate, note: task.auto.note }
}

export function createCaptchaChannel(ctx) {
  return {
    start: input => startCaptcha(ctx, input),
    get: ({ id, owner } = {}) => captchaTaskView(getOwnedCaptcha(ctx, id, owner, '验证码任务只对创建它的当前用户可见'), { image: true }),
    answer: input => answerCaptcha(ctx, input),
    cancel: input => cancelCaptcha(ctx, input),
    autoTry: input => autoTryCaptcha(ctx, input),
  }
}
