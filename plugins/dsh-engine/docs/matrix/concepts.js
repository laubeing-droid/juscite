// Matrix typed concept columns: definition, freezing, validation, text/turn lanes, and chunk extraction.
import { setTimeout as delay } from 'node:timers/promises'
import { str } from '../shared/utils.js'
import { buildExtractionMessages, normalizeSource, prepareMessageKwargs } from '../upstream/contextgem/extraction.js'
import { buildStrictExtractionResponseFormat, validateExtractionOutput, mapRefsToLocalIds, parseExtractionText } from '../upstream/contextgem/extraction-output.js'
import {
  CONCEPT_VALUE_TYPES as CONCEPT_VALIDATORS, normalizeConceptType, numericTypeFromRawType,
  normalizeConceptStructure, normalizeRatingScale, normalizeLabelConfig, validateConceptValue,
} from '../upstream/contextgem/concept-values.js'
import { matrixError, extractAssistantText, interruptPiTurn } from './schema.js'
import { pickLane } from './models.js'

const CONCEPT_COLUMN_MODALITIES = ['text', 'image', 'multimodal']
const CONCEPT_JUSTIFICATION_DEPTHS = ['brief', 'balanced', 'comprehensive']

function conceptStableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(conceptStableStringify).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${conceptStableStringify(value[k])}`).join(',')}}`
  return JSON.stringify(value)
}

function conceptDeepFreeze(value) {
  if (Array.isArray(value)) { value.forEach(conceptDeepFreeze); return Object.freeze(value) }
  if (value && typeof value === 'object') { for (const k of Object.keys(value)) conceptDeepFreeze(value[k]); return Object.freeze(value) }
  return value
}

function resolveConceptTypeConfig(type, rawType, columnDef) {
  const out = {}
  if (type === 'numeric') {
    const candidate = String(columnDef.numericType ?? columnDef.numeric_type ?? (numericTypeFromRawType(rawType) || 'any')).trim().toLowerCase()
    const numericType = candidate === 'integer' ? 'int' : (candidate === 'number' ? 'float' : candidate)
    if (!['int', 'float', 'any'].includes(numericType)) throw matrixError('invalid_numeric_type', '数值概念 numericType 只允许 int/float/any')
    out.numericType = numericType
  } else if (type === 'rating') {
    const scale = normalizeRatingScale(columnDef.ratingScale ?? columnDef.rating_scale)
    if (!scale.ok) throw matrixError(scale.code || 'invalid_rating_scale', scale.error || '评分量表无效')
    out.ratingScale = scale.value
  } else if (type === 'labels') {
    const config = normalizeLabelConfig(columnDef)
    if (!config.ok) throw matrixError(config.code || 'invalid_label_config', config.error || '标签配置无效')
    out.labels = config.value.labels; out.classificationType = config.value.classificationType
  } else if (type === 'json') {
    const normalized = normalizeConceptStructure(columnDef.structure)
    if (!normalized.ok) throw matrixError(normalized.code || 'invalid_structure', normalized.error || '对象结构无效')
    out.structure = normalized.schema
    if (normalized.dynamicKeys === true) out.dynamicStructureKeys = true
  }
  return out
}

export function defineConceptColumn(columnDef = {}) {
  if (!columnDef || typeof columnDef !== 'object' || Array.isArray(columnDef)) throw matrixError('invalid_concept_spec', '概念列定义必须是对象')
  const rawType = columnDef.type ?? columnDef.valueType ?? columnDef.value_type ?? ''
  const type = normalizeConceptType(rawType)
  if (!type || !Object.prototype.hasOwnProperty.call(CONCEPT_VALIDATORS, type)) throw matrixError('invalid_concept_type', `概念列 type 必须是 ${Object.keys(CONCEPT_VALIDATORS).join('/')} 之一`)
  const name = str(columnDef.name), description = str(columnDef.description ?? columnDef.prompt)
  if (!name) throw matrixError('invalid_concept_spec', '概念列须包含非空 name')
  if (!description) throw matrixError('invalid_concept_spec', '概念列须包含非空 description（或 prompt）')
  const id = str(columnDef.id) || `concept-${name}`
  const modality = String(columnDef.modality ?? 'text').trim().toLowerCase() || 'text'
  if (!CONCEPT_COLUMN_MODALITIES.includes(modality)) throw matrixError('invalid_concept_modality', '概念列 modality 只允许 text/image/multimodal')
  const addJustifications = (columnDef.addJustifications ?? columnDef.add_justifications) === true
  const addReferences = (columnDef.addReferences ?? columnDef.add_references) === true
  if (modality === 'image' && addReferences) throw matrixError('invalid_reference_mode', '图像概念列不支持 references（原规则保留）')
  const justificationDepth = String(columnDef.justificationDepth ?? columnDef.justification_depth ?? 'brief').trim()
  if (!CONCEPT_JUSTIFICATION_DEPTHS.includes(justificationDepth)) throw matrixError('invalid_justification_depth', 'justificationDepth 只允许 brief/balanced/comprehensive')
  const maxSentsRaw = Number(columnDef.justificationMaxSents ?? columnDef.justification_max_sents ?? 2)
  const justificationMaxSents = Number.isSafeInteger(maxSentsRaw) && maxSentsRaw > 0 ? maxSentsRaw : 2
  const referenceDepth = (columnDef.referenceDepth ?? columnDef.reference_depth) === 'sentences' ? 'sentences' : 'paragraphs'
  const singularOccurrence = (columnDef.singularOccurrence ?? columnDef.singular_occurrence) === true
  const modelRole = str(columnDef.modelRole ?? columnDef.model_role) || null
  if (modelRole && modelRole.length > 64) throw matrixError('invalid_concept_spec', 'modelRole 长度不能超过 64 字符')
  const typeConfig = resolveConceptTypeConfig(type, rawType, columnDef)
  const thresholdRaw = columnDef.decisionThreshold ?? columnDef.decision_threshold
  let decisionThreshold = null
  if (thresholdRaw !== undefined && thresholdRaw !== null) {
    const val = Number(thresholdRaw)
    if (!Number.isFinite(val) || val <= 0 || val > 1) throw matrixError('invalid_decision_threshold', 'decisionThreshold 必须是 (0, 1] 内的有限数值')
    if (type !== 'bool' && !(type === 'labels' && typeConfig.classificationType === 'multi_label')) {
      throw matrixError('invalid_decision_threshold', 'decisionThreshold 只适用于 Boolean 或 multi_label 概念（multi_class/rating 取最高概率选项）')
    }
    decisionThreshold = val
  }
  const customData = columnDef.customData ?? columnDef.custom_data
  const normalizedColumn = {
    __conceptColumn: true, id, name, description, type, modality, addJustifications, justificationDepth,
    justificationMaxSents, addReferences, referenceDepth, singularOccurrence, ...typeConfig,
    ...(decisionThreshold !== null ? { decisionThreshold } : {}), ...(modelRole ? { modelRole } : {}),
    ...(customData !== undefined ? { customData } : {}),
    examples: Array.isArray(columnDef.examples) ? JSON.parse(JSON.stringify(columnDef.examples)) : [],
  }
  normalizedColumn.fingerprint = conceptStableStringify(normalizedColumn)
  return conceptDeepFreeze(normalizedColumn)
}

export const resolveConceptColumn = raw => (raw && typeof raw === 'object' && raw.__conceptColumn === true ? raw : defineConceptColumn(raw))
export const sanitizeConceptErrors = errors => (Array.isArray(errors) ? errors : []).slice(0, 8).map(e => ({ path: typeof e?.path === 'string' ? e.path : '$', keyword: typeof e?.keyword === 'string' ? e.keyword : 'invalid' }))

function w01ConceptOfColumn(column) {
  const base = { id: column.id, name: column.name, description: column.description, modality: column.modality, singularOccurrence: column.singularOccurrence, addJustifications: column.addJustifications, addReferences: column.addReferences, referenceDepth: column.referenceDepth, ...(column.examples?.length ? { examples: column.examples } : {}) }
  if (column.type === 'str' || column.type === 'date') return { ...base, valueType: 'str' }
  if (column.type === 'bool') return { ...base, valueType: 'bool' }
  if (column.type === 'numeric') return { ...base, valueType: column.numericType === 'int' ? 'int' : 'float' }
  if (column.type === 'rating') return { ...base, valueType: 'int' }
  if (column.type === 'labels') return { ...base, valueType: 'labels', labels: [...column.labels], classificationType: column.classificationType }
  if (column.type === 'json') return { ...base, valueType: 'json', structure: column.structure }
  throw matrixError('invalid_concept_type', '概念列类型不受支持')
}

const promptConceptOfColumn = c => ({
  id: c.id, name: c.name, description: c.description, valueType: c.type,
  ...(c.type === 'numeric' ? { numericType: c.numericType } : {}), ...(c.type === 'rating' ? { ratingScale: c.ratingScale } : {}),
  ...(c.type === 'labels' ? { labels: [...c.labels], classificationType: c.classificationType } : {}),
  ...(c.type === 'json' ? { structure: c.structure } : {}), ...(c.examples?.length ? { examples: c.examples } : {}), ...(c.singularOccurrence ? { singularOccurrence: true } : {}),
})

async function conceptTextLane({ options, model, messages, responseSchema, signal, timeoutMs }) {
  if (typeof options.callTextJson === 'function') return options.callTextJson({ spec: { modelId: model, timeoutMs }, messages, responseSchema, signal, timeoutMs })
  const source = options.modelText ?? options.modelTextComplete
  if (typeof source !== 'function' && typeof source?.complete !== 'function') throw matrixError('model_unavailable', '模型通道不可用（modelText.complete 未接线）', 503)
  const raw = await (typeof source === 'function' ? source : source.complete.bind(source))({ model, messages, signal, timeoutMs: timeoutMs ?? 600000, ...(responseSchema ? { responseSchema, allowSchemaFallback: true } : {}) })
  if (signal?.aborted) throw matrixError('cancelled', '已取消')
  const finish = String(raw?.finishReason ?? raw?.stopReason ?? '')
  if (finish === 'length' || finish === 'max_tokens') throw matrixError('output_truncated', '模型输出被截断')
  if (finish === 'refusal' || finish === 'content_filter') throw matrixError('model_refused', '模型拒绝输出')
  return { text: raw?.text === undefined || raw?.text === null ? '' : String(raw.text), usage: raw?.usage && typeof raw.usage === 'object' ? raw.usage : {}, model: typeof raw?.model === 'string' && raw.model ? raw.model : model, structuredOutput: raw?.structuredOutput ?? null }
}

async function pollConceptTurn(httpFn, state, model, deadline, signal) {
  while (Date.now() < deadline) {
    if (signal?.aborted) { await interruptPiTurn(httpFn, state.threadId, state.turnId, 'user-stop', state); throw matrixError('cancelled', '已取消') }
    let value
    try { value = await httpFn(`/v1/threads/${encodeURIComponent(state.threadId)}/turns/${encodeURIComponent(state.turnId)}`, undefined, undefined, signal) }
    catch (error) {
      if (signal?.aborted || error?.code === 'aborted' || error?.name === 'AbortError') { await interruptPiTurn(httpFn, state.threadId, state.turnId, 'user-stop', state); throw matrixError('cancelled', '已取消') }
      throw error
    }
    if (value?.status === 'completed') {
      return {
        text: extractAssistantText(value.items), usage: value.usage ?? {}, model: typeof value.model === 'string' ? value.model : model,
        structuredOutput: value.structuredOutput ?? null, threadId: state.threadId, turnId: state.turnId, interrupted: state.interrupted,
      }
    }
    if (value?.status === 'aborted') throw matrixError('cancelled', '回合已中止')
    if (value?.status === 'failed') throw matrixError('provider_turn_failed', String(value?.error ?? '回合失败'))
    try { await delay(25, undefined, { signal }) } catch {
      if (signal?.aborted) { await interruptPiTurn(httpFn, state.threadId, state.turnId, 'user-stop', state); throw matrixError('cancelled', '已取消') }
    }
  }
  throw matrixError('provider_timeout', '回合轮询超时')
}

async function conceptTurnLane({ options, model, prompt, responseSchema, signal, timeoutMs, column, chunk }) {
  const httpFn = options.http, state = { threadId: '', turnId: '', interrupted: false }
  if (typeof options.callRealTurn === 'function') {
    try {
      const outcome = await options.callRealTurn({
        step: { id: `${column.id}:${chunk.dataType}:${chunk.chunkNo ?? 0}`, source_id: '' }, attemptNo: 1,
        spec: { modelId: model, timeoutMs: timeoutMs ?? 600000 }, prompt, responseSchema, tools: [], toolChoice: null, parallelToolCalls: false,
        signal, http: httpFn, config: { workflowId: 'matrix-concept-column', timeoutMs: timeoutMs ?? 600000 },
        onAttemptPatch: p => { if (p?.thread_id) state.threadId = p.thread_id; if (p?.turn_id) state.turnId = p.turn_id },
      })
      return { ...outcome, threadId: outcome?.threadId ?? state.threadId, turnId: outcome?.turnId ?? state.turnId, interrupted: state.interrupted }
    } catch (error) {
      if (signal?.aborted || ['cancelled', 'aborted'].includes(error?.code) || error?.name === 'AbortError') {
        await interruptPiTurn(httpFn, state.threadId, state.turnId, 'user-stop', state); throw matrixError('cancelled', '已取消')
      }
      throw error
    }
  }
  if (typeof httpFn !== 'function') throw matrixError('turn_unavailable', '真实回合通道不可用（callRealTurn/http 未接线）', 503)
  const thread = await httpFn('/v1/threads', { title: `概念列抽取 · ${column.name}`, mode: 'agent' }, undefined, signal)
  if (!thread?.id) throw matrixError('invalid_turn_response', 'Pi 会话接口未返回真实 ID')
  state.threadId = thread.id
  const turn = await httpFn(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, {
    prompt, displayText: `概念列抽取 · ${column.name}`, mode: 'agent', toolPolicy: 'none', memoryPolicy: 'none',
    clientRequestId: `${column.id}:${chunk.dataType}:${chunk.chunkNo ?? 0}`, model, ...(responseSchema ? { responseSchema, allowSchemaFallback: true } : {}),
  }, undefined, signal)
  if (!turn?.turnId) throw matrixError('invalid_turn_response', 'Pi 回合接口未返回真实 ID')
  state.turnId = turn.turnId
  return pollConceptTurn(httpFn, state, model, Date.now() + (timeoutMs ?? 600000), signal)
}

function diagnoseInvalidConceptText(text, column, effectiveReferences, validation) {
  const parsedForReason = parseExtractionText(text)
  if (parsedForReason.ok) {
    const c = parsedForReason.value
    const items = Array.isArray(c) ? c : (c && typeof c === 'object' && Array.isArray(c.items) ? c.items : null)
    if (column.type === 'bool' && items) {
      const entries = items.filter(i => i && i.concept_id === 'C0')
      if (!entries.length || entries.every(i => Array.isArray(i.extracted_items) && !i.extracted_items.length)) return { ok: true, unanswered: true, rawItems: items, items: [] }
    }
    const entry = Array.isArray(items) ? (items.find(i => i?.concept_id === 'C0') ?? null) : null
    const withExtra = column.addJustifications || effectiveReferences
    for (const rawEntry of Array.isArray(entry?.extracted_items) ? entry.extracted_items : []) {
      const verdict = validateConceptValue(column, withExtra ? rawEntry?.value : rawEntry)
      if (!verdict.ok) return { ok: false, code: verdict.code || 'invalid_value', error: verdict.error || '概念值非法', errors: sanitizeConceptErrors(verdict.errors) }
    }
  }
  return { ok: false, code: validation.code || 'schema_invalid', error: validation.message || '模型输出校验失败', errors: sanitizeConceptErrors(validation.errors) }
}

function evaluateConceptChunk({ outcome, column, chunk, w01Concept, effectiveReferences, strictStructuredOutput }) {
  const text = String(outcome?.text ?? '')
  if (!text.trim()) return { ok: false, code: 'empty_output', error: '模型输出为空（空白内容按 invalid 重试，不当空结果）' }
  let validation
  try {
    validation = validateExtractionOutput({
      extractedItemType: 'concept', text, identifiers: ['C0'], concepts: [w01Concept],
      addJustifications: column.addJustifications, addReferences: effectiveReferences, referencesApply: effectiveReferences,
      referenceDepth: column.referenceDepth, paragraphCount: Array.isArray(chunk?.paragraphsChunk) ? chunk.paragraphsChunk.length : 0,
      sentenceCounts: Array.isArray(chunk?.sentenceCounts) ? chunk.sentenceCounts : [], strictStructuredOutput,
    })
  } catch (error) { return { ok: false, code: error?.code || 'invalid_output', error: String(error?.message ?? error) } }
  if (!validation.ok) return diagnoseInvalidConceptText(text, column, effectiveReferences, validation)
  const rawItems = Array.isArray(validation.items) ? validation.items : []
  const entries = Array.isArray((rawItems.find(i => i?.concept_id === 'C0') ?? rawItems[0])?.extracted_items) ? (rawItems.find(i => i?.concept_id === 'C0') ?? rawItems[0]).extracted_items : []
  if (column.type === 'bool' && !entries.length) return { ok: true, unanswered: true, rawItems, items: [] }
  const withExtra = column.addJustifications || effectiveReferences, validated = []
  for (const entry of entries) {
    const rawValue = withExtra ? entry?.value : entry, verdict = validateConceptValue(column, rawValue)
    if (!verdict.ok) return { ok: false, code: verdict.code || 'invalid_value', error: verdict.error || '概念值非法', errors: sanitizeConceptErrors(verdict.errors) }
    validated.push({ rawEntry: entry, rawValue, verdict, justification: withExtra && entry && typeof entry === 'object' ? entry.justification : undefined })
  }
  return { ok: true, rawItems, items: validated, unanswered: false }
}

function buildConceptChunkItems({ column, chunk, rawItems, validated, effectiveReferences, source }) {
  if (!validated.length) return []
  const mapped = mapRefsToLocalIds({
    extractedItemType: 'concept', items: rawItems, specs: [w01ConceptOfColumn(column)],
    sourceId: source?.sourceId ?? '', sourceRevision: Number(source?.sourceRevision ?? 0),
    chunkParagraphs: chunk.paragraphsChunk ?? [], chunkImages: chunk.imagesChunk ?? [],
    referenceDepth: column.referenceDepth, addJustifications: column.addJustifications, referencesApply: effectiveReferences, aspectId: null, stage: '',
  })
  const mappedItems = Array.isArray(mapped[0]?.extractedItems) ? mapped[0].extractedItems : []
  const isImage = Array.isArray(chunk.imagesChunk) && chunk.imagesChunk.length > 0, withExtra = column.addJustifications || effectiveReferences
  return validated.map((entry, idx) => {
    const v = entry.verdict, mItem = mappedItems[idx] ?? { refs: [] }
    return {
      conceptId: column.id, value: v.value, rawValue: v.rawValue !== undefined ? v.rawValue : entry.rawValue,
      ...(v.display !== undefined ? { display: v.display } : {}), ...(v.original !== undefined ? { original: v.original } : {}),
      ...(v.state !== undefined ? { state: v.state, answered: v.answered !== false } : {}), ...(v.labels !== undefined ? { labels: v.labels } : {}),
      ...(entry.justification !== undefined ? { justification: entry.justification } : {}),
      ...(Array.isArray(mItem.refs) && mItem.refs.length ? { refs: mItem.refs } : {}),
      ...(withExtra && entry.rawEntry && typeof entry.rawEntry === 'object' && !Array.isArray(entry.rawEntry) ? {
        ...(entry.rawEntry.reference_paragraph_ids !== undefined ? { reference_paragraph_ids: entry.rawEntry.reference_paragraph_ids } : {}),
        ...(entry.rawEntry.reference_paragraphs !== undefined ? { reference_paragraphs: entry.rawEntry.reference_paragraphs } : {}),
      } : {}),
      modality: isImage ? 'image' : 'text',
      ...(isImage ? { imageId: chunk.imagesChunk[0].imageId, mimeType: chunk.imagesChunk[0].mimeType, imageName: chunk.imagesChunk[0].name ?? '', sourceId: source?.sourceId ?? '', sourceRevision: Number(source?.sourceRevision ?? 0) } : {}),
    }
  })
}

async function runSingleConceptChunk(cfg, chunk, chunkIndex) {
  const { column, w01Concept, source, sourceRevision, input, options, signal, model, timeoutMs, outputLanguage, strictStructuredOutput, invalidDataRetries, failedRequestRetries } = cfg
  const base = { columnFingerprint: column.fingerprint, sourceRevision, dataType: chunk.dataType, chunkNo: chunkIndex, modality: chunk.modality ?? column.modality, columnId: column.id, columnName: column.name, type: column.type }
  const lane = pickLane({ imagesChunk: chunk.imagesChunk, tools: [] })
  if (signal?.aborted) return { row: { ...base, lane, state: 'cancelled', items: [], attempts: 0, invalidRetries: 0, error: { code: 'cancelled', error: '已取消' } }, cancelled: true, invalidRetries: 0 }
  if (lane === 'real_turn' && (input.visionAvailable === false || options.visionAvailable === false || input.imageCapable === false)) {
    return { row: { ...base, lane, state: 'unavailable', items: [], attempts: 0, invalidRetries: 0, error: { code: 'image_unavailable', error: '未开启视觉输入：图像片显式不可用，文本片继续' } }, cancelled: false, invalidRetries: 0 }
  }
  const effectiveReferences = (chunk.referencesApply === true || chunk.parameters?.addReferences === true) ? (column.modality !== 'image' && chunk.dataType === 'text') : false
  let responseSchema
  try {
    const env = buildStrictExtractionResponseFormat({ extractedItemType: 'concept', concepts: [w01Concept], identifiers: ['C0'], addJustifications: column.addJustifications, addReferences: effectiveReferences, referenceDepth: column.referenceDepth })
    responseSchema = strictStructuredOutput ? { name: env.json_schema.name, schema: env.json_schema.schema, strict: true } : undefined
  } catch (error) {
    const code = error?.code || 'invalid_strict_schema'
    return { row: { ...base, lane, state: 'invalid', items: [], attempts: 0, invalidRetries: 0, error: { code, error: `严格输出 schema 无法构建（${code}）` } }, cancelled: false, invalidRetries: 0 }
  }
  const messages = buildExtractionMessages({ prompt: chunk.prompt, config: { outputLanguage, systemMessage: typeof input.systemMessage === 'string' ? input.systemMessage : null, strictStructuredOutput } })
  let invalidUsed = 0, failedUsed = 0, attempts = 0, accepted = null, lastError = null, cancelled = false, turnMeta = null
  while (true) {
    if (signal?.aborted) { cancelled = true; lastError = { code: 'cancelled', error: '已取消' }; break }
    attempts += 1
    let outcome
    try {
      outcome = lane === 'real_turn'
        ? await conceptTurnLane({ options, model, prompt: `${chunk.prompt}`, responseSchema, signal, timeoutMs, column, chunk })
        : await conceptTextLane({ options, model, messages, responseSchema, signal, timeoutMs })
      if (lane === 'real_turn') turnMeta = { threadId: outcome.threadId ?? '', turnId: outcome.turnId ?? '', interrupted: outcome.interrupted === true }
    } catch (error) {
      const code = error?.code || 'model_failed'
      if (signal?.aborted || code === 'cancelled' || code === 'aborted') { cancelled = true; lastError = { code: 'cancelled', error: '已取消' }; break }
      lastError = { code, error: String(error?.message ?? error).slice(0, 240) }
      if (['permission_denied', 'model_not_found', 'invalid_strict_schema', 'turn_unavailable', 'model_unavailable', 'invalid_turn_response'].includes(code) || ++failedUsed > failedRequestRetries) break
      continue
    }
    const evaluated = evaluateConceptChunk({ outcome, column, chunk, w01Concept, effectiveReferences, strictStructuredOutput })
    if (evaluated.ok) { accepted = evaluated; break }
    lastError = { code: evaluated.code, error: evaluated.error, ...(evaluated.errors ? { errors: evaluated.errors } : {}) }
    if (++invalidUsed > invalidDataRetries) break
  }
  const meta = { ...base, lane, attempts, invalidRetries: invalidUsed, ...(turnMeta ? { turn: turnMeta } : {}) }
  if (cancelled) return { row: { ...meta, state: 'cancelled', items: [], error: { code: 'cancelled', error: '已取消' } }, cancelled: true, invalidRetries: invalidUsed }
  if (!accepted) {
    const prev = input.previous && typeof input.previous === 'object' ? input.previous : null
    return { row: { ...meta, state: 'invalid', items: [], ...(lastError ? { error: lastError } : {}), ...(prev ? { priorValue: prev.value ?? null, priorState: prev.state ?? '' } : {}) }, cancelled: false, invalidRetries: invalidUsed }
  }
  if (accepted.unanswered) return { row: { ...meta, state: 'unanswered', value: null, answered: false, items: [] }, cancelled: false, invalidRetries: invalidUsed }
  const items = buildConceptChunkItems({ column, chunk: { ...chunk, chunkNo: chunkIndex }, rawItems: accepted.rawItems, validated: accepted.items, effectiveReferences, source })
  return { row: { ...meta, state: 'completed', items }, items, cancelled: false, invalidRetries: invalidUsed }
}

function summarizeConceptExtraction({ column, sourceId, sourceRevision, input, chunkResults, allItems, anyCancelled, totalInvalidRetries }) {
  const states = chunkResults.map(r => r.state), anyInvalid = states.includes('invalid')
  const completedLike = states.filter(s => s === 'completed' || s === 'unanswered')
  const allUnavailable = states.length > 0 && states.every(s => s === 'unavailable')
  const cellState = anyCancelled ? (completedLike.length ? 'partial' : 'cancelled')
    : anyInvalid ? (completedLike.length ? 'partial' : 'invalid')
      : allUnavailable ? 'unavailable' : (states.length && states.every(s => s === 'unanswered') ? 'unanswered' : 'completed')
  const firstError = chunkResults.find(r => r.error)?.error ?? null
  const previous = input.previous && typeof input.previous === 'object' ? input.previous : null
  const priorValue = previous && previous.value !== undefined ? previous.value : undefined
  const preservedNow = Boolean(previous) && (cellState === 'invalid' || cellState === 'partial')
  const cellValue = cellState === 'unanswered' ? null : (preservedNow && priorValue !== undefined ? priorValue : (allItems.length ? allItems[0].value : undefined))
  const cell = {
    ...(input.cellId !== undefined ? { cellId: input.cellId } : {}), columnId: column.id, columnName: column.name, type: column.type,
    state: cellState, columnFingerprint: column.fingerprint, sourceRevision, items: allItems, chunks: chunkResults,
    ...(cellValue !== undefined ? { value: cellValue } : {}), ...(cellState === 'unanswered' ? { answered: false } : {}),
    ...(firstError ? { error: firstError } : {}),
    ...(preservedNow ? { previousPreserved: true, ...(priorValue !== undefined ? { priorValue } : {}), ...(previous.state !== undefined ? { priorState: previous.state } : {}) } : {}),
  }
  const ok = !anyCancelled && !anyInvalid && !allUnavailable && (states.length === 0 || completedLike.length > 0)
  return {
    ok, ...(anyCancelled ? { cancelled: true, partial: completedLike.length > 0, error: '已取消' } : {}),
    ...(!anyCancelled && anyInvalid ? { partial: completedLike.length > 0 } : {}),
    ...(!ok && firstError ? { code: firstError.code, error: firstError.error } : {}),
    column: { id: column.id, name: column.name, type: column.type, modality: column.modality, fingerprint: column.fingerprint },
    sourceId, sourceRevision, columnFingerprint: column.fingerprint, chunks: chunkResults, cells: [cell], items: allItems, invalidDataRetries: totalInvalidRetries,
  }
}

export async function extractConceptsForColumn(input = {}, options = {}) {
  const rawColumn = input.column ?? input.concept ?? input.columnDef
  if (!rawColumn) return { ok: false, code: 'invalid_concept_spec', error: '缺少 column 概念列定义' }
  let column
  try { column = resolveConceptColumn(rawColumn) } catch (error) { return { ok: false, code: error?.code || 'invalid_concept_spec', error: String(error?.message ?? error) } }
  const rawSource = input.source ?? input.sources?.[0] ?? ''
  const source = normalizeSource(typeof rawSource === 'string' ? { text: rawSource, paragraphs: rawSource } : rawSource)
  const sourceId = source.sourceId !== undefined ? String(source.sourceId) : '', sourceRevision = Number(source.sourceRevision ?? 0)
  const existing = input.existing && typeof input.existing === 'object' ? input.existing : null
  const existingMatches = Boolean(existing) && existing.columnFingerprint === column.fingerprint && Number(existing.sourceRevision ?? sourceRevision) === sourceRevision
  if (existingMatches && existing.state === 'completed' && input.reuse !== false) {
    return { ok: true, reused: true, cancelled: false, partial: false, column: { id: column.id, name: column.name, type: column.type, modality: column.modality, fingerprint: column.fingerprint }, sourceId, sourceRevision, columnFingerprint: column.fingerprint, chunks: Array.isArray(existing.chunks) ? existing.chunks : [], cells: [existing], items: Array.isArray(existing.items) ? existing.items : [], invalidDataRetries: 0 }
  }
  const intOpt = (v, fb) => (Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : fb)
  let model = str(input.model ?? options.model)
  if (!model && typeof options.resolveModel === 'function') { try { model = str(options.resolveModel(input.task ?? 'review.matrix')) } catch { model = '' } }
  const w01Concept = w01ConceptOfColumn(column), outputLanguage = input.outputLanguage ?? options.outputLanguage ?? 'adapt', strictStructuredOutput = input.strictStructuredOutput !== false
  let chunks
  try {
    chunks = prepareMessageKwargs({
      extractedItemType: 'concept', source, concepts: [promptConceptOfColumn(column)],
      addJustifications: column.addJustifications, justificationDepth: column.justificationDepth, justificationMaxSents: column.justificationMaxSents,
      addReferences: column.addReferences, referenceDepth: column.referenceDepth, modality: column.modality,
      maxParagraphsPerCall: Number(input.maxParagraphsPerCall ?? options.maxParagraphsPerCall ?? 0) || 0,
      maxImagesPerCall: Number(input.maxImagesPerCall ?? options.maxImagesPerCall ?? 0) || 0, outputLanguage, strictStructuredOutput,
    })
  } catch (error) { return { ok: false, code: error?.code || 'invalid_extraction_config', error: String(error?.message ?? error) } }
  const existingChunks = existingMatches && Array.isArray(existing.chunks) ? existing.chunks : []
  const cfg = {
    column, w01Concept, source, sourceRevision, input, options, signal: options.signal ?? input.signal, model: model || 'auto',
    timeoutMs: Number(input.timeoutMs ?? options.timeoutMs) > 0 ? Number(input.timeoutMs ?? options.timeoutMs) : 600000,
    outputLanguage, strictStructuredOutput, invalidDataRetries: intOpt(input.invalidDataRetries ?? options.invalidDataRetries, 3), failedRequestRetries: intOpt(input.failedRequestRetries ?? options.failedRequestRetries, 3),
  }
  const chunkResults = [], allItems = []
  let anyCancelled = false, totalInvalidRetries = 0
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]
    const reusable = (input.reuse !== false && existingMatches) ? existingChunks.find(r => r?.columnFingerprint === column.fingerprint && Number(r?.sourceRevision ?? sourceRevision) === sourceRevision && r?.dataType === chunk.dataType && Number(r?.chunkNo ?? -1) === i && (r?.state === 'completed' || r?.state === 'unanswered')) : null
    if (reusable) { chunkResults.push({ ...reusable, reused: true }); if (Array.isArray(reusable.items)) allItems.push(...reusable.items); continue }
    const res = await runSingleConceptChunk(cfg, chunk, i)
    if (res.cancelled) anyCancelled = true
    totalInvalidRetries += res.invalidRetries
    chunkResults.push(res.row)
    if (res.items) allItems.push(...res.items)
  }
  return summarizeConceptExtraction({ column, sourceId, sourceRevision, input, chunkResults, allItems, anyCancelled, totalInvalidRetries })
}
