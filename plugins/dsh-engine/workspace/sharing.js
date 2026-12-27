import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { keyDigest } from './api-keys.js'
import { mountTeamEndpoints } from './team-access.js'
import { guestPage } from './client/guest-page.js'
import { createShareDownloadService } from './share-download.js'
import { STRICT_HEADERS, opaqueToken } from './infra/auth/utils.js'
import { createGuestAccessService, createPrivateContentService } from './infra/auth/sharing-guest.js'

export { createGuestAccessService, createPrivateContentService }

const SHARING_SCHEMA = `
  CREATE TABLE IF NOT EXISTS invite_scopes(inviteId TEXT PRIMARY KEY,kind TEXT,resourceId TEXT,role TEXT);
  CREATE TABLE IF NOT EXISTS team_applications(id TEXT PRIMARY KEY,emailNorm TEXT,displayName TEXT,account TEXT,message TEXT,
    kind TEXT,resourceId TEXT,status TEXT,createdAt INTEGER,principalId TEXT,decidedBy TEXT,decidedAt INTEGER);
  CREATE UNIQUE INDEX IF NOT EXISTS one_application ON team_applications(emailNorm) WHERE status='pending';`

const PUBLIC_HEADERS = Object.freeze({ ...STRICT_HEADERS, 'x-content-type-options': 'nosniff' })
const MATERIAL_PATHS = new Set(['/share/material-link', '/share/material-link/files', '/share/material-link/info', '/share/material-link/result-file'])

const assertManager = (fail, actor) => { if (!['owner', 'admin'].includes(actor.role)) fail('team_forbidden', 403) }

function viewInvitation(p, { input, prefs }) {
  const row = p.get('SELECT * FROM invites WHERE tokenHash=?', keyDigest(p.required(input.token)))
  if (!row || row.emailNorm !== p.emailOf(input.email) || (input.inviteId !== undefined && input.inviteId !== row.id)) p.fail('invite_invalid', 403)
  if (row.status === 'revoked') p.fail('invite_revoked', 403)
  if (row.expiresAt <= Date.now()) p.fail('invite_expired', 403)
  if (!['pending', 'accepted'].includes(row.status)) p.fail('invite_invalid', 403)
  return { organizationId: prefs.organizationId, inviteId: row.id, status: row.status, role: row.role, expiresAt: row.expiresAt }
}

function declineInvitation(p, args) {
  const invite = viewInvitation(p, args)
  if (invite.status !== 'pending') p.fail('invite_invalid', 403)
  p.run("UPDATE invites SET status='declined' WHERE id=?", invite.inviteId)
  p.audit({ id: null }, 'invite.decline', {}, null, { id: invite.inviteId })
  return { status: 'declined' }
}

function handleRequestAccess(p, { input, actor, account, write }) {
  p.schema(SHARING_SCHEMA)
  if (!write) {
    assertManager(p.fail, actor)
    return { requests: p.all("SELECT id,emailNorm,displayName,message,kind,resourceId,createdAt,0 AS emailVerified FROM team_applications WHERE status='pending' ORDER BY createdAt") }
  }
  const email = p.emailOf(input.email)
  if (p.get("SELECT 1 FROM principals WHERE emailNorm=? UNION SELECT 1 FROM team_applications WHERE emailNorm=? AND status='pending'", email, email)) p.fail('team_request_conflict', 409)
  const id = randomUUID(), kind = input.resourceKind ? p.required(input.resourceKind) : null
  p.run("INSERT INTO team_applications VALUES(?,?,?,?,?,?,?,'pending',?,NULL,NULL,NULL)", id, email, p.required(input.displayName),
    JSON.stringify(account), input.message ? p.required(input.message, 500) : '', kind, kind ? p.required(input.resourceId) : null, Date.now())
  p.audit({ id: account.id }, 'application.pending', {}, null, { id })
  return { id, status: 'pending', emailVerified: false }
}

function reviewRequest(p, { input, actor, session }) {
  assertManager(p.fail, actor)
  p.schema(SHARING_SCHEMA)
  const req = p.get("SELECT * FROM team_applications WHERE id=? AND status='pending'", p.required(input.id))
  if (!req) p.fail('team_request_closed', 409)
  const status = input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : p.fail('team_action_invalid')
  let principalId = null
  if (status === 'approved') {
    if (input.confirmUnverified !== true || !session.stepUp) p.fail('team_verification_required', 403)
    const role = input.role ?? 'member'
    if (role !== 'member' && !(role === 'admin' && actor.role === 'owner')) p.fail('team_forbidden', 403)
    const account = JSON.parse(req.account)
    principalId = p.register(account.id, req.displayName, req.emailNorm, role, account).id
    if (req.kind) p.grant(actor, p.resource(req), principalId, 'viewer')
    p.run("UPDATE invites SET status='revoked' WHERE emailNorm=? AND status='pending'", req.emailNorm)
  }
  p.run('UPDATE team_applications SET status=?,principalId=?,decidedBy=?,decidedAt=?,account=NULL WHERE id=?', status, principalId, actor.id, Date.now(), req.id)
  p.audit(actor, 'application.' + status, {}, null, { id: req.id, principalId })
  return { status, principalId }
}

function shareObject(p, { input, actor, write }) {
  p.schema(SHARING_SCHEMA)
  const row = p.resource(input)
  if (!p.allowed(actor, 'manage', row)) p.fail('team_not_found', 404)
  if (!write) return { shares: p.all('SELECT * FROM resource_acls WHERE kind=? AND resourceId=?', row.caseId ? 'case' : row.kind, row.caseId || row.resourceId) }
  const target = p.required(input.principalIdOrEmail ?? input.principalId ?? input.email, 254)
  const principalId = target.includes('@')
    ? p.get('SELECT id FROM principals WHERE emailNorm=? AND disabledAt IS NULL AND id NOT IN (SELECT principalId FROM team_applications WHERE principalId IS NOT NULL)', p.emailOf(target))?.id
    : p.member(target).id
  if (!principalId) return { status: 'pending_invitation' }
  if (input.action === 'revoke') return p.grant(actor, row, principalId, null)
  if (!['viewer', 'editor', 'owner'].includes(input.role)) p.fail('team_role_invalid')
  return p.grant(actor, row, principalId, input.role)
}

export function createSharingService(p) {
  return {
    'sharing/invites/view': (args) => viewInvitation(p, args),
    'sharing/invites/decline': (args) => declineInvitation(p, args),
    'sharing/invites/by-id/decline': (args) => declineInvitation(p, args),
    'sharing/requests': (args) => handleRequestAccess(p, args),
    'sharing/requests/review': (args) => reviewRequest(p, args),
    'sharing/shares': (args) => shareObject(p, args),
    'scope-invite'({ actor, id, scope }) {
      p.schema(SHARING_SCHEMA)
      const row = p.resource(scope)
      if (row.caseId || !p.allowed(actor, 'manage', row) || !['viewer', 'editor'].includes(scope.role)) p.fail('team_scope_invalid', 403)
      p.run('INSERT INTO invite_scopes VALUES(?,?,?,?)', id, row.kind, row.resourceId, scope.role)
    },
    'invite-scope'({ invite, issuer, joined }) {
      p.schema(SHARING_SCHEMA)
      const row = p.get('SELECT * FROM invite_scopes WHERE inviteId=?', invite.id)
      if (row) p.grant(issuer, p.resource(row), joined.id, row.role)
    },
    'sharing/invites/draft'({ actor, input, prefs }) {
      assertManager(p.fail, actor)
      const row = p.get("SELECT * FROM invites WHERE id=? AND status='pending' AND expiresAt>?", p.required(input.inviteId), Date.now())
      if (!row || actor.id !== prefs.localAccount) p.fail('team_forbidden', 403)
      return { delivery: 'manual_pending', to: row.emailNorm, accountId: p.required(input.accountId) }
    },
  }
}

export function mountSharingRoutes(ctx, team, access, loopback) {
  team.extend(createSharingService)
  const reads = ['invites', 'requests', 'shares']
  const routes = Object.fromEntries([...reads, 'invites/accept', 'invites/view', 'invites/decline', 'invites/by-id/accept',
    'invites/by-id/decline', 'invites/resend', 'invites/revoke', 'invites/draft', 'requests/review']
    .map((key) => ['sharing/' + key, reads.includes(key) ? ['GET', 'POST'] : ['POST']]))
  mountTeamEndpoints(ctx, team, access, routes, async (route, result, request) => {
    if (route !== 'sharing/invites/draft') return
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)])
    try {
      const response = await loopback('/v1/dsh/plugin-api/api/juscite-cases/mail/drafts/save', {
        method: 'POST', signal, requestHeaders: request.headers,
        body: { account_id: result.accountId, to: result.to, cc: '', bcc: '', subject: '团队邀请', text: '请通过约定的安全渠道领取一次性邀请材料。' },
      })
      result.delivery = (response?.message?.status ?? response?.data?.message?.status) === 'draft' ? 'queued' : 'failed'
    } catch {
      result.delivery = 'failed'
      result.reason = signal.aborted ? 'timeout' : 'draft_unavailable'
    }
  })
}

async function handlePublicShareRequest(e, request) {
  const { pathname: path } = new URL(request.url)
  const token = request.headers.get('x-share-token')
  const json = (value) => Response.json(value, { headers: PUBLIC_HEADERS })
  const unavailable = (status) => Response.json({ ok: false, code: 'share_unavailable' }, { status, headers: PUBLIC_HEADERS })
  try {
    if (path === '/oauth2/callback' && request.method === 'GET' && e.oauthCallbackHandler) return await e.oauthCallbackHandler(request)
    if (!e.enabled()) return unavailable(404)
    if (e.ssoPublicHandler && (path === '/sso/authorize' || path === '/sso/callback')) return await e.ssoPublicHandler(request)
    if (e.otpPublicHandler && (path === '/otp/request' || path === '/otp/verify')) return await e.otpPublicHandler(request)
    if (MATERIAL_PATHS.has(path)) return await e.intake.publicHandler(request)
    if (request.method === 'GET') {
      if (path === '/share/guest') {
        const nonce = opaqueToken(32)
        return new Response(guestPage(nonce), { headers: { ...PUBLIC_HEADERS, 'content-type': 'text/html; charset=utf-8',
          'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'` } })
      }
      if (path === '/share/guest/events') return e.getGuest().events(token)
      if (/^\/share\/download\/[A-Za-z0-9_-]{43}$/.test(path)) {
        const { copy, fileName } = e.downloads().verify(path.slice('/share/download/'.length))
        return new Response(copy, { headers: { ...PUBLIC_HEADERS, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${fileName}"` } })
      }
    } else if (request.method === 'POST') {
      if (path === '/share/guest/exchange') return json(e.getGuest().exchange(token))
      if (path === '/share/guest/read' || path === '/share/guest/write') return json(await e.getGuest().operate(token, await request.json(), path.endsWith('/write'), request.signal))
    }
    return unavailable(404)
  } catch (error) {
    const status = error.status || error.workspaceStatus || (error instanceof SyntaxError ? 400 : 503)
    const code = /^share_[a-z_]+$/.test(error.message) ? error.message : 'share_unavailable'
    return Response.json({ ok: false, code }, { status, headers: PUBLIC_HEADERS })
  }
}

export function mountExchange(ctx, { team, access, privacyService, intake, dataDir, resolveInside, oauthCallbackHandler, ssoPublicHandler, otpPublicHandler }) {
  const enabled = () => process.env.JUSCITE_SHARING_ENABLED === '1' && Boolean(team.config())
  let download, guest
  const downloads = () => (download ??= createShareDownloadService({
    dbFile: join(dataDir, 'modules', 'share-downloads.sqlite'),
    readCopy: (id, actor) => privacyService.reviewedCopy(id, actor),
    canRedeem: (actor) => team.role(actor) === 'owner',
  }))
  ctx.effect(() => () => download?.close())
  team.extend((ports) => {
    const options = {
      threadRead: ctx.threadRead, resolveInside, dataDir, enabled,
      organization: () => team.config().organizationId,
      readCaseRow: (actor, id, purpose) => ctx.connection.shareCase({ principalId: actor.id, organizationId: team.config().organizationId }, id, purpose),
      documents: () => ctx.connection.sharedDocuments() ?? ports.fail('share_docs_unavailable', 503),
    }
    guest = createGuestAccessService(ports, options)
    return {
      'withdraw-downloads': (actor) => downloads().withdraw(actor),
      guest: guest.ownerRoute,
      private: createPrivateContentService(ports, options),
      snapshot: guest.snapshot,
      'share-download': ({ actor, input, write, session }) => {
        if (actor.role !== 'owner') ports.fail('team_forbidden', 403)
        if (!write) return { enabled: enabled(), items: downloads().list(actor.id) }
        if (!session.stepUp) ports.fail('access_step_up_required', 403)
        if (input.action === 'revoke') return downloads().revoke(actor.id, input.id)
        if (!enabled()) ports.fail('share_local_only', 409)
        if (input.action === 'preview') return downloads().preview(actor.id, input.fileFid)
        if (input.action === 'issue') return downloads().issue(actor.id, input)
        ports.fail('share_action_denied', 403)
      },
    }
  })
  mountTeamEndpoints(ctx, team, access, { guest: ['GET', 'POST'], private: ['GET', 'POST'], snapshot: ['POST'], 'share-download': ['GET', 'POST'] })
  if (process.env.JUSCITE_SHARING_ENABLED !== '1' && !oauthCallbackHandler) return
  const exchangeCtx = { enabled, downloads, getGuest: () => guest, intake, oauthCallbackHandler, ssoPublicHandler, otpPublicHandler }
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/share-public', methods: ['GET', 'POST'], requestBody: 'buffered',
    fetch: (request) => handlePublicShareRequest(exchangeCtx, request),
  }))
}
