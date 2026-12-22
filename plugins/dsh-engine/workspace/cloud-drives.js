/**
 * Three-cloud import & two-cloud bidirectional sync service.
 *
 * Provenance / License (AGPL-3.0 — do NOT relabel as MIT):
 *   Adapted from response-schema (AGPL-3.0):
 *     lib/response-schema_doc/cloud_import/providers.ex
 *     lib/response-schema_doc/cloud_import/clouds_auth.ex
 *     lib/response-schema_doc/cloud_import/providers/google_drive.ex
 *     lib/response-schema_doc/cloud_import/providers/dropbox.ex
 *     lib/response-schema_doc/cloud_import/providers/onedrive.ex
 *     lib/response-schema_doc_web/router.ex:588-637
 *   Bug fixes over upstream response-schema:
 *     - google_drive.ex:60: fixes leading `and` when query is empty; escapes
 *       single quotes; stops excluding spreadsheets/presentations.
 *     - dropbox.ex:47: preserves `has_more` and `cursor` for pagination.
 *     - onedrive.ex:30: uses Graph `value` and `@odata.nextLink` pagination.
 *     - clouds_auth.ex:110: implements all 3 providers (Dropbox/OneDrive
 *       uncommented), consumes state once, preserves existing refresh_token
 *       when omitted, handles missing refresh_token_expires_in without crash.
 *   Note: Dropbox has NO upload implementation and is truthfully marked
 *   import-only (supportsUpload: false).
 */

import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rejectIntegration } from './integrations.js'

const WORKER_PATH = join(resolve(fileURLToPath(new URL('.', import.meta.url))), 'cloud-drive-worker.py')
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_ONEDRIVE_CHUNK_SIZE = 327680 * 10 // 3.2 MiB

export const CLOUD_PROVIDERS = ['google_drive', 'dropbox', 'onedrive']

export const GOOGLE_EXPORT_MIME_TYPES = {
  'application/vnd.google-apps.document': {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: '.docx',
  },
  'application/vnd.google-apps.spreadsheet': {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: '.xlsx',
  },
  'application/vnd.google-apps.presentation': {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ext: '.pptx',
  },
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

const sha256Hex = value => createHash('sha256').update(value).digest('hex')
const b64url = buf => buf.toString('base64url')
const escapeDriveQuery = value => String(value ?? '').replaceAll('\\', '\\\\').replaceAll("'", "\\'")
const escapeODataQuery = value => String(value ?? '').replaceAll("'", "''")
const nowIso = () => new Date().toISOString()

function cloudError(code, status = 400, extra = {}) {
  return Object.assign(new Error(code), { cloudError: true, code, status, ...extra })
}

function assertProvider(provider) {
  if (!CLOUD_PROVIDERS.includes(provider)) throw cloudError('cloud_provider_invalid', 400)
}

function safeJoin(root, relPath) {
  const norm = String(relPath || '').replaceAll('\\', '/').replace(/^\/+/, '')
  if (!norm || norm.split('/').includes('..')) throw cloudError('cloud_path_invalid', 400)
  const base = resolve(root)
  const target = resolve(base, norm)
  if (target !== base && !target.startsWith(base + sep)) throw cloudError('cloud_path_invalid', 400)
  return target
}

function scanLocalDir(localRoot) {
  const map = new Map()
  if (!localRoot || !existsSync(localRoot)) return map
  const base = resolve(localRoot)
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (['.recycle', '.sync-conflicts', '.tmp'].includes(entry.name)) continue
      if (entry.name.startsWith('~') || entry.name.endsWith('.syncpart')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        const rel = relative(base, full).replaceAll('\\', '/')
        const st = statSync(full)
        const hash = st.size > 0 ? sha256Hex(readFileSync(full)) : ''
        map.set(rel, { path: rel, fullPath: full, size: st.size, mtime: st.mtimeMs, hash })
      }
    }
  }
  walk(base)
  return map
}

function recycleLocalFile(localRoot, relPath, tag = 'deleted') {
  const src = safeJoin(localRoot, relPath)
  if (!existsSync(src)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const destDir = join(resolve(localRoot), '.recycle', `${stamp}_${tag}`)
  const dest = safeJoin(destDir, relPath)
  mkdirSync(resolve(dest, '..'), { recursive: true })
  renameSync(src, dest)
  return relative(resolve(localRoot), dest).replaceAll('\\', '/')
}

function writeAtomic(targetPath, buffer) {
  mkdirSync(resolve(targetPath, '..'), { recursive: true })
  const tmp = `${targetPath}.${randomUUID()}.syncpart`
  writeFileSync(tmp, buffer)
  renameSync(tmp, targetPath)
}

export function buildGoogleDriveQuery({ query = '', folderId, pdfOnly = false } = {}) {
  const clauses = ['trashed = false']
  const trimmed = String(query || '').trim()
  if (trimmed) clauses.push(`name contains '${escapeDriveQuery(trimmed)}'`)
  if (folderId) clauses.push(`'${escapeDriveQuery(folderId)}' in parents`)
  if (pdfOnly) clauses.push(`mimeType = 'application/pdf'`)
  // Fix over response-schema google_drive.ex:60–72: no leading `and`, and spreadsheets/presentations remain visible.
  return clauses.join(' and ')
}

export function createCloudDrivesService({
  dataDir,
  keychain,
  registry,
  registerMaterial,
  assertOutbound,
  fetchFn = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  apiBases = {},
  chunkSize = DEFAULT_ONEDRIVE_CHUNK_SIZE,
  workerScript = WORKER_PATH,
  now = () => Date.now(),
}) {
  const dir = join(resolve(dataDir), 'modules')
  mkdirSync(dir, { recursive: true })
  const stagingRoot = join(resolve(dataDir), 'cloud-imports')
  mkdirSync(stagingRoot, { recursive: true })
  const db = new DatabaseSync(join(dir, 'cloud-drives.sqlite'))
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_accounts(
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      principalId TEXT NOT NULL,
      scope TEXT NOT NULL,
      accountLabel TEXT,
      tokenRef TEXT NOT NULL,
      oauthScope TEXT,
      expiresAt TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cloud_oauth_states(
      stateHash TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      principalId TEXT NOT NULL,
      scope TEXT NOT NULL,
      codeVerifier TEXT NOT NULL,
      redirectUri TEXT NOT NULL,
      pendingCode TEXT,
      expiresAt INTEGER NOT NULL,
      usedAt INTEGER
    );
    CREATE TABLE IF NOT EXISTS import_jobs(
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      principalId TEXT NOT NULL,
      caseId TEXT NOT NULL,
      status TEXT NOT NULL,
      items TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_plans(
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      accountId TEXT NOT NULL,
      principalId TEXT NOT NULL,
      localRoot TEXT NOT NULL,
      remoteRoot TEXT NOT NULL,
      direction TEXT NOT NULL,
      conflictPolicy TEXT NOT NULL,
      status TEXT NOT NULL,
      diffJson TEXT NOT NULL,
      resultJson TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_baselines(
      planKey TEXT NOT NULL,
      relPath TEXT NOT NULL,
      remoteId TEXT,
      remoteVersion TEXT,
      remoteMtime INTEGER,
      localSize INTEGER,
      localMtime INTEGER,
      localHash TEXT,
      PRIMARY KEY(planKey, relPath)
    );
  `)

  const inFlightRefresh = new Map()
  const activeControllers = new Set()

  function endpoints(provider) {
    return { ...DEFAULT_API_BASES[provider], ...(apiBases[provider] || {}) }
  }

  function makeSignal(parentSignal, ms = timeoutMs) {
    const t = AbortSignal.timeout(ms)
    return parentSignal ? AbortSignal.any([parentSignal, t]) : t
  }

  async function outboundFetch(url, init = {}, parentSignal = undefined, customTimeoutMs = timeoutMs) {
    const parsed = new URL(url)
    if (assertOutbound) assertOutbound(parsed.hostname)
    const controller = new AbortController()
    activeControllers.add(controller)
    const signal = makeSignal(parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal, customTimeoutMs)
    try {
      return await fetchFn(parsed.toString(), { ...init, signal })
    } catch (error) {
      if (error?.name === 'TimeoutError' || (error?.name === 'AbortError' && !parentSignal?.aborted && !controller.signal.aborted)) {
        throw cloudError('cloud_request_timeout', 504)
      }
      if (parentSignal?.aborted || controller.signal.aborted) {
        throw cloudError('cloud_request_cancelled', 499)
      }
      throw error
    } finally {
      activeControllers.delete(controller)
    }
  }

  function getAccount(accountId, principalId = undefined, requireEnabled = true) {
    const row = db.prepare('SELECT * FROM cloud_accounts WHERE id=?').get(accountId)
    if (!row) throw cloudError('cloud_account_not_found', 404)
    if (principalId !== undefined && row.principalId !== principalId) throw cloudError('cloud_forbidden', 403)
    if (requireEnabled && !row.enabled) throw cloudError('cloud_account_disconnected', 409)
    return row
  }

  function sanitizeAccount(row) {
    return {
      id: row.id,
      provider: row.provider,
      principalId: row.principalId,
      scope: row.scope,
      accountLabel: row.accountLabel || '',
      oauthScope: row.oauthScope || '',
      expiresAt: row.expiresAt || null,
      enabled: !!row.enabled,
      supportsUpload: row.provider !== 'dropbox',
      capabilities: {
        import: true,
        sync: row.provider !== 'dropbox',
        upload: row.provider !== 'dropbox',
      },
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }

  async function readTokens(tokenRef) {
    if (!keychain) throw cloudError('keychain_unavailable', 503)
    const raw = await keychain.get(tokenRef)
    if (!raw) throw cloudError('cloud_credentials_missing', 401)
    return JSON.parse(raw)
  }

  async function writeTokens(tokenRef, tokens) {
    if (!keychain) throw cloudError('keychain_unavailable', 503)
    await keychain.set(tokenRef, JSON.stringify(tokens))
  }

  async function resolveClientConfig(provider, overrideConfig = {}) {
    const clientId = overrideConfig.clientId || overrideConfig.client_id
    const clientSecret = overrideConfig.clientSecret || overrideConfig.client_secret
    const redirectUri = overrideConfig.redirectUri || overrideConfig.redirect_uri
    if (clientId && clientSecret && redirectUri) {
      return { clientId, clientSecret, redirectUri }
    }
    if (registry) {
      const state = await registry.get(provider)
      const pubId = overrideConfig.clientId || state?.publicConfig?.client_id
      if (!pubId || !state?.configured) throw cloudError('credentials_missing', 400)
    }
    throw cloudError('credentials_missing', 400)
  }

  async function startAuthorize({ provider, principalId = 'local', scope = 'personal', redirectUri, clientId, clientSecret, oauthScope }) {
    assertProvider(provider)
    const ep = endpoints(provider)
    if (!clientId || !clientSecret || !redirectUri) {
      await resolveClientConfig(provider, { clientId, clientSecret, redirectUri })
    }
    const state = b64url(randomBytes(24))
    const codeVerifier = b64url(randomBytes(32))
    const codeChallenge = b64url(createHash('sha256').update(codeVerifier).digest())
    db.prepare('INSERT INTO cloud_oauth_states(stateHash,provider,principalId,scope,codeVerifier,redirectUri,pendingCode,expiresAt,usedAt) VALUES(?,?,?,?,?,?,NULL,?,NULL)')
      .run(sha256Hex(state), provider, principalId, scope, codeVerifier, redirectUri, now() + OAUTH_STATE_TTL_MS)
    const url = new URL(ep.authUrl)
    url.searchParams.set('client_id', clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', oauthScope || ep.scope)
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', codeChallenge)
    url.searchParams.set('code_challenge_method', 'S256')
    if (provider === 'google_drive') {
      url.searchParams.set('access_type', 'offline')
      url.searchParams.set('prompt', 'consent')
    }
    return { provider, state, authorizationUrl: url.toString(), expiresAt: new Date(now() + OAUTH_STATE_TTL_MS).toISOString() }
  }

  // Called by anonymous exact GET /oauth2/callback seam: ONLY records one-time pending code, never exchanges tokens.
  function recordOAuthCallback({ state, code, error }) {
    if (error) return { ok: false, error: 'oauth_provider_denied' }
    if (typeof state !== 'string' || !state || typeof code !== 'string' || !code) {
      return { ok: false, error: 'oauth_callback_invalid' }
    }
    const hash = sha256Hex(state)
    const row = db.prepare('SELECT * FROM cloud_oauth_states WHERE stateHash=?').get(hash)
    if (!row || row.usedAt || row.expiresAt <= now()) return { ok: false, error: 'oauth_state_invalid' }
    db.prepare('UPDATE cloud_oauth_states SET pendingCode=? WHERE stateHash=? AND usedAt IS NULL').run(code, hash)
    return { ok: true, provider: row.provider, requiresAuthenticatedComplete: true }
  }

  async function completeAuthorize({ provider, state, code, principalId = 'local', scope = 'personal', clientId, clientSecret, accountLabel = '' }) {
    assertProvider(provider)
    if (typeof state !== 'string' || !state) throw cloudError('oauth_state_invalid', 400)
    const hash = sha256Hex(state)
    const row = db.prepare('SELECT * FROM cloud_oauth_states WHERE stateHash=?').get(hash)
    if (!row) throw cloudError('oauth_state_invalid', 400)
    if (row.usedAt) throw cloudError('oauth_state_replayed', 409)
    if (row.expiresAt <= now()) throw cloudError('oauth_state_expired', 400)
    if (row.provider !== provider) throw cloudError('oauth_state_provider_mismatch', 400)
    if (row.principalId !== principalId || row.scope !== scope) throw cloudError('oauth_actor_mismatch', 403)
    const authCode = code || row.pendingCode
    if (!authCode) throw cloudError('oauth_code_missing', 400)
    // Consume state atomically before token exchange so replay always fails.
    const consumed = db.prepare('UPDATE cloud_oauth_states SET usedAt=?, pendingCode=NULL WHERE stateHash=? AND usedAt IS NULL')
      .run(now(), hash)
    if (!consumed.changes) throw cloudError('oauth_state_replayed', 409)
    if (!clientId || !clientSecret) throw cloudError('credentials_missing', 400)

    const ep = endpoints(provider)
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: authCode,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: row.redirectUri,
      code_verifier: row.codeVerifier,
    })
    const res = await outboundFetch(ep.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    })
    if (!res.ok) throw cloudError('oauth_token_exchange_failed', 502)
    const token = await res.json()
    if (!token.access_token) throw cloudError('oauth_token_invalid', 502)
    const expiresAt = token.expires_in ? new Date(now() + Number(token.expires_in) * 1000).toISOString() : null
    const accountId = randomUUID()
    const tokenRef = `workspace.cloud.${provider}.${accountId}`
    // Store tokens strictly in keychain (never in SQLite or public JSON).
    await writeTokens(tokenRef, {
      access_token: token.access_token,
      refresh_token: token.refresh_token || null,
      expires_in: token.expires_in ?? null,
      refresh_token_expires_in: token.refresh_token_expires_in ?? null,
      expires_at: expiresAt,
      token_type: token.token_type || 'Bearer',
    })
    const stamp = nowIso()
    db.prepare('INSERT INTO cloud_accounts VALUES(?,?,?,?,?,?,?,?,1,?,?)')
      .run(accountId, provider, principalId, scope, accountLabel || '', tokenRef, token.scope || ep.scope, expiresAt, stamp, stamp)
    return sanitizeAccount(getAccount(accountId))
  }

  async function refreshAccount(accountId, { clientId, clientSecret, principalId } = {}) {
    const account = getAccount(accountId, principalId, true)
    const flightKey = `${account.provider}:${account.id}`
    if (inFlightRefresh.has(flightKey)) return inFlightRefresh.get(flightKey)
    const task = (async () => {
      const existing = await readTokens(account.tokenRef)
      if (!existing.refresh_token) throw cloudError('cloud_refresh_token_missing', 401)
      if (!clientId || !clientSecret) throw cloudError('credentials_missing', 400)
      const ep = endpoints(account.provider)
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: existing.refresh_token,
        client_id: clientId,
        client_secret: clientSecret,
      })
      const res = await outboundFetch(ep.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      })
      if (!res.ok) throw cloudError('cloud_token_refresh_failed', 502)
      const refreshed = await res.json()
      // Re-check account is still enabled so a late refresh cannot resurrect a disconnected grant.
      const latest = db.prepare('SELECT * FROM cloud_accounts WHERE id=?').get(accountId)
      if (!latest || !latest.enabled) throw cloudError('cloud_account_disconnected', 409)
      if (!refreshed.access_token) throw cloudError('cloud_token_invalid', 502)
      // Fix over response-schema clouds_auth.ex:110: keep old refresh_token when omitted, tolerate missing refresh_token_expires_in.
      const merged = {
        ...existing,
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token || existing.refresh_token,
        expires_in: refreshed.expires_in ?? existing.expires_in ?? null,
        refresh_token_expires_in: refreshed.refresh_token_expires_in ?? existing.refresh_token_expires_in ?? null,
        expires_at: refreshed.expires_in ? new Date(now() + Number(refreshed.expires_in) * 1000).toISOString() : existing.expires_at,
      }
      await writeTokens(latest.tokenRef, merged)
      db.prepare('UPDATE cloud_accounts SET expiresAt=?, updatedAt=? WHERE id=?').run(merged.expires_at, nowIso(), accountId)
      return sanitizeAccount(getAccount(accountId))
    })()
    inFlightRefresh.set(flightKey, task)
    try { return await task }
    finally { inFlightRefresh.delete(flightKey) }
  }

  async function disconnectAccount(accountId, principalId = undefined) {
    const row = getAccount(accountId, principalId, false)
    db.prepare('UPDATE cloud_accounts SET enabled=0, updatedAt=? WHERE id=?').run(nowIso(), accountId)
    for (const ctrl of [...activeControllers]) ctrl.abort()
    if (keychain) {
      try { await keychain.delete(row.tokenRef) } catch {}
    }
    return { disconnected: true, id: accountId, provider: row.provider }
  }

  function withdrawPrincipal(principalId) {
    const rows = db.prepare('SELECT * FROM cloud_accounts WHERE principalId=?').all(principalId)
    db.prepare('UPDATE cloud_accounts SET enabled=0, updatedAt=? WHERE principalId=?').run(nowIso(), principalId)
    db.prepare('UPDATE cloud_oauth_states SET usedAt=?, pendingCode=NULL WHERE principalId=? AND usedAt IS NULL').run(now(), principalId)
    for (const ctrl of [...activeControllers]) ctrl.abort()
    for (const row of rows) {
      if (keychain) Promise.resolve(keychain.delete(row.tokenRef)).catch(() => {})
    }
    return { revokedAccounts: rows.length }
  }

  function listAccounts(principalId = undefined, scope = undefined) {
    const rows = db.prepare('SELECT * FROM cloud_accounts ORDER BY createdAt DESC').all()
    return rows
      .filter(r => (principalId === undefined || r.principalId === principalId) && (scope === undefined || r.scope === scope))
      .map(sanitizeAccount)
  }

  async function authBearer(accountId, principalId = undefined) {
    const account = getAccount(accountId, principalId, true)
    const tokens = await readTokens(account.tokenRef)
    return { account, accessToken: tokens.access_token }
  }

  async function listFiles({ accountId, principalId, query = '', folderId, pageToken, cursor, nextLink, pageSize = 100, pdfOnly = false, signal }) {
    const { account, accessToken } = await authBearer(accountId, principalId)
    const ep = endpoints(account.provider)
    const headers = { authorization: `Bearer ${accessToken}` }

    if (account.provider === 'google_drive') {
      const url = new URL(`${ep.apiUrl}/files`)
      url.searchParams.set('pageSize', String(pageSize))
      url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,modifiedTime,version,parents,webViewLink)')
      url.searchParams.set('q', buildGoogleDriveQuery({ query, folderId, pdfOnly }))
      if (pageToken) url.searchParams.set('pageToken', pageToken)
      const res = await outboundFetch(url.toString(), { headers }, signal)
      if (!res.ok) throw cloudError('cloud_list_failed', res.status === 429 ? 429 : 502)
      const data = await res.json()
      return {
        provider: 'google_drive',
        files: (data.files || []).map(f => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: Number(f.size || 0),
          modifiedTime: f.modifiedTime || null,
          version: String(f.version || f.modifiedTime || ''),
          isFolder: f.mimeType === 'application/vnd.google-apps.folder',
          webUrl: f.webViewLink || null,
        })),
        nextPageToken: data.nextPageToken || null,
        hasMore: Boolean(data.nextPageToken),
      }
    }

    if (account.provider === 'dropbox') {
      const isContinue = Boolean(cursor)
      const url = isContinue ? `${ep.apiUrl}/files/list_folder/continue` : `${ep.apiUrl}/files/list_folder`
      const body = isContinue
        ? { cursor }
        : { path: folderId || '', recursive: false, include_deleted: false, limit: pageSize }
      const res = await outboundFetch(url, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }, signal)
      if (!res.ok) throw cloudError('cloud_list_failed', res.status === 429 ? 429 : 502)
      const data = await res.json()
      // Fix over response-schema dropbox.ex:47: preserve has_more and cursor for pagination.
      let entries = data.entries || []
      if (query) entries = entries.filter(e => String(e.name || '').toLowerCase().includes(String(query).toLowerCase()))
      if (pdfOnly) entries = entries.filter(e => e['.tag'] === 'file' && String(e.name || '').toLowerCase().endsWith('.pdf'))
      return {
        provider: 'dropbox',
        files: entries.map(e => ({
          id: e.id || e.path_lower,
          path: e.path_display || e.path_lower,
          name: e.name,
          mimeType: String(e.name || '').toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
          size: Number(e.size || 0),
          modifiedTime: e.server_modified || null,
          version: String(e.rev || e.content_hash || ''),
          isFolder: e['.tag'] === 'folder',
        })),
        cursor: data.cursor || null,
        has_more: Boolean(data.has_more),
        hasMore: Boolean(data.has_more),
      }
    }

    // onedrive — fix over response-schema onedrive.ex:30: use Graph `value` and `@odata.nextLink`.
    let targetUrl
    if (nextLink) {
      targetUrl = nextLink
    } else if (query) {
      targetUrl = `${ep.apiUrl}/me/drive/root/search(q='${encodeURIComponent(escapeODataQuery(query))}')?$top=${pageSize}`
    } else if (folderId && folderId !== 'root') {
      targetUrl = `${ep.apiUrl}/me/drive/items/${encodeURIComponent(folderId)}/children?$top=${pageSize}`
    } else {
      targetUrl = `${ep.apiUrl}/me/drive/root/children?$top=${pageSize}`
    }
    const res = await outboundFetch(targetUrl, { headers }, signal)
    if (!res.ok) throw cloudError('cloud_list_failed', res.status === 429 ? 429 : 502)
    const data = await res.json()
    let entries = data.value || []
    if (pdfOnly) entries = entries.filter(e => !e.folder && String(e.name || '').toLowerCase().endsWith('.pdf'))
    return {
      provider: 'onedrive',
      files: entries.map(e => ({
        id: e.id,
        name: e.name,
        mimeType: e.file?.mimeType || (e.folder ? 'application/vnd.microsoft.folder' : 'application/octet-stream'),
        size: Number(e.size || 0),
        modifiedTime: e.lastModifiedDateTime || e.fileSystemInfo?.lastModifiedDateTime || null,
        version: String(e.eTag || e.cTag || e.lastModifiedDateTime || ''),
        isFolder: Boolean(e.folder),
        webUrl: e.webUrl || null,
      })),
      '@odata.nextLink': data['@odata.nextLink'] || null,
      hasMore: Boolean(data['@odata.nextLink']),
    }
  }

  async function listAllFiles({ accountId, principalId, query = '', folderId, pdfOnly = false, maxPages = 20, signal }) {
    const items = []
    let pageToken, cursor, nextLink
    for (let i = 0; i < maxPages; i++) {
      const page = await listFiles({ accountId, principalId, query, folderId, pageToken, cursor, nextLink, pdfOnly, signal })
      items.push(...page.files)
      if (page.provider === 'google_drive' && page.nextPageToken) pageToken = page.nextPageToken
      else if (page.provider === 'dropbox' && page.has_more && page.cursor) cursor = page.cursor
      else if (page.provider === 'onedrive' && page['@odata.nextLink']) nextLink = page['@odata.nextLink']
      else break
    }
    return { files: items }
  }

  async function getMetadata({ accountId, principalId, fileId, signal }) {
    const { account, accessToken } = await authBearer(accountId, principalId)
    const ep = endpoints(account.provider)
    const headers = { authorization: `Bearer ${accessToken}` }
    if (account.provider === 'google_drive') {
      const res = await outboundFetch(`${ep.apiUrl}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,version,parents,webViewLink`, { headers }, signal)
      if (!res.ok) throw cloudError('cloud_metadata_failed', res.status === 404 ? 404 : 502)
      return await res.json()
    }
    if (account.provider === 'dropbox') {
      const res = await outboundFetch(`${ep.apiUrl}/files/get_metadata`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ path: fileId }),
      }, signal)
      if (!res.ok) throw cloudError('cloud_metadata_failed', res.status === 404 ? 404 : 502)
      return await res.json()
    }
    const res = await outboundFetch(`${ep.apiUrl}/me/drive/items/${encodeURIComponent(fileId)}`, { headers }, signal)
    if (!res.ok) throw cloudError('cloud_metadata_failed', res.status === 404 ? 404 : 502)
    return await res.json()
  }

  async function downloadFile({ accountId, principalId, fileId, mimeType, fileName, signal }) {
    const { account, accessToken } = await authBearer(accountId, principalId)
    const ep = endpoints(account.provider)
    const headers = { authorization: `Bearer ${accessToken}` }
    let res
    let resolvedMime = mimeType || 'application/octet-stream'
    let resolvedName = fileName || fileId

    if (account.provider === 'google_drive') {
      const exported = GOOGLE_EXPORT_MIME_TYPES[mimeType]
      if (exported) {
        const url = `${ep.apiUrl}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exported.mimeType)}`
        res = await outboundFetch(url, { headers }, signal)
        resolvedMime = exported.mimeType
        if (!extname(resolvedName)) resolvedName += exported.ext
      } else {
        const url = `${ep.apiUrl}/files/${encodeURIComponent(fileId)}?alt=media`
        res = await outboundFetch(url, { headers }, signal)
      }
    } else if (account.provider === 'dropbox') {
      // Dropbox requires non-ASCII characters in Dropbox-API-Arg header to be \uXXXX-escaped (HTTP ByteString).
      const apiArg = JSON.stringify({ path: fileId }).replace(/[\u007f-\uffff]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
      res = await outboundFetch(`${ep.contentUrl}/files/download`, {
        method: 'POST',
        headers: { ...headers, 'Dropbox-API-Arg': apiArg },
      }, signal)
    } else {
      res = await outboundFetch(`${ep.apiUrl}/me/drive/items/${encodeURIComponent(fileId)}/content`, { headers }, signal)
    }

    if (!res.ok) throw cloudError(`cloud_download_failed_${res.status}`, res.status === 404 ? 404 : 502)
    const buffer = Buffer.from(await res.arrayBuffer())
    return { buffer, mimeType: resolvedMime, fileName: resolvedName, sha256: sha256Hex(buffer), size: buffer.length }
  }

  async function onedriveUploadChunked({ accountId, principalId, folderId = 'root', fileName, buffer, resumeUrl, resumeOffset = 0, signal }) {
    const { account, accessToken } = await authBearer(accountId, principalId)
    if (account.provider !== 'onedrive') throw cloudError('cloud_upload_not_supported', 400)
    const ep = endpoints('onedrive')
    const total = buffer.length
    const ranges = []
    if (total === 0) {
      const res = await outboundFetch(`${ep.apiUrl}/me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/content`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'text/plain' },
        body: buffer,
      }, signal)
      if (![200, 201].includes(res.status)) throw cloudError('onedrive_upload_failed', 502)
      const created = await res.json()
      return { ok: true, id: created.id, bytes: 0, ranges }
    }
    let uploadUrl = resumeUrl
    let offset = Math.max(0, Number(resumeOffset || 0))
    if (!uploadUrl) {
      const sessionRes = await outboundFetch(`${ep.apiUrl}/me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/createUploadSession`, {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace', name: fileName } }),
      }, signal)
      if (![200, 201].includes(sessionRes.status)) throw cloudError('onedrive_upload_session_failed', 502)
      const session = await sessionRes.json()
      uploadUrl = session.uploadUrl
      if (!uploadUrl) throw cloudError('onedrive_upload_url_missing', 502)
      if (Array.isArray(session.nextExpectedRanges) && session.nextExpectedRanges[0]) {
        const start = Number(String(session.nextExpectedRanges[0]).split('-')[0])
        if (Number.isFinite(start) && start >= 0) offset = start
      }
    }
    while (offset < total) {
      if (signal?.aborted) {
        return { ok: false, cancelled: true, error: 'cloud_request_cancelled', resumeUrl: uploadUrl, resumeOffset: offset, ranges }
      }
      const endExclusive = Math.min(offset + chunkSize, total)
      const chunk = buffer.subarray(offset, endExclusive)
      const contentRange = `bytes ${offset}-${endExclusive - 1}/${total}`
      let res
      try {
        res = await outboundFetch(uploadUrl, {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-length': String(chunk.length),
            'content-range': contentRange,
            'content-type': 'application/octet-stream',
          },
          body: chunk,
        }, signal)
      } catch (err) {
        return {
          ok: false,
          uncertain: true,
          error: err.code || 'onedrive_chunk_uncertain',
          resumeUrl: uploadUrl,
          resumeOffset: offset,
          ranges,
        }
      }
      ranges.push(contentRange)
      if (endExclusive >= total) {
        if (![200, 201].includes(res.status)) {
          return { ok: false, uncertain: res.status >= 500, error: `onedrive_final_chunk_${res.status}`, status: res.status, resumeUrl: uploadUrl, resumeOffset: offset, ranges }
        }
        const finalBody = await res.json().catch(() => ({}))
        return { ok: true, id: finalBody.id || null, bytes: total, status: res.status, ranges }
      }
      if (res.status !== 202) {
        return { ok: false, uncertain: res.status >= 500, error: `onedrive_chunk_${res.status}`, status: res.status, resumeUrl: uploadUrl, resumeOffset: offset, ranges }
      }
      const body = await res.json().catch(() => ({}))
      const expected = Array.isArray(body.nextExpectedRanges) && body.nextExpectedRanges[0]
        ? Number(String(body.nextExpectedRanges[0]).split('-')[0])
        : NaN
      offset = Number.isFinite(expected) && expected > offset ? expected : endExclusive
    }
    return { ok: false, uncertain: true, error: 'onedrive_upload_incomplete', resumeUrl: uploadUrl, resumeOffset: offset, ranges }
  }

  async function importFiles({ accountId, principalId, caseId, files = [], signal }) {
    const account = getAccount(accountId, principalId, true)
    if (!caseId) throw cloudError('case_id_required', 400)
    const jobId = randomUUID()
    const stamp = nowIso()
    const results = []
    for (const file of files) {
      if (signal?.aborted) {
        results.push({ remoteId: file.id, name: file.name, status: 'cancelled', materialId: null, error: 'cloud_request_cancelled', retryable: true })
        continue
      }
      try {
        const dl = await downloadFile({ accountId, principalId, fileId: file.id, mimeType: file.mimeType, fileName: file.name, signal })
        if (signal?.aborted) {
          results.push({ remoteId: file.id, name: file.name, status: 'cancelled', materialId: null, error: 'cloud_request_cancelled', retryable: true })
          continue
        }
        if (dl.size === 0) throw cloudError('cloud_zero_byte_file', 400)
        const safeName = `${jobId}_${String(file.id).replace(/[^a-zA-Z0-9._-]/g, '_')}_${basename(dl.fileName)}`
        const localPath = join(stagingRoot, safeName)
        writeAtomic(localPath, dl.buffer)
        const registered = registerMaterial
          ? await registerMaterial({
              caseId,
              provider: account.provider,
              remoteId: file.id,
              version: file.version || file.modifiedTime || '',
              modifiedTime: file.modifiedTime || null,
              fileName: dl.fileName,
              mimeType: dl.mimeType,
              bytes: dl.size,
              sha256: dl.sha256,
              localPath,
              sourceUrl: file.webUrl || `${account.provider}://${file.id}`,
            })
          : { id: `ev_${dl.sha256.slice(0, 12)}` }
        results.push({
          remoteId: file.id,
          name: dl.fileName,
          mimeType: dl.mimeType,
          version: file.version || file.modifiedTime || '',
          modifiedTime: file.modifiedTime || null,
          bytes: dl.size,
          sha256: dl.sha256,
          localPath,
          materialId: registered?.id || registered?.ev_id || null,
          status: 'ok',
          error: null,
          retryable: false,
        })
      } catch (err) {
        results.push({
          remoteId: file.id,
          name: file.name,
          mimeType: file.mimeType,
          version: file.version || null,
          status: signal?.aborted ? 'cancelled' : 'failed',
          materialId: null,
          error: err.code || err.message || 'cloud_import_failed',
          retryable: true,
        })
      }
    }
    const status = results.every(r => r.status === 'ok')
      ? 'completed'
      : results.some(r => r.status === 'cancelled')
        ? 'cancelled'
        : results.some(r => r.status === 'ok')
          ? 'partial'
          : 'failed'
    db.prepare('INSERT INTO import_jobs VALUES(?,?,?,?,?,?,?,?)')
      .run(jobId, account.provider, principalId, caseId, status, JSON.stringify(results), stamp, stamp)
    return { id: jobId, provider: account.provider, caseId, status, items: results }
  }

  async function retryImportItem({ jobId, remoteId, principalId, signal }) {
    const job = db.prepare('SELECT * FROM import_jobs WHERE id=?').get(jobId)
    if (!job) throw cloudError('import_job_not_found', 404)
    if (job.principalId !== principalId) throw cloudError('cloud_forbidden', 403)
    const items = JSON.parse(job.items)
    const target = items.find(i => i.remoteId === remoteId)
    if (!target) throw cloudError('import_item_not_found', 404)
    const account = db.prepare('SELECT * FROM cloud_accounts WHERE provider=? AND principalId=? AND enabled=1 ORDER BY updatedAt DESC LIMIT 1').get(job.provider, principalId)
    if (!account) throw cloudError('cloud_account_disconnected', 409)
    const retried = await importFiles({ accountId: account.id, principalId, caseId: job.caseId, files: [{ id: target.remoteId, name: target.name, mimeType: target.mimeType, version: target.version }], signal })
    const replacement = retried.items[0]
    const updated = items.map(i => (i.remoteId === remoteId ? replacement : i))
    const status = updated.every(r => r.status === 'ok') ? 'completed' : 'partial'
    db.prepare('UPDATE import_jobs SET items=?, status=?, updatedAt=? WHERE id=?').run(JSON.stringify(updated), status, nowIso(), jobId)
    return { id: jobId, status, items: updated }
  }

  function listJobs(principalId = undefined) {
    const rows = db.prepare('SELECT * FROM import_jobs ORDER BY createdAt DESC').all()
    return rows.filter(r => principalId === undefined || r.principalId === principalId).map(r => ({
      ...r,
      items: JSON.parse(r.items),
    }))
  }

  async function planSync({ accountId, principalId, localRoot, remoteRoot = 'root', direction = 'bidirectional', conflictPolicy = 'keep_both', signal }) {
    const account = getAccount(accountId, principalId, true)
    if (account.provider === 'dropbox') throw cloudError('dropbox_import_only', 400)
    const localMap = scanLocalDir(localRoot)
    const remoteRes = await listAllFiles({ accountId, principalId, folderId: remoteRoot === 'root' ? undefined : remoteRoot, signal })
    const remoteMap = new Map(remoteRes.files.filter(f => !f.isFolder).map(f => [f.name, f]))
    const planKey = `${account.provider}:${resolve(localRoot)}:${remoteRoot}`
    const baselineRows = db.prepare('SELECT * FROM sync_baselines WHERE planKey=?').all(planKey)
    const baseline = new Map(baselineRows.map(r => [r.relPath, r]))
    const diff = {
      localAdded: [],
      remoteAdded: [],
      localModified: [],
      remoteModified: [],
      bothModified: [],
      deletedLocal: [],
      deletedRemote: [],
      zeroByte: [],
    }
    const paths = [...new Set([...localMap.keys(), ...remoteMap.keys(), ...baseline.keys()])].sort()
    for (const rel of paths) {
      const loc = localMap.get(rel)
      const rem = remoteMap.get(rel)
      const base = baseline.get(rel)
      if (loc && !rem) {
        if (loc.size === 0) diff.zeroByte.push({ path: rel, side: 'local' })
        else if (base) diff.deletedRemote.push({ path: rel, remoteId: base.remoteId, remoteVersion: base.remoteVersion })
        else diff.localAdded.push({ path: rel, size: loc.size, mtime: loc.mtime, hash: loc.hash })
      } else if (rem && !loc) {
        if (rem.size === 0) diff.zeroByte.push({ path: rel, side: 'remote', remoteId: rem.id })
        else if (base) diff.deletedLocal.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version })
        else diff.remoteAdded.push({ path: rel, remoteId: rem.id, version: rem.version, size: rem.size, modifiedTime: rem.modifiedTime })
      } else if (loc && rem) {
        const remMtime = rem.modifiedTime ? Date.parse(rem.modifiedTime) : 0
        if (loc.size === 0 && rem.size === 0) { diff.zeroByte.push({ path: rel, side: 'both', remoteId: rem.id }); continue }
        const locChanged = base ? (loc.hash !== base.localHash || Math.abs(loc.mtime - base.localMtime) > 3000) : loc.mtime - remMtime > 3000
        const remChanged = base ? (rem.version !== base.remoteVersion || Math.abs(remMtime - base.remoteMtime) > 3000) : remMtime - loc.mtime > 3000
        if (locChanged && remChanged) {
          diff.bothModified.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version, localHash: loc.hash, localMtime: loc.mtime, remoteMtime: remMtime })
        } else if (locChanged) {
          diff.localModified.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version, localHash: loc.hash, localMtime: loc.mtime })
        } else if (remChanged) {
          diff.remoteModified.push({ path: rel, remoteId: rem.id, remoteVersion: rem.version, modifiedTime: rem.modifiedTime })
        }
      }
    }
    const id = randomUUID()
    const stamp = nowIso()
    db.prepare('INSERT INTO sync_plans VALUES(?,?,?,?,?,?,?,?,?,?,NULL,?,?)')
      .run(id, account.provider, accountId, principalId, resolve(localRoot), remoteRoot, direction, conflictPolicy, 'planned', JSON.stringify(diff), stamp, stamp)
    return { id, provider: account.provider, localRoot: resolve(localRoot), remoteRoot, direction, conflictPolicy, status: 'planned', diff }
  }

  async function executeSync({ planId, principalId, direction, conflictPolicy, signal }) {
    const plan = db.prepare('SELECT * FROM sync_plans WHERE id=?').get(planId)
    if (!plan) throw cloudError('sync_plan_not_found', 404)
    if (plan.principalId !== principalId) throw cloudError('cloud_forbidden', 403)
    const dirMode = direction || plan.direction
    const conflictMode = conflictPolicy || plan.conflictPolicy
    const diff = JSON.parse(plan.diffJson)
    const results = []
    const planKey = `${plan.provider}:${plan.localRoot}:${plan.remoteRoot}`

    const recordBaseline = (relPath, remoteId, remoteVersion, remoteMtime, fullPath) => {
      const st = existsSync(fullPath) ? statSync(fullPath) : null
      const hash = st && st.size > 0 ? sha256Hex(readFileSync(fullPath)) : ''
      db.prepare('INSERT OR REPLACE INTO sync_baselines VALUES(?,?,?,?,?,?,?,?)')
        .run(planKey, relPath, remoteId || null, remoteVersion || null, remoteMtime || 0, st?.size || 0, st?.mtimeMs || 0, hash)
    }

    const pullItem = async (item, targetRel = item.path) => {
      const dl = await downloadFile({ accountId: plan.accountId, principalId, fileId: item.remoteId, fileName: basename(item.path), signal })
      const dest = safeJoin(plan.localRoot, targetRel)
      writeAtomic(dest, dl.buffer)
      return dest
    }

    const checkCancelled = item => {
      if (!signal?.aborted) return false
      results.push({ path: item.path, status: 'cancelled' })
      return true
    }

    for (const item of diff.zeroByte) {
      results.push({ path: item.path, action: 'zero_byte', status: 'skipped', error: 'zero_byte_file' })
    }
    for (const item of diff.bothModified) {
      if (checkCancelled(item)) continue
      if (conflictMode === 'manual') {
        results.push({ path: item.path, action: 'both_modified', status: 'conflict', conflict: true, remoteId: item.remoteId, localHash: item.localHash, remoteVersion: item.remoteVersion })
      } else if (conflictMode === 'keep_both') {
        const ext = extname(item.path)
        const copyRel = `${item.path.slice(0, item.path.length - ext.length)}.conflict-remote${ext}`
        await pullItem(item, copyRel)
        results.push({ path: item.path, action: 'both_modified', status: 'conflict_kept_both', conflict: true, conflictCopy: copyRel, remoteId: item.remoteId })
      } else if (conflictMode === 'remote_wins') {
        const dest = await pullItem(item)
        recordBaseline(item.path, item.remoteId, item.remoteVersion, item.remoteMtime, dest)
        results.push({ path: item.path, action: 'both_modified', status: 'resolved_remote', remoteId: item.remoteId })
      } else {
        results.push({ path: item.path, action: 'both_modified', status: 'kept_local_pending_push', remoteId: item.remoteId })
      }
    }
    if (['bidirectional', 'pull'].includes(dirMode)) {
      for (const item of [...diff.remoteAdded, ...diff.remoteModified]) {
        if (checkCancelled(item)) continue
        try {
          const dest = await pullItem(item)
          recordBaseline(item.path, item.remoteId, item.version || item.remoteVersion, item.modifiedTime ? Date.parse(item.modifiedTime) : 0, dest)
          results.push({ path: item.path, action: 'pull', status: 'ok', remoteId: item.remoteId })
        } catch (err) {
          results.push({ path: item.path, action: 'pull', status: 'failed', error: err.code || err.message, remoteId: item.remoteId })
        }
      }
      for (const item of diff.deletedRemote) {
        if (checkCancelled(item)) continue
        // Never permanently delete evidence originals: move into .recycle/.
        const recycledTo = recycleLocalFile(plan.localRoot, item.path, 'remote_deleted')
        results.push({ path: item.path, action: 'deleted_remote', status: 'recycled', recycledTo, remoteId: item.remoteId })
      }
    }
    if (['bidirectional', 'push'].includes(dirMode)) {
      for (const item of [...diff.localAdded, ...diff.localModified]) {
        if (checkCancelled(item)) continue
        const full = safeJoin(plan.localRoot, item.path)
        const buf = readFileSync(full)
        if (plan.provider === 'onedrive') {
          const res = await onedriveUploadChunked({ accountId: plan.accountId, principalId, folderId: plan.remoteRoot, fileName: basename(item.path), buffer: buf, signal })
          if (res.ok) {
            recordBaseline(item.path, res.id, String(Date.now()), Date.now(), full)
            results.push({ path: item.path, action: 'push', status: 'ok', remoteId: res.id, bytes: res.bytes, ranges: res.ranges })
          } else {
            results.push({ path: item.path, action: 'push', status: res.cancelled ? 'cancelled' : 'failed', error: res.error, uncertain: !!res.uncertain, ranges: res.ranges })
          }
        } else {
          const { accessToken } = await authBearer(plan.accountId, principalId)
          const ep = endpoints('google_drive')
          const url = item.remoteId
            ? `${ep.uploadUrl}/files/${encodeURIComponent(item.remoteId)}?uploadType=media`
            : `${ep.uploadUrl}/files?uploadType=media`
          const res = await outboundFetch(url, {
            method: item.remoteId ? 'PATCH' : 'POST',
            headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/octet-stream' },
            body: buf,
          }, signal)
          if (res.ok) {
            const body = await res.json().catch(() => ({}))
            recordBaseline(item.path, body.id || item.remoteId, String(body.version || Date.now()), Date.now(), full)
            results.push({ path: item.path, action: 'push', status: 'ok', remoteId: body.id || item.remoteId, bytes: buf.length })
          } else {
            results.push({ path: item.path, action: 'push', status: 'failed', error: `google_upload_${res.status}`, uncertain: res.status >= 500 })
          }
        }
      }
      for (const item of diff.deletedLocal) {
        results.push({ path: item.path, action: 'deleted_local', status: 'preserved_remote_evidence', remoteId: item.remoteId })
      }
    }

    const status = signal?.aborted ? 'cancelled' : results.some(r => r.status === 'failed') ? 'partial' : 'completed'
    db.prepare('UPDATE sync_plans SET status=?, resultJson=?, updatedAt=? WHERE id=?').run(status, JSON.stringify(results), nowIso(), planId)
    return { id: planId, status, results }
  }

  function listPlans(principalId = undefined) {
    return db.prepare('SELECT * FROM sync_plans ORDER BY createdAt DESC').all()
      .filter(r => principalId === undefined || r.principalId === principalId)
      .map(r => ({
        ...r,
        diff: JSON.parse(r.diffJson),
        results: r.resultJson ? JSON.parse(r.resultJson) : null,
      }))
  }

  async function runWorker(payload, signal) {
    if (payload.provider === 'dropbox') throw cloudError('dropbox_import_only', 400)
    const pythonCmd = process.platform === 'win32' ? 'py' : 'python3'
    const args = process.platform === 'win32' ? ['-3', '-X', 'utf8', workerScript] : ['-X', 'utf8', workerScript]
    return await new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(pythonCmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
      let out = '', err = ''
      const onAbort = () => { try { child.kill('SIGTERM') } catch {} }
      signal?.addEventListener('abort', onAbort, { once: true })
      child.stdout.on('data', chunk => { out += chunk.toString('utf8') })
      child.stderr.on('data', chunk => { err += chunk.toString('utf8') })
      child.on('error', rejectPromise)
      child.on('close', code => {
        signal?.removeEventListener('abort', onAbort)
        const lines = out.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return { raw: l } } })
        const summary = lines.findLast(l => l.type === 'summary') || { ok: code === 0, error: err || 'worker_failed' }
        resolvePromise({ exitCode: code, events: lines.filter(l => l.type !== 'summary'), summary })
      })
      child.stdin.end(JSON.stringify(payload))
    })
  }

  // Register all three providers into P14-W07 integrations catalog.
  if (registry) {
    for (const provider of CLOUD_PROVIDERS) {
      registry.registerHandler(provider, {
        refresh: async ({ secrets }) => {
          if (!secrets?.client_secret || !secrets?.redirect_uri) return { ok: false, error: 'credentials_missing' }
          // Never make outbound calls for unconfigured providers; only validate active accounts when present.
          const accounts = db.prepare('SELECT id FROM cloud_accounts WHERE provider=? AND enabled=1').all(provider)
          if (!accounts.length) return { ok: true, connectedAccounts: 0 }
          return { ok: true, connectedAccounts: accounts.length }
        },
      })
    }
  }

  return {
    db,
    startAuthorize,
    recordOAuthCallback,
    completeAuthorize,
    refreshAccount,
    disconnectAccount,
    withdrawPrincipal,
    listAccounts,
    listFiles,
    listAllFiles,
    getMetadata,
    downloadFile,
    onedriveUploadChunked,
    importFiles,
    retryImportItem,
    listJobs,
    planSync,
    executeSync,
    listPlans,
    runWorker,
    seedBaseline(planKey, entry) {
      db.prepare('INSERT OR REPLACE INTO sync_baselines VALUES(?,?,?,?,?,?,?,?)')
        .run(planKey, entry.relPath, entry.remoteId || null, entry.remoteVersion || null, entry.remoteMtime || 0, entry.localSize || 0, entry.localMtime || 0, entry.localHash || '')
    },
    close() {
      for (const ctrl of [...activeControllers]) ctrl.abort()
      db.close()
    },
  }
}

export function mountCloudRoutes(ctx, { service, authorize }) {
  const actorFrom = async (request, write) => {
    const scope = await authorize(request, write)
    return { scope, principalId: request.headers.get('x-juscite-principal') || 'local' }
  }
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/cloud/${path}`,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      try {
        const url = new URL(request.url)
        if (request.headers.get('sec-fetch-site') === 'cross-site' ||
          (request.headers.has('origin') && request.headers.get('origin') !== url.origin)) {
          return Response.json({ error: 'origin_rejected' }, { status: 403, headers })
        }
        const write = request.method === 'POST'
        const ctxActor = await actorFrom(request, write)
        const input = write ? await request.json() : Object.fromEntries(url.searchParams)
        return Response.json({ ok: true, data: await handler(input, ctxActor, request.signal) }, { headers })
      } catch (error) {
        const status = error.cloudError || error.integrationError ? error.status : 503
        const code = error.cloudError ? error.code : error.integrationError ? error.message : 'cloud_unavailable'
        return Response.json({ ok: false, error: code }, { status, headers })
      }
    },
  }))

  route('accounts', ['GET'], (_q, a) => service.listAccounts(a.principalId, a.scope))
  route('list', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, pdfOnly: q.pdfOnly === '1', signal }))
  route('search', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, query: q.q || q.query || '', signal }))
  route('folder', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, folderId: q.folderId, signal }))
  route('pdfs', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, pdfOnly: true, signal }))
  route('metadata', ['GET'], (q, a, signal) => service.getMetadata({ accountId: q.accountId, fileId: q.fileId, principalId: a.principalId, signal }))
  route('jobs', ['GET'], (_q, a) => service.listJobs(a.principalId))
  route('plans', ['GET'], (_q, a) => service.listPlans(a.principalId))
  route('authorize', ['POST'], (input, a) => service.startAuthorize({ ...input, principalId: a.principalId, scope: a.scope }))
  route('complete', ['POST'], (input, a) => service.completeAuthorize({ ...input, principalId: a.principalId, scope: a.scope }))
  route('refresh', ['POST'], (input, a) => service.refreshAccount(input.accountId, { ...input, principalId: a.principalId }))
  route('disconnect', ['POST'], (input, a) => service.disconnectAccount(input.accountId, a.principalId))
  route('import', ['POST'], (input, a, signal) => service.importFiles({ ...input, principalId: a.principalId, signal }))
  route('retry', ['POST'], (input, a, signal) => service.retryImportItem({ ...input, principalId: a.principalId, signal }))
  route('sync/plan', ['POST'], (input, a, signal) => service.planSync({ ...input, principalId: a.principalId, signal }))
  route('sync/execute', ['POST'], (input, a, signal) => service.executeSync({ ...input, principalId: a.principalId, signal }))
  route('worker-sync', ['POST'], (input, _a, signal) => service.runWorker(input, signal))
}
