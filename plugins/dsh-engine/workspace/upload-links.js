import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { join, resolve, relative, extname } from 'node:path'
import { lstatSync, realpathSync, rmSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { ensureDirSync, sha256Hex, throwFail } from './lib/shared.js'
import { customerUploadHtml } from './client/public-upload.js'

const publicPath = '/share/material-link'
const secret = () => randomBytes(32).toString('base64url')
const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' }
const json = (value, status = 200) => Response.json(value, { status, headers })

const respond = (error) => {
  const status = error.workspaceStatus === 404 ? 403 : error.status || error.workspaceStatus
  const code = /^upload_[a-z_]+$/.test(error.code || '') ? error.code
    : error.name === 'TimeoutError' ? 'upload_timeout' : error.name === 'AbortError' ? 'upload_cancelled'
      : status === 409 ? 'upload_conflict' : status === 403 ? 'upload_denied' : 'upload_storage_failed'
  return json({ ok: false, error: code, code }, status || ({ upload_timeout: 408, upload_cancelled: 409 }[code] ?? 500))
}

const integer = (n, max) => { if (!Number.isSafeInteger(n) || n < 1 || n > max) throwFail('upload_limit_invalid'); return n }

function fileName(name) {
  if (typeof name !== 'string' || name.length > 180 || name.trim() !== name ||
    /[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]|\.\.|^[.]|[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) ||
    !/\.(pdf|txt|csv|png|jpe?g|docx|xlsx|pptx)$/i.test(name)) throwFail('upload_filename_invalid')
  return name
}

function checkFile(file, data) {
  const ext = extname(file.name).toLowerCase(), prefix = data.subarray(0, 8).toString('hex')
  if (!data.length || data.length !== file.size) throwFail('upload_file_invalid')
  if ((ext === '.pdf' && !prefix.startsWith('255044462d')) || (ext === '.png' && prefix !== '89504e470d0a1a0a') ||
    (/^\.jpe?g$/.test(ext) && !prefix.startsWith('ffd8ff')) ||
    (['.docx', '.xlsx', '.pptx'].includes(ext) && (!prefix.startsWith('504b0304') ||
      !data.includes(Buffer.from('[Content_Types].xml')) || !data.subarray(-65557).includes(Buffer.from('504b0506', 'hex'))))) throwFail('upload_file_invalid')
}

function checkDirectory(path) {
  const st = lstatSync(path)
  if (!st.isDirectory() || st.isSymbolicLink() || relative(path, realpathSync(path)) !== '') throwFail('upload_storage_failed', 500)
}

function runTx(db, action) {
  db.exec('BEGIN IMMEDIATE')
  try { const result = action(); db.exec('COMMIT'); return result } catch (e) { db.exec('ROLLBACK'); throw e }
}

function checkRateLimit(st, path, token) {
  if (st.now() - st.windowStart >= 60000) { st.requests.clear(); st.windowStart = st.now() }
  const bucket = (k, cap) => { const n = (st.requests.get(k) || 0) + 1; if (n > cap) throwFail('upload_rate_limited', 429); st.requests.set(k, n) }
  const key = path === publicPath + '/files' ? 'files' : path === publicPath + '/result-file' ? 'download' : 'info'
  bucket(key, key === 'files' ? 120 : 600)
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const link = st.db.prepare('SELECT id FROM upload_links WHERE tokenHash=? AND enabled=1 AND expiresAt>?').get(sha256Hex(token), st.now())
    if (link) bucket(key + ':' + link.id, key === 'files' ? 20 : 60)
  }
}

function authorizeLink(st, link, action = 'write') {
  if (!link?.ownerPrincipalId || st.team.config()?.organizationId !== link.organizationId || st.team.role(link.ownerPrincipalId) !== 'owner') throwFail('upload_denied', 403)
  let result
  try { result = st.team.dispatch('authorize', 'GET', { kind: 'case', resourceId: link.caseId, action }, { principalId: link.ownerPrincipalId }) }
  catch (error) { if ([403, 404].includes(error.status)) throwFail('upload_denied', 403); throw error }
  if (!result.allowed || result.principalId !== link.ownerPrincipalId || result.role !== 'owner') throwFail('upload_denied', 403)
}

function resolveToken(st, token) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token || '')) throwFail('upload_token_required', 401)
  const row = st.db.prepare('SELECT * FROM upload_links WHERE tokenHash=? AND enabled=1 AND expiresAt>?').get(sha256Hex(token), st.now())
  if (!row) throwFail('upload_unavailable', 403)
  return row
}

async function delegateExchange(st, operation, row, payload, signal) {
  signal.throwIfAborted()
  authorizeLink(st, row, ['publish', 'download', 'info'].includes(operation) ? 'export' : 'write')
  const ticket = secret(), digest = sha256Hex(ticket)
  const command = { operation, linkId: row.id, tokenHash: row.tokenHash, principalId: row.ownerPrincipalId, organizationId: row.organizationId, caseId: row.caseId, ...payload }
  st.db.prepare('DELETE FROM upload_permits WHERE expiresAt<=?').run(st.now())
  st.db.prepare('INSERT INTO upload_permits VALUES(?,?,?)').run(digest, JSON.stringify(command), st.now() + 30000)
  try {
    const result = await st.loopback('/v1/dsh/plugin-api/api/juscite-cases/upload-exchange', { method: 'POST', body: { ticket }, signal })
    if (!result?.ok) throwFail('upload_denied', 403)
    return result
  } finally {
    try { if (st.db.isOpen) st.db.prepare('DELETE FROM upload_permits WHERE digest=?').run(digest) }
    catch { process.emitWarning('upload_permit_cleanup_failed') }
  }
}

function listLinkItems(db, id) {
  return db.prepare('SELECT fileName,bytes,createdAt,packId,note,materialFid,status FROM upload_items WHERE linkId=? ORDER BY createdAt DESC').all(id)
}

function createLink(st, input, scope) {
  const ttl = integer(input.ttlDays ?? 7, 365), token = secret(), link = { ...scope, id: randomUUID() }
  const bytes = integer(input.quotaBytes ?? 2147483648, Number.MAX_SAFE_INTEGER), packs = integer(input.quotaPacks ?? 100, 100000)
  return runTx(st.db, () => {
    authorizeLink(st, scope)
    st.db.prepare('INSERT INTO upload_links(id,tokenHash,ownerPrincipalId,organizationId,caseId,scopeJson,expiresAt,quotaBytes,quotaPacks,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(link.id, sha256Hex(token), scope.ownerPrincipalId, scope.organizationId, scope.caseId, JSON.stringify({ caseId: scope.caseId, label: String(input.label || '').slice(0, 120) }), st.now() + ttl * 86400000, bytes, packs, st.now())
    st.db.prepare('INSERT INTO upload_history VALUES(?,?,?,?)').run(link.id, 'create', link.ownerPrincipalId, st.now())
    return { id: link.id, token }
  })
}

async function handleOwnerRequest(st, request, action) {
  try {
    const write = action !== 'links', url = new URL(request.url)
    if (request.method !== (write ? 'POST' : 'GET') || request.headers.has('x-api-key') || request.headers.get('sec-fetch-site') === 'cross-site' ||
      (request.headers.has('origin') && request.headers.get('origin') !== url.origin)) throwFail('upload_denied', 403)
    if (write && !/^application\/json\b/i.test(request.headers.get('content-type') || '')) throwFail('upload_json_required', 415)
    const identity = await st.access.authorizeRequest(request)
    if (!identity.authenticated) throwFail('upload_login_required', 401)
    if (st.team.role(identity.principalId) !== 'owner') throwFail('upload_denied', 403)
    const input = write ? await request.json() : Object.fromEntries(url.searchParams)
    const caseId = input?.scope?.caseId || input?.caseId
    const signal = AbortSignal.any([st.closed.signal, request.signal, AbortSignal.timeout(30000)])
    if (!caseId && action === 'links') {
      const data = await st.loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', { requestHeaders: request.headers, signal })
      return json({ ok: true, cases: data.cases.map(({ id, title }) => ({ id, title })) })
    }
    if (typeof caseId !== 'string' || !caseId) throwFail('upload_case_required')
    const scope = { caseId, organizationId: st.team.config().organizationId, ownerPrincipalId: identity.principalId }
    if (action === 'links' || action === 'create') {
      const { materials } = await delegateExchange(st, 'catalog', scope, {}, signal)
      if (action === 'create') return json({ ok: true, ...createLink(st, input, scope) })
      const links = st.db.prepare('SELECT id,scopeJson,enabled,quotaBytes,quotaPacks,usedBytes,usedPacks,expiresAt,results FROM upload_links WHERE organizationId=? AND ownerPrincipalId=? AND caseId=? ORDER BY createdAt DESC')
        .all(scope.organizationId, scope.ownerPrincipalId, caseId).map(({ scopeJson, results, ...row }) => ({ ...row, scope: JSON.parse(scopeJson), items: listLinkItems(st.db, row.id), results: JSON.parse(results) }))
      const enabled = process.env.JUSCITE_SHARING_ENABLED === '1'
      const ep = enabled && process.env.JUSCITE_RUNTIME_URL ? new URL(process.env.JUSCITE_RUNTIME_URL) : null
      const localOrigin = ep?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(ep.hostname) ? ep.origin : null
      return json({ ok: true, materials, links, enabled, localOrigin })
    }
    const row = st.db.prepare('SELECT * FROM upload_links WHERE id=?').get(input.linkId)
    if (!row || row.ownerPrincipalId !== scope.ownerPrincipalId || row.organizationId !== scope.organizationId || row.caseId !== caseId) throwFail('upload_denied', 403)
    if (action === 'revoke') {
      return json({ ok: true, ...runTx(st.db, () => { st.db.prepare("UPDATE upload_links SET enabled=0,results='[]' WHERE id=?").run(row.id); st.db.prepare('INSERT INTO upload_history VALUES(?,?,?,?)').run(row.id, 'revoke', row.ownerPrincipalId, st.now()); return { id: row.id, revoked: true } }) })
    }
    if (action === 'rotate') {
      await delegateExchange(st, 'catalog', row, {}, signal)
      return json({ ok: true, ...runTx(st.db, () => { const tok = secret(); if (!st.db.prepare('UPDATE upload_links SET tokenHash=? WHERE id=? AND enabled=1 AND expiresAt>?').run(sha256Hex(tok), row.id, st.now()).changes) throwFail('upload_unavailable', 409); st.db.prepare('INSERT INTO upload_history VALUES(?,?,?,?)').run(row.id, 'rotate', row.ownerPrincipalId, st.now()); return { id: row.id, token: tok } }) })
    }
    if (action === 'publish') {
      const fids = input.fids
      if (input.confirm !== true || !Array.isArray(fids) || fids.length > 50 || !fids.every((f) => typeof f?.fid === 'string' && typeof f.revision === 'string') || new Set(fids.map((f) => f.fid)).size !== fids.length) throwFail('upload_selection_invalid')
      return json(await delegateExchange(st, 'publish', row, { fids: fids.map(({ fid, revision }) => ({ fid, revision })) }, signal))
    }
    throwFail('upload_missing', 404)
  } catch (error) { return respond(error) }
}

async function parseMultipartUpload(request, row, signal) {
  if (!/^multipart\/form-data\s*;/i.test(request.headers.get('content-type') || '')) throwFail('upload_multipart_required', 415)
  const bytes = Buffer.from(await request.arrayBuffer())
  signal.throwIfAborted()
  if (bytes.length > 64 * 1024 * 1024) throwFail('upload_too_large', 413)
  const boundary = /;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(request.headers.get('content-type'))
  if (!boundary || (boundary[1] || boundary[2]).length > 70) throwFail('upload_multipart_invalid')
  const delimiter = Buffer.from('--' + (boundary[1] || boundary[2]))
  if (!bytes.subarray(0, delimiter.length).equals(delimiter)) throwFail('upload_multipart_invalid')
  for (let pos = 0; pos >= 0;) {
    const start = pos + delimiter.length
    if (bytes[start] === 45 && bytes[start + 1] === 45) break
    const end = bytes.indexOf('\r\n\r\n', start)
    if (end < 0 || end - start > 8192) throwFail('upload_multipart_invalid')
    if (/filename\s*=\s*(?:"[^"\r\n]*[\\/]|[^"\r\n])|\bfilename\*\s*=/i.test(bytes.toString('latin1', start, end))) throwFail('upload_filename_invalid')
    const next = bytes.indexOf('\r\n' + delimiter.toString(), end + 4)
    if (next < 0) throwFail('upload_multipart_invalid')
    pos = next + 2
  }
  let form
  try { form = await new Response(bytes, { headers: { 'content-type': request.headers.get('content-type') } }).formData() } catch { throwFail('upload_multipart_invalid') }
  const files = form.getAll('files'), note = form.get('note') ?? ''
  if (!files.length || files.length > 32 || files.some((f) => typeof f === 'string') || typeof note !== 'string' || note.length > 2000 || form.getAll('note').length > 1 || [...form.keys()].some((k) => !['files', 'note'].includes(k))) throwFail('upload_multipart_invalid')
  for (const file of files) fileName(file.name)
  if (files.reduce((n, f) => n + f.size, 0) > row.quotaBytes - row.usedBytes || row.usedPacks >= row.quotaPacks) throwFail('upload_quota_exhausted', 409)
  return { files, note }
}

async function receiveUpload(st, token, request, signal) {
  signal.throwIfAborted()
  const row = resolveToken(st, token)
  authorizeLink(st, row)
  const { files, note } = await parseMultipartUpload(request, row, signal)
  checkDirectory(st.stage)
  const staged = [], paths = []
  try {
    for (const file of files) {
      signal.throwIfAborted()
      const data = Buffer.from(await file.arrayBuffer())
      checkFile(file, data)
      const key = randomUUID(), p = join(st.stage, key)
      checkDirectory(st.stage)
      const handle = await open(p, 'wx', 0o600)
      try { const { dev, ino } = await handle.stat({ bigint: true }); paths.push({ path: p, dev, ino }); await handle.writeFile(data, { signal }) } finally { await handle.close() }
      staged.push({ name: file.name, key, bytes: data.length, revision: sha256Hex(data) })
    }
    return await delegateExchange(st, 'receive', resolveToken(st, token), { files: staged, note, packId: randomUUID() }, signal)
  } finally {
    for (const { path: p, dev, ino } of paths) {
      try {
        checkDirectory(st.stage)
        const s = lstatSync(p, { bigint: true })
        if (s.dev === dev && s.ino === ino && s.isFile()) rmSync(p, { force: true })
        else process.emitWarning('upload_stage_identity_changed')
      } catch (e) { if (e.code !== 'ENOENT') process.emitWarning('upload_stage_cleanup_failed') }
    }
  }
}

async function handlePublicRequest(st, request) {
  try {
    const url = new URL(request.url), path = url.pathname, token = request.headers.get('x-upload-token')
    const signal = AbortSignal.any([request.signal, st.closed.signal, AbortSignal.timeout(60000)])
    checkRateLimit(st, path, token)
    if (path === publicPath && request.method === 'GET') {
      const nonce = secret()
      return new Response(customerUploadHtml(nonce), { headers: { ...headers, 'content-type': 'text/html;charset=utf-8', 'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` } })
    }
    if (path === publicPath + '/info' && request.method === 'GET') {
      const result = await delegateExchange(st, 'info', resolveToken(st, token), {}, signal)
      const live = resolveToken(st, token); authorizeLink(st, live, 'export')
      const published = JSON.parse(live.results)
      return json({
        ok: true, remainingBytes: live.quotaBytes - live.usedBytes, remainingPacks: live.quotaPacks - live.usedPacks, expiresAt: live.expiresAt,
        results: result.items.filter((it) => published.some((r) => r.fid === it.fid && r.revision === it.revision)),
        items: listLinkItems(st.db, live.id).slice(0, 200).map(({ fileName: name, bytes, createdAt, status }) => ({ name, bytes, createdAt, status })),
      })
    }
    if (path === publicPath + '/files' && request.method === 'POST') return json(await receiveUpload(st, token, request, signal))
    if (path !== publicPath + '/result-file' || request.method !== 'GET') throwFail('upload_missing', 404)
    const row = resolveToken(st, token), fid = url.searchParams.get('fid'), revision = url.searchParams.get('revision')
    if (!JSON.parse(row.results).find((r) => r.fid === fid && r.revision === revision)) throwFail('upload_denied', 403)
    const { items: [item] } = await delegateExchange(st, 'download', row, { fids: [{ fid, revision }] }, signal)
    const live = resolveToken(st, token); authorizeLink(st, live, 'export')
    if (!JSON.parse(live.results).some((p) => p.fid === fid && p.revision === revision)) throwFail('upload_denied', 403)
    return new Response(Buffer.from(item.base64, 'base64'), { headers: { ...headers, 'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(fileName(item.name)).replaceAll("'", '%27') } })
  } catch (error) { return respond(error) }
}

export function createUploadLinkService({ dataDir, team, access, loopback, now = Date.now }) {
  const modules = ensureDirSync(join(resolve(dataDir), 'modules'))
  checkDirectory(modules)
  const stage = ensureDirSync(join(modules, 'upload-stage'))
  checkDirectory(stage)
  const db = new DatabaseSync(join(modules, 'upload-links.sqlite'))
  db.exec('PRAGMA busy_timeout=4000;' +
    "CREATE TABLE IF NOT EXISTS upload_links(id TEXT PRIMARY KEY,tokenHash TEXT UNIQUE,ownerPrincipalId TEXT,organizationId TEXT,caseId TEXT,scopeJson TEXT,expiresAt INTEGER,quotaBytes INTEGER,quotaPacks INTEGER,usedBytes INTEGER DEFAULT 0,usedPacks INTEGER DEFAULT 0,enabled INTEGER DEFAULT 1,createdAt INTEGER,results TEXT DEFAULT '[]');" +
    'CREATE TABLE IF NOT EXISTS upload_items(id TEXT PRIMARY KEY,linkId TEXT,packId TEXT,fileName TEXT,bytes INTEGER,materialFid TEXT,note TEXT,status TEXT,createdAt INTEGER);' +
    'CREATE TABLE IF NOT EXISTS upload_permits(digest TEXT PRIMARY KEY,command TEXT,expiresAt INTEGER);' +
    'CREATE TABLE IF NOT EXISTS upload_history(linkId TEXT,action TEXT,actor TEXT,createdAt INTEGER)')
  const st = { db, stage, team, access, loopback, now, closed: new AbortController(), requests: new Map(), windowStart: now() }
  return {
    ownerHandler: (request, action) => handleOwnerRequest(st, request, action),
    publicHandler: (request) => handlePublicRequest(st, request),
    close() { st.closed.abort(); db.close() },
  }
}
