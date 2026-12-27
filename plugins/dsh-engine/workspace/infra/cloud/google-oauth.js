import { DatabaseSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEFAULT_TIMEOUT_MS, OAUTH_STATE_TTL_MS, nowIso, sha256Hex } from '../../lib/shared.js'
import { createPkcePair } from '../common.js'

export const DOC_MIME = 'application/vnd.google-apps.document'
export const SHEET_MIME = 'application/vnd.google-apps.spreadsheet'
export const FOLDER_MIME = 'application/vnd.google-apps.folder'
const KEYCHAIN_MASTER_KEY_REF = 'workspace.google.encryption_key'

export const DEFAULT_ENDPOINTS = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  driveApi: 'https://www.googleapis.com/drive/v3',
  driveUploadApi: 'https://www.googleapis.com/upload/drive/v3',
  gmailApi: 'https://gmail.googleapis.com/gmail/v1/users/me',
  calendarApi: 'https://www.googleapis.com/calendar/v3',
}

export const GOOGLE_PROVIDERS = {
  gmail: { name: 'Gmail', read: ['https://www.googleapis.com/auth/gmail.readonly'], write: ['https://www.googleapis.com/auth/gmail.compose'] },
  'google-calendar': {
    name: 'Google Calendar',
    read: ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'],
    write: ['https://www.googleapis.com/auth/calendar.events'],
  },
  'google-drive': { name: 'Google Drive', read: ['https://www.googleapis.com/auth/drive.file'], write: ['https://www.googleapis.com/auth/drive.file'] },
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
    super(message); this.code = code; this.status = status; this.googleError = true
  }
}

export class GoogleWriteUncertainError extends GoogleWorkspaceError {
  constructor(message, cause) {
    super(message, 'google_write_uncertain', 504); this.uncertain = true; this.retryable = false; this.cause = cause
  }
}

export function isWorkspaceProviderAvailable(provider) {
  const disabled = String(process.env.GOOGLE_WORKSPACE_DISABLED_PROVIDERS || '').split(',').map(s => s.trim()).filter(Boolean)
  return Boolean(GOOGLE_PROVIDERS[provider]) && !disabled.includes(provider)
}

export function googleWorkspaceEnv() {
  if (process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID?.trim() || process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET?.trim()) {
    return { clientId: process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID?.trim() || undefined, clientSecret: process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET?.trim() || undefined }
  }
  return { clientId: process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID?.trim() || undefined, clientSecret: process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET?.trim() || undefined }
}

export function requestedScopes(provider) {
  const cfg = GOOGLE_PROVIDERS[provider]
  if (!cfg) throw new GoogleWorkspaceError('Unknown Google provider.', 'google_provider_invalid', 400)
  return ['openid', 'email', ...cfg.read, ...cfg.write]
}

export function encryptFields(prefix, value, masterKeyHex) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(masterKeyHex, 'hex'), iv)
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()])
  return { [`encrypted_${prefix}`]: encrypted.toString('base64'), [`${prefix}_iv`]: iv.toString('base64'), [`${prefix}_tag`]: cipher.getAuthTag().toString('base64') }
}

export function decryptFields(row, prefix, masterKeyHex) {
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(masterKeyHex, 'hex'), Buffer.from(String(row[`${prefix}_iv`]), 'base64'))
  decipher.setAuthTag(Buffer.from(String(row[`${prefix}_tag`]), 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(String(row[`encrypted_${prefix}`]), 'base64')), decipher.final()]).toString('utf8')
}

export async function workspaceRequest(url, init = {}, { fetchFn = globalThis.fetch, assertOutbound, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const parsed = new URL(url)
  if (assertOutbound) assertOutbound(parsed.hostname)
  const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
  return await fetchFn(parsed.toString(), { ...init, signal })
}

export function workspaceToolList(provider, grant = null) {
  const disabled = grant?.disabledTools || []
  return WORKSPACE_TOOLS.filter(t => !provider || t.provider === provider).map(t => ({
    name: t.name, provider: t.provider, title: t.title, description: t.summary, write: t.write,
    enabled: !disabled.includes(t.name) && !(grant?.readOnly && t.write),
  }))
}

export function parseDriveWrite(name, input = {}) {
  const tool = DRIVE_WRITE_TOOLS.find(t => t.name === name)
  if (!tool) throw new GoogleWorkspaceError('Unknown Google Drive write action.', 'google_drive_write_unknown', 400)
  return { tool, args: { ...input } }
}

export const isSupportedReplaceMime = mimeType => ['text/plain', DOC_MIME].includes(String(mimeType || ''))

export function openGoogleDb(dataDir) {
  const dir = join(resolve(dataDir), 'modules')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'cloud-drives.sqlite'))
  db.exec(`
    CREATE TABLE IF NOT EXISTS google_workspace_grants(
      principalId TEXT NOT NULL, scope TEXT NOT NULL, provider TEXT NOT NULL, grantId TEXT NOT NULL,
      accountEmail TEXT, oauthScope TEXT, encrypted_tokens TEXT NOT NULL, tokens_iv TEXT NOT NULL, tokens_tag TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, readOnly INTEGER NOT NULL DEFAULT 0, writeEnabled INTEGER NOT NULL DEFAULT 1,
      requireWriteApproval INTEGER NOT NULL DEFAULT 1, disabledTools TEXT NOT NULL DEFAULT '[]', expiresAt TEXT, updatedAt TEXT NOT NULL,
      PRIMARY KEY(principalId, scope, provider));
    CREATE TABLE IF NOT EXISTS google_workspace_oauth_states(
      stateHash TEXT PRIMARY KEY, provider TEXT NOT NULL, principalId TEXT NOT NULL, scope TEXT NOT NULL,
      codeVerifier TEXT NOT NULL, redirectUri TEXT NOT NULL, pendingCode TEXT, expiresAt INTEGER NOT NULL, usedAt INTEGER);
    CREATE TABLE IF NOT EXISTS google_workspace_approvals(
      id TEXT PRIMARY KEY, principalId TEXT NOT NULL, scope TEXT NOT NULL, provider TEXT NOT NULL, toolName TEXT NOT NULL,
      grantId TEXT NOT NULL, accountEmail TEXT, etag TEXT, argsJson TEXT NOT NULL, beforeJson TEXT, previewJson TEXT NOT NULL,
      state TEXT NOT NULL, resultJson TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
  `)
  return db
}

export const loadGrantRow = (st, principalId, scope, provider) =>
  st.db.prepare('SELECT * FROM google_workspace_grants WHERE principalId=? AND scope=? AND provider=?').get(principalId, scope, provider) || null

export function sanitizeGrant(row) {
  if (!row) return { connected: false, enabled: false }
  return {
    connected: !!row.enabled, enabled: !!row.enabled, provider: row.provider, grantId: row.grantId,
    accountEmail: row.accountEmail || '', readOnly: !!row.readOnly, writeEnabled: !!row.writeEnabled,
    requireWriteApproval: !!row.requireWriteApproval, disabledTools: JSON.parse(row.disabledTools || '[]'),
    expiresAt: row.expiresAt || null, updatedAt: row.updatedAt,
  }
}

const clientCreds = st => (st.oauthConfig?.clientId && st.oauthConfig?.clientSecret ? st.oauthConfig : googleWorkspaceEnv())

export async function masterKey(st) {
  if (!st.keychain) throw new GoogleWorkspaceError('Keychain unavailable.', 'keychain_unavailable', 503)
  let hex = await st.keychain.get(KEYCHAIN_MASTER_KEY_REF)
  if (!hex) { hex = randomBytes(32).toString('hex'); await st.keychain.set(KEYCHAIN_MASTER_KEY_REF, hex) }
  return hex
}

export async function workspaceConnectorStatus(st, { principalId = 'local', scope = 'personal', provider }) {
  const cfg = clientCreds(st), grant = sanitizeGrant(loadGrantRow(st, principalId, scope, provider))
  return {
    provider, available: isWorkspaceProviderAvailable(provider), configured: Boolean(cfg.clientId && cfg.clientSecret),
    missingConfig: !cfg.clientId || !cfg.clientSecret ? ['client_id', 'client_secret'] : [],
    ...grant, tools: workspaceToolList(provider, grant),
  }
}

export async function buildGoogleWorkspaceTools(st, { principalId = 'local', scope = 'personal' } = {}) {
  const tools = []
  for (const provider of Object.keys(GOOGLE_PROVIDERS)) {
    if (!isWorkspaceProviderAvailable(provider)) continue
    const row = loadGrantRow(st, principalId, scope, provider)
    if (!row || !row.enabled) continue
    const disabled = JSON.parse(row.disabledTools || '[]')
    for (const t of WORKSPACE_TOOLS) {
      if (t.provider !== provider || disabled.includes(t.name) || (t.write && (row.readOnly || !row.writeEnabled))) continue
      tools.push({ name: t.name, provider, title: t.title, description: t.summary, write: t.write })
    }
  }
  return tools
}

export async function startOAuth(st, { provider, principalId = 'local', scope = 'personal', redirectUri }) {
  if (!GOOGLE_PROVIDERS[provider]) throw new GoogleWorkspaceError('Unknown Google provider.', 'google_provider_invalid', 400)
  const cfg = clientCreds(st)
  if (!cfg.clientId || !cfg.clientSecret) throw new GoogleWorkspaceError('Google OAuth client is not configured.', 'google_oauth_not_configured', 400)
  const state = randomBytes(24).toString('base64url'), { codeVerifier, codeChallenge } = createPkcePair()
  st.db.prepare('INSERT INTO google_workspace_oauth_states VALUES(?,?,?,?,?,?,NULL,?,NULL)')
    .run(sha256Hex(state), provider, principalId, scope, codeVerifier, redirectUri, st.now() + OAUTH_STATE_TTL_MS)
  const url = new URL(st.ep.authUrl)
  for (const [k, v] of [['client_id', cfg.clientId], ['redirect_uri', redirectUri], ['response_type', 'code'],
    ['scope', requestedScopes(provider).join(' ')], ['state', state], ['code_challenge', codeChallenge],
    ['code_challenge_method', 'S256'], ['access_type', 'offline'], ['prompt', 'consent']]) url.searchParams.set(k, v)
  return { provider, state, authorizationUrl: url.toString() }
}

// Anonymous GET /oauth2/callback handler: captures one-time pending code only; NO token exchange.
export function publicHandler(st, request) {
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }
  if (request.method !== 'GET') return Response.json({ ok: false, code: 'method_not_allowed' }, { status: 405, headers })
  const sp = new URL(request.url).searchParams
  const state = sp.get('state') || '', code = sp.get('code') || '', error = sp.get('error') || ''
  if (error) return Response.json({ ok: false, code: 'oauth_provider_denied' }, { status: 400, headers })
  if (!state || !code) return Response.json({ ok: false, code: 'oauth_callback_invalid' }, { status: 400, headers })
  const hash = sha256Hex(state)
  const row = st.db.prepare('SELECT * FROM google_workspace_oauth_states WHERE stateHash=?').get(hash)
  if (!row || row.usedAt || row.expiresAt <= st.now()) return Response.json({ ok: false, code: 'oauth_state_invalid' }, { status: 400, headers })
  st.db.prepare('UPDATE google_workspace_oauth_states SET pendingCode=? WHERE stateHash=? AND usedAt IS NULL').run(code, hash)
  return Response.json({ ok: true, provider: row.provider, message: 'callback_recorded_complete_in_authenticated_session' }, { headers })
}

export async function finishOAuth(st, { provider, state, code, principalId = 'local', scope = 'personal', accountEmail = '' }) {
  const hash = sha256Hex(String(state || ''))
  const row = st.db.prepare('SELECT * FROM google_workspace_oauth_states WHERE stateHash=?').get(hash)
  if (!row) throw new GoogleWorkspaceError('Invalid OAuth state.', 'oauth_state_invalid', 400)
  if (row.usedAt) throw new GoogleWorkspaceError('OAuth state already used.', 'oauth_state_replayed', 409)
  if (row.expiresAt <= st.now()) throw new GoogleWorkspaceError('OAuth state expired.', 'oauth_state_expired', 400)
  if (row.provider !== provider) throw new GoogleWorkspaceError('OAuth provider mismatch.', 'oauth_state_provider_mismatch', 400)
  if (row.principalId !== principalId || row.scope !== scope) throw new GoogleWorkspaceError('OAuth actor mismatch.', 'oauth_actor_mismatch', 403)
  const authCode = code || row.pendingCode
  if (!authCode) throw new GoogleWorkspaceError('Authorization code missing.', 'oauth_code_missing', 400)
  if (!st.db.prepare('UPDATE google_workspace_oauth_states SET usedAt=?, pendingCode=NULL WHERE stateHash=? AND usedAt IS NULL').run(st.now(), hash).changes)
    throw new GoogleWorkspaceError('OAuth state already used.', 'oauth_state_replayed', 409)
  const cfg = clientCreds(st)
  if (!cfg.clientId || !cfg.clientSecret) throw new GoogleWorkspaceError('Google OAuth client is not configured.', 'google_oauth_not_configured', 400)
  const res = await workspaceRequest(st.ep.tokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: authCode, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: row.redirectUri, code_verifier: row.codeVerifier }).toString(),
  }, st.reqOpts)
  if (!res.ok) throw new GoogleWorkspaceError('Token exchange failed.', 'oauth_token_exchange_failed', 502)
  const token = await res.json()
  if (!token.access_token) throw new GoogleWorkspaceError('Invalid token response.', 'oauth_token_invalid', 502)
  const enc = encryptFields('tokens', JSON.stringify({ access_token: token.access_token, refresh_token: token.refresh_token || null }), await masterKey(st))
  const expiresAt = token.expires_in ? new Date(st.now() + Number(token.expires_in) * 1000).toISOString() : null
  st.db.prepare(`INSERT OR REPLACE INTO google_workspace_grants
    (principalId,scope,provider,grantId,accountEmail,oauthScope,encrypted_tokens,tokens_iv,tokens_tag,enabled,readOnly,writeEnabled,requireWriteApproval,disabledTools,expiresAt,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,1,0,1,1,'[]',?,?)`)
    .run(principalId, scope, provider, randomUUID(), token.email || accountEmail || '', token.scope || requestedScopes(provider).join(' '),
      enc.encrypted_tokens, enc.tokens_iv, enc.tokens_tag, expiresAt, nowIso())
  return sanitizeGrant(loadGrantRow(st, principalId, scope, provider))
}

export async function disconnectGrant(st, { principalId = 'local', scope = 'personal', provider }) {
  st.db.prepare('DELETE FROM google_workspace_grants WHERE principalId=? AND scope=? AND provider=?').run(principalId, scope, provider)
  st.db.prepare("UPDATE google_workspace_approvals SET state='invalidated', updatedAt=? WHERE principalId=? AND scope=? AND provider=? AND state='pending'")
    .run(nowIso(), principalId, scope, provider)
  return { disconnected: true, provider }
}

export function withdrawPrincipal(st, principalId) {
  st.db.prepare('DELETE FROM google_workspace_grants WHERE principalId=?').run(principalId)
  st.db.prepare('UPDATE google_workspace_oauth_states SET usedAt=?, pendingCode=NULL WHERE principalId=? AND usedAt IS NULL').run(st.now(), principalId)
  st.db.prepare("UPDATE google_workspace_approvals SET state='invalidated', updatedAt=? WHERE principalId=? AND state='pending'").run(nowIso(), principalId)
  return { revoked: true }
}

export function updateToolSettings(st, { principalId = 'local', scope = 'personal', provider, readOnly, disabledTools, requireWriteApproval }) {
  const row = loadGrantRow(st, principalId, scope, provider)
  if (!row) throw new GoogleWorkspaceError('Google provider not connected.', 'google_not_connected', 404)
  st.db.prepare('UPDATE google_workspace_grants SET readOnly=?, disabledTools=?, requireWriteApproval=?, updatedAt=? WHERE principalId=? AND scope=? AND provider=?')
    .run(readOnly === undefined ? row.readOnly : (readOnly ? 1 : 0),
      disabledTools === undefined ? row.disabledTools : JSON.stringify(disabledTools),
      requireWriteApproval === undefined ? row.requireWriteApproval : (requireWriteApproval ? 1 : 0),
      nowIso(), principalId, scope, provider)
  return sanitizeGrant(loadGrantRow(st, principalId, scope, provider))
}

export async function accessTokenFor(st, row) {
  const tokens = JSON.parse(decryptFields(row, 'tokens', await masterKey(st)))
  if (!tokens.access_token) throw new GoogleWorkspaceError('Token missing.', 'google_token_missing', 401)
  return tokens.access_token
}

// Late refresh check: never resurrects a disconnected/deleted grant.
export async function refreshGrant(st, { principalId = 'local', scope = 'personal', provider }) {
  const row = loadGrantRow(st, principalId, scope, provider)
  if (!row || !row.enabled) throw new GoogleWorkspaceError('Google provider disconnected.', 'google_not_connected', 409)
  const capturedGrantId = row.grantId, key = await masterKey(st)
  const existing = JSON.parse(decryptFields(row, 'tokens', key))
  if (!existing.refresh_token) throw new GoogleWorkspaceError('Refresh token missing.', 'google_refresh_missing', 401)
  const cfg = clientCreds(st)
  const res = await workspaceRequest(st.ep.tokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: existing.refresh_token, client_id: cfg.clientId || '', client_secret: cfg.clientSecret || '' }).toString(),
  }, st.reqOpts)
  if (!res.ok) throw new GoogleWorkspaceError('Refresh failed.', 'google_refresh_failed', 502)
  const refreshed = await res.json(), latest = loadGrantRow(st, principalId, scope, provider)
  if (!latest || !latest.enabled || latest.grantId !== capturedGrantId)
    throw new GoogleWorkspaceError('Grant disconnected during refresh.', 'google_grant_changed', 409)
  const enc = encryptFields('tokens', JSON.stringify({ access_token: refreshed.access_token, refresh_token: refreshed.refresh_token || existing.refresh_token }), key)
  const expiresAt = refreshed.expires_in ? new Date(st.now() + Number(refreshed.expires_in) * 1000).toISOString() : latest.expiresAt
  st.db.prepare('UPDATE google_workspace_grants SET encrypted_tokens=?, tokens_iv=?, tokens_tag=?, expiresAt=?, updatedAt=? WHERE principalId=? AND scope=? AND provider=? AND grantId=?')
    .run(enc.encrypted_tokens, enc.tokens_iv, enc.tokens_tag, expiresAt, nowIso(), principalId, scope, provider, capturedGrantId)
  return sanitizeGrant(loadGrantRow(st, principalId, scope, provider))
}
