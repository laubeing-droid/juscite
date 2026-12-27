/**
 * P06-W06 抽取工程：字段集/数据格/迭代编排/人工复核服务入口与路由/工具挂载。
 */
import { str, nowIso } from './shared/utils.js'
import { MANUAL_DATA_TYPES, validateManualValue } from './extracts-manual.mjs'
import {
  EXTRACT_AXES, DEFAULT_TASK_NAME, ensureExtractTables, extractError,
  countCells, createExtractStore,
} from './extracts/schema.js'
import { saveRecordOp, startCellOp, cancelRunOp, executeRunOp, retryCellOp } from './extracts/runner.js'
import {
  createFieldsetOp, updateFieldsetOp, createRunOp, extractDetailOp, listRunsOp,
  cloneExtractRunOp, reviewDatacellOp, setManualValueOp,
} from './extracts/review.js'

export { MANUAL_DATA_TYPES, validateManualValue, EXTRACT_AXES, DEFAULT_TASK_NAME, ensureExtractTables }

const POLL_TIMEOUT_MS = 10 * 60 * 1000
const queryOf = request => Object.fromEntries(new URL(request.url).searchParams)

/** 字段集/运行/数据格服务。 */
export function createExtractsService({
  db, docs, docx = null, http = null, authorize = null,
  poll = 50, turnTimeoutMs = POLL_TIMEOUT_MS, now = nowIso,
} = {}) {
  if (!db) throw new Error('createExtractsService: db required')
  ensureExtractTables(db)
  const store = createExtractStore({ db, docs, docx, http, authorize, poll, turnTimeoutMs, now })
  const extractDetail = (runId, options = {}) => extractDetailOp(store, runId, options)
  const runExtract = (runId, options = {}) => {
    const id = str(runId)
    if (!id) return Promise.reject(extractError('run_required', '缺少 runId'))
    if (options.background) { executeRunOp(store, extractDetail, id, options).catch(() => {}); return Promise.resolve({ started: true, runId: id }) }
    return executeRunOp(store, extractDetail, id, options)
  }
  return {
    createFieldset: (input = {}) => createFieldsetOp(store, input),
    updateFieldset: (id, input = {}) => updateFieldsetOp(store, id, input),
    listFieldsets: () => db.prepare('SELECT id FROM doc_extract_fieldsets ORDER BY created_at, id').all().map(r => store.fieldsetOf(r.id)).filter(Boolean),
    createRun: (input = {}) => createRunOp(store, input),
    listRuns: (options = {}) => listRunsOp(store, options),
    extractDetail,
    runExtract,
    startCell: (cellId, options = {}) => startCellOp(store, cellId, options),
    saveRecord: (cellId, record = {}) => saveRecordOp(store, cellId, record),
    cancelRun: (runId, options = {}) => cancelRunOp(store, extractDetail, runId, options),
    retryCell: (cellId, options = {}) => retryCellOp(store, extractDetail, cellId, options),
    cloneExtractRun: (input = {}) => cloneExtractRunOp(store, runExtract, input),
    reviewDatacell: (cellId, action, payload = {}, options = {}) => reviewDatacellOp(store, cellId, action, payload, options),
    setManualValue: (payload = {}, options = {}) => setManualValueOp(store, payload, options),
    validateManualValue,
    _internal: { db, runRow: store.runRow, cellRow: store.cellRow, countCells, settleRun: store.settleRun },
  }
}

function mountExtractRunRoutes({ apiRoute, json, service }) {
  apiRoute('/extracts/runs', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const q = queryOf(request)
      return json({ ok: true, runs: service.listRuns({ fieldsetId: q.fieldsetId ?? q.fieldset_id ?? '', limit: q.limit !== undefined ? Number(q.limit) : undefined }) })
    }
    const body = (await request.json()) ?? {}, created = service.createRun(body)
    if (body.autoStart !== false) service.runExtract(created.id, { background: true }).catch(() => {})
    return json({ ok: true, run: service.extractDetail(created.id) })
  })
  apiRoute('/extracts/runs/item', ['GET', 'HEAD'], async request => {
    const q = queryOf(request), runId = str(q.id ?? q.runId)
    if (!runId) throw extractError('run_required', '缺少 runId', 400)
    return json({ ok: true, run: service.extractDetail(runId, { signal: request.signal }) })
  })
  apiRoute('/extracts/runs/clone', ['POST'], async request => json({ ok: true, ...service.cloneExtractRun((await request.json()) ?? {}) }))
  apiRoute('/extracts/runs/cancel', ['POST'], async request => {
    const body = (await request.json()) ?? {}, runId = str(body.runId ?? body.id)
    if (!runId) throw extractError('run_required', '缺少 runId', 400)
    return json({ ok: true, ...(await service.cancelRun(runId, { reason: body.reason })) })
  })
  apiRoute('/extracts/runs/resume', ['POST'], async request => {
    const body = (await request.json()) ?? {}, runId = str(body.runId ?? body.id)
    if (!runId) throw extractError('run_required', '缺少 runId', 400)
    if (!service.extractDetail(runId)) throw extractError('run_not_found', `抽取运行不存在: ${runId}`, 404)
    const started = await service.runExtract(runId, { background: true })
    return json({ ok: true, started: Boolean(started?.started), run: service.extractDetail(runId) })
  })
}

/** 挂载抽取 HTTP 面（挂载在 docs apply 的 apiRoute 上）。 */
export function mountExtracts({ apiRoute, json, service }) {
  apiRoute('/extracts/fieldsets', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method === 'GET' || request.method === 'HEAD') return json({ ok: true, fieldsets: service.listFieldsets() })
    const body = (await request.json()) ?? {}
    return json({ ok: true, fieldset: body.id ? service.updateFieldset(body.id, body) : service.createFieldset(body) })
  })
  mountExtractRunRoutes({ apiRoute, json, service })
  apiRoute('/extracts/cells/review', ['POST'], async request => {
    const body = (await request.json()) ?? {}, cellId = str(body.cellId ?? body.id)
    if (!cellId) throw extractError('cell_required', '缺少 cellId', 400)
    return json({ ok: true, cell: await service.reviewDatacell(cellId, body.action, body, { signal: request.signal }) })
  })
  apiRoute('/extracts/cells/manual', ['POST'], async request =>
    json({ ok: true, cell: await service.setManualValue((await request.json()) ?? {}, { signal: request.signal }) }))
  apiRoute('/extracts/cells/retry', ['POST'], async request => {
    const body = (await request.json()) ?? {}, cellId = str(body.cellId ?? body.id)
    if (!cellId) throw extractError('cell_required', '缺少 cellId', 400)
    return json({ ok: true, ...(await service.retryCell(cellId, { signal: request.signal })) })
  })
  return service
}

/** 模型工具 extract_run_start / extract_run_status（两处传 exec.signal）。 */
export function registerExtractTools(ctx, { service, defineTool }) {
  ctx.tools.register(defineTool({
    name: 'extract_run_start',
    description: '创建并启动字段集抽取运行（人工列不调模型；模型列走现 Pi 回合逐格产出；结果为候选，不构成律师确认事实）。返回 runId 与 cells 进度。',
    parameters: {
      fieldsetId: { type: 'string', required: true, description: '字段集 id（extracts/fieldsets 创建返回）。' },
      documentIds: { type: 'array', items: { type: 'string' }, required: true, description: '要抽取的文书 id 清单。' },
      name: { type: 'string', description: '可选运行名称。' },
      model: { type: 'string', description: '可选：记录当前 Pi 模型快照（不另开模型连接器）。' },
      autoStart: { type: 'boolean', description: '创建后是否立即启动（默认 true）。' },
    },
    execute: (args, exec) => Promise.resolve().then(() => {
      const created = service.createRun(args ?? {})
      if ((args?.autoStart ?? true) !== false) service.runExtract(created.id, { background: true, signal: exec?.signal })
      return { ok: true, run: service.extractDetail(created.id) }
    }),
    presentCall: () => ({ card: 'generic', title: '启动抽取运行', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'extract_run_status',
    description: '查询抽取运行进度、doc×column 逐格状态/来源/复核记录与计数对账。',
    parameters: { runId: { type: 'string', required: true, description: '抽取运行 id（extract_run_start 返回）。' } },
    execute: (args, exec) => Promise.resolve().then(() => ({ ok: true, run: service.extractDetail(String(args?.runId ?? ''), { signal: exec?.signal }) })),
    presentCall: () => ({ card: 'generic', title: '抽取运行状态', kind: 'read' }),
  }))
}
