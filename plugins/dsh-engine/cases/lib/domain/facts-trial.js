/**
 * P07-W04（A0797/A1159/A0941/A0942）：庭审攻防分析、反诉登记与争点主档读写。
 * 写同一 case_fact_sheets.payload，不另建表。
 */
import { NamedApiError, invalid, missing, trimStr } from '../shared.js'
import {
  COUNTERATTACK_KINDS, ISSUE_KINDS, ISSUE_LEVELS, ISSUE_STATUSES, TRIAL_MATURITY,
  assertExpectedRevision, loadSheet, now, runImmediate, writeSheet,
} from './facts-store.js'

const stringList = (value, fallback) => (Array.isArray(value) ? value.map((row) => trimStr(row)).filter(Boolean) : fallback ?? [])

/** 程序三项规范化：jurisdiction / subject→parties / duplicate_suit→res_judicata。 */
function normalizeProcedural(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const station = (keys) => {
    for (const key of keys) {
      const value = raw[key]
      if (value === undefined || value === null || value === '') continue
      if (typeof value === 'string') return { verdict: 'unknown', basis: value.slice(0, 400) }
      if (typeof value === 'object')
        return { verdict: trimStr(value.verdict).slice(0, 40) || 'unknown', basis: trimStr(value.basis).slice(0, 400) }
    }
    return { verdict: 'unknown', basis: '' }
  }
  return {
    jurisdiction: station(['jurisdiction']),
    parties: station(['parties', 'subject']),
    res_judicata: station(['res_judicata', 'duplicate_suit']),
  }
}

/** GET /facts/trial/analysis：当前攻防分析快照（无则 null）。 */
export function getTrialAnalysis(db, caseId) {
  const sheet = loadSheet(db, caseId)
  return { caseId, revision: sheet.revision, trialAnalysis: sheet.payload.trial_analysis ?? null }
}

function buildTrialAnalysisRecord(input, analysisId, basisRevision, scope, existing, actor) {
  const confirmed = input.confirm === true ? true : (existing && existing.analysisId === analysisId ? existing.confirmed === true : false)
  return {
    analysisId, basisRevision,
    claims: Array.isArray(input.claims) ? input.claims : [],
    parts: Array.isArray(input.parts) ? input.parts : [],
    claim_bases: Array.isArray(input.claim_bases) ? input.claim_bases : [],
    elements: Array.isArray(input.elements) ? input.elements : [],
    scope: {
      obtained: Array.isArray(scope.obtained) ? scope.obtained.map((row) => String(row).slice(0, 80)) : [],
      not_obtained: Array.isArray(scope.not_obtained) ? scope.not_obtained.map((row) => String(row).slice(0, 80)) : [],
      maturity: scope.maturity,
      note: String(scope.note ?? '').slice(0, 400),
    },
    procedural: normalizeProcedural(input.procedural),
    counterattacks: Array.isArray(input.counterattacks) ? input.counterattacks : [],
    ...(input.case && typeof input.case === 'object' ? { case: input.case } : {}),
    ...(input.emphasis && typeof input.emphasis === 'object' ? { emphasis: input.emphasis } : {}),
    ...(typeof input.scattered === 'boolean' ? { scattered: input.scattered } : {}),
    confirmed,
    ...(input.confirm === true ? { confirmedAt: now(), confirmedBy: actor } : {}),
    ...(input.markExported === true ? { exported: { at: now() } } : {}),
    updatedAt: now(), updatedBy: actor,
  }
}

/** POST /facts/trial/analysis：保存一版攻防分析。 */
export function saveTrialAnalysis(db, registry, caseId, input, actor = 'local operator') {
  const expectedRevision = input.expectedRevision
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw invalid('需要 expectedRevision（底稿版本号）')
  const analysisId = trimStr(input.analysisId)
  if (!analysisId || analysisId.length > 80) throw invalid('需要 analysisId（≤80 字；新版本须换新 ID，不静默覆盖）')
  const basisRevision = input.basisRevision
  if (!Number.isSafeInteger(basisRevision) || basisRevision < 1) throw invalid('需要 basisRevision（分析所据底稿版本号）')
  const scope = input.scope && typeof input.scope === 'object' ? input.scope : null
  if (!scope || !TRIAL_MATURITY.includes(scope.maturity)) throw invalid('scope.maturity 须在 L0–L3 内（材料成熟度只降精确度不降结构）')
  return runImmediate(db, () => {
    const sheet = loadSheet(db, caseId)
    assertExpectedRevision(sheet, expectedRevision)
    if (basisRevision !== sheet.revision)
      throw new NamedApiError('revision_conflict', `basisRevision r${basisRevision} 已过期（底稿当前 r${sheet.revision}）：请刷新底稿后以新版本显式刷新分析。`, 409, {
        conflict: { current: sheet.revision, submitted: basisRevision },
      })
    const payload = sheet.payload
    const existing = payload.trial_analysis && typeof payload.trial_analysis === 'object' ? payload.trial_analysis : null
    if (existing && existing.analysisId === analysisId && existing.exported)
      throw new NamedApiError('trial_analysis_exported', `分析 ${analysisId} 已导出快照：不静默覆盖已导出版本，请换新 analysisId 显式开新版本。`, 409, {
        conflict: { analysisId, exportedAt: existing.exported?.at ?? null },
      })
    const analysis = buildTrialAnalysisRecord(input, analysisId, basisRevision, scope, existing, actor)
    payload.trial_analysis = analysis
    const revision = writeSheet(db, caseId, undefined, payload)
    registry.cases.appendAudit('facts.trial_analysis', caseId, { analysisId, basisRevision, confirmed: analysis.confirmed, revision, actor })
    return { ok: true, caseId, revision, analysisId, confirmed: analysis.confirmed, trialAnalysis: analysis }
  })
}

function validateCounterattackInput(registry, caseId, input) {
  const expectedRevision = input.expectedRevision
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw invalid('需要 expectedRevision（底稿版本号）')
  const counterattack = input.counterattack && typeof input.counterattack === 'object' ? input.counterattack : null
  if (!counterattack) throw invalid('需要 counterattack 对象')
  const kind = trimStr(counterattack.kind)
  if (!COUNTERATTACK_KINDS.includes(kind))
    throw invalid(`攻击性防御类别须在封闭表内（反诉/抵销/违约金酌减/另案主张），实为 ${JSON.stringify(kind)}；表外不得混入抗辩四分法`)
  const requestingParty = trimStr(counterattack.requestingParty ?? counterattack.partyId)
  if (!requestingParty) throw invalid('需要 requestingParty（提出方的真实 partyId）')
  const party = registry.cases.getParty(requestingParty)
  if (!party || party.caseId !== caseId) throw missing(`requestingParty 不是本案真实 partyId：${requestingParty}`)
  const roleLabel = `${party.role ?? ''} ${party.roleLabel ?? ''} ${party.name ?? ''}`
  if (!(String(party.role ?? '').includes('OPPOSING') || /被告/.test(roleLabel)))
    throw invalid(`反诉的提出方须为被告（本案对抗结构中的对方当事人），${requestingParty} 实为 ${JSON.stringify(party.role ?? party.name ?? '')}`)
  const handling = trimStr(counterattack.handling)
  if (!handling) throw invalid('需要 handling（处理路径：本案反诉/另案，及费用与期限）')
  return { expectedRevision, kind, requestingParty, party, handling, note: String(counterattack.note ?? '').slice(0, 400) }
}

/** POST /facts/trial/counterattacks：登记攻击性防御（A1159 反诉同图）。 */
export function registerCounterattack(db, registry, caseId, input, actor = 'local operator') {
  const { expectedRevision, kind, requestingParty, party, handling, note } = validateCounterattackInput(registry, caseId, input)
  return runImmediate(db, () => {
    const sheet = loadSheet(db, caseId)
    assertExpectedRevision(sheet, expectedRevision)
    const payload = sheet.payload
    if (!payload.trial_analysis || typeof payload.trial_analysis !== 'object')
      throw missing('本案尚无攻防分析：先保存 /facts/trial/analysis 再登记反诉')
    const analysis = payload.trial_analysis
    if (!Array.isArray(analysis.counterattacks)) analysis.counterattacks = []
    if (analysis.counterattacks.some((row) => row && row.kind === kind && String(row.requestingParty ?? '') === requestingParty))
      return { ok: true, caseId, revision: sheet.revision, duplicate: true, gap: null }
    const entry = {
      track: '反诉', kind, requestingParty, requestingPartyName: String(party.name ?? ''),
      handling, ...(note ? { note } : {}), registeredBy: actor, at: now(),
    }
    analysis.counterattacks.push(entry)
    const revision = writeSheet(db, caseId, undefined, payload)
    registry.cases.appendAudit('facts.counterattack', caseId, { kind, requestingParty, revision, actor })
    const hasPart = Array.isArray(analysis.parts) && analysis.parts.some(
      (part) => part && part.track === '反诉' && String(part.partyId ?? part.requestingParty ?? '') === requestingParty)
    return {
      ok: true, caseId, revision, counterattack: entry,
      gap: hasPart ? null : {
        code: 'counterattack_part_missing',
        message: `已登记反诉（提出方 ${party.name ?? requestingParty}），但分析 parts[] 中尚无 track=反诉 且提出方为该 partyId 的对抗部分：对抗图还没有反诉行组，请为反诉另起一个对抗部分（否则反诉不上图）。`,
      },
    }
  })
}

function nextIssueId(payload) {
  let max = 0
  for (const issue of payload.issues ?? []) {
    const matched = /^I(\d+)$/.exec(String(issue?.issueId ?? ''))
    if (matched) max = Math.max(max, Number(matched[1]))
  }
  return `I${String(max + 1).padStart(3, '0')}`
}

function validateIssueRefs(registry, payload, caseId, partyClaims, factRefs) {
  const seenParties = new Set()
  for (const claimRow of partyClaims) {
    if (!claimRow || typeof claimRow !== 'object') throw invalid('partyClaims 项必须是对象')
    const partyId = trimStr(claimRow.partyId)
    if (!partyId) throw invalid('partyClaims 项需要 partyId')
    seenParties.add(partyId)
    if (!claimRow.claim || !trimStr(claimRow.claim)) throw invalid(`partyClaims[${partyId}] 需要 claim（该方主张原文）`)
    const party = registry.cases.getParty(partyId)
    if (!party || party.caseId !== caseId) throw missing(`partyClaims 的 partyId 不是本案真实 partyId：${partyId}`)
  }
  for (const fid of factRefs) {
    const fact = payload.facts.find((row) => row.fid === String(fid))
    if (!fact) throw invalid(`factRef 指向不存在的 FID：${fid}（合并不悬空 FID）`)
    if (fact.deleted) throw invalid(`factRef 指向已删除墓碑 ${fid}：请先恢复该事实或改引其替代事实`)
  }
  return seenParties
}

function normalizeIssue(registry, payload, caseId, input, existing) {
  const level = trimStr(input.level ?? existing?.level)
  if (!ISSUE_LEVELS.includes(level)) throw invalid(`level 须在 core/secondary/background 内，实为 ${JSON.stringify(input.level)}`)
  const kind = trimStr(input.kind ?? existing?.kind)
  if (!ISSUE_KINDS.includes(kind)) throw invalid(`kind 须在 fact/legal/mixed 内，实为 ${JSON.stringify(input.kind)}`)
  const title = trimStr(input.title ?? existing?.title)
  if (!title) throw invalid('需要 title（疑问式争点标题）')
  if ([...title].length > 80) throw invalid('title 超 80 字，请精简')
  const partyClaims = Array.isArray(input.partyClaims) ? input.partyClaims : (existing?.partyClaims ?? [])
  const factRefs = Array.isArray(input.factRefs) ? input.factRefs : (existing?.factRefs ?? [])
  const seenParties = validateIssueRefs(registry, payload, caseId, partyClaims, factRefs)
  const isCandidate = input.candidate === true || String(input.source ?? '') === 'model'
  const status = trimStr(isCandidate ? 'pending_review' : (input.status ?? existing?.status ?? 'open'))
  if (!ISSUE_STATUSES.includes(status)) throw invalid(`status 须在 open/pending_review/confirmed 内，实为 ${JSON.stringify(status)}`)
  const singleSided = seenParties.size < 2
  if (status === 'confirmed' && singleSided)
    throw invalid('仅一方材料/主张不得确认为定论（不得把对方未出现主张当无争议）：请保持待核（pending_review），待对方主张或材料补齐后由律师复核')
  if (singleSided && String(input.dispute ?? existing?.dispute ?? '').includes('无争议'))
    throw invalid('仅一方材料不得标无争议：对方主张未出现，只能存疑待核')
  return {
    issueId: existing?.issueId ?? nextIssueId(payload), level, kind, title,
    partyClaims: partyClaims.map((row) => ({ partyId: trimStr(row.partyId), claim: String(row.claim).slice(0, 400), sourceRefs: stringList(row.sourceRefs) })),
    factRefs: [...new Set(factRefs.map((row) => String(row)))],
    evidenceRefs: stringList(input.evidenceRefs, existing?.evidenceRefs),
    specRefs: stringList(input.specRefs, existing?.specRefs), status,
    ...(singleSided ? { review: 'single_sided_material' } : {}),
    ...(input.candidate || input.source === 'model' ? { candidate: { source: String(input.source ?? 'model').slice(0, 40), suggestedAt: now() } } : {}),
    updatedAt: now(), updatedBy: input.updatedBy ?? existing?.updatedBy ?? '',
  }
}

/** GET /facts/trial/issues：争点主档列表。 */
export function listIssues(db, caseId, query = {}) {
  const sheet = loadSheet(db, caseId)
  const revision = sheet.revision
  const raw = Array.isArray(sheet.payload.issues) ? sheet.payload.issues : []
  let issues = raw.map((issue) => ({
    ...issue,
    stale: Number(issue.basisRevision ?? 0) < revision,
    mergedFrom: raw.filter((row) => row.mergedInto === issue.issueId).map((row) => row.issueId),
  }))
  const status = trimStr(query.status)
  if (status) issues = issues.filter((issue) => issue.status === status)
  const level = trimStr(query.level)
  if (level) issues = issues.filter((issue) => issue.level === level)
  if (trimStr(query.stale) === 'true') issues = issues.filter((issue) => issue.stale)
  const counts = { total: issues.length, byLevel: {}, byStatus: {}, stale: 0 }
  for (const issue of issues) {
    counts.byLevel[issue.level] = (counts.byLevel[issue.level] ?? 0) + 1
    counts.byStatus[issue.status] = (counts.byStatus[issue.status] ?? 0) + 1
    if (issue.stale) counts.stale += 1
  }
  return { ok: true, caseId, revision, issues, counts }
}

function mergeIssuesInTx(db, registry, payload, caseId, input, actor) {
  const targetId = trimStr(input.issueId)
  const target = payload.issues.find((row) => row.issueId === targetId)
  if (!target) throw missing(`目标争点不存在：${targetId}`)
  const sourceIds = Array.isArray(input.mergeIssueIds) ? input.mergeIssueIds.map((row) => trimStr(row)) : []
  if (!sourceIds.length) throw invalid('merge 需要 mergeIssueIds（并入方 issueId 数组）')
  const sources = []
  for (const sourceId of sourceIds) {
    if (sourceId === targetId) throw invalid('不能把争点并进它自己')
    const source = payload.issues.find((row) => row.issueId === sourceId)
    if (!source) throw missing(`并入方争点不存在：${sourceId}`)
    if (source.mergedInto) throw invalid(`争点 ${sourceId} 已并入 ${source.mergedInto}，不可重复合并`)
    sources.push(source)
  }
  const byParty = new Map((target.partyClaims ?? []).map((row) => [row.partyId, { ...row, sourceRefs: [...(row.sourceRefs ?? [])] }]))
  for (const source of sources) {
    for (const row of source.partyClaims ?? []) {
      const merged = byParty.get(row.partyId)
      if (!merged) byParty.set(row.partyId, { ...row, sourceRefs: [...(row.sourceRefs ?? [])] })
      else for (const ref of row.sourceRefs ?? []) if (!merged.sourceRefs.includes(ref)) merged.sourceRefs.push(ref)
    }
    for (const key of ['factRefs', 'evidenceRefs', 'specRefs']) target[key] = [...new Set([...(target[key] ?? []), ...(source[key] ?? [])])]
  }
  target.partyClaims = [...byParty.values()]
  if (input.newTitle !== undefined && trimStr(input.newTitle)) target.title = trimStr(input.newTitle).slice(0, 80)
  const singleSided = new Set(target.partyClaims.map((row) => row.partyId)).size < 2
  if (singleSided && target.status === 'confirmed') target.status = 'pending_review'
  if (singleSided) target.review = 'single_sided_material'
  target.updatedAt = now()
  target.updatedBy = actor
  for (const source of sources) { source.mergedInto = targetId; source.mergedAt = now() }
  const revision = writeSheet(db, caseId, undefined, payload)
  target.basisRevision = revision
  registry.cases.appendAudit('facts.issue_merge', caseId, { target: targetId, sources: sourceIds, revision, actor })
  return { ok: true, caseId, revision, issue: target, mergedFrom: sourceIds }
}

function upsertIssueInTx(db, registry, payload, caseId, input, actor) {
  const issueInput = input.issue && typeof input.issue === 'object' ? input.issue : input
  const issueId = trimStr(input.issueId ?? issueInput.issueId)
  const existing = issueId ? payload.issues.find((row) => row.issueId === issueId) : null
  if (issueId && !existing) throw missing(`争点不存在：${issueId}`)
  const issue = normalizeIssue(registry, payload, caseId, { ...issueInput, updatedBy: actor }, existing)
  issue.updatedBy = actor
  if (issue.status === 'confirmed') { issue.confirmedAt = now(); issue.confirmedBy = actor }
  if (existing) Object.assign(existing, issue)
  else payload.issues.push(issue)
  const revision = writeSheet(db, caseId, undefined, payload)
  issue.basisRevision = revision
  if (existing) existing.basisRevision = revision
  registry.cases.appendAudit('facts.issue_save', caseId, { issueId: issue.issueId, status: issue.status, revision, actor })
  return { ok: true, caseId, revision, issue, created: !existing }
}

/** POST /facts/trial/issues：争点主档写入（upsert / merge / 改题）。 */
export function saveIssue(db, registry, caseId, input, actor = 'local operator') {
  const expectedRevision = input.expectedRevision
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw invalid('需要 expectedRevision（底稿版本号）')
  return runImmediate(db, () => {
    const sheet = loadSheet(db, caseId)
    assertExpectedRevision(sheet, expectedRevision)
    const payload = sheet.payload
    if (!Array.isArray(payload.issues)) payload.issues = []
    return input.action === 'merge'
      ? mergeIssuesInTx(db, registry, payload, caseId, input, actor)
      : upsertIssueInTx(db, registry, payload, caseId, input, actor)
  })
}
