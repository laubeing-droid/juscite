/** Provider response parsers and MCP raw payload unwrapping for external article lookup. */
import { asPlainObject } from './shared.js'

export const EXTERNAL_SEARCH_STRUCTURAL_ANOMALY = '外部检索源返回结构异常，本次检索未能完成'

export function normalizeLawName(name) {
  if (typeof name !== 'string') return ''
  return name.normalize('NFKC').replace(/\s+/g, '').replace(/[《》〈〉【】\[\]（）()「」『』]/g, '').trim()
}

export function normalizeArticleNo(articleNo) {
  const cleaned = typeof articleNo === 'string' ? articleNo.replace(/[《》\s]/g, '') : ''
  if (cleaned === '') return { articleNo: null, articleIndex: null }
  if (/^\d+$/.test(cleaned)) {
    const index = Number.parseInt(cleaned, 10)
    return { articleNo: null, articleIndex: index > 0 ? index : null }
  }
  return { articleNo: cleaned, articleIndex: null }
}

const CHINESE_DIGITS = { '〇': 0, '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 }

export function chineseArticleNoToIndex(articleNo) {
  const cleaned = articleNo.replace(/[《》\s]/g, '').replace(/^第/, '').replace(/条(?:之[\d〇零一二三四五六七八九十百千万两]*)?$/, '')
  if (cleaned === '') return null
  if (/^\d+$/.test(cleaned)) { const p = Number.parseInt(cleaned, 10); return p > 0 ? p : null }
  let total = 0, section = 0, digit = 0
  for (const char of cleaned) {
    if (CHINESE_DIGITS[char] !== undefined) { digit = CHINESE_DIGITS[char]; continue }
    const unit = char === '十' ? 10 : char === '百' ? 100 : char === '千' ? 1000 : char === '万' ? 10000 : null
    if (unit === null) return null
    if (unit === 10000) { total = (total + section + digit) * 10000; section = 0; digit = 0 }
    else { section += (digit === 0 ? 1 : digit) * unit; digit = 0 }
  }
  const value = total + section + digit
  return value > 0 ? value : null
}

const isRecord = (v) => asPlainObject(v) !== null
const str = (v) => (v === null || v === undefined ? '' : String(v))

function pickString(entry, keys) {
  for (const key of keys) {
    const val = entry[key]
    if (typeof val === 'string' && val.trim() !== '') return val
    if (typeof val === 'number') return String(val)
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim() !== '') return item
        if (typeof item === 'number') return String(item)
      }
    }
  }
  return ''
}

function normalizeDate(value) {
  if (value === null || value === undefined) return ''
  const raw = String(value).trim()
  if (raw === '') return ''
  if (/^\d{8}$/.test(raw)) return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
  const dotted = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(raw)
  return dotted ? `${dotted[1]}-${dotted[2].padStart(2, '0')}-${dotted[3].padStart(2, '0')}` : raw
}

function resolveArticleIndex(entry, articleNo) {
  for (const candidate of [pickString(entry, ['number']), pickString(entry, ['article_id']).split('_').pop() ?? '']) {
    if (/^\d+$/.test(candidate)) { const p = Number.parseInt(candidate, 10); if (p > 0) return p }
  }
  return normalizeArticleNo(articleNo).articleIndex ?? chineseArticleNoToIndex(articleNo) ?? 0
}

function makeArticleHit(fields) {
  const lawTitle = fields.lawTitle.trim(), articleNo = fields.articleNo.trim()
  const hit = {
    lawKey: normalizeLawName(lawTitle), lawTitle, articleNo, articleIndex: resolveArticleIndex(fields.entry ?? {}, articleNo),
    partTitle: '', content: fields.content, promulgatedOn: fields.promulgatedOn, effectiveFrom: fields.effectiveFrom, effectiveStatus: fields.effectiveStatus,
  }
  if (fields.sourceUrl !== '') hit.sourceUrl = fields.sourceUrl
  if (typeof fields.score === 'number' && Number.isFinite(fields.score)) hit.score = fields.score
  return hit
}

function makeLawHit(fields) {
  const lawTitle = fields.lawTitle.trim()
  const hit = { lawKey: normalizeLawName(lawTitle), lawTitle, categoryName: fields.categoryName, promulgatedOn: fields.promulgatedOn, effectiveFrom: fields.effectiveFrom, effectiveStatus: fields.effectiveStatus }
  if (fields.sourceUrl !== '') hit.sourceUrl = fields.sourceUrl
  return hit
}

function extractYuandianEntries(payload) {
  if (payload === null || payload === undefined) return null
  if (Array.isArray(payload)) return payload
  if (!isRecord(payload)) return null
  if (Array.isArray(payload.data)) return payload.data
  if (isRecord(payload.data)) return [payload.data]
  if (Array.isArray(payload.results)) return payload.results
  if (isRecord(payload.results)) return Array.isArray(payload.results.law_article_list) ? payload.results.law_article_list : []
  return []
}

const isYuandianArticleEntry = (v) => isRecord(v) && (typeof v.content === 'string' || typeof v.article_number === 'string')
const parseYuandianArticle = (e) => makeArticleHit({ lawTitle: str(e.regulation_name), articleNo: str(e.article_number), content: str(e.content), promulgatedOn: normalizeDate(e.publication_date), effectiveFrom: normalizeDate(e.effective_date), effectiveStatus: str(e.validity_status), sourceUrl: str(e.url), score: typeof e.score === 'number' ? e.score : undefined, entry: e })
const parseYuandianLaw = (e) => makeLawHit({ lawTitle: str(e.regulation_name) || str(e.title), categoryName: str(e.primary_effect_level), promulgatedOn: normalizeDate(e.publication_date), effectiveFrom: normalizeDate(e.effective_date), effectiveStatus: str(e.validity_status), sourceUrl: str(e.url) })

const PKU_KEYS = {
  title: ['title', 'Title', 'law_title', 'regulation_name', 'name', 'lawName'],
  articleNo: ['article_number', 'number', 'tiao_num', 'articleNo', 'article_no'],
  content: ['original_text', 'content', 'text', 'fulltext', 'law_content'],
  compound: ['article', 'FullText'],
  url: ['url', 'Url', 'source', 'link', 'doc_url'],
  issue: ['issue_date', 'IssueDate', 'publication_date', 'publish_date'],
  implement: ['implement_date', 'implementation_date', 'ImplementDate', 'effective_date', 'implementDate'],
  status: ['timeliness', 'TimelinessDic', 'validity_status', 'effectiveness'],
  category: ['category_name', 'Category', 'primary_effect_level', 'lib'],
}

function extractPkulawEntries(payload) {
  if (payload === null || payload === undefined) return null
  if (Array.isArray(payload)) return payload
  if (!isRecord(payload)) return null
  for (const key of ['result', 'data', 'Data']) {
    if (Array.isArray(payload[key])) return payload[key]
    if (isRecord(payload[key])) return [payload[key]]
  }
  if (typeof payload.article === 'string') return payload.article.trim() !== '' ? [payload] : []
  return null
}

function splitPkulawCompoundText(text) {
  const trimmed = text.replace(/^[\s　]+/, '')
  const match = /^(第[\d〇零一二三四五六七八九十百千万两]+条(?:之[\d〇零一二三四五六七八九十百千万两]+)?)[\s　]+/.exec(trimmed)
  return match ? { articleNo: match[1], content: trimmed.slice(match[0].length).trim() } : { articleNo: '', content: trimmed.trim() }
}

const extractPkulawUrl = (v) => (/\[[^\]]*\]\(\s*([^)\s]+)\s*\)/.exec(v)?.[1] ?? v)

function parsePkulawArticle(entry) {
  const compoundRaw = pickString(entry, PKU_KEYS.compound)
  const compound = compoundRaw !== '' ? splitPkulawCompoundText(compoundRaw) : { articleNo: '', content: '' }
  return makeArticleHit({
    lawTitle: pickString(entry, PKU_KEYS.title), articleNo: pickString(entry, PKU_KEYS.articleNo) || compound.articleNo,
    content: pickString(entry, PKU_KEYS.content) || compound.content, promulgatedOn: normalizeDate(pickString(entry, PKU_KEYS.issue)),
    effectiveFrom: normalizeDate(pickString(entry, PKU_KEYS.implement)), effectiveStatus: pickString(entry, PKU_KEYS.status),
    sourceUrl: extractPkulawUrl(pickString(entry, PKU_KEYS.url)), score: typeof entry.score === 'number' ? entry.score : undefined, entry,
  })
}

const parsePkulawLaw = (entry) => makeLawHit({
  lawTitle: pickString(entry, PKU_KEYS.title), categoryName: pickString(entry, PKU_KEYS.category),
  promulgatedOn: normalizeDate(pickString(entry, PKU_KEYS.issue)), effectiveFrom: normalizeDate(pickString(entry, PKU_KEYS.implement)),
  effectiveStatus: pickString(entry, PKU_KEYS.status), sourceUrl: extractPkulawUrl(pickString(entry, PKU_KEYS.url)),
})

const tryJsonParse = (text) => { try { return JSON.parse(text) } catch { return undefined } }

export function normalizeMcpRaw(raw) {
  const payload = Array.isArray(raw) && raw.length === 2 && Array.isArray(raw[1]) ? raw[0] : raw
  if (Array.isArray(payload) && payload.length > 0 && payload.every((b) => isRecord(b) && typeof b.text === 'string')) {
    return normalizeMcpRaw(tryJsonParse(payload.map((b) => b.text).join('')))
  }
  if (typeof payload === 'string') {
    const parsed = tryJsonParse(payload)
    return parsed === undefined ? payload : normalizeMcpRaw(parsed)
  }
  if (isRecord(payload)) {
    if (payload.isError === true) return null
    if (isRecord(payload.structuredContent)) return payload.structuredContent
  }
  return payload
}

export function parseExternalSearchResult(raw, binding, mode) {
  const payload = normalizeMcpRaw(raw)
  if (payload === null) return { ok: false, reason: EXTERNAL_SEARCH_STRUCTURAL_ANOMALY }
  const wantLaws = mode === 'search_laws'
  if (binding.source === 'yuandian') {
    const entries = extractYuandianEntries(payload)
    if (entries === null) return { ok: false, reason: EXTERNAL_SEARCH_STRUCTURAL_ANOMALY }
    return wantLaws
      ? { ok: true, articles: [], laws: entries.filter(isRecord).map(parseYuandianLaw) }
      : { ok: true, articles: entries.filter(isYuandianArticleEntry).map(parseYuandianArticle), laws: [] }
  }
  const entries = extractPkulawEntries(payload)
  if (entries === null) return { ok: false, reason: EXTERNAL_SEARCH_STRUCTURAL_ANOMALY }
  const records = entries.filter(isRecord)
  if (wantLaws) return { ok: true, articles: [], laws: records.map(parsePkulawLaw).filter((law) => law.lawTitle !== '') }
  return { ok: true, articles: records.map(parsePkulawArticle).filter((hit) => hit.content !== '' || hit.articleNo !== ''), laws: [] }
}
