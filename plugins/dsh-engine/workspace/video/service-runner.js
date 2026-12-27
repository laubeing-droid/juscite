import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { loopback } from '../research.js'
import { nowIso, sha256Hex } from '../lib/shared.js'
import { applyReplacementRules } from './adapters.js'
import { withVideoContext } from './context.js'
import { imageTypes, processAudio, processImage, testVision } from './media-jobs.js'
import { digestVideo } from './main/services/video/videoDigestService.js'
import { formatTimecode } from './main/services/video/videoDigest.shared.js'
import { VIDEO_FRAME_SPAN_MS } from './shared/videoTimecode.shared.js'

async function runAudioTask(ctx, task, audioCache, signal) {
  const digest = await processAudio(task, signal, phase => {
    task.stages.transcribing = phase
    task.progress = { phase: 'transcribing', title: phase === 'uploading' ? '正在上传音频' : phase === 'queued' ? '已提交，取消等待不会撤回计费' : '正在转写音频' }
    ctx.write(task)
  })
  const { audio } = digest
  ctx.addArtifact(task, 'digest', 'digest.json', digest)
  ctx.addArtifact(task, 'report', 'report.md', digest.archiveMarkdown)
  ctx.addArtifact(task, 'candidates', 'candidates.json', {
    ...ctx.corrections(task, audio),
    legalFactsDetermined: false,
    candidates: audio.segments.map((row, i) => ({
      ...row, id: 'audio-' + (i + 1), kind: 'audio_text', timeMs: row.startMs, reviewStatus: 'unverified', source: { jobId: task.id, timeMs: row.startMs },
    })),
  })
  task.stages.transcribing = audio.status
  task.status = audio.status === 'error' ? 'failed' : 'completed'
  if (task.status === 'failed') task.error = audioCache.gaps?.[0]?.reason || 'audio_transcription_failed'
  task.message = audioCache.gaps?.[0]?.detail || (audio.status === 'transcribed' ? '转写草稿已生成，须人工核对' : digest.archiveMarkdown)
  task.progress = { phase: 'done', percent: 100, title: task.message }
}

async function runImageTask(ctx, task, snapshot, workDir, signal) {
  task.stages.ocr = 'running'
  ctx.write(task)
  let sourcePath = task.sourcePath
  if (snapshot?.reviewed) {
    const { fileName, bytes } = snapshot.reviewed
    if (!imageTypes[extname(fileName)] || !bytes.equals(readFileSync(sourcePath))) {
      ctx.fail('review_copy_mismatch', '请选取审阅通过的同一份脱敏图片')
    }
    sourcePath = join(workDir, 'reviewed' + extname(fileName))
    writeFileSync(sourcePath, bytes, { mode: 0o600 })
  }
  const digest = await processImage({ ...task, sourcePath }, signal)
  ctx.addArtifact(task, 'digest', 'digest.json', digest)
  ctx.addArtifact(task, 'report', 'report.md', digest.text || '未识别到可核对文字')
  task.stages = { mode: digest.mode, ocr: digest.mode === 'vision' ? 'skipped' : digest.text ? 'completed' : 'partial', vision: digest.structure.status }
  task.status = digest.text && digest.structure.status !== 'unavailable' ? 'completed' : 'partial'
  task.message = digest.text ? '请逐框核对原件，结构候选不认定身份或方向' : '未识别到可核对文字'
  task.progress = { phase: 'done', percent: 100, title: task.message }
}

function finalizeVideoDigest(ctx, task, digest, audioCache) {
  if (audioCache.gaps?.length) {
    digest.ledger.gaps.push(...audioCache.gaps)
    digest.audio.segments = audioCache.segments
    digest.audio.status = 'error'
    digest.audio.message = audioCache.gaps[0].detail
    digest.archiveMarkdown += '\n\n## 音轨待补\n' + audioCache.gaps.map(g => formatTimecode(g.startMs) + '–' + formatTimecode(g.endMs) + ' ' + g.detail).join('\n')
  }
  ctx.addArtifact(task, 'digest', 'digest.json', digest)
  ctx.addArtifact(task, 'report', 'report.md', digest.archiveMarkdown)
  const caseFields = task.termCase ? { caseId: task.termCase } : {}
  const candidates = [
    ...digest.mergedLines.map((line, i) => ({
      id: 'screen-' + (i + 1), sourceLineId: 'screen-' + (i + 1), ...caseFields, kind: 'screen_text', text: line.text, timeMs: line.timeMs, frameIndex: line.frameIndex,
      source: { jobId: task.id, ...caseFields, fileName: task.fileName, timeMs: line.timeMs, representativeTimeMs: line.frameIndex * VIDEO_FRAME_SPAN_MS },
      reviewStatus: 'unverified', legalFactStatus: 'not_determined',
    })),
    ...(digest.audio.segments || []).map((segment, i) => ({
      id: 'audio-' + (i + 1), sourceLineId: 'audio-' + (i + 1), ...caseFields, kind: 'audio_text', ...segment, timeMs: segment.startMs,
      source: { jobId: task.id, ...caseFields, fileName: task.fileName, timeMs: segment.startMs },
      reviewStatus: 'unverified', legalFactStatus: 'not_determined',
    })),
  ]
  ctx.addArtifact(task, 'candidates', 'candidates.json', { ...ctx.corrections(task, digest.audio), candidates, legalFactsDetermined: false })
  task.counts = {
    frames: digest.frameCount, groups: digest.groupCount, stableScreens: digest.stableScreenCount,
    ocrFailures: digest.ocrFailureCount, ocrCacheHits: digest.ocrCacheHitCount,
    screenLines: digest.mergedLines.length, audioSegments: digest.audio.segments?.length || 0, gaps: digest.ledger.gaps.length,
  }
  task.stages = {
    probing: 'completed', extracting: 'completed', grouping: 'completed',
    ocr: digest.ocrFailureCount ? 'partial' : 'completed',
    vision: task.options.visualJudge ? (digest.ledger.gaps.some(gap => ['vlm_disabled', 'blur_guard', 'vlm_budget'].includes(gap.reason)) ? 'partial' : 'completed') : 'disabled',
    transcribing: digest.audio.status,
  }
  task.status = digest.ocrFailureCount || digest.ledger.gaps.length || ['error', 'not_configured'].includes(digest.audio.status) || !candidates.length ? 'partial' : 'completed'
  task.message = task.status === 'partial' ? '已保留可用产物；未识别或未覆盖部分已列明，请回看原视频或重试。' : '提取已完成；候选须由人对照原视频核验。'
  if (digest.ocrUnavailableReason) task.message = '文字识别未就绪：' + digest.ocrUnavailableReason + '。其他成功阶段已保留，可修复环境后重试。'
  if (audioCache.gaps?.length) { task.error = audioCache.gaps[0].reason; task.message = audioCache.gaps[0].detail }
  task.progress = { phase: 'done', percent: 100, title: task.status === 'partial' ? '部分完成' : '提取完成', detail: task.message }
}

async function runVideoDigestTask(ctx, task, audioCache, workDir, signal) {
  const result = await digestVideo({
    filePath: task.sourcePath, fileName: task.fileName, fileSizeBytes: task.sourceSize, signal,
    visualJudge: task.options.visualJudge, audioTranscription: task.options.asrProvider !== 'none',
    workDir, retainWorkDir: true, tempRootDir: workDir, cacheRootDir: ctx.cacheDir, ocrLanes: 1,
    privacyNotice: task.options.allowExternal
      ? '> Juscite 视频提取候选。仅已明确授权且通过出站策略的步骤可使用外部服务；识别结果须对照原件核验。'
      : '> Juscite 本机视频提取候选：源视频、画面和音轨不外发。识别文字与结构不是法律事实认定，采用前须人工核验。',
    onProgress(progress) {
      task.progress = progress
      task.updatedAt = nowIso()
      const order = ['probing', 'extracting', 'grouping', 'ocr', 'transcribing']
      for (const phase of order.slice(0, order.indexOf(progress.phase))) {
        if (task.stages[phase] === 'running' || !task.stages[phase]) task.stages[phase] = 'completed'
      }
      task.stages[progress.phase] = 'running'
      ctx.write(task)
    },
  })
  if (result.digest && !signal.aborted) {
    finalizeVideoDigest(ctx, task, result.digest, audioCache)
  } else if (result.status === 'cancelled' || signal.aborted) {
    task.status = 'cancelled'
    task.message = '任务已停止，已成功抽帧、识别缓存和语音片段保留，可重试未完成部分。'
    if (result.partial) ctx.addArtifact(task, 'partial', 'partial.json', result.partial)
  } else {
    task.status = 'failed'
    task.error = result.code || 'video_digest_failed'
    task.message = result.message || '视频处理失败，请检查环境后重试'
  }
}

export async function runTaskAttempt(ctx, task, snapshot) {
  const controller = new AbortController(), operation = { controller, promise: null }
  ctx.active.set(task.id, operation)
  task.status = 'running'; task.error = undefined; task.message = undefined; task.updatedAt = nowIso()
  const attempt = { number: task.attempts.length + 1, startedAt: task.updatedAt, status: 'running' }
  delete task.artifacts.digest
  delete task.artifacts.candidates
  task.attempts.push(attempt)
  ctx.write(task)
  const workDir = join(ctx.directory(task.id), 'work')
  mkdirSync(workDir, { recursive: true })
  const audioPath = join(ctx.directory(task.id), 'audio-progress.json')
  const audioCache = existsSync(audioPath) ? JSON.parse(readFileSync(audioPath, 'utf8')) : { completed: false, segments: [] }
  const writeAudio = () => ctx.writeAtomic(audioPath, audioCache)
  const signal = controller.signal
  operation.promise = withVideoContext({
    ...ctx.contextFor(task), ...snapshot, signal, audioCache, isVideo: task.kind === 'video', stereoSpeakers: task.options.stereoSpeakers,
    onAudioSegment(seg) { if (!signal.aborted) { audioCache.segments.push(seg); writeAudio() } },
    onAudioComplete(segs) { if (!signal.aborted) { audioCache.completed = true; delete audioCache.gaps; audioCache.segments = segs; writeAudio() } },
    onAudioProgress(segs, gaps, through) {
      if (signal.aborted) return
      audioCache.segments = segs.concat(audioCache.segments.filter(s => through && s.startMs >= through))
      audioCache.gaps = gaps.concat((audioCache.gaps || []).filter(g => through && g.startMs >= through))
      writeAudio()
    },
    log(level) { if (level === 'error') task.diagnostic = '处理阶段出现错误' },
  }, async () => {
    try {
      await ctx.detector.close()
      ctx.checkSource(task)
      if (task.kind === 'video' && task.options.visualJudge && !snapshot?.reviewed) await testVision(signal)
      signal.throwIfAborted()
      if (task.kind === 'audio') await runAudioTask(ctx, task, audioCache, signal)
      else if (task.kind === 'image') await runImageTask(ctx, task, snapshot, workDir, signal)
      else await runVideoDigestTask(ctx, task, audioCache, workDir, signal)
    } catch (error) {
      task.status = signal.aborted ? 'cancelled' : 'failed'
      task.error = error.code || 'video_worker_failed'
      task.message = signal.aborted
        ? (task.options.allowExternal ? '已停止等待，已提交的云端订单可能仍在处理及计费' : '本机任务已停止')
        : (task.options.allowExternal ? '外部处理未完成，请核对授权或连接' : error.message)
    } finally {
      if (existsSync(join(workDir, 'frames-complete.json'))) { task.stages.extracting = 'completed'; task.artifacts.frames = 'work/frames-complete.json' }
      if (existsSync(audioPath)) task.artifacts.audioProgress = 'audio-progress.json'
      task.updatedAt = nowIso(); attempt.finishedAt = task.updatedAt; attempt.status = task.status; attempt.error = task.error
      ctx.write(task); ctx.active.delete(task.id)
    }
  })
}

function prepareForensicArchive(ctx, id, purpose) {
  const shaOf = p => sha256Hex(readFileSync(p))
  const task = ctx.forensics.read(id)
  if (task.status !== 'completed' && task.status !== 'succeeded') ctx.fail('video_archive_invalid_status', '仅已完成的检测任务可归档为证据', 409)
  const fDir = join(ctx.dataDir, 'forensics', id)
  const sourcePath = join(fDir, task.source.file)
  if (!existsSync(sourcePath)) ctx.fail('forensic_source_missing', '原件缺失，无法归档', 409)
  const sourceSha256 = task.source.sha256
  if (sourceSha256 && shaOf(sourcePath) !== sourceSha256) ctx.fail('forensic_source_changed', '原件已变化，拒绝归档', 409)
  const resultFile = join(fDir, 'result.json')
  let resultSha256
  if (existsSync(resultFile)) {
    resultSha256 = shaOf(resultFile)
    if (task.resultDigest && resultSha256 !== task.resultDigest) ctx.fail('forensic_result_changed', '检测结果产物已变化，拒绝归档', 409)
  } else if (task.resultDigest) {
    ctx.fail('forensic_result_missing', '检测结果产物缺失，拒绝归档', 409)
  } else {
    resultSha256 = sourceSha256 || shaOf(sourcePath)
  }
  return { task, isForensic: true, sourcePath, sourceSha256, resultSha256, summary: purpose || `视频取证检测 ${id}` }
}

function prepareVideoArchive(ctx, id, purpose) {
  const shaOf = p => sha256Hex(readFileSync(p))
  const task = ctx.read(id)
  if (task.status !== 'completed' && task.status !== 'succeeded') ctx.fail('video_archive_invalid_status', '仅已完成的视频任务可归档为证据', 409)
  if (!existsSync(task.sourcePath)) ctx.fail('video_source_changed', '原件已缺失，拒绝归档', 409)
  const info = statSync(task.sourcePath)
  if (info.size !== task.sourceSize || info.mtimeMs !== task.sourceMtimeMs) ctx.fail('video_source_changed', '原件已变化，拒绝归档', 409)
  const sourceSha256 = shaOf(task.sourcePath)
  const digestName = task.artifacts?.digest || task.artifacts?.report
  const digestPath = digestName ? join(ctx.directory(id), digestName) : ''
  const resultSha256 = digestPath && existsSync(digestPath) ? shaOf(digestPath) : sourceSha256
  return { task, isForensic: false, sourcePath: task.sourcePath, sourceSha256, resultSha256, summary: purpose || `视频检测归档 ${task.fileName}` }
}

export async function archiveRunToCase(ctx, input, request) {
  const id = String(input?.id ?? input?.runId ?? '').trim()
  const caseId = String(input?.caseId ?? '').trim()
  if (!id) ctx.fail('video_archive_id_required', '请指定要归档的任务编号', 400)
  if (!caseId) ctx.fail('video_archive_case_required', '请指定要归档的案件编号', 400)
  const purpose = typeof input?.purpose === 'string' ? input.purpose.trim() : ''
  const info = /^[a-f0-9]{24}$/.test(id) ? prepareForensicArchive(ctx, id, purpose) : prepareVideoArchive(ctx, id, purpose)
  const archivePayload = {
    caseId, runId: id, resultSha256: info.resultSha256, sourcePath: info.sourcePath,
    sourceSha256: info.sourceSha256, summary: info.summary, purpose,
    name: `取证归档 · ${info.task.source?.name || info.task.fileName || id}`,
  }
  const archived = typeof input?.archiveHandler === 'function'
    ? await input.archiveHandler(archivePayload)
    : await loopback('/v1/dsh/plugin-api/api/juscite-cases/evidence/archive-run', {
        method: 'POST', body: archivePayload,
        requestHeaders: request ? new Headers(request.headers) : undefined, signal: request?.signal,
      })
  const status = archived.status || 'pending_review'
  const reviewStatus = archived.reviewStatus || status
  if (!info.isForensic) {
    info.task.archived = { caseId, evId: archived.evId, status, reviewStatus, resultSha256: info.resultSha256, updatedAt: nowIso() }
    ctx.write(info.task)
  }
  return { evId: archived.evId, id: archived.evId, caseId, runId: id, status, reviewStatus, deduplicated: archived.deduplicated === true, resultSha256: info.resultSha256 }
}

async function handleCorrectTranscript(ctx, service, request, fail) {
  const { id, assetId, expectedRevision } = await request.json()
  const raw = JSON.parse(readFileSync(service.artifact(id, 'digest').path, 'utf8')).audio?.segments
  if (!raw?.length) fail('video_transcript_missing', '没有已完成的语音转写')
  const asset = await loopback('/v1/dsh/plugin-api/api/juscite-skills/assets/prepare-role-turn', {
    method: 'POST', body: { assetId }, requestHeaders: new Headers(ctx.connection.requestHeaders?.() ?? request.headers), signal: request.signal,
  })
  if (asset?.revision !== expectedRevision) fail('asset_revision_conflict', '纠词方法已更新，请重选预览', 409)
  if (!asset?.replacementRules?.length || asset.replacementRules.some(r => !r.find)) fail('video_rules_missing', '请选择有纠词规则的提示词')
  const corrected = raw.map(segment => ({ ...segment, text: applyReplacementRules(segment.text, asset.replacementRules).corrected }))
  return { id, assetId, sourceVersion: asset.revision, raw, corrected, reviewStatus: 'unverified' }
}

export function buildVideoRoutes({ ctx, options, service, media, ledger, models, sessions, conversation, fail }) {
  const speechOwner = async request => (await media.owner(request)) || 'local-owner'
  return [
    ...ledger.routes, ...conversation.routes, ...media.routes, ...service.comparison.routes,
    ['speech-models', ['GET', 'POST'], async req => req.method === 'GET' ? models.inspect(req.signal) : models.start(await req.json(), sessions.cancel)],
    ['speech/open', ['POST'], async req => sessions.open(await speechOwner(req))],
    ['speech/chunk', ['POST'], async req => sessions.chunk(await req.json(), await speechOwner(req))],
    ['speech/close', ['POST'], async req => sessions.close(await req.json(), await speechOwner(req))],
    ['speech/events', ['GET'], async req => sessions.events(Object.fromEntries(new URL(req.url).searchParams), await speechOwner(req))],
    ['detect', ['POST'], async req => { const input = await req.json(); await service.verifyScope(input, req); return service.detect(input, req.signal) }],
    ['forensics/start', ['POST'], async req => service.forensics.start(await req.json())],
    ['forensics/jobs', ['GET'], () => service.forensics.list()],
    ['forensics/status', ['GET'], req => ({ job: service.forensics.read(new URL(req.url).searchParams.get('id')) })],
    ['forensics/cancel', ['POST'], async req => service.forensics.cancel((await req.json()).id)],
    ['archive-to-case', ['POST'], async req => service.archiveToCase(await req.json(), req)],
    ['forensics/export', ['POST'], async req => service.forensics.generate(await req.json())],
    ['forensics/file', ['GET'], req => { const q = new URL(req.url).searchParams; return service.forensics.file(q.get('id'), q.get('index'), q.get('offset'), q.get('format')) }],
    ['vision/test', ['POST'], async req => {
      const { allowExternal } = await req.json()
      if (!options.video?.vision?.endpoint || !options.video.vision.model) fail('video_vision_disabled', '视觉模型尚未启用，请使用本机 OCR', 503)
      const snapshot = await media.snapshot(req, { visualJudge: true, allowExternal, testing: true })
      return withVideoContext({ ...snapshot, config: options.video, authorizeExternal: options.authorizeExternal, fetchExternal: options.fetchExternal, allowExternal },
        async () => ({ status: await testVision(req.signal, true) }))
    }],
    ['watch', ['POST'], async req => service.watch(await req.json())],
    ['environment', ['GET', 'HEAD'], () => service.environment()],
    ['jobs', ['GET', 'HEAD'], () => service.list()],
    ['start', ['POST'], async req => service.start(await req.json(), req)],
    ['status', ['GET', 'HEAD'], req => service.status(new URL(req.url).searchParams.get('id'))],
    ['cancel', ['POST'], async req => service.cancel((await req.json()).id)],
    ['retry', ['POST'], async req => { const input = await req.json(); await service.verifyScope(input, req); return service.retry(input.id, req) }],
    ['correct-transcript', ['POST'], req => handleCorrectTranscript(ctx, service, req, fail)],
    ['bind-source', ['POST'], async req => service.bindSource(await req.json())],
    ['frame-data', ['GET', 'HEAD'], async req => { const url = new URL(req.url), file = await service.frame(url.searchParams.get('id'), Number(url.searchParams.get('timeMs'))); return { contentBase64: readFileSync(file.path).toString('base64'), mimeType: file.type, fileName: file.fileName } }],
    ['artifacts', ['GET', 'HEAD'], req => service.artifacts(new URL(req.url).searchParams.get('id'))],
  ]
}

export async function serveBinaryRoute({ options, media, service }, path, request) {
  try {
    if (options.access) await media.owner(request)
    const url = new URL(request.url), id = url.searchParams.get('id'), key = url.searchParams.get('key')
    if (path === 'artifact' && key === 'candidates') await service.verifyScope({ id, threadId: url.searchParams.get('threadId') }, request)
    if (path === 'artifact' && key === 'comparison') return await service.comparison.download(id, request.signal)
    const file = path === 'source' ? service.source(id) : path === 'frame' ? await service.frame(id, Number(url.searchParams.get('timeMs'))) : service.artifact(id, key)
    const headers = { 'content-type': file.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, size = file.size ?? statSync(file.path).size
    if (path === 'source') {
      headers['accept-ranges'] = 'bytes'
      const range = request.headers.get('range')
      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range)
        if (!match) return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + size } })
        const start = Number(match[1]), end = match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
        if (start >= size || end < start) return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + size } })
        return new Response(request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file.path, { start, end })), { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } })
      }
    }
    return new Response(request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file.path)), {
      headers: { ...headers, 'content-length': String(size), ...(path === 'artifact' ? { 'content-disposition': `attachment; filename="${basename(file.fileName)}"` } : {}) },
    })
  } catch (error) {
    return Response.json({ ok: false, error: error.code || 'video_artifact_failed', message: error.message }, { status: error.status || 400 })
  }
}

export function registerVideoTools(ctx, options, service, conversation) {
  if (!options.defineTool) return
  for (const action of ['jobs', 'status', 'cancel']) {
    ctx.tools.register(options.defineTool({
      name: 'workspace_video_' + action,
      description: '查询或停止用户已手动创建的本机视频提取任务。默认只返进度和产物编号。status 可在用户确认的同一侧会话凭 id、attempt、revision、offset 续读档案；提取候选不构成法律事实。',
      policy: 'on-request',
      parameters: action === 'jobs' ? {} : { id: { type: 'string', required: true }, ...(action === 'status' ? { attempt: { type: 'number' }, revision: { type: 'string' }, offset: { type: 'number' } } : {}) },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      async execute(args, exec) {
        if (action === 'status' && args.offset !== undefined) return conversation.read(args, exec)
        const result = action === 'jobs' ? service.list() : action === 'cancel' ? await service.cancel(args.id) : service.status(args.id)
        const project = job => ({ id: job.id, status: job.status, progress: job.progress, stages: job.stages, counts: job.counts, artifacts: job.artifacts.map(item => item.key), candidatesAreLegalFacts: false })
        return result.jobs ? { jobs: result.jobs.map(project) } : { job: project(result.job) }
      },
      presentCall: () => ({ card: 'generic', title: '本机视频提取', kind: 'other' }),
    }))
  }
}
