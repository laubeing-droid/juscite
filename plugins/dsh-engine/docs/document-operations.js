import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import JSZip from 'jszip'
import { businessRequest } from './playbooks.js'
import { allocateFilename, DOCUMENT_ZIP_REPORT_FILENAME } from './upstream/doc-context/p11-document-zip/filenames.js'

const fail = (code, message, docsStatus) => { throw Object.assign(new Error(message), { code, docsStatus }) }

export function mountDocumentOperations(ctx, { apiRoute, json, defineTool, docs, docx, comparison, structural, db }) {
  const archives = new Map()
  const session = headers => createHash('sha256').update(new Headers(headers).get('cookie') || '').digest('hex')
  const caseOf = async (value, { headers, signal }) => {
    if (typeof value !== 'string' || !value.trim()) fail('document_case_required', '请选择本案', 400)
    const caseId = value.trim()
    const { case: row } = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId), undefined, headers, signal)
    if (row?.id !== caseId) fail('document_case_unavailable', '无法核对所选案件', 403)
    return caseId
  }
  const documentInCase = (caseId, id) => {
    let row
    try { row = docs.getDocument(id) } catch (error) { if (error.docsStatus !== 404) throw error }
    if (!row || row.case_id !== caseId || row.deleted_at) fail('document_scope_denied', '文书不在所选案件的可用范围内', 403)
    return row
  }
  const copy = async (input, context) => {
    const caseId = await caseOf(input.caseId, context)
    const document = documentInCase(caseId, input.documentId)
    const result = docx.copyTemplate({ sourceDocumentId: document.id, caseId, revision: input.revision,
      count: input.count, filename: input.title, includeRenditions: true })
    return { ...result, requested: input.count ?? 1, created: result.documents.map(row =>
      ({ document_id: row.id, revision: row.revision, title: row.title, renditions: result.renditions?.[row.id] ?? [] })) }
  }
  const compare = async (input, context) => {
    const caseId = await caseOf(input.caseId, context)
    docx.attachmentForRevision(documentInCase(caseId, input.left?.id), input.left.revision, true)
    docx.attachmentForRevision(documentInCase(caseId, input.right?.id), input.right.revision, true)
    const result = await comparison.compareReadOnly(input, context.signal)
    documentInCase(caseId, input.left.id)
    documentInCase(caseId, input.right.id)
    return result
  }
  const prepare = async (input, context) => {
    const caseId = await caseOf(input.caseId, context)
    docx.attachmentForRevision(documentInCase(caseId, input.documentId), input.baseRevision, true)
    return structural.prepare(input, context)
  }
  const apply = async (input, context) => {
    const caseId = await caseOf(input.caseId, context)
    const row = db.prepare('SELECT document_id FROM docx_structural_proposals WHERE id=?').get(input.proposalId || '')
    if (!row) fail('document_scope_denied', '提案不在所选案件的可用范围内', 403)
    docx.attachmentForRevision(documentInCase(caseId, row.document_id), undefined, true)
    return structural.apply(input, context)
  }
  const replace = async (input, context) => {
    const caseId = await caseOf(input.caseId, context)
    docx.attachmentForRevision(documentInCase(caseId, input.documentId), undefined, true)
    context.signal?.throwIfAborted()
    return docx.save(input, context)
  }
  const archive = async (input, context) => {
    const { documentIds, mode, requestIndex } = input
    if (!['atomic', 'partial'].includes(mode) || !Array.isArray(documentIds) || !documentIds.length || documentIds.length > 50 ||
        !documentIds.every(row => typeof row?.id === 'string' && Number.isSafeInteger(row.revision) && row.revision > 0) ||
        typeof requestIndex !== 'string' || !requestIndex || requestIndex.length > 128) {
      fail('document_zip_invalid', '需提供模式、请求标识以及 1–50 份明确的文书版本', 400)
    }
    const caseId = await caseOf(input.caseId, context)
    const scope = session(context.headers)
    const key = JSON.stringify([scope, caseId, requestIndex])
    const signature = JSON.stringify([mode, documentIds.map(({ id, revision }) => [id, revision])])
    const prior = archives.get(key)
    if (prior) {
      if (prior.signature !== signature) fail('document_zip_request_conflict', '请求标识已用于不同的打包内容', 409)
      const result = await prior.promise
      for (const row of result.manifest.included) documentInCase(caseId, row.document_id)
      const { path: _path, ...publicResult } = result
      return publicResult
    }
    let retired
    if (archives.size >= 128) {
      const oldest = [...archives].find(([, entry]) => entry.done)
      if (!oldest) fail('document_zip_busy', '打包任务已满，请稍后重试', 503)
      retired = oldest[1].promise
      archives.delete(oldest[0])
    }
    const downloadId = randomUUID()
    const promise = retired ? retired.then(async result => {
      if (result.path) await rm(result.path, { force: true })
      return buildArchive()
    }) : buildArchive()
    const entry = { signature, scope, caseId, downloadId, promise, done: false }
    archives.set(key, entry)
    try {
      const result = await entry.promise
      entry.done = true
      const { path: _path, ...publicResult } = result
      return publicResult
    } catch (error) { archives.delete(key); throw error }

    async function buildArchive() {
      const zip = new JSZip()
      const manifest = { included: [], failed: [], denied: [] }
      const used = new Set([DOCUMENT_ZIP_REPORT_FILENAME])
      const files = []
      const date = new Date('1980-01-01T00:00:00.000Z')
      let temporary
      const streams = []
      try {
      for (const [occurrence, request] of documentIds.entries()) {
        context.signal?.throwIfAborted()
        const record = { request_index: occurrence, document_id: request.id, revision: request.revision }
        let handle
        try {
          const document = documentInCase(caseId, request.id)
          const source = docx.attachmentForRevision(document, request.revision, true)
          handle = await open(source, 'r')
          const info = await handle.stat()
          if (!info.isFile() || info.size > 64 * 1024 * 1024) fail('document_zip_file_unavailable', '原件不可用或超过64MiB', 413)
          const dot = source.lastIndexOf('.')
          const extension = dot >= 0 ? source.slice(dot).match(/^\.[a-z0-9]+$/i)?.[0] || '' : ''
          const title = document.title.replace(/\.(docx|doc|pdf|xlsx)$/i, '')
          const filename = allocateFilename(title + extension, used, document.id)
          files.push({ document, handle, filename })
          manifest.included.push({ ...record, filename })
        } catch (error) {
          if (handle) await handle.close()
          if (error.code === 'document_scope_denied') manifest.denied.push({ ...record, reason: error.code })
          else manifest.failed.push({ ...record, reason: error.code === 'document_zip_file_unavailable' ? error.code : 'document_source_unavailable' })
        }
      }
      if (mode === 'atomic' && (manifest.failed.length || manifest.denied.length)) {
        return { ok: false, code: 'document_zip_atomic_failed', manifest: { ...manifest, included: [] } }
      }
      await mkdir(docs.exportRoot(), { recursive: true })
      const filename = 'documents-' + randomUUID() + '.zip'
      const path = join(docs.exportRoot(), filename)
      temporary = path + '.partial'
        for (const item of files) {
          documentInCase(caseId, item.document.id)
          const stream = item.handle.createReadStream({ autoClose: false })
          streams.push(stream)
          zip.file(item.filename, stream, { date, createFolders: false })
        }
        zip.file(DOCUMENT_ZIP_REPORT_FILENAME, JSON.stringify(manifest, null, 2), { date, createFolders: false })
        await pipeline(zip.generateNodeStream({ streamFiles: true, compression: 'DEFLATE' }),
          createWriteStream(temporary, { flags: 'wx' }), { signal: context.signal })
        for (const item of files) documentInCase(caseId, item.document.id)
        context.signal?.throwIfAborted()
        await rename(temporary, path)
        if (context.signal?.aborted) {
          await rm(path, { force: true })
          context.signal.throwIfAborted()
        }
        return { ok: true, filename, downloadId, manifest, path }
      } finally {
        for (const stream of streams) stream.destroy()
        await Promise.all(files.map(item => item.handle.close()))
        if (temporary) await rm(temporary, { force: true })
      }
    }
  }
  apiRoute('/zip/download', ['GET', 'HEAD'], async request => {
    const params = new URL(request.url).searchParams
    const caseId = await caseOf(params.get('caseId'), request)
    const scope = session(request.headers)
    const entry = [...archives.values()].find(row => row.downloadId === params.get('id') && row.scope === scope && row.caseId === caseId && row.done)
    const result = await entry?.promise
    if (!result?.ok) fail('document_zip_unavailable', '打包结果不存在或已过期', 404)
    for (const row of result.manifest.included) documentInCase(caseId, row.document_id)
    const headers = { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="' + result.filename + '"', 'cache-control': 'no-store' }
    const body = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(result.path))
    return new Response(body, { headers })
  })
  for (const [path, handler] of [['/docx/copy', copy], ['/docx/compare-page', compare], ['/docx/replace-original', replace], ['/zip', archive]]) {
    apiRoute(path, ['POST'], async request => json(await handler(await request.json(), request)))
  }
  const caseField = { type: 'string', required: true, description: '明确指定案件 ID' }
  const identifier = { type: 'string', required: true, description: '所选对象 ID' }
  const revision = { type: 'number', description: '固定的文书版本' }
  const versionTarget = { type: 'object', required: true, additionalProperties: false, properties: {
    id: { type: 'string', required: true }, revision: { type: 'number', required: true },
  } }
  for (const [name, description, handler, fields] of [
    ['document_copy', '在同案复制所选原件字节，最多20份', copy, { documentId: identifier, revision, title: { type: 'string' }, count: { type: 'number' } }],
    ['document_compare', '只读比较同案两份固定版本文书，分页出具结果', compare, { left: versionTarget, right: versionTarget, cursor: { type: 'number' }, limit: { type: 'number' } }],
    ['document_prepare', '准备同案原件的结构修订，不保存文书', prepare, { documentId: identifier, baseRevision: revision, kind: identifier, engineRequest: { type: 'object', additionalProperties: true }, author: identifier, reason: identifier, query: { type: 'string' } }],
    ['document_apply', '执行用户确认的同案结构提案', apply, { proposalId: identifier, expectedRevision: revision }],
  ]) {
    ctx.tools.register(defineTool({ name, description, policy: name === 'document_compare' ? 'auto' : 'on-request', parameters: { caseId: caseField, ...fields },
      execute: (input, exec) => handler(input, { headers: ctx.connection.requestHeaders?.(), signal: exec?.signal }) }))
  }
}
