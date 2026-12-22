/**
 * Google Drive / Workspace (Gmail & Calendar) native integration module.
 *
 * Provenance / License:
 *   Adapted from mike (MIT License):
 *     backend/src/lib/integrations/googleWorkspaceAuth.ts
 *     backend/src/lib/integrations/googleWorkspace.ts
 *     backend/src/lib/integrations/googleWorkspaceApi.ts
 *     backend/src/lib/integrations/googleDrive.ts
 *     backend/src/lib/integrations/googleDriveWrites.ts
 *     backend/src/modules/user/user.routes.ts:848-1115 (source reference)
 *   Adaptations:
 *     - Storage moved to cloud-drives.sqlite (shared workspace DB).
 *     - Token/field encryption key managed strictly via ctx.keychain (AES-256-GCM).
 *     - Anonymous GET /oauth2/callback only captures one-time pending code bound
 *       to stateHash; token exchange requires authenticated finishOAuth.
 *     - Model exposure is a single multi-action tool `google_workspace` per
 *       review decision 2026-12-14; writes require explicit approval ID bound
 *       to grant_id, account_email, and etag/version.
 *     - Write timeouts/network failures after request departure return
 *       `uncertain` with NO automatic retry.
 */

import { DatabaseSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 15_000
const MAX_DRIVE_TEXT_CHARS = 60_000
const MAX_THREAD_MESSAGES = 20
const KEYCHAIN_MASTER_KEY_REF = 'workspace.google.encryption_key'

const DOC_MIME = 'application/vnd.google-apps.document'
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet'
const SLIDE_MIME = 'application/vnd.google-apps.presentation'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

const DEFAULT_ENDPOINTS = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  driveApi: 'https://www.googleapis.com/drive/v3',
  driveUploadApi: 'https://www.googleapis.com/upload/drive/v3',
  gmailApi: 'https://gmail.googleapis.com/gmail/v1/users/me',
  calendarApi: 'https://www.googleapis.com/calendar/v3',
}

export const GOOGLE_PROVIDERS = {
  gmail: {
    name: 'Gmail',
    read: ['https://www.googleapis.com/auth/gmail.readonly'],
    write: ['https://www.googleapis.com/auth/gmail.compose'],
  },
  'google-calendar': {
    name: 'Google Calendar',
    read: [
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
      'https://www.googleapis.com/auth/calendar.events.readonly',
    ],
    write: ['https://www.googleapis.com/auth/calendar.events'],
  },
  'google-drive': {
    name: 'Google Drive',
    read: ['https://www.googleapis.com/auth/drive.file'],
    write: ['https://www.googleapis.com/auth/drive.file'],
  },
}

export const DRIVE_WRITE_TOOLS = [
  { name: 'google_drive_create_file', title: 'Create file', write: true, description: 'Create a UTF-8 text file or Google Doc.' },
  { name: 'google_drive_create_folder', title: 'Create folder', write: true, description: 'Create a folder in Google Drive.' },
  { name: 'google_drive_update_file', title: 'Rename or describe file', write: true, description: 'Rename or update description of a Drive file/folder.' },
  { name: 'google_drive_replace_file_content', title: 'Replace file contents', write: true, description: 'Replace ALL contents of a plain-text file or Google Doc (formatting replaced; PDF/Word/Sheets/Slides unsupported).' },
  { name: 'google_drive_move_file', title: 'Move file', write: true, description: 'Move a Drive file/folder to a destination folder.' },
  { name: 'google_drive_copy_file', title: 'Copy file', write: true, description: 'Copy a Drive file with a new name.' },
  { name: 'google_drive_trash_file', title: 'Move to Trash', write: true, description: 'Move a Drive file/folder to Trash.' },
  { name: 'google_drive_restore_file', title: 'Restore from Trash', write: true, description: 'Restore a Drive file/folder from Trash.' },
]

export const WORKSPACE_TOOLS = [
  { provider: 'gmail', name: 'gmail_search', title: 'Search email', summary: 'Search email using Gmail query syntax.', write: false },
  { provider: 'gmail', name: 'gmail_read_message', title: 'Read email', summary: 'Read message headers and body.', write: false },
  { provider: 'gmail', name: 'gmail_read_thread', title: 'Read email thread', summary: 'Read up to 20 messages in a thread with coverage info.', write: false },
  { provider: 'gmail', name: 'gmail_list_labels', title: 'List labels', summary: 'List mailbox labels.', write: false },
  { provider: 'gmail', name: 'gmail_list_drafts', title: 'List drafts', summary: 'List draft IDs.', write: false },
  { provider: 'gmail', name: 'gmail_read_draft', title: 'Read draft', summary: 'Read an existing draft.', write: false },
  { provider: 'gmail', name: 'gmail_send', title: 'Send email', summary: 'Send plain-text email (requires approval).', write: true },
  { provider: 'gmail', name: 'gmail_save_draft', title: 'Save draft', summary: 'Create or replace plain-text draft (requires approval).', write: true },
  { provider: 'gmail', name: 'gmail_delete_draft', title: 'Delete draft', summary: 'Delete a draft (requires approval).', write: true },
  { provider: 'google-calendar', name: 'google_calendar_list_calendars', title: 'List calendars', summary: 'List accessible calendars.', write: false },
  { provider: 'google-calendar', name: 'google_calendar_list_events', title: 'List events', summary: 'Search/list events in a calendar.', write: false },
  { provider: 'google-calendar', name: 'google_calendar_read_event', title: 'Read event', summary: 'Read one event with etag/version.', write: false },
  { provider: 'google-calendar', name: 'google_calendar_create_event', title: 'Create event', summary: 'Create a calendar event (requires approval).', write: true },
  { provider: 'google-calendar', name: 'google_calendar_update_event', title: 'Update event', summary: 'Update a calendar event with etag check (requires approval).', write: true },
  { provider: 'google-calendar', name: 'google_calendar_delete_event', title: 'Delete event', summary: 'Delete a calendar event with etag check (requires approval).', write: true },
  ...DRIVE_WRITE_TOOLS.map(t => ({ provider: 'google-drive', name: t.name, title: t.title, summary: t.description, write: true })),
  { provider: 'google-drive', name: 'google_drive_read_file', title: 'Read Drive file', summary: 'Read Drive file text (bounded to 60k chars with coverage info).', write: false },
]

export class GoogleWorkspaceError extends Error {
  constructor(message, code = 'google_workspace_error', status = 400) {
    super(message)
    this.code = code
    this.status = status
    this.googleError = true
  }
}

export class GoogleWriteUncertainError extends GoogleWorkspaceError {
  constructor(message, cause) {
    super(message, 'google_write_uncertain', 504)
    this.uncertain = true
    this.retryable = false
    this.cause = cause
  }
}

const b64url = buf => buf.toString('base64url')
const sha256Hex = value => createHash('sha256').update(value).digest('hex')
const nowIso = () => new Date().toISOString()

export function isWorkspaceProviderAvailable(provider) {
  const disabled = String(process.env.GOOGLE_WORKSPACE_DISABLED_PROVIDERS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  return Boolean(GOOGLE_PROVIDERS[provider]) && !disabled.includes(provider)
}

export function googleWorkspaceEnv() {
  if (process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID?.trim() || process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET?.trim()) {
    return {
      clientId: process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID?.trim() || undefined,
      clientSecret: process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET?.trim() || undefined,
    }
  }
  return {
    clientId: process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID?.trim() || undefined,
    clientSecret: process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET?.trim() || undefined,
  }
}

export function requestedScopes(provider) {
  const cfg = GOOGLE_PROVIDERS[provider]
  if (!cfg) throw new GoogleWorkspaceError('Unknown Google provider.', 'google_provider_invalid', 400)
  return ['openid', 'email', ...cfg.read, ...cfg.write]
}

export function encryptFields(prefix, value, masterKeyHex) {
  const key = Buffer.from(masterKeyHex, 'hex')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    [`encrypted_${prefix}`]: encrypted.toString('base64'),
    [`${prefix}_iv`]: iv.toString('base64'),
    [`${prefix}_tag`]: tag.toString('base64'),
  }
}

export function decryptFields(row, prefix, masterKeyHex) {
  const key = Buffer.from(masterKeyHex, 'hex')
  const iv = Buffer.from(String(row[`${prefix}_iv`]), 'base64')
  const tag = Buffer.from(String(row[`${prefix}_tag`]), 'base64')
  const encrypted = Buffer.from(String(row[`encrypted_${prefix}`]), 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}

export async function workspaceRequest(url, init = {}, { fetchFn = globalThis.fetch, assertOutbound, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const parsed = new URL(url)
  if (assertOutbound) assertOutbound(parsed.hostname)
  const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
  return await fetchFn(parsed.toString(), { ...init, signal })
}

function providerForTool(name) {
  if (name.startsWith('gmail_')) return 'gmail'
  if (name.startsWith('google_calendar_')) return 'google-calendar'
  if (name.startsWith('google_drive_')) return 'google-drive'
  throw new GoogleWorkspaceError(`Unknown Google tool: ${name}`, 'google_tool_unknown', 400)
}

export function workspaceToolList(provider, grant = null) {
  const disabled = grant?.disabledTools || []
  return WORKSPACE_TOOLS.filter(t => !provider || t.provider === provider).map(t => ({
    name: t.name,
    provider: t.provider,
    title: t.title,
    description: t.summary,
    write: t.write,
    enabled: !disabled.includes(t.name) && !(grant?.readOnly && t.write),
  }))
}

export function parseDriveWrite(name, input = {}) {
  const tool = DRIVE_WRITE_TOOLS.find(t => t.name === name)
  if (!tool) throw new GoogleWorkspaceError('Unknown Google Drive write action.', 'google_drive_write_unknown', 400)
  return { tool, args: { ...input } }
}

export function isSupportedReplaceMime(mimeType) {
  return ['text/plain', DOC_MIME].includes(String(mimeType || ''))
}

export function createGoogleWorkspaceService({
  dataDir,
  keychain,
  assertOutbound,
  fetchFn = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  endpoints: customEndpoints = {},
  oauthConfig = null,
  registerMaterial = null,
  readXlsxAllSheets = null,
  now = () => Date.now(),
}) {
  const dir = join(resolve(dataDir), 'modules')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'cloud-drives.sqlite'))
  db.exec(`
    CREATE TABLE IF NOT EXISTS google_workspace_grants(
      principalId TEXT NOT NULL,
      scope TEXT NOT NULL,
      provider TEXT NOT NULL,
      grantId TEXT NOT NULL,
      accountEmail TEXT,
      oauthScope TEXT,
      encrypted_tokens TEXT NOT NULL,
      tokens_iv TEXT NOT NULL,
      tokens_tag TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      readOnly INTEGER NOT NULL DEFAULT 0,
      writeEnabled INTEGER NOT NULL DEFAULT 1,
      requireWriteApproval INTEGER NOT NULL DEFAULT 1,
      disabledTools TEXT NOT NULL DEFAULT '[]',
      expiresAt TEXT,
      updatedAt TEXT NOT NULL,
      PRIMARY KEY(principalId, scope, provider)
    );
    CREATE TABLE IF NOT EXISTS google_workspace_oauth_states(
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
    CREATE TABLE IF NOT EXISTS google_workspace_approvals(
      id TEXT PRIMARY KEY,
      principalId TEXT NOT NULL,
      scope TEXT NOT NULL,
      provider TEXT NOT NULL,
      toolName TEXT NOT NULL,
      grantId TEXT NOT NULL,
      accountEmail TEXT,
      etag TEXT,
      argsJson TEXT NOT NULL,
      beforeJson TEXT,
      previewJson TEXT NOT NULL,
      state TEXT NOT NULL,
      resultJson TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
  `)

  const ep = { ...DEFAULT_ENDPOINTS, ...customEndpoints }

  async function masterKey() {
    if (!keychain) throw new GoogleWorkspaceError('Keychain unavailable.', 'keychain_unavailable', 503)
    let hex = await keychain.get(KEYCHAIN_MASTER_KEY_REF)
    if (!hex) {
      hex = randomBytes(32).toString('hex')
      await keychain.set(KEYCHAIN_MASTER_KEY_REF, hex)
    }
    return hex
  }

  function loadGrantRow(principalId, scope, provider) {
    return db.prepare('SELECT * FROM google_workspace_grants WHERE principalId=? AND scope=? AND provider=?').get(principalId, scope, provider) || null
  }

  function sanitizeGrant(row) {
    if (!row) return { connected: false, enabled: false }
    return {
      connected: !!row.enabled,
      enabled: !!row.enabled,
      provider: row.provider,
      grantId: row.grantId,
      accountEmail: row.accountEmail || '',
      readOnly: !!row.readOnly,
      writeEnabled: !!row.writeEnabled,
      requireWriteApproval: !!row.requireWriteApproval,
      disabledTools: JSON.parse(row.disabledTools || '[]'),
      expiresAt: row.expiresAt || null,
      updatedAt: row.updatedAt,
    }
  }

  function clientCreds() {
    if (oauthConfig?.clientId && oauthConfig?.clientSecret) return oauthConfig
    return googleWorkspaceEnv()
  }

  async function workspaceConnectorStatus({ principalId = 'local', scope = 'personal', provider }) {
    const cfg = clientCreds()
    const row = loadGrantRow(principalId, scope, provider)
    const grant = sanitizeGrant(row)
    return {
      provider,
      available: isWorkspaceProviderAvailable(provider),
      configured: Boolean(cfg.clientId && cfg.clientSecret),
      missingConfig: !cfg.clientId || !cfg.clientSecret ? ['client_id', 'client_secret'] : [],
      ...grant,
      tools: workspaceToolList(provider, grant),
    }
  }

  async function buildGoogleWorkspaceTools({ principalId = 'local', scope = 'personal' } = {}) {
    const tools = []
    for (const provider of Object.keys(GOOGLE_PROVIDERS)) {
      if (!isWorkspaceProviderAvailable(provider)) continue
      const row = loadGrantRow(principalId, scope, provider)
      if (!row || !row.enabled) continue
      const disabled = JSON.parse(row.disabledTools || '[]')
      for (const t of WORKSPACE_TOOLS) {
        if (t.provider !== provider) continue
        if (disabled.includes(t.name)) continue
        if (t.write && (row.readOnly || !row.writeEnabled)) continue
        tools.push({ name: t.name, provider, title: t.title, description: t.summary, write: t.write })
      }
    }
    return tools
  }

  async function startOAuth({ provider, principalId = 'local', scope = 'personal', redirectUri }) {
    if (!GOOGLE_PROVIDERS[provider]) throw new GoogleWorkspaceError('Unknown Google provider.', 'google_provider_invalid', 400)
    const cfg = clientCreds()
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new GoogleWorkspaceError('Google OAuth client is not configured.', 'google_oauth_not_configured', 400)
    }
    const state = b64url(randomBytes(24))
    const codeVerifier = b64url(randomBytes(32))
    const codeChallenge = b64url(createHash('sha256').update(codeVerifier).digest())
    db.prepare('INSERT INTO google_workspace_oauth_states VALUES(?,?,?,?,?,?,NULL,?,NULL)')
      .run(sha256Hex(state), provider, principalId, scope, codeVerifier, redirectUri, now() + OAUTH_STATE_TTL_MS)
    const url = new URL(ep.authUrl)
    url.searchParams.set('client_id', cfg.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', requestedScopes(provider).join(' '))
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', codeChallenge)
    url.searchParams.set('code_challenge_method', 'S256')
    url.searchParams.set('access_type', 'offline')
    url.searchParams.set('prompt', 'consent')
    return { provider, state, authorizationUrl: url.toString() }
  }

  // Anonymous GET /oauth2/callback handler: captures one-time pending code only; NO token exchange.
  function publicHandler(request) {
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }
    if (request.method !== 'GET') return Response.json({ ok: false, code: 'method_not_allowed' }, { status: 405, headers })
    const url = new URL(request.url)
    const state = url.searchParams.get('state') || ''
    const code = url.searchParams.get('code') || ''
    const error = url.searchParams.get('error') || ''
    if (error) return Response.json({ ok: false, code: 'oauth_provider_denied' }, { status: 400, headers })
    if (!state || !code) return Response.json({ ok: false, code: 'oauth_callback_invalid' }, { status: 400, headers })
    const hash = sha256Hex(state)
    const row = db.prepare('SELECT * FROM google_workspace_oauth_states WHERE stateHash=?').get(hash)
    if (!row || row.usedAt || row.expiresAt <= now()) {
      return Response.json({ ok: false, code: 'oauth_state_invalid' }, { status: 400, headers })
    }
    db.prepare('UPDATE google_workspace_oauth_states SET pendingCode=? WHERE stateHash=? AND usedAt IS NULL').run(code, hash)
    return Response.json({ ok: true, provider: row.provider, message: 'callback_recorded_complete_in_authenticated_session' }, { headers })
  }

  async function finishOAuth({ provider, state, code, principalId = 'local', scope = 'personal', accountEmail = '' }) {
    const hash = sha256Hex(String(state || ''))
    const row = db.prepare('SELECT * FROM google_workspace_oauth_states WHERE stateHash=?').get(hash)
    if (!row) throw new GoogleWorkspaceError('Invalid OAuth state.', 'oauth_state_invalid', 400)
    if (row.usedAt) throw new GoogleWorkspaceError('OAuth state already used.', 'oauth_state_replayed', 409)
    if (row.expiresAt <= now()) throw new GoogleWorkspaceError('OAuth state expired.', 'oauth_state_expired', 400)
    if (row.provider !== provider) throw new GoogleWorkspaceError('OAuth provider mismatch.', 'oauth_state_provider_mismatch', 400)
    if (row.principalId !== principalId || row.scope !== scope) {
      throw new GoogleWorkspaceError('OAuth actor mismatch.', 'oauth_actor_mismatch', 403)
    }
    const authCode = code || row.pendingCode
    if (!authCode) throw new GoogleWorkspaceError('Authorization code missing.', 'oauth_code_missing', 400)
    const consumed = db.prepare('UPDATE google_workspace_oauth_states SET usedAt=?, pendingCode=NULL WHERE stateHash=? AND usedAt IS NULL')
      .run(now(), hash)
    if (!consumed.changes) throw new GoogleWorkspaceError('OAuth state already used.', 'oauth_state_replayed', 409)
    const cfg = clientCreds()
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new GoogleWorkspaceError('Google OAuth client is not configured.', 'google_oauth_not_configured', 400)
    }
    const res = await workspaceRequest(ep.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: authCode,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: row.redirectUri,
        code_verifier: row.codeVerifier,
      }).toString(),
    }, { fetchFn, assertOutbound, timeoutMs })
    if (!res.ok) throw new GoogleWorkspaceError('Token exchange failed.', 'oauth_token_exchange_failed', 502)
    const token = await res.json()
    if (!token.access_token) throw new GoogleWorkspaceError('Invalid token response.', 'oauth_token_invalid', 502)
    const key = await masterKey()
    const enc = encryptFields('tokens', JSON.stringify({
      access_token: token.access_token,
      refresh_token: token.refresh_token || null,
    }), key)
    const grantId = randomUUID()
    const expiresAt = token.expires_in ? new Date(now() + Number(token.expires_in) * 1000).toISOString() : null
    const email = token.email || accountEmail || ''
    db.prepare(`INSERT OR REPLACE INTO google_workspace_grants
      (principalId,scope,provider,grantId,accountEmail,oauthScope,encrypted_tokens,tokens_iv,tokens_tag,enabled,readOnly,writeEnabled,requireWriteApproval,disabledTools,expiresAt,updatedAt)
      VALUES(?,?,?,?,?,?,?,?,?,1,0,1,1,'[]',?,?)`)
      .run(principalId, scope, provider, grantId, email, token.scope || requestedScopes(provider).join(' '),
        enc.encrypted_tokens, enc.tokens_iv, enc.tokens_tag, expiresAt, nowIso())
    return sanitizeGrant(loadGrantRow(principalId, scope, provider))
  }

  async function disconnect({ principalId = 'local', scope = 'personal', provider }) {
    db.prepare('DELETE FROM google_workspace_grants WHERE principalId=? AND scope=? AND provider=?').run(principalId, scope, provider)
    db.prepare("UPDATE google_workspace_approvals SET state='invalidated', updatedAt=? WHERE principalId=? AND scope=? AND provider=? AND state='pending'")
      .run(nowIso(), principalId, scope, provider)
    return { disconnected: true, provider }
  }

  function withdrawPrincipal(principalId) {
    db.prepare('DELETE FROM google_workspace_grants WHERE principalId=?').run(principalId)
    db.prepare('UPDATE google_workspace_oauth_states SET usedAt=?, pendingCode=NULL WHERE principalId=? AND usedAt IS NULL').run(now(), principalId)
    db.prepare("UPDATE google_workspace_approvals SET state='invalidated', updatedAt=? WHERE principalId=? AND state='pending'").run(nowIso(), principalId)
    return { revoked: true }
  }

  function updateToolSettings({ principalId = 'local', scope = 'personal', provider, readOnly, disabledTools, requireWriteApproval }) {
    const row = loadGrantRow(principalId, scope, provider)
    if (!row) throw new GoogleWorkspaceError('Google provider not connected.', 'google_not_connected', 404)
    const nextReadOnly = readOnly === undefined ? row.readOnly : (readOnly ? 1 : 0)
    const nextDisabled = disabledTools === undefined ? row.disabledTools : JSON.stringify(disabledTools)
    const nextApproval = requireWriteApproval === undefined ? row.requireWriteApproval : (requireWriteApproval ? 1 : 0)
    db.prepare('UPDATE google_workspace_grants SET readOnly=?, disabledTools=?, requireWriteApproval=?, updatedAt=? WHERE principalId=? AND scope=? AND provider=?')
      .run(nextReadOnly, nextDisabled, nextApproval, nowIso(), principalId, scope, provider)
    return sanitizeGrant(loadGrantRow(principalId, scope, provider))
  }

  async function accessTokenFor(row) {
    const key = await masterKey()
    const tokens = JSON.parse(decryptFields(row, 'tokens', key))
    if (!tokens.access_token) throw new GoogleWorkspaceError('Token missing.', 'google_token_missing', 401)
    return tokens.access_token
  }

  // Late refresh check: never resurrects a disconnected/deleted grant.
  async function refreshGrant({ principalId = 'local', scope = 'personal', provider }) {
    const row = loadGrantRow(principalId, scope, provider)
    if (!row || !row.enabled) throw new GoogleWorkspaceError('Google provider disconnected.', 'google_not_connected', 409)
    const capturedGrantId = row.grantId
    const key = await masterKey()
    const existing = JSON.parse(decryptFields(row, 'tokens', key))
    if (!existing.refresh_token) throw new GoogleWorkspaceError('Refresh token missing.', 'google_refresh_missing', 401)
    const cfg = clientCreds()
    const res = await workspaceRequest(ep.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: existing.refresh_token,
        client_id: cfg.clientId || '',
        client_secret: cfg.clientSecret || '',
      }).toString(),
    }, { fetchFn, assertOutbound, timeoutMs })
    if (!res.ok) throw new GoogleWorkspaceError('Refresh failed.', 'google_refresh_failed', 502)
    const refreshed = await res.json()
    const latest = loadGrantRow(principalId, scope, provider)
    if (!latest || !latest.enabled || latest.grantId !== capturedGrantId) {
      throw new GoogleWorkspaceError('Grant disconnected during refresh.', 'google_grant_changed', 409)
    }
    const enc = encryptFields('tokens', JSON.stringify({
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || existing.refresh_token,
    }), key)
    const expiresAt = refreshed.expires_in ? new Date(now() + Number(refreshed.expires_in) * 1000).toISOString() : latest.expiresAt
    db.prepare('UPDATE google_workspace_grants SET encrypted_tokens=?, tokens_iv=?, tokens_tag=?, expiresAt=?, updatedAt=? WHERE principalId=? AND scope=? AND provider=? AND grantId=?')
      .run(enc.encrypted_tokens, enc.tokens_iv, enc.tokens_tag, expiresAt, nowIso(), principalId, scope, provider, capturedGrantId)
    return sanitizeGrant(loadGrantRow(principalId, scope, provider))
  }

  async function driveMetadata(token, fileId) {
    const url = `${ep.driveApi}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,description,parents,trashed,version,webViewLink&supportsAllDrives=true`
    const res = await workspaceRequest(url, { headers: { authorization: `Bearer ${token}` } }, { fetchFn, assertOutbound, timeoutMs })
    if (res.status === 412) throw new GoogleWorkspaceError('Drive file changed since reviewed.', 'google_drive_conflict', 412)
    if (!res.ok) throw new GoogleWorkspaceError(`Drive metadata failed: ${res.status}`, 'google_drive_metadata_failed', res.status === 404 ? 404 : 502)
    const file = await res.json()
    return { file, etag: res.headers.get('etag') || String(file.version || '') }
  }

  async function prepareDriveWrite(name, args, token) {
    const before = {}
    let etag = ''
    if (typeof args.file_id === 'string') {
      const current = await driveMetadata(token, args.file_id)
      before.file = current.file
      etag = current.etag
      if (name === 'google_drive_replace_file_content' && !isSupportedReplaceMime(current.file.mimeType)) {
        throw new GoogleWorkspaceError(
          'Content replacement supports plain-text files and Google Docs only. PDF, Word, Sheets, and Slides are unsupported.',
          'unsupported',
          400,
        )
      }
      if (name === 'google_drive_copy_file' && current.file.mimeType === FOLDER_MIME) {
        throw new GoogleWorkspaceError('Google Drive cannot copy a folder.', 'unsupported', 400)
      }
    }
    if (typeof args.parent_id === 'string') {
      const dest = await driveMetadata(token, args.parent_id)
      if (dest.file.mimeType !== FOLDER_MIME || dest.file.trashed) {
        throw new GoogleWorkspaceError('Destination must be an active folder.', 'google_drive_destination_invalid', 400)
      }
      before.destination = dest.file
    }
    return {
      name,
      args,
      before,
      etag,
      warning: name === 'google_drive_replace_file_content' ? 'formatting_will_be_replaced' : null,
    }
  }

  async function executeDriveWrite(action, token) {
    const current = await prepareDriveWrite(action.name, action.args, token)
    for (const key of ['file', 'destination']) {
      const reviewed = action.before?.[key]
      const latest = current.before?.[key]
      if (reviewed && (!latest || latest.id !== reviewed.id || String(latest.version) !== String(reviewed.version))) {
        throw new GoogleWorkspaceError('Drive file or destination changed after review.', 'google_drive_version_changed', 412)
      }
    }
    if (action.etag && current.etag && action.etag !== current.etag) {
      throw new GoogleWorkspaceError('Drive ETag changed after review.', 'google_drive_etag_changed', 412)
    }
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    if (action.etag) headers['if-match'] = action.etag
    let url = `${ep.driveApi}/files/${encodeURIComponent(String(action.args.file_id || ''))}`
    let method = 'PATCH'
    let body = {}
    if (action.name === 'google_drive_create_file') {
      url = `${ep.driveApi}/files`
      method = 'POST'
      body = { name: action.args.name, mimeType: action.args.file_type === 'google_doc' ? DOC_MIME : 'text/plain', ...(action.args.parent_id ? { parents: [action.args.parent_id] } : {}) }
    } else if (action.name === 'google_drive_create_folder') {
      url = `${ep.driveApi}/files`
      method = 'POST'
      body = { name: action.args.name, mimeType: FOLDER_MIME, ...(action.args.parent_id ? { parents: [action.args.parent_id] } : {}) }
    } else if (action.name === 'google_drive_update_file') {
      body = { ...(action.args.name !== undefined ? { name: action.args.name } : {}), ...(action.args.description !== undefined ? { description: action.args.description } : {}) }
    } else if (action.name === 'google_drive_replace_file_content') {
      url = `${ep.driveUploadApi}/files/${encodeURIComponent(String(action.args.file_id))}?uploadType=media`
      headers['content-type'] = 'text/plain; charset=utf-8'
      body = null
    } else if (action.name === 'google_drive_move_file') {
      url = `${ep.driveApi}/files/${encodeURIComponent(String(action.args.file_id))}?addParents=${encodeURIComponent(String(action.args.parent_id))}`
    } else if (action.name === 'google_drive_copy_file') {
      url = `${ep.driveApi}/files/${encodeURIComponent(String(action.args.file_id))}/copy`
      method = 'POST'
      body = { name: action.args.name, ...(action.args.parent_id ? { parents: [action.args.parent_id] } : {}) }
    } else if (action.name === 'google_drive_trash_file') {
      body = { trashed: true }
    } else if (action.name === 'google_drive_restore_file') {
      body = { trashed: false }
    }
    try {
      const res = await workspaceRequest(url, {
        method,
        headers,
        body: body === null ? String(action.args.content || '') : JSON.stringify(body),
      }, { fetchFn, assertOutbound, timeoutMs })
      if (res.status === 412) throw new GoogleWorkspaceError('Drive precondition failed (412).', 'google_drive_etag_changed', 412)
      if (res.status >= 500) throw new GoogleWriteUncertainError('Write outcome uncertain; no automatic retry.')
      if (!res.ok) throw new GoogleWorkspaceError(`Drive write failed: ${res.status}`, 'google_drive_write_failed', res.status)
      return await res.json().catch(() => ({ ok: true }))
    } catch (err) {
      if (err instanceof GoogleWorkspaceError) throw err
      // Network/timeout after write left process: NEVER retry automatically.
      throw new GoogleWriteUncertainError('Write outcome uncertain; check Google before trying again. No automatic retry.', err)
    }
  }

  async function importFromPicker({ principalId = 'local', scope = 'personal', caseId, fileIds = [] }) {
    const row = loadGrantRow(principalId, scope, 'google-drive')
    if (!row || !row.enabled) throw new GoogleWorkspaceError('Google Drive not connected.', 'google_not_connected', 409)
    const token = await accessTokenFor(row)
    const results = []
    // Supports multiple items with identical display names by keying strictly on file_id.
    for (const fileId of fileIds) {
      const { file, etag } = await driveMetadata(token, fileId)
      const dlUrl = file.mimeType === SHEET_MIME
        ? `${ep.driveApi}/files/${encodeURIComponent(fileId)}/export?mimeType=application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
        : `${ep.driveApi}/files/${encodeURIComponent(fileId)}?alt=media`
      const dlRes = await workspaceRequest(dlUrl, { headers: { authorization: `Bearer ${token}` } }, { fetchFn, assertOutbound, timeoutMs })
      if (!dlRes.ok) {
        results.push({ fileId, name: file.name, version: file.version, status: 'failed', error: `download_${dlRes.status}` })
        continue
      }
      const bytes = Buffer.from(await dlRes.arrayBuffer())
      let sheetCoverage = null
      if (file.mimeType === SHEET_MIME || String(file.name || '').toLowerCase().endsWith('.xlsx')) {
        if (readXlsxAllSheets) {
          sheetCoverage = await readXlsxAllSheets(bytes)
        } else {
          sheetCoverage = { allSheetsExported: false, note: 'full_xlsx_bytes_saved_use_xlsx_worker_for_multi_sheet_extract' }
        }
      }
      const mat = registerMaterial
        ? await registerMaterial({
            caseId,
            provider: 'google-drive',
            remoteId: fileId,
            version: file.version || etag,
            fileName: file.name,
            mimeType: file.mimeType,
            bytes: bytes.length,
            buffer: bytes,
            sourceUrl: file.webViewLink || `https://drive.google.com/file/d/${fileId}`,
          })
        : { id: `ev_${sha256Hex(fileId + ':' + (file.version || '')).slice(0, 12)}` }
      results.push({
        fileId,
        name: file.name,
        version: file.version || etag,
        sourceUrl: file.webViewLink || `https://drive.google.com/file/d/${fileId}`,
        materialId: mat?.id || null,
        bytes: bytes.length,
        sheetCoverage,
        status: 'ok',
      })
    }
    return { items: results }
  }

  async function readDriveFileBounded(token, fileId) {
    const { file } = await driveMetadata(token, fileId)
    const url = file.mimeType === DOC_MIME
      ? `${ep.driveApi}/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`
      : `${ep.driveApi}/files/${encodeURIComponent(fileId)}?alt=media`
    const res = await workspaceRequest(url, { headers: { authorization: `Bearer ${token}` } }, { fetchFn, assertOutbound, timeoutMs })
    if (!res.ok) throw new GoogleWorkspaceError(`Drive read failed: ${res.status}`, 'google_drive_read_failed', 502)
    const text = await res.text()
    const truncated = text.length > MAX_DRIVE_TEXT_CHARS
    return {
      fileId: file.id,
      name: file.name,
      version: file.version,
      text: text.slice(0, MAX_DRIVE_TEXT_CHARS),
      returnedChars: Math.min(text.length, MAX_DRIVE_TEXT_CHARS),
      totalChars: text.length,
      truncated,
      coverageNote: truncated ? `showing ${MAX_DRIVE_TEXT_CHARS} of ${text.length} chars` : 'complete',
    }
  }

  async function readGmailThreadBounded(token, threadId) {
    const res = await workspaceRequest(`${ep.gmailApi}/threads/${encodeURIComponent(threadId)}`, {
      headers: { authorization: `Bearer ${token}` },
    }, { fetchFn, assertOutbound, timeoutMs })
    if (!res.ok) throw new GoogleWorkspaceError(`Gmail thread read failed: ${res.status}`, 'gmail_read_failed', 502)
    const data = await res.json()
    const allMessages = Array.isArray(data.messages) ? data.messages : []
    const truncated = allMessages.length > MAX_THREAD_MESSAGES
    return {
      threadId,
      messages: allMessages.slice(0, MAX_THREAD_MESSAGES),
      returnedCount: Math.min(allMessages.length, MAX_THREAD_MESSAGES),
      totalCount: allMessages.length,
      truncated,
      coverageNote: truncated ? `showing ${MAX_THREAD_MESSAGES} of ${allMessages.length} messages` : 'complete',
    }
  }

  async function resolveCall(principalId, scope, toolName, args) {
    const provider = providerForTool(toolName)
    if (!isWorkspaceProviderAvailable(provider)) throw new GoogleWorkspaceError('Provider unavailable.', 'google_provider_unavailable', 403)
    const tool = WORKSPACE_TOOLS.find(t => t.name === toolName)
    if (!tool) throw new GoogleWorkspaceError('Unknown tool.', 'google_tool_unknown', 400)
    const row = loadGrantRow(principalId, scope, provider)
    if (!row || !row.enabled) throw new GoogleWorkspaceError('Connect this Google service first.', 'google_not_connected', 409)
    if (JSON.parse(row.disabledTools || '[]').includes(toolName)) {
      throw new GoogleWorkspaceError('This Google tool is disabled.', 'google_tool_disabled', 403)
    }
    if (tool.write && (row.readOnly || !row.writeEnabled)) {
      throw new GoogleWorkspaceError('Google connection is read-only.', 'google_read_only', 403)
    }
    return { provider, tool, row, args }
  }

  async function planGoogleWorkspaceCall({ principalId = 'local', scope = 'personal', toolName, args = {} }) {
    const { provider, tool, row } = await resolveCall(principalId, scope, toolName, args)
    if (!tool.write) return { type: 'run' }
    const token = await accessTokenFor(row)
    let before = null
    let etag = ''
    let warning = null
    if (provider === 'google-drive') {
      const prep = await prepareDriveWrite(toolName, args, token)
      before = prep.before
      etag = prep.etag
      warning = prep.warning
    } else if (provider === 'google-calendar' && args.event_id) {
      const calId = args.calendar_id || 'primary'
      const res = await workspaceRequest(`${ep.calendarApi}/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(args.event_id)}`, {
        headers: { authorization: `Bearer ${token}` },
      }, { fetchFn, assertOutbound, timeoutMs })
      if (!res.ok) throw new GoogleWorkspaceError('Calendar event unavailable.', 'calendar_event_unavailable', res.status === 404 ? 404 : 502)
      before = await res.json()
      etag = res.headers.get('etag') || before.etag || ''
    }
    const approvalId = randomUUID()
    const preview = {
      toolName,
      provider,
      account: row.accountEmail || '',
      to: args.to,
      cc: args.cc,
      bcc: args.bcc,
      subject: args.subject,
      body: args.body,
      timeZone: args.start?.timeZone || args.timeZone,
      attendees: args.attendees,
      sendUpdates: args.sendUpdates || 'all',
      before,
      etag,
      warning,
    }
    const stamp = nowIso()
    db.prepare('INSERT INTO google_workspace_approvals VALUES(?,?,?,?,?,?,?,?,?,?,?,? ,NULL,?,?)')
      .run(approvalId, principalId, scope, provider, toolName, row.grantId, row.accountEmail || '', etag,
        JSON.stringify(args), JSON.stringify(before), JSON.stringify(preview), 'pending', stamp, stamp)
    return { type: 'approval', approvalId, item: preview }
  }

  async function executeGoogleWorkspaceToolCall({ principalId = 'local', scope = 'personal', toolName, args = {} }) {
    const { provider, tool, row } = await resolveCall(principalId, scope, toolName, args)
    if (tool.write && row.requireWriteApproval) {
      throw new GoogleWorkspaceError('Approval required before write.', 'google_approval_required', 403)
    }
    const token = await accessTokenFor(row)
    if (toolName === 'google_drive_read_file') return { ok: true, data: await readDriveFileBounded(token, args.file_id) }
    if (toolName === 'gmail_read_thread') return { ok: true, data: await readGmailThreadBounded(token, args.thread_id) }
    if (provider === 'gmail' && !tool.write) {
      const res = await workspaceRequest(`${ep.gmailApi}/messages?q=${encodeURIComponent(args.query || '')}`, {
        headers: { authorization: `Bearer ${token}` },
      }, { fetchFn, assertOutbound, timeoutMs })
      if (!res.ok) throw new GoogleWorkspaceError(`Gmail read failed: ${res.status}`, 'gmail_read_failed', 502)
      return { ok: true, data: await res.json() }
    }
    if (provider === 'google-calendar' && !tool.write) {
      const res = await workspaceRequest(`${ep.calendarApi}/users/me/calendarList`, {
        headers: { authorization: `Bearer ${token}` },
      }, { fetchFn, assertOutbound, timeoutMs })
      if (!res.ok) throw new GoogleWorkspaceError(`Calendar read failed: ${res.status}`, 'calendar_read_failed', 502)
      return { ok: true, data: await res.json() }
    }
    throw new GoogleWorkspaceError('Action requires approval flow.', 'google_approval_required', 403)
  }

  async function executeApprovedGoogleWorkspaceCall({ principalId = 'local', scope = 'personal', approvalId }) {
    const approval = db.prepare('SELECT * FROM google_workspace_approvals WHERE id=?').get(approvalId)
    if (!approval) throw new GoogleWorkspaceError('Approval not found.', 'google_approval_not_found', 404)
    if (approval.principalId !== principalId || approval.scope !== scope) {
      throw new GoogleWorkspaceError('Approval actor mismatch.', 'google_actor_mismatch', 403)
    }
    if (approval.state !== 'pending') throw new GoogleWorkspaceError('Approval no longer pending.', 'google_approval_stale', 409)
    const args = JSON.parse(approval.argsJson)
    const before = JSON.parse(approval.beforeJson || 'null')
    const { provider, row } = await resolveCall(principalId, scope, approval.toolName, args)
    if (row.grantId !== approval.grantId || (row.accountEmail || '') !== (approval.accountEmail || '')) {
      db.prepare("UPDATE google_workspace_approvals SET state='invalidated', updatedAt=? WHERE id=?").run(nowIso(), approvalId)
      throw new GoogleWorkspaceError('Google account or grant changed after review.', 'google_grant_changed', 409)
    }
    const token = await accessTokenFor(row)
    let result
    try {
      if (provider === 'google-drive') {
        result = await executeDriveWrite({ name: approval.toolName, args, before, etag: approval.etag }, token)
      } else if (provider === 'google-calendar') {
        const calId = args.calendar_id || 'primary'
        const isDelete = approval.toolName === 'google_calendar_delete_event'
        const isUpdate = approval.toolName === 'google_calendar_update_event'
        const url = args.event_id
          ? `${ep.calendarApi}/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(args.event_id)}`
          : `${ep.calendarApi}/calendars/${encodeURIComponent(calId)}/events`
        if (isDelete || isUpdate) {
          const checkRes = await workspaceRequest(url, { headers: { authorization: `Bearer ${token}` } }, { fetchFn, assertOutbound, timeoutMs })
          const latest = await checkRes.json().catch(() => ({}))
          const latestEtag = checkRes.headers.get('etag') || latest.etag || ''
          if (approval.etag && latestEtag && approval.etag !== latestEtag) {
            throw new GoogleWorkspaceError('Calendar event etag changed after review.', 'google_event_etag_changed', 412)
          }
        }
        const res = await workspaceRequest(url, {
          method: isDelete ? 'DELETE' : isUpdate ? 'PATCH' : 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(approval.etag ? { 'if-match': approval.etag } : {}) },
          body: isDelete ? undefined : JSON.stringify(args),
        }, { fetchFn, assertOutbound, timeoutMs }).catch(err => {
          throw new GoogleWriteUncertainError('Calendar write uncertain; check Google before trying again. No automatic retry.', err)
        })
        if (res.status === 412) throw new GoogleWorkspaceError('Calendar event changed (412).', 'google_event_etag_changed', 412)
        if (res.status >= 500) throw new GoogleWriteUncertainError('Calendar write uncertain; no automatic retry.')
        if (!res.ok) throw new GoogleWorkspaceError(`Calendar write failed: ${res.status}`, 'calendar_write_failed', res.status)
        result = res.status === 204 ? { ok: true } : await res.json()
      } else {
        const endpoint = approval.toolName === 'gmail_send'
          ? `${ep.gmailApi}/messages/send`
          : approval.toolName === 'gmail_delete_draft'
            ? `${ep.gmailApi}/drafts/${encodeURIComponent(String(args.draft_id))}`
            : `${ep.gmailApi}/drafts`
        const res = await workspaceRequest(endpoint, {
          method: approval.toolName === 'gmail_delete_draft' ? 'DELETE' : 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: approval.toolName === 'gmail_delete_draft' ? undefined : JSON.stringify(args),
        }, { fetchFn, assertOutbound, timeoutMs }).catch(err => {
          throw new GoogleWriteUncertainError('Gmail write uncertain; check Google before trying again. No automatic retry.', err)
        })
        if (res.status >= 500) throw new GoogleWriteUncertainError('Gmail write uncertain; no automatic retry.')
        if (!res.ok) throw new GoogleWorkspaceError(`Gmail write failed: ${res.status}`, 'gmail_write_failed', res.status)
        result = res.status === 204 ? { ok: true } : await res.json()
      }
    } catch (err) {
      if (err instanceof GoogleWriteUncertainError) {
        db.prepare("UPDATE google_workspace_approvals SET state='uncertain', resultJson=?, updatedAt=? WHERE id=?")
          .run(JSON.stringify({ uncertain: true, retryable: false, error: err.code }), nowIso(), approvalId)
        throw err
      }
      if (err instanceof GoogleWorkspaceError && [409, 412].includes(err.status)) {
        db.prepare("UPDATE google_workspace_approvals SET state='rejected_stale', resultJson=?, updatedAt=? WHERE id=?")
          .run(JSON.stringify({ error: err.code }), nowIso(), approvalId)
      }
      throw err
    }
    // Never leak tokens into tool output or approval receipt.
    db.prepare("UPDATE google_workspace_approvals SET state='executed', resultJson=?, updatedAt=? WHERE id=?")
      .run(JSON.stringify(result), nowIso(), approvalId)
    return { ok: true, data: result, approvalId }
  }

  return {
    db,
    workspaceRequest: (url, init) => workspaceRequest(url, init, { fetchFn, assertOutbound, timeoutMs }),
    workspaceConnectorStatus,
    buildGoogleWorkspaceTools,
    startOAuth,
    publicHandler,
    finishOAuth,
    disconnect,
    withdrawPrincipal,
    updateToolSettings,
    refreshGrant,
    prepareDriveWrite,
    executeDriveWrite,
    importFromPicker,
    planGoogleWorkspaceCall,
    executeGoogleWorkspaceToolCall,
    executeApprovedGoogleWorkspaceCall,
    close() { db.close() },
  }
}

export function mountGoogleRoutes(ctx, { service, authorize, defineTool }) {
  const actorFrom = async (request, write) => {
    const scope = await authorize(request, write)
    return { scope, principalId: request.headers.get('x-juscite-principal') || 'local' }
  }
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/google/${path}`,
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
        const actor = await actorFrom(request, write)
        const input = write ? await request.json() : Object.fromEntries(url.searchParams)
        return Response.json({ ok: true, data: await handler(input, actor) }, { headers })
      } catch (error) {
        const status = error.googleError || error.integrationError ? error.status : 503
        const code = error.googleError ? error.code : error.integrationError ? error.message : 'google_workspace_unavailable'
        return Response.json({ ok: false, error: code, ...(error.uncertain ? { uncertain: true, retryable: false } : {}) }, { status, headers })
      }
    },
  }))

  route('status', ['GET'], (q, a) => service.workspaceConnectorStatus({ principalId: a.principalId, scope: a.scope, provider: q.provider || 'google-drive' }))
  route('tools', ['GET'], (_q, a) => service.buildGoogleWorkspaceTools({ principalId: a.principalId, scope: a.scope }))
  route('oauth/start', ['POST'], (input, a) => service.startOAuth({ ...input, principalId: a.principalId, scope: a.scope }))
  route('oauth/finish', ['POST'], (input, a) => service.finishOAuth({ ...input, principalId: a.principalId, scope: a.scope }))
  route('oauth/disconnect', ['POST'], (input, a) => service.disconnect({ ...input, principalId: a.principalId, scope: a.scope }))
  route('tools/settings', ['POST'], (input, a) => service.updateToolSettings({ ...input, principalId: a.principalId, scope: a.scope }))
  route('picker/import', ['POST'], (input, a) => service.importFromPicker({ ...input, principalId: a.principalId, scope: a.scope }))
  route('call', ['POST'], (input, a) => service.planGoogleWorkspaceCall({ ...input, principalId: a.principalId, scope: a.scope }))
  route('execute', ['POST'], (input, a) => service.executeGoogleWorkspaceToolCall({ ...input, principalId: a.principalId, scope: a.scope }))
  route('execute-approved', ['POST'], (input, a) => service.executeApprovedGoogleWorkspaceCall({ ...input, principalId: a.principalId, scope: a.scope }))

  // Single multi-action model tool per review decision 2026-12-14.
  if (defineTool && ctx.tools?.register) {
    ctx.effect(() => ctx.tools.register(defineTool({
      name: 'google_workspace',
      policy: 'on-request',
      description: 'Single multi-action Google Drive/Gmail/Calendar connector tool. Writes require an explicit approved approvalId; OAuth tokens are never returned.',
      parameters: {
        action: { type: 'string', required: true, description: 'Workspace tool action name (e.g. gmail_read_thread, google_drive_read_file, google_drive_replace_file_content).' },
        args: { type: 'object', additionalProperties: true, description: 'Action arguments.' },
        approvalId: { type: 'string', description: 'Required explicit approval ID for write actions.' },
      },
      async execute(input) {
        if (input.approvalId) {
          return await service.executeApprovedGoogleWorkspaceCall({ approvalId: input.approvalId })
        }
        return await service.executeGoogleWorkspaceToolCall({ toolName: input.action, args: input.args || {} })
      },
    })))
  }
}
