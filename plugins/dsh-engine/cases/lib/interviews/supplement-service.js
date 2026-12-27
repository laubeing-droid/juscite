import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {NamedApiError} from '../shared.js'
import {txImmediate,hasTable,isPlainObject,authorizeInterviewSession,fetchVoiceRss} from './utils.js'
import {initSupplementSchema,createKvHandlers,keychainGetQuiet} from './supplement-kv.js'

const workerPath = fileURLToPath(new URL('../../interview-worker.py', import.meta.url))
const INTERVIEW_TTS_KEY_NAME = 'interviews.tts.voicerss.key'
const INTERVIEW_TTS_ENDPOINT = 'https://api.voicerss.org/'
const INTERVIEW_TTS_TIMEOUT_MS = 20_000
const INTERVIEW_DEBUG_BUILTINS = new Set(['facts', 'parties', 'declaration', 'financial'])

const chatDto = (row) => ({ id: row.id, sessionId: row.session_id, actor: row.actor, role: row.role, body: row.body, clientMessageId: row.client_message_id, createdAt: row.created_at })

function registerDefaults(registerAction) {
  registerAction('interview.notify-prepare', (params, meta) => {
    if (!isPlainObject(params)) throw new TypeError('params 须为对象')
    const note = typeof params.note === 'string' ? params.note.trim().slice(0, 200) : ''
    return { ready: true, result: { action: 'interview.notify-prepare', sessionId: meta.sessionId, revision: meta.revision, prepared: true, notice: note ? '准备通知：' + note + '（合成动作，不对外发送）' : '准备通知（合成动作，不对外发送）' } }
  })
  registerAction('interview.export-draft', (params, meta) => {
    if (!isPlainObject(params)) throw new TypeError('params 须为对象')
    const fields = isPlainObject(params.fields) ? params.fields : {}, keys = Object.keys(fields).slice(0, 100)
    const lines = keys.map((k) => String(k).slice(0, 120) + '：' + (fields[k] == null ? '' : typeof fields[k] === 'object' ? JSON.stringify(fields[k]) : String(fields[k])))
    return { ready: true, result: { action: 'interview.export-draft', sessionId: meta.sessionId, revision: meta.revision, title: typeof params.title === 'string' ? params.title.slice(0, 200) : '问卷草稿', lines, text: lines.join('\n'), count: keys.length } }
  })
  registerAction('interview.validate-answers', (params, meta) => {
    if (!isPlainObject(params)) throw new TypeError('params 须为对象')
    const answers = isPlainObject(params.answers) ? params.answers : {}, keys = Object.keys(answers)
    const bad = keys.filter((k) => !k || k.length > 200 || typeof answers[k] === 'function' || typeof answers[k] === 'symbol')
    if (bad.length) throw new Error('答案键无效：' + bad.slice(0, 5).join('、'))
    return { ready: true, result: { action: 'interview.validate-answers', sessionId: meta.sessionId, revision: meta.revision, valid: true, count: keys.length, keys: keys.slice(0, 100) } }
  })
}

async function actionStart(s, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
  if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
  const actionId = typeof input.actionId === 'string' ? input.actionId : ''
  if (!actionId.trim()) throw new NamedApiError('validation_error', '需要 actionId', 400)
  const fn = s.actions.get(actionId)
  if (typeof fn !== 'function') throw new NamedApiError('interview_action_unregistered', '未登记动作', 400)
  const access = authorizeInterviewSession(s.db, input.actor, sessionId)
  const params = input.params === undefined || input.params === null ? {} : input.params
  if (!isPlainObject(params)) throw new NamedApiError('validation_error', 'params 须为对象', 400)
  const currentRevision = access.revision
  if (input.expectedRevision !== undefined && input.expectedRevision !== null && input.expectedRevision !== '') {
    const expected = Number(input.expectedRevision)
    if (!Number.isSafeInteger(expected) || expected !== currentRevision)
      throw new NamedApiError('interview_revision_conflict', '问卷版本已变化，请刷新后重试', 409, { current: currentRevision, submitted: expected })
  }
  const running = s.db.prepare("SELECT id FROM interview_jobs WHERE session_id = ? AND action_id = ? AND status = 'only_running' LIMIT 1").get(sessionId, actionId)
  if (running) throw new NamedApiError('interview_action_running', '同一会话已有相同后台动作在运行', 409, { jobId: running.id })
  const id = randomUUID(), time = s.clock()
  txImmediate(s.db, () => s.db.prepare("INSERT INTO interview_jobs (id, session_id, action_id, params_json, status, result_json, expected_revision, created_at, updated_at) VALUES (?, ?, ?, ?, 'only_running', NULL, ?, ?, ?)").run(id, sessionId, actionId, JSON.stringify(params), currentRevision, time, time))
  const finishJob = (status, resultJson) => { try { txImmediate(s.db, () => s.db.prepare("UPDATE interview_jobs SET status = ?, result_json = ?, updated_at = ? WHERE id = ? AND status = 'only_running'").run(status, resultJson, s.clock(), id)) } catch {} }
  setImmediate(() => {
    let settled
    try { settled = Promise.resolve(fn(params, { sessionId, revision: currentRevision, actor: input.actor?.principalId ?? '' })) }
    catch (error) { settled = Promise.reject(error) }
    settled.then(
      (out) => finishJob('ready', JSON.stringify(isPlainObject(out) && out.ready === true && Object.hasOwn(out, 'result') ? (out.result ?? null) : (out ?? null))),
      (err) => finishJob('failed', JSON.stringify({ error: String(err?.message ?? err ?? '动作失败').slice(0, 500) })),
    )
  })
  return { id, sessionId, actionId, status: 'only_running', waitscreen: true, expectedRevision: currentRevision, sessionRevision: currentRevision, stale: false, createdAt: time, updatedAt: time }
}

async function actionGet(s, input = {}) {
  const id = typeof input.id === 'string' ? input.id.trim() : ''
  if (!id) throw new NamedApiError('validation_error', '需要动作 id', 400)
  const row = s.db.prepare('SELECT * FROM interview_jobs WHERE id = ?').get(id)
  if (!row) throw new NamedApiError('not_found', '后台动作不存在', 404)
  const access = authorizeInterviewSession(s.db, input.actor, row.session_id)
  let parsed = null
  if (row.result_json != null) try { parsed = JSON.parse(row.result_json) } catch { parsed = null }
  const currentRevision = access.revision
  return {
    id: row.id, sessionId: row.session_id, actionId: row.action_id, status: row.status, waitscreen: row.status === 'only_running',
    ...(row.status === 'ready' ? { result: parsed ?? null } : {}),
    ...(row.status === 'failed' ? { error: typeof parsed?.error === 'string' ? parsed.error : '动作失败' } : {}),
    expectedRevision: row.expected_revision, sessionRevision: currentRevision, stale: currentRevision !== row.expected_revision,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

async function chatPost(s, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
  if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
  const access = authorizeInterviewSession(s.db, input.actor, sessionId)
  if (input.role !== undefined && input.role !== null && input.role !== '' && input.role !== access.role)
    throw new NamedApiError('interview_role_mismatch', '角色与服务器会话角色不符', 403)
  if (access.role === 'observer') throw new NamedApiError('interview_observer_readonly', '只读观察者不能发送消息', 403)
  const clientMessageId = typeof input.clientMessageId === 'string' ? input.clientMessageId.trim() : ''
  if (!clientMessageId || clientMessageId.length > 128) throw new NamedApiError('validation_error', 'clientMessageId 须为非空文本（≤128）', 400)
  const body = typeof input.body === 'string' ? input.body : ''
  if (!body.trim() || body.length > 10000) throw new NamedApiError('validation_error', '消息内容须非空且不超过 10000 字', 400)
  const actorId = typeof input.actor?.principalId === 'string' ? input.actor.principalId : ''
  if (!actorId) throw new NamedApiError('interview_authentication_required', '需要已认证身份', 401)
  const time = s.clock()
  const outcome = txImmediate(s.db, () => {
    const existing = s.db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? AND client_message_id = ?').get(sessionId, clientMessageId)
    if (existing) return { row: existing, deduplicated: true }
    const id = randomUUID()
    try { s.db.prepare('INSERT INTO interview_chat_messages (id, session_id, actor, role, body, client_message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, sessionId, actorId, access.role, body, clientMessageId, time) }
    catch (error) {
      const again = s.db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? AND client_message_id = ?').get(sessionId, clientMessageId)
      if (again) return { row: again, deduplicated: true }
      throw error
    }
    return { row: s.db.prepare('SELECT * FROM interview_chat_messages WHERE id = ?').get(id), deduplicated: false }
  })
  return { ...chatDto(outcome.row), created: !outcome.deduplicated, deduplicated: outcome.deduplicated }
}

async function chatList(s, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
  if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
  const access = authorizeInterviewSession(s.db, input.actor, sessionId)
  const after = typeof input.after === 'string' && input.after !== '' ? input.after : ''
  let rows
  if (after) {
    const sep = after.indexOf(':'), at = Number(after.slice(0, sep)), id = after.slice(sep + 1)
    if (sep <= 0 || !Number.isSafeInteger(at) || at < 0 || !id) throw new NamedApiError('validation_error', 'after 游标无效', 400)
    rows = s.db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? AND (created_at > ? OR (created_at = ? AND id > ?)) ORDER BY created_at ASC, id ASC LIMIT 100').all(sessionId, at, at, id)
  } else {
    rows = s.db.prepare('SELECT * FROM interview_chat_messages WHERE session_id = ? ORDER BY created_at ASC, id ASC LIMIT 100').all(sessionId)
  }
  const last = rows.at(-1)
  return { sessionId, role: access.role, items: rows.map(chatDto), after: last ? `${last.created_at}:${last.id}` : after, hasMore: rows.length === 100 }
}

async function speakQuestion(s, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
  if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
  authorizeInterviewSession(s.db, input.actor, sessionId)
  const questionRevision = input.questionRevision == null ? '' : String(input.questionRevision).trim()
  if (!questionRevision || questionRevision.length > 200) throw new NamedApiError('validation_error', 'questionRevision 须为非空文本', 400)
  const phrase = typeof input.phrase === 'string' ? input.phrase.trim() : ''
  if (!phrase || phrase.length > 5000) throw new NamedApiError('validation_error', 'phrase 须为非空文本（≤5000）', 400)
  const language = !input.language ? 'zh-cn' : String(input.language)
  if (!/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language)) throw new NamedApiError('validation_error', 'language 无效', 400)
  const voice = input.voice == null ? '' : String(input.voice)
  if (voice.length > 40 || (voice && !/^[A-Za-z0-9_-]+$/.test(voice))) throw new NamedApiError('validation_error', 'voice 无效', 400)
  const cacheKey = sessionId + ':' + questionRevision
  const cached = s.db.prepare('SELECT audio, voice FROM interview_tts_cache WHERE question_revision = ?').get(cacheKey)
  if (cached) return { available: true, cached: true, questionRevision, contentType: 'audio/mpeg', voice: cached.voice, audioBase64: Buffer.from(cached.audio).toString('base64') }
  const credential = await keychainGetQuiet(s.keychain, INTERVIEW_TTS_KEY_NAME)
  if (!credential) return { available: false, cached: false, questionRevision, reason: '未配置朗读服务' }
  try { if (typeof s.assertOutbound !== 'function') throw new Error('outbound_policy_unavailable'); s.assertOutbound('api.voicerss.org') }
  catch { throw new NamedApiError('interview_tts_outbound_denied', '朗读服务出站许可未批准', 403) }
  const audio = await fetchVoiceRss(INTERVIEW_TTS_ENDPOINT, { key: credential, src: phrase, hl: language, v: voice, f: 'mp3,16khz' }, { signal: input.signal, timeoutMs: s.ttsTimeoutMs, fetchImpl: s.fetchImpl })
  try { s.db.prepare('INSERT INTO interview_tts_cache (question_revision, audio, voice, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(question_revision) DO NOTHING').run(cacheKey, audio, voice, s.clock()) }
  catch { throw new NamedApiError('interview_tts_cache_failed', '朗读缓存写入失败', 500) }
  return { available: true, cached: false, questionRevision, contentType: 'audio/mpeg', voice, audioBase64: audio.toString('base64') }
}

function interviewPython() {
  const root = process.env.JUSCITE_INTERVIEW_RUNTIME || ''
  if (root) for (const rel of ['python.exe', 'bin/python3']) { const c = join(root, ...rel.split('/')); if (existsSync(c)) return c }
  const office = process.env.JUSCITE_OFFICE_PYTHON
  if (office) try { const c = join(dirname(dirname(dirname(office))), 'interview-runtime', 'python.exe'); if (existsSync(c)) return c } catch {}
  return ''
}

function runDebugBridge(payload, signal) {
  return new Promise((resolve, reject) => {
    const python = interviewPython()
    if (!python) { reject(new NamedApiError('interview_debug_unavailable', '问卷运行时不可用', 503)); return }
    const child = spawn(python, ['-I', '-B', '-X', 'utf8', workerPath, '--debug-bridge'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', done = false
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); fn(v) }
    const onAbort = () => { try { child.kill() } catch {}; finish(reject, new NamedApiError('cancelled', '运行详情查询已取消', 409)) }
    const timer = setTimeout(() => { try { child.kill() } catch {}; finish(reject, new NamedApiError('interview_debug_timeout', '运行详情查询超时', 504)) }, 20_000)
    if (signal) { if (signal.aborted) { onAbort(); return } signal.addEventListener?.('abort', onAbort, { once: true }) }
    child.stdout.setEncoding('utf8'); child.stderr.resume()
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.on('error', () => finish(reject, new NamedApiError('interview_debug_unavailable', '问卷作业环境无法启动', 503)))
    child.on('close', () => {
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean)
      let reply
      try { reply = JSON.parse(lines.at(-1) || '') } catch { finish(reject, new NamedApiError('interview_debug_failed', '运行详情作业无有效输出', 502)); return }
      if (!reply || reply.ok !== true) {
        const detail = reply?.error && typeof reply.error === 'object' ? reply.error : { message: String(reply?.error || '运行详情失败') }
        finish(reject, new NamedApiError('interview_debug_failed', String(detail.message || '运行详情失败'), 400, detail.source ? { source: detail.source } : undefined)); return
      }
      finish(resolve, reply.result)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ id: 'debug-' + randomUUID(), op: 'debug_variables', payload }) + '\n')
  })
}

async function debugVariables(s, input = {}) {
  const rawSession = input.sessionId ?? input.session, sessionId = typeof rawSession === 'string' ? rawSession.trim() : ''
  if (!sessionId) throw new NamedApiError('validation_error', '需要 sessionId', 400)
  const access = authorizeInterviewSession(s.db, input.actor, sessionId)
  let revision = access.revision
  if (input.revision !== undefined && input.revision !== null && input.revision !== '') {
    revision = Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) throw new NamedApiError('validation_error', 'revision 须为正整数', 400)
  }
  if (!hasTable(s.db, 'case_question_revisions')) throw new NamedApiError('interview_debug_unavailable', '该会话不支持运行详情', 400)
  const snapshotRow = s.db.prepare('SELECT definition, snapshot FROM case_question_revisions WHERE session = ? AND revision = ?').get(sessionId, revision)
  if (!snapshotRow) throw new NamedApiError('not_found', `该会话不存在版本 ${revision} 的快照`, 404)
  let snapshot, def
  try { snapshot = JSON.parse(snapshotRow.snapshot || '{}'); def = JSON.parse(snapshotRow.definition || '{}') }
  catch { throw new NamedApiError('interview_debug_failed', '会话快照不可读', 500) }
  const answers = isPlainObject(snapshot?.answers) ? snapshot.answers : {}
  let definitionPayload
  if (typeof def?.yaml === 'string' && def.yaml.length <= 200_000) definitionPayload = { yaml: def.yaml, file: typeof def.id === 'string' ? def.id + '.yml' : 'questionnaire-snapshot.yml' }
  else if (typeof def?.id === 'string' && INTERVIEW_DEBUG_BUILTINS.has(def.id)) definitionPayload = { name: def.id }
  else if (typeof access.definition === 'string' && INTERVIEW_DEBUG_BUILTINS.has(access.definition)) definitionPayload = { name: access.definition }
  else throw new NamedApiError('interview_debug_unavailable', '该问卷定义不支持运行详情（仅受控 docassemble 快照）', 400)
  const includeInternal = input.includeInternal === true || input.includeInternal === 'true' || input.includeInternal === '1'
  const path = typeof input.path === 'string' && input.path !== '' ? input.path : undefined
  const result = await runDebugBridge({ session: sessionId, include_internal: includeInternal, ...(path ? { path } : {}), definition: definitionPayload, answers }, input.signal)
  return { session: sessionId, revision, ...result }
}

export function createInterviewSupplementService({ db, keychain, assertOutbound, fetchImpl, now = Date.now, ttsTimeoutMs = INTERVIEW_TTS_TIMEOUT_MS } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createInterviewSupplementService 需要 db')
  initSupplementSchema(db)
  const s = { db, keychain, assertOutbound, fetchImpl, clock: () => Number(now()), ttsTimeoutMs, actions: new Map() }
  const registerAction = (actionId, fn) => {
    if (typeof actionId !== 'string' || !actionId.trim() || actionId.length > 120) throw new NamedApiError('validation_error', 'actionId 须为非空文本', 400)
    if (fn == null) { s.actions.delete(actionId); return { actionId, registered: false } }
    if (typeof fn !== 'function') throw new NamedApiError('validation_error', 'action 处理器须为函数', 400)
    s.actions.set(actionId, fn); return { actionId, registered: true }
  }
  registerDefaults(registerAction)
  const shutdown = () => { try { db.prepare("UPDATE interview_jobs SET status = 'failed', result_json = ?, updated_at = ? WHERE status = 'only_running'").run(JSON.stringify({ error: '应用退出，动作未完成' }), s.clock()) } catch {} }
  return {
    registerAction, shutdown, ...createKvHandlers(s),
    actionStart: (input) => actionStart(s, input), actionGet: (input) => actionGet(s, input),
    chatPost: (input) => chatPost(s, input), chatList: (input) => chatList(s, input),
    speakQuestion: (input) => speakQuestion(s, input), debugVariables: (input) => debugVariables(s, input),
  }
}
