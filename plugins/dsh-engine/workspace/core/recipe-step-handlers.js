import { isRecord } from '../lib/shared.js'
import { RECIPE_TOOL_TABLE } from './recipe-catalog.js'
import { effectiveTools, lintRecipe } from './recipe-validate.js'
import {
  RECIPE_DEFAULT_HTTP_TIMEOUT_MS, RECIPE_MAX_HTTP_BODY_CHARS,
  recipeRunContext, recipeStepError, renderRecipeTemplate,
} from './recipe-step-state.js'

function recipeStepAllowedTools(run, step) {
  const declared = Array.isArray(run.recipeTools) ? run.recipeTools : []
  const lintVerdict = lintRecipe({ id: run.recipeId || 'local-recipe', leaf: { tools: declared, schema: { type: 'object' } } })
  if (!lintVerdict.ok) throw recipeStepError('recipe_step_tool_denied', `配方声明工具不允许进入 llm allow 清单（步骤 ${step.id}）`, { stepId: step.id, reasons: lintVerdict.reasons })
  const base = effectiveTools({ leaf: { tools: declared } }, run.enabledTools)
  if (!base.ok) throw recipeStepError('no_tools_enabled', `配方 ${run.runId} 没有可用工具（步骤 ${step.id}）`, { stepId: step.id, reasons: [{ recipe: run.recipeId ?? '', role: 'leaf', tool: null }] })
  let allow = base.tools
  if (step.config?.tools !== undefined) {
    if (!Array.isArray(step.config.tools) || step.config.tools.length === 0) throw recipeStepError('recipe_step_tool_denied', `llm 步骤 ${step.id} tools 必须是非空白名单`, { stepId: step.id })
    const filtered = []
    for (const raw of step.config.tools) {
      const tool = typeof raw === 'string' ? raw.trim() : ''
      if (tool === '' || !allow.includes(tool)) throw recipeStepError('recipe_step_tool_denied', `llm 步骤 ${step.id} 请求 allow 之外的工具: ${String(raw)}`, { stepId: step.id, tool: String(raw) })
      if (!filtered.includes(tool)) filtered.push(tool)
    }
    allow = filtered
  }
  if (allow.length === 0) throw recipeStepError('no_tools_enabled', `llm 步骤 ${step.id} allow 为空`, { stepId: step.id })
  return allow
}

/** llm：同 Pi 单一子回合（调用方注入 child-run），allow 取配方交集且不得被模型扩大。 */
export async function runLlmStep(step, run, runtime) {
  if (typeof runtime.childRun !== 'function') throw recipeStepError('recipe_llm_child_run_unavailable', `llm 步骤 ${step.id} 缺少受限 child-run 注入`, { stepId: step.id })
  const allow = recipeStepAllowedTools(run, step)
  const context = recipeRunContext(run)
  const prompt = [renderRecipeTemplate(step.config?.system_prompt ?? '', context), renderRecipeTemplate(step.config?.user_prompt_template ?? step.config?.prompt ?? '', context)].filter(Boolean).join('\n\n')
  const body = {
    threadId: run.threadId, ...(run.turnId ? { turnId: run.turnId } : {}), callId: `recipe-step:${run.runId}:${step.id}`,
    prompt, toolPolicy: { mode: 'allow', allow }, recipeId: run.recipeId || 'local-recipe', stepId: step.id, runId: run.runId,
    leafRole: typeof step.config?.role === 'string' && step.config.role.trim() !== '' ? step.config.role.trim() : 'recipe-step-llm',
  }
  let record
  try { record = await runtime.childRun(body, { signal: runtime.signal, run, step }) } catch (error) {
    if (runtime.signal?.aborted || error?.name === 'AbortError') throw recipeStepError('recipe_cancelled', `llm 步骤 ${step.id} 已取消`, { stepId: step.id })
    throw recipeStepError('recipe_llm_run_failed', `llm 步骤 ${step.id} 子回合失败: ${String(error?.message ?? error).slice(0, 200)}`, { stepId: step.id })
  }
  if (runtime.signal?.aborted) throw recipeStepError('recipe_cancelled', `llm 步骤 ${step.id} 已取消`, { stepId: step.id })
  if (!isRecord(record)) throw recipeStepError('recipe_llm_run_failed', `llm 步骤 ${step.id} 子回合返回非法记录`, { stepId: step.id })
  if (record.status === 'aborted' || record.status === 'cancelled') throw recipeStepError('recipe_cancelled', `llm 步骤 ${step.id} 子回合已取消`, { stepId: step.id })
  if (record.status !== 'completed') throw recipeStepError('recipe_llm_run_failed', `llm 步骤 ${step.id} 子回合终态 ${String(record.status ?? '')}`, { stepId: step.id })
  const summary = typeof record.summary === 'string' ? record.summary : ''
  let parsed = null
  if (summary.trim() !== '') { try { parsed = JSON.parse(summary) } catch { parsed = null } }
  const called = []
  const collect = (list) => {
    if (!Array.isArray(list)) return
    for (const row of list) {
      const name = typeof row === 'string' ? row : row?.name ?? row?.tool ?? ''
      if (typeof name === 'string' && name.trim() !== '') called.push(name.trim())
    }
  }
  collect(record.toolCalls)
  if (isRecord(parsed)) { collect(parsed.tool_calls); collect(parsed.toolCalls) }
  const denied = called.filter((name) => !allow.includes(name))
  if (denied.length > 0) throw recipeStepError('recipe_step_tool_denied', `llm 步骤 ${step.id} 越权调用 allow 之外的工具: ${denied.join(',')}`, { stepId: step.id, tools: denied, allow })
  const meta = { text: summary, childId: record.childId ?? record.id ?? null, usage: record.usage ?? null }
  return isRecord(parsed) ? { json: parsed, ...meta } : meta
}

async function resolveRecipeHttpTargets(runtime) {
  let raw
  try { raw = typeof runtime.httpTargets === 'function' ? await runtime.httpTargets() : runtime.httpTargets }
  catch (error) { throw recipeStepError('recipe_http_targets_invalid', `http 目标配置非法: ${String(error?.message ?? error).slice(0, 200)}`) }
  if (!Array.isArray(raw)) return []
  const targets = []
  for (const entry of raw) {
    const url = typeof entry === 'string' ? entry.trim() : entry && typeof entry === 'object' ? String(entry.url ?? '').trim() : ''
    if (url !== '' && !targets.includes(url)) targets.push(url)
  }
  return targets
}

/** http：只发往用户配置的确定目标（精确 URL 匹配）；未配置目标具名拒绝且不发请求。 */
export async function runHttpStep(step, run, runtime) {
  const context = recipeRunContext(run)
  const url = renderRecipeTemplate(step.config?.url ?? '', context)
  if (url === '') throw recipeStepError('recipe_http_target_not_configured', `http 步骤 ${step.id} 未配置目标 url`, { stepId: step.id })
  if (!(await resolveRecipeHttpTargets(runtime)).includes(url)) throw recipeStepError('recipe_http_target_not_configured', `http 步骤 ${step.id} 目标未在用户配置中: ${url}`, { stepId: step.id, url })
  let parsedUrl
  try { parsedUrl = new URL(url) } catch { throw recipeStepError('recipe_http_target_invalid', `http 步骤 ${step.id} 目标非法: ${url}`, { stepId: step.id }) }
  if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username !== '' || parsedUrl.password !== '') {
    throw recipeStepError('recipe_http_target_invalid', `http 步骤 ${step.id} 只允许无凭据 http(s) 目标: ${url}`, { stepId: step.id })
  }
  const method = String(step.config?.method ?? 'GET').trim().toUpperCase() || 'GET'
  const headers = {}
  if (isRecord(step.config?.headers)) {
    for (const [key, value] of Object.entries(step.config.headers)) {
      if (value !== undefined && value !== null) headers[String(key)] = renderRecipeTemplate(value, context)
    }
  }
  let body
  if (step.config?.body !== undefined && step.config.body !== null && method !== 'GET' && method !== 'HEAD') {
    body = typeof step.config.body === 'string' ? renderRecipeTemplate(step.config.body, context) : JSON.stringify(step.config.body)
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json'
  }
  const timeoutMs = Number(step.config?.timeout_ms ?? RECIPE_DEFAULT_HTTP_TIMEOUT_MS)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw recipeStepError('recipe_step_invalid', `http 步骤 ${step.id} timeout_ms 非法`, { stepId: step.id })
  if (typeof runtime.fetchImpl !== 'function') throw recipeStepError('recipe_http_unavailable', `http 步骤 ${step.id} 缺少 fetch 实现`, { stepId: step.id })
  const signals = [AbortSignal.timeout(timeoutMs), ...(runtime.signal ? [runtime.signal] : [])]
  const signal = typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : signals[0]
  let response
  try { response = await runtime.fetchImpl(url, { method, headers, ...(body === undefined ? {} : { body }), signal, redirect: 'error' }) } catch (error) {
    if (runtime.signal?.aborted || error?.name === 'AbortError') throw recipeStepError('recipe_cancelled', `http 步骤 ${step.id} 已取消`, { stepId: step.id })
    throw recipeStepError('recipe_http_request_failed', `http 步骤 ${step.id} 请求失败: ${String(error?.message ?? error).slice(0, 200)}`, { stepId: step.id })
  }
  let text = ''
  try { text = await response.text() } catch { text = '' }
  if (text.length > RECIPE_MAX_HTTP_BODY_CHARS) text = text.slice(0, RECIPE_MAX_HTTP_BODY_CHARS)
  let parsedBody = null
  if (text.trim() !== '') { try { parsedBody = JSON.parse(text) } catch { parsedBody = null } }
  if (response.ok !== true) throw recipeStepError('recipe_http_request_failed', `http 步骤 ${step.id} 返回 HTTP ${response.status}`, { stepId: step.id, status: response.status })
  return { status: response.status, ok: true, body: parsedBody ?? text }
}

/** activity：只允许当前公开 DSH 工具（经注入 callTool 调用，不直开内部函数）。 */
export async function runActivityStep(step, run, runtime) {
  const tool = String(step.config?.tool ?? step.config?.toolId ?? '').trim()
  if (tool === '') throw recipeStepError('recipe_activity_tool_unknown', `activity 步骤 ${step.id} 未指定公开 DSH 工具`, { stepId: step.id })
  let isPublic = false
  if (typeof runtime.isPublicTool === 'function') {
    try { isPublic = await runtime.isPublicTool(tool, { run, step }) === true } catch (error) {
      if (runtime.signal?.aborted || error?.code === 'recipe_cancelled') throw error
      throw recipeStepError('recipe_activity_catalog_unavailable', `activity 步骤 ${step.id} 无法核对公开工具面: ${String(error?.message ?? error).slice(0, 200)}`, { stepId: step.id, tool })
    }
  } else isPublic = Object.prototype.hasOwnProperty.call(RECIPE_TOOL_TABLE, tool)
  if (!isPublic) throw recipeStepError('recipe_activity_tool_unknown', `activity 步骤 ${step.id} 工具不是当前公开 DSH 工具: ${tool}`, { stepId: step.id, tool })
  if (typeof runtime.callTool !== 'function') throw recipeStepError('recipe_activity_tool_unavailable', `activity 步骤 ${step.id} 缺少工具调用通道`, { stepId: step.id, tool })
  const rawArgs = step.config?.args ?? {}
  if (!isRecord(rawArgs)) throw recipeStepError('recipe_step_invalid', `activity 步骤 ${step.id} args 必须是对象`, { stepId: step.id })
  const context = recipeRunContext(run), args = {}
  for (const [key, value] of Object.entries(rawArgs)) args[key] = typeof value === 'string' ? renderRecipeTemplate(value, context) : value
  let result
  try {
    result = await runtime.callTool(tool, args, { threadId: run.threadId, turnId: run.turnId, callId: `recipe-step:${run.runId}:${step.id}`, stepId: step.id, runId: run.runId, signal: runtime.signal })
  } catch (error) {
    if (runtime.signal?.aborted || error?.name === 'AbortError') throw recipeStepError('recipe_cancelled', `activity 步骤 ${step.id} 已取消`, { stepId: step.id })
    const code = typeof error?.code === 'string' && error.code !== '' && error.code !== 'ToolError' ? error.code : 'recipe_activity_tool_failed'
    throw recipeStepError(code, `activity 步骤 ${step.id} 工具 ${tool} 失败: ${String(error?.message ?? error).slice(0, 200)}`, { stepId: step.id, tool })
  }
  if (!isRecord(result)) throw recipeStepError('recipe_activity_tool_failed', `activity 步骤 ${step.id} 工具 ${tool} 返回非对象`, { stepId: step.id, tool })
  if (result.isError === true) throw recipeStepError('recipe_activity_tool_failed', `activity 步骤 ${step.id} 工具 ${tool} 返回 isError`, { stepId: step.id, tool })
  if (typeof result.error_code === 'string' && result.error_code !== '') throw recipeStepError('recipe_activity_tool_failed', `activity 步骤 ${step.id} 工具 ${tool} 返回 ${result.error_code}`, { stepId: step.id, tool, error_code: result.error_code })
  return result
}
