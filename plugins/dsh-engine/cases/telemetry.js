// P13-W19（A0757 主项）：案件遥测聚合与路由。
// 写面 = upstream/chronology-engine/telemetry-store.js（upstream-docs 遥测写面适配）；
// 读面聚合口径参照 upstream-docs services/ingest/src/telemetry.ts（按 agent/model/tool
// 明细聚合与 storage 字节），归属 cases：不复制 OpenCode session 框架，不建第二身份服务。
// 映射来源 = P13-W50 已落表的 case_threads（/threads/bind 写点），本文件不另建第二绑定表，
// 也不重复注册 /threads/bind；按案清除只清本补充遥测，不动原生聊天与原生 usage 账。
import { existsSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  openTelemetryDb, recordGeneration, readGenerations, recordTurn, recordToolCall, markSessionStatus,
} from './upstream/chronology-engine/telemetry-store.js'

const EVENT_KINDS = ['turn_started', 'turn_completed', 'turn_failed', 'turn_aborted', 'usage', 'tool_call_started', 'tool_call_finished']
const MAX_FULL_ROWS = 5000
const BATCH_SIZE = 500
const DEFAULT_TIMEOUT_MS = 10_000
const HISTORY_NOTE = '历史未采集：仅记录接入后的补充遥测；原生聊天记录与原生 usage 账不在本库，也不随本库清除'

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const count = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0
}
const eventTs = (ev) => {
  if (typeof ev?.timestamp === 'number' && Number.isFinite(ev.timestamp)) return ev.timestamp
  if (typeof ev?.timestamp === 'string') {
    const ms = Date.parse(ev.timestamp)
    if (Number.isFinite(ms)) return ms
  }
  return Date.now()
}
const textLength = (value) => {
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + textLength(item), 0)
  if (!isObject(value)) return 0
  return textLength(value.text) + textLength(value.output) + textLength(value.result)
}

function resolveTelemetryDbPath(config) {
  const fromEnv = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  const fromConfig = typeof config?.dataDir === 'string' ? config.dataDir.trim() : ''
  const base = fromEnv || fromConfig
  if (!base) throw new Error('cases telemetry storage location unresolved: need env JUSCITE_DATA_DIR or config.dataDir (no cwd fallback)')
  return join(base, 'modules', 'juscite.cases.telemetry.db')
}

function resolveTimeoutMs() {
  const raw = process.env.JUSCITE_TELEMETRY_AGG_TIMEOUT_MS
  if (raw === undefined || raw === '') return DEFAULT_TIMEOUT_MS
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_TIMEOUT_MS
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})
const fail = (code, message, status) => json({ ok: false, code, message }, status)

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
  const dbPath = resolveTelemetryDbPath(config)
  let db
  try {
    db = openTelemetryDb(dbPath)
  } catch (error) {
    throw new Error(`cases telemetry db unavailable: ${dbPath} (${error instanceof Error ? error.message : String(error)})`, { cause: error })
  }
  // 本包维护的落案快照：线程绑定到案件的区间（W50 的 case_threads 是写点真源；
  // 切换/重绑时旧行不误入另案，未绑定事件不落任何案件行）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS telemetry_bindings (
      thread_id TEXT NOT NULL,
      case_id TEXT NOT NULL,
      bound_at INTEGER NOT NULL,
      PRIMARY KEY (thread_id, case_id)
    );
  `)

  const metaAdd = (key, delta = 1) => {
    db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + ? AS TEXT)`)
      .run(key, String(delta), delta)
  }
  const metaInt = (key) => {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
    const n = Number(row?.value ?? 0)
    return Number.isFinite(n) ? n : 0
  }
  const bindingOf = (threadId) => {
    const rows = cases.db.prepare("SELECT DISTINCT case_id FROM case_threads WHERE thread_id = ? AND case_id <> ''").all(threadId)
    if (rows.length === 1) return { caseId: rows[0].case_id }
    if (rows.length > 1) return { ambiguous: true }
    return { unbound: true }
  }
  const lastBinding = new Map()
  const rememberBinding = (threadId, caseId, boundAt) => {
    const prior = lastBinding.get(threadId)
    if (prior === caseId) return
    const hadOther = db.prepare('SELECT 1 AS x FROM telemetry_bindings WHERE thread_id = ? AND case_id <> ? LIMIT 1').get(threadId, caseId)
    const at = Number.isFinite(boundAt) ? boundAt : Date.now()
    if (prior !== undefined || hadOther) {
      db.prepare(`INSERT INTO telemetry_bindings (thread_id, case_id, bound_at) VALUES (?, ?, ?)
        ON CONFLICT(thread_id, case_id) DO UPDATE SET bound_at = excluded.bound_at`).run(threadId, caseId, at)
    } else {
      db.prepare('INSERT OR IGNORE INTO telemetry_bindings (thread_id, case_id, bound_at) VALUES (?, ?, ?)').run(threadId, caseId, at)
    }
    lastBinding.set(threadId, caseId)
  }

  const seen = new Set()
  const toolStarts = new Map()
  const activeTurn = new Map()
  let lastError = null

  const writeEvent = (kind, ev, threadId) => {
    if (kind === 'turn_started') {
      const row = db.prepare('SELECT COALESCE(MAX(turn_index), -1) AS last FROM turns WHERE session_id = ?').get(threadId)
      const turnIndex = Number(row?.last ?? -1) + 1
      activeTurn.set(threadId, turnIndex)
      recordTurn(db, {
        sessionID: threadId,
        parentID: typeof ev.parentID === 'string' && ev.parentID ? ev.parentID : undefined,
        turnIndex,
        model: typeof ev.model === 'string' ? ev.model : '',
        agent: typeof ev.agent === 'string' && ev.agent ? ev.agent : 'assistant',
        contextChars: count(ev.contextChars),
        estimatedInputTokens: count(ev.estimatedInputTokens),
      })
      return
    }
    if (kind === 'turn_completed' || kind === 'turn_failed' || kind === 'turn_aborted') {
      markSessionStatus(db, threadId, kind === 'turn_completed' ? 'idle' : 'finished')
      activeTurn.delete(threadId)
      return
    }
    if (kind === 'usage') {
      const tokens = isObject(ev.tokens) ? ev.tokens : {}
      const cache = isObject(tokens.cache) ? tokens.cache : {}
      const snapshot = isObject(ev.usage) ? ev.usage : {}
      const input = count(tokens.input ?? snapshot.promptTokens)
      const output = count(tokens.output ?? snapshot.completionTokens)
      const reasoning = count(tokens.reasoning ?? snapshot.reasoningTokens)
      const cacheRead = count(cache.read ?? snapshot.cacheHitTokens ?? snapshot.cachedTokens)
      const cacheWrite = count(cache.write ?? snapshot.cacheMissTokens)
      const total = input + output + reasoning + cacheRead + cacheWrite
      let cost = typeof ev.cost === 'number' && Number.isFinite(ev.cost) ? ev.cost
        : typeof snapshot.costUsd === 'number' && Number.isFinite(snapshot.costUsd) ? snapshot.costUsd : null
      const priceHint = ev.price_state ?? ev.priceState ?? snapshot.price_state
      const usageKnown = ev.usageKnown === true || snapshot.usageKnown === true
      if (priceHint === 'zero') cost = 0
      else if (priceHint === 'unknown') cost = null
      else if (cost === null && usageKnown && total === 0) cost = 0
      recordGeneration(db, {
        ts: eventTs(ev),
        agent: typeof ev.agent === 'string' && ev.agent ? ev.agent : 'assistant',
        model: typeof ev.modelId === 'string' && ev.modelId ? ev.modelId : (typeof ev.model === 'string' ? ev.model : ''),
        tokens: { input, output, reasoning, cache: { read: cacheRead, write: cacheWrite } },
        cost,
        session: threadId,
      })
      return
    }
    if (kind === 'tool_call_started') {
      const item = isObject(ev.item) ? ev.item : {}
      const callId = typeof ev.callId === 'string' && ev.callId ? ev.callId : (typeof item.callId === 'string' ? item.callId : '')
      if (callId) toolStarts.set(threadId + '|' + callId, eventTs(ev))
      return
    }
    if (kind === 'tool_call_finished') {
      const item = isObject(ev.item) ? ev.item : {}
      const callId = typeof ev.callId === 'string' && ev.callId ? ev.callId : (typeof item.callId === 'string' ? item.callId : '')
      const key = threadId + '|' + callId
      const startedAt = callId ? toolStarts.get(key) : undefined
      if (callId) toolStarts.delete(key)
      let durationMs = null
      if (startedAt !== undefined) durationMs = Math.max(0, eventTs(ev) - startedAt)
      else if (typeof item.createdAt === 'string' && typeof item.finishedAt === 'string') {
        const a = Date.parse(item.createdAt), b = Date.parse(item.finishedAt)
        if (Number.isFinite(a) && Number.isFinite(b)) durationMs = Math.max(0, b - a)
      }
      const output = item.text ?? item.output ?? item.result
      recordToolCall(db, {
        sessionID: threadId,
        turnIndex: activeTurn.has(threadId) ? activeTurn.get(threadId) : null,
        tool: typeof ev.toolName === 'string' && ev.toolName ? ev.toolName : (typeof item.toolName === 'string' && item.toolName ? item.toolName : 'unknown'),
        agent: typeof ev.agent === 'string' ? ev.agent : null,
        durationMs,
        outputChars: output === undefined || output === null ? null : textLength(output),
        phase: ev.isError === true || item.isError === true ? 'error' : 'ok',
      })
    }
  }

  const onEvent = (kind, ev, threadArg) => {
    try {
      const threadId = typeof ev?.threadId === 'string' && ev.threadId ? ev.threadId : (typeof threadArg === 'string' ? threadArg : '')
      if (!threadId) return
      if (Number.isFinite(ev?.seq)) {
        const key = threadId + ':' + kind + ':' + ev.seq
        if (seen.has(key)) return
        seen.add(key)
        if (seen.size > 200_000) seen.delete(seen.values().next().value)
      }
      const binding = bindingOf(threadId)
      if (binding.unbound) { metaAdd('unbound_events'); return }
      if (binding.ambiguous) { metaAdd('ambiguous_events'); return }
      rememberBinding(threadId, binding.caseId, eventTs(ev))
      writeEvent(kind, ev ?? {}, threadId)
    } catch (error) {
      // 写面故障不打断对话事件分发，但绝不静默：记录并在 summary 具名透出。
      lastError = error instanceof Error ? error.message : String(error)
    }
  }

  const disposers = EVENT_KINDS.map((kind) => ctx.on(kind, (ev, threadId) => onEvent(kind, ev, threadId)))

  // 按案时间窗：绑定快照按 (bound_at, rowid) 排序，下一绑定的 bound_at 即本窗上界；
  // 跨案变动/重绑后旧行不误入另案。
  const bindingWindows = (caseId) => {
    const all = db.prepare('SELECT rowid AS rid, thread_id, case_id, bound_at FROM telemetry_bindings ORDER BY thread_id, bound_at, rowid').all()
    const byThread = new Map()
    for (const row of all) {
      const list = byThread.get(row.thread_id) ?? []
      list.push(row)
      byThread.set(row.thread_id, list)
    }
    const windows = []
    for (const [threadId, list] of byThread) {
      for (let i = 0; i < list.length; i++) {
        if (list[i].case_id !== caseId) continue
        windows.push({ threadId, start: list[i].bound_at, end: i + 1 < list.length ? list[i + 1].bound_at : null })
      }
    }
    return windows
  }
  const inWindow = (windowsByThread, threadId, ts) => {
    const list = windowsByThread.get(threadId)
    if (!list) return false
    return list.some((w) => ts >= w.start && (w.end === null || ts < w.end))
  }
  const windowsByThread = (windows) => {
    const map = new Map()
    for (const w of windows) {
      const list = map.get(w.threadId) ?? []
      list.push(w)
      map.set(w.threadId, list)
    }
    return map
  }
  const liveAmbiguous = (caseId) => {
    const live = new Map()
    for (const row of cases.db.prepare("SELECT thread_id, case_id FROM case_threads WHERE case_id <> ''").all()) {
      const set = live.get(row.thread_id) ?? new Set()
      set.add(row.case_id)
      live.set(row.thread_id, set)
    }
    const ambiguous = []
    for (const [threadId, set] of live) {
      if (set.size > 1 && set.has(caseId)) ambiguous.push(threadId)
    }
    return ambiguous
  }
  const storageStats = () => {
    const sizes = { file: basename(dbPath), scope: 'telemetry_db_only', dbBytes: 0, walBytes: 0, shmBytes: 0, totalBytes: 0 }
    for (const [key, suffix] of [['dbBytes', ''], ['walBytes', '-wal'], ['shmBytes', '-shm']]) {
      try { sizes[key] = statSync(dbPath + suffix).size } catch (error) { if (error?.code !== 'ENOENT') throw error }
      sizes.totalBytes += sizes[key]
    }
    return sizes
  }
  const readJsonBody = async (request) => {
    const text = await request.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { return 'invalid' }
  }

  apiRoute('/telemetry/summary', ['GET', 'HEAD'], async (request) => {
    const caseId = (new URL(request.url).searchParams.get('caseId') ?? '').trim()
    if (!caseId) return fail('validation_error', 'telemetry summary needs caseId', 400)
    if (!cases.get(caseId)) return fail('not_found', `case not found: ${caseId}`, 404)
    try {
      const started = Date.now()
      const timeoutMs = resolveTimeoutMs()
      const windows = bindingWindows(caseId)
      const ambiguousThreads = liveAmbiguous(caseId)
      const partialReasons = []
      if (ambiguousThreads.length) partialReasons.push('ambiguous_thread_binding:' + ambiguousThreads.join(','))
      const effective = windowsByThread(windows.filter((w) => !ambiguousThreads.includes(w.threadId)))

      const allRows = readGenerations(db)
      const rowLimitExceeded = allRows.length > MAX_FULL_ROWS
      if (rowLimitExceeded) partialReasons.push(`row_limit_exceeded:${allRows.length}>${MAX_FULL_ROWS}`)
      const rows = []
      const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
      const price = { pricedCount: 0, pricedCostUsd: 0, zeroCount: 0, unknownCount: 0 }
      const threads = new Set()
      let timedOut = false
      for (let i = 0; i < allRows.length; i += BATCH_SIZE) {
        const batch = allRows.slice(i, i + BATCH_SIZE)
        for (const row of batch) {
          if (!row.session || !inWindow(effective, row.session, row.ts)) continue
          threads.add(row.session)
          const t = row.tokens
          tokens.input += t.input
          tokens.output += t.output
          tokens.reasoning += t.reasoning
          tokens.cacheRead += t.cache.read
          tokens.cacheWrite += t.cache.write
          tokens.total += t.input + t.output + t.reasoning + t.cache.read + t.cache.write
          const costUsd = typeof row.cost === 'number' && Number.isFinite(row.cost) ? row.cost : null
          const price_state = costUsd === null ? 'unknown' : costUsd === 0 ? 'zero' : 'priced'
          if (price_state === 'unknown') price.unknownCount += 1
          else if (price_state === 'zero') price.zeroCount += 1
          else { price.pricedCount += 1; price.pricedCostUsd += costUsd }
          rows.push({
            ts: row.ts, threadId: row.session, agent: row.agent, model: row.model,
            tokens: { ...t, cache: { ...t.cache } }, costUsd, price_state,
            usage_json: JSON.stringify({
              prompt_tokens: t.input, completion_tokens: t.output, reasoning_tokens: t.reasoning,
              cache_read_tokens: t.cache.read, cache_write_tokens: t.cache.write,
            }),
          })
        }
        if (timeoutMs <= 0 || Date.now() - started > timeoutMs) {
          timedOut = true
          partialReasons.push(`aggregation_timeout:${timeoutMs}ms`)
          break
        }
      }

      const toolMap = new Map()
      let turnCount = 0
      for (const row of db.prepare('SELECT session_id, ts, tool, duration_ms, phase FROM tool_calls ORDER BY ts').all()) {
        if (!inWindow(effective, row.session_id, row.ts)) continue
        threads.add(row.session_id)
        const entry = toolMap.get(row.tool) ?? { tool: row.tool, calls: 0, totalDurationMs: 0, durations: 0, minDurationMs: null, maxDurationMs: null, errors: 0 }
        entry.calls += 1
        if (row.phase === 'error') entry.errors += 1
        if (typeof row.duration_ms === 'number' && Number.isFinite(row.duration_ms)) {
          entry.totalDurationMs += row.duration_ms
          entry.durations += 1
          entry.minDurationMs = entry.minDurationMs === null ? row.duration_ms : Math.min(entry.minDurationMs, row.duration_ms)
          entry.maxDurationMs = entry.maxDurationMs === null ? row.duration_ms : Math.max(entry.maxDurationMs, row.duration_ms)
        }
        toolMap.set(row.tool, entry)
      }
      for (const row of db.prepare('SELECT session_id, ts FROM turns').all()) {
        if (!inWindow(effective, row.session_id, row.ts)) continue
        threads.add(row.session_id)
        turnCount += 1
      }
      const tools = [...toolMap.values()]
        .map((entry) => ({
          tool: entry.tool, calls: entry.calls, errors: entry.errors,
          totalDurationMs: entry.totalDurationMs,
          avgDurationMs: entry.durations ? Math.round(entry.totalDurationMs / entry.durations) : null,
          minDurationMs: entry.minDurationMs, maxDurationMs: entry.maxDurationMs,
        }))
        .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool))

      const partial = partialReasons.length > 0
      return json({
        ok: true, caseId,
        partial, partialReason: partial ? partialReasons.join('; ') : null,
        threads: threads.size, turns: turnCount, requests: rows.length,
        tokens, price, tools,
        rows: rowLimitExceeded ? rows.slice(0, MAX_FULL_ROWS) : rows,
        rowsTruncated: rowLimitExceeded,
        unbound: metaInt('unbound_events'), ambiguous: metaInt('ambiguous_events'),
        storage: storageStats(),
        history: 'not_recorded', historyNote: HISTORY_NOTE,
        scope: 'supplemental_telemetry_only',
        ...(lastError ? { lastError } : {}),
        generatedAt: Date.now(),
      })
    } catch (error) {
      return fail('telemetry_unavailable', error instanceof Error ? error.message : String(error), 500)
    }
  })

  apiRoute('/telemetry/clear', ['POST'], async (request) => {
    if (request.signal?.aborted) return fail('request_aborted', '请求已中止，未清除任何遥测', 400)
    const body = await readJsonBody(request)
    if (body === 'invalid' || !isObject(body)) return fail('validation_error', 'telemetry clear needs a JSON object body', 400)
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : ''
    if (!caseId) return fail('validation_error', 'telemetry clear needs caseId', 400)
    if (!cases.get(caseId)) return fail('not_found', `case not found: ${caseId}`, 404)
    if (request.signal?.aborted) return fail('request_aborted', '请求已中止，未清除任何遥测', 400)
    try {
      const windows = bindingWindows(caseId)
      const cleared = { turns: 0, toolCalls: 0, generations: 0, sessions: 0, bindings: 0 }
      const touchedThreads = new Set()
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const w of windows) {
          touchedThreads.add(w.threadId)
          const del = (table) => {
            if (w.end === null) return db.prepare(`DELETE FROM ${table} WHERE session_id = ? AND ts >= ?`).run(w.threadId, w.start).changes
            return db.prepare(`DELETE FROM ${table} WHERE session_id = ? AND ts >= ? AND ts < ?`).run(w.threadId, w.start, w.end).changes
          }
          cleared.turns += Number(del('turns'))
          cleared.toolCalls += Number(del('tool_calls'))
          cleared.generations += Number(del('generations'))
          cleared.bindings += Number(db.prepare('DELETE FROM telemetry_bindings WHERE thread_id = ? AND case_id = ?').run(w.threadId, caseId).changes)
        }
        for (const threadId of touchedThreads) {
          const left = db.prepare(`SELECT
            (SELECT COUNT(*) FROM turns WHERE session_id = ?) +
            (SELECT COUNT(*) FROM tool_calls WHERE session_id = ?) +
            (SELECT COUNT(*) FROM generations WHERE session_id = ?) +
            (SELECT COUNT(*) FROM telemetry_bindings WHERE thread_id = ?) AS n`).get(threadId, threadId, threadId, threadId)
          if (Number(left?.n ?? 0) === 0) {
            cleared.sessions += Number(db.prepare('DELETE FROM sessions WHERE id = ?').run(threadId).changes)
          }
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return json({
        ok: true, caseId, scope: 'supplemental_telemetry_only',
        nativeChat: 'untouched', nativeUsage: 'untouched',
        cleared,
        message: '已清除本案补充遥测；原生聊天记录与原生 usage 账不受影响',
      })
    } catch (error) {
      return fail('telemetry_unavailable', error instanceof Error ? error.message : String(error), 500)
    }
  })

  ctx.effect(() => () => {
    for (const dispose of disposers) { try { dispose() } catch { /* dispose best-effort */ } }
    try { db.close() } catch { /* already closed */ }
  })
}

export { HISTORY_NOTE }
