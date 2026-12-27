import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { structuredPath, extractFileDetailed, DOC_WORKER_EXTRACTOR_VERSION, revisionKey } from '../extract.mjs'
import { discoverWorkspaceRoots, workspaceRootStatus, relocatePreview, relocateWorkspaceRoot } from '../intake.js'
import { readMaterialSegment } from '../materials.js'
import { createResourcePolicies, mountResourcePolicyRoutes, createResourceScopes, mountResourceScopeRoutes } from '../resources.js'
import { mountResearchExtensions, loopback } from '../research.js'
import { createResearchLog, appendLogSection, replyToAnnotation, readLog } from '../research-log.js'
import { nowIso } from '../lib/shared.js'
import { WORKSPACE_SUBDIRS, LIMITS, str, workspaceError, workspaceRootError, readWorkspacePath, resolveInside, ensureWorkspaceDirs, readRootRegistry, setRootRegistry, describeWorkspaceRoot, caseAutofill, redactCaseDocx } from './ws-paths.js'
import { walk, readTextFile, searchWorkspace, buildResearchProjection, readResearch, saveResearch, recordMaterialState, describeBackends } from './ws-files.js'

function mountFileAndHealthRoutes({ apiRoute, json, durationDb, materialsStore }) {
  apiRoute('/diagnostics/health', ['GET'], () => {
    const started = performance.now()
    try { durationDb.prepare('SELECT 1 FROM task_duration LIMIT 1').get(); return json({ status: 'ok', elapsedMs: Math.round(performance.now() - started) }) }
    catch { return json({ status: 'down', elapsedMs: Math.round(performance.now() - started), errorCode: 'workspace_db_unavailable' }) }
  })
  apiRoute('/files', ['GET', 'HEAD'], async request => {
    const url = new URL(request.url), found = readWorkspacePath(url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '')
    const start = resolveInside(found.root, url.searchParams.get('subpath') ?? '')
    if (!existsSync(start)) throw workspaceError(`子目录不存在: ${url.searchParams.get('subpath')}`, 404)
    const mode = url.searchParams.get('mode') === 'scan' ? 'scan' : 'list', limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 200, 1), LIMITS.files)
    const walkResult = await walk(found.root, start, { limit, depth: LIMITS.depth, mode })
    if (mode === 'scan') {
      if (walkResult.ok === false) return json({ ok: false, mode: 'scan', error: walkResult.error, path: walkResult.path, code: walkResult.code, retryable: true, message: '目录不可读，请重选或授权后重试', root: found.root, count: walkResult.entries.length, entries: walkResult.entries, errors: walkResult.errors }, 403)
      const entries = walkResult.entries
      return json({ ok: true, mode: 'scan', root: found.root, count: entries.length, entries, candidates: entries.filter(e => !e.is_dir && e.extractable), errors: walkResult.errors })
    }
    return json({ ok: true, root: found.root, count: walkResult.length, entries: walkResult })
  })
  apiRoute('/file', ['GET', 'HEAD'], async request => {
    const url = new URL(request.url), caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
    const found = readWorkspacePath(caseId), target = resolveInside(found.root, url.searchParams.get('path') ?? '')
    if (!existsSync(target)) throw workspaceError(`文件不存在: ${url.searchParams.get('path')}`, 404)
    const relPath = relative(found.root, target).split(sep).join('/'), hasOffset = url.searchParams.has('offset')
    const rawMax = url.searchParams.has('maxBytes') ? Number(url.searchParams.get('maxBytes')) : null
    if (hasOffset || (rawMax !== null && rawMax < 1024)) {
      const seg = await readMaterialSegment(found.root, relPath, hasOffset ? Number(url.searchParams.get('offset')) : 0, rawMax ?? LIMITS.readBytes)
      return json({ ...seg, ok: true, document_ref: materialsStore.documentRefFor(caseId, relPath, { coverage: seg.has_more ? 'partial' : 'full' }) })
    }
    const res = await readTextFile(found.root, target, url.searchParams.get('maxBytes'))
    return json({ ok: true, ...res, offset: 0, next_offset: res.preview_bytes, has_more: res.truncated, document_ref: materialsStore.documentRefFor(caseId, relPath, { coverage: res.truncated ? 'partial' : 'full' }) })
  })
  apiRoute('/search', ['GET', 'HEAD'], async request => {
    const url = new URL(request.url), found = readWorkspacePath(url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '')
    return json({ ok: true, ...await searchWorkspace(found.root, url.searchParams.get('q') ?? '', url.searchParams.get('limit')) })
  })
}

function mountRelocateAndResourceRoutes(ctx, { apiRoute, json, dataDir, folderWatcher }) {
  apiRoute('/roots/remove', ['POST'], async request => {
    const workspaceId = str(((await request.json()) ?? {}).workspaceId)
    if (!workspaceId) throw workspaceRootError('workspace_root_required', '缺少 workspaceId', 400)
    const entries = readRootRegistry(), target = entries.find(e => e.workspaceId === workspaceId)
    if (!target) throw workspaceRootError('workspace_root_not_found', '找不到该工作区：' + workspaceId, 404)
    if (target.active === true) throw workspaceRootError('workspace_root_active', '当前活动根不能移除；请先显式切换到其他根', 409)
    setRootRegistry(entries.filter(e => e.workspaceId !== workspaceId))
    if (folderWatcher.isWatching(target.root)) await folderWatcher.stop(target.root)
    return json({ ok: true, removed: workspaceId, filesDeleted: 0, message: '仅取消登记，不删除任何材料文件' })
  })
  apiRoute('/roots/relocate', ['POST'], async request => {
    const body = (await request.json()) ?? {}, workspaceId = str(body.workspaceId), entries = readRootRegistry()
    const target = workspaceId ? entries.find(e => e.workspaceId === workspaceId) : null
    if (workspaceId && !target) throw workspaceRootError('workspace_root_not_found', '找不到该工作区：' + workspaceId, 404)
    const oldRoot = target?.root ?? (typeof body.oldRoot === 'string' ? body.oldRoot : '')
    if (!oldRoot) throw workspaceRootError('workspace_root_required', '缺少 workspaceId 或原根路径', 400)
    if (body.confirm !== true) {
      try { return json({ ok: true, ...relocatePreview({ oldRoot, newRoot: body.newRoot, refs: body.refs, dataDir: process.env.JUSCITE_DATA_DIR }), preview: true }) }
      catch (error) { throw workspaceRootError(error?.code || 'relocate_preview_failed', error?.message || '搬迁预览失败', Number(error?.status) || 400, error?.partial ? { partial: error.partial } : {}) }
    }
    try {
      const result = relocateWorkspaceRoot({ dataDir: process.env.JUSCITE_DATA_DIR, workspaceId: workspaceId || undefined, oldRoot: target ? undefined : oldRoot, newRoot: body.newRoot, expectedRoot: body.expectedRoot, refs: body.refs })
      if (target && folderWatcher.isWatching(oldRoot)) { await folderWatcher.stop(oldRoot); try { await folderWatcher.start(result.newRoot, { caseId: target.workspaceId }) } catch { /* ignore */ } }
      return json(result)
    } catch (error) { throw workspaceRootError(error?.code || 'relocate_failed', error?.message || '搬迁重指失败', Number(error?.status) || 400, { ...(error?.partial ? { partial: error.partial } : {}), ...(error?.currentRoot ? { currentRoot: error.currentRoot } : {}) }) }
  })
  const resourcePolicies = createResourcePolicies({ dataDir })
  ctx.effect(() => () => resourcePolicies.close())
  mountResourcePolicyRoutes({ apiRoute, json, policies: resourcePolicies })
  mountResourceScopeRoutes({ apiRoute, json, scopes: createResourceScopes({ dataDir, defaultRoots: () => [] }) })
}

function mountRootManagementRoutes(ctx, env) {
  const { apiRoute, json, folderWatcher } = env
  apiRoute('/roots', ['GET', 'HEAD'], async request => {
    const url = new URL(request.url), entries = readRootRegistry(), registered = entries.map(describeWorkspaceRoot), active = registered.find(e => e.active) ?? null
    const scanRoots = url.searchParams.getAll('scan').flatMap(v => v.split(',')).map(v => v.trim()).filter(Boolean)
    const discovery = scanRoots.length > 0 ? discoverWorkspaceRoots({ roots: scanRoots, registered: entries }) : { discovered: [], candidates: [], warnings: [], scannedRoots: 0 }
    return json({ ok: true, activeWorkspaceId: active?.workspaceId ?? null, activeRoot: active?.root ?? null, registered, missing: registered.filter(e => e.status !== 'available'), discovered: discovery.discovered.filter(e => !registered.some(r => r.workspaceId === e.workspaceId || r.root.toLowerCase() === e.root.toLowerCase())), candidates: discovery.candidates, warnings: discovery.warnings, scannedRoots: discovery.scannedRoots })
  })
  apiRoute('/roots/register', ['POST'], async request => {
    const body = (await request.json()) ?? {}, raw = typeof body.root === 'string' ? body.root.trim() : ''
    if (raw === '' || !isAbsolute(raw)) throw workspaceRootError('workspace_root_invalid', '请选择本机绝对目录作为工作区根', 400)
    let root
    try { root = realpathSync(raw) } catch (error) { const c = error?.code || 'ENOENT'; throw workspaceRootError(c === 'EACCES' || c === 'EPERM' ? 'workspace_root_unreadable' : 'workspace_root_missing', '所选工作区根不存在或不可访问（' + c + '）', c === 'EACCES' || c === 'EPERM' ? 403 : 400) }
    if (!statSync(root).isDirectory()) throw workspaceRootError('workspace_root_invalid', '所选路径不是目录', 400)
    let marker = null; try { marker = JSON.parse(readFileSync(join(root, 'workspace.json'), 'utf8')) } catch { /* ignore */ }
    const entries = readRootRegistry(), existing = entries.find(e => e.root.toLowerCase() === root.toLowerCase())
    if (existing) {
      let changed = false
      if (typeof body.label === 'string' && body.label !== '' && body.label !== existing.label) { existing.label = body.label; changed = true }
      if (Array.isArray(body.caseIds)) { existing.caseIds = body.caseIds.filter(id => typeof id === 'string' && id !== ''); changed = true }
      if (changed) setRootRegistry(entries)
      return json({ ok: true, workspace: describeWorkspaceRoot(existing), reused: true })
    }
    const workspaceId = (typeof body.workspaceId === 'string' && body.workspaceId.trim()) || (typeof marker?.workspaceId === 'string' && marker.workspaceId.trim()) || ('ws-' + createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex').slice(0, 12))
    if (entries.some(e => e.workspaceId === workspaceId)) throw workspaceRootError('workspace_id_conflict', 'workspaceId 已被其他根占用', 409)
    const entry = { workspaceId, root, label: typeof body.label === 'string' && body.label !== '' ? body.label : (typeof marker?.name === 'string' ? marker.name : basename(root)), active: body.active === true, ...(Array.isArray(body.caseIds) ? { caseIds: body.caseIds.filter(id => typeof id === 'string' && id !== '') } : {}) }
    if (entry.active) for (const row of entries) row.active = false
    entries.push(entry); setRootRegistry(entries)
    return json({ ok: true, workspace: describeWorkspaceRoot(entry), reused: false })
  })
  apiRoute('/roots/switch', ['POST'], async request => {
    const body = (await request.json()) ?? {}, workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : ''
    if (!workspaceId) throw workspaceRootError('workspace_root_required', '缺少 workspaceId', 400)
    const entries = readRootRegistry(), target = entries.find(e => e.workspaceId === workspaceId)
    if (!target) throw workspaceRootError('workspace_root_not_found', '找不到该工作区：' + workspaceId, 404)
    const health = workspaceRootStatus(target.root)
    if (health.status !== 'available') throw workspaceRootError(health.status === 'missing' ? 'workspace_root_missing' : 'workspace_root_unreadable', '工作区根当前' + (health.status === 'missing' ? '失踪' : '不可读') + '（' + health.code + '），不能切换到该根', 409)
    const previous = entries.find(e => e.active === true && e.workspaceId !== workspaceId) ?? null
    for (const entry of entries) entry.active = entry.workspaceId === workspaceId
    target.lastSeen = nowIso(); setRootRegistry(entries)
    let stoppedWatcher = false
    if (previous && previous.workspaceId !== workspaceId && folderWatcher.isWatching(previous.root)) { await folderWatcher.stop(previous.root); stoppedWatcher = true }
    return json({ ok: true, activeWorkspaceId: workspaceId, workspace: describeWorkspaceRoot(target), previousWorkspaceId: previous?.workspaceId ?? null, stoppedWatcher, preserved: { threads: true, materialIds: true } })
  })
  mountRelocateAndResourceRoutes(ctx, env)
}

async function handleStructuredExtract({ parsing, parseOwner, dataDir, json }, request, url) {
  const { caseId, requestId, materialId, operation } = Object.fromEntries(url.searchParams)
  const key = await parseOwner(request, caseId, requestId)
  if (parsing.has(key)) throw workspaceError('任务编号正在使用', 409)
  const controller = new AbortController(), signal = AbortSignal.any([controller.signal, request.signal])
  const { promise: finished, resolve: end } = Promise.withResolvers()
  parsing.set(key, { controller, finished })
  try {
    const check = async () => {
      const res = await loopback('/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId=' + encodeURIComponent(caseId), { requestHeaders: request.headers, signal })
      const row = res.evidence?.find(r => r.caseId === caseId && r.id === materialId)
      if (!row?.fileName || basename(row.fileName) !== row.fileName) throw workspaceError('本案材料不可用', 404)
      return row
    }
    const evidence = await check()
    const root = process.env.JUSCITE_EVIDENCE_ROOT || (process.env.JUSCITE_EVIDENCE_DB ? join(dirname(process.env.JUSCITE_EVIDENCE_DB), 'juscite.evidence.board') : join(dataDir, 'modules', 'juscite.evidence.board'))
    const target = resolveInside(root, join('cases', caseId, 'evidence', evidence.fileName)), before = await stat(target)
    if (!before.isFile() || before.size !== evidence.size || before.size > 20 * 1024 * 1024) throw workspaceError('原件已变化或超过 20 MB', 409)
    const result = await structuredPath(target, signal, operation), current = await check(), after = await stat(target)
    signal.throwIfAborted()
    if (current.fileName !== evidence.fileName || current.sha256 !== evidence.sha256 || before.mtimeMs !== after.mtimeMs || before.size !== after.size) throw workspaceError('材料已变化，请重新读取', 409)
    return json({ ok: true, requestId, caseId, materialId, result })
  } catch (error) {
    if (signal.aborted) return json({ ok: false, code: 'extract_cancelled', error: '本次解析已取消', requestId }, 409)
    return json({ ok: false, code: error.code || 'extract_failed', requestId, error: error.message }, error.workspaceStatus || 400)
  } finally { parsing.delete(key); end() }
}

async function handleFileExtract(ctx, { materialsStore, json }, request, url) {
  const caseId = url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? ''
  const found = readWorkspacePath(caseId), target = resolveInside(found.root, url.searchParams.get('path') ?? '')
  if (!existsSync(target)) throw workspaceError(`文件不存在: ${url.searchParams.get('path')}`, 404)
  if ((await stat(target)).isDirectory()) throw workspaceError('目标是目录，不是文件', 400)
  const buffer = await readFile(target), materialPath = relative(found.root, target).split(sep).join('/'), bufferRevision = revisionKey(buffer)
  await recordMaterialState(materialPath, bufferRevision, 'processing')
  let extracted
  try {
    extracted = await extractFileDetailed(buffer, target, {
      signal: request.signal,
      startPage: url.searchParams.has('startPage') ? Number(url.searchParams.get('startPage')) : undefined,
      endPage: url.searchParams.has('endPage') ? Number(url.searchParams.get('endPage')) : undefined,
      backend: url.searchParams.get('backend') ?? undefined,
      fetchExternal: (chosen, init) => { ctx.connection.assertOutbound(new URL(chosen).hostname); return fetch(chosen, { ...init, redirect: 'error' }) },
    })
  } catch (error) { await recordMaterialState(materialPath, bufferRevision, 'failed', { error: error instanceof Error ? error.message : String(error) }); throw workspaceError(error instanceof Error ? error.message : String(error), 400) }
  const status = extracted.needs_ocr === true ? 'needs_ocr' : extracted.quality.status === 'no_readable_text' ? 'failed' : extracted.truncated || extracted.total_chars_exact === false ? 'partial' : 'ready'
  await recordMaterialState(materialPath, extracted.revision, status, { extractorVersion: extracted.extractorVersion, quality: extracted.quality, ...(status === 'needs_ocr' ? { error: '存在无文本层且缺 OCR 引擎的页' } : {}) })
  const limit = Math.min(Math.max(Number(url.searchParams.get('maxChars')) || 120000, 1000), 400000), truncated = extracted.truncated || extracted.text.length > limit
  return json({
    ok: true, path: materialPath, kind: extracted.kind, bytes: extracted.bytes, chars: extracted.text.length, pages: extracted.page_count ?? extracted.pages?.length ?? 0,
    quality: extracted.quality, total_chars: extracted.total_chars ?? extracted.text.length, total_chars_exact: extracted.total_chars_exact ?? true, covered_pages: extracted.covered_pages ?? [],
    ...(extracted.next_page && { next_page: extracted.next_page }), ...(truncated && { notice: extracted.notice ?? '[文本超出提取上限，已截断]' }),
    page_texts: extracted.pages ?? [], sheets: extracted.sheets ?? [], footnotes: extracted.footnotes ?? [], coverage: extracted.coverage ?? [],
    encoding: extracted.encoding ?? '', needs_ocr: extracted.needs_ocr === true, truncated, extractor_version: extracted.extractorVersion, revision: extracted.revision,
    ...(extracted.degraded ? { degraded: extracted.degraded } : {}),
    document_ref: materialsStore.documentRefFor(caseId, materialPath, { coverage: (truncated || extracted.needs_ocr === true || (extracted.coverage ?? []).some(c => c.source === 'missing')) ? 'partial' : 'full', revision: extracted.revision }),
    text: truncated ? extracted.text.slice(0, limit) : extracted.text,
  })
}

function mountResearchRunRoutes(ctx, { apiRoute, json, dataDir, sessions, researchService, researchJobs }, durable, runHeaders) {
  apiRoute('/research/run', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const run = researchService.getResearchRun(new URL(request.url).searchParams.get('id') ?? '')
      if (run.manifest || run.mode === 'material-question') {
        const owner = await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(run.caseId), { requestHeaders: new Headers(ctx.connection.requestHeaders?.() ?? request.headers), signal: request.signal })
        if (owner.case?.id !== run.caseId) throw workspaceError('document_scope_denied', 403)
      }
      return json({ ok: true, run })
    }
    const body = (await request.json()) ?? {}, reqHdrs = new Headers(ctx.connection.requestHeaders?.() ?? request.headers)
    if (body.mode === 'material-question' || body.use_llm === false || body.offline === true) return json({ ok: true, run: await researchService.startMaterialQuestion(body, reqHdrs, request.signal) })
    if (body.mode === 'multi-expert') return json({ ok: true, run: await researchService.startLawReview({ ...body, requestHeaders: request.headers }) })
    if (str(body.resumeRunId ?? body.resume_run_id)) return json({ ok: true, run: await researchService.resumeResearchRun(body.resumeRunId ?? body.resume_run_id, body, runHeaders(), request.signal) })
    if (body.mode === 'single' || typeof body.query === 'string') {
      if (body.manifest || body.requiredSkillIds?.length) throw workspaceError('分阶段研究请移除未确认的方法清单', 400)
      const run = await durable.start({ ...body, mode: body.mode === 'strict' ? 'strict' : 'single' }, runHeaders(), request.signal)
      return json({ ok: true, run, runId: run.id })
    }
    const run = await researchService.startResearchRun({ documentIds: body.documentIds, materialThreadId: body.materialThreadId, requiredSkillIds: body.requiredSkillIds, manifest: body.manifest, signal: request.signal, requestHeaders: reqHdrs, caseId: body.caseId ?? body.case_id ?? '', request: str(body.request), mode: body.mode, scope: body.scope, fallbackModelId: body.fallbackModelId ?? body.fallback_model_id })
    return json(run.ok === false ? run : { ok: true, run })
  })
  apiRoute('/research/stop', ['POST'], async req => { const b = (await req.json()) ?? {}; return json({ ok: true, ...researchService.stopResearchRun(b.runId ?? b.run_id) }) })
  apiRoute('/research/event', ['GET', 'HEAD'], async req => { const u = new URL(req.url); return json({ ok: true, ...researchService.listResearchEvents(u.searchParams.get('runId') ?? u.searchParams.get('run_id') ?? '', { offset: Number(u.searchParams.get('offset')) || 0, ...(u.searchParams.get('limit') ? { limit: Number(u.searchParams.get('limit')) } : {}) }) }) })
  apiRoute('/research/note/update', ['POST'], async req => { const b = (await req.json()) ?? {}, r = await researchService.appendNoteRevision(b.runId ?? b.run_id, { section: b.section, content: b.content }, b.expectedRevision ?? b.expected_revision); return r?.code === 'record_changed' ? json({ ok: false, code: 'record_changed', revision: r.revision }, 409) : json({ ok: true, ...r }) })
  apiRoute('/research/memory-clues', ['GET', 'HEAD', 'POST'], async req => {
    if (req.method !== 'POST') { const q = new URL(req.url).searchParams, cid = str(q.get('caseId') ?? q.get('case_id')); if (!cid) throw workspaceError('缺少案件 id', 400); return json({ ok: true, switch: researchService.memoryClueSwitchState(cid, str(q.get('conversationId') ?? q.get('conversation_id'))) }) }
    const b = (await req.json()) ?? {}, cid = str(b.caseId ?? b.case_id); if (!cid) throw workspaceError('缺少案件 id', 400)
    if (Array.isArray(b.clues)) researchService.saveMemoryClues(cid, b.clues)
    const conv = str(b.conversationId ?? b.conversation_id), sw = b.enabled !== undefined ? researchService.setMemoryClueSwitch({ caseId: cid, conversationId: conv, enabled: b.enabled === true }) : researchService.memoryClueSwitchState(cid, conv)
    return json({ ok: true, switch: sw, ...(Array.isArray(b.clues) ? { cluesStored: researchService.listMemoryClues(cid).clues.length } : {}) })
  })
  apiRoute('/research/tasks', ['GET', 'HEAD'], async req => { const q = new URL(req.url).searchParams, tid = str(q.get('taskId') ?? q.get('id')); return tid ? json({ ok: true, task: researchService.getTaskHistory(tid) }) : json({ ok: true, tasks: researchService.listTaskHistory({ caseId: str(q.get('caseId') ?? q.get('case_id')) }) }) })
  apiRoute('/improve-prompt', ['POST'], async req => { const b = (await req.json()) ?? {}; return str(b.cancelRequestId ?? b.cancel_request_id) ? json({ ok: true, ...researchJobs.requestImprove(b.cancelRequestId ?? b.cancel_request_id) }) : json({ ok: true, ...await researchJobs.improvePrompt(str(b.surface), str(b.prompt), { requestId: typeof b.requestId === 'string' ? b.requestId : undefined }) }) })
  const rw = mountResearchExtensions(ctx, { dataDir, sessions, defineTool, apiRoute, json, loopback, requestHeaders: () => ctx.connection.requestHeaders?.() ?? {} })
  ctx.effect(() => () => rw.dispose())
}

function mountResearchHttpRoutes(ctx, env) {
  const { apiRoute, json, researchService } = env, durable = researchService.durable, runHeaders = () => new Headers(ctx.connection.requestHeaders?.() ?? {})
  apiRoute('/research', ['GET', 'HEAD'], async request => {
    const u = new URL(request.url), cid = u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? '', logOp = u.searchParams.get('logOp') ?? u.searchParams.get('log_op') ?? '', logPath = u.searchParams.get('logPath') ?? u.searchParams.get('log_path') ?? ''
    const record = await readResearch(cid), proj = buildResearchProjection(cid, record)
    if (!proj.ok) return json({ ok: false, code: proj.code, error: proj.error, projection: proj.projection }, 409)
    if (logOp === 'read' && logPath) { const log = await readLog(readWorkspacePath(cid).root, logPath); return json({ ok: log.ok, record, projection: proj.projection, log }, log.ok ? 200 : 500) }
    return json({ ok: true, record, projection: proj.projection })
  })
  apiRoute('/research/save', ['POST'], async request => {
    const body = (await request.json()) ?? {}, caseId = body.caseId ?? body.case_id ?? ''
    if (!str(caseId)) throw workspaceError('缺少案件 id', 400)
    const logOp = str(body.logOp ?? body.log_op)
    if (logOp) {
      const { root } = readWorkspacePath(caseId), lp = body.logPath || body.log_path
      if (logOp === 'create') { const c = await createResearchLog(root, caseId, body.taskId || body.task_id || 'task', body); return json({ ok: true, record: await saveResearch(caseId, { ...body, log_meta: c }), log: c }) }
      if (logOp === 'append') { const a = await appendLogSection(root, lp, body); return json({ ok: a.ok, record: await readResearch(caseId), log: a }, a.ok ? 200 : (a.code === 'log_changed' ? 409 : 500)) }
      if (logOp === 'reply') { const r = await replyToAnnotation(root, lp, body); return json({ ok: r.ok, record: await readResearch(caseId), log: r }, r.ok ? 200 : (r.code === 'log_changed' ? 409 : 400)) }
      if (logOp === 'read') { const r = await readLog(root, lp); return json({ ok: r.ok, record: await readResearch(caseId), log: r }, r.ok ? 200 : 500) }
    }
    return json({ ok: true, record: await saveResearch(caseId, body) })
  })
  apiRoute('/research/runs', ['GET'], () => json({ ok: true, runs: durable.list() }))
  apiRoute('/research/confirm-candidates', ['POST'], async req => json({ ok: true, run: await durable.confirm(await req.json(), runHeaders(), req.signal) }))
  apiRoute('/research/artifact', ['GET'], req => { const q = new URL(req.url).searchParams; return json({ ok: true, artifact: durable.artifact(q.get('runId'), q.get('artifactId')) }) })
  apiRoute('/research/events', ['GET'], req => { const q = new URL(req.url).searchParams; return json({ ok: true, ...durable.events(q.get('runId'), Number(q.get('after') ?? 0), Number(q.get('limit') ?? 50)) }) })
  apiRoute('/translate', ['GET', 'POST'], async req => {
    const run = req.method === 'GET' ? durable.read(new URL(req.url).searchParams.get('jobId')) : await durable.start({ ...await req.json(), mode: 'translate' }, runHeaders(), req.signal)
    if (run.mode !== 'translate') throw workspaceError('未找到译稿', 404)
    return json({ ok: true, jobId: run.id, run })
  })
  apiRoute('/translate/save', ['POST'], async req => json({ ok: true, run: await durable.save(await req.json(), runHeaders(), req.signal) }))
  mountResearchRunRoutes(ctx, env, durable, runHeaders)
}

function mountExtractAndResearchRoutes(ctx, config, env) {
  const { apiRoute, json, dataDir, access } = env
  const parsing = new Map()
  ctx.effect(() => () => { for (const row of parsing.values()) row.controller.abort() })
  const parseOwner = async (request, caseId, requestId) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(caseId || '') || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId || '')) throw workspaceError('请选择案件与解析任务', 400)
    const auth = await access.authorizeRequest(request)
    if (!auth.ok || (!auth.authenticated && (auth.enabled !== false || process.env.JUSCITE_TEAM_MODE === '1'))) throw workspaceError('请先登录', 403)
    return JSON.stringify([auth.principalId ?? 'personal', caseId, requestId])
  }
  apiRoute('/extract/cancel', ['POST'], async request => {
    const { caseId, requestId } = await request.json(), row = parsing.get(await parseOwner(request, caseId, requestId))
    if (!row) throw workspaceError('没有可取消的本案解析任务', 404)
    row.controller.abort(); await row.finished
    return json({ ok: true, requestId, status: 'cancelled' })
  })
  apiRoute('/extract', ['GET', 'HEAD'], async request => {
    const url = new URL(request.url)
    return url.searchParams.get('mode') === 'structured' ? handleStructuredExtract({ parsing, parseOwner, dataDir, json }, request, url) : handleFileExtract(ctx, env, request, url)
  })
  apiRoute('/extract/backends', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method !== 'POST') return json({ ok: true, ...describeBackends(config.parsing?.backends) })
    const backend = String(((await request.json()) ?? {}).backend ?? '')
    if (backend === 'local') return json({ ok: true, backend: 'local', available: true, extractorVersion: DOC_WORKER_EXTRACTOR_VERSION })
    const s = config.parsing?.backends?.[backend], serviceUrl = s?.service_url ?? s?.serviceUrl ?? ''
    return serviceUrl ? json({ ok: true, backend, available: true, serviceUrl, apiKey: s.api_key || s.apiKey ? 'keychain-reference' : undefined }) : json({ ok: true, backend, available: false, reason: 'unconfigured' }, 200)
  })
  apiRoute('/workspace/init', ['POST'], async request => { const b = (await request.json()) ?? {}, f = readWorkspacePath(b.caseId ?? b.case_id), created = await ensureWorkspaceDirs(f.root); return json({ ok: true, root: f.root, created, existing: WORKSPACE_SUBDIRS.filter(n => !created.includes(n)) }) })
  apiRoute('/redact-docx', ['POST'], async request => { const b = (await request.json()) ?? {}; return json({ ok: true, ...await redactCaseDocx(readWorkspacePath(b.caseId ?? b.case_id), b.path, b.output) }) })
  apiRoute('/autofill', ['POST'], async request => { const b = (await request.json()) ?? {}; return json({ ok: true, ...await caseAutofill(readWorkspacePath(b.caseId ?? b.case_id), b.path, { overwrite: b.overwrite === true }) }) })
  mountResearchHttpRoutes(ctx, env)
}

export function mountCoreFileAndResearchRoutes(ctx, config, env) {
  mountFileAndHealthRoutes(env)
  mountRootManagementRoutes(ctx, env)
  mountExtractAndResearchRoutes(ctx, config, env)
}
