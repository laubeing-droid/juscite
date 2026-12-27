import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { officeRuntime } from '../../intake-document.js'
import { nowIso, sha256Hex } from '../../lib/shared.js'

const sha = result => sha256Hex(JSON.stringify(result))
const worker = fileURLToPath(new URL('../video-worker.py', import.meta.url))
const weights = ['general', 'community'].every(name => ['onnx', 'json'].every(ext =>
  existsSync(new URL('./models/' + name + '.' + ext, import.meta.url))))

function analyze(request, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(officeRuntime().python, ['-I', '-B', '-X', 'utf8', worker, 'video_comparison'], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
        OPENCV_FFMPEG_CAPTURE_OPTIONS: 'protocol_whitelist;file',
      },
    })
    const stop = () => child.kill(), timer = setTimeout(stop, 10 * 60 * 1000)
    signal.addEventListener('abort', stop, { once: true })
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', text => { if (output.length + text.length > 2_000_000) stop(); else output += text })
    child.stdin.on('error', stop)
    child.once('error', reject)
    child.once('close', code => {
      signal.removeEventListener('abort', stop); clearTimeout(timer)
      if (code !== 0 || signal.aborted) return reject(new Error('comparison_worker_failed'))
      try { resolve(JSON.parse(output)) } catch (error) { reject(error) }
    })
    child.stdin.end(JSON.stringify(request))
  })
}

function resolveRef(ctx, ref) {
  if (!ref || typeof ref.id !== 'string') ctx.fail('comparison_selection_invalid', '请从已有任务中选择视频')
  const task = ctx.read(ref.id)
  const attempt = task.watchOnly ? null : task.attempts.at(-1)?.number
  if (task.updatedAt !== ref.updatedAt || attempt === undefined || attempt !== ref.attempt) ctx.fail('comparison_stale', '视频提取版本变化，请重新选择原件', 409)
  try { ctx.checkSource(task) } catch { ctx.fail('comparison_stale', '原件已移动或修改，无法复核。请重新建立任务', 409) }
  return { id: task.id, fileName: task.fileName, path: task.sourcePath, updatedAt: task.updatedAt, attempt: ref.attempt }
}

function verifyComparison(ctx, task) {
  const name = task.artifacts.comparison
  if (!name) ctx.fail('comparison_missing', '暂无比对产物', 404)
  let envelope
  try { envelope = JSON.parse(readFileSync(join(ctx.directory(task.id), name), 'utf8')) }
  catch { ctx.fail('comparison_corrupt', '比对产物缺失或损坏', 409) }
  if (!envelope?.result || envelope.result.source?.id !== task.id || sha(envelope.result) !== envelope.sha256 || envelope.sha256 !== task.comparison.lastHash) {
    ctx.fail('comparison_corrupt', '比对产物校验不通过', 409)
  }
  for (const ref of [envelope.result.source, ...envelope.result.comparisons.map(r => r.asset)]) resolveRef(ctx, ref)
  return envelope
}

async function downloadComparison(ctx, id, signal) {
  const envelope = verifyComparison(ctx, ctx.read(id))
  for (const ref of [envelope.result.source, ...envelope.result.comparisons.map(row => row.asset)]) {
    const original = resolveRef(ctx, ref), hash = createHash('sha256')
    try { for await (const chunk of createReadStream(original.path, { signal })) hash.update(chunk) }
    catch { ctx.fail('comparison_stale', '原件读取中断，无法导出', 409) }
    if (hash.digest('hex') !== ref.sha256) ctx.fail('comparison_stale', '视频内容已变化，请重新建立任务', 409)
  }
  if (verifyComparison(ctx, ctx.read(id)).sha256 !== envelope.sha256) ctx.fail('comparison_stale', '比对已更新，请刷新后再导出', 409)
  return Response.json(envelope, { headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment; filename="comparison-' + id + '.json"' } })
}

function getState(ctx, id) {
  const task = ctx.read(id), info = task.comparison
  if (ctx.failedWrites.has(id)) return { status: 'failed', weights, message: '记录保存失败，请核对存储空间后重试' }
  const status = info?.status === 'running' && !ctx.active.get(id)?.comparison ? 'interrupted' : info?.status || 'idle'
  const value = { status, weights, message: info?.message }
  if (task.artifacts.comparison) {
    try { value.envelope = verifyComparison(ctx, task) }
    catch (error) { value.stale = error.status ? error.message : '历史原件失效，无法复核' }
  }
  return value
}

function beginComparison(ctx, input) {
  if (ctx.closed()) ctx.fail('video_closed', '视频服务已关闭', 503)
  if (ctx.active.size) ctx.fail('video_worker_busy', '请等待当前视频任务结束', 409)
  const { source, suspects, samples = 60, includeAi = false } = input || {}
  if (!Array.isArray(suspects) || suspects.length < 1 || suspects.length > 4 || !Number.isInteger(samples) || samples < 6 || samples > 96 || typeof includeAi !== 'boolean') {
    ctx.fail('comparison_selection_invalid', '请选择 1 至 4 个待比对任务，采样上限须为 6 至 96 帧')
  }
  const files = [source, ...suspects].map(r => resolveRef(ctx, r))
  const keys = files.map(file => { const st = statSync(file.path, { bigint: true }); return st.ino ? String(st.dev) + '/' + String(st.ino) : file.path })
  if (new Set(keys).size !== files.length) ctx.fail('comparison_duplicate', '原作与待比对文件不可重复')
  const task = ctx.read(source.id), runId = randomUUID()
  const attempt = { runId, status: 'running', startedAt: nowIso(), lastHash: task.comparison?.lastHash }
  task.comparison = attempt; ctx.write(task); ctx.failedWrites.delete(task.id)
  const operation = { comparison: true, controller: new AbortController() }
  ctx.active.set(task.id, operation)
  const signal = operation.controller.signal
  operation.promise = (async () => {
    try {
      const analysis = await analyze({ source: files[0], suspects: files.slice(1), samples, includeAi }, signal)
      signal.throwIfAborted()
      for (const file of files) resolveRef(ctx, file)
      const result = { ...analysis, runId, createdAt: nowIso(), reviewStatus: 'unverified', lineage: { scope: 'explicit_video_jobs', upstreamAudit: 'unavailable' } }
      const envelope = { result, sha256: sha(result) }, name = 'forensics/' + runId + '.json', target = join(ctx.directory(task.id), name)
      mkdirSync(join(ctx.directory(task.id), 'forensics'), { recursive: true })
      try { writeFileSync(target + '.tmp', JSON.stringify(envelope), { flag: 'wx', mode: 0o600 }); renameSync(target + '.tmp', target) }
      finally { rmSync(target + '.tmp', { force: true }) }
      task.artifacts.comparison = name; attempt.lastHash = envelope.sha256; attempt.status = 'completed'
    } catch (error) {
      attempt.status = signal.aborted ? 'cancelled' : 'failed'
      attempt.message = signal.aborted ? '比对已停止' : error.status ? error.message : '比对未完成，请检查原视频能否解码、本机 OpenCV 和磁盘空间。'
    } finally { ctx.active.delete(task.id); attempt.finishedAt = nowIso(); ctx.write(task) }
  })()
  operation.promise.catch(() => ctx.failedWrites.add(task.id))
  return { status: 'running', runId, weights }
}

export function createVideoComparison({ read, write, active, directory, checkSource, fail, closed }) {
  const ctx = { read, write, active, directory, checkSource, fail, closed, failedWrites: new Set() }
  return {
    verified: task => verifyComparison(ctx, task),
    download: (id, signal) => downloadComparison(ctx, id, signal),
    routes: [
      ['forensics/compare', ['POST'], async request => beginComparison(ctx, await request.json())],
      ['forensics/state', ['GET'], request => getState(ctx, new URL(request.url).searchParams.get('id'))],
    ],
  }
}
