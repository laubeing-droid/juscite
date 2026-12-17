// P06-W01 / A0836/A0839：ContextGem 抽取编排（extract_all 全量抽取编排 / 分片请求与续传）。
//
// 来源：contextgem 1.7.0（Apache-2.0，20261206_克隆）
//   - contextgem/internal/base/models.py：
//       140–254   _PartialExtraction
//       443–575   extract_all_async
//       642–816   extract_aspects_from_document_async
//       889–1080  extract_concepts_from_aspect_async
//       1150–1271 extract_concepts_from_document_async
//       1819–2112 _prepare_message_kwargs_list
//   - contextgem/internal/utils.py 1651–1668 _group_instances_by_fields
//
// 转写口径（A0836/A0839 + DOCS-MATRIX-FALLBACK-01）：
//   - 逐函数转为 ESM 导出，类方法改普通函数 + deps 注入（模型调用回调/分片设置/
//     取消信号由 matrix.js 注入；持久 step/attempt、回退链与重试中间件归 matrix.js，
//     本文件不含任何 LLM 客户端或重试中间件）。
//   - 保留 aspects → 已成功 aspect 概念 → 文档概念 的顺序与失败依赖跳过；
//     分组顺序沿用原 _group_instances_by_fields；分片按 max_paragraphs /
//     max_images_to_analyze_per_call；chunk 内提示 ID 只属当前 chunk，由
//     extraction-output.mapRefsToLocalIds 映射回 sourceId/sourceRevision 真实位置。
import {
  aspectItemsPrompt,
  conceptItemsPrompt,
  DEFAULT_EXTRACTION_SYSTEM_PROMPT,
  languageInstruction,
} from './extraction-prompts.js'

// ---------------------------------------------------------------------------
// 基础纯函数（转写 utils.py 1651–1668 / models.py 分片辅助）
// ---------------------------------------------------------------------------

/** 转写 _group_instances_by_fields：按字段值元组分组，保持首次出现顺序。 */
export function groupInstancesByFields(fields, instances) {
  const groups = new Map()
  for (const instance of Array.isArray(instances) ? instances : []) {
    const key = JSON.stringify(fields.map(field => instance?.[field] === undefined ? false : instance[field]))
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(instance)
  }
  return [...groups.values()]
}

function chunkList(list, maxPerCall) {
  if (!Array.isArray(list) || list.length === 0) return []
  const size = Number.isInteger(maxPerCall) && maxPerCall > 0 ? maxPerCall : list.length
  const chunks = []
  for (let index = 0; index < list.length; index += size) chunks.push(list.slice(index, index + size))
  return chunks
}

function fail(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

export function normalizeParagraphInput(paragraph, globalIndex) {
  if (typeof paragraph === 'string') {
    return { globalIndex, text: paragraph, additionalContext: '', page: null, anchorId: null, sentences: [] }
  }
  const value = paragraph ?? {}
  const sentences = Array.isArray(value.sentences)
    ? value.sentences.map(sentence => ({
      text: typeof sentence === 'string' ? sentence : String(sentence?.text ?? ''),
      additionalContext: typeof sentence === 'object' && sentence ? String(sentence.additionalContext ?? '') : '',
    }))
    : []
  return {
    globalIndex,
    text: String(value.text ?? value.content ?? ''),
    additionalContext: String(value.additionalContext ?? value.additional_context ?? ''),
    page: value.page ?? null,
    anchorId: value.anchorId ?? value.anchor_id ?? null,
    sentences,
  }
}

export function normalizeSource(source) {
  const value = source ?? {}
  const paragraphs = (Array.isArray(value.paragraphs) ? value.paragraphs : []).map(normalizeParagraphInput)
  const images = (Array.isArray(value.images) ? value.images : []).map((raw, index) => {
    if (typeof raw === 'string') return { imageId: `img-${index}`, mimeType: 'image/png', name: '', dataBase64: raw, globalIndex: index }
    const image = raw ?? {}
    return {
      imageId: String(image.id ?? image.imageId ?? `img-${index}`),
      mimeType: String(image.mimeType ?? image.mime_type ?? 'image/png'),
      name: String(image.name ?? ''),
      dataBase64: String(image.dataBase64 ?? image.data_base64 ?? ''),
      globalIndex: index,
    }
  })
  return { ...value, paragraphs, images }
}

function showsAdditionalContext(paragraphs) {
  return (paragraphs ?? []).some(paragraph => Boolean(paragraph?.additionalContext) || (paragraph?.sentences ?? []).some(sentence => Boolean(sentence?.additionalContext)))
}

/** 从 config 归一出本次抽取的参数（原函数参数列表的矩阵配置投影）。 */
export function extractionOptions(config = {}) {
  const referenceDepth = config.referenceDepth === 'sentences' ? 'sentences' : 'paragraphs'
  return {
    addJustifications: config.addJustifications === true,
    justificationDepth: ['brief', 'balanced', 'comprehensive'].includes(config.justificationDepth) ? config.justificationDepth : 'brief',
    justificationMaxSents: Number.isSafeInteger(config.justificationMaxSents) && config.justificationMaxSents > 0 ? config.justificationMaxSents : 2,
    addReferences: config.addReferences === true,
    referenceDepth,
    maxParagraphsPerCall: Number.isSafeInteger(config.maxParagraphsPerCall) && config.maxParagraphsPerCall > 0 ? config.maxParagraphsPerCall : 0,
    maxImagesPerCall: Number.isSafeInteger(config.maxImagesPerCall) && config.maxImagesPerCall > 0 ? config.maxImagesPerCall : 0,
    outputLanguage: typeof config.outputLanguage === 'string' && config.outputLanguage ? config.outputLanguage : 'adapt',
    strictStructuredOutput: config.strictStructuredOutput !== false,
    systemMessage: typeof config.systemMessage === 'string' ? config.systemMessage : null,
  }
}

/** 组装本次抽取的 system/user 消息（custom system 原样保留；缺省附语言指令）。 */
export function buildExtractionMessages({ prompt, config = {} }) {
  const options = extractionOptions(config)
  let system
  if (options.systemMessage !== null) system = options.systemMessage
  else {
    let instruction = ''
    try { instruction = languageInstruction(options.outputLanguage) } catch { instruction = '' }
    system = instruction ? `${DEFAULT_EXTRACTION_SYSTEM_PROMPT}\n${instruction}` : DEFAULT_EXTRACTION_SYSTEM_PROMPT
  }
  return [
    { role: 'system', content: system },
    { role: 'user', content: prompt },
  ]
}

// ---------------------------------------------------------------------------
// _PartialExtraction（models.py 140–254）：同模型 invalid 重试的分片续传状态。
// matrix.js 的持久 step/attempt 是跨重启账本；本类保留原内存续传语义供分片
// 执行器保存已答片状态，不复制任何模型客户端。
// ---------------------------------------------------------------------------

export class PartialExtraction {
  constructor() {
    this.nPartsProcessed = 0
    this.sourcesMapper = {}
    this.aspectReferenceIds = {}
  }

  static _copySourcesMapper(sourcesMapper) {
    const copy = {}
    for (const [uniqueId, sourceData] of Object.entries(sourcesMapper ?? {})) {
      const row = {}
      for (const [key, value] of Object.entries(sourceData ?? {})) row[key] = Array.isArray(value) ? [...value] : value
      copy[uniqueId] = row
    }
    return copy
  }

  save(nPartsProcessed, sourcesMapper, aspectReferenceIds) {
    this.nPartsProcessed = nPartsProcessed
    this.sourcesMapper = PartialExtraction._copySourcesMapper(sourcesMapper)
    this.aspectReferenceIds = Object.fromEntries(
      Object.entries(aspectReferenceIds ?? {}).map(([uniqueId, ids]) => [uniqueId, new Set(ids)]),
    )
  }

  load() {
    return [
      PartialExtraction._copySourcesMapper(this.sourcesMapper),
      Object.fromEntries(Object.entries(this.aspectReferenceIds).map(([uniqueId, ids]) => [uniqueId, new Set(ids)])),
    ]
  }
}

// ---------------------------------------------------------------------------
// _prepare_message_kwargs_list（models.py 1819–2112）
// ---------------------------------------------------------------------------

/**
 * 生成分片消息参数列表。source 可为文档（{paragraphs, images}）或 aspect
 * （{type:'aspect', id, referenceParagraphs}）。
 * 返回 [{extractedItemType, extractionLevel, dataType, modality, paragraphsChunk,
 *        imagesChunk, paragraphOffset, sentenceCounts, referencesApply,
 *        parameters, promptKwargs, prompt}]
 */
export function prepareMessageKwargs({
  extractedItemType,
  source,
  concepts = [],
  aspects = [],
  addJustifications = false,
  justificationDepth = 'brief',
  justificationMaxSents = 2,
  addReferences = false,
  referenceDepth = 'paragraphs',
  modality = 'text',
  maxParagraphsPerCall = 0,
  maxImagesPerCall = 0,
  outputLanguage = 'adapt',
  strictStructuredOutput = true,
  additionalContextForParasOrSents,
  structuredOutputPrefix,
  structuredOutputSuffix,
}) {
  const sentences = referenceDepth === 'sentences'
  const isAspectSource = source?.type === 'aspect'
  const isDocumentSource = !isAspectSource
  const documentParagraphs = isDocumentSource ? (source?.paragraphs ?? []) : []
  const documentImages = isDocumentSource ? (source?.images ?? []) : []
  let extractionLevel
  if (extractedItemType === 'aspect') {
    if (!isDocumentSource) throw fail('invalid_source', 'aspect extraction is only supported for document sources')
    if (!documentParagraphs.length) throw fail('missing_source_text', 'document lacks text or paragraphs for aspect extraction')
    extractionLevel = 'aspect_document_text'
  } else if (extractedItemType === 'concept') {
    if (isDocumentSource) {
      const hasText = documentParagraphs.length > 0
      const hasImages = documentImages.length > 0
      if (modality === 'multimodal') {
        if (!hasText && !hasImages) throw fail('missing_source_content', 'document lacks text or images for multimodal concept extraction')
        extractionLevel = 'concept_document_multimodal'
      } else if (modality === 'text') {
        if (!hasText) throw fail('missing_source_text', 'document lacks text or paragraphs for concept extraction')
        extractionLevel = 'concept_document_text'
      } else if (modality === 'image') {
        if (!hasImages) throw fail('missing_source_image', 'document lacks images to extract vision concepts from')
        if (addReferences) throw fail('invalid_reference_mode', 'references are not supported for vision concepts')
        extractionLevel = 'concept_document_vision'
      } else {
        throw fail('invalid_modality', 'unsupported extraction modality')
      }
    } else {
      extractionLevel = 'concept_aspect_text'
    }
  } else {
    throw fail('invalid_extraction_type', 'unsupported extracted item type')
  }

  const messageKwargsList = []
  const baseParameters = { addJustifications, justificationDepth, justificationMaxSents, addReferences, referenceDepth, modality }

  // ---- 文本 / 多模态文本分片 ----
  const expectsText = extractionLevel.endsWith('_text')
    || (extractionLevel === 'concept_document_multimodal' && documentParagraphs.length > 0)
  if (expectsText) {
    const paragraphs = isAspectSource ? (source?.referenceParagraphs ?? []) : documentParagraphs
    if (!paragraphs.length) throw fail('missing_source_paragraphs', 'context lacks paragraphs for text-based extraction')
    const maxPerCall = maxParagraphsPerCall > 0 ? Math.min(paragraphs.length, maxParagraphsPerCall) : paragraphs.length
    const paragraphChunks = chunkList(paragraphs, maxPerCall)
    for (const paragraphsChunk of paragraphChunks) {
      const additional = additionalContextForParasOrSents ?? showsAdditionalContext(paragraphsChunk)
      const sentenceCounts = paragraphsChunk.map(paragraph => Array.isArray(paragraph.sentences) ? paragraph.sentences.length : 0)
      let promptKwargs
      let prompt
      if (extractedItemType === 'aspect') {
        promptKwargs = {
          aspects, paragraphs: paragraphsChunk, addJustifications, justificationDepth, justificationMaxSents,
          referenceDepth, outputLanguage, strictStructuredOutput, additionalContextForParasOrSents: additional,
          ...(structuredOutputPrefix !== undefined ? { structuredOutputPrefix } : {}),
          ...(structuredOutputSuffix !== undefined ? { structuredOutputSuffix } : {}),
        }
        prompt = aspectItemsPrompt(promptKwargs)
      } else if (addReferences) {
        promptKwargs = {
          concepts, paragraphs: paragraphsChunk, addJustifications, justificationDepth, justificationMaxSents,
          addReferences: true, referenceDepth, outputLanguage, strictStructuredOutput,
          additionalContextForParasOrSents: additional,
          ...(structuredOutputPrefix !== undefined ? { structuredOutputPrefix } : {}),
          ...(structuredOutputSuffix !== undefined ? { structuredOutputSuffix } : {}),
        }
        prompt = conceptItemsPrompt({ ...promptKwargs, dataType: 'text' })
      } else {
        const text = paragraphsChunk.map(paragraph => paragraph.text ?? '').join('\n\n')
        promptKwargs = {
          concepts, text, addJustifications, justificationDepth, justificationMaxSents,
          addReferences: false, referenceDepth, outputLanguage, strictStructuredOutput,
          ...(structuredOutputPrefix !== undefined ? { structuredOutputPrefix } : {}),
          ...(structuredOutputSuffix !== undefined ? { structuredOutputSuffix } : {}),
        }
        prompt = conceptItemsPrompt({ ...promptKwargs, dataType: 'text' })
      }
      messageKwargsList.push({
        extractedItemType, extractionLevel, dataType: 'text', modality,
        paragraphsChunk, imagesChunk: [],
        paragraphOffset: paragraphsChunk[0]?.globalIndex ?? 0,
        sentenceCounts,
        referencesApply: extractedItemType === 'concept' && addReferences === true,
        parameters: { ...baseParameters },
        promptKwargs, prompt,
      })
    }
  }

  // ---- 图像 / 多模态图像分片 ----
  const expectsImage = extractionLevel === 'concept_document_vision'
    || (extractionLevel === 'concept_document_multimodal' && documentImages.length > 0)
  if (expectsImage) {
    const maxPerCall = maxImagesPerCall > 0 ? Math.min(documentImages.length, maxImagesPerCall) : documentImages.length
    const imageChunks = chunkList(documentImages, maxPerCall)
    for (const imagesChunk of imageChunks) {
      const promptKwargs = {
        concepts, addJustifications, justificationDepth, justificationMaxSents,
        addReferences: false, outputLanguage, strictStructuredOutput,
        dataType: 'image',
        ...(structuredOutputPrefix !== undefined ? { structuredOutputPrefix } : {}),
        ...(structuredOutputSuffix !== undefined ? { structuredOutputSuffix } : {}),
      }
      const prompt = conceptItemsPrompt({ ...promptKwargs, dataType: 'image', paragraphs: [] })
      messageKwargsList.push({
        extractedItemType, extractionLevel: 'concept_document_vision', dataType: 'image', modality,
        paragraphsChunk: [], imagesChunk,
        paragraphOffset: 0, sentenceCounts: [],
        referencesApply: false,
        parameters: { ...baseParameters, addReferences: false, dataType: 'image' },
        promptKwargs, prompt,
      })
    }
  }
  return messageKwargsList
}

// ---------------------------------------------------------------------------
// 步骤规划（给 matrix.js 在 createRun 时落 doc_matrix_steps；与 extract* 完全同序）
// ---------------------------------------------------------------------------

function flattenGroups(groups) {
  return groups.flat()
}

/**
 * 规划单篇 source 的持久步骤（与运行时 extractAll 的 chunk 顺序逐项一致）。
 * - aspects：按 groupInstancesByFields 的原分组顺序逐个主题成块（保持原分组函数
 *   确定的 group_no 顺序，同时让单个主题失败只影响其自身依赖链）。
 * - aspect_concepts：按文档段落数预排 chunk 槽位；运行时按该主题实际引用段落重算，
 *   实际片数 ≤ 预排片数，多余槽位记 skipped（no_reference_paragraph）。
 * - document_concepts：按 modality 分组（groupInstancesByFields）再按 dataType 成块。
 */
export function planExtractionSteps({ source, config = {} }) {
  const normalized = normalizeSource(source)
  const options = extractionOptions(config)
  const plans = []
  let groupNo = 0
  const aspectInstances = (config.aspects ?? []).map(aspect => ({
    ...aspect,
    addJustifications: options.addJustifications,
    justificationDepth: options.justificationDepth,
    justificationMaxSents: options.justificationMaxSents,
    addReferences: options.addReferences,
    referenceDepth: options.referenceDepth,
  }))
  const groupedAspects = flattenGroups(groupInstancesByFields(
    ['addJustifications', 'justificationDepth', 'justificationMaxSents', 'addReferences', 'referenceDepth'],
    aspectInstances,
  )).map(({ addJustifications, justificationDepth, justificationMaxSents, addReferences, referenceDepth, ...aspect }) => aspect)

  for (const aspect of groupedAspects) {
    const aspectChunks = prepareMessageKwargs({
      extractedItemType: 'aspect', source: normalized, aspects: [aspect], ...options,
      modality: 'text', maxImagesPerCall: 0,
    })
    aspectChunks.forEach((chunk, chunkNo) => {
      plans.push({
        stage: 'aspects', aspectId: aspect.id, dataType: 'text', chunkNo, groupNo,
        columnIds: [aspect.id], role: 'aspects',
        extractionLevel: chunk.extractionLevel, parameters: chunk.parameters,
        identifiers: ['A0'], specs: [aspect],
        paragraphOffset: chunk.paragraphOffset,
        paragraphCount: chunk.paragraphsChunk.length,
        sentenceCounts: chunk.sentenceCounts,
        imageCount: 0,
      })
    })
    groupNo += 1
    const concepts = aspect.concepts ?? []
    if (concepts.length) {
      const paragraphCount = normalized.paragraphs.length
      const perChunk = options.maxParagraphsPerCall > 0 ? options.maxParagraphsPerCall : Math.max(1, paragraphCount)
      const plannedChunks = paragraphCount > 0 ? Math.ceil(paragraphCount / perChunk) : 0
      for (let chunkNo = 0; chunkNo < plannedChunks; chunkNo += 1) {
        plans.push({
          stage: 'aspect_concepts', aspectId: aspect.id, dataType: 'text', chunkNo, groupNo,
          columnIds: concepts.map(concept => concept.id), role: 'aspect_concepts',
          extractionLevel: 'concept_aspect_text', parameters: { ...options, modality: 'text' },
          identifiers: concepts.map((_, index) => `C${index}`), specs: concepts,
          pendingAspect: aspect.id,
          paragraphOffset: chunkNo * perChunk, paragraphCount: 0, sentenceCounts: [], imageCount: 0,
        })
      }
      groupNo += 1
    }
  }

  const docConcepts = config.concepts ?? []
  if (docConcepts.length) {
    const modalityGroups = groupInstancesByFields(['modality'], docConcepts)
    for (const group of modalityGroups) {
      const modality = group[0]?.modality ?? 'text'
      const groupOptions = modality === 'image' ? { ...options, addReferences: false } : options
      const chunks = prepareMessageKwargs({
        extractedItemType: 'concept', source: normalized, concepts: group, ...groupOptions, modality,
      })
      for (const dataType of ['text', 'image']) {
        const block = chunks.filter(chunk => chunk.dataType === dataType)
        if (!block.length) continue
        block.forEach((chunk, chunkNo) => {
          plans.push({
            stage: dataType === 'image' ? 'document_concepts_image' : 'document_concepts',
            aspectId: null, dataType, chunkNo, groupNo,
            columnIds: group.map(concept => concept.id),
            role: dataType === 'image' ? 'document_concepts_image' : 'document_concepts',
            extractionLevel: chunk.extractionLevel, parameters: chunk.parameters,
            identifiers: group.map((_, index) => `C${index}`), specs: group,
            paragraphOffset: chunk.paragraphOffset,
            paragraphCount: chunk.paragraphsChunk.length,
            sentenceCounts: chunk.sentenceCounts,
            imageCount: chunk.imagesChunk.length,
          })
        })
        groupNo += 1
      }
    }
  }
  return { source: normalized, plans }
}

// ---------------------------------------------------------------------------
// 编排函数（deps.runChunk 由 matrix.js 注入：持久 step 执行 + 回退/重试）
// ---------------------------------------------------------------------------

function mapAspectResultIntoState(state, results) {
  for (const result of results ?? []) {
    const entry = state.get(result.id)
    if (!entry) continue
    entry.extractedItems.push(...(result.extractedItems ?? []))
    const seen = new Set(entry.refs.map(ref => ref.paragraphIndex))
    for (const ref of result.refs ?? []) {
      if (seen.has(ref.paragraphIndex)) continue
      seen.add(ref.paragraphIndex)
      entry.refs.push(ref)
    }
    entry.zeroItems = entry.extractedItems.length === 0
  }
}

function mergeConceptResults(target, results) {
  for (const result of results ?? []) {
    const existing = target.get(result.id)
    if (!existing) {
      target.set(result.id, {
        ...result,
        extractedItems: [...(result.extractedItems ?? [])],
        refs: [...(result.refs ?? [])],
        zeroItems: (result.extractedItems ?? []).length === 0,
      })
    } else {
      existing.extractedItems.push(...(result.extractedItems ?? []))
      existing.refs.push(...(result.refs ?? []))
      existing.zeroItems = existing.extractedItems.length === 0
    }
  }
}

/** 转写 extract_aspects_from_document_async（逐主题分块；失败主题不置 processed）。 */
export async function extractAspectsFromDocument(deps, { document, aspects = [], options = {} }) {
  const states = new Map()
  const aspectInstances = aspects.map(aspect => ({
    ...aspect,
    addJustifications: options.addJustifications ?? false,
    justificationDepth: options.justificationDepth ?? 'brief',
    justificationMaxSents: options.justificationMaxSents ?? 2,
    addReferences: options.addReferences ?? false,
    referenceDepth: options.referenceDepth ?? 'paragraphs',
  }))
  const ordered = flattenGroups(groupInstancesByFields(
    ['addJustifications', 'justificationDepth', 'justificationMaxSents', 'addReferences', 'referenceDepth'],
    aspectInstances,
  )).map(({ addJustifications, justificationDepth, justificationMaxSents, addReferences, referenceDepth, ...aspect }) => aspect)
  for (const aspect of ordered) {
    states.set(aspect.id, {
      id: aspect.id, name: aspect.name, processed: false, failed: false, errorCode: '',
      extractedItems: [], refs: [], zeroItems: true,
    })
  }
  for (const aspect of ordered) {
    const state = states.get(aspect.id)
    const chunks = prepareMessageKwargs({
      extractedItemType: 'aspect', source: document, aspects: [aspect],
      addJustifications: options.addJustifications ?? false,
      justificationDepth: options.justificationDepth ?? 'brief',
      justificationMaxSents: options.justificationMaxSents ?? 2,
      addReferences: false,
      referenceDepth: options.referenceDepth ?? 'paragraphs',
      modality: 'text',
      maxParagraphsPerCall: options.maxParagraphsPerCall ?? 0,
      outputLanguage: options.outputLanguage ?? 'adapt',
      strictStructuredOutput: options.strictStructuredOutput !== false,
    })
    let allOk = chunks.length > 0
    for (let chunkNo = 0; chunkNo < chunks.length; chunkNo += 1) {
      if (deps.signal?.aborted) { allOk = false; state.failed = true; state.errorCode = 'cancelled'; break }
      const outcome = await deps.runChunk({ stage: 'aspects', aspectId: aspect.id, dataType: 'text', chunkNo, chunk: chunks[chunkNo] })
      if (outcome?.ok) {
        mapAspectResultIntoState(states, outcome.results)
      } else {
        allOk = false
        state.failed = true
        state.errorCode = outcome?.errorCode || outcome?.status || 'failed'
        if (outcome?.status === 'skipped') { allOk = false; break }
      }
    }
    state.processed = allOk && !state.failed
    state.zeroItems = state.extractedItems.length === 0
  }
  // 保持输入顺序输出
  return { aspects: aspects.map(aspect => states.get(aspect.id)).filter(Boolean), states }
}

/** 转写 extract_concepts_from_aspect_async（未处理主题 → named aspect_not_processed）。 */
export async function extractConceptsFromAspect(deps, { aspectState, document, concepts = [], options = {}, aspectId }) {
  if (!aspectState?.processed) {
    throw fail('aspect_not_processed', 'aspect is not yet processed; extract aspects first')
  }
  const referencedIndexes = new Set(aspectState.refs.map(ref => ref.paragraphIndex).filter(index => Number.isInteger(index)))
  const referenceParagraphs = (document.paragraphs ?? []).filter(paragraph => referencedIndexes.has(paragraph.globalIndex))
  if (!referenceParagraphs.length) {
    throw fail('aspect_no_references', 'aspect has no extracted paragraphs to extract concepts from')
  }
  const aspectSource = { type: 'aspect', id: aspectId ?? aspectState.id, referenceParagraphs }
  const chunks = prepareMessageKwargs({
    extractedItemType: 'concept', source: aspectSource, concepts,
    addJustifications: options.addJustifications ?? false,
    justificationDepth: options.justificationDepth ?? 'brief',
    justificationMaxSents: options.justificationMaxSents ?? 2,
    addReferences: options.addReferences ?? false,
    referenceDepth: options.referenceDepth ?? 'paragraphs',
    modality: 'text',
    maxParagraphsPerCall: options.maxParagraphsPerCall ?? 0,
    outputLanguage: options.outputLanguage ?? 'adapt',
    strictStructuredOutput: options.strictStructuredOutput !== false,
  })
  const merged = new Map()
  for (let chunkNo = 0; chunkNo < chunks.length; chunkNo += 1) {
    if (deps.signal?.aborted) break
    const outcome = await deps.runChunk({ stage: 'aspect_concepts', aspectId: aspectId ?? aspectState.id, dataType: 'text', chunkNo, chunk: chunks[chunkNo] })
    if (outcome?.ok) mergeConceptResults(merged, outcome.results)
  }
  const conceptResults = concepts.map((concept, index) => {
    const found = merged.get(concept.id)
    if (found) return found
    return { id: concept.id, name: concept.name, promptId: `C${index}`, aspectId: aspectId ?? aspectState.id, status: 'pending', extractedItems: [], refs: [], zeroItems: true }
  })
  return { concepts: conceptResults }
}

/** 转写 extract_concepts_from_document_async（按 modality 分组，文本与图像分块）。 */
export async function extractConceptsFromDocument(deps, { document, concepts = [], options = {} }) {
  const merged = new Map()
  const modalityGroups = groupInstancesByFields(['modality'], concepts)
  for (const group of modalityGroups) {
    const modality = group[0]?.modality ?? 'text'
    const chunks = prepareMessageKwargs({
      extractedItemType: 'concept', source: document, concepts: group,
      addJustifications: options.addJustifications ?? false,
      justificationDepth: options.justificationDepth ?? 'brief',
      justificationMaxSents: options.justificationMaxSents ?? 2,
      addReferences: modality === 'image' ? false : (options.addReferences ?? false),
      referenceDepth: options.referenceDepth ?? 'paragraphs',
      modality,
      maxParagraphsPerCall: options.maxParagraphsPerCall ?? 0,
      maxImagesPerCall: options.maxImagesPerCall ?? 0,
      outputLanguage: options.outputLanguage ?? 'adapt',
      strictStructuredOutput: options.strictStructuredOutput !== false,
    })
    for (const dataType of ['text', 'image']) {
      const block = chunks.filter(chunk => chunk.dataType === dataType)
      for (let chunkNo = 0; chunkNo < block.length; chunkNo += 1) {
        if (deps.signal?.aborted) break
        const stage = dataType === 'image' ? 'document_concepts_image' : 'document_concepts'
        const outcome = await deps.runChunk({ stage, aspectId: null, dataType, chunkNo, chunk: block[chunkNo] })
        if (outcome?.ok) mergeConceptResults(merged, outcome.results)
      }
    }
  }
  const conceptResults = concepts.map((concept, index) => {
    const found = merged.get(concept.id)
    if (found) return found
    return { id: concept.id, name: concept.name, promptId: `C${index}`, status: 'pending', extractedItems: [], refs: [], zeroItems: true }
  })
  return { concepts: conceptResults }
}

/**
 * 转写 extract_all_async 的编排顺序：aspects → 已成功 aspect 概念 → 文档概念。
 * 失败 aspect 的概念步骤由 deps.skipBlock 标记 skipped（带原因），不记为 0 项成功。
 */
export async function extractAll(deps, { source, config = {} }) {
  const document = normalizeSource(source)
  const options = extractionOptions(config)
  const aspectsConfig = config.aspects ?? []
  const aspectsResult = await extractAspectsFromDocument(deps, { document, aspects: aspectsConfig, options })
  const aspectConcepts = []
  const skipped = []
  if (deps.signal?.aborted) {
    return { aspects: aspectsResult.aspects, aspectConcepts, documentConcepts: [], skipped, aborted: true }
  }
  for (const aspect of aspectsConfig) {
    const concepts = aspect.concepts ?? []
    if (!concepts.length) continue
    const state = aspectsResult.states.get(aspect.id)
    if (!state?.processed) {
      const reason = 'aspect_failed'
      await deps.skipBlock?.({ stage: 'aspect_concepts', aspectId: aspect.id, reason, detail: state?.errorCode || '' })
      skipped.push({ aspectId: aspect.id, conceptIds: concepts.map(concept => concept.id), reason })
      continue
    }
    try {
      const result = await extractConceptsFromAspect(deps, { aspectState: state, document, concepts, options, aspectId: aspect.id })
      aspectConcepts.push(...result.concepts)
    } catch (error) {
      if (error?.code === 'aspect_no_references') {
        await deps.skipBlock?.({ stage: 'aspect_concepts', aspectId: aspect.id, reason: 'aspect_no_references' })
        skipped.push({ aspectId: aspect.id, conceptIds: concepts.map(concept => concept.id), reason: 'aspect_no_references' })
      } else {
        throw error
      }
    }
  }
  if (deps.signal?.aborted) {
    return { aspects: aspectsResult.aspects, aspectConcepts, documentConcepts: [], skipped, aborted: true }
  }
  const documentResult = await extractConceptsFromDocument(deps, { document, concepts: config.concepts ?? [], options })
  return {
    aspects: aspectsResult.aspects,
    aspectConcepts,
    documentConcepts: documentResult.concepts,
    skipped,
  }
}

/** 记录卡旧符号名：extractInstances/extractItems 由单块 prepare+校验回环承担。 */
export function extractItemsForChunk({ source, concepts, aspects, extractedItemType, options = {} }) {
  return prepareMessageKwargs({
    extractedItemType, source, concepts, aspects,
    ...options,
    modality: extractedItemType === 'aspect' ? 'text' : (options.modality ?? 'text'),
  })
}
export const extractInstances = extractItemsForChunk
