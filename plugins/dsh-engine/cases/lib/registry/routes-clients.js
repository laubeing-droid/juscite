/** Manifest, clients CRUD, threads binding, and merged audit-events routes for registry. */
import { NamedApiError } from '../shared.js'
import { businessRequest } from '../../leads.js'
import { assertSafeCaseId, clampLimit, validateClientProfile } from './helpers.js'

const normalizeEmailHint = (v) => { const t = String(v || '').trim().toLowerCase(); return t.includes('@') ? t : '' }
const contactDuplicateError = (hit) => new NamedApiError('contact_duplicate_hint', `已存在使用同一邮箱（忽略大小写与首尾空白）的档案：${hit.name}（${hit.id}）；请核对后选择该档案或改用其他联系方式，未自动合并。`, 409, { existingId: hit.id })

function checkDuplicateEmail(clients, contact, excludeId) {
  if (typeof contact !== 'string' || !contact.includes('@')) return
  const norm = normalizeEmailHint(contact)
  if (!norm) return
  const hit = clients.db.prepare('SELECT id,name,contact FROM client').all().find((r) => normalizeEmailHint(r.contact) === norm && r.id !== excludeId)
  if (hit) throw contactDuplicateError(hit)
}

async function handleThreadAction(action, req, { ctx, cases, readBody }) {
  const b = await readBody(req), id = assertSafeCaseId(b?.caseId), thread = b.threadId, kind = b.kind ?? 'case', db = cases.db
  if (typeof thread !== 'string' || !thread.trim() || !['case', 'project'].includes(kind) || (b.title !== undefined && typeof b.title !== 'string')) throw new NamedApiError('validation_error', '请指定真实会话、归属类型与文字标题')
  if (action === 'bind') {
    const current = await businessRequest('/v1/threads/' + encodeURIComponent(thread), undefined, ctx.connection.requestHeaders?.() ?? {}, req.signal)
    if (current.id !== thread) throw new NamedApiError('not_found', '会话不存在', 404)
  }
  req.signal.throwIfAborted()
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!(kind === 'case' ? cases.get(id) : db.prepare('SELECT id FROM nonlit_projects WHERE id=?').get(id))) throw new NamedApiError('not_found', '所属案件或项目不存在', 404)
    const prior = db.prepare('SELECT * FROM case_threads WHERE thread_id=? AND case_id=?').get(thread, id)
    if (prior && prior.kind !== kind) throw new NamedApiError('validation_error', '会话归属类型不匹配')
    if (action !== 'bind' && !prior) throw new NamedApiError('not_found', '不存在本案会话关联', 404)
    const now = Date.now()
    let result
    if (action === 'bind') {
      result = db.prepare('INSERT INTO case_threads(thread_id,case_id,kind,title,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(thread_id,case_id) DO UPDATE SET title=excluded.title,archived=0,revision=revision+1,updated_at=excluded.updated_at RETURNING *').get(thread, id, kind, b.title ?? prior?.title ?? '', now, now)
    } else if (action === 'archive') {
      if (!Number.isSafeInteger(b.expectedRevision) || prior.revision !== b.expectedRevision) throw new NamedApiError('revision_conflict', '会话关联已变更，请刷新', 409)
      result = db.prepare('UPDATE case_threads SET archived=1,revision=revision+1,updated_at=? WHERE id=? AND revision=? RETURNING *').get(now, prior.id, b.expectedRevision)
    } else {
      db.prepare('DELETE FROM case_threads WHERE id=?').run(prior.id); result = { unbound: true }
    }
    cases.appendAudit('case.thread.' + action, 'thread:' + thread, { caseId: id, kind })
    db.exec('COMMIT'); return result
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

function mountClientRoutes({ cases, clients, regRoute, readBody, q, requireCase }) {
  regRoute('/manifest', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const b = await readBody(req)
      if (!b || typeof b !== 'object') throw new NamedApiError('validation_error', 'manifest needs a JSON object body')
      const rawCaseId = typeof b.caseId === 'string' && b.caseId.trim() !== '' ? b.caseId : (q(req, 'caseId') ?? '')
      if (typeof rawCaseId !== 'string' || rawCaseId.trim() === '') throw new NamedApiError('validation_error', 'manifest needs a string caseId (body or query)')
      const caseId = requireCase(rawCaseId), bodyKeys = Object.keys(b).filter((k) => k !== 'caseId').sort()
      if (bodyKeys.join(',') !== 'sources') throw new NamedApiError('validation_error', `manifest body fields not closed (need exactly {sources}; got ${bodyKeys.join(', ')})`)
      const manifest = cases.setManifest(caseId, b.sources)
      cases.appendAudit('case.manifest.set', caseId, { manifestId: manifest.manifestId, sources: manifest.sources.length })
      return { manifest }
    }
    return { manifest: cases.getManifest(requireCase(q(req, 'caseId') ?? '')) }
  })
  regRoute('/clients', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const b = await readBody(req)
      if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name.trim()) throw new NamedApiError('validation_error', 'client needs a non-empty string name')
      for (const key of ['contact', 'note']) if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') throw new NamedApiError('validation_error', `client ${key} must be a string`)
      checkDuplicateEmail(clients, b.contact, undefined)
      return clients.create({ name: b.name, ...(b.profile !== undefined ? { profile: validateClientProfile(b.profile) } : {}), ...(typeof b.contact === 'string' ? { contact: b.contact } : {}), ...(typeof b.note === 'string' ? { note: b.note } : {}) })
    }
    const limit = q(req, 'limit'), rows = clients.list({ ...(limit !== null ? { limit: Number(limit) } : {}) })
    return { clients: rows, count: rows.length }
  })
  regRoute('/clients/update', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'client update needs a string id')
    if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) throw new NamedApiError('validation_error', 'client name must be a non-empty string')
    if (b.profile !== undefined && b.expectedRevision === undefined) throw new NamedApiError('validation_error', '修改完整档案须携带expectedRevision版本号')
    for (const key of ['contact', 'note']) if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') throw new NamedApiError('validation_error', `client ${key} must be a string`)
    checkDuplicateEmail(clients, b.contact, b.id)
    const updated = clients.update(b.id, { ...(b.profile !== undefined ? { profile: validateClientProfile(b.profile) } : {}), ...(typeof b.name === 'string' ? { name: b.name } : {}), ...(b.contact !== undefined ? { contact: b.contact === null ? null : String(b.contact) } : {}), ...(b.note !== undefined ? { note: b.note === null ? null : String(b.note) } : {}) }, b.expectedRevision)
    if (!updated) throw new NamedApiError('not_found', `client not found: ${b.id}`, 404)
    return updated
  })
  regRoute('/clients/delete', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'client delete needs a string id')
    const cur = clients.get(b.id); if (!cur) throw new NamedApiError('not_found', `client not found: ${b.id}`, 404)
    if (cases.db.prepare('SELECT id FROM case_parties WHERE client_id=? LIMIT 1').get(cur.id)) throw new NamedApiError('conflict', '当事人仍被案件以主体ID关联，请先复核关联，不能删除。', 409)
    if (cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='case_intakes'").get() && cases.db.prepare("SELECT id FROM case_intakes WHERE json_extract(draft_json,'$.client_id')=? LIMIT 1").get(cur.id)) throw new NamedApiError('conflict', '当事人仍被来件人审草稿以主体ID引用，不能删除来源档案。', 409)
    for (const table of ['leads', 'consultations', 'nonlit_projects']) {
      if (cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table) && cases.db.prepare(`SELECT id FROM ${table} WHERE client_id=? LIMIT 1`).get(cur.id)) throw new NamedApiError('conflict', '当事人仍被案源、咨询或非诉项目引用，删除不会级联移除业务记录，请先复核关联。', 409)
    }
    const refs = cases.caseRefsByClientName(cur.name, cur.id)
    if (refs.length > 0) throw new NamedApiError('conflict', `client ${cur.name} is referenced by ${refs.length} case(s); delete refused (no cascade)`, 409, { caseIds: refs })
    clients.delete(b.id); return { deleted: true, id: cur.id }
  })
  regRoute('/clients/cases', ['GET', 'HEAD'], async (req) => {
    const id = q(req, 'id') ?? '', cur = clients.get(id)
    if (!cur) throw new NamedApiError('not_found', `client not found: ${id}`, 404)
    const caseIds = cases.caseRefsByClientName(cur.name)
    return { clientId: cur.id, clientName: cur.name, caseIds, count: caseIds.length }
  })
}

function mountThreadAndAuditRoutes(env) {
  const { cases, access, deps, regRoute, q } = env
  regRoute('/threads/list', ['GET', 'HEAD'], async (req) => {
    const id = q(req, 'caseId'), kind = q(req, 'kind')
    const threads = cases.db.prepare('SELECT * FROM case_threads WHERE (? IS NULL OR case_id=?) AND (? IS NULL OR kind=?) ORDER BY updated_at DESC,id').all(id, id, kind, kind)
    return { threads, total: threads.length }
  })
  for (const action of ['bind', 'archive', 'unbind']) regRoute('/threads/' + action, ['POST'], (req) => handleThreadAction(action, req, env))
  regRoute('/audit-events', ['GET', 'HEAD'], async (req) => {
    const kind = q(req, 'kind') ?? undefined, limit = clampLimit(q(req, 'limit'), 200)
    if (access.team) {
      const events = cases.listAudit({ ...(kind ? { kind } : {}), limit }).flatMap((row) => {
        if (access.visible(row.subject)) return [{ id: row.id, kind: row.kind, subject: row.subject, createdAt: row.createdAt }]
        if (row.kind === 'conflict.professional-review' && access.ownsCheck(row.subject)) return [{ kind: row.kind, check: cases.getConflict(row.subject) }]
        return []
      })
      return { events, count: events.length }
    }
    const evRead = deps.evidenceStore ? deps.evidenceStore.listAudit({ ...(kind ? { kind } : {}), limit }) : []
    const events = [...cases.listAudit({ ...(kind ? { kind } : {}), limit }).map((r) => ({ ...r, ledger: 'cases' })), ...evRead.map((r) => ({ ...r, ledger: 'evidence' }))]
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1)).slice(0, limit)
    return { events, count: events.length }
  })
}

export function mountRegistryClientAndAuditRoutes(env) {
  mountClientRoutes(env)
  mountThreadAndAuditRoutes(env)
}
