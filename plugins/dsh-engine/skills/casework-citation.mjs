/**
 * casework-citation.mjs — lawd 办案技能族的引用验真只读面（P12-W05 / A1305）。
 *
 * 来源与边界：
 * - 提取逻辑按 lawd-legal-citation-verifier/scripts/extract_citations.py（MIT，
 *   ExpertCatalog v3.0.6）的 LAW_CITATION_RE / CASE 语义词移植 JS（施工单指定
 *   《法规名》+条号模式与款/项扩展），输出字段按施工单 {law,article,raw,start,end}。
 * - casework_citation_review 工具语义按 lawd-legal-citation-verifier SKILL.md
 *   的「确认前零查 / 连接器不可用不降级 / 修正文本取原文 / 单条失败不终止」移植：
 *   确认清单前零查询；确认后只在用户已配置的真实权威检索渠道上逐条查询
 *   （legal 插件 /laws/search + /laws/articles 镜像链，经本机回环 HTTP 纯运输段，
 *   形状= cases/leads.js businessRequest 同款，不复制业务）；渠道不可用/全失败
 *   只报「未能验证」，不出验真报告；不接第二法源库、不建 LCCC/案例库、
 *   不执行任意命令、模型知识永不充当权威原文。
 */

import { defineTool } from '@deepseek-ai/dsh-tools'

/** 跨插件回环纯运输段（形状= cases/leads.js businessRequest 纯运输段：
 * 仅 127.0.0.1 + token/cookie；无业务逻辑）。 */
async function lawLoopback(path, { signal } = {}) {
  const base = (process.env.JUSCITE_RUNTIME_URL ?? '').trim()
  if (!base) throw Object.assign(new Error('本机业务接口未接通（JUSCITE_RUNTIME_URL 缺失）'), { code: 'casework_transport_unavailable' })
  const url = new URL(path, base)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw Object.assign(new Error('业务请求仅允许本机127.0.0.1'), { code: 'casework_transport_unavailable' })
  const headers = { 'content-type': 'application/json' }
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  let response
  try {
    response = await fetch(url, { method: 'GET', headers, signal, redirect: 'error' })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw Object.assign(new Error(`业务接口连接失败：${error instanceof Error ? error.message : String(error)}`), { code: 'casework_transport_unavailable' })
  }
  let payload = null
  try { payload = await response.json() } catch { /* 非 JSON 按空体 */ }
  if (!response.ok) throw Object.assign(new Error(String(payload?.message ?? `业务接口HTTP ${response.status}`)), { code: 'casework_source_failed' })
  return payload
}

// ---------------------------------------------------------------------------
// 条号归一（中文数字 ↔ 阿拉伯数字；镜像 contentCode 双形态匹配用）
// ---------------------------------------------------------------------------

const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const CN_UNIT = { 十: 10, 百: 100, 千: 1000 }

/** 中文数字段（不含「之N」）→ 数字；已含阿拉伯数字原样。解析不了返回 null。 */
export function cnArticleNumber(text) {
  const raw = String(text ?? '').trim().replace(/^第/, '').replace(/条$/, '')
  if (/^\d+$/.test(raw)) return Number(raw)
  let total = 0
  let section = 0
  let current = 0
  let sawDigit = false
  for (const ch of raw) {
    if (ch in CN_DIGIT) { current = CN_DIGIT[ch]; sawDigit = true; continue }
    if (ch in CN_UNIT) {
      if (!sawDigit && ch === '十') current = 1
      section += current * CN_UNIT[ch]
      current = 0
      sawDigit = false
      continue
    }
    return null
  }
  total = section + current
  return sawDigit || section > 0 ? total : (raw === '' ? null : null)
}

/** 条号匹配键：第X条/之N/款/项 → 归一形态数组（原文 + 纯数字主条）。 */
function articleMatchKeys(article) {
  const raw = String(article ?? '').trim()
  const keys = new Set([raw])
  const number = cnArticleNumber(raw)
  if (number !== null) keys.add(`第${number}条`)
  return [...keys]
}

// ---------------------------------------------------------------------------
// 提取（原 extract_citations.py 语义移植）
// ---------------------------------------------------------------------------

const CN_NUM_CLASS = '零〇一二三四五六七八九十百千'
const NUM_CLASS = `[${CN_NUM_CLASS}0-9０-９]`
const ARTICLE_CLASS = `第${NUM_CLASS}+条(?:之[${CN_NUM_CLASS}]+)?(?:第${NUM_CLASS}+款)?(?:第[（(]?${NUM_CLASS}+[）)]?项)?`
const LAW_CITATION_RE = new RegExp(`(《[^《》\\n]{1,80}》)\\s*(${ARTICLE_CLASS})`, 'g')

/** 从文本提取《法规名》第X条（含款/项/之N 后缀）引用。
 * 输出 [{law, article, raw, start, end}]；同一 (law,article) 重复出现只记首个
 * 出现位置（与原脚本去重键一致）。 */
export function extractCaseworkCitations(text) {
  const source = String(text ?? '')
  const seen = new Set()
  const citations = []
  for (const match of source.matchAll(LAW_CITATION_RE)) {
    const law = match[1].slice(1, -1)
    const article = match[2]
    const key = `${law}\u0000${article}`
    if (seen.has(key)) continue
    seen.add(key)
    citations.push({ law, article, raw: match[0], start: match.index, end: match.index + match[0].length })
  }
  return citations
}

// ---------------------------------------------------------------------------
// 默认真实查询链（用户已配置的权威检索渠道 = legal 插件镜像 statute 链）
// ---------------------------------------------------------------------------

/** 单条查询：laws/search 锁法规身份（title 精确匹配才判），laws/articles 取
 * 条文原文（codes 传原文条号与归一数字双形态）。返回：
 * {status:'verified',original,effectiveDate,currency,wjbs,title,basis} |
 * {status:'not_found'|'ambiguous',candidates?,basis,gaps}。
 * 抛错=该条 source_error（调用方逐条兜住，不终止其他条）。 */
export async function defaultCaseworkArticleQuery({ law, article }, { signal } = {}) {
  const query = String(law ?? '').replace(/^《|》$/g, '').trim()
  if (!query) throw Object.assign(new Error('法规名为空'), { code: 'casework_source_failed' })
  const search = await lawLoopback(`/api/juscite-legal/laws/search?q=${encodeURIComponent(query)}&status=all&pageSize=10`, { signal })
  const items = Array.isArray(search?.items) ? search.items : []
  const needle = query.toLowerCase()
  const exact = items.filter((item) => String(item.title ?? '').toLowerCase() === needle)
  const containing = items.filter((item) => {
    const title = String(item.title ?? '').toLowerCase()
    return title.includes(needle) || needle.includes(title.replace(/中华人民共和国/, ''))
  })
  if (exact.length === 0 && containing.length === 0) {
    return { status: 'not_found', basis: '镜像检索无此法规名候选（未检得不等于不存在）', gaps: ['权威渠道未返回该法规名'] }
  }
  const candidates = exact.length > 0 ? exact : containing
  if (candidates.length !== 1) {
    return {
      status: 'ambiguous',
      candidates: candidates.map((item) => ({ wjbs: item.id, title: item.title, status: item.status })),
      basis: '法规名匹配到多个候选；按原验真规则错名只列候选，不自动判定',
      gaps: ['法规身份不唯一，需用户确认版本'],
    }
  }
  const document = candidates[0]
  const codes = articleMatchKeys(article).flatMap((code) => [code, String(cnArticleNumber(article) ?? '')]).filter(Boolean)
  const articles = await lawLoopback(`/api/juscite-legal/laws/articles?wjbs=${encodeURIComponent(document.id)}&codes=${encodeURIComponent(codes.join(','))}`, { signal })
  const rows = Array.isArray(articles?.articles) ? articles.articles : []
  const hit = rows.find((row) => articleMatchKeys(article).some((key) => String(row.contentCode ?? '').trim() === key)
    || String(row.contentCode ?? '').trim() === String(cnArticleNumber(article) ?? ''))
  if (!hit) {
    return {
      status: 'not_found',
      basis: `《${document.title}》真实正文中无此条号原文（显式缺条不就近替代）`,
      gaps: [`条号 ${article} 未在镜像条文行命中（missing=${JSON.stringify(articles?.missing ?? [])}）`],
    }
  }
  const currency = String(document.status ?? 'unknown')
  return {
    status: 'verified',
    wjbs: document.id,
    title: document.title,
    original: String(hit.text ?? ''),
    effectiveDate: document.effectiveDate ?? null,
    currency,
    basis: `镜像链 laws/search+laws/articles（wjbs=${document.id}）`,
    ...(currency !== '' && currency !== '有效' && currency !== 'current'
      ? { supersededWarning: `该法规效力状态为「${currency}」，引用前核对现行替代法规` }
      : {}),
  }
}

// ---------------------------------------------------------------------------
// 工具面
// ---------------------------------------------------------------------------

const RESULT_STATUS = ['verified', 'not_found', 'source_error', 'ambiguous']

/** 挂载 casework_citation_review（模型工具，policy:'on-request'）。
 * options.queryArticle 注入缝：缺省=真实镜像链；探针/合成渠道经此注入。
 * options.channelProbe 注入缝：缺省=lawLoopback('/api/juscite-legal/laws/status')。 */
export function mountCaseworkCitationReview(ctx, catalogService, options = {}) {
  const queryArticle = options.queryArticle ?? defaultCaseworkArticleQuery
  const channelProbe = options.channelProbe ?? (async ({ signal } = {}) => {
    try {
      const status = await lawLoopback('/api/juscite-legal/laws/status', { signal })
      return { configured: status?.available === true, detail: status?.available ? '镜像就绪' : '镜像未安装/不完整' }
    } catch (error) {
      return { configured: false, detail: `渠道探测失败：${error.message}` }
    }
  })

  ctx.tools.register(defineTool({
    name: 'casework_citation_review',
    description:
      'lawd 办案文书引用验真只读面：第一步（confirmList 不为 true）只提取/列出待确认引用清单，'
      + '确认前零查询；第二步（confirmList=true）按用户已配置的真实权威检索渠道逐条查询，'
      + '回 verified/not_found/source_error/ambiguous 四态与依据/原文/施行日/时效/缺口。'
      + '渠道未配置或全部失败只报「未能验证」，不出验真报告；不执行任何写操作。',
    parameters: {
      text: { type: 'string', description: '待提取文本（与 citations 二选一；给 text 时只回提取清单待确认，零查询）。' },
      citations: {
        type: 'array',
        description: '待验真引用（确认后逐条查）。同引用不同主张带不同 claim 即逐个判断。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            law: { type: 'string', description: '法规名（含或不含《》均可）。' },
            article: { type: 'string', description: '条号（如 第五百七十七条，可带之N/款/项）。' },
            claim: { type: 'string', description: '该引用支撑的主张（可选；参与去重键）。' },
          },
        },
      },
      confirmList: { type: 'boolean', description: 'true=用户已确认清单，开始逐条权威查询；缺省/False=只回待确认清单，零查询。' },
    },
    policy: 'on-request',
    async execute(args, exec) {
      const signal = exec?.signal
      // 1) 确认前：只列清单，零查询（含 text 提取路径与 citations 直给路径）。
      const citationList = normalizeCitationList(args)
      if (citationList.error) throw new Error(citationList.error)
      const pending = dedupeCitations(citationList.list)
      if (args?.confirmList !== true) {
        return {
          ok: true,
          stage: 'awaiting_confirmation',
          queried: false,
          caseworkRootReachable: caseworkRootReachable(catalogService),
          pending,
          note: '确认前零查询。请把清单交用户确认后，以 confirmList=true 重发同一清单（claim 可选）才开始权威查询。',
        }
      }
      if (pending.length === 0) throw new Error('确认清单为空：请提供 law/article 引用列表')
      // 2) 渠道探测：未配置/不可达 = 未能验证，不出验真报告（fail-closed 不降级）。
      const channel = await channelProbe({ signal })
      if (!channel.configured) {
        return {
          ok: true,
          stage: 'unverified',
          queried: false,
          report: null,
          channel,
          reason: `权威检索渠道未配置或不可达（${channel.detail}），本次未能验证；不使用模型知识充当权威原文。`,
        }
      }
      // 3) 确认后逐条查询：单条异常标 source_error 不终止其他条；同引用不同主张逐个判断。
      let sourceFailures = 0
      const items = []
      for (const citation of pending) {
        try {
          const result = await queryArticle(citation, { signal })
          if (result?.status === 'source_error') sourceFailures += 1
          items.push({ ...citation, ...result, status: RESULT_STATUS.includes(result?.status) ? result.status : 'source_error' })
        } catch (error) {
          sourceFailures += 1
          items.push({
            ...citation,
            status: 'source_error',
            basis: `该条查询异常，已跳过不终止其他条：${error instanceof Error ? error.message : String(error)}`,
            gaps: ['单条检索异常，未能验证'],
          })
        }
      }
      // 全部条都是渠道级失败 = 渠道不可用，不出验真报告（原「检索连接器整体不可用」分支）。
      if (sourceFailures === items.length) {
        return {
          ok: true,
          stage: 'unverified',
          queried: true,
          report: null,
          reason: '权威检索渠道所有条目查询均失败（法律数据库检索服务暂不可用），本次未能验证，不出验真报告。',
          channel,
        }
      }
      const count = (status) => items.filter((item) => item.status === status).length
      return {
        ok: true,
        stage: 'report',
        queried: true,
        channel,
        items,
        summary: {
          total: items.length,
          verified: count('verified'),
          notFound: count('not_found'),
          ambiguous: count('ambiguous'),
          sourceError: count('source_error'),
          superseded: items.filter((item) => item.supersededWarning).map((item) => `${item.law}${item.article}`),
        },
        note: '修正文本逐字取权威原文 original 字段，不做模型改写；ambiguous 项只列候选，待用户确认身份。',
      }
    },
    output: {
      render: (value) => value.stage === 'awaiting_confirmation'
        ? `待确认引用 ${value.pending.length} 条（确认前零查询）`
        : value.stage === 'unverified'
          ? `未能验证：${value.reason}`
          : `验真 ${value.summary.total} 条：准确 ${value.summary.verified} / 未找到 ${value.summary.notFound} / 待确认 ${value.summary.ambiguous} / 渠道异常 ${value.summary.sourceError}`,
    },
  }))
}

function caseworkRootReachable(catalogService) {
  try {
    const root = catalogService?.caseworkRoot
    return typeof root === 'string' && root !== ''
  } catch {
    return false
  }
}

function normalizeCitationList(args) {
  if (typeof args?.text === 'string' && args.text.trim() !== '' && !Array.isArray(args?.citations)) {
    return { list: extractCaseworkCitations(args.text) }
  }
  if (!Array.isArray(args?.citations)) {
    return { error: '请提供 text（提取待确认清单）或 citations（law/article 引用列表）' }
  }
  const list = []
  for (const item of args.citations) {
    const law = String(item?.law ?? '').replace(/^《|》$/g, '').trim()
    const article = String(item?.article ?? '').trim()
    if (law === '' || article === '') throw new Error('citations 每项需要非空 law 与 article')
    list.push({ law, article, ...(typeof item?.claim === 'string' && item.claim.trim() !== '' ? { claim: item.claim.trim() } : {}) })
  }
  return { list }
}

/** 去重键 law+article+claim（同引用不同主张逐个判断）；无 claim 只按引用对去重。 */
function dedupeCitations(list) {
  const seen = new Set()
  const out = []
  for (const citation of list) {
    const key = `${citation.law}\u0000${citation.article}\u0000${citation.claim ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(citation)
  }
  return out
}
