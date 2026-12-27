// Matrix step execution engine (text_json / real_turn lanes, retries, fallback chain, recovery, run control).
import { setTimeout as delay } from 'node:timers/promises'
import { nowIso } from '../shared/utils.js'
import { buildExtractionMessages, normalizeSource, extractAll } from '../upstream/contextgem/extraction.js'
import { buildStrictExtractionResponseFormat, validateExtractionOutput, mapRefsToLocalIds } from '../upstream/contextgem/extraction-output.js'
import { matrixError, parseRowJson, extractAssistantText, patchRowColumns } from './schema.js'
import { pickLane } from './models.js'
import { finalizeRunStatus } from './service-sources.js'

const ATTEMPT_PATCH_COLS = ['thread_id', 'turn_id', 'status', 'transport', 'usage_json', 'error_code', 'ended_at', 'stop_reason', 'raw_stop_reason', 'transport_retries']

export function normalizeStructuredOutput(raw, fallbackTransport = 'json_text') {
  if (raw && typeof raw === 'object' && ['native_schema', 'json_text', 'none'].includes(raw.transport)) {
    const out = { requested: raw.requested === 'strict' ? 'strict' : 'none', transport: raw.transport, validationOwner: 'caller' }
    if (typeof raw.fallbackReason === 'string' && raw.fallbackReason) out.fallbackReason = raw.fallbackReason
    return out
  }
  return { requested: 'strict', transport: fallbackTransport, validationOwner: 'caller', fallbackReason: 'schema_transport_unavailable' }
}

function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  try { return JSON.parse(JSON.stringify(raw)) } catch { return {} }
}

export function classifyRawStop(reason) {
  const code = typeof reason === 'string' ? reason.trim() : ''
  if (!code) return null
  const lower = code.toLowerCase()
  if (['length', 'max_tokens', 'max_output_tokens', 'max_output_token', 'incomplete.length', 'incomplete.max_output_tokens', 'max_tokens_exceeded'].includes(lower)) {
    return { kind: 'truncated', rawStopReason: code }
  }
  if (['refusal', 'content_filter', 'sensitive', 'safety', 'blocked', 'recitation'].includes(lower)
    || lower.startsWith('content_filter') || lower.startsWith('refusal') || lower.startsWith('sensitive')) {
    return { kind: 'refused', rawStopReason: code }
  }
  if (['stop', 'end_turn', 'stop_sequence', 'tool_use', 'tool_calls', 'function_call', 'complete', 'eos'].includes(lower)) return null
  return { kind: 'unknown', rawStopReason: code }
}

function classifyThrown(error, signal) {
  if (signal?.aborted) return { kind: 'cancelled', errorCode: 'cancelled' }
  const code = String(error?.code ?? error?.name ?? ''), msg = String(error?.message ?? error ?? '')
  if (error?.name === 'AbortError' || /^aborted$|aborted|cancelled|abort/i.test(code)) return { kind: 'cancelled', errorCode: 'cancelled' }
  if (/unknown_outcome|outcome_unknown|unknown_result/i.test(code) || /result unknown/i.test(msg)) return { kind: 'nonretryable', errorCode: 'outcome_unknown' }
  if (/permission_denied|forbidden|unauthorized|^401$|^403$/i.test(code) || /\b401\b|\b403\b|permission denied|unauthorized|forbidden/i.test(msg)) return { kind: 'nonretryable', errorCode: 'permission_denied' }
  if (/model_not_found|model_unavailable|unknown_model/i.test(code) || /model .*not found|unknown model/i.test(msg)) return { kind: 'nonretryable', errorCode: 'model_not_found' }
  if (/invalid_response_schema|validation_error|invalid_request|bad_request/i.test(code) || /invalid schema|unsupported keyword|unknown parameter|unsupported parameter/i.test(msg)) return { kind: 'nonretryable', errorCode: 'incompatible_params' }
  if (/structured_output_unavailable/i.test(code)) return { kind: 'nonretryable', errorCode: 'structured_output_unavailable' }
  if (/unknown_stop_reason/i.test(code)) return { kind: 'nonretryable', errorCode: 'unknown_stop_reason' }
  if (/provider_http_4\d\d/i.test(code)) return { kind: 'nonretryable', errorCode: 'provider_rejected' }
  if (/truncat|length/i.test(code) || /truncat|max_tokens|max output token/i.test(msg)) return { kind: 'truncated', errorCode: 'output_truncated' }
  if (/refus|policy_blocked/i.test(code)) return { kind: 'refused', errorCode: 'model_refused' }
  if (/timeout|timed out|ETIMEDOUT/i.test(code) || /timeout|timed out/i.test(msg)) return { kind: 'transient', errorCode: 'provider_timeout' }
  if (/rate_limit|429/i.test(code) || /rate limit|too many requests/i.test(msg)) return { kind: 'transient', errorCode: 'rate_limited' }
  if (/provider_http_5\d\d/i.test(code) || /\b5\d\d\b/.test(msg)) return { kind: 'transient', errorCode: 'provider_http_5xx' }
  if (/ECONN|ENOTFOUND|fetch failed|network|connection/i.test(code) || /fetch failed|network|connection/i.test(msg)) return { kind: 'transient', errorCode: 'provider_network' }
  return { kind: 'transient', errorCode: 'provider_error' }
}

export async function callTextJsonOp(modelText, { spec, messages, responseSchema, signal, timeoutMs }) {
  if (typeof modelText?.complete !== 'function') throw Object.assign(new Error('模型通道不可用（modelText.complete 未接线）'), { code: 'model_unavailable' })
  const completion = await modelText.complete({
    messages, model: spec.modelId, signal,
    ...(spec.temperature !== undefined ? { temperature: spec.temperature } : {}),
    ...(spec.maxTokens !== undefined ? { maxTokens: spec.maxTokens } : {}),
    timeoutMs: spec.timeoutMs ?? timeoutMs ?? 600000, responseSchema, allowSchemaFallback: true,
  })
  if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'aborted' })
  if (!completion || typeof completion !== 'object') throw Object.assign(new Error('empty completion'), { code: 'invalid_response' })
  const rawStopReason = typeof completion.rawStopReason === 'string' ? completion.rawStopReason : ''
  const stopReason = typeof completion.stopReason === 'string' ? completion.stopReason : (typeof completion.finishReason === 'string' ? completion.finishReason : '')
  const stopClass = classifyRawStop(rawStopReason || stopReason)
  if (stopClass?.kind === 'truncated' || completion.finishReason === 'length' || completion.stopReason === 'length') {
    throw Object.assign(new Error('output truncated'), { code: 'output_truncated', rawStopReason: rawStopReason || stopReason, stopReason })
  }
  if (stopClass?.kind === 'refused') throw Object.assign(new Error(`model refused (${rawStopReason || stopReason})`), { code: 'model_refused', rawStopReason: rawStopReason || stopReason, stopReason })
  if (stopClass?.kind === 'unknown') throw Object.assign(new Error(`unknown stop reason: ${rawStopReason || stopReason}`), { code: 'unknown_stop_reason', rawStopReason: rawStopReason || stopReason, stopReason })
  const retries = Number(completion.transportRetries)
  return {
    ok: true, text: completion.text === undefined || completion.text === null ? '' : String(completion.text),
    usage: normalizeUsage(completion.usage), structuredOutput: normalizeStructuredOutput(completion.structuredOutput, 'json_text'),
    model: typeof completion.model === 'string' ? completion.model : spec.modelId,
    durationMs: Number.isFinite(completion.durationMs) ? completion.durationMs : 0,
    ...(stopReason ? { stopReason } : {}), ...(rawStopReason ? { rawStopReason } : {}),
    ...(Number.isFinite(retries) && retries > 0 ? { transportRetries: Math.trunc(retries) } : {}),
  }
}

async function pollRealTurn(request, threadId, turnId, spec, deadline, pollMs, signal) {
  while (Date.now() < deadline) {
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'aborted' })
    const value = await request(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, undefined, undefined, signal)
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'aborted' })
    if (value?.status === 'failed' || value?.status === 'aborted') {
      const msg = String(value?.error ?? '')
      if (/refus|declin/i.test(msg)) throw Object.assign(new Error(msg), { code: 'model_refused' })
      if (value.status === 'aborted') throw Object.assign(new Error('turn aborted'), { code: 'provider_aborted' })
      throw Object.assign(new Error(msg || 'turn failed'), { code: 'provider_turn_failed' })
    }
    if (value?.status === 'completed') {
      const stopReason = typeof value.stopReason === 'string' ? value.stopReason : ''
      const rawStopReason = typeof value.rawStopReason === 'string' ? value.rawStopReason : ''
      const retries = Number(value.transportRetries)
      return {
        ok: true, text: extractAssistantText(value.items), usage: normalizeUsage(value.usage ?? {}),
        structuredOutput: normalizeStructuredOutput(value.structuredOutput, 'json_text'),
        model: value.model ?? spec.modelId, durationMs: 0, threadId, turnId,
        ...(stopReason ? { stopReason } : {}), ...(rawStopReason ? { rawStopReason } : {}),
        ...(Number.isFinite(retries) && retries > 0 ? { transportRetries: Math.trunc(retries) } : {}),
      }
    }
    try { await delay(pollMs, undefined, { signal }) } catch { throw Object.assign(new Error('cancelled'), { code: 'aborted' }) }
  }
  throw Object.assign(new Error('turn polling timeout'), { code: 'provider_timeout' })
}

export async function callRealTurnOp(defaultHttp, { step, attemptNo, spec, prompt, responseSchema, tools, toolChoice, parallelToolCalls, signal, http: httpDep, config, onAttemptPatch, pollMs = 40, env }) {
  const request = httpDep ?? defaultHttp
  if (typeof request !== 'function') throw Object.assign(new Error('本机业务接口未接通'), { code: 'http_unavailable' })
  const title = `矩阵抽取 · ${config.workflowId || 'contextgem-extract'} · ${step.source_id}`
  const thread = await request('/v1/threads', { title, mode: 'agent' }, undefined, signal)
  if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'aborted' })
  if (!thread || typeof thread.id !== 'string' || !thread.id) throw Object.assign(new Error('Pi会话接口未返回真实ID'), { code: 'invalid_turn_response' })
  onAttemptPatch?.({ thread_id: thread.id })
  env?.turnRegistry?.bindThread?.(thread.id, step.id)
  const turn = await request(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, {
    prompt, displayText: title, mode: 'agent', toolPolicy: Array.isArray(tools) && tools.length ? { allow: tools } : 'none',
    memoryPolicy: 'none', clientRequestId: `${step.id}:${attemptNo}`, model: spec.modelId, responseSchema, allowSchemaFallback: true,
    ...(toolChoice !== null && toolChoice !== undefined ? { toolChoice } : {}),
    ...(parallelToolCalls !== undefined ? { parallelToolCalls } : {}),
  }, undefined, signal)
  if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'aborted' })
  if (!turn || typeof turn.turnId !== 'string' || !turn.turnId) throw Object.assign(new Error('Pi回合接口未返回真实ID'), { code: 'invalid_turn_response' })
  onAttemptPatch?.({ turn_id: turn.turnId })
  env?.turnRegistry?.bindTurn?.(thread.id, turn.turnId, step.id)
  return pollRealTurn(request, thread.id, turn.turnId, spec, Date.now() + (spec.timeoutMs ?? config.timeoutMs ?? 600000), pollMs, signal)
}

export function attachPipelineWatch({ db, subscribePipeline, activeRuns, pipelineThreads, pipelineTurns, stepStopInfo }) {
  if (typeof subscribePipeline !== 'function') return undefined
  return subscribePipeline((ev, eventThreadId) => {
    try {
      if (!ev || typeof ev !== 'object') return
      const payload = ev.data && typeof ev.data === 'object' ? ev.data : ev
      if (payload.stage !== 'response_received') return
      const turnId = String(ev.turnId ?? payload.turnId ?? ''), threadId = String(ev.threadId ?? eventThreadId ?? '')
      let binding = turnId ? pipelineTurns.get(turnId) : null
      if (!binding && threadId) {
        const byThread = pipelineThreads.get(threadId)
        if (byThread && (byThread.turnId === '' || turnId === '' || byThread.turnId === turnId)) binding = byThread
      }
      if (!binding || (binding.turnId && turnId && binding.turnId !== turnId)) return
      const step = db.prepare('SELECT id, run_id, status FROM doc_matrix_steps WHERE id=?').get(binding.stepId)
      if (!step || step.status !== 'running') return
      const active = activeRuns.get(step.run_id)
      if (!active || active.controller.signal.aborted) return
      const details = payload.details ?? ev.details ?? {}
      const stopReason = typeof details.stopReason === 'string' ? details.stopReason : ''
      const rawStopReason = typeof details.rawStopReason === 'string' ? details.rawStopReason : ''
      const retries = Number(details.transportRetries)
      const transportRetries = Number.isFinite(retries) && retries > 0 ? Math.trunc(retries) : 0
      stepStopInfo.set(step.id, { stopReason, rawStopReason, transportRetries })
      db.prepare("UPDATE doc_matrix_steps SET stop_reason=?, raw_stop_reason=?, transport_retries=? WHERE id=? AND status='running'").run(stopReason, rawStopReason, transportRetries, step.id)
      db.prepare("UPDATE doc_matrix_attempts SET raw_stop_reason=?, transport_retries=? WHERE step_id=? AND status='running'").run(rawStopReason, transportRetries, step.id)
    } catch { /* ignore late events after DB close */ }
  })
}

function mergeStepStopInfo(db, stepStopInfo, stepId, outcome, patchAttempt) {
  const live = stepStopInfo.get(stepId) ?? {}
  const persisted = db.prepare('SELECT stop_reason, raw_stop_reason, transport_retries FROM doc_matrix_steps WHERE id=?').get(stepId) ?? {}
  const stopReason = String(outcome.stopReason ?? live.stopReason ?? persisted.stop_reason ?? '')
  const rawStopReason = String(outcome.rawStopReason ?? live.rawStopReason ?? persisted.raw_stop_reason ?? '')
  const retries = Number(outcome.transportRetries)
  const transportRetries = Number.isFinite(retries) && retries > 0 ? Math.trunc(retries) : (Number(live.transportRetries ?? persisted.transport_retries ?? 0) || 0)
  if (stopReason || rawStopReason || transportRetries) {
    db.prepare('UPDATE doc_matrix_steps SET stop_reason=?, raw_stop_reason=?, transport_retries=? WHERE id=?').run(stopReason, rawStopReason, transportRetries, stepId)
    stepStopInfo.set(stepId, { stopReason, rawStopReason, transportRetries })
    patchAttempt({ stop_reason: stopReason, raw_stop_reason: rawStopReason, transport_retries: transportRetries })
  }
  return { stopReason, rawStopReason, transportRetries }
}

function evaluateStepOutcome({ ctx, stepRow, chunk, meta, spec, currentAttempt, attemptTransport, outcome, stopInfo, patchAttempt, state }) {
  const { db, stepStopInfo } = ctx
  const { stopReason, rawStopReason, transportRetries } = stopInfo
  const stopClass = classifyRawStop(rawStopReason || stopReason)
  if (stopClass?.kind === 'truncated') {
    state.truncated = true; state.lastErrorCode = 'output_truncated'
    patchAttempt({ status: 'truncated', error_code: 'output_truncated', raw_stop_reason: rawStopReason || stopReason, transport_retries: transportRetries, usage_json: JSON.stringify(outcome.usage ?? {}), ended_at: nowIso() })
    return { action: 'next_model' }
  }
  if (stopClass?.kind === 'refused') {
    state.lastErrorCode = 'model_refused'
    patchAttempt({ status: 'model_refused', error_code: 'model_refused', raw_stop_reason: rawStopReason || stopReason, transport_retries: transportRetries, usage_json: JSON.stringify(outcome.usage ?? {}), ended_at: nowIso() })
    return { action: 'retry_invalid' }
  }
  if (stopClass?.kind === 'unknown') {
    state.lastErrorCode = 'unknown_stop_reason'
    patchAttempt({ status: 'unknown_stop_reason', error_code: 'unknown_stop_reason', raw_stop_reason: rawStopReason || stopReason, transport_retries: transportRetries, usage_json: JSON.stringify(outcome.usage ?? {}), ended_at: nowIso() })
    return { action: 'fail', code: 'unknown_stop_reason', payload: { validation: 'failed', error_code: 'unknown_stop_reason', rawStopReason: rawStopReason || stopReason, ...(stopReason ? { stopReason } : {}), structuredOutput: state.lastStructuredOutput } }
  }
  state.lastStructuredOutput = outcome.structuredOutput
  const validation = validateExtractionOutput({
    extractedItemType: state.extractedItemType, text: outcome.text, identifiers: state.identifiers,
    concepts: state.extractedItemType === 'concept' ? state.specs : [], aspects: state.extractedItemType === 'aspect' ? state.specs : [],
    addJustifications: state.addJustifications, addReferences: state.effectiveReferences, referencesApply: state.effectiveReferences,
    referenceDepth: state.referenceDepth, paragraphCount: chunk?.paragraphsChunk?.length ?? 0,
    sentenceCounts: chunk?.sentenceCounts ?? [], strictStructuredOutput: state.config.strictStructuredOutput !== false,
  })
  if (!validation.ok) {
    const code = validation.code || 'invalid_output'
    patchAttempt({ status: 'invalid', error_code: code, usage_json: JSON.stringify(outcome.usage ?? {}), ended_at: nowIso() })
    state.lastErrorCode = code; state.lastValidation = validation
    return { action: 'retry_invalid' }
  }
  const mapped = mapRefsToLocalIds({
    extractedItemType: state.extractedItemType, items: validation.items, specs: state.specs,
    sourceId: stepRow.source_id, sourceRevision: stepRow.source_revision,
    chunkParagraphs: chunk?.paragraphsChunk ?? [], chunkImages: chunk?.imagesChunk ?? [],
    referenceDepth: state.referenceDepth, addJustifications: state.addJustifications, referencesApply: state.effectiveReferences,
    aspectId: meta.aspectId ?? null, stage: meta.stage ?? '',
  })
  const resultJson = {
    items: mapped, validation: 'json_validate', structuredOutput: outcome.structuredOutput,
    strict: outcome.structuredOutput?.transport === 'native_schema', transport: attemptTransport,
    model_id: spec.modelId, usage: outcome.usage, attempt_no: currentAttempt,
    source_id: stepRow.source_id, source_revision: stepRow.source_revision,
    ...(stopReason ? { stopReason } : {}), ...(rawStopReason ? { rawStopReason } : {}), ...(transportRetries ? { transportRetries } : {}),
  }
  db.prepare('UPDATE doc_matrix_attempts SET status=?, transport=?, usage_json=?, error_code=?, ended_at=? WHERE step_id=? AND attempt_no=?')
    .run('completed', attemptTransport, JSON.stringify(outcome.usage ?? {}), '', nowIso(), stepRow.id, currentAttempt)
  state.env?.turnRegistry?.release?.(stepRow.id)
  stepStopInfo.delete(stepRow.id)
  db.prepare("UPDATE doc_matrix_steps SET status='completed', result_json=?, error_code='' WHERE id=?").run(JSON.stringify(resultJson), stepRow.id)
  return { action: 'done', result: { ok: true, status: 'completed', errorCode: '', results: mapped, validation: 'json_validate', structuredOutput: outcome.structuredOutput } }
}

async function runStepModelLoop(ctx, { stepRow, chunk, meta, spec, lane, attemptTransport, prompt, messages, responseSchema, state }) {
  const { db, stepStopInfo, callTextJson, callRealTurn } = ctx
  let failedUsed = 0, invalidUsed = 0
  while (true) {
    if (state.signal?.aborted) return { action: 'cancelled' }
    state.attemptNo += 1
    const cur = state.attemptNo
    db.prepare(`INSERT INTO doc_matrix_attempts(step_id,attempt_no,model_id,kind,thread_id,turn_id,status,transport,usage_json,error_code,started_at,ended_at)
      VALUES(?,?,?,?,'','',?,?,?,'',?,?)`).run(stepRow.id, cur, spec.modelId, spec.kind ?? 'llm', 'running', attemptTransport, '{}', nowIso(), '')
    const patchAttempt = patch => patchRowColumns(db, 'doc_matrix_attempts', 'step_id=? AND attempt_no=?', [stepRow.id, cur], patch, ATTEMPT_PATCH_COLS)
    let outcome
    try {
      outcome = lane === 'real_turn'
        ? await callRealTurn({ step: stepRow, attemptNo: cur, spec, prompt, responseSchema, tools: state.config.tools, toolChoice: spec.toolChoice, parallelToolCalls: spec.parallelToolCalls, signal: state.signal, http: state.env.http, config: state.config, onAttemptPatch: patchAttempt, env: state.env })
        : await callTextJson({ spec, messages, responseSchema, signal: state.signal, timeoutMs: spec.timeoutMs ?? state.config.timeoutMs })
    } catch (error) {
      const classified = classifyThrown(error, state.signal)
      const errRaw = typeof error?.rawStopReason === 'string' ? error.rawStopReason : ''
      const errStop = typeof error?.stopReason === 'string' ? error.stopReason : ''
      const errRetries = Number.isFinite(Number(error?.transportRetries)) && Number(error.transportRetries) > 0 ? Math.trunc(Number(error.transportRetries)) : 0
      if (errRaw) state.lastRawStopReason = errRaw; if (errStop) state.lastStopReason = errStop; if (errRetries) state.lastTransportRetries = errRetries
      patchAttempt({ status: classified.errorCode, error_code: classified.errorCode, ended_at: nowIso(), ...(errStop ? { stop_reason: errStop } : {}), ...(errRaw ? { raw_stop_reason: errRaw } : {}), ...(errRetries ? { transport_retries: errRetries } : {}) })
      state.lastErrorCode = classified.errorCode
      if (classified.kind === 'cancelled') return { action: 'cancelled' }
      if (classified.kind === 'nonretryable') return { action: 'fail', code: classified.errorCode, payload: { validation: 'failed', error_code: classified.errorCode, structuredOutput: state.lastStructuredOutput, ...(state.lastRawStopReason ? { rawStopReason: state.lastRawStopReason } : {}), ...(state.lastStopReason ? { stopReason: state.lastStopReason } : {}) } }
      if (classified.kind === 'truncated') { state.truncated = true; return { action: 'next_model' } }
      if (classified.kind === 'refused') { if (++invalidUsed <= spec.invalidDataRetries) continue; return { action: 'next_model' } }
      if (++failedUsed <= spec.failedRequestRetries) continue
      return { action: 'next_model' }
    }
    const stopInfo = mergeStepStopInfo(db, stepStopInfo, stepRow.id, outcome, patchAttempt)
    state.lastStopReason = stopInfo.stopReason; state.lastRawStopReason = stopInfo.rawStopReason; state.lastTransportRetries = stopInfo.transportRetries
    const verdict = evaluateStepOutcome({ ctx, stepRow, chunk, meta, spec, currentAttempt: cur, attemptTransport, outcome, stopInfo, patchAttempt, state })
    if (verdict.action === 'retry_invalid') { if (++invalidUsed <= spec.invalidDataRetries) continue; return { action: 'next_model' } }
    return verdict
  }
}

export async function executeStepOp(ctx, stepRow, chunk, env) {
  const { db, stepStopInfo } = ctx
  const config = env.config, meta = parseRowJson(stepRow.prompt_json, {}) ?? {}
  const specs = meta.specs ?? [], identifiers = meta.identifiers ?? [], params = chunk?.parameters ?? meta.parameters ?? {}
  const extractedItemType = meta.stage === 'aspects' ? 'aspect' : 'concept'
  const lane = pickLane({ imagesChunk: chunk?.imagesChunk, tools: config.tools })
  const attemptTransport = lane === 'text_json' ? 'json_text' : 'real_turn'
  const effectiveReferences = extractedItemType === 'concept' && (chunk?.referencesApply ?? params.addReferences) === true
  const addJustifications = params.addJustifications === true
  const referenceDepth = params.referenceDepth === 'sentences' ? 'sentences' : 'paragraphs'
  const prompt = chunk?.prompt ?? '', messages = buildExtractionMessages({ prompt, config })
  const envelope = buildStrictExtractionResponseFormat({ extractedItemType, concepts: extractedItemType === 'concept' ? specs : [], identifiers, addJustifications, addReferences: effectiveReferences, referenceDepth })
  const responseSchema = { name: envelope.json_schema.name, schema: envelope.json_schema.schema, strict: true }
  const state = {
    config, signal: env.signal, env, specs, identifiers, extractedItemType, effectiveReferences, addJustifications, referenceDepth,
    lastErrorCode: 'failed', lastStructuredOutput: null, lastValidation: null, lastStopReason: '', lastRawStopReason: '', lastTransportRetries: 0, truncated: false,
    attemptNo: Number(db.prepare('SELECT COALESCE(MAX(attempt_no),0) AS n FROM doc_matrix_attempts WHERE step_id=?').get(stepRow.id)?.n ?? 0),
  }
  stepStopInfo.delete(stepRow.id)
  db.prepare("UPDATE doc_matrix_steps SET status='running', error_code='', stop_reason='', raw_stop_reason='', transport_retries=0 WHERE id=?").run(stepRow.id)
  const finishStep = (status, errorCode, resultJson, results = []) => {
    env?.turnRegistry?.release?.(stepRow.id); stepStopInfo.delete(stepRow.id)
    db.prepare('UPDATE doc_matrix_steps SET status=?, error_code=?, result_json=? WHERE id=?').run(status, errorCode, JSON.stringify(resultJson ?? null), stepRow.id)
    return { ok: status === 'completed', status, errorCode, results }
  }
  for (const spec of config.modelChain) {
    const res = await runStepModelLoop(ctx, { stepRow, chunk, meta, spec, lane, attemptTransport, prompt, messages, responseSchema, state })
    if (res.action === 'done') return res.result
    if (res.action === 'cancelled') return finishStep('cancelled', 'cancelled', { cancelled: true, reason: 'cancelled' })
    if (res.action === 'fail') return finishStep('failed', res.code, res.payload)
  }
  return finishStep('failed', state.lastErrorCode, {
    validation: state.truncated ? 'truncated' : 'failed', ...(state.truncated ? { truncated: true } : {}),
    error_code: state.lastErrorCode, structuredOutput: state.lastStructuredOutput,
    ...(state.lastStopReason ? { stopReason: state.lastStopReason } : {}), ...(state.lastRawStopReason ? { rawStopReason: state.lastRawStopReason } : {}),
    ...(state.lastTransportRetries ? { transportRetries: state.lastTransportRetries } : {}), ...(state.lastValidation ? { errors: state.lastValidation.errors ?? [] } : {}),
  })
}

export async function executeRunOp(ctx, runId, controller) {
  const { db, modelText, http, turnRegistry, activeRuns } = ctx
  const stepKey = (st, a, d, c) => `${st}|${a ?? ''}|${d ?? 'text'}|${c}`
  try {
    const row = db.prepare('SELECT * FROM doc_matrix_runs WHERE id=?').get(String(runId ?? ''))
    if (!row) return
    const config = parseRowJson(row.config_json, {}) ?? {}, manifest = parseRowJson(row.source_manifest_json, []) ?? []
    db.prepare("UPDATE doc_matrix_runs SET status='running', updated_at=? WHERE id=?").run(nowIso(), runId)
    const env = { modelText, http, turnRegistry }
    for (const rawSource of manifest) {
      if (controller.signal.aborted) break
      const source = normalizeSource(rawSource)
      const rows = db.prepare('SELECT * FROM doc_matrix_steps WHERE run_id=? AND source_id=? AND source_revision=? ORDER BY rowid').all(runId, String(source.sourceId), Number(source.sourceRevision))
      if (!rows.length) continue
      const lookup = new Map(rows.map(r => { const m = parseRowJson(r.prompt_json, {}) ?? {}; return [stepKey(m.stage, m.aspectId, m.dataType, m.chunkNo), { row: r, meta: m }] }))
      const deps = {
        signal: controller.signal,
        async skipBlock({ stage, aspectId, reason, detail }) {
          if (controller.signal.aborted) return
          for (const r of db.prepare("SELECT * FROM doc_matrix_steps WHERE run_id=? AND source_id=? AND source_revision=? AND status='queued'").all(runId, String(source.sourceId), Number(source.sourceRevision))) {
            const m = parseRowJson(r.prompt_json, {}) ?? {}
            if (m.stage === stage && (m.aspectId ?? null) === (aspectId ?? null)) {
              db.prepare("UPDATE doc_matrix_steps SET status='skipped', error_code=?, result_json=? WHERE id=?").run(reason, JSON.stringify({ skipped: true, reason, detail: detail ?? '' }), r.id)
            }
          }
        },
        async runChunk({ stage, aspectId, dataType, chunkNo, chunk }) {
          if (controller.signal.aborted) return { ok: false, status: 'cancelled', skipped: false, errorCode: 'cancelled', results: [] }
          const entry = lookup.get(stepKey(stage, aspectId, dataType, chunkNo))
          if (!entry) throw matrixError('step_plan_mismatch', `步骤计划缺失：${stage}/${aspectId ?? ''}/${dataType}/${chunkNo}`, 500)
          const fresh = db.prepare('SELECT * FROM doc_matrix_steps WHERE id=?').get(entry.row.id)
          if (!fresh) throw matrixError('step_not_found', '矩阵步骤不存在', 404)
          if (fresh.status === 'completed') { const p = parseRowJson(fresh.result_json, {}) ?? {}; return { ok: true, status: 'completed', results: p.items ?? [], fromStore: true, validation: p.validation } }
          if (fresh.status !== 'queued') { const p = parseRowJson(fresh.result_json, {}) ?? {}; return { ok: false, status: fresh.status, skipped: fresh.status === 'skipped', errorCode: fresh.error_code || fresh.status, reason: p.reason ?? fresh.error_code, results: [] } }
          if (!chunk) throw matrixError('step_plan_mismatch', '缺少步骤分片参数', 500)
          return executeStepOp(ctx, fresh, chunk, { ...env, config, signal: controller.signal })
        },
      }
      await extractAll(deps, { source, config })
    }
  } catch (error) {
    try { if (!controller.signal.aborted) db.prepare("UPDATE doc_matrix_steps SET status='failed', error_code=? WHERE run_id=? AND status IN ('queued','running')").run(String(error?.code ?? 'run_failed'), runId) } catch {}
  } finally {
    try {
      if (controller.signal.aborted) db.prepare("UPDATE doc_matrix_steps SET status='cancelled', error_code='cancelled' WHERE run_id=? AND status IN ('queued','running')").run(runId)
      finalizeRunStatus(ctx, runId)
    } catch {}
    activeRuns.delete(runId)
  }
}
