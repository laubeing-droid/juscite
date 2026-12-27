import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { loopback } from '../research.js'
import { createRecipePolicy, lintRecipe, effectiveTools, RECIPES, RECIPE_TOOL_TABLE, validateLeafOutput, renderSteering, renderRecipeDraft, createRecipeStepRunner } from '../recipe-policy.js'

const recipeToolError = (code, extra = {}) => Object.assign(new Error(code), { name: 'ToolError', code, ...extra })

function getEnabledToolIds(config) {
  const configured = config.recipeEnabledTools ?? config.enabledTools
  if (Array.isArray(configured)) return configured.filter(id => typeof id === 'string' && id.trim() !== '')
  if (configured && typeof configured === 'object') return Object.keys(configured).filter(id => configured[id])
  return Object.keys(RECIPE_TOOL_TABLE).filter(id => RECIPE_TOOL_TABLE[id] === 'read')
}

async function runSingleRecipe({ config, recipePolicy, recipeLoopback, docsWrite }, args, exec = {}) {
  const recipeId = String(args?.recipeId ?? '').trim(), recipe = RECIPES[recipeId]
  if (!recipe) throw recipeToolError('recipe_lint_failed', { reasons: [{ recipe: recipeId, role: 'leaf', tool: null }] })
  const lint = lintRecipe(recipe)
  if (!lint.ok) throw recipeToolError('recipe_lint_failed', { reasons: lint.reasons })
  if (!recipePolicy.isEnabled(recipe.id)) throw recipeToolError('recipe_disabled', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
  const caseId = String(args?.caseId ?? '').trim(), inputs = args?.inputs === undefined ? {} : args.inputs
  if (!caseId || inputs === null || typeof inputs !== 'object' || Array.isArray(inputs)) throw recipeToolError('recipe_inputs_invalid')
  const effective = effectiveTools(recipe, getEnabledToolIds(config))
  if (!effective.ok) throw recipeToolError(effective.reason || 'no_tools_enabled', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
  if (exec?.signal?.aborted) throw recipeToolError('recipe_cancelled')
  const threadId = typeof exec?.threadId === 'string' ? exec.threadId.trim() : ''
  if (!threadId) throw recipeToolError('recipe_context_missing')
  let record
  try {
    record = await recipeLoopback('/v1/runtime/delegation/child-run', {
      method: 'POST', ...(exec?.signal ? { signal: exec.signal } : {}),
      body: { threadId, ...(exec?.turnId ? { turnId: exec.turnId } : {}), ...(exec?.callId ? { callId: `recipe:${recipe.id}:${exec.callId}` } : {}), prompt: renderSteering(recipe, { caseId, inputs }), toolPolicy: { mode: 'allow', allow: effective.tools }, recipeId: recipe.id, leafRole: recipe.leaf.role },
    })
  } catch (error) {
    if (error?.name === 'AbortError' || exec?.signal?.aborted) throw recipeToolError('recipe_cancelled')
    if (error?.name === 'ToolError') throw error
    throw recipeToolError('recipe_leaf_run_failed', { detail: String(error instanceof Error ? error.message : error).slice(0, 200), reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw recipeToolError('recipe_leaf_run_failed', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
  if (record.status !== 'completed') throw recipeToolError(record.status === 'aborted' || record.status === 'cancelled' ? 'recipe_cancelled' : 'recipe_leaf_run_failed', { status: String(record.status ?? ''), reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] })
  let leaf
  try { leaf = JSON.parse(String(record.summary ?? '').trim()) } catch { throw recipeToolError('recipe_leaf_schema_failed', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: 'leaf.json' }] }) }
  const verdict = validateLeafOutput(recipe, leaf)
  if (!verdict.ok) throw recipeToolError('recipe_leaf_schema_failed', { reasons: verdict.errors })
  const draftInput = { title: `配方稿 · ${recipe.id} · ${caseId}`, content: renderRecipeDraft(recipe, leaf), caseId, kind: 'recipe_draft', artifact_role: 'deliverable', source_of: `recipe:${recipe.id}:${caseId}` }
  let document
  try { document = await docsWrite.create(draftInput) } catch { throw recipeToolError('recipe_draft_save_failed', { reasons: [{ recipe: recipe.id, role: 'leaf', tool: null }] }) }
  return { ok: true, recipeId: recipe.id, role: recipe.leaf.role, leaf, draft: { documentId: document.id, title: document.title, revision: document.revision, content: document.content ?? draftInput.content } }
}

function readRecipeHttpTargets(config, dataDir) {
  const list = []
  const push = e => { if (typeof e === 'string' && e.trim()) list.push(e.trim()); else if (e && typeof e === 'object' && typeof e.url === 'string' && e.url.trim()) list.push(e.url.trim()) }
  if (Array.isArray(config.recipeHttpTargets)) config.recipeHttpTargets.forEach(push)
  if (dataDir) {
    const file = join(dataDir, 'recipe-http-targets.json')
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8')), entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.targets) ? parsed.targets : null
      if (entries === null) throw new Error('recipe_http_targets_invalid')
      entries.forEach(push)
    }
  }
  return [...new Set(list)]
}

const mapStepToolError = error => (error?.name === 'ToolError' ? error : typeof error?.code === 'string' && error.code ? recipeToolError(error.code, { detail: String(error.message ?? '').slice(0, 300), ...(error.stepId ? { stepId: error.stepId } : {}), ...(Array.isArray(error.reasons) ? { reasons: error.reasons } : {}), ...(Array.isArray(error.tools) ? { tools: error.tools } : {}) }) : error)

const checkStepOutcome = run => {
  if (run.status === 'failed') throw recipeToolError(run.result?.error?.code ?? 'recipe_step_failed', { stepId: run.result?.failedStep ?? null, detail: run.result?.error?.message ?? '' })
  if (run.status === 'rejected') throw recipeToolError('recipe_step_rejected', { stepId: run.result?.phase ?? null, comment: run.result?.comment ?? '' })
  return { ok: true, run }
}

function mountRecipeStepRunner(ctx, config, { dataDir, apiRoute, json }, recipeLoopback) {
  const runner = createRecipeStepRunner({
    dataDir,
    childRun: (body, exec = {}) => recipeLoopback('/v1/runtime/delegation/child-run', { method: 'POST', body, ...(exec.signal ? { signal: exec.signal } : {}) }),
    async callTool(toolName, args, exec = {}) {
      const res = await loopback('/v1/runtime/mcp/call', { method: 'POST', ...(exec.signal ? { signal: exec.signal } : {}), body: { toolId: 'juscite-dsh/' + toolName, threadId: exec.threadId ?? '', ...(exec.turnId ? { turnId: exec.turnId } : {}), arguments: args && typeof args === 'object' ? args : {}, ...(exec.callId ? { callId: exec.callId } : {}) } })
      if (res && res.isError === true) throw Object.assign(new Error('recipe_activity_tool_failed'), { code: 'recipe_activity_tool_failed' })
      return res?.result ?? res
    },
    async isPublicTool(toolName) {
      const catalog = await loopback('/v1/runtime/mcp/catalog', { method: 'GET' })
      const tools = Array.isArray(catalog?.tools) ? catalog.tools : []
      return tools.some(r => r?.toolId === 'juscite-dsh/' + toolName || r?.toolName === toolName)
    },
    httpTargets: () => readRecipeHttpTargets(config, dataDir),
  })
  ctx.effect(() => () => runner.dispose())
  ctx.tools.register(defineTool({
    name: 'workspace_recipe_steps_run', policy: 'on-request',
    description: '运行一条本地七步配方（gate/wait/condition/delay/llm/http/activity）到等待点或终态：gate/wait 挂起等人控 resume，delay 持久到期续跑，llm 走同 Pi 受限子回合，http 只发往用户配置目标，activity 只调当前公开 DSH 工具；code 与未知类型具名拒绝。',
    parameters: { runId: { type: 'string' }, recipeId: { type: 'string' }, caseId: { type: 'string' }, inputs: { type: 'json' }, steps: { type: 'json', required: true }, recipeTools: { type: 'json' }, enabledTools: { type: 'json' } },
    async execute(args, exec) {
      try { return checkStepOutcome(await runner.run({ runId: args?.runId, recipeId: args?.recipeId, caseId: args?.caseId, inputs: args?.inputs, steps: args?.steps, recipeTools: args?.recipeTools, enabledTools: args?.enabledTools, threadId: exec?.threadId, turnId: exec?.turnId, callId: exec?.callId, signal: exec?.signal })) }
      catch (error) { throw mapStepToolError(error) }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'workspace_recipe_steps_resume', policy: 'on-request',
    description: '人控续步/取消/重试本地配方运行：gate 传 {approved,comment}，wait 传 {confirmed,comment}；错误 step_id 不推进；{cancel:true} 取消并保已成功产物；{retry:true} 只重做失败步骤。',
    parameters: { runId: { type: 'string', required: true }, stepId: { type: 'string' }, decision: { type: 'json' } },
    async execute(args, exec) {
      try {
        const res = await runner.resume({ runId: args?.runId, stepId: args?.stepId, decision: args?.decision, signal: exec?.signal })
        if (!res.ok) throw recipeToolError(res.code, { ...(res.waitingStepId !== undefined ? { waitingStepId: res.waitingStepId } : {}), ...(res.failedStep !== undefined ? { failedStep: res.failedStep } : {}), detail: res.error ?? '' })
        return checkStepOutcome(res.run)
      } catch (error) { throw mapStepToolError(error) }
    },
  }))
  apiRoute('/recipe/steps', ['GET', 'HEAD'], async req => {
    const runId = String(new URL(req.url).searchParams.get('runId') ?? '').trim()
    if (!runId) return json({ ok: true, runs: runner.list() })
    const run = runner.get(runId)
    return run ? json({ ok: true, run }) : json({ ok: false, code: 'recipe_run_not_found', error: `配方运行不存在: ${runId}` }, 404)
  })
  apiRoute('/recipe/steps/resume', ['POST'], async req => {
    const b = (await req.json()) ?? {}, res = await runner.resume({ runId: b.runId, stepId: b.stepId, decision: b.decision })
    return res.ok ? json({ ok: true, run: res.run }) : json({ ok: false, code: res.code, error: res.error, ...(res.waitingStepId !== undefined ? { waitingStepId: res.waitingStepId } : {}), ...(res.failedStep !== undefined ? { failedStep: res.failedStep } : {}) }, res.httpStatus ?? 409)
  })
}

export function mountRecipesRoutes(ctx, config, env) {
  const { apiRoute, json, docsWrite } = env
  const recipePolicy = createRecipePolicy({ dataDir: process.env.JUSCITE_DATA_DIR })
  const recipeLoopback = typeof config.loopback === 'function' ? config.loopback : loopback
  ctx.tools.register(defineTool({ name: 'workspace_recipes_list', policy: 'auto', description: '列出五类本地律师配方（docket/launch/reg/renewal/diligence）的说明、启用态与各自合法只读工具清单；启用/停用由律师经 HTTP 路由决定，模型不能自行启用。', parameters: {}, async execute() { return { ok: true, recipes: recipePolicy.list() } } }))
  ctx.tools.register(defineTool({ name: 'workspace_recipe_run', policy: 'on-request', description: '在律师已启用的前提下运行一条本地配方：先 lint 与启用态校验，再以配方声明的受控只读工具子集经现 child-run 委托叶子执行；叶 JSON 必须先过配方 schema 校验才落成可回读草稿，失败/取消不交父级原始输出。', parameters: { recipeId: { type: 'string', required: true }, caseId: { type: 'string', required: true }, inputs: { type: 'json' } }, execute: (args, exec) => runSingleRecipe({ config, recipePolicy, recipeLoopback, docsWrite }, args, exec) }))
  apiRoute('/recipes', ['GET', 'HEAD'], async () => json({ ok: true, recipes: recipePolicy.list() }))
  apiRoute('/recipes/enabled', ['POST'], async req => { const b = (await req.json()) ?? {}, saved = recipePolicy.setEnabled(String(b.recipeId ?? b.id ?? '').trim(), b.enabled); return json({ ok: true, recipe: { id: saved.id, enabled: saved.enabled } }) })
  mountRecipeStepRunner(ctx, config, env, recipeLoopback)
}
