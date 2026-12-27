import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createReadOnlyTools, READONLY_TOOL_KINDS } from '../documents.js'
import { privacyControlFor, outboundPromptText } from '../privacy-control.js'
import { detectRoute, resolveQuestion } from '../review-context.js'
import { extractIntakeDocument } from '../intake-document.js'
import { nowIso } from '../lib/shared.js'
import { wsError } from './core-utils.js'
import { loopback } from './core-transport.js'
import {
  LOCAL_LEGAL_DATA_TOOLS, LOCAL_RESEARCH_RECORD_TOOLS,
  legalEvidenceTitleMatches, minimumLegalDiscoverySearches,
} from './research-runner.js'

export { loopback }
export const DEFAULT_SCOPE = { caseMaterials: true, localKnowledge: true, web: false, jurisdiction: '' }
export const CASE_MATERIAL_TOOLS = ['case_files_list', 'case_file_read', 'workspace_search']
const WEB_TOOL_ALLOWLIST = new Set()

export const researchError = (message, status = 400) => wsError(message, status)

export function resolveResearchScope(input = {}, lawLibraryAvailable = null) {
  const scope = {
    caseMaterials: input.caseMaterials !== false,
    localKnowledge: input.localKnowledge !== false,
    web: input.web === true,
    jurisdiction: typeof input.jurisdiction === 'string' ? input.jurisdiction.trim() : '',
  }
  if (scope.jurisdiction !== '') scope.jurisdictionStatus = lawLibraryAvailable === false ? 'unavailable' : 'available'
  return scope
}

export function scopeToToolPolicy(scope, materialTools) {
  const allow = []
  if (scope.caseMaterials) allow.push(...(Array.isArray(materialTools) && materialTools.length > 0 ? materialTools : CASE_MATERIAL_TOOLS))
  if (scope.localKnowledge) allow.push(...LOCAL_LEGAL_DATA_TOOLS, ...LOCAL_RESEARCH_RECORD_TOOLS)
  const filtered = allow.filter((id) => !WEB_TOOL_ALLOWLIST.has(id) && id !== 'mcp_call')
  return filtered.length > 0 ? { allow: filtered } : 'none'
}

function collectMatrixGaps(matrix, sections, gaps) {
  if (!matrix) {
    gaps.push('普通模式报告未经矩阵级逐条核验：效力状态以附录核验索引为准，unknown 仍待核')
    return { structureCovered: false, matrixIssues: 0, sectionCount: 0 }
  }
  const matrixIssues = matrix.reduce((sum, issue) => sum + issue.rules.length, 0)
  const sectionCount = sections.length
  const structureCovered = matrixIssues > 0 && sectionCount === matrix.length
  const gapIssues = matrix.filter((issue) => issue.status === 'gap')
  if (gapIssues.length) gaps.push(`${gapIssues.length} 个争点仍为 gap（未核验缺口，逐条保留）`)
  if (matrix.some((issue) => issue.rules.some((r) => !r.quote || r.quote.trim() === ''))) gaps.push('存在引用规则缺少连续原文 quote：不计入已核验')
  if (!structureCovered) gaps.push('分节结果与争点矩阵数量不符：分节完整性未通过')
  return { structureCovered, matrixIssues, sectionCount }
}

export function applyResearchQualityGate(input = {}) {
  const {
    report = '', matrix = null, sections = [], evidence = [], candidates = [], queries = [],
    paginationComplete = true, saveFailed = false, contractRejected = false, contractRejections = [],
  } = input
  const gaps = []
  const diagnostics = { minimumDiscoverySearches: minimumLegalDiscoverySearches(typeof report === 'string' ? report : ''), discoveryQueries: queries.length }
  const reportText = typeof report === 'string' ? report.trim() : ''
  if (contractRejected) gaps.push(`主回答未通过引用/来源格式契约：${contractRejections.join('；') || '存在脱离实际读取得到的引用'}`)
  if (saveFailed) gaps.push('研究报告保存失败：不推进成功状态，正文保草稿')
  if (reportText === '') gaps.push('最终报告为空：不能交付，也不能标已核验完成')
  if (evidence.length === 0) gaps.push('未取得任何可引用正文（只搜未读不构成已核验）')
  const noFullText = evidence.filter((item) => !item.hasFullText)
  if (noFullText.length) gaps.push(`${noFullText.length} 条候选没有真实正文（读了别条/仅元数据），不得计为已核验来源`)
  if (!paginationComplete) gaps.push('研究记录分页未读完：next_offset 未空时不标全文已读')
  const duplicateIds = candidates.map((item) => item.id).filter(Boolean)
  if (new Set(duplicateIds).size !== duplicateIds.length) gaps.push('候选结果存在重复 ID：已按唯一 ID 合并核验口径')
  const { structureCovered, matrixIssues, sectionCount } = collectMatrixGaps(matrix, sections, gaps)
  const reportCitedIds = new Set()
  for (const match of reportText.matchAll(/《([^》]{2,80})》/gu)) {
    const cited = evidence.find((item) => legalEvidenceTitleMatches(item.title, match[1]))
    if (cited?.id) reportCitedIds.add(cited.id)
  }
  const uncitedEvidence = evidence.filter((item) => item.hasFullText && !reportCitedIds.has(item.id))
  if (uncitedEvidence.length) gaps.push(`${uncitedEvidence.length} 条已核验正文未被报告引用（来源索引仍完整附录）`)
  const status = (reportText === '' || saveFailed || contractRejected) ? 'draft'
    : (structureCovered === true && evidence.every((item) => item.hasFullText) && paginationComplete && gaps.length === 0) ? 'verified-sources' : 'partial'
  return {
    status, gaps, diagnostics,
    coverage: { evidence: evidence.length, queries: queries.length, ...(matrix ? { matrixIssues, sectionCount } : {}), citedEvidence: reportCitedIds.size },
  }
}

export function rejectCitationContract(report, evidence, candidates = []) {
  const rejections = [], knownTitles = [...evidence, ...candidates]
  for (const m of String(report ?? '').matchAll(/\[资料(\d+)\]/gu)) {
    rejections.push(`出现不存在的资料引用 [资料${m[1]}]（本任务没有该来源编号体系）`)
  }
  for (const m of String(report ?? '').matchAll(/《([^》]{2,80})》/gu)) {
    if (!knownTitles.some((item) => legalEvidenceTitleMatches(item.title, m[1]))) rejections.push(`引用《${m[1]}》不在本轮实际读取的法源里`)
  }
  return { rejected: rejections.length > 0, rejections }
}

export async function caseDocuments(caseId, requestHeaders, signal) {
  if (!caseId?.trim()) throw researchError('请选择案件')
  const { documents } = await loopback('/v1/dsh/plugin-api/api/juscite-docs/documents?limit=200&caseId=' + encodeURIComponent(caseId), { requestHeaders, signal })
  return documents.filter((d) => d.case_id === caseId)
}

export function routeMaterialQuestion({ question, documents, history, route = '自动' }) {
  const detected = detectRoute(question)
  const mode = route === '自动' ? detected : route
  if (!['目录统计', '事实检索', '多文档对比', '知识库+卷宗'].includes(mode) || (mode === '目录统计' && detected !== mode)) {
    throw researchError('只有明确的目录数量问题可免检索')
  }
  const resolution = mode === '目录统计' ? { status: 'catalog', documentIds: documents.map((d) => d.id) } : resolveQuestion(question, history, documents)
  return { question, detected, mode, ...resolution, history: { total: history.total, chars: history.chars, truncated: history.truncated, digest: history.digest } }
}

export async function deliverAnswerEnvelope({ raw, question, contexts, specialists, signal, worker = extractIntakeDocument, grammar = 'unsupported' }) {
  const call = async (mode, payload) => (await worker({ mode, payload: { contexts, question, ...payload } }, { signal })).contract
  const strict = grammar === 'off' ? 'off' : 'unsupported'
  try {
    const decision = await call('parse_answerability', { content: raw })
    const collaboration = await call('build_collaboration', { specialists })
    signal?.throwIfAborted()
    return { ...decision, strict, collaboration, contexts, raw }
  } catch (error) {
    signal?.throwIfAborted()
    if (error.code !== 'review_contract_invalid') throw error
    return { raw, strict, error: error.message, code: error.code }
  }
}

export function mountResearchJobs(ctx, { documents, allow } = {}) {
  const manifest = {
    bindings: new Map(), audit: [],
    bind(threadId, turnId, { caseId, sources = [] } = {}) {
      if (!threadId || !turnId || !caseId) throw researchError('research_binding_invalid', 400)
      const binding = { caseId: String(caseId), sources: (Array.isArray(sources) ? sources : []).map(String), boundAt: nowIso() }
      this.bindings.set(`${threadId}\n${turnId}`, binding)
      return binding
    },
    lookup(threadId, turnId) { return threadId && turnId ? this.bindings.get(`${threadId}\n${turnId}`) ?? null : null },
    dispose() { this.bindings.clear(); this.audit.length = 0 },
  }
  const requested = Array.isArray(allow) ? allow.map(String) : [...READONLY_TOOL_KINDS]
  const enabled = new Set(requested.filter((k) => READONLY_TOOL_KINDS.includes(k)))
  const registered = []
  if (enabled.size > 0) {
    for (const decl of createReadOnlyTools({ manifest, documents, loopback, requestHeaders: () => ctx.connection?.requestHeaders?.() })) {
      if (!enabled.has(decl.name.slice('readonly_'.length))) continue
      ctx.tools.register(decl)
      registered.push(decl.name)
    }
  }
  ctx.effect(() => () => manifest.dispose())
  return { manifest, tools: registered, bind: (tid, turnId, scope) => manifest.bind(tid, turnId, scope) }
}

const OUTBOUND_PAYLOAD_KEYS = new Set(['prompt', 'text', 'derivedText', 'titles', 'copies', 'requestId', 'pendingId'])

function packetOfOutbound(collected) {
  return {
    requestId: collected.requestId, pendingId: collected.pendingId, pendingRevision: collected.pendingRevision, ready: collected.ready === true,
    titles: (collected.titles ?? []).map(({ sourceId, title }) => ({ sourceId, title })),
    copies: (collected.confirmedCopies ?? []).map(({ sourceId, role, artifactId, documentId, sourceRevision, title }) => ({ sourceId, role, artifactId, documentId, sourceRevision, title })),
    derivedText: collected.derivedText ?? null,
  }
}

async function onOutboundPayload(beforeTask, payload, opts) {
  const gate = await beforeTask(opts)
  if (!gate.allowed) return gate
  const provided = payload && typeof payload === 'object' ? payload : {}
  const rej = (msg) => ({ allowed: false, code: 'research_outbound_payload_rejected', findings: [msg], automaticCloudSend: false })
  for (const key of Object.keys(provided)) if (!OUTBOUND_PAYLOAD_KEYS.has(key)) return rej('载荷含 ready 包外字段：' + key)
  if (typeof provided.prompt === 'string') { if (provided.prompt !== gate.prompt) return rej('prompt 非由 ready 包派生（疑似源原文或未签内容）') }
  else if (typeof provided.text === 'string') { if (provided.text !== gate.derivedText) return rej('待送文本超出复核派生文字') }
  else if (typeof provided.derivedText === 'string') { if (provided.derivedText !== gate.derivedText) return rej('派生文字与已签复核不一致') }
  else return rej('缺由 ready 包派生的待送文本')
  return {
    allowed: true,
    record: { requestId: gate.requestId, mappingRef: gate.receipt.mappingRef, copies: gate.copies, titles: gate.titles },
    payload: { prompt: gate.prompt, derivedText: gate.derivedText, titles: gate.titles, copies: gate.copies },
    receipt: gate.receipt, automaticCloudSend: false,
  }
}

export function mountResearchOutbound(ctx, { privacyControl } = {}) {
  const resolveControl = () => {
    const val = typeof privacyControl === 'function' ? privacyControl() : privacyControl?.service ?? privacyControl ?? (ctx ? privacyControlFor(ctx) : null)
    if (!val || typeof val.collectOutbound !== 'function') throw Object.assign(researchError('research_outbound_unavailable', 503), { code: 'research_outbound_unavailable' })
    return val
  }
  const beforeTask = async ({ pendingId, receiptId, request } = {}) => {
    let verified
    try { verified = await resolveControl().verifyOutbound({ pendingId, requestId: receiptId, request }) }
    catch (err) {
      const code = err?.code === 'privacy_outbound_receipt_stale' ? 'research_outbound_receipt_stale' : err?.code === 'privacy_outbound_receipt_cancelled' ? 'research_outbound_receipt_cancelled' : 'research_outbound_blocked'
      return { allowed: false, code, reason: String(err?.code || code), blocked: Array.isArray(err?.blocked) ? err.blocked : [], automaticCloudSend: false }
    }
    const packet = packetOfOutbound(verified.packet)
    return {
      allowed: true, requestId: verified.requestId, receipt: verified.receipt, packet,
      prompt: outboundPromptText({ ...verified.packet, ready: true }),
      titles: packet.titles, copies: packet.copies, derivedText: packet.derivedText, automaticCloudSend: false,
    }
  }
  return {
    collect: (input, req) => resolveControl().collectOutbound(input, req),
    confirm: (input, req) => resolveControl().confirmOutbound(input, req),
    cancel: (requestId) => resolveControl().cancelOutbound({ requestId }),
    beforeTask,
    onPayload: (payload, opts = {}) => onOutboundPayload(beforeTask, payload, opts),
  }
}

export async function resumeResearchRun(workflow, runId, input, headers, signal) {
  if (!workflow || typeof workflow.resume !== 'function') throw researchError('缺少研究工作流服务', 400)
  return workflow.resume(runId, input ?? {}, headers, signal)
}

export async function delegateRole(workflow, input, headers, signal) {
  if (!workflow || typeof workflow.delegate !== 'function') throw researchError('缺少研究工作流服务', 400)
  return workflow.delegate(input ?? {}, headers, signal)
}

export const normalizeTaskStatus = (status) => (typeof status === 'string' && status.trim() !== '' ? status : 'unknown')

export function runCitationsOf(run) {
  const list = []
  const push = (docId, page) => { if (docId != null && page != null) list.push({ document_id: docId, page }) }
  if (Array.isArray(run?.excerpts)) for (const c of run.excerpts) push(c?.document_id ?? c?.documentId, c?.page_no ?? c?.page ?? c?.pageNo)
  if (!list.length && run?.citations !== undefined) {
    let citations = run.citations
    if (typeof citations === 'string') { try { citations = JSON.parse(citations || '[]') } catch { citations = [] } }
    if (Array.isArray(citations)) for (const c of citations) if (c && typeof c === 'object') push(c.document_id ?? c.documentId, c.page ?? c.page_no ?? c.pageNo)
  }
  if (!list.length && Array.isArray(run?.manifest)) for (const r of run.manifest) for (const rg of Array.isArray(r?.ranges) ? r.ranges : []) push(r?.documentId ?? r?.document_id, rg?.page)
  if (!list.length && Array.isArray(run?.stages)) for (const st of run.stages) for (const c of Array.isArray(st?.contexts) ? st.contexts : []) push(c?.document_id ?? c?.documentId, c?.page_no ?? c?.page ?? c?.pageNo)
  return list
}

export function runDocumentsOf(run) {
  const docs = []
  if (Array.isArray(run?.manifest)) {
    for (const r of run.manifest) {
      const docId = r?.documentId ?? r?.document_id
      if (docId) docs.push({ documentId: docId, title: r?.filename ?? r?.title ?? '', revision: r?.revision ?? null, pages: Array.isArray(r?.ranges) ? r.ranges.map((x) => x?.page).filter((p) => p !== undefined) : [] })
    }
  }
  if (!docs.length && Array.isArray(run?.documentIds)) for (const docId of run.documentIds) docs.push({ documentId: docId, title: '', revision: null, pages: [] })
  return docs
}

export function readAllLocalRuns(runsDir) {
  const rows = []
  try {
    for (const name of readdirSync(runsDir)) {
      if (!/^[0-9a-f-]{36}\.json$/i.test(name)) continue
      try {
        const row = JSON.parse(readFileSync(join(runsDir, name), 'utf8'))
        if (row && typeof row.id === 'string' && (row.owner === 'local_single_user' || row.mode === 'material-question')) rows.push(row)
      } catch { /* skip corrupt */ }
    }
  } catch { /* missing dir */ }
  return rows
}
