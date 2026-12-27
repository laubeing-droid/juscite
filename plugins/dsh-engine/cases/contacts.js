/** Full profiles extend client; case links extend case_parties. Names never merge identities.
 * 来源：产品仓 juscite plugins/dsh-engine/cases/contacts.js（absorb 副本基线，自家代码 modify_existing）；
 * P13-W18 改了什么：新增 POST /clients/parse-preview（文本解析预览，纯函数不落库）与
 * POST /clients/email-check（邮箱归一化重复提示）两个 route，及内部纯函数
 * parsePartyBlocks/idTypeOf/entityTypeOf/normalizeEmailHint/usedByOtherEmail；不改 export/CSV 与筛选逻辑。
 * P11-W56 改了什么（A0545）：新增导出 setExternalId/migrateContacts（运维 CLI 用的事务迁移面）
 * 与 client 表 archived/external_ids_json 补列、client_merges ID 映射表；不改既有 route 行为。
 */
import { NO_STORE_HEADERS, apiError, missing as mkMissing, parseJsonSafe, queryOf } from './lib/shared.js'
import { CLIENT_PROFILE_FIELDS, ROLE_LABEL, ROLES } from './registry.js'

const CONTACT_EXT_VALUE_MAX = 256
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const HISTORY_TABLES = [['leads', 'case-leads', '案源', 'registered_on'], ['consultations', 'case-consultations', '咨询', 'consulted_on'], ['nonlit_projects', 'case-nonlit', '非诉项目', 'started_on']]

const invalid = (message) => apiError('validation_error', message, 400)
const missing = () => mkMissing('当事人档案不存在')
const readJson = async (request) => { try { return await request.json() } catch (e) { if (e instanceof SyntaxError) throw invalid('JSON请求格式错误'); throw e } }
const normalizeEmailHint = (value) => { const t = String(value || '').trim().toLowerCase(); return t.includes('@') ? t : '' }
const extIdsOf = (row) => parseJsonSafe(row.external_ids_json, {})
const contactRow = (db, id) => db.prepare('SELECT * FROM client WHERE id=?').get(String(id ?? ''))
const getClient = (clients, id) => { const row = clients.get(String(id ?? '')); if (!row) throw missing(); return row }

async function resolveScope(cases, access, request, permission = 'view') {
  const query = queryOf(request)
  if (query.getAll('caseId').length > 1 || query.getAll('id').length > 1) throw invalid('请只指定一个案件和主体')
  const id = query.get('caseId')
  if (id === null && !access.team) return null
  const state = access.state(), actor = state.actor
  let ids
  if (id !== null) { await access.must(id, permission); ids = new Set([id]) }
  else {
    ids = await access.visibleCaseIds(actor)
    if (permission === 'export') for (const key of ids) if (!await access.canAccessCase(actor, key, 'export')) ids.delete(key)
  }
  state.visible = ids
  const parties = cases.db.prepare("SELECT DISTINCT case_id,client_id FROM case_parties WHERE client_id<>''").all()
  return { ids, clients: new Set(parties.filter((r) => ids.has(r.case_id)).map((r) => r.client_id)) }
}

function listClients(clients, query, allowed) {
  const id = query.get('id')
  if (id !== null && (!id || (allowed && !allowed.clients.has(id)) || !clients.get(id))) throw missing()
  const q = (query.get('q') || '').toLocaleLowerCase(), category = query.get('category') || '', entity = query.get('entityType') || ''
  for (const [key, value] of [['category', category], ['entityType', entity]]) {
    if (value && !Object.hasOwn(CLIENT_PROFILE_FIELDS.find((f) => f.key === key).options, value)) throw invalid('档案筛选条件无效')
  }
  return clients.db.prepare('SELECT id FROM client ORDER BY updated_at DESC,id').all()
    .filter((r) => (id === null || id === r.id) && (!allowed || allowed.clients.has(r.id)))
    .map((r) => getClient(clients, r.id))
    .filter((r) => (!category || (r.profile.category || 'unknown') === category) && (!entity || (r.profile.entityType || 'unknown') === entity) && (!q || [r.name, r.contact, r.note, ...Object.values(r.profile)].some((v) => String(v || '').toLocaleLowerCase().includes(q))))
}

function buildClientDetail(cases, clients, id, allowed) {
  if (!id || (allowed && !allowed.clients.has(id))) throw missing()
  const client = getClient(clients, id)
  const parties = cases.db.prepare('SELECT id,case_id,role,name FROM case_parties WHERE client_id=? ORDER BY created_at,id').all(client.id)
  const linked = parties.filter((p) => !allowed || allowed.ids.has(p.case_id)).map((p) => ({ partyId: p.id, role: p.role, nameAtRegistration: p.name, case: cases.get(p.case_id) }))
  const known = new Set(linked.map((r) => r.case?.id))
  const legacy = allowed ? [] : cases.db.prepare(`SELECT DISTINCT c.id FROM cases c LEFT JOIN case_parties p ON p.case_id=c.id WHERE c.party=? OR (p.name=? AND p.client_id='') OR p.client_name=?`)
    .all(client.name, client.name, client.name).filter((r) => !known.has(r.id))
    .map((r) => ({ case: cases.get(r.id), identityStatus: 'UNKNOWN', basis: '仅历史名称匹配，未确认与此主体相同，不自动归入已关联案件' }))
  const histories = []
  for (const [table, routeName, kind, dateCol] of HISTORY_TABLES) {
    if (!cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)) continue
    for (const row of cases.db.prepare(`SELECT * FROM ${table} WHERE client_id=? ORDER BY created_at DESC,id`).all(client.id)) {
      if (!allowed || allowed.ids.has(row.case_id)) histories.push({ id: row.id, title: row.title, kind, route: routeName, date: row[dateCol], status: row.status, caseId: row.case_id })
    }
  }
  return { client, links: linked, legacyCandidates: legacy, history: histories }
}

async function handleLinkClient(cases, clients, access, request) {
  const input = await readJson(request)
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.clientId !== 'string' || typeof input.caseId !== 'string') throw invalid('关联须提供主体ID和案件ID')
  if (access.team) {
    const permitted = await resolveScope(cases, access, request)
    if (!permitted.clients.has(input.clientId)) throw missing()
    await access.must(input.caseId, 'edit')
  }
  const client = getClient(clients, input?.clientId), caseRow = cases.get(input?.caseId)
  if (!caseRow) throw invalid('关联案件不存在')
  if (!ROLES.includes(input.role)) throw invalid('案件当事人身份无效')
  cases.db.exec('BEGIN IMMEDIATE')
  try {
    const prior = cases.listParties(caseRow.id).find((p) => p.clientId === client.id && p.role === input.role)
    const party = prior || cases.addParty({ caseId: caseRow.id, clientId: client.id, name: client.name, role: input.role, clientName: input.role === 'CLIENT' ? client.name : undefined })
    if (!prior) cases.appendAudit('client.case.link', party.id, { clientId: client.id, caseId: caseRow.id, role: party.role })
    const result = { ...buildClientDetail(cases, clients, client.id, access.team ? { ids: new Set([caseRow.id]), clients: new Set([client.id]) } : null), party, created: !prior }
    cases.db.exec('COMMIT'); return result
  } catch (error) { cases.db.exec('ROLLBACK'); throw error }
}

// P12-W11（A0351）：案件工作人员联系方式跨案聚合检索（两批 SQL + 可选隔离过滤；查询批次数恒 ≤3，不随行数增长）。
// 来源语义：JusciteUpstream contact_service.py:136 search_contacts_public 两批查询（只引用设计，未复制源码）。
function crossCaseSearch(cases, clients, rawQuery, allowed, isolatedCaseIds = []) {
  const q = String(rawQuery ?? '').trim()
  if (!q) return { groups: [], total: 0, queryCount: 0, scope: 'visible_non_trash_non_archived' }
  const like = '%' + q.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_') + '%'
  const isolated = new Set(Array.isArray(isolatedCaseIds) ? isolatedCaseIds.map(String).filter(Boolean) : [])
  const filters = ["c.deleted_at=''", "c.lifecycle<>'trash'", "c.case_status<>'archived'", "p.name LIKE ? ESCAPE '\\'"], params = [like]
  if (allowed) {
    const allowIds = [...allowed.ids].filter((id) => !isolated.has(id))
    if (!allowIds.length) return { groups: [], total: 0, queryCount: 0, scope: 'acl_and_non_isolated' }
    filters.push(`c.id IN (${allowIds.map(() => '?').join(',')})`); params.push(...allowIds)
  } else if (isolated.size) {
    const isoIds = [...isolated]
    filters.push(`c.id NOT IN (${isoIds.map(() => '?').join(',')})`); params.push(...isoIds)
  }
  const agencyExpr = "COALESCE(NULLIF(c.court,''),p.role)", scope = isolated.size ? 'non_trash_non_archived_non_isolated' : 'non_trash_non_archived'
  const aggRows = cases.db.prepare(`SELECT ${agencyExpr} AS agency, p.role AS role, p.name AS name, COUNT(*) AS n, GROUP_CONCAT(DISTINCT p.case_id) AS caseIds, MAX(p.rowid) AS latestRowId FROM case_parties p JOIN cases c ON c.id=p.case_id WHERE ${filters.join(' AND ')} GROUP BY ${agencyExpr}, p.role, p.name ORDER BY n DESC, p.name ASC, agency ASC`).all(...params)
  if (!aggRows.length) return { groups: [], total: 0, queryCount: 1, scope }
  const latestIds = aggRows.map((r) => Number(r.latestRowId)).filter(Number.isSafeInteger)
  const latestRows = cases.db.prepare(`SELECT p.rowid AS rid, p.id AS partyId, p.case_id AS caseId, p.client_id AS clientId, p.client_name AS clientName FROM case_parties p WHERE p.rowid IN (${latestIds.map(() => '?').join(',')})`).all(...latestIds)
  const latestByRid = new Map(latestRows.map((r) => [Number(r.rid), r]))
  const clientIds = [...new Set(latestRows.map((r) => String(r.clientId || '')).filter(Boolean))]
  const contactByClient = new Map()
  let queryCount = 2
  if (clientIds.length) {
    const cRows = clients.db.prepare(`SELECT id, contact, profile_json FROM client WHERE id IN (${clientIds.map(() => '?').join(',')})`).all(...clientIds)
    queryCount++
    for (const cr of cRows) contactByClient.set(cr.id, String(cr.contact || parseJsonSafe(cr.profile_json, {}).phone || ''))
  }
  const groups = aggRows.map((row) => {
    const latest = latestByRid.get(Number(row.latestRowId)) || {}, caseIds = String(row.caseIds || '').split(',').filter(Boolean)
    return { agency: row.agency, role: row.role, name: row.name, count: Number(row.n), caseIds, latest: { contact: latest.clientId ? (contactByClient.get(latest.clientId) || '') : '', sourceCaseId: latest.caseId || caseIds[0] || '', sourcePartyId: latest.partyId || '' } }
  })
  return { groups, total: groups.length, queryCount, scope }
}

// P13-W18（K0177）文本解析预览：纯函数、不落库、不调模型；残缺字段不补造不猜测。
function parsePartyBlocks(text) {
  return String(text).split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean).map((block) => {
    const fields = {}
    for (const line of block.split(/\r?\n/)) {
      const m = /^(姓名|名称|电话|证件号|地址)\s*[:：]\s*(.*)$/.exec(line.trim())
      if (!m) continue
      const key = { 姓名: 'name', 名称: 'name', 电话: 'phone', 证件号: 'idNumber', 地址: 'address' }[m[1]]
      if (fields[key] === undefined || fields[key] === '') fields[key] = m[2].trim()
    }
    return { block, fields }
  })
}

const idTypeOf = (v) => (/^\d{17}[\dXx]$/.test(v) || /^\d{18}$/.test(v) || /^\d{15}$/.test(v)) ? 'id_number' : (/^\d{15}[0-9A-Z]{2}$/.test(v) || /^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/.test(v)) ? 'credit_code' : ''
const entityTypeOf = (name) => /公司|合伙|厂|中心|事务所/.test(name) ? 'organization' : /公民|个人|自然人/.test(name) ? 'person' : 'unknown'

function processBatchRow(clients, raw, idx, existingEmails, seenEmails) {
  const rowNo = Number.isSafeInteger(raw?.rowNo) ? raw.rowNo : idx + 1
  // 严禁信任客户端传入的任何 tenantId / orgId 字段
  const action = ['create', 'update', 'skip'].includes(raw?.action) ? raw.action : 'create'
  if (action === 'skip') return { bucket: 'skipped', row: { rowNo, status: 'skipped' } }
  const name = String(raw?.name ?? '').trim(), email = String(raw?.email ?? '').trim(), phone = String(raw?.phone ?? '').trim()
  const org = String(raw?.org ?? raw?.organization ?? '').trim(), title = String(raw?.title ?? raw?.position ?? '').trim()
  if (!name) return { bucket: 'error', row: { rowNo, status: 'error', field: 'name', error: '姓名必填' } }
  if (email && !EMAIL_RE.test(email)) return { bucket: 'error', row: { rowNo, status: 'error', field: 'email', error: '邮箱格式无效' } }
  const normEmail = email.toLowerCase(), payload = { name, contact: email || phone || null, profile: { email, phone, organization: org, position: title } }
  if (action === 'update') {
    if (!raw.clientId || !Number.isSafeInteger(raw.expectedRevision)) return { bucket: 'error', row: { rowNo, status: 'error', field: 'clientId', error: '更新需提供 clientId 与 expectedRevision' } }
    try {
      const up = clients.update(String(raw.clientId), payload, raw.expectedRevision)
      return up ? { bucket: 'updated', row: { rowNo, status: 'updated', id: up.id } } : { bucket: 'error', row: { rowNo, status: 'error', field: 'clientId', error: '主体不存在' } }
    } catch (e) { return { bucket: 'error', row: { rowNo, status: 'error', field: 'revision', error: e.message } } }
  }
  if (normEmail && (existingEmails.has(normEmail) || seenEmails.has(normEmail))) {
    return { bucket: 'error', row: { rowNo, status: 'error', field: 'email', error: `重复邮箱：${email}` } }
  }
  const rec = clients.create(payload)
  if (normEmail) seenEmails.add(normEmail)
  return { bucket: 'created', row: { rowNo, status: 'created', id: rec.id } }
}

async function handleBatchImport(cases, clients, request) {
  const input = await readJson(request), rows = Array.isArray(input?.rows) ? input.rows : null
  if (!rows) throw invalid('批量导入须提供 rows 数组')
  const existingEmails = new Set(), seenEmails = new Set()
  for (const r of clients.db.prepare('SELECT id, contact, profile_json FROM client').all()) {
    const cMail = normalizeEmailHint(r.contact), pMail = normalizeEmailHint(parseJsonSafe(r.profile_json, {}).email)
    if (cMail) existingEmails.add(cMail)
    if (pMail) existingEmails.add(pMail)
  }
  const results = [], counts = { created: 0, updated: 0, skipped: 0, error: 0 }
  const db = clients.db, tx = !db.isTransaction
  if (tx) db.exec('BEGIN IMMEDIATE')
  try {
    for (let i = 0; i < rows.length; i++) {
      const outcome = processBatchRow(clients, rows[i] || {}, i, existingEmails, seenEmails)
      counts[outcome.bucket]++; results.push(outcome.row)
    }
    if (tx) db.exec('COMMIT')
  } catch {
    if (tx && db.isTransaction) { try { db.exec('ROLLBACK') } catch {} }
    return { results: rows.map((r, i) => ({ rowNo: Number.isSafeInteger(r?.rowNo) ? r.rowNo : i + 1, status: 'error', error: 'batch_rolled_back' })), created: 0, updated: 0, skipped: 0, error: rows.length, rolledBack: true }
  }
  cases.appendAudit?.('clients.batch-import', null, { counts, total: rows.length })
  return { results, ...counts, total: rows.length }
}

export function mountContacts(ctx, { cases, clients }) {
  const { access } = cases
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/clients/' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.signal.aborted) throw invalid('操作已取消，未保存')
        return Response.json({ ok: true, ...await access.asActor(request.signal, () => handler(request)) }, { headers: NO_STORE_HEADERS })
      } catch (error) {
        return Response.json({ ok: false, code: error.code || 'internal_error', message: error.message }, { status: error.status || 500 })
      }
    },
  }))
  route('meta', ['GET', 'HEAD'], () => ({ fields: CLIENT_PROFILE_FIELDS, roles: ROLE_LABEL }))
  route('profiles', ['GET', 'HEAD'], async (req) => {
    const q = queryOf(req), records = listClients(clients, q, await resolveScope(cases, access, req)), page = Number(q.get('page') || 1), pageSize = Number(q.get('pageSize') || 50)
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200) throw invalid('档案页码或每页数量无效')
    return { records: records.slice((page - 1) * pageSize, page * pageSize), total: records.length, page, pageSize }
  })
  route('profile', ['GET', 'HEAD'], async (req) => buildClientDetail(cases, clients, queryOf(req).get('id'), await resolveScope(cases, access, req)))
  route('link', ['POST'], (req) => handleLinkClient(cases, clients, access, req))
  route('export', ['GET', 'HEAD'], async (req) => {
    const q = queryOf(req), format = q.get('format') || 'csv', records = listClients(clients, q, await resolveScope(cases, access, req, 'export'))
    if (!['csv', 'json'].includes(format)) throw invalid('导出格式须为csv或json')
    const header = ['主体ID', '姓名或名称', '其他联系方式', '备注', ...CLIENT_PROFILE_FIELDS.map((f) => f.label), '版本', '创建时间', '更新时间']
    const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replaceAll('"', '""') + '"' }
    const body = format === 'json' ? JSON.stringify(records, null, 2) : '\ufeff' + [header, ...records.map((r) => [r.id, r.name, r.contact, r.note, ...CLIENT_PROFILE_FIELDS.map((f) => r.profile[f.key] ?? ''), r.revision, new Date(r.createdAt).toISOString(), new Date(r.updatedAt).toISOString()])].map((r) => r.map(cell).join(',')).join('\r\n')
    return { filename: '当事人档案.' + format, contentType: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8', base64: Buffer.from(body, 'utf8').toString('base64'), count: records.length, format }
  })
  route('cross-case-search', ['GET', 'HEAD'], async (req) => {
    const p = queryOf(req), isolated = p.getAll('isolatedCaseId').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)
    return crossCaseSearch(cases, clients, p.get('q') || '', await resolveScope(cases, access, req), isolated)
  })
  route('parse-preview', ['POST'], async (req) => {
    const input = await readJson(req)
    if (!input || typeof input !== 'object' || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20000) throw invalid('解析文本须为不超过20000字符的文本')
    const candidates = [], unparsed = []
    for (const { block, fields } of parsePartyBlocks(input.text)) {
      if (fields.name === undefined) { unparsed.push(block); continue }
      const idNumber = fields.idNumber || ''
      candidates.push({ name: fields.name, phone: fields.phone || '', idNumber, idType: idNumber ? idTypeOf(idNumber) : '', address: fields.address || '', entityType: entityTypeOf(fields.name) })
    }
    return { candidates, unparsed, count: candidates.length }
  })
  route('email-check', ['POST'], async (req) => {
    const input = await readJson(req)
    if (!input || typeof input !== 'object' || typeof input.contact !== 'string') throw invalid('联系方式须为文本')
    if (input.excludeId !== undefined && input.excludeId !== null && typeof input.excludeId !== 'string') throw invalid('主体ID须为文本')
    const normalized = normalizeEmailHint(input.contact), allowed = await resolveScope(cases, access, req)
    const duplicate = !normalized ? null : clients.db.prepare('SELECT id,name,contact FROM client').all().filter((r) => !allowed || allowed.clients.has(r.id)).map((r) => normalizeEmailHint(r.contact) === normalized && r.id !== input.excludeId ? { id: r.id, name: r.name } : null).find(Boolean) || null
    return { normalized, duplicate }
  })
  route('contacts/batch', ['POST'], (req) => handleBatchImport(cases, clients, req))
  ensureContactMigrationColumns(clients.db)
}

/** client 表补列与映射表（幂等；沿 PRAGMA table_info + ALTER 迁移法）。 */
export function ensureContactMigrationColumns(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(client)').all().map((row) => row.name))
  if (!columns.has('archived')) db.exec('ALTER TABLE client ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
  if (!columns.has('external_ids_json')) db.exec("ALTER TABLE client ADD COLUMN external_ids_json TEXT NOT NULL DEFAULT '{}'")
  db.exec('CREATE TABLE IF NOT EXISTS client_merges(from_id TEXT PRIMARY KEY, to_id TEXT NOT NULL, merged_at INTEGER NOT NULL)')
}

/** 给联系人登记一个外部系统 ID（court-dir contactextid 语义：system 名 + 外部值）。 */
export function setExternalId(db, input) {
  ensureContactMigrationColumns(db)
  const system = String(input?.system ?? '').trim(), value = String(input?.value ?? '').trim()
  if (!/^[\w.-]{1,64}$/.test(system)) throw invalid('外部系统名无效（字母数字._-，≤64）')
  if (!value || value.length > CONTACT_EXT_VALUE_MAX) throw invalid('外部 ID 须为非空文本（≤256）')
  if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) throw invalid('修改须携带 expectedRevision')
  const from = contactRow(db, input?.contactId)
  if (!from) throw missing()
  if (from.archived) throw apiError('contact_archived', '该联系人已合并归档，外部 ID 请登记到承接联系人', 409)
  const clash = db.prepare('SELECT id,name,external_ids_json FROM client WHERE id<>? AND archived=0').all(from.id).find((r) => extIdsOf(r)[system] === value)
  if (clash) throw apiError('external_id_conflict', '外部 ID 已被其他联系人占用，未修改', 409, { system, value, existing: { id: clash.id, name: clash.name } })
  db.exec('BEGIN IMMEDIATE')
  try {
    if (from.revision !== input.expectedRevision) throw apiError('revision_conflict', '当事人档案已被另一窗口修改，请刷新核对', 409)
    const ids = extIdsOf(from)
    if (ids[system] === value) { db.exec('COMMIT'); return { contactId: from.id, system, value, unchanged: true } }
    ids[system] = value
    db.prepare('UPDATE client SET external_ids_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(JSON.stringify(ids), Date.now(), from.id, input.expectedRevision)
    db.exec('COMMIT'); return { contactId: from.id, system, value, unchanged: false }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

function findExternalIdConflicts(db, fromId, toId, fromIds, toIds) {
  const conflicts = []
  for (const system of new Set([...Object.keys(fromIds), ...Object.keys(toIds)])) {
    if (fromIds[system] !== undefined && toIds[system] !== undefined && fromIds[system] !== toIds[system]) {
      conflicts.push({ system, from: fromIds[system], to: toIds[system], reason: '同系统两端值不同' })
    } else if (fromIds[system] !== undefined && toIds[system] === undefined) {
      const clash = db.prepare('SELECT id,name,external_ids_json FROM client WHERE id<>? AND id<>? AND archived=0').all(fromId, toId).find((r) => extIdsOf(r)[system] === fromIds[system])
      if (clash) conflicts.push({ system, value: fromIds[system], reason: '外部 ID 已被其他联系人占用', existing: { id: clash.id, name: clash.name } })
    }
  }
  return conflicts
}

/** 联系人事务迁移（A0545 contact-migrate）。默认预览（execute!==true 只读返回）；execute=true 才写。 */
export function migrateContacts(db, input) {
  ensureContactMigrationColumns(db)
  const fromId = String(input?.fromContactId ?? ''), toId = String(input?.toContactId ?? '')
  if (!fromId || !toId) throw invalid('迁移须提供 fromContactId 与 toContactId')
  if (fromId === toId) throw invalid('迁移两端不能是同一联系人')
  const from = contactRow(db, fromId), to = contactRow(db, toId)
  if (!from || !to) throw missing()
  if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) throw invalid('迁移须携带承接方的 expectedRevision')
  if (typeof input?.partiesDb !== 'string' || !input.partiesDb.trim()) throw invalid('迁移须提供案件登记库路径 partiesDb')
  const execute = input.execute === true, fromIds = extIdsOf(from), toIds = extIdsOf(to)
  const mergedBefore = db.prepare('SELECT * FROM client_merges WHERE from_id=?').get(fromId)
  const conflicts = findExternalIdConflicts(db, fromId, toId, fromIds, toIds)
  db.exec(`ATTACH DATABASE '${input.partiesDb.replaceAll("'", "''")}' AS casebook`)
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      const parties = db.prepare('SELECT id,case_id,role,name,client_name FROM casebook.case_parties WHERE client_id=? ORDER BY created_at,id').all(fromId)
      const result = { from: { id: from.id, name: from.name, archived: !!from.archived }, to: { id: to.id, name: to.name, revision: to.revision }, affectedCases: [...new Set(parties.map((r) => r.case_id))], affectedParties: parties.map((r) => ({ partyId: r.id, caseId: r.case_id, role: r.role, nameAtRegistration: r.name })), externalIdConflicts: conflicts, externalIdsMerged: conflicts.length ? [] : fromIds }
      if (mergedBefore || from.archived) { result.migrated = false; result.already = true; result.mergedAt = mergedBefore?.merged_at ?? null; db.exec('COMMIT'); return result }
      if (to.revision !== input.expectedRevision) throw apiError('revision_conflict', '承接联系人已被另一窗口修改，请刷新核对', 409)
      if (conflicts.length && execute) throw apiError('external_id_conflict', '外部 ID 冲突，整批拒绝不改', 409, { conflicts })
      if (!execute) { db.exec('COMMIT'); result.migrated = false; result.preview = true; return result }
      for (const p of parties) db.prepare('UPDATE casebook.case_parties SET client_id=?,client_name=CASE WHEN client_name IS ? THEN ? ELSE client_name END WHERE id=? AND case_id=?').run(toId, from.name, to.name, p.id, p.case_id)
      db.prepare('UPDATE client SET external_ids_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(conflicts.length ? toIds : { ...toIds, ...fromIds }), Date.now(), toId)
      db.prepare('UPDATE client SET archived=1,updated_at=? WHERE id=?').run(Date.now(), fromId)
      db.prepare('INSERT INTO client_merges(from_id,to_id,merged_at) VALUES(?,?,?)').run(fromId, toId, Date.now())
      result.migrated = true; db.exec('COMMIT'); return result
    } catch (error) { db.exec('ROLLBACK'); throw error }
  } finally { try { db.exec('DETACH DATABASE casebook') } catch {} }
}
