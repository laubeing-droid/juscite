/** Actual local-engine probe. All media and speech are synthetic; no provider is contacted. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from './canvas.js'
import { resolveVideoEnvironment } from './context.js'
import { createVideoService, registerVideo, VIDEO_PREFIX } from '../video.js'

const root = process.env.JUSCITE_VIDEO_PROBE_DIR || join(homedir(), '.codex', 'tmp', 'juscite-video-probe-' + Date.now())
mkdirSync(root, { recursive: true })
const env = resolveVideoEnvironment(), source = join(root, 'synthetic-video.mp4'), speech = join(root, 'synthetic-speech.wav')
assert.equal(env.ffmpeg.status, 'available'); assert.equal(env.ocr.status, 'available'); assert.equal(env.asr.status, 'available')
for (let i = 0; i < 4; i++) {
  const canvas = createCanvas(960, 540), draw = canvas.getContext('2d')
  draw.fillStyle = ['#ffffff', '#dbedfa', '#e3f4de', '#f5e6d2'][i]; draw.fillRect(0, 0, 960, 540)
  draw.fillStyle = '#181818'; draw.font = 'bold 40px "Microsoft YaHei"'; draw.fillText('合成视频测试 第' + (i + 1) + '屏', 50, 90)
  draw.font = '30px "Microsoft YaHei"'; draw.fillText('2026年12月06日 09:0' + i, 50, 165)
  draw.fillText(['会议安排：上午九点开始。', '合成付款记录：壹仟元整。', '该文字仅用于软件测试。', '请回看原视频核对。'][i], 50, 245)
  draw.fillText('SYNTHETIC VIDEO EVIDENCE ' + (i + 1), 50, 330)
  draw.fillText('TEST MATERIAL — NO REAL CASE DATA', 50, 410)
  writeFileSync(join(root, 'slide-' + i + '.png'), canvas.toBuffer('image/png'))
}
const escapedSpeech = speech.replaceAll("'", "''")
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Speech; $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer; $voice.Rate = -1; $voice.SetOutputToWaveFile('${escapedSpeech}'); $voice.Speak('This is a synthetic legal workspace video. The meeting starts at nine. The payment date is December sixth. End of synthetic video.'); $voice.Dispose()`], { windowsHide: true, stdio: 'pipe' })
const list = join(root, 'slides.txt')
writeFileSync(list, Array.from({ length: 4 }, (_v, i) => `file '${join(root, 'slide-' + i + '.png').replaceAll('\\', '/')}'\nduration 3`).join('\n') + `\nfile '${join(root, 'slide-3.png').replaceAll('\\', '/')}'\n`)
execFileSync(env.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-i', speech, '-vf', 'fps=10', '-c:v', 'mpeg4', '-q:v', '3', '-c:a', 'aac', '-shortest', source], { windowsHide: true, stdio: 'pipe' })
const dataDir = join(root, 'data'), service = createVideoService({ dataDir })
const events = []
const waitFor = async (id, predicate, timeout = 180000) => {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const { job } = service.status(id)
    const key = job.progress?.phase + ':' + job.status
    if (events.at(-1)?.key !== key) { events.push({ key, jobId: id, at: Date.now() }); process.stdout.write(key + '\n') }
    if (predicate(job)) return job
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error('video_probe_timeout: ' + JSON.stringify(service.status(id)))
}
const terminal = job => !['pending', 'running', 'cancelling'].includes(job.status)
try {
  const first = await service.start({ filePath: source, asrProvider: 'local-whisper', visualJudge: false })
  const completed = await waitFor(first.job.id, terminal)
  assert.equal(completed.status, 'partial') // optional visual judgment is deliberately off and recorded as a gap
  const digest = JSON.parse(readFileSync(service.artifact(completed.id, 'digest').path, 'utf8'))
  assert.ok(digest.frameCount > 10); assert.ok(digest.groupCount >= 2); assert.equal(digest.ocrFailureCount, 0)
  assert.ok(digest.mergedLines.some(line => /合成|会议|软件测试/.test(line.text)))
  assert.ok(digest.mergedLines.some(line => line.timeLine), 'time separators must survive local-only extraction')
  assert.equal(digest.audio.status, 'transcribed'); assert.equal(digest.audio.provider, 'local-whisper'); assert.ok(digest.audio.segments.length > 0)
  assert.ok(digest.audio.segments.every(segment => segment.startMs >= 0 && segment.endMs >= segment.startMs && segment.endMs <= digest.durationMs + 1000))
  assert.match(digest.archiveMarkdown, /本机转写/); assert.doesNotMatch(digest.archiveMarkdown, /句（云端转写）/)
  const candidateFile = JSON.parse(readFileSync(service.artifact(completed.id, 'candidates').path, 'utf8'))
  assert.equal(candidateFile.legalFactsDetermined, false); assert.ok(candidateFile.candidates.every(row => row.source.jobId === completed.id && row.legalFactStatus === 'not_determined'))
  const manifest = service.artifact(completed.id, 'frames').path, extractionTime = statSync(manifest).mtimeMs
  await service.retry(completed.id)
  const retried = await waitFor(completed.id, terminal)
  assert.equal(retried.attempts.length, 2); assert.equal(retried.counts.ocrCacheHits, digest.ocrFrameCount); assert.equal(statSync(manifest).mtimeMs, extractionTime)
  const second = await service.start({ filePath: source, asrProvider: 'local-whisper', visualJudge: false })
  await waitFor(second.job.id, job => job.progress.phase === 'transcribing' || terminal(job))
  const cancelled = (await service.cancel(second.job.id)).job
  assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.stages.extracting, 'completed'); assert.ok(cancelled.artifacts.some(item => item.key === 'frames'))
  await service.retry(cancelled.id)
  const resumed = await waitFor(cancelled.id, terminal)
  assert.equal(resumed.counts.ocrCacheHits, digest.ocrFrameCount); assert.equal(resumed.attempts.length, 2)
  const frame = await service.frame(completed.id, 3250); assert.ok(existsSync(frame.path) && statSync(frame.path).size > 1000)
  await assert.rejects(() => service.start({ filePath: source, asrProvider: 'aliyun-funasr' }), error => error.code === 'video_external_not_authorized')
  const routes = new Map(), effects = [], host = { effect(fn) { const disposer = fn(); if (typeof disposer === 'function') effects.push(disposer) }, connection: { fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path) } } } }
  const mounted = registerVideo(host, { dataDir })
  const request = new Request('http://127.0.0.1' + VIDEO_PREFIX + 'source?id=' + completed.id, { headers: { range: 'bytes=0-127' } })
  const response = await routes.get(VIDEO_PREFIX + 'source').fetch(request)
  assert.equal(response.status, 206); assert.equal((await response.arrayBuffer()).byteLength, 128); assert.equal(response.headers.get('content-type'), 'video/mp4')
  const frameResponse = await routes.get(VIDEO_PREFIX + 'frame-data').fetch(new Request('http://127.0.0.1' + VIDEO_PREFIX + 'frame-data?id=' + completed.id + '&timeMs=3250'))
  const framePayload = await frameResponse.json(), frameBytes = Buffer.from(framePayload.contentBase64, 'base64')
  assert.equal(framePayload.mimeType, 'image/jpeg'); assert.equal(frameBytes.readUInt16BE(0), 0xffd8)
  assert.equal(service.bindSource({ id: completed.id, filePath: source }).job.id, completed.id)
  assert.throws(() => service.bindSource({ id: completed.id, filePath: speech }), error => error.code === 'video_source_mismatch')
  const textResponse = await routes.get(VIDEO_PREFIX + 'artifact').fetch(new Request('http://127.0.0.1' + VIDEO_PREFIX + 'artifact?id=' + completed.id + '&key=report'))
  assert.equal(await textResponse.text(), digest.archiveMarkdown)
  const rejected = await routes.get(VIDEO_PREFIX + 'start').fetch(new Request('http://127.0.0.1' + VIDEO_PREFIX + 'start', { method: 'POST', headers: { origin: 'https://example.invalid', 'content-type': 'application/json' }, body: JSON.stringify({ filePath: source }) }))
  assert.equal(rejected.status, 403)
  await mounted.close()
  const report = { status: 'pass', material: 'synthetic-only', root, source, jobIds: [completed.id, cancelled.id], frames: digest.frameCount, groups: digest.groupCount, screenLines: digest.mergedLines.length, audioSegments: digest.audio.segments.length, ocrFailures: digest.ocrFailureCount, cacheHitsOnRetry: retried.counts.ocrCacheHits, cancelStatus: cancelled.status, retryStatus: resumed.status, sourceRange: response.status, sourceTimeFrameMs: 3250, bridgeArtifacts: 'UTF8 report exact; one JPEG JSON decodes correctly', rebindOriginal: 'accepted same path; rejected different source', desktopPlayback: 'File object URL; interactive shell playback not_run', cloudWithoutOwner: 'rejected', crossOriginMutation: 'rejected', vlm: 'not_run: no local visual model configured', evidenceScope: 'local synthetic media transport/OCR/ASR/provenance/cancellation/cache; no real-case accuracy claim', events }
  writeFileSync(join(root, 'probe-result.json'), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report, null, 2) + '\n')
} finally { await service.close() }
