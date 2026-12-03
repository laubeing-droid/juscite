import { readFileSync } from 'node:fs'
import { calcError, parseDateStrict, isoOf } from './arithmetic.js'

export const rateData = JSON.parse(readFileSync(new URL('./rate-data.json', import.meta.url), 'utf8'))
export const LPR_SOURCE_URL = 'https://www.chinamoney.com.cn/ags/ms/cm-u-bk-currency/LprHis?lang=CN'
export const rateDate = (row) => row.effective_on ?? row.published_on
const issuerVerified = (row) => row.issuer_primary_check === 'VERIFIED' || row.issuer_original_check === 'VERIFIED'

export function ratesSummary(records = rateData.records) {
  const latest = records.filter((record) => record.era === 'LPR').sort((a, b) => a.published_on.localeCompare(b.published_on)).at(-1)
  const issuer_verification = Object.fromEntries(['LPR', 'BENCHMARK'].map((era) => {
    const rows = records.filter((row) => row.era === era), matched = rows.filter(issuerVerified).length
    return [era, { rows: rows.length, matched, original_announcements_matched: rows.filter((row) => row.issuer_original_check === 'VERIFIED').length, official_history_matched: rows.filter((row) => row.issuer_source_kind === 'ISSUER_OFFICIAL_HISTORY_TABLE' && row.issuer_primary_check === 'VERIFIED').length, status: matched === rows.length ? 'VERIFIED' : matched ? 'PARTIAL' : 'UNKNOWN' }]
  }))
  return { latest, count: records.length, checked_on: rateData.checked_on, intake: rateData.intake,
    coverage_policy: rateData.coverage_policy, source_scope: rateData.source_scope, issuer_verification }
}

export function lookupRate(input = {}, records = rateData.records) {
  const era = input.era ?? 'LPR'
  if (!['BENCHMARK', 'LPR'].includes(era)) throw calcError('era 只允许 BENCHMARK/LPR')
  const rows = records.filter((record) => record.era === era).sort((a, b) => rateDate(a).localeCompare(rateDate(b)))
  const date = input.date === undefined ? rows.at(-1) && rateDate(rows.at(-1)) : isoOf(parseDateStrict(input.date, 'date'))
  if (!date || date < (rows[0] && rateDate(rows[0])) || date > (rows.at(-1) && rateDate(rows.at(-1)))) {
    throw calcError(`RATE_COVERAGE_MISSING：${era} 仅有 ${rows[0] && rateDate(rows[0])} 至 ${rows.at(-1) && rateDate(rows.at(-1))} 的已获取${era === 'BENCHMARK' ? '生效日' : '公布日'}，不外推 ${date}`)
  }
  const row = rows.filter((record) => rateDate(record) <= date).at(-1)
  const requested = input.tenor ?? (era === 'LPR' ? '1y' : '1y')
  const alias = era === 'LPR' ? { '1y': '1y', '5y+': 'over_5y', over_5y: 'over_5y' }
    : rateDate(row) < '2014-11-22' ? { '6m': 'within_6m', '1y': '6m_to_1y', '3y': '1_to_3y', '5y': '3_to_5y', '5y+': 'over_5y' }
      : { '6m': 'within_1y', '1y': 'within_1y', '3y': '1_to_5y', '5y': '1_to_5y', '5y+': 'over_5y' }
  const tenor = alias[requested] ?? requested
  const value = row.rates_percent[tenor]
  if (value === undefined) throw calcError(`该公布值无期限档 ${requested}；可用：${Object.keys(row.rates_percent).join('/')}`)
  if (!issuerVerified(row) && input.candidate !== true) throw calcError(`RATE_SOURCE_UNVERIFIED：${rateDate(row)} 发行方来源仍 UNKNOWN；不得用于有效库自动计算。候选审阅须显式 candidate=true。`)
  return { era, requested_date: date, reference_on: rateDate(row), published_on: row.published_on, effective_on: row.effective_on, date_basis: era === 'BENCHMARK' ? 'effective_on' : 'published_on', announcement_published_on_status: row.announcement_published_on_status, tenor, rate_percent: value,
    source_url: row.source_url, issuer_source_url: row.issuer_source_url, issuer_source_kind: row.issuer_source_kind, issuer_corroborating_source: row.issuer_corroborating_source, issuer_source_method: row.era === 'LPR' ? 'POST' : 'GET', verification: row.verification, issuer_primary_check: row.issuer_primary_check ?? row.issuer_original_check, issuer_original_check: row.issuer_original_check,
    legal_applicability_verified: false, effective: issuerVerified(row), ...(tenor !== requested ? { requested_tenor: requested, mapping_note: '按该日官方公布的期限档映射；LPR 仅两档，不填造其他期限档。' } : {}) }
}

/** Refresh only fixed public numeric data; no case, model input or credentials leave the app. */
export async function fetchOfficialLpr({ signal } = {}) {
  const response = await fetch(LPR_SOURCE_URL, { method: 'POST', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000) })
  if (!response.ok) throw calcError(`官方利率页读取失败 HTTP ${response.status}`, 502)
  let payload
  try { payload = await response.json() } catch (error) { throw calcError(`官方利率页数据结构变化：${error.message}`, 502) }
  if (String(payload.head?.rep_code) !== '200' || !Array.isArray(payload.records)) throw calcError('发行方利率接口未返回成功数据，保留既有快照', 502)
  const records = []
  for (const row of payload.records) {
    const date = isoOf(parseDateStrict(row.showDateCN, '公布日'))
    const rates = [row['1Y'], row['5Y']]
    if (!rates.every((value) => typeof value === 'string' && /^\d{1,2}\.\d{1,4}$/.test(value))) throw calcError('官方利率页数值结构变化，保留既有快照', 502)
    records.push({ era: 'LPR', published_on: date, rates_percent: { '1y': rates[0], over_5y: rates[1] }, source_url: 'https://www.chinamoney.com.cn/chinese/bklpr/', issuer_source_url: LPR_SOURCE_URL,
      verification: 'ISSUER_ORIGINAL_MATCHED', issuer_original_check: 'VERIFIED' })
  }
  if (!records.length) throw calcError('官方利率页未取得完整两档数据，保留既有快照', 502)
  return records
}
