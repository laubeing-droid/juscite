/** Registry paths, loopback tasks lookup, analysis stale/runs read models, and scoped audit. */
import { dirname, join } from 'node:path'
import { NamedApiError } from '../shared.js'
import { checkStale, RULE_VERSION } from '../../upstream/stale-case-rules/stale-rules.js'
import { assertSafeCaseId, clampLimit } from './helpers.js'

export function resolveRegistryPaths(config) {
  const envCasesDb = typeof process.env.JUSCITE_CASES_REGISTRY_DB === 'string' ? process.env.JUSCITE_CASES_REGISTRY_DB.trim() : ''
  const envCasesRoot = typeof process.env.JUSCITE_CASES_REGISTRY_ROOT === 'string' ? process.env.JUSCITE_CASES_REGISTRY_ROOT.trim() : ''
  const envClientsDb = typeof process.env.JUSCITE_CLIENTS_BOOK_DB === 'string' ? process.env.JUSCITE_CLIENTS_BOOK_DB.trim() : ''
  const base = typeof config?.dataDir === 'string' && config.dataDir.trim() !== ''
    ? config.dataDir.trim()
    : (typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : '')
  if (envCasesDb !== '' && envClientsDb !== '') {
    return {
      casesDb: envCasesDb,
      caseRoot: envCasesRoot !== '' ? envCasesRoot : join(dirname(envCasesDb), 'juscite.cases.registry', 'cases'),
      clientsDb: envClientsDb,
    }
  }
  if (base === '') {
    throw new Error(
      'registry storage location unresolved: need config.dataDir / env JUSCITE_CASES_REGISTRY_DB+JUSCITE_CLIENTS_BOOK_DB / env JUSCITE_DATA_DIR'
      + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；'
      + '缺省拒开第二份数据面=fail-closed，不静默）',
    )
  }
  const modulesDir = join(base, 'modules')
  return {
    casesDb: envCasesDb !== '' ? envCasesDb : join(modulesDir, 'juscite.cases.registry.db'),
    caseRoot: envCasesRoot !== '' ? envCasesRoot : join(modulesDir, 'juscite.cases.registry', 'cases'),
    clientsDb: envClientsDb !== '' ? envClientsDb : join(modulesDir, 'juscite.clients.book.db'),
  }
}

/** detail tasks 域回环读面（日程待办域搬迁 2026-11-25：上游改 butler DSH 插件
 * 承接面 /api/juscite-butler/tasks?caseId=，经 plugin-api 分派行——原 runtime
 * /v1/juscite.tasks.board/tasks 行随搬迁退役；响应形状零变 {tasks,count}）。
 * 缺省/失败 = null（调用方转 tasks:[] + pending 具名，不冒充）。 */
export async function tasksByCaseLoopback(caseId, requestHeaders = {}) {
  const base = typeof process.env.JUSCITE_RUNTIME_URL === 'string' ? process.env.JUSCITE_RUNTIME_URL.trim() : ''
  if (base === '') return null
  const target = new URL(base)
  if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) return null
  try {
    const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
    const res = await fetch(`${base}/v1/dsh/plugin-api/api/juscite-butler/tasks?caseId=${encodeURIComponent(caseId)}`, {
      method: 'GET',
      headers: { ...(requestHeaders.cookie ? { cookie: requestHeaders.cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(5_000),
      redirect: 'error',
    })
    if (!res.ok) return null
    const body = await res.json()
    return Array.isArray(body?.tasks) ? body.tasks : null
  } catch {
    return null
  }
}

// ===========================================================================
// P13-W23：案件分析读面投影（总览/运行/事件流/分区工作区）与发布登记
// 总览是投影不是第二事实源：读现 cases 库 case_ai_requests / audit_events 与
// 现 detail 聚合；发布只写 case_ai_requests.result.publish 并引用文书 ID。
// ===========================================================================

export const AI_REQUEST_KINDS_SQL = "kind IN ('autoFill','analyzeImportFolder','recognizeContract')"
export const AI_REQUEST_STATUSES = ['pending', 'reviewed', 'bridge_missing', 'failed', 'error', 'running', 'done', 'aborted', 'stale']

/** P13-W23：单条分析运行的版本基准/人工复核/发布状态投影（result JSON 坏数据按未复核处理）。 */
export function runStale(caseRow, run) {
  let result = run?.result ?? null
  if (typeof result === 'string') {
    try { result = JSON.parse(result) } catch { result = null }
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) result = null
  const raw = result?.inputRevision
  const revision = raw === null || raw === undefined || raw === '' ? 0 : Number(raw)
  const basisRevision = Number.isFinite(revision) ? revision : 0
  const currentRevision = Number(caseRow?.revision ?? 0)
  return {
    stale: basisRevision < currentRevision,
    basisRevision,
    reviewed: !!result?.decision,
    published: !!result?.publish,
  }
}

/** P13-W23：case_ai_requests 单行 → 运行读面（解析失败原样列出并标 parse_error）。 */
export function analysisRunRow(row, caseRow) {
  let result = null
  let parseError = false
  if (row.result !== null && row.result !== undefined && row.result !== '') {
    try { result = JSON.parse(row.result) } catch { parseError = true }
  }
  const parsed = result && typeof result === 'object' && !Array.isArray(result) ? result : null
  return {
    id: row.id,
    kind: ['autoFill', 'analyzeImportFolder', 'recognizeContract', 'reaggregate', 'case_profile_extract'].includes(row.kind) ? row.kind : 'autoFill',
    caseId: row.case_id,
    targetPath: row.target_path,
    status: AI_REQUEST_STATUSES.includes(row.status) ? row.status : 'pending',
    errorCode: row.error_code,
    result: parseError ? row.result : parsed,
    ...(parseError ? { parse_error: true } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...runStale(caseRow, { result: parsed }),
    suggestion: parsed?.suggestion ?? null,
    finalText: parsed?.finalText ?? null,
    decision: parsed?.decision ?? null,
    reason: parsed?.reason ?? null,
  }
}

export function parsePositiveLimit(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) throw new NamedApiError('validation_error', 'limit 须为正整数', 400)
  return Math.min(value, max)
}

export function parsePagingOffset(raw) {
  if (raw === undefined || raw === null || raw === '') return 0
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) throw new NamedApiError('validation_error', 'offset 须为非负整数', 400)
  return value
}

/** P13-W23：GET /analysis/runs 的运行页（SQL 分页，只读 case_ai_requests；不一次载全量）。 */
export function analysisAiRuns(cases, query = {}) {
  const caseId = assertSafeCaseId(query.caseId ?? '')
  const caseRow = cases.get(caseId)
  if (!caseRow) throw new NamedApiError('not_found', `case not found: ${caseId}`, 404)
  const limit = parsePositiveLimit(query.limit, 20, 200)
  const offset = parsePagingOffset(query.offset)
  const where = `${AI_REQUEST_KINDS_SQL} AND case_id = ?`
  const total = Number(cases.db.prepare(`SELECT COUNT(*) AS n FROM case_ai_requests WHERE ${where}`).get(caseId).n)
  const rows = cases.db.prepare(`SELECT * FROM case_ai_requests WHERE ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`).all(caseId, limit, offset)
  return { runs: rows.map((row) => analysisRunRow(row, caseRow)), total, offset, limit }
}

/**
 * P13-W52（C014）：派生产物陈旧标记读面——GET /analysis/stale 的 caseId-only sweep 分支
 * （runId 分支＝P04-W05 单产物 reasons 读，注册点在 case-analysis.js：exact 路由单注册，
 * 按 query 分支共用同一路由名）。对带输入谱系（result JSON inputs.evidenceIds
 * [{id,revision}]）的 case_ai_requests 行逐条比对当前证据 revision：任一方向漂移即
 * 「原输入已变化（列 file 名）」（迟到产物带实际输入版本提交后随旧源比同样标 stale）；
 * 无谱系/登记证据已不存在/未知输入类型一律「未核」，不重算不冒充。静态六条规则纯匹配
 * 零外呼零时钟（云同步明确不接）；旧结果版本保留，刷新由用户显式触发，本读面只读不改行。
 */
export function analysisStaleSweep(cases, evidenceStore, rawCaseId) {
  const id = assertSafeCaseId(rawCaseId ?? '')
  if (!cases.get(id)) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
  const liveEvidence = (evidenceId) => evidenceStore?.db
    .prepare('SELECT name, revision FROM evidence_records WHERE id = ? AND case_id = ? AND deleted_at IS NULL')
    .get(evidenceId, id) ?? null
  const results = cases.listAiRequests({ caseId: id, limit: 200 }).map((row) => {
    const registered = Array.isArray(row.result?.inputs?.evidenceIds)
      ? row.result.inputs.evidenceIds.filter((item) => item && typeof item.id === 'string' && Number.isSafeInteger(item.revision))
      : []
    if (!registered.length) return { id: row.id, kind: row.kind, stale: null, reason: '未核：无输入谱系' }
    const resolved = [], lost = []
    for (const item of registered) {
      const live = liveEvidence(item.id)
      if (live) resolved.push({ id: item.id, name: live.name, revision: item.revision, current: live.revision, sourceType: 'file' })
      else lost.push(item.id)
    }
    if (!resolved.length) return { id: row.id, kind: row.kind, stale: null, reason: '未核：登记证据已不存在' }
    const mark = checkStale(row, resolved)
    if (mark.stale === false && lost.length) return { id: row.id, kind: row.kind, stale: null, reason: '未核：登记证据已不存在' }
    return { id: row.id, kind: row.kind, stale: mark.stale, reason: mark.reason }
  })
  return { results, ruleVersion: RULE_VERSION, scope: '静态规则匹配；旧结果版本保留，刷新由用户显式触发' }
}

// ===========================================================================
// 挂载面（33 条 exact 路由 + 审计账统一读出口）
// ===========================================================================

export function scopedAudit(db,opts){
      const {caseId,from,to,subject,operator,text,kind}=opts
      const joinActor=opts.evidence?'':"LEFT JOIN case_audit_actors t ON a.id=t.event_id"
      const actor=opts.evidence?"'未记录'":"coalesce(t.principal,'未记录')"
      const fallback=opts.evidence?"EXISTS(SELECT 1 FROM evidence e WHERE e.id=a.subject AND e.case_id=?)":"a.subject=? AND a.kind LIKE 'case.%'"
      return db.prepare(`SELECT a.id,a.created_at time,a.kind,coalesce(a.subject,'') subject,coalesce(a.payload_json,'') detail,
        ${actor} actor FROM audit_events a ${joinActor}
        WHERE a.created_at BETWEEN ? AND ? AND
        CASE WHEN json_valid(a.payload_json) THEN CASE WHEN json_type(a.payload_json,'$.caseId') IS NOT NULL THEN json_extract(a.payload_json,'$.caseId')=? ELSE ${fallback} END
          ELSE ${fallback} END
        AND instr(coalesce(a.subject,''),?) AND instr(${actor},?) AND instr(a.kind,?)
        AND instr(lower(a.kind||' '||coalesce(a.payload_json,'')),lower(?))
        ORDER BY a.created_at DESC,a.id LIMIT 5001`).all(from,to,caseId,caseId,caseId,subject,operator,kind,text)
}

