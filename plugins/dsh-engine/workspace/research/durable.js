import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, openSync, closeSync, unlinkSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicJson } from '../research-record.js'
import { UUID_RE, wsError, sha256Hex, nowIso } from './core-utils.js'
import { launchDurableRun } from './durable-exec.js'

const DOCS_PREFIX = '/v1/dsh/plugin-api/api/juscite-docs/documents/'
const STAGE_NAMES = { single: ['范围', '检索', '草稿'], strict: ['范围', '证据包', '矩阵', '引用修补', '审计', '分节'] }

const excerptOf = (doc, i) => ({
  index: i + 1,
  document_id: doc.id,
  name: doc.title,
  revision: doc.revision,
  span: [0, Math.min(4000, doc.content.length)],
  quote: doc.content.slice(0, 4000),
})

function ensureLocal() {
  if (process.env.JUSCITE_TEAM_MODE === '1') throw wsError('团队研究作业未开放', 403)
}

function isClaimAlive(path) {
  const pid = Number(readFileSync(path, 'utf8'))
  if (!Number.isSafeInteger(pid) || pid <= 0) return true
  try { process.kill(pid, 0); return true } catch (error) {
    if (error.code === 'ESRCH') return false
    throw error
  }
}

function acquireClaim(runsDir, id) {
  const path = join(runsDir, id + '.claim')
  try {
    const fd = openSync(path, 'wx')
    try { writeFileSync(fd, String(process.pid)) } finally { closeSync(fd) }
    return () => unlinkSync(path)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (!isClaimAlive(path)) { unlinkSync(path); return acquireClaim(runsDir, id) }
    throw wsError('任务已被另一窗口领取', 409, 'resume_already_claimed')
  }
}

function readDurableRun(ctx, id) {
  ensureLocal()
  if (!UUID_RE.test(id)) throw wsError('任务编号无效')
  const file = join(ctx.runsDir, id + '.json')
  if (!existsSync(file)) throw wsError('未找到任务', 404)
  const run = JSON.parse(readFileSync(file, 'utf8'))
  if (run.owner !== 'local_single_user' || run.id !== id) throw wsError('未找到任务', 404)
  if (run.caseId) ctx.readWorkspacePath(run.caseId)
  if (run.status === 'running' && !ctx.controllers.has(id)) {
    const claim = join(ctx.runsDir, id + '.claim')
    if (!existsSync(claim) || !isClaimAlive(claim)) {
      run.interrupted = true
      run.error = '上次运行中断，请核实后再恢复'
    }
  }
  return run
}

function listDurableRuns(ctx) {
  ensureLocal()
  return readdirSync(ctx.runsDir).filter((f) => /^[a-f0-9-]{36}\.json$/i.test(f)).flatMap((f) => {
    const row = JSON.parse(readFileSync(join(ctx.runsDir, f), 'utf8'))
    if (row.owner !== 'local_single_user') return []
    try { readDurableRun(ctx, row.id) } catch (error) {
      if ([400, 403, 404].includes(error.workspaceStatus)) return []
      throw error
    }
    return [{ id: row.id, request: row.request, status: row.status, mode: row.mode, createdAt: row.createdAt }]
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

async function loadSources(ctx, input, requestHeaders, signal) {
  const contexts = [], versions = []
  for (const id of input.documentIds) {
    const { document } = await ctx.loopback(DOCS_PREFIX + 'get?id=' + encodeURIComponent(id), { requestHeaders, signal })
    if (document?.id !== id || (document.case_id || '') !== input.caseId || !document.revision || !document.content?.trim()) {
      throw wsError('所选文书归属或正文无效', 403)
    }
    contexts.push(excerptOf(document, contexts.length))
    versions.push([id, document.revision, sha256Hex(document.content)])
  }
  const sourceRevision = sha256Hex(JSON.stringify([
    input.caseId, input.request, input.sourceVersion, versions, input.segments?.map((s) => s.source),
  ]))
  return { contexts, sourceRevision }
}

async function startDurableRun(ctx, input, headers, signal, tool) {
  ensureLocal()
  const mode = input.mode === 'strict' ? 'strict' : input.mode === 'translate' ? 'translate' : 'single'
  const request = mode === 'translate' ? '翻译至' + String(input.targetLang || '') : String(input.query ?? input.request ?? '').trim()
  const caseId = String(input.caseId ?? '')
  if (caseId) ctx.readWorkspacePath(caseId)
  if (mode === 'translate' && input.documentIds?.length) throw wsError('翻译请仅提交选定段落')
  if (!request || (input.documentIds && !Array.isArray(input.documentIds))) throw wsError('请输入问题并检查材料')
  const id = randomUUID()
  const run = {
    id, runId: id, owner: 'local_single_user', caseId, taskId: input.taskId ?? '', sourceVersion: input.sourceRevision ?? '',
    mode, request, documentIds: [...new Set(input.documentIds || [])], createdAt: nowIso(), eventFailures: [], candidates: [],
    authority_status: 'UNKNOWN', policy: mode === 'translate' ? 'none' : ctx.policyFor(input.scope ?? {}, input.allow),
  }
  let steps = STAGE_NAMES[mode]
  if (mode === 'translate') {
    if (!input.targetLang?.trim() || !input.model?.trim() || !Array.isArray(input.segments) || !input.segments.length || input.segments.some((s) => typeof s !== 'string')) {
      throw wsError('请选择模型、输入目标语言和分段原文')
    }
    Object.assign(run, {
      jobId: id, model: input.model, targetLang: input.targetLang, glossary: input.glossary ?? '',
      segments: input.segments.map((source, i) => ({ index: i + 1, source, unverified: ['尚未翻译'] })),
    })
    steps = run.segments.map((s) => '第' + s.index + '段')
  }
  run.stages = steps.map((name) => ({ name, status: 'queued', turns: [], artifactIds: [], fallback: false }))
  const snapshot = await ctx.loadSources(run, headers, signal)
  run.sourceRevision = snapshot.sourceRevision
  signal?.throwIfAborted()
  run.rrId = ctx.records.createResearchRecord(request, caseId).id
  const release = acquireClaim(ctx.runsDir, id)
  try {
    const started = launchDurableRun(ctx, run, snapshot.contexts, headers, release, tool ? signal : null)
    if (tool) ctx.recordEvent(run, { tool, input: { caseId, request }, output: started })
    return started
  } catch (error) { release(); throw error }
}

async function resumeDurableRun(ctx, id, input, headers, signal) {
  const initial = readDurableRun(ctx, id)
  if (initial.mode === 'translate' && initial.reportDocId) throw wsError('已有文书，请另启翻译', 409)
  const release = acquireClaim(ctx.runsDir, initial.id)
  try {
    const run = readDurableRun(ctx, id)
    if ((input.caseId !== undefined && input.caseId !== run.caseId) || (input.query !== undefined && input.query !== run.request)) throw wsError('恢复上下文不一致', 409)
    if (run.stages.some((s) => s.interruptUnconfirmed)) throw wsError('后台中断未确认', 409)
    if (run.status === 'running' && input.confirmRestart !== true) throw wsError('请核实中断前费用并确认恢复', 409, 'restart_confirmation_required')
    if (run.status === 'running') for (const stage of run.stages) if (stage.status === 'running') stage.status = 'failed'
    const snapshot = await ctx.loadSources({ ...run, sourceVersion: input.sourceRevision ?? run.sourceVersion }, headers, signal)
    if (snapshot.sourceRevision !== run.sourceRevision || run.status === 'stale') {
      ctx.markStale(run)
      if (input.confirmRevision !== snapshot.sourceRevision) throw Object.assign(wsError(run.error, 409, 'source_stale'), { revision: snapshot.sourceRevision })
      run.sourceVersion = input.sourceRevision ?? run.sourceVersion
      run.sourceRevision = snapshot.sourceRevision
      run.candidates = []
      if (run.reportDocId) { (run.previousReports ??= []).push(run.reportDocId); delete run.reportDocId }
      delete run.partialReport
    }
    if (run.status === 'partial' && !run.stages.some((s) => ['failed', 'queued', 'stale'].includes(s.status))) throw wsError('没有可重试的阶段', 409)
    if (!['partial', 'failed', 'stale', 'running'].includes(run.status) || run.eventFailures.length) throw wsError('没有可以安全重试的阶段', 409)
    signal?.throwIfAborted()
    return launchDurableRun(ctx, run, snapshot.contexts, headers, release)
  } catch (error) { release(); throw error }
}

async function confirmCandidate(ctx, input, headers, signal) {
  const release = acquireClaim(ctx.runsDir, readDurableRun(ctx, input.runId).id)
  try {
    const run = readDurableRun(ctx, input.runId)
    const candidate = run.candidates.find((c) => c.id === input.id)
    if (!candidate || candidate.status !== 'pending' || !['accept', 'reject'].includes(input.decision)) throw wsError('请重新核对候选', 409)
    if ((await ctx.loadSources(run, headers, signal)).sourceRevision !== candidate.sourceRevision) {
      ctx.markStale(run)
      throw wsError(run.error, 409)
    }
    signal?.throwIfAborted()
    candidate.status = input.decision
    if (input.decision === 'accept') candidate.fid = 'FID-' + randomUUID()
    ctx.persistRun(run)
    return run
  } finally { release() }
}

async function saveTranslation(ctx, input, headers, signal) {
  const release = acquireClaim(ctx.runsDir, readDurableRun(ctx, input.jobId).id)
  try {
    const run = readDurableRun(ctx, input.jobId)
    if (run.mode !== 'translate' || run.reportDocId || !run.segments.some((s) => s.translation) || input.sourceRevision !== run.sourceRevision) {
      throw wsError('请重新预览译文', 409)
    }
    if (input.previewVersion !== run.completedAt) throw wsError('预览版本已变化', 409)
    const content = run.segments.map((r) => '第' + r.index + '段\n' + r.source + '\n' + (r.translation || '未译') + '\n未核：' + r.unverified.join('、')).join('\n\n')
    const { document } = await ctx.loopback(DOCS_PREFIX + 'create', {
      requestHeaders: headers, signal, method: 'POST',
      body: { caseId: run.caseId, title: run.request + '（待核）', content },
    })
    if (!document?.id) throw wsError('文书保存未确认')
    run.reportDocId = document.id
    ctx.persistRun(run)
    return run
  } finally { release() }
}

export function createDurableResearch({ runsDir, records, controllers, persistRun, loopback, policyFor, reviewWorker, readWorkspacePath, modelText }) {
  const ctx = {
    runsDir, records, controllers, persistRun, loopback, policyFor, reviewWorker, readWorkspacePath, modelText,
    jobs: new Map(),
    ensureLocal,
    readArtifact(run, id) {
      if (!UUID_RE.test(id) || !run.stages.some((s) => s.artifactIds.includes(id))) throw wsError('未找到产物', 404)
      return JSON.parse(readFileSync(join(runsDir, run.id + '.' + id + '.artifact'), 'utf8'))
    },
    putArtifact(run, stage, data) {
      const id = randomUUID()
      atomicJson(join(runsDir, run.id + '.' + id + '.artifact'), data)
      stage.artifactIds.push(id)
      return id
    },
    recordEvent(run, entry) {
      const receipt = records.recordToolEvent(run.rrId, entry)
      if (receipt.status !== 'persisted' || entry.output === undefined || entry.output?.truncated === true || entry.recordedText?.includes('juscite §11 护栏')) {
        run.eventFailures.push({ ...receipt, tool: entry.tool, status: receipt.status === 'persisted' ? 'incomplete' : 'unpersisted' })
      }
      persistRun(run)
    },
    markStale(run) {
      for (const s of run.stages) s.status = 'stale'
      run.status = 'stale'
      run.error = '来源已变化，请核对后明确重跑'
      persistRun(run)
    },
    loadSources: (input, headers, signal) => loadSources(ctx, input, headers, signal),
  }
  return {
    start: (input, headers, signal, tool) => startDurableRun(ctx, input, headers, signal, tool),
    read: (id) => readDurableRun(ctx, id),
    list: () => listDurableRuns(ctx),
    events: (id, after, limit) => {
      const run = readDurableRun(ctx, id), page = records.readToolEvents(run.rrId, after, limit)
      return { ...page, complete: page.complete && !run.eventFailures.length, failures: run.eventFailures }
    },
    resume: (id, input, headers, signal) => resumeDurableRun(ctx, id, input, headers, signal),
    confirm: (input, headers, signal) => confirmCandidate(ctx, input, headers, signal),
    save: (input, headers, signal) => saveTranslation(ctx, input, headers, signal),
    artifact: (id, artifactId) => ctx.readArtifact(readDurableRun(ctx, id), artifactId),
    async dispose() { await Promise.all(ctx.jobs.values()) },
  }
}
