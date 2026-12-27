/** 法条核验五步管线纯内核（纯逻辑，零 I/O）。 */
import { normalizeLawName } from '../article-lookup.js'
import { extractLawReferences } from './lawReferenceExtractor.shared.js'
import {
  DEFAULT_VERIFY_THRESHOLDS, TRUNCATION_LIMITATION_NOTE,
  judgeCitation, extractAnchorSentence, stripCitationMarkup, deriveVerificationKeywords,
  pickHitDisplayKeyword, normalizeVerificationInput, buildStatusPayload, VerificationQueue,
} from './lawVerificationQueue.shared.js'

export {
  DEFAULT_VERIFY_THRESHOLDS, TRUNCATION_LIMITATION_NOTE,
  judgeCitation, extractAnchorSentence, stripCitationMarkup, deriveVerificationKeywords,
  pickHitDisplayKeyword, normalizeVerificationInput, buildStatusPayload, VerificationQueue,
}

export const MAX_FLK_CALLS_PER_TASK = 30
const NOTE_SEARCH_UNAVAILABLE = '法源检索不可用（网络/结构异常），本条未核验'
const NOTE_LOOKUP_UNAVAILABLE = '法源取文不可用（网络/结构异常），本条未核验'
const NOTE_BUDGET_BEFORE_SEARCH = '核验调用预算已耗尽（尚未发起法源请求），本条未核验'
const NOTE_BUDGET_AFTER_SEARCH = '核验调用预算已耗尽（已完成法源检索），本条未核验'
const NOTE_SUB_ARTICLE_MISSING = '引用含「之N」子条，法源未能取到该子条完整条号正文（仅主条不冒子条），本条未核验'
const NOTE_EXTERNAL_ADAPTER_MISSING = '外部核验源适配器未注入，本条未核验'

const degradedResult = (status, calledOfficial, extra) => ({
  lawTitle: '', verificationStatus: status, officialContentSnapshot: '', overlapRatio: null,
  matchedFragment: '', limitationNote: '', bbbs: '', effectiveStatus: '', promulgatedOn: '', effectiveFrom: '',
  calledOfficial, ...extra,
})
const judge = (keywords, lookup, thresholds) => judgeCitation(thresholds === undefined ? { aiKeywords: [...keywords], lookup } : { aiKeywords: [...keywords], lookup, thresholds })
const resolveSnapshot = (verdict, fragments) => (typeof verdict.matchedFragment === 'string' && verdict.matchedFragment !== '' ? verdict.matchedFragment : fragments[0] ?? '')
const toVerifyLookup = (result) => (result.kind === 'hit' ? { kind: 'hit', fragments: result.fragments } : result.kind === 'not_found' ? { kind: 'not_found' } : { kind: 'unavailable' })

function interpretSearchResult(result, lawKey) {
  if (result.kind === 'unavailable' || result.kind === 'not_found') return { kind: result.kind }
  const hit = result.hits.find((c) => normalizeLawName(c.title) === lawKey)
  return hit ? { kind: 'hit', hit } : { kind: 'not_found' }
}

async function callWithBudget(ctx, invoke) {
  if (ctx.budget.used >= MAX_FLK_CALLS_PER_TASK) return { ok: false }
  ctx.budget.used += 1
  return { ok: true, value: await invoke() }
}

function judgeCachedEffectiveStatus(cached, ctx) {
  const gate = ctx.ports.citationGate(cached, ctx.task.asOf ?? null)
  return { effectiveStatus: typeof gate === 'string' ? gate : String(gate?.status ?? ''), gate }
}

function reuseDecided(existing, reusedSource) {
  const base = { lawTitle: '', bbbs: existing.bbbs, effectiveStatus: existing.effectiveStatus, promulgatedOn: existing.promulgatedOn, effectiveFrom: existing.effectiveFrom, ...(reusedSource !== undefined ? { reusedSource } : {}) }
  if (existing.status === 'not_found') return { ...base, verificationStatus: 'not_found', officialContentSnapshot: '', overlapRatio: null, matchedFragment: '', limitationNote: '' }
  return { ...base, verificationStatus: existing.status, officialContentSnapshot: existing.officialContentSnapshot, overlapRatio: existing.overlapRatio, matchedFragment: existing.matchedFragment, limitationNote: existing.limitationNote }
}

function resolveFromCachedArticle(ctx, lawKey, articleNo, keywords) {
  const cached = ctx.ports.readCachedArticle(lawKey, articleNo)
  if (!cached || typeof cached.articleContent !== 'string' || cached.articleContent.trim() === '') return null
  const content = cached.articleContent, verdict = judge(keywords, { kind: 'hit', fragments: [content] }, ctx.ports.thresholds)
  const effective = judgeCachedEffectiveStatus(cached, ctx)
  return {
    lawTitle: cached.lawTitle, verificationStatus: verdict.status, officialContentSnapshot: resolveSnapshot(verdict, [content]),
    overlapRatio: verdict.overlapRatio, matchedFragment: verdict.matchedFragment ?? '', limitationNote: verdict.limitationNote ?? '',
    bbbs: cached.bbbs ?? '', effectiveStatus: effective.effectiveStatus, effectiveGate: effective.gate,
    promulgatedOn: cached.promulgatedOn ?? '', effectiveFrom: cached.effectiveFrom ?? '',
  }
}

function resolveFromLocal(ctx, { lawKey, articleNo }, keywords) {
  const externalActive = ctx.ports.externalVerify !== undefined
  const existingRaw = ctx.ports.readExisting(ctx.task.caseId, lawKey, articleNo)
  const existing = existingRaw !== null && (!externalActive || existingRaw.source === ctx.ports.externalVerify?.source) ? existingRaw : null
  const reusedSource = externalActive && existing !== null ? existing.source : undefined
  if (ctx.task.mode === 'reverify') {
    if (ctx.task.refreshSource === true || existing === null) return null
    return (existing.status === 'verified' || existing.status === 'not_found') ? reuseDecided(existing, reusedSource) : null
  }
  if (existing) {
    if (existing.status === 'not_found') return reuseDecided(existing, reusedSource)
    if (existing.officialContentSnapshot !== '') {
      const snap = existing.officialContentSnapshot, verdict = judge(keywords, { kind: 'hit', fragments: [snap] }, ctx.ports.thresholds)
      return {
        lawTitle: '', verificationStatus: verdict.status, officialContentSnapshot: resolveSnapshot(verdict, [snap]),
        overlapRatio: verdict.overlapRatio, matchedFragment: verdict.matchedFragment ?? '', limitationNote: verdict.limitationNote ?? '',
        bbbs: existing.bbbs, effectiveStatus: existing.effectiveStatus, promulgatedOn: existing.promulgatedOn, effectiveFrom: existing.effectiveFrom,
        ...(reusedSource !== undefined ? { reusedSource } : {}),
      }
    }
  }
  return externalActive ? null : resolveFromCachedArticle(ctx, lawKey, articleNo, keywords)
}

async function fetchPortLookup(ctx, hit, hitMeta, reference, keywords) {
  if (typeof reference.articleNo === 'string' && reference.articleNo.includes('之')) {
    const exactCall = await callWithBudget(ctx, () => ctx.ports.getByWJBS(hit.bbbs, reference.articleNo))
    if (!exactCall.ok) return { degraded: degradedResult('unverified', true, { ...hitMeta, limitationNote: NOTE_BUDGET_AFTER_SEARCH }) }
    const exact = exactCall.value
    if (exact.kind === 'unavailable') return { degraded: degradedResult('unverified', true, { ...hitMeta, limitationNote: exact.reason ?? NOTE_LOOKUP_UNAVAILABLE }) }
    if (exact.kind === 'hit' && Array.isArray(exact.fragments) && exact.fragments.some((f) => typeof f === 'string' && f.trim() !== '')) {
      return { lookup: { kind: 'hit', fragments: exact.fragments } }
    }
    return { degraded: degradedResult('unverified', true, { ...hitMeta, limitationNote: NOTE_SUB_ARTICLE_MISSING }) }
  }
  const lookupCall = await callWithBudget(ctx, () => ctx.ports.getArticle(hit.bbbs, pickHitDisplayKeyword(keywords), reference))
  if (!lookupCall.ok) return { degraded: degradedResult('unverified', true, { ...hitMeta, limitationNote: NOTE_BUDGET_AFTER_SEARCH }) }
  if (lookupCall.value.kind === 'unavailable') return { degraded: degradedResult('unverified', true, { ...hitMeta, limitationNote: lookupCall.value.reason ?? NOTE_LOOKUP_UNAVAILABLE }) }
  return { lookup: toVerifyLookup(lookupCall.value) }
}

async function refineWithPorts(ctx, reference, keywords) {
  if (pickHitDisplayKeyword(keywords) === '') return degradedResult('unverified', false, { limitationNote: '无可比对关键词，本条未核验' })
  let state = ctx.lawSearch.get(reference.lawKey)
  if (state === undefined) {
    const search = await callWithBudget(ctx, () => ctx.ports.search(reference.lawKey))
    if (!search.ok) return degradedResult('unverified', false, { limitationNote: NOTE_BUDGET_BEFORE_SEARCH })
    state = interpretSearchResult(search.value, reference.lawKey)
    ctx.lawSearch.set(reference.lawKey, state)
  }
  if (state.kind === 'unavailable') return degradedResult('unverified', true, { limitationNote: state.reason ?? NOTE_SEARCH_UNAVAILABLE })
  if (state.kind === 'not_found') return degradedResult('not_found', true)
  const { hit } = state
  const hitMeta = { lawTitle: hit.title, bbbs: hit.bbbs, effectiveStatus: hit.effectiveStatusLabel, promulgatedOn: hit.promulgationDate, effectiveFrom: hit.effectiveDate }
  const fetched = await fetchPortLookup(ctx, hit, hitMeta, reference, keywords)
  if (fetched.degraded) return fetched.degraded
  const verdict = judge(keywords, fetched.lookup, ctx.ports.thresholds)
  const fragments = fetched.lookup.kind === 'hit' ? fetched.lookup.fragments : []
  return { ...hitMeta, verificationStatus: verdict.status, officialContentSnapshot: resolveSnapshot(verdict, fragments), overlapRatio: verdict.overlapRatio, matchedFragment: verdict.matchedFragment ?? '', limitationNote: verdict.limitationNote ?? '', calledOfficial: true }
}

async function refineWithExternal(ctx, reference, keywords) {
  const port = ctx.ports.externalVerify
  if (port === undefined) return degradedResult('unverified', false, { limitationNote: NOTE_EXTERNAL_ADAPTER_MISSING })
  if (pickHitDisplayKeyword(keywords) === '') return degradedResult('unverified', false, { limitationNote: '无可比对关键词，本条未核验' })
  const referenceText = extractAnchorSentence(ctx.task.draftText, reference.anchor)
  const call = await callWithBudget(ctx, () => port.refine({ lawKey: reference.lawKey, articleNo: reference.articleNo, referenceText }))
  if (!call.ok) return degradedResult('unverified', false, { limitationNote: NOTE_BUDGET_BEFORE_SEARCH })
  if (!call.value.ok) return degradedResult('unverified', true, { limitationNote: call.value.reason })
  const refineFn = port.source === 'yuandian' ? port.refineFromYuandian : port.refineFromPkulaw
  if (typeof refineFn !== 'function') return degradedResult('unverified', true, { limitationNote: NOTE_EXTERNAL_ADAPTER_MISSING })
  const outcome = refineFn({ raw: call.value.raw, lawKey: reference.lawKey, articleNo: reference.articleNo, aiKeywords: keywords, ...(ctx.ports.thresholds !== undefined ? { thresholds: ctx.ports.thresholds } : {}) })
  return { lawTitle: outcome.lawTitle, verificationStatus: outcome.status, officialContentSnapshot: outcome.officialContentSnapshot, overlapRatio: outcome.overlapRatio, matchedFragment: outcome.matchedFragment, limitationNote: outcome.limitationNote, bbbs: '', effectiveStatus: outcome.effectiveStatus, promulgatedOn: outcome.promulgatedOn, effectiveFrom: outcome.effectiveFrom, calledOfficial: true }
}

async function verifyOne(ctx, reference, keywords) {
  const foreign = ctx.ports.foreignReference !== undefined
  const local = foreign ? await ctx.ports.foreignVerify(reference) : resolveFromLocal(ctx, reference, keywords)
  if (foreign && !local) throw new Error('foreign_reference_unverified')
  const refined = local ? { ...local, calledOfficial: false } : (ctx.ports.externalVerify !== undefined ? await refineWithExternal(ctx, reference, keywords) : await refineWithPorts(ctx, reference, keywords))
  return {
    id: ctx.ports.generateId(), caseId: ctx.task.caseId, generatedResultId: ctx.task.generatedResultId, citationId: ctx.task.citationId ?? null,
    documentId: ctx.task.documentId ?? null, revision: ctx.task.revision ?? null, asOf: ctx.task.asOf ?? null, sourceIdentity: ctx.task.sourceIdentity ?? null,
    lawKey: reference.lawKey, lawTitle: refined.lawTitle || reference.lawName, articleNo: reference.articleNo, articleIndex: reference.articleIndex,
    subArticle: reference.subArticle, paragraph: reference.paragraph, sourceId: reference.sourceId,
    anchorStart: reference.anchor.start, anchorEnd: reference.anchor.end, anchorLine: reference.anchor.line,
    verificationStatus: refined.verificationStatus, officialContentSnapshot: refined.officialContentSnapshot, overlapRatio: refined.overlapRatio,
    matchedFragment: refined.matchedFragment, limitationNote: refined.limitationNote, bbbs: refined.bbbs, effectiveStatus: refined.effectiveStatus,
    ...(refined.effectiveGate !== undefined ? { effectiveGate: refined.effectiveGate } : {}),
    promulgatedOn: refined.promulgatedOn, effectiveFrom: refined.effectiveFrom,
    source: refined.calledOfficial ? (ctx.ports.externalVerify?.source ?? 'flk') : (refined.reusedSource ?? 'local'), checkedAt: ctx.ports.now(),
  }
}

export async function runVerificationTask(task, ports) {
  const references = ports.foreignReference !== undefined ? [ports.foreignReference] : extractLawReferences(task.draftText).references
  if (references.length === 0) return []
  const ctx = { task, ports, budget: { used: 0 }, lawSearch: new Map() }, rows = []
  for (const reference of references) {
    rows.push(await verifyOne(ctx, reference, deriveVerificationKeywords(extractAnchorSentence(task.draftText, reference.anchor))))
  }
  rows.sort((a, b) => a.anchorStart - b.anchorStart || a.anchorEnd - b.anchorEnd)
  return rows
}
