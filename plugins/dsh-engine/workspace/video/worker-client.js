import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { videoContext, resolveVideoEnvironment } from './context.js'

import { locks } from 'node:worker_threads'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { existsSync } from 'node:fs'

export function layoutRecognizer(bytes,{extension='.pdf',signal}={}) {
  return async (pages,requestSignal) => {
    const home=process.env.JUSCITE_LAYOUT_HOME
    if(!home||!isAbsolute(home))throw new Error('layout_not_configured：未配置本机版面识别环境')
    const python=join(home,'venv','Scripts','python.exe')
    if(!existsSync(python))throw new Error('layout_python_missing：未安装独立版面识别环境')
    if(!pages.length)return []
    const stop=AbortSignal.any([signal,requestSignal,AbortSignal.timeout(600000)].filter(Boolean))
    stop.throwIfAborted()
    return locks.request('juscite:ppstructure:gpu0',{signal:stop},async()=>{
      stop.throwIfAborted()
      const dir=await mkdtemp(join(tmpdir(),'juscite-layout-'))
      try {
        const pdf=extension==='.pdf'
        const path=join(dir,pdf?'input.pdf':'input.image')
        await writeFile(path,bytes,{mode:0o600,signal:stop})
        const rows=new Map()
        await new Promise((resolve,reject)=>{
          const child=spawn(python,['-I','-B','-X','utf8',fileURLToPath(new URL('./video-worker.py',import.meta.url)),'layout',home],{
            windowsHide:true,stdio:['pipe','pipe','ignore'],env:{...process.env,PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK:'True',
              PADDLE_PDX_CACHE_HOME:join(home,'pdx'),PADDLE_HOME:join(home,'cache-paddle'),HF_HUB_OFFLINE:'1',
              FLAGS_allocator_strategy:'auto_growth',OMP_NUM_THREADS:'1'}
          })
          const cancel=()=>child.kill()
          let failure
          stop.addEventListener('abort',cancel,{once:true})
          child.once('error',e=>{failure=e})
          child.stdin.once('error',e=>{failure=e})
          createInterface({input:child.stdout}).on('line',line=>{
            try{
              const row=JSON.parse(line)
              if(!row.page&&row.error)throw new Error(row.error)
              if(!pages.includes(row.page)||rows.has(row.page))throw new Error('layout_invalid_response')
              rows.set(row.page,row)
            }catch(e){failure=e;cancel()}
          })
          child.once('close',code=>{
            stop.removeEventListener('abort',cancel)
            if(stop.aborted)return reject(stop.reason)
            if(failure)return reject(failure)
            if(code!==0||rows.size!==pages.length)return reject(new Error('layout_worker_incomplete：版面任务未完整返回'))
            resolve()
          })
          child.stdin.end(JSON.stringify({pages,path,pdf}))
        })
        return pages.map(n=>rows.get(n))
      }finally{await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:150}).catch(()=>{})}
    })
  }
}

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
    if (!this.detectorPython && env.ocr.status !== 'available') throw new Error(env.ocr.message)
    this.state = 'starting'
    this.child = spawn(this.detectorPython || env.pythonExecutable, ['-I', '-B', '-X', 'utf8', fileURLToPath(new URL('./video-worker.py', import.meta.url)), ...(this.detectorPython ? ['detect-frame'] : ['ocr', env.ocrRoot])], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', HF_HUB_OFFLINE: '1', PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: 'True' } })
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
    this.child.stdin.on('error', error => failed(error))
    this.child.on('close', () => failed(new Error(this.failureMessage || '本机 OCR 进程已退出')))
    this.context.signal?.addEventListener('abort', () => { void this.dispose() }, { once: true })
  }
  request(action, input, { signal, timeoutMs = 30000 } = {}) {
    if (signal?.aborted || this.context.signal?.aborted) return Promise.reject(new Error('任务已取消'))
    this.start()
    return new Promise((resolve, reject) => {
      const id = ++this.sequence
      const abort = () => { finish(new Error('任务已取消')); void this.dispose() }
      const timer = setTimeout(() => { const error = new Error(this.detectorPython ? 'DETECT_TIMEOUT' : 'OCR_TIMEOUT'); finish(error); void this.dispose() }, timeoutMs)
      const finish = (error, value) => {
        if (!this.pending.delete(id)) return
        clearTimeout(timer); signal?.removeEventListener('abort', abort)
        if (error) reject(error); else { this.state = 'ready'; resolve(value) }
      }
      this.pending.set(id, { finish }); signal?.addEventListener('abort', abort, { once: true })
      this.child.stdin.write(JSON.stringify({ id, action, ...input }) + '\n', error => { if (error) finish(error) })
    })
  }
  detect(image,engine,python,signal) {
    this.detectorPython=python
    return this.request('detect',{engine,image_base64:image.toString('base64')},{signal,timeoutMs:60000})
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
    const offsets=['A','B'].map(c=>segments.findLast(s=>s.speaker?.startsWith(c))?.endMs||0)
    const child = spawn(env.asrPythonExecutable, ['-I', '-B', '-X', 'utf8', fileURLToPath(new URL('./video-worker.py', import.meta.url)), 'asr', env.asrModelPath, params.filePath, String(startMs),...(context.stereoSpeakers?[JSON.stringify(offsets)]:[])], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' } })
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
      else resolve({ segments:context.stereoSpeakers?segments.sort((a,b)=>a.startMs-b.startMs):segments })
    })
  })
}
