import { loopback } from './r-quality.js'

const FACT_EFFECT_LABELS = { '01': '有效', '02': '尚未生效', '03': '已修改', '04': '已废止', '05': '已废止', unknown: '未知' }
const FACT_STATE_TO_CODE = { '有效': '01', '已修改': '03', '已废止': '04', '尚未生效': '02', '未知': 'unknown' }
const FACT_STATE_QUERY = { '有效': 'current', '已修改': 'amended', '已废止': 'repealed', '尚未生效': 'not_yet_effective', '未知': 'unknown' }
export const FACT_ARTICLE_RE = /第\s*([0-9０-９零〇一二两三四五六七八九十百千万]+)\s*条(?:\s*之\s*([0-9０-９零〇一二两三四五六七八九十百]+))?/gu
const FACT_NUM_CHARS = '0-9０-９零〇一二两三四五六七八九十百千万'
const factHalf = (v) => String(v ?? '').normalize('NFKC')

export function factChineseNumber(value) {
  const raw = factHalf(value).trim()
  if (raw === '') return null
  if (/^\d+$/.test(raw)) return Number(raw)
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  let total = 0, section = 0, digit = 0, seen = false
  for (const ch of raw) {
    if (/[0-9]/.test(ch)) { digit = digit * 10 + Number(ch); seen = true }
    else if (ch in digits) { digit = digits[ch]; seen = true }
    else if (ch === '十') { section += (digit || 1) * 10; digit = 0; seen = true }
    else if (ch === '百') { section += (digit || 1) * 100; digit = 0; seen = true }
    else if (ch === '千') { section += (digit || 1) * 1000; digit = 0; seen = true }
    else if (ch === '万') { total += (section + digit) * 10000; section = 0; digit = 0; seen = true }
    else return null
  }
  return seen ? total + section + digit : null
}

export function factArticleKey(value) {
  const raw = factHalf(value).replace(/\s+/g, '').replace(/^第/, '')
  const m = /^([0-9零〇一二两三四五六七八九十百千万]+)条?(?:之([0-9零〇一二两三四五六七八九十百]+))?$/.exec(raw)
  if (!m) return ''
  const main = factChineseNumber(m[1])
  if (main === null || main < 1) return ''
  if (!m[2]) return `i:${main}`
  const sub = factChineseNumber(m[2])
  return sub === null || sub < 1 ? '' : `i:${main}-s:${sub}`
}

const factSubLabel = (v) => Number.isSafeInteger(v) && v >= 1 && v <= 10 ? ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][v] : String(v)

export function factArticleLabel(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return `第${value}条`
  const m = /^第?\s*([0-9零〇一二两三四五六七八九十百千万]+)\s*条?\s*(?:之\s*([0-9零〇一二两三四五六七八九十百]+))?$/.exec(factHalf(value).trim())
  if (!m) return ''
  const main = factChineseNumber(m[1])
  if (main === null || main < 1) return ''
  const sub = m[2] === undefined ? null : factChineseNumber(m[2])
  return `第${main}条${sub !== null && sub > 0 ? `之${factSubLabel(sub)}` : ''}`
}

function factNormalizeState(value) {
  if (typeof value !== 'string') return null
  const r = value.trim()
  if (/^(?:现行有效|现行|有效|current|01)$/iu.test(r)) return '有效'
  if (/^(?:已修改|修改|amended|03)$/iu.test(r)) return '已修改'
  if (/^(?:已废止|废止|已失效|失效|repealed|04)$/iu.test(r)) return '已废止'
  if (/^(?:尚未生效|未生效|not_yet_effective|02)$/iu.test(r)) return '尚未生效'
  if (/^(?:未知|unknown)$/iu.test(r)) return '未知'
  return null
}

function factParseRange(value) {
  if (value == null || value === '') return null
  let from, to
  if (Array.isArray(value)) [from, to] = value
  else if (typeof value === 'string') {
    const m = new RegExp(`第?\\s*([${FACT_NUM_CHARS}]+)\\s*条?\\s*(?:到|至|—|–|－|-|~|∼)\\s*第?\\s*([${FACT_NUM_CHARS}]+)\\s*条?`).exec(factHalf(value))
    if (!m) return null
    from = m[1]; to = m[2]
  } else { from = value.from ?? value.start ?? value.begin; to = value.to ?? value.end }
  const fromIdx = factChineseNumber(factArticleLabel(from).replace(/^第(\d+)条$/, '$1'))
  const toIdx = factChineseNumber(factArticleLabel(to).replace(/^第(\d+)条$/, '$1'))
  if (fromIdx === null || toIdx === null || fromIdx < 1 || toIdx < fromIdx || toIdx - fromIdx > 500) return null
  return { from: `第${fromIdx}条`, to: `第${toIdx}条`, fromIndex: fromIdx, toIndex: toIdx }
}

function factParseNeighbor(value) {
  if (!value || typeof value !== 'object') return null
  const anchor = factArticleLabel(value.anchor ?? value.article ?? value.articleNo ?? value.center)
  if (!anchor) return null
  const before = Math.max(0, Math.min(100, Number(value.before ?? value.previous ?? 0) || 0))
  const after = Math.max(0, Math.min(100, Number(value.after ?? value.next ?? 0) || 0))
  return before === 0 && after === 0 ? null : { anchor, before, after }
}

function parseArticleExpressions(text) {
  let masked = text, parsedRange = null, parsedNeighbor = null
  const multi = [], singles = []
  const drop = (s) => { masked = masked.replace(s, ' ') }
  const rangeRe = new RegExp(`第?\\s*([${FACT_NUM_CHARS}]+)\\s*条?\\s*(?:到|至|—|–|－|-|~|∼)\\s*第?\\s*([${FACT_NUM_CHARS}]+)\\s*条`, 'gu')
  for (const m of text.matchAll(rangeRe)) { const p = factParseRange({ from: m[1], to: m[2] }); if (p) { parsedRange = p; drop(m[0]) } }
  const neighborPats = [
    [new RegExp(`第\\s*([${FACT_NUM_CHARS}]+)\\s*条\\s*前\\s*([${FACT_NUM_CHARS}]+)\\s*条\\s*后\\s*([${FACT_NUM_CHARS}]+)\\s*条`, 'u'), 'ba'],
    [new RegExp(`第\\s*([${FACT_NUM_CHARS}]+)\\s*条\\s*(?:前后|附近|周围)\\s*([${FACT_NUM_CHARS}]+)?\\s*条?`, 'u'), 'ar'],
    [new RegExp(`第\\s*([${FACT_NUM_CHARS}]+)\\s*条\\s*([前后])\\s*([${FACT_NUM_CHARS}]+)\\s*条`, 'u'), 'sd'],
  ]
  for (const [pat, kind] of neighborPats) {
    if (parsedNeighbor) break
    const m = pat.exec(masked)
    if (!m) continue
    if (kind === 'ba') parsedNeighbor = factParseNeighbor({ anchor: m[1], before: factChineseNumber(m[2]), after: factChineseNumber(m[3]) })
    else if (kind === 'ar') { const n = m[2] === undefined ? 1 : factChineseNumber(m[2]); parsedNeighbor = factParseNeighbor({ anchor: m[1], before: n, after: n }) }
    else { const n = factChineseNumber(m[3]); parsedNeighbor = factParseNeighbor({ anchor: m[1], before: m[2] === '前' ? n : 0, after: m[2] === '后' ? n : 0 }) }
    if (parsedNeighbor) drop(m[0])
  }
  const multiRe = new RegExp(`第\\s*((?:[${FACT_NUM_CHARS}]+)(?:\\s*[、,，和及]\\s*(?:[${FACT_NUM_CHARS}]+))+)\\s*条`, 'gu')
  for (const m of masked.matchAll(multiRe)) { for (const p of m[1].split(/\s*[、,，和及]\s*/u)) { const l = factArticleLabel(p); if (l) multi.push(l) } drop(m[0]) }
  for (const m of masked.matchAll(FACT_ARTICLE_RE)) {
    const main = factChineseNumber(m[1]), sub = m[2] === undefined ? null : factChineseNumber(m[2])
    if (main !== null && main >= 1 && (m[2] === undefined || (sub !== null && sub >= 1))) singles.push(`第${main}条${sub ? `之${factSubLabel(sub)}` : ''}`)
  }
  return { parsedRange, parsedNeighbor, multi, singles }
}

function extractLawName(original, ex) {
  let lawName = typeof ex.lawName === 'string' ? ex.lawName.trim() : ''
  if (!lawName) lawName = /《([^》]{1,80})》/.exec(original)?.[1]?.trim() || ''
  if (!lawName) {
    const at = original.search(new RegExp(`第\\s*[${FACT_NUM_CHARS}]+\\s*条`))
    if (at > 0) {
      const prefix = original.slice(0, at).trim()
        .replace(/^(?:请|请问|帮我|帮忙|麻烦)?\s*(?:查一下|找一下|查找|检索|查询|查|找|看看|列出|给我)?\s*/u, '')
        .replace(/(?:的|中|里|中的|里的)\s*$/u, '').replace(/[，,。？?！!：:\s]+$/u, '').trim()
      if (prefix && !/^(?:是否|现行|有效|条文|法条)$/u.test(prefix)) lawName = prefix
    }
  }
  return lawName
}

export function parseFactSearchIntent(query, explicit = {}) {
  const original = typeof query === 'string' ? query : String(query ?? ''), text = factHalf(original)
  const ex = explicit && typeof explicit === 'object' ? explicit : {}
  const stateQuery = ex.stateQuery === true || (!ex.state && !ex.effectivity && /(?:是否|是不是|吗|？|\?)/u.test(text) && /现行有效|现行|有效|废止|失效|已修改|尚未生效|未生效|效力/.test(text))
  let state = factNormalizeState(ex.effectivity ?? ex.state ?? '')
  if (state === null && !stateQuery) {
    state = /现行有效|现行/.test(text) ? '有效' : /已修改/.test(text) ? '已修改' : /已废止|已失效|废止|失效/.test(text) ? '已废止' : /尚未生效|未生效/.test(text) ? '尚未生效' : /效力未知|未知效力/.test(text) ? '未知' : null
  }
  let asOf = ex.asOf ?? ex.as_of ?? null
  if (typeof asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(asOf)) asOf = asOf.replaceAll('-', '')
  if (!asOf) {
    const d = /(\d{4})\s*[-年/.]\s*(\d{1,2})\s*[-月/.]\s*(\d{1,2})\s*日?/.exec(text)
    if (d) asOf = `${d[1]}${String(d[2]).padStart(2, '0')}${String(d[3]).padStart(2, '0')}`
  }
  const { parsedRange, parsedNeighbor, multi, singles } = parseArticleExpressions(text)
  const hasEx = ['articles', 'articleNos', 'articleNo', 'multi', 'range', 'neighbor', 'around', 'before', 'after'].some((k) => ex[k] !== undefined)
  let articles = [], range = parsedRange, neighbor = parsedNeighbor
  if (hasEx) {
    const raw = ex.articles ?? ex.articleNos ?? ex.articleNo ?? ex.multi
    articles = (raw === undefined ? [] : (Array.isArray(raw) ? raw : [raw])).map(factArticleLabel).filter(Boolean)
    range = ex.range !== undefined ? factParseRange(ex.range) : null
    neighbor = (ex.neighbor ?? ex.around ?? ex.before ?? ex.after) !== undefined
      ? factParseNeighbor(ex.neighbor ?? ex.around ?? { anchor: ex.anchor ?? ex.articleNo ?? ex.articles?.[0] ?? ex.articleNos?.[0], before: ex.before, after: ex.after }) : null
  } else {
    const seen = new Set()
    for (const label of [...multi, ...singles]) { const k = factArticleKey(label); if (k && !seen.has(k)) { seen.add(k); articles.push(label) } }
  }
  let topN = ex.topN ?? ex.top_n ?? (/(?:前|展示|显示|介绍|返回|列出)\s*(\d+)\s*(?:条|个|项|篇)/.exec(text)?.[1] ?? null)
  let num = ex.num ?? (/(?:最多|最多给我|给我|只要|要)\s*(\d+)\s*条/.exec(text)?.[1] ?? (/全量|尽可能多|越多越好/.test(text) ? 500 : null))
  topN = Number.isSafeInteger(Number(topN)) && Number(topN) >= 1 ? Number(topN) : 5
  num = Number.isSafeInteger(Number(num)) && Number(num) >= 1 ? Math.min(Number(num), 2000) : 100
  const hasSelection = Boolean(articles.length || range || neighbor)
  const mode = ['fuzzy', 'exact', 'intent', 'draft'].includes(ex.mode) ? ex.mode : hasSelection ? (articles.length === 1 && !range && !neighbor ? 'exact' : 'intent') : 'fuzzy'
  return {
    query: original, lawName: extractLawName(original, ex),
    version: String(ex.wjbs ?? ex.version ?? ex.docId ?? ex.documentId ?? ex.id ?? ''),
    state, stateQuery, asOf, articles, range, neighbor, hasSelection, mode, topN, num,
  }
}

export function factEffectivity(doc, asOf) {
  const code = String(doc?.status ?? 'unknown'), rawLabel = doc?.statusLabel
  const label = rawLabel === undefined ? (FACT_EFFECT_LABELS[code] ?? '未知') : (rawLabel ?? '未知')
  const known = label !== '未知', decision = doc?.citation?.decision ?? null, verified = Boolean(asOf && decision === 'ALLOWED')
  return {
    code, state: known ? label : '未知', label: known ? label : '未知', unknown: !known,
    asOf: asOf ?? null, verified, current: asOf ? decision === 'ALLOWED' : null, citationDecision: asOf ? decision : null,
    ...(doc?.citation?.code ? { citationCode: doc.citation.code } : {}),
    note: !asOf ? '缺适用日期：不认定现行有效，仅列基线状态' : verified ? '时点现行可引' : `未核现行效力（${decision ?? 'UNKNOWN'}）`,
  }
}

export function factDefaultLawSource() {
  return {
    search: (q, { status = 'all', pageSize = 30 } = {}) => loopback('/api/juscite-legal/laws/search?' + new URLSearchParams({ q, status, pageSize: String(pageSize) })),
    getDocument: (id, { asOf } = {}) => { const p = new URLSearchParams({ id }); if (asOf) p.set('asOf', asOf); return loopback('/api/juscite-legal/laws/documents?' + p) },
  }
}

export const factSearchStatus = (state) => state ? (FACT_STATE_QUERY[state] ?? 'all') : 'all'
export const factItemMatchesState = (item, state) => {
  const code = FACT_STATE_TO_CODE[state]
  if (!code) return true
  const status = String(item?.status ?? item?.statusCode ?? 'unknown')
  return status === code || (code === '04' && status === '05')
}
export const factNormalizeTitle = (v) => factHalf(v).replace(/[《》〈〉【】\[\]（）()「」『』\s]/gu, '').trim()
export function factChunk(list, size) { const out = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out }
