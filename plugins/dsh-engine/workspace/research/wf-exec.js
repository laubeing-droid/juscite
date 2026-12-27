import { randomUUID } from 'node:crypto'
import { appendStepResult, readStepResult } from '../research-record.js'
import { UUID_RE, nowIso, parseJsonSafe, wsFail } from './core-utils.js'
import {
  WORKFLOW_STEPS, WORKFLOW_MATERIAL_TOOLS,
  parseModelJson, mentionToolScope, buildStageTrace, evaluateTaskQuality, claimStage,
} from './workflow-pure.js'
import {
  rowOfRun, rowsOfSteps, stepRow, snapshotRun, updateRun, updateStep, writeManifest,
  freezeMaterials, freezeRoles, stepKeysFor, ensureWorkflowThread, buildStepPrompt,
  verifyResumeIdentity, verifyFrozenSteps, verifyFrozenDocuments,
} from './workflow-db.js'
import { runTurn } from './workflow-turn.js'

function launchWorkflowJob(ctx, runId, caseId, headers) {
  const controller = new AbortController()
  const job = executeRun(ctx, runId, headers, controller.signal)
  ctx.activeRuns.set(runId, { controller, job, caseId })
  job.catch(() => { /* executeRun 内部已收敛 */ })
}

function buildStepContext(row, key, steps, requestInfo, requestText, documents, roles) {
  const draftingIntent = /(写(?:一份|个)?文书|起草|撰写|起稿|生成.*文书)/u.test(requestText)
  const baseTools = key === 'retrieve' && !draftingIntent && requestInfo.scope?.caseMaterials !== false
    ? [...WORKFLOW_MATERIAL_TOOLS] : []
  const mentionScope = key === (steps[0]?.step_key ?? 'retrieve') && !draftingIntent && roles.length > 0
    ? mentionToolScope(requestText, { roles, baseTools })
    : { selectedRoleAssetIds: [], tools: baseTools, route: null }
  const tools = draftingIntent ? [] : mentionScope.tools
  return {
    toolPolicy: tools.length > 0 ? { allow: tools } : 'none',
    mentionScope,
    prompt: buildStepPrompt(row, key, documents),
    inputRefs: documents.map((i) => ({ documentId: i.documentId, revision: i.revision, sha256: i.sha256 })),
    frozenContext: documents.map((i) => ({
      documentId: i.documentId, caseId: i.caseId, title: i.title,
      revision: i.revision, sha256: i.sha256, pages: i.pages, content: i.content,
    })),
  }
}

async function runWorkflowStepTurn(ctx, runId, row, key, step, threadId, stepCtx, requestInfo, requestText, documents, signal) {
  let currentTurnId = step.pi_turn_id || ''
  try {
    const result = await runTurn({
      threadId, title: '研究作业', prompt: stepCtx.prompt,
      clientRequestId: `${runId}:${key}:${Math.max(0, Number(step.revision) - 2)}`,
      toolPolicy: stepCtx.toolPolicy, memoryPolicy: 'none', signal,
      timeoutMs: requestInfo.timeoutMs ?? ctx.timeoutMs, requestHeaders: ctx.requestHeaders,
      onTurn: ({ threadId: tid, turnId }) => {
        currentTurnId = turnId
        updateStep(ctx.db, runId, key, {
          pi_thread_id: tid, pi_turn_id: turnId, state: 'running',
          input_refs_json: JSON.stringify(stepCtx.inputRefs),
          frozen_context_json: JSON.stringify(stepCtx.frozenContext),
        })
        const activeTaskId = rowOfRun(ctx.db, runId)?.task_id
        if (activeTaskId && ctx.sessions?.updateTaskTurn) {
          try { ctx.sessions.updateTaskTurn(activeTaskId, turnId) } catch { /* ignore */ }
        }
        if (stepCtx.mentionScope.selectedRoleAssetIds.length > 0) {
          ctx.delegationContexts.set(`${tid}\n${turnId}`, {
            runId, manifestId: row.manifest_id, message: requestText,
            selectedRoleAssetIds: stepCtx.mentionScope.selectedRoleAssetIds,
            selectedDocumentIds: documents.map((item) => item.documentId),
          })
        }
      },
      onDelta: (text) => { if (!signal?.aborted) updateRun(ctx.db, runId, { draft: text }) },
      onEvent: (entry) => {
        if (!row.raw_record_id) return
        try {
          ctx.recordStore.appendResearchEvent(row.raw_record_id, {
            tool: entry.tool, input: entry.input, output: entry.output,
            isError: entry.isError, callId: entry.callId, turnId: currentTurnId,
          })
        } catch { /* 原始 journal 写失败不阻断步骤收尾 */ }
      },
    })
    return { result, currentTurnId }
  } catch (turnError) {
    return {
      currentTurnId,
      result: {
        threadId, turnId: currentTurnId, text: '', toolEvents: [], approvals: [], modelId: null,
        status: 'failed', error: turnError?.message || String(turnError), code: turnError?.code ?? 'turn_failed',
      },
    }
  }
}

function recordStepOutcome(ctx, runId, key, threadId, currentTurnId, startedAt, result, stepCtx, signal) {
  if (result.status === 'cancelled' || signal?.aborted) {
    if (result.text) updateRun(ctx.db, runId, { draft: result.text })
    updateStep(ctx.db, runId, key, { state: 'cancelled', error: 'cancelled' })
    return { status: 'cancelled' }
  }
  const toolCalls = result.toolEvents.map((e) => ({ tool: e.tool, callId: e.callId, ok: !e.isError }))
  if (result.status !== 'completed') {
    if (result.text) updateRun(ctx.db, runId, { draft: result.text })
    const code = result.code === 'delegate_timeout' ? 'delegate_timeout' : 'turn_failed'
    updateStep(ctx.db, runId, key, { state: 'failed', error: `${code}: ${result.error || '回合未完成'}` })
    try {
      appendStepResult({
        dataDir: ctx.dataDir, runId, stepKey: key,
        result: {
          stepKey: key, state: 'failed', text: result.text || '', raw: result.text || '',
          structured: null, parseError: null, modelRef: result.modelId ?? null,
          toolCalls, usage: result.usage ?? null, startedAt, finishedAt: nowIso(), error: result.error || '回合未完成',
        },
      })
    } catch { /* ignore */ }
    writeManifest(ctx, rowOfRun(ctx.db, runId))
    return { status: 'stop' }
  }
  const parsed = parseModelJson(result.text)
  const stepResult = {
    stepKey: key, state: 'succeeded', text: result.text, raw: result.text,
    structured: parsed.ok ? parsed.value : null, parseError: parsed.ok ? null : 'invalid_json',
    modelRef: result.modelId ?? null, toolCalls, usage: result.usage ?? null, startedAt, finishedAt: nowIso(),
  }
  let stored
  try { stored = appendStepResult({ dataDir: ctx.dataDir, runId, stepKey: key, result: stepResult }) }
  catch (storeError) { return { status: 'error', error: storeError } }
  updateStep(ctx.db, runId, key, {
    state: 'succeeded', output_ref: stored.resultId, error: '',
    pi_thread_id: result.threadId || threadId, pi_turn_id: result.turnId || currentTurnId,
    input_refs_json: JSON.stringify(stepCtx.inputRefs), frozen_context_json: JSON.stringify(stepCtx.frozenContext),
  })
  updateRun(ctx.db, runId, { draft: result.text })
  writeManifest(ctx, rowOfRun(ctx.db, runId))
  return { status: 'ok' }
}

async function runSingleStep(ctx, runId, row, steps, initialStep, threadId, requestInfo, requestText, documents, roles, signal) {
  const key = initialStep.step_key
  let step = stepRow(ctx.db, runId, key)
  if (!step || step.state === 'succeeded') return { status: 'ok' }
  if (step.state !== 'running') {
    const claim = claimStage(ctx.db, runId, key, step.state === 'failed' ? 'failed' : 'queued')
    if (!claim.claimed) return { status: 'error', error: wsFail('resume_already_claimed', '该步骤已被另一窗口领取（resume_already_claimed）', 409) }
    step = stepRow(ctx.db, runId, key)
  }
  if (row.mode === 'strict') {
    const missing = (WORKFLOW_STEPS[key]?.dependsOn ?? []).filter((dep) => stepRow(ctx.db, runId, dep)?.state !== 'succeeded')
    if (missing.length) {
      updateStep(ctx.db, runId, key, { state: 'failed', error: `prerequisite_missing: 严格模式缺前置 ${missing.join('、')}` })
      writeManifest(ctx, rowOfRun(ctx.db, runId))
      return { status: 'stop' }
    }
  }
  const stepCtx = buildStepContext(row, key, steps, requestInfo, requestText, documents, roles)
  const startedAt = nowIso()
  updateStep(ctx.db, runId, key, { claimed_at: step.claimed_at || startedAt, error: '' })
  const { result, currentTurnId } = await runWorkflowStepTurn(
    ctx, runId, row, key, step, threadId, stepCtx, requestInfo, requestText, documents, signal,
  )
  return recordStepOutcome(ctx, runId, key, threadId, currentTurnId, startedAt, result, stepCtx, signal)
}

export async function executeRun(ctx, runId, headers, signal) {
  let cancelled = false
  let errorOccurred = null
  const row = rowOfRun(ctx.db, runId)
  if (!row) return
  const documents = parseJsonSafe(row.frozen_documents_json, [])
  const roles = parseJsonSafe(row.frozen_roles_json, [])
  const requestInfo = parseJsonSafe(row.request_json, {})
  const requestText = String(requestInfo.request ?? '')
  try {
    const threadId = await ensureWorkflowThread(ctx, row, headers, signal)
    if (row.thread_id !== threadId) updateRun(ctx.db, runId, { thread_id: threadId })
    const steps = rowsOfSteps(ctx.db, runId)
    for (const initialStep of steps) {
      if (signal?.aborted || ctx.disposed) { cancelled = true; break }
      const out = await runSingleStep(ctx, runId, row, steps, initialStep, threadId, requestInfo, requestText, documents, roles, signal)
      if (out.status === 'cancelled') { cancelled = true; break }
      if (out.status === 'error') { errorOccurred = out.error; break }
      if (out.status === 'stop') break
    }
  } catch (error) {
    errorOccurred = error
  }
  try { await finalizeRun(ctx, runId, { cancelled: cancelled || Boolean(signal?.aborted), error: errorOccurred }, headers) } catch { /* ignore */ }
  const activeTaskId = rowOfRun(ctx.db, runId)?.task_id
  if (activeTaskId && ctx.sessions?.finishTask) { try { ctx.sessions.finishTask(activeTaskId) } catch { /* ignore */ } }
  ctx.activeRuns.delete(runId)
}

export async function finalizeRun(ctx, runId, { cancelled = false, error = null }, headers) {
  const row = rowOfRun(ctx.db, runId)
  if (!row) return
  const steps = rowsOfSteps(ctx.db, runId)
  const results = steps.map((s) => (s.output_ref ? readStepResult({ dataDir: ctx.dataDir, runId, stepKey: s.step_key }) : null)).filter(Boolean)
  const succeeded = results.filter((item) => item.state === 'succeeded')
  const report = succeeded.at(-1)?.text ?? succeeded.at(-1)?.raw ?? row.draft ?? ''
  const contexts = parseJsonSafe(row.frozen_documents_json, [])
  const citations = succeeded.flatMap((i) => (Array.isArray(i.structured?.citations) ? i.structured.citations : []))
  const receipts = results.flatMap((i) => (Array.isArray(i.toolCalls) ? i.toolCalls : []))
  const failed = steps.some((s) => ['failed', 'cancelled'].includes(s.state))
  let saveFailed = false
  let failureMessage = error ? (error.message || String(error)) : ''
  if (!failureMessage && failed) failureMessage = steps.find((s) => s.state === 'failed')?.error || '步骤失败'
  if (!failureMessage && cancelled) failureMessage = '已取消，保留草稿'
  if (!cancelled && !failed && !error && report.trim() !== '' && !row.report_doc_id) {
    try {
      const payload = await ctx.loopback('/api/juscite-docs/documents/create', {
        method: 'POST', requestHeaders: headers,
        body: { title: '研究作业：' + String(parseJsonSafe(row.request_json, {}).request ?? '').slice(0, 80), caseId: row.case_id, content: report, artifactRole: 'deliverable' },
      })
      const docId = payload?.document?.id ?? ''
      if (!docId) throw new Error('docs 未返回文书 id')
      updateRun(ctx.db, runId, { report_doc_id: docId })
    } catch (saveError) {
      saveFailed = true
      failureMessage = `研究报告保存失败：${saveError?.message || String(saveError)}`
    }
  }
  const latest = rowOfRun(ctx.db, runId)
  const strict = latest.mode === 'strict'
  const quality = evaluateTaskQuality({
    report, steps: steps.map((s) => ({ step_key: s.step_key, state: s.state, depends_on: WORKFLOW_STEPS[s.step_key]?.dependsOn ?? [] })),
    receipts, contexts, citations, reportDocId: latest.report_doc_id || '', saveFailed, cancelled, strict, mode: strict ? 'strict' : 'normal',
  })
  if (cancelled) quality.status = 'draft'
  if (cancelled || failed || error || saveFailed) quality.verified = false
  const state = cancelled ? 'cancelled' : (failed || error || saveFailed) ? 'failed'
    : quality.verified ? 'succeeded' : quality.status === 'partial' ? 'partial' : 'draft'
  updateRun(ctx.db, runId, {
    state, error: cancelled ? (failureMessage || '已取消，保留草稿') : (failureMessage || ''),
    quality_json: JSON.stringify(quality), draft: report || latest.draft || '',
  })
  writeManifest(ctx, rowOfRun(ctx.db, runId))
}

function insertRunAndSteps(ctx, { runId, caseId, requestInfo, dedupeKey, manifestId, documents, roles, mode, stepKeys }) {
  const createdAt = nowIso()
  try {
    ctx.db.prepare(`INSERT INTO research_runs(id,case_id,thread_id,request_json,state,created_at,updated_at,dedupe_key,manifest_id,resume_count,
      frozen_documents_json,frozen_roles_json,mode) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?)`).run(
      runId, caseId, '', JSON.stringify(requestInfo), 'running', createdAt, createdAt, dedupeKey, manifestId,
      JSON.stringify(documents), JSON.stringify(roles), mode,
    )
  } catch (error) {
    if (dedupeKey && /UNIQUE/i.test(String(error?.message))) {
      const existing = ctx.db.prepare('SELECT * FROM research_runs WHERE dedupe_key=?').get(dedupeKey)
      if (existing) return existing
    }
    throw error
  }
  const inputRefs = JSON.stringify(documents.map((i) => ({ documentId: i.documentId, revision: i.revision, sha256: i.sha256 })))
  const frozenStepCtx = JSON.stringify(documents.map((i) => ({
    documentId: i.documentId, caseId: i.caseId, title: i.title, revision: i.revision, sha256: i.sha256, pages: i.pages,
  })))
  stepKeys.forEach((key, position) => {
    ctx.db.prepare(`INSERT INTO research_steps(run_id,step_key,state,input_refs_json,frozen_context_json,output_ref,pi_thread_id,pi_turn_id,claimed_at,revision,error,updated_at,position)
      VALUES(?,?,'queued',?,?,'','','',NULL,1,'',?,?)`).run(runId, key, inputRefs, frozenStepCtx, nowIso(), position)
  })
  return null
}

export async function startRun(ctx, input = {}, headers = new Headers(), signal) {
  const caseId = String(input.caseId ?? input.case_id ?? '').trim()
  const requestText = String(input.request ?? input.query ?? '').trim()
  if (requestText === '') throw wsFail('request_required', '缺少研究问题（request）', 400)
  if (caseId === '') throw wsFail('case_required', '请选择案件（caseId）', 400)
  const dedupeKey = typeof input.clientRequestId === 'string' && input.clientRequestId.trim() !== '' ? input.clientRequestId.trim() : null
  if (dedupeKey) {
    const existing = ctx.db.prepare('SELECT * FROM research_runs WHERE dedupe_key=?').get(dedupeKey)
    if (existing) return snapshotRun(ctx.db, existing, { duplicate: true })
  }
  const owner = await ctx.loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId), { requestHeaders: headers, signal })
  if (owner?.case?.id !== caseId) throw wsFail('case_access_denied', '案件授权不可用', 403)
  const documentIds = Array.isArray(input.documentIds) ? [...new Set(input.documentIds.map(String).filter(Boolean))] : []
  const documents = await freezeMaterials(ctx.loopback, caseId, documentIds, headers, signal)
  const roles = await freezeRoles(ctx.loopback, input, caseId, headers, signal)
  const stepKeys = stepKeysFor(input)
  const mode = input.mode === 'strict' ? 'strict' : 'normal'
  const scope = input.scope && typeof input.scope === 'object' ? { ...input.scope } : { caseMaterials: true }
  const requestInfo = {
    request: requestText, query: input.query, scope, documentIds, version: input.version ?? input.sourceVersion ?? null,
    mode, steps: stepKeys, roleAssetIds: roles.map((r) => r.roleAssetId),
    timeoutMs: Number.isFinite(Number(input.timeoutMs)) ? Number(input.timeoutMs) : undefined,
  }
  const runId = randomUUID()
  const duplicateRow = insertRunAndSteps(ctx, { runId, caseId, requestInfo, dedupeKey, manifestId: 'mf-' + randomUUID(), documents, roles, mode, stepKeys })
  if (duplicateRow) return snapshotRun(ctx.db, duplicateRow, { duplicate: true })
  const rawRecord = ctx.recordStore.createResearchRecord(requestText, caseId)
  updateRun(ctx.db, runId, { raw_record_id: rawRecord.id })
  writeManifest(ctx, rowOfRun(ctx.db, runId))
  launchWorkflowJob(ctx, runId, caseId, headers)
  return snapshotRun(ctx.db, rowOfRun(ctx.db, runId), { duplicate: false })
}

export async function resumeRun(ctx, runId, input = {}, headers = new Headers(), signal) {
  const key = String(runId ?? '')
  if (!UUID_RE.test(key)) throw wsFail('research_run_invalid', '研究作业标识无效', 400)
  const row = rowOfRun(ctx.db, key)
  if (!row) throw wsFail('research_run_missing', `研究作业不存在：${key}`, 404)
  if (ctx.activeRuns.has(key)) throw wsFail('resume_already_claimed', '研究作业正在运行，不能重复恢复（resume_already_claimed）', 409)
  if (row.state === 'running') {
    ctx.db.prepare("UPDATE research_steps SET state='failed', error='上次运行中断，待恢复' WHERE run_id=? AND state='running'").run(key)
    updateRun(ctx.db, key, { state: 'failed' })
  }
  const requestInfo = parseJsonSafe(row.request_json, {})
  const frozenDocuments = parseJsonSafe(row.frozen_documents_json, [])
  verifyResumeIdentity(ctx.db, key, row, input, requestInfo, frozenDocuments)
  const caseOwner = await ctx.loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(row.case_id), { requestHeaders: headers, signal })
  if (caseOwner?.case?.id !== row.case_id) {
    updateRun(ctx.db, key, { state: 'needs_rebuild', error: 'needs_rebuild: 案件授权已失效' })
    throw wsFail('needs_rebuild', '案件授权不可用，标记 needs_rebuild 拒绝恢复', 409)
  }
  const sourceIds = new Set(frozenDocuments.map((item) => item.documentId))
  verifyFrozenSteps(ctx.db, key, row, sourceIds)
  await verifyFrozenDocuments(ctx, key, row, frozenDocuments, sourceIds, headers, signal)
  const steps = rowsOfSteps(ctx.db, key)
  const target = steps.find((s) => s.state === 'failed') ?? steps.find((s) => s.state === 'queued')
  if (!target) {
    if (ctx.activeRuns.has(key) || steps.some((s) => s.state === 'running')) {
      throw wsFail('resume_already_claimed', '双恢复竞争失败：该步骤已被另一窗口领取（resume_already_claimed）', 409)
    }
    throw wsFail('no_resumable_steps', '没有可恢复的未完成步骤', 409)
  }
  const claim = claimStage(ctx.db, key, target.step_key, target.state === 'failed' ? 'failed' : 'queued')
  if (!claim.claimed) throw wsFail('resume_already_claimed', '双恢复竞争失败：该步骤已被另一窗口领取（resume_already_claimed）', 409)
  updateRun(ctx.db, key, { state: 'running', error: '', resume_count: Number(row.resume_count || 0) + 1 })
  writeManifest(ctx, rowOfRun(ctx.db, key))
  launchWorkflowJob(ctx, key, row.case_id, headers)
  return snapshotRun(ctx.db, rowOfRun(ctx.db, key), { resumed: true })
}

export function traceRun(ctx, runId) {
  const row = rowOfRun(ctx.db, String(runId ?? ''))
  if (!row) throw wsFail('research_run_missing', `研究作业不存在：${runId}`, 404)
  const steps = rowsOfSteps(ctx.db, row.id).map((step) => {
    const result = step.output_ref ? readStepResult({ dataDir: ctx.dataDir, runId: row.id, stepKey: step.step_key }) : null
    return {
      step_key: step.step_key, state: step.state, claimed_at: step.claimed_at, updated_at: step.updated_at,
      model_id: result?.modelRef ?? null, tool_calls: result?.toolCalls ?? [], output_ref: step.output_ref || null,
    }
  })
  return buildStageTrace({ steps })
}

export function rawRun(ctx, runId, { eventId = '', offset = 0, limit = 50 } = {}) {
  const row = rowOfRun(ctx.db, String(runId ?? ''))
  if (!row) throw wsFail('research_run_missing', `研究作业不存在：${runId}`, 404)
  if (!row.raw_record_id) return { events: [], rawText: null }
  if (eventId) {
    const page = ctx.recordStore.readResearchRecord(row.raw_record_id, String(eventId), Number(offset) || 0)
    return { page, rawText: page.text }
  }
  return { events: ctx.recordStore.listResearchEvents(row.raw_record_id, { offset: Number(offset) || 0, limit: Number(limit) || 50 }) }
}

export function qualityOfRun(ctx, runId) {
  const row = rowOfRun(ctx.db, String(runId ?? ''))
  if (!row) throw wsFail('research_run_missing', `研究作业不存在：${runId}`, 404)
  const stored = parseJsonSafe(row.quality_json, null)
  if (stored) return stored
  const steps = rowsOfSteps(ctx.db, row.id)
  return evaluateTaskQuality({
    report: row.draft || '',
    steps: steps.map((s) => ({ step_key: s.step_key, state: s.state, depends_on: WORKFLOW_STEPS[s.step_key]?.dependsOn ?? [] })),
    strict: row.mode === 'strict', mode: row.mode === 'strict' ? 'strict' : 'normal',
    cancelled: row.state === 'cancelled', reportDocId: row.report_doc_id || '',
  })
}

export function getRun(ctx, runId) {
  const row = rowOfRun(ctx.db, String(runId ?? ''))
  if (!row) throw wsFail('research_run_missing', `研究作业不存在：${runId}`, 404)
  const traceData = traceRun(ctx, row.id)
  return snapshotRun(ctx.db, row, { trace: traceData.public, traceRefs: traceData.refs })
}
