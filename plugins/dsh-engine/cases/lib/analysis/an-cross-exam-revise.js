import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import {
  TRAIT_KEYS, abortedError, combineSignal, createRequestRow, markRequestFailed,
  masterOf, patchRequest, validateTraits,
} from './an-common.js'
import {
  callCrossExamModel, crossExamUnitView, loadCrossExamState, saveCrossExamState,
  validateRefsForSingleUnit, validateRefsForUnits,
} from './an-cross-exam.js'

/* ── A0242：质证意见对话局部动作（合并/重写/补充/删除/排序）── */

function parseReviseIntent(input) {
  const instruction = typeof input.instruction === 'string' ? input.instruction.trim() : ''
  let action = typeof input.action === 'string' ? input.action : ''
  if (!action) {
    if (/合并|merge/i.test(instruction)) action = 'merge'
    else if (/重写|改写|rewrite/i.test(instruction)) action = 'rewrite'
    else if (/删除|移除|删件|delete/i.test(instruction)) action = 'delete'
    else if (/排序|顺序|reorder/i.test(instruction)) action = 'reorder'
    else if (/补|补充|添加|三维|三性|关联性|真实性|合法性/.test(instruction)) action = 'supplement'
  }
  const dimensions = []
  if (/三性/.test(instruction) || input.dimensions?.includes?.('all')) dimensions.push(...TRAIT_KEYS)
  for (const [key, pattern] of [['authenticity', /真实性/], ['legality', /合法性/], ['relevance', /关联性/]]) {
    if (pattern.test(instruction) && !dimensions.includes(key)) dimensions.push(key)
  }
  for (const key of Array.isArray(input.dimensions) ? input.dimensions : []) {
    if (TRAIT_KEYS.includes(key) && !dimensions.includes(key)) dimensions.push(key)
  }
  const numbers = []
  const merge = instruction.match(/合并\s*(\d+)\s*[\/／、,，和]\s*(\d+)/)
  if (merge) numbers.push(Number(merge[1]), Number(merge[2]))
  if (Array.isArray(input.numbers)) for (const n of input.numbers) if (Number.isSafeInteger(n)) numbers.push(n)
  return { action, instruction, dimensions: [...new Set(dimensions)], numbers: [...new Set(numbers)] }
}

function resolveTargets(state, numbers, unitIds) {
  const ordered = state.units.slice().sort((a, b) => a.sort - b.sort)
  const targets = []
  for (const id of Array.isArray(unitIds) ? unitIds : []) {
    const unit = ordered.find((item) => item.unitId === id)
    if (!unit) reject('unit_missing', '未找到质证单元，请刷新方案', 404)
    targets.push(unit)
  }
  for (const number of numbers) {
    const unit = ordered[number - 1]
    if (!unit) reject('unit_missing', '所选序号不在当前质证方案内', 404)
    if (!targets.some((item) => item.unitId === unit.unitId)) targets.push(unit)
  }
  return targets
}

function checkTargetRevisions(targets, input) {
  const expected = input.unitRevisions && typeof input.unitRevisions === 'object' ? input.unitRevisions : {}
  for (const unit of targets) {
    const want = expected[unit.unitId] ?? (targets.length === 1 ? input.unitRevision : undefined)
    if (want != null && unit.revision !== want) reject('unit_revision_conflict', '质证单元已更新，请刷新后重试', 409)
  }
}

function handleReorder(env, caseId, state, targets, intent, input) {
  checkTargetRevisions(targets, input)
  const ordered = state.units.slice().sort((a, b) => a.sort - b.sort)
  const requested = Array.isArray(input.order) ? input.order : (Array.isArray(input.unitIds) ? input.unitIds : [])
  if (!requested.length || requested.length !== ordered.length || new Set(requested).size !== ordered.length || ordered.some((u) => !requested.includes(u.unitId))) {
    reject('reorder_invalid', '请提交当前全部质证单元的稳定 ID 顺序', 422)
  }
  const preview = { action: 'reorder', targetIds: requested, basedOn: ordered.map((u) => ({ unitId: u.unitId, revision: u.revision })), instruction: intent.instruction }
  if (input.confirm !== true) return { preview, applied: false, stateRevision: state.revision }
  const units = requested.map((id, index) => ({ ...ordered.find((u) => u.unitId === id), sort: index + 1 }))
  const next = saveCrossExamState(env, caseId, { ...state, units }, state.revision)
  return { preview, applied: true, stateRevision: next.revision, units: next.units.slice().sort((a, b) => a.sort - b.sort).map((u, i) => crossExamUnitView(env, caseId, u, i + 1)) }
}

async function runReviseModel(env, caseId, { targets, intent, row, combined }) {
  const mode = intent.action === 'supplement' ? 'supplement' : intent.action === 'merge' ? 'merge' : 'rewrite'
  let lastError = null
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (combined.aborted) throw abortedError()
    const result = await callCrossExamModel(env, {
      caseId, units: targets.map((u, idx) => (idx === 0 ? u : { ...u })),
      mode, instruction: intent.instruction, controller: { signal: combined }, row,
      repair: lastError ? `${lastError.path}：${lastError.message}` : '',
    })
    if (!result.error) return result
    if (result.code === 'cancelled') {
      markRequestFailed(env, row.id, 'cancelled', '已取消')
      throw abortedError()
    }
    if (['schema_validation_failed', 'invalid_json'].includes(result.code) && attempt === 1) { lastError = result.error; continue }
    markRequestFailed(env, row.id, result.code || 'schema_validation_failed', `${result.error.path} ${result.error.message}`)
    reject(result.code || 'schema_validation_failed', `模型输出校验失败：${result.error.path} ${result.error.message}`, 422)
  }
  return null
}

function buildMergeUpdate(env, caseId, fresh, targets, outcome, rowId) {
  const sorted = targets.slice().sort((a, b) => a.sort - b.sort)
  const readRefs = validateRefsForUnits(env, caseId, sorted, outcome.value.references)
  const references = [...readRefs.verified, ...readRefs.unverified]
  const merged = {
    unitId: `cxm:${randomUUID()}`, revision: 1, sort: sorted[0].sort,
    evidenceId: sorted[0].evidenceId, recordRevision: null, fid: sorted[0].fid,
    name: sorted.map((u) => u.name).join('；'), purpose: sorted.map((u) => u.purpose).filter(Boolean).join('；'),
    page: sorted[0].page, pageEnd: sorted[0].pageEnd, sourceRevision: sorted[0].sourceRevision,
    sourceUnitIds: sorted.map((u) => u.unitId),
    entries: sorted.map((u) => ({ unitId: u.unitId, evidenceId: u.evidenceId, recordRevision: u.recordRevision, fid: u.fid, name: u.name, purpose: u.purpose, page: u.page, sourceRevision: u.sourceRevision })),
    opinion: {
      ...outcome.traits,
      opinionText: typeof outcome.value.opinionText === 'string' ? outcome.value.opinionText.trim() : '',
      purposeSuggestion: typeof outcome.value.purposeSuggestion === 'string' ? outcome.value.purposeSuggestion.trim() : '',
      references,
    },
    references, verification: 'pending', mergedFrom: sorted.map((u) => u.unitId), mergeRequestId: rowId, strippedRefs: readRefs.stripped,
  }
  const ids = new Set(sorted.map((u) => u.unitId))
  const nextUnits = [...fresh.units.filter((u) => !ids.has(u.unitId)), merged].sort((a, b) => a.sort - b.sort).map((u, i) => ({ ...u, sort: i + 1 }))
  return {
    nextUnits,
    response: { unitId: merged.unitId, unitRevision: merged.revision, opinion: merged.opinion, references, stripped: readRefs.stripped, verification: 'pending', keptAsCandidate: false, applied: true, action: 'merge' },
  }
}

function buildRewriteUpdate(env, caseId, fresh, targetId, outcome, rowId) {
  const unit = fresh.units.find((item) => item.unitId === targetId)
  const readRefs = validateRefsForSingleUnit(env, caseId, unit, outcome.value.references)
  const references = [...readRefs.verified, ...readRefs.unverified]
  const opinion = {
    ...outcome.traits,
    opinionText: typeof outcome.value.opinionText === 'string' ? outcome.value.opinionText.trim() : '',
    purposeSuggestion: typeof outcome.value.purposeSuggestion === 'string' ? outcome.value.purposeSuggestion.trim() : '',
    references,
  }
  const updated = { ...unit, opinion, references, verification: 'pending', revision: unit.revision + 1, lastAction: 'rewrite', lastRequestId: rowId }
  return {
    nextUnits: fresh.units.map((item) => (item.unitId === unit.unitId ? updated : item)),
    response: { unitId: unit.unitId, unitRevision: updated.revision, opinion, references, stripped: readRefs.stripped, verification: 'pending', keptAsCandidate: false, applied: true, action: 'rewrite' },
  }
}

function buildSupplementUpdate(env, caseId, fresh, targetId, intent, outcome, rowId) {
  const unit = fresh.units.find((item) => item.unitId === targetId)
  const dimensions = intent.dimensions.length ? intent.dimensions : TRAIT_KEYS.filter((key) => !unit.opinion || !unit.opinion[key])
  if (!dimensions.length) reject('no_dimension_to_supplement', '所选单元三性维度已齐全，请指明要补充的维度', 422)
  const readRefs = validateRefsForSingleUnit(env, caseId, unit, outcome.value.references)
  const oldRefs = Array.isArray(unit.opinion?.references) ? unit.opinion.references : (Array.isArray(unit.references) ? unit.references : [])
  const seen = new Set(oldRefs.map((ref) => `${ref.materialId}|${ref.page}|${ref.quote}`))
  const newRefs = []
  for (const ref of readRefs.verified) {
    const key = `${ref.materialId}|${ref.page}|${ref.quote}`
    if (!seen.has(key)) { seen.add(key); newRefs.push(ref) }
  }
  const references = [...oldRefs, ...newRefs]
  const opinion = { ...(unit.opinion || {}) }
  for (const key of dimensions) opinion[key] = outcome.traits[key]
  if (typeof outcome.value.opinionText === 'string' && outcome.value.opinionText.trim()) opinion.opinionText = outcome.value.opinionText.trim()
  opinion.references = references
  const updated = { ...unit, opinion, references, revision: unit.revision + 1, lastAction: 'supplement', lastRequestId: rowId }
  return {
    nextUnits: fresh.units.map((item) => (item.unitId === unit.unitId ? updated : item)),
    response: {
      unitId: unit.unitId, unitRevision: updated.revision, opinion, references,
      stripped: [...readRefs.stripped, ...readRefs.unverified.map((ref) => ({ ...ref, reason: 'quote_mismatch', usable: false }))],
      appendedRefs: newRefs.length, verification: unit.verification, keptAsCandidate: false, applied: true, action: 'supplement', dimensions,
    },
  }
}

export async function reviseCrossExam(env, caseId, input, actor, signal) {
  masterOf(env, caseId)
  const state = loadCrossExamState(env, caseId)
  const intent = parseReviseIntent(input)
  const unitIds = Array.isArray(input.unitIds) ? input.unitIds : Array.isArray(input.ids) ? input.ids : input.unitId ? [input.unitId] : []
  const targets = resolveTargets(state, intent.numbers, unitIds)
  if (intent.action === 'reorder') return handleReorder(env, caseId, state, targets, intent, input)
  if (!['merge', 'rewrite', 'supplement', 'delete'].includes(intent.action)) reject('revise_action_invalid', '不支持的质证修订动作', 422)
  if (intent.action !== 'delete' && !targets.length) reject('unit_missing', '未找到要修订的质证单元', 404)
  if (intent.action === 'merge' && targets.length < 2) reject('merge_needs_two', '合并至少需要两个质证单元', 422)
  if (['rewrite', 'supplement', 'delete'].includes(intent.action) && targets.length !== 1) reject('single_unit_required', '该动作一次只可针对一个质证单元', 422)
  checkTargetRevisions(targets, input)
  const preview = {
    action: intent.action, targetIds: targets.map((u) => u.unitId), dimensions: intent.dimensions,
    instruction: intent.instruction, basedOn: targets.map((u) => ({ unitId: u.unitId, revision: u.revision })), switch: intent.action,
  }
  if (input.confirm !== true) return { preview, applied: false, stateRevision: state.revision }
  if (intent.action === 'delete') {
    const ids = new Set(targets.map((u) => u.unitId))
    const units = state.units.filter((u) => !ids.has(u.unitId)).sort((a, b) => a.sort - b.sort).map((u, i) => ({ ...u, sort: i + 1 }))
    const next = saveCrossExamState(env, caseId, { ...state, units, nextSort: units.length + 1 }, state.revision)
    return { preview, applied: true, stateRevision: next.revision, removedId: targets[0].unitId }
  }
  const { combined } = combineSignal(signal)
  const row = createRequestRow(env, {
    caseId, kind: 'cross_exam_revise', input: { ...input, action: intent.action },
    base: { stateRevision: state.revision, targetIds: targets.map((u) => u.unitId), revisions: targets.map((u) => u.revision) },
    progress: { phases: { plan: 'done', generate: 'running', verify: 'pending' } },
  })
  const outcome = await runReviseModel(env, caseId, { targets, intent, row, combined })
  const fresh = loadCrossExamState(env, caseId)
  if (fresh.revision !== state.revision) reject('cross_exam_conflict', '质证方案已在生成期间被修改，请重新预览后再确认', 409)
  for (const unit of targets) {
    const live = fresh.units.find((item) => item.unitId === unit.unitId)
    if (!live || live.revision !== unit.revision) reject('unit_revision_conflict', '质证单元已更新，请重新预览', 409)
  }
  const opinions = validateTraits(outcome.value)
  if (opinions.error) reject('schema_validation_failed', `模型输出校验失败：${opinions.error.path} ${opinions.error.message}`, 422)
  const { nextUnits, response } = intent.action === 'merge'
    ? buildMergeUpdate(env, caseId, fresh, targets, outcome, row.id)
    : intent.action === 'rewrite'
      ? buildRewriteUpdate(env, caseId, fresh, targets[0].unitId, outcome, row.id)
      : buildSupplementUpdate(env, caseId, fresh, targets[0].unitId, intent, outcome, row.id)
  const next = saveCrossExamState(env, caseId, { ...fresh, units: nextUnits }, fresh.revision)
  patchRequest(env, row.id, { status: 'completed', result: { ...response, preview, stateRevision: next.revision }, progress: { phases: { plan: 'done', generate: 'done', verify: 'done' } } })
  return { preview, applied: true, stateRevision: next.revision, ...response }
}

export function reviseCrossExamOpinion(env, caseId, input, actor, signal) {
  return reviseCrossExam(env, caseId, input, actor, signal)
}
