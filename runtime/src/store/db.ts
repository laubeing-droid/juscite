/**
 * SQLite store - fresh schema, no legacy migration (docs/spec-shim-runtime.md §7).
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ContractThread,
  RuntimeEvent,
  ThreadRecord,
  TurnItem,
  TurnRecord,
} from '../contract/types.js';

export interface Store {
  createThread(t: Omit<ThreadRecord, 'created_at' | 'updated_at'>): ThreadRecord;
  getThread(id: string): ThreadRecord | undefined;
  listThreads(limit?: number): ThreadRecord[];
  updateThread(id: string, patch: Partial<Pick<ThreadRecord, 'title' | 'status' | 'mode' | 'workspace' | 'model'>>): ThreadRecord | undefined;
  deleteThread(id: string): void;

  createTurn(t: Omit<TurnRecord, 'created_at' | 'updated_at'>): TurnRecord;
  getTurn(id: string): TurnRecord | undefined;
  updateTurn(id: string, patch: Partial<Pick<TurnRecord, 'status' | 'error'>>): TurnRecord | undefined;
  runningTurnOfThread(threadId: string): TurnRecord | undefined;
  /** All turns of a thread, oldest first (thread detail turns[] hydrate, BH-01/FIX-01). */
  listTurnsOfThread(threadId: string): TurnRecord[];
  /** All queued/running turns across threads - startup crash recovery sweep (A12). */
  listRunningTurns(): TurnRecord[];

  createItem(item: TurnItem): TurnItem;
  getItem(id: string): TurnItem | undefined;
  listItemsOfTurn(turnId: string): TurnItem[];
  /** Write item state back (BH-12/FIX-12: item_updated must reach the store,
   * not just the events ledger). Updates an existing row only - never inserts. */
  updateItem(id: string, patch: Partial<TurnItem>): TurnItem | undefined;
  /** Discard semantics (SPEC §4 interrupt): drop a turn's items except the kept one. */
  deleteTurnItemsExcept(turnId: string, keepItemId: string): void;
  /** Latest assistant text payload fields for shell polling (GET /v1/threads/{id}). */
  latestAssistantText(threadId: string): string | undefined;

  appendEvent(ev: RuntimeEvent): void;
  eventsSince(threadId: string, sinceSeq: number): RuntimeEvent[];
  /** Highest persisted seq of a thread (0 when it has none) - seq watermark restore. */
  maxSeqOf(threadId: string): number;
  /** Persisted usage events (kind='usage'), oldest first - GET /v1/usage aggregation. */
  usageEvents(threadId?: string): RuntimeEvent[];

  /** opencode session continuity (A1 多轮上下文; arch03 §1.4 会话映射复用). */
  getThreadSession(threadId: string): string | undefined;
  setThreadSession(threadId: string, sessionId: string): void;
}

/** Wire shape for a thread row (renderer contract, camelCase ISO timestamps). */
export function toContractThread(t: ThreadRecord): ContractThread {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    mode: t.mode,
    ...(t.workspace ? { workspace: t.workspace } : {}),
    ...(t.model ? { model: t.model } : {}),
    createdAt: new Date(t.created_at).toISOString(),
    updatedAt: new Date(t.updated_at).toISOString(),
  };
}

/**
 * Wire shape for a turn with hydrated items (original TurnSchema + hydrate
 * semantics, dist/server/routes/threads.js getThread: turns[] each carry their
 * items; Zod-default fields arrive as their parse-time defaults). The prompt is
 * the turn's user_message item - this runtime keeps prompts as items, not turn
 * columns.
 */
export function toContractTurn(t: TurnRecord, items: TurnItem[]) {
  return {
    id: t.id,
    threadId: t.thread_id,
    status: t.status,
    error: t.error,
    prompt: items.find((i) => i.kind === 'user_message')?.text ?? '',
    steering: [],
    attachmentIds: [],
    activeSkillIds: [],
    injectedMemoryIds: [],
    createdAt: new Date(t.created_at).toISOString(),
    updatedAt: new Date(t.updated_at).toISOString(),
    items,
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '新会话',
  status TEXT NOT NULL DEFAULT 'idle',
  mode TEXT NOT NULL DEFAULT 'agent',
  workspace TEXT,
  model TEXT,
  opencode_session TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  status TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_turns_thread ON turns(thread_id, created_at);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  seq_in_turn INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_turn ON items(turn_id, seq_in_turn);
CREATE TABLE IF NOT EXISTS events (
  thread_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, seq)
);
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'workspace',
  category TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

/**
 * BH-10/FIX-10: event payloads may be corrupted by external writers or disk
 * faults (appendEvent itself is a single atomic INSERT, so bad rows only ever
 * come from outside this process). Skip bad rows with ONE named stderr warning
 * per query instead of letting a single bad row kill the whole thread's SSE
 * replay or the /v1/usage aggregation - good frames never share the fate.
 */
function parseEventRows(rows: { payload: string }[], what: string): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  let skipped = 0;
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.payload) as RuntimeEvent);
    } catch {
      skipped += 1;
    }
  }
  if (skipped > 0) {
    process.stderr.write(
      `[juscite] store: skipped ${skipped} unparseable event row(s) in ${what} (corrupt payload - manual cleanup advised)\n`,
    );
  }
  return out;
}

export function openStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(join(dataDir, 'juscite.db'));
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  // threads created before the opencode_session column (A1 session continuity,
  // improvement-log 2026-11-15): add it in place for pre-existing databases
  try {
    db.exec(`ALTER TABLE threads ADD COLUMN opencode_session TEXT`);
  } catch {
    /* column already exists */
  }

  const now = () => Date.now();
  const rowToThread = (r: any): ThreadRecord => ({ ...r });
  const rowToTurn = (r: any): TurnRecord => ({ ...r });

  const store: Store = {
    createThread(t) {
      const ts = now();
      db.prepare(
        `INSERT INTO threads (id, title, status, mode, workspace, model, created_at, updated_at)
         VALUES (@id, @title, @status, @mode, @workspace, @model, @created_at, @updated_at)`,
      ).run({ workspace: null, model: null, ...t, created_at: ts, updated_at: ts });
      return store.getThread(t.id)!;
    },
    getThread(id) {
      const r = db.prepare('SELECT * FROM threads WHERE id = ?').get(id) as any;
      return r ? rowToThread(r) : undefined;
    },
    listThreads(limit = 100) {
      return (db.prepare('SELECT * FROM threads ORDER BY updated_at DESC LIMIT ?').all(limit) as any[]).map(rowToThread);
    },
    updateThread(id, patch) {
      const cur = store.getThread(id);
      if (!cur) return undefined;
      const next = { ...cur, ...patch, updated_at: now() };
      db.prepare(
        `UPDATE threads SET title=@title, status=@status, mode=@mode, workspace=@workspace, model=@model, updated_at=@updated_at WHERE id=@id`,
      ).run(next);
      return store.getThread(id);
    },
    deleteThread(id) {
      db.prepare('DELETE FROM events WHERE thread_id = ?').run(id);
      db.prepare('DELETE FROM items WHERE thread_id = ?').run(id);
      db.prepare('DELETE FROM turns WHERE thread_id = ?').run(id);
      db.prepare('DELETE FROM threads WHERE id = ?').run(id);
    },

    createTurn(t) {
      const ts = now();
      db.prepare(
        `INSERT INTO turns (id, thread_id, status, error, created_at, updated_at)
         VALUES (@id, @thread_id, @status, @error, @created_at, @updated_at)`,
      ).run({ error: null, ...t, created_at: ts, updated_at: ts });
      return store.getTurn(t.id)!;
    },
    getTurn(id) {
      const r = db.prepare('SELECT * FROM turns WHERE id = ?').get(id) as any;
      return r ? rowToTurn(r) : undefined;
    },
    updateTurn(id, patch) {
      const cur = store.getTurn(id);
      if (!cur) return undefined;
      const next = { ...cur, ...patch, updated_at: now() };
      db.prepare(`UPDATE turns SET status=@status, error=@error, updated_at=@updated_at WHERE id=@id`).run(next);
      return store.getTurn(id);
    },
    runningTurnOfThread(threadId) {
      const r = db
        .prepare(`SELECT * FROM turns WHERE thread_id = ? AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1`)
        .get(threadId) as any;
      return r ? rowToTurn(r) : undefined;
    },
    listTurnsOfThread(threadId) {
      return (
        db.prepare(`SELECT * FROM turns WHERE thread_id = ? ORDER BY created_at, rowid`).all(threadId) as any[]
      ).map(rowToTurn);
    },
    listRunningTurns() {
      return (
        db.prepare(`SELECT * FROM turns WHERE status IN ('queued','running') ORDER BY created_at`).all() as any[]
      ).map(rowToTurn);
    },

    createItem(item) {
      const ts = now();
      const seqRow = db
        .prepare('SELECT COALESCE(MAX(seq_in_turn), 0) + 1 AS n FROM items WHERE turn_id = ?')
        .get(item.turnId) as any;
      db.prepare(
        `INSERT INTO items (id, thread_id, turn_id, type, payload, created_at, seq_in_turn)
         VALUES (@id, @threadId, @turnId, @kind, @doc, @created_at, @seq_in_turn)`,
      ).run({
        id: item.id,
        threadId: item.threadId,
        turnId: item.turnId,
        kind: item.kind,
        doc: JSON.stringify(item),
        created_at: ts,
        seq_in_turn: Number(seqRow?.n ?? 1),
      });
      return item;
    },
    getItem(id) {
      const r = db.prepare('SELECT payload FROM items WHERE id = ?').get(id) as any;
      return r ? (JSON.parse(r.payload) as TurnItem) : undefined;
    },
    listItemsOfTurn(turnId) {
      return (db.prepare('SELECT payload FROM items WHERE turn_id = ? ORDER BY seq_in_turn').all(turnId) as any[]).map(
        (r) => JSON.parse(r.payload) as TurnItem,
      );
    },
    latestAssistantText(threadId) {
      const r = db
        .prepare(
          `SELECT payload FROM items WHERE thread_id = ? AND type = 'assistant_text'
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(threadId) as any;
      if (!r) return undefined;
      try {
        const p = JSON.parse(r.payload);
        return typeof p?.text === 'string' ? p.text : undefined;
      } catch {
        return undefined;
      }
    },
    deleteTurnItemsExcept(turnId, keepItemId) {
      db.prepare('DELETE FROM items WHERE turn_id = ? AND id <> ?').run(turnId, keepItemId);
    },
    updateItem(id, patch) {
      const cur = store.getItem(id);
      if (!cur) return undefined;
      const next = { ...cur, ...patch };
      db.prepare('UPDATE items SET payload = ? WHERE id = ?').run(JSON.stringify(next), id);
      return next;
    },

    appendEvent(ev) {
      // schema §7: created_at INTEGER - the wire envelope carries an ISO string
      // (renderer contract) but the column stores epoch millis; a raw ISO string
      // here would make future created_at ordering/filtering silently wrong
      const ts = typeof ev.timestamp === 'string' ? Date.parse(ev.timestamp) : Number(ev.timestamp);
      db.prepare(
        `INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
      ).run(ev.threadId, ev.seq, ev.kind, JSON.stringify(ev), Number.isFinite(ts) ? ts : Date.now());
    },
    eventsSince(threadId, sinceSeq) {
      return parseEventRows(
        db.prepare('SELECT payload FROM events WHERE thread_id = ? AND seq > ? ORDER BY seq').all(threadId, sinceSeq) as any[],
        `events since ${sinceSeq} of thread ${threadId}`,
      );
    },
    maxSeqOf(threadId) {
      const r = db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM events WHERE thread_id = ?').get(threadId) as any;
      return Number(r?.m ?? 0);
    },
    usageEvents(threadId) {
      const rows = (
        threadId
          ? db.prepare(`SELECT payload FROM events WHERE kind = 'usage' AND thread_id = ? ORDER BY seq`).all(threadId)
          : db.prepare(`SELECT payload FROM events WHERE kind = 'usage' ORDER BY thread_id, seq`).all()
      ) as any[];
      return parseEventRows(rows, threadId ? `usage events of thread ${threadId}` : 'usage events (all threads)');
    },

    getThreadSession(threadId) {
      const t = store.getThread(threadId);
      const s = (t as any)?.opencode_session;
      return typeof s === 'string' && s ? s : undefined;
    },
    setThreadSession(threadId, sessionId) {
      db.prepare('UPDATE threads SET opencode_session = ? WHERE id = ?').run(sessionId, threadId);
    },
  };

  return store;
}
