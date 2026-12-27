import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRecord, writeJsonAtomicSync } from '../lib/shared.js'

/** 七类本地配方步骤（对应 DynamicWorkflow 分派表；code 显式禁用，不在分派表）。 */
export const RECIPE_STEP_TYPES = Object.freeze(['gate', 'wait', 'condition', 'delay', 'llm', 'http', 'activity'])

export const RECIPE_RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
export const RECIPE_RUN_FILE_VERSION = 1
export const RECIPE_DEFAULT_DELAY_MINUTES = 5
export const RECIPE_DEFAULT_WAIT_TIMEOUT_HOURS = 1
export const RECIPE_DEFAULT_HTTP_TIMEOUT_MS = 30_000
export const RECIPE_MAX_HTTP_BODY_CHARS = 256_000

export class RecipeStepError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code)
    this.name = 'RecipeStepError'
    this.code = code
    Object.assign(this, extra)
  }
}

export const recipeStepError = (code, message, extra = {}) => new RecipeStepError(code, message, extra)
const recipeRunsDir = (dataDir) => join(dataDir, 'recipe-runs')
const recipeRunFile = (dataDir, runId) => join(recipeRunsDir(dataDir), runId + '.json')

export function assertRecipeRunId(runId) {
  const id = String(runId ?? '').trim()
  if (!RECIPE_RUN_ID_RE.test(id)) throw recipeStepError('recipe_run_id_invalid', `配方运行 id 非法: ${id}`)
  return id
}

export function saveRecipeRun(dataDir, run) {
  if (!dataDir) throw recipeStepError('recipe_data_dir_missing', '配方数据目录未配置（JUSCITE_DATA_DIR）')
  writeJsonAtomicSync(recipeRunFile(dataDir, run.runId), run)
  return run
}

export function loadRecipeRun(dataDir, runId) {
  const id = assertRecipeRunId(runId)
  let text
  try { text = readFileSync(recipeRunFile(dataDir, id), 'utf8') } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  let parsed = null
  try { parsed = JSON.parse(text) } catch { parsed = null }
  if (!isRecord(parsed) || parsed.runId !== id) {
    throw recipeStepError('recipe_run_invalid', `配方运行记录损坏: ${id}`, { runId: id })
  }
  return parsed
}

export function listRecipeRunIds(dataDir) {
  if (!dataDir) return []
  let names
  try { names = readdirSync(recipeRunsDir(dataDir)) } catch { return [] }
  return names.filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).filter((id) => RECIPE_RUN_ID_RE.test(id))
}

export function resolveDotted(value, path) {
  let current = value
  for (const key of String(path ?? '').split('.')) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    if (!Object.prototype.hasOwnProperty.call(current, key)) return undefined
    current = current[key]
  }
  return current
}

export function renderRecipeTemplate(template, context) {
  return String(template ?? '').replace(/\{\{(.+?)\}\}/g, (_, raw) => {
    const path = String(raw).trim()
    const value = path.startsWith('previous_step.')
      ? resolveDotted(context?._last_output, path.slice('previous_step.'.length))
      : resolveDotted(context, path)
    return value === undefined || value === null ? '' : String(value)
  })
}

export function recipeRunContext(run) {
  return {
    case_id: run.caseId ?? '', run_id: run.runId, recipe_id: run.recipeId ?? '',
    inputs: run.inputs ?? {}, step_outputs: run.outputs ?? {}, _last_output: run.lastOutput ?? null,
  }
}

/** condition 只做原声明字段比较（eq/neq/gt/lt/contains/exists；未知操作符 false）。 */
export function evalConditionStep(step, context) {
  const cfg = step?.config ?? {}
  const fieldPath = String(cfg.field ?? ''), operator = String(cfg.operator ?? 'eq')
  const expected = cfg.value === undefined ? '' : cfg.value
  let actual
  if (fieldPath.startsWith('previous_step.')) {
    let previous = context?._last_output
    if (previous === undefined || previous === null) {
      const keys = Object.keys(context?.step_outputs ?? {})
      previous = keys.length > 0 ? context.step_outputs[keys[keys.length - 1]] : undefined
    }
    actual = resolveDotted(previous, fieldPath.slice('previous_step.'.length))
  } else actual = resolveDotted(context, fieldPath)
  const asText = (v) => (v === undefined || v === null ? '' : String(v))
  if (operator === 'eq') return asText(actual) === asText(expected)
  if (operator === 'neq') return asText(actual) !== asText(expected)
  if (operator === 'gt' || operator === 'lt') {
    const left = Number(actual === undefined || actual === null || actual === '' ? 0 : actual)
    const right = Number(expected === undefined || expected === null || expected === '' ? 0 : expected)
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      throw recipeStepError('recipe_condition_not_numeric', `condition 步骤 ${step?.id ?? ''} 数值比较非法: actual=${asText(actual)} value=${asText(expected)}`, { stepId: step?.id })
    }
    return operator === 'gt' ? left > right : left < right
  }
  if (operator === 'contains') return asText(actual).includes(asText(expected))
  if (operator === 'exists') return actual !== undefined && actual !== null
  return false
}

export function createStepRuntime(options = {}) {
  const runtime = {
    dataDir: String(options.dataDir ?? process.env.JUSCITE_DATA_DIR ?? '').trim(),
    clock: typeof options.clock === 'function' ? options.clock : () => Date.now(),
    fetchImpl: typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch?.bind(globalThis),
    childRun: options.childRun, callTool: options.callTool, isPublicTool: options.isPublicTool, httpTargets: options.httpTargets,
    timers: new Map(), disposed: false,
    setTimerFn: typeof options.setTimer === 'function' ? options.setTimer : (fn, ms) => setTimeout(fn, ms),
    clearTimerFn: typeof options.clearTimer === 'function' ? options.clearTimer : (handle) => clearTimeout(handle),
  }
  runtime.armTimer = (key, fn, ms) => {
    if (runtime.disposed) return
    if (runtime.timers.has(key)) runtime.clearTimerFn(runtime.timers.get(key))
    const handle = runtime.setTimerFn(() => {
      runtime.timers.delete(key)
      if (runtime.disposed) return
      try { fn() } catch (error) { console.error('[recipe-step-timer]', error) }
    }, Math.max(0, Number(ms) || 0))
    runtime.timers.set(key, handle)
    handle?.unref?.()
  }
  runtime.clearTimer = (key) => {
    if (!runtime.timers.has(key)) return
    runtime.clearTimerFn(runtime.timers.get(key))
    runtime.timers.delete(key)
  }
  runtime.clearAllTimers = () => {
    for (const handle of runtime.timers.values()) runtime.clearTimerFn(handle)
    runtime.timers.clear()
  }
  return runtime
}

export function normalizeStepRuntime(options) {
  if (options && options.__recipeStepRuntime === true) return options
  const runtime = createStepRuntime(options)
  runtime.__recipeStepRuntime = true
  return runtime
}

export const isoNow = (runtime) => new Date(runtime.clock()).toISOString()

/** 校验并归一配方步骤：code 具名禁用，未知类型具名拒绝，step id 非空且唯一。 */
export function validateLocalRecipeSteps(steps) {
  if (!Array.isArray(steps)) throw recipeStepError('recipe_steps_invalid', 'steps 必须是数组')
  const ids = new Set()
  return steps.map((raw, index) => {
    if (!isRecord(raw)) throw recipeStepError('recipe_step_invalid', `第 ${index + 1} 步不是对象`)
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (id === '') throw recipeStepError('recipe_step_invalid', `第 ${index + 1} 步缺少 step id`)
    if (ids.has(id)) throw recipeStepError('recipe_step_id_duplicate', `步骤 id 重复: ${id}`, { stepId: id })
    ids.add(id)
    const type = typeof raw.type === 'string' ? raw.type.trim() : ''
    if (type === 'code') throw recipeStepError('recipe_step_type_forbidden', `步骤类型 code 已被禁用（安全禁止）: step=${id}`, { stepId: id, stepType: type })
    if (!RECIPE_STEP_TYPES.includes(type)) throw recipeStepError('recipe_step_type_unknown', `未知步骤类型: ${type || '(空)'} (step=${id})`, { stepId: id, stepType: type })
    const config = raw.config === undefined ? {} : raw.config
    if (!isRecord(config)) throw recipeStepError('recipe_step_invalid', `步骤 ${id} config 必须是对象`, { stepId: id })
    const onFailRaw = raw.on_fail ?? config.on_fail
    return {
      id, name: typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim() : id,
      type, config, on_fail: typeof onFailRaw === 'string' && onFailRaw.trim() !== '' ? onFailRaw.trim() : 'abort',
    }
  })
}

export function runGateStep(step, run, runtime) {
  const previous = run.states[step.id] ?? {}
  run.states[step.id] = { ...previous, status: 'waiting', since: isoNow(runtime), attempts: previous.attempts ?? 0 }
  run.waitingStepId = step.id
  run.status = 'waiting_human'
  return { waiting: true, type: 'gate' }
}

/** gate 人控批准：只有当前等待步骤的 step_id 能推进；错误 step_id 不推进。 */
export function resumeGateStep(run, stepId, decision, runtime = createStepRuntime()) {
  const requested = String(stepId ?? '')
  if (run.status !== 'waiting_human' || run.waitingStepId !== requested) return { ok: false, code: 'recipe_step_not_waiting', waitingStepId: run.waitingStepId ?? null }
  const state = run.states[requested]
  if (!state || state.status !== 'waiting') return { ok: false, code: 'recipe_step_not_waiting', waitingStepId: run.waitingStepId ?? null }
  const approved = typeof decision === 'boolean' ? decision : decision && typeof decision === 'object' ? decision.approved : undefined
  if (typeof approved !== 'boolean') return { ok: false, code: 'recipe_decision_invalid', waitingStepId: run.waitingStepId }
  const comment = decision && typeof decision === 'object' && decision.comment !== undefined ? String(decision.comment) : ''
  const output = { approved, comment }
  run.states[requested] = { ...state, status: approved ? 'success' : 'rejected', output, updatedAt: isoNow(runtime) }
  run.outputs[requested] = output
  run.waitingStepId = null
  if (approved) { run.status = 'running'; run.lastOutput = output }
  else { run.status = 'rejected'; run.result = { status: 'rejected', phase: requested, comment } }
  return { ok: true, approved, output }
}

export function resolveWaitTimeoutMs(step) {
  const cfg = step?.config ?? {}
  if (cfg.timeout_ms !== undefined) {
    const ms = Number(cfg.timeout_ms)
    if (!Number.isFinite(ms) || ms < 0) throw recipeStepError('recipe_step_invalid', `wait 步骤 ${step.id} timeout_ms 非法`, { stepId: step.id })
    return ms
  }
  const hours = cfg.timeout_hours === undefined ? RECIPE_DEFAULT_WAIT_TIMEOUT_HOURS : Number(cfg.timeout_hours)
  if (!Number.isFinite(hours) || hours < 0) throw recipeStepError('recipe_step_invalid', `wait 步骤 ${step.id} timeout_hours 非法`, { stepId: step.id })
  return Math.round(hours * 3_600_000)
}

export function resolveDelayMs(step) {
  const cfg = step?.config ?? {}
  if (cfg.duration_ms !== undefined) {
    const ms = Number(cfg.duration_ms)
    if (!Number.isFinite(ms) || ms < 0) throw recipeStepError('recipe_step_invalid', `delay 步骤 ${step.id} duration_ms 非法`, { stepId: step.id })
    return ms
  }
  const minutes = cfg.duration_minutes === undefined ? RECIPE_DEFAULT_DELAY_MINUTES : Number(cfg.duration_minutes)
  if (!Number.isFinite(minutes) || minutes < 0) throw recipeStepError('recipe_step_invalid', `delay 步骤 ${step.id} duration_minutes 非法`, { stepId: step.id })
  return Math.round(minutes * 60_000)
}

/** wait 外部事实确认：只有 {confirmed:true} 能推进；超时标 timeout，不能当批准。 */
export function resumeWaitStep(run, stepId, decision, runtime = createStepRuntime()) {
  const requested = String(stepId ?? '')
  if (run.status !== 'waiting_event' || run.waitingStepId !== requested) return { ok: false, code: 'recipe_step_not_waiting', waitingStepId: run.waitingStepId ?? null }
  const state = run.states[requested]
  if (!state || state.status !== 'waiting') return { ok: false, code: 'recipe_step_not_waiting', waitingStepId: run.waitingStepId ?? null }
  const confirmed = typeof decision === 'boolean' ? decision : decision && typeof decision === 'object' ? (decision.confirmed ?? decision.received) : undefined
  if (confirmed !== true) return { ok: false, code: 'recipe_decision_invalid', waitingStepId: run.waitingStepId }
  const comment = decision && typeof decision === 'object' && decision.comment !== undefined ? String(decision.comment) : ''
  const output = { received: true, confirmed: true, comment }
  run.states[requested] = { ...state, status: 'success', output, updatedAt: isoNow(runtime) }
  run.outputs[requested] = output
  run.waitingStepId = null
  run.waitingTimeoutAt = null
  run.status = 'running'
  run.lastOutput = output
  return { ok: true, output }
}
