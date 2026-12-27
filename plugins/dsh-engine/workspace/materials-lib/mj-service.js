import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { revisionKey } from '../extract.mjs'
import { ensureDirSync, err, nowIso, pathMaterialId } from './mat-common.js'
import { loadManifest, manifestPath, materialIdFor, refreshCase, relinkCase, saveManifest } from './mj-manifest.js'
import { createCaptchaChannel } from './mj-media.js'
import {
  ACTIVE_JOB_STATES, MATERIAL_JOB_EXTENSIONS, MAX_MATERIAL_BYTES, MAX_WAITERS,
  classifyMaterial, markStaleByFid, normalizedRel, writeJsonPretty600,
} from './mj-probes.js'
import { jobDto, recoverActiveJobs, runJobInSlot } from './mj-service-exec.js'

function collectDirectory(directory, into, depth = 0, warnings = []) {
  if (depth > 3) return
  let entries
  try { entries = readdirSync(directory, { withFileTypes: true }) } catch (error) {
    warnings.push({ type: 'scan-denied', path: directory, code: error?.code || 'EACCES', message: `目录不可读：${basename(directory)}（${String(error?.message ?? '')}）` })
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
    const target = join(directory, entry.name)
    if (entry.isDirectory()) { collectDirectory(target, into, depth + 1, warnings); continue }
    if (MATERIAL_JOB_EXTENSIONS.includes(extname(entry.name).toLowerCase())) into.push(target)
  }
}

function collectSubmitItems(paths, manifest, scope) {
  const items = [], seen = new Set()
  for (const rawPath of paths) {
    const target = String(rawPath)
    if (!isAbsolute(target)) err('material_path_invalid', `材料须为本机绝对路径：${basename(target)}`)
    const extension = extname(target).toLowerCase()
    if (!MATERIAL_JOB_EXTENSIONS.includes(extension)) err('material_type_unsupported', `材料类型不支持：${basename(target)}`)
    const info = statSync(target)
    if (!info.isFile()) err('material_path_invalid', `材料不是文件：${basename(target)}`)
    const key = process.platform === 'win32' ? target.toLowerCase() : target
    if (seen.has(key)) continue
    seen.add(key)
    const buffer = info.size > 0 && info.size <= MAX_MATERIAL_BYTES ? readFileSync(target) : Buffer.alloc(0)
    const revision = info.size <= MAX_MATERIAL_BYTES ? revisionKey(buffer) : 'over-limit:' + String(info.size)
    const materialId = manifest.caseRoot ? materialIdFor(manifest, target, revision, info) : pathMaterialId(target)
    items.push({
      materialId, name: basename(target), path: manifest.caseRoot ? normalizedRel(manifest.caseRoot, target) : '',
      ...(scope?.registry ? { storage: 'registry' } : {}), absolutePath: target, extension, size: info.size, revision,
      status: 'queued', attempt: 0, encryption: undefined, route: undefined, pages: [], missing: [], chars: 0,
    })
  }
  return items
}

async function submitJob(ctx, input = {}) {
  if (ctx.closed) err('material_jobs_closed_error', '材料作业服务已关闭', 503)
  const caseId = String(input.caseId ?? '').trim()
  if (!caseId) err('material_case_required', '缺少案件 id')
  const paths = Array.isArray(input.paths) ? input.paths.map(String) : [], scanWarnings = []
  for (const directory of Array.isArray(input.directories) ? input.directories.map(String) : []) {
    if (!isAbsolute(directory) || !existsSync(directory)) err('material_directory_invalid', `材料目录须为存在的本机绝对路径：${basename(directory)}`, 400)
    collectDirectory(directory, paths, 0, scanWarnings)
  }
  if (!paths.length) {
    if (scanWarnings.length) throw Object.assign(new Error(`目录不可读：${basename(scanWarnings[0].path)}（${scanWarnings[0].message}）`), { code: 'material_directory_unreadable', status: 400, warnings: scanWarnings })
    err('material_paths_required', '请先选择本机材料文件或明确材料目录')
  }
  const configVersion = String(input.configVersion ?? 'local-default'), scope = input.directoryScope
  const manifest = scope ? { caseId, caseRoot: scope.root, materials: {} } : loadManifest(ctx, caseId)
  const items = collectSubmitItems(paths, manifest, scope)
  if (!scope && manifest.caseRoot) saveManifest(ctx, caseId, manifest)
  const signature = (scope?.registry ? 'registry:' : '') + items.map(i => `${i.materialId}:${i.revision}`).sort().join('|') + ':' + configVersion
  const existing = ctx.listJobs(caseId).find(j => ACTIVE_JOB_STATES.has(j.status) && j.signature === signature)
  if (existing) return { job: jobDto(existing), reused: true }
  if (ctx.active.size > 0 && ctx.queue.length >= MAX_WAITERS) {
    throw Object.assign(new Error(`解析执行槽已占用且等待作业已达 ${MAX_WAITERS} 个，请稍后再提交`), { code: 'material_jobs_busy', status: 409, waiters: ctx.queue.length })
  }
  const id = randomBytes(6).toString('hex')
  const job = {
    id, caseId, signature, configVersion, attempt: 0, createdAt: nowIso(), updatedAt: nowIso(),
    status: 'queued', stages: { scan: 'pending', parse: 'pending', recognize: 'pending', publish: 'pending' },
    counts: {}, limits: { perItemBudgetMs: configVersion === 'ppstructure-v3.6.0' ? 600000 : ctx.itemTimeoutMs, platform: process.platform, scope: 'process/stdio/heap（Windows 无 prlimit 等价，不声明内存上限）' },
    message: '排队等待执行', items: items.map(item => ({ ...item, jobId: id })), warnings: scanWarnings,
  }
  classifyMaterial(job)
  ensureDirSync(join(ctx.jobsDir, id))
  ctx.write(job); ctx.enqueue(job)
  return { job: jobDto(job) }
}

function classifyJob(ctx, input = {}) {
  const id = String(input.id ?? input.jobId ?? '').trim()
  if (!id) err('material_job_id_invalid', '作业编号无效')
  const job = ctx.read(id)
  if (input.overrides && typeof input.overrides === 'object') job.classificationOverrides = { ...(job.classificationOverrides ?? {}), ...input.overrides }
  if (input.materialId && (input.stage !== undefined || input.category !== undefined)) {
    const key = String(input.materialId)
    job.classificationOverrides = {
      ...(job.classificationOverrides ?? {}),
      [key]: { ...(job.classificationOverrides?.[key] ?? {}), ...(input.stage !== undefined ? { stage: String(input.stage) } : {}), ...(input.category !== undefined ? { category: String(input.category) } : {}) },
    }
  }
  classifyMaterial(job); job.updatedAt = nowIso(); ctx.write(job)
  return { job: jobDto(job) }
}

async function retryJob(ctx, input = {}) {
  if (ctx.closed) err('material_jobs_closed_error', '材料作业服务已关闭', 503)
  const job = ctx.read(input.id)
  if (ACTIVE_JOB_STATES.has(job.status)) return { job: jobDto(job), reused: true }
  const onlyMaterial = input.materialId ? String(input.materialId) : ''
  let targets = 0
  for (const item of job.items) {
    const rerun = onlyMaterial ? item.materialId === onlyMaterial
      : ['failed', 'interrupted', 'cancelled', 'partial'].includes(item.status) || item.route?.mode === 'route_error'
    if (!rerun) continue
    Object.assign(item, { status: 'queued', cached: false, error: undefined })
    targets += 1
  }
  if (!targets) return { job: jobDto(job), reused: true }
  job.message = undefined; job.updatedAt = nowIso()
  ctx.write(job); ctx.enqueue(job)
  return { job: jobDto(job) }
}

async function repairJob(ctx, input = {}) {
  const job = ctx.read(input.id)
  if (ACTIVE_JOB_STATES.has(job.status)) return { job: jobDto(job), reused: true }
  const nextGen = input.configVersion ? String(input.configVersion) : job.configVersion
  if (nextGen !== job.configVersion) {
    job.configVersion = nextGen; job.stages.publish = 'pending'
    job.limits.perItemBudgetMs = nextGen === 'ppstructure-v3.6.0' ? 600000 : ctx.itemTimeoutMs
    for (const item of job.items) item.cacheKey = ''
  }
  for (const item of job.items) {
    if (item.status === 'done' && item.cacheKey === `${item.materialId}:${item.revision}:${job.configVersion}`) continue
    item.status = 'queued'; item.cached = false
  }
  job.updatedAt = nowIso(); ctx.write(job); ctx.enqueue(job)
  return { job: jobDto(job) }
}

async function cancelJob(ctx, id) {
  const job = ctx.read(id), operation = ctx.active.get(id)
  if (operation) {
    operation.controller.abort(Object.assign(new Error('材料作业已取消'), { code: 'material_job_cancelled', status: 409 }))
    await operation.promise
  } else if (job.status === 'queued') {
    const idx = ctx.queue.indexOf(id)
    if (idx >= 0) ctx.queue.splice(idx, 1)
    const current = ctx.read(id)
    current.status = 'cancelled'; current.message = '排队中已取消；已成功材料保留。'
    for (const item of current.items) if (['queued', 'interrupted'].includes(item.status)) item.status = 'cancelled'
    current.updatedAt = nowIso(); ctx.write(current)
  }
  return { job: jobDto(ctx.read(id)) }
}

function readSourceBytes(target, registered, signal) {
  signal?.throwIfAborted()
  let bytes
  try {
    const info = statSync(target)
    if (!info.isFile() || info.size > MAX_MATERIAL_BYTES) err('material_source_unavailable', '材料原件不可读', 404)
    bytes = readFileSync(target)
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error
    err('material_source_unavailable', '材料原件无源或不可读', 404)
  }
  if (bytes.length > MAX_MATERIAL_BYTES || revisionKey(bytes) !== registered.revision) err('material_source_unavailable', '材料原件已经换版', 409)
  signal?.throwIfAborted()
  return bytes
}

function readSourcePage(ctx, { caseId, document, revision, page, layoutJob, citationAction, archiveId }, resolvePath, signal, financeItem) {
  if (typeof document !== 'string' || !document || typeof revision !== 'string' || !revision || !Number.isSafeInteger(page) || page < 1) err('material_source_invalid', '需明确材料、版本与页号', 422)
  const manifest = loadManifest(ctx, caseId)
  const registered = Object.hasOwn(manifest.materials, document) && manifest.materials[document]
  const historical = citationAction === 'resolve' || citationAction === 'forget'
  if ((historical && !/^[0-9a-f]{32}$/.test(archiveId)) || (citationAction && layoutJob)) err('citation_invalid', '无效引用', 400)
  if (!registered || (!historical && registered.revision !== revision)) err('material_source_unavailable', '材料原件无源或已换版', 404)
  const item = ctx.listJobs(caseId).filter(j => j.stages.publish === 'completed' && (!layoutJob || j.id === layoutJob))
    .flatMap(j => j.items).find(i => i.materialId === document && i.revision === revision)
  const actualPage = item?.pages.find(row => row.page === page) ?? (page === 1 && item?.documentText ? { ...item.documentText, source: 'document' } : null)
  if (!actualPage && !financeItem) err('material_page_unavailable', '原页未收录', 404)
  if (!manifest.caseRoot) err('material_source_unavailable', '材料原件无登记目录', 404)
  let bytes = readSourceBytes(resolvePath(manifest.caseRoot, registered.path), registered, signal)
  if (citationAction === 'publish' || citationAction === 'check') {
    if (item?.status !== 'done') err('citation_unavailable', '材料未发布', 409)
    return { document, revision, title: item.name, extension: item.extension, ...(citationAction === 'publish' ? { pages: item.pages, documentText: item.documentText } : {}) }
  }
  if (historical || citationAction === 'pin') {
    const id = historical ? archiveId : randomBytes(16).toString('hex')
    const path = manifestPath(ctx, caseId) + '.' + Buffer.from(document).toString('hex') + '.' + id + '.revision'
    if (historical) {
      if (!existsSync(path)) err('citation_deleted', '技术储备原型本已删除', 404)
      bytes = readFileSync(path)
      if (revisionKey(bytes) !== revision) err('citation_unavailable', '技术储备原型本无法核对', 409)
      if (citationAction === 'forget') { unlinkSync(path); return { deleted: true } }
    } else { writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 }); return { archiveId: id, document, revision, page } }
  }
  if (financeItem) {
    const parsed = ctx.readResult(financeItem)
    const text = parsed?.revision === revision ? parsed.text || parsed.pages?.map(p => p.text).join('\n') : ''
    return { name: financeItem.name, bytes, text: text || '', errors: text ? [] : ['ocr_or_text_unavailable'] }
  }
  if (layoutJob) {
    if (!actualPage.layout) err('layout_page_unavailable', '此页无已完成版面', 404)
    return { document, revision, page, title: item.name, layout: actualPage.layout }
  }
  const isPdf = item.extension === '.pdf' && bytes.subarray(0, 5).toString('ascii') === '%PDF-'
  return { document, revision, page, title: item.name, source: actualPage.source, ...(isPdf ? { pdfBase64: bytes.toString('base64') } : { content: actualPage.text ?? '' }) }
}

function pageState(ctx, caseId, materialIds = []) {
  const job = ctx.listJobs(caseId)[0]
  if (!job) return { caseId, job: null, volumes: [], coverage: { covered: 0, total: 0 } }
  const manifest = loadManifest(ctx, caseId), wanted = new Set((materialIds ?? []).map(String))
  const volumes = (job.items ?? []).filter(item => wanted.size === 0 || wanted.has(item.materialId)).map(item => {
    const pages = item.pages ?? []
    const covered = pages.filter(r => (r.source === 'text-layer' || r.source === 'ocr') && String(r.text ?? '').trim() !== '').map(r => r.page)
    const missing = pages.filter(r => r.source === 'missing').map(r => r.page)
    const currentRevision = manifest.materials[item.materialId]?.revision ?? ''
    return {
      materialId: item.materialId, name: item.name, status: item.status, pageCount: pages.length, covered, missing,
      missingLocate: missing.map(page => `${item.name} 第 ${page} 页`), sourceRevision: item.revision ?? '',
      stale: currentRevision !== '' && currentRevision !== (item.revision ?? ''), currentRevision,
      cards: pages.map(r => ({ page: r.page, source: r.source })),
    }
  })
  return { caseId, job: { id: job.id, status: job.status, generation: job.configVersion }, volumes, coverage: { covered: volumes.reduce((s, v) => s + v.covered.length, 0), total: volumes.reduce((s, v) => s + v.pageCount, 0) } }
}

function recordExternalJob(ctx, { id, kind, caseId = '', status = 'completed', progress = {}, result = null, error = '' } = {}) {
  if (!['inbox-batch', 'inbox-scan'].includes(kind)) err('invalid_external_job_kind', `不支持的外部任务类型: ${kind}`, 400)
  const jobId = String(id || `${kind}-${Date.now()}`), dir = ensureDirSync(join(ctx.jobsDir, jobId)), jobFile = join(dir, 'job.json')
  let createdAt = nowIso()
  if (existsSync(jobFile)) { try { createdAt = JSON.parse(readFileSync(jobFile, 'utf8')).createdAt || createdAt } catch { /* ignore */ } }
  const record = { id: jobId, kind, jobKind: kind, caseId: String(caseId || ''), status: String(status || 'completed'), progress, result, error: String(error || ''), updatedAt: nowIso(), createdAt }
  const tmp = `${jobFile}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8'); renameSync(tmp, jobFile)
  return record
}

function financeMaterial(ctx, { caseId, jobId, materialId, revision }, resolvePath, signal) {
  const job = ctx.listJobs(caseId).find(r => r.id === jobId && r.caseId === caseId && r.stages.publish === 'completed')
  const item = job?.items.find(e => e.materialId === materialId && e.revision === revision)
  if (!item) err('material_source_unavailable', '批次或原件版本不可用', 409)
  return readSourcePage(ctx, { caseId, document: materialId, revision, page: 1 }, resolvePath, signal, { ...item, jobId })
}

function citationFiles(ctx, caseId, caseRoot) {
  const m = loadManifest(ctx, caseId)
  if (!m.caseRoot || resolve(caseRoot) !== resolve(m.caseRoot)) err('citation_root_mismatch', '请刷新当前案卷材料', 409)
  return Object.entries(m.materials).map(([document, r]) => ({ document, revision: r.revision, title: r.name, path: r.path }))
}

function publishedMaterials(ctx, caseId, caseRoot) {
  const m = loadManifest(ctx, caseId), items = new Map()
  if (!m.caseRoot || resolve(caseRoot) !== resolve(m.caseRoot)) return []
  for (const j of ctx.listJobs(caseId)) if (j.stages.publish === 'completed') for (const i of j.items) {
    if (i.status === 'done' && !items.has(i.materialId) && m.materials[i.materialId]?.revision === i.revision && (i.pages.length || i.documentText)) {
      items.set(i.materialId, { document: i.materialId, revision: i.revision, title: i.name })
    }
  }
  return [...items.values()]
}

async function closeService(ctx) {
  ctx.closed = true
  for (const t of ctx.captchaTimers.values()) clearTimeout(t)
  ctx.captchaTimers.clear(); ctx.captchaTasks.clear()
  const ops = [...ctx.active.values()]
  for (const op of ops) op.controller.abort(Object.assign(new Error('材料作业服务已关闭'), { code: 'material_jobs_closed' }))
  await Promise.all(ops.map(op => op.promise))
}

export function createMaterialJobsService({ dataDir, ocrRunner, extractDetailed, sampler, resolveCaseRoot, queueOcr, itemTimeoutMs = 90_000, captchaAutoRecognize = null } = {}) {
  if (typeof extractDetailed !== 'function') err('material_jobs_dependency_missing', '材料解析器（extractDetailed）未接线', 503)
  if (!isAbsolute(dataDir ?? '')) err('material_jobs_storage_unavailable', '作业存储目录尚未配置', 503)
  const root = join(dataDir, 'workspace-data', 'material-jobs')
  const jobsDir = ensureDirSync(join(root, 'jobs')), casesDir = ensureDirSync(join(root, 'cases')), idPattern = /^[a-f0-9]{12}$/
  const resultPath = (jobId, materialId) => join(jobsDir, jobId, 'results', materialId + '.json')
  const ctx = {
    dataDir, jobsDir, casesDir, idPattern, ocrRunner, extractDetailed, sampler, resolveCaseRoot, queueOcr, itemTimeoutMs, captchaAutoRecognize,
    active: new Map(), queue: [], captchaTasks: new Map(), captchaTimers: new Map(), closed: false,
    write: job => writeJsonPretty600(join(jobsDir, job.id, 'job.json'), job),
    read(id) {
      if (!idPattern.test(String(id ?? ''))) err('material_job_id_invalid', '作业编号无效')
      const path = join(jobsDir, id, 'job.json')
      if (!existsSync(path)) err('material_job_not_found', '找不到材料作业', 404)
      return JSON.parse(readFileSync(path, 'utf8'))
    },
    readResult: item => { try { return JSON.parse(readFileSync(resultPath(item.jobId, item.materialId), 'utf8')) } catch { return undefined } },
    saveResult: (job, item, payload) => { ensureDirSync(join(jobsDir, job.id, 'results')); writeJsonPretty600(resultPath(job.id, item.materialId), { ...payload, jobId: job.id, generation: job.configVersion }) },
    startNext() { if (!ctx.closed && ctx.active.size === 0 && ctx.queue.length) runJobInSlot(ctx, ctx.read(ctx.queue.shift())) },
    enqueue(job) { ctx.queue.push(job.id); ctx.startNext() },
    listJobs: caseId => readdirSync(jobsDir).filter(id => idPattern.test(id)).map(id => ctx.read(id)).filter(j => !caseId || j.caseId === caseId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  }
  recoverActiveJobs(ctx)
  return {
    list: caseId => ({ jobs: ctx.listJobs(caseId).map(jobDto) }),
    status: id => ({ job: jobDto(ctx.read(id)) }),
    markStaleByFid: (fid, revision) => markStaleByFid(dataDir, fid, revision),
    submit: input => submitJob(ctx, input),
    classify: input => classifyJob(ctx, input),
    retry: input => retryJob(ctx, input),
    repair: input => repairJob(ctx, input),
    cancel: id => cancelJob(ctx, id),
    async caseCancel(caseId) { let cancelled = 0; for (const j of ctx.listJobs(caseId)) { if (ACTIVE_JOB_STATES.has(j.status)) { await cancelJob(ctx, j.id); cancelled += 1 } } return { cancelled } },
    refresh: (input, authorizedRoot) => refreshCase(ctx, input, authorizedRoot),
    relink: input => relinkCase(ctx, input),
    financeMaterial: (params, resolvePath, signal) => financeMaterial(ctx, params, resolvePath, signal),
    citationFiles: (caseId, caseRoot) => citationFiles(ctx, caseId, caseRoot),
    publishedMaterials: (caseId, caseRoot) => publishedMaterials(ctx, caseId, caseRoot),
    readSourcePage: (params, resolvePath, signal, financeItem) => readSourcePage(ctx, params, resolvePath, signal, financeItem),
    pageState: (caseId, materialIds) => pageState(ctx, caseId, materialIds),
    durationSummary: (kind, limit = 50) => (sampler ? sampler.summarize(String(kind ?? ''), limit) : { avg_ms: null, samples: 0, partial: 'sampler-not-wired' }),
    captcha: createCaptchaChannel(ctx),
    recordExternalJob: input => recordExternalJob(ctx, input),
    close: () => closeService(ctx),
  }
}
