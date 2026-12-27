/**
 * Juscite cases — Registry face (@module juscite-registry).
 * Thin orchestrator re-exporting all conflict rules, stores, helpers, and mountRegistryFace.
 */
import { API_PREFIX, NamedApiError, errorResponse, jsonResponse } from './lib/shared.js'
import { createCaseAccess } from './access.js'
import { businessRequest } from './leads.js'
import { assertSafeCaseId } from './lib/registry/helpers.js'
import { resolveRegistryPaths } from './lib/registry/analysis-read.js'
import { CasesRegistryStore } from './lib/registry/cases-store.js'
import { ClientsBookStore } from './lib/registry/clients-store.js'
import { mountRegistryCaseRoutes } from './lib/registry/routes-cases.js'
import { mountRegistryConflictAndImportRoutes } from './lib/registry/routes-conflicts.js'
import { mountRegistryAiAndAnalysisRoutes } from './lib/registry/routes-ai.js'
import { mountRegistryClientAndAuditRoutes } from './lib/registry/routes-clients.js'

export { NamedApiError }
export * from './lib/registry/conflict-rules.js'
export {
  CLIENT_PROFILE_FIELDS, agentsMdText, assertSafeCaseId, auditSummary, caseFieldDiff,
  caseYamlText, ensureCaseMeta, exportCaseMeta, rowToCase, validateClientProfile,
} from './lib/registry/helpers.js'
export { analysisAiRuns, analysisStaleSweep, runStale, scopedAudit } from './lib/registry/analysis-read.js'
export { CasesRegistryStore, ClientsBookStore }

export function mountRegistryFace(ctx, config, deps = {}) {
  const paths = resolveRegistryPaths(config)
  const cases = new CasesRegistryStore(paths.casesDb, paths.caseRoot)
  cases.evidenceStore = deps.evidenceStore ?? null
  const clients = new ClientsBookStore(paths.clientsDb)
  const access = (cases.access = createCaseAccess(cases.db, { cases, clients, evidenceStore: deps.evidenceStore }, ctx))
  ctx.effect(() => () => cases.close())
  ctx.effect(() => () => clients.close())

  let contractWorkbench = null
  const evidenceByCase = (caseId) => (deps.evidenceStore ? deps.evidenceStore.listByCase(caseId) : [])
  const evidenceIdsOfCase = (caseId) => evidenceByCase(caseId).map((row) => row.id)
  const regRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${API_PREFIX}${path}`, methods, requestBody: 'buffered',
    fetch: async (req) => {
      try {
        if (path.startsWith('/import') && req.method === 'POST' && (req.headers.get('sec-fetch-site') === 'cross-site' || (req.headers.has('origin') && req.headers.get('origin') !== new URL(req.url).origin))) {
          throw new NamedApiError('forbidden', '仅可从本机提交导入', 403)
        }
        return jsonResponse(await access.route(path, req, () => handler(req)))
      } catch (error) { return errorResponse(error) }
    },
  }), `juscite-cases: ${API_PREFIX}${path}`)
  const readBody = async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD') return undefined
    const text = await req.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { throw new NamedApiError('validation_error', 'request body must be valid JSON') }
  }
  const q = (req, key) => new URL(req.url).searchParams.get(key)
  const requireCase = (caseId) => { const id = assertSafeCaseId(caseId); if (!cases.get(id)) throw new NamedApiError('not_found', `case not found: ${id}`, 404); return id }
  const syncWorkspaceAfterCaseWrite = (caseId) => {
    try { businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/workspace-sync', { caseId }, { ...(ctx.connection?.requestHeaders?.() ?? {}) }).catch(() => {}) } catch {}
  }

  const env = { ctx, cases, clients, access, deps, regRoute, readBody, q, requireCase, evidenceByCase, evidenceIdsOfCase, syncWorkspaceAfterCaseWrite, getContractWorkbench: () => contractWorkbench }
  mountRegistryCaseRoutes(env)
  mountRegistryConflictAndImportRoutes(env)
  mountRegistryAiAndAnalysisRoutes(env)
  mountRegistryClientAndAuditRoutes(env)

  const workspaceRoot = (caseId) => { const id = assertSafeCaseId(caseId); if (!cases.get(id)) throw new NamedApiError('not_found', `case not found: ${id}`, 404); return cases.caseDir(id) }
  return { cases, clients, workspaceRoot, access, ownerCaseOf: access.ownerCaseOf, setWorkbench: (v) => { contractWorkbench = v } }
}
