import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { officeRuntime } from '../../intake-document.js'

const sha = result => createHash('sha256').update(JSON.stringify(result)).digest('hex')
const worker = fileURLToPath(new URL('../video-worker.py', import.meta.url))
const weights = ['general', 'community'].every(name => ['onnx', 'json'].every(ext =>
  existsSync(new URL('./models/' + name + '.' + ext, import.meta.url))))

function analyze(request, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(officeRuntime().python, ['-I', '-B', '-X', 'utf8', worker, 'video_comparison'],
      { windowsHide:true, stdio:['pipe','pipe','ignore'], env:{
        ...Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP'].filter(key=>process.env[key]).map(key=>[key,process.env[key]])),
        OPENCV_FFMPEG_CAPTURE_OPTIONS:'protocol_whitelist;file',
      } })
    const stop = () => child.kill()
    const timer = setTimeout(stop, 10 * 60 * 1000)
    signal.addEventListener('abort', stop, { once: true })
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', text => {
      if (output.length + text.length > 2_000_000) stop()
      else output += text
    })
    child.stdin.on('error', stop)
    child.once('error', reject)
    child.once('close', code => {
      signal.removeEventListener('abort', stop)
      clearTimeout(timer)
      if (code !== 0 || signal.aborted) return reject(new Error('comparison_worker_failed'))
      try { resolve(JSON.parse(output)) } catch (error) { reject(error) }
    })
    child.stdin.end(JSON.stringify(request))
  })
}

export function createVideoComparison({read, write, active, directory, checkSource, fail, closed}) {
  const failedWrites = new Set()
  function resolveRef(ref) {
    if (!ref || typeof ref.id !== 'string') fail('comparison_selection_invalid', '请从已有任务中选择视频')
    const task = read(ref.id)
    const attempt = task.watchOnly ? null : task.attempts.at(-1)?.number
    if (task.updatedAt !== ref.updatedAt || attempt === undefined || attempt !== ref.attempt)
      fail('comparison_stale', '视频提取版本变化，请重新选择原件', 409)
    try { checkSource(task) } catch {
      fail('comparison_stale', '原件已移动或修改，无法复核。请重新建立任务', 409)
    }
    return {id:task.id, fileName:task.fileName, path:task.sourcePath, updatedAt:task.updatedAt, attempt:ref.attempt}
  }

  function verified(task) {
    const name = task.artifacts.comparison
    if (!name) fail('comparison_missing','暂无比对产物',404)
    let envelope
    try { envelope = JSON.parse(readFileSync(join(directory(task.id), name), 'utf8')) }
    catch { fail('comparison_corrupt', '比对产物缺失或损坏', 409) }
    if (!envelope?.result || envelope.result.source?.id !== task.id || sha(envelope.result) !== envelope.sha256 ||
        envelope.sha256 !== task.comparison.lastHash) fail('comparison_corrupt', '比对产物校验不通过', 409)
    for (const ref of [envelope.result.source, ...envelope.result.comparisons.map(r=>r.asset)]) resolveRef(ref)
    return envelope
  }

  async function download(id,signal) {
    const envelope = verified(read(id))
    const refs = [envelope.result.source, ...envelope.result.comparisons.map(row=>row.asset)]
    for (const ref of refs) {
      const original = resolveRef(ref), hash = createHash('sha256')
      try {
        for await (const chunk of createReadStream(original.path,{signal})) hash.update(chunk)
      } catch {
        fail('comparison_stale','原件读取中断，无法导出',409)
      }
      if (hash.digest('hex') !== ref.sha256) fail('comparison_stale','视频内容已变化，请重新建立任务',409)
    }
    if (verified(read(id)).sha256 !== envelope.sha256) fail('comparison_stale','比对已更新，请刷新后再导出',409)
    return Response.json(envelope,{headers:{'cache-control':'no-store','x-content-type-options':'nosniff',
      'content-disposition':'attachment; filename="comparison-'+id+'.json"'}})
  }

  function state(id) {
    const task = read(id), info = task.comparison
    if (failedWrites.has(id)) return {status:'failed',weights,message:'记录保存失败，请核对存储空间后重试'}
    const status = info?.status === 'running' && !active.get(id)?.comparison ? 'interrupted' : info?.status || 'idle'
    const value = {status, weights, message:info?.message}
    if (task.artifacts.comparison) {
      try { value.envelope = verified(task) }
      catch (error) { value.stale = error.status ? error.message : '历史原件失效，无法复核' }
    }
    return value
  }

  function begin(input) {
    if (closed()) fail('video_closed','视频服务已关闭',503)
    if (active.size) fail('video_worker_busy','请等待当前视频任务结束',409)
    const {source, suspects, samples=60, includeAi=false} = input || {}
    if (!Array.isArray(suspects) || suspects.length < 1 || suspects.length > 4 ||
        !Number.isInteger(samples) || samples < 6 || samples > 96 || typeof includeAi !== 'boolean')
      fail('comparison_selection_invalid','请选择 1 至 4 个待比对任务，采样上限须为 6 至 96 帧')
    const files = [source,...suspects].map(resolveRef)
    const keys = files.map(file => {
      const stat = statSync(file.path,{bigint:true})
      return stat.ino ? String(stat.dev)+'/'+String(stat.ino) : file.path
    })
    if (new Set(keys).size !== files.length) fail('comparison_duplicate','原作与待比对文件不可重复')
    const task = read(source.id), runId = randomUUID()
    const attempt = {runId, status:'running', startedAt:new Date().toISOString(), lastHash:task.comparison?.lastHash}
    task.comparison = attempt
    write(task)
    failedWrites.delete(task.id)
    const operation = {comparison:true,controller:new AbortController()}
    active.set(task.id, operation)
    const signal = operation.controller.signal
    operation.promise = (async()=>{
      try {
        const analysis = await analyze({source:files[0],suspects:files.slice(1),samples,includeAi},signal)
        signal.throwIfAborted()
        for (const file of files) resolveRef(file)
        const result = {...analysis, runId, createdAt:new Date().toISOString(), reviewStatus:'unverified',
          lineage:{scope:'explicit_video_jobs', upstreamAudit:'unavailable'}}
        const envelope = {result,sha256:sha(result)}
        const name = 'forensics/'+runId+'.json'
        const target = join(directory(task.id),name)
        mkdirSync(join(directory(task.id),'forensics'),{recursive:true})
        try {
          writeFileSync(target+'.tmp', JSON.stringify(envelope), {flag:'wx',mode:0o600})
          renameSync(target+'.tmp', target)
        } finally { rmSync(target+'.tmp',{force:true}) }
        task.artifacts.comparison = name
        attempt.lastHash = envelope.sha256
        attempt.status = 'completed'
      } catch (error) {
        attempt.status = signal.aborted ? 'cancelled' : 'failed'
        attempt.message = signal.aborted ? '比对已停止' : error.status ? error.message :
          '比对未完成，请检查原视频能否解码、本机 OpenCV 和磁盘空间。'
      } finally {
        active.delete(task.id)
        attempt.finishedAt = new Date().toISOString()
        write(task)
      }
    })()
    // Persisting a terminal receipt may itself fail. Never report success for an uncommitted run.
    operation.promise.catch(() => failedWrites.add(task.id))
    return {status:'running',runId,weights}
  }

  return {verified,download,routes:[
    ['forensics/compare',['POST'],async request=>begin(await request.json())],
    ['forensics/state',['GET'],request=>state(new URL(request.url).searchParams.get('id'))],
  ]}
}

