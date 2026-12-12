/**
 * Juscite legal — 法律咨询 RAG 编排链（P05-W06 / A0938）。
 *
 * 编排固定为四步（A0938 记录卡）：门控（新鲜度路由判定是否需要网络路，A0724）
 * → 三路并行（法条/类案/网络，Promise.allSettled，每路保来源 ID/适用日期/成败）
 * → 草拟（本地材料确定性合成草稿；缺一路远端源仍草拟并明列未取得源）
 * → 卡片（来源 ID/适用日期/成败逐路显示）。原 cn-doc legal_consult 是闭源云端
 * 服务，无可用源码：原方法文本以 A0938 记录卡为准，生成由当前 Pi 会话消费
 * 本工具产出的引用卡完成，不建第二模型内核、不复建 Gate/Generate 服务端
 * （U0024）。原 Skill 面向法考的客观题/主观题分支不作为律师默认路由（不实现
 * 该门控分类）。检索调用走 P05-W07 的隐私载荷通道与 P05-W16 的研究记录
 * （由挂载方 index.js 注入 ports 承接）。来源登记见 PROVENANCE.md 本包节。
 */

import { requiresWebSearch, buildWebSearchQuery } from './upstream/upstream-doc-tools/fact-verification.mjs'

export const consultError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

const DATE8_RE = /^\d{8}$/

/** asOf 归一：YYYY-MM-DD / YYYYMMDD → YYYYMMDD；空/缺省 → null；畸形具名 400。 */
export function foldConsultAsOf(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const folded = String(value).trim().replaceAll('-', '')
  if (!DATE8_RE.test(folded)) throw consultError('validation_error', `asOf 须为 YYYYMMDD 或 YYYY-MM-DD，收到：${value}`)
  return folded
}

/** 引用键：同材料跨路对键去重（标题归一 + WJBS/条号/URL 任一稳定定位）。 */
export function citationKeyOf(citation) {
  const title = String(citation?.title ?? '').trim().replace(/\s+/g, '').toLowerCase()
  if (!title) return null // 无标题引用无法与其他路对键，不参与去重（原样保留）
  const locator = [
    String(citation?.wjbs ?? '').trim().toLowerCase(),
    String(citation?.articleNo ?? '').trim(),
    String(citation?.caseNumber ?? '').trim(),
    String(citation?.url ?? '').trim().toLowerCase().replace(/\/+$/, ''),
  ].join('|')
  return `${title}#${locator}`
}

/**
 * 同结果按引用键去重：同一材料引用不因多路重复检索复制为多事实（重复命中只
 * 合并 viaRoutes 来源路清单，首见位置的其余字段原样保留）。
 */
export function dedupeCitations(citations) {
  const seen = new Map()
  const out = []
  for (const citation of Array.isArray(citations) ? citations : []) {
    const key = citationKeyOf(citation)
    if (key === null) {
      out.push(citation)
      continue
    }
    const existing = seen.get(key)
    if (existing) {
      existing.viaRoutes = [...new Set([...(existing.viaRoutes ?? [existing.route]) , ...(citation.viaRoutes ?? [citation.route])])]
      continue
    }
    seen.set(key, citation)
    out.push(citation)
  }
  return out
}

/**
 * 三路并行（Promise.allSettled）：每路一条 leg { route, sourceId, query, asOf,
 * run }；外部 signal 联动到每路子请求 signal——取消真实终止全部在途子请求。
 * 返回逐路结果 { route, sourceId, ok, applicableDate?, citations? / error?,
 * cancelled? }，失败不抛（编排层汇总，不让单路失败炸掉其余两路）。
 */
export async function fanoutSearch({ legs, signal } = {}) {
  const list = Array.isArray(legs) ? legs : []
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', abort, { once: true })
  }
  const settled = await Promise.allSettled(list.map(async (leg) => leg.run({ query: leg.query, asOf: leg.asOf, signal: controller.signal })))
  if (signal) signal.removeEventListener('abort', abort)
  return list.map((leg, index) => {
    const outcome = settled[index]
    if (outcome.status === 'fulfilled') {
      const value = outcome.value ?? {}
      return {
        route: leg.route,
        sourceId: leg.sourceId ?? leg.route,
        ok: true,
        applicableDate: value.applicableDate ?? leg.asOf ?? null,
        citations: Array.isArray(value.citations) ? value.citations : [],
        ...(value.note ? { note: value.note } : {}),
      }
    }
    const reason = outcome.reason
    const text = String(reason?.message ?? reason ?? 'unavailable')
    return {
      route: leg.route,
      sourceId: leg.sourceId ?? leg.route,
      ok: false,
      error: text,
      applicableDate: leg.asOf ?? null,
      citations: [],
      ...(controller.signal.aborted && /abort/i.test(`${reason?.name ?? ''}${text}`) ? { cancelled: true } : {}),
    }
  })
}

/** 草拟（确定性合成）：本地材料 + 引用卡 → 草稿骨架；零命中=UNKNOWN 不冒有据。 */
function assembleDraft({ question, asOf, routes, citations, missingSources }) {
  const statuteHits = citations.filter((c) => c.route === 'statutes')
  const caseHits = citations.filter((c) => c.route === 'cases')
  const webHits = citations.filter((c) => c.route === 'web')
  const insufficient = citations.length === 0
  // 时效注记：网页内容恒标时效未核；仅附件/无时点核验的法条类案同样标时效未核。
  const freshnessNotes = []
  if (webHits.length) freshnessNotes.push('网络路结果为公开网页内容：时效未核、不具法律权威，不得作为现行法依据直接引用。')
  const asOfNote = asOf ? `按已选案件行为时点 ${asOf.slice(0, 4)}-${asOf.slice(4, 6)}-${asOf.slice(6, 8)} 查适用法；已废止历史版本不默认排除，效力以逐条效力窗口签注为准，未签现行。` : '未给查询时点：效力签注缺时点不可做（fail-closed），法条结果不签现行。'
  const missingStatuteWindow = statuteHits.length > 0 && statuteHits.every((c) => c.inForceWindow !== 'yes')
  if (!webHits.length && missingStatuteWindow) freshnessNotes.push('法条路结果在本时点均不处于施行窗口或窗口未知：适用法时效未核，需律师按材料另行核验。')
  if (insufficient) freshnessNotes.push('来源证据不足 UNKNOWN：三路均无可引用材料，本稿仅为待补研究骨架。')

  const lines = []
  lines.push(`## 咨询草稿（本地材料合成；供律师审阅，非法律意见）`)
  lines.push('')
  lines.push(`**问题**：${question}`)
  lines.push('')
  lines.push(`**时点**：${asOfNote}`)
  lines.push('')
  lines.push('### 引用卡')
  if (insufficient) {
    lines.push('')
    lines.push('（无：三路检索均未取得可引用材料，来源证据不足 UNKNOWN。）')
  } else {
    for (const citation of citations) {
      const routeLabel = citation.route === 'statutes' ? '法条' : citation.route === 'cases' ? '类案' : '网络'
      const bits = [`来源ID ${citation.sourceId ?? citation.route}`, `适用日期 ${citation.applicableDate ?? '未标'}`]
      if (citation.statusLabel) bits.push(`效力 ${citation.statusLabel}${citation.inForceWindow === 'yes' ? '（查询时点处于施行窗口=当时有效，未签现行）' : ''}`)
      if (citation.freshnessUnverified) bits.push('时效未核（公开网页，不具法律权威）')
      lines.push(`- [${routeLabel}] ${citation.title}${citation.articleNo ? ` ${citation.articleNo}` : ''}（${bits.join('；')}）`)
    }
  }
  if (missingSources.length) {
    lines.push('')
    lines.push('### 未取得源（草拟已照常，以下各路未取得）')
    for (const missing of missingSources) lines.push(`- ${missing.route}：${missing.error}`)
  }
  if (freshnessNotes.length) {
    lines.push('')
    lines.push('### 时效与权威注记')
    for (const note of freshnessNotes) lines.push(`- ${note}`)
  }
  return {
    status: insufficient ? 'UNKNOWN' : 'drafted',
    text: lines.join('\n'),
    freshnessUnverified: webHits.length > 0 || insufficient || missingStatuteWindow,
    citationCount: citations.length,
  }
}

/**
 * 法律咨询编排主入口。
 * @param input {question, caseId?, asOf?, sources?, signal?}
 *   sources=每路可选来源说明 [{route, sourceId}]（缺省用 ports 自带 sourceId）。
 * @param ports {statutes:{search({query,asOf,signal})}, cases:{...}, web:{...},
 *   requiresWebSearch?, buildWebSearchQuery?}
 *   statutes/cases/web 三路注入（挂载方接现法条链/类案链/web_search provider）；
 *   新鲜度路由缺省用 upstream upstream-doc-tools 原函数（A0724 只传可信用户任务文本）。
 * @returns {question, caseId, asOf, webRequired, routes, citations, missingSources, draft}
 */
export async function runLegalConsult(input, ports) {
  const question = String(input?.question ?? '').trim()
  if (!question) throw consultError('validation_error', 'legal_consult 需要非空 question', 400)
  const asOf = foldConsultAsOf(input?.asOf)
  const signal = input?.signal ?? null
  if (signal?.aborted) throw consultError('cancelled', '发起前已取消：未发起任何检索', 409)
  const chain = ports && typeof ports === 'object' ? ports : {}

  // 门控（新鲜度路由）：仅附件/显式不联网=原文 optsOut 分支返回 false → 网络路不发起，零出站。
  const freshnessOf = typeof chain.requiresWebSearch === 'function' ? chain.requiresWebSearch : requiresWebSearch
  const queryOf = typeof chain.buildWebSearchQuery === 'function' ? chain.buildWebSearchQuery : buildWebSearchQuery
  const attachmentsOnly = input?.attachmentsOnly === true
    || /(?:仅|只)(?:(?:根据|依据|使用|看)[的]?)?附件/.test(question)
  const offline = attachmentsOnly || /(?:不要|无需|不用|不需要|禁止)(?:联网|上网|使用网页|使用网络)/.test(question)
  const webRequired = !offline && freshnessOf(question) === true
  const requestedSources = Array.isArray(input?.sources) ? input.sources : []
  const sourceIdFor = (route, fallback) => {
    const hit = requestedSources.find((s) => s?.route === route)
    return String(hit?.sourceId ?? fallback)
  }

  const legs = []
  // 法条路：P05-W01 statute 链（时点参数透传；sxx=all 不默认排掉已废止历史法）。
  if (!attachmentsOnly) legs.push({
    route: 'statutes',
    sourceId: sourceIdFor('statutes', chain.statutes?.sourceId ?? 'local-law-mirror'),
    query: question,
    asOf,
    run: async ({ query, asOf, signal }) => {
      if (!chain.statutes?.search) throw consultError('statute_route_unavailable', '法条路未接入（statute 链不可用）', 503)
      return chain.statutes.search({ query, asOf, signal })
    },
  })
  // 类案路：P05-W04 case_search 链（时点随行透传；类案仅 consult——咨询必含）。
  if (!offline) legs.push({
    route: 'cases',
    sourceId: sourceIdFor('cases', chain.cases?.sourceId ?? 'case-sources'),
    query: question,
    asOf,
    run: async ({ query, asOf, signal }) => {
      if (!chain.cases?.search) throw consultError('case_route_unavailable', '类案路未接入（case_search 链不可用）', 503)
      return chain.cases.search({ query, asOf, signal })
    },
  })
  // 网络路：仅新鲜度路由命中才发起；未命中记 skipped（零出站），不发空查询。
  if (webRequired) {
    legs.push({
      route: 'web',
      sourceId: sourceIdFor('web', chain.web?.sourceId ?? 'web-search'),
      query: queryOf(question),
      asOf: null, // 网页内容无适用时点：恒标时效未核
      run: async ({ query, signal }) => {
        if (!chain.web?.search) throw consultError('web_route_unavailable', '网络路未接入（web_search provider 不可用）', 503)
        return chain.web.search({ query, signal })
      },
    })
  }

  const routes = await fanoutSearch({ legs, signal })
  const webRoute = routes.find((r) => r.route === 'web')
  if (webRoute === undefined) {
    routes.push({ route: 'web', sourceId: sourceIdFor('web', 'web-search'), ok: true, skipped: true, applicableDate: null, citations: [], note: '新鲜度路由未命中（含仅附件/显式不联网）：网络路不发起，零出站' })
  }
  if (signal?.aborted) {
    throw consultError('cancelled', '已取消：在途子请求已真实中止，不产出草稿', 409)
  }

  // 每路结果保 { sourceId, 适用日期, ok, error }；citations 带路标与来源 ID。
  const flatCitations = []
  for (const route of routes) {
    for (const citation of route.citations ?? []) {
      flatCitations.push({ ...citation, route: citation.route ?? route.route, sourceId: citation.sourceId ?? route.sourceId, applicableDate: citation.applicableDate ?? route.applicableDate ?? null })
    }
  }
  const citations = dedupeCitations(flatCitations)
  const missingSources = routes.filter((r) => r.ok === false).map((r) => ({ route: r.route, sourceId: r.sourceId, error: r.error }))
  const draft = assembleDraft({ question, asOf, routes, citations, missingSources })
  if (attachmentsOnly) draft.freshnessUnverified = true
  return { question, caseId: input?.caseId ?? null, asOf, webRequired, routes, citations, missingSources, draft }
}
