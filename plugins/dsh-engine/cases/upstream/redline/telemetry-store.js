import { DatabaseSync } from "node:sqlite"
import { mkdirSync } from "node:fs"
import { dirname } from "node:path"

export function openTelemetryDb(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec("PRAGMA journal_mode = WAL")
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      created_at INTEGER NOT NULL,
      last_activity_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      model TEXT,
      agent TEXT
    );
    CREATE TABLE IF NOT EXISTS turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      turn_index INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      model TEXT,
      agent TEXT,
      context_chars INTEGER NOT NULL,
      estimated_input_tokens INTEGER NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_tokens INTEGER,
      reasoning_tokens INTEGER,
      cost_usd REAL,
      status TEXT NOT NULL DEFAULT 'ok'
    );
    CREATE TABLE IF NOT EXISTS tool_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      turn_index INTEGER,
      ts INTEGER NOT NULL,
      tool TEXT NOT NULL,
      agent TEXT,
      duration_ms INTEGER,
      output_chars INTEGER,
      phase TEXT NOT NULL DEFAULT 'ok'
    );
    CREATE TABLE IF NOT EXISTS generations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      agent TEXT NOT NULL,
      model TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL,
      session_id TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS turns_session_ts ON turns (session_id, ts);
    CREATE INDEX IF NOT EXISTS turns_ts ON turns (ts);
    CREATE INDEX IF NOT EXISTS tool_calls_session_ts ON tool_calls (session_id, ts);
    CREATE INDEX IF NOT EXISTS sessions_last_activity ON sessions (last_activity_at);
    CREATE INDEX IF NOT EXISTS generations_ts ON generations (ts);
  `)
  db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").run("schema_version", "1")
  db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").run("created_at", String(Date.now()))
  // Cost now comes from native sessions; drop the old estimate's metadata.
  db.prepare("DELETE FROM meta WHERE key IN ('pricing_source', 'pricing_as_of', 'unknown_models')").run()
  return db
}

// Provider-reported usage that native sessions no longer carry, kept here for
// usage reports: stateless generation jobs (Prepare changes, comment replies)
// have no session, and the engine keeps a deleted session's usage under its id.
export function recordGeneration(db, usage) {
  db.prepare(`
    INSERT INTO generations (ts, agent, model, input_tokens, output_tokens, reasoning_tokens, cache_read_tokens, cache_write_tokens, cost_usd, session_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    usage.ts ?? Date.now(),
    usage.agent ?? null,
    usage.model ?? null,
    usage.tokens.input,
    usage.tokens.output,
    usage.tokens.reasoning,
    usage.tokens.cache.read,
    usage.tokens.cache.write,
    usage.cost ?? null,
    usage.session ?? null,
  )
}

export function readGenerations(db) {
  const rows = db.prepare("SELECT ts, agent, model, input_tokens, output_tokens, reasoning_tokens, cache_read_tokens, cache_write_tokens, cost_usd, session_id FROM generations ORDER BY ts").all()
  return rows.map((row) => ({
    ts: row.ts, agent: row.agent, model: row.model ?? "", cost: row.cost_usd,
    tokens: { input: row.input_tokens, output: row.output_tokens, reasoning: row.reasoning_tokens, cache: { read: row.cache_read_tokens, write: row.cache_write_tokens } },
    ...(row.session_id ? { session: row.session_id } : {}),
  }))
}

export function touchSession(db, sessionID, patch) {
  const now = Date.now()
  db.prepare(`
    INSERT OR IGNORE INTO sessions (id, parent_id, created_at, last_activity_at, status, model, agent)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(sessionID, patch.parentID ?? null, now, now, patch.status ?? "active", patch.model ?? null, patch.agent ?? null)
  db.prepare(`
    UPDATE sessions SET
      parent_id = COALESCE(?, parent_id),
      last_activity_at = ?,
      status = COALESCE(?, status),
      model = COALESCE(?, model),
      agent = COALESCE(?, agent)
    WHERE id = ?
  `).run(patch.parentID ?? null, now, patch.status ?? null, patch.model ?? null, patch.agent ?? null, sessionID)
}

// A turn records the context size check only. Cost is read from native
// sessions (services/ingest/src/matter-usage.ts); cost_usd stays null.
export function recordTurn(db, input) {
  db.prepare(`
    INSERT INTO turns (
      session_id,
      turn_index,
      ts,
      model,
      agent,
      context_chars,
      estimated_input_tokens,
      cost_usd,
      status
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.sessionID,
    input.turnIndex,
    Date.now(),
    input.model ?? null,
    input.agent ?? null,
    input.contextChars,
    input.estimatedInputTokens,
    null,
    turnStatus(input.estimatedInputTokens),
  )
  touchSession(db, input.sessionID, {
    parentID: input.parentID,
    model: input.model ?? null,
    agent: input.agent ?? null,
    status: "active",
  })
}

export function recordToolCall(db, input) {
  db.prepare(`
    INSERT INTO tool_calls (session_id, turn_index, ts, tool, agent, duration_ms, output_chars, phase)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.sessionID,
    input.turnIndex ?? null,
    Date.now(),
    input.tool,
    input.agent ?? null,
    input.durationMs ?? null,
    input.outputChars ?? null,
    input.phase,
  )
  touchSession(db, input.sessionID, { agent: input.agent ?? null, status: "active" })
}

export function markSessionStatus(db, sessionID, status) {
  touchSession(db, sessionID, { status })
}

export function applyRetentionPolicy(db, retentionDays) {
  const cutoff = Date.now() - retentionDays * 86_400_000
  const turns = db.prepare("DELETE FROM turns WHERE ts < ?").run(cutoff).changes
  const toolCalls = db.prepare("DELETE FROM tool_calls WHERE ts < ?").run(cutoff).changes
  db.prepare("DELETE FROM generations WHERE ts < ?").run(cutoff)
  const sessions = db
    .prepare("DELETE FROM sessions WHERE last_activity_at < ? AND status = 'finished'")
    .run(cutoff).changes
  return { turns, toolCalls, sessions }
}

export function clearTelemetry(db) {
  db.prepare("DELETE FROM turns").run()
  db.prepare("DELETE FROM tool_calls").run()
  db.prepare("DELETE FROM generations").run()
  db.prepare("DELETE FROM sessions").run()
}

export function summarizeMessages(messages) {
  const chars = messages.reduce((sum, message) => sum + textLength(message.parts), 0)
  return { chars, estimatedTokens: Math.ceil(chars / 4) }
}

function turnStatus(estimatedInputTokens) {
  if (estimatedInputTokens >= 180_000) return "fail"
  if (estimatedInputTokens >= 90_000) return "warn"
  return "ok"
}

function textLength(value) {
  if (typeof value === "string") return value.length
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + textLength(item), 0)
  if (!isRecord(value)) return 0
  return (
    textLength(value.text) +
    textLength(value.content) +
    textLength(value.state) +
    textLength(value.input) +
    textLength(value.output) +
    textLength(value.result)
  )
}

function isRecord(value) {
  return typeof value === "object" && value !== null
}
