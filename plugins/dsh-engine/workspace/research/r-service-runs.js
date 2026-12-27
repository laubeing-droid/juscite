import { randomUUID } from 'node:crypto'
import { buildDocumentContext } from '../review-context.js'
import { nowIso } from '../lib/shared.js'
import { completeTurn, ResearchTransportError } from './pi-adapter.js'
import {
  runDeepLegalResearch, buildCaseReadinessNote, extractLegalSearchCandidates,
  extractCitableLegalEvidence, legalSearchQueriesFromToolInput, buildMechanicalLegalEvidenceIndex,
} from './research-runner.js'
import {
  CASE_MATERIAL_TOOLS, DEFAULT_SCOPE, applyResearchQualityGate, loopback,
  rejectCitationContract, researchError, resolveResearchScope, scopeToToolPolicy,
} from './r-quality.js'
import {
  MATERIAL_ROLE_PROMPT, displayNames, materialSnapshot, persistProvisional,
  promptData, retractUnvalidated,
} from './r-service-mat.js'

const turnUsage = (res) => ({ turnId: res.turnId ?? '', threadId: res.threadId ?? '', usage: res.usage ?? null, at: nowIso() })

async function readCaseReadiness() {
  try { return { ...(await loopback('/v1/juscite.mcp.center/readiness')), fetchedAt: nowIso() } }
  catch (err) { return { ready: false, issue: 'readiness_unavailable', title: '暂时无法确认案例检索能力', providers: [], guidance: String(err.message ?? err), fetchedAt: nowIso() } }
}

async function probeLawLibrary() {
  try { await loopback('/v1/juscite.law.library/status'); return true } catch { return false }
}

async function saveReportToDocs(sctx, run, request, report) {
  const outcome = await sctx.researchDelivery.deliver({
    jobId: run.id, title: `法规深研：${request.slice(0, 80)}`, content: report,
    caseId: run.caseId ?? '', reportDocId: run.reportDocId ?? '', intent: 'required',
    signal: sctx.controllers.get(run.id)?.signal,
  })
  if (outcome.conflict) throw researchError(outcome.error || '研究报告已有新版本，保留草稿不覆盖', 409)
  if (!outcome.ok || !outcome.reportDocId) throw researchError(outcome.error || '研究报告保存失败', 502)
  return outcome.reportDocId
}

export async function prepareResearchMaterials(sctx, run, headers, signal) {
  if (!run.documentIds?.length) return
  if (run.mode !== 'normal') throw researchError('所选材料仅支持普通研究或材料问答')
  const { selected } = await materialSnapshot(sctx, run, headers, signal)
  const data = buildDocumentContext(run.request, selected, run.documentIds)
  run.manifest = data.manifest; run.excerpts = data.contexts
  if (run.policy !== 'none') {
    const allow = run.policy.allow.filter((id) => !CASE_MATERIAL_TOOLS.includes(id))
    run.policy = allow.length ? { allow } : 'none'
  }
}

function buildAgentPrompts(request, recordId) {
  const firstPrompt = `[Research Agent 自主管理法规研究]\n原始要求：${request}\n\n研究记录 ID：${recordId}。你负责完整研究，不需要向客户端提交候选 JSON、read/defer 台账、争点矩阵或审计对象。客户端只提供并记录 MCP 工具调用。\n\n按以下自然研究流程执行：\n1. 分析事实、待明条件和法律问题，用 Markdown 更新研究记录的 facts、issues、plan。\n2. 形成必要且去重的检索词，通过一次 search_laws_batch 完成首轮全库检索。工具已经返回分数、排名、命中查询和命中条号；先按相关性审阅靠前候选，不要把全部结果逐条重述。\n3. 若候选仍过多或某个分支不清楚，调用 refine_research_candidates。它只在本记录已经保存的结果池内检索和重排，不会访问全库。\n4. 自己选择需要核验的 LAW_ID，通过 get_law_articles_batch 读取相关条文；结合命中条号和法规内短查询核对定义、条件、例外、程序、法律效果、救济及版本时点。只有正文暴露了首轮结果池无法解决的实质法源缺口，才补充一次全库检索，并在研究记录说明原因。\n5. 将候选取舍、已核验条文、适用边界和未解决缺口持续写入同一个 Markdown 研究记录。候选未读、正文不支持和确认不适用必须区分。\n6. 最终直接输出用户可读的完整 Markdown 报告，不输出 JSON，不等待客户端对候选作法律判断。逐条引用只能使用 MCP 返回的连续原文；效力、文号、机关、日期和来源不得猜测。\n\n整个任务使用当前一个 Agent 会话完成。工具结果预览被截断时，用 read_research_record 从本记录恢复；不要访问本地文件或数据库。`
  const resumePrompt = `[Research 继续中断任务]\n积分或通道问题已处理。沿用本会话的原始要求、已完成工作和工具结果，从中断处继续。\n研究记录 ID：${recordId}。先用 read_research_record 分页恢复原始要求、研究笔记和真实工具索引；需要原文时按 event_id 读取完整结果。沿用本记录更新 Markdown，不新建记录，不重做已成功的首轮搜索；根据已保存的发现与缺口继续补读、研究及成稿。最终直接输出完整 Markdown 报告。`
  return { firstPrompt, resumePrompt }
}

function buildMaterialIndex(run) {
  if (!run.manifest) return ''
  return ['## 本轮材料覆盖', ...run.manifest.map((row) =>
    '- ' + row.filename.replace(/\s+/gu, ' ').replace(/[\\`*_[\]<>#&|~]/g, '\\$&') + ' · 版本 ' + row.revision +
    ' · 已取 ' + row.covered + '/' + row.totalChars + ' 字 · 未读 ' + row.remaining + ' 字 · ' + row.imageStatus +
    (row.missingPages.length ? ' · 空白或需识别页 ' + row.missingPages.join('、') : '') +
    (row.ranges.length ? ' · ' + row.ranges.map((r) => `第 ${r.page} 页 ${r.span.join('–')}`).join('，') : ' · 无命中片段'),
  )].join('\n')
}

async function runFallbackIfRejected(sctx, run, { request, methods, firstPrompt, material, strictMaterialsOnly, controller, report, evidence, candidates, completedTurn }) {
  const contract = rejectCitationContract(report, evidence, candidates)
  let contractRejections = contract.rejections, nextReport = report, nextDone = completedTurn
  if (contract.rejected && !controller.signal.aborted && typeof run.fallbackModelId === 'string' && run.fallbackModelId.trim() !== '') {
    retractUnvalidated(sctx, run, '引文契约拒绝')
    sctx.records.appendReviewRecord({ rrId: run.rrId, node: 'draft', input: request, status: 'retracted', output: run.stream })
    const fb = await completeTurn({
      ...persistProvisional(sctx, run),
      prompt: `${[...methods, firstPrompt].join('\n')}${material}\n\n[引用契约拒收后的同任务重发]上一次回答因引用/来源格式契约被拒：${contract.rejections.slice(0, 6).join('；')}。任务范围、已读取来源、工具范围与验证器不变，重新输出完整 Markdown 报告；不得凭记忆新增未读取的法源。`,
      ...(run.policy === 'none' ? { toolPolicy: 'none' } : { tools: run.policy.allow ?? [] }),
      ...(strictMaterialsOnly ? { memoryPolicy: 'none' } : {}),
      modelId: run.fallbackModelId, threadId: run.threadId || undefined, signal: controller.signal, onToolResult: () => {},
    })
    run.turns = [...(run.turns ?? []), turnUsage(fb)]
    run.fallback = { retriedOnce: true, fallbackModelId: run.fallbackModelId }
    nextDone = fb.status === 'completed'
    nextReport = typeof fb.text === 'string' ? fb.text.trim() : nextReport
    contractRejections = rejectCitationContract(nextReport, evidence, candidates).rejections
  } else if (contract.rejected) {
    run.fallback = { retriedOnce: false, reason: controller.signal.aborted ? 'cancelled' : 'fallback_unavailable' }
  }
  return { report: nextReport, contractRejections, completedTurn: nextDone }
}

async function finalizeAgentReport(sctx, run, { request, record, report, evidence, candidates, queries, recordError, contractRejections, completedTurn, controller }) {
  const cleanReport = displayNames(report, run)
  const fullReport = [cleanReport, buildMaterialIndex(run), buildMechanicalLegalEvidenceIndex(evidence), buildCaseReadinessNote(run.caseReadiness, request)]
    .filter((p) => typeof p === 'string' && p.trim() !== '').join('\n\n---\n\n')
  sctx.records.saveResearchReport(record.id, fullReport)
  const gate = applyResearchQualityGate({ report: fullReport, evidence, candidates, queries: [...queries], saveFailed: recordError !== null, contractRejected: contractRejections.length > 0, contractRejections, paginationComplete: true })
  run.quality = gate
  if ((contractRejections.length || !completedTurn) && !controller.signal.aborted) {
    run.status = 'draft'; run.partialReport = fullReport; retractUnvalidated(sctx, run, contractRejections.join('；') || '回合未完成'); return run
  }
  if (recordError) { run.error = `研究记录保存失败：${recordError instanceof Error ? recordError.message : String(recordError)}`; run.status = 'draft'; run.partialReport = fullReport; sctx.persistRun(run); return run }
  if (controller.signal.aborted) { run.status = 'cancelled'; run.partialReport = fullReport; sctx.persistRun(run); return run }
  if (cleanReport.trim() === '') { run.error = '法规研究 Agent 未形成最终报告'; run.status = 'draft'; sctx.persistRun(run); return run }
  try {
    run.reportDocId = await saveReportToDocs(sctx, run, request, fullReport)
    if (!run.reportDocId) throw researchError('docs 未返回文书 id', 502)
  } catch (err) { run.error = `研究报告保存失败：${err instanceof Error ? err.message : String(err)}`; run.status = 'draft'; run.partialReport = fullReport; sctx.persistRun(run); return run }
  run.status = gate.status === 'verified-sources' ? 'succeeded' : gate.status === 'partial' ? 'partial' : 'draft'
  run.completedAt = nowIso(); sctx.persistRun(run); return run
}

export async function startAgentManagedRun(sctx, run, { request, resume, methods = [] }) {
  const material = run.manifest ? '\n' + MATERIAL_ROLE_PROMPT + '\n' + JSON.stringify(promptData({ manifest: run.manifest, contexts: run.excerpts })) : ''
  const controller = new AbortController()
  sctx.controllers.set(run.id, controller)
  const reopened = resume ? sctx.records.reopenResearchRecord(run.rrId, request) : undefined
  const record = reopened ?? sctx.records.createResearchRecord(request, run.caseId ?? '')
  run.rrId = record.id; run.threadId = run.threadId ?? ''
  const candidates = [], evidence = [], queries = new Set()
  let recordError = null, lastSeq = run.lastSeq ?? 0
  const ingestEvent = (tool, output, input) => {
    candidates.push(...extractLegalSearchCandidates(tool, output, input))
    if (tool.includes('search_laws')) legalSearchQueriesFromToolInput(input).forEach((q) => queries.add(q))
    const found = extractCitableLegalEvidence(tool, output, input)
    if (found.length) evidence.push(...found)
  }
  if (reopened) for (const ev of reopened.events) { lastSeq += 1; ingestEvent(ev.tool, ev.output, ev.input) }
  const { firstPrompt, resumePrompt } = buildAgentPrompts(request, record.id)
  const strictMaterialsOnly = Array.isArray(run.documentIds) && run.documentIds.length > 0 && run.scope?.caseMaterials === true && run.scope?.localKnowledge === false && run.scope?.web === false
  try {
    const firstResult = await completeTurn({
      ...persistProvisional(sctx, run), prompt: (reopened ? resumePrompt : [...methods, firstPrompt].join('\n')) + material,
      ...(run.policy === 'none' ? { toolPolicy: 'none' } : { tools: run.policy.allow ?? [] }),
      ...(strictMaterialsOnly ? { memoryPolicy: 'none' } : {}), ...(run.threadId ? { threadId: run.threadId } : {}), signal: controller.signal,
      onToolResult: (tool, output, input) => {
        lastSeq += 1; run.lastSeq = lastSeq; run.threadId = run.threadId || ''
        try { sctx.records.appendResearchEvent(record.id, { tool, input, output }) } catch (err) { recordError = err }
        ingestEvent(tool, output, input); sctx.persistRun(run)
      },
    })
    run.turns = [...(run.turns ?? []), turnUsage(firstResult)]
    run.threadId = firstResult.threadId ?? run.threadId; run.turnId = firstResult.turnId ?? run.turnId
    if (methods.length && firstResult.turnId && firstResult.status === 'completed') {
      run.receipts = run.receipts.map((r, i) => ({ ...r, status: 'injected', turnId: firstResult.turnId, injectedBytes: Buffer.byteLength(methods[i]) }))
    }
    const rawReport = typeof firstResult.text === 'string' ? firstResult.text.trim() : ''
    const fb = await runFallbackIfRejected(sctx, run, { request, methods, firstPrompt, material, strictMaterialsOnly, controller, report: rawReport, evidence, candidates, completedTurn: firstResult.status === 'completed' })
    return await finalizeAgentReport(sctx, run, { request, record, report: fb.report, evidence, candidates, queries, recordError, contractRejections: fb.contractRejections, completedTurn: fb.completedTurn, controller })
  } catch (error) {
    run.status = error instanceof ResearchTransportError && (error.cancelled || controller.signal.aborted) ? 'cancelled' : 'failed'
    run.error = error instanceof Error ? error.message : String(error)
    sctx.persistRun(run); return run
  } finally {
    if (run.stream?.status === 'provisional') {
      if (run.status === 'succeeded') { run.stream.status = 'validated'; sctx.persistRun(run) }
      else retractUnvalidated(sctx, run, run.error || '核验未完成')
    }
    sctx.controllers.delete(run.id)
  }
}

export async function startStrictRun(sctx, run, { request, resume }) {
  const controller = new AbortController()
  sctx.controllers.set(run.id, controller)
  try {
    const res = await runDeepLegalResearch({
      request, caseId: run.caseId ?? '', records: sctx.records,
      ...(resume && run.rrId ? { resumeRecordId: run.rrId } : {}),
      onRecord: (recordId) => { run.rrId = recordId; sctx.persistRun(run) },
      caseReadiness: run.caseReadiness, signal: controller.signal,
      tools: run.policy === 'none' ? {} : Object.fromEntries((run.policy.allow ?? []).map((id) => [id, true])),
      log: (line) => { run.logTail = String(line).slice(0, 400) },
      onToolResult: () => { run.lastSeq = (run.lastSeq ?? 0) + 1 },
    })
    run.rrId = res.recordId
    run.turns = [...(run.turns ?? []), { turnId: '', threadId: '', usage: null, note: 'strict multi-stage' }]
    const gate = applyResearchQualityGate({ report: res.response, matrix: res.issueMatrix ?? null, sections: res.issueMatrix ?? [], evidence: res.finalLawEvidence ?? [], queries: res.discoverySearchQueries ?? [], paginationComplete: true, contractRejected: false })
    run.quality = gate
    if (controller.signal.aborted) { run.status = 'cancelled'; run.partialReport = res.response; sctx.persistRun(run); return run }
    try {
      run.reportDocId = await saveReportToDocs(sctx, run, request, res.response)
      if (!run.reportDocId) throw researchError('docs 未返回文书 id', 502)
    } catch (err) { run.error = `研究报告保存失败：${err instanceof Error ? err.message : String(err)}`; run.status = 'draft'; run.partialReport = res.response; sctx.persistRun(run); return run }
    run.status = gate.status === 'verified-sources' ? 'succeeded' : gate.status === 'partial' ? 'partial' : 'draft'
    run.completedAt = nowIso(); sctx.persistRun(run); return run
  } catch (error) {
    run.status = error instanceof Error && error.name === 'ChatAbortedError' ? 'cancelled' : 'failed'
    if (run.status === 'failed') run.error = error instanceof Error ? error.message : String(error)
    sctx.persistRun(run); return run
  } finally { sctx.controllers.delete(run.id) }
}

async function prepareSkillMethods(input, caseId, mode) {
  const methods = [], missing = [], receipts = []
  const reqs = [input.requiredSkillIds ?? [], input.manifest?.requiredSkillIds ?? []]
  if (reqs.some((ids) => !Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id.trim()))) throw researchError('必需方法应为编号列表')
  const { documentId, roleId, scopeId } = input.manifest ?? {}
  const selections = [...new Set(reqs.flat())].map((assetId) => ({ assetId }))
  if (documentId || roleId) selections.unshift({ documentId, assetId: roleId, caseId })
  for (const sel of selections) {
    if (sel.assetId && receipts.some((r) => r.assetId === sel.assetId)) continue
    try {
      const res = await loopback('/v1/dsh/plugin-api/api/juscite-skills/assets/prepare-role-turn', { method: 'POST', body: { ...sel, scopeId }, requestHeaders: input.requestHeaders, signal: input.signal })
      const assetId = res?.assetId
      if (!res?.instructions || !assetId || (sel.assetId && assetId !== sel.assetId)) throw researchError('未取得方法正文')
      if (mode === 'strict') throw researchError('严格分阶段回合无法逐项确认方法注入')
      if (Buffer.byteLength([...methods, res.instructions].join('\n')) >= 24 * 1024) {
        receipts.push({ assetId, revision: res.revision, status: 'truncated', injectedBytes: 0 })
        throw researchError('方法超出注入预算，未发送')
      }
      methods.push(res.instructions)
      receipts.push({ assetId, revision: res.revision, roles: res.roles, selection: res.selection, documentId: res.documentId, documentRevision: res.documentRevision, status: 'prepared', injectedBytes: 0 })
    } catch (error) { if (error.name === 'AbortError') throw error; missing.push({ skillId: sel.assetId || 'document-default', reason: error.message }) }
  }
  return { methods, missing, receipts }
}

export async function startResearchRunImpl(sctx, input = {}) {
  const caseId = String(input.caseId ?? '').trim(), request = String(input.request ?? '').trim()
  if (!request) throw researchError('缺少研究问题（request）', 400)
  if (caseId && !input.documentIds?.length && typeof sctx.readWorkspacePath === 'function') sctx.readWorkspacePath(caseId)
  const mode = input.mode === 'strict' ? 'strict' : 'normal'
  const { methods, missing, receipts } = await prepareSkillMethods(input, caseId, mode)
  if (missing.length) return { ok: false, missing, draftKept: true, receipts }
  const scope = resolveResearchScope(input.scope ?? DEFAULT_SCOPE, await probeLawLibrary())
  const strictMaterialLine = Array.isArray(input.documentIds) && input.documentIds.length > 0 && scope.caseMaterials === true && scope.localKnowledge === false && scope.web === false
  let policy = scopeToToolPolicy(scope, strictMaterialLine && Array.isArray(sctx.materialToolAllow) && sctx.materialToolAllow.length > 0 ? sctx.materialToolAllow : undefined)
  for (const role of receipts.flatMap((r) => r.roles)) {
    if (policy === 'none') break
    const allow = policy.allow.filter((id) => role.tools.includes(id) && !role.permissionRequiredTools.includes(id))
    policy = allow.length ? { allow } : 'none'
  }
  const runId = randomUUID()
  const run = {
    id: runId, ...(receipts.length ? { receipts } : {}), caseId, request, rrId: '', threadId: '', turnId: '', lastSeq: 0,
    status: 'running', reportDocId: '', scope, policy, mode, caseReadiness: await readCaseReadiness(),
    ...(typeof input.fallbackModelId === 'string' && input.fallbackModelId.trim() !== '' ? { fallbackModelId: input.fallbackModelId.trim() } : {}),
    turns: [], createdAt: nowIso(),
  }
  if (input.documentIds?.length) { run.documentIds = input.documentIds; run.materialThreadId = input.materialThreadId; await prepareResearchMaterials(sctx, run, input.requestHeaders, input.signal) }
  sctx.runs.set(runId, run); sctx.persistRun(run)
  const job = mode === 'strict' ? startStrictRun(sctx, run, { request, resume: false }) : startAgentManagedRun(sctx, run, { request, resume: false, methods })
  job.catch(() => {})
  return { ...run }
}
