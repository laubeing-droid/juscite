import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { videoContext, resolveVideoEnvironment } from './context.js'

/** JSON-lines transport around existing local engines; recognition stays in their own packages. */
export class LocalOcrClient {
  constructor() { this.context = videoContext(); this.pending = new Map(); this.sequence = 0; this.state = 'idle' }
  getStatus() { return { status: this.state, degradedCapabilities: this.state === 'failed' ? ['ocr'] : [] } }
  async initialize() { return this.warmupOcrSession() }
  async warmupOcrSession() {
    if (this.warmup) return this.warmup
    this.warmup = this.request('warmup', {}, { timeoutMs: 180000 })
    return this.warmup
  }
  start() {
    if (this.child) return
    const env = resolveVideoEnvironment(this.context.config)
    if (env.ocr.status !== 'available') throw new Error(env.ocr.message)
    this.state = 'starting'
    this.child = spawn(env.pythonExecutable, ['-I', '-B', '-X', 'utf8', fileURLToPath(new URL('./video-worker.py', import.meta.url)), 'ocr', env.ocrRoot], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', HF_HUB_OFFLINE: '1', PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: 'True' } })
    this.closed = new Promise(resolve => this.child.once('close', resolve))
    createInterface({ input: this.child.stdout }).on('line', line => {
      let response
      try { response = JSON.parse(line) } catch { return }
      if (response.error) { this.failureMessage = response.error; return }
      const item = this.pending.get(response.id)
      if (!item) return
      response.ok ? item.finish(null, response.result) : item.finish(new Error(response.message || '本机 OCR 识别失败'))
    })
    const failed = error => {
      this.state = 'failed'
      for (const item of [...this.pending.values()]) item.finish(error)
    }
    this.child.on('error', error => failed(error))
    this.child.on('close', () => failed(new Error(this.failureMessage || '本机 OCR 进程已退出')))
    this.context.signal?.addEventListener('abort', () => { void this.dispose() }, { once: true })
  }
  request(action, input, { signal, timeoutMs = 30000 } = {}) {
    if (signal?.aborted || this.context.signal?.aborted) return Promise.reject(new Error('任务已取消'))
    this.start()
    return new Promise((resolve, reject) => {
      const id = ++this.sequence
      const abort = () => { finish(new Error('任务已取消')); void this.dispose() }
      const timer = setTimeout(() => { const error = new Error('OCR_TIMEOUT'); finish(error); void this.dispose() }, timeoutMs)
      const finish = (error, value) => {
        if (!this.pending.delete(id)) return
        clearTimeout(timer); signal?.removeEventListener('abort', abort)
        if (error) reject(error); else { this.state = 'ready'; resolve(value) }
      }
      this.pending.set(id, { finish }); signal?.addEventListener('abort', abort, { once: true })
      this.child.stdin.write(JSON.stringify({ id, action, ...input }) + '\n', error => { if (error) finish(error) })
    })
  }
  recognize(framePath, options) { return this.request('recognize', { path: framePath }, options) }
  async dispose() {
    if (!this.child || this.disposing) return this.disposing
    this.disposing = (async () => { this.child.kill(); await this.closed; this.state = 'failed' })()
    return this.disposing
  }
}

export function runAsrWorker(params) {
  const context = videoContext(), env = resolveVideoEnvironment(context.config)
  params.onPhase?.('transcribing')
  return new Promise((resolve, reject) => {
    if (params.signal?.aborted) { reject(new Error('任务已取消')); return }
    const segments = [...(context.audioCache?.segments || [])]
    const startMs = segments.at(-1)?.endMs || 0
    const child = spawn(env.asrPythonExecutable, ['-I', '-B', '-X', 'utf8', fileURLToPath(new URL('./video-worker.py', import.meta.url)), 'asr', env.asrModelPath, params.filePath, String(startMs)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' } })
    let failure, completed = false
    const abort = () => child.kill()
    params.signal?.addEventListener('abort', abort, { once: true })
    createInterface({ input: child.stdout }).on('line', line => {
      let event
      try { event = JSON.parse(line) } catch { return }
      if (event.segment) { segments.push(event.segment); context.onAudioSegment?.(event.segment); params.onPhase?.('transcribing') }
      if (event.done) completed = true
      if (event.error) failure = event.error
    })
    child.once('error', error => { failure = error.message })
    child.once('close', code => {
      params.signal?.removeEventListener('abort', abort)
      if (params.signal?.aborted) reject(new Error('任务已取消'))
      else if (code !== 0 || !completed) reject(new Error(failure || '本机转写未完成；已保留成功片段，可重试'))
      else resolve({ segments })
    })
  })
}
