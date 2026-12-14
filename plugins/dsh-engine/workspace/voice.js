/**
 * Juscite workspace — 本机语音（口述转写＋本地 Piper 朗读）。
 *
 * A1045（P01-W61）。两条链都只在本机：
 *   - dictation：收本次 WAV（base64），转调现有 video-worker.py 的 asr_worker
 *     （faster-whisper，spawn 参数与现视频转写链一致，见 video/worker-client.js runAsrWorker），
 *     转写作为「可编辑草稿」返回——识别结果不构成法律事实，须经人工核对。
 *   - tts：长文本经 voice/upstream/tts_tool.py 照搬段（原 3584–3799 分块/顺序/合并、
 *     原 3032–3129 Piper 本地合成）由 voice/tts-worker.py 在独立 Python 进程合成，
 *     显式默认本地 Piper（zh_CN-huayan-medium，随包 voice/models 绝对路径，不联网下载）。
 *
 * 唤醒词不做（业主 2026-12-08 定）：本文件没有、也不得出现唤醒动作/模型/开关入口。
 *
 * HTTP API (same-origin, mounted on the DSH web server)：
 *   GET  /api/juscite-workspace/voice/environment
 *   POST /api/juscite-workspace/voice/dictation          { audioBase64 }
 *   GET  /api/juscite-workspace/voice/dictation-status?id=
 *   POST /api/juscite-workspace/voice/dictation-cancel   { id }
 *   POST /api/juscite-workspace/voice/tts                { text }
 *   GET  /api/juscite-workspace/voice/tts-status?id=
 *   POST /api/juscite-workspace/voice/tts-cancel         { id }
 *
 * @module @juscite/dsh-workspace/voice
 */
import { randomBytes, createHash } from 'node:crypto'
import { statSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveVideoEnvironment, withVideoContext } from './video/context.js'
import { runAsrWorker } from './video/worker-client.js'

export const VOICE_PREFIX = '/api/juscite-workspace/voice/'

/** 与 DSH 原目录一致的编排根；模型与上游照搬段随包分发。 */
const VOICE_DIR = dirname(fileURLToPath(new URL('./voice/tts-worker.py', import.meta.url)))
const MODELS_DIR = join(VOICE_DIR, 'models')
const PIPER_VOICE_FILE = 'zh_CN-huayan-medium.onnx'

const MAX_DICTATION_BYTES = 16 * 1024 * 1024
const MAX_TTS_CHARS = 20000

class VoiceError extends Error { constructor(code, message, status = 400) { super(message); this.code = code; this.status = status } }
const fail = (code, message, status) => { throw new VoiceError(code, message, status) }

export function createVoiceService({ dataDir, video = {} } = {}) {
  if (!isAbsolute(dataDir || '')) fail('voice_storage_unavailable', '语音存储目录尚未配置', 503)
  const root = join(dataDir, 'voice'), dictationDir = join(root, 'dictation'), ttsDir = join(root, 'tts')
  mkdirSync(dictationDir, { recursive: true }); mkdirSync(ttsDir, { recursive: true })
  const dictations = new Map(), synthJobs = new Map()
  let closed = false
  const now = () => new Date().toISOString()
  /** 终态后延迟出表：轮询方在观察窗内仍能读到终态（立即删除会和最后一次轮询竞态）。 */
  const releaseSettled = (jobs, id) => { const timer = setTimeout(() => jobs.delete(id), 10_000); timer.unref?.() }
  const dto = job => ({ id: job.id, kind: job.kind, status: job.status, createdAt: job.createdAt, updatedAt: job.updatedAt,
    text: job.text, segments: job.segments, error: job.error, chunkCount: job.chunkCount,
    audioBase64: job.audioBase64, partialFiles: job.partialFiles })

  /** ASR 环境沿现有视频转写链；TTS 引擎状态 = 模型文件在场 + piper 可导入（探测一次缓存）。 */
  let piperProbe
  const probePiper = () => {
    if (piperProbe) return piperProbe
    piperProbe = new Promise(resolve => {
      const pythonExecutable = resolveVideoEnvironment(video).asrPythonExecutable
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
    return piperProbe
  }

  function revision(env) {
    const files=[env.asrPythonExecutable,...['model.bin','config.json','tokenizer.json'].map(name=>env.asrModelPath&&join(env.asrModelPath,name))]
    return createHash('sha256').update(JSON.stringify(files.map(path=>[path,path&&statSync(path,{throwIfNoEntry:false})?.mtimeMs]))).digest('hex')
  }
  const environment = async () => {
    const env = resolveVideoEnvironment(video)
    const modelPresent = existsSync(join(MODELS_DIR, PIPER_VOICE_FILE)) && existsSync(join(MODELS_DIR, PIPER_VOICE_FILE + '.json'))
    const piper = modelPresent ? await probePiper() : { available: false, message: '本机 Piper 中文模型（zh_CN-huayan-medium）缺失；模型随安装包分发，不在首次朗读时下载。' }
    return { ok: true, asr: { ...env.asr, revision:revision(env) },
      tts: { status: piper.available ? 'available' : 'unavailable', provider: 'piper-local', voice: 'zh_CN-huayan-medium', modelPresent, message: piper.available ? '本机 Piper 朗读；模型为随包 zh_CN-huayan-medium 绝对路径，不联网下载。' : piper.message } }
  }

  /** 口述转写：收本次 WAV → 现有 asr_worker → 可编辑草稿。 */
  const startDictation = ({ audioBase64, providerRevision } = {}) => {
    if (closed) fail('voice_closed', '语音服务已关闭', 503)
    if (typeof audioBase64 !== 'string' || audioBase64 === '') fail('voice_audio_required', '缺少本次录音数据')
    const audio = Buffer.from(audioBase64, 'base64')
    if (audio.length === 0 || audio.length > MAX_DICTATION_BYTES) fail('voice_audio_invalid', '录音数据为空或超过本机上限')
    if ([...dictations.values()].some(job => job.status === 'running')) fail('voice_dictation_busy', '已有一条口述转写在进行；请先停止或等待完成', 409)
    const env = resolveVideoEnvironment(video)
    if(providerRevision!=null&&providerRevision!==revision(env))fail('voice_provider_changed','语音配置已变化，请刷新后重新录音。',409)
    if (env.asr.status !== 'available') fail('voice_asr_unavailable', env.asr.message, 503)
    const id = randomBytes(6).toString('hex'), filePath = join(dictationDir, `dictation-${id}.wav`), controller = new AbortController()
    writeFileSync(filePath, audio, { mode: 0o600 })
    const job = { id, kind: 'dictation', status: 'running', createdAt: now(), updatedAt: now(), file: filePath, controller }
    dictations.set(id, job)
    // 复用现 runAsrWorker（spawn 参数与现 transcription 链一致）；上下文带本插件
    // video 配置，使 worker 内的环境解析与本行上方的可用性检查读同一套配置。
    job.promise = withVideoContext({ config: video }, () => runAsrWorker({ filePath, signal: controller.signal })).then(result => {
      if(providerRevision!=null&&providerRevision!==revision(resolveVideoEnvironment(video)))fail('voice_provider_changed','语音配置已变化，请重新录音。',409)
      // 中文草稿按原样拼接（不做自动标点改写）；转写结果须人工核对后才可采用。
      job.text = (result.segments || []).map(segment => segment.text).join('').trim()
      job.segments = result.segments || []
      job.status = 'completed'
    }).catch(error => {
      job.status = controller.signal.aborted ? 'cancelled' : 'failed'
      job.error = error.message
    }).finally(() => {
      job.updatedAt = now()
      releaseSettled(dictations, id) // 终态留 10 秒观察窗后出表；busy 按 running 计
      try { rmSync(job.file, { force: true }) } catch { /* 临时音频清理失败不掩盖转写结果 */ }
    })
    return { ok: true, id, status: job.status }
  }

  const dictationStatus = id => {
    const job = dictations.get(String(id || ''))
    if (!job) fail('voice_job_not_found', '找不到该口述转写；可能已被停止或服务重启', 404)
    return { ok: true, job: dto(job) }
  }

  const cancelDictation = async ({ id } = {}) => {
    const job = dictations.get(String(id || ''))
    if (!job) fail('voice_job_not_found', '找不到该口述转写', 404)
    job.controller.abort()
    await job.promise.catch(() => undefined)
    return { ok: true, job: dto(job) }
  }

  /** 本地朗读：长文分块/顺序/合并走上游照搬段；固定本地 Piper。 */
  const startTts = async ({ text } = {}) => {
    if (closed) fail('voice_closed', '语音服务已关闭', 503)
    if (typeof text !== 'string' || text.trim() === '') fail('voice_text_required', '请提供需要朗读的文本')
    if (text.length > MAX_TTS_CHARS) fail('voice_text_too_long', `朗读文本超过 ${MAX_TTS_CHARS} 字上限`)
    if ([...synthJobs.values()].some(job => job.status === 'running')) fail('voice_tts_busy', '已有一段朗读在合成；请先停止或等待完成', 409)
    const piper = await probePiper()
    if (!piper.available) fail('voice_tts_unavailable', piper.message || '本机 Piper 引擎未就绪', 503)
    const env = resolveVideoEnvironment(video)
    const id = randomBytes(6).toString('hex'), outDir = join(ttsDir, id), output = join(outDir, 'tts.wav')
    mkdirSync(outDir, { recursive: true })
    const job = { id, kind: 'tts', status: 'running', createdAt: now(), updatedAt: now(), outDir, output }
    synthJobs.set(id, job)
    job.controller = new AbortController()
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
        Object.assign(job, value, { updatedAt: now() })
        releaseSettled(synthJobs, job.id) // 终态留 10 秒观察窗后出表；busy 按 running 计
        resolve()
      }
      child.once('close', () => {
        if (signal.aborted) { finish({ status: 'cancelled', partialFiles: listPartial(outDir) }); return }
        let value
        try { value = JSON.parse(lastLine) } catch { value = null }
        if (!value) { finish({ status: 'failed', error: '本机朗读未完成：合成进程无有效返回' }); return }
        if (value.success === true && existsSync(value.file_path)) {
          finish({ status: 'completed', audioBase64: readFileSync(value.file_path).toString('base64'), chunkCount: value.chunk_count, combined: value.combined_chunks !== false, partialFiles: [] })
          try { rmSync(outDir, { recursive: true, force: true }) } catch { /* 产物已读入内存 */ }
        } else finish({ status: 'failed', error: value.error || '本机朗读未完成', chunkCount: value.chunk_count, partialFiles: (value.file_paths || []).map(path => ({ name: path.split(/[\\/]/).at(-1), path })) })
      })
      child.once('error', error => finish({ status: signal.aborted ? 'cancelled' : 'failed', error: error.message }))
      child.stdin.end(JSON.stringify({ action: 'synthesize', text, output_path: output, tts_config: { piper: { voice: join(MODELS_DIR, PIPER_VOICE_FILE), voices_dir: MODELS_DIR, use_cuda: false }, output_dir: outDir } }))
    })
    return { ok: true, id, status: job.status }
  }

  const listPartial = outDir => {
    try { return readdirSync(outDir).filter(name => name.endsWith('.wav')).map(name => ({ name, path: join(outDir, name) })) }
    catch { return [] }
  }

  const ttsStatus = id => {
    const job = synthJobs.get(String(id || ''))
    if (!job) fail('voice_job_not_found', '找不到该朗读任务；可能已被停止或服务重启', 404)
    return { ok: true, job: dto(job) }
  }

  const cancelTts = async ({ id } = {}) => {
    const job = synthJobs.get(String(id || ''))
    if (!job) fail('voice_job_not_found', '找不到该朗读任务', 404)
    job.controller.abort()
    await job.promise
    return { ok: true, job: dto(job) }
  }

  const close = async () => {
    closed = true
    for (const job of [...dictations.values(), ...synthJobs.values()]) {
      job.controller?.abort?.(); job.child?.kill?.()
      await job.promise?.catch(() => undefined)
    }
    dictations.clear(); synthJobs.clear()
  }

  return { environment, startDictation, dictationStatus, cancelDictation, startTts, ttsStatus, cancelTts, close }
}

/** 挂路由：只读叶子 + 取消动作；dispose 时停录音/合成。 */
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
