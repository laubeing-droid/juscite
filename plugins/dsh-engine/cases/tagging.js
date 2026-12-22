/**
 * Juscite cases — case/contact 两域统一标签面（P12-W10 / A0528）。
 *
 * 来源参照（只引用算法与约束，未逐字节复制 Java 原码）：
 *   court-directory-org (AGPL-3.0) openspec/specs/tagging/spec.md:7
 *   - domain CHECK IN ('case', 'contact')（与 docs/tagging.js 的 'document' 隔离）
 *   - 多值选项一行一值存 tag_def_values（值含逗号/冒号/等号/emoji 原样保存）
 *   - 同域 name 不得同时 boolean/enum（409 tag_kind_conflict）
 *   - 结构化查询 {tagId, value[]}，多值 OR、多标签默认 OR 可显式 AND，绝不反解析显示名
 *   - 改名/删值先返回影响数量，mode='update'|'retire' 显式执行并保留孤值可见
 *   - 人工覆盖自动标签留痕至 registry.cases.appendAudit
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'

const VALID_DOMAINS = new Set(['case', 'contact'])

function normalizeDomain(raw) {
  const d = typeof raw === 'string' ? raw.trim() : ''
  if (!VALID_DOMAINS.has(d)) {
    throw new NamedApiError('validation_error', `不支持的标签域: ${raw}（本服务仅支持 'case' 或 'contact'）`, 400)
  }
  return d
}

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

function ensureTagSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_defs (
      id TEXT PRIMARY KEY,
      domain TEXT NOT NULL CHECK(domain IN ('case','contact')),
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
      domain TEXT NOT NULL CHECK(domain IN ('case','contact')),
      value TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      UNIQUE(tag_id, value)
    );
    CREATE TABLE IF NOT EXISTS tag_assignments (
      id TEXT PRIMARY KEY,
      domain TEXT NOT NULL CHECK(domain IN ('case','contact')),
      entity_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      value TEXT,
      source TEXT NOT NULL DEFAULT 'manual',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL DEFAULT 0,
      UNIQUE(domain, entity_id, tag_id)
    );
    CREATE INDEX IF NOT EXISTS idx_tag_assignments_tag ON tag_assignments(domain, tag_id, value);
    CREATE INDEX IF NOT EXISTS idx_tag_assignments_entity ON tag_assignments(domain, entity_id);
  `)
}

function rowToDef(db, row) {
  const valueRows = db.prepare(
    'SELECT id, value, status, created_at FROM tag_def_values WHERE tag_id = ? AND domain = ? ORDER BY created_at ASC, rowid ASC',
  ).all(row.id, row.domain)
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

export function createTaggingService(registry) {
  const db = registry.cases.db
  ensureTagSchema(db)

  function syncValuesJson(domain, tagId) {
    const active = db.prepare(
      "SELECT value FROM tag_def_values WHERE tag_id = ? AND domain = ? AND status = 'active' ORDER BY created_at ASC, rowid ASC",
    ).all(tagId, domain).map((r) => r.value)
    db.prepare('UPDATE tag_defs SET values_json = ? WHERE id = ? AND domain = ?')
      .run(JSON.stringify(active), tagId, domain)
    return active
  }

  function assertEntityExists(domain, entityId) {
    const id = typeof entityId === 'string' ? entityId.trim() : ''
    if (!id) throw new NamedApiError('validation_error', 'entityId 不能为空', 400)
    if (domain === 'case') {
      const c = registry.cases.get(id)
      if (!c) throw new NamedApiError('not_found', `案件不存在: ${id}`, 404)
    } else {
      const client = registry.clients.get(id)
      if (!client) throw new NamedApiError('not_found', `联系人/客户不存在: ${id}`, 404)
    }
    return id
  }

  function listDefs(domainRaw) {
    if (domainRaw !== undefined && domainRaw !== null && String(domainRaw).trim() !== '') {
      const domain = normalizeDomain(domainRaw)
      const rows = db.prepare('SELECT * FROM tag_defs WHERE domain = ? ORDER BY name ASC, created_at ASC').all(domain)
      return { domain, defs: rows.map((r) => rowToDef(db, r)) }
    }
    const rows = db.prepare('SELECT * FROM tag_defs ORDER BY domain ASC, name ASC, created_at ASC').all()
    return { defs: rows.map((r) => rowToDef(db, r)) }
  }

  function createTagDef({ domain: domainRaw, name, kind, values = [] } = {}) {
    const domain = normalizeDomain(domainRaw)
    const cleanName = typeof name === 'string' ? name.trim() : ''
    if (!cleanName) throw new NamedApiError('validation_error', '标签名称不能为空', 400)
    if (kind !== 'boolean' && kind !== 'enum') {
      throw new NamedApiError('validation_error', `不支持的标签类型: ${kind}`, 400)
    }
    const rawValues = kind === 'enum'
      ? (Array.isArray(values) ? values.map((v) => String(v)) : [])
      : []
    if (kind === 'enum' && rawValues.some((v) => v === '')) {
      throw new NamedApiError('validation_error', '枚举标签值不能为空字符串', 400)
    }
    const uniqueValues = [...new Set(rawValues)]
    return withTx(db, () => {
      const existing = db.prepare('SELECT * FROM tag_defs WHERE domain = ? AND name = ?').get(domain, cleanName)
      if (existing) {
        if (existing.kind !== kind) {
          throw new NamedApiError(
            'tag_kind_conflict',
            `同域标签「${cleanName}」已存在为 ${existing.kind}，不得同时定义为 ${kind}`,
            409,
            { domain, name: cleanName, existingKind: existing.kind, requestedKind: kind },
          )
        }
        throw new NamedApiError('tag_already_exists', `同域标签「${cleanName}」已存在`, 409, {
          domain, id: existing.id, name: cleanName, kind: existing.kind,
        })
      }
      const id = `tag_${randomUUID()}`
      const now = Date.now()
      db.prepare(
        'INSERT INTO tag_defs (id, domain, name, kind, values_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(id, domain, cleanName, kind, JSON.stringify(uniqueValues), 'active', now)
      const insVal = db.prepare(
        'INSERT OR IGNORE INTO tag_def_values (id, tag_id, domain, value, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      for (const val of uniqueValues) {
        insVal.run(`tv_${randomUUID()}`, id, domain, val, 'active', now)
      }
      return rowToDef(db, db.prepare('SELECT * FROM tag_defs WHERE id = ?').get(id))
    })
  }

  function addTagValue({ domain: domainRaw, tagId, value } = {}) {
    const domain = normalizeDomain(domainRaw)
    const val = value === undefined || value === null ? '' : String(value)
    if (!val) throw new NamedApiError('validation_error', '枚举值不能为空', 400)
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), domain)
      if (!def) throw new NamedApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      if (def.kind !== 'enum') throw new NamedApiError('validation_error', '仅 enum 标签可添加选项值', 400)
      const existing = db.prepare('SELECT * FROM tag_def_values WHERE tag_id = ? AND value = ?').get(def.id, val)
      if (existing) {
        if (existing.status !== 'active') {
          db.prepare("UPDATE tag_def_values SET status = 'active' WHERE id = ?").run(existing.id)
        }
      } else {
        db.prepare(
          'INSERT INTO tag_def_values (id, tag_id, domain, value, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(`tv_${randomUUID()}`, def.id, domain, val, 'active', Date.now())
      }
      syncValuesJson(domain, def.id)
      return rowToDef(db, db.prepare('SELECT * FROM tag_defs WHERE id = ?').get(def.id))
    })
  }

  function renameTagDef({ domain: domainRaw, tagId, newName, mode } = {}) {
    const domain = normalizeDomain(domainRaw)
    const cleanName = typeof newName === 'string' ? newName.trim() : ''
    if (!cleanName) throw new NamedApiError('validation_error', '新标签名称不能为空', 400)
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), domain)
      if (!def) throw new NamedApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      const clash = db.prepare('SELECT id, kind FROM tag_defs WHERE domain = ? AND name = ? AND id <> ?')
        .get(domain, cleanName, def.id)
      if (clash) {
        throw new NamedApiError('tag_name_conflict', `同域已存在标签「${cleanName}」`, 409, { existingId: clash.id })
      }
      const affectedCount = Number(
        db.prepare('SELECT COUNT(*) AS n FROM tag_assignments WHERE domain = ? AND tag_id = ?').get(domain, def.id).n,
      )
      if (!mode) {
        return { preview: true, domain, tagId: def.id, oldName: def.name, newName: cleanName, affectedCount }
      }
      if (mode !== 'update' && mode !== 'retire') {
        throw new NamedApiError('validation_error', `无效的 mode: ${mode}（须为 'update' 或 'retire'）`, 400)
      }
      db.prepare('UPDATE tag_defs SET name = ?, status = ? WHERE id = ? AND domain = ?')
        .run(cleanName, mode === 'retire' ? 'retired' : 'active', def.id, domain)
      registry.cases.appendAudit?.('tag.def.rename', def.id, {
        domain, oldName: def.name, newName: cleanName, mode, affectedCount,
      })
      return {
        updated: true,
        domain,
        tagId: def.id,
        oldName: def.name,
        name: cleanName,
        mode,
        affectedCount,
        owners: [{ domain, updated: mode === 'update' ? affectedCount : 0, retained: mode === 'retire' ? affectedCount : 0 }],
      }
    })
  }

  function retireTagValue({ domain: domainRaw, tagId, value, mode, replacement } = {}) {
    const domain = normalizeDomain(domainRaw)
    const val = value === undefined || value === null ? '' : String(value)
    if (!val) throw new NamedApiError('validation_error', 'value 不能为空', 400)
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), domain)
      if (!def) throw new NamedApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      const affectedRows = db.prepare(
        'SELECT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ? AND value = ?',
      ).all(domain, def.id, val)
      const affectedCount = affectedRows.length
      if (!mode) {
        return { preview: true, domain, tagId: def.id, value: val, affectedCount }
      }
      if (mode !== 'update' && mode !== 'retire') {
        throw new NamedApiError('validation_error', `无效的 mode: ${mode}（须为 'update' 或 'retire'）`, 400)
      }
      db.prepare("UPDATE tag_def_values SET status = 'retired' WHERE tag_id = ? AND domain = ? AND value = ?")
        .run(def.id, domain, val)
      let updatedCount = 0
      let orphanCount = affectedCount
      if (mode === 'update' && replacement !== undefined && replacement !== null && String(replacement) !== '') {
        const rep = String(replacement)
        const opt = db.prepare(
          "SELECT 1 FROM tag_def_values WHERE tag_id = ? AND domain = ? AND value = ? AND status = 'active'",
        ).get(def.id, domain, rep)
        if (!opt) throw new NamedApiError('invalid_tag_value', `替换值「${rep}」不在允许值集合内`, 400)
        const info = db.prepare(
          'UPDATE tag_assignments SET value = ?, updated_at = ? WHERE domain = ? AND tag_id = ? AND value = ?',
        ).run(rep, Date.now(), domain, def.id, val)
        updatedCount = info.changes
        orphanCount = 0
      }
      syncValuesJson(domain, def.id)
      registry.cases.appendAudit?.('tag.value.retire', def.id, {
        domain, value: val, mode, updatedCount, orphanCount,
      })
      return {
        domain,
        tagId: def.id,
        value: val,
        mode,
        retired: true,
        updatedCount,
        orphanCount,
        orphanEntityIds: orphanCount ? affectedRows.map((r) => r.entity_id) : [],
        owners: [{ domain, updated: updatedCount, orphanCount }],
      }
    })
  }

  function setTag(domainRaw, entityId, tagId, value, options = {}) {
    const domain = normalizeDomain(domainRaw)
    const cleanEntityId = assertEntityExists(domain, entityId)
    const source = options.source === 'auto' ? 'auto' : 'manual'
    const actor = String(options.actor ?? '')
    return withTx(db, () => {
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(tagId ?? ''), domain)
      if (!def) throw new NamedApiError('not_found', `标签定义不存在: ${tagId}`, 404)
      let storedValue = null
      if (def.kind === 'boolean') {
        storedValue = null
      } else {
        if (value === undefined || value === null || String(value) === '') {
          db.prepare('DELETE FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?')
            .run(domain, cleanEntityId, def.id)
          return { domain, entityId: cleanEntityId, tagId: def.id, cleared: true }
        }
        storedValue = String(value)
        const opt = db.prepare(
          "SELECT 1 FROM tag_def_values WHERE tag_id = ? AND domain = ? AND value = ? AND status = 'active'",
        ).get(def.id, domain, storedValue)
        if (!opt) {
          throw new NamedApiError('invalid_tag_value', `值「${storedValue}」不在标签「${def.name}」的允许值集合内`, 400, {
            domain, tagId: def.id, value: storedValue,
          })
        }
      }
      const prev = db.prepare(
        'SELECT * FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?',
      ).get(domain, cleanEntityId, def.id)
      const now = Date.now()
      if (prev) {
        db.prepare(
          'UPDATE tag_assignments SET value = ?, source = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        ).run(storedValue, source, actor, now, prev.id)
      } else {
        db.prepare(
          'INSERT INTO tag_assignments (id, domain, entity_id, tag_id, value, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(`ta_${randomUUID()}`, domain, cleanEntityId, def.id, storedValue, source, actor, now)
      }
      if (!prev || prev.value !== storedValue || prev.source !== source) {
        registry.cases.appendAudit?.('tag.assignment.set', `${domain}:${cleanEntityId}:${def.id}`, {
          domain,
          entityId: cleanEntityId,
          tagId: def.id,
          tagName: def.name,
          before: prev ? { value: prev.value, source: prev.source } : null,
          after: { value: storedValue, source },
        })
      }
      return {
        domain,
        entityId: cleanEntityId,
        tagId: def.id,
        tagName: def.name,
        kind: def.kind,
        value: storedValue,
        source,
        previousValue: prev ? prev.value : undefined,
        previousSource: prev ? prev.source : undefined,
        updatedAt: now,
      }
    })
  }

  function clearTag(domainRaw, entityId, tagId) {
    const domain = normalizeDomain(domainRaw)
    const cleanEntityId = typeof entityId === 'string' ? entityId.trim() : ''
    if (!cleanEntityId) throw new NamedApiError('validation_error', 'entityId 不能为空', 400)
    const info = db.prepare('DELETE FROM tag_assignments WHERE domain = ? AND entity_id = ? AND tag_id = ?')
      .run(domain, cleanEntityId, String(tagId ?? ''))
    return { domain, entityId: cleanEntityId, tagId: String(tagId ?? ''), cleared: info.changes > 0 }
  }

  function listOrphans(domainRaw, tagId) {
    const domain = normalizeDomain(domainRaw)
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
    const rows = tagId ? db.prepare(sql).all(domain, String(tagId)) : db.prepare(sql).all(domain)
    return { domain, orphans: rows, count: rows.length }
  }

  function queryByTags(domainRaw, conds = [], mode = 'OR') {
    const domain = normalizeDomain(domainRaw)
    const topMode = String(mode || 'OR').toUpperCase() === 'AND' ? 'AND' : 'OR'
    if (!Array.isArray(conds) || conds.length === 0) {
      return { domain, mode: topMode, entityIds: [], count: 0, items: [] }
    }
    const sets = []
    for (const cond of conds) {
      if (!cond || typeof cond !== 'object' || !cond.tagId) continue
      const def = db.prepare('SELECT * FROM tag_defs WHERE id = ? AND domain = ?').get(String(cond.tagId), domain)
      if (!def) {
        sets.push(new Set())
        continue
      }
      const rawVals = cond.values ?? cond.value
      if (def.kind === 'boolean' || rawVals === undefined || rawVals === null || (Array.isArray(rawVals) && rawVals.length === 0)) {
        const rows = db.prepare(
          'SELECT DISTINCT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ?',
        ).all(domain, def.id)
        sets.push(new Set(rows.map((r) => r.entity_id)))
      } else {
        const vals = Array.isArray(rawVals) ? rawVals.map(String) : [String(rawVals)]
        const placeholders = vals.map(() => '?').join(',')
        const rows = db.prepare(
          `SELECT DISTINCT entity_id FROM tag_assignments WHERE domain = ? AND tag_id = ? AND value IN (${placeholders})`,
        ).all(domain, def.id, ...vals)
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
      ).all(domain, entityId).map((r) => ({ ...r, orphan: Boolean(r.orphan) }))
      return { entityId, tags }
    })
    return { domain, mode: topMode, entityIds, count: entityIds.length, items }
  }

  return {
    listDefs,
    createTagDef,
    addTagValue,
    renameTagDef,
    retireTagValue,
    setTag,
    clearTag,
    listOrphans,
    queryByTags,
  }
}

export function createTagDef(registry, payload) { return createTaggingService(registry).createTagDef(payload) }
export function renameTagDef(registry, payload) { return createTaggingService(registry).renameTagDef(payload) }
export function retireTagValue(registry, payload) { return createTaggingService(registry).retireTagValue(payload) }
export function setTag(registry, domain, entityId, tagId, value, options) {
  return createTaggingService(registry).setTag(domain, entityId, tagId, value, options)
}
export function clearTag(registry, domain, entityId, tagId) {
  return createTaggingService(registry).clearTag(domain, entityId, tagId)
}
export function queryByTags(registry, domain, conds, mode) {
  return createTaggingService(registry).queryByTags(domain, conds, mode)
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export function mountTagging(ctx, registry) {
  const svc = createTaggingService(registry)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/tags${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        }
        if (error instanceof SyntaxError) {
          return json({ code: 'invalid_json', message: error.message }, 400)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases/tags${path}`)

  const readJson = async (req) => {
    const raw = await req.text()
    return raw.trim() ? JSON.parse(raw) : {}
  }

  route('/defs', ['GET', 'HEAD'], async (req) => {
    const domain = new URL(req.url).searchParams.get('domain') || undefined
    return svc.listDefs(domain)
  })
  route('/defs/create', ['POST'], async (req) => svc.createTagDef(await readJson(req)))
  route('/defs/add-value', ['POST'], async (req) => svc.addTagValue(await readJson(req)))
  route('/defs/rename', ['POST'], async (req) => svc.renameTagDef(await readJson(req)))
  route('/defs/retire-value', ['POST'], async (req) => svc.retireTagValue(await readJson(req)))
  route('/set', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.setTag(b.domain, b.entityId, b.tagId, b.value, { source: b.source, actor: b.actor })
  })
  route('/clear', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.clearTag(b.domain, b.entityId, b.tagId)
  })
  route('/query', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.queryByTags(b.domain, b.conds, b.mode)
  })
  route('/orphans', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams
    return svc.listOrphans(sp.get('domain'), sp.get('tagId') || undefined)
  })

  return svc
}
