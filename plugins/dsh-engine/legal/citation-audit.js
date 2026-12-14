import { checkCitationStyle } from './citation-style.js'
import { scanAuthority } from './authority-scan.js'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const roles = ['支持方', '反对方', '独立审查', '复核与修订']
const dimensions = ['法律正确性', '完整性', '清晰度', '法域适配', '论证依据']
const categories = ['matched', 'unverified', 'mismatch']

export function auditError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

export function createCitationAuditService({ dataDir, readDocument, checkCitations, score, pi, writeReport }) {
  const root = join(dataDir, 'citation-audits')
  const running = new Map()
  const exporting = new Map()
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
        !['score', 'adversarial', 'citations'].includes(mode) || !Number.isSafeInteger(budget) || budget < 1 || budget > 12 ||
        !Array.isArray(sourceRefs) || sourceRefs.length > 50 || sourceRefs.some(ref => typeof ref !== 'string' || !ref || ref.length > 240)) {
      throw auditError('invalid_audit_input', '请指定文稿、固定版本、核稿模式及 1–12 次模型调用预算')
    }
    if (mode === 'adversarial' && !pi?.isolatedSubthreads) {
      throw auditError('isolated_pi_unavailable', '深入核稿不可用（P10-W04 隔离子任务未接入）', 503)
    }
    const document = await readDocument(documentId, revision, context, context?.signal)
    if (document?.id !== documentId || document.revision !== revision || typeof document.content !== 'string' || !document.content.trim()) {
      throw auditError('audit_document_unavailable', '所选文稿版本无可核文本', 409)
    }
    if (!['US', 'EU', 'CN', 'mixed', undefined].includes(context?.jurisdiction)) throw auditError('invalid_jurisdiction', '请选择 US、EU、CN 或混合文稿')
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
          const checked = await checkCitations({ document, sourceRefs, signal, context, stage(name, detail) {
            signal.throwIfAborted()
            run.stage = name
            run.objective = { ...run.objective, stages: { ...run.objective.stages, [name]: detail } }
            save(run)
          } })
          signal.throwIfAborted()
          const findings = checked.findings.map((row, index) => ({
            id: index + 1, category: categories.includes(row.category) ? row.category : 'unverified',
            occurrence: row.occurrence, original: row.original, observed: row.observed,
            sourceLocation: row.sourceLocation, reason: row.reason, validity: row.validity,
          }))
          run.objective = { ...run.objective, status: checked.status ?? 'checked', findings, sourceVersion: checked.sourceVersion,
            coverage: checked.coverage, extractionFailures: checked.extractionFailures,
            counts: Object.fromEntries(categories.map(category => [category, findings.filter(row => row.category === category).length])) }
        }
        run.stage = 'subjective'
        save(run)
        if (mode === 'citations') {
          run.subjective = { status: 'not_requested', scores: [] }
        } else if (mode === 'score') {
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
    if (task.interrupt || task.run.calls) task.run.remoteExecution = 'unknown'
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

  async function exportReport(id, context) {
    const run = auditStatus(id)
    if (run.status === 'running') throw auditError('audit_in_progress', '请先等待本次核对结束，或取消核对', 409)
    if (run.docsReportId) return { documentId: run.docsReportId }
    if (exporting.has(id)) return exporting.get(id)
    const pending = writeReport(run, context).then(documentId => {
      save({ ...auditStatus(id), docsReportId: documentId })
      return { documentId }
    }).finally(() => exporting.delete(id))
    exporting.set(id, pending)
    return pending
  }

  return { startAudit, auditStatus, cancelAudit, reviewFinding, exportReport, capabilities: { adversarial: Boolean(pi?.isolatedSubthreads) },
    dispose: async () => { await Promise.all([...running.keys()].map(cancelAudit)) } }
}

export function mountCitationAudit(ctx, { defineTool, mirrorRequest, createlegal-sidecarService, reviewOutboundPayload, checkStatutes, generateCaseBrief }) {
  const dataDir = join(process.env.JUSCITE_DATA_DIR, 'legal')
  const legal-sidecar = createlegal-sidecarService({ dataDir })
  const docsPath = '/v1/dsh/plugin-api/api/juscite-docs'
  const readVersion = async (documentId, context, revision, signal) => {
    const selection = revision === undefined ? { id: documentId } : { id: documentId, revision }
    const { document } = await mirrorRequest(docsPath + '/documents/get?' + new URLSearchParams(selection), context?.headers, { signal })
    if (document?.id !== documentId || (revision !== undefined && document.revision !== revision)) {
      throw auditError('audit_revision_unavailable', '找不到所选文稿版本', 404)
    }
    return document
  }
  const readDocument = async (documentId, revision, context, signal) => {
    const document = await readVersion(documentId, context, revision, signal)
    if (!document.has_docx_original && !/\.docx$/i.test(document.attachment_path ?? '')) return document
    const query = new URLSearchParams({ document_id: documentId, revision, citation_stories: '1' })
    const result = await mirrorRequest(docsPath + '/docx/read?' + query, context?.headers, { signal })
    if (result.document_id !== documentId || result.revision !== revision || !Array.isArray(result.stories)) {
      throw auditError('audit_revision_unavailable', 'DOCX 文稿版本或引用位置无法确认', 409)
    }
    return { ...document, revision, content: result.text, stories: result.stories }
  }
  const extract = (text, jurisdiction, context, signal) => mirrorRequest(
    '/v1/dsh/plugin-api/api/juscite-workspace/intake/citation-extract', context?.headers,
    { signal, body: { ...(Array.isArray(text) ? { texts: text } : { text }), jurisdiction } })
  const readSource = (ref, context, signal) => {
    const match = /^([^@]+)@(?:r)?([1-9]\d*)$/.exec(ref)
    if (!match) throw auditError('source_revision_required', '请指定所选法源的文稿编号及固定版本')
    return readDocument(match[1], Number(match[2]), context, signal)
  }
  const audits = createCitationAuditService({
    dataDir, readDocument,
    async writeReport(run, context) {
      const content = [
        '文书 ' + run.documentId + ' r' + run.revision,
        '核对 ' + run.id + ' · ' + run.status + ' · ' + run.objective.status,
        ...(run.objective.coverage ?? []).map(source => [source.sourceRef, source.status, source.reason].filter(Boolean).join(' · ')),
        ...run.objective.findings.map(row => {
          const place = row.occurrence ?? {}
          const source = row.sourceLocation ?? {}
          return [row.category, row.original, row.observed, row.reason, place.part ?? place.story, place.footnoteNumber,
            place.paragraphIndex, place.offset, source.documentId, source.revision, source.offset].filter(value => value != null).join(' · ')
        }),
      ].join('\n')
      const result = await mirrorRequest(docsPath + '/documents/create', context?.headers, { body: {
        title: '引用核对报告 · ' + run.documentId + ' r' + run.revision, content,
        source_of: run.documentId, artifact_role: 'deliverable',
      } })
      if (!result.document?.id) throw auditError('audit_export_failed', '文书库未返回报告编号', 502)
      return result.document.id
    },
    checkCitations: input => checkDocumentCitations({ ...input, extract, readSource, checkStatutes }),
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
  const brief = createCaseBriefService({ readSource, extract, generate: generateCaseBrief })
  ctx.effect(() => () => brief.dispose())
  const style = (input, context) => checkCitationStyle(input.citations, { profile: input.profile,
    profileVersion: input.profileVersion, jurisdiction: input.jurisdiction, model: input.model, signal: context?.signal,
    suggest: input.suggestionConsent === true ? async ({ model, signal, ...items }) => {
      const reviewed = await reviewOutboundPayload({ abstract_facts: [JSON.stringify(items)] })
      if (reviewed.status !== 'allowed') throw auditError(reviewed.code, '引文样式材料未通过出站审查', 403)
      const result = await ctx.modelText.complete({ model, signal, timeoutMs: 30000, maxTokens: 2000, messages: [
        { role: 'system', content: '按给定法域和规范给逐条待核格式建议，保持数组顺序；只输出 JSON 数组，每项 issues 字符串数组和 suggested 字符串。规范不明确时按未知返回。不能判断法源存在性或有效性。' },
        { role: 'user', content: JSON.stringify(reviewed.payload) },
      ] })
      return JSON.parse(result.text)
    } : undefined,
  })
  route('casebrief/lookup', 'POST', brief.lookup)
  route('casebrief/generate', 'POST', brief.loadCaseBrief)
  route('casebrief/cancel', 'POST', brief.cancel)
  route('citation-style/check', 'POST', style)
  route('authority-scan', 'POST', async (input, context) => {
    const { documentId, revision, jurisdiction, asOf } = input
    if (!['US', 'EU', 'CN'].includes(jurisdiction)) throw auditError('invalid_jurisdiction', '请选择核对法域')
    const fixed = typeof documentId === 'string' && documentId && Number.isSafeInteger(revision) && revision > 0
    const text = fixed ? (await readDocument(documentId, revision, context, context.signal)).content : input.text
    if (typeof text !== 'string' || text.length > 100000) throw auditError('citation_input_invalid', '请选择十万字以内的文稿')
    const occurrences = jurisdiction === 'US' ? [] : (await extract(text, jurisdiction, context, context.signal)).occurrences
    const sources = {}
    if (fixed && jurisdiction === 'CN' && checkStatutes) {
      sources.statute = async (hit, { signal }) => {
        const [result] = await checkStatutes({ documentId, revision, asOf, text: hit.raw }, signal)
        if (result?.status === 'verified' && result.sourceRef?.wjbs && result.article?.articleNo) {
          return { exact: true, jurisdiction, sourceVersion: result.sourceRef.wjbs,
            sourceLocation: { ...result.sourceRef, articleNo: result.article.articleNo } }
        }
        return { reason: result?.code ?? result?.status ?? 'source_unavailable' }
      }
    }
    return scanAuthority({ text, jurisdiction, occurrences, sources, signal: context.signal })
  })
  route('citation-audits/capabilities', 'GET', () => ({ ...audits.capabilities, humanReviewAvailable: false }))
  route('citation-audits/start', 'POST', (input, context) => audits.startAudit(input, { ...context, scoreConsent: input.scoreConsent === true, jurisdiction: input.jurisdiction, asOf: input.asOf }))
  route('citation-audits/status', 'GET', status)
  route('citation-audits/cancel', 'POST', cancel)
  route('citation-audits/review', 'POST', review)
  route('citation-audits/export', 'POST', async (input, context) => {
    await status(input, context)
    return audits.exportReport(input.runId, context)
  })
  route('legal-sidecar/inputs', 'GET', async () => ({ inputs: await legal-sidecar.inputs() }))
  route('legal-sidecar/build', 'POST', legal-sidecar.build)
  route('legal-sidecar/activate', 'POST', legal-sidecar.activate)
  route('legal-sidecar/query', 'GET', legal-sidecar.query)
  const string = description => ({ type: 'string', description })
  const number = description => ({ type: 'number', description })
  const release = { release_id: string('固定发布版本') }
  const query = { query: { ...string('检索词'), required: true }, purpose: string('原检索目的'), as_of: string('查询时点 YYYY-MM-DD'), ...release }
  const segment = { segment_id: { ...string('证据段编号'), required: true }, ...release }
  const legal-sidecarReads = [
    ['search', '检索已激活版本的证据卡、义务和缺口', { ...query, limit: number('最多五卡'), max_chars: number('摘录字符预算'),
      document_types: { type: 'array', items: { type: 'string' } } }, legal-sidecar.search],
    ['get_segment', '按固定发布版本取读证据段', { ...segment, max_chars: number('取读字符上限') }, legal-sidecar.getSegment],
    ['verify_segment', '成对核验证据段和回执', { ...segment, receipt_id: { ...string('证据段回执'), required: true } }, legal-sidecar.verifySegment],
    ['verify_release', '只读校验发布件与数据库资产完整性', release, legal-sidecar.verifyRelease],
    ['query_plan', '编译固定的有界检索义务计划', query, legal-sidecar.queryPlan],
  ]
  for (const [name, , , handler] of legal-sidecarReads) route('legal-sidecar/' + name, 'POST', handler)
  const declarations = [
    ...legal-sidecarReads.map(([name, description, parameters, handler]) => ['legal-sidecar_' + name, description, 'auto', parameters, handler]),
    ['citation_audit_start', '开始指定版本的法律核稿', 'on-request',
      { documentId: string('文稿编号'), revision: number('固定版本'), mode: string('citations、score 或 adversarial'), jurisdiction: string('US、EU、CN 或 mixed'), asOf: string('法规查询时点'),
        model: string('评分模型'), budget: number('调用预算'),
        sourceRefs: { type: 'array', items: { type: 'string' }, description: '所选法源版本引用' } }, (input, context) => audits.startAudit(input, { ...context, jurisdiction: input.jurisdiction, asOf: input.asOf })],
    ['citation_audit_status', '只读查询核稿记录', 'auto', { runId: string('运行编号') }, status],
    ['citation_audit_cancel', '停止核稿并保留已有结果', 'on-request', { runId: string('运行编号') }, cancel],
    ['citation_audit_review', '请求人工裁定核稿发现', 'on-request',
      { runId: string('运行编号'), findingId: number('发现项编号'), decision: string('accept 或 reject') }, review],
    ['citation_style_check', '逐条检查引文样式，结果与法源存在性、效力分列', 'on-request', {
      citations: { type: 'array', items: { type: 'string' } }, profile: string('选定规范'), profileVersion: string('固定规范版本'),
      jurisdiction: string('法域 US、CN、EU'),
    }, style],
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

const normalizedId = text => text.normalize('NFKC').toLowerCase().replace(/[\s.。]/g, '')
const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const full = row => /^(?:Full|ECLI|CELEX|Regulation|Directive|OJ|statute|case_number)/.test(row.kind)
const quotes = /“([^”]+)”|"([^"\r\n]+)"/g

function exception(category, occurrence, reason, extra = {}) {
  return { category, occurrence, original: occurrence.original, reason, ...extra }
}

export async function checkDocumentCitations({ document, sourceRefs, signal, context, extract, readSource, checkStatutes, stage }) {
  const jurisdiction = context?.jurisdiction ?? 'mixed'
  const domains = jurisdiction === 'mixed' ? ['US', 'EU', 'CN'] : [jurisdiction]
  const stories = document.stories ?? [{ story: 'body', text: document.content }]
  const rows = []
  const failures = []
  stage('extract', { stories: stories.length, jurisdictions: domains })
  const parsed = async (text, domain) => {
    signal.throwIfAborted()
    try { return await extract(text, domain, context, signal) }
    catch (error) {
      signal.throwIfAborted()
      failures.push({ jurisdiction: domain, code: error.code ?? 'citation_extractor_unavailable', message: error.message })
      return { stories: [], occurrences: [] }
    }
  }
  const extractedByDomain = new Map()
  for (const domain of domains) {
    extractedByDomain.set(domain, (await parsed(stories.map(story => story.text), domain)).stories)
  }
  for (const [storyIndex, story] of stories.entries()) {
    const extracted = []
    for (const domain of domains) {
      extracted.push(...(extractedByDomain.get(domain)?.[storyIndex]?.occurrences ?? []))
    }
    const { text, ...location } = story
    const current = extracted.sort((a, b) => a.offset - b.offset)
    const occurrences = current.map((row, i) => {
      const nearby = [...text.matchAll(quotes)].filter(hit => hit.index < row.offset && (i === 0 || hit.index > current[i - 1].offset))
      return { ...row, ...location, storyIndex, documentId: document.id, revision: document.revision,
        offsetUnit: 'utf16', quote: nearby.at(-1)?.[1] ?? nearby.at(-1)?.[2] ?? null }
    })
    const seen = new Set()
    for (const row of occurrences) {
      // Short Latin forms are emitted by several mechanical passes. Keep a single location and withhold its domain pending resolution.
      if (/^(?:Ibid|SupraNote|IdCitation|SupraCitation)$/.test(row.kind)) {
        if (seen.has(row.offset)) continue
        seen.add(row.offset)
      }
      rows.push(row)
    }
  }

  const order = row => row.bodyAnchor
    ? [row.bodyAnchor.paragraphIndex, row.bodyAnchor.offset, 1, row.storyIndex, row.offset]
    : [row.paragraphIndex ?? 0, row.offset, 0, row.storyIndex, row.offset]
  rows.sort((a, b) => {
    const x = order(a), y = order(b)
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]
    return 0
  })
  stage('normalize', { occurrences: rows.length, extractionFailures: failures })
  for (const [i, row] of rows.entries()) {
    const previous = rows.slice(0, i).filter(value => value.story !== 'table_of_authorities')
    if (/^(?:Ibid|IdCitation)$/.test(row.kind)) {
      const prior = row.story === 'table_of_authorities' ? undefined : previous.at(-1)
      if (prior && (full(prior) || prior.target)) {
        row.target = prior.target ?? prior.original
        row.jurisdiction = prior.jurisdiction
      }
    } else if (/^(?:SupraNote|SupraCitation)$/.test(row.kind)) {
      const footnote = /\bnote\s+(\d+)/i.exec(stories[row.storyIndex].text.slice(row.offset - 30 < 0 ? 0 : row.offset - 30, row.span[1] + 22))
      const candidates = footnote ? previous.filter(prior => prior.footnoteNumber === Number(footnote[1]) && full(prior)) : []
      const author = row.details?.metadata?.antecedent_guess
      const unique = [...new Set(candidates.filter(candidate => !author ||
        stories[candidate.storyIndex].text.toLowerCase().includes(author.toLowerCase())).map(candidate => candidate.original))]
      row.candidates = unique
      if (unique.length === 1) {
        row.target = unique[0]
        row.jurisdiction = candidates.find(candidate => candidate.original === row.target).jurisdiction
      }
    } else if (full(row)) row.target = row.original
    else if (row.candidate) row.target = row.candidate
  }

  stage('search', { selected: sourceRefs.length })
  const coverage = []
  const sources = []
  const processed = new Map()
  const checked = []
  for (const ref of sourceRefs) {
    signal.throwIfAborted()
    try {
      const source = await readSource(ref, context, signal)
      const text = source.content
      if (!text?.trim()) throw Object.assign(new Error('所选法源版本无正文'), { code: 'source_text_missing' })
      const version = { sourceRef: ref, documentId: source.id, revision: source.revision }
      const identities = {}
      // Only a citation in the opinion's first paragraphs can be treated as an identity candidate.
      // An occurrence in its body could merely cite another case.
      const header = text.split(/\r?\n/).slice(0, 4).join('\n').slice(0, 500)
      for (const domain of new Set(rows.map(row => row.jurisdiction))) {
        identities[domain] = (await parsed(header, domain)).occurrences.filter(full).map(row => normalizedId(row.original))
      }
      sources.push({ version, text, identities })
      coverage.push({ ...version, status: 'obtained' })
    } catch (error) {
      signal.throwIfAborted()
      coverage.push({ sourceRef: ref, status: 'not_obtained', reason: error.code ?? 'source_unavailable' })
    }
  }
  for (const row of rows) {
    signal.throwIfAborted()
    if (row.jurisdiction === 'CN' && row.kind === 'statute' && checkStatutes) {
      if (!processed.has(row.storyIndex)) {
        processed.set(row.storyIndex, await checkStatutes({ documentId: document.id, revision: document.revision,
          asOf: context?.asOf, text: stories[row.storyIndex].text }, signal))
      }
      const result = processed.get(row.storyIndex).find(entry => entry.span[0] === row.offset)
      if (result) {
        checked.push(exception(result.status === 'verified' ? 'matched' : 'unverified', row, result.code ?? result.reason ?? result.status,
          { sourceLocation: result.sourceRef, validity: result.validity }))
        continue
      }
    }
    if (!row.target) {
      checked.push(exception('unverified', row, 'short_citation_unresolved'))
      continue
    }
    const id = normalizedId(row.target)
    const matching = sources.filter(source => source.identities[row.jurisdiction]?.includes(id))
    const missing = coverage.some(source => source.status !== 'obtained')
    const observed = []
    if (row.quote) {
      const needle = words(row.quote).join(' ')
      for (const source of sources) {
        const matchWords = [...source.text.matchAll(/[\p{L}\p{N}]+/gu)]
        const quoteWords = words(row.quote)
        const from = matchWords.findIndex((word, index) => word[0].toLowerCase() === quoteWords[0] &&
          quoteWords.every((token, n) => matchWords[index + n]?.[0].toLowerCase() === token))
        if (from >= 0 && needle) {
          const first = matchWords[from].index, last = matchWords[from + quoteWords.length - 1]
          observed.push({ source, offset: first, text: source.text.slice(first, last.index + last[0].length) })
        }
      }
    }
    const matchedQuote = observed.find(item => matching.includes(item.source))
    if (matchedQuote) {
      checked.push(exception('matched', row, 'quote_matched_in_selected_opinion', {
        observed: matchedQuote.text, sourceLocation: { ...matchedQuote.source.version, offset: matchedQuote.offset, offsetUnit: 'utf16' },
      }))
    } else if (observed.length && !missing && matching.length) {
      checked.push(exception('mismatch', row, 'quote_located_in_different_selected_opinion', {
        observed: observed[0].text, sourceLocation: { ...observed[0].source.version, offset: observed[0].offset, offsetUnit: 'utf16' },
      }))
    } else {
      const negated = row.quote && matching.flatMap(source => {
        const tokens = words(row.quote)
        for (const word of ['not', 'never', 'no', 'only']) {
          for (let i = 0; i <= tokens.length; i++) {
            const alternative = [...tokens.slice(0, i), word, ...tokens.slice(i)].join(' ')
            if ((' ' + words(source.text).join(' ') + ' ').includes(' ' + alternative + ' ')) return [{ source, word }]
          }
        }
        return []
      })
      checked.push(exception(negated?.length ? 'mismatch' : 'unverified', row,
        negated?.length ? 'negation_or_qualifier_removed' : missing ? 'selected_source_not_obtained' :
          row.quote ? 'full_text_quote_not_located' : matching.length ? 'opinion_identity_candidate_only' : 'source_not_confirmed',
        negated?.length ? { observed: negated[0].word, sourceLocation: negated[0].source.version } :
          matching.length ? { sourceLocation: matching[0].version } : {}))
    }
  }
  stage('exceptions', { findings: checked.length, unchecked: checked.filter(row => row.category === 'unverified').length })
  return { findings: checked, sourceVersion: coverage, coverage, extractionFailures: failures,
    status: failures.length || !coverage.length || coverage.some(row => row.status !== 'obtained') ? 'partial' : 'checked' }
}


const briefFields = ['issue', 'rule', 'application', 'conclusion']
const BRIEF_SCHEMA = { name: 'juscite_case_brief', strict: true, schema: {
  type: 'object', properties: Object.fromEntries(briefFields.map(field => [field, { type: ['string', 'null'] }])),
  required: briefFields, additionalProperties: false,
} }

export function createCaseBriefService({ readSource, extract, generate }) {
  const cache = new Map()
  const running = new Map()
  const scopeKey = context => createHash('sha256').update(new Headers(context?.headers).get('cookie') ?? '').digest('hex')
  const keyOf = (input, context) => {
    if (!/^[a-f0-9-]{36}$/i.test(input.sessionId ?? '') || !/^[a-f0-9-]{36}$/i.test(input.requestId ?? '')) {
      throw auditError('brief_session_required', '简报需要有效的会话与请求标识')
    }
    return JSON.stringify([scopeKey(context), input.sessionId, input.requestId])
  }

  async function locate(input, context, signal) {
    if (!['US', 'EU', 'CN'].includes(input.jurisdiction) || typeof input.citation !== 'string' ||
        !input.citation.trim() || input.citation.length > 250 || typeof input.sourceRef !== 'string') {
      throw auditError('brief_citation_and_source_required', '请指定引注、法域与已获准使用的固定案例原文版本')
    }
    if (input.sourceConsent !== true) throw auditError('brief_source_consent_required', '请确认有权使用所选固定原文版本', 403)
    const source = await readSource(input.sourceRef, context, signal)
    signal?.throwIfAborted()
    const header = source.content?.split(/\r?\n/).slice(0, 4).join('\n').slice(0, 500) ?? ''
    const citations = (await extract(header, input.jurisdiction, context, signal)).occurrences
    const candidates = citations.filter(row => full(row) && !/statute|FullLaw|FullJournal/i.test(row.kind) &&
      normalizedId(row.original) === normalizedId(input.citation))
    const body = source.content?.split(/\r?\n/).map(line => line.trim()).filter(line => line && line !== source.title &&
      !line.includes(input.citation)) ?? []
    const hasBody = body.some(line => !/^(?:headnotes?|syllabus|summary|摘要|裁判要旨)\b[:：\s]*/i.test(line) &&
      !/^(?:Syllabus|Headnotes?|Summary|摘要|裁判要旨)\b/i.test(body[0]) && line.length >= 40)
    if (!hasBody || candidates.length !== 1) {
      throw auditError('brief_corpus_unavailable', '无语料：未取得唯一可定位、可用的案例原文', 409)
    }
    return { source, citation: input.citation, sourceVersion: { documentId: source.id, revision: source.revision,
      title: source.title, jurisdiction: input.jurisdiction, offset: candidates[0].offset, offsetUnit: 'utf16' } }
  }

  async function lookup(input, context) {
    const { citation, sourceVersion } = await locate(input, context, context?.signal)
    return { citation, sourceVersion, generationAvailable: Boolean(generate) }
  }

  async function loadCaseBrief(input, context) {
    const key = keyOf(input, context)
    if (running.has(key)) throw auditError('brief_in_progress', '同一简报请求正在运行', 409)
    const controller = new AbortController()
    const signal = context?.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal
    running.set(key, controller)
    try {
      const located = await locate(input, context, signal)
      if (!generate) throw auditError('structured_output_unavailable', '当前宿主尚未提供严格结构化输出', 503)
      if (typeof input.model !== 'string' || !input.model.trim() || input.modelConsent !== true) {
        throw auditError('brief_model_consent_required', '请选择生成模型并确认本次原文出站', 403)
      }
      const version = located.sourceVersion
      const cacheKey = JSON.stringify([scopeKey(context), input.sessionId, version.documentId,
        version.revision, version.jurisdiction, located.citation, input.sourceRef, input.model, 'case-brief-irac-v1'])
      signal.throwIfAborted()
      if (cache.has(cacheKey)) return { ...cache.get(cacheKey), fromCache: true }
      const result = await generate({ ...located, model: input.model, signal, responseSchema: BRIEF_SCHEMA, allowSchemaFallback: false })
      signal.throwIfAborted()
      if (result?.structuredOutput?.transport !== 'native_schema') {
        throw auditError('structured_output_unavailable', '未确认原生结构化输出', 503)
      }
      const values = result.values
      if (!values || typeof values !== 'object' || Array.isArray(values) ||
          Object.keys(values).length !== briefFields.length ||
          Object.keys(values).some(field => !briefFields.includes(field)) ||
          briefFields.some(field => values[field] != null && typeof values[field] !== 'string')) {
        throw auditError('invalid_case_brief', '案例简报输出未通过四段校验', 502)
      }
      const current = await readSource(input.sourceRef, context, signal)
      signal.throwIfAborted()
      if (current.id !== version.documentId || current.revision !== version.revision || current.content !== located.source.content) {
        throw auditError('brief_source_changed', '案例原文已变化，请重新定位', 409)
      }
      const brief = { citation: located.citation, sourceVersion: version,
        structuredOutput: result.structuredOutput, validation: 'json_validate',
        payloadRevision: result.payloadRevision, reviewRevision: result.reviewRevision,
        sections: Object.fromEntries(briefFields.map(field => [field, values[field]?.trim() || '未知'])), fromCache: false }
      cache.set(cacheKey, brief)
      if (cache.size > 32) cache.delete(cache.keys().next().value)
      return brief
    } finally {
      running.delete(key)
    }
  }

  function cancel(input, context) {
    const controller = running.get(keyOf(input, context))
    controller?.abort()
    return controller ? { status: 'cancelled', remoteExecution: 'unknown' } : { status: 'not_running' }
  }

  return { lookup, loadCaseBrief, cancel, dispose() {
    for (const controller of running.values()) controller.abort()
    cache.clear()
  } }
}
