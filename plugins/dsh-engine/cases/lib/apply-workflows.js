/** Secondary workflow module mounting for cases/index.js (nonlit, playbooks, facts, compliance, assessments, viz). */
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { NamedApiError, jsonResponse as json } from './shared.js'
import { assertSafeSegment } from './evidence-store.js'
import { businessRequest, mountLeadWorkspace } from '../leads.js'
import { mountCaseDashboard } from '../workbench.js'
import { mountConsultations } from '../consultations.js'
import { createComplianceService, mountCaseCompliance, mountCompliance } from '../compliance.js'
import { mountCaseEntityCompliance } from '../entity-compliance.js'
import { mountNonlit } from '../nonlit.js'
import { mountNonlitWorkpacks } from '../nonlit-workpacks.js'
import { mountPlaybooks } from '../playbooks.js'
import { mountContractReviews } from '../contract-reviews.js'
import { createContractsService, mountCaseContracts, mountContracts, p04w03MountContractIntakes } from '../contracts.js'
import { mountContacts } from '../contacts.js'
import { mountRelations } from '../relations.js'
import { mountCouriers } from '../couriers.js'
import { mountReviewMemo } from '../review-memo.js'
import { mountIntentRoutes } from '../assets/methods/intent-route/intent-service.js'
import { mountCaseTelemetry } from '../telemetry.js'
import { createFactsService, mountCaseFacts, mountFactClaims } from '../facts.js'
import { mountChronology } from '../chronology.js'
import { mountDiscussions } from '../discussions.js'
import { mountFax } from '../fax.js'
import { mountCaseNotifications } from '../notifications.js'
import { mountNotes } from '../notes.js'
import { mountWorkLogs } from '../work-logs.js'
import { createInvestigationsService, mountInvestigations } from '../investigations.js'
import { createDataRightsService, mountDataRights } from '../data-rights.js'
import { mountCaseExtraction } from '../extraction.js'
import { mountExtractionHealth } from '../extraction-health.js'
import { mountAssessments } from '../assessments.js'
import { mountTrialRehearsal } from '../trial-rehearsal.js'
import { mountExecutionInvestigation, mountYuandianInvestigation } from '../execution-investigation.js'
import { mountCloudImport } from '../cloud-import.js'
import { mountTeamSync } from '../team.js'
import { mountViz } from '../viz/index.js'

async function docsImport(projectId, documentId, requestHeaders = {}) {
  try {
    const opened = await businessRequest(`/v1/dsh/plugin-api/api/juscite-docs/docx/open?id=${encodeURIComponent(documentId)}`, undefined, requestHeaders)
    if (!opened || opened.ok === false || !opened.base64) throw new NamedApiError('docs_unavailable', '文书打开失败，无法复制为独立稿', 502)
    const imported = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/docx/import', { title: `${opened.title || documentId}-副本`, base64: opened.base64, sourceDocumentId: documentId, projectId }, requestHeaders)
    const newId = imported?.document?.id || imported?.documentId || imported?.id
    if (!newId) throw new NamedApiError('docs_unavailable', '文书导入未返回新 documentId', 502)
    return { documentId: newId, revision: Number(imported?.document?.revision ?? imported?.revision ?? 1) }
  } catch (err) {
    if (err instanceof NamedApiError && err.code === 'docs_unavailable') throw err
    throw new NamedApiError('docs_unavailable', `docs 面不可用：${err?.message || err}`, 502)
  }
}

function makeSaveElectronicRows(evidenceStore, evPaths) {
  return (caseId, items) => {
    const folder = join(evPaths.caseRoot, 'cases', assertSafeSegment(caseId, 'caseId'), 'evidence')
    mkdirSync(folder, { recursive: true })
    const created = []
    evidenceStore.db.exec('BEGIN IMMEDIATE')
    try {
      for (const { id, content, name } of items) {
        const existing = evidenceStore.get(id)
        if (existing) { if (existing.caseId !== caseId) throw new NamedApiError('conflict', '证据归属异常', 409); continue }
        const now = Date.now(), fileName = randomUUID() + '.json', target = join(folder, fileName)
        writeFileSync(target, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 }); created.push(target)
        evidenceStore.insert({ id, caseId, name, fileName, sourcePath: null, tag: '电子数据摘录·真实性待核', size: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex'), createdAt: now, updatedAt: now })
        evidenceStore.putText(id, content); evidenceStore.appendAudit('electronic_row_adopted', id, { caseId, name })
      }
      evidenceStore.db.exec('COMMIT')
    } catch (error) {
      evidenceStore.db.exec('ROLLBACK'); for (const target of created) rmSync(target, { force: true }); throw error
    }
  }
}

function attachDraftCaseHelper(registry) {
  registry.cases.db.exec(`CREATE TABLE IF NOT EXISTS case_draft_source_links (case_id TEXT NOT NULL, source_id TEXT NOT NULL, source_folder TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY (case_id, source_id))`)
  registry.createDraftCaseWithLinks = (fields = {}, sourceIds = []) => {
    const title = typeof fields.title === 'string' && fields.title.trim() ? fields.title.trim() : '未命名草稿案', now = Date.now(), id = `case_${randomUUID()}`
    const folder = typeof fields.sourceFolder === 'string' ? fields.sourceFolder : ''
    registry.cases.db.exec('BEGIN IMMEDIATE')
    try {
      registry.cases.db.prepare(`INSERT INTO cases (id, title, case_no, party, owner, stage, summary, strategies, risk, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'draft', NULL, NULL, NULL, ?, ?)`).run(id, title, fields.caseNo ?? null, fields.party ?? null, fields.owner ?? null, now, now)
      const ins = registry.cases.db.prepare('INSERT OR IGNORE INTO case_draft_source_links (case_id, source_id, source_folder, created_at) VALUES (?, ?, ?, ?)')
      for (const sid of (Array.isArray(sourceIds) ? sourceIds : [])) if (typeof sid === 'string' && sid.trim()) ins.run(id, sid.trim(), folder, now)
      registry.cases.db.exec('COMMIT')
    } catch (e) { if (registry.cases.db.isTransaction) registry.cases.db.exec('ROLLBACK'); throw e }
    registry.access?.created?.(id); registry.cases.ensureCaseDir?.(id)
    return { ...registry.cases.get(id), sourceIds: Array.isArray(sourceIds) ? sourceIds : [] }
  }
}

function makeComplianceRouteRegistrar(registry, apiRoute) {
  return (path, action, execute) => {
    const write = action === 'edit', report = path === '/compliance/report'
    apiRoute(path, write ? ['POST'] : report ? ['GET', 'POST'] : ['GET', 'HEAD'], async (request) => {
      try {
        const post = request.method === 'POST'
        if (post && (!/^application\/json\b/i.test(request.headers.get('content-type') || '') || request.headers.get('sec-fetch-site') === 'cross-site')) throw new NamedApiError('invalid_request', '请从当前业务页提交 JSON', 400)
        const input = post ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
        if (report && !post && !input.reportId) throw new NamedApiError('invalid_request', '请指定历史报告编号', 400)
        if (!input?.caseId) throw new NamedApiError('invalid_request', '请选择案件', 400)
        return await registry.access.asActor(request.signal, async (actor) => {
          const check = () => registry.access.must(input.caseId, action)
          await check()
          const data = await execute(input, { ...registry.access.state(), actor, check })
          request.signal.throwIfAborted()
          return Response.json({ ok: true, ...data }, { headers: { 'cache-control': 'no-store' } })
        })
      } catch (e) { return json({ ok: false, error: e.message, code: e.code }, e.status || (e instanceof SyntaxError ? 400 : 500)) }
    })
  }
}

function mountYuandianModule(ctx, registry, docsClient, config) {
  mountYuandianInvestigation(ctx, {
    db: registry.cases.db, defineTool,
    writer: async ({ kind, content, caseId }) => {
      try {
        const doc = await docsClient.createDocument({ title: `被执行人调查（${kind}）·${caseId}`, content: String(content ?? ''), caseId, artifact_role: 'deliverable' })
        return { docId: doc.id, revision: Number(doc.revision ?? 1) }
      } catch (err) { throw new NamedApiError('docs_writer_unconfigured', `文书落库通道不可用：${err?.message || err}`, 503) }
    },
    llmSummarize: typeof config?.yuandianLlmSummarize === 'function' ? config.yuandianLlmSummarize : async ({ systemPrompt, caseId, owner, pages, failures, skipped, personNotices, warnings, signal }) => {
      try {
        const thread = await businessRequest('/v1/threads', { title: `被执行人调查·${caseId}`, mode: 'agent' }, undefined, signal)
        const tid = thread?.thread?.id || thread?.threadId || thread?.id
        if (!tid) throw new Error('未返回会话 ID')
        const turn = await businessRequest(`/v1/threads/${encodeURIComponent(tid)}/turns`, { prompt: `${systemPrompt}\n\n请仅输出严格 JSON {"report_md":"...","dig_hints":[...]}，输入数据：\n${JSON.stringify({ caseId, owner, pages, failures, skipped, personNotices, warnings })}`, toolPolicy: 'none', memoryPolicy: 'none' }, undefined, signal)
        const text = String(turn?.text ?? turn?.output ?? '').trim()
        if (!text) throw new Error('模型返回为空')
        return JSON.parse(text)
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') throw err
        throw new NamedApiError('llm_summarize_unconfigured', `被执行人调查研判模型通道未配置或不可用：${err?.message || err}`, 503)
      }
    },
  })
}

export function mountWorkflowModules(ctx, { config, registry, workbench, comms, evidenceStore, evPaths, apiRoute, mail, intakeSources, docsClient }) {
  const leads = mountLeadWorkspace(ctx, registry, workbench, { mailSources: mail.notificationSources, intakeSources })
  mountCaseDashboard(ctx, registry, leads)
  mountConsultations(ctx, registry)
  mountCompliance(ctx, createComplianceService({ cases: registry.cases }))
  const nonlit = mountNonlit(ctx, registry, { evidenceStore, docsImport, saveRows: makeSaveElectronicRows(evidenceStore, evPaths) })
  p04w03MountContractIntakes(ctx, nonlit)
  mountPlaybooks(ctx, nonlit, registry.cases)
  mountContractReviews(ctx, nonlit, registry.cases, config)
  mountNonlitWorkpacks(ctx, nonlit, registry, { evidenceStore })
  mountCaseContracts(ctx, { cases: registry.cases, workspace: nonlit })
  mountContacts(ctx, registry)
  mountRelations(ctx, registry, { apiRoute, json, evidenceStore, comms })
  mountCouriers(ctx, registry, evidenceStore)
  mountReviewMemo(ctx, registry, { apiRoute })
  mountIntentRoutes(ctx, { registry })
  mountCaseTelemetry(ctx, registry, { apiRoute, config })
  mountCaseFacts(ctx, registry)
  const factsService = createFactsService(registry)
  ctx.effect(() => () => factsService.close())
  mountFactClaims(ctx, registry, factsService)
  mountChronology(ctx, registry)
  mountDiscussions(ctx, comms)
  mountFax(ctx, comms, config)
  mountCaseNotifications(ctx, comms)
  mountNotes(ctx, registry)
  mountWorkLogs(ctx, comms)
  mountContracts(ctx, createContractsService({ cases: registry.cases }))
  mountInvestigations(ctx, createInvestigationsService({ cases: registry.cases }))
  mountDataRights(ctx, createDataRightsService({ cases: registry.cases }))
  const profiles = mountCaseExtraction(ctx, registry, { apiRoute, json, evidenceStore, workbench })
  mountExtractionHealth(ctx, registry, { apiRoute, profileExtract: (caseId, signal, { model, scope }) => profiles.extract(caseId, { model, confirm: true }, { ...scope, signal }) })
  const registerRoute = makeComplianceRouteRegistrar(registry, apiRoute)
  mountCaseCompliance(registry.cases, registerRoute)
  mountCaseEntityCompliance(registry, registerRoute)
  const auditDeps = { db: registry.cases.db, appendAudit: registry.cases.appendAudit.bind(registry.cases) }
  mountAssessments(ctx, auditDeps)
  mountTrialRehearsal(ctx, { ...auditDeps, evidenceStore })
  mountExecutionInvestigation(ctx, { ...auditDeps, evidenceStore })
  mountYuandianModule(ctx, registry, docsClient, config)
  mountCloudImport(ctx, { cases: registry, comms, evidenceStore, evPaths, config, createError: (code, msg, status = 400, extra) => new NamedApiError(code, msg, status, extra) })
  attachDraftCaseHelper(registry)
  const teamSync = mountTeamSync(ctx, { cases: registry, apiRoute, json, keychain: ctx.keychain, config })
  registry.exportSnapshotFields = (caseId) => teamSync.exportSnapshotFields(caseId)
  if (config?.viz?.disabled !== true) mountViz(ctx, config?.viz ?? config)
}
