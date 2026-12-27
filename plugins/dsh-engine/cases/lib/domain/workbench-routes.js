/**
 * 案件工作台 HTTP 路由挂载（/api/juscite-cases/workbench/*）。
 */
import { apiError, invalid, missing, jsonResponse, parseJsonSafe, queryOf, trimStr } from '../shared.js'
import { createCaseFiles } from '../../case-files.js'
import { resolveCaseStatus } from '../../case-status.js'
import { PROCEDURES, caseBelongsToWorkspace, requireCalendarDate, today, caseFilters, workflowDocsAndDates } from './workbench-schema.js'
import { createCaseWorkbench } from './workbench-service.js'
import {
  syncClosureFee, handleAttention, handleClosurePreflight, handleLinks,
  handleFreshness, handleNodeAdjust, handleNodeTask, handleNodeState, handleClosureFee,
} from './workbench-ops.js'

function handleResearchGate(service, request) {
  const row = service.detail(queryOf(request).get('id') || '').case
  const missingFields = []
  if (!trimStr(row.opposing_counsel_name)) missingFields.push('对方代理律师姓名')
  if (!trimStr(row.opposing_counsel_firm)) missingFields.push('对方律所')
  if (trimStr(row.opposing_company_name) && !trimStr(row.opposing_company_uscc)) missingFields.push('统一社会信用代码')
  return {
    ok: missingFields.length === 0, caseId: row.id, missing: missingFields,
    opponentResearchReady: Boolean(trimStr(row.opposing_counsel_name) && trimStr(row.opposing_counsel_firm)),
    companyDisambiguationReady: !trimStr(row.opposing_company_name) || Boolean(trimStr(row.opposing_company_uscc)),
  }
}

function handleWorkflowSuggest({ cases, evidenceStore }, request) {
  const q = queryOf(request), id = q.get('id') || '', asOf = q.get('asOf') || undefined
  const row = cases.get(id)
  if (!row) throw missing('案件不存在')
  const { docs, keyDates } = workflowDocsAndDates(cases, evidenceStore, id)
  const resolved = resolveCaseStatus(row, docs, keyDates, asOf ? { today: asOf } : {})
  cases.db.prepare('UPDATE cases SET workflow_inferred_json = ? WHERE id = ?').run(JSON.stringify(resolved.inferred), id)
  return { ok: true, caseId: id, ...resolved }
}

function handleCourtsSelect(cases) {
  if (!cases.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='courts'").get()) return { courts: [] }
  const rows = cases.db.prepare('SELECT id, name, level, court_kind FROM courts WHERE deactivated = 0 ORDER BY name ASC, id ASC').all()
  return { courts: rows.map((r) => ({ id: r.id, name: r.name, level: r.level, kind: r.court_kind })) }
}

function handleCasesList(service, request) {
  const q = queryOf(request), lifecycleRaw = q.get('lifecycle') || ''
  if (lifecycleRaw && !['active', 'archived', 'trash'].includes(lifecycleRaw)) throw invalid('lifecycle 仅支持 active/archived/trash')
  const workspaceId = q.get('workspaceId') || ''
  const applied = {
    ...caseFilters(q), ...(lifecycleRaw ? { lifecycle: lifecycleRaw } : {}), ...(workspaceId ? { workspaceId } : {}),
    ...(q.has('day') ? { day: requireCalendarDate(q.get('day'), '日报日期') } : {}),
    sort: q.get('sort') === 'created' ? 'created' : 'updated', order: q.get('order') === 'asc' ? 'asc' : 'desc',
    dueWindow: ['overdue', 'today', 'next7', 'none', 'all'].includes(q.get('dueWindow')) ? q.get('dueWindow') : '',
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get('month')) ? q.get('month') : '',
    monthField: ['opened', 'closed'].includes(q.get('monthField')) ? q.get('monthField') : '',
    asOf: requireCalendarDate(q.get('asOf') || today(), '汇总日期'),
  }
  const limitRaw = q.get('limit')
  if (limitRaw !== null) {
    const limitNumber = Number(limitRaw)
    if (!Number.isFinite(limitNumber) || limitNumber < 1) throw invalid('分页参数 limit 须为正整数')
    const limit = Math.min(Math.floor(limitNumber), 200), offsetNumber = Number(q.get('offset') ?? '0')
    const offset = Number.isFinite(offsetNumber) && Number.isInteger(offsetNumber) && offsetNumber >= 0 ? offsetNumber : 0
    const all = service.list({ ...applied, query: applied.q })
    return { cases: all.slice(offset, offset + limit), total: all.length, offset, limit }
  }
  const pageRaw = q.get('page'), pageSizeRaw = q.get('pageSize')
  let page, pageSize
  if (pageRaw !== null || pageSizeRaw !== null) {
    page = Number(pageRaw ?? '1'); pageSize = Number(pageSizeRaw ?? '20')
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) {
      throw invalid('分页参数 page/pageSize 必须为正整数（pageSize 1..500）')
    }
  }
  const result = service.list({ ...applied, query: applied.q, ...(page !== undefined ? { page, pageSize } : {}) })
  return Array.isArray(result)
    ? { cases: result, count: result.length, applied }
    : { cases: result.cases, count: result.cases.length, total: result.total, page: result.page, pageSize: result.pageSize, applied }
}

async function handleSaveCase(deps, request, signal) {
  const requestHeaders = deps.headers(), input = await request.json()
  const previous = !input?.id ? null : deps.cases.get(input.id)
  const result = deps.service.save(input)
  if (input?.id && previous && previous.case_status !== 'closed' && input.case_status === 'closed' && typeof deps.caseFiles?.buildCloseCaseArchive === 'function') {
    try { result.closeArchive = deps.caseFiles.buildCloseCaseArchive(result.case.id) }
    catch (error) { result.closeArchiveError = error?.message ?? String(error) }
  }
  if (['closed', 'archived'].includes(result.case.case_status) && result.case.closed_on) {
    const synced = await syncClosureFee(deps, result.case.id, requestHeaders, signal)
    if (result.closeArchive !== undefined) synced.closeArchive = result.closeArchive
    if (result.closeArchiveError !== undefined) synced.closeArchiveError = result.closeArchiveError
    return synced
  }
  return result
}

function handleMatterContext(cases, request) {
  const caseId = trimStr(queryOf(request).get('caseId'))
  if (!caseId) throw invalid('请指定 caseId')
  const row = cases.get(caseId)
  if (!row) throw missing('案件不存在')
  const context = parseJsonSafe(row.context_json || '{}', {}) ?? {}
  const lastAudit = cases.db.prepare("SELECT payload_json, created_at FROM audit_events WHERE subject = ? AND kind IN ('case.workbench.create','case.workbench.update') ORDER BY created_at DESC LIMIT 1").get(row.id)
  const p = lastAudit ? parseJsonSafe(lastAudit.payload_json || '{}', null) : null
  const lastReview = p ? {
    decisionState: p.decisionState || (p.professionalReview ? 'cleared' : 'pending'),
    bypassReason: p.bypassReason || p.reviewReason || '', reviewedAt: lastAudit.created_at,
  } : null
  return { caseId: row.id, context, contextRevision: Number(row.context_revision ?? 0), caseRevision: Number(row.revision ?? 1), conflict: { lastReview } }
}

async function handleNoteSource({ cases, service }, request) {
  const input = await request.json()
  if (typeof input?.caseId !== 'string' || typeof input?.noteId !== 'string') throw invalid('请指定案件与笔记')
  service.detail(input.caseId)
  const row = cases.db.prepare('SELECT * FROM notes WHERE id=?').get(input.noteId)
  if (!row) throw missing('笔记不存在')
  if (row.case_id !== input.caseId) throw invalid('笔记不属于当前案件')
  if (!input.sourceRef || typeof input.sourceRef !== 'object' || typeof input.sourceRef.materialId !== 'string') throw invalid('原材料定位须为 {materialId, page, revision}')
  cases.db.prepare('UPDATE notes SET source_json=?, base_revision=? WHERE id=?').run(
    JSON.stringify(input.sourceRef), Number.isSafeInteger(input.sourceRef.revision) ? input.sourceRef.revision : row.base_revision, row.id,
  )
  const stored = JSON.parse(cases.db.prepare('SELECT source_json FROM notes WHERE id=?').get(row.id).source_json)
  return { ...service.detail(input.caseId), noteSource: { noteId: row.id, sourceRef: stored } }
}

async function handleLifecycleAction({ cases, service }, method, request) {
  const input = (await request.json()) ?? {}
  if (typeof input.id !== 'string' || !input.id.trim()) throw invalid('请指定案件 id')
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw invalid('请携带案件 expectedRevision 正整数')
  const updated = cases[method](input.id, input.expectedRevision, method === 'trashCase' ? { retentionDays: input.retentionDays } : undefined)
  if (!updated) throw missing('案件不存在')
  return service.detail(input.id)
}

async function handlePresentedList(cases, presentations, request) {
  const q = queryOf(request), caseId = q.get('caseId') ?? ''
  if (!caseId.trim()) throw invalid('请指定案件')
  if (cases.access?.team) await cases.access.must(caseId, 'view')
  return presentations.list(caseId, { includeRettracted: q.get('includeRettracted') !== '0' })
}

async function handleRetractEvidence(presentations, request) {
  const input = (await request.json()) ?? {}
  if (typeof input?.id !== 'string' || !input.id) throw invalid('请指定呈示记录 ID')
  return presentations.retract(input.id, { caseId: typeof input.caseId === 'string' ? input.caseId : undefined, actor: input.actor })
}

function registerWorkbenchRoute(ctx, state, cases, path, methods, handler) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/workbench${path}`, methods, requestBody: 'buffered',
    fetch(request) {
      const controller = new AbortController()
      state.controllers.add(controller)
      const action = (async () => {
        try {
          if (state.closing) throw apiError('case_closing', '案件服务正在退出', 503)
          if (request.signal.aborted) throw invalid('操作已取消，未继续写入')
          const signal = AbortSignal.any([request.signal, controller.signal])
          return jsonResponse(await cases.access.route(`/workbench${path}`, request, () => handler(request, signal)))
        } catch (error) {
          return jsonResponse({ code: error.code || 'internal_error', message: error.message, ...(error.extra || {}) }, error instanceof SyntaxError ? 400 : error.status || 500)
        }
      })()
      state.requests.add(action)
      action.finally(() => { state.requests.delete(action); state.controllers.delete(controller) })
      return action
    },
  }))
}

export function mountCaseWorkbench(ctx, { cases, clients, caseFiles, evidenceStore }) {
  const service = createCaseWorkbench(cases, clients, { evidenceStore })
  const presentations = createCaseFiles({ cases })
  const state = { requests: new Set(), controllers: new Set(), closing: false }
  const headers = () => ({ ...(ctx.connection.requestHeaders?.() ?? {}) })
  const deps = { cases, clients, caseFiles, evidenceStore, service, headers }
  const routes = [
    ['/research-gate', ['GET', 'HEAD'], (req) => handleResearchGate(service, req)],
    ['/workflow-suggest', ['GET', 'HEAD'], (req) => handleWorkflowSuggest(deps, req)],
    ['/meta', ['GET', 'HEAD'], () => ({ procedures: PROCEDURES, nodesAreWorkChecklist: true, automaticLegalDeadlines: false })],
    ['/courts-select', ['GET', 'HEAD'], () => handleCourtsSelect(cases)],
    ['/cases', ['GET', 'HEAD'], (req) => handleCasesList(service, req)],
    ['/case', ['GET', 'HEAD'], (req) => { const q = queryOf(req), id = q.get('id'); if (q.get('workspaceId') && !caseBelongsToWorkspace(cases.db, id, q.get('workspaceId'))) throw missing('案件不在指定工作区'); return service.detail(id) }],
    ['/relocate', ['POST'], async (req) => service.relocateWorkspace((await req.json()) ?? {})],
    ['/attention', ['GET', 'HEAD'], (req, sig) => handleAttention(deps, req, sig)],
    ['/closure-preflight', ['GET', 'HEAD'], (req, sig) => handleClosurePreflight(deps, req, sig)],
    ['/links', ['GET', 'HEAD'], (req, sig) => handleLinks(deps, req, sig)],
    ['/freshness', ['GET', 'HEAD'], (req, sig) => handleFreshness(deps, req, sig)],
    ['/node', ['POST'], (req) => handleNodeAdjust(deps, req)],
    ['/node-task', ['POST'], (req, sig) => handleNodeTask(deps, req, sig)],
    ['/node-state', ['POST'], (req, sig) => handleNodeState(deps, req, sig)],
    ['/save', ['POST'], (req, sig) => handleSaveCase(deps, req, sig)],
    ['/matter-context', ['GET', 'HEAD'], (req) => handleMatterContext(cases, req)],
    ['/archive', ['POST'], (req) => handleLifecycleAction(deps, 'archiveCase', req)],
    ['/trash', ['POST'], (req) => handleLifecycleAction(deps, 'trashCase', req)],
    ['/restore', ['POST'], (req) => handleLifecycleAction(deps, 'restoreCase', req)],
    ['/purge', ['POST'], async (req) => { const input = (await req.json()) ?? {}; if (typeof input.id !== 'string' || !input.id.trim()) throw invalid('请指定案件 id'); return cases.purgeCase(input.id, { confirm: input.confirm === true }) }],
    ['/calendar-coverage', ['GET', 'HEAD'], (req, sig) => service.calendarCoverage((queryOf(req).get('caseIds') || '').split(',').map((v) => v.trim()).filter(Boolean), headers(), sig)],
    ['/note-source', ['POST'], (req) => handleNoteSource(deps, req)],
    ['/closure-fee', ['GET', 'HEAD', 'POST'], (req, sig) => handleClosureFee(deps, req, sig)],
    ['/evidence/present', ['POST'], async (req) => presentations.presentCaseEvidence((await req.json()) ?? {})],
    ['/evidence/presented', ['GET', 'HEAD'], (req) => handlePresentedList(cases, presentations, req)],
    ['/evidence/retract', ['POST'], (req) => handleRetractEvidence(presentations, req)],
  ]
  for (const [path, methods, handler] of routes) registerWorkbenchRoute(ctx, state, cases, path, methods, handler)
  ctx.effect(() => async () => { state.closing = true; for (const c of state.controllers) c.abort(); await Promise.all([...state.requests]) })
  return service
}
