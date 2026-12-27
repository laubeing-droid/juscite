/**
 * P13-W19 案件补充遥测核心逻辑：事件落库、按案时间窗绑定、聚合读面与按案清除。
 */
import { statSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  openTelemetryDb, recordGeneration, readGenerations, recordTurn, recordToolCall, markSessionStatus,
} from '../../upstream/chronology-engine/telemetry-store.js'

export const EVENT_KINDS = ['turn_started', 'turn_completed', 'turn_failed', 'turn_aborted', 'usage', 'tool_call_started', 'tool_call_finished']
export const HISTORY_NOTE = '历史未采集：仅记录接入后的补充遥测；原生聊天记录与原生 usage 账不在本库，也不随本库清除'
const MAX_FULL_ROWS = 5000
const BATCH_SIZE = 500
const DEFAULT_TIMEOUT_MS = 10_000

export const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const count = (value) => { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0 }
const eventTs = (ev) => {
  if (typeof ev?.timestamp === 'number' && Number.isFinite(ev.timestamp)) return ev.timestamp
  if (typeof ev?.timestamp === 'string') { const ms = Date.parse(ev.timestamp); if (Number.isFinite(ms)) return ms }
  return Date.now()
}
const textLength = (value) => {
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + textLength(item), 0)
  return isObject(value) ? textLength(value.text) + textLength(value.output) + textLength(value.result) : 0
}

export function resolveTelemetryDbPath(config) {
  const fromEnv = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  const fromConfig = typeof config?.dataDir === 'string' ? config.dataDir.trim() : ''
  const base = fromEnv || fromConfig
  if (!base) throw new Error('cases telemetry storage location unresolved: need env JUSCITE_DATA_DIR or config.dataDir (no cwd fallback)')
  return join(base, 'modules', 'juscite.cases.telemetry.db')
}

export function openCasesTelemetryDb(config) {
  const dbPath = resolveTelemetryDbPath(config)
  let db
  try { db = openTelemetryDb(dbPath) }
  catch (error) { throw new Error(`cases telemetry db unavailable: ${dbPath} (${error instanceof Error ? error.message : String(error)})`, { cause: error }) }
  db.exec(`CREATE TABLE IF NOT EXISTS telemetry_bindings (
    thread_id TEXT NOT NULL, case_id TEXT NOT NULL, bound_at INTEGER NOT NULL, PRIMARY KEY (thread_id, case_id));`)
  return { db, dbPath }
}

function resolveTimeoutMs() {
  const raw = process.env.JUSCITE_TELEMETRY_AGG_TIMEOUT_MS
  if (raw === undefined || raw === '') return DEFAULT_TIMEOUT_MS
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_TIMEOUT_MS
}

const metaAdd = (db, key, delta = 1) => {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + ? AS TEXT)')
    .run(key, String(delta), delta)
}
const metaInt = (db, key) => {
  const n = Number(db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? 0)
  return Number.isFinite(n) ? n : 0
}

function bindingOf(casesDb, threadId) {
  const rows = casesDb.prepare("SELECT DISTINCT case_id FROM case_threads WHERE thread_id = ? AND case_id <> ''").all(threadId)
  if (rows.length === 1) return { caseId: rows[0].case_id }
  return rows.length > 1 ? { ambiguous: true } : { unbound: true }
}

function rememberBinding(state, threadId, caseId, boundAt) {
  const prior = state.lastBinding.get(threadId)
  if (prior === caseId) return
  const hadOther = state.db.prepare('SELECT 1 AS x FROM telemetry_bindings WHERE thread_id = ? AND case_id <> ? LIMIT 1').get(threadId, caseId)
  const at = Number.isFinite(boundAt) ? boundAt : Date.now()
  const sql = prior !== undefined || hadOther
    ? 'INSERT INTO telemetry_bindings (thread_id, case_id, bound_at) VALUES (?, ?, ?) ON CONFLICT(thread_id, case_id) DO UPDATE SET bound_at = excluded.bound_at'
    : 'INSERT OR IGNORE INTO telemetry_bindings (thread_id, case_id, bound_at) VALUES (?, ?, ?)'
  state.db.prepare(sql).run(threadId, caseId, at)
  state.lastBinding.set(threadId, caseId)
}

function recordUsageEvent(db, ev, threadId) {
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
    cost, session: threadId,
  })
}

function recordToolFinished(state, ev, threadId) {
  const item = isObject(ev.item) ? ev.item : {}
  const callId = typeof ev.callId === 'string' && ev.callId ? ev.callId : (typeof item.callId === 'string' ? item.callId : '')
  const key = threadId + '|' + callId
  const startedAt = callId ? state.toolStarts.get(key) : undefined
  if (callId) state.toolStarts.delete(key)
  let durationMs = null
  if (startedAt !== undefined) durationMs = Math.max(0, eventTs(ev) - startedAt)
  else if (typeof item.createdAt === 'string' && typeof item.finishedAt === 'string') {
    const a = Date.parse(item.createdAt), b = Date.parse(item.finishedAt)
    if (Number.isFinite(a) && Number.isFinite(b)) durationMs = Math.max(0, b - a)
  }
  const output = item.text ?? item.output ?? item.result
  recordToolCall(state.db, {
    sessionID: threadId,
    turnIndex: state.activeTurn.has(threadId) ? state.activeTurn.get(threadId) : null,
    tool: typeof ev.toolName === 'string' && ev.toolName ? ev.toolName : (typeof item.toolName === 'string' && item.toolName ? item.toolName : 'unknown'),
    agent: typeof ev.agent === 'string' ? ev.agent : null,
    durationMs,
    outputChars: output === undefined || output === null ? null : textLength(output),
    phase: ev.isError === true || item.isError === true ? 'error' : 'ok',
  })
}

function writeTelemetryEvent(state, kind, ev, threadId) {
  if (kind === 'turn_started') {
    const row = state.db.prepare('SELECT COALESCE(MAX(turn_index), -1) AS last FROM turns WHERE session_id = ?').get(threadId)
    const turnIndex = Number(row?.last ?? -1) + 1
    state.activeTurn.set(threadId, turnIndex)
    recordTurn(state.db, {
      sessionID: threadId, parentID: typeof ev.parentID === 'string' && ev.parentID ? ev.parentID : undefined,
      turnIndex, model: typeof ev.model === 'string' ? ev.model : '',
      agent: typeof ev.agent === 'string' && ev.agent ? ev.agent : 'assistant',
      contextChars: count(ev.contextChars), estimatedInputTokens: count(ev.estimatedInputTokens),
    })
  } else if (kind === 'turn_completed' || kind === 'turn_failed' || kind === 'turn_aborted') {
    markSessionStatus(state.db, threadId, kind === 'turn_completed' ? 'idle' : 'finished')
    state.activeTurn.delete(threadId)
  } else if (kind === 'usage') {
    recordUsageEvent(state.db, ev, threadId)
  } else if (kind === 'tool_call_started') {
    const item = isObject(ev.item) ? ev.item : {}
    const callId = typeof ev.callId === 'string' && ev.callId ? ev.callId : (typeof item.callId === 'string' ? item.callId : '')
    if (callId) state.toolStarts.set(threadId + '|' + callId, eventTs(ev))
  } else if (kind === 'tool_call_finished') {
    recordToolFinished(state, ev, threadId)
  }
}

export function handleTelemetryEvent(state, kind, ev, threadArg) {
  try {
    const threadId = typeof ev?.threadId === 'string' && ev.threadId ? ev.threadId : (typeof threadArg === 'string' ? threadArg : '')
    if (!threadId) return
    if (Number.isFinite(ev?.seq)) {
      const key = threadId + ':' + kind + ':' + ev.seq
      if (state.seen.has(key)) return
      state.seen.add(key)
      if (state.seen.size > 200_000) state.seen.delete(state.seen.values().next().value)
    }
    const binding = bindingOf(state.cases.db, threadId)
    if (binding.unbound) { metaAdd(state.db, 'unbound_events'); return }
    if (binding.ambiguous) { metaAdd(state.db, 'ambiguous_events'); return }
    rememberBinding(state, threadId, binding.caseId, eventTs(ev))
    writeTelemetryEvent(state, kind, ev ?? {}, threadId)
  } catch (error) {
    state.lastError = error instanceof Error ? error.message : String(error)
  }
}

function bindingWindows(db, caseId) {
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
      if (list[i].case_id === caseId)
        windows.push({ threadId, start: list[i].bound_at, end: i + 1 < list.length ? list[i + 1].bound_at : null })
    }
  }
  return windows
}

function windowsByThread(windows) {
  const map = new Map()
  for (const w of windows) {
    const list = map.get(w.threadId) ?? []
    list.push(w)
    map.set(w.threadId, list)
  }
  return map
}

const inWindow = (map, threadId, ts) => (map.get(threadId) ?? []).some((w) => ts >= w.start && (w.end === null || ts < w.end))

function liveAmbiguous(casesDb, caseId) {
  const live = new Map()
  for (const row of casesDb.prepare("SELECT thread_id, case_id FROM case_threads WHERE case_id <> ''").all()) {
    const set = live.get(row.thread_id) ?? new Set()
    set.add(row.case_id)
    live.set(row.thread_id, set)
  }
  return [...live.entries()].filter(([, set]) => set.size > 1 && set.has(caseId)).map(([threadId]) => threadId)
}

function storageStats(dbPath) {
  const sizes = { file: basename(dbPath), scope: 'telemetry_db_only', dbBytes: 0, walBytes: 0, shmBytes: 0, totalBytes: 0 }
  for (const [key, suffix] of [['dbBytes', ''], ['walBytes', '-wal'], ['shmBytes', '-shm']]) {
    try { sizes[key] = statSync(dbPath + suffix).size } catch (error) { if (error?.code !== 'ENOENT') throw error }
    sizes.totalBytes += sizes[key]
  }
  return sizes
}

function aggregateGenerations(allRows, effective, started, timeoutMs, partialReasons, threads) {
  const rows = []
  const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  const price = { pricedCount: 0, pricedCostUsd: 0, zeroCount: 0, unknownCount: 0 }
  for (let i = 0; i < allRows.length; i += BATCH_SIZE) {
    for (const row of allRows.slice(i, i + BATCH_SIZE)) {
      if (!row.session || !inWindow(effective, row.session, row.ts)) continue
      threads.add(row.session)
      const t = row.tokens
      tokens.input += t.input; tokens.output += t.output; tokens.reasoning += t.reasoning
      tokens.cacheRead += t.cache.read; tokens.cacheWrite += t.cache.write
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
    if (timeoutMs <= 0 || Date.now() - started > timeoutMs) { partialReasons.push(`aggregation_timeout:${timeoutMs}ms`); break }
  }
  return { rows, tokens, price }
}

function aggregateToolsAndTurns(db, effective, threads) {
  const toolMap = new Map()
  let turnCount = 0
  for (const row of db.prepare('SELECT session_id, ts, tool, duration_ms, phase FROM tool_calls ORDER BY ts').all()) {
    if (!inWindow(effective, row.session_id, row.ts)) continue
    threads.add(row.session_id)
    const entry = toolMap.get(row.tool) ?? { tool: row.tool, calls: 0, totalDurationMs: 0, durations: 0, minDurationMs: null, maxDurationMs: null, errors: 0 }
    entry.calls += 1
    if (row.phase === 'error') entry.errors += 1
    if (typeof row.duration_ms === 'number' && Number.isFinite(row.duration_ms)) {
      entry.totalDurationMs += row.duration_ms; entry.durations += 1
      entry.minDurationMs = entry.minDurationMs === null ? row.duration_ms : Math.min(entry.minDurationMs, row.duration_ms)
      entry.maxDurationMs = entry.maxDurationMs === null ? row.duration_ms : Math.max(entry.maxDurationMs, row.duration_ms)
    }
    toolMap.set(row.tool, entry)
  }
  for (const row of db.prepare('SELECT session_id, ts FROM turns').all()) {
    if (!inWindow(effective, row.session_id, row.ts)) continue
    threads.add(row.session_id); turnCount += 1
  }
  const tools = [...toolMap.values()]
    .map((e) => ({
      tool: e.tool, calls: e.calls, errors: e.errors, totalDurationMs: e.totalDurationMs,
      avgDurationMs: e.durations ? Math.round(e.totalDurationMs / e.durations) : null,
      minDurationMs: e.minDurationMs, maxDurationMs: e.maxDurationMs,
    }))
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool))
  return { tools, turnCount }
}

export function buildTelemetrySummary(state, caseId) {
  const started = Date.now(), timeoutMs = resolveTimeoutMs()
  const windows = bindingWindows(state.db, caseId)
  const ambiguousThreads = liveAmbiguous(state.cases.db, caseId)
  const partialReasons = ambiguousThreads.length ? ['ambiguous_thread_binding:' + ambiguousThreads.join(',')] : []
  const effective = windowsByThread(windows.filter((w) => !ambiguousThreads.includes(w.threadId)))
  const allRows = readGenerations(state.db)
  const rowLimitExceeded = allRows.length > MAX_FULL_ROWS
  if (rowLimitExceeded) partialReasons.push(`row_limit_exceeded:${allRows.length}>${MAX_FULL_ROWS}`)
  const threads = new Set()
  const { rows, tokens, price } = aggregateGenerations(allRows, effective, started, timeoutMs, partialReasons, threads)
  const { tools, turnCount } = aggregateToolsAndTurns(state.db, effective, threads)
  const partial = partialReasons.length > 0
  return {
    ok: true, caseId, partial, partialReason: partial ? partialReasons.join('; ') : null,
    threads: threads.size, turns: turnCount, requests: rows.length, tokens, price, tools,
    rows: rowLimitExceeded ? rows.slice(0, MAX_FULL_ROWS) : rows, rowsTruncated: rowLimitExceeded,
    unbound: metaInt(state.db, 'unbound_events'), ambiguous: metaInt(state.db, 'ambiguous_events'),
    storage: storageStats(state.dbPath), history: 'not_recorded', historyNote: HISTORY_NOTE,
    scope: 'supplemental_telemetry_only', ...(state.lastError ? { lastError: state.lastError } : {}),
    generatedAt: Date.now(),
  }
}

export function clearCaseTelemetry(state, caseId) {
  const { db } = state
  const windows = bindingWindows(db, caseId)
  const cleared = { turns: 0, toolCalls: 0, generations: 0, sessions: 0, bindings: 0 }
  const touchedThreads = new Set()
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const w of windows) {
      touchedThreads.add(w.threadId)
      const del = (table) => w.end === null
        ? db.prepare(`DELETE FROM ${table} WHERE session_id = ? AND ts >= ?`).run(w.threadId, w.start).changes
        : db.prepare(`DELETE FROM ${table} WHERE session_id = ? AND ts >= ? AND ts < ?`).run(w.threadId, w.start, w.end).changes
      cleared.turns += Number(del('turns'))
      cleared.toolCalls += Number(del('tool_calls'))
      cleared.generations += Number(del('generations'))
      cleared.bindings += Number(db.prepare('DELETE FROM telemetry_bindings WHERE thread_id = ? AND case_id = ?').run(w.threadId, caseId).changes)
    }
    for (const threadId of touchedThreads) {
      const left = db.prepare(`SELECT
        (SELECT COUNT(*) FROM turns WHERE session_id = ?) + (SELECT COUNT(*) FROM tool_calls WHERE session_id = ?) +
        (SELECT COUNT(*) FROM generations WHERE session_id = ?) + (SELECT COUNT(*) FROM telemetry_bindings WHERE thread_id = ?) AS n`)
        .get(threadId, threadId, threadId, threadId)
      if (Number(left?.n ?? 0) === 0) cleared.sessions += Number(db.prepare('DELETE FROM sessions WHERE id = ?').run(threadId).changes)
    }
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  return cleared
}
