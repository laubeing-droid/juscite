/**
 * Juscite legal — 法律咨询 RAG 编排链（P05-W06 / A0938）。
 *
 * 编排固定为四步（A0938 记录卡）：门控（新鲜度路由判定是否需要网络路，A0724）
 * → 三路并行（法条/类案/网络，Promise.allSettled，每路保来源 ID/适用日期/成败）
 * → 草拟（本地材料确定性合成草稿；缺一路远端源仍草拟并明列未取得源）
 * → 卡片（来源 ID/适用日期/成败逐路显示）。原 CnLegal legal_consult 是闭源云端
 * 服务，无可用源码：原方法文本以 A0938 记录卡为准，生成由当前 Pi 会话消费
 * 本工具产出的引用卡完成，不建第二模型内核、不复建 Gate/Generate 服务端
 * （U0024）。原 Skill 面向法考的客观题/主观题分支不作为律师默认路由（不实现
 * 该门控分类）。检索调用走 P05-W07 的隐私载荷通道与 P05-W16 的研究记录
 * （由挂载方 index.js 注入 ports 承接）。来源登记见 PROVENANCE.md 本包节。
 */

import { DATE8_RE, codedError } from './lib/shared.js'
import { requiresWebSearch, buildWebSearchQuery } from './upstream/research-ref/fact-verification.mjs'

export const consultError = (code, message, status = 400) => codedError(message, code, status)

export function foldConsultAsOf(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const folded = String(value).trim().replaceAll('-', '')
  if (!DATE8_RE.test(folded)) throw consultError('validation_error', `asOf 须为 YYYYMMDD 或 YYYY-MM-DD，收到：${value}`)
  return folded
}

export function citationKeyOf(citation) {
  const title = String(citation?.title ?? '').trim().replace(/\s+/g, '').toLowerCase()
  if (!title) return null
  return `${title}#${[String(citation?.wjbs ?? '').trim().toLowerCase(), String(citation?.articleNo ?? '').trim(), String(citation?.caseNumber ?? '').trim(), String(citation?.url ?? '').trim().toLowerCase().replace(/\/+$/, '')].join('|')}`
}

export function dedupeCitations(citations) {
  const seen = new Map(), out = []
  for (const citation of Array.isArray(citations) ? citations : []) {
    const key = citationKeyOf(citation)
    if (key === null) { out.push(citation); continue }
    const existing = seen.get(key)
    if (existing) existing.viaRoutes = [...new Set([...(existing.viaRoutes ?? [existing.route]), ...(citation.viaRoutes ?? [citation.route])])]
    else { seen.set(key, citation); out.push(citation) }
  }
  return out
}

export async function fanoutSearch({ legs, signal } = {}) {
  const list = Array.isArray(legs) ? legs : [], controller = new AbortController(), abort = () => controller.abort()
  if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', abort, { once: true }) }
  const settled = await Promise.allSettled(list.map(async (leg) => leg.run({ query: leg.query, asOf: leg.asOf, signal: controller.signal })))
  if (signal) signal.removeEventListener('abort', abort)
  return list.map((leg, i) => {
    const outcome = settled[i]
    if (outcome.status === 'fulfilled') {
      const value = outcome.value ?? {}
      return { route: leg.route, sourceId: leg.sourceId ?? leg.route, ok: true, applicableDate: value.applicableDate ?? leg.asOf ?? null, citations: Array.isArray(value.citations) ? value.citations : [], ...(value.note ? { note: value.note } : {}) }
    }
    const reason = outcome.reason, text = String(reason?.message ?? reason ?? 'unavailable')
    return { route: leg.route, sourceId: leg.sourceId ?? leg.route, ok: false, error: text, applicableDate: leg.asOf ?? null, citations: [], ...(controller.signal.aborted && /abort/i.test(`${reason?.name ?? ''}${text}`) ? { cancelled: true } : {}) }
  })
}

function assembleDraft({ question, asOf, citations, missingSources }) {
  const statuteHits = citations.filter((c) => c.route === 'statutes'), webHits = citations.filter((c) => c.route === 'web')
  const insufficient = citations.length === 0, freshnessNotes = []
  if (webHits.length) freshnessNotes.push('网络路结果为公开网页内容：时效未核、不具法律权威，不得作为现行法依据直接引用。')
  const asOfNote = asOf ? `按已选案件行为时点 ${asOf.slice(0, 4)}-${asOf.slice(4, 6)}-${asOf.slice(6, 8)} 查适用法；已废止历史版本不默认排除，效力以逐条效力窗口签注为准，未签现行。` : '未给查询时点：效力签注缺时点不可做（fail-closed），法条结果不签现行。'
  const missingStatuteWindow = statuteHits.length > 0 && statuteHits.every((c) => c.inForceWindow !== 'yes')
  if (!webHits.length && missingStatuteWindow) freshnessNotes.push('法条路结果在本时点均不处于施行窗口或窗口未知：适用法时效未核，需律师按材料另行核验。')
  if (insufficient) freshnessNotes.push('来源证据不足 UNKNOWN：三路均无可引用材料，本稿仅为待补研究骨架。')
  const lines = ['## 咨询草稿（本地材料合成；供律师审阅，非法律意见）', '', `**问题**：${question}`, '', `**时点**：${asOfNote}`, '', '### 引用卡']
  if (insufficient) lines.push('', '（无：三路检索均未取得可引用材料，来源证据不足 UNKNOWN。）')
  else for (const c of citations) {
    const label = c.route === 'statutes' ? '法条' : c.route === 'cases' ? '类案' : '网络'
    const bits = [`来源ID ${c.sourceId ?? c.route}`, `适用日期 ${c.applicableDate ?? '未标'}`]
    if (c.statusLabel) bits.push(`效力 ${c.statusLabel}${c.inForceWindow === 'yes' ? '（查询时点处于施行窗口=当时有效，未签现行）' : ''}`)
    if (c.freshnessUnverified) bits.push('时效未核（公开网页，不具法律权威）')
    lines.push(`- [${label}] ${c.title}${c.articleNo ? ` ${c.articleNo}` : ''}（${bits.join('；')}）`)
  }
  if (missingSources.length) { lines.push('', '### 未取得源（草拟已照常，以下各路未取得）'); for (const m of missingSources) lines.push(`- ${m.route}：${m.error}`) }
  if (freshnessNotes.length) { lines.push('', '### 时效与权威注记'); for (const n of freshnessNotes) lines.push(`- ${n}`) }
  return { status: insufficient ? 'UNKNOWN' : 'drafted', text: lines.join('\n'), freshnessUnverified: webHits.length > 0 || insufficient || missingStatuteWindow, citationCount: citations.length }
}

function buildConsultLegs({ question, asOf, attachmentsOnly, offline, webRequired, sourceIdFor, chain, queryOf }) {
  const legs = []
  if (!attachmentsOnly) legs.push({ route: 'statutes', sourceId: sourceIdFor('statutes', chain.statutes?.sourceId ?? 'local-law-mirror'), query: question, asOf, run: async ({ query, asOf: a, signal }) => { if (!chain.statutes?.search) throw consultError('statute_route_unavailable', '法条路未接入（statute 链不可用）', 503); return chain.statutes.search({ query, asOf: a, signal }) } })
  if (!offline) legs.push({ route: 'cases', sourceId: sourceIdFor('cases', chain.cases?.sourceId ?? 'case-sources'), query: question, asOf, run: async ({ query, asOf: a, signal }) => { if (!chain.cases?.search) throw consultError('case_route_unavailable', '类案路未接入（case_search 链不可用）', 503); return chain.cases.search({ query, asOf: a, signal }) } })
  if (webRequired) legs.push({ route: 'web', sourceId: sourceIdFor('web', chain.web?.sourceId ?? 'web-search'), query: queryOf(question), asOf: null, run: async ({ query, signal }) => { if (!chain.web?.search) throw consultError('web_route_unavailable', '网络路未接入（web_search provider 不可用）', 503); return chain.web.search({ query, signal }) } })
  return legs
}

export async function runLegalConsult(input, ports) {
  const question = String(input?.question ?? '').trim()
  if (!question) throw consultError('validation_error', 'legal_consult 需要非空 question', 400)
  const asOf = foldConsultAsOf(input?.asOf), signal = input?.signal ?? null
  if (signal?.aborted) throw consultError('cancelled', '发起前已取消：未发起任何检索', 409)
  const chain = ports && typeof ports === 'object' ? ports : {}
  const freshnessOf = typeof chain.requiresWebSearch === 'function' ? chain.requiresWebSearch : requiresWebSearch
  const queryOf = typeof chain.buildWebSearchQuery === 'function' ? chain.buildWebSearchQuery : buildWebSearchQuery
  const attachmentsOnly = input?.attachmentsOnly === true || /(?:仅|只)(?:(?:根据|依据|使用|看)[的]?)?附件/.test(question)
  const offline = attachmentsOnly || /(?:不要|无需|不用|不需要|禁止)(?:联网|上网|使用网页|使用网络)/.test(question)
  const webRequired = !offline && freshnessOf(question) === true
  const requestedSources = Array.isArray(input?.sources) ? input.sources : []
  const sourceIdFor = (route, fallback) => String(requestedSources.find((s) => s?.route === route)?.sourceId ?? fallback)
  const legs = buildConsultLegs({ question, asOf, attachmentsOnly, offline, webRequired, sourceIdFor, chain, queryOf })
  const routes = await fanoutSearch({ legs, signal })
  if (!routes.some((r) => r.route === 'web')) routes.push({ route: 'web', sourceId: sourceIdFor('web', 'web-search'), ok: true, skipped: true, applicableDate: null, citations: [], note: '新鲜度路由未命中（含仅附件/显式不联网）：网络路不发起，零出站' })
  if (signal?.aborted) throw consultError('cancelled', '已取消：在途子请求已真实中止，不产出草稿', 409)
  const citations = dedupeCitations(routes.flatMap((r) => (r.citations ?? []).map((c) => ({ ...c, route: c.route ?? r.route, sourceId: c.sourceId ?? r.sourceId, applicableDate: c.applicableDate ?? r.applicableDate ?? null }))))
  const missingSources = routes.filter((r) => r.ok === false).map((r) => ({ route: r.route, sourceId: r.sourceId, error: r.error }))
  const draft = assembleDraft({ question, asOf, citations, missingSources })
  if (attachmentsOnly) draft.freshnessUnverified = true
  return { question, caseId: input?.caseId ?? null, asOf, webRequired, routes, citations, missingSources, draft }
}
