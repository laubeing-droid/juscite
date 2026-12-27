/**
 * Juscite docs — 文书域统一标签面（P12-W10 / A0528）。
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { randomUUID } from 'node:crypto'
import { DOCS_API_PREFIX } from './shared/constants.js'
import { jsonResp } from './shared/utils.js'
import {
  DOMAIN, TagApiError, withTx, rowToDef, syncValuesJson,
  createTagDefOp, setTagOp, renameTagDefOp, retireTagValueOp, queryByTagsOp,
} from './tagging/docs-tagging-ops.js'

function ensureDocsTagSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_defs (
      id TEXT PRIMARY KEY, domain TEXT NOT NULL CHECK(domain IN ('document')),
      name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('boolean','enum')),
      values_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL, UNIQUE(domain, name)
    );
    CREATE TABLE IF NOT EXISTS tag_def_values (
      id TEXT PRIMARY KEY, tag_id TEXT NOT NULL, domain TEXT NOT NULL CHECK(domain IN ('document')),
      value TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, UNIQUE(tag_id, value)
    );
    CREATE TABLE IF NOT EXISTS tag_assignments (
      id TEXT PRIMARY KEY, domain TEXT NOT NULL CHECK(domain IN ('document')),
      entity_id TEXT NOT NULL, tag_id TEXT NOT NULL, value TEXT,
      source TEXT NOT NULL DEFAULT 'manual', updated_by TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL DEFAULT 0, UNIQUE(domain, entity_id, tag_id)
    );
    CREATE INDEX IF NOT EXISTS idx_docs_tag_assignments_tag ON tag_assignments(domain, tag_id, value);
    CREATE INDEX IF NOT EXISTS idx_docs_tag_assignments_entity ON tag_assignments(domain, entity_id);`)
}

function addTagValueOp(db, { tagId, value } = {}) {
  const val = value === undefined || value === null ? '' : String(value)
  if (!val) throw new TagApiError('validation_error', '枚举值不能为空', 400)
  return withTx(db, () => {
    const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
    if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
    if (def.kind !== 'enum') throw new TagApiError('validation_error', '仅 enum 标签可添加选项值', 400)
    const existing = db.prepare('SELECT * FROM tag_def_values WHERE tag_id = ? AND value = ?').get(def.id, val)
    if (existing) {
      if (existing.status !== 'active') db.prepare("UPDATE tag_def_values SET status = 'active' WHERE id = ?").run(existing.id)
    } else {
      db.prepare('INSERT INTO tag_def_values (id, tag_id, domain, value, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(`tv_${randomUUID()}`, def.id, DOMAIN, val, 'active', Date.now())
    }
    syncValuesJson(db, def.id)
    return rowToDef(db, db.prepare('SELECT * FROM tag_defs WHERE id = ?').get(def.id))
  })
}

function listOrphansOp(db, { tagId } = {}) {
  const base = `SELECT a.entity_id, a.tag_id, d.name AS tag_name, a.value, a.source, a.updated_at
    FROM tag_assignments a JOIN tag_defs d ON d.id = a.tag_id
    LEFT JOIN tag_def_values v ON v.tag_id = a.tag_id AND v.value = a.value AND v.status = 'active'
    WHERE a.domain = ? AND d.kind = 'enum'`
  const rows = tagId
    ? db.prepare(`${base} AND a.tag_id = ? AND v.id IS NULL ORDER BY a.entity_id ASC`).all(DOMAIN, String(tagId))
    : db.prepare(`${base} AND v.id IS NULL ORDER BY a.tag_id ASC, a.entity_id ASC`).all(DOMAIN)
  return { domain: DOMAIN, orphans: rows, count: rows.length }
}

export function createDocsTaggingService(db) {
  ensureDocsTagSchema(db)
  return {
    listDefs: () => ({ domain: DOMAIN, defs: db.prepare('SELECT * FROM tag_defs WHERE domain = ? ORDER BY name ASC, created_at ASC').all(DOMAIN).map((r) => rowToDef(db, r)) }),
    createTagDef: (opts) => createTagDefOp(db, opts),
    addTagValue: (opts) => addTagValueOp(db, opts),
    setTag: (opts) => setTagOp(db, opts),
    clearTag: ({ entityId, tagId } = {}) => {
      const docId = typeof entityId === 'string' ? entityId.trim() : ''
      if (!docId) throw new TagApiError('validation_error', 'entityId 不能为空', 400)
      const info = db.prepare('DELETE FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?').run(DOMAIN, docId, String(tagId ?? ''))
      return { domain: DOMAIN, entityId: docId, tagId: String(tagId ?? ''), cleared: info.changes > 0 }
    },
    renameTagDef: (opts) => renameTagDefOp(db, opts),
    retireTagValue: (opts) => retireTagValueOp(db, opts),
    listOrphans: (opts) => listOrphansOp(db, opts),
    queryByTags: (opts) => queryByTagsOp(db, opts),
  }
}

export function mountDocsTagging(ctx, options = {}) {
  const db = options.db
  if (!db) throw new Error('mountDocsTagging requires options.db')
  const svc = createDocsTaggingService(db)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${DOCS_API_PREFIX}/tags${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return jsonResp(await handler(request)) }
      catch (error) {
        if (error instanceof TagApiError) return jsonResp({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status)
        if (error instanceof SyntaxError) return jsonResp({ ok: false, code: 'invalid_json', error: error.message }, 400)
        return jsonResp({ ok: false, code: 'internal_error', error: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-docs: ${DOCS_API_PREFIX}/tags${path}`)
  const readBody = async (req) => { const raw = await req.text(); return raw.trim() ? JSON.parse(raw) : {} }
  route('/defs', ['GET', 'HEAD'], async () => svc.listDefs())
  route('/defs/create', ['POST'], async (req) => svc.createTagDef(await readBody(req)))
  route('/defs/add-value', ['POST'], async (req) => svc.addTagValue(await readBody(req)))
  route('/defs/rename', ['POST'], async (req) => svc.renameTagDef(await readBody(req)))
  route('/defs/retire-value', ['POST'], async (req) => svc.retireTagValue(await readBody(req)))
  route('/set', ['POST'], async (req) => svc.setTag(await readBody(req)))
  route('/clear', ['POST'], async (req) => svc.clearTag(await readBody(req)))
  route('/query', ['POST'], async (req) => svc.queryByTags(await readBody(req)))
  route('/orphans', ['GET', 'HEAD'], async (req) => svc.listOrphans({ tagId: new URL(req.url).searchParams.get('tagId') || undefined }))
  return svc
}
