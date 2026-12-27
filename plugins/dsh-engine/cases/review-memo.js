/**
 * 阅卷页卡只读消费端（P01-W03；U0364，来源=copy_adapt 综合适配）。
 *
 * 来源登记（许可证义务第 2 条）：CaseWorkspace `src/lib/api.ts`（20261206_克隆，
 * PolyForm-Noncommercial-1.0.0，许可全文随包复制为
 * `plugins/dsh-engine/workspace/LICENSE-upstream.txt`；不得标 MIT 或其他宽许可）
 * ——按卷读页卡覆盖、缺页定位、显式启动成稿（不自动跑）的消费端语义；原端点
 * invoke 改为本机回接。本文件为转写适配件（非逐字节复制），算法语义按施工单
 * U0364 差异综合：页卡/笔录列实际覆盖 N/M 与缺页定位、冲突时展示材料版本与已
 * 覆盖页、无法确定的阈值/分类候选留律师确认。
 *
 * 跨插件消费（DSH-REAL-01）：只取 `cases/leads.js:16-28` businessRequest 纯运输段
 * 的本机回接写法读 workspace 材料作业公开状态（不含正文）；探针/同进程场景可注入
 * materialJobs 直读（pageState）。不复制 leads 业务，不另起 pipeline/队列/文书引擎；
 * 成稿块装配走既有 Office docx_worker（集成验收接线），本叶子只做只读消费与显式启动。
 *
 * @module @juscite/dsh-cases/review-memo
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { reject } from './communication.js'
// P13-W52（U0367）：字段纪律面所需——created_by 走 W51 同款 access/status 回环；
// caseId 经 registry 路径守卫；工具沿 DSH-REAL-01 的 defineTool→ctx.tools.register。
import { businessRequest } from './leads.js'
import { assertSafeCaseId } from './registry.js'
import { jsonResponse } from './lib/shared.js'
import { dispatchMemoAction } from './lib/analysis/misc-review-memo-worker.js'

/** 由作业公开 dto 投影卷页卡（覆盖 N/M、缺页定位、来源版本；不含正文）。 */
function projectVolumes(job, caseId, wanted) {
  if (!job) return { caseId, job: null, volumes: [], coverage: { covered: 0, total: 0 } }
  const items = (job.items ?? []).filter((item) => wanted.size === 0 || wanted.has(String(item.materialId)))
  const volumes = items.map((item) => {
    const pages = item.pages ?? []
    const covered = pages.filter((row) => row.source === 'text-layer' || row.source === 'ocr').map((row) => row.page)
    const missing = pages.filter((row) => row.source === 'missing').map((row) => row.page)
    return {
      materialId: item.materialId, name: item.name, status: item.status,
      pageCount: pages.length, covered, missing,
      missingLocate: missing.map((page) => `${item.name} 第 ${page} 页`),
      sourceRevision: item.revision ?? '', chars: item.chars ?? 0,
      cards: pages.map((row) => ({ page: row.page, source: row.source })),
    }
  })
  return {
    caseId, job: { id: job.id, status: job.status, generation: job.generation }, volumes,
    coverage: { covered: volumes.reduce((s, v) => s + v.covered.length, 0), total: volumes.reduce((s, v) => s + v.pageCount, 0) },
  }
}

/**
 * 挂阅卷只读路由。
 * @param {object} ctx - cases 插件注册上下文。
 * @param {{ materialJobs?: { pageState(caseId: string, materialIds?: string[]): object },
 *     businessRequest?: typeof import('./leads.js').businessRequest }} [options]
 */
export function mountReviewMemoRoutes(ctx, options = {}) {
  const pageState = async (caseId, wanted, headers) => {
    if (options.materialJobs) return options.materialJobs.pageState(caseId, [...wanted])
    const transport = options.businessRequest ?? (await import('./leads.js')).businessRequest
    const listing = await transport('/api/juscite-workspace/materials/jobs?caseId=' + encodeURIComponent(caseId), undefined, headers)
    return projectVolumes((listing.jobs ?? [])[0] ?? null, caseId, wanted)
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/review-memo', methods: ['GET', 'HEAD', 'POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url)
        if (request.method === 'POST') {
          // 仅显式启动成稿：只做快照准备，不自动跑任何解析/模型/文书装配
          const body = (await request.json()) ?? {}
          const caseId = String(body.caseId ?? url.searchParams.get('caseId') ?? '').trim()
          if (!caseId) return jsonResponse({ ok: false, error: '缺少案件 id' }, 400)
          const wanted = new Set((Array.isArray(body.materialIds) ? body.materialIds : []).map(String))
          const state = await pageState(caseId, wanted, request.headers)
          return jsonResponse({
            ok: true, started: true, autoRun: false,
            compose: { status: 'prepared', message: '成稿为显式启动；本次仅准备快照，未运行解析、模型或文书装配。' },
            snapshot: { coverage: state.coverage, volumes: state.volumes, missingLocate: state.volumes.flatMap((v) => v.missingLocate) },
          })
        }
        const caseId = String(url.searchParams.get('caseId') ?? '').trim()
        if (!caseId) return jsonResponse({ ok: false, error: '缺少案件 id' }, 400)
        const wanted = new Set((url.searchParams.get('pageCards') ?? '').split(',').map((v) => v.trim()).filter(Boolean))
        return jsonResponse({ ok: true, ...(await pageState(caseId, wanted, request.headers)) })
      } catch (error) {
        return jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), 'juscite-cases: /api/juscite-cases/review-memo')
}

const volumeIdentity = (row) => JSON.stringify([row.volume, row.materialId])
const pageKey = (row) => JSON.stringify([volumeIdentity(row), row.revision, row.page])

function collectExpectedManifest(task, live, ctx) {
  const volumes = live?.volumes ?? []
  let stale = !task.caseId || live?.caseId !== task.caseId
  if (stale) ctx.problem('memo_case_changed')
  for (const source of task.volumes ?? []) {
    const { materialId, volume, revision } = source
    const kind = source.type?.trim()
    const type = !kind || /^(?:unknown|未分类|未知)$/i.test(kind) ? 'unclassified' : kind
    const ref = { materialId, volume, revision, type }
    const actual = volumes.filter((v) => volumeIdentity(v) === volumeIdentity(source))
    if (!materialId || volume == null || !revision || actual.length !== 1 || actual[0].revision !== revision) {
      stale = true; ctx.problem('memo_source_changed', ref)
    }
    ctx.types.add(type)
    if (type === 'unclassified') ctx.problem('memo_unclassified', ref)
    if (!source.pages?.length) ctx.problem('memo_no_pages', ref)
    for (const entry of source.pages ?? []) {
      const page = typeof entry === 'number' ? entry : entry.page
      const row = { ...ref, page }, id = pageKey(row)
      if (!Number.isSafeInteger(page) || page < 1 || ctx.expected.has(id)) { ctx.problem('memo_manifest_invalid', row); continue }
      ctx.expected.set(id, row)
      if (entry.source === 'missing' || entry.failed) { ctx.unread.add(id); ctx.problem('memo_unread', row) }
      else if (entry.blank === true) ctx.blank.add(id)
    }
  }
  if (!ctx.expected.size) ctx.problem('memo_empty')
  return stale
}

/**
 * Compare frozen page identities with actual output references. A reference is
 * {volume, materialId, revision, page, type}; never infer it from block text.
 * The caller supplies live volumes after checking access and original versions.
 */
export function checkMemoCoverage(task, blocks, live) {
  const failures = []
  const ctx = { expected: new Map(), seen: new Set(), blank: new Set(), unread: new Set(), types: new Set(), matched: new Set(), problem: (code, ref) => failures.push({ code, ...ref }) }
  const stale = collectExpectedManifest(task, live, ctx)
  for (const block of blocks) {
    if (!task.outputRevision || block.outputRevision !== task.outputRevision || block.caseId !== task.caseId) { ctx.problem('memo_output_mismatch'); continue }
    if (block.failed || !block.sources?.length) { ctx.problem('memo_block_missing'); continue }
    for (const origin of block.sources) {
      const id = pageKey(origin), row = ctx.expected.get(id)
      if (!row) { ctx.problem('memo_unknown_reference'); continue }
      if (ctx.seen.has(id)) { ctx.problem('memo_duplicate', row); continue }
      if (ctx.blank.has(id) || ctx.unread.has(id)) { ctx.problem('memo_invalid_reference', row); continue }
      ctx.seen.add(id)
      if (row.type !== origin.type) ctx.problem('memo_type_mismatch', row)
      else if (row.type !== 'unclassified') ctx.matched.add(row.type)
    }
  }
  const missing = [...ctx.expected].filter(([id]) => !ctx.seen.has(id) && !ctx.blank.has(id)).map(([, row]) => row)
  for (const row of missing) ctx.problem('memo_missing', row)
  const missingTypes = [...ctx.types].filter((type) => !ctx.matched.has(type))
  for (const type of missingTypes) ctx.problem('memo_type_missing', { type })
  return {
    pageCoverage: { expected: ctx.expected.size, covered: ctx.seen.size, blank: ctx.blank.size, unread: ctx.unread.size, missing },
    typeCoverage: { expected: ctx.types.size, covered: ctx.matched.size, missing: missingTypes },
    failures, stale, status: stale ? 'stale' : failures.length ? 'partial' : 'complete',
    semanticVerification: 'not_checked',
  }
}

export function createReviewMemoService(ctx, { comms, materialPages, defineTool: defineToolFn }) {
  const { db, access } = comms
  db.exec(`CREATE TABLE IF NOT EXISTS review_memo_tasks(id TEXT PRIMARY KEY,case_id TEXT,owner TEXT,state TEXT,metadata TEXT,created INTEGER);
    CREATE TABLE IF NOT EXISTS review_memo_blocks(task_id TEXT,material_id TEXT,data TEXT,PRIMARY KEY(task_id,material_id));
    UPDATE review_memo_tasks SET state='paused' WHERE state IN ('running','pausing','assembling')`)
  const st = { db, access, comms, materialPages, workers: new Map(), closing: false, checkMemoCoverage }
  const dispatch = (q, actor, signal) => dispatchMemoAction(st, q, actor, signal)
  comms.route('/review-memo/tasks', 'POST', dispatch)
  ctx.tools.register(defineToolFn({
    name: 'review_memo_status', description: '只读当前已授权案件的阅卷任务进度和缺口。', policy: 'on-request',
    parameters: { caseId: { type: 'string', required: true }, id: { type: 'string', required: true } },
    execute: ({ caseId, id }, exec) => access.asActor(exec.signal, async (actor) => {
      const { task } = await dispatch({ caseId, id, action: 'status' }, actor, exec.signal)
      return { id, status: task.status, completed: task.completed, coverage: task.coverage }
    }),
  }))
  ctx.effect(() => async () => {
    st.closing = true
    for (const job of st.workers.values()) if (!job.publishing) job.pause = true
    await Promise.all([...st.workers.values()].map((j) => j.finished))
  })
  // P11-W56（A0292）：memo 工具面直调作业模块所需句柄；只加返回值，不改任何行为。
  return { dispatch }
}

// ── P13-W52（U0367）：审查工具字段纪律与台账登记骨架 ──
/** 三工具请求字段闭集（清单外键一律 validation_error 拒绝）。 */
export const REVIEW_MEMO_FIELDS = {
  review_memo_start: ['caseId', 'materialUid', 'pageStart', 'pageEnd', 'volumeIds'],
  classify_rows: ['caseId', 'materialUid', 'pageStart', 'pageEnd', 'volumeIds'],
  refine: ['caseId', 'requestId', 'instruction'],
}

/** body 出现字段清单外的键即拒绝，并列明字段名。 */
export function assertAllowedFields(tool, body) {
  const allowed = REVIEW_MEMO_FIELDS[tool]
  if (!allowed) throw reject('validation_error', `未知审查工具：${tool}`, 400)
  const extra = Object.keys(body ?? {}).filter((key) => !allowed.includes(key))
  if (extra.length) throw reject('validation_error', `工具 ${tool} 不接受额外字段：${extra.join(',')}`, 400)
}

const positiveInt = (value) => Number.isSafeInteger(value) && value >= 1

/** 字段纪律：闭集校验后归一化；返回三工具统一的可登记形状。 */
export function assertReviewMemoFields(tool, body, cases) {
  assertAllowedFields(tool, body)
  if (!body || typeof body !== 'object') throw reject('validation_error', '请提供请求字段', 400)
  const caseId = assertSafeCaseId(body.caseId)
  if (!cases.get(caseId)) throw reject('not_found', '案件不存在', 404)
  if (tool === 'refine') {
    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : ''
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
    if (!requestId) throw reject('validation_error', 'refine 须带已登记的 requestId', 400)
    if (!instruction) throw reject('validation_error', 'refine 须带 instruction（改写要求）', 400)
    return { caseId, requestId, instruction }
  }
  const materialUid = typeof body.materialUid === 'string' ? body.materialUid.trim() : ''
  if (!materialUid) throw reject('validation_error', '须带材料 ID（materialUid）', 400)
  if (!positiveInt(body.pageStart) || !positiveInt(body.pageEnd)) throw reject('validation_error', 'pageStart/pageEnd 须为正整数', 400)
  if (body.pageStart > body.pageEnd) throw reject('validation_error', `页范围倒置：pageStart ${body.pageStart} > pageEnd ${body.pageEnd}（抽样页须如实声明）`, 400)
  if (!Array.isArray(body.volumeIds) || body.volumeIds.some((id) => typeof id !== 'string')) {
    throw reject('validation_error', 'volumeIds 须为字符串数组；空数组=明确「不限卷」', 400)
  }
  return { caseId, materialUid, pageStart: body.pageStart, pageEnd: body.pageEnd, volumeIds: body.volumeIds }
}

/** 挂审查工具三件（字段纪律+台账登记；生成 handler external 归 A0292）。 */
export function mountReviewMemo(ctx, { cases }, { apiRoute } = {}) {
  const register = async (tool, args, exec) => {
    const fields = assertReviewMemoFields(tool, args, cases)
    let createdBy = 'local'
    try {
      const status = await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/status', undefined, ctx.connection.requestHeaders?.() ?? {}, exec?.signal)
      if (status?.authenticated === true && String(status.username ?? '').trim()) createdBy = String(status.username).trim()
    } catch { /* 无 workspace 认证面（本机单人模式）→ 本机身份 */ }
    const row = cases.createAiRequest(tool, { caseId: fields.caseId, targetPath: 'review-memo' })
    cases.db.prepare('UPDATE case_ai_requests SET result=? WHERE id=?').run(JSON.stringify({ createdBy, tool, request: fields }), row.id)
    if (tool === 'refine') return { requestId: row.id, registered: true, createdBy }
    return {
      requestId: row.id, registered: true, coverage: 'pages', pageStart: fields.pageStart, pageEnd: fields.pageEnd,
      ...(fields.volumeIds.length ? { volumeIds: fields.volumeIds } : { explicitUnboundedVolumes: true }),
    }
  }
  const pageFields = {
    caseId: { type: 'string', required: true }, materialUid: { type: 'string', required: true },
    pageStart: { type: 'integer', required: true }, pageEnd: { type: 'integer', required: true }, volumeIds: { type: 'array' },
  }
  ctx.tools.register(defineTool({
    name: 'review_memo_start', policy: 'on-request',
    description: '登记阅卷起稿请求（字段纪律校验+台账登记；抽样页如实回显，不冒充全文；本面不生成正文）。',
    parameters: pageFields, execute: (args, exec) => register('review_memo_start', args, exec),
  }))
  ctx.tools.register(defineTool({
    name: 'classify_rows', policy: 'on-request',
    description: '登记材料行分类预览（只记 pending 台账行，零材料写入；实际采纳须律师经复核写点确认）。',
    parameters: pageFields, execute: (args, exec) => register('classify_rows', args, exec),
  }))
  ctx.tools.register(defineTool({
    name: 'refine', policy: 'on-request',
    description: '登记对已预览产物的改写要求（字段纪律校验+台账登记，不改材料）。',
    parameters: { caseId: { type: 'string', required: true }, requestId: { type: 'string', required: true }, instruction: { type: 'string', required: true } },
    execute: (args, exec) => register('refine', args, exec),
  }))
}
