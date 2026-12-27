// Matrix decision column profile config, plain/native transports, finalization, and SQLite storage.
import { setTimeout as delay } from 'node:timers/promises'
import { nowIso, parseJson, str } from '../shared/utils.js'
import {
  DEFAULT_DECISION_THRESHOLD, convertConceptAnswers, getRequestQuestion,
} from '../upstream/contextgem/decisions.js'
import { validateConceptValue } from '../upstream/contextgem/concept-values.js'
import { ensureMatrixTables, extractAssistantText, interruptPiTurn, patchRowColumns } from './schema.js'
import { extractJsonObjectFromText } from './presets.js'
import { resolveModelCatalog, validateModelChain } from './models.js'
import { resolveConceptColumn, sanitizeConceptErrors } from './concepts.js'

const DECISION_ATTEMPT_COLS = ['model_id', 'kind', 'thread_id', 'turn_id', 'status', 'transport', 'usage_json', 'result_json', 'error_code', 'ended_at']

export function normalizeDecisionProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return null
  const baseUrl = str(profile.baseUrl ?? profile.base_url)
  const model = str(profile.model ?? profile.modelId ?? profile.model_id)
  if (!baseUrl || !model) return null
  const apiKey = str(profile.apiKey ?? profile.api_key), api = str(profile.api)
  return { baseUrl, model, ...(apiKey ? { apiKey } : {}), ...(api ? { api } : {}) }
}

export function resolveDecisionProfileConfig(env = process.env) {
  const raw = str(env?.JUSCITE_MODEL_PROVIDERS)
  if (!raw) return undefined
  let parsed
  try { parsed = JSON.parse(raw) } catch { return undefined }
  const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.providers) ? parsed.providers : [])
  const section = (parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.decision ?? parsed.decisionProfile : null)
    ?? list.find(e => e && typeof e === 'object' && String(e.kind ?? '').toLowerCase() === 'decision')
  if (!section || typeof section !== 'object') return undefined
  const profile = normalizeDecisionProfile(section)
  if (!profile) return undefined
  if (!profile.apiKey) {
    const envName = str(section.apiKeyEnv)
    const resolved = (envName ? str(env?.[envName]) : '') || str(env?.JUSCITE_API_KEY)
    if (resolved) profile.apiKey = resolved
  }
  return profile.apiKey ? profile : undefined
}

export function decisionPublicError(code, error, extra = {}) {
  const status = extra.status ?? (code === 'decision_unconfigured' ? 422 : (['model_unavailable', 'decision_channel_unavailable'].includes(code) ? 503 : (code === 'cancelled' ? 499 : 400)))
  const { status: _s, ...rest } = extra
  return { ok: false, code, reason_code: code, error: String(error ?? code), status, ...rest }
}

export function resolveDecisionConfigInput(raw = {}, options = {}) {
  const decision = raw?.decision && typeof raw.decision === 'object' && !Array.isArray(raw.decision) ? raw.decision : {}
  const modeRaw = String(decision.mode ?? raw.decisionMode ?? raw.decision_mode ?? options.mode ?? 'plain').trim().toLowerCase()
  const mode = ['plain', 'extract', 'llm', 'default'].includes(modeRaw) ? 'plain' : (['native', 'decision'].includes(modeRaw) ? 'native' : '')
  if (!mode) return { ok: false, ...decisionPublicError('invalid_decision_mode', `decision mode 只允许 plain 或 native（收到 ${modeRaw}）`) }
  const threshold = Number(decision.threshold ?? decision.decisionThreshold ?? decision.decision_threshold ?? options.decisionThreshold ?? options.decision_threshold ?? raw.decisionThreshold ?? raw.decision_threshold ?? DEFAULT_DECISION_THRESHOLD)
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) return { ok: false, ...decisionPublicError('invalid_decision_threshold', 'decision_threshold 必须是 (0, 1] 内的有限数值') }
  const profile = normalizeDecisionProfile(options.decisionProfile) ?? normalizeDecisionProfile(options.profile)
  const nativeConfigured = Boolean(profile) || options.nativeConfigured === true || options.decisionReady === true
  const chainRaw = decision.modelChain ?? decision.model_chain ?? raw.modelChain ?? raw.model_chain ?? options.modelChain
  return { ok: true, mode, threshold, profile, nativeConfigured, chainRaw, decision }
}

export function decisionColumnConfig(columnDef = {}, options = {}) {
  const wrapper = columnDef && typeof columnDef === 'object' ? columnDef : {}
  const rawColumn = wrapper.column ?? wrapper.columnDef ?? wrapper.column_def ?? wrapper
  const resolved = resolveDecisionConfigInput({ ...(rawColumn && typeof rawColumn === 'object' ? rawColumn : {}), ...wrapper }, options)
  if (!resolved.ok) return resolved
  let column
  try { column = resolveConceptColumn(rawColumn) } catch (error) {
    return { ok: false, ...decisionPublicError(error?.code || 'invalid_concept_spec', error?.message ?? String(error), { status: Number(error?.docsStatus) || 400 }) }
  }
  if (['str', 'numeric', 'date', 'json'].includes(column.type)) return { ok: false, ...decisionPublicError('unsupported_concept_type', `概念列类型 ${column.type} 不能由决策模型判定（只支持 bool/labels/rating）`) }
  let validatedChain = null
  if (resolved.chainRaw !== undefined) {
    const checked = validateModelChain(resolved.chainRaw, options.catalog ?? options.modelCatalog ?? resolveModelCatalog(process.env), {
      ...(options.defaults && typeof options.defaults === 'object' ? options.defaults : {}),
      ...(resolved.nativeConfigured ? { decisionReady: true } : {}), ...(resolved.profile ? { decisionProfile: resolved.profile } : {}),
    })
    if (!checked.ok) return { ok: false, ...decisionPublicError(checked.code, checked.error, { status: checked.code === 'decision_not_ready' ? 422 : 400 }) }
    validatedChain = checked.models
  }
  if (resolved.mode === 'native' && !resolved.nativeConfigured) {
    return { ok: false, ...decisionPublicError('decision_unconfigured', 'decision_unconfigured: 未配置 Decision 兼容服务/模型（原生判定不可用；普通抽取与手工填格完全不受影响）') }
  }
  return {
    ok: true, column, mode: resolved.mode, transport: resolved.mode === 'native' ? 'native' : 'plain',
    threshold: resolved.threshold, decisionThreshold: resolved.threshold,
    nativeConfigured: resolved.nativeConfigured, nativeAvailable: resolved.nativeConfigured, modes: ['plain', 'native'],
    ...(resolved.mode === 'native' && resolved.profile ? { model: resolved.profile.model } : {}),
    ...(validatedChain ? { modelChain: validatedChain } : {}),
  }
}

export function decisionNormalizeSource(input = {}) {
  const raw = input.source ?? input.sources?.[0] ?? (typeof input.text === 'string' ? input.text : {})
  const toParas = txt => txt.split(/\r?\n/).filter(l => l.trim() !== '').map((l, idx) => ({ index: idx, rawText: l, text: l, additionalContext: '', sentences: [] }))
  if (typeof raw === 'string') return { text: raw, paragraphs: toParas(raw), sourceId: String(input.sourceId ?? input.source_id ?? ''), sourceRevision: Number(input.sourceRevision ?? input.source_revision ?? 0) || 0 }
  const value = raw && typeof raw === 'object' ? raw : {}
  const paragraphs = Array.isArray(value.paragraphs) ? value.paragraphs : []
  let text = typeof value.text === 'string' ? value.text : (typeof input.text === 'string' ? input.text : '')
  if (!text && paragraphs.length) text = paragraphs.map(p => (typeof p === 'string' ? p : String(p?.rawText ?? p?.raw_text ?? p?.text ?? ''))).join('\n')
  return {
    text, paragraphs: paragraphs.length ? paragraphs : toParas(text),
    sourceId: String(value.sourceId ?? value.source_id ?? input.sourceId ?? input.source_id ?? ''),
    sourceRevision: Number(value.sourceRevision ?? value.source_revision ?? input.sourceRevision ?? input.source_revision ?? 0) || 0,
  }
}

function decisionPlainPromptMessages(text, questions) {
  const requestQuestions = questions.map(q => ({
    ...getRequestQuestion(q),
    options: (q.options ?? []).map(o => ({ value: o.value, label: o.label ?? String(o.value), ...(o.description !== undefined && o.description !== null ? { description: o.description } : {}) })),
    threshold: q.threshold ?? q.decisionThreshold ?? DEFAULT_DECISION_THRESHOLD,
  }))
  return [
    { role: 'system', content: '你是封闭问题判定器：只按给定题型逐题作答，不生成正文。仅返回一个 JSON 对象 {"answers":[...]}，每题一项：predicate 用 {"name","type":"predicate","probability":0..1}；choice 用 {"name","type":"choice","choice":"选项值","probabilities":[{"value","probability"}]}；score 用 {"name","type":"score","probabilities":[{"label","probability"}]}；拒答用 {"name","type":"refusal"}。' },
    { role: 'user', content: JSON.stringify({ input: text, questions: requestQuestions }) },
  ]
}

export async function askDecisionPlain({ options, model, text, questions, signal, timeoutMs, fallbackMode = false }) {
  if (!fallbackMode && typeof options.askDecisionPlain === 'function') return options.askDecisionPlain({ text, questions, model, signal })
  const messages = decisionPlainPromptMessages(text, questions), effTimeout = timeoutMs ?? 600000
  let outcome
  if (typeof options.callTextJson === 'function') outcome = await options.callTextJson({ spec: { modelId: model, timeoutMs: effTimeout }, messages, signal, timeoutMs: effTimeout })
  else if (typeof options.modelText?.complete === 'function') outcome = await options.modelText.complete({ model, messages, signal, timeoutMs: effTimeout })
  else if (typeof options.modelText === 'function') outcome = await options.modelText({ model, messages, signal, timeoutMs: effTimeout })
  else if (typeof options.complete === 'function') outcome = await options.complete({ model, messages, signal, timeoutMs: effTimeout })
  else throw Object.assign(new Error('model_unavailable: 模型通道不可用（普通判定需要 modelText.complete/callTextJson 未接线）'), { code: 'model_unavailable', docsStatus: 503 })
  const rawText = String(outcome?.text ?? outcome?.content ?? ''), parsed = extractJsonObjectFromText(rawText)
  if (!parsed || typeof parsed !== 'object') throw Object.assign(new Error('invalid_decision_response: 普通模型输出不是有效 JSON 对象'), { code: 'invalid_decision_response', rawText })
  const usage = outcome?.usage && typeof outcome.usage === 'object' ? outcome.usage : null
  return { answers: parsed.answers !== undefined ? parsed.answers : parsed, raw: parsed, rawText, usage: usage ?? {}, model: outcome?.model ?? model, transport: 'plain', costKnown: usage?.costUsd !== undefined || usage?.cost !== undefined }
}

function decisionNormalizeNativeEnvelope(response, profile) {
  const value = response && typeof response === 'object' ? response : {}
  const raw = value.raw ?? value.body ?? response ?? null
  const answers = value.answers ?? value.body?.answers ?? raw?.answers ?? null
  const usage = value.usage ?? raw?.usage ?? (raw && typeof raw === 'object' && 'usage' in raw ? raw.usage : null)
  return {
    answers, raw, usage: usage ?? {}, usageKnown: usage !== null && usage !== undefined,
    model: value.model ?? profile.model, transport: 'native', threadId: value.threadId ?? '', turnId: value.turnId ?? '',
    costKnown: value.costKnown ?? (usage?.costUsd !== undefined || usage?.cost?.total !== undefined),
  }
}

async function pollDecisionNativeTurn(http, state, profile, deadline, signal) {
  while (Date.now() < deadline) {
    if (signal?.aborted) { await interruptPiTurn(http, state.threadId, state.turnId, 'user-stop', state); throw Object.assign(new Error('cancelled'), { code: 'cancelled' }) }
    let value
    try { value = await http(`/v1/threads/${encodeURIComponent(state.threadId)}/turns/${encodeURIComponent(state.turnId)}`, undefined, undefined, signal) }
    catch (error) {
      if (signal?.aborted || error?.code === 'aborted' || error?.name === 'AbortError') { await interruptPiTurn(http, state.threadId, state.turnId, 'user-stop', state); throw Object.assign(new Error('cancelled'), { code: 'cancelled' }) }
      throw error
    }
    if (value?.status === 'completed') {
      const rawText = extractAssistantText(value.items)
      let parsed = null
      try { parsed = rawText ? JSON.parse(rawText) : null } catch { parsed = null }
      if (!parsed || typeof parsed !== 'object') throw Object.assign(new Error('invalid_decision_response: 原生判定回合未返回 JSON 答案'), { code: 'invalid_decision_response', rawText })
      return { ...decisionNormalizeNativeEnvelope(parsed, profile), threadId: state.threadId, turnId: state.turnId }
    }
    if (value?.status === 'aborted') throw Object.assign(new Error('cancelled'), { code: 'cancelled' })
    if (value?.status === 'failed') {
      const errorText = String(value?.error ?? '回合失败')
      const code = /decision_unsupported/.test(errorText) ? 'decision_unsupported' : /decision_unconfigured/.test(errorText) ? 'decision_unconfigured' : /decision_channel/.test(errorText) ? 'decision_channel_unavailable' : 'decision_failed'
      throw Object.assign(new Error(errorText), { code, docsStatus: (code === 'decision_unsupported' || code === 'decision_unconfigured') ? 422 : 502 })
    }
    try { await delay(25, undefined, { signal }) } catch {
      if (signal?.aborted) { await interruptPiTurn(http, state.threadId, state.turnId, 'user-stop', state); throw Object.assign(new Error('cancelled'), { code: 'cancelled' }) }
    }
  }
  await interruptPiTurn(http, state.threadId, state.turnId, 'user-stop', state)
  throw Object.assign(new Error('decision_timeout: 原生判定回合轮询超时'), { code: 'decision_timeout', docsStatus: 504 })
}

export async function askDecisionNative({ options, profile, text, questions, signal, timeoutMs, label, clientRequestId, httpFn }) {
  profile = profile ?? { baseUrl: '', model: options.decisionModel ?? 'decision' }
  const wireQuestions = questions.map(q => {
    const kind = q.kind === 'predicate' ? 'predicate' : (q.kind === 'choice' ? 'choice' : 'score')
    const wire = getRequestQuestion({ ...q, kind })
    return {
      name: q.name, type: kind, kind, prompt: String(q.prompt ?? q.instructions ?? ''), instructions: String(q.instructions ?? q.prompt ?? ''),
      options: (q.options ?? []).map(o => ({ value: o.value, label: o.label ?? String(o.value), ...(o.description !== undefined && o.description !== null ? { description: o.description } : {}) })),
      threshold: q.threshold ?? q.decisionThreshold ?? DEFAULT_DECISION_THRESHOLD,
      ...(kind === 'choice' ? { choices: wire.choices } : kind === 'score' ? { levels: wire.levels } : {}),
    }
  })
  const classification = { input: text, questions: wireQuestions }
  if (typeof options.askDecisionNative === 'function') {
    const resp = await options.askDecisionNative({ text, questions: wireQuestions, classification, profile: { baseUrl: profile.baseUrl, model: profile.model, api: profile.api }, signal })
    return decisionNormalizeNativeEnvelope(resp, profile)
  }
  const http = options.http ?? httpFn
  if (typeof http !== 'function') throw Object.assign(new Error('decision_channel_unavailable: 原生分类通道未接线（http 不可用）'), { code: 'decision_channel_unavailable', docsStatus: 503 })
  const state = { threadId: '', turnId: '', interrupted: false }
  let thread, turn
  try { thread = await http('/v1/threads', { title: `决策列判定 · ${label ?? profile.model}`, mode: 'agent' }, undefined, signal) }
  catch (err) { if (signal?.aborted || err?.name === 'AbortError') throw Object.assign(new Error('cancelled'), { code: 'cancelled' }); throw err }
  if (!thread?.id) throw Object.assign(new Error('invalid_turn_response: Pi 会话接口未返回真实 ID'), { code: 'invalid_turn_response' })
  state.threadId = thread.id
  try {
    turn = await http(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, {
      prompt: JSON.stringify(classification), displayText: `决策列判定 · ${label ?? profile.model}`, mode: 'agent',
      toolPolicy: 'none', memoryPolicy: 'none', clientRequestId: clientRequestId ?? `decision:${thread.id}`, classification,
    }, undefined, signal)
  } catch (err) { if (signal?.aborted || err?.name === 'AbortError') throw Object.assign(new Error('cancelled'), { code: 'cancelled' }); throw err }
  if (!turn?.turnId) throw Object.assign(new Error('invalid_turn_response: Pi 回合接口未返回真实 ID'), { code: 'invalid_turn_response' })
  state.turnId = turn.turnId
  return pollDecisionNativeTurn(http, state, profile, Date.now() + (Number(timeoutMs) > 0 ? Number(timeoutMs) : 600000), signal)
}

export function decisionFinalizeConcept({ column, answers, mode, model, threshold, sourceId, sourceRevision, questionNames }) {
  const missing = questionNames.filter(n => !Object.prototype.hasOwnProperty.call(answers, n))
  if (missing.length) return { ok: false, code: 'answer_missing', reason_code: 'answer_missing', error: `缺少答案：${missing.join(', ')}`, question: missing[0], refusedQuestions: missing }
  let converted, probabilities
  try {
    const result = convertConceptAnswers(column, 0, answers, threshold)
    if (result === null) {
      return {
        ok: true, empty: true, value: null, probabilities: null, item: null, items: [],
        cell: { columnId: column.id, columnName: column.name, type: column.type, state: 'completed', columnFingerprint: column.fingerprint, sourceRevision, sourceId, transport: mode, items: [], value: null, answeredNoItem: true },
        results: questionNames.map(n => ({ questionName: n, status: 'answered', answerType: answers[n]?.kind ?? '' })),
      }
    }
    ;[converted, probabilities] = result
  } catch (error) {
    return { ok: false, code: error?.code || 'invalid_decision_response', reason_code: error?.code || 'invalid_decision_response', error: String(error?.message ?? error), question: error?.question ?? '', status: 422 }
  }
  const verdict = validateConceptValue(column, column.type === 'labels' ? { labels: Array.isArray(converted) ? converted : [converted] } : converted)
  if (!verdict.ok) return { ok: false, code: verdict.code || 'invalid_value', reason_code: verdict.code || 'invalid_value', error: verdict.error || '概念值校验失败', ...(verdict.errors ? { errors: sanitizeConceptErrors(verdict.errors) } : {}), status: 422 }
  const native = mode === 'native'
  const item = {
    conceptId: column.id, columnId: column.id, conceptName: column.name, type: column.type, value: verdict.value,
    ...(verdict.rawValue !== undefined ? { rawValue: verdict.rawValue } : {}), ...(verdict.display !== undefined ? { display: verdict.display } : {}),
    ...(verdict.original !== undefined ? { original: verdict.original } : {}), ...(verdict.labels !== undefined ? { labels: verdict.labels } : {}),
    ...(verdict.state !== undefined ? { state: verdict.state } : {}), transport: native ? 'native' : 'plain', probabilityKnown: native,
    probabilities: native ? probabilities : null, ...(native ? { threshold, model } : {}), autoAdmitted: false, status: 'candidate',
  }
  const cell = { columnId: column.id, columnName: column.name, type: column.type, state: 'completed', columnFingerprint: column.fingerprint, sourceRevision, sourceId, transport: item.transport, items: [item], value: verdict.value, ...(native ? { probabilities, threshold, model } : {}) }
  return {
    ok: true, empty: false, value: verdict.value, probabilities: native ? probabilities : null, item, items: [item], cell,
    results: questionNames.map(n => {
      const a = answers[n]
      return {
        questionName: n, status: !a ? 'missing' : (a.refused === true ? 'refused' : 'answered'), answerType: a?.kind ?? '', transport: item.transport,
        ...(native ? { ...(a?.kind === 'predicate' ? { probability: a.probability } : {}), ...(a?.optionProbabilities ? { optionProbabilities: a.optionProbabilities } : {}), ...(a?.chosenOption !== null && a?.chosenOption !== undefined ? { chosenOption: a.chosenOption } : {}) } : {}),
      }
    }),
  }
}

export function decisionStorageBegin(db, ctx) {
  if (!db || typeof db.prepare !== 'function') return null
  ensureMatrixTables(db)
  const runId = `decision-${ctx.reviewId || ctx.columnId || 'column'}`, ts = nowIso()
  db.prepare("INSERT OR IGNORE INTO doc_matrix_runs(id,case_id,workflow_id,workflow_revision,config_json,source_manifest_json,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run(runId, '', 'decision-column', 1, '{}', '[]', 'running', 1, ts, ts)
  const stepId = `decision:${ctx.reviewId}:${ctx.columnId}:${ctx.sourceRevision}:${ctx.mode}`
  db.prepare("INSERT OR IGNORE INTO doc_matrix_steps(id,run_id,source_id,source_revision,group_no,chunk_no,role,column_ids_json,prompt_json,status,result_json,error_code) VALUES(?,?,?,?,0,0,?,?,?,'queued','null','')")
    .run(stepId, runId, String(ctx.sourceId), Number(ctx.sourceRevision), ctx.mode, JSON.stringify([ctx.columnId]), JSON.stringify({ stage: 'decision', reviewId: ctx.reviewId, columnId: ctx.columnId, mode: ctx.mode, columnFingerprint: ctx.fingerprint, threshold: ctx.threshold, model: ctx.model, sourceId: ctx.sourceId, sourceRevision: ctx.sourceRevision }))
  const prev = db.prepare('SELECT * FROM doc_matrix_steps WHERE id=?').get(stepId)
  return { runId, stepId, previousResult: parseJson(prev?.result_json, null), previousStatus: prev?.status ?? '' }
}

export function decisionStorageLoadExisting(db, ctx) {
  if (!db || typeof db.prepare !== 'function') return null
  try {
    ensureMatrixTables(db)
    const row = db.prepare('SELECT result_json FROM doc_matrix_steps WHERE id=?').get(`decision:${ctx.reviewId}:${ctx.columnId}:${ctx.sourceRevision}:${ctx.mode}`)
    const r = parseJson(row?.result_json, null)
    if (!r || typeof r !== 'object' || r.columnFingerprint !== ctx.fingerprint || Number(r.sourceRevision ?? ctx.sourceRevision) !== ctx.sourceRevision || r.mode !== ctx.mode || Number(r.decisionThreshold ?? ctx.threshold) !== ctx.threshold) return null
    return r
  } catch { return null }
}

export function decisionStorageAttemptBegin(db, storage, info) {
  if (!db || !storage) return { attemptNo: 0, stepId: '' }
  const attemptNo = Number(db.prepare('SELECT COALESCE(MAX(attempt_no),0) AS n FROM doc_matrix_attempts WHERE step_id=?').get(storage.stepId)?.n ?? 0) + 1
  const startedAt = nowIso()
  db.prepare("INSERT INTO doc_matrix_attempts(step_id,attempt_no,model_id,kind,thread_id,turn_id,status,transport,usage_json,result_json,error_code,started_at,ended_at) VALUES(?,?,?,?,'','',?,?,?,'','',?,?)")
    .run(storage.stepId, attemptNo, String(info.modelId ?? ''), String(info.kind ?? 'llm'), 'running', String(info.transport ?? ''), '{}', startedAt, '')
  return { attemptNo, stepId: storage.stepId, startedAt }
}

export const decisionStorageAttemptFinish = (db, attempt, patch = {}) =>
  (db && attempt?.stepId && attempt.attemptNo ? patchRowColumns(db, 'doc_matrix_attempts', 'step_id=? AND attempt_no=?', [attempt.stepId, attempt.attemptNo], patch, DECISION_ATTEMPT_COLS) : undefined)

export const decisionStorageFinishStep = (db, storage, patch = {}) =>
  (db && storage?.stepId ? db.prepare('UPDATE doc_matrix_steps SET status=?, error_code=?, result_json=? WHERE id=?').run(String(patch.status ?? 'failed'), String(patch.errorCode ?? ''), JSON.stringify(patch.result ?? null), storage.stepId) : undefined)

export function decisionMaybeWriteCell(db, input, context, item) {
  if (!item) return { written: false, reason: 'no_item' }
  if (!db || typeof db.prepare !== 'function' || input.writeCell === false) return { written: false, reason: 'no_persist_context' }
  const reviewId = String(input.reviewId ?? input.review_id ?? context.reviewId ?? ''), rowId = String(input.rowId ?? input.row_id ?? ''), columnId = String(input.columnId ?? input.column_id ?? context.columnId ?? '')
  if (!reviewId || !rowId || !columnId) return { written: false, reason: 'no_cell_target' }
  try {
    const content = JSON.stringify({
      summary: item.value === null || item.value === undefined ? '' : (typeof item.value === 'string' ? item.value : JSON.stringify(item.value)),
      value: item.value, transport: item.transport,
      ...(item.transport === 'native' ? { probabilities: item.probabilities, threshold: item.threshold, model: item.model } : {}),
    })
    const changed = db.prepare("UPDATE doc_matrix_cells SET status='done', content=?, source_revision=?, stale=0, error_text='', error_code='', updated_at=? WHERE review_id=? AND row_id=? AND column_id=?").run(content, Number(context.sourceRevision) || 0, nowIso(), reviewId, rowId, columnId)
    return { written: Number(changed?.changes ?? 0) > 0 }
  } catch (error) { return { written: false, reason: String(error?.message ?? error) } }
}
