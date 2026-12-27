// Matrix decision column orchestrator: aspect mode and concept batch/fallback execution.
import { nowIso, str } from '../shared/utils.js'
import {
  MAX_DECISION_QUESTIONS, buildConceptQuestions, buildAspectQuestions,
  convertAspectAnswer, validateAnswers, getAnswersByQuestionNames,
  getParagraphTextForAspects, chunkQuestions, runAspectDecisions,
} from '../upstream/contextgem/decisions.js'
import { resolveModelCatalog, validateModelChain } from './models.js'
import {
  normalizeDecisionProfile, decisionPublicError, resolveDecisionConfigInput,
  decisionColumnConfig, decisionNormalizeSource, askDecisionPlain, askDecisionNative,
  decisionFinalizeConcept, decisionStorageBegin, decisionStorageLoadExisting,
  decisionStorageAttemptBegin, decisionStorageAttemptFinish, decisionStorageFinishStep,
  decisionMaybeWriteCell,
} from './decisions-transport.js'

const transportOf = mode => (mode === 'native' ? 'native' : 'plain')

async function runDefaultAspectFallback(fallback, job, { options, input, fallbackModelId, threshold }) {
  if (typeof fallback?.ask === 'function') return fallback.ask(job)
  const fallbackModel = fallback?.model ?? fallback?.modelId ?? fallbackModelId
  if (!fallbackModel) return { ok: false, code: 'model_unavailable' }
  const items = [], refusedParagraphIds = [], refusedSentenceIds = []
  for (const paragraph of job.paragraphs ?? []) {
    const { text, hasAdditionalContext } = getParagraphTextForAspects(paragraph)
    if (!text) continue
    const questions = buildAspectQuestions([job.aspect], hasAdditionalContext, 'paragraph', { decisionThreshold: threshold })
    const envelope = await askDecisionPlain({ options, model: fallbackModel, text, questions, signal: job.signal, timeoutMs: options.timeoutMs ?? input.timeoutMs, fallbackMode: true })
    let answerMap
    try { answerMap = getAnswersByQuestionNames(questions, envelope.answers ?? envelope.raw?.answers ?? envelope.raw) } catch { refusedParagraphIds.push(paragraph.index); continue }
    if (answerMap[questions[0].name]?.refused) { refusedParagraphIds.push(paragraph.index); continue }
    const converted = convertAspectAnswer(0, answerMap, threshold)
    if (converted === null) { refusedParagraphIds.push(paragraph.index); continue }
    if (!converted[0]) continue
    items.push({ value: paragraph.rawText ?? paragraph.raw_text ?? paragraph.text ?? '', referenceParagraphs: [paragraph], probabilities: converted[1], transport: 'plain', probabilityKnown: false, model: fallbackModel })
  }
  return { ok: true, items, refusedParagraphIds, refusedSentenceIds, usage: null, model: fallbackModel, transport: 'plain', costKnown: false }
}

function decisionAspectModeChannels({ input, options, mode, profile, modelName, threshold, signal, cache }) {
  const ask = async ctx => {
    const key = `${ctx.stage}|${ctx.meta?.paragraphIndex ?? ctx.meta?.unitIndex ?? ''}:${ctx.meta?.sentenceIndex ?? ''}|${ctx.questions.map(q => q.name).join(',')}`
    if (cache && Object.prototype.hasOwnProperty.call(cache, key) && input.reuse !== false) return { ...cache[key], cached: true }
    const envelope = mode === 'native'
      ? await askDecisionNative({ options, profile, text: ctx.text, questions: ctx.questions, signal: ctx.signal, timeoutMs: options.timeoutMs ?? input.timeoutMs, label: 'aspect', clientRequestId: `decision:aspect:${ctx.meta?.paragraphIndex ?? ctx.meta?.unitIndex ?? 0}:${ctx.meta?.sentenceIndex ?? ''}` })
      : (typeof options.askDecisionPlain === 'function'
        ? await options.askDecisionPlain({ text: ctx.text, questions: ctx.questions, model: modelName, signal: ctx.signal, stage: ctx.stage, meta: ctx.meta })
        : await askDecisionPlain({ options, model: modelName, text: ctx.text, questions: ctx.questions, signal: ctx.signal, timeoutMs: options.timeoutMs ?? input.timeoutMs }))
    if (cache) {
      const payload = envelope.answers ?? envelope.raw?.answers ?? envelope.raw
      const refusal = Array.isArray(payload) ? payload.some(a => a?.type === 'refusal' || a?.refused === true)
        : (payload && typeof payload === 'object' ? Object.values(payload).some(a => a?.type === 'refusal' || a?.refused === true) : true)
      if (!refusal) {
        cache[key] = { answers: envelope.answers, raw: envelope.raw, usage: envelope.usage ?? {}, model: envelope.model ?? modelName, transport: envelope.transport ?? transportOf(mode), threadId: envelope.threadId ?? '', turnId: envelope.turnId ?? '', costKnown: envelope.costKnown === true }
      }
    }
    return envelope
  }
  const fallbackModels = Array.isArray(input.fallbacks) ? input.fallbacks : []
  const fallbackModelId = options.fallbackModel ?? input.fallbackModel ?? fallbackModels[0]?.model ?? fallbackModels[0]?.modelId ?? ''
  const askFallback = typeof options.askFallback === 'function' ? options.askFallback
    : (typeof options.askDecisionFallback === 'function'
      ? (fallback, job) => options.askDecisionFallback({ ...job, fallback, signal })
      : (fallback, job) => runDefaultAspectFallback(fallback, job, { options, input, fallbackModelId, threshold }))
  return { ask, askFallback }
}

function recordAspectBatches(db, storage, batches, mode, modelName) {
  const tr = transportOf(mode), kind = mode === 'native' ? 'decision' : 'llm'
  for (const batch of batches ?? []) {
    const attempt = decisionStorageAttemptBegin(db, storage, { modelId: batch.model ?? modelName, kind, transport: batch.transport ?? tr })
    decisionStorageAttemptFinish(db, attempt, {
      status: 'completed', transport: batch.transport ?? tr, model_id: batch.model ?? modelName, kind,
      thread_id: String(batch.threadId ?? ''), turn_id: String(batch.turnId ?? ''),
      usage_json: JSON.stringify(batch.usage && typeof batch.usage === 'object' ? batch.usage : {}),
      result_json: JSON.stringify({
        stage: batch.stage, batchNo: batch.batchNo, questionNames: batch.questionNames, raw: batch.raw ?? null,
        answers: batch.answers ?? null, usage: batch.usage ?? null, costKnown: batch.costKnown === true,
        cached: batch.cached === true, model: batch.model ?? modelName, transport: batch.transport ?? tr,
        threadId: batch.threadId ?? '', turnId: batch.turnId ?? '',
      }),
      error_code: '', ended_at: nowIso(),
    })
  }
}

async function runDecisionAspectMode({ input, options, db, reviewId, columnIdInput, profile, nativeConfigured, signal }) {
  const resolved = resolveDecisionConfigInput(input, { ...options, decisionProfile: profile })
  if (!resolved.ok) return resolved
  if (resolved.mode === 'native' && !nativeConfigured) return decisionPublicError('decision_unconfigured', 'decision_unconfigured: 未配置 Decision 兼容服务/模型（原生判定不可用；普通抽取与手工填格完全不受影响）')
  if (resolved.chainRaw !== undefined) {
    const checked = validateModelChain(resolved.chainRaw, options.catalog ?? options.modelCatalog ?? resolveModelCatalog(process.env), { ...(options.defaults ?? {}), ...(nativeConfigured ? { decisionReady: true } : {}) })
    if (!checked.ok) return decisionPublicError(checked.code, checked.error, { status: checked.code === 'decision_not_ready' ? 422 : 400 })
  }
  const source = decisionNormalizeSource(input), tr = transportOf(resolved.mode)
  const modelName = str(input.model ?? options.model) || (resolved.mode === 'native' ? (profile?.model ?? 'decision') : 'auto')
  const aspectFingerprint = `aspects:${JSON.stringify(input.aspects.map(a => [a?.id ?? '', a?.name ?? '', a?.description ?? '', a?.referenceDepth ?? a?.reference_depth ?? 'paragraphs', a?.decisionThreshold ?? a?.decision_threshold ?? '']))}`
  const aspectModeKey = `aspect-${resolved.mode}`
  const existingFromDb = reviewId ? decisionStorageLoadExisting(db, { reviewId, columnId: columnIdInput, sourceRevision: source.sourceRevision, mode: aspectModeKey, fingerprint: aspectFingerprint, threshold: resolved.threshold }) : null
  const existing = input.existing && typeof input.existing === 'object' ? input.existing : existingFromDb
  const cache = existing?.answeredBatches && typeof existing.answeredBatches === 'object' ? { ...existing.answeredBatches } : {}
  const storage = decisionStorageBegin(db, { reviewId, columnId: columnIdInput || 'aspects', sourceId: source.sourceId, sourceRevision: source.sourceRevision, mode: aspectModeKey, fingerprint: aspectFingerprint, threshold: resolved.threshold, model: modelName })
  const channels = decisionAspectModeChannels({ input, options, mode: resolved.mode, profile, modelName, threshold: resolved.threshold, signal, cache })
  const outcome = await runAspectDecisions(
    { aspects: input.aspects, paragraphs: Array.isArray(input.paragraphs) ? input.paragraphs : source.paragraphs, sourceId: source.sourceId, sourceRevision: source.sourceRevision, modelThreshold: resolved.threshold, mode: resolved.mode, fallbacks: Array.isArray(input.fallbacks) ? input.fallbacks : [], maxQuestionsPerRequest: input.maxQuestionsPerRequest, signal },
    { ask: channels.ask, askFallback: channels.askFallback, signal, mode: resolved.mode, transport: tr, model: modelName, maxParagraphsToAnalyzePerCall: input.maxParagraphsToAnalyzePerCall ?? options.maxParagraphsToAnalyzePerCall, fallbacks: Array.isArray(input.fallbacks) ? input.fallbacks : [] },
  )
  if (!outcome.ok && outcome.code === 'cancelled') {
    decisionStorageFinishStep(db, storage, { status: 'cancelled', errorCode: 'cancelled', result: { state: 'cancelled', cancelled: true, mode: resolved.mode, refused: outcome.refused ?? null, coverage: outcome.coverage ?? null } })
    return { ...outcome, mode: resolved.mode, transport: tr, model: modelName, stage: 'aspect', written: false }
  }
  if (!outcome.ok) {
    decisionStorageFinishStep(db, storage, { status: 'failed', errorCode: outcome.code || 'decision_failed', result: { state: 'failed', error_code: outcome.code, error: outcome.error, mode: resolved.mode } })
    return { ...decisionPublicError(outcome.code || 'decision_failed', outcome.error, { status: 422 }), mode: resolved.mode, transport: tr, stage: 'aspect', batches: outcome.batches ?? [], coverage: outcome.coverage ?? null }
  }
  recordAspectBatches(db, storage, outcome.batches, resolved.mode, modelName)
  const usageKnown = (outcome.batches ?? []).some(b => b.costKnown === true || (b.usage && Object.keys(b.usage).length > 0))
  decisionStorageFinishStep(db, storage, {
    status: 'completed', errorCode: '',
    result: {
      state: 'completed', columnFingerprint: aspectFingerprint, mode: aspectModeKey, transport: tr, model: modelName, sourceId: source.sourceId, sourceRevision: source.sourceRevision, decisionThreshold: resolved.threshold,
      answeredBatches: cache, items: outcome.items, aspects: outcome.aspects, refused: outcome.refused, coverage: outcome.coverage, fallback: outcome.fallback ?? null,
      batches: (outcome.batches ?? []).map(b => ({ stage: b.stage, batchNo: b.batchNo, questionNames: b.questionNames, raw: b.raw ?? null, answers: b.answers ?? null, usage: b.usage ?? null, costKnown: b.costKnown === true, cached: b.cached === true })),
      usage: usageKnown ? { known: true } : null, costKnown: usageKnown, candidatesOnly: true, autoAdmitted: false,
    },
  })
  return {
    ok: true, cancelled: false, stage: 'aspect', mode: resolved.mode, transport: tr, threshold: resolved.threshold, decisionThreshold: resolved.threshold,
    model: modelName, sourceId: source.sourceId, sourceRevision: source.sourceRevision, aspects: outcome.aspects, items: outcome.items,
    batches: outcome.batches, coverage: outcome.coverage, refused: outcome.refused, ...(outcome.fallback ? { fallback: outcome.fallback } : {}),
    answeredBatches: cache, answeredQuestions: Object.fromEntries(Object.keys(cache).map(k => [k, true])),
    refusedQuestions: (outcome.refused?.undecided ?? []).flatMap(e => [...(e.paragraphs ?? []).map(p => `A${e.aspectIndex}:P${p.index}`), ...(e.sentences ?? []).map(s => `A${e.aspectIndex}:P${s.paragraphIndex}:S${s.sentenceIndex}`)]),
    usage: usageKnown ? { known: true } : null, costKnown: usageKnown, written: false, candidatesOnly: true, autoAdmitted: false, reused: false,
  }
}

function validateChunkAnswerMap(chunk, answerMap, mode) {
  const chunkResults = [], chunkAnswered = {}
  for (const q of chunk) {
    const a = answerMap[q.name]
    if (!a || a.refused === true) { chunkResults.push({ questionName: q.name, status: 'refused', answerType: a?.kind ?? q.kind, refused: true }); continue }
    try { validateAnswers([q], answerMap, false) } catch (error) {
      chunkResults.push({ questionName: q.name, status: 'invalid', code: error?.code || 'invalid_decision_response', error: error?.message ?? String(error), answerType: a?.kind ?? q.kind })
      return { validationError: error, chunkResults, chunkAnswered }
    }
    chunkAnswered[q.name] = a
    chunkResults.push({
      questionName: q.name, status: 'answered', answerType: a.kind, transport: transportOf(mode),
      ...(mode === 'native' ? { ...(a.kind === 'predicate' ? { probability: a.probability } : {}), ...(a.optionProbabilities ? { optionProbabilities: a.optionProbabilities } : {}), ...(a.chosenOption !== null && a.chosenOption !== undefined ? { chosenOption: a.chosenOption } : {}) } : {}),
    })
  }
  return { validationError: null, chunkResults, chunkAnswered }
}

async function runDecisionConceptChunk(ctx, chunk) {
  const { db, storage, input, options, column, columnId, reviewId, source, sourceRevision, mode, profile, modelName, threshold, signal, priorAnswers, priorRefused, collectedResults, allBatches } = ctx
  const tr = transportOf(mode), kind = mode === 'native' ? 'decision' : 'llm'
  if (signal?.aborted) {
    decisionStorageFinishStep(db, storage, { status: 'cancelled', errorCode: 'cancelled', result: { state: 'cancelled', cancelled: true, columnFingerprint: column.fingerprint, sourceRevision, mode, decisionThreshold: threshold, answeredQuestions: priorAnswers, refusedQuestions: priorRefused, results: collectedResults, batches: allBatches } })
    return { done: true, response: { ok: false, cancelled: true, code: 'cancelled', reason_code: 'cancelled', error: '已取消', mode, transport: tr, columnId, refusedQuestions: priorRefused, answeredQuestions: priorAnswers, results: collectedResults, batches: allBatches, partial: Object.keys(priorAnswers).length > 0, items: [], written: false } }
  }
  const attempt = decisionStorageAttemptBegin(db, storage, { modelId: mode === 'native' ? profile.model : modelName, kind, transport: tr })
  let envelope
  try {
    envelope = mode === 'native'
      ? await askDecisionNative({ options, profile, text: source.text, questions: chunk, signal, timeoutMs: input.timeoutMs ?? options.timeoutMs, label: column.name, clientRequestId: `decision:${reviewId}:${columnId}:${chunk[0]?.name ?? 'q'}`, httpFn: options.http })
      : await askDecisionPlain({ options, model: modelName, text: source.text, questions: chunk, signal, timeoutMs: input.timeoutMs ?? options.timeoutMs })
  } catch (error) {
    const cancelled = signal?.aborted || ['cancelled', 'aborted'].includes(error?.code) || error?.name === 'AbortError'
    const code = cancelled ? 'cancelled' : (error?.code || 'decision_failed'), msg = String(error?.message ?? error).slice(0, 300)
    decisionStorageAttemptFinish(db, attempt, { status: cancelled ? 'cancelled' : 'failed', error_code: code, ended_at: nowIso(), result_json: JSON.stringify({ questionNames: chunk.map(q => q.name), error: msg, raw: error?.raw ?? null }) })
    decisionStorageFinishStep(db, storage, { status: cancelled ? 'cancelled' : 'failed', errorCode: code, result: { state: cancelled ? 'cancelled' : 'failed', error_code: code, error: msg, mode, decisionThreshold: threshold, answeredQuestions: priorAnswers, refusedQuestions: priorRefused, results: collectedResults, batches: allBatches } })
    return {
      done: true,
      response: cancelled
        ? { ok: false, cancelled: true, code: 'cancelled', reason_code: 'cancelled', error: '已取消', mode, transport: tr, columnId, answeredQuestions: priorAnswers, refusedQuestions: priorRefused, results: collectedResults, batches: allBatches, partial: Object.keys(priorAnswers).length > 0, items: [], written: false }
        : { ...decisionPublicError(code, msg, { status: error?.docsStatus ?? 422 }), mode, columnId, answeredQuestions: priorAnswers, refusedQuestions: priorRefused, items: [], written: false },
    }
  }
  let answerMap = null, parseError = null
  try { answerMap = getAnswersByQuestionNames(chunk, envelope.answers ?? envelope.raw?.answers ?? envelope.raw) } catch (err) { parseError = err }
  if (parseError) {
    const code = parseError?.code || 'invalid_decision_response'
    const rawPayload = { questionNames: chunk.map(q => q.name), raw: envelope.raw ?? null, answers: envelope.answers ?? null, usage: envelope.usage ?? null, costKnown: envelope.costKnown === true, model: envelope.model ?? modelName, transport: envelope.transport ?? tr, threadId: envelope.threadId ?? '', turnId: envelope.turnId ?? '', error: parseError.message }
    decisionStorageAttemptFinish(db, attempt, { status: 'invalid', error_code: code, transport: tr, model_id: envelope.model ?? modelName, kind, thread_id: String(envelope.threadId ?? ''), turn_id: String(envelope.turnId ?? ''), usage_json: JSON.stringify(envelope.usage && typeof envelope.usage === 'object' ? envelope.usage : {}), result_json: JSON.stringify(rawPayload), ended_at: nowIso() })
    decisionStorageFinishStep(db, storage, { status: 'failed', errorCode: code, result: { state: 'failed', error_code: code, error: parseError.message, mode, decisionThreshold: threshold, answeredQuestions: priorAnswers, refusedQuestions: priorRefused, results: collectedResults, batches: allBatches.concat(rawPayload) } })
    return { done: true, response: { ok: false, code, reason_code: code, error: String(parseError.message ?? parseError), question: parseError?.question ?? '', mode, columnId, raw: envelope.raw ?? null, answeredQuestions: priorAnswers, refusedQuestions: priorRefused, items: [], written: false, status: 422 } }
  }
  const { validationError, chunkResults, chunkAnswered } = validateChunkAnswerMap(chunk, answerMap, mode)
  const attemptResult = { questionNames: chunk.map(q => q.name), raw: envelope.raw ?? null, answers: answerMap, results: chunkResults, usage: envelope.usage ?? null, costKnown: envelope.costKnown === true, model: envelope.model ?? modelName, transport: envelope.transport ?? tr, threadId: envelope.threadId ?? '', turnId: envelope.turnId ?? '' }
  const attemptBase = { transport: tr, model_id: envelope.model ?? modelName, kind, thread_id: String(envelope.threadId ?? ''), turn_id: String(envelope.turnId ?? ''), usage_json: JSON.stringify(envelope.usage && typeof envelope.usage === 'object' ? envelope.usage : {}), result_json: JSON.stringify(attemptResult), ended_at: nowIso() }
  if (validationError) {
    const code = validationError.code || 'invalid_decision_response', partialAnswered = { ...priorAnswers, ...chunkAnswered }, refusedNames = chunkResults.filter(r => r.status === 'refused').map(r => r.questionName)
    decisionStorageAttemptFinish(db, attempt, { ...attemptBase, status: 'invalid', error_code: code })
    decisionStorageFinishStep(db, storage, { status: 'failed', errorCode: code, result: { state: 'failed', error_code: code, error: validationError.message, question: validationError.question ?? '', mode, decisionThreshold: threshold, columnFingerprint: column.fingerprint, sourceRevision, answeredQuestions: partialAnswered, refusedQuestions: refusedNames, results: collectedResults.concat(chunkResults), batches: allBatches.concat(attemptResult) } })
    return { done: true, response: { ok: false, code, reason_code: code, error: String(validationError.message ?? validationError), question: validationError.question ?? '', mode, transport: tr, columnId, raw: envelope.raw ?? null, answeredQuestions: partialAnswered, refusedQuestions: refusedNames, results: chunkResults, items: [], written: false, status: 422, invalid: true } }
  }
  decisionStorageAttemptFinish(db, attempt, { ...attemptBase, status: 'completed', error_code: '' })
  Object.assign(priorAnswers, chunkAnswered); collectedResults.push(...chunkResults); allBatches.push(attemptResult)
  return { done: false }
}

async function runConceptRefusalFallback(ctx, questions, refusedNames) {
  const { db, storage, input, options, column, columnId, source, mode, signal, priorAnswers, collectedResults, allBatches } = ctx
  const fallbacks = Array.isArray(input.fallbacks) ? input.fallbacks : []
  const fallbackQuestions = questions.filter(q => refusedNames.includes(q.name))
  const fallbackModel = input.fallbackModel ?? options.fallbackModel ?? fallbacks[0]?.model ?? fallbacks[0]?.modelId ?? ''
  let env = null
  try {
    if (typeof options.askDecisionFallback === 'function') env = await options.askDecisionFallback({ text: source.text, questions: fallbackQuestions, signal, column, mode, fallback: fallbacks[0] ?? { model: fallbackModel }, model: fallbackModel, refusedQuestions: refusedNames, answeredQuestions: { ...priorAnswers } })
    else if (typeof fallbacks[0]?.ask === 'function') env = await fallbacks[0].ask({ text: source.text, questions: fallbackQuestions, signal, column, refusedQuestions: refusedNames })
    else if (fallbackModel && (typeof options.callTextJson === 'function' || typeof options.modelText?.complete === 'function' || typeof options.modelText === 'function')) env = await askDecisionPlain({ options, model: fallbackModel, text: source.text, questions: fallbackQuestions, signal, timeoutMs: input.timeoutMs ?? options.timeoutMs, fallbackMode: true })
  } catch (error) {
    if (signal?.aborted || ['cancelled', 'aborted'].includes(error?.code) || error?.name === 'AbortError') {
      return { done: true, response: { ok: false, cancelled: true, code: 'cancelled', reason_code: 'cancelled', error: '已取消（未进入下一备用）', mode, transport: transportOf(mode), columnId, answeredQuestions: priorAnswers, refusedQuestions: refusedNames, items: [], written: false } }
    }
    env = { error }
  }
  if (!env || env.error) return { done: false }
  let map = null
  try { map = getAnswersByQuestionNames(fallbackQuestions, env.answers ?? env.raw?.answers ?? env.raw ?? env) } catch { map = null }
  if (!map) return { done: false }
  const { validationError, chunkResults, chunkAnswered } = validateChunkAnswerMap(fallbackQuestions, map, 'plain')
  if (validationError) {
    const code = validationError.code || 'invalid_decision_response'
    const results = questions.map(q => ({ questionName: q.name, status: Object.prototype.hasOwnProperty.call(priorAnswers, q.name) ? 'answered' : 'refused', refused: !Object.prototype.hasOwnProperty.call(priorAnswers, q.name) }))
    return { done: true, response: { ok: false, code, reason_code: code, error: String(validationError.message ?? validationError), question: validationError.question ?? '', mode, columnId, answeredQuestions: { ...priorAnswers, ...chunkAnswered }, refusedQuestions: fallbackQuestions.map(q => q.name).filter(n => !chunkAnswered[n]), results, items: [], written: false, status: 422 } }
  }
  const attempt = decisionStorageAttemptBegin(db, storage, { modelId: fallbackModel || 'fallback', kind: 'llm', transport: 'plain' })
  const batchRecord = { questionNames: fallbackQuestions.map(q => q.name), raw: env.raw ?? null, answers: map, results: chunkResults, usage: env.usage ?? null, costKnown: env.costKnown === true, model: fallbackModel || 'fallback', transport: 'plain', fallback: true, threadId: '', turnId: '' }
  decisionStorageAttemptFinish(db, attempt, { status: 'completed', error_code: '', transport: 'plain', model_id: fallbackModel || 'fallback', kind: 'llm', usage_json: JSON.stringify(env.usage && typeof env.usage === 'object' ? env.usage : {}), result_json: JSON.stringify(batchRecord), ended_at: nowIso() })
  Object.assign(priorAnswers, chunkAnswered); collectedResults.push(...chunkResults); allBatches.push(batchRecord)
  return { done: false }
}

function finalizeDecisionColumnResponse(ctx, finalized, reused) {
  const { db, storage, input, column, reviewId, columnId, sourceId, sourceRevision, mode, modelName, threshold, priorAnswers, priorRefused, collectedResults, allBatches, questionNames } = ctx
  const tr = transportOf(mode)
  if (!finalized.ok) {
    if (!reused) decisionStorageFinishStep(db, storage, { status: 'failed', errorCode: finalized.code, result: { state: 'failed', error_code: finalized.code, error: finalized.error, question: finalized.question ?? '', mode, decisionThreshold: threshold, columnFingerprint: column.fingerprint, sourceRevision, answeredQuestions: priorAnswers, refusedQuestions: [], results: collectedResults, batches: allBatches } })
    return reused ? finalized : { ...finalized, mode, transport: tr, columnId, answeredQuestions: priorAnswers, refusedQuestions: [], items: [], written: false }
  }
  const written = decisionMaybeWriteCell(db, input, { reviewId, columnId, sourceRevision }, finalized.item)
  const usageKnown = !reused && allBatches.some(b => b.costKnown === true || (b.usage && typeof b.usage === 'object' && Object.keys(b.usage).length > 0))
  const lastBatch = [...allBatches].reverse().find(b => b.transport === tr) ?? allBatches[allBatches.length - 1] ?? null
  const usage = usageKnown ? (lastBatch?.usage ?? { known: true }) : null
  const results = reused ? finalized.results : collectedResults
  decisionStorageFinishStep(db, storage, {
    status: 'completed', errorCode: '',
    result: {
      state: 'completed', columnFingerprint: column.fingerprint, sourceRevision, sourceId, mode, decisionThreshold: threshold, threshold, model: modelName,
      transport: finalized.item?.transport ?? tr, answeredQuestions: priorAnswers, refusedQuestions: reused ? priorRefused : [], results, items: finalized.items,
      ...(finalized.value !== undefined ? { value: finalized.value } : {}), probabilities: finalized.probabilities, batches: allBatches,
      coverage: reused ? { batches: allBatches.length } : { batches: allBatches.length, questions: questionNames.length },
      ...(reused ? {} : { usage, costKnown: usageKnown }), written: written.written, ...(reused ? { reused: true } : {}), candidatesOnly: true, autoAdmitted: false,
    },
  })
  return {
    ok: true, reused, cancelled: false, mode, transport: tr, column: { id: column.id, name: column.name, type: column.type, modality: column.modality, fingerprint: column.fingerprint },
    sourceId, sourceRevision, columnFingerprint: column.fingerprint, threshold, decisionThreshold: threshold, model: modelName,
    results, items: finalized.items, cell: finalized.cell, cells: [finalized.cell], ...(finalized.value !== undefined ? { value: finalized.value } : {}),
    probabilities: finalized.probabilities, probabilityKnown: mode === 'native', answeredQuestions: priorAnswers, refusedQuestions: reused ? priorRefused : [],
    batches: allBatches, usage, costKnown: usageKnown, ...written,
  }
}

export async function runDecisionColumn(input = {}, options = {}) {
  const signal = input.signal ?? options.signal, reviewId = String(input.reviewId ?? input.review_id ?? '')
  const columnIdInput = String(input.columnId ?? input.column_id ?? input.column?.id ?? ''), db = options.db ?? null
  const profile = normalizeDecisionProfile(options.decisionProfile ?? input.decisionProfile)
  const nativeConfigured = Boolean(profile) || options.nativeConfigured === true || options.decisionReady === true
  if (Array.isArray(input.aspects) && input.aspects.length > 0) return runDecisionAspectMode({ input, options, db, reviewId, columnIdInput, profile, nativeConfigured, signal })
  const rawColumn = input.column ?? input.columnDef ?? input.column_def ?? input.concept
  if (!rawColumn) return decisionPublicError('invalid_concept_spec', '缺少 column 概念列定义')
  const config = decisionColumnConfig(rawColumn, { ...options, mode: input.mode ?? input.decisionMode ?? input.decision_mode ?? options.mode, decisionThreshold: input.decisionThreshold ?? input.decision_threshold ?? input.decision?.threshold ?? options.decisionThreshold, decisionProfile: profile })
  if (!config.ok) return config
  const { column, mode, decisionThreshold: threshold } = config, source = decisionNormalizeSource(input)
  const { sourceId, sourceRevision } = source, modelName = str(input.model ?? options.model) || (mode === 'native' ? profile.model : 'auto'), columnId = columnIdInput || column.id
  const storageCtx = { reviewId, columnId, sourceId, sourceRevision, mode, fingerprint: column.fingerprint, threshold }
  const existing = (input.existing && typeof input.existing === 'object') ? input.existing : (db && reviewId ? decisionStorageLoadExisting(db, storageCtx) : null)
  const matches = Boolean(existing) && existing.columnFingerprint === column.fingerprint && Number(existing.sourceRevision ?? sourceRevision) === sourceRevision && (existing.mode === undefined || existing.mode === mode) && (existing.decisionThreshold === undefined || Number(existing.decisionThreshold) === threshold)
  const priorAnswers = matches && existing.answeredQuestions && typeof existing.answeredQuestions === 'object' ? { ...existing.answeredQuestions } : {}
  const priorRefused = matches && Array.isArray(existing.refusedQuestions) ? existing.refusedQuestions.filter(n => !Object.prototype.hasOwnProperty.call(priorAnswers, n)) : []
  const questions = buildConceptQuestions([column], { decisionThreshold: threshold }), questionNames = questions.map(q => q.name)
  const pending = input.reuse === false ? questions : questions.filter(q => !Object.prototype.hasOwnProperty.call(priorAnswers, q.name))
  const storage = decisionStorageBegin(db, storageCtx)
  const ctx = { db, storage, input, options, column, reviewId, columnId, source, sourceId, sourceRevision, mode, profile, modelName, threshold, signal, priorAnswers, priorRefused, collectedResults: matches && Array.isArray(existing.results) ? existing.results.slice() : [], allBatches: matches && Array.isArray(existing.batches) ? existing.batches.slice() : [], questionNames }
  if (!pending.length) return finalizeDecisionColumnResponse(ctx, decisionFinalizeConcept({ column, answers: priorAnswers, mode, model: modelName, threshold, sourceId, sourceRevision, questionNames }), true)
  const perRequestCap = Math.max(1, Math.min(Number(input.maxQuestionsPerRequest ?? MAX_DECISION_QUESTIONS) || MAX_DECISION_QUESTIONS, MAX_DECISION_QUESTIONS, mode === 'native' ? 64 : MAX_DECISION_QUESTIONS))
  for (const chunk of chunkQuestions(pending, perRequestCap)) {
    const step = await runDecisionConceptChunk(ctx, chunk)
    if (step.done) return step.response
  }
  const refusedAfterModel = questionNames.filter(n => !Object.prototype.hasOwnProperty.call(priorAnswers, n))
  if (refusedAfterModel.length) {
    const fb = await runConceptRefusalFallback(ctx, questions, refusedAfterModel)
    if (fb.done) return fb.response
  }
  const remainingRefused = questionNames.filter(n => !Object.prototype.hasOwnProperty.call(priorAnswers, n))
  if (remainingRefused.length) {
    decisionStorageFinishStep(db, storage, { status: 'failed', errorCode: 'answer_refused', result: { state: 'partial', error_code: 'answer_refused', columnFingerprint: column.fingerprint, sourceRevision, mode, decisionThreshold: threshold, answeredQuestions: priorAnswers, refusedQuestions: remainingRefused, results: ctx.collectedResults, batches: ctx.allBatches } })
    return { ok: false, partial: Object.keys(priorAnswers).length > 0, code: 'answer_refused', reason_code: 'answer_refused', error: `模型拒答未决题：${remainingRefused.join(', ')}${Array.isArray(input.fallbacks) && input.fallbacks.length ? '（备用仍未决）' : ''}`, question: remainingRefused[0], mode, transport: transportOf(mode), columnId, answeredQuestions: priorAnswers, refusedQuestions: remainingRefused, results: ctx.collectedResults, items: [], written: false, status: 422 }
  }
  return finalizeDecisionColumnResponse(ctx, decisionFinalizeConcept({ column, answers: priorAnswers, mode, model: modelName, threshold, sourceId, sourceRevision, questionNames }), false)
}
