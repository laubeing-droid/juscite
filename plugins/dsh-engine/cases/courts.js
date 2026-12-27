/**
 * Juscite cases — 全所法院主数据（名录/管辖域/类型/有效期/CSV 导入/案件快照）（P12-W11 / A0401）。
 *
 * 来源：court-dir-org（AGPL-3.0 — 原文见 upstream/court-directory/LICENSE.txt，**不得重新标注为 MIT**）
 *   原文件：CourtService.java:713 getCourtsByScope / :799 deactivateCourt（逐字节副本见 upstream/court-directory/CourtService.java）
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
import { NamedApiError, apiError, missing, jsonResponse, parseJsonSafe, queryOf, trimStr } from './lib/shared.js'

const VALID_SCOPE_KINDS = new Set(['function', 'territory'])

export function ensureCourtsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS courts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, aliases_json TEXT NOT NULL DEFAULT '[]',
      level TEXT NOT NULL DEFAULT '', court_kind TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
      external_code TEXT NOT NULL DEFAULT '', external_provider TEXT NOT NULL DEFAULT '',
      valid_from TEXT NOT NULL DEFAULT '', valid_to TEXT, source_updated_at TEXT NOT NULL DEFAULT '',
      deactivated INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS court_scopes (
      id TEXT PRIMARY KEY, court_id TEXT NOT NULL,
      scope_kind TEXT NOT NULL CHECK(scope_kind IN ('function','territory')),
      scope_value TEXT NOT NULL, source_note TEXT NOT NULL DEFAULT '',
      UNIQUE(court_id, scope_kind, scope_value)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_courts_external
      ON courts(external_provider, external_code) WHERE external_code <> '' AND deactivated = 0;
  `)
  const cols = new Set(db.prepare('PRAGMA table_info(cases)').all().map((c) => c.name))
  for (const col of ['court_id', 'court_name_snapshot', 'court_legacy_text']) {
    if (!cols.has(col)) db.exec(`ALTER TABLE cases ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`)
  }
}

function withImmediateTx(db, fn) {
  if (db.isTransaction) return fn()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) { try { db.exec('ROLLBACK') } catch {} }
    throw error
  }
}

function formatCourt(db, row) {
  if (!row) return null
  const scopeRows = db.prepare(
    'SELECT id, scope_kind, scope_value, source_note FROM court_scopes WHERE court_id = ? ORDER BY scope_kind ASC, scope_value ASC',
  ).all(row.id)
  const mapScope = (s) => ({ id: s.id, value: s.scope_value, sourceNote: s.source_note || 'UNKNOWN' })
  return {
    id: row.id, name: row.name, aliases: parseJsonSafe(row.aliases_json, []) ?? [],
    level: row.level, courtKind: row.court_kind, address: row.address, contact: row.contact,
    externalCode: row.external_code, externalProvider: row.external_provider,
    validFrom: row.valid_from, validTo: row.valid_to ?? null, sourceUpdatedAt: row.source_updated_at,
    deactivated: Boolean(row.deactivated),
    scopes: scopeRows.map((s) => ({ id: s.id, kind: s.scope_kind, value: s.scope_value, sourceNote: s.source_note || 'UNKNOWN' })),
    functions: scopeRows.filter((s) => s.scope_kind === 'function').map(mapScope),
    territories: scopeRows.filter((s) => s.scope_kind === 'territory').map(mapScope),
    jurisdictionSource: scopeRows.length && scopeRows.every((s) => trimStr(s.source_note)) ? 'verified' : 'UNKNOWN',
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }
}

function writeScopes(db, courtId, scopes) {
  if (!Array.isArray(scopes)) return
  db.prepare('DELETE FROM court_scopes WHERE court_id = ?').run(courtId)
  const ins = db.prepare('INSERT OR REPLACE INTO court_scopes (id, court_id, scope_kind, scope_value, source_note) VALUES (?, ?, ?, ?, ?)')
  for (const s of scopes) {
    if (!s || typeof s !== 'object') continue
    const kind = trimStr(s.kind ?? s.scopeKind), value = trimStr(s.value ?? s.scopeValue)
    if (!VALID_SCOPE_KINDS.has(kind) || !value) throw apiError('validation_error', `非法管辖域: kind=${kind}, value=${value}`, 400)
    const rawNote = s.sourceNote ?? s.source_note
    ins.run(`cs_${randomUUID()}`, courtId, kind, value, typeof rawNote === 'string' ? rawNote.trim() : '')
  }
}

function assertUniqueExternal(db, provider, code, excludeId = null) {
  if (!code) return
  const sql = `SELECT id, name FROM courts WHERE external_provider = ? AND external_code = ? AND deactivated = 0${excludeId ? ' AND id <> ?' : ''}`
  const existing = excludeId ? db.prepare(sql).get(provider, code, excludeId) : db.prepare(sql).get(provider, code)
  if (existing) {
    throw apiError(
      'external_code_conflict',
      `外部编码 (${provider || 'default'}:${code}) 已被有效法院「${existing.name}」占用`,
      409,
      { existingId: existing.id, externalProvider: provider, externalCode: code },
    )
  }
}

const getCourtRow = (db, id) => formatCourt(db, db.prepare('SELECT * FROM courts WHERE id = ?').get(String(id ?? '')))

function listCourtRows(db, { q = '', includeDeactivated = false, scopeKind = '', scopeValue = '' } = {}) {
  const where = [], params = []
  if (!includeDeactivated) where.push('deactivated = 0')
  if (trimStr(q)) {
    const like = `%${trimStr(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    where.push("(name LIKE ? ESCAPE '\\' OR aliases_json LIKE ? ESCAPE '\\' OR external_code LIKE ? ESCAPE '\\')")
    params.push(like, like, like)
  }
  if (scopeKind && VALID_SCOPE_KINDS.has(scopeKind) && scopeValue) {
    where.push('id IN (SELECT court_id FROM court_scopes WHERE scope_kind = ? AND scope_value = ?)')
    params.push(scopeKind, trimStr(scopeValue))
  }
  const sql = `SELECT * FROM courts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY deactivated ASC, name ASC, id ASC`
  const rows = db.prepare(sql).all(...params)
  return { courts: rows.map((r) => formatCourt(db, r)), count: rows.length }
}

function createCourtRow(db, payload = {}) {
  const name = typeof payload.name === 'string' ? payload.name.trim() : ''
  if (!name) throw apiError('validation_error', '法院名称 name 必填', 400)
  const rawCode = payload.externalCode ?? payload.external_code ?? payload.code
  const externalCode = typeof rawCode === 'string' ? rawCode.trim() : ''
  const rawProvider = payload.externalProvider ?? payload.external_provider ?? payload.provider
  const externalProvider = typeof rawProvider === 'string' ? rawProvider.trim() : ''
  assertUniqueExternal(db, externalProvider, externalCode)
  const id = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `court_${randomUUID()}`
  const aliases = Array.isArray(payload.aliases) ? payload.aliases.map(String).filter(Boolean) : []
  const now = Date.now()
  withImmediateTx(db, () => {
    db.prepare(`INSERT INTO courts (id, name, aliases_json, level, court_kind, address, contact, external_code, external_provider, valid_from, valid_to, source_updated_at, deactivated, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(
      id, name, JSON.stringify(aliases), trimStr(payload.level), trimStr(payload.courtKind ?? payload.court_kind ?? payload.kind),
      trimStr(payload.address), trimStr(payload.contact), externalCode, externalProvider,
      trimStr(payload.validFrom ?? payload.valid_from), payload.validTo ?? payload.valid_to ?? null,
      trimStr(payload.sourceUpdatedAt ?? payload.source_updated_at), now, now,
    )
    if (Array.isArray(payload.scopes)) writeScopes(db, id, payload.scopes)
  })
  return getCourtRow(db, id)
}

function updateCourtRow(db, id, payload = {}) {
  const cur = db.prepare('SELECT * FROM courts WHERE id = ?').get(String(id ?? ''))
  if (!cur) throw missing(`法院不存在: ${id}`)
  const name = payload.name !== undefined ? String(payload.name).trim() : cur.name
  if (!name) throw apiError('validation_error', '法院名称不能为空', 400)
  const externalCode = (payload.externalCode !== undefined || payload.external_code !== undefined) ? trimStr(payload.externalCode ?? payload.external_code) : cur.external_code
  const externalProvider = (payload.externalProvider !== undefined || payload.external_provider !== undefined) ? trimStr(payload.externalProvider ?? payload.external_provider) : cur.external_provider
  if (!cur.deactivated && externalCode) assertUniqueExternal(db, externalProvider, externalCode, cur.id)
  const aliases = Array.isArray(payload.aliases) ? payload.aliases.map(String).filter(Boolean) : (parseJsonSafe(cur.aliases_json, []) ?? [])
  const courtKind = (payload.courtKind !== undefined || payload.court_kind !== undefined) ? trimStr(payload.courtKind ?? payload.court_kind) : cur.court_kind
  withImmediateTx(db, () => {
    db.prepare(`UPDATE courts SET name = ?, aliases_json = ?, level = ?, court_kind = ?, address = ?, contact = ?,
      external_code = ?, external_provider = ?, valid_from = ?, source_updated_at = ?, updated_at = ? WHERE id = ?`).run(
      name, JSON.stringify(aliases),
      payload.level !== undefined ? String(payload.level).trim() : cur.level, courtKind,
      payload.address !== undefined ? String(payload.address).trim() : cur.address,
      payload.contact !== undefined ? String(payload.contact).trim() : cur.contact,
      externalCode, externalProvider,
      payload.validFrom !== undefined ? String(payload.validFrom).trim() : cur.valid_from,
      payload.sourceUpdatedAt !== undefined ? String(payload.sourceUpdatedAt).trim() : cur.source_updated_at,
      Date.now(), cur.id,
    )
    if (Array.isArray(payload.scopes)) writeScopes(db, cur.id, payload.scopes)
  })
  // 注意：绝不重写历史 cases.court_name_snapshot！
  return getCourtRow(db, cur.id)
}

function deactivateCourtRow(db, id, validTo = new Date().toISOString().slice(0, 10)) {
  const cur = db.prepare('SELECT * FROM courts WHERE id = ?').get(String(id ?? ''))
  if (!cur) throw missing(`法院不存在: ${id}`)
  db.prepare('UPDATE courts SET deactivated = 1, valid_to = ?, updated_at = ? WHERE id = ?')
    .run(String(validTo || new Date().toISOString().slice(0, 10)), Date.now(), cur.id)
  return getCourtRow(db, cur.id)
}

function importCourtsCsvRows(db, rows = []) {
  if (!Array.isArray(rows)) throw apiError('validation_error', 'rows 必须是数组', 400)
  const imported = [], failed = []
  rows.forEach((row, index) => {
    try {
      if (!row || typeof row !== 'object') { failed.push({ row: index + 1, error: '行数据必须为对象' }); return }
      const name = typeof row.name === 'string' ? row.name.trim() : ''
      if (!name) { failed.push({ row: index + 1, error: '缺少必填字段 name' }); return }
      const created = createCourtRow(db, row)
      imported.push({ row: index + 1, id: created.id, name: created.name })
    } catch (error) {
      failed.push({ row: index + 1, error: error instanceof Error ? error.message : String(error) })
    }
  })
  return { imported, failed, importedCount: imported.length, failedCount: failed.length, total: rows.length }
}

function resolveCourtForCaseRow(registry, caseId, courtId) {
  const db = registry.cases.db
  const c = registry.cases.get(String(caseId ?? ''))
  if (!c) throw missing(`案件不存在: ${caseId}`)
  const court = db.prepare('SELECT * FROM courts WHERE id = ?').get(String(courtId ?? ''))
  if (!court) throw missing(`法院不存在: ${courtId}`)
  const rawCase = db.prepare('SELECT court, court_legacy_text FROM cases WHERE id = ?').get(c.id)
  const legacy = rawCase?.court_legacy_text || rawCase?.court || ''
  db.prepare('UPDATE cases SET court_id = ?, court_name_snapshot = ?, court_legacy_text = ?, updated_at = ? WHERE id = ?')
    .run(court.id, court.name, legacy, Date.now(), c.id)
  registry.cases.appendAudit?.('case.court.resolve', c.id, { courtId: court.id, courtNameSnapshot: court.name, legacyText: legacy })
  return { caseId: c.id, courtId: court.id, courtNameSnapshot: court.name, courtLegacyText: legacy }
}

export function createCourtsService(registry) {
  const db = registry.cases.db
  ensureCourtsSchema(db)
  return {
    getCourt: (id) => getCourtRow(db, id),
    listCourts: (opts) => listCourtRows(db, opts),
    createCourt: (payload) => createCourtRow(db, payload),
    updateCourt: (id, payload) => updateCourtRow(db, id, payload),
    deactivateCourt: (id, validTo) => deactivateCourtRow(db, id, validTo),
    importCourtsCsv: (rows) => importCourtsCsvRows(db, rows),
    resolveCourtForCase: (caseId, courtId) => resolveCourtForCaseRow(registry, caseId, courtId),
  }
}

export const createCourt = (svc, payload) => svc.createCourt(payload)
export const updateCourt = (svc, id, payload) => svc.updateCourt(id, payload)
export const deactivateCourt = (svc, id, validTo) => svc.deactivateCourt(id, validTo)
export const importCourtsCsv = (svc, rows) => svc.importCourtsCsv(rows)
export const resolveCourtForCase = (svc, caseId, courtId) => svc.resolveCourtForCase(caseId, courtId)

const readCourtJson = async (req) => {
  const raw = await req.text()
  return raw.trim() ? JSON.parse(raw) : {}
}

function registerCourtRoute(ctx, path, methods, handler) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/courts${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return jsonResponse(await handler(request)) }
      catch (error) {
        if (error instanceof NamedApiError) return jsonResponse({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        if (error instanceof SyntaxError) return jsonResponse({ code: 'invalid_json', message: error.message }, 400)
        return jsonResponse({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases/courts${path}`)
}

export function mountCourts(ctx, registry) {
  const svc = createCourtsService(registry)
  const routes = [
    ['', ['GET', 'HEAD', 'POST'], async (req) => {
      if (req.method === 'POST') return svc.createCourt(await readCourtJson(req))
      const sp = queryOf(req), id = sp.get('id')
      if (id) {
        const court = svc.getCourt(id)
        if (!court) throw missing(`法院不存在: ${id}`)
        return { court }
      }
      return svc.listCourts({
        q: sp.get('q') || '',
        includeDeactivated: sp.get('includeDeactivated') === '1' || sp.get('includeDeactivated') === 'true',
        scopeKind: sp.get('scopeKind') || '',
        scopeValue: sp.get('scopeValue') || '',
      })
    }],
    ['/update', ['POST'], async (req) => { const b = await readCourtJson(req); return svc.updateCourt(b.id, b) }],
    ['/deactivate', ['POST'], async (req) => { const b = await readCourtJson(req); return svc.deactivateCourt(b.id, b.validTo) }],
    ['/import-csv', ['POST'], async (req) => svc.importCourtsCsv((await readCourtJson(req)).rows)],
    ['/resolve-case', ['POST'], async (req) => { const b = await readCourtJson(req); return svc.resolveCourtForCase(b.caseId, b.courtId) }],
  ]
  for (const [path, methods, handler] of routes) registerCourtRoute(ctx, path, methods, handler)
  return svc
}
