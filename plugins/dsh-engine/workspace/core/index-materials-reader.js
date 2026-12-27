import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { extractFileDetailed, revisionKey } from '../extract.mjs'
import { officeRuntime, pdfPageRecognizer, recognizeImageDocument, runOcrWorker } from '../intake-document.js'
import { guardedFetch } from '../web-network.mjs'
import { probeEncryption, createMaterialPageRenderer, createVisionTranscriptionService } from '../material-jobs.js'
import { createMaterialIndex } from '../material-index.js'
import { createWorkspaceResources, renderThumbnailWithWorker, clampThumbnailWidth } from '../resources.js'
import { readWorkspacePath, resolveInside } from './ws-paths.js'
import { findDocumentTextCoverage } from './ws-coverage.js'

const p01Error = (code, message, status = 400) => Object.assign(new Error(message), { code, status })
const P01_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

function makeP01Route(json) {
  return handler => async request => {
    try { return await handler(request) } catch (error) {
      if (error?.workspaceStatus && !error.status) error.status = error.workspaceStatus
      let status = Number(error?.status) || 400
      if (error?.code === 'render_page_unavailable' && status === 422) status = 503
      if (status === 400) status = 422
      return json({
        ok: false, code: error?.code || 'material_request_failed', error: error instanceof Error ? error.message : String(error),
        ...(error?.revision ? { revision: error.revision } : {}), ...(error?.page_count ? { page_count: error.page_count } : {}),
        ...(error?.previewable === false ? { previewable: false } : {}), ...(error?.needsPassword ? { needsPassword: true } : {}),
      }, status)
    }
  }
}

function resolveP01FitzSite() {
  const candidates = [process.env.JUSCITE_PY311_SITE, process.env.JUSCITE_FITZ_SITE].filter(Boolean)
  const roots = [P01_ROOT, ...(process.env.JUSCITE_BUILD_REPO ? [resolve(process.env.JUSCITE_BUILD_REPO)] : [])]
  for (const root of roots) {
    candidates.push(
      resolve(root, '..', '..', '竞品情报工作区', '流程', '代码精读-20261206', '施工方案-逐条归位', '补读源码', '混合水印现成方案', 'py311-site'),
      join(root, 'packaging', 'out', 'app-dir', 'resources', 'watermark', 'py311-site'),
      join(root, 'packaging', 'assets-src', 'watermark', 'py311-site'),
    )
  }
  return candidates.find(c => existsSync(c) && (existsSync(join(c, 'fitz')) || existsSync(join(c, 'pymupdf')))) ?? null
}

function listP01Batches(dataDir, caseId, batchId) {
  const root = join(dataDir, 'material-jobs'), rows = []
  if (!existsSync(root)) return rows
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name) || (batchId && entry.name !== batchId)) continue
    const manifestPath = join(root, entry.name, 'manifest.json')
    if (!existsSync(manifestPath)) continue
    let batch; try { batch = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch { continue }
    if (batch.batchId !== entry.name || (batch.target !== caseId && batch.target !== 'registry:' + caseId)) continue
    for (const item of batch.items ?? []) {
      let filePath = join(root, entry.name, item.itemId + '.bin')
      if (!existsSync(filePath) && batch.location && item.fileName) { const c = join(batch.location, item.fileName); if (existsSync(c)) filePath = c }
      rows.push({ batch, item, path: filePath })
    }
  }
  return rows
}

function resolveP01Material(dataDir, input = {}) {
  const caseId = input.caseId
  if (typeof caseId !== 'string' || !caseId) throw p01Error('material_case_required', '缺少案件 id', 400)
  const caseInfo = readWorkspacePath(caseId), wanted = input.materialId || input.fid || input.materialFid || input.itemId || input.resourceId
  const revParam = typeof input.revision === 'string' && input.revision ? input.revision : null
  if (input.path || input.relativePath) {
    const rel = input.path || input.relativePath, file = resolveInside(caseInfo.root, rel)
    if (!existsSync(file)) throw p01Error('material_not_found', '找不到案卷材料文件', 404)
    const bytes = readFileSync(file), full = createHash('sha256').update(bytes).digest('hex'), short = revisionKey(bytes), name = basename(file)
    if (revParam && revParam !== full && revParam !== short) throw p01Error('material_revision_stale', '材料版本已变化，请重新选择', 409)
    return { caseId, materialId: wanted || ('path:' + rel.replaceAll('\\', '/')), revision: full, fullSha256: full, revision16: short, path: file, bytes, name, extension: extname(name).toLowerCase(), item: null, batch: null }
  }
  if (!wanted) throw p01Error('material_selection_required', '缺少材料 ID', 400)
  const matches = listP01Batches(dataDir, caseId, input.batchId).filter(({ item }) => item.itemId === wanted || item.materialId === wanted || item.materialFid === wanted)
  if (matches.length > 1 && !input.batchId) throw p01Error('material_ambiguous', '材料编号不唯一，请指定批次', 409)
  if (matches.length) {
    const { batch, item, path } = matches[0]
    if (!existsSync(path)) throw p01Error('material_not_found', '找不到材料原件', 404)
    const bytes = readFileSync(path), full = createHash('sha256').update(bytes).digest('hex'), short = revisionKey(bytes), canonical = typeof item.version === 'string' && item.version ? item.version : full, name = item.fileName || basename(path)
    if (revParam && ![canonical, item.version, full, short].includes(revParam)) throw p01Error('material_revision_stale', '材料版本已变化，请重新选择', 409)
    return { caseId, batchId: batch.batchId, item, batch, path, bytes, name, extension: extname(name).toLowerCase(), materialId: item.itemId, revision: canonical, fullSha256: full, revision16: short }
  }
  const manifestFile = join(dataDir, 'workspace-data', 'material-jobs', 'cases', Buffer.from(caseId, 'utf8').toString('hex') + '.json')
  if (existsSync(manifestFile)) {
    try {
      const m = JSON.parse(readFileSync(manifestFile, 'utf8')), row = m.materials?.[wanted]
      if (row?.path && m.caseRoot) {
        const file = resolveInside(m.caseRoot, row.path)
        if (existsSync(file)) {
          const bytes = readFileSync(file), full = createHash('sha256').update(bytes).digest('hex'), short = revisionKey(bytes), canonical = row.revision || short
          if (revParam && revParam !== canonical && revParam !== short && revParam !== full) throw p01Error('material_revision_stale', '材料版本已变化，请重新选择', 409)
          return { caseId, materialId: wanted, path: file, bytes, name: row.name || basename(file), extension: extname(row.name || file).toLowerCase(), revision: canonical, fullSha256: full, revision16: short, item: null, batch: null }
        }
      }
    } catch (error) { if (error?.code === 'material_revision_stale') throw error }
  }
  throw p01Error('material_not_found', '找不到本案该材料', 404)
}

async function inspectP01Security(dataDir, body = {}) {
  if (typeof body.caseId !== 'string' || !body.caseId) throw p01Error('material_case_required', '缺少案件 id', 400)
  readWorkspacePath(body.caseId)
  const items = []
  for (const { batch, item, path } of listP01Batches(dataDir, body.caseId, body.batchId)) {
    let sourceEncrypted = false, resultEncrypted = false, status = 'ready', reason = null, previewable = true
    if (!existsSync(path)) { status = 'failed'; reason = 'file_missing'; previewable = false }
    else {
      try {
        const probe = await probeEncryption(readFileSync(path), extname(item.fileName || '').toLowerCase())
        if (item.derivedFrom || item.operation === 'pdf-decrypt') {
          sourceEncrypted = true; resultEncrypted = probe.state === 'locked' || probe.state === 'unsupported'
          if (probe.state === 'locked') { status = 'locked'; reason = probe.reason; previewable = false }
          else if (probe.state !== 'none') { status = 'failed'; reason = probe.reason || probe.state; previewable = false }
        } else if (probe.state === 'locked') { sourceEncrypted = true; status = probe.reason === 'owner-only' ? 'needsPassword' : 'locked'; reason = probe.reason; previewable = false }
        else if (probe.state === 'unsupported') { sourceEncrypted = true; status = 'failed'; reason = probe.reason || 'unsupported'; previewable = false }
        else if (probe.state === 'error') { status = 'failed'; reason = probe.reason || 'unreadable'; previewable = false }
        else if (probe.state !== 'none') { sourceEncrypted = true; status = 'needsPassword'; reason = probe.reason || 'unknown'; previewable = false }
      } catch (err) { status = 'failed'; reason = err?.code || 'probe_failed'; previewable = false }
    }
    items.push({ id: item.itemId, materialId: item.itemId, fid: item.itemId, batchId: batch.batchId, name: item.fileName, fileName: item.fileName, revision: item.version || null, sourceRevision: item.sourceRevision || null, derivedFrom: item.derivedFrom || null, operation: item.operation || null, sourceEncrypted, resultEncrypted, status, reason, previewable, locked: status === 'locked' || status === 'needsPassword', needsPassword: status === 'needsPassword', pageCount: item.pageCount ?? item.page_count ?? null })
  }
  const counts = { total: items.length, locked: 0, needsPassword: 0, ready: 0, failed: 0 }
  for (const i of items) counts[i.status] += 1
  return { items, counts }
}

async function handleMaterialUnlock(ctx, { dataDir, batches, json }, request) {
  const body = (await request.json()) ?? {}
  if (typeof body.caseId !== 'string' || !body.caseId) throw p01Error('material_case_required', '缺少案件 id', 400)
  readWorkspacePath(body.caseId)
  const cookie = new Headers(ctx.connection.requestHeaders?.() ?? {}).get('cookie') || request.headers.get('cookie')
  const actor = cookie ? createHash('sha256').update(cookie).digest('hex') : 'local_single_user'
  const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(body.requestId) ? body.requestId : ('unlock-' + randomUUID())
  const single = !Array.isArray(body.files)
  const rawFiles = single ? [{ itemId: body.fid || body.materialId || body.materialFid, sourceRevision: body.sourceRevision ?? body.revision, ...(body.password !== undefined ? { passwords: [body.password] } : {}) }] : body.files
  if (!Array.isArray(rawFiles) || !rawFiles.length) throw p01Error('material_request_invalid', '请核对批次与密码输入', 400)
  const resolvedFiles = [], resolveFailures = []
  for (const file of rawFiles) {
    const want = file?.itemId || file?.materialFid || file?.fid || file?.materialId
    try {
      const m = resolveP01Material(dataDir, { caseId: body.caseId, batchId: file?.batchId ?? body.batchId, materialId: want, revision: file?.sourceRevision ?? file?.revision })
      if (!m.item) throw p01Error('material_not_found', '解锁仅支持已登记批次材料', 404)
      resolvedFiles.push({ ...file, batchId: file?.batchId ?? body.batchId ?? m.batchId, itemId: m.item.itemId, sourceRevision: file?.sourceRevision ?? m.revision })
    } catch (err) { resolveFailures.push({ itemId: want ?? null, status: 'failed', error: err?.code || 'material_not_found' }) }
  }
  const result = resolvedFiles.length ? await batches.decrypt({ requestId, files: resolvedFiles, passwords: Array.isArray(body.passwords) ? body.passwords : [], confirmSignature: body.confirmSignature === true }, actor, request) : { status: 'completed', results: [], locked: 0, unlocked: 0, failed: 0, pendingOcr: 0 }
  if (resolveFailures.length) {
    const rows = [...result.results, ...resolveFailures]
    return json({ ok: true, ...result, results: rows, failed: rows.filter(r => r.status === 'failed' || r.status === 'locked').length || result.failed })
  }
  const safe = { status: result.status, locked: result.locked, unlocked: result.unlocked, failed: result.failed, pendingOcr: result.pendingOcr, results: result.results }
  if (single) safe.derivedFid = result.results?.[0]?.fid ?? null
  return json({ ok: true, ...safe })
}

function respondCachedImage(request, q, { etagVal, mediaType, bytes, extra, headers, json }) {
  const etag = `"${etagVal}"`, ifNoneMatch = request.headers.get('if-none-match')
  const matched = ifNoneMatch === etag || (q.ifNoneMatch && `"${String(q.ifNoneMatch).replace(/^"|"$/g, '')}"` === etag)
  if (q.encoding === 'base64') return matched ? json({ ok: true, notModified: true, status: 304, etag: etagVal, cached: true, ...extra.notMod }) : json({ ok: true, notModified: false, etag: etagVal, mediaType, dataBase64: bytes.toString('base64'), ...extra.full })
  if (matched) return new Response(null, { status: 304, headers: { etag, 'cache-control': 'private, max-age=300' } })
  return new Response(bytes, { status: 200, headers: { 'content-type': mediaType, 'cache-control': 'private, max-age=300', etag, ...headers } })
}

function mountCheckpointAndBlocksRoutes({ dataDir, apiRoute, json, p01Route, workspaceResources, materialIndex }) {
  apiRoute('/materials/checkpoint', ['GET', 'POST'], p01Route(async req => {
    if (req.method === 'GET') { const q = Object.fromEntries(new URL(req.url).searchParams); if (q.caseId) readWorkspacePath(q.caseId); return json({ ok: true, ...workspaceResources.getCheckpoint({ threadId: q.threadId ?? q.thread_id, turnId: q.turnId ?? q.turn_id, materialId: q.materialId ?? q.material_id, revision: q.revision }) }) }
    const b = (await req.json()) ?? {}; if (b.caseId) readWorkspacePath(b.caseId)
    return json({ ok: true, ...workspaceResources.saveCheckpoint({ threadId: b.threadId ?? b.thread_id, turnId: b.turnId ?? b.turn_id, materialId: b.materialId ?? b.material_id, revision: b.revision, pageTo: b.pageTo ?? b.page_to, donePages: b.donePages ?? b.done_pages, cancelled: b.cancelled === true, paused: b.paused === true, state: b.state }), caseId: b.caseId ?? null })
  }))
  apiRoute('/materials/blocks', ['GET', 'POST'], p01Route(async req => {
    if (req.method === 'POST') {
      const b = (await req.json()) ?? {}; if (typeof b.caseId !== 'string' || !b.caseId) throw p01Error('material_case_required', '缺少案件 id', 400); readWorkspacePath(b.caseId)
      let fid = b.materialId || b.fid || b.fileId, revision = b.revision
      if (fid && b.allowUnregistered !== true) { const r = resolveP01Material(dataDir, { caseId: b.caseId, batchId: b.batchId, materialId: fid, revision: b.revision }); fid = r.materialId; revision = r.revision }
      if (typeof fid !== 'string' || !fid) throw p01Error('material_block_invalid', '缺少材料 FID')
      if (typeof revision !== 'string' || !revision) throw p01Error('material_block_invalid', '缺少材料版本 revision')
      return json({ ok: true, ...materialIndex.upsertBlocks({ ...b, caseId: b.caseId, fid, revision }) })
    }
    const q = Object.fromEntries(new URL(req.url).searchParams); if (typeof q.caseId !== 'string' || !q.caseId) throw p01Error('material_case_required', '缺少案件 id', 400); readWorkspacePath(q.caseId)
    if (q.context) return json({ ok: true, mode: 'context', ...materialIndex.getBlockWithContext({ caseId: q.caseId, blockId: q.context, before: q.before, after: q.after, maxChars: q.maxChars, revision: q.revision }) })
    if (q.ids) return json({ ok: true, mode: 'ids', blocks: materialIndex.getBlocksByIds({ caseId: q.caseId, ids: q.ids.split(',').map(i => i.trim()).filter(Boolean), revision: q.revision }), fts: materialIndex.fts })
    if (q.search !== undefined) return json({ ok: true, mode: 'search', results: materialIndex.searchCase({ caseId: q.caseId, query: q.search, fid: q.fid || q.file, revision: q.revision, pageFrom: q.pageFrom, pageTo: q.pageTo, limit: q.limit }), fts: materialIndex.fts, ...(materialIndex.warning ? { warning: materialIndex.warning } : {}) })
    if (q.file || q.fid) return json({ ok: true, mode: 'file', blocks: materialIndex.getBlocksByFile({ caseId: q.caseId, fid: q.file || q.fid, revision: q.revision, pageFrom: q.pageFrom, pageTo: q.pageTo, limit: q.limit, ocrVersion: q.ocrVersion }), fts: materialIndex.fts, ...(materialIndex.warning ? { warning: materialIndex.warning } : {}) })
    throw p01Error('material_block_query_invalid', '请指定 file/ids/context/search 查询参数', 400)
  }))
}

function mountPageThumbAndBlocksRoutes(opts) {
  const { dataDir, apiRoute, json, p01Route, pageRenderer, workspaceResources } = opts
  apiRoute('/materials/pages', ['GET'], p01Route(async request => {
    const q = Object.fromEntries(new URL(request.url).searchParams)
    if (q.password !== undefined) throw p01Error('material_password_query_forbidden', '口令不得放入 URL 查询参数', 400)
    const resolved = resolveP01Material(dataDir, { caseId: q.caseId, batchId: q.batchId, materialId: q.materialId || q.fid || q.resourceId, revision: q.revision, path: q.path, relativePath: q.relativePath })
    const page = q.page === undefined ? 1 : Number(q.page)
    if (!Number.isSafeInteger(page) || page < 1) throw p01Error('material_page_invalid', '页码必须是从 1 开始的整数')
    if (!resolved.item || !resolved.item.derivedFrom) {
      if ((await probeEncryption(resolved.bytes, resolved.extension)).state === 'locked') throw Object.assign(p01Error('render_page_password_required', 'PDF 已加密，请先解锁副本后阅读', 409), { needsPassword: true, revision: resolved.revision })
    }
    let result
    try { result = await pageRenderer.renderPage({ materialId: resolved.materialId, revision: resolved.revision, page, dpi: q.dpi === undefined ? 150 : Number(q.dpi), width: q.width === undefined || q.width === '' ? null : Number(q.width), signal: request.signal, source: { path: resolved.path, name: resolved.name, extension: resolved.extension, materialId: resolved.materialId, revision: resolved.revision } }) }
    catch (err) {
      if (err?.code === 'render_page_out_of_range') err.status = 422
      else if (err?.code === 'render_page_unavailable') err.status = 503
      else if (err?.code === 'render_page_password_required' || err?.code === 'render_page_password_invalid') { err.status = 409; err.needsPassword = true }
      else if (err?.code === 'render_page_page_invalid') { err.code = 'material_page_invalid'; err.status = 422 }
      throw err
    }
    return respondCachedImage(request, q, { etagVal: result.cacheKey, mediaType: 'image/png', bytes: result._buffer, extra: { notMod: { page, revision: resolved.revision }, full: { widthPx: result.widthPx, heightPx: result.heightPx, page, dpi: result.dpi, width: result.width, cached: result.cached, revision: resolved.revision } }, headers: { 'x-material-cache': result.cached ? 'hit' : 'miss', 'x-material-revision': resolved.revision, 'x-material-page': String(page) }, json })
  }))
  apiRoute('/materials/thumbnail', ['GET'], p01Route(async request => {
    const q = Object.fromEntries(new URL(request.url).searchParams)
    const resolved = resolveP01Material(dataDir, { caseId: q.caseId, batchId: q.batchId, materialId: q.materialId || q.fid || q.resourceId, revision: q.revision, path: q.path, relativePath: q.relativePath })
    const page = q.page === undefined ? 1 : Number(q.page)
    if (!Number.isSafeInteger(page) || page < 1) throw p01Error('material_thumbnail_page_invalid', '缩略图页码必须是从 1 开始的整数')
    const width = clampThumbnailWidth(q.width)
    let result
    try {
      result = await workspaceResources.getResourceThumbnail({
        resourceId: resolved.materialId, revision: resolved.revision, page, width, signal: request.signal, resource: resolved,
        authorize: async () => { readWorkspacePath(resolved.caseId); return true },
        render: async ({ output, page: rp, width: rw, signal, resource }) => {
          if (!/\.(pdf|png|jpe?g|webp|gif|bmp|tiff?)$/.test(resource.extension || '')) throw p01Error('THUMBNAIL_UNSUPPORTED', '该附件不是 PDF 或图片，无法生成预览图', 422)
          return renderThumbnailWithWorker({ sourcePath: resource.path, output, page: rp, width: rw, signal })
        },
      })
    } catch (err) { if (err && typeof err === 'object') err.previewable = false; throw err }
    return respondCachedImage(request, q, { etagVal: result.etag, mediaType: 'image/jpeg', bytes: result.bytes, extra: { notMod: { revision: resolved.revision }, full: { widthPx: result.widthPx, heightPx: result.heightPx, page, width, cached: result.cached, revision: resolved.revision } }, headers: { 'x-material-cache': result.cached ? 'hit' : 'miss', 'x-material-revision': resolved.revision }, json })
  }))
  mountCheckpointAndBlocksRoutes(opts)
}

function mountVisionAndCoverageRoutes(ctx, config, { dataDir, apiRoute, json, p01Route }) {
  apiRoute('/materials/coverage', ['GET', 'HEAD'], p01Route(async req => {
    const q = Object.fromEntries(new URL(req.url).searchParams)
    return json({ ok: true, ...await findDocumentTextCoverage({ caseId: q.caseId ?? q.case_id ?? '', scope: q.scope ?? '', q: q.q ?? '', offset: q.offset, limit: q.limit, sourceId: q.sourceId ?? q.materialId ?? '', batchId: q.batchId ?? '', template: q.template ?? '', revision: q.revision ?? '', signal: req.signal }, { dataDir, readWorkspacePath, resolveInside, batches: (cid, bid) => listP01Batches(dataDir, cid, bid), extractDetailed: extractFileDetailed, revisionKey }) })
  }))
  let imgProcCache = null
  const imageProcessable = () => {
    if (imgProcCache !== null) return imgProcCache
    const rt = officeRuntime(); if (!existsSync(rt.python)) return (imgProcCache = false)
    try { imgProcCache = spawnSync(rt.python, ['-I', '-B', '-X', 'utf8', '-c', 'import PIL, pypdfium2'], { windowsHide: true, timeout: 10000 }).status === 0 } catch { imgProcCache = false }
    return imgProcCache
  }
  const visionService = createVisionTranscriptionService({
    dataDir, vision: config.video?.vision, timeoutMs: 30000,
    authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    fetchExternal(url, init, local) { const h = new URL(url).hostname; ctx.connection.assertOutbound(h); return local && ['127.0.0.1', '[::1]', 'localhost'].includes(h) ? fetch(url, init) : guardedFetch(url, init) },
    localOcrAvailable: () => { const rt = officeRuntime(); return existsSync(rt.python) && existsSync(join(rt.office, 'tesseract', 'tesseract.exe')) },
    imageProcessable,
    async renderImage({ source, page, dpi, signal }) {
      if (!source?.path) throw p01Error('material_vision_invalid', '缺少原件路径', 400)
      const ext = (source.extension || '').toLowerCase()
      if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff'].includes(ext)) return { image: readFileSync(source.path).toString('base64'), mime: ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : ext === '.bmp' ? 'image/bmp' : 'image/jpeg' }
      let image
      await runOcrWorker({ mode: 'ocr_pages', source: source.path, engine: 'render', pages: [page], dpi }, { signal, onPage: row => { if (row.page && row.image) image = row.image } })
      if (!image) throw p01Error('vision_render_failed', '页图渲染失败', 502)
      return { image, mime: 'image/png' }
    },
    async localOcr({ source, page, signal }) {
      if (!source?.path) throw p01Error('material_vision_invalid', '缺少原件路径', 400)
      const ext = (source.extension || '').toLowerCase(), bytes = readFileSync(source.path)
      if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'].includes(ext)) { const v = await recognizeImageDocument(bytes, { signal }, ext); return { text: v.text ?? '', engine: v.engine ?? 'local', truncated: false } }
      const row = (await pdfPageRecognizer(bytes, { signal })([page], signal)).find(i => i.page === page)
      return { text: row?.text ?? '', engine: row?.engine ?? 'local', truncated: false }
    },
  })
  apiRoute('/materials/vision-transcribe', ['GET', 'POST'], p01Route(async req => {
    if (req.method === 'GET') { const q = Object.fromEntries(new URL(req.url).searchParams); if (q.caseId) readWorkspacePath(q.caseId); const readiness = await visionService.readiness(); return json({ ok: true, readiness, ...readiness }) }
    const b = (await req.json()) ?? {}
    if (b.action === 'readiness') { const readiness = await visionService.readiness(); return json({ ok: true, readiness, ...readiness }) }
    const resolved = resolveP01Material(dataDir, { caseId: b.caseId, batchId: b.batchId, materialId: b.materialId || b.fid || b.materialFid, revision: b.revision, path: b.path, relativePath: b.relativePath })
    const page = b.page === undefined ? 1 : Number(b.page)
    if (!Number.isSafeInteger(page) || page < 1) throw p01Error('material_vision_invalid', '页码必须是从 1 开始的整数')
    const result = await visionService.transcribe({ materialId: resolved.materialId, revision: resolved.revision, page, dpi: b.dpi ?? 150, prompt: b.prompt, allowExternal: b.allowExternal === true, timeoutMs: b.timeoutMs, signal: req.signal, source: { path: resolved.path, name: resolved.name, extension: resolved.extension, materialId: resolved.materialId, revision: resolved.revision } })
    return json({ ok: true, ...result, materialId: resolved.materialId, revision: resolved.revision, page })
  }))
}

export function mountMaterialReaderRoutes(ctx, config, env) {
  const { dataDir, apiRoute, json } = env, p01Route = makeP01Route(json)
  const p01Dir = join(dataDir, 'workspace-data', 'materials')
  mkdirSync(p01Dir, { recursive: true })
  const materialIndexDb = new DatabaseSync(join(p01Dir, 'index.db'))
  materialIndexDb.exec('PRAGMA busy_timeout=3000')
  const materialIndex = createMaterialIndex(materialIndexDb)
  ctx.effect(() => () => { try { materialIndexDb.close() } catch { /* ignore */ } })
  const workspaceResources = createWorkspaceResources({ dataDir })
  ctx.effect(() => () => workspaceResources.close())
  const pageRenderer = createMaterialPageRenderer({
    dataDir,
    async render({ page, dpi, width, outputPath, signal, source }) {
      if (!source?.path) throw p01Error('material_page_invalid', '缺少原件路径', 400)
      const fitzSite = resolveP01FitzSite()
      const res = await runOcrWorker({ mode: 'render_page', source: source.path, outPath: outputPath, page, dpi, ...(width ? { width } : {}), ...(fitzSite ? { fitzSite } : {}) }, { signal })
      return { width: res.width, height: res.height, rotated: res.rotated ?? null }
    },
  })
  apiRoute('/materials/security', ['GET', 'POST'], p01Route(async req => json({ ok: true, ...await inspectP01Security(dataDir, req.method === 'POST' ? ((await req.json()) ?? {}) : Object.fromEntries(new URL(req.url).searchParams)) })))
  apiRoute('/materials/unlock', ['POST'], p01Route(req => handleMaterialUnlock(ctx, env, req)))
  mountPageThumbAndBlocksRoutes({ dataDir, apiRoute, json, p01Route, pageRenderer, workspaceResources, materialIndex })
  mountVisionAndCoverageRoutes(ctx, config, { dataDir, apiRoute, json, p01Route })
}
