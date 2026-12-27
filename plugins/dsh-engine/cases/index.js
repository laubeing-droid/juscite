/**
 * Juscite cases — Host half (@juscite/dsh-cases).
 * Root orchestrator mounting case-risk, registry, evidence, interviews, workflows, and viz.
 */
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { API_PREFIX, NamedApiError, jsonResponse as json } from './lib/shared.js'
import { EvidenceStore, copyEvidenceFile, resolveEvidencePaths } from './lib/evidence-store.js'
import { mountEvidenceBoard } from './lib/evidence-board.js'
import { mountCaseRisk, mountPermissionsRoutes, mountStrictAnalyzeRoutes, mountUploadExchangeRoute, pdfRun } from './lib/apply-core.js'
import { mountInterviewsAndTools } from './lib/apply-comms.js'
import { mountWorkflowModules } from './lib/apply-workflows.js'
import { openCaseDatabase, createCaseService } from './upstream/index.js'
import { createCaseAssetBindings, mountCaseAssetBindings } from './asset-bindings.js'
import { mountRegistryFace } from './registry.js'
import { mountCaseFiles } from './case-files.js'
import { mountCaseFolders } from './folders.js'
import { mountCaseWorkbench } from './workbench.js'
import { businessRequest } from './leads.js'
import { mountCourts } from './courts.js'
import { mountDemo } from './demo.js'
import { mountOa } from './oa.js'
import { mountIncomingNotices } from './incoming-notices.js'
import { mountCourtFiling } from './court-filing.js'
import { mountAssignments } from './assignments.js'
import { mountEnforcement } from './enforcement.js'
import { mountCaseQa } from './case-qa.js'
import { mountProjectRouting } from './project-routing.js'
import { mountSimulation } from './simulation.js'
import { mountReasoning } from './case-reasoning.js'
import { mountCaseAnalysisEngine } from './analysis.js'
import { mountEvidenceSuggestions } from './evidence-suggestions.js'
import { mountMail } from './mail.js'
import { communication } from './communication.js'
import { mountParties } from './parties.js'
import { mountMaterialVolume } from './material-volume.js'
import { mountEvidenceWorkbench } from './evidence-workbench.js'
import { sourcePages } from './evidence-integrity.js'
import { mountEvidenceGaps } from './evidence-gaps.js'
import { mountPageVision } from './page-vision.js'
import { mountCaseAnalysis } from './case-analysis.js'
import { createExecutionInvestigationService } from './execution-investigation.js'
import { mountMaterialExcerpts } from './material-excerpts.js'
import { mountMaterialPages } from './material-pages.js'
import { mountIntake } from './intake.js'
import { mountExecutionFace } from './execution.js'
import { mountLeaveRegister } from './leave-register.js'
import { mountIntakeRequests } from './intake-requests.js'
import { mountInterviewAuthoring } from './interview-authoring.js'
import { mountClosingChecklist, p12w08MountContracts } from './contracts.js'
import { mountArchive } from './archive.js'
import { mountMaterials } from './materials.js'
import { mountTagging } from './tagging.js'
import { mountCaseBundle } from './case-bundle.js'
import { createReviewMemoService } from './review-memo.js'
import { mountClosing } from './closing.js'
import { mountCaseHistory } from './case-history.js'

export { NamedApiError, EvidenceStore, copyEvidenceFile }
export const name = 'juscite-cases'
export const inject = ['tools', 'connection', 'keychain', 'modelText']

function resolveDataDir(config) {
  if (typeof config?.dataDir === 'string' && config.dataDir.trim() !== '') return config.dataDir
  if (typeof process.env.JUSCITE_CASES_DIR === 'string' && process.env.JUSCITE_CASES_DIR !== '') return process.env.JUSCITE_CASES_DIR
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'data', 'juscite-cases')
}

function makeSideThreadCreator(config) {
  if (typeof config?.createSideThread === 'function') return config.createSideThread
  return async ({ caseId, toolPolicy = 'none', roleSlug = '', stage = '' } = {}) => {
    try {
      const res = await businessRequest('/v1/threads', { caseId, toolPolicy, mode: 'agent', title: `庭审模拟·${stage}·${roleSlug}` })
      const tid = res?.thread?.id || res?.threadId || res?.id
      if (tid) return { threadId: String(tid) }
    } catch (err) { throw new NamedApiError('simulation_thread_unavailable', `庭审模拟无工具侧会话通道不可用：${err?.message || err}`, 503) }
    throw new NamedApiError('simulation_thread_unavailable', '庭审模拟侧会话未返回有效 threadId', 503)
  }
}

function mountCaseDomainModules(ctx, config, dataDir, registry, evidenceStore, evPaths, apiRoute) {
  const caseFiles = mountCaseFiles(ctx, registry, { evidenceStore })
  const retainerContracts = p12w08MountContracts(ctx, registry)
  mountCaseFolders(ctx, registry, { contracts: retainerContracts })
  mountClosingChecklist(ctx, registry)
  mountArchive(ctx, registry, { pdfWorker: pdfRun, evidenceStore, dataDir })
  const materials = mountMaterials(ctx, registry, { evidenceStore, keychain: ctx.keychain, evPaths })
  mountTagging(ctx, registry)
  mountCaseBundle(ctx, registry, { evidenceStore, materials, evPaths })
  mountCourts(ctx, registry); mountDemo(ctx, registry)
  mountOa(ctx, registry, { dataDir, keychain: ctx.keychain, defineTool, conflictScan: (q) => registry.cases.scanFirmConflicts({ queries: [q], scope: 'all', roster: registry.clients.list({ limit: 500 }) }) })
  mountIncomingNotices(ctx, { dataDir, caseLookup: () => { try { return registry.cases.list?.({ limit: 500 }) || [] } catch { return [] } } })
  mountCourtFiling(ctx, { dataDir, db: registry.cases.db, keychain: ctx.keychain, defineTool, assertOutbound: (host) => ctx.connection?.assertOutbound?.(host) })
  mountAssignments(ctx, registry); mountEnforcement(ctx, registry, { businessRequest })
  mountCaseQa(ctx, registry); mountProjectRouting(ctx, registry); mountReasoning(ctx, registry)
  const simAssets = process.env.JUSCITE_BUILD_REPO ? join(process.env.JUSCITE_BUILD_REPO, 'packaging/assets-src/skills') : resolve(dirname(fileURLToPath(import.meta.url)), '../../../packaging/assets-src/skills')
  mountSimulation(ctx, registry, { evidenceStore, createSideThread: makeSideThreadCreator(config), assetsDir: simAssets, memoryPolicyReady: false })
  mountPermissionsRoutes(ctx, registry, apiRoute)
  const comms = communication(ctx, registry, { apiRoute, evidenceStore, evPaths, config })
  mountEvidenceBoard(ctx, config, { store: evidenceStore, access: registry.access, comms })
  mountStrictAnalyzeRoutes(ctx, registry, evidenceStore, evPaths)
  mountCaseAssetBindings(ctx, createCaseAssetBindings(registry.cases.db))
  mountUploadExchangeRoute(registry, evidenceStore, evPaths, apiRoute)
  const workbench = mountCaseWorkbench(ctx, { ...registry, caseFiles, evidenceStore })
  registry.setWorkbench?.(workbench)
  return { comms, workbench }
}

export function apply(ctx, config) {
  const dataDir = resolveDataDir(config), db = openCaseDatabase(dataDir), cases = createCaseService(db)
  ctx.effect(() => () => { try { db.close() } catch {} })
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${API_PREFIX}${path}`, methods, requestBody: 'buffered',
    fetch: async (req) => { try { return await handler(req) } catch (e) { return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 400) } },
  }), `juscite-cases: ${API_PREFIX}${path}`)
  let registry
  mountCaseRisk(ctx, cases, () => registry, apiRoute)
  const evPaths = resolveEvidencePaths({ ...config, dataDir: config?.dataDir ?? config?.evidenceDataDir })
  const evidenceStore = new EvidenceStore(evPaths.dbPath)
  ctx.effect(() => () => evidenceStore.close())
  registry = mountRegistryFace(ctx, config, { evidenceStore })
  const { comms, workbench } = mountCaseDomainModules(ctx, config, dataDir, registry, evidenceStore, evPaths, apiRoute)
  mountEvidenceGaps(ctx, { comms, evidenceStore, evPaths, sourcePages })
  mountPageVision(ctx, { comms, evidenceStore, evPaths })
  mountCaseAnalysis({ comms, evidenceStore, evPaths, workbench })
  createExecutionInvestigationService(ctx, { comms, evidenceStore, defineTool })
  const materialPages = mountMaterialPages(ctx, { comms, evidenceStore, evPaths, defineTool })
  const reviewMemo = createReviewMemoService(ctx, { comms, materialPages, defineTool })
  mountClosing({ comms, workbench, materialPages })
  mountCaseHistory(comms, evidenceStore)
  mountMaterialExcerpts(ctx, { comms, evidenceStore, evPaths, materialPages })
  const mail = mountMail(ctx, registry, config, comms)
  const evidenceWorkbench = mountEvidenceWorkbench(ctx, { comms, evidenceStore, evPaths, defineTool })
  mountCaseAnalysisEngine(ctx, registry, evidenceWorkbench)
  mountEvidenceSuggestions(ctx, registry, evidenceStore)
  mountMaterialVolume(ctx, comms)
  mountParties(ctx, { db: registry.cases.db, apiRoute, json, cases: registry.cases, clients: registry.clients, access: registry.access, evidenceStore, registry })
  const intake = mountIntake(ctx, registry, workbench)
  mountExecutionFace(ctx, registry); mountLeaveRegister(ctx, registry)
  const requests = mountIntakeRequests(comms, mail)
  mountInterviewAuthoring(ctx, comms)
  const { docsClient, intakeSources } = mountInterviewsAndTools(ctx, { config, registry, comms, evidenceStore, apiRoute, reviewMemo, materialPages, requests, mail, intake })
  mountWorkflowModules(ctx, { config, registry, workbench, comms, evidenceStore, evPaths, apiRoute, mail, intakeSources, docsClient })
}
