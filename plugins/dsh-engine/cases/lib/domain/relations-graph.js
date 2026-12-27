/**
 * 案件关系图谱：有界 BFS 网络、路径探索、同名主体合并与整案全景（从 relations.js 拆出）。
 */
import { randomUUID } from 'node:crypto'
import { trimStr } from '../shared.js'
import {
  CONTACT_RELATION_TYPES, TYPED_RELATION_TYPES,
  relationError, nodeIds, normalizeName, normalizeNodeToken,
  listCaseLinks, listContactRelations, listObjectEdges,
} from './relations-store.js'

function addAdjacencyEdge(adjacency, from, to, edge) {
  if (!adjacency.has(from)) adjacency.set(from, [])
  if (!adjacency.has(to)) adjacency.set(to, [])
  adjacency.get(from).push({ other: to, edge, forward: true })
  adjacency.get(to).push({ other: from, edge: { ...edge, direction: 'reverse' }, forward: false })
}

function buildAdjacency(ctx, kinds) {
  const adjacency = new Map()
  if (kinds.includes('case')) {
    for (const row of ctx.db.prepare('SELECT * FROM case_links WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
      if (!ctx.caseOf(row.case_a) || !ctx.caseOf(row.case_b)) continue
      addAdjacencyEdge(adjacency, nodeIds.case(row.case_a), nodeIds.case(row.case_b), {
        id: row.id, kind: 'case_link', label: row.label || '案件关联', reverseLabel: row.label || '案件关联',
        basis: row.basis, status: row.status, sourceRef: ctx.parse(row.source_ref_json, {}),
      })
    }
  }
  if (kinds.includes('contact')) {
    for (const row of ctx.db.prepare('SELECT * FROM contact_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
      if (!ctx.clientOf(row.source_id) || !ctx.clientOf(row.target_id)) continue
      const rule = CONTACT_RELATION_TYPES[row.rel_type] ?? { directed: true, reverseLabel: `${row.rel_type}（反向）` }
      addAdjacencyEdge(adjacency, nodeIds.person(row.source_id), nodeIds.person(row.target_id), {
        id: row.id, kind: 'contact_relation', label: row.label || row.rel_type, reverseLabel: rule.reverseLabel,
        symmetric: !rule.directed, basis: row.basis, status: row.status, sourceRef: ctx.parse(row.source_ref_json, {}),
      })
    }
  }
  if (kinds.includes('object')) {
    for (const row of ctx.db.prepare('SELECT * FROM typed_object_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
      const rule = TYPED_RELATION_TYPES[row.edge_type] ?? { symmetric: false, reverseLabel: `${row.edge_type}（反向）` }
      addAdjacencyEdge(adjacency, normalizeNodeToken(row.source_kind, row.source_id), normalizeNodeToken(row.target_kind, row.target_id), {
        id: row.id, kind: 'object_relation', label: row.label || row.edge_type, reverseLabel: rule.reverseLabel,
        symmetric: rule.symmetric, basis: row.basis, status: row.status, sourceRef: ctx.parse(row.source_ref_json, {}),
      })
    }
  }
  return adjacency
}

function runBoundedNetwork(ctx, { rootId, kind, depth = 2, maxNodes = 100, maxReads = 400, hubDegree = 25, labelOf }) {
  const adjacency = buildAdjacency(ctx, [kind === 'case' ? 'case' : 'contact'])
  const nodes = new Map([[rootId, { id: rootId, label: labelOf(rootId), kind }]])
  const edges = new Map(), paths = [], visited = new Set([rootId]), hubsNotExpanded = [], reasons = []
  let reads = 0, truncated = false, frontier = [rootId]
  const pushReason = (r) => { truncated = true; if (!reasons.includes(r)) reasons.push(r) }
  for (let level = 0; level < depth && frontier.length > 0; level++) {
    const next = []
    for (const current of frontier) {
      const neighbors = adjacency.get(current) ?? []
      if (nodes.size > 1 && neighbors.length > hubDegree) { hubsNotExpanded.push(current); pushReason('hub_not_expanded'); continue }
      for (const step of neighbors) {
        if (++reads > maxReads) { pushReason('read_budget_exceeded'); frontier = []; break }
        edges.set(step.edge.id + (step.edge.direction === 'reverse' ? ':rev' : ''), { ...step.edge, from: step.forward ? current : step.other, to: step.other })
        if (visited.has(step.other)) continue
        if (nodes.size >= maxNodes) { pushReason('node_limit_reached'); continue }
        visited.add(step.other)
        nodes.set(step.other, { id: step.other, label: labelOf(step.other), kind })
        const parentPath = paths.find((row) => row.to === current)?.steps ?? []
        const label = step.forward ? step.edge.label : step.edge.reverseLabel
        paths.push({ from: rootId, to: step.other, steps: [...parentPath, { from: current, to: step.other, edgeId: step.edge.id, edgeKind: step.edge.kind, label, basis: step.edge.basis, status: step.edge.status, sourceRef: step.edge.sourceRef, direction: step.forward ? 'forward' : 'reverse' }] })
        next.push(step.other)
      }
    }
    frontier = next
  }
  return {
    root: nodes.get(rootId), nodes: [...nodes.values()], edges: [...edges.values()], paths,
    truncated, reasons, hubsNotExpanded, limits: { depth, maxNodes, maxReads, hubDegree },
  }
}

export function caseNetwork(ctx, { caseId = '', depth = 2, maxNodes = 100, maxReads = 400, hubDegree = 25 } = {}) {
  const caseRow = ctx.caseOf(caseId)
  if (!caseRow) throw relationError('relation_endpoint_missing', `案件不存在或当前不可见：${caseId}`, 404)
  const network = runBoundedNetwork(ctx, {
    rootId: nodeIds.case(caseRow.id), kind: 'case', depth, maxNodes, maxReads, hubDegree,
    labelOf: (nodeId) => ctx.caseOf(nodeId.slice(2))?.title ?? nodeId,
  })
  return { ...network, caseId: caseRow.id }
}

export function contactNetwork(ctx, { clientId = '', depth = 2, maxNodes = 100, maxReads = 400, hubDegree = 25 } = {}) {
  if (!ctx.clientOf(clientId)) throw relationError('relation_endpoint_missing', `人员端点不存在：${clientId}`, 404)
  return {
    ...runBoundedNetwork(ctx, {
      rootId: nodeIds.person(clientId), kind: 'person', depth, maxNodes, maxReads, hubDegree,
      labelOf: (nodeId) => ctx.clientOf(nodeId.slice(2))?.name ?? nodeId,
    }),
    clientId,
  }
}

function reconstructPath(parent, rootId, targetId, scope) {
  const steps = []
  let cursor = targetId
  while (parent.get(cursor)) {
    const { from: previous, step } = parent.get(cursor)
    steps.unshift({
      from: previous, to: cursor, edgeId: step.edge.id, edgeKind: step.edge.kind,
      label: step.forward ? step.edge.label : step.edge.reverseLabel,
      basis: step.edge.basis, status: step.edge.status,
      sourceRef: step.edge.sourceRef, direction: step.forward ? 'forward' : 'reverse',
    })
    cursor = previous
  }
  return { found: true, from: rootId, to: targetId, depth: steps.length, path: [rootId, ...steps.map((row) => row.to)], steps, scope }
}

export function connections(ctx, { nodeId = '', from = '', to = '', maxDepth = 4, maxNodes = 200, maxReads = 800, hubDegree = 50 } = {}) {
  const start = from || nodeId, target = to
  if (!start) throw relationError('relation_endpoint_missing', '需要 nodeId 或 from/to', 400)
  const toNode = (v) => (v.includes(':') ? v : (ctx.clientOf(v) ? nodeIds.person(v) : nodeIds.case(v)))
  const rootId = toNode(start), targetId = target ? toNode(target) : ''
  const adjacency = buildAdjacency(ctx, ['case', 'contact', 'object'])
  if (!targetId) {
    const neighbors = (adjacency.get(rootId) ?? []).map((step) => ({
      other: step.other, label: step.forward ? step.edge.label : step.edge.reverseLabel,
      edge: { ...step.edge, direction: step.forward ? 'forward' : 'reverse' },
    }))
    return { nodeId: rootId, neighbors }
  }
  if (rootId === targetId) return { found: true, from: rootId, to: targetId, depth: 0, path: [rootId], steps: [] }
  const parent = new Map([[rootId, null]]), queue = [rootId], hubs = []
  let depth = 0, reads = 0, truncated = false, found = false
  while (queue.length && depth < maxDepth && !found) {
    const layerSize = queue.length
    for (let i = 0; i < layerSize && !found; i++) {
      const current = queue.shift(), neighbors = adjacency.get(current) ?? []
      if (neighbors.length > hubDegree) { hubs.push(current); truncated = true; continue }
      for (const step of neighbors) {
        if (++reads > maxReads || parent.size > maxNodes) { truncated = true; break }
        if (parent.has(step.other)) continue
        parent.set(step.other, { from: current, step })
        if (step.other === targetId) { found = true; break }
        queue.push(step.other)
      }
    }
    depth += 1
  }
  const scope = { maxDepth, nodesVisited: parent.size, reads, truncated, hubsNotExpanded: hubs }
  if (!found) return { found: false, from: rootId, to: targetId, scope, note: '限深或读取预算内未找到路径，不代表两节点之间不存在关系或冲突' }
  return reconstructPath(parent, rootId, targetId, scope)
}

// ── 主体合并候选：同名不同 clientID 不自动合并，人工确认才合组（原 ID 保留） ──
function loadNoteMergeDecisions(db, caseId, decisions) {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notes'").get()) return
  for (const note of db.prepare("SELECT id, title, content, updated_at FROM notes WHERE case_id = ? AND title LIKE '主体合并决定%' ORDER BY updated_at ASC, id ASC").all(caseId)) {
    const match = /\{"subject_merge_decision":\{[^{}]*\}\}/.exec(String(note.content ?? ''))
    if (!match) continue
    try {
      const parsed = JSON.parse(match[0]).subject_merge_decision
      if (!parsed?.nameKey || !['confirmed', 'rejected'].includes(parsed.decision)) continue
      if (!decisions.has(parsed.nameKey)) {
        decisions.set(parsed.nameKey, { id: `note:${note.id}`, case_id: caseId, name_key: parsed.nameKey, decision: parsed.decision, actor: parsed.actor ?? '', created_at: note.updated_at })
      }
    } catch { /* 非结构化笔记忽略 */ }
  }
}

export function mergeCandidatesFor(ctx, caseId) {
  const parties = typeof ctx.cases?.listParties === 'function' ? ctx.cases.listParties(caseId) : []
  const groups = new Map()
  for (const party of parties) {
    const id = String(party.clientId ?? party.client_id ?? '')
    const name = trimStr(party.name ?? party.clientName ?? party.client_name)
    const key = normalizeName(name)
    if (!id || !key) continue
    if (!groups.has(key)) groups.set(key, { nameKey: key, name, entities: new Map() })
    groups.get(key).entities.set(id, { id: nodeIds.person(id), clientId: id, name })
  }
  const decisions = new Map(ctx.db.prepare('SELECT * FROM subject_merge_decisions WHERE case_id = ?').all(caseId).map((row) => [row.name_key, row]))
  // 既有案件写入口（笔记 /notes/create）记录的人工决定也生效：读同库 notes 中带标记的合并决定。
  loadNoteMergeDecisions(ctx.db, caseId, decisions)
  const candidates = []
  for (const [key, group] of groups) {
    if (group.entities.size < 2) continue
    const decision = decisions.get(key)
    candidates.push({
      caseId, nameKey: key, name: group.name, entities: [...group.entities.values()],
      status: decision ? decision.decision : 'pending',
      decidedBy: decision?.actor ?? null, decidedAt: decision?.created_at ?? null,
      note: '同名不同 clientID 不自动合并；确认后才在视图合组，原记录与 ID 保留',
    })
  }
  return { candidates, decisions: Object.fromEntries(decisions) }
}

export function decideSubjectMerge(ctx, input = {}) {
  const caseId = trimStr(input.caseId ?? input.case_id)
  const nameKey = normalizeName(input.nameKey ?? input.name_key ?? input.name ?? '')
  const decision = input.decision === 'confirmed' ? 'confirmed' : input.decision === 'rejected' ? 'rejected' : ''
  if (!caseId || !nameKey) throw relationError('relation_invalid', '需要 caseId 与 nameKey（或 name）', 400)
  if (!decision) throw relationError('relation_invalid', 'decision 须为 confirmed 或 rejected', 400)
  if (!ctx.caseOf(caseId)) throw relationError('relation_endpoint_missing', `案件不存在或当前不可见：${caseId}`, 404)
  const candidate = mergeCandidatesFor(ctx, caseId).candidates.find((row) => row.nameKey === nameKey)
  if (!candidate) throw relationError('relation_not_found', `该案件没有同名主体合并候选：${nameKey}`, 404)
  const entityIds = candidate.entities.map((row) => row.clientId).sort()
  const existing = ctx.db.prepare('SELECT id FROM subject_merge_decisions WHERE case_id = ? AND name_key = ?').get(caseId, nameKey)
  const id = existing?.id ?? `smerge-${randomUUID()}`
  if (existing) {
    ctx.db.prepare('UPDATE subject_merge_decisions SET entity_ids_json = ?, decision = ?, actor = ?, created_at = ? WHERE id = ?')
      .run(ctx.json(entityIds), decision, String(input.actor ?? ''), ctx.now(), id)
  } else {
    ctx.db.prepare('INSERT INTO subject_merge_decisions (id, case_id, name_key, entity_ids_json, decision, actor, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, caseId, nameKey, ctx.json(entityIds), decision, String(input.actor ?? ''), ctx.now())
  }
  return {
    id, caseId, nameKey, decision, entityIds,
    merged: decision === 'confirmed', canonicalId: decision === 'confirmed' ? entityIds[0] : null,
    originalRecordsRetained: true, actor: String(input.actor ?? ''), decidedAt: ctx.now(),
  }
}

// ── 整案全景：只同案聚合，跨卷时间线 + 人员网络 + 案件链接 + 类型化边 + 证据链接 ──
const FACT_BASIS = { statement: 'party_statement', finding: 'court_finding', counsel: 'counsel_judgment', ai_candidate: 'ai_candidate' }

function buildPanoramaTimeline(ctx, caseId) {
  const sheet = ctx.db.prepare('SELECT payload_json, revision, updated_at FROM case_fact_sheets WHERE case_id = ?').get(caseId)
  const payload = sheet ? ctx.parse(sheet.payload_json, {}) : {}
  const facts = Array.isArray(payload.facts) ? payload.facts.filter((fact) => !fact.deleted) : []
  const timeline = facts.map((fact) => ({
    id: `fact:${fact.fid}`, kind: 'fact', fid: fact.fid,
    date: fact.date || null, datePrecision: fact.date ? (fact.dateCertainty || 'exact') : 'unknown',
    title: fact.item || String(fact.text ?? '').slice(0, 60), text: fact.text ?? '',
    status: fact.factStatus ?? 'material', basis: FACT_BASIS[fact.factStatus] || 'material',
    parties: Array.isArray(fact.parties) ? fact.parties : [],
    sourceRefs: (Array.isArray(fact.sources) ? fact.sources : []).map((source) => ({
      documentId: source.sourceId, revision: source.sourceRevision, locator: source.page ? `第${source.page}页` : '',
      quote: source.quote ?? '', relation: source.relation ?? 'support', factStatus: source.factStatus ?? 'material',
    })),
  }))
  // 未知日期留 unknown，不补月首/0 点；排序只按已有日期序，未知置后。
  timeline.sort((a, b) => (a.date && b.date ? (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) : a.date ? -1 : b.date ? 1 : 0))
  const timelineMeta = {
    total: timeline.length, dated: timeline.filter((r) => r.date).length,
    unknown_date: timeline.filter((r) => !r.date).length, revision: sheet?.revision ?? null,
  }
  return { timeline, timelineMeta }
}

function buildPanoramaPeople(ctx, caseRow, mergeInfo, objectEdges) {
  const parties = typeof ctx.cases?.listParties === 'function' ? ctx.cases.listParties(caseRow.id) : []
  const mergeByKey = new Map(mergeInfo.candidates.map((row) => [row.nameKey, row]))
  const confirmedGroup = (name, clientId) => {
    const candidate = mergeByKey.get(normalizeName(name))
    return candidate?.status === 'confirmed' ? `P:merged:${candidate.nameKey}` : nodeIds.person(clientId)
  }
  const caseNodeId = nodeIds.case(caseRow.id)
  const peopleNodes = new Map([[caseNodeId, { id: caseNodeId, label: caseRow.title, kind: 'case', ref: caseRow.id }]])
  const peopleEdges = []
  for (const c of mergeInfo.candidates) {
    if (c.status === 'confirmed') {
      const groupId = `P:merged:${c.nameKey}`
      peopleNodes.set(groupId, { id: groupId, label: c.name, kind: 'person_group', merged: true, members: c.entities.map((r) => r.id), nameKey: c.nameKey })
    }
  }
  for (const party of parties) {
    const clientId = String(party.clientId ?? party.client_id ?? '')
    const name = trimStr(party.name ?? party.clientName ?? party.client_name)
    const clientRow = clientId ? ctx.clientOf(clientId) : null
    const nodeId = clientId ? confirmedGroup(name, clientId) : `P:party:${party.id}`
    if (!peopleNodes.has(nodeId)) peopleNodes.set(nodeId, { id: nodeId, label: name || party.id, kind: 'person', clientId: clientId || null, clientIdRef: null })
    peopleEdges.push({
      source: caseNodeId, target: nodeId, label: party.role || party.role_label || '', type: 'case_party',
      basis: 'case_record', status: 'confirmed', sourceRef: { kind: 'case_party', partyId: party.id, caseId: caseRow.id },
      clientId: clientId || null, clientName: clientRow?.name ?? null,
    })
  }
  for (const rel of listContactRelations(ctx, {})) {
    if (!peopleNodes.has(rel.from) || !peopleNodes.has(rel.to)) continue
    peopleEdges.push({ source: rel.from, target: rel.to, label: rel.label, reverseLabel: rel.reverseLabel, type: rel.type, directed: rel.directed, basis: rel.basis, status: rel.status, sourceRef: rel.sourceRef })
  }
  for (const edge of objectEdges) {
    if (edge.source.startsWith('C:') && edge.source === caseNodeId && peopleNodes.has(edge.target)) {
      peopleEdges.push({ source: edge.source, target: edge.target, label: edge.label, reverseLabel: edge.reverseLabel, type: edge.type, basis: edge.basis, status: edge.status, sourceRef: edge.sourceRef, evidence: edge.evidence })
    }
  }
  return { nodes: [...peopleNodes.values()], edges: peopleEdges }
}

export function panorama(ctx, { caseId = '' } = {}) {
  const caseRow = ctx.caseOf(caseId)
  if (!caseRow) throw relationError('relation_endpoint_missing', `案件不存在或当前不可见：${caseId}`, 404)
  const { timeline, timelineMeta } = buildPanoramaTimeline(ctx, caseRow.id)
  const mergeInfo = mergeCandidatesFor(ctx, caseRow.id)
  const objectEdges = listObjectEdges(ctx, {})
  const people = buildPanoramaPeople(ctx, caseRow, mergeInfo, objectEdges)
  const evidenceLinks = timeline.flatMap((row) => row.sourceRefs.map((source) => ({
    factFid: row.fid, documentId: source.documentId, revision: source.revision, locator: source.locator,
    quote: source.quote, relation: source.relation, factStatus: source.factStatus, basis: row.basis,
  })))
  return {
    caseId: caseRow.id,
    case: { id: caseRow.id, title: caseRow.title, caseNo: caseRow.case_no ?? '', stage: caseRow.stage ?? '', status: caseRow.case_status ?? '' },
    timeline, timelineMeta, people,
    mergeCandidates: mergeInfo.candidates,
    caseLinks: listCaseLinks(ctx, { caseId: caseRow.id }),
    typedEdges: objectEdges,
    evidenceLinks,
    scope: { caseId: caseRow.id, derivedFrom: ['cases', 'case_parties', 'case_fact_sheets', 'case_links', 'contact_relations', 'typed_object_relations'] },
    generatedAt: ctx.now(),
  }
}
