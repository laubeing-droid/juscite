// Matrix runs lifecycle operations (create, recover, start, cancel, retry, list) + HTTP routes + extraction tools.
import { nowIso } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { normalizeParagraphInput, planExtractionSteps } from '../upstream/contextgem/extraction.js'
import { validateExtractionOutput, mapRefsToLocalIds } from '../upstream/contextgem/extraction-output.js'
import { matrixError, parseRowJson, extractAssistantText, interruptPiTurn } from './schema.js'
import { normalizeRunConfig } from './models.js'
import { prepareUploadSource, serializeRun, finalizeRunStatus } from './service-sources.js'
import { normalizeStructuredOutput, executeRunOp } from './service-exec.js'

async function recoverStepAttempts(ctx, step, config, manifest) {
  const { db, http } = ctx, meta = parseRowJson(step.prompt_json, {}) ?? {}
  const attempts = db.prepare("SELECT * FROM doc_matrix_attempts WHERE step_id=? AND status='running' ORDER BY attempt_no DESC").all(step.id)
  for (const attempt of attempts) {
    if (attempt.transport !== 'real_turn' || !attempt.thread_id || !attempt.turn_id || typeof http !== 'function') continue
    try {
      const turn = await http(`/v1/threads/${encodeURIComponent(attempt.thread_id)}/turns/${encodeURIComponent(attempt.turn_id)}`, undefined, undefined, undefined)
      if (turn?.status !== 'completed') continue
      const source = (manifest ?? []).find(i => String(i.sourceId) === String(step.source_id)) ?? {}
      const pCount = meta.paragraphCount ?? (source.paragraphs?.length ?? 0), offset = meta.paragraphOffset ?? 0
      const pChunk = (source.paragraphs ?? []).slice(offset, offset + pCount).map((p, i) => normalizeParagraphInput(p, offset + i))
      const params = meta.parameters ?? {}, refsApply = params.addReferences === true && params.dataType !== 'image'
      const itemType = meta.stage === 'aspects' ? 'aspect' : 'concept'
      const validation = validateExtractionOutput({
        extractedItemType: itemType, text: extractAssistantText(turn.items), identifiers: meta.identifiers ?? [],
        concepts: itemType === 'concept' ? (meta.specs ?? []) : [], aspects: itemType === 'aspect' ? (meta.specs ?? []) : [],
        addJustifications: params.addJustifications === true, addReferences: refsApply, referencesApply: refsApply,
        referenceDepth: params.referenceDepth === 'sentences' ? 'sentences' : 'paragraphs',
        paragraphCount: pCount, sentenceCounts: meta.sentenceCounts ?? [], strictStructuredOutput: config.strictStructuredOutput !== false,
      })
      if (!validation.ok) continue
      const mapped = mapRefsToLocalIds({
        extractedItemType: itemType, items: validation.items, specs: meta.specs ?? [],
        sourceId: step.source_id, sourceRevision: step.source_revision, chunkParagraphs: pChunk, chunkImages: [],
        referenceDepth: params.referenceDepth === 'sentences' ? 'sentences' : 'paragraphs',
        addJustifications: params.addJustifications === true, referencesApply: refsApply, aspectId: meta.aspectId ?? null, stage: meta.stage ?? '',
      })
      const structuredOutput = normalizeStructuredOutput(turn.structuredOutput, 'json_text')
      const resultJson = { items: mapped, validation: 'json_validate', structuredOutput, strict: structuredOutput.transport === 'native_schema', transport: 'real_turn', recovered: true, source_id: step.source_id, source_revision: step.source_revision }
      db.prepare("UPDATE doc_matrix_attempts SET status='completed', error_code='', ended_at=? WHERE step_id=? AND attempt_no=?").run(nowIso(), step.id, attempt.attempt_no)
      db.prepare("UPDATE doc_matrix_steps SET status='completed', result_json=?, error_code='' WHERE id=?").run(JSON.stringify(resultJson), step.id)
      return true
    } catch { /* treat as interrupted */ }
  }
  for (const a of attempts) {
    db.prepare("UPDATE doc_matrix_attempts SET status='interrupted', error_code=CASE WHEN error_code='' THEN 'interrupted_on_restart' ELSE error_code END, ended_at=? WHERE step_id=? AND attempt_no=?").run(nowIso(), step.id, a.attempt_no)
  }
  db.prepare("UPDATE doc_matrix_steps SET status='interrupted', error_code='interrupted_on_restart', result_json=? WHERE id=?").run(JSON.stringify({ interrupted: true, reason: 'interrupted_on_restart' }), step.id)
  return false
}

export async function recoverOnceOp(ctx) {
  if (ctx.recoveryPromise) return ctx.recoveryPromise
  ctx.recoveryPromise = (async () => {
    for (const run of ctx.db.prepare("SELECT * FROM doc_matrix_runs WHERE status IN ('running','queued')").all()) {
      if (ctx.activeRuns.has(run.id)) continue
      const config = parseRowJson(run.config_json, {}) ?? {}, manifest = parseRowJson(run.source_manifest_json, []) ?? []
      for (const step of ctx.db.prepare('SELECT * FROM doc_matrix_steps WHERE run_id=? ORDER BY rowid').all(run.id)) {
        if (step.status === 'running') await recoverStepAttempts(ctx, step, config, manifest)
      }
      finalizeRunStatus(ctx, run.id)
    }
  })().catch(() => { ctx.recoveryPromise = null })
  return ctx.recoveryPromise
}

export function createRunOp(ctx, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw matrixError('invalid_request', '请求体必须为对象', 400)
  const rawConfig = input.config && typeof input.config === 'object' && !Array.isArray(input.config) ? input.config : input
  const normalized = normalizeRunConfig(rawConfig, input, ctx.catalogResolver(), { preferences: ctx.taskPreferences?.all?.() ?? {} })
  const runId = newId('mrow'), createdAt = nowIso()
  normalized.sources = normalized.sources.map(source => prepareUploadSource(ctx.docs, source, runId))
  let plannedSources
  try {
    plannedSources = normalized.sources.map(source => ({
      source, plans: ((source.paragraphs?.length ?? 0) > 0 || (source.images?.length ?? 0) > 0) ? planExtractionSteps({ source, config: normalized.config }).plans : [],
    }))
  } catch (error) {
    if (error?.docsStatus) throw error
    throw matrixError(error?.code || 'invalid_source', error?.message || '来源无法按配置分片', 400)
  }
  ctx.db.exec('BEGIN IMMEDIATE')
  try {
    ctx.db.prepare('INSERT INTO doc_matrix_runs(id,case_id,workflow_id,workflow_revision,config_json,source_manifest_json,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(runId, normalized.caseId, normalized.workflowId, normalized.workflowRevision, JSON.stringify(normalized.config), JSON.stringify(normalized.sources), 'queued', 1, createdAt, createdAt)
    for (const { source, plans } of plannedSources) {
      for (const plan of plans) {
        const aspectMeta = plan.aspectId ? (normalized.config.aspects ?? []).find(a => a.id === plan.aspectId) : null
        const meta = {
          stage: plan.stage, aspectId: plan.aspectId ?? null, dataType: plan.dataType ?? 'text', chunkNo: plan.chunkNo, groupNo: plan.groupNo,
          identifiers: plan.identifiers ?? [], specs: plan.specs ?? [], parameters: plan.parameters ?? {},
          extractionLevel: plan.extractionLevel ?? '', pendingAspect: plan.pendingAspect ?? null,
          paragraphOffset: plan.paragraphOffset ?? 0, paragraphCount: plan.paragraphCount ?? 0, sentenceCounts: plan.sentenceCounts ?? [], imageCount: plan.imageCount ?? 0,
          aspectMeta: aspectMeta ? { id: aspectMeta.id, name: aspectMeta.name, description: aspectMeta.description } : null,
        }
        const stepId = `${runId}::${encodeURIComponent(String(source.sourceId))}::${source.sourceRevision}::${plan.groupNo}::${plan.chunkNo}`
        ctx.db.prepare("INSERT INTO doc_matrix_steps(id,run_id,source_id,source_revision,group_no,chunk_no,role,column_ids_json,prompt_json,status,result_json,error_code) VALUES(?,?,?,?,?,?,?,?,?,'queued','null','')")
          .run(stepId, runId, String(source.sourceId), Number(source.sourceRevision), plan.groupNo, plan.chunkNo, plan.role ?? '', JSON.stringify(plan.columnIds ?? []), JSON.stringify(meta))
      }
    }
    ctx.db.exec('COMMIT')
  } catch (error) { try { ctx.db.exec('ROLLBACK') } catch {}; throw error }
  return { ok: true, run: serializeRun(ctx, runId) }
}

export function launchRunOp(ctx, runId, options = {}) {
  if (ctx.activeRuns.has(runId)) return ctx.activeRuns.get(runId).promise
  const controller = new AbortController()
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', () => controller.abort(), { once: true })
  }
  ctx.db.prepare("UPDATE doc_matrix_runs SET status='running', updated_at=? WHERE id=?").run(nowIso(), runId)
  const promise = executeRunOp(ctx, runId, controller)
  ctx.activeRuns.set(runId, { controller, promise })
  return promise
}

export async function startRunOp(ctx, runId, options = {}) {
  if (options.background) {
    if (!ctx.db.prepare('SELECT id FROM doc_matrix_runs WHERE id=?').get(String(runId ?? ''))) throw matrixError('run_not_found', '矩阵作业不存在', 404)
    launchRunOp(ctx, runId, options)
    return serializeRun(ctx, runId)
  }
  await recoverOnceOp(ctx)
  if (!ctx.db.prepare('SELECT id FROM doc_matrix_runs WHERE id=?').get(String(runId ?? ''))) throw matrixError('run_not_found', '矩阵作业不存在', 404)
  const active = ctx.activeRuns.get(runId)
  if (active) { await active.promise; return serializeRun(ctx, runId) }
  const queued = ctx.db.prepare("SELECT count(*) AS n FROM doc_matrix_steps WHERE run_id=? AND status='queued'").get(runId).n
  if (queued > 0) await launchRunOp(ctx, runId, options)
  else if (ctx.db.prepare('SELECT count(*) AS n FROM doc_matrix_steps WHERE run_id=?').get(runId).n === 0) finalizeRunStatus(ctx, runId)
  return serializeRun(ctx, runId)
}

export async function cancelRunOp(ctx, runId) {
  await recoverOnceOp(ctx)
  const row = ctx.db.prepare('SELECT * FROM doc_matrix_runs WHERE id=?').get(String(runId ?? ''))
  if (!row) throw matrixError('run_not_found', '矩阵作业不存在', 404)
  const active = ctx.activeRuns.get(runId)
  const runningAttempts = ctx.db.prepare(`SELECT a.* FROM doc_matrix_attempts a JOIN doc_matrix_steps s ON s.id=a.step_id
    WHERE s.run_id=? AND a.status='running' AND a.thread_id<>'' AND a.turn_id<>''`).all(runId)
  const cancelled = Boolean(active)
  if (active) active.controller.abort()
  const interrupted = []
  for (const a of runningAttempts) {
    try {
      const ok = await interruptPiTurn(ctx.http, a.thread_id, a.turn_id, 'user-stop')
      interrupted.push(ok ? { stepId: a.step_id, attemptNo: a.attempt_no, ok: true } : { stepId: a.step_id, attemptNo: a.attempt_no, ok: false, errorCode: 'http_unavailable' })
    } catch (error) { interrupted.push({ stepId: a.step_id, attemptNo: a.attempt_no, ok: false, errorCode: error?.code ?? 'interrupt_failed' }) }
  }
  if (active) { try { await active.promise } catch {} }
  ctx.db.prepare("UPDATE doc_matrix_steps SET status='cancelled', error_code='cancelled' WHERE run_id=? AND status='queued'").run(runId)
  if (cancelled || ['running', 'queued'].includes(row.status)) ctx.db.prepare("UPDATE doc_matrix_runs SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), runId)
  finalizeRunStatus(ctx, runId)
  if (cancelled) ctx.db.prepare("UPDATE doc_matrix_runs SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), runId)
  return { run: serializeRun(ctx, runId), cancelled, interrupted }
}

export async function retryStepOp(ctx, runIdOrStepId, stepId, options = {}) {
  await recoverOnceOp(ctx)
  let runId = String(runIdOrStepId ?? ''), targetStepId = stepId ? String(stepId) : null
  if (!targetStepId) {
    const direct = ctx.db.prepare('SELECT * FROM doc_matrix_steps WHERE id=?').get(runId)
    if (direct) { targetStepId = direct.id; runId = direct.run_id }
  }
  if (!ctx.db.prepare('SELECT id FROM doc_matrix_runs WHERE id=?').get(runId)) throw matrixError('run_not_found', '矩阵作业不存在', 404)
  const allSteps = ctx.db.prepare('SELECT * FROM doc_matrix_steps WHERE run_id=? ORDER BY rowid').all(runId)
  const depOk = step => {
    const meta = parseRowJson(step.prompt_json, {}) ?? {}
    if (meta.stage !== 'aspect_concepts' || !meta.aspectId) return false
    return allSteps.some(c => {
      const m = parseRowJson(c.prompt_json, {}) ?? {}
      return m.stage === 'aspects' && m.aspectId === meta.aspectId && c.source_id === step.source_id && c.source_revision === step.source_revision && c.status === 'completed'
    })
  }
  let candidates
  if (targetStepId) {
    const step = allSteps.find(i => i.id === targetStepId)
    if (!step) throw matrixError('step_not_found', '矩阵步骤不存在', 404)
    if (step.status === 'completed') throw matrixError('step_not_retryable', '已完成的步骤不重跑', 409)
    if (!['failed', 'interrupted', 'cancelled', 'queued', 'skipped'].includes(step.status)) throw matrixError('step_not_retryable', `步骤状态 ${step.status} 不可重试`, 409)
    if (step.status === 'skipped' && !depOk(step)) throw matrixError('step_not_retryable', '依赖主题未成功，跳过步骤不可单独重试', 409)
    candidates = [step]
  } else {
    candidates = allSteps.filter(s => ['failed', 'interrupted', 'cancelled'].includes(s.status))
    if (!candidates.length) candidates = allSteps.filter(s => s.status === 'skipped' && depOk(s))
    if (!candidates.length) candidates = allSteps.filter(s => s.status === 'queued')
  }
  if (!candidates.length) return { ok: true, retried: [], run: serializeRun(ctx, runId) }
  const resetIds = new Set()
  for (const step of candidates) {
    const meta = parseRowJson(step.prompt_json, {}) ?? {}
    ctx.db.prepare("UPDATE doc_matrix_steps SET status='queued', error_code='', result_json='null' WHERE id=?").run(step.id)
    resetIds.add(step.id)
    if (meta.stage === 'aspects') {
      for (const dep of allSteps) {
        const dm = parseRowJson(dep.prompt_json, {}) ?? {}
        if (dm.stage === 'aspect_concepts' && dm.aspectId === meta.aspectId && dep.source_id === step.source_id && dep.source_revision === step.source_revision && dep.status === 'skipped') {
          ctx.db.prepare("UPDATE doc_matrix_steps SET status='queued', error_code='', result_json='null' WHERE id=?").run(dep.id)
          resetIds.add(dep.id)
        }
      }
    }
  }
  return { ok: true, retried: [...resetIds], run: await startRunOp(ctx, runId, options) }
}

export async function listRunsOp(ctx, options = {}) {
  await recoverOnceOp(ctx)
  const rows = ctx.db.prepare('SELECT * FROM doc_matrix_runs ORDER BY created_at DESC, rowid DESC').all()
  const filtered = options.caseId ? rows.filter(r => String(r.case_id) === String(options.caseId)) : rows
  const limit = Number.isSafeInteger(options.limit) && options.limit > 0 ? options.limit : 100
  return filtered.slice(0, limit).map(row => {
    const steps = ctx.db.prepare('SELECT status FROM doc_matrix_steps WHERE run_id=?').all(row.id)
    const counts = {}
    for (const s of steps) counts[s.status] = (counts[s.status] ?? 0) + 1
    return {
      id: row.id, caseId: row.case_id, workflowId: row.workflow_id, workflowRevision: row.workflow_revision,
      status: row.status, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
      coverage: { totalSteps: steps.length, ...counts },
    }
  })
}

export function mountMatrixRuns({ apiRoute, json, service }) {
  apiRoute('/matrix/runs', ['GET', 'HEAD', 'POST'], async req => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const q = Object.fromEntries(new URL(req.url).searchParams)
      return json({ ok: true, runs: await service.listRuns({ caseId: q.caseId ?? q.case_id ?? '', limit: q.limit !== undefined ? Number(q.limit) : undefined }) })
    }
    const body = (await req.json()) ?? {}, created = service.createRun(body)
    if (body.autoStart !== false) service.startRun(created.run.id, { background: true }).catch(() => {})
    return json({ ok: true, run: await service.getRun(created.run.id) }, 200)
  })
  apiRoute('/matrix/runs/item', ['GET', 'HEAD'], async req => {
    const q = Object.fromEntries(new URL(req.url).searchParams), runId = String(q.id ?? q.runId ?? '').trim()
    if (!runId) throw matrixError('invalid_request', '缺少 runId', 400)
    return json({ ok: true, run: await service.getRun(runId) })
  })
  apiRoute('/matrix/runs/cancel', ['POST'], async req => {
    const body = (await req.json()) ?? {}, runId = String(body.runId ?? body.id ?? '').trim()
    if (!runId) throw matrixError('invalid_request', '缺少 runId', 400)
    const res = await service.cancelRun(runId)
    return json({ ok: true, cancelled: res.cancelled, interrupted: res.interrupted, run: res.run })
  })
  apiRoute('/matrix/steps/retry', ['POST'], async req => {
    const body = (await req.json()) ?? {}, runId = String(body.runId ?? body.id ?? '').trim()
    if (!runId) throw matrixError('invalid_request', '缺少 runId', 400)
    const res = await service.retryStep(runId, body.stepId ? String(body.stepId) : undefined, {})
    return json({ ok: true, retried: res.retried, run: res.run })
  })
  apiRoute('/matrix/uploads/original', ['GET', 'HEAD'], async req => {
    const q = new URL(req.url).searchParams
    const res = service.getSourceOriginal({ runId: q.get('runId') ?? q.get('id') ?? '', sourceId: q.get('sourceId') ?? '', revision: q.get('revision') ?? undefined })
    const filename = String(res.fileName).replace(/[^\w.\-]+/g, '_') || 'original'
    return new Response(res.bytes, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store' } })
  })
  apiRoute('/matrix/uploads/preview', ['POST'], async req => {
    const res = service.recordSourcePreview((await req.json()) ?? {})
    return json(res.ok ? res : { ...res, reason_code: res.code }, res.ok ? 200 : 400)
  })
  return service
}

export function registerMatrixTools(ctx, { service, defineTool }) {
  ctx.tools.register(defineTool({
    name: 'matrix_extract_run',
    description: '启动多文档矩阵抽取作业（ContextGem 编排：主题→主题概念→文档概念；文本走共享 modelText.complete，图像或显式业务工具走真实 Pi 回合；主模型失败按固定回退链换备用模型）。返回 runId 与步骤/尝试状态；结果仅为候选，不构成法律意见。',
    parameters: {
      caseId: { type: 'string', description: '可选关联案件 id。' },
      workflowId: { type: 'string', description: '作业类型标识（默认 contextgem-extract）。' },
      config: { type: 'object', required: true, additionalProperties: true, description: '矩阵配置：modelChain（主/备用模型链）+ aspects（主题列/主题概念）+ concepts（文档概念）+ 分片/语言参数。' },
      sources: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '来源文书清单：[{sourceId, sourceRevision, paragraphs, images?}]。' },
      autoStart: { type: 'boolean', description: '创建后是否立即启动（默认 true）。' },
    },
    execute: (args, exec) => Promise.resolve().then(() => {
      const created = service.createRun(args ?? {})
      if ((args?.autoStart ?? true) !== false) service.startRun(created.run.id, { background: true, signal: exec?.signal }).catch(() => {})
      return service.getRun(created.run.id).then(run => ({ ok: true, run }))
    }),
    presentCall: () => ({ card: 'generic', title: '矩阵抽取作业', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'matrix_extract_status',
    description: '查询多文档矩阵抽取作业的步骤/尝试/用量/覆盖情况与结果（含跳过原因、未核法标记）。',
    parameters: { runId: { type: 'string', required: true, description: '矩阵作业 runId（matrix_extract_run 返回）。' } },
    execute: args => Promise.resolve().then(() => service.getRun(String(args?.runId ?? '')).then(run => ({ ok: true, run }))),
    presentCall: () => ({ card: 'generic', title: '矩阵抽取状态', kind: 'read' }),
  }))
}
