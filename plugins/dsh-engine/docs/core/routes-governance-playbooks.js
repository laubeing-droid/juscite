// Governance helpers, citations/verify, playbooks, comparison, exchanges, markup, and draft-jobs routes.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { verifyDocumentCitations } from '../citations.js'
import { createPlaybooksService, completeViaPi, businessRequest } from '../playbooks.js'
import { createRulebooksService } from '../rulebooks.js'
import { mountTemplateBatches } from '../template-batches.js'
import { mountFormsRoutes } from '../forms.js'
import { mountBlocksRoutes } from '../blocks.js'
import { createStructuralProposalService } from '../structural-proposals.js'
import { createComparisonService } from '../comparison.js'
import { mountDocumentOperations } from '../document-operations.js'
import { createExchangesService } from '../exchanges.js'
import { createClauseHistoryService } from '../history.js'
import { createMarkupService } from '../markup.js'
import { registerShareDocuments } from '../share-access.js'
import { mountProposalsService } from '../proposals.js'
import { mountDrafting } from '../drafting.js'
import { createDraftingRunsService, mountDraftingRuns, createDocumentAiSessionsService, mountDocumentAiSessions } from '../drafting-runs.js'
import { createDraftingJobsService } from '../drafting-jobs.js'
import { str, docsError } from '../shared/utils.js'
import { docsErrorNamed } from './schemas.js'
import { extractDocxCitationStories } from './zip-docx.js'

const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams)

export function createGovernanceHelpers(ctx, { db, docs, governance }) {
  async function visibleDocuments(input, signal) {
    const found = []
    for (const row of docs.listDocuments(input)) {
      if (governance.managed(row.id)) {
        try { await governance.authorize(row.id, 'view', signal) }
        catch (e) { if (e.code === 'no_permission') continue; throw e }
      }
      found.push(row)
    }
    return found
  }
  async function teamAuthorize(action, documentId, { timeoutMs = 5000 } = {}) {
    const teamActive = process.env.JUSCITE_TEAM_MODE === '1', base = str(process.env.JUSCITE_RUNTIME_URL)
    if (!base) { if (teamActive) throw docsErrorNamed('团队授权地址不可用，拒绝越权', 403, 'team_authorize_unavailable'); return { configured: false, allowed: true } }
    const headers = new Headers(ctx.connection?.requestHeaders?.() ?? {})
    if (!headers.get('cookie') && teamActive) throw docsErrorNamed('缺少团队身份凭据', 403, 'no_permission')
    const token = str(process.env.JUSCITE_RUNTIME_TOKEN)
    if (token) headers.set('authorization', `Bearer ${token}`)
    let res
    try {
      res = await fetch(`${base}/v1/dsh/plugin-api/api/juscite-workspace/team/authorize`, {
        method: 'POST', headers: { ...Object.fromEntries(headers.entries()), 'content-type': 'application/json' },
        body: JSON.stringify({ action, kind: 'document', resourceId: String(documentId ?? '') }), signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      throw docsErrorNamed(teamActive ? '团队授权服务不可达或超时，拒绝写入' : '无法确认团队授权状态，拒绝操作', 403, 'team_authorize_unavailable')
    }
    const payload = await res.json().catch(() => ({}))
    if (res.status === 404 && payload?.code === 'team_not_configured' && !teamActive) return { configured: false, allowed: true }
    if (!res.ok || payload?.allowed !== true) {
      throw docsErrorNamed(String(payload?.code ?? payload?.reason ?? '无权执行此操作'), res.status === 404 && payload?.reason === 'not-found' ? 404 : 403, String(payload?.code ?? 'no_permission'))
    }
    return { configured: true, allowed: true, role: payload.role }
  }
  async function updateGoverned(id, patch, signal) {
    if (governance.team() || governance.managed(id)) {
      const a = await governance.authorize(id, 'edit', signal)
      if (governance.team() && !governance.managed(id)) await teamAuthorize('write', id)
      if (governance.role(id, a) !== 'owner' && (!Number.isSafeInteger(patch.expected_revision) || Object.keys(patch).some((k) => !['content', 'title', 'expected_revision', 'note'].includes(k)))) {
        throw docsError('成员须指定版本且仅可修改正文或标题', 403)
      }
      if ([patch.case_id, patch.caseId].some((v) => v !== undefined && v !== docs.getDocument(id).case_id)) throw docsError('请先完成文书权限迁移', 403)
      governance.unlocked(id)
    }
    return docs.updateDocument(id, patch)
  }
  return { visibleDocuments, teamAuthorize, updateGoverned }
}

async function readCitationEntry(entry, input, request, { db, docxService, readCaseDocument }) {
  const call = (p, b) => businessRequest('/v1/dsh/plugin-api/api/' + p, b, request.headers, request.signal)
  const { sourceID, document_id, revision } = entry
  if (entry.kind === 'law') {
    const law = await call('juscite-legal/laws/documents?' + new URLSearchParams({ id: sourceID, asOf: entry.asOf ?? '' }))
    if (!law.ok || !law.id || law.id !== sourceID || revision !== law.id) return { reason: 'citation_revision_mismatch' }
    const matches = law.articles.filter((a) => a.articleNo && a.articleNo === entry.articleNo)
    const art = matches.length === 1 ? matches[0] : null
    return { status: 'read', sourceID, revision, title: law.title, text: art?.content, format: 'law', articleValid: art ? true : (law.capped || law.contentAvailability !== 'full_text' ? 'not_assessed' : false), legalEffect: entry.asOf ? (law.citation?.decision ?? 'UNKNOWN') : 'UNKNOWN' }
  }
  if (!document_id) return call('juscite-workspace/citations/verify', { caseId: input.caseId, relPath: sourceID, revision, readForLocator: true, preview: input.preview === true, readForVerification: !!(input.threadId || input.turnId), threadId: input.threadId, turnId: input.turnId })
  if (!Number.isSafeInteger(Number(revision)) || Number(revision) < 1) return { reason: 'citation_revision_required' }
  const doc = await readCaseDocument(document_id, [input.caseId], request.signal)
  if (!doc || doc.deleted_at || (input.caseId && doc.case_id !== input.caseId)) return { reason: 'citation_case_denied' }
  const row = doc.revision === Number(revision) ? doc : db.prepare('SELECT title,revision,attachment_path,content FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(document_id, Number(revision))
  if (!row) return { reason: 'historical_revision_unavailable' }
  let text = row.content
  if (row.attachment_path) {
    const opened = docxService.open({ documentId: document_id, revision: row.revision })
    text = extractDocxCitationStories(Buffer.from(opened.contentBase64, 'base64')).filter((s) => s.story === 'body').map((s) => s.text).join('\n')
  }
  return { status: 'read', sourceID: document_id, revision: row.revision, title: row.title, text, format: row.attachment_path ? 'docx' : 'txt' }
}

function mountPlaybooksAndRulebooks(ctx, { db, docs, docxService, apiRoute, json }) {
  const playbooks = createPlaybooksService({ db, docs, docx: docxService, defineTool })
  const rulebooks = createRulebooksService({ db, docs, docx: docxService, playbooks, completeViaPi })
  apiRoute('/playbooks/list', ['GET', 'HEAD'], () => json(playbooks.list()))
  apiRoute('/playbooks/get', ['GET', 'HEAD'], (req) => json(playbooks.get(queryOf(req))))
  apiRoute('/playbooks/imports', ['GET', 'HEAD'], () => json({ ok: true, items: playbooks.imports() }))
  apiRoute('/playbooks/import', ['GET', 'HEAD'], (req) => json(playbooks.getImport(queryOf(req))))
  apiRoute('/playbooks/versions', ['GET', 'HEAD'], (req) => json({ ok: true, items: playbooks.versions(queryOf(req)) }))
  apiRoute('/playbooks/save', ['POST'], async (req) => json(playbooks.save(await req.json(), { signal: req.signal })))
  apiRoute('/playbooks/replace', ['POST'], async (req) => json(await playbooks.compileImport(await req.json(), { signal: req.signal })))
  apiRoute('/playbooks/share', ['POST'], async (req) => json(playbooks.share(await req.json())))
  apiRoute('/playbooks/share/revoke', ['POST'], async (req) => json(playbooks.revokeShare(await req.json())))
  apiRoute('/playbooks/import-compile', ['POST'], async (req) => json(await playbooks.compileImport(await req.json(), { signal: req.signal })))
  apiRoute('/playbooks/run', ['POST'], async (req) => {
    const b = await req.json()
    return json(await (b.resumeRunId ? playbooks.resumeRun({ ...b, runId: b.resumeRunId }, { signal: req.signal }) : playbooks.runPlaybookReview(b, { signal: req.signal })))
  })
  apiRoute('/playbooks/runs', ['GET', 'HEAD'], (req) => json({ ok: true, items: playbooks.runs(queryOf(req)) }))
  apiRoute('/playbooks/status', ['GET', 'HEAD'], (req) => {
    const q = queryOf(req)
    if (q.runId) return json(playbooks.getRun({ id: q.runId }))
    if (q.importId) return json(playbooks.getImport({ id: q.importId }))
    if (q.playbookId) return json({ ok: true, runs: playbooks.runs(q), imports: playbooks.imports().filter((r) => r.playbookId === q.playbookId) })
    return json({ ok: true, runs: [], imports: [] })
  })
  apiRoute('/playbooks/cancel', ['POST'], async (req) => json(await playbooks.cancelRun(await req.json())))
  apiRoute('/rulebooks/generate', ['POST'], async (req) => json(await rulebooks.generateRulebook(await req.json(), { signal: req.signal })))
  apiRoute('/rulebooks/confirm', ['POST'], async (req) => json(rulebooks.confirmRulebook(await req.json())))
  ctx.tools.register(defineTool({
    name: 'run_playbook',
    description: '对指定文书发起 Playbook 规则库审查：逐规则给出状态、原文引用、位置、分析与建议语言；可写建议修改为 Word 原生修订。',
    parameters: { playbook_id: { type: 'string', required: true }, document_id: { type: 'string', required: true }, review_mode: { type: 'string', enum: ['strict', 'permissive'] }, review_scope: { type: 'string', enum: ['full', 'issues'] }, instructions: { type: 'string' } },
    policy: 'on-request',
    output: { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v) }] },
    execute: (a, exec) => playbooks.runPlaybookReview({ playbookId: a?.playbook_id, documentId: a?.document_id, reviewMode: a?.review_mode, reviewScope: a?.review_scope, instructions: a?.instructions }, exec),
    presentCall: () => ({ card: 'generic', title: 'Playbook 审查', kind: 'other' }),
  }))
}

function mountStructuralAndComparison(ctx, { db, docs, docxService, apiRoute, json }) {
  const structural = createStructuralProposalService({ db, docs, docx: docxService })
  const comparison = createComparisonService({ db, docx: docxService })
  mountDocumentOperations(ctx, { apiRoute, json, defineTool, docs, docx: docxService, comparison, structural, db })
  apiRoute('/structural-targets', ['POST'], async (req) => json(await structural.targets(await req.json())))
  apiRoute('/structural-prepare', ['POST'], async (req) => json(await structural.prepare(await req.json(), { signal: req.signal })))
  apiRoute('/structural-apply', ['POST'], async (req) => json(await structural.apply(await req.json(), { signal: req.signal })))
  apiRoute('/structural-decide', ['POST'], async (req) => json(await structural.decide(await req.json(), { signal: req.signal })))
  apiRoute('/structural-list', ['GET'], async (req) => json(structural.list(queryOf(req))))
  apiRoute('/compare', ['POST'], async (req) => json(await comparison.compare(await req.json(), { signal: req.signal })))
  apiRoute('/comparison/run', ['POST'], async (req) => json(await comparison.runCompare(await req.json(), { signal: req.signal })))
  apiRoute('/comparison/table', ['POST'], async (req) => json(await comparison.multiDocTableInputs(await req.json(), { signal: req.signal })))
  ctx.tools.register(defineTool({
    name: 'version_compare',
    description: '输出带 diff_id 的逐条差异与可下载红线 DOCX，不改原稿。支持任意两版比对、交换方向、保留既有未决修订与过期版本 CAS 409。',
    parameters: { document_id: { type: 'string' }, expected_revision: { type: 'number' }, right_document_id: { type: 'string' }, right_revision: { type: 'number' }, mode: { type: 'string', enum: ['redline', 'text'] } },
    execute: (a, exec) => comparison.runCompare({ documentId: a.document_id, expectedRevision: a.expected_revision, rightDocumentId: a.right_document_id, rightRevision: a.right_revision, mode: a.mode || 'redline' }, { signal: exec.signal }),
    presentCall: () => ({ card: 'generic', title: '双版本比对', kind: 'read' }),
  }))
}

function mountExchangesAndDraftJobs(ctx, { db, dbPath, docs, docxService, governance, apiRoute, json }) {
  const exchanges = createExchangesService({
    db, docs, docx: docxService,
    adapter: { readVersion: (id, rev) => { try { return new Uint8Array(Buffer.from(docxService.open({ documentId: id, revision: Number(rev) }).contentBase64, 'base64')) } catch { return null } }, suggest: null },
  })
  const clauseHistory = createClauseHistoryService({ db, docx: docxService })
  const markup = createMarkupService({ db, docs, docx: docxService })
  if (ctx.connection.bindSharedDocuments) ctx.effect(() => registerShareDocuments(ctx.connection, { db, docs, docx: docxService, createMarkupService, verifyShare: governance.verifyShare }))
  mountProposalsService(ctx, { db, docs, docx: docxService, apiRoute, json })
  apiRoute('/exchanges-prepare', ['POST'], async (req) => json(exchanges.prepareDownload(await req.json())))
  apiRoute('/exchanges-sent', ['POST'], async (req) => json(exchanges.registerSent(await req.json())))
  apiRoute('/exchanges-received', ['POST'], async (req) => json(await exchanges.registerReceived(await req.json())))
  apiRoute('/exchanges-relink', ['POST'], async (req) => json(exchanges.relinkBranch(await req.json())))
  apiRoute('/exchanges-list', ['GET', 'HEAD'], async (req) => json(exchanges.list(queryOf(req))))
  apiRoute('/clause-history', ['POST'], async (req) => json(await clauseHistory.readClauseHistory(await req.json())))
  apiRoute('/clause-history/source', ['POST'], async (req) => json(await clauseHistory.readClauseHistorySource(await req.json())))
  apiRoute('/markup-list', ['GET', 'HEAD'], async (req) => json(await markup.list(queryOf(req))))
  apiRoute('/markup-decide', ['POST'], async (req) => json(await markup.decisions(await req.json(), { signal: req.signal })))
  apiRoute('/markup-replies', ['POST'], async (req) => json(await markup.replies(await req.json())))
  mountDrafting(ctx, { apiRoute, json, db, docs, docx: docxService, markup, businessRequest })
  mountDraftingRuns(ctx, { apiRoute, json, service: createDraftingRunsService({ db, docs, docx: docxService, dbPath, request: businessRequest }) })
  mountDocumentAiSessions(ctx, { apiRoute, json, service: createDocumentAiSessionsService({ db, docs, request: businessRequest }) })
  const docHost = () => { const f = ctx.modelText?.document; if (!f || typeof f.turn !== 'function') throw docsError('文书会话宿主入口不可用（ctx.modelText.document 未接线）', 503); return f }
  const draftJobs = createDraftingJobsService({
    db, docs,
    ensureThread: async (doc) => {
      const ex = docxService.threadOf({ documentId: doc.id }).thread; if (ex) return ex.threadId
      const c = await docHost().createThread({ documentId: doc.id, title: `${doc.title || '文书'} · AI 会话` })
      if (!c?.threadId) throw docsError('宿主未返回文书专属线程 ID', 502)
      docxService.bindThread({ documentId: doc.id, threadId: c.threadId, baseRevision: doc.revision })
      return c.threadId
    },
    startTurn: async ({ documentId, threadId, prompt }) => {
      const d = docs.getDocument(documentId)
      return (await docHost().turn({ documentId, threadId, prompt, displayText: `起草：${prompt.slice(0, 60)}`, documentContext: { documentId, revision: d.revision, title: d.title || '', text: '', contentComplete: true, frozenReferences: [] }, toolPolicy: { allow: ['docx_read', 'docx_edit'] }, memoryPolicy: 'none' })).turnId
    },
    readTurns: async ({ documentId, threadId }) => (await docHost().read({ documentId, threadId })).turns,
    interruptTurn: (p) => docHost().interrupt(p),
  })
  ctx.effect(() => () => draftJobs.dispose())
  draftJobs.resumeInterrupted()
  apiRoute('/draft-jobs/start', ['POST'], async (req) => json(await draftJobs.startJob((await req.json()) ?? {})))
  apiRoute('/draft-jobs/get', ['GET', 'HEAD'], async (req) => { const q = queryOf(req), d = str(q.documentId ?? q.document_id); return json(d ? draftJobs.listJobs({ documentId: d, caseId: str(q.caseId) }) : draftJobs.pollJob(str(q.draftId))) })
  apiRoute('/draft-jobs/cancel', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json(await draftJobs.cancelJob(str(b.draftId), { settleMs: b.settleMs })) })
  apiRoute('/draft-jobs/retry', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json(await draftJobs.retrySection(str(b.draftId), b.sectionIndex)) })
  apiRoute('/doc-ai-session/bind', ['POST'], async (req) => json(docs.bindDocAiSession((await req.json()) ?? {})))
  apiRoute('/doc-ai-session/get', ['GET', 'HEAD'], async (req) => { const q = queryOf(req); return json(docs.getDocAiSession({ documentId: str(q.documentId ?? q.id), caseId: str(q.caseId) })) })
}

export function mountPlaybooksComparisonDrafts(ctx, deps) {
  const { db, docs, docxService, formsService, blocksService, apiRoute, json, readCaseDocument } = deps
  apiRoute('/citations/verify', ['POST'], async (req) => {
    const input = await req.json()
    return json(await verifyDocumentCitations(input, (e) => readCitationEntry(e, input, req, { db, docxService, readCaseDocument }), req.signal))
  })
  mountPlaybooksAndRulebooks(ctx, deps)
  mountTemplateBatches(ctx, { db, docs, docxService, apiRoute, json, defineTool })
  mountFormsRoutes(ctx, { formsService, apiRoute, json })
  mountBlocksRoutes(ctx, { blocksService, apiRoute, json })
  mountStructuralAndComparison(ctx, deps)
  mountExchangesAndDraftJobs(ctx, deps)
}
