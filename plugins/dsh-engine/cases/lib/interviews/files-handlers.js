import {createHash} from 'node:crypto'
import {mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {NamedApiError} from '../shared.js'
import {txImmediate} from './utils.js'
import {businessRequest} from '../../leads.js'
import {
  LEASE_TTL_MS_DEFAULT,LARGE_INLINE_BYTES,hexDirOf,killWorkerChild,spawnWorker,runWorker,
  readJsonBuffer,readJsonFile,ttlOf,strField,readBody,actorOf,sessionDirOf,
} from './files-worker.js'

export {killWorkerChild}
const KEY_DRIFT = Symbol('interview_crypto_key_drift')
const leaseRow = (db, session) => db.prepare('SELECT * FROM interview_leases WHERE session_id = ?').get(session) ?? null
const filesOf = (db, session) => db.prepare('SELECT * FROM interview_files WHERE session_id = ? ORDER BY number ASC').all(session)
const fileMeta = (row) => {
  let meta = {}, access = []
  try { meta = JSON.parse(row.meta_json || '{}') } catch {}
  try { access = JSON.parse(row.access_json || '[]') } catch {}
  return { meta, access }
}
const rowToDto = (row) => {
  const { meta, access } = fileMeta(row)
  return { session: row.session_id, number: row.number, caseId: row.case_id, owner: row.owner, materialOrDocId: row.material_or_doc_id, revision: row.revision, filename: row.filename, mime: row.mime, size: row.size, private: !!row.private, persistent: !!row.persistent, variant: row.variant, access, meta, createdAt: row.created_at }
}
const fileRowsPayload = (db, session) => filesOf(db, session).map((r) => {
  const { meta, access } = fileMeta(r)
  return { number: r.number, filename: r.filename, extension: (r.filename.split('.').pop() ?? '').toLowerCase(), mime: r.mime, size: r.size, private: !!r.private, persistent: !!r.persistent, access, meta }
})

function sessionActors(db, session) {
  const actors = new Set()
  for (const r of db.prepare("SELECT DISTINCT owner FROM interview_files WHERE session_id = ? AND owner <> ''").all(session)) actors.add(r.owner)
  for (const r of db.prepare("SELECT DISTINCT actor FROM interview_answers WHERE session_id = ? AND actor <> ''").all(session)) actors.add(r.actor)
  const lease = leaseRow(db, session); if (lease) actors.add(lease.actor)
  return actors
}

function leaseGate(db, session, actor, expectedRevision) {
  const row = leaseRow(db, session), now = Date.now()
  if (row && row.lease_until > now && row.actor !== actor)
    throw new NamedApiError('interview_lease_conflict', '会话已被另一窗口占用或提交版本已过期；草稿已保留，请刷新核对后再提交。', 409, { holder: row.actor, leaseUntil: row.lease_until })
  const revision = row?.revision ?? 1
  if (expectedRevision !== undefined && Number(expectedRevision) !== revision)
    throw new NamedApiError('interview_lease_conflict', '会话已被另一窗口占用或提交版本已过期；草稿已保留，请刷新核对后再提交。', 409, { current: revision, submitted: Number(expectedRevision) })
  return revision
}

const renewLease = (db, session, actor, ttlMs, revision) => db.prepare(
  'INSERT INTO interview_leases (session_id, actor, lease_until, revision) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET actor = excluded.actor, lease_until = excluded.lease_until, revision = excluded.revision',
).run(session, actor, Date.now() + ttlMs, revision)

const acquireLease = (db, session, actor, expectedRevision, ttlMs = LEASE_TTL_MS_DEFAULT) => txImmediate(db, () => {
  const revision = leaseGate(db, session, actor, expectedRevision)
  renewLease(db, session, actor, ttlMs, revision)
  return revision
})

async function commitSnapshot(s, session, actor, expectedRevision, ttlMs, plainJson) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { text: answersJson, keyId: usedKey } = await s.contentCrypto.encodeWithKey(plainJson)
    try {
      return txImmediate(s.db, () => {
        if (s.contentCrypto.writeKeyIdOf() !== usedKey) throw KEY_DRIFT
        const nextRevision = leaseGate(s.db, session, actor, expectedRevision) + 1
        renewLease(s.db, session, actor, ttlMs, nextRevision)
        s.db.prepare('INSERT INTO interview_answers (session_id, revision, answers_json, actor, created_at) VALUES (?, ?, ?, ?, ?)').run(session, nextRevision, answersJson, actor, Date.now())
        return nextRevision
      })
    } catch (error) { if (error === KEY_DRIFT) continue; throw error }
  }
  throw new NamedApiError('interview_crypto_key_drift', '内容密钥切换与本次保存竞争：请重试保存', 409)
}

function pageProbeDone(s, token, job, killed) {
  const tokenKey = job.session + '\u0000pages\u0000' + token
  const record = { ok: true, action: 'pages', token, revision: job.revision, number: job.number }
  if (!killed) {
    const result = readJsonBuffer(job.stdout)
    if (result?.ok) Object.assign(record, { status: 'done', pages: result.pages, total: result.total, okCount: result.okCount, gapPages: result.gapPages, gap: result.gapPages.length ? { pages: result.gapPages, reason: 'page_fault' } : null })
    else Object.assign(record, { status: 'failed', error: result?.message ?? '页探针作业失败', gap: { pages: [], reason: 'worker_failed' } })
  } else {
    const partial = readJsonFile(job.partialPath), pages = Array.isArray(partial?.pages) ? partial.pages : [], donePages = pages.map((i) => i.page)
    const row = s.db.prepare('SELECT meta_json FROM interview_files WHERE session_id = ? AND number = ?').get(job.session, job.number)
    const total = readJsonBuffer(row?.meta_json || '{}')?.pages ?? null
    const gapPages = total !== null ? Array.from({ length: total }, (_, i) => i + 1).filter((p) => !donePages.includes(p)) : []
    Object.assign(record, { status: 'cancelled', pages, okCount: pages.filter((i) => i.ok).length, gapPages, gap: { pages: gapPages, reason: 'cancelled' } })
  }
  s.tokens.set(tokenKey, record); s.jobs.delete(token)
}

async function handleLeaseAction(s, body, session, actor, ttlMs) {
  const { db, cases, tokens, jobs } = s, action = body.action
  if (!action || typeof action !== 'object' || typeof action.kind !== 'string') throw new NamedApiError('validation_error', 'action 须为带 kind 的对象')
  if (action.kind === 'answers') {
    if (typeof action.token !== 'string' || !action.token.trim()) throw new NamedApiError('validation_error', '提交须携带 action token（AJAX 同 token 幂等）')
    if (!action.answers || typeof action.answers !== 'object' || Array.isArray(action.answers)) throw new NamedApiError('validation_error', 'answers 须为对象')
    const tokenKey = session + '\u0000answers\u0000' + action.token
    if (tokens.has(tokenKey)) return tokens.get(tokenKey)
    const nextRevision = await commitSnapshot(s, session, actor, body.expectedRevision, ttlMs, JSON.stringify(action.answers))
    const resp = { ok: true, action: 'answers', token: action.token, revision: nextRevision, answers: action.answers, savedAt: Date.now() }
    tokens.set(tokenKey, resp); cases?.appendAudit?.('interview.answers', session, { actor, revision: nextRevision, token: action.token })
    return resp
  }
  if (action.kind === 'reinitialize') {
    const nextRevision = await commitSnapshot(s, session, actor, body.expectedRevision, ttlMs, '{}')
    cases?.appendAudit?.('interview.reinitialize', session, { actor, revision: nextRevision })
    return { ok: true, action: 'reinitialize', revision: nextRevision, reinitialized: true, filesKept: filesOf(db, session).length }
  }
  if (action.kind === 'derive') {
    const revision = acquireLease(db, session, actor, body.expectedRevision, ttlMs)
    const result = await runWorker({ op: 'derive', session, sessionDir: sessionDirOf(cases, session), answers: action.answers ?? {}, numbers: action.numbers ?? [] })
    if (!result.ok) throw new NamedApiError(result.code === 'backend_unavailable' ? 'interview_backend_unavailable' : 'interview_worker_failed', result.message ?? '派生作业失败', 502)
    return { ok: true, action: 'derive', derived: { text: result.text, attached: result.attached ?? [], stamp: revision }, stale: false }
  }
  if (action.kind === 'pages') {
    if (typeof action.token !== 'string' || !action.token.trim()) throw new NamedApiError('validation_error', '页探针须携带 action token')
    const tokenKey = session + '\u0000pages\u0000' + action.token
    if (tokens.has(tokenKey)) return tokens.get(tokenKey)
    const number = Number(action.number)
    if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', '页探针须携带 number')
    if (!db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
    const revision = acquireLease(db, session, actor, body.expectedRevision, ttlMs), sessionDir = sessionDirOf(cases, session)
    mkdirSync(join(sessionDir, 'jobs'), { recursive: true })
    const partialPath = join(sessionDir, 'jobs', `partial-${action.token}.json`), child = await spawnWorker()
    let stdout = ''; child.stdout.setEncoding('utf8'); child.stdout.on('data', (c) => { stdout += c })
    const job = { child, session, number, partialPath, revision }
    tokens.set(tokenKey, { ok: true, action: 'pages', status: 'running', token: action.token, revision, number }); jobs.set(action.token, job)
    child.on('close', () => { if (jobs.has(action.token)) pageProbeDone(s, action.token, { ...job, stdout }, false) })
    child.on('error', () => { if (jobs.has(action.token)) pageProbeDone(s, action.token, { ...job, stdout: '' }, true) })
    child.stdin.end(JSON.stringify({ op: 'pages', session, sessionDir, number, files: fileRowsPayload(db, session), partialPath }))
    return { ok: true, action: 'pages', status: 'running', token: action.token, revision, number }
  }
  if (action.kind === 'cancel') {
    const job = jobs.get(action.token); if (!job) throw new NamedApiError('not_found', '没有正在运行的该 token 作业', 404)
    killWorkerChild(job.child); pageProbeDone(s, action.token, job, true)
    return { ok: true, action: 'cancel', ...tokens.get(session + '\u0000pages\u0000' + action.token) }
  }
  throw new NamedApiError('validation_error', `未知 action kind: ${action.kind}`)
}

export async function handleLeasesRoute(s, request) {
  if (request.method === 'GET' || request.method === 'HEAD') {
    const q = new URL(request.url).searchParams, session = q.get('session') ?? ''
    if (!session.trim()) throw new NamedApiError('validation_error', 'leases 读面须携带 session')
    const lease = leaseRow(s.db, session), current = lease?.revision ?? null, revParam = q.get('revision')
    if (revParam !== null) {
      const snap = s.db.prepare('SELECT * FROM interview_answers WHERE session_id = ? AND revision = ?').get(session, Number(revParam))
      if (!snap) throw new NamedApiError('not_found', `该版本不存在快照: ${revParam}`, 404)
      return { ok: true, session, revision: snap.revision, actor: snap.actor, answers: readJsonBuffer(await s.contentCrypto.decodeText(snap.answers_json)) ?? {}, current, stale: current !== null && snap.revision !== current, createdAt: snap.created_at }
    }
    return { ok: true, session, lease: lease ? { actor: lease.actor, leaseUntil: lease.lease_until, revision: lease.revision } : null }
  }
  const body = await readBody(request)
  if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
  const session = strField(body.session, 'session'), actor = actorOf(request, body), ttlMs = ttlOf(body)
  if (body.action !== undefined && body.action !== null) return handleLeaseAction(s, body, session, actor, ttlMs)
  const revision = acquireLease(s.db, session, actor, body.expectedRevision, ttlMs), lease = leaseRow(s.db, session)
  s.cases?.appendAudit?.('interview.lease', session, { actor, revision, until: lease.lease_until })
  return { ok: true, lease: { actor: lease.actor, leaseUntil: lease.lease_until, revision: lease.revision } }
}

export async function handleCryptoRoute(s, request) {
  if (request.method === 'GET' || request.method === 'HEAD') return s.contentCrypto.status()
  const body = await readBody(request)
  if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
  const actor = actorOf(request, body)
  if (body.ownerConfirm !== true) throw new NamedApiError('interview_crypto_owner_required', '内容加密/轮换是 owner 动作：请显式携带 ownerConfirm=true 确认后执行', 403)
  if (body.action === 'enable') return s.contentCrypto.enable({ actor })
  if (body.action === 'rotate') return s.contentCrypto.rotate({ actor })
  throw new NamedApiError('validation_error', 'action 只允许 enable/rotate')
}

export async function handleOcrResult(s, request) {
  const q = new URL(request.url).searchParams, session = strField(q.get('session'), 'session'), actor = actorOf(request, null)
  const id = strField(q.get('id'), 'id'), revision = Number(q.get('revision')), row = filesOf(s.db, session).find((f) => f.number === Number(q.get('number')))
  if (!row || row.owner !== actor || !row.case_id) throw new NamedApiError('not_found', '未找到可用的会话原件', 404)
  leaseGate(s.db, session, actor, revision)
  const { job } = await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/materials/job?' + new URLSearchParams({ caseId: row.case_id, id }), undefined, request.headers, request.signal)
  if (job.id !== id || job.caseId !== row.case_id || job.path !== row.material_or_doc_id) throw new NamedApiError('interview_ocr_mismatch', '不是同一份材料', 409)
  const receipt = { id, status: job.status, revision: job.revision, total: job.total, options: job.options, missing: job.missing, pages: job.pages, error: job.error }
  if (!['partial', 'completed'].includes(job.status) || !job.pages.some((p) => p.text)) return { ok: true, updated: false, receipt }
  const opened = await runWorker({ op: 'open', session, sessionDir: sessionDirOf(s.cases, session), number: row.number, files: fileRowsPayload(s.db, session) })
  if (!opened.ok || !opened.dataBase64 || createHash('sha256').update(Buffer.from(opened.dataBase64, 'base64')).digest('hex').slice(0, 16) !== job.revision) throw new NamedApiError('interview_ocr_mismatch', '原件版本已改变', 409)
  request.signal.throwIfAborted()
  txImmediate(s.db, () => {
    leaseGate(s.db, session, actor, revision)
    const cur = filesOf(s.db, session).find((f) => f.number === row.number)
    if (!cur || cur.owner !== actor || cur.revision !== row.revision || cur.material_or_doc_id !== row.material_or_doc_id) throw new NamedApiError('interview_ocr_mismatch', '文件映射已改变', 409)
    s.db.prepare('UPDATE interview_files SET meta_json=? WHERE session_id=? AND number=? AND revision=?').run(JSON.stringify({ ...fileMeta(cur).meta, ocr: receipt }), session, row.number, row.revision)
  })
  return { ok: true, updated: true, receipt }
}

export async function handleFilesRoute(s, request) {
  const { db, cases } = s
  if (request.method === 'GET' || request.method === 'HEAD') {
    const session = new URL(request.url).searchParams.get('session') ?? ''
    if (!session.trim()) throw new NamedApiError('validation_error', 'files 读面须携带 session')
    actorOf(request, null)
    const files = filesOf(db, session).map(rowToDto)
    const failed = files.filter((f) => f.meta?.pagesError || (Array.isArray(f.meta?.perPage) && f.meta.perPage.some((i) => !i.ok))).length
    return { ok: true, session, files, count: files.length, failed }
  }
  const body = await readBody(request)
  if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
  const session = strField(body.session, 'session'), actor = actorOf(request, body)
  if (!Array.isArray(body.files) || !body.files.length) throw new NamedApiError('validation_error', 'files 须为非空数组')
  const caseId = typeof body.caseId === 'string' && body.caseId.trim() ? body.caseId.trim() : ''
  if (caseId && cases?.get?.(caseId) === undefined) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  const uploads = body.files.map((item, i) => {
    if (!item || typeof item !== 'object') throw new NamedApiError('validation_error', `files[${i}] 须为对象`)
    const name = typeof item.name === 'string' ? item.name : ''
    if (!name.trim()) throw new NamedApiError('validation_error', `files[${i}] 须携带非空文件名（中文保真，不改写）`)
    if (!(typeof item.dataBase64 === 'string' && item.dataBase64) && !(typeof item.fromPath === 'string' && item.fromPath.trim())) throw new NamedApiError('validation_error', `files[${i}] 须携带 dataBase64 或 fromPath`)
    return { name, mime: typeof item.mime === 'string' ? item.mime : '', dataBase64: item.dataBase64, fromPath: typeof item.fromPath === 'string' ? item.fromPath.trim() : '', private: item.private === undefined ? true : !!item.private, persistent: !!item.persistent, variant: typeof item.variant === 'string' ? item.variant : '', materialOrDocId: typeof item.materialOrDocId === 'string' ? item.materialOrDocId : '', perPage: !!item.perPage }
  })
  const sessionDir = sessionDirOf(cases, session), expectedRevision = body.expectedRevision
  acquireLease(db, session, actor, expectedRevision, ttlOf(body))
  const startNumber = txImmediate(db, () => Number(db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM interview_files WHERE session_id = ?').get(session).n) + 1)
  const numbered = uploads.map((item, i) => ({ ...item, number: startNumber + i }))
  const result = await runWorker({ op: 'register', session, sessionDir, startNumber, uploads: numbered, ...(body.shapes && typeof body.shapes === 'object' && !Array.isArray(body.shapes) ? { shapes: body.shapes } : {}) })
  if (!result.ok || !Array.isArray(result.files)) throw new NamedApiError('interview_worker_failed', result.message ?? '登记作业未产出 manifest', 502)
  let committed
  try {
    committed = txImmediate(db, () => {
      const nextRevision = leaseGate(db, session, actor, expectedRevision) + 1, inserted = []
      for (const m of result.files) {
        const u = numbered.find((x) => x.number === m.number)
        db.prepare('INSERT INTO interview_files (session_id, number, case_id, owner, material_or_doc_id, revision, filename, mime, size, private, persistent, variant, access_json, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(session, m.number, caseId, actor, u?.materialOrDocId ?? '', nextRevision, m.filename, m.mimetype || u?.mime || 'application/octet-stream', Number(m.size) || 0, u?.private === false ? 0 : 1, u?.persistent ? 1 : 0, u?.variant ?? '', '[]', JSON.stringify(m.meta ?? {}), Date.now())
        inserted.push(m.number)
      }
      renewLease(db, session, actor, ttlOf(body), nextRevision)
      return { nextRevision, inserted }
    })
  } catch (error) { for (const m of result.files) rmSync(hexDirOf(sessionDir, m.number), { force: true, recursive: true }); throw error }
  cases?.appendAudit?.('interview.files.register', session, { actor, caseId, count: result.files.length, revision: committed.nextRevision, persistent: numbered.filter((i) => i.persistent).length })
  const rows = committed.inserted.map((n) => db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, n))
  return { ok: true, session, revision: committed.nextRevision, files: rows.map(rowToDto), ...(result.list ? { list: result.list } : {}), ...(result.collection ? { collection: result.collection } : {}) }
}

export async function handleDownloadRoute(s, request) {
  const body = await readBody(request)
  if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
  const session = strField(body.session, 'session'), actor = actorOf(request, body), number = Number(body.number)
  if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', 'number 须为整数')
  const row = s.db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
  if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
  const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : ''
  if (row.case_id !== '' && caseId !== '' && caseId !== row.case_id) throw new NamedApiError('interview_case_mismatch', `文件号 ${number} 属于案件 ${row.case_id}，不是 ${caseId}`, 403)
  if (row.private && !(sessionActors(s.db, session).has(actor) || fileMeta(row).access.includes(actor) || row.owner === actor))
    throw new NamedApiError('interview_forbidden', '当前身份无权读取该附件。', 403)
  if (body.revision !== undefined && Number(body.revision) !== row.revision) throw new NamedApiError('interview_revision_gone', `文件号 ${number} 的版本 ${Number(body.revision)} 已失效（当前 ${row.revision}）。`, 410)
  const result = await runWorker({ op: 'open', session, sessionDir: sessionDirOf(s.cases, session), number, files: fileRowsPayload(s.db, session) })
  if (!result.ok) throw new NamedApiError('interview_worker_failed', result.message ?? '打开作业失败', 502)
  const base = { ok: true, session, number, filename: result.filename, mime: result.mimetype, size: result.size }
  if (Number(result.size) > LARGE_INLINE_BYTES) {
    const ext = (result.filename.split('.').pop() ?? '').toLowerCase()
    return { ...base, localPath: join(hexDirOf(sessionDirOf(s.cases, session), number), 'file' + (ext ? '.' + ext : '')) }
  }
  return { ...base, dataBase64: result.dataBase64 }
}

export async function handleAccessRoute(s, request) {
  const body = await readBody(request)
  if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
  const session = strField(body.session, 'session'), actor = actorOf(request, body), number = Number(body.number)
  if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', 'number 须为整数')
  const row = s.db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
  if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
  const lease = leaseRow(s.db, session)
  if (row.owner !== actor && (!lease || lease.actor !== actor)) throw new NamedApiError('interview_forbidden', '只有文件 owner 或会话租约持有者可管理授权名单。', 403)
  const { access } = fileMeta(row)
  let next
  if (body.disallowAll === true) next = []
  else {
    const grants = Array.isArray(body.allow) ? body.allow.filter((i) => typeof i === 'string' && i.trim()) : []
    const revokes = Array.isArray(body.disallow) ? body.disallow.filter((i) => typeof i === 'string' && i.trim()) : []
    next = access.filter((i) => !revokes.includes(i))
    for (const item of grants) if (!next.includes(item)) next.push(item)
  }
  s.db.prepare('UPDATE interview_files SET access_json = ? WHERE session_id = ? AND number = ?').run(JSON.stringify(next), session, number)
  s.cases?.appendAudit?.('interview.files.access', session, { actor, number, access: next })
  return { ok: true, session, number, access: next }
}

function incomingRow(db, id) {
  const row = db.prepare('SELECT * FROM case_mail_incoming WHERE id = ?').get(String(id ?? ''))
  if (!row) throw new NamedApiError('not_found', '待核邮件草稿不存在', 404)
  return row
}

export async function handleInboxRoute(s, request) {
  const session = new URL(request.url).searchParams.get('session') ?? ''
  if (!session.trim()) throw new NamedApiError('validation_error', 'inbox 读面须携带 session')
  const items = s.db.prepare('SELECT * FROM case_mail_incoming WHERE session_id = ? ORDER BY created_at ASC, id ASC').all(session).map((row) => {
    const m = s.db.prepare('SELECT id, thread_id, subject, sender, content_json FROM case_mail_messages WHERE id = ?').get(row.mail_id)
    const c = m ? JSON.parse(m.content_json) : {}
    return {
      id: row.id, session: row.session_id, alias: row.alias, declaredFrom: row.declared_from, identityBasis: 'declared_sender_unverified',
      status: row.status, revisionApplied: row.revision_applied, createdAt: row.created_at, decidedAt: row.decided_at, decidedBy: row.decided_by,
      mail: m ? { id: m.id, threadId: m.thread_id, subject: m.subject, sender: m.sender, text: c.text ?? '', attachments: (c.attachments ?? []).map((item, idx) => ({ ...item, download: '/api/juscite-cases/mail/attachment?id=' + encodeURIComponent(m.id) + '&index=' + idx })), signatureIntegrity: c.signatureIntegrity ?? null, certificateTrust: c.certificateTrust ?? null, parseError: c.parse_error ?? null, rawDownload: '/api/juscite-cases/mail/export?id=' + encodeURIComponent(m.id) } : null,
    }
  })
  return { ok: true, session, items, pending: items.filter((i) => i.status === 'pending'), decided: items.filter((i) => i.status !== 'pending') }
}

export async function handleInboxDecision(s, request, confirm) {
  const body = await readBody(request)
  if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
  const id = strField(body.id, 'id'), actor = actorOf(request, body), row = incomingRow(s.db, id)
  if (row.status !== 'pending') throw new NamedApiError('incoming_already_decided', `该待核草稿已${row.status === 'confirmed' ? '确认' : '驳回'}，不重复处理`, 409)
  if (!sessionActors(s.db, row.session_id).has(actor)) throw new NamedApiError('interview_forbidden', '只有本会话成员（律师/已验证参与人）可处理待核邮件草稿。', 403)
  if (!confirm) {
    s.db.prepare("UPDATE case_mail_incoming SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ?").run(Date.now(), actor, row.id)
    s.cases?.appendAudit?.('interview.incoming.reject', row.session_id, { actor, id: row.id, mailId: row.mail_id })
    return { ok: true, id: row.id, status: 'rejected', revision: leaseRow(s.db, row.session_id)?.revision ?? null }
  }
  const mailRow = s.db.prepare('SELECT id, subject, content_json FROM case_mail_messages WHERE id = ?').get(row.mail_id)
  if (!mailRow) throw new NamedApiError('not_found', '原始邮件已不存在，无法确认', 404)
  const content = JSON.parse(mailRow.content_json), draftKey = 'incoming_mail:' + row.mail_id
  const current = s.db.prepare('SELECT * FROM interview_answers WHERE session_id = ? ORDER BY revision DESC LIMIT 1').get(row.session_id)
  const answers = current ? (readJsonBuffer(await s.contentCrypto.decodeText(current.answers_json)) ?? {}) : {}
  const merged = { ...answers, [draftKey]: { mailId: row.mail_id, subject: mailRow.subject, text: content.text ?? '', attachments: (content.attachments ?? []).map((i) => i.name), alias: row.alias, declaredFrom: row.declared_from, signatureIntegrity: content.signatureIntegrity ?? null, certificateTrust: content.certificateTrust ?? null } }
  const nextRevision = await commitSnapshot(s, row.session_id, actor, body.expectedRevision, LEASE_TTL_MS_DEFAULT, JSON.stringify(merged))
  s.db.prepare("UPDATE case_mail_incoming SET status = 'confirmed', revision_applied = ?, decided_at = ?, decided_by = ? WHERE id = ?").run(nextRevision, Date.now(), actor, row.id)
  s.cases?.appendAudit?.('interview.incoming.confirm', row.session_id, { actor, id: row.id, mailId: row.mail_id, revision: nextRevision })
  return { ok: true, id: row.id, status: 'confirmed', revision: nextRevision, draftKey }
}
