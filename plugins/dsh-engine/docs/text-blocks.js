/** P02-W53（A0462）：文本块（邮件 / 信函短语库）。 */
import { randomUUID } from 'node:crypto'
import { docsError, nowIso } from './shared/utils.js'

export const FOLDER_SEPARATOR = '/'

const tbError = (code, message, status = 400) => docsError(message, status, code)

export function getFolderSegments(folder) {
  if (folder === null || folder === undefined) return []
  return String(folder).split(FOLDER_SEPARATOR).map((p) => p.trim()).filter(Boolean)
}

export function normalizeFolder(folder) {
  const segments = getFolderSegments(folder)
  return segments.length === 0 ? null : segments.join(FOLDER_SEPARATOR)
}

const STRIP_TAG_PATTERNS = [
  /<script\b[^>]*>[\s\S]*?<\/script>/gi,
  /<script\b[^>]*\/?>/gi,
  /<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi,
  /<object\b[^>]*>[\s\S]*?<\/object>/gi,
  /<embed\b[^>]*\/?>/gi,
  /<link\b[^>]*\/?>/gi,
]

export function sanitizeTextBlockHtml(html) {
  let out = String(html ?? ''), blocked = false
  for (const re of STRIP_TAG_PATTERNS) out = out.replace(re, () => { blocked = true; return '' })
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => { blocked = true; return '' })
  out = out.replace(/\b(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, (_, attr) => { blocked = true; return `${attr}=""` })
  out = out.replace(/<img\b[^>]*\bsrc\s*=\s*(["'])\s*(?:https?:)?\/\/[^"']*\1[^>]*\/?>/gi, () => { blocked = true; return '' })
  out = out.replace(/<img\b[^>]*\bsrc\s*=\s*(?:https?:)?\/\/[^\s>]+[^>]*\/?>/gi, () => { blocked = true; return '' })
  return { html: out, blocked }
}

export function ensureTextBlocksSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS text_blocks (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT, folder_key TEXT NOT NULL DEFAULT '',
    content_text TEXT, content_html TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_text_blocks_folder_name ON text_blocks(folder_key, name);`)
}

const toSummary = (row) => ({
  id: row.id, name: row.name, folder: row.folder ?? null, segments: getFolderSegments(row.folder),
  textAvailable: Boolean(row.text_available), htmlAvailable: Boolean(row.html_available), updatedAt: row.updated_at,
})

export function listTextBlocks(db, { folder, query = '' } = {}) {
  ensureTextBlocksSchema(db)
  const clauses = [], params = []
  if (folder !== undefined && folder !== null && String(folder) !== '') { clauses.push('folder_key = ?'); params.push(normalizeFolder(folder) || '') }
  const q = String(query ?? '').trim()
  if (q) { clauses.push('(name LIKE ? OR folder_key LIKE ?)'); params.push(`%${q}%`, `%${q}%`) }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  return db.prepare(`SELECT id, name, folder, updated_at,
    CASE WHEN content_text IS NOT NULL AND content_text <> '' THEN 1 ELSE 0 END AS text_available,
    CASE WHEN content_html IS NOT NULL AND content_html <> '' THEN 1 ELSE 0 END AS html_available
    FROM text_blocks ${where} ORDER BY folder_key ASC, name ASC`).all(...params).map(toSummary)
}

export function buildTextBlocksTree(summaries = []) {
  const root = { name: '', path: null, children: {}, items: [] }
  for (const item of summaries) {
    const segs = Array.isArray(item.segments) ? item.segments : getFolderSegments(item.folder)
    let cur = root, pathAcc = ''
    for (const seg of segs) {
      pathAcc = pathAcc ? `${pathAcc}/${seg}` : seg
      if (!cur.children[seg]) cur.children[seg] = { name: seg, path: pathAcc, children: {}, items: [] }
      cur = cur.children[seg]
    }
    cur.items.push(item)
  }
  return root
}

export function getTextBlock(db, id) {
  ensureTextBlocksSchema(db)
  const row = db.prepare('SELECT * FROM text_blocks WHERE id = ?').get(String(id ?? ''))
  if (!row) throw tbError('text_block_not_found', `文本块不存在：${id}`, 404)
  const sanitized = row.content_html ? sanitizeTextBlockHtml(row.content_html) : { html: null, blocked: false }
  return {
    id: row.id, name: row.name, folder: row.folder ?? null, segments: getFolderSegments(row.folder),
    contentText: row.content_text ?? null, contentHtml: sanitized.html,
    textAvailable: Boolean(row.content_text && row.content_text.length > 0),
    htmlAvailable: Boolean(sanitized.html && sanitized.html.length > 0),
    sanitizedBlocked: sanitized.blocked, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export function createTextBlock(db, input = {}) {
  ensureTextBlocksSchema(db)
  const name = String(input.name ?? '').trim()
  if (!name) throw tbError('text_block_name_required', '文本块名称必填', 400)
  const folder = normalizeFolder(input.folder), folderKey = folder || ''
  if (db.prepare('SELECT id FROM text_blocks WHERE folder_key = ? AND name = ?').get(folderKey, name)) {
    throw tbError('text_block_duplicate', `目录「${folder || '/'}」下已存在同名文本块：${name}`, 409)
  }
  const id = input.id ? String(input.id) : `tb_${randomUUID().slice(0, 12)}`, now = nowIso()
  const contentText = input.contentText ?? input.content_text ?? null
  const rawHtml = input.contentHtml ?? input.content_html ?? null
  const sanitized = rawHtml !== null && rawHtml !== undefined ? sanitizeTextBlockHtml(rawHtml) : { html: null, blocked: false }
  db.prepare('INSERT INTO text_blocks (id, name, folder, folder_key, content_text, content_html, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, name, folder, folderKey, contentText === null || contentText === undefined ? null : String(contentText), sanitized.html, now, now)
  return getTextBlock(db, id)
}

export function updateTextBlock(db, id, patch = {}) {
  ensureTextBlocksSchema(db)
  const existing = db.prepare('SELECT * FROM text_blocks WHERE id = ?').get(String(id ?? ''))
  if (!existing) throw tbError('text_block_not_found', `文本块不存在：${id}`, 404)
  const nextName = patch.name !== undefined ? String(patch.name).trim() : existing.name
  if (!nextName) throw tbError('text_block_name_required', '文本块名称必填', 400)
  const nextFolder = patch.folder !== undefined ? normalizeFolder(patch.folder) : existing.folder, nextFolderKey = nextFolder || ''
  if ((nextName !== existing.name || nextFolderKey !== existing.folder_key) && db.prepare('SELECT id FROM text_blocks WHERE folder_key = ? AND name = ? AND id <> ?').get(nextFolderKey, nextName, existing.id)) {
    throw tbError('text_block_duplicate', `目录「${nextFolder || '/'}」下已存在同名文本块：${nextName}`, 409)
  }
  const nextText = patch.contentText !== undefined || patch.content_text !== undefined ? (patch.contentText ?? patch.content_text) : existing.content_text
  const rawHtml = patch.contentHtml !== undefined || patch.content_html !== undefined ? (patch.contentHtml ?? patch.content_html) : existing.content_html
  const sanitized = rawHtml !== null && rawHtml !== undefined ? sanitizeTextBlockHtml(rawHtml) : { html: null, blocked: false }
  db.prepare('UPDATE text_blocks SET name = ?, folder = ?, folder_key = ?, content_text = ?, content_html = ?, updated_at = ? WHERE id = ?')
    .run(nextName, nextFolder, nextFolderKey, nextText === null || nextText === undefined ? null : String(nextText), sanitized.html, nowIso(), existing.id)
  return getTextBlock(db, existing.id)
}

export function deleteTextBlock(db, id) {
  ensureTextBlocksSchema(db)
  if (db.prepare('DELETE FROM text_blocks WHERE id = ?').run(String(id ?? '')).changes === 0) throw tbError('text_block_not_found', `文本块不存在：${id}`, 404)
  return { ok: true, deletedId: String(id) }
}

export function insertTextBlock({ text = '', block = null, cursor = null, mode = 'text' } = {}) {
  const original = String(text ?? '')
  const pos = Number.isInteger(cursor) ? Math.max(0, Math.min(cursor, original.length)) : original.length
  let snippet = '', blocked = false
  if ((mode === 'html' && block?.contentHtml) || (!String(block?.contentText ?? '') && block?.contentHtml)) {
    const s = sanitizeTextBlockHtml(block.contentHtml); snippet = s.html; blocked = s.blocked
  } else snippet = String(block?.contentText ?? '')
  return { value: original.slice(0, pos) + snippet + original.slice(pos), cursor: pos + snippet.length, undoValue: original, inserted: snippet, sanitizedBlocked: blocked }
}

export function mountTextBlockRoutes(ctx, { db, apiRoute, json }) {
  ensureTextBlocksSchema(db)
  const wrap = (fn) => async (req) => {
    try { return await fn(req) } catch (err) {
      if (err?.docsStatus) return json({ ok: false, code: err.code || 'text_block_error', reason_code: err.code || 'text_block_error', error: err.message }, err.docsStatus)
      throw err
    }
  }
  apiRoute('/text-blocks', ['GET', 'HEAD'], wrap(async (req) => {
    const p = new URL(req.url).searchParams
    const items = listTextBlocks(db, { folder: p.get('folder') || undefined, query: p.get('q') || '' })
    return json({ ok: true, items, total: items.length })
  }))
  apiRoute('/text-blocks/tree', ['GET', 'HEAD'], wrap(async () => { const items = listTextBlocks(db); return json({ ok: true, tree: buildTextBlocksTree(items), total: items.length }) }))
  apiRoute('/text-blocks/get', ['GET', 'HEAD'], wrap(async (req) => json({ ok: true, block: getTextBlock(db, new URL(req.url).searchParams.get('id') || '') })))
  apiRoute('/text-blocks/create', ['POST'], wrap(async (req) => json({ ok: true, block: createTextBlock(db, (await req.json()) ?? {}) }, 201)))
  apiRoute('/text-blocks/update', ['POST'], wrap(async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, block: updateTextBlock(db, b.id, b) }) }))
  apiRoute('/text-blocks/delete', ['POST'], wrap(async (req) => json(deleteTextBlock(db, ((await req.json()) ?? {}).id))))
  apiRoute('/text-blocks/insert', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}, block = b.blockId ? getTextBlock(db, b.blockId) : b.block
    return json({ ok: true, ...insertTextBlock({ text: b.text, block, cursor: b.cursor, mode: b.mode || 'text' }) })
  }))
}
