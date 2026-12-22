/**
 * Juscite docs — 文书域统一标签面（P12-W10 / A0528）。
 *
 * 来源参照（只引用算法与约束，未逐字节复制 Java 原码）：
 *   court-directory-org (AGPL-3.0) openspec/specs/tagging/spec.md:7
 *   - domain 固定 'document'（与 cases/tagging.js 的 'case'/'contact' 隔离）
 *   - 多值选项一行一值存 tag_def_values（值含逗号/冒号/等号/emoji 原样保存）
 *   - 同域 name 不得同时 boolean/enum（409 tag_kind_conflict）
 *   - 结构化查询 {tagId, value[]}，多值 OR、多标签默认 OR 可显式 AND，绝不反解析显示名
 *   - 复用 docs/index.js 传入的同库句柄 options.db，不自开第二连接
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { randomUUID } from 'node:crypto'

const DOMAIN = 'document'

class TagApiError extends Error {
  constructor(code, message, status = 400, extra = undefined) {
    super(message)
    this.code = code
    this.status = status
    this.extra = extra
  }
}

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

function withTx(db, fn) {
  if (db.isTransaction) return fn()
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    try { if (db.isTransaction) db.exec('ROLLBACK') } catch {}
    throw error
  }
}

function ensureDocsTagSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_defs (
      id TEXT PRIMARY KEY,
      domain TEXT NOT NULL CHECK(domain IN ('document')),
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('boolean','enum')),
      values_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      UNIQUE(domain, name)
    );
    CREATE TABLE IF NOT EXISTS tag_def_values (
      id TEXT PRIMARY KEY,
      tag_id TEXT NOT NULL,
      domain TEXT NOT NULL CHECK(domain IN ('document')),
      value TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      UNIQUE(tag_id, value)
    );
    CREATE TABLE IF NOT EXISTS tag_assignments (
      id TEXT PRIMARY KEY,
      domain TEXT NOT NULL CHECK(domain IN ('document')),
      entity_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      value TEXT,
      source TEXT NOT NULL DEFAULT 'manual',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL DEFAULT 0,
      UNIQUE(domain, entity_id, tag_id)
    );
    CREATE INDEX IF NOT EXISTS idx_docs_tag_assignments_tag ON tag_assignments(domain, tag_id, value);
    CREATE INDEX IF NOT EXISTS idx_docs_tag_assignments_entity ON tag_assignments(domain, entity_id);
  `)
}

function rowToDef(db, row) {
  const valueRows = db.prepare(
    'SELECT id, value, status, created_at FROM tag_def_values WHERE tag_id = ? AND domain = ? ORDER BY created_at ASC, rowid ASC',
  ).all(row.id, DOMAIN)
  const activeValues = valueRows.filter((v) => v.status === 'active').map((v) => v.value)
  const retiredValues = valueRows.filter((v) => v.status !== 'active').map((v) => v.value)
  let fallbackValues = []
  try {
    const parsed = JSON.parse(row.values_json || '[]')
    if (Array.isArray(parsed)) fallbackValues = parsed.map(String)
  } catch {}
  return {
    domain: row.domain,
    id: row.id,
    name: row.name,
    kind: row.kind,
    values: valueRows.length ? activeValues : fallbackValues,
    retiredValues,
    options: valueRows.map((v) => ({ id: v.id, value: v.value, status: v.status })),
    status: row.status,
    createdAt: Number(row.created_at),
  }
}

export function createDocsTaggingService(db) {
  ensureDocsTagSchema(db)

  function syncValuesJson(tagId) {
    const active = db.prepare(
      "SELECT value FROM tag_def_values WHERE tag_id = ? AND domain = ? AND status = 'active' ORDER BY created_at ASC, rowid ASC",
    ).all(tagId, DOMAIN).map((r) => r.value)
    db.prepare('UPDATE tag_defs SET values_json = ? WHERE id = ? AND domain = ?')
      .run(JSON.stringify(active), tagId, DOMAIN)
    return active
  }

  function listDefs() {
    const rows = db.prepare(
      'SELECT * FROM tag_defs WHERE domain = ? ORDER BY name ASC, created_at ASC',
    ).all(DOMAIN)
    return { domain: DOMAIN, defs: rows.map((r) => rowToDef(db, r)) }
  }

  function createTagDef({ name, kind, values = [] } = {}) {
    const cleanName = typeof name === 'string' ? name.trim() : ''
    if (!cleanName) throw new TagApiError('validation_error', '标签名称不能为空', 400)
    if (kind !== 'boolean' && kind !== 'enum') {
      throw new TagApiError('validation_error', `不支持的标签类型: ${kind}`, 400)
    }
    const rawValues = kind === 'enum'
      ? (Array.isArray(values) ? values.map((v) => String(v)) : [])
      : []
    if (kind === 'enum' && rawValues.some((v) => v === '')) {
      throw new TagApiError('validation_error', '枚举标签值不能为空字符串', 400)
    }
    const uniqueValues = [...new Set(rawValues)]
    return withTx(db, () => {
      const existing = db.prepare('SELECT * FROM tag_defs WHERE domain = ? AND name = ?').get(DOMAIN, cleanName)
      if (existing) {
        if (existing.kind !== kind) {
          throw new TagApiError(
            'tag_kind_conflict',
            `同域标签「${cleanName}」已存在为 ${existing.kind}，不得同时定义为 ${kind}`,
            409,
            { domain: DOMAIN, name: cleanName, existingKind: existing.kind, requestedKind: kind },
          )
        }
        throw new TagApiError('tag_already_exists', `同域标签「${cleanName}」已存在`, 409, {
          domain: DOMAIN, id: existing.id, name: cleanName, kind: existing.kind,
        })
      }
      const id = `tag_${randomUUID()}`
      const now = Date.now()
      db.prepare(
        'INSERT INTO tag_defs (id, domain, name, kind, values_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(id, DOMAIN, cleanName, kind, JSON.stringify(uniqueValues), 'active', now)
      const insVal = db.prepare(
        'INSERT OR IGNORE INTO tag_def_values (id, tag_id, domain, value, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      for (const val of uniqueValues) {
        insVal.run(`tv_${randomUUID()}`, id, DOMAIN, val, 'active', now)
      }
      return rowToDef(db, db.prepare('SELECT * FROM tag_defs WHERE id = ?').get(id))
    })
  }

  function addTagValue({ tagId, value } = {}) {
    const val = value === undefined || value === null ? '' : String(value)
    if (!val) throw new TagApiError('validation_error', '枚举值不能为空', 400)
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
      if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      if (def.kind !== 'enum') throw new TagApiError('validation_error', '仅 enum 标签可添加选项值', 400)
      const existing = db.prepare('SELECT * FROM tag_def_values WHERE tag_id = ? AND value = ?').get(def.id, val)
      if (existing) {
        if (existing.status !== 'active') {
          db.prepare("UPDATE tag_def_values SET status = 'active' WHERE id = ?").run(existing.id)
        }
      } else {
        db.prepare(
          'INSERT INTO tag_def_values (id, tag_id, domain, value, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(`tv_${randomUUID()}`, def.id, DOMAIN, val, 'active', Date.now())
      }
      syncValuesJson(def.id)
      return rowToDef(db, db.prepare('SELECT * FROM tag_defs WHERE id = ?').get(def.id))
    })
  }

  function assertDocumentExists(entityId) {
    const id = typeof entityId === 'string' ? entityId.trim() : ''
    if (!id) throw new TagApiError('validation_error', 'entityId 不能为空', 400)
    const row = db.prepare("SELECT id FROM documents WHERE id = ? AND deleted_at = ''").get(id)
    if (!row) throw new TagApiError('not_found', `文书不存在: ${id}`, 404)
    return id
  }

  function setTag({ entityId, tagId, value, source = 'manual', actor = '' } = {}) {
    const docId = assertDocumentExists(entityId)
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
      if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      let storedValue = null
      if (def.kind === 'boolean') {
        storedValue = null
      } else {
        if (value === undefined || value === null || String(value) === '') {
          // 空值等同清除赋值（兼容 court-directory 语义）
          db.prepare('DELETE FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?')
            .run(DOMAIN, docId, def.id)
          return { domain: DOMAIN, entityId: docId, tagId: def.id, cleared: true }
        }
        storedValue = String(value)
        const opt = db.prepare(
          "SELECT 1 FROM tag_def_values WHERE tag_id = ? AND domain = ? AND value = ? AND status = 'active'",
        ).get(def.id, DOMAIN, storedValue)
        if (!opt) {
          throw new TagApiError('invalid_tag_value', `值「${storedValue}」不在标签「${def.name}」的允许值集合内`, 400, {
            tagId: def.id, value: storedValue,
          })
        }
      }
      const prev = db.prepare(
        'SELECT * FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?',
      ).get(DOMAIN, docId, def.id)
      const now = Date.now()
      const cleanSource = source === 'auto' ? 'auto' : 'manual'
      if (prev) {
        db.prepare(
          'UPDATE tag_assignments SET value = ?, source = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        ).run(storedValue, cleanSource, String(actor ?? ''), now, prev.id)
      } else {
        db.prepare(
          'INSERT INTO tag_assignments (id, domain, entity_id, tag_id, value, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(`ta_${randomUUID()}`, DOMAIN, docId, def.id, storedValue, cleanSource, String(actor ?? ''), now)
      }
      return {
        domain: DOMAIN,
        entityId: docId,
        tagId: def.id,
        tagName: def.name,
        kind: def.kind,
        value: storedValue,
        source: cleanSource,
        previousValue: prev ? prev.value : undefined,
        previousSource: prev ? prev.source : undefined,
        updatedAt: now,
      }
    })
  }

  function clearTag({ entityId, tagId } = {}) {
    const docId = typeof entityId === 'string' ? entityId.trim() : ''
    if (!docId) throw new TagApiError('validation_error', 'entityId 不能为空', 400)
    const info = db.prepare('DELETE FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?')
      .run(DOMAIN, docId, String(tagId ?? ''))
    return { domain: DOMAIN, entityId: docId, tagId: String(tagId ?? ''), cleared: info.changes > 0 }
  }

  function renameTagDef({ tagId, newName, mode } = {}) {
    const cleanName = typeof newName === 'string' ? newName.trim() : ''
    if (!cleanName) throw new TagApiError('validation_error', '新标签名称不能为空', 400)
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
      if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      const clash = db.prepare('SELECT id, kind FROM tag_defs WHERE domain = ? AND name = ? AND id <> ?')
        .get(DOMAIN, cleanName, def.id)
      if (clash) {
        throw new TagApiError('tag_name_conflict', `同域已存在标签「${cleanName}」`, 409, { existingId: clash.id })
      }
      const affectedCount = Number(
        db.prepare('SELECT COUNT(*) AS n FROM tag_assignments WHERE domain = ? AND tag_id = ?').get(DOMAIN, def.id).n,
      )
      if (!mode) {
        return { preview: true, domain: DOMAIN, tagId: def.id, oldName: def.name, newName: cleanName, affectedCount }
      }
      if (mode !== 'update' && mode !== 'retire') {
        throw new TagApiError('validation_error', `无效的 mode: ${mode}（须为 'update' 或 'retire'）`, 400)
      }
      db.prepare('UPDATE tag_defs SET name = ?, status = ? WHERE id = ? AND domain = ?')
        .run(cleanName, mode === 'retire' ? 'retired' : 'active', def.id, DOMAIN)
      return {
        updated: true,
        domain: DOMAIN,
        tagId: def.id,
        oldName: def.name,
        name: cleanName,
        mode,
        affectedCount,
        owners: [{ domain: DOMAIN, updated: mode === 'update' ? affectedCount : 0, retained: mode === 'retire' ? affectedCount : 0 }],
      }
    })
  }

  function retireTagValue({ tagId, value, mode, replacement } = {}) {
    const val = value === undefined || value === null ? '' : String(value)
    if (!val) throw new TagApiError('validation_error', 'value 不能为空', 400)
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), DOMAIN)
      if (!def) throw new TagApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      const affectedRows = db.prepare(
        'SELECT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ? AND value = ?',
      ).all(DOMAIN, def.id, val)
      const affectedCount = affectedRows.length
      if (!mode) {
        return { preview: true, domain: DOMAIN, tagId: def.id, value: val, affectedCount }
      }
      if (mode !== 'update' && mode !== 'retire') {
        throw new TagApiError('validation_error', `无效的 mode: ${mode}（须为 'update' 或 'retire'）`, 400)
      }
      db.prepare("UPDATE tag_def_values SET status = 'retired' WHERE tag_id = ? AND domain = ? AND value = ?")
        .run(def.id, DOMAIN, val)
      let updatedCount = 0
      let orphanCount = affectedCount
      if (mode === 'update' && replacement !== undefined && replacement !== null && String(replacement) !== '') {
        const rep = String(replacement)
        const opt = db.prepare(
          "SELECT 1 FROM tag_def_values WHERE tag_id = ? AND domain = ? AND value = ? AND status = 'active'",
        ).get(def.id, DOMAIN, rep)
        if (!opt) throw new TagApiError('invalid_tag_value', `替换值「${rep}」不在允许值集合内`, 400)
        const info = db.prepare(
          'UPDATE tag_assignments SET value = ?, updated_at = ? WHERE domain = ? AND tag_id = ? AND value = ?',
        ).run(rep, Date.now(), DOMAIN, def.id, val)
        updatedCount = info.changes
        orphanCount = 0
      }
      syncValuesJson(def.id)
      return {
        domain: DOMAIN,
        tagId: def.id,
        value: val,
        mode,
        retired: true,
        updatedCount,
        orphanCount,
        orphanEntityIds: orphanCount ? affectedRows.map((r) => r.entity_id) : [],
        owners: [{ domain: DOMAIN, updated: updatedCount, orphanCount }],
      }
    })
  }

  function listOrphans({ tagId } = {}) {
    const sql = tagId
      ? `SELECT a.entity_id, a.tag_id, d.name AS tag_name, a.value, a.source, a.updated_at
         FROM tag_assignments a
         JOIN tag_defs d ON d.id = a.tag_id
         LEFT JOIN tag_def_values v ON v.tag_id = a.tag_id AND v.value = a.value AND v.status = 'active'
         WHERE a.domain = ? AND d.kind = 'enum' AND a.tag_id = ? AND v.id IS NULL
         ORDER BY a.entity_id ASC`
      : `SELECT a.entity_id, a.tag_id, d.name AS tag_name, a.value, a.source, a.updated_at
         FROM tag_assignments a
         JOIN tag_defs d ON d.id = a.tag_id
         LEFT JOIN tag_def_values v ON v.tag_id = a.tag_id AND v.value = a.value AND v.status = 'active'
         WHERE a.domain = ? AND d.kind = 'enum' AND v.id IS NULL
         ORDER BY a.tag_id ASC, a.entity_id ASC`
    const rows = tagId ? db.prepare(sql).all(DOMAIN, String(tagId)) : db.prepare(sql).all(DOMAIN)
    return { domain: DOMAIN, orphans: rows, count: rows.length }
  }

  function queryByTags({ conds = [], mode = 'OR' } = {}) {
    const topMode = String(mode || 'OR').toUpperCase() === 'AND' ? 'AND' : 'OR'
    if (!Array.isArray(conds) || conds.length === 0) {
      return { domain: DOMAIN, mode: topMode, entityIds: [], count: 0, items: [] }
    }
    const sets = []
    for (const cond of conds) {
      if (!cond || typeof cond !== 'object' || !cond.tagId) continue
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(cond.tagId), DOMAIN)
      if (!def) {
        sets.push(new Set())
        continue
      }
      const rawVals = cond.values ?? cond.value
      if (def.kind === 'boolean' || rawVals === undefined || rawVals === null || (Array.isArray(rawVals) && rawVals.length === 0)) {
        const rows = db.prepare(
          'SELECT DISTINCT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ?',
        ).all(DOMAIN, def.id)
        sets.push(new Set(rows.map((r) => r.entity_id)))
      } else {
        const vals = Array.isArray(rawVals) ? rawVals.map(String) : [String(rawVals)]
        const placeholders = vals.map(() => '?').join(',')
        const rows = db.prepare(
          `SELECT DISTINCT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ? AND value IN (${placeholders})`,
        ).all(DOMAIN, def.id, ...vals)
        sets.push(new Set(rows.map((r) => r.entity_id)))
      }
    }
    let result = new Set()
    if (sets.length > 0) {
      if (topMode === 'AND') {
        result = new Set(sets[0])
        for (let i = 1; i < sets.length; i++) {
          for (const id of result) {
            if (!sets[i].has(id)) result.delete(id)
          }
        }
      } else {
        for (const s of sets) for (const id of s) result.add(id)
      }
    }
    const entityIds = [...result].sort()
    const items = entityIds.map((entityId) => {
      const tags = db.prepare(
        `SELECT a.tag_id AS tagId, d.name AS tagName, d.kind, a.value, a.source,
                CASE WHEN d.kind = 'enum' AND NOT EXISTS (
                  SELECT 1 FROM tag_def_values v WHERE v.tag_id = a.tag_id AND v.value = a.value AND v.status = 'active'
                ) THEN 1 ELSE 0 END AS orphan
         FROM tag_assignments a JOIN tag_defs d ON d.id = a.tag_id
         WHERE a.domain = ? AND a.entity_id = ? ORDER BY d.name ASC`,
      ).all(DOMAIN, entityId).map((r) => ({ ...r, orphan: Boolean(r.orphan) }))
      return { entityId, tags }
    })
    return { domain: DOMAIN, mode: topMode, entityIds, count: entityIds.length, items }
  }

  return {
    listDefs,
    createTagDef,
    addTagValue,
    setTag,
    clearTag,
    renameTagDef,
    retireTagValue,
    listOrphans,
    queryByTags,
  }
}

export function mountDocsTagging(ctx, options = {}) {
  const db = options.db
  if (!db) throw new Error('mountDocsTagging requires options.db')
  const svc = createDocsTaggingService(db)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-docs/tags${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return jsonResponse(await handler(request))
      } catch (error) {
        if (error instanceof TagApiError) {
          return jsonResponse({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status)
        }
        if (error instanceof SyntaxError) {
          return jsonResponse({ ok: false, code: 'invalid_json', error: error.message }, 400)
        }
        return jsonResponse({ ok: false, code: 'internal_error', error: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-docs: /api/juscite-docs/tags${path}`)

  const readJson = async (req) => {
    const raw = await req.text()
    return raw.trim() ? JSON.parse(raw) : {}
  }

  route('/defs', ['GET', 'HEAD'], async () => svc.listDefs())
  route('/defs/create', ['POST'], async (req) => svc.createTagDef(await readJson(req)))
  route('/defs/add-value', ['POST'], async (req) => svc.addTagValue(await readJson(req)))
  route('/defs/rename', ['POST'], async (req) => svc.renameTagDef(await readJson(req)))
  route('/defs/retire-value', ['POST'], async (req) => svc.retireTagValue(await readJson(req)))
  route('/set', ['POST'], async (req) => svc.setTag(await readJson(req)))
  route('/clear', ['POST'], async (req) => svc.clearTag(await readJson(req)))
  route('/query', ['POST'], async (req) => svc.queryByTags(await readJson(req)))
  route('/orphans', ['GET', 'HEAD'], async (req) => {
    const tagId = new URL(req.url).searchParams.get('tagId') || undefined
    return svc.listOrphans({ tagId })
  })

  return svc
}
