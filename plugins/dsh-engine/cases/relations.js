/**
 * P09-W06（A0364 主项 / A0363 / A0290）：案件关系边、案件网络与整案全景。
 *
 * 来源与许可：court-directory-org NetworkToolSupport / CaseLink / ContactRelationType
 * （AGPL-3.0；caseNetwork/contactNetwork/normalisePair/方向语义转写）；OpenContracts
 * DocumentRelationshipService 自然边与 annotations Relationship（MIT；证据/标注 ID
 * 引用与双端可见规则）；billing-ref panorama（聚合形态参照）。来源登记见
 * plugins/dsh-engine/PROVENANCE.md P09-W06 节。
 *
 * 存储：同 cases 主库（registry.cases.db）四张关系表 + 合并决定表；不另起知识图谱库、
 * 不复制正文、不自动合并同名主体。所有节点一律用现记录稳定 ID（C:/P:/D:/E: 前缀）。
 * 只读路由三条（GET /relations/network|case-links|all）；写操作由本模块导出服务方法
 * 供既有案件写入口/工具调用，本包不新增写路由。
 */
import { randomUUID } from 'node:crypto'

export const relationError = (code, message, status = 400) =>
  Object.assign(new Error(message), { code, status })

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

const normalizeName = (value) => String(value ?? '').replace(/\s+/g, '').trim().toLocaleLowerCase()
const normalizeNodeToken = (kind, id) => {
  const raw = String(id ?? '').trim()
  if (raw === '') throw relationError('relation_endpoint_missing', '端点 ID 不能为空', 400)
  if (raw.startsWith('C:') || raw.startsWith('P:') || raw.startsWith('D:') || raw.startsWith('E:')) return raw
  if (kind === 'case') return nodeIds.case(raw)
  if (kind === 'client' || kind === 'contact') return nodeIds.person(raw)
  if (kind === 'document') return nodeIds.document(raw)
  if (kind === 'evidence') return nodeIds.evidence(raw)
  return raw
}

export function createRelationsService({
  db, cases, clients, access, evidenceStore, resolveDocument,
  now = () => Date.now(),
} = {}) {
  if (!db) throw relationError('relation_store_missing', 'relations 服务需要 cases 同库 db', 500)
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_links (
      id TEXT PRIMARY KEY,
      pair_key TEXT NOT NULL,
      case_a TEXT NOT NULL,
      case_b TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      basis TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'confirmed',
      source_ref_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_case_links_pair ON case_links(pair_key) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS case_link_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      link_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      detail_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contact_relations (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      rel_type TEXT NOT NULL,
      directed INTEGER NOT NULL DEFAULT 0,
      pair_key TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      basis TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'confirmed',
      source_ref_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_relations_pair ON contact_relations(pair_key, rel_type) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS typed_object_relations (
      id TEXT PRIMARY KEY,
      pair_key TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      source_id TEXT NOT NULL,
      target_kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      edge_type TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      symmetric INTEGER NOT NULL DEFAULT 0,
      basis TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'confirmed',
      evidence_json TEXT NOT NULL DEFAULT '[]',
      source_revision INTEGER,
      locator TEXT NOT NULL DEFAULT '',
      source_ref_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_typed_relations_pair ON typed_object_relations(pair_key) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS subject_merge_decisions (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      name_key TEXT NOT NULL,
      entity_ids_json TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('confirmed','rejected')),
      actor TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      UNIQUE(case_id, name_key)
    );
  `)

  const json = (value) => JSON.stringify(value ?? {})
  const parse = (text, fallback) => { try { return JSON.parse(text ?? '') ?? fallback } catch { return fallback } }
  const caseOf = (id) => {
    const key = String(id ?? '').trim()
    if (key === '') return undefined
    return typeof cases?.get === 'function' ? cases.get(key) : undefined
  }
  const clientOf = (id) => {
    const key = String(id ?? '').trim()
    if (key === '') return undefined
    return typeof clients?.get === 'function' ? clients.get(key) : undefined
  }
  const visibleCases = () => {
    if (typeof cases?.list === 'function') {
      try { return new Set(cases.list({ limit: 100000 }).map((row) => row.id)) } catch { return null }
    }
    return null
  }

  // ── 案件间链接：案案无向唯一（反向重复具名冲突）、自环拒绝、删除软删+历史追加 ──
  function linkView(row) {
    return {
      id: row.id, source: nodeIds.case(row.case_a), target: nodeIds.case(row.case_b),
      caseA: row.case_a, caseB: row.case_b, pair: [row.case_a, row.case_b],
      label: row.label, basis: row.basis, status: row.status,
      sourceRef: parse(row.source_ref_json, {}), createdAt: row.created_at, updatedAt: row.updated_at,
      revision: row.revision,
    }
  }
  const recordLinkHistory = (linkId, action, actor, detail) => {
    db.prepare('INSERT INTO case_link_history (link_id, action, actor, detail_json, created_at) VALUES (?,?,?,?,?)')
      .run(linkId, action, String(actor ?? ''), json(detail), now())
  }
  function createCaseLink(input = {}) {
    const [a, b] = normalizePair(String(input.caseA ?? input.case_a ?? ''), String(input.caseB ?? input.case_b ?? ''))
    if (!caseOf(a) || !caseOf(b)) throw relationError('relation_endpoint_missing', `案件端点不存在或当前不可见：${!caseOf(a) ? a : b}`, 404)
    const pairKey = JSON.stringify([a, b])
    const existing = db.prepare('SELECT * FROM case_links WHERE pair_key = ? AND deleted_at IS NULL').get(pairKey)
    if (existing) throw relationError('relation_conflict', '案件链接已存在（案案无向唯一，反向重复同一条）', 409)
    const basis = BASIS_VALUES.includes(input.basis) ? input.basis : 'manual'
    const status = basis === 'model_suggestion' ? 'pending' : input.status === 'pending' ? 'pending' : 'confirmed'
    const id = `clink-${randomUUID()}`, timestamp = now()
    db.prepare(`INSERT INTO case_links (id, pair_key, case_a, case_b, label, basis, status, source_ref_json, created_at, updated_at, revision)
      VALUES (?,?,?,?,?,?,?,?,?,?,1)`).run(id, pairKey, a, b, String(input.label ?? '').slice(0, 120), basis, status, json(input.sourceRef ?? input.source_ref ?? {}), timestamp, timestamp)
    recordLinkHistory(id, 'create', input.actor, { caseA: a, caseB: b, basis, status })
    return linkView(db.prepare('SELECT * FROM case_links WHERE id = ?').get(id))
  }
  function removeCaseLink(id, { actor = '' } = {}) {
    const row = db.prepare('SELECT * FROM case_links WHERE id = ? AND deleted_at IS NULL').get(String(id ?? ''))
    if (!row) throw relationError('relation_not_found', '案件链接不存在', 404)
    const timestamp = now()
    db.prepare('UPDATE case_links SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?').run(timestamp, timestamp, row.id)
    recordLinkHistory(row.id, 'delete', actor, { caseA: row.case_a, caseB: row.case_b })
    return { ok: true, id: row.id, deleted: true }
  }
  function listCaseLinks({ caseId = '' } = {}) {
    const visible = visibleCases()
    const rows = db.prepare('SELECT * FROM case_links WHERE deleted_at IS NULL ORDER BY created_at, id').all()
    const links = []
    for (const row of rows) {
      if (caseId && row.case_a !== caseId && row.case_b !== caseId) continue
      if (visible && (!visible.has(row.case_a) || !visible.has(row.case_b))) continue
      if (!visible && (!caseOf(row.case_a) || !caseOf(row.case_b))) continue
      links.push(linkView(row))
    }
    return links
  }

  // ── 人在人关系：对称/非对称方向语义、同名不同 clientID 不误连、重复具名冲突 ──
  function contactRelationView(row, fromNodeId = null) {
    const rule = CONTACT_RELATION_TYPES[row.rel_type] ?? { directed: true, reverseLabel: `${row.rel_type}（反向）` }
    const directed = Boolean(row.directed)
    const from = nodeIds.person(row.source_id), to = nodeIds.person(row.target_id)
    const reverseLabel = row.label && row.label !== row.rel_type ? `${row.label}（反向）` : rule.reverseLabel
    const base = {
      id: row.id, from, to, sourceId: row.source_id, targetId: row.target_id,
      type: row.rel_type, directed, label: row.label || row.rel_type, reverseLabel,
      basis: row.basis, status: row.status, sourceRef: parse(row.source_ref_json, {}),
      createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
    }
    if (!fromNodeId) return base
    const queryNode = fromNodeId.startsWith('P:') ? fromNodeId : nodeIds.person(fromNodeId)
    if (queryNode === from) return { ...base, queryNode, other: to, fromCurrent: true, direction: directed ? 'outgoing' : 'symmetric', displayLabel: base.label }
    if (queryNode === to) return { ...base, queryNode, other: from, fromCurrent: false, direction: directed ? 'incoming' : 'symmetric', displayLabel: directed ? reverseLabel : base.label }
    return null
  }
  function createContactRelation(input = {}) {
    const sourceId = String(input.sourceId ?? input.source_id ?? '').trim()
    const targetId = String(input.targetId ?? input.target_id ?? '').trim()
    const type = String(input.type ?? input.rel_type ?? '').trim()
    const rule = CONTACT_RELATION_TYPES[type]
    if (!rule) throw relationError('relation_type_invalid', `未知人员关系类型：${type}（闭集：${Object.keys(CONTACT_RELATION_TYPES).join('/')}）`, 400)
    if (sourceId === '' || targetId === '') throw relationError('relation_endpoint_missing', '人员关系两端 clientID 必填', 400)
    if (sourceId === targetId) throw relationError('relation_self_loop', '人员关系不允许自环（同一 clientID）', 400)
    if (!clientOf(sourceId)) throw relationError('relation_endpoint_missing', `人员端点不存在：${sourceId}`, 404)
    if (!clientOf(targetId)) throw relationError('relation_endpoint_missing', `人员端点不存在：${targetId}`, 404)
    const pairKey = rule.directed ? `${sourceId}\u0000${targetId}` : [sourceId, targetId].sort().join('\u0000')
    const duplicate = db.prepare('SELECT id FROM contact_relations WHERE pair_key = ? AND rel_type = ? AND deleted_at IS NULL').get(pairKey, type)
    if (duplicate) throw relationError('relation_conflict', `人员关系已存在（${rule.directed ? '同向重复' : '对称关系反向重复'}）：${type}`, 409)
    const id = `crel-${randomUUID()}`, timestamp = now()
    const basis = BASIS_VALUES.includes(input.basis) ? input.basis : 'manual'
    const status = basis === 'model_suggestion' ? 'pending' : input.status === 'pending' ? 'pending' : 'confirmed'
    db.prepare(`INSERT INTO contact_relations (id, source_id, target_id, rel_type, directed, pair_key, label, basis, status, source_ref_json, created_at, updated_at, revision)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`).run(id, sourceId, targetId, type, rule.directed ? 1 : 0, pairKey, String(input.label ?? type).slice(0, 120), basis, status, json(input.sourceRef ?? input.source_ref ?? {}), timestamp, timestamp)
    return contactRelationView(db.prepare('SELECT * FROM contact_relations WHERE id = ?').get(id))
  }
  function listContactRelations({ nodeId = '' } = {}) {
    const query = nodeId ? (String(nodeId).startsWith('P:') ? String(nodeId) : nodeIds.person(nodeId)) : null
    const rows = db.prepare('SELECT * FROM contact_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()
    const out = []
    for (const row of rows) {
      if (!clientOf(row.source_id) || !clientOf(row.target_id)) continue
      const view = contactRelationView(row, query)
      if (query && !view) continue
      out.push(view)
    }
    return out
  }
  function removeContactRelation(id) {
    const row = db.prepare('SELECT id FROM contact_relations WHERE id = ? AND deleted_at IS NULL').get(String(id ?? ''))
    if (!row) throw relationError('relation_not_found', '人员关系不存在', 404)
    const timestamp = now()
    db.prepare('UPDATE contact_relations SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?').run(timestamp, timestamp, row.id)
    return { ok: true, id: row.id, deleted: true }
  }

  // ── 对象类型化关系边（A0363）：批导逐边 created/duplicate/missing/denied/invalid、幂等重跑 ──
  function objectRelationView(row, fromNodeId = null) {
    const rule = TYPED_RELATION_TYPES[row.edge_type] ?? { symmetric: false, reverseLabel: `${row.edge_type}（反向）` }
    const symmetric = row.symmetric === 1
    const fromKind = row.source_kind === 'contact' ? 'client' : row.source_kind
    const toKind = row.target_kind === 'contact' ? 'client' : row.target_kind
    const from = normalizeNodeToken(fromKind, row.source_id), to = normalizeNodeToken(toKind, row.target_id)
    const label = row.label || row.edge_type
    const reverseLabel = symmetric ? label : rule.reverseLabel
    const base = {
      id: row.id, source: from, target: to, sourceKind: row.source_kind, targetKind: row.target_kind,
      sourceId: row.source_id, targetId: row.target_id, type: row.edge_type, label, reverseLabel,
      symmetric, direction: symmetric ? 'symmetric' : 'forward', basis: row.basis, status: row.status,
      evidence: parse(row.evidence_json, []), sourceRevision: row.source_revision ?? null,
      locator: row.locator ?? '', sourceRef: parse(row.source_ref_json, {}),
      createdAt: row.created_at, updatedAt: row.updated_at, revision: row.revision,
    }
    if (!fromNodeId) return base
    if (from === fromNodeId) return { ...base, queryNode: fromNodeId, other: to, direction: symmetric ? 'symmetric' : 'outgoing', displayLabel: label }
    if (to === fromNodeId) return { ...base, queryNode: fromNodeId, other: from, direction: symmetric ? 'symmetric' : 'incoming', displayLabel: symmetric ? label : reverseLabel }
    return null
  }
  async function resolveEndpoint(kind, id, { caseId } = {}) {
    const raw = String(id ?? '').trim()
    if (raw === '') return { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
    if (kind === 'case') {
      const row = typeof cases?.get === 'function' ? cases.get(raw) : undefined
      return row ? { ok: true } : { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
    }
    if (kind === 'client' || kind === 'contact') {
      const row = typeof clients?.get === 'function' ? clients.get(raw) : undefined
      return row ? { ok: true } : { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
    }
    if (kind === 'evidence') {
      let row
      try { row = typeof evidenceStore?.get === 'function' ? evidenceStore.get(raw) : undefined } catch { row = undefined }
      if (!row) return { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
      if (caseId && row.caseId && row.caseId !== caseId) return { ok: false, status: 'denied', code: 'relation_endpoint_forbidden' }
      return { ok: true }
    }
    if (kind === 'document') {
      if (typeof resolveDocument !== 'function') return { ok: true }
      try {
        const doc = await resolveDocument(raw)
        if (!doc) return { ok: false, status: 'missing', code: 'relation_endpoint_missing' }
        if (caseId && doc.case_id && doc.case_id !== caseId) return { ok: false, status: 'denied', code: 'relation_endpoint_forbidden' }
        return { ok: true }
      } catch (error) {
        return { ok: false, status: 'denied', code: error.code || 'relation_endpoint_forbidden' }
      }
    }
    return { ok: false, status: 'invalid', code: 'relation_endpoint_kind_invalid' }
  }
  async function typedEdges({ edges = [], caseId = '', actor = '' } = {}) {
    if (!Array.isArray(edges)) throw relationError('relation_invalid', 'edges 必须是数组', 400)
    if (edges.length > 200) throw relationError('relation_batch_too_large', '单批关系最多 200 条', 400)
    const results = []
    for (const [index, item] of edges.entries()) {
      try {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw relationError('relation_invalid', '关系项须为对象', 400)
        const rawSource = item.source && typeof item.source === 'object' ? item.source : { kind: item.sourceKind ?? item.source_kind, id: item.sourceId ?? item.source_id }
        const rawTarget = item.target && typeof item.target === 'object' ? item.target : { kind: item.targetKind ?? item.target_kind, id: item.targetId ?? item.target_id }
        const sourceKind = String(rawSource.kind ?? '').trim(), sourceId = String(rawSource.id ?? '').trim()
        const targetKind = String(rawTarget.kind ?? '').trim(), targetId = String(rawTarget.id ?? '').trim()
        if (!TYPED_ENDPOINT_KINDS.includes(sourceKind) || !TYPED_ENDPOINT_KINDS.includes(targetKind)) {
          results.push({ index, status: 'invalid', code: 'relation_endpoint_kind_invalid', message: '端点 kind 须为 case/client/document/evidence' }); continue
        }
        if (!sourceId || !targetId) { results.push({ index, status: 'invalid', code: 'relation_endpoint_missing', message: '端点 ID 不能为空' }); continue }
        const edgeType = String(item.type ?? item.edge_type ?? item.label ?? '').trim()
        if (!edgeType || edgeType.length > 60) throw relationError('relation_invalid', '关系类型须为 1..60 字符', 400)
        const rule = TYPED_RELATION_TYPES[edgeType] ?? { symmetric: false, reverseLabel: `${edgeType}（反向）` }
        const sourceToken = normalizeNodeToken(sourceKind, sourceId)
        const targetToken = normalizeNodeToken(targetKind, targetId)
        if (sourceToken === targetToken) {
          results.push({ index, status: 'invalid', code: 'relation_self_loop', message: '关系不允许自环（两端为同一对象）' }); continue
        }
        const sourceCheck = await resolveEndpoint(sourceKind, sourceId, { caseId })
        if (!sourceCheck.ok) { results.push({ index, status: sourceCheck.status, code: sourceCheck.code, message: sourceCheck.status === 'denied' ? '端点无权访问' : '源端点不存在' }); continue }
        const targetCheck = await resolveEndpoint(targetKind, targetId, { caseId })
        if (!targetCheck.ok) { results.push({ index, status: targetCheck.status, code: targetCheck.code, message: targetCheck.status === 'denied' ? '端点无权访问' : '目标端点不存在' }); continue }
        const pairKey = JSON.stringify(rule.symmetric ? [...[sourceToken, targetToken].sort(), edgeType] : [sourceToken, targetToken, edgeType])
        const existing = db.prepare('SELECT id FROM typed_object_relations WHERE pair_key = ? AND deleted_at IS NULL').get(pairKey)
        if (existing) { results.push({ index, status: 'duplicate', id: existing.id, message: '关系已存在（幂等重跑）' }); continue }
        const basis = BASIS_VALUES.includes(item.basis) ? item.basis : 'manual'
        const status = basis === 'model_suggestion' ? 'pending' : item.status === 'pending' ? 'pending' : 'confirmed'
        const evidence = Array.isArray(item.evidence) ? item.evidence.slice(0, 20).map((row) => ({
          documentId: String(row?.documentId ?? row?.document_id ?? ''),
          locator: String(row?.locator ?? ''),
          quote: String(row?.quote ?? '').slice(0, 2000),
        })) : []
        const id = `trel-${randomUUID()}`, timestamp = now()
        db.prepare(`INSERT INTO typed_object_relations (id, pair_key, source_kind, source_id, target_kind, target_id, edge_type, label, symmetric, basis, status, evidence_json, source_revision, locator, source_ref_json, created_at, updated_at, revision)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`).run(
          id, pairKey, sourceKind, sourceId, targetKind, targetId, edgeType,
          String(item.label ?? edgeType).slice(0, 120), rule.symmetric ? 1 : 0, basis, status,
          json(evidence), Number.isSafeInteger(item.sourceRevision ?? item.source_revision) ? (item.sourceRevision ?? item.source_revision) : null,
          String(item.locator ?? '').slice(0, 240), json(item.sourceRef ?? item.source_ref ?? {}), timestamp, timestamp,
        )
        results.push({ index, status: 'created', id })
      } catch (error) {
        results.push({ index, status: 'invalid', code: error.code || 'relation_invalid', message: error.message })
      }
    }
    return { results, created: results.filter((row) => row.status === 'created').length, duplicate: results.filter((row) => row.status === 'duplicate').length, actor }
  }
  function listObjectEdges({ nodeId = '', currentRevisions = {} } = {}) {
    const query = nodeId || null
    const rows = db.prepare('SELECT * FROM typed_object_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()
    const out = []
    for (const row of rows) {
      const view = objectRelationView(row, query)
      if (query && !view) continue
      if (!view) continue
      let stale = false
      const evidenceDocs = (view.evidence || []).map((row) => row.documentId).filter(Boolean)
      const revisions = currentRevisions && typeof currentRevisions === 'object' ? currentRevisions : {}
      for (const docId of evidenceDocs) {
        if (revisions[docId] !== undefined && view.sourceRevision !== null && Number(revisions[docId]) !== Number(view.sourceRevision)) stale = true
        if (revisions[docId] !== undefined && view.sourceRevision === null) stale = true
      }
      view.stale = stale
      if (stale) view.staleNote = '源版本已变更：旧引用保留，须按已读锚点重核；推断边不因升版自动变为已确认'
      out.push(view)
    }
    return out
  }

  // ── 有界 BFS 网络：节点/深度/读取预算、hub 不展开、环终止、限深未找到标范围 ──
  function buildGenericAdjacency() {
    const adjacency = new Map()
    const addEdge = (from, to, edge) => {
      if (!adjacency.has(from)) adjacency.set(from, [])
      if (!adjacency.has(to)) adjacency.set(to, [])
      adjacency.get(from).push({ other: to, edge, forward: true })
      adjacency.get(to).push({ other: from, edge: { ...edge, direction: 'reverse' }, forward: false })
    }
    for (const row of db.prepare('SELECT * FROM case_links WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
      if (!caseOf(row.case_a) || !caseOf(row.case_b)) continue
      addEdge(nodeIds.case(row.case_a), nodeIds.case(row.case_b), {
        id: row.id, kind: 'case_link', label: row.label || '案件关联', reverseLabel: row.label || '案件关联',
        basis: row.basis, status: row.status, sourceRef: parse(row.source_ref_json, {}),
      })
    }
    for (const row of db.prepare('SELECT * FROM contact_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
      if (!clientOf(row.source_id) || !clientOf(row.target_id)) continue
      const rule = CONTACT_RELATION_TYPES[row.rel_type] ?? { directed: true, reverseLabel: `${row.rel_type}（反向）` }
      addEdge(nodeIds.person(row.source_id), nodeIds.person(row.target_id), {
        id: row.id, kind: 'contact_relation', label: row.label || row.rel_type, reverseLabel: rule.reverseLabel,
        symmetric: !rule.directed, basis: row.basis, status: row.status, sourceRef: parse(row.source_ref_json, {}),
      })
    }
    for (const row of db.prepare('SELECT * FROM typed_object_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
      const rule = TYPED_RELATION_TYPES[row.edge_type] ?? { symmetric: false, reverseLabel: `${row.edge_type}（反向）` }
      const from = normalizeNodeToken(row.source_kind, row.source_id)
      const to = normalizeNodeToken(row.target_kind, row.target_id)
      addEdge(from, to, {
        id: row.id, kind: 'object_relation', label: row.label || row.edge_type, reverseLabel: rule.reverseLabel,
        symmetric: rule.symmetric, basis: row.basis, status: row.status, sourceRef: parse(row.source_ref_json, {}),
      })
    }
    return adjacency
  }
  function adjacencyFor(kind) {
    const adjacency = new Map()
    const add = (from, to, edge) => {
      if (!adjacency.has(from)) adjacency.set(from, [])
      if (!adjacency.has(to)) adjacency.set(to, [])
      adjacency.get(from).push({ other: to, edge, forward: true })
      adjacency.get(to).push({ other: from, edge: { ...edge, direction: 'reverse' }, forward: false })
    }
    if (kind === 'case') {
      for (const row of db.prepare('SELECT * FROM case_links WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
        if (!caseOf(row.case_a) || !caseOf(row.case_b)) continue
        add(nodeIds.case(row.case_a), nodeIds.case(row.case_b), { id: row.id, kind: 'case_link', label: row.label || '案件关联', reverseLabel: row.label || '案件关联', basis: row.basis, status: row.status, sourceRef: parse(row.source_ref_json, {}) })
      }
    } else {
      for (const row of db.prepare('SELECT * FROM contact_relations WHERE deleted_at IS NULL ORDER BY created_at, id').all()) {
        if (!clientOf(row.source_id) || !clientOf(row.target_id)) continue
        const rule = CONTACT_RELATION_TYPES[row.rel_type] ?? { directed: true, reverseLabel: `${row.rel_type}（反向）` }
        add(nodeIds.person(row.source_id), nodeIds.person(row.target_id), { id: row.id, kind: 'contact_relation', label: row.label || row.rel_type, reverseLabel: rule.reverseLabel, symmetric: !rule.directed, basis: row.basis, status: row.status, sourceRef: parse(row.source_ref_json, {}) })
      }
    }
    return adjacency
  }
  function runBoundedNetwork({ rootId, kind, depth = 2, maxNodes = 100, maxReads = 400, hubDegree = 25, labelOf }) {
    const adjacency = adjacencyFor(kind)
    const nodes = new Map(), edges = new Map(), paths = []
    nodes.set(rootId, { id: rootId, label: labelOf(rootId), kind })
    const visited = new Set([rootId])
    const hubsNotExpanded = []
    const reasons = []
    let reads = 0, truncated = false
    let frontier = [rootId]
    for (let level = 0; level < depth && frontier.length > 0; level++) {
      const next = []
      for (const current of frontier) {
        const neighbors = adjacency.get(current) ?? []
        if (nodes.size > 1 && neighbors.length > hubDegree) { hubsNotExpanded.push(current); truncated = true; if (!reasons.includes('hub_not_expanded')) reasons.push('hub_not_expanded'); continue }
        for (const step of neighbors) {
          reads += 1
          if (reads > maxReads) { truncated = true; if (!reasons.includes('read_budget_exceeded')) reasons.push('read_budget_exceeded'); frontier = []; break }
          edges.set(step.edge.id + (step.edge.direction === 'reverse' ? ':rev' : ''), { ...step.edge, from: step.forward ? current : step.other, to: step.other })
          if (visited.has(step.other)) continue
          if (nodes.size >= maxNodes) { truncated = true; if (!reasons.includes('node_limit_reached')) reasons.push('node_limit_reached'); continue }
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
  function caseNetwork({ caseId = '', depth = 2, maxNodes = 100, maxReads = 400, hubDegree = 25 } = {}) {
    const caseRow = caseOf(caseId)
    if (!caseRow) throw relationError('relation_endpoint_missing', `案件不存在或当前不可见：${caseId}`, 404)
    const network = runBoundedNetwork({
      rootId: nodeIds.case(caseRow.id), kind: 'case', depth, maxNodes, maxReads, hubDegree,
      labelOf: (nodeId) => caseOf(nodeId.slice(2))?.title ?? nodeId,
    })
    return { ...network, caseId: caseRow.id }
  }
  function contactNetwork({ clientId = '', depth = 2, maxNodes = 100, maxReads = 400, hubDegree = 25 } = {}) {
    if (!clientOf(clientId)) throw relationError('relation_endpoint_missing', `人员端点不存在：${clientId}`, 404)
    return {
      ...runBoundedNetwork({
        rootId: nodeIds.person(clientId), kind: 'person', depth, maxNodes, maxReads, hubDegree,
        labelOf: (nodeId) => clientOf(nodeId.slice(2))?.name ?? nodeId,
      }),
      clientId,
    }
  }
  function connections({ nodeId = '', from = '', to = '', maxDepth = 4, maxNodes = 200, maxReads = 800, hubDegree = 50 } = {}) {
    const start = from || nodeId, target = to
    if (!start) throw relationError('relation_endpoint_missing', '需要 nodeId 或 from/to', 400)
    const rootId = start.includes(':') ? start : (clientOf(start) ? nodeIds.person(start) : nodeIds.case(start))
    const targetId = target ? (target.includes(':') ? target : (clientOf(target) ? nodeIds.person(target) : nodeIds.case(target))) : ''
    if (!targetId) {
      // 无目标→返回邻接列表
      const adjacency = buildGenericAdjacency()
      const neighbors = (adjacency.get(rootId) ?? []).map((step) => ({
        other: step.other, label: step.forward ? step.edge.label : step.edge.reverseLabel,
        edge: { ...step.edge, direction: step.forward ? 'forward' : 'reverse' },
      }))
      return { nodeId: rootId, neighbors }
    }
    if (rootId === targetId) return { found: true, from: rootId, to: targetId, depth: 0, path: [rootId], steps: [] }
    const adjacency = buildGenericAdjacency()
    const parent = new Map([[rootId, null]])
    const queue = [rootId]
    let depth = 0, reads = 0, truncated = false
    const hubs = []
    let found = false
    while (queue.length && depth < maxDepth && !found) {
      const layerSize = queue.length
      for (let i = 0; i < layerSize && !found; i++) {
        const current = queue.shift()
        const neighbors = adjacency.get(current) ?? []
        if (neighbors.length > hubDegree) { hubs.push(current); truncated = true; continue }
        for (const step of neighbors) {
          reads += 1
          if (reads > maxReads || parent.size > maxNodes) { truncated = true; break }
          if (parent.has(step.other)) continue
          parent.set(step.other, { from: current, step })
          if (step.other === targetId) { found = true; break }
          queue.push(step.other)
        }
      }
      depth += 1
    }
    const scope = { maxDepth, nodesVisited: parent.size, reads, truncated, hubsNotExpanded: hubs }
    if (!found) {
      return { found: false, from: rootId, to: targetId, scope, note: '限深或读取预算内未找到路径，不代表两节点之间不存在关系或冲突' }
    }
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

  // ── 主体合并候选：同名不同 clientID 不自动合并，人工确认才合组（原 ID 保留） ──
  function mergeCandidatesFor(caseId) {
    const parties = typeof cases?.listParties === 'function' ? cases.listParties(caseId) : []
    const groups = new Map()
    for (const party of parties) {
      const id = String(party.clientId ?? party.client_id ?? '')
      const name = String(party.name ?? party.clientName ?? party.client_name ?? '').trim()
      const key = normalizeName(name)
      if (!id || !key) continue
      if (!groups.has(key)) groups.set(key, { nameKey: key, name, entities: new Map() })
      groups.get(key).entities.set(id, { id: nodeIds.person(id), clientId: id, name })
    }
    const decisions = new Map(db.prepare('SELECT * FROM subject_merge_decisions WHERE case_id = ?').all(caseId).map((row) => [row.name_key, row]))
    // 既有案件写入口（笔记 /notes/create）记录的人工决定也生效：读同库 notes 中带标记的合并决定。
    if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notes'").get()) {
      for (const note of db.prepare("SELECT id, title, content, updated_at FROM notes WHERE case_id = ? AND title LIKE '主体合并决定%' ORDER BY updated_at ASC, id ASC").all(caseId)) {
        const match = /\{"subject_merge_decision":\{[^{}]*\}\}/.exec(String(note.content ?? ''))
        if (!match) continue
        try {
          const parsed = JSON.parse(match[0]).subject_merge_decision
          if (!parsed?.nameKey || !['confirmed', 'rejected'].includes(parsed.decision)) continue
          if (!decisions.has(parsed.nameKey)) decisions.set(parsed.nameKey, { id: `note:${note.id}`, case_id: caseId, name_key: parsed.nameKey, decision: parsed.decision, actor: parsed.actor ?? '', created_at: note.updated_at })
        } catch { /* 非结构化笔记忽略 */ }
      }
    }
    const candidates = []
    for (const [key, group] of groups) {
      if (group.entities.size < 2) continue
      const decision = decisions.get(key)
      candidates.push({
        caseId, nameKey: key, name: group.name,
        entities: [...group.entities.values()],
        status: decision ? decision.decision : 'pending',
        decidedBy: decision?.actor ?? null, decidedAt: decision?.created_at ?? null,
        note: '同名不同 clientID 不自动合并；确认后才在视图合组，原记录与 ID 保留',
      })
    }
    return { candidates, decisions: Object.fromEntries(decisions) }
  }
  function decideSubjectMerge(input = {}) {
    const caseId = String(input.caseId ?? input.case_id ?? '').trim()
    const nameKey = normalizeName(input.nameKey ?? input.name_key ?? input.name ?? '')
    const decision = input.decision === 'confirmed' ? 'confirmed' : input.decision === 'rejected' ? 'rejected' : ''
    if (!caseId || !nameKey) throw relationError('relation_invalid', '需要 caseId 与 nameKey（或 name）', 400)
    if (!decision) throw relationError('relation_invalid', 'decision 须为 confirmed 或 rejected', 400)
    if (!caseOf(caseId)) throw relationError('relation_endpoint_missing', `案件不存在或当前不可见：${caseId}`, 404)
    const { candidates } = mergeCandidatesFor(caseId)
    const candidate = candidates.find((row) => row.nameKey === nameKey)
    if (!candidate) throw relationError('relation_not_found', `该案件没有同名主体合并候选：${nameKey}`, 404)
    const entityIds = candidate.entities.map((row) => row.clientId).sort()
    const existing = db.prepare('SELECT id FROM subject_merge_decisions WHERE case_id = ? AND name_key = ?').get(caseId, nameKey)
    const id = existing?.id ?? `smerge-${randomUUID()}`
    if (existing) {
      db.prepare('UPDATE subject_merge_decisions SET entity_ids_json = ?, decision = ?, actor = ?, created_at = ? WHERE id = ?')
        .run(json(entityIds), decision, String(input.actor ?? ''), now(), id)
    } else {
      db.prepare('INSERT INTO subject_merge_decisions (id, case_id, name_key, entity_ids_json, decision, actor, created_at) VALUES (?,?,?,?,?,?,?)')
        .run(id, caseId, nameKey, json(entityIds), decision, String(input.actor ?? ''), now())
    }
    return {
      id, caseId, nameKey, decision, entityIds,
      merged: decision === 'confirmed', canonicalId: decision === 'confirmed' ? entityIds[0] : null,
      originalRecordsRetained: true, actor: String(input.actor ?? ''), decidedAt: now(),
    }
  }

  // ── 整案全景：只同案聚合，跨卷时间线 + 人员网络 + 案件链接 + 类型化边 + 证据链接 ──
  const factStatusBasis = (status) => {
    if (status === 'statement') return 'party_statement'
    if (status === 'finding') return 'court_finding'
    if (status === 'counsel') return 'counsel_judgment'
    if (status === 'ai_candidate') return 'ai_candidate'
    return 'material'
  }
  function panorama({ caseId = '' } = {}) {
    const caseRow = caseOf(caseId)
    if (!caseRow) throw relationError('relation_endpoint_missing', `案件不存在或当前不可见：${caseId}`, 404)
    const sheet = db.prepare('SELECT payload_json, revision, updated_at FROM case_fact_sheets WHERE case_id = ?').get(caseRow.id)
    const payload = sheet ? parse(sheet.payload_json, {}) : {}
    const facts = Array.isArray(payload.facts) ? payload.facts.filter((fact) => !fact.deleted) : []
    const timeline = facts.map((fact) => ({
      id: `fact:${fact.fid}`, kind: 'fact', fid: fact.fid,
      date: fact.date || null, datePrecision: fact.date ? (fact.dateCertainty || 'exact') : 'unknown',
      title: fact.item || String(fact.text ?? '').slice(0, 60), text: fact.text ?? '',
      status: fact.factStatus ?? 'material', basis: factStatusBasis(fact.factStatus),
      parties: Array.isArray(fact.parties) ? fact.parties : [],
      sourceRefs: (Array.isArray(fact.sources) ? fact.sources : []).map((source) => ({
        documentId: source.sourceId, revision: source.sourceRevision, locator: source.page ? `第${source.page}页` : '',
        quote: source.quote ?? '', relation: source.relation ?? 'support', factStatus: source.factStatus ?? 'material',
      })),
    }))
    // 未知日期留 unknown，不补月首/0 点；排序只按已有日期序，未知置后。
    timeline.sort((a, b) => (a.date && b.date ? (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) : a.date ? -1 : b.date ? 1 : 0))
    const timelineMeta = { total: timeline.length, dated: timeline.filter((row) => row.date).length, unknown_date: timeline.filter((row) => !row.date).length, revision: sheet?.revision ?? null }

    const parties = typeof cases?.listParties === 'function' ? cases.listParties(caseRow.id) : []
    const mergeInfo = mergeCandidatesFor(caseRow.id)
    const mergeByKey = new Map(mergeInfo.candidates.map((row) => [row.nameKey, row]))
    const confirmedGroup = (name, clientId) => {
      const candidate = mergeByKey.get(normalizeName(name))
      if (!candidate || candidate.status !== 'confirmed') return nodeIds.person(clientId)
      return `P:merged:${candidate.nameKey}`
    }
    const peopleNodes = new Map(), peopleEdges = []
    peopleNodes.set(nodeIds.case(caseRow.id), { id: nodeIds.case(caseRow.id), label: caseRow.title, kind: 'case', ref: caseRow.id })
    for (const candidate of mergeInfo.candidates) {
      if (candidate.status === 'confirmed') {
        const groupId = `P:merged:${candidate.nameKey}`
        peopleNodes.set(groupId, { id: groupId, label: candidate.name, kind: 'person_group', merged: true, members: candidate.entities.map((row) => row.id), nameKey: candidate.nameKey })
      }
    }
    for (const party of parties) {
      const clientId = String(party.clientId ?? party.client_id ?? '')
      const name = String(party.name ?? party.clientName ?? party.client_name ?? '').trim()
      const clientRow = clientId ? clientOf(clientId) : null
      const nodeId = clientId ? confirmedGroup(name, clientId) : `P:party:${party.id}`
      if (!peopleNodes.has(nodeId)) peopleNodes.set(nodeId, { id: nodeId, label: name || party.id, kind: 'person', clientId: clientId || null, clientIdRef: null })
      peopleEdges.push({
        source: nodeIds.case(caseRow.id), target: nodeId, label: party.role || party.role_label || '', type: 'case_party',
        basis: 'case_record', status: 'confirmed', sourceRef: { kind: 'case_party', partyId: party.id, caseId: caseRow.id },
        clientId: clientId || null, clientName: clientRow?.name ?? null,
      })
    }
    for (const relation of listContactRelations({})) {
      if (!peopleNodes.has(relation.from) && !peopleNodes.has(relation.to)) continue
      if (!peopleNodes.has(relation.from)) continue
      if (!peopleNodes.has(relation.to)) continue
      peopleEdges.push({ source: relation.from, target: relation.to, label: relation.label, reverseLabel: relation.reverseLabel, type: relation.type, directed: relation.directed, basis: relation.basis, status: relation.status, sourceRef: relation.sourceRef })
    }
    const objectEdges = listObjectEdges({})
    for (const edge of objectEdges) {
      const nodeId = typeof edge.source === 'string' ? edge.source.slice(0, 2) : ''
      if (edge.source.startsWith('C:') && edge.source === nodeIds.case(caseRow.id) && peopleNodes.has(edge.target)) {
        peopleEdges.push({ source: edge.source, target: edge.target, label: edge.label, reverseLabel: edge.reverseLabel, type: edge.type, basis: edge.basis, status: edge.status, sourceRef: edge.sourceRef, evidence: edge.evidence })
      }
    }
    const evidenceLinks = timeline.flatMap((row) => row.sourceRefs.map((source) => ({
      factFid: row.fid, documentId: source.documentId, revision: source.revision, locator: source.locator,
      quote: source.quote, relation: source.relation, factStatus: source.factStatus, basis: row.basis,
    })))
    return {
      caseId: caseRow.id,
      case: { id: caseRow.id, title: caseRow.title, caseNo: caseRow.case_no ?? '', stage: caseRow.stage ?? '', status: caseRow.case_status ?? '' },
      timeline, timelineMeta,
      people: { nodes: [...peopleNodes.values()], edges: peopleEdges },
      mergeCandidates: mergeInfo.candidates,
      caseLinks: listCaseLinks({ caseId: caseRow.id }),
      typedEdges: objectEdges,
      evidenceLinks,
      scope: { caseId: caseRow.id, derivedFrom: ['cases', 'case_parties', 'case_fact_sheets', 'case_links', 'contact_relations', 'typed_object_relations'] },
      generatedAt: now(),
    }
  }

  return {
    createCaseLink, removeCaseLink, listCaseLinks,
    createContactRelation, listContactRelations, removeContactRelation,
    typedEdges, listObjectEdges,
    caseNetwork, contactNetwork, connections,
    mergeCandidates: (input) => mergeCandidatesFor(typeof input === 'string' ? input : input?.caseId ?? input?.case_id ?? ''), decideSubjectMerge,
    panorama,
  }
}

/** 挂 relations 服务与三条只读关系路由（写操作走现案件记录既有写入口，本包不新增写路由）。 */
export function mountRelations(ctx, registry, { apiRoute, json, evidenceStore, comms, resolveDocument } = {}) {
  const documentResolver = resolveDocument ?? (comms?.internal ? async (id) => {
    try {
      const result = await comms.internal('docs/documents/get?' + new URLSearchParams({ id }))
      return result?.document ?? null
    } catch (error) {
      if (Number(error?.status) === 403 || error?.code === 'forbidden') throw relationError('relation_endpoint_forbidden', '文书端点无读取授权', 403)
      return null
    }
  } : undefined)
  const service = createRelationsService({
    db: registry.cases.db, cases: registry.cases, clients: registry.clients,
    access: registry.access, evidenceStore, resolveDocument: documentResolver,
  })
  const accessError = async (request, caseId) => {
    if (!registry.access?.team) return null
    try { await registry.access.asActor(request.signal, () => registry.access.must(caseId, 'view')); return null }
    catch (error) { return json({ ok: false, code: error.code || 'forbidden', message: error.message }, error.status || 403) }
  }
  const errorResponse = (error) => json({ ok: false, code: error?.code || 'relation_failed', message: error?.message || String(error) }, Number(error?.status) || 400)
  apiRoute('/relations/case-links', ['GET', 'HEAD'], async (request) => {
    try {
      const query = new URL(request.url).searchParams
      const caseId = query.get('caseId') ?? query.get('case_id') ?? ''
      if (caseId) { const denied = await accessError(request, caseId); if (denied) return denied }
      return json({ ok: true, caseId: caseId || null, links: service.listCaseLinks({ caseId }) })
    } catch (error) { return errorResponse(error) }
  })
  apiRoute('/relations/network', ['GET', 'HEAD'], async (request) => {
    try {
      const query = new URL(request.url).searchParams
      const caseId = query.get('caseId') ?? query.get('case_id') ?? ''
      const clientId = query.get('clientId') ?? query.get('client_id') ?? ''
      const nodeId = query.get('nodeId') ?? query.get('node_id') ?? ''
      const number = (name, fallback) => {
        const raw = query.get(name)
        if (raw === null || raw === '') return fallback
        const value = Number(raw)
        if (!Number.isSafeInteger(value) || value < 1) throw relationError('relation_invalid', `${name} 须为正整数`)
        return value
      }
      const depth = number('depth', 2), maxNodes = number('maxNodes', 100), maxReads = number('maxReads', 400), hubDegree = number('hubDegree', 25)
      if (query.get('from') || query.get('to')) {
        const result = service.connections({ from: query.get('from') ?? nodeId, to: query.get('to') ?? '', maxDepth: number('maxDepth', 4), maxNodes, maxReads, hubDegree })
        return json({ ok: true, ...result })
      }
      if (clientId) return json({ ok: true, network: service.contactNetwork({ clientId, depth, maxNodes, maxReads, hubDegree }), kind: 'contact' })
      if (nodeId) {
        if (nodeId.startsWith('P:')) return json({ ok: true, network: service.contactNetwork({ clientId: nodeId.slice(2), depth, maxNodes, maxReads, hubDegree }), kind: 'contact' })
        const rawCase = nodeId.startsWith('C:') ? nodeId.slice(2) : nodeId
        const denied = await accessError(request, rawCase); if (denied) return denied
        return json({ ok: true, network: service.caseNetwork({ caseId: rawCase, depth, maxNodes, maxReads, hubDegree }), kind: 'case' })
      }
      if (!caseId) throw relationError('relation_case_required', '缺少 caseId（或 clientId/nodeId）')
      const denied = await accessError(request, caseId); if (denied) return denied
      return json({ ok: true, network: service.caseNetwork({ caseId, depth, maxNodes, maxReads, hubDegree }), kind: 'case' })
    } catch (error) { return errorResponse(error) }
  })
  apiRoute('/relations/all', ['GET', 'HEAD'], async (request) => {
    try {
      const query = new URL(request.url).searchParams
      const caseId = query.get('caseId') ?? query.get('case_id') ?? ''
      if (!caseId) throw relationError('relation_case_required', '缺少 caseId')
      const denied = await accessError(request, caseId); if (denied) return denied
      return json({ ok: true, ...service.panorama({ caseId }) })
    } catch (error) { return errorResponse(error) }
  })
  return service
}
