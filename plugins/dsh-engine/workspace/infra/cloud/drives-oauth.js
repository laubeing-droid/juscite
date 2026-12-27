import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { OAUTH_STATE_TTL_MS, nowIso, sha256Hex } from '../../lib/shared.js'
import { createPkcePair } from '../common.js'

export const DEFAULT_ONEDRIVE_CHUNK_SIZE = 327680 * 10 // 3.2 MiB
export const CLOUD_PROVIDERS = ['google_drive', 'dropbox', 'onedrive']

export const GOOGLE_EXPORT_MIME_TYPES = {
  'application/vnd.google-apps.document': { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: '.docx' },
  'application/vnd.google-apps.spreadsheet': { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: '.xlsx' },
  'application/vnd.google-apps.presentation': { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: '.pptx' },
}

const DEFAULT_API_BASES = {
  google_drive: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    apiUrl: 'https://www.googleapis.com/drive/v3',
    uploadUrl: 'https://www.googleapis.com/upload/drive/v3',
    scope: 'https://www.googleapis.com/auth/drive.readonly',
  },
  dropbox: {
    authUrl: 'https://www.dropbox.com/oauth2/authorize',
    tokenUrl: 'https://api.dropboxapi.com/oauth2/token',
    apiUrl: 'https://api.dropboxapi.com/2',
    contentUrl: 'https://content.dropboxapi.com/2',
    scope: 'files.metadata.read files.content.read',
  },
  onedrive: {
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    apiUrl: 'https://graph.microsoft.com/v1.0',
    scope: 'Files.ReadWrite.All offline_access',
  },
}

const escapeDriveQuery = value => String(value ?? '').replaceAll('\\', '\\\\').replaceAll("'", "\\'")

export const cloudError = (code, status = 400, extra = {}) => Object.assign(new Error(code), { cloudError: true, code, status, ...extra })

export function assertProvider(provider) {
  if (!CLOUD_PROVIDERS.includes(provider)) throw cloudError('cloud_provider_invalid', 400)
}

export function safeJoin(root, relPath) {
  const norm = String(relPath || '').replaceAll('\\', '/').replace(/^\/+/, '')
  if (!norm || norm.split('/').includes('..')) throw cloudError('cloud_path_invalid', 400)
  const base = resolve(root), target = resolve(base, norm)
  if (target !== base && !target.startsWith(base + sep)) throw cloudError('cloud_path_invalid', 400)
  return target
}

export function buildGoogleDriveQuery({ query = '', folderId, pdfOnly = false } = {}) {
  const clauses = ['trashed = false'], trimmed = String(query || '').trim()
  if (trimmed) clauses.push(`name contains '${escapeDriveQuery(trimmed)}'`)
  if (folderId) clauses.push(`'${escapeDriveQuery(folderId)}' in parents`)
  if (pdfOnly) clauses.push(`mimeType = 'application/pdf'`)
  // Fix over org_ref google_drive.ex:60–72: no leading `and`, and spreadsheets/presentations remain visible.
  return clauses.join(' and ')
}

export function openCloudDrivesDb(dataDir) {
  const dir = join(resolve(dataDir), 'modules')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'cloud-drives.sqlite'))
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_accounts(
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, principalId TEXT NOT NULL, scope TEXT NOT NULL,
      accountLabel TEXT, tokenRef TEXT NOT NULL, oauthScope TEXT, expiresAt TEXT,
      enabled INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cloud_oauth_states(
      stateHash TEXT PRIMARY KEY, provider TEXT NOT NULL, principalId TEXT NOT NULL, scope TEXT NOT NULL,
      codeVerifier TEXT NOT NULL, redirectUri TEXT NOT NULL, pendingCode TEXT, expiresAt INTEGER NOT NULL, usedAt INTEGER);
    CREATE TABLE IF NOT EXISTS import_jobs(
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, principalId TEXT NOT NULL, caseId TEXT NOT NULL,
      status TEXT NOT NULL, items TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_plans(
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, accountId TEXT NOT NULL, principalId TEXT NOT NULL,
      localRoot TEXT NOT NULL, remoteRoot TEXT NOT NULL, direction TEXT NOT NULL, conflictPolicy TEXT NOT NULL,
      status TEXT NOT NULL, diffJson TEXT NOT NULL, resultJson TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_baselines(
      planKey TEXT NOT NULL, relPath TEXT NOT NULL, remoteId TEXT, remoteVersion TEXT, remoteMtime INTEGER,
      localSize INTEGER, localMtime INTEGER, localHash TEXT, PRIMARY KEY(planKey, relPath));
  `)
  return db
}

export const endpoints = (st, provider) => ({ ...DEFAULT_API_BASES[provider], ...(st.apiBases[provider] || {}) })

export async function outboundFetch(st, url, init = {}, parentSignal = undefined, customTimeoutMs = st.timeoutMs) {
  const parsed = new URL(url)
  if (st.assertOutbound) st.assertOutbound(parsed.hostname)
  const controller = new AbortController()
  st.activeControllers.add(controller)
  const combinedParent = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal
  const signal = AbortSignal.any([combinedParent, AbortSignal.timeout(customTimeoutMs)])
  try {
    return await st.fetchFn(parsed.toString(), { ...init, signal })
  } catch (error) {
    if (error?.name === 'TimeoutError' || (error?.name === 'AbortError' && !parentSignal?.aborted && !controller.signal.aborted))
      throw cloudError('cloud_request_timeout', 504)
    if (parentSignal?.aborted || controller.signal.aborted) throw cloudError('cloud_request_cancelled', 499)
    throw error
  } finally { st.activeControllers.delete(controller) }
}

export function getAccount(st, accountId, principalId = undefined, requireEnabled = true) {
  const row = st.db.prepare('SELECT * FROM cloud_accounts WHERE id=?').get(accountId)
  if (!row) throw cloudError('cloud_account_not_found', 404)
  if (principalId !== undefined && row.principalId !== principalId) throw cloudError('cloud_forbidden', 403)
  if (requireEnabled && !row.enabled) throw cloudError('cloud_account_disconnected', 409)
  return row
}

export function sanitizeAccount(row) {
  return {
    id: row.id, provider: row.provider, principalId: row.principalId, scope: row.scope,
    accountLabel: row.accountLabel || '', oauthScope: row.oauthScope || '', expiresAt: row.expiresAt || null,
    enabled: !!row.enabled, supportsUpload: row.provider !== 'dropbox',
    capabilities: { import: true, sync: row.provider !== 'dropbox', upload: row.provider !== 'dropbox' },
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  }
}

export async function readTokens(st, tokenRef) {
  if (!st.keychain) throw cloudError('keychain_unavailable', 503)
  const raw = await st.keychain.get(tokenRef)
  if (!raw) throw cloudError('cloud_credentials_missing', 401)
  return JSON.parse(raw)
}

async function writeTokens(st, tokenRef, tokens) {
  if (!st.keychain) throw cloudError('keychain_unavailable', 503)
  await st.keychain.set(tokenRef, JSON.stringify(tokens))
}

async function resolveClientConfig(st, provider, overrideConfig = {}) {
  const clientId = overrideConfig.clientId || overrideConfig.client_id
  const clientSecret = overrideConfig.clientSecret || overrideConfig.client_secret
  const redirectUri = overrideConfig.redirectUri || overrideConfig.redirect_uri
  if (clientId && clientSecret && redirectUri) return { clientId, clientSecret, redirectUri }
  if (st.registry) {
    const state = await st.registry.get(provider)
    const pubId = overrideConfig.clientId || state?.publicConfig?.client_id
    if (!pubId || !state?.configured) throw cloudError('credentials_missing', 400)
  }
  throw cloudError('credentials_missing', 400)
}

export async function startAuthorize(st, { provider, principalId = 'local', scope = 'personal', redirectUri, clientId, clientSecret, oauthScope }) {
  assertProvider(provider)
  const ep = endpoints(st, provider)
  if (!clientId || !clientSecret || !redirectUri) await resolveClientConfig(st, provider, { clientId, clientSecret, redirectUri })
  const state = randomBytes(24).toString('base64url'), { codeVerifier, codeChallenge } = createPkcePair()
  st.db.prepare('INSERT INTO cloud_oauth_states(stateHash,provider,principalId,scope,codeVerifier,redirectUri,pendingCode,expiresAt,usedAt) VALUES(?,?,?,?,?,?,NULL,?,NULL)')
    .run(sha256Hex(state), provider, principalId, scope, codeVerifier, redirectUri, st.now() + OAUTH_STATE_TTL_MS)
  const url = new URL(ep.authUrl)
  for (const [k, v] of [['client_id', clientId], ['redirect_uri', redirectUri], ['response_type', 'code'],
    ['scope', oauthScope || ep.scope], ['state', state], ['code_challenge', codeChallenge], ['code_challenge_method', 'S256']]) url.searchParams.set(k, v)
  if (provider === 'google_drive') { url.searchParams.set('access_type', 'offline'); url.searchParams.set('prompt', 'consent') }
  return { provider, state, authorizationUrl: url.toString(), expiresAt: new Date(st.now() + OAUTH_STATE_TTL_MS).toISOString() }
}

// Called by anonymous exact GET /oauth2/callback seam: ONLY records one-time pending code, never exchanges tokens.
export function recordOAuthCallback(st, { state, code, error }) {
  if (error) return { ok: false, error: 'oauth_provider_denied' }
  if (typeof state !== 'string' || !state || typeof code !== 'string' || !code) return { ok: false, error: 'oauth_callback_invalid' }
  const hash = sha256Hex(state)
  const row = st.db.prepare('SELECT * FROM cloud_oauth_states WHERE stateHash=?').get(hash)
  if (!row || row.usedAt || row.expiresAt <= st.now()) return { ok: false, error: 'oauth_state_invalid' }
  st.db.prepare('UPDATE cloud_oauth_states SET pendingCode=? WHERE stateHash=? AND usedAt IS NULL').run(code, hash)
  return { ok: true, provider: row.provider, requiresAuthenticatedComplete: true }
}

export async function completeAuthorize(st, { provider, state, code, principalId = 'local', scope = 'personal', clientId, clientSecret, accountLabel = '' }) {
  assertProvider(provider)
  if (typeof state !== 'string' || !state) throw cloudError('oauth_state_invalid', 400)
  const hash = sha256Hex(state)
  const row = st.db.prepare('SELECT * FROM cloud_oauth_states WHERE stateHash=?').get(hash)
  if (!row) throw cloudError('oauth_state_invalid', 400)
  if (row.usedAt) throw cloudError('oauth_state_replayed', 409)
  if (row.expiresAt <= st.now()) throw cloudError('oauth_state_expired', 400)
  if (row.provider !== provider) throw cloudError('oauth_state_provider_mismatch', 400)
  if (row.principalId !== principalId || row.scope !== scope) throw cloudError('oauth_actor_mismatch', 403)
  const authCode = code || row.pendingCode
  if (!authCode) throw cloudError('oauth_code_missing', 400)
  // Consume state atomically before token exchange so replay always fails.
  if (!st.db.prepare('UPDATE cloud_oauth_states SET usedAt=?, pendingCode=NULL WHERE stateHash=? AND usedAt IS NULL').run(st.now(), hash).changes)
    throw cloudError('oauth_state_replayed', 409)
  if (!clientId || !clientSecret) throw cloudError('credentials_missing', 400)
  const ep = endpoints(st, provider)
  const res = await outboundFetch(st, ep.tokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: authCode, client_id: clientId, client_secret: clientSecret, redirect_uri: row.redirectUri, code_verifier: row.codeVerifier }).toString(),
  })
  if (!res.ok) throw cloudError('oauth_token_exchange_failed', 502)
  const token = await res.json()
  if (!token.access_token) throw cloudError('oauth_token_invalid', 502)
  const expiresAt = token.expires_in ? new Date(st.now() + Number(token.expires_in) * 1000).toISOString() : null
  const accountId = randomUUID(), tokenRef = `workspace.cloud.${provider}.${accountId}`, stamp = nowIso()
  // Store tokens strictly in keychain (never in SQLite or public JSON).
  await writeTokens(st, tokenRef, {
    access_token: token.access_token, refresh_token: token.refresh_token || null, expires_in: token.expires_in ?? null,
    refresh_token_expires_in: token.refresh_token_expires_in ?? null, expires_at: expiresAt, token_type: token.token_type || 'Bearer',
  })
  st.db.prepare('INSERT INTO cloud_accounts VALUES(?,?,?,?,?,?,?,?,1,?,?)')
    .run(accountId, provider, principalId, scope, accountLabel || '', tokenRef, token.scope || ep.scope, expiresAt, stamp, stamp)
  return sanitizeAccount(getAccount(st, accountId))
}

export async function refreshAccount(st, accountId, { clientId, clientSecret, principalId } = {}) {
  const account = getAccount(st, accountId, principalId, true), flightKey = `${account.provider}:${account.id}`
  if (st.inFlightRefresh.has(flightKey)) return st.inFlightRefresh.get(flightKey)
  const task = (async () => {
    const existing = await readTokens(st, account.tokenRef)
    if (!existing.refresh_token) throw cloudError('cloud_refresh_token_missing', 401)
    if (!clientId || !clientSecret) throw cloudError('credentials_missing', 400)
    const res = await outboundFetch(st, endpoints(st, account.provider).tokenUrl, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: existing.refresh_token, client_id: clientId, client_secret: clientSecret }).toString(),
    })
    if (!res.ok) throw cloudError('cloud_token_refresh_failed', 502)
    const refreshed = await res.json()
    // Re-check account is still enabled so a late refresh cannot resurrect a disconnected grant.
    const latest = st.db.prepare('SELECT * FROM cloud_accounts WHERE id=?').get(accountId)
    if (!latest || !latest.enabled) throw cloudError('cloud_account_disconnected', 409)
    if (!refreshed.access_token) throw cloudError('cloud_token_invalid', 502)
    // Fix over org_ref clouds_auth.ex:110: keep old refresh_token when omitted, tolerate missing refresh_token_expires_in.
    const merged = {
      ...existing, access_token: refreshed.access_token, refresh_token: refreshed.refresh_token || existing.refresh_token,
      expires_in: refreshed.expires_in ?? existing.expires_in ?? null,
      refresh_token_expires_in: refreshed.refresh_token_expires_in ?? existing.refresh_token_expires_in ?? null,
      expires_at: refreshed.expires_in ? new Date(st.now() + Number(refreshed.expires_in) * 1000).toISOString() : existing.expires_at,
    }
    await writeTokens(st, latest.tokenRef, merged)
    st.db.prepare('UPDATE cloud_accounts SET expiresAt=?, updatedAt=? WHERE id=?').run(merged.expires_at, nowIso(), accountId)
    return sanitizeAccount(getAccount(st, accountId))
  })()
  st.inFlightRefresh.set(flightKey, task)
  try { return await task } finally { st.inFlightRefresh.delete(flightKey) }
}

export async function disconnectAccount(st, accountId, principalId = undefined) {
  const row = getAccount(st, accountId, principalId, false)
  st.db.prepare('UPDATE cloud_accounts SET enabled=0, updatedAt=? WHERE id=?').run(nowIso(), accountId)
  for (const ctrl of [...st.activeControllers]) ctrl.abort()
  if (st.keychain) try { await st.keychain.delete(row.tokenRef) } catch {}
  return { disconnected: true, id: accountId, provider: row.provider }
}

export function withdrawPrincipal(st, principalId) {
  const rows = st.db.prepare('SELECT * FROM cloud_accounts WHERE principalId=?').all(principalId)
  st.db.prepare('UPDATE cloud_accounts SET enabled=0, updatedAt=? WHERE principalId=?').run(nowIso(), principalId)
  st.db.prepare('UPDATE cloud_oauth_states SET usedAt=?, pendingCode=NULL WHERE principalId=? AND usedAt IS NULL').run(st.now(), principalId)
  for (const ctrl of [...st.activeControllers]) ctrl.abort()
  for (const row of rows) if (st.keychain) Promise.resolve(st.keychain.delete(row.tokenRef)).catch(() => {})
  return { revokedAccounts: rows.length }
}

export const listAccounts = (st, principalId = undefined, scope = undefined) =>
  st.db.prepare('SELECT * FROM cloud_accounts ORDER BY createdAt DESC').all()
    .filter(r => (principalId === undefined || r.principalId === principalId) && (scope === undefined || r.scope === scope))
    .map(sanitizeAccount)

export async function authBearer(st, accountId, principalId = undefined) {
  const account = getAccount(st, accountId, principalId, true)
  return { account, accessToken: (await readTokens(st, account.tokenRef)).access_token }
}
