/**
 * 类案检索引擎（P05-W04 / A1301 主项）。
 *
 * 来源登记（主审集中令 2026-12-10：集中 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * - 评分原语取element-templates element-templatesHybridSystem（MIT）backend/apps/legal_research/services/
 *   similarity/scorers.py + passage.py（bm25_proxy/字符向量/token 重合/元信息提示/
 *   段落对齐/候选摘录，JS 就近转写，函数名同源）；反馈学习取 executor_components/
 *   feedback_mixin.py（伪相关反馈：hit rate 调权/反馈词挑选/反馈查询构造/查询
 *   计量 trace）；配置默认值取 similarity/tuning_config.py（六项权重 0.18/0.22/
 *   0.22/0.18/0.16/0.04、feedback_query_limit=3、dual_review 0.62/0.38、
 *   adaptive_threshold_floor=0.76/step=0.025）。
 * - 改了什么（按 A1301 固定步骤）：
 *   ① 编排：主查询先、候选不足再扩展、伪相关反馈最多原配置次数；每条 query 保
 *      { 来源, 候选数, 扫描数, 命中数 } trace 与预算；扩展查询只作候选展示，
 *      不静默改变律师法院/时间/案由强条件。
 *   ② 混分六项/paragraph 权重同源，但如实名：bm25 一律标 bm25_proxy、向量只报
 *      字符向量（char_vector），语义失败/无 embedding 不标 sem；候选自身标题/
 *      摘要不进 query（query 只由本案查询词+本案摘要构成）。
 *   ③ 结构化评分走现 Pi responseSchema + 有界修复：禁止从任意文本数字回填合法
 *      评分（只收结构化字段）；缺事实/关系/争议/损失字段或无可回读原文引文为
 *      未核；零引用/伪引文样本必须落未核。schema 未就绪 → unverified 具名原因，
 *      不做无 schema 猜分。
 *   ④ 双模型合分：二模型默认盲读相同原文不看首分理由（blind=true）；有提示复审
 *      明确标 non_independent；复审超时单独状态不冒双复核成功；阈值衰减显式保
 *      baseline/effective，未达原阈值如实显示。
 *   ⑤ 反馈保存同 P case/source/query-run，重复点击更新同条不累加；权重变动只在
 *      明示范围（后续 run 传入 feedbackTermWeights）生效，默认配置可回退。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyCaseRefsSourceGuard, normalizeCaseNumber, normalizeForMatch } from './case-source-guard.js'

const caseError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

// ── 配置默认值（tuning_config.py 同源） ─────────────────────────
export function createCaseResearchDefaults() {
  return {
    recallWeights: { keyword: 0.18, summary: 0.22, bm25: 0.22, vector: 0.18, passage: 0.16, metadata: 0.04 },
    passageTopK: 5,
    passageMaxChars: 18000,
    passagePreviewMaxChars: 1600,
    feedbackQueryLimit: 3,
    feedbackMinTerms: 3,
    feedbackMinScoreFloor: 0.62,
    feedbackScoreMargin: 0.22,
    dualReviewEnabled: true,
    dualReviewPrimaryWeight: 0.62,
    dualReviewSecondaryWeight: 0.38,
    dualReviewTriggerFloor: 0.6,
    dualReviewGapTolerance: 0.18,
    dualReviewRequiredMin: 0.55,
    adaptiveThresholdFloor: 0.76,
    adaptiveThresholdStep: 0.025,
    // 预算（P05-W04 落点；源调用上限同doc-heuristics list 上限量级）
    budgetMaxSourceCalls: 16,
    // 主查询命中低于该数 → 按扩展候选补查（候选不足再扩展）
    expansionMinCandidates: 5,
  }
}

// ── 评分原语（scorers.py / passage.py 就近转写，逻辑同源） ───────
export function tokenize(text) {
  const raw = (text ?? '').toLowerCase().match(/[一-鿿A-Za-z0-9]{2,10}/g) ?? []
  const stopwords = new Set([
    '以及', '或者', '如果', '因此', '应当', '需要', '有关', '关于', '因为', '但是', '其中', '并且', '法院认为', '本院认为', '原告', '被告',
  ])
  return raw.filter((token) => !stopwords.has(token))
}

export function dedupeTokens(tokens, { maxTokens }) {
  const out = []
  const seen = new Set()
  for (const token of tokens) {
    const key = token.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(token.trim())
    if (out.length >= maxTokens) break
  }
  return out
}

function counterOf(keys) {
  const counter = new Map()
  for (const key of keys) counter.set(key, (counter.get(key) ?? 0) + 1)
  return counter
}

export function charNgrams(text) {
  const normalized = (text ?? '').toLowerCase().replace(/\s+/g, '').slice(0, 2000)
  const counter = new Map()
  if (normalized.length < 2) return counter
  for (const n of [2, 3]) {
    if (normalized.length < n) continue
    for (let i = 0; i + n <= normalized.length; i++) {
      const gram = normalized.slice(i, i + n)
      counter.set(gram, (counter.get(gram) ?? 0) + 1)
    }
  }
  return counter
}

function heuristicIdfWeight(token) {
  const length = token.length
  if (length >= 4) return 1.0
  if (length === 3) return 0.7
  return 0.4
}

/** BM25 代理分（无语料库统计，词长启发式 IDF；如实名 bm25_proxy）。 */
export function bm25ProxyScore({ queryText, documentText }) {
  const queryTokens = tokenize(queryText)
  if (!queryTokens.length) return 0.0
  const docTokens = tokenize(documentText)
  if (!docTokens.length) return 0.0
  const freq = counterOf(docTokens)
  const docLen = Math.max(1, docTokens.length)
  const avgDl = 280.0
  const k1 = 1.2
  const b = 0.75
  let total = 0.0
  let weightSum = 0.0
  for (const token of dedupeTokens(queryTokens, { maxTokens: 20 })) {
    const tf = freq.get(token.toLowerCase()) ?? 0
    if (tf <= 0) continue
    const denom = tf + k1 * (1 - b + (b * docLen) / avgDl)
    if (denom <= 0) continue
    const score = (tf * (k1 + 1)) / denom
    const idf = heuristicIdfWeight(token)
    total += Math.min(1.0, score / 2.3) * idf
    weightSum += idf
  }
  if (weightSum <= 0) return 0.0
  return Math.max(0.0, Math.min(1.0, total / weightSum))
}

/** 字符 2/3-gram 余弦（lexical vector；如实名 char_vector，无 embedding 不标 sem）。 */
export function charVectorSimilarityScore(textA, textB) {
  const gramsA = charNgrams(textA)
  const gramsB = charNgrams(textB)
  if (!gramsA.size || !gramsB.size) return 0.0
  let dot = 0
  for (const [gram, countA] of gramsA) {
    const countB = gramsB.get(gram)
    if (countB) dot += countA * countB
  }
  let normA = 0
  for (const v of gramsA.values()) normA += v * v
  let normB = 0
  for (const v of gramsB.values()) normB += v * v
  normA = Math.sqrt(normA)
  normB = Math.sqrt(normB)
  if (normA <= 0 || normB <= 0) return 0.0
  return Math.max(0.0, Math.min(1.0, dot / (normA * normB)))
}

export function tokenOverlapScore(queryText, text) {
  const queryTokensList = dedupeTokens(tokenize(queryText), { maxTokens: 24 })
  if (!queryTokensList.length) return 0.0
  const haystack = (text ?? '').toLowerCase()
  const matched = queryTokensList.filter((token) => haystack.includes(token.toLowerCase())).length
  return matched / queryTokensList.length
}

export function metadataHintScore({ keyword, title, caseDigest, contentText }) {
  const domainTerms = ['买卖合同', '买卖', '违约', '违约责任', '损失', '赔偿', '价差', '交货', '转卖', '合同价', '市场价格']
  const keywordText = `${keyword} ${title} ${caseDigest}`
  let relevant = domainTerms.filter((term) => keywordText.includes(term))
  if (!relevant.length) relevant = domainTerms.filter((term) => (title + caseDigest).includes(term))
  if (!relevant.length) return 0.0
  const haystack = `${title} ${caseDigest} ${(contentText ?? '').slice(0, 2000)}`
  const matched = relevant.filter((term) => haystack.includes(term)).length
  return Math.max(0.0, Math.min(1.0, matched / Math.max(1, relevant.length)))
}

export function keywordOverlapScore({ keyword, title, caseDigest, contentText }) {
  const rawTokens = (keyword ?? '').toLowerCase().split(/[\s,，;；、]+/)
  const tokens = rawTokens.filter((token) => token && token.length >= 2)
  if (!tokens.length) return 0.0
  const haystack = `${title} ${caseDigest} ${(contentText ?? '').slice(0, 1200)}`.toLowerCase()
  const matched = tokens.filter((token) => haystack.includes(token)).length
  return matched / tokens.length
}

export function summaryOverlapScore({ caseSummary, title, caseDigest, contentText }) {
  const summaryTokens = (caseSummary ?? '').toLowerCase().match(/[一-鿿A-Za-z0-9]{2,}/g) ?? []
  if (!summaryTokens.length) return 0.0
  const stopwords = new Set(['以及', '或者', '如果', '因此', '应当', '需要', '有关', '关于', '因为', '但是', '其中', '并且'])
  const filtered = summaryTokens.filter((token) => !stopwords.has(token) && !/^\d+$/.test(token))
  if (!filtered.length) return 0.0
  const haystack = `${title} ${caseDigest} ${(contentText ?? '').slice(0, 2000)}`.toLowerCase()
  const matched = filtered.filter((token) => haystack.includes(token)).length
  return matched / filtered.length
}

export function focusContentAfterFactMarker(contentText) {
  const text = (contentText ?? '').trim()
  if (!text) return ''
  const markerMatch = text.match(/本院(?:经审理)?查明/)
  if (markerMatch === null) return text
  const focused = text.slice(markerMatch.index).trim()
  if (focused.length < 24) return text
  return focused
}

export function buildCandidateExcerpt(contentText, { maxLen = 3200 } = {}) {
  const text = focusContentAfterFactMarker(contentText)
  if (text.length <= maxLen) return text
  const head = text.slice(0, 1400)
  const middleStart = Math.max(0, Math.floor(text.length / 2) - 450)
  const middle = text.slice(middleStart, middleStart + 900)
  const tail = text.slice(-900)
  return `${head}\n...\n${middle}\n...\n${tail}`
}

// ── 段落对齐（passage.py 同源） ─────────────────────────────────
function splitParagraphs(contentText, { passageMaxChars }) {
  const text = (contentText ?? '').trim()
  if (!text) return []
  const raw = text.split(/\n+/).map((p) => p.trim()).filter(Boolean)
  const out = []
  for (const paragraph of raw) {
    if (paragraph.length <= passageMaxChars) {
      out.push(paragraph)
      continue
    }
    for (let i = 0; i < paragraph.length; i += passageMaxChars) out.push(paragraph.slice(i, i + passageMaxChars))
  }
  return out
}

function dedupePassages(passages) {
  const out = []
  const seen = new Set()
  for (const passage of passages) {
    const key = passage.slice(0, 160)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(passage)
  }
  return out
}

export function selectRelevantPassages({ keyword, caseSummary, title, caseDigest, contentText, maxPassages, passageMaxChars }) {
  const paragraphs = splitParagraphs(contentText, { passageMaxChars })
  if (!paragraphs.length) return []
  const queryText = `${keyword} ${caseSummary} ${title} ${caseDigest}`
  const ranked = []
  for (const paragraph of paragraphs) {
    const overlap = tokenOverlapScore(queryText, paragraph)
    const vector = charVectorSimilarityScore(queryText, paragraph)
    const score = overlap * 0.58 + vector * 0.42
    if (score <= 0) continue
    ranked.push([score, paragraph])
  }
  ranked.sort((a, b) => b[0] - a[0])
  const top = ranked.slice(0, Math.max(1, maxPassages)).map(([, text]) => text)
  if (!top.length) return []
  return dedupePassages(top)
}

export function passageAlignmentScore({ keyword, caseSummary, title, caseDigest, contentText, passageMaxChars, passageTopK }) {
  const passages = selectRelevantPassages({
    keyword,
    caseSummary,
    title,
    caseDigest,
    contentText,
    maxPassages: Math.min(2, passageTopK),
    passageMaxChars,
  })
  if (!passages.length) return 0.0
  const queryText = `${keyword} ${caseSummary}`
  const scores = passages.map((passage) => Math.max(tokenOverlapScore(queryText, passage), charVectorSimilarityScore(queryText, passage)))
  return Math.max(0.0, Math.min(1.0, Math.max(...scores)))
}

// ── 伪相关反馈（feedback_mixin.py 同源转写） ────────────────────
function applyQueryPerformanceFeedback({ searchKeyword, metric, feedbackTermWeights }) {
  const scanned = Math.max(0, metric.scanned | 0)
  const matched = Math.max(0, metric.matched | 0)
  if (scanned <= 0) return
  const hitRate = matched / Math.max(1, scanned)
  const keywordTokens = tokenize(searchKeyword)
  if (!keywordTokens.length) return
  if (matched >= 1 && hitRate >= 0.08) {
    const boost = hitRate >= 0.25 ? 2 : 1
    for (const token of keywordTokens.slice(0, 6)) feedbackTermWeights[token] = (feedbackTermWeights[token] ?? 0) + boost
    return
  }
  if (scanned >= 20 && matched === 0) {
    for (const token of keywordTokens.slice(0, 6)) {
      const old = feedbackTermWeights[token] ?? 0
      if (old <= 0) continue
      const newWeight = Math.max(0, old - 1)
      if (newWeight <= 0) delete feedbackTermWeights[token]
      else feedbackTermWeights[token] = newWeight
    }
  }
}

function pickFeedbackTerms(feedbackTermWeights) {
  if (!Object.keys(feedbackTermWeights).length) return []
  const sortedTerms = Object.entries(feedbackTermWeights).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
  return sortedTerms.slice(0, 6).map(([term]) => term)
}

function updateFeedbackTerms({ feedbackTermWeights, detailTitle, detailDigest, reason, similarityScore, minSimilarity, feedbackMinScoreFloor, feedbackScoreMargin }) {
  const threshold = Math.max(feedbackMinScoreFloor, minSimilarity - feedbackScoreMargin)
  if (similarityScore < threshold) return false
  const text = `${detailTitle} ${detailDigest} ${reason}`
  const tokens = text.match(/[一-鿿A-Za-z0-9]{2,12}/g) ?? []
  if (!tokens.length) return false
  const stopwords = new Set(['法院', '本院', '认为', '原告', '被告', '一审', '二审', '民事', '裁定书', '判决书', '案件', '纠纷', '责任', '相关', '本案', '请求', '争议'])
  const boostedNeedles = ['合同', '买卖', '违约', '赔偿', '损失', '价差', '交货', '转卖', '履行', '代位清偿', '解除合同']
  let updated = false
  for (const raw of tokens) {
    const normalized = raw.trim()
    if (normalized.length < 2 || stopwords.has(normalized) || /^\d+$/.test(normalized)) continue
    const weight = boostedNeedles.some((needle) => normalized.includes(needle)) ? 2 : 1
    const old = feedbackTermWeights[normalized] ?? 0
    feedbackTermWeights[normalized] = old + weight
    if (feedbackTermWeights[normalized] !== old) updated = true
  }
  return updated
}

function buildFeedbackSearchKeyword({ keyword, caseSummary, feedbackTerms }) {
  // 原实现以查询词为主干、反馈词补强；候选自身标题/摘要不进 query（A1301 步骤2）。
  return [keyword, ...feedbackTerms].filter(Boolean).join(' ')
}

function maybeAppendFeedbackQuery({ queryPlan, feedbackTermWeights, keyword, caseSummary, minTerms }) {
  if (queryPlan.feedbackQueries.length >= queryPlan.feedbackQueryLimit) return ''
  const feedbackTerms = pickFeedbackTerms(feedbackTermWeights)
  if (feedbackTerms.length < Math.max(1, minTerms)) return ''
  const query = buildFeedbackSearchKeyword({ keyword, caseSummary, feedbackTerms })
  const normalized = query.trim().toLowerCase()
  if (!normalized || queryPlan.seenQueries.has(normalized)) return ''
  queryPlan.seenQueries.add(normalized)
  queryPlan.feedbackQueries.push(query)
  return query
}

// ── 结构化评分 + 双模型复审 ─────────────────────────────────────
const REQUIRED_SCORE_FIELDS = ['facts', 'relationship', 'issue', 'loss']

/**
 * 双模型合分（scoring_mixin.merge_dual_review_scores 逐行同源转写）：
 * blended = p*pw + r*sw；主复核差超 gap_tolerance → blended 封顶 r+0.04；
 * 复核分 < required_min → blended 封顶 r；结果夹 [0,1]。四组复审场景
 * （主0.8复0.3 / 主0.3复0.8 / 复审超时 / 阈值降低）都经本函数取真实合分。
 */
export function mergeDualReviewScores({ primaryScore, reviewScore, primaryReason = '', reviewedReason = '', config = createCaseResearchDefaults() }) {
  const normalize = (score) => (score > 1.0 && score <= 100.0 ? score / 100.0 : score < 0 ? 0 : Math.min(1.0, score))
  const p = normalize(primaryScore)
  const r = normalize(reviewScore)
  const total = Math.max(1e-6, config.dualReviewPrimaryWeight + config.dualReviewSecondaryWeight)
  const pw = config.dualReviewPrimaryWeight / total
  const sw = config.dualReviewSecondaryWeight / total
  let blended = p * pw + r * sw
  const disagreement = p - r
  if (disagreement > config.dualReviewGapTolerance) blended = Math.min(blended, r + 0.04)
  if (r < config.dualReviewRequiredMin) blended = Math.min(blended, r)
  blended = Math.max(0.0, Math.min(1.0, blended))
  return {
    blended,
    reason: primaryReason || reviewedReason ? `主判:${primaryReason.slice(0, 90)} | 复核:${reviewedReason.slice(0, 90)}` : '双模型复核完成',
    primaryWeight: pw,
    secondaryWeight: sw,
    primaryScore: Number(p.toFixed(4)),
    reviewScore: Number(r.toFixed(4)),
    blendedScore: Number(blended.toFixed(4)),
  }
}

function citationSupported(citations, originalText) {
  const haystack = normalizeForMatch(originalText ?? '')
  const list = Array.isArray(citations) ? citations : []
  if (list.length === 0) return { ok: false, reason: 'no_citations' }
  for (const citation of list) {
    const quote = typeof citation?.quote === 'string' ? citation.quote : ''
    if (!quote.trim()) return { ok: false, reason: 'citation_quote_empty' }
    const needle = normalizeForMatch(quote)
    if (!needle || !haystack.includes(needle)) return { ok: false, reason: 'citation_not_in_source' }
  }
  return { ok: true }
}

/**
 * 六项混分（service.py 宽召回同源）+ 结构化核验 + 双模型合分。
 * @param candidates [{docId, caseNumber, title, digest, contentText, ...}]
 * @param options {query, caseSummary, config?, scoreModel?, reviewModel?, blind?,
 *   thresholdBaseline?, thresholdDecay?, signal?}
 *   - scoreModel/reviewModel: async ({queryText, originalText, responseSchema}) →
 *     {ok:true, parsed:{facts,relationship,issue,loss,citations,score}} | {ok:false, reason}
 *     （结构化通道；任何非 ok 一律落 unverified，不从文本回填数字）。
 *   - blind 默认 true：复审 prompt 不带首分理由（盲读相同原文）；false=有提示复审，
 *     明确标 non_independent。
 * @returns {ranked, threshold:{baseline, effective, applied}, note}
 */
export async function scoreCandidates(candidates, options = {}) {
  const config = options.config ?? createCaseResearchDefaults()
  const query = typeof options.query === 'string' ? options.query : ''
  // query 只由本案查询词+本案摘要构成：候选自身标题/摘要不进 query
  const queryText = `${query} ${options.caseSummary ?? ''}`.trim()
  const baselineThreshold = Number.isFinite(options.thresholdBaseline) ? options.thresholdBaseline : config.adaptiveThresholdFloor
  const decay = Number.isFinite(options.thresholdDecay) ? Math.max(0, options.thresholdDecay) : 0
  const effectiveThreshold = Math.max(config.dualReviewRequiredMin, baselineThreshold - decay)
  const threshold = { baseline: baselineThreshold, effective: effectiveThreshold, applied: decay > 0 }

  const ranked = []
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (!candidate || typeof candidate !== 'object') continue
    const title = candidate.title ?? ''
    const digest = candidate.digest ?? ''
    const contentText = candidate.contentText ?? ''
    const documentText = `${title} ${digest} ${contentText.slice(0, 2400)}`
    const keywordOverlap = keywordOverlapScore({ keyword: query, title, caseDigest: digest, contentText })
    const summaryOverlap = summaryOverlapScore({ caseSummary: options.caseSummary ?? '', title, caseDigest: digest, contentText })
    const bm25Score = bm25ProxyScore({ queryText, documentText })
    const vectorScore = charVectorSimilarityScore(queryText, documentText)
    const passageScore = passageAlignmentScore({
      keyword: query,
      caseSummary: options.caseSummary ?? '',
      title,
      caseDigest: digest,
      contentText,
      passageMaxChars: config.passageMaxChars,
      passageTopK: config.passageTopK,
    })
    const metadataScore = metadataHintScore({ keyword: query, title, caseDigest: digest, contentText })
    const w = config.recallWeights
    const mixedScore =
      w.keyword * keywordOverlap + w.summary * summaryOverlap + w.bm25 * bm25Score + w.vector * vectorScore + w.passage * passageScore + w.metadata * metadataScore
    // service.py 同源兜底：max(mixed, kw, sum*0.95, passage*0.9)
    const heuristicScore = Math.max(0.0, Math.min(1.0, Math.max(mixedScore, keywordOverlap, summaryOverlap * 0.95, passageScore * 0.9)))
    const components = {
      keyword: Number(keywordOverlap.toFixed(4)),
      summary: Number(summaryOverlap.toFixed(4)),
      // 如实名：bm25 是代理分（词长启发式 IDF，非语料库统计）
      bm25_proxy: Number(bm25Score.toFixed(4)),
      // 如实名：无 embedding，只报字符向量；语义失败/缺席不再标 sem
      char_vector: Number(vectorScore.toFixed(4)),
      passage: Number(passageScore.toFixed(4)),
      metadata: Number(metadataScore.toFixed(4)),
    }
    const reason =
      `宽召回混合:kw=${keywordOverlap.toFixed(2)};sum=${summaryOverlap.toFixed(2)};` +
      `bm25_proxy=${bm25Score.toFixed(2)};char_vector=${vectorScore.toFixed(2)};` +
      `passage=${passageScore.toFixed(2)};meta=${metadataScore.toFixed(2)}`

    const entry = {
      docId: candidate.docId ?? candidate.caseNumber,
      caseNumber: candidate.caseNumber,
      title: candidate.title,
      heuristic: { score: Number(heuristicScore.toFixed(4)), components, reason, model: 'coarse-heuristic' },
      verification: { status: 'unverified', reason: 'scoring_schema_unavailable' },
      review: null,
      combinedScore: heuristicScore,
      meetsOriginalThreshold: heuristicScore >= baselineThreshold,
    }

    // 结构化评分（Pi responseSchema + 有界修复；无 schema 具名 unverified，不猜分）
    if (typeof options.scoreModel === 'function') {
      let outcome
      try {
        outcome = await options.scoreModel({
          queryText,
          originalText: buildCandidateExcerpt(contentText),
          responseSchema: SCORE_RESPONSE_SCHEMA,
          signal: options.signal,
        })
      } catch (error) {
        outcome = { ok: false, reason: String(error?.message ?? error).slice(0, 120) }
      }
      if (outcome?.ok !== true) {
        entry.verification = { status: 'unverified', reason: `structured_score_unavailable: ${outcome?.reason ?? 'no-outcome'}` }
      } else {
        const parsed = outcome.parsed
        const missing = REQUIRED_SCORE_FIELDS.filter((field) => !parsed || typeof parsed[field] !== 'string' || !parsed[field].trim())
        if (missing.length) {
          entry.verification = { status: 'unverified', reason: `missing_fields:${missing.join('/')}` }
        } else {
          const citations = citationSupported(parsed.citations, contentText)
          if (!citations.ok) {
            // 零引用/伪引文/空引文：一律未核（原 0.95 无引用、0.72 伪引用样本落此）
            entry.verification = { status: 'unverified', reason: citations.reason }
          } else {
            const parsedScore = Number(parsed.score)
            entry.verification = {
              status: 'verified',
              ...(Number.isFinite(parsedScore) ? { score: parsedScore } : {}),
              fields: { facts: parsed.facts, relationship: parsed.relationship, issue: parsed.issue, loss: parsed.loss },
              citations: parsed.citations,
            }
          }
        }
      }
    }

    // 双模型复审（默认盲读相同原文不看首分理由；trigger_floor 同源）
    const primaryScore = entry.verification.status === 'verified' && Number.isFinite(entry.verification.score) ? entry.verification.score : heuristicScore
    // 展示分=主分（结构化核验分优先于启发式）；复审完成后由合分覆盖
    entry.combinedScore = primaryScore
    entry.meetsOriginalThreshold = primaryScore >= baselineThreshold
    entry.meetsEffectiveThreshold = primaryScore >= effectiveThreshold
    if (typeof options.reviewModel === 'function' && config.dualReviewEnabled && primaryScore >= config.dualReviewTriggerFloor) {
      const blind = options.blind !== false
      let reviewOutcome
      try {
        reviewOutcome = await options.reviewModel({
          queryText,
          originalText: buildCandidateExcerpt(contentText),
          // 盲读：不带首分理由（blind=false 时才附首分理由=有提示复审）
          ...(blind ? {} : { firstPassRationale: entry.heuristic.reason, firstPassScore: primaryScore }),
          responseSchema: REVIEW_RESPONSE_SCHEMA,
          signal: options.signal,
        })
      } catch (error) {
        const message = String(error?.message ?? error)
        reviewOutcome = /超时|timeout/i.test(message) ? { ok: false, reason: 'review_timeout' } : { ok: false, reason: message.slice(0, 120) }
      }
      if (reviewOutcome?.ok === true && Number.isFinite(Number(reviewOutcome.parsed?.score))) {
        const secondary = Number(reviewOutcome.parsed.score)
        const merged = mergeDualReviewScores({ primaryScore, reviewScore: secondary, primaryReason: entry.heuristic.reason, reviewedReason: '', config })
        entry.review = {
          status: 'completed',
          mode: blind ? 'independent_blind' : 'non_independent',
          primaryScore: merged.primaryScore,
          secondaryScore: Number(secondary.toFixed(4)),
          gap: Number(Math.abs(primaryScore - secondary).toFixed(4)),
          gapExceedsTolerance: Math.abs(primaryScore - secondary) > config.dualReviewGapTolerance,
          combinedScore: merged.blendedScore,
          primaryWeight: merged.primaryWeight,
          secondaryWeight: merged.secondaryWeight,
        }
        entry.combinedScore = merged.blended
        entry.meetsOriginalThreshold = merged.blended >= baselineThreshold
        entry.meetsEffectiveThreshold = merged.blended >= effectiveThreshold
      } else {
        // 复审超时/失败：单独状态，不冒双复核成功；保首分与 baseline/effective
        entry.review = {
          status: reviewOutcome?.reason === 'review_timeout' ? 'timeout' : 'failed',
          mode: blind ? 'independent_blind' : 'non_independent',
          reason: reviewOutcome?.reason ?? 'no-outcome',
          primaryScore: Number(primaryScore.toFixed(4)),
        }
        entry.meetsEffectiveThreshold = primaryScore >= effectiveThreshold
      }
    }
    ranked.push(entry)
  }
  ranked.sort((a, b) => b.combinedScore - a.combinedScore)
  return {
    ranked,
    threshold,
    note: '启发式排序，非类案成立/法律正确；bm25_proxy=词长启发式代理分，char_vector=字符 2/3-gram 余弦（无 embedding，不标 sem）。',
  }
}

const SCORE_RESPONSE_SCHEMA = {
  type: 'object',
  required: ['facts', 'relationship', 'issue', 'loss', 'citations'],
  properties: {
    facts: { type: 'string' },
    relationship: { type: 'string' },
    issue: { type: 'string' },
    loss: { type: 'string' },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        required: ['quote'],
        properties: { quote: { type: 'string' } },
      },
    },
    score: { type: 'number' },
  },
}
const REVIEW_RESPONSE_SCHEMA = {
  type: 'object',
  required: ['score'],
  properties: { score: { type: 'number' }, rationale: { type: 'string' } },
}

// ── 律师反馈（LegalResearchFeedbackType 同源：hit_true/hit_false/missed_case） ──
const FEEDBACK_LABELS = new Set(['hit_true', 'hit_false', 'missed_case'])

function loadFeedbackEntries(dataDir) {
  let raw
  try {
    raw = readFileSync(join(dataDir, 'legal', 'case-research-feedback.json'), 'utf8')
  } catch {
    return []
  }
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw caseError('case_feedback_store_corrupt', 'case-research-feedback.json 不是数组', 500)
  return parsed
}

function saveFeedbackEntries(dataDir, entries) {
  mkdirSync(join(dataDir, 'legal'), { recursive: true })
  writeFileSync(join(dataDir, 'legal', 'case-research-feedback.json'), JSON.stringify(entries), 'utf8')
}

/**
 * 律师相关/误报/漏案标签（A1301 步骤5）：同 P case/source/query-run 一条记录，
 * 重复点击更新同条不累加（同键覆盖 + updatedAt 刷新）；计数按 scope（caseId::
 * sourceId）重算；权重变动只作用于明示范围（后续 run 传 feedbackTermWeights），
 * 默认配置可回退、不全局污染。
 * @param input {caseId, sourceId, runId, docId, label}
 * @param ports {dataDir}
 */
export function collectFeedback(input, ports) {
  const caseId = String(input?.caseId ?? '').trim()
  const sourceId = String(input?.sourceId ?? '').trim()
  const runId = String(input?.runId ?? '').trim()
  const docId = String(input?.docId ?? '').trim()
  const label = String(input?.label ?? '').trim()
  if (!caseId || !sourceId || !runId || !docId) throw caseError('validation_error', 'collectFeedback 需要 caseId/sourceId/runId/docId 全部非空', 400)
  if (!FEEDBACK_LABELS.has(label)) throw caseError('validation_error', `label 只接受 hit_true/hit_false/missed_case，收到：${label}`, 400)
  const dataDir = ports?.dataDir
  if (!dataDir) throw caseError('law_storage_unavailable', '数据目录未配置，反馈无法落盘', 503)
  const entries = loadFeedbackEntries(dataDir)
  const key = `${caseId}::${sourceId}::${runId}::${docId}`
  const existing = entries.find((entry) => entry.key === key)
  const updated = existing
    ? { ...existing, label, updatedAt: new Date().toISOString() }
    : { key, caseId, sourceId, runId, docId, label, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  if (existing) Object.assign(existing, updated)
  else entries.push(updated)
  saveFeedbackEntries(dataDir, entries)
  const scopeEntries = entries.filter((entry) => entry.caseId === caseId && entry.sourceId === sourceId)
  const counters = {
    positive: scopeEntries.filter((entry) => entry.label === 'hit_true').length,
    negative: scopeEntries.filter((entry) => entry.label === 'hit_false').length,
    missed: scopeEntries.filter((entry) => entry.label === 'missed_case').length,
  }
  return {
    ok: true,
    key,
    label,
    updatedExisting: Boolean(existing),
    counters,
    note: '同 case/source/query-run 重复点击更新同条不累加；权重变动只作用于后续 run 的明示范围。',
  }
}

// ── 编排（主查询先、扩展、伪相关反馈、trace/预算、guard 收口） ──
function assertNotAborted(signal) {
  if (signal?.aborted) throw caseError('cancelled', '已取消', 409)
}

/**
 * 类案检索编排（A1301）。
 * @param input {query, caseSummary?, caseId?, sources:[{toolId,label?}],
 *   expansionQueries?, feedbackTermWeights?, signal?, runId?}
 * @param ports {callSourceTool(toolId,args,signal)→{data,isError,rawText,callId},
 *   allowedSourceTools, loadRuns(), saveRuns(runs), newId(),
 *   scoreModel?, reviewModel?, guard? {getTurnToolResults(threadId,turnId),
 *   allowedSourceTools}, thresholdBaseline?, thresholdDecay?, blind?}
 * @returns {runId, trace, budget, duplicates, cards, guardCounts, scores, cancelled?, failures}
 */
export async function runCaseResearch(input, ports) {
  const query = typeof input?.query === 'string' ? input.query.trim() : ''
  if (!query) throw caseError('validation_error', 'case_research_run 需要非空 query', 400)
  const config = ports.config ?? createCaseResearchDefaults()
  const allowed = ports.allowedSourceTools instanceof Set ? ports.allowedSourceTools : new Set(ports.allowedSourceTools ?? [])
  const sources = (Array.isArray(input?.sources) ? input.sources : []).filter((source) => source?.toolId && allowed.has(source.toolId))
  const skippedSources = (Array.isArray(input?.sources) ? input.sources : [])
    .filter((source) => !source?.toolId || !allowed.has(source.toolId))
    .map((source) => ({ toolId: source?.toolId ?? null, reason: 'not_case_source' }))
  if (sources.length === 0) throw caseError('case_source_not_configured', '无已连接的司法案例源（目录未配置案例检索工具），case_research_run 具名不可用', 503)

  const runs = ports.loadRuns()
  const runId = input?.runId || ports.newId()
  // 断点续跑：同 runId 复用已存记录（重启恢复——run 状态与 trace 重开一致）
  let record = runs.find((run) => run.runId === runId)
  if (!record) {
    record = {
      runId,
      query,
      caseId: input?.caseId ?? null,
      sources: sources.map((source) => ({ toolId: source.toolId, label: source.label ?? source.toolId })),
      skippedSources,
      status: 'running',
      trace: [],
      duplicates: {},
      failures: [],
      cancelled: false,
      cards: [],
      guardCounts: null,
      createdAt: new Date().toISOString(),
    }
    runs.push(record)
  }
  const persist = () => ports.saveRuns(runs)
  persist()

  const spentCalls = { count: 0 }
  const failures = record.failures
  const queryPlan = {
    primaryQueries: [query],
    expansionQueries: [],
    feedbackQueries: [],
    feedbackQueryLimit: config.feedbackQueryLimit,
    minTerms: config.feedbackMinTerms,
    seenQueries: new Set([query.trim().toLowerCase()]),
  }
  for (const raw of Array.isArray(input?.expansionQueries) ? input.expansionQueries : []) {
    const candidateQuery = typeof raw === 'string' ? raw.trim() : ''
    if (!candidateQuery) continue
    const normalized = candidateQuery.toLowerCase()
    if (queryPlan.seenQueries.has(normalized)) continue
    queryPlan.seenQueries.add(normalized)
    queryPlan.expansionQueries.push(candidateQuery)
  }
  const feedbackTermWeights = { ...(input?.feedbackTermWeights ?? {}) }

  /** 单条查询执行：预算内对每个已连接案例源各调一次，trace 记 {来源,候选,扫描,命中}。 */
  const executeQuery = async (queryText, kind) => {
    assertNotAborted(input?.signal)
    const traceEntry = { query: queryText, kind, calls: [], candidates: 0, scanned: 0, matched: 0, callIds: [] }
    for (const source of sources) {
      if (spentCalls.count >= config.budgetMaxSourceCalls) {
        traceEntry.calls.push({ toolId: source.toolId, source: source.label ?? source.toolId, status: 'budget_exhausted', candidates: 0, scanned: 0 })
        continue
      }
      assertNotAborted(input?.signal)
      spentCalls.count += 1
      let result
      try {
        result = await ports.callSourceTool(source.toolId, { query: queryText, caseSummary: input?.caseSummary ?? '', court: input?.court, causeOfAction: input?.causeOfAction, timeRange: input?.timeRange }, input?.signal)
      } catch (error) {
        if (error?.code === 'cancelled') throw error
        failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: /AUTH|授权|无权/i.test(String(error?.code ?? '') + String(error?.message ?? '')) ? 'unauthorized' : 'error', message: String(error?.message ?? error).slice(0, 160) })
        traceEntry.calls.push({ toolId: source.toolId, source: source.label ?? source.toolId, status: 'error', candidates: 0, scanned: 0, message: String(error?.message ?? error).slice(0, 120) })
        continue
      }
      traceEntry.callIds.push(result?.callId ?? null)
      if (result?.isError) {
        failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: 'tool_error', message: String(result?.rawText ?? '数据源返回错误').slice(0, 160) })
        traceEntry.calls.push({ toolId: source.toolId, source: source.label ?? source.toolId, status: 'tool_error', candidates: 0, scanned: 0 })
        continue
      }
      const data = result?.data
      const items = Array.isArray(data) ? data : Array.isArray(data?.lst) ? data.lst : Array.isArray(data?.items) ? data.items : Array.isArray(data?.Data) ? data.Data : []
      const truncated = Boolean(data?.has_more) || (Number.isFinite(Number(data?.total)) && Number(data.total) > items.length)
      // 重复 docId 去重计数可见
      let scannedCount = 0
      let duplicateCount = 0
      for (const item of items) {
        const id = item?.doc_id ?? item?.docId ?? item?.case_number ?? item?.['案号'] ?? null
        if (id === null) continue
        scannedCount += 1
        const dedupeKey = `${source.toolId}::${id}`
        if (record.duplicates[dedupeKey]) {
          duplicateCount += 1
          continue
        }
        record.duplicates[dedupeKey] = true
        const rawNo = (typeof item.case_number === 'string' && item.case_number.trim()) || (typeof item['案号'] === 'string' && item['案号'].trim()) || ''
        traceEntry.matched += rawNo ? 1 : 0
        traceEntry.candidates += 1
        recordTraceCandidate(source, result, item, rawNo)
      }
      traceEntry.scanned += scannedCount
      traceEntry.calls.push({
        toolId: source.toolId,
        source: source.label ?? source.toolId,
        status: 'ok',
        candidates: traceEntry.candidates,
        scanned: scannedCount,
        duplicates: duplicateCount,
        truncated,
      })
      applyQueryPerformanceFeedback({ searchKeyword: queryText, metric: { scanned: scannedCount, matched: traceEntry.matched }, feedbackTermWeights })
    }
    record.trace.push(traceEntry)
    persist()
    return traceEntry
  }

  const candidatePool = []
  const seenCandidates = new Set()
  const recordTraceCandidate = (source, result, item, rawNo) => {
    const key = `${source.toolId}::${item.doc_id ?? item.docId ?? item.case_number ?? item['案号']}`
    if (seenCandidates.has(key)) return
    seenCandidates.add(key)
    candidatePool.push({
      docId: String(item.doc_id ?? item.docId ?? rawNo ?? key),
      caseNumber: rawNo ? normalizeCaseNumber(rawNo) : undefined,
      caseNumberRaw: rawNo || undefined,
      title: typeof item.title === 'string' ? item.title : undefined,
      digest: typeof item.case_digest === 'string' ? item.case_digest : typeof item.digest === 'string' ? item.digest : undefined,
      contentText: typeof item.content_text === 'string' ? item.content_text : undefined,
      court: typeof item.court === 'string' ? item.court : undefined,
      judgmentDate: typeof item.judgment_date === 'string' ? item.judgment_date : undefined,
      url: typeof item.url === 'string' ? item.url : undefined,
      downloadFailed: item.download_failed === true || item.pdf_available === false,
      source: source.label ?? source.toolId,
      toolId: source.toolId,
      callId: result?.callId ?? null,
    })
  }

  try {
    // 1) 主查询先
    const primaryTrace = await executeQuery(query, 'primary')
    // 2) 候选不足再扩展（扩展查询只作候选展示，不改律师强条件）
    if (primaryTrace.matched < (input?.minCandidates ?? config.expansionMinCandidates) && queryPlan.expansionQueries.length) {
      for (const expansionQuery of queryPlan.expansionQueries) {
        assertNotAborted(input?.signal)
        await executeQuery(expansionQuery, 'expansion')
      }
    }
    // 3) 伪相关反馈最多原配置次数（反馈词权重同源；候选自身标题/摘要不进 query）
    let lastTrace = record.trace[record.trace.length - 1]
    while (queryPlan.feedbackQueries.length < queryPlan.feedbackQueryLimit) {
      assertNotAborted(input?.signal)
      const feedbackQuery = maybeAppendFeedbackQuery({ queryPlan, feedbackTermWeights, keyword: query, caseSummary: input?.caseSummary ?? '', minTerms: queryPlan.minTerms })
      if (!feedbackQuery) break
      lastTrace = await executeQuery(feedbackQuery, 'feedback')
      for (const candidate of candidatePool.slice(0, 10)) {
        updateFeedbackTerms({
          feedbackTermWeights,
          detailTitle: candidate.title ?? '',
          detailDigest: candidate.digest ?? '',
          reason: candidate.digest ?? candidate.title ?? '',
          similarityScore: candidatePool.length ? 1 : 0,
          minSimilarity: config.feedbackMinScoreFloor,
          feedbackMinScoreFloor: config.feedbackMinScoreFloor,
          feedbackScoreMargin: config.feedbackScoreMargin,
        })
      }
      if (lastTrace.matched === 0 && lastTrace.scanned === 0) break
    }

    // 评分 + 双模型复审（结构化通道；无 schema/无模型时 unverified 具名）
    var scores = await scoreCandidates(candidatePool, {
      query,
      caseSummary: input?.caseSummary ?? '',
      config,
      scoreModel: ports.scoreModel,
      reviewModel: ports.reviewModel,
      blind: ports.blind,
      thresholdBaseline: ports.thresholdBaseline,
      thresholdDecay: ports.thresholdDecay,
      signal: input?.signal,
    })
  } catch (error) {
    if (error?.code !== 'cancelled') throw error
    // 取消立即停止：不产生新卡、不遗留半截报告；run 记录为已取消（trace 保留）
    record.status = 'cancelled'
    record.cancelled = true
    record.cards = []
    record.budget = { spentSourceCalls: spentCalls.count, limit: config.budgetMaxSourceCalls, queries: record.trace.length }
    persist()
    return {
      ok: true,
      runId,
      cancelled: true,
      trace: record.trace,
      budget: record.budget,
      cards: [],
      guardCounts: null,
      failures,
      note: '已取消：立即停止，不产生新卡不遗留半截报告；run 状态与 trace 已落盘可重开。',
    }
  }

  // 类案卡（只标范围真实面；guard 收口在后）
  const cards = scores.ranked.map((entry) => {
    const candidate = candidatePool.find((item) => item.docId === entry.docId) ?? {}
    const hasFullText = typeof candidate.contentText === 'string' && candidate.contentText.trim().length > 0
    const attachmentStatus = candidate.downloadFailed ? 'download_failed' : hasFullText ? 'full_text' : 'summary_only'
    return {
      docId: entry.docId,
      caseNo: candidate.caseNumberRaw ?? entry.caseNumber ?? candidate.docId,
      title: candidate.title ?? null,
      source: candidate.source ?? null,
      callId: candidate.callId ?? null,
      sourceUrl: candidate.url ?? null,
      attachmentStatus,
      scopeNote: attachmentStatus === 'download_failed' ? '正文可读，PDF 附件不可下载（附件状态分开）' : hasFullText ? '正文可读' : '范围不足：只有摘要，原文未取得',
    }
  })

  // 报告收口一律过 applyCaseRefsSourceGuard（失败/取消不产生新卡）；工具结果读面
  // 由 index.js 注入（ports.guard.buildEvidence(threadId,turnId) → collectCaseEvidence）
  let guardCounts = null
  let finalCards = cards
  if (ports.guard && typeof ports.guard.buildEvidence === 'function') {
    const evidence = await ports.guard.buildEvidence(input?.threadId, input?.turnId)
    const status = input?.signal?.aborted ? 'cancelled' : failures.length && candidatePool.length === 0 ? 'failed' : 'completed'
    const guardResult = applyCaseRefsSourceGuard({
      appendix: { caseRefs: { items: cards.map((card) => ({ caseNo: card.caseNo, docId: card.docId, callId: card.callId, sourceUrl: card.sourceUrl })) } },
      status,
      evidence,
    })
    const keptKeys = new Set((guardResult.appendix?.caseRefs?.items ?? []).map((item) => `${item.docId}`))
    finalCards = cards
      .filter((card) => keptKeys.has(`${card.docId}`))
      .map((card) => ({ ...card, unverified: !(evidence.outputs.length > 0) || undefined }))
      .map((card) => ({ ...card, pendingVerification: !card.unverified && card.attachmentStatus === 'summary_only' ? true : undefined }))
    guardCounts = {
      droppedCount: guardResult.droppedCount,
      keptCount: guardResult.keptCount,
      unverifiedOnTruncated: guardResult.unverifiedOnTruncated,
      limitations: guardResult.limitations,
    }
  }

  record.status = input?.signal?.aborted ? 'cancelled' : scores.ranked.length ? 'completed' : failures.length ? 'failed' : 'completed'
  record.cancelled = input?.signal?.aborted === true
  record.cards = finalCards
  record.guardCounts = guardCounts
  record.budget = { spentSourceCalls: spentCalls.count, limit: config.budgetMaxSourceCalls, queries: record.trace.length }
  record.scores = scores.ranked
  record.threshold = scores.threshold
  // Weike DOM 分支（可选源叶子）：未配置受管端点时具名不可用，MCP 查询链不受影响
  const weikeAvailable = Boolean(ports.weike && typeof ports.weike.endpoint === 'function' && ports.weike.endpoint())
  const weikeState = weikeAvailable
    ? { available: true }
    : { available: false, reason: 'weike_endpoint_not_configured', note: 'weike DOM 分支具名不可用（未配置受管浏览器端点）；MCP 查询链不受影响' }
  record.weike = weikeState
  persist()

  return {
    ok: true,
    runId,
    trace: record.trace,
    budget: record.budget,
    duplicateCount: Object.keys(record.duplicates).length,
    failures,
    skippedSources,
    cards: finalCards,
    guardCounts,
    scores: scores.ranked,
    threshold: scores.threshold,
    note: scores.note,
    cancelled: record.cancelled,
    weike: weikeState,
  }
}

/**
 * run 状态读取（重启恢复：run 状态与 trace 重开一致）。
 * @param ports {loadRuns()}
 */
export function caseResearchStatus(runId, ports) {
  const runs = ports.loadRuns()
  const run = runs.find((entry) => entry.runId === runId)
  if (!run) throw caseError('not_found', `未找到该类案检索 run：${runId}`, 404)
  return {
    ok: true,
    runId,
    status: run.status,
    cancelled: run.cancelled === true,
    trace: run.trace,
    budget: run.budget,
    guardCounts: run.guardCounts,
    cards: run.cards,
    threshold: run.threshold,
    createdAt: run.createdAt,
  }
}
