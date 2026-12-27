import { reject } from '../../communication.js'
import { sourcePages } from '../../evidence-integrity.js'
import {
  abortedError, classifyModelFailure, combineSignal, createRequestRow, fileOf,
  findRequestByClientId, markRequestFailed, masterOf, modelTextOf, modelTurn, nowMs,
  objSchema, parseJsonText, patchRequest, readRequestRow, readSnapshot, recordOf,
  requestView, safeJson, strictSchema, trackJob, traitDimSchema, validateTraits, verifyReferences,
} from './an-common.js'

/* ── A0242：质证意见 Planner→Generator ── */

const splitPurposes = (purpose) => {
  const parts = String(purpose ?? '').split(/[；;\n]+/).map((p) => p.trim()).filter(Boolean)
  return parts.length ? parts : ['']
}

export function saveCrossExamState(env, caseId, state, expectedRevision) {
  const now = nowMs(), next = { ...state, revision: expectedRevision + 1, updatedAt: now }, data = JSON.stringify(next)
  const done = expectedRevision === 0
    ? env.db.prepare('INSERT INTO case_cross_exam_state(case_id,data_json,revision,updated_at) VALUES(?,?,?,?) ON CONFLICT(case_id) DO NOTHING').run(caseId, data, next.revision, now)
    : env.db.prepare('UPDATE case_cross_exam_state SET data_json=?,revision=?,updated_at=? WHERE case_id=? AND revision=?').run(data, next.revision, now, caseId, expectedRevision)
  if (!done.changes) reject('cross_exam_conflict', '质证方案已被并发修改，请刷新', 409)
  return next
}

export function loadCrossExamState(env, caseId) {
  const row = env.db.prepare('SELECT * FROM case_cross_exam_state WHERE case_id=?').get(caseId)
  if (row) return safeJson(row.data_json, { units: [], revision: 0 })
  const units = []
  let sort = 0
  for (const record of env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId)) {
    const detail = safeJson(record.detail, {})
    if (detail.party !== 'opposing') continue
    const page = Number.isSafeInteger(detail.pageStart) ? detail.pageStart : 1
    const pageEnd = Number.isSafeInteger(detail.pageEnd) ? detail.pageEnd : page
    for (const [index, purpose] of splitPurposes(detail.purpose).entries()) {
      units.push({ unitId: `cx:${record.id}:${index}`, revision: 1, sort: ++sort, evidenceId: record.id, recordRevision: record.revision, fid: record.fid, name: record.name, purpose, page, pageEnd, sourceRevision: detail.sourceRevision ?? null, sourceUnitIds: [], entries: [], opinion: null, references: [], verification: 'unverified' })
    }
  }
  return saveCrossExamState(env, caseId, { caseId, revision: 1, nextSort: sort + 1, units, updatedAt: nowMs() }, 0)
}

export function crossExamUnitSource(env, caseId, unit) {
  if (Array.isArray(unit.entries) && unit.entries.length) {
    const changed = unit.entries.some((e) => {
      const rec = recordOf(env, caseId, e.evidenceId), file = fileOf(env, caseId, e.fid)
      return !rec || rec.revision !== e.recordRevision || !file || (e.sourceRevision && file.sha256 !== e.sourceRevision)
    })
    return { sourceChanged: changed, file: fileOf(env, caseId, unit.fid) || fileOf(env, caseId, unit.entries[0].fid), record: null }
  }
  const record = recordOf(env, caseId, unit.evidenceId), file = fileOf(env, caseId, unit.fid)
  return { sourceChanged: !record || record.revision !== unit.recordRevision || !file || (unit.sourceRevision && file.sha256 !== unit.sourceRevision), file, record }
}

export function crossExamUnitView(env, caseId, unit, number) {
  const { sourceChanged } = crossExamUnitSource(env, caseId, unit)
  return {
    number, unitId: unit.unitId, revision: unit.revision, sort: unit.sort, evidenceId: unit.evidenceId,
    fid: unit.fid, name: unit.name, purpose: unit.purpose, page: unit.page, sourceRevision: unit.sourceRevision,
    sourceUnitIds: unit.sourceUnitIds || [], opinion: unit.opinion ?? null, references: unit.references || [],
    verification: unit.verification || 'unverified', sourceChanged: Boolean(sourceChanged),
  }
}

export function startCrossExamPlan(env, caseId) {
  masterOf(env, caseId)
  const state = loadCrossExamState(env, caseId)
  const units = state.units.slice().sort((a, b) => a.sort - b.sort).map((u, i) => crossExamUnitView(env, caseId, u, i + 1))
  return { caseId, revision: state.revision, units, counts: { total: units.length, missingSource: units.filter((u) => u.sourceChanged).length }, rightsNotice: '质证意见为 AI 候选草稿，须律师采纳；不自动改写已定稿意见。' }
}

const crossExamSchema = () => {
  const dim = traitDimSchema()
  return strictSchema('cross_exam_opinion', ['authenticity', 'legality', 'relevance'], {
    authenticity: dim, legality: dim, relevance: dim, opinionText: { type: 'string' }, purposeSuggestion: { type: 'string' },
    references: { type: 'array', items: objSchema(['evidenceId', 'page', 'quote'], { evidenceId: { type: 'string' }, page: { type: 'number' }, quote: { type: 'string' } }) },
  })
}

function crossExamSourceText(env, caseId, units) {
  return units.map((unit) => {
    const file = fileOf(env, caseId, unit.fid)
    if (!file) return `<unit id="${unit.unitId}" purpose="${unit.purpose}">（原件缺失）</unit>`
    const from = Math.max(1, unit.page || 1), to = Math.max(from, unit.pageEnd || from)
    const text = sourcePages(env.evidenceStore, env.evPaths, file).filter((r) => r.page >= from && r.page <= to).map((r) => `[第${r.page}页] ${r.text || ''}`).join('\n')
    return `<unit id="${unit.unitId}" name="${unit.name}" purpose="${unit.purpose}" file="${unit.fid}" revision="${file.sha256 || ''}">\n${text}\n</unit>`
  }).join('\n')
}

function crossExamPrompt({ units, instruction, mode, repair, sourceText }) {
  const opinions = units.map((u) => ({ unitId: u.unitId, evidenceId: u.evidenceId, fid: u.fid, page: u.page, purpose: u.purpose, opinion: u.opinion ?? null, verification: u.verification }))
  return [
    `[[revise:${mode}]]`,
    '你是诉讼律师的质证意见草稿助手。依据材料原文与已有意见输出严格 JSON。',
    '输出 JSON 字段：authenticity/legality/relevance 各 {"opinion":"认可|不认可|部分认可","reason":"理由"}；可选 opinionText、purposeSuggestion、references:[{evidenceId,page,quote}]。',
    '引用必须能在给定原文页块逐字找到；未读到原文时 references 留空，不得编造。',
    `指令：${instruction || ''}`, `已有意见：${JSON.stringify(opinions)}`,
    sourceText ? `已读原文页块：\n${sourceText}` : '', repair ? `上一次输出未通过校验：${repair}。请完整重做。` : '',
  ].filter(Boolean).join('\n')
}

export async function callCrossExamModel(env, { caseId, units, mode, instruction, controller, row, repair }) {
  let threadId = '', turnId = ''
  try {
    const { turn } = await modelTurn(env, {
      title: `案件分析 · 质证意见 · ${mode}`, displayText: '生成质证意见候选',
      prompt: crossExamPrompt({ units, instruction, mode, repair, sourceText: crossExamSourceText(env, caseId, units) }),
      schema: crossExamSchema(), signal: controller.signal,
      onThread: (id) => { threadId = id; patchRequest(env, row.id, { threadId: id }) },
      onTurn: (id) => { turnId = id; patchRequest(env, row.id, { turnId: id }) },
    })
    const text = modelTextOf(turn)
    if (text.error) { if (text.error.code === 'cancelled') throw abortedError(); return { error: { path: '$', message: text.error.message || text.error.code }, code: text.error.code } }
    const parsed = parseJsonText(text.text)
    if (parsed.error) return { error: { path: '$', message: parsed.error === 'empty_output' ? '模型未返回内容' : '模型输出不是可解析 JSON' }, code: 'schema_validation_failed' }
    const traits = validateTraits(parsed.value)
    if (traits.error) return { error: traits.error, code: 'schema_validation_failed' }
    return { value: parsed.value, traits: traits.value, threadId, turnId }
  } catch (error) {
    return { error: { path: '$', message: error.message || String(error) }, code: classifyModelFailure(error), thrown: true }
  }
}

function unitSnapshotFor(env, caseId, unit) {
  const file = fileOf(env, caseId, unit.fid)
  if (unit.sourceRevision && (!file || file.sha256 !== unit.sourceRevision)) return { present: true, sha: file?.sha256 ?? null, expectedSha: unit.sourceRevision, pages: [] }
  return readSnapshot(env, caseId, unit.fid, unit.sourceRevision ?? null)
}

export function validateRefsForUnits(env, caseId, units, rawRefs) {
  const map = new Map()
  for (const unit of units) { if (!map.has(unit.fid)) map.set(unit.fid, unitSnapshotFor(env, caseId, unit)); map.set(unit.evidenceId, map.get(unit.fid)) }
  return verifyReferences(rawRefs, map, { strictQuote: false })
}

export function validateRefsForSingleUnit(env, caseId, unit, rawRefs) {
  const map = new Map(), snap = unitSnapshotFor(env, caseId, unit)
  map.set(unit.fid, snap); map.set(unit.evidenceId, snap)
  for (const e of unit.entries || []) { map.set(e.fid, snap); map.set(e.evidenceId, snap) }
  return verifyReferences(rawRefs, map, { strictQuote: false })
}

function applyCrossExamOutcome(env, caseId, { unit, file, sourceChanged, outcome }) {
  const refs = validateRefsForSingleUnit(env, caseId, { ...unit }, outcome.value.references)
  const verified = [...refs.verified, ...refs.unverified]
  const currentState = loadCrossExamState(env, caseId), current = currentState.units.find((i) => i.unitId === unit.unitId)
  let staleReason = !current ? 'unit_deleted' : current.revision !== unit.revision ? 'unit_revised' : null
  if (!staleReason) {
    const { sourceChanged: nowChanged } = crossExamUnitSource(env, caseId, current)
    if (sourceChanged || nowChanged || (file && current.sourceRevision && file.sha256 !== current.sourceRevision)) staleReason = 'source_changed'
  }
  const opinion = { ...outcome.traits, references: verified, opinionText: typeof outcome.value.opinionText === 'string' ? outcome.value.opinionText.trim() : '', purposeSuggestion: typeof outcome.value.purposeSuggestion === 'string' ? outcome.value.purposeSuggestion.trim() : '' }
  const verification = refs.verified.length ? 'verified' : 'unverified'
  let applied = false
  if (!staleReason) {
    const units = currentState.units.map((u) => (u.unitId === unit.unitId ? { ...current, opinion, references: verified, verification, revision: current.revision + 1 } : u))
    try { saveCrossExamState(env, caseId, { ...currentState, units }, currentState.revision); applied = true }
    catch (error) { if (error.code !== 'cross_exam_conflict') throw error; staleReason = 'conflict' }
  }
  return { unitId: unit.unitId, unitRevision: unit.revision, sourceRevision: unit.sourceRevision, sourceRead: !sourceChanged && !staleReason, opinion, references: verified, stripped: refs.stripped, verification, status: 'candidate', adopted: false, stale: Boolean(staleReason), staleReason: staleReason || null, keptAsCandidate: true, applied, phases: { plan: 'done', generate: 'done', verify: 'done' } }
}

async function executeCrossExamJob(env, caseId, { row, unit, file, sourceChanged, stance, combined }) {
  try {
    const unitSnapshot = { ...unit }
    let lastError = null, outcome = null
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (combined.aborted) throw abortedError()
      const result = await callCrossExamModel(env, { caseId, units: [unitSnapshot], mode: 'generate', instruction: stance || '按三性生成质证意见候选', controller: { signal: combined }, row, repair: lastError ? `${lastError.path}：${lastError.message}` : '' })
      if (result.error) {
        if (result.code === 'cancelled') throw abortedError()
        if (['schema_validation_failed', 'invalid_json'].includes(result.code) && attempt === 1) { lastError = result.error; continue }
        throw Object.assign(new Error(`${result.code === 'schema_validation_failed' ? '模型输出校验失败：' : ''}${result.error.path} ${result.error.message}`), { code: result.code || 'schema_validation_failed' })
      }
      outcome = result; break
    }
    patchRequest(env, row.id, { progress: { phases: { plan: 'done', generate: 'done', verify: 'running' } } })
    const result = applyCrossExamOutcome(env, caseId, { unit, file, sourceChanged, outcome })
    patchRequest(env, row.id, { status: 'completed', result, progress: { phases: result.phases } })
  } catch (error) {
    markRequestFailed(env, row.id, combined.aborted || error.code === 'cancelled' ? 'cancelled' : classifyModelFailure(error), error.message || String(error))
  } finally { env.jobs.delete(row.id) }
}

export function startCrossExamGeneration(env, caseId, input, actor, signal) {
  masterOf(env, caseId)
  const state = loadCrossExamState(env, caseId), unit = state.units.find((i) => i.unitId === input.unitId)
  if (!unit) reject('unit_missing', '未找到质证单元，请刷新方案', 404)
  if (input.expectedUnitRevision != null && unit.revision !== input.expectedUnitRevision) reject('unit_revision_conflict', '质证单元已更新，请刷新', 409)
  const existing = findRequestByClientId(env, caseId, 'cross_exam_opinion', input.clientRequestId)
  if (existing) return { request: requestView(existing) }
  const { sourceChanged, file } = crossExamUnitSource(env, caseId, unit)
  const row = createRequestRow(env, {
    caseId, kind: 'cross_exam_opinion',
    input: { unitId: unit.unitId, expectedUnitRevision: unit.revision, stance: input.stance || '' },
    base: { unitId: unit.unitId, unitRevision: unit.revision, sourceRevision: unit.sourceRevision, sourceChanged, revision: state.revision },
    progress: { phases: { plan: 'done', generate: 'running', verify: 'pending' } }, clientRequestId: input.clientRequestId || '',
  })
  const { controller, combined } = combineSignal(signal)
  trackJob(env, row.id, controller, executeCrossExamJob(env, caseId, { row, unit, file, sourceChanged, stance: input.stance, combined }))
  return { request: requestView(readRequestRow(env, caseId, row.id)) }
}
