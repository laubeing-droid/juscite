/**
 * Juscite docs — 签署准备、控件盖章、对外签署工作流、六分类视图、批量催签、API 建档、模板与签名档案。
 * 来源：Esign（AGPL-3.0，见 client/upstream/esign-canvas/LICENSE.txt，不得标为 MIT）。
 */
import { nowIso as sharedNowIso } from './shared/utils.js'
import { mountBatchAndReminderRoutes } from './signatures/batch-reminders.js'

export { normalizeSignerEmail } from './signatures/common.js'
export { stampPdfWithWidgets, verifyStampedPdf } from './signatures/pdf-stamp.js'
export { mountSignatures } from './signatures/drafts-zip.js'
export { createSignaturesService, mountSignatureWidgetsRoutes } from './signatures/widgets-service.js'
export { createSignWorkflowService, mountSignWorkflowRoutes } from './signatures/workflow.js'
export { ensureBatchAndReminderSchema, createBatchAndReminderService, mountBatchAndReminderRoutes } from './signatures/batch-reminders.js'
export { ensureApiCreateSchema, registerApiFolder, getOwnedDocumentFolder, createDocumentFromAppApi } from './signatures/api-create.js'
export {
  SIGN_TEMPLATE_ADMIN_ACTIONS, ensureSigningTemplatesSchema, saveAsSigningTemplate,
  instantiateSigningTemplate, duplicateTemplate, renameTemplate, updateSigningTemplate,
  archiveTemplate, shareWithTeam, createSenderEmailVerifier, renderInviteForRecipient,
  mountSigningTemplateRoutes,
} from './signatures/templates.js'
export { createSignatureProfileService, mountSignatureProfileRoutes } from './signatures/profile.js'

/* ── P12-W22（A0443）：签署六分类视图服务端谓词与分页查询 ── */
export const SIX_VIEWS = Object.freeze(['awaiting_me', 'in_progress', 'completed', 'draft', 'rejected', 'expired'])

export function ensureSignatureViewsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signature_request (
      id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN('draft','active','completed','rejected','expired','withdrawn')) DEFAULT 'draft',
      deadline TEXT, reject_reason TEXT NOT NULL DEFAULT '', withdraw_reason TEXT NOT NULL DEFAULT '',
      org_id TEXT NOT NULL DEFAULT 'local', owner_principal TEXT NOT NULL DEFAULT 'local', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_signature_request_status ON signature_request(status, deadline);
    CREATE INDEX IF NOT EXISTS idx_signature_request_org ON signature_request(org_id, owner_principal);
    CREATE TABLE IF NOT EXISTS signature_participant (
      request_id TEXT NOT NULL, participant TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'signer',
      state TEXT NOT NULL CHECK(state IN('pending','signed','rejected')) DEFAULT 'pending',
      acted_at TEXT, PRIMARY KEY(request_id, participant)
    );
    CREATE INDEX IF NOT EXISTS idx_signature_participant_state ON signature_participant(participant, state);`)
}

function viewPredicateSql(view, { participant, nowIso }) {
  const isCompleted = `(r.status = 'completed' OR (EXISTS (SELECT 1 FROM signature_participant sp0 WHERE sp0.request_id = r.id) AND NOT EXISTS (SELECT 1 FROM signature_participant sp1 WHERE sp1.request_id = r.id AND sp1.state IN ('pending','rejected'))))`
  const hasRejected = `(r.status = 'rejected' OR EXISTS (SELECT 1 FROM signature_participant spr WHERE spr.request_id = r.id AND spr.state = 'rejected'))`
  const isExpired = `(NOT ${isCompleted} AND r.status NOT IN ('draft','rejected','withdrawn') AND (r.status = 'expired' OR (r.deadline IS NOT NULL AND r.deadline != '' AND r.deadline <= ?)))`
  const activeGuard = `(r.status = 'active' AND NOT ${isCompleted} AND NOT ${hasRejected} AND (r.deadline IS NULL OR r.deadline = '' OR r.deadline > ?)`
  switch (view) {
    case 'completed': return { sql: isCompleted, params: [] }
    case 'rejected': return { sql: hasRejected, params: [] }
    case 'draft': return { sql: `(r.status = 'draft')`, params: [] }
    case 'expired': return { sql: isExpired, params: [nowIso] }
    case 'awaiting_me':
      return participant
        ? { sql: `${activeGuard} AND EXISTS (SELECT 1 FROM signature_participant spm WHERE spm.request_id = r.id AND spm.participant = ? AND spm.state = 'pending'))`, params: [nowIso, participant] }
        : { sql: `${activeGuard} AND EXISTS (SELECT 1 FROM signature_participant spm WHERE spm.request_id = r.id AND spm.state = 'pending'))`, params: [nowIso] }
    case 'in_progress': return { sql: `${activeGuard})`, params: [nowIso] }
    default: throw Object.assign(new Error(`未知签署视图: ${view}（合法值：${SIX_VIEWS.join(', ')}）`), { code: 'invalid_view', status: 400 })
  }
}

export function listByView(db, view, { participant = '', search = '', page = 1, pageSize = 20, now = sharedNowIso(), orgId = '', ownerPrincipal = '' } = {}) {
  ensureSignatureViewsSchema(db)
  if (!SIX_VIEWS.includes(view)) throw Object.assign(new Error(`未知签署视图: ${view}`), { code: 'invalid_view', status: 400 })
  const safePage = Math.max(1, Math.floor(Number(page) || 1)), safeSize = Math.max(1, Math.min(200, Math.floor(Number(pageSize) || 20)))
  const nowIso = typeof now === 'string' ? now : sharedNowIso(now), cleanParticipant = String(participant || '').trim()
  const buildBase = () => {
    const clauses = [], params = []
    if (orgId) { clauses.push('r.org_id = ?'); params.push(String(orgId)) }
    if (ownerPrincipal) { clauses.push('r.owner_principal = ?'); params.push(String(ownerPrincipal)) }
    if (search && String(search).trim()) {
      const needle = `%${String(search).trim().replace(/[\\%_]/g, c => `\\${c}`)}%`
      clauses.push("(r.title LIKE ? ESCAPE '\\' OR r.doc_id LIKE ? ESCAPE '\\' OR r.id LIKE ? ESCAPE '\\')")
      params.push(needle, needle, needle)
    }
    return { clauses, params }
  }
  const counts = {}
  for (const v of SIX_VIEWS) {
    const base = buildBase(), pred = viewPredicateSql(v, { participant: cleanParticipant, nowIso })
    counts[v] = Number(db.prepare(`SELECT COUNT(*) AS n FROM signature_request r WHERE ${[...base.clauses, pred.sql].join(' AND ')}`).get(...base.params, ...pred.params).n)
  }
  const base = buildBase(), pred = viewPredicateSql(view, { participant: cleanParticipant, nowIso })
  const rows = db.prepare(`SELECT r.* FROM signature_request r WHERE ${[...base.clauses, pred.sql].join(' AND ')} ORDER BY r.created_at DESC, r.id ASC LIMIT ? OFFSET ?`)
    .all(...base.params, ...pred.params, safeSize, (safePage - 1) * safeSize)
  const pStmt = db.prepare('SELECT participant, role, state, acted_at FROM signature_participant WHERE request_id = ? ORDER BY participant ASC')
  const items = rows.map(r => ({ ...r, reject_reason: r.reject_reason || '', withdraw_reason: r.withdraw_reason || '', participants: pStmt.all(r.id) }))
  return { ok: true, view, page: safePage, pageSize: safeSize, total: counts[view], items, counts }
}

export function createSignatureViewsService({ db } = {}) {
  ensureSignatureViewsSchema(db)
  return { SIX_VIEWS, listByView: (view, opts = {}) => listByView(db, view, opts) }
}

export function mountSignatureViews(ctx, { db, apiRoute, json, mailTransport = null, createRowDoc = null } = {}) {
  const svc = createSignatureViewsService({ db })
  apiRoute('/signatures/list', ['GET', 'HEAD'], async (request) => {
    try {
      const q = new URL(request.url).searchParams
      return json(svc.listByView(q.get('view') || 'awaiting_me', {
        participant: q.get('participant') || '', search: q.get('search') || q.get('q') || '',
        page: q.get('page') || 1, pageSize: q.get('pageSize') || 20, now: q.get('now') || undefined,
        orgId: q.get('orgId') || q.get('org_id') || '', ownerPrincipal: q.get('ownerPrincipal') || '',
      }))
    } catch (error) {
      return json({ ok: false, code: error?.code || 'signature_view_error', error: error?.message || String(error) }, Number(error?.status) || 400)
    }
  })
  mountBatchAndReminderRoutes(ctx, { db, apiRoute, json, mailTransport, createRowDoc })
  return svc
}
