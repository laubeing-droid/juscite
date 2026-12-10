/**
 * Juscite workspace — 配方终态结构化结果消费策略（P02-W16 / U0170 · C024）。
 *
 * 来源登记（见 plugins/dsh-engine/PROVENANCE.md）：
 * - 原件 orchestrate.py 的 run() 边界按记录卡 U0170 归位：它并非文书算法——在
 *   单条 message_delta 内找 JSON、独立校验 intent/params、未部署目标拒绝并审计；
 *   按文本碎片自动触发的移植被明确否决。本文件按 C024 显式结构化结果消费落形。
 * - 跨任务交接只调用 workspace 已注册的 C024 配方入口（registerRecipeEntry），
 *   不在 runtime 读配方；不存在 platform 插件（DSH-REAL-01）。
 *
 * 纪律（验收口径）：
 * - 普通聊天碎片/恶意角色文本/未知目标/错误参数：一律不派发。
 * - 合法结构化结果只派一次（同来源 message_delta 幂等）。
 * - 附文（delta 里的说明性文字）只作数据，不作触发。
 * - 未部署目标拒绝并审计：本机只记录拒绝原因与键名，不写案情内容。
 * - 审计错误不导致重复派发：审计失败被吞掉但不改变派发决定、不重试派发。
 */

/** 已部署目标 → 允许意图组合（workspace 运行时通过 registerRecipeEntry 登记；
 * 未登记的目标一律拒绝）。 */
const deployedRecipes = new Map()

/** 审计环（本机内存，最近 200 条；拒绝原因/键名，不含案情文本）。 */
const auditTrail = []
const AUDIT_LIMIT = 200

/**
 * 注册 C024 配方入口（workspace 已部署配方在此登记；重复登记同名目标以最后一次为准）。
 * @param {{ target: string, intents: string[], dispatch: (intent: string, params: object) => Promise<object> }} entry
 */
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
  if (params === null || typeof params !== 'object' || Array.isArray(params)) errors.push('params 必须是普通对象')
  return { ok: errors.length === 0, errors }
}

/** 审计（拒绝原因/键名；不写案情）。审计自身失败不外抛——调用方的派发决定不受影响。 */
export function auditDispatch(entry) {
  try {
    auditTrail.push({ ...entry, at: new Date().toISOString() })
    if (auditTrail.length > AUDIT_LIMIT) auditTrail.splice(0, auditTrail.length - AUDIT_LIMIT)
  } catch { /* 审计错误不导致重复派发/不改变决定 */ }
}

/** 从单条 message_delta 文本中提取 JSON 载荷（容忍围栏/前后附文；附文只作数据）。 */
function extractDeltaJson(text) {
  const body = String(text ?? '').trim()
  const fenced = body.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const inner = fenced ? fenced[1].trim() : body
  const start = inner.indexOf('{')
  const end = inner.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try { return JSON.parse(inner.slice(start, end + 1)) } catch { return null }
}

/** 本机审计读取面（诊断用；拒绝原因/键名）。 */
export function readRecipeAudit({ limit = 50 } = {}) {
  return auditTrail.slice(-Math.max(1, Math.min(Number(limit) || 50, AUDIT_LIMIT)))
}

/** 已成功派发的幂等键（合法结构化结果只派一次；同键重复消费直接拒绝派发）。 */
const dispatchedKeys = new Set()

/**
 * 消费一条终态 message_delta：只在同一条 delta 内找 JSON；独立校验 intent/params
 * 与目标-意图组合；全部通过才经已注册的 dispatch 派发一次（同 deltaKey 幂等——
 * 合法结构化结果只派一次）；拒绝/失败均不派发并审计。
 * @param {string|{type?: string, text?: string}} messageDelta - 单条 delta（或其文本）。
 * @param {{ deltaKey?: string }} [options] - 幂等键（缺省用 delta 文本自身哈希近似）。
 * @returns {Promise<{dispatched: boolean, reason: string, result?: object, errors?: string[]}>}
 */
export async function consumeStructuredResult(messageDelta, { deltaKey } = {}) {
  const text = typeof messageDelta === 'string' ? messageDelta : String(messageDelta?.text ?? '')
  const key = String(deltaKey ?? '') || `sha:${Buffer.from(text).toString('base64url').slice(0, 48)}`
  const payload = extractDeltaJson(text)
  if (payload === null || typeof payload !== 'object') {
    auditDispatch({ kind: 'reject', deltaKey: key, reason: 'no_structured_json', keys: [] })
    return { dispatched: false, reason: 'no_structured_json' }
  }
  const target = payload.target
  const intent = payload.intent
  const params = payload.params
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
    dispatchedKeys.add(key) // 只在成功派发后记幂等键；派发失败允许显式重试，不重复自动派发
    auditDispatch({ kind: 'dispatch', deltaKey: key, target, intent, keys: Object.keys(params ?? {}) })
    return { dispatched: true, reason: 'ok', result }
  } catch (error) {
    // 派发失败：如实审计；不自动重试（审计错误不导致重复派发）。
    auditDispatch({ kind: 'dispatch_error', deltaKey: key, target, intent, reason: error instanceof Error ? error.message : String(error) })
    return { dispatched: false, reason: 'dispatch_error' }
  }
}
