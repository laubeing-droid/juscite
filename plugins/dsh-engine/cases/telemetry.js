// P13-W19（A0757 主项）：案件遥测聚合与路由。
// 写面 = upstream/chronology-engine/telemetry-store.js；映射来源 = case_threads；
// 按案清除只清本补充遥测，不动原生聊天与原生 usage 账。
import { jsonResponse, queryOf, readOptionalJson, trimStr } from './lib/shared.js'
import {
  EVENT_KINDS, HISTORY_NOTE, buildTelemetrySummary, clearCaseTelemetry,
  handleTelemetryEvent, isObject, openCasesTelemetryDb,
} from './lib/domain/telemetry-ops.js'

const fail = (code, message, status) => jsonResponse({ ok: false, code, message }, status)

function handleSummaryRequest(state, request) {
  const caseId = trimStr(queryOf(request).get('caseId'))
  if (!caseId) return fail('validation_error', 'telemetry summary needs caseId', 400)
  if (!state.cases.get(caseId)) return fail('not_found', `case not found: ${caseId}`, 404)
  try {
    return jsonResponse(buildTelemetrySummary(state, caseId))
  } catch (error) {
    return fail('telemetry_unavailable', error instanceof Error ? error.message : String(error), 500)
  }
}

async function handleClearRequest(state, request) {
  if (request.signal?.aborted) return fail('request_aborted', '请求已中止，未清除任何遥测', 400)
  const body = await readOptionalJson(request).catch(() => 'invalid')
  if (body === 'invalid' || !isObject(body)) return fail('validation_error', 'telemetry clear needs a JSON object body', 400)
  const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : ''
  if (!caseId) return fail('validation_error', 'telemetry clear needs caseId', 400)
  if (!state.cases.get(caseId)) return fail('not_found', `case not found: ${caseId}`, 404)
  if (request.signal?.aborted) return fail('request_aborted', '请求已中止，未清除任何遥测', 400)
  try {
    const cleared = clearCaseTelemetry(state, caseId)
    return jsonResponse({
      ok: true, caseId, scope: 'supplemental_telemetry_only',
      nativeChat: 'untouched', nativeUsage: 'untouched', cleared,
      message: '已清除本案补充遥测；原生聊天记录与原生 usage 账不受影响',
    })
  } catch (error) {
    return fail('telemetry_unavailable', error instanceof Error ? error.message : String(error), 500)
  }
}

/**
 * 挂载案件补充遥测：订阅现 events 目录的 turn/usage/tool 事件，按 case_threads 落案，
 * 提供按案聚合读面与按案清除写面。
 * @param {any} ctx - plugin context（需要 on/effect）。
 * @param {{ cases: any }} registry - cases 域 handle（registry.cases 提供 db/get）。
 * @param {{ apiRoute: Function, config?: any }} options - index.js 的 apiRoute 包装与部署配置。
 */
export function mountCaseTelemetry(ctx, { cases } = {}, { apiRoute, config } = {}) {
  if (!cases?.db || typeof cases.get !== 'function') throw new Error('mountCaseTelemetry needs cases registry handle')
  if (typeof apiRoute !== 'function') throw new Error('mountCaseTelemetry needs apiRoute wrapper')
  const { db, dbPath } = openCasesTelemetryDb(config)
  const state = {
    cases, db, dbPath,
    lastBinding: new Map(), seen: new Set(), toolStarts: new Map(), activeTurn: new Map(), lastError: null,
  }
  const disposers = EVENT_KINDS.map((kind) => ctx.on(kind, (ev, threadId) => handleTelemetryEvent(state, kind, ev, threadId)))
  apiRoute('/telemetry/summary', ['GET', 'HEAD'], async (request) => handleSummaryRequest(state, request))
  apiRoute('/telemetry/clear', ['POST'], async (request) => handleClearRequest(state, request))
  ctx.effect(() => () => {
    for (const dispose of disposers) { try { dispose() } catch { /* dispose best-effort */ } }
    try { db.close() } catch { /* already closed */ }
  })
}

export { HISTORY_NOTE }
