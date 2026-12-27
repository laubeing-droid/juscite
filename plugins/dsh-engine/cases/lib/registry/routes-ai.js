/** Contract recognition, AI requests/review, and analysis overview/events/publish/workspace routes. */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { NamedApiError } from '../shared.js'
import { businessRequest } from '../../leads.js'
import { resolveContractSource } from './helpers.js'
import { AI_REQUEST_KINDS_SQL, analysisAiRuns, parsePagingOffset, parsePositiveLimit, runStale } from './analysis-read.js'

const CONTRACT_WORKSPACE = '/v1/dsh/plugin-api/api/juscite-workspace/intake'
const contractRowView = (row) => ({
  id: row.id, caseId: row.case_id, requestId: row.request_id, sourcePath: row.source_path,
  sourceSha256: row.source_sha256, sourceRevision: row.source_revision,
  partyName: row.party_name, parties: JSON.parse(row.parties_json || '[]'), signedOn: row.signed_on,
  amountCents: row.amount_cents, currency: row.currency, subject: row.subject,
  fields: JSON.parse(row.fields_json || '{}'), sourceRefs: JSON.parse(row.source_refs_json || '[]'),
  createdAt: row.created_at, updatedAt: row.updated_at,
})

function contractError(error, fallbackStatus = 502, fallbackCode = 'contract_recognition_failed') {
  const message = error instanceof Error ? error.message : String(error)
  const reported = error?.code && error.code !== 'dependency_unavailable' ? error.code : (/^(?:intake|access|contract)_[a-z_]+$/.test(message) ? message : error?.code || fallbackCode)
  return new NamedApiError(reported, message || '合同识别失败', Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : fallbackStatus)
}

async function pollIntakeJob(ws, jobId, signal, onFail) {
  for (let i = 0; i < 3600; i++) {
    signal.throwIfAborted()
    const current = (await ws('/jobs?id=' + encodeURIComponent(jobId))).job
    if (current.status === 'completed') return current
    if (current.status === 'failed') onFail(current)
    if (current.status === 'cancelled') throw new NamedApiError('intake_cancelled', '合同识别已取消，未写案', 409)
    await new Promise((r) => setTimeout(r, 100))
  }
  return null
}

async function handleRecognizeContract(req, { ctx, cases, access, readBody, requireCase }) {
  const b = await readBody(req)
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new NamedApiError('validation_error', '合同识别需要 JSON 对象')
  const filePath = resolveContractSource(b.filePath), mode = b.mode === undefined ? 'model' : b.mode
  if (!['model', 'smart', 'offline'].includes(mode)) throw new NamedApiError('validation_error', '合同识别模式仅支持 model | smart | offline')
  let caseId = ''
  if (b.caseId !== undefined) {
    if (typeof b.caseId !== 'string' || !b.caseId) throw new NamedApiError('validation_error', 'caseId 须为案件编号字符串')
    caseId = requireCase(b.caseId); if (access.team) await access.must(caseId, 'edit')
  }
  const row = cases.createAiRequest('recognizeContract', { targetPath: filePath, ...(caseId ? { caseId } : {}) })
  const ws = (p, body) => businessRequest(CONTRACT_WORKSPACE + p, body, { ...(ctx.connection.requestHeaders?.() ?? req.headers) }, req.signal)
  const mark = (status, code, res) => cases.db.prepare('UPDATE case_ai_requests SET status = ?, error_code = ?, result = ?, updated_at = ? WHERE id = ?').run(status, code ?? null, res == null ? null : JSON.stringify(res), Date.now(), row.id)
  let bytes
  try { bytes = readFileSync(filePath) } catch { mark('failed', 'contract_read_failed', { message: '合同文件不可读取' }); throw new NamedApiError('validation_error', '委托合同文件不可读取') }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  mark('running', null, null)
  try {
    const docJob = (await ws('/document-text', { name: basename(filePath), dataBase64: bytes.toString('base64') })).job
    if (!docJob?.id) throw new NamedApiError('contract_document_unreadable', '合同文档解析未返回作业编号', 502)
    const docDone = await pollIntakeJob(ws, docJob.id, req.signal, (cur) => { throw new NamedApiError(/^intake_/.test(String(cur.error?.code)) ? cur.error.code : 'contract_document_unreadable', cur.error?.message || '合同原文解析失败', 422) })
    const sourceText = docDone?.result?.sourceText ?? '', documentInfo = docDone?.result?.document ?? null
    if (!sourceText.trim()) throw new NamedApiError('contract_document_empty', '合同没有可读文字，未识别', 422)
    const recJob = (await ws('/recognize', { mode, target: 'contract', text: sourceText, auxiliaryNames: false })).job
    if (!recJob?.id) throw new NamedApiError('contract_model_unavailable', '合同识别作业未创建', 502)
    const finished = await pollIntakeJob(ws, recJob.id, req.signal, (cur) => { throw new NamedApiError(cur.error?.code || 'contract_recognition_failed', cur.error?.message || '合同识别失败', cur.error?.code === 'intake_model_result_invalid' ? 422 : 502) })
    if (!finished) throw new NamedApiError('intake_model_timeout', '合同识别超时，未写案', 504)
    const draft = finished.result?.draft ?? {}, recognition = finished.result?.recognition ?? {}, sourceRefs = Array.isArray(draft.sourceRefs) ? draft.sourceRefs : []
    const fields = ['party_name', 'signed_on', 'amount_cents', 'currency', 'subject'].map((f) => ({ field: f, value: draft[f] ?? '', state: draft[f] ? 'pending' : 'unknown', sourceRefs: sourceRefs.filter((r) => r.field === f || (f === 'party_name' && r.field === 'parties')) }))
    const payload = { draft: { ...draft, fields, pending: fields.filter((f) => !f.value).map((f) => f.field), sourceRefs }, recognition, source: { path: filePath, name: basename(filePath), bytes: bytes.length, sha256, document: documentInfo }, note: finished.result?.note || '', degraded: finished.result?.degraded === true, ...(finished.result?.degraded ? { degradation: { code: recognition.degradedReason || 'intake_model_unconfigured' } } : {}) }
    mark('done', null, payload); cases.appendAudit('contract.recognize', row.id, { caseId, path: filePath, sha256, used: recognition.used || '', degraded: payload.degraded })
    return { ok: true, requestId: row.id, ...payload }
  } catch (error) {
    const aborted = req.signal.aborted || error?.code === 'intake_cancelled' || error?.name === 'AbortError'
    mark(aborted ? 'aborted' : 'failed', aborted ? 'cancelled' : (error?.code || 'contract_recognition_failed'), { message: error instanceof Error ? error.message : String(error) })
    if (aborted) throw new NamedApiError('intake_cancelled', '合同识别已取消，未写案', 409, { requestId: row.id })
    const failure = contractError(error, error instanceof NamedApiError ? error.status || 502 : 502)
    throw new NamedApiError(failure.code, failure.message, failure.status, { ...(failure.extra || {}), requestId: row.id })
  }
}

function parseSelectedContractValues(b, result) {
  const draftFields = Array.isArray(result.draft.fields) ? result.draft.fields : [], selected = new Map()
  if (Array.isArray(b.fields)) {
    for (const item of b.fields) {
      if (typeof item === 'string') { const f = draftFields.find((x) => x.field === item); if (!f) throw new NamedApiError('validation_error', `未知合同字段：${item}`); selected.set(item, f.value) }
      else if (item && typeof item === 'object' && typeof item.field === 'string') {
        if (!draftFields.find((x) => x.field === item.field) && item.field !== 'parties') throw new NamedApiError('validation_error', `未知合同字段：${item.field}`)
        selected.set(item.field, typeof item.value === 'string' ? item.value : (draftFields.find((x) => x.field === item.field)?.value ?? ''))
      } else throw new NamedApiError('validation_error', 'fields 须为字段名或 {field,value} 数组')
    }
  } else for (const f of draftFields) if (f.value) selected.set(f.field, f.value)
  if (!selected.size) throw new NamedApiError('validation_error', '没有可应用的合同字段')
  const allowed = ['party_name', 'signed_on', 'amount_cents', 'currency', 'subject', 'parties'], values = {}
  for (const key of selected.keys()) if (!allowed.includes(key)) throw new NamedApiError('validation_error', `未知合同字段：${key}`)
  if (selected.has('party_name')) values.party_name = String(selected.get('party_name') || '').trim().slice(0, 500)
  if (selected.has('signed_on')) {
    const v = String(selected.get('signed_on') || '').trim()
    if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v + 'T00:00:00Z')) || new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) !== v)) throw new NamedApiError('validation_error', '签订日期须为有效 YYYY-MM-DD')
    values.signed_on = v
  }
  if (selected.has('amount_cents')) { const v = String(selected.get('amount_cents') || '').trim(); if (v && !/^\d+$/.test(v)) throw new NamedApiError('validation_error', '合同价款须为整数分字符串'); values.amount_cents = v }
  if (selected.has('currency')) { const v = String(selected.get('currency') || '').trim().toUpperCase(); if (v && !['CNY', 'USD', 'HKD', 'EUR', 'GBP', 'JPY'].includes(v)) throw new NamedApiError('validation_error', '币种不在允许清单'); values.currency = v }
  if (selected.has('subject')) values.subject = String(selected.get('subject') || '').trim().slice(0, 500)
  if (selected.has('parties')) values.parties = Array.isArray(selected.get('parties')) ? selected.get('parties') : (result.draft.parties || [])
  else if (selected.has('party_name') && Array.isArray(result.draft.parties)) values.parties = result.draft.parties
  return values
}

async function handleRecognizeContractApply(req, { cases, access, readBody, requireCase, getContractWorkbench }) {
  const b = await readBody(req)
  if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.caseId !== 'string') throw new NamedApiError('validation_error', '合同字段应用需要 caseId 对象')
  if (b.confirm !== true) throw new NamedApiError('validation_error', '请逐项复核并确认后再应用合同字段')
  const caseId = requireCase(b.caseId); if (access.team) await access.must(caseId, 'edit')
  if (typeof b.requestId !== 'string' || !b.requestId) throw new NamedApiError('validation_error', '需要识别请求 requestId')
  const aiRow = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ? AND kind = ?').get(b.requestId, 'recognizeContract')
  if (!aiRow) throw new NamedApiError('not_found', '合同识别请求不存在', 404)
  if (aiRow.status === 'aborted' || aiRow.status === 'failed') throw new NamedApiError('contract_request_cancelled', '该合同识别已取消或失败，不能应用', 409)
  const result = aiRow.result ? JSON.parse(aiRow.result) : null
  if (!result?.draft) throw new NamedApiError('contract_draft_missing', '合同识别未产出待确认草稿', 409)
  if (result.applied && result.appliedCaseId && result.appliedCaseId !== caseId) throw new NamedApiError('conflict', '该识别结果已应用于其他案件', 409)
  const values = parseSelectedContractValues(b, result), source = result.source || {}
  let sha256 = source.sha256 || ''
  if (!sha256) { try { sha256 = createHash('sha256').update(readFileSync(source.path || aiRow.target_path)).digest('hex') } catch {} }
  if (!sha256) throw new NamedApiError('contract_source_missing', '合同原件版本不可定位', 409)
  const sourceRevision = source.revision || sha256.slice(0, 16)
  const existing = cases.db.prepare('SELECT * FROM case_contract_terms WHERE case_id = ? AND source_sha256 = ?').get(caseId, sha256)
  const output = cases.mutateCase(caseId, b.expectedRevision, () => {
    const prior = existing ? { party_name: existing.party_name, signed_on: existing.signed_on, amount_cents: existing.amount_cents, currency: existing.currency, subject: existing.subject, parties: JSON.parse(existing.parties_json || '[]') } : {}
    const next = {}, applied = [], skipped = []
    for (const [f, v] of Object.entries(values)) {
      const empty = f === 'parties' ? !Array.isArray(prior.parties) || !prior.parties.length : !prior[f]
      if (!empty && b.override !== true) { skipped.push({ field: f, reason: '已有内容' }); continue }
      next[f] = v; applied.push(f)
    }
    if (!Object.keys(next).length) return { applied, skipped, term: existing ? contractRowView(existing) : null }
    const merged = { ...prior, ...next }, fieldsJson = { ...(existing ? JSON.parse(existing.fields_json || '{}') : {}), ...next }, now = Date.now()
    const termId = existing ? existing.id : 'term_' + randomUUID()
    if (existing) cases.db.prepare(`UPDATE case_contract_terms SET request_id=?, source_path=?, source_revision=?, party_name=?, parties_json=?, signed_on=?, amount_cents=?, currency=?, subject=?, fields_json=?, source_refs_json=?, updated_at=? WHERE id=?`).run(aiRow.id, source.path || aiRow.target_path || '', sourceRevision, merged.party_name || '', JSON.stringify(merged.parties || []), merged.signed_on || '', merged.amount_cents || '', merged.currency || '', merged.subject || '', JSON.stringify(fieldsJson), JSON.stringify(result.draft.sourceRefs || []), now, termId)
    else cases.db.prepare(`INSERT INTO case_contract_terms (id, case_id, request_id, source_path, source_sha256, source_revision, party_name, parties_json, signed_on, amount_cents, currency, subject, fields_json, source_refs_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(termId, caseId, aiRow.id, source.path || aiRow.target_path || '', sha256, sourceRevision, merged.party_name || '', JSON.stringify(merged.parties || []), merged.signed_on || '', merged.amount_cents || '', merged.currency || '', merged.subject || '', JSON.stringify(fieldsJson), JSON.stringify(result.draft.sourceRefs || []), now, now)
    const cur = cases.get(caseId), wb = getContractWorkbench()
    if (b.confirmParty === true && next.party_name && cur && !String(cur.party || '').trim()) {
      if (typeof wb?.save !== 'function') throw new NamedApiError('dependency_unavailable', '当事人回写需要 workbench 公开写入口', 503)
      wb.save({ title: cur.title || '', party: next.party_name, opponent: cur.opponent || '', caseNo: cur.caseNo || '', owner: cur.owner || '', case_type: cur.case_type || '', cause: cur.cause || '', court: cur.court || '', our_role: cur.our_role || '', opened_on: cur.opened_on || '', closed_on: cur.closed_on || '', case_status: cur.case_status || 'draft', amount_cents: Number(cur.amount_cents || 0), agency_fee_cents: cur.agency_fee_cents ?? '', id: caseId, expectedRevision: cur.revision })
      cases.appendAudit('contract.party.adopt', caseId, { termId, partyName: next.party_name })
    }
    cases.db.prepare('UPDATE case_ai_requests SET result = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...result, applied: true, appliedCaseId: caseId, appliedAt: now, appliedFields: applied }), now, aiRow.id)
    cases.appendAudit('contract.terms.apply', caseId, { termId, requestId: aiRow.id, applied, skipped, sha256 })
    return { applied, skipped, term: contractRowView(cases.db.prepare('SELECT * FROM case_contract_terms WHERE id = ?').get(termId)) }
  })
  return { ok: true, ...output }
}

function analysisEventsPage(cases, caseId, limit, before) {
  const rows = before
    ? cases.db.prepare('SELECT * FROM audit_events WHERE subject = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT ?').all(caseId, before.createdAt, before.createdAt, before.id, limit + 1)
    : cases.db.prepare('SELECT * FROM audit_events WHERE subject = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(caseId, limit + 1)
  const hasMore = rows.length > limit
  const events = rows.slice(0, limit).map((row) => {
    let payload = null
    if (row.payload_json) { try { payload = JSON.parse(row.payload_json) } catch { payload = row.payload_json } }
    return { id: row.id, kind: row.kind, subject: row.subject, payload, createdAt: row.created_at, object: { kind: row.kind, subject: row.subject, payload } }
  })
  const last = events.at(-1)
  return { events, nextCursor: hasMore && last ? `${last.createdAt}:${last.id}` : null, hasMore }
}

function handleAnalysisWorkspace(req, { cases, deps, q, requireCase, evidenceByCase }) {
  const caseId = requireCase(q(req, 'caseId') ?? ''), allSections = ['case', 'parties', 'notes', 'evidence', 'runs', 'conflicts'], rawSection = q(req, 'section')
  let wanted = allSections
  if (rawSection !== null && rawSection !== '') {
    const list = String(rawSection).split(',').map((i) => i.trim()).filter(Boolean)
    if (!list.length || list.some((i) => !allSections.includes(i))) throw new NamedApiError('validation_error', `section 须为 ${allSections.join('/')} 之一`, 400)
    wanted = [...new Set(list)]
  }
  const limit = parsePositiveLimit(q(req, 'limit'), 20, 200), offset = parsePagingOffset(q(req, 'offset')), sections = {}
  const slice = (all) => ({ available: true, rows: all.slice(offset, offset + limit), total: all.length })
  for (const name of wanted) {
    try {
      if (name === 'case') { const row = cases.get(caseId); if (!row) throw new Error(`case not found: ${caseId}`); sections.case = { available: true, rows: offset === 0 ? [row] : [], total: 1 } }
      else if (name === 'parties') sections.parties = slice(cases.listParties(caseId))
      else if (name === 'notes') sections.notes = slice(cases.listNotes(caseId))
      else if (name === 'evidence') { if (!deps.evidenceStore) throw new Error('evidenceStore 未接入'); sections.evidence = slice(evidenceByCase(caseId)) }
      else if (name === 'runs') { const page = analysisAiRuns(cases, { caseId, limit, offset }); sections.runs = { available: true, rows: page.runs, total: page.total } }
      else if (name === 'conflicts') sections.conflicts = slice(cases.listConflictRowsRaw(caseId))
    } catch (e) { sections[name] = { available: false, reason: e instanceof Error ? e.message : String(e) } }
  }
  return { caseId, sections, scope: '分页取引用，不一次加载所有正文' }
}

function mountContractAndAiRequestRoutes(env) {
  const { cases, access, deps, regRoute, readBody, q, requireCase } = env
  regRoute('/recognize-contract', ['POST'], (req) => handleRecognizeContract(req, env))
  regRoute('/recognize-contract/apply', ['POST'], (req) => handleRecognizeContractApply(req, env))
  regRoute('/contract-terms', ['GET', 'HEAD'], async (req) => {
    const caseId = q(req, 'caseId') || ''; if (!caseId) throw new NamedApiError('validation_error', '需要 caseId')
    requireCase(caseId); if (access.team) await access.must(caseId, 'view')
    const rows = cases.db.prepare('SELECT * FROM case_contract_terms WHERE case_id = ? ORDER BY created_at, id').all(caseId)
    return { terms: rows.map(contractRowView), count: rows.length }
  })
  regRoute('/recognize-contract/cancel', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.requestId !== 'string' || !b.requestId) throw new NamedApiError('validation_error', '取消需要 requestId')
    const aiRow = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ? AND kind = ?').get(b.requestId, 'recognizeContract')
    if (!aiRow) throw new NamedApiError('not_found', '合同识别请求不存在', 404)
    if ((aiRow.result ? JSON.parse(aiRow.result) : null)?.applied) throw new NamedApiError('contract_already_applied', '合同识别结果已应用，不能取消', 409)
    cases.db.prepare("UPDATE case_ai_requests SET status = 'aborted', error_code = 'cancelled', updated_at = ? WHERE id = ?").run(Date.now(), aiRow.id)
    cases.appendAudit('contract.cancel', aiRow.id, { caseId: aiRow.case_id || '', previousStatus: aiRow.status })
    return { ok: true, requestId: aiRow.id, status: 'aborted', cancelled: true }
  })
  regRoute('/ai-requests', ['GET', 'HEAD'], async (req) => {
    const kind = q(req, 'kind') ?? undefined
    if (kind && !['autoFill', 'analyzeImportFolder', 'recognizeContract'].includes(kind)) throw new NamedApiError('validation_error', "ai-requests kind filter must be 'autoFill' | 'analyzeImportFolder' | 'recognizeContract'")
    const limit = q(req, 'limit'), caseId = q(req, 'caseId')
    const requests = cases.listAiRequests({ ...(kind ? { kind } : {}), ...(caseId ? { caseId } : {}), ...(limit !== null ? { limit: Number(limit) } : {}) })
    return { kinds: [{ kind: 'autoFill', channel: '#12 cases:autoFill', route: 'POST /autofill', bridgeWired: false }, { kind: 'analyzeImportFolder', channel: '#15 cases:analyzeImportFolder', route: 'POST /import/analyze', bridgeWired: false }, { kind: 'recognizeContract', channel: '#17 cases:recognizeContract', route: 'POST /recognize-contract', bridgeWired: true }], bridgePending: '其余通道执行面 = B5 M07 脱敏会话 + 批6 M12 评估已决不桥接 ai-continuations（原模块头注），待业主圈定批次（#17 已由 P07-W02 接真实合同识别面）', requests, count: requests.length }
  })
  regRoute('/ai-requests/review', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.requestId !== 'string' || !b.requestId.trim()) throw new NamedApiError('validation_error', 'AI复核需要 requestId')
    if (Number.isSafeInteger(b.expectedRevision)) {
      const current = cases.getAiRequest(b.requestId); if (!current) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
      if (current.status === 'reviewed') throw new NamedApiError('revision_conflict', '该产物已按当前版本复核归档，旧版本复核不能重放', 409)
      for (const item of Array.isArray(current.result?.inputs?.evidenceIds) ? current.result.inputs.evidenceIds : []) {
        if (!item || typeof item.id !== 'string' || !Number.isSafeInteger(item.revision)) continue
        const live = deps.evidenceStore?.db.prepare('SELECT revision FROM evidence_records WHERE id = ? AND deleted_at IS NULL').get(item.id)
        if (live && live.revision !== b.expectedRevision) throw new NamedApiError('revision_conflict', '输入材料已换版，请重新预览后再采纳', 409)
      }
    }
    return cases.recordAiReview(b)
  })
}

function mountAnalysisRoutes(env) {
  const { cases, deps, regRoute, readBody, q, requireCase, evidenceByCase } = env
  regRoute('/analysis/overview', ['GET', 'HEAD'], async (req) => {
    const id = requireCase(q(req, 'id') ?? ''), caseRow = cases.get(id)
    if (!caseRow) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    const partial = [], countOf = (n, fn) => { try { return fn() } catch { partial.push(n); return 0 } }
    const counts = { parties: countOf('parties', () => cases.listParties(id).length), stages: countOf('stages', () => cases.listStages(id).length), notes: countOf('notes', () => cases.listNotes(id).length), evidence: countOf('evidence', () => { if (!deps.evidenceStore) throw new Error('evidenceStore 未接入'); return evidenceByCase(id).length }), conflicts: countOf('conflicts', () => cases.listConflictRowsRaw(id).filter((r) => r.status !== 'resolved').length), runs: { pending: 0, reviewed: 0, bridge_missing: 0, failed: 0 } }
    try { for (const r of cases.db.prepare(`SELECT status, COUNT(*) AS n FROM case_ai_requests WHERE ${AI_REQUEST_KINDS_SQL} AND case_id = ? GROUP BY status`).all(id)) { const n = Number(r.n); if (r.status === 'pending' || r.status === 'reviewed' || r.status === 'bridge_missing') counts.runs[r.status] += n; else if (r.status === 'failed' || r.status === 'error') counts.runs.failed += n } } catch { partial.push('runs') }
    let latestRuns = [], latestEvents = []
    try { latestRuns = analysisAiRuns(cases, { caseId: id, limit: 5 }).runs } catch { partial.push('latest.runs') }
    try { latestEvents = analysisEventsPage(cases, id, 5, null).events } catch { partial.push('latest.events') }
    return { case: caseRow, counts, latest: { runs: latestRuns, events: latestEvents }, coverage: { partial }, scope: '总览是投影；未运行/待核/陈旧/失败分列，不以任务数冒充完成' }
  })
  regRoute('/analysis/events', ['GET', 'HEAD'], async (req) => {
    if (req.signal?.aborted) throw new NamedApiError('request_aborted', '请求已取消', 400)
    const raw = q(req, 'before')
    let before = null
    if (raw !== null && raw !== '') {
      const text = String(raw), sep = text.indexOf(':')
      if (sep <= 0 || sep !== text.lastIndexOf(':') || !/^\d+$/.test(text.slice(0, sep)) || !text.slice(sep + 1)) throw new NamedApiError('validation_error', 'before 游标格式无效（应为 created_at:id）', 400)
      before = { createdAt: Number(text.slice(0, sep)), id: text.slice(sep + 1) }
    }
    return analysisEventsPage(cases, requireCase(q(req, 'caseId') ?? ''), parsePositiveLimit(q(req, 'limit'), 50, 200), before)
  })
  regRoute('/analysis/publish', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new NamedApiError('validation_error', '发布需要对象请求体', 400)
    if (b.confirm !== true) throw new NamedApiError('validation_error', '发布须明确确认', 400)
    const caseId = requireCase(typeof b.caseId === 'string' ? b.caseId : ''), requestId = typeof b.requestId === 'string' ? b.requestId.trim() : ''
    if (!requestId) throw new NamedApiError('validation_error', '发布需要 requestId', 400)
    const rawRow = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(requestId), caseRow = cases.get(caseId)
    if (!rawRow || rawRow.case_id !== caseId) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
    if (!caseRow) throw new NamedApiError('not_found', `case not found: ${caseId}`, 404)
    let result = null; if (rawRow.result) { try { result = JSON.parse(rawRow.result) } catch {} }
    if (!result || typeof result !== 'object' || Array.isArray(result) || !result.decision) throw new NamedApiError('conflict', '该分析未经人工复核，不能发布为律师定稿', 409)
    if (runStale(caseRow, { result }).stale) throw new NamedApiError('conflict', '分析的输入基准已陈旧，请重跑后再发布', 409)
    const documentId = typeof b.documentId === 'string' ? b.documentId.trim() : ''
    return cases.mutateCase(caseId, b.expectedRevision, () => {
      const freshRaw = cases.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(requestId)
      if (!freshRaw) throw new NamedApiError('not_found', 'AI请求台账行不存在', 404)
      let fr = {}; try { const p = freshRaw.result ? JSON.parse(freshRaw.result) : null; if (p && typeof p === 'object' && !Array.isArray(p)) fr = p } catch {}
      fr.publish = { documentId, publishedAt: Date.now(), scope: '仅登记发布状态与文书引用；文稿版本/导出仍归文书域' }
      cases.db.prepare('UPDATE case_ai_requests SET result = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(fr), Date.now(), requestId)
      cases.appendAudit('analysis.publish', requestId, { caseId, documentId })
      return cases.getAiRequest(requestId)
    })
  })
  regRoute('/analysis/workspace', ['GET', 'HEAD'], (req) => handleAnalysisWorkspace(req, env))
}

export function mountRegistryAiAndAnalysisRoutes(env) {
  mountContractAndAiRequestRoutes(env)
  mountAnalysisRoutes(env)
}
