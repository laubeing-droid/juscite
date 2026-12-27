/** Pure conflict matching, severity, dedupe, and intake gate rules (from registry.js). */
import { createHash } from 'node:crypto'

export const CONCLUSIONS = ['PENDING', 'SAME_SUBJECT', 'DIFFERENT', 'NEED_INFO']
export const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'BLOCKING']
export const SEVERITY_RANK = { LOW: 0, MEDIUM: 1, HIGH: 2, BLOCKING: 3 }

/** 当事人角色七值（登记面；预检输入只开放前三，见 INPUT_ROLES）。 */
export const ROLES = ['CLIENT', 'OPPOSING_PARTY', 'THIRD_PARTY', 'CO_LITIGANT', 'AGENT', 'WITNESS', 'OTHER']
/** 预检输入角色三选（B1：拟委托方/对方/第三人）。 */
export const INPUT_ROLES = ['CLIENT', 'OPPOSING_PARTY', 'THIRD_PARTY']

/** 命中两条腿（zcode E1）：历史案件当事人 / 在办收案（主仓落地面见头注裁剪）。 */
export const HIT_TYPES = ['HISTORICAL_PARTY', 'IN_PROGRESS_INTAKE']

export const ROLE_LABEL = {
  CLIENT: '委托方', OPPOSING_PARTY: '对方', THIRD_PARTY: '第三人',
  CO_LITIGANT: '共同诉讼人', AGENT: '代理人', WITNESS: '证人', OTHER: '当事人',
}
export const HIT_ROLE_LABEL = {
  CLIENT: '委托方', OPPOSING_PARTY: '对方当事人', THIRD_PARTY: '第三人',
  CO_LITIGANT: '共同诉讼人', AGENT: '代理人', WITNESS: '证人', OTHER: '其他',
}
export const SEVERITY_LABEL = {
  BLOCKING: '重点规避', HIGH: '高风险', MEDIUM: '需核实', LOW: '一般提示',
}
export const SEVERITY_SHORT = { BLOCKING: '阻塞', HIGH: '高', MEDIUM: '中', LOW: '低' }

/** 命中方式三分（E5 预检/弹窗面）。 */
export function matchKindOf(hit) {
  return hit.matchedField === 'idNumber' ? 'id_number'
    : hit.matchLevel === 'EXACT' ? 'name_exact' : 'name_similar'
}
export const MATCH_KIND_LABEL = { name_exact: '名称相同', name_similar: '名称相似', id_number: '证件一致' }

/** 自写文案单源（自动结论/关键报错句——自动结论识别按常量全等比对）。 */
export const AUTO_NOTE_FORMAL = '系统自动标记：登记记录未命中冲突，暂可承接。'
export const AUTO_NOTE_REVIEW = '系统复核检索未命中，仍需结合业务实际自行判断。'
export const AUTO_NOTE_PREFIX = '系统自动标记：'

// ── 名称归一化（C6 保守变换）──
const ORG_SUFFIXES = ['股份有限公司', '有限责任公司', '集团有限公司', '有限公司', '合伙企业', '集团公司', '公司', '集团'] // 长前短后
const BRACKET_PAIRS = [['（', '）'], ['(', ')']]

export function fullToHalf(s) {
  let out = ''
  for (const ch of String(s ?? '')) {
    const code = ch.codePointAt(0) ?? 0
    if (code === 0x3000) out += ' '
    else if (code >= 0xff01 && code <= 0xff5e) out += String.fromCodePoint(code - 0xfee0)
    else out += ch
  }
  return out
}

function stripBracketSegments(s) {
  let out = s
  for (const [open, close] of BRACKET_PAIRS) {
    // 逐对删除成对括号段（含内容）；未闭合的孤立括号不剥（保守）
    let prev
    do {
      prev = out
      const i = out.indexOf(open)
      if (i >= 0) {
        const j = out.indexOf(close, i + open.length)
        if (j >= 0) out = out.slice(0, i) + out.slice(j + close.length)
      }
    } while (out !== prev)
  }
  return out
}

export function normalizeOrgName(s) {
  let out = fullToHalf(String(s ?? '')).replace(/\s+/g, '')
  out = stripBracketSegments(out)
  // 迭代剥组织后缀（长前短后）；尾巴是分公司/分店时停手（独立主体）
  let changed = true
  while (changed) {
    changed = false
    for (const suffix of ORG_SUFFIXES) {
      if (out.length > suffix.length && out.endsWith(suffix)) {
        const head = out.slice(0, out.length - suffix.length)
        if (head.endsWith('分')) continue // 分公司/分店不剥
        out = head
        changed = true
        break
      }
    }
  }
  return out.toLowerCase()
}

/** 去地域前缀核：33 项省/直辖市/自治区/特别行政区前缀（无台湾）；长前优先匹配。 */
export const REGION_PREFIXES = [
  '北京', '天津', '上海', '重庆',
  '河北', '山西', '辽宁', '吉林', '黑龙江', '江苏', '浙江', '安徽', '福建', '江西', '山东',
  '河南', '湖北', '湖南', '广东', '海南', '四川', '贵州', '云南', '陕西', '甘肃', '青海',
  '广西', '内蒙古', '西藏', '宁夏', '新疆',
  '香港', '澳门',
]

function stripRegionPrefix(norm) {
  for (const p of [...REGION_PREFIXES].sort((a, b) => b.length - a.length)) {
    if (norm.startsWith(p)) return norm.slice(p.length)
  }
  return norm
}

/** P12-W11 (A0353): UpstreamVault match_key —— NFKC 归一 + 去标点空白 + 小写（仅作候选级，不覆盖 rawName）。 */
export function matchKey(s) {
  return String(s ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
}

/** P12-W11 (A0353/A0358): 将原名与曾用名逐个转成 matchKey 候选集合（长度 ≥2）。 */
export function nameMatchKeys(rawName, formerNames = []) {
  const keys = new Set()
  const list = [rawName, ...(Array.isArray(formerNames) ? formerNames.slice(0, 10) : [])]
  for (const item of list) {
    const k = matchKey(item)
    if ([...k].length >= 2) keys.add(k)
  }
  return keys
}

/** 探针集（C5）：原名 / 归一核 / 去地域核，各 ≥3 字（按码点计）才收，去重保序。 */
export function buildNameProbes(rawName) {
  const probes = []
  const push = (s) => {
    const t = String(s ?? '').trim()
    if ([...t].length >= 3 && !probes.includes(t)) probes.push(t)
  }
  push(String(rawName ?? ''))
  const norm = normalizeOrgName(rawName)
  if (norm !== probes[0]) push(norm)
  const noRegion = stripRegionPrefix(norm)
  if (noRegion !== norm) push(noRegion)
  for (const k of nameMatchKeys(rawName)) {
    if (!probes.includes(k)) probes.push(k)
  }
  return probes
}

/** 证件号归一（B4）：trim + 大写。 */
export function normalizeIdNumber(s) {
  return String(s ?? '').trim().toUpperCase()
}

/** 证件变体集（C4）：原文（trim）与大写归一去重——命中=任一变体相等。 */
export function idVariants(raw) {
  const t = String(raw ?? '').trim()
  const u = normalizeIdNumber(t)
  return u && u !== t ? [t, u] : t ? [t] : []
}

/** 四级双向匹配分级（C5）：EXACT＞NORMALIZED_EQUAL＞CONTAINS＞NORMALIZED_CONTAINS＞null。 */
export function nameMatchLevel(query, stored) {
  const q = String(query ?? '').trim()
  const s = String(stored ?? '').trim()
  if (!q || !s) return null
  if (q === s) return { level: 'EXACT', ratio: 1 }
  const nq = normalizeOrgName(q)
  const ns = normalizeOrgName(s)
  if (nq && nq === ns) return { level: 'NORMALIZED_EQUAL', ratio: 1 }
  const short = [...q].length <= [...s].length ? q : s
  const long = short === q ? s : q
  if (long.includes(short)) {
    const ratio = [...long].length ? [...short].length / [...long].length : 1
    return { level: 'CONTAINS', ratio }
  }
  if (nq && ns && (ns.includes(nq) || nq.includes(ns))) {
    const nShort = nq.length <= ns.length ? nq : ns
    const nLong = nShort === nq ? ns : nq
    return { level: 'NORMALIZED_CONTAINS', ratio: nLong.length ? nShort.length / nLong.length : 1 }
  }
  return null
}

// ── 严重度（D1-D7）──
export function pickSeverity(queryRole, storedRole) {
  if (queryRole === 'THIRD_PARTY' || storedRole === 'THIRD_PARTY') return 'MEDIUM'
  if (queryRole === 'CLIENT' && storedRole === 'OPPOSING_PARTY') return 'HIGH'
  if (queryRole === 'OPPOSING_PARTY' && storedRole === 'CLIENT') return 'BLOCKING'
  if (queryRole === 'OPPOSING_PARTY' && storedRole === 'OPPOSING_PARTY') return 'LOW'
  if (queryRole === 'CLIENT' && storedRole === 'CLIENT') return 'LOW'
  return 'MEDIUM'
}
/** 证件一致 → 升 1 级，BLOCKING 封顶（D5）。 */
export function bumpForIdMatch(sev) {
  return SEVERITIES[Math.min(SEVERITY_RANK[sev] + 1, SEVERITY_RANK.BLOCKING)] ?? sev
}
/** 归一化命中 → 降 1 级，LOW 地板（D6）。 */
export function downgradeForNormalized(sev) {
  return SEVERITIES[Math.max(SEVERITY_RANK[sev] - 1, SEVERITY_RANK.LOW)] ?? sev
}

/** 名称命中严重度：EXACT 走矩阵；NORMALIZED_EQUAL 矩阵降 1（地板 LOW）；互含恒 LOW。 */
export function severityOfNameHit(level, queryRole, storedRole) {
  if (level === 'EXACT') return pickSeverity(queryRole, storedRole)
  if (level === 'NORMALIZED_EQUAL') return downgradeForNormalized(pickSeverity(queryRole, storedRole))
  return 'LOW'
}

// ── 命中草稿 ──
/** reason 句式（自写；语义结构对齐：命中方式 + 归一/相似标注 + 登记身份）。 */
export function reasonOfHit(hit) {
  const roleText = `该记录登记身份：${ROLE_LABEL[hit.storedRole]}`
  if (hit.matchedField === 'idNumber') return `证件号与登记记录一致；${roleText}。`
  switch (hit.matchLevel) {
    case 'EXACT':
      return `名称完全一致；${roleText}。`
    case 'NORMALIZED_EQUAL':
      return `名称经规范化（全半角/括号/组织后缀）后一致，请人工核对是否同一主体；${roleText}。`
    case 'CONTAINS':
      return hit.matchedRatio < 1
        ? `名称部分相符（相似度 ${Math.round(hit.matchedRatio * 100)}%）；${roleText}。`
        : `名称部分相符；${roleText}。`
    case 'NORMALIZED_CONTAINS':
      return `名称规范化后部分相符，请人工核对；${roleText}。`
    default:
      return `与登记记录相符；${roleText}。`
  }
}

/** 去重键（D8）=[targetId, matchedField, matchedValue, matchedName]：同键只留最高严重度。 */
export function hitDedupeKey(h) {
  return [h.targetId, h.matchedField, h.matchedValue, h.matchedName].join('\u0000')
}
export function dedupeHits(hits) {
  const byKey = new Map()
  for (const h of hits) {
    const key = hitDedupeKey(h)
    const prev = byKey.get(key)
    if (!prev || SEVERITY_RANK[h.severity] > SEVERITY_RANK[prev.severity]) byKey.set(key, h)
  }
  return [...byKey.values()]
}
/** 输出按严重度降序（稳定：同严重度保持插入序）。 */
export function sortHitsDesc(hits) {
  return [...hits].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
}

// ── 检索条件构造（§3.2 buildConflictQueries）──
export function buildConflictQueries(client, parties) {
  const queries = []
  // 委托方缺 Party 行则补（用客户档案补一条委托方查询）
  const hasClientParty = client
    ? parties.some((p) => p.role === 'CLIENT' && p.name.trim() === client.name.trim())
    : false
  if (client && !hasClientParty) {
    queries.push({ role: 'CLIENT', name: client.name.trim(), idNumber: normalizeIdNumber(client.idNumber ?? '') })
  }
  for (const p of parties) {
    const name = String(p.name ?? '').trim()
    if (!name) continue
    queries.push({ role: p.role, name, idNumber: normalizeIdNumber(p.idNumber ?? '') })
  }
  // 同名同角色消并：组内任一带证件则以带证件者为准
  const byRoleName = new Map()
  const order = []
  for (const q of queries) {
    const key = `${q.role}\u0000${q.name}`
    const prev = byRoleName.get(key)
    if (!prev) { byRoleName.set(key, q); order.push(key) }
    else if (!prev.idNumber && q.idNumber) byRoleName.set(key, { ...q })
  }
  return order.map((k) => byRoleName.get(k))
}

export function normalizePrecheckQueries(rows) {
  if (!Array.isArray(rows)) return { queries: [], error: '检索主体须为数组' }
  const queries = []
  for (const row of rows) {
    const name = String(row?.name ?? '').trim()
    const idNumber = normalizeIdNumber(String(row?.idNumber ?? ''))
    if (!name && !idNumber) continue // 空行自动过滤（B7）
    if ([...name].length > 120) return { queries: [], error: '名称不能超过 120 字' }
    if (idNumber.length > 50) return { queries: [], error: '证件号不能超过 50 字符' }
    const role = (String(row?.role ?? '').trim() || 'OPPOSING_PARTY')
    if (!ROLES.includes(role)) return { queries: [], error: `当事人角色不在值域内（实收 ${JSON.stringify(row?.role ?? null)}）` }
    queries.push({ role, name, idNumber })
  }
  if (!queries.length) return { queries: [], error: '请至少填写一个主体的名称或证件号' }
  return { queries, error: null }
}

/** 正式检索入参角色必填（B3：不默认当对方）。 */
export function normalizeFormalQueries(rows) {
  if (!Array.isArray(rows)) return { queries: [], error: '检索主体须为数组' }
  const queries = []
  for (const row of rows) {
    const name = String(row?.name ?? '').trim()
    const idNumber = normalizeIdNumber(String(row?.idNumber ?? ''))
    if (!name && !idNumber) continue
    const role = String(row?.role ?? '').trim()
    if (!ROLES.includes(role)) return { queries: [], error: '正式检索必须包含当事人身份（缺 role）' }
    queries.push({ role, name, idNumber })
  }
  if (!queries.length) return { queries: [], error: '检索主体为空' }
  return { queries, error: null }
}

// ── 指纹（B8/F6）：载荷=固定键序的 JSON 串；哈希在调用侧做（模型层零 node 依赖）。──
export function fingerprintPayload(fields) {
  const keys = Object.keys(fields).sort()
  const parts = keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(fields[k] ?? null)}`)
  return `{${parts.join(',')}}`
}
export const FORMAL_FINGERPRINT_FIELDS = ['queries', 'category', 'serviceScope', 'firstProcedureType', 'ourStanding', 'businessType']
export const MATTER_REVIEW_FINGERPRINT_FIELDS = ['queries', 'category', 'serviceScope', 'procedures', 'scopes']

/** 当场重跑命中集比对（G2/H4）：键集合差异——返回新增键（旧集中没有的）。 */
export function newHitKeys(previous, current) {
  const prevKeys = new Set(previous.map(hitDedupeKey))
  return current.map(hitDedupeKey).filter((k) => !prevKeys.has(k))
}

/** 命中是否含高风险/阻塞（F5：有 HIGH/BLOCKING 时 DIFFERENT 必填备注）。 */
export function hasHighOrBlocking(hits) {
  return hits.some((h) => SEVERITY_RANK[h.severity] >= SEVERITY_RANK.HIGH)
}

/** H5 写路径硬门禁判定核（对拍 32）。 */
export function reviewGateOutcome(input) {
  if (!input.hasRecord || !input.fingerprintCurrent) return 'STALE'
  if (input.conclusion !== 'DIFFERENT') return 'NOT_PASSED'
  if (input.newHitCount > 0) return 'NEW_HITS'
  return 'ok'
}

// ══ 实体无关核（zcode 对拍 r9 补齐件）：判定核先行落位，收案/审批实体接入时
// 同位接线不重写。报错文案一律接线侧自写。══

export const APPROVAL_ROLE_LABEL = {
  CLIENT: '委托方', OPPOSING_PARTY: '对方', THIRD_PARTY: '第三人',
  CO_LITIGANT: '共同诉讼人', AGENT: '代理人', WITNESS: '证人', OTHER: '其他',
}

export function matchKindOfApproval(hit) {
  if (hit.matchedField === 'idNumber') return 'id_number'
  if (hit.matchedField !== 'name' || !String(hit.matchedName ?? '').trim() || !String(hit.matchedValue ?? '').trim()) return 'other'
  return hit.matchLevel === 'EXACT' && (hit.matchedRatio === null || hit.matchedRatio === 1) ? 'name_exact' : 'name_similar'
}
export const APPROVAL_MATCH_KIND_LABEL = {
  name_exact: '名称相同', name_similar: '名称相似', id_number: '证件一致', other: '其他历史匹配',
}

/** F10 覆盖比对核：当前权威重派条件 vs 存档检索条件。 */
export function conflictQueryCoverage(currentQueries, storedQueries) {
  const key = (q) => JSON.stringify([q.role, String(q.name ?? '').trim(), String(q.idNumber ?? '').trim()])
  const stored = new Set(storedQueries.map(key))
  const missing = currentQueries
    .filter((q) => !stored.has(key(q)))
    .map((q) => `${ROLE_LABEL[q.role] ?? q.role}·${String(q.name).trim()}${q.idNumber ? `（证件尾号 ${q.idNumber.slice(-4)}）` : ''}`)
  return {
    ok: currentQueries.length > 0 && missing.length === 0,
    incomplete: currentQueries.length > 0 && storedQueries.length === 0,
    missing,
  }
}

/** G2 送审闸判定核（五查次序）。 */
export function intakeSubmitGateOutcome(input) {
  if (!input.hasCheck) return 'NO_CHECK'
  if (!input.fingerprintCurrent) return 'STALE'
  if (input.requireConclusion && input.conclusion !== 'DIFFERENT') return 'NOT_DIFFERENT'
  if (input.requireConclusion && input.hasHits && !input.noteNonEmpty) return 'NOTE_REQUIRED'
  if (input.changedHitCount > 0) return 'NEW_HITS'
  return 'ok'
}

/** G2 当场重跑严格比对（键+严重度+reason 三元签名）。 */
export function rerunChangedCount(previous, current) {
  const sig = (h) => `${hitDedupeKey(h)}\u0000${h.severity}\u0000${h.reason ?? ''}`
  const prior = new Set(previous.map(sig))
  return current.filter((h) => !prior.has(sig(h))).length
}

/** F7 送审冻结（conclude 侧闸）。 */
export function intakeFrozenForConclusion(intakeState) {
  return intakeState === 'PENDING_CONFIRMATION'
}

/** G4 转案内容闸判定核（八条次序）。 */
export function intakeConvertGateOutcome(input) {
  if (input.queryCount === 0) return 'NO_PARTIES'
  if (!input.hasCheck) return 'NO_CHECK'
  if (!input.coverage.ok) return 'COVERAGE_MISSING'
  if (input.conclusion === 'PENDING') return 'PENDING'
  if (input.conclusion === 'NEED_INFO') return 'NEED_INFO'
  if (input.conclusion === 'SAME_SUBJECT') return 'SAME_SUBJECT'
  if (input.conclusion !== 'DIFFERENT') return 'ABNORMAL'
  if (input.hasHighOrBlocking && !input.noteNonEmpty) return 'NOTE_REQUIRED'
  return 'ok'
}

