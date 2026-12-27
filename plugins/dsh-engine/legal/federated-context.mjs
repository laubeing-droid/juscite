/**
 * Juscite legal — 联邦法律上下文三分区只读组合件（P05-W06 / A1187）。
 *
 * 合同（A1187 记录卡逐字）：仅严格 true 的 confirm_no_case_data 才可请求（字符串
 * 'true' 拒绝）；空 query/无可用输入按校验失败；limit 每分区至多 5；逐栏输出
 * official/user_private/agent_interpretation 与各自 status/results/receipt。
 * official 栏由调用方注入 requestLawSearch（GET /v1/juscite.law.library/search，
 * q/scope=articles/limit）——只用响应 articles 数组、不用同响应 items 去填空；
 * 网络/镜像不可达=unavailable，不等同 empty。user_private 默认 disabled（明确
 * 请求则 unavailable 并说明私库未取）。解释栏默认 disabled；启用时只接用户选定、
 * 有原解释来源定位的本机解释结果，逐条标 agent_derived、legal_authority=false，
 * 缺合法来源拒收而非补写。分栏前后不做交叉替换；不把确认值记成自动 DLP；
 * 不把 query 写研究记录或送云（本件零存储零出站，唯一网络面=注入的
 * requestLawSearch）。来源登记见 PROVENANCE.md 本包节。
 */

/** 分区状态闭集：ok/empty/unavailable/disabled（不引入其他语义）。 */
export const LEGAL_CONTEXT_PARTITIONS = ['official', 'user_private', 'agent_interpretation']

const contextError = (code, message) => Object.assign(new Error(message), { code })

const nonEmpty = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 三分区组装。
 * @param input {query, limit?, confirm_no_case_data, include_private?,
 *   include_agent_interpretation?, selectedInterpretations?}
 *   selectedInterpretations=[{sourceRef, text?, title?}]：sourceRef=原解释来源
 *   定位（本机解释结果的来源路径/定位串）；无定位或缺正文按合同拒收。
 * @param requestLawSearch async ({q, scope, limit}) => 响应（含 articles 数组；
 *   不可达时 throw）。未注入函数时 official 栏 unavailable（不造请求）。
 * @returns {limit, confirm_no_case_data:true, requests, partitions} 或
 *   { error:'confirmation_required' | 'validation_error', requests:0 }。
 */
async function buildOfficialPartition(query, limit, requestLawSearch) {
  if (typeof requestLawSearch !== 'function') {
    return { requests: 0, partition: { status: 'unavailable', results: [], receipt: { reason: 'law_search_port_unavailable', note: '宿主法源请求能力未注入：official 栏不造结果' } } }
  }
  try {
    const response = await requestLawSearch({ q: query, scope: 'articles', limit })
    if (!Array.isArray(response?.articles)) throw contextError('law_search_invalid_response', '镜像回执缺少 articles 数组')
    const results = response.articles.slice(0, limit).map((a) => ({ wjbs: String(a?.wjbs ?? ''), contentCode: String(a?.contentCode ?? ''), snippet: String(a?.snippet ?? '') }))
    const wjbs = [...new Set(results.map((r) => r.wjbs).filter(Boolean))]
    return {
      requests: 1,
      partition: {
        status: results.length > 0 ? 'ok' : 'empty', results,
        receipt: { entry: 'GET /v1/juscite.law.library/search', scope: 'articles', limit, resultCount: results.length, wjbs, ...(response?.articlesCollected !== undefined ? { articlesCollected: response.articlesCollected } : {}), ...(response?.articlesCapped !== undefined ? { articlesCapped: response.articlesCapped } : {}), note: '现镜像检索入口原样回执；无 LegalSidecar release_id/query_plan，不造。' },
      },
    }
  } catch (error) {
    return { requests: 1, partition: { status: 'unavailable', results: [], receipt: { reason: 'law_search_unreachable', message: String(error?.message ?? error), note: '镜像/网络不可达=unavailable，不等同 empty' } } }
  }
}

function buildAgentPartition(value, limit) {
  if (value.include_agent_interpretation !== true) return { status: 'disabled', results: [], receipt: { reason: 'not_requested', note: '解释栏未启用：不读、不传' } }
  const selections = Array.isArray(value.selectedInterpretations) ? value.selectedInterpretations : []
  if (selections.length === 0) return { status: 'unavailable', results: [], receipt: { reason: 'no_selected_interpretation_source', note: '解释栏已启用但未提供选定来源：不读、不传、不补写' } }
  const rejected = [], results = []
  let qualifiedWithoutResult = false
  for (let index = 0; index < selections.length; index++) {
    const entry = selections[index]
    if (!entry || typeof entry !== 'object') { rejected.push({ index, reason: 'not_an_object' }); continue }
    if (!nonEmpty(entry.sourceRef)) { rejected.push({ index, reason: 'missing_source_ref' }); continue }
    if (!nonEmpty(entry.text)) { qualifiedWithoutResult = true; continue }
    results.push({ sourceRef: String(entry.sourceRef).trim(), ...(nonEmpty(entry.title) ? { title: String(entry.title).trim() } : {}), text: String(entry.text), agent_derived: true, legal_authority: false })
  }
  const sliced = results.slice(0, limit)
  return {
    status: results.length > 0 ? 'ok' : qualifiedWithoutResult ? 'empty' : 'unavailable', results: sliced,
    receipt: { selectedCount: selections.length, resultCount: sliced.length, ...(rejected.length ? { rejected } : {}), note: '仅记录选用来源路径与计数；不冒称 Vault 核验；逐条 agent_derived、不具法律效力。' },
  }
}

export async function assembleLegalContext(input, requestLawSearch) {
  const value = input && typeof input === 'object' ? input : {}
  if (value.confirm_no_case_data !== true) return { error: 'confirmation_required', requests: 0, note: '须显式 confirm_no_case_data=true（布尔严格）才可请求；本组合件未发起任何请求' }
  const query = typeof value.query === 'string' ? value.query.trim() : ''
  if (!query) return { error: 'validation_error', requests: 0, reason: 'query_required', note: '空 query：无可用输入，校验失败，未发起任何请求' }
  const limit = Math.min(Math.max(Math.floor(Number(value.limit) || 5), 1), 5)
  const { requests, partition: official } = await buildOfficialPartition(query, limit, requestLawSearch)
  const userPrivate = value.include_private === true
    ? { status: 'unavailable', results: [], receipt: { reason: 'private_library_not_adopted', note: '专用私库未取（A1186 不要求构建）：本机无私库发行链，明确请求亦不可用' } }
    : { status: 'disabled', results: [], receipt: { reason: 'not_requested', note: '未请求 user_private：本栏未读、未传' } }
  return { limit, confirm_no_case_data: true, requests, partitions: { official, user_private: userPrivate, agent_interpretation: buildAgentPartition(value, limit) } }
}

export { contextError as legalContextError }
