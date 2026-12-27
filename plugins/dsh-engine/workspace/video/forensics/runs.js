import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { unlinkSync, openSync, closeSync, readSync, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { relative, sep, basename, extname, isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { officeRuntime } from '../../intake-document.js'
import { nowIso } from '../../lib/shared.js'
import { resolveVideoEnvironment } from '../context.js'
import { audioTypes, imageTypes } from '../media-jobs.js'

const limits = { audio: 50, image: 20, video: 200 }
const worker = fileURLToPath(new URL('../video-worker.py', import.meta.url))
const idPattern = /^[a-f0-9]{24}$/
const error = code => Object.assign(new Error(code), { code })
const actions = { image: 'aigc-image', video: 'aigc-video', audio: 'audio-forensics' }

function child(exe, args, signal, input, progress) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const processEnv = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP'].map(k => [k, process.env[k]]))
    const proc = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...processEnv, OPENCV_FFMPEG_CAPTURE_OPTIONS: 'protocol_whitelist;file', OPENCV_IO_MAX_IMAGE_PIXELS: '48000000' } })
    const abort = () => proc.kill()
    signal.addEventListener('abort', abort, { once: true })
    let buffer = '', fault, done = false
    proc.on('error', () => { fault = 'forensic_worker_unavailable' })
    proc.stdin.on('error', abort)
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', data => {
      const lines = (buffer + data).split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        if (signal.aborted || fault || !line.trim()) continue
        try {
          const update = JSON.parse(line)
          if (update.error) fault = /^(forensic|model)_[a-z_]+$/.test(update.error) ? update.error : 'forensic_decode_failed'
          else if (update.done) done = true
          else progress(update)
        } catch { fault = 'forensic_progress_failed'; abort() }
      }
    })
    proc.once('close', code => {
      signal.removeEventListener('abort', abort)
      if (fault || code !== 0 || (input && !done)) reject(error(fault || 'forensic_decode_failed'))
      else resolve()
    })
    proc.stdin.end(input ? JSON.stringify(input) : undefined)
  })
}

function digest(path) {
  if (!lstatSync(path).isFile()) throw error('forensic_verify_failed')
  const fd = openSync(path, 'r'), hash = createHash('sha256'), buf = Buffer.allocUnsafe(1024 * 1024)
  try {
    let n
    while ((n = readSync(fd, buf, 0, buf.length, null))) hash.update(buf.subarray(0, n))
    return hash.digest('hex')
  } finally { closeSync(fd) }
}

function snapshot(job) {
  const { runId, createdAt, source, kind, scenario, caseId, sourceIds, revision, artifacts, report } = job
  return JSON.stringify({ runId, createdAt, source, kind, scenario, caseId, sourceIds, revision, artifacts, report })
}

function runDirectory(ctx, id) {
  if (!idPattern.test(id || '')) ctx.fail('forensic_id_invalid', '取证编号无效', 400)
  const dir = join(ctx.root, id)
  if (existsSync(dir) && lstatSync(dir).isSymbolicLink()) ctx.fail('forensic_path_invalid', '任务目录无效', 403)
  return dir
}

function writeJob(ctx, job) {
  const path = join(runDirectory(ctx, job.runId), 'job.json')
  job.updatedAt = nowIso()
  const tmp = path + '.' + randomBytes(6).toString('hex')
  writeFileSync(tmp, JSON.stringify(job), { flag: 'wx', mode: 0o600 })
  renameSync(tmp, path)
}

function readJob(ctx, id) {
  const dir = runDirectory(ctx, id), path = join(dir, 'job.json')
  if (!existsSync(dir)) ctx.fail('forensic_not_found', '任务不存在', 404)
  try {
    if (lstatSync(path).isSymbolicLink()) throw error('forensic_path_invalid')
    const job = JSON.parse(readFileSync(path, 'utf8'))
    if (job.runId !== id || !Object.hasOwn(limits, job.kind) || ![6, 12, 24].includes(job.frames) ||
      !/^original\.[a-z0-9]+$/.test(job.source.file) || !Array.isArray(job.artifacts) ||
      !['running', 'cancelled', 'interrupted', 'completed', 'failed'].includes(job.status) ||
      job.artifacts.some(a => a.derived !== true || !/^(frame-\d+\.jpg|decoded\.wav)$/.test(a.file))) throw error('forensic_record_corrupt')
    return job
  } catch { return { runId: id, status: 'error', error: 'forensic_record_corrupt', artifacts: [] } }
}

function verifyJob(ctx, job, dir) {
  try {
    if (job.status === 'error' || job.source.derived !== false || digest(join(dir, job.source.file)) !== job.source.sha256) throw error('forensic_verify_failed')
    if (job.status === 'completed' && (job.detect || job.report || job.resultDigest || existsSync(join(dir, 'result.json')))) {
      const result = join(dir, 'result.json')
      if (!job.report || job.detect !== actions[job.kind] || digest(result) !== job.resultDigest || readFileSync(result, 'utf8') !== snapshot(job)) throw error('forensic_verify_failed')
      for (const row of job.artifacts) if (digest(join(dir, row.file)) !== row.sha256) throw error('forensic_verify_failed')
    }
  } catch { ctx.fail('forensic_verify_failed', '原件或检测结果缺失、已改变，停止导出', 409) }
}

async function generateExport(ctx, { id, format, note = '' }) {
  const job = readJob(ctx, id), dir = runDirectory(ctx, id)
  if (job.status === 'error') ctx.fail('forensic_verify_failed', '记录损坏', 409)
  if (!job.detect || job.status !== 'completed' || !['pdf', 'zip'].includes(format) || typeof note !== 'string' || note.length > 4000) {
    ctx.fail('forensic_export_invalid', '须有已完成的检测，人工记录限 4000 字', 400)
  }
  if (ctx.closed || ctx.active.has(id) || ctx.active.size >= 2) ctx.fail('forensic_busy', '取证任务正忙', 409)
  verifyJob(ctx, job, dir)
  const temp = randomBytes(12).toString('hex') + '.part', path = join(dir, temp)
  const file = format === 'pdf' ? 'forensic-report.pdf' : 'forensic-bundle.zip'
  const controller = new AbortController(), signal = controller.signal
  const timer = setTimeout(() => controller.abort('timeout'), ctx.video.forensicTimeoutMs ?? 600000)
  const promise = child(officeRuntime().python, ['-I', '-B', '-X', 'utf8', worker, 'forensic_export'], signal,
    { directory: dir, record: job, result: snapshot(job), temp, format, note }).then(() => {
    signal.throwIfAborted()
    const current = readJob(ctx, id)
    verifyJob(ctx, current, dir)
    if (current.resultDigest !== job.resultDigest) ctx.fail('forensic_verify_failed', '导出期间记录发生变化', 409)
    const ref = { file, sha256: digest(path), note, createdAt: nowIso() }
    renameSync(path, join(dir, file))
    job.exports = { ...job.exports, [format]: ref }
    writeJob(ctx, job)
    return { ref }
  }).finally(() => { clearTimeout(timer); ctx.active.delete(id); if (existsSync(path)) unlinkSync(path) })
  ctx.active.set(id, { controller, promise })
  return promise
}

async function runDetectPhase(ctx, job, dir, path, signal) {
  verifyJob(ctx, job, dir)
  for (const row of job.artifacts) row.sha256 = digest(join(dir, row.file))
  let report
  await child(officeRuntime().python, ['-I', '-B', '-X', 'utf8', worker, 'detect'], signal,
    { kind: job.kind, path, faceApplicable: job.faceApplicable, samples: job.artifacts.map(row => ({ ...row, path: join(dir, row.file) })) },
    update => { report = update.report })
  signal.throwIfAborted()
  if (report?.status !== 'completed' || !report.samples?.length || report.calibrated !== false) throw error('model_output_invalid')
  verifyJob(ctx, job, dir)
  for (const row of job.artifacts) if (digest(join(dir, row.file)) !== row.sha256) throw error('forensic_verify_failed')
  const result = join(dir, 'result.json')
  writeFileSync(result + '.part', snapshot({ ...job, report }), { flag: 'wx', mode: 0o600 })
  renameSync(result + '.part', result)
  job.resultDigest = digest(result); job.report = report; job.status = 'completed'
}

async function processRun(ctx, job, operation) {
  const signal = operation.controller.signal
  const timer = setTimeout(() => operation.controller.abort('timeout'), ctx.video.forensicTimeoutMs ?? 600000)
  const dir = runDirectory(ctx, job.runId), path = join(dir, job.source.file)
  try {
    if (job.kind === 'audio') {
      const exe = resolveVideoEnvironment(ctx.video).ffmpegPath
      if (!exe) throw error('forensic_ffmpeg_missing')
      await child(exe, ['-nostdin', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-i', path, '-vn', '-ac', '1', '-ar', '16000', '-t', '1801', join(dir, 'decoded.wav')], signal)
    }
    await child(officeRuntime().python, ['-I', '-B', '-X', 'utf8', worker, 'forensics'], signal,
      { path, kind: job.kind, frames: job.frames }, update => {
        if (update.decoded) job.decoded = update.decoded
        if (update.artifact) job.artifacts.push({ ...update.artifact, source: job.source.href })
        writeJob(ctx, job)
      })
    signal.throwIfAborted()
    if (job.detect) return await runDetectPhase(ctx, job, dir, path, signal)
    if (typeof ctx.video.forensicInference !== 'function') throw error('model_missing')
    const complete = new AbortController()
    let output
    try {
      const abort = once(signal, 'abort', { signal: complete.signal }).then(() => signal.throwIfAborted())
      output = await Promise.race([abort, ctx.video.forensicInference({ kind: job.kind, path, frames: job.frames, signal, samples: job.artifacts.map(row => ({ ...row, path: join(dir, row.file) })) })])
    } finally { complete.abort() }
    signal.throwIfAborted()
    if (!output || output.status !== 'completed' || output.verified !== true || !Array.isArray(output.scores) || output.scores.length !== job.artifacts.length || output.scores.some(v => !Number.isFinite(v) || v < 0 || v > 1)) throw error('model_output_invalid')
    job.scores = output.scores; job.status = 'completed'
  } catch (cause) {
    job.status = signal.aborted ? (ctx.closed ? 'interrupted' : signal.reason === 'timeout' ? 'failed' : 'cancelled') : 'failed'
    job.error = signal.aborted ? 'forensic_' + (signal.reason === 'timeout' ? 'timeout' : job.status) : /^(forensic|model)_[a-z_]+$/.test(cause.code) ? cause.code : 'forensic_worker_failed'
  } finally {
    clearTimeout(timer)
    try { writeJob(ctx, job) } finally { ctx.active.delete(job.runId) }
  }
}

async function startRun(ctx, { kind, filePath, frames = 6, detect, faceApplicable = false, caseId = '', sourceIds = [], revision = '', scenario = '' }) {
  if (ctx.closed || ctx.active.size >= 2) ctx.fail('forensic_busy', '取证任务槽已满', 409)
  if (typeof kind !== 'string' || !Object.hasOwn(limits, kind) || ![6, 12, 24].includes(frames)) ctx.fail('forensic_sample_invalid', '仅支持三种媒体和 6 / 12 / 24 帧', 400)
  if (typeof filePath !== 'string' || !isAbsolute(filePath) || /^[\\/]{2}/.test(filePath) || !existsSync(filePath) || lstatSync(filePath).isSymbolicLink()) ctx.fail('forensic_path_invalid', '请手动选择本机原件', 400)
  const path = realpathSync(filePath), ext = extname(path).toLowerCase(), stat = statSync(path)
  if (!stat.isFile() || !stat.size || !(kind === 'video' ? ctx.acceptVideo(ext) : Object.hasOwn(kind === 'image' ? imageTypes : audioTypes, ext))) ctx.fail('forensic_media_invalid', '原件与媒体类别不符', 400)
  if (stat.size > limits[kind] * 1024 * 1024) ctx.fail('forensic_size_limit', '文件超过 ' + limits[kind] + ' MiB', 413)
  const local = relative(realpathSync(ctx.root), path)
  if (!isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep)) ctx.fail('forensic_derived_rejected', '不得从取证库重新导入派生件', 400)
  if (detect !== undefined) {
    if (detect !== actions[kind] || typeof scenario !== 'string' || typeof caseId !== 'string' || caseId.length > 128 || typeof revision !== 'string' || revision.length > 128 ||
      !Array.isArray(sourceIds) || sourceIds.length > 64 || sourceIds.some(id => typeof id !== 'string' || !id || id.length > 128) ||
      !['', 'video-reuse', 'voice-misuse', 'face-misuse'].includes(scenario)) ctx.fail('forensic_action_invalid', '请核对检测类型与材料编号', 400)
    if ([...ctx.active.values()].some(op => op.detect)) ctx.fail('forensic_busy', '正在运行本机检测', 409)
  }
  const runId = randomBytes(12).toString('hex'), dir = runDirectory(ctx, runId)
  const source = { file: 'original' + ext, name: basename(path), size: stat.size, derived: false, href: '/v1/dsh/plugin-api/api/juscite-workspace/video/forensics/file?id=' + runId }
  const job = { runId, source, kind, frames, status: 'running', createdAt: nowIso(), sampling: 'decoded-frame-index', artifacts: [], legal: 'UNKNOWN' }
  if (detect) Object.assign(job, { detect, caseId, sourceIds, scenario, revision, faceApplicable: faceApplicable === true && scenario === 'face-misuse' })
  const operation = { controller: new AbortController(), detect }
  ctx.active.set(runId, operation)
  try {
    mkdirSync(dir)
    const copy = join(dir, source.file)
    operation.promise = copyFile(path, copy)
    await operation.promise
    const after = statSync(path)
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || statSync(copy).size !== stat.size) throw error('forensic_source_changed')
    if (detect) source.sha256 = digest(copy)
    if (ctx.closed) { job.status = 'interrupted'; job.error = 'forensic_interrupted'; writeJob(ctx, job); throw error(job.error) }
    writeJob(ctx, job)
    operation.promise = processRun(ctx, job, operation)
    return { job: structuredClone(job), runId }
  } catch (cause) { ctx.active.delete(runId); throw cause }
}

function serveFile(ctx, id, index, offset, format) {
  const job = readJob(ctx, id), dir = runDirectory(ctx, id)
  if (format || job.detect || job.report || job.resultDigest || job.status === 'error' || existsSync(join(dir, 'result.json'))) verifyJob(ctx, job, dir)
  if (format && !['pdf', 'zip'].includes(format)) ctx.fail('forensic_export_invalid', '导出格式无效', 400)
  const ref = format ? job.exports?.[format] : index === null ? job.source : Number.isSafeInteger(Number(index)) && job.artifacts[Number(index)]
  if (!ref) ctx.fail('forensic_artifact_missing', '产物不可用', 404)
  if (format) {
    try {
      if (ref.file !== (format === 'pdf' ? 'forensic-report.pdf' : 'forensic-bundle.zip') || digest(join(dir, ref.file)) !== ref.sha256) throw error('forensic_verify_failed')
    } catch { ctx.fail('forensic_verify_failed', '导出文件已改变，停止下载', 409) }
  }
  const path = join(dir, ref.file)
  if (!lstatSync(path).isFile()) ctx.fail('forensic_artifact_missing', '产物不可用', 404)
  if (offset !== null) {
    const start = Number(offset), total = statSync(path).size
    if (!Number.isSafeInteger(start) || start < 0 || start >= total) ctx.fail('forensic_range_invalid', '文件范围无效', 416)
    const fd = openSync(path, 'r')
    try {
      const bytes = Buffer.alloc(Math.min(total - start, 1024 * 1024))
      if (readSync(fd, bytes, 0, bytes.length, start) !== bytes.length) ctx.fail('forensic_source_changed', '文件已改变', 409)
      return Response.json({ ok: true, total, data: bytes.toString('base64') }, { headers: { 'cache-control': 'no-store' } })
    } finally { closeSync(fd) }
  }
  return new Response(Readable.toWeb(createReadStream(path)), { headers: { 'cache-control': 'no-store', 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="' + ref.file + '"' } })
}

export function createForensicRuns({ dataDir, video, acceptVideo, fail }) {
  const root = join(dataDir, 'forensics')
  mkdirSync(root, { recursive: true })
  const ctx = { root, active: new Map(), closed: false, video, acceptVideo, fail }
  const all = () => readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory() && idPattern.test(e.name)).map(e => readJob(ctx, e.name))
  for (const job of all()) if (job.status === 'running') { job.status = 'interrupted'; job.error = 'forensic_interrupted'; writeJob(ctx, job) }
  return {
    start: input => startRun(ctx, input),
    async cancel(id) { const op = ctx.active.get(id); if (op) { op.controller.abort('user'); await op.promise } return { job: readJob(ctx, id) } },
    generate: input => generateExport(ctx, input),
    file: (id, index, offset, format) => serveFile(ctx, id, index, offset, format),
    read: id => readJob(ctx, id),
    list: () => ({ jobs: all().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')) }),
    async close() { ctx.closed = true; for (const op of ctx.active.values()) op.controller.abort('disposed'); await Promise.all([...ctx.active.values()].map(op => op.promise)) },
  }
}
