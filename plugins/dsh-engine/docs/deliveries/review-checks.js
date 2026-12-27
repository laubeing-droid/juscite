// P02-W09 / P02-W59 交付确定性校验纯函数（受众摘要/书面决议/纪要/PIA）。
import { fail, str } from '../shared/utils.js'

export const DELIVERY_KINDS = ['stakeholder-summary', 'written-consent', 'board-minutes', 'plain-language-explanation', 'pia', 'policy-core', 'policy-supplement']
export const COMPLIANCE_KINDS = ['pia', 'policy-core', 'policy-supplement']
const MAJOR_ONE_OFF_CATEGORIES = [
  'm&a', 'merger', 'acquisition', 'asset-purchase', 'stock-purchase', 'investment',
  'financing', 'debt-facility', 'equity-issuance', 'change-of-control',
  'capital-structure', 'director-election', 'dissolution', 'material-real-estate',
]
const CHANNEL_LENGTH_CAPS = { email: 200, slack: 150 }
const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/

export function countWords(text) {
  const body = str(text)
  if (body === '') return 0
  let words = 0
  for (const token of body.split(/\s+/)) {
    if (!token) continue
    let cjk = 0, alnum = 0
    for (const ch of token) {
      if (CJK_PATTERN.test(ch)) cjk += 1
      else if (/[\p{L}\p{N}]/u.test(ch)) alnum += 1
    }
    if (cjk > 0) words += cjk
    else if (alnum > 0) words += 1
  }
  return words
}

export function checkLength({ text, channel = 'email', limit } = {}) {
  const cap = Number.isInteger(limit) && limit > 0 ? limit : (CHANNEL_LENGTH_CAPS[str(channel)] ?? 200)
  const words = countWords(text)
  return {
    words, cap, channel: str(channel) || 'email', pass: words < cap,
    message: words < cap ? `长度核销通过：${words} 词 < 上限 ${cap}` : `长度超限：${words} 词 ≥ 上限 ${cap}，拒收后再压缩`,
  }
}

export function reconcileRecipients({ targets, produced } = {}) {
  const normalize = list => [...new Set((Array.isArray(list) ? list : []).map(item => str(typeof item === 'string' ? item : item?.name ?? item?.audience)).filter(Boolean))]
  const want = normalize(targets), got = new Set(normalize(produced)), missing = want.filter(n => !got.has(n))
  return { targets: want, matched: want.filter(n => got.has(n)), missing, complete: want.length > 0 && missing.length === 0 }
}

export function assessConsentGate({ category = '', sameDay = false, hasSeed = false, hasRepository = false } = {}) {
  const major = MAJOR_ONE_OFF_CATEGORIES.includes(str(category).toLowerCase())
  const unverified = [
    'state-law notice（州法书面决议要件未逐条确认）',
    'outside counsel review（重大动作外请律师审阅）',
    'signatory conflicts（利益冲突披露/回避确认）',
  ]
  if (!hasSeed && !hasRepository) return { gate: 'no-precedent', houseFormat: false, readyToSign: false, unverified }
  if (major && sameDay) return { gate: 'stop', houseFormat: true, readyToSign: false, canDraft: true, unverified }
  if (major) return { gate: 'flag', houseFormat: true, readyToSign: false, canDraft: true, unverified }
  return { gate: 'clear', houseFormat: hasSeed || hasRepository, readyToSign: true, unverified: [] }
}

export function attendanceFromInvites({ invitees = [], attended = [] } = {}) {
  const unique = list => [...new Set((Array.isArray(list) ? list : []).map(n => str(n)).filter(Boolean))]
  const invited = unique(invitees), present = unique(attended), presentSet = new Set(present)
  return { invited, present, absentees: invited.filter(n => !presentSet.has(n)), coveredFromInvites: true }
}

export function tallyItem({ present = 0, recused = 0, abstained = 0, quorumKnown = false } = {}) {
  const total = Number(present) || 0, recusedN = Number(recused) || 0, abstainedN = Number(abstained) || 0
  if (total < 0 || recusedN < 0 || abstainedN < 0) fail('出席/回避/弃权人数不能为负')
  if (recusedN + abstainedN > total) fail('回避+弃权人数不能超过出席人数')
  return {
    present: total, recused: recusedN, abstained: abstainedN, voting: total - recusedN - abstainedN,
    quorumConfirmed: quorumKnown === true, note: quorumKnown === true ? 'quorum 已确认' : 'quorum 未知，不写 confirmed',
  }
}

export function assessPiaOutcome({ triage_risk = '', mitigations = [], conclusion = '', explanation = '' } = {}) {
  const risk = ['high', 'medium', 'low'].includes(str(triage_risk).toLowerCase()) ? str(triage_risk).toLowerCase() : ''
  const defaults = risk === '' ? ['triage 风险级未提供：按未分级默认处理并注明（不在无输入时沿用任何评级）'] : []
  const rows = (Array.isArray(mitigations) ? mitigations : []).map(row => ({
    item: str(row?.item ?? row?.risk) || '（未具名措施）',
    status: ['done', 'planned', 'gap'].includes(str(row?.status).toLowerCase()) ? str(row?.status).toLowerCase() : 'gap',
    evidence: str(row?.evidence),
  }))
  const unfinished = rows.filter(r => r.status !== 'done').map(r => ({ item: r.item, status: r.status }))
  const missingEvidence = rows.filter(r => r.status === 'done' && r.evidence === '').map(r => r.item)
  const unverified = missingEvidence.map(item => `措施「${item}」标 done 但缺完成凭据（无凭据不按已完成核销）`)
  const normalized = str(conclusion).toLowerCase()
  const claimingResolved = ['approved', 'approved-with-conditions', 'low'].includes(normalized)
  const blocked = risk === 'high' || unfinished.length > 0 || missingEvidence.length > 0
  let verdict = 'ok'
  if (claimingResolved && blocked) {
    if (str(explanation) === '') {
      verdict = 'blocked'
      unverified.push(`triage=${risk || '未分级'} 且有 ${unfinished.length + missingEvidence.length} 项未闭环措施：不得无解释降为 ${normalized}（severity floor）`)
    } else verdict = 'downgraded-with-explanation'
  }
  return {
    verdict, conclusion: str(conclusion), triage_risk: risk || 'unrated(default noted)',
    unfinished, missing_evidence: missingEvidence, defaults, unverified,
    note: verdict === 'blocked' ? 'PIA 不得无解释降到低风险或 approved' : verdict === 'downgraded-with-explanation' ? '降级已附解释：新版本须说明变更原因' : '结论与措施状态一致',
  }
}
