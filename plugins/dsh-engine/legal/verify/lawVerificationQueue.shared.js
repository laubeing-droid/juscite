/** Pure citation judge, anchor keyword extraction, status payload, and idempotent queue. */
export const DEFAULT_VERIFY_THRESHOLDS = { overlapThreshold: 0.6 }
export const TRUNCATION_LIMITATION_NOTE = '命中片段疑似跨条连排截断，内容可能不完整'

const SENTENCE_BOUNDARY = /[。！？；!?;\n\r]/
const CITATION_MARKUP_PATTERN = /《[^《》\r\n]{0,60}》|第\s*[〇零一二三四五六七八九十百千万两0-9]+\s*条(?:之[〇零一二三四五六七八九十百千万两0-9]+)?/g
const MIN_KEYWORD_LENGTH = 2
const STOPWORDS = new Set(['本条', '依照', '根据', '依据', '规定', '应当', '可以', '或者', '以及', '但是', '不得', '其他'])
const SENTENCE_END_PATTERN = /[。！？；]$/
const ELLIPSIS_TAIL_PATTERN = /(\.\.\.|…)$/

const unverifiedVerdict = () => ({ status: 'unverified', overlapRatio: null, matchedFragment: null, limitationNote: null })
const usableKeywords = (kw) => (Array.isArray(kw) ? kw.filter((k) => typeof k === 'string' && k.trim() !== '').map((k) => k.trim()) : [])
const overlapRatioOf = (keywords, fragment) => keywords.length === 0 ? 0 : keywords.filter((k) => fragment.includes(k)).length / keywords.length
const limitationOf = (fragment) => { const t = fragment.replace(/\s+$/, ''); return (ELLIPSIS_TAIL_PATTERN.test(t) || !SENTENCE_END_PATTERN.test(t)) ? TRUNCATION_LIMITATION_NOTE : null }

export function judgeCitation(input) {
  if (!input || typeof input !== 'object' || !input.lookup || typeof input.lookup !== 'object') return unverifiedVerdict()
  const { lookup } = input
  if (lookup.kind === 'not_found') return { status: 'not_found', overlapRatio: null, matchedFragment: null, limitationNote: null }
  if (lookup.kind !== 'hit') return unverifiedVerdict()
  const fragments = Array.isArray(lookup.fragments) ? lookup.fragments.filter((f) => typeof f === 'string') : []
  if (fragments.length === 0) return { status: 'not_found', overlapRatio: null, matchedFragment: null, limitationNote: null }
  const keywords = usableKeywords(input.aiKeywords)
  if (keywords.length === 0) return unverifiedVerdict()
  let bestRatio = -1, bestFragment = fragments[0]
  for (const fragment of fragments) {
    const ratio = overlapRatioOf(keywords, fragment)
    if (ratio > bestRatio) { bestRatio = ratio; bestFragment = fragment }
  }
  const rawThreshold = input.thresholds?.overlapThreshold
  const threshold = typeof rawThreshold === 'number' && Number.isFinite(rawThreshold) ? rawThreshold : DEFAULT_VERIFY_THRESHOLDS.overlapThreshold
  return { status: bestRatio >= threshold ? 'verified' : 'mismatched', overlapRatio: bestRatio, matchedFragment: bestFragment, limitationNote: limitationOf(bestFragment) }
}

export function extractAnchorSentence(text, anchor) {
  if (typeof text !== 'string' || text === '') return ''
  const start = Math.max(0, Math.min(anchor.start, text.length)), end = Math.max(start, Math.min(anchor.end, text.length))
  let left = start, right = end
  while (left > 0 && !SENTENCE_BOUNDARY.test(text[left - 1])) left -= 1
  while (right < text.length && !SENTENCE_BOUNDARY.test(text[right])) right += 1
  return text.slice(left, right).trim()
}

export const stripCitationMarkup = (text) => (typeof text === 'string' && text !== '' ? text.replace(CITATION_MARKUP_PATTERN, ' ') : '')

export function deriveVerificationKeywords(text) {
  if (typeof text !== 'string' || text === '') return []
  const stripped = stripCitationMarkup(text).normalize('NFKC')
  const segmenter = new Intl.Segmenter('zh', { granularity: 'word' }), seen = new Set(), keywords = []
  for (const segment of segmenter.segment(stripped)) {
    if (!segment.isWordLike) continue
    const word = segment.segment.trim()
    if (word.length < MIN_KEYWORD_LENGTH || STOPWORDS.has(word) || seen.has(word)) continue
    seen.add(word); keywords.push(word)
  }
  return keywords
}

export function pickHitDisplayKeyword(keywords) {
  let best = ''
  for (const k of keywords) if (typeof k === 'string' && k.length > best.length) best = k
  return best
}

export function normalizeVerificationInput(input) {
  if (!input || typeof input !== 'object') return null
  const { caseId, generatedResultId, draftText } = input
  if (typeof caseId !== 'string' || !caseId || typeof generatedResultId !== 'string' || !generatedResultId || typeof draftText !== 'string') return null
  const normalized = { caseId, generatedResultId, citationId: typeof input.citationId === 'string' ? input.citationId : null, draftText }
  if (input.mode === 'reverify') normalized.mode = 'reverify'
  if (input.refreshSource === true) normalized.refreshSource = true
  if (typeof input.documentId === 'string' && input.documentId !== '') normalized.documentId = input.documentId
  if (typeof input.revision === 'number' && Number.isSafeInteger(input.revision) && input.revision >= 0) normalized.revision = input.revision
  if (typeof input.sourceIdentity === 'string' && input.sourceIdentity !== '') normalized.sourceIdentity = input.sourceIdentity
  if (typeof input.asOf === 'string') {
    const folded = input.asOf.replaceAll('-', '')
    if (!/^\d{8}$/.test(folded)) return null
    normalized.asOf = folded
  }
  return normalized
}

export function buildStatusPayload(rows, caseId, generatedResultId) {
  const counts = { verified: 0, mismatched: 0, not_found: 0, unverified: 0 }, entries = []
  let latest = 0
  for (const row of rows) {
    counts[row.verificationStatus] += 1
    entries.push({
      sourceId: row.sourceId, lawKey: row.lawKey, lawTitle: row.lawTitle, articleNo: row.articleNo,
      anchorStart: row.anchorStart, anchorEnd: row.anchorEnd, anchorLine: row.anchorLine,
      status: row.verificationStatus, effectiveStatus: row.effectiveStatus, source: row.source,
      ...(row.limitationNote ? { limitationNote: row.limitationNote } : {}),
    })
    const stamp = row.checkedAt instanceof Date ? row.checkedAt.getTime() : 0
    if (stamp > latest) latest = stamp
  }
  return { caseId, generatedResultId, checkedAt: new Date(latest).toISOString(), total: rows.length, counts, entries }
}

export class VerificationQueue {
  pending = new Map()
  running = new Set()
  options
  draining = false
  idleWaiters = []
  constructor(options) { this.options = options }
  static key(task) { return [task.caseId, task.generatedResultId, task.documentId ?? '', task.revision ?? '', task.sourceIdentity ?? '', task.asOf ?? ''].join('::') }
  enqueue(task) {
    const key = VerificationQueue.key(task), previous = this.pending.get(key)
    const merged = this.running.has(key) || previous !== undefined
    this.pending.set(key, previous?.mode === 'reverify' ? { ...task, mode: 'reverify' } : task)
    this.drain()
    return merged ? 'merged' : 'added'
  }
  pendingCount() { return this.pending.size + this.running.size }
  isProcessing() { return this.draining || this.pending.size > 0 || this.running.size > 0 }
  whenIdle() { return !this.isProcessing() ? Promise.resolve() : new Promise((r) => { this.idleWaiters.push(r) }) }
  takeNext() {
    for (const [key, task] of this.pending) { this.pending.delete(key); this.running.add(key); return { key, task } }
    return null
  }
  drain() { if (!this.draining) { this.draining = true; void this.processLoop() } }
  async processLoop() {
    try {
      for (let next = this.takeNext(); next; next = this.takeNext()) {
        try { this.options.onComplete(next.task, await this.options.run(next.task)) }
        catch (error) { this.options.logger?.warn('核验任务执行失败', error); this.options.onError?.(next.task, error) }
        finally { this.running.delete(next.key) }
      }
    } finally { this.draining = false; this.resolveIdle() }
  }
  resolveIdle() {
    if (this.isProcessing()) return
    const waiters = this.idleWaiters; this.idleWaiters = []
    for (const resolve of waiters) resolve()
  }
}
