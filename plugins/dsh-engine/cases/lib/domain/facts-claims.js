/**
 * P09-W51（A0798/A0794）：事实底稿判断三标、决定性要件≤2、三栏主图输入矩阵与 FactsService。
 * 只读现 cases 同库 case_fact_sheets，不复制正文、不另建事实库；颜色只作视觉标记，不证事实。
 */
import { NamedApiError, missing } from '../shared.js'
import { checkFacts } from './facts-checks.js'
import {
  CLAIM_DIRECTIONS, CLAIM_STANCES, CONFIDENCE_LEVELS, CONFIDENCE_TIERS,
  DECISIVE_LIMIT, TIER_VISUAL, claimBool, claimStr, loadSheet,
} from './facts-store.js'

const SRC_DEFAULT = { claim: '起诉状', response: '答辩状', counter: '代理意见', second: '质证意见' }
const CARD_BLANKS = new Set(['—', '', '（无书面记载）'])
const RESPONSE_CLASSES = ['否认', '权利障碍', '权利消灭', '权利受制抗辩权']
const PROSPECTS = ['低', '中', '高', '存疑', '待定']

function sortActiveFacts(input) {
  return (Array.isArray(input) ? input : input?.facts ?? [])
    .filter((f) => f && !f.deleted)
    .map((f, i) => ({ f, i }))
    .sort((a, b) => ((a.f.displayOrder ?? a.i + 1) - (b.f.displayOrder ?? b.i + 1)) || (a.i - b.i))
    .map(({ f }) => f)
}

/** 单条判断规范化：三标 + 来源引用逐条输出；缺省一律明确 unknown，不编造。 */
export function normalizeClaim(fact) {
  const f = fact || {}
  const fid = String(f.fid ?? '')
  const tier = CONFIDENCE_TIERS.includes(f.confidenceTier) ? f.confidenceTier : 'unknown'
  const visual = TIER_VISUAL[tier] || TIER_VISUAL.unknown
  const sourceRef = typeof f.sourceRef === 'string' ? f.sourceRef.trim() : ''
  return {
    claimId: `claim:${fid}`, fid,
    item: typeof f.item === 'string' ? f.item : '',
    group: claimStr(f.group, 80) || claimStr(f.issue, 80) || '未分组',
    stance: CLAIM_STANCES.includes(f.stance) ? f.stance : 'unknown',
    confidenceTier: tier, sourceRef,
    direction: CLAIM_DIRECTIONS.includes(f.direction) ? f.direction : 'unknown',
    amountClass: claimStr(f.amountClass, 80) || 'unknown',
    dateClass: claimStr(f.dateClass, 80) || claimStr(f.dateCertainty, 40) || 'unknown',
    confLaw: CONFIDENCE_LEVELS.includes(f.confLaw) ? f.confLaw : 'unknown',
    confEvid: CONFIDENCE_LEVELS.includes(f.confEvid) ? f.confEvid : 'unknown',
    decisive: claimBool(f.decisive), sourceGap: !sourceRef,
    visual: {
      color: visual.color, sourceCardType: visual.sourceCardType, provesFact: false,
      effect: 'visual-marker-only',
      note: '颜色只作视觉标记，不标事实已证；法律判断来源/置信由人核，未确认不出胜率或确定结论',
    },
  }
}

/** 列出底稿判断（只读同一份 facts 数组；不复制正文）。 */
export function listClaims(input, options = {}) {
  let claims = sortActiveFacts(input).map(normalizeClaim)
  const only = options.only ?? options.claimId
  if (only) {
    const key = String(only)
    claims = claims.filter((c) => c.claimId === key || c.fid === key.replace(/^claim:/, ''))
  }
  const groups = new Map()
  for (const c of claims) {
    if (!groups.has(c.group)) groups.set(c.group, { group: c.group, total: 0, decisive: 0, decisiveIds: [], claimIds: [] })
    const g = groups.get(c.group)
    g.total += 1
    g.claimIds.push(c.claimId)
    if (c.decisive) { g.decisive += 1; g.decisiveIds.push(c.claimId) }
  }
  const groupRows = [...groups.values()].map((g) => ({
    ...g, limit: DECISIVE_LIMIT, over: g.decisive > DECISIVE_LIMIT,
    color: g.decisive > DECISIVE_LIMIT ? '#991B1B' : '#4B5563',
  }))
  const violations = groupRows.filter((g) => g.over).map((g) => ({
    code: 'decisive_limit_exceeded', group: g.group, decisive: g.decisive, limit: DECISIVE_LIMIT, ids: g.decisiveIds,
    message: `分组「${g.group}」决定性要件 ${g.decisive} 条 > ${DECISIVE_LIMIT}（${g.decisiveIds.join('、')}）：具名拒绝出图，`
      + `请律师先裁剪到至多 ${DECISIVE_LIMIT} 项（不静默截断）。`,
  }))
  const excluded = claims.filter((c) => c.sourceGap).map((c) => ({
    claimId: c.claimId, fid: c.fid, item: c.item, reason: 'source_missing',
    message: `判断 ${c.claimId} 缺来源引用，不上图；请在底稿对应行补来源引用（底稿行已标缺口）`,
  }))
  return { claims, groups: groupRows, violations, excluded }
}

function claimElementEmphasis(el, cb) {
  const dependent = (cb.norm_type === '辅助规范' || String(cb.concurrence || '').includes('不独立存在'))
    && el.independent_defense !== true
  return el.dispute === '有争议待证' && el.burden === '提出请求的一方'
    && ['低', '存疑'].includes(el.prospect) && !dependent
}

function buildClaimBasisSpec(raw) {
  return {
    basis: claimStr(raw.basis, 200) || '（待律师补：请求权基础）',
    norm_type: ['主要规范', '辅助规范'].includes(raw.normType) ? raw.normType : '主要规范',
    verify: claimStr(raw.verify, 80) || '【待核验】',
    concurrence: claimStr(raw.concurrence, 120) || '无竞合',
    recharacterization_risk: claimStr(raw.recharacterizationRisk, 200) || '（待律师填：法院另作定性的风险）',
  }
}

function buildUnderlyingElement(c, raw, id) {
  const burden = c.stance === 'claim' ? '提出请求的一方' : c.stance === 'defend' ? '抗辩的一方' : 'unknown'
  const prospect = PROSPECTS.includes(raw.prospect) ? raw.prospect
    : c.confidenceTier === 'critical' ? '低' : c.confidenceTier === 'normal' ? '中'
      : c.confidenceTier === 'context' ? '高' : '待定'
  const text = typeof raw.text === 'string' ? raw.text : ''
  const fallback = text || c.item || c.fid
  return {
    id, name: c.item || c.fid, layer: claimStr(raw.layer, 40) || '显性要件',
    kind: claimStr(raw.kind, 40) || '权利发生', burden, standard: claimStr(raw.standard, 80) || '高度盖然性',
    dispute: raw.dispute === '无争议' ? '无争议' : '有争议待证',
    facts: typeof raw.facts === 'string' && raw.facts.trim() ? raw.facts : fallback,
    claim: typeof raw.claim === 'string' && raw.claim.trim() ? raw.claim : fallback,
    response: typeof raw.response === 'string' && raw.response ? raw.response : '—',
    response_class: RESPONSE_CLASSES.includes(raw.responseClass) ? raw.responseClass : '—',
    counter: typeof raw.counter === 'string' && raw.counter ? raw.counter : '—',
    second: typeof raw.second === 'string' && raw.second ? raw.second : '—',
    second_class: RESPONSE_CLASSES.includes(raw.secondClass) ? raw.secondClass : '—',
    st_plaintiff: claimStr(raw.stPlaintiff, 60) || '—', st_defendant: claimStr(raw.stDefendant, 60) || '—',
    st_replik: claimStr(raw.stReplik, 60) || '—', st_duplik: claimStr(raw.stDuplik, 60) || '—',
    gap: claimStr(raw.gap, 60) || '—', self_defeat: claimStr(raw.selfDefeat, 60) || '—',
    triage: claimStr(raw.triage, 80) || '—', issue_kind: claimStr(raw.issueKind, 60) || '—',
    evidence: claimStr(raw.evidence, 120) || '—', prospect, decisive: c.decisive ? '是' : '否',
    conf_law: c.confLaw, conf_evid: c.confEvid, source: c.sourceRef || 'unknown',
    todo: claimStr(raw.todo, 200) || (c.decisive ? '待律师补：待补材料与核验' : '—'),
    figure_ref: claimStr(raw.figureRef, 80) || '',
    court_standard: claimStr(raw.courtStandard, 600) || '（待律师填：法院审理标准）',
    direction: c.direction,
    burden_conclusion: claimStr(raw.burdenConclusion, 400)
      || (c.decisive ? '该要件事实若维持真伪不明，由负客观证明责任的一方就此承担不利后果（请律师确认负担方）。' : ''),
    independent_defense: raw.independentDefense === true,
    ...(raw.src && typeof raw.src === 'object' ? { src: raw.src } : {}),
  }
}

function buildUnderlyingPart(pNo, group, members, rawByFid, track, emphasis, usedDocs, blankDocs) {
  const part = { label: `P${pNo}·${group}`, track: track || '本诉', summary: '', claim_bases: [] }
  const cbMap = new Map()
  let eNo = 0
  for (const c of members) {
    eNo += 1
    const raw = rawByFid.get(c.fid) || {}
    const id = `P${pNo}-${eNo}`
    const cbSpec = buildClaimBasisSpec(raw)
    const cbKey = JSON.stringify(cbSpec)
    if (!cbMap.has(cbKey)) {
      const cb = { ...cbSpec, elements: [] }
      cbMap.set(cbKey, cb)
      part.claim_bases.push(cb)
    }
    const cb = cbMap.get(cbKey)
    const el = buildUnderlyingElement(c, raw, id)
    cb.elements.push(el)
    emphasis[id] = claimElementEmphasis(el, cb)
    for (const key of ['claim', 'response', 'counter', 'second']) {
      const srcName = (raw.src && typeof raw.src === 'object' && raw.src[key]) || SRC_DEFAULT[key]
      if (CARD_BLANKS.has(String(el[key] ?? '').trim())) blankDocs.add(srcName)
      else usedDocs.add(srcName)
    }
  }
  return part
}

/** 事实底稿判断 → to_figure 输入矩阵（同 check_claims/casefile 骨架）。 */
export function underlying(input, options = {}) {
  const facts = sortActiveFacts(input)
  const list = listClaims({ facts }, options)
  if (list.violations.length) {
    const first = list.violations[0]
    throw new NamedApiError('decisive_limit_exceeded', first.message, 400, { violation: first, violations: list.violations })
  }
  const rawByFid = new Map(facts.map((f) => [f.fid, f]))
  const included = list.claims.filter((c) => !c.sourceGap)
  const grouped = new Map()
  for (const c of included) {
    if (!grouped.has(c.group)) grouped.set(c.group, [])
    grouped.get(c.group).push(c)
  }
  const parts = [], emphasis = {}, usedDocs = new Set(), blankDocs = new Set()
  let pNo = 0
  for (const [group, members] of grouped) {
    pNo += 1
    parts.push(buildUnderlyingPart(pNo, group, members, rawByFid, options.track, emphasis, usedDocs, blankDocs))
  }
  const scattered = Object.values(emphasis).filter(Boolean).length > DECISIVE_LIMIT
  const obtained = Array.isArray(options.scope?.obtained) ? options.scope.obtained : [...usedDocs]
  const notObtained = Array.isArray(options.scope?.not_obtained) ? options.scope.not_obtained : [...blankDocs].filter((n) => !usedDocs.has(n))
  const stanceVotes = included.map((c) => c.stance)
  const caseStance = options.stance || (stanceVotes.filter((s) => s === 'defend').length > stanceVotes.filter((s) => s === 'claim').length ? '被告向' : '原告向')
  return {
    case: {
      title: '庭审对抗分析表　·　' + (options.caseTitle || `${options.caseId || '未命名案件'} 事实底稿对抗推演`),
      triage: options.triage || '（待律师填：初步研判）', stance: caseStance,
      procedural: {
        jurisdiction: options.procedural?.jurisdiction || '（待律师填：管辖审查）',
        parties: options.procedural?.parties || '（待律师填：主体审查）',
        res_judicata: options.procedural?.res_judicata || '（待律师填：重复起诉审查）',
      },
    },
    claims: [], parts,
    scope: { obtained, not_obtained: notObtained, maturity: ['L0', 'L1', 'L2', 'L3'].includes(options.maturity) ? options.maturity : 'L2', note: '' },
    emphasis, scattered,
    meta: {
      schema: 'trial-confrontation/underlying@1', caseId: options.caseId ?? null,
      included: included.map((c) => c.claimId), excluded: list.excluded,
      groups: list.groups, note: '颜色只作视觉标记，不证事实；图不替代律师判断，未确认不出胜率或确定结论。',
    },
  }
}

/** P09-W51：事实底稿判断服务（复用 registry.cases.db 同库 case_fact_sheets，不另建库）。 */
export class FactsService {
  constructor(registry, db = registry.cases.db) {
    this.registry = registry
    this.db = db
    this.closed = false
  }
  close() { this.closed = true }
  assertOpen() { if (this.closed) throw new NamedApiError('facts_service_closed', '事实底稿服务已关闭', 503) }
  sheet(caseId) { this.assertOpen(); return loadSheet(this.db, caseId) }
  revision(caseId) { return this.sheet(caseId).revision }
  claimsFor(caseId, options = {}) {
    const sheet = this.sheet(caseId)
    const payload = { facts: sheet.payload.facts }
    const list = listClaims(payload, options)
    let trialInput = null, rejection = null
    if (list.violations.length) {
      rejection = { code: 'decisive_limit_exceeded', message: list.violations[0].message, violations: list.violations }
    } else {
      try { trialInput = underlying(payload, { caseId, ...options }) }
      catch (error) { rejection = { code: error.code || 'trial_input_failed', message: error.message } }
    }
    return { revision: sheet.revision, ...list, trialInput, rejection, checkFacts: checkFacts(payload.facts, options) }
  }
  claim(caseId, claimId) {
    const sheet = this.sheet(caseId)
    const key = String(claimId ?? '')
    const fact = (sheet.payload.facts ?? []).find((f) => !f.deleted && (f.fid === key || `claim:${f.fid}` === key))
    if (!fact) throw missing(`判断不存在：${key}`)
    return normalizeClaim(fact)
  }
  underlying(caseId, options = {}) {
    const sheet = this.sheet(caseId)
    return underlying({ facts: sheet.payload.facts }, { caseId, ...options })
  }
}

export function createFactsService(registry, db) {
  return new FactsService(registry, db)
}
