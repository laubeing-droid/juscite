/**
 * Juscite cases — Registry face（#124 案件域搬迁批1b；主-5 小木作搬迁序列）。
 *
 * 自 runtime 过渡件搬迁进本包的功能点（承接面；runtime 对应路由行随之退役）：
 *   - 案件主档（原 runtime 模块 juscite.cases.registry，M01/M02：CRUD/detail
 *     聚合/summary·strategies·risk 三域/parties/stages/notes/conflicts + B4
 *     后续 8 通道[import 家族/default-folder/autofill/analyze/recognize-contract
 *     数据面/ai-requests 台账] + 批5-02 W5 准入 manifest 子资源，36 通道）；
 *   - 客户名册（原 runtime 模块 juscite.clients.book，M03：CRUD/案件软引用/
 *     删除保护，5 通道）；
 *   - 利冲判定核（原 runtime 纯模型文件 cases-conflict-model.ts，批7-06 zcode
 *     语义移植——纯函数逐个对应移植，导出名不变，probe 可对表）。
 *
 * 路由形状（DSH 神似化约束）：G2 connection exact 闭集 GET/HEAD/POST、无路径
 * 参数 → 原 PATCH/DELETE/:id 形状按 upstream 本包动词路由形态改写（body/query
 * 传 id）；响应 JSON 逐字段保持 runtime 版。33 条 exact 路由清单见
 * mountRegistryFace 内注册段注释。
 *
 * 存储复用 runtime 既有库文件（零数据迁移）：
 *   `<JUSCITE_DATA_DIR>/modules/juscite.cases.registry.db`（+案件文件区
 *   `<JUSCITE_DATA_DIR>/modules/juscite.cases.registry/cases/`）
 *   `<JUSCITE_DATA_DIR>/modules/juscite.clients.book.db`
 * 定位链 = config.casesDb/caseRoot/clientsDb > env JUSCITE_CASES_REGISTRY_DB/
 * JUSCITE_CASES_REGISTRY_ROOT/JUSCITE_CLIENTS_BOOK_DB > JUSCITE_DATA_DIR 派生
 * （serve-entry 装配前注入 runtime dataDir）；全链无着落 = 挂载期具名抛错
 * （不静默开第二份数据面）。DB 驱动 = node:sqlite（证据面 #124 批1a 同款）。
 *
 * 审计随迁：case.importFolder / case.create / case.manifest.set 三事件落
 * cases 库内 audit_events 表（只追加；与证据面 audit-events 只读面共用读出口，
 * 两库账合并倒序返回）；M19 链不再收案件域事件 = 具名记账（非静默）。
 *
 * 跨模块软引用（原 runtime 宿主装配回调）随搬迁**包内化**：
 *   - clientNames（conflict 名册源）= 本包 clients store 直读；
 *   - clientOfCase（detail client 域）= 本包 clients store 按名匹配；
 *   - caseRefsByClientName（clients 删除保护/detail caseIds）= 本包 cases
 *     store 直查——原两段式接线不再需要。
 * detail 聚合 tasks 域 = 读面回环（JUSCITE_RUNTIME_URL env，#122 步6 同名注入
 * 面；缺省/失败 = tasks:[] + pending 具名，不冒充；日程待办域搬迁 2026-11-25
 * 起上游 = butler 插件承接面 /api/juscite-butler/tasks?caseId=）；
 * evidence 域 = 本包证据面 store 直读（原 runtime 聚合的 pending 域转正）；
 * schedule 域仍无 caseId 维度（具名 pending 维持）。
 *
 * 模型工具零新增：cases 域三工具（list_cases/get_case/check_party_conflict）
 * 仍在 runtime firstparty 面（执行路径重锚 plugin-api 分派行）。
 *
 * 来源：产品仓 juscite plugins/dsh-engine/cases/registry.js（absorb 副本基线，自家代码 modify_existing）；
 * P13-W18 改了什么：mountRegistryFace 内新增局部 normalizeEmailHint/contactDuplicateHit/
 * contactDuplicateError，并在 /clients POST 与 /clients/update 分支 clients.create/update
 * 调用前插入邮箱重复 409 闸（contact_duplicate_hint，不去点不自动合并）；/clients/delete、
 * /clients/cases 与其余路由不改。
 * P13-W17 改了什么：K0461 回收站——构造函数补 cases.deleted_at/deleted_from_status 两列，
 * 新增 softDelete/restore/purge 三方法，list/search 默认滤软删（includeDeleted 显式放开），
 * /cases/delete 改软删（返回 {trashed,id,deletedAt}，原六表外引用检查移入 purge），新增
 * /cases/trash、/cases/restore、/cases/purge 路由；K0171 组合建档 createBundle + /cases/bundle
 * 路由；K0172 updateParty + /parties/update 路由；K0173（主审改口 2026-12-10：并入 P07-W01
 * notes 主档，不动 notes.js）——构造函数新建 case_note_versions/case_note_materials 两表，
 * 新增 /notes/save-version、/notes/item、/notes/materials 三路由；A0213 字段级审计——新增
 * 导出纯函数 auditSummary/caseFieldDiff（语义移植 law-review-local app/core/audit_trail.py:19-60，
 * MIT，登记见 plugins/dsh-engine/PROVENANCE.md），update/setField 零变化不记事件不升版本、
 * 有变化一动作一事件（case.field-update）。
 *
 * @module juscite-registry
 */
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  lstatSync, openSync, closeSync, unlinkSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, relative, sep, isAbsolute, join, parse as parsePath, resolve } from 'node:path'
import { createCaseAccess } from './access.js'
import { DatabaseSync } from 'node:sqlite'

export { NamedApiError } from './index.js'
import { NamedApiError } from './index.js'
import { CASE_COLUMNS, requireCalendarDate, caseBelongsToWorkspace } from './workbench.js'
import { legacyTextToJson } from './upstream/case-notes-engine/shared/noteProjection.shared.js'
import { NoteApiError } from './upstream/case-notes-engine/main/services/noteApiError.shared.js'
// P13-W52（C014）：派生产物陈旧标记——静态六条规则纯匹配（本地 ruleVersion，不接云同步）。
import { checkStale, RULE_VERSION } from './upstream/stale-case-rules/stale-rules.js'
// P03-W13（A0587）：案件工作区 AGENTS.md 待办块同步走 butler 现有 syncCaseWorkspaceTodos
// ——cases 建案/改名处经 businessRequest 触发但ler /tasks/workspace-sync（附属面
// fail-silent，不阻断建案/改名主操作；待办清单以 butler 库为准，cases 不直读别家主库）。
import { businessRequest } from './leads.js'

/** P07-W01：旧纯文本正文 → 富文本 doc JSON（迁移/旧入口写路径共用同一转换）。 */
function noteSpaceLegacyTextToJson(text) {
  return legacyTextToJson(text)
}

// ===========================================================================
// 利冲判定核（原 runtime cases-conflict-model.ts 语义移植；纯函数零依赖零时钟，
// 导出名与原文件逐一对应——probe-b7-06 移植测试场景逐针可对表）
// ===========================================================================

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

// ===========================================================================
// 存储（原 runtime CasesRegistryStore / ClientsBookStore 语义移植）
// ===========================================================================

const CASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** 案件文件区四子目录（ensureCaseDir 与 createFromFolder 扫描 skipDirs 共用）。 */
const CASE_DIR_SUBDIRS = ['documents', 'evidence', 'notes', 'outputs']

// ---------------------------------------------------------------------------
// P03-W13（A0587）案件盘上工作区元数据：case.yaml 首次生成与显式导出、AGENTS.md
// 产品块（四目录说明）首次生成。母本 ResearchRef dist-electron/workspace.js 的
// buildCaseYaml/buildAgentsMd 只取「首次生成与导出模板」职责（原默认覆盖语义不搬）；
// 标量值统一 JSON.stringify（JSON 字符串=合法 YAML 标量：冒号/多行/中文/引号不破坏
// YAML，ID/案件库仍是唯一事实源，yaml 是便携快照）。已有文件一律不覆盖手工内容；
// 显式 exportCaseMeta 才刷新 case.yaml。登记见 plugins/dsh-engine/PROVENANCE.md 本包节。
// ---------------------------------------------------------------------------

/** 按 cases 主档字段组装 case.yaml 文本（闭集字段；未登记写空串，值=JSON 字符串标量）。 */
export function caseYamlText(meta) {
  const fields = [
    ['id', meta.id ?? ''],
    ['title', meta.title ?? ''],
    ['case_no', meta.caseNo ?? ''],
    ['party', meta.party ?? ''],
    ['owner', meta.owner ?? ''],
    ['stage', meta.stage ?? ''],
  ]
  return `${fields.map(([key, value]) => `${key}: ${JSON.stringify(String(value ?? ''))}`).join('\n')}\n`
}

/** AGENTS.md 初始内容：产品块=四目录约定 + 『## 待办』标记块（与 butler
 * syncCaseWorkspaceTodos 的 owned-block 边界一致；正文其余部分留给用户）。 */
export function agentsMdText(title) {
  return `# ${title}\n\n## 工作区约定\n\n- documents/ 存放成文文书（docx/pdf 导出物）\n- evidence/ 存放证据材料原件副本\n- notes/ 存放 AI 与律师的工作笔记（Markdown）\n- outputs/ 存放智能体产出（分析、检索报告等）\n\n## 待办\n\n- （暂无待办）\n`
}

/**
 * 目录首次创建时生成 case.yaml / AGENTS.md；已存在文件不覆盖（手工内容不动）。
 * @param {string} caseDir - 案件文件区目录（绝对路径）。
 * @param {{ id?: string, title?: string, caseNo?: string, party?: string, owner?: string, stage?: string }} meta
 * @returns {{ caseYamlPath: string, agentsMdPath: string, created: string[] }}
 */
export function ensureCaseMeta(caseDir, meta = {}) {
  const caseYamlPath = join(caseDir, 'case.yaml')
  const agentsMdPath = join(caseDir, 'AGENTS.md')
  const created = []
  if (!existsSync(caseYamlPath)) {
    writeFileSync(caseYamlPath, caseYamlText(meta), 'utf8')
    created.push('case.yaml')
  }
  if (!existsSync(agentsMdPath)) {
    writeFileSync(agentsMdPath, agentsMdText(meta.title ?? ''), 'utf8')
    created.push('AGENTS.md')
  }
  return { caseYamlPath, agentsMdPath, created }
}

/** 显式导出：无条件用当前主档字段刷新 case.yaml（AGENTS.md 不动——手工内容保护）。 */
export function exportCaseMeta(caseDir, meta = {}) {
  const caseYamlPath = join(caseDir, 'case.yaml')
  writeFileSync(caseYamlPath, caseYamlText(meta), 'utf8')
  return { ok: true, caseYamlPath }
}

/** 原 PARSEABLE_EXTS：可解析文档扩展名白名单。 */
const PARSEABLE_EXTS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt']

/** 原 MAX_FILES / MAX_FILE_BYTES：扫描上限（超出具名 warning 不抛）。 */
const IMPORT_MAX_FILES = 100
const IMPORT_MAX_FILE_BYTES = 20 * 1024 * 1024

const SHA256_RE = /^[0-9a-f]{64}$/

/** manifest sources 闭字段校验（恰四键，越界 400 具名；返回深拷贝）。 */
function validateManifestSources(sources) {
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new NamedApiError('validation_error', 'manifest needs a non-empty sources array')
  }
  const out = []
  for (const raw of sources) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new NamedApiError('validation_error', 'manifest source must be an object')
    }
    const keys = Object.keys(raw).sort()
    if (keys.join(',') !== 'mediaType,name,pages,sha256') {
      throw new NamedApiError('validation_error', `manifest source fields not closed (need exactly {name, sha256, pages, mediaType}; got ${keys.join(', ')})`)
    }
    if (typeof raw.name !== 'string' || !raw.name.trim()) {
      throw new NamedApiError('validation_error', 'manifest source name must be a non-empty string')
    }
    if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) {
      throw new NamedApiError('validation_error', 'manifest source sha256 must be 64 lowercase hex chars')
    }
    if (typeof raw.pages !== 'number' || !Number.isInteger(raw.pages) || raw.pages <= 0) {
      throw new NamedApiError('validation_error', 'manifest source pages must be a positive integer')
    }
    if (typeof raw.mediaType !== 'string' || !raw.mediaType.trim()) {
      throw new NamedApiError('validation_error', 'manifest source mediaType must be a non-empty string')
    }
    out.push({ name: raw.name, sha256: raw.sha256, pages: raw.pages, mediaType: raw.mediaType })
  }
  return out
}

/** canonical JSON（键排序、无空白——manifest_hash 自密封的可重算序列化形态）。 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}

function clampLimit(raw, dflt) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return dflt
  return Math.min(Math.floor(n), 500)
}

// ===========================================================================
// P13-W17 A0213 字段级审计（语义移植 law-review-local app/core/audit_trail.py:19-60，
// MIT；纯函数零副作用，导出供探针对表。登记见 plugins/dsh-engine/PROVENANCE.md）
// ===========================================================================

/** 审计摘要：字符串按码点截断（>200 码点取前 200 加「…」，emoji 不劈半）；
 * number/boolean/null 原值返回（数字不截成字符串）；undefined → null；
 * 其他（对象/数组）JSON.stringify 后同规则截断。 */
export function auditSummary(value) {
  const clip = (text) => ([...text].length > 200 ? [...text].slice(0, 200).join('') + '…' : text)
  if (typeof value === 'string') return clip(value)
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (value === undefined) return null
  return clip(JSON.stringify(value))
}

/** 字段级前后值 diff：fields 逐键 isDeepStrictEqual 比较，不同者收
 * {field: {before: auditSummary(before[field]), after: auditSummary(after[field])}}；
 * 全等返回 {}（调用方零变化不记事件不升版本）。 */
export function caseFieldDiff(before, after, fields) {
  const changed = {}
  for (const field of fields) {
    if (!isDeepStrictEqual(before[field], after[field])) {
      changed[field] = { before: auditSummary(before[field]), after: auditSummary(after[field]) }
    }
  }
  return changed
}

export function rowToCase(r) {
  return {
    id: r.id, title: r.title, caseNo: r.case_no, party: r.party, owner: r.owner,
    stage: r.stage, summary: r.summary, strategies: r.strategies, risk: r.risk,
    revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at,
    ...Object.fromEntries(Object.keys(CASE_COLUMNS).map((key) => [key, r[key]])),
    // P12-W07 A0501：lifecycle 三态与 case_status 业务状态分开两列体系。
    lifecycle: r.lifecycle || 'active',
    archivedAt: r.archived_at ?? null,
    trashedAt: r.trashed_at ?? null,
    purgeAfter: r.purge_after ?? null,
    previousStatus: r.previous_status || '',
    // P12-W11 A0401：法院主数据引用与名称快照（不改写历史快照）。
    court_id: r.court_id || '',
    court_name_snapshot: r.court_name_snapshot || '',
    court_legacy_text: r.court_legacy_text || '',
    closureFee:{id:r.closure_fee_id||'',sync:r.closure_fee_sync||'',error:r.closure_fee_error||''},
  }
}
function rowToParty(r) {
  return { id: r.id, caseId: r.case_id, name: r.name, role: r.role, clientName: r.client_name, clientId: r.client_id || '', createdAt: r.created_at }
}
function rowToStage(r) {
  return {
    id: r.id, caseId: r.case_id, name: r.name,
    status: r.status === 'done' ? 'done' : 'open',
    dueDate: r.due_date, completedAt: r.completed_at, createdAt: r.created_at,
    position:r.position??0,templateKey:r.template_key||null,
  }
}
function rowToConflict(r) {
  // hit_detail 由 checkConflict 写入（合法 JSON）；空值=旧简版行（升级前落账）。
  const hitDetail = r.hit_detail ? JSON.parse(r.hit_detail) : null
  return {
    id: r.id, queryName: r.query_name, hitParty: r.hit_party, hitCaseId: r.hit_case_id,
    hitSource: r.hit_source, status: r.status === 'resolved' ? 'resolved' : 'open',
    createdAt: r.created_at, resolvedAt: r.resolved_at, hitDetail,
  }
}
function rowToAiRequest(r) {
  return {
    id: r.id,
    // P13-W52（U0367）：审查工具台账行（review_memo_start/classify_rows/refine）同面可读，kind 不再并成 autoFill。
    kind: (r.kind === 'autoFill' || r.kind === 'analyzeImportFolder' || ['recognizeContract','reaggregate','case_profile_extract','review_memo_start','classify_rows','refine'].includes(r.kind) ? r.kind : 'autoFill'),
    caseId: r.case_id, targetPath: r.target_path,
    status: r.status === 'bridge_missing' || r.status === 'running' || r.status === 'done' || ['error','failed','aborted','stale','reviewed'].includes(r.status) ? r.status : 'pending',
    errorCode: r.error_code,
    result: r.result ? JSON.parse(r.result) : null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  }
}
function rowToClient(r) {
  return { id: r.id, name: r.name, contact: r.contact, note: r.note, profile: JSON.parse(r.profile_json || '{}'), revision: r.revision ?? 1, createdAt: r.created_at, updatedAt: r.updated_at }
}

export const CLIENT_PROFILE_FIELDS = [
  {key:'entityType',label:'主体类型',options:{unknown:'未登记',person:'自然人',company:'公司',sole_trader:'个体工商户',organization:'其他组织'}},
  {key:'category',label:'档案类别',options:{unknown:'未分类',litigation:'诉讼主体',nonlit:'非诉客户',institution:'机关与单位',supplier:'供应商',other:'其他联系人'}},
  {key:'nationality',label:'国籍类别',options:{unknown:'未登记',china:'中国',foreign:'其他国家或地区'}},
  ...[['nationalityName','国家或地区名称'],['idType','证件类型'],['idNumber','证件号码'],['creditCode','统一社会信用代码'],
    ['representativeName','代表人姓名'],['representativeIdNumber','代表人证件号码'],['phone','联系电话'],['email','电子邮箱'],['address','住所或联系地址'],['registeredAddress','注册地'],
    ['contactPerson','联系人员'],['contactPhone','联系人员电话'],['organization','工作单位'],['department','部门'],['position','职务'],
    ['industry','行业'],['products','服务或产品'],['scale','规模'],['regions','经营地域'],['regulation','适用监管'],
    ['riskPosture','风险偏好'],['keyIssues','关键问题'],['keyContact','具名联系人'],['city','城市'],['country','国家'],['regNo','注册号'],['website','网站'],['workspaceId','所属工作区']].map(([key,label])=>({key,label})),
  {key:'representativeRole',label:'代表人身份',options:{unknown:'未登记',legal_representative:'法定代表人',operator:'经营者',person_in_charge:'负责人'}},
  {key:'supplier',label:'供应商角色',options:{'':'未设置','否':'否',supplier:'supplier'}},
]
export function validateClientProfile(input) {
  if(!input||typeof input!=='object'||Array.isArray(input))throw new NamedApiError('validation_error','当事人档案须为资料对象')
  const result={}
  for(const [key,value]of Object.entries(input)){
    if(key==='formerNames'){
      if(!Array.isArray(value)||value.some(v=>typeof v!=='string'))throw new NamedApiError('validation_error','formerNames 须为文本数组')
      result.formerNames=[...new Set(value.map(v=>v.trim()).filter(Boolean))].slice(0,10)
      continue
    }
    if(key==='relatedNames'){
      if(!Array.isArray(value)||value.some(v=>typeof v!=='string'))throw new NamedApiError('validation_error','relatedNames 须为文本数组')
      result.relatedNames=[...new Set(value.map(v=>v.trim()).filter(Boolean))].slice(0,20)
      continue
    }
    if(key==='meta'){
      if(!value||typeof value!=='object'||Array.isArray(value))throw new NamedApiError('validation_error','profile.meta 须为对象')
      const cleanedMeta={}
      for(const [mk,mv]of Object.entries(value)){
        if(!mv||typeof mv!=='object'||Array.isArray(mv))continue
        cleanedMeta[mk]={source:String(mv.source??'').trim(),verifiedOn:String(mv.verifiedOn??'').trim()}
      }
      result.meta=cleanedMeta
      continue
    }
    const field=CLIENT_PROFILE_FIELDS.find(item=>item.key===key)
    if(!field||typeof value!=='string')throw new NamedApiError('validation_error',`档案字段${key}无效`)
    if(field.options&&!Object.hasOwn(field.options,value))throw new NamedApiError('validation_error',`${field.label}无效`)
    // 允许长 TLD 邮箱（如 @firm.consulting / @firm.lawyer），不做 2-4 位 TLD 上限限制
    if(key==='email'&&value.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim()))throw new NamedApiError('validation_error','电子邮箱格式无效')
    result[key]=value.trim()
  }
  return result
}

/** 原 importKindFor：扩展名 → 证据 kind。 */
function importKindFor(name) {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (ext === 'pdf') return 'pdf'
  if (ext === 'doc' || ext === 'docx') return 'doc'
  if (ext === 'xls' || ext === 'xlsx') return 'xls'
  return 'plain'
}

/** 原 resolveImportSource 语义对齐：trim → 绝对路径 → 非盘符根 → 存在且目录。 */
function resolveImportSource(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) throw new NamedApiError('validation_error', '缺少文件夹路径（folderPath 必填）')
  if (!isAbsolute(value)) throw new NamedApiError('validation_error', '材料来源必须是绝对路径')
  const resolved = resolve(value)
  if (process.platform==='win32'&&(!/^[a-z]:[\\/]/i.test(value)||resolved.startsWith('\\\\')))throw new NamedApiError('validation_error','只接受本机盘符目录')
  if (resolved === parsePath(resolved).root) throw new NamedApiError('validation_error', '材料来源不能选择盘符根目录')
  let isDir = false
  try { isDir = statSync(resolved).isDirectory() } catch (error) {
    if(['EACCES','EPERM'].includes(error.code))throw new NamedApiError('forbidden','无权访问所选目录，文件数量未知',403)
  }
  if (!isDir) throw new NamedApiError('validation_error', `材料来源文件夹不存在: ${resolved}`)
  return resolved
}

/** 原 resolveContractSource 语义对齐（#17 from-path 闸）。 */
function resolveContractSource(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) throw new NamedApiError('validation_error', '未选择委托合同（filePath 必填；文件框原语属壳侧 host.file-dialog）')
  if (!isAbsolute(value)) throw new NamedApiError('validation_error', '委托合同路径必须是绝对路径')
  const resolved = resolve(value)
  let size = -1
  let isFile = false
  try {
    const st = statSync(resolved)
    isFile = st.isFile()
    size = st.size
  } catch { isFile = false }
  if (!isFile) throw new NamedApiError('validation_error', '委托合同文件不存在')
  const ext = (resolved.split('.').pop() ?? '').toLowerCase()
  if (!PARSEABLE_EXTS.includes(ext)) {
    throw new NamedApiError('validation_error', '暂不支持该合同格式，请选择 PDF、Word、Excel 或 TXT 文件')
  }
  if (size > IMPORT_MAX_FILE_BYTES) throw new NamedApiError('validation_error', '委托合同不能超过 20MB')
  return resolved
}

// Import only root + first subdirectory. Count deeper and hidden names without reading content.
const changedFolder=()=>new NamedApiError('conflict','目录内容或案件已变化，请重新预览。已入案的原件保留。',409)
const hashImport=bytes=>createHash('sha256').update(bytes).digest('hex')
function importRows(items) {
  const skipped=items.filter(r=>r.status==='skipped'),failed=items.filter(r=>r.status==='failed')
  const remaining=skipped.filter(r=>r.reason==='batch_limit').length
  const unknown=failed.filter(r=>r.unknown).length
  const warnings=[]
  if(remaining)warnings.push('文件数超过 '+IMPORT_MAX_FILES+' 个，本批最多导入 100 个，另有 '+remaining+' 个待续批')
  for(const r of items)if(r.reason==='oversize')warnings.push('「'+r.path+'」超过 20MB（20 MiB），已跳过')
  if(failed.length)warnings.push('有 '+failed.length+' 项失败，其中 '+unknown+' 处无法枚举，内部数量未知')
  return {items,total:items.length,skipped,failed,remaining,unknown,warnings}
}
function scanImportFolder(root,skipDirs) {
  const items=[],skip=new Set(skipDirs),stack=[{dir:root,depth:1}]
  const failure=(path,error,unknown)=>items.push({path,status:'failed',reason:unknown?'unlisted':'unreadable',error:error.code||error.message,unknown})
  while(stack.length){
    const {dir,depth,reason}=stack.pop()
    let names
    try{
      if(lstatSync(dir).isSymbolicLink()||realpathSync(dir)!==dir)throw changedFolder()
      names=readdirSync(dir).sort()
    }catch(e){failure(relative(root,dir)||'.',e,true);continue}
    for(const name of names){
      const src=join(dir,name),path=relative(root,src)
      const ignored=reason||(name.startsWith('.')?'hidden':depth>=3?'depth':null)
      const ignore=why=>items.push({path,status:'skipped',reason:why,depth})
      let unknown=true
      try{
        const stat=lstatSync(src)
        unknown=stat.isDirectory()
        if(stat.isSymbolicLink()){ignore('link');continue}
        if(stat.isDirectory()){
          if(realpathSync(src)!==src){ignore('link');continue}
          stack.push({dir:src,depth:depth+1,reason:ignored||(skip.has(name)?'reserved':null)})
          continue
        }
        if(ignored){ignore(ignored);continue}
        if(!stat.isFile()||!PARSEABLE_EXTS.includes((name.split('.').pop()??'').toLowerCase())){ignore('unsupported');continue}
        if(stat.size>IMPORT_MAX_FILE_BYTES){ignore('oversize');continue}
        if(realpathSync(src)!==src){ignore('link');continue}
        const bytes=readFileSync(src)
        if(bytes.length>IMPORT_MAX_FILE_BYTES){ignore('oversize');continue}
        items.push({path,depth,bytes:bytes.length,hash:hashImport(bytes)})
      }catch(e){failure(path,e,unknown)}
    }
  }
  return items
}

/** 路径守卫（原 pathGuard.assertSafeCaseId 同语义）。 */
export function assertSafeCaseId(id) {
  if (typeof id !== 'string' || !CASE_ID_RE.test(id)) {
    throw new NamedApiError('validation_error', `case id must match ${String(CASE_ID_RE)} (path-guard; got ${JSON.stringify(id)})`)
  }
  return id
}

/** 案件主档（库与文件区唯一写者；原 CasesRegistryStore 语义移植）。 */
export class CasesRegistryStore {
  constructor(dbPath, caseRoot) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA busy_timeout = 4000')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        case_no TEXT,
        party TEXT,
        owner TEXT,
        stage TEXT NOT NULL DEFAULT 'intake',
        summary TEXT,
        strategies TEXT,
        risk TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_parties (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        client_name TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_stage_events (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        due_date TEXT,
        completed_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_notes (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conflict_checks (
        id TEXT PRIMARY KEY,
        query_name TEXT NOT NULL,
        hit_party TEXT,
        hit_case_id TEXT,
        hit_source TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        created_at INTEGER NOT NULL,
        resolved_at INTEGER,
        hit_detail TEXT
      );
      CREATE TABLE IF NOT EXISTS case_ai_requests (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        case_id TEXT,
        target_path TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        error_code TEXT,
        result TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_material_manifests (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL UNIQUE,
        manifest_json TEXT NOT NULL,
        manifest_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_contract_terms (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        request_id TEXT NOT NULL DEFAULT '',
        source_path TEXT NOT NULL DEFAULT '',
        source_sha256 TEXT NOT NULL DEFAULT '',
        source_revision TEXT NOT NULL DEFAULT '',
        party_name TEXT NOT NULL DEFAULT '',
        parties_json TEXT NOT NULL DEFAULT '[]',
        signed_on TEXT NOT NULL DEFAULT '',
        amount_cents TEXT NOT NULL DEFAULT '',
        currency TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        fields_json TEXT NOT NULL DEFAULT '{}',
        source_refs_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS case_contract_terms_source ON case_contract_terms(case_id, source_sha256);
      CREATE TABLE IF NOT EXISTS case_threads(
        id INTEGER PRIMARY KEY AUTOINCREMENT,thread_id TEXT NOT NULL,case_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'case',title TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(thread_id,case_id)
      );
      CREATE TABLE IF NOT EXISTS case_audit_actors(event_id TEXT PRIMARY KEY,principal TEXT);
      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        subject TEXT,
        payload_json TEXT,
        created_at INTEGER NOT NULL
      );
    `)
    // 批7-06 判定核升级：存量库补 hit_detail 列（升级前旧简版行保持 NULL）。
    {
      const cols = this.db.prepare('PRAGMA table_info(conflict_checks)').all()
      if (!cols.some((c) => c.name === 'hit_detail')) {
        this.db.exec('ALTER TABLE conflict_checks ADD COLUMN hit_detail TEXT')
      }
    }
    if (!this.db.prepare('PRAGMA table_info(cases)').all().some((c) => c.name === 'revision')) {
      this.db.exec('ALTER TABLE cases ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
    }
    const caseColumns = new Set(this.db.prepare('PRAGMA table_info(cases)').all().map((c) => c.name))
    if(!this.db.prepare('PRAGMA table_info(case_parties)').all().some(column=>column.name==='client_id'))this.db.exec("ALTER TABLE case_parties ADD COLUMN client_id TEXT NOT NULL DEFAULT ''")
    for (const [column, type] of Object.entries(CASE_COLUMNS)) {
      if (!caseColumns.has(column)) this.db.exec(`ALTER TABLE cases ADD COLUMN ${column} ${type}`)
    }
    for(const column of ['closure_fee_id','closure_fee_sync','closure_fee_error'])if(!caseColumns.has(column))this.db.exec(`ALTER TABLE cases ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`)
    // P13-W17 K0461 回收站两列：ISO 日期字符串，空串=未删。
    for(const column of ['deleted_at','deleted_from_status'])if(!caseColumns.has(column))this.db.exec(`ALTER TABLE cases ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`)
    // P12-W07 A0501：lifecycle 三态（active|archived|trash）与 purge_after 五列，沿缺列即 ALTER 迁移。
    for (const [column, ddl] of Object.entries({
      lifecycle: "TEXT NOT NULL DEFAULT 'active'",
      archived_at: 'INTEGER',
      trashed_at: 'INTEGER',
      purge_after: 'INTEGER',
      previous_status: "TEXT NOT NULL DEFAULT ''",
    })) if (!caseColumns.has(column)) this.db.exec(`ALTER TABLE cases ADD COLUMN ${column} ${ddl}`)
    // P12-W52 A0616：可选恢复目录绑定列（reconnectCaseDirectory）。
    if (!caseColumns.has('recovery_dir')) this.db.exec('ALTER TABLE cases ADD COLUMN recovery_dir TEXT')
    // P13-W17 K0173（主审改口 2026-12-10）：日志版本与材料账落本库两张新表
    //（不改 cases/notes.js、不动 notes 主档表结构；解绑只删本表行，不动证据面）。
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS case_note_versions (
        note_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        body TEXT NOT NULL,
        edited_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_note_materials (
        note_id TEXT NOT NULL,
        material_id TEXT NOT NULL,
        bound_at INTEGER NOT NULL
      );
    `)
    const stageColumns=new Set(this.db.prepare('PRAGMA table_info(case_stage_events)').all().map(column=>column.name))
    if(!stageColumns.has('position'))this.db.exec('ALTER TABLE case_stage_events ADD COLUMN position INTEGER NOT NULL DEFAULT 0')
    if(!stageColumns.has('template_key'))this.db.exec("ALTER TABLE case_stage_events ADD COLUMN template_key TEXT NOT NULL DEFAULT ''")
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS case_stage_template_unique ON case_stage_events(case_id,template_key) WHERE template_key<>''")
    this.db.exec('CREATE TABLE IF NOT EXISTS case_import_batches(token TEXT PRIMARY KEY,actor TEXT,source TEXT,mode TEXT,case_id TEXT,digest TEXT,previous TEXT,saved TEXT,response TEXT); CREATE INDEX IF NOT EXISTS case_import_source ON case_import_batches(actor,source,mode)')
    this.caseRoot = caseRoot ?? null
    this.evidenceStore = null
    this.caseFolders = null
  }

  // ---- 案件 CRUD ----

  create(input) {
    const now = Date.now()
    if (this.access?.team && !this.access.state()?.creating) throw new NamedApiError('forbidden','须经团队注册后建案',403)
    const id = this.access?.state()?.creating ?? input.id ?? `case_${randomUUID()}`
    this.db
      .prepare(
        `INSERT INTO cases (id, title, case_no, party, owner, stage, summary, strategies, risk, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      )
      .run(id, input.title, input.caseNo ?? null, input.party ?? null, input.owner ?? null, input.stage ?? 'intake', now, now)
    this.access?.created(id)
    this.ensureCaseDir(id)
    // P07-W01：notes 主档挂载后随建案生成案件笔记本（nb_<caseId>，kind='case'）
    if (this.notesStore?.onCaseCreated) this.notesStore.onCaseCreated(id, input.title)
    return this.get(id)
  }

  /** P13-W17 K0171 组合建档：案件+当事人+首条办案笔记一次提交；校验先行（事务外），
   * 失败零残留。P07-W01 起 addNote 经 notesStore 写主档，其内部自带 BEGIN IMMEDIATE，
   * 与外层手工事务同连接互斥（嵌套 BEGIN 报错）——故案件+当事人一组事务，firstNote
   * 随后经 notesStore 独立事务写入，笔记失败时补偿移除本组，保持「任一步失败零残留」
   * 的验收语义。 */
  createBundle(input) {
    if (typeof input?.title !== 'string' || !input.title.trim()) {
      throw new NamedApiError('validation_error', 'case needs a non-empty string title')
    }
    if (!Array.isArray(input.parties)) throw new NamedApiError('validation_error', 'bundle parties must be an array')
    for (const party of input.parties) {
      if (!party || typeof party !== 'object' || typeof party.name !== 'string' || !party.name.trim()) {
        throw new NamedApiError('validation_error', 'bundle party needs a non-empty string name')
      }
      if (!ROLES.includes(party.role)) throw new NamedApiError('validation_error', 'bundle party role 无效')
      if (party.clientId !== undefined && typeof party.clientId !== 'string') {
        throw new NamedApiError('validation_error', 'bundle party clientId must be a string')
      }
    }
    if (input.firstNote !== undefined && typeof input.firstNote !== 'string') {
      throw new NamedApiError('validation_error', 'bundle firstNote must be a string')
    }
    this.db.exec('BEGIN IMMEDIATE')
    let created
    try {
      created = this.create({ title: input.title })
      for (const party of input.parties) {
        this.addParty({ caseId: created.id, name: party.name, role: party.role, ...(party.clientId ? { clientId: party.clientId } : {}) })
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    if (input.firstNote !== undefined) {
      try {
        this.addNote({ caseId: created.id, body: input.firstNote })
      } catch (error) {
        this.remove(created.id)
        throw error
      }
    }
    this.appendAudit('case.bundle.create', created.id, { parties: input.parties.length, note: input.firstNote !== undefined })
    return this.detail(created.id, {})
  }

  get(id) {
    if (this.access && !this.access.visible(id)) return undefined
    const r = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
    return r ? rowToCase(r) : undefined
  }

  list(opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    if (this.access?.team) return this.db.prepare("SELECT * FROM cases WHERE deleted_at='' ORDER BY created_at DESC,id").all()
      .filter(row=>this.access.visible(row.id)).slice(0,limit).map(rowToCase)
    // P13-W17 K0461：默认滤软删；includeDeleted 显式放开（回收站读面走 /cases/trash 专用路由）。
    const rows = opts.includeDeleted
      ? this.db.prepare('SELECT * FROM cases ORDER BY created_at DESC, id LIMIT ?').all(limit)
      : this.db.prepare("SELECT * FROM cases WHERE deleted_at='' ORDER BY created_at DESC, id LIMIT ?").all(limit)
    return rows.map(rowToCase)
  }

  /** cases:search：title/case_no/party 子串匹配（LIKE 转义 % _）。P13-W17 K0461：默认滤软删。
   * P13-W21（K0475）：opts.all=true 时返回权限过滤后的全部匹配（供 /cases/search 权限过滤后分页、真实 total）。 */
  search(query, opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    const all = opts.all === true
    const like = `%${query.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
    const rows = this.db
      .prepare(
        `SELECT * FROM cases
         WHERE ${opts.includeDeleted ? '' : "deleted_at='' AND "}(title LIKE ? ESCAPE '\\' OR case_no LIKE ? ESCAPE '\\' OR party LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC, id LIMIT ?`,
      )
      .all(like, like, like, all || this.access?.team ? -1 : limit)
    const visible = rows.filter(row=>!this.access||this.access.visible(row.id))
    return (all ? visible : visible.slice(0, limit)).map(rowToCase)
  }

  update(id, patch, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const cur = this.get(id)
      if (!cur) return undefined
      // P13-W17 A0213 字段级审计：先比对实际变更键（本写路径可写的全部字段）；
      // 零变化不执行 UPDATE（不升业务版本）不记事件；有变化一动作一事件带 before/after 与新 revision。
      // 名单用 rowToCase 驼峰键（case_no 列名在该返回形状下恒 undefined，按驼峰才能真实比对）。
      const next = {
        title: patch.title ?? cur.title,
        caseNo: patch.caseNo !== undefined ? patch.caseNo : cur.caseNo,
        party: patch.party !== undefined ? patch.party : cur.party,
        owner: patch.owner !== undefined ? patch.owner : cur.owner,
        stage: patch.stage ?? cur.stage,
      }
      const changed = caseFieldDiff(cur, next, ['title', 'caseNo', 'party', 'owner', 'stage'])
      if (!Object.keys(changed).length) return cur
      this.db
        .prepare('UPDATE cases SET title = ?, case_no = ?, party = ?, owner = ?, stage = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
        .run(next.title, next.caseNo, next.party, next.owner, next.stage, Date.now(), id)
      const saved = this.get(id)
      this.appendAudit('case.field-update', id, { changed, revision: saved.revision })
      return saved
    })
  }

  /** #161: compare and write share the SQLite writer lock; stale writes change nothing.
   * P07-W02（主审改口 2026-12-14）：允许嵌套——已在事务内时用 SAVEPOINT，使「采纳/写入/
   * 审计」可在同一事务内完成并在任一环节失败时整体回滚；顶层调用语义不变。 */
  mutateCase(id, expectedRevision, write) {
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) {
      throw new NamedApiError('invalid_request', 'expectedRevision 必须是正整数')
    }
    const nested = this.db.isTransaction === true
    if (nested) this.db.exec('SAVEPOINT case_mutate')
    else this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.get(id)
      if (current && expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new NamedApiError('revision_conflict', '案件已被另一窗口修改，请刷新后核对再保存。', 409, {
          ok: false, error: '案件版本冲突', conflict: { current: current.revision, submitted: expectedRevision },
        })
      }
      const result = write()
      if (nested) this.db.exec('RELEASE case_mutate')
      else this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (nested) {
        try { this.db.exec('ROLLBACK TO case_mutate; RELEASE case_mutate') } catch { /* 已由外层回滚 */ }
      } else {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }

  /** 删除案件 + 联动删子表 + 删案件文件区（路径守卫先行；事务=node:sqlite exec
   * BEGIN/COMMIT 手工等价，原 better-sqlite3 .transaction 同语义）。
   * P07-W01：默认「删除案件与笔记」——同事务清本案 notes 主档（含边表/FTS/KB 台账）
   * 与旧 case_notes 迁移行；显式保留动作走 keepNotes（先把本案笔记本转自定义本、
   * notes.case_id 解除后删案，笔记全库保留、失效材料链接诚实置断）。 */
  remove(id, options = {}) {
    const cur = this.get(id)
    if (!cur) return false
    const hasNotes = Boolean(this.notesStore) && Boolean(
      this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notebooks'").get(),
    )
    if (options.keepNotes && hasNotes) {
      // 显式『保留笔记移除案件』：本案笔记本转自定义本（命名带案名，解除 caseId），
      // notes.case_id 置 NULL、原材料定位断链保 raw；旧迁移行同步解除案件关联。
      this.db.exec('BEGIN')
      try {
        const notebook = this.db.prepare('SELECT id, name FROM notebooks WHERE case_id = ?').get(id)
        const keptName = `${cur.title}（笔记）`
        if (notebook) {
          this.db.prepare("UPDATE notebooks SET kind = 'custom', case_id = NULL, name = ?, updated_at = ? WHERE id = ?")
            .run(keptName, Date.now(), notebook.id)
          this.db.prepare("UPDATE note_links_v2 SET target_note_id = NULL, status = 'broken', resolved_at = NULL WHERE target_note_id IN (SELECT id FROM notes WHERE case_id = ?)").run(id)
          this.db.prepare('UPDATE notes SET case_id = NULL, source_json = ? WHERE case_id = ?')
            .run(JSON.stringify({ unavailable: '原案件已删除', removedAt: Date.now() }), id)
        }
        this.db.prepare('DELETE FROM cases WHERE id = ?').run(id)
        this.db.prepare('DELETE FROM case_parties WHERE case_id = ?').run(id)
        this.db.prepare('DELETE FROM case_stage_events WHERE case_id = ?').run(id)
        this.db.prepare('DELETE FROM case_notes WHERE case_id = ?').run(id)
        for(const row of this.db.prepare('SELECT id,hit_detail FROM conflict_checks WHERE hit_case_id=?').all(id))if(!row.hit_detail||JSON.parse(row.hit_detail).detailed!==true)this.db.prepare('DELETE FROM conflict_checks WHERE id=?').run(row.id)
        this.db.prepare('DELETE FROM case_material_manifests WHERE case_id = ?').run(id)
        this.db.exec('COMMIT')
      } catch (err) {
        try { this.db.exec('ROLLBACK') } catch { /* 已回滚/未开事务 */ }
        throw err
      }
      this.removeCaseDir(id)
      return true
    }
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM cases WHERE id = ?').run(id)
      this.db.prepare('DELETE FROM case_parties WHERE case_id = ?').run(id)
      this.db.prepare('DELETE FROM case_stage_events WHERE case_id = ?').run(id)
      this.db.prepare('DELETE FROM case_notes WHERE case_id = ?').run(id)
      if (hasNotes) {
        // 默认删除意图：本案笔记主档/边表/FTS/KB 台账与案同事务清空（无孤儿笔记）
        const notesToRemove = this.db.prepare(`
          SELECT n.id, n.case_id FROM notes n LEFT JOIN notebooks b ON b.id = n.notebook_id
          WHERE n.case_id = ? OR b.case_id = ?
        `).all(id, id)
        if (notesToRemove.some((row) => row.case_id !== null && row.case_id !== id)) {
          throw new NamedApiError('conflict', '案本含其他案件的笔记，请移出后再清除案件', 409)
        }
        const noteIds = notesToRemove.map((row) => row.id)
        if (noteIds.length) {
          const marks = noteIds.map(() => '?').join(',')
          this.db.prepare(`DELETE FROM note_kb_imports WHERE note_id IN (${marks})`).run(...noteIds)
          this.db.prepare(`DELETE FROM note_links_v2 WHERE source_note_id IN (${marks})`).run(...noteIds)
          this.db.prepare(`UPDATE note_links_v2 SET target_note_id = NULL, status = 'broken', resolved_at = NULL WHERE target_note_id IN (${marks})`).run(...noteIds)
          this.db.prepare(`DELETE FROM note_fts WHERE note_id IN (${marks})`).run(...noteIds)
          this.db.prepare(`DELETE FROM case_note_versions WHERE note_id IN (${marks})`).run(...noteIds)
          this.db.prepare(`DELETE FROM case_note_materials WHERE note_id IN (${marks})`).run(...noteIds)
          this.db.prepare(`DELETE FROM notes WHERE id IN (${marks})`).run(...noteIds)
        }
        this.db.prepare('DELETE FROM notebooks WHERE case_id = ?').run(id)
      }
      for(const row of this.db.prepare('SELECT id,hit_detail FROM conflict_checks WHERE hit_case_id=?').all(id))if(!row.hit_detail||JSON.parse(row.hit_detail).detailed!==true)this.db.prepare('DELETE FROM conflict_checks WHERE id=?').run(row.id)
      this.db.prepare('DELETE FROM case_material_manifests WHERE case_id = ?').run(id)
      this.db.exec('COMMIT')
    } catch (err) {
      try { this.db.exec('ROLLBACK') } catch { /* 已回滚/未开事务 */ }
      throw err
    }
    this.removeCaseDir(id)
    return true
  }

  // ---- P13-W17 K0461 回收站（软删/幂等恢复/带外引用保护的物理删除）----
  // 行读取用原始行（SELECT *）：rowToCase 不含 deleted_at/deleted_from_status，
  // 回收站判定必须读列原文（case_status/revision 也在原始行上）。

  /** 移入回收站：deleted_at=ISO 日期、deleted_from_status=原 case_status、case_status='archived'、
   * revision+1（供恢复窗 CAS）；已删直接幂等返回 true；无此案返回 false。 */
  softDelete(id) {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
    if (!row) return false
    if (row.deleted_at) return true
    const now = Date.now()
    const purgeAfter = now + 30 * 86400000
    const result = this.db
      .prepare("UPDATE cases SET deleted_at = ?, deleted_from_status = ?, case_status = 'archived', lifecycle = 'trash', trashed_at = ?, purge_after = ?, previous_status = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at = ''")
      .run(new Date(now).toISOString().slice(0, 10), row.case_status, now, purgeAfter, row.case_status, now, id)
    if (!result.changes) {
      // 并发窗已先删：重读一次，已删则 true 否则 false。
      return Boolean(this.db.prepare('SELECT deleted_at FROM cases WHERE id = ?').get(id)?.deleted_at)
    }
    this.appendAudit('case.trash', id, { fromStatus: row.case_status })
    return true
  }

  /** 从回收站恢复：复用 mutateCase CAS（过期 expectedRevision=revision_conflict 409）；
   * 行不存在或不在回收站 → 404。恢复写回原 case_status 后记 case.restore。 */
  restore(id, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row || !row.deleted_at) throw new NamedApiError('not_found', '回收站中不存在该案件', 404)
      this.db
        .prepare("UPDATE cases SET case_status = deleted_from_status, deleted_at = '', deleted_from_status = '', lifecycle = 'active', archived_at = NULL, trashed_at = NULL, purge_after = NULL, previous_status = '', updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at <> ''")
        .run(Date.now(), id)
      this.appendAudit('case.restore', id, { toStatus: row.deleted_from_status })
      return this.get(id)
    })
  }

  /** 物理删除（仅回收站中的案件）：先按 /cases/delete 原六张关联业务表清单检查外引用，
   * 有引用 409 拒绝；无引用复用 remove()（其事务+子表清理+removeCaseDir）。 */
  purge(id) {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
    if (!row?.deleted_at) throw new NamedApiError('conflict', '物理删除只允许对回收站中的案件执行', 409)
    for (const table of ['leads', 'consultations', 'nonlit_projects', 'case_mail_threads', 'case_couriers', 'case_intakes']) {
      if (this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table) && this.db.prepare(`SELECT id FROM ${table} WHERE case_id=? LIMIT 1`).get(id)) {
        throw new NamedApiError('conflict', '案件仍被来件/案源/咨询/非诉/邮件/快递引用，不能物理删除', 409, { table })
      }
    }
    return this.remove(id)
  }

  // ---- P12-W07 A0501 归档三态（lifecycle=active|archived|trash，与业务 case_status 分开）----
  // 三态迁移全走 mutateCase(expectedRevision) 并 appendAudit；无任何定时器自动删除。

  archiveCase(id, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
      const currentLifecycle = row.lifecycle || 'active'
      if (currentLifecycle !== 'active') {
        throw new NamedApiError('lifecycle_conflict', `仅 active 案件可归档（当前 ${currentLifecycle}）`, 409, { lifecycle: currentLifecycle })
      }
      const now = Date.now()
      const previous = row.previous_status || row.case_status || ''
      this.db.prepare("UPDATE cases SET previous_status = ?, lifecycle = 'archived', archived_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?")
        .run(previous, now, now, id)
      this.appendAudit('case.lifecycle.archive', id, { from: row.case_status || '' })
      return this.get(id)
    })
  }

  trashCase(id, expectedRevision, options = {}) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
      const currentLifecycle = row.lifecycle || 'active'
      if (currentLifecycle === 'trash') {
        throw new NamedApiError('lifecycle_conflict', '案件已在回收站', 409, { lifecycle: 'trash' })
      }
      if (!['active', 'archived'].includes(currentLifecycle)) {
        throw new NamedApiError('lifecycle_conflict', `当前状态不可移入回收站（${currentLifecycle}）`, 409, { lifecycle: currentLifecycle })
      }
      // 30 天默认为用户可配置等待期，不是法律保管结论；仅作 purge_after 展示/门槛。
      const retentionDays = options?.retentionDays === undefined ? 30 : Number(options.retentionDays)
      if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
        throw new NamedApiError('validation_error', 'retentionDays 须为 1..3650 的整数', 400)
      }
      const now = Date.now()
      const purgeAfter = now + retentionDays * 86400000
      const previous = row.previous_status || row.case_status || ''
      // 同步旧 deleted_at/deleted_from_status 两列，使旧列表/dashboard 过滤与 P13-W17 回收站视图同步。
      this.db.prepare("UPDATE cases SET lifecycle = 'trash', trashed_at = ?, purge_after = ?, previous_status = ?, deleted_at = ?, deleted_from_status = ?, updated_at = ?, revision = revision + 1 WHERE id = ?")
        .run(now, purgeAfter, previous, new Date(now).toISOString().slice(0, 10), row.case_status || '', now, id)
      this.appendAudit('case.lifecycle.trash', id, { from: currentLifecycle, purgeAfter, retentionDays })
      return this.get(id)
    })
  }

  restoreCase(id, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
      if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
      const currentLifecycle = row.lifecycle || 'active'
      if (currentLifecycle !== 'archived' && currentLifecycle !== 'trash') {
        throw new NamedApiError('lifecycle_conflict', `当前状态不可恢复（${currentLifecycle}）`, 409, { lifecycle: currentLifecycle })
      }
      const restoredStatus = row.previous_status || row.case_status || ''
      const now = Date.now()
      this.db.prepare("UPDATE cases SET lifecycle = 'active', archived_at = NULL, trashed_at = NULL, purge_after = NULL, case_status = ?, deleted_at = '', deleted_from_status = '', previous_status = '', updated_at = ?, revision = revision + 1 WHERE id = ?")
        .run(restoredStatus, now, id)
      this.appendAudit('case.lifecycle.restore', id, { to: restoredStatus, from: currentLifecycle })
      return this.get(id)
    })
  }

  /**
   * 永久清理（P12-W07 A0501）：仅 lifecycle=trash 且人工显式 confirm:true 才执行。
   * 先逐项列出四类阻止项（case_status=active / open 工作节点 / evidence 登记 / open 利冲行），
   * 命中抛 purge_blocked 409 {blocking:[...]}；无阻止才走现 remove() 链并记审计。
   * 无定时器：不到点自动调用。
   */
  purgeCase(id, options = {}) {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(id)
    if (!row) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
    if ((row.lifecycle || 'active') !== 'trash') {
      throw new NamedApiError('conflict', '物理删除只允许对回收站中的案件执行', 409)
    }
    const blocking = []
    if (row.case_status === 'active') {
      blocking.push({ kind: 'case_status', code: 'active_case', message: '案件仍在办（case_status=active）' })
    }
    const openStages = this.db.prepare("SELECT id, name FROM case_stage_events WHERE case_id = ? AND status = 'open' ORDER BY position ASC, created_at ASC, id ASC").all(id)
    if (openStages.length) {
      blocking.push({
        kind: 'open_stages', code: 'open_stage_events', count: openStages.length,
        items: openStages.map((item) => ({ id: item.id, name: item.name })),
        message: `存在 ${openStages.length} 个未完成工作节点`,
      })
    }
    let evidenceCount = 0
    if (typeof this.evidenceStore?.listByCase === 'function') {
      try {
        evidenceCount = this.evidenceStore.listByCase(id).length
      } catch (error) {
        blocking.push({ kind: 'evidence', code: 'evidence_unreadable', message: '证据登记无法读取：' + (error?.message ?? '未知错误') })
      }
    }
    if (evidenceCount > 0) {
      blocking.push({ kind: 'evidence', code: 'evidence_registered', count: evidenceCount, message: `存在 ${evidenceCount} 项证据登记` })
    }
    const openConflicts = this.db.prepare("SELECT id, query_name FROM conflict_checks WHERE hit_case_id = ? AND status = 'open' ORDER BY created_at ASC, id ASC").all(id)
    if (openConflicts.length) {
      blocking.push({
        kind: 'conflict_checks', code: 'open_conflict_check', count: openConflicts.length,
        items: openConflicts.map((item) => ({ id: item.id, queryName: item.query_name })),
        message: `存在 ${openConflicts.length} 条待核对利冲记录`,
      })
    }
    if (blocking.length) {
      throw new NamedApiError('purge_blocked', '存在阻止永久清理的事项，未删除任何数据', 409, { blocking })
    }
    if (options?.confirm !== true) {
      throw new NamedApiError('purge_unconfirmed', '永久清理须人工显式确认（confirm:true）', 400)
    }
    const removed = this.remove(id)
    if (!removed) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
    this.appendAudit('case.lifecycle.purge', id, {})
    return { purged: true, id }
  }

  /**
   * 列表分页（U0345/U0348）：参数化 SQL + LIKE 字面转义 + 稳定 updated_at DESC,id 排序，
   * 返回 {ids,total}；默认 lifecycle<>'trash'（并滤旧软删），显式 lifecycle='trash' 只查回收站。
   */
  pageCases({ query = '', status = '', court = '', our_role = '', lifecycle = '', page = 1, pageSize = 20 } = {}) {
    if (!Number.isSafeInteger(page) || page < 1) throw new NamedApiError('validation_error', 'page 必须为正整数', 400)
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) {
      throw new NamedApiError('validation_error', 'pageSize 必须为 1..500 的正整数', 400)
    }
    const where = []
    const params = []
    if (lifecycle === 'trash') {
      where.push("lifecycle = 'trash'")
    } else if (lifecycle === 'archived') {
      where.push("lifecycle = 'archived' AND deleted_at = ''")
    } else {
      where.push("lifecycle <> 'trash' AND deleted_at = ''")
    }
    const needle = typeof query === 'string' ? query.trim() : ''
    if (needle) {
      const like = `%${needle.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
      where.push("(title LIKE ? ESCAPE '\\' OR case_no LIKE ? ESCAPE '\\' OR party LIKE ? ESCAPE '\\' OR owner LIKE ? ESCAPE '\\' OR case_status LIKE ? ESCAPE '\\')")
      params.push(like, like, like, like, like)
    }
    if (typeof status === 'string' && status.trim()) {
      if (!['draft', 'active', 'closed', 'archived'].includes(status.trim())) {
        throw new NamedApiError('validation_error', '案件状态筛选值无效', 400)
      }
      where.push('case_status = ?')
      params.push(status.trim())
    }
    if (typeof court === 'string' && court.trim()) {
      where.push('court = ?')
      params.push(court.trim())
    }
    if (typeof our_role === 'string' && our_role.trim()) {
      where.push('our_role = ?')
      params.push(our_role.trim())
    }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.prepare(`SELECT COUNT(*) AS total FROM cases ${whereSql}`).get(...params).total)
    const rows = this.db.prepare(
      `SELECT id FROM cases ${whereSql} ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?`,
    ).all(...params, pageSize, (page - 1) * pageSize)
    return { ids: rows.map((row) => row.id), total }
  }

  /** cases:setSummary / setStrategies / setRisk。P13-W17 A0213：值全等（isDeepStrictEqual）
   * 不执行 UPDATE（不升版本）不记事件；有变化才 UPDATE+revision+1 并一动作一事件。 */
  setField(id, field, value, expectedRevision) {
    return this.mutateCase(id, expectedRevision, () => {
      const cur = this.get(id)
      if (!cur) return undefined
      if (!isDeepStrictEqual(cur[field], value)) {
        this.db.prepare(`UPDATE cases SET ${field} = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`).run(value, Date.now(), id)
        const saved = this.get(id)
        const changed = caseFieldDiff(cur, saved, [field])
        if (Object.keys(changed).length) this.appendAudit('case.field-update', id, { changed, revision: saved.revision })
        return saved
      }
      return cur
    })
  }

  count() {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM cases').get().n)
  }

  /** 客户名软引用：party 或任一 case_party.client_name 命中该名的案件 id。 */
  caseRefsByClientName(clientName, clientId) {
    const rows = this.db
      .prepare(`SELECT DISTINCT c.id FROM cases c
                LEFT JOIN case_parties p ON p.case_id = c.id
                WHERE c.party = ? OR (p.client_name = ? AND (? IS NULL OR p.client_id='' OR p.client_id=?))`)
      .all(clientName, clientName, clientId??null, clientId??null)
    return rows.map((r) => r.id)
  }

  // ---- M02 当事人 ----

  addParty(input) {
    const now = Date.now()
    const id = `party_${randomUUID()}`
    this.db
      .prepare('INSERT INTO case_parties (id, case_id, name, role, client_name, client_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.caseId, input.name, input.role, input.clientName ?? null, input.clientId || '', now)
    return this.getParty(id)
  }

  getParty(id) {
    const r = this.db.prepare('SELECT * FROM case_parties WHERE id = ?').get(id)
    return r ? rowToParty(r) : undefined
  }

  listParties(caseId) {
    const rows = this.db.prepare('SELECT * FROM case_parties WHERE case_id = ? ORDER BY created_at ASC, id').all(caseId)
    return rows.map(rowToParty)
  }

  removeParty(caseId, partyId) {
    const cur = this.getParty(partyId)
    if (!cur || cur.caseId !== caseId) return false
    this.db.prepare('DELETE FROM case_parties WHERE id = ?').run(partyId)
    return true
  }

  /** P13-W17 K0172 当事人编辑：按 caseId+partyId 局部改姓名/角色/关联客户 ID（不删再加）；
   * patch 未提供的字段传 null → COALESCE 保原值。自由录入不强制建客户、不用姓名冒充 ID。 */
  updateParty(caseId, partyId, patch) {
    const cur = this.getParty(partyId)
    if (!cur || cur.caseId !== caseId) throw new NamedApiError('not_found', '当事人不存在或不属于该案件', 404)
    if (patch.name !== undefined && (typeof patch.name !== 'string' || !patch.name.trim())) {
      throw new NamedApiError('validation_error', '当事人姓名须为非空文本')
    }
    if (patch.role !== undefined && !ROLES.includes(patch.role)) throw new NamedApiError('validation_error', '当事人角色无效')
    if (patch.clientId !== undefined && typeof patch.clientId !== 'string') {
      throw new NamedApiError('validation_error', '当事人关联客户 ID 须为文本')
    }
    this.db
      .prepare('UPDATE case_parties SET name = COALESCE(?, name), role = COALESCE(?, role), client_id = COALESCE(?, client_id) WHERE id = ? AND case_id = ?')
      .run(patch.name ?? null, patch.role ?? null, patch.clientId ?? null, partyId, caseId)
    this.appendAudit('case.party.update', partyId, {
      caseId,
      before: { name: cur.name, role: cur.role, clientId: cur.clientId || '' },
      after: {
        name: patch.name !== undefined ? patch.name : cur.name,
        role: patch.role !== undefined ? patch.role : cur.role,
        clientId: patch.clientId !== undefined ? patch.clientId : (cur.clientId || ''),
      },
    })
    return this.getParty(partyId)
  }

  // ---- M02 阶段 ----

  addStage(input) {
    const now = Date.now()
    const id = `stage_${randomUUID()}`
    this.db
      .prepare('INSERT INTO case_stage_events (id, case_id, name, status, due_date, completed_at, created_at,position) VALUES (?, ?, ?, ?, ?, NULL, ?,?)')
      .run(id, input.caseId, input.name, 'open', input.dueDate ?? null, now,Number(this.db.prepare('SELECT COALESCE(MAX(position),0)+1 n FROM case_stage_events WHERE case_id=?').get(input.caseId).n))
    return this.getStage(id)
  }

  getStage(id) {
    const r = this.db.prepare('SELECT * FROM case_stage_events WHERE id = ?').get(id)
    return r ? rowToStage(r) : undefined
  }

  listStages(caseId) {
    const rows = this.db.prepare('SELECT * FROM case_stage_events WHERE case_id = ? ORDER BY position ASC,created_at ASC,id').all(caseId)
    return rows.map(rowToStage)
  }

  /** stage:complete：单向 open → done（harness 单向推进口径，同 tasks-board）。 */
  completeStage(id) {
    const cur = this.getStage(id)
    if (!cur) return { notFound: true }
    if (cur.status === 'done') return { conflict: true }
    this.db.prepare("UPDATE case_stage_events SET status = 'done', completed_at = ? WHERE id = ?").run(Date.now(), id)
    return { stage: this.getStage(id) }
  }

  setStageDate(id, dueDate) {
    const cur = this.getStage(id)
    if (!cur) return undefined
    this.db.prepare('UPDATE case_stage_events SET due_date = ? WHERE id = ?').run(dueDate, id)
    return this.getStage(id)
  }

  // ---- 批5-02 W5 案件准入 manifest ----

  /** 建立在案 manifest（同案重建 = 原子替换，UNIQUE(case_id) 幂等覆盖；hash 自密封）。 */
  setManifest(caseId, sources) {
    const validated = validateManifestSources(sources)
    const seed = {
      schemaVersion: '1.0',
      caseId,
      sources: [...validated].sort(
        (a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : a.name < b.name ? -1 : 1),
      ),
    }
    const manifestId = `materials-${createHash('sha256').update(canonicalJson(seed), 'utf8').digest('hex').slice(0, 24)}`
    const withoutHash = { manifestId, ...seed }
    const manifestHash = createHash('sha256').update(canonicalJson(withoutHash), 'utf8').digest('hex')
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO case_material_manifests (id, case_id, manifest_json, manifest_hash, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(case_id) DO UPDATE SET
           id = excluded.id, manifest_json = excluded.manifest_json,
           manifest_hash = excluded.manifest_hash, created_at = excluded.created_at`,
      )
      .run(manifestId, caseId, canonicalJson(withoutHash), manifestHash, now)
    return { ...withoutHash, sources: seed.sources, manifestHash, createdAt: now }
  }

  /** 取当前在案 manifest（hash 自密封重算校验；不符 = 500 具名）。 */
  getManifest(caseId) {
    const row = this.db.prepare('SELECT * FROM case_material_manifests WHERE case_id = ?').get(caseId)
    if (!row) {
      throw new NamedApiError('not_found', `material manifest not on file for case: ${caseId}`, 404)
    }
    const parsed = JSON.parse(row.manifest_json)
    const recomputed = createHash('sha256')
      .update(canonicalJson({
        manifestId: parsed.manifestId,
        schemaVersion: parsed.schemaVersion,
        caseId: parsed.caseId,
        sources: [...parsed.sources].sort(
          (a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : a.name < b.name ? -1 : 1),
        ),
      }), 'utf8')
      .digest('hex')
    if (recomputed !== row.manifest_hash || parsed.manifestId !== row.id) {
      throw new NamedApiError('internal_error', `delivery_check/manifest_hash_mismatch: material manifest self-seal broken for case ${caseId} (row tampered?)`, 500)
    }
    return {
      manifestId: parsed.manifestId,
      caseId: parsed.caseId,
      schemaVersion: parsed.schemaVersion,
      sources: parsed.sources,
      manifestHash: row.manifest_hash,
      createdAt: row.created_at,
    }
  }

  /** 准入门引用校验（缺省放行——声明引用才校验；在案+绑定本案+hash 三态全过才放行）。 */
  verifyManifestRef(caseId, ref) {
    if (ref === undefined || ref === null) return
    if (typeof ref !== 'string' || !ref.trim()) {
      throw new NamedApiError('validation_error', 'materialsManifestRef must be a non-empty string (manifest id)')
    }
    const row = this.db.prepare('SELECT * FROM case_material_manifests WHERE id = ?').get(ref)
    if (!row) {
      throw new NamedApiError('validation_error', `materialsManifestRef not on file: ${ref}`)
    }
    if (row.case_id !== caseId) {
      throw new NamedApiError('validation_error', `materialsManifestRef ${ref} belongs to case ${row.case_id}, not ${caseId}`)
    }
    this.getManifest(caseId) // hash 自密封重算（失守 → 500 manifest_hash_mismatch）
  }

  // ---- M02 笔记 ----

  // P07-W01：notes 主档挂载后（registry.cases.notesStore），旧入口读同新主档，
  // 返回形状不变（{id, caseId, body, createdAt}）；content_json 主稿、body 取投影。
  // 未挂载（旧库/测试桩）时保持原 case_notes 直写行为。
  addNote(input) {
    const now = Date.now()
    if (this.notesStore) {
      const notebookId = this.notesStore.onCaseCreated
        ? this.notesStore.onCaseCreated(input.caseId, this.get(input.caseId)?.title ?? '')
        : `nb_${input.caseId}`
      const created = this.notesStore.createNote({
        notebookId,
        title: String(input.body ?? '').split(/\r?\n/)[0].slice(0, 100),
        contentJson: noteSpaceLegacyTextToJson(input.body ?? ''),
      })
      return { id: created.id, caseId: input.caseId, body: created.content, createdAt: created.createdAt }
    }
    const id = `note_${randomUUID()}`
    this.db.prepare('INSERT INTO case_notes (id, case_id, body, created_at) VALUES (?, ?, ?, ?)').run(id, input.caseId, input.body, now)
    return { id, caseId: input.caseId, body: input.body, createdAt: now }
  }

  listNotes(caseId) {
    if (this.notesStore) {
      const notebookId = `nb_${caseId}`
      if (!this.db.prepare('SELECT id FROM notebooks WHERE id = ?').get(notebookId)) {
        if (!this.db.prepare('SELECT id FROM cases WHERE id = ?').get(caseId)) return []
        this.notesStore.onCaseCreated?.(caseId, this.get(caseId)?.title ?? '')
      }
      // 旧入口形状（{id, caseId, body, createdAt}）按 created_at ASC（原语义），
      // body 读新主档全文投影（content_json 主稿的 serializer 产物）
      return this.db
        .prepare('SELECT id, content, created_at FROM notes WHERE notebook_id = ? ORDER BY created_at ASC, id')
        .all(notebookId)
        .map((row) => ({ id: row.id, caseId, body: row.content ?? '', createdAt: row.created_at }))
    }
    const rows = this.db.prepare('SELECT * FROM case_notes WHERE case_id = ? ORDER BY created_at ASC, id').all(caseId)
    return rows.map((r) => ({ id: r.id, caseId: r.case_id, body: r.body, createdAt: r.created_at }))
  }

  // ---- M02 冲突（判定核单源=本文件；名册源=本包 clients store 注入）----

  /** 检索角色缺省：zcode 预检 B3「缺省=对方」。 */
  static CONFLICT_QUERY_ROLE = 'OPPOSING_PARTY'

  /** 存档 role → 判定核七值闭集：闭集内原值；越域兜底 OTHER 并留原文。 */
  static toStoredPartyRole(role) {
    return ROLES.includes(role)
      ? { storedRole: role, roleRaw: null }
      : { storedRole: 'OTHER', roleRaw: role }
  }

  /** 名称比对（判定核四级匹配）：本库 case_party + 名册。命中与否都写 conflict_checks。 */
  checkConflict(queryName, rosterNames, options = {}) {
    const detailed=options.detailed===true,queryRole=options.queryRole||CasesRegistryStore.CONFLICT_QUERY_ROLE
    const subjects=(this.access?.team?[]:rosterNames).map(value=>typeof value==='string'?{name:value}:value)
    const subjectsById=new Map(subjects.filter(subject=>subject.id).map(subject=>[subject.id,subject]))
    const identifier=subject=>{const profile=subject?.profile||{},credit=profile.entityType!=='person'&&profile.creditCode;return {value:normalizeIdNumber(credit||profile.idNumber||''),type:credit?'credit_code':profile.idType||''}}
    const queryId=normalizeIdNumber(options.idNumber||''),queryType=options.idType||''
    const match=(name,clientId,subject,storedRole,caseRow,sourceId)=>{
      const known=identifier(subject),differentTypes=!!(queryType&&known.type&&queryType!==known.type),idMatch=!!(detailed&&queryId&&known.value===queryId&&!differentTypes)
      const m=nameMatchLevel(queryName,name)||(idMatch?{level:'EXACT',ratio:1}:null)
      if(!m)return null
      const severity=idMatch?bumpForIdMatch(pickSeverity(queryRole,storedRole)):severityOfNameHit(m.level,queryRole,storedRole)
      const identity=options.clientId&&clientId&&options.clientId===clientId?{status:'same',basis:'registered_client_id'}:idMatch?{status:'same',basis:'identifier_text'}:queryId&&known.value&&!differentTypes?{status:'different',basis:'different_identifier_text'}:{status:'unknown',basis:differentTypes?'different_document_types':'name_only'}
      const classification=caseRow&&['closed','archived'].includes(caseRow.case_status)?'historical':caseRow?.case_status==='active'&&identity.status==='same'&&SEVERITY_RANK[severity]>=SEVERITY_RANK.HIGH?'direct':'unknown'
      return {matchLevel:m.level,matchedRatio:m.ratio,severity,reason:reasonOfHit({matchedField:idMatch?'idNumber':'name',matchLevel:m.level,matchedRatio:m.ratio,storedRole}),
        ...(detailed?{sourceId,clientId:clientId||'',matchedField:idMatch?'idNumber':'name',identity,classification,caseStatus:caseRow?.case_status||'',caseTitle:caseRow?.title||'',authority_status:'UNKNOWN'}:{})}
    }
    const hits = []
    // 腿①：本库 case_party 全行过判定核
    const partyRows = this.access?.team
      ? this.db.prepare('SELECT p.* FROM case_parties p JOIN case_organizations o ON p.case_id=o.case_id WHERE o.org=? ORDER BY p.created_at,p.id').all(this.access.state().actor.organizationId)
      : this.db.prepare('SELECT id,name,case_id,role,client_name,client_id FROM case_parties ORDER BY created_at ASC,id').all()
    for (const row of partyRows) {
      const { storedRole, roleRaw } = CasesRegistryStore.toStoredPartyRole(row.role)
      const matched=match(row.name,row.client_id,subjectsById.get(row.client_id),storedRole,detailed?this.get(row.case_id):null,row.id)
      if(!matched)continue
      hits.push({
        source: 'case_party',
        caseId: row.case_id,
        name: row.name,
        ...matched,
        storedRole,
        roleRaw,
        clientName: row.client_name,
      })
    }
    // 腿②：客户名册（存档身份恒 CLIENT——对手×委托客户 = 矩阵 BLOCKING 格）
    for (const raw of subjects) {
      const name = String(raw.name ?? '').trim()
      if (!name) continue
      const storedRole=detailed?'OTHER':'CLIENT',matched=match(name,raw.id,raw,storedRole,null,raw.id)
      if(!matched)continue
      hits.push({
        source: 'client_roster',
        caseId: null,
        name,
        ...matched,
        storedRole,
        roleRaw: null,
        clientName: null,
      })
    }
    // 同源同名去重留最高严重度，按严重度降序（稳定）
    const byKey = new Map()
    for (const h of hits) {
      const key = `${h.source}\u0000${h.caseId ?? ''}\u0000${h.name}${detailed?'\u0000'+h.sourceId:''}`
      const prev = byKey.get(key)
      if (!prev || SEVERITY_RANK[h.severity] > SEVERITY_RANK[prev.severity]) byKey.set(key, h)
    }
    const ranked = [...byKey.values()].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    // 兼容列沿旧语义：case_party 腿优先；名册腿不写 hit_party
    const partyHits = ranked.filter((h) => h.source === 'case_party')
    const rosterHits = ranked.filter((h) => h.source === 'client_roster')
    const hitParty = partyHits[0]?.name ?? null
    const hitCaseId = partyHits[0]?.caseId ?? null
    const hitSource = partyHits.length ? 'case_party' : rosterHits.length ? 'client_roster' : null
    const hitDetailJson = JSON.stringify({ queryRole, hits: ranked,...(detailed?{detailed:true,revision:1,query:{name:queryName,role:queryRole,idNumber:queryId,idType:queryType,clientId:options.clientId||''},authority_status:'UNKNOWN'}:{}) })
    const id = `conflict_${randomUUID()}`
    const now = Date.now()
    this.db
      .prepare('INSERT INTO conflict_checks (id, query_name, hit_party, hit_case_id, hit_source, status, created_at, resolved_at, hit_detail) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)')
      .run(id, queryName, hitParty, hitCaseId, hitSource, 'open', now, hitDetailJson)
    this.access?.recordCheck(id)
    return this.getConflict(id)
  }

  getConflict(id) {
    if(this.access&&!this.access.ownsCheck(id))return undefined
    const r = this.db.prepare('SELECT * FROM conflict_checks WHERE id = ?').get(id)
    return r ? (this.access?.clip(rowToConflict(r))??rowToConflict(r)) : undefined
  }

  listConflicts(opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    const rows = opts.status
      ? this.db.prepare('SELECT * FROM conflict_checks WHERE status = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.status, limit)
      : this.db.prepare('SELECT * FROM conflict_checks ORDER BY created_at DESC, id LIMIT ?').all(limit)
    return rows.filter(row=>!this.access||this.access.ownsCheck(row.id)).map(row=>this.access?this.access.clip(rowToConflict(row)):rowToConflict(row))
  }

  resolveConflict(id, decision) {
    const record=this.db.prepare('SELECT * FROM conflict_checks WHERE id=?').get(id),cur=record?rowToConflict(record):undefined
    if (!cur) return undefined
    if(cur.hitDetail?.detailed&&!decision)throw new NamedApiError('validation_error','完整冲突检索须填写专业处置结论、理由和署名')
    if(decision){
      const detail=cur.hitDetail||{queryRole:CasesRegistryStore.CONFLICT_QUERY_ROLE,hits:[]},expected=detail.revision||1
      if(!['SAME_SUBJECT','DIFFERENT','NEED_INFO'].includes(decision.conclusion)||typeof decision.note!=='string'||!decision.note.trim()||typeof decision.reviewer!=='string'||!decision.reviewer.trim())throw new NamedApiError('validation_error','专业处置须选择结论并填写核对理由与审阅署名')
      if(!Number.isSafeInteger(decision.expectedRevision)||decision.expectedRevision<1)throw new NamedApiError('validation_error','专业处置须携带expectedRevision版本号')
      if(decision.expectedRevision!==expected)throw new NamedApiError('revision_conflict','冲突处置已被另一窗口修改，请刷新核对',409)
      const raw=record.hit_detail,now=Date.now()
      const result=this.db.prepare('UPDATE conflict_checks SET status=?,resolved_at=?,hit_detail=? WHERE id=? AND hit_detail IS ?').run(decision.conclusion==='NEED_INFO'?'open':'resolved',decision.conclusion==='NEED_INFO'?null:now,JSON.stringify({...detail,revision:expected+1,review:{conclusion:decision.conclusion,note:decision.note.trim(),reviewer:decision.reviewer.trim(),reviewedAt:now},authority_status:'UNKNOWN'}),id,raw)
      if(!result.changes)throw new NamedApiError('revision_conflict','冲突处置已被另一窗口修改，请刷新核对',409)
      this.appendAudit('conflict.professional-review',id,{conclusion:decision.conclusion,note:decision.note.trim(),reviewer:decision.reviewer.trim()})
      this.appendAudit('conflict.override-record',id,{
        basis:'resolve',
        conclusion:decision.conclusion,
        note:decision.note.trim(),
        reviewer:decision.reviewer.trim(),
        reviewedAt:now,
        authorityStatus:'UNKNOWN',
        priorHitCount:(detail.hits||[]).length,
        priorHits:detail.hits||[],
        scope:detail.scope||'default',
      })
      return this.getConflict(id)
    }
    // status 只承载 open|resolved 两态（harness 单向推进口径）；dismissed/confirmed
    // 落 resolved_at 语义由审计/调用方记录。
    this.db.prepare("UPDATE conflict_checks SET status = 'resolved', resolved_at = ? WHERE id = ?").run(Date.now(), id)
    return this.getConflict(id)
  }

  /**
   * P12-W11 (A0358/A0353/A0435): 全所跨案利冲扫描。
   * - 扫描范围含在办、归档、隔离案件（scope='all'|'active'），仅在受信插件内执行；
   * - 对外输出按调用者权限裁剪：无权/隔离案件仅返回 { masked: true, hitCount } 不泄露明细；
   * - 命中依据：credit_code / id_number / name / former_name，新增 matchKey 键级（KEY_EQUAL）；
   * - conflictKind: direct（client×opposing）/ related（关联方）/ none（同角色仅历史提示）。
   */
  scanFirmConflicts({ queries = [], scope = 'all', roster = [], isolatedCaseIds = [], allowIsolatedDetail = false } = {}) {
    if (!Array.isArray(queries) || queries.length === 0) {
      throw new NamedApiError('validation_error', 'scanFirmConflicts 需要非空 queries 数组', 400)
    }
    const scanScope = scope === 'active' ? 'active' : 'all'
    const isolatedSet = new Set(Array.isArray(isolatedCaseIds) ? isolatedCaseIds.map(String) : [])
    const allCases = this.db.prepare('SELECT id, title, case_status, lifecycle, revision FROM cases').all()
    const caseById = new Map(allCases.map((c) => [c.id, c]))
    const partyRows = this.db.prepare('SELECT id, case_id, name, role, client_id FROM case_parties ORDER BY created_at ASC, id').all()
    const rosterById = new Map((Array.isArray(roster) ? roster : []).filter((c) => c?.id).map((c) => [c.id, c]))

    const rawHits = []
    const maskedCounts = new Map()
    const partyRevisions = {}
    const subjectRevisions = {}

    for (const q of queries) {
      const qName = String(q?.name ?? q?.queryName ?? '').trim()
      const qRole = ROLES.includes(q?.role) ? q.role : 'OPPOSING_PARTY'
      const qId = normalizeIdNumber(q?.idNumber || q?.creditCode || '')
      const qType = String(q?.idType || (q?.creditCode ? 'credit_code' : '')).trim()
      const qFormer = Array.isArray(q?.formerNames) ? q.formerNames : []
      const qKeys = nameMatchKeys(qName, qFormer)

      const evaluateCandidate = ({ source, caseId, sourceId, name, storedRole, clientId, profile = {} }) => {
        const cRow = caseId ? caseById.get(caseId) : null
        if (scanScope === 'active' && cRow && (['closed', 'archived'].includes(cRow.case_status) || ['archived', 'trash'].includes(cRow.lifecycle))) return
        const isIsolated = Boolean(caseId && (isolatedSet.has(caseId) || (this.access?.team && !this.access.visible(caseId))))
        const creditVal = normalizeIdNumber(profile.creditCode || '')
        const idVal = normalizeIdNumber(profile.idNumber || '')
        const knownVal = creditVal || idVal
        const knownType = creditVal ? 'credit_code' : String(profile.idType || '')
        const diffTypes = Boolean(qType && knownType && qType !== knownType)
        const idMatch = Boolean(qId && knownVal && qId === knownVal && !diffTypes)

        let hitBasis = null
        let level = null
        let matchedRatio = 0
        if (idMatch) {
          hitBasis = knownType === 'credit_code' ? 'credit_code' : 'id_number'
          level = 'EXACT'
          matchedRatio = 1
        } else {
          const nm = nameMatchLevel(qName, name)
          if (nm) {
            hitBasis = 'name'
            level = nm.level
            matchedRatio = nm.ratio
          } else {
            const cKeys = nameMatchKeys(name, profile.formerNames || [])
            const keyHit = [...qKeys].some((k) => cKeys.has(k))
            if (keyHit) {
              const targetKey = matchKey(name)
              hitBasis = matchKey(qName) === targetKey ? 'name' : 'former_name'
              level = 'KEY_EQUAL'
              matchedRatio = 1
            } else {
              const relatedList = Array.isArray(profile.relatedNames) ? profile.relatedNames : []
              const relHit = relatedList.some((rn) => nameMatchLevel(qName, rn) || [...qKeys].some((k) => nameMatchKeys(rn).has(k)))
              if (relHit) {
                hitBasis = 'name'
                level = 'RELATED'
                matchedRatio = 0.8
              }
            }
          }
        }
        if (!hitBasis) return

        const isSameRole = qRole === storedRole
        const isClientOpposingPair = (qRole === 'CLIENT' && storedRole === 'OPPOSING_PARTY') || (qRole === 'OPPOSING_PARTY' && storedRole === 'CLIENT')
        const conflictKind = level === 'RELATED'
          ? 'related'
          : isClientOpposingPair
            ? 'direct'
            : 'none'
        const identity = idMatch
          ? 'same'
          : (qId && knownVal && !diffTypes && qId !== knownVal)
            ? 'different'
            : 'unknown'
        const severity = idMatch
          ? bumpForIdMatch(pickSeverity(qRole, storedRole))
          : (isSameRole ? 'LOW' : (level === 'KEY_EQUAL' || level === 'RELATED' ? 'MEDIUM' : severityOfNameHit(level, qRole, storedRole)))

        if (isIsolated && !allowIsolatedDetail) {
          maskedCounts.set(caseId, (maskedCounts.get(caseId) ?? 0) + 1)
          return
        }
        if (caseId && cRow) partyRevisions[caseId] = Number(cRow.revision ?? 1)
        if (clientId && rosterById.has(clientId)) subjectRevisions[clientId] = Number(rosterById.get(clientId).revision ?? 1)
        rawHits.push({
          source,
          sourceId,
          caseId: caseId || null,
          caseStatus: cRow?.case_status || '',
          name,
          storedRole,
          queryRole: qRole,
          hitBasis,
          matchLevel: level,
          matchedRatio,
          conflictKind,
          identity,
          severity,
          isolated: isIsolated,
          authority_status: 'UNKNOWN',
        })
      }

      for (const row of partyRows) {
        const { storedRole } = CasesRegistryStore.toStoredPartyRole(row.role)
        const client = row.client_id ? rosterById.get(row.client_id) : null
        evaluateCandidate({
          source: 'case_party',
          caseId: row.case_id,
          sourceId: row.id,
          name: row.name,
          storedRole,
          clientId: row.client_id || '',
          profile: client?.profile || {},
        })
      }
      for (const client of rosterById.values()) {
        evaluateCandidate({
          source: 'client_roster',
          caseId: null,
          sourceId: client.id,
          name: client.name,
          storedRole: client.profile?.category === 'supplier' ? 'OTHER' : 'CLIENT',
          clientId: client.id,
          profile: client.profile || {},
        })
      }
    }

    const maskedHits = [...maskedCounts.entries()].map(([, hitCount]) => ({ masked: true, hitCount }))
    const scannedAt = Date.now()
    const id = `conflict_${randomUUID()}`
    const hitDetail = {
      detailed: true,
      revision: 1,
      scope: scanScope,
      scannedAt,
      subjectRevisions,
      partyRevisions,
      hits: rawHits,
      maskedHits,
      authority_status: 'UNKNOWN',
      staleOnNewSubject: true,
    }
    const firstHit = rawHits[0] ?? null
    this.db.prepare(
      'INSERT INTO conflict_checks (id, query_name, hit_party, hit_case_id, hit_source, status, created_at, resolved_at, hit_detail) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)',
    ).run(id, String(queries[0]?.name ?? queries[0]?.queryName ?? ''), firstHit?.name ?? null, firstHit?.caseId ?? null, firstHit?.source ?? (maskedHits.length ? 'isolated_case' : null), 'open', scannedAt, JSON.stringify(hitDetail))
    this.appendAudit('conflict.scan-or-resolve', id, { basis: 'scan', scope: scanScope, hitCount: rawHits.length, maskedCount: maskedHits.reduce((s, m) => s + m.hitCount, 0) })
    return {
      check: this.getConflict(id),
      scope: scanScope,
      hits: rawHits,
      maskedHits,
      hitCount: rawHits.length,
      maskedHitCount: maskedHits.reduce((s, m) => s + m.hitCount, 0),
      authority_status: 'UNKNOWN',
      scannedAt,
    }
  }

  listConflictRowsRaw(caseId) {
    const rows = this.db.prepare('SELECT * FROM conflict_checks WHERE hit_case_id = ? ORDER BY created_at ASC, id').all(caseId)
    return rows.filter(row=>!this.access||this.access.ownsCheck(row.id)).map(row=>this.access?this.access.clip(rowToConflict(row)):rowToConflict(row))
  }

  // ---- B4 后续·目录导入 4 通道 ----

  // A cursor is always resolved from this registry. Caller-supplied offsets, filenames and identities are never authoritative.
  folderPlan(folderPath,{caseId,previousToken}={},mode='create'){
    if(this.access?.team)throw new NamedApiError('forbidden','团队连接不能导入服务器目录',403)
    const path=resolveImportSource(folderPath),source=realpathSync(path)
    if(source!==path||lstatSync(path).isSymbolicLink())throw new NamedApiError('validation_error','请选择真实目录，不能使用目录链接')
    if(!this.caseRoot)throw new NamedApiError('internal_error','未配置案件目录',500)
    const diff=relative(source,resolve(this.caseRoot))
    if(!diff||!isAbsolute(diff)&&diff!=='..'&&!diff.startsWith('..'+sep))throw new NamedApiError('validation_error','导入源不得包含案件存储目录')
    const actor=this.access?.state()?.actor?.principalId||'local'
    const last=this.db.prepare('SELECT * FROM case_import_batches WHERE actor=? AND source=? AND mode=? ORDER BY rowid DESC LIMIT 1').get(actor,source,mode)
    if(caseId&&caseId!==last?.case_id||previousToken&&previousToken!==last?.token)throw changedFolder()
    if(last&&(!this.get(last.case_id)||!this.db.prepare("SELECT 1 FROM cases WHERE id=? AND deleted_at=''").get(last.case_id)))throw changedFolder()
    const dest=last&&join(this.caseDir(last.case_id),'evidence')
    if(dest&&(!existsSync(dest)||realpathSync(dest)!==dest||lstatSync(dest).isSymbolicLink()))throw changedFolder()
    const old=new Map(last?JSON.parse(last.saved).map(r=>[r.path,r]):[])
    const used=new Set(dest?readdirSync(dest).map(s=>s.toLowerCase()):[])
    const rows=scanImportFolder(source,mode==='create'?CASE_DIR_SUBDIRS:[])
    const digest=hashImport(JSON.stringify([actor,source,mode,rows]))
    const names=[]
    for(const r of rows){
      if(r.status)continue
      const prior=old.get(r.path)
      if(prior?.hash===r.hash){
        const file=join(dest,prior.name)
        r.name=prior.name
        try{
          const meta=lstatSync(file)
          if(!meta.isFile()||meta.size!==r.bytes||realpathSync(file)!==file||hashImport(readFileSync(file))!==r.hash)throw changedFolder()
          r.status='skipped';r.reason='already_imported'
        }catch(e){r.status='failed';r.reason='target_changed';r.error=e.code||e.message}
        continue
      }
      if(prior)r.updated=true
      if(names.length>=IMPORT_MAX_FILES){r.status='skipped';r.reason='batch_limit';continue}
      const base=basename(r.path)
      let name=base
      for(let n=2;used.has(name.toLowerCase());n++)name=base.replace(/(\.[^.]+)?$/,'_'+n+'$1')
      used.add(name.toLowerCase());names.push(name)
      r.status='accepted';r.name=name
    }
    const planToken=hashImport(JSON.stringify([digest,last?.token,rows]))
    const plan={ok:true,planToken,folderPath:source,count:names.length,names,...importRows(rows),action:last?'continue-case-folder':'create-case-from-folder',
      ...(last?{caseId:last.case_id,previousToken:last.token}:{})}
    return {plan,digest,actor,old}
  }

  importPlan(folderPath,opts){return this.folderPlan(folderPath,opts).plan}

  commitImport(input,mode='create',audit) {
    const {folderPath,planToken,owner,caseId,previousToken}=input
    // Look up exact retries first. Rescanning against the new cursor would incorrectly treat an acknowledged batch as a new one.
    const prior=this.db.prepare('SELECT * FROM case_import_batches WHERE token=? AND mode=?').get(planToken||'',mode)
    const {plan,actor,digest,old}=this.folderPlan(folderPath,prior?{}:input,mode)
    if(prior){
      if(plan.failed.some(r=>r.reason==='target_changed')||prior.actor!==actor||prior.digest!==digest||prior.case_id!==plan.caseId||caseId&&caseId!==prior.case_id||previousToken&&previousToken!==prior.previous)throw changedFolder()
      return {...JSON.parse(prior.response),alreadyCommitted:true}
    }
    if(planToken!==plan.planToken)throw changedFolder()
    const id=plan.caseId||'case_'+randomUUID(),dir=this.caseDir(id)
    if(!dir||!plan.caseId&&existsSync(dir))throw changedFolder()
    const created=[],files=[]
    this.db.exec('BEGIN IMMEDIATE')
    try{
      const cursor=this.db.prepare('SELECT token FROM case_import_batches WHERE actor=? AND source=? AND mode=? ORDER BY rowid DESC LIMIT 1').get(actor,plan.folderPath,mode)
      if(cursor?.token!==plan.previousToken)throw changedFolder()
      if(!plan.caseId)this.create({title:basename(plan.folderPath)||'导入案件',id,...(mode==='import'?{stage:'导入'}:{}),
        ...(typeof owner==='string'&&owner.trim()?{owner:owner.trim()}:{})})
      const target=join(dir,'evidence')
      if(realpathSync(target)!==target||lstatSync(target).isSymbolicLink())throw changedFolder()
      for(const r of plan.items){
        if(r.status!=='accepted')continue
        const src=join(plan.folderPath,r.path),dest=join(target,r.name)
        if(realpathSync(src)!==src||lstatSync(src).size!==r.bytes)throw changedFolder()
        const bytes=readFileSync(src)
        if(hashImport(bytes)!==r.hash)throw changedFolder()
        let fd
        try{
          fd=openSync(dest,'wx')
          try{writeFileSync(fd,bytes)}finally{closeSync(fd)}
        }catch(e){
          if(e.code==='EEXIST')throw changedFolder()
          if(fd!==undefined)unlinkSync(dest)
          r.status='failed';r.reason='copy_failed';r.error=e.code||e.message
          continue
        }
        created.push(dest)
        files.push({name:r.name,kind:importKindFor(r.name),bytes:r.bytes,parseStatus:'deferred'})
        old.set(r.path,{path:r.path,hash:r.hash,name:r.name})
      }
      const again=scanImportFolder(plan.folderPath,mode==='create'?CASE_DIR_SUBDIRS:[])
      if(hashImport(JSON.stringify([actor,plan.folderPath,mode,again]))!==digest)throw changedFolder()
      const result={ok:true,alreadyCommitted:false,caseId:id,folderPath:plan.folderPath,files,imported:files.length,...importRows(plan.items),previousToken:planToken}
      const event={kind:mode==='import'?'case.importFolder':'case.create',subject:id,payload:{title:basename(plan.folderPath),sourceDir:plan.folderPath,files:files.length,via:mode==='import'?'importFromFolder':'createFromFolder'}}
      if(!plan.caseId){
        if(audit)audit(event)
        else this.appendAudit(event.kind,id,event.payload)
      }
      this.appendAudit('case.import.commit',planToken,{caseId:id,files:files.length,failed:result.failed.length,skipped:result.skipped.length})
      this.db.prepare('INSERT INTO case_import_batches VALUES(?,?,?,?,?,?,?,?,?)').run(planToken,actor,plan.folderPath,mode,id,digest,plan.previousToken||null,JSON.stringify([...old.values()]),JSON.stringify(result))
      this.db.exec('COMMIT')
      return result
    }catch(error){
      this.db.exec('ROLLBACK')
      if(!plan.caseId&&this.caseDir(id)===dir&&existsSync(dir))rmSync(dir,{recursive:true,force:true})
      else for(const file of created)unlinkSync(file)
      throw error
    }
  }

  scanFolder(folderPath,opts) {
    return this.folderPlan(folderPath,opts,'import').plan
  }

  importFromFolder(folderPath,auditAppend,opts={}) {
    const plan=this.scanFolder(folderPath,opts)
    if(!plan.count&&!plan.caseId)throw new NamedApiError('validation_error','文件夹中未找到可解析的文档（支持 pdf/doc/docx/xls/xlsx/txt）',400,{...plan,ok:false})
    // P07-W02（主审改口 2026-12-14）：显式计划票重放保留请求的 caseId/previousToken，
    // 不把续扫新游标（plan.previousToken=last.token）冒充成旧票的前序。
    const {caseId:_planCase,previousToken:_planPrev,...restPlan}=plan
    const result=this.commitImport({...restPlan,planToken:opts.planToken??plan.planToken,
      ...(opts.caseId!==undefined?{caseId:opts.caseId}:{}),...(opts.previousToken!==undefined?{previousToken:opts.previousToken}:{})},'import',auditAppend)
    return {...result,case:this.get(result.caseId)}
  }

  createFromFolder(folderPath, opts={}, auditAppend) {
    const plan=this.importPlan(folderPath,opts)
    const {caseId:_planCase,previousToken:_planPrev,...restPlan}=plan
    const result=this.commitImport({...restPlan,planToken:opts.planToken??plan.planToken,owner:opts.owner,
      ...(opts.caseId!==undefined?{caseId:opts.caseId}:{}),...(opts.previousToken!==undefined?{previousToken:opts.previousToken}:{})},'create',auditAppend)
    return {...result,case:this.get(result.caseId),import:result.files.length?{files:result.files,warnings:result.warnings}:null}
  }

  // ---- B4 后续·内核 3 通道数据面（执行面具名 501 fail-closed）----

  createAiRequest(kind, input = {}) {
    const now = Date.now()
    const id = `aireq_${randomUUID()}`
    this.db
      .prepare('INSERT INTO case_ai_requests (id, kind, case_id, target_path, status, error_code, result, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)')
      .run(id, kind, input.caseId ?? null, input.targetPath ?? null, 'pending', now, now)
    return this.getAiRequest(id)
  }

  markAiRequestBridgeMissing(id) {
    this.db
      .prepare("UPDATE case_ai_requests SET status = 'bridge_missing', error_code = 'ai_bridge_not_wired', updated_at = ? WHERE id = ?")
      .run(Date.now(), id)
    return this.getAiRequest(id)
  }

  getAiRequest(id) {
    const r = this.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(id)
    return r ? rowToAiRequest(r) : undefined
  }

  listAiRequests(opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    const where = ["kind IN ('autoFill','analyzeImportFolder','recognizeContract')"]
    const params = []
    if (opts.kind) { where.push('kind = ?'); params.push(opts.kind) }
    if (opts.caseId) { where.push('case_id = ?'); params.push(opts.caseId) }
    const sql = `SELECT * FROM case_ai_requests ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id LIMIT ?`
    const rows = this.db.prepare(sql).all(...params, limit)
    return rows.map(rowToAiRequest)
  }

  // ---- detail 聚合（M01 cases:detail）----

  detail(id, hooks) {
    const c = this.get(id)
    if (!c) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    return {
      case: c,
      parties: this.listParties(id),
      stages: this.listStages(id),
      notes: this.listNotes(id),
      conflicts: this.listConflictRowsRaw(id),
      client: hooks.clientOfCase?.(id) ?? null,
      tasks: hooks.tasksByCase?.(id) ?? [],
      schedule: hooks.scheduleByCase?.(id) ?? [],
      evidence: hooks.evidenceByCase?.(id) ?? [],
      aiArtifacts: [],
      redactionSources: [],
      pendingModules: hooks.pendingModules ?? ['juscite.documents(M04)', 'schedule caseId 维度', 'ai_artifacts', 'redaction_source'],
    }
  }

  // ---- 案件文件区 ----

  caseDir(id) {
    try {
      const row = this.db.prepare('SELECT recovery_dir FROM cases WHERE id = ?').get(id)
      if (row?.recovery_dir) return String(row.recovery_dir)
    } catch {}
    if (!this.caseRoot) return null
    return join(this.caseRoot, id)
  }

  /**
   * P12-W52（A0616）：案件目录恢复重连（CAS expectedRevision + 异案 409 拒绝 + 未知归属显式确认重建骨架）。
   */
  reconnectCaseDirectory(id, expectedRevision, candidateDir, { confirm = false } = {}) {
    const dir = String(candidateDir ?? '').trim()
    if (!dir) throw new NamedApiError('validation_error', '请选择有效目录', 400)
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      throw new NamedApiError('recovery_dir_invalid', `目录不存在或不可读取：${dir}`, 400)
    }
    return this.mutateCase(id, expectedRevision, () => {
      const resolvedDir = resolve(dir)
      const owner = this.db.prepare('SELECT id FROM cases WHERE recovery_dir = ? AND id <> ?').get(resolvedDir, id)
      if (owner) {
        throw new NamedApiError('recovery_dir_owned_by_other', `该目录已绑定至其他案件（${owner.id}），拒绝关联`, 409, { otherCaseId: owner.id })
      }
      const metaPath = join(resolvedDir, 'case.json')
      let isKnownSame = false
      let unknownOwnership = false
      let dirEmpty = false
      try {
        dirEmpty = readdirSync(resolvedDir).length === 0
      } catch {
        dirEmpty = false
      }
      if (existsSync(metaPath)) {
        try {
          const meta = JSON.parse(readFileSync(metaPath, 'utf8'))
          if (meta?.caseId && meta.caseId !== id) {
            throw new NamedApiError('recovery_dir_mismatch', `目录内 case.json 属于案件 ${meta.caseId}，与当前案件不符`, 409, { otherCaseId: meta.caseId })
          }
          if (meta?.caseId === id) isKnownSame = true
          else unknownOwnership = true
        } catch (err) {
          if (err instanceof NamedApiError) throw err
          unknownOwnership = true
        }
      } else {
        unknownOwnership = true
      }

      if (unknownOwnership && confirm !== true) {
        return {
          bound: false,
          unknownOwnership: true,
          dirEmpty,
          warning: dirEmpty
            ? '所选目录为空目录，无法确认归属；确认后仅重建四子目录骨架，不虚构历史材料。'
            : '所选目录为非空普通目录且归属未知，请显式确认后才绑定并补建四子目录骨架。',
        }
      }

      for (const sub of CASE_DIR_SUBDIRS) {
        mkdirSync(join(resolvedDir, sub), { recursive: true })
      }
      this.db.prepare('UPDATE cases SET recovery_dir = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
        .run(resolvedDir, Date.now(), id)
      this.appendAudit('case.recovery.bind', id, { candidateDir: resolvedDir, unknownOwnership, dirEmpty, isKnownSame })
      const updated = this.get(id)
      return {
        bound: true,
        caseId: id,
        recoveryDir: resolvedDir,
        revision: updated.revision,
        unknownOwnership,
        dirEmpty,
        materialsRestored: false,
      }
    })
  }

  ensureCaseDir(id) {
    const dir = this.caseDir(id)
    if (!dir) return null
    for (const sub of CASE_DIR_SUBDIRS) {
      mkdirSync(join(dir, sub), { recursive: true })
    }
    // P03-W13（A0587）：目录就位后首次生成 case.yaml/AGENTS.md（已有文件不覆盖
    // 手工内容）；返回对象带两份元数据路径（caseYamlPath/agentsMdPath）。
    const row = this.get(id)
    const meta = ensureCaseMeta(dir, { id, title: row?.title ?? '', caseNo: row?.caseNo ?? '', party: row?.party ?? '', owner: row?.owner ?? '', stage: row?.stage ?? '' })
    return { caseYamlPath: meta.caseYamlPath, agentsMdPath: meta.agentsMdPath }
  }

  removeCaseDir(id) {
    const dir = this.caseDir(id)
    if (!dir || !existsSync(dir)) return
    rmSync(dir, { recursive: true, force: true })
  }

  /** 插件域审计账（cases 域三事件：case.importFolder/case.create/case.manifest.set）。 */
  appendAudit(kind, subject, payload) {
    const id = `aud_${randomUUID()}`
    this.db
      .prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, kind, subject ?? null, payload === undefined ? null : JSON.stringify(payload), Date.now())
    const actor=this.access?.state()?.actor
    if(actor?.principalId)this.db.prepare('INSERT INTO case_audit_actors VALUES(?,?)').run(id,actor.principalId)
    return id
  }

  /**
   * P13-W19（K0459）：AI 执行审计写点——复核对照落在现 case_ai_requests 台账同一行
   * result JSON（建议/定稿/理由/输入 revision/对象 ID/可选 usage），并记 ai.review
   * 审计事件；未返回 usage 时不写 usage 字段（不把缺失记成 0 消费）。
   */
  recordAiReview(input = {}) {
    const requestId = typeof input?.requestId === 'string' ? input.requestId.trim() : ''
    if (!requestId) throw new NamedApiError('validation_error', 'AI复核需要 requestId')
    const row = this.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(requestId)
    // P13-W52（U0367）：审查工具台账行（review_memo_start/classify_rows/refine）的采纳走同一复核写点。
    if (!row || !['autoFill', 'analyzeImportFolder', 'recognizeContract', 'review_memo_start', 'classify_rows', 'refine'].includes(row.kind)) {
      throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
    }
    if (typeof input.id === 'string' && input.id && row.case_id && row.case_id !== input.id) {
      throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
    }
    if (!['adopted', 'rejected', 'edited'].includes(input.decision)) {
      throw new NamedApiError('validation_error', 'decision 须为 adopted、rejected 或 edited')
    }
    const now = Date.now()
    const result = {
      suggestion: input.suggestion ?? null,
      finalText: input.finalText ?? null,
      decision: input.decision,
      reason: input.reason ?? '',
      inputRevision: input.inputRevision ?? null,
      objectType: input.objectType ?? '',
      objectId: input.objectId ?? '',
      reviewedAt: now,
      ...(input.usage ? { usage: input.usage } : {}),
    }
    // P13-W52（U0367）：带 expectedRevision 的采纳是并发互斥写点——CAS（status 未归档才
    // 能写）保证同台账行双窗复核只有一窗成功，另一窗 409；不带该字段的 W19 既有调用
    // 保持无条件覆盖，行为零变化。
    const guarded = Number.isSafeInteger(input.expectedRevision)
    const updated = this.db
      .prepare(`UPDATE case_ai_requests SET result = ?, status = 'reviewed', updated_at = ? WHERE id = ?${guarded ? " AND status != 'reviewed'" : ''}`)
      .run(JSON.stringify(result), now, requestId)
    if (guarded && Number(updated.changes) !== 1) {
      throw new NamedApiError('revision_conflict', '该产物已被另一窗口复核归档，不能重放旧版本', 409)
    }
    this.appendAudit('ai.review', requestId, {
      caseId: input.id,
      decision: input.decision,
      inputRevision: input.inputRevision,
      objectId: input.objectId,
    })
    return this.getAiRequest(requestId)
  }

  listAudit(opts = {}) {
    if(opts.caseId)return scopedAudit(this.db,opts)
    const limit = clampLimit(opts.limit, 200)
    const rows = opts.kind
      ? this.db.prepare('SELECT * FROM audit_events WHERE kind = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.kind, limit)
      : this.db.prepare('SELECT * FROM audit_events ORDER BY created_at DESC, id LIMIT ?').all(limit)
    return rows.map((r) => ({
      id: r.id, kind: r.kind, subject: r.subject,
      payload: r.payload_json ? JSON.parse(r.payload_json) : null, createdAt: r.created_at,
    }))
  }

  close() {
    try { this.db.close() } catch { /* disposable */ }
  }
}

/** 客户名册（原 ClientsBookStore 语义移植；删除保护=本包 cases store 直查）。 */
export class ClientsBookStore {
  constructor(dbPath) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS client (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        contact TEXT,
        note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    const columns=new Set(this.db.prepare('PRAGMA table_info(client)').all().map(row=>row.name))
    if(!columns.has('profile_json'))this.db.exec("ALTER TABLE client ADD COLUMN profile_json TEXT NOT NULL DEFAULT '{}'")
    if(!columns.has('revision'))this.db.exec('ALTER TABLE client ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS vendor_contacts (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        position TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vendor_contacts_client ON vendor_contacts(client_id);
    `)
  }

  create(input) {
    const now = Date.now()
    const id = `client_${randomUUID()}`
    this.db
      .prepare('INSERT INTO client (id, name, contact, note, profile_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.name, input.contact ?? null, input.note ?? null, JSON.stringify(input.profile || {}), now, now)
    return this.get(id)
  }

  get(id) {
    const r = this.db.prepare('SELECT * FROM client WHERE id = ?').get(id)
    return r ? rowToClient(r) : undefined
  }

  list(opts = {}) {
    const limit = clampLimit(opts.limit, 100)
    const rows = this.db.prepare('SELECT * FROM client ORDER BY created_at DESC, id LIMIT ?').all(limit)
    return rows.map(rowToClient)
  }

  names() {
    return this.db.prepare('SELECT name FROM client ORDER BY id').all().map(row => row.name)
  }

  update(id, patch, expectedRevision) {
    const cur = this.get(id)
    if (!cur) return undefined
    if(expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<1))throw new NamedApiError('validation_error','修改档案版本号无效')
    if(expectedRevision!==undefined&&cur.revision!==expectedRevision)throw new NamedApiError('revision_conflict','当事人档案已被另一窗口修改，请刷新核对',409)
    const mergedProfile = { ...(cur.profile || {}), ...(patch.profile || {}) }
    if (patch.profile?.meta && typeof patch.profile.meta === 'object') {
      mergedProfile.meta = { ...(cur.profile?.meta || {}), ...patch.profile.meta }
    }
    this.db
      .prepare('UPDATE client SET name = ?, contact = ?, note = ?, profile_json = ?, revision=revision+1, updated_at = ? WHERE id = ?')
      .run(patch.name ?? cur.name, patch.contact !== undefined ? patch.contact : cur.contact, patch.note !== undefined ? patch.note : cur.note, JSON.stringify(mergedProfile), Date.now(), id)
    return this.get(id)
  }

  /** P12-W11 (A0352): 按单一 clientId 读取已填公司档案事实（不按同名跨主体复用）。 */
  getFacts(id) {
    const row = this.get(id)
    if (!row) return undefined
    const profile = row.profile || {}
    const filledKeys = []
    const missingKeys = []
    for (const field of CLIENT_PROFILE_FIELDS) {
      const val = profile[field.key]
      if (typeof val === 'string' && val.trim() !== '') filledKeys.push(field.key)
      else missingKeys.push(field.key)
    }
    return {
      clientId: row.id,
      name: row.name,
      revision: row.revision,
      profile,
      meta: profile.meta || {},
      filledKeys,
      missingKeys,
      authority_status: 'UNKNOWN',
    }
  }

  /** P12-W11 (A0468): 供应商列表（复用 client 档案，profile.category==='supplier' 或 supplier==='supplier'）。 */
  listVendors(opts = {}) {
    const rows = this.list({ limit: opts.limit ?? 500 })
    return rows.filter((c) => c.profile?.category === 'supplier' || c.profile?.supplier === 'supplier')
  }

  addVendorContact(clientId, input = {}) {
    const owner = this.get(clientId)
    if (!owner) throw new NamedApiError('not_found', `供应商主体不存在: ${clientId}`, 404)
    const name = String(input.name ?? '').trim()
    if (!name) throw new NamedApiError('validation_error', '联系人姓名必填', 400)
    const email = String(input.email ?? '').trim()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw new NamedApiError('validation_error', '电子邮箱格式无效', 400)
    }
    const workspaceId = String(input.workspaceId ?? '').trim()
    const ownerWs = String(owner.profile?.workspaceId ?? '').trim()
    if (ownerWs && workspaceId && ownerWs !== workspaceId) {
      throw new NamedApiError('cross_workspace_forbidden', '禁止跨 workspace 挂接供应商联系人', 403)
    }
    const id = `vc_${randomUUID()}`
    const now = Date.now()
    this.db.prepare(
      'INSERT INTO vendor_contacts (id, client_id, workspace_id, name, position, email, phone, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
    ).run(id, owner.id, workspaceId || ownerWs, name, String(input.position ?? '').trim(), email, String(input.phone ?? '').trim(), now, now)
    return this.db.prepare('SELECT * FROM vendor_contacts WHERE id = ?').get(id)
  }

  listVendorContacts(clientId) {
    return this.db.prepare('SELECT * FROM vendor_contacts WHERE client_id = ? ORDER BY created_at ASC, id ASC').all(String(clientId ?? ''))
  }

  updateVendorContact(contactId, patch = {}, expectedRevision) {
    const cur = this.db.prepare('SELECT * FROM vendor_contacts WHERE id = ?').get(String(contactId ?? ''))
    if (!cur) throw new NamedApiError('not_found', `供应商联系人不存在: ${contactId}`, 404)
    if (patch.clientId && patch.clientId !== cur.client_id) {
      throw new NamedApiError('cross_subject_forbidden', '禁止跨主体修改联系人', 403)
    }
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || Number(cur.revision) !== expectedRevision) {
      throw new NamedApiError('revision_conflict', '联系人版本冲突', 409)
    }
    const email = patch.email !== undefined ? String(patch.email).trim() : cur.email
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw new NamedApiError('validation_error', '电子邮箱格式无效', 400)
    }
    this.db.prepare(
      'UPDATE vendor_contacts SET name = ?, position = ?, email = ?, phone = ?, revision = revision + 1, updated_at = ? WHERE id = ?',
    ).run(
      patch.name !== undefined ? String(patch.name).trim() : cur.name,
      patch.position !== undefined ? String(patch.position).trim() : cur.position,
      email,
      patch.phone !== undefined ? String(patch.phone).trim() : cur.phone,
      Date.now(),
      cur.id,
    )
    return this.db.prepare('SELECT * FROM vendor_contacts WHERE id = ?').get(cur.id)
  }

  deleteVendorContact(contactId) {
    const info = this.db.prepare('DELETE FROM vendor_contacts WHERE id = ?').run(String(contactId ?? ''))
    return { deleted: info.changes > 0, id: String(contactId ?? '') }
  }

  delete(id) {
    this.db.prepare('DELETE FROM client WHERE id = ?').run(id)
  }

  count() {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM client').get().n)
  }

  close() {
    try { this.db.close() } catch { /* disposable */ }
  }
}

// ===========================================================================
// 存储定位链（config > 专用 env > JUSCITE_DATA_DIR 派生；全链无着落 = 抛错）
// ===========================================================================

/** 证据面/案件面审计账统一读出口的两库合并（cases 库 + evidence 库），倒序截断。 */
function resolveRegistryPaths(config) {
  const envCasesDb = typeof process.env.JUSCITE_CASES_REGISTRY_DB === 'string' ? process.env.JUSCITE_CASES_REGISTRY_DB.trim() : ''
  const envCasesRoot = typeof process.env.JUSCITE_CASES_REGISTRY_ROOT === 'string' ? process.env.JUSCITE_CASES_REGISTRY_ROOT.trim() : ''
  const envClientsDb = typeof process.env.JUSCITE_CLIENTS_BOOK_DB === 'string' ? process.env.JUSCITE_CLIENTS_BOOK_DB.trim() : ''
  const base = typeof config?.dataDir === 'string' && config.dataDir.trim() !== ''
    ? config.dataDir.trim()
    : (typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : '')
  if (envCasesDb !== '' && envClientsDb !== '') {
    return {
      casesDb: envCasesDb,
      caseRoot: envCasesRoot !== '' ? envCasesRoot : join(dirname(envCasesDb), 'juscite.cases.registry', 'cases'),
      clientsDb: envClientsDb,
    }
  }
  if (base === '') {
    throw new Error(
      'registry storage location unresolved: need config.dataDir / env JUSCITE_CASES_REGISTRY_DB+JUSCITE_CLIENTS_BOOK_DB / env JUSCITE_DATA_DIR'
      + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；'
      + '缺省拒开第二份数据面=fail-closed，不静默）',
    )
  }
  const modulesDir = join(base, 'modules')
  return {
    casesDb: envCasesDb !== '' ? envCasesDb : join(modulesDir, 'juscite.cases.registry.db'),
    caseRoot: envCasesRoot !== '' ? envCasesRoot : join(modulesDir, 'juscite.cases.registry', 'cases'),
    clientsDb: envClientsDb !== '' ? envClientsDb : join(modulesDir, 'juscite.clients.book.db'),
  }
}

/** detail tasks 域回环读面（日程待办域搬迁 2026-11-25：上游改 butler DSH 插件
 * 承接面 /api/juscite-butler/tasks?caseId=，经 plugin-api 分派行——原 runtime
 * /v1/juscite.tasks.board/tasks 行随搬迁退役；响应形状零变 {tasks,count}）。
 * 缺省/失败 = null（调用方转 tasks:[] + pending 具名，不冒充）。 */
async function tasksByCaseLoopback(caseId, requestHeaders = {}) {
  const base = typeof process.env.JUSCITE_RUNTIME_URL === 'string' ? process.env.JUSCITE_RUNTIME_URL.trim() : ''
  if (base === '') return null
  const target = new URL(base)
  if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) return null
  try {
    const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
    const res = await fetch(`${base}/v1/dsh/plugin-api/api/juscite-butler/tasks?caseId=${encodeURIComponent(caseId)}`, {
      method: 'GET',
      headers: { ...(requestHeaders.cookie ? { cookie: requestHeaders.cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(5_000),
      redirect: 'error',
    })
    if (!res.ok) return null
    const body = await res.json()
    return Array.isArray(body?.tasks) ? body.tasks : null
  } catch {
    return null
  }
}

// ===========================================================================
// P13-W23：案件分析读面投影（总览/运行/事件流/分区工作区）与发布登记
// 总览是投影不是第二事实源：读现 cases 库 case_ai_requests / audit_events 与
// 现 detail 聚合；发布只写 case_ai_requests.result.publish 并引用文书 ID。
// ===========================================================================

const AI_REQUEST_KINDS_SQL = "kind IN ('autoFill','analyzeImportFolder','recognizeContract')"
const AI_REQUEST_STATUSES = ['pending', 'reviewed', 'bridge_missing', 'failed', 'error', 'running', 'done', 'aborted', 'stale']

/** P13-W23：单条分析运行的版本基准/人工复核/发布状态投影（result JSON 坏数据按未复核处理）。 */
export function runStale(caseRow, run) {
  let result = run?.result ?? null
  if (typeof result === 'string') {
    try { result = JSON.parse(result) } catch { result = null }
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) result = null
  const raw = result?.inputRevision
  const revision = raw === null || raw === undefined || raw === '' ? 0 : Number(raw)
  const basisRevision = Number.isFinite(revision) ? revision : 0
  const currentRevision = Number(caseRow?.revision ?? 0)
  return {
    stale: basisRevision < currentRevision,
    basisRevision,
    reviewed: !!result?.decision,
    published: !!result?.publish,
  }
}

/** P13-W23：case_ai_requests 单行 → 运行读面（解析失败原样列出并标 parse_error）。 */
function analysisRunRow(row, caseRow) {
  let result = null
  let parseError = false
  if (row.result !== null && row.result !== undefined && row.result !== '') {
    try { result = JSON.parse(row.result) } catch { parseError = true }
  }
  const parsed = result && typeof result === 'object' && !Array.isArray(result) ? result : null
  return {
    id: row.id,
    kind: ['autoFill', 'analyzeImportFolder', 'recognizeContract', 'reaggregate', 'case_profile_extract'].includes(row.kind) ? row.kind : 'autoFill',
    caseId: row.case_id,
    targetPath: row.target_path,
    status: AI_REQUEST_STATUSES.includes(row.status) ? row.status : 'pending',
    errorCode: row.error_code,
    result: parseError ? row.result : parsed,
    ...(parseError ? { parse_error: true } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...runStale(caseRow, { result: parsed }),
    suggestion: parsed?.suggestion ?? null,
    finalText: parsed?.finalText ?? null,
    decision: parsed?.decision ?? null,
    reason: parsed?.reason ?? null,
  }
}

function parsePositiveLimit(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) throw new NamedApiError('validation_error', 'limit 须为正整数', 400)
  return Math.min(value, max)
}

function parsePagingOffset(raw) {
  if (raw === undefined || raw === null || raw === '') return 0
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) throw new NamedApiError('validation_error', 'offset 须为非负整数', 400)
  return value
}

/** P13-W23：GET /analysis/runs 的运行页（SQL 分页，只读 case_ai_requests；不一次载全量）。 */
export function analysisAiRuns(cases, query = {}) {
  const caseId = assertSafeCaseId(query.caseId ?? '')
  const caseRow = cases.get(caseId)
  if (!caseRow) throw new NamedApiError('not_found', `case not found: ${caseId}`, 404)
  const limit = parsePositiveLimit(query.limit, 20, 200)
  const offset = parsePagingOffset(query.offset)
  const where = `${AI_REQUEST_KINDS_SQL} AND case_id = ?`
  const total = Number(cases.db.prepare(`SELECT COUNT(*) AS n FROM case_ai_requests WHERE ${where}`).get(caseId).n)
  const rows = cases.db.prepare(`SELECT * FROM case_ai_requests WHERE ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`).all(caseId, limit, offset)
  return { runs: rows.map((row) => analysisRunRow(row, caseRow)), total, offset, limit }
}

/**
 * P13-W52（C014）：派生产物陈旧标记读面——GET /analysis/stale 的 caseId-only sweep 分支
 * （runId 分支＝P04-W05 单产物 reasons 读，注册点在 case-analysis.js：exact 路由单注册，
 * 按 query 分支共用同一路由名）。对带输入谱系（result JSON inputs.evidenceIds
 * [{id,revision}]）的 case_ai_requests 行逐条比对当前证据 revision：任一方向漂移即
 * 「原输入已变化（列 file 名）」（迟到产物带实际输入版本提交后随旧源比同样标 stale）；
 * 无谱系/登记证据已不存在/未知输入类型一律「未核」，不重算不冒充。静态六条规则纯匹配
 * 零外呼零时钟（云同步明确不接）；旧结果版本保留，刷新由用户显式触发，本读面只读不改行。
 */
export function analysisStaleSweep(cases, evidenceStore, rawCaseId) {
  const id = assertSafeCaseId(rawCaseId ?? '')
  if (!cases.get(id)) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
  const liveEvidence = (evidenceId) => evidenceStore?.db
    .prepare('SELECT name, revision FROM evidence_records WHERE id = ? AND case_id = ? AND deleted_at IS NULL')
    .get(evidenceId, id) ?? null
  const results = cases.listAiRequests({ caseId: id, limit: 200 }).map((row) => {
    const registered = Array.isArray(row.result?.inputs?.evidenceIds)
      ? row.result.inputs.evidenceIds.filter((item) => item && typeof item.id === 'string' && Number.isSafeInteger(item.revision))
      : []
    if (!registered.length) return { id: row.id, kind: row.kind, stale: null, reason: '未核：无输入谱系' }
    const resolved = [], lost = []
    for (const item of registered) {
      const live = liveEvidence(item.id)
      if (live) resolved.push({ id: item.id, name: live.name, revision: item.revision, current: live.revision, sourceType: 'file' })
      else lost.push(item.id)
    }
    if (!resolved.length) return { id: row.id, kind: row.kind, stale: null, reason: '未核：登记证据已不存在' }
    const mark = checkStale(row, resolved)
    if (mark.stale === false && lost.length) return { id: row.id, kind: row.kind, stale: null, reason: '未核：登记证据已不存在' }
    return { id: row.id, kind: row.kind, stale: mark.stale, reason: mark.reason }
  })
  return { results, ruleVersion: RULE_VERSION, scope: '静态规则匹配；旧结果版本保留，刷新由用户显式触发' }
}

// ===========================================================================
// 挂载面（33 条 exact 路由 + 审计账统一读出口）
// ===========================================================================

/**
 * 挂载案件域承接面（#124 批1b）。原 runtime 41 通道形状映射（PATCH/DELETE/:id
 * → 动词路由 + body/query 传 id；响应 JSON 逐字段保持 runtime 版）：
 *
 *   cases（M01/M02 + B4 后续 + manifest，29 条）：
 *   POST|GET /cases                     ← POST|GET /v1/juscite.cases.registry/cases
 *   GET      /cases/search?q=&limit=    ← GET  /cases/search
 *   GET      /cases/get?id=             ← GET  /cases/:id
 *   POST     /cases/update {id,...}     ← PATCH /cases/:id
 *   POST     /cases/delete {id}         ← DELETE /cases/:id
 *   GET      /cases/detail?id=          ← GET  /cases/:id/detail
 *   POST     /cases/summary {id,summary}         ← PATCH /cases/:id/summary
 *   POST     /cases/strategies {id,...}          ← PATCH /cases/:id/strategies
 *   POST     /cases/risk-update {id,risk}        ← PATCH /cases/:id/risk
 *   POST     /parties/add {caseId,name,...}      ← POST /cases/:id/parties
 *   GET      /parties/list?caseId=               ← GET  /cases/:id/parties
 *   POST     /parties/delete {caseId,partyId}    ← DELETE /cases/:id/parties/:partyId
 *   POST     /stages/add {caseId,name,dueDate?}  ← POST /cases/:id/stages
 *   POST     /stages/complete {caseId,stageId,materialsManifestRef?} ← POST …/complete
 *   POST     /stages/date {stageId,dueDate}      ← PATCH /cases/:id/stages/:stageId/date
 *   POST     /notes/add {caseId,body}            ← POST /cases/:id/notes
 *   POST|GET /conflicts                          ← POST|GET /conflicts
 *   POST     /conflicts/resolve {id,outcome?}    ← POST /conflicts/:id/resolve
 *   POST     /import/scan {folderPath}           ← 同名
 *   GET      /import/default-folder              ← 同名
 *   POST     /import {folderPath}                ← 同名
 *   POST     /import/create {folderPath,owner?}  ← 同名
 *   POST     /autofill {caseId}                  ← POST /cases/:id/autofill（501 具名）
 *   POST     /import/analyze {folderPath}        ← 同名（501 具名）
 *   POST     /recognize-contract {filePath}      ← 同名（501 具名）
 *   GET      /ai-requests?kind=&caseId=&limit=   ← 同名
 *   POST|GET /manifest                           ← POST|GET /cases/:id/manifest
 *   clients（M03，4 条）：
 *   POST|GET /clients                    ← POST|GET /v1/juscite.clients.book/clients
 *   POST     /clients/update {id,...}    ← PATCH /clients/:id
 *   POST     /clients/delete {id}        ← DELETE /clients/:id（删除保护 409）
 *   GET      /clients/cases?id=          ← GET  /clients/:id/cases
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ dataDir?: string, casesDb?: string, caseRoot?: string, clientsDb?: string }} [config] - deployment configuration.
 * @param {{ evidenceStore?: import('./index.js').EvidenceStore }} [deps] - shared in-package stores.
 * @returns {{ cases: CasesRegistryStore, clients: ClientsBookStore }} store handles（index.js apply 统一 dispose）。
 */
export function mountRegistryFace(ctx, config, deps = {}) {
  const paths = resolveRegistryPaths(config)
  const cases = new CasesRegistryStore(paths.casesDb, paths.caseRoot)
  cases.evidenceStore = deps.evidenceStore ?? null
  const clients = new ClientsBookStore(paths.clientsDb)
  const access = cases.access = createCaseAccess(cases.db,{cases,clients,evidenceStore:deps.evidenceStore},ctx)
  ctx.effect(() => () => cases.close())
  ctx.effect(() => () => clients.close())

  const evidenceByCase = (caseId) => (deps.evidenceStore ? deps.evidenceStore.listByCase(caseId) : [])
  // P13-W17 K0173：日志挂材料用它校验本案归属（材料 id 集合）。
  const evidenceIdsOfCase = (caseId) => evidenceByCase(caseId).map((row) => row.id)

  /** 路由包装：NamedApiError → {code,message,...extra} + 对应 status；未预期 → 500。 */
  const regRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        if(path.startsWith('/import')&&request.method==='POST'&&(request.headers.get('sec-fetch-site')==='cross-site'||
          request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin))
          throw new NamedApiError('forbidden','仅可从本机提交导入',403)
        return json(await access.route(path,request,()=>handler(request)))
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`)

  /** body 解析（buffered JSON；坏体 = validation_error 400）。 */
  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try {
      return JSON.parse(text)
    } catch {
      throw new NamedApiError('validation_error', 'request body must be valid JSON')
    }
  }
  const q = (request, key) => new URL(request.url).searchParams.get(key)
  // P13-W18（C101 保留薄行为）邮箱重复提示闸：保守归一化=仅去首尾空白+统一小写，
  // 不去点、不把邮箱当主体 ID、不自动合并（沿用 fullToHalf 的保守变换口径）。
  // 与 contacts.js 同一定义两处各自局部定义（不新增共享模块）。全表扫描 client，
  // 命中他档即 409 contact_duplicate_hint（携带 existingId）。
  const normalizeEmailHint = (value) => { const text = String(value || '').trim().toLowerCase(); return text.includes('@') ? text : '' }
  const contactDuplicateHit = (normalized, excludeId) => {
    if (!normalized) return undefined
    return clients.db.prepare('SELECT id,name,contact FROM client').all()
      .find((row) => normalizeEmailHint(row.contact) === normalized && row.id !== excludeId)
  }
  const contactDuplicateError = (hit) => new NamedApiError(
    'contact_duplicate_hint',
    `已存在使用同一邮箱（忽略大小写与首尾空白）的档案：${hit.name}（${hit.id}）；请核对后选择该档案或改用其他联系方式，未自动合并。`,
    409,
    { existingId: hit.id },
  )
  const requireCase = (caseId) => {
    const id = assertSafeCaseId(caseId)
    if (!cases.get(id)) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    return id
  }

  // P03-W13（A0587）：建案/改名后同步一次案件工作区 AGENTS.md 待办块——经回环投
  // butler /tasks/workspace-sync（其内用现 syncCaseWorkspaceTodos，待办清单以 butler
  // 库为准）。附属面 fail-silent：同步失败不阻断建案/改名主操作（回环未接通/但ler
  // 未挂载时静默，与技术储备原型 syncCaseTodos 收敛语义一致）。
  const syncWorkspaceAfterCaseWrite = caseId => {
    try {
      const headers = { ...(ctx.connection?.requestHeaders?.() ?? {}) }
      businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/workspace-sync', { caseId }, headers)
        .catch(() => { /* 附属面：同步失败不回滚主操作 */ })
    } catch { /* 同步入口构造失败同样不阻断主操作 */ }
  }

  // ---- cases CRUD ----
  regRoute('/cases', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
        throw new NamedApiError('validation_error', 'case needs a non-empty string title')
      }
      if (b.id !== undefined && b.id !== null) assertSafeCaseId(b.id)
      for (const key of ['caseNo', 'party', 'owner', 'stage']) {
        if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
          throw new NamedApiError('validation_error', `case ${key} must be a string`)
        }
      }
      const created = cases.create({
        ...(typeof b.id === 'string' ? { id: b.id } : {}),
        title: b.title,
        ...(typeof b.caseNo === 'string' ? { caseNo: b.caseNo } : {}),
        ...(typeof b.party === 'string' ? { party: b.party } : {}),
        ...(typeof b.owner === 'string' ? { owner: b.owner } : {}),
        ...(typeof b.stage === 'string' ? { stage: b.stage } : {}),
      })
      syncWorkspaceAfterCaseWrite(created.id)
      return created
    }
    const limit = q(request, 'limit')
    const workspaceId = q(request, 'workspaceId') || ''
    const rows = cases.list({ ...(limit !== null ? { limit: Number(limit) } : {}) })
      .filter((row) => caseBelongsToWorkspace(cases.db, row.id, workspaceId))
    return { cases: rows, count: rows.length }
  })

  regRoute('/cases/search', ['GET', 'HEAD'], async (request) => {
    const search = q(request, 'q') ?? ''
    if (!search.trim()) throw new NamedApiError('validation_error', 'cases search needs a non-empty q')
    const limitRaw = q(request, 'limit')
    const offsetRaw = q(request, 'offset')
    const workspaceId = q(request, 'workspaceId') || ''
    let limit = 200
    if (limitRaw !== null) {
      const parsed = Number(limitRaw)
      if (!Number.isFinite(parsed) || parsed < 1) throw new NamedApiError('validation_error', 'cases search limit must be a positive integer')
      limit = Math.min(Math.floor(parsed), 200)
    }
    const parsedOffset = offsetRaw === null ? 0 : Number(offsetRaw)
    const offset = Number.isFinite(parsedOffset) && Number.isInteger(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0
    const matched = cases.search(search, { all: true })
      .filter((row) => caseBelongsToWorkspace(cases.db, row.id, workspaceId))
    const total = matched.length
    const rows = matched.slice(offset, offset + limit)
    return { cases: rows, count: rows.length, total, offset, limit, q: search }
  })

  regRoute('/cases/get', ['GET', 'HEAD'], async (request) => {
    const id = assertSafeCaseId(q(request, 'id') ?? '')
    const workspaceId = q(request, 'workspaceId') || ''
    const c = cases.get(id)
    if (!c) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    if (workspaceId && !caseBelongsToWorkspace(cases.db, id, workspaceId)) throw new NamedApiError('not_found', `case not found in workspace: ${id}`, 404)
    return c
  })

  regRoute('/cases/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', 'case update needs a string id')
    }
    const id = assertSafeCaseId(b.id)
    if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) {
      throw new NamedApiError('validation_error', 'case title must be a non-empty string')
    }
    for (const key of ['caseNo', 'party', 'owner', 'stage']) {
      if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
        throw new NamedApiError('validation_error', `case ${key} must be a string`)
      }
    }
    const updated = cases.update(id, {
      ...(typeof b.title === 'string' ? { title: b.title } : {}),
      ...(b.caseNo !== undefined ? { caseNo: b.caseNo === null ? null : String(b.caseNo) } : {}),
      ...(b.party !== undefined ? { party: b.party === null ? null : String(b.party) } : {}),
      ...(b.owner !== undefined ? { owner: b.owner === null ? null : String(b.owner) } : {}),
      ...(typeof b.stage === 'string' ? { stage: b.stage } : {}),
    }, b.expectedRevision)
    if (!updated) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    // P03-W13（A0587）：改名（含任何主档更新）后同步一次案件工作区待办块
    if (typeof b.title === 'string') syncWorkspaceAfterCaseWrite(id)
    return updated
  })

  regRoute('/cases/delete', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', 'case delete needs a string id')
    }
    const id = assertSafeCaseId(b.id)
    // P13-W17 K0461：删除=移入回收站（软删不动笔记与子表；原六表外引用检查随物理删除
    // 语义移入 /cases/purge，keepNotes 分支随之移除——软删本就保留全部笔记）。
    if (!cases.softDelete(id)) {
      throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    }
    const row = cases.db.prepare('SELECT deleted_at FROM cases WHERE id = ?').get(id)
    return { trashed: true, id, deletedAt: row?.deleted_at ?? '' }
  })

  // ---- P13-W17 K0461 回收站三动词 + K0171 组合建档 ----
  regRoute('/cases/trash', ['GET', 'HEAD'], async (request) => {
    const limit = q(request, 'limit')
    const rows = cases.db
      .prepare("SELECT * FROM cases WHERE deleted_at <> '' ORDER BY deleted_at DESC, id LIMIT ?")
      .all(clampLimit(limit, 200))
    return { cases: rows, count: rows.length }
  })

  regRoute('/cases/restore', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !Number.isSafeInteger(b.expectedRevision) || b.expectedRevision < 1) {
      throw new NamedApiError('validation_error', 'case restore needs a string id and a positive integer expectedRevision')
    }
    return cases.restore(assertSafeCaseId(b.id), b.expectedRevision)
  })

  regRoute('/cases/purge', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', 'case purge needs a string id')
    }
    if (!cases.purge(assertSafeCaseId(b.id))) throw new NamedApiError('not_found', `case not found: ${b.id}`, 404)
    return { purged: true, id: b.id }
  })

  regRoute('/cases/bundle', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object') throw new NamedApiError('validation_error', 'bundle needs a JSON object body')
    // 工作台表单传 {title,party,opponent,firstNote}（委托方/对方→两方当事人）；
    // 也接受 parties 数组直传（K0171 子项校验在 createBundle 内做，role 越域在此暴露）。
    const parties = Array.isArray(b.parties)
      ? b.parties
      : [
          ...(typeof b.party === 'string' && b.party.trim() ? [{ name: b.party, role: 'CLIENT' }] : []),
          ...(typeof b.opponent === 'string' && b.opponent.trim() ? [{ name: b.opponent, role: 'OPPOSING_PARTY' }] : []),
        ]
    return cases.createBundle({ title: b.title, parties, ...(b.firstNote !== undefined ? { firstNote: b.firstNote } : {}) })
  })

  regRoute('/cases/detail', ['GET', 'HEAD'], async (request) => {
    const id = assertSafeCaseId(q(request, 'id') ?? '')
    const workspaceId = q(request, 'workspaceId') || ''
    if (workspaceId && !caseBelongsToWorkspace(cases.db, id, workspaceId)) throw new NamedApiError('not_found', `case not found in workspace: ${id}`, 404)
    // 跨模块软引用包内化：clientOfCase/roster=本包 stores；tasks=runtime 读面回环
    //（env 缺省/失败=空数组+pending 具名）；evidence=本包证据面（原 pending 域转正）。
    const clientName = cases.get(id)?.party ?? null
    const client = clientName && !access.team ? clients.list({ limit: 500 }).find((cl) => cl.name === clientName) ?? null : null
    const tasks = await tasksByCaseLoopback(id, ctx.connection.requestHeaders?.() ?? {})
    return cases.detail(id, {
      clientOfCase: () => client,
      roster: () => clients.list({ limit: 500 }).map((c) => c.name),
      tasksByCase: () => tasks ?? [],
      scheduleByCase: () => [],
      evidenceByCase:caseId=>evidenceByCase(caseId).map(item=>{
        try{return {...item,sourceAvailable:!!item.sourcePath&&!!statSync(item.sourcePath,{throwIfNoEntry:false})?.isFile()}}
        catch(error){return {...item,sourceAvailable:false,sourceError:error.message}}
      }),
      ...(tasks === null ? { pendingModules: ['juscite.documents(M04)', 'tasks 读面回环缺 env（JUSCITE_RUNTIME_URL）', 'schedule caseId 维度', 'ai_artifacts', 'redaction_source'] } : {}),
    })
  })

  const setFieldRoute = (path, field, what) => regRoute(path, ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', `case ${what} needs a string id`)
    }
    if (!b[what] || typeof b[what] !== 'string') {
      throw new NamedApiError('validation_error', `case ${what} needs a string ${what}`)
    }
    const updated = cases.setField(assertSafeCaseId(b.id), field, b[what], b.expectedRevision)
    if (!updated) throw new NamedApiError('not_found', `case not found: ${b.id}`, 404)
    return updated
  })
  setFieldRoute('/cases/summary', 'summary', 'summary')
  setFieldRoute('/cases/strategies', 'strategies', 'strategies')
  setFieldRoute('/cases/risk-update', 'risk', 'risk')

  // ---- M02 当事人 / 阶段 / 笔记 ----
  regRoute('/parties/add', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') {
      throw new NamedApiError('validation_error', 'party add needs a string caseId')
    }
    const caseId = requireCase(b.caseId)
    if (!b || typeof b.name !== 'string' || !b.name.trim()) {
      throw new NamedApiError('validation_error', 'party needs a non-empty string name')
    }
    if (b.role !== undefined && (typeof b.role !== 'string' || !b.role.trim())) {
      throw new NamedApiError('validation_error', 'party role must be a non-empty string')
    }
    if (b.clientName !== undefined && b.clientName !== null && typeof b.clientName !== 'string') {
      throw new NamedApiError('validation_error', 'party clientName must be a string')
    }
    const role = typeof b.role === 'string' && b.role.trim() ? b.role : 'party'
    // M02 验收草案「加当事人自动触发冲突记录」：同名当事人已存在即落 conflict_checks。
    const dup = cases.listParties(caseId).find((p) => p.name === b.name)
    if (b.clientId !== undefined && b.clientId !== null && typeof b.clientId !== 'string') {
      throw new NamedApiError('validation_error', 'party clientId must be a string')
    }
    const added = cases.addParty({
      caseId,
      name: b.name,
      role,
      ...(typeof b.clientName === 'string' ? { clientName: b.clientName } : {}),
      ...(typeof b.clientId === 'string' && b.clientId.trim() ? { clientId: b.clientId.trim() } : {}),
    })
    if (dup) cases.checkConflict(b.name, clients.list({ limit: 500 }).map((c) => c.name))
    return { party: added, duplicateConflictRecorded: Boolean(dup) }
  })

  regRoute('/parties/list', ['GET', 'HEAD'], async (request) => {
    const caseId = requireCase(q(request, 'caseId') ?? '')
    const parties = cases.listParties(caseId)
    return { parties, count: parties.length }
  })

  regRoute('/parties/delete', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.partyId !== 'string') {
      throw new NamedApiError('validation_error', 'party delete needs string caseId and partyId')
    }
    const caseId = assertSafeCaseId(b.caseId)
    if (!cases.removeParty(caseId, b.partyId)) {
      throw new NamedApiError('not_found', `party not found in case: ${b.partyId}`, 404)
    }
    return { removed: true, id: b.partyId, caseId }
  })

  // P13-W17 K0172 当事人编辑：当事人无独立版本，跟随案件 revision——
  // 带 expectedRevision 时经 mutateCase 比对（不等抛既有 revision_conflict 409），事务内改行。
  regRoute('/parties/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.partyId !== 'string') {
      throw new NamedApiError('validation_error', 'party update needs string caseId and partyId')
    }
    const caseId = requireCase(b.caseId)
    const patch = {}
    if (b.name !== undefined) patch.name = b.name
    if (b.role !== undefined) patch.role = b.role
    if (access.team && b.clientId) {
      const visible = await access.visibleCaseIds(access.state().actor)
      const links = typeof b.clientId === 'string' ? cases.db.prepare('SELECT case_id FROM case_parties WHERE client_id=?').all(b.clientId) : []
      if (!links.some(row => visible.has(row.case_id))) throw new NamedApiError('not_found','当事人档案不存在',404)
      await access.must(caseId, 'edit')
    }
    if (b.clientId !== undefined) patch.clientId = b.clientId
    const party = b.expectedRevision === undefined
      ? cases.updateParty(caseId, b.partyId, patch)
      : cases.mutateCase(caseId, b.expectedRevision, () => cases.updateParty(caseId, b.partyId, patch))
    return { party }
  })

  regRoute('/stages/add', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') {
      throw new NamedApiError('validation_error', 'stage add needs a string caseId')
    }
    const caseId = requireCase(b.caseId)
    if (typeof b.name !== 'string' || !b.name.trim()) {
      throw new NamedApiError('validation_error', 'stage needs a non-empty string name')
    }
    if (b.dueDate !== undefined && b.dueDate !== null && typeof b.dueDate !== 'string') {
      throw new NamedApiError('validation_error', 'stage dueDate must be a string (ISO date)')
    }
    const stage = cases.addStage({
      caseId,
      name: b.name,
      ...(typeof b.dueDate === 'string' ? { dueDate: b.dueDate } : {}),
    })
    return { stage }
  })

  regRoute('/stages/complete', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.stageId !== 'string') {
      throw new NamedApiError('validation_error', 'stage complete needs string caseId and stageId')
    }
    const caseId = requireCase(b.caseId)
    if (b.materialsManifestRef !== undefined) cases.verifyManifestRef(caseId, b.materialsManifestRef)
    if (cases.getStage(b.stageId)?.caseId !== caseId) throw new NamedApiError('not_found', '工作节点不属于当前案件', 404)
    const res = cases.completeStage(b.stageId)
    if ('notFound' in res) throw new NamedApiError('not_found', `stage not found: ${b.stageId}`, 404)
    if ('conflict' in res) throw new NamedApiError('conflict', `stage already done: ${b.stageId}`, 409)
    return res.stage
  })

  regRoute('/stages/date', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.stageId !== 'string') {
      throw new NamedApiError('validation_error', 'stage date needs a string stageId')
    }
    if (b.dueDate !== null) requireCalendarDate(b.dueDate, '节点日期')
    if (b.caseId !== undefined && cases.getStage(b.stageId)?.caseId !== b.caseId) throw new NamedApiError('not_found', '工作节点不属于当前案件', 404)
    const stage = cases.setStageDate(b.stageId, b.dueDate)
    if (!stage) throw new NamedApiError('not_found', `stage not found: ${b.stageId}`, 404)
    return stage
  })

  regRoute('/notes/add', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') {
      throw new NamedApiError('validation_error', 'note add needs a string caseId')
    }
    const caseId = requireCase(b.caseId)
    if (typeof b.body !== 'string' || !b.body.trim()) {
      throw new NamedApiError('validation_error', 'note needs a non-empty string body')
    }
    return cases.addNote({ caseId, body: b.body })
  })

  // ---- P13-W17 K0173 日志版本与材料挂接（主审改口 2026-12-10：并入 P07-W01 notes 主档，
  // 不改 cases/notes.js、不动主档表结构；正文编辑沿用主档 CAS，/notes/update 不在本包注册）----
  /** NoteApiError → NamedApiError 映射（与 notes.js 同语义：PRECONDITION_FAILED=revision_conflict
   * 409 信封原样透传；其余按 code/status 具名透传）。 */
  const rethrowNoteError = (error) => {
    if (error instanceof NoteApiError && error.code === 'PRECONDITION_FAILED') {
      throw new NamedApiError('revision_conflict', error.message, 409, error.conflict ?? {})
    }
    if (error instanceof NoteApiError) {
      const status = error.httpStatus ?? ({ BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409, DUPLICATE_NAME: 409 }[error.code] ?? 500)
      throw new NamedApiError(error.code, error.message, status, error.conflict ?? {})
    }
    throw error
  }
  /** 组装单条办案日志行：主档正文 + 本库两新表的 versions/materials（含主档 revision，
   * 供保存新版本时携 expectedRevision）。 */
  const assembleNoteRow = (noteId) => {
    const note = cases.notesStore.getNote({ id: noteId })
    return {
      id: note.id,
      caseId: typeof note.notebookId === 'string' && note.notebookId.startsWith('nb_') ? note.notebookId.slice(3) : (note.caseId ?? null),
      body: note.content,
      createdAt: note.createdAt,
      revision: note.revision,
      materials: cases.db.prepare('SELECT material_id FROM case_note_materials WHERE note_id = ? ORDER BY bound_at ASC, material_id').all(noteId).map((row) => row.material_id),
      versions: cases.db.prepare('SELECT seq, body, edited_at FROM case_note_versions WHERE note_id = ? ORDER BY seq ASC').all(noteId).map((row) => ({ seq: row.seq, body: row.body, editedAt: row.edited_at })),
    }
  }
  const requireCaseNote = (caseId, noteId) => {
    const note = cases.notesStore.getNote({ id: noteId })
    if (note.notebookId !== `nb_${caseId}`) throw new NamedApiError('not_found', '笔记不存在或不属于该案件', 404)
    return note
  }

  regRoute('/notes/save-version', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.noteId !== 'string' || typeof b.body !== 'string' || !b.body.trim()) {
      throw new NamedApiError('validation_error', 'note save-version needs string caseId/noteId and a non-empty string body')
    }
    const caseId = requireCase(b.caseId)
    if (!cases.notesStore) throw new NamedApiError('internal_error', '笔记主档未挂载，无法保存日志版本', 500)
    const cur = requireCaseNote(caseId, b.noteId)
    // 先过主档 CAS（expectedRevision 直传主档，409 原样透传），失败零写入（含版本账）。
    try {
      cases.notesStore.updateNote({ id: b.noteId, contentJson: noteSpaceLegacyTextToJson(b.body), ...(b.expectedRevision !== undefined ? { baseRevision: b.expectedRevision } : {}) })
    } catch (error) {
      rethrowNoteError(error)
    }
    // 主档写成功后把旧正文落版本账（seq 按篇自增；版本行只存旧正文与时间，挂接为现状视图）。
    const seq = Number(cases.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM case_note_versions WHERE note_id = ?').get(b.noteId).seq)
    cases.db.prepare('INSERT INTO case_note_versions (note_id, seq, body, edited_at) VALUES (?, ?, ?, ?)').run(b.noteId, seq, cur.content, Date.now())
    return assembleNoteRow(b.noteId)
  })

  regRoute('/notes/materials', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.noteId !== 'string' || typeof b.materialId !== 'string') {
      throw new NamedApiError('validation_error', 'note materials needs string caseId/noteId/materialId')
    }
    const caseId = requireCase(b.caseId)
    if (!cases.notesStore) throw new NamedApiError('internal_error', '笔记主档未挂载，无法挂接材料', 500)
    requireCaseNote(caseId, b.noteId)
    // 材料属本案校验（deps.evidenceStore.listByCase）；异案/不存在 → 400 具名。
    if (!evidenceIdsOfCase(caseId).includes(b.materialId)) {
      throw new NamedApiError('validation_error', '材料不存在或不属于本案', 400)
    }
    // 追加去重（重复挂接幂等）；解绑只删本表行，不动证据面。
    if (!cases.db.prepare('SELECT 1 FROM case_note_materials WHERE note_id = ? AND material_id = ?').get(b.noteId, b.materialId)) {
      cases.db.prepare('INSERT INTO case_note_materials (note_id, material_id, bound_at) VALUES (?, ?, ?)').run(b.noteId, b.materialId, Date.now())
    }
    return assembleNoteRow(b.noteId)
  })

  regRoute('/notes/item', ['GET', 'HEAD'], async (request) => {
    const id = q(request, 'id') ?? ''
    if (!cases.notesStore) throw new NamedApiError('internal_error', '笔记主档未挂载', 500)
    try {
      return assembleNoteRow(id)
    } catch (error) {
      // 主档无此篇 → 404 具名（registry 惯例小写码）；其余 NoteApiError 走通用映射。
      if (error instanceof NoteApiError && error.code === 'NOT_FOUND') {
        throw new NamedApiError('not_found', '笔记不存在或不属于该案件', 404)
      }
      rethrowNoteError(error)
    }
  })

  // ---- M02 冲突 ----
  regRoute('/conflicts', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b !== 'object' || typeof b.queryName !== 'string' || (!b.queryName.trim() && !(b.detailed===true&&typeof b.idNumber==='string'&&b.idNumber.trim()))) {
        throw new NamedApiError('validation_error', 'conflict check needs a non-empty string queryName')
      }
      let row
      if(b.detailed===true){
        for(const key of ['idNumber','idType','clientId','queryRole'])if(b[key]!==undefined&&typeof b[key]!=='string')throw new NamedApiError('validation_error',`冲突检索${key}须为文本`)
        const role=b.queryRole||'OPPOSING_PARTY'
        if(!ROLES.includes(role))throw new NamedApiError('validation_error','冲突检索角色无效')
        if(access.team&&b.clientId)throw new NamedApiError('not_found','案件不存在',404)
        const client=b.clientId?clients.get(b.clientId):null
        if(b.clientId&&!client)throw new NamedApiError('not_found','检索主体档案不存在',404)
        const profile=client?.profile||{},credit=profile.entityType!=='person'&&profile.creditCode
        const roster=clients.db.prepare('SELECT id FROM client ORDER BY id').all().map(row=>clients.get(row.id))
        row=cases.checkConflict(client?.name||b.queryName.trim(),roster,{detailed:true,queryRole:role,clientId:client?.id||'',idNumber:client?credit||profile.idNumber||'':b.idNumber||'',idType:client?credit?'credit_code':profile.idType||'':b.idType||''})
      }else row=cases.checkConflict(b.queryName, clients.list({ limit: 500 }).map((c) => c.name))
      return { check: row, hit: row.hitParty !== null || row.hitSource !== null }
    }
    const status = q(request, 'status') ?? undefined
    if (status && status !== 'open' && status !== 'resolved') {
      throw new NamedApiError('validation_error', "conflict status filter must be 'open' | 'resolved'")
    }
    const limit = q(request, 'limit')
    const checks = cases.listConflicts({ ...(status ? { status } : {}), ...(limit !== null ? { limit: Number(limit) } : {}) })
    return { checks, count: checks.length }
  })

  regRoute('/conflicts/item',['GET','HEAD'],request=>{
    const check=cases.getConflict(q(request,'id')||'')
    if(!check)throw new NamedApiError('not_found','冲突检索记录不存在',404)
    return {check}
  })
  regRoute('/conflicts/records',['GET','HEAD'],request=>{
    const needle=(q(request,'q')||'').toLocaleLowerCase(),classification=q(request,'classification')||'',page=Number(q(request,'page')||1),pageSize=Number(q(request,'pageSize')||50)
    if(classification&&!['direct','historical','unknown'].includes(classification)||!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>200)throw new NamedApiError('validation_error','冲突历史筛选或页码无效')
    const records=cases.db.prepare('SELECT * FROM conflict_checks ORDER BY created_at DESC,id').all().filter(row=>access.ownsCheck(row.id)).map(row=>access.clip(rowToConflict(row))).filter(row=>(!needle||[row.queryName,row.id,row.hitDetail?.query?.idNumber,row.hitDetail?.review?.note].some(value=>String(value||'').toLocaleLowerCase().includes(needle)))&&(!classification||row.hitDetail?.hits.some(hit=>(hit.classification||'unknown')===classification)))
    return {records:records.slice((page-1)*pageSize,page*pageSize),total:records.length,page,pageSize}
  })

  regRoute('/conflicts/resolve', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', 'conflict resolve needs a string id')
    }
    if (b.outcome !== undefined && b.outcome !== 'dismissed' && b.outcome !== 'confirmed') {
      throw new NamedApiError('validation_error', "conflict resolve outcome must be 'dismissed' | 'confirmed'")
    }
    const row = cases.resolveConflict(b.id,b.conclusion===undefined?undefined:{conclusion:b.conclusion,note:b.note,reviewer:access.team?access.state().actor.principalId:b.reviewer,expectedRevision:b.expectedRevision})
    if (!row) throw new NamedApiError('not_found', `conflict check not found: ${b.id}`, 404)
    return row
  })

  regRoute('/cases/reconnect-dir', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', 'reconnect-dir needs a string id')
    }
    return cases.reconnectCaseDirectory(assertSafeCaseId(b.id), b.expectedRevision, b.candidateDir, { confirm: b.confirm === true })
  })

  // P12-W11 (A0358): 全所跨案利冲扫描路由（覆盖在办/归档/隔离案，隔离命中默认 masked+计数）。
  regRoute('/conflicts/scan', ['POST'], async (request) => {
    const b = await readBody(request)
    const roster = clients.list({ limit: 500 })
    return cases.scanFirmConflicts({
      queries: b?.queries,
      scope: b?.scope === 'active' ? 'active' : 'all',
      roster,
      isolatedCaseIds: Array.isArray(b?.isolatedCaseIds) ? b.isolatedCaseIds : [],
      allowIsolatedDetail: b?.allowIsolatedDetail === true,
    })
  })

  regRoute('/clients/facts', ['GET', 'HEAD'], async (request) => {
    const id = q(request, 'id') || ''
    const facts = clients.getFacts(id)
    if (!facts) throw new NamedApiError('not_found', `当事人档案不存在: ${id}`, 404)
    return { facts }
  })

  // P12-W11 (A0468): 供应商台账路由（复用 client 档案 supplier 角色 + 嵌套联系人 CRUD + 按币种分组统计）。
  regRoute('/vendors', ['GET', 'HEAD'], async (request) => {
    const limit = q(request, 'limit')
    const linkedClientIds = new Set(
      cases.db.prepare("SELECT DISTINCT client_id FROM case_parties WHERE role='CLIENT' AND client_id<>''").all().map((r) => String(r.client_id)),
    )
    const vendors = clients.listVendors({ ...(limit !== null ? { limit: Number(limit) } : {}) })
      .map((v) => ({ ...v, isRetainedClient: linkedClientIds.has(v.id) }))
    return { vendors, count: vendors.length }
  })
  regRoute('/vendors/contacts', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      return { contact: clients.addVendorContact(b?.clientId, b) }
    }
    const clientId = q(request, 'clientId') || ''
    const contacts = clients.listVendorContacts(clientId)
    return { contacts, count: contacts.length }
  })
  regRoute('/vendors/contacts/update', ['POST'], async (request) => {
    const b = await readBody(request)
    return { contact: clients.updateVendorContact(b?.id, b, b?.expectedRevision) }
  })
  regRoute('/vendors/contacts/delete', ['POST'], async (request) => {
    const b = await readBody(request)
    return clients.deleteVendorContact(b?.id)
  })
  regRoute('/vendors/stats', ['POST'], async (request) => {
    const b = await readBody(request)
    const entries = Array.isArray(b?.amounts) ? b.amounts : []
    const byCurrency = {}
    for (const item of entries) {
      const cur = (typeof item?.currency === 'string' && item.currency.trim()) ? item.currency.trim().toUpperCase() : 'UNKNOWN'
      const amt = Number(item?.amount ?? 0)
      if (!Number.isFinite(amt)) continue
      byCurrency[cur] = (byCurrency[cur] ?? 0) + amt
    }
    const docCount = Number(b?.documentCount ?? 0)
    const pendingReviewCount = Array.isArray(b?.reviews)
      ? b.reviews.filter((r) => r && r.status === 'pending' && r.kind !== 'suggestion').length
      : Number(b?.pendingReviewCount ?? 0)
    const monthPrefix = new Date().toISOString().slice(0, 7)
    const createdThisMonth = clients.listVendors().filter((v) => new Date(Number(v.createdAt || 0)).toISOString().slice(0, 7) === monthPrefix).length
    return {
      vendorCount: clients.listVendors().length,
      createdThisMonth,
      documentCount: docCount,
      pendingReviewCount,
      amountsByCurrency: byCurrency,
    }
  })

  // ---- B4 后续 8 通道 ----
  regRoute('/import/scan', ['POST'], async (request) => {
    const b = await readBody(request)
    return cases.scanFolder(b?.folderPath,b??{})
  })

  regRoute('/import/plan',['POST'],async request=>{const b=await readBody(request);return cases.importPlan(b?.folderPath,b??{})})
  regRoute('/import/commit',['POST'],async request=>cases.commitImport(await readBody(request)??{}))

  regRoute('/import/default-folder', ['GET', 'HEAD'], async () => ({ base: cases.caseRoot }))

  regRoute('/import', ['POST'], async (request) => {
    const b = await readBody(request)
    return cases.importFromFolder(b?.folderPath, (input) => cases.appendAudit(input.kind, input.subject, input.payload), b??{})
  })

  regRoute('/import/create', ['POST'], async (request) => {
    const b = await readBody(request)
    return cases.createFromFolder(
      b?.folderPath,
      { owner: typeof b?.owner === 'string' ? b.owner : undefined, caseId:b?.caseId, previousToken:b?.previousToken, planToken:b?.planToken },
      (input) => cases.appendAudit(input.kind, input.subject, input.payload),
    )
  })

  const bridgeMissingRoute = (path, kind, label, pickInput) => regRoute(path, ['POST'], async (request) => {
    const b = await readBody(request)
    const input = pickInput(b)
    const requestRow = cases.markAiRequestBridgeMissing(cases.createAiRequest(kind, input).id)
    throw new NamedApiError(
      'not_implemented',
      `${label} 执行面未接线（请求已落台账 ${requestRow.id}，status=${requestRow.status}）：批6 M12 评估已决不桥接 ai-continuations（原模块头注），执行面待业主圈定批次`,
      501,
      { requestId: requestRow.id, status: requestRow.status, errorCode: requestRow.errorCode },
    )
  })
  bridgeMissingRoute('/autofill', 'autoFill', 'autoFill', (b) => {
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') {
      throw new NamedApiError('validation_error', 'autofill needs a string caseId')
    }
    return { caseId: requireCase(b.caseId) }
  })
  bridgeMissingRoute('/import/analyze', 'analyzeImportFolder', 'analyzeImportFolder', (b) => (
    { targetPath: resolveImportSource(b?.folderPath) }
  ))
  // ── P07-W02 / K0176：recognize-contract 从 501 具名桥切到真实合同识别数据面。
  // 共享 workspace intake 识别服务（预算/取消/离线降级），合同小 schema 只取主体、
  // 签订日、价款/币种、事项及出处；返回待确认草稿，默认仅填空，不写案、不把合同
  // 日期/价款当收案日或诉争标的（改口 2026-12-14）。 ──
  const contractWorkspace = '/v1/dsh/plugin-api/api/juscite-workspace/intake'
  let contractWorkbench = null
  const contractError = (error, fallbackStatus = 502, fallbackCode = 'contract_recognition_failed') => {
    const message = error instanceof Error ? error.message : String(error)
    const reported = error?.code && error.code !== 'dependency_unavailable' ? error.code
      : (/^(?:intake|access|contract)_[a-z_]+$/.test(message) ? message : error?.code || fallbackCode)
    return new NamedApiError(reported, message || '合同识别失败', Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : fallbackStatus)
  }
  const contractRowView = (row) => ({
    id: row.id, caseId: row.case_id, requestId: row.request_id, sourcePath: row.source_path,
    sourceSha256: row.source_sha256, sourceRevision: row.source_revision,
    partyName: row.party_name, parties: JSON.parse(row.parties_json || '[]'), signedOn: row.signed_on,
    amountCents: row.amount_cents, currency: row.currency, subject: row.subject,
    fields: JSON.parse(row.fields_json || '{}'), sourceRefs: JSON.parse(row.source_refs_json || '[]'),
    createdAt: row.created_at, updatedAt: row.updated_at,
  })
  regRoute('/recognize-contract', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new NamedApiError('validation_error', '合同识别需要 JSON 对象')
    const filePath = resolveContractSource(b.filePath)
    const mode = b.mode === undefined ? 'model' : b.mode
    if (!['model', 'smart', 'offline'].includes(mode)) throw new NamedApiError('validation_error', '合同识别模式仅支持 model | smart | offline')
    let caseId = ''
    if (b.caseId !== undefined) {
      if (typeof b.caseId !== 'string' || !b.caseId) throw new NamedApiError('validation_error', 'caseId 须为案件编号字符串')
      caseId = requireCase(b.caseId)
      if (access.team) await access.must(caseId, 'edit')
    }
    const row = cases.createAiRequest('recognizeContract', { targetPath: filePath, ...(caseId ? { caseId } : {}) })
    const headers = { ...(ctx.connection.requestHeaders?.() ?? request.headers) }
    const ws = (path, body) => businessRequest(contractWorkspace + path, body, headers, request.signal)
    const mark = (status, errorCode, result) => cases.db.prepare('UPDATE case_ai_requests SET status = ?, error_code = ?, result = ?, updated_at = ? WHERE id = ?')
      .run(status, errorCode ?? null, result === undefined || result === null ? null : JSON.stringify(result), Date.now(), row.id)
    let bytes
    try {
      bytes = readFileSync(filePath)
    } catch {
      mark('failed', 'contract_read_failed', { message: '合同文件不可读取' })
      throw new NamedApiError('validation_error', '委托合同文件不可读取')
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    mark('running', null, null)
    try {
      const documentJob = (await ws('/document-text', { name: basename(filePath), dataBase64: bytes.toString('base64') })).job
      if (!documentJob?.id) throw new NamedApiError('contract_document_unreadable', '合同文档解析未返回作业编号', 502)
      let sourceText = '', documentInfo = null
      for (let i = 0; i < 3600; i++) {
        request.signal.throwIfAborted()
        const current = (await ws('/jobs?id=' + encodeURIComponent(documentJob.id))).job
        if (current.status === 'completed') { sourceText = current.result?.sourceText ?? ''; documentInfo = current.result?.document ?? null; break }
        if (current.status === 'failed') throw new NamedApiError(/^intake_/.test(String(current.error?.code)) ? current.error.code : 'contract_document_unreadable', current.error?.message || '合同原文解析失败', 422)
        if (current.status === 'cancelled') throw new NamedApiError('intake_cancelled', '合同识别已取消，未写案', 409)
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!sourceText.trim()) throw new NamedApiError('contract_document_empty', '合同没有可读文字，未识别', 422)
      const recognitionJob = (await ws('/recognize', { mode, target: 'contract', text: sourceText, auxiliaryNames: false })).job
      if (!recognitionJob?.id) throw new NamedApiError('contract_model_unavailable', '合同识别作业未创建', 502)
      let finished = null
      for (let i = 0; i < 3600; i++) {
        request.signal.throwIfAborted()
        const current = (await ws('/jobs?id=' + encodeURIComponent(recognitionJob.id))).job
        if (current.status === 'completed') { finished = current; break }
        if (current.status === 'failed') throw new NamedApiError(current.error?.code || 'contract_recognition_failed', current.error?.message || '合同识别失败', current.error?.code === 'intake_model_result_invalid' ? 422 : 502)
        if (current.status === 'cancelled') throw new NamedApiError('intake_cancelled', '合同识别已取消，未写案', 409)
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!finished) throw new NamedApiError('intake_model_timeout', '合同识别超时，未写案', 504)
      const draft = finished.result?.draft ?? {}
      const recognition = finished.result?.recognition ?? {}
      const sourceRefs = Array.isArray(draft.sourceRefs) ? draft.sourceRefs : []
      const fields = ['party_name', 'signed_on', 'amount_cents', 'currency', 'subject'].map((field) => ({
        field, value: draft[field] ?? '', state: draft[field] ? 'pending' : 'unknown',
        sourceRefs: sourceRefs.filter((ref) => ref.field === field || (field === 'party_name' && ref.field === 'parties')),
      }))
      const payload = {
        draft: { ...draft, fields, pending: fields.filter((f) => !f.value).map((f) => f.field), sourceRefs },
        recognition,
        source: { path: filePath, name: basename(filePath), bytes: bytes.length, sha256, document: documentInfo },
        note: finished.result?.note || '',
        degraded: finished.result?.degraded === true,
        ...(finished.result?.degraded ? { degradation: { code: recognition.degradedReason || 'intake_model_unconfigured' } } : {}),
      }
      mark('done', null, payload)
      cases.appendAudit('contract.recognize', row.id, { caseId, path: filePath, sha256, used: recognition.used || '', degraded: payload.degraded })
      return { ok: true, requestId: row.id, ...payload }
    } catch (error) {
      const aborted = request.signal.aborted || error?.code === 'intake_cancelled' || error?.name === 'AbortError'
      mark(aborted ? 'aborted' : 'failed', aborted ? 'cancelled' : (error?.code || 'contract_recognition_failed'), { message: error instanceof Error ? error.message : String(error) })
      if (aborted) {
        const failure = new NamedApiError('intake_cancelled', '合同识别已取消，未写案', 409)
        failure.extra = { requestId: row.id }
        throw failure
      }
      const failure = contractError(error, error instanceof NamedApiError ? error.status || 502 : 502)
      throw new NamedApiError(failure.code, failure.message, failure.status, { ...(failure.extra || {}), requestId: row.id })
    }
  })
  regRoute('/recognize-contract/apply', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.caseId !== 'string') throw new NamedApiError('validation_error', '合同字段应用需要 caseId 对象')
    if (b.confirm !== true) throw new NamedApiError('validation_error', '请逐项复核并确认后再应用合同字段')
    const caseId = requireCase(b.caseId)
    if (access.team) await access.must(caseId, 'edit')
    if (typeof b.requestId !== 'string' || !b.requestId) throw new NamedApiError('validation_error', '需要识别请求 requestId')
    const aiRow = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ? AND kind = ?').get(b.requestId, 'recognizeContract')
    if (!aiRow) throw new NamedApiError('not_found', '合同识别请求不存在', 404)
    if (aiRow.status === 'aborted' || aiRow.status === 'failed') throw new NamedApiError('contract_request_cancelled', '该合同识别已取消或失败，不能应用', 409)
    const result = aiRow.result ? JSON.parse(aiRow.result) : null
    if (!result?.draft) throw new NamedApiError('contract_draft_missing', '合同识别未产出待确认草稿', 409)
    if (result.applied && result.appliedCaseId && result.appliedCaseId !== caseId) throw new NamedApiError('conflict', '该识别结果已应用于其他案件', 409)
    const draftFields = Array.isArray(result.draft.fields) ? result.draft.fields : []
    const selected = new Map()
    if (Array.isArray(b.fields)) {
      for (const item of b.fields) {
        if (typeof item === 'string') {
          const found = draftFields.find((f) => f.field === item)
          if (!found) throw new NamedApiError('validation_error', `未知合同字段：${item}`)
          selected.set(item, found.value)
        } else if (item && typeof item === 'object' && typeof item.field === 'string') {
          const known = draftFields.find((f) => f.field === item.field) || item.field === 'parties'
          if (!known) throw new NamedApiError('validation_error', `未知合同字段：${item.field}`)
          selected.set(item.field, typeof item.value === 'string' ? item.value : (draftFields.find((f) => f.field === item.field)?.value ?? ''))
        } else throw new NamedApiError('validation_error', 'fields 须为字段名或 {field,value} 数组')
      }
    } else {
      for (const f of draftFields) if (f.value) selected.set(f.field, f.value)
    }
    if (!selected.size) throw new NamedApiError('validation_error', '没有可应用的合同字段')
    const allowed = ['party_name', 'signed_on', 'amount_cents', 'currency', 'subject', 'parties']
    for (const key of selected.keys()) if (!allowed.includes(key)) throw new NamedApiError('validation_error', `未知合同字段：${key}`)
    const values = {}
    if (selected.has('party_name')) values.party_name = String(selected.get('party_name') || '').trim().slice(0, 500)
    if (selected.has('signed_on')) {
      const value = String(selected.get('signed_on') || '').trim()
      if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value + 'T00:00:00Z')) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value)) throw new NamedApiError('validation_error', '签订日期须为有效 YYYY-MM-DD')
      values.signed_on = value
    }
    if (selected.has('amount_cents')) {
      const value = String(selected.get('amount_cents') || '').trim()
      if (value && !/^\d+$/.test(value)) throw new NamedApiError('validation_error', '合同价款须为整数分字符串')
      values.amount_cents = value
    }
    if (selected.has('currency')) {
      const value = String(selected.get('currency') || '').trim().toUpperCase()
      if (value && !['CNY', 'USD', 'HKD', 'EUR', 'GBP', 'JPY'].includes(value)) throw new NamedApiError('validation_error', '币种不在允许清单')
      values.currency = value
    }
    if (selected.has('subject')) values.subject = String(selected.get('subject') || '').trim().slice(0, 500)
    if (selected.has('parties')) values.parties = Array.isArray(selected.get('parties')) ? selected.get('parties') : (result.draft.parties || [])
    else if (selected.has('party_name') && Array.isArray(result.draft.parties)) values.parties = result.draft.parties
    const source = result.source || {}
    let sha256 = source.sha256 || ''
    if (!sha256) {
      try { sha256 = createHash('sha256').update(readFileSync(source.path || aiRow.target_path)).digest('hex') } catch { sha256 = '' }
    }
    if (!sha256) throw new NamedApiError('contract_source_missing', '合同原件版本不可定位', 409)
    const sourceRevision = source.revision || sha256.slice(0, 16)
    const existing = cases.db.prepare('SELECT * FROM case_contract_terms WHERE case_id = ? AND source_sha256 = ?').get(caseId, sha256)
    const applied = [], skipped = []
    const write = () => {
      const prior = existing ? {
        party_name: existing.party_name, signed_on: existing.signed_on, amount_cents: existing.amount_cents,
        currency: existing.currency, subject: existing.subject, parties: JSON.parse(existing.parties_json || '[]'),
      } : {}
      const next = {}
      for (const [field, value] of Object.entries(values)) {
        const empty = field === 'parties' ? !Array.isArray(prior.parties) || prior.parties.length === 0 : !prior[field]
        if (!empty && b.override !== true) { skipped.push({ field, reason: '已有内容' }); continue }
        next[field] = value
        applied.push(field)
      }
      if (!Object.keys(next).length) return { applied, skipped, term: existing ? contractRowView(existing) : null }
      const merged = { ...prior, ...next }
      const fieldsJson = { ...(existing ? JSON.parse(existing.fields_json || '{}') : {}), ...Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v])) }
      const now = Date.now()
      let termId
      if (existing) {
        termId = existing.id
        cases.db.prepare(`UPDATE case_contract_terms SET request_id=?, source_path=?, source_revision=?, party_name=?, parties_json=?, signed_on=?, amount_cents=?, currency=?, subject=?, fields_json=?, source_refs_json=?, updated_at=? WHERE id=?`)
          .run(aiRow.id, source.path || aiRow.target_path || '', sourceRevision, merged.party_name || '', JSON.stringify(merged.parties || []), merged.signed_on || '', merged.amount_cents || '', merged.currency || '', merged.subject || '', JSON.stringify(fieldsJson), JSON.stringify(result.draft.sourceRefs || []), now, termId)
      } else {
        termId = 'term_' + randomUUID()
        cases.db.prepare(`INSERT INTO case_contract_terms (id, case_id, request_id, source_path, source_sha256, source_revision, party_name, parties_json, signed_on, amount_cents, currency, subject, fields_json, source_refs_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(termId, caseId, aiRow.id, source.path || aiRow.target_path || '', sha256, sourceRevision, merged.party_name || '', JSON.stringify(merged.parties || []), merged.signed_on || '', merged.amount_cents || '', merged.currency || '', merged.subject || '', JSON.stringify(fieldsJson), JSON.stringify(result.draft.sourceRefs || []), now, now)
      }
      // 既有当事人：仅明确勾选且原字段为空时走 workbench.save（嵌套 SAVEPOINT 同事务）。
      const current = cases.get(caseId)
      if (b.confirmParty === true && next.party_name && current && !String(current.party || '').trim()) {
        if (typeof contractWorkbench?.save !== 'function') throw new NamedApiError('dependency_unavailable', '当事人回写需要 workbench 公开写入口', 503)
        contractWorkbench.save({
          title: current.title || '', party: next.party_name, opponent: current.opponent || '', caseNo: current.caseNo || '', owner: current.owner || '',
          case_type: current.case_type || '', cause: current.cause || '', court: current.court || '', our_role: current.our_role || '',
          opened_on: current.opened_on || '', closed_on: current.closed_on || '', case_status: current.case_status || 'draft',
          amount_cents: Number(current.amount_cents || 0), agency_fee_cents: current.agency_fee_cents ?? '',
          id: caseId, expectedRevision: current.revision,
        })
        cases.appendAudit('contract.party.adopt', caseId, { termId, partyName: next.party_name })
      }
      // 同一识别结果应用标记：防重复应用到别案；保留审计。
      const markedResult = { ...result, applied: true, appliedCaseId: caseId, appliedAt: now, appliedFields: applied }
      cases.db.prepare('UPDATE case_ai_requests SET result = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(markedResult), now, aiRow.id)
      cases.appendAudit('contract.terms.apply', caseId, { termId, requestId: aiRow.id, applied, skipped, sha256 })
      const row = cases.db.prepare('SELECT * FROM case_contract_terms WHERE id = ?').get(termId)
      return { applied, skipped, term: contractRowView(row) }
    }
    const output = cases.mutateCase(caseId, b.expectedRevision, write)
    return { ok: true, ...output }
  })
  regRoute('/contract-terms', ['GET', 'HEAD'], async (request) => {
    const caseId = q(request, 'caseId') || ''
    if (!caseId) throw new NamedApiError('validation_error', '需要 caseId')
    requireCase(caseId)
    if (access.team) await access.must(caseId, 'view')
    const rows = cases.db.prepare('SELECT * FROM case_contract_terms WHERE case_id = ? ORDER BY created_at, id').all(caseId)
    return { terms: rows.map(contractRowView), count: rows.length }
  })
  regRoute('/recognize-contract/cancel', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.requestId !== 'string' || !b.requestId) throw new NamedApiError('validation_error', '取消需要 requestId')
    const aiRow = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ? AND kind = ?').get(b.requestId, 'recognizeContract')
    if (!aiRow) throw new NamedApiError('not_found', '合同识别请求不存在', 404)
    const result = aiRow.result ? JSON.parse(aiRow.result) : null
    if (result?.applied) throw new NamedApiError('contract_already_applied', '合同识别结果已应用，不能取消', 409)
    cases.db.prepare("UPDATE case_ai_requests SET status = 'aborted', error_code = 'cancelled', updated_at = ? WHERE id = ?").run(Date.now(), aiRow.id)
    cases.appendAudit('contract.cancel', aiRow.id, { caseId: aiRow.case_id || '', previousStatus: aiRow.status })
    return { ok: true, requestId: aiRow.id, status: 'aborted', cancelled: true }
  })

  regRoute('/ai-requests', ['GET', 'HEAD'], async (request) => {
    const kind = q(request, 'kind') ?? undefined
    if (kind && !['autoFill', 'analyzeImportFolder', 'recognizeContract'].includes(kind)) {
      throw new NamedApiError('validation_error', "ai-requests kind filter must be 'autoFill' | 'analyzeImportFolder' | 'recognizeContract'")
    }
    const limit = q(request, 'limit')
    const caseId = q(request, 'caseId')
    const requests = cases.listAiRequests({
      ...(kind ? { kind } : {}),
      ...(caseId ? { caseId } : {}),
      ...(limit !== null ? { limit: Number(limit) } : {}),
    })
    return {
      kinds: [
        { kind: 'autoFill', channel: '#12 cases:autoFill', route: 'POST /autofill', bridgeWired: false },
        { kind: 'analyzeImportFolder', channel: '#15 cases:analyzeImportFolder', route: 'POST /import/analyze', bridgeWired: false },
        { kind: 'recognizeContract', channel: '#17 cases:recognizeContract', route: 'POST /recognize-contract', bridgeWired: true },
      ],
      bridgePending: '其余通道执行面 = B5 M07 脱敏会话 + 批6 M12 评估已决不桥接 ai-continuations（原模块头注），待业主圈定批次（#17 已由 P07-W02 接真实合同识别面）',
      requests,
      count: requests.length,
    }
  })

  // P13-W19（K0459）：AI 建议人机对照写点（原建议/定稿/理由/输入 revision/对象 ID 落现台账）。
  regRoute('/ai-requests/review', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.requestId !== 'string' || !b.requestId.trim()) {
      throw new NamedApiError('validation_error', 'AI复核需要 requestId')
    }
    // P13-W52（U0367）：采纳带 expectedRevision 时校验材料版本——登记谱系的证据当前
    // revision 与提交不符（旧 revision 重放/材料已换版）→ 409 conflict；台账行已按更
    // 新版本复核归档后再重放同样 409。不带 expectedRevision 的 W19 既有调用零变化。
    if (Number.isSafeInteger(b.expectedRevision)) {
      const current = cases.getAiRequest(b.requestId)
      if (!current) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
      if (current.status === 'reviewed') throw new NamedApiError('revision_conflict', '该产物已按当前版本复核归档，旧版本复核不能重放', 409)
      const lineage = Array.isArray(current.result?.inputs?.evidenceIds) ? current.result.inputs.evidenceIds : []
      for (const item of lineage) {
        if (!item || typeof item.id !== 'string' || !Number.isSafeInteger(item.revision)) continue
        const live = deps.evidenceStore?.db.prepare('SELECT revision FROM evidence_records WHERE id = ? AND deleted_at IS NULL').get(item.id)
        if (live && live.revision !== b.expectedRevision) throw new NamedApiError('revision_conflict', '输入材料已换版，请重新预览后再采纳', 409)
      }
    }
    return cases.recordAiReview(b)
  })

  // ---- P13-W23：分析读面（总览/运行/事件流/分区工作区）与发布登记 ----
  const parseEventBefore = (raw) => {
    if (raw === null || raw === undefined || raw === '') return null
    const text = String(raw)
    const sep = text.indexOf(':')
    if (sep <= 0 || sep !== text.lastIndexOf(':') || !/^\d+$/.test(text.slice(0, sep)) || !text.slice(sep + 1)) {
      throw new NamedApiError('validation_error', 'before 游标格式无效（应为 created_at:id）', 400)
    }
    return { createdAt: Number(text.slice(0, sep)), id: text.slice(sep + 1) }
  }
  const analysisEventsPage = (caseId, limit, before) => {
    const rows = before
      ? cases.db.prepare('SELECT * FROM audit_events WHERE subject = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?').all(caseId, before.createdAt, before.createdAt, before.id, limit + 1)
      : cases.db.prepare('SELECT * FROM audit_events WHERE subject = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(caseId, limit + 1)
    const hasMore = rows.length > limit
    const events = rows.slice(0, limit).map((row) => {
      let payload = null
      if (row.payload_json !== null && row.payload_json !== undefined && row.payload_json !== '') {
        try { payload = JSON.parse(row.payload_json) } catch { payload = row.payload_json }
      }
      return { id: row.id, kind: row.kind, subject: row.subject, payload, createdAt: row.created_at, object: { kind: row.kind, subject: row.subject, payload } }
    })
    const last = events.at(-1)
    return { events, nextCursor: hasMore && last ? `${last.createdAt}:${last.id}` : null, hasMore }
  }

  regRoute('/analysis/overview', ['GET', 'HEAD'], async (request) => {
    const id = requireCase(q(request, 'id') ?? '')
    const caseRow = cases.get(id)
    if (!caseRow) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    const partial = []
    const countOf = (name, compute) => {
      try { return compute() } catch { partial.push(name); return 0 }
    }
    const counts = {
      parties: countOf('parties', () => cases.listParties(id).length),
      stages: countOf('stages', () => cases.listStages(id).length),
      notes: countOf('notes', () => cases.listNotes(id).length),
      evidence: countOf('evidence', () => { if (!deps.evidenceStore) throw new Error('evidenceStore 未接入'); return evidenceByCase(id).length }),
      conflicts: countOf('conflicts', () => cases.listConflictRowsRaw(id).filter((row) => row.status !== 'resolved').length),
    }
    counts.runs = { pending: 0, reviewed: 0, bridge_missing: 0, failed: 0 }
    try {
      const rows = cases.db.prepare(`SELECT status, COUNT(*) AS n FROM case_ai_requests WHERE ${AI_REQUEST_KINDS_SQL} AND case_id = ? GROUP BY status`).all(id)
      for (const row of rows) {
        const n = Number(row.n)
        if (row.status === 'pending') counts.runs.pending += n
        else if (row.status === 'reviewed') counts.runs.reviewed += n
        else if (row.status === 'bridge_missing') counts.runs.bridge_missing += n
        else if (row.status === 'failed' || row.status === 'error') counts.runs.failed += n
      }
    } catch { partial.push('runs') }
    let latestRuns = []
    try { latestRuns = analysisAiRuns(cases, { caseId: id, limit: 5 }).runs } catch { partial.push('latest.runs') }
    let latestEvents = []
    try { latestEvents = analysisEventsPage(id, 5, null).events } catch { partial.push('latest.events') }
    return {
      case: caseRow,
      counts,
      latest: { runs: latestRuns, events: latestEvents },
      coverage: { partial },
      scope: '总览是投影；未运行/待核/陈旧/失败分列，不以任务数冒充完成',
    }
  })

  regRoute('/analysis/events', ['GET', 'HEAD'], async (request) => {
    if (request.signal?.aborted) throw new NamedApiError('request_aborted', '请求已取消', 400)
    const caseId = requireCase(q(request, 'caseId') ?? '')
    const limit = parsePositiveLimit(q(request, 'limit'), 50, 200)
    const before = parseEventBefore(q(request, 'before'))
    return analysisEventsPage(caseId, limit, before)
  })

  regRoute('/analysis/publish', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new NamedApiError('validation_error', '发布需要对象请求体', 400)
    if (b.confirm !== true) throw new NamedApiError('validation_error', '发布须明确确认', 400)
    const caseId = requireCase(typeof b.caseId === 'string' ? b.caseId : '')
    const requestId = typeof b.requestId === 'string' ? b.requestId.trim() : ''
    if (!requestId) throw new NamedApiError('validation_error', '发布需要 requestId', 400)
    const rawRow = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(requestId)
    if (!rawRow || rawRow.case_id !== caseId) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
    const caseRow = cases.get(caseId)
    if (!caseRow) throw new NamedApiError('not_found', `case not found: ${caseId}`, 404)
    let result = null
    if (rawRow.result) { try { result = JSON.parse(rawRow.result) } catch { result = null } }
    if (!result || typeof result !== 'object' || Array.isArray(result)) result = null
    if (!result?.decision) throw new NamedApiError('conflict', '该分析未经人工复核，不能发布为律师定稿', 409)
    if (runStale(caseRow, { result }).stale) throw new NamedApiError('conflict', '分析的输入基准已陈旧，请重跑后再发布', 409)
    const documentId = typeof b.documentId === 'string' ? b.documentId.trim() : ''
    return cases.mutateCase(caseId, b.expectedRevision, () => {
      const freshRaw = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(requestId)
      if (!freshRaw) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
      let freshResult = null
      try { freshResult = freshRaw.result ? JSON.parse(freshRaw.result) : null } catch { freshResult = null }
      if (!freshResult || typeof freshResult !== 'object' || Array.isArray(freshResult)) freshResult = {}
      freshResult.publish = {
        documentId,
        publishedAt: Date.now(),
        scope: '仅登记发布状态与文书引用；文稿版本/导出仍归文书域',
      }
      cases.db.prepare('UPDATE case_ai_requests SET result = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(freshResult), Date.now(), requestId)
      cases.appendAudit('analysis.publish', requestId, { caseId, documentId })
      return cases.getAiRequest(requestId)
    })
  })

  regRoute('/analysis/workspace', ['GET', 'HEAD'], async (request) => {
    const caseId = requireCase(q(request, 'caseId') ?? '')
    const allSections = ['case', 'parties', 'notes', 'evidence', 'runs', 'conflicts']
    const rawSection = q(request, 'section')
    let wanted = allSections
    if (rawSection !== null && rawSection !== '') {
      const list = String(rawSection).split(',').map((item) => item.trim()).filter(Boolean)
      if (!list.length || list.some((item) => !allSections.includes(item))) {
        throw new NamedApiError('validation_error', `section 须为 ${allSections.join('/')} 之一`, 400)
      }
      wanted = [...new Set(list)]
    }
    const limit = parsePositiveLimit(q(request, 'limit'), 20, 200)
    const offset = parsePagingOffset(q(request, 'offset'))
    const sections = {}
    for (const name of wanted) {
      try {
        if (name === 'case') {
          const row = cases.get(caseId)
          if (!row) throw new Error(`case not found: ${caseId}`)
          sections.case = { available: true, rows: offset === 0 ? [row] : [], total: 1 }
        } else if (name === 'parties') {
          const all = cases.listParties(caseId)
          sections.parties = { available: true, rows: all.slice(offset, offset + limit), total: all.length }
        } else if (name === 'notes') {
          const all = cases.listNotes(caseId)
          sections.notes = { available: true, rows: all.slice(offset, offset + limit), total: all.length }
        } else if (name === 'evidence') {
          if (!deps.evidenceStore) throw new Error('evidenceStore 未接入')
          const all = evidenceByCase(caseId)
          sections.evidence = { available: true, rows: all.slice(offset, offset + limit), total: all.length }
        } else if (name === 'runs') {
          const page = analysisAiRuns(cases, { caseId, limit, offset })
          sections.runs = { available: true, rows: page.runs, total: page.total }
        } else if (name === 'conflicts') {
          const all = cases.listConflictRowsRaw(caseId)
          sections.conflicts = { available: true, rows: all.slice(offset, offset + limit), total: all.length }
        }
      } catch (error) {
        sections[name] = { available: false, reason: error instanceof Error ? error.message : String(error) }
      }
    }
    return { caseId, sections, scope: '分页取引用，不一次加载所有正文' }
  })

  // ---- 批5-02 W5 manifest 子资源 ----
  regRoute('/manifest', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b !== 'object') {
        throw new NamedApiError('validation_error', 'manifest needs a JSON object body')
      }
      // caseId 收 body 或 query（消费面两种传参形态同收；原路由形态 :id 在路径，
      // 承接面动词语形状下 body/query 同义）
      const rawCaseId = typeof b.caseId === 'string' && b.caseId.trim() !== '' ? b.caseId : (new URL(request.url).searchParams.get('caseId') ?? '')
      if (typeof rawCaseId !== 'string' || rawCaseId.trim() === '') {
        throw new NamedApiError('validation_error', 'manifest needs a string caseId (body or query)')
      }
      const caseId = requireCase(rawCaseId)
      const bodyKeys = Object.keys(b).filter((k) => k !== 'caseId').sort()
      if (bodyKeys.join(',') !== 'sources') {
        throw new NamedApiError('validation_error', `manifest body fields not closed (need exactly {sources}; got ${bodyKeys.join(', ')})`)
      }
      const manifest = cases.setManifest(caseId, b.sources)
      cases.appendAudit('case.manifest.set', caseId, { manifestId: manifest.manifestId, sources: manifest.sources.length })
      return { manifest }
    }
    const caseId = requireCase(q(request, 'caseId') ?? '')
    return { manifest: cases.getManifest(caseId) }
  })

  // ---- clients（M03）----
  regRoute('/clients', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name.trim()) {
        throw new NamedApiError('validation_error', 'client needs a non-empty string name')
      }
      for (const key of ['contact', 'note']) {
        if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
          throw new NamedApiError('validation_error', `client ${key} must be a string`)
        }
      }
      // P13-W18 邮箱重复闸（新建）：大小写/首尾空白变体命中他档 → 409 提示未自动合并
      if (typeof b.contact === 'string' && b.contact.includes('@')) {
        const hit = contactDuplicateHit(normalizeEmailHint(b.contact), undefined)
        if (hit) throw contactDuplicateError(hit)
      }
      return clients.create({
        name: b.name,
        ...(b.profile!==undefined?{profile:validateClientProfile(b.profile)}:{}),
        ...(typeof b.contact === 'string' ? { contact: b.contact } : {}),
        ...(typeof b.note === 'string' ? { note: b.note } : {}),
      })
    }
    const limit = q(request, 'limit')
    const rows = clients.list({ ...(limit !== null ? { limit: Number(limit) } : {}) })
    return { clients: rows, count: rows.length }
  })

  regRoute('/clients/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', 'client update needs a string id')
    }
    if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) {
      throw new NamedApiError('validation_error', 'client name must be a non-empty string')
    }
    if(b.profile!==undefined&&b.expectedRevision===undefined)throw new NamedApiError('validation_error','修改完整档案须携带expectedRevision版本号')
    for (const key of ['contact', 'note']) {
      if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
        throw new NamedApiError('validation_error', `client ${key} must be a string`)
      }
    }
    // P13-W18 邮箱重复闸（修改）：同规则，excludeId=本档案自身 id
    if (typeof b.contact === 'string' && b.contact.includes('@')) {
      const hit = contactDuplicateHit(normalizeEmailHint(b.contact), b.id)
      if (hit) throw contactDuplicateError(hit)
    }
    const updated = clients.update(b.id, {
      ...(b.profile!==undefined?{profile:validateClientProfile(b.profile)}:{}),
      ...(typeof b.name === 'string' ? { name: b.name } : {}),
      ...(b.contact !== undefined ? { contact: b.contact === null ? null : String(b.contact) } : {}),
      ...(b.note !== undefined ? { note: b.note === null ? null : String(b.note) } : {}),
    }, b.expectedRevision)
    if (!updated) throw new NamedApiError('not_found', `client not found: ${b.id}`, 404)
    return updated
  })

  regRoute('/clients/delete', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') {
      throw new NamedApiError('validation_error', 'client delete needs a string id')
    }
    const cur = clients.get(b.id)
    if (!cur) throw new NamedApiError('not_found', `client not found: ${b.id}`, 404)
    if(cases.db.prepare('SELECT id FROM case_parties WHERE client_id=? LIMIT 1').get(cur.id))throw new NamedApiError('conflict','当事人仍被案件以主体ID关联，请先复核关联，不能删除。',409)
    if(cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='case_intakes'").get()&&cases.db.prepare("SELECT id FROM case_intakes WHERE json_extract(draft_json,'$.client_id')=? LIMIT 1").get(cur.id))throw new NamedApiError('conflict','当事人仍被来件人审草稿以主体ID引用，不能删除来源档案。',409)
    for (const table of ['leads', 'consultations', 'nonlit_projects']) {
      if (cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table) && cases.db.prepare(`SELECT id FROM ${table} WHERE client_id=? LIMIT 1`).get(cur.id)) {
        throw new NamedApiError('conflict', '当事人仍被案源、咨询或非诉项目引用，删除不会级联移除业务记录，请先复核关联。', 409)
      }
    }
    // 删除保护（原两段式回接回调→包内直查）：有案件软引用 → 409 具名拒绝（不级联删）
    const refs = cases.caseRefsByClientName(cur.name,cur.id)
    if (refs.length > 0) {
      throw new NamedApiError('conflict', `client ${cur.name} is referenced by ${refs.length} case(s); delete refused (no cascade)`, 409, { caseIds: refs })
    }
    clients.delete(b.id)
    return { deleted: true, id: cur.id }
  })

  regRoute('/clients/cases', ['GET', 'HEAD'], async (request) => {
    const id = q(request, 'id') ?? ''
    const cur = clients.get(id)
    if (!cur) throw new NamedApiError('not_found', `client not found: ${id}`, 404)
    const caseIds = cases.caseRefsByClientName(cur.name)
    return { clientId: cur.id, clientName: cur.name, caseIds, count: caseIds.length }
  })

  // ---- 插件域审计账统一读出口（cases 库 + 证据库两账合并，倒序截断）----
  regRoute('/threads/list',['GET','HEAD'],async request=>{
    const id=q(request,'caseId'),kind=q(request,'kind')
    const threads=cases.db.prepare('SELECT * FROM case_threads WHERE (? IS NULL OR case_id=?) AND (? IS NULL OR kind=?) ORDER BY updated_at DESC,id').all(id,id,kind,kind)
    return {threads,total:threads.length}
  })
  for(const action of ['bind','archive','unbind'])regRoute('/threads/'+action,['POST'],async request=>{
    const b=await readBody(request),id=assertSafeCaseId(b?.caseId),thread=b.threadId,kind=b.kind??'case',db=cases.db
    if(typeof thread!=='string'||!thread.trim()||!['case','project'].includes(kind)||(b.title!==undefined&&typeof b.title!=='string'))throw new NamedApiError('validation_error','请指定真实会话、归属类型与文字标题')
    if(action==='bind'){
      const current=await businessRequest('/v1/threads/'+encodeURIComponent(thread),undefined,ctx.connection.requestHeaders?.()??{},request.signal)
      if(current.id!==thread)throw new NamedApiError('not_found','会话不存在',404)
    }
    request.signal.throwIfAborted()
    db.exec('BEGIN IMMEDIATE')
    try{
      if(!(kind==='case'?cases.get(id):db.prepare('SELECT id FROM nonlit_projects WHERE id=?').get(id)))throw new NamedApiError('not_found','所属案件或项目不存在',404)
      const prior=db.prepare('SELECT * FROM case_threads WHERE thread_id=? AND case_id=?').get(thread,id)
      if(prior&&prior.kind!==kind)throw new NamedApiError('validation_error','会话归属类型不匹配')
      if(action!=='bind'&&!prior)throw new NamedApiError('not_found','不存在本案会话关联',404)
      const now=Date.now()
      let result
      if(action==='bind'){
        result=db.prepare('INSERT INTO case_threads(thread_id,case_id,kind,title,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(thread_id,case_id) DO UPDATE SET title=excluded.title,archived=0,revision=revision+1,updated_at=excluded.updated_at RETURNING *')
          .get(thread,id,kind,b.title??prior?.title??'',now,now)
      }else if(action==='archive'){
        if(!Number.isSafeInteger(b.expectedRevision)||prior.revision!==b.expectedRevision)throw new NamedApiError('revision_conflict','会话关联已变更，请刷新',409)
        result=db.prepare('UPDATE case_threads SET archived=1,revision=revision+1,updated_at=? WHERE id=? AND revision=? RETURNING *').get(now,prior.id,b.expectedRevision)
      }else{
        db.prepare('DELETE FROM case_threads WHERE id=?').run(prior.id)
        result={unbound:true}
      }
      cases.appendAudit('case.thread.'+action,'thread:'+thread,{caseId:id,kind})
      db.exec('COMMIT')
      return result
    }catch(error){db.exec('ROLLBACK');throw error}
  })
  regRoute('/audit-events', ['GET', 'HEAD'], async (request) => {
    const kind = q(request, 'kind') ?? undefined
    const limitRaw = q(request, 'limit')
    const limit = clampLimit(limitRaw, 200)
    const merge = (rows) => rows.map((r) => ({ ...r, ledger: 'cases' }))
    const evRead = deps.evidenceStore ? deps.evidenceStore.listAudit({ ...(kind ? { kind } : {}), limit }) : []
    if(access.team) {
      const events=cases.listAudit({...(kind?{kind}:{}),limit}).flatMap(row=>{
        if(access.visible(row.subject)) return [{id:row.id,kind:row.kind,subject:row.subject,createdAt:row.createdAt}]
        if(row.kind==='conflict.professional-review' && access.ownsCheck(row.subject)) return [{kind:row.kind,check:cases.getConflict(row.subject)}]
        return []
      })
      return {events,count:events.length}
    }
    const events = [
      ...merge(cases.listAudit({ ...(kind ? { kind } : {}), limit })),
      ...evRead.map((r) => ({ ...r, ledger: 'evidence' })),
    ]
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
      .slice(0, limit)
    return { events, count: events.length }
  })

  // P07-W01：只读 workspace-root 读面（K0046）——取当前 cases.caseDir（案件文件区），
  // 不猜 cases.workspace_path；无 caseRoot 配置时返回 null（调用方具名处理）。
  const workspaceRoot = (caseId) => {
    const id = assertSafeCaseId(caseId)
    if (!cases.get(id)) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    return cases.caseDir(id)
  }

  const setWorkbench = (value) => { contractWorkbench = value }
  return { cases, clients, workspaceRoot, access, ownerCaseOf:access.ownerCaseOf, setWorkbench }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export function scopedAudit(db,opts){
      const {caseId,from,to,subject,operator,text,kind}=opts
      const joinActor=opts.evidence?'':"LEFT JOIN case_audit_actors t ON a.id=t.event_id"
      const actor=opts.evidence?"'未记录'":"coalesce(t.principal,'未记录')"
      const fallback=opts.evidence?"EXISTS(SELECT 1 FROM evidence e WHERE e.id=a.subject AND e.case_id=?)":"a.subject=? AND a.kind LIKE 'case.%'"
      return db.prepare(`SELECT a.id,a.created_at time,a.kind,coalesce(a.subject,'') subject,coalesce(a.payload_json,'') detail,
        ${actor} actor FROM audit_events a ${joinActor}
        WHERE a.created_at BETWEEN ? AND ? AND
        CASE WHEN json_valid(a.payload_json) THEN CASE WHEN json_type(a.payload_json,'$.caseId') IS NOT NULL THEN json_extract(a.payload_json,'$.caseId')=? ELSE ${fallback} END
          ELSE ${fallback} END
        AND instr(coalesce(a.subject,''),?) AND instr(${actor},?) AND instr(a.kind,?)
        AND instr(lower(a.kind||' '||coalesce(a.payload_json,'')),lower(?))
        ORDER BY a.created_at DESC,a.id LIMIT 5001`).all(from,to,caseId,caseId,caseId,subject,operator,kind,text)
}
