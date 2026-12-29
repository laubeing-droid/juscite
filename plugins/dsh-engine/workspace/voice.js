/**
 * Juscite workspace — 本机语音（口述转写＋本地 Piper 朗读）。
 * A1045（P01-W61）。两条链都只在本机；唤醒词不做。
 * @module @juscite/dsh-workspace/voice
 */
import { randomBytes, createHash } from 'node:crypto'
import { statSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createReadStream } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveVideoEnvironment, withVideoContext } from './video/context.js'
import { runAsrWorker } from './video/worker-client.js'
import { nowIso } from './lib/shared.js'

export const VOICE_PREFIX = '/api/juscite-workspace/voice/'
const VOICE_DIR = dirname(fileURLToPath(new URL('./voice/tts-worker.py', import.meta.url)))
const MODELS_DIR = join(VOICE_DIR, 'models')
const PIPER_VOICE_FILE = 'zh_CN-huayan-medium.onnx'
const NO_MODEL = '请先在运行时数据目录的 voice/models 中安装中文朗读模型及配套配置。缺失或校验不符时无法朗读，不会自动联网。'

// The optional model lives outside the installation so an upgrade preserves it.
// Keep the source-tree location for existing offline development fixtures.
async function piperModels(state) {
  for (const dir of [state.userModels, MODELS_DIR]) {
    const file = join(dir, PIPER_VOICE_FILE)
    try {
      const stat = statSync(file, { throwIfNoEntry: false })
      if (!stat?.isFile() || stat.size !== 63201294) continue
      if (!readFileSync(file + '.json').equals(readFileSync(join(MODELS_DIR, PIPER_VOICE_FILE + '.json')))) continue
      const key = [file, stat.ino, stat.mtimeMs, stat.ctimeMs].join(':')
      if (key !== state.modelKey) {
        const digest = createHash('sha256')
        for await (const chunk of createReadStream(file)) digest.update(chunk)
        if (digest.digest('hex') !== '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d') continue
        state.modelKey = key
      }
      return dir
    } catch { /* A missing or unreadable local model cannot be used. */ }
  }
}

const MAX_DICTATION_BYTES = 16 * 1024 * 1024
const MAX_TTS_CHARS = 20000

class VoiceError extends Error { constructor(code, message, status = 400) { super(message); this.code = code; this.status = status } }
const fail = (code, message, status) => { throw new VoiceError(code, message, status) }
const releaseSettled = (jobs, id) => { const timer = setTimeout(() => jobs.delete(id), 10_000); timer.unref?.() }
const dto = job => ({ id: job.id, kind: job.kind, status: job.status, createdAt: job.createdAt, updatedAt: job.updatedAt,
  text: job.text, segments: job.segments, error: job.error, chunkCount: job.chunkCount, audioBase64: job.audioBase64, partialFiles: job.partialFiles })
const listPartial = outDir => {
  try { return readdirSync(outDir).filter(name => name.endsWith('.wav')).map(name => ({ name, path: join(outDir, name) })) }
  catch { return [] }
}

function revision(env) {
  const files = [env.asrPythonExecutable, ...['model.bin', 'config.json', 'tokenizer.json'].map(name => env.asrModelPath && join(env.asrModelPath, name))]
  return createHash('sha256').update(JSON.stringify(files.map(p => [p, p && statSync(p, { throwIfNoEntry: false })?.mtimeMs]))).digest('hex')
}

function probePiperOnce(state) {
  if (state.piperProbe) return state.piperProbe
  state.piperProbe = new Promise(resolve => {
    const pythonExecutable = resolveVideoEnvironment(state.video).asrPythonExecutable
    if (!pythonExecutable || !existsSync(pythonExecutable)) { resolve({ available: false, message: '本机 Python 环境未配置（JUSCITE_VIDEO_ASR_PYTHON）；Piper 朗读未就绪。' }); return }
    const child = spawn(pythonExecutable, ['-I', '-B', '-X', 'utf8', join(VOICE_DIR, 'tts-worker.py')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', HF_HUB_OFFLINE: '1' } })
    let line = ''
    const timer = setTimeout(() => child.kill(), 30000)
    createInterface({ input: child.stdout }).on('line', data => { line = data })
    child.once('close', () => {
      clearTimeout(timer)
      try { const value = JSON.parse(line); resolve(value.available === true ? { available: true } : { available: false, message: value.message || '本机 Piper 引擎未就绪。' }) }
      catch { resolve({ available: false, message: '本机 Piper 引擎探测未完成；请检查已配置 Python 环境中的 piper-tts。' }) }
    })
    child.once('error', () => { clearTimeout(timer); resolve({ available: false, message: '本机 Piper 引擎进程无法启动。' }) })
    child.stdin.end(JSON.stringify({ action: 'probe' }))
  })
  return state.piperProbe
}

function startDictationJob(state, { audioBase64, providerRevision } = {}) {
  if (state.closed) fail('voice_closed', '语音服务已关闭', 503)
  if (typeof audioBase64 !== 'string' || audioBase64 === '') fail('voice_audio_required', '缺少本次录音数据')
  const audio = Buffer.from(audioBase64, 'base64')
  if (audio.length === 0 || audio.length > MAX_DICTATION_BYTES) fail('voice_audio_invalid', '录音数据为空或超过本机上限')
  if ([...state.dictations.values()].some(job => job.status === 'running')) fail('voice_dictation_busy', '已有一条口述转写在进行；请先停止或等待完成', 409)
  const env = resolveVideoEnvironment(state.video)
  if (providerRevision != null && providerRevision !== revision(env)) fail('voice_provider_changed', '语音配置已变化，请刷新后重新录音。', 409)
  if (env.asr.status !== 'available') fail('voice_asr_unavailable', env.asr.message, 503)
  const id = randomBytes(6).toString('hex'), filePath = join(state.dictationDir, `dictation-${id}.wav`), controller = new AbortController()
  writeFileSync(filePath, audio, { mode: 0o600 })
  const job = { id, kind: 'dictation', status: 'running', createdAt: nowIso(), updatedAt: nowIso(), file: filePath, controller }
  state.dictations.set(id, job)
  job.promise = withVideoContext({ config: state.video }, () => runAsrWorker({ filePath, signal: controller.signal })).then(result => {
    if (providerRevision != null && providerRevision !== revision(resolveVideoEnvironment(state.video))) fail('voice_provider_changed', '语音配置已变化，请重新录音。', 409)
    job.text = (result.segments || []).map(segment => segment.text).join('').trim()
    job.segments = result.segments || []
    job.status = 'completed'
  }).catch(error => {
    job.status = controller.signal.aborted ? 'cancelled' : 'failed'
    job.error = error.message
  }).finally(() => {
    job.updatedAt = nowIso()
    releaseSettled(state.dictations, id)
    try { rmSync(job.file, { force: true }) } catch { /* ignore */ }
  })
  return { ok: true, id, status: job.status }
}

async function startTtsJob(state, { text } = {}) {
  if (state.closed) fail('voice_closed', '语音服务已关闭', 503)
  if (typeof text !== 'string' || text.trim() === '') fail('voice_text_required', '请提供需要朗读的文本')
  if (text.length > MAX_TTS_CHARS) fail('voice_text_too_long', `朗读文本超过 ${MAX_TTS_CHARS} 字上限`)
  if ([...state.synthJobs.values()].some(job => job.status === 'running')) fail('voice_tts_busy', '已有一段朗读在合成；请先停止或等待完成', 409)
  const models = await piperModels(state)
  if (!models) fail('voice_tts_unavailable', NO_MODEL, 503)
  const piper = await probePiperOnce(state)
  if (!piper.available) fail('voice_tts_unavailable', piper.message || '本机 Piper 引擎未就绪', 503)
  const env = resolveVideoEnvironment(state.video)
  const id = randomBytes(6).toString('hex'), outDir = join(state.ttsDir, id), output = join(outDir, 'tts.wav')
  mkdirSync(outDir, { recursive: true })
  const job = { id, kind: 'tts', status: 'running', createdAt: nowIso(), updatedAt: nowIso(), outDir, output, controller: new AbortController() }
  state.synthJobs.set(id, job)
  const child = spawn(env.asrPythonExecutable, ['-I', '-B', '-X', 'utf8', join(VOICE_DIR, 'tts-worker.py')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', HF_HUB_OFFLINE: '1' } })
  job.child = child
  const signal = job.controller.signal
  signal.addEventListener('abort', () => child.kill(), { once: true })
  job.promise = new Promise(resolve => {
    let lastLine = ''
    createInterface({ input: child.stdout }).on('line', data => { lastLine = data })
    const finish = value => {
      if (job.settled) return
      job.settled = true
      Object.assign(job, value, { updatedAt: nowIso() })
      releaseSettled(state.synthJobs, job.id)
      resolve()
    }
    child.once('close', () => {
      if (signal.aborted) { finish({ status: 'cancelled', partialFiles: listPartial(outDir) }); return }
      let value; try { value = JSON.parse(lastLine) } catch { value = null }
      if (!value) { finish({ status: 'failed', error: '本机朗读未完成：合成进程无有效返回' }); return }
      if (value.success === true && existsSync(value.file_path)) {
        finish({ status: 'completed', audioBase64: readFileSync(value.file_path).toString('base64'), chunkCount: value.chunk_count, combined: value.combined_chunks !== false, partialFiles: [] })
        try { rmSync(outDir, { recursive: true, force: true }) } catch { /* ignore */ }
      } else finish({ status: 'failed', error: value.error || '本机朗读未完成', chunkCount: value.chunk_count, partialFiles: (value.file_paths || []).map(p => ({ name: p.split(/[\\/]/).at(-1), path: p })) })
    })
    child.once('error', error => finish({ status: signal.aborted ? 'cancelled' : 'failed', error: error.message }))
    child.stdin.end(JSON.stringify({ action: 'synthesize', text, output_path: output, tts_config: { piper: { voice: join(models, PIPER_VOICE_FILE), voices_dir: models, use_cuda: false }, output_dir: outDir } }))
  })
  return { ok: true, id, status: job.status }
}

export function createVoiceService({ dataDir, video = {} } = {}) {
  if (!isAbsolute(dataDir || '')) fail('voice_storage_unavailable', '语音存储目录尚未配置', 503)
  const root = join(dataDir, 'voice'), dictationDir = join(root, 'dictation'), ttsDir = join(root, 'tts')
  mkdirSync(dictationDir, { recursive: true }); mkdirSync(ttsDir, { recursive: true })
  const state = { userModels: join(root, 'models'), video, dictationDir, ttsDir, dictations: new Map(), synthJobs: new Map(), closed: false, piperProbe: null }
  const getJob = (map, id, msg) => { const j = map.get(String(id || '')); if (!j) fail('voice_job_not_found', msg, 404); return j }
  return {
    async environment() {
      const env = resolveVideoEnvironment(video)
      const modelPresent = Boolean(await piperModels(state))
      const piper = modelPresent ? await probePiperOnce(state) : { available: false, message: NO_MODEL }
      return { ok: true, asr: { ...env.asr, revision: revision(env) }, tts: { status: piper.available ? 'available' : 'unavailable', provider: 'piper-local', voice: 'zh_CN-huayan-medium', modelPresent, message: piper.available ? '本机 Piper 朗读；使用已核验的中文模型，不联网下载。' : piper.message } }
    },
    startDictation: opts => startDictationJob(state, opts),
    dictationStatus: id => ({ ok: true, job: dto(getJob(state.dictations, id, '找不到该口述转写；可能已被停止或服务重启')) }),
    async cancelDictation({ id } = {}) { const job = getJob(state.dictations, id, '找不到该口述转写'); job.controller.abort(); await job.promise.catch(() => undefined); return { ok: true, job: dto(job) } },
    startTts: opts => startTtsJob(state, opts),
    ttsStatus: id => ({ ok: true, job: dto(getJob(state.synthJobs, id, '找不到该朗读任务；可能已被停止或服务重启')) }),
    async cancelTts({ id } = {}) { const job = getJob(state.synthJobs, id, '找不到该朗读任务'); job.controller.abort(); await job.promise; return { ok: true, job: dto(job) } },
    async close() {
      state.closed = true
      for (const job of [...state.dictations.values(), ...state.synthJobs.values()]) { job.controller?.abort?.(); job.child?.kill?.(); await job.promise?.catch(() => undefined) }
      state.dictations.clear(); state.synthJobs.clear()
    },
  }
}

export function mountVoiceRoutes(ctx, options = {}) {
  const service = createVoiceService(options)
  const routes = [
    ['environment', ['GET', 'HEAD'], () => service.environment()],
    ['dictation', ['POST'], async request => service.startDictation(await request.json())],
    ['dictation-status', ['GET', 'HEAD'], request => service.dictationStatus(new URL(request.url).searchParams.get('id'))],
    ['dictation-cancel', ['POST'], async request => service.cancelDictation(await request.json())],
    ['tts', ['POST'], async request => service.startTts(await request.json())],
    ['tts-status', ['GET', 'HEAD'], request => service.ttsStatus(new URL(request.url).searchParams.get('id'))],
    ['tts-cancel', ['POST'], async request => service.cancelTts(await request.json())],
  ]
  for (const [path, methods, handler] of routes) ctx.effect(() => ctx.connection.fetch.register({ path: VOICE_PREFIX + path, methods, requestBody: 'buffered', async fetch(request) {
    try { return Response.json({ ...(await handler(request)), ok: true }, { headers: { 'cache-control': 'no-store' } }) }
    catch (error) { return Response.json({ ok: false, error: error.code || 'voice_operation_failed', message: error.message }, { status: error.status || 400 }) }
  } }))
  ctx.effect(() => () => service.close())
  return service
}
