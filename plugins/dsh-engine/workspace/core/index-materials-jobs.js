import { createHash } from 'node:crypto'
import { accessSync, constants, mkdirSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { readRegistryWorkspace } from '../browser/registry.js'
import { mountConversion } from '../conversion-jobs.js'
import { createUploadJobs } from '../uploads.js'
import { officeRuntime } from '../intake-document.js'
import { mountCertificateOcr, createMaterialJobs, createCourtDocumentService, mountMaterialJobExtensions, mountParseSettingsRoutes } from '../material-jobs.js'
import { layoutInstalled } from '../video/context.js'
import { loopback } from '../research.js'
import { readCaseRow, readWorkspacePath, resolveInside, workspaceError } from './ws-paths.js'

const materialRoute = fn => async (...args) => {
  try { return await fn(...args) } catch (error) {
    if (error instanceof Error && typeof error.status === 'number' && !error.workspaceStatus) error.workspaceStatus = error.status
    throw error
  }
}

const actorFromRequest = (ctx, request) => {
  const cookie = request.headers.get('cookie') || new Headers(ctx.connection.requestHeaders?.() ?? {}).get('cookie')
  return cookie ? createHash('sha256').update(cookie).digest('hex') : 'local_single_user'
}

function authorizeUpload(target) {
  if (process.env.JUSCITE_TEAM_MODE === '1') throw workspaceError('upload_forbidden', 403)
  if (target === 'intake') return 'intake'
  if (typeof target === 'string' && target.startsWith('registry:')) { const loc = readRegistryWorkspace(target.slice(9)).root; accessSync(loc, constants.W_OK); return loc }
  if (typeof target !== 'string' || !target || readCaseRow(target).deleted_at) throw workspaceError('upload_forbidden', 403)
  const loc = realpathSync(readWorkspacePath(target).root)
  accessSync(loc, constants.W_OK)
  return loc
}

function localSource(meta, path) {
  if (meta.target === 'intake' || typeof path !== 'string' || !path || path.includes('\0')) throw workspaceError('local_path_unavailable', 403)
  const root = authorizeUpload(meta.target), source = resolveInside(root, path), st = statSync(source)
  if (!st.isFile() || st.size !== meta.totalSize || basename(source) !== meta.fileName || Math.trunc(st.mtimeMs) !== meta.mtime) throw workspaceError('local_path_unavailable', 403)
  return source
}

function mountUploadAndBatchRoutes(ctx, env) {
  const { dataDir, apiRoute, json, access, materials, materialJobs, materialVideo, ocr } = env
  const pageJobs = mountMaterialJobExtensions({ ctx, dataDir, materialJobs, apiRoute, json, loopback, readWorkspacePath, resolveInside })
  mountParseSettingsRoutes(pageJobs)
  mountCertificateOcr(ctx, { apiRoute, json, ocr, loopback })
  let checkConversionTarget
  const batches = createMaterialJobs({
    dataDir, authorize: authorizeUpload, localSource, settings: pageJobs.service.settings,
    authorizePdf: req => materialVideo.ocrMedia.owner(req),
    authorizeRegistry: (target, req) => checkConversionTarget(target, req),
    queuePdf: (req, caseId, name) => ocr.start(req, { caseId, paths: [name], ocr: { engine: 'local', priority: 'background' } }),
  })
  checkConversionTarget = mountConversion(ctx, { apiRoute, json, defineTool, access, batches, materials, loopback, dataDir, authorizeUpload })
  const uploads = createUploadJobs({ dataDir, materials: batches, authorize: authorizeUpload, localSource })
  ctx.effect(() => async () => { await uploads.close(); await batches.close() })
  const map = {
    '/uploads/start': uploads.createUploadSession, '/uploads/part': uploads.storeChunk, '/uploads/status': uploads.uploadStatus,
    '/uploads/complete': uploads.completeUpload, '/uploads/retry': uploads.retryFailedUpload, '/uploads/cancel': uploads.cancelUpload,
    '/uploads/local': uploads.local, '/materials/jobs/retry': batches.retryMaterialItem, '/materials/jobs/cancel': batches.cancel,
    '/materials/jobs/pdf-decrypt': batches.decrypt, '/materials/jobs/watermark': batches.watermark, '/materials/jobs/original': batches.download,
    '/materials/jobs/list': (input, actor) => ({ items: batches.list(input, actor), target: batches.uploadTarget(input.batchId, actor) }),
  }
  for (const [path, handle] of Object.entries(map)) {
    apiRoute(path, ['POST'], async request => {
      try {
        authorizeUpload('intake')
        const cookie = new Headers(ctx.connection.requestHeaders?.() ?? {}).get('cookie') || request.headers.get('cookie')
        const actor = cookie ? createHash('sha256').update(cookie).digest('hex') : 'local_single_user'
        const input = await request.json()
        if (path.startsWith('/uploads/')) await checkConversionTarget(input.target, request)
        else if (input.batchId && !path.endsWith('/pdf-decrypt')) await checkConversionTarget(batches.uploadTarget(input.batchId, actor), request)
        return json({ ok: true, ...await (handle === batches.decrypt ? handle(input, actor, request) : handle(input, actor)) })
      } catch (error) {
        const code = /^(?:upload|material|part|intake)_[a-z_]+$/.test(error.code) ? error.code : error.workspaceStatus ? 'upload_forbidden' : 'upload_storage_failed'
        return json({ ok: false, error: code, code }, error.status || error.workspaceStatus || 400)
      }
    })
  }
  env.batches = batches
}

function mountSourcePageAndJobActions({ apiRoute, json, materialJobs, ocr }) {
  apiRoute('/materials/source-page', ['POST'], materialRoute(async request => {
    const body = (await request.json()) ?? {}
    if (typeof body.caseId !== 'string' || !body.caseId) throw workspaceError('缺少案件 id', 400)
    const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: body.caseId }), { requestHeaders: request.headers, signal: request.signal })
    if (owner.case?.id !== body.caseId) throw workspaceError('案件归属不符', 403)
    request.signal.throwIfAborted()
    if (body.citationAction) {
      if (!['list', 'refresh', 'parse', 'publish', 'check', 'pin', 'resolve', 'forget'].includes(body.citationAction) || body.action || body.layoutJob) throw workspaceError('引用操作无效', 400)
      const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', { method: 'POST', requestHeaders: request.headers, signal: request.signal, body: { caseId: body.caseId, resourceType: 'case', resourceId: body.caseId, action: ['forget', 'refresh', 'parse'].includes(body.citationAction) ? 'edit' : 'view' } })
      if (!grant.allowed || grant.caseId !== body.caseId) throw workspaceError('材料引用不可用', 403)
    }
    const found = body.citationAction ? readRegistryWorkspace(body.caseId) : readWorkspacePath(owner.case.id)
    if (body.citationAction === 'refresh') { const { scan } = await materialJobs.refresh({ caseId: found.caseId }, found); return json({ ok: true, scan, items: materialJobs.citationFiles(found.caseId, found.root) }) }
    if (body.citationAction === 'parse') {
      const item = materialJobs.citationFiles(found.caseId, found.root).find(i => i.document === body.document && i.revision === body.revision)
      if (!item) throw workspaceError('材料已变更', 409)
      const { job } = await materialJobs.submit({ caseId: found.caseId, paths: [resolveInside(found.root, item.path)] })
      return json({ ok: true, jobId: job.id, status: job.status })
    }
    if (body.citationAction === 'list') return json({ ok: true, items: materialJobs.publishedMaterials(found.caseId, found.root) })
    let original
    const value = materialJobs.readSourcePage({ ...body, caseId: found.caseId }, (root, path) => { if (realpathSync(root) !== realpathSync(found.root)) throw workspaceError('材料登记目录与案卷目录不一致', 409); original = resolveInside(found.root, path); return original }, request.signal)
    request.signal.throwIfAborted()
    if (body.action === 'recognize-layout') {
      if (!layoutInstalled()) throw workspaceError('请先安装独立的本机版面识别环境', 503)
      return json({ ok: true, ...await materialJobs.submit({ caseId: found.caseId, paths: [original], configVersion: 'ppstructure-v3.6.0' }) })
    }
    return json({ ok: true, ...value })
  }))
  apiRoute('/materials/retry', ['POST'], materialRoute(async req => { const b = (await req.json()) ?? {}; if (b.id?.startsWith('ocr-')) return json({ ok: true, job: await ocr.start(req, b, true) }); const r = await materialJobs.retry(b); return json({ ok: true, reused: r.reused === true, job: r.job }) }))
  apiRoute('/materials/cancel', ['POST'], materialRoute(async req => { const b = (await req.json()) ?? {}, cid = b.caseId ?? b.case_id; if (b.id?.startsWith('ocr-')) return json({ ok: true, job: await ocr.cancel(req, b) }); return json({ ok: true, ...await (cid ? materialJobs.caseCancel(String(cid)) : materialJobs.cancel(b.id)) }) }))
  apiRoute('/materials/refresh', ['POST'], materialRoute(async req => json({ ok: true, ...await materialJobs.refresh((await req.json()) ?? {}) })))
  apiRoute('/materials/classify', ['POST'], materialRoute(async req => json({ ok: true, ...materialJobs.classify((await req.json()) ?? {}) })))
  apiRoute('/materials/relink', ['POST'], materialRoute(async req => json({ ok: true, ...await materialJobs.relink((await req.json()) ?? {}) })))
  apiRoute('/materials/duration', ['GET', 'HEAD'], async req => { const u = new URL(req.url), kind = u.searchParams.get('kind') ?? 'material-parse'; return json({ ok: true, kind, ...materialJobs.durationSummary(kind, Number(u.searchParams.get('limit')) || 50), note: '本机近 N 次有效样本均值；取消/空文/缓存不计入，无样本不显示 0 秒。' }) })
}

function mountMaterialJobsAndSourceRoutes(env) {
  const { apiRoute, json, materialJobs, ocr } = env
  apiRoute('/intake/probe', ['POST'], materialRoute(async req => json({ ok: true, ...await ocr.probe(req, await req.json()) })))
  apiRoute('/materials/ocr/engines', ['GET', 'POST'], materialRoute(async req => json({ ok: true, ...await (req.method === 'POST' ? ocr.configure(req) : ocr.engines(req)) })))
  apiRoute('/materials/jobs', ['GET', 'HEAD', 'POST'], materialRoute(async request => {
    if (request.method !== 'POST') {
      const caseId = new URL(request.url).searchParams.get('caseId') ?? undefined
      return json({ ok: true, ...materialJobs.list(caseId), ocrJobs: await ocr.list(request, caseId) })
    }
    const body = (await request.json()) ?? {}
    if (body.ocr) return json({ ok: true, job: await ocr.start(request, body) })
    const caseId = body.caseId ?? body.case_id
    let directoryScope
    if (body.directories !== undefined || body.storage === 'registry') {
      const selection = body.directories ?? body.paths
      if (!Array.isArray(selection) || !selection.length || (body.directories !== undefined && body.paths !== undefined)) throw workspaceError('请选择明确的案卷目录或案内文件', 400)
      const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: caseId }), { requestHeaders: request.headers, signal: request.signal })
      if (owner.case?.id !== caseId) throw workspaceError('案件归属不符', 403)
      const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', { method: 'POST', requestHeaders: request.headers, signal: request.signal, body: { caseId, resourceId: caseId, resourceType: 'case', action: 'edit' } })
      if (!grant.allowed || grant.caseId !== caseId) throw workspaceError('无本案材料处理权限', 403)
      const registry = body.storage === 'registry', { root } = registry ? readRegistryWorkspace(caseId) : readWorkspacePath(caseId)
      for (const p of selection) if (typeof p !== 'string' || !isAbsolute(p) || resolveInside(root, p) !== resolve(p)) throw workspaceError('请选择本案内真实路径', 400)
      directoryScope = { root, registry }
    }
    const res = await materialJobs.submit({ caseId, paths: body.paths, directories: body.directories, directoryScope, configVersion: body.configVersion ?? (process.env.JUSCITE_LAYOUT_HOME ? 'ppstructure-v3.6.0' : undefined) })
    return json({ ok: true, reused: res.reused === true, job: res.job })
  }))
  apiRoute('/materials/job', ['GET', 'HEAD'], materialRoute(async req => {
    const sp = new URL(req.url).searchParams, id = sp.get('id')
    if (!id) throw workspaceError('缺少作业 id', 400)
    return id.startsWith('ocr-') ? json({ ok: true, job: await ocr.get(req, sp.get('caseId'), id) }) : json({ ok: true, ...materialJobs.status(id) })
  }))
  mountSourcePageAndJobActions(env)
}

const COURT_LEAF_PATH = fileURLToPath(new URL('../upstream/workspace-oa-ref/court_document/cli.py', import.meta.url))
const COURT_ENV_ALLOW = new Set(['SYSTEMROOT', 'WINDIR', 'PATH', 'PATHEXT', 'COMSPEC', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'])

function runCourtLeaf(dataDir, request, { signal } = {}) {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) { reject(Object.assign(new Error('任务已取消'), { code: 'COURT_CANCELLED' })); return }
    const tmp = join(dataDir, 'workspace-data', 'material-jobs', 'court', 'tmp')
    mkdirSync(tmp, { recursive: true })
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => COURT_ENV_ALLOW.has(k))), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', TEMP: tmp, TMP: tmp }
    const child = spawn(officeRuntime().python, ['-I', '-B', '-X', 'utf8', COURT_LEAF_PATH], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env, cwd: dirname(COURT_LEAF_PATH) })
    let stdout = '', settled = false
    const failLeaf = (code, msg) => { if (!settled) { settled = true; reject(Object.assign(new Error(msg), { code })) } }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 8 * 1024 * 1024) { try { child.kill() } catch { /* ignore */ } failLeaf('COURT_LEAF_OUTPUT_TOO_LARGE', '法院文书同步叶子输出过大') } })
    child.on('error', err => failLeaf('COURT_LEAF_FAILED', err.message || '法院文书同步叶子启动失败'))
    child.on('close', () => {
      if (settled) return
      try {
        const value = JSON.parse(stdout || '{}')
        if (!value || typeof value !== 'object' || typeof value.ok !== 'boolean') return failLeaf('COURT_LEAF_INVALID', '法院文书同步叶子返回格式错误')
        settled = true; resolvePromise(value)
      } catch { failLeaf('COURT_LEAF_INVALID', '法院文书同步叶子输出异常') }
    })
    const onAbort = () => { try { child.kill() } catch { /* ignore */ } }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('close', () => signal?.removeEventListener('abort', onAbort))
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(request))
  })
}

function mountCaptchaAndCourtRoutes(ctx, { dataDir, apiRoute, json, materialJobs }) {
  apiRoute('/material-jobs/captcha', ['GET', 'HEAD'], materialRoute(async req => json({ ok: true, task: materialJobs.captcha.get({ id: new URL(req.url).searchParams.get('id') ?? '', owner: actorFromRequest(ctx, req) }) })))
  apiRoute('/material-jobs/captcha/start', ['POST'], materialRoute(async req => {
    const b = (await req.json()) ?? {}, caseId = b.caseId ?? b.case_id
    if (typeof caseId !== 'string' || !caseId) throw Object.assign(workspaceError('缺少案件 id', 400), { code: 'captcha_case_required' })
    const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: caseId }), { requestHeaders: req.headers, signal: req.signal })
    if (owner.case?.id !== caseId) throw Object.assign(workspaceError('案件归属不符', 403), { code: 'captcha_case_denied' })
    const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', { method: 'POST', requestHeaders: req.headers, signal: req.signal, body: { caseId, resourceId: caseId, resourceType: 'case', action: 'view' } })
    if (!grant.allowed || grant.caseId !== caseId) throw Object.assign(workspaceError('无本案权限', 403), { code: 'captcha_case_denied' })
    return json({ ok: true, task: materialJobs.captcha.start({ caseId, owner: actorFromRequest(ctx, req), imageBase64: b.imageBase64, timeoutMs: b.timeoutMs ?? b.timeout_ms, title: b.title }) })
  }))
  apiRoute('/material-jobs/captcha/answer', ['POST'], materialRoute(async req => { const b = (await req.json()) ?? {}; return json({ ok: true, task: materialJobs.captcha.answer({ id: b.id, owner: actorFromRequest(ctx, req), answer: b.answer }) }) }))
  apiRoute('/material-jobs/captcha/cancel', ['POST'], materialRoute(async req => { const b = (await req.json()) ?? {}; return json({ ok: true, task: materialJobs.captcha.cancel({ id: b.id, owner: actorFromRequest(ctx, req) }) }) }))
  apiRoute('/material-jobs/captcha/auto', ['POST'], materialRoute(async req => { const b = (await req.json()) ?? {}; return json({ ok: true, ...await materialJobs.captcha.autoTry({ id: b.id, owner: actorFromRequest(ctx, req) }) }) }))
  const courtDocuments = createCourtDocumentService({ dataDir, runLeaf: (r, opts) => runCourtLeaf(dataDir, r, opts) })
  ctx.effect(() => () => courtDocuments.close())
  const courtRoute = handler => async req => {
    try { return await handler(req) } catch (error) {
      const st = Number(error?.status || error?.workspaceStatus) || 400
      return json({ ok: false, error: error instanceof Error ? error.message : String(error), ...(error?.code ? { code: error.code } : {}) }, st === 400 && error?.code ? 422 : st)
    }
  }
  const verifyCourtCase = async (caseId, req) => {
    if (typeof caseId !== 'string' || !caseId) return
    const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: caseId }), { requestHeaders: req.headers, signal: req.signal })
    if (owner.case?.id !== caseId) throw Object.assign(new Error('案件归属不符'), { code: 'court_case_denied', status: 403 })
    const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', { method: 'POST', requestHeaders: req.headers, signal: req.signal, body: { caseId, resourceId: caseId, resourceType: 'case', action: 'edit' } })
    if (!grant.allowed || grant.caseId !== caseId) throw Object.assign(new Error('无本案文书任务权限'), { code: 'court_case_denied', status: 403 })
  }
  apiRoute('/court-document/jobs', ['GET', 'HEAD'], courtRoute(async () => json({ ok: true, ...courtDocuments.list() })))
  apiRoute('/court-document/status', ['GET', 'HEAD'], courtRoute(async req => json({ ok: true, ...courtDocuments.status(new URL(req.url).searchParams.get('id') || '') })))
  apiRoute('/court-document/start', ['POST'], courtRoute(async req => { const b = (await req.json()) ?? {}; await verifyCourtCase(b.caseId, req); return json({ ok: true, ...await courtDocuments.runCourtDownload(b, actorFromRequest(ctx, req)) }) }))
  apiRoute('/court-document/resume', ['POST'], courtRoute(async req => { const b = (await req.json()) ?? {}, cur = courtDocuments.status(String(b.id || '')).job; await verifyCourtCase(cur.caseId, req); return json({ ok: true, ...await courtDocuments.resumeCourtDownload(String(b.id || ''), { ...b, actor: actorFromRequest(ctx, req) }) }) }))
  apiRoute('/court-document/receipt', ['POST'], courtRoute(async req => { const b = (await req.json()) ?? {}, cur = courtDocuments.status(String(b.id || '')).job; await verifyCourtCase(cur.caseId, req); return json({ ok: true, ...await courtDocuments.confirmReceipt(String(b.id || ''), { userConfirmed: b.userConfirmed === true, acknowledgeUnknown: b.acknowledgeUnknown === true, actor: actorFromRequest(ctx, req) }) }) }))
  apiRoute('/court-document/cancel', ['POST'], courtRoute(async req => json({ ok: true, ...courtDocuments.cancel(String(((await req.json()) ?? {}).id || '')) })))
}

export function mountMaterialJobsRoutes(ctx, env) {
  mountUploadAndBatchRoutes(ctx, env)
  mountMaterialJobsAndSourceRoutes(env)
  mountCaptchaAndCourtRoutes(ctx, env)
}
