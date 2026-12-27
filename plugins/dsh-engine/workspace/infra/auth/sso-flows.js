import { nowIso, sha256Hex, trimStr } from '../../lib/shared.js'
import { sha256B64u, timingSafeStrEqual } from '../common.js'
import { STRICT_HEADERS, noStoreJson, opaqueToken } from './utils.js'
import {
  PROVIDERS, PROVIDER_IDS, VALID_RESOURCE_KINDS,
  buildAbsoluteUrl, deriveProviderState, extractIdentityFields,
  hasForbiddenOverrideParams, isAbortOrTimeout, normalizeIssuer,
  scrubSecrets, ssoFail, validateEndpointUrl, validateReturnTarget, verifyJwtWithJwks,
} from './sso-providers.js'
import { loginByIdentity, ssoErrorResponse } from './sso-sessions.js'

const STATE_TTL_MS = 10 * 60_000
const OUTBOUND_TIMEOUT_MS = 15_000
const SECRET_PREFIX = 'workspace.sso.'

const secretKey = (provider) => SECRET_PREFIX + provider

function getInitialProviderConfig(s, provider) {
  const map = s.config?.providers || s.config?.provider || s.config || {}
  return map && typeof map[provider] === 'object' && !Array.isArray(map[provider]) ? map[provider] : {}
}

export function readProviderConfig(s, provider) {
  s.assertOpen()
  const spec = PROVIDERS[provider]
  if (!spec) ssoFail('sso_provider_unknown', 404)
  const row = s.get('SELECT configJson FROM sso_configs WHERE provider = ?', provider)
  const merged = { ...getInitialProviderConfig(s, provider), ...(row ? JSON.parse(row.configJson) : {}) }
  const domain = trimStr(merged.domain), realm = trimStr(merged.realm)
  const proto = trimStr(merged.protocol) || 'https://'
  const protoPrefix = proto.endsWith('://') ? proto : proto + '://'
  const domainBase = domain ? (/^https?:\/\//.test(domain) ? domain : protoPrefix + domain) : ''
  const issuer = normalizeIssuer(merged.issuer || domainBase || (spec.deprecatedDefault ? '' : spec.defaultIssuer))
  const deriveUrl = (field, path) => trimStr(merged[field]) || (path && issuer && !spec.deprecatedDefault ? buildAbsoluteUrl(issuer, path, realm) : '')
  const defaultRedirect = `${trimStr(merged.callbackBaseUrl || s.callbackBaseUrl).replace(/\/+$/, '')}/sso/callback?provider=${encodeURIComponent(provider)}`
  return {
    provider, enabled: merged.enabled === true, clientId: trimStr(merged.clientId || merged.client_id),
    issuer, domain, realm, audience: trimStr(merged.audience), scope: trimStr(merged.scope) || spec.scope,
    authorizeUrl: deriveUrl('authorizeUrl', spec.authorizePath),
    tokenUrl: deriveUrl('tokenUrl', spec.tokenPath),
    userinfoUrl: deriveUrl('userinfoUrl', spec.userinfoPath),
    jwksUri: trimStr(merged.jwksUri) || (spec.jwksPath && issuer ? buildAbsoluteUrl(issuer, spec.jwksPath, realm) : ''),
    jwks: merged.jwks || null,
    redirectUri: trimStr(merged.redirectUri || merged.redirect_uri) || defaultRedirect,
    requireVerifiedEmail: merged.requireVerifiedEmail === true,
    useIdToken: merged.useIdToken === true || Boolean(merged.jwks),
    allowedReturnPrefixes: Array.isArray(merged.allowedReturnPrefixes) ? merged.allowedReturnPrefixes : s.allowedReturnPrefixes,
  }
}

async function hasProviderSecret(s, provider) {
  if (!s.keychain || typeof s.keychain.get !== 'function') return false
  try { return Boolean(await s.keychain.get(secretKey(provider))) } catch { return false }
}

async function describeProvider(s, provider) {
  const spec = PROVIDERS[provider], cfg = readProviderConfig(s, provider), hasSecret = await hasProviderSecret(s, provider)
  return {
    provider: spec.id, label: spec.label, kind: spec.kind, optional: spec.optional,
    contract: spec.contract || 'oauth2_oidc', deprecatedDefault: Boolean(spec.deprecatedDefault), note: spec.note || '',
    status: deriveProviderState(spec, cfg, hasSecret), enabled: cfg.enabled, clientId: cfg.clientId,
    issuer: cfg.issuer, domain: cfg.domain, realm: cfg.realm, redirectUri: cfg.redirectUri, callbackUrl: cfg.redirectUri,
    authorizeUrl: cfg.authorizeUrl, tokenUrl: cfg.tokenUrl, userinfoUrl: cfg.userinfoUrl, scope: cfg.scope, hasSecret,
  }
}

export async function saveProviderConfig(s, provider, patch = {}) {
  s.assertOpen()
  if (!PROVIDERS[provider]) ssoFail('sso_provider_unknown', 404)
  const cur = readProviderConfig(s, provider)
  const optStr = (k, alt) => (patch[k] !== undefined ? trimStr(patch[k]) : (alt && patch[alt] !== undefined ? trimStr(patch[alt]) : cur[k]))
  const optUrl = (k) => (patch[k] !== undefined ? validateEndpointUrl(patch[k], k) : cur[k])
  const next = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    clientId: optStr('clientId', 'client_id'),
    issuer: patch.issuer !== undefined ? normalizeIssuer(validateEndpointUrl(patch.issuer, 'issuer')) : cur.issuer,
    domain: optStr('domain'), realm: optStr('realm'), audience: optStr('audience'), scope: optStr('scope'),
    authorizeUrl: optUrl('authorizeUrl'), tokenUrl: optUrl('tokenUrl'), userinfoUrl: optUrl('userinfoUrl'), jwksUri: optUrl('jwksUri'),
    redirectUri: optStr('redirectUri', 'redirect_uri'),
    requireVerifiedEmail: patch.requireVerifiedEmail !== undefined ? Boolean(patch.requireVerifiedEmail) : cur.requireVerifiedEmail,
    useIdToken: patch.useIdToken !== undefined ? Boolean(patch.useIdToken) : cur.useIdToken,
  }
  const secretVal = patch.clientSecret ?? patch.client_secret ?? patch.secret
  if (typeof secretVal === 'string' && secretVal !== '') {
    if (!s.keychain || typeof s.keychain.set !== 'function') ssoFail('sso_keychain_unavailable', 503)
    await s.keychain.set(secretKey(provider), secretVal)
  }
  s.run(
    'INSERT INTO sso_configs(provider, configJson, updatedAt) VALUES(?, ?, ?) ON CONFLICT(provider) DO UPDATE SET configJson = excluded.configJson, updatedAt = excluded.updatedAt',
    provider, JSON.stringify(next), nowIso(s.now),
  )
  s.discoveryCache.delete(provider)
  return describeProvider(s, provider)
}

export async function listConfigs(s) {
  s.assertOpen()
  const providers = []
  for (const id of PROVIDER_IDS) providers.push(await describeProvider(s, id))
  return { providers }
}

async function fetchJsonWithTimeout(s, url, init = {}, secrets = []) {
  const target = validateEndpointUrl(url, 'endpoint')
  if (!target) ssoFail('sso_config_invalid', 400)
  let response, body
  try { response = await s.fetchFn(target, { ...init, signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS), redirect: 'error' }) }
  catch (error) {
    if (isAbortOrTimeout(error)) ssoFail('sso_timeout', 504)
    ssoFail('sso_login_failed', 502, { detail: scrubSecrets(error?.message, secrets) })
  }
  try { body = await response.json() } catch { ssoFail('sso_login_failed', 502, { status: response.status }) }
  if (!response.ok) ssoFail('sso_login_failed', 401, { status: response.status, detail: scrubSecrets(body?.error_description || body?.error || body?.message || '', secrets) })
  return body
}

async function resolveEndpoints(s, provider, cfg) {
  const spec = PROVIDERS[provider]
  if (cfg.authorizeUrl && cfg.tokenUrl && cfg.userinfoUrl) {
    return { issuer: cfg.issuer, authorizeUrl: cfg.authorizeUrl, tokenUrl: cfg.tokenUrl, userinfoUrl: cfg.userinfoUrl, jwksUri: cfg.jwksUri }
  }
  if (spec.needsDiscovery && cfg.issuer) {
    const cached = s.discoveryCache.get(provider)
    if (cached && cached.issuer === cfg.issuer) return cached
    const doc = await fetchJsonWithTimeout(s, normalizeIssuer(cfg.issuer) + '/.well-known/openid-configuration', { method: 'GET' })
    if (doc.issuer && normalizeIssuer(doc.issuer) !== normalizeIssuer(cfg.issuer)) ssoFail('sso_issuer_mismatch', 401)
    const resolved = {
      issuer: normalizeIssuer(doc.issuer || cfg.issuer),
      authorizeUrl: cfg.authorizeUrl || trimStr(doc.authorization_endpoint),
      tokenUrl: cfg.tokenUrl || trimStr(doc.token_endpoint),
      userinfoUrl: cfg.userinfoUrl || trimStr(doc.userinfo_endpoint),
      jwksUri: cfg.jwksUri || trimStr(doc.jwks_uri),
    }
    s.discoveryCache.set(provider, resolved)
    return resolved
  }
  ssoFail('sso_provider_unconfigured', 503, { provider })
}

export function sweepStates(s, ts = s.now()) {
  s.assertOpen()
  const info = s.run('DELETE FROM sso_states WHERE expiresAt <= ? OR consumedAt IS NOT NULL', new Date(ts).toISOString())
  s.run('DELETE FROM sso_completion_codes WHERE expiresAt <= ? OR consumedAt IS NOT NULL', ts)
  return { removed: Number(info.changes || 0) }
}

export function cancelState(s, state) {
  s.assertOpen()
  const raw = trimStr(state)
  if (!raw) return { cancelled: false }
  return { cancelled: Number(s.run('DELETE FROM sso_states WHERE stateHash = ?', sha256Hex(raw)).changes || 0) > 0 }
}

export async function authorizeFlow(s, provider, params = {}) {
  s.assertOpen()
  const spec = PROVIDERS[provider]
  if (!spec) ssoFail('sso_provider_unknown', 404)
  if (hasForbiddenOverrideParams(params)) ssoFail('sso_userinfo_url_rejected', 400)
  const cfg = readProviderConfig(s, provider)
  if (!cfg.enabled || !cfg.clientId) ssoFail('sso_provider_disabled', 503, { provider })
  const resourceKind = trimStr(params.resourceKind || params.resource_kind)
  const resourceId = trimStr(params.resourceId || params.resource_id)
  if (resourceKind && !VALID_RESOURCE_KINDS.has(resourceKind)) ssoFail('sso_resource_invalid', 400)
  const returnTarget = validateReturnTarget(params.returnTarget || params.return_target || '', { resourceKind, resourceId, allowedPrefixes: cfg.allowedReturnPrefixes })
  const endpoints = await resolveEndpoints(s, provider, cfg)
  if (!endpoints.authorizeUrl) ssoFail('sso_provider_unconfigured', 503, { provider })
  sweepStates(s)
  const state = opaqueToken(32), verifier = opaqueToken(32), codeChallenge = sha256B64u(verifier)
  const expiresAt = nowIso(s.now() + STATE_TTL_MS)
  s.run('INSERT INTO sso_states(stateHash, provider, verifier, returnTarget, resourceKind, resourceId, expiresAt, consumedAt) VALUES(?, ?, ?, ?, ?, ?, ?, NULL)',
    sha256Hex(state), provider, verifier, returnTarget || null, resourceKind || null, resourceId || null, expiresAt)
  const authUrl = new URL(validateEndpointUrl(endpoints.authorizeUrl, 'authorizeUrl'))
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set(spec.id === 'wechat' ? 'appid' : spec.id === 'feishu' ? 'app_id' : 'client_id', cfg.clientId)
  authUrl.searchParams.set('redirect_uri', cfg.redirectUri)
  authUrl.searchParams.set('scope', cfg.scope)
  authUrl.searchParams.set('state', state)
  authUrl.searchParams.set('code_challenge', codeChallenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  if (spec.id === 'auth0' && cfg.audience) authUrl.searchParams.set('audience', cfg.audience)
  return { ok: true, provider, authorizeUrl: authUrl.toString(), state, codeChallenge, codeChallengeMethod: 'S256', redirectUri: cfg.redirectUri, expiresAt, returnTarget: returnTarget || null }
}

function claimStateAtomic(s, provider, rawState) {
  const state = trimStr(rawState)
  if (!state) ssoFail('sso_state_invalid', 401)
  const stateHash = sha256Hex(state), iso = nowIso(s.now)
  return s.tx(() => {
    const updated = s.run('UPDATE sso_states SET consumedAt = ? WHERE stateHash = ? AND provider = ? AND consumedAt IS NULL AND expiresAt > ?', iso, stateHash, provider, iso)
    if (Number(updated.changes) === 1) return s.get('SELECT * FROM sso_states WHERE stateHash = ?', stateHash)
    const existing = s.get('SELECT provider, expiresAt, consumedAt FROM sso_states WHERE stateHash = ?', stateHash)
    if (!existing || existing.provider !== provider) ssoFail('sso_state_invalid', 401)
    if (existing.consumedAt !== null) ssoFail('sso_state_reused', 401)
    if (existing.expiresAt <= iso) ssoFail('sso_state_expired', 401)
    ssoFail('sso_state_invalid', 401)
  })
}

async function exchangeOAuthCode(s, spec, cfg, endpoints, code, verifier, clientSecret, secrets) {
  if (spec.id === 'wechat') {
    const u = new URL(validateEndpointUrl(endpoints.tokenUrl, 'tokenUrl'))
    u.searchParams.set('appid', cfg.clientId)
    if (clientSecret) u.searchParams.set('secret', clientSecret)
    u.searchParams.set('code', code); u.searchParams.set('grant_type', 'authorization_code'); u.searchParams.set('code_verifier', verifier)
    return fetchJsonWithTimeout(s, u.toString(), { method: 'GET' }, secrets)
  }
  if (spec.id === 'feishu') {
    return fetchJsonWithTimeout(s, endpoints.tokenUrl, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ grant_type: 'authorization_code', app_id: cfg.clientId, ...(clientSecret ? { app_secret: clientSecret } : {}), code, redirect_uri: cfg.redirectUri, code_verifier: verifier }),
    }, secrets)
  }
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, client_id: cfg.clientId, code_verifier: verifier })
  if (clientSecret) form.set('client_secret', clientSecret)
  return fetchJsonWithTimeout(s, endpoints.tokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form.toString(),
  }, secrets)
}

async function resolveCallbackIdentity(s, spec, cfg, params, stateRow, clientSecret, secrets) {
  const idToken = trimStr(params.id_token || params.credential)
  if (spec.id === 'google' && idToken) {
    let jwks = cfg.jwks
    if (!jwks) {
      const endpoints = await resolveEndpoints(s, spec.id, cfg)
      if (!endpoints.jwksUri) ssoFail('sso_id_token_unverifiable', 401)
      jwks = await fetchJsonWithTimeout(s, endpoints.jwksUri, { method: 'GET' }, secrets)
    }
    const claims = verifyJwtWithJwks(idToken, jwks, { expectedAudience: cfg.clientId, expectedIssuer: cfg.issuer, nowSec: Math.floor(s.now() / 1000) })
    return extractIdentityFields(spec, claims.iss || cfg.issuer, claims)
  }
  const code = trimStr(params.code)
  if (!code) ssoFail('sso_code_missing', 400)
  const endpoints = await resolveEndpoints(s, spec.id, cfg)
  if (!endpoints.tokenUrl || !endpoints.userinfoUrl) ssoFail('sso_provider_unconfigured', 503, { provider: spec.id })
  const tokenBody = await exchangeOAuthCode(s, spec, cfg, endpoints, code, stateRow.verifier, clientSecret, secrets)
  const tokenPayload = (spec.id === 'feishu' && tokenBody?.data && typeof tokenBody.data === 'object') ? tokenBody.data : tokenBody
  const accessToken = trimStr(tokenPayload?.access_token)
  if (!accessToken) ssoFail('sso_login_failed', 401)
  secrets.push(accessToken)
  if (tokenPayload.issuer && cfg.issuer && normalizeIssuer(tokenPayload.issuer) !== normalizeIssuer(cfg.issuer)) ssoFail('sso_issuer_mismatch', 401)
  let userinfo
  if (spec.id === 'wechat') {
    const u = new URL(validateEndpointUrl(endpoints.userinfoUrl, 'userinfoUrl'))
    u.searchParams.set('access_token', accessToken)
    if (trimStr(tokenPayload.openid)) u.searchParams.set('openid', trimStr(tokenPayload.openid))
    userinfo = await fetchJsonWithTimeout(s, u.toString(), { method: 'GET' }, secrets)
  } else {
    userinfo = await fetchJsonWithTimeout(s, endpoints.userinfoUrl, { method: 'GET', headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } }, secrets)
  }
  if (userinfo?.iss && cfg.issuer && normalizeIssuer(userinfo.iss) !== normalizeIssuer(cfg.issuer)) ssoFail('sso_issuer_mismatch', 401)
  const identity = extractIdentityFields(spec, normalizeIssuer(userinfo?.iss || tokenPayload?.issuer || endpoints.issuer || cfg.issuer), userinfo)
  if (cfg.requireVerifiedEmail && identity.email && !identity.emailVerified) ssoFail('sso_email_unverified', 401)
  return identity
}

export async function callbackFlow(s, provider, params = {}) {
  s.assertOpen()
  const spec = PROVIDERS[provider]
  if (!spec) ssoFail('sso_provider_unknown', 404)
  if (hasForbiddenOverrideParams(params)) ssoFail('sso_userinfo_url_rejected', 400)
  const cfg = readProviderConfig(s, provider)
  if (!cfg.enabled || !cfg.clientId) ssoFail('sso_provider_disabled', 503, { provider })
  const stateRow = claimStateAtomic(s, provider, params.state)
  const providedVerifier = trimStr(params.code_verifier || params.codeVerifier)
  if (providedVerifier && !timingSafeStrEqual(providedVerifier, stateRow.verifier)) ssoFail('sso_pkce_invalid', 401)
  const clientSecret = (s.keychain && typeof s.keychain.get === 'function')
    ? (await s.keychain.get(secretKey(provider)).catch(() => '')) || '' : ''
  const identity = await resolveCallbackIdentity(s, spec, cfg, params, stateRow, clientSecret, clientSecret ? [clientSecret] : [])
  return loginByIdentity(s, identity, {
    returnTarget: stateRow.returnTarget, resourceKind: stateRow.resourceKind, resourceId: stateRow.resourceId,
    issueCompletionCode: params.issueCode === true || params.issue_code === true || params.mode === 'completion_code',
    expectedEmail: trimStr(params.expectedEmail || params.expected_email),
  })
}

export async function ssoPublicHandler(s, request) {
  const url = new URL(request.url)
  try {
    if (url.pathname === '/sso/authorize' && request.method === 'GET') {
      return noStoreJson(await authorizeFlow(s, trimStr(url.searchParams.get('provider')), Object.fromEntries(url.searchParams)), 200, STRICT_HEADERS)
    }
    if (url.pathname === '/sso/callback' && request.method === 'POST') {
      const body = await request.json()
      return noStoreJson(await callbackFlow(s, trimStr(body?.provider || url.searchParams.get('provider')), { ...Object.fromEntries(url.searchParams), ...body }), 200, STRICT_HEADERS)
    }
    return noStoreJson({ ok: false, code: 'sso_route_not_found' }, 404, STRICT_HEADERS)
  } catch (error) { return ssoErrorResponse(error) }
}
