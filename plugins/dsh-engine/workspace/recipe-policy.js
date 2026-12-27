/**
 * Juscite workspace — 配方终态结构化结果消费策略（P02-W16 / U0170 · C024）
 * 与本地配方编排/校验/七类步骤执行器统一入口。
 */
import { isRecord } from './lib/shared.js'

export { RECIPES, RECIPE_TOOL_TABLE } from './core/recipe-catalog.js'
export {
  createRecipePolicy,
  effectiveTools,
  lintRecipe,
  renderRecipeDraft,
  renderSteering,
  validateLeafOutput,
} from './core/recipe-validate.js'
export {
  RECIPE_STEP_TYPES,
  RecipeStepError,
  evalConditionStep,
  resolveDelayMs,
  resolveWaitTimeoutMs,
  resumeGateStep,
  resumeWaitStep,
  runGateStep,
  validateLocalRecipeSteps,
} from './core/recipe-step-state.js'
export {
  createRecipeStepRunner,
  dispatchStep,
  listRecipeRuns,
  resumeLocalRecipeStep,
  runActivityStep,
  runDelayStep,
  runHttpStep,
  runLlmStep,
  runLocalRecipeSteps,
  runWaitStep,
} from './core/recipe-step-exec.js'

const deployedRecipes = new Map()
const auditTrail = []
const AUDIT_LIMIT = 200
const dispatchedKeys = new Set()

/** 注册 C024 配方入口（workspace 已部署配方在此登记；重复登记同名目标以最后一次为准）。 */
export function registerRecipeEntry({ target, intents, dispatch }) {
  const name = String(target ?? '').trim()
  if (name === '') throw new Error('配方目标名不能为空')
  if (typeof dispatch !== 'function') throw new Error(`配方 ${name} 缺执行入口（dispatch）`)
  const list = Array.isArray(intents) ? intents.map(String).filter((intent) => intent.trim() !== '') : []
  deployedRecipes.set(name, { intents: new Set(list), dispatch })
  return { target: name, intents: list }
}

/** 独立校验 intent/params 与目标-意图组合：目标已部署？意图在白名单？params 是普通对象？ */
export function validateIntentParams(target, intent, params) {
  const errors = []
  const recipe = deployedRecipes.get(String(target ?? '').trim())
  if (!recipe) errors.push(`未部署目标：${String(target ?? '')}`)
  else if (!recipe.intents.has(String(intent ?? '').trim())) errors.push(`目标 ${target} 不允许意图：${String(intent ?? '')}（允许：${[...recipe.intents].join('/') || '无'}）`)
  if (!isRecord(params)) errors.push('params 必须是普通对象')
  return { ok: errors.length === 0, errors }
}

/** 审计（拒绝原因/键名；不写案情）。审计自身失败不外抛——调用方的派发决定不受影响。 */
export function auditDispatch(entry) {
  try {
    auditTrail.push({ ...entry, at: new Date().toISOString() })
    if (auditTrail.length > AUDIT_LIMIT) auditTrail.splice(0, auditTrail.length - AUDIT_LIMIT)
  } catch { /* 审计错误不导致重复派发/不改变决定 */ }
}

function extractDeltaJson(text) {
  const body = String(text ?? '').trim()
  const fenced = body.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const inner = fenced ? fenced[1].trim() : body
  const start = inner.indexOf('{')
  const end = inner.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try { return JSON.parse(inner.slice(start, end + 1)) } catch { return null }
}

export function readRecipeAudit({ limit = 50 } = {}) {
  return auditTrail.slice(-Math.max(1, Math.min(Number(limit) || 50, AUDIT_LIMIT)))
}

/** 消费一条终态 message_delta：只在同一条 delta 内找 JSON；独立校验 intent/params；幂等派发。 */
export async function consumeStructuredResult(messageDelta, { deltaKey } = {}) {
  const text = typeof messageDelta === 'string' ? messageDelta : String(messageDelta?.text ?? '')
  const key = String(deltaKey ?? '') || `sha:${Buffer.from(text).toString('base64url').slice(0, 48)}`
  const payload = extractDeltaJson(text)
  if (payload === null || typeof payload !== 'object') {
    auditDispatch({ kind: 'reject', deltaKey: key, reason: 'no_structured_json', keys: [] })
    return { dispatched: false, reason: 'no_structured_json' }
  }
  const { target, intent, params } = payload
  const verdict = validateIntentParams(target, intent, params)
  if (!verdict.ok) {
    auditDispatch({ kind: 'reject', deltaKey: key, reason: 'validation_failed', keys: Object.keys(payload), errors: verdict.errors })
    return { dispatched: false, reason: 'validation_failed', errors: verdict.errors }
  }
  if (dispatchedKeys.has(key)) {
    auditDispatch({ kind: 'reject', deltaKey: key, reason: 'already_dispatched', keys: Object.keys(params ?? {}) })
    return { dispatched: false, reason: 'already_dispatched' }
  }
  const recipe = deployedRecipes.get(String(target).trim())
  try {
    const result = await recipe.dispatch(String(intent).trim(), params)
    dispatchedKeys.add(key)
    auditDispatch({ kind: 'dispatch', deltaKey: key, target, intent, keys: Object.keys(params ?? {}) })
    return { dispatched: true, reason: 'ok', result }
  } catch (error) {
    auditDispatch({ kind: 'dispatch_error', deltaKey: key, target, intent, reason: error instanceof Error ? error.message : String(error) })
    return { dispatched: false, reason: 'dispatch_error' }
  }
}
