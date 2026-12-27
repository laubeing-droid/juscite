/**
 * P12-W52（A0484）& P11-W54（A0420/A0480/A0482/A0483）：
 * 律所 OA 案件/客户批量导入 + OA 自动化任务层（确认快照/并发上限 2/取消杀进程树/
 * 重启中断恢复/三字段 expectedRevision CAS/附件最深绑定与越界拦截/oa_lookup 工具）。
 */
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { API_PREFIX, errorResponse, jsonResponse, queryOf, readJsonBody } from './lib/shared.js'
import {
  cancelOaSession,
  confirmOaImport,
  ensureOaSchema,
  getOaSession,
  previewOaWorkbook,
} from './lib/domain/oa-import.js'
import {
  applyContractOaFieldsCas,
  defaultPythonBin,
  ensureOaJobsSchema,
  getJob,
  listJobs,
  resolveDeepestAttachmentBinding,
  validateAttachments,
} from './lib/domain/oa-jobs-store.js'
import {
  cancelOaJob,
  closeOaService,
  confirmOaJob,
  createOaJob,
  previewOaAction,
} from './lib/domain/oa-jobs-runner.js'

export {
  stripCredentials,
  ensureOaSchema,
  extractOaDetailFromHtml,
  fetchOaCaseDetail,
  previewOaWorkbook,
  confirmOaImport,
  getOaSession,
} from './lib/domain/oa-import.js'
export { ensureOaJobsSchema, resolveDeepestAttachmentBinding } from './lib/domain/oa-jobs-store.js'

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_OA_CLI = resolve(THIS_DIR, '..', '..', '..', 'packaging', 'assets-src', 'skills', 'law-firm-oa', 'scripts', 'oa_cli.py')

export function createOaService({
  db, registry = null, dataDir = '', keychain = null, defaultSiteConfig = null,
  allowedAttachmentRoots = null, cliScriptPath = null, pythonBin = null,
  maxConcurrent = 2, maxQueue = 16, runner = null,
} = {}) {
  if (!db) throw new Error('createOaService requires db')
  ensureOaJobsSchema(db)
  // Crash/restart recovery: mark stale active rows interrupted (never auto-resubmit).
  db.prepare("UPDATE oa_jobs SET status = 'interrupted', error_json = ?, updated_at = ?, process_pid = NULL WHERE status IN ('queued', 'running')")
    .run(JSON.stringify({ code: 'process_interrupted', message: '进程重启，原在途任务已置中断，请核对 OA 后再决定是否重发' }), Date.now())

  const svc = {
    db, registry, dataDir, keychain, defaultSiteConfig, allowedAttachmentRoots,
    cliPath: cliScriptPath || DEFAULT_OA_CLI,
    pySpec: pythonBin || defaultPythonBin(),
    maxConcurrent, maxQueue, runner,
    activeHandles: new Map(),
    waitQueue: [],
    runningCount: 0,
  }
  return {
    preview: (input) => previewOaAction(svc, input),
    createJob: (input) => createOaJob(svc, input),
    confirmJob: (jobId, opts) => confirmOaJob(svc, jobId, opts),
    cancelJob: (jobId) => cancelOaJob(svc, jobId),
    getJob: (id) => getJob(db, id),
    listJobs: (filters) => listJobs(svc, filters),
    applyContractOaFieldsCas: (opts) => applyContractOaFieldsCas(db, opts),
    resolveDeepestAttachmentBinding,
    validateAttachments: (atts, opts) => validateAttachments(svc, atts, opts),
    close: () => closeOaService(svc),
    stats: () => ({ runningCount: svc.runningCount, queuedCount: svc.waitQueue.length, maxConcurrent }),
  }
}

function makeOaRoute(ctx) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${API_PREFIX}/oa${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return jsonResponse(await handler(request))
      } catch (error) {
        return errorResponse(error)
      }
    },
  }), `juscite-cases: ${API_PREFIX}/oa${path}`)
}

function registerOaLookupTool(ctx, deps, oaWorkflow) {
  if (typeof deps.defineTool !== 'function' || !ctx.tools?.register) return
  const tool = deps.defineTool({
    name: 'oa_lookup',
    description: '只读查询律所 OA 案号对应 GUID 候选或利冲候选（不会建卷、不修改合同、不提交外部系统）。',
    parameters: {
      action: { type: 'string', description: 'lookup-case-guid 或 conflict-check' },
      caseNo: { type: 'string', description: 'OA 案号' },
      query: { type: 'string', description: '利冲检索词' },
      site: { type: 'string', description: 'OA 站点标识' },
      caseId: { type: 'string', description: '案件 ID' },
      retainerId: { type: 'string', description: '委托合同 ID' },
    },
    execute: async (input = {}) => oaWorkflow.preview({
      action: input.action === 'conflict-check' ? 'conflict-check' : 'lookup-case-guid',
      caseNo: input.caseNo, query: input.query, site: input.site, caseId: input.caseId, retainerId: input.retainerId,
    }),
  })
  ctx.effect(() => ctx.tools.register(tool), 'juscite-cases: tool oa_lookup')
}

export function mountOa(ctx, registry, deps = {}) {
  ensureOaSchema(registry.cases.db)
  const route = makeOaRoute(ctx)
  const oaWorkflow = deps.oaService || createOaService({
    db: registry.cases.db, registry, dataDir: deps.dataDir, keychain: deps.keychain || ctx.keychain,
    defaultSiteConfig: deps.siteConfig || null, allowedAttachmentRoots: deps.allowedAttachmentRoots || null,
    cliScriptPath: deps.cliScriptPath || null, pythonBin: deps.pythonBin || null,
    maxConcurrent: deps.maxConcurrent ?? 2, maxQueue: deps.maxQueue ?? 16,
  })
  const jobFilterFromReq = (req) => {
    const sp = queryOf(req)
    return { caseId: sp.get('caseId') || undefined, retainerId: sp.get('retainerId') || undefined, status: sp.get('status') || undefined }
  }

  route('/preview', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    if (b && !Array.isArray(b.rows) && b.action) return oaWorkflow.preview(b)
    return previewOaWorkbook(registry, b.rows || [], { fileName: b.fileName, fileSha256: b.fileSha256, site: b.site, account: b.account })
  })
  route('/confirm', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    return confirmOaImport(registry, {
      sessionId: b.sessionId, expectedFileSha: b.expectedFileSha || '',
      cancelAfter: Number.isInteger(b.cancelAfter) ? b.cancelAfter : -1,
      config: b.config || deps.config || null, transport: deps.transport || null, conflictScan: deps.conflictScan || null,
    })
  })
  route('/session', ['GET', 'HEAD'], (req) => getOaSession(registry, queryOf(req).get('id')))
  route('/cancel', ['POST'], async (req) => cancelOaSession(registry, (await readJsonBody(req)).sessionId))
  route('/retry', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    return confirmOaImport(registry, {
      sessionId: b.sessionId,
      config: b.config || deps.config || null, transport: deps.transport || null, conflictScan: deps.conflictScan || null, onlyRetry: true,
    })
  })
  route('/jobs', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') return oaWorkflow.createJob(await readJsonBody(req))
    const id = queryOf(req).get('id')
    return id ? oaWorkflow.getJob(id) : oaWorkflow.listJobs(jobFilterFromReq(req))
  })
  route('/jobs/list', ['GET', 'HEAD'], (req) => oaWorkflow.listJobs(jobFilterFromReq(req)))
  route('/jobs/confirm', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    return oaWorkflow.confirmJob(b.id || b.jobId, b)
  })
  route('/jobs/cancel', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    return oaWorkflow.cancelJob(b.id || b.jobId)
  })
  ctx.effect(() => () => { oaWorkflow.close() }, 'juscite-cases: oa workflow dispose')
  registerOaLookupTool(ctx, deps, oaWorkflow)
  return oaWorkflow
}
