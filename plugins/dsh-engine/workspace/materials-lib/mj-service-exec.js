import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { freemem } from 'node:os'
import { join } from 'node:path'
import { evaluateImport, evaluateScanFile } from '../admission.js'
import { revisionKey } from '../extract.mjs'
import { assessExtractionQuality } from '../upstream/quote-locator/extraction-quality.js'
import { IMAGE_EXTENSION_SET, ensureDirSync, err, nowIso } from './mat-common.js'
import {
  ACTIVE_JOB_STATES, MAX_MATERIAL_BYTES, RERUN_ITEM_STATES, classifyForParse, generationSlug,
  ocrIndexPriorityForParse, probeEncryption, refineRouteByCoverage, rejectCode,
  rejectMessage, writeJsonPretty600,
} from './mj-probes.js'

export const itemDto = (item) => ({
  materialId: item.materialId, name: item.name, path: item.path, storage: item.storage, extension: item.extension,
  revision: item.revision ?? '', size: item.size ?? 0, status: item.status,
  quality: item.quality, reading: item.reading, admission: item.admission,
  route: item.route, encryption: item.encryption, cached: item.cached === true,
  view: item.view ?? 'accepted', extractorVersion: item.extractorVersion ?? '',
  pages: (item.pages ?? []).map(row => ({
    page: row.page, source: row.source,
    ...(row.layout ? { layoutAvailable: true } : {}), ...(row.error ? { error: row.error } : {}),
  })),
  missing: item.missing ?? [], chars: item.chars ?? 0,
  durationMs: item.durationMs ?? null, error: item.error, attempt: item.attempt ?? 0,
  ...(item.digest !== undefined ? { digest: item.digest } : {}),
})

export const jobDto = (job) => ({
  id: job.id, caseId: job.caseId, status: job.status, attempt: job.attempt, generation: job.configVersion,
  createdAt: job.createdAt, updatedAt: job.updatedAt, message: job.message, error: job.error,
  stages: job.stages, counts: job.counts, limits: job.limits, items: (job.items ?? []).map(itemDto),
  ...(job.classificationSuggestion ? { classificationSuggestion: job.classificationSuggestion } : {}),
  warnings: job.warnings ?? [],
})

export function countItems(job) {
  const counts = { materials: job.items.length, done: 0, partial: 0, rejected: 0, failed: 0, cancelled: 0, cached: 0 }
  for (const item of job.items) {
    if (counts[item.status] !== undefined) counts[item.status] += 1
    if (item.cached) counts.cached += 1
  }
  return counts
}

export function recoverActiveJobs(ctx) {
  for (const entry of readdirSync(ctx.jobsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ctx.idPattern.test(entry.name)) continue
    const path = join(ctx.jobsDir, entry.name, 'job.json')
    if (!existsSync(path)) continue
    const job = JSON.parse(readFileSync(path, 'utf8'))
    if (!ACTIVE_JOB_STATES.has(job.status)) continue
    job.status = 'interrupted'
    job.message = '上次进程已中断；已完成材料与阶段保留，可重试'
    for (const item of job.items ?? []) if (item.status === 'parsing' || item.status === 'recognizing') item.status = 'interrupted'
    job.updatedAt = nowIso()
    ctx.write(job)
  }
}

async function withItemBudget(signal, fn, budget) {
  const controller = new AbortController()
  const propagate = () => controller.abort(signal.reason)
  if (signal.aborted) propagate()
  signal.addEventListener('abort', propagate, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(Object.assign(new Error(`材料解析超时（每件预算 ${Math.round(budget / 1000)} 秒），子进程已终止`), { code: 'material_item_timeout', status: 504 }))
  }, budget)
  try { return await fn(controller.signal, () => timedOut) }
  finally { clearTimeout(timer); signal.removeEventListener('abort', propagate) }
}

function seedCachedPages(item, freshStored) {
  for (const row of freshStored?.pages ?? []) {
    if (row.source === 'ocr' && String(row.text ?? '').trim() !== '') {
      const existing = item.pages.find(p => p.page === row.page)
      if (existing) Object.assign(existing, row)
      else item.pages.push(row)
    }
  }
  const seeded = item.pages.filter(row => row.source === 'ocr' && String(row.text ?? '').trim() !== '').map(row => row.page)
  item.cached = Boolean(freshStored) && item.missing.every(page => seeded.includes(page))
  if (item.cached) {
    item.chars = item.pages.reduce((sum, row) => sum + (row.text ?? '').length, 0)
    item.status = 'done'
  }
  return item.cached
}

async function parseTextItem(ctx, job, item, buffer, signal, freshStored, cacheKey) {
  item.status = 'parsing'
  const parseStarted = performance.now()
  if (!freshStored) ctx.sampler?.begin({ id: job.id, attempt: job.attempt }, 'parse:' + item.materialId)
  let detailed
  try {
    detailed = await withItemBudget(signal, s => ctx.extractDetailed(buffer, item.name, { signal: s, view: 'accepted' }), ctx.itemTimeoutMs)
    if (signal.aborted) throw signal.reason
  } catch (error) {
    if (!freshStored) ctx.sampler?.end({ id: job.id, attempt: job.attempt }, 'parse:' + item.materialId, { accepted: false, kind: 'material-parse', format: item.extension, terminalStatus: signal.aborted ? 'cancelled' : 'failed' })
    throw error
  }
  item.pages = (detailed.pages ?? []).map(page => ({ page: page.page, text: page.text, source: 'text-layer', lines: page.lines }))
  if (!item.pages.length && ['.docx', '.txt'].includes(item.extension) && detailed.text) {
    item.documentText = { text: detailed.text, blocks: detailed.contentBlocks ?? [] }
  }
  item.quality = detailed.quality
  item.reading = evaluateScanFile({ ...item, chars: detailed.text?.trim().length, needs_ocr: detailed.needs_ocr, truncated: detailed.truncated, pageCount: detailed.page_count })
  item.extractorVersion = detailed.extractorVersion ?? ''
  item.route = refineRouteByCoverage(item.route, detailed.coverage ?? [])
  if (item.route.mode !== 'await-ocr') {
    item.chars = (detailed.text ?? '').trim().length
    item.durationMs = Math.round(performance.now() - parseStarted)
    item.status = 'done'
    item.emptyAccepted = item.chars === 0
    item.cached = Boolean(freshStored)
    if (!freshStored) {
      ctx.sampler?.end({ id: job.id, attempt: job.attempt }, 'parse:' + item.materialId, { accepted: item.chars > 0, kind: 'material-parse', format: item.extension, terminalStatus: item.chars > 0 ? 'completed' : 'empty-accepted' })
      ctx.saveResult(job, item, { materialId: item.materialId, revision: item.revision, cacheKey, view: item.view, extractorVersion: item.extractorVersion, pages: item.pages, text: detailed.text ?? '', chars: item.chars, finishedAt: nowIso() })
    }
    return true
  }
  item.missing = item.route.pages
  return seedCachedPages(item, freshStored)
}

function applyOcrResults(item, missing, recognized, started) {
  const byPage = new Map((Array.isArray(recognized) ? recognized : []).map(row => [Number(row.page), row]))
  let acceptedText = 0
  for (const pageNumber of missing) {
    const row = byPage.get(pageNumber), text = typeof row?.text === 'string' ? row.text : ''
    const existing = (item.pages ?? []).find(p => p.page === pageNumber)
    const updated = { page: pageNumber, text, source: text.trim() ? 'ocr' : 'missing', layout: row?.layout, error: row?.error }
    if (existing) Object.assign(existing, updated)
    else item.pages.push(updated)
    if (text.trim()) acceptedText += 1
  }
  item.missing = (item.pages ?? []).filter(p => p.source === 'missing').map(p => p.page)
  item.chars = (item.pages ?? []).reduce((sum, p) => sum + (p.text ?? '').length, 0)
  item.durationMs = Math.round(performance.now() - started)
  item.status = item.missing.length > 0 ? 'partial' : 'done'
  if (item.missing.length > 0) item.error = { code: 'material_pages_missing', message: '第 ' + item.missing.join('、') + ' 页未识别出内容；已得页保留' }
  return acceptedText
}

async function recognizeItem(ctx, job, item, buffer, signal) {
  const missing = (item.missing ?? []).filter(page => !(item.pages ?? []).some(row => row.page === page && row.source === 'ocr' && String(row.text ?? '').trim() !== ''))
  item.missing = missing
  if (item.route?.mode !== 'await-ocr' || missing.length === 0) {
    if (item.route?.mode === 'await-ocr') item.status = (item.pages ?? []).some(row => row.source === 'missing') ? 'partial' : 'done'
    else if (['parsing', 'recognizing', 'queued'].includes(item.status)) item.status = 'done'
    return
  }
  item.status = 'recognizing'
  const recognize = ctx.ocrRunner?.(buffer, { signal, extension: item.extension, layout: job.configVersion === 'ppstructure-v3.6.0' })
  if (typeof recognize !== 'function') {
    item.status = 'partial'
    item.error = { code: 'material_ocr_unavailable', message: '本机 OCR 通道未接线；缺页如实保留，可接线后重试' }
    return
  }
  const started = performance.now()
  if (!item.cached) ctx.sampler?.begin({ id: job.id, attempt: job.attempt }, 'recognize:' + item.materialId)
  let recognized
  try {
    const run = itemSignal => recognize(missing, itemSignal)
    recognized = await withItemBudget(signal, itemSignal => ctx.queueOcr
      ? ctx.queueOcr({ caseId: job.caseId, materialId: item.materialId, revision: item.revision, priority: ocrIndexPriorityForParse(item.route), configVersion: job.configVersion }, itemSignal, run)
      : run(itemSignal), job.limits.perItemBudgetMs)
    if (signal.aborted) throw signal.reason
  } catch (error) {
    if (!item.cached) ctx.sampler?.end({ id: job.id, attempt: job.attempt }, 'recognize:' + item.materialId, { accepted: false, kind: 'material-ocr', format: item.extension, terminalStatus: signal.aborted ? 'cancelled' : 'failed' })
    throw error
  }
  const acceptedText = applyOcrResults(item, missing, recognized, started)
  if (!item.cached) {
    ctx.sampler?.end({ id: job.id, attempt: job.attempt }, 'recognize:' + item.materialId, { accepted: acceptedText > 0, kind: 'material-ocr', format: item.extension, terminalStatus: item.status === 'done' ? 'completed' : 'partial' })
    ctx.saveResult(job, item, { materialId: item.materialId, revision: item.revision, cacheKey: item.cacheKey, view: item.view, extractorVersion: item.extractorVersion, pages: item.pages, text: (item.pages ?? []).map(p => p.text).filter(t => t && t.trim()).join('\n\n'), chars: item.chars, finishedAt: nowIso() })
  }
}

async function parseAndRecognize(ctx, job, item, buffer, signal) {
  item.revision = revisionKey(buffer)
  item.encryption = await probeEncryption(buffer, item.extension)
  item.route = classifyForParse({ extension: item.extension, encryption: item.encryption })
  if (item.route.mode === 'reject') {
    item.status = 'rejected'
    item.error = { code: rejectCode(item.route.reason), message: rejectMessage(item.route) }
    return
  }
  const cacheKey = `${item.materialId}:${item.revision}:${job.configVersion}`
  const stored = ctx.readResult(item)
  const freshStored = stored && stored.cacheKey === cacheKey ? stored : undefined
  Object.assign(item, {
    cacheKey, cached: false, view: 'accepted', extractorVersion: freshStored?.extractorVersion ?? '',
    pages: [], missing: [], chars: 0, error: undefined, attempt: job.attempt,
  })
  if (IMAGE_EXTENSION_SET.has(item.extension)) {
    item.route = { mode: 'await-ocr', reason: 'image', priority: 'parse-waiting', pages: [1] }
    item.missing = [1]
  } else if (await parseTextItem(ctx, job, item, buffer, signal, freshStored, cacheKey)) return
  await recognizeItem(ctx, job, item, buffer, signal)
}

async function runScanStage(ctx, job, signal) {
  job.stages.scan = 'running'
  for (const item of job.items) {
    if (signal.aborted) throw signal.reason
    if (item.status !== 'queued') continue
    item.size = statSync(item.absolutePath).size
    item.admission = evaluateImport(item, { freeMemBytes: freemem() })
    if (item.size > MAX_MATERIAL_BYTES) {
      item.reading = evaluateScanFile(item)
      item.revision = 'over-limit:' + String(item.size)
      item.route = { mode: 'reject', reason: 'size-limit' }
      item.status = 'rejected'
      item.error = { code: rejectCode('size-limit'), message: rejectMessage(item.route) }
      continue
    }
    if (!item.admission.parse) continue
    const buffer = readFileSync(item.absolutePath)
    item.revision = revisionKey(buffer)
    item.encryption = await probeEncryption(buffer, item.extension)
    item.route = classifyForParse({ extension: item.extension, encryption: item.encryption })
    if (item.route.mode === 'reject') {
      item.status = 'rejected'
      item.error = { code: rejectCode(item.route.reason), message: rejectMessage(item.route) }
    }
  }
  job.stages.scan = 'completed'
  ctx.write(job)
}

async function processSingleItem(ctx, job, item, signal, closeAbort) {
  try {
    item.size = statSync(item.absolutePath).size
    item.admission = evaluateImport(item, { freeMemBytes: freemem() })
    if (!item.admission.parse) err(item.admission.code, item.admission.notice)
    const buffer = readFileSync(item.absolutePath)
    if (!item.encryption) {
      item.revision = revisionKey(buffer)
      item.encryption = await probeEncryption(buffer, item.extension)
      item.route = classifyForParse({ extension: item.extension, encryption: item.encryption })
      if (item.route.mode === 'reject') err(rejectCode(item.route.reason), rejectMessage(item.route))
    }
    await parseAndRecognize(ctx, job, item, buffer, signal)
    if (item.route.mode === 'await-ocr') {
      const needs_ocr = item.status !== 'done' || item.missing?.length > 0
      item.quality = assessExtractionQuality(item.pages.map(p => p.text).join('\n\n'), { format: item.extension.slice(1), pages: item.pages.length }, needs_ocr)
      item.reading = evaluateScanFile({ ...item, needs_ocr })
    }
  } catch (error) {
    if (closeAbort() || signal.aborted) throw signal.reason ?? error
    item.status = 'failed'
    if (error?.code === 'material_item_timeout') {
      item.error = { code: error.code, message: error.message }
    } else {
      item.route = { mode: 'route_error', error: String(error?.code ?? 'unknown') }
      item.error = { code: String(error?.code ?? 'material_parse_failed'), message: String(error?.message ?? '材料解析失败') }
    }
  }
  ctx.write(job)
}

function publishJob(ctx, job) {
  job.counts = countItems(job)
  const failedItems = job.items.filter(item => item.status === 'failed').length
  const partialItems = job.items.filter(item => item.status === 'partial').length
  job.status = failedItems > 0 || partialItems > 0 ? 'partial' : 'completed'
  job.message = failedItems > 0 ? '部分材料失败已如实列明；成功材料保留，可重试失败件。'
    : partialItems > 0 ? '部分页未识别出内容已如实列明；已得页保留，可重试缺页。'
      : '材料处理完成；候选须由人对照原件核验。'
  if (job.stages.publish !== 'completed') {
    const publishFile = join(ctx.jobsDir, job.id, `publish-${generationSlug(job.configVersion)}.json`)
    if (!existsSync(publishFile)) {
      writeJsonPretty600(publishFile, {
        jobId: job.id, generation: job.configVersion, publishedAt: nowIso(), counts: job.counts,
        materials: job.items.map(item => ({ materialId: item.materialId, name: item.name, status: item.status, chars: item.chars ?? 0, missing: item.missing ?? [] })),
      })
    }
    job.stages.publish = 'completed'
  }
  ctx.write(job)
}

async function processJob(ctx, job, signal) {
  const closeAbort = () => signal.reason?.code === 'material_jobs_closed'
  try {
    if (job.stages.scan !== 'completed') await runScanStage(ctx, job, signal)
    if (job.stages.parse !== 'completed') {
      job.stages.parse = 'running'
      for (const item of job.items) {
        if (signal.aborted) throw signal.reason
        if (RERUN_ITEM_STATES.has(item.status)) await processSingleItem(ctx, job, item, signal, closeAbort)
      }
      job.stages.parse = 'completed'
      job.stages.recognize = 'completed'
      ctx.write(job)
    }
    if (job.status !== 'cancelled') publishJob(ctx, job)
  } catch (error) {
    if (closeAbort()) throw error
    job.status = 'cancelled'
    job.message = '任务已停止；已成功材料与阶段保留，可重试未完成部分。'
    for (const item of job.items) if (['queued', 'parsing', 'recognizing', 'interrupted'].includes(item.status)) item.status = 'cancelled'
    job.counts = countItems(job)
    ctx.write(job)
  }
}

export function runJobInSlot(ctx, job) {
  const controller = new AbortController(), operation = { controller, promise: null }
  ctx.active.set(job.id, operation)
  job.status = 'running'
  job.attempt += 1
  job.error = undefined
  job.updatedAt = nowIso()
  for (const item of job.items) {
    if (['interrupted', 'cancelled', 'failed'].includes(item.status)) { item.status = 'queued'; item.cached = false }
  }
  if (job.items.some(item => item.status === 'queued')) {
    job.stages.parse = 'pending'
    job.stages.recognize = 'pending'
  }
  ctx.write(job)
  operation.promise = (async () => {
    try { await processJob(ctx, job, controller.signal) }
    catch (error) { if (error?.code !== 'material_jobs_closed') throw error }
    finally { ctx.write(job); ctx.active.delete(job.id); ctx.startNext() }
  })()
}

export { ensureDirSync }
