import { createHash } from 'node:crypto'
import { apiError as w06Error } from '../shared.js'

export { w06Error }
export const w06Sha = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
export const w06Parse = (row) => { try { return JSON.parse(row.payload_json || '{}') } catch { return {} } }
export const w06KeyText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
export const w06StrList = (value) => (Array.isArray(value) ? value.map((v) => String(v ?? '').trim()).filter(Boolean) : [])
export const w06StripFence = (text) => String(text ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')
export const w06SourceRevision = (refs) => w06Sha((refs || []).map((ref) => [ref.materialId || '', ref.revision ?? null]))

export function w06ParseJson(text) {
  try { return { data: JSON.parse(w06StripFence(text)) } }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; return { error: 'schema_validation_failed', path: '$' } }
}

export function w06NormalizeLegalSource(source, index) {
  const s = source && typeof source === 'object' ? source : {}
  const rawMsgs = s.validationMessages ?? s.validation_messages
  return {
    sourceId: String(s.sourceId ?? s.source_id ?? s.id ?? `source-${index + 1}`).trim(),
    title: String(s.title ?? ''), articleNumber: String(s.articleNumber ?? s.article_number ?? ''),
    versionLabel: String(s.versionLabel ?? s.version_label ?? ''),
    articleText: String(s.articleText ?? s.article_text ?? s.text ?? s.quote ?? ''),
    sourceStatus: String(s.sourceStatus ?? s.source_status ?? 'UNKNOWN'),
    validationStatus: String(s.validationStatus ?? s.validation_status ?? '未校验'),
    validationMessages: Array.isArray(rawMsgs) ? rawMsgs.map(String) : [],
  }
}

export function w06IssuePolicy(caseType) {
  const value = String(caseType || '').trim()
  const rules = [
    [['劳动', '仲裁'], ['劳动关系', '劳动报酬', '解除与终止', '工伤与社会保险', '程序', '一般法律争点']],
    [['建设工程', '施工', '合同'], ['合同成立与效力', '履行与违约', '工程价款', '解除与终止', '程序', '一般法律争点']],
    [['知识产权', '著作权', '商标', '专利'], ['权利归属', '侵权成立', '损害赔偿', '抗辩', '程序', '一般法律争点']],
  ]
  for (const [words, types] of rules) if (words.some((word) => value.includes(word))) return types
  return ['请求权基础', '责任成立', '抗辩', '程序', '一般法律争点']
}

const W06_PATCH_KEYS = {
  reviewStatus: 'review_status', nodeKey: 'node_key', parentNodeKey: 'parent_node_key', claimKey: 'claim_key',
  elementKey: 'element_key', nodeType: 'node_type', issueType: 'issue_type', claimType: 'claim_type',
  requestedRelief: 'requested_relief', legalBasisHypothesis: 'legal_basis_hypothesis', factStatus: 'fact_status',
  evidenceNeed: 'evidence_need', researchQuestion: 'research_question', burdenParty: 'burden_party',
  claimantRole: 'claimant_role', respondentRole: 'respondent_role', reliefType: 'relief_type',
  amountText: 'amount_text', contractRelationship: 'contract_relationship', sourceIntakeField: 'source_intake_field',
  sortOrder: 'sort_order', evidenceNeeds: 'evidence_needs', burdenOfProof: 'burden_of_proof', sourceQuotes: 'source_quotes',
}

export function w06NormalizePatch(patch) {
  const out = {}
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return out
  for (const [key, value] of Object.entries(patch)) out[W06_PATCH_KEYS[key] || key] = value
  return out
}

export function w06FactBatches(materials) {
  const MAX = 14000, MIN_FILL = 512, batches = []
  let current = { batch: 1, chars: 0, ranges: [] }
  const closeBatch = () => { batches.push(current); current = { batch: batches.length + 1, chars: 0, ranges: [] } }
  for (const m of materials) {
    const text = m.text || ''
    let pos = 0
    if (!text.length) { current.ranges.push({ materialId: m.id, start: 0, end: 0, chars: 0, text: '' }); continue }
    while (pos < text.length) {
      const room = MAX - current.chars
      if (room <= 0 || (room < MIN_FILL && current.chars > 0)) { closeBatch(); continue }
      let take = Math.min(text.length - pos, room)
      if (pos + take < text.length) {
        const slice = text.slice(pos, pos + take)
        const cut = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('。'))
        if (cut + 1 > Math.floor(take * 0.5)) take = cut + 1
      }
      current.ranges.push({ materialId: m.id, start: pos, end: pos + take, chars: take, text: text.slice(pos, pos + take) })
      current.chars += take; pos += take
      if (current.chars >= MAX) closeBatch()
    }
  }
  if (current.chars > 0 || !batches.length) batches.push(current)
  return batches
}

const S = { type: 'string' }, INT = { type: 'integer' }, NUM = { type: 'number' }, STR_ARR = { type: 'array', items: S }
const obj = (required, properties) => ({ type: 'object', additionalProperties: false, required, properties })
const enm = (values) => ({ type: 'string', enum: values })
const arr = (items, extra = {}) => ({ type: 'array', ...extra, items })

export const w06FactSchema = () => ({
  name: 'fact_extraction', strict: true, schema: obj(['case_summary', 'parties', 'key_facts', 'timeline', 'pending_facts', 'fact_confidence'], {
    case_summary: S, parties: obj(['claimant', 'employer', 'other_parties'], { claimant: S, employer: S, other_parties: STR_ARR }),
    key_facts: arr(obj(['category', 'content', 'confidence', 'source'], { category: enm(['fact', 'legal_eval', 'unverified']), content: S, confidence: S, source: S, materialId: S, quote: S }), { maxItems: 12 }),
    timeline: arr(obj(['date', 'event'], { date: S, event: S })), pending_facts: STR_ARR, fact_confidence: S,
  }),
})

export const w06IssueSchema = () => ({
  name: 'issue_identification', strict: true, schema: obj(['issues'], {
    issues: arr(obj(['title', 'elements', 'burdenOfProof', 'fids', 'sourceQuotes'], {
      title: S, elements: STR_ARR, burdenOfProof: STR_ARR, fids: STR_ARR, sourceQuotes: STR_ARR,
      description: S, issueType: S, importance: S, analysisHint: S,
    })),
  }),
})

export const w06LegalSchema = () => ({
  name: 'legal_analysis', strict: true, schema: obj(
    ['coreConclusion', 'riskLevel', 'mainReasons', 'legalDirections', 'counterArguments', 'uncertainties', 'evidenceNeeds', 'nextActions', 'confidence', 'quoteBlocks', 'systemEffect', 'analysisBy', 'unverifiedFlags'],
    {
      coreConclusion: S, riskLevel: S, mainReasons: STR_ARR, legalDirections: STR_ARR, counterArguments: STR_ARR,
      uncertainties: STR_ARR, evidenceNeeds: STR_ARR, nextActions: STR_ARR, confidence: S,
      quoteBlocks: arr(obj(['sourceId', 'quote'], { sourceId: S, quote: S })),
      systemEffect: S, analysisBy: enm(['lawyer', 'model']), unverifiedFlags: STR_ARR,
    },
  ),
})

export function w06ReasoningSchema() {
  const revStatus = enm(['pending', 'adopted', 'rejected', 'modified'])
  const element = obj(['element_key', 'element_type', 'template_version', 'name', 'legal_question'], {
    element_key: S, element_type: enm(['right_creation', 'right_obstruction', 'right_extinction', 'defense', 'remedy', 'procedure']),
    template_version: S, name: S, legal_question: S, burden_party: S,
    fact_status: enm(['supported', 'contradicted', 'disputed', 'missing', 'unknown']),
    assessment: enm(['satisfied', 'not_satisfied', 'uncertain', 'not_applicable']),
    reasoning: S, evidence_need: S, research_question: S, review_status: revStatus, sort_order: INT,
  })
  const claim = obj(['claim_key', 'claim_type', 'elements'], {
    claim_key: S, claimant_role: S, respondent_role: S,
    claim_type: enm(['PAYMENT_OBLIGATION', 'SPECIFIC_PERFORMANCE', 'BREACH_DAMAGES', 'LIQUIDATED_DAMAGES', 'TERMINATION_FOR_BREACH', 'RESTITUTION_AFTER_TERMINATION']),
    relief_type: S, requested_relief: S, amount_text: S, currency: S, contract_relationship: S, legal_basis_hypothesis: S, source_intake_field: S,
    priority: enm(['high', 'medium', 'low']), review_status: revStatus, sort_order: INT, elements: arr(element, { minItems: 1, maxItems: 24 }),
  })
  const factLink = obj(['fact_id', 'fact_version', 'fact_revision', 'claim_key', 'element_key', 'relation_type'], {
    fact_id: S, fact_version: INT, fact_revision: S, claim_key: S, element_key: S, relation_type: enm(['supports', 'contradicts', 'context']), confidence: NUM, rationale: S,
  })
  const node = obj(['node_key', 'claim_key', 'node_type', 'title', 'issue_type'], {
    node_key: S, parent_node_key: S, claim_key: S, element_key: S, node_type: enm(['claim', 'threshold', 'element', 'defense', 'remedy', 'procedure']),
    title: S, description: S, issue_type: S, importance: enm(['高', '中', '低']), review_status: revStatus, sort_order: INT,
  })
  return {
    name: 'contract_reasoning', strict: true, schema: obj(['framework_code', 'methodology_version', 'classification', 'claims', 'fact_links', 'issue_nodes'], {
      framework_code: S, methodology_version: S, classification: obj(['classification_code', 'rationale'], { classification_code: S, confidence: NUM, rationale: S }),
      claims: arr(claim, { minItems: 1, maxItems: 12 }), fact_links: arr(factLink, { maxItems: 240 }), issue_nodes: arr(node, { minItems: 1, maxItems: 120 }),
    }),
  }
}

export function w06NormalizeFactOutput(raw, payload, refs) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.key_facts) || !Array.isArray(raw.pending_facts))
    return { error: 'schema_validation_failed', path: 'key_facts' }
  const versionById = new Map((refs.materials || []).map((m) => [m.id, m.version]))
  const ranges = Array.isArray(payload.materialRanges) ? payload.materialRanges : []
  const candidates = [], seen = new Map()
  let duplicateMerged = 0
  for (const item of raw.key_facts) {
    if (!item || typeof item !== 'object') continue
    const text = w06KeyText(item.content ?? item.text)
    if (text.length < 4) continue
    const rawCat = String(item.category ?? '')
    const category = ['fact', 'legal_eval', 'unverified'].includes(rawCat) ? rawCat : (/法律|评价/.test(rawCat) ? 'legal_eval' : (/未核|待核/.test(rawCat) ? 'unverified' : 'fact'))
    const materialId = typeof item.materialId === 'string' ? item.materialId : (ranges[0]?.materialId || '')
    const sourceRefs = []
    if (materialId) {
      const range = ranges.find((r) => r.materialId === materialId) || ranges[0]
      const revision = versionById.get(materialId) ?? versionById.get(range?.materialId) ?? null
      sourceRefs.push({ materialId, revision, quote: typeof item.quote === 'string' && item.quote ? item.quote : text, ...(range ? { rangeStart: range.start, rangeEnd: range.end } : {}) })
    }
    if (seen.has(text)) {
      const existing = seen.get(text)
      for (const ref of sourceRefs) if (!existing.sourceRefs.some((r) => r.materialId === ref.materialId && r.quote === ref.quote)) existing.sourceRefs.push(ref)
      existing.sourceRevision = w06SourceRevision(existing.sourceRefs)
      existing.duplicateMerged = (existing.duplicateMerged || 0) + 1
      duplicateMerged += 1
      continue
    }
    const candidate = {
      key: `f${String(candidates.length + 1).padStart(2, '0')}`, text, category, sourceRefs, status: 'pending', pendingOnly: false,
      aiOriginal: { text, category }, human: null, effective: { text, category }, revision: 1, sourceRevision: w06SourceRevision(sourceRefs),
    }
    seen.set(text, candidate); candidates.push(candidate)
  }
  for (const pending of raw.pending_facts) {
    const text = w06KeyText(pending)
    if (!text || candidates.some((c) => c.text === text)) continue
    const candidate = {
      key: `f${String(candidates.length + 1).padStart(2, '0')}`, text, category: 'unverified', sourceRefs: [], status: 'pending', pendingOnly: true,
      aiOriginal: { text, category: 'unverified' }, human: null, effective: { text, category: 'unverified' }, revision: 1, sourceRevision: '',
    }
    seen.set(text, candidate); candidates.push(candidate)
  }
  if (!candidates.length) return { error: 'fact_quality_validation_failed', path: 'key_facts' }
  const onlyPending = candidates.every((candidate) => candidate.pendingOnly === true)
  return { payload: { ...raw, rawOutput: raw, candidates, pendingOnly: onlyPending, duplicateMerged, ...(onlyPending ? { note: '只有待补事项' } : {}) } }
}

function mergePreviousIssue(candidate, previous, allowed) {
  if (!previous || (!previous.human && !['modified', 'adopted', 'rejected'].includes(previous.status))) return
  candidate.human = previous.human
  candidate.effective = { ...candidate.effective, ...(previous.human || {}) }
  candidate.status = previous.status; candidate.revision = previous.revision
  for (const f of ['title', 'elements', 'burdenOfProof', 'fids', 'sourceQuotes', 'issueType', 'importance', 'description', 'analysisHint']) candidate[f] = candidate.effective[f]
  const remainingUnknown = candidate.fids.filter((fid) => !allowed.has(fid))
  candidate.needsReview = remainingUnknown.length > 0
  candidate.reviewReasons = remainingUnknown.map((fid) => `unknown_fid:${fid}`)
}

export function w06NormalizeIssueOutput(raw, payload, existingCandidates) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.issues)) return { error: 'schema_validation_failed', path: 'issues' }
  const allowed = new Set((payload.basisFacts || []).map((f) => f.fid)), suggested = w06IssuePolicy(payload.caseType)
  const existingList = Array.isArray(existingCandidates) ? existingCandidates : []
  const existingByKey = new Map(existingList.map((c) => [c.key, c]))
  const result = [], seenTitles = new Map()
  const sourceRevision = w06Sha({ factBasisRevision: payload.factBasisRevision, facts: (payload.basisFacts || []).map((f) => [f.fid, f.revision]) })
  for (const item of raw.issues) {
    if (!item || typeof item !== 'object') continue
    const title = w06KeyText(item.title), elements = w06StrList(item.elements)
    const burdenOfProof = w06StrList(item.burdenOfProof ?? item.burden_of_proof)
    const fids = w06StrList(item.fids), sourceQuotes = w06StrList(item.sourceQuotes ?? item.source_quotes)
    const unknownFids = fids.filter((fid) => !allowed.has(fid))
    const reviewReasons = [...(!title ? ['missing_title'] : []), ...(!elements.length ? ['missing_elements'] : []), ...(!burdenOfProof.length ? ['missing_burden'] : []), ...unknownFids.map((fid) => `unknown_fid:${fid}`)]
    const issueType = String(item.issueType ?? item.issue_type ?? '一般法律争点').trim() || '一般法律争点'
    const importance = ['高', '中', '低'].includes(String(item.importance ?? '')) ? String(item.importance) : '中'
    const description = String(item.description ?? ''), analysisHint = String(item.analysisHint ?? item.analysis_hint ?? '')
    const qualityHints = [], normalizedTitle = title.replace(/\s+/g, '').replace(/[？?]$/, '')
    if (normalizedTitle && seenTitles.has(normalizedTitle)) qualityHints.push('duplicate_title_candidate')
    if (normalizedTitle) seenTitles.set(normalizedTitle, true)
    if (title && !/^(是否|能否|应否|可否|能不能)/.test(title) && !/[？?]$/.test(title)) qualityHints.push('title_not_question_form')
    if (!suggested.includes(issueType)) qualityHints.push('issue_type_outside_suggested')
    const key = `i${String(result.length + 1).padStart(2, '0')}`
    const aiOriginal = { title, elements, burdenOfProof, fids, sourceQuotes, issueType, importance, description, analysisHint, fidsUnknown: unknownFids }
    const candidate = {
      key, title, elements, burdenOfProof, fids, sourceQuotes, description, analysisHint, issueType, importance,
      needsReview: reviewReasons.length > 0, reviewReasons, qualityHints, status: reviewReasons.length > 0 ? 'needs_review' : 'pending',
      aiOriginal, human: null, effective: { title, elements, burdenOfProof, fids, sourceQuotes, issueType, importance, description, analysisHint },
      revision: 1, sourceRevision,
    }
    mergePreviousIssue(candidate, existingByKey.get(key) || existingList[result.length], allowed)
    result.push(candidate)
  }
  if (!result.length) return { error: 'issue_quality_validation_failed', path: 'issues' }
  return { payload: { ...raw, rawOutput: raw, issues: result, candidateCount: result.length, needsReviewCount: result.filter((c) => c.needsReview).length } }
}

export function w06RenderLegalMarkdown(data) {
  const lines = [
    `核心结论：${data.coreConclusion || data.manualAnalysis || ''}`, `风险等级：${data.riskLevel || ''}`,
    `主要理由：${(data.mainReasons || []).join('；')}`, `法律分析方向：${(data.legalDirections || []).join('；')}`,
    `反方观点：${(data.counterArguments || []).join('；')}`, `不确定事项：${(data.uncertainties || []).join('；')}`,
    `证据需求：${(data.evidenceNeeds || []).join('；')}`, `下一步行动：${(data.nextActions || []).join('；')}`,
    `AI 置信度：${data.confidence || '未评估'}`,
  ]
  if (data.manualAnalysis) lines.push(`律师手工分析：${data.manualAnalysis}`)
  if (Array.isArray(data.quoteBlocks) && data.quoteBlocks.length) lines.push('原文引用：' + data.quoteBlocks.map((b) => `[${b.sourceId}] ${b.quote}`).join('；'))
  if (data.systemEffect) lines.push(`系统效力状态：${data.systemEffect}`)
  if (Array.isArray(data.sourceEffects) && data.sourceEffects.length) lines.push('法源效力：' + data.sourceEffects.map((s) => `${s.sourceId}(${s.sourceStatus}/${s.validationStatus})`).join('；'))
  if (Array.isArray(data.unverifiedFlags) && data.unverifiedFlags.length) lines.push(`待核事项：${data.unverifiedFlags.join('；')}`)
  return lines.join('\n')
}

export function w06NormalizeLegalOutput(raw, payload) {
  if (!raw || typeof raw !== 'object') return { error: 'schema_validation_failed', path: '$' }
  const pick = (a, b, fallback) => (raw[a] !== undefined ? raw[a] : (raw[b] !== undefined ? raw[b] : fallback))
  const strArr = (value) => (Array.isArray(value) ? value.map((v) => String(v ?? '')).filter(Boolean) : [])
  const coreConclusion = String(pick('coreConclusion', 'core_conclusion', '')).trim()
  if (!coreConclusion) return { error: 'schema_validation_failed', path: 'coreConclusion' }
  const data = {
    coreConclusion, riskLevel: String(pick('riskLevel', 'risk_level', '')),
    mainReasons: strArr(pick('mainReasons', 'main_reasons', [])), legalDirections: strArr(pick('legalDirections', 'legal_directions', [])),
    counterArguments: strArr(pick('counterArguments', 'counter_arguments', [])), uncertainties: strArr(pick('uncertainties', 'uncertainties', [])),
    evidenceNeeds: strArr(pick('evidenceNeeds', 'evidence_needs', [])), nextActions: strArr(pick('nextActions', 'next_actions', [])),
    confidence: String(pick('confidence', 'confidence', '')),
  }
  const sources = Array.isArray(payload.legalSources) ? payload.legalSources : [], byId = new Map(sources.map((s) => [s.sourceId, s]))
  const quoteBlocks = [], rejectedQuoteBlocks = [], unverifiedFlags = [...strArr(pick('unverifiedFlags', 'unverified_flags', []))]
  for (const block of Array.isArray(pick('quoteBlocks', 'quote_blocks', [])) ? pick('quoteBlocks', 'quote_blocks', []) : []) {
    const sourceId = String(block?.sourceId ?? block?.source_id ?? '').trim(), quote = String(block?.quote ?? '').trim()
    const source = byId.get(sourceId)
    if (!source) { rejectedQuoteBlocks.push({ sourceId, quote, reason: 'unknown_source_id' }); unverifiedFlags.push(`unknown_source_id:${sourceId || '(空)'}`); continue }
    if (!quote || !source.articleText.includes(quote)) { rejectedQuoteBlocks.push({ sourceId, quote, reason: 'quote_not_verbatim' }); unverifiedFlags.push(`quote_modified:${sourceId}`); continue }
    quoteBlocks.push({ sourceId, quote, sourceTitle: source.title, articleNumber: source.articleNumber, versionLabel: source.versionLabel, sourceStatus: source.sourceStatus, validationStatus: source.validationStatus, verbatim: true, start: source.articleText.indexOf(quote) })
  }
  const sourceEffects = sources.map((source) => {
    const unverified = /unknown|未核|待核|未校验/i.test(`${source.sourceStatus} ${source.validationStatus}`)
    if (unverified) unverifiedFlags.push(`unknown_source:${source.sourceId}`)
    return { sourceId: source.sourceId, title: source.title, articleNumber: source.articleNumber, versionLabel: source.versionLabel, sourceStatus: source.sourceStatus, validationStatus: source.validationStatus, validationMessages: source.validationMessages, unverified }
  })
  const analysisBy = ['lawyer', 'model'].includes(pick('analysisBy', 'analysis_by', '')) ? pick('analysisBy', 'analysis_by', '') : 'model'
  const flags = [...new Set(unverifiedFlags)]
  const out = {
    ...data, quoteBlocks, rejectedQuoteBlocks, systemEffect: String(pick('systemEffect', 'system_effect', '')),
    sourceEffects, analysisBy, unverifiedFlags: flags,
    unverified: flags.length > 0 || sourceEffects.some((s) => s.unverified) || rejectedQuoteBlocks.length > 0,
    reviewNote: (flags.length > 0 || rejectedQuoteBlocks.length > 0) ? '待核' : '',
    legalCorrectness: 'NOT_ASSESSED', structuralOnly: true, modelOutput: raw,
  }
  out.rendered = w06RenderLegalMarkdown(out)
  return { payload: out }
}

export function w06BuildReasoningWorkspace(candidate) {
  const claims = [], elements = [], nodes = [], claimsByKey = new Map()
  let claimNo = 0, elementNo = 0, nodeNo = 0
  for (const claim of Array.isArray(candidate?.claims) ? candidate.claims : []) {
    const claimId = `claim-${++claimNo}`, { elements: claimElements, ...claimFields } = claim || {}
    const aiOriginal = { ...claimFields }
    const entry = { id: claimId, key: claim.claim_key, claimKey: claim.claim_key, aiOriginal, humanRevision: null, effective: { ...aiOriginal }, reviewStatus: aiOriginal.review_status || 'pending', revision: 1 }
    claims.push(entry); claimsByKey.set(claim.claim_key, entry)
    for (const element of Array.isArray(claimElements) ? claimElements : []) {
      const ai = { ...element }
      elements.push({ id: `element-${++elementNo}`, key: element.element_key, elementKey: element.element_key, claimId, claimKey: claim.claim_key, aiOriginal: ai, humanRevision: null, effective: { ...ai }, reviewStatus: ai.review_status || 'pending', revision: 1 })
    }
  }
  const rawNodes = Array.isArray(candidate?.issue_nodes) ? candidate.issue_nodes : []
  for (const node of rawNodes) {
    const ai = { ...node }, element = node.element_key ? elements.find((e) => e.claimKey === node.claim_key && e.elementKey === node.element_key) : null
    const parentIndex = node.parent_node_key ? rawNodes.findIndex((n) => n.node_key === node.parent_node_key) : -1
    nodes.push({
      id: `node-${++nodeNo}`, key: node.node_key, nodeKey: node.node_key, claimId: claimsByKey.get(node.claim_key)?.id || null, claimKey: node.claim_key,
      elementId: element?.id || null, elementKey: node.element_key || null, parentNodeId: parentIndex >= 0 ? `node-${parentIndex + 1}` : null,
      parentNodeKey: node.parent_node_key || null, aiOriginal: ai, humanRevision: null, effective: { ...ai }, reviewStatus: ai.review_status || 'pending', revision: 1, projectedIssueId: null,
    })
  }
  return { claims, elements, nodes }
}

export function w06FindReasoningNode(workspace, path, nodeId) {
  const list = path === 'claim' ? workspace.claims : path === 'element' ? workspace.elements : path === 'node' ? workspace.nodes : null
  return list ? (list.find((n) => n.id === nodeId || n.key === nodeId || n.claimKey === nodeId || n.elementKey === nodeId || n.nodeKey === nodeId) || null) : null
}
