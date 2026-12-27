import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import { advanceRunVersion, auditRun, readRun, viewRun, writeSavepoint } from './ca-core.js'
import { w06Error, w06FindReasoningNode, w06NormalizePatch, w06Parse } from './ca-w06-schemas.js'
import { w06CaseId, w06StaleReasons } from './ca-w06-specs.js'
import { w06Prepare, w06RunWorkUnit } from './ca-w06-exec.js'

async function loadReasoningSnapshot(ws, input, { expectedStatus, noWorkspaceMsg, wrongStatusMsg, checkStale, optionalRevision = false }) {
  const runId = typeof input.runId === 'string' ? input.runId.trim() : ''
  if (!runId) throw w06Error('invalid_request', '需要 runId', 400)
  const caseId = await w06CaseId(ws, input, 'edit', runId)
  const row = readRun(ws, caseId, runId)
  if (row.kind !== 'reasoning') throw w06Error('analysis_kind_mismatch', '该记录不是推理快照', 409)
  const payload = w06Parse(row)
  if (!payload.workspace) throw w06Error('snapshot_not_reviewable', noWorkspaceMsg, 409)
  if (row.status !== expectedStatus) throw w06Error('snapshot_not_reviewable', wrongStatusMsg, 409)
  if (checkStale) {
    const stale = await w06StaleReasons(ws, row)
    if (stale.length) throw w06Error('snapshot_stale', '推理快照已与当前案件输入不一致，请重新生成', 409, { staleReasons: stale })
  }
  if ((!optionalRevision || input.expectedRevision !== undefined) && input.expectedRevision !== row.revision) {
    reject('analysis_revision_conflict', '该快照已被并发修改，请刷新', 409)
  }
  return { runId, caseId, row, payload }
}

export async function generateReasoningSnapshot(ws, input, actor, signal) {
  const caseId = await w06CaseId(ws, input, 'edit')
  const prepared = await w06Prepare(ws, 'reasoning', { ...input, caseId }, actor, signal)
  const runId = prepared.run.id, expectedRevision = prepared.run.revision
  const row = await w06RunWorkUnit(ws, { caseId, runId, expectedRevision, outboundApproved: input.outboundApproved === true }, actor, signal, readRun(ws, caseId, runId))
  return { run: viewRun(row), payload: w06Parse(row), recovery: row.recovery, existing: prepared.existing }
}

export async function reviseReasoningNode(ws, input, actor) {
  const { runId, caseId, row, payload } = await loadReasoningSnapshot(ws, input, {
    expectedStatus: 'awaiting_review', noWorkspaceMsg: '推理快照尚未通过结构校验，不能修订',
    wrongStatusMsg: '仅 awaiting_review 快照可修订；旧候选只读可查', checkStale: true,
  })
  const nodePath = ['claim', 'element', 'node'].includes(input.nodePath) ? input.nodePath : null
  if (!nodePath) throw w06Error('invalid_request', 'nodePath 须为 claim/element/node', 400)
  const node = w06FindReasoningNode(payload.workspace, nodePath, input.nodeId)
  if (!node) throw w06Error('review_target_not_found', '修订目标不存在', 404)
  const patchRaw = w06NormalizePatch(input.patch)
  const allowedKeys = new Set([...Object.keys(node.aiOriginal || {}), 'review_status'])
  const patch = {}
  for (const [key, value] of Object.entries(patchRaw)) if (allowedKeys.has(key)) patch[key] = value
  if (!Object.keys(patch).length) throw w06Error('empty_revision', '修订 patch 没有可应用字段', 400)
  const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : '人工修订'
  node.humanRevision = { ...(node.humanRevision || {}), ...patch }
  node.effective = { ...(node.aiOriginal || {}), ...node.humanRevision }
  node.reviewStatus = typeof patch.review_status === 'string' ? patch.review_status : 'modified'
  node.effective.review_status = node.reviewStatus
  node.revision = (node.revision || 1) + 1
  payload.traces = Array.isArray(payload.traces) ? payload.traces : []
  payload.traces.push({ action: 'revise', nodePath, nodeId: node.id, nodeKey: node.key, aiSuggestion: node.aiOriginal, humanRevision: node.humanRevision, reason, at: Date.now(), actor: actor?.principalId || '' })
  const saved = writeSavepoint(ws.db, () => {
    const revision = advanceRunVersion(ws.db, runId, input.expectedRevision)
    ws.db.prepare('UPDATE case_analysis_runs SET payload_json=?,updated_at=? WHERE id=?').run(JSON.stringify(payload), Date.now(), runId)
    auditRun(ws, 'reasoning_revise', { ...row, revision }, { nodePath, nodeId: node.id, reason })
    return readRun(ws, caseId, runId)
  })
  return { run: viewRun(saved), payload, node }
}

const isNodeRejected = (n) => n.reviewStatus === 'rejected' || n.effective?.review_status === 'rejected'

function selectReasoningAdoption(workspace, nodeIds) {
  const selectedClaims = new Set(), selectedElements = new Set(), selectedNodes = new Set(), notFound = []
  for (const nodeId of nodeIds) {
    const claim = workspace.claims.find((c) => c.id === nodeId || c.key === nodeId)
    if (claim) { selectedClaims.add(claim.id); continue }
    const element = workspace.elements.find((e) => e.id === nodeId || e.key === nodeId)
    if (element) { selectedElements.add(element.id); continue }
    const node = workspace.nodes.find((n) => n.id === nodeId || n.key === nodeId)
    if (node) { selectedNodes.add(node.id); continue }
    notFound.push(nodeId)
  }
  const refused = [], adoptedClaims = [], adoptedElements = [], adoptedNodes = []
  for (const claimId of selectedClaims) {
    const claim = workspace.claims.find((c) => c.id === claimId)
    if (isNodeRejected(claim)) refused.push({ nodeId: claim.id, nodePath: 'claim', reason: 'node_rejected' })
    else adoptedClaims.push(claim)
  }
  const adoptedClaimIds = new Set(adoptedClaims.map((c) => c.id))
  for (const elementId of selectedElements) {
    const element = workspace.elements.find((e) => e.id === elementId)
    if (isNodeRejected(element)) refused.push({ nodeId: element.id, nodePath: 'element', reason: 'node_rejected' })
    else if (!adoptedClaimIds.has(element.claimId)) refused.push({ nodeId: element.id, nodePath: 'element', reason: 'parent_claim_not_adopted' })
    else adoptedElements.push(element)
  }
  const adoptedElementIds = new Set(adoptedElements.map((e) => e.id))
  for (const nodeId of selectedNodes) {
    const node = workspace.nodes.find((n) => n.id === nodeId)
    if (isNodeRejected(node)) refused.push({ nodeId: node.id, nodePath: 'node', reason: 'node_rejected' })
    else if (!node.claimId || !adoptedClaimIds.has(node.claimId)) refused.push({ nodeId: node.id, nodePath: 'node', reason: 'parent_claim_not_adopted' })
    else if (node.elementId && !adoptedElementIds.has(node.elementId)) refused.push({ nodeId: node.id, nodePath: 'node', reason: 'parent_element_not_adopted' })
    else if (node.parentNodeId && workspace.nodes.find((n) => n.id === node.parentNodeId && isNodeRejected(n))) refused.push({ nodeId: node.id, nodePath: 'node', reason: 'parent_node_rejected' })
    else adoptedNodes.push(node)
  }
  for (const id of nodeIds) if (notFound.includes(id)) refused.push({ nodeId: id, nodePath: 'unknown', reason: 'not_found' })
  return { adoptedClaims, adoptedElements, adoptedNodes, refused }
}

export async function adoptReasoningSnapshot(ws, input, actor) {
  const { runId, caseId, row, payload } = await loadReasoningSnapshot(ws, input, {
    expectedStatus: 'awaiting_review', noWorkspaceMsg: '推理快照尚未通过结构校验，不能采纳',
    wrongStatusMsg: '仅 awaiting_review 快照可采纳；旧候选只读可查', checkStale: true,
  })
  const nodeIds = Array.isArray(input.nodeIds) ? [...new Set(input.nodeIds.map((v) => String(v ?? '').trim()).filter(Boolean))] : []
  if (!nodeIds.length) throw w06Error('invalid_request', '采纳需显式 nodeIds 集合', 400)
  const { adoptedClaims, adoptedElements, adoptedNodes, refused } = selectReasoningAdoption(payload.workspace, nodeIds)
  if (!adoptedClaims.length && !adoptedElements.length && !adoptedNodes.length) {
    return { run: viewRun(row), payload, adoptedNodeIds: [], adoptedClaimIds: [], adoptedElementIds: [], refused, adopted: false }
  }
  const now = Date.now()
  for (const item of [...adoptedClaims, ...adoptedElements, ...adoptedNodes]) {
    item.reviewStatus = 'adopted'; item.effective.review_status = 'adopted'; item.revision = (item.revision || 1) + 1
  }
  const adoption = {
    adoptedAt: now, adoptedBy: actor?.principalId || '',
    nodeIds: adoptedNodes.map((n) => n.id), claimIds: adoptedClaims.map((c) => c.id), elementIds: adoptedElements.map((e) => e.id),
    reason: typeof input.reason === 'string' ? input.reason : '',
  }
  payload.adoption = adoption
  payload.traces = Array.isArray(payload.traces) ? payload.traces : []
  payload.traces.push({ action: 'adopt', ...adoption })
  const saved = writeSavepoint(ws.db, () => {
    const revision = advanceRunVersion(ws.db, runId, input.expectedRevision)
    ws.db.prepare("UPDATE case_analysis_runs SET status='adopted',payload_json=?,updated_at=? WHERE id=?").run(JSON.stringify(payload), now, runId)
    auditRun(ws, 'reasoning_adopt', { ...row, revision }, { nodeIds: adoption.nodeIds, claimIds: adoption.claimIds, elementIds: adoption.elementIds })
    return readRun(ws, caseId, runId)
  })
  return { run: viewRun(saved), payload, adoptedNodeIds: adoption.nodeIds, adoptedClaimIds: adoption.claimIds, adoptedElementIds: adoption.elementIds, refused, adopted: true }
}

function buildProjectionRecord(workspace, candidate, allowedFactIds, runId, node, now) {
  const element = node.elementId ? workspace.elements.find((e) => e.id === node.elementId) : null
  let elementNames, burden, analysisHint
  if (element) {
    const eff = element.effective || element.aiOriginal || {}
    elementNames = [eff.name || element.key]
    burden = eff.burden_party ? [eff.burden_party] : []
    analysisHint = eff.research_question || eff.reasoning || eff.legal_question || ''
  } else {
    const claimElements = workspace.elements.filter((e) => e.claimId === node.claimId)
    elementNames = claimElements.map((e) => (e.effective || e.aiOriginal || {}).name || e.key)
    burden = [...new Set(claimElements.map((e) => (e.effective || e.aiOriginal || {}).burden_party).filter(Boolean))]
    analysisHint = (node.effective || node.aiOriginal || {}).description || '按请求权构成要件逐项审查。'
  }
  const factQuery = (candidate.fact_links || []).filter((link) => link.claim_key === node.claimKey && (!node.elementKey || link.element_key === node.elementKey))
  const relatedFactIds = [...new Set(factQuery.map((link) => String(link.fact_id)).filter((fid) => allowedFactIds.size === 0 || allowedFactIds.has(fid)))].sort()
  const eff = node.effective || node.aiOriginal || {}
  const issueId = `issue-${randomUUID()}`
  return {
    issueId, nodeId: node.id, nodeKey: node.key, title: eff.title || '', description: eff.description || '',
    issueType: eff.issue_type || '一般法律争点', importance: eff.importance || '中', elements: elementNames, burdenOfProof: burden,
    analysisHint, relatedFactIds, source: 'legal_reasoning', '来源': 'legal_reasoning', origin: { snapshotId: runId, nodeId: node.id, nodeKey: node.key },
    pendingTarget: '待接底稿', createdAt: now,
  }
}

export async function projectReasoningSnapshot(ws, input, actor) {
  const { runId, caseId, row, payload } = await loadReasoningSnapshot(ws, input, {
    expectedStatus: 'adopted', noWorkspaceMsg: '推理快照尚未通过结构校验，不能投影',
    wrongStatusMsg: '仅已采纳的推理快照可投影到争点区', checkStale: false, optionalRevision: true,
  })
  const snapshotKey = typeof input.snapshotKey === 'string' && input.snapshotKey.trim() ? input.snapshotKey.trim() : `snapshot:${runId}:${payload.generationVersion ?? 1}`
  const workspace = payload.workspace
  const adoptedNodes = workspace.nodes.filter((n) => n.reviewStatus === 'adopted' || n.effective?.review_status === 'adopted')
  if (!adoptedNodes.length) throw w06Error('no_projectable_issues', '该快照没有已采纳的可投影争点节点', 409)
  const candidate = payload.candidate || {}, allowedFactIds = new Set((payload.basisFacts || []).map((f) => f.fid))
  const projections = []
  let created = 0, reused = 0
  const saved = writeSavepoint(ws.db, () => {
    const now = Date.now()
    for (const node of adoptedNodes) {
      const existing = ws.db.prepare('SELECT * FROM case_analysis_reasoning_projections WHERE snapshot_id=? AND node_id=?').get(runId, node.id)
      let issueId, payloadRecord
      if (existing) {
        issueId = existing.issue_id; payloadRecord = JSON.parse(existing.payload_json || '{}'); reused += 1
      } else {
        payloadRecord = buildProjectionRecord(workspace, candidate, allowedFactIds, runId, node, now)
        issueId = payloadRecord.issueId
        const inserted = ws.db.prepare('INSERT INTO case_analysis_reasoning_projections(snapshot_id,node_id,case_id,issue_id,payload_json,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(snapshot_id,node_id) DO NOTHING').run(runId, node.id, caseId, issueId, JSON.stringify(payloadRecord), now)
        if (inserted.changes) created += 1
        else { const again = ws.db.prepare('SELECT issue_id,payload_json FROM case_analysis_reasoning_projections WHERE snapshot_id=? AND node_id=?').get(runId, node.id); issueId = again.issue_id; payloadRecord = JSON.parse(again.payload_json || '{}'); reused += 1 }
      }
      node.projectedIssueId = issueId
      projections.push(payloadRecord)
    }
    payload.projections = projections; payload.snapshotKey = snapshotKey
    payload.projectionNote = '待接底稿：A0795 争点投影目标区未就绪，投影映射保存在本记录与唯一映射表(snapshotId,nodeId)，不覆盖律师原争点'
    payload.traces = Array.isArray(payload.traces) ? payload.traces : []
    payload.traces.push({ action: 'project', snapshotKey, issueIds: projections.map((p) => p.issueId), created, reused, at: now, actor: actor?.principalId || '' })
    ws.db.prepare('UPDATE case_analysis_runs SET payload_json=?,updated_at=? WHERE id=?').run(JSON.stringify(payload), now, runId)
    auditRun(ws, 'reasoning_project', row, { snapshotKey, projectionCount: projections.length, created, reused })
    return readRun(ws, caseId, runId)
  })
  return { run: viewRun(saved), snapshotKey, projections, created, reused, note: payload.projectionNote, target: 'pending_base' }
}

export async function reasoningWorkspace(ws, input) {
  const caseId = await w06CaseId(ws, input, 'view')
  const rows = ws.db.prepare("SELECT * FROM case_analysis_runs WHERE case_id=? AND kind='reasoning' ORDER BY created_at DESC,id DESC").all(caseId)
  const viewRow = (row) => {
    const payload = w06Parse(row)
    return {
      ...viewRun(row), generationVersion: payload.generationVersion ?? null, validation: payload.validation ?? null,
      adoptedNodeIds: payload.adoption?.nodeIds || [], structuralOnly: payload.structuralOnly === true, structuralOnlyNote: payload.structuralOnlyNote || '',
    }
  }
  const selected = typeof input.runId === 'string' && input.runId ? rows.find((r) => r.id === input.runId) : rows[0]
  const payload = selected ? w06Parse(selected) : null
  return {
    snapshots: rows.map(viewRow), activeRunId: selected?.id || null, workspace: payload?.workspace || null,
    validation: payload?.validation || null, issues: payload?.issues || [], projections: payload?.projections || [],
    projectionNote: payload?.projectionNote || '', snapshotKey: payload?.snapshotKey || null, traces: payload?.traces || [], candidate: payload?.candidate || null,
  }
}
