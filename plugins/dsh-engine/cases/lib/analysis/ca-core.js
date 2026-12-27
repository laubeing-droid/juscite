import { randomUUID, createHash } from 'node:crypto'
import { businessRequest } from '../../leads.js'
import { sourcePages, sourceDigest } from '../../evidence-integrity.js'
import { reject } from '../../communication.js'

export const STANDARD_WORKFLOW = [
  'material_review', 'fact_extraction', 'issue_identification', 'legal_research',
  'similar_cases', 'argument_construction', 'document_drafting', 'manual_review', 'knowledge_candidate',
]

export const actionLabels = {
  CASE_INPUT_MISSING: '补充案件事实',
  MATERIALS_MISSING: '上传或录入案件材料',
  REDACTION_REQUIRED: '复核并确认全部材料的脱敏版本',
  FACTS_MISSING: '运行事实提取',
  FACTS_PENDING_REVIEW: '复核案件事实',
  FACTS_STALE: '基于当前材料重新提取事实',
  ISSUES_MISSING: '运行争点识别',
  ISSUES_PENDING_REVIEW: '复核案件争点',
  ISSUES_STALE: '基于当前事实重新识别争点',
  LEGAL_RESEARCH_REQUIRED: '生成、复核并发布法律研究版本',
  LEGAL_RESEARCH_STALE: '基于当前事实和争点重新完成法律研究',
  ANALYSIS_MISSING: '运行法律分析',
  ANALYSIS_INCOMPLETE: '完成并复核法律分析',
  ANALYSIS_READY_TO_PUBLISH: '确认并发布分析意见',
  ANALYSIS_STALE: '基于当前输入重新运行法律分析',
  REPORT_MISSING: '生成法律分析报告',
  REPORT_PENDING_REVIEW: '复核法律意见书草稿',
  REPORT_READY_TO_PUBLISH: '发布法律意见书',
  REPORT_STALE: '基于当前分析重新生成报告',
}

/** P07-W02 / K0473：与 actionLabels 不同的『下一步』操作提示覆盖项。 */
const blockersNextActionOverrides = {
  CASE_INPUT_MISSING: '先补全案件名称与基本信息',
  FACTS_MISSING: '先做事实候选或事实提取并采纳',
  FACTS_PENDING_REVIEW: '先复核案件事实',
}

export const errors = {
  llm_authentication_failed: ['模型鉴权失败，请检查密钥', false],
  llm_quota_exhausted: ['模型额度不足，请核对余额', false],
  llm_rate_limited: ['模型请求过于频繁，请稍后再试', true],
  llm_timeout: ['模型请求超时，请核对本次回合', true],
  llm_request_rejected: ['模型拒绝本次输入，请核对请求', false],
  llm_provider_unavailable: ['模型服务暂不可用', true],
  llm_network_error: ['网络中断，请先核对回合状态', true],
  structured_output_unavailable: ['模型不支持严格结构，请改用可用模型或明确选择本地校验', false],
  schema_validation_failed: ['模型结果未通过结构校验', false],
}

export function diagnostic(code) {
  const [message, retryable] = errors[code]
  return { code, message, retryable }
}

export function classifyError(error) {
  const text = [error?.code, error?.message, error?.error?.message, typeof error === 'string' ? error : ''].join(' ')
  if (Object.hasOwn(errors, error?.code)) return diagnostic(error.code)
  const status = Number(error?.status || text.match(/(?<!\d)[45]\d\d(?!\d)/)?.[0])
  if (status === 401 || status === 403 || /unauthenticated|unauthorized|api.?key|authentication|not configured/i.test(text)) return diagnostic('llm_authentication_failed')
  if (status === 402 || /quota|insufficient.balance|余额/i.test(text)) return diagnostic('llm_quota_exhausted')
  if (status === 429 || /rate.?limit/i.test(text)) return diagnostic('llm_rate_limited')
  if (status === 408 || status === 504 || error?.name === 'TimeoutError' || /timeout|timed out/i.test(text)) return diagnostic('llm_timeout')
  if (/structured_output_unavailable/.test(text)) return diagnostic('structured_output_unavailable')
  if (status >= 500 || /provider_unavailable|provider_error/i.test(text)) return diagnostic('llm_provider_unavailable')
  if (status >= 400 || /request_rejected|policy_blocked/i.test(text)) return diagnostic('llm_request_rejected')
  if (error instanceof SyntaxError || /schema_validation_failed/.test(text)) return diagnostic('schema_validation_failed')
  return diagnostic('llm_network_error')
}

export function blockersFor(action, ctx) {
  if (['write_local_doc', 'docx_create', 'docx_edit', 'search_materials'].includes(action)) return []
  const missing = []
  const add = (code, ids = [], target = 'analysis') => missing.push({ code, label: actionLabels[code], missing: { ids }, target })
  if (!ctx.caseReady) add('CASE_INPUT_MISSING', [], 'notes')
  if (!ctx.materials.length || ctx.unread?.length) add('MATERIALS_MISSING', ctx.unread, 'evidence')
  if (ctx.redactionRequired?.length) add('REDACTION_REQUIRED', ctx.redactionRequired, 'processing')
  if (['material_review', 'fact_extraction', 'fact_candidates'].includes(action)) return missing
  if (!ctx.facts?.length) add('FACTS_MISSING')
  else {
    const pending = ctx.facts.filter((f) => !['confirmed', 'rejected', '已确认', '已驳回'].includes(f.status) && !ctx.reviewedIds?.includes(f.id))
    if (pending.length) add('FACTS_PENDING_REVIEW', pending.map((f) => f.id))
    if (ctx.factsStale) add('FACTS_STALE', ctx.materials)
  }
  if (action === 'issue_identification') return missing
  if (!ctx.issues?.length) add('ISSUES_MISSING')
  else {
    const pending = ctx.issues.filter((i) => !['confirmed', '人工确认', '分析中', '已完成'].includes(i.status))
    if (pending.length) add('ISSUES_PENDING_REVIEW', pending.map((i) => i.id))
    if (ctx.issuesStale) add('ISSUES_STALE', ctx.issues.map((i) => i.id))
  }
  if (action === 'legal_research') return missing
  if (!ctx.research?.published) add('LEGAL_RESEARCH_REQUIRED')
  else if (ctx.research.stale) add('LEGAL_RESEARCH_STALE', [ctx.research.id])
  if (action === 'legal_analysis') return missing
  for (const kind of ['analysis', 'report']) {
    const obj = ctx[kind], prefix = kind.toUpperCase()
    if (!obj) add(prefix + '_MISSING')
    else if (obj.stale) add(prefix + '_STALE', [obj.id])
    else if (!obj.published) add(prefix + (obj.reviewed ? '_READY_TO_PUBLISH' : kind === 'analysis' ? '_INCOMPLETE' : '_PENDING_REVIEW'), [obj.id])
    if (action === 'publish_analysis') break
  }
  return missing
}

export function actionBlockers(kind, ctx = {}) {
  if (['write_local_doc', 'docx_create', 'docx_edit', 'search_materials'].includes(kind)) return []
  return blockersFor(kind, ctx).map((item) => ({
    code: item.code,
    message: item.label || actionLabels[item.code] || item.code,
    nextAction: blockersNextActionOverrides[item.code] || item.label || actionLabels[item.code] || item.code,
  }))
}

const canonical = (_, value) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]))
  : value)

export const inputKeyOf = (refs) => JSON.stringify(refs, canonical)

export function writeSavepoint(db, operation) {
  // No network calls or deferred work inside this savepoint.
  db.exec('SAVEPOINT ca_adv')
  try {
    const result = operation()
    db.exec('RELEASE ca_adv')
    return result
  } catch (error) {
    db.exec('ROLLBACK TO ca_adv; RELEASE ca_adv')
    throw error
  }
}

// The publication owner supplies its adopted issue set, never the HTTP caller.
export function retireUnconfirmed(db, caseId, adopted) {
  const ids = new Set(adopted)
  return writeSavepoint(db, () => {
    const affected = []
    const retire = db.prepare("UPDATE case_analysis_runs SET status='stale_source',revision=revision+1,updated_at=? WHERE id=?")
    for (const row of db.prepare("SELECT id,input_refs_json FROM case_analysis_runs WHERE case_id=? AND status IN ('prepared','failed') AND kind!='evidence_read'").all(caseId)) {
      if (JSON.parse(row.input_refs_json).issueIds?.some((id) => !ids.has(id))) {
        retire.run(Date.now(), row.id)
        affected.push(row.id)
      }
    }
    return affected
  })
}

export function advanceRunVersion(db, runId, expectedRevision) {
  return writeSavepoint(db, () => {
    const row = db.prepare("UPDATE case_analysis_runs SET revision=revision+1,updated_at=? WHERE id=? AND revision=? AND kind!='evidence_read' AND status!='running' RETURNING revision").get(Date.now(), runId, expectedRevision)
    if (!row) reject('analysis_revision_conflict', '该分析记录已被并发修改，请刷新', 409)
    return row.revision
  })
}

export function claimRun(db, runId, expectedRevision, kind = 'material_review') {
  return writeSavepoint(db, () => {
    const claimed = db.prepare(`UPDATE case_analysis_runs SET status='running',revision=revision+1,attempts=0,error_code='',thread_id='',turn_id='',updated_at=?
      WHERE id=? AND revision=? AND kind=? AND status IN ('prepared','failed') RETURNING *`).get(Date.now(), runId, expectedRevision, kind)
    if (!claimed) reject('analysis_not_claimable', '已在别处运行或版本已变化，请刷新', 409)
    return claimed
  })
}

export const reviewSchema = (ids) => ({
  name: 'material_review', strict: true, schema: {
    type: 'object', additionalProperties: false, required: ['items'], properties: {
      items: {
        type: 'array', minItems: ids.length, maxItems: ids.length, items: {
          type: 'object', additionalProperties: false, required: ['materialId', 'summary'],
          properties: { materialId: { type: 'string', enum: ids }, summary: { type: 'string', minLength: 1, maxLength: 4000 } },
        },
      },
    },
  },
})

export function validateReview(text, ids) {
  let data
  try { data = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')) }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; return { path: '$' } }
  if (!Array.isArray(data?.items) || Object.keys(data).length !== 1 || data.items.length !== ids.length) return { path: 'items' }
  const expected = new Set(ids), items = []
  for (const [i, item] of data.items.entries()) {
    if (!expected.delete(item?.materialId)) return { path: 'items[' + i + '].materialId', items }
    if (Object.keys(item).length !== 2 || typeof item.summary !== 'string' || !item.summary.trim() || [...item.summary].length > 4000) return { path: 'items[' + i + '].summary', items }
    items.push(item)
  }
  return { items }
}

export const readRun = (ws, caseId, id) => {
  const row = ws.db.prepare("SELECT * FROM case_analysis_runs WHERE case_id=? AND id=? AND kind!='evidence_read'").get(caseId, id)
  if (!row) reject('analysis_missing', '本案没有该记录', 404)
  return row
}

export const viewRun = (row) => ({
  id: row.id, caseId: row.case_id, kind: row.kind, status: row.status, revision: row.revision,
  attempts: row.attempts, createdAt: row.created_at, updatedAt: row.updated_at, refs: JSON.parse(row.input_refs_json),
  threadId: row.thread_id, turnId: row.turn_id, ...(Object.hasOwn(errors, row.error_code) ? { error: diagnostic(row.error_code) } : {}),
})

export const auditRun = (ws, event, row, data = {}) => ws.cases.appendAudit('case.analysis.' + event, row.id, {
  caseId: row.case_id, kind: row.kind, revision: row.revision, actor: ws.comms.actor().principalId, ...data,
})

export function finishRun(ws, row, status, payload, errorCode = '') {
  return writeSavepoint(ws.db, () => {
    const saved = ws.db.prepare(`UPDATE case_analysis_runs SET status=?,payload_json=?,error_code=?,updated_at=?
      WHERE id=? AND revision=? AND status='running' RETURNING *`)
      .get(status, JSON.stringify(payload), errorCode, Date.now(), row.id, row.revision)
    if (saved) auditRun(ws, status, saved, { errorCode, turnId: saved.turn_id })
    return saved || readRun(ws, row.case_id, row.id)
  })
}

export const turnTarget = (row) => '/v1/threads/' + encodeURIComponent(row.thread_id) + '/turns/' + encodeURIComponent(row.turn_id)
export const bizRequest = (ws, path, body, signal) => businessRequest(path, body, ws.access.state().headers, signal)

export function listRuns(ws, { caseId, cursor, limit = 30 }) {
  const n = Number(limit)
  if (!Number.isSafeInteger(n) || n < 1 || n > 100) reject('invalid_limit', '每页可读 1 至 100 项')
  const after = cursor ? (({ created_at, id }) => [created_at, id])(readRun(ws, caseId, cursor)) : [-1, '']
  const rows = ws.db.prepare(`SELECT * FROM case_analysis_runs WHERE case_id=? AND kind!='evidence_read'
    AND (created_at,id)>(?,?) ORDER BY created_at,id LIMIT ?`).all(caseId, ...after, n + 1)
  return { items: rows.slice(0, n).map(viewRun), nextCursor: rows.length > n ? rows[n - 1].id : null }
}

export function prepareRun(ws, caseId, kind, refs, payload = {}, adoptedIssues) {
  return writeSavepoint(ws.db, () => {
    if (adoptedIssues) {
      const affected = retireUnconfirmed(ws.db, caseId, adoptedIssues)
      for (const id of affected) auditRun(ws, 'stale_source', readRun(ws, caseId, id), { reason: '争点已取消确认' })
      if (refs.issueIds?.some((id) => !adoptedIssues.includes(id))) reject('analysis_issue_unconfirmed', '所选争点已不在采纳版本', 409)
    }
    const key = inputKeyOf(refs), now = Date.now(), id = randomUUID()
    const inserted = ws.db.prepare(`INSERT INTO case_analysis_runs
      (id,case_id,kind,input_key,input_refs_json,payload_json,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(case_id,kind,input_key) DO NOTHING`)
      .run(id, caseId, kind, key, key, JSON.stringify(payload), kind === 'local_tidy' ? 'completed' : 'prepared', now, now)
    const row = ws.db.prepare('SELECT * FROM case_analysis_runs WHERE case_id=? AND kind=? AND input_key=?').get(caseId, kind, key)
    if (inserted.changes) auditRun(ws, 'prepare', row)
    return { run: viewRun(row), existing: !inserted.changes }
  })
}

export async function readMaterial(ws, caseId, id, signal) {
  const file = ws.evidenceStore.get(id)
  if (!file || file.caseId !== caseId) return null
  if (!file.sha256 || await sourceDigest(ws.evPaths, file, signal) !== file.sha256) return { id, unverified: true }
  const pages = sourcePages(ws.evidenceStore, ws.evPaths, file)
  const text = pages.map((p) => p.text).join('\f')
  return {
    id, name: file.name, text,
    version: { sha256: file.sha256, pages: pages.map((p) => p.revision), content: createHash('sha256').update(text).digest('hex') },
  }
}

export async function selectMaterials(ws, { caseId, materialIds, validation = 'provider', docId, docRevision }, signal) {
  if (!['provider', 'local'].includes(validation)) reject('invalid_validation', '请明确结构约束方式')
  const ids = materialIds ?? ws.evidenceStore.listByCase(caseId).map((f) => f.id)
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id)) reject('invalid_material', '材料编号无效')
  const materials = []
  for (const id of [...new Set(ids)].sort()) {
    const file = await readMaterial(ws, caseId, id, signal)
    if (!file) reject('analysis_material_missing', '未找到选定材料', 404)
    materials.push(file)
  }
  const unread = materials.filter((m) => !m.text?.trim()).map((m) => m.id)
  const refs = { workflowItem: 'material_review', materialIds: materials.map((m) => m.id), validation, materials: materials.map(({ id, version }) => ({ id, version })) }
  if (docId || docRevision != null) {
    const doc = await ws.comms.document(caseId, docId, docRevision)
    refs.docId = doc.id; refs.docRevision = doc.revision
  }
  return { refs, materials, unread }
}
