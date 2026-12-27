/**
 * P09-W06（A0364 主项 / A0363 / A0290）：案件关系边、案件网络与整案全景。
 *
 * 来源与许可：court-dir-org NetworkToolSupport / CaseLink / ContactRelationType
 * （AGPL-3.0；caseNetwork/contactNetwork/normalisePair/方向语义转写）；OpenContracts
 * DocumentRelationshipService 自然边与 annotations Relationship（MIT；证据/标注 ID
 * 引用与双端可见规则）；上游参考 panorama（聚合形态参照）。来源登记见
 * plugins/dsh-engine/PROVENANCE.md P09-W06 节。
 *
 * 存储：同 cases 主库（registry.cases.db）四张关系表 + 合并决定表；不另起知识图谱库、
 * 不复制正文、不自动合并同名主体。所有节点一律用现记录稳定 ID（C:/P:/D:/E: 前缀）。
 * 只读路由三条（GET /relations/network|case-links|all）；写操作由本模块导出服务方法
 * 供既有案件写入口/工具调用，本包不新增写路由。
 */
import { queryOf } from './lib/shared.js'
import {
  relationError, nodeIds, normalizePair, CONTACT_RELATION_TYPES, TYPED_RELATION_TYPES,
  createRelationsContext, createCaseLink, removeCaseLink, listCaseLinks,
  createContactRelation, listContactRelations, removeContactRelation,
  typedEdges, listObjectEdges,
} from './lib/domain/relations-store.js'
import {
  caseNetwork, contactNetwork, connections, mergeCandidatesFor, decideSubjectMerge, panorama,
} from './lib/domain/relations-graph.js'

export { relationError, nodeIds, normalizePair, CONTACT_RELATION_TYPES, TYPED_RELATION_TYPES }

export function createRelationsService(options = {}) {
  const ctx = createRelationsContext(options)
  return {
    createCaseLink: (input) => createCaseLink(ctx, input),
    removeCaseLink: (id, opts) => removeCaseLink(ctx, id, opts),
    listCaseLinks: (opts) => listCaseLinks(ctx, opts),
    createContactRelation: (input) => createContactRelation(ctx, input),
    listContactRelations: (opts) => listContactRelations(ctx, opts),
    removeContactRelation: (id) => removeContactRelation(ctx, id),
    typedEdges: (opts) => typedEdges(ctx, opts),
    listObjectEdges: (opts) => listObjectEdges(ctx, opts),
    caseNetwork: (opts) => caseNetwork(ctx, opts),
    contactNetwork: (opts) => contactNetwork(ctx, opts),
    connections: (opts) => connections(ctx, opts),
    mergeCandidates: (input) => mergeCandidatesFor(ctx, typeof input === 'string' ? input : input?.caseId ?? input?.case_id ?? ''),
    decideSubjectMerge: (input) => decideSubjectMerge(ctx, input),
    panorama: (opts) => panorama(ctx, opts),
  }
}

function parsePositiveInt(query, name, fallback) {
  const raw = query.get(name)
  if (raw === null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) throw relationError('relation_invalid', `${name} 须为正整数`)
  return value
}

async function handleNetworkRequest(request, service, accessError, json) {
  const query = queryOf(request)
  const caseId = query.get('caseId') ?? query.get('case_id') ?? ''
  const clientId = query.get('clientId') ?? query.get('client_id') ?? ''
  const nodeId = query.get('nodeId') ?? query.get('node_id') ?? ''
  const depth = parsePositiveInt(query, 'depth', 2)
  const maxNodes = parsePositiveInt(query, 'maxNodes', 100)
  const maxReads = parsePositiveInt(query, 'maxReads', 400)
  const hubDegree = parsePositiveInt(query, 'hubDegree', 25)
  if (query.get('from') || query.get('to')) {
    const maxDepth = parsePositiveInt(query, 'maxDepth', 4)
    return json({ ok: true, ...service.connections({ from: query.get('from') ?? nodeId, to: query.get('to') ?? '', maxDepth, maxNodes, maxReads, hubDegree }) })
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
  const wrap = (handler) => async (request) => {
    try { return await handler(request) }
    catch (error) { return json({ ok: false, code: error?.code || 'relation_failed', message: error?.message || String(error) }, Number(error?.status) || 400) }
  }
  apiRoute('/relations/case-links', ['GET', 'HEAD'], wrap(async (request) => {
    const query = queryOf(request)
    const caseId = query.get('caseId') ?? query.get('case_id') ?? ''
    if (caseId) { const denied = await accessError(request, caseId); if (denied) return denied }
    return json({ ok: true, caseId: caseId || null, links: service.listCaseLinks({ caseId }) })
  }))
  apiRoute('/relations/network', ['GET', 'HEAD'], wrap((req) => handleNetworkRequest(req, service, accessError, json)))
  apiRoute('/relations/all', ['GET', 'HEAD'], wrap(async (request) => {
    const query = queryOf(request)
    const caseId = query.get('caseId') ?? query.get('case_id') ?? ''
    if (!caseId) throw relationError('relation_case_required', '缺少 caseId')
    const denied = await accessError(request, caseId); if (denied) return denied
    return json({ ok: true, ...service.panorama({ caseId }) })
  }))
  return service
}
