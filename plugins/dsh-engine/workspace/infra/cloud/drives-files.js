import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { nowIso, sha256Hex } from '../../lib/shared.js'
import {
  GOOGLE_EXPORT_MIME_TYPES, authBearer, buildGoogleDriveQuery, cloudError, endpoints, getAccount, outboundFetch,
} from './drives-oauth.js'

const escapeODataQuery = value => String(value ?? '').replaceAll("'", "''")

export function writeAtomic(targetPath, buffer) {
  mkdirSync(resolve(targetPath, '..'), { recursive: true })
  const tmp = `${targetPath}.${randomUUID()}.syncpart`
  writeFileSync(tmp, buffer)
  renameSync(tmp, targetPath)
}

async function listGoogleFiles(st, ep, headers, { query, folderId, pageToken, pageSize, pdfOnly, signal }) {
  const url = new URL(`${ep.apiUrl}/files`)
  url.searchParams.set('pageSize', String(pageSize))
  url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,modifiedTime,version,parents,webViewLink)')
  url.searchParams.set('q', buildGoogleDriveQuery({ query, folderId, pdfOnly }))
  if (pageToken) url.searchParams.set('pageToken', pageToken)
  const res = await outboundFetch(st, url.toString(), { headers }, signal)
  if (!res.ok) throw cloudError('cloud_list_failed', res.status === 429 ? 429 : 502)
  const data = await res.json()
  return {
    provider: 'google_drive',
    files: (data.files || []).map(f => ({
      id: f.id, name: f.name, mimeType: f.mimeType, size: Number(f.size || 0), modifiedTime: f.modifiedTime || null,
      version: String(f.version || f.modifiedTime || ''), isFolder: f.mimeType === 'application/vnd.google-apps.folder', webUrl: f.webViewLink || null,
    })),
    nextPageToken: data.nextPageToken || null, hasMore: Boolean(data.nextPageToken),
  }
}

async function listDropboxFiles(st, ep, headers, { query, folderId, cursor, pageSize, pdfOnly, signal }) {
  const isContinue = Boolean(cursor)
  const url = isContinue ? `${ep.apiUrl}/files/list_folder/continue` : `${ep.apiUrl}/files/list_folder`
  const body = isContinue ? { cursor } : { path: folderId || '', recursive: false, include_deleted: false, limit: pageSize }
  const res = await outboundFetch(st, url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }, signal)
  if (!res.ok) throw cloudError('cloud_list_failed', res.status === 429 ? 429 : 502)
  const data = await res.json()
  // Fix over org_ref dropbox.ex:47: preserve has_more and cursor for pagination.
  let entries = data.entries || []
  if (query) entries = entries.filter(e => String(e.name || '').toLowerCase().includes(String(query).toLowerCase()))
  if (pdfOnly) entries = entries.filter(e => e['.tag'] === 'file' && String(e.name || '').toLowerCase().endsWith('.pdf'))
  return {
    provider: 'dropbox',
    files: entries.map(e => ({
      id: e.id || e.path_lower, path: e.path_display || e.path_lower, name: e.name,
      mimeType: String(e.name || '').toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
      size: Number(e.size || 0), modifiedTime: e.server_modified || null,
      version: String(e.rev || e.content_hash || ''), isFolder: e['.tag'] === 'folder',
    })),
    cursor: data.cursor || null, has_more: Boolean(data.has_more), hasMore: Boolean(data.has_more),
  }
}

async function listOnedriveFiles(st, ep, headers, { query, folderId, nextLink, pageSize, pdfOnly, signal }) {
  // onedrive — fix over org_ref onedrive.ex:30: use Graph `value` and `@odata.nextLink`.
  const targetUrl = nextLink || (query
    ? `${ep.apiUrl}/me/drive/root/search(q='${encodeURIComponent(escapeODataQuery(query))}')?$top=${pageSize}`
    : folderId && folderId !== 'root'
      ? `${ep.apiUrl}/me/drive/items/${encodeURIComponent(folderId)}/children?$top=${pageSize}`
      : `${ep.apiUrl}/me/drive/root/children?$top=${pageSize}`)
  const res = await outboundFetch(st, targetUrl, { headers }, signal)
  if (!res.ok) throw cloudError('cloud_list_failed', res.status === 429 ? 429 : 502)
  const data = await res.json()
  let entries = data.value || []
  if (pdfOnly) entries = entries.filter(e => !e.folder && String(e.name || '').toLowerCase().endsWith('.pdf'))
  return {
    provider: 'onedrive',
    files: entries.map(e => ({
      id: e.id, name: e.name, mimeType: e.file?.mimeType || (e.folder ? 'application/vnd.microsoft.folder' : 'application/octet-stream'),
      size: Number(e.size || 0), modifiedTime: e.lastModifiedDateTime || e.fileSystemInfo?.lastModifiedDateTime || null,
      version: String(e.eTag || e.cTag || e.lastModifiedDateTime || ''), isFolder: Boolean(e.folder), webUrl: e.webUrl || null,
    })),
    '@odata.nextLink': data['@odata.nextLink'] || null, hasMore: Boolean(data['@odata.nextLink']),
  }
}

export async function listFiles(st, opts) {
  const { accountId, principalId, query = '', folderId, pageToken, cursor, nextLink, pageSize = 100, pdfOnly = false, signal } = opts
  const { account, accessToken } = await authBearer(st, accountId, principalId)
  const ep = endpoints(st, account.provider), headers = { authorization: `Bearer ${accessToken}` }
  const params = { query, folderId, pageToken, cursor, nextLink, pageSize, pdfOnly, signal }
  if (account.provider === 'google_drive') return listGoogleFiles(st, ep, headers, params)
  if (account.provider === 'dropbox') return listDropboxFiles(st, ep, headers, params)
  return listOnedriveFiles(st, ep, headers, params)
}

export async function listAllFiles(st, { accountId, principalId, query = '', folderId, pdfOnly = false, maxPages = 20, signal }) {
  const items = []
  let pageToken, cursor, nextLink
  for (let i = 0; i < maxPages; i++) {
    const page = await listFiles(st, { accountId, principalId, query, folderId, pageToken, cursor, nextLink, pdfOnly, signal })
    items.push(...page.files)
    if (page.provider === 'google_drive' && page.nextPageToken) pageToken = page.nextPageToken
    else if (page.provider === 'dropbox' && page.has_more && page.cursor) cursor = page.cursor
    else if (page.provider === 'onedrive' && page['@odata.nextLink']) nextLink = page['@odata.nextLink']
    else break
  }
  return { files: items }
}

export async function getMetadata(st, { accountId, principalId, fileId, signal }) {
  const { account, accessToken } = await authBearer(st, accountId, principalId)
  const ep = endpoints(st, account.provider), headers = { authorization: `Bearer ${accessToken}` }
  const res = account.provider === 'google_drive'
    ? await outboundFetch(st, `${ep.apiUrl}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,version,parents,webViewLink`, { headers }, signal)
    : account.provider === 'dropbox'
      ? await outboundFetch(st, `${ep.apiUrl}/files/get_metadata`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ path: fileId }) }, signal)
      : await outboundFetch(st, `${ep.apiUrl}/me/drive/items/${encodeURIComponent(fileId)}`, { headers }, signal)
  if (!res.ok) throw cloudError('cloud_metadata_failed', res.status === 404 ? 404 : 502)
  return await res.json()
}

export async function downloadFile(st, { accountId, principalId, fileId, mimeType, fileName, signal }) {
  const { account, accessToken } = await authBearer(st, accountId, principalId)
  const ep = endpoints(st, account.provider), headers = { authorization: `Bearer ${accessToken}` }
  let res, resolvedMime = mimeType || 'application/octet-stream', resolvedName = fileName || fileId
  if (account.provider === 'google_drive') {
    const exported = GOOGLE_EXPORT_MIME_TYPES[mimeType]
    if (exported) {
      res = await outboundFetch(st, `${ep.apiUrl}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exported.mimeType)}`, { headers }, signal)
      resolvedMime = exported.mimeType
      if (!extname(resolvedName)) resolvedName += exported.ext
    } else res = await outboundFetch(st, `${ep.apiUrl}/files/${encodeURIComponent(fileId)}?alt=media`, { headers }, signal)
  } else if (account.provider === 'dropbox') {
    // Dropbox requires non-ASCII characters in Dropbox-API-Arg header to be \uXXXX-escaped (HTTP ByteString).
    const apiArg = JSON.stringify({ path: fileId }).replace(/[\u007f-\uffff]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
    res = await outboundFetch(st, `${ep.contentUrl}/files/download`, { method: 'POST', headers: { ...headers, 'Dropbox-API-Arg': apiArg } }, signal)
  } else {
    res = await outboundFetch(st, `${ep.apiUrl}/me/drive/items/${encodeURIComponent(fileId)}/content`, { headers }, signal)
  }
  if (!res.ok) throw cloudError(`cloud_download_failed_${res.status}`, res.status === 404 ? 404 : 502)
  const buffer = Buffer.from(await res.arrayBuffer())
  return { buffer, mimeType: resolvedMime, fileName: resolvedName, sha256: sha256Hex(buffer), size: buffer.length }
}

async function initOnedriveUploadSession(st, ep, accessToken, folderId, fileName, resumeUrl, resumeOffset, signal) {
  let uploadUrl = resumeUrl, offset = Math.max(0, Number(resumeOffset || 0))
  if (uploadUrl) return { uploadUrl, offset }
  const sessionRes = await outboundFetch(st, `${ep.apiUrl}/me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/createUploadSession`, {
    method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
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
  return { uploadUrl, offset }
}

export async function onedriveUploadChunked(st, { accountId, principalId, folderId = 'root', fileName, buffer, resumeUrl, resumeOffset = 0, signal }) {
  const { account, accessToken } = await authBearer(st, accountId, principalId)
  if (account.provider !== 'onedrive') throw cloudError('cloud_upload_not_supported', 400)
  const ep = endpoints(st, 'onedrive'), total = buffer.length, ranges = []
  if (total === 0) {
    const res = await outboundFetch(st, `${ep.apiUrl}/me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(fileName)}:/content`,
      { method: 'PUT', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'text/plain' }, body: buffer }, signal)
    if (![200, 201].includes(res.status)) throw cloudError('onedrive_upload_failed', 502)
    return { ok: true, id: (await res.json()).id, bytes: 0, ranges }
  }
  let { uploadUrl, offset } = await initOnedriveUploadSession(st, ep, accessToken, folderId, fileName, resumeUrl, resumeOffset, signal)
  while (offset < total) {
    if (signal?.aborted) return { ok: false, cancelled: true, error: 'cloud_request_cancelled', resumeUrl: uploadUrl, resumeOffset: offset, ranges }
    const endExclusive = Math.min(offset + st.chunkSize, total), chunk = buffer.subarray(offset, endExclusive)
    const contentRange = `bytes ${offset}-${endExclusive - 1}/${total}`
    let res
    try {
      res = await outboundFetch(st, uploadUrl, {
        method: 'PUT', headers: { authorization: `Bearer ${accessToken}`, 'content-length': String(chunk.length), 'content-range': contentRange, 'content-type': 'application/octet-stream' }, body: chunk,
      }, signal)
    } catch (err) {
      return { ok: false, uncertain: true, error: err.code || 'onedrive_chunk_uncertain', resumeUrl: uploadUrl, resumeOffset: offset, ranges }
    }
    ranges.push(contentRange)
    if (endExclusive >= total) {
      if (![200, 201].includes(res.status)) return { ok: false, uncertain: res.status >= 500, error: `onedrive_final_chunk_${res.status}`, status: res.status, resumeUrl: uploadUrl, resumeOffset: offset, ranges }
      return { ok: true, id: (await res.json().catch(() => ({}))).id || null, bytes: total, status: res.status, ranges }
    }
    if (res.status !== 202) return { ok: false, uncertain: res.status >= 500, error: `onedrive_chunk_${res.status}`, status: res.status, resumeUrl: uploadUrl, resumeOffset: offset, ranges }
    const body = await res.json().catch(() => ({}))
    const expected = Array.isArray(body.nextExpectedRanges) && body.nextExpectedRanges[0] ? Number(String(body.nextExpectedRanges[0]).split('-')[0]) : NaN
    offset = Number.isFinite(expected) && expected > offset ? expected : endExclusive
  }
  return { ok: false, uncertain: true, error: 'onedrive_upload_incomplete', resumeUrl: uploadUrl, resumeOffset: offset, ranges }
}

async function importOneFile(st, { account, accountId, principalId, caseId, jobId, file, signal }) {
  if (signal?.aborted) return { remoteId: file.id, name: file.name, status: 'cancelled', materialId: null, error: 'cloud_request_cancelled', retryable: true }
  try {
    const dl = await downloadFile(st, { accountId, principalId, fileId: file.id, mimeType: file.mimeType, fileName: file.name, signal })
    if (signal?.aborted) return { remoteId: file.id, name: file.name, status: 'cancelled', materialId: null, error: 'cloud_request_cancelled', retryable: true }
    if (dl.size === 0) throw cloudError('cloud_zero_byte_file', 400)
    const localPath = join(st.stagingRoot, `${jobId}_${String(file.id).replace(/[^a-zA-Z0-9._-]/g, '_')}_${basename(dl.fileName)}`)
    writeAtomic(localPath, dl.buffer)
    const registered = st.registerMaterial
      ? await st.registerMaterial({
          caseId, provider: account.provider, remoteId: file.id, version: file.version || file.modifiedTime || '',
          modifiedTime: file.modifiedTime || null, fileName: dl.fileName, mimeType: dl.mimeType, bytes: dl.size,
          sha256: dl.sha256, localPath, sourceUrl: file.webUrl || `${account.provider}://${file.id}`,
        })
      : { id: `ev_${dl.sha256.slice(0, 12)}` }
    return {
      remoteId: file.id, name: dl.fileName, mimeType: dl.mimeType, version: file.version || file.modifiedTime || '',
      modifiedTime: file.modifiedTime || null, bytes: dl.size, sha256: dl.sha256, localPath,
      materialId: registered?.id || registered?.ev_id || null, status: 'ok', error: null, retryable: false,
    }
  } catch (err) {
    return {
      remoteId: file.id, name: file.name, mimeType: file.mimeType, version: file.version || null,
      status: signal?.aborted ? 'cancelled' : 'failed', materialId: null, error: err.code || err.message || 'cloud_import_failed', retryable: true,
    }
  }
}

export async function importFiles(st, { accountId, principalId, caseId, files = [], signal }) {
  const account = getAccount(st, accountId, principalId, true)
  if (!caseId) throw cloudError('case_id_required', 400)
  const jobId = randomUUID(), stamp = nowIso(), results = []
  for (const file of files) results.push(await importOneFile(st, { account, accountId, principalId, caseId, jobId, file, signal }))
  const status = results.every(r => r.status === 'ok') ? 'completed' : results.some(r => r.status === 'cancelled') ? 'cancelled' : results.some(r => r.status === 'ok') ? 'partial' : 'failed'
  st.db.prepare('INSERT INTO import_jobs VALUES(?,?,?,?,?,?,?,?)').run(jobId, account.provider, principalId, caseId, status, JSON.stringify(results), stamp, stamp)
  return { id: jobId, provider: account.provider, caseId, status, items: results }
}

export async function retryImportItem(st, { jobId, remoteId, principalId, signal }) {
  const job = st.db.prepare('SELECT * FROM import_jobs WHERE id=?').get(jobId)
  if (!job) throw cloudError('import_job_not_found', 404)
  if (job.principalId !== principalId) throw cloudError('cloud_forbidden', 403)
  const items = JSON.parse(job.items), target = items.find(i => i.remoteId === remoteId)
  if (!target) throw cloudError('import_item_not_found', 404)
  const account = st.db.prepare('SELECT * FROM cloud_accounts WHERE provider=? AND principalId=? AND enabled=1 ORDER BY updatedAt DESC LIMIT 1').get(job.provider, principalId)
  if (!account) throw cloudError('cloud_account_disconnected', 409)
  const retried = await importFiles(st, { accountId: account.id, principalId, caseId: job.caseId, files: [{ id: target.remoteId, name: target.name, mimeType: target.mimeType, version: target.version }], signal })
  const updated = items.map(i => (i.remoteId === remoteId ? retried.items[0] : i))
  const status = updated.every(r => r.status === 'ok') ? 'completed' : 'partial'
  st.db.prepare('UPDATE import_jobs SET items=?, status=?, updatedAt=? WHERE id=?').run(JSON.stringify(updated), status, nowIso(), jobId)
  return { id: jobId, status, items: updated }
}

export const listJobs = (st, principalId = undefined) =>
  st.db.prepare('SELECT * FROM import_jobs ORDER BY createdAt DESC').all()
    .filter(r => principalId === undefined || r.principalId === principalId)
    .map(r => ({ ...r, items: JSON.parse(r.items) }))
