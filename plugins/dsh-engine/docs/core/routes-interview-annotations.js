// Interview wizard, template/answer drafts, OCR/annotations/context/preview, external-edit, and doc-actions routes.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountProposals } from '../proposals.js'
import { mountOcrPipeline } from '../ocr-pipeline.js'
import { mountAnnotations, createAnnotationsService, annotationRelations, createAnnotationSpans } from '../annotations.js'
import { mountDocsTagging } from '../tagging.js'
import { createInterviewService } from '../template-interview.js'
import { createDraftsService } from '../drafts.js'
import { mountContext } from '../context.js'
import { mountPreview } from '../preview.js'
import { mountSourceDocuments } from '../source-documents.mjs'
import { createExternalEditService, registerExternalEditRoutes } from '../external-edit.js'
import { createActionsService } from '../actions.js'
import { completeTurn } from '../upstream/juscite/pi-adapter.js'

const w52Body = async (req) => { const raw = await req.text(); return raw.trim() ? JSON.parse(raw) : {} }

function mountInterviewAndDraftRoutes({ db, docs, apiRoute, json }) {
  const iv = createInterviewService({ db, docs }), dr = createDraftsService({ db, docs })
  const route = (path, methods, fn) => apiRoute(path, methods, async (req) => {
    try { const r = await fn(req); return r instanceof Response ? r : json(r) }
    catch (e) { return json({ ok: false, code: e?.code || 'docs_error', error: e instanceof Error ? e.message : String(e), ...(e?.extra ?? {}) }, e?.docsStatus || e?.status || (e instanceof SyntaxError ? 400 : 500)) }
  })
  route('/interview/start', ['POST'], async (req) => iv.startInterview(await w52Body(req)))
  route('/interview/get', ['GET', 'HEAD'], async (req) => {
    const st = iv.getInterview(new URL(req.url).searchParams.get('chatId') || '')
    return st ? { ok: true, interview: st } : json({ ok: false, code: 'interview_not_found', error: '访谈会话不存在' }, 404)
  })
  route('/interview/answer', ['POST'], async (req) => iv.answerInterview(await w52Body(req)))
  route('/interview/skip', ['POST'], async (req) => iv.skipInterview((await w52Body(req)).chatId))
  route('/interview/cancel', ['POST'], async (req) => iv.cancelInterview((await w52Body(req)).chatId))
  route('/interview/resume', ['POST'], async (req) => iv.resumeInterview((await w52Body(req)).chatId))
  route('/interview/complete', ['POST'], async (req) => iv.completeInterview(await w52Body(req)))
  route('/interview/learn-candidate', ['POST'], async (req) => iv.extractTemplateLearnCandidate(await w52Body(req)))
  route('/interview/learn-confirm', ['POST'], async (req) => iv.confirmLearnTemplate(await w52Body(req)))
  route('/drafts/answers/get', ['GET', 'HEAD'], async (req) => { const sp = new URL(req.url).searchParams; return { ok: true, ...dr.readDraft(sp.get('draftId') || '', sp.get('scope') || '') } })
  route('/drafts/answers/save', ['POST'], async (req) => { const b = await w52Body(req); return { ok: true, ...dr.saveDraftAnswers(b.draftId, b.scope, { answers: b.answers, revision: b.revision }) } })
  route('/drafts/answers/clear', ['POST'], async (req) => { const b = await w52Body(req); return { ok: true, ...dr.clearDraftScope(b.draftId, b.scope) } })
  route('/drafts/answers/delete-session', ['POST'], async (req) => { const b = await w52Body(req); return { ok: true, ...dr.deleteSessionAnswerDrafts(b.draftId, b.sessionId) } })
  route('/drafts/templates/create', ['POST'], async (req) => ({ ok: true, draft: dr.createTemplateDraft(await w52Body(req)) }))
  route('/drafts/templates/list', ['GET', 'HEAD'], async () => ({ ok: true, ...dr.listTemplateDrafts() }))
  route('/drafts/templates/get', ['GET', 'HEAD'], async (req) => { const sp = new URL(req.url).searchParams; return { ok: true, draft: dr.getTemplateDraft(sp.get('id') || '', sp.get('includeBytes') === '1') } })
  route('/drafts/templates/update', ['POST'], async (req) => { const b = await w52Body(req); return { ok: true, draft: dr.updateTemplateDraft(b.id, b) } })
  route('/drafts/templates/attach', ['POST'], async (req) => { const b = await w52Body(req); return { ok: true, ...dr.attachDraftFile(b.id, b.attachment ?? b) } })
  route('/drafts/templates/detach', ['POST'], async (req) => { const b = await w52Body(req); return { ok: true, ...dr.detachDraftFile(b.id, b.attachmentId) } })
  route('/drafts/templates/publish', ['POST'], async (req) => { const b = await w52Body(req); return { ok: true, ...dr.publishTemplateDraft(b.id, b) } })
  route('/drafts/templates/instantiate', ['POST'], async (req) => ({ ok: true, ...dr.instantiateFromSharedTemplate(await w52Body(req)) }))
}

export function mountInterviewAndAnnotations(ctx, { db, docs, docxService, config, apiRoute, json }) {
  mountProposals(ctx, { db, apiRoute, json, docs })
  mountOcrPipeline(ctx, { apiRoute, json, defineTool, exportsDir: docs.exportRoot() })
  mountAnnotations(ctx, { db, apiRoute, json, defineTool, docs })
  mountDocsTagging(ctx, { db })
  mountInterviewAndDraftRoutes({ db, docs, apiRoute, json })
  docs.annotationRelations = annotationRelations({ db, docs, apiRoute, json })
  mountContext(ctx, { db, apiRoute, json, docs })
  mountPreview(ctx, { db, apiRoute, json, docs, pi: ctx.modelText })
  mountSourceDocuments({ apiRoute, json, sourceDocuments: config?.sourceDocuments })
  const externalEdit = createExternalEditService({ db, docx: docxService, shellOpen: typeof config?.shellOpen === 'function' ? config.shellOpen : null })
  ctx.effect(() => () => externalEdit.close())
  const annotations = createAnnotationsService({ db, docs })
  docs.actions = createActionsService({ db, docs, annotations, researchRunner: completeTurn, assertOutbound: (d) => ctx.connection.assertOutbound(d) })
  docs.actions.mount(apiRoute, json)
  ctx.effect(() => () => docs.actions.close())
  const qOf = (req) => Object.fromEntries(new URL(req.url).searchParams)
  apiRoute('/external-edit/open', ['POST'], async (req) => json(await externalEdit.openSession(await req.json())))
  apiRoute('/external-edit/status', ['GET', 'HEAD'], async (req) => json(externalEdit.status(qOf(req))))
  apiRoute('/external-edit/finish', ['POST'], async (req) => json(await externalEdit.finish(await req.json())))
  apiRoute('/external-edit/recover', ['POST'], async (req) => json(await externalEdit.recover(await req.json())))
  registerExternalEditRoutes(ctx, { docs: externalEdit })
  apiRoute('/annotations/carry', ['POST'], async (req) => json(annotations.carryVersion(await req.json())))
  apiRoute('/annotations/propose', ['POST'], async (req) => json(annotations.propose(await req.json())))
  apiRoute('/annotations/decisions', ['GET', 'HEAD'], async (req) => json(annotations.humanAnnotations(qOf(req))))
  const annotationSpans = createAnnotationSpans({ db, docs })
  docs.annotationSpans = annotationSpans
  apiRoute('/annotations/spans/list', ['GET', 'HEAD'], async (req) => json(annotationSpans.listAnnotations(qOf(req))))
  apiRoute('/annotations/spans/create', ['POST'], async (req) => json(annotationSpans.createAnnotation((await req.json()) ?? {})))
  apiRoute('/annotations/spans/review', ['POST'], async (req) => json(annotationSpans.reviewDecision((await req.json()) ?? {})))
  apiRoute('/annotations/spans/reviews', ['GET', 'HEAD'], async (req) => json(annotationSpans.reviewLog(qOf(req))))
}
