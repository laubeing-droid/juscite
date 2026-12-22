/**
 * P14-W06 (A0519 / G016): Multi-provider OAuth/OIDC SSO & social identity linking.
 *
 * Source adaptation (MIT):
 *   docassemble docassemble_webapp/docassemble/webapp/auth/{oauth.py,helpers.py,
 *   google.py,facebook.py,azure.py,auth0.py,authentik.py,keycloak.py,zitadel.py,
 *   miniorange.py,views.py} — adapted to Node.js ESM + node:sqlite + global fetch,
 *   without Flask/Redis/account SaaS.
 *   WeChat/Feishu optional contracts adapted from element-templates social_auth (MIT) with
 *   atomic SQLite completion-code consumption (fixing non-atomic read-then-delete).
 *   Google config/no-auto-link rule unified into the single 'google' entry.
 *
 * Security invariants:
 *   - All state/code/session tokens stored only as SHA-256 hashes.
 *   - PKCE S256 on every authorize/callback flow.
 *   - sso_states and sso_completion_codes cleared on service startup (ephemeral per boot)
 *     and consumed atomically via BEGIN IMMEDIATE conditional UPDATE.
 *   - Caller-supplied userinfoUrl / tokenUrl are rejected (sso_userinfo_url_rejected).
 *   - Google ID token path verifies cryptographic signature + aud + iss + exp.
 *   - Facebook v3.0 / Azure v1.0 legacy endpoints are NOT hardcoded as active defaults.
 *   - Unverified same-email accounts are never auto-merged or promoted.
 *   - External org/role claims never elevate local principal role.
 *   - External logins only issue narrow resource sessions (never runtime Bearer tokens).
 *   - Disabling a principal immediately invalidates external sessions (trigger + join).
 *   - Client secrets are written solely to ctx.keychain ('workspace.sso.<provider>').
 *   - Zero bare npm imports: only node:* stdlib + global fetch.
 */
import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify as cryptoVerify } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const PREFIX = '/api/juscite-workspace/sso/'
const STATE_TTL_MS = 10 * 60_000
const COMPLETION_CODE_TTL_MS = 60_000
const SESSION_TTL_MS = 2 * 60 * 60_000
const OUTBOUND_TIMEOUT_MS = 15_000
const SECRET_PREFIX = 'workspace.sso.'

const ALLOWED_RETURN_PREFIXES = [
  '/share/guest',
  '/share/questionnaire',
  '/share/approval',
  '/share/material-link',
  '/questionnaire/',
  '/signing/',
  '/documents/',
  '/cases/',
]

const VALID_RESOURCE_KINDS = new Set(['questionnaire', 'signing', 'document', 'chat', 'case', 'attachment'])
const VALID_ROLES = new Set(['viewer', 'suggestor', 'editor'])

/**
 * Provider directory: 8 docassemble standard providers + 2 optional social providers.
 * Facebook legacy Graph v3.0 and Azure legacy v1.0 endpoints are intentionally NOT
 * hardcoded as active defaults.
 */
export const PROVIDERS = Object.freeze({
  google: Object.freeze({
    id: 'google',
    label: 'Google',
    kind: 'oidc',
    optional: false,
    defaultIssuer: 'https://accounts.google.com',
    authorizePath: '/o/oauth2/v2/auth',
    tokenPath: '/token',
    userinfoPath: '/oauth2/v3/userinfo',
    jwksPath: '/oauth2/v3/certs',
    scope: 'openid email profile',
    subjectField: 'sub',
    emailField: 'email',
    emailVerifiedField: 'email_verified',
    needsDiscovery: true,
    supportsIdToken: true,
    deprecatedDefault: false,
  }),
  facebook: Object.freeze({
    id: 'facebook',
    label: 'Facebook',
    kind: 'oauth2',
    optional: false,
    defaultIssuer: '',
    authorizePath: '',
    tokenPath: '',
    userinfoPath: '',
    scope: 'public_profile,email',
    subjectField: 'id',
    emailField: 'email',
    emailVerifiedField: null,
    needsDiscovery: false,
    deprecatedDefault: true,
    note: '旧版 Facebook Graph v3.0 端点已弃用，请配置当前有效的 authorize/token/userinfo 端点',
  }),
  azure: Object.freeze({
    id: 'azure',
    label: 'Microsoft Azure AD / Entra ID',
    kind: 'oidc',
    optional: false,
    defaultIssuer: '',
    authorizePath: '',
    tokenPath: '',
    userinfoPath: '',
    scope: 'openid profile email',
    subjectField: 'id',
    fallbackSubjectField: 'sub',
    emailField: 'mail',
    emailVerifiedField: null,
    needsDiscovery: true,
    deprecatedDefault: true,
    note: '旧版 Azure AD v1.0 端点已弃用，请配置当前租户 issuer 与端点；无 mail 字段时须人工绑定 subject',
  }),
  auth0: Object.freeze({
    id: 'auth0',
    label: 'Auth0',
    kind: 'oidc',
    optional: false,
    defaultIssuer: '',
    authorizePath: '/authorize',
    tokenPath: '/oauth/token',
    userinfoPath: '/userinfo',
    scope: 'openid profile email',
    subjectField: 'sub',
    fallbackSubjectField: 'user_id',
    emailField: 'email',
    emailVerifiedField: 'email_verified',
    needsDiscovery: true,
    requiresDomain: true,
    deprecatedDefault: false,
  }),
  authentik: Object.freeze({
    id: 'authentik',
    label: 'Authentik',
    kind: 'oidc',
    optional: false,
    defaultIssuer: '',
    authorizePath: '/application/o/authorize/',
    tokenPath: '/application/o/token/',
    userinfoPath: '/application/o/userinfo/',
    scope: 'openid profile email',
    subjectField: 'sub',
    emailField: 'email',
    usernameField: 'preferred_username',
    emailVerifiedField: 'email_verified',
    needsDiscovery: true,
    requiresDomain: true,
    deprecatedDefault: false,
  }),
  keycloak: Object.freeze({
    id: 'keycloak',
    label: 'Keycloak',
    kind: 'oidc',
    optional: false,
    defaultIssuer: '',
    authorizePath: '/realms/{realm}/protocol/openid-connect/auth',
    tokenPath: '/realms/{realm}/protocol/openid-connect/token',
    userinfoPath: '/realms/{realm}/protocol/openid-connect/userinfo',
    scope: 'openid profile email',
    subjectField: 'sub',
    emailField: 'email',
    usernameField: 'preferred_username',
    emailVerifiedField: 'email_verified',
    needsDiscovery: true,
    requiresDomain: true,
    requiresRealm: true,
    deprecatedDefault: false,
  }),
  zitadel: Object.freeze({
    id: 'zitadel',
    label: 'Zitadel',
    kind: 'oidc',
    optional: false,
    defaultIssuer: '',
    authorizePath: '/oauth/v2/authorize',
    tokenPath: '/oauth/v2/token',
    userinfoPath: '/oidc/v1/userinfo',
    scope: 'openid email profile',
    subjectField: 'sub',
    emailField: 'email',
    emailVerifiedField: 'email_verified',
    needsDiscovery: true,
    requiresDomain: true,
    deprecatedDefault: false,
  }),
  miniorange: Object.freeze({
    id: 'miniorange',
    label: 'MiniOrange',
    kind: 'oauth2',
    optional: false,
    defaultIssuer: '',
    authorizePath: '/wp-json/moserver/authorize',
    tokenPath: '/wp-json/moserver/token',
    userinfoPath: '/wp-json/moserver/resource',
    scope: 'openid profile email',
    subjectField: 'id',
    emailField: 'email',
    emailVerifiedField: null,
    needsDiscovery: false,
    requiresDomain: true,
    deprecatedDefault: false,
  }),
  wechat: Object.freeze({
    id: 'wechat',
    label: '微信（WeChat）',
    kind: 'wechat',
    optional: true,
    defaultIssuer: '',
    authorizePath: '',
    tokenPath: '',
    userinfoPath: '',
    scope: 'snsapi_login',
    subjectField: 'unionid',
    fallbackSubjectField: 'openid',
    emailField: 'email',
    emailVerifiedField: null,
    needsDiscovery: false,
    deprecatedDefault: false,
    contract: 'element-templates_wechat_oauth2',
    note: '可选社交登录（微信 OAuth2 契约：appid/secret/unionid|openid），须显式配置端点与凭据',
  }),
  feishu: Object.freeze({
    id: 'feishu',
    label: '飞书（Feishu/Lark）',
    kind: 'feishu',
    optional: true,
    defaultIssuer: '',
    authorizePath: '',
    tokenPath: '',
    userinfoPath: '',
    scope: 'contact:user.base:readonly',
    subjectField: 'union_id',
    fallbackSubjectField: 'open_id',
    emailField: 'email',
    emailVerifiedField: null,
    needsDiscovery: false,
    deprecatedDefault: false,
    contract: 'element-templates_feishu_oauth2',
    note: '可选社交登录（飞书 OAuth2 契约：app_id/app_secret/union_id|open_id），须显式配置端点与凭据',
  }),
})

export const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDERS))

export class SsoError extends Error {
  constructor(code, status = 400, extra = {}) {
    super(code)
    this.code = code
    this.status = status
    this.extra = extra
  }
}

const fail = (code, status = 400, extra = {}) => { throw new SsoError(code, status, extra) }
const sha256Hex = value => createHash('sha256').update(String(value)).digest('hex')
const sha256B64u = value => createHash('sha256').update(String(value)).digest('base64url')
const opaqueToken = (bytes = 32) => randomBytes(bytes).toString('base64url')
const str = value => typeof value === 'string' ? value.trim() : ''
const normalizeEmail = value => {
  const email = str(value).toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
}
const safeEq = (a, b) => {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && timingSafeEqual(left, right)
}

const isLoopbackHost = hostname => hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]'

function validateEndpointUrl(raw, label) {
  const value = str(raw)
  if (!value) return ''
  let parsed
  try { parsed = new URL(value) } catch { fail('sso_config_invalid', 400, { field: label }) }
  if (parsed.protocol === 'https:') return parsed.toString()
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) return parsed.toString()
  fail('sso_endpoint_insecure', 400, { field: label })
}

export function validateReturnTarget(target, { resourceKind, resourceId, allowedPrefixes = ALLOWED_RETURN_PREFIXES } = {}) {
  const value = str(target)
  if (!value) return ''
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\0\r\n]/.test(value)) {
    fail('sso_return_target_invalid', 400)
  }
  let parsed
  try { parsed = new URL(value, 'http://127.0.0.1') } catch { fail('sso_return_target_invalid', 400) }
  if (parsed.origin !== 'http://127.0.0.1') fail('sso_return_target_invalid', 400)
  const pathname = parsed.pathname
  if (!allowedPrefixes.some(prefix => pathname === prefix || pathname.startsWith(prefix))) {
    fail('sso_return_target_invalid', 400)
  }
  if (resourceId) {
    const encoded = encodeURIComponent(resourceId)
    const idParam = parsed.searchParams.get('resourceId') || parsed.searchParams.get('id')
    const matchesPath = pathname.includes('/' + resourceId) || pathname.includes('/' + encoded)
    if (idParam && idParam !== resourceId) fail('sso_return_target_invalid', 400)
    if (!idParam && (pathname.startsWith('/questionnaire/') || pathname.startsWith('/signing/')) && !matchesPath) {
      fail('sso_return_target_invalid', 400)
    }
  }
  if (resourceKind && (resourceKind === 'questionnaire' || resourceKind === 'signing')) {
    const kindParam = parsed.searchParams.get('kind')
    if (kindParam && kindParam !== resourceKind) fail('sso_return_target_invalid', 400)
  }
  return pathname + parsed.search
}

function scrubSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[REDACTED]')
  }
  out = out.replace(/(access_token|id_token|client_secret|refresh_token)=([^&\s]+)/gi, '$1=[REDACTED]')
  return out.slice(0, 300)
}

function decodeBase64UrlJson(segment) {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
  } catch {
    fail('sso_id_token_invalid', 401)
  }
}

function normalizeIssuer(iss) {
  return str(iss).replace(/\/+$/, '')
}

function verifyJwtWithJwks(token, jwks, { expectedAudience, expectedIssuer, nowSec }) {
  if (typeof token !== 'string') fail('sso_id_token_invalid', 401)
  const parts = token.split('.')
  if (parts.length !== 3 || parts.some(p => !p)) fail('sso_id_token_invalid', 401)
  const [headerB64, payloadB64, sigB64] = parts
  const header = decodeBase64UrlJson(headerB64)
  const payload = decodeBase64UrlJson(payloadB64)
  const alg = str(header?.alg)
  if (!alg || alg === 'none' || !['RS256', 'ES256'].includes(alg)) fail('sso_id_token_invalid', 401)
  const keys = Array.isArray(jwks?.keys) ? jwks.keys : (Array.isArray(jwks) ? jwks : [])
  if (keys.length === 0) fail('sso_id_token_unverifiable', 401)
  const candidates = header.kid ? keys.filter(k => k?.kid === header.kid) : keys
  if (candidates.length === 0) fail('sso_id_token_invalid', 401)
  const signedData = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii')
  const signature = Buffer.from(sigB64, 'base64url')
  let verified = false
  for (const jwk of candidates) {
    try {
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' })
      if (alg === 'RS256') {
        if (cryptoVerify('RSA-SHA256', signedData, publicKey, signature)) { verified = true; break }
      } else if (alg === 'ES256') {
        if (cryptoVerify('sha256', signedData, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)) { verified = true; break }
      }
    } catch { /* try next candidate */ }
  }
  if (!verified) fail('sso_id_token_signature_invalid', 401)
  const aud = payload?.aud
  const audOk = Array.isArray(aud) ? aud.includes(expectedAudience) : aud === expectedAudience
  if (!expectedAudience || !audOk) fail('sso_id_token_audience_invalid', 401)
  const tokenIss = normalizeIssuer(payload?.iss)
  const expIss = normalizeIssuer(expectedIssuer)
  const googleAliases = expIss === 'https://accounts.google.com' ? new Set(['https://accounts.google.com', 'accounts.google.com']) : new Set([expIss])
  if (!tokenIss || (expIss && !googleAliases.has(tokenIss))) fail('sso_issuer_mismatch', 401)
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) fail('sso_id_token_expired', 401)
  if (typeof payload?.nbf === 'number' && payload.nbf > nowSec + 60) fail('sso_id_token_not_yet_valid', 401)
  if (!str(payload?.sub)) fail('sso_subject_missing', 401)
  return payload
}

function buildAbsoluteUrl(base, pathTemplate, realm) {
  const cleanBase = str(base).replace(/\/+$/, '')
  const cleanPath = str(pathTemplate).replace('{realm}', encodeURIComponent(str(realm)))
  if (!cleanBase || !cleanPath) return ''
  if (/^https?:\/\//i.test(cleanPath)) return cleanPath
  return cleanBase + (cleanPath.startsWith('/') ? cleanPath : '/' + cleanPath)
}

function hasForbiddenOverrideParams(params) {
  if (!params || typeof params !== 'object') return false
  return ['userinfoUrl', 'userinfo_url', 'tokenUrl', 'token_url', 'jwksUri', 'jwks_uri', 'authorizeUrl', 'authorize_url']
    .some(key => params[key] !== undefined && params[key] !== null && str(params[key]) !== '')
}

function deriveProviderState(spec, cfg, hasSecret) {
  const hasEndpoints = Boolean(cfg.authorizeUrl && cfg.tokenUrl && cfg.userinfoUrl) || Boolean(cfg.issuer && spec.needsDiscovery) || (spec.id === 'google' && Boolean(cfg.jwksUri || cfg.jwks))
  const hasClient = Boolean(cfg.clientId)
  if (cfg.enabled === true && hasClient && hasEndpoints) {
    return 'configured'
  }
  if (spec.deprecatedDefault || (hasClient && !hasEndpoints) || (cfg.enabled === true && !hasClient)) {
    return 'needs_config'
  }
  if (hasSecret || hasClient || cfg.issuer || cfg.authorizeUrl) return 'needs_config'
  return 'unconfigured'
}

function isAbortOrTimeout(error) {
  return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.code === 'ABORT_ERR'
}

export function createSsoService({
  dbFile,
  dataDir,
  keychain,
  config = {},
  issueGuestToken,
  verifyGuestToken,
  fetchFn = globalThis.fetch,
  now = Date.now,
  allowedReturnPrefixes = ALLOWED_RETURN_PREFIXES,
  callbackBaseUrl = 'http://127.0.0.1:8899',
} = {}) {
  const targetDb = dbFile || (dataDir ? join(resolve(dataDir), 'modules', 'team-access.sqlite') : '')
  if (!targetDb) throw new Error('sso_db_file_required')
  mkdirSync(dirname(targetDb), { recursive: true })

  const db = new DatabaseSync(targetDb)
  let closed = false
  const discoveryCache = new Map()

  function ensureSchema() {
    db.exec(`
      PRAGMA busy_timeout = 4000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS principals(
        id TEXT PRIMARY KEY,
        displayName TEXT,
        emailNorm TEXT UNIQUE,
        disabledAt INTEGER,
        createdAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS memberships(
        principalId TEXT PRIMARY KEY,
        role TEXT
      );
      CREATE TABLE IF NOT EXISTS identities(
        principalId TEXT NOT NULL,
        provider TEXT NOT NULL,
        issuer TEXT NOT NULL,
        subject TEXT NOT NULL,
        linkedAt TEXT NOT NULL,
        PRIMARY KEY(provider, issuer, subject)
      );
      CREATE TABLE IF NOT EXISTS sso_states(
        stateHash TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        verifier TEXT NOT NULL,
        returnTarget TEXT,
        resourceKind TEXT,
        resourceId TEXT,
        expiresAt TEXT NOT NULL,
        consumedAt TEXT
      );
      CREATE TABLE IF NOT EXISTS sso_completion_codes(
        codeHash TEXT PRIMARY KEY,
        principalId TEXT NOT NULL,
        provider TEXT NOT NULL,
        issuer TEXT NOT NULL,
        subject TEXT NOT NULL,
        resourceKind TEXT,
        resourceId TEXT,
        returnTarget TEXT,
        expiresAt INTEGER NOT NULL,
        consumedAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS sso_configs(
        provider TEXT PRIMARY KEY,
        configJson TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS external_sessions(
        id TEXT PRIMARY KEY,
        principalId TEXT NOT NULL,
        source TEXT NOT NULL,
        provider TEXT,
        issuer TEXT,
        subject TEXT,
        resourceKind TEXT,
        resourceId TEXT,
        role TEXT NOT NULL,
        returnTarget TEXT,
        tokenHash TEXT UNIQUE NOT NULL,
        expiresAt INTEGER NOT NULL,
        revokedAt INTEGER,
        createdAt INTEGER NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS sso_principal_disabled
        AFTER UPDATE OF disabledAt ON principals
        WHEN NEW.disabledAt IS NOT NULL
        BEGIN
          UPDATE external_sessions SET revokedAt = NEW.disabledAt WHERE principalId = NEW.id AND revokedAt IS NULL;
        END;
    `)
    // Restart semantics (验收 scenario 4): identities and provider configs persist,
    // while state challenges & completion codes are strictly per-boot ephemeral.
    db.exec('DELETE FROM sso_states; DELETE FROM sso_completion_codes;')
  }

  ensureSchema()

  const assertOpen = () => { if (closed) fail('sso_service_closed', 503) }
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const tx = fn => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const secretKey = provider => SECRET_PREFIX + provider

  const getInitialProviderConfig = provider => {
    const map = config?.providers || config?.provider || config || {}
    return map && typeof map[provider] === 'object' && !Array.isArray(map[provider]) ? map[provider] : {}
  }

  const readProviderConfig = provider => {
    assertOpen()
    if (!PROVIDERS[provider]) fail('sso_provider_unknown', 404)
    const spec = PROVIDERS[provider]
    const row = get('SELECT configJson FROM sso_configs WHERE provider = ?', provider)
    const stored = row ? JSON.parse(row.configJson) : {}
    const initial = getInitialProviderConfig(provider)
    const merged = { ...initial, ...stored }
    const domain = str(merged.domain)
    const protocol = str(merged.protocol) || 'https://'
    const protoPrefix = protocol.endsWith('://') ? protocol : protocol + '://'
    const domainBase = domain ? (domain.startsWith('http://') || domain.startsWith('https://') ? domain : protoPrefix + domain) : ''
    const realm = str(merged.realm)
    const issuer = normalizeIssuer(merged.issuer || domainBase || (spec.deprecatedDefault ? '' : spec.defaultIssuer))
    const authorizeUrl = str(merged.authorizeUrl) || (spec.authorizePath && issuer && !spec.deprecatedDefault ? buildAbsoluteUrl(issuer, spec.authorizePath, realm) : '')
    const tokenUrl = str(merged.tokenUrl) || (spec.tokenPath && issuer && !spec.deprecatedDefault ? buildAbsoluteUrl(issuer, spec.tokenPath, realm) : '')
    const userinfoUrl = str(merged.userinfoUrl) || (spec.userinfoPath && issuer && !spec.deprecatedDefault ? buildAbsoluteUrl(issuer, spec.userinfoPath, realm) : '')
    const jwksUri = str(merged.jwksUri) || (spec.jwksPath && issuer ? buildAbsoluteUrl(issuer, spec.jwksPath, realm) : '')
    const defaultRedirect = `${str(merged.callbackBaseUrl || callbackBaseUrl).replace(/\/+$/, '')}/sso/callback?provider=${encodeURIComponent(provider)}`
    return {
      provider,
      enabled: merged.enabled === true,
      clientId: str(merged.clientId || merged.client_id),
      issuer,
      domain,
      realm,
      audience: str(merged.audience),
      scope: str(merged.scope) || spec.scope,
      authorizeUrl,
      tokenUrl,
      userinfoUrl,
      jwksUri,
      jwks: merged.jwks || null,
      redirectUri: str(merged.redirectUri || merged.redirect_uri) || defaultRedirect,
      requireVerifiedEmail: merged.requireVerifiedEmail === true,
      useIdToken: merged.useIdToken === true || Boolean(merged.jwks),
      allowedReturnPrefixes: Array.isArray(merged.allowedReturnPrefixes) ? merged.allowedReturnPrefixes : allowedReturnPrefixes,
    }
  }

  async function saveProviderConfig(provider, patch = {}) {
    assertOpen()
    if (!PROVIDERS[provider]) fail('sso_provider_unknown', 404)
    const current = readProviderConfig(provider)
    const next = {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
      clientId: patch.clientId !== undefined ? str(patch.clientId) : (patch.client_id !== undefined ? str(patch.client_id) : current.clientId),
      issuer: patch.issuer !== undefined ? normalizeIssuer(validateEndpointUrl(patch.issuer, 'issuer')) : current.issuer,
      domain: patch.domain !== undefined ? str(patch.domain) : current.domain,
      realm: patch.realm !== undefined ? str(patch.realm) : current.realm,
      audience: patch.audience !== undefined ? str(patch.audience) : current.audience,
      scope: patch.scope !== undefined ? str(patch.scope) : current.scope,
      authorizeUrl: patch.authorizeUrl !== undefined ? validateEndpointUrl(patch.authorizeUrl, 'authorizeUrl') : current.authorizeUrl,
      tokenUrl: patch.tokenUrl !== undefined ? validateEndpointUrl(patch.tokenUrl, 'tokenUrl') : current.tokenUrl,
      userinfoUrl: patch.userinfoUrl !== undefined ? validateEndpointUrl(patch.userinfoUrl, 'userinfoUrl') : current.userinfoUrl,
      jwksUri: patch.jwksUri !== undefined ? validateEndpointUrl(patch.jwksUri, 'jwksUri') : current.jwksUri,
      redirectUri: patch.redirectUri !== undefined ? str(patch.redirectUri) : (patch.redirect_uri !== undefined ? str(patch.redirect_uri) : current.redirectUri),
      requireVerifiedEmail: patch.requireVerifiedEmail !== undefined ? Boolean(patch.requireVerifiedEmail) : current.requireVerifiedEmail,
      useIdToken: patch.useIdToken !== undefined ? Boolean(patch.useIdToken) : current.useIdToken,
    }
    const secretVal = patch.clientSecret ?? patch.client_secret ?? patch.secret
    if (typeof secretVal === 'string' && secretVal !== '') {
      if (!keychain || typeof keychain.set !== 'function') fail('sso_keychain_unavailable', 503)
      await keychain.set(secretKey(provider), secretVal)
    }
    // Never persist clientSecret/secret in SQLite.
    run(
      'INSERT INTO sso_configs(provider, configJson, updatedAt) VALUES(?, ?, ?) ON CONFLICT(provider) DO UPDATE SET configJson = excluded.configJson, updatedAt = excluded.updatedAt',
      provider,
      JSON.stringify(next),
      new Date(now()).toISOString(),
    )
    discoveryCache.delete(provider)
    return describeProvider(provider)
  }

  async function hasProviderSecret(provider) {
    if (!keychain || typeof keychain.get !== 'function') return false
    try {
      const value = await keychain.get(secretKey(provider))
      return Boolean(value)
    } catch {
      return false
    }
  }

  async function describeProvider(provider) {
    const spec = PROVIDERS[provider]
    const cfg = readProviderConfig(provider)
    const hasSecret = await hasProviderSecret(provider)
    const status = deriveProviderState(spec, cfg, hasSecret)
    return {
      provider: spec.id,
      label: spec.label,
      kind: spec.kind,
      optional: spec.optional,
      contract: spec.contract || 'oauth2_oidc',
      deprecatedDefault: Boolean(spec.deprecatedDefault),
      note: spec.note || '',
      status,
      enabled: cfg.enabled,
      clientId: cfg.clientId,
      issuer: cfg.issuer,
      domain: cfg.domain,
      realm: cfg.realm,
      redirectUri: cfg.redirectUri,
      callbackUrl: cfg.redirectUri,
      authorizeUrl: cfg.authorizeUrl,
      tokenUrl: cfg.tokenUrl,
      userinfoUrl: cfg.userinfoUrl,
      scope: cfg.scope,
      hasSecret,
    }
  }

  async function listConfigs() {
    assertOpen()
    const items = []
    for (const id of PROVIDER_IDS) items.push(await describeProvider(id))
    return { providers: items }
  }

  async function fetchJsonWithTimeout(url, init = {}, secrets = []) {
    const target = validateEndpointUrl(url, 'endpoint')
    if (!target) fail('sso_config_invalid', 400)
    const signal = AbortSignal.timeout(OUTBOUND_TIMEOUT_MS)
    let response
    try {
      response = await fetchFn(target, { ...init, signal, redirect: 'error' })
    } catch (error) {
      if (isAbortOrTimeout(error)) fail('sso_timeout', 504)
      fail('sso_login_failed', 502, { detail: scrubSecrets(error?.message, secrets) })
    }
    let body
    try {
      body = await response.json()
    } catch {
      fail('sso_login_failed', 502, { status: response.status })
    }
    if (!response.ok) {
      fail('sso_login_failed', 401, { status: response.status, detail: scrubSecrets(body?.error_description || body?.error || body?.message || '', secrets) })
    }
    return body
  }

  async function resolveEndpoints(provider, cfg) {
    const spec = PROVIDERS[provider]
    if (cfg.authorizeUrl && cfg.tokenUrl && cfg.userinfoUrl) {
      return {
        issuer: cfg.issuer,
        authorizeUrl: cfg.authorizeUrl,
        tokenUrl: cfg.tokenUrl,
        userinfoUrl: cfg.userinfoUrl,
        jwksUri: cfg.jwksUri,
      }
    }
    if (spec.needsDiscovery && cfg.issuer) {
      const cached = discoveryCache.get(provider)
      if (cached && cached.issuer === cfg.issuer) return cached
      const docUrl = normalizeIssuer(cfg.issuer) + '/.well-known/openid-configuration'
      const doc = await fetchJsonWithTimeout(docUrl, { method: 'GET' })
      if (doc.issuer && normalizeIssuer(doc.issuer) !== normalizeIssuer(cfg.issuer)) {
        fail('sso_issuer_mismatch', 401)
      }
      const resolved = {
        issuer: normalizeIssuer(doc.issuer || cfg.issuer),
        authorizeUrl: cfg.authorizeUrl || str(doc.authorization_endpoint),
        tokenUrl: cfg.tokenUrl || str(doc.token_endpoint),
        userinfoUrl: cfg.userinfoUrl || str(doc.userinfo_endpoint),
        jwksUri: cfg.jwksUri || str(doc.jwks_uri),
      }
      discoveryCache.set(provider, resolved)
      return resolved
    }
    fail('sso_provider_unconfigured', 503, { provider })
  }

  function sweepStates(ts = now()) {
    assertOpen()
    const iso = new Date(ts).toISOString()
    const info = run('DELETE FROM sso_states WHERE expiresAt <= ? OR consumedAt IS NOT NULL', iso)
    run('DELETE FROM sso_completion_codes WHERE expiresAt <= ? OR consumedAt IS NOT NULL', ts)
    return { removed: Number(info.changes || 0) }
  }

  function cancelState(state) {
    assertOpen()
    const raw = str(state)
    if (!raw) return { cancelled: false }
    const info = run('DELETE FROM sso_states WHERE stateHash = ?', sha256Hex(raw))
    return { cancelled: Number(info.changes || 0) > 0 }
  }

  async function authorize(provider, params = {}) {
    assertOpen()
    const spec = PROVIDERS[provider]
    if (!spec) fail('sso_provider_unknown', 404)
    if (hasForbiddenOverrideParams(params)) fail('sso_userinfo_url_rejected', 400)
    const cfg = readProviderConfig(provider)
    if (!cfg.enabled || !cfg.clientId) fail('sso_provider_disabled', 503, { provider })
    const resourceKind = str(params.resourceKind || params.resource_kind)
    const resourceId = str(params.resourceId || params.resource_id)
    if (resourceKind && !VALID_RESOURCE_KINDS.has(resourceKind)) fail('sso_resource_invalid', 400)
    const returnTarget = validateReturnTarget(params.returnTarget || params.return_target || '', {
      resourceKind,
      resourceId,
      allowedPrefixes: cfg.allowedReturnPrefixes,
    })
    const endpoints = await resolveEndpoints(provider, cfg)
    if (!endpoints.authorizeUrl) fail('sso_provider_unconfigured', 503, { provider })

    sweepStates()
    const state = opaqueToken(32)
    const verifier = opaqueToken(32)
    const codeChallenge = sha256B64u(verifier)
    const expiresAtMs = now() + STATE_TTL_MS
    const expiresAt = new Date(expiresAtMs).toISOString()
    run(
      'INSERT INTO sso_states(stateHash, provider, verifier, returnTarget, resourceKind, resourceId, expiresAt, consumedAt) VALUES(?, ?, ?, ?, ?, ?, ?, NULL)',
      sha256Hex(state),
      provider,
      verifier,
      returnTarget || null,
      resourceKind || null,
      resourceId || null,
      expiresAt,
    )

    const authUrl = new URL(validateEndpointUrl(endpoints.authorizeUrl, 'authorizeUrl'))
    authUrl.searchParams.set('response_type', 'code')
    if (spec.id === 'wechat') {
      authUrl.searchParams.set('appid', cfg.clientId)
    } else if (spec.id === 'feishu') {
      authUrl.searchParams.set('app_id', cfg.clientId)
    } else {
      authUrl.searchParams.set('client_id', cfg.clientId)
    }
    authUrl.searchParams.set('redirect_uri', cfg.redirectUri)
    authUrl.searchParams.set('scope', cfg.scope)
    authUrl.searchParams.set('state', state)
    authUrl.searchParams.set('code_challenge', codeChallenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
    if (spec.id === 'auth0' && cfg.audience) {
      authUrl.searchParams.set('audience', cfg.audience)
    }
    return {
      ok: true,
      provider,
      authorizeUrl: authUrl.toString(),
      state,
      codeChallenge,
      codeChallengeMethod: 'S256',
      redirectUri: cfg.redirectUri,
      expiresAt,
      returnTarget: returnTarget || null,
    }
  }

  function claimStateAtomic(provider, rawState) {
    const state = str(rawState)
    if (!state) fail('sso_state_invalid', 401)
    const stateHash = sha256Hex(state)
    const ts = now()
    const iso = new Date(ts).toISOString()
    return tx(() => {
      const updated = run(
        'UPDATE sso_states SET consumedAt = ? WHERE stateHash = ? AND provider = ? AND consumedAt IS NULL AND expiresAt > ?',
        iso,
        stateHash,
        provider,
        iso,
      )
      if (Number(updated.changes) === 1) {
        return get('SELECT * FROM sso_states WHERE stateHash = ?', stateHash)
      }
      const existing = get('SELECT provider, expiresAt, consumedAt FROM sso_states WHERE stateHash = ?', stateHash)
      if (!existing) fail('sso_state_invalid', 401)
      if (existing.provider !== provider) fail('sso_state_invalid', 401)
      if (existing.consumedAt !== null) fail('sso_state_reused', 401)
      if (existing.expiresAt <= iso) fail('sso_state_expired', 401)
      fail('sso_state_invalid', 401)
    })
  }

  function extractIdentityFields(spec, issuer, userinfo) {
    const envelope = (spec.id === 'feishu' && userinfo?.data && typeof userinfo.data === 'object') ? userinfo.data : userinfo
    const subject = str(envelope?.[spec.subjectField] ?? (spec.fallbackSubjectField ? envelope?.[spec.fallbackSubjectField] : '') ?? envelope?.sub)
    if (!subject) fail('sso_subject_missing', 401)
    const rawEmail = str(envelope?.[spec.emailField] ?? (spec.usernameField && str(envelope?.[spec.usernameField]).includes('@') ? envelope?.[spec.usernameField] : ''))
    const email = normalizeEmail(rawEmail)
    const emailVerified = spec.emailVerifiedField ? envelope?.[spec.emailVerifiedField] === true : false
    const displayName = str(envelope?.name || envelope?.displayName || envelope?.nickname || envelope?.preferred_username || subject)
    // Explicitly ignore any external org/role/groups claims (never elevate local role).
    return {
      provider: spec.id,
      issuer: normalizeIssuer(issuer),
      subject,
      email: email || null,
      emailVerified,
      displayName,
    }
  }

  function issueExternalSession({
    principalId,
    source = 'sso',
    provider = null,
    issuer = null,
    subject = null,
    resourceKind = null,
    resourceId = null,
    role = 'viewer',
    returnTarget = null,
    ttlMs = SESSION_TTL_MS,
  }) {
    assertOpen()
    if (!VALID_ROLES.has(role)) fail('sso_role_invalid', 400)
    if (resourceKind && !VALID_RESOURCE_KINDS.has(resourceKind)) fail('sso_resource_invalid', 400)
    if (typeof issueGuestToken === 'function' && resourceKind && resourceId) {
      const delegated = issueGuestToken({ principalId, source, provider, resourceKind, resourceId, role, returnTarget, ttlMs })
      if (delegated && delegated.sessionToken) return delegated
    }
    const token = opaqueToken(32)
    const id = randomUUID()
    const createdAt = now()
    const expiresAt = createdAt + ttlMs
    run(
      'INSERT INTO external_sessions(id, principalId, source, provider, issuer, subject, resourceKind, resourceId, role, returnTarget, tokenHash, expiresAt, revokedAt, createdAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)',
      id,
      principalId,
      source,
      provider,
      issuer,
      subject,
      resourceKind,
      resourceId,
      role,
      returnTarget,
      sha256Hex(token),
      expiresAt,
      createdAt,
    )
    return {
      id,
      sessionToken: token,
      tokenType: 'narrow_resource_session',
      principalId,
      source,
      resourceKind,
      resourceId,
      role,
      returnTarget,
      expiresAt,
    }
  }

  function verifyExternalSession(token, { resourceKind, resourceId } = {}) {
    assertOpen()
    const raw = str(token)
    if (!raw) fail('sso_session_invalid', 401)
    if (typeof verifyGuestToken === 'function') {
      const delegated = verifyGuestToken(raw, { resourceKind, resourceId })
      if (delegated) return delegated
    }
    const row = get(
      `SELECT s.*, p.disabledAt AS principalDisabledAt, m.role AS memberRole
       FROM external_sessions s
       LEFT JOIN principals p ON p.id = s.principalId
       LEFT JOIN memberships m ON m.principalId = s.principalId
       WHERE s.tokenHash = ?`,
      sha256Hex(raw),
    )
    if (!row) fail('sso_session_invalid', 401)
    if (row.revokedAt !== null) fail('sso_session_revoked', 401)
    if (row.principalDisabledAt !== null && row.principalDisabledAt !== undefined) fail('sso_principal_disabled', 403)
    if (row.expiresAt <= now()) fail('sso_session_expired', 401)
    if (resourceKind && row.resourceKind && row.resourceKind !== resourceKind) fail('sso_scope_denied', 403)
    if (resourceId && row.resourceId && row.resourceId !== resourceId) fail('sso_scope_denied', 403)
    return {
      ok: true,
      id: row.id,
      principalId: row.principalId,
      source: row.source,
      provider: row.provider,
      resourceKind: row.resourceKind,
      resourceId: row.resourceId,
      role: row.role,
      memberRole: row.memberRole || null,
      returnTarget: row.returnTarget,
      expiresAt: row.expiresAt,
      tokenType: 'narrow_resource_session',
    }
  }

  function revokePrincipalSessions(principalId) {
    assertOpen()
    const ts = now()
    const info = run('UPDATE external_sessions SET revokedAt = ? WHERE principalId = ? AND revokedAt IS NULL', ts, str(principalId))
    return { revoked: Number(info.changes || 0) }
  }

  function createCompletionCode({ principalId, provider, issuer, subject, resourceKind, resourceId, returnTarget }) {
    const code = opaqueToken(24)
    const expiresAt = now() + COMPLETION_CODE_TTL_MS
    run(
      'INSERT INTO sso_completion_codes(codeHash, principalId, provider, issuer, subject, resourceKind, resourceId, returnTarget, expiresAt, consumedAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      sha256Hex(code),
      principalId,
      provider,
      issuer,
      subject,
      resourceKind || null,
      resourceId || null,
      returnTarget || null,
      expiresAt,
    )
    return { code, expiresAt }
  }

  function exchangeCompletionCode(code) {
    assertOpen()
    const raw = str(code)
    if (!raw) fail('sso_code_invalid', 401)
    const codeHash = sha256Hex(raw)
    const ts = now()
    const row = tx(() => {
      const updated = run(
        'UPDATE sso_completion_codes SET consumedAt = ? WHERE codeHash = ? AND consumedAt IS NULL AND expiresAt > ?',
        ts,
        codeHash,
        ts,
      )
      if (Number(updated.changes) === 1) {
        return get('SELECT * FROM sso_completion_codes WHERE codeHash = ?', codeHash)
      }
      const existing = get('SELECT expiresAt, consumedAt FROM sso_completion_codes WHERE codeHash = ?', codeHash)
      if (!existing) fail('sso_code_invalid', 401)
      if (existing.consumedAt !== null) fail('sso_code_reused', 401)
      if (existing.expiresAt <= ts) fail('sso_code_expired', 401)
      fail('sso_code_invalid', 401)
    })
    const principal = get(
      'SELECT p.id, p.disabledAt, m.role FROM principals p LEFT JOIN memberships m ON m.principalId = p.id WHERE p.id = ?',
      row.principalId,
    )
    if (!principal) fail('sso_not_linked', 401)
    if (principal.disabledAt !== null) fail('sso_principal_disabled', 403)
    const session = issueExternalSession({
      principalId: principal.id,
      source: 'sso',
      provider: row.provider,
      issuer: row.issuer,
      subject: row.subject,
      resourceKind: row.resourceKind,
      resourceId: row.resourceId,
      role: 'viewer',
      returnTarget: row.returnTarget,
    })
    return {
      ok: true,
      ...session,
      memberRole: principal.role || 'member',
    }
  }

  function linkIdentity(principalId, identity) {
    assertOpen()
    const pid = str(principalId)
    const provider = str(identity?.provider)
    const issuer = normalizeIssuer(identity?.issuer)
    const subject = str(identity?.subject)
    if (!pid || !PROVIDERS[provider] || !issuer || !subject) fail('sso_identity_invalid', 400)
    const principal = get('SELECT id, disabledAt FROM principals WHERE id = ?', pid)
    if (!principal) fail('sso_principal_not_found', 404)
    if (principal.disabledAt !== null) fail('sso_principal_disabled', 403)
    const existing = get(
      'SELECT principalId, linkedAt FROM identities WHERE provider = ? AND issuer = ? AND subject = ?',
      provider,
      issuer,
      subject,
    )
    if (existing) {
      if (existing.principalId !== pid) fail('sso_identity_conflict', 409)
      return { ok: true, linked: true, alreadyLinked: true, principalId: pid, provider, issuer, subject, linkedAt: existing.linkedAt }
    }
    const linkedAt = new Date(now()).toISOString()
    run('INSERT INTO identities(principalId, provider, issuer, subject, linkedAt) VALUES(?, ?, ?, ?, ?)', pid, provider, issuer, subject, linkedAt)
    return { ok: true, linked: true, alreadyLinked: false, principalId: pid, provider, issuer, subject, linkedAt }
  }

  function unlinkIdentity(principalId, identity) {
    assertOpen()
    const pid = str(principalId)
    const provider = str(identity?.provider)
    const issuer = normalizeIssuer(identity?.issuer)
    const subject = str(identity?.subject)
    if (!pid || !provider || !subject) fail('sso_identity_invalid', 400)
    const info = issuer
      ? run('DELETE FROM identities WHERE principalId = ? AND provider = ? AND issuer = ? AND subject = ?', pid, provider, issuer, subject)
      : run('DELETE FROM identities WHERE principalId = ? AND provider = ? AND subject = ?', pid, provider, subject)
    const ts = now()
    if (issuer) {
      run('UPDATE external_sessions SET revokedAt = ? WHERE principalId = ? AND provider = ? AND issuer = ? AND subject = ? AND revokedAt IS NULL', ts, pid, provider, issuer, subject)
    } else {
      run('UPDATE external_sessions SET revokedAt = ? WHERE principalId = ? AND provider = ? AND subject = ? AND revokedAt IS NULL', ts, pid, provider, subject)
    }
    return { ok: true, unlinked: Number(info.changes || 0) > 0 }
  }

  function listIdentities(principalId) {
    assertOpen()
    const pid = str(principalId)
    const rows = pid
      ? all('SELECT principalId, provider, issuer, subject, linkedAt FROM identities WHERE principalId = ? ORDER BY linkedAt DESC', pid)
      : all('SELECT principalId, provider, issuer, subject, linkedAt FROM identities ORDER BY linkedAt DESC')
    return { identities: rows }
  }

  function loginByIdentity(identity, { returnTarget = null, resourceKind = null, resourceId = null, issueCompletionCode = false, expectedEmail = '' } = {}) {
    assertOpen()
    const provider = str(identity?.provider)
    const issuer = normalizeIssuer(identity?.issuer)
    const subject = str(identity?.subject)
    if (!provider || !issuer || !subject) fail('sso_subject_missing', 401)
    if (expectedEmail && identity.email && normalizeEmail(expectedEmail) !== normalizeEmail(identity.email)) {
      fail('sso_email_mismatch', 401)
    }
    const row = get(
      `SELECT i.principalId, p.emailNorm, p.disabledAt, m.role
       FROM identities i
       LEFT JOIN principals p ON p.id = i.principalId
       LEFT JOIN memberships m ON m.principalId = i.principalId
       WHERE i.provider = ? AND i.issuer = ? AND i.subject = ?`,
      provider,
      issuer,
      subject,
    )
    if (!row) {
      // Never auto-merge by unverified email or auto-create owner/admin accounts.
      fail('sso_not_linked', 401, {
        manualBindRequired: true,
        identity: { provider, issuer, subject, email: identity.email || null, emailVerified: Boolean(identity.emailVerified) },
      })
    }
    if (row.disabledAt !== null && row.disabledAt !== undefined) {
      fail('sso_principal_disabled', 403)
    }
    if (identity.email && row.emailNorm && normalizeEmail(identity.email) !== normalizeEmail(row.emailNorm)) {
      fail('sso_email_mismatch', 401)
    }
    if (issueCompletionCode) {
      const issued = createCompletionCode({
        principalId: row.principalId,
        provider,
        issuer,
        subject,
        resourceKind,
        resourceId,
        returnTarget,
      })
      return {
        ok: true,
        mode: 'completion_code',
        principalId: row.principalId,
        memberRole: row.role || 'member',
        provider,
        issuer,
        subject,
        completionCode: issued.code,
        expiresAt: issued.expiresAt,
        returnTarget,
      }
    }
    const session = issueExternalSession({
      principalId: row.principalId,
      source: 'sso',
      provider,
      issuer,
      subject,
      resourceKind,
      resourceId,
      role: 'viewer',
      returnTarget,
    })
    return {
      ok: true,
      ...session,
      memberRole: row.role || 'member',
      identity: { provider, issuer, subject, email: identity.email || null, emailVerified: Boolean(identity.emailVerified) },
    }
  }

  async function callback(provider, params = {}) {
    assertOpen()
    const spec = PROVIDERS[provider]
    if (!spec) fail('sso_provider_unknown', 404)
    if (hasForbiddenOverrideParams(params)) fail('sso_userinfo_url_rejected', 400)
    const cfg = readProviderConfig(provider)
    if (!cfg.enabled || !cfg.clientId) fail('sso_provider_disabled', 503, { provider })

    const stateRow = claimStateAtomic(provider, params.state)
    const providedVerifier = str(params.code_verifier || params.codeVerifier)
    if (providedVerifier && !safeEq(providedVerifier, stateRow.verifier)) {
      fail('sso_pkce_invalid', 401)
    }
    const clientSecret = (keychain && typeof keychain.get === 'function')
      ? (await keychain.get(secretKey(provider)).catch(() => '')) || ''
      : ''
    const secrets = clientSecret ? [clientSecret] : []

    let identity
    const idToken = str(params.id_token || params.credential)
    if (spec.id === 'google' && idToken) {
      let jwks = cfg.jwks
      if (!jwks) {
        const endpoints = await resolveEndpoints(provider, cfg)
        if (!endpoints.jwksUri) fail('sso_id_token_unverifiable', 401)
        jwks = await fetchJsonWithTimeout(endpoints.jwksUri, { method: 'GET' }, secrets)
      }
      const claims = verifyJwtWithJwks(idToken, jwks, {
        expectedAudience: cfg.clientId,
        expectedIssuer: cfg.issuer,
        nowSec: Math.floor(now() / 1000),
      })
      identity = extractIdentityFields(spec, claims.iss || cfg.issuer, claims)
    } else {
      const code = str(params.code)
      if (!code) fail('sso_code_missing', 400)
      const endpoints = await resolveEndpoints(provider, cfg)
      if (!endpoints.tokenUrl || !endpoints.userinfoUrl) fail('sso_provider_unconfigured', 503, { provider })

      let tokenBody
      let tokenHeaders = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }
      if (spec.id === 'wechat') {
        const u = new URL(validateEndpointUrl(endpoints.tokenUrl, 'tokenUrl'))
        u.searchParams.set('appid', cfg.clientId)
        if (clientSecret) u.searchParams.set('secret', clientSecret)
        u.searchParams.set('code', code)
        u.searchParams.set('grant_type', 'authorization_code')
        u.searchParams.set('code_verifier', stateRow.verifier)
        tokenBody = await fetchJsonWithTimeout(u.toString(), { method: 'GET' }, secrets)
      } else if (spec.id === 'feishu') {
        tokenHeaders = { 'content-type': 'application/json', accept: 'application/json' }
        tokenBody = await fetchJsonWithTimeout(endpoints.tokenUrl, {
          method: 'POST',
          headers: tokenHeaders,
          body: JSON.stringify({
            grant_type: 'authorization_code',
            app_id: cfg.clientId,
            ...(clientSecret ? { app_secret: clientSecret } : {}),
            code,
            redirect_uri: cfg.redirectUri,
            code_verifier: stateRow.verifier,
          }),
        }, secrets)
      } else {
        const form = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: cfg.redirectUri,
          client_id: cfg.clientId,
          code_verifier: stateRow.verifier,
        })
        if (clientSecret) form.set('client_secret', clientSecret)
        tokenBody = await fetchJsonWithTimeout(endpoints.tokenUrl, {
          method: 'POST',
          headers: tokenHeaders,
          body: form.toString(),
        }, secrets)
      }
      const tokenPayload = (spec.id === 'feishu' && tokenBody?.data && typeof tokenBody.data === 'object') ? tokenBody.data : tokenBody
      const accessToken = str(tokenPayload?.access_token)
      if (!accessToken) fail('sso_login_failed', 401)
      secrets.push(accessToken)
      if (tokenPayload.issuer && cfg.issuer && normalizeIssuer(tokenPayload.issuer) !== normalizeIssuer(cfg.issuer)) {
        fail('sso_issuer_mismatch', 401)
      }

      let userinfo
      if (spec.id === 'wechat') {
        const u = new URL(validateEndpointUrl(endpoints.userinfoUrl, 'userinfoUrl'))
        u.searchParams.set('access_token', accessToken)
        if (str(tokenPayload.openid)) u.searchParams.set('openid', str(tokenPayload.openid))
        userinfo = await fetchJsonWithTimeout(u.toString(), { method: 'GET' }, secrets)
      } else {
        userinfo = await fetchJsonWithTimeout(endpoints.userinfoUrl, {
          method: 'GET',
          headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
        }, secrets)
      }
      if (userinfo?.iss && cfg.issuer && normalizeIssuer(userinfo.iss) !== normalizeIssuer(cfg.issuer)) {
        fail('sso_issuer_mismatch', 401)
      }
      const effectiveIssuer = normalizeIssuer(userinfo?.iss || tokenPayload?.issuer || endpoints.issuer || cfg.issuer)
      identity = extractIdentityFields(spec, effectiveIssuer, userinfo)
      if (cfg.requireVerifiedEmail && identity.email && !identity.emailVerified) {
        fail('sso_email_unverified', 401)
      }
    }

    return loginByIdentity(identity, {
      returnTarget: stateRow.returnTarget,
      resourceKind: stateRow.resourceKind,
      resourceId: stateRow.resourceId,
      issueCompletionCode: params.issueCode === true || params.issue_code === true || params.mode === 'completion_code',
      expectedEmail: str(params.expectedEmail || params.expected_email),
    })
  }

  function errorResponse(error) {
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
    if (error instanceof SsoError) {
      const isLoginFlow = [
        'sso_state_invalid', 'sso_state_reused', 'sso_state_expired',
        'sso_pkce_invalid', 'sso_subject_missing', 'sso_email_mismatch',
        'sso_email_unverified', 'sso_issuer_mismatch', 'sso_not_linked',
        'sso_timeout', 'sso_code_invalid', 'sso_code_reused', 'sso_code_expired',
        'sso_code_missing', 'sso_id_token_invalid', 'sso_id_token_signature_invalid',
        'sso_id_token_audience_invalid', 'sso_id_token_expired', 'sso_id_token_not_yet_valid',
        'sso_id_token_unverifiable', 'sso_principal_disabled', 'sso_login_failed',
      ].includes(error.code)
      return Response.json({
        ok: false,
        code: isLoginFlow ? 'sso_login_failed' : error.code,
        reason: error.code,
        ...(error.extra?.manualBindRequired ? { manualBindRequired: true } : {}),
        ...(error.extra?.identity ? { identity: error.extra.identity } : {}),
      }, { status: error.status, headers })
    }
    return Response.json({ ok: false, code: 'sso_login_failed', reason: 'sso_internal_error' }, { status: 500, headers })
  }

  async function publicHandler(request) {
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
    const url = new URL(request.url)
    try {
      if (url.pathname === '/sso/authorize' && request.method === 'GET') {
        const provider = str(url.searchParams.get('provider'))
        const result = await authorize(provider, Object.fromEntries(url.searchParams))
        return Response.json(result, { headers })
      }
      if (url.pathname === '/sso/callback' && request.method === 'POST') {
        const body = await request.json()
        const provider = str(body?.provider || url.searchParams.get('provider'))
        const result = await callback(provider, { ...Object.fromEntries(url.searchParams), ...body })
        return Response.json(result, { headers })
      }
      return Response.json({ ok: false, code: 'sso_route_not_found' }, { status: 404, headers })
    } catch (error) {
      return errorResponse(error)
    }
  }

  return {
    providers: PROVIDERS,
    providerIds: PROVIDER_IDS,
    listConfigs,
    readProviderConfig,
    saveProviderConfig,
    authorize,
    callback,
    sweepStates,
    cancelState,
    linkIdentity,
    unlinkIdentity,
    listIdentities,
    loginByIdentity,
    exchangeCompletionCode,
    issueExternalSession,
    verifyExternalSession,
    revokePrincipalSessions,
    publicHandler,
    errorResponse,
    close() { closed = true; db.close() },
  }
}

export function mountSsoRoutes(ctx, options = {}) {
  const service = options.service || createSsoService(options)
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + suffix,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        return await handler(request)
      } catch (error) {
        return service.errorResponse(error)
      }
    },
  }))

  route('config', ['GET', 'POST'], async request => {
    if (request.method === 'GET') {
      return Response.json({ ok: true, ...(await service.listConfigs()) }, { headers })
    }
    const body = (await request.json()) ?? {}
    const provider = str(body.provider)
    const updated = await service.saveProviderConfig(provider, body)
    return Response.json({ ok: true, provider: updated }, { headers })
  })

  route('authorize', ['GET'], async request => {
    const url = new URL(request.url)
    const provider = str(url.searchParams.get('provider'))
    return Response.json(await service.authorize(provider, Object.fromEntries(url.searchParams)), { headers })
  })

  route('callback', ['POST'], async request => {
    const url = new URL(request.url)
    const body = (await request.json()) ?? {}
    const provider = str(body.provider || url.searchParams.get('provider'))
    return Response.json(await service.callback(provider, { ...Object.fromEntries(url.searchParams), ...body }), { headers })
  })

  route('exchange', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return Response.json(service.exchangeCompletionCode(body.code), { headers })
  })

  route('link', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return Response.json(service.linkIdentity(body.principalId, body.identity || body), { headers })
  })

  route('unlink', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return Response.json(service.unlinkIdentity(body.principalId, body.identity || body), { headers })
  })

  route('identities', ['GET'], async request => {
    const url = new URL(request.url)
    return Response.json({ ok: true, ...service.listIdentities(url.searchParams.get('principalId') || '') }, { headers })
  })

  route('cancel', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return Response.json({ ok: true, ...service.cancelState(body.state) }, { headers })
  })

  route('session/verify', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return Response.json(service.verifyExternalSession(body.sessionToken || body.token, {
      resourceKind: str(body.resourceKind),
      resourceId: str(body.resourceId),
    }), { headers })
  })

  if (!options.service) ctx.effect(() => () => service.close())
  return service
}
