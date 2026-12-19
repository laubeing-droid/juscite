/**
 * P10-W02（A0312 / G041 / K0518）：外发云 AI 前特权预检本地表单与回填差异纯逻辑。
 *
 * 方法资产：packaging/assets-src/skills/privilege-preflight/SKILL.md
 * （mike-workflows MIT；五因子定义与 STOP/CAUTION/SAFE 机械规则原文保留）。
 * 本模块只在本地做表单快照、机械分级与回填差异列，不发起任何网络/模型请求；
 * CAUTION/STOP 的本地脱敏草稿由调用方走现 privacy review-submit（本机复核）。
 */

export const PRIVILEGE_PREFLIGHT_FACTORS = Object.freeze([
  { key: 'client_identifiability', code: 'a', label: '客户可识别性', guide: '直接标识（公司名、登记号、个人姓名、案号）与马赛克：行业、城市、争议金额、事件日期组合能否锁定同一客户。' },
  { key: 'facts_under_professional_secrecy', code: 'b', label: '职业秘密下的事实', guide: '律师因提供法律服务知悉的全部事实，包括看似中性的「客户就该事项寻求咨询」。' },
  { key: 'litigation_strategy_work_product', code: 'c', label: '诉讼策略 / 工作成果', guide: '拟定诉辩、己方弱点评估、谈判策略、证人可信度内部分析；此类最危险，匿名化不能治愈策略本身。' },
  { key: 'third_party_personal_data', code: 'd', label: '第三方个人数据', guide: '证人、对方当事人、家属、客户员工；其未选律所也未接受云条款，通常是云处理中最弱的一环。' },
  { key: 'provider_terms', code: 'e', label: '提示词去向 / 服务商条款', guide: '是否用于训练、保留期、服务器地域、EEA 外传输依据、DPA（第28条 GDPR）、免费档与商业档差异；不知道时按最坏变体并明示 unknown。' },
])

export const PRIVILEGE_PREFLIGHT_LEVELS = Object.freeze(['CLEAN', 'CAUTION', 'CRITICAL'])

export const PRIVILEGE_PREFLIGHT_TARGETS = Object.freeze([
  { key: 'external-cloud', label: '外部云 AI 服务（浏览器聊天 / 办公助手 / 外部 API）' },
  { key: 'local-ai', label: '本机或本地部署模型（零云出站）' },
  { key: 'unknown', label: '未知服务（按最坏变体）' },
])

export const PRIVILEGE_PREFLIGHT_TERM_SOURCES = Object.freeze([
  { key: 'unknown', label: 'unknown（未知条款：不编造 DPA / 保留天数 / 地域，按最坏变体假设）' },
  { key: 'business-dpa', label: '商业档 + 已核 DPA（数据处理协议第 28 条）' },
  { key: 'consumer-paid', label: '个人付费档（未核 DPA / 保留期）' },
  { key: 'free-tier', label: '免费档（可能用于训练）' },
  { key: 'local-no-transfer', label: '本机模型（无 EEA 外传输、无云留存）' },
])

export const PRIVILEGE_PREFLIGHT_UNKNOWN_TERMS = Object.freeze({
  status: 'unknown', dpa: 'unknown', retentionDays: 'unknown', trainsOnData: 'unknown', region: 'unknown',
  note: '未填写条款来源：显示 unknown，不编造 DPA、保留天数或地域。',
})

const TERMS_DETAIL = Object.freeze({
  'business-dpa': { status: 'declared', dpa: 'declared', retentionDays: 'declared', trainsOnData: 'declared', region: 'declared', note: '按用户填报的商业档 DPA 条款；仍以实际合同文本为准。' },
  'consumer-paid': { status: 'declared', dpa: 'unknown', retentionDays: 'unknown', trainsOnData: 'declared', region: 'unknown', note: '个人付费档未核 DPA / 保留期 / 地域，保留 unknown。' },
  'free-tier': { status: 'declared', dpa: 'unknown', retentionDays: 'unknown', trainsOnData: 'declared', region: 'unknown', note: '免费档可能用于训练且未核 DPA / 保留期。' },
  'local-no-transfer': { status: 'declared', dpa: 'not_applicable', retentionDays: 'not_applicable', trainsOnData: 'no', region: 'local', note: '本机模型无 EEA 外传输与云留存。' },
})

/** 表单快照：供界面显示与探针断言（确定性、无副作用）。 */
export function preflightFormSnapshot(form = {}) {
  const target = PRIVILEGE_PREFLIGHT_TARGETS.find(item => item.key === form.target) ?? PRIVILEGE_PREFLIGHT_TARGETS[2]
  const termSource = PRIVILEGE_PREFLIGHT_TERM_SOURCES.find(item => item.key === form.termSource) ?? PRIVILEGE_PREFLIGHT_TERM_SOURCES[0]
  const terms = termSource.key === 'unknown' ? { ...PRIVILEGE_PREFLIGHT_UNKNOWN_TERMS } : { ...TERMS_DETAIL[termSource.key], key: termSource.key }
  return {
    fragment: typeof form.fragment === 'string' ? form.fragment : '',
    fragmentLength: typeof form.fragment === 'string' ? form.fragment.length : 0,
    target: { key: target.key, label: target.label },
    tier: typeof form.tier === 'string' && form.tier.trim() ? form.tier.trim() : 'unknown',
    termSource: { key: termSource.key, label: termSource.label },
    terms,
    factors: PRIVILEGE_PREFLIGHT_FACTORS.map(item => ({ key: item.key, code: item.code, label: item.label, level: form.factors?.[item.key] ?? null })),
  }
}

/**
 * 机械分级（原 SKILL.md 规则逐字收紧）：
 *  - 任一因子 CRITICAL → STOP；
 *  - 因子 (c) 诉讼策略 / 工作成果达 CAUTION 及以上 → STOP（脱敏不能治愈工作成果）；
 *  - 其余至少一个 CAUTION → CAUTION；
 *  - 全 CLEAN → SAFE（仅表示未发现风险因子，非法律担保）。
 * 未知服务条款：显示 unknown 且不编造 DPA/保留天数，未手填 e 因子时按最坏变体 CRITICAL。
 */
export function gradePrivilegePreflight(form = {}) {
  const fragment = typeof form.fragment === 'string' ? form.fragment : ''
  if (!fragment.trim()) return { ok: false, code: 'preflight_fragment_required', message: '请先填入实际待发片段。' }
  const snapshot = preflightFormSnapshot(form)
  const factors = {}
  for (const item of PRIVILEGE_PREFLIGHT_FACTORS) {
    const raw = form.factors?.[item.key]
    const level = PRIVILEGE_PREFLIGHT_LEVELS.includes(raw) ? raw : null
    factors[item.key] = { key: item.key, code: item.code, label: item.label, level, assumed: false, unknown: false }
  }
  const missing = PRIVILEGE_PREFLIGHT_FACTORS.filter(item => item.key !== 'provider_terms' && factors[item.key].level === null).map(item => item.key)
  if (missing.length) return { ok: false, code: 'preflight_factors_incomplete', missing, message: '五因子本地表单尚未填全。', snapshot }
  if (factors.provider_terms.level === null) {
    if (snapshot.terms.status === 'unknown') {
      factors.provider_terms.level = 'CRITICAL'
      factors.provider_terms.unknown = true
      factors.provider_terms.assumed = true
    } else if (snapshot.termSource.key === 'local-no-transfer') {
      factors.provider_terms.level = 'CLEAN'
      factors.provider_terms.assumed = true
    } else {
      factors.provider_terms.level = 'CAUTION'
      factors.provider_terms.assumed = true
    }
  }
  const scores = PRIVILEGE_PREFLIGHT_FACTORS.map(item => ({ ...factors[item.key] }))
  const scoreOf = key => factors[key].level
  let verdict, reason
  if (PRIVILEGE_PREFLIGHT_FACTORS.some(item => scoreOf(item.key) === 'CRITICAL')) {
    verdict = 'STOP'
    reason = '任一因子 CRITICAL → STOP（原机械规则）'
  } else if (['CAUTION', 'CRITICAL'].includes(scoreOf('litigation_strategy_work_product'))) {
    verdict = 'STOP'
    reason = '因子 (c) 诉讼策略/工作成果达 CAUTION 及以上 → STOP（脱敏不能治愈工作成果；原机械规则）'
  } else if (PRIVILEGE_PREFLIGHT_FACTORS.some(item => scoreOf(item.key) === 'CAUTION')) {
    verdict = 'CAUTION'
    reason = '无 CRITICAL 且因子 (c) 未达 CAUTION，但至少一个因子 CAUTION → CAUTION（原机械规则）'
  } else {
    verdict = 'SAFE'
    reason = '五因子全 CLEAN → SAFE（仅表示未发现风险因子，不构成法律担保；原机械规则）'
  }
  const disclosureImpact = verdict === 'STOP'
    ? '若该片段外发，秘密与策略本身即造成损害：对客户可能丧失信任并危及本案，对律师可能触发职业纪律与民事责任风险，对第三方可能引发 GDPR 申索。'
    : verdict === 'CAUTION'
      ? '存在可识别性或第三方个人数据风险因子；直接外发可能使客户或第三方被锁定，并触发职业秘密与 GDPR 义务风险。'
      : '未发现风险因子；SAFE 仅表示本次检查未检出，不担保不存在任何风险。'
  const recommendation = verdict === 'SAFE'
    ? '可由人工决定是否外发；本工作流未发送任何内容。'
    : verdict === 'CAUTION'
      ? '先在本机脱敏复核生成草稿并逐行核对；是否外发由律师本人决定。'
      : '停止外发：改为本机零云环境、本机模型、把问题抽象为规则提问或不用 AI；仍需要时只在本机生成脱敏草稿供人工核对。'
  return {
    ok: true,
    verdict,
    band: verdict,
    level: verdict === 'STOP' ? 'stop' : verdict === 'CAUTION' ? 'caution' : 'safe',
    reason,
    factors: scores,
    disclosureImpact,
    recommendation,
    terms: snapshot.terms,
    snapshot,
    zeroCloud: true,
    automaticCloudSend: false,
  }
}

/**
 * 回填前后差异列：把模型响应的脱敏稿与本机回填稿逐段对照（不落库、不外发）。
 */
export function backfillDiffColumns(derivedText, restoredText) {
  const before = String(derivedText ?? ''), after = String(restoredText ?? '')
  // 词元口径：[占位符] 整体、数字串整体、其余非空白词组/标点/空白；避免把 [手机号-1]↔13900001111 拆碎。
  const tokenize = (text) => text.match(/\[[^\]\r\n]{1,40}\]|[0-9]+|[^\s0-9[\]]+|\s+|./g) ?? []
  const left = tokenize(before), right = tokenize(after)
  let prefix = 0
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix += 1
  let suffix = 0
  while (suffix < left.length - prefix && suffix < right.length - prefix
    && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]) suffix += 1
  const midLeft = left.slice(prefix, left.length - suffix)
  const midRight = right.slice(prefix, right.length - suffix)
  const diffs = []
  // 中段若仍夹有相同词元，按相同词元拆成多段差异，便于并排核对。
  let li = 0, ri = 0, blockStart = 0, blockRightStart = 0
  while (li < midLeft.length && ri < midRight.length) {
    if (midLeft[li] === midRight[ri]) {
      if (li > blockStart || ri > blockRightStart) {
        diffs.push({ before: midLeft.slice(blockStart, li).join(''), after: midRight.slice(blockRightStart, ri).join('') })
      }
      li += 1; ri += 1; blockStart = li; blockRightStart = ri; continue
    }
    let foundLeft = -1, foundRight = -1
    for (let d = 1; d <= 40; d += 1) {
      if (foundLeft < 0 && li + d < midLeft.length && midLeft[li + d] === midRight[ri]) foundLeft = li + d
      if (foundRight < 0 && ri + d < midRight.length && midRight[ri + d] === midLeft[li]) foundRight = ri + d
      if (foundLeft >= 0 || foundRight >= 0) break
    }
    if (foundLeft >= 0) li = foundLeft
    else if (foundRight >= 0) ri = foundRight
    else { li = midLeft.length; ri = midRight.length }
  }
  if (li > blockStart || ri > blockRightStart) {
    diffs.push({ before: midLeft.slice(blockStart).join(''), after: midRight.slice(blockRightStart).join('') })
  }
  return {
    changed: before !== after,
    columns: [
      { key: 'derived', label: '脱敏稿', text: before },
      { key: 'restored', label: '回填稿', text: after },
    ],
    diffs,
  }
}

/**
 * 回填稿采纳：未显式采纳（adopted===true）绝不产生草稿（无自动写事实、不覆盖原件）；
 * 采纳后来源锚仍指原件的 documentId + revision（referencesOriginal:true）。
 */
export function composeAdoptedDraft({ derivedText, restoredText, adopted = false, title = '回填草稿', sourceAnchor = null } = {}) {
  const diff = backfillDiffColumns(derivedText, restoredText)
  if (adopted !== true) {
    return { written: false, autoWritten: false, requiresUserAdopt: true, diff, draft: null, sourceAnchor }
  }
  return {
    written: true, autoWritten: false, requiresUserAdopt: false, diff,
    draft: { title: String(title || '回填草稿'), content: String(restoredText ?? ''), kind: 'derived', derivedFrom: String(derivedText ?? ''), autoFactWrite: false },
    sourceAnchor: sourceAnchor ? { ...sourceAnchor, referencesOriginal: true } : null,
  }
}

export default { PRIVILEGE_PREFLIGHT_FACTORS, PRIVILEGE_PREFLIGHT_LEVELS, PRIVILEGE_PREFLIGHT_TARGETS, PRIVILEGE_PREFLIGHT_TERM_SOURCES, PRIVILEGE_PREFLIGHT_UNKNOWN_TERMS, preflightFormSnapshot, gradePrivilegePreflight, backfillDiffColumns, composeAdoptedDraft }
