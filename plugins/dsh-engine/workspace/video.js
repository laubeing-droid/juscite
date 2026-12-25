/** Video is a workspace business plugin. Runtime supplies only the existing HTTP/tool host. */
import {frameDetector,detectorStatus} from './video/forensics/frame.js'
import {createForensicRuns} from './video/forensics/runs.js'
import {createSpeechModelManager} from './video/speech-models.js'
import {createSpeechSessionHost} from './video/speech-sessions.js'
import {videoConversation} from './video/conversation.js'
import {correctLegalTerms,getProjectTerms} from './video/asr-terms.js'
import {mediaSettings} from './video/media-settings.js'
import {audioTypes,imageTypes,processAudio,processImage,testVision} from './video/media-jobs.js'
import { createLedgerHost } from './video/ledger-host.js'
import { createVideoComparison } from './video/forensics/comparison.js'
import { applyReplacementRules } from './video/adapters.js'
import { loopback } from './research.js'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import { withVideoContext, resolveVideoEnvironment } from './video/context.js'
import { digestVideo } from './video/main/services/video/videoDigestService.js'
import { extractFrameAt } from './video/main/services/video/videoMedia.js'
import { isSupportedVideoExt, videoMimeTypeOf, MAX_VIDEO_FILE_SIZE_BYTES, formatTimecode } from './video/main/services/video/videoDigest.shared.js'
import { VIDEO_FRAME_SPAN_MS } from './video/shared/videoTimecode.shared.js'

export const VIDEO_PREFIX = '/api/juscite-workspace/video/'
const idPattern = /^[a-f0-9]{12}$/
class VideoError extends Error { constructor(code, message, status = 400) { super(message); this.code = code; this.status = status } }
const fail = (code, message, status) => { throw new VideoError(code, message, status) }
const now = () => new Date().toISOString()
const json = value => JSON.stringify(value, (_key, item) => item instanceof Map ? Object.fromEntries(item) : item, 2)
const activeStates = new Set(['running', 'cancelling'])

export function createVideoService({ dataDir, video = {}, authorizeExternal, fetchExternal, media, materialScope } = {}) {
  if (!isAbsolute(dataDir || '')) fail('video_storage_unavailable', '视频存储目录尚未配置', 503)
  const root = join(dataDir, 'video'), jobsDir = join(root, 'jobs'), cacheDir = join(root, 'cache'), active = new Map()
  mkdirSync(jobsDir, { recursive: true }); mkdirSync(cacheDir, { recursive: true })
  let closed = false
  const directory = id => { if (!idPattern.test(id || '')) fail('video_job_id_invalid', '视频任务编号无效'); return join(jobsDir, id) }
  const write = task => { const path = join(directory(task.id), 'job.json'); writeFileSync(path + '.tmp', json(task), { mode: 0o600 }); renameSync(path + '.tmp', path) }
  const read = id => { const path = join(directory(id), 'job.json'); if (!existsSync(path)) fail('video_job_not_found', '找不到视频任务', 404); return JSON.parse(readFileSync(path, 'utf8')) }
  const artifactUrl = (id, key) => '/v1/dsh/plugin-api' + VIDEO_PREFIX + 'artifact?id=' + id + '&key=' + key
  const dto = task => ({ id: task.id, kind:task.kind||'video', watchOnly:task.watchOnly===true, fileName: task.fileName, status: task.status, createdAt: task.createdAt, updatedAt: task.updatedAt, attempts: task.attempts, progress: task.progress, stages: task.stages, options: { ...task.options, asrTerms:undefined }, counts: task.counts, error: task.error, message: task.message, candidatesAreLegalFacts: false, sourceUrl: '/v1/dsh/plugin-api' + VIDEO_PREFIX + 'source?id=' + task.id, artifacts: Object.keys(task.artifacts || {}).map(key => ({ key, href: artifactUrl(task.id, key) })) })
  const environment = () => {
    const value = resolveVideoEnvironment(video)
    return { ok: true, forensics:detectorStatus(), ffmpeg: value.ffmpeg, ocr: value.ocr, layout: value.layout, asr: value.asr, vision: value.vision, network: value.network, cloud: { status: authorizeExternal && fetchExternal ? 'owner-connected' : 'unavailable', providers: ['aliyun-funasr', 'xfyun-lfasr'], message: '原阿里百炼与讯飞适配已保留；须配置自有凭证并通过现有出站授权，默认不外发' }, shadowLayout: { status: 'not_run', message: '技术储备原型影子布局对拍模型未安装；不影响OCR、视觉结构或语音转写产物' } }
  }
  const checkSource = task => { const info = statSync(task.sourcePath); if (!info.isFile() || info.size !== task.sourceSize || info.mtimeMs !== task.sourceMtimeMs) fail('video_source_changed', '源视频已修改或替换，请手动重新选择文件建立新任务', 409); return info }
  const addArtifact = (task, key, name, value) => { writeFileSync(join(directory(task.id), name), typeof value === 'string' ? value : json(value), { mode: 0o600 }); task.artifacts[key] = name }
  const contextFor = task => ({ dataDir, config: video, jobId: task.id, allowExternal: task.options.allowExternal, asrProvider: task.options.asrProvider, authorizeExternal, fetchExternal })
  async function verifyScope(input,request){
    const task=read(input.id)
    if(!task.termCase)return
    const scope=await materialScope(input.threadId,request.headers,request.signal)
    if(task.termCase!==scope.caseId)fail('video_case_denied','不是该案任务',403)
  }
  function corrections(task,audio){
    if(!task.termCase)return {}
    const result=correctLegalTerms(audio.segments||[],task.options.asrTerms)
    return {correctionCandidates:result.candidates,termLimits:{...task.termLimits,truncated:result.truncated}}
  }
  async function run(task,snapshot) {
    const controller = new AbortController(), operation = { controller, promise: null }
    active.set(task.id, operation)
    task.status = 'running'; task.error = undefined; task.message = undefined; task.updatedAt = now()
    const attempt = { number: task.attempts.length + 1, startedAt: task.updatedAt, status: 'running' }
    delete task.artifacts.digest
    delete task.artifacts.candidates
    task.attempts.push(attempt); write(task)
    const workDir = join(directory(task.id), 'work'); mkdirSync(workDir, { recursive: true })
    const audioPath = join(directory(task.id), 'audio-progress.json')
    const audioCache = existsSync(audioPath) ? JSON.parse(readFileSync(audioPath, 'utf8')) : { completed: false, segments: [] }
    const writeAudio = () => { writeFileSync(audioPath + '.tmp', json(audioCache), { mode: 0o600 }); renameSync(audioPath + '.tmp', audioPath) }
    // A new run replaces only failed outputs; source, completed extraction and per-frame cache remain.
    operation.promise = withVideoContext({ ...contextFor(task), ...snapshot, signal: controller.signal, audioCache, isVideo:task.kind==='video',stereoSpeakers:task.options.stereoSpeakers,
      onAudioSegment(segment) { if(controller.signal.aborted)return; audioCache.segments.push(segment); writeAudio() },
      onAudioComplete(segments) { if(controller.signal.aborted)return; audioCache.completed = true; delete audioCache.gaps; audioCache.segments = segments; writeAudio() },
      onAudioProgress(segments,gaps,through){
        if(controller.signal.aborted)return
        audioCache.segments=segments.concat(audioCache.segments.filter(s=>through&&s.startMs>=through))
        audioCache.gaps=gaps.concat((audioCache.gaps||[]).filter(g=>through&&g.startMs>=through))
        writeAudio()
      },
      log(level) { if (level === 'error') task.diagnostic = '处理阶段出现错误' },
    }, async () => {
      try {
        await detector.close()
        checkSource(task)
        const signal=controller.signal
        if(task.kind==='video'&&task.options.visualJudge&&!snapshot?.reviewed)await testVision(signal)
        signal.throwIfAborted()
        if(task.kind==='audio'){
          const digest=await processAudio(task,signal,phase=>{
            task.stages.transcribing=phase
            task.progress={phase:'transcribing',title:phase==='uploading'?'正在上传音频':phase==='queued'?'已提交，取消等待不会撤回计费':'正在转写音频'}
            write(task)
          })
          const {audio}=digest
          addArtifact(task,'digest','digest.json',digest)
          addArtifact(task,'report','report.md',digest.archiveMarkdown)
          addArtifact(task,'candidates','candidates.json',{...corrections(task,audio),legalFactsDetermined:false,candidates:audio.segments.map((row,i)=>({
            ...row,id:'audio-'+(i+1),kind:'audio_text',timeMs:row.startMs,reviewStatus:'unverified',source:{jobId:task.id,timeMs:row.startMs}
          }))})
          task.stages.transcribing=audio.status
          task.status=audio.status==='error'?'failed':'completed'
          if(task.status==='failed')task.error=audioCache.gaps?.[0]?.reason||'audio_transcription_failed'
          task.message=audioCache.gaps?.[0]?.detail||(audio.status==='transcribed'?'转写草稿已生成，须人工核对':digest.archiveMarkdown)
          task.progress={phase:'done',percent:100,title:task.message}
          return
        }
        if(task.kind==='image'){
          task.stages.ocr='running';write(task)
          let sourcePath=task.sourcePath
          if(snapshot?.reviewed){
            const {fileName,bytes}=snapshot.reviewed
            if(!imageTypes[extname(fileName)]||!bytes.equals(readFileSync(sourcePath)))fail('review_copy_mismatch','请选取审阅通过的同一份脱敏图片')
            sourcePath=join(workDir,'reviewed'+extname(fileName))
            writeFileSync(sourcePath,bytes,{mode:0o600})
          }
          const digest=await processImage({...task,sourcePath},signal)
          addArtifact(task,'digest','digest.json',digest)
          addArtifact(task,'report','report.md',digest.text||'未识别到可核对文字')
          task.stages={mode:digest.mode,ocr:digest.mode==='vision'?'skipped':digest.text?'completed':'partial',vision:digest.structure.status}
          task.status=digest.text&&digest.structure.status!=='unavailable'?'completed':'partial'
          task.message=digest.text?'请逐框核对原件，结构候选不认定身份或方向':'未识别到可核对文字'
          task.progress={phase:'done',percent:100,title:task.message}
          return
        }
        const result = await digestVideo({ filePath: task.sourcePath, fileName: task.fileName, fileSizeBytes: task.sourceSize, signal: controller.signal, visualJudge: task.options.visualJudge, audioTranscription: task.options.asrProvider !== 'none', workDir, retainWorkDir: true, tempRootDir: workDir, cacheRootDir: cacheDir, ocrLanes: 1,
          privacyNotice: task.options.allowExternal ? '> Juscite 视频提取候选。仅已明确授权且通过出站策略的步骤可使用外部服务；识别结果须对照原件核验。' : '> Juscite 本机视频提取候选：源视频、画面和音轨不外发。识别文字与结构不是法律事实认定，采用前须人工核验。',
          onProgress(progress) {
            task.progress = progress; task.updatedAt = now()
            const order = ['probing', 'extracting', 'grouping', 'ocr', 'transcribing'], index = order.indexOf(progress.phase)
            for (const phase of order.slice(0, index)) if (task.stages[phase] === 'running' || !task.stages[phase]) task.stages[phase] = 'completed'
            task.stages[progress.phase] = 'running'; write(task)
          },
        })
        if (result.digest&&!controller.signal.aborted) {
          const digest = result.digest
          if(audioCache.gaps?.length){
            digest.ledger.gaps.push(...audioCache.gaps)
            digest.audio.segments=audioCache.segments
            digest.audio.status='error'
            digest.audio.message=audioCache.gaps[0].detail
            digest.archiveMarkdown+='\n\n## 音轨待补\n'+audioCache.gaps.map(g=>formatTimecode(g.startMs)+'–'+formatTimecode(g.endMs)+' '+g.detail).join('\n')
          }
          addArtifact(task, 'digest', 'digest.json', digest)
          addArtifact(task, 'report', 'report.md', digest.archiveMarkdown)
          // P05-W59：仅补来源/状态字段（sourceLineId/caseId），原 WIP 算法与产物结构保持原样暴露
          const candidates = [
            ...digest.mergedLines.map((line, index) => ({ id: 'screen-' + (index + 1), sourceLineId: 'screen-' + (index + 1), ...(task.termCase ? { caseId: task.termCase } : {}), kind: 'screen_text', text: line.text, timeMs: line.timeMs, frameIndex: line.frameIndex, source: { jobId: task.id, ...(task.termCase ? { caseId: task.termCase } : {}), fileName: task.fileName, timeMs: line.timeMs, representativeTimeMs: line.frameIndex * VIDEO_FRAME_SPAN_MS }, reviewStatus: 'unverified', legalFactStatus: 'not_determined' })),
            ...(digest.audio.segments || []).map((segment, index) => ({ id: 'audio-' + (index + 1), sourceLineId: 'audio-' + (index + 1), ...(task.termCase ? { caseId: task.termCase } : {}), kind: 'audio_text', ...segment, timeMs: segment.startMs, source: { jobId: task.id, ...(task.termCase ? { caseId: task.termCase } : {}), fileName: task.fileName, timeMs: segment.startMs }, reviewStatus: 'unverified', legalFactStatus: 'not_determined' })),
          ]
          addArtifact(task, 'candidates', 'candidates.json', { ...corrections(task,digest.audio), candidates, legalFactsDetermined: false })
          task.counts = { frames: digest.frameCount, groups: digest.groupCount, stableScreens: digest.stableScreenCount, ocrFailures: digest.ocrFailureCount, ocrCacheHits: digest.ocrCacheHitCount, screenLines: digest.mergedLines.length, audioSegments: digest.audio.segments?.length || 0, gaps: digest.ledger.gaps.length }
          task.stages = { probing: 'completed', extracting: 'completed', grouping: 'completed', ocr: digest.ocrFailureCount ? 'partial' : 'completed', vision: task.options.visualJudge ? (digest.ledger.gaps.some(gap => ['vlm_disabled', 'blur_guard', 'vlm_budget'].includes(gap.reason)) ? 'partial' : 'completed') : 'disabled', transcribing: digest.audio.status }
          task.status = digest.ocrFailureCount || digest.ledger.gaps.length || ['error', 'not_configured'].includes(digest.audio.status) || !candidates.length ? 'partial' : 'completed'
          task.message = task.status === 'partial' ? '已保留可用产物；未识别或未覆盖部分已列明，请回看原视频或重试。' : '提取已完成；候选须由人对照原视频核验。'
          if (digest.ocrUnavailableReason) task.message = '文字识别未就绪：' + digest.ocrUnavailableReason + '。其他成功阶段已保留，可修复环境后重试。'
          if(audioCache.gaps?.length){task.error=audioCache.gaps[0].reason;task.message=audioCache.gaps[0].detail}
          task.progress = { phase: 'done', percent: 100, title: task.status === 'partial' ? '部分完成' : '提取完成', detail: task.message }
        } else if (result.status === 'cancelled' || controller.signal.aborted) {
          task.status = 'cancelled'; task.message = '任务已停止，已成功抽帧、识别缓存和语音片段保留，可重试未完成部分。'
          if (result.partial) addArtifact(task, 'partial', 'partial.json', result.partial)
        } else { task.status = 'failed'; task.error = result.code || 'video_digest_failed'; task.message = result.message || '视频处理失败，请检查环境后重试' }
      } catch (error) {
        task.status = controller.signal.aborted ? 'cancelled' : 'failed'; task.error = error.code || 'video_worker_failed'; task.message = task.options.allowExternal?'外部处理未完成，请核对授权或连接':error.message
        if(controller.signal.aborted)task.message=task.options.allowExternal?'已停止等待，已提交的云端订单可能仍在处理及计费':'本机任务已停止'
      } finally {
        if (existsSync(join(workDir, 'frames-complete.json'))) { task.stages.extracting = 'completed'; task.artifacts.frames = 'work/frames-complete.json' }
        if (existsSync(audioPath)) task.artifacts.audioProgress = 'audio-progress.json'
        task.updatedAt = now(); attempt.finishedAt = task.updatedAt; attempt.status = task.status; attempt.error = task.error
        write(task); active.delete(task.id)
      }
    })
  }
  for (const entry of readdirSync(jobsDir, { withFileTypes: true })) if (entry.isDirectory() && idPattern.test(entry.name)) {
    const task = read(entry.name)
    if (activeStates.has(task.status)) { task.status = 'interrupted'; task.message = '上次进程已中断；已有产物保留，可重试'; task.updatedAt = now(); const attempt = task.attempts.at(-1); if (attempt?.status === 'running') { attempt.status = 'interrupted'; attempt.finishedAt = task.updatedAt } write(task) }
  }
  const comparison = createVideoComparison({read, write, directory, checkSource, active, fail, closed:()=>closed})
  const forensics=createForensicRuns({dataDir,video,acceptVideo:isSupportedVideoExt,fail})
  const detector=frameDetector({read,directory,checkSource,active,fail,closed:()=>closed})
  const service = {
    comparison,forensics,verifyScope,detect:detector.detect,
    environment,
    list: () => ({ jobs: readdirSync(jobsDir).filter(id => idPattern.test(id)).map(id => dto(read(id))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }),
    status: id => ({ job: dto(read(id)) }),
    watch(input) {
      if(typeof input.filePath!=='string'||!isAbsolute(input.filePath)||!/[.](mp4|m4v|webm|mov|ogv|mp3|wav|ogg|oga|opus|m4a|aac|flac)$/i.test(input.filePath))
        fail('video_watch_invalid','请选择可回放的本机音视频')
      const sourcePath=realpathSync(input.filePath),info=statSync(sourcePath)
      if(!info.isFile()||info.size>MAX_VIDEO_FILE_SIZE_BYTES)fail('video_file_invalid','媒体不可读取或超过上限')
      const id=randomBytes(6).toString('hex'),stamp=now()
      mkdirSync(directory(id))
      write({id,owner:'juscite-workspace-video-v1',fileName:basename(sourcePath),sourcePath,
        sourceSize:info.size,sourceMtimeMs:info.mtimeMs,watchOnly:true,status:'completed',createdAt:stamp,
        updatedAt:stamp,options:{},stages:{},attempts:[],artifacts:{},progress:{title:'仅本机播放，未提取'}})
      return service.status(id)
    },
    async start(input,request) {
      if(input?.options?.detect!==undefined)return forensics.start({...input,detect:input.options.detect})
      if (closed) fail('video_closed', '视频服务已关闭', 503)
      if (active.size||detector.busy) fail('video_worker_busy', '另一个视频正在处理，请先等待完成或停止该任务', 409)
      const kind=input?.kind??'video'
      const accepts=path=>{
        const ext=extname(path).toLowerCase()
        return kind==='audio'?audioTypes[ext]:kind==='image'?imageTypes[ext]:kind==='video'&&isSupportedVideoExt(ext)
      }
      if(typeof input?.filePath!=='string'||!isAbsolute(input.filePath)||!accepts(input.filePath))fail('video_file_required','请选择类型匹配的本机文件')
      const sourcePath = realpathSync(input.filePath), info = statSync(sourcePath)
      if (!info.isFile() || info.size > MAX_VIDEO_FILE_SIZE_BYTES) fail('video_file_invalid', '视频不可读取或超过2GB上限')
      if(!accepts(sourcePath)||!info.size)fail('media_type_invalid','文件为空或实际文件类型不匹配')
      const asrProvider=kind==='image'?'none':input.asrProvider||'local-whisper'
      if(kind==='audio'&&asrProvider==='none')fail('media_type_invalid','音频任务须选择转写来源')
      if(kind==='image'&&info.size>12*1024*1024)fail('media_size_invalid','单图不能超过 12 MB')
      if (!['local-whisper', 'none', 'aliyun-funasr', 'xfyun-lfasr'].includes(asrProvider)) fail('video_provider_invalid', '语音服务无效')
      if (!['local-whisper', 'none'].includes(asrProvider) && (!input.allowExternal || !authorizeExternal || !fetchExternal)) fail('video_external_not_authorized', '外部转写尚未获得现有出站策略授权；请使用本机转写', 403)
      const stereoSpeakers=input.stereoSpeakers===true
      if(stereoSpeakers&&(kind!=='audio'||asrProvider!=='local-whisper'||extname(sourcePath).toLowerCase()!=='.wav'))
        fail('video_stereo_invalid','仅本机 WAV 转写支持按左右声道标识')
      if(stereoSpeakers){
        const {open}=await import('node:fs/promises')
        const handle=await open(sourcePath)
        const header=Buffer.alloc(36)
        try{await handle.read(header,0,36,0)}finally{await handle.close()}
        if(header.toString('ascii',0,4)!=='RIFF'||header.toString('ascii',8,16)!=='WAVEfmt '||header.readUInt16LE(20)!==1||
          header.readUInt16LE(22)!==2||header.readUInt32LE(24)!==16000||header.readUInt16LE(34)!==16)
          fail('video_stereo_invalid','按声道提示只接受每人独占声道的 16 kHz PCM16 双声道 WAV')
      }
      const visualJudge=kind!=='audio'&&input.visualJudge===true
      const cloud=!['local-whisper','none'].includes(asrProvider)
      const reviewId=kind==='image'&&typeof input.reviewId==='string'?input.reviewId.trim():''
      const allowExternal=(cloud&&input.allowExternal===true)||visualJudge&&!!reviewId
      if(visualJudge&&video.vision?.endpoint&&!['localhost','127.0.0.1','[::1]'].includes(new URL(video.vision.endpoint).hostname)&&
        (kind!=='image'||!reviewId))fail('vision_review_required','请先审阅脱敏副本，视频仅支持本机视觉处理',403)
      const snapshot=await media?.snapshot(request,{asrProvider,visualJudge,allowExternal,reviewId,version:input.version})
      if(cloud&&!snapshot)fail('media_keychain_required','缺少配置桥',403)
      if(closed||active.size||detector.busy)fail('video_worker_busy','当前有任务执行中',409)
      const id = randomBytes(6).toString('hex'), task = { id, kind, owner: 'juscite-workspace-video-v1', sourcePath, sourceSize: info.size, sourceMtimeMs: info.mtimeMs, fileName: basename(sourcePath), createdAt: now(), updatedAt: now(), status: 'pending', progress: { phase: kind==='audio'?'transcribing':kind==='image'?'ocr':'probing', percent: 0 }, stages: {}, artifacts: {}, attempts: [], options: { stereoSpeakers,asrProvider,visualJudge,allowExternal,reviewId,version:snapshot?.version,durationMs:Number.isSafeInteger(input.durationMs)&&input.durationMs>0?input.durationMs:undefined } }
      if(input.dictateCorrection===true&&kind!=='image'){
        const scope=await materialScope(input.threadId,request.headers,request.signal)
        const detail=await scope.get('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?'+new URLSearchParams({id:scope.caseId}))
        const {terms,omitted,bytes}=getProjectTerms(scope.caseId,detail.case,input.asrTerms)
        task.termCase=scope.caseId
        task.options.dictateCorrection=true
        task.options.asrTerms=terms
        task.termLimits={omitted,bytes,count:terms.length}
        if(closed||active.size||detector.busy)fail('video_worker_busy','当前有任务执行中',409)
      }
      mkdirSync(directory(id)); write(task); await run(task,snapshot); return service.status(id)
    },
    async retry(id,request) {
      if (closed) fail('video_closed', '视频服务已关闭', 503)
      if (active.size||detector.busy) fail('video_worker_busy', '请先等待当前视频处理完成或停止', 409)
      const task = read(id)
      if(task.watchOnly)fail('video_watch_only','仅回放模式不启动提取')
      if(task.status==='completed'&&task.kind==='audio')return service.status(id)
      if(task.options.allowExternal&&!task.options.version)fail('media_reauthorize','旧任务须重新选择并授权',403)
      const snapshot=await media?.snapshot(request,{...task.options,testing:false})
      if(closed||active.size||detector.busy)fail('video_worker_busy','当前有任务执行中',409)
      checkSource(task); await run(task,snapshot); return service.status(id)
    },
    async cancel(id) { const operation = active.get(id); if (operation) { operation.controller.abort(); await operation.promise } return service.status(id) },
    artifacts(id) { const task = read(id); return { job: dto(task), artifacts: dto(task).artifacts } },
    artifact(id, key) { const task = read(id), name = task.artifacts[key]; if(key==='comparison') comparison.verified(task); if (!name) fail('video_artifact_not_found', '该产物尚未生成', 404); return { path: join(directory(id), name), fileName: basename(name), type: extname(name) === '.md' ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8' } },
    source(id) { const task = read(id), info = checkSource(task); return { path: task.sourcePath, fileName: task.fileName, type: audioTypes[extname(task.fileName).toLowerCase()]||imageTypes[extname(task.fileName).toLowerCase()]||videoMimeTypeOf(extname(task.fileName)), size: info.size } },
    bindSource(input) { const task = read(input.id); if (typeof input.filePath !== 'string' || !isAbsolute(input.filePath)) fail('video_source_required', '请手动重新选择原视频'); const path = realpathSync(input.filePath), normalize = value => process.platform === 'win32' ? value.toLowerCase() : value; if (normalize(path) !== normalize(task.sourcePath)) fail('video_source_mismatch', '所选文件不是该任务的原视频；请选择同一路径下的原件', 409); checkSource(task); return { job: dto(task) } },
    async frame(id, timeMs) { const task = read(id); if(task.kind&&task.kind!=='video')fail('video_frame_unsupported','音频或单图不抽取视频帧'); checkSource(task); if (!Number.isFinite(timeMs) || timeMs < 0) fail('video_time_invalid', '视频时间无效'); const path = join(directory(id), 'preview-' + Math.round(timeMs) + '.jpg'); if (!existsSync(path)) await withVideoContext(contextFor(task), () => extractFrameAt({ filePath: task.sourcePath, outputPath: path, timeMs })); return { path, type: 'image/jpeg', fileName: 'frame-' + formatTimecode(timeMs).replaceAll(':', '-') + '.jpg' } },
    async archiveToCase(input, request) {
      const id = String(input?.id ?? input?.runId ?? '').trim()
      const caseId = String(input?.caseId ?? '').trim()
      if (!id) fail('video_archive_id_required', '请指定要归档的任务编号', 400)
      if (!caseId) fail('video_archive_case_required', '请指定要归档的案件编号', 400)
      const purpose = typeof input?.purpose === 'string' ? input.purpose.trim() : ''
      const shaOf = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
      let task
      let isForensic = false
      let sourcePath
      let sourceSha256
      let resultSha256
      let summary = purpose
      if (/^[a-f0-9]{24}$/.test(id)) {
        task = forensics.read(id)
        isForensic = true
        if (task.status !== 'completed' && task.status !== 'succeeded') {
          fail('video_archive_invalid_status', '仅已完成的检测任务可归档为证据', 409)
        }
        const fDir = join(dataDir, 'forensics', id)
        sourcePath = join(fDir, task.source.file)
        if (!existsSync(sourcePath)) fail('forensic_source_missing', '原件缺失，无法归档', 409)
        sourceSha256 = task.source.sha256
        if (sourceSha256 && shaOf(sourcePath) !== sourceSha256) {
          fail('forensic_source_changed', '原件已变化，拒绝归档', 409)
        }
        const resultFile = join(fDir, 'result.json')
        if (existsSync(resultFile)) {
          resultSha256 = shaOf(resultFile)
          if (task.resultDigest && resultSha256 !== task.resultDigest) {
            fail('forensic_result_changed', '检测结果产物已变化，拒绝归档', 409)
          }
        } else if (task.resultDigest) {
          fail('forensic_result_missing', '检测结果产物缺失，拒绝归档', 409)
        } else {
          resultSha256 = sourceSha256 || shaOf(sourcePath)
        }
        summary = purpose || `视频取证检测 ${id}`
      } else {
        task = read(id)
        if (task.status !== 'completed' && task.status !== 'succeeded') {
          fail('video_archive_invalid_status', '仅已完成的视频任务可归档为证据', 409)
        }
        if (!existsSync(task.sourcePath)) fail('video_source_changed', '原件已缺失，拒绝归档', 409)
        const info = statSync(task.sourcePath)
        if (info.size !== task.sourceSize || info.mtimeMs !== task.sourceMtimeMs) {
          fail('video_source_changed', '原件已变化，拒绝归档', 409)
        }
        sourcePath = task.sourcePath
        sourceSha256 = shaOf(sourcePath)
        const digestName = task.artifacts?.digest || task.artifacts?.report
        resultSha256 = digestName && existsSync(join(directory(id), digestName))
          ? shaOf(join(directory(id), digestName))
          : sourceSha256
        summary = purpose || `视频检测归档 ${task.fileName}`
      }
      const archivePayload = {
        caseId,
        runId: id,
        resultSha256,
        sourcePath,
        sourceSha256,
        summary,
        purpose,
        name: `取证归档 · ${task.source?.name || task.fileName || id}`,
      }
      const archived = typeof input?.archiveHandler === 'function'
        ? await input.archiveHandler(archivePayload)
        : await loopback('/v1/dsh/plugin-api/api/juscite-cases/evidence/archive-run', {
            method: 'POST',
            body: archivePayload,
            requestHeaders: request ? new Headers(request.headers) : undefined,
            signal: request?.signal,
          })
      if (!isForensic) {
        task.archived = {
          caseId,
          evId: archived.evId,
          status: archived.status || 'pending_review',
          reviewStatus: archived.reviewStatus || archived.status || 'pending_review',
          resultSha256,
          updatedAt: now(),
        }
        write(task)
      }
      return {
        evId: archived.evId,
        id: archived.evId,
        caseId,
        runId: id,
        status: archived.status || 'pending_review',
        reviewStatus: archived.reviewStatus || archived.status || 'pending_review',
        deduplicated: archived.deduplicated === true,
        resultSha256,
      }
    },
    async close() { closed = true; await detector.close(); await forensics.close(); for (const operation of active.values()) operation.controller.abort(); await Promise.all([...active.values()].map(operation => operation.promise)) },
  }
  return service
}

export function registerVideo(ctx, options) {
  const media=mediaSettings({...options,keychain:ctx.keychain})
  const service = createVideoService({...options,media})
  service.imageMedia={owner:media.owner}
  const ledger=createLedgerHost({dataDir:options.dataDir,videoService:service})
  ctx.effect(()=>()=>ledger.close())
  const models=createSpeechModelManager(options)
  const sessions=createSpeechSessionHost({dataDir:options.dataDir,models,onBusy:value=>service.ocrMedia?.onBusy?.(value)})
  const speechOwner=async request=>(await media.owner(request))||'local-owner'
  ctx.effect(()=>async()=>{await models.close();await sessions.dispose()})
  const conversation=videoConversation({service,media,headers:()=>ctx.connection.requestHeaders()})
  const {comparison} = service
  const routes = [
    ...ledger.routes,
    ...conversation.routes,
    ['speech-models',['GET','POST'],async request=>request.method==='GET'?models.inspect(request.signal):models.start(await request.json(),sessions.cancel)],
    ['speech/open',['POST'],async request=>sessions.open(await speechOwner(request))],
    ['speech/chunk',['POST'],async request=>sessions.chunk(await request.json(),await speechOwner(request))],
    ['speech/close',['POST'],async request=>sessions.close(await request.json(),await speechOwner(request))],
    ['speech/events',['GET'],async request=>sessions.events(Object.fromEntries(new URL(request.url).searchParams),await speechOwner(request))],
    ...media.routes,
    ['detect',['POST'],async request=>{
      const input=await request.json()
      await service.verifyScope(input,request)
      return service.detect(input,request.signal)
    }],
    ['forensics/start',['POST'],async request=>service.forensics.start(await request.json())],
    ['forensics/jobs',['GET'],()=>service.forensics.list()],
    ['forensics/status',['GET'],request=>({job:service.forensics.read(new URL(request.url).searchParams.get('id'))})],
    ['forensics/cancel',['POST'],async request=>service.forensics.cancel((await request.json()).id)],
    ['archive-to-case',['POST'],async request=>service.archiveToCase(await request.json(),request)],
    ['forensics/export',['POST'],async request=>service.forensics.generate(await request.json())],
    ['forensics/file',['GET'],request=>{
      const q=new URL(request.url).searchParams
      return service.forensics.file(q.get('id'),q.get('index'),q.get('offset'),q.get('format'))
    }],
    ['vision/test',['POST'],async request=>{
      const {allowExternal}=await request.json()
      if(!options.video?.vision?.endpoint||!options.video.vision.model)
        fail('video_vision_disabled','视觉模型尚未启用，请使用本机 OCR',503)
      const snapshot=await media.snapshot(request,{visualJudge:true,allowExternal,testing:true})
      return withVideoContext({...snapshot,config:options.video,authorizeExternal:options.authorizeExternal,fetchExternal:options.fetchExternal,allowExternal},
        async()=>({status:await testVision(request.signal,true)}))
    }],
    ['watch',['POST'],async request=>service.watch(await request.json())],
    ['environment', ['GET', 'HEAD'], () => service.environment()], ['jobs', ['GET', 'HEAD'], () => service.list()],
    ['start', ['POST'], async request => service.start(await request.json(),request)], ['status', ['GET', 'HEAD'], request => service.status(new URL(request.url).searchParams.get('id'))],
    ['cancel', ['POST'], async request => service.cancel((await request.json()).id)], ['retry', ['POST'], async request => {
      const input=await request.json()
      await service.verifyScope(input,request)
      return service.retry(input.id,request)
    }],
    ['correct-transcript',['POST'],async request=>{
      const {id,assetId,expectedRevision}=await request.json()
      const raw=JSON.parse(readFileSync(service.artifact(id,'digest').path,'utf8')).audio?.segments
      if(!raw?.length)fail('video_transcript_missing','没有已完成的语音转写')
      const asset=await loopback('/v1/dsh/plugin-api/api/juscite-skills/assets/prepare-role-turn',{
        method:'POST',body:{assetId},requestHeaders:new Headers(ctx.connection.requestHeaders?.()??request.headers),signal:request.signal,
      })
      if(asset?.revision!==expectedRevision)fail('asset_revision_conflict','纠词方法已更新，请重选预览',409)
      if(!asset?.replacementRules?.length||asset.replacementRules.some(r=>!r.find))fail('video_rules_missing','请选择有纠词规则的提示词')
      const corrected=raw.map(segment=>({...segment,text:applyReplacementRules(segment.text,asset.replacementRules).corrected}))
      return {id,assetId,sourceVersion:asset.revision,raw,corrected,reviewStatus:'unverified'}
    }],
    ['bind-source', ['POST'], async request => service.bindSource(await request.json())],
    ['frame-data', ['GET', 'HEAD'], async request => { const url = new URL(request.url), file = await service.frame(url.searchParams.get('id'), Number(url.searchParams.get('timeMs'))); return { contentBase64: readFileSync(file.path).toString('base64'), mimeType: file.type, fileName: file.fileName } }],
    ['artifacts', ['GET', 'HEAD'], request => service.artifacts(new URL(request.url).searchParams.get('id'))],
    ...comparison.routes,
  ]
  for (const [path, methods, handler] of routes) ctx.effect(() => ctx.connection.fetch.register({ path: VIDEO_PREFIX + path, methods, requestBody: 'buffered', async fetch(request) {
    try { if(options.access)await media.owner(request); if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) fail('video_origin_rejected', '请求来源无效', 403); const result=await handler(request)
      if(path==='forensics/file')return result
      return Response.json({ ok: true, ...result }, { status:path==='forensics/start'?202:200, headers: { 'cache-control': 'no-store' } }) }
    catch (error) { return Response.json({ ok: false, error: error.code || 'video_operation_failed', message: error.message }, { status: error.status || 400 }) }
  } }))
  for (const path of ['artifact', 'source', 'frame']) ctx.effect(() => ctx.connection.fetch.register({ path: VIDEO_PREFIX + path, methods: ['GET', 'HEAD'], requestBody: 'buffered', async fetch(request) {
    try {
      if(options.access)await media.owner(request)
      const url = new URL(request.url), id = url.searchParams.get('id')
      if(path==='artifact'&&url.searchParams.get('key')==='candidates')
        await service.verifyScope({id,threadId:url.searchParams.get('threadId')},request)
      if (path === 'artifact' && url.searchParams.get('key') === 'comparison') return await comparison.download(id,request.signal)
      const file = path === 'source' ? service.source(id) : path === 'frame' ? await service.frame(id, Number(url.searchParams.get('timeMs'))) : service.artifact(id, url.searchParams.get('key'))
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
      return new Response(request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file.path)), { headers: { ...headers, 'content-length': String(size), ...(path === 'artifact' ? { 'content-disposition': `attachment; filename="${file.fileName}"` } : {}) } })
    } catch (error) { return Response.json({ ok: false, error: error.code || 'video_artifact_failed', message: error.message }, { status: error.status || 400 }) }
  } }))
  if (options.defineTool) for (const action of ['jobs', 'status', 'cancel']) ctx.tools.register(options.defineTool({
    name: 'workspace_video_' + action, description: '查询或停止用户已手动创建的本机视频提取任务。默认只返进度和产物编号。status 可在用户确认的同一侧会话凭 id、attempt、revision、offset 续读档案；提取候选不构成法律事实。', policy: 'on-request',
    parameters: action === 'jobs' ? {} : { id: { type: 'string', required: true },
      ...(action==='status'?{attempt:{type:'number'},revision:{type:'string'},offset:{type:'number'}}:{}) },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args,exec) {
      if(action==='status'&&args.offset!==undefined)return conversation.read(args,exec)
      const result = action === 'jobs' ? service.list() : action === 'cancel' ? await service.cancel(args.id) : service.status(args.id); const project = job => ({ id: job.id, status: job.status, progress: job.progress, stages: job.stages, counts: job.counts, artifacts: job.artifacts.map(item => item.key), candidatesAreLegalFacts: false }); return result.jobs ? { jobs: result.jobs.map(project) } : { job: project(result.job) } },
    presentCall: () => ({ card: 'generic', title: '本机视频提取', kind: 'other' }),
  }))
  ctx.effect(() => () => service.close())
  service.ocrMedia={owner:media.owner,snapshot:media.snapshot}
  return service
}
