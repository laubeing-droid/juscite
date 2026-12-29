// Folder tree, labels/naming/tag-rules/actions, lock/wopi, OCR docling, and review revision/delivery routes.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createLabelVocabularyService } from '../annotations.js'
import { createNamingService, renderDocumentName } from '../naming.js'
import { createTagRulesService } from '../tag-rules.js'
import { createDocActionsService } from '../actions.js'
import { createWopiService } from '../wopi.js'
import { extractJudgment } from '../review.js'
import { completeTurn } from '../upstream/juscite/pi-adapter.js'
import { DEFAULT_REVIEW_AUTHOR } from '../shared/constants.js'
import { str, docsError } from '../shared/utils.js'
import { docsErrorNamed } from './schemas.js'
import { buildTrackedDocx, safeExportName } from './zip-docx.js'

const folderRow = (r) => r ? { id: r.id, parentId: r.parent_id ?? null, name: r.name, deletedAt: r.deleted_at || '', createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) } : null

function isFolderDescendant(db, candParentId, folderId) {
  let cur = candParentId
  const seen = new Set()
  while (cur) {
    if (cur === folderId || seen.has(cur)) return true
    seen.add(cur)
    cur = db.prepare('SELECT parent_id FROM doc_folders WHERE id = ?').get(cur)?.parent_id ?? null
  }
  return false
}

const dupFolderCheck = (db, parentId, name, excludeId = null) => {
  if (parentId) {
    return excludeId
      ? db.prepare("SELECT 1 FROM doc_folders WHERE parent_id = ? AND name = ? AND id != ? AND deleted_at = ''").get(String(parentId), name, excludeId)
      : db.prepare("SELECT 1 FROM doc_folders WHERE parent_id = ? AND name = ? AND deleted_at = ''").get(String(parentId), name)
  }
  return excludeId
    ? db.prepare("SELECT 1 FROM doc_folders WHERE parent_id IS NULL AND name = ? AND id != ? AND deleted_at = ''").get(name, excludeId)
    : db.prepare("SELECT 1 FROM doc_folders WHERE parent_id IS NULL AND name = ? AND deleted_at = ''").get(name)
}

function listFolders(db, { includeDeleted = false } = {}) {
  const rows = db.prepare(includeDeleted ? 'SELECT * FROM doc_folders ORDER BY name' : "SELECT * FROM doc_folders WHERE deleted_at = '' ORDER BY name").all()
  return { folders: rows.map((r) => ({ ...folderRow(r), docCount: Number(db.prepare("SELECT COUNT(*) AS n FROM doc_folder_items fi JOIN documents d ON d.id = fi.doc_id WHERE fi.folder_id = ? AND d.deleted_at = ''").get(r.id).n) })) }
}

function createFolder(db, { name, parentId = null }) {
  const clean = str(name); if (!clean) throw docsError('文件夹名称不能为空', 400)
  if (parentId != null && parentId !== '' && !db.prepare("SELECT * FROM doc_folders WHERE id = ? AND deleted_at = ''").get(String(parentId))) throw docsError(`父文件夹不存在或跨库伪父: ${parentId}`, 404)
  if (dupFolderCheck(db, parentId, clean)) throw docsError(`同父文件夹下已存在同名目录: ${clean}`, 409)
  const id = `fld_${randomUUID().slice(0, 12)}`, now = Date.now()
  db.prepare("INSERT INTO doc_folders (id, parent_id, name, deleted_at, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?)").run(id, parentId || null, clean, now, now)
  db.prepare('INSERT INTO doc_folder_events (id, folder_id, kind, to_parent_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(`fe_${randomUUID().slice(0, 12)}`, id, 'create', parentId || null, JSON.stringify({ name: clean }), now)
  return { folder: folderRow(db.prepare('SELECT * FROM doc_folders WHERE id = ?').get(id)) }
}

function updateFolder(db, { id, name }) {
  const cur = db.prepare("SELECT * FROM doc_folders WHERE id = ? AND deleted_at = ''").get(String(id))
  if (!cur) throw docsError(`文件夹不存在: ${id}`, 404)
  const clean = str(name); if (!clean) throw docsError('文件夹名称不能为空', 400)
  if (dupFolderCheck(db, cur.parent_id, clean, cur.id)) throw docsError(`同父文件夹下已存在同名目录: ${clean}`, 409)
  db.prepare('UPDATE doc_folders SET name = ?, updated_at = ? WHERE id = ?').run(clean, Date.now(), cur.id)
  return { folder: folderRow(db.prepare('SELECT * FROM doc_folders WHERE id = ?').get(cur.id)) }
}

function moveFolder(db, { id, targetParentId = null }) {
  const cur = db.prepare("SELECT * FROM doc_folders WHERE id = ? AND deleted_at = ''").get(String(id))
  if (!cur) throw docsError(`文件夹不存在: ${id}`, 404)
  const target = targetParentId ? String(targetParentId) : null
  if (target) {
    if (target === cur.id) throw docsError('禁止将文件夹移动到自身', 400)
    if (!db.prepare("SELECT * FROM doc_folders WHERE id = ? AND deleted_at = ''").get(target)) throw docsError(`目标父文件夹不存在或跨库伪父: ${target}`, 404)
    if (isFolderDescendant(db, target, cur.id)) throw docsError('禁止将文件夹移动到自身后代', 400)
  }
  if (dupFolderCheck(db, target, cur.name, cur.id)) throw docsError(`目标目录已存在同名文件夹: ${cur.name}`, 409)
  const now = Date.now()
  db.prepare('UPDATE doc_folders SET parent_id = ?, updated_at = ? WHERE id = ?').run(target, now, cur.id)
  db.prepare('INSERT INTO doc_folder_events (id, folder_id, kind, from_parent_id, to_parent_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`fe_${randomUUID().slice(0, 12)}`, cur.id, 'move', cur.parent_id, target, '{}', now)
  return { folder: folderRow(db.prepare('SELECT * FROM doc_folders WHERE id = ?').get(cur.id)) }
}

function deleteFolder(db, { id, mode = 'only_folder' }) {
  const cur = db.prepare("SELECT * FROM doc_folders WHERE id = ? AND deleted_at = ''").get(String(id))
  if (!cur) throw docsError(`文件夹不存在: ${id}`, 404)
  if (!['only_folder', 'subtree_trash'].includes(mode)) throw docsError('删夹模式仅支持 only_folder 或 subtree_trash', 400)
  const now = Date.now(), stamp = new Date(now).toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    if (mode === 'only_folder') {
      db.prepare('UPDATE doc_folders SET parent_id = ?, updated_at = ? WHERE parent_id = ?').run(cur.parent_id, now, cur.id)
      if (cur.parent_id) db.prepare('UPDATE OR IGNORE doc_folder_items SET folder_id = ? WHERE folder_id = ?').run(cur.parent_id, cur.id)
      db.prepare('DELETE FROM doc_folder_items WHERE folder_id = ?').run(cur.id)
      db.prepare('UPDATE doc_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(stamp, now, cur.id)
    } else {
      const queue = [cur.id], all = []
      while (queue.length) { const fid = queue.shift(); all.push(fid); for (const c of db.prepare("SELECT id FROM doc_folders WHERE parent_id = ? AND deleted_at = ''").all(fid)) queue.push(c.id) }
      for (const fid of all) db.prepare('UPDATE doc_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(stamp, now, fid)
    }
    db.prepare('INSERT INTO doc_folder_events (id, folder_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?)').run(`fe_${randomUUID().slice(0, 12)}`, cur.id, `delete:${mode}`, JSON.stringify({ mode }), now)
    db.exec('COMMIT')
  } catch (err) { if (db.isTransaction) db.exec('ROLLBACK'); throw err }
  return { ok: true, id: cur.id, mode, canonicalDocsPreserved: true }
}

function restoreFolder(db, { id }) {
  const cur = db.prepare('SELECT * FROM doc_folders WHERE id = ?').get(String(id))
  if (!cur) throw docsError(`文件夹不存在: ${id}`, 404)
  const now = Date.now()
  db.prepare("UPDATE doc_folders SET deleted_at = '', updated_at = ? WHERE id = ?").run(now, cur.id)
  if (cur.deleted_at) {
    const queue = [cur.id]
    while (queue.length) {
      const fid = queue.shift()
      for (const c of db.prepare('SELECT id FROM doc_folders WHERE parent_id = ? AND deleted_at = ?').all(fid, cur.deleted_at)) {
        db.prepare("UPDATE doc_folders SET deleted_at = '', updated_at = ? WHERE id = ?").run(now, c.id); queue.push(c.id)
      }
    }
  }
  return { folder: folderRow(db.prepare('SELECT * FROM doc_folders WHERE id = ?').get(cur.id)) }
}

function moveDocuments(db, docs, { docIds = [], targetFolderId, names = {}, allowConflictError = true }) {
  const target = db.prepare("SELECT * FROM doc_folders WHERE id = ? AND deleted_at = ''").get(String(targetFolderId))
  if (!target) throw docsError(`目标文件夹不存在或跨库伪父: ${targetFolderId}`, 404)
  const now = Date.now(), moved = []
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const rawId of docIds) {
      const docId = String(rawId), doc = docs.getDocument(docId)
      if (!doc) throw docsError(`文书不存在: ${docId}`, 404)
      const itemName = str(names[docId]) || doc.title || docId
      if (db.prepare('SELECT 1 FROM doc_folder_items WHERE folder_id = ? AND doc_id = ?').get(target.id, docId)) { moved.push({ docId, name: itemName, skippedDuplicate: true }); continue }
      if (allowConflictError && db.prepare('SELECT doc_id FROM doc_folder_items WHERE folder_id = ? AND name = ?').get(target.id, itemName)) throw docsError(`目标夹已存在同名文书，整批已回滚: ${itemName}`, 409)
      db.prepare('DELETE FROM doc_folder_items WHERE doc_id = ?').run(docId)
      db.prepare('INSERT INTO doc_folder_items (folder_id, doc_id, name, added_at) VALUES (?, ?, ?, ?)').run(target.id, docId, itemName, now)
      db.prepare('INSERT INTO doc_folder_events (id, folder_id, doc_id, kind, to_parent_id, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`fe_${randomUUID().slice(0, 12)}`, target.id, docId, 'move_doc', target.id, JSON.stringify({ name: itemName }), now)
      moved.push({ docId, name: itemName, revision: doc.revision })
    }
    db.exec('COMMIT')
  } catch (err) { if (db.isTransaction) db.exec('ROLLBACK'); throw err }
  return { ok: true, targetFolderId: target.id, moved }
}

function createDefaultSummaryLlm(config) {
  if (typeof config?.summaryLlmTurn === 'function') return config.summaryLlmTurn
  return async ({ kind, text, signal }) => {
    if (!process.env.JUSCITE_RUNTIME_URL) throw Object.assign(new Error('文书批动作模型通道未配置'), { code: 'summary_model_unconfigured', status: 503, docsStatus: 503 })
    try {
      const turn = await completeTurn({ prompt: `请基于以下文书原文生成忠实${kind === 'summary' ? '摘要' : kind}候选（严禁编造原文未载明的事实或法条）：\n\n${text}`, toolPolicy: 'none', signal })
      if (turn?.cancelled || turn?.status === 'cancelled' || signal?.aborted) throw Object.assign(new Error('已取消'), { name: 'AbortError', cancelled: true })
      if (turn?.status !== 'completed' || !String(turn?.text ?? '').trim()) throw Object.assign(new Error(turn?.error || '文书批动作模型通道未就绪'), { code: 'summary_model_unconfigured', status: 503, docsStatus: 503 })
      return turn.text
    } catch (err) {
      if (err?.name === 'AbortError' || err?.cancelled || signal?.aborted) throw err
      throw Object.assign(new Error(`文书批动作模型通道未配置或不可用：${err?.message || err}`), { code: 'summary_model_unconfigured', status: 503, docsStatus: 503 })
    }
  }
}

async function handleReviewRevisions(request, { docs, json }) {
  const input = await request.json(), text = typeof input.text === 'string' ? input.text : '', edits = Array.isArray(input.edits) ? input.edits : []
  const items = [], kept = []
  for (const edit of edits) {
    const item = { id: edit && edit.id !== undefined ? edit.id : String(items.length), status: 'applied', reason: '', paragraph: null }
    const start = edit?.start, end = edit?.end
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) { item.status = 'rejected'; item.reason = '修订定位缺失（start/end 须为整数）' }
    else {
      let paragraph = 0, crossing = false
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) {
        if (at < start) { paragraph += 1; continue }
        if (end > at) crossing = true; break
      }
      item.paragraph = paragraph
      if (crossing || /[\r\n]/.test(String(edit.before ?? '')) || /[\r\n]/.test(String(edit.after ?? ''))) {
        item.status = 'rejected'; item.reason = `修订跨段（第 ${paragraph + 1} 段）：一条修订须位于同一原文段落，请按段拆分`
      }
    }
    items.push(item)
    if (item.status === 'applied') kept.push(edit)
  }
  const cleanExport = kept.length === 0 && input.allowCleanExport === true
  if (!kept.length && !cleanExport) throw docsErrorNamed('所选修订无一可落痕（缺条款/跨段/定位缺失）：首版不导出且明示', 400, 'review_export_empty')
  const author = input.author === undefined || input.author === null || (typeof input.author === 'string' && !input.author.trim()) ? DEFAULT_REVIEW_AUTHOR : input.author
  const payload = buildTrackedDocx({ ...input, author, edits: kept }), filename = safeExportName(input.filename, cleanExport ? '文档导出' : '合同所选修订', 'docx')
  if (request.signal.aborted) throw docsError('导出已取消', 400)
  mkdirSync(docs.exportRoot(), { recursive: true })
  const outPath = join(docs.exportRoot(), filename)
  try { writeFileSync(outPath, payload, { flag: 'wx' }) }
  catch (e) { if (e?.code === 'EEXIST') throw docsErrorNamed(`同名导出文件已存在：${filename}（不覆盖已出副本，请换名或删除旧件）`, 409, 'same_name_conflict'); throw e }
  return json({ ok: true, path: outPath, filename, bytes: payload.length, base64: payload.toString('base64'), applied_ids: kept.map((e) => e.id), items, clean: cleanExport })
}

function mountFolderAndActionRoutes(ctx, { folders, tagRules, docActions, labelVocab, apiRoute, wrap }) {
  apiRoute('/tag-rules/list', ['GET', 'HEAD'], wrap(() => ({ ok: true, ...tagRules.listRules() })))
  apiRoute('/tag-rules/upsert', ['POST'], wrap((b) => ({ ok: true, ...tagRules.upsertRule(b) })))
  apiRoute('/tag-rules/preview', ['POST'], wrap((b) => ({ ok: true, ...tagRules.preview(b.docs || []) })))
  apiRoute('/tag-rules/apply', ['POST'], wrap((b) => ({ ok: true, ...tagRules.applyToDoc(b.doc || b, { revision: b.revision, contentReady: b.contentReady }) })))
  apiRoute('/folders/list', ['GET', 'HEAD'], wrap((q) => ({ ok: true, ...folders.listFolders({ includeDeleted: q.includeDeleted === '1' }) })))
  apiRoute('/folders/create', ['POST'], wrap((b) => ({ ok: true, ...folders.createFolder(b) })))
  apiRoute('/folders/update', ['POST'], wrap((b) => ({ ok: true, ...folders.updateFolder(b) })))
  apiRoute('/folders/move', ['POST'], wrap((b) => ({ ok: true, ...folders.moveFolder(b) })))
  apiRoute('/folders/delete', ['POST'], wrap((b) => ({ ok: true, ...folders.deleteFolder(b) })))
  apiRoute('/folders/restore', ['POST'], wrap((b) => ({ ok: true, ...folders.restoreFolder(b) })))
  apiRoute('/folders/move-documents', ['POST'], wrap((b) => ({ ok: true, ...folders.moveDocuments(b) })))
  apiRoute('/actions/summary', ['POST'], wrap((b, req) => docActions.runSummaryAction({ docIds: b.docIds, kind: b.kind, signal: req.signal })))
  apiRoute('/actions/apply', ['POST'], wrap((b) => docActions.applyCandidate(b.candidateId)))
  apiRoute('/actions/candidates', ['GET', 'HEAD'], wrap((q) => ({ ok: true, ...docActions.listCandidates(q.docId) })))
  ctx.tools.register(defineTool({
    name: 'document_label_search_or_create', description: '在文书标注词表内按大小写不敏感子串检索候选标签；仅当用户显式设置 createIfNotFound=true 时才创建新标签（零模型调用）。',
    parameters: { text: { type: 'string', required: true }, type: { type: 'string', required: false }, setId: { type: 'string', required: false }, createIfNotFound: { type: 'boolean', required: false } },
    policy: 'on-request', execute: (a) => Promise.resolve(labelVocab.searchOrCreateLabel(a ?? {})), presentCall: () => ({ card: 'generic', title: '检索或创建标签', kind: 'other' }),
  }))
}

function mountW21Routes(ctx, { db, docs, config, apiRoute, json }) {
  const labelVocab = createLabelVocabularyService({ db }), naming = createNamingService({ db }), tagRules = createTagRulesService({ db })
  const docActions = createDocActionsService({ db, docs, llmTurn: createDefaultSummaryLlm(config) })
  const folders = {
    listFolders: (o) => listFolders(db, o), createFolder: (o) => createFolder(db, o), updateFolder: (o) => updateFolder(db, o),
    moveFolder: (o) => moveFolder(db, o), deleteFolder: (o) => deleteFolder(db, o), restoreFolder: (o) => restoreFolder(db, o),
    moveDocuments: (o) => moveDocuments(db, docs, o),
  }
  Object.assign(docs, { labelVocab, naming, tagRules, docActions, folders })
  const wrap = (fn) => async (req) => {
    try { return json(await fn(['GET', 'HEAD'].includes(req.method) ? Object.fromEntries(new URL(req.url).searchParams) : ((await req.json()) ?? {}), req)) }
    catch (e) { return json({ ok: false, code: e?.code || 'invalid_request', error: e?.message || String(e) }, e?.status || e?.docsStatus || 400) }
  }
  apiRoute('/annotations/labels', ['GET', 'POST'], async (req) => {
    try {
      if (req.method === 'GET') return json({ ok: true, ...labelVocab.listLabels(Object.fromEntries(new URL(req.url).searchParams)) })
      const b = (await req.json()) ?? {}
      if (b.action === 'delete') return json({ ok: true, ...labelVocab.deleteOrDisableLabel(b.id) })
      if (b.action === 'update') return json({ ok: true, ...labelVocab.updateLabel(b.id, b) })
      if (b.action === 'bind') return json({ ok: true, ...labelVocab.bindDocumentLabel(b) })
      return json({ ok: true, ...labelVocab.createLabel(b) })
    } catch (e) { return json({ ok: false, code: e?.code || 'label_error', error: e?.message || String(e) }, e?.status || 400) }
  })
  apiRoute('/annotations/labelsets', ['GET', 'POST'], async (req) => {
    try {
      if (req.method === 'GET') return json({ ok: true, ...labelVocab.listLabelsets() })
      const b = (await req.json()) ?? {}
      return json({ ok: true, ...(b.action === 'set-default' ? labelVocab.setDefaultLabelset(b.id) : labelVocab.createLabelset(b)) })
    } catch (e) { return json({ ok: false, code: e?.code || 'labelset_error', error: e?.message || String(e) }, e?.status || 400) }
  })
  apiRoute('/annotations/search-or-create', ['POST'], wrap((b) => labelVocab.searchOrCreateLabel(b)))
  apiRoute('/annotations/index', ['POST'], wrap((b) => labelVocab.createDocumentIndex(b.docId, b.entries, { revision: b.revision, text: b.text })))
  apiRoute('/naming/templates', ['GET', 'POST'], async (req) => {
    try {
      if (req.method === 'GET') return json({ ok: true, ...naming.listTemplates() })
      const b = (await req.json()) ?? {}
      return json({ ok: true, ...(b.action === 'set-default' ? naming.setDefault(b.id) : naming.createTemplate(b)) })
    } catch (e) { return json({ ok: false, code: e?.code || 'naming_error', error: e?.message || String(e) }, e?.status || 400) }
  })
  apiRoute('/naming/preview', ['POST'], wrap((b) => ({ ok: true, ...naming.preview(b.templateId, b.items, { unverifiedPrefix: b.unverifiedPrefix || '' }) })))
  apiRoute('/naming/render', ['POST'], wrap((b) => ({ ok: true, ...renderDocumentName(b.pattern, b.fields, { originalName: b.originalName, unverifiedPrefix: b.unverifiedPrefix || '' }) })))
  mountFolderAndActionRoutes(ctx, { folders, tagRules, docActions, labelVocab, apiRoute, wrap })
}

export function mountFoldersAndReviewRoutes(ctx, { db, docs, docxService, config, apiRoute, json, getDeliveries }) {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_folders (id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL, deleted_at TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS doc_folder_items (folder_id TEXT NOT NULL, doc_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL, PRIMARY KEY (folder_id, doc_id));
    CREATE TABLE IF NOT EXISTS doc_folder_events (id TEXT PRIMARY KEY, folder_id TEXT NOT NULL, doc_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, from_parent_id TEXT, to_parent_id TEXT, payload_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);`)
  mountW21Routes(ctx, { db, docs, config, apiRoute, json })
  apiRoute('/lock', ['POST'], async (req) => json(docxService.lockDocument(await req.json())))
  apiRoute('/unlock', ['POST'], async (req) => json(docxService.unlockDocument(await req.json())))
  if (config?.wopiEnabled === true) {
    const wopi = createWopiService({ db, docs, docx: docxService, apiRoute, json, providerUrl: typeof config?.wopiProviderUrl === 'string' ? config.wopiProviderUrl : '' })
    ctx.effect(() => () => wopi.close())
  }
  apiRoute('/ocr/docling-import', ['POST'], async (req) => json(await docs.doclingImport(await req.json(), { signal: req.signal })))
  apiRoute('/ocr/sat-segment', ['POST'], async (req) => json(await docs.doclingSegment(await req.json(), { signal: req.signal })))
  apiRoute('/review/comments', ['POST'], async (req) => json(await docs.docxComments(await req.json(), { signal: req.signal })))
  apiRoute('/review/compare', ['POST'], async (req) => json(await docs.contractCompare(await req.json(), { signal: req.signal })))
  apiRoute('/review/revisions', ['POST'], (req) => handleReviewRevisions(req, { docs, json }))
  apiRoute('/deliveries/review/collect', ['POST'], async (req) => json(await getDeliveries().collectSource((await req.json()) ?? {})))
  apiRoute('/deliveries/review/freeze', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, delivery: await getDeliveries().freezeForSubmission(b, { signal: req.signal, actor: str(b.actor) }) }) })
  apiRoute('/deliveries/review/verify', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, delivery: await getDeliveries().verifyBody(str(b.id), { action: str(b.action) || 'verify', items: b.items, sets: b.sets, header: b.header, actor: str(b.actor) }) }) })
  apiRoute('/deliveries/review/package', ['POST'], async (req) => { const b = (await req.json()) ?? {}; const p = await getDeliveries().buildFrozenPackage(str(b.id), { mode: str(b.mode) || 'final', actor: str(b.actor) }); return json({ ok: true, ...p, contentBase64: readFileSync(p.path).toString('base64') }) })
  apiRoute('/deliveries/review/list', ['GET', 'HEAD'], (req) => json({ ok: true, deliveries: getDeliveries().listReviewDeliveries({ documentId: new URL(req.url).searchParams.get('documentId') ?? '' }) }))
  apiRoute('/review/judgment', ['POST'], async (req) => json(extractJudgment(await req.json())))
  apiRoute('/review/evidence', ['POST'], async (req) => { const b = await req.json(); return json({ ok: true, ...docs.evidenceList(b.case_name, b.items, b.options) }) })
}
