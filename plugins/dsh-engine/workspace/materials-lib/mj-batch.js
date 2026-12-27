import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open as openMaterial } from 'node:fs/promises'
import { freemem } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { evaluateBatch, evaluateImport, evaluateScanFile } from '../admission.js'
import { DOC_WORKER_EXTRACTOR_VERSION, parseDefaults, resolveParserOptions, revisionKey } from '../extract.mjs'
import { extractIntakeDocument, runOcrWorker } from '../intake-document.js'
import { atomicJson as storeMaterial } from '../research-record.js'
import { ensureDirSync, err, nowIso } from './mat-common.js'
import { MAX_MATERIAL_BYTES } from './mj-probes.js'

const UNAVAILABLE = { ready: false, reason: 'preview_pending' }
const UUID_RE = /^[a-f0-9-]{36}$/
const versionChanged = () => err('material_version_changed', '原件已更新，结果待重算', 409)
const itemGeneration = (item, config) => revisionKey(Buffer.from(JSON.stringify([item.version, DOC_WORKER_EXTRACTOR_VERSION, config])))
const visibleItem = ({ localPath, ...value }) => value

async function pdfRunner() {
  const executable = dirname(process.execPath)
  const packaged = basename(executable) === 'node-runtime' ? dirname(executable) : join(executable, 'resources')
  const candidates = [packaged]
  if (basename(executable) !== 'node-runtime' && !existsSync(join(packaged, 'app.asar'))) {
    if (process.env.JUSCITE_OFFICE_PYTHON) candidates.push(resolve(process.env.JUSCITE_OFFICE_PYTHON, '../../..'))
    for (let dir = import.meta.dirname; dir && dir !== dirname(dir); dir = dirname(dir)) candidates.push(join(dir, 'packaging/assets-src'))
  }
  for (const dir of candidates) {
    const file = join(dir, 'skills/legal_document_formatting/scripts/pdf-bridge.mjs')
    if (existsSync(file)) return (await import(pathToFileURL(file).href)).runPdf
  }
  throw Object.assign(new Error('PDF_ENGINE_UNAVAILABLE'), { code: 'PDF_ENGINE_UNAVAILABLE' })
}

function readBatch(ctx, id, owner) {
  if (typeof id !== 'string' || !UUID_RE.test(id) || !existsSync(ctx.manifest(id)) || lstatSync(join(ctx.root, id)).isSymbolicLink()) err('material_not_found', '未找到材料', 404)
  const b = JSON.parse(readFileSync(ctx.manifest(id), 'utf8'))
  if (b.owner !== owner || b.batchId !== id) err('material_not_found', '未找到材料', 404)
  if (ctx.authorize(b.target) !== b.location) err('material_target_changed', '目标已变化', 403)
  return b
}

function computeQuota(ctx, owner, target, location, except) {
  let caseFileCount = 0, occupiedTextChars = 0
  for (const id of readdirSync(ctx.root)) {
    if (!UUID_RE.test(id) || !existsSync(ctx.manifest(id)) || lstatSync(join(ctx.root, id)).isSymbolicLink()) continue
    const saved = JSON.parse(readFileSync(ctx.manifest(id), 'utf8'))
    if (saved.owner !== owner || saved.target !== target || saved.location !== location) continue
    for (const row of saved.items) if (row.itemId !== except) { caseFileCount++; occupiedTextChars += row.characters ?? 0 }
  }
  return { caseFileCount, occupiedTextChars, freeMemBytes: freemem() }
}

async function verifyOriginal(ctx, b, item, signal) {
  try {
    const targets = [ctx.original(b, item), ...(item.localPath ? [ctx.localSource({ ...item, target: b.target, totalSize: item.size }, item.localPath)] : [])]
    for (const path of targets) {
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.size !== item.size) versionChanged()
      const hash = createHash('sha256')
      for await (const bytes of createReadStream(path, { signal })) hash.update(bytes)
      if (hash.digest('hex') !== item.version) versionChanged()
    }
  } catch (error) {
    signal?.throwIfAborted()
    ctx.put(b, item, { error: 'material_version_changed', readiness: 'unavailable', status: 'failed', previousGeneration: item.generation })
    versionChanged()
  }
}

function enqueueBatchItem(ctx, b, item, config) {
  if (ctx.jobs.get(item.itemId)?.controller) err('material_busy', '该件正在解析', 409)
  const controller = new AbortController(), { signal } = controller, next = itemGeneration(item, config)
  ctx.put(b, item, {
    status: 'pending', error: null, readiness: 'outstanding', generation: next, config,
    ...(item.generation && item.generation !== next ? { previousGeneration: item.generation, previousReadiness: 'unavailable' } : {}),
  })
  const task = Promise.resolve().then(async () => {
    try {
      signal.throwIfAborted()
      if (item.size > MAX_MATERIAL_BYTES) err('intake_document_too_large', '解析超过20MiB请先拆分')
      const admission = evaluateImport({ ...item, name: item.fileName }, { freeMemBytes: freemem() })
      if (!admission.parse) err(admission.code, admission.notice)
      const bytes = readFileSync(ctx.original(b, item))
      if (!config.available) err('intake_format_unavailable', '解析器不可用')
      const value = await extractIntakeDocument({ name: item.fileName }, { signal, original: bytes, config, renderScale: admission.scale })
      signal.throwIfAborted()
      await verifyOriginal(ctx, b, item, signal)
      const text = value.sourceText
      if (!text?.trim()) err('intake_document_empty', '未抽出文字')
      const { quality, coverage, needs_ocr, truncated } = value.document
      const reading = evaluateScanFile({ name: item.fileName, size: item.size, chars: text.length, quality, needs_ocr, truncated }, computeQuota(ctx, b.owner, b.target, b.location, item.itemId))
      storeMaterial(join(ctx.root, b.batchId, item.itemId + '.parsed.json'), { generation: next, text, quality, coverage, reading })
      return ctx.put(b, item, { status: 'parsed', phase: 'parsed', readiness: 'outstanding', textReady: true, vectorReady: false, quality, coverage, reading, preview: value.preview || UNAVAILABLE, characters: text.length, truncated: truncated === true })
    } catch (error) {
      if (error.code === 'material_version_changed') throw error
      return ctx.put(b, item, {
        status: signal.aborted ? 'cancelled' : 'saved', phase: 'saved', textReady: false, preview: UNAVAILABLE,
        readiness: signal.aborted ? 'unavailable' : 'failed',
        error: signal.aborted ? 'intake_cancelled' : /^(?:(?:intake|material|pdf)_[a-z0-9_]+|no_readable_text)$/.test(error.code) ? error.code : 'intake_parse_failed',
        quality: error.quality, coverage: error.coverage, reading: { status: 'not_read', indexAllowed: false },
      })
    } finally { ctx.jobs.delete(item.itemId) }
  })
  ctx.jobs.set(item.itemId, { controller, task })
  return task
}

function saveBatchItem(ctx, meta, temp, version, source) {
  const b = readBatch(ctx, meta.batchId, meta.owner)
  const existing = b.items.find(row => row.itemId === meta.uploadId)
  if (existing) { if (existing.version !== version) versionChanged(); return existing }
  const admission = evaluateImport({ name: meta.fileName, size: statSync(temp).size, archiveOnly: meta.archiveOnly }, computeQuota(ctx, b.owner, b.target, b.location))
  if (admission.kind === 'confirm-archive' || admission.code === 'material_case_limit') err(admission.code, admission.notice)
  const item = {
    admission, itemId: meta.uploadId, materialId: meta.uploadId, fileName: meta.fileName, size: meta.totalSize, mtime: meta.mtime,
    version, sourceRevision: version, status: 'saved', originalSaved: true, phase: 'saved', preview: UNAVAILABLE, readiness: 'outstanding',
    ...(source ? { localPath: source } : {}),
  }
  if (!admission.parse) Object.assign(item, { error: admission.code, readiness: 'deferred', textReady: false, reading: { status: 'not_read', indexAllowed: false }, vectorReady: false })
  renameSync(temp, ctx.original(b, item))
  b.items.push(item)
  ctx.saveBatch(b)
  if (admission.parse) {
    enqueueBatchItem(ctx, b, item, ctx.configFor(item)).catch(error => {
      if (error.code !== 'material_version_changed') ctx.jobs.set(item.itemId, { error: 'material_storage_failed' })
    })
  }
  return item
}

async function decryptSingleFile(ctx, file, owner, request, input, passwords, verified, signal, row) {
  await ctx.authorizePdf(request)
  const { item, b } = ctx.get({ ...file, itemId: file.materialFid ?? file.itemId }, owner)
  const registry = b.target.startsWith('registry:')
  if (registry) await ctx.authorizeRegistry(b.target, request)
  row.itemId = item.itemId
  if (item.version !== file.sourceRevision) versionChanged()
  if (!/\.pdf$/i.test(item.fileName) || item.size > MAX_MATERIAL_BYTES) err('material_format_invalid', '请选择可处理的 PDF')
  await verifyOriginal(ctx, b, item, signal)
  const run = await pdfRunner()
  if (file.passwords !== undefined && (!Array.isArray(file.passwords) || file.passwords.length > 8)) err('material_request_invalid', '密码列表格式无效')
  const candidates = [...new Set([...(file.passwords ?? []), ...passwords, ...verified])]
  const { info, bytes } = await run('decrypt', [{ name: item.fileName, bytes: readFileSync(ctx.original(b, item)) }], { passwords: candidates, confirmSignature: input.confirmSignature === true }, signal)
  if (!info.sourceEncrypted) { row.status = 'not_encrypted'; return }
  await ctx.authorizePdf(request)
  await verifyOriginal(ctx, b, item, signal)
  if (registry) await ctx.authorizeRegistry(b.target, request)
  const current = readBatch(ctx, b.batchId, owner)
  if (current.target !== b.target || current.items.find(r => r.itemId === item.itemId)?.version !== item.version) versionChanged()
  signal.throwIfAborted()
  const id = randomUUID(), fileName = '解锁-' + id + '.pdf'
  const derived = {
    itemId: id, materialId: id, materialFid: id, fileName, size: bytes.length, mtime: Date.now(), version: info.resultRevision,
    operation: 'pdf-decrypt', sourceRevision: item.version, derivedFrom: item.itemId, pageCount: info.page_count, hasToc: info.has_toc,
    status: 'saved', phase: 'saved', originalSaved: true, readiness: 'outstanding', preview: UNAVAILABLE,
  }
  const folderFile = ctx.original(b, derived), caseFile = b.target === 'intake' || registry ? null : join(current.location, fileName)
  writeFileSync(folderFile, bytes, { flag: 'wx' })
  let created = false
  try {
    if (caseFile) { writeFileSync(caseFile, bytes, { flag: 'wx' }); created = true }
    current.items.push(derived); ctx.saveBatch(current)
  } catch (error) {
    if (created) rmSync(caseFile, { force: true })
    rmSync(folderFile, { force: true })
    throw error
  }
  if (verified.length < 8 && info.passwordIndex >= 0 && !verified.includes(candidates[info.passwordIndex])) verified.push(candidates[info.passwordIndex])
  Object.assign(row, { status: 'unlocked', derivedFrom: item.itemId, sourceRevision: item.version, fid: id, version: derived.version, signatureStatus: info.signatureStatus, sourceEncrypted: true, resultEncrypted: false, page_count: info.page_count, has_toc: info.has_toc, pendingOcr: true })
  if (caseFile) {
    const job = await ctx.queuePdf(request, b.target, fileName)
    row.ocrId = job.id; ctx.put(b, derived, { ocrId: job.id })
  } else {
    enqueueBatchItem(ctx, b, derived, ctx.configFor(derived)).catch(e => { if (e.code !== 'material_version_changed') ctx.jobs.set(id, { error: 'material_storage_failed' }) })
  }
}

async function decryptBatch(ctx, input, owner, request) {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(input.requestId || '')) err('material_request_invalid', '请提供请求编号')
  const key = owner + ':' + input.requestId
  if (input.action === 'cancel') {
    const entry = ctx.unlocking.get(key)
    if (!entry) err('material_not_running', '没有正在解密的批次', 409)
    entry.controller.abort()
    return entry.task
  }
  if (ctx.unlocking.has(key) || ctx.unlocking.size >= 3) err('material_busy', '已有解密作业', 409)
  const { files, passwords = [] } = input
  if (!Array.isArray(files) || !files.length || files.length > 100 || !Array.isArray(passwords) ||
      passwords.length > 16 || passwords.some(p => typeof p !== 'string' || p.length > 512)) err('material_request_invalid', '请核对批次与密码输入')
  const controller = new AbortController(), signal = AbortSignal.any([request.signal, controller.signal])
  const task = (async () => {
    const results = [], verified = []
    for (const file of files) {
      if (signal.aborted) break
      const row = { itemId: file?.itemId }; results.push(row)
      try { await decryptSingleFile(ctx, file, owner, request, input, passwords, verified, signal, row) } catch (error) {
        if (signal.aborted) { row.status ??= 'cancelled'; break }
        row.error = /^(?:PDF_[A-Z_]+|PASSWORD_REQUIRED|material_[a-z_]+|ocr_[a-z_]+)$/.test(error.code) ? error.code : 'PDF_DECRYPT_FAILED'
        row.status ??= row.error === 'PASSWORD_REQUIRED' ? 'locked' : 'failed'
      }
    }
    return {
      status: signal.aborted ? 'cancelled' : 'completed', results,
      locked: results.filter(r => r.status === 'locked').length,
      unlocked: results.filter(r => r.status === 'unlocked').length,
      failed: results.filter(r => r.status === 'failed').length,
      pendingOcr: results.filter(r => r.pendingOcr).length,
    }
  })()
  ctx.unlocking.set(key, { controller, task })
  try { return await task } finally { ctx.unlocking.delete(key) }
}

async function runWatermarkTask(ctx, b, item, input, owner, signature, signal) {
  const { itemId, version: sourceRevision } = item, { action, page = 1, selection } = input
  await verifyOriginal(ctx, b, item, signal)
  const folder = join(ctx.root, b.batchId), id = randomUUID(), destination = join(folder, id + '.tmp'), derivedPath = id + '.pdf'
  let published = false
  try {
    const result = await runOcrWorker({ mode: 'watermark', source: ctx.original(b, item), sourceRevision, destination, action, page, selection }, { signal })
    signal.throwIfAborted(); await verifyOriginal(ctx, b, item, signal); signal.throwIfAborted()
    const current = ctx.get(input, owner).item
    if (current.version !== sourceRevision) versionChanged()
    if (action === 'probe' || !result.processed.length) return result
    if (action === 'preview') { ctx.previews.set(itemId, { id, key: signature() }); return { ...result, previewId: id } }
    const { processed, kept, unsupported, status } = result
    const audit = { id, sourceRevision, page, processed, kept, unsupported, status, derivedPath, derivedRevision: revisionKey(readFileSync(destination)), lineage: 'unavailable', createdAt: nowIso() }
    renameSync(destination, join(folder, derivedPath)); published = true
    ctx.put(b, current, { watermarks: [...current.watermarks ?? [], audit] })
    return { audit }
  } catch (error) {
    if (published) rmSync(join(folder, derivedPath), { force: true })
    if (signal.aborted) err('material_cancelled', '已取消净化', 409)
    throw error
  } finally { rmSync(destination, { force: true }) }
}

async function watermarkBatchItem(ctx, input, owner) {
  const { b, item } = ctx.get(input, owner), { itemId, version: sourceRevision } = item, { action, page = 1, selection } = input
  if (input.sourceRevision !== sourceRevision) versionChanged()
  if (action === 'cancel') { ctx.pendingMarks.get(itemId)?.controller.abort(); ctx.previews.delete(itemId); return { cancelled: true } }
  if (ctx.pendingMarks.has(itemId)) err('material_busy', '正在核对原件', 409)
  if (!['probe', 'preview', 'strip'].includes(action) || extname(item.fileName).toLowerCase() !== '.pdf') err('material_format_invalid', '请选择 PDF 材料')
  if (item.size > MAX_MATERIAL_BYTES) err('material_too_large', '请先拆分超过 20 MiB 的文档')
  if (action !== 'probe' && (!Array.isArray(selection) || !selection.length || selection.some(row => typeof row?.id !== 'string' || !row.id.startsWith(page + ':')))) err('material_selection_invalid', '请仅选择预览页的对象')
  const signature = () => revisionKey(Buffer.from(JSON.stringify([sourceRevision, page, selection])))
  if (action === 'strip') {
    const prior = ctx.previews.get(itemId)
    if (!prior || input.previewId !== prior.id || prior.key !== signature() || input.confirm !== true) err('material_preview_required', '请重新预览确认', 409)
  }
  ctx.previews.delete(itemId)
  const controller = new AbortController(), task = runWatermarkTask(ctx, b, item, input, owner, signature, controller.signal)
  ctx.pendingMarks.set(itemId, { controller, task })
  try { return await task } finally { ctx.pendingMarks.delete(itemId) }
}

async function downloadBatchItem(ctx, input, owner) {
  const { b, item } = ctx.get(input, owner)
  if (input.generation && input.generation !== item.generation) versionChanged()
  if (input.text) {
    await verifyOriginal(ctx, b, item)
    if (item.generation !== itemGeneration(item, ctx.configFor(item))) versionChanged()
    if (!item.textReady || item.readiness === 'unavailable') err('material_unavailable', '解析未就绪', 409)
    const parsed = JSON.parse(readFileSync(join(ctx.root, b.batchId, item.itemId + '.parsed.json'), 'utf8'))
    if (parsed.generation !== item.generation) versionChanged()
    return { text: parsed.text }
  }
  const offset = input.offset ?? 0
  let path = ctx.original(b, item), size = item.size
  if (input.derivedId !== undefined) {
    const entry = item.watermarks?.find(r => r.id === input.derivedId)
    if (!entry || entry.sourceRevision !== item.version) versionChanged()
    await verifyOriginal(ctx, b, item)
    path = join(ctx.root, b.batchId, entry.derivedPath)
    if (!existsSync(path) || !lstatSync(path).isFile()) versionChanged()
    size = statSync(path).size
    if (revisionKey(readFileSync(path)) !== entry.derivedRevision) versionChanged()
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size) err('material_offset_invalid', '起始位置错误')
  if (!lstatSync(path).isFile()) versionChanged()
  const file = await openMaterial(path, 'r')
  try {
    const bytes = Buffer.alloc(Math.min(size - offset, 1048576))
    const count = (await file.read(bytes, 0, bytes.length, offset)).bytesRead
    if (count !== bytes.length) versionChanged()
    return { dataBase64: bytes.toString('base64'), nextOffset: offset + count === size ? null : offset + count }
  } finally { await file.close() }
}

function conversionSources(ctx, target, owner, fids) {
  const wanted = new Set(fids), found = new Map()
  for (const batchId of readdirSync(ctx.root)) {
    if (!UUID_RE.test(batchId) || lstatSync(join(ctx.root, batchId)).isSymbolicLink() || !lstatSync(ctx.manifest(batchId), { throwIfNoEntry: false })?.isFile()) continue
    const b = JSON.parse(readFileSync(ctx.manifest(batchId), 'utf8'))
    if (b.owner !== owner || b.target !== target || b.batchId !== batchId) continue
    for (const item of b.items) if (wanted.has(item.itemId) && item.originalSaved) {
      if (found.has(item.itemId)) err('material_ambiguous', '材料编号不唯一', 409)
      found.set(item.itemId, { batchId, fid: item.itemId, name: item.fileName, sourceRevision: item.version, size: item.size })
    }
  }
  return fids.map(fid => found.get(fid) ?? err('material_not_found', '当前案卷未登记该材料', 404))
}

async function conversionFile(ctx, target, owner, row, signal) {
  const { b, item } = ctx.get({ batchId: row.batchId, itemId: row.fid }, owner)
  if (b.target !== target || !item.originalSaved || item.version !== row.sourceRevision || item.fileName !== row.name) versionChanged()
  if (item.size > 52428800) err('material_size_limit', '请改选不超过 50 MiB 的单件', 413)
  await verifyOriginal(ctx, b, item, signal)
  return ctx.original(b, item)
}

async function retryBatchItem(ctx, input, owner) {
  const { b, item } = ctx.get(input, owner)
  if (ctx.jobs.get(item.itemId)?.controller) err('material_busy', '该件正在解析', 409)
  if (item.version !== input.version || item.size !== input.size || item.mtime !== input.mtime) versionChanged()
  await verifyOriginal(ctx, b, item)
  const config = ctx.configFor(item)
  if (item.textReady && item.generation === itemGeneration(item, config)) return visibleItem(item)
  return visibleItem(await enqueueBatchItem(ctx, b, item, config))
}

async function cancelBatchItem(ctx, input, owner) {
  const { item } = ctx.get(input, owner), active = ctx.jobs.get(item.itemId)
  if (!active?.controller) err('material_not_running', '没有进行中的解析', 409)
  active.controller.abort()
  return visibleItem(await active.task)
}

function listBatchItems(ctx, input, owner) {
  return readBatch(ctx, input.batchId, owner).items.map(item => {
    if (item.generation && item.generation !== itemGeneration(item, ctx.configFor(item)) && !ctx.jobs.has(item.itemId)) return visibleItem({ ...item, previousGeneration: item.generation, readiness: 'unavailable', textReady: false, error: 'material_config_changed' })
    if (ctx.jobs.get(item.itemId)?.error) return visibleItem({ ...item, status: 'saved', readiness: 'failed', error: 'material_storage_failed' })
    if (item.status === 'pending' && !ctx.jobs.has(item.itemId)) return visibleItem({ ...item, status: 'saved', readiness: 'failed', error: 'intake_interrupted' })
    return visibleItem(item)
  })
}

async function closeBatchJobs(ctx) {
  ctx.previews.clear()
  const running = [...ctx.jobs.values(), ...ctx.pendingMarks.values(), ...ctx.unlocking.values()]
  for (const entry of running) entry.controller?.abort()
  await Promise.allSettled(running.map(entry => entry.task))
}

export function createMaterialJobs({ dataDir, authorize, localSource, settings = () => parseDefaults, authorizePdf, authorizeRegistry, queuePdf }) {
  const root = ensureDirSync(join(dataDir, 'material-jobs'))
  const manifest = id => join(root, id, 'manifest.json')
  const ctx = {
    root, authorize, localSource, authorizePdf, authorizeRegistry, queuePdf, manifest,
    configFor: item => ({ ...resolveParserOptions(item.fileName, settings()), model: 'none' }),
    saveBatch: b => storeMaterial(manifest(b.batchId), b),
    original: (b, item) => join(root, b.batchId, item.itemId + '.bin'),
    jobs: new Map(), unlocking: new Map(), pendingMarks: new Map(), previews: new Map(),
    get(input, owner) {
      const b = readBatch(ctx, input.batchId, owner), item = b.items.find(row => row.itemId === input.itemId)
      if (!item) err('material_not_found', '未找到该件', 404)
      return { b, item }
    },
    put(b, item, patch) {
      const current = readBatch(ctx, b.batchId, b.owner), row = current.items.find(r => r.itemId === item.itemId)
      Object.assign(row, patch); ctx.saveBatch(current); return row
    },
  }
  return {
    conversionSources: (target, owner, fids) => conversionSources(ctx, target, owner, fids),
    conversionFile: (target, owner, row, signal) => conversionFile(ctx, target, owner, row, signal),
    uploadTarget: (id, owner) => readBatch(ctx, id, owner).target,
    preview: (files, owner, target, location) => evaluateBatch(files, computeQuota(ctx, owner, target, location)),
    batch(id, owner, target, location) {
      if (id !== undefined) { if (readBatch(ctx, id, owner).target !== target) err('upload_target_changed', '不能切换材料目标', 403); return id }
      const batchId = randomUUID(); mkdirSync(join(root, batchId)); ctx.saveBatch({ batchId, owner, target, location, items: [] }); return batchId
    },
    save: (meta, temp, version, source) => saveBatchItem(ctx, meta, temp, version, source),
    retryMaterialItem: (input, owner) => retryBatchItem(ctx, input, owner),
    cancel: (input, owner) => cancelBatchItem(ctx, input, owner),
    download: (input, owner) => downloadBatchItem(ctx, input, owner),
    watermark: (input, owner) => watermarkBatchItem(ctx, input, owner),
    decrypt: (input, owner, request) => decryptBatch(ctx, input, owner, request),
    list: (input, owner) => listBatchItems(ctx, input, owner),
    close: () => closeBatchJobs(ctx),
  }
}
