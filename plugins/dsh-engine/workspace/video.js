/** Video is a workspace business plugin. Runtime supplies only the existing HTTP/tool host. */
import { frameDetector, detectorStatus } from './video/forensics/frame.js'
import { createForensicRuns } from './video/forensics/runs.js'
import { createSpeechModelManager } from './video/speech-models.js'
import { createSpeechSessionHost } from './video/speech-sessions.js'
import { videoConversation } from './video/conversation.js'
import { correctLegalTerms, getProjectTerms } from './video/asr-terms.js'
import { mediaSettings } from './video/media-settings.js'
import { audioTypes, imageTypes } from './video/media-jobs.js'
import { createLedgerHost } from './video/ledger-host.js'
import { createVideoComparison } from './video/forensics/comparison.js'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { nowIso } from './lib/shared.js'
import { withVideoContext, resolveVideoEnvironment } from './video/context.js'
import { extractFrameAt } from './video/main/services/video/videoMedia.js'
import { isSupportedVideoExt, videoMimeTypeOf, MAX_VIDEO_FILE_SIZE_BYTES, formatTimecode } from './video/main/services/video/videoDigest.shared.js'
import { archiveRunToCase, buildVideoRoutes, registerVideoTools, runTaskAttempt, serveBinaryRoute } from './video/service-runner.js'

export const VIDEO_PREFIX = '/api/juscite-workspace/video/'
const idPattern = /^[a-f0-9]{12}$/
class VideoError extends Error { constructor(code, message, status = 400) { super(message); this.code = code; this.status = status } }
const fail = (code, message, status) => { throw new VideoError(code, message, status) }
const json = value => JSON.stringify(value, (_key, item) => item instanceof Map ? Object.fromEntries(item) : item, 2)
const activeStates = new Set(['running', 'cancelling'])
const artifactUrl = (id, key) => '/v1/dsh/plugin-api' + VIDEO_PREFIX + 'artifact?id=' + id + '&key=' + key

function toTaskDto(task) {
  return {
    id: task.id, kind: task.kind || 'video', watchOnly: task.watchOnly === true, fileName: task.fileName,
    status: task.status, createdAt: task.createdAt, updatedAt: task.updatedAt, attempts: task.attempts,
    progress: task.progress, stages: task.stages, options: { ...task.options, asrTerms: undefined },
    counts: task.counts, error: task.error, message: task.message, candidatesAreLegalFacts: false,
    sourceUrl: '/v1/dsh/plugin-api' + VIDEO_PREFIX + 'source?id=' + task.id,
    artifacts: Object.keys(task.artifacts || {}).map(key => ({ key, href: artifactUrl(task.id, key) })),
  }
}

function buildEnvironment(video, authorizeExternal, fetchExternal) {
  const value = resolveVideoEnvironment(video)
  return {
    ok: true, forensics: detectorStatus(), ffmpeg: value.ffmpeg, ocr: value.ocr, layout: value.layout,
    asr: value.asr, vision: value.vision, network: value.network,
    cloud: { status: authorizeExternal && fetchExternal ? 'owner-connected' : 'unavailable', providers: ['aliyun-funasr', 'xfyun-lfasr'], message: '原阿里百炼与讯飞适配已保留；须配置自有凭证并通过现有出站授权，默认不外发' },
    shadowLayout: { status: 'not_run', message: '技术储备原型影子布局对拍模型未安装；不影响OCR、视觉结构或语音转写产物' },
  }
}

async function verifyStereoWav(sourcePath) {
  const { open } = await import('node:fs/promises')
  const handle = await open(sourcePath)
  const header = Buffer.alloc(36)
  try { await handle.read(header, 0, 36, 0) } finally { await handle.close() }
  if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
      header.readUInt16LE(20) !== 1 || header.readUInt16LE(22) !== 2 || header.readUInt32LE(24) !== 16000 || header.readUInt16LE(34) !== 16) {
    fail('video_stereo_invalid', '按声道提示只接受每人独占声道的 16 kHz PCM16 双声道 WAV')
  }
}

function watchMedia(ctx, input) {
  if (typeof input.filePath !== 'string' || !isAbsolute(input.filePath) || !/[.](mp4|m4v|webm|mov|ogv|mp3|wav|ogg|oga|opus|m4a|aac|flac)$/i.test(input.filePath)) {
    fail('video_watch_invalid', '请选择可回放的本机音视频')
  }
  const sourcePath = realpathSync(input.filePath), info = statSync(sourcePath)
  if (!info.isFile() || info.size > MAX_VIDEO_FILE_SIZE_BYTES) fail('video_file_invalid', '媒体不可读取或超过上限')
  const id = randomBytes(6).toString('hex'), stamp = nowIso()
  mkdirSync(ctx.directory(id))
  ctx.write({
    id, owner: 'juscite-workspace-video-v1', fileName: basename(sourcePath), sourcePath,
    sourceSize: info.size, sourceMtimeMs: info.mtimeMs, watchOnly: true, status: 'completed',
    createdAt: stamp, updatedAt: stamp, options: {}, stages: {}, attempts: [], artifacts: {},
    progress: { title: '仅本机播放，未提取' },
  })
  return { job: toTaskDto(ctx.read(id)) }
}

async function validateStartRequest(ctx, input) {
  if (ctx.isClosed()) fail('video_closed', '视频服务已关闭', 503)
  if (ctx.active.size || ctx.detector.busy) fail('video_worker_busy', '另一个视频正在处理，请先等待完成或停止该任务', 409)
  const kind = input?.kind ?? 'video'
  const accepts = path => {
    const ext = extname(path).toLowerCase()
    return kind === 'audio' ? audioTypes[ext] : kind === 'image' ? imageTypes[ext] : kind === 'video' && isSupportedVideoExt(ext)
  }
  if (typeof input?.filePath !== 'string' || !isAbsolute(input.filePath) || !accepts(input.filePath)) fail('video_file_required', '请选择类型匹配的本机文件')
  const sourcePath = realpathSync(input.filePath), info = statSync(sourcePath)
  if (!info.isFile() || info.size > MAX_VIDEO_FILE_SIZE_BYTES) fail('video_file_invalid', '视频不可读取或超过2GB上限')
  if (!accepts(sourcePath) || !info.size) fail('media_type_invalid', '文件为空或实际文件类型不匹配')
  const asrProvider = kind === 'image' ? 'none' : input.asrProvider || 'local-whisper'
  if (kind === 'audio' && asrProvider === 'none') fail('media_type_invalid', '音频任务须选择转写来源')
  if (kind === 'image' && info.size > 12 * 1024 * 1024) fail('media_size_invalid', '单图不能超过 12 MB')
  if (!['local-whisper', 'none', 'aliyun-funasr', 'xfyun-lfasr'].includes(asrProvider)) fail('video_provider_invalid', '语音服务无效')
  const cloud = !['local-whisper', 'none'].includes(asrProvider)
  if (cloud && (!input.allowExternal || !ctx.authorizeExternal || !ctx.fetchExternal)) fail('video_external_not_authorized', '外部转写尚未获得现有出站策略授权；请使用本机转写', 403)
  const stereoSpeakers = input.stereoSpeakers === true
  if (stereoSpeakers && (kind !== 'audio' || asrProvider !== 'local-whisper' || extname(sourcePath).toLowerCase() !== '.wav')) {
    fail('video_stereo_invalid', '仅本机 WAV 转写支持按左右声道标识')
  }
  if (stereoSpeakers) await verifyStereoWav(sourcePath)
  const visualJudge = kind !== 'audio' && input.visualJudge === true
  const reviewId = kind === 'image' && typeof input.reviewId === 'string' ? input.reviewId.trim() : ''
  const allowExternal = (cloud && input.allowExternal === true) || (visualJudge && !!reviewId)
  if (visualJudge && ctx.video.vision?.endpoint && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(ctx.video.vision.endpoint).hostname) && (kind !== 'image' || !reviewId)) {
    fail('vision_review_required', '请先审阅脱敏副本，视频仅支持本机视觉处理', 403)
  }
  return { kind, sourcePath, info, asrProvider, cloud, stereoSpeakers, visualJudge, reviewId, allowExternal }
}

async function startTask(ctx, input, request) {
  if (input?.options?.detect !== undefined) return ctx.forensics.start({ ...input, detect: input.options.detect })
  const v = await validateStartRequest(ctx, input)
  const snapshot = await ctx.media?.snapshot(request, { asrProvider: v.asrProvider, visualJudge: v.visualJudge, allowExternal: v.allowExternal, reviewId: v.reviewId, version: input.version })
  if (v.cloud && !snapshot) fail('media_keychain_required', '缺少配置桥', 403)
  if (ctx.isClosed() || ctx.active.size || ctx.detector.busy) fail('video_worker_busy', '当前有任务执行中', 409)
  const id = randomBytes(6).toString('hex')
  const task = {
    id, kind: v.kind, owner: 'juscite-workspace-video-v1', sourcePath: v.sourcePath, sourceSize: v.info.size, sourceMtimeMs: v.info.mtimeMs,
    fileName: basename(v.sourcePath), createdAt: nowIso(), updatedAt: nowIso(), status: 'pending',
    progress: { phase: v.kind === 'audio' ? 'transcribing' : v.kind === 'image' ? 'ocr' : 'probing', percent: 0 },
    stages: {}, artifacts: {}, attempts: [],
    options: { stereoSpeakers: v.stereoSpeakers, asrProvider: v.asrProvider, visualJudge: v.visualJudge, allowExternal: v.allowExternal, reviewId: v.reviewId, version: snapshot?.version, durationMs: Number.isSafeInteger(input.durationMs) && input.durationMs > 0 ? input.durationMs : undefined },
  }
  if (input.dictateCorrection === true && v.kind !== 'image') {
    const scope = await ctx.materialScope(input.threadId, request.headers, request.signal)
    const detail = await scope.get('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: scope.caseId }))
    const { terms, omitted, bytes } = getProjectTerms(scope.caseId, detail.case, input.asrTerms)
    task.termCase = scope.caseId; task.options.dictateCorrection = true; task.options.asrTerms = terms
    task.termLimits = { omitted, bytes, count: terms.length }
    if (ctx.isClosed() || ctx.active.size || ctx.detector.busy) fail('video_worker_busy', '当前有任务执行中', 409)
  }
  mkdirSync(ctx.directory(id)); ctx.write(task); await runTaskAttempt(ctx, task, snapshot)
  return { job: toTaskDto(ctx.read(id)) }
}

async function retryTask(ctx, id, request) {
  if (ctx.isClosed()) fail('video_closed', '视频服务已关闭', 503)
  if (ctx.active.size || ctx.detector.busy) fail('video_worker_busy', '请先等待当前视频处理完成或停止', 409)
  const task = ctx.read(id)
  if (task.watchOnly) fail('video_watch_only', '仅回放模式不启动提取')
  if (task.status === 'completed' && task.kind === 'audio') return { job: toTaskDto(task) }
  if (task.options.allowExternal && !task.options.version) fail('media_reauthorize', '旧任务须重新选择并授权', 403)
  const snapshot = await ctx.media?.snapshot(request, { ...task.options, testing: false })
  if (ctx.isClosed() || ctx.active.size || ctx.detector.busy) fail('video_worker_busy', '当前有任务执行中', 409)
  ctx.checkSource(task); await runTaskAttempt(ctx, task, snapshot)
  return { job: toTaskDto(ctx.read(id)) }
}

function recoverInterruptedJobs(jobsDir, read, write) {
  for (const entry of readdirSync(jobsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !idPattern.test(entry.name)) continue
    const task = read(entry.name)
    if (!activeStates.has(task.status)) continue
    task.status = 'interrupted'; task.message = '上次进程已中断；已有产物保留，可重试'; task.updatedAt = nowIso()
    const attempt = task.attempts.at(-1)
    if (attempt?.status === 'running') { attempt.status = 'interrupted'; attempt.finishedAt = task.updatedAt }
    write(task)
  }
}

function buildServiceContext({ dataDir, video, authorizeExternal, fetchExternal, media, materialScope }) {
  const root = join(dataDir, 'video'), jobsDir = join(root, 'jobs'), cacheDir = join(root, 'cache'), active = new Map()
  mkdirSync(jobsDir, { recursive: true }); mkdirSync(cacheDir, { recursive: true })
  let closed = false
  const directory = id => { if (!idPattern.test(id || '')) fail('video_job_id_invalid', '视频任务编号无效'); return join(jobsDir, id) }
  const writeAtomic = (path, value) => { writeFileSync(path + '.tmp', json(value), { mode: 0o600 }); renameSync(path + '.tmp', path) }
  const write = task => writeAtomic(join(directory(task.id), 'job.json'), task)
  const read = id => { const path = join(directory(id), 'job.json'); if (!existsSync(path)) fail('video_job_not_found', '找不到视频任务', 404); return JSON.parse(readFileSync(path, 'utf8')) }
  const checkSource = task => { const info = statSync(task.sourcePath); if (!info.isFile() || info.size !== task.sourceSize || info.mtimeMs !== task.sourceMtimeMs) fail('video_source_changed', '源视频已修改或替换，请手动重新选择文件建立新任务', 409); return info }
  const addArtifact = (task, key, name, value) => { writeFileSync(join(directory(task.id), name), typeof value === 'string' ? value : json(value), { mode: 0o600 }); task.artifacts[key] = name }
  const contextFor = task => ({ dataDir, config: video, jobId: task.id, allowExternal: task.options.allowExternal, asrProvider: task.options.asrProvider, authorizeExternal, fetchExternal })
  const corrections = (task, audio) => {
    if (!task.termCase) return {}
    const result = correctLegalTerms(audio.segments || [], task.options.asrTerms)
    return { correctionCandidates: result.candidates, termLimits: { ...task.termLimits, truncated: result.truncated } }
  }
  const isClosed = () => closed
  const setClosed = () => { closed = true }
  const comparison = createVideoComparison({ read, write, directory, checkSource, active, fail, closed: isClosed })
  const forensics = createForensicRuns({ dataDir, video, acceptVideo: isSupportedVideoExt, fail })
  const detector = frameDetector({ read, directory, checkSource, active, fail, closed: isClosed })
  recoverInterruptedJobs(jobsDir, read, write)
  return { dataDir, video, authorizeExternal, fetchExternal, media, materialScope, jobsDir, cacheDir, active, directory, writeAtomic, write, read, checkSource, addArtifact, contextFor, corrections, isClosed, setClosed, comparison, forensics, detector, fail }
}

export function createVideoService({ dataDir, video = {}, authorizeExternal, fetchExternal, media, materialScope } = {}) {
  if (!isAbsolute(dataDir || '')) fail('video_storage_unavailable', '视频存储目录尚未配置', 503)
  const ctx = buildServiceContext({ dataDir, video, authorizeExternal, fetchExternal, media, materialScope })
  const service = {
    comparison: ctx.comparison, forensics: ctx.forensics, detect: ctx.detector.detect,
    environment: () => buildEnvironment(video, authorizeExternal, fetchExternal),
    async verifyScope(input, request) {
      const task = ctx.read(input.id)
      if (!task.termCase) return
      const scope = await materialScope(input.threadId, request.headers, request.signal)
      if (task.termCase !== scope.caseId) fail('video_case_denied', '不是该案任务', 403)
    },
    list: () => ({ jobs: readdirSync(ctx.jobsDir).filter(id => idPattern.test(id)).map(id => toTaskDto(ctx.read(id))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }),
    status: id => ({ job: toTaskDto(ctx.read(id)) }),
    watch: input => watchMedia(ctx, input),
    start: (input, request) => startTask(ctx, input, request),
    retry: (id, request) => retryTask(ctx, id, request),
    async cancel(id) { const op = ctx.active.get(id); if (op) { op.controller.abort(); await op.promise } return service.status(id) },
    artifacts(id) { const task = ctx.read(id); return { job: toTaskDto(task), artifacts: toTaskDto(task).artifacts } },
    artifact(id, key) { const task = ctx.read(id), name = task.artifacts[key]; if (key === 'comparison') ctx.comparison.verified(task); if (!name) fail('video_artifact_not_found', '该产物尚未生成', 404); return { path: join(ctx.directory(id), name), fileName: basename(name), type: extname(name) === '.md' ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8' } },
    source(id) { const task = ctx.read(id), info = ctx.checkSource(task); return { path: task.sourcePath, fileName: task.fileName, type: audioTypes[extname(task.fileName).toLowerCase()] || imageTypes[extname(task.fileName).toLowerCase()] || videoMimeTypeOf(extname(task.fileName)), size: info.size } },
    bindSource(input) { const task = ctx.read(input.id); if (typeof input.filePath !== 'string' || !isAbsolute(input.filePath)) fail('video_source_required', '请手动重新选择原视频'); const path = realpathSync(input.filePath), norm = v => process.platform === 'win32' ? v.toLowerCase() : v; if (norm(path) !== norm(task.sourcePath)) fail('video_source_mismatch', '所选文件不是该任务的原视频；请选择同一路径下的原件', 409); ctx.checkSource(task); return { job: toTaskDto(task) } },
    async frame(id, timeMs) { const task = ctx.read(id); if (task.kind && task.kind !== 'video') fail('video_frame_unsupported', '音频或单图不抽取视频帧'); ctx.checkSource(task); if (!Number.isFinite(timeMs) || timeMs < 0) fail('video_time_invalid', '视频时间无效'); const path = join(ctx.directory(id), 'preview-' + Math.round(timeMs) + '.jpg'); if (!existsSync(path)) await withVideoContext(ctx.contextFor(task), () => extractFrameAt({ filePath: task.sourcePath, outputPath: path, timeMs })); return { path, type: 'image/jpeg', fileName: 'frame-' + formatTimecode(timeMs).replaceAll(':', '-') + '.jpg' } },
    archiveToCase: (input, request) => archiveRunToCase(ctx, input, request),
    async close() { ctx.setClosed(); await ctx.detector.close(); await ctx.forensics.close(); for (const op of ctx.active.values()) op.controller.abort(); await Promise.all([...ctx.active.values()].map(op => op.promise)) },
  }
  return service
}

export function registerVideo(ctx, options) {
  const media = mediaSettings({ ...options, keychain: ctx.keychain })
  const service = createVideoService({ ...options, media })
  service.imageMedia = { owner: media.owner }
  const ledger = createLedgerHost({ dataDir: options.dataDir, videoService: service })
  ctx.effect(() => () => ledger.close())
  const models = createSpeechModelManager(options)
  const sessions = createSpeechSessionHost({ dataDir: options.dataDir, models, onBusy: value => service.ocrMedia?.onBusy?.(value) })
  ctx.effect(() => async () => { await models.close(); await sessions.dispose() })
  const conversation = videoConversation({ service, media, headers: () => ctx.connection.requestHeaders() })
  const routes = buildVideoRoutes({ ctx, options, service, media, ledger, models, sessions, conversation, fail })
  for (const [path, methods, handler] of routes) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: VIDEO_PREFIX + path, methods, requestBody: 'buffered',
      async fetch(request) {
        try {
          if (options.access) await media.owner(request)
          if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) fail('video_origin_rejected', '请求来源无效', 403)
          const result = await handler(request)
          if (path === 'forensics/file') return result
          return Response.json({ ok: true, ...result }, { status: path === 'forensics/start' ? 202 : 200, headers: { 'cache-control': 'no-store' } })
        } catch (error) {
          return Response.json({ ok: false, error: error.code || 'video_operation_failed', message: error.message }, { status: error.status || 400 })
        }
      },
    }))
  }
  for (const path of ['artifact', 'source', 'frame']) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: VIDEO_PREFIX + path, methods: ['GET', 'HEAD'], requestBody: 'buffered',
      fetch: request => serveBinaryRoute({ options, media, service }, path, request),
    }))
  }
  registerVideoTools(ctx, options, service, conversation)
  ctx.effect(() => () => service.close())
  service.ocrMedia = { owner: media.owner, snapshot: media.snapshot }
  return service
}
