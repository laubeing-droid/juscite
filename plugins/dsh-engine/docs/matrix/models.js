// Matrix model catalog, fallback chain resolution, lane selection, and run config normalization.
import { str } from '../shared/utils.js'
import { adaptOutputLanguage } from '../upstream/contextgem/extraction-prompts.js'
import { normalizeSource } from '../upstream/contextgem/extraction.js'
import { matrixError } from './schema.js'

const CONCEPT_VALUE_TYPES = ['str', 'int', 'float', 'bool', 'labels', 'json']
const CONCEPT_MODALITIES = ['text', 'image', 'multimodal']
const FALLBACK_COMPAT_FIELDS = ['role', 'outputLanguage', 'systemMessage', 'strictStructuredOutput', 'tools', 'toolChoice', 'parallelToolCalls']

export function resolveModelCatalog(env = process.env) {
  const primary = str(env.JUSCITE_MODEL) || 'glm-5.3-flash'
  const pro = str(env.JUSCITE_MODEL_PRO) || 'glm-5.3'
  const flash = str(env.JUSCITE_MODEL_FLASH) || 'glm-5.3-flash'
  const saved = (env.JUSCITE_MODEL_PROFILE_MODELS ?? '').split('\n').map(v => str(v)).filter(Boolean)
  const entries = [...new Set([primary, pro, flash, ...saved])]
  let providers
  const rawProviders = str(env.JUSCITE_MODEL_PROVIDERS)
  if (rawProviders) {
    try {
      const parsed = JSON.parse(rawProviders)
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.providers) ? parsed.providers : [])
      const normalized = []
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue
        const providerID = str(entry.providerID) || str(entry.id)
        if (!providerID) continue
        const models = []
        for (const item of Array.isArray(entry.models) ? entry.models : []) {
          if (typeof item === 'string') { if (item.trim()) models.push({ modelID: item.trim() }); continue }
          if (!item || typeof item !== 'object') continue
          const modelID = str(item.modelID) || str(item.id)
          if (!modelID) continue
          models.push({ modelID, ...(item.enabled === false ? { enabled: false } : {}), ...(item.capabilities && typeof item.capabilities === 'object' ? { capabilities: item.capabilities } : {}) })
        }
        normalized.push({ providerID, ...(entry.enabled === false ? { enabled: false } : {}), models })
      }
      if (normalized.length) providers = normalized
    } catch { /* invalid JSON -> ignore */ }
  }
  return { primary, pro, flash, entries, ...(providers ? { providers } : {}) }
}

export function catalogModelIds(catalog) {
  const value = (typeof catalog === 'function' ? catalog() : catalog) || resolveModelCatalog(process.env)
  const ids = new Set()
  const addId = (item, enabled) => { if (typeof item === 'string' && item.trim() && enabled !== false) ids.add(item.trim()) }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') addId(item, true)
      else if (item && typeof item === 'object') {
        addId(item.modelID ?? item.modelId ?? item.id, item.enabled)
        for (const m of Array.isArray(item.models) ? item.models : []) {
          addId(typeof m === 'string' ? m : (m?.modelID ?? m?.modelId ?? m?.id), m?.enabled)
        }
      }
    }
    return ids
  }
  if (typeof value === 'object') {
    for (const key of ['primary', 'pro', 'flash']) addId(value[key], true)
    for (const entry of Array.isArray(value.entries) ? value.entries : []) addId(entry, true)
    for (const provider of Array.isArray(value.providers) ? value.providers : []) {
      if (provider?.enabled === false) continue
      const models = Array.isArray(provider?.models) ? provider.models : (provider?.models && typeof provider.models === 'object' ? Object.keys(provider.models) : [])
      for (const m of models) addId(typeof m === 'string' ? m : (m?.modelID ?? m?.modelId ?? m?.id), m?.enabled)
    }
  }
  return ids
}

function validateModelSpecOptions(raw, defaults) {
  const reject = (code, error) => ({ ok: false, code, error })
  let role = null
  if (raw.role !== undefined && raw.role !== null) {
    if (typeof raw.role !== 'string' || raw.role.length > 64 || /[\x00-\x1F\x7F]/.test(raw.role)) return reject('invalid_role', 'role 必须为 null 或不超过 64 个可打印字符')
    role = raw.role
  }
  const adapted = adaptOutputLanguage(raw.outputLanguage !== undefined ? raw.outputLanguage : (defaults.outputLanguage ?? 'adapt'))
  if (!adapted.ok) return reject(adapted.code || 'invalid_output_language', adapted.error || 'outputLanguage 无效')
  const systemMessage = raw.systemMessage !== undefined ? raw.systemMessage : (defaults.systemMessage ?? null)
  if (systemMessage !== null && typeof systemMessage !== 'string') return reject('invalid_model_spec', 'systemMessage 必须为 string 或 null')
  const strictStructuredOutput = raw.strictStructuredOutput !== undefined ? raw.strictStructuredOutput !== false : (defaults.strictStructuredOutput !== false)
  const toolsRaw = raw.tools !== undefined ? raw.tools : (defaults.tools ?? [])
  if (!Array.isArray(toolsRaw) || toolsRaw.some(t => typeof t !== 'string' || !t.trim())) return reject('invalid_model_spec', 'tools 必须是工具名字符串数组')
  const tools = [...new Set(toolsRaw.map(t => t.trim()).filter(Boolean))].sort()
  const toolChoice = raw.toolChoice !== undefined ? raw.toolChoice : (defaults.toolChoice ?? null)
  if (toolChoice !== null && typeof toolChoice !== 'string') return reject('invalid_model_spec', 'toolChoice 必须为 string 或 null')
  const parallelToolCalls = raw.parallelToolCalls !== undefined ? raw.parallelToolCalls === true : (defaults.parallelToolCalls === true)
  const timeoutMs = raw.timeoutMs !== undefined ? raw.timeoutMs : (defaults.timeoutMs ?? 600000)
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return reject('invalid_model_spec', 'timeoutMs 必须为正整数')
  const failedRequestRetries = raw.failedRequestRetries !== undefined ? raw.failedRequestRetries : (defaults.failedRequestRetries ?? 3)
  const invalidDataRetries = raw.invalidDataRetries !== undefined ? raw.invalidDataRetries : (defaults.invalidDataRetries ?? 3)
  if (!Number.isSafeInteger(failedRequestRetries) || failedRequestRetries < 0) return reject('invalid_model_spec', 'failedRequestRetries 必须为非负整数')
  if (!Number.isSafeInteger(invalidDataRetries) || invalidDataRetries < 0) return reject('invalid_model_spec', 'invalidDataRetries 必须为非负整数')
  let maxTokens = raw.maxTokens !== undefined ? raw.maxTokens : defaults.maxTokens
  if (maxTokens !== undefined && maxTokens !== null && (!Number.isSafeInteger(maxTokens) || maxTokens <= 0)) return reject('invalid_model_spec', 'maxTokens 必须为正整数')
  if (maxTokens === null) maxTokens = undefined
  let temperature = raw.temperature !== undefined ? raw.temperature : defaults.temperature
  if (temperature !== undefined && temperature !== null && (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0)) return reject('invalid_model_spec', 'temperature 必须为非负数')
  if (temperature === null) temperature = undefined
  return {
    ok: true,
    opts: {
      role, outputLanguage: adapted.value, systemMessage, strictStructuredOutput, tools, toolChoice, parallelToolCalls,
      timeoutMs, failedRequestRetries, invalidDataRetries,
      ...(maxTokens !== undefined ? { maxTokens } : {}), ...(temperature !== undefined ? { temperature } : {}),
    },
  }
}

export function validateModelChain(chain, catalog, defaults = {}) {
  const reject = (code, error) => ({ ok: false, code, error })
  if (!Array.isArray(chain) || chain.length === 0) return reject('missing_model_chain', 'modelChain 必须是非空模型数组')
  const catalogIds = catalogModelIds(catalog), models = []
  for (let index = 0; index < chain.length; index += 1) {
    const raw = chain[index]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return reject('invalid_model_spec', `模型配置第 ${index + 1} 项必须是对象`)
    const modelId = str(raw.modelId)
    if (!modelId) return reject('invalid_model_id', `模型配置第 ${index + 1} 项缺 modelId`)
    if (!catalogIds.has(modelId)) return reject('unknown_model_id', `模型 ${modelId} 不在当前模型目录中（拒绝未知 ID 兜底落 primary）`)
    if ((Array.isArray(raw.fallbackModels) && raw.fallbackModels.length) || (Array.isArray(raw.fallback_models) && raw.fallback_models.length)) {
      return reject('nested_fallback_forbidden', `模型 ${modelId} 不允许嵌套 fallback 链`)
    }
    const kind = raw.kind ?? 'llm'
    if (kind === 'decision') {
      if (!(defaults?.decisionReady === true || Boolean(defaults?.decisionProfile))) {
        return reject('decision_not_ready', 'decision 模型配置尚未就绪（A1177 未配置 Decision profile），拒绝创建')
      }
    } else if (kind !== 'llm') return reject('invalid_model_kind', `模型 ${modelId} 的 kind 只允许 llm`)
    const isFallback = raw.isFallback === true || raw.is_fallback === true
    if (index === 0 && isFallback) return reject('invalid_fallback_flag', '主模型 isFallback 必须为 false')
    if (index > 0 && !isFallback) return reject('invalid_fallback_flag', `备用模型 ${modelId} 必须显式 isFallback=true`)
    const checked = validateModelSpecOptions(raw, defaults)
    if (!checked.ok) return checked
    models.push({ modelId, kind, isFallback: index > 0, ...checked.opts })
  }
  const primary = models[0]
  for (let index = 1; index < models.length; index += 1) {
    const spec = models[index]
    if (spec.role !== primary.role) return reject('role_mismatch', `备用模型 ${spec.modelId} 的 role 必须与主模型一致`)
    for (const field of FALLBACK_COMPAT_FIELDS.slice(1)) {
      const same = Array.isArray(primary[field]) ? JSON.stringify(primary[field]) === JSON.stringify(spec[field]) : primary[field] === spec[field]
      if (!same) return reject('fallback_config_mismatch', `备用模型 ${spec.modelId} 的 ${field} 与主模型不一致`)
    }
  }
  return { ok: true, models }
}

function catalogModelVision(catalog, modelId) {
  for (const provider of Array.isArray(catalog?.providers) ? catalog.providers : []) {
    if (!provider || provider.enabled === false) continue
    for (const model of Array.isArray(provider.models) ? provider.models : []) {
      const id = typeof model === 'string' ? model : (model?.modelID ?? model?.modelId ?? model?.id)
      if (id === modelId) return typeof model === 'object' && model?.capabilities?.vision === true
    }
  }
  return false
}

function buildFallbackCandidates(spec, explicitModel, options, catalog) {
  const reject = (code, error, extra = {}) => ({ ok: false, code, error, ...extra })
  const taskKey = String(spec.task ?? spec.taskKey ?? spec.key ?? 'review.matrix')
  const preferences = options.preferences ?? spec.preferences ?? {}
  const explicitRaw = explicitModel ?? spec.explicitModel ?? spec.model ?? ''
  if (explicitRaw && typeof explicitRaw === 'object') return reject('invalid_model_spec', '显式模型必须为模型 ID 字符串')
  const explicit = str(explicitRaw), preference = preferences && typeof preferences === 'object' ? str(preferences[taskKey]) : ''
  const rawFallback = spec.fallback_models ?? spec.fallbackModels ?? options.fallback_models ?? options.fallbackModels
  if (rawFallback !== undefined && rawFallback !== null && !Array.isArray(rawFallback)) return reject('invalid_model_spec', 'fallback_models 必须是数组')
  const fallbackSpecs = (Array.isArray(rawFallback) ? rawFallback : []).map(item => {
    if (typeof item === 'string') return { modelId: item.trim() }
    if (item && typeof item === 'object' && !Array.isArray(item)) return { ...item, modelId: str(item.modelId ?? item.model_id ?? item.id) }
    return null
  })
  if (fallbackSpecs.some(item => !item)) return reject('invalid_model_spec', 'fallback_models 项必须是模型 ID 字符串或对象')
  const seenConfig = new Set()
  for (const item of fallbackSpecs) {
    if (!item.modelId) return reject('invalid_model_id', 'fallback_models 项缺 modelId')
    if (seenConfig.has(item.modelId)) return reject('duplicate_model', `模型 ${item.modelId} 在 fallback_models 中重复`)
    seenConfig.add(item.modelId)
  }
  const candidates = []
  let source
  if (explicit) { candidates.push({ raw: { ...(fallbackSpecs.find(i => i.modelId === explicit) ?? {}), modelId: explicit }, source: 'explicit' }); source = 'explicit' }
  else if (preference) { candidates.push({ raw: { ...(fallbackSpecs.find(i => i.modelId === preference) ?? {}), modelId: preference }, source: 'task_preference' }); source = 'task_preference' }
  else if (fallbackSpecs.length) { candidates.push({ raw: { ...fallbackSpecs[0] }, source: 'task_fallback_models' }); source = 'task_fallback_models' }
  else {
    const global = str(spec.globalModel ?? catalog?.primary)
    if (!global) return reject('missing_model_chain', '缺少模型配置且无全局选择')
    candidates.push({ raw: { modelId: global }, source: 'global' }); source = 'global'
  }
  for (let i = source === 'task_fallback_models' ? 1 : 0; i < fallbackSpecs.length; i += 1) {
    if (fallbackSpecs[i].modelId !== candidates[0].raw.modelId) candidates.push({ raw: { ...fallbackSpecs[i], isFallback: true }, source: 'task_fallback_models' })
  }
  return { ok: true, taskKey, candidates, source }
}

function evaluateFallbackCandidate(candidate, { taskKey, catalog, catalogIds, defaults, requiresImage, chatMode, decisionReady, accepted, skipped }) {
  const reject = (code, error, extra = {}) => ({ ok: false, code, error, ...extra })
  const modelId = candidate.raw.modelId
  if (!catalogIds.has(modelId)) {
    return candidate.source === 'task_preference'
      ? reject('model_removed', `任务 ${taskKey} 预置模型 ${modelId} 已从模型目录移除（不落 primary、不静默换提供方）`, { modelId, source: candidate.source })
      : reject('unknown_model', `模型 ${modelId} 不在当前模型目录中（拒绝未知 ID 兜底落 primary）`, { modelId, source: candidate.source })
  }
  if (accepted.some(m => m.modelId === modelId)) { skipped.push({ modelId, code: 'duplicate_model', error: `模型 ${modelId} 重复，已跳过` }); return { ok: true } }
  if ((Array.isArray(candidate.raw.fallbackModels) && candidate.raw.fallbackModels.length) || (Array.isArray(candidate.raw.fallback_models) && candidate.raw.fallback_models.length)) {
    return reject('nested_fallback_forbidden', `模型 ${modelId} 不允许嵌套 fallback 链`, { modelId })
  }
  const kind = candidate.raw.kind ?? 'llm'
  if (kind === 'decision') {
    if (chatMode) {
      if (accepted.length > 0) { skipped.push({ modelId, code: 'decision_not_allowed_in_chat', error: 'chat 任务不送 decision 模型' }); return { ok: true } }
      return reject('decision_not_allowed_in_chat', 'chat 任务不送 decision 模型', { modelId })
    }
    if (!decisionReady) return reject('decision_not_ready', 'decision 模型配置尚未就绪（A1177 未配置 Decision profile），拒绝创建', { modelId })
  } else if (kind !== 'llm') return reject('invalid_model_kind', `模型 ${modelId} 的 kind 只允许 llm`, { modelId })
  if (requiresImage && !catalogModelVision(catalog, modelId)) {
    if (accepted.length === 0) return reject('model_image_unsupported', `模型 ${modelId} 未声明图像输入能力（图像任务启动前具名拒绝）`, { modelId })
    skipped.push({ modelId, code: 'model_image_unsupported', error: `模型 ${modelId} 未声明图像输入能力，已跳过` })
    return { ok: true }
  }
  const normalized = validateModelChain([{ ...candidate.raw, ...(candidate.raw.role === undefined && defaults.role !== undefined ? { role: defaults.role } : {}), isFallback: false }], catalog, defaults)
  if (!normalized.ok) return reject(normalized.code === 'unknown_model_id' ? 'unknown_model' : normalized.code, normalized.error, { modelId })
  const modelSpec = normalized.models[0]
  if (accepted.length === 0) { accepted.push(modelSpec); return { ok: true } }
  const mismatch = FALLBACK_COMPAT_FIELDS.find(f => (Array.isArray(accepted[0][f]) ? JSON.stringify(accepted[0][f]) !== JSON.stringify(modelSpec[f]) : accepted[0][f] !== modelSpec[f]))
  if (mismatch) { skipped.push({ modelId, code: 'incompatible_fallback', field: mismatch, error: `备用模型 ${modelId} 的 ${mismatch} 与主模型不一致，已跳过` }); return { ok: true } }
  modelSpec.isFallback = true
  accepted.push(modelSpec)
  return { ok: true }
}

export function resolveFallbackChain(task = {}, explicitModel, options = {}) {
  const spec = typeof task === 'string' ? { task } : (task && typeof task === 'object' ? task : {})
  const catalog = options.catalog ?? spec.catalog ?? resolveModelCatalog(process.env)
  const defaults = {
    ...(options.defaults && typeof options.defaults === 'object' ? options.defaults : {}),
    ...(spec.defaults && typeof spec.defaults === 'object' ? spec.defaults : {}),
    ...(spec.role !== undefined ? { role: spec.role } : {}),
  }
  const built = buildFallbackCandidates(spec, explicitModel, options, catalog)
  if (!built.ok) return built
  const ctx = {
    taskKey: built.taskKey, catalog, catalogIds: catalogModelIds(catalog), defaults,
    requiresImage: options.requiresImage === true || spec.requiresImage === true || spec.modality === 'image' || spec.modality === 'multimodal',
    chatMode: String(spec.mode ?? spec.taskMode ?? options.mode ?? '').toLowerCase() === 'chat' || spec.chat === true,
    decisionReady: options.decisionReady === true || Boolean(options.decisionProfile) || spec.decisionReady === true || Boolean(spec.decisionProfile),
    accepted: [], skipped: [],
  }
  for (const candidate of built.candidates) {
    const step = evaluateFallbackCandidate(candidate, ctx)
    if (!step.ok) return step
  }
  return { ok: true, task: built.taskKey, chain: ctx.accepted, primary: ctx.accepted[0], skipped: ctx.skipped, source: built.source }
}

export function pickLane(step) {
  const parsed = typeof step === 'string' ? (() => { try { return JSON.parse(step) } catch { return {} } })() : (step ?? {})
  const images = parsed.imagesChunk ?? parsed.images ?? [], tools = parsed.tools ?? parsed.parameters?.tools ?? []
  const hasImages = Array.isArray(images) ? images.length > 0 : Boolean(images)
  const hasTools = Array.isArray(tools) ? tools.length > 0 : Boolean(tools)
  return (hasImages || hasTools) ? 'real_turn' : 'text_json'
}

function normalizeConceptSpec(raw, index, idPrefix) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw matrixError('invalid_concept_spec', `概念配置第 ${index + 1} 项必须是对象`)
  const name = str(raw.name), description = str(raw.description)
  if (!name || !description) throw matrixError('invalid_concept_spec', '概念须包含非空 name 与 description')
  const id = str(raw.id) || `${idPrefix}-${index + 1}`
  const valueType = raw.valueType ?? raw.value_type ?? 'str'
  if (!CONCEPT_VALUE_TYPES.includes(valueType)) throw matrixError('invalid_concept_spec', `概念 ${id} 的 valueType 非法`)
  const modality = raw.modality ?? 'text'
  if (!CONCEPT_MODALITIES.includes(modality)) throw matrixError('invalid_concept_spec', `概念 ${id} 的 modality 只允许 text/image/multimodal`)
  const labels = Array.isArray(raw.labels) ? raw.labels.filter(l => typeof l === 'string' && l.trim()).map(l => l.trim()) : undefined
  if (valueType === 'labels' && (!labels || !labels.length)) throw matrixError('invalid_concept_spec', `概念 ${id} 的 labels 类型须给出非空 labels 列表`)
  return {
    id, name, description, valueType, modality,
    singularOccurrence: raw.singularOccurrence === true || raw.singular_occurrence === true,
    ...(labels ? { labels } : {}),
    ...(typeof raw.classificationType === 'string' ? { classificationType: raw.classificationType } : {}),
    ...(raw.structure && typeof raw.structure === 'object' ? { structure: raw.structure } : {}),
    ...(raw.ratingScale && typeof raw.ratingScale === 'object' ? { ratingScale: raw.ratingScale } : {}),
    ...(Array.isArray(raw.examples) ? { examples: raw.examples } : {}),
  }
}

function normalizeAspectSpec(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw matrixError('invalid_aspect_spec', `主题配置第 ${index + 1} 项必须是对象`)
  const name = str(raw.name), description = str(raw.description)
  if (!name || !description) throw matrixError('invalid_aspect_spec', '主题须包含非空 name 与 description')
  const id = str(raw.id) || `aspect-${index + 1}`
  const concepts = (Array.isArray(raw.concepts) ? raw.concepts : []).map((c, ci) => normalizeConceptSpec(c, ci, `${id}-concept`))
  const ids = new Set()
  for (const c of concepts) { if (ids.has(c.id)) throw matrixError('duplicate_concept_id', `主题 ${id} 的概念 id 重复：${c.id}`); ids.add(c.id) }
  return { id, name, description, concepts }
}

function normalizeRunSources(sourcesRaw) {
  if (!Array.isArray(sourcesRaw) || sourcesRaw.length === 0) throw matrixError('invalid_sources', 'sources 必须是非空数组')
  const seenSourceIds = new Set()
  return sourcesRaw.map((rawSource, index) => {
    if (!rawSource || typeof rawSource !== 'object' || Array.isArray(rawSource)) throw matrixError('invalid_sources', `第 ${index + 1} 篇来源必须是对象`)
    const sourceId = str(rawSource.sourceId ?? rawSource.source_id)
    if (!sourceId) throw matrixError('invalid_sources', `第 ${index + 1} 篇来源缺 sourceId`)
    if (seenSourceIds.has(sourceId)) throw matrixError('duplicate_source_id', `来源 sourceId 重复：${sourceId}`)
    seenSourceIds.add(sourceId)
    const sourceRevision = rawSource.sourceRevision ?? rawSource.source_revision ?? 1
    if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 1) throw matrixError('invalid_sources', `来源 ${sourceId} 的 sourceRevision 必须为正整数`)
    if (rawSource.paragraphs !== undefined && !Array.isArray(rawSource.paragraphs)) throw matrixError('invalid_sources', `来源 ${sourceId} 的 paragraphs 必须是数组`)
    if (rawSource.images !== undefined && !Array.isArray(rawSource.images)) throw matrixError('invalid_sources', `来源 ${sourceId} 的 images 必须是数组`)
    const normalizedSource = normalizeSource({ ...rawSource, sourceId, sourceRevision })
    const isUploadSource = typeof rawSource.fileName === 'string' || typeof rawSource.filename === 'string' || typeof rawSource.contentBase64 === 'string' || typeof rawSource.content_base64 === 'string'
    if (!normalizedSource.paragraphs.length && !normalizedSource.images.length && !isUploadSource) throw matrixError('empty_source', `来源 ${sourceId} 既无正文段落也无图片（无正文不得当 0 项成功）`)
    return normalizedSource
  })
}

function resolveRunModelChain(rawConfig, input, concepts, catalog, context, defaults) {
  const chainProvided = rawConfig.modelChain !== undefined || rawConfig.models !== undefined || input.modelChain !== undefined || input.models !== undefined
  let chainRaw = rawConfig.modelChain ?? rawConfig.models ?? input.modelChain ?? input.models
  let modelSelection = null
  if (!chainProvided) {
    const preferenceMap = typeof context.preferences === 'function' ? context.preferences() : (context.preferences ?? {})
    const explicitModel = str(input.explicitModel ?? rawConfig.explicitModel ?? input.model ?? rawConfig.model)
    const fallbackModels = rawConfig.fallback_models ?? rawConfig.fallbackModels ?? input.fallback_models ?? input.fallbackModels
    const requiresImage = rawConfig.requiresImage === true || concepts.some(c => c.modality === 'image' || c.modality === 'multimodal')
    const resolved = resolveFallbackChain({
      task: String(rawConfig.task ?? rawConfig.taskKey ?? rawConfig.reviewTask ?? input.task ?? input.taskKey ?? 'review.matrix'),
      ...(explicitModel ? { explicitModel } : {}), ...(fallbackModels !== undefined ? { fallback_models: fallbackModels } : {}),
      mode: rawConfig.mode ?? rawConfig.taskMode ?? input.mode ?? 'extract', ...(requiresImage ? { requiresImage: true } : {}),
    }, undefined, { catalog, preferences: preferenceMap, defaults })
    if (!resolved.ok) throw matrixError(resolved.code, resolved.error, 400, { modelId: resolved.modelId, field: resolved.field })
    chainRaw = resolved.chain
    modelSelection = {
      task: resolved.task, model: resolved.primary.modelId, source: resolved.source,
      ...(resolved.skipped?.length ? { skipped: resolved.skipped } : {}), ...(explicitModel ? { explicitModel } : {}),
    }
  }
  const validation = validateModelChain(chainRaw, catalog, defaults)
  if (!validation.ok) throw matrixError(validation.code, validation.error, 400)
  return { models: validation.models, modelSelection }
}

export function normalizeRunConfig(rawConfig, input, catalog, context = {}) {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) throw matrixError('invalid_config', 'config 必须为对象')
  const aspects = (Array.isArray(rawConfig.aspects) ? rawConfig.aspects : []).map((a, i) => normalizeAspectSpec(a, i))
  const aspectIds = new Set()
  for (const a of aspects) { if (aspectIds.has(a.id)) throw matrixError('duplicate_aspect_id', `主题 id 重复：${a.id}`); aspectIds.add(a.id) }
  const concepts = (Array.isArray(rawConfig.concepts) ? rawConfig.concepts : []).map((c, i) => normalizeConceptSpec(c, i, 'concept'))
  const conceptIds = new Set()
  for (const c of concepts) { if (conceptIds.has(c.id)) throw matrixError('duplicate_concept_id', `文档概念 id 重复：${c.id}`); conceptIds.add(c.id) }
  if (!aspects.length && !concepts.length) throw matrixError('empty_extraction_config', '至少需要配置一个 aspects 主题或 concepts 文档概念')
  const language = adaptOutputLanguage(rawConfig.outputLanguage ?? 'adapt')
  if (!language.ok) throw matrixError(language.code || 'invalid_output_language', language.error || 'outputLanguage 无效')
  const defaults = {
    outputLanguage: language.value, systemMessage: typeof rawConfig.systemMessage === 'string' ? rawConfig.systemMessage : null,
    strictStructuredOutput: rawConfig.strictStructuredOutput !== false, tools: Array.isArray(rawConfig.tools) ? rawConfig.tools : [],
    toolChoice: rawConfig.toolChoice ?? null, parallelToolCalls: rawConfig.parallelToolCalls === true,
    timeoutMs: rawConfig.timeoutMs ?? 600000, failedRequestRetries: rawConfig.failedRequestRetries ?? 3, invalidDataRetries: rawConfig.invalidDataRetries ?? 3,
    ...(rawConfig.maxTokens !== undefined ? { maxTokens: rawConfig.maxTokens } : {}),
    ...(rawConfig.temperature !== undefined ? { temperature: rawConfig.temperature } : {}),
  }
  const { models, modelSelection } = resolveRunModelChain(rawConfig, input, concepts, catalog, context, defaults)
  const config = {
    ...defaults, tools: [...new Set(defaults.tools.map(t => String(t).trim()).filter(Boolean))],
    addJustifications: rawConfig.addJustifications === true,
    justificationDepth: ['brief', 'balanced', 'comprehensive'].includes(rawConfig.justificationDepth) ? rawConfig.justificationDepth : 'brief',
    justificationMaxSents: Number.isSafeInteger(rawConfig.justificationMaxSents) && rawConfig.justificationMaxSents > 0 ? rawConfig.justificationMaxSents : 2,
    addReferences: rawConfig.addReferences === undefined ? true : rawConfig.addReferences === true,
    referenceDepth: rawConfig.referenceDepth === 'sentences' ? 'sentences' : 'paragraphs',
    maxParagraphsPerCall: Number.isSafeInteger(rawConfig.maxParagraphsPerCall) && rawConfig.maxParagraphsPerCall > 0 ? rawConfig.maxParagraphsPerCall : 0,
    maxImagesPerCall: Number.isSafeInteger(rawConfig.maxImagesPerCall) && rawConfig.maxImagesPerCall > 0 ? rawConfig.maxImagesPerCall : 0,
    modelChain: models, ...(modelSelection ? { taskKey: modelSelection.task, modelSelection, confirmedModel: models[0].modelId } : {}),
    aspects, concepts,
  }
  const sources = normalizeRunSources(input.sources ?? rawConfig.sources)
  const workflowRevision = input.workflowRevision ?? rawConfig.workflowRevision ?? 1
  if (!Number.isSafeInteger(workflowRevision) || workflowRevision < 1) throw matrixError('invalid_workflow_revision', 'workflowRevision 必须为正整数')
  return {
    config, sources, caseId: str(input.caseId) || str(rawConfig.caseId),
    workflowId: str(input.workflowId) || str(rawConfig.workflowId) || 'contextgem-extract', workflowRevision,
  }
}
