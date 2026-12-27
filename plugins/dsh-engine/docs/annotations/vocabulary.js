import { withTx } from './common.js'

export const ANNOTATION_LABEL_TYPES = Object.freeze([
  'document-label', 'token-label', 'annotation-relation', 'document-relation',
])
const VALID_LABEL_TYPES = new Set(ANNOTATION_LABEL_TYPES)
const RELATION_LABEL_TYPES = new Set(['annotation-relation', 'document-relation'])

const vocabError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })
const shortId = (p) => `${p}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
const labelDto = (r) => r ? ({ id: r.id, text: r.text, type: r.type, color: r.color, readonly: Boolean(r.readonly), disabled: Boolean(r.disabled), createdAt: Number(r.created_at) }) : null
const labelsetDto = (r) => r ? ({ id: r.id, name: r.name, isDefault: Boolean(r.is_default), readonly: Boolean(r.readonly), createdAt: Number(r.created_at) }) : null

export function ensureLabelVocabularySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS annotation_label (
      id TEXT PRIMARY KEY, text TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN('document-label','token-label','annotation-relation','document-relation')),
      color TEXT NOT NULL DEFAULT '#3b82f6', readonly INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(text, type)
    );
    CREATE TABLE IF NOT EXISTS annotation_labelset (
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, is_default INTEGER NOT NULL DEFAULT 0,
      readonly INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_annotation_labelset_default ON annotation_labelset(is_default) WHERE is_default = 1;
    CREATE TABLE IF NOT EXISTS annotation_labelset_item (
      set_id TEXT NOT NULL REFERENCES annotation_labelset(id) ON DELETE CASCADE,
      label_id TEXT NOT NULL REFERENCES annotation_label(id) ON DELETE CASCADE, PRIMARY KEY (set_id, label_id)
    );
    CREATE TABLE IF NOT EXISTS document_label (
      id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, label_id TEXT NOT NULL REFERENCES annotation_label(id),
      set_id TEXT NOT NULL DEFAULT '', target_kind TEXT NOT NULL DEFAULT 'document', created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_document_label_doc ON document_label(doc_id, label_id);
    CREATE TABLE IF NOT EXISTS index_item (
      id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, revision INTEGER NOT NULL, parent_id TEXT,
      title TEXT NOT NULL, exact_string TEXT NOT NULL, occurrence INTEGER NOT NULL DEFAULT 1,
      page_token TEXT NOT NULL DEFAULT '', span_start INTEGER, span_end INTEGER,
      level INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_index_item_doc ON index_item(doc_id, revision);`)
}

function createLabelOp(db, checkPerm, { text, type, color = '#3b82f6', readonly = false, setId = '' }) {
  checkPerm('edit')
  const cleanText = String(text ?? '').trim()
  if (!cleanText) throw vocabError('label_text_empty', '标签文本不能为空', 400)
  if (!VALID_LABEL_TYPES.has(type)) throw vocabError('label_type_invalid', `非法标签类型: ${type}`, 400)
  if (setId) {
    const ls = db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(setId)
    if (!ls) throw vocabError('labelset_not_found', `词表不存在: ${setId}`, 404)
    if (ls.readonly) throw vocabError('labelset_readonly', '只读词表禁止新增标签', 403)
  }
  const id = shortId('lbl')
  try {
    db.prepare('INSERT INTO annotation_label (id, text, type, color, readonly, disabled, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)').run(id, cleanText, type, String(color || '#3b82f6'), readonly ? 1 : 0, Date.now())
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message || ''))) {
      const existing = db.prepare('SELECT * FROM annotation_label WHERE lower(text) = lower(?) AND type = ?').get(cleanText, type)
      if (existing) return { label: labelDto(existing), created: false }
    }
    throw err
  }
  if (setId) db.prepare('INSERT OR IGNORE INTO annotation_labelset_item (set_id, label_id) VALUES (?, ?)').run(setId, id)
  return { label: labelDto(db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(id)), created: true }
}

function validateIndexTree(entries) {
  for (let i = 0; i < entries.length; i += 1) {
    const p = entries[i].parentIndex ?? entries[i].parent_index
    if (p === undefined || p === null || p === -1) continue
    if (!Number.isInteger(p) || p < 0 || p >= entries.length) return { error: { ok: false, code: 'index_parent_out_of_range', error: `第 ${i} 项 parentIndex 越界: ${p}` } }
    if (p === i) return { error: { ok: false, code: 'index_parent_self_loop', error: `第 ${i} 项 parentIndex 指向自身` } }
  }
  const levels = new Array(entries.length).fill(0)
  for (let i = 0; i < entries.length; i += 1) {
    const visited = new Set([i])
    let cur = entries[i].parentIndex ?? entries[i].parent_index, depth = 0
    while (cur !== undefined && cur !== null && cur !== -1) {
      if (visited.has(cur)) return { error: { ok: false, code: 'index_parent_cycle', error: `检测到目录树循环引用（节点 ${i}）` } }
      visited.add(cur); depth += 1; cur = entries[cur].parentIndex ?? entries[cur].parent_index
    }
    levels[i] = depth
  }
  return { levels }
}

function anchorIndexEntries(entries, levels, srcText) {
  const anchored = []
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i], needle = String(e.exactString ?? e.exact_string ?? '')
    let spanStart = e.spanStart ?? null, spanEnd = e.spanEnd ?? null
    const occ = e.occurrence !== undefined && e.occurrence !== null ? Number(e.occurrence) : null
    const pageToken = String(e.pageToken ?? e.page_token ?? '')
    if (needle && srcText) {
      const hits = []
      let pos = 0
      while (pos <= srcText.length - needle.length) {
        const at = srcText.indexOf(needle, pos)
        if (at < 0) break
        hits.push({ occurrence: hits.length + 1, start: at, end: at + needle.length })
        pos = at + Math.max(needle.length, 1)
      }
      if (hits.length > 1 && occ === null && !pageToken) return { error: { ok: false, code: 'index_anchor_ambiguous', error: `文本「${needle}」出现 ${hits.length} 次，请指定 occurrence 或 pageToken`, entryIndex: i, candidates: hits } }
      if (hits.length >= 1) {
        const chosen = occ !== null ? hits[occ - 1] : hits[0]
        if (!chosen) return { error: { ok: false, code: 'index_occurrence_out_of_range', error: `occurrence=${occ} 超出命中数 ${hits.length}` } }
        spanStart = chosen.start; spanEnd = chosen.end
      }
    }
    anchored.push({
      id: `idx_${Math.random().toString(36).slice(2, 10)}${i}`, title: String(e.title || needle || `条目${i + 1}`),
      exactString: needle, occurrence: occ ?? 1, pageToken, spanStart, spanEnd, level: levels[i],
      parentIndex: e.parentIndex ?? e.parent_index ?? null,
    })
  }
  return { anchored }
}

function createDocumentIndexOp(db, checkPerm, docId, entries = [], { revision = 1, text = '' } = {}) {
  checkPerm('edit')
  if (!Array.isArray(entries) || entries.length === 0) throw vocabError('index_entries_empty', '索引条目不能为空', 400)
  const tree = validateIndexTree(entries)
  if (tree.error) return tree.error
  const anc = anchorIndexEntries(entries, tree.levels, String(text || ''))
  if (anc.error) return anc.error
  const now = Date.now(), anchored = anc.anchored
  withTx(db, () => {
    const ins = db.prepare(`INSERT INTO index_item (id, doc_id, revision, parent_id, title, exact_string, occurrence, page_token, span_start, span_end, level, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    for (const item of anchored) {
      const parentId = item.parentIndex !== null && item.parentIndex !== -1 ? anchored[item.parentIndex].id : null
      ins.run(item.id, String(docId), Number(revision), parentId, item.title, item.exactString, item.occurrence, item.pageToken, item.spanStart, item.spanEnd, item.level, now)
    }
  })
  return {
    ok: true, docId: String(docId), revision: Number(revision),
    items: anchored.map((a) => ({ id: a.id, title: a.title, level: a.level, pageToken: a.pageToken, occurrence: a.occurrence, spanStart: a.spanStart, spanEnd: a.spanEnd, parentId: a.parentIndex !== null && a.parentIndex !== -1 ? anchored[a.parentIndex].id : null })),
  }
}

function createLabelMutators(db, checkPerm) {
  const createLabel = (opts) => createLabelOp(db, checkPerm, opts)
  const updateLabel = (id, { text, color }) => {
    checkPerm('edit')
    const row = db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(String(id))
    if (!row) throw vocabError('label_not_found', `标签不存在: ${id}`, 404)
    if (row.readonly) throw vocabError('label_readonly', '内置只读标签禁止修改', 403)
    const nextText = text !== undefined ? String(text).trim() : row.text
    if (!nextText) throw vocabError('label_text_empty', '标签文本不能为空', 400)
    db.prepare('UPDATE annotation_label SET text = ?, color = ? WHERE id = ?').run(nextText, color !== undefined ? String(color) : row.color, row.id)
    return { label: labelDto(db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(row.id)) }
  }
  const deleteOrDisableLabel = (id) => {
    checkPerm('edit')
    const row = db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(String(id))
    if (!row) throw vocabError('label_not_found', `标签不存在: ${id}`, 404)
    if (row.readonly) throw vocabError('label_readonly', '内置只读标签禁止删除', 403)
    const used = Number(db.prepare('SELECT COUNT(*) AS n FROM document_label WHERE label_id = ?').get(row.id).n)
    if (used > 0) { db.prepare('UPDATE annotation_label SET disabled = 1 WHERE id = ?').run(row.id); return { disabled: true, deleted: false, usedCount: used, label: labelDto(db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(row.id)) } }
    db.prepare('DELETE FROM annotation_label WHERE id = ?').run(row.id)
    return { disabled: false, deleted: true, usedCount: 0 }
  }
  const searchOrCreateLabel = ({ text, type = 'document-label', setId = '', createIfNotFound = false, color = '#3b82f6' } = {}) => {
    const clean = String(text ?? '').trim()
    if (!clean) throw vocabError('label_text_empty', '标签查询词不能为空', 400)
    if (!VALID_LABEL_TYPES.has(type)) throw vocabError('label_type_invalid', `非法标签类型: ${type}`, 400)
    checkPerm(createIfNotFound ? 'edit' : 'view')
    const lower = clean.toLowerCase()
    const candidates = db.prepare('SELECT * FROM annotation_label WHERE type = ? AND disabled = 0 ORDER BY text').all(type)
      .filter((r) => String(r.text).toLowerCase().includes(lower))
      .map((r) => ({ id: r.id, text: r.text, type: r.type, exact: String(r.text).toLowerCase() === lower }))
    const exact = candidates.find((c) => c.exact)
    if (exact || !createIfNotFound) return { ok: true, candidates, selected: exact || null, created: false, modelCalled: false }
    const res = createLabel({ text: clean, type, color, setId })
    return { ok: true, candidates: [{ id: res.label.id, text: res.label.text, type: res.label.type, exact: true }], selected: res.label, created: res.created, modelCalled: false }
  }
  return { createLabel, updateLabel, deleteOrDisableLabel, searchOrCreateLabel }
}

export function createLabelVocabularyService({ db, authorize }) {
  ensureLabelVocabularySchema(db)
  const checkPerm = (action) => { if (typeof authorize === 'function' && !authorize(action)) throw vocabError('no_permission', `缺少标注词表权限: ${action}`, 403) }
  const muts = createLabelMutators(db, checkPerm)
  const listLabels = ({ type = '', includeDisabled = true } = {}) => {
    checkPerm('view')
    const clauses = [], params = []
    if (type) { clauses.push('type = ?'); params.push(type) }
    if (!includeDisabled) clauses.push('disabled = 0')
    return { labels: db.prepare(`SELECT * FROM annotation_label ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY type, text`).all(...params).map(labelDto) }
  }
  const createLabelset = ({ name, isDefault = false, readonly = false }) => {
    checkPerm('edit')
    const clean = String(name ?? '').trim()
    if (!clean) throw vocabError('labelset_name_empty', '词表名称不能为空', 400)
    const id = shortId('ls')
    withTx(db, () => {
      if (isDefault) db.prepare('UPDATE annotation_labelset SET is_default = 0 WHERE is_default = 1').run()
      db.prepare('INSERT INTO annotation_labelset (id, name, is_default, readonly, created_at) VALUES (?, ?, ?, ?, ?)').run(id, clean, isDefault ? 1 : 0, readonly ? 1 : 0, Date.now())
    })
    return { labelset: labelsetDto(db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(id)) }
  }
  const setDefaultLabelset = (setId) => {
    checkPerm('edit')
    const target = db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(String(setId))
    if (!target) throw vocabError('labelset_not_found', `词表不存在: ${setId}`, 404)
    withTx(db, () => { db.prepare('UPDATE annotation_labelset SET is_default = 0 WHERE is_default = 1').run(); db.prepare('UPDATE annotation_labelset SET is_default = 1 WHERE id = ?').run(target.id) })
    return { labelset: labelsetDto(db.prepare('SELECT * FROM annotation_labelset WHERE id = ?').get(target.id)) }
  }
  const bindDocumentLabel = ({ docId, labelId, setId = '', targetKind = 'document' }) => {
    checkPerm('edit')
    const lbl = db.prepare('SELECT * FROM annotation_label WHERE id = ?').get(String(labelId))
    if (!lbl) throw vocabError('label_not_found', `标签不存在: ${labelId}`, 404)
    if (targetKind === 'span' && RELATION_LABEL_TYPES.has(lbl.type)) throw vocabError('label_type_mismatch', `关系标签（${lbl.type}）不能绑定为 span 标签`, 400)
    const id = shortId('dl')
    db.prepare('INSERT INTO document_label (id, doc_id, label_id, set_id, target_kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, String(docId), lbl.id, String(setId || ''), String(targetKind || 'document'), Date.now())
    return { bindingId: id, docId: String(docId), labelId: lbl.id, setId: String(setId || ''), targetKind }
  }
  const listDocumentLabels = (docId) => db.prepare(`SELECT dl.id AS binding_id, dl.doc_id, dl.label_id, dl.set_id, dl.target_kind, dl.created_at, l.text, l.type, l.color, l.disabled FROM document_label dl JOIN annotation_label l ON l.id = dl.label_id WHERE dl.doc_id = ? ORDER BY dl.created_at ASC`).all(String(docId))
    .map((r) => ({ bindingId: r.binding_id, docId: r.doc_id, labelId: r.label_id, setId: r.set_id, targetKind: r.target_kind, text: r.text, type: r.type, color: r.color, disabled: Boolean(r.disabled) }))
  return {
    ANNOTATION_LABEL_TYPES, listLabels, ...muts,
    listLabelsets: () => { checkPerm('view'); return { labelsets: db.prepare('SELECT * FROM annotation_labelset ORDER BY is_default DESC, name').all().map(labelsetDto) } },
    createLabelset, setDefaultLabelset, bindDocumentLabel, listDocumentLabels,
    createDocumentIndex: (docId, entries, opts) => createDocumentIndexOp(db, checkPerm, docId, entries, opts),
  }
}
