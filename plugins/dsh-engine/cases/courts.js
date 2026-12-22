/**
 * Juscite cases — 全所法院主数据（名录/管辖域/类型/有效期/CSV 导入/案件快照）（P12-W11 / A0401）。
 *
 * 来源：court-directory-org（AGPL-3.0 — 原文见 upstream/court-directory-courts/LICENSE.txt，**不得重新标注为 MIT**）
 *   原文件：CourtService.java:713 getCourtsByScope / :799 deactivateCourt（逐字节副本见 upstream/court-directory-courts/CourtService.java）
 *   改了什么：
 *     - 转写为 Node.js ESM 并落 registry.cases.db 两表 courts / court_scopes。
 *     - 职能域(function)与地域域(territory)分字段存储，管辖说明/来源单列 source_note（缺省标 UNKNOWN）。
 *     - 中国法院层级/专门法院类型自由人工配置，不搬 byClaimValue 金额自动分界逻辑。
 *     - 停用仅置 deactivated=1 与 valid_to，不删行；案件绑定保存 court_id 与 court_name_snapshot，
 *       改名录名不重写历史案件名称快照，原自由文本保留为 court_legacy_text。
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W11。
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'

const VALID_SCOPE_KINDS = new Set(['function', 'territory'])

export function ensureCourtsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS courts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      level TEXT NOT NULL DEFAULT '',
      court_kind TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      external_code TEXT NOT NULL DEFAULT '',
      external_provider TEXT NOT NULL DEFAULT '',
      valid_from TEXT NOT NULL DEFAULT '',
      valid_to TEXT,
      source_updated_at TEXT NOT NULL DEFAULT '',
      deactivated INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS court_scopes (
      id TEXT PRIMARY KEY,
      court_id TEXT NOT NULL,
      scope_kind TEXT NOT NULL CHECK(scope_kind IN ('function','territory')),
      scope_value TEXT NOT NULL,
      source_note TEXT NOT NULL DEFAULT '',
      UNIQUE(court_id, scope_kind, scope_value)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_courts_external
      ON courts(external_provider, external_code)
      WHERE external_code <> '' AND deactivated = 0;
  `)
  const cols = new Set(db.prepare('PRAGMA table_info(cases)').all().map((c) => c.name))
  for (const [col, def] of [
    ['court_id', "TEXT NOT NULL DEFAULT ''"],
    ['court_name_snapshot', "TEXT NOT NULL DEFAULT ''"],
    ['court_legacy_text', "TEXT NOT NULL DEFAULT ''"],
  ]) {
    if (!cols.has(col)) db.exec(`ALTER TABLE cases ADD COLUMN ${col} ${def}`)
  }
}

function parseJson(raw, fallback) {
  try { return JSON.parse(raw) ?? fallback } catch { return fallback }
}

function formatCourt(db, row) {
  if (!row) return null
  const scopeRows = db.prepare(
    'SELECT id, scope_kind, scope_value, source_note FROM court_scopes WHERE court_id = ? ORDER BY scope_kind ASC, scope_value ASC',
  ).all(row.id)
  const functions = scopeRows.filter((s) => s.scope_kind === 'function')
    .map((s) => ({ id: s.id, value: s.scope_value, sourceNote: s.source_note || 'UNKNOWN' }))
  const territories = scopeRows.filter((s) => s.scope_kind === 'territory')
    .map((s) => ({ id: s.id, value: s.scope_value, sourceNote: s.source_note || 'UNKNOWN' }))
  return {
    id: row.id,
    name: row.name,
    aliases: parseJson(row.aliases_json, []),
    level: row.level,
    courtKind: row.court_kind,
    address: row.address,
    contact: row.contact,
    externalCode: row.external_code,
    externalProvider: row.external_provider,
    validFrom: row.valid_from,
    validTo: row.valid_to ?? null,
    sourceUpdatedAt: row.source_updated_at,
    deactivated: Boolean(row.deactivated),
    scopes: scopeRows.map((s) => ({
      id: s.id,
      kind: s.scope_kind,
      value: s.scope_value,
      sourceNote: s.source_note || 'UNKNOWN',
    })),
    functions,
    territories,
    jurisdictionSource: scopeRows.length && scopeRows.every((s) => String(s.source_note || '').trim())
      ? 'verified'
      : 'UNKNOWN',
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

function writeScopes(db, courtId, scopes) {
  if (!Array.isArray(scopes)) return
  db.prepare('DELETE FROM court_scopes WHERE court_id = ?').run(courtId)
  const ins = db.prepare(
    'INSERT OR REPLACE INTO court_scopes (id, court_id, scope_kind, scope_value, source_note) VALUES (?, ?, ?, ?, ?)',
  )
  for (const s of scopes) {
    if (!s || typeof s !== 'object') continue
    const kind = String(s.kind ?? s.scopeKind ?? '').trim()
    const value = String(s.value ?? s.scopeValue ?? '').trim()
    if (!VALID_SCOPE_KINDS.has(kind) || !value) {
      throw new NamedApiError('validation_error', `非法管辖域: kind=${kind}, value=${value}`, 400)
    }
    const sourceNote = typeof (s.sourceNote ?? s.source_note) === 'string'
      ? String(s.sourceNote ?? s.source_note).trim()
      : ''
    ins.run(`cs_${randomUUID()}`, courtId, kind, value, sourceNote)
  }
}

function assertUniqueExternal(db, provider, code, excludeId = null) {
  if (!code) return
  const existing = excludeId
    ? db.prepare('SELECT id, name FROM courts WHERE external_provider = ? AND external_code = ? AND deactivated = 0 AND id <> ?')
      .get(provider, code, excludeId)
    : db.prepare('SELECT id, name FROM courts WHERE external_provider = ? AND external_code = ? AND deactivated = 0')
      .get(provider, code)
  if (existing) {
    throw new NamedApiError(
      'external_code_conflict',
      `外部编码 (${provider || 'default'}:${code}) 已被有效法院「${existing.name}」占用`,
      409,
      { existingId: existing.id, externalProvider: provider, externalCode: code },
    )
  }
}

export function createCourtsService(registry) {
  const db = registry.cases.db
  ensureCourtsSchema(db)

  function getCourt(id) {
    const row = db.prepare('SELECT * FROM courts WHERE id = ?').get(String(id ?? ''))
    return formatCourt(db, row)
  }

  function listCourts({ q = '', includeDeactivated = false, scopeKind = '', scopeValue = '' } = {}) {
    const where = []
    const params = []
    if (!includeDeactivated) where.push('deactivated = 0')
    if (String(q || '').trim()) {
      const like = `%${String(q).trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      where.push("(name LIKE ? ESCAPE '\\' OR aliases_json LIKE ? ESCAPE '\\' OR external_code LIKE ? ESCAPE '\\')")
      params.push(like, like, like)
    }
    if (scopeKind && VALID_SCOPE_KINDS.has(scopeKind) && scopeValue) {
      where.push('id IN (SELECT court_id FROM court_scopes WHERE scope_kind = ? AND scope_value = ?)')
      params.push(scopeKind, String(scopeValue).trim())
    }
    const sql = `SELECT * FROM courts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY deactivated ASC, name ASC, id ASC`
    const rows = db.prepare(sql).all(...params)
    return { courts: rows.map((r) => formatCourt(db, r)), count: rows.length }
  }

  function createCourt(payload = {}) {
    const name = typeof payload.name === 'string' ? payload.name.trim() : ''
    if (!name) throw new NamedApiError('validation_error', '法院名称 name 必填', 400)
    const externalCode = typeof (payload.externalCode ?? payload.external_code ?? payload.code) === 'string'
      ? String(payload.externalCode ?? payload.external_code ?? payload.code).trim()
      : ''
    const externalProvider = typeof (payload.externalProvider ?? payload.external_provider ?? payload.provider) === 'string'
      ? String(payload.externalProvider ?? payload.external_provider ?? payload.provider).trim()
      : ''
    assertUniqueExternal(db, externalProvider, externalCode)

    const id = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `court_${randomUUID()}`
    const aliases = Array.isArray(payload.aliases) ? payload.aliases.map(String).filter(Boolean) : []
    const now = Date.now()
    const tx = !db.isTransaction
    if (tx) db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare(
        `INSERT INTO courts
         (id, name, aliases_json, level, court_kind, address, contact, external_code, external_provider,
          valid_from, valid_to, source_updated_at, deactivated, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        id,
        name,
        JSON.stringify(aliases),
        String(payload.level ?? '').trim(),
        String(payload.courtKind ?? payload.court_kind ?? payload.kind ?? '').trim(),
        String(payload.address ?? '').trim(),
        String(payload.contact ?? '').trim(),
        externalCode,
        externalProvider,
        String(payload.validFrom ?? payload.valid_from ?? '').trim(),
        payload.validTo ?? payload.valid_to ?? null,
        String(payload.sourceUpdatedAt ?? payload.source_updated_at ?? '').trim(),
        now,
        now,
      )
      if (Array.isArray(payload.scopes)) writeScopes(db, id, payload.scopes)
      if (tx) db.exec('COMMIT')
    } catch (error) {
      if (tx && db.isTransaction) { try { db.exec('ROLLBACK') } catch {} }
      throw error
    }
    return getCourt(id)
  }

  function updateCourt(id, payload = {}) {
    const cur = db.prepare('SELECT * FROM courts WHERE id = ?').get(String(id ?? ''))
    if (!cur) throw new NamedApiError('not_found', `法院不存在: ${id}`, 404)
    const name = payload.name !== undefined ? String(payload.name).trim() : cur.name
    if (!name) throw new NamedApiError('validation_error', '法院名称不能为空', 400)
    const externalCode = payload.externalCode !== undefined || payload.external_code !== undefined
      ? String(payload.externalCode ?? payload.external_code ?? '').trim()
      : cur.external_code
    const externalProvider = payload.externalProvider !== undefined || payload.external_provider !== undefined
      ? String(payload.externalProvider ?? payload.external_provider ?? '').trim()
      : cur.external_provider
    if (!cur.deactivated && externalCode) {
      assertUniqueExternal(db, externalProvider, externalCode, cur.id)
    }
    const aliases = Array.isArray(payload.aliases) ? payload.aliases.map(String).filter(Boolean) : parseJson(cur.aliases_json, [])
    const now = Date.now()
    const tx = !db.isTransaction
    if (tx) db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare(
        `UPDATE courts
         SET name = ?, aliases_json = ?, level = ?, court_kind = ?, address = ?, contact = ?,
             external_code = ?, external_provider = ?, valid_from = ?, source_updated_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        name,
        JSON.stringify(aliases),
        payload.level !== undefined ? String(payload.level).trim() : cur.level,
        (payload.courtKind !== undefined || payload.court_kind !== undefined)
          ? String(payload.courtKind ?? payload.court_kind ?? '').trim()
          : cur.court_kind,
        payload.address !== undefined ? String(payload.address).trim() : cur.address,
        payload.contact !== undefined ? String(payload.contact).trim() : cur.contact,
        externalCode,
        externalProvider,
        payload.validFrom !== undefined ? String(payload.validFrom).trim() : cur.valid_from,
        payload.sourceUpdatedAt !== undefined ? String(payload.sourceUpdatedAt).trim() : cur.source_updated_at,
        now,
        cur.id,
      )
      if (Array.isArray(payload.scopes)) writeScopes(db, cur.id, payload.scopes)
      if (tx) db.exec('COMMIT')
    } catch (error) {
      if (tx && db.isTransaction) { try { db.exec('ROLLBACK') } catch {} }
      throw error
    }
    // 注意：绝不重写历史 cases.court_name_snapshot！
    return getCourt(cur.id)
  }

  function deactivateCourt(id, validTo = new Date().toISOString().slice(0, 10)) {
    const cur = db.prepare('SELECT * FROM courts WHERE id = ?').get(String(id ?? ''))
    if (!cur) throw new NamedApiError('not_found', `法院不存在: ${id}`, 404)
    db.prepare('UPDATE courts SET deactivated = 1, valid_to = ?, updated_at = ? WHERE id = ?')
      .run(String(validTo || new Date().toISOString().slice(0, 10)), Date.now(), cur.id)
    return getCourt(cur.id)
  }

  function importCourtsCsv(rows = []) {
    if (!Array.isArray(rows)) {
      throw new NamedApiError('validation_error', 'rows 必须是数组', 400)
    }
    const imported = []
    const failed = []
    rows.forEach((row, index) => {
      try {
        if (!row || typeof row !== 'object') {
          failed.push({ row: index + 1, error: '行数据必须为对象' })
          return
        }
        const name = typeof row.name === 'string' ? row.name.trim() : ''
        if (!name) {
          failed.push({ row: index + 1, error: '缺少必填字段 name' })
          return
        }
        const created = createCourt(row)
        imported.push({ row: index + 1, id: created.id, name: created.name })
      } catch (error) {
        failed.push({ row: index + 1, error: error instanceof Error ? error.message : String(error) })
      }
    })
    return { imported, failed, importedCount: imported.length, failedCount: failed.length, total: rows.length }
  }

  function resolveCourtForCase(caseId, courtId) {
    const c = registry.cases.get(String(caseId ?? ''))
    if (!c) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    const court = db.prepare('SELECT * FROM courts WHERE id = ?').get(String(courtId ?? ''))
    if (!court) throw new NamedApiError('not_found', `法院不存在: ${courtId}`, 404)
    const rawCase = db.prepare('SELECT court, court_legacy_text FROM cases WHERE id = ?').get(c.id)
    const legacy = rawCase?.court_legacy_text || rawCase?.court || ''
    db.prepare(
      'UPDATE cases SET court_id = ?, court_name_snapshot = ?, court_legacy_text = ?, updated_at = ? WHERE id = ?',
    ).run(court.id, court.name, legacy, Date.now(), c.id)
    registry.cases.appendAudit?.('case.court.resolve', c.id, {
      courtId: court.id,
      courtNameSnapshot: court.name,
      legacyText: legacy,
    })
    return {
      caseId: c.id,
      courtId: court.id,
      courtNameSnapshot: court.name,
      courtLegacyText: legacy,
    }
  }

  return {
    getCourt,
    listCourts,
    createCourt,
    updateCourt,
    deactivateCourt,
    importCourtsCsv,
    resolveCourtForCase,
  }
}

export function createCourt(svc, payload) { return svc.createCourt(payload) }
export function updateCourt(svc, id, payload) { return svc.updateCourt(id, payload) }
export function deactivateCourt(svc, id, validTo) { return svc.deactivateCourt(id, validTo) }
export function importCourtsCsv(svc, rows) { return svc.importCourtsCsv(rows) }
export function resolveCourtForCase(svc, caseId, courtId) { return svc.resolveCourtForCase(caseId, courtId) }

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export function mountCourts(ctx, registry) {
  const svc = createCourtsService(registry)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/courts${path}`,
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
  }), `juscite-cases: /api/juscite-cases/courts${path}`)

  const readJson = async (req) => {
    const raw = await req.text()
    return raw.trim() ? JSON.parse(raw) : {}
  }

  route('', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') return svc.createCourt(await readJson(req))
    const sp = new URL(req.url).searchParams
    const id = sp.get('id')
    if (id) {
      const court = svc.getCourt(id)
      if (!court) throw new NamedApiError('not_found', `法院不存在: ${id}`, 404)
      return { court }
    }
    return svc.listCourts({
      q: sp.get('q') || '',
      includeDeactivated: sp.get('includeDeactivated') === '1' || sp.get('includeDeactivated') === 'true',
      scopeKind: sp.get('scopeKind') || '',
      scopeValue: sp.get('scopeValue') || '',
    })
  })
  route('/update', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.updateCourt(b.id, b)
  })
  route('/deactivate', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.deactivateCourt(b.id, b.validTo)
  })
  route('/import-csv', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.importCourtsCsv(b.rows)
  })
  route('/resolve-case', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.resolveCourtForCase(b.caseId, b.courtId)
  })

  return svc
}
