/** Case research scoring primitives, passage alignment, structured verification, and dual-model review. */
import { normalizeForMatch } from '../case-source-guard.js'

export function createCaseResearchDefaults() {
  return {
    recallWeights: { keyword: 0.18, summary: 0.22, bm25: 0.22, vector: 0.18, passage: 0.16, metadata: 0.04 },
    passageTopK: 5, passageMaxChars: 18000, passagePreviewMaxChars: 1600,
    feedbackQueryLimit: 3, feedbackMinTerms: 3, feedbackMinScoreFloor: 0.62, feedbackScoreMargin: 0.22,
    dualReviewEnabled: true, dualReviewPrimaryWeight: 0.62, dualReviewSecondaryWeight: 0.38,
    dualReviewTriggerFloor: 0.6, dualReviewGapTolerance: 0.18, dualReviewRequiredMin: 0.55,
    adaptiveThresholdFloor: 0.76, adaptiveThresholdStep: 0.025, budgetMaxSourceCalls: 16, expansionMinCandidates: 5,
  }
}

const STOPWORDS = new Set(['以及', '或者', '如果', '因此', '应当', '需要', '有关', '关于', '因为', '但是', '其中', '并且', '法院认为', '本院认为', '原告', '被告'])
const SUMMARY_STOPWORDS = new Set(['以及', '或者', '如果', '因此', '应当', '需要', '有关', '关于', '因为', '但是', '其中', '并且'])
const REQUIRED_SCORE_FIELDS = ['facts', 'relationship', 'issue', 'loss']
const SCORE_RESPONSE_SCHEMA = {
  type: 'object', required: ['facts', 'relationship', 'issue', 'loss', 'citations'],
  properties: {
    facts: { type: 'string' }, relationship: { type: 'string' }, issue: { type: 'string' }, loss: { type: 'string' },
    citations: { type: 'array', items: { type: 'object', required: ['quote'], properties: { quote: { type: 'string' } } } },
    score: { type: 'number' },
  },
}
const REVIEW_RESPONSE_SCHEMA = { type: 'object', required: ['score'], properties: { score: { type: 'number' }, rationale: { type: 'string' } } }

export const tokenize = (text) => ((text ?? '').toLowerCase().match(/[一-鿿A-Za-z0-9]{2,10}/g) ?? []).filter((t) => !STOPWORDS.has(t))

export function dedupeTokens(tokens, { maxTokens }) {
  const out = [], seen = new Set()
  for (const token of tokens) {
    const key = token.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key); out.push(token.trim())
    if (out.length >= maxTokens) break
  }
  return out
}

const counterOf = (keys) => { const m = new Map(); for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1); return m }

export function charNgrams(text) {
  const normalized = (text ?? '').toLowerCase().replace(/\s+/g, '').slice(0, 2000), counter = new Map()
  if (normalized.length < 2) return counter
  for (const n of [2, 3]) {
    if (normalized.length < n) continue
    for (let i = 0; i + n <= normalized.length; i++) { const g = normalized.slice(i, i + n); counter.set(g, (counter.get(g) ?? 0) + 1) }
  }
  return counter
}

const heuristicIdfWeight = (token) => (token.length >= 4 ? 1.0 : token.length === 3 ? 0.7 : 0.4)

export function bm25ProxyScore({ queryText, documentText }) {
  const queryTokens = tokenize(queryText), docTokens = tokenize(documentText)
  if (!queryTokens.length || !docTokens.length) return 0.0
  const freq = counterOf(docTokens), docLen = Math.max(1, docTokens.length), avgDl = 280.0, k1 = 1.2, b = 0.75
  let total = 0.0, weightSum = 0.0
  for (const token of dedupeTokens(queryTokens, { maxTokens: 20 })) {
    const tf = freq.get(token.toLowerCase()) ?? 0
    if (tf <= 0) continue
    const denom = tf + k1 * (1 - b + (b * docLen) / avgDl)
    if (denom <= 0) continue
    const idf = heuristicIdfWeight(token)
    total += Math.min(1.0, ((tf * (k1 + 1)) / denom) / 2.3) * idf; weightSum += idf
  }
  return weightSum <= 0 ? 0.0 : Math.max(0.0, Math.min(1.0, total / weightSum))
}

export function charVectorSimilarityScore(textA, textB) {
  const gramsA = charNgrams(textA), gramsB = charNgrams(textB)
  if (!gramsA.size || !gramsB.size) return 0.0
  let dot = 0, normA = 0, normB = 0
  for (const [g, c] of gramsA) { const cb = gramsB.get(g); if (cb) dot += c * cb; normA += c * c }
  for (const v of gramsB.values()) normB += v * v
  normA = Math.sqrt(normA); normB = Math.sqrt(normB)
  return normA <= 0 || normB <= 0 ? 0.0 : Math.max(0.0, Math.min(1.0, dot / (normA * normB)))
}

export function tokenOverlapScore(queryText, text) {
  const list = dedupeTokens(tokenize(queryText), { maxTokens: 24 })
  if (!list.length) return 0.0
  const haystack = (text ?? '').toLowerCase()
  return list.filter((t) => haystack.includes(t.toLowerCase())).length / list.length
}

export function metadataHintScore({ keyword, title, caseDigest, contentText }) {
  const domainTerms = ['买卖合同', '买卖', '违约', '违约责任', '损失', '赔偿', '价差', '交货', '转卖', '合同价', '市场价格']
  const keywordText = `${keyword} ${title} ${caseDigest}`
  let relevant = domainTerms.filter((t) => keywordText.includes(t))
  if (!relevant.length) relevant = domainTerms.filter((t) => (title + caseDigest).includes(t))
  if (!relevant.length) return 0.0
  const haystack = `${title} ${caseDigest} ${(contentText ?? '').slice(0, 2000)}`
  return Math.max(0.0, Math.min(1.0, relevant.filter((t) => haystack.includes(t)).length / Math.max(1, relevant.length)))
}

export function keywordOverlapScore({ keyword, title, caseDigest, contentText }) {
  const tokens = (keyword ?? '').toLowerCase().split(/[\s,，;；、]+/).filter((t) => t && t.length >= 2)
  if (!tokens.length) return 0.0
  const haystack = `${title} ${caseDigest} ${(contentText ?? '').slice(0, 1200)}`.toLowerCase()
  return tokens.filter((t) => haystack.includes(t)).length / tokens.length
}

export function summaryOverlapScore({ caseSummary, title, caseDigest, contentText }) {
  const tokens = ((caseSummary ?? '').toLowerCase().match(/[一-鿿A-Za-z0-9]{2,}/g) ?? []).filter((t) => !SUMMARY_STOPWORDS.has(t) && !/^\d+$/.test(t))
  if (!tokens.length) return 0.0
  const haystack = `${title} ${caseDigest} ${(contentText ?? '').slice(0, 2000)}`.toLowerCase()
  return tokens.filter((t) => haystack.includes(t)).length / tokens.length
}

export function focusContentAfterFactMarker(contentText) {
  const text = (contentText ?? '').trim()
  if (!text) return ''
  const match = text.match(/本院(?:经审理)?查明/)
  if (match === null) return text
  const focused = text.slice(match.index).trim()
  return focused.length < 24 ? text : focused
}

export function buildCandidateExcerpt(contentText, { maxLen = 3200 } = {}) {
  const text = focusContentAfterFactMarker(contentText)
  if (text.length <= maxLen) return text
  const mid = Math.max(0, Math.floor(text.length / 2) - 450)
  return `${text.slice(0, 1400)}\n...\n${text.slice(mid, mid + 900)}\n...\n${text.slice(-900)}`
}

function splitParagraphs(contentText, { passageMaxChars }) {
  const text = (contentText ?? '').trim()
  if (!text) return []
  const out = []
  for (const p of text.split(/\n+/).map((s) => s.trim()).filter(Boolean)) {
    if (p.length <= passageMaxChars) out.push(p)
    else for (let i = 0; i < p.length; i += passageMaxChars) out.push(p.slice(i, i + passageMaxChars))
  }
  return out
}

export function selectRelevantPassages({ keyword, caseSummary, title, caseDigest, contentText, maxPassages, passageMaxChars }) {
  const paragraphs = splitParagraphs(contentText, { passageMaxChars })
  if (!paragraphs.length) return []
  const queryText = `${keyword} ${caseSummary} ${title} ${caseDigest}`, ranked = []
  for (const p of paragraphs) {
    const score = tokenOverlapScore(queryText, p) * 0.58 + charVectorSimilarityScore(queryText, p) * 0.42
    if (score > 0) ranked.push([score, p])
  }
  ranked.sort((a, b) => b[0] - a[0])
  const out = [], seen = new Set()
  for (const [, p] of ranked.slice(0, Math.max(1, maxPassages))) {
    const key = p.slice(0, 160)
    if (!seen.has(key)) { seen.add(key); out.push(p) }
  }
  return out
}

export function passageAlignmentScore({ keyword, caseSummary, title, caseDigest, contentText, passageMaxChars, passageTopK }) {
  const passages = selectRelevantPassages({ keyword, caseSummary, title, caseDigest, contentText, maxPassages: Math.min(2, passageTopK), passageMaxChars })
  if (!passages.length) return 0.0
  const queryText = `${keyword} ${caseSummary}`
  return Math.max(0.0, Math.min(1.0, Math.max(...passages.map((p) => Math.max(tokenOverlapScore(queryText, p), charVectorSimilarityScore(queryText, p))))))
}

export function mergeDualReviewScores({ primaryScore, reviewScore, primaryReason = '', reviewedReason = '', config = createCaseResearchDefaults() }) {
  const norm = (s) => (s > 1.0 && s <= 100.0 ? s / 100.0 : s < 0 ? 0 : Math.min(1.0, s))
  const p = norm(primaryScore), r = norm(reviewScore)
  const total = Math.max(1e-6, config.dualReviewPrimaryWeight + config.dualReviewSecondaryWeight)
  const pw = config.dualReviewPrimaryWeight / total, sw = config.dualReviewSecondaryWeight / total
  let blended = p * pw + r * sw
  if (p - r > config.dualReviewGapTolerance) blended = Math.min(blended, r + 0.04)
  if (r < config.dualReviewRequiredMin) blended = Math.min(blended, r)
  blended = Math.max(0.0, Math.min(1.0, blended))
  return {
    blended, reason: primaryReason || reviewedReason ? `主判:${primaryReason.slice(0, 90)} | 复核:${reviewedReason.slice(0, 90)}` : '双模型复核完成',
    primaryWeight: pw, secondaryWeight: sw, primaryScore: Number(p.toFixed(4)), reviewScore: Number(r.toFixed(4)), blendedScore: Number(blended.toFixed(4)),
  }
}

function citationSupported(citations, originalText) {
  const haystack = normalizeForMatch(originalText ?? ''), list = Array.isArray(citations) ? citations : []
  if (list.length === 0) return { ok: false, reason: 'no_citations' }
  for (const c of list) {
    const quote = typeof c?.quote === 'string' ? c.quote : ''
    if (!quote.trim()) return { ok: false, reason: 'citation_quote_empty' }
    const needle = normalizeForMatch(quote)
    if (!needle || !haystack.includes(needle)) return { ok: false, reason: 'citation_not_in_source' }
  }
  return { ok: true }
}

function computeHeuristicEntry(candidate, { query, caseSummary, queryText, config, baselineThreshold }) {
  const title = candidate.title ?? '', digest = candidate.digest ?? '', contentText = candidate.contentText ?? ''
  const documentText = `${title} ${digest} ${contentText.slice(0, 2400)}`
  const kw = keywordOverlapScore({ keyword: query, title, caseDigest: digest, contentText })
  const sum = summaryOverlapScore({ caseSummary, title, caseDigest: digest, contentText })
  const bm25 = bm25ProxyScore({ queryText, documentText }), vec = charVectorSimilarityScore(queryText, documentText)
  const pas = passageAlignmentScore({ keyword: query, caseSummary, title, caseDigest: digest, contentText, passageMaxChars: config.passageMaxChars, passageTopK: config.passageTopK })
  const meta = metadataHintScore({ keyword: query, title, caseDigest: digest, contentText }), w = config.recallWeights
  const mixed = w.keyword * kw + w.summary * sum + w.bm25 * bm25 + w.vector * vec + w.passage * pas + w.metadata * meta
  const heuristicScore = Math.max(0.0, Math.min(1.0, Math.max(mixed, kw, sum * 0.95, pas * 0.9)))
  const components = { keyword: Number(kw.toFixed(4)), summary: Number(sum.toFixed(4)), bm25_proxy: Number(bm25.toFixed(4)), char_vector: Number(vec.toFixed(4)), passage: Number(pas.toFixed(4)), metadata: Number(meta.toFixed(4)) }
  const reason = `宽召回混合:kw=${kw.toFixed(2)};sum=${sum.toFixed(2)};bm25_proxy=${bm25.toFixed(2)};char_vector=${vec.toFixed(2)};passage=${pas.toFixed(2)};meta=${meta.toFixed(2)}`
  return {
    heuristicScore, contentText,
    entry: { docId: candidate.docId ?? candidate.caseNumber, caseNumber: candidate.caseNumber, title: candidate.title, heuristic: { score: Number(heuristicScore.toFixed(4)), components, reason, model: 'coarse-heuristic' }, verification: { status: 'unverified', reason: 'scoring_schema_unavailable' }, review: null, combinedScore: heuristicScore, meetsOriginalThreshold: heuristicScore >= baselineThreshold },
  }
}

async function verifyStructuredScore(scoreModel, { queryText, contentText, signal }) {
  let outcome
  try { outcome = await scoreModel({ queryText, originalText: buildCandidateExcerpt(contentText), responseSchema: SCORE_RESPONSE_SCHEMA, signal }) }
  catch (e) { outcome = { ok: false, reason: String(e?.message ?? e).slice(0, 120) } }
  if (outcome?.ok !== true) return { status: 'unverified', reason: `structured_score_unavailable: ${outcome?.reason ?? 'no-outcome'}` }
  const parsed = outcome.parsed, missing = REQUIRED_SCORE_FIELDS.filter((f) => !parsed || typeof parsed[f] !== 'string' || !parsed[f].trim())
  if (missing.length) return { status: 'unverified', reason: `missing_fields:${missing.join('/')}` }
  const citations = citationSupported(parsed.citations, contentText)
  if (!citations.ok) return { status: 'unverified', reason: citations.reason }
  const score = Number(parsed.score)
  return { status: 'verified', ...(Number.isFinite(score) ? { score } : {}), fields: { facts: parsed.facts, relationship: parsed.relationship, issue: parsed.issue, loss: parsed.loss }, citations: parsed.citations }
}

async function applyDualReview(entry, primaryScore, contentText, { queryText, options, config, baselineThreshold, effectiveThreshold }) {
  const blind = options.blind !== false
  let reviewOutcome
  try {
    reviewOutcome = await options.reviewModel({ queryText, originalText: buildCandidateExcerpt(contentText), ...(blind ? {} : { firstPassRationale: entry.heuristic.reason, firstPassScore: primaryScore }), responseSchema: REVIEW_RESPONSE_SCHEMA, signal: options.signal })
  } catch (e) {
    const msg = String(e?.message ?? e)
    reviewOutcome = /超时|timeout/i.test(msg) ? { ok: false, reason: 'review_timeout' } : { ok: false, reason: msg.slice(0, 120) }
  }
  if (reviewOutcome?.ok === true && Number.isFinite(Number(reviewOutcome.parsed?.score))) {
    const secondary = Number(reviewOutcome.parsed.score)
    const merged = mergeDualReviewScores({ primaryScore, reviewScore: secondary, primaryReason: entry.heuristic.reason, reviewedReason: '', config })
    entry.review = { status: 'completed', mode: blind ? 'independent_blind' : 'non_independent', primaryScore: merged.primaryScore, secondaryScore: Number(secondary.toFixed(4)), gap: Number(Math.abs(primaryScore - secondary).toFixed(4)), gapExceedsTolerance: Math.abs(primaryScore - secondary) > config.dualReviewGapTolerance, combinedScore: merged.blendedScore, primaryWeight: merged.primaryWeight, secondaryWeight: merged.secondaryWeight }
    entry.combinedScore = merged.blended; entry.meetsOriginalThreshold = merged.blended >= baselineThreshold; entry.meetsEffectiveThreshold = merged.blended >= effectiveThreshold
  } else {
    entry.review = { status: reviewOutcome?.reason === 'review_timeout' ? 'timeout' : 'failed', mode: blind ? 'independent_blind' : 'non_independent', reason: reviewOutcome?.reason ?? 'no-outcome', primaryScore: Number(primaryScore.toFixed(4)) }
    entry.meetsEffectiveThreshold = primaryScore >= effectiveThreshold
  }
}

export async function scoreCandidates(candidates, options = {}) {
  const config = options.config ?? createCaseResearchDefaults(), query = typeof options.query === 'string' ? options.query : ''
  const caseSummary = options.caseSummary ?? '', queryText = `${query} ${caseSummary}`.trim()
  const baselineThreshold = Number.isFinite(options.thresholdBaseline) ? options.thresholdBaseline : config.adaptiveThresholdFloor
  const decay = Number.isFinite(options.thresholdDecay) ? Math.max(0, options.thresholdDecay) : 0
  const effectiveThreshold = Math.max(config.dualReviewRequiredMin, baselineThreshold - decay)
  const ranked = []
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (!candidate || typeof candidate !== 'object') continue
    const { heuristicScore, contentText, entry } = computeHeuristicEntry(candidate, { query, caseSummary, queryText, config, baselineThreshold })
    if (typeof options.scoreModel === 'function') entry.verification = await verifyStructuredScore(options.scoreModel, { queryText, contentText, signal: options.signal })
    const primaryScore = entry.verification.status === 'verified' && Number.isFinite(entry.verification.score) ? entry.verification.score : heuristicScore
    entry.combinedScore = primaryScore; entry.meetsOriginalThreshold = primaryScore >= baselineThreshold; entry.meetsEffectiveThreshold = primaryScore >= effectiveThreshold
    if (typeof options.reviewModel === 'function' && config.dualReviewEnabled && primaryScore >= config.dualReviewTriggerFloor) {
      await applyDualReview(entry, primaryScore, contentText, { queryText, options, config, baselineThreshold, effectiveThreshold })
    }
    ranked.push(entry)
  }
  ranked.sort((a, b) => b.combinedScore - a.combinedScore)
  return { ranked, threshold: { baseline: baselineThreshold, effective: effectiveThreshold, applied: decay > 0 }, note: '启发式排序，非类案成立/法律正确；bm25_proxy=词长启发式代理分，char_vector=字符 2/3-gram 余弦（无 embedding，不标 sem）。' }
}
