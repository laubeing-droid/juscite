/**
 * 对手/法官公开文书研究（P05-W04 / A0356+A0403）。
 *
 * 来源登记（主审集中令 2026-12-10：集中 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * doc-heuristics juscite-doc-heuristics-261205-v0.3.24 source/out/main/index.js bundle 内
 * runOpponentCaseResearch / runOpposingCompanyResearch / resolveOpposingCompanyIdentity /
 * runJudgeCaseResearch 及其同源解析叶子（律所/法院/案由匹配、当事人段代理人解析、
 * 元典/法宝列表与详情解析、身份双字段/企业码前置、数据源分层/预算/部分失败与覆盖
 * 报告）——去打包包装转写，控制流与预算逐行同源。
 *
 * 改了什么（按施工单适配步骤）：
 * - 所有源调用改注入 callTool(binding, toolName, args, signal)（接现 MCP 真实工具，
 *   结果引用真实 callId），不按名字猜工具成功；不连旧 vendor 云。callTool 约定：
 *   成功返回 { data, isError, rawText, callId }；授权失效抛 code='MCP_UNAUTHORIZED'。
 * - runJudgeCaseResearch 的元典 reasoning 不再取列表文首（signatureText/llm_content）：
 *   改取详情 court_reasoning 字段（excerpt_kind='court_reasoning'）；取不到保
 *   excerpt_kind='header'（文首片段落 headerExcerpt 字段）且不做裁判理由归纳。
 * - 报告标公开样本范围：coverage 携带 sources/slices/rejectedReasons/omittedCount，
 *   不从相似分自动给诉讼胜率或预测；缺连接器/授权/配额/详读不足各具名。
 * - 绑定来源由 index.js 从现 MCP 真实目录解析后注入（bindings 参数），本模块不再
 *   读连接器管理器。
 */

import { normalizeCaseNumber } from './case-source-guard.js'

// ── 常量（doc-heuristics同源） ─────────────────────────────────────────────
const JUDGE_ADJUDICATING_ROLES = ['审判长', '审判员', '独任审判员', '代理审判员']
const JUDGE_ROLE_UNSPECIFIED = '审判人员'
const YUANDIAN_CASE_SLUG = 'yuandian-case'
const PKULAW_CASE_KEYWORD_SLUG = 'pkulaw-case-keyword'
const YUANDIAN_LIST_TOOL = 'yuandian_search_judicial_cases'
const YUANDIAN_DETAIL_TOOL = 'yuandian_get_case_detail'
const PKULAW_LIST_TOOL = 'search_cases_by_keyword'
const COMPANY_SLUG = 'yuandian-company'
const COMPANY_TOOLS = {
  search: 'yuandian_search_companies',
  profile: 'yuandian_get_company_basic_profile',
  stats: 'yuandian_get_company_litigation_statistics',
  documents: 'yuandian_list_company_litigation_document_summaries',
  enforcement: 'yuandian_list_company_judicial_enforcement_records',
  defaulters: 'yuandian_list_company_judgment_defaulter_records',
  caseDetail: 'yuandian_get_case_detail',
}
const MAX_LOOKBACK_YEARS = 6
const YUANDIAN_TOP_K = 50
const PKULAW_PAGE_SIZE = 50
const MAX_LIST_CALLS = 16
const MAX_DETAIL_CALLS = 40
const MAX_SIDE_DETAIL_CALLS = 20
const MAX_FIRM_CALLS = 6
const MAX_FIRM_DETAIL_CALLS = 12
const MAX_BASELINE_CALLS = 6
const MAX_CAUSE_TOKENS = 2
const REASONING_BUDGET_CHARS = 700
const LAYER_LIMITS = { sameCause: 15, counselOverall: 40, firmBaseline: 12 }
const LAYER_LIMITS_JUDGE = { sameCause: 20, judgeOverall: 40, courtBaseline: 15 }
const TEXT_BUDGET = {
  sameCauseOwn: 700,
  sameCauseReasoning: 500,
  sameCauseDispute: 250,
  overallOwn: 500,
  overallDispute: 200,
  unknownSide: 300,
  firmReasoning: 350,
  outcome: 250,
}
const DOCUMENT_PAGES = 2
const DETAIL_LIMIT = 12
const TEXT_LIMIT = 900
/** 元典并发上限重试退避（doc-heuristics callResearchTool 同源：仅 yuandian_* 工具、仅并发上限文案）。 */
const YUANDIAN_CONCURRENCY_BACKOFFS = [4000, 12000, 30000]

// ── 具名错误（doc-heuristics同源语义；P05-W04 无连接器/授权/配额各具名） ────
export class JudgeResearchNoSourceError extends Error {
  constructor() {
    super('未连接可用于法官检索的案例数据源，请先在「设置 - 连接器」连接元典·案例文书或北大法宝·案例关键词检索')
    this.name = 'JudgeResearchNoSourceError'
  }
}
export class OpponentResearchNoSourceError extends Error {
  constructor() {
    super('未连接可用于对手分析的案例数据源，请先在「设置 - 连接器」连接元典·案例文书或北大法宝·案例关键词检索')
    this.name = 'OpponentResearchNoSourceError'
  }
}
export class OpponentResearchMissingFirmError extends Error {
  constructor() {
    super('请填写律师姓名和律所关键词，如「锦天城」')
    this.name = 'OpponentResearchMissingFirmError'
  }
}
export class OpposingCompanyResearchNoSourceError extends Error {
  constructor() {
    super('对方企业分析需要元典·企业信息数据源，请先在「设置 - 连接器」连接并授权')
    this.name = 'OpposingCompanyResearchNoSourceError'
  }
}
export class OpposingCompanyIdentityMismatchError extends Error {
  constructor(message) {
    super(message)
    this.name = 'OpposingCompanyIdentityMismatchError'
  }
}

const isUnauthorizedError = (err) => err?.code === 'MCP_UNAUTHORIZED' || err?.name === 'McpUnauthorizedError'

// ── 通用纯函数（doc-heuristics同源） ───────────────────────────────────────
function assertNotAborted(signal) {
  if (signal?.aborted) throw new Error('已取消')
}
function normalizeName(value) {
  return value.replace(/[\s　]/g, '')
}
function comparableDate(raw) {
  if (!raw) return ''
  const cn = raw.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/)
  if (cn) return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`
  const sep = raw.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/)
  if (sep) return `${sep[1]}-${sep[2].padStart(2, '0')}-${sep[3].padStart(2, '0')}`
  return raw
}
function joinCause(value) {
  if (Array.isArray(value)) {
    const items = value.filter((item) => typeof item === 'string' && item.trim().length > 0)
    return items.length ? items.join('、') : undefined
  }
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
function firstString(value) {
  if (Array.isArray(value)) {
    const found = value.find((item) => typeof item === 'string' && item.trim().length > 0)
    return found?.trim()
  }
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
function clip(value, max) {
  if (!value) return undefined
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed) return undefined
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`
}
function buildYearWindows(years) {
  const current = new Date().getFullYear()
  const windows = []
  for (let i = 0; i < years; i++) {
    const year = current - i
    windows.push({ label: String(year), start: `${year}-01-01`, end: `${year}-12-31` })
  }
  return windows
}
function extractUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const markdown = value.match(/\((https?:\/\/[^)\s]+)\)/)
  if (markdown?.[1]) return markdown[1]
  const bare = value.match(/https?:\/\/\S+/)
  return bare?.[0]
}
function isAdjudicatingRole(role) {
  if (!role) return false
  const normalized = role.trim()
  return JUDGE_ADJUDICATING_ROLES.some((item) => normalized === item)
}
function classifyJudgeDocumentPool(wenshuType) {
  const value = (wenshuType ?? '').trim()
  if (!value) return 'other'
  if (value.includes('判决')) return 'judgment'
  if (value.includes('裁定')) return 'ruling'
  return 'other'
}
function classifyOpponentDocumentPool(wenshuType) {
  const value = (wenshuType ?? '').trim()
  if (!value) return 'other'
  if (value.includes('判决')) return 'judgment'
  if (value.includes('裁定')) return 'ruling'
  return 'other'
}

// ── 律所/法院/案由匹配（doc-heuristics同源） ───────────────────────────────
const provincePrefix = /^(北京|上海|天津|重庆|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|四川|贵州|云南|陕西|甘肃|青海|台湾|内蒙古|广西|西藏|宁夏|新疆|香港|澳门)(?:壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省|市)?/u
function pieces(value) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(provincePrefix, '$1 ')
    .replace(/([\p{Script=Han}]{2,}?)[省市区县](?=[\p{Script=Han}\s(]|$)/gu, '$1 ')
    .split(/[\s()【】〔〕［］·-]+/u)
    .filter(Boolean)
}
function branchLocation(value) {
  const name = value.normalize('NFKC')
  return name.match(/\(([^()]+)\)(?:律师事务所|律所|分所)?$/u)?.[1] ?? name.match(/(?:律师事务所|律所)\s*([\p{Script=Han}]+?)分所$/u)?.[1]
}
function lawFirmKeywords(value) {
  const parts = pieces(value.trim().replace(/律师事务所|律师所|律所|分所|分办公室/g, ' '))
  const outsideBranch = value.normalize('NFKC').replace(/\([^)]*\)/g, ' ')
  const stem = outsideBranch
    .trim()
    .replace(/(?:律师事务所|律师所|律所).*$/u, '')
    .replace(provincePrefix, '')
    .replace(/^[\p{Script=Han}]{2,7}市/u, '')
  const keywords = pieces(stem).sort((a, b) => b.length - a.length)
  const keyword = parts.length ? (keywords[0] ?? parts[0]) : ''
  return { keyword, parts, province: value.trim().match(provincePrefix)?.[1], branch: branchLocation(value.trim()) }
}
function institutionMatches(parts, institution) {
  if (!institution || !parts.length) return false
  const name = institution.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  return parts.every((part) => name.includes(part))
}
function matchesFirm(target, candidate) {
  if (!candidate) return false
  const parts = target.province && target.parts.length > 1 && !provincePrefix.test(candidate) ? target.parts.slice(1) : target.parts
  if (!institutionMatches(parts, candidate)) return false
  const branch = branchLocation(candidate.trim())
  return !target.branch || !branch || institutionMatches(pieces(target.branch), branch)
}
function courtKeywords(value) {
  const normalized = value.trim().normalize('NFKC').replace(/中院/g, '中级人民法院').replace(/高院/g, '高级人民法院')
  const parts = pieces(normalized.replace(/人民法院|法院/g, ' ').replace(/(中级|高级)/g, ' $1 '))
  const location = parts.filter((part) => !['中级', '高级', '基层'].includes(part)).at(-1)
  const query = value.trim().endsWith('人民法院') && !/\s/.test(normalized) ? normalized : (location ?? normalized)
  return { query, parts }
}
function matchesCourt(target, candidate) {
  if (!candidate) return false
  const compact = pieces(candidate.replace(/人民法院|法院/g, ' ')).join('')
  if (institutionMatches(target.parts, candidate) || institutionMatches(target.parts, compact)) return true
  const [province, ...local] = target.parts
  return !!province && provincePrefix.test(province) && local.length >= 2 && !provincePrefix.test(candidate) && institutionMatches(local, candidate)
}
const CAUSE_SEPARATORS = /[/／、,，;；|｜>＞\s]+/
const CAUSE_SUFFIX = /(纠纷|案件|案)$/
const MIN_STEM_CHARS = 2
function normalizeCause(value) {
  return value.replace(/[\s　（）()【】[\]、,，]/g, '')
}
function splitCauseTokens(raw) {
  if (!raw) return []
  const out = []
  for (const piece of raw.split(CAUSE_SEPARATORS)) {
    const token = piece.trim()
    if (token.length < MIN_STEM_CHARS) continue
    if (!out.includes(token)) out.push(token)
  }
  return out
}
function primaryCauseToken(raw) {
  const tokens = splitCauseTokens(raw)
  if (tokens.length === 0) return undefined
  return [...tokens].sort((a, b) => b.length - a.length)[0]
}
function tokenMatches(target, candidate) {
  const a = normalizeCause(target)
  const b = normalizeCause(candidate)
  if (!a || !b) return false
  if (a.includes(b) || b.includes(a)) return true
  const stemA = a.replace(CAUSE_SUFFIX, '')
  const stemB = b.replace(CAUSE_SUFFIX, '')
  if (stemA.length < MIN_STEM_CHARS || stemB.length < MIN_STEM_CHARS) return false
  return stemA.includes(stemB) || stemB.includes(stemA)
}
function causeMatches(target, candidate) {
  if (!target || !candidate) return false
  const tokens = splitCauseTokens(target)
  if (tokens.length === 0) return false
  return tokens.some((token) => tokenMatches(token, candidate))
}

// ── 数据源行解析（doc-heuristics同源） ─────────────────────────────────────
function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}
function rows(value) {
  return Array.isArray(value) ? value.filter((v) => v !== null && typeof v === 'object' && !Array.isArray(v)) : []
}
function yuandianRow(row) {
  return {
    ...row,
    case_number: row.case_number ?? row.ah,
    court_name: row.court_name ?? row.jbdw,
    document_type: row.document_type ?? row.wszl,
    decision_date: row.decision_date ?? row.cprq,
    cause_of_action: row.cause_of_action ?? row.ay,
    parties: row.parties ?? row.dsr,
    court_reasoning: row.court_reasoning ?? row.fxgc,
    judgment_result: row.judgment_result ?? row.pjjg,
    applied_laws: row.applied_laws ?? row.yyft,
    accusation_summary: row.accusation_summary ?? row.ajjbqk_zk,
    defense_summary: row.defense_summary ?? row.ajjbqk_bh,
  }
}
function yuandianResult(root) {
  return object(root.result ?? object(root.data).data ?? root.data ?? root)
}
function yuandianItems(root) {
  return yuandianResult(root).lst ?? object(root.normalized).items
}
function parseYuandianList(data) {
  const root = object(data)
  const result = yuandianResult(root)
  const items = rows(yuandianItems(root)).map(yuandianRow)
  const total = typeof result.total === 'number' ? result.total : undefined
  return { items, total }
}
function parseYuandianDetail(data) {
  const root = object(data)
  const list = rows(object(root.normalized).items ?? object(root.data).data ?? root.data)
  return list[0] ? yuandianRow(list[0]) : null
}
function pkulawRow(row) {
  return {
    ...row,
    case_number: row.case_number ?? row.CaseFlag,
    title: row.title ?? row.Title,
    last_instance_date: row.last_instance_date ?? row.LastInstanceDate,
    court: row.court ?? row.Court,
    category: row.category ?? row.Category,
    document_attr: row.document_attr ?? row.DocumentAttr,
    judge: row.judge ?? row.JudgeDic ?? row.Judge,
    agent: row.agent ?? row.AgentDic,
    trial_after: row.trial_after ?? row.TrialAfter,
    plaintiff_claims: row.plaintiff_claims ?? row.PlaintiffClaims,
    defense_viewpoint: row.defense_viewpoint ?? row.DefenseViewpoint,
    controversial_focus: row.controversial_focus ?? row.ControversialFocus,
    identified: row.identified ?? row.Identified,
    judgment_result: row.judgment_result ?? row.RefereeResult,
    referee_basis: row.referee_basis ?? row.RefereeBasis,
    url: object(row.citation).url ?? row.Url,
  }
}
function pkulawItems(root) {
  return root.items ?? root.Data ?? root.data ?? object(root.normalized).items
}
function parsePkulawPage(data) {
  const root = object(data)
  const items = rows(pkulawItems(root)).map(pkulawRow)
  const reported = root.total_count ?? root.Total
  const total = typeof reported === 'number' ? reported : items.length
  const pageSize = Array.isArray(root.Data) ? 20 : PKULAW_PAGE_SIZE
  const truncated =
    typeof root.has_more === 'boolean' ? root.has_more || total > items.length : total > items.length || (reported == null && items.length >= pageSize)
  return { items, total, truncated }
}
async function fetchYuandianOverview(search) {
  const first = parseYuandianList(await search(1))
  if (first.items.length === 50 && first.total !== undefined && first.total > 50 && first.total <= 100) {
    const second = parseYuandianList(await search(2))
    return { items: [...first.items, ...second.items], total: first.total }
  }
  return first
}
function parseYuandianLawyers(row) {
  if (!Array.isArray(row.lawyer)) return []
  return row.lawyer
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({ name: String(item.name ?? '').trim(), lawFirm: firstString(item.law_firm ?? item.lawFirm) }))
    .filter((item) => item.name)
}
function parseYuandianJudges(row) {
  if (!Array.isArray(row.judge)) return []
  return row.judge
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({ role: String(item.role ?? ''), name: String(item.name ?? '') }))
    .filter((item) => item.name)
}
function parseAgentDic(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) continue
    const [namePart, firmPart] = item.split('#')
    const firm = firmPart?.trim() || undefined
    for (const name of (namePart ?? '').split(/[、,，]/)) {
      const trimmed = name.trim()
      if (trimmed) out.push({ name: trimmed, lawFirm: firm })
    }
  }
  return out
}

// ── 候选归一（doc-heuristics同源：judge 版带 signatureText，opponent 版带 snippet/agents） ──
function yuandianItemToCandidateJudge(item, source, connectorId) {
  const rawAh = typeof item.case_number === 'string' ? item.case_number.trim() : ''
  if (!rawAh) return null
  const normalized = normalizeCaseNumber(rawAh)
  if (!normalized) return null
  const llmContent = typeof item.llm_content === 'string' ? item.llm_content : undefined
  return {
    caseNumber: normalized,
    caseNumberRaw: rawAh,
    yuandianId: typeof item.case_id === 'string' ? item.case_id : undefined,
    source,
    connectorId,
    slug: YUANDIAN_CASE_SLUG,
    title: typeof item.title === 'string' ? item.title : undefined,
    judgmentDate: typeof item.decision_date === 'string' ? item.decision_date : undefined,
    court: typeof item.court_name === 'string' ? item.court_name : undefined,
    cause: joinCause(item.cause_of_action),
    documentType: firstString(item.document_type),
    url: extractUrl(item.url),
    // 署名段只用于「明显是书记员」的排除；正式归属核验在详情里做
    signatureText: llmContent,
  }
}
function pkulawRowToCandidateJudge(row, source, connectorId) {
  const rawAh = typeof row.case_number === 'string' ? row.case_number.trim() : ''
  if (!rawAh) return null
  const normalized = normalizeCaseNumber(rawAh)
  if (!normalized) return null
  const judgeDic = Array.isArray(row.judge) ? row.judge.filter((item) => typeof item === 'string' && item.trim().length > 0) : typeof row.judge === 'string' && row.judge.trim() ? [row.judge.trim()] : []
  return {
    caseNumber: normalized,
    caseNumberRaw: rawAh,
    source,
    connectorId,
    slug: PKULAW_CASE_KEYWORD_SLUG,
    title: typeof row.title === 'string' ? row.title : undefined,
    judgmentDate: typeof row.last_instance_date === 'string' ? row.last_instance_date : undefined,
    court: typeof row.court === 'string' ? row.court : undefined,
    // Category 是从粗到细的分类链，最后一级最接近案由
    cause: Array.isArray(row.category) && row.category.length ? String(row.category[row.category.length - 1]) : undefined,
    documentType: firstString(row.document_attr),
    // 北大法宝在列表里就给了审判人员，无需再调详情
    judges: judgeDic.map((name) => ({ role: JUDGE_ROLE_UNSPECIFIED, name })),
    reasoning: typeof row.identified === 'string' ? row.identified : undefined,
    outcome: typeof row.judgment_result === 'string' ? row.judgment_result : undefined,
    statutes: typeof row.referee_basis === 'string' && row.referee_basis.trim() ? [row.referee_basis.trim()] : undefined,
    url: extractUrl(row.url),
  }
}
function yuandianItemToCandidateOpponent(item, source, connectorId) {
  const rawAh = typeof item.case_number === 'string' ? item.case_number.trim() : ''
  if (!rawAh) return null
  const normalized = normalizeCaseNumber(rawAh)
  if (!normalized) return null
  return {
    caseNumber: normalized,
    caseNumberRaw: rawAh,
    yuandianId: typeof item.case_id === 'string' ? item.case_id : undefined,
    source,
    connectorId,
    slug: YUANDIAN_CASE_SLUG,
    title: typeof item.title === 'string' ? item.title : undefined,
    judgmentDate: typeof item.decision_date === 'string' ? item.decision_date : undefined,
    court: typeof item.court_name === 'string' ? item.court_name : undefined,
    cause: joinCause(item.cause_of_action),
    documentType: firstString(item.document_type),
    url: extractUrl(item.url),
    // 文首片段只用于「明显是当事人」的排除；正式归属核验在详情里做
    snippet: typeof item.llm_content === 'string' ? item.llm_content : undefined,
  }
}
function pkulawRowToCandidateOpponent(row, source, connectorId) {
  const rawAh = typeof row.case_number === 'string' ? row.case_number.trim() : ''
  if (!rawAh) return null
  const normalized = normalizeCaseNumber(rawAh)
  if (!normalized) return null
  const judgeDic = Array.isArray(row.judge) ? row.judge.filter((item) => typeof item === 'string' && item.trim().length > 0) : []
  return {
    caseNumber: normalized,
    caseNumberRaw: rawAh,
    source,
    connectorId,
    slug: PKULAW_CASE_KEYWORD_SLUG,
    title: typeof row.title === 'string' ? row.title : undefined,
    judgmentDate: typeof row.last_instance_date === 'string' ? row.last_instance_date : undefined,
    court: typeof row.court === 'string' ? row.court : undefined,
    cause: Array.isArray(row.category) && row.category.length ? String(row.category[row.category.length - 1]) : undefined,
    documentType: firstString(row.document_attr),
    // 法宝在列表里就给了结构化代理人，无需再调详情
    agents: parseAgentDic(row.agent),
    judges: judgeDic.map((name) => ({ role: JUDGE_ROLE_UNSPECIFIED, name })),
    trialNarrative: typeof row.trial_after === 'string' ? row.trial_after : undefined,
    claimText: typeof row.plaintiff_claims === 'string' ? row.plaintiff_claims : undefined,
    defenseText: typeof row.defense_viewpoint === 'string' ? row.defense_viewpoint : undefined,
    disputeText: typeof row.controversial_focus === 'string' ? row.controversial_focus : undefined,
    reasoningText: typeof row.identified === 'string' ? row.identified : undefined,
    outcome: typeof row.judgment_result === 'string' ? row.judgment_result : undefined,
    statutes: typeof row.referee_basis === 'string' && row.referee_basis.trim() ? [row.referee_basis.trim()] : undefined,
    url: extractUrl(row.url),
  }
}
function mergeYuandianDetail(candidate, row) {
  return {
    ...candidate,
    cause: joinCause(row.cause_of_action) ?? candidate.cause,
    documentType: firstString(row.document_type) ?? candidate.documentType,
    judgmentDate: typeof row.decision_date === 'string' ? row.decision_date : candidate.judgmentDate,
    court: typeof row.court_name === 'string' ? row.court_name : candidate.court,
    partySection: typeof row.parties === 'string' ? row.parties : candidate.partySection,
    claimText: typeof row.accusation_summary === 'string' ? row.accusation_summary : candidate.claimText,
    defenseText: typeof row.defense_summary === 'string' ? row.defense_summary : candidate.defenseText,
    reasoningText: typeof row.court_reasoning === 'string' ? row.court_reasoning : candidate.reasoningText,
    trialNarrative: typeof row.litigation_record === 'string' ? row.litigation_record : candidate.trialNarrative,
    disputeText: typeof row.focus === 'string' ? row.focus : candidate.disputeText,
    outcome: typeof row.judgment_result === 'string' ? row.judgment_result : candidate.outcome,
    statutes: Array.isArray(row.applied_laws) ? row.applied_laws.filter((item) => typeof item === 'string') : candidate.statutes,
    url: extractUrl(row.url) ?? candidate.url,
    judges: parseYuandianJudges(row).length ? parseYuandianJudges(row) : candidate.judges,
    // ⚠️ 归属核验的输入**只能是结构化字段** `lawyer[]`。当事人段解析出来的代理人另存
    // `parsedAgents`，只用于界面回显与"常见搭档"，绝不参与放行。
    agents: parseYuandianLawyers(row).length ? parseYuandianLawyers(row) : candidate.agents,
    parsedAgents: extractAgentsFromPartySection(typeof row.parties === 'string' ? row.parties : undefined),
  }
}

// ── 当事人段/庭审记录侧别解析（doc-heuristics同源） ───────────────────────
const PARTY_ROLE_WORDS = [
  '原告', '被告', '第三人', '上诉人', '被上诉人', '原审原告', '原审被告', '原审第三人',
  '申请人', '被申请人', '再审申请人', '被申请人（原审被告）', '申请执行人', '被执行人',
  '公诉机关', '自诉人', '被告人', '附带民事诉讼原告人', '附带民事诉讼被告人',
  '反诉原告', '反诉被告', '起诉人', '异议人', '被异议人',
]
const NARRATIVE_MARKERS = /(辩称|诉称|认为|主张|答辩|向本院|提出|申请|请求|未到庭|经本院|经传唤|陈述)/
const ROLE_LINE = new RegExp(`^\\s*(${PARTY_ROLE_WORDS.join('|')})(（[^）]*）|\\([^)]*\\))?\\s*[：:]`)
const ROLE_LINE_NO_COLON = new RegExp(`^\\s*(${PARTY_ROLE_WORDS.join('|')})(（[^）]*）|\\([^)]*\\))?\\s*(?=[^\\s：:，,。])`)
const NO_COLON_MAX_LINE = 120
const ROLE_TO_AGENT_MAX_GAP = 30
const NAME_SEGMENT_MAX = 60
const AGENT_LINE = /^\s*(?:共同)?(?:委托诉讼代理人|委托代理人|诉讼代理人|指定代理人|法定代理人|辩护人|代理人)\s*(?:[一二三四五六七八九十\d]+)?\s*[：:]?/
function extractAgentNames(line) {
  const body = line.replace(AGENT_LINE, '')
  if (!body.trim()) return []
  const nameSegment = body.split(/[，,。；;（(]/)[0] ?? ''
  return nameSegment
    .split(/[、和及]/)
    .map((item) => item.replace(/[\s　]/g, '').trim())
    .filter(Boolean)
}
function matchRoleLine(line) {
  const strict = ROLE_LINE.exec(line)
  if (strict) return strict
  if (line.length > NO_COLON_MAX_LINE) return null
  if (NARRATIVE_MARKERS.test(line)) return null
  return ROLE_LINE_NO_COLON.exec(line)
}
function isAgentLine(line) {
  if (!AGENT_LINE.test(line)) return false
  if (/[：:]/.test(line.slice(0, 12))) return true
  return !NARRATIVE_MARKERS.test(line) && line.length <= NO_COLON_MAX_LINE
}
const COUNSEL_SIDE_ROLE_MAP = {
  原告: 'claimant', 反诉原告: 'claimant', 上诉人: 'claimant', 申请人: 'claimant',
  再审申请人: 'claimant', 申请执行人: 'claimant', 起诉人: 'claimant', 公诉机关: 'claimant',
  被告: 'respondent', 反诉被告: 'respondent', 被上诉人: 'respondent', 被申请人: 'respondent',
  被执行人: 'respondent', 被告人: 'respondent', 原审原告: 'unknown', 原审被告: 'unknown', 第三人: 'unknown',
}
function resolveCounselSideGroup(role) {
  if (!role) return 'unknown'
  const normalized = role.replace(/[\s　（(].*$/, '').trim()
  return COUNSEL_SIDE_ROLE_MAP[normalized] ?? 'unknown'
}
function resolveCompositeSideGroup(base, paren) {
  const baseGroup = resolveCounselSideGroup(base)
  if (!paren) return baseGroup
  const inner = paren.replace(/^[（(]|[）)]$/g, '').trim()
  const innerGroup = resolveCounselSideGroup(inner)
  if (baseGroup === 'unknown' || innerGroup === 'unknown') return baseGroup
  return baseGroup === innerGroup ? baseGroup : 'unknown'
}
function resolveCounselSide(partySection, counselName) {
  const target = normalizeName(counselName)
  if (!partySection || !target) return { sideGroup: 'unknown', roles: [] }
  const lines = partySection.split(/\r?\n/)
  let currentRole = null
  let currentGroup = 'unknown'
  let currentRoleLine = ''
  const hits = []
  for (const line of lines) {
    const roleMatch = matchRoleLine(line)
    if (roleMatch) {
      currentRole = roleMatch[1] ?? null
      currentGroup = resolveCompositeSideGroup(roleMatch[1], roleMatch[2])
      currentRoleLine = line.trim()
      continue
    }
    if (!currentRole || !isAgentLine(line)) continue
    const names = extractAgentNames(line)
    if (!names.some((name) => normalizeName(name) === target)) continue
    hits.push({ role: currentRole, group: currentGroup, evidence: `${currentRoleLine}\n${line.trim()}` })
  }
  if (hits.length === 0) return { sideGroup: 'unknown', roles: [] }
  const roles = [...new Set(hits.map((hit) => hit.role))]
  const groups = new Set(hits.map((hit) => hit.group))
  if (groups.size > 1) return { sideGroup: 'unknown', roles }
  const group = hits[0].group
  if (group === 'unknown') return { sideGroup: 'unknown', roles, evidence: hits[0].evidence }
  return { sideGroup: group, sideRole: hits[0].role, evidence: hits[0].evidence, roles }
}
const AGENT_WORD = '(?:共同)?(?:委托诉讼代理人|委托代理人|诉讼代理人|指定代理人|法定代理人|辩护人|代理人)'
const ATTENDANCE_TAIL = /(到庭|出庭|参加了?诉讼|参加庭审|经本院|未到庭|等)[\s\S]*$/
function resolveCounselSideFromTrialNarrative(narrative, counselName) {
  const target = normalizeName(counselName)
  if (!narrative || !target) return { sideGroup: 'unknown', roles: [] }
  const text = narrative.replace(/[\s\t\n　]/g, '')
  const roleRe = new RegExp(`(${PARTY_ROLE_WORDS.join('|')})(（[^）]*）|\\([^)]*\\))?`, 'g')
  const roles = [...text.matchAll(roleRe)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, role: m[1], paren: m[2] }))
  const agents = [...text.matchAll(new RegExp(AGENT_WORD, 'g'))].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))
  const hits = []
  for (const agent of agents) {
    const role = [...roles].filter((item) => item.end <= agent.start).pop()
    if (!role || agent.start - role.end > ROLE_TO_AGENT_MAX_GAP) continue
    if (/[。；]/.test(text.slice(role.end, agent.start))) continue
    let segment = text.slice(agent.end, agent.end + NAME_SEGMENT_MAX)
    const stops = [segment.search(/[，,。；;]/), ...PARTY_ROLE_WORDS.map((word) => segment.indexOf(word))].filter((index) => index >= 0)
    if (stops.length) segment = segment.slice(0, Math.min(...stops))
    const names = segment
      .replace(/以及|及|和|与/g, '、')
      .split(/[、]/)
      .map((item) => normalizeName(item).replace(ATTENDANCE_TAIL, '').replace(/^的/, ''))
      .filter(Boolean)
    if (!names.includes(target)) continue
    hits.push({
      role: role.role,
      group: resolveCompositeSideGroup(role.role, role.paren),
      evidence: text.slice(Math.max(0, role.start - 4), Math.min(text.length, agent.end + segment.length + 8)),
    })
  }
  if (hits.length === 0) return { sideGroup: 'unknown', roles: [] }
  const roleNames = [...new Set(hits.map((hit) => hit.role))]
  const groups = new Set(hits.map((hit) => hit.group))
  if (groups.size > 1) return { sideGroup: 'unknown', roles: roleNames }
  const group = hits[0].group
  if (group === 'unknown') return { sideGroup: 'unknown', roles: roleNames, evidence: hits[0].evidence }
  return { sideGroup: group, sideRole: hits[0].role, evidence: hits[0].evidence, roles: roleNames }
}
function extractAgentsFromPartySection(partySection) {
  if (!partySection) return []
  const out = []
  const seen = new Set()
  for (const line of partySection.split(/\r?\n/)) {
    if (!isAgentLine(line)) continue
    const firm = /([一-龥A-Za-z0-9（）()·]{2,40}?律师事务所(?:[一-龥]{2,10}分所)?)/.exec(line)?.[1]
    for (const name of extractAgentNames(line)) {
      const key = `${name}#${firm ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(firm ? { name, lawFirm: firm } : { name })
    }
  }
  return out
}
function isPartyOnlyMention(snippet, counselName) {
  if (!snippet) return false
  const text = snippet.replace(/[\s　]/g, '')
  const name = normalizeName(counselName)
  if (!name || !text.includes(name)) return false
  const asAgent = new RegExp(`(委托诉讼代理人|委托代理人|诉讼代理人|辩护人|代理人)[：:][^\\n]{0,40}${name}`).test(text)
  if (asAgent) return false
  const asParty = new RegExp(`(${PARTY_ROLE_WORDS.join('|')})[：:]?${name}`).test(text)
  return asParty
}
function isClerkOnlySignature(signatureText, judgeName) {
  if (!signatureText) return false
  const text = normalizeName(signatureText)
  const name = normalizeName(judgeName)
  if (!name) return false
  const asClerk = new RegExp(`(书记员|代书记员)${name}`).test(text)
  if (!asClerk) return false
  const asJudge = new RegExp(`(审判长|审判员|独任审判员|代理审判员|人民陪审员)${name}`).test(text)
  return !asJudge
}

// ── 源调用（注入 callTool；元典并发上限重试同源保留） ────────────
function sleepWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('已取消'))
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('已取消'))
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}
/** 元典并发上限重试（doc-heuristics callResearchTool 同源：4s/12s/30s 退避，仅并发上限文案）。 */
async function callResearchToolVia(params, binding, tool, args) {
  const call = () => params.callTool(binding, tool, args, params.signal)
  let result = await call()
  for (const wait of YUANDIAN_CONCURRENCY_BACKOFFS) {
    if (!tool.startsWith('yuandian_') || !result.isError || !result.rawText?.includes('并发数已达到上限')) break
    await sleepWithSignal(wait, params.signal)
    result = await call()
  }
  if (result.isError && result.rawText?.includes('并发数已达到上限')) {
    throw new Error('元典暂时限制查询频率，部分文书未能取回')
  }
  return result
}

// ═══════════════════════════════════════════════════════════════
// 法官视角分析（runJudgeCaseResearch，doc-heuristics同源控制流 + 改口两处）
// ═══════════════════════════════════════════════════════════════
/**
 * @param params {judgeName, courtName, causeOfAction?, bindings, callTool, signal?, onProgress?}
 *   bindings=[{connectorId, slug, displayName, listTool, detailTool?}]（index.js 从真实
 *   目录解析）；callTool(binding, toolName, args, signal) → {data,isError,rawText,callId}。
 * @returns {version, coverage, sameCause, judgeOverall, courtBaseline}
 *   coverage={coverage, fetched, verified, omitted 对账面}：sources/slices/nameHitCount/
 *   verifiedCount/rejectedCount/judgmentCount/rulingCount/omittedCount/failures/baselineStatus。
 */
export async function runJudgeCaseResearch(params) {
  const judgeName = params.judgeName.trim()
  const courtName = params.courtName.trim()
  if (!judgeName || !courtName) throw new Error('法官视角分析需要先在项目设置里填写法院与承办法官')
  const court = courtKeywords(courtName)
  const bindings = params.bindings
  if (bindings.length === 0) throw new JudgeResearchNoSourceError()
  const slices = []
  const failures = []
  const candidates = new Map()
  const multiSource = new Map()
  const spent = { list: 0, detail: 0, baseline: 0 }
  const limits = { list: MAX_LIST_CALLS, detail: MAX_DETAIL_CALLS, baseline: MAX_BASELINE_CALLS }
  const call = async (binding, tool, args, phase) => {
    if (spent[phase] >= limits[phase]) return null
    assertNotAborted(params.signal)
    spent[phase] += 1
    try {
      const result = await callResearchToolVia(params, binding, tool, args)
      if (result.isError) {
        failures.push({ source: binding.displayName, message: '数据源返回错误' })
        return null
      }
      return result.data ?? null
    } catch (err) {
      const message = isUnauthorizedError(err) ? '授权已失效，需要重新授权' : String(err?.message ?? err).slice(0, 120)
      if (!failures.some((item) => item.source === binding.displayName && item.message === message)) {
        failures.push({ source: binding.displayName, message })
      }
      return null
    }
  }
  const remember = (candidate) => {
    if (!candidate || (candidate.court && !matchesCourt(court, candidate.court))) return
    const existing = candidates.get(candidate.caseNumber)
    const sources = multiSource.get(candidate.caseNumber) ?? new Set()
    sources.add(candidate.source)
    multiSource.set(candidate.caseNumber, sources)
    if (!existing) {
      candidates.set(candidate.caseNumber, candidate)
      return
    }
    candidates.set(candidate.caseNumber, {
      ...candidate,
      ...existing,
      yuandianId: existing.yuandianId ?? candidate.yuandianId,
      judges: existing.judges?.length ? existing.judges : candidate.judges,
      reasoning: existing.reasoning ?? candidate.reasoning,
      outcome: existing.outcome ?? candidate.outcome,
      statutes: existing.statutes ?? candidate.statutes,
      url: existing.url ?? candidate.url,
      signatureText: existing.signatureText ?? candidate.signatureText,
    })
  }
  const windows = buildYearWindows(MAX_LOOKBACK_YEARS)
  for (const binding of bindings) {
    params.onProgress?.({ source: binding.displayName, summary: `检索 ${judgeName} 在${courtName}的公开文书`, status: 'running' })
    if (binding.slug === YUANDIAN_CASE_SLUG) {
      const parsed = await fetchYuandianOverview((page) =>
        call(binding, binding.listTool, { court_name: [court.query], keywords: judgeName, page_number: page, page_size: YUANDIAN_TOP_K }, 'list'),
      )
      for (const item of parsed.items) remember(yuandianItemToCandidateJudge(item, binding.displayName, binding.connectorId))
      slices.push({ source: binding.displayName, window: '全部年份', total: parsed.total ?? parsed.items.length, fetched: parsed.items.length, truncated: (parsed.total ?? 0) > parsed.items.length })
      if ((parsed.total ?? 0) > parsed.items.length) {
        for (const window of windows) {
          const sliced = await call(
            binding,
            binding.listTool,
            { court_name: [court.query], keywords: judgeName, decision_date_start: window.start, decision_date_end: window.end, top_k: YUANDIAN_TOP_K },
            'list',
          )
          if (!sliced) break
          const slicedParsed = parseYuandianList(sliced)
          for (const item of slicedParsed.items) remember(yuandianItemToCandidateJudge(item, binding.displayName, binding.connectorId))
          slices.push({ source: binding.displayName, window: window.label, total: slicedParsed.total ?? slicedParsed.items.length, fetched: slicedParsed.items.length, truncated: (slicedParsed.total ?? 0) > slicedParsed.items.length })
        }
      }
    } else if (binding.slug === PKULAW_CASE_KEYWORD_SLUG) {
      const search = { court: court.query, judge: judgeName, fulltext: judgeName, fulltext_match: 'exact', page_size: PKULAW_PAGE_SIZE }
      const overall = await call(binding, binding.listTool, search, 'list')
      const page = parsePkulawPage(overall)
      const listRows = page.items
      for (const row of listRows) remember(pkulawRowToCandidateJudge(row, binding.displayName, binding.connectorId))
      slices.push({ source: binding.displayName, window: '全部年份', total: page.total, fetched: listRows.length, truncated: page.truncated })
      if (page.truncated) {
        for (const window of windows) {
          const sliced = await call(binding, binding.listTool, { ...search, start_last_instance_date: window.start, end_last_instance_date: window.end }, 'list')
          if (!sliced) break
          const slicedPage = parsePkulawPage(sliced)
          for (const row of slicedPage.items) remember(pkulawRowToCandidateJudge(row, binding.displayName, binding.connectorId))
          slices.push({ source: binding.displayName, window: window.label, total: slicedPage.total, fetched: slicedPage.items.length, truncated: slicedPage.truncated })
        }
      }
    }
    params.onProgress?.({ source: binding.displayName, summary: `${binding.displayName} 检索完成`, status: 'done' })
  }
  const nameHitCount = candidates.size
  const rejectedReasons = {}
  const reject = (reason) => {
    rejectedReasons[reason] = (rejectedReasons[reason] ?? 0) + 1
  }
  const verified = []
  let unverifiedForBudget = 0
  const pending = [...candidates.values()]
  const withJudges = pending.filter((item) => item.judges?.length)
  const needDetail = pending
    .filter((item) => !item.judges?.length)
    .sort((a, b) => {
      const poolRank = (item) => (classifyJudgeDocumentPool(item.documentType) === 'judgment' ? 0 : 1)
      const diff = poolRank(a) - poolRank(b)
      if (diff !== 0) return diff
      return (b.judgmentDate ?? '').localeCompare(a.judgmentDate ?? '')
    })
  /** 观点引用字段：reasoning 只收真实裁判理由字段；文首一律标 excerpt_kind='header'。 */
  const reasoningExcerptOf = (text, kind) => (text ? { reasoning: clip(text, REASONING_BUDGET_CHARS), excerptKind: kind } : kind === 'header' ? { headerExcerpt: clip(text, REASONING_BUDGET_CHARS), excerptKind: 'header' } : {})
  const accept = (candidate, judges) => {
    const target = normalizeName(judgeName)
    const hit = judges.find((item) => normalizeName(item.name) === target)
    if (!hit) {
      reject('姓名未出现在审判人员中')
      return
    }
    if (hit.role !== JUDGE_ROLE_UNSPECIFIED && !isAdjudicatingRole(hit.role)) {
      reject(hit.role || '非审判角色')
      return
    }
    const sources = [...(multiSource.get(candidate.caseNumber) ?? new Set([candidate.source]))]
    verified.push({
      caseNumber: candidate.caseNumber,
      caseNumberRaw: candidate.caseNumberRaw,
      title: candidate.title,
      judgmentDate: candidate.judgmentDate,
      court: candidate.court,
      cause: candidate.cause,
      documentType: candidate.documentType,
      pool: classifyJudgeDocumentPool(candidate.documentType),
      judges,
      verifiedRole: hit.role || JUDGE_ROLE_UNSPECIFIED,
      panel: judges.length > 1,
      ...(candidate.reasoningKind === 'court_reasoning'
        ? reasoningExcerptOf(candidate.reasoning, 'court_reasoning')
        : candidate.reasoning
          ? { reasoning: clip(candidate.reasoning, REASONING_BUDGET_CHARS), excerptKind: 'provider_field' }
          : {}),
      outcome: clip(candidate.outcome, 300),
      statutes: candidate.statutes?.slice(0, 8),
      url: candidate.url,
      source: candidate.source,
      sources: sources.length > 1 ? sources : undefined,
    })
  }
  for (const candidate of withJudges) accept(candidate, candidate.judges ?? [])
  for (const candidate of needDetail) {
    assertNotAborted(params.signal)
    if (isClerkOnlySignature(candidate.signatureText, judgeName)) {
      reject('书记员')
      continue
    }
    const binding = bindings.find((item) => (candidate.yuandianId ? item.slug === YUANDIAN_CASE_SLUG : item.connectorId === candidate.connectorId))
    if (!binding?.detailTool) {
      unverifiedForBudget += 1
      continue
    }
    if (spent.detail >= limits.detail) {
      unverifiedForBudget += 1
      continue
    }
    const detail = await call(
      binding,
      binding.detailTool,
      { ...(candidate.yuandianId ? { case_id: candidate.yuandianId } : { case_number: candidate.caseNumberRaw }), case_kind: 'ptal' },
      'detail',
    )
    const row = parseYuandianDetail(detail)
    if (!row) {
      reject('详情未取到')
      continue
    }
    const judges = Array.isArray(row.judge)
      ? row.judge.filter((item) => item && typeof item === 'object').map((item) => ({ role: String(item.role ?? ''), name: String(item.name ?? '') })).filter((item) => item.name)
      : []
    if (judges.length === 0) {
      reject('详情无审判人员字段')
      continue
    }
    accept(
      {
        ...candidate,
        cause: joinCause(row.cause_of_action) ?? candidate.cause,
        documentType: firstString(row.document_type) ?? candidate.documentType,
        judgmentDate: typeof row.decision_date === 'string' ? row.decision_date : candidate.judgmentDate,
        court: typeof row.court_name === 'string' ? row.court_name : candidate.court,
        // 改口：reasoning 只认详情 court_reasoning（真实裁判理由字段）
        reasoning: typeof row.court_reasoning === 'string' ? row.court_reasoning : candidate.reasoning,
        reasoningKind: typeof row.court_reasoning === 'string' ? 'court_reasoning' : candidate.reasoningKind,
        outcome: typeof row.judgment_result === 'string' ? row.judgment_result : candidate.outcome,
        statutes: Array.isArray(row.applied_laws) ? row.applied_laws.filter((item) => typeof item === 'string') : candidate.statutes,
        url: extractUrl(row.url) ?? candidate.url,
      },
      judges,
    )
  }
  const byDateDesc = (a, b) => (b.judgmentDate ?? '').localeCompare(a.judgmentDate ?? '')
  verified.sort(byDateDesc)
  const judgments = verified.filter((item) => item.pool === 'judgment')
  const rulings = verified.filter((item) => item.pool === 'ruling')
  const sameCause = judgments.filter((item) => causeMatches(params.causeOfAction, item.cause))
  const courtBaseline = []
  let baselineStatus = 'skipped-no-cause'
  if (params.causeOfAction?.trim()) {
    baselineStatus = 'searched'
    const cause = params.causeOfAction.trim()
    const causeTokens = splitCauseTokens(cause).slice(0, MAX_CAUSE_TOKENS)
    const primaryCause = primaryCauseToken(cause) ?? cause
    for (const binding of bindings) {
      assertNotAborted(params.signal)
      params.onProgress?.({ source: binding.displayName, summary: `检索${courtName}「${causeTokens.join('、') || cause}」裁判口径`, status: 'running' })
      if (binding.slug === YUANDIAN_CASE_SLUG) {
        const search = (tokens) =>
          call(binding, binding.listTool, { court_name: [court.query], cause_of_action: tokens, document_type: ['判决书'], top_k: LAYER_LIMITS_JUDGE.courtBaseline }, 'baseline')
        let parsed = parseYuandianList(await search(causeTokens.length ? causeTokens : [cause]))
        if (parsed.items.length === 0 && causeTokens.length > 1) {
          parsed = parseYuandianList(await search([primaryCause]))
        }
        for (const item of parsed.items) {
          const candidate = yuandianItemToCandidateJudge(item, binding.displayName, binding.connectorId)
          if (!candidate || (candidate.court && !matchesCourt(court, candidate.court))) continue
          if (courtBaseline.some((row) => row.caseNumber === candidate.caseNumber)) continue
          if (candidate.cause && !causeMatches(cause, candidate.cause)) continue
          // 改口（A0403）：C 层不再拿列表文首（signatureText）冒裁判理由——改取详情
          // court_reasoning；取不到保 excerpt_kind='header' 且不做裁判理由归纳。
          let reasoningText
          let excerptKind = 'header'
          if (binding.detailTool && spent.detail < limits.detail) {
            const detail = await call(
              binding,
              binding.detailTool,
              { ...(candidate.yuandianId ? { case_id: candidate.yuandianId } : { case_number: candidate.caseNumberRaw }), case_kind: 'ptal' },
              'detail',
            )
            const row = parseYuandianDetail(detail)
            if (row && typeof row.court_reasoning === 'string' && row.court_reasoning.trim()) {
              reasoningText = row.court_reasoning
              excerptKind = 'court_reasoning'
            }
          }
          courtBaseline.push({
            caseNumber: candidate.caseNumber,
            caseNumberRaw: candidate.caseNumberRaw,
            title: candidate.title,
            judgmentDate: candidate.judgmentDate,
            court: candidate.court,
            cause: candidate.cause,
            documentType: candidate.documentType,
            pool: classifyJudgeDocumentPool(candidate.documentType),
            // C 层不做法官归属核验：它本来就不针对某一位法官
            judges: [],
            verifiedRole: '',
            panel: false,
            ...(reasoningText
              ? { reasoning: clip(reasoningText, REASONING_BUDGET_CHARS), excerptKind }
              : { headerExcerpt: clip(candidate.signatureText, REASONING_BUDGET_CHARS), excerptKind: 'header' }),
            url: candidate.url,
            source: candidate.source,
          })
        }
      } else if (binding.slug === PKULAW_CASE_KEYWORD_SLUG) {
        const listRows = []
        for (const token of causeTokens.length ? causeTokens : [cause]) {
          assertNotAborted(params.signal)
          const data = await call(
            binding,
            binding.listTool,
            {
              court: court.query,
              fulltext: token,
              page_size: PKULAW_PAGE_SIZE,
              // ⚠️ 必须是数组：传字符串上游直接抛 pydantic validation error
              document_attr: ['判决书'],
            },
            'baseline',
          )
          listRows.push(...parsePkulawPage(data).items)
        }
        for (const row of listRows) {
          const candidate = pkulawRowToCandidateJudge(row, binding.displayName, binding.connectorId)
          if (!candidate || (candidate.court && !matchesCourt(court, candidate.court))) continue
          if (courtBaseline.some((item) => item.caseNumber === candidate.caseNumber)) continue
          if (classifyJudgeDocumentPool(candidate.documentType) !== 'judgment') continue
          if (candidate.cause && !causeMatches(cause, candidate.cause)) continue
          courtBaseline.push({
            caseNumber: candidate.caseNumber,
            caseNumberRaw: candidate.caseNumberRaw,
            title: candidate.title,
            judgmentDate: candidate.judgmentDate,
            court: candidate.court,
            cause: candidate.cause,
            documentType: candidate.documentType,
            pool: 'judgment',
            judges: candidate.judges ?? [],
            verifiedRole: '',
            panel: (candidate.judges?.length ?? 0) > 1,
            // 法宝 identified 是数据源结构化字段（provider_field），不是文首
            ...(candidate.reasoning ? { reasoning: clip(candidate.reasoning, REASONING_BUDGET_CHARS), excerptKind: 'provider_field' } : {}),
            outcome: clip(candidate.outcome, 300),
            statutes: candidate.statutes,
            url: candidate.url,
            source: candidate.source,
          })
        }
      }
      params.onProgress?.({ source: binding.displayName, summary: `${binding.displayName} 同案由检索完成`, status: 'done' })
    }
    courtBaseline.sort(byDateDesc)
    if (spent.baseline >= limits.baseline && courtBaseline.length === 0) {
      baselineStatus = 'skipped-budget'
    }
  }
  const sameCauseOut = sameCause.slice(0, LAYER_LIMITS_JUDGE.sameCause)
  const overallOut = [...judgments.slice(0, Math.ceil(LAYER_LIMITS_JUDGE.judgeOverall * 0.6)), ...rulings.slice(0, LAYER_LIMITS_JUDGE.judgeOverall - Math.ceil(LAYER_LIMITS_JUDGE.judgeOverall * 0.6))].sort(byDateDesc)
  const baselineOut = courtBaseline.slice(0, LAYER_LIMITS_JUDGE.courtBaseline)
  const omittedCount = Math.max(0, sameCause.length - sameCauseOut.length) + Math.max(0, verified.length - overallOut.length) + Math.max(0, courtBaseline.length - baselineOut.length) + unverifiedForBudget
  const dates = verified.map((item) => item.judgmentDate).filter((date) => Boolean(date)).sort()
  const coverage = {
    judgeName,
    courtName,
    causeOfAction: params.causeOfAction?.trim() || null,
    sources: bindings.map((binding) => binding.displayName),
    slices,
    nameHitCount,
    verifiedCount: verified.length,
    rejectedCount: Object.values(rejectedReasons).reduce((sum, value) => sum + value, 0),
    rejectedReasons,
    judgmentCount: judgments.length,
    rulingCount: rulings.length,
    earliestDate: dates[0],
    latestDate: dates[dates.length - 1],
    omittedCount,
    fetched: slices.reduce((sum, slice) => sum + slice.fetched, 0),
    failures: failures.length ? failures : undefined,
    baselineStatus,
  }
  console.log(
    `[JudgeResearch] judge=${judgeName} court=${courtName} calls(list=${spent.list}/${limits.list} detail=${spent.detail}/${limits.detail} baseline=${spent.baseline}/${limits.baseline}) nameHits=${nameHitCount} verified=${verified.length} rejected=${coverage.rejectedCount} omitted=${omittedCount} failures=${failures.length} baseline=${baselineStatus}`,
  )
  return { version: 1, coverage, sameCause: sameCauseOut, judgeOverall: overallOut, courtBaseline: baselineOut }
}

// ═══════════════════════════════════════════════════════════════
// 对手律师研究（runOpponentCaseResearch，doc-heuristics同源控制流）
// ═══════════════════════════════════════════════════════════════
/**
 * @param params {counselName, lawFirm, courtName?, judgeName?, causeOfAction?,
 *   bindings, callTool, signal?, onProgress?}
 * @returns {version, coverage, sameCause, counselOverall, firmBaseline, courtEncounters}
 *   coverage 带 coverage/fetched/verified/omitted 对账与 failures 具名（授权/配额/详读不足）。
 */
export async function runOpponentCaseResearch(params) {
  const counselName = params.counselName.trim()
  const lawFirm = params.lawFirm.trim()
  const firm = lawFirmKeywords(lawFirm)
  if (!counselName || !firm.keyword) throw new OpponentResearchMissingFirmError()
  const bindings = params.bindings
  if (bindings.length === 0) throw new OpponentResearchNoSourceError()
  const courtName = params.courtName?.trim() || null
  const court = courtKeywords(courtName ?? '')
  const judgeName = params.judgeName?.trim() || null
  const cause = params.causeOfAction?.trim() || null
  const slices = []
  const failures = []
  let detailMisses = 0
  const recordFailure = (source, message) => {
    const existing = failures.find((item) => item.source === source && item.message === message)
    if (existing) existing.count += 1
    else failures.push({ source, message, count: 1 })
  }
  const candidates = new Map()
  const multiSource = new Map()
  const spent = { list: 0, detail: 0, sideDetail: 0, firm: 0, firmDetail: 0 }
  const limits = { list: MAX_LIST_CALLS, detail: MAX_DETAIL_CALLS, sideDetail: MAX_SIDE_DETAIL_CALLS, firm: MAX_FIRM_CALLS, firmDetail: MAX_FIRM_DETAIL_CALLS }
  const call = async (binding, tool, args, phase) => {
    if (spent[phase] >= limits[phase]) return null
    assertNotAborted(params.signal)
    spent[phase] += 1
    try {
      const result = await callResearchToolVia(params, binding, tool, args)
      if (result.isError) {
        if (phase === 'list' || phase === 'firm') recordFailure(binding.displayName, '数据源返回错误')
        else detailMisses += 1
        return null
      }
      return result.data ?? null
    } catch (err) {
      const message = isUnauthorizedError(err) ? '授权已失效，需要重新授权' : String(err?.message ?? err).slice(0, 120)
      recordFailure(binding.displayName, message)
      return null
    }
  }
  const remember = (candidate) => {
    if (!candidate) return
    const existing = candidates.get(candidate.caseNumber)
    const sources = multiSource.get(candidate.caseNumber) ?? new Set()
    sources.add(candidate.source)
    multiSource.set(candidate.caseNumber, sources)
    if (!existing) {
      candidates.set(candidate.caseNumber, candidate)
      return
    }
    candidates.set(candidate.caseNumber, {
      ...candidate,
      ...existing,
      yuandianId: existing.yuandianId ?? candidate.yuandianId,
      agents: existing.agents?.length ? existing.agents : candidate.agents,
      parsedAgents: existing.parsedAgents?.length ? existing.parsedAgents : candidate.parsedAgents,
      judges: existing.judges?.length ? existing.judges : candidate.judges,
      partySection: existing.partySection ?? candidate.partySection,
      trialNarrative: existing.trialNarrative ?? candidate.trialNarrative,
      claimText: existing.claimText ?? candidate.claimText,
      defenseText: existing.defenseText ?? candidate.defenseText,
      disputeText: existing.disputeText ?? candidate.disputeText,
      reasoningText: existing.reasoningText ?? candidate.reasoningText,
      outcome: existing.outcome ?? candidate.outcome,
      statutes: existing.statutes ?? candidate.statutes,
      url: existing.url ?? candidate.url,
      snippet: existing.snippet ?? candidate.snippet,
    })
  }
  const windows = buildYearWindows(MAX_LOOKBACK_YEARS)
  const counselSearch = { fulltext: `${counselName} ${firm.keyword}`, fulltext_match: 'exact', page_size: PKULAW_PAGE_SIZE }
  for (const binding of bindings) {
    params.onProgress?.({ source: binding.displayName, summary: `检索 ${counselName}（${lawFirm}）代理的公开文书`, status: 'running' })
    if (binding.slug === YUANDIAN_CASE_SLUG) {
      const parsed = await fetchYuandianOverview((page) =>
        call(binding, binding.listTool, { lawyer: counselName, law_firm: firm.keyword, page_number: page, page_size: YUANDIAN_TOP_K }, 'list'),
      )
      for (const item of parsed.items) remember(yuandianItemToCandidateOpponent(item, binding.displayName, binding.connectorId))
      slices.push({ source: binding.displayName, window: '全部年份', scope: 'counsel', total: parsed.total ?? parsed.items.length, fetched: parsed.items.length, truncated: (parsed.total ?? 0) > parsed.items.length })
      if ((parsed.total ?? 0) > parsed.items.length) {
        for (const window of windows) {
          const sliced = await call(
            binding,
            binding.listTool,
            { lawyer: counselName, law_firm: firm.keyword, decision_date_start: window.start, decision_date_end: window.end, top_k: YUANDIAN_TOP_K },
            'list',
          )
          if (!sliced) break
          const slicedParsed = parseYuandianList(sliced)
          for (const item of slicedParsed.items) remember(yuandianItemToCandidateOpponent(item, binding.displayName, binding.connectorId))
          slices.push({ source: binding.displayName, window: window.label, scope: 'counsel', total: slicedParsed.total ?? slicedParsed.items.length, fetched: slicedParsed.items.length, truncated: (slicedParsed.total ?? 0) > slicedParsed.items.length })
        }
      }
    } else if (binding.slug === PKULAW_CASE_KEYWORD_SLUG) {
      const overall = await call(binding, binding.listTool, counselSearch, 'list')
      const page = parsePkulawPage(overall)
      for (const row of page.items) remember(pkulawRowToCandidateOpponent(row, binding.displayName, binding.connectorId))
      slices.push({ source: binding.displayName, window: '全部年份', scope: 'counsel', total: page.total, fetched: page.items.length, truncated: page.truncated })
      if (page.truncated) {
        for (const window of windows) {
          const sliced = await call(binding, binding.listTool, { ...counselSearch, start_last_instance_date: window.start, end_last_instance_date: window.end }, 'list')
          if (!sliced) break
          const slicedPage = parsePkulawPage(sliced)
          for (const row of slicedPage.items) remember(pkulawRowToCandidateOpponent(row, binding.displayName, binding.connectorId))
          slices.push({ source: binding.displayName, window: window.label, scope: 'counsel', total: slicedPage.total, fetched: slicedPage.items.length, truncated: slicedPage.truncated })
        }
      }
    }
    params.onProgress?.({ source: binding.displayName, summary: `${binding.displayName} 检索完成`, status: 'done' })
  }
  const nameHitCount = candidates.size
  const rejectedReasons = {}
  const reject = (reason) => {
    rejectedReasons[reason] = (rejectedReasons[reason] ?? 0) + 1
  }
  const verified = []
  let unverifiedForBudget = 0
  /** 身份分类（原双字段前置：姓名+律所齐备才可能命中；同名不同所剔除/同所另一律师 firm-only）。 */
  const classify = (candidate) => {
    const agents = candidate.agents ?? []
    if (agents.length === 0) return { rejected: '无结构化代理人字段' }
    const target = normalizeName(counselName)
    const byName = agents.filter((agent) => normalizeName(agent.name) === target)
    if (byName.length > 0) {
      const exact = byName.find((agent) => matchesFirm(firm, agent.lawFirm))
      if (exact) return { matchLevel: 'lawyer', counsel: { name: counselName, lawFirm: exact.lawFirm ?? lawFirm } }
      const sameFirmOther = agents.find((agent) => matchesFirm(firm, agent.lawFirm))
      if (sameFirmOther) {
        return { matchLevel: 'firm', counsel: { name: sameFirmOther.name, lawFirm: sameFirmOther.lawFirm ?? lawFirm } }
      }
      return { rejected: '同名但律所不一致' }
    }
    const sameFirm = agents.find((agent) => matchesFirm(firm, agent.lawFirm))
    if (sameFirm) return { matchLevel: 'firm', counsel: { name: sameFirm.name, lawFirm: sameFirm.lawFirm ?? lawFirm } }
    return { rejected: '姓名与律所均未出现在代理人中' }
  }
  const pending = [...candidates.values()]
  const withAgents = pending.filter((item) => item.agents?.length)
  const needDetail = pending
    .filter((item) => !item.agents?.length)
    .sort((a, b) => {
      const poolRank = (item) => (classifyOpponentDocumentPool(item.documentType) === 'judgment' ? 0 : 1)
      const diff = poolRank(a) - poolRank(b)
      if (diff !== 0) return diff
      return comparableDate(b.judgmentDate).localeCompare(comparableDate(a.judgmentDate))
    })
  for (const candidate of withAgents) {
    const outcome = classify(candidate)
    if ('rejected' in outcome) {
      reject(outcome.rejected)
      continue
    }
    verified.push({ candidate, ...outcome })
  }
  for (const candidate of needDetail) {
    assertNotAborted(params.signal)
    if (isPartyOnlyMention(candidate.snippet, counselName)) {
      reject('姓名仅作为当事人出现')
      continue
    }
    const binding = bindings.find((item) => (candidate.yuandianId ? item.slug === YUANDIAN_CASE_SLUG : item.connectorId === candidate.connectorId))
    if (!binding?.detailTool || spent.detail >= limits.detail) {
      unverifiedForBudget += 1
      continue
    }
    const detail = await call(
      binding,
      binding.detailTool,
      { ...(candidate.yuandianId ? { case_id: candidate.yuandianId } : { case_number: toYuandianCaseNumber(candidate.caseNumberRaw) }), case_kind: 'ptal' },
      'detail',
    )
    const row = parseYuandianDetail(detail)
    if (!row) {
      reject('详情未取到')
      continue
    }
    const merged = mergeYuandianDetail(candidate, row)
    candidates.set(merged.caseNumber, merged)
    const outcome = classify(merged)
    if ('rejected' in outcome) {
      reject(outcome.rejected)
      continue
    }
    verified.push({ candidate: merged, ...outcome })
  }
  const detailBinding = bindings.find((item) => item.slug === YUANDIAN_CASE_SLUG && item.detailTool)
  const sideTargets = verified
    .filter(
      (entry) =>
        !entry.candidate.partySection &&
        resolveCounselSideFromTrialNarrative(entry.candidate.trialNarrative, entry.counsel.name).sideGroup === 'unknown' &&
        entry.matchLevel === 'lawyer' &&
        classifyOpponentDocumentPool(entry.candidate.documentType) === 'judgment',
    )
    .sort((a, b) => {
      const rank = (entry) => (causeMatches(cause, entry.candidate.cause) ? 0 : 1)
      const diff = rank(a) - rank(b)
      if (diff !== 0) return diff
      return comparableDate(b.candidate.judgmentDate).localeCompare(comparableDate(a.candidate.judgmentDate))
    })
  for (const entry of sideTargets) {
    assertNotAborted(params.signal)
    if (!detailBinding?.detailTool || spent.sideDetail >= limits.sideDetail) break
    const detail = await call(
      detailBinding,
      detailBinding.detailTool,
      { ...(entry.candidate.yuandianId ? { case_id: entry.candidate.yuandianId } : { case_number: toYuandianCaseNumber(entry.candidate.caseNumberRaw) }), case_kind: 'ptal' },
      'sideDetail',
    )
    const row = parseYuandianDetail(detail)
    if (!row) continue
    entry.candidate = mergeYuandianDetail(entry.candidate, row)
    candidates.set(entry.candidate.caseNumber, entry.candidate)
  }
  const resolveOpponentSide = (candidate, name) => {
    const fromParty = resolveCounselSide(candidate.partySection, name)
    if (fromParty.sideGroup !== 'unknown') return fromParty
    const fromNarrative = resolveCounselSideFromTrialNarrative(candidate.trialNarrative, name)
    return fromNarrative.sideGroup !== 'unknown' ? fromNarrative : fromParty
  }
  const toRecord = (entry) => {
    const side = resolveOpponentSide(entry.candidate, entry.counsel.name)
    const sources = [...(multiSource.get(entry.candidate.caseNumber) ?? new Set([entry.candidate.source]))]
    return {
      caseNumber: entry.candidate.caseNumber,
      caseNumberRaw: entry.candidate.caseNumberRaw,
      title: entry.candidate.title,
      judgmentDate: entry.candidate.judgmentDate,
      court: entry.candidate.court,
      cause: entry.candidate.cause,
      documentType: entry.candidate.documentType,
      pool: classifyOpponentDocumentPool(entry.candidate.documentType),
      counsel: entry.counsel,
      matchLevel: entry.matchLevel,
      allAgents: (entry.candidate.agents?.length ? entry.candidate.agents : entry.candidate.parsedAgents)?.slice(0, 12),
      sideGroup: side.sideGroup,
      sideRole: side.sideRole,
      sideEvidence: clip(side.evidence, 200),
      judges: entry.candidate.judges,
      claimText: entry.candidate.claimText,
      defenseText: entry.candidate.defenseText,
      disputeText: entry.candidate.disputeText,
      reasoningText: entry.candidate.reasoningText,
      outcome: clip(entry.candidate.outcome, TEXT_BUDGET.outcome),
      statutes: entry.candidate.statutes?.slice(0, 8),
      url: entry.candidate.url,
      source: entry.candidate.source,
      sources: sources.length > 1 ? sources : undefined,
    }
  }
  const records = verified.map(toRecord)
  const byDateDesc = (a, b) => comparableDate(b.judgmentDate).localeCompare(comparableDate(a.judgmentDate))
  records.sort(byDateDesc)
  const ownRecords = records.filter((item) => item.matchLevel === 'lawyer')
  const firmOnlyRecords = records.filter((item) => item.matchLevel === 'firm')
  const judgments = ownRecords.filter((item) => item.pool === 'judgment')
  const rulings = ownRecords.filter((item) => item.pool === 'ruling')
  const sameCause = judgments.filter((item) => causeMatches(cause, item.cause))
  const inFirmScope = (recordCourt, recordCause) => {
    if (cause) return causeMatches(cause, recordCause)
    return Boolean(courtName) && matchesCourt(court, recordCourt)
  }
  const firmScopeLabel = cause ?? courtName ?? ''
  const causeTokens = splitCauseTokens(cause).slice(0, MAX_CAUSE_TOKENS)
  const primaryCause = primaryCauseToken(cause) ?? cause ?? ''
  const firmSeed = firmOnlyRecords.filter((item) => item.pool === 'judgment' && inFirmScope(item.court, item.cause))
  const firmBaseline = [...firmSeed]
  let firmOmitted = 0
  let firmBaselineStatus = 'skipped-no-scope'
  if (courtName || cause) {
    firmBaselineStatus = 'searched'
    for (const binding of bindings) {
      assertNotAborted(params.signal)
      params.onProgress?.({ source: binding.displayName, summary: cause ? `检索${lawFirm}的${cause}判决` : `检索${lawFirm}在${firmScopeLabel}的判决`, status: 'running' })
      if (binding.slug === YUANDIAN_CASE_SLUG) {
        const baseArgs = { law_firm: firm.keyword, document_type: ['判决书'], top_k: LAYER_LIMITS.firmBaseline }
        if (!cause && courtName) baseArgs.court_name = [court.query]
        const search = async (tokens) => call(binding, binding.listTool, tokens.length ? { ...baseArgs, cause_of_action: tokens } : baseArgs, 'firm')
        let parsed = parseYuandianList(await search(causeTokens))
        if (parsed.items.length === 0 && causeTokens.length > 1) {
          parsed = parseYuandianList(await search([primaryCause]))
        }
        slices.push({ source: binding.displayName, window: firmScopeLabel || '全部', scope: 'firm', total: parsed.total ?? parsed.items.length, fetched: parsed.items.length, truncated: (parsed.total ?? 0) > parsed.items.length })
        for (const item of parsed.items) {
          assertNotAborted(params.signal)
          const candidate = yuandianItemToCandidateOpponent(item, binding.displayName, binding.connectorId)
          if (!candidate) continue
          if (firmBaseline.some((row) => row.caseNumber === candidate.caseNumber)) continue
          if (ownRecords.some((row) => row.caseNumber === candidate.caseNumber)) continue
          if (!inFirmScope(candidate.court, candidate.cause)) continue
          if (!binding.detailTool || spent.firmDetail >= limits.firmDetail) {
            firmOmitted += 1
            continue
          }
          const detail = await call(
            binding,
            binding.detailTool,
            { ...(candidate.yuandianId ? { case_id: candidate.yuandianId } : { case_number: toYuandianCaseNumber(candidate.caseNumberRaw) }), case_kind: 'ptal' },
            'firmDetail',
          )
          const row = parseYuandianDetail(detail)
          if (!row) {
            firmOmitted += 1
            continue
          }
          const merged = mergeYuandianDetail(candidate, row)
          const firmAgent = (merged.agents ?? []).find((agent) => matchesFirm(firm, agent.lawFirm))
          if (!firmAgent) continue
          firmBaseline.push({
            caseNumber: merged.caseNumber,
            caseNumberRaw: merged.caseNumberRaw,
            title: merged.title,
            judgmentDate: merged.judgmentDate,
            court: merged.court,
            cause: merged.cause,
            documentType: merged.documentType,
            pool: classifyOpponentDocumentPool(merged.documentType),
            counsel: { name: firmAgent.name, lawFirm: firmAgent.lawFirm ?? lawFirm },
            matchLevel: 'firm',
            allAgents: merged.agents?.slice(0, 12),
            sideGroup: 'unknown',
            judges: merged.judges,
            // ⚠️ 只能用详情的 `fxgc`（court_reasoning）。列表的 `llm_content` 是文书文首，
            // 拿文首当说理等于把当事人段摘成法院的话。
            reasoningText: merged.reasoningText,
            outcome: clip(merged.outcome, TEXT_BUDGET.outcome),
            statutes: merged.statutes?.slice(0, 8),
            url: merged.url,
            source: merged.source,
          })
        }
      } else if (binding.slug === PKULAW_CASE_KEYWORD_SLUG) {
        const listRows = []
        let reportedTotal = 0
        let truncated = false
        for (const token of causeTokens.length ? causeTokens : ['']) {
          assertNotAborted(params.signal)
          const args = {
            fulltext: token ? `${firm.keyword} ${token}` : firm.keyword,
            fulltext_match: token ? 'fuzzy' : 'exact',
            page_size: PKULAW_PAGE_SIZE,
            // ⚠️ 必须是数组：传字符串上游直接抛 pydantic validation error
            document_attr: ['判决书'],
          }
          if (!cause && courtName) args.court = court.query
          const page = parsePkulawPage(await call(binding, binding.listTool, args, 'firm'))
          listRows.push(...page.items)
          reportedTotal += page.total
          truncated ||= page.truncated
        }
        slices.push({ source: binding.displayName, window: firmScopeLabel || '全部', scope: 'firm', total: reportedTotal, fetched: listRows.length, truncated })
        for (const row of listRows) {
          const candidate = pkulawRowToCandidateOpponent(row, binding.displayName, binding.connectorId)
          if (!candidate) continue
          if (classifyOpponentDocumentPool(candidate.documentType) !== 'judgment') continue
          if (firmBaseline.some((item) => item.caseNumber === candidate.caseNumber)) continue
          if (ownRecords.some((item) => item.caseNumber === candidate.caseNumber)) continue
          const sameFirmAgent = (candidate.agents ?? []).find((agent) => matchesFirm(firm, agent.lawFirm))
          if (!sameFirmAgent) continue
          if (!inFirmScope(candidate.court, candidate.cause)) continue
          firmBaseline.push({
            caseNumber: candidate.caseNumber,
            caseNumberRaw: candidate.caseNumberRaw,
            title: candidate.title,
            judgmentDate: candidate.judgmentDate,
            court: candidate.court,
            cause: candidate.cause,
            documentType: candidate.documentType,
            pool: 'judgment',
            counsel: { name: sameFirmAgent.name, lawFirm: sameFirmAgent.lawFirm ?? lawFirm },
            matchLevel: 'firm',
            allAgents: candidate.agents?.slice(0, 12),
            sideGroup: 'unknown',
            judges: candidate.judges,
            claimText: candidate.claimText,
            defenseText: candidate.defenseText,
            disputeText: candidate.disputeText,
            reasoningText: candidate.reasoningText,
            outcome: clip(candidate.outcome, TEXT_BUDGET.outcome),
            url: candidate.url,
            source: candidate.source,
          })
        }
      }
      params.onProgress?.({ source: binding.displayName, summary: `${binding.displayName} 律所检索完成`, status: 'done' })
    }
    firmBaseline.sort(byDateDesc)
    if (spent.firm >= limits.firm && firmBaseline.length === 0) firmBaselineStatus = 'skipped-budget'
  }
  const courtEncounters = []
  if (courtName) {
    for (const record of ownRecords) {
      if (!matchesCourt(court, record.court)) continue
      const matchedJudge = judgeName ? record.judges?.find((item) => normalizeName(item.name) === normalizeName(judgeName)) : undefined
      courtEncounters.push({
        caseNumber: record.caseNumber,
        caseNumberRaw: record.caseNumberRaw,
        title: record.title,
        judgmentDate: record.judgmentDate,
        cause: record.cause,
        documentType: record.documentType,
        sideGroup: record.sideGroup,
        sideRole: record.sideRole,
        outcome: record.outcome,
        url: record.url,
        sameJudge: Boolean(matchedJudge),
        matchedJudgeName: matchedJudge?.name,
      })
    }
    courtEncounters.sort((a, b) => {
      if (a.sameJudge !== b.sameJudge) return a.sameJudge ? -1 : 1
      return comparableDate(b.judgmentDate).localeCompare(comparableDate(a.judgmentDate))
    })
  }
  const trimForSameCause = (record) => ({
    ...record,
    // 只保留**他自己那一方**的叙述：对方当事人在别的案子里说了什么，对刻画他毫无用处
    claimText: record.sideGroup === 'respondent' ? undefined : clip(record.claimText, record.sideGroup === 'claimant' ? TEXT_BUDGET.sameCauseOwn : TEXT_BUDGET.unknownSide),
    defenseText: record.sideGroup === 'claimant' ? undefined : clip(record.defenseText, record.sideGroup === 'respondent' ? TEXT_BUDGET.sameCauseOwn : TEXT_BUDGET.unknownSide),
    disputeText: clip(record.disputeText, TEXT_BUDGET.sameCauseDispute),
    reasoningText: clip(record.reasoningText, TEXT_BUDGET.sameCauseReasoning),
  })
  const trimForOverall = (record) => ({
    ...record,
    claimText: record.sideGroup === 'respondent' ? undefined : clip(record.claimText, TEXT_BUDGET.overallOwn),
    defenseText: record.sideGroup === 'claimant' ? undefined : clip(record.defenseText, TEXT_BUDGET.overallOwn),
    disputeText: clip(record.disputeText, TEXT_BUDGET.overallDispute),
    // 说理不给：这一层的用途是刻画**他**的做法，说理是法院的话
    reasoningText: undefined,
  })
  const trimForFirm = (record) => ({
    ...record,
    claimText: undefined,
    defenseText: undefined,
    disputeText: undefined,
    reasoningText: clip(record.reasoningText, TEXT_BUDGET.firmReasoning),
  })
  const sameCauseOut = sameCause.slice(0, LAYER_LIMITS.sameCause).map(trimForSameCause)
  const overallOut = [...judgments.slice(0, Math.ceil(LAYER_LIMITS.counselOverall * 0.65)), ...rulings.slice(0, LAYER_LIMITS.counselOverall - Math.ceil(LAYER_LIMITS.counselOverall * 0.65))].sort(byDateDesc).map(trimForOverall)
  const firmOut = firmBaseline.slice(0, LAYER_LIMITS.firmBaseline).map(trimForFirm)
  const omittedCount = Math.max(0, sameCause.length - sameCauseOut.length) + Math.max(0, ownRecords.length - overallOut.length) + Math.max(0, firmBaseline.length - firmOut.length) + unverifiedForBudget + firmOmitted
  const dates = ownRecords.map((item) => ({ raw: item.judgmentDate, key: comparableDate(item.judgmentDate) })).filter((item) => Boolean(item.raw)).sort((a, b) => a.key.localeCompare(b.key))
  const coverage = {
    counselName,
    lawFirm,
    causeOfAction: cause,
    courtName,
    judgeName,
    sources: bindings.map((binding) => binding.displayName),
    slices,
    nameHitCount,
    verifiedCount: ownRecords.length,
    firmOnlyCount: firmOnlyRecords.length,
    rejectedCount: Object.values(rejectedReasons).reduce((sum, value) => sum + value, 0),
    rejectedReasons,
    judgmentCount: judgments.length,
    rulingCount: rulings.length,
    sideResolvedCount: ownRecords.filter((item) => item.sideGroup !== 'unknown').length,
    sideUnknownCount: ownRecords.filter((item) => item.sideGroup === 'unknown').length,
    earliestDate: dates[0]?.raw,
    latestDate: dates[dates.length - 1]?.raw,
    omittedCount,
    fetched: slices.reduce((sum, slice) => sum + slice.fetched, 0),
    failures: failures.length ? failures : undefined,
    firmBaselineStatus,
  }
  console.log(
    `[OpponentResearch] counsel=${counselName}@${lawFirm} calls(list=${spent.list}/${limits.list} detail=${spent.detail}/${limits.detail} side=${spent.sideDetail}/${limits.sideDetail} firm=${spent.firm}/${limits.firm}) nameHits=${nameHitCount} own=${ownRecords.length} firmOnly=${firmOnlyRecords.length} rejected=${coverage.rejectedCount} omitted=${omittedCount} failures=${failures.length} firmStatus=${firmBaselineStatus}`,
  )
  return { version: 1, coverage, sameCause: sameCauseOut, counselOverall: overallOut, firmBaseline: firmOut, courtEncounters }
}

function toYuandianCaseNumber(raw) {
  return raw.replace(/\(/g, '（').replace(/\)/g, '）')
}

// ═══════════════════════════════════════════════════════════════
// 对手企业研究（resolveOpposingCompanyIdentity + runOpposingCompanyResearch，
// doc-heuristics同源：法定全称精确匹配 + USCC 18 字符格式校验只是格式、多码要求明确身份）
// ═══════════════════════════════════════════════════════════════
function normalizeIdentityText(value) {
  return value.replace(/[\s　]/g, '').toUpperCase()
}
function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}
function dataOf(value) {
  const root = asRecord(value)
  return root && Object.prototype.hasOwnProperty.call(root, 'data') ? root.data : value
}
function asRecordArray(value) {
  return Array.isArray(value) ? value.filter((item) => Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : []
}
function stringValue(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
function numberValue(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
function stringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim()) : []
}
function clipText(value, max = TEXT_LIMIT) {
  const text = stringValue(value)?.replace(/\s+/g, ' ')
  if (!text) return undefined
  return text.length <= max ? text : `${text.slice(0, max)}…`
}
function distribution(value, limit = 20) {
  return asRecordArray(value)
    .flatMap((item) => {
      const key = stringValue(item.key)
      const count = numberValue(item.count)
      return key && count !== undefined ? [{ key, count }] : []
    })
    .slice(0, limit)
}
function state(status, source, message) {
  return { status, source, ...(message ? { message } : {}) }
}
function failureState(source, err) {
  if (isUnauthorizedError(err)) return state('unauthorized', source, '授权已失效，需要重新授权')
  const message = String(err?.message ?? err).slice(0, 160)
  if (/VIP|entitlement|权限|无权/i.test(message)) return state('entitlement-blocked', source, message)
  return state('error', source, message)
}
function roleFor(row, companyName) {
  const exact = (value) => stringArray(value).some((name) => normalizeIdentityText(name) === normalizeIdentityText(companyName))
  if (exact(row['起诉方'])) return { role: 'claimant', evidence: `起诉方：${companyName}` }
  if (exact(row['应诉方'])) return { role: 'respondent', evidence: `应诉方：${companyName}` }
  if (exact(row['第三方'])) return { role: 'thirdParty', evidence: `第三方：${companyName}` }
  return { role: 'unknown' }
}
function parseOpposingCompanyDocumentSummary(row, companyName, source) {
  const raw = stringValue(row['案号'])
  if (!raw) return null
  const caseNumber = normalizeCaseNumber(raw)
  if (!caseNumber) return null
  const role = roleFor(row, companyName)
  return {
    caseId: stringValue(row['文书id']),
    caseNumber,
    caseNumberRaw: raw,
    title: stringValue(row['标题']),
    decisionDate: stringValue(row['时间']),
    causes: stringArray(row['案由']),
    documentType: stringValue(row['文书种类']),
    procedure: stringValue(row['审判程序']),
    result: stringValue(row['裁判结果']),
    role: role.role,
    roleEvidence: role.evidence,
    source,
  }
}
function chooseDetailTargets(cases) {
  const score = (item) => {
    const judgment = item.documentType?.includes('判决') ? 50 : 0
    const knownRole = item.role === 'unknown' ? 0 : 10
    const roleBalance = item.role === 'respondent' ? 3 : item.role === 'claimant' ? 2 : 1
    return judgment + knownRole + roleBalance
  }
  return [...cases]
    .sort((a, b) => score(b) - score(a) || (b.decisionDate ?? '').localeCompare(a.decisionDate ?? ''))
    .slice(0, DETAIL_LIMIT)
}
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
function extractCompanyAttributedText(value, companyName, content) {
  const source = stringValue(content) ?? ''
  const aliases = new Set([companyName])
  const aliasPattern = new RegExp(`${escapeRegExp(companyName)}[（(](?:以下简称|简称)[“"]?([^”"）)；;，,]{2,30})[”"]?[）)]`)
  const alias = source.match(aliasPattern)?.[1]?.trim()
  if (alias) aliases.add(alias)
  const paragraphs = stringValue(value)
    ?.split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean) ?? []
  const attributed = paragraphs.filter((paragraph) => [...aliases].some((name) => paragraph.includes(name)))
  return clipText(attributed.join('\n'))
}
function mergeDetail(target, value, companyName) {
  const detailRows = asRecordArray(dataOf(value))
  const row = detailRows[0]
  if (!row) return target
  return {
    ...target,
    caseId: stringValue(row.case_id) ?? target.caseId,
    caseNumberRaw: stringValue(row.case_number) ?? target.caseNumberRaw,
    title: stringValue(row.title) ?? target.title,
    decisionDate: stringValue(row.decision_date) ?? target.decisionDate,
    court: stringValue(row.court_name) ?? target.court,
    causes: stringArray(row.cause_of_action).length ? stringArray(row.cause_of_action) : target.causes,
    documentType: stringValue(row.document_type) ?? target.documentType,
    procedure: stringValue(row.trial_procedure) ?? target.procedure,
    claimText: target.role === 'claimant' ? extractCompanyAttributedText(row.accusation_summary, companyName, row.content) : undefined,
    defenseText: target.role === 'respondent' ? extractCompanyAttributedText(row.defense_summary, companyName, row.content) : undefined,
    reasoningText: clipText(row.court_reasoning),
    outcomeText: clipText(row.judgment_result),
    url: stringValue(row.url),
  }
}
function parseOpposingCompanyProfile(row) {
  return {
    legalRepresentative: stringValue(row['法定代表人']),
    status: stringValue(row['经营状态']),
    companyType: stringValue(row['企业类型']),
    industry: stringValue(row['行业']),
    registeredCapital: stringValue(row['注册资本']),
    establishedAt: stringValue(row['成立日期']),
    approvedAt: stringValue(row['核准日期']),
    registeredAddress: stringValue(row['注册地址']),
    registrationAuthority: stringValue(row['登记机关']),
    businessScope: clipText(row['经营范围'], 1200),
    shareholderCount: asRecordArray(row['股东信息']).length,
    branchCount: asRecordArray(row['分支机构']).length,
    sourceUrl: stringValue(row.url),
  }
}
/**
 * 企业身份解析（doc-heuristics同源）：法定全称精确匹配 + USCC 18 字符——18 字符只是格式
 * 校验，不代表官方核真；同名多码不自动确认，要求明确身份（knownUscc 或唯一候选）。
 * @returns {companyName, uscc, providerCompanyId, url, exactNameMatched, usccMatched}
 */
export function resolveOpposingCompanyIdentity(rows, companyName, knownUscc) {
  const exactRows = rows.filter((row) => normalizeIdentityText(stringValue(row['企业名称']) ?? '') === normalizeIdentityText(companyName))
  const candidateRows = exactRows.flatMap((row) => {
    const uscc = normalizeIdentityText(stringValue(row['统一社会信用代码']) ?? '')
    return /^[0-9A-Z]{18}$/.test(uscc) ? [{ row, uscc }] : []
  })
  const candidates = [...new Map(candidateRows.map((item) => [item.uscc, item])).values()]
  const normalizedKnownUscc = normalizeIdentityText(knownUscc ?? '')
  const selected = candidates.find((item) => normalizedKnownUscc && item.uscc === normalizedKnownUscc) ?? (candidates.length === 1 ? candidates[0] : undefined)
  if (!selected) {
    if (exactRows.length > 0 && candidates.length === 0) {
      throw new OpposingCompanyIdentityMismatchError('已找到同名企业，但数据源未返回有效的统一社会信用代码，无法确认唯一主体')
    }
    if (candidates.length > 1) {
      throw new OpposingCompanyIdentityMismatchError('数据源返回多个同名企业，无法自动确认唯一主体，请补充更准确的企业法定全称')
    }
    throw new OpposingCompanyIdentityMismatchError('数据源未找到法定全称完全匹配的企业，请核对企业名称')
  }
  return {
    companyName: stringValue(selected.row['企业名称']) ?? companyName,
    uscc: selected.uscc,
    providerCompanyId: stringValue(selected.row.company_id),
    url: stringValue(selected.row.url),
    exactNameMatched: true,
    usccMatched: true,
  }
}
/**
 * 对手企业研究（doc-heuristics同源：分项数据源状态/部分失败与覆盖报告）。
 * @param params {companyName, uscc?, bindings:{company, caseDetail?}, callTool, signal?, onProgress?, onIdentityResolved?}
 * @returns {version, coverage, identity, profile, litigation, cases, enforcementRecords, defaulterRecords}
 */
export async function runOpposingCompanyResearch(params) {
  const companyName = params.companyName.trim()
  if (!companyName) throw new OpposingCompanyIdentityMismatchError('对方企业分析需要先填写企业法定全称')
  const bindings = params.bindings
  if (!bindings.company) throw new OpposingCompanyResearchNoSourceError()
  const companyBinding = bindings.company
  const source = companyBinding.displayName
  const call = async (binding, tool, args) => {
    assertNotAborted(params.signal)
    const result = await params.callTool(binding, tool, args, params.signal)
    const root = asRecord(result.data)
    if (result.isError || root?.success === false) {
      throw new Error(stringValue(root?.message) ?? result.rawText ?? '数据源返回错误')
    }
    return result.data
  }
  params.onProgress?.({ source, summary: `核验企业主体：${companyName}`, status: 'running' })
  const searchValue = await call(companyBinding, COMPANY_TOOLS.search, { company_name: companyName, top_k: 10 })
  const searchRows = asRecordArray(dataOf(searchValue))
  const identity = resolveOpposingCompanyIdentity(searchRows, companyName, params.uscc)
  const uscc = identity.uscc
  params.onIdentityResolved?.({ companyName: identity.companyName, uscc })
  params.onProgress?.({ source, summary: '企业主体已确认，读取工商与诉讼数据', status: 'done' })
  let profileState = state('not-queried', source)
  let statsState = state('not-queried', source)
  let documentsState = state('not-queried', source)
  let enforcementState = state('not-queried', source)
  let defaulterState = state('not-queried', source)
  const detailState = bindings.caseDetail ? state('not-queried', bindings.caseDetail.displayName) : state('unavailable', '元典·案例文书', '未选择可读取文书详情的数据源')
  let profile = {}
  let statsRow = {}
  let providerDocumentTotal
  let fetchedDocumentCount = 0
  const caseMap = new Map()
  let truncated = false
  try {
    const row = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.profile, { uscc })))
    if (row) {
      profile = parseOpposingCompanyProfile(row)
      profileState = state('available', source)
    } else profileState = state('empty', source)
  } catch (err) {
    profileState = failureState(source, err)
  }
  try {
    statsRow = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.stats, { uscc }))) ?? {}
    statsState = Object.keys(statsRow).length ? state('available', source) : state('empty', source)
  } catch (err) {
    statsState = failureState(source, err)
  }
  try {
    for (let page = 1; page <= DOCUMENT_PAGES; page++) {
      const payload = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.documents, { uscc, page_number: page })))
      if (!payload) continue
      providerDocumentTotal ??= numberValue(payload.total)
      truncated ||= Boolean(payload.has_more)
      const documentRows = asRecordArray(payload.list)
      fetchedDocumentCount += documentRows.length
      for (const row of documentRows) {
        const item = parseOpposingCompanyDocumentSummary(row, identity.companyName, source)
        if (item && !caseMap.has(item.caseNumber)) caseMap.set(item.caseNumber, item)
      }
      if (!payload.has_more) break
    }
    documentsState = caseMap.size ? state('available', source) : state('empty', source)
  } catch (err) {
    documentsState = failureState(source, err)
  }
  let enforcementRecords = []
  try {
    const payload = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.enforcement, { uscc, page_number: 1 })))
    enforcementRecords = asRecordArray(payload?.list).map((row) => {
      const debtor = stringValue(row['被执行人'])
      const targetRole = debtor && normalizeIdentityText(debtor) === normalizeIdentityText(identity.companyName) ? 'debtor' : 'unknown'
      return {
        caseNumber: stringValue(row['案号']),
        court: stringValue(row['执行法院']),
        filingDate: stringValue(row['立案日期']),
        status: stringValue(row['执行状态']),
        amount: stringValue(row['执行标的（元）']),
        targetRole,
        source,
      }
    })
    enforcementState = enforcementRecords.length ? state('available', source) : state('empty', source)
  } catch (err) {
    enforcementState = failureState(source, err)
  }
  let defaulterRecords = []
  try {
    const payload = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.defaulters, { uscc, page_number: 1 })))
    defaulterRecords = asRecordArray(payload?.list).map((row) => ({
      caseNumber: stringValue(row['案号']),
      court: stringValue(row['执行法院'] ?? row['法院']),
      publishDate: stringValue(row['发布日期'] ?? row['立案日期']),
      performance: stringValue(row['履行情况']),
      source,
    }))
    defaulterState = defaulterRecords.length ? state('available', source) : state('empty', source)
  } catch (err) {
    defaulterState = failureState(source, err)
  }
  if (bindings.caseDetail && caseMap.size > 0) {
    params.onProgress?.({ source: bindings.caseDetail.displayName, summary: '核验代表性裁判文书详情', status: 'running' })
    let success = 0
    let lastError
    for (const target of chooseDetailTargets([...caseMap.values()])) {
      if (!target.caseId) continue
      try {
        const detail = await call(bindings.caseDetail, COMPANY_TOOLS.caseDetail, { case_id: target.caseId })
        const merged = mergeDetail(target, detail, identity.companyName)
        if (merged.claimText || merged.defenseText || merged.reasoningText || merged.outcomeText) success += 1
        caseMap.set(target.caseNumber, merged)
      } catch (err) {
        lastError = err
      }
    }
    const detailStateResolved = success > 0 ? state('available', bindings.caseDetail.displayName) : lastError ? failureState(bindings.caseDetail.displayName, lastError) : state('empty', bindings.caseDetail.displayName)
    Object.assign(detailState, detailStateResolved)
    params.onProgress?.({ source: bindings.caseDetail.displayName, summary: `已核验 ${success} 份代表性文书`, status: 'done' })
  }
  const cases = [...caseMap.values()]
  const detailedCaseCount = cases.filter((item) => item.claimText || item.defenseText || item.reasoningText || item.outcomeText).length
  const aggregateTotal = numberValue(statsRow.total)
  return {
    version: 1,
    coverage: {
      companyName: identity.companyName,
      uscc: identity.uscc,
      sources: [...new Set([source, ...(bindings.caseDetail ? [bindings.caseDetail.displayName] : [])])],
      queriedAt: new Date().toISOString(),
      identity: state('available', source),
      profile: profileState,
      litigationStats: statsState,
      litigationDocuments: documentsState,
      caseDetails: detailState,
      enforcement: enforcementState,
      defaulters: defaulterState,
      fetchedDocumentCount,
      fetched: fetchedDocumentCount,
      uniqueDocumentCount: cases.length,
      detailedCaseCount,
      verified: detailedCaseCount,
      omitted: Math.max(0, fetchedDocumentCount - cases.length) + (truncated || (providerDocumentTotal !== undefined && providerDocumentTotal > cases.length) ? 1 : 0),
      truncated: truncated || (providerDocumentTotal !== undefined && providerDocumentTotal > cases.length),
    },
    identity,
    profile,
    litigation: {
      providerAggregateTotal: aggregateTotal,
      providerDocumentTotal,
      roleDistribution: distribution(statsRow['诉讼身份']),
      causeDistribution: distribution(statsRow['案由']),
      documentTypeDistribution: distribution(statsRow['文书种类']),
      yearDistribution: distribution(statsRow['结案年份']),
      regionDistribution: distribution(statsRow['地域']),
    },
    cases,
    enforcementRecords,
    defaulterRecords,
  }
}
