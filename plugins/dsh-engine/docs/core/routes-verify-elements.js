// Insights, review redux/memo, verification gates, review-reports, element drafts/staging, and template preview routes/tools.
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { completeViaPi } from '../playbooks.js'
import { createInsightsService } from '../insights.js'
import { buildNativeInventory, clusterPositions, reconcileCounts, onePageTable, buildGroups, memoToMarkdown } from '../review-delivery.js'
import { runVerificationGates } from '../verify.js'
import { documentSkillExecute } from '../tools.js'
import { inspectDocxBoundary } from '../docx.js'
import { validateDocx } from '../upstream/doc-bridge/docx-validation.js'
import { mountTemplateStaging, ensureElementStagingSchema, stageElementFields, confirmStagedFields, getElementStaging, listElementStaging, cancelElementStaging } from '../template-staging.js'
import { adaptOutputLanguage, languageInstruction } from '../upstream/contextgem/extraction-prompts.js'
import { nowIso, docsError } from '../shared/utils.js'
import { extractDocxParagraphs, safeExportName } from './zip-docx.js'
import {
  ELEMENT_CATALOG_ASSET, ELEMENT_TYPES_ASSET, buildElementMarkdown,
  extractElementDraft, mergeElementOutput, resolveElementTemplate, validateElementDraft,
} from './element-templates.js'
import { computeTemplatePreview } from './template-preview.js'

const elemStatus = (r) => {
  if (r.ok) return 200
  const c = String(r.code ?? '')
  return c === 'model_unavailable' ? 503 : c === 'cancelled' ? 499 : c === 'extraction_failed' ? 502 : (c === 'invalid_model_output' || c === 'missing_required') ? 422 : 400
}

function outputLangOf(input) {
  const raw = input?.outputLanguage !== undefined ? input.outputLanguage : input?.output_language
  if (raw === undefined) return { ok: true, applied: false }
  const adapted = adaptOutputLanguage(raw)
  return adapted.ok ? { ok: true, applied: true, value: adapted.value, isAdapt: adapted.isAdapt === true, instruction: languageInstruction(adapted.value) } : { ...adapted, applied: true }
}

function makeVerifyDeps(docs, docxService) {
  return {
    textOf: async ({ documentId, revision }) => {
      const d = docs.getDocument(documentId)
      if (!d || d.deleted_at || Number(d.revision) !== Number(revision)) return null
      if (d.attachment_path) { try { return String((await docxService.read({ document_id: documentId, revision }, {})).text ?? '') } catch { return null } }
      return String(d.content ?? '')
    },
    renderCheck: async ({ deliverable }) => {
      try {
        const bytes = Buffer.from(String(docxService.open({ documentId: deliverable.documentId, revision: deliverable.revision }).contentBase64 ?? ''), 'base64')
        if (!bytes.byteLength) return { ok: false, gap: '成品字节为空' }
        validateDocx(bytes); return { ok: true, missing: [] }
      } catch (e) { return { ok: false, gap: `成品不可读：${e instanceof Error ? e.message : String(e)}`, missing: [] } }
    },
    nativeChanges: async ({ documentId, revision }) => { try { return (await docxService.trackedChanges({ document_id: documentId, revision }))?.items ?? null } catch { return null } },
  }
}

async function handleReviewMemo(request, { docs, docxService, readCaseDocument, json }) {
  const b = (await request.json()) ?? {}, docId = String(b.documentId ?? b.document_id ?? ''), rev = Number(b.revision)
  if (!docId || !Number.isSafeInteger(rev) || rev < 1) throw docsError('意见书需要 documentId 与有效 revision', 400)
  const doc = await readCaseDocument(docId, [], request.signal)
  if (!doc || doc.deleted_at) throw docsError('文书不存在', 404)
  if (Number(doc.revision) !== rev) throw docsError(`文书已有新版本（当前 r${doc.revision}，请求 r${rev}），旧意见书标来源版后再出`, 409)
  const groups = buildGroups(Array.isArray(b.findings) ? b.findings : [], Array.isArray(b.flags) ? b.flags : [])
  const meta = { title: String(b.title ?? 'Review memo'), sourceDocumentId: docId, sourceRevision: rev, jobID: b.jobID ?? b.jobId, stale: Number(doc.revision) !== rev ? '源文书已有新版本' : '', verification: b.verification, unreviewedScope: b.unreviewedScope }
  const memo = memoToMarkdown(groups, meta)
  if (b.generateDocx === false) return json({ ok: true, documentId: docId, revision: rev, memo, groups, meta })
  const tmpPath = join(docs.exportRoot(), `memo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.tmp.docx`)
  try {
    const r = await documentSkillExecute({ kind: 'docx', operation: 'from-markdown', content: memo, outputPath: tmpPath }, { signal: request.signal })
    if (r?.isError) throw docsError(`memo DOCX 生成失败：${r.output?.error ?? 'worker 错误'}`, 502)
    if (!existsSync(tmpPath)) throw docsError('memo DOCX 未产出（worker 无输出文件）——无半截文件', 502)
    const bytes = readFileSync(tmpPath)
    const reg = await docxService.import({ filename: safeExportName('', `审查意见书-${docId}-r${rev}`, 'docx'), contentBase64: bytes.toString('base64'), caseId: b.caseId, artifactRole: 'deliverable', sourceOf: `review-memo:${docId}@${rev}`, deliverableBatch: meta.jobID ?? `memo-${docId}-r${rev}` })
    return json({ ok: true, documentId: docId, revision: rev, memo, groups, meta, memoDocx: { documentId: reg.document.id, revision: reg.document.revision, contentBase64: bytes.toString('base64'), filename: reg.document.filename ?? '' } })
  } finally { try { rmSync(tmpPath, { force: true }) } catch {} }
}

function mountVerifyAndInsights(ctx, { db, docs, docxService, apiRoute, json, readCaseDocument }) {
  const insights = createInsightsService({
    db, completeTurn: completeViaPi,
    readContext: async ({ documentId, revision, signal }) => {
      const d = await readCaseDocument(documentId, [], signal)
      if (!d || d.deleted_at || (revision != null && Number(d.revision) !== Number(revision))) return null
      const text = d.attachment_path ? String((await docxService.read({ document_id: documentId, revision: d.revision }, { signal })).text ?? '') : String(d.content ?? '')
      return { text, title: d.title || '' }
    },
  })
  apiRoute('/review/redux', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, docId = String(b.documentId ?? b.document_id ?? ''), rev = Number(b.revision)
    if (!docId || !Number.isSafeInteger(rev) || rev < 1) throw docsError('红线归约需要 documentId 与有效 revision', 400)
    const doc = await readCaseDocument(docId, [], req.signal)
    if (!doc || doc.deleted_at) throw docsError('文书不存在', 404)
    if (Number(doc.revision) !== rev) throw docsError(`文书已有新版本（当前 r${doc.revision}，请求 r${rev}），请回读最新版再归约`, 409)
    const native = await docxService.trackedChanges({ document_id: docId, revision: rev })
    const built = buildNativeInventory(docxService.changes({ documentId: docId, after: 0 }).items ?? [], native?.items ?? [])
    const clusters = clusterPositions(built.inventory), recon = reconcileCounts(built.inventory, clusters)
    return json({ ok: true, documentId: docId, revision: rev, nativeReportScope: native?.scope ?? '', inventory: { text: built.textCount, cosmetic: built.cosmeticCount, comments: built.commentCount, unattached: built.unattached }, positions: clusters.positions, buckets: { cosmetic: clusters.buckets.cosmetic.length, mechanical: clusters.buckets.mechanical.length }, reconciliation: recon, table: onePageTable(clusters, recon, { inventory: built.inventory, comments: built.comments }), sourceUnchanged: { documentId: docId, revision: doc.revision } })
  })
  apiRoute('/review/memo', ['POST'], (req) => handleReviewMemo(req, { docs, docxService, readCaseDocument, json }))
  const verifyDeps = makeVerifyDeps(docs, docxService)
  apiRoute('/verify/run', ['POST'], async (req) => json({ ...(await runVerificationGates((await req.json()) ?? {}, verifyDeps)), runAt: nowIso() }))
  apiRoute('/insights/generate', ['POST'], async (req) => json(await insights.generateInsights((await req.json()) ?? {}, { signal: req.signal })))
  apiRoute('/insights', ['GET', 'HEAD'], (req) => json(insights.listInsights(Object.fromEntries(new URL(req.url).searchParams))))
  apiRoute('/insights/item', ['GET', 'HEAD'], (req) => { const i = insights.getInsightItem(Object.fromEntries(new URL(req.url).searchParams)); if (i.ok === false) throw docsError('洞察条目不存在', 404); return json(i) })
  apiRoute('/insights/confirm', ['POST'], async (req) => json(insights.confirmInsight((await req.json()) ?? {})))
  ctx.tools.register(defineTool({
    name: 'verify_delivery', description: '交付前对成品跑六道核查闸（引用绑定/数字绑定/渲染就绪/红线定位/保密外发/占位符清查）。',
    parameters: { deliverable_document_id: { type: 'string', required: true }, deliverable_revision: { type: 'integer', required: true }, source_document_id: { type: 'string', required: true }, source_revision: { type: 'integer', required: true } },
    policy: 'on-request',
    output: { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_a, v) => [{ type: 'text', text: `交付核查：${v?.status ?? 'BLOCKED'}\n${v?.reportText ?? ''}` }] },
    execute: (a, exec) => runVerificationGates({ deliverable: { documentId: a?.deliverable_document_id, revision: a?.deliverable_revision }, sourceDocument: { documentId: a?.source_document_id, revision: a?.source_revision } }, { ...verifyDeps, signal: exec?.signal }),
    presentCall: () => ({ card: 'generic', title: '交付核查', kind: 'read' }),
  }))
  apiRoute('/review-reports', ['GET', 'POST'], async (req) => {
    if (req.method === 'GET') {
      const sp = new URL(req.url).searchParams, id = sp.get('documentId') ?? '', kf = sp.get('kind') ?? ''
      if (!id) throw docsError('需要 documentId', 400)
      const items = db.prepare("SELECT id, title, revision, created_at, source_of FROM documents WHERE deleted_at='' AND kind='review_report' AND source_of LIKE ? ORDER BY created_at DESC").all(`%"sourceDocumentId":"${id}"%`).map((r) => {
        let m = {}; try { m = JSON.parse(r.source_of) } catch {}
        return { id: r.id, title: r.title, revision: r.revision, created_at: r.created_at, kind: m.kind ?? '', sourceRevision: m.sourceRevision ?? null }
      }).filter((r) => !kf || r.kind === kf)
      return json({ ok: true, documentId: id, items })
    }
    const b = (await req.json()) ?? {}, docId = String(b.documentId ?? b.document_id ?? ''), rev = Number(b.revision), kind = String(b.kind ?? ''), md = String(b.markdown ?? '')
    if (!['cold-read', 'opposing-attack', 'quality'].includes(kind)) throw docsError('kind 只能是 cold-read/opposing-attack/quality', 400)
    if (!docId || !Number.isSafeInteger(rev) || rev < 1 || !md.trim()) throw docsError('需要有效的 documentId/revision/markdown', 400)
    const src = await readCaseDocument(docId, [], req.signal)
    if (!src || src.deleted_at) throw docsError('文书不存在', 404)
    if (Number(src.revision) !== rev) throw docsError(`文书已有新版本（当前 r${src.revision}，报告锚定 r${rev}），请回读最新版后再存档`, 409)
    const created = docs.createDocument({ title: `审查报告·${src.title}`, content: md, kind: 'review_report', source_of: JSON.stringify({ sourceDocumentId: docId, sourceRevision: rev, kind }) })
    return json({ ok: true, documentId: created.id, revision: created.revision, sourceDocumentId: docId, sourceRevision: rev, kind })
  })
}

function saveElementDraft(db, body) {
  const dft = body?.draft && typeof body.draft === 'object' ? body.draft : {}
  const sel = body?.mbid || body?.templateId || body?.template_id || body?.catalogId || body?.catalog_id ? body : { mbid: dft.mbid, templateId: dft.templateId ?? dft.template_id }
  const template = resolveElementTemplate(sel), draft = body?.draft && typeof body.draft === 'object' ? body.draft : body
  const fields = (Array.isArray(draft?.fields) ? draft.fields : []).map((f) => ({
    key: String(f?.key ?? ''), label: String(f?.label ?? ''), required: f?.required === true, value: f?.value == null ? '' : String(f.value),
    evidence: String(f?.evidence ?? ''), evidence_status: String(f?.evidence_status ?? 'missing'), evidence_verified: f?.evidence_verified === true,
    confidence: Number.isFinite(Number(f?.confidence)) ? Number(f.confidence) : 0, confidence_source: String(f?.confidence_source ?? 'model_self_report'),
    needs_review: f?.needs_review === true, confirmed: f?.confirmed === true, automatically_accepted: false, source: f?.source ?? null,
  }))
  if (!fields.length) throw docsError('要素草稿 fields 不能为空', 400)
  const val = validateElementDraft(template, { fields, mode: 'draft' }), lang = outputLangOf(body)
  if (lang.applied && !lang.ok) throw docsError(lang.error, 400)
  const id = `element-draft-${randomUUID()}`, now = nowIso()
  db.prepare("INSERT INTO element_drafts (id, template_id, mbid, template_name, case_id, fields_json, missing_required_json, missing_all_json, status, coverage_json, output_language, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)")
    .run(id, template.templateId, template.mbid ?? '', template.name, String(body?.case_id ?? body?.caseId ?? draft?.case_id ?? ''), JSON.stringify(fields), JSON.stringify(val.missing_required), JSON.stringify(val.missing_all), JSON.stringify(draft?.coverage ?? {}), lang.applied ? lang.value : '', now, now)
  return { ok: true, draftId: id, id, status: 'draft', templateId: template.templateId, mbid: template.mbid, saved_fields: fields.length, missing_required: val.missing_required, missing_required_keys: val.missing_required_keys, missing_all: val.missing_all, can_save_draft: true, can_generate: val.can_generate, draft_allowed: true, written_to_document: false }
}

const loadElementDraft = (db, id) => {
  const r = db.prepare('SELECT * FROM element_drafts WHERE id = ?').get(String(id ?? ''))
  return r ? { id: r.id, templateId: r.template_id, mbid: r.mbid, templateName: r.template_name, caseId: r.case_id, fields: JSON.parse(r.fields_json || '[]'), missing_required: JSON.parse(r.missing_required_json || '[]'), missing_all: JSON.parse(r.missing_all_json || '[]'), status: r.status, coverage: JSON.parse(r.coverage_json || '{}'), output_language: r.output_language, created_at: r.created_at, updated_at: r.updated_at } : null
}

function mountElementRoutes(ctx, { db, docs, apiRoute, json }) {
  apiRoute('/element-types', ['GET'], async () => json({ ok: true, ...ELEMENT_TYPES_ASSET }))
  apiRoute('/element-catalog', ['GET'], async () => json({ ok: true, ...ELEMENT_CATALOG_ASSET, disclaimer: '仅 complaint_private_lending 有专用要素式 Word 模板（private_lending_element.docx）；其余 61 类实际版式为通用要素表（generic_element_table），不冒称都有官方专用模板。', dedicated_word_template: 'upstream/element-catalog/private_lending_element.docx' }))
  apiRoute('/element/extract', ['POST'], async (req) => { const r = await extractElementDraft({ modelText: ctx.modelText }, (await req.json()) ?? {}, { signal: req.signal }); return json(r, elemStatus(r)) })
  apiRoute('/element/merge', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, tpl = resolveElementTemplate(b), lang = outputLangOf(b)
    if (!lang.ok) return json({ ok: false, code: lang.code, reason_code: lang.code, error: lang.error, reason: lang.reason, ...(lang.hint ? { hint: lang.hint } : {}) }, 400)
    const r = mergeElementOutput(tpl, b.output ?? b.modelOutput ?? b.model_output ?? b.rawOutput ?? b.raw_output ?? b, { sourceText: b.sourceText ?? b.source_text ?? b.text ?? '', source: b.source ?? { id: String(b.source_id ?? b.document_id ?? b.documentId ?? ''), revision: b.revision ?? null, page: b.page ?? null } })
    return r.ok ? json(lang.applied ? { ...r, output_language: lang.value, language_instruction: lang.instruction, language_applied: true } : r) : json(r, 422)
  })
  apiRoute('/element/validate', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, r = validateElementDraft(resolveElementTemplate(b), b.draft ?? b, { mode: b.mode ?? (b.formal === true ? 'formal' : undefined) })
    return json(r, r.ok ? 200 : 422)
  })
  apiRoute('/element/drafts/save', ['POST'], async (req) => json(saveElementDraft(db, (await req.json()) ?? {})))
  apiRoute('/element/drafts/get', ['GET'], async (req) => { const d = loadElementDraft(db, new URL(req.url).searchParams.get('id') ?? ''); return d ? json({ ok: true, draft: d }) : json({ ok: false, error: '要素草稿不存在' }, 404) })
  apiRoute('/element/drafts/list', ['GET'], async (req) => {
    const q = Object.fromEntries(new URL(req.url).searchParams)
    const drafts = db.prepare('SELECT id FROM element_drafts ORDER BY created_at DESC, rowid DESC LIMIT 100').all().map((r) => loadElementDraft(db, r.id)).filter(Boolean).filter((r) => (!q.mbid || r.mbid === q.mbid) && (!q.templateId || r.templateId === q.templateId))
    return json({ ok: true, drafts, count: drafts.length })
  })
  apiRoute('/element/generate', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, draftId = String(b.draftId ?? b.draft_id ?? '').trim()
    const dr = draftId ? loadElementDraft(db, draftId) : null
    if (draftId && !dr) return json({ ok: false, code: 'draft_not_found', error: '要素草稿不存在' }, 404)
    const tpl = resolveElementTemplate(b.mbid || b.templateId || b.template_id || b.catalogId || b.catalog_id ? b : { mbid: dr?.mbid || b.draft?.mbid, templateId: dr?.templateId || b.draft?.templateId || b.draft?.template_id })
    const raw = Array.isArray(b.fields) ? b.fields : (b.values && typeof b.values === 'object' ? Object.entries(b.values).map(([key, value]) => ({ key, value })) : (dr?.fields ?? []))
    if (!Array.isArray(raw) || !raw.length) return json({ ok: false, code: 'fields_required', error: '缺少要素字段值' }, 400)
    const val = validateElementDraft(tpl, { fields: raw, mode: b.mode ?? 'formal' })
    if (!val.ok) return json({ ...val, ok: false }, 422)
    const byKey = new Map(raw.filter((f) => f?.key).map((f) => [String(f.key), f]))
    const content = buildElementMarkdown(tpl, tpl.fields.map((s) => { const h = byKey.get(s.key); return { key: s.key, label: s.label, required: s.required, value: val.values[s.key] ?? '', evidence: String(h?.evidence ?? ''), confidence: Number(h?.confidence) || 0, confirmed: true } }))
    const doc = docs.createDocument({ title: `${tpl.name}（要素式生成）`, kind: String(b.kind ?? '诉讼文书'), case_id: String(b.case_id ?? b.caseId ?? dr?.caseId ?? ''), content, artifact_role: 'deliverable', source_of: `element:${tpl.templateId}` })
    if (dr) db.prepare("UPDATE element_drafts SET status='generated', updated_at=? WHERE id=?").run(nowIso(), dr.id)
    return json({ ok: true, documentId: doc.id, revision: doc.revision, title: doc.title, format: 'markdown', templateId: tpl.templateId, mbid: tpl.mbid, missing_required: [], source_of: doc.source_of, content, note: 'Word 版式由现模板库/DOCX 原件与 docxtpl worker 负责；此处为确定性要素表 Markdown 定稿，存入同一 docs 文书库。' })
  })
  apiRoute('/element-staging/stage', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, hasSel = Boolean(b.mbid || b.templateId || b.template_id || b.catalogId || b.catalog_id)
    const tpl = !Array.isArray(b.fields) && hasSel ? resolveElementTemplate(b) : null
    const fields = Array.isArray(b.fields) ? b.fields : tpl?.fields
    if (!Array.isArray(fields) || !fields.length) return json({ ok: false, error: '缺少要素字段定义（fields 或 mbid/templateId）' }, 400)
    return json(stageElementFields(db, fields, b.caseProjection ?? b.projection ?? b.case ?? {}, { templateId: tpl?.templateId ?? b.templateId ?? b.template_id ?? b.mbid ?? '', templateName: tpl?.name ?? b.templateName ?? b.name ?? '', caseId: b.case_id ?? b.caseId ?? '', revision: b.revision, mbid: tpl?.mbid }))
  })
  apiRoute('/element-staging/confirm', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json(confirmStagedFields(db, b.id ?? b.stagingId ?? b.staging_id, b)) })
  apiRoute('/element-staging/list', ['GET'], async (req) => { const items = listElementStaging(db, Object.fromEntries(new URL(req.url).searchParams)); return json({ ok: true, items, count: items.length }) })
  apiRoute('/element-staging/get', ['GET'], async (req) => { const s = getElementStaging(db, new URL(req.url).searchParams.get('id') ?? ''); return s ? json({ ok: true, staging: s }) : json({ ok: false, error: '要素预填暂存记录不存在' }, 404) })
  apiRoute('/element-staging/cancel', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json(cancelElementStaging(db, b.id ?? b.stagingId ?? b.staging_id)) })
}

function createPreviewActions(db, docs, guardedExtract) {
  const parasOf = (doc) => {
    const a = String(doc.attachment_path ?? '')
    if (a && existsSync(a)) { try { const p = guardedExtract(readFileSync(a)); if (Array.isArray(p) && p.length) return p.map((r) => String(r?.text ?? '')) } catch {} }
    return String(doc.content ?? '').split(/\r?\n/)
  }
  return {
    create(b = {}) {
      const docId = String(b.document_id ?? b.documentId ?? '').trim(); if (!docId) throw docsError('缺少文书 id', 400)
      const doc = docs.getDocument(docId); if (!doc || doc.deleted_at) throw docsError('文书不存在或已删除', 404)
      const rev = Number(b.revision ?? b.expected_revision); if (!Number.isSafeInteger(rev) || rev < 1) throw docsError('缺少合法输入 revision', 400)
      if (rev !== doc.revision) throw Object.assign(docsError(`文书版本已变化（当前 r${doc.revision}，输入 r${rev}），请重新读取后再预览`, 409), { code: 'revision_conflict' })
      const name = String(b.name ?? '').trim(); if (!name) throw docsError('缺少模板名称 name', 400)
      const kind = String(b.kind ?? '').trim() || '其他', c = computeTemplatePreview(parasOf(doc), b.proposals)
      if (!c.ok) throw Object.assign(docsError(c.errors?.[0]?.message || '模板预览提案失配', c.code === 'proposals_required' ? 400 : 409), { code: c.code, errors: c.errors })
      const id = `template-preview-${randomUUID()}`, now = nowIso()
      db.prepare("INSERT INTO template_previews (id, document_id, revision, name, kind, preview_body, placeholders_json, proposals_json, status, template_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'preview', '', ?, ?)")
        .run(id, docId, rev, name, kind, c.preview_body, JSON.stringify(c.placeholders), JSON.stringify(c.proposals), now, now)
      return { ok: true, previewId: id, preview_id: id, documentId: docId, revision: rev, name, kind, preview_body: c.preview_body, placeholders: c.placeholders, proposals: c.proposals, appended: c.applied, original_unchanged: true, registered: false, templates_unchanged: true }
    },
    confirm(b = {}) {
      const id = String(b.preview_id ?? b.previewId ?? b.id ?? '').trim(); if (!id) throw docsError('缺少预览 id（preview_id）', 400)
      const row = db.prepare('SELECT * FROM template_previews WHERE id = ?').get(id); if (!row) throw docsError('模板预览不存在', 404)
      if (row.status === 'confirmed') return { ok: true, previewId: id, already_confirmed: true, template: docs.getTemplate(row.template_id), preview_body: row.preview_body, placeholders: JSON.parse(row.placeholders_json || '[]'), registered: true, original_unchanged: true, revision: row.revision }
      if (row.status === 'cancelled') throw Object.assign(docsError('模板预览已取消，不能确认登记', 409), { code: 'preview_cancelled' })
      if (row.status === 'stale') throw Object.assign(docsError('模板预览已因模板改版而失效，整批拒绝登记', 409), { code: 'revision_conflict' })
      const doc = docs.getDocument(row.document_id); if (!doc || doc.deleted_at) throw docsError('源文书不存在或已删除', 404)
      const exp = b.expected_revision ?? b.revision
      if (doc.revision !== row.revision || (exp != null && Number(exp) !== doc.revision)) {
        db.prepare("UPDATE template_previews SET status='stale', updated_at=? WHERE id=?").run(nowIso(), id)
        throw Object.assign(docsError(`模板已改版（预览基于 r${row.revision}，当前 r${doc.revision}），陈旧 revision 整批拒绝登记，未改动原件与模板目录`, 409), { code: 'revision_conflict', expected_revision: row.revision, current_revision: doc.revision })
      }
      const c = computeTemplatePreview(parasOf(doc), JSON.parse(row.proposals_json || '[]'))
      if (!c.ok || c.preview_body !== row.preview_body) {
        db.prepare("UPDATE template_previews SET status='stale', updated_at=? WHERE id=?").run(nowIso(), id)
        throw Object.assign(docsError('模板预览与当前文书内容失配，整批拒绝登记，未改动原件与模板目录', 409), { code: c.ok ? 'preview_mismatch' : c.code, errors: c.errors })
      }
      const template = docs.createTemplate({ name: row.name, kind: row.kind, body: row.preview_body })
      db.prepare("UPDATE template_previews SET status='confirmed', template_id=?, updated_at=? WHERE id=?").run(template.id, nowIso(), id)
      return { ok: true, previewId: id, template, preview_body: row.preview_body, placeholders: JSON.parse(row.placeholders_json || '[]'), registered: true, original_unchanged: true, templates_registered: 1, revision: doc.revision }
    },
    cancel(b = {}) {
      const id = String(b.preview_id ?? b.previewId ?? b.id ?? '').trim(); if (!id) throw docsError('缺少预览 id（preview_id）', 400)
      const row = db.prepare('SELECT * FROM template_previews WHERE id = ?').get(id); if (!row) throw docsError('模板预览不存在', 404)
      if (row.status === 'confirmed') throw docsError('已确认登记的模板预览不可取消', 409)
      db.prepare("UPDATE template_previews SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), id)
      return { ok: true, previewId: id, status: 'cancelled', template_created: false, templates_unchanged: true }
    },
  }
}

export function mountVerifyAndElements(ctx, deps) {
  const { db, docs, docxService, apiRoute, json } = deps
  mountVerifyAndInsights(ctx, deps)
  apiRoute('/documents/copy-template', ['POST'], async (req) => json(await docxService.import(await req.json())))
  const guardedExtract = (buf) => {
    const b = inspectDocxBoundary(buf); if (!b.legacyBackslash) validateDocx(buf)
    if (b.declarationOk === false) throw docsError('DOCX 的 document.xml 缺少合法 XML 声明（OFFICE_INVALID_DOCX_XML_DECLARATION）', 400)
    return extractDocxParagraphs(buf)
  }
  const templateStagingMount = mountTemplateStaging(ctx, { db, apiRoute, json, docs, extractDocxParagraphs: guardedExtract })
  ensureElementStagingSchema(db)
  db.exec(`CREATE TABLE IF NOT EXISTS element_drafts (id TEXT PRIMARY KEY, template_id TEXT NOT NULL DEFAULT '', mbid TEXT NOT NULL DEFAULT '', template_name TEXT NOT NULL DEFAULT '', case_id TEXT NOT NULL DEFAULT '', fields_json TEXT NOT NULL DEFAULT '[]', missing_required_json TEXT NOT NULL DEFAULT '[]', missing_all_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', coverage_json TEXT NOT NULL DEFAULT '{}', output_language TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS template_previews (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '其他', preview_body TEXT NOT NULL, placeholders_json TEXT NOT NULL DEFAULT '[]', proposals_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'preview', template_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`)
  mountElementRoutes(ctx, { db, docs, apiRoute, json })
  const prev = createPreviewActions(db, docs, guardedExtract)
  apiRoute('/templates/preview', ['POST'], async (req) => json(prev.create((await req.json()) ?? {})))
  apiRoute('/templates/preview/confirm', ['POST'], async (req) => json(prev.confirm((await req.json()) ?? {})))
  apiRoute('/templates/preview/cancel', ['POST'], async (req) => json(prev.cancel((await req.json()) ?? {})))
  ctx.tools.register(defineTool({
    name: 'template_preview', description: '模板工具族「制作预览」：对现有文书按段落序号/出现次序/原文引句生成 {{占位符}} 替换预览（不写模板、不改原件、不落库正式模板）。',
    parameters: { document_id: { type: 'string', required: true }, revision: { type: 'integer', required: true }, name: { type: 'string', required: true }, kind: { type: 'string' }, proposals: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { paragraph_index: { type: 'integer' }, quote: { type: 'string', required: true }, occurrence: { type: 'integer' }, variable: { type: 'string', required: true } } } } },
    execute: (a) => Promise.resolve(prev.create(a ?? {})), presentCall: () => ({ card: 'generic', title: '模板制作预览', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'template_confirm', description: '模板工具族「确认登记」：按预览 id 确认并登记到现 doc_templates（template_list/template_render 可见）。',
    parameters: { preview_id: { type: 'string', required: true }, revision: { type: 'integer' } },
    execute: (a) => Promise.resolve(prev.confirm(a ?? {})), presentCall: () => ({ card: 'generic', title: '确认登记模板', kind: 'write' }),
  }))
  return { templateStagingMount }
}
