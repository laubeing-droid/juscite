/**
 * SQLite schema, idempotent column migrations, thread projection SQL, and contract row mappers.
 */
import type Database from 'better-sqlite3';
import type {
  ContractThread, GuiPlanTurnContext, RuntimeEvent, ThreadGoal,
  ThreadRecord, ThreadTodoList, TurnItem, TurnRecord,
} from '../contract/types.js';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS thread_marks (
 thread_id TEXT PRIMARY KEY, marked INTEGER NOT NULL DEFAULT 0,
 seen_result_turn_id TEXT NOT NULL DEFAULT '', read_revision INTEGER NOT NULL DEFAULT 0,
 forced_unread INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, mark_id TEXT
);
CREATE TABLE IF NOT EXISTS thread_mark_labels (
 id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, color TEXT NOT NULL, description TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_thread_label ON thread_marks(mark_id);
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '新会话', status TEXT NOT NULL DEFAULT 'idle',
  mode TEXT NOT NULL DEFAULT 'agent', workspace TEXT, model TEXT, opencode_session TEXT,
  relation TEXT, parent_thread_id TEXT, forked_from_thread_id TEXT, forked_from_title TEXT,
  forked_at TEXT, forked_from_message_count INTEGER, forked_from_turn_count INTEGER,
  goal TEXT, todos TEXT, case_id TEXT, scope TEXT, document_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id), status TEXT NOT NULL,
  error TEXT, mode TEXT, gui_plan TEXT, structured_request TEXT, structured_result TEXT,
  client_request_id TEXT, model TEXT, document_meta TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_turns_thread ON turns(thread_id, created_at);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, seq_in_turn INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_turn ON items(turn_id, seq_in_turn);
CREATE TABLE IF NOT EXISTS events (
  thread_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (thread_id, seq)
);
CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'workspace', category TEXT,
  payload TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
`;

const MIGRATION_ALTERS = [
  'ALTER TABLE threads ADD COLUMN opencode_session TEXT',
  'ALTER TABLE turns ADD COLUMN mode TEXT',
  'ALTER TABLE turns ADD COLUMN gui_plan TEXT',
  'ALTER TABLE turns ADD COLUMN structured_request TEXT',
  'ALTER TABLE turns ADD COLUMN structured_result TEXT',
  'ALTER TABLE turns ADD COLUMN client_request_id TEXT',
  'ALTER TABLE turns ADD COLUMN model TEXT',
  'ALTER TABLE threads ADD COLUMN relation TEXT',
  'ALTER TABLE threads ADD COLUMN parent_thread_id TEXT',
  'ALTER TABLE threads ADD COLUMN forked_from_thread_id TEXT',
  'ALTER TABLE threads ADD COLUMN forked_from_title TEXT',
  'ALTER TABLE threads ADD COLUMN forked_at TEXT',
  'ALTER TABLE threads ADD COLUMN forked_from_message_count INTEGER',
  'ALTER TABLE threads ADD COLUMN forked_from_turn_count INTEGER',
  'ALTER TABLE threads ADD COLUMN goal TEXT',
  'ALTER TABLE threads ADD COLUMN todos TEXT',
  'ALTER TABLE threads ADD COLUMN case_id TEXT',
  'ALTER TABLE threads ADD COLUMN scope TEXT',
  'ALTER TABLE threads ADD COLUMN document_id TEXT',
  'ALTER TABLE turns ADD COLUMN document_meta TEXT',
];

export const THREAD_PROJECTION_SQL = `SELECT t.*,m.marked,m.forced_unread,m.seen_result_turn_id,m.read_revision,
  l.id mark_id,l.name mark_name,l.color mark_color,
  (SELECT u.id FROM turns u WHERE u.thread_id=t.id AND u.status IN ('completed','failed')
    AND NOT EXISTS (SELECT 1 FROM items i WHERE i.turn_id=u.id AND i.type='user_message'
      AND json_valid(i.payload) AND json_extract(i.payload,'$.background')=1)
    AND (NOT EXISTS (SELECT 1 FROM items i WHERE i.turn_id=u.id AND i.type='compaction')
      OR EXISTS (SELECT 1 FROM items i WHERE i.turn_id=u.id AND i.type='user_message'))
    ORDER BY u.updated_at DESC,u.rowid DESC LIMIT 1) result_id
  FROM threads t LEFT JOIN thread_marks m ON m.thread_id=t.id LEFT JOIN thread_mark_labels l ON l.id=m.mark_id `;

export function initStoreSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.exec('BEGIN IMMEDIATE');
  const old = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  if (old.length) {
    db.prepare('SELECT id,title,status,mode,workspace,model,created_at,updated_at FROM threads LIMIT 0');
    db.prepare('SELECT id,thread_id,status,error,created_at,updated_at FROM turns LIMIT 0');
  }
  db.exec(SCHEMA);
  for (const col of MIGRATION_ALTERS) {
    try { db.exec(col); }
    catch (error) { if (!(error instanceof Error && /^duplicate column name:/i.test(error.message))) throw error; }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_turns_request ON turns(thread_id, client_request_id);');
  db.exec('COMMIT');
}

export function rowToThread({ marked, forced_unread, seen_result_turn_id, read_revision, result_id, mark_id, mark_name, mark_color, ...r }: any): ThreadRecord {
  return {
    ...r,
    attention: {
      marked: !!marked,
      forcedUnread: !!forced_unread,
      unread: !!forced_unread || (!!result_id && result_id !== seen_result_turn_id),
      readRevision: read_revision ?? 0,
      resultTurnId: result_id ?? '',
      ...(mark_id ? { markId: mark_id, markName: mark_name, markColor: mark_color } : {}),
    },
  };
}

function parseJsonColumn<T>(raw: string | null | undefined, what: string): T | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  try { return JSON.parse(raw) as T; }
  catch {
    process.stderr.write(`[juscite] store: unparseable ${what} column skipped (corrupt payload)\n`);
    return undefined;
  }
}

export function toContractThread(t: ThreadRecord): ContractThread {
  const goal = parseJsonColumn<ThreadGoal>(t.goal, 'goal');
  const todos = parseJsonColumn<ThreadTodoList>(t.todos, 'todos');
  return {
    id: t.id, title: t.title, ...(t.attention ? { attention: t.attention } : {}),
    status: t.status, mode: t.mode,
    ...(t.workspace ? { workspace: t.workspace } : {}),
    ...(t.model ? { model: t.model } : {}),
    ...(t.relation === 'fork' || t.relation === 'side' || t.relation === 'primary' ? { relation: t.relation } : {}),
    ...(t.parent_thread_id ? { parentThreadId: t.parent_thread_id } : {}),
    ...(t.forked_from_thread_id ? { forkedFromThreadId: t.forked_from_thread_id } : {}),
    ...(t.forked_from_title ? { forkedFromTitle: t.forked_from_title } : {}),
    ...(t.forked_at ? { forkedAt: t.forked_at } : {}),
    ...(typeof t.forked_from_message_count === 'number' ? { forkedFromMessageCount: t.forked_from_message_count } : {}),
    ...(typeof t.forked_from_turn_count === 'number' ? { forkedFromTurnCount: t.forked_from_turn_count } : {}),
    ...(goal ? { goal } : {}),
    ...(todos ? { todos } : {}),
    ...(t.case_id ? { caseId: t.case_id } : {}),
    createdAt: new Date(t.created_at).toISOString(),
    updatedAt: new Date(t.updated_at).toISOString(),
  };
}

export function toContractTurn(t: TurnRecord, items: TurnItem[], guardrail?: 'silence' | 'hardcap') {
  let guiPlan: GuiPlanTurnContext | undefined;
  if (t.gui_plan) {
    try {
      const parsed = JSON.parse(t.gui_plan) as GuiPlanTurnContext;
      if (parsed && typeof parsed === 'object' && parsed.planId && parsed.relativePath) guiPlan = parsed;
    } catch { /* corrupt gui_plan JSON */ }
  }
  return {
    id: t.id, threadId: t.thread_id, status: t.status,
    ...(t.structured_result ? { structuredOutput: JSON.parse(t.structured_result) as import('../delegate/structured-output.js').StructuredOutput } : {}),
    error: t.status === 'aborted' && t.error?.startsWith('interrupt:') ? null : t.error,
    ...(t.status === 'aborted' && t.error?.startsWith('interrupt:') ? { reason: t.error.slice('interrupt:'.length) } : {}),
    ...(guardrail ? { reason: 'guardrail-timeout', guardrail } : {}),
    prompt: items.find((i) => i.kind === 'user_message')?.text ?? '',
    ...(items.some((i) => i.kind === 'user_message' && i.background === true) ? { background: true } : {}),
    steering: [],
    ...(t.mode ? { mode: t.mode } : {}),
    ...(guiPlan ? { guiPlan } : {}),
    attachmentIds: items.find((i) => i.kind === 'user_message')?.attachmentIds ?? [],
    activeSkillIds: [],
    injectedMemoryIds: [],
    createdAt: new Date(t.created_at).toISOString(),
    updatedAt: new Date(t.updated_at).toISOString(),
    items,
  };
}

export function parseEventRows(rows: { payload: string }[], what: string): RuntimeEvent[] {
  const out: RuntimeEvent[] = [];
  let skipped = 0;
  for (const r of rows) {
    try { out.push(JSON.parse(r.payload) as RuntimeEvent); }
    catch { skipped += 1; }
  }
  if (skipped > 0) {
    process.stderr.write(`[juscite] store: skipped ${skipped} unparseable event row(s) in ${what} (corrupt payload - manual cleanup advised)\n`);
  }
  return out;
}
