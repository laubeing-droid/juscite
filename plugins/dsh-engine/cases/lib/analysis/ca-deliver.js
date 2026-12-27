import { businessRequest } from '../../leads.js'
import { advanceRunVersion, auditRun, readRun, writeSavepoint } from './ca-core.js'
import { w06Error, w06Parse, w06RenderLegalMarkdown, w06Sha } from './ca-w06-schemas.js'
import { w06CaseId, w06StaleReasons } from './ca-w06-specs.js'

function parseExpectedRevisions(ids, raw) {
  const map = new Map()
  if (Array.isArray(raw)) ids.forEach((id, i) => { if (raw[i] !== undefined) map.set(id, Number(raw[i])) })
  else if (raw && typeof raw === 'object') for (const id of ids) if (raw[id] !== undefined) map.set(id, Number(raw[id]))
  else if (raw !== undefined && raw !== null && ids.length === 1) map.set(ids[0], Number(raw))
  return map
}

async function collectDeliverables(ws, caseId, ids) {
  const missing = [], valid = []
  for (const id of ids) {
    const row = ws.db.prepare('SELECT * FROM case_analysis_runs WHERE id=? AND case_id=?').get(id, caseId)
    if (!row) { missing.push({ runId: id, reason: 'not_found' }); continue }
    if (row.kind !== 'legal_analysis') { missing.push({ runId: id, reason: 'wrong_kind', kind: row.kind }); continue }
    if (!['completed'].includes(row.status)) { missing.push({ runId: id, reason: 'not_ready', status: row.status }); continue }
    const payload = w06Parse(row)
    const stale = await w06StaleReasons(ws, row)
    if (stale.length) { missing.push({ runId: id, reason: 'basis_stale', stale }); continue }
    valid.push({ row, payload })
  }
  const items = valid.map(({ row, payload }) => ({
    runId: row.id, revision: row.revision, issueTitle: payload.issue?.title || '', analysisBy: payload.analysisBy || 'model',
    unverified: Boolean(payload.unverified || (payload.unverifiedFlags || []).length), unverifiedFlags: payload.unverifiedFlags || [],
    adopted: Boolean(payload.adoption?.adoptedAt), adoption: payload.adoption || null,
  }))
  return { missing, valid, items }
}

function adoptDeliverables(ws, caseId, valid, expectedMap, title, actor) {
  const conflicts = []
  for (const { row, payload } of valid) {
    if (payload.adoption?.adoptedAt) continue
    const expected = expectedMap.get(row.id)
    if (expected !== undefined && expected !== row.revision) conflicts.push({ runId: row.id, submitted: expected, current: row.revision })
  }
  if (conflicts.length) throw w06Error('analysis_revision_conflict', '所选分析版本已被并发修改，请刷新后再确认交付', 409, { conflicts })
  const adoptedIds = [], skipped = [], adoptedAt = Date.now()
  writeSavepoint(ws.db, () => {
    for (const { row } of valid) {
      const fresh = readRun(ws, caseId, row.id), payload = w06Parse(fresh)
      if (payload.adoption?.adoptedAt) { skipped.push(fresh.id); continue }
      const expected = expectedMap.get(fresh.id)
      if (expected !== undefined && expected !== fresh.revision)
        throw w06Error('analysis_revision_conflict', '所选分析版本已被并发修改，请刷新后再确认交付', 409, { conflicts: [{ runId: fresh.id, submitted: expected, current: fresh.revision }] })
      const revision = advanceRunVersion(ws.db, fresh.id, fresh.revision)
      payload.adoption = { adoptedAt, adoptedBy: actor?.principalId || '', snapshotKey: `${fresh.id}:${revision}`, deliveryTitle: title, unverifiedFlags: payload.unverifiedFlags || [] }
      payload.adopted = true
      payload.updatedAt = adoptedAt
      ws.db.prepare('UPDATE case_analysis_runs SET payload_json=?,updated_at=? WHERE id=?').run(JSON.stringify(payload), adoptedAt, fresh.id)
      auditRun(ws, 'deliver_adopt', { ...fresh, revision }, { snapshotKey: payload.adoption.snapshotKey, title, actor: actor?.principalId || '' })
      adoptedIds.push(fresh.id)
    }
  })
  return { adoptedIds, skipped }
}

function buildDeliveryDocument(ws, caseId, valid, items, missing, title) {
  const scopeStatement = `所选范围声明：分析记录 ${valid.map(({ row }) => `${row.id}@v${w06Parse(readRun(ws, caseId, row.id)).revision}`).join('、')}；`
    + `未核项 ${items.filter((i) => i.unverified).map((i) => `${i.runId}:${(i.unverifiedFlags || []).join(',') || '待核'}`).join('；') || '无'}；`
    + `缺项 ${missing.map((m) => `${m.runId}(${m.reason})`).join('、') || '无'}（不要求全案齐备）`
  const sections = valid.map(({ row }) => {
    const payload = w06Parse(row)
    const rendered = typeof payload.rendered === 'string' && payload.rendered ? payload.rendered : w06RenderLegalMarkdown(payload)
    return `## ${payload.issue?.title || '争点分析'}\n\n来源：${row.id} v${payload.adoption?.snapshotKey?.split(':').pop() || readRun(ws, caseId, row.id).revision} · 分析者：${payload.analysisBy || 'model'}\n\n${rendered}`
  })
  return { scopeStatement, markdown: [`# 案件分析：${title}`, scopeStatement, ...sections].join('\n\n') }
}

async function runDeliveryExport(ws, { caseId, deliveryKey, token, title, author, markdown, valid, adoptedIds, missing, skipped, scopeStatement }) {
  const now = Date.now()
  ws.db.prepare(`INSERT INTO case_analysis_deliveries(token,case_id,delivery_key,status,title,filename,adopted_ids_json,report_text,document_json,error,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(delivery_key) DO UPDATE SET status='pending',report_text=excluded.report_text,error='',updated_at=excluded.updated_at`)
    .run(token, caseId, deliveryKey, 'pending', title, `案件分析-${title}.docx`, JSON.stringify(adoptedIds), markdown, '{}', '', now, now)
  const headers = ws.access.state()?.headers ?? {}
  let document = null, docError = null
  try {
    const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/review/revisions', { text: markdown, edits: [], author, filename: `案件分析-${title}.docx` }, headers, undefined)
    document = { filename: String(result.filename || `案件分析-${title}.docx`), path: String(result.path || ''), bytes: Number(result.bytes || 0), ...(typeof result.base64 === 'string' ? { base64: result.base64 } : {}), source: 'docs/review/revisions' }
  } catch (error) {
    if (error?.status === 400 && /所选修订无一可落痕|review_export_empty/.test(String(error?.message || ''))) {
      try {
        const fallback = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/research-export-word', { markdown, title }, headers, undefined)
        document = { filename: String(fallback.filename || `${title}.docx`), mimeType: String(fallback.mimeType || ''), ...(typeof fallback.contentBase64 === 'string' ? { base64: fallback.contentBase64 } : {}), source: 'docs/research-export-word' }
      } catch (fallbackError) { docError = fallbackError }
    } else docError = error
  }
  if (docError) {
    const code = docError.code || 'delivery_document_failed'
    ws.db.prepare("UPDATE case_analysis_deliveries SET status='failed',error=?,updated_at=? WHERE delivery_key=?").run(String(docError.message || code).slice(0, 500), Date.now(), deliveryKey)
    auditRun(ws, 'deliver_partial', { ...readRun(ws, caseId, valid[0].row.id), id: valid[0].row.id }, { title, retryToken: token, adoptedIds, missing: missing.length, errorCode: code })
    return { adopted: true, delivered: false, retryToken: token, missing, document: null, scope: scopeStatement, adoptedIds, skipped, error: { code, message: String(docError.message || 'DOCX 生成失败，可重试') } }
  }
  ws.db.prepare("UPDATE case_analysis_deliveries SET status='delivered',document_json=?,error='',updated_at=? WHERE delivery_key=?").run(JSON.stringify(document), Date.now(), deliveryKey)
  auditRun(ws, 'deliver_done', { ...readRun(ws, caseId, valid[0].row.id), id: valid[0].row.id }, { title, retryToken: token, adoptedIds, missing: missing.length, filename: document.filename })
  return { adopted: true, delivered: true, retryToken: token, missing, document, scope: scopeStatement, adoptedIds, skipped }
}

export async function deliverReport(ws, input, actor) {
  const caseId = await w06CaseId(ws, input, 'edit')
  const ids = Array.isArray(input.analysisRunIds) ? [...new Set(input.analysisRunIds.map((v) => String(v ?? '').trim()).filter(Boolean))] : []
  if (!ids.length) throw w06Error('invalid_request', '需要 analysisRunIds 所选分析集合', 400)
  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : '案件分析'
  const author = typeof input.author === 'string' && input.author.trim() ? input.author.trim() : (actor?.principalId || 'Juscite')
  const expectedMap = parseExpectedRevisions(ids, input.expectedRevisions)
  const { missing, valid, items } = await collectDeliverables(ws, caseId, ids)
  if (input.preview === true) {
    return { preview: true, caseId, title, items, missing, unverified: items.filter((i) => i.unverified).map((i) => ({ runId: i.runId, runId_revision: i.revision, unverifiedFlags: i.unverifiedFlags })) }
  }
  if (!valid.length) throw w06Error('analysis_set_empty', '所选分析集合全部缺项或未就绪，无法交付', 409, { missing })
  const { adoptedIds, skipped } = adoptDeliverables(ws, caseId, valid, expectedMap, title, actor)
  const { scopeStatement, markdown } = buildDeliveryDocument(ws, caseId, valid, items, missing, title)
  const deliveryKey = w06Sha({ caseId, title, ids: [...ids].sort() })
  const token = `deliver-${deliveryKey.slice(0, 16)}`
  const existingDelivery = ws.db.prepare('SELECT * FROM case_analysis_deliveries WHERE delivery_key=?').get(deliveryKey)
  if (existingDelivery && existingDelivery.status === 'delivered') {
    return { adopted: true, delivered: true, retryToken: existingDelivery.token, reused: true, missing, document: JSON.parse(existingDelivery.document_json || '{}'), scope: scopeStatement, adoptedIds: JSON.parse(existingDelivery.adopted_ids_json || '[]'), skipped }
  }
  if (ws.w06DeliverInFlight.has(deliveryKey)) return ws.w06DeliverInFlight.get(deliveryKey)
  const task = runDeliveryExport(ws, { caseId, deliveryKey, token, title, author, markdown, valid, adoptedIds, missing, skipped, scopeStatement })
  ws.w06DeliverInFlight.set(deliveryKey, task)
  try { return await task } finally { ws.w06DeliverInFlight.delete(deliveryKey) }
}
