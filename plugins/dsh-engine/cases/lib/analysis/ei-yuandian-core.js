import { createHash } from 'node:crypto'

// ── P05-W58（A0378 / A0379）：元典被执行人调查常量与纯函数 ───────────────────
// 来源：CaseWorkspace src-tauri/src/yuandian/{orchestrator,risk_assessment,artifact_binding,deep_dive}.rs
// 许可：PolyForm-Noncommercial-1.0.0（原 LICENSE 随附，禁止改标 MIT）

export const YUANDIAN_LICENSE_NOTE = 'case-ref (PolyForm-Noncommercial-1.0.0)'
export const DIG_HINT_KINDS = Object.freeze(['enterprise', 'case', 'person'])
export const P1_REQUIRED_ENDPOINTS = Object.freeze(['change_info', 'out_invest', 'annual_report'])
export const P1_OPTIONAL_MODULES = Object.freeze([
  'executions', 'executed_person', 'writ_list', 'frozen_equity',
  'pledge', 'guaranty', 'court_notice', 'court_session_notice',
  'punishment', 'corporate_tax', 'abnormal_operation', 'serious_illegal',
])
export const P2_ENTERPRISE_CORE_ENDPOINTS = Object.freeze([
  'aggregation', 'executions', 'executed_person', 'out_invest',
  'frozen_equity', 'pledge', 'writ_list',
])

export const P1_AGG_FIELD_CANDIDATES = Object.freeze({
  executions: ['失信被执行人统计', '失信被执行人', 'executions'],
  executed_person: ['被执行人统计', '被执行人', 'executedPerson'],
  writ_list: ['涉诉文书统计', '涉诉文书', 'writList', 'writs'],
  frozen_equity: ['股权冻结统计', '股权冻结', 'frozenEquity'],
  pledge: ['股权出质统计', '股权出质', 'pledge'],
  guaranty: ['对外担保统计', '对外担保', 'guaranty'],
  court_notice: ['法院公告统计', '法院公告', 'courtNotice'],
  court_session_notice: ['开庭公告统计', '开庭公告', 'courtSessionNotice'],
  punishment: ['行政处罚统计', '行政处罚', 'punishment'],
  corporate_tax: ['欠税公告统计', '欠税', 'corporateTax'],
  abnormal_operation: ['经营异常统计', '经营异常', 'abnormalOperation'],
  serious_illegal: ['严重违法统计', '严重违法', 'seriousIllegal'],
})

/** 转写自 CaseWorkspace risk_assessment.rs SYSTEM_PROMPT（保留四通保全详图、拒执线索与铁律）。 */
export const YUANDIAN_RISK_SYSTEM_PROMPT = `你是资深律师 + 商业调查分析师，精通从企业 / 司法公开数据中提取财产线索、判断执行优先级。
请通读同一个执行案件各主体的原始响应数据，输出 JSON 对象：
{ "report_md": "## 摘要\\n...", "dig_hints": [{ "kind": "enterprise|case|person", "target": "...", "reason": "..." }] }
财产线索按四通保全详图组织（通道一 · 直接锁定 / 通道二 · 调查追踪 / 通道三 · 债权拦截 / 通道四 · 关联穿透），每条写「发现 → 评估 → 操作」。
报告必须包含「## ⚠️ 拒执风险线索」（只列事实+判断，不给行动建议；无立案后变更写明"未发现立案后疑似拒执变更"）。
铁律：1. 不能编造数据；2. 失败/缺页端点具名标注，绝不写成"未发现"；3. 保留原材料/对方陈述/裁判认定/模型推断四类标注；4. 自然人无身份证接口须标注覆盖限制，禁止冒充已查完。`

/** 转写自 CaseWorkspace deep_dive.rs SYSTEM_PROMPT_DEEPDIVE（保留 P1+P2 合并深查结构）。 */
export const YUANDIAN_DEEPDIVE_SYSTEM_PROMPT = `你是资深律师 + 商业调查分析师。综合 P1 基础查询与 P2 深挖查询的原始数据，输出中文 Markdown 深查报告。
结构固定：## 摘要 / ## 主体（四通保全详图：发现→评估→操作） / ## 关联公司（P2 新发现） / ## 新发现案号 / 文书 / ## ⚠️ 拒执风险线索（只列事实+判断） / ## 自然人主体覆盖限制说明 / ## 数据来源与未覆盖范围。
铁律：不能编造；失败/跳过/未覆盖范围必须逐项列明，不得宣称全无风险。`

const ENTERPRISE_NAME_KEYS = ['公司', '事务所', '合作社', '中心', '厂', '店', '馆', '院', '集团', '联合', '委员会', '协会', '学会', '基金', '工作室', 'Co.', 'Ltd', 'Inc']
export const DEFAULT_ENDPOINT_COST = Object.freeze({ aggregation: 5, search: 1, placeholder: 0 })

/** 对应 orchestrator.rs:453 looks_like_enterprise。 */
export function looksLikeEnterprise(name) {
  const s = String(name ?? '')
  return ENTERPRISE_NAME_KEYS.some((k) => s.includes(k))
}

/** 对应 orchestrator.rs:685 annual_report_years（立案前一年 + 当年；无立案日拉去年）。 */
export function annualReportYears(filedAt, nowYear = new Date().getFullYear()) {
  const fallback = Math.max(2000, Number(nowYear) - 1)
  if (!filedAt || typeof filedAt !== 'string') return [fallback]
  const m = /^\s*(\d{4})/.exec(filedAt)
  if (!m) return [fallback]
  const year = Number(m[1])
  if (!Number.isFinite(year) || year < 1990) return [fallback]
  return [Math.max(1990, year - 1), year]
}

/** 对应 orchestrator.rs:318 extract_target_subjects（按 (name, id_no) 去重）。 */
export function extractTargetSubjects(partyContacts = [], stance = 'creditor', representedParties = null) {
  const list = Array.isArray(partyContacts) ? partyContacts : []
  const rep = Array.isArray(representedParties) ? representedParties : null
  const out = [], seen = new Set()
  for (const item of list) {
    const name = String(item?.name ?? '').trim()
    if (!name) continue
    const role = String(item?.role ?? '').trim()
    const isOurSide = typeof item?.is_our_side === 'boolean' ? item.is_our_side : null
    const roleIsExecutee = /被告|被执行|被申请|被告人/.test(role)
    const isRep = rep ? rep.some((p) => String(p?.name ?? '').trim() === name && String(p?.role ?? '').trim() === role) : false
    const isTarget = stance === 'debtor'
      ? (rep ? (isRep && !role.includes('代理')) : (!role.includes('代理') && (isOurSide === true || (isOurSide === null && roleIsExecutee))))
      : (rep ? (!isRep && roleIsExecutee) : (isOurSide === false || (isOurSide !== true && roleIsExecutee)))
    if (!isTarget) continue
    const idNo = item?.id_no ? String(item.id_no).trim() : ''
    const key = `${name}|${idNo}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, kind: looksLikeEnterprise(name) ? 'enterprise' : 'person', idNo: idNo || null, entityId: item?.entityId || null })
  }
  return out
}

/** 对应 orchestrator.rs:785 has_data（修复原恒真 bug：命中字段且为 0 时立刻返回 false）。 */
export function hasAggregationData(data, candidates = []) {
  if (!data || typeof data !== 'object') return { hasData: true, unknown: true, matchedKey: null, count: null }
  for (const k of candidates) {
    if (!(k in data)) continue
    const v = data[k]
    if (typeof v === 'number' && Number.isFinite(v)) return { hasData: v > 0, unknown: false, matchedKey: k, count: v }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const cntKey of ['总数', 'count', 'total']) {
        if (typeof v[cntKey] === 'number' && Number.isFinite(v[cntKey])) return { hasData: v[cntKey] > 0, unknown: false, matchedKey: k, count: v[cntKey] }
      }
      return { hasData: true, unknown: true, matchedKey: k, count: null }
    }
    if (Array.isArray(v)) return { hasData: v.length > 0, unknown: false, matchedKey: k, count: v.length }
    return { hasData: true, unknown: true, matchedKey: k, count: null }
  }
  return { hasData: true, unknown: true, matchedKey: null, count: null }
}

/** 对应 orchestrator.rs:744 NeedList::from_aggregation（0 跳过；缺字段/失败保真全拉并标 warnings）。 */
export function computeNeedList(aggregation) {
  const needs = {}, skipped = [], unknownFields = [], warnings = []
  const data = aggregation && typeof aggregation === 'object' ? aggregation.data : null
  if (!data || typeof data !== 'object') {
    for (const mod of P1_OPTIONAL_MODULES) needs[mod] = true
    warnings.push('aggregation_missing_or_failed_fallback_full_pull')
    return { needs, skipped, unknownFields, warnings, fallbackFullPull: true }
  }
  for (const mod of P1_OPTIONAL_MODULES) {
    const res = hasAggregationData(data, P1_AGG_FIELD_CANDIDATES[mod])
    needs[mod] = res.hasData
    if (!res.hasData) skipped.push({ module: mod, reason: 'aggregation_count_zero', matchedKey: res.matchedKey, count: res.count })
    if (res.unknown) { unknownFields.push(mod); warnings.push(`aggregation_field_unknown:${mod}`) }
  }
  return { needs, skipped, unknownFields, warnings, fallbackFullPull: false }
}

/** 案号规范化（全角括号/空格归一，用于 visited 去重）。 */
export function normalizeCaseNo(caseNo) {
  return String(caseNo ?? '').trim().replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/g, '').toUpperCase()
}

/** 自然人覆盖限制说明（绝不冒充已查完；若走案例姓名检索只能标疑似同名）。 */
export function personCoverageNotice(subject = {}) {
  const name = String(subject?.name ?? '').trim() || '未命名自然人'
  const idNo = subject?.idNo || subject?.id_no || '(未提供)'
  return {
    name, idNo, status: 'coverage_limited', reason: 'no_person_id_api',
    text: `自然人 ${name}（身份证 ${idNo}）：元典未提供按身份证查询自然人涉诉/失信/执行信息的接口；请通过裁判文书网(https://wenshu.court.gov.cn/)、中国执行信息公开网(http://zxgk.court.gov.cn/)、信用中国(https://www.creditchina.gov.cn/)人工核查。任何按姓名的案例检索命中仅标「疑似同名，待核验」。`,
    matchLabel: 'suspected_homonym',
  }
}

/** 校验并拆分 dig_hints（保留 enterprise/case/person，未知 kind 单列 skipped_unknown_kind）。 */
export function buildDigHints(rawHints = []) {
  const valid = [], unknown = []
  const list = Array.isArray(rawHints) ? rawHints : []
  for (let i = 0; i < list.length; i += 1) {
    const h = list[i]
    const kind = String(h?.kind ?? '').trim()
    const target = String(h?.target ?? '').trim()
    const reason = String(h?.reason ?? '').trim() || '未说明深挖理由'
    const id = h?.id ? String(h.id) : `hint_${i + 1}_${createHash('sha256').update(`${kind}|${target}`).digest('hex').slice(0, 8)}`
    if (!target) { unknown.push({ id, kind: kind || 'empty', target: '', reason: 'empty_target' }); continue }
    if (!DIG_HINT_KINDS.includes(kind)) { unknown.push({ id, kind: kind || 'missing', target, reason: 'unknown_kind' }); continue }
    valid.push({ id, kind, target, normalizedTarget: kind === 'case' ? normalizeCaseNo(target) : target, reason, selected: false })
  }
  return { hints: valid, unknownHints: unknown }
}

/** 校验 P1 输出 JSON schema（report_md 为空不得宣称完成）。 */
export function validateAssessmentOutput(rawOutput) {
  let parsed = rawOutput
  if (typeof rawOutput === 'string') {
    const stripped = rawOutput.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    try { parsed = JSON.parse(stripped) } catch (e) {
      return { ok: false, error: `assessment_json_invalid: ${e.message}`, reportMd: '', digHints: [], unknownHints: [] }
    }
  }
  if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'assessment_output_invalid', reportMd: '', digHints: [], unknownHints: [] }
  const reportMd = String(parsed.report_md ?? '').trim()
  if (!reportMd) return { ok: false, error: 'empty_report_md', reportMd: '', digHints: [], unknownHints: [] }
  const { hints, unknownHints } = buildDigHints(parsed.dig_hints)
  return { ok: true, error: null, reportMd, digHints: hints, unknownHints }
}

/** 对应 risk_assessment.rs:321 render_dig_hints_md。 */
export function renderDigHintsMd(hints = [], ts = new Date().toISOString()) {
  const lines = [`# 深挖建议清单 · ${ts}`, '', `共 **${hints.length}** 条线索 — 需由律师勾选后启动 P2 深挖`, '', '---', '']
  const groups = { enterprise: [], case: [], person: [] }
  for (const h of hints) if (groups[h.kind]) groups[h.kind].push(h)
  const labels = { enterprise: '🏢 关联公司 / 主体企业', case: '⚖️ 新发现案号', person: '👤 关联自然人（仅疑似同名）' }
  for (const [kind, list] of Object.entries(groups)) {
    if (!list.length) continue
    lines.push(`## ${labels[kind]}（${list.length} 条）`, '')
    list.forEach((h, idx) => lines.push(`${idx + 1}. **${h.target}**`, `   - 深挖理由：${h.reason}`, ''))
  }
  return lines.join('\n')
}

/** 生成 MCP 目录匹配调用计划与预估费用（不把文件数当计费）。 */
export function buildCallPlan({ subjects = [], aggregation = null, filedAt = null, mcpCatalog = [] } = {}) {
  const catalogMap = new Map()
  for (const t of Array.isArray(mcpCatalog) ? mcpCatalog : []) {
    if (t?.endpoint) catalogMap.set(t.endpoint, t)
    if (t?.toolId) catalogMap.set(t.toolId, t)
  }
  const need = computeNeedList(aggregation), years = annualReportYears(filedAt), items = []
  let estimatedCost = 0
  for (const subj of subjects) {
    if (subj.kind === 'person') {
      items.push({ subject: subj.name, endpoint: 'placeholder', toolId: null, catalogMatched: false, estimatedCost: 0, skipped: false, note: '自然人无身份证接口，仅输出覆盖限制' })
      continue
    }
    const add = (ep, skipped = false, note = '') => {
      const cat = catalogMap.get(ep) || null
      const cost = skipped ? 0 : (Number.isFinite(cat?.cost) ? cat.cost : (DEFAULT_ENDPOINT_COST[ep] ?? 1))
      estimatedCost += cost
      items.push({ subject: subj.name, endpoint: ep, toolId: cat?.toolId || ep, catalogMatched: Boolean(cat), estimatedCost: cost, skipped, note })
    }
    add('search', false, '多候选需律师确认实体，禁止默认首项')
    add('aggregation', false, '聚合优先判定各模块')
    add('change_info', false, '必拉')
    add('out_invest', false, '必拉')
    for (const y of years) add(`annual_report_${y}`, false, '必拉')
    for (const mod of P1_OPTIONAL_MODULES) {
      add(mod, !need.needs[mod], !need.needs[mod] ? '聚合计数为 0，跳过' : (need.unknownFields.includes(mod) ? '聚合字段未知，保守补拉' : '聚合 > 0'))
    }
  }
  return { items, estimatedCost, skipped: need.skipped, warnings: need.warnings, unknownFields: need.unknownFields, fallbackFullPull: need.fallbackFullPull }
}

export function renderP1Markdown({ caseId, owner, pages, skipped, failures, personNotices, warnings, hints }) {
  const lines = [
    '# 被执行人调查 P1 风险评估报告（待律师确认）', '',
    `- 案件：${caseId} · 委托主体：${owner.partyName || owner.partyId || '未指定'} · 立场：${owner.stance}${owner.stanceBound ? '' : '（立场未绑定）'}`,
    `- 绑定版本：representationRevision=${owner.representationRevision} · inputRevision=${owner.inputRevision}`,
    `- 许可来源：${YUANDIAN_LICENSE_NOTE}`, '', '## 覆盖表（原材料）', '',
    ...pages.map(p => `- [原材料] ${p.subject} · ${p.endpoint} · 第 ${p.page}/${p.totalPages} 页 · ${p.docId ? `${p.docId}@r${p.docRevision || 1}` : 'inline'}${p.matchLabel === 'suspected_homonym' ? '（疑似同名，待核验）' : ''}`),
    ...skipped.map(s => `- [跳过] ${s.subject || ''} ${s.module || s.endpoint || ''}：${s.reason}`),
    ...failures.map(f => `- [失败] ${f.subject || ''} ${f.endpoint || ''}：查询失败（${f.error}）——不得视为未发现`),
    ...personNotices.map(n => `- [覆盖限制] ${n.text}`),
  ]
  if (warnings.length) lines.push('', '## 缺字段与回退说明（待续查）', ...warnings.map(w => `- ${w}`))
  lines.push(
    '', '## 四通保全详图（模型推断 · 待律师核实）',
    '- 通道一 · 直接锁定：待核实公开股权/冻结/查封记录', '- 通道二 · 调查追踪：待核实变更/地址/知识产权',
    '- 通道三 · 债权拦截：待核实应收与胜诉债权', '- 通道四 · 关联穿透：见下方 dig_hints 关联企业/案号',
    '', '## ⚠️ 拒执风险线索', '只列事实与时间判断，不替律师下行动建议；未发现立案后变更或材料不足时须明示待核。',
    '', '## 来源类别区分', '- 原材料：上方覆盖表所列原始响应页', '- 对方陈述：无（本阶段未接入对方提交陈述）',
    '- 裁判认定：以文书原件为准，不从摘要推断', '- 模型推断：四通保全详图与 dig_hints 仅作核查线索',
    '', `## 待选深挖线索（dig_hints，共 ${hints.length} 条）`, ...hints.map(h => `- [${h.kind}] ${h.target} — ${h.reason}`),
    '', '> 声明：本报告含原件定位和未覆盖范围，不称全无风险；失败项不计为未发现。',
  )
  return lines.join('\n')
}

export function renderP2Markdown(caseId, bound, run, hintsUsed) {
  return [
    `# 被执行人调查 P2 深挖报告（第 ${run.round} 轮 · 待律师确认）`, '',
    `- 案件：${caseId} · 绑定 P1：${bound.p1.reportDocId}@r${bound.p1.reportDocRevision}`,
    `- 执行线索 hintsUsed=${hintsUsed} · 实际调用 callsUsed=${run.callsUsed}/${run.maxCalls} · 费用合计=${run.costTotal} · 停止原因=${run.stopReason}`,
    `- 深度：${run.round}/${run.maxDepth} · 剩余待选线索：${run.pendingHints.length} 条`, '',
    '## 覆盖与原始响应定位',
    ...run.pages.map(p => `- [原材料] ${p.subject} · ${p.endpoint} · ${p.page}/${p.totalPages} · ${p.docId}@r${p.docRevision}${p.matchLabel === 'suspected_homonym' ? '（疑似同名，待核验）' : ''}`),
    ...run.skipped.map(s => `- [跳过] ${s.kind || ''} ${s.target || ''} ${s.endpoint || ''}：${s.reason}`),
    ...run.failures.map(f => `- [失败] ${f.subject || ''} ${f.endpoint || ''}：查询失败（${f.error}）`), '',
    '> 声明：本报告含原件定位和未覆盖范围，不称全无风险；未执行或失败项不计为未发现。',
  ].join('\n')
}
