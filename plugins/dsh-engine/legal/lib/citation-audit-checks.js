/** Citation document check pipeline and IRAC case-brief service. */
import { createHash } from 'node:crypto'
import { codedError } from './shared.js'

export const auditError = (code, message, status = 400) => codedError(message, code, status)

const normalizedId = text => text.normalize('NFKC').toLowerCase().replace(/[\s.。]/g, '')
const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const full = row => /^(?:Full|ECLI|CELEX|Regulation|Directive|OJ|statute|case_number)/.test(row.kind)
const quotes = /“([^”]+)”|"([^"\r\n]+)"/g
const exception = (category, occurrence, reason, extra = {}) => ({ category, occurrence, original: occurrence.original, reason, ...extra })

async function extractAndNormalizeRows(document, stories, domains, parsed) {
  const extractedByDomain = new Map(), rows = []
  for (const domain of domains) extractedByDomain.set(domain, (await parsed(stories.map(s => s.text), domain)).stories)
  for (const [storyIndex, story] of stories.entries()) {
    const extracted = domains.flatMap(d => extractedByDomain.get(d)?.[storyIndex]?.occurrences ?? []).sort((a, b) => a.offset - b.offset)
    const { text, ...location } = story, seen = new Set()
    for (let i = 0; i < extracted.length; i++) {
      const row = extracted[i]
      const nearby = [...text.matchAll(quotes)].filter(hit => hit.index < row.offset && (i === 0 || hit.index > extracted[i - 1].offset))
      const item = { ...row, ...location, storyIndex, documentId: document.id, revision: document.revision, offsetUnit: 'utf16', quote: nearby.at(-1)?.[1] ?? nearby.at(-1)?.[2] ?? null }
      if (/^(?:Ibid|SupraNote|IdCitation|SupraCitation)$/.test(item.kind)) { if (seen.has(item.offset)) continue; seen.add(item.offset) }
      rows.push(item)
    }
  }
  const order = r => r.bodyAnchor ? [r.bodyAnchor.paragraphIndex, r.bodyAnchor.offset, 1, r.storyIndex, r.offset] : [r.paragraphIndex ?? 0, r.offset, 0, r.storyIndex, r.offset]
  rows.sort((a, b) => { const x = order(a), y = order(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0 })
  for (const [i, row] of rows.entries()) {
    const previous = rows.slice(0, i).filter(v => v.story !== 'table_of_authorities')
    if (/^(?:Ibid|IdCitation)$/.test(row.kind)) {
      const prior = row.story === 'table_of_authorities' ? undefined : previous.at(-1)
      if (prior && (full(prior) || prior.target)) { row.target = prior.target ?? prior.original; row.jurisdiction = prior.jurisdiction }
    } else if (/^(?:SupraNote|SupraCitation)$/.test(row.kind)) {
      const fn = /\bnote\s+(\d+)/i.exec(stories[row.storyIndex].text.slice(Math.max(0, row.offset - 30), row.span[1] + 22))
      const cands = fn ? previous.filter(p => p.footnoteNumber === Number(fn[1]) && full(p)) : []
      const author = row.details?.metadata?.antecedent_guess
      const unique = [...new Set(cands.filter(c => !author || stories[c.storyIndex].text.toLowerCase().includes(author.toLowerCase())).map(c => c.original))]
      row.candidates = unique
      if (unique.length === 1) { row.target = unique[0]; row.jurisdiction = cands.find(c => c.original === row.target).jurisdiction }
    } else if (full(row)) row.target = row.original
    else if (row.candidate) row.target = row.candidate
  }
  return rows
}

function matchCitationRow(row, sources, coverage) {
  if (!row.target) return exception('unverified', row, 'short_citation_unresolved')
  const id = normalizedId(row.target), matching = sources.filter(s => s.identities[row.jurisdiction]?.includes(id))
  const missing = coverage.some(s => s.status !== 'obtained'), observed = []
  if (row.quote) {
    const quoteWords = words(row.quote), needle = quoteWords.join(' ')
    for (const source of sources) {
      const mw = [...source.text.matchAll(/[\p{L}\p{N}]+/gu)]
      const from = mw.findIndex((w, idx) => w[0].toLowerCase() === quoteWords[0] && quoteWords.every((tok, n) => mw[idx + n]?.[0].toLowerCase() === tok))
      if (from >= 0 && needle) {
        const first = mw[from].index, last = mw[from + quoteWords.length - 1]
        observed.push({ source, offset: first, text: source.text.slice(first, last.index + last[0].length) })
      }
    }
  }
  const matchedQuote = observed.find(item => matching.includes(item.source))
  if (matchedQuote) return exception('matched', row, 'quote_matched_in_selected_opinion', { observed: matchedQuote.text, sourceLocation: { ...matchedQuote.source.version, offset: matchedQuote.offset, offsetUnit: 'utf16' } })
  if (observed.length && !missing && matching.length) return exception('mismatch', row, 'quote_located_in_different_selected_opinion', { observed: observed[0].text, sourceLocation: { ...observed[0].source.version, offset: observed[0].offset, offsetUnit: 'utf16' } })
  const negated = row.quote && matching.flatMap(source => {
    const tokens = words(row.quote), haystack = ' ' + words(source.text).join(' ') + ' '
    for (const word of ['not', 'never', 'no', 'only']) {
      for (let i = 0; i <= tokens.length; i++) if (haystack.includes(' ' + [...tokens.slice(0, i), word, ...tokens.slice(i)].join(' ') + ' ')) return [{ source, word }]
    }
    return []
  })
  return exception(negated?.length ? 'mismatch' : 'unverified', row,
    negated?.length ? 'negation_or_qualifier_removed' : missing ? 'selected_source_not_obtained' : row.quote ? 'full_text_quote_not_located' : matching.length ? 'opinion_identity_candidate_only' : 'source_not_confirmed',
    negated?.length ? { observed: negated[0].word, sourceLocation: negated[0].source.version } : matching.length ? { sourceLocation: matching[0].version } : {})
}

export async function checkDocumentCitations({ document, sourceRefs, signal, context, extract, readSource, checkStatutes, stage }) {
  const jurisdiction = context?.jurisdiction ?? 'mixed', domains = jurisdiction === 'mixed' ? ['US', 'EU', 'CN'] : [jurisdiction]
  const stories = document.stories ?? [{ story: 'body', text: document.content }], failures = []
  stage('extract', { stories: stories.length, jurisdictions: domains })
  const parsed = async (text, domain) => {
    signal.throwIfAborted()
    try { return await extract(text, domain, context, signal) }
    catch (error) { signal.throwIfAborted(); failures.push({ jurisdiction: domain, code: error.code ?? 'citation_extractor_unavailable', message: error.message }); return { stories: [], occurrences: [] } }
  }
  const rows = await extractAndNormalizeRows(document, stories, domains, parsed)
  stage('normalize', { occurrences: rows.length, extractionFailures: failures })
  stage('search', { selected: sourceRefs.length })
  const coverage = [], sources = [], processed = new Map(), checked = []
  for (const ref of sourceRefs) {
    signal.throwIfAborted()
    try {
      const source = await readSource(ref, context, signal), text = source.content
      if (!text?.trim()) throw Object.assign(new Error('所选法源版本无正文'), { code: 'source_text_missing' })
      const version = { sourceRef: ref, documentId: source.id, revision: source.revision }, identities = {}
      const header = text.split(/\r?\n/).slice(0, 4).join('\n').slice(0, 500)
      for (const domain of new Set(rows.map(r => r.jurisdiction))) identities[domain] = (await parsed(header, domain)).occurrences.filter(full).map(r => normalizedId(r.original))
      sources.push({ version, text, identities }); coverage.push({ ...version, status: 'obtained' })
    } catch (error) { signal.throwIfAborted(); coverage.push({ sourceRef: ref, status: 'not_obtained', reason: error.code ?? 'source_unavailable' }) }
  }
  for (const row of rows) {
    signal.throwIfAborted()
    if (row.jurisdiction === 'CN' && row.kind === 'statute' && checkStatutes) {
      if (!processed.has(row.storyIndex)) processed.set(row.storyIndex, await checkStatutes({ documentId: document.id, revision: document.revision, asOf: context?.asOf, text: stories[row.storyIndex].text }, signal))
      const result = processed.get(row.storyIndex).find(entry => entry.span[0] === row.offset)
      if (result) { checked.push(exception(result.status === 'verified' ? 'matched' : 'unverified', row, result.code ?? result.reason ?? result.status, { sourceLocation: result.sourceRef, validity: result.validity })); continue }
    }
    checked.push(matchCitationRow(row, sources, coverage))
  }
  stage('exceptions', { findings: checked.length, unchecked: checked.filter(r => r.category === 'unverified').length })
  return { findings: checked, sourceVersion: coverage, coverage, extractionFailures: failures, status: failures.length || !coverage.length || coverage.some(r => r.status !== 'obtained') ? 'partial' : 'checked' }
}

const briefFields = ['issue', 'rule', 'application', 'conclusion']
const BRIEF_SCHEMA = { name: 'juscite_case_brief', strict: true, schema: { type: 'object', properties: Object.fromEntries(briefFields.map(f => [f, { type: ['string', 'null'] }])), required: briefFields, additionalProperties: false } }

async function locateBriefSource({ readSource, extract }, input, context, signal) {
  if (!['US', 'EU', 'CN'].includes(input.jurisdiction) || typeof input.citation !== 'string' || !input.citation.trim() || input.citation.length > 250 || typeof input.sourceRef !== 'string') throw auditError('brief_citation_and_source_required', '请指定引注、法域与已获准使用的固定案例原文版本')
  if (input.sourceConsent !== true) throw auditError('brief_source_consent_required', '请确认有权使用所选固定原文版本', 403)
  const source = await readSource(input.sourceRef, context, signal); signal?.throwIfAborted()
  const header = source.content?.split(/\r?\n/).slice(0, 4).join('\n').slice(0, 500) ?? ''
  const candidates = (await extract(header, input.jurisdiction, context, signal)).occurrences.filter(r => full(r) && !/statute|FullLaw|FullJournal/i.test(r.kind) && normalizedId(r.original) === normalizedId(input.citation))
  const body = source.content?.split(/\r?\n/).map(l => l.trim()).filter(l => l && l !== source.title && !l.includes(input.citation)) ?? []
  const hasBody = body.some(l => !/^(?:headnotes?|syllabus|summary|摘要|裁判要旨)\b[:：\s]*/i.test(l) && !/^(?:Syllabus|Headnotes?|Summary|摘要|裁判要旨)\b/i.test(body[0]) && l.length >= 40)
  if (!hasBody || candidates.length !== 1) throw auditError('brief_corpus_unavailable', '无语料：未取得唯一可定位、可用的案例原文', 409)
  return { source, citation: input.citation, sourceVersion: { documentId: source.id, revision: source.revision, title: source.title, jurisdiction: input.jurisdiction, offset: candidates[0].offset, offsetUnit: 'utf16' } }
}

export function createCaseBriefService({ readSource, extract, generate }) {
  const cache = new Map(), running = new Map()
  const scopeKey = context => createHash('sha256').update(new Headers(context?.headers).get('cookie') ?? '').digest('hex')
  const keyOf = (input, context) => {
    if (!/^[a-f0-9-]{36}$/i.test(input.sessionId ?? '') || !/^[a-f0-9-]{36}$/i.test(input.requestId ?? '')) throw auditError('brief_session_required', '简报需要有效的会话与请求标识')
    return JSON.stringify([scopeKey(context), input.sessionId, input.requestId])
  }
  const lookup = async (input, context) => {
    const { citation, sourceVersion } = await locateBriefSource({ readSource, extract }, input, context, context?.signal)
    return { citation, sourceVersion, generationAvailable: Boolean(generate) }
  }
  const loadCaseBrief = async (input, context) => {
    const key = keyOf(input, context)
    if (running.has(key)) throw auditError('brief_in_progress', '同一简报请求正在运行', 409)
    const controller = new AbortController(), signal = context?.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal
    running.set(key, controller)
    try {
      const located = await locateBriefSource({ readSource, extract }, input, context, signal)
      if (!generate) throw auditError('structured_output_unavailable', '当前宿主尚未提供严格结构化输出', 503)
      if (typeof input.model !== 'string' || !input.model.trim() || input.modelConsent !== true) throw auditError('brief_model_consent_required', '请选择生成模型并确认本次原文出站', 403)
      const version = located.sourceVersion
      const cacheKey = JSON.stringify([scopeKey(context), input.sessionId, version.documentId, version.revision, version.jurisdiction, located.citation, input.sourceRef, input.model, 'case-brief-irac-v1'])
      signal.throwIfAborted()
      if (cache.has(cacheKey)) return { ...cache.get(cacheKey), fromCache: true }
      const result = await generate({ ...located, model: input.model, signal, responseSchema: BRIEF_SCHEMA, allowSchemaFallback: false })
      signal.throwIfAborted()
      if (result?.structuredOutput?.transport !== 'native_schema') throw auditError('structured_output_unavailable', '未确认原生结构化输出', 503)
      const values = result.values
      if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length !== briefFields.length || Object.keys(values).some(f => !briefFields.includes(f)) || briefFields.some(f => values[f] != null && typeof values[f] !== 'string')) throw auditError('invalid_case_brief', '案例简报输出未通过四段校验', 502)
      const current = await readSource(input.sourceRef, context, signal); signal.throwIfAborted()
      if (current.id !== version.documentId || current.revision !== version.revision || current.content !== located.source.content) throw auditError('brief_source_changed', '案例原文已变化，请重新定位', 409)
      const brief = { citation: located.citation, sourceVersion: version, structuredOutput: result.structuredOutput, validation: 'json_validate', payloadRevision: result.payloadRevision, reviewRevision: result.reviewRevision, sections: Object.fromEntries(briefFields.map(f => [f, values[f]?.trim() || '未知'])), fromCache: false }
      cache.set(cacheKey, brief); if (cache.size > 32) cache.delete(cache.keys().next().value)
      return brief
    } finally { running.delete(key) }
  }
  const cancel = (input, context) => { const c = running.get(keyOf(input, context)); c?.abort(); return c ? { status: 'cancelled', remoteExecution: 'unknown' } : { status: 'not_running' } }
  return { lookup, loadCaseBrief, cancel, dispose() { for (const c of running.values()) c.abort(); cache.clear() } }
}
