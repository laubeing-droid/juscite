import { randomUUID } from 'node:crypto'
import { NamedApiError, NO_STORE_HEADERS } from '../shared.js'
import {
  DIG_HINT_KINDS, P1_OPTIONAL_MODULES, P2_ENTERPRISE_CORE_ENDPOINTS, YUANDIAN_RISK_SYSTEM_PROMPT,
  looksLikeEnterprise, annualReportYears, extractTargetSubjects, computeNeedList,
  normalizeCaseNo, personCoverageNotice, buildDigHints, validateAssessmentOutput,
  buildCallPlan, renderP2Markdown,
} from './ei-yuandian-core.js'
import {
  ensureYuandianTables, sameOwner, computeOwnerSnapshot, loadP1, publishP1Atomic, publishDeep,
  createYuandianRun, saveYuandianRun, hydrateYuandianRun, fetchPaginatedEndpoint, getYuandianStatus,
} from './ei-yuandian-store.js'

async function runP1EnterpriseSubject({ subj, mcpCall, input, years, run, signal, warnings, candidatesNeedConfirm }) {
  let entityId = subj.entityId || input.confirmedEntityIds?.[subj.name] || null
  if (!entityId) {
    const searchRes = await mcpCall({ endpoint: 'search', subject: subj.name, page: 1 })
    const cands = Array.isArray(searchRes?.candidates) ? searchRes.candidates : (Array.isArray(searchRes?.data) ? searchRes.data : [])
    const searchCost = Number.isFinite(searchRes?.cost) ? searchRes.cost : 1
    run.callsUsed += 1; run.costTotal += searchCost
    run.usage.push({ endpoint: 'search', subject: subj.name, cost: searchCost, at: Date.now() })
    if (cands.length > 1) { candidatesNeedConfirm.push({ subject: subj.name, candidates: cands }); return }
    entityId = cands[0]?.id || subj.name
  }
  let aggPayload = null
  try {
    const aggRes = await mcpCall({ endpoint: 'aggregation', subject: subj.name, entityId, page: 1 })
    const aggCost = Number.isFinite(aggRes?.cost) ? aggRes.cost : 5
    run.callsUsed += 1; run.costTotal += aggCost
    run.usage.push({ endpoint: 'aggregation', subject: subj.name, cost: aggCost, at: Date.now() })
    aggPayload = aggRes
    run.pages.push({ subject: subj.name, entityId, endpoint: 'aggregation', page: 1, totalPages: 1, docId: aggRes?.docId || 'raw_agg', docRevision: aggRes?.docRevision ?? 1, records: [], data: aggRes?.data ?? null, at: Date.now() })
  } catch (err) {
    run.failures.push({ subject: subj.name, endpoint: 'aggregation', page: 1, error: err?.message || String(err), code: err?.code || 'aggregation_failed' })
  }
  const need = computeNeedList(aggPayload)
  for (const s of need.skipped) run.skipped.push({ subject: subj.name, ...s })
  warnings.push(...need.warnings)
  const endpoints = ['change_info', 'out_invest', ...years.map(y => `annual_report_${y}`), ...P1_OPTIONAL_MODULES.filter(mod => need.needs[mod])]
  for (const ep of endpoints) {
    const r = await fetchPaginatedEndpoint({ mcpCall, endpoint: ep, subject: subj.name, entityId, maxPages: input.maxPages || 10, run, signal })
    if (r.cancelled) { run.status = 'cancelled'; run.stopReason = 'cancelled'; return }
  }
}

async function finalizeP1Assessment({ db, caseId, owner, liveOwnerFn, llmSummarize, writer, run, personNotices, warnings, signal }) {
  if (typeof llmSummarize !== 'function') {
    run.status = 'failed'; run.stopReason = 'llm_summarize_unconfigured'; saveYuandianRun(db, run)
    throw new NamedApiError('llm_summarize_unconfigured', '被执行人调查研判模型通道未配置', 503)
  }
  const rawHints = await llmSummarize({
    stage: 'P1', caseId, systemPrompt: YUANDIAN_RISK_SYSTEM_PROMPT, owner,
    pages: run.pages, failures: run.failures, skipped: run.skipped, personNotices, warnings, signal,
  })
  const assessed = validateAssessmentOutput({
    report_md: typeof rawHints?.report_md === 'string' ? rawHints.report_md : '',
    dig_hints: rawHints?.dig_hints || [],
  })
  if (!assessed.ok) {
    run.status = 'failed'; run.stopReason = assessed.error; saveYuandianRun(db, run)
    throw new NamedApiError('p1_assessment_invalid', assessed.error, 400)
  }
  const published = await publishP1Atomic(db, caseId, owner, {
    reportMd: assessed.reportMd, digHints: assessed.digHints, rawPages: run.pages, writer, getCurrentOwner: liveOwnerFn,
  })
  Object.assign(run, {
    status: 'completed', stopReason: 'p1_complete', pendingHints: assessed.digHints,
    reportDocId: published.reportDocId, reportDocRevision: published.reportDocRevision,
    hintsDocId: published.hintsDocId, hintsDocRevision: published.hintsDocRevision,
  })
  saveYuandianRun(db, run)
  return {
    ok: true, status: 'completed', published: true, run, reportMd: assessed.reportMd,
    digHints: assessed.digHints, unknownHints: assessed.unknownHints, personNotices, warnings,
    disclaimer: '本报告含原件定位和未覆盖范围，不称全无风险；失败项不计为未发现。',
  }
}

/** P1 风险评估：聚合优先 + 多候选确认 + 分页 + 失败具名 + 原子发布绑定。 */
export async function runP1Assessment(deps, input = {}, signal = null) {
  const { db, mcpCall, llmSummarize = null, writer = null, getCurrentOwner = null } = deps
  ensureYuandianTables(db)
  const caseId = String(input.caseId ?? '').trim()
  if (!caseId) throw new NamedApiError('case_required', '缺少 caseId', 400)
  const owner = computeOwnerSnapshot(db, caseId, input)
  const liveOwnerFn = typeof getCurrentOwner === 'function' ? () => computeOwnerSnapshot(db, caseId, getCurrentOwner()) : () => owner
  const subjects = Array.isArray(input.subjects) && input.subjects.length
    ? input.subjects
    : extractTargetSubjects(input.partyContacts || [], owner.stance, input.representedParties || null)
  if (!subjects.length) throw new NamedApiError('subjects_required', '未选定被执行人主体', 400)
  const run = createYuandianRun({
    id: input.runId || `yd_p1_${randomUUID().slice(0, 8)}`, caseId, stage: 'P1', owner,
    maxDepth: 1, maxCalls: Number(input.maxCalls || 60),
  })
  const warnings = [], personNotices = [], years = annualReportYears(input.filedAt), candidatesNeedConfirm = []
  for (const subj of subjects) {
    if (signal?.aborted) { run.status = 'cancelled'; run.stopReason = 'cancelled'; break }
    if (subj.kind === 'person' || !looksLikeEnterprise(subj.name)) {
      personNotices.push(personCoverageNotice(subj))
      if (input.searchPersonByCaseName && typeof mcpCall === 'function')
        await fetchPaginatedEndpoint({ mcpCall, endpoint: 'qwal_search', subject: subj.name, entityId: subj.name, maxPages: 2, run, signal, matchLabel: 'suspected_homonym' })
      continue
    }
    await runP1EnterpriseSubject({ subj, mcpCall, input, years, run, signal, warnings, candidatesNeedConfirm })
    if (run.status === 'cancelled') break
  }
  if (candidatesNeedConfirm.length) {
    run.status = 'needs_confirmation'; run.stopReason = 'multiple_entity_candidates'; saveYuandianRun(db, run)
    return { ok: true, status: 'needs_confirmation', run, candidates: candidatesNeedConfirm, personNotices, warnings }
  }
  if (run.status === 'cancelled') {
    saveYuandianRun(db, run)
    return { ok: true, status: 'cancelled', run, personNotices, warnings, published: false }
  }
  return finalizeP1Assessment({ db, caseId, owner, liveOwnerFn, llmSummarize, writer, run, personNotices, warnings, signal })
}

function loadOrCreateDeepDiveRun(db, caseId, owner, bound, input) {
  const existing = input.runId ? hydrateYuandianRun(db.prepare('SELECT * FROM yuandian_runs WHERE id = ? AND case_id = ?').get(input.runId, caseId)) : null
  if (!existing) {
    return createYuandianRun({
      id: `yd_p2_${randomUUID().slice(0, 8)}`, caseId, stage: 'P2', owner,
      maxDepth: Number(input.maxDepth || 3), maxCalls: Number(input.maxCalls || 30),
      pendingHints: Array.isArray(bound.p1.digHints) ? [...bound.p1.digHints] : [],
    })
  }
  if (!sameOwner({ partyId: existing.partyId, stance: existing.stance, representationRevision: existing.representationRevision, inputRevision: existing.inputRevision }, owner))
    throw new NamedApiError('investigation_stale_owner', '旧 P2 任务不属于当前委托人或材料版本，拒绝续跑', 409)
  existing.round += 1; existing.status = 'running'; existing.stopReason = ''
  return existing
}

async function executeDeepDiveHint({ h, run, input, mcpCall, signal, cancelCheck, discovered, executedIds }) {
  const kind = String(h?.kind ?? '').trim(), target = String(h?.target ?? '').trim()
  if (!DIG_HINT_KINDS.includes(kind)) {
    run.skipped.push({ hintId: h?.id || '', kind: kind || 'missing', target, reason: 'unknown_kind' })
    executedIds.add(h?.id)
    return { used: false, cancelled: false, budgetHit: false }
  }
  const scope = String(input.scope || 'default')
  const normTarget = kind === 'case' ? normalizeCaseNo(target) : (h?.entityId || target)
  const hintVisitKey = `${normTarget}|hint:${kind}|${scope}`
  if (run.visited.includes(hintVisitKey)) {
    run.skipped.push({ hintId: h?.id || '', kind, target, reason: 'visited_dedup' })
    executedIds.add(h?.id)
    return { used: false, cancelled: false, budgetHit: false }
  }
  const endpoints = kind === 'enterprise' ? P2_ENTERPRISE_CORE_ENDPOINTS : (kind === 'case' ? ['qwal_by_ah', 'ptal_by_ah'] : ['ptal_search', 'qwal_search'])
  let cancelled = false, budgetHit = false
  for (const ep of endpoints) {
    if (signal?.aborted || (typeof cancelCheck === 'function' && cancelCheck(run.id))) { cancelled = true; break }
    if (run.callsUsed >= run.maxCalls) { budgetHit = true; break }
    const visitKey = `${normTarget}|${ep}|${scope}`
    if (run.visited.includes(visitKey)) { run.skipped.push({ hintId: h?.id || '', endpoint: ep, target, reason: 'visited_dedup' }); continue }
    const res = await fetchPaginatedEndpoint({ mcpCall, endpoint: ep, subject: target, entityId: normTarget, maxPages: input.maxPages || 5, run, signal, matchLabel: kind === 'person' ? 'suspected_homonym' : null })
    if (res.cancelled) { cancelled = true; break }
    run.visited.push(visitKey)
    for (const pg of res.pages) {
      if (!Array.isArray(pg.data?.discoveredHints)) continue
      for (const nh of buildDigHints(pg.data.discoveredHints).hints) {
        const nhKey = `${nh.normalizedTarget}|hint:${nh.kind}|${scope}`
        if (nhKey !== hintVisitKey && !run.visited.includes(nhKey)) discovered.push(nh)
      }
    }
  }
  if (!cancelled && !budgetHit) { run.visited.push(hintVisitKey); executedIds.add(h?.id) }
  return { used: true, cancelled, budgetHit }
}

async function publishDeepDiveResult({ db, caseId, owner, bound, run, hintsUsed, writer, getCurrentOwner }) {
  const reportMd = renderP2Markdown(caseId, bound, run, hintsUsed)
  if (typeof getCurrentOwner === 'function' && !sameOwner(computeOwnerSnapshot(db, caseId, getCurrentOwner()), owner)) {
    run.status = 'stale'; run.stopReason = 'owner_changed_before_publish'; saveYuandianRun(db, run)
    throw new NamedApiError('investigation_owner_changed', '深挖期间委托人或材料版本已变更，不将旧 P2 发布为当前', 409)
  }
  if (typeof writer !== 'function') {
    run.status = 'failed'; run.stopReason = 'docs_writer_unconfigured'; saveYuandianRun(db, run)
    throw new NamedApiError('docs_writer_unconfigured', '文书落库通道未配置，禁止伪造 docId 发布 P2', 503)
  }
  const reportDoc = await writer({ kind: 'p2_report', content: reportMd, caseId, owner, round: run.round })
  if (!reportDoc?.docId) throw new NamedApiError('artifact_write_failed', 'P2 报告写入未返回 docId', 500)
  run.reportDocId = reportDoc.docId
  run.reportDocRevision = reportDoc.revision ?? run.round
  publishDeep(db, caseId, owner, { runId: run.id, round: run.round, reportDocId: reportDoc.docId, reportDocRevision: reportDoc.revision ?? run.round, hintsUsed, stopReason: run.stopReason })
  saveYuandianRun(db, run)
  return { ok: true, status: 'completed', published: true, run, hintsUsed, stopReason: run.stopReason, reportMd, disclaimer: '本报告含原件定位和未覆盖范围，不称全无风险。' }
}

/** P2 深挖多轮查询：严守已绑定 P1、人工选线索、visited 去重、预算/停止原因与断点续跑。 */
export async function runDeepDive(deps, input = {}, signal = null) {
  const { db, mcpCall, writer = null, getCurrentOwner = null, cancelCheck = null } = deps
  ensureYuandianTables(db)
  const caseId = String(input.caseId ?? '').trim()
  if (!caseId) throw new NamedApiError('case_required', '缺少 caseId', 400)
  const owner = computeOwnerSnapshot(db, caseId, input)
  const bound = loadP1(db, caseId, owner)
  const run = loadOrCreateDeepDiveRun(db, caseId, owner, bound, input)
  const selectedIds = Array.isArray(input.selectedHintIds) ? new Set(input.selectedHintIds) : null
  const candidateHints = Array.isArray(input.selectedHints)
    ? input.selectedHints
    : run.pendingHints.filter(h => !selectedIds || selectedIds.has(h.id))
  if (run.round > run.maxDepth || !candidateHints.length) {
    run.status = 'completed'
    run.stopReason = run.round > run.maxDepth ? 'max_depth_reached' : 'no_new_hints'
    saveYuandianRun(db, run)
    return { ok: true, run, hintsUsed: 0, stopReason: run.stopReason, published: false }
  }
  const discovered = [], executedIds = new Set()
  let hintsUsed = 0, cancelled = false, budgetHit = false
  for (const h of candidateHints) {
    if (signal?.aborted || (typeof cancelCheck === 'function' && cancelCheck(run.id))) { cancelled = true; break }
    if (run.callsUsed >= run.maxCalls) { budgetHit = true; break }
    const step = await executeDeepDiveHint({ h, run, input, mcpCall, signal, cancelCheck, discovered, executedIds })
    if (step.used) hintsUsed += 1
    if (step.cancelled) { cancelled = true; break }
    if (step.budgetHit) { budgetHit = true; break }
  }
  const kept = run.pendingHints.filter(h => !executedIds.has(h.id))
  const seenPending = new Set(kept.map(h => `${h.kind}|${h.normalizedTarget || h.target}`))
  for (const nh of discovered) {
    const k = `${nh.kind}|${nh.normalizedTarget || nh.target}`
    if (!seenPending.has(k)) { seenPending.add(k); kept.push(nh) }
  }
  run.pendingHints = kept
  if (cancelled) {
    run.status = 'cancelled'; run.stopReason = 'cancelled'; saveYuandianRun(db, run)
    return { ok: true, status: 'cancelled', run, hintsUsed, stopReason: 'cancelled', published: false }
  }
  run.status = 'completed'; run.stopReason = budgetHit ? 'budget_exhausted' : 'round_complete'
  return publishDeepDiveResult({ db, caseId, owner, bound, run, hintsUsed, writer, getCurrentOwner })
}

/** 挂载 P05-W58 路由：/api/juscite-cases/execution-investigation/yuandian/* */
export function mountYuandianInvestigation(ctx, { db, mcpCall = null, llmSummarize = null, writer = null, defineTool = null } = {}) {
  if (!db) throw new Error('mountYuandianInvestigation requires cases db')
  ensureYuandianTables(db)
  const cancelledIds = new Set()
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/execution-investigation/yuandian' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        const input = request.method === 'POST' ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
        return Response.json(await fn(input || {}, request.signal), { status: 200, headers: NO_STORE_HEADERS })
      } catch (err) {
        return Response.json({ ok: false, code: err?.code || 'yuandian_error', message: err?.message || String(err) }, { status: err?.status || 400, headers: NO_STORE_HEADERS })
      }
    },
  }))
  const defaultMcpCall = mcpCall || (async ({ endpoint }) => { throw new NamedApiError('mcp_tool_unavailable', `未接入真实 MCP 端点：${endpoint}`, 503) })
  route('/plan', ['POST'], async input => ({ ok: true, ...buildCallPlan(input) }))
  route('/p1', ['POST'], async (input, signal) => runP1Assessment({ db, mcpCall: defaultMcpCall, llmSummarize, writer }, input, signal))
  route('/p2', ['POST'], async (input, signal) => runDeepDive({ db, mcpCall: defaultMcpCall, writer, cancelCheck: id => cancelledIds.has(id) }, input, signal))
  route('/cancel', ['POST'], async input => {
    const id = String(input?.runId ?? '').trim()
    if (!id) throw new NamedApiError('run_required', '缺少 runId', 400)
    cancelledIds.add(id)
    db.prepare("UPDATE yuandian_runs SET status = 'cancelled', stop_reason = 'cancelled', updated_at = ? WHERE id = ? AND status = 'running'").run(Date.now(), id)
    return { ok: true, runId: id, status: 'cancelled' }
  })
  route('/status', ['GET', 'HEAD'], async input => getYuandianStatus(db, input))
  if (typeof defineTool === 'function' && ctx.tools?.register) {
    ctx.tools.register(defineTool({
      name: 'yuandian_p1_plan',
      description: '预览被执行人调查 P1 调用计划与预估费用（聚合计数 0 跳过，不发起外部收费查询）。',
      parameters: { caseId: { type: 'string' }, subjects: { type: 'array' } },
      execute: async args => buildCallPlan(args || {}),
      presentCall: () => ({ card: 'generic', title: '预览被执行人调查计划', kind: 'read' }),
    }))
    ctx.tools.register(defineTool({
      name: 'yuandian_p1_status',
      description: '只读查询被执行人调查 P1/P2 绑定状态、轮次、预算与待选线索。',
      parameters: { caseId: { type: 'string', required: true }, runId: { type: 'string' } },
      execute: async args => getYuandianStatus(db, args || {}),
      presentCall: () => ({ card: 'generic', title: '查询被执行人调查状态', kind: 'read' }),
    }))
  }
  return { cancelledIds }
}
