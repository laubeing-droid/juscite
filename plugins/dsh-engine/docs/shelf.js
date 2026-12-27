/**
 * Juscite docs — 文书与证据目录 shelf 服务与 G2 路由面。
 * 存储定位/CAS/深检见 shelf/cas-and-check.js，文书 CRUD 见 shelf/documents.js，元数据面见 shelf/metadata.js。
 * @module juscite-docs-shelf
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  defaultPythonLauncher, DOCUMENTS_MAX_CONTENT_CHARS, NamedApiError, resolveDeepCheckScript,
  resolveShelfLocations, runDeliveryCheck, ShelfCasStore,
} from './shelf/cas-and-check.js'
import { createShelfDocOps, initShelfSchema, summarizeDocument } from './shelf/documents.js'
import { createShelfMetadataOps } from './shelf/metadata.js'

export { NamedApiError, DOCUMENTS_MAX_CONTENT_CHARS, resolveShelfLocations, resolveDeepCheckScript, ShelfCasStore }

export function createShelfService(config = {}) {
  const { dbPath, mirrorRoot, deliveryRoot, casRoot } = resolveShelfLocations(config)
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  initShelfSchema(db)
  mkdirSync(mirrorRoot, { recursive: true })
  const casStore = new ShelfCasStore(casRoot)
  const pythonLauncher = (typeof config.pythonLauncher === 'string' && config.pythonLauncher.trim()) ? config.pythonLauncher.trim() : defaultPythonLauncher()
  const { auditAppend, ...docOps } = createShelfDocOps({ db, mirrorRoot })
  const metaOps = createShelfMetadataOps(db)
  return {
    dbPath, mirrorRoot, deliveryRoot, casRoot,
    ...docOps, ...metaOps,
    deliveryCheck: (body) => runDeliveryCheck({ config, deliveryRoot, casStore, pythonLauncher, auditAppend }, body),
    close() { try { db.close() } catch {} },
  }
}

const queryOf = (request) => new URL(request.url).searchParams
const readBody = async (request) => {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined
  const text = await request.text()
  if (text === '') return undefined
  try { return JSON.parse(text) } catch { throw new NamedApiError('validation_error', 'request body must be valid JSON') }
}

function registerDocShelfRoutes(shelfRoute, service) {
  shelfRoute('/documents', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') return service.createDocument(await readBody(request))
    const caseId = queryOf(request).get('caseId') ?? undefined
    const rows = service.listDocuments({ ...(caseId && caseId.trim() ? { caseId: caseId.trim() } : {}) })
    return { documents: rows.map(summarizeDocument), count: rows.length }
  })
  shelfRoute('/documents/search', ['GET', 'HEAD'], async (request) => {
    const q = queryOf(request).get('q') ?? '', rows = service.searchDocuments(q)
    return { query: q, documents: rows.map(summarizeDocument), count: rows.length }
  })
  shelfRoute('/documents/trash', ['GET', 'HEAD'], async () => {
    const rows = service.listDocuments({ trashedOnly: true })
    return { documents: rows.map(summarizeDocument), count: rows.length }
  })
  shelfRoute('/documents/get', ['GET', 'HEAD'], async (request) => service.getDocument(queryOf(request).get('id') ?? ''))
  shelfRoute('/documents/rename', ['POST'], async (request) => { const b = await readBody(request); return service.renameDocument(typeof b?.id === 'string' ? b.id : '', b) })
  shelfRoute('/documents/content', ['POST'], async (request) => { const b = await readBody(request); return service.updateDocumentContent(typeof b?.id === 'string' ? b.id : '', b) })
  shelfRoute('/documents/delete', ['POST'], async (request) => { const b = await readBody(request); return service.trashDocument(typeof b?.id === 'string' ? b.id : '') })
  shelfRoute('/documents/restore', ['POST'], async (request) => { const b = await readBody(request); return service.restoreDocument(typeof b?.id === 'string' ? b.id : '') })
  shelfRoute('/documents/purge', ['POST'], async (request) => { const b = await readBody(request); return service.purgeDocument(typeof b?.id === 'string' ? b.id : '') })
  shelfRoute('/documents/versions', ['GET', 'HEAD'], async (request) => { const rows = service.listVersions(queryOf(request).get('id') ?? ''); return { versions: rows, count: rows.length } })
  shelfRoute('/documents/versions/save', ['POST'], async (request) => { const b = await readBody(request); return service.saveVersion(typeof b?.id === 'string' ? b.id : '') })
  shelfRoute('/documents/versions/rollback', ['POST'], async (request) => { const b = await readBody(request); return service.rollbackVersion(typeof b?.id === 'string' ? b.id : '', typeof b?.versionId === 'string' ? b.versionId : '') })
  shelfRoute('/documents/ai-turns', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') { const b = await readBody(request); return service.putAiTurn(typeof b?.id === 'string' ? b.id : '', b) }
    const rows = service.listAiTurns(queryOf(request).get('id') ?? '')
    return { aiTurns: rows, count: rows.length }
  })
  shelfRoute('/documents/ai-turns/apply', ['POST'], async (request) => {
    const b = await readBody(request)
    return service.applyAiTurn(typeof b?.id === 'string' ? b.id : '', typeof b?.turnId === 'string' ? b.turnId : '', b && typeof b === 'object' ? { updatedAt: b.updatedAt ?? b.expectedUpdatedAt } : null)
  })
  shelfRoute('/documents/ai-turns/clear', ['POST'], async (request) => { const b = await readBody(request); return service.clearAiTurn(typeof b?.id === 'string' ? b.id : '', typeof b?.turnId === 'string' ? b.turnId : '') })
}

function registerMetaShelfRoutes(shelfRoute, service) {
  shelfRoute('/evidence-catalogs', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') return service.saveCatalog(await readBody(request))
    const rows = service.listCatalogs(queryOf(request).get('caseId') ?? '')
    return { catalogs: rows, count: rows.length }
  })
  shelfRoute('/evidence-catalogs/get', ['GET', 'HEAD'], async (request) => service.getCatalog(queryOf(request).get('id') ?? ''))
  shelfRoute('/audit-events', ['GET', 'HEAD'], async (request) => {
    const q = queryOf(request)
    const events = service.listAuditEvents({ kind: q.get('kind')?.trim(), subject: q.get('subject')?.trim(), limit: q.get('limit') ?? undefined, before: q.get('before'), beforeId: q.get('beforeId') })
    return { events, count: events.length }
  })
  shelfRoute('/delivery-check', ['POST'], async (request) => service.deliveryCheck(await readBody(request)))
  shelfRoute('/provenance', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') { const b = await readBody(request); return service.registerProvenance(b?.templateId ?? b?.template_id ?? '', b?.provenance ?? b ?? {}) }
    const id = queryOf(request).get('templateId') ?? queryOf(request).get('template_id') ?? ''
    return { ok: true, templateId: id, provenance: service.getProvenance(id) }
  })
  shelfRoute('/work-product-header', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') { const b = await readBody(request); return service.applyWorkProductHeader(b?.docId ?? b?.doc_id ?? '', b ?? {}) }
    const id = queryOf(request).get('docId') ?? queryOf(request).get('doc_id') ?? ''
    return { ok: true, docId: id, header: service.getWorkProductHeader(id) }
  })
  shelfRoute('/export-destination', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') { const b = await readBody(request); return service.saveExportDestination(b?.docId ?? b?.doc_id ?? '', b ?? {}) }
    const id = queryOf(request).get('docId') ?? queryOf(request).get('doc_id') ?? ''
    return { ok: true, docId: id, destination: service.getExportDestination(id) }
  })
}

export function mountShelfFace(ctx, service, json) {
  const shelfRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-docs/shelf${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return json(await handler(request)) }
      catch (error) {
        if (error instanceof NamedApiError) return json({ code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) }, error.status)
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-docs: /api/juscite-docs/shelf${path}`)
  registerDocShelfRoutes(shelfRoute, service)
  registerMetaShelfRoutes(shelfRoute, service)
}
