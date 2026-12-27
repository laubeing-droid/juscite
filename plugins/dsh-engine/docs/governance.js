export function fail(code, message, status = 400, state = 'blocked') {
  throw Object.assign(Error(message), { code, reasonCode: code, docsStatus: status, approvalStatus: state })
}
const denied = () => fail('no_permission', '身份、案件授权或文书角色不满足此操作', 403)
export function transact(db, execute) {
  db.exec('BEGIN IMMEDIATE')
  try { const result = execute(); db.exec('COMMIT'); return result }
  catch (e) { db.exec('ROLLBACK'); throw e }
}
export function version(row, revision) {
  if (!row || row.revision !== revision) fail('revision_conflict', '版本已变，请刷新后再操作', 409, row?.state)
}
const rights = { owner: ['view', 'edit', 'review', 'approve', 'manage', 'export'], drafter: ['view', 'edit'], reviewer: ['view', 'review'], approver: ['view', 'review', 'approve'], viewer: ['view'], exporter: ['view', 'export'] }
const guestRoles = { viewer: 'viewer', suggestor: 'reviewer', editor: 'drafter' }
const roleName = value => {
  if (!Object.hasOwn(rights, value) || value === 'owner') fail('unknown_role', '请选择已支持的文书角色')
  return value
}

function initGovernanceSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS document_members(document_id TEXT,principal TEXT,role TEXT,granted_by TEXT,revision INTEGER,revoked_at INTEGER,org TEXT,PRIMARY KEY(document_id,principal));
    CREATE TABLE IF NOT EXISTS document_shares(document_id TEXT,share_ref TEXT,role TEXT,revoked_at INTEGER,revision INTEGER,document_revision INTEGER,issuer TEXT,principal TEXT,case_id TEXT,PRIMARY KEY(document_id,share_ref));
    CREATE TABLE IF NOT EXISTS document_governance_log(id INTEGER PRIMARY KEY,document_id TEXT,actor TEXT,action TEXT,target TEXT,detail TEXT,acted_at INTEGER);
    CREATE TABLE IF NOT EXISTS doc_comments(
      id INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
      parent_comment_id INTEGER, resolved INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL, page INTEGER,
      section TEXT NOT NULL, anchor_text TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS doc_comment_lookup ON doc_comments(document_id,revision);
    CREATE INDEX IF NOT EXISTS document_log_lookup ON document_governance_log(document_id,acted_at DESC,id);
    CREATE TRIGGER IF NOT EXISTS doc_log_create AFTER INSERT ON documents BEGIN
      INSERT INTO document_governance_log(document_id,actor,action,target,acted_at)
        VALUES(NEW.id,'system','created',NEW.revision,CAST(unixepoch('subsec')*1000 AS INTEGER));
    END;
    CREATE TRIGGER IF NOT EXISTS doc_log_update AFTER UPDATE OF revision,title,deleted_at ON documents
      WHEN NEW.revision<>OLD.revision OR NEW.title<>OLD.title OR NEW.deleted_at<>OLD.deleted_at BEGIN
      INSERT INTO document_governance_log(document_id,actor,action,target,acted_at)
        VALUES(NEW.id,'system',CASE WHEN NEW.deleted_at<>OLD.deleted_at THEN CASE WHEN NEW.deleted_at='' THEN 'restored' ELSE 'trashed' END
        WHEN NEW.title<>OLD.title THEN 'renamed' ELSE 'updated' END,NEW.revision,CAST(unixepoch('subsec')*1000 AS INTEGER));
    END;
    CREATE TRIGGER IF NOT EXISTS doc_comments_purge AFTER DELETE ON documents BEGIN
      DELETE FROM doc_comments WHERE document_id=OLD.id;
    END;`)
}

function grantMemberOp(c, id, a, q) {
  return transact(c.db, () => {
    c.requireRole(id, a, 'manage')
    version(c.docs.getDocument(id), q.revision)
    if (!c.owner(id)) c.db.prepare("INSERT INTO document_members VALUES(?,?,'owner',?,1,NULL,?)").run(id, a.id, a.id, a.org)
    const changes = q.changes || [q]
    if (!Array.isArray(changes) || !changes.length || new Set(changes.map(v => v.principal)).size !== changes.length) fail('invalid_member', '成员不可重复')
    for (const item of changes) {
      const row = c.member(id, item.principal)
      const user = a.directory?.find(u => u.id === item.principal && !u.disabledAt && u.emailVerified !== false)
      if (!user || item.principal === a.id || row?.role === 'owner') fail('invalid_member', '只能授予本组织已核实的其他成员')
      if (row) version(row, item.memberRevision)
      const value = roleName(item.role)
      c.db.prepare(`INSERT INTO document_members VALUES(?,?,?,?,1,NULL,?) ON CONFLICT(document_id,principal)
        DO UPDATE SET role=excluded.role,granted_by=excluded.granted_by,revision=revision+1,revoked_at=NULL`).run(id, user.id, value, a.id, a.org)
      c.event(id, a, row ? 'update_role' : 'grant', user.id, { previous: row?.role, role: value, notification: 'not_sent' })
    }
    return { members: c.listMembers(id, a) }
  })
}

function shareOp(c, id, a, q, revoke = false, guest) {
  return transact(c.db, () => {
    c.requireRole(id, a, 'manage')
    version(c.docs.getDocument(id), q.revision)
    const row = c.db.prepare('SELECT * FROM document_shares WHERE document_id=? AND share_ref=?').get(id, q.shareRef)
    if (row) version(row, q.shareRevision)
    if (!q.shareRef || row?.revoked_at || revoke && !row || row && !revoke && !!row.principal !== !!guest) fail('share_invalid', '邀请引用不存在或已撤销')
    const role = revoke ? row.role : roleName(q.role)
    if (guest && (!guest.principalId || guestRoles[guest.role] !== role)) fail('share_role_mismatch', '分享角色须匹配访客授权', 403)
    if (!c.owner(id)) c.db.prepare("INSERT INTO document_members VALUES(?,?,'owner',?,1,NULL,?)").run(id, a.id, a.id, a.org)
    c.db.prepare(`INSERT INTO document_shares VALUES(?,?,?,?,1,?,?,?,?) ON CONFLICT(document_id,share_ref)
      DO UPDATE SET role=excluded.role,revoked_at=excluded.revoked_at,document_revision=excluded.document_revision,
        principal=excluded.principal,revision=revision+1`).run(id, q.shareRef, role, revoke ? Date.now() : null, q.revision, a.id, guest?.principalId || row?.principal || null, c.docs.getDocument(id).case_id)
    c.event(id, a, revoke ? 'share_revoke' : row ? 'share_role' : 'share_add', q.shareRef, { role })
    return { recorded: true }
  })
}

function basisOp(c, id, revision) {
  const d = c.docs.getDocument(id)
  if (!Number.isSafeInteger(revision) || revision < 1) fail('revision_required', '请选择来源版本')
  const row = revision === d.revision ? d : c.db.prepare('SELECT content FROM doc_versions WHERE document_id=? AND revision=?').get(id, revision)
  if (!row) fail('revision_missing', '指定版本不存在', 404)
  return { current: d, source: row }
}

function listCommentsOp(c, id, a, revision) {
  c.requireRole(id, a, 'view')
  const { current, source } = basisOp(c, id, revision)
  const rows = c.db.prepare('SELECT * FROM doc_comments WHERE document_id=? AND revision=? ORDER BY created_at,id').all(id, revision)
  const threads = [], parents = new Map()
  for (const row of rows) {
    const text = row.anchor_text, index = text ? source.content.indexOf(text) : -1
    row.located = current.revision === revision && index >= 0 && index === source.content.lastIndexOf(text)
    if (!row.parent_comment_id) { row.replies = []; parents.set(row.id, row); threads.push(row) }
  }
  for (const row of rows.filter(r => r.parent_comment_id)) {
    let parent = parents.get(row.parent_comment_id)
    if (!parent) { parent = { id: row.parent_comment_id, deleted: true, body: '原评论已删', revision, replies: [] }; parents.set(parent.id, parent); threads.push(parent) }
    parent.replies.push(row)
  }
  return threads
}

function changeCommentOp(c, id, a, q) {
  return transact(c.db, () => {
    c.requireRole(id, a, 'review')
    basisOp(c, id, q.revision)
    const op = q.action
    if (op !== 'add' && !Number.isSafeInteger(q.commentId)) fail('comment_required', '请选择评论')
    const parent = op === 'add' ? null : c.db.prepare('SELECT * FROM doc_comments WHERE document_id=? AND revision=? AND id=?').get(id, q.revision, q.commentId)
    if (op !== 'add' && !parent) fail('comment_missing', '本版本中没有该评论', 404)
    let commentId = parent?.id
    if (op === 'remove') {
      if (parent.author !== a.id && c.role(id, a) !== 'owner') denied()
      c.db.prepare('DELETE FROM doc_comments WHERE id=?').run(commentId)
    } else if (op === 'resolve') {
      if (parent.parent_comment_id || typeof q.resolved !== 'boolean') fail('invalid_resolution', '请选择评论主题与状态')
      c.db.prepare('UPDATE doc_comments SET resolved=? WHERE id=?').run(Number(q.resolved), commentId)
    } else if (op === 'add' || op === 'reply') {
      if (parent && (parent.parent_comment_id || parent.resolved)) fail('thread_closed', '请先重新打开评论主题', 409)
      const body = typeof q.body === 'string' ? q.body.trim() : ''
      if (!body || body.length > 10000) fail('comment_required', '评论须为 1 至 10000 字')
      const { page = null, section = '', anchor_text = '' } = parent || q
      if ((page !== null && (!Number.isSafeInteger(page) || page < 1)) || typeof section !== 'string' || typeof anchor_text !== 'string' || section.length > 500 || anchor_text.length > 4000) fail('invalid_anchor', '请核对页码、章节和原文')
      commentId = Number(c.db.prepare(`INSERT INTO doc_comments(document_id,revision,parent_comment_id,author,page,section,anchor_text,body,created_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(id, q.revision, parent?.id ?? null, a.id, page, section, anchor_text, body, Date.now()).lastInsertRowid)
    } else fail('unknown_comment_action', '未知评论操作')
    c.event(id, a, 'comment_' + op, String(commentId), { revision: q.revision })
    return { commentId }
  })
}

function revokeMemberOp(c, id, a, q) {
  return transact(c.db, () => {
    c.requireRole(id, a, 'manage')
    version(c.docs.getDocument(id), q.revision)
    const row = c.member(id, q.principal)
    if (!row || row.role === 'owner' || row.revoked_at !== null) denied()
    version(row, q.memberRevision)
    c.db.prepare('UPDATE document_members SET revision=revision+1,revoked_at=? WHERE document_id=? AND principal=?').run(Date.now(), id, q.principal)
    c.event(id, a, 'revoke', q.principal, { previous: row.role })
    return { revoked: true }
  })
}

function verifyShareOp(c, doc, grant) {
  const root = c.owner(doc.id)
  if (!root) return
  if (!grant || root.principal !== grant.issuer || root.org !== grant.org || doc.case_id !== grant.caseId) denied()
  if (grant.issuing === true) return
  const row = c.db.prepare('SELECT * FROM document_shares WHERE document_id=? AND share_ref=?').get(doc.id, grant.id)
  if (!row || row.revoked_at !== null || row.document_revision !== doc.revision || row.case_id !== doc.case_id || row.issuer !== grant.issuer ||
    !row.principal || row.principal !== grant.principalId || row.role !== guestRoles[grant.role] || !(grant.expiresAt > Date.now())) denied()
}

function unlockedOp(db, lockState, id) {
  if (lockState?.(id).locked) fail('document_locked', '文书已锁稿，请先按原流程解锁', 423)
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='approval_instances'").get()) {
    const doc = db.prepare('SELECT revision FROM documents WHERE id=?').get(id)
    const pending = doc && db.prepare("SELECT 1 FROM approval_instances WHERE document_id=? AND document_revision=? AND state='pending' LIMIT 1").get(id, doc.revision)
    if (pending) fail('approval_pending_locked', '文书审批中（pending 期禁写），请先取消或完成审批', 423, 'pending')
  }
}

export function createGovernanceService(db, docs, { lockState } = {}) {
  initGovernanceSchema(db)
  const member = (id, user) => db.prepare('SELECT * FROM document_members WHERE document_id=? AND principal=?').get(id, user)
  const owner = id => db.prepare("SELECT * FROM document_members WHERE document_id=? AND role='owner'").get(id)
  const role = (id, a) => {
    const row = member(id, a.id), root = owner(id)
    if (!root) return a.local || a.manager ? 'owner' : null
    return !row || row.revoked_at !== null || row.org !== a.org ? null : row.role
  }
  const requireRole = (id, a, action) => { const r = role(id, a); if (!rights[r]?.includes(action)) denied(); return r }
  const event = (id, a, action, target, detail = {}) => {
    db.prepare('INSERT INTO document_governance_log(document_id,actor,action,target,detail,acted_at) VALUES(?,?,?,?,?,?)').run(id, a.id, action, target, JSON.stringify(detail), Date.now())
  }
  const listMembers = (id, a) => {
    requireRole(id, a, 'view')
    const members = db.prepare('SELECT principal,role,revision,granted_by,revoked_at FROM document_members WHERE document_id=? AND revoked_at IS NULL').all(id)
    if (!members.length) members.push({ principal: a.id, role: 'owner', revision: 0 })
    return members
  }
  const c = { db, docs, member, owner, role, requireRole, event, listMembers }
  const grantMember = (id, a, q) => grantMemberOp(c, id, a, q)
  const comment = (id, a, q) => {
    requireRole(id, a, 'review'); version(docs.getDocument(id), q.revision)
    if (!q.comment?.trim()) fail('comment_required', '请输入评语')
    event(id, a, 'comment', id, { revision: q.revision, comment: q.comment }); return { recorded: true }
  }
  const activity = (id, limit) => db.prepare('SELECT id,actor,action,target,acted_at FROM document_governance_log WHERE document_id=? ORDER BY acted_at DESC,id ASC LIMIT ?').all(id, Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 30)))
  return {
    listComments: (id, a, rev) => listCommentsOp(c, id, a, rev), changeComment: (id, a, q) => changeCommentOp(c, id, a, q),
    activity, owner, role, member, requireRole, verifyShare: (doc, grant) => verifyShareOp(c, doc, grant),
    listMembers, grantMember, revokeMember: (id, a, q) => revokeMemberOp(c, id, a, q), updateRole: grantMember,
    share: (id, a, q, rev, guest) => shareOp(c, id, a, q, rev, guest), event, comment, unlocked: id => unlockedOp(db, lockState, id),
  }
}

async function authorizeOp(m, id, action, signal, options = {}) {
  const source = m.deliveryRoot(id)
  if (source && m.service.owner(source)) {
    if (options.derived) denied()
    await authorizeOp(m, source, action, signal, { ...options, derived: true })
  }
  const document = m.docs.getDocument(id)
  let a = { id: 'local', org: 'local', local: true, manager: true, basis: 'local_single_user' }
  if (m.team()) {
    const headers = m.ctx.connection.requestHeaders?.()
    if (!document.case_id || !new Headers(headers).get('cookie')) denied()
    const call = (path, body) => m.businessRequest('/v1/dsh/plugin-api/api/juscite-' + path, body, headers, signal)
    const directory = 'workspace/team/'
    try {
      const prefs = await call(directory + 'prefs')
      if (!prefs.ok || !prefs.principalId || !prefs.organizationId) denied()
      const manager = !m.service.owner(id) || action === 'manage'
      const check = await call('cases/access/check', { resourceType: 'case', resourceId: document.case_id, action: manager ? 'manage' : action === 'approve' ? 'review' : action })
      if (check.allowed !== true || check.caseId !== document.case_id) denied()
      a = { id: prefs.principalId, org: prefs.organizationId, manager, basis: 'team', call }
      if (options.directory) a.directory = (await call(directory + 'members')).members
      if (options.exporting) {
        const clearance = await call('cases/access/check', { resourceType: 'case', resourceId: document.case_id, action: 'export' })
        if (!clearance.allowed || clearance.caseId !== document.case_id) denied()
      }
    } catch { signal?.throwIfAborted(); denied() }
  }
  signal?.throwIfAborted()
  const current = m.docs.getDocument(id)
  version(current, document.revision)
  if (current.case_id !== document.case_id) denied()
  m.service.requireRole(id, a, action)
  return a
}

const PROTECTED_DOC_PATHS = ['/documents/versions', '/documents/attachment', '/documents/restore-version', '/documents/delete',
  '/documents/renditions', '/documents/pdf-export', '/documents/docx-pdf', '/documents/word-to-markdown', '/documents/format-normalize']
const EXPORT_PATHS = ['/documents/attachment', '/documents/renditions', '/documents/pdf-export', '/documents/docx-pdf',
  '/documents/word-to-markdown', '/review-deliveries/send', '/review-deliveries/register', '/review-deliveries/compliance-manifest']

async function protectOp(m, path, req) {
  if (!m.db.prepare('SELECT 1 FROM document_members LIMIT 1').get()) return
  const delivery = path.startsWith('/review-deliveries')
  if ((!delivery && !path.startsWith('/docx/') && !PROTECTED_DOC_PATHS.includes(path)) || path === '/docx/import') return
  const get = req.method !== 'POST'
  const data = get ? Object.fromEntries(new URL(req.url).searchParams) : await req.clone().json()
  const ids = new Set([data.documentId, data.document_id, data.review_id, data.reviewId, data.id].filter(x => typeof x === 'string' && x))
  if (get) for (const [k, v] of new URL(req.url).searchParams) if (['documentId', 'document_id', 'review_id', 'reviewId', 'id'].includes(k)) ids.add(v)
  if (delivery) {
    const entry = data.id ?? data.delivery_id
    if (entry) {
      const row = m.db.prepare('SELECT review_id,document_id FROM review_deliveries WHERE id=?').get(entry)
      if (row) { ids.add(row.review_id); if (row.document_id) ids.add(row.document_id) }
    }
    if (path === '/review-deliveries' && !(data.review_id ?? data.reviewId ?? '').trim()) fail('document_required', '请按文书读取交付记录')
  }
  const action = EXPORT_PATHS.includes(path) ? 'export' : get ? 'view' : 'edit'
  for (const id of ids) if (m.managed(id)) {
    await m.authorize(id, action, req.signal)
    if (!get && !delivery && action === 'edit') m.service.unlocked(id)
  }
}

export function mountGovernance(ctx, { db, docs, apiRoute, businessRequest, lockState }) {
  const service = createGovernanceService(db, docs, { lockState })
  const team = () => process.env.JUSCITE_TEAM_MODE === '1'
  const deliveryRoot = id => db.prepare("SELECT review_id FROM review_deliveries WHERE document_id=? AND document_id<>'' AND document_id<>review_id").get(id)?.review_id
  const managed = id => !!(service.owner(id) || service.owner(deliveryRoot(id) || ''))
  const m = { ctx, db, docs, service, businessRequest, team, deliveryRoot, managed }
  const authorize = (id, action, signal, options) => authorizeOp(m, id, action, signal, options)
  m.authorize = authorize
  const route = (path, methods, action, body, options) => apiRoute(path, methods, async request => {
    const get = request.method === 'GET'
    const q = get ? Object.fromEntries(new URL(request.url).searchParams) : await request.json()
    if (!q.documentId) fail('document_required', '请选择文书')
    if (q.subjectType && q.subjectType !== 'document') fail(['drive_file', 'workspace'].includes(q.subjectType) ? 'subject_acl_unavailable' : 'invalid_subject', '仅已授权文书可复核')
    const perm = typeof action === 'function' ? action(q, get) : action
    const a = await authorize(q.documentId, perm, request.signal, typeof options === 'function' ? options(q, get) : options)
    return Response.json({ ok: true, ...(await body(q.documentId, a, q, get)) }, { headers: { 'cache-control': 'no-store' } })
  })
  const base = '/governance/'
  route(base + 'members', ['GET'], 'view', (id, a) => {
    const manager = service.role(id, a) === 'owner'
    const shares = manager ? db.prepare('SELECT * FROM document_shares WHERE document_id=?').all(id) : []
    const revoked = manager ? db.prepare('SELECT principal,revision FROM document_members WHERE document_id=? AND revoked_at IS NOT NULL').all(id) : []
    return { role: service.role(id, a), principal: a.id, basis: a.basis, members: service.listMembers(id, a), shares, revoked }
  })
  route(base + 'members/grant', ['POST'], q => q.action === 'comment' ? 'review' : 'manage', async (id, a, q) => {
    if (q.action === 'comment') return service.comment(id, a, q)
    if (q.shareRef) {
      if (!a.call) denied()
      const guest = q.guest && (await a.call('workspace/team/guest')).grants.find(g => g.id === q.shareRef && g.resourceId === id && g.kind === 'document' && ['pending', 'accepted'].includes(g.status) && g.expiresAt > Date.now())
      if (q.guest ? !guest : !(await a.call('workspace/team/invites')).invites.some(i => i.id === q.shareRef && i.status === 'pending')) fail('share_invalid', '请选择仍有效的本件访客授权或团队邀请引用')
      return service.share(id, a, q, false, guest)
    }
    return service.grantMember(id, a, q)
  }, q => ({ directory: q.action !== 'comment' && !q.shareRef, exporting: !!q.shareRef }))
  route(base + 'members/revoke', ['POST'], 'manage', (id, a, q) => q.shareRef ? service.share(id, a, q, true) : service.revokeMember(id, a, q))
  route(base + 'log', ['GET'], 'view', (id, a) => ({ events: db.prepare('SELECT * FROM document_governance_log WHERE document_id=? ORDER BY id DESC').all(id).filter(row => service.role(id, a) === 'owner' || row.action === 'comment') }))
  return { ...service, authorize, route, team, managed, protect: (path, req) => protectOp(m, path, req) }
}
