import { NamedApiError, invalid, NO_STORE_HEADERS } from '../shared.js'

export function txImmediate(db, fn) {
  if (db.isTransaction) return fn()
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

export function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
}

export function ensureColumns(db, table, cols) {
  const known = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name))
  const entries = Array.isArray(cols) ? cols : Object.entries(cols).map(([k, v]) => [k, `TEXT NOT NULL DEFAULT '${v}'`])
  for (const [name, ddl] of entries) {
    if (!known.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`)
  }
}

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

export const isCrossSite = (req) =>
  req.headers.get('sec-fetch-site') === 'cross-site' ||
  (req.headers.has('origin') && req.headers.get('origin') !== new URL(req.url).origin)

export async function readStrictJson(request, { invalidMsg = 'JSON格式错误', objectMsg = '请提供操作对象' } = {}) {
  let input
  try { input = await request.json() } catch (e) { if (e instanceof SyntaxError) throw invalid(invalidMsg); throw e }
  if (!isPlainObject(input)) throw invalid(objectMsg)
  return input
}

export function createBufferedRouter(ctx, prefix, opts = {}) {
  const {
    requests, isClosing, closingError, checkAbort, checkOrigin,
    invalidMsg = 'JSON格式错误', objectMsg = '请提供操作对象',
    parsePost = true, wrapRun, mapError,
  } = opts
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: prefix + path,
    methods,
    requestBody: 'buffered',
    fetch(request) {
      const action = (async () => {
        try {
          if (isClosing?.()) throw closingError()
          if (checkAbort && request.signal.aborted) throw invalid(checkAbort)
          const input = parsePost && request.method === 'POST'
            ? await readStrictJson(request, { invalidMsg, objectMsg })
            : undefined
          if (checkOrigin && isCrossSite(request)) throw invalid('请求来源无效')
          const data = wrapRun ? await wrapRun(path, request, input, handler) : await handler(request, input)
          return Response.json({ ok: true, ...data }, { headers: NO_STORE_HEADERS })
        } catch (error) {
          if (mapError) return mapError(error)
          return Response.json(
            { ok: false, code: error.code || 'internal_error', message: error.message, ...(error.extra || {}) },
            { status: error.status || 500 },
          )
        }
      })()
      if (requests) { requests.add(action); action.finally(() => requests.delete(action)) }
      return action
    },
  }))
}

export function sessionInfo(db, sessionId) {
  if (!sessionId || typeof sessionId !== 'string') return null
  if (hasTable(db, 'case_questionnaires')) {
    const row = db.prepare('SELECT id, case_id, actor, definition, engine, revision FROM case_questionnaires WHERE id = ?').get(sessionId)
    if (row) {
      let owner = null
      try { owner = JSON.parse(row.actor || '[]') } catch { owner = null }
      return { kind: 'questionnaire', sessionId, caseId: row.case_id, revision: Number(row.revision) || 1, owner, definition: row.definition, engine: row.engine }
    }
  }
  if (hasTable(db, 'interview_sessions')) {
    const row = db.prepare('SELECT id, state, revision FROM interview_sessions WHERE id = ?').get(sessionId)
    if (row) return { kind: 'collaboration', sessionId, revision: Number(row.revision) || 1, state: row.state }
  }
  if (hasTable(db, 'interview_leases')) {
    const row = db.prepare('SELECT session_id, actor, revision FROM interview_leases WHERE session_id = ?').get(sessionId)
    if (row) return { kind: 'lease', sessionId, revision: Number(row.revision) || 1, owner: row.actor }
  }
  return null
}

export function authorizeInterviewSession(db, actor, rawSessionId) {
  const sessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : ''
  if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
  const info = sessionInfo(db, sessionId)
  if (!info) throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
  const principal = typeof actor?.principalId === 'string' ? actor.principalId : ''
  if (!principal) throw new NamedApiError('interview_authentication_required', '需要已认证身份', 401)
  if (info.kind === 'questionnaire') {
    const org = typeof actor?.organizationId === 'string' ? actor.organizationId : ''
    const owner = Array.isArray(info.owner) && info.owner.length >= 2 ? info.owner : null
    if (!owner || String(owner[0]) !== org || String(owner[1]) !== principal)
      throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
    return { ...info, role: 'owner', principal }
  }
  if (info.kind === 'collaboration') {
    const participant = db.prepare('SELECT principal, role FROM interview_participants WHERE session_id = ? AND left_at IS NULL AND (account = ? OR principal = ?)').get(sessionId, principal, principal)
    if (!participant) throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
    return { ...info, role: participant.role, principal: participant.principal, accountPrincipal: principal }
  }
  if (info.kind === 'lease' && String(info.owner ?? '') === principal) return { ...info, role: 'owner', principal }
  throw new NamedApiError('interview_forbidden', '问卷会话不存在或无权访问', 403)
}

export async function fetchVoiceRss(endpoint, params, { signal, timeoutMs = 20_000, fetchImpl = globalThis.fetch, minBytes = 0, strictContentType = false } = {}) {
  const body = new URLSearchParams(params)
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await fetchImpl(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: combined })
  } catch (error) {
    if (signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
    const msg = timeout.aborted ? '朗读服务请求超时' : strictContentType ? '朗读服务请求失败：' + (error instanceof Error ? error.message : String(error)) : '朗读服务请求失败'
    throw new NamedApiError('interview_tts_failed', msg, 504)
  }
  if (response.status !== 200)
    throw new NamedApiError('interview_tts_failed', '朗读服务返回错误状态 ' + response.status, 502, strictContentType ? { httpStatus: response.status } : undefined)
  try {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
    const ct = typeof response.headers?.get === 'function' ? String(response.headers.get('content-type') || '') : ''
    if (/text\/plain|text\/html/i.test(ct) || /^ERROR/i.test(buffer.subarray(0, 16).toString('utf8')))
      throw new NamedApiError('interview_tts_failed', strictContentType ? '朗读服务返回错误内容：' + buffer.subarray(0, 120).toString('utf8').trim() : '朗读服务返回错误内容', 502)
    if (buffer.length === 0 || (minBytes > 0 && buffer.length <= minBytes))
      throw new NamedApiError('interview_tts_failed', minBytes > 0 ? '朗读服务返回内容过短（≤' + minBytes + ' 字节），不冒充音频' : '朗读服务返回错误内容', 502)
    if (strictContentType && ct !== '' && !/^audio\//i.test(ct))
      throw new NamedApiError('interview_tts_failed', '朗读服务返回了非音频 content-type（' + ct + '），不冒充音频', 502)
    return buffer
  } catch (error) {
    if (error instanceof NamedApiError) throw error
    if (signal?.aborted) throw new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)
    throw new NamedApiError('interview_tts_failed', '朗读音频读取失败', 502)
  }
}
