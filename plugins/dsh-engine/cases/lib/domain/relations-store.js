/**
 * 案件关系存储与 CRUD（案案链接 / 人员关系 / 类型化对象边）（从 relations.js 拆出；AGPL-3.0 / MIT 混合转写）。
 */
import { randomUUID } from 'node:crypto'
import { apiError, parseJsonSafe, trimStr } from '../shared.js'

export const relationError = (code, message, status = 400) => apiError(code, message, status)

export const nodeIds = {
  case: (id) => `C:${id}`,
  person: (id) => `P:${id}`,
  document: (id) => `D:${id}`,
  evidence: (id) => `E:${id}`,
}

/** 案案无向规范对（CaseLink 无向唯一）：返回按字典序排序的 [a, b]；自环具名拒绝。 */
export function normalizePair(a, b) {
  if (typeof a !== 'string' || a.trim() === '' || typeof b !== 'string' || b.trim() === '') {
    throw relationError('relation_endpoint_missing', '关系两端必须是非空 ID', 400)
  }
  const left = a.trim(), right = b.trim()
  if (left === right) throw relationError('relation_self_loop', '关系两端不能是同一对象（自环）', 400)
  return left < right ? [left, right] : [right, left]
}

/** 人在人关系类型：方向/对称语义 + 反向标签（ContactRelationType 语义转写）。 */
export const CONTACT_RELATION_TYPES = Object.freeze({
  法定代表人: { directed: true, reverseLabel: '任职单位' },
  实际控制人: { directed: true, reverseLabel: '受控企业' },
  股东: { directed: true, reverseLabel: '投资对象' },
  合作伙伴: { directed: false, reverseLabel: '合作伙伴' },
  亲属: { directed: false, reverseLabel: '亲属' },
  联系人: { directed: false, reverseLabel: '联系人' },
})

/** 对象/证据链类型：对称与非对称反向标签；其余可编辑标签按有向处理。 */
export const TYPED_RELATION_TYPES = Object.freeze({
  相互印证: { symmetric: true, reverseLabel: '相互印证' },
  矛盾: { symmetric: true, reverseLabel: '矛盾' },
  关联: { symmetric: true, reverseLabel: '关联' },
  联系人: { symmetric: true, reverseLabel: '联系人' },
  资金链路: { symmetric: false, reverseLabel: '被资金流向' },
  引用: { symmetric: false, reverseLabel: '被引用' },
  法定代表人: { symmetric: false, reverseLabel: '任职单位' },
})

const TYPED_ENDPOINT_KINDS = ['case', 'client', 'contact', 'document', 'evidence']
const BASIS_VALUES = ['manual', 'source_quote', 'model_suggestion']

export const normalizeName = (value) => String(value ?? '').replace(/\s+/g, '').trim().toLocaleLowerCase()

export function normalizeNodeToken(kind, id) {
  const raw = trimStr(id)
  if (raw === '') throw relationError('relation_endpoint_missing', '端点 ID 不能为空', 400)
  if (raw.startsWith('C:') || raw.startsWith('P:') || raw.startsWith('D:') || raw.startsWith('E:')) return raw
  if (kind === 'case') return nodeIds.case(raw)
  if (kind === 'client' || kind === 'contact') return nodeIds.person(raw)
  if (kind === 'document') return nodeIds.document(raw)
  if (kind === 'evidence') return nodeIds.evidence(raw)
  return raw
}

function ensureLinkAndContactTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_links (
      id TEXT PRIMARY KEY, pair_key TEXT NOT NULL, case_a TEXT NOT NULL, case_b TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '', basis TEXT NOT NULL DEFAULT 'manual', status TEXT NOT NULL DEFAULT 'confirmed',
      source_ref_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_case_links_pair ON case_links(pair_key) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS case_link_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, link_id TEXT NOT NULL, action TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '', detail_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contact_relations (
      id TEXT PRIMARY KEY, source_id TEXT NOT NULL, target_id TEXT NOT NULL, rel_type TEXT NOT NULL,
      directed INTEGER NOT NULL DEFAULT 0, pair_key TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
      basis TEXT NOT NULL DEFAULT 'manual', status TEXT NOT NULL DEFAULT 'confirmed',
      source_ref_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_relations_pair ON contact_relations(pair_key, rel_type) WHERE deleted_at IS NULL;
  `)
}

function ensureTypedAndMergeTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS typed_object_relations (
      id TEXT PRIMARY KEY, pair_key TEXT NOT NULL, source_kind TEXT NOT NULL, source_id TEXT NOT NULL,
      target_kind TEXT NOT NULL, target_id TEXT NOT NULL, edge_type TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '', symmetric INTEGER NOT NULL DEFAULT 0,
      basis TEXT NOT NULL DEFAULT 'manual', status TEXT NOT NULL DEFAULT 'confirmed',
      evidence_json TEXT NOT NULL DEFAULT '[]', source_revision INTEGER,
      locator TEXT NOT NULL DEFAULT '', source_ref_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_typed_relations_pair ON typed_object_relations(pair_key) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS subject_merge_decisions (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name_key TEXT NOT NULL, entity_ids_json TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('confirmed','rejected')), actor TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL, UNIQUE(case_id, name_key)
    );
  `)
}

export function createRelationsContext({
  db, cases, clients, access, evidenceStore, resolveDocument, now = () => Date.now(),
} = {}) {
  if (!db) throw relationError('relation_store_missing', 'relations 服务需要 cases 同库 db', 500)
  ensureLinkAndContactTables(db)
  ensureTypedAndMergeTables(db)
  return {
    db, cases, clients, access, evidenceStore, resolveDocument, now,
    json: (value) => JSON.stringify(value ?? {}),
    parse: (text, fallback) => parseJsonSafe(text, fallback) ?? fallback,
    caseOf: (id) => {
      const key = trimStr(id)
      return key && typeof cases?.get === 'function' ? cases.get(key) : undefined
    },
    clientOf: (id) => {
      const key = trimStr(id)
      return key && typeof clients?.get === 'function' ? clients.get(key) : undefined
    },
    visibleCases: () => {
      if (typeof cases?.list !== 'function') return null
      try { return new Set(cases.list({ limit: 100000 }).map((row) => row.id)) } catch { return null }
    },
  }
}

// ── 案件间链接：案案无向唯一（反向重复具名冲突）、自环拒绝、删除软删+历史追加 ──
function linkView(ctx, row) {
  return {
    id: row.id, source: nodeIds.case(row.case_a), target: nodeIds.case(row.case_b),
    caseA: row.case_a, caseB: row.case_b, pair: [row.case_a, row.case_b],
    label: row.label, basis: row.basis, status: row.status,
    sourceRef: ctx.parse(row.source_ref_json, {}), createdAt: row.created_at, updatedAt: row.updated_at,
    revision: row.revision,
  }
}

function recordLinkHistory(ctx, linkId, action, actor, detail) {
  ctx.db.prepare('INSERT INTO case_link_history (link_id, action, actor, detail_json, created_at) VALUES (?,?,?,?,?)')
    .run(linkId, action, String(actor ?? ''), ctx.json(detail), ctx.now())
}

export function createCaseLink(ctx, input = {}) {
  const [a, b] = normalizePair(String(input.caseA ?? input.case_a ?? ''), String(input.caseB ?? input.case_b ?? ''))
  if (!ctx.caseOf(a) || !ctx.caseOf(b)) throw relationError('relation_endpoint_missing', `案件端点不存在或当前不可见：${!ctx.caseOf(a) ? a : b}`, 404)
  const pairKey = JSON.stringify([a, b])
  if (ctx.db.prepare('SELECT * FROM case_links WHERE pair_key = ? AND deleted_at IS NULL').get(pairKey)) {
    throw relationError('relation_conflict', '案件链接已存在（案案无向唯一，反向重复同一条）', 409)
  }
  const basis = BASIS_VALUES.includes(input.basis) ? input.basis : 'manual'
  const status = basis === 'model_suggestion' || input.status === 'pending' ? 'pending' : 'confirmed'
  const id = `clink-${randomUUID()}`, timestamp = ctx.now()
  ctx.db.prepare(`INSERT INTO case_links (id, pair_key, case_a, case_b, label, basis, status, source_ref_json, created_at, updated_at, revision)
    VALUES (?,?,?,?,?,?,?,?,?,?,1)`).run(
    id, pairKey, a, b, String(input.label ?? '').slice(0, 120), basis, status,
    ctx.json(input.sourceRef ?? input.source_ref ?? {}), timestamp, timestamp,
  )
  recordLinkHistory(ctx, id, 'create', input.actor, { caseA: a, caseB: b, basis, status })
  return linkView(ctx, ctx.db.prepare('SELECT * FROM case_links WHERE id = ?').get(id))
}

export function removeCaseLink(ctx, id, { actor = '' } = {}) {
  const row = ctx.db.prepare('SELECT * FROM case_links WHERE id = ? AND deleted_at IS NULL').get(String(id ?? ''))
  if (!row) throw relationError('relation_not_found', '案件链接不存在', 404)
  const timestamp = ctx.now()
  ctx.db.prepare('UPDATE case_links SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?').run(timestamp, timestamp, row.id)
  recordLinkHistory(ctx, row.id, 'delete', actor, { caseA: row.case_a, caseB: row.case_b })
  return { ok: true, id: row.id, deleted: true }
}

export function listCaseLinks(ctx, { caseId = '' } = {}) {
  const visible = ctx.visibleCases()
  const rows = ctx.db.prepare('SELECT * FROM case_links WHERE deleted_at IS NULL ORDER BY created_at, id').all()
  const links = []
  for (const row of rows) {
    if (caseId && row.case_a !== caseId && row.case_b !== caseId) continue
    if (visible && (!visible.has(row.case_a) || !visible.has(row.case_b))) continue
    if (!visible && (!ctx.caseOf(row.case_a) || !ctx.caseOf(row.case_b))) continue
    links.push(linkView(ctx, row))
  }
  return links
}

// ── 人在人关系：对称/非对称方向语义、同名不同 clientID 不误连、重复具名冲突 ──
function contactRelationView(ctx, row, fromNodeId = null) {
  const rule = CONTACT_RELATION_TYPES[row.rel_type] ?? { directed: true, reverseLabel: `${row.rel_type}（反向）` }
  const directed = Boolean(row.directed)
  const from = nodeIds.person(row.source_id), to = nodeIds.person(row.target_id)
  const reverseLabel = row.label && row.label !== row.rel_type ? `${row.label}（反向）` : rule.reverseLabel
  const base = {
    id: row.id, from, to, sourceId: row.source_id, targetId: row.target_id,
    type: row.rel_type, directed, label: row.label || row.rel_type, reverseLabel,
    basis: row.basis, status: row.status, sourceRef: ctx.parse(row.source_ref_json, {}),
    createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
  }
  if (!fromNodeId) return base
  const queryNode = fromNodeId.startsWith('P:') ? fromNodeId : nodeIds.person(fromNodeId)
  if (queryNode === from) return { ...base, queryNode, other: to, fromCurrent: true, direction: directed ? 'outgoing' : 'symmetric', displayLabel: base.label }
  if (queryNode === to) return { ...base, queryNode, other: from, fromCurrent: false, direction: directed ? 'incoming' : 'symmetric', displayLabel: directed ? reverseLabel : base.label }
  return null
}

export function createContactRelation(ctx, input = {}) {
  const sourceId = trimStr(input.sourceId ?? input.source_id)
  const targetId = trimStr(input.targetId ?? input.target_id)
  const type = trimStr(input.type ?? input.rel_type)
  const rule = CONTACT_RELATION_TYPES[type]
  if (!rule) throw relationError('relation_type_invalid', `未知人员关系类型：${type}（闭集：${Object.keys(CONTACT_RELATION_TYPES).join('/')}）`, 400)
  if (sourceId === '' || targetId === '') throw relationError('relation_endpoint_missing', '人员关系两端 clientID 必填', 400)
  if (sourceId === targetId) throw relationError('relation_self_loop', '人员关系不允许自环（同一 clientID）', 400)
  if (!ctx.clientOf(sourceId)) throw relationError('relation_endpoint_missing', `人员端点不存在：${sourceId}`, 404)
  if (!ctx.clientOf(targetId)) throw relationError('relation_endpoint_missing', `人员端点不存在：${targetId}`, 404)
  const pairKey = rule.directed ? `${sourceId}\u0000${targetId}` : [sourceId, targetId].sort().join('\u0000')
  if (ctx.db.prepare('SELECT id FROM contact_relations WHERE pair_key = ? AND rel_type = ? AND deleted_at IS NULL').get(pairKey, type)) {
    throw relationError('relation_conflict', `人员关系已存在（${rule.directed ? '同向重复' : '对称关系反向重复'}）：${type}`, 409)
  }
  const id = `crel-${randomUUID()}`, timestamp = ctx.now()
  const basis = BASIS_VALUES.includes(input.basis) ? input.basis : 'manual'
  const status = basis === 'model_suggestion' || input.status === 'pending' ? 'pending' : 'confirmed'
  ctx.db.prepare(`INSERT INTO contact_relations (id, source_id, target_id, rel_type, directed, pair_key, label, basis, status, source_ref_json, created_at, updated_at, revision)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`).run(
    id, sourceId, targetId, type, rule.directed ? 1 : 0, pairKey, String(input.label ?? type).slice(0, 120),
    basis, status, ctx.json(input.sourceRef ?? input.source_ref ?? {}), timestamp, timestamp,
  )
  return contactRelationView(ctx, ctx.db.prepare('SELECT * FROM contact_relations WHERE id = ?').get(id))
}

export function listContactRelations(ctx, { nodeId = '' } = {}) {
  const query = nodeId ? (String(nodeId).startsWith('P:') ? String(nodeId) : nodeIds.person(nodeId)) : null
  const out = []
  for (const row of ctx.db.prepare('SELECT * FROM contact_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
    if (!ctx.clientOf(row.source_id) || !ctx.clientOf(row.target_id)) continue
    const view = contactRelationView(ctx, row, query)
    if (query && !view) continue
    out.push(view)
  }
  return out
}

export function removeContactRelation(ctx, id) {
  const row = ctx.db.prepare('SELECT id FROM contact_relations WHERE id = ? AND deleted_at IS NULL').get(String(id ?? ''))
  if (!row) throw relationError('relation_not_found', '人员关系不存在', 404)
  const timestamp = ctx.now()
  ctx.db.prepare('UPDATE contact_relations SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?').run(timestamp, timestamp, row.id)
  return { ok: true, id: row.id, deleted: true }
}

// ── 对象类型化关系边（A0363）：批导逐边 created/duplicate/missing/denied/invalid、幂等重跑 ──
function objectRelationView(ctx, row, fromNodeId = null) {
  const rule = TYPED_RELATION_TYPES[row.edge_type] ?? { symmetric: false, reverseLabel: `${row.edge_type}（反向）` }
  const symmetric = row.symmetric === 1
  const from = normalizeNodeToken(row.source_kind === 'contact' ? 'client' : row.source_kind, row.source_id)
  const to = normalizeNodeToken(row.target_kind === 'contact' ? 'client' : row.target_kind, row.target_id)
  const label = row.label || row.edge_type
  const reverseLabel = symmetric ? label : rule.reverseLabel
  const base = {
    id: row.id, source: from, target: to, sourceKind: row.source_kind, targetKind: row.target_kind,
    sourceId: row.source_id, targetId: row.target_id, type: row.edge_type, label, reverseLabel,
    symmetric, direction: symmetric ? 'symmetric' : 'forward', basis: row.basis, status: row.status,
    evidence: ctx.parse(row.evidence_json, []), sourceRevision: row.source_revision ?? null,
    locator: row.locator ?? '', sourceRef: ctx.parse(row.source_ref_json, {}),
    createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
  }
  if (!fromNodeId) return base
  if (from === fromNodeId) return { ...base, queryNode: fromNodeId, other: to, direction: symmetric ? 'symmetric' : 'outgoing', displayLabel: label }
  if (to === fromNodeId) return { ...base, queryNode: fromNodeId, other: from, direction: symmetric ? 'symmetric' : 'incoming', displayLabel: symmetric ? label : reverseLabel }
  return null
}

async function resolveEndpoint(ctx, kind, id, { caseId } = {}) {
  const raw = trimStr(id)
  if (raw === '') return { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
  if (kind === 'case') return ctx.caseOf(raw) ? { ok: true } : { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
  if (kind === 'client' || kind === 'contact') return ctx.clientOf(raw) ? { ok: true } : { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
  if (kind === 'evidence') {
    let row
    try { row = typeof ctx.evidenceStore?.get === 'function' ? ctx.evidenceStore.get(raw) : undefined } catch { row = undefined }
    if (!row) return { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
    if (caseId && row.caseId && row.caseId !== caseId) return { ok: false, status: 'denied', code: 'relation_endpoint_forbidden' }
    return { ok: true }
  }
  if (kind === 'document') {
    if (typeof ctx.resolveDocument !== 'function') return { ok: true }
    try {
      const doc = await ctx.resolveDocument(raw)
      if (!doc) return { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
      if (caseId && doc.case_id && doc.case_id !== caseId) return { ok: false, status: 'denied', code: 'relation_endpoint_forbidden' }
      return { ok: true }
    } catch (error) {
      return { ok: false, status: 'denied', code: error.code || 'relation_endpoint_forbidden' }
    }
  }
  return { ok: false, status: 'invalid', code: 'relation_endpoint_kind_invalid' }
}

async function insertSingleTypedEdge(ctx, index, item, caseId) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw relationError('relation_invalid', '关系项须为对象', 400)
  const rawSource = item.source && typeof item.source === 'object' ? item.source : { kind: item.sourceKind ?? item.source_kind, id: item.sourceId ?? item.source_id }
  const rawTarget = item.target && typeof item.target === 'object' ? item.target : { kind: item.targetKind ?? item.target_kind, id: item.targetId ?? item.target_id }
  const sourceKind = trimStr(rawSource.kind), sourceId = trimStr(rawSource.id)
  const targetKind = trimStr(rawTarget.kind), targetId = trimStr(rawTarget.id)
  if (!TYPED_ENDPOINT_KINDS.includes(sourceKind) || !TYPED_ENDPOINT_KINDS.includes(targetKind)) {
    return { index, status: 'invalid', code: 'relation_endpoint_kind_invalid', message: '端点 kind 须为 case/client/document/evidence' }
  }
  if (!sourceId || !targetId) return { index, status: 'invalid', code: 'relation_endpoint_missing', message: '端点 ID 不能为空' }
  const edgeType = trimStr(item.type ?? item.edge_type ?? item.label)
  if (!edgeType || edgeType.length > 60) throw relationError('relation_invalid', '关系类型须为 1..60 字符', 400)
  const rule = TYPED_RELATION_TYPES[edgeType] ?? { symmetric: false, reverseLabel: `${edgeType}（反向）` }
  const sourceToken = normalizeNodeToken(sourceKind, sourceId), targetToken = normalizeNodeToken(targetKind, targetId)
  if (sourceToken === targetToken) return { index, status: 'invalid', code: 'relation_self_loop', message: '关系不允许自环（两端为同一对象）' }
  const sourceCheck = await resolveEndpoint(ctx, sourceKind, sourceId, { caseId })
  if (!sourceCheck.ok) return { index, status: sourceCheck.status, code: sourceCheck.code, message: sourceCheck.status === 'denied' ? '端点无权访问' : '源端点不存在' }
  const targetCheck = await resolveEndpoint(ctx, targetKind, targetId, { caseId })
  if (!targetCheck.ok) return { index, status: targetCheck.status, code: targetCheck.code, message: targetCheck.status === 'denied' ? '端点无权访问' : '目标端点不存在' }
  const pairKey = JSON.stringify(rule.symmetric ? [...[sourceToken, targetToken].sort(), edgeType] : [sourceToken, targetToken, edgeType])
  const existing = ctx.db.prepare('SELECT id FROM typed_object_relations WHERE pair_key = ? AND deleted_at IS NULL').get(pairKey)
  if (existing) return { index, status: 'duplicate', id: existing.id, message: '关系已存在（幂等重跑）' }
  const basis = BASIS_VALUES.includes(item.basis) ? item.basis : 'manual'
  const status = basis === 'model_suggestion' || item.status === 'pending' ? 'pending' : 'confirmed'
  const evidence = Array.isArray(item.evidence) ? item.evidence.slice(0, 20).map((row) => ({
    documentId: String(row?.documentId ?? row?.document_id ?? ''), locator: String(row?.locator ?? ''), quote: String(row?.quote ?? '').slice(0, 2000),
  })) : []
  const id = `trel-${randomUUID()}`, timestamp = ctx.now()
  const sourceRev = item.sourceRevision ?? item.source_revision
  ctx.db.prepare(`INSERT INTO typed_object_relations (id, pair_key, source_kind, source_id, target_kind, target_id, edge_type, label, symmetric, basis, status, evidence_json, source_revision, locator, source_ref_json, created_at, updated_at, revision)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`).run(
    id, pairKey, sourceKind, sourceId, targetKind, targetId, edgeType,
    String(item.label ?? edgeType).slice(0, 120), rule.symmetric ? 1 : 0, basis, status,
    ctx.json(evidence), Number.isSafeInteger(sourceRev) ? sourceRev : null,
    String(item.locator ?? '').slice(0, 240), ctx.json(item.sourceRef ?? item.source_ref ?? {}), timestamp, timestamp,
  )
  return { index, status: 'created', id }
}

export async function typedEdges(ctx, { edges = [], caseId = '', actor = '' } = {}) {
  if (!Array.isArray(edges)) throw relationError('relation_invalid', 'edges 必须是数组', 400)
  if (edges.length > 200) throw relationError('relation_batch_too_large', '单批关系最多 200 条', 400)
  const results = []
  for (const [index, item] of edges.entries()) {
    try { results.push(await insertSingleTypedEdge(ctx, index, item, caseId)) }
    catch (error) { results.push({ index, status: 'invalid', code: error.code || 'relation_invalid', message: error.message }) }
  }
  return {
    results,
    created: results.filter((row) => row.status === 'created').length,
    duplicate: results.filter((row) => row.status === 'duplicate').length,
    actor,
  }
}

export function listObjectEdges(ctx, { nodeId = '', currentRevisions = {} } = {}) {
  const query = nodeId || null
  const revisions = currentRevisions && typeof currentRevisions === 'object' ? currentRevisions : {}
  const out = []
  for (const row of ctx.db.prepare('SELECT * FROM typed_object_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
    const view = objectRelationView(ctx, row, query)
    if (!view) continue
    let stale = false
    for (const docId of (view.evidence || []).map((e) => e.documentId).filter(Boolean)) {
      if (revisions[docId] !== undefined && (view.sourceRevision === null || Number(revisions[docId]) !== Number(view.sourceRevision))) stale = true
    }
    view.stale = stale
    if (stale) view.staleNote = '源版本已变更：旧引用保留，须按已读锚点重核；推断边不因升版自动变为已确认'
    out.push(view)
  }
  return out
}
