import {spawn} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {NamedApiError} from '../shared.js'
import {authorizeInterviewSession,isCrossSite,fetchVoiceRss} from './utils.js'

const SPEAK_TTS_KEY_NAME = 'tts.voicerss.key'
const SPEAK_TTS_ENDPOINT = 'https://api.voicerss.org/'
const SPEAK_TTS_TIMEOUT_MS = 20_000
const SPEAK_TTS_OUTBOUND_NOTICE = '启用朗读后，题目题干文本（不含答案）会发送到第三方语音合成服务 api.voicerss.org（VoiceRSS）以生成音频。'
const SPEAK_MIN_AUDIO_BYTES = 100

const cacheKeyOf = (sessionId, revision, questionId, lang, voice, format) =>
  ['speak', sessionId, revision, questionId, lang, voice || 'default', format].join(':')

function questionStem(db, session, questionId) {
  const { sessionId, kind, revision, role } = session
  const byLabel = (item) => (typeof item?.label === 'string' ? item.label.trim() : '')
  if (kind === 'questionnaire') {
    const row = revision
      ? db.prepare('SELECT definition FROM case_question_revisions WHERE session = ? AND revision = ?').get(sessionId, revision)
      : db.prepare('SELECT definition FROM case_question_revisions WHERE session = ? ORDER BY revision DESC LIMIT 1').get(sessionId)
    if (!row) throw new NamedApiError('interview_revision_missing', '该问卷版本不存在，未伪造题目文本', 404)
    let def = null; try { def = JSON.parse(row.definition) } catch { def = null }
    const field = def?.fields?.find((item) => item?.key === questionId)
    if (!field || !byLabel(field)) throw new NamedApiError('interview_question_unsupported', '该题目不支持朗读（未找到可读题干）', 400)
    return { text: byLabel(field), engine: String(def.engine ?? ''), revision: row.revision }
  }
  if (kind === 'collaboration') {
    const formRow = db.prepare('SELECT definition_json FROM interview_forms WHERE id = (SELECT form_id FROM interview_sessions WHERE id = ?)').get(sessionId)
    if (!formRow) throw new NamedApiError('interview_revision_missing', '问卷定义不存在，未伪造题目文本', 404)
    let questions = []; try { questions = JSON.parse(formRow.definition_json) } catch { questions = [] }
    for (const r of db.prepare('SELECT question FROM interview_supplements WHERE session_id = ? ORDER BY rowid').all(sessionId)) {
      try { questions = questions.concat(JSON.parse(r.question)) } catch {}
    }
    const question = questions.find((item) => item?.id === questionId)
    const isOwner = role === 'owner', lawyer = role === 'owner' || role === 'lawyer'
    const readable = isOwner || (question && !question.hidden && !question.sensitive && !question.role && !question.principal)
      || (!isOwner && role !== 'observer' && question && (question.role ? question.role === role : lawyer))
    if (!question || !byLabel(question) || !readable)
      throw new NamedApiError('interview_question_unsupported', '该题目不支持朗读（不存在、无题干或对本身份不可见）', 400)
    return { text: byLabel(question), engine: 'collaboration', revision }
  }
  throw new NamedApiError('interview_question_unsupported', '该会话类型没有可读题干，不支持朗读', 400)
}

function convertToOgg(ffmpegPath, mp3, signal) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath || !existsSync(ffmpegPath)) { reject(new NamedApiError('interview_tts_ffmpeg_unavailable', 'OGG 转换需要随包 FFmpeg，当前不可用（未冒充音频）', 503)); return }
    let dir
    try { dir = mkdtempSync(join(tmpdir(), 'juscite-speak-')) } catch (e) { reject(new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 转换临时目录创建失败：' + e.message, 500)); return }
    const input = join(dir, 'in.mp3'), output = join(dir, 'out.ogg')
    let settled = false
    const finish = (fn, v) => { if (settled) return; settled = true; try { rmSync(dir, { recursive: true, force: true }) } catch {}; fn(v) }
    try { writeFileSync(input, mp3, { mode: 0o600 }) } catch (e) { finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 转换输入写入失败：' + e.message, 500)); return }
    const child = spawn(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-vn', '-c:a', 'libvorbis', output], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (c) => { stderr += c })
    const timer = setTimeout(() => { try { child.kill() } catch {} }, 60_000)
    const onAbort = () => { try { child.kill() } catch {} }
    signal?.addEventListener?.('abort', onAbort, { once: true })
    child.on('error', (e) => { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 转换启动失败：' + e.message, 503)) })
    child.on('close', (code) => {
      clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort)
      if (signal?.aborted) { finish(reject, new NamedApiError('interview_tts_cancelled', '朗读请求已取消', 499)); return }
      if (code !== 0) { finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'FFmpeg 转换失败（退出码 ' + code + '）' + (stderr.trim() ? '：' + stderr.trim().slice(0, 300) : ''), 502)); return }
      try { finish(resolve, readFileSync(output)) } catch (e) { finish(reject, new NamedApiError('interview_tts_ffmpeg_failed', 'OGG 输出读取失败：' + e.message, 500)) }
    })
  })
}

async function configureTts(keychain, input) {
  if (!keychain || typeof keychain.set !== 'function') throw new NamedApiError('keychain_unavailable', '系统密钥链不可用，朗读凭据未保存', 503)
  const value = typeof input?.key === 'string' ? input.key.trim() : ''
  if (!value || value.length > 200) throw new NamedApiError('validation_error', '需要有效的 VoiceRSS key', 400)
  const existing = await Promise.resolve(keychain.get(SPEAK_TTS_KEY_NAME)).catch(() => null)
  await Promise.resolve(keychain.set(SPEAK_TTS_KEY_NAME, value)).catch(() => { throw new NamedApiError('keychain_unavailable', '密钥链写入失败，朗读凭据未保存', 503) })
  return { configured: true, firstEnabled: !existing, outboundNotice: SPEAK_TTS_OUTBOUND_NOTICE }
}

async function speakTts(s, request, input) {
  const { ctx, cases, keychain, ffmpegPath, access } = s
  const actor = await access.asActor(request.signal, (a) => a)
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
  const session = authorizeInterviewSession(cases.db, actor, sessionId)
  const questionId = typeof input.questionId === 'string' ? input.questionId.trim() : ''
  if (!questionId || questionId.length > 200) throw new NamedApiError('validation_error', 'questionId 须为非空文本', 400)
  const format = !input.format ? 'mp3' : String(input.format)
  if (!['mp3', 'ogg'].includes(format)) throw new NamedApiError('validation_error', 'format 仅支持 mp3 或 ogg', 400)
  const language = !input.lang ? 'zh-cn' : String(input.lang)
  if (!/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language)) throw new NamedApiError('validation_error', 'lang 无效', 400)
  const voice = input.voice == null ? '' : String(input.voice)
  if (voice.length > 40 || (voice && !/^[A-Za-z0-9_-]+$/.test(voice))) throw new NamedApiError('validation_error', 'voice 无效', 400)
  const requestedRevision = input.revision == null || input.revision === '' ? session.revision : Number(input.revision)
  if (!Number.isSafeInteger(requestedRevision) || requestedRevision < 1) throw new NamedApiError('validation_error', 'revision 须为正整数', 400)
  const stem = questionStem(cases.db, session, questionId)
  const cacheKey = cacheKeyOf(sessionId, requestedRevision, questionId, language, voice, format)
  const cached = cases.db.prepare('SELECT audio, voice FROM interview_tts_cache WHERE question_revision = ?').get(cacheKey)
  if (cached) return { available: true, cached: true, sessionId, questionId, revision: requestedRevision, format, contentType: format === 'ogg' ? 'audio/ogg' : 'audio/mpeg', voice: cached.voice, audioBase64: Buffer.from(cached.audio).toString('base64'), disclosure: SPEAK_TTS_OUTBOUND_NOTICE }
  const credential = await Promise.resolve(keychain?.get?.(SPEAK_TTS_KEY_NAME)).catch(() => null)
  if (!credential) throw new NamedApiError('provider_unavailable', '未配置朗读服务（VoiceRSS key），本次零请求；可在朗读设置里启用并查看外发说明', 503, { outboundNotice: SPEAK_TTS_OUTBOUND_NOTICE })
  if (typeof ctx.connection?.assertOutbound !== 'function') throw new NamedApiError('interview_tts_outbound_denied', '出站闸不可用，为不静默外发拒绝合成', 503)
  ctx.connection.assertOutbound(new URL(SPEAK_TTS_ENDPOINT).hostname)
  const audio = await fetchVoiceRss(SPEAK_TTS_ENDPOINT, { key: credential, src: stem.text, hl: language, v: voice, f: 'mp3,16khz' }, { signal: request.signal, timeoutMs: SPEAK_TTS_TIMEOUT_MS, minBytes: SPEAK_MIN_AUDIO_BYTES, strictContentType: true })
  const audioOut = format === 'ogg' ? await convertToOgg(ffmpegPath, audio, request.signal) : audio
  const contentType = format === 'ogg' ? 'audio/ogg' : 'audio/mpeg'
  try { cases.db.prepare('INSERT INTO interview_tts_cache (question_revision, audio, voice, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(question_revision) DO NOTHING').run(cacheKey, audioOut, voice, Date.now()) }
  catch { throw new NamedApiError('interview_tts_cache_failed', '朗读缓存写入失败', 500) }
  return { available: true, cached: false, sessionId, questionId, revision: requestedRevision, format, contentType, voice, audioBase64: audioOut.toString('base64'), disclosure: SPEAK_TTS_OUTBOUND_NOTICE }
}

export function mountInterviewTts(ctx, { cases, keychain, ffmpegPath, apiRoute, json, access }) {
  const s = { ctx, cases, keychain, ffmpegPath, access }
  const configure = (input) => configureTts(keychain, input)
  const speak = (request, input) => speakTts(s, request, input)
  const failJson = (error) => error instanceof NamedApiError
    ? json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status || 400)
    : json({ ok: false, code: 'interview_tts_failed', message: error instanceof Error ? error.message : String(error) }, 500)
  apiRoute('/interviews/tts/configure', ['POST'], async (request) => {
    try { return json({ ok: true, ...await configure(await request.json()) }) } catch (error) { return failJson(error) }
  })
  apiRoute('/interviews/speak', ['POST'], async (request) => {
    let input
    try {
      if (isCrossSite(request)) throw new NamedApiError('forbidden', '请求来源无效', 403)
      if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new NamedApiError('invalid_body', '需要 JSON', 415)
      input = await request.json()
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new NamedApiError('validation_error', '需要 JSON 对象', 400)
    } catch (error) {
      return error instanceof NamedApiError ? json({ ok: false, code: error.code, message: error.message }, error.status || 400) : json({ ok: false, code: 'invalid_body', message: 'JSON 格式错误' }, 400)
    }
    try { return json({ ok: true, ...await speak(request, input) }) } catch (error) { return failJson(error) }
  })
  return { speak, configure }
}
