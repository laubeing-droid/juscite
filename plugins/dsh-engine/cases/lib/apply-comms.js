/** Comms, interviews, TTS, memo/evidence tools, and brief/analysis route mounting for cases/index.js. */
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { NamedApiError, jsonResponse as json } from './shared.js'
import { mountInterviews, createInterviewLeaseService, mountInterviewTts } from '../interviews.js'
import { createAnalysisService } from '../analysis.js'
import { createCaseAnalysisService } from '../case-analysis.js'
import { createInterviewChannels } from '../interview-channels.js'
import { mountChannels } from '../upstream/intake-channels/index.js'
import { mountIntakeAgent } from '../intake-agent.js'

const str = (v, fb = '') => (typeof v === 'string' ? v : fb)

function findFfmpegPath(config) {
  const candidates = [config?.ffmpegPath, process.env.JUSCITE_VIDEO_FFMPEG_PATH, process.env.JUSCITE_FFMPEG_PATH,
    ...(process.platform === 'win32' && process.arch === 'x64' ? [fileURLToPath(new URL('../../workspace/video/vendor/ffmpeg/win32-x64/ffmpeg.exe', import.meta.url))] : [])]
  const winget = join(homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages')
  if (existsSync(winget)) {
    for (const entry of readdirSync(winget).filter((n) => n.startsWith('Gyan.FFmpeg_'))) {
      try { for (const ver of readdirSync(join(winget, entry))) candidates.push(join(winget, entry, ver, 'bin', 'ffmpeg.exe')) } catch {}
    }
  }
  return candidates.find((p) => p && existsSync(p)) || null
}

function mountInterviewSupplementRoutes(registry, apiRoute, interviews) {
  const supplementRoute = (path, method, handler) => apiRoute(path, [method], async (request) => {
    try {
      if (request.headers.get('sec-fetch-site') === 'cross-site' || (request.headers.has('origin') && request.headers.get('origin') !== new URL(request.url).origin)) {
        throw new NamedApiError('forbidden', '请求来源无效', 403)
      }
      if (method === 'POST' && !/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new NamedApiError('invalid_body', '需要 JSON', 415)
      const input = method === 'GET' ? Object.fromEntries(new URL(request.url).searchParams) : await request.json()
      return json({ ok: true, ...await registry.access.asActor(request.signal, (actor) => handler(input, actor, request.signal)) })
    } catch (error) {
      if (error instanceof NamedApiError) return json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status || 400)
      return json({ ok: false, code: 'communication_failed', message: '通信操作未完成，请核对记录' }, 503)
    }
  })
  const routes = [
    ['/interviews/kv/set', 'POST', (i, actor) => interviews.kvSet({ ...i, actor })],
    ['/interviews/kv/get', 'GET', (i, actor) => interviews.kvGet({ ...i, actor })],
    ['/interviews/kv/delete', 'POST', (i, actor) => interviews.kvDelete({ ...i, actor })],
    ['/interviews/kv/keys', 'GET', (i, actor) => interviews.kvKeys({ ...i, actor })],
    ['/interviews/kv/defined', 'GET', (i, actor) => interviews.kvDefined({ ...i, actor })],
    ['/interviews/jobs/start', 'POST', (i, actor) => interviews.actionStart({ ...i, actor })],
    ['/interviews/jobs/get', 'GET', (i, actor) => interviews.actionGet({ ...i, actor })],
    ['/interviews/chat/post', 'POST', (i, actor) => interviews.chatPost({ ...i, actor })],
    ['/interviews/chat/list', 'GET', (i, actor) => interviews.chatList({ ...i, actor })],
    ['/interviews/tts', 'POST', (i, actor, signal) => interviews.speakQuestion({ ...i, actor, signal })],
    ['/interviews/debug/variables', 'GET', (i, actor, signal) => interviews.debugVariables({ ...i, actor, signal })],
  ]
  for (const [path, method, run] of routes) supplementRoute(path, method, run)
}

function mountMemoAndCorrectTools(ctx, registry, reviewMemo, materialPages) {
  ctx.tools.register(defineTool({
    name: 'memo_generate',
    description: '启动阅卷笔录生成任务（真实后台作业，返回可查任务 ID）：按所选材料与审查尺度生成结构化笔录，言词材料忠实转录、其他材料保真结构化摘要。用于生成正式阅卷笔录；不要在聊天中手工拼长文档。',
    parameters: { caseId: { type: 'string', required: true }, materials: { type: 'array', required: true, description: '[{volume,materialId,type}]，type∈言词/文书/表格/图片' }, template: { type: 'string', description: 'academic/litigation/legal-default，默认 litigation' }, scale: { type: 'string', description: '逐页核读/争点核对/证据审查，默认逐页核读' } },
    async execute(args, exec) {
      return registry.access.asActor(exec.signal, async (actor) => {
        const task = await reviewMemo.dispatch({ caseId: str(args?.caseId), action: 'start', materials: args?.materials, template: args?.template, scale: args?.scale }, actor, exec.signal)
        return { taskId: task.id, status: task.status, outputRevision: task.outputRevision, volumes: task.volumes?.length ?? 0, note: '任务 ID 可用 memo_get / evidence_status 查询进度；未产物不造路径' }
      })
    },
    presentCall: () => ({ card: 'generic', title: '生成阅卷笔录', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'memo_list', description: '列出本人当前案件的阅卷笔录生成任务（只读监控，不启动也不取消任务）。',
    parameters: { caseId: { type: 'string', required: true } },
    execute: (args, exec) => registry.access.asActor(exec.signal, (actor) => reviewMemo.dispatch({ caseId: str(args?.caseId), action: 'list' }, actor, exec.signal)),
    presentCall: () => ({ card: 'generic', title: '阅卷任务列表', kind: 'read' }),
  }))
  const memoStatusTool = (name, description) => ctx.tools.register(defineTool({
    name, description, parameters: { caseId: { type: 'string', required: true }, id: { type: 'string', required: true, description: '阅卷笔录任务 ID' } },
    execute: (args, exec) => registry.access.asActor(exec.signal, async (actor) => {
      const { task } = await reviewMemo.dispatch({ caseId: str(args?.caseId), id: str(args?.id), action: 'status' }, actor, exec.signal)
      return { id: task.id, status: task.status, completed: task.completed, coverage: task.coverage ?? null, document: task.document ?? null }
    }),
    presentCall: () => ({ card: 'generic', title: '阅卷任务进度', kind: 'read' }),
  }))
  memoStatusTool('memo_get', '按任务 ID 读取单个阅卷笔录生成任务的详细进度与输出（未产物不造路径）.')
  memoStatusTool('evidence_status', '兼容别名：查询阅卷笔录生成任务状态和输出文件路径（与 memo_get 同一任务查询，同状态）.')
  ctx.tools.register(defineTool({
    name: 'evidence_correct',
    description: '更正证据材料元数据（材料类别/证明目的等标签，仅元数据，带 before/after 审计，不改原始 PDF 字节）。OCR/边界误判的类型更正用本工具；用户明确要求修改后才传 confirmed=true 写入。',
    parameters: {
      caseId: { type: 'string', required: true }, volume_id: { type: 'string', required: true, description: '卷宗/材料原件 ID' },
      material_id: { type: 'string', required: true, description: '要更正的材料条目 ID' }, category: { type: 'string', description: '新的材料类别（如 笔录）' },
      purposes: { type: 'array', items: { type: 'string' }, description: '新的证明目的列表' }, reason: { type: 'string', required: true, description: '更正原因（审计留痕）' },
      expectedRevision: { type: 'number', required: true, description: '卷目当前版本（CAS）' }, confirmed: { type: 'boolean', description: '默认 false 只预览；true 才写入' },
    },
    execute: (args, exec) => registry.access.asActor(exec.signal, async (actor) => {
      const caseId = str(args?.caseId), volumeId = str(args?.volume_id), operations = []
      if (typeof args?.category === 'string' && args.category.trim()) operations.push({ action: 'reclassify', id: str(args?.material_id), category: args.category.trim() })
      if (Array.isArray(args?.purposes) && args.purposes.length) operations.push({ action: 'purposes', id: str(args?.material_id), purposes: args.purposes.map(String) })
      if (!operations.length) throw new NamedApiError('invalid_request', '请至少提供 category 或 purposes 之一', 400)
      const catalog = await materialPages.dispatch('catalog', { caseId, volumeId }, actor, exec.signal)
      if (Number.isSafeInteger(args?.expectedRevision) && args.expectedRevision !== catalog.revision) throw new NamedApiError('material_changed', '卷目已被另一窗口修改，请重新预览', 409)
      const input = { caseId, volumeId, reason: str(args?.reason), expectedRevision: catalog.revision, sourceSha256: catalog.sourceSha256 }
      const op = operations.length === 1 ? operations[0].action : 'batch', payload = op === 'batch' ? { ...input, operations } : { ...input, ...operations[0] }
      if (args?.confirmed !== true) return materialPages.dispatch(op, { ...payload, preview: true }, actor, exec.signal)
      const { ok, ...previewed } = await materialPages.dispatch(op, { ...payload, preview: true }, actor, exec.signal)
      return materialPages.dispatch(op, { ...payload, previewed }, actor, exec.signal)
    }),
    presentCall: () => ({ card: 'generic', title: '更正材料元数据', kind: 'edit' }),
  }))
}

export function createDocsClient(comms) {
  return {
    async createDocument(body) {
      const res = await comms.internal('docs/documents/create', body)
      if (!res?.document) throw new NamedApiError('dependency_invalid', 'docs 未返回文书', 502)
      return res.document
    },
    async getDocument(id, revision) {
      const q = new URLSearchParams({ id: String(id ?? '') })
      if (revision !== undefined) q.set('revision', String(revision))
      const res = await comms.internal('docs/documents/get?' + q.toString())
      if (!res?.document) throw new NamedApiError('dependency_invalid', 'docs 未返回文书', 502)
      return res.document
    },
    async updateDocument(body) {
      const res = await comms.internal('docs/documents/update', body)
      if (!res?.document) throw new NamedApiError('dependency_invalid', 'docs 未返回文书', 502)
      return res.document
    },
    async saveReviewDraft(body) {
      const res = await comms.internal('docs/case-review/draft', body)
      if (!res?.documentId) throw new NamedApiError('dependency_invalid', 'docs 未返回阅卷草稿版本', 502)
      return res
    },
  }
}

export function mountInterviewsAndTools(ctx, { config, registry, comms, evidenceStore, apiRoute, reviewMemo, materialPages, requests, mail, intake }) {
  const interviews = mountInterviews(ctx, { db: registry.cases.db, apiRoute, json, cases: registry.cases, comms, defineTool })
  mountInterviewSupplementRoutes(registry, apiRoute, interviews)
  mountInterviewTts(ctx, { cases: registry.cases, keychain: ctx.keychain, ffmpegPath: findFfmpegPath(config), apiRoute, json, access: registry.access })
  mountMemoAndCorrectTools(ctx, registry, reviewMemo, materialPages)
  const docsClient = createDocsClient(comms)
  const analysisService = createAnalysisService({ db: evidenceStore.db, docs: docsClient })
  const caseAnalysisService = createCaseAnalysisService({ db: registry.cases.db, docs: docsClient })
  const interviewLeaseService = createInterviewLeaseService({ db: registry.cases.db })
  const caseScopedRoute = (path, method, permission, op) => comms.route(path, method, async (input, actor, signal) => {
    const caseId = typeof input?.caseId === 'string' ? input.caseId.trim() : ''
    if (caseId) await registry.access.must(caseId, permission)
    return op(input, actor, signal)
  })
  caseScopedRoute('/brief-edits/apply', 'POST', 'edit', (i, a) => analysisService.applyManualBriefEdit({ ...i, operator: i.operator ?? a?.principalId ?? '' }))
  caseScopedRoute('/brief-edits/revoke', 'POST', 'edit', (i, a) => analysisService.revokeManualBriefCorrection({ ...i, operator: i.operator ?? a?.principalId ?? '' }))
  caseScopedRoute('/brief-edits/list', 'GET', 'view', (i) => analysisService.listBriefEdits(i))
  caseScopedRoute('/analysis/opinion', 'POST', 'edit', (i, _a, s) => caseAnalysisService.renderOpinion({ ...i, signal: s }))
  caseScopedRoute('/analysis/review-draft', 'POST', 'edit', (i, _a, s) => {
    const action = typeof i?.action === 'string' ? i.action : 'compose'
    if (action === 'compose' || action === 'draft') return caseAnalysisService.composeReviewDraft({ ...i, signal: s })
    if (action === 'save' || action === 'persist') return caseAnalysisService.persistDraft(i)
    throw new NamedApiError('invalid_request', 'action 仅支持 compose 或 save', 400)
  })
  for (const [path, method, perm, op] of [
    ['/interviews/claim', 'POST', 'edit', (i) => interviewLeaseService.claimEditor(i)],
    ['/interviews/heartbeat', 'POST', 'edit', (i) => interviewLeaseService.heartbeat(i)],
    ['/interviews/checkout', 'POST', 'edit', (i) => interviewLeaseService.checkout(i)],
    ['/interviews/save-answer', 'POST', 'edit', (i) => interviewLeaseService.saveAnswer(i)],
    ['/interviews/exclusive', 'POST', 'edit', (i) => interviewLeaseService.configureForm(i)],
    ['/interviews/lease-status', 'GET', 'view', (i) => interviewLeaseService.leaseStatus(i)],
  ]) caseScopedRoute(path, method, perm, op)

  const channels = mountChannels(ctx, comms, requests, mail, createInterviewChannels(comms.db, interviews))
  mountIntakeAgent(ctx, defineTool, comms, requests, channels, mail)
  const intakeSources = () => {
    const current = intake.notificationSources()
    const principal = registry.access.state()?.actor || (!registry.access.team && { organizationId: 'local', principalId: 'local' })
    if (!principal) return current
    const match = (scope) => { const [org, cid, person] = JSON.parse(scope); return principal.organizationId === org && (cid ? registry.access.visible(cid) : person === principal.principalId) }
    for (const r of comms.db.prepare("SELECT * FROM legal_service_requests WHERE state IN ('new','waiting') AND target_date!=''").all()) {
      if (match(r.scope)) current.intake.push({ id: r.id, title: r.subject, caseId: r.case_id, due: r.target_date, route: 'case-intake-board' })
    }
    for (const r of comms.db.prepare("SELECT f.*,s.id AS session_id FROM interview_forms f JOIN interview_sessions s ON f.id=s.form_id WHERE s.state='active' AND f.expires_at>? AND f.owner=?").all(Date.now(), principal.principalId)) {
      if (match(r.scope)) current.intake.push({ id: r.session_id, title: r.title, caseId: r.case_id, due: new Date(r.expires_at).toISOString().slice(0, 10), route: 'case-interviews' })
    }
    return current
  }
  return { docsClient, intakeSources }
}
