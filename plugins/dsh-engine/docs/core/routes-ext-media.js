// Signatures mounts, presign/extsign, PPTX, export-conversation, answer validation, and research-report routes.
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountSignatures, mountSignatureWidgetsRoutes, mountSignWorkflowRoutes, mountSignatureViews, mountSignatureProfileRoutes } from '../signatures.js'
import { mountTextBlockRoutes } from '../text-blocks.js'
import { mountSigningRoutes } from '../signing.js'
import { createTemplateAssetService, mountTemplateAssetRoutes } from '../template-assets.js'
import { mountBuiltinWorkflows } from '../matrix.js'
import { createShareProvider, presignShare, createExtSignService } from '../share-provider.js'
import { buildPptxPresentation, PptxEmptyError } from '../pptx.mjs'
import { assembleConversationMarkdown, exportConversation } from '../upstream/doc-formatter/services/ai-assistant/conversationExportService.js'
import { validateAnswerBundle } from '../upstream/doc-formatter/services/ai-assistant/answerValidationService.js'
import { createResearchReportService } from '../research-report.js'
import { completeTurn } from '../upstream/juscite/pi-adapter.js'
import { str } from '../shared/utils.js'
import { docsErrorNamed } from './schemas.js'
import { buildContentDisposition, buildDocx, buildZip } from './zip-docx.js'

function createDefaultSignMailTransport(config) {
  if (typeof config?.signMailTransport === 'function') return config.signMailTransport
  return async (payload) => {
    const base = process.env.JUSCITE_RUNTIME_URL
    if (!base) throw Object.assign(new Error('邮件发送通道未配置'), { code: 'smtp_not_configured', status: 503, docsStatus: 503 })
    let resp
    try {
      const headers = { 'content-type': 'application/json', ...(process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}` } : {}) }
      resp = await fetch(new URL('/v1/runtime/mail/send', base), { method: 'POST', headers, body: JSON.stringify(payload ?? {}), redirect: 'error' })
    } catch (err) { throw Object.assign(new Error(`邮件发送通道未连接：${err?.message || err}`), { code: 'smtp_not_configured', status: 503, docsStatus: 503 }) }
    const data = await resp.json().catch(() => ({}))
    if (resp.status === 404 || resp.status === 503 || data?.code === 'smtp_not_configured') throw Object.assign(new Error(data?.error || data?.message || '邮件发送通道未配置'), { code: 'smtp_not_configured', status: 503, docsStatus: 503 })
    if (!resp.ok || data?.ok === false) throw Object.assign(new Error(data?.error || data?.message || `邮件发送失败 HTTP ${resp.status}`), { code: data?.code || 'mail_send_failed', status: resp.status || 502 })
    return { status: data?.status || 'sent', messageId: data?.messageId || '' }
  }
}

function createDefaultResearchPi(config) {
  if (typeof config?.researchReportPi === 'function') return config.researchReportPi
  return async ({ instruction, content, signal }) => {
    const uncfg = (msg) => Object.assign(new Error(msg), { code: 'research_model_unconfigured', stoppedReason: 'model_unavailable', status: 503, docsStatus: 503 })
    if (!process.env.JUSCITE_RUNTIME_URL) throw uncfg('研究报告续写模型通道未配置')
    try {
      const turn = await completeTurn({ prompt: `${instruction}\n\n【当前已得文稿】\n${content}`, toolPolicy: 'none', signal })
      if (turn?.cancelled || turn?.status === 'cancelled' || signal?.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError', cancelled: true })
      if (turn?.status !== 'completed') throw uncfg(turn?.error || '研究报告续写模型通道未就绪')
      return turn.text ?? ''
    } catch (err) {
      if (err?.name === 'AbortError' || err?.cancelled || signal?.aborted) throw err
      throw uncfg(`研究报告续写模型通道未配置或不可用：${err?.message || err}`)
    }
  }
}

async function handleExportConversationDocx(request, { docs, config, json }) {
  const b = (await request.json().catch(() => null)) ?? {}
  if (request.signal?.aborted) return json({ ok: false, code: 'export_cancelled', error: '导出已取消，未落半稿' }, 499)
  const fmt = str(b.format || 'docx').toLowerCase()
  if (fmt === 'pdf' && b.pdfAvailable !== true && typeof config?.renderDocxToPdf !== 'function') {
    return json({ ok: false, code: 'pdf_unavailable', pdfAvailable: false, error: '当前环境未就绪原生 PDF 导出分支，请选择 docx 格式' }, 501)
  }
  const threadId = str(b.threadId || b.conversationId), docTitle = str(b.docTitle || b.title).trim() || '会话底稿', messages = Array.isArray(b.messages) ? b.messages : []
  let assembled
  try { assembled = assembleConversationMarkdown({ threadId, title: docTitle, scope: b.scope, messageId: b.messageId, caseName: b.caseName, messages, includeSources: b.includeSources ?? true, includeThinkingTime: false }, { signal: request.signal }) }
  catch (e) { return json({ ok: false, code: e?.code || 'export_invalid', error: e instanceof Error ? e.message : String(e) }, e?.aborted ? 499 : 400) }
  if (request.signal?.aborted) return json({ ok: false, code: 'export_cancelled', error: '导出已取消，未落半稿' }, 499)
  const docxBuffer = buildDocx(assembled.markdown)
  const payloadBuffer = fmt === 'pdf' && typeof config?.renderDocxToPdf === 'function' ? await config.renderDocxToPdf(docxBuffer) : docxBuffer
  if (request.signal?.aborted) return json({ ok: false, code: 'export_cancelled', error: '导出已取消，未落半稿' }, 499)
  let savedPath = null
  if (b.targetPath) {
    const saved = await exportConversation({ caseId: b.caseId, conversationId: threadId, docTitle, scope: b.scope, messageId: b.messageId, messages, includeSources: b.includeSources ?? true, format: fmt === 'pdf' ? 'pdf' : 'docx', targetPath: String(b.targetPath), confirmOverwrite: b.confirmOverwrite === true }, { signal: request.signal, convertMarkdownToDocxBase64: () => docxBuffer.toString('base64'), renderDocxToPdf: typeof config?.renderDocxToPdf === 'function' ? config.renderDocxToPdf : undefined })
    savedPath = saved.savedPath
  }
  if (request.signal?.aborted) return json({ ok: false, code: 'export_cancelled', error: '导出已取消，未落半稿' }, 499)
  const created = docs.createDocument({ title: docTitle, content: assembled.markdown, caseId: b.caseId || undefined, source: 'conversation_export' })
  return json({ ok: true, documentId: created.id, document: created, format: fmt === 'pdf' ? 'pdf' : 'docx', savedPath, defaultFileName: `${assembled.defaultFileName}.${fmt === 'pdf' ? 'pdf' : 'docx'}`, sectionCount: assembled.sectionCount, charCount: assembled.charCount, bytes: payloadBuffer.length, docxBase64: fmt === 'pdf' ? undefined : payloadBuffer.toString('base64'), pdfAvailable: typeof config?.renderDocxToPdf === 'function' }, 201)
}

function mountShareExtSignAndPptx({ db, docs, config, apiRoute, json }) {
  const shareProvider = createShareProvider(config?.shareProvider || null)
  const extSign = createExtSignService({ db, docs, connector: config?.extSignConnector || null })
  const noStore = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  const wrap = (fn, useNoStore = false) => async (req) => {
    try { return await fn(req) } catch (e) {
      const code = e?.code || 'share_extsign_error', body = { ok: false, code, reason_code: e?.reasonCode || code, error: e?.message || String(e) }, st = Number(e?.docsStatus) || 400
      return useNoStore ? noStore(body, st) : json(body, st)
    }
  }
  apiRoute('/share/presign', ['POST'], wrap(async (req) => {
    const b = (await req.json().catch(() => ({}))) ?? {}
    const signed = await presignShare(shareProvider, { objectKey: b.objectKey ?? b.object_key, expiresInSec: b.expiresInSec ?? b.expires_in_sec, confirmed: b.confirmed === true })
    const auditId = extSign.recordShareAudit({ documentId: b.documentId ?? b.document_id ?? '', revision: b.revision ?? 1, objectKey: signed.objectKey, expiresAt: signed.expiresAt, confirmedBy: b.confirmedBy ?? b.confirmed_by ?? 'local' })
    return noStore({ ok: true, auditId, objectKey: signed.objectKey, expiresAt: signed.expiresAt, expiresInSec: signed.expiresInSec, url: signed.url })
  }, true))
  apiRoute('/extsign/deliver', ['POST'], wrap(async (req) => { const b = (await req.json().catch(() => ({}))) ?? {}, r = await extSign.deliver({ ...b, pdfBytes: b.pdfBase64 ? Buffer.from(b.pdfBase64, 'base64') : null, confirmed: b.confirmed === true }); return json(r, r.ok ? 200 : (r.uncertain ? 202 : 400)) }))
  apiRoute('/extsign/tasks', ['GET', 'HEAD'], wrap(async (req) => { const sp = new URL(req.url, 'http://localhost').searchParams; return json({ ok: true, tasks: extSign.listTasks(sp.get('documentId') || sp.get('document_id') || '') }) }))
  apiRoute('/extsign/tasks/cancel', ['POST'], wrap(async (req) => { const b = (await req.json().catch(() => ({}))) ?? {}; return json(extSign.cancel(b.taskId ?? b.task_id)) }))
  apiRoute('/extsign/tasks/reconcile', ['POST'], wrap(async (req) => { const b = (await req.json().catch(() => ({}))) ?? {}; return json(await extSign.reconcile(b.taskId ?? b.task_id)) }))
  apiRoute('/templates/render-from-case', ['POST'], async (req) => { const b = (await req.json()) ?? {}, r = docs.renderFromCase(b.caseId ?? b.case_id, b.templateId ?? b.template_id, b.fieldValues ?? b.vars ?? {}); return json(r, r.ok ? 200 : 400) })
  apiRoute('/pptx/generate', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, title = str(b.title) || 'Juscite 演示文稿', docId = str(b.documentId ?? b.document_id), caseId = str(b.caseId ?? b.case_id)
    try {
      const built = await buildPptxPresentation(title, b.slides, { ...(b.maxBullets ? { maxBullets: Number(b.maxBullets) } : {}), ...(b.maxChars ? { maxChars: Number(b.maxChars) } : {}), saveBytes: (buf, meta) => docs.savePptxSlideDeck(docId, buf, { ...meta, caseId, filename: b.filename }) })
      return json({ ok: true, ...built.saved, slideCount: built.slideCount, overflow: built.overflow, warnings: built.warnings })
    } catch (e) { if (e instanceof PptxEmptyError || e?.code === 'pptx_empty_slides') throw docsErrorNamed(e.message, 400, 'pptx_empty_slides'); throw e }
  })
  apiRoute('/pptx/list', ['GET', 'HEAD'], async (req) => { const sp = new URL(req.url).searchParams, items = docs.listPptxSlideDecks(sp.get('documentId') || sp.get('document_id') || ''); return json({ ok: true, items, total: items.length }) })
  apiRoute('/pptx/download', ['GET', 'HEAD'], async (req) => {
    const deck = docs.readPptxSlideDeck(new URL(req.url).searchParams.get('id') || '')
    return new Response(deck.bytes, { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'content-disposition': buildContentDisposition('attachment', deck.filename), 'cache-control': 'no-store' } })
  })
}

export function mountExtAndMediaRoutes(ctx, { db, docs, shelf, config, apiRoute, json }) {
  mountSignatures(ctx, { db, apiRoute, json, docs, buildZip })
  mountSignatureWidgetsRoutes(ctx, { db, apiRoute, json, docs })
  mountSignWorkflowRoutes(ctx, { db, docs, apiRoute, json, defineTool })
  mountSigningRoutes(ctx, { db, apiRoute, json, docs })
  mountSignatureViews(ctx, { db, apiRoute, json, mailTransport: createDefaultSignMailTransport(config), createRowDoc: typeof config?.signBatchRowCreator === 'function' ? config.signBatchRowCreator : null })
  mountSignatureProfileRoutes(ctx, { db, apiRoute, json })
  mountTextBlockRoutes(ctx, { db, apiRoute, json })
  mountTemplateAssetRoutes(ctx, { apiRoute, json, service: createTemplateAssetService({ docs, db, shelf }) })
  mountBuiltinWorkflows({ apiRoute, json })
  mountShareExtSignAndPptx({ db, docs, config, apiRoute, json })
  db.exec(`CREATE TABLE IF NOT EXISTS answer_validations (id TEXT PRIMARY KEY, doc_id TEXT, revision INTEGER, overall_status TEXT NOT NULL, degraded INTEGER NOT NULL DEFAULT 0, payload_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_answer_validations_doc ON answer_validations(doc_id, revision);`)
  apiRoute('/export-conversation', ['POST'], (req) => handleExportConversationDocx(req, { docs, config, json }))
  const runAnswerValidate = async (body = {}, signal) => {
    const res = await validateAnswerBundle({ answerMarkdown: body.answerMarkdown ?? body.answer ?? '', citations: Array.isArray(body.citations) ? body.citations : [], coverageTargets: Array.isArray(body.coverageTargets) ? body.coverageTargets : [], sources: Array.isArray(body.sources) ? body.sources : [], claims: Array.isArray(body.claims) ? body.claims : [], limitations: Array.isArray(body.limitations) ? body.limitations : [], taskType: str(body.taskType || 'current_material_analysis'), docId: body.docId ?? body.documentId ?? null, revision: body.revision ?? null, forceError: body.forceError ?? null, signal })
    const vid = `av_${randomUUID().slice(0, 12)}`
    db.prepare('INSERT INTO answer_validations (id, doc_id, revision, overall_status, degraded, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(vid, res.docId ? String(res.docId) : null, res.revision != null ? Number(res.revision) : null, res.overallStatus, res.degraded ? 1 : 0, JSON.stringify(res), res.validatedAt)
    return { ...res, validationId: vid }
  }
  apiRoute('/answers/validate', ['POST'], async (req) => json(await runAnswerValidate((await req.json().catch(() => null)) ?? {}, req.signal)))
  ctx.tools.register(defineTool({
    name: 'answer_validate', description: '对助手回答执行三件套校验（覆盖检查/规则校验与推测性语言检测/逐字引用回核），按 docId/revision 落库。',
    parameters: { answerMarkdown: { type: 'string', required: true }, citations: { type: 'array' }, coverageTargets: { type: 'array' }, sources: { type: 'array' }, taskType: { type: 'string' }, docId: { type: 'string' }, revision: { type: 'integer' } },
    execute: (args, exec) => runAnswerValidate(args, exec?.signal),
  }))
  const research = createResearchReportService({ stateStore: shelf, docsRead: (id) => { try { return shelf.getDocument(id) } catch { return null } }, docsWrite: ({ docId, content }) => { try { return shelf.updateDocumentContent(docId, { content }) } catch { return null } }, pi: createDefaultResearchPi(config) })
  apiRoute('/research-report/status', ['GET', 'HEAD'], async (req) => { const sp = new URL(req.url).searchParams; return json(research.getStatus(sp.get('docId') || sp.get('doc_id') || '')) })
  apiRoute('/research-report/continue', ['POST'], async (req) => {
    try { const b = (await req.json()) ?? {}; return json(await research.continueReport(str(b.docId ?? b.doc_id), { maxRounds: b.maxRounds, content: b.content, signal: req.signal })) }
    catch (e) { return json({ ok: false, code: e?.code || 'research_continue_failed', ...(e?.stoppedReason ? { stoppedReason: e.stoppedReason } : {}), error: e?.message || String(e) }, Number(e?.docsStatus || e?.status) || 400) }
  })
}
