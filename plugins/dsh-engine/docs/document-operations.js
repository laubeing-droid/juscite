import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import JSZip from 'jszip'
import { businessRequest } from './playbooks.js'
import { allocateFilename, DOCUMENT_ZIP_REPORT_FILENAME } from './upstream/doc-context/p11-document-zip/filenames.js'
import { MAX_BYTES } from './shared/constants.js'
import { fail } from './shared/utils.js'

const failOp = (code, message, status) => fail(message, status, code)
const sessionHash = (headers) => createHash('sha256').update(new Headers(headers).get('cookie') || '').digest('hex')

async function caseOf(value, { headers, signal }) {
  if (typeof value !== 'string' || !value.trim()) failOp('document_case_required', '请选择本案', 400)
  const caseId = value.trim()
  const { case: row } = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId), undefined, headers, signal)
  if (row?.id !== caseId) failOp('document_case_unavailable', '无法核对所选案件', 403)
  return caseId
}

function documentInCase(docs, caseId, id) {
  let row
  try { row = docs.getDocument(id) } catch (error) { if (error.docsStatus !== 404) throw error }
  if (!row || row.case_id !== caseId || row.deleted_at) failOp('document_scope_denied', '文书不在所选案件的可用范围内', 403)
  return row
}

async function buildArchiveFile(deps, { documentIds, mode, caseId, downloadId, context }) {
  const { docs, docx } = deps
  const zip = new JSZip(), manifest = { included: [], failed: [], denied: [] }, used = new Set([DOCUMENT_ZIP_REPORT_FILENAME])
  const files = [], streams = [], date = new Date('1980-01-01T00:00:00.000Z')
  let temporary
  try {
    for (const [occurrence, request] of documentIds.entries()) {
      context.signal?.throwIfAborted()
      const rec = { request_index: occurrence, document_id: request.id, revision: request.revision }
      let handle
      try {
        const doc = documentInCase(docs, caseId, request.id), source = docx.attachmentForRevision(doc, request.revision, true)
        handle = await open(source, 'r')
        const info = await handle.stat()
        if (!info.isFile() || info.size > MAX_BYTES) failOp('document_zip_file_unavailable', '原件不可用或超过64MiB', 413)
        const dot = source.lastIndexOf('.'), ext = dot >= 0 ? source.slice(dot).match(/^\.[a-z0-9]+$/i)?.[0] || '' : ''
        const filename = allocateFilename(doc.title.replace(/\.(docx|doc|pdf|xlsx)$/i, '') + ext, used, doc.id)
        files.push({ document: doc, handle, filename })
        manifest.included.push({ ...rec, filename })
      } catch (error) {
        if (handle) await handle.close()
        if (error.code === 'document_scope_denied') manifest.denied.push({ ...rec, reason: error.code })
        else manifest.failed.push({ ...rec, reason: error.code === 'document_zip_file_unavailable' ? error.code : 'document_source_unavailable' })
      }
    }
    if (mode === 'atomic' && (manifest.failed.length || manifest.denied.length)) {
      return { ok: false, code: 'document_zip_atomic_failed', manifest: { ...manifest, included: [] } }
    }
    await mkdir(docs.exportRoot(), { recursive: true })
    const filename = `documents-${randomUUID()}.zip`, outPath = join(docs.exportRoot(), filename)
    temporary = `${outPath}.partial`
    for (const item of files) {
      documentInCase(docs, caseId, item.document.id)
      const stream = item.handle.createReadStream({ autoClose: false })
      streams.push(stream)
      zip.file(item.filename, stream, { date, createFolders: false })
    }
    zip.file(DOCUMENT_ZIP_REPORT_FILENAME, JSON.stringify(manifest, null, 2), { date, createFolders: false })
    await pipeline(zip.generateNodeStream({ streamFiles: true, compression: 'DEFLATE' }), createWriteStream(temporary, { flags: 'wx' }), { signal: context.signal })
    for (const item of files) documentInCase(docs, caseId, item.document.id)
    context.signal?.throwIfAborted()
    await rename(temporary, outPath)
    if (context.signal?.aborted) { await rm(outPath, { force: true }); context.signal.throwIfAborted() }
    return { ok: true, filename, downloadId, manifest, path: outPath }
  } finally {
    for (const stream of streams) stream.destroy()
    await Promise.all(files.map((item) => item.handle.close()))
    if (temporary) await rm(temporary, { force: true })
  }
}

async function archiveOp(deps, archives, input, context) {
  const { documentIds, mode, requestIndex } = input
  if (!['atomic', 'partial'].includes(mode) || !Array.isArray(documentIds) || !documentIds.length || documentIds.length > 50 ||
    !documentIds.every((r) => typeof r?.id === 'string' && Number.isSafeInteger(r.revision) && r.revision > 0) ||
    typeof requestIndex !== 'string' || !requestIndex || requestIndex.length > 128) {
    failOp('document_zip_invalid', '需提供模式、请求标识以及 1–50 份明确的文书版本', 400)
  }
  const caseId = await caseOf(input.caseId, context), scope = sessionHash(context.headers)
  const key = JSON.stringify([scope, caseId, requestIndex]), signature = JSON.stringify([mode, documentIds.map(({ id, revision }) => [id, revision])])
  const prior = archives.get(key)
  if (prior) {
    if (prior.signature !== signature) failOp('document_zip_request_conflict', '请求标识已用于不同的打包内容', 409)
    const result = await prior.promise
    for (const row of result.manifest.included) documentInCase(deps.docs, caseId, row.document_id)
    const { path: _path, ...publicResult } = result
    return publicResult
  }
  let retired
  if (archives.size >= 128) {
    const oldest = [...archives].find(([, e]) => e.done)
    if (!oldest) failOp('document_zip_busy', '打包任务已满，请稍后重试', 503)
    retired = oldest[1].promise
    archives.delete(oldest[0])
  }
  const downloadId = randomUUID()
  const build = () => buildArchiveFile(deps, { documentIds, mode, caseId, downloadId, context })
  const promise = retired ? retired.then(async (res) => { if (res.path) await rm(res.path, { force: true }); return build() }) : build()
  const entry = { signature, scope, caseId, downloadId, promise, done: false }
  archives.set(key, entry)
  try {
    const result = await entry.promise
    entry.done = true
    const { path: _path, ...publicResult } = result
    return publicResult
  } catch (error) { archives.delete(key); throw error }
}

function buildHandlers({ docs, docx, comparison, structural, db }, archives) {
  return {
    copy: async (input, ctx) => {
      const caseId = await caseOf(input.caseId, ctx), doc = documentInCase(docs, caseId, input.documentId)
      const res = docx.copyTemplate({ sourceDocumentId: doc.id, caseId, revision: input.revision, count: input.count, filename: input.title, includeRenditions: true })
      return { ...res, requested: input.count ?? 1, created: res.documents.map((r) => ({ document_id: r.id, revision: r.revision, title: r.title, renditions: res.renditions?.[r.id] ?? [] })) }
    },
    compare: async (input, ctx) => {
      const caseId = await caseOf(input.caseId, ctx)
      docx.attachmentForRevision(documentInCase(docs, caseId, input.left?.id), input.left.revision, true)
      docx.attachmentForRevision(documentInCase(docs, caseId, input.right?.id), input.right.revision, true)
      const res = await comparison.compareReadOnly(input, ctx.signal)
      documentInCase(docs, caseId, input.left.id); documentInCase(docs, caseId, input.right.id)
      return res
    },
    prepare: async (input, ctx) => {
      const caseId = await caseOf(input.caseId, ctx)
      docx.attachmentForRevision(documentInCase(docs, caseId, input.documentId), input.baseRevision, true)
      return structural.prepare(input, ctx)
    },
    apply: async (input, ctx) => {
      const caseId = await caseOf(input.caseId, ctx)
      const row = db.prepare('SELECT document_id FROM docx_structural_proposals WHERE id=?').get(input.proposalId || '')
      if (!row) failOp('document_scope_denied', '提案不在所选案件的可用范围内', 403)
      docx.attachmentForRevision(documentInCase(docs, caseId, row.document_id), undefined, true)
      return structural.apply(input, ctx)
    },
    replace: async (input, ctx) => {
      const caseId = await caseOf(input.caseId, ctx)
      docx.attachmentForRevision(documentInCase(docs, caseId, input.documentId), undefined, true)
      ctx.signal?.throwIfAborted()
      return docx.save(input, ctx)
    },
    archive: (input, ctx) => archiveOp({ docs, docx }, archives, input, ctx),
  }
}

export function mountDocumentOperations(ctx, deps) {
  const { apiRoute, json, defineTool, docs } = deps, archives = new Map()
  const h = buildHandlers(deps, archives)
  apiRoute('/zip/download', ['GET', 'HEAD'], async (request) => {
    const params = new URL(request.url).searchParams, caseId = await caseOf(params.get('caseId'), request), scope = sessionHash(request.headers)
    const entry = [...archives.values()].find((r) => r.downloadId === params.get('id') && r.scope === scope && r.caseId === caseId && r.done)
    const result = await entry?.promise
    if (!result?.ok) failOp('document_zip_unavailable', '打包结果不存在或已过期', 404)
    for (const row of result.manifest.included) documentInCase(docs, caseId, row.document_id)
    const headers = { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${result.filename}"`, 'cache-control': 'no-store' }
    return new Response(request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(result.path)), { headers })
  })
  for (const [p, handler] of [['/docx/copy', h.copy], ['/docx/compare-page', h.compare], ['/docx/replace-original', h.replace], ['/zip', h.archive]]) {
    apiRoute(p, ['POST'], async (req) => json(await handler(await req.json(), req)))
  }
  const caseField = { type: 'string', required: true, description: '明确指定案件 ID' }, idField = { type: 'string', required: true, description: '所选对象 ID' }
  const revField = { type: 'number', description: '固定的文书版本' }
  const verTarget = { type: 'object', required: true, additionalProperties: false, properties: { id: { type: 'string', required: true }, revision: { type: 'number', required: true } } }
  for (const [name, description, handler, fields] of [
    ['document_copy', '在同案复制所选原件字节，最多20份', h.copy, { documentId: idField, revision: revField, title: { type: 'string' }, count: { type: 'number' } }],
    ['document_compare', '只读比较同案两份固定版本文书，分页出具结果', h.compare, { left: verTarget, right: verTarget, cursor: { type: 'number' }, limit: { type: 'number' } }],
    ['document_prepare', '准备同案原件的结构修订，不保存文书', h.prepare, { documentId: idField, baseRevision: revField, kind: idField, engineRequest: { type: 'object', additionalProperties: true }, author: idField, reason: idField, query: { type: 'string' } }],
    ['document_apply', '执行用户确认的同案结构提案', h.apply, { proposalId: idField, expectedRevision: revField }],
  ]) {
    ctx.tools.register(defineTool({
      name, description, policy: name === 'document_compare' ? 'auto' : 'on-request', parameters: { caseId: caseField, ...fields },
      execute: (input, exec) => handler(input, { headers: ctx.connection.requestHeaders?.(), signal: exec?.signal }),
    }))
  }
}
