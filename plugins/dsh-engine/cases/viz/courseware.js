/** Factboard & courseware HTTP routes for @juscite/dsh-cases viz. */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { findPython, launcher } from './upstream/litigation-charts/python.js'
import { stopTree } from './upstream/litigation-charts/env.js'
import { resolveScript } from './upstream/litigation-charts/run.js'
import { resolveArtifactsDir, vizError } from './layout-render.js'
import { minimalDocxFromMarkdown } from './export-service.js'

const COURSEWARE_COMMANDS = new Set(['open', 'save', 'compose', 'export'])
const COURSEWARE_ARTIFACT = /^(?:exports\/)?[^\\/:*?"<>|\u0000-\u001f]{1,120}\.(pptx|docx|csv|svg)$/i
const COURSEWARE_MIME = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  csv: 'text/csv;charset=utf-8', svg: 'image/svg+xml',
}
const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

function coursewareJobId(value) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw vizError('未找到该课件作业', 404)
  return value.toLowerCase()
}

function safeCoursewareName(name) {
  if (typeof name !== 'string' || name.includes('..') || !/^[^\\/:*?"<>|\u0000-\u001f]{1,120}\.(pptx|docx|csv)$/i.test(name)) throw vizError('课件产物文件名无效', 502)
  return name
}

function buildCoursewareRequest(command, body) {
  if (!COURSEWARE_COMMANDS.has(command)) throw vizError('课件命令不在白名单（只收 open/save/compose/export）', 400)
  if (command === 'open') return { command }
  if (command === 'save') {
    if (!body.deck || typeof body.deck !== 'object' || Array.isArray(body.deck)) throw vizError('save 需要 deck 对象', 400)
    if (body.base !== undefined && typeof body.base !== 'string') throw vizError('base 要是版本字符串', 400)
    return { command, deck: body.deck, base: body.base ?? '' }
  }
  if (command === 'compose') {
    const out = { command }
    if (Array.isArray(body.ids)) {
      if (body.ids.length > 200 || body.ids.some((v) => typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v))) throw vizError('ids 要是页 id 列表', 400)
      out.ids = body.ids
    } else if (body.id !== undefined) {
      if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(body.id)) throw vizError('页 id 无效', 400)
      out.id = body.id
    } else {
      const index = body.index ?? body.slide ?? 0
      if (!Number.isSafeInteger(index) || index < 0 || index > 10000) throw vizError('页号无效', 400)
      out.index = index
    }
    return out
  }
  if (typeof body.format !== 'string') throw vizError('export 需要 format（pptx/docx/csv）', 400)
  const out = { command, format: body.format }
  if (body.page !== undefined) {
    if (!Number.isSafeInteger(body.page) || body.page < 0 || body.page > 10000) throw vizError('页号无效', 400)
    out.page = body.page
  }
  if (body.animate !== undefined) out.animate = body.animate !== false
  return out
}

async function cleanupCoursewareTemp(dir) {
  for (const [folder, pattern] of [[join(dir, 'exports'), /^(?:\.tmp-|.*\.viz-new)$/], [dir, /^(?:viz7-|\.courseware-)/]]) {
    try {
      for (const row of await readdir(folder, { withFileTypes: true })) {
        if (pattern.test(row.name)) await rm(join(folder, row.name), { recursive: true, force: true })
      }
    } catch {}
  }
}

async function runCoursewarePython(job, payload, signal, controller) {
  const dir = job.dir
  await cleanupCoursewareTemp(dir)
  let script
  try { script = resolveScript('viz-legal-courseware-master', 'scripts/studio.py') }
  catch (error) { throw vizError(error.message || '课件技能未安装', error.vizStatus || 503) }
  const token = randomUUID(), reqPath = join(dir, '.courseware-req-' + token + '.json'), respPath = join(dir, '.courseware-resp-' + token + '.json')
  await writeFile(reqPath, JSON.stringify({ ...payload, dir }), 'utf8')
  const forward = () => controller.abort()
  if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', forward, { once: true }) }
  try {
    const py = await findPython(script.root, dir, controller.signal)
    controller.signal.throwIfAborted()
    const child = spawn(py.executable, ['-I', '-B', '-X', 'utf8', '-c', launcher, script.file, '--request', reqPath, '--response', respPath], {
      shell: false, windowsHide: true, cwd: dir, env: py.env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    })
    job.running.child = child
    let stderr = '', stopping = null
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (t) => { stderr = (stderr + t).slice(-4000) })
    child.stdout.setEncoding('utf8'); child.stdout.on('data', () => {})
    const abort = () => { if (!stopping) stopping = stopTree(child).catch(() => false) }
    if (controller.signal.aborted) abort(); else controller.signal.addEventListener('abort', abort, { once: true })
    const exitCode = await new Promise((res, rej) => { child.once('error', rej); child.once('close', res) })
    controller.signal.removeEventListener('abort', abort)
    if (controller.signal.aborted) return { ok: false, cancelled: true, status: 'cancelled', exitCode: null }
    let response = null, respRaw = ''
    try { respRaw = await readFile(respPath, 'utf8'); response = JSON.parse(respRaw) } catch {}
    if (!response || typeof response !== 'object') {
      return { ok: false, status: 'error', exitCode, error: '课件命令没有写出有效响应（exit ' + exitCode + '）' + (stderr ? '：' + stderr.trim().slice(-300) : '') + (respRaw ? '；响应：' + respRaw.slice(0, 300) : '') }
    }
    if (exitCode !== 0 && response.ok !== false) response.ok = false
    response.exitCode = exitCode
    return response
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'AbortError') return { ok: false, cancelled: true, status: 'cancelled', exitCode: null }
    throw error
  } finally {
    if (signal) signal.removeEventListener('abort', forward)
    await rm(reqPath, { force: true }); await rm(respPath, { force: true }); await rm(respPath + '.viz-new', { force: true })
    await cleanupCoursewareTemp(dir); job.running = null
  }
}

async function finishCoursewareDocx(ctx, dir, result, requestHeaders, signal) {
  const markdown = typeof result.markdown === 'string' ? result.markdown : ''
  if (!markdown.trim()) throw vizError('DOCX 导出内容为空', 502)
  const url = new URL('/v1/dsh/plugin-api/api/juscite-docs/write/export', process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw vizError('DOCX 通道只能回查本机', 503)
  const headers = new Headers(ctx.connection.requestHeaders?.() ?? requestHeaders)
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.set('authorization', 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN)
  headers.set('content-type', 'application/json')
  let res = null, value = null
  try { res = await fetch(url, { method: 'POST', body: JSON.stringify({ content: markdown, format: 'docx' }), headers, redirect: 'error', signal }) } catch {}
  if (res) value = await res.json().catch(() => null)
  let bytes, engine
  if (res && res.ok && value?.ok === true && typeof value.contentBase64 === 'string') {
    bytes = Buffer.from(value.contentBase64, 'base64')
    if (bytes.length < 2 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw vizError('DOCX 导出通道返回的不是 OOXML ZIP', 502)
    engine = 'docs-write-export'
  } else {
    bytes = minimalDocxFromMarkdown(markdown); engine = 'builtin-ooxml'
  }
  const filename = safeCoursewareName(result.filename || '课件.docx')
  if (!filename.toLowerCase().endsWith('.docx')) throw vizError('DOCX 文件名无效', 400)
  const exportsDir = join(dir, 'exports')
  await mkdir(exportsDir, { recursive: true })
  const tmp = join(exportsDir, '.tmp-' + randomUUID() + '.docx')
  await writeFile(tmp, bytes)
  try { await rename(tmp, join(exportsDir, filename)) } catch (err) { await rm(tmp, { force: true }); throw err }
  const st = await stat(join(exportsDir, filename))
  return { ok: true, status: 'ok', format: 'docx', filename, bytes: st.size, engine, slides: result.slides ?? null, rows: result.rows ?? null, total_yuan: result.total_yuan ?? null, total_cents: result.total_cents ?? null, mime: COURSEWARE_MIME.docx }
}

export function mountFactboardAndCourseware(ctx, route, vizRunner) {
  const factboardRunDir = (workspace, runId) => {
    if (typeof runId !== 'string' || !UUID_RE.test(runId)) throw vizError('未找到该次运行', 404)
    const dir = join(workspace, 'viz-runs', runId)
    if (!existsSync(dir)) throw vizError('未找到该次运行', 404)
    return dir
  }
  route('factboard/runs', ['GET', 'HEAD'], async (request) => {
    const input = Object.fromEntries(new URL(request.url).searchParams)
    const { workspace } = await vizRunner.scope(input.threadId, request)
    const root = join(workspace, 'viz-runs'), runs = []
    if (existsSync(root)) {
      for (const row of await readdir(root, { withFileTypes: true })) {
        if (!row.isDirectory() || row.isSymbolicLink()) continue
        const dir = join(root, row.name)
        let html
        try { html = (await readdir(dir)).find((n) => n.endsWith('.案件看板.html')) } catch { continue }
        if (!html) continue
        const title = html.slice(0, -'.案件看板.html'.length), base = title + '.base.json'
        const baseMtime = existsSync(join(dir, base)) ? Math.round((await stat(join(dir, base))).mtimeMs) : 0
        runs.push({ runId: row.name, title, html, base: baseMtime ? base : '', baseMtime, generated: Math.round((await stat(join(dir, html))).mtimeMs) })
      }
    }
    return { ok: true, runs: runs.sort((a, b) => b.generated - a.generated) }
  })
  route('factboard/save', ['POST'], async (request) => {
    const body = await request.json(), { workspace } = await vizRunner.scope(body.threadId, request)
    const dir = factboardRunDir(workspace, body.runId)
    if (typeof body.name !== 'string' || /[\\/]/.test(body.name) || body.name.includes('..') || !/\.(?:json|svg|png|csv|html|docx|txt)$/i.test(body.name)) throw vizError('文件名无效', 400)
    if (typeof body.text !== 'string' || Buffer.byteLength(body.text, 'utf8') > 8 * 1024 * 1024) throw vizError('内容超过 8 MB', 413)
    const target = join(dir, body.name)
    if (body.name.toLowerCase().endsWith('.base.json')) {
      let parsed
      try { parsed = JSON.parse(body.text) } catch { throw vizError('底稿必须是 JSON 文本', 400) }
      if (parsed?.schema !== 'v8-base/1') throw vizError('底稿 schema 必须是 v8-base/1', 400)
      if (existsSync(target) && Number(body.baseMtime) !== Math.round((await stat(target)).mtimeMs)) throw vizError('底稿已被重新生成', 409)
    }
    const tmp = join(dir, '.factboard-' + randomUUID() + '.tmp')
    await writeFile(tmp, body.text, 'utf8')
    try { await rename(tmp, target) } catch (err) { await rm(tmp, { force: true }); throw err }
    return { ok: true, name: body.name, bytes: Buffer.byteLength(body.text, 'utf8'), baseMtime: Math.round((await stat(target)).mtimeMs) }
  })
  mountCoursewareRoutes(ctx, route)
}

async function handleCoursewareStart(request, coursewareRoot, jobs) {
  const body = (await request.json()) ?? {}, jobId = randomUUID(), dir = join(coursewareRoot(), jobId)
  await mkdir(join(dir, 'assets'), { recursive: true })
  const project = body.project ?? body.deck
  if (project !== undefined) {
    if (!project || typeof project !== 'object' || Array.isArray(project)) throw vizError('项目 JSON 要是对象', 400)
    if (!Array.isArray(project.slides) || project.slides.length < 1 || project.slides.some((s) => !s || typeof s !== 'object' || typeof s.id !== 'string' || !Array.isArray(s.modules))) throw vizError('项目 JSON 缺少 slides（至少一页，每页含 id 与 modules）', 400)
    await writeFile(join(dir, 'deck.json'), JSON.stringify(project), 'utf8')
  } else {
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 80) : '未命名课件'
    await writeFile(join(dir, 'deck.json'), JSON.stringify({ schema: 'juscite-viz/deck@2', title, style: '奇川风', slides: [{ id: 's1', modules: [] }] }), 'utf8')
  }
  if (body.assets !== undefined) {
    if (!body.assets || typeof body.assets !== 'object' || Array.isArray(body.assets)) throw vizError('assets 要是文件名→文本的表', 400)
    for (const [name, value] of Object.entries(body.assets)) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}\.(svg|json)$/i.test(name) || name.includes('..')) throw vizError('素材文件名无效', 400)
      if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 4 * 1024 * 1024) throw vizError('素材内容无效', 400)
      await writeFile(join(dir, 'assets', name), value, 'utf8')
    }
  }
  jobs.set(jobId, { dir, running: null, last: null, createdAt: Date.now() })
  return { ok: true, jobId }
}

async function handleCoursewareCommand(ctx, request, getJob) {
  const body = (await request.json()) ?? {}, job = getJob(coursewareJobId(body.jobId)), command = body.command
  if (!COURSEWARE_COMMANDS.has(command)) throw vizError('课件命令不在白名单（只收 open/save/compose/export）', 400)
  if (job.running) throw vizError('该课件作业有命令正在执行', 409)
  const payload = buildCoursewareRequest(command, body), controller = new AbortController()
  job.running = { command, controller, since: Date.now(), child: null }
  let result
  try { result = await runCoursewarePython(job, payload, request.signal, controller) } catch (err) { job.running = null; throw err }
  job.last = { command, ok: result.ok !== false, exitCode: result.exitCode ?? null, status: result.status ?? null, at: Date.now() }
  if (result.cancelled) return { ok: false, cancelled: true, status: 'cancelled', error: '已取消导出' }
  if (result.ok === false) {
    if (result.status === 'conflict') return { ok: false, conflict: true, status: 'conflict', deck: result.deck, mtime: result.mtime }
    throw vizError(String(result.error || (result.status === 'unsupported' || result.exitCode === 3 ? '不支持的课件命令' : '课件命令失败')), result.status === 'unsupported' || result.exitCode === 3 ? 400 : 422)
  }
  if (payload.command === 'export' && payload.format === 'docx') return finishCoursewareDocx(ctx, job.dir, result, request.headers, request.signal)
  if (payload.command === 'export' && result.filename) {
    const filename = safeCoursewareName(result.filename), path = join(job.dir, 'exports', filename)
    if (!existsSync(path)) throw vizError('课件导出未产出文件', 502)
    result.filename = filename; result.bytes = (await stat(path)).size
  }
  return result
}

function mountCoursewareRoutes(ctx, route) {
  const coursewareRoot = () => join(resolveArtifactsDir(), 'courseware')
  const jobs = new Map()
  const getJob = (jobId) => {
    const dir = join(coursewareRoot(), jobId)
    let job = jobs.get(jobId)
    if (!job) {
      if (!existsSync(dir)) throw vizError('未找到该课件作业', 404)
      job = { dir, running: null, last: null, createdAt: 0 }; jobs.set(jobId, job)
    }
    if (!existsSync(dir)) throw vizError('未找到该课件作业', 404)
    return job
  }
  route('courseware/start', ['POST'], (req) => handleCoursewareStart(req, coursewareRoot, jobs))
  route('courseware/command', ['POST'], (req) => handleCoursewareCommand(ctx, req, getJob))
  route('courseware/status', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const body = (await req.json()) ?? {}, jobId = coursewareJobId(body.jobId), job = getJob(jobId)
      if (body.cancel !== true) throw vizError('status 的 POST 只接收 cancel:true', 400)
      if (!job.running) return { ok: true, jobId, cancelled: false, running: null }
      job.running.controller.abort()
      return { ok: true, jobId, cancelled: true, running: job.running.command }
    }
    const jobId = coursewareJobId(new URL(req.url).searchParams.get('jobId')), job = getJob(jobId)
    return { ok: true, jobId, running: job.running ? { command: job.running.command, since: job.running.since } : null, last: job.last }
  })
  route('courseware/artifact', ['GET', 'HEAD'], async (req) => {
    const q = new URL(req.url).searchParams, job = getJob(coursewareJobId(q.get('jobId'))), raw = q.get('name') || ''
    if (typeof raw !== 'string' || raw.includes('..') || !COURSEWARE_ARTIFACT.test(raw)) throw vizError('课件产物文件名无效', 400)
    const name = raw.startsWith('exports/') ? raw : 'exports/' + raw, path = join(job.dir, name)
    if (!existsSync(path)) throw vizError('未找到课件产物', 404)
    const st = await stat(path)
    if (!st.isFile()) throw vizError('课件产物无效', 400)
    if (st.size > 60 * 1024 * 1024) throw vizError('课件产物过大', 413)
    return { ok: true, filename: basename(name), bytes: st.size, mime: COURSEWARE_MIME[name.split('.').at(-1).toLowerCase()] || 'application/octet-stream', contentBase64: (await readFile(path)).toString('base64') }
  })
}
