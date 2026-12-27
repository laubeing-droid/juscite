/**
 * P14-W06 (A0519 / G016): Multi-provider OAuth/OIDC SSO & social identity linking.
 *
 * Adapted from docassemble auth providers (MIT) and LegalRules social_auth (MIT) to Node.js ESM
 * + node:sqlite + global fetch. All state/code/session tokens stored as SHA-256 hashes; PKCE S256
 * enforced; caller-supplied endpoints rejected; client secrets stored solely in ctx.keychain.
 */
import { join, resolve } from 'node:path'
import { trimStr } from './lib/shared.js'
import { openSqlite } from './infra/common.js'
import { STRICT_HEADERS, noStoreJson, runTx } from './infra/auth/utils.js'
import { ALLOWED_RETURN_PREFIXES, PROVIDERS, PROVIDER_IDS, SSO_SCHEMA_SQL, SsoError, ssoFail, validateReturnTarget } from './infra/auth/sso-providers.js'
import * as flows from './infra/auth/sso-flows.js'
import * as sess from './infra/auth/sso-sessions.js'

export { PROVIDERS, PROVIDER_IDS, SsoError, validateReturnTarget }

const PREFIX = '/api/juscite-workspace/sso/'

export function createSsoService({
  dbFile, dataDir, keychain, config = {}, issueGuestToken, verifyGuestToken,
  fetchFn = globalThis.fetch, now = Date.now, allowedReturnPrefixes = ALLOWED_RETURN_PREFIXES, callbackBaseUrl = 'http://127.0.0.1:8899',
} = {}) {
  const targetDb = dbFile || (dataDir ? join(resolve(dataDir), 'modules', 'team-access.sqlite') : '')
  if (!targetDb) throw new Error('sso_db_file_required')
  const db = openSqlite(targetDb, { foreignKeys: false, busyTimeout: 4000 })
  db.exec(SSO_SCHEMA_SQL)
  db.exec('DELETE FROM sso_states; DELETE FROM sso_completion_codes;')
  const s = {
    db, keychain, config, issueGuestToken, verifyGuestToken, fetchFn, now,
    allowedReturnPrefixes, callbackBaseUrl, closed: false, discoveryCache: new Map(),
    assertOpen: () => { if (s.closed) ssoFail('sso_service_closed', 503) },
    get: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
    run: (sql, ...args) => db.prepare(sql).run(...args),
    tx: (fn) => runTx(db, fn),
  }
  return {
    providers: PROVIDERS,
    providerIds: PROVIDER_IDS,
    listConfigs: () => flows.listConfigs(s),
    readProviderConfig: (provider) => flows.readProviderConfig(s, provider),
    saveProviderConfig: (provider, patch) => flows.saveProviderConfig(s, provider, patch),
    authorize: (provider, params) => flows.authorizeFlow(s, provider, params),
    callback: (provider, params) => flows.callbackFlow(s, provider, params),
    sweepStates: (ts) => flows.sweepStates(s, ts),
    cancelState: (state) => flows.cancelState(s, state),
    linkIdentity: (principalId, identity) => sess.linkIdentity(s, principalId, identity),
    unlinkIdentity: (principalId, identity) => sess.unlinkIdentity(s, principalId, identity),
    listIdentities: (principalId) => sess.listIdentities(s, principalId),
    loginByIdentity: (identity, opts) => sess.loginByIdentity(s, identity, opts),
    exchangeCompletionCode: (code) => sess.exchangeCompletionCode(s, code),
    issueExternalSession: (opts) => sess.issueExternalSession(s, opts),
    verifyExternalSession: (token, opts) => sess.verifyExternalSession(s, token, opts),
    revokePrincipalSessions: (principalId) => sess.revokePrincipalSessions(s, principalId),
    publicHandler: (request) => flows.ssoPublicHandler(s, request),
    errorResponse: sess.ssoErrorResponse,
    close() { s.closed = true; db.close() },
  }
}

export function mountSsoRoutes(ctx, options = {}) {
  const service = options.service || createSsoService(options)
  const ok = (body) => noStoreJson(body, 200, STRICT_HEADERS)
  const bodyOf = async (req) => (await req.json()) ?? {}
  const routes = [
    ['config', ['GET', 'POST'], async (req) => {
      if (req.method === 'GET') return { ok: true, ...(await service.listConfigs()) }
      const b = await bodyOf(req)
      return { ok: true, provider: await service.saveProviderConfig(trimStr(b.provider), b) }
    }],
    ['authorize', ['GET'], async (req) => {
      const q = new URL(req.url).searchParams
      return service.authorize(trimStr(q.get('provider')), Object.fromEntries(q))
    }],
    ['callback', ['POST'], async (req) => {
      const q = new URL(req.url).searchParams, b = await bodyOf(req)
      return service.callback(trimStr(b.provider || q.get('provider')), { ...Object.fromEntries(q), ...b })
    }],
    ['exchange', ['POST'], async (req) => service.exchangeCompletionCode((await bodyOf(req)).code)],
    ['link', ['POST'], async (req) => { const b = await bodyOf(req); return service.linkIdentity(b.principalId, b.identity || b) }],
    ['unlink', ['POST'], async (req) => { const b = await bodyOf(req); return service.unlinkIdentity(b.principalId, b.identity || b) }],
    ['identities', ['GET'], (req) => ({ ok: true, ...service.listIdentities(new URL(req.url).searchParams.get('principalId') || '') })],
    ['cancel', ['POST'], async (req) => ({ ok: true, ...service.cancelState((await bodyOf(req)).state) })],
    ['session/verify', ['POST'], async (req) => {
      const b = await bodyOf(req)
      return service.verifyExternalSession(b.sessionToken || b.token, { resourceKind: trimStr(b.resourceKind), resourceId: trimStr(b.resourceId) })
    }],
  ]
  for (const [suffix, methods, handler] of routes) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: PREFIX + suffix, methods, requestBody: 'buffered',
      async fetch(request) {
        try { return ok(await handler(request)) }
        catch (error) { return service.errorResponse(error) }
      },
    }))
  }
  if (!options.service) ctx.effect(() => () => service.close())
  return service
}
