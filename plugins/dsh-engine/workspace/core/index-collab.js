import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { registerImageTools } from '../images.js'
import { registerChangeRoutes } from '../changes.js'
import { mountWorkspaceGovernance } from '../confirmations.js'
import { registerDocumentTools, registerCaseDocumentFindFace } from '../documents.js'
import { createSelectedMaterials, registerPresentTool, registerObjectOwnershipResolver, releaseObjectOwnershipResolvers } from '../selected-materials.js'
import { createCitationsService } from '../citations.js'
import { extractFile } from '../extract.mjs'
import { registerFiles } from '../files.js'
import { registerFilesBatch } from '../files-batch.js'
import { createRenameBatchesService, mountRenameBatches } from '../rename-batches.js'
import { mountResearchJobs, loopback, artifactIntentFromUserMessage } from '../research.js'
import { registerBrowserTool } from '../browser.js'
import { registerComputerUse } from '../computer-use.js'
import { createChannelsService, mountChannelRoutes } from '../channels.js'
import { registerYuanbaoTools } from '../channels/yuanbao-tools.js'
import { readWorkspacePath, resolveInside } from './ws-paths.js'
import { readTextFile } from './ws-files.js'

function mountDerivedWorkspaceRoutes({ apiRoute, json, derivedDocuments, researchDelivery }) {
  apiRoute('/derived-workspace/list', ['GET', 'HEAD'], async request => {
    const u = new URL(request.url)
    const scope = await derivedDocuments.resolveScopeForRequest({ threadId: u.searchParams.get('threadId') ?? u.searchParams.get('thread_id') ?? '', caseId: u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? '', signal: request.signal })
    return json(await derivedDocuments.listForScope(scope))
  })
  apiRoute('/derived-workspace/edit-target', ['POST'], async request => {
    const b = (await request.json()) ?? {}
    return json(await derivedDocuments.setEditTarget({ threadId: b.threadId ?? b.thread_id ?? '', editingDocumentId: b.editingDocumentId ?? b.editing_document_id ?? '', allowNewWorkspaceFile: b.allowNewWorkspaceFile ?? b.allow_new_workspace_file ?? false, signal: request.signal }))
  })
  apiRoute('/derived-workspace/copy', ['POST'], async request => {
    const b = (await request.json()) ?? {}
    return json(await derivedDocuments.copyFromSource({ threadId: b.threadId ?? b.thread_id ?? '', sourceDocumentId: b.sourceDocumentId ?? b.source_document_id ?? b.documentId ?? '', title: b.title, signal: request.signal }))
  })
  apiRoute('/derived-workspace/archive', ['POST'], async request => {
    const b = (await request.json()) ?? {}
    return json(await derivedDocuments.archive({ threadId: b.threadId ?? b.thread_id ?? '', args: { document_id: b.documentId ?? b.document_id ?? '' }, signal: request.signal }))
  })
  apiRoute('/derived-workspace/deliver', ['POST'], async request => {
    const b = (await request.json()) ?? {}, intent = b.intent !== undefined ? b.intent : artifactIntentFromUserMessage(String(b.message ?? ''), b.prefs ?? {})
    const result = await researchDelivery.deliver({ jobId: b.jobId ?? b.job_id ?? '', title: b.title ?? '研究报告', content: b.content ?? b.report ?? '', caseId: b.caseId ?? b.case_id ?? '', reportDocId: b.reportDocId ?? b.report_doc_id ?? '', expectedRevision: b.expectedRevision ?? b.expected_revision, intent, askUserPresent: b.askUserPresent === true || b.ask_user_present === true, outputIncomplete: b.outputIncomplete === true || b.output_incomplete === true, cancelled: b.cancelled === true, docx: b.docx, signal: request.signal })
    return json({ ...result, intent })
  })
  apiRoute('/derived-workspace/delivery-status', ['GET', 'HEAD'], async request => {
    const u = new URL(request.url)
    return json(researchDelivery.status(u.searchParams.get('jobId') ?? u.searchParams.get('job_id') ?? ''))
  })
}

async function piModelComplete({ prompt, caseId, signal } = {}) {
  const book = await loopback('/v1/juscite.settings.book/provider', { signal }).catch(() => null)
  if (!book?.primary?.providerId) throw Object.assign(new Error('模型未配置'), { code: 'model_unavailable', workspaceStatus: 503 })
  const thread = await loopback('/v1/threads', { method: 'POST', body: { title: '案卷改名候选', mode: 'agent' }, signal })
  if (!thread?.id) throw Object.assign(new Error('模型会话未建立'), { code: 'model_unavailable', workspaceStatus: 502 })
  try { await loopback('/v1/threads/' + encodeURIComponent(thread.id), { method: 'PATCH', body: { caseId }, signal }) } catch (e) { if (e?.workspaceStatus !== 404) throw e }
  const receipt = await loopback(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, { method: 'POST', signal, body: { prompt, displayText: '案卷改名候选', mode: 'agent', toolPolicy: 'none', memoryPolicy: 'none', clientRequestId: 'rename-batches:' + randomUUID() } })
  const turnId = receipt?.turnId ?? receipt?.id
  if (!turnId) throw Object.assign(new Error('模型回合未建立'), { code: 'model_unavailable', workspaceStatus: 502 })
  let turn = null
  for (let i = 0; i < 3000; i++) {
    signal?.throwIfAborted?.()
    turn = await loopback(`/v1/threads/${encodeURIComponent(thread.id)}/turns/${encodeURIComponent(turnId)}`, { signal })
    if (['completed', 'failed', 'aborted', 'cancelled', 'interrupted'].includes(turn?.status)) break
    await new Promise(r => setTimeout(r, 20))
  }
  if (turn?.status === 'completed') {
    const text = (turn.items || []).filter(item => item?.kind === 'assistant_text').map(item => item.text || '').join('') || (typeof turn.text === 'string' ? turn.text : '') || (turn.structuredOutput?.value !== undefined ? JSON.stringify(turn.structuredOutput.value) : '')
    return { text }
  }
  if (['aborted', 'cancelled', 'interrupted'].includes(turn?.status)) throw Object.assign(new Error('模型回合已取消'), { code: 'cancelled' })
  throw Object.assign(new Error('模型回合未完成：' + (turn?.status || 'timeout')), { code: 'model_failed', workspaceStatus: 502 })
}

function registerOwnershipResolvers(ctx) {
  const hdrs = () => ({ accept: 'application/json', ...(process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN } : {}) })
  const fetchJson = async path => {
    const base = process.env.JUSCITE_RUNTIME_URL
    if (!base) return null
    const res = await fetch(new URL(path, base), { headers: hdrs(), redirect: 'error', signal: AbortSignal.timeout(5000) })
    return res.ok ? res.json() : null
  }
  const resolveThreadOwner = async id => { try { return (await fetchJson('/v1/threads/' + encodeURIComponent(id)))?.caseId ?? null } catch { return null } }
  const resolveDocumentOwner = async id => { try { const v = await fetchJson('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(id)); return v?.document?.case_id ?? v?.document?.caseId ?? null } catch { return null } }
  const resolveAttachmentOwner = async id => {
    try {
      const v = await fetchJson('/v1/attachments/' + encodeURIComponent(id)), a = v?.attachment ?? v
      return a?.caseId || (a?.threadId ? await resolveThreadOwner(a.threadId) : null)
    } catch { return null }
  }
  const kinds = ['thread', 'session', 'attachment', 'document', 'doc', 'selection', 'quote']
  registerObjectOwnershipResolver('thread', resolveThreadOwner)
  registerObjectOwnershipResolver('session', resolveThreadOwner)
  registerObjectOwnershipResolver('attachment', resolveAttachmentOwner)
  registerObjectOwnershipResolver('document', resolveDocumentOwner)
  registerObjectOwnershipResolver('doc', resolveDocumentOwner)
  ctx.effect(() => () => releaseObjectOwnershipResolvers(kinds))
}

async function handleCitationRequest(citationsService, action, args, signal, headers, exec) {
  signal?.throwIfAborted()
  const { caseId, relPath, quote, revision, occurrence, near } = args, denied = { status: 'unverified', reason: 'citation_case_denied' }
  if (!caseId || typeof caseId !== 'string') return denied
  try {
    if (exec || args.readForVerification === true) {
      const { threadId, turnId } = exec ?? args
      if (!threadId || !turnId) return denied
      const thread = await loopback('/v1/threads/' + encodeURIComponent(threadId), { signal, requestHeaders: headers })
      if (thread.id !== threadId || thread.caseId !== caseId || !thread.turns?.some(t => t.id === turnId && t.threadId === threadId && !t.background && t.status === 'running')) return denied
    }
    const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: caseId }), { signal, requestHeaders: headers })
    if (owner.case?.id !== caseId) return denied
  } catch { signal?.throwIfAborted(); return denied }
  if (!exec && action === 'verify' && (args.readForVerification === true || args.readForLocator === true)) {
    return citationsService.readSource(caseId, relPath, revision, signal, args.readForLocator === true ? (args.preview === true ? 'preview' : 'verify') : undefined)
  }
  if (action === 'anchor' && Array.isArray(args.quotes)) return citationsService.anchorCitations(args, { signal })
  if (action === 'verify' && Array.isArray(args.citations)) return citationsService.verifyQuotes(args, { signal })
  return citationsService[action === 'anchor' ? 'anchorQuote' : 'verifyQuote'](caseId, relPath, quote, { near, occurrence, revision }, signal)
}

export function mountCollabAndChannels(ctx, config, env) {
  const { dataDir, team, access, authorize, connection, changes, privacyService, materialVideo, sessions, materialJobs, researchService, apiRoute, json } = env
  mountDerivedWorkspaceRoutes(env)
  const filesBatch = registerFilesBatch(ctx, { dataDir, defineTool, materialJobs, readWorkspacePath })
  registerFiles(ctx, { dataDir, defineTool, materialJobs, batch: filesBatch, readWorkspacePath, resolveInside, team, access, keychain: ctx.keychain, apiRoute, assertOutbound: host => ctx.connection.assertOutbound(host) })
  const renameBatches = createRenameBatchesService({ dataDir, defineTool, modelComplete: piModelComplete, materialJobs, readWorkspacePath })
  mountRenameBatches(ctx, renameBatches, { apiRoute })
  ctx.effect(() => () => renameBatches.close())
  const materials = createSelectedMaterials({ dataDir, readWorkspacePath, resolveInside, video: materialVideo, db: sessions.db })
  env.materials = materials
  registerOwnershipResolvers(ctx)
  registerPresentTool(ctx, materials, { defineTool, apiRoute, json })
  registerChangeRoutes({ changes, materials, apiRoute, json })
  registerImageTools(ctx, { dataDir, defineTool, materials, apiRoute, json, media: materialVideo.imageMedia })
  registerBrowserTool(ctx, { defineTool, apiRoute, json, materials, access, team, dataDir, controllers: config.browserControllers, network: config.browserNetwork })
  registerComputerUse(ctx, { apiRoute, json, access })
  const auditOutbound = mountWorkspaceGovernance(ctx, { materials, sessions, apiRoute, json, privacyService, video: materialVideo })
  const channelsService = createChannelsService({ ...connection, materials, sessions, auditOutbound, requestOwner: loopback, authorize, access })
  mountChannelRoutes(ctx, { apiRoute, json, service: channelsService })
  registerYuanbaoTools(ctx, { service: channelsService, defineTool })
  const citationsService = createCitationsService({ readWorkspacePath })
  apiRoute('/documents/locate', ['POST'], async request => json(await researchService.locateExcerpt(await request.json(), new Headers(ctx.connection.requestHeaders?.() ?? request.headers), request.signal)))
  env.documentTools = registerDocumentTools(ctx, { materials, sessions, citationsService, defineTool, apiRoute, json, loopback, createCitationsService })
  registerCaseDocumentFindFace(ctx, { readWorkspacePath, resolveInside, readTextFile, extractFile, defineTool, apiRoute, json })
  mountResearchJobs(ctx, { documents: env.documentTools, allow: config.researchReadOnlyTools })
  for (const [action, tool] of [['anchor', 'workspace_cite'], ['verify', 'workspace_verify_quote']]) {
    apiRoute('/citations/' + action, ['POST'], async request => json(await handleCitationRequest(citationsService, action, await request.json(), request.signal, request.headers)))
    ctx.tools.register(defineTool({
      name: tool, description: (action === 'anchor' ? '报告放置前锚定' : '独立复核') + '本案原件逐字引语。仅 verbatim_verified 可引用，歧义须明确选择，不判断法律效果。',
      parameters: { caseId: { type: 'string', required: true }, relPath: { type: 'string', required: true }, quote: { type: 'string', required: true }, revision: { type: 'string' }, near: { type: 'integer' }, occurrence: { type: 'integer' } },
      execute: (args, exec) => handleCitationRequest(citationsService, action, args, exec?.signal, new Headers(ctx.connection.requestHeaders()), exec ?? {}),
      presentCall: () => ({ card: 'generic', title: '案卷引语核验', kind: 'read' }),
    }))
  }
}
