// State, templates CRUD/tree/catalog/fields, rule-tables, documents CRUD/history/versions/trash, and conversation draft routes.
import { createHash } from 'node:crypto'
import { transact } from '../governance.js'
import { isContractDocType, isContractReviewDocType } from '../upstream/doc-heuristics/contract-doc-types.js'
import { parseFolderPath } from '../upstream/workflow-assets/folderTree.js'
import { extractFields, saveFieldValues, readFieldValues, applyFields, resolveSlotDestination } from '../template-fields.js'
import { catalogFromTemplate, buildTemplateTree, PLACEHOLDER_ALIASES } from '../template-assets.js'
import { assembleConversationMarkdown } from '../upstream/doc-formatter/services/ai-assistant/conversationExportService.js'
import { str, nowIso, docsError } from '../shared/utils.js'
import { extractDocxParagraphs } from './zip-docx.js'

const sha256Text = (s) => createHash('sha256').update(String(s ?? '')).digest('hex')

function compareRuleRows(before, after) {
  const old = new Map(before.rows.map((r) => [r.key, r])), added = [], removed = [], changed = []
  const facts = ({ verifiedDate, callId, ...rest }) => JSON.stringify(rest)
  for (const row of after.rows) {
    const prior = old.get(row.key)
    if (!prior) added.push(row)
    else if (row.status === 'withdrawn' && prior.status !== row.status) removed.push(row)
    else if (facts(prior) !== facts(row)) changed.push({ before: prior, after: row })
    old.delete(row.key)
  }
  return { from: before.runDate, to: after.runDate, added, removed: removed.concat([...old.values()]), changed }
}

function diffRuleTable(db, docs, familyId, runA, runB) {
  const cur = docs.getDocument(familyId)
  const read = (rev) => {
    const row = rev === cur.revision ? cur : db.prepare('SELECT content FROM doc_versions WHERE document_id=? AND revision=?').get(familyId, rev)
    if (!row) throw docsError('规则表版本不存在', 404)
    const snap = JSON.parse(row.content)
    if (snap.type !== 'rule_table') throw docsError('非规则表版本', 400)
    return snap
  }
  return compareRuleRows(read(runA), read(runB))
}

function mountTemplateRoutes({ db, docs, apiRoute, json }) {
  apiRoute('/templates/create', ['POST'], async (req) => json({ ok: true, template: docs.createTemplate((await req.json()) ?? {}) }))
  apiRoute('/templates/update', ['POST'], async (req) => { const { id, ...patch } = (await req.json()) ?? {}; return json({ ok: true, template: docs.updateTemplate(id, patch) }) })
  apiRoute('/templates/delete', ['POST'], async (req) => json(docs.deleteTemplate(((await req.json()) ?? {}).id)))
  apiRoute('/templates/clone', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, template: docs.cloneTemplate(b.id ?? b.templateId, b) }) })
  apiRoute('/template-tree', ['GET', 'HEAD'], async () => { const templates = docs.listTemplates(); return json({ ok: true, tree: buildTemplateTree(templates), count: templates.length }) })
  apiRoute('/template-folders/move', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    const parsed = parseFolderPath({ segments: String(b.toFolder ?? b.folder_path ?? '').split('/').filter(Boolean) })
    const template = docs.updateTemplate(b.id ?? b.templateId, { folder_path: parsed ? parsed.segments.join('/') : '', ...(b.expectedRevision !== undefined ? { expectedRevision: b.expectedRevision } : {}) })
    return json({ ok: true, template })
  })
  apiRoute('/contract-doc-types', ['GET', 'HEAD'], async () => json(docs.listContractCatalog()))
  apiRoute('/contract-doc-types/draft', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, docType = str(b.docType ?? b.contract_subtype)
    if (isContractReviewDocType(docType)) return json({ ok: false, code: 'contract_review_not_draftable', reason_code: 'contract_review_not_draftable', error: 'contract_review 仅用于审查历史，不可作为起草类型' }, 400)
    if (!isContractDocType(docType)) return json({ ok: false, code: 'unknown_contract_doc_type', reason_code: 'unknown_contract_doc_type', error: `未知合同类型：${docType}` }, 400)
    const matched = docs.listTemplates().filter((t) => t.contract_subtype === docType)
    if (!matched.length) return json({ ok: false, code: 'no_local_template', error: `该类型（${docType}）尚无本机模板，不可提交生成` }, 409)
    const chosen = b.templateId ? matched.find((t) => t.id === b.templateId) : matched[0]
    if (!chosen) return json({ ok: false, code: 'template_not_found', error: '所选模板不属于该合同类型或不存在' }, 404)
    return json({ ok: true, docType, templateId: chosen.id, ...docs.renderTemplate(chosen.id, b.vars, { caseId: b.caseId ?? b.case_id }) })
  })
  apiRoute('/template-assets/catalog', ['GET', 'POST'], async (req) => {
    const p = req.method === 'POST' ? ((await req.json()) ?? {}) : Object.fromEntries(new URL(req.url).searchParams)
    const tid = str(p.templateId ?? p.id), tpl = tid ? docs.getTemplate(tid) : { placeholders: p.placeholders || [], field_schema: p.fieldSchema || {} }
    return json(catalogFromTemplate(tpl, { context: str(p.context) || 'document', includeAliases: p.includeAliases === true || p.includeAliases === '1' }))
  })
  apiRoute('/template-fields/extract', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, tid = str(b.templateId ?? b.id), tpl = tid ? docs.getTemplate(tid) : null
    const saved = tid ? readFieldValues(db, tid).values : {}
    return json({ ok: true, templateId: tid || null, ...extractFields(b.parts ?? b.text ?? tpl?.body ?? '', saved, b.fieldSchema ?? tpl?.field_schema ?? {}) })
  })
  apiRoute('/template-fields/save', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, ...saveFieldValues(db, b.templateId ?? b.id, b.values ?? {}, { expectedRevision: b.expectedRevision ?? b.expected_revision }) })
  })
  apiRoute('/template-fields/apply', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, tid = str(b.templateId ?? b.id), tpl = tid ? docs.getTemplate(tid) : null
    const merged = { ...(tid ? readFieldValues(db, tid).values : {}), ...(b.values || {}) }
    const res = applyFields(b.text ?? tpl?.body ?? '', merged, { fieldSchema: b.fieldSchema ?? tpl?.field_schema ?? {}, aliases: { ...PLACEHOLDER_ALIASES, ...(b.aliases || {}) }, escapeXml: b.escapeXml !== false, allowMissing: b.allowMissing === true, mode: b.mode || 'clean_fill' })
    return json(res.ok ? res : { ...res, reason_code: res.code }, res.ok ? 200 : 400)
  })
  apiRoute('/template-fields/slot-resolve', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    const res = resolveSlotDestination({ folderTemplate: b.folderTemplate, slotKey: b.slotKey ?? b.folder_slot, legacyPath: b.legacyPath ?? '', workspaceRoot: b.workspaceRoot ?? '', fileName: b.fileName ?? '', existingFiles: b.existingFiles ?? null })
    return json(res.ok ? res : { ...res, reason_code: res.code }, res.ok ? 200 : (res.code === 'slot_ambiguous' ? 409 : 400))
  })
  apiRoute('/render', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, tid = b.templateId ?? b.template_id ?? b.id ?? ''
    if (!str(tid)) return json({ ok: false, error: '缺少模板 id' }, 400)
    return json({ ok: true, ...docs.renderTemplate(tid, b.vars, { caseId: b.caseId ?? b.case_id }) })
  })
}

async function handleExportConversationDraft(request, { db, docs, json }) {
  const b = (await request.json().catch(() => null)) ?? {}
  if (request.signal?.aborted) return json({ ok: false, code: 'export_cancelled', error: '导出已取消，未落半稿' }, 499)
  const threadId = str(b.threadId), docTitle = str(b.docTitle || b.title).trim() || '会话底稿'
  const action = str(b.action || 'export').toLowerCase(), targetDocId = str(b.targetDocId || b.existingDocId)
  if (action === 'discard') return json({ ok: true, action: 'discard', discarded: true, preservedEditedDraft: true })
  if (action === 'keep' && targetDocId) return json({ ok: true, action: 'keep', document: docs.getDocument(targetDocId), preservedEditedDraft: true })
  if (action === 'withdraw' && targetDocId) {
    const existing = docs.getDocument(targetDocId)
    db.prepare('UPDATE conversation_export_meta SET verified=0, action=?, updated_at=? WHERE doc_id=?').run('withdraw', Date.now(), targetDocId)
    return json({ ok: true, action: 'withdraw', document: existing, preservedEditedDraft: true, verified: false })
  }
  let assembled
  try { assembled = assembleConversationMarkdown({ threadId, title: docTitle, scope: b.scope, messageId: b.messageId, caseName: b.caseName, messages: Array.isArray(b.messages) ? b.messages : [], includeSources: b.includeSources, includeThinkingTime: false }, { signal: request.signal }) }
  catch (e) { return json({ ok: false, code: e?.code || 'export_invalid', error: e instanceof Error ? e.message : String(e) }, e?.aborted ? 499 : 400) }
  if (request.signal?.aborted) return json({ ok: false, code: 'export_cancelled', error: '导出已取消，未落半稿' }, 499)
  let preservedEditedDraft = false
  if (targetDocId && action === 'regenerate') {
    const ex = docs.getDocument(targetDocId), meta = db.prepare('SELECT * FROM conversation_export_meta WHERE doc_id=?').get(targetDocId)
    if (ex && (!meta || sha256Text(ex.content ?? '') !== meta.exported_content_hash || Number(ex.revision || 1) > Number(meta.source_revision || 1))) preservedEditedDraft = true
  }
  const created = docs.createDocument({ title: preservedEditedDraft ? `${docTitle}（重生成底稿）` : docTitle, content: assembled.markdown, caseId: b.caseId || undefined, source: 'conversation_export' })
  const now = Date.now()
  db.prepare('INSERT OR REPLACE INTO conversation_export_meta(doc_id,thread_id,exported_content_hash,verified,action,source_revision,created_at,updated_at) VALUES(?,?,?,0,?,?,?,?)')
    .run(created.id, threadId || 'manual', sha256Text(created.content ?? assembled.markdown), action, Number(created.revision || 1), now, now)
  return json({ ok: true, action, document: created, charCount: assembled.charCount, sectionCount: assembled.sectionCount, defaultFileName: assembled.defaultFileName, preservedEditedDraft, verified: false, ref: { docId: created.id, revision: Number(created.revision || 1) } }, 201)
}

function mountDocumentCrudRoutes({ db, docs, docxService, governance, apiRoute, json, visibleDocuments, readCaseDocument, updateGoverned }) {
  apiRoute('/documents', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams
    const documents = await visibleDocuments({ query: sp.get('query') ?? sp.get('q') ?? '', caseId: sp.get('caseId') ?? sp.get('case_id') ?? '', limit: sp.get('limit') ?? undefined })
    return json({ ok: true, documents, count: documents.length })
  })
  apiRoute('/rule-tables/diff', ['POST'], async (req) => { const { familyId, runA, runB } = await req.json(); return json({ familyId, runA, runB, diff: diffRuleTable(db, docs, familyId, runA, runB) }) })
  apiRoute('/rule-tables/run', ['POST'], async (req) => {
    const { caseId, topic, court, scope, rows, gaps, method } = await req.json()
    if (!caseId || !topic || !court || !Array.isArray(rows)) throw docsError('规则表缺少案件、法院、主题或行', 400)
    const key = JSON.stringify(['rule_table', court, topic, scope.packs.map((p) => p.code).sort()])
    const prior = db.prepare("SELECT id,revision,content FROM documents WHERE case_id=? AND source_of=? AND deleted_at=''").get(caseId, key)
    const snap = { type: 'rule_table', runDate: nowIso(), caseId, court, topic, scope, method, gaps, rows }
    if (prior) snap.diff = compareRuleRows(JSON.parse(prior.content), snap)
    const content = JSON.stringify(snap, null, 2)
    const doc = prior ? docs.updateDocument(prior.id, { expected_revision: prior.revision, content, note: '规则表重跑' }) : docs.createDocument({ title: `${court} · ${topic} 拘束规则`, caseId, kind: 'rule_table', artifact_role: 'deliverable', source_of: key, content })
    return json({ familyId: doc.id, run: doc.revision, ...snap })
  })
  apiRoute('/documents/get', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams
    const doc = await readCaseDocument(sp.get('id') ?? '', [...sp.getAll('caseId'), ...sp.getAll('case_id')], req.signal)
    if (!sp.has('revision')) return json({ ok: true, document: doc })
    const rev = Number(sp.get('revision'))
    if (!Number.isSafeInteger(rev) || rev < 1) throw docsError('版本号无效', 400)
    if (rev === doc.revision) return json({ ok: true, document: doc })
    const ver = db.prepare("SELECT title,kind,content,revision,lower(attachment_path) LIKE '%.docx' AS has_docx_original FROM doc_versions WHERE document_id=? AND revision=?").get(doc.id, rev)
    if (!ver) throw docsError('指定文书版本不存在', 404)
    return json({ ok: true, document: { id: doc.id, case_id: doc.case_id, ...ver } })
  })
  apiRoute('/documents/create', ['POST'], async (req) => json({ ok: true, document: docs.createDocument((await req.json()) ?? {}) }))
  apiRoute('/export/conversation', ['POST'], (req) => handleExportConversationDraft(req, { db, docs, json }))
  apiRoute('/documents/save-draft', ['POST'], async (req) => {
    const b = (await req.json().catch(() => null)) ?? {}, id = str(b.id), content = b.content === undefined ? '' : String(b.content), title = str(b.title).trim() || '未命名底稿'
    if (!id) {
      const created = docs.createDocument({ title, content, caseId: b.caseId || undefined, source: 'draft' }), now = Date.now()
      db.prepare("INSERT OR REPLACE INTO conversation_export_meta(doc_id,thread_id,exported_content_hash,verified,action,source_revision,created_at,updated_at) VALUES(?,?,?,0,'draft',?,?,?)").run(created.id, str(b.threadId || 'manual'), sha256Text(content), Number(created.revision || 1), now, now)
      return json({ ok: true, document: created, emptyDraftAllowed: true, verified: false }, 201)
    }
    const existing = docs.getDocument(id); if (!existing) return json({ ok: false, code: 'not_found', error: '文档不存在' }, 404)
    const oldMeta = db.prepare('SELECT * FROM conversation_export_meta WHERE doc_id=?').get(id), changed = content !== String(existing.content ?? '')
    const updated = await updateGoverned(id, { content, ...(b.title ? { title } : {}) }, req.signal)
    const verificationInvalidated = Boolean(changed && oldMeta && Number(oldMeta.verified) === 1)
    if (changed || b.markVerified === false) db.prepare('UPDATE conversation_export_meta SET verified=0, updated_at=? WHERE doc_id=?').run(Date.now(), id)
    else if (b.markVerified === true) db.prepare('UPDATE conversation_export_meta SET verified=1, updated_at=? WHERE doc_id=?').run(Date.now(), id)
    const curMeta = db.prepare('SELECT verified FROM conversation_export_meta WHERE doc_id=?').get(id)
    return json({ ok: true, document: updated, changed, verificationInvalidated, verified: Boolean(curMeta && Number(curMeta.verified) === 1) })
  })
  apiRoute('/documents/update', ['POST'], async (req) => { const { id, ...patch } = (await req.json()) ?? {}; return json({ ok: true, document: await updateGoverned(id, patch, req.signal) }) })
  apiRoute('/documents/delete', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    if (process.env.JUSCITE_TEAM_MODE === '1') { await governance.authorize(b.id, 'manage', req.signal); governance.unlocked(b.id) }
    return json(docs.deleteDocument(b.id))
  })
}

function mountDocumentTrashRoutes({ docs, governance, apiRoute, json }) {
  apiRoute('/documents/trash', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams
    const documents = docs.listDocuments({ trashed: true, query: sp.get('query') ?? '', limit: sp.get('limit') ?? undefined })
    return json({ ok: true, documents, count: documents.length })
  })
  apiRoute('/documents/restore', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    if (process.env.JUSCITE_TEAM_MODE === '1') await governance.authorize(b.id, 'manage', req.signal)
    return json({ ok: true, document: docs.restoreDocument(b.id) })
  })
  apiRoute('/documents/purge', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    if (process.env.JUSCITE_TEAM_MODE === '1') await governance.authorize(b.id, 'manage', req.signal)
    if (docs.getDocument(b.id, { includeDeleted: true }).deleted_at === '') return json({ ok: false, error: '文书还在文书库，先移入回收站' }, 400)
    return json(docs.purgeDocument(b.id))
  })
  apiRoute('/documents/from-render', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, rid = b.render_id ?? b.renderId ?? b.id ?? ''
    if (!str(rid)) return json({ ok: false, error: '缺少渲染记录 id' }, 400)
    return json({ ok: true, document: docs.documentFromRender(rid, b.title, b.deliverable_batch ?? b.deliverableBatch) })
  })
  apiRoute('/documents/attachment', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams, id = sp.get('id') ?? ''
    if (!id.trim()) return json({ ok: false, error: '缺少文书 id' }, 400)
    return json({ ok: true, ...docs.documentAttachment(id, { maxBytes: sp.get('maxBytes') }) })
  })
}

function mountDocumentHistoryAndLifecycle({ db, docs, docxService, governance, apiRoute, json }) {
  governance.route('/versions/rename', ['POST'], 'edit', (id, a, q) => {
    governance.unlocked(id)
    return transact(db, () => { const r = docs.renameVersion(id, q.versionId, q.displayName); governance.event(id, a, 'version_named', q.versionId); return r })
  })
  governance.route('/documents/comments', ['POST'], 'review', governance.changeComment)
  governance.route('/documents/history', ['GET'], (q) => (q.download ? 'export' : 'view'), (id, a, q) => {
    const cur = docs.getDocument(id), rev = Number(q.revision || cur.revision)
    if (q.download || q.preview) {
      const f = docxService.open({ documentId: id, revision: rev })
      return q.download ? { filename: f.filename, contentBase64: f.contentBase64 } : { revision: rev, paragraphs: extractDocxParagraphs(Buffer.from(f.contentBase64, 'base64')).map((p) => p.text) }
    }
    const byRev = new Map()
    for (const r of db.prepare('SELECT seq,revision,status,reason,call_id,change_ids FROM docx_changes WHERE document_id=? ORDER BY seq').all(id)) {
      const list = byRev.get(r.revision) ?? []; list.push({ id: r.seq, status: r.status, reason: r.reason, callId: r.call_id, changeIds: JSON.parse(r.change_ids) }); byRev.set(r.revision, list)
    }
    const rows = [cur, ...db.prepare('SELECT id,title,revision,display_name,note,attachment_path FROM doc_versions WHERE document_id=? ORDER BY revision DESC,id').all(id)]
    const versions = rows.map((r) => ({ versionId: r === cur ? null : r.id, revision: r.revision, displayName: r.display_name, title: r.title, note: r.note, hasOriginal: /\.docx$/i.test(r.attachment_path), source: r.revision === 1 ? cur.source : null, changes: byRev.get(r.revision) || [] }))
    return { revision: rev, comments: governance.listComments(id, a, rev), versions, events: governance.activity(id, q.limit) }
  })
  apiRoute('/documents/stats', ['GET'], async (req) => {
    if (!governance.team() && !db.prepare('SELECT 1 FROM document_members LIMIT 1').get()) return json({ ok: true, ...docs.documentStats() })
    const ids = []
    for (const { id } of db.prepare("SELECT id FROM documents WHERE deleted_at=''").all()) {
      if (governance.team() || governance.managed(id)) { try { await governance.authorize(id, 'view', req.signal) } catch (e) { if (e.code === 'no_permission') continue; throw e } }
      ids.push(id)
    }
    return json({ ok: true, ...docs.documentStats(ids) })
  })
  apiRoute('/documents/versions', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams, id = sp.get('id') ?? ''
    if (!id.trim()) return json({ ok: false, error: '缺少文书 id' }, 400)
    return json({ ok: true, versions: docs.listVersions(id, { limit: sp.get('limit') }) })
  })
  apiRoute('/documents/restore-version', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    if (b.expected_revision !== undefined && b.expectedRevision !== undefined && b.expectedRevision !== b.expected_revision) throw docsError('恢复版本条件不一致', 409)
    const exp = b.expected_revision !== undefined ? b.expected_revision : b.expectedRevision
    if (process.env.JUSCITE_TEAM_MODE === '1') { await governance.authorize(b.id, 'edit', req.signal); governance.unlocked(b.id) }
    return json({ ok: true, document: docs.restoreVersion(b.id, b.version_id ?? b.versionId, exp) })
  })
  mountDocumentTrashRoutes({ docs, governance, apiRoute, json })
}

export function mountTemplatesAndDocuments(ctx, deps) {
  const { db, docs, apiRoute, json, visibleDocuments } = deps
  db.exec(`CREATE TABLE IF NOT EXISTS conversation_export_meta (doc_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, exported_content_hash TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, action TEXT NOT NULL DEFAULT 'export', source_revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`)
  apiRoute('/state', ['GET', 'HEAD'], async () => {
    const documents = await visibleDocuments({ limit: 20 }), ids = JSON.stringify(documents.map((d) => d.id))
    return json({
      approvals: db.prepare("SELECT count(*) n FROM approval_instances WHERE state='pending' AND document_id IN (SELECT value FROM json_each(?))").get(ids).n,
      governance: db.prepare('SELECT count(DISTINCT document_id) n FROM document_members WHERE document_id IN (SELECT value FROM json_each(?))').get(ids).n,
      sign_requests: (() => { try { return db.prepare('SELECT count(*) n FROM sign_requests').get().n } catch { return 0 } })(),
      ok: true, templates: docs.listTemplates(), builtinReportTemplates: docs.listBuiltinReportTemplates(),
      renders: docs.listRenders({ limit: 20 }), documents, stats: docs.stats(), exportDir: docs.exportRoot(),
    })
  })
  mountTemplateRoutes(deps)
  mountDocumentCrudRoutes(deps)
  mountDocumentHistoryAndLifecycle(deps)
}
