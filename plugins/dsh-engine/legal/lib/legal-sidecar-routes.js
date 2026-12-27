/** LegalSidecar SQLite evidence graph reader and DSH route/tool mounting. */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { API_PREFIX, JSON_HEADERS } from './shared.js'
import { auditError } from '../citation-audit.js'

const RELATION_TYPES = new Set(['cites', 'amends', 'repeals', 'replaces', 'implements', 'exception_to'])

export function readLegalSidecarEvidenceGraph(source) {
  const external = typeof source !== 'string' && source && typeof source.prepare === 'function'
  const database = external ? source : new DatabaseSync(String(source), { readOnly: true })
  try {
    const tables = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name))
    if (!tables.has('legal_edges')) throw auditError('legal_sidecar_evidence_graph_invalid', '法源发布库缺少 legal_edges 关系表', 422)
    let releaseId = null
    if (tables.has('metadata')) {
      for (const r of database.prepare('SELECT key, value FROM metadata').all()) if (r.key === 'release_id' || r.key === 'releaseId') releaseId = r.value
    }
    const documents = new Map()
    if (tables.has('documents')) {
      for (const r of database.prepare('SELECT document_id, title, document_number FROM documents').all()) {
        documents.set(String(r.document_id), { id: String(r.document_id), label: String(r.title ?? r.document_id), kind: 'law', documentNumber: r.document_number ?? null })
      }
    }
    const select = tables.has('segments')
      ? 'SELECT e.relation_id, e.subject_document_id, e.predicate, e.object_document_id, e.provenance_segment_id, e.evidence_sha256, e.derivation, e.review_status, e.valid_from, e.valid_to, s.text AS segment_text, s.article_label AS article_label FROM legal_edges e LEFT JOIN segments s ON s.segment_id = e.provenance_segment_id ORDER BY e.relation_id'
      : 'SELECT e.relation_id, e.subject_document_id, e.predicate, e.object_document_id, e.provenance_segment_id, e.evidence_sha256, e.derivation, e.review_status, e.valid_from, e.valid_to FROM legal_edges e ORDER BY e.relation_id'
    const relations = []
    for (const row of database.prepare(select).all()) {
      if (!RELATION_TYPES.has(row.predicate) || !row.subject_document_id || !row.object_document_id || row.subject_document_id === row.object_document_id) continue
      const evidence = { documentId: row.subject_document_id, locator: row.article_label || row.provenance_segment_id || '', quote: String(row.segment_text ?? '').slice(0, 4000) }
      if (row.article_label) evidence.article = row.article_label
      relations.push({ relationId: row.relation_id, source: row.subject_document_id, target: row.object_document_id, label: row.predicate, type: row.predicate, evidence: [evidence], evidence_sha256: row.evidence_sha256, derivation: row.derivation, review_status: row.review_status, valid_from: row.valid_from ?? null, valid_to: row.valid_to ?? null })
    }
    const nodes = [...new Set(relations.flatMap((r) => [r.source, r.target]))].sort().map((id) => documents.get(id) ?? { id, label: id, kind: 'law' })
    return { schema: 'juscite.legal_sidecar-evidence-graph/v1', release_id: releaseId, llm: false, validity: 'UNKNOWN', note: '无 LLM 的精确引用证据图；谓词为确定性推断，不表示法源现行效力，status 未经判定。', nodes, edges: relations, relations, count: relations.length }
  } finally {
    if (!external) database.close()
  }
}

function registerSidecarTools(ctx, service, evidenceGraph) {
  const specs = [
    ['legal_sidecar_evidence_graph', '读取当前激活法源发布版本的证据引用图（无 LLM 的精确文档引用推导，边带原段定位；谓词不等于法源现行效力）。', 'auto', {}, (a, e) => evidenceGraph(a, e), '证据引用图', 'read'],
    ['legal_sidecar_build_release', '从已登记的法源清单构建不可变法律 release（字节级 manifest 与 build report）；不自动激活。', 'on-request', { inputId: { type: 'string', required: true, description: '受管 inbox 内的法源输入编号。' }, allowNeedsOcr: { type: 'boolean', description: '显式允许构建含需 OCR 页的候选 release（该版本仍禁止激活）。' } }, (a, e) => service.build(a, e), '构建法源 release', 'other'],
    ['legal_sidecar_activate_release', '校验并激活指定不可变法律 release；含需 OCR 或坏段时拒绝激活且原 ACTIVE 不变。', 'on-request', { inputId: { type: 'string', required: true, description: '受管 inbox 内的法源输入编号。' }, releaseId: { type: 'string', required: true, description: '待激活的 release ID（lawrel_...）。' } }, (a, e) => service.activate(a, e), '激活法源 release', 'other'],
    ['legal_sidecar_verify_signature', '离线验证法源目录的 Ed25519 分离签名与受信公钥库（不接受私钥；通过仅代表发布者/字节身份，不代表法效准确）。', 'auto', { catalogPath: { type: 'string', required: true, description: '待验目录文件路径。' }, signaturePath: { type: 'string', description: '分离签名文件路径（缺省为 <catalogPath>.sig）。' }, trustStorePath: { type: 'string', description: '受信公钥库 JSON 路径（缺省为随包官方信任库）。' } }, (a, e) => service.verifySignature(a, e), '验签法源目录', 'read'],
    ['legal_sidecar_capabilities', '从已验证 release 读取法源段的六面证据能力与义务缺口（OCR 未复核标 review_required，超 reviewed_on 标 unverified，不代表法律准确）。', 'auto', { segment_id: { type: 'string', required: true, description: '法源段 ID（seg_...）。' }, release_id: { type: 'string', description: '指定 release ID（缺省使用当前 ACTIVE）。' }, as_of: { type: 'string', description: '评估日期 YYYY-MM-DD。' }, duties: { type: 'array', description: '待检查义务清单（如 primary_rule、temporal_status_version）。', items: { type: 'string' } } }, (a, e) => service.capabilities(a, e), '法源证据能力', 'read'],
    ['legal_sidecar_challenge', '对已验证 release 构建（mode=build）或回放（mode=replay）七类确定性挑战轨迹；仅表达取证谓词/未决，法律判断 UNKNOWN。', 'on-request', { mode: { type: 'string', required: true, enum: ['build', 'replay'], description: 'build 或 replay。' }, release_id: { type: 'string', description: '指定 release ID（缺省使用当前 ACTIVE）。' }, query: { type: 'string', description: 'mode=build 时的检索查询词。' }, purpose: { type: 'string', description: 'mode=build 时的检索目的。' }, as_of: { type: 'string', description: 'mode=build 时的评估日期 YYYY-MM-DD。' }, limit: { type: 'integer', description: 'mode=build 时的结果上限。' }, max_chars: { type: 'integer', description: 'mode=build 时的字符上限。' }, trace: { type: 'object', additionalProperties: true, description: 'mode=replay 时的挑战 trace 对象。' }, query_snapshot: { type: 'object', additionalProperties: true, description: 'mode=replay 时绑定的不可变查询快照。' }, expected_as_of: { type: 'string', description: 'mode=replay 时的预期评估日期 YYYY-MM-DD。' } }, (a, e) => { const { mode, ...rest } = a; if (mode === 'build') return service.challengeBuild(rest, e); if (mode === 'replay') return service.challengeReplay(rest, e); throw auditError('legal_sidecar_query_invalid', 'legal_sidecar_challenge mode 须为 build 或 replay') }, '法源挑战回放', 'read'],
  ]
  for (const [name, description, policy, parameters, run, title, kind] of specs) {
    ctx.tools.register(defineTool({ name, description, policy, parameters, execute: (args, exec) => run(args ?? {}, { signal: exec?.signal }), presentCall: () => ({ card: 'generic', title, kind }) }))
  }
}

export function mountLegalSidecarWith(createService, ctx, { db } = {}) {
  const dataDir = join(process.env.JUSCITE_DATA_DIR || join(process.cwd(), '.data'), 'legal')
  const service = createService({ dataDir })
  const evidenceGraph = async (input = {}, context = {}) => (db !== undefined && db !== null ? readLegalSidecarEvidenceGraph(db) : service.evidenceGraph(input, context))
  const routePath = `${API_PREFIX.legal}/legal_sidecar/evidence-graph`
  ctx.effect(() => ctx.connection.fetch.register({
    path: routePath, methods: ['GET', 'HEAD'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const result = await evidenceGraph({ releaseId: new URL(request.url).searchParams.get('release_id') ?? undefined }, { signal: request.signal })
        return new Response(request.method === 'HEAD' ? null : JSON.stringify(result), { status: 200, headers: JSON_HEADERS })
      } catch (error) {
        return Response.json({ ok: false, error: error.code ?? 'legal_sidecar_evidence_graph_failed', message: error.message }, { status: error.status ?? 500 })
      }
    },
  }), `juscite-legal: ${routePath}`)
  registerSidecarTools(ctx, service, evidenceGraph)
  return { evidenceGraph, service }
}
