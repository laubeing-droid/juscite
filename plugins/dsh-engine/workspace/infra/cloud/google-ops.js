import { randomUUID } from 'node:crypto'
import { nowIso, sha256Hex } from '../../lib/shared.js'
import {
  DOC_MIME, FOLDER_MIME, SHEET_MIME, WORKSPACE_TOOLS,
  GoogleWorkspaceError, GoogleWriteUncertainError,
  accessTokenFor, isSupportedReplaceMime, isWorkspaceProviderAvailable, loadGrantRow, workspaceRequest,
} from './google-oauth.js'

const MAX_DRIVE_TEXT_CHARS = 60_000
const MAX_THREAD_MESSAGES = 20

function providerForTool(name) {
  if (name.startsWith('gmail_')) return 'gmail'
  if (name.startsWith('google_calendar_')) return 'google-calendar'
  if (name.startsWith('google_drive_')) return 'google-drive'
  throw new GoogleWorkspaceError(`Unknown Google tool: ${name}`, 'google_tool_unknown', 400)
}

async function driveMetadata(st, token, fileId) {
  const url = `${st.ep.driveApi}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,description,parents,trashed,version,webViewLink&supportsAllDrives=true`
  const res = await workspaceRequest(url, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
  if (res.status === 412) throw new GoogleWorkspaceError('Drive file changed since reviewed.', 'google_drive_conflict', 412)
  if (!res.ok) throw new GoogleWorkspaceError(`Drive metadata failed: ${res.status}`, 'google_drive_metadata_failed', res.status === 404 ? 404 : 502)
  const file = await res.json()
  return { file, etag: res.headers.get('etag') || String(file.version || '') }
}

export async function prepareDriveWrite(st, name, args, token) {
  const before = {}
  let etag = ''
  if (typeof args.file_id === 'string') {
    const current = await driveMetadata(st, token, args.file_id)
    before.file = current.file; etag = current.etag
    if (name === 'google_drive_replace_file_content' && !isSupportedReplaceMime(current.file.mimeType)) {
      throw new GoogleWorkspaceError('Content replacement supports plain-text files and Google Docs only. PDF, Word, Sheets, and Slides are unsupported.', 'unsupported', 400)
    }
    if (name === 'google_drive_copy_file' && current.file.mimeType === FOLDER_MIME) {
      throw new GoogleWorkspaceError('Google Drive cannot copy a folder.', 'unsupported', 400)
    }
  }
  if (typeof args.parent_id === 'string') {
    const dest = await driveMetadata(st, token, args.parent_id)
    if (dest.file.mimeType !== FOLDER_MIME || dest.file.trashed) {
      throw new GoogleWorkspaceError('Destination must be an active folder.', 'google_drive_destination_invalid', 400)
    }
    before.destination = dest.file
  }
  return { name, args, before, etag, warning: name === 'google_drive_replace_file_content' ? 'formatting_will_be_replaced' : null }
}

function buildDriveWriteRequest(st, action, token) {
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  if (action.etag) headers['if-match'] = action.etag
  const encId = encodeURIComponent(String(action.args.file_id || ''))
  const parents = action.args.parent_id ? { parents: [action.args.parent_id] } : {}
  const map = {
    google_drive_create_file: { url: `${st.ep.driveApi}/files`, method: 'POST', body: { name: action.args.name, mimeType: action.args.file_type === 'google_doc' ? DOC_MIME : 'text/plain', ...parents } },
    google_drive_create_folder: { url: `${st.ep.driveApi}/files`, method: 'POST', body: { name: action.args.name, mimeType: FOLDER_MIME, ...parents } },
    google_drive_update_file: { url: `${st.ep.driveApi}/files/${encId}`, method: 'PATCH', body: { ...(action.args.name !== undefined ? { name: action.args.name } : {}), ...(action.args.description !== undefined ? { description: action.args.description } : {}) } },
    google_drive_replace_file_content: { url: `${st.ep.driveUploadApi}/files/${encId}?uploadType=media`, method: 'PATCH', body: null, contentType: 'text/plain; charset=utf-8' },
    google_drive_move_file: { url: `${st.ep.driveApi}/files/${encId}?addParents=${encodeURIComponent(String(action.args.parent_id))}`, method: 'PATCH', body: {} },
    google_drive_copy_file: { url: `${st.ep.driveApi}/files/${encId}/copy`, method: 'POST', body: { name: action.args.name, ...parents } },
    google_drive_trash_file: { url: `${st.ep.driveApi}/files/${encId}`, method: 'PATCH', body: { trashed: true } },
    google_drive_restore_file: { url: `${st.ep.driveApi}/files/${encId}`, method: 'PATCH', body: { trashed: false } },
  }
  const spec = map[action.name] || { url: `${st.ep.driveApi}/files/${encId}`, method: 'PATCH', body: {} }
  if (spec.contentType) headers['content-type'] = spec.contentType
  return { url: spec.url, method: spec.method, headers, body: spec.body === null ? String(action.args.content || '') : JSON.stringify(spec.body) }
}

export async function executeDriveWrite(st, action, token) {
  const current = await prepareDriveWrite(st, action.name, action.args, token)
  for (const key of ['file', 'destination']) {
    const reviewed = action.before?.[key], latest = current.before?.[key]
    if (reviewed && (!latest || latest.id !== reviewed.id || String(latest.version) !== String(reviewed.version)))
      throw new GoogleWorkspaceError('Drive file or destination changed after review.', 'google_drive_version_changed', 412)
  }
  if (action.etag && current.etag && action.etag !== current.etag)
    throw new GoogleWorkspaceError('Drive ETag changed after review.', 'google_drive_etag_changed', 412)
  const req = buildDriveWriteRequest(st, action, token)
  try {
    const res = await workspaceRequest(req.url, { method: req.method, headers: req.headers, body: req.body }, st.reqOpts)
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

export async function importFromPicker(st, { principalId = 'local', scope = 'personal', caseId, fileIds = [] }) {
  const row = loadGrantRow(st, principalId, scope, 'google-drive')
  if (!row || !row.enabled) throw new GoogleWorkspaceError('Google Drive not connected.', 'google_not_connected', 409)
  const token = await accessTokenFor(st, row), results = []
  // Supports multiple items with identical display names by keying strictly on file_id.
  for (const fileId of fileIds) {
    const { file, etag } = await driveMetadata(st, token, fileId)
    const dlUrl = file.mimeType === SHEET_MIME
      ? `${st.ep.driveApi}/files/${encodeURIComponent(fileId)}/export?mimeType=application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
      : `${st.ep.driveApi}/files/${encodeURIComponent(fileId)}?alt=media`
    const dlRes = await workspaceRequest(dlUrl, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
    if (!dlRes.ok) { results.push({ fileId, name: file.name, version: file.version, status: 'failed', error: `download_${dlRes.status}` }); continue }
    const bytes = Buffer.from(await dlRes.arrayBuffer())
    let sheetCoverage = null
    if (file.mimeType === SHEET_MIME || String(file.name || '').toLowerCase().endsWith('.xlsx')) {
      sheetCoverage = st.readXlsxAllSheets ? await st.readXlsxAllSheets(bytes) : { allSheetsExported: false, note: 'full_xlsx_bytes_saved_use_xlsx_worker_for_multi_sheet_extract' }
    }
    const sourceUrl = file.webViewLink || `https://drive.google.com/file/d/${fileId}`
    const mat = st.registerMaterial
      ? await st.registerMaterial({ caseId, provider: 'google-drive', remoteId: fileId, version: file.version || etag, fileName: file.name, mimeType: file.mimeType, bytes: bytes.length, buffer: bytes, sourceUrl })
      : { id: `ev_${sha256Hex(fileId + ':' + (file.version || '')).slice(0, 12)}` }
    results.push({ fileId, name: file.name, version: file.version || etag, sourceUrl, materialId: mat?.id || null, bytes: bytes.length, sheetCoverage, status: 'ok' })
  }
  return { items: results }
}

async function readDriveFileBounded(st, token, fileId) {
  const { file } = await driveMetadata(st, token, fileId)
  const url = file.mimeType === DOC_MIME
    ? `${st.ep.driveApi}/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`
    : `${st.ep.driveApi}/files/${encodeURIComponent(fileId)}?alt=media`
  const res = await workspaceRequest(url, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
  if (!res.ok) throw new GoogleWorkspaceError(`Drive read failed: ${res.status}`, 'google_drive_read_failed', 502)
  const text = await res.text(), truncated = text.length > MAX_DRIVE_TEXT_CHARS
  return {
    fileId: file.id, name: file.name, version: file.version, text: text.slice(0, MAX_DRIVE_TEXT_CHARS),
    returnedChars: Math.min(text.length, MAX_DRIVE_TEXT_CHARS), totalChars: text.length, truncated,
    coverageNote: truncated ? `showing ${MAX_DRIVE_TEXT_CHARS} of ${text.length} chars` : 'complete',
  }
}

async function readGmailThread(st, token, threadId) {
  const res = await workspaceRequest(`${st.ep.gmailApi}/threads/${encodeURIComponent(threadId)}`, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
  if (!res.ok) throw new GoogleWorkspaceError(`Gmail thread read failed: ${res.status}`, 'gmail_read_failed', 502)
  const data = await res.json(), allMessages = Array.isArray(data.messages) ? data.messages : []
  const truncated = allMessages.length > MAX_THREAD_MESSAGES
  return {
    threadId, messages: allMessages.slice(0, MAX_THREAD_MESSAGES),
    returnedCount: Math.min(allMessages.length, MAX_THREAD_MESSAGES), totalCount: allMessages.length, truncated,
    coverageNote: truncated ? `showing ${MAX_THREAD_MESSAGES} of ${allMessages.length} messages` : 'complete',
  }
}

function resolveCall(st, principalId, scope, toolName, args) {
  const provider = providerForTool(toolName)
  if (!isWorkspaceProviderAvailable(provider)) throw new GoogleWorkspaceError('Provider unavailable.', 'google_provider_unavailable', 403)
  const tool = WORKSPACE_TOOLS.find(t => t.name === toolName)
  if (!tool) throw new GoogleWorkspaceError('Unknown tool.', 'google_tool_unknown', 400)
  const row = loadGrantRow(st, principalId, scope, provider)
  if (!row || !row.enabled) throw new GoogleWorkspaceError('Connect this Google service first.', 'google_not_connected', 409)
  if (JSON.parse(row.disabledTools || '[]').includes(toolName)) throw new GoogleWorkspaceError('This Google tool is disabled.', 'google_tool_disabled', 403)
  if (tool.write && (row.readOnly || !row.writeEnabled)) throw new GoogleWorkspaceError('Google connection is read-only.', 'google_read_only', 403)
  return { provider, tool, row, args }
}

export async function planGoogleWorkspaceCall(st, { principalId = 'local', scope = 'personal', toolName, args = {} }) {
  const { provider, tool, row } = resolveCall(st, principalId, scope, toolName, args)
  if (!tool.write) return { type: 'run' }
  const token = await accessTokenFor(st, row)
  let before = null, etag = '', warning = null
  if (provider === 'google-drive') {
    ({ before, etag, warning } = await prepareDriveWrite(st, toolName, args, token))
  } else if (provider === 'google-calendar' && args.event_id) {
    const calId = args.calendar_id || 'primary'
    const res = await workspaceRequest(`${st.ep.calendarApi}/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(args.event_id)}`, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
    if (!res.ok) throw new GoogleWorkspaceError('Calendar event unavailable.', 'calendar_event_unavailable', res.status === 404 ? 404 : 502)
    before = await res.json(); etag = res.headers.get('etag') || before.etag || ''
  }
  const approvalId = randomUUID(), stamp = nowIso()
  const preview = {
    toolName, provider, account: row.accountEmail || '', to: args.to, cc: args.cc, bcc: args.bcc, subject: args.subject, body: args.body,
    timeZone: args.start?.timeZone || args.timeZone, attendees: args.attendees, sendUpdates: args.sendUpdates || 'all', before, etag, warning,
  }
  st.db.prepare('INSERT INTO google_workspace_approvals VALUES(?,?,?,?,?,?,?,?,?,?,?,? ,NULL,?,?)')
    .run(approvalId, principalId, scope, provider, toolName, row.grantId, row.accountEmail || '', etag,
      JSON.stringify(args), JSON.stringify(before), JSON.stringify(preview), 'pending', stamp, stamp)
  return { type: 'approval', approvalId, item: preview }
}

export async function executeGoogleWorkspaceToolCall(st, { principalId = 'local', scope = 'personal', toolName, args = {} }) {
  const { provider, tool, row } = resolveCall(st, principalId, scope, toolName, args)
  if (tool.write && row.requireWriteApproval) throw new GoogleWorkspaceError('Approval required before write.', 'google_approval_required', 403)
  const token = await accessTokenFor(st, row)
  if (toolName === 'google_drive_read_file') return { ok: true, data: await readDriveFileBounded(st, token, args.file_id) }
  if (toolName === 'gmail_read_thread') return { ok: true, data: await readGmailThread(st, token, args.thread_id) }
  if (provider === 'gmail' && !tool.write) {
    const res = await workspaceRequest(`${st.ep.gmailApi}/messages?q=${encodeURIComponent(args.query || '')}`, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
    if (!res.ok) throw new GoogleWorkspaceError(`Gmail read failed: ${res.status}`, 'gmail_read_failed', 502)
    return { ok: true, data: await res.json() }
  }
  if (provider === 'google-calendar' && !tool.write) {
    const res = await workspaceRequest(`${st.ep.calendarApi}/users/me/calendarList`, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
    if (!res.ok) throw new GoogleWorkspaceError(`Calendar read failed: ${res.status}`, 'calendar_read_failed', 502)
    return { ok: true, data: await res.json() }
  }
  throw new GoogleWorkspaceError('Action requires approval flow.', 'google_approval_required', 403)
}

async function execCalendarWrite(st, approval, args, token) {
  const calId = args.calendar_id || 'primary', isDelete = approval.toolName === 'google_calendar_delete_event', isUpdate = approval.toolName === 'google_calendar_update_event'
  const url = args.event_id ? `${st.ep.calendarApi}/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(args.event_id)}` : `${st.ep.calendarApi}/calendars/${encodeURIComponent(calId)}/events`
  if (isDelete || isUpdate) {
    const checkRes = await workspaceRequest(url, { headers: { authorization: `Bearer ${token}` } }, st.reqOpts)
    const latest = await checkRes.json().catch(() => ({}))
    const latestEtag = checkRes.headers.get('etag') || latest.etag || ''
    if (approval.etag && latestEtag && approval.etag !== latestEtag) throw new GoogleWorkspaceError('Calendar event etag changed after review.', 'google_event_etag_changed', 412)
  }
  const res = await workspaceRequest(url, {
    method: isDelete ? 'DELETE' : isUpdate ? 'PATCH' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(approval.etag ? { 'if-match': approval.etag } : {}) },
    body: isDelete ? undefined : JSON.stringify(args),
  }, st.reqOpts).catch(err => { throw new GoogleWriteUncertainError('Calendar write uncertain; check Google before trying again. No automatic retry.', err) })
  if (res.status === 412) throw new GoogleWorkspaceError('Calendar event changed (412).', 'google_event_etag_changed', 412)
  if (res.status >= 500) throw new GoogleWriteUncertainError('Calendar write uncertain; no automatic retry.')
  if (!res.ok) throw new GoogleWorkspaceError(`Calendar write failed: ${res.status}`, 'calendar_write_failed', res.status)
  return res.status === 204 ? { ok: true } : await res.json()
}

async function execGmailWrite(st, approval, args, token) {
  const isDelete = approval.toolName === 'gmail_delete_draft'
  const endpoint = approval.toolName === 'gmail_send' ? `${st.ep.gmailApi}/messages/send` : isDelete ? `${st.ep.gmailApi}/drafts/${encodeURIComponent(String(args.draft_id))}` : `${st.ep.gmailApi}/drafts`
  const res = await workspaceRequest(endpoint, {
    method: isDelete ? 'DELETE' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: isDelete ? undefined : JSON.stringify(args),
  }, st.reqOpts).catch(err => { throw new GoogleWriteUncertainError('Gmail write uncertain; check Google before trying again. No automatic retry.', err) })
  if (res.status >= 500) throw new GoogleWriteUncertainError('Gmail write uncertain; no automatic retry.')
  if (!res.ok) throw new GoogleWorkspaceError(`Gmail write failed: ${res.status}`, 'gmail_write_failed', res.status)
  return res.status === 204 ? { ok: true } : await res.json()
}

export async function executeApprovedGoogleWorkspaceCall(st, { principalId = 'local', scope = 'personal', approvalId }) {
  const approval = st.db.prepare('SELECT * FROM google_workspace_approvals WHERE id=?').get(approvalId)
  if (!approval) throw new GoogleWorkspaceError('Approval not found.', 'google_approval_not_found', 404)
  if (approval.principalId !== principalId || approval.scope !== scope) throw new GoogleWorkspaceError('Approval actor mismatch.', 'google_actor_mismatch', 403)
  if (approval.state !== 'pending') throw new GoogleWorkspaceError('Approval no longer pending.', 'google_approval_stale', 409)
  const args = JSON.parse(approval.argsJson), before = JSON.parse(approval.beforeJson || 'null')
  const { provider, row } = resolveCall(st, principalId, scope, approval.toolName, args)
  if (row.grantId !== approval.grantId || (row.accountEmail || '') !== (approval.accountEmail || '')) {
    st.db.prepare("UPDATE google_workspace_approvals SET state='invalidated', updatedAt=? WHERE id=?").run(nowIso(), approvalId)
    throw new GoogleWorkspaceError('Google account or grant changed after review.', 'google_grant_changed', 409)
  }
  const token = await accessTokenFor(st, row)
  let result
  try {
    result = provider === 'google-drive'
      ? await executeDriveWrite(st, { name: approval.toolName, args, before, etag: approval.etag }, token)
      : provider === 'google-calendar' ? await execCalendarWrite(st, approval, args, token) : await execGmailWrite(st, approval, args, token)
  } catch (err) {
    if (err instanceof GoogleWriteUncertainError) {
      st.db.prepare("UPDATE google_workspace_approvals SET state='uncertain', resultJson=?, updatedAt=? WHERE id=?")
        .run(JSON.stringify({ uncertain: true, retryable: false, error: err.code }), nowIso(), approvalId)
    } else if (err instanceof GoogleWorkspaceError && [409, 412].includes(err.status)) {
      st.db.prepare("UPDATE google_workspace_approvals SET state='rejected_stale', resultJson=?, updatedAt=? WHERE id=?")
        .run(JSON.stringify({ error: err.code }), nowIso(), approvalId)
    }
    throw err
  }
  // Never leak tokens into tool output or approval receipt.
  st.db.prepare("UPDATE google_workspace_approvals SET state='executed', resultJson=?, updatedAt=? WHERE id=?").run(JSON.stringify(result), nowIso(), approvalId)
  return { ok: true, data: result, approvalId }
}
