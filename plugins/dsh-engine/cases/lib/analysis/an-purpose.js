import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import {
  combineSignal, createRequestRow, displayTextOf, fileOf, findRequestByClientId,
  handleJobFailure, masterOf, nowMs, parseJsonObject, patchRequest, readRequestRow,
  recordOf, requestView, runModelAttempts, safeJson, strictSchema, trackJob,
  traitDimSchema, tx, validateTraits,
} from './an-common.js'

/* ── A0249：AI 证明目的与三性判断（候选；采纳只改 purpose）── */

const purposeSchema = () => {
  const dim = traitDimSchema()
  return strictSchema('purpose_attributes', ['summary', 'purposeSuggestions', 'authenticity', 'legality', 'relevance'], {
    summary: { type: 'string' }, purposeSuggestions: { type: 'array', minItems: 1, items: { type: 'string' } },
    authenticity: dim, legality: dim, relevance: dim,
  })
}

function validatePurposeOutput(text, record) {
  const { data, error } = parseJsonObject(text)
  if (error) return { error: { ...error, code: 'schema_validation_failed' } }
  for (const key of ['fid', 'evidenceId']) {
    const expected = key === 'fid' ? record.fid : record.id
    if (typeof data[key] === 'string' && data[key] && data[key] !== expected) {
      return { error: { path: key, code: 'fabricated_fid', message: `模型捏造 ${key}：${data[key]}（应为 ${expected}）` } }
    }
  }
  if (typeof data.summary !== 'string' || !data.summary.trim()) return { error: { path: 'summary', code: 'schema_validation_failed', message: '缺少摘要 summary' } }
  const suggestions = Array.isArray(data.purposeSuggestions)
    ? data.purposeSuggestions.filter((i) => typeof i === 'string' && i.trim()).map((i) => i.trim().slice(0, 500)) : []
  if (!suggestions.length) return { error: { path: 'purposeSuggestions', code: 'schema_validation_failed', message: '缺少证明目的建议 purposeSuggestions' } }
  const traits = validateTraits(data)
  if (traits.error) return { error: { path: traits.error.path, code: 'schema_validation_failed', message: traits.error.message } }
  return { value: { summary: data.summary.trim().slice(0, 4000), purposeSuggestions: suggestions.slice(0, 8), ...traits.value } }
}

function purposePrompt(env, caseId, { record, file, summary, claim, stance }) {
  const master = masterOf(env, caseId)
  return [
    '按上游参考证据 AI 辅助方法为单份证据生成证明目的建议与三性审查意见（均为候选，不代替律师判断）。',
    '输出严格 JSON：{"summary":"证据摘要","purposeSuggestions":["..."],"authenticity":{"opinion":"认可|不认可|部分认可","reason":"..."},"legality":{...},"relevance":{...}}。',
    '不得输出已核验/已采纳标记；不得编造 FID；缺任一维度都视为失败。',
    `案由：${master.cause || '未知'}；我方主张：${claim || '未知'}；审查立场：${stance || '未知'}`,
    `证据 FID：${record.fid}；证据名称：${record.name}；证据类型：${record.detail?.evidenceType || '未知'}；页码：${record.detail?.pageStart ?? 1}-${record.detail?.pageEnd ?? record.detail?.pageStart ?? 1}`,
    `内容摘要：${summary || '（无原文，仅登记信息）'}`,
    file ? `来源版本：${file.sha256 || ''}` : '来源版本：未知',
  ].join('\n')
}

function findEvidenceRecord(env, caseId, rawId) {
  let record = recordOf(env, caseId, rawId)
  if (!record) {
    const row = env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND fid=? AND deleted_at IS NULL ORDER BY created_at DESC,rowid DESC LIMIT 1').get(caseId, rawId)
    if (row) record = { ...row, detail: safeJson(row.detail, {}) }
  }
  if (!record) reject('evidence_record_missing', '未找到本案证据记录', 404)
  return record
}

async function executePurposeJob(env, caseId, { row, record, file, summary, rawSummary, sourceRevision, sourceRevisionChanged, input, actor, combined }) {
  let threadId = '', turnId = ''
  try {
    const promptSummary = summary + (rawSummary.length > summary.length ? '…（已截断）' : '')
    const { value, lastError } = await runModelAttempts(env, row.id, {
      title: (a) => (a === 1 ? '案件分析 · 证明目的与三性' : '案件分析 · 证明目的结构重试'),
      displayText: '建议证明目的与三性审查', schema: purposeSchema(), signal: combined, returnLastError: true,
      buildPrompt: () => purposePrompt(env, caseId, { record, file, summary: promptSummary, claim: input.claim || '', stance: input.stance || '' }),
      validate: (text) => validatePurposeOutput(text, record),
      onIds: (d) => { if (d.threadId) threadId = d.threadId; if (d.turnId) turnId = d.turnId },
      onValidateError: (err) => (err.code === 'fabricated_fid' ? 'stop' : undefined),
    })
    if (!value) {
      const errorMsg = `${lastError.path}：${lastError.message}`, code = lastError.code || 'schema_validation_failed'
      patchRequest(env, row.id, { status: 'failed', errorCode: code, errorMessage: errorMsg, result: { missing: lastError.path }, progress: { phases: { plan: 'done', generate: 'failed', verify: 'skipped' } } })
      reject(code, errorMsg, 422)
    }
    const author = actor?.principalId || 'local', opinionId = randomUUID()
    const result = {
      evidenceId: record.id, fid: record.fid, sourceRevision, sourceRevisionChanged,
      summary: value.summary, purposeSuggestions: value.purposeSuggestions,
      authenticity: value.authenticity, legality: value.legality, relevance: value.relevance,
      candidate: true, adopted: false, author, recordRevision: record.revision,
      truncated: { summaryChars: summary.length, omittedChars: Math.max(0, rawSummary.length - summary.length) },
      phases: { plan: 'done', generate: 'done', verify: 'done' },
    }
    env.db.prepare('INSERT INTO case_purpose_opinions(id,case_id,evidence_id,fid,request_id,author,source_revision,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(opinionId, caseId, record.id, record.fid, row.id, author, sourceRevision ?? '', JSON.stringify(result), nowMs())
    result.opinionId = opinionId
    patchRequest(env, row.id, { status: 'completed', result, progress: { phases: result.phases } })
    return { request: requestView(readRequestRow(env, caseId, row.id)), opinionId, result }
  } catch (error) {
    if (error.code === 'fabricated_fid' || error.code === 'schema_validation_failed') throw error
    const code = await handleJobFailure(env, row.id, { aborted: combined.aborted, threadId, turnId, error })
    if (code === 'cancelled') reject('cancelled', error.message || '已取消', 409)
    if (code === 'schema_validation_failed') reject(code, error.message || '模型输出校验失败', 422)
    reject(code, error.message || '证明目的建议未完成', 502)
  } finally { env.jobs.delete(row.id) }
}

export async function suggestPurposeAndAttributes(env, caseId, input, actor, signal) {
  masterOf(env, caseId)
  if (input.action === 'list') {
    const rows = env.db.prepare('SELECT * FROM case_purpose_opinions WHERE case_id=? AND (evidence_id=? OR fid=?) ORDER BY created_at DESC,rowid DESC').all(caseId, input.evidenceId, input.evidenceId)
    return { opinions: rows.map((r) => ({ id: r.id, requestId: r.request_id, evidenceId: r.evidence_id, fid: r.fid, author: r.author, sourceRevision: r.source_revision, recordRevision: r.record_revision, adopted: Boolean(r.adopted), createdAt: r.created_at, adoptedAt: r.adopted_at ?? null, result: safeJson(r.payload_json, {}) })) }
  }
  const rawId = typeof input.evidenceId === 'string' ? input.evidenceId : ''
  if (!rawId.trim()) reject('evidence_record_missing', '请指定证据记录编号', 422)
  const record = findEvidenceRecord(env, caseId, rawId)
  const existing = findRequestByClientId(env, caseId, 'purpose_suggestion', input.clientRequestId)
  if (existing) return { request: requestView(existing), duplicate: true }
  const file = fileOf(env, caseId, record.fid)
  const rawSummary = (record.detail?.content || record.detail?.quote || (file ? displayTextOf(env, file) : '') || '').trim()
  const summary = rawSummary.slice(0, 1500)
  const sourceRevision = record.detail?.sourceRevision ?? file?.sha256 ?? null
  const sourceRevisionChanged = Boolean(file && record.detail?.sourceRevision && file.sha256 !== record.detail.sourceRevision)
  const row = createRequestRow(env, {
    caseId, kind: 'purpose_suggestion',
    input: { evidenceId: record.id, pageStart: record.detail?.pageStart ?? 1, pageEnd: record.detail?.pageEnd ?? record.detail?.pageStart ?? 1 },
    base: { fid: record.fid, recordRevision: record.revision, sourceRevision },
    progress: { phases: { plan: 'done', generate: 'running', verify: 'pending' } }, clientRequestId: input.clientRequestId || '',
  })
  const { controller, combined } = combineSignal(signal)
  return trackJob(env, row.id, controller, executePurposeJob(env, caseId, { row, record, file, summary, rawSummary, sourceRevision, sourceRevisionChanged, input, actor, combined }))
}

export function adoptPurposeSuggestion(env, caseId, input) {
  masterOf(env, caseId)
  const request = readRequestRow(env, caseId, input.requestId)
  if (request.kind !== 'purpose_suggestion' || request.status !== 'completed') reject('opinion_unavailable', '该建议尚不可采纳', 409)
  const opinion = env.db.prepare('SELECT * FROM case_purpose_opinions WHERE case_id=? AND request_id=?').get(caseId, request.id)
  if (!opinion) reject('opinion_unavailable', '未找到该条建议记录', 404)
  const suggestions = safeJson(opinion.payload_json, {}).purposeSuggestions || []
  const index = Number.isInteger(input.suggestionIndex) ? input.suggestionIndex : 0
  if (index < 0 || index >= suggestions.length) reject('purpose_index_invalid', '所选举证目的建议不存在', 422)
  const purpose = String(suggestions[index]).trim()
  if (!purpose) reject('purpose_index_invalid', '所选举证目的建议为空', 422)
  const result = tx(env.db, () => {
    const row = env.db.prepare('SELECT * FROM evidence_records WHERE id=? AND case_id=? AND deleted_at IS NULL').get(opinion.evidence_id, caseId)
    if (!row) reject('evidence_record_missing', '未找到本案证据记录', 404)
    if (input.expectedRevision != null && row.revision !== input.expectedRevision) reject('evidence_revision_conflict', '证据记录已更新，请刷新', 409)
    const detail = safeJson(row.detail, {}), prior = { ...detail, caseId: row.case_id, sourceId: detail.sourceId ?? row.fid }
    env.db.prepare('INSERT OR IGNORE INTO evidence_record_versions(id,revision,snapshot) VALUES(?,?,?)').run(row.id, row.revision, JSON.stringify({ ...prior, id: row.id, fid: row.fid, name: row.name, revision: row.revision }))
    const next = { ...detail, purpose }
    if (!env.db.prepare('UPDATE evidence_records SET detail=?,revision=revision+1,updated_at=? WHERE id=? AND case_id=? AND revision=?').run(JSON.stringify(next), nowMs(), row.id, caseId, row.revision).changes) reject('evidence_revision_conflict', '证据记录已更新，请刷新', 409)
    const recordRevision = row.revision + 1
    env.db.prepare('INSERT OR IGNORE INTO evidence_record_versions(id,revision,snapshot) VALUES(?,?,?)').run(row.id, recordRevision, JSON.stringify({ ...prior, id: row.id, fid: row.fid, name: row.name, revision: recordRevision, detail: next }))
    env.db.prepare('UPDATE case_purpose_opinions SET adopted=1,record_revision=?,adopted_at=? WHERE id=?').run(recordRevision, nowMs(), opinion.id)
    return { evidenceId: row.id, recordRevision, adoptedPurpose: purpose, record: { id: row.id, fid: row.fid, revision: recordRevision, detail: next }, unchanged: { ocr: true, content: detail.content ?? '', quote: detail.quote ?? '', sourceId: detail.sourceId ?? row.fid } }
  })
  return { ...result, requestId: request.id, opinionId: opinion.id, author: opinion.author }
}
