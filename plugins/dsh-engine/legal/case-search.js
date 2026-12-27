/**
 * 类案检索域（P05-W04 / A1217）。
 *
 * 来源登记（主审集中令 2026-12-10：集中 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * - 语义取 case_compare CaseRetrievalService 的 query/no_results/citation 状态面
 *   （case_compare 仓库 case_retrieval.py/service.py，无许可文件——只引用语义不复制
 *   原码）；落点=本包 case-search.js，源调用接现 MCP 已连接案例源。
 * - 改了什么：无结果同操作 ID 落结果记录（legal dataDir case-search-runs.json），
 *   重投同 runId+同 queryRevision 不再实际检索；确认空结果前核 query revision/run
 *   来源，改条件后旧确认拒绝（revision_mismatch 具名）；无结果标注为「本次来源
 *   与查询空，不是世上无类案」；401/授权失败具名不当零命中；法规响应不可伪案例
 *   （无案号的条目一律记 nonCaseItems，不转换成案例）。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { codedError } from './lib/shared.js'
import { payloadRevisionOf } from './search-privacy.js'
import { normalizeCaseNumber } from './case-source-guard.js'

const caseError = (code, message, status = 400) => codedError(message, code, status)

export function caseSearchRunsFile(dataDir) {
  if (!dataDir) throw caseError('law_storage_unavailable', '数据目录未配置，类案检索记录无法落盘', 503)
  return join(dataDir, 'legal', 'case-search-runs.json')
}

export function loadCaseSearchRuns(dataDir) {
  const file = caseSearchRunsFile(dataDir)
  let raw
  try { raw = readFileSync(file, 'utf8') } catch { return [] }
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw caseError('case_search_store_corrupt', 'case-search-runs.json 不是数组，检索记录读取失败', 500)
  return parsed
}

export function saveCaseSearchRuns(dataDir, runs) {
  const file = caseSearchRunsFile(dataDir)
  mkdirSync(join(dataDir, 'legal'), { recursive: true })
  writeFileSync(file, JSON.stringify(runs), 'utf8')
}

export function parseCaseItems(items) {
  const cases = [], nonCaseItems = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue
    const rawNo = (typeof item.case_number === 'string' && item.case_number.trim()) || (typeof item.caseNo === 'string' && item.caseNo.trim()) || (typeof item['案号'] === 'string' && item['案号'].trim()) || ''
    if (!rawNo) { nonCaseItems.push({ item, reason: 'no_case_number' }); continue }
    const caseNumber = normalizeCaseNumber(rawNo)
    if (!caseNumber) { nonCaseItems.push({ item, reason: 'case_number_unparsable' }); continue }
    const hasFullText = typeof item.content_text === 'string' && item.content_text.trim().length > 0
    cases.push({
      docId: typeof item.doc_id === 'string' && item.doc_id.trim() ? item.doc_id.trim() : caseNumber,
      caseNumber, caseNumberRaw: rawNo,
      title: typeof item.title === 'string' ? item.title : undefined,
      court: typeof item.court === 'string' ? item.court : typeof item.court_name === 'string' ? item.court_name : undefined,
      judgmentDate: typeof item.judgment_date === 'string' ? item.judgment_date : typeof item.decision_date === 'string' ? item.decision_date : undefined,
      cause: typeof item.cause === 'string' ? item.cause : undefined,
      url: typeof item.url === 'string' ? item.url : undefined,
      digest: typeof item.digest === 'string' ? item.digest : typeof item.case_digest === 'string' ? item.case_digest : undefined,
      contentText: typeof item.content_text === 'string' ? item.content_text : undefined,
      hasFullText, summaryOnly: !hasFullText,
    })
  }
  return { cases, nonCaseItems }
}

const SEARCH_STATUS_NOTES = {
  results: '检索返回案例元数据；来源覆盖与原文范围随行（summaryOnly=只有摘要）。',
  empty: '无结果是本次来源与本次查询为空，不是世上无类案；可改查询或显式确认空结果。',
  partial_results: '部分来源具名失败（failures），命中结果不冒全量。',
  failed: '来源调用失败（含授权失效）具名列出，不当零命中处理。',
}

async function queryCaseSources(usable, query, signal, callSourceTool) {
  const failures = [], callIds = [], cases = [], nonCaseItems = []
  let fetched = 0
  for (const source of usable) {
    let result
    try { result = await callSourceTool(source.toolId, { query }, signal) } catch (error) {
      const unauth = /AUTH|UNAUTHORIZED|401|403|授权/i.test(String(error?.code ?? '')) || /AUTH|授权|无权/i.test(String(error?.message ?? ''))
      failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: unauth ? 'unauthorized' : 'error', code: String(error?.code ?? 'case_source_error'), message: String(error?.message ?? error).slice(0, 160) })
      continue
    }
    callIds.push(result?.callId ?? null)
    if (result?.isError) { failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: 'tool_error', code: 'case_source_tool_error', message: String(result?.rawText ?? '数据源返回错误').slice(0, 160) }); continue }
    const data = result?.data, items = Array.isArray(data) ? data : Array.isArray(data?.lst) ? data.lst : Array.isArray(data?.items) ? data.items : Array.isArray(data?.Data) ? data.Data : []
    fetched += items.length
    const parsed = parseCaseItems(items)
    for (const item of parsed.cases) cases.push({ ...item, source: source.label ?? source.toolId, toolId: source.toolId, callId: result?.callId ?? null })
    for (const entry of parsed.nonCaseItems) nonCaseItems.push({ ...entry, source: source.label ?? source.toolId, toolId: source.toolId })
  }
  const status = cases.length > 0 && failures.length > 0 ? 'partial_results' : cases.length > 0 ? 'results' : failures.length > 0 ? 'failed' : 'empty'
  return { failures, callIds, cases, nonCaseItems, fetched, status }
}

export async function runCaseSearch(input, ports) {
  const query = typeof input?.query === 'string' ? input.query.trim() : ''
  if (!query) throw caseError('validation_error', 'case_search 需要非空 query', 400)
  const requested = Array.isArray(input?.sources) ? input.sources : [], runs = ports.loadRuns()
  const allowed = ports.allowedSourceTools instanceof Set ? ports.allowedSourceTools : new Set(ports.allowedSourceTools ?? [])
  const usable = requested.filter((s) => s?.toolId && allowed.has(s.toolId))
  const skipped = requested.filter((s) => !s?.toolId || !allowed.has(s.toolId)).map((s) => ({ toolId: s?.toolId ?? null, reason: 'not_case_source' }))
  if (usable.length === 0) throw caseError('case_source_not_configured', '无已连接的司法案例源（目录未配置案例检索工具）：case_search 具名不可用（连接不可用≠空结果）', 503)
  const queryRevision = payloadRevisionOf({ query, sources: usable.map((s) => s.toolId) })
  if (input?.runId) {
    const existing = runs.find((run) => run.runId === input.runId)
    if (existing) {
      if (existing.queryRevision !== queryRevision) throw caseError('revision_mismatch', `该 run 记录的是另一版查询（存档 revision=${existing.queryRevision.slice(0, 8)}…，本次=${queryRevision.slice(0, 8)}…）；改条件后旧 run 不能续用，请开新 run`, 409)
      return { ok: true, reused: true, runId: existing.runId, opId: existing.opId, queryRevision: existing.queryRevision, status: existing.status, cases: existing.cases, nonCaseItems: existing.nonCaseItems, coverage: { sources: existing.sources, fetched: existing.fetched, failures: existing.failures ?? [], skippedSources: existing.skippedSources ?? [] }, confirmedNoResults: existing.confirmedNoResults, note: '同操作 ID 重投：复用已落盘结果，未再次实际检索。' }
    }
  }
  const runId = input?.runId || ports.newId(), opId = `csrun_${runId}`
  const { failures, callIds, cases, nonCaseItems, fetched, status } = await queryCaseSources(usable, query, input?.signal, ports.callSourceTool)
  const sources = usable.map((s) => ({ toolId: s.toolId, label: s.label ?? s.toolId }))
  runs.push({ runId, opId, queryRevision, query, sources, skippedSources: skipped, status, caseCount: cases.length, nonCaseCount: nonCaseItems.length, fetched, callIds, failures, cases, nonCaseItems, createdAt: new Date().toISOString(), confirmedNoResults: null })
  ports.saveRuns(runs)
  return { ok: true, reused: false, runId, opId, queryRevision, status, cases, nonCaseItems, coverage: { sources, fetched, failures, skippedSources: skipped }, confirmedNoResults: null, note: SEARCH_STATUS_NOTES[status] }
}

/**
 * 空结果人工显式确认（A1217）：同操作 ID 落结果记录；确认前核 query revision——
 * 改条件后旧确认拒绝（revision_mismatch）；只有真实空结果（status=empty）可确认。
 * @param ports {loadRuns(), saveRuns(runs)}
 */
export function confirmNoResults(runId, queryRevision, ports) {
  if (!runId) throw caseError('validation_error', 'confirmNoResults 需要非空 runId', 400)
  if (!queryRevision) throw caseError('validation_error', 'confirmNoResults 需要非空 queryRevision', 400)
  const runs = ports.loadRuns()
  const run = runs.find((entry) => entry.runId === runId)
  if (!run) throw caseError('not_found', `未找到该检索 run：${runId}`, 404)
  if (run.queryRevision !== queryRevision) {
    throw caseError('revision_mismatch', `查询条件已变更（存档 revision=${run.queryRevision.slice(0, 8)}…，请求确认 revision=${queryRevision.slice(0, 8)}…）：旧确认拒绝，请对当前版本重新检索后再确认`, 409)
  }
  if (run.status !== 'empty') {
    throw caseError('not_empty', `该 run 非空结果（status=${run.status}），无需/不能确认无结果`, 409)
  }
  if (run.confirmedNoResults) {
    return {
      ok: true,
      runId,
      opId: run.opId,
      confirmedRevision: run.confirmedNoResults.confirmedRevision,
      confirmedAt: run.confirmedNoResults.confirmedAt,
      alreadyConfirmed: true,
      note: '同操作 ID 已有确认：幂等返回，不重复落条。',
    }
  }
  run.confirmedNoResults = { confirmedRevision: queryRevision, confirmedAt: new Date().toISOString() }
  ports.saveRuns(runs)
  return {
    ok: true,
    runId,
    opId: run.opId,
    confirmedRevision: queryRevision,
    confirmedAt: run.confirmedNoResults.confirmedAt,
    alreadyConfirmed: false,
    note: '空结果已确认并落到同操作 ID 的结果记录；重投同版本不再实际检索。',
  }
}
