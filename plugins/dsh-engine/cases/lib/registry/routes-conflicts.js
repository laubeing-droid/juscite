/** Conflict check/scan, vendor ledger, folder import, and bridge-missing routes for registry. */
import { NamedApiError } from '../shared.js'
import { ROLES } from './conflict-rules.js'
import { resolveImportSource, rowToConflict } from './helpers.js'

function mountConflictRoutes({ cases, clients, access, regRoute, readBody, q }) {
  regRoute('/conflicts', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const b = await readBody(req)
      if (!b || typeof b !== 'object' || typeof b.queryName !== 'string' || (!b.queryName.trim() && !(b.detailed === true && typeof b.idNumber === 'string' && b.idNumber.trim()))) {
        throw new NamedApiError('validation_error', 'conflict check needs a non-empty string queryName')
      }
      let row
      if (b.detailed === true) {
        for (const k of ['idNumber', 'idType', 'clientId', 'queryRole']) if (b[k] !== undefined && typeof b[k] !== 'string') throw new NamedApiError('validation_error', `冲突检索${k}须为文本`)
        const role = b.queryRole || 'OPPOSING_PARTY'
        if (!ROLES.includes(role)) throw new NamedApiError('validation_error', '冲突检索角色无效')
        if (access.team && b.clientId) throw new NamedApiError('not_found', '案件不存在', 404)
        const client = b.clientId ? clients.get(b.clientId) : null
        if (b.clientId && !client) throw new NamedApiError('not_found', '检索主体档案不存在', 404)
        const profile = client?.profile || {}, credit = profile.entityType !== 'person' && profile.creditCode
        const roster = clients.db.prepare('SELECT id FROM client ORDER BY id').all().map((r) => clients.get(r.id))
        row = cases.checkConflict(client?.name || b.queryName.trim(), roster, { detailed: true, queryRole: role, clientId: client?.id || '', idNumber: client ? credit || profile.idNumber || '' : b.idNumber || '', idType: client ? (credit ? 'credit_code' : profile.idType || '') : b.idType || '' })
      } else row = cases.checkConflict(b.queryName, clients.list({ limit: 500 }).map((c) => c.name))
      return { check: row, hit: row.hitParty !== null || row.hitSource !== null }
    }
    const status = q(req, 'status') ?? undefined
    if (status && status !== 'open' && status !== 'resolved') throw new NamedApiError('validation_error', "conflict status filter must be 'open' | 'resolved'")
    const limit = q(req, 'limit'), checks = cases.listConflicts({ ...(status ? { status } : {}), ...(limit !== null ? { limit: Number(limit) } : {}) })
    return { checks, count: checks.length }
  })
  regRoute('/conflicts/item', ['GET', 'HEAD'], (req) => {
    const check = cases.getConflict(q(req, 'id') || '')
    if (!check) throw new NamedApiError('not_found', '冲突检索记录不存在', 404)
    return { check }
  })
  regRoute('/conflicts/records', ['GET', 'HEAD'], (req) => {
    const needle = (q(req, 'q') || '').toLocaleLowerCase(), cls = q(req, 'classification') || '', page = Number(q(req, 'page') || 1), pageSize = Number(q(req, 'pageSize') || 50)
    if ((cls && !['direct', 'historical', 'unknown'].includes(cls)) || !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new NamedApiError('validation_error', '冲突历史筛选或页码无效')
    const records = cases.db.prepare('SELECT * FROM conflict_checks ORDER BY created_at DESC,id').all().filter((r) => access.ownsCheck(r.id)).map((r) => access.clip(rowToConflict(r)))
      .filter((r) => (!needle || [r.queryName, r.id, r.hitDetail?.query?.idNumber, r.hitDetail?.review?.note].some((v) => String(v || '').toLocaleLowerCase().includes(needle))) && (!cls || r.hitDetail?.hits.some((h) => (h.classification || 'unknown') === cls)))
    return { records: records.slice((page - 1) * pageSize, page * pageSize), total: records.length, page, pageSize }
  })
  regRoute('/conflicts/resolve', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'conflict resolve needs a string id')
    if (b.outcome !== undefined && b.outcome !== 'dismissed' && b.outcome !== 'confirmed') throw new NamedApiError('validation_error', "conflict resolve outcome must be 'dismissed' | 'confirmed'")
    const row = cases.resolveConflict(b.id, b.conclusion === undefined ? undefined : { conclusion: b.conclusion, note: b.note, reviewer: access.team ? access.state().actor.principalId : b.reviewer, expectedRevision: b.expectedRevision })
    if (!row) throw new NamedApiError('not_found', `conflict check not found: ${b.id}`, 404)
    return row
  })
  regRoute('/conflicts/scan', ['POST'], async (req) => {
    const b = await readBody(req)
    return cases.scanFirmConflicts({ queries: b?.queries, scope: b?.scope === 'active' ? 'active' : 'all', roster: clients.list({ limit: 500 }), isolatedCaseIds: Array.isArray(b?.isolatedCaseIds) ? b.isolatedCaseIds : [], allowIsolatedDetail: b?.allowIsolatedDetail === true })
  })
}

function mountVendorAndImportRoutes({ cases, clients, regRoute, readBody, q, requireCase }) {
  regRoute('/clients/facts', ['GET', 'HEAD'], async (req) => {
    const id = q(req, 'id') || '', facts = clients.getFacts(id)
    if (!facts) throw new NamedApiError('not_found', `当事人档案不存在: ${id}`, 404)
    return { facts }
  })
  regRoute('/vendors', ['GET', 'HEAD'], async (req) => {
    const limit = q(req, 'limit')
    const linked = new Set(cases.db.prepare("SELECT DISTINCT client_id FROM case_parties WHERE role='CLIENT' AND client_id<>''").all().map((r) => String(r.client_id)))
    const vendors = clients.listVendors({ ...(limit !== null ? { limit: Number(limit) } : {}) }).map((v) => ({ ...v, isRetainedClient: linked.has(v.id) }))
    return { vendors, count: vendors.length }
  })
  regRoute('/vendors/contacts', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') { const b = await readBody(req); return { contact: clients.addVendorContact(b?.clientId, b) } }
    const contacts = clients.listVendorContacts(q(req, 'clientId') || '')
    return { contacts, count: contacts.length }
  })
  regRoute('/vendors/contacts/update', ['POST'], async (req) => { const b = await readBody(req); return { contact: clients.updateVendorContact(b?.id, b, b?.expectedRevision) } })
  regRoute('/vendors/contacts/delete', ['POST'], async (req) => clients.deleteVendorContact((await readBody(req))?.id))
  regRoute('/vendors/stats', ['POST'], async (req) => {
    const b = await readBody(req), byCurrency = {}
    for (const item of Array.isArray(b?.amounts) ? b.amounts : []) {
      const cur = typeof item?.currency === 'string' && item.currency.trim() ? item.currency.trim().toUpperCase() : 'UNKNOWN', amt = Number(item?.amount ?? 0)
      if (Number.isFinite(amt)) byCurrency[cur] = (byCurrency[cur] ?? 0) + amt
    }
    const pendingReviewCount = Array.isArray(b?.reviews) ? b.reviews.filter((r) => r && r.status === 'pending' && r.kind !== 'suggestion').length : Number(b?.pendingReviewCount ?? 0)
    const monthPrefix = new Date().toISOString().slice(0, 7), allVendors = clients.listVendors()
    return { vendorCount: allVendors.length, createdThisMonth: allVendors.filter((v) => new Date(Number(v.createdAt || 0)).toISOString().slice(0, 7) === monthPrefix).length, documentCount: Number(b?.documentCount ?? 0), pendingReviewCount, amountsByCurrency: byCurrency }
  })
  regRoute('/import/scan', ['POST'], async (req) => { const b = await readBody(req); return cases.scanFolder(b?.folderPath, b ?? {}) })
  regRoute('/import/plan', ['POST'], async (req) => { const b = await readBody(req); return cases.importPlan(b?.folderPath, b ?? {}) })
  regRoute('/import/commit', ['POST'], async (req) => cases.commitImport((await readBody(req)) ?? {}))
  regRoute('/import/default-folder', ['GET', 'HEAD'], async () => ({ base: cases.caseRoot }))
  regRoute('/import', ['POST'], async (req) => { const b = await readBody(req); return cases.importFromFolder(b?.folderPath, (i) => cases.appendAudit(i.kind, i.subject, i.payload), b ?? {}) })
  regRoute('/import/create', ['POST'], async (req) => { const b = await readBody(req); return cases.createFromFolder(b?.folderPath, { owner: typeof b?.owner === 'string' ? b.owner : undefined, caseId: b?.caseId, previousToken: b?.previousToken, planToken: b?.planToken }, (i) => cases.appendAudit(i.kind, i.subject, i.payload)) })
  const bridgeMissing = (path, kind, label, pick) => regRoute(path, ['POST'], async (req) => {
    const row = cases.markAiRequestBridgeMissing(cases.createAiRequest(kind, pick(await readBody(req))).id)
    throw new NamedApiError('not_implemented', `${label} 执行面未接线（请求已落台账 ${row.id}，status=${row.status}）：批6 M12 评估已决不桥接 ai-continuations（原模块头注），执行面待业主圈定批次`, 501, { requestId: row.id, status: row.status, errorCode: row.errorCode })
  })
  bridgeMissing('/autofill', 'autoFill', 'autoFill', (b) => { if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') throw new NamedApiError('validation_error', 'autofill needs a string caseId'); return { caseId: requireCase(b.caseId) } })
  bridgeMissing('/import/analyze', 'analyzeImportFolder', 'analyzeImportFolder', (b) => ({ targetPath: resolveImportSource(b?.folderPath) }))
}

export function mountRegistryConflictAndImportRoutes(env) {
  mountConflictRoutes(env)
  mountVendorAndImportRoutes(env)
}
