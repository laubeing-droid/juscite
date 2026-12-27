import { randomUUID } from 'node:crypto'
import { isRecord } from '../lib/shared.js'
import { RECIPE_TOOL_TABLE } from './recipe-catalog.js'
import {
  RECIPE_RUN_FILE_VERSION, assertRecipeRunId, createStepRuntime, evalConditionStep, isoNow,
  listRecipeRunIds, loadRecipeRun, normalizeStepRuntime, recipeRunContext, recipeStepError,
  resolveDelayMs, resolveWaitTimeoutMs, resumeGateStep, resumeWaitStep, runGateStep,
  saveRecipeRun, validateLocalRecipeSteps,
} from './recipe-step-state.js'
import { runActivityStep, runHttpStep, runLlmStep } from './recipe-step-handlers.js'

export { runActivityStep, runHttpStep, runLlmStep }

function failRunFromTimer(dataDir, runId, stepId, error) {
  try {
    const fresh = loadRecipeRun(dataDir, runId)
    if (!fresh || !['waiting_delay', 'waiting_event', 'running'].includes(fresh.status)) return
    const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'recipe_step_failed'
    const message = String(error?.message ?? error).slice(0, 500)
    fresh.states[stepId] = { ...(fresh.states[stepId] ?? {}), status: 'failed', error: { code, message }, updatedAt: new Date().toISOString() }
    fresh.status = 'failed'; fresh.waitingStepId = null; fresh.dueAt = null; fresh.waitingTimeoutAt = null
    fresh.result = { status: 'failed', failedStep: stepId, error: { code, message } }
    saveRecipeRun(dataDir, fresh)
  } catch { /* 记录损坏时由后续读面报 recipe_run_invalid */ }
}

async function expireRecipeWait(runId, stepId, runtime) {
  const fresh = loadRecipeRun(runtime.dataDir, runId)
  if (!fresh || fresh.status !== 'waiting_event' || fresh.waitingStepId !== stepId) return
  const state = fresh.states[stepId]
  if (!state || state.status !== 'waiting') return
  const timeoutMs = Number.isFinite(state.timeoutMs) ? state.timeoutMs : resolveWaitTimeoutMs({ id: stepId, config: {} })
  const output = { received: false, timeout: true, comment: `等待超时: ${timeoutMs / 3_600_000}小时` }
  fresh.states[stepId] = { ...state, status: 'timeout', output, updatedAt: isoNow(runtime) }
  fresh.outputs[stepId] = output; fresh.waitingStepId = null; fresh.waitingTimeoutAt = null
  fresh.status = 'running'; fresh.stepIndex += 1; fresh.updatedAt = isoNow(runtime)
  saveRecipeRun(runtime.dataDir, fresh)
  await advanceRecipeRun(fresh, runtime)
}

function armRecipeDelay(runId, stepId, dueAt, runtime) {
  runtime.armTimer(`delay:${runId}:${stepId}`, () => {
    void completeRecipeDelay(runId, stepId, runtime).catch((error) => failRunFromTimer(runtime.dataDir, runId, stepId, error))
  }, Math.max(0, dueAt - runtime.clock()))
}

async function completeRecipeDelay(runId, stepId, runtime) {
  const fresh = loadRecipeRun(runtime.dataDir, runId)
  if (!fresh || fresh.status !== 'waiting_delay' || fresh.waitingStepId !== stepId) return
  const state = fresh.states[stepId]
  if (!state || state.status !== 'waiting') return
  if (typeof state.dueAt === 'number' && runtime.clock() < state.dueAt) { armRecipeDelay(runId, stepId, state.dueAt, runtime); return }
  fresh.states[stepId] = { ...state, status: 'success', output: {}, updatedAt: isoNow(runtime) }
  fresh.outputs[stepId] = {}; fresh.waitingStepId = null; fresh.dueAt = null
  fresh.status = 'running'; fresh.stepIndex += 1; fresh.updatedAt = isoNow(runtime)
  saveRecipeRun(runtime.dataDir, fresh)
  await advanceRecipeRun(fresh, runtime)
}

export function runWaitStep(step, run, runtime) {
  const timeoutMs = resolveWaitTimeoutMs(step)
  const timeoutAt = runtime.clock() + timeoutMs
  const previous = run.states[step.id] ?? {}
  run.states[step.id] = { ...previous, status: 'waiting', since: isoNow(runtime), timeoutAt, timeoutMs, attempts: previous.attempts ?? 0 }
  run.waitingStepId = step.id; run.waitingTimeoutAt = timeoutAt; run.status = 'waiting_event'
  runtime.armTimer(`wait:${run.runId}:${step.id}`, () => {
    void expireRecipeWait(run.runId, step.id, runtime).catch((error) => failRunFromTimer(runtime.dataDir, run.runId, step.id, error))
  }, timeoutMs)
  return { waiting: true, type: 'wait', timeoutAt }
}

export function runDelayStep(step, run, runtime) {
  const durationMs = resolveDelayMs(step)
  const previous = run.states[step.id] ?? {}
  if (durationMs <= 0) return { output: {} }
  const dueAt = runtime.clock() + durationMs
  run.states[step.id] = { ...previous, status: 'waiting', dueAt, dueAtIso: new Date(dueAt).toISOString(), attempts: previous.attempts ?? 0 }
  run.waitingStepId = step.id; run.dueAt = dueAt; run.status = 'waiting_delay'
  armRecipeDelay(run.runId, step.id, dueAt, runtime)
  return { waiting: true, type: 'delay', dueAt }
}

export async function dispatchStep(step, run, runtime) {
  const type = String(step?.type ?? '')
  if (type === 'code') throw recipeStepError('recipe_step_type_forbidden', `步骤类型 code 已被禁用（安全禁止）: step=${step?.id ?? ''}`, { stepId: step?.id, stepType: type })
  if (type === 'gate') return runGateStep(step, run, runtime)
  if (type === 'wait') return runWaitStep(step, run, runtime)
  if (type === 'condition') return { output: { met: evalConditionStep(step, recipeRunContext(run)) } }
  if (type === 'delay') return runDelayStep(step, run, runtime)
  if (type === 'llm') return { output: await runLlmStep(step, run, runtime) }
  if (type === 'http') return { output: await runHttpStep(step, run, runtime) }
  if (type === 'activity') return { output: await runActivityStep(step, run, runtime) }
  throw recipeStepError('recipe_step_type_unknown', `未知步骤类型: ${type || '(空)'} (step=${step?.id ?? ''})`, { stepId: step?.id, stepType: type })
}

function recordSkippedStep(run, step, reason, runtime) {
  const output = { skipped: true, reason }
  run.states[step.id] = { status: 'skipped', output, attempts: run.states[step.id]?.attempts ?? 0, updatedAt: isoNow(runtime) }
  run.outputs[step.id] = output
}

function cancelRecipeRun(run, stepId, runtime) {
  const at = stepId ?? run.waitingStepId ?? run.steps[run.stepIndex]?.id ?? null
  if (at !== null) {
    const current = run.states[at]
    if (!current || current.status === 'waiting') run.states[at] = { ...(current ?? {}), status: 'cancelled', updatedAt: isoNow(runtime) }
  }
  run.status = 'cancelled'; run.waitingStepId = null; run.dueAt = null; run.waitingTimeoutAt = null
  run.result = { status: 'cancelled', cancelledStepId: at }; run.updatedAt = isoNow(runtime)
  for (const key of [...runtime.timers.keys()]) if (key.includes(`:${run.runId}:`)) runtime.clearTimer(key)
}

function resumeWaitingEntry(step, existing, run, runtime) {
  if (step.type === 'gate') { run.status = 'waiting_human'; run.waitingStepId = step.id }
  else if (step.type === 'wait') {
    run.status = 'waiting_event'; run.waitingStepId = step.id; run.waitingTimeoutAt = existing.timeoutAt
    runtime.armTimer(`wait:${run.runId}:${step.id}`, () => {
      void expireRecipeWait(run.runId, step.id, runtime).catch((error) => failRunFromTimer(runtime.dataDir, run.runId, step.id, error))
    }, Math.max(0, (existing.timeoutAt ?? runtime.clock()) - runtime.clock()))
  } else if (step.type === 'delay') {
    run.status = 'waiting_delay'; run.waitingStepId = step.id; run.dueAt = existing.dueAt ?? null
    armRecipeDelay(run.runId, step.id, existing.dueAt ?? runtime.clock(), runtime)
  } else return false
  saveRecipeRun(runtime.dataDir, run)
  return true
}

function handleStepError(step, attempts, error, run, runtime) {
  if (runtime.signal?.aborted || error?.code === 'recipe_cancelled' || error?.name === 'AbortError') {
    cancelRecipeRun(run, step.id, runtime); saveRecipeRun(runtime.dataDir, run); return 'stop'
  }
  const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'recipe_step_failed'
  const errorRecord = { code, message: String(error instanceof Error ? error.message : error).slice(0, 500) }
  run.states[step.id] = { status: 'failed', attempts, error: errorRecord, updatedAt: isoNow(runtime) }
  if (step.on_fail === 'skip') {
    run.states[step.id].skipped = true; run.outputs[step.id] = { skipped: true, error: errorRecord }
    run.stepIndex += 1; run.updatedAt = isoNow(runtime); saveRecipeRun(runtime.dataDir, run)
    return 'continue'
  }
  run.status = 'failed'; run.result = { status: 'failed', failedStep: step.id, error: errorRecord }
  run.updatedAt = isoNow(runtime); saveRecipeRun(runtime.dataDir, run)
  return 'stop'
}

async function executeOneStep(step, run, runtime) {
  const existing = run.states[step.id]
  if (existing && ['success', 'skipped', 'timeout', 'rejected'].includes(existing.status)) { run.stepIndex += 1; return 'continue' }
  if (existing?.status === 'waiting' && resumeWaitingEntry(step, existing, run, runtime)) return 'stop'
  const attempts = (existing?.attempts ?? 0) + 1
  try {
    const result = await dispatchStep(step, run, runtime)
    if (result?.waiting) {
      if (run.states[step.id]) run.states[step.id].attempts = attempts
      run.updatedAt = isoNow(runtime); saveRecipeRun(runtime.dataDir, run); return 'stop'
    }
    const output = result?.output
    if (step.type === 'condition' && output && output.met === false) {
      const skippedOutput = { skipped: true, condition_met: false }
      run.states[step.id] = { status: 'success', attempts, output: skippedOutput, updatedAt: isoNow(runtime) }
      run.outputs[step.id] = skippedOutput
      const goto = typeof step.config?.goto_false === 'string' ? step.config.goto_false.trim() : ''
      if (goto !== '') run.skipUntil = goto; else run.skipNext = true
    } else {
      run.states[step.id] = { status: 'success', attempts, output, updatedAt: isoNow(runtime) }
      run.outputs[step.id] = output
      if (output !== undefined) run.lastOutput = output
    }
    run.stepIndex += 1; run.updatedAt = isoNow(runtime); saveRecipeRun(runtime.dataDir, run)
    return 'continue'
  } catch (error) { return handleStepError(step, attempts, error, run, runtime) }
}

async function advanceRecipeRun(run, runtime) {
  if (runtime.disposed) return run
  if (runtime.signal?.aborted) { cancelRecipeRun(run, run.steps[run.stepIndex]?.id ?? null, runtime); saveRecipeRun(runtime.dataDir, run); return run }
  run.status = 'running'
  while (run.stepIndex < run.steps.length) {
    if (runtime.signal?.aborted) { cancelRecipeRun(run, run.steps[run.stepIndex].id, runtime); saveRecipeRun(runtime.dataDir, run); return run }
    const step = run.steps[run.stepIndex]
    if (run.skipNext) {
      run.skipNext = false; recordSkippedStep(run, step, 'condition_false_skip', runtime)
      run.stepIndex += 1; run.updatedAt = isoNow(runtime); saveRecipeRun(runtime.dataDir, run); continue
    }
    if (run.skipUntil) {
      if (step.id !== run.skipUntil) {
        recordSkippedStep(run, step, 'condition_goto_false', runtime)
        run.stepIndex += 1; run.updatedAt = isoNow(runtime); saveRecipeRun(runtime.dataDir, run); continue
      }
      run.skipUntil = null
    }
    if ((await executeOneStep(step, run, runtime)) === 'stop') return run
  }
  run.status = 'completed'; run.waitingStepId = null; run.dueAt = null; run.waitingTimeoutAt = null
  run.result = { status: 'completed', step_outputs: run.outputs }; run.updatedAt = isoNow(runtime)
  saveRecipeRun(runtime.dataDir, run)
  return run
}

function collectRecipeArtifacts(run) {
  const artifacts = []
  for (const step of run.steps ?? []) {
    const output = run.states?.[step.id]?.status === 'success' ? run.states[step.id].output : null
    if (!output || typeof output !== 'object') continue
    if (output.document?.id) artifacts.push({ stepId: step.id, kind: 'document', id: output.document.id, revision: output.document.revision ?? null })
    if (output.artifact?.id) artifacts.push({ stepId: step.id, kind: 'artifact', id: output.artifact.id, revision: output.artifact.revision ?? null })
    if (typeof output.path === 'string' && output.path !== '') artifacts.push({ stepId: step.id, kind: 'file', id: output.path, revision: output.bytes ?? null, ...(output.format ? { format: output.format } : {}) })
  }
  return artifacts
}

const publicRecipeRun = (run) => ({ ...run, artifacts: collectRecipeArtifacts(run) })

export function listRecipeRuns(dataDirOrRuntime) {
  const dataDir = typeof dataDirOrRuntime === 'string' ? dataDirOrRuntime : dataDirOrRuntime?.dataDir
  const rows = []
  for (const id of listRecipeRunIds(dataDir)) {
    try {
      const run = loadRecipeRun(dataDir, id)
      rows.push({
        runId: run.runId, recipeId: run.recipeId ?? '', caseId: run.caseId ?? '', status: run.status,
        waitingStepId: run.waitingStepId ?? null, stepIndex: run.stepIndex ?? 0, stepCount: run.steps?.length ?? 0,
        createdAt: run.createdAt ?? null, updatedAt: run.updatedAt ?? null,
      })
    } catch { /* 损坏记录不阻塞清单 */ }
  }
  return rows.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
}

export async function runLocalRecipeSteps(input = {}, options = {}) {
  const runtimeBase = normalizeStepRuntime(options)
  if (!runtimeBase.dataDir) throw recipeStepError('recipe_data_dir_missing', '配方数据目录未配置（JUSCITE_DATA_DIR）')
  const steps = validateLocalRecipeSteps(input?.steps)
  const runId = input?.runId === undefined || String(input.runId).trim() === '' ? 'run-' + randomUUID() : assertRecipeRunId(input.runId)
  if (loadRecipeRun(runtimeBase.dataDir, runId) !== null) throw recipeStepError('recipe_run_exists', `配方运行已存在: ${runId}`, { runId, httpStatus: 409 })
  const defaultReadTools = Object.keys(RECIPE_TOOL_TABLE).filter((tool) => RECIPE_TOOL_TABLE[tool] === 'read')
  const recipeToolsRaw = input?.recipeTools ?? input?.recipe?.leaf?.tools
  const recipeTools = Array.isArray(recipeToolsRaw) ? recipeToolsRaw.map(String) : defaultReadTools
  const enabledTools = input?.enabledTools === undefined ? defaultReadTools : (Array.isArray(input.enabledTools) ? input.enabledTools.map(String) : input.enabledTools)
  const inputs = input?.inputs === undefined ? {} : input.inputs
  if (!isRecord(inputs)) throw recipeStepError('recipe_inputs_invalid', 'inputs 必须是普通对象')
  const now = isoNow(runtimeBase)
  const run = {
    version: RECIPE_RUN_FILE_VERSION, runId,
    recipeId: typeof input?.recipeId === 'string' ? input.recipeId.trim() : (typeof input?.recipe?.id === 'string' ? input.recipe.id.trim() : ''),
    caseId: typeof input?.caseId === 'string' ? input.caseId.trim() : '',
    threadId: typeof input?.threadId === 'string' ? input.threadId.trim() : '',
    turnId: typeof input?.turnId === 'string' ? input.turnId.trim() : '',
    callId: typeof input?.callId === 'string' ? input.callId.trim() : '',
    status: 'running', steps, stepIndex: 0, states: {}, outputs: {}, lastOutput: null,
    skipNext: false, skipUntil: null, waitingStepId: null, waitingTimeoutAt: null, dueAt: null, result: null,
    inputs, recipeTools, enabledTools, createdAt: now, updatedAt: now,
  }
  saveRecipeRun(runtimeBase.dataDir, run)
  const runtime = input?.signal ? Object.assign(Object.create(runtimeBase), { signal: input.signal }) : runtimeBase
  return publicRecipeRun(await advanceRecipeRun(run, runtime))
}

export async function resumeLocalRecipeStep({ runId, stepId, decision, signal } = {}, options = {}) {
  const runtimeBase = normalizeStepRuntime(options)
  if (!runtimeBase.dataDir) throw recipeStepError('recipe_data_dir_missing', '配方数据目录未配置（JUSCITE_DATA_DIR）')
  const runtime = signal ? Object.assign(Object.create(runtimeBase), { signal }) : runtimeBase
  const id = assertRecipeRunId(runId)
  const run = loadRecipeRun(runtime.dataDir, id)
  if (!run) return { ok: false, httpStatus: 404, code: 'recipe_run_not_found', error: `配方运行不存在: ${id}` }
  const decisionObj = isRecord(decision) ? decision : {}
  if (decisionObj.cancel === true || decision === 'cancel') {
    if (!['completed', 'failed', 'rejected', 'cancelled'].includes(run.status)) {
      cancelRecipeRun(run, run.waitingStepId ?? run.steps[run.stepIndex]?.id ?? null, runtime)
      saveRecipeRun(runtime.dataDir, run)
    }
    return { ok: true, run: publicRecipeRun(run) }
  }
  if (decisionObj.retry === true) {
    if (run.status !== 'failed') return { ok: false, httpStatus: 409, code: 'recipe_step_not_retryable', error: `运行状态 ${run.status} 不可重试` }
    const failedStep = run.result?.failedStep ?? run.steps[run.stepIndex]?.id ?? null
    if (stepId !== undefined && stepId !== null && String(stepId).trim() !== '' && String(stepId) !== String(failedStep)) {
      return { ok: false, httpStatus: 409, code: 'recipe_step_not_waiting', waitingStepId: failedStep, failedStep, error: `step_id 不匹配当前失败步骤（失败 ${failedStep}）` }
    }
    if (failedStep && run.states[failedStep]) run.states[failedStep] = { ...run.states[failedStep], status: 'pending' }
    run.status = 'running'; run.result = null; run.waitingStepId = null; run.updatedAt = isoNow(runtime)
    saveRecipeRun(runtime.dataDir, run); await advanceRecipeRun(run, runtime)
    return { ok: true, run: publicRecipeRun(run) }
  }
  const waitingStepId = run.waitingStepId
  const waitingStep = waitingStepId ? run.steps.find((s) => s.id === waitingStepId) : null
  if (!waitingStep) return { ok: false, httpStatus: 409, code: 'recipe_step_not_waiting', waitingStepId: null, error: '当前没有等待中的步骤' }
  if (waitingStep.type === 'gate' || waitingStep.type === 'wait') {
    const isGate = waitingStep.type === 'gate'
    const verdict = isGate ? resumeGateStep(run, stepId, decision, runtime) : resumeWaitStep(run, stepId, decision, runtime)
    if (!verdict.ok) {
      const msg = verdict.code === 'recipe_step_not_waiting'
        ? `step_id 不匹配当前等待步骤（等待 ${run.waitingStepId}）`
        : isGate ? 'decision 非法：gate 需要 {approved: boolean}' : 'decision 非法：wait 需要 {confirmed: true}'
      return { ok: false, httpStatus: 409, code: verdict.code, waitingStepId: run.waitingStepId ?? null, error: msg }
    }
    if (!isGate) runtime.clearTimer(`wait:${run.runId}:${waitingStepId}`)
    run.stepIndex += 1; run.updatedAt = isoNow(runtime)
    saveRecipeRun(runtime.dataDir, run)
    if (run.status !== 'rejected') await advanceRecipeRun(run, runtime)
    return { ok: true, run: publicRecipeRun(run), ...(isGate ? { approved: verdict.approved } : {}) }
  }
  return { ok: false, httpStatus: 409, code: 'recipe_step_not_resumable', waitingStepId, error: `等待步骤 ${waitingStepId} 类型 ${waitingStep.type} 不支持 resume` }
}

function recoverRecipeRuns(runtime) {
  if (!runtime.dataDir || runtime.disposed) return
  for (const id of listRecipeRunIds(runtime.dataDir)) {
    let run
    try { run = loadRecipeRun(runtime.dataDir, id) } catch { continue }
    if (!run) continue
    if (run.status === 'waiting_delay' && run.waitingStepId) {
      armRecipeDelay(run.runId, run.waitingStepId, run.states?.[run.waitingStepId]?.dueAt ?? run.dueAt ?? runtime.clock(), runtime)
    } else if (run.status === 'waiting_event' && run.waitingStepId) {
      const timeoutAt = run.states?.[run.waitingStepId]?.timeoutAt ?? run.waitingTimeoutAt ?? runtime.clock()
      runtime.armTimer(`wait:${run.runId}:${run.waitingStepId}`, () => {
        void expireRecipeWait(run.runId, run.waitingStepId, runtime).catch((error) => failRunFromTimer(runtime.dataDir, run.runId, run.waitingStepId, error))
      }, Math.max(0, timeoutAt - runtime.clock()))
    } else if (run.status === 'running') {
      const step = run.steps[run.stepIndex]
      if (!step) continue
      const state = run.states?.[step.id]
      if (state && ['success', 'skipped', 'timeout', 'rejected'].includes(state.status)) run.stepIndex += 1
      else if (state?.status === 'waiting') continue
      else if (state) run.states[step.id] = { ...state, status: 'pending' }
      const nextStep = run.steps[run.stepIndex]
      if (!nextStep) { run.status = 'completed'; run.result = { status: 'completed', step_outputs: run.outputs }; saveRecipeRun(runtime.dataDir, run); continue }
      saveRecipeRun(runtime.dataDir, run)
      runtime.armTimer(`recover:${run.runId}`, () => { void advanceRecipeRun(run, runtime).catch((error) => failRunFromTimer(runtime.dataDir, run.runId, nextStep.id, error)) }, 0)
    }
  }
}

export function createRecipeStepRunner(options = {}) {
  const runtime = createStepRuntime(options)
  runtime.__recipeStepRuntime = true
  if (!runtime.dataDir) throw recipeStepError('recipe_data_dir_missing', '配方数据目录未配置（JUSCITE_DATA_DIR）')
  const runner = {
    runtime,
    run: (input = {}) => runLocalRecipeSteps(input, runtime),
    resume: (args = {}) => resumeLocalRecipeStep(args, runtime),
    get: (runId) => { const run = loadRecipeRun(runtime.dataDir, runId); return run ? publicRecipeRun(run) : null },
    list: () => listRecipeRuns(runtime),
    dispose() { runtime.disposed = true; runtime.clearAllTimers() },
    timerCount: () => runtime.timers.size,
  }
  recoverRecipeRuns(runtime)
  return runner
}
