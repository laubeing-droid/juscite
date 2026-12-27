import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createOcrProbes } from '../material-ocr.js'
import { resolvedAddressFetch } from '../web-network.mjs'
import { loopback } from '../research.js'
import { createWebResearchTools } from '../web-research.mjs'
import { registerWebSearch, createWebSearchSender, discoverMcpSearch, PUBLIC_SEARCH_BACKENDS } from '../web-search.js'
import { workspaceWebSearch, availableWebSearchEngines } from '../web-search.mjs'
import { mountProviderStatus, mountOcrStatus } from '../provider-status.js'
import { mountUsageAnalytics, composeReadiness } from '../usage-analytics.js'
import { nowIso, readJsonSync } from '../lib/shared.js'

const THINKING_LEVELS = ['off', 'low', 'high', 'max']
const ROLE_KEYS = ['agent', 'vision', 'materialAnalysis']

function writeAtomicPrivate(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path + '.tmp', JSON.stringify(value), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

async function nativeWebSearchSupport() {
  const raw = process.env.JUSCITE_MODEL_PROVIDERS
  if (!raw) return { supported: false }
  try {
    const parsed = JSON.parse(raw), list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.providers) ? parsed.providers : []
    for (const provider of list) {
      if (provider?.enabled === false) continue
      for (const model of Array.isArray(provider?.models) ? provider.models : []) {
        if (model?.enabled !== false && model?.capabilities?.nativeSearch === true) return { supported: true, providerID: provider.providerID ?? provider.id ?? null }
      }
    }
  } catch { /* ignore */ }
  return { supported: false }
}

function mountWebSearchAndResearchTools(ctx, { apiRoute, json, researchService }) {
  const webFetchExternal = async (url, init) => { ctx.connection.assertOutbound(new URL(url).hostname); if (init) return fetch(url, { ...init, redirect: 'error' }) }
  registerWebSearch(ctx, { defineTool, fetchExternal: webFetchExternal })
  const webSearchPublicFetch = async (url, init) => { ctx.connection.assertOutbound(new URL(url).hostname); return resolvedAddressFetch(url, init) }
  const webSearchDeps = {
    keychain: ctx.keychain, fetchExternal: webSearchPublicFetch, publicFetch: webSearchPublicFetch,
    discoverMcp: async () => { try { return discoverMcpSearch(await loopback('/v1/runtime/mcp/catalog', { method: 'GET' })) } catch { return null } },
    nativeSupport: nativeWebSearchSupport,
    recordSearch: event => researchService.recordSearchEvent({ ...event, tool: 'workspace_web_search' }),
  }
  apiRoute('/websearch', ['GET', 'HEAD', 'POST'], async req => {
    if (req.method !== 'POST') return json({ ok: true, ...(await availableWebSearchEngines(webSearchDeps)) })
    const b = (await req.json()) ?? {}, timeout = AbortSignal.timeout(15_000)
    return json(await workspaceWebSearch({ query: b.query, engine: b.backend ?? b.engine, count: b.count }, { ...webSearchDeps, signal: req.signal ? AbortSignal.any([req.signal, timeout]) : timeout }))
  })
  ctx.tools.register(defineTool({
    name: 'workspace_web_search',
    description: `Search the public web through the workspace route (web-search.mjs): public HTML backends (${PUBLIC_SEARCH_BACKENDS.join('/')}), Tavily API when a key is configured, discovered MCP search first, or native search only when the configured provider declares support. Returns real engine/sources/scope; no key, HTTP 429, empty results and not-executed are named; generated summaries are not original text or statute; never put case facts, client names, or document text into the query.`,
    parameters: { query: { type: 'string', required: true }, backend: { type: 'string' }, count: { type: 'integer' } }, policy: 'on-request',
    async execute(args, exec) {
      const timeout = AbortSignal.timeout(15_000), signal = exec?.signal ? AbortSignal.any([exec.signal, timeout]) : timeout
      const result = await workspaceWebSearch({ query: args?.query, engine: args?.backend ?? args?.engine, count: args?.count }, { ...webSearchDeps, signal })
      return Number.isInteger(args?.count) && args.count > 0 && Array.isArray(result.sources) && result.sources.length > args.count ? { ...result, sources: result.sources.slice(0, Math.min(args.count, 12)), truncated: true } : result
    },
  }))
  const webQuestionThread = { current: '' }, turnStates = new Map(), inFlight = new Set()
  const webResearch = createWebResearchTools({
    confirmOutbound: async ({ kind, query }) => {
      if (!ctx.questions?.ask) return false
      const res = await ctx.questions.ask({ threadId: webQuestionThread.current ?? '', prompt: `模型想把下面的${kind === 'web_search' ? '搜索词' : '地址'}发往公开网络服务（查询经第三方，遵守隐私保护；案件信息不会入词）。允许吗？`, questions: [{ id: 'approve', label: '拟送出的公开词', kind: 'choice', options: [{ value: 'approve', label: '允许本次外发' }, { value: 'reject', label: '拒绝（本次不外发）' }], value: query }] })
      const a = res?.answers?.[0]?.value ?? res?.answers?.[0]
      return a === 'approve' || a === 'true' || a === true
    },
    fetchExternal: webFetchExternal, sendSearch: createWebSearchSender({ keychain: ctx.keychain, fetchExternal: webFetchExternal }),
  })
  ctx.effect(() => () => { for (const c of inFlight) c.abort() })
  const runWebTool = toolName => async (args, exec) => {
    const turnId = exec?.turnId
    if (typeof turnId !== 'string' || !turnId) return { error: webResearch.webToolErrorMessage('unavailable'), error_code: 'unavailable' }
    if (!turnStates.has(turnId)) turnStates.set(turnId, webResearch.createWebTurnState(''))
    if (turnStates.size > 64) { const oldest = turnStates.keys().next().value; if (oldest !== undefined && oldest !== turnId) turnStates.delete(oldest) }
    const controller = new AbortController()
    if (exec?.signal) { if (exec.signal.aborted) return { error: '已取消，未外发。', error_code: 'failed' }; exec.signal.addEventListener('abort', () => controller.abort(), { once: true }) }
    inFlight.add(controller); webQuestionThread.current = typeof exec?.threadId === 'string' ? exec.threadId : ''
    try { const r = await webResearch.runWebToolCall({ name: toolName, id: exec?.callId ?? `call_${inFlight.size}`, input: args ?? {} }, webResearch.makeContext(turnStates.get(turnId), { signal: controller.signal, write: () => {} })); return { content: r.content, event: r.event } }
    finally { inFlight.delete(controller) }
  }
  const [wt0, wt1] = webResearch.webToolsFor()
  ctx.tools.register(defineTool({ name: 'web_research', description: wt0.description, parameters: wt0.parameters, execute: runWebTool('web_research') }))
  ctx.tools.register(defineTool({ name: 'read_webpage', description: wt1.description, parameters: wt1.parameters, execute: runWebTool('read_webpage') }))
}

function mountReadinessAndUsageRoutes({ apiRoute, json, materialVideo }) {
  apiRoute('/readiness', ['GET', 'HEAD'], async req => {
    const settled = await Promise.allSettled([
      loopback('/v1/dsh/plugin-api/api/juscite-docs/environment', { method: 'GET', signal: req.signal }),
      loopback('/v1/dsh/plugin-api/api/juscite-knowledge/status', { method: 'POST', body: {}, signal: req.signal }),
      loopback('/v1/juscite.law.library/documents?limit=1', { method: 'GET', signal: req.signal }),
      Promise.resolve(materialVideo?.environment ? materialVideo.environment() : { state: 'not_installed' }),
      loopback('/v1/juscite.settings.book/provider', { method: 'GET', signal: req.signal }),
    ])
    const pick = i => (settled[i].status === 'fulfilled' ? settled[i].value : { __error: settled[i].reason })
    const [docsRaw, knowRaw, lawRaw, videoRaw, bookRaw] = [0, 1, 2, 3, 4].map(pick)
    const msg = v => (v?.__error ? (v.__error instanceof Error ? v.__error.message : String(v.__error)) : '')
    const docs = docsRaw?.__error ? { ok: false, state: 'unavailable', missing: ['docs-worker'], recovery: '挂载/恢复 docs 插件后刷新' } : docsRaw
    const knowledge = knowRaw?.__error ? { ok: false, state: 'unavailable', message: msg(knowRaw), recovery: '启动/恢复知识库 sidecar 与材料索引后刷新' } : knowRaw
    const lawLibrary = lawRaw?.__error ? { ok: false, state: 'unavailable', message: msg(lawRaw), recovery: '启用/更新法库镜像后重试；法库不可用只关闭核法用途，不阻文书编辑与案卷读' } : { ok: true, state: 'available' }
    let video = { state: 'not_installed' }
    if (videoRaw && !videoRaw.__error) {
      if (videoRaw.state === 'not_installed' || !videoRaw.ok) video = { state: videoRaw.state ?? 'not_installed', ok: false }
      else {
        const missing = [...(videoRaw.ffmpeg?.available === false ? ['ffmpeg'] : []), ...(videoRaw.ocr?.available === false ? ['ocr'] : [])]
        video = missing.length ? { state: 'degraded', ok: false, missing, recovery: '检查 video 运行组件（ffmpeg/OCR/转写）后刷新' } : { state: 'available', ok: true }
      }
    }
    const primary = bookRaw?.primary?.providerId ?? null
    return json(composeReadiness({ docs, knowledge, lawLibrary, video, model: { configured: Boolean(primary), primary, state: primary ? 'available' : 'unconfigured' } }))
  })
  apiRoute('/usage/summary', ['GET', 'HEAD'], async req => {
    const settled = await Promise.allSettled([
      loopback('/v1/dsh/plugin-api/api/juscite-docs/state', { method: 'GET', signal: req.signal }),
      loopback('/v1/dsh/plugin-api/api/juscite-docs/documents?limit=500', { method: 'GET', signal: req.signal }),
      loopback('/v1/dsh/plugin-api/api/juscite-cases/mail/jobs', { method: 'GET', signal: req.signal }),
    ])
    const [docsState, docsDocs, mailJobs] = settled.map(s => (s.status === 'fulfilled' ? s.value : null))
    const byteLen = v => Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v ?? ''), 'utf8')
    let docs = { owner: 'docs', state: 'UNKNOWN', reason: 'docs owner 读面不可用（不报 0）', templates: 'UNKNOWN', originals: 'UNKNOWN', derived: 'UNKNOWN' }
    if (docsState) {
      const tpls = Array.isArray(docsState.templates) ? docsState.templates : [], stats = docsState.stats ?? {}
      const list = Array.isArray(docsDocs?.documents) ? docsDocs.documents : []
      const derived = list.filter(r => r?.source === 'render' || r?.artifact_role === 'deliverable' || r?.artifactRole === 'deliverable')
      const orig = list.filter(r => !derived.includes(r)), sumB = rows => rows.reduce((s, r) => s + byteLen(r?.content ?? r?.text ?? ''), 0)
      docs = { owner: 'docs', state: 'available', templates: { count: Number(stats.templates ?? tpls.length), bytes: tpls.reduce((s, r) => s + byteLen(r?.body ?? ''), 0), note: '模板正文实际字节（同模板重存不重复计新增模板）' }, originals: { count: orig.length, bytes: sumB(orig), note: '原件类文书内容字节（列表最多 500 条，超出时仅按可见面汇总）' }, derived: { count: derived.length, bytes: sumB(derived), note: '派生/交付文书字节' }, renders: Number(stats.renders ?? 0), documents: Number(stats.documents ?? list.length) }
    }
    let cases = { owner: 'cases', state: 'UNKNOWN', reason: 'cases 邮件 owner 读面不可用（不报 0）', sent: 'UNKNOWN', partial: 'UNKNOWN', unknown: 'UNKNOWN', failed: 'UNKNOWN' }
    if (mailJobs) {
      const jobs = Array.isArray(mailJobs.jobs) ? mailJobs.jobs : [], cnt = s => jobs.filter(r => r?.status === s).length
      cases = { owner: 'cases', state: 'available', sent: cnt('completed'), partial: cnt('partial') + cnt('partially_sent'), unknown: cnt('unknown'), failed: cnt('failed'), cancelled: cnt('cancelled'), note: '统计口径：已建请求≠已发；SMTP 接纳≠送达；失败/unknown 单列；仅本地真实回执。' }
    }
    return json({ ok: true, docs, cases, quotaNote: '默认不引入购买配额；仅汇总各 owner 现有事实计数，未设上限不凭 SaaS 额度拦截律师文书。' })
  })
}

async function handleProviderMutation({ cfg, providerConfigPath, body, signal, json }) {
  const action = String(body.action ?? ''), providerId = body.providerId ? String(body.providerId) : ''
  const callSb = async (path, method, bodyValue) => {
    try { return await loopback(path, { method, ...(bodyValue !== undefined ? { body: bodyValue } : {}), signal }) }
    catch (error) { throw Object.assign(new Error(error.message), { workspaceStatus: error.status ?? 502, code: error.code ?? 'settings_book_failed' }) }
  }
  if (action === 'add') {
    if (typeof body.label !== 'string' || !body.label.trim() || typeof body.baseUrl !== 'string' || !body.baseUrl.trim()) throw Object.assign(new Error('provider_add_invalid'), { workspaceStatus: 400 })
    return json({ ok: true, provider: await callSb('/v1/juscite.settings.book/providers/custom', 'POST', { label: body.label.trim(), baseUrl: body.baseUrl.trim(), ...(body.enabled === false ? { enabled: false } : {}) }) })
  }
  if (!providerId) throw Object.assign(new Error('provider_id_required'), { workspaceStatus: 400 })
  cfg.providers = cfg.providers ?? {}
  const ensureEntry = () => (cfg.providers[providerId] ??= { models: {}, sourceRevision: null, ackedRevision: null })
  if (action === 'rename') return json({ ok: true, provider: await callSb('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId), 'PATCH', { ...(typeof body.label === 'string' && body.label.trim() ? { label: body.label.trim() } : {}), ...(typeof body.baseUrl === 'string' && body.baseUrl.trim() ? { baseUrl: body.baseUrl.trim() } : {}) }) })
  if (action === 'enable' || action === 'disable') return json({ ok: true, provider: await callSb('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId), 'PATCH', { enabled: action === 'enable' }) })
  if (action === 'remove') return json({ ok: true, removed: (await callSb('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId), 'DELETE'))?.removed === true })
  if (action === 'default') return json({ ok: true, primary: (await callSb('/v1/juscite.settings.book/provider', 'POST', { providerId }))?.primary ?? null })
  if (['modelEnable', 'modelDisable', 'manual', 'capabilities'].includes(action)) {
    const modelId = String(body.modelId ?? '').trim()
    if (!modelId) throw Object.assign(new Error('model_id_required'), { workspaceStatus: 400 })
    const rec = ensureEntry(); rec.models = rec.models ?? {}
    const model = (rec.models[modelId] ??= { source: null, manual: {}, capabilities: {}, enabled: true })
    if (action === 'modelEnable' || action === 'modelDisable') model.enabled = action === 'modelEnable'
    if (action === 'manual') model.manual = { ...(model.manual ?? {}), ...(body.manual && typeof body.manual === 'object' ? body.manual : {}), modifiedAt: nowIso() }
    if (action === 'capabilities') { const c = body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : {}; model.capabilities = { ...(c.vision === true ? { vision: true } : {}), ...(c.structured === true ? { structured: true } : {}), ...(Array.isArray(c.thinking) ? { thinking: c.thinking.filter(l => THINKING_LEVELS.includes(l)) } : {}), ...(c.nativeSearch === true ? { nativeSearch: true } : {}) } }
    writeAtomicPrivate(providerConfigPath, cfg)
    return json({ ok: true, providerId, model })
  }
  if (action === 'sync') {
    const rec = ensureEntry(); let models = []
    try { const v = await loopback('/v1/juscite.settings.book/providers/custom/' + encodeURIComponent(providerId) + '/models', { method: 'GET', signal }); models = Array.isArray(v?.models) ? v.models : [] }
    catch (err) { return json({ ok: false, error: 'provider_source_unavailable', message: err instanceof Error ? err.message : String(err), providerId }, 503) }
    rec.sourceRevision = String(Date.now()); rec.models = rec.models ?? {}
    for (const id of models.map(r => typeof r === 'string' ? r : String(r?.id ?? r?.modelID ?? r?.name ?? '')).filter(Boolean)) {
      const m = (rec.models[id] ??= { manual: {}, capabilities: {}, enabled: true }); m.source = { id, fetchedAt: nowIso() }
    }
    writeAtomicPrivate(providerConfigPath, cfg)
    return json({ ok: true, providerId, sourceRevision: rec.sourceRevision, models: rec.models })
  }
  if (action === 'restore') {
    const rec = ensureEntry(), mid = body.modelId ? String(body.modelId) : ''
    for (const m of mid ? (rec.models?.[mid] ? [rec.models[mid]] : []) : Object.values(rec.models ?? {})) { m.manual = {}; m.restoredAt = nowIso() }
    writeAtomicPrivate(providerConfigPath, cfg)
    return json({ ok: true, providerId, restored: Boolean(mid ? rec.models?.[mid] : true), sourceRevision: rec.sourceRevision ?? null })
  }
  if (action === 'source-ack') { const rec = ensureEntry(); rec.ackedRevision = rec.sourceRevision ?? null; writeAtomicPrivate(providerConfigPath, cfg); return json({ ok: true, providerId, ackedRevision: rec.ackedRevision }) }
  throw Object.assign(new Error('provider_action_invalid'), { workspaceStatus: 400 })
}

export function mountWebAndProviderRoutes(ctx, env) {
  const { dataDir, apiRoute, json } = env
  mountWebSearchAndResearchTools(ctx, env)
  const ocrProbes = createOcrProbes({
    dataDir, keychain: ctx.keychain, authorizeExternal: async host => ctx.connection.assertOutbound(host),
    fetchExternal: async (url, init) => { const h = new URL(url).hostname; ctx.connection.assertOutbound(h); return ['127.0.0.1', 'localhost', '[::1]'].includes(h) ? fetch(url, init) : resolvedAddressFetch(url, init) },
  })
  mountProviderStatus(ctx, { dataDir })
  mountOcrStatus(ctx, { dataDir, probes: ocrProbes })
  mountUsageAnalytics(ctx, { dataDir, loopback })
  mountReadinessAndUsageRoutes(env)
  const modelRolesPath = join(dataDir, 'workspace-data', 'model-roles.json')
  const readModelRoles = () => { const v = readJsonSync(modelRolesPath); return v && typeof v.roles === 'object' && v.roles ? v : { roles: {} } }
  apiRoute('/model-roles', ['GET', 'HEAD', 'POST'], async req => {
    if (req.method !== 'POST') {
      const models = []
      try {
        const cat = await loopback('/v1/runtime/models', { method: 'GET', signal: req.signal })
        for (const p of Array.isArray(cat?.providers) ? cat.providers : []) for (const m of Array.isArray(p?.models) ? p.models : []) models.push({ providerID: p.id ?? p.providerID ?? null, modelID: String(m) })
      } catch { /* ignore */ }
      return json({ ok: true, roles: readModelRoles().roles, thinkingLevels: THINKING_LEVELS, models })
    }
    const body = (await req.json().catch(() => null)) ?? {}, input = body.roles && typeof body.roles === 'object' ? body.roles : body, updates = {}
    for (const role of ROLE_KEYS) {
      if (input?.[role] === undefined) continue
      const v = input[role]
      if (v === null) { updates[role] = { modelId: null, thinkingLevel: null }; continue }
      if (typeof v !== 'object') throw Object.assign(new Error('model_role_invalid'), { workspaceStatus: 400 })
      const modelId = v.modelId === null || v.modelId === undefined || v.modelId === '' ? null : String(v.modelId).trim() || null
      const tl = v.thinkingLevel === undefined || v.thinkingLevel === null || v.thinkingLevel === '' ? null : String(v.thinkingLevel)
      if (tl !== null && !THINKING_LEVELS.includes(tl)) throw Object.assign(new Error('model_role_thinking_invalid'), { workspaceStatus: 400 })
      updates[role] = { modelId, thinkingLevel: tl }
    }
    if (!Object.keys(updates).length) throw Object.assign(new Error('model_role_required'), { workspaceStatus: 400 })
    const merged = { ...readModelRoles().roles, ...updates }
    writeAtomicPrivate(modelRolesPath, { roles: merged })
    return json({ ok: true, roles: merged })
  })
  const providerConfigPath = join(dataDir, 'workspace-data', 'provider-model-config.json')
  apiRoute('/providers', ['GET', 'HEAD', 'POST'], async req => {
    const raw = readJsonSync(providerConfigPath), cfg = raw && typeof raw === 'object' ? raw : { providers: {} }
    if (req.method !== 'POST') {
      const s = await Promise.allSettled([
        loopback('/v1/juscite.settings.book/providers/added', { method: 'GET', signal: req.signal }),
        loopback('/v1/juscite.settings.book/providers/custom', { method: 'GET', signal: req.signal }),
        loopback('/v1/juscite.settings.book/provider', { method: 'GET', signal: req.signal }),
      ])
      return json({ ok: true, added: s[0].status === 'fulfilled' ? s[0].value?.providers ?? [] : [], custom: s[1].status === 'fulfilled' ? s[1].value?.providers ?? [] : [], defaultProviderId: s[2].status === 'fulfilled' ? s[2].value?.primary?.providerId ?? null : null, settingsBookAvailable: s[0].status === 'fulfilled' || s[1].status === 'fulfilled', models: cfg.providers ?? {}, note: '服务商管理只含添加/改名/启用/模型启停/默认/刷新来源/恢复；登录/取消/登出与挑战文本归连接器与模型凭据区块。' })
    }
    return handleProviderMutation({ cfg, providerConfigPath, body: (await req.json().catch(() => null)) ?? {}, signal: req.signal, json })
  })
}
