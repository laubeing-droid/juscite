/** Shared constants, errors, institution/cause matchers, Yuandian/Pkulaw parsers, and counsel-side resolvers for research-parties. */
import { normalizeCaseNumber } from '../case-source-guard.js'

export const JUDGE_ADJUDICATING_ROLES = ['审判长', '审判员', '独任审判员', '代理审判员']
export const JUDGE_ROLE_UNSPECIFIED = '审判人员'
export const YUANDIAN_CASE_SLUG = 'yuandian-case'
export const PKULAW_CASE_KEYWORD_SLUG = 'pkulaw-case-keyword'
export const MAX_LOOKBACK_YEARS = 6
export const YUANDIAN_TOP_K = 50
export const PKULAW_PAGE_SIZE = 50
export const MAX_LIST_CALLS = 16
export const MAX_DETAIL_CALLS = 40
export const MAX_SIDE_DETAIL_CALLS = 20
export const MAX_FIRM_CALLS = 6
export const MAX_FIRM_DETAIL_CALLS = 12
export const MAX_BASELINE_CALLS = 6
export const MAX_CAUSE_TOKENS = 2
export const REASONING_BUDGET_CHARS = 700
export const LAYER_LIMITS = { sameCause: 15, counselOverall: 40, firmBaseline: 12 }
export const LAYER_LIMITS_JUDGE = { sameCause: 20, judgeOverall: 40, courtBaseline: 15 }
export const TEXT_BUDGET = { sameCauseOwn: 700, sameCauseReasoning: 500, sameCauseDispute: 250, overallOwn: 500, overallDispute: 200, unknownSide: 300, firmReasoning: 350, outcome: 250 }
const YUANDIAN_CONCURRENCY_BACKOFFS = [4000, 12000, 30000]

export class JudgeResearchNoSourceError extends Error {
  constructor() { super('未连接可用于法官检索的案例数据源，请先在「设置 - 连接器」连接元典·案例文书或北大法宝·案例关键词检索'); this.name = 'JudgeResearchNoSourceError' }
}
export class OpponentResearchNoSourceError extends Error {
  constructor() { super('未连接可用于对手分析的案例数据源，请先在「设置 - 连接器」连接元典·案例文书或北大法宝·案例关键词检索'); this.name = 'OpponentResearchNoSourceError' }
}
export class OpponentResearchMissingFirmError extends Error {
  constructor() { super('请填写律师姓名和律所关键词，如「锦天城」'); this.name = 'OpponentResearchMissingFirmError' }
}
export class OpposingCompanyResearchNoSourceError extends Error {
  constructor() { super('对方企业分析需要元典·企业信息数据源，请先在「设置 - 连接器」连接并授权'); this.name = 'OpposingCompanyResearchNoSourceError' }
}
export class OpposingCompanyIdentityMismatchError extends Error {
  constructor(message) { super(message); this.name = 'OpposingCompanyIdentityMismatchError' }
}

export const isUnauthorizedError = (err) => err?.code === 'MCP_UNAUTHORIZED' || err?.name === 'McpUnauthorizedError'
export const assertNotAborted = (signal) => { if (signal?.aborted) throw new Error('已取消') }
export const normalizeName = (value) => value.replace(/[\s　]/g, '')
export const toYuandianCaseNumber = (raw) => raw.replace(/\(/g, '（').replace(/\)/g, '）')

export function comparableDate(raw) {
  if (!raw) return ''
  const cn = raw.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/)
  if (cn) return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`
  const sep = raw.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/)
  return sep ? `${sep[1]}-${sep[2].padStart(2, '0')}-${sep[3].padStart(2, '0')}` : raw
}

export function joinCause(value) {
  if (Array.isArray(value)) { const items = value.filter((i) => typeof i === 'string' && i.trim().length > 0); return items.length ? items.join('、') : undefined }
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function firstString(value) {
  if (Array.isArray(value)) return value.find((i) => typeof i === 'string' && i.trim().length > 0)?.trim()
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function clip(value, max) {
  if (!value) return undefined
  const trimmed = value.replace(/\s+/g, ' ').trim()
  return !trimmed ? undefined : trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`
}

export function buildYearWindows(years) {
  const current = new Date().getFullYear()
  return Array.from({ length: years }, (_, i) => { const y = current - i; return { label: String(y), start: `${y}-01-01`, end: `${y}-12-31` } })
}

export function extractUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined
  return value.match(/\((https?:\/\/[^)\s]+)\)/)?.[1] ?? value.match(/https?:\/\/\S+/)?.[0]
}

export const isAdjudicatingRole = (role) => Boolean(role && JUDGE_ADJUDICATING_ROLES.includes(role.trim()))
export function classifyDocumentPool(wenshuType) {
  const v = (wenshuType ?? '').trim()
  return v.includes('判决') ? 'judgment' : v.includes('裁定') ? 'ruling' : 'other'
}

const provincePrefix = /^(北京|上海|天津|重庆|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|四川|贵州|云南|陕西|甘肃|青海|台湾|内蒙古|广西|西藏|宁夏|新疆|香港|澳门)(?:壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省|市)?/u
const pieces = (v) => v.normalize('NFKC').toLowerCase().replace(provincePrefix, '$1 ').replace(/([\p{Script=Han}]{2,}?)[省市区县](?=[\p{Script=Han}\s(]|$)/gu, '$1 ').split(/[\s()【】〔〕［］·-]+/u).filter(Boolean)
const branchLocation = (v) => { const n = v.normalize('NFKC'); return n.match(/\(([^()]+)\)(?:律师事务所|律所|分所)?$/u)?.[1] ?? n.match(/(?:律师事务所|律所)\s*([\p{Script=Han}]+?)分所$/u)?.[1] }
const institutionMatches = (parts, inst) => Boolean(inst && parts.length && parts.every((p) => inst.normalize('NFKC').toLowerCase().replace(/\s+/g, '').includes(p)))

export function lawFirmKeywords(value) {
  const parts = pieces(value.trim().replace(/律师事务所|律师所|律所|分所|分办公室/g, ' '))
  const stem = value.normalize('NFKC').replace(/\([^)]*\)/g, ' ').trim().replace(/(?:律师事务所|律师所|律所).*$/u, '').replace(provincePrefix, '').replace(/^[\p{Script=Han}]{2,7}市/u, '')
  const keywords = pieces(stem).sort((a, b) => b.length - a.length)
  return { keyword: parts.length ? (keywords[0] ?? parts[0]) : '', parts, province: value.trim().match(provincePrefix)?.[1], branch: branchLocation(value.trim()) }
}

export function matchesFirm(target, candidate) {
  if (!candidate) return false
  const parts = target.province && target.parts.length > 1 && !provincePrefix.test(candidate) ? target.parts.slice(1) : target.parts
  if (!institutionMatches(parts, candidate)) return false
  const branch = branchLocation(candidate.trim())
  return !target.branch || !branch || institutionMatches(pieces(target.branch), branch)
}

export function courtKeywords(value) {
  const norm = value.trim().normalize('NFKC').replace(/中院/g, '中级人民法院').replace(/高院/g, '高级人民法院')
  const parts = pieces(norm.replace(/人民法院|法院/g, ' ').replace(/(中级|高级)/g, ' $1 '))
  const location = parts.filter((p) => !['中级', '高级', '基层'].includes(p)).at(-1)
  return { query: value.trim().endsWith('人民法院') && !/\s/.test(norm) ? norm : (location ?? norm), parts }
}

export function matchesCourt(target, candidate) {
  if (!candidate) return false
  const compact = pieces(candidate.replace(/人民法院|法院/g, ' ')).join('')
  if (institutionMatches(target.parts, candidate) || institutionMatches(target.parts, compact)) return true
  const [province, ...local] = target.parts
  return !!province && provincePrefix.test(province) && local.length >= 2 && !provincePrefix.test(candidate) && institutionMatches(local, candidate)
}

const CAUSE_SEPARATORS = /[/／、,，;；|｜>＞\s]+/
const CAUSE_SUFFIX = /(纠纷|案件|案)$/
const normalizeCause = (v) => v.replace(/[\s　（）()【】[\]、,，]/g, '')

export function splitCauseTokens(raw) {
  if (!raw) return []
  const out = []
  for (const p of raw.split(CAUSE_SEPARATORS)) { const t = p.trim(); if (t.length >= 2 && !out.includes(t)) out.push(t) }
  return out
}

export const primaryCauseToken = (raw) => splitCauseTokens(raw).sort((a, b) => b.length - a.length)[0]
const tokenMatches = (target, candidate) => {
  const a = normalizeCause(target), b = normalizeCause(candidate)
  if (!a || !b) return false
  if (a.includes(b) || b.includes(a)) return true
  const sa = a.replace(CAUSE_SUFFIX, ''), sb = b.replace(CAUSE_SUFFIX, '')
  return sa.length >= 2 && sb.length >= 2 && (sa.includes(sb) || sb.includes(sa))
}
export const causeMatches = (target, candidate) => Boolean(target && candidate && splitCauseTokens(target).some((t) => tokenMatches(t, candidate)))

export const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
export const rows = (v) => (Array.isArray(v) ? v.filter((i) => i !== null && typeof i === 'object' && !Array.isArray(i)) : [])
const yuandianRow = (r) => ({ ...r, case_number: r.case_number ?? r.ah, court_name: r.court_name ?? r.jbdw, document_type: r.document_type ?? r.wszl, decision_date: r.decision_date ?? r.cprq, cause_of_action: r.cause_of_action ?? r.ay, parties: r.parties ?? r.dsr, court_reasoning: r.court_reasoning ?? r.fxgc, judgment_result: r.judgment_result ?? r.pjjg, applied_laws: r.applied_laws ?? r.yyft, accusation_summary: r.accusation_summary ?? r.ajjbqk_zk, defense_summary: r.defense_summary ?? r.ajjbqk_bh })
const yuandianResult = (root) => object(root.result ?? object(root.data).data ?? root.data ?? root)

export function parseYuandianList(data) {
  const root = object(data), result = yuandianResult(root)
  return { items: rows(result.lst ?? object(root.normalized).items).map(yuandianRow), total: typeof result.total === 'number' ? result.total : undefined }
}

export function parseYuandianDetail(data) {
  const root = object(data), list = rows(object(root.normalized).items ?? object(root.data).data ?? root.data)
  return list[0] ? yuandianRow(list[0]) : null
}

const pkulawRow = (r) => ({ ...r, case_number: r.case_number ?? r.CaseFlag, title: r.title ?? r.Title, last_instance_date: r.last_instance_date ?? r.LastInstanceDate, court: r.court ?? r.Court, category: r.category ?? r.Category, document_attr: r.document_attr ?? r.DocumentAttr, judge: r.judge ?? r.JudgeDic ?? r.Judge, agent: r.agent ?? r.AgentDic, trial_after: r.trial_after ?? r.TrialAfter, plaintiff_claims: r.plaintiff_claims ?? r.PlaintiffClaims, defense_viewpoint: r.defense_viewpoint ?? r.DefenseViewpoint, controversial_focus: r.controversial_focus ?? r.ControversialFocus, identified: r.identified ?? r.Identified, judgment_result: r.judgment_result ?? r.RefereeResult, referee_basis: r.referee_basis ?? r.RefereeBasis, url: object(r.citation).url ?? r.Url })

export function parsePkulawPage(data) {
  const root = object(data), items = rows(root.items ?? root.Data ?? root.data ?? object(root.normalized).items).map(pkulawRow)
  const reported = root.total_count ?? root.Total, total = typeof reported === 'number' ? reported : items.length
  const pageSize = Array.isArray(root.Data) ? 20 : PKULAW_PAGE_SIZE
  const truncated = typeof root.has_more === 'boolean' ? root.has_more || total > items.length : total > items.length || (reported == null && items.length >= pageSize)
  return { items, total, truncated }
}

export async function fetchYuandianOverview(search) {
  const first = parseYuandianList(await search(1))
  if (first.items.length === 50 && first.total !== undefined && first.total > 50 && first.total <= 100) {
    return { items: [...first.items, ...parseYuandianList(await search(2)).items], total: first.total }
  }
  return first
}

export const parseYuandianLawyers = (row) => (Array.isArray(row.lawyer) ? row.lawyer.filter((i) => i && typeof i === 'object').map((i) => ({ name: String(i.name ?? '').trim(), lawFirm: firstString(i.law_firm ?? i.lawFirm) })).filter((i) => i.name) : [])
export const parseYuandianJudges = (row) => (Array.isArray(row.judge) ? row.judge.filter((i) => i && typeof i === 'object').map((i) => ({ role: String(i.role ?? ''), name: String(i.name ?? '') })).filter((i) => i.name) : [])

export function parseAgentDic(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) continue
    const [namePart, firmPart] = item.split('#'), firm = firmPart?.trim() || undefined
    for (const name of (namePart ?? '').split(/[、,，]/)) { const t = name.trim(); if (t) out.push({ name: t, lawFirm: firm }) }
  }
  return out
}

export function yuandianItemToCandidate(item, source, connectorId, llmField) {
  const rawAh = typeof item.case_number === 'string' ? item.case_number.trim() : '', normalized = rawAh ? normalizeCaseNumber(rawAh) : ''
  if (!normalized) return null
  return { caseNumber: normalized, caseNumberRaw: rawAh, yuandianId: typeof item.case_id === 'string' ? item.case_id : undefined, source, connectorId, slug: YUANDIAN_CASE_SLUG, title: typeof item.title === 'string' ? item.title : undefined, judgmentDate: typeof item.decision_date === 'string' ? item.decision_date : undefined, court: typeof item.court_name === 'string' ? item.court_name : undefined, cause: joinCause(item.cause_of_action), documentType: firstString(item.document_type), url: extractUrl(item.url), [llmField]: typeof item.llm_content === 'string' ? item.llm_content : undefined }
}

export function pkulawRowToCandidate(row, source, connectorId, mode) {
  const rawAh = typeof row.case_number === 'string' ? row.case_number.trim() : '', normalized = rawAh ? normalizeCaseNumber(rawAh) : ''
  if (!normalized) return null
  const judgeDic = Array.isArray(row.judge) ? row.judge.filter((i) => typeof i === 'string' && i.trim().length > 0) : mode === 'judge' && typeof row.judge === 'string' && row.judge.trim() ? [row.judge.trim()] : []
  const base = { caseNumber: normalized, caseNumberRaw: rawAh, source, connectorId, slug: PKULAW_CASE_KEYWORD_SLUG, title: typeof row.title === 'string' ? row.title : undefined, judgmentDate: typeof row.last_instance_date === 'string' ? row.last_instance_date : undefined, court: typeof row.court === 'string' ? row.court : undefined, cause: Array.isArray(row.category) && row.category.length ? String(row.category[row.category.length - 1]) : undefined, documentType: firstString(row.document_attr), judges: judgeDic.map((name) => ({ role: JUDGE_ROLE_UNSPECIFIED, name })), outcome: typeof row.judgment_result === 'string' ? row.judgment_result : undefined, statutes: typeof row.referee_basis === 'string' && row.referee_basis.trim() ? [row.referee_basis.trim()] : undefined, url: extractUrl(row.url) }
  if (mode === 'judge') return { ...base, reasoning: typeof row.identified === 'string' ? row.identified : undefined }
  return { ...base, agents: parseAgentDic(row.agent), trialNarrative: typeof row.trial_after === 'string' ? row.trial_after : undefined, claimText: typeof row.plaintiff_claims === 'string' ? row.plaintiff_claims : undefined, defenseText: typeof row.defense_viewpoint === 'string' ? row.defense_viewpoint : undefined, disputeText: typeof row.controversial_focus === 'string' ? row.controversial_focus : undefined, reasoningText: typeof row.identified === 'string' ? row.identified : undefined }
}

export function mergeYuandianDetail(candidate, row) {
  return {
    ...candidate, cause: joinCause(row.cause_of_action) ?? candidate.cause, documentType: firstString(row.document_type) ?? candidate.documentType,
    judgmentDate: typeof row.decision_date === 'string' ? row.decision_date : candidate.judgmentDate, court: typeof row.court_name === 'string' ? row.court_name : candidate.court,
    partySection: typeof row.parties === 'string' ? row.parties : candidate.partySection, claimText: typeof row.accusation_summary === 'string' ? row.accusation_summary : candidate.claimText,
    defenseText: typeof row.defense_summary === 'string' ? row.defense_summary : candidate.defenseText, reasoningText: typeof row.court_reasoning === 'string' ? row.court_reasoning : candidate.reasoningText,
    trialNarrative: typeof row.litigation_record === 'string' ? row.litigation_record : candidate.trialNarrative, disputeText: typeof row.focus === 'string' ? row.focus : candidate.disputeText,
    outcome: typeof row.judgment_result === 'string' ? row.judgment_result : candidate.outcome, statutes: Array.isArray(row.applied_laws) ? row.applied_laws.filter((i) => typeof i === 'string') : candidate.statutes,
    url: extractUrl(row.url) ?? candidate.url, judges: parseYuandianJudges(row).length ? parseYuandianJudges(row) : candidate.judges,
    agents: parseYuandianLawyers(row).length ? parseYuandianLawyers(row) : candidate.agents,
    parsedAgents: extractAgentsFromPartySection(typeof row.parties === 'string' ? row.parties : undefined),
  }
}

const PARTY_ROLE_WORDS = ['原告', '被告', '第三人', '上诉人', '被上诉人', '原审原告', '原审被告', '原审第三人', '申请人', '被申请人', '再审申请人', '被申请人（原审被告）', '申请执行人', '被执行人', '公诉机关', '自诉人', '被告人', '附带民事诉讼原告人', '附带民事诉讼被告人', '反诉原告', '反诉被告', '起诉人', '异议人', '被异议人']
const NARRATIVE_MARKERS = /(辩称|诉称|认为|主张|答辩|向本院|提出|申请|请求|未到庭|经本院|经传唤|陈述)/
const ROLE_LINE = new RegExp(`^\\s*(${PARTY_ROLE_WORDS.join('|')})(（[^）]*）|\\([^)]*\\))?\\s*[：:]`)
const ROLE_LINE_NO_COLON = new RegExp(`^\\s*(${PARTY_ROLE_WORDS.join('|')})(（[^）]*）|\\([^)]*\\))?\\s*(?=[^\\s：:，,。])`)
const AGENT_LINE = /^\s*(?:共同)?(?:委托诉讼代理人|委托代理人|诉讼代理人|指定代理人|法定代理人|辩护人|代理人)\s*(?:[一二三四五六七八九十\d]+)?\s*[：:]?/
const COUNSEL_SIDE_ROLE_MAP = { 原告: 'claimant', 反诉原告: 'claimant', 上诉人: 'claimant', 申请人: 'claimant', 再审申请人: 'claimant', 申请执行人: 'claimant', 起诉人: 'claimant', 公诉机关: 'claimant', 被告: 'respondent', 反诉被告: 'respondent', 被上诉人: 'respondent', 被申请人: 'respondent', 被执行人: 'respondent', 被告人: 'respondent', 原审原告: 'unknown', 原审被告: 'unknown', 第三人: 'unknown' }
const extractAgentNames = (line) => { const b = line.replace(AGENT_LINE, ''); return !b.trim() ? [] : (b.split(/[，,。；;（(]/)[0] ?? '').split(/[、和及]/).map((i) => i.replace(/[\s　]/g, '').trim()).filter(Boolean) }
const matchRoleLine = (line) => ROLE_LINE.exec(line) ?? (line.length <= 120 && !NARRATIVE_MARKERS.test(line) ? ROLE_LINE_NO_COLON.exec(line) : null)
const isAgentLine = (line) => AGENT_LINE.test(line) && (/[：:]/.test(line.slice(0, 12)) || (!NARRATIVE_MARKERS.test(line) && line.length <= 120))
const resolveCounselSideGroup = (role) => (role ? COUNSEL_SIDE_ROLE_MAP[role.replace(/[\s　（(].*$/, '').trim()] ?? 'unknown' : 'unknown')
const resolveCompositeSideGroup = (base, paren) => {
  const bg = resolveCounselSideGroup(base)
  if (!paren) return bg
  const ig = resolveCounselSideGroup(paren.replace(/^[（(]|[）)]$/g, '').trim())
  return bg === 'unknown' || ig === 'unknown' ? bg : bg === ig ? bg : 'unknown'
}
const finalizeSideHits = (hits) => {
  if (!hits.length) return { sideGroup: 'unknown', roles: [] }
  const roles = [...new Set(hits.map((h) => h.role))], groups = new Set(hits.map((h) => h.group))
  if (groups.size > 1) return { sideGroup: 'unknown', roles }
  return hits[0].group === 'unknown' ? { sideGroup: 'unknown', roles, evidence: hits[0].evidence } : { sideGroup: hits[0].group, sideRole: hits[0].role, evidence: hits[0].evidence, roles }
}

export function resolveCounselSide(partySection, counselName) {
  const target = normalizeName(counselName)
  if (!partySection || !target) return { sideGroup: 'unknown', roles: [] }
  let currentRole = null, currentGroup = 'unknown', currentRoleLine = ''
  const hits = []
  for (const line of partySection.split(/\r?\n/)) {
    const rm = matchRoleLine(line)
    if (rm) { currentRole = rm[1] ?? null; currentGroup = resolveCompositeSideGroup(rm[1], rm[2]); currentRoleLine = line.trim(); continue }
    if (!currentRole || !isAgentLine(line)) continue
    if (extractAgentNames(line).some((n) => normalizeName(n) === target)) hits.push({ role: currentRole, group: currentGroup, evidence: `${currentRoleLine}\n${line.trim()}` })
  }
  return finalizeSideHits(hits)
}

export function resolveCounselSideFromTrialNarrative(narrative, counselName) {
  const target = normalizeName(counselName)
  if (!narrative || !target) return { sideGroup: 'unknown', roles: [] }
  const text = narrative.replace(/[\s\t\n　]/g, '')
  const roles = [...text.matchAll(new RegExp(`(${PARTY_ROLE_WORDS.join('|')})(（[^）]*）|\\([^)]*\\))?`, 'g'))].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, role: m[1], paren: m[2] }))
  const agents = [...text.matchAll(/(?:共同)?(?:委托诉讼代理人|委托代理人|诉讼代理人|指定代理人|法定代理人|辩护人|代理人)/g)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }))
  const hits = []
  for (const agent of agents) {
    const role = roles.filter((i) => i.end <= agent.start).pop()
    if (!role || agent.start - role.end > 30 || /[。；]/.test(text.slice(role.end, agent.start))) continue
    let seg = text.slice(agent.end, agent.end + 60)
    const stops = [seg.search(/[，,。；;]/), ...PARTY_ROLE_WORDS.map((w) => seg.indexOf(w))].filter((i) => i >= 0)
    if (stops.length) seg = seg.slice(0, Math.min(...stops))
    const names = seg.replace(/以及|及|和|与/g, '、').split(/[、]/).map((i) => normalizeName(i).replace(/(到庭|出庭|参加了?诉讼|参加庭审|经本院|未到庭|等)[\s\S]*$/, '').replace(/^的/, '')).filter(Boolean)
    if (names.includes(target)) hits.push({ role: role.role, group: resolveCompositeSideGroup(role.role, role.paren), evidence: text.slice(Math.max(0, role.start - 4), Math.min(text.length, agent.end + seg.length + 8)) })
  }
  return finalizeSideHits(hits)
}

export function extractAgentsFromPartySection(partySection) {
  if (!partySection) return []
  const out = [], seen = new Set()
  for (const line of partySection.split(/\r?\n/)) {
    if (!isAgentLine(line)) continue
    const firm = /([一-龥A-Za-z0-9（）()·]{2,40}?律师事务所(?:[一-龥]{2,10}分所)?)/.exec(line)?.[1]
    for (const name of extractAgentNames(line)) {
      const key = `${name}#${firm ?? ''}`
      if (!seen.has(key)) { seen.add(key); out.push(firm ? { name, lawFirm: firm } : { name }) }
    }
  }
  return out
}

export function isPartyOnlyMention(snippet, counselName) {
  const text = snippet ? snippet.replace(/[\s　]/g, '') : '', name = normalizeName(counselName)
  if (!text || !name || !text.includes(name)) return false
  if (new RegExp(`(委托诉讼代理人|委托代理人|诉讼代理人|辩护人|代理人)[：:][^\\n]{0,40}${name}`).test(text)) return false
  return new RegExp(`(${PARTY_ROLE_WORDS.join('|')})[：:]?${name}`).test(text)
}

export function isClerkOnlySignature(signatureText, judgeName) {
  const text = signatureText ? normalizeName(signatureText) : '', name = normalizeName(judgeName)
  if (!text || !name || !new RegExp(`(书记员|代书记员)${name}`).test(text)) return false
  return !new RegExp(`(审判长|审判员|独任审判员|代理审判员|人民陪审员)${name}`).test(text)
}

function sleepWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('已取消'))
    const onAbort = () => { clearTimeout(timer); reject(new Error('已取消')) }
    const timer = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve() }, ms)
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

export async function callResearchToolVia(params, binding, tool, args) {
  const call = () => params.callTool(binding, tool, args, params.signal)
  let result = await call()
  for (const wait of YUANDIAN_CONCURRENCY_BACKOFFS) {
    if (!tool.startsWith('yuandian_') || !result.isError || !result.rawText?.includes('并发数已达到上限')) break
    await sleepWithSignal(wait, params.signal)
    result = await call()
  }
  if (result.isError && result.rawText?.includes('并发数已达到上限')) throw new Error('元典暂时限制查询频率，部分文书未能取回')
  return result
}

export async function collectWindowedCandidates({ bindings, windows, call, remember, slices, scope, onProgress, summaryText, yuandianArgs, pkulawArgs, toYuandian, toPkulaw }) {
  const addSlice = (source, window, total, fetched, truncated) => slices.push({ source, window, ...(scope ? { scope } : {}), total, fetched, truncated })
  for (const binding of bindings) {
    onProgress?.({ source: binding.displayName, summary: summaryText, status: 'running' })
    if (binding.slug === YUANDIAN_CASE_SLUG) {
      const parsed = await fetchYuandianOverview((page) => call(binding, binding.listTool, { ...yuandianArgs, page_number: page, page_size: YUANDIAN_TOP_K }, 'list'))
      for (const item of parsed.items) remember(toYuandian(item, binding))
      addSlice(binding.displayName, '全部年份', parsed.total ?? parsed.items.length, parsed.items.length, (parsed.total ?? 0) > parsed.items.length)
      if ((parsed.total ?? 0) > parsed.items.length) {
        for (const w of windows) {
          const sliced = await call(binding, binding.listTool, { ...yuandianArgs, decision_date_start: w.start, decision_date_end: w.end, top_k: YUANDIAN_TOP_K }, 'list')
          if (!sliced) break
          const sp = parseYuandianList(sliced)
          for (const item of sp.items) remember(toYuandian(item, binding))
          addSlice(binding.displayName, w.label, sp.total ?? sp.items.length, sp.items.length, (sp.total ?? 0) > sp.items.length)
        }
      }
    } else if (binding.slug === PKULAW_CASE_KEYWORD_SLUG) {
      const page = parsePkulawPage(await call(binding, binding.listTool, pkulawArgs, 'list'))
      for (const row of page.items) remember(toPkulaw(row, binding))
      addSlice(binding.displayName, '全部年份', page.total, page.items.length, page.truncated)
      if (page.truncated) {
        for (const w of windows) {
          const sliced = await call(binding, binding.listTool, { ...pkulawArgs, start_last_instance_date: w.start, end_last_instance_date: w.end }, 'list')
          if (!sliced) break
          const sp = parsePkulawPage(sliced)
          for (const row of sp.items) remember(toPkulaw(row, binding))
          addSlice(binding.displayName, w.label, sp.total, sp.items.length, sp.truncated)
        }
      }
    }
    onProgress?.({ source: binding.displayName, summary: `${binding.displayName} 检索完成`, status: 'done' })
  }
}
