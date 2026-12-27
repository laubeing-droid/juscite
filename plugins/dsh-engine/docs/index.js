/**
 * Juscite docs — Host entry point (modular coordinator).
 *
 * Exports all 26 public host symbols and registers the docs service, 62 model tools,
 * and 644 authenticated same-origin HTTP routes under `/api/juscite-docs/*`.
 *
 * @module @juscite/dsh-docs
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createShelfService, mountShelfFace } from './shelf.js'
import { registerDocTools, documentSkillExecute } from './tools.js'
import { registerReviewTools, createReviewModelPreferences } from './review.js'
import { mountPdfTools } from './pdf-tools.js'
import { mountDocx } from './docx.js'
import { mountGovernance } from './governance.js'
import { mountApprovals } from './approvals.js'
import { mountPublicApprovals } from './public-approvals.js'
import { mountConversion } from './conversion.js'
import { createOutlineIngest } from './annotations.js'
import { createFormsService } from './forms.js'
import { createBlocksService } from './blocks.js'
import { businessRequest } from './playbooks.js'
import { registerPrintTools } from './print.js'
import {
  createMatrixService, mountMatrix, mountMatrixRuns, registerMatrixTools,
  mountMatrixReviews, registerMatrixReviewTools, mountMatrixContent,
  registerMatrixContentTools, mountMatrixLifecycle, registerMatrixLifecycleTools,
  resolveModelCatalog,
} from './matrix.js'
import { createExtractsService, mountExtracts, registerExtractTools } from './extracts.js'
import { createDocxChatService, mountDocxChat } from './docx-chat.js'
import { docsError } from './shared/utils.js'
import { resolveDbPath, openDocsDatabase } from './core/db.js'
import { createDocsService } from './core/service.js'
import { extractDocxParagraphs } from './core/zip-docx.js'
import { registerCoreTools } from './core/tools-core.js'
import { mountDeliverablesAndXlsx } from './core/routes-deliverables-xlsx.js'
import { mountSideChatAndSources } from './core/routes-side-chat.js'
import { createGovernanceHelpers, mountPlaybooksComparisonDrafts } from './core/routes-governance-playbooks.js'
import { mountLitigationAndComplaints } from './core/routes-litigation.js'
import { mountMetadataAndClauses } from './core/routes-metadata-clauses.js'
import { mountVerifyAndElements } from './core/routes-verify-elements.js'
import { mountInterviewAndAnnotations } from './core/routes-interview-annotations.js'
import { mountFoldersAndReviewRoutes } from './core/routes-folders-review.js'
import { mountTemplatesAndDocuments } from './core/routes-templates-docs.js'
import { mountPdfAndFormatRoutes } from './core/routes-pdf-format.js'
import { createSummaryStore, mountDeliveriesAndSummaries } from './core/routes-deliveries-summaries.js'
import { mountBriefRoutes } from './core/routes-brief.js'
import { mountReportsAndCatalogRoutes } from './core/routes-reports-exports.js'
import { mountExtAndMediaRoutes } from './core/routes-ext-media.js'

export {
  getElementTypesAsset, getElementCatalogAsset, elementalName, elementalOutputFilename,
  shanghaiDate, applyOutputLanguage, resolveElementTemplate, splitElementBatches,
  mergeElementOutput, validateElementDraft, extractElementDraft, buildElementMarkdown,
} from './core/element-templates.js'
export { computeTemplatePreview } from './core/template-preview.js'
export {
  safeExportName, normalizeDownloadFilename, sanitizeDispositionFilename, encodeRFC5987,
  buildContentDisposition, buildTrackedDocx, extractDocxParagraphs, extractDocxCitationStories,
} from './core/zip-docx.js'
export { openDocsDatabase } from './core/db.js'
export { createDocsService } from './core/service.js'

export const name = 'juscite-docs'
export const inject = ['tools', 'connection', 'modelText', 'keychain']

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

function createReadCaseDocument(ctx, db, docs, getGovernance) {
  return async function readCaseDocument(id, claimed, signal) {
    const gov = getGovernance()
    if (gov.managed(id)) await gov.authorize(id, 'view', signal)
    if (process.env.JUSCITE_TEAM_MODE !== '1') return docs.getDocument(id)
    const row = db.prepare("SELECT case_id,revision FROM documents WHERE id=? AND deleted_at=''").get(id)
    if (!row?.case_id || claimed.some((v) => v && v !== row.case_id)) throw docsError('文书不存在', 404)
    try {
      const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/access/check', { resourceType: 'case', resourceId: row.case_id, action: 'view' }, ctx.connection.requestHeaders?.() ?? {}, signal)
      if (!res.allowed || res.caseId !== row.case_id) throw docsError('文书不存在', 404)
    } catch (e) { if (signal?.aborted) throw e; throw docsError('文书不存在', 404) }
    const doc = docs.getDocument(id)
    if (doc.case_id !== row.case_id || doc.revision !== row.revision) throw docsError('文书不存在', 404)
    return doc
  }
}

function createApiRoute(ctx, getGovernance) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-docs${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { await getGovernance().protect(path, request); return await handler(request) }
      catch (err) {
        const status = Number(err?.docsStatus) || 400
        return json({ ok: false, ...(err?.approvalStatus ? { approvalStatus: err.approvalStatus, approvalMessage: err.message } : {}), error: err instanceof Error ? err.message : String(err), ...(err?.code ? { code: String(err.code) } : {}), ...(err?.reasonCode ? { reason_code: String(err.reasonCode) } : {}) }, status)
      }
    },
  }), `juscite-docs: /api/juscite-docs${path}`)
}

function mountMatrixAndExtracts(ctx, { db, docs, docxService, governance, reviewModelPreferences, apiRoute }) {
  const matrix = createMatrixService({ db, docs, docx: docxService, modelText: ctx.modelText, http: businessRequest, modelCatalog: () => resolveModelCatalog(process.env), subscribePipeline: (h) => ctx.on('pipeline_stage', h), taskPreferences: reviewModelPreferences })
  mountMatrix({ apiRoute, json, service: matrix }); mountMatrixRuns({ apiRoute, json, service: matrix })
  registerMatrixTools(ctx, { service: matrix, defineTool })
  mountMatrixReviews({ apiRoute, json, service: matrix }); registerMatrixReviewTools(ctx, { service: matrix, defineTool })
  mountMatrixContent({ apiRoute, json, service: matrix, deps: { executeSkill: documentSkillExecute } })
  registerMatrixContentTools(ctx, { service: matrix, defineTool, requestHeaders: () => { try { return ctx.connection?.requestHeaders?.() ?? {} } catch { return {} } } })
  mountMatrixLifecycle({ apiRoute, json, service: matrix }); registerMatrixLifecycleTools(ctx, { service: matrix, defineTool })
  mountDocxChat({ apiRoute, json, service: createDocxChatService({ db, docs, docx: docxService, modelText: ctx.modelText }) })
  const extracts = createExtractsService({
    db, docs, docx: docxService, http: businessRequest,
    authorize: async (docId, action, actor, signal) => {
      if (!docId) return actor || 'local'
      const p = await governance.authorize(docId, action === 'approve' ? 'approve' : 'review', signal)
      return p?.local ? (actor || p.id || 'local') : (p?.id || 'local')
    },
  })
  mountExtracts({ apiRoute, json, service: extracts }); registerExtractTools(ctx, { service: extracts, defineTool })
}

export function apply(ctx, config) {
  const dbPath = resolveDbPath(config), db = openDocsDatabase(dbPath)
  const docs = createDocsService(db, dbPath, { keychain: ctx.keychain })
  const formsService = createFormsService({ db }), blocksService = createBlocksService({ db })
  ctx.effect(() => () => { try { db.close() } catch {} })
  let governance, docxService, deliveries, briefApi
  const summaryStore = createSummaryStore(db, docs)
  const readCaseDocument = createReadCaseDocument(ctx, db, docs, () => governance)
  const apiRoute = createApiRoute(ctx, () => governance)
  const shelf = createShelfService(config)
  ctx.effect(() => () => shelf.close())
  mountShelfFace(ctx, shelf, json)
  registerPrintTools(ctx, { apiRoute, defineTool, json, businessRequest, db })
  const pdfTools = mountPdfTools(ctx, { apiRoute, json, db, exportsDir: docs.exportRoot(), businessRequest, documents: () => ({ docxService, governance }), documentSkillExecute })
  pdfTools.docsBridge = { exportRoot: () => docs.exportRoot(), registerGenerated: (i) => docxService.registerGenerated(i) }
  registerDocTools(ctx, pdfTools, summaryStore, { build: (a, o) => briefApi.briefBuild(a ?? {}, { signal: o?.signal, timeoutMs: o?.timeoutMs }), export: (a, o) => briefApi.briefExport(a ?? {}, { signal: o?.signal, timeoutMs: o?.timeoutMs }) }, { preview: (i) => docxService.redactPreview(i), apply: (i) => docxService.redactApply(i) })
  const reviewModelPreferences = createReviewModelPreferences({ db }), reviewModelCatalog = () => resolveModelCatalog(process.env)
  mountDeliverablesAndXlsx(ctx, { apiRoute, json, docs, pdfTools, reviewModelPreferences, reviewModelCatalog, getDocxService: () => docxService })
  registerReviewTools(ctx, docs, { preferences: reviewModelPreferences, catalog: reviewModelCatalog })
  docxService = mountDocx(ctx, { db, docs, dbPath, apiRoute, json, extractDocxParagraphs, defineTool })
  const outlineIngest = createOutlineIngest({ db, docs })
  docs.recordOutlineIngest = outlineIngest.recordOutlineIngest
  apiRoute('/annotations/outline-ingest', ['POST'], async (req) => json(await outlineIngest.recordOutlineIngest((await req.json()) ?? {})))
  governance = mountGovernance(ctx, { db, docs, apiRoute, businessRequest, lockState: docxService.lockState })
  const { visibleDocuments, updateGoverned } = createGovernanceHelpers(ctx, { db, docs, governance })
  registerCoreTools(ctx, { docs, visibleDocuments, readCaseDocument, updateGoverned })
  mountMatrixAndExtracts(ctx, { db, docs, docxService, governance, reviewModelPreferences, apiRoute })
  mountSideChatAndSources(ctx, { db, docs, docxService, apiRoute, json, readCaseDocument })
  mountConversion(ctx, { apiRoute, json, docs, docxService, governance, businessRequest, settings: { gotenberg: config?.conversion?.gotenberg || process.env.JUSCITE_GOTENBERG_URL } })
  mountApprovals(ctx, { db, docs, apiRoute, governance }); mountPublicApprovals(ctx, { db, docs, apiRoute, governance })
  mountPlaybooksComparisonDrafts(ctx, { db, dbPath, docs, docxService, formsService, blocksService, governance, apiRoute, json, readCaseDocument })
  mountLitigationAndComplaints(ctx, { db, docxService, apiRoute, json })
  mountMetadataAndClauses(ctx, { db, docs, docxService, apiRoute, json })
  mountVerifyAndElements(ctx, { db, docs, docxService, apiRoute, json, readCaseDocument })
  mountInterviewAndAnnotations(ctx, { db, docs, docxService, config, apiRoute, json })
  mountFoldersAndReviewRoutes(ctx, { db, docs, docxService, config, apiRoute, json, getDeliveries: () => deliveries })
  mountTemplatesAndDocuments(ctx, { db, docs, docxService, governance, apiRoute, json, visibleDocuments, readCaseDocument, updateGoverned })
  mountPdfAndFormatRoutes({ db, dbPath, docs, docxService, config, apiRoute, json })
  deliveries = mountDeliveriesAndSummaries({ db, docs, docxService, apiRoute, json, summaryStore }).deliveries
  briefApi = mountBriefRoutes({ docs, docxService, apiRoute, json })
  mountReportsAndCatalogRoutes(ctx, { docs, docxService, config, apiRoute, json })
  mountExtAndMediaRoutes(ctx, { db, docs, shelf, config, apiRoute, json })
}
