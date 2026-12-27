/**
 * Contract review escalation routing, dual-path signoffs, and feedback/notes/playbook routes (P14-W58 / P03-W10).
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError, invalid } from '../shared.js'
import { createBufferedRoute, notFound } from './http.js'
import { createPlaybooksService } from '../../playbooks.js'

export const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

export function resolveEscalationMatrix(db, config, row, input = {}) {
  if (input.matrix && typeof input.matrix === 'object' && !Array.isArray(input.matrix)) {
    return { matrix: input.matrix, policyRevision: String(input.policy_revision ?? row.policy_revision ?? 'custom') }
  }
  const routing = JSON.parse(row.routing_json || '{}')
  if (routing.playbookId) {
    try {
      const pb = db.prepare('SELECT * FROM playbooks WHERE id=?').get(String(routing.playbookId))
      const holder = pb && parseList(pb.rules_json).find((r) => r && typeof r === 'object' && r.escalationMatrix && typeof r.escalationMatrix === 'object')
      if (holder) return { matrix: holder.escalationMatrix, policyRevision: String(pb.revision) }
    } catch {}
  }
  if (config.escalationMatrix && typeof config.escalationMatrix === 'object') {
    return { matrix: config.escalationMatrix, policyRevision: String(config.policyRevision ?? row.policy_revision ?? 'config') }
  }
  return { matrix: null, policyRevision: String(row.policy_revision || '') }
}

export function routeEscalationIssue(issue, matrix, side) {
  if (!matrix || typeof matrix !== 'object') return { ok: false, code: 'escalation_matrix_incomplete', needsConfig: true, message: '升级矩阵缺失，请先补齐策略库或事项配置；不编造审批人姓名。' }
  const sideKey = side === 'sales' || side === 'purchasing' ? side : ''
  const scoped = sideKey && matrix[sideKey] && typeof matrix[sideKey] === 'object' ? matrix[sideKey] : matrix
  const issueType = ['automatic_trigger', 'dollar_threshold', 'term_deviation', 'business_decision'].includes(issue?.type) ? issue.type : ''
  const clause = String(issue?.clause || issue?.category || '').trim()
  const amount = typeof issue?.amount === 'number' && Number.isFinite(issue.amount) ? issue.amount : null
  const autoTriggers = Array.isArray(scoped.autoTriggers) ? scoped.autoTriggers : []
  const dollarThresholds = Array.isArray(scoped.dollarThresholds) ? scoped.dollarThresholds : []
  const termDeviations = Array.isArray(scoped.termDeviations) ? scoped.termDeviations : []
  let matched = null, reason = ''
  if (issueType === 'automatic_trigger' || (!issueType && clause)) {
    matched = autoTriggers.find((r) => r && r.approver && (r.clause === clause || r.key === clause)) || null
    if (matched) reason = matched.reason || `命中自动触发条款：${clause}`
  }
  if (!matched && (issueType === 'dollar_threshold' || amount !== null)) {
    if (!dollarThresholds.length) return { ok: false, code: 'escalation_matrix_incomplete', needsConfig: true, message: '金额阈值配置缺失，请先补齐升级阈值；不编造审批人姓名。' }
    const sorted = [...dollarThresholds].filter((r) => r && Number.isFinite(Number(r.minAmount)) && r.approver).sort((a, b) => Number(b.minAmount) - Number(a.minAmount))
    matched = amount !== null ? sorted.find((r) => amount >= Number(r.minAmount)) : null
    if (!matched) return { ok: false, code: 'escalation_matrix_incomplete', needsConfig: true, message: '未匹配到金额阈值规则，请补齐阈值或明确金额；不编造审批人姓名。' }
    reason = matched.reason || `金额 ${amount} 达到阈值 ${matched.minAmount}`
  }
  if (!matched && (issueType === 'term_deviation' || clause)) {
    matched = termDeviations.find((r) => r && r.approver && (r.clause === clause || r.key === clause)) || null
    if (matched) reason = matched.reason || `条款偏离：${clause}`
  }
  if (!matched && typeof scoped.defaultApprover === 'string' && scoped.defaultApprover.trim()) {
    matched = { approver: scoped.defaultApprover.trim(), level: scoped.defaultLevel || 'default' }
    reason = '未命中专项规则，按默认升级审批人处理（存疑附注）'
  }
  if (!matched || !String(matched.approver || '').trim()) return { ok: false, code: 'escalation_matrix_incomplete', needsConfig: true, message: '升级矩阵缺少对应审批规则或阈值，请先补齐配置；不编造审批人姓名。' }
  const uncertain = issue?.uncertain === true || !issueType
  const draftAsk = [
    '【待审批升级请求 · 草稿未发送】', `代表方：${sideKey || '未指定'}`,
    `合同表述：${String(issue?.contractText || issue?.summary || clause || '待补充')}`,
    `策略/Playbook 立场：${String(issue?.playbookPosition || '待核对策略库基准')}`,
    `备选方案与建议：${String(issue?.recommendation || '请补充备选方案与推荐意见')}`,
    `建议审批人：${String(matched.approver).trim()}`, `需决定截止日：${String(issue?.due_date || '待指定')}`,
    ...(uncertain ? ['附注：当前议题定性或依据存疑，已附注升级，请人工核实。'] : []),
  ].join('\n')
  return { ok: true, approver: String(matched.approver).trim(), level: String(matched.level || issueType || 'escalation'), side: sideKey, reason: String(issue?.reason || reason), uncertain, uncertainNote: uncertain ? '存疑即附注升级' : '', draftAsk, status: 'drafted', sent: false, networkSent: false }
}

export function createEscalation(rt, input) {
  const row = rt.get(input.id || input.reviewId)
  if (input.autoSend === true && !input.sentEvidence) return { ok: false, code: 'no_auto_send', status: 'drafted', networkSent: false, message: '禁止无指令或无凭据自动发送；请先生成草稿并由律师人工发送。' }
  const resolved = resolveEscalationMatrix(rt.db, rt.config, row, input)
  const routed = routeEscalationIssue(input.issue || { type: input.issueType, clause: input.clause, amount: input.amount, contractText: input.contractText, playbookPosition: input.playbookPosition, recommendation: input.recommendation, due_date: input.due_date, reason: input.reason, uncertain: input.uncertain }, resolved.matrix, input.side)
  if (!routed.ok) return { ...routed, written: false }
  const list = parseList(row.escalations_json)
  const record = {
    id: `esc_${randomUUID()}`, issue_id: String(input.issue_id || input.issue?.id || ''), source_revision: row.revision, policy_revision: resolved.policyRevision,
    side: routed.side, level: routed.level, approver: routed.approver, reason: routed.reason, due_date: String(input.due_date || input.issue?.due_date || ''),
    draft_ask: routed.draftAsk, uncertain: routed.uncertain, uncertain_note: routed.uncertainNote, status: 'drafted', sent_evidence: '', network_sent: false,
    decision: '', decided_by: '', decided_at: '', native_revisions_mutated: false, created_at: new Date().toISOString(),
  }
  list.push(record)
  rt.db.prepare('UPDATE nonlit_reviews SET escalations_json=?,policy_revision=?,updated_at=? WHERE id=?').run(JSON.stringify(list), resolved.policyRevision, Date.now(), row.id)
  rt.cases.appendAudit('nonlit.review.escalation.create', row.id, { escalationId: record.id, approver: record.approver, status: 'drafted' })
  return { ok: true, escalation: record, written: true }
}

export function updateEscalationStatus(rt, input) {
  const row = rt.get(input.id || input.reviewId), list = parseList(row.escalations_json)
  const idx = list.findIndex((item) => item && item.id === input.escalationId)
  if (idx < 0) throw notFound('升级请求不存在')
  const item = { ...list[idx] }, target = input.status
  if (target === 'sent') {
    const evidence = typeof input.sentEvidence === 'string' ? input.sentEvidence.trim() : ''
    if (input.offline === true || input.networkSent === false || !evidence) {
      return { ok: false, code: input.offline === true || input.networkSent === false ? 'offline_draft_only' : 'sent_evidence_required', status: item.status, escalation: item, written: false, message: '断网或缺少实际发送凭据时不得标记 sent；保持 drafted 状态。' }
    }
    Object.assign(item, { status: 'sent', sent_evidence: evidence, sent_at: new Date().toISOString(), network_sent: true })
  } else if (target === 'decided') {
    const decision = typeof input.decision === 'string' ? input.decision.trim() : ''
    if (!decision) throw invalid('记录决定须填写 decision')
    Object.assign(item, { status: 'decided', decision, decided_by: typeof input.decided_by === 'string' ? input.decided_by.trim() : '', decision_note: typeof input.decision_note === 'string' ? input.decision_note.trim() : '', decided_at: new Date().toISOString(), native_revisions_mutated: false })
  } else throw invalid('升级状态只允许流转至 sent 或 decided')
  list[idx] = item
  rt.db.prepare('UPDATE nonlit_reviews SET escalations_json=?,updated_at=? WHERE id=?').run(JSON.stringify(list), Date.now(), row.id)
  rt.cases.appendAudit('nonlit.review.escalation.' + target, row.id, { escalationId: item.id, status: item.status })
  return { ok: true, escalation: item, nativeRevisionsMutated: false, written: true }
}

export function createSignoff(rt, input) {
  const row = rt.get(input.id || input.reviewId)
  const decidedBy = typeof input.decided_by === 'string' ? input.decided_by.trim() : '', decision = typeof input.decision === 'string' ? input.decision.trim() : ''
  if (!decidedBy || !decision) throw invalid('签核记录须填写 decided_by 与 decision')
  if (!['approved', 'rejected', 'pending', 'conditional'].includes(decision)) throw invalid('签核决定只允许 approved/rejected/pending/conditional')
  const basisRev = Number.isSafeInteger(Number(input.basis_revision)) && Number(input.basis_revision) >= 1 ? Number(input.basis_revision) : row.revision
  const unverifiedLaw = input.lawStatus === 'unverified' || input.hasUnverifiedLaw === true
  const record = {
    id: `signoff_${randomUUID()}`, level: typeof input.level === 'string' ? input.level.trim() : 'internal_attestation',
    reason: typeof input.reason === 'string' ? input.reason.trim() : '', decided_by: decidedBy, role: typeof input.role === 'string' ? input.role.trim() : '',
    decision, basis_revision: basisRev, policy_revision: String(input.policy_revision ?? row.policy_revision ?? ''),
    clause_id: typeof input.clause_id === 'string' ? input.clause_id.trim() : '', comment: typeof input.comment === 'string' ? input.comment.trim() : '',
    authority_status: 'attested_unverified', verified: false, verified_by_principal: '', verified_role: '', clear_to_send: false, is_identity_root: false, model_tool_auth_granted: false,
    ...(unverifiedLaw ? { law_status: 'unverified', law_clear_note: 'role=律师 不能将未核法条变为 clear' } : {}), created_at: new Date().toISOString(),
  }
  const list = parseList(row.signoffs_json); list.push(record)
  rt.db.prepare('UPDATE nonlit_reviews SET signoffs_json=?,updated_at=? WHERE id=?').run(JSON.stringify(list), Date.now(), row.id)
  rt.cases.appendAudit('nonlit.review.signoff.create', row.id, { signoffId: record.id, decision, authority_status: 'attested_unverified' })
  return { ok: true, signoff: record, written: true }
}

export async function verifySignoff(rt, input, headers, signal) {
  const row = rt.get(input.id || input.reviewId), list = parseList(row.signoffs_json)
  const idx = list.findIndex((item) => item && item.id === input.signoffId)
  if (idx < 0) throw notFound('签核记录不存在')
  const principal = input.principal && typeof input.principal === 'object' ? input.principal : null
  const verifier = typeof rt.config.authorityVerifier === 'function' ? rt.config.authorityVerifier : null
  let check = { allowed: false, principalId: '', verifiedRole: '', status: 403, reason: '未接通真实组织权限校验，保持 attested_unverified' }
  if (verifier) {
    try {
      const res = await verifier({ reviewId: row.id, projectId: row.project_id, signoff: list[idx], principal, headers, signal })
      check = res?.allowed === true && typeof res.verifiedRole === 'string' && res.verifiedRole.trim() && typeof res.principalId === 'string' && res.principalId.trim()
        ? { allowed: true, principalId: res.principalId.trim(), verifiedRole: res.verifiedRole.trim(), status: 200 }
        : { allowed: false, principalId: '', verifiedRole: '', status: res?.status || 403, reason: res?.reason || '权限校验未通过（403）' }
    } catch (e) { check = { allowed: false, principalId: '', verifiedRole: '', status: e?.status || 403, reason: e?.message || '权限校验拒绝（403）' } }
  } else if (rt.workspace.access && process.env.JUSCITE_TEAM_MODE === '1') {
    try {
      await rt.workspace.access.asActor(signal, async (actor) => {
        if (!await rt.workspace.access.canAccessCase(actor, row.project_id, 'review') || !actor.role) throw new NamedApiError('forbidden', '组织权限校验拒绝', 403)
        check = { allowed: true, principalId: actor.principalId, verifiedRole: actor.role, status: 200 }
      })
    } catch (e) { check = { allowed: false, principalId: '', verifiedRole: '', status: e?.status || 403, reason: e?.message || '组织权限校验拒绝（403）' } }
  }
  if (!check.allowed) {
    rt.cases.appendAudit('nonlit.review.signoff.verify_denied', row.id, { signoffId: list[idx].id, status: 403, reason: check.reason })
    throw new NamedApiError('forbidden', check.reason || '权限校验拒绝（403），未写入 approved attestation', 403)
  }
  const updated = { ...list[idx], authority_status: 'authority_verified', verified: true, verified_by_principal: check.principalId, verified_role: check.verifiedRole, verified_at: new Date().toISOString() }
  list[idx] = updated
  rt.db.prepare('UPDATE nonlit_reviews SET signoffs_json=?,updated_at=? WHERE id=?').run(JSON.stringify(list), Date.now(), row.id)
  rt.cases.appendAudit('nonlit.review.signoff.verified', row.id, { signoffId: updated.id, principalId: check.principalId, verifiedRole: check.verifiedRole })
  return { ok: true, signoff: updated, written: true }
}

export function mountReviewExactRoutes(ctx, db) {
  const exactRoute = createBufferedRoute(ctx, '/api/juscite-cases/contract-reviews', {
    jsonError: 'JSON请求格式错误（未保存）', objectError: '请提供资料对象（未保存）', abortMessage: '操作已取消，未保存', effectLabel: false,
  })
  exactRoute('/feedback', ['POST'], (_req, input) => {
    const reviewId = typeof input.reviewId === 'string' ? input.reviewId.trim() : '', proposalId = typeof input.proposalId === 'string' ? input.proposalId.trim() : ''
    if (!reviewId || !proposalId) throw invalid('请给出 reviewId 与 proposalId（反馈未保存）')
    if (!['like', 'dislike'].includes(input.rating)) throw invalid('rating 只允许 like/dislike（反馈未保存）')
    const id = `note_${randomUUID()}`
    db.prepare('INSERT INTO contract_review_notes(id,review_id,proposal_id,kind,rating,note,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, reviewId, proposalId, 'feedback', input.rating, typeof input.note === 'string' ? input.note.trim() : '', Date.now())
    return { saved: true, id, reviewId, proposalId, rating: input.rating }
  })
  exactRoute('/internal-note', ['POST'], (_req, input) => {
    const reviewId = typeof input.reviewId === 'string' ? input.reviewId.trim() : '', note = typeof input.note === 'string' ? input.note.trim() : ''
    if (!reviewId || !note) throw invalid('请给出 reviewId 与备注内容（备注未保存）')
    if (note.length > 20000) throw invalid('内部备注不超过20000字符（备注未保存）')
    const id = `note_${randomUUID()}`
    db.prepare('INSERT INTO contract_review_notes(id,review_id,proposal_id,kind,rating,note,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, reviewId, '', 'internal_note', '', note, Date.now())
    return { saved: true, id, reviewId }
  })
  const playbooks = createPlaybooksService({ db })
  exactRoute('/append-playbook', ['POST'], (_req, input) => playbooks.appendToPlaybook(input))
}
