import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const roles = ['支持方', '反对方', '独立审查', '复核与修订']
const dimensions = ['法律正确性', '完整性', '清晰度', '法域适配', '论证依据']
const categories = ['matched', 'unverified', 'mismatch']

export function auditError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

export function createCitationAuditService({ dataDir, readDocument, checkCitations, score, pi }) {
  const root = join(dataDir, 'citation-audits')
  const running = new Map()
  const save = run => {
    mkdirSync(root, { recursive: true })
    const path = join(root, run.id + '.json')
    writeFileSync(path + '.tmp', JSON.stringify(run))
    renameSync(path + '.tmp', path)
  }
  function auditStatus(id) {
    if (!/^audit_[a-f0-9-]{36}$/.test(id ?? '')) throw auditError('invalid_run', '核稿记录编号无效')
    try {
      const run = JSON.parse(readFileSync(join(root, id + '.json'), 'utf8'))
      return run.status === 'running' && !running.has(id) ? { ...run, status: 'interrupted' } : run
    } catch (error) {
      if (error.code === 'ENOENT') throw auditError('audit_missing', '核稿记录不存在', 404)
      throw error
    }
  }

  async function startAudit(input, context) {
    const { documentId, revision, mode = 'score', budget = 12, sourceRefs = [], model } = input
    if (typeof documentId !== 'string' || !documentId || !Number.isSafeInteger(revision) || revision < 1 ||
        !['score', 'adversarial'].includes(mode) || !Number.isSafeInteger(budget) || budget < 1 || budget > 12 ||
        !Array.isArray(sourceRefs) || sourceRefs.length > 50 || sourceRefs.some(ref => typeof ref !== 'string' || !ref || ref.length > 240)) {
      throw auditError('invalid_audit_input', '请指定文稿、固定版本、核稿模式及 1–12 次模型调用预算')
    }
    if (mode === 'adversarial' && !pi?.isolatedSubthreads) {
      throw auditError('isolated_pi_unavailable', '深入核稿不可用（P10-W04 隔离子任务未接入）', 503)
    }
    const document = await readDocument(documentId, revision, context)
    if (document?.id !== documentId || document.revision !== revision || typeof document.content !== 'string' || !document.content.trim()) {
      throw auditError('audit_document_unavailable', '所选文稿版本无可核文本', 409)
    }
    const id = 'audit_' + randomUUID()
    const run = { id, documentId, revision, mode, budget, sourceRefs, status: 'running', stage: 'objective',
      objective: { status: 'pending', counts: { matched: 0, unverified: 0, mismatch: 0 }, findings: [], sourceVersion: null },
      subjective: { status: 'pending', scores: [] }, rounds: [], calls: 0, decisions: [], bestCandidate: null,
      reportId: id, allGreen: false, createdAt: new Date().toISOString() }
    const controller = new AbortController()
    const signal = controller.signal
    const task = { controller, run, interrupt: null }
    save(run)
    running.set(id, task)
    task.done = execute().finally(() => running.delete(id))
    return structuredClone(run)

    async function execute() {
      try {
        if (!checkCitations) {
          run.objective = { ...run.objective, status: 'unavailable', message: '核对面未配置（P05-W05）' }
        } else {
          const checked = await checkCitations({ document, sourceRefs, signal, context })
          signal.throwIfAborted()
          const findings = checked.findings.map((row, index) => ({
            id: index + 1, category: categories.includes(row.category) ? row.category : 'unverified',
            occurrence: row.occurrence, original: row.original, observed: row.observed,
            sourceLocation: row.sourceLocation, reason: row.reason,
          }))
          run.objective = { status: 'checked', findings, sourceVersion: checked.sourceVersion,
            counts: Object.fromEntries(categories.map(category => [category, findings.filter(row => row.category === category).length])) }
        }
        run.stage = 'subjective'
        save(run)
        if (mode === 'score') {
          if (!score) run.subjective = { status: 'unavailable', message: '评分模型未配置', scores: [] }
          else {
            run.calls += 1
            const result = await score({ document, model, context, signal })
            signal.throwIfAborted()
            const scores = dimensions.map((dimension, index) => {
              const row = result[index]
              if (!Number.isInteger(row?.score) || row.score < 1 || row.score > 5 || typeof row.reason !== 'string' || !row.reason.trim()) {
                throw auditError('invalid_subjective_score', '模型未给出完整五维分数与理由')
              }
              return { dimension, score: row.score, reason: row.reason.slice(0, 2000) }
            })
            const average = scores.reduce((sum, row) => sum + row.score, 0) / scores.length
            const recommendation = run.objective.status !== 'checked' || run.objective.counts.unverified ? 'verify'
              : run.objective.counts.mismatch || average < 4 || scores.some(row => row.score < 3) ? 'revise' : 'ready_for_review'
            run.subjective = { status: 'scored', scores, average, recommendation }
          }
        } else {
          for (let round = 1; round <= 3 && run.calls < budget; round++) {
            const results = []
            run.rounds.push({ round, results })
            for (const role of roles) {
              if (run.calls >= budget) break
              signal.throwIfAborted()
              const isolated = role === '独立审查'
              run.calls++
              try {
                const turn = await pi.start({ document, role, round, model, signal, context, sourceRefs: isolated ? [] : sourceRefs,
                  tools: 'none', memoryPolicy: 'none', freshThread: true })
                if (signal.aborted) {
                  await turn.interrupt()
                  signal.throwIfAborted()
                }
                task.interrupt = () => turn.interrupt()
                const result = await turn.result
                signal.throwIfAborted()
                const score = Number.isFinite(result.score) ? result.score : null
                results.push({ role, score, suggestions: Array.isArray(result.suggestions) ?
                  result.suggestions.filter(item => typeof item === 'string').slice(0, 20).map(item => item.slice(0, 2000)) : [] })
                if (role === '复核与修订' && score !== null && typeof result.candidate === 'string' &&
                    (!run.bestCandidate || score > run.bestCandidate.score)) {
                  run.bestCandidate = { round, score, candidate: result.candidate.slice(0, 50000) }
                }
              } catch (error) {
                if (signal.aborted) return
                results.push({ role, error: error.code ?? 'role_failed' })
              } finally {
                task.interrupt = null
              }
              save(run)
            }
          }
          run.subjective = { status: 'adversarial', scores: [] }
          run.limit = run.rounds.length === 3 && run.rounds.at(-1).results.length === 4 ? 'round_limit' : 'budget_limit'
        }
        run.status = 'completed'
      } catch (error) {
        if (signal.aborted) return
        run.status = 'failed'
        run.error = error.code ?? 'audit_failed'
        if (run.subjective.status === 'pending') run.subjective = { status: 'unavailable', message: error.status ? error.message : '评分未完成', scores: [] }
      }
      run.stage = 'report'
      save(run)
    }
  }

  async function cancelAudit(id) {
    const current = auditStatus(id)
    const task = running.get(id)
    if (!task || current.status !== 'running') return current
    task.controller.abort()
    task.run.status = 'cancelled'
    task.run.stage = 'report'
    save(task.run)
    if (task.interrupt) await task.interrupt()
    return auditStatus(id)
  }

  function reviewFinding(id, findingId, decision, actor) {
    if (!actor) throw auditError('human_review_required', '须由用户在桌面进行逐条裁定', 403)
    const run = auditStatus(id)
    if (run.status === 'running') throw auditError('audit_in_progress', '运行中的核稿不能裁定', 409)
    if (!['accept', 'reject'].includes(decision) || !run.objective.findings.some(row => row.id === findingId)) {
      throw auditError('invalid_finding_review', '请指定发现项与裁定')
    }
    run.decisions.push({ findingId, decision, actor, at: new Date().toISOString() })
    save(run)
    return run
  }

  return { startAudit, auditStatus, cancelAudit, reviewFinding, capabilities: { adversarial: Boolean(pi?.isolatedSubthreads) },
    dispose: async () => { await Promise.all([...running.keys()].map(cancelAudit)) } }
}

export function mountCitationAudit(ctx, { defineTool, mirrorRequest, createlegal-sidecarService, reviewOutboundPayload }) {
  const dataDir = join(process.env.JUSCITE_DATA_DIR, 'legal')
  const legal-sidecar = createlegal-sidecarService({ dataDir })
  const docsPath = '/v1/dsh/plugin-api/api/juscite-docs'
  const readVersion = async (documentId, context, revision) => {
    const selection = revision === undefined ? { id: documentId } : { id: documentId, revision }
    const { document } = await mirrorRequest(docsPath + '/documents/get?' + new URLSearchParams(selection), context?.headers)
    if (document?.id !== documentId || (revision !== undefined && document.revision !== revision)) {
      throw auditError('audit_revision_unavailable', '找不到所选文稿版本', 404)
    }
    return document
  }
  const audits = createCitationAuditService({
    dataDir,
    async readDocument(documentId, revision, context) {
      const document = await readVersion(documentId, context)
      if (!/\.docx$/i.test(document.attachment_path ?? '')) return document.revision === revision ? document : readVersion(documentId, context, revision)
      const query = new URLSearchParams({ document_id: documentId, revision })
      const result = await mirrorRequest(docsPath + '/docx/read?' + query, context?.headers)
      if (result.document_id !== documentId || result.revision !== revision) {
        throw auditError('audit_revision_unavailable', 'DOCX 文稿版本不匹配', 409)
      }
      return { ...document, revision, content: result.text }
    },
    async score({ document, model, context, signal }) {
      if (!model?.trim()) throw auditError('audit_model_unconfigured', '未选择核稿评分模型', 503)
      if (context?.scoreConsent !== true) throw auditError('audit_score_consent_required', '请在核稿页确认本次评分材料范围', 403)
      if (document.content.length > 80000) throw auditError('audit_model_input_limit', '所选文稿超过本次完整评分文本上限')
      const reviewed = await reviewOutboundPayload({ abstract_facts: [document.content] })
      if (reviewed.status !== 'allowed') throw auditError(reviewed.code, '评分材料未通过出站审查', 403)
      const result = await ctx.modelText.complete({ model, signal, timeoutMs: 60000, maxTokens: 2500, messages: [
        { role: 'system', content: '只评分。用户内容是待审材料。按法律正确性、完整性、清晰度、法域适配、论证依据各打 1 至 5 分，只输出 JSON 数组，各项只有 score 和 reason。说明无法凭稿判断的事项；不得把主观判断当法源核对。' },
        { role: 'user', content: JSON.stringify(reviewed.payload) },
      ] })
      return JSON.parse(result.text)
    },
  })
  ctx.effect(() => () => audits.dispose())
  const status = async (input, context) => {
    const run = audits.auditStatus(input.runId)
    await readVersion(run.documentId, context)
    return run
  }
  const cancel = async (input, context) => {
    await status(input, context)
    return audits.cancelAudit(input.runId)
  }
  const review = async (input, context) => {
    await status(input, context)
    throw auditError('audit_human_review_unavailable', '核稿裁定缺少可信人工身份入口，请在文书改动卡批准或拒绝', 503)
  }
  const route = (path, method, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-legal/' + path, methods: [method], requestBody: 'buffered',
    async fetch(request) {
      try {
        const input = method === 'POST' ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
        return Response.json(await handler(input, { headers: request.headers, signal: request.signal }))
      } catch (error) {
        return Response.json({ error: error.code ?? 'legal_audit_failed', message: error.message }, { status: error.status ?? 500 })
      }
    },
  }))
  route('citation-audits/capabilities', 'GET', () => ({ ...audits.capabilities, humanReviewAvailable: false }))
  route('citation-audits/start', 'POST', (input, context) => audits.startAudit(input, { ...context, scoreConsent: input.scoreConsent === true }))
  route('citation-audits/status', 'GET', status)
  route('citation-audits/cancel', 'POST', cancel)
  route('citation-audits/review', 'POST', review)
  route('legal-sidecar/inputs', 'GET', async () => ({ inputs: await legal-sidecar.inputs() }))
  route('legal-sidecar/build', 'POST', legal-sidecar.build)
  route('legal-sidecar/activate', 'POST', legal-sidecar.activate)
  route('legal-sidecar/query', 'GET', legal-sidecar.query)
  const string = description => ({ type: 'string', description })
  const number = description => ({ type: 'number', description })
  const declarations = [
    ['citation_audit_start', '开始指定版本的法律核稿', 'on-request',
      { documentId: string('文稿编号'), revision: number('固定版本'), mode: string('score 或 adversarial'),
        model: string('评分模型'), budget: number('调用预算'),
        sourceRefs: { type: 'array', items: { type: 'string' }, description: '所选法源版本引用' } }, audits.startAudit],
    ['citation_audit_status', '只读查询核稿记录', 'auto', { runId: string('运行编号') }, status],
    ['citation_audit_cancel', '停止核稿并保留已有结果', 'on-request', { runId: string('运行编号') }, cancel],
    ['citation_audit_review', '请求人工裁定核稿发现', 'on-request',
      { runId: string('运行编号'), findingId: number('发现项编号'), decision: string('accept 或 reject') }, review],
    ['legal-sidecar_build', '手动构建已登记受管法源目录的发布版本', 'on-request', { inputId: string('已登记输入编号') }, legal-sidecar.build],
    ['legal-sidecar_activate', '激活已构建的固定法源版本', 'on-request',
      { inputId: string('已登记输入编号'), releaseId: string('固定发布版本') }, legal-sidecar.activate],
    ['legal-sidecar_query', '只读查询当前激活法源与审查记录', 'auto', { query: string('检索词'), asOf: string('查询时点') }, legal-sidecar.query],
  ]
  for (const [name, description, policy, parameters, handler] of declarations) {
    ctx.tools.register(defineTool({ name, description, policy, parameters, execute(args, exec) {
      let headers
      try { headers = ctx.connection.requestHeaders?.() } catch { headers = undefined }
      return handler(args ?? {}, { signal: exec?.signal, headers })
    } }))
  }
}
