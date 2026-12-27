/**
 * 法规镜像读取层（P05-W61）：lccc CSV 镜像只读消费，不迁资料、不建第二 DB。
 * CSV 流式扫描与效力核心拆至 lib/law-mirror-csv.js，本文件保留检索、分面与条文读取并保持公开导出。
 */
import { codedError } from './lib/shared.js'
import {
  DOCS_CSV, CONTENTS_CSV, WJBS_PREFIX, EFFECT_CODES,
  parseCsvLine, CsvLineAssembler, scanCsvRows, findDocumentByKey,
  resolveEffectivityFromRow, citationGateFromRow, mirrorFingerprint,
} from './lib/law-mirror-csv.js'

const SEARCH_FIELDS = { title: 4, documentNumber: 3, authority: 2, id: 1 }
const FACET_AUTHORITY_TOP = 20

function splitSearchTerms(q) {
  const terms = q.trim().split(/[\s,，。；;、/|（）()【】\[\]《》“”"']+/u).map((t) => t.replace(/[^\p{L}\p{N}]/gu, '')).filter((t) => Array.from(t).length >= 2)
  return [...new Set(terms)].slice(0, 8)
}

function cmpHit(a, b) {
  if (a.score !== b.score) return b.score - a.score
  const da = a.GBRQ ?? '', db = b.GBRQ ?? ''
  if (da !== db) return db.localeCompare(da)
  return a.WJBS < b.WJBS ? -1 : a.WJBS > b.WJBS ? 1 : 0
}

function hitOf(header, cells, terms) {
  const col = (name) => { const i = header.indexOf(name); return i >= 0 ? (cells[i] ?? '').trim() : '' }
  const wjbs = col('WJBS'), bt = col('BT'), fwzh = col('FWZH'), zdjgmc = col('ZDJGMC'), gbrq = col('GBRQ'), sxrq = col('SXRQ')
  const fields = [{ name: 'title', text: bt, weight: SEARCH_FIELDS.title }, { name: 'documentNumber', text: fwzh, weight: SEARCH_FIELDS.documentNumber }, { name: 'authority', text: zdjgmc, weight: SEARCH_FIELDS.authority }, { name: 'id', text: wjbs, weight: SEARCH_FIELDS.id }]
  let score = 0
  const matchedIn = []
  for (const f of fields) {
    const hits = terms.filter((t) => f.text.includes(t)).length
    if (hits > 0) { score += hits * f.weight; matchedIn.push(f.name) }
  }
  if (score === 0) return null
  return { WJBS: wjbs, BT: bt, FWZH: fwzh || null, ZDJGMC: zdjgmc || null, GBRQ: gbrq || null, SXRQ: sxrq || null, score, matchedIn }
}

function scanContentsByWjbs(root, wjbs, { codeSet = null, limit, includeWjbs }) {
  const wjbsBody = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : ''
  const rows = [], found = new Set()
  let total = 0
  return scanCsvRows(root, CONTENTS_CSV, (header, cells) => {
    const wjbsCol = header.indexOf('DE_01001'), codeCol = header.indexOf('DE_02001'), textCol = header.indexOf('DE_02002')
    if (wjbsCol < 0 || textCol < 0) return false
    const cell = (cells[wjbsCol] ?? '').trim()
    if (cell !== wjbs && cell !== wjbsBody) return
    const contentCode = codeCol >= 0 ? (cells[codeCol] ?? '').trim() : '', text = (cells[textCol] ?? '').trim()
    if (!text || (codeSet && codeSet.size > 0 && !codeSet.has(contentCode))) return
    total += 1; found.add(contentCode)
    if (rows.length < limit) rows.push(includeWjbs ? { wjbs, contentCode, text } : { contentCode, text })
  }).then(() => ({ rows, found, total }))
}

function readMirrorArticles(root, wjbs, options = {}) {
  const codes = (options.codes ?? []).filter((c) => c.trim()), codeSet = new Set(codes)
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 10), 1), 50)
  return scanContentsByWjbs(root, wjbs, { codeSet, limit, includeWjbs: true }).then(({ rows, found, total }) => ({
    articles: rows, missing: codes.filter((c) => !found.has(c)), total, capped: total > rows.length,
  }))
}

export function readLawDetailArticles(root, wjbs, { limit = 500 } = {}) {
  const cap = Math.min(Math.max(Math.floor(Number(limit) || 500), 1), 2000)
  return scanContentsByWjbs(root, wjbs, { limit: cap, includeWjbs: false }).then(({ rows, total }) => ({
    articles: rows, total, capped: total > rows.length,
  }))
}

const effectivityKeyOf = (row) => { const v = (row.SXX ?? '').trim(); return Object.hasOwn(EFFECT_CODES, v) ? v : 'unknown' }
const rowOf = (header, cells) => Object.fromEntries(header.map((col, i) => [col, cells[i] ?? '']))
const bucketSortDescThenKey = (map) => [...map.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
const encodeCursor = (fingerprint, key) => Buffer.from(JSON.stringify({ f: fingerprint, k: key })).toString('base64url')

function normalizeSxxFilter(value) {
  if (value === undefined || value === null || value === '' || value === 'current') return { unknown: false, codes: ['01'] }
  if (value === 'all' || (Array.isArray(value) && value.length === 0)) return { unknown: false, codes: null }
  const wanted = Array.isArray(value) ? value : [value], unknown = wanted.includes('unknown'), codes = []
  for (const v of wanted) {
    if (v === 'unknown') continue
    if (!Object.hasOwn(EFFECT_CODES, String(v))) throw codedError(`效力筛选只接受 01-05、'unknown' 或 'all'，收到：${v}`, 'validation_error', 400)
    codes.push(String(v))
  }
  return unknown && codes.length === 0 ? { unknown: true, codes: null } : { unknown, codes: codes.length ? codes : null }
}

function rowPassesFilters(row, filter, authority, year, fieldCode) {
  if (filter.codes !== null || filter.unknown) {
    const key = effectivityKeyOf(row)
    if (filter.codes !== null && !filter.codes.includes(key)) return false
    if (filter.unknown && key !== 'unknown') return false
  }
  if (authority && !(row.ZDJGMC ?? '').trim().toLocaleLowerCase().includes(authority)) return false
  if (year && !(row.GBRQ ?? '').trim().startsWith(year)) return false
  if (fieldCode && (row.FLFGDZWJFLDM ?? '').trim() !== fieldCode) return false
  return true
}

function hitKeyAfter(key, start) {
  if (key[0] !== start[0]) return key[0] < start[0]
  if (key[1] !== start[1]) return key[1] < start[1]
  return key[2] > start[2]
}

const filterNoteOf = (filter, authority, year, fieldCode) => {
  const parts = []
  if (filter.codes !== null) parts.push(`效力状态=${filter.codes.map((c) => EFFECT_CODES[c]).join('/')}${filter.unknown ? '/未标注' : ''}`)
  else if (filter.unknown) parts.push('效力状态=未标注（不冒现行）')
  if (authority) parts.push(`制定机关含"${authority}"`)
  if (year) parts.push(`公布年份=${year}`)
  if (fieldCode) parts.push(`文件类型原码=${fieldCode}（未核）`)
  return parts.length ? `计数口径=同过滤表达式之后：${parts.join('；')}` : '计数口径=全库（无筛选）'
}

function decodeSearchCursor(cursor, fingerprint) {
  if (cursor === null || cursor === undefined || cursor === '') return null
  let decoded
  try { decoded = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8')) }
  catch { throw codedError('检索游标不可解析，请重新发起检索', 'validation_error', 400) }
  if (decoded?.f !== fingerprint || !Array.isArray(decoded?.k) || decoded.k.length !== 3) {
    throw codedError('法规镜像已更新，检索游标已过期，请重新发起检索', 'law_mirror_cursor_stale', 409)
  }
  return decoded.k
}

export async function searchLaws(root, { query, filters = {}, pageSize = 20, cursor = null } = {}) {
  const terms = splitSearchTerms(String(query ?? ''))
  if (terms.length === 0) throw codedError('检索需要可用的关键词（字母/数字串长度 ≥ 2）', 'validation_error', 400)
  const size = Math.min(Math.max(Math.floor(Number(pageSize) || 20), 1), 100)
  const fingerprint = await mirrorFingerprint(root), startKey = decodeSearchCursor(cursor, fingerprint)
  const filter = normalizeSxxFilter(filters.sxx), authority = String(filters.authority ?? '').trim().toLocaleLowerCase()
  const year = String(filters.year ?? '').trim(), fieldCode = String(filters.fieldCode ?? '').trim()
  let matched = 0, skipped = 0
  const top = []
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    if (cells.length < header.length) { skipped++; return }
    const row = rowOf(header, cells)
    if (!rowPassesFilters(row, filter, authority, year, fieldCode)) return
    const hit = hitOf(header, cells, terms)
    if (!hit) return
    matched++; hit.status = effectivityKeyOf(row)
    if (startKey && !hitKeyAfter([hit.score, hit.GBRQ ?? '', hit.WJBS], startKey)) return
    if (top.length < size) { top.push(hit); top.sort(cmpHit) }
    else if (cmpHit(hit, top[top.length - 1]) < 0) { top[top.length - 1] = hit; top.sort(cmpHit) }
  })
  const last = top[top.length - 1]
  return {
    q: String(query ?? ''), fingerprint, matched, total: matched, pageSize: size, items: top,
    nextCursor: top.length === size && last ? encodeCursor(fingerprint, [last.score, last.GBRQ ?? '', last.WJBS]) : null,
    skipped, sortNote: 'score 降序 → GBRQ 降序 → WJBS 升序（确定性全序；score 只是检索排序权重，不代表法律效力高低）',
    filterNote: filterNoteOf(filter, authority, year, fieldCode),
  }
}

export async function listFacets(root, { filters = {} } = {}) {
  const filter = filters.sxx === undefined || filters.sxx === '' ? { unknown: false, codes: null } : normalizeSxxFilter(filters.sxx)
  const authority = String(filters.authority ?? '').trim(), year = String(filters.year ?? '').trim(), fieldCode = String(filters.fieldCode ?? '').trim()
  const scoped = filter.codes !== null || filter.unknown || authority !== '' || year !== '' || fieldCode !== ''
  const fingerprint = await mirrorFingerprint(root), byAuthority = new Map(), byYear = new Map(), byCode = new Map(), effectivity = { unknown: 0 }
  let documents = 0, skipped = 0
  const authLower = authority.toLocaleLowerCase()
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    if (cells.length < header.length) { skipped++; return }
    const row = rowOf(header, cells)
    if (!rowPassesFilters(row, filter, authLower, year, fieldCode)) return
    documents++
    const authVal = (row.ZDJGMC ?? '').trim(); if (authVal) byAuthority.set(authVal, (byAuthority.get(authVal) ?? 0) + 1)
    const gbrq = (row.GBRQ ?? '').trim(); if (/^\d{4}/.test(gbrq)) byYear.set(gbrq.slice(0, 4), (byYear.get(gbrq.slice(0, 4)) ?? 0) + 1)
    for (const f of ['FLFGDZWJFLDM', 'SXX']) {
      const v = (row[f] ?? '').trim(); if (!v) continue
      const m = byCode.get(f) ?? new Map(); m.set(v, (m.get(v) ?? 0) + 1); byCode.set(f, m)
    }
    const key = effectivityKeyOf(row); effectivity[key] = (effectivity[key] ?? 0) + 1
  })
  return {
    scope: scoped ? 'filtered' : 'all', scopeNote: filterNoteOf(filter, authority, year, fieldCode), fingerprint, documents,
    byAuthority: bucketSortDescThenKey(byAuthority).slice(0, FACET_AUTHORITY_TOP),
    byYear: [...byYear.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0)),
    byFieldCode: [...byCode.entries()].map(([field, m]) => ({ field, counts: bucketSortDescThenKey(m) })),
    effectivity, skipped,
  }
}

export { parseCsvLine, CsvLineAssembler, scanCsvRows, hitOf, cmpHit, splitSearchTerms, findDocumentByKey, readMirrorArticles, resolveEffectivityFromRow, citationGateFromRow, EFFECT_CODES, mirrorFingerprint, WJBS_PREFIX }
