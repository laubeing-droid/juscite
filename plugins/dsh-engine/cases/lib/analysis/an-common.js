import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { reject } from '../../communication.js'
import { businessRequest } from '../../leads.js'
import { sourcePages } from '../../evidence-integrity.js'
import { parseJsonSafe } from '../shared.js'

export const safeJson = parseJsonSafe
export const DEFAULT_GENERATOR_BUDGET = 200000
export const OUTPUT_KINDS = ['timeline', 'keyFacts', 'legalRelationship', 'disputeFocus', 'claimBasis']
export const OUTPUT_SHAPES = {
  timeline: { key: 'events', need: ['date', 'text'] },
  keyFacts: { key: 'facts', need: ['text'] },
  legalRelationship: { key: 'relations', need: ['text'] },
  disputeFocus: { key: 'issues', need: ['text'] },
  claimBasis: { key: 'bases', need: ['text'] },
}
export const ITEM_KINDS = ['source_fact', 'statement', 'court_finding', 'counsel_judgment']
export const ITEM_KIND_LABEL = { source_fact: '来源事实', statement: '当事人陈述', court_finding: '裁判认定', counsel_judgment: '律师判断' }
export const TRAIT_KEYS = ['authenticity', 'legality', 'relevance']
export const TRAIT_LABEL = { authenticity: '真实性', legality: '合法性', relevance: '关联性' }
export const TRAIT_OPINIONS = ['认可', '不认可', '部分认可']
export const TERMINAL_TURN = ['completed', 'failed', 'cancelled', 'interrupted', 'aborted']
export const PRIORITIES = [
  { id: 'p1', label: '核心基础事实', brief: '基础法律关系、合同或权属依据' },
  { id: 'p2', label: '履行与资金凭证', brief: '付款、交付、流水、票据等履行事实' },
  { id: 'p3', label: '沟通与催告记录', brief: '聊天、邮件、通知、催告与解除记录' },
  { id: 'p4', label: '对方抗辩与反证', brief: '对方证据、反证与抗辩回应' },
  { id: 'p5', label: '程序与补强材料', brief: '程序性材料、待解析或需补强材料' },
]
export const MODEL_FAILURE_CODES = new Set([
  'llm_quota_exhausted', 'llm_authentication_failed', 'llm_rate_limited', 'llm_timeout',
  'llm_network_error', 'llm_request_rejected', 'llm_provider_unavailable', 'schema_validation_failed', 'cancelled',
])
const REQUEST_COLUMNS = {
  status: 'status', threadId: 'thread_id', turnId: 'turn_id', progress: 'progress_json',
  base: 'base_json', input: 'input_json', result: 'result_json', usage: 'usage_json',
  errorCode: 'error_code', errorMessage: 'error_message', cancelledAt: 'cancelled_at',
}

export const sha256 = (value) => createHash('sha256').update(value).digest('hex')
export const nowMs = () => Date.now()
export const abortedError = () => Object.assign(new Error('已取消'), { code: 'cancelled' })
export const objSchema = (required, properties) => ({ type: 'object', additionalProperties: false, required, properties })
export const strictSchema = (name, required, properties) => ({ name, strict: true, schema: objSchema(required, properties) })
export const traitDimSchema = () => objSchema(['opinion', 'reason'], { opinion: { type: 'string', enum: TRAIT_OPINIONS }, reason: { type: 'string' } })

export function tx(db, work) {
  const own = !db.isTransaction
  if (own) db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    if (own) db.exec('COMMIT')
    return result
  } catch (error) {
    if (own) db.exec('ROLLBACK')
    throw error
  }
}

export function parseJsonText(text) {
  if (typeof text !== 'string' || !text.trim()) return { error: 'empty_output' }
  let raw = text.trim()
  const fence = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fence) raw = fence[1].trim()
  try { return { value: JSON.parse(raw) } } catch (error) { return { error: 'invalid_json', message: error.message } }
}

export function parseJsonObject(text) {
  const parsed = parseJsonText(text)
  if (parsed.error) return { error: { path: '$', message: parsed.error === 'empty_output' ? '模型未返回内容' : '模型输出不是可解析 JSON' } }
  const data = parsed.value
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: { path: '$', message: '模型输出不是 JSON 对象' } }
  return { data }
}

export function classifyModelFailure(error) {
  if (error && MODEL_FAILURE_CODES.has(error.code)) return error.code
  const msg = [error?.code, error?.message, error?.error?.message, typeof error === 'string' ? error : ''].join(' ')
  const status = Number(error?.status || msg.match(/(?<!\d)[45]\d\d(?!\d)/)?.[0])
  if (error?.code === 'cancelled' || /abort|cancel|interrupt/i.test(error?.name || '') || /cancelled/i.test(msg)) return 'cancelled'
  if (status === 402 || /quota|insufficient.?balance|余额/i.test(msg)) return 'llm_quota_exhausted'
  if (status === 401 || status === 403 || /unauth|forbidden|api.?key|鉴权/i.test(msg)) return 'llm_authentication_failed'
  if (status === 429 || /rate.?limit/i.test(msg)) return 'llm_rate_limited'
  if (status === 408 || status === 504 || /timeout|timed out/i.test(msg)) return 'llm_timeout'
  if (/network|ENOTFOUND|ECONN|fetch failed/i.test(msg) || error instanceof TypeError) return 'llm_network_error'
  if (/schema_validation_failed|invalid_json|empty_output/i.test(msg)) return 'schema_validation_failed'
  if (status >= 400 && status < 500) return 'llm_request_rejected'
  return 'llm_provider_unavailable'
}

export function createEngineEnv(ctx, { comms, evidenceStore, evPaths }) {
  const db = evidenceStore.db
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_ai_requests(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,
      thread_id TEXT NOT NULL DEFAULT '',turn_id TEXT NOT NULL DEFAULT '',
      progress_json TEXT NOT NULL DEFAULT '{}',base_json TEXT NOT NULL DEFAULT '{}',
      input_json TEXT NOT NULL DEFAULT '{}',result_json TEXT NOT NULL DEFAULT '{}',
      usage_json TEXT NOT NULL DEFAULT '{}',error_code TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',client_request_id TEXT NOT NULL DEFAULT '',
      cancelled_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS case_ai_requests_scope ON case_ai_requests(case_id,kind,created_at);
    CREATE TABLE IF NOT EXISTS case_ai_plans(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL,
      revision TEXT NOT NULL DEFAULT '',plan_json TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_cross_exam_state(
      case_id TEXT PRIMARY KEY,data_json TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_purpose_opinions(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,evidence_id TEXT NOT NULL,fid TEXT NOT NULL,
      request_id TEXT NOT NULL,author TEXT NOT NULL DEFAULT '',source_revision TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,adopted INTEGER NOT NULL DEFAULT 0,record_revision INTEGER,
      created_at INTEGER NOT NULL,adopted_at INTEGER);
    CREATE TABLE IF NOT EXISTS case_briefings(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,schema_version INTEGER NOT NULL,
      content_json TEXT NOT NULL,snapshot_json TEXT NOT NULL,created_at INTEGER NOT NULL,
      created_by TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS case_briefing_settings(
      case_id TEXT PRIMARY KEY,auto_brief_enabled INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_briefing_status(
      case_id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'idle',error_code TEXT NOT NULL DEFAULT '',
      detail_json TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_analysis_outputs(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL,version INTEGER NOT NULL,
      payload_json TEXT NOT NULL,material_ids_json TEXT NOT NULL DEFAULT '[]',coverage_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,UNIQUE(case_id,kind,version));`)
  return { ctx, comms, evidenceStore, evPaths, db, access: comms.access, jobs: new Map(), briefingFlights: new Map(), briefingTimers: new Map() }
}

export function masterOf(env, caseId) {
  const master = env.comms.cases.get(caseId)
  if (!master || master.deleted_at) reject('case_missing', '案件不存在', 404)
  return master
}
export function fileOf(env, caseId, fid) {
  const file = env.evidenceStore.get(fid)
  return file && file.caseId === caseId ? file : null
}
export function displayTextOf(env, file) {
  return file ? sourcePages(env.evidenceStore, env.evPaths, file).map((p) => p.text || '').join('\f') : ''
}
export function recordOf(env, caseId, id) {
  const row = env.db.prepare('SELECT * FROM evidence_records WHERE id=? AND case_id=? AND deleted_at IS NULL').get(id, caseId)
  return row ? { ...row, detail: safeJson(row.detail, {}) } : null
}
export function readSnapshot(env, caseId, fid, expectedSha) {
  const file = fileOf(env, caseId, fid)
  if (!file) return { present: false, sha: null, pages: [] }
  return { present: true, sha: file.sha256 ?? null, expectedSha: expectedSha ?? file.sha256 ?? null, pages: sourcePages(env.evidenceStore, env.evPaths, file) }
}

export function requestView(row) {
  return {
    id: row.id, caseId: row.case_id, kind: row.kind, status: row.status,
    threadId: row.thread_id || '', turnId: row.turn_id || '',
    phases: safeJson(row.progress_json, {}), base: safeJson(row.base_json, {}),
    input: safeJson(row.input_json, {}), result: safeJson(row.result_json, {}),
    usage: safeJson(row.usage_json, {}),
    error: row.error_code ? { code: row.error_code, message: row.error_message || '' } : null,
    clientRequestId: row.client_request_id || undefined,
    createdAt: row.created_at, updatedAt: row.updated_at, cancelledAt: row.cancelled_at ?? null,
  }
}
export function readRequestRow(env, caseId, id) {
  const row = env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? AND id=?').get(caseId, id)
  if (!row) reject('request_missing', '未找到本次生成任务', 404)
  return row
}
export function patchRequest(env, id, patch) {
  const keys = Object.keys(patch).filter((key) => Object.hasOwn(REQUEST_COLUMNS, key))
  if (!keys.length) return
  const sets = keys.map((key) => `${REQUEST_COLUMNS[key]}=?`).join(',')
  const values = keys.map((key) => (patch[key] !== null && typeof patch[key] === 'object' ? JSON.stringify(patch[key]) : patch[key]))
  env.db.prepare(`UPDATE case_ai_requests SET ${sets},updated_at=? WHERE id=?`).run(...values, nowMs(), id)
}
export function findRequestByClientId(env, caseId, kind, clientRequestId) {
  if (!clientRequestId) return null
  return env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? AND kind=? AND client_request_id=? ORDER BY created_at DESC LIMIT 1').get(caseId, kind, clientRequestId) || null
}
export function createRequestRow(env, { caseId, kind, status = 'running', input = {}, base = {}, progress = {}, clientRequestId = '' }) {
  const id = randomUUID(), now = nowMs()
  env.db.prepare(`INSERT INTO case_ai_requests(id,case_id,kind,status,progress_json,base_json,input_json,client_request_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, caseId, kind, status, JSON.stringify(progress), JSON.stringify(base), JSON.stringify(input), clientRequestId || '', now, now)
  return readRequestRow(env, caseId, id)
}
export function combineSignal(signal) {
  const controller = new AbortController()
  return { controller, combined: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal }
}
export function trackJob(env, rowId, controller, promise) {
  env.jobs.set(rowId, { controller, promise })
  promise.catch(() => {})
  return promise
}
export function markRequestFailed(env, rowId, code, message, extraPhases = {}) {
  const cancelled = code === 'cancelled'
  const phases = { plan: 'done', generate: cancelled ? 'cancelled' : 'failed', verify: 'skipped', ...extraPhases }
  patchRequest(env, rowId, { status: cancelled ? 'cancelled' : 'failed', errorCode: code, errorMessage: message, progress: { phases }, ...(cancelled ? { cancelledAt: nowMs() } : {}) })
}
export async function handleJobFailure(env, rowId, { aborted, threadId, turnId, error, extraPhases }) {
  const code = aborted || error.code === 'cancelled' ? 'cancelled' : classifyModelFailure(error)
  if (code === 'cancelled') await interruptTurn(env, threadId, turnId)
  markRequestFailed(env, rowId, code, error.message || String(error), extraPhases)
  return code
}

export async function modelTurn(env, { title, displayText, prompt, schema, signal, onThread, onTurn }) {
  const headers = env.access.state().headers
  const thread = await businessRequest('/v1/threads', { title, mode: 'agent' }, headers, signal)
  if (!thread?.id) throw Object.assign(new Error('模型会话未建立'), { code: 'llm_network_error' })
  onThread?.(thread.id)
  signal?.throwIfAborted?.()
  const receipt = await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, {
    prompt, displayText, mode: 'agent', toolPolicy: 'none', clientRequestId: `${title}:${randomUUID()}`,
    ...(schema ? { responseSchema: schema, allowSchemaFallback: true } : {}),
  }, headers, signal)
  const turnId = receipt?.turnId ?? receipt?.id
  if (!turnId) throw Object.assign(new Error('模型回合未建立'), { code: 'llm_network_error' })
  onTurn?.(turnId)
  let turn
  for (let round = 0; round < 12000; round++) {
    signal?.throwIfAborted?.()
    turn = await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns/${encodeURIComponent(turnId)}`, undefined, headers, signal)
    if (TERMINAL_TURN.includes(turn?.status)) break
    await sleep(20, undefined, { signal }).catch(() => { throw abortedError() })
  }
  if (!turn || !TERMINAL_TURN.includes(turn.status)) throw Object.assign(new Error('模型回合未完成'), { code: 'llm_timeout' })
  return { threadId: thread.id, turnId, turn }
}

export function modelTextOf(turn) {
  if (turn?.status !== 'completed') {
    const code = typeof turn?.error === 'string' && /quota|auth|rate|timeout/i.test(turn.error)
      ? turn.error : (['cancelled', 'interrupted', 'aborted'].includes(turn?.status) ? 'cancelled' : 'llm_provider_unavailable')
    return { error: { code: String(code), message: typeof turn?.error === 'object' ? turn.error?.message : String(turn?.error || turn?.status || '') } }
  }
  const text = (turn.items || []).filter((item) => item?.kind === 'assistant_text').map((item) => item.text || '').join('')
    || (typeof turn.text === 'string' ? turn.text : '')
    || (turn.structuredOutput?.value !== undefined ? JSON.stringify(turn.structuredOutput.value) : '')
  return { text }
}

export async function interruptTurn(env, threadId, turnId) {
  if (!threadId || !turnId) return false
  try {
    await businessRequest(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`,
      { discard: false, reason: 'user-stop' }, env.access.state().headers, AbortSignal.timeout(5000))
    return true
  } catch { return false }
}

export async function runAnalysisModelJson(env, { title, displayText, prompt, schema, signal }) {
  const { turn } = await modelTurn(env, { title, displayText, prompt, schema, signal })
  return modelTextOf(turn)
}

export async function runModelAttempts(env, rowId, {
  title, displayText, buildPrompt, schema, signal, validate, onIds,
  retryTurnError = false, onValidateError, returnLastError = false, mapTurnError, formatError,
}) {
  let lastError = null
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (signal.aborted) throw abortedError()
    const { turn } = await modelTurn(env, {
      title: typeof title === 'function' ? title(attempt) : title, displayText,
      prompt: buildPrompt(lastError, attempt), schema, signal,
      onThread: (id) => { onIds?.({ threadId: id }); patchRequest(env, rowId, { threadId: id }) },
      onTurn: (id) => { onIds?.({ turnId: id }); patchRequest(env, rowId, { turnId: id }) },
    })
    const text = modelTextOf(turn)
    if (text.error) {
      if (text.error.code === 'cancelled') throw abortedError()
      if (retryTurnError && attempt === 1) { lastError = { path: '$', message: text.error.message || text.error.code }; continue }
      const mapped = mapTurnError?.(text.error)
      throw Object.assign(new Error(mapped?.message || text.error.message || '模型回合失败'), { code: mapped?.code || text.error.code })
    }
    const checked = validate(text.text)
    if (!checked.error) return checked
    lastError = checked.error
    if (onValidateError?.(checked.error, attempt) === 'stop' || attempt === 2) {
      if (returnLastError) return { lastError }
      const msg = formatError ? formatError(checked.error) : `模型输出校验失败：${checked.error.path} ${checked.error.message}`
      throw Object.assign(new Error(msg), { code: 'schema_validation_failed', path: checked.error.path })
    }
  }
  return { lastError }
}

export function workbenchFingerprint(env, caseId) {
  const files = env.evidenceStore.listByCase(caseId).map((file) => ({
    id: file.id, name: file.name, revision: file.sha256 ?? null, updatedAt: file.updatedAt ?? null,
    textUpdatedAt: env.db.prepare('SELECT updated_at FROM evidence_text WHERE evidence_id=?').get(file.id)?.updated_at ?? 0,
  })).sort((a, b) => a.id.localeCompare(b.id))
  const records = env.db.prepare('SELECT id,fid,revision,updated_at,deleted_at FROM evidence_records WHERE case_id=? ORDER BY id').all(caseId)
  const batches = env.db.prepare('SELECT id,revision,status FROM evidence_batches WHERE case_id=? ORDER BY id').all(caseId)
  return { hash: sha256(JSON.stringify({ files, records, batches })), files, records, batches }
}

export function fingerprintDiff(before, after) {
  const reasons = []
  if (JSON.stringify(before.files) !== JSON.stringify(after.files)) reasons.push('材料或识别正文发生变化')
  if (JSON.stringify(before.records) !== JSON.stringify(after.records)) reasons.push('证据工作台记录发生变化')
  if (JSON.stringify(before.batches) !== JSON.stringify(after.batches)) reasons.push('目录批次发生变化')
  return reasons
}

export function validateTraits(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: { path: '$', message: '模型输出不是 JSON 对象' } }
  const out = {}
  for (const key of TRAIT_KEYS) {
    const dim = data[key]
    if (!dim || typeof dim !== 'object' || Array.isArray(dim)) return { error: { path: key, message: `缺少${TRAIT_LABEL[key]}维度` } }
    if (!TRAIT_OPINIONS.includes(dim.opinion)) return { error: { path: key + '.opinion', message: `${TRAIT_LABEL[key]}意见须为认可/不认可/部分认可` } }
    if (typeof dim.reason !== 'string' || !dim.reason.trim()) return { error: { path: key + '.reason', message: `缺少${TRAIT_LABEL[key]}理由` } }
    out[key] = { opinion: dim.opinion, reason: dim.reason.trim().slice(0, 3000) }
  }
  return { value: out }
}

export function verifyReferences(rawRefs, readMap, { strictQuote = false } = {}) {
  const verified = [], unverified = [], stripped = []
  for (const raw of Array.isArray(rawRefs) ? rawRefs : []) {
    if (!raw || typeof raw !== 'object') { stripped.push({ reason: 'invalid_ref' }); continue }
    const materialId = typeof raw.evidenceId === 'string' ? raw.evidenceId : typeof raw.materialId === 'string' ? raw.materialId : ''
    const page = Number.isSafeInteger(Number(raw.page)) ? Number(raw.page) : 0
    const quote = typeof raw.quote === 'string' ? raw.quote : ''
    const snap = readMap.get(materialId)
    if (!snap || !snap.present) { stripped.push({ materialId, page, reason: 'wrong_material' }); continue }
    if (snap.expectedSha && snap.sha !== snap.expectedSha) { stripped.push({ materialId, page, reason: 'source_revision_changed' }); continue }
    const block = snap.pages.find((row) => row.page === page)
    if (!block || !String(block.text || '').trim()) { stripped.push({ materialId, page, reason: 'unread_block' }); continue }
    const ref = { materialId, page, quote, sourceRevision: snap.sha, blockId: `${materialId}:${page}` }
    if (quote && String(block.text).includes(quote)) verified.push({ ...ref, verified: true, verification: 'verified' })
    else if (strictQuote) stripped.push({ ...ref, reason: 'quote_mismatch' })
    else unverified.push({ ...ref, verified: false, verification: 'unverified' })
  }
  return { verified, unverified, stripped }
}
