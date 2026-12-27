import { nowIso, str, isRecord } from './core-utils.js'

/** 固定阶段枚举 → 公开标签（公开进度只从枚举构造，不显示后端任意 message）。 */
export const STAGE_LABELS = Object.freeze({
  scope: '范围',
  retrieve: '检索',
  facts: '事实整理',
  critic: '审校',
  draft: '草稿',
  save: '保存',
  verify: '核验',
  delegate: '委托',
  review: '审校',
  search: '检索',
})
export const UNKNOWN_STAGE_LABEL = '处理中'

/** 作业默认步骤与依赖（retrieve→facts→critic；严格模式缺前置拒绝进入下一步）。 */
export const WORKFLOW_STEPS = Object.freeze({
  retrieve: { dependsOn: [], label: '检索' },
  facts: { dependsOn: ['retrieve'], label: '事实整理' },
  critic: { dependsOn: ['facts'], label: '审校' },
  draft: { dependsOn: ['critic'], label: '草稿' },
})
export const DEFAULT_STEP_KEYS = Object.freeze(['retrieve', 'facts', 'critic'])
export const WORKFLOW_MATERIAL_TOOLS = Object.freeze(['case_files_list', 'case_file_read', 'workspace_search'])
export const DELEGATE_TOOL = 'workspace_delegate_role'

/* ── 模型输出解析：坏 JSON 保原答，不冒结构化 ── */
export function parseModelJson(raw) {
  const text = typeof raw === 'string' ? raw : String(raw ?? '')
  try {
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object') return { ok: false, raw: text, value: null, error: 'invalid_json' }
    return { ok: true, raw: text, value, error: null }
  } catch {
    return { ok: false, raw: text, value: null, error: 'invalid_json' }
  }
}

/* ── A1321 @提及五实体解析（agent/document/annotation/corpus/note） ── */

const TYPE_ALIASES = Object.freeze({
  agent: 'agent', role: 'agent', roles: 'agent', agents: 'agent',
  doc: 'document', document: 'document', documents: 'document',
  annotation: 'annotation', annotations: 'annotation', annot: 'annotation',
  corpus: 'corpus', corpora: 'corpus',
  note: 'note', notes: 'note',
})

const ENTITY_KINDS = ['agent', 'document', 'annotation', 'corpus', 'note']

function normalizeCatalog(catalogs = {}) {
  const list = (value) => (Array.isArray(value) ? value : [])
  const mapItems = (arr, idKeys, nameKeys, withSlug = false) => list(arr).map((item) => {
    const id = str(idKeys.map((k) => item?.[k]).find((v) => v !== undefined))
    const name = str(nameKeys.map((k) => item?.[k]).find((v) => v !== undefined) ?? id)
    return withSlug ? { id, name, slug: str(item?.slug), raw: item } : { id, name, raw: item }
  })
  return {
    agent: mapItems(catalogs.roles ?? catalogs.agents, ['roleAssetId', 'assetId', 'id'], ['name', 'label', 'title'], true),
    document: mapItems(catalogs.documents ?? catalogs.docs, ['documentId', 'docId', 'id'], ['name', 'title', 'label']),
    annotation: mapItems(catalogs.annotations, ['annotationId', 'id'], ['name', 'label', 'title']),
    corpus: mapItems(catalogs.corpora ?? catalogs.corpus, ['corpusId', 'id'], ['name', 'title', 'label']),
    note: mapItems(catalogs.notes, ['noteId', 'id'], ['name', 'title', 'label']),
  }
}

function mentionBinding(kind, item, { raw, start, end, index }) {
  const base = { kind, raw, start, end, index, name: item.name }
  if (kind === 'agent') return { ...base, roleAssetId: item.id, slug: item.slug, trigger: true }
  if (kind === 'document') return { ...base, documentId: item.id, trigger: false }
  if (kind === 'annotation') return { ...base, annotationId: item.id, trigger: false }
  if (kind === 'corpus') return { ...base, corpusId: item.id, trigger: false }
  return { ...base, noteId: item.id, trigger: false, searchOnly: true }
}

function resolveMentionMatch(token, typedValue, span, catalog, mentions, unresolved) {
  if (typedValue !== undefined) {
    const kind = TYPE_ALIASES[token.toLowerCase()]
    if (!kind) { unresolved.push({ raw: span.raw, reason: 'unknown_entity_type' }); return }
    const hit = catalog[kind].find((item) => item.id === typedValue || item.name === typedValue)
    if (!hit) { unresolved.push({ raw: span.raw, reason: 'unknown_entity' }); return }
    mentions.push(mentionBinding(kind, hit, span))
    return
  }
  const hits = []
  for (const kind of ENTITY_KINDS) {
    for (const item of catalog[kind]) {
      if (item.id === token || item.name === token || (kind === 'agent' && item.slug === token)) hits.push({ kind, item })
    }
  }
  if (hits.length === 0) { unresolved.push({ raw: span.raw, reason: 'unknown_entity' }); return }
  if (hits.length > 1) {
    const sameKind = hits.every((hit) => hit.kind === hits[0].kind)
    unresolved.push({
      raw: span.raw,
      reason: sameKind && hits[0].kind === 'agent' ? 'ambiguous_role' : 'ambiguous_entity',
      candidates: hits.map((hit) => hit.item.id),
    })
    return
  }
  mentions.push(mentionBinding(hits[0].kind, hits[0].item, span))
}

/** 解析消息内 @ 提及为五实体结构化绑定。 */
export function parseMentionBindings(message, catalogs = {}) {
  const text = typeof message === 'string' ? message : String(message ?? '')
  const catalog = normalizeCatalog(catalogs)
  const mentions = [], unresolved = []
  const pattern = /@([^\s@,，。;；、:：()（）\[\]【】]+)(?::([^\s@,，。;；、()（）\[\]【】]+))?/gu
  let match, index = 0
  while ((match = pattern.exec(text)) !== null) {
    const before = match.index > 0 ? text[match.index - 1] : ''
    if (before && !/[\s（(【\[，,。;；、/]/.test(before)) continue
    const span = { raw: match[0], start: match.index, end: match.index + match[0].length, index: index++ }
    resolveMentionMatch(match[1], match[2], span, catalog, mentions, unresolved)
  }
  const bindings = { agents: [], documents: [], annotations: [], corpora: [], notes: [] }
  const bucketMap = { agent: bindings.agents, document: bindings.documents, annotation: bindings.annotations, corpus: bindings.corpora, note: bindings.notes }
  for (const mention of mentions) bucketMap[mention.kind].push(mention)
  const selectedRoleAssetIds = [...new Set(bindings.agents.map((item) => item.roleAssetId))]
  return {
    mentions, bindings, selectedRoleAssetIds,
    route: bindings.agents.length > 0 ? 'agent' : null,
    triggers: bindings.agents, unresolved,
  }
}

/** 本轮工具范围：有 @agent 提及才加入委托工具；无 @ 回合恢复原工具范围且不残留角色。 */
export function mentionToolScope(message, { roles = [], baseTools = [], delegateTool = DELEGATE_TOOL } = {}) {
  const parsed = parseMentionBindings(message, { roles })
  const selectedRoleAssetIds = parsed.selectedRoleAssetIds
  const tools = [...new Set([...baseTools.map(String), ...(selectedRoleAssetIds.length ? [delegateTool] : [])])]
  return { route: parsed.route, selectedRoleAssetIds, tools, delegation: selectedRoleAssetIds.length > 0, unresolved: parsed.unresolved }
}

/* ── A0908 阶段 trace：固定枚举 + 连续去重；message 不外显 ── */

const TRACE_STATES = new Set(['queued', 'running', 'succeeded', 'failed', 'cancelled', 'skipped', 'needs_rebuild', 'partial', 'draft', 'verified'])

export function buildStageTrace(input = {}) {
  const source = Array.isArray(input) ? input : (input.steps ?? input.stages ?? input.events ?? input.manifest?.steps ?? [])
  const publicStages = [], refs = []
  for (const item of Array.isArray(source) ? source : []) {
    if (!item || typeof item !== 'object') continue
    const key = String(item.step_key ?? item.stepKey ?? item.key ?? item.step ?? item.stage ?? item.kind ?? '')
    const known = Object.prototype.hasOwnProperty.call(STAGE_LABELS, key)
    const label = known ? STAGE_LABELS[key] : UNKNOWN_STAGE_LABEL
    const rawState = String(item.state ?? item.status ?? 'running')
    const state = TRACE_STATES.has(rawState) ? rawState : (rawState === 'completed' ? 'succeeded' : 'running')
    const at = item.started_at ?? item.startedAt ?? item.at ?? item.created_at ?? item.createdAt ?? item.claimed_at ?? item.updated_at ?? null
    const endedAt = item.finished_at ?? item.finishedAt ?? item.ended_at ?? item.endedAt ?? (item.updated_at && item.updated_at !== at ? item.updated_at : null)
    const last = publicStages.at(-1)
    if (last && last.label === label) {
      last.state = state
      if (endedAt) last.endedAt = endedAt
    } else {
      publicStages.push({ label, state, at, ...(endedAt ? { endedAt } : {}) })
    }
    const toolCalls = Array.isArray(item.tool_calls) ? item.tool_calls : Array.isArray(item.toolCalls) ? item.toolCalls : []
    refs.push({
      stepKey: known ? key : 'unknown',
      label,
      modelRef: item.model_id ?? item.modelId ?? item.modelRef ?? null,
      toolCalls: toolCalls.map((c) => ({ tool: String(c?.tool ?? c?.name ?? ''), callId: String(c?.callId ?? c?.call_id ?? '') })),
      journalRef: item.output_ref ?? item.outputRef ?? item.journalRef ?? null,
    })
  }
  return { public: publicStages, refs }
}

/* ── A0814 质量门 ── */

const SAVE_CLAIM_RE = /(?<![未不没])(已保存|保存成功|已写入(?:文书|文件)?|已落库|已生成文书|已存档)/u
const ONLINE_CLAIM_RE = /(?<![未不没])(已联网|联网检索|已检索网络|已搜索网页|网上查询|联网查询|已访问网络|已上网)/u

function findQuoteOccurrences(haystack, needle) {
  const positions = []
  if (typeof haystack !== 'string' || typeof needle !== 'string' || needle === '') return positions
  let index = haystack.indexOf(needle)
  while (index >= 0) {
    positions.push(index)
    index = haystack.indexOf(needle, index + needle.length)
  }
  return positions
}

function normalizeContexts(contexts) {
  if (!Array.isArray(contexts)) return []
  return contexts.map((item) => ({
    documentId: String(item?.documentId ?? item?.id ?? item?.document_id ?? ''),
    title: String(item?.title ?? item?.name ?? ''),
    revision: item?.revision,
    content: typeof item?.content === 'string' ? item.content : typeof item?.text === 'string' ? item.text : '',
  })).filter((item) => item.documentId !== '' || item.content !== '')
}

function verifyQualityCitations(citations, contexts, add) {
  const verified = []
  for (const citation of citations) {
    const quote = typeof citation?.quote === 'string' ? citation.quote : ''
    const sourceId = citation?.sourceId ?? citation?.documentId ?? citation?.source_id ?? ''
    if (quote.trim() === '') { add('citation_quote_missing', '引文缺少非空 quote：不能核验'); continue }
    const sourceList = sourceId ? contexts.filter((item) => item.documentId === String(sourceId)) : contexts
    if (sourceId && sourceList.length === 0) { add('citation_source_unknown', `引文来源不在冻结材料中：${sourceId}`); continue }
    const positions = []
    for (const source of sourceList) {
      for (const start of findQuoteOccurrences(source.content, quote)) {
        positions.push({ documentId: source.documentId, start, end: start + quote.length })
      }
    }
    if (positions.length === 0) { add('citation_quote_missing', '意见原文无匹配：quote 未在冻结材料中逐字出现，不猜测位置'); continue }
    const occurrence = citation?.occurrence === undefined && positions.length === 1 ? 1 : citation?.occurrence
    if (!Number.isSafeInteger(occurrence) || occurrence < 1 || occurrence > positions.length) {
      add('citation_occurrence_ambiguous', '意见原文无匹配或有多处匹配，请重试并提供明确的occurrence定位；不猜测原文位置。')
      continue
    }
    const located = positions[occurrence - 1]
    verified.push({ quote, occurrence, sourceId: located.documentId, start: located.start, end: located.end })
  }
  return verified
}

function checkStrictPrerequisites(stepList, requestedStep, add) {
  const succeeded = new Set(stepList.filter((s) => String(s?.state ?? s?.status ?? '') === 'succeeded').map((s) => s?.step_key ?? s?.key))
  let missing = []
  const check = (key, deps) => {
    const list = Array.isArray(deps) ? deps : (WORKFLOW_STEPS[key]?.dependsOn ?? [])
    for (const dep of list) if (!succeeded.has(dep)) missing.push({ step: key, missing: dep })
  }
  for (const step of stepList) {
    const key = step?.step_key ?? step?.key
    const state = String(step?.state ?? step?.status ?? '')
    if (['queued', 'running', 'succeeded'].includes(state) || step?.advance === true || step?.requested === true) {
      if (step?.depends_on || step?.dependsOn || state === 'queued' || step?.requested) check(key, step?.depends_on ?? step?.dependsOn)
    }
  }
  if (requestedStep) check(requestedStep, null)
  missing = missing.filter((item, i, all) => all.findIndex((o) => o.step === item.step && o.missing === item.missing) === i)
  if (missing.length) add('prerequisite_missing', '严格模式缺前置：' + missing.map((item) => `${item.step} 缺少已完成的 ${item.missing}`).join('；'))
  return missing
}

/** 任务级质量门。返回 {status, verified, gaps, citations, canAdvance, draft, draftKept}。 */
export function evaluateTaskQuality(input = {}) {
  const {
    report = '', steps = [], receipts = [], contexts: rawContexts = [], citations: rawCitations = [],
    reportDocId = '', saveFailed = false, cancelled = false, strict = false, mode = 'normal',
    hasRetrieval: hasRetrievalInput, requestedStep = null,
  } = input
  const text = typeof report === 'string' ? report.trim() : ''
  const stepList = Array.isArray(steps) ? steps : (isRecord(steps) ? Object.values(steps) : [])
  const gaps = []
  const add = (code, message) => gaps.push({ code, message })
  if (text === '') add('empty_report', '最终报告为空：不能交付，也不能标已核验完成')
  if (saveFailed) add('report_save_failed', '研究报告保存失败：不推进成功状态，正文保草稿')
  if (cancelled) add('cancelled_draft', '作业已取消：草稿保留但不标已核验')
  const failedSteps = stepList.filter((s) => ['failed', 'cancelled'].includes(String(s?.state ?? s?.status ?? '')))
  if (failedSteps.length) add('step_failed', `步骤未完成：${failedSteps.map((s) => s.step_key ?? s.key ?? '').join('、')}`)
  const toolCalls = receipts.length > 0 ? receipts : stepList.flatMap((s) => {
    const list = Array.isArray(s?.tool_calls) ? s.tool_calls : Array.isArray(s?.toolCalls) ? s.toolCalls : []
    return list.map((c) => ({ tool: c.tool ?? c.name, callId: c.callId ?? c.call_id ?? '', ok: c.ok !== false && c.isError !== true }))
  })
  const okTools = toolCalls.filter((c) => c && c.ok !== false && c.isError !== true)
  const rid = (c) => String(c?.callId ?? c?.receiptId ?? c?.id ?? '')
  if (SAVE_CLAIM_RE.test(text) && !(okTools.some((c) => /save|write|document|docs|create/i.test(String(c.tool ?? '')) && rid(c) !== '') || String(reportDocId ?? '') !== '')) {
    add('unverified_save_claim', '报告声称已保存但无真实保存回执（缺少 reportDocId/保存工具调用回执）')
  }
  if (ONLINE_CLAIM_RE.test(text) && !okTools.some((c) => /web|search|http|fetch|browser/i.test(String(c.tool ?? '')) && rid(c) !== '')) {
    add('unverified_online_claim', '报告声称联网检索但无真实联网工具回执')
  }
  const stepCits = stepList.flatMap((s) => (Array.isArray(s?.structured?.citations) ? s.structured.citations : Array.isArray(s?.citations) ? s.citations : []))
  const citations = Array.isArray(rawCitations) && rawCitations.length > 0 ? rawCitations : stepCits
  const verifiedCitations = verifyQualityCitations(citations, normalizeContexts(rawContexts), add)
  const didRetrieve = hasRetrievalInput === true || toolCalls.some((c) => /search|retrieve|read|web/i.test(String(c?.tool ?? ''))) || stepList.some((s) => s?.step_key === 'retrieve' || s?.key === 'retrieve')
  if (didRetrieve && citations.length === 0) {
    add('citation_verification_required', '有检索不等逐引文核验：缺少逐条 quote+occurrence 核验，不能以关键词或自述替代')
  }
  const prereqMissing = strict ? checkStrictPrerequisites(stepList, requestedStep, add) : []
  const blocking = text === '' || saveFailed || cancelled || failedSteps.length > 0
  let status = blocking ? 'draft' : (gaps.length === 0 && String(reportDocId ?? '') !== '' ? 'verified' : 'partial')
  if (status === 'verified' && (cancelled || failedSteps.length > 0)) status = 'draft'
  return {
    status, verified: status === 'verified', gaps, citations: verifiedCitations,
    canAdvance: !blocking && prereqMissing.length === 0 && gaps.length === 0,
    draft: text, draftKept: true, mode: mode === 'strict' ? 'strict' : 'normal', strict: Boolean(strict),
  }
}

/* ── A1240 步骤 CAS claim（fail→running 且 changes===1） ── */
export function claimStage(db, runId, stepKey, fromState = 'failed') {
  const at = nowIso()
  const result = db.prepare("UPDATE research_steps SET state='running', claimed_at=?, updated_at=?, revision=revision+1 WHERE run_id=? AND step_key=? AND state=?")
    .run(at, at, String(runId ?? ''), String(stepKey ?? ''), String(fromState ?? 'failed'))
  const changes = Number(result.changes ?? 0)
  return { claimed: changes === 1, changes }
}
