/**
 * 类案检索域（P05-W04 / A1217）。
 *
 * 来源登记（主审集中令 2026-12-10：集中 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * - 语义取 legal-reasoning CaseRetrievalService 的 query/no_results/citation 状态面
 *   （legal-reasoning 仓库 case_retrieval.py/service.py，无许可文件——只引用语义不复制
 *   原码）；落点=本包 case-search.js，源调用接现 MCP 已连接案例源。
 * - 改了什么：无结果同操作 ID 落结果记录（legal dataDir case-search-runs.json），
 *   重投同 runId+同 queryRevision 不再实际检索；确认空结果前核 query revision/run
 *   来源，改条件后旧确认拒绝（revision_mismatch 具名）；无结果标注为「本次来源
 *   与查询空，不是世上无类案」；401/授权失败具名不当零命中；法规响应不可伪案例
 *   （无案号的条目一律记 nonCaseItems，不转换成案例）。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { payloadRevisionOf } from './search-privacy.js'
import { normalizeCaseNumber } from './case-source-guard.js'

const caseError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

/** 结果记录落点（legal dataDir case-search-runs.json；目录缺失具名失败）。 */
export function caseSearchRunsFile(dataDir) {
  if (!dataDir) throw caseError('law_storage_unavailable', '数据目录未配置，类案检索记录无法落盘', 503)
  return join(dataDir, 'legal', 'case-search-runs.json')
}

export function loadCaseSearchRuns(dataDir) {
  const file = caseSearchRunsFile(dataDir)
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw caseError('case_search_store_corrupt', 'case-search-runs.json 不是数组，检索记录读取失败', 500)
  return parsed
}

export function saveCaseSearchRuns(dataDir, runs) {
  const file = caseSearchRunsFile(dataDir)
  mkdirSync(join(dataDir, 'legal'), { recursive: true })
  writeFileSync(file, JSON.stringify(runs), 'utf8')
}

/**
 * 案例条目解析（case-search 与 case-research 共用一份）：有案号字段的才算案例
 * （案号经 normalizeCaseNumber 归一），没有案号的一律 nonCaseItems——法规响应
 * 不可伪案例。字段名兼容 case_number/案号/caseNo 三种真实返回形状。
 * @returns {{cases: Array, nonCaseItems: Array}}
 */
export function parseCaseItems(items) {
  const cases = []
  const nonCaseItems = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue
    const rawNo =
      (typeof item.case_number === 'string' && item.case_number.trim()) ||
      (typeof item.caseNo === 'string' && item.caseNo.trim()) ||
      (typeof item['案号'] === 'string' && item['案号'].trim()) ||
      ''
    if (!rawNo) {
      nonCaseItems.push({ item, reason: 'no_case_number' })
      continue
    }
    const caseNumber = normalizeCaseNumber(rawNo)
    if (!caseNumber) {
      nonCaseItems.push({ item, reason: 'case_number_unparsable' })
      continue
    }
    cases.push({
      docId: typeof item.doc_id === 'string' && item.doc_id.trim() ? item.doc_id.trim() : caseNumber,
      caseNumber,
      caseNumberRaw: rawNo,
      title: typeof item.title === 'string' ? item.title : undefined,
      court: typeof item.court === 'string' ? item.court : typeof item.court_name === 'string' ? item.court_name : undefined,
      judgmentDate: typeof item.judgment_date === 'string' ? item.judgment_date : typeof item.decision_date === 'string' ? item.decision_date : undefined,
      cause: typeof item.cause === 'string' ? item.cause : undefined,
      url: typeof item.url === 'string' ? item.url : undefined,
      digest: typeof item.digest === 'string' ? item.digest : typeof item.case_digest === 'string' ? item.case_digest : undefined,
      contentText: typeof item.content_text === 'string' ? item.content_text : undefined,
      hasFullText: typeof item.content_text === 'string' && item.content_text.trim().length > 0,
      summaryOnly: !(typeof item.content_text === 'string' && item.content_text.trim().length > 0),
    })
  }
  return { cases, nonCaseItems }
}

/**
 * 类案检索（A1217）：调现 MCP 已连接案例源，返回案例元数据/原文范围与覆盖说明。
 * @param input {query, sources:[{toolId, serverId?, label?}], runId?, signal?}
 * @param ports {callSourceTool(toolId,args,signal)→{data,isError,rawText,callId},
 *   allowedSourceTools:Set<string>, loadRuns(), saveRuns(runs), newId()}
 *   - sources 里不在 allowedSourceTools 的条目：具名跳过（not_case_source），不查。
 *   - 同 runId+同 queryRevision 重投：直接复用已存结果，不再实际检索（重投仅一次）。
 *   - 401/授权失败：failure 具名（kind='unauthorized'），不当零命中；全源失败=failed。
 */
export async function runCaseSearch(input, ports) {
  const query = typeof input?.query === 'string' ? input.query.trim() : ''
  if (!query) throw caseError('validation_error', 'case_search 需要非空 query', 400)
  const requested = Array.isArray(input?.sources) ? input.sources : []
  const runs = ports.loadRuns()
  const allowed = ports.allowedSourceTools instanceof Set ? ports.allowedSourceTools : new Set(ports.allowedSourceTools ?? [])
  const usable = requested.filter((source) => source?.toolId && allowed.has(source.toolId))
  const skipped = requested
    .filter((source) => !source?.toolId || !allowed.has(source.toolId))
    .map((source) => ({ toolId: source?.toolId ?? null, reason: 'not_case_source' }))
  // K0028 负向验收：无已连接案例源=连接不可用具名失败，不当零命中/空结果
  if (usable.length === 0) {
    throw caseError('case_source_not_configured', '无已连接的司法案例源（目录未配置案例检索工具）：case_search 具名不可用（连接不可用≠空结果）', 503)
  }
  const queryRevision = payloadRevisionOf({ query, sources: usable.map((source) => source.toolId) })

  // 重投复用：同 runId 且同 revision → 不再实际检索（重投仅一次实际检索）
  if (input?.runId) {
    const existing = runs.find((run) => run.runId === input.runId)
    if (existing) {
      if (existing.queryRevision !== queryRevision) {
        throw caseError('revision_mismatch', `该 run 记录的是另一版查询（存档 revision=${existing.queryRevision.slice(0, 8)}…，本次=${queryRevision.slice(0, 8)}…）；改条件后旧 run 不能续用，请开新 run`, 409)
      }
      return {
        ok: true,
        reused: true,
        runId: existing.runId,
        opId: existing.opId,
        queryRevision: existing.queryRevision,
        status: existing.status,
        cases: existing.cases,
        nonCaseItems: existing.nonCaseItems,
        coverage: { sources: existing.sources, fetched: existing.fetched, failures: existing.failures ?? [], skippedSources: existing.skippedSources ?? [] },
        confirmedNoResults: existing.confirmedNoResults,
        note: '同操作 ID 重投：复用已落盘结果，未再次实际检索。',
      }
    }
  }

  const runId = input?.runId || ports.newId()
  const opId = `csrun_${runId}`
  const failures = []
  const callIds = []
  const cases = []
  const nonCaseItems = []
  let fetched = 0
  for (const source of usable) {
    let result
    try {
      result = await ports.callSourceTool(source.toolId, { query }, input?.signal)
    } catch (error) {
      const unauthorized = /AUTH|UNAUTHORIZED|401|403|授权/i.test(String(error?.code ?? '')) || /AUTH|授权|无权/i.test(String(error?.message ?? ''))
      failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: unauthorized ? 'unauthorized' : 'error', code: String(error?.code ?? 'case_source_error'), message: String(error?.message ?? error).slice(0, 160) })
      continue
    }
    callIds.push(result?.callId ?? null)
    if (result?.isError) {
      failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: 'tool_error', code: 'case_source_tool_error', message: String(result?.rawText ?? '数据源返回错误').slice(0, 160) })
      continue
    }
    const data = result?.data
    const items = Array.isArray(data) ? data : Array.isArray(data?.lst) ? data.lst : Array.isArray(data?.items) ? data.items : Array.isArray(data?.Data) ? data.Data : []
    fetched += items.length
    const parsed = parseCaseItems(items)
    for (const item of parsed.cases) cases.push({ ...item, source: source.label ?? source.toolId, toolId: source.toolId, callId: result?.callId ?? null })
    for (const entry of parsed.nonCaseItems) nonCaseItems.push({ ...entry, source: source.label ?? source.toolId, toolId: source.toolId })
  }

  // 状态判定：401/失败不当零命中——有失败且零命中 = failed，不出「无类案」口径
  let status
  if (cases.length > 0 && failures.length > 0) status = 'partial_results'
  else if (cases.length > 0) status = 'results'
  else if (failures.length > 0) status = 'failed'
  else status = 'empty'

  const record = {
    runId,
    opId,
    queryRevision,
    query,
    sources: usable.map((source) => ({ toolId: source.toolId, label: source.label ?? source.toolId })),
    skippedSources: skipped,
    status,
    caseCount: cases.length,
    nonCaseCount: nonCaseItems.length,
    fetched,
    callIds,
    failures,
    cases,
    nonCaseItems,
    createdAt: new Date().toISOString(),
    confirmedNoResults: null,
  }
  runs.push(record)
  ports.saveRuns(runs)
  const notes = {
    results: '检索返回案例元数据；来源覆盖与原文范围随行（summaryOnly=只有摘要）。',
    empty: '无结果是本次来源与本次查询为空，不是世上无类案；可改查询或显式确认空结果。',
    partial_results: '部分来源具名失败（failures），命中结果不冒全量。',
    failed: '来源调用失败（含授权失效）具名列出，不当零命中处理。',
  }
  return {
    ok: true,
    reused: false,
    runId,
    opId,
    queryRevision,
    status,
    cases,
    nonCaseItems,
    coverage: { sources: record.sources, fetched, failures, skippedSources: skipped },
    confirmedNoResults: null,
    note: notes[status],
  }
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
