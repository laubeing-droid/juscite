import { createPublicKey, verify as cryptoVerify } from 'node:crypto'
import { trimStr } from '../../lib/shared.js'

export const ALLOWED_RETURN_PREFIXES = [
  '/share/guest', '/share/questionnaire', '/share/approval', '/share/material-link',
  '/questionnaire/', '/signing/', '/documents/', '/cases/',
]
export const VALID_RESOURCE_KINDS = new Set(['questionnaire', 'signing', 'document', 'chat', 'case', 'attachment'])
export const VALID_ROLES = new Set(['viewer', 'suggestor', 'editor'])

const FORBIDDEN_OVERRIDE_KEYS = ['userinfoUrl', 'userinfo_url', 'tokenUrl', 'token_url', 'jwksUri', 'jwks_uri', 'authorizeUrl', 'authorize_url']

const makeProvider = (id, label, overrides = {}) => Object.freeze({
  id, label, kind: 'oidc', optional: false, defaultIssuer: '',
  authorizePath: '', tokenPath: '', userinfoPath: '',
  scope: 'openid profile email', subjectField: 'sub', emailField: 'email',
  emailVerifiedField: 'email_verified', needsDiscovery: true, deprecatedDefault: false,
  ...overrides,
})

/**
 * Provider directory: 8 docassemble standard providers + 2 optional social providers.
 * Facebook legacy Graph v3.0 and Azure legacy v1.0 endpoints are NOT hardcoded as defaults.
 */
export const PROVIDERS = Object.freeze({
  google: makeProvider('google', 'Google', {
    defaultIssuer: 'https://accounts.google.com', authorizePath: '/o/oauth2/v2/auth',
    tokenPath: '/token', userinfoPath: '/oauth2/v3/userinfo', jwksPath: '/oauth2/v3/certs',
    scope: 'openid email profile', supportsIdToken: true,
  }),
  facebook: makeProvider('facebook', 'Facebook', {
    kind: 'oauth2', scope: 'public_profile,email', subjectField: 'id',
    emailVerifiedField: null, needsDiscovery: false, deprecatedDefault: true,
    note: '旧版 Facebook Graph v3.0 端点已弃用，请配置当前有效的 authorize/token/userinfo 端点',
  }),
  azure: makeProvider('azure', 'Microsoft Azure AD / Entra ID', {
    subjectField: 'id', fallbackSubjectField: 'sub', emailField: 'mail',
    emailVerifiedField: null, deprecatedDefault: true,
    note: '旧版 Azure AD v1.0 端点已弃用，请配置当前租户 issuer 与端点；无 mail 字段时须人工绑定 subject',
  }),
  auth0: makeProvider('auth0', 'Auth0', {
    authorizePath: '/authorize', tokenPath: '/oauth/token', userinfoPath: '/userinfo',
    fallbackSubjectField: 'user_id', requiresDomain: true,
  }),
  authentik: makeProvider('authentik', 'Authentik', {
    authorizePath: '/application/o/authorize/', tokenPath: '/application/o/token/',
    userinfoPath: '/application/o/userinfo/', usernameField: 'preferred_username', requiresDomain: true,
  }),
  keycloak: makeProvider('keycloak', 'Keycloak', {
    authorizePath: '/realms/{realm}/protocol/openid-connect/auth',
    tokenPath: '/realms/{realm}/protocol/openid-connect/token',
    userinfoPath: '/realms/{realm}/protocol/openid-connect/userinfo',
    usernameField: 'preferred_username', requiresDomain: true, requiresRealm: true,
  }),
  zitadel: makeProvider('zitadel', 'Zitadel', {
    authorizePath: '/oauth/v2/authorize', tokenPath: '/oauth/v2/token',
    userinfoPath: '/oidc/v1/userinfo', scope: 'openid email profile', requiresDomain: true,
  }),
  miniorange: makeProvider('miniorange', 'MiniOrange', {
    kind: 'oauth2', authorizePath: '/wp-json/moserver/authorize',
    tokenPath: '/wp-json/moserver/token', userinfoPath: '/wp-json/moserver/resource',
    subjectField: 'id', emailVerifiedField: null, needsDiscovery: false, requiresDomain: true,
  }),
  wechat: makeProvider('wechat', '微信（WeChat）', {
    kind: 'wechat', optional: true, scope: 'snsapi_login',
    subjectField: 'unionid', fallbackSubjectField: 'openid',
    emailVerifiedField: null, needsDiscovery: false, contract: 'legal_rules_wechat_oauth2',
    note: '可选社交登录（微信 OAuth2 契约：appid/secret/unionid|openid），须显式配置端点与凭据',
  }),
  feishu: makeProvider('feishu', '飞书（Feishu/Lark）', {
    kind: 'feishu', optional: true, scope: 'contact:user.base:readonly',
    subjectField: 'union_id', fallbackSubjectField: 'open_id',
    emailVerifiedField: null, needsDiscovery: false, contract: 'legal_rules_feishu_oauth2',
    note: '可选社交登录（飞书 OAuth2 契约：app_id/app_secret/union_id|open_id），须显式配置端点与凭据',
  }),
})

export const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDERS))

export class SsoError extends Error {
  constructor(code, status = 400, extra = {}) {
    super(code); this.code = code; this.status = status; this.extra = extra
  }
}

export const ssoFail = (code, status = 400, extra = {}) => { throw new SsoError(code, status, extra) }
export const normalizeIssuer = (iss) => trimStr(iss).replace(/\/+$/, '')
export const normalizeEmail = (value) => {
  const email = trimStr(value).toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : ''
}

const isLoopbackHost = (h) => h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]'

export function validateEndpointUrl(raw, label) {
  const value = trimStr(raw)
  if (!value) return ''
  let parsed
  try { parsed = new URL(value) } catch { ssoFail('sso_config_invalid', 400, { field: label }) }
  if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))) return parsed.toString()
  ssoFail('sso_endpoint_insecure', 400, { field: label })
}

export function validateReturnTarget(target, { resourceKind, resourceId, allowedPrefixes = ALLOWED_RETURN_PREFIXES } = {}) {
  const value = trimStr(target)
  if (!value) return ''
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\0\r\n]/.test(value)) ssoFail('sso_return_target_invalid', 400)
  let parsed
  try { parsed = new URL(value, 'http://127.0.0.1') } catch { ssoFail('sso_return_target_invalid', 400) }
  if (parsed.origin !== 'http://127.0.0.1') ssoFail('sso_return_target_invalid', 400)
  const { pathname, searchParams } = parsed
  if (!allowedPrefixes.some((p) => pathname === p || pathname.startsWith(p))) ssoFail('sso_return_target_invalid', 400)
  if (resourceId) {
    const idParam = searchParams.get('resourceId') || searchParams.get('id')
    const matchesPath = pathname.includes('/' + resourceId) || pathname.includes('/' + encodeURIComponent(resourceId))
    if (idParam && idParam !== resourceId) ssoFail('sso_return_target_invalid', 400)
    if (!idParam && (pathname.startsWith('/questionnaire/') || pathname.startsWith('/signing/')) && !matchesPath) ssoFail('sso_return_target_invalid', 400)
  }
  if (resourceKind && (resourceKind === 'questionnaire' || resourceKind === 'signing')) {
    const kindParam = searchParams.get('kind')
    if (kindParam && kindParam !== resourceKind) ssoFail('sso_return_target_invalid', 400)
  }
  return pathname + parsed.search
}

export function scrubSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[REDACTED]')
  return out.replace(/(access_token|id_token|client_secret|refresh_token)=([^&\s]+)/gi, '$1=[REDACTED]').slice(0, 300)
}

function decodeBase64UrlJson(segment) {
  try { return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) }
  catch { ssoFail('sso_id_token_invalid', 401) }
}

export function verifyJwtWithJwks(token, jwks, { expectedAudience, expectedIssuer, nowSec }) {
  if (typeof token !== 'string') ssoFail('sso_id_token_invalid', 401)
  const parts = token.split('.')
  if (parts.length !== 3 || parts.some((p) => !p)) ssoFail('sso_id_token_invalid', 401)
  const [headerB64, payloadB64, sigB64] = parts
  const header = decodeBase64UrlJson(headerB64), payload = decodeBase64UrlJson(payloadB64)
  const alg = trimStr(header?.alg)
  if (!['RS256', 'ES256'].includes(alg)) ssoFail('sso_id_token_invalid', 401)
  const keys = Array.isArray(jwks?.keys) ? jwks.keys : (Array.isArray(jwks) ? jwks : [])
  if (keys.length === 0) ssoFail('sso_id_token_unverifiable', 401)
  const candidates = header.kid ? keys.filter((k) => k?.kid === header.kid) : keys
  if (candidates.length === 0) ssoFail('sso_id_token_invalid', 401)
  const signedData = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii')
  const signature = Buffer.from(sigB64, 'base64url')
  const verified = candidates.some((jwk) => {
    try {
      const publicKey = createPublicKey({ key: jwk, format: 'jwk' })
      return alg === 'RS256'
        ? cryptoVerify('RSA-SHA256', signedData, publicKey, signature)
        : cryptoVerify('sha256', signedData, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
    } catch { return false }
  })
  if (!verified) ssoFail('sso_id_token_signature_invalid', 401)
  const aud = payload?.aud
  if (!expectedAudience || !(Array.isArray(aud) ? aud.includes(expectedAudience) : aud === expectedAudience)) ssoFail('sso_id_token_audience_invalid', 401)
  const tokenIss = normalizeIssuer(payload?.iss), expIss = normalizeIssuer(expectedIssuer)
  const aliases = expIss === 'https://accounts.google.com' ? new Set(['https://accounts.google.com', 'accounts.google.com']) : new Set([expIss])
  if (!tokenIss || (expIss && !aliases.has(tokenIss))) ssoFail('sso_issuer_mismatch', 401)
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) ssoFail('sso_id_token_expired', 401)
  if (typeof payload?.nbf === 'number' && payload.nbf > nowSec + 60) ssoFail('sso_id_token_not_yet_valid', 401)
  if (!trimStr(payload?.sub)) ssoFail('sso_subject_missing', 401)
  return payload
}

export function buildAbsoluteUrl(base, pathTemplate, realm) {
  const cleanBase = trimStr(base).replace(/\/+$/, '')
  const cleanPath = trimStr(pathTemplate).replace('{realm}', encodeURIComponent(trimStr(realm)))
  if (!cleanBase || !cleanPath) return ''
  return /^https?:\/\//i.test(cleanPath) ? cleanPath : cleanBase + (cleanPath.startsWith('/') ? cleanPath : '/' + cleanPath)
}

export const hasForbiddenOverrideParams = (params) =>
  Boolean(params && typeof params === 'object' && FORBIDDEN_OVERRIDE_KEYS.some((k) => params[k] !== undefined && params[k] !== null && trimStr(params[k]) !== ''))

export function deriveProviderState(spec, cfg, hasSecret) {
  const hasEndpoints = Boolean(cfg.authorizeUrl && cfg.tokenUrl && cfg.userinfoUrl)
    || Boolean(cfg.issuer && spec.needsDiscovery) || (spec.id === 'google' && Boolean(cfg.jwksUri || cfg.jwks))
  const hasClient = Boolean(cfg.clientId)
  if (cfg.enabled === true && hasClient && hasEndpoints) return 'configured'
  if (spec.deprecatedDefault || (hasClient && !hasEndpoints) || (cfg.enabled === true && !hasClient) || hasSecret || hasClient || cfg.issuer || cfg.authorizeUrl) return 'needs_config'
  return 'unconfigured'
}

export const isAbortOrTimeout = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.code === 'ABORT_ERR'

export function extractIdentityFields(spec, issuer, userinfo) {
  const env = (spec.id === 'feishu' && userinfo?.data && typeof userinfo.data === 'object') ? userinfo.data : userinfo
  const subject = trimStr(env?.[spec.subjectField] ?? (spec.fallbackSubjectField ? env?.[spec.fallbackSubjectField] : '') ?? env?.sub)
  if (!subject) ssoFail('sso_subject_missing', 401)
  const rawEmail = trimStr(env?.[spec.emailField] ?? (spec.usernameField && trimStr(env?.[spec.usernameField]).includes('@') ? env?.[spec.usernameField] : ''))
  const email = normalizeEmail(rawEmail)
  const emailVerified = spec.emailVerifiedField ? env?.[spec.emailVerifiedField] === true : false
  const displayName = trimStr(env?.name || env?.displayName || env?.nickname || env?.preferred_username || subject)
  return { provider: spec.id, issuer: normalizeIssuer(issuer), subject, email: email || null, emailVerified, displayName }
}

export const SSO_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS principals(id TEXT PRIMARY KEY, displayName TEXT, emailNorm TEXT UNIQUE, disabledAt INTEGER, createdAt INTEGER);
  CREATE TABLE IF NOT EXISTS memberships(principalId TEXT PRIMARY KEY, role TEXT);
  CREATE TABLE IF NOT EXISTS identities(principalId TEXT NOT NULL, provider TEXT NOT NULL, issuer TEXT NOT NULL, subject TEXT NOT NULL, linkedAt TEXT NOT NULL, PRIMARY KEY(provider, issuer, subject));
  CREATE TABLE IF NOT EXISTS sso_states(stateHash TEXT PRIMARY KEY, provider TEXT NOT NULL, verifier TEXT NOT NULL, returnTarget TEXT, resourceKind TEXT, resourceId TEXT, expiresAt TEXT NOT NULL, consumedAt TEXT);
  CREATE TABLE IF NOT EXISTS sso_completion_codes(codeHash TEXT PRIMARY KEY, principalId TEXT NOT NULL, provider TEXT NOT NULL, issuer TEXT NOT NULL, subject TEXT NOT NULL, resourceKind TEXT, resourceId TEXT, returnTarget TEXT, expiresAt INTEGER NOT NULL, consumedAt INTEGER);
  CREATE TABLE IF NOT EXISTS sso_configs(provider TEXT PRIMARY KEY, configJson TEXT NOT NULL, updatedAt TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS external_sessions(id TEXT PRIMARY KEY, principalId TEXT NOT NULL, source TEXT NOT NULL, provider TEXT, issuer TEXT, subject TEXT, resourceKind TEXT, resourceId TEXT, role TEXT NOT NULL, returnTarget TEXT, tokenHash TEXT UNIQUE NOT NULL, expiresAt INTEGER NOT NULL, revokedAt INTEGER, createdAt INTEGER NOT NULL);
  CREATE TRIGGER IF NOT EXISTS sso_principal_disabled AFTER UPDATE OF disabledAt ON principals WHEN NEW.disabledAt IS NOT NULL BEGIN
    UPDATE external_sessions SET revokedAt = NEW.disabledAt WHERE principalId = NEW.id AND revokedAt IS NULL;
  END;
`
