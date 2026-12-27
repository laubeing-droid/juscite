/**
 * SQLite store - fresh schema, no legacy migration (docs/spec-shim-runtime.md §7).
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RuntimeApiError, type RuntimeEvent, type ThreadRecord, type TurnItem, type TurnRecord } from '../contract/types.js';
import { initStoreSchema, parseEventRows, rowToThread, THREAD_PROJECTION_SQL, toContractThread, toContractTurn } from './db-schema.js';

export { toContractThread, toContractTurn };

export interface Store {
  close(): void;
  createThread(t: Omit<ThreadRecord, 'created_at' | 'updated_at'>): ThreadRecord;
  getThread(id: string): ThreadRecord | undefined;
  listMarks(): unknown[];
  markThread(id: string, input: any): { attention: ThreadRecord['attention']; marks: unknown[] };
  listThreads(limit?: number, sideParentId?: string, includeDocuments?: boolean): ThreadRecord[];
  clearThreadConversation(threadId: string): void;
  updateThread(id: string, patch: Partial<Pick<ThreadRecord, 'title' | 'status' | 'mode' | 'workspace' | 'model' | 'case_id' | 'relation'>>): ThreadRecord | undefined;
  deleteThread(id: string): void;
  updateThreadGoal(id: string, goalJson: string | null): void;
  updateThreadTodos(id: string, todosJson: string | null): void;
  findThreadBySession(sessionId: string): ThreadRecord | undefined;
  listItemsOfThread(threadId: string): TurnItem[];
  createTurn(t: Omit<TurnRecord, 'created_at' | 'updated_at'> & { created_at?: number }): TurnRecord;
  createTurnWithItem(t: Parameters<Store['createTurn']>[0], item: TurnItem, admission?: { queue?: boolean }): { turn: TurnRecord; duplicate: boolean };
  getTurn(id: string): TurnRecord | undefined;
  updateTurn(id: string, patch: Partial<Pick<TurnRecord, 'status' | 'error' | 'structured_result'>>): TurnRecord | undefined;
  runningTurnOfThread(threadId: string): TurnRecord | undefined;
  pendingTurnsOfThread(threadId: string): TurnRecord[];
  findTurnByClientRequest(threadId: string, clientRequestId: string): TurnRecord | undefined;
  claimQueuedTurn(turnId: string): boolean;
  listTurnsOfThread(threadId: string): TurnRecord[];
  listRunningTurns(): TurnRecord[];
  createItem(item: TurnItem): TurnItem;
  getItem(id: string): TurnItem | undefined;
  listItemsOfTurn(turnId: string): TurnItem[];
  updateItem(id: string, patch: Partial<TurnItem>): TurnItem | undefined;
  deleteTurnItemsExcept(turnId: string, keepItemId: string): void;
  latestAssistantText(threadId: string): string | undefined;
  appendEvent(ev: RuntimeEvent): void;
  eventsSince(threadId: string, sinceSeq: number): RuntimeEvent[];
  turnTimeoutGuardrail(threadId: string, turnId: string): 'silence' | 'hardcap' | undefined;
  maxSeqOf(threadId: string): number;
  usageEvents(threadId?: string): RuntimeEvent[];
  getThreadSession(threadId: string): string | undefined;
}

const rowToTurn = (r: any): TurnRecord => ({ ...r });

class SqliteStore implements Store {
  private readonly db: Database.Database;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new Database(join(dataDir, 'juscite.db'));
    try { initStoreSchema(this.db); }
    catch (error) {
      this.db.close();
      throw Object.assign(new Error(String(error), { cause: error }), { code: 'backup_restore_failed' });
    }
  }

  close(): void { this.db.close(); }

  createThread(t: Omit<ThreadRecord, 'created_at' | 'updated_at'>): ThreadRecord {
    const ts = Date.now();
    this.db.prepare(
      `INSERT INTO threads (id, title, status, mode, workspace, model, opencode_session,
        relation, parent_thread_id, forked_from_thread_id, forked_from_title,
        forked_at, forked_from_message_count, forked_from_turn_count,
        goal, todos, case_id, scope, document_id, created_at, updated_at)
       VALUES (@id, @title, @status, @mode, @workspace, @model, @opencode_session,
        @relation, @parent_thread_id, @forked_from_thread_id, @forked_from_title,
        @forked_at, @forked_from_message_count, @forked_from_turn_count,
        @goal, @todos, @case_id, @scope, @document_id, @created_at, @updated_at)`,
    ).run({
      workspace: null, model: null, opencode_session: null, relation: null, parent_thread_id: null,
      forked_from_thread_id: null, forked_from_title: null, forked_at: null,
      forked_from_message_count: null, forked_from_turn_count: null, goal: null, todos: null,
      ...t, case_id: t.case_id ?? null, scope: t.scope ?? null, document_id: t.document_id ?? null,
      created_at: ts, updated_at: ts,
    });
    return this.getThread(t.id)!;
  }

  getThread(id: string): ThreadRecord | undefined {
    const r = this.db.prepare(THREAD_PROJECTION_SQL + 'WHERE t.id = ?').get(id) as any;
    return r ? rowToThread(r) : undefined;
  }

  listMarks(): unknown[] {
    return this.db.prepare(`SELECT l.*, count(m.thread_id) AS count FROM thread_mark_labels l
      LEFT JOIN thread_marks m ON m.mark_id=l.id GROUP BY l.id ORDER BY l.name`).all();
  }

  private applyMarkLabel(mark: any, ts: number, assign: (marked: boolean, label: string | null) => void, fail: (msg: string) => never): void {
    const { action, id: key, color, description = '' } = mark;
    if (action !== 'create' && (typeof key !== 'string' || !this.db.prepare('SELECT 1 FROM thread_mark_labels WHERE id=?').get(key))) {
      fail('标记不存在，请刷新');
    }
    if (action === 'delete') {
      this.db.prepare('UPDATE thread_marks SET marked=0,mark_id=NULL,updated_at=? WHERE mark_id=?').run(ts, key);
      this.db.prepare('DELETE FROM thread_mark_labels WHERE id=?').run(key);
    } else if (action === 'assign') {
      assign(true, key);
    } else if (action === 'create' || action === 'update') {
      const name = typeof mark.name === 'string' ? mark.name.trim() : '';
      if (!name || [...name].length > 20 || typeof description !== 'string' || [...description].length > 200 ||
        typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) fail('名称限20字、说明限200字，颜色须为 #RRGGBB');
      const labelId = action === 'create' ? crypto.randomUUID() : key;
      if (this.db.prepare('SELECT 1 FROM thread_mark_labels WHERE name=? AND id<>?').get(name, labelId)) fail('标记重名');
      this.db.prepare(`INSERT INTO thread_mark_labels VALUES (?,?,?,?) ON CONFLICT(id)
        DO UPDATE SET name=excluded.name,color=excluded.color,description=excluded.description`).run(labelId, name, color, description);
      if (action === 'create') assign(true, labelId);
    } else fail('未知标记动作');
  }

  markThread(id: string, input: any): { attention: ThreadRecord['attention']; marks: unknown[] } {
    return this.db.transaction(() => {
      const fail = (message: string): never => { throw { code: 'invalid_request', message }; };
      const state = this.getThread(id)?.attention;
      if (!state) throw { code: 'not_found', message: '会话不存在' };
      if (!input || typeof input !== 'object' || Object.keys(input).length !== 1) fail('每次只提交一个标记动作');
      const ts = Date.now();
      this.db.prepare('INSERT OR IGNORE INTO thread_marks(thread_id, updated_at) VALUES (?,?)').run(id, ts);
      const assign = (marked: boolean, label: string | null) =>
        this.db.prepare('UPDATE thread_marks SET marked=?,mark_id=?,updated_at=? WHERE thread_id=?').run(+marked, label, ts, id);
      const { mark, read, clear, marked, forcedUnread } = input;
      if (typeof marked === 'boolean') assign(marked, marked ? state.markId ?? null : null);
      else if (typeof forcedUnread === 'boolean') {
        this.db.prepare('UPDATE thread_marks SET forced_unread=?,read_revision=read_revision+1,updated_at=? WHERE thread_id=?').run(+forcedUnread, ts, id);
      } else if (read || clear) {
        const { resultTurnId, readRevision } = read || clear;
        if (typeof resultTurnId !== 'string' || !Number.isSafeInteger(readRevision) || readRevision < 0) fail('需带结果及读取版本');
        if (clear) assign(false, null);
        if (resultTurnId === state.resultTurnId) {
          this.db.prepare(`UPDATE thread_marks SET seen_result_turn_id=?,forced_unread=0,read_revision=read_revision+1,
            updated_at=? WHERE thread_id=? AND read_revision=?`).run(resultTurnId, ts, id, readRevision);
        }
      } else if (mark) this.applyMarkLabel(mark, ts, assign, fail);
      else fail('未知标记请求');
      return { attention: this.getThread(id)!.attention, marks: this.listMarks() };
    }).immediate();
  }

  listThreads(limit = 100, sideParentId?: string, includeDocuments = false): ThreadRecord[] {
    const visible = includeDocuments ? '' : "(t.scope IS NULL OR t.scope <> 'document')";
    const rows = sideParentId
      ? this.db.prepare(THREAD_PROJECTION_SQL + `WHERE relation = 'side' AND parent_thread_id = ?${visible ? ' AND ' + visible : ''} ORDER BY t.updated_at DESC LIMIT ?`).all(sideParentId, limit)
      : this.db.prepare(THREAD_PROJECTION_SQL + (visible ? `WHERE ${visible} ` : '') + 'ORDER BY t.updated_at DESC LIMIT ?').all(limit);
    return rows.map(rowToThread);
  }

  clearThreadConversation(threadId: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM events WHERE thread_id = ?').run(threadId);
      this.db.prepare('DELETE FROM items WHERE thread_id = ?').run(threadId);
      this.db.prepare('DELETE FROM turns WHERE thread_id = ?').run(threadId);
      this.db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(Date.now(), threadId);
    }).immediate();
  }

  updateThread(id: string, patch: Partial<Pick<ThreadRecord, 'title' | 'status' | 'mode' | 'workspace' | 'model' | 'case_id' | 'relation'>>): ThreadRecord | undefined {
    const cur = this.getThread(id);
    if (!cur) return undefined;
    this.db.prepare('UPDATE threads SET title=@title, status=@status, mode=@mode, workspace=@workspace, model=@model, case_id=@case_id, relation=@relation, updated_at=@updated_at WHERE id=@id')
      .run({ ...cur, ...patch, updated_at: Date.now() });
    return this.getThread(id);
  }

  deleteThread(id: string): void {
    this.db.transaction(() => {
      for (const tbl of ['thread_marks', 'events', 'items', 'turns']) this.db.prepare(`DELETE FROM ${tbl} WHERE thread_id = ?`).run(id);
      this.db.prepare('DELETE FROM threads WHERE id = ?').run(id);
    }).immediate();
  }

  updateThreadGoal(id: string, goalJson: string | null): void {
    this.db.prepare('UPDATE threads SET goal = ?, updated_at = ? WHERE id = ?').run(goalJson, Date.now(), id);
  }
  updateThreadTodos(id: string, todosJson: string | null): void {
    this.db.prepare('UPDATE threads SET todos = ?, updated_at = ? WHERE id = ?').run(todosJson, Date.now(), id);
  }

  findThreadBySession(sessionId: string): ThreadRecord | undefined {
    const r = this.db.prepare(THREAD_PROJECTION_SQL + 'WHERE opencode_session = ? ORDER BY t.updated_at DESC LIMIT 1').get(sessionId) as any;
    return r ? rowToThread(r) : undefined;
  }

  listItemsOfThread(threadId: string): TurnItem[] {
    const out: TurnItem[] = [];
    for (const turn of this.listTurnsOfThread(threadId)) out.push(...this.listItemsOfTurn(turn.id));
    return out;
  }

  createTurn(t: Omit<TurnRecord, 'created_at' | 'updated_at'> & { created_at?: number }): TurnRecord {
    const ts = Date.now();
    const { created_at: createdAtOverride, ...rest } = t;
    this.db.prepare(
      `INSERT INTO turns (id, thread_id, status, error, mode, gui_plan, structured_request, client_request_id, model, document_meta, created_at, updated_at)
       VALUES (@id, @thread_id, @status, @error, @mode, @gui_plan, @structured_request, @client_request_id, @model, @document_meta, @created_at, @updated_at)`,
    ).run({
      error: null, mode: null, gui_plan: null, structured_request: null, client_request_id: null, model: null, document_meta: null,
      ...rest, created_at: Number.isFinite(createdAtOverride) ? createdAtOverride! : ts, updated_at: ts,
    });
    return this.getTurn(t.id)!;
  }

  createTurnWithItem(t: Parameters<Store['createTurn']>[0], item: TurnItem, admission?: { queue?: boolean }): { turn: TurnRecord; duplicate: boolean } {
    this.db.exec('SAVEPOINT turn_with_item');
    try {
      this.db.prepare('UPDATE turns SET id = id WHERE 0').run();
      const existing = t.client_request_id && this.findTurnByClientRequest(t.thread_id, t.client_request_id);
      if (existing) { this.db.exec('RELEASE turn_with_item'); return { turn: existing, duplicate: true }; }
      const running = this.runningTurnOfThread(t.thread_id), pending = this.pendingTurnsOfThread(t.thread_id);
      const busy = Boolean(running) || pending.length > 0;
      if (admission && busy && admission.queue !== true) {
        throw new RuntimeApiError('turn_in_progress', running ? `thread ${t.thread_id} already has a running turn` : `thread ${t.thread_id} has ${pending.length} queued turn(s) pending (resend with queue:true to enqueue)`, 409);
      }
      const turn = this.createTurn(admission ? { ...t, status: busy ? 'queued' : 'running' } : t);
      this.createItem(item);
      this.db.exec('RELEASE turn_with_item');
      return { turn, duplicate: false };
    } catch (error) {
      this.db.exec('ROLLBACK TO turn_with_item; RELEASE turn_with_item');
      if (error instanceof RuntimeApiError) throw error;
      throw new RuntimeApiError('turn_admission_failed', 'could not save turn and user message', 500, { cause: error });
    }
  }

  getTurn(id: string): TurnRecord | undefined {
    const r = this.db.prepare('SELECT * FROM turns WHERE id = ?').get(id) as any;
    return r ? rowToTurn(r) : undefined;
  }

  updateTurn(id: string, patch: Partial<Pick<TurnRecord, 'status' | 'error' | 'structured_result'>>): TurnRecord | undefined {
    const cur = this.getTurn(id);
    if (!cur) return undefined;
    this.db.prepare('UPDATE turns SET status=@status, error=@error, structured_result=@structured_result, updated_at=@updated_at WHERE id=@id')
      .run({ ...cur, ...patch, updated_at: Date.now() });
    return this.getTurn(id);
  }

  runningTurnOfThread(threadId: string): TurnRecord | undefined {
    const r = this.db.prepare("SELECT * FROM turns WHERE thread_id = ? AND status = 'running' ORDER BY created_at DESC LIMIT 1").get(threadId) as any;
    return r ? rowToTurn(r) : undefined;
  }

  pendingTurnsOfThread(threadId: string): TurnRecord[] {
    return (this.db.prepare("SELECT * FROM turns WHERE thread_id = ? AND status = 'queued' ORDER BY created_at, rowid").all(threadId) as any[]).map(rowToTurn);
  }

  findTurnByClientRequest(threadId: string, clientRequestId: string): TurnRecord | undefined {
    const r = this.db.prepare('SELECT * FROM turns WHERE thread_id = ? AND client_request_id = ? ORDER BY created_at, rowid LIMIT 1').get(threadId, clientRequestId) as any;
    return r ? rowToTurn(r) : undefined;
  }

  claimQueuedTurn(turnId: string): boolean {
    return this.db.prepare("UPDATE turns SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'").run(Date.now(), turnId).changes === 1;
  }

  listTurnsOfThread(threadId: string): TurnRecord[] {
    return (this.db.prepare('SELECT * FROM turns WHERE thread_id = ? ORDER BY created_at, rowid').all(threadId) as any[]).map(rowToTurn);
  }

  listRunningTurns(): TurnRecord[] {
    return (this.db.prepare("SELECT * FROM turns WHERE status = 'running' ORDER BY created_at").all() as any[]).map(rowToTurn);
  }

  createItem(item: TurnItem): TurnItem {
    const seqRow = this.db.prepare('SELECT COALESCE(MAX(seq_in_turn), 0) + 1 AS n FROM items WHERE turn_id = ?').get(item.turnId) as any;
    this.db.prepare('INSERT INTO items (id, thread_id, turn_id, type, payload, created_at, seq_in_turn) VALUES (@id, @threadId, @turnId, @kind, @doc, @created_at, @seq_in_turn)')
      .run({ id: item.id, threadId: item.threadId, turnId: item.turnId, kind: item.kind, doc: JSON.stringify(item), created_at: Date.now(), seq_in_turn: Number(seqRow?.n ?? 1) });
    return item;
  }

  getItem(id: string): TurnItem | undefined {
    const r = this.db.prepare('SELECT payload FROM items WHERE id = ?').get(id) as any;
    return r ? (JSON.parse(r.payload) as TurnItem) : undefined;
  }

  listItemsOfTurn(turnId: string): TurnItem[] {
    return (this.db.prepare('SELECT payload FROM items WHERE turn_id = ? ORDER BY seq_in_turn').all(turnId) as any[]).map((r) => JSON.parse(r.payload) as TurnItem);
  }

  latestAssistantText(threadId: string): string | undefined {
    const r = this.db.prepare("SELECT payload FROM items WHERE thread_id = ? AND type = 'assistant_text' ORDER BY created_at DESC LIMIT 1").get(threadId) as any;
    if (!r) return undefined;
    try { const p = JSON.parse(r.payload); return typeof p?.text === 'string' ? p.text : undefined; }
    catch { return undefined; }
  }

  deleteTurnItemsExcept(turnId: string, keepItemId: string): void {
    this.db.prepare('DELETE FROM items WHERE turn_id = ? AND id <> ?').run(turnId, keepItemId);
  }

  updateItem(id: string, patch: Partial<TurnItem>): TurnItem | undefined {
    const cur = this.getItem(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.db.prepare('UPDATE items SET payload = ? WHERE id = ?').run(JSON.stringify(next), id);
    return next;
  }

  appendEvent(ev: RuntimeEvent): void {
    const ts = typeof ev.timestamp === 'string' ? Date.parse(ev.timestamp) : Number(ev.timestamp);
    this.db.prepare('INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(ev.threadId, ev.seq, ev.kind, JSON.stringify(ev), Number.isFinite(ts) ? ts : Date.now());
  }

  eventsSince(threadId: string, sinceSeq: number): RuntimeEvent[] {
    return parseEventRows(
      this.db.prepare('SELECT payload FROM events WHERE thread_id = ? AND seq > ? ORDER BY seq').all(threadId, sinceSeq) as any[],
      `events since ${sinceSeq} of thread ${threadId}`,
    );
  }

  turnTimeoutGuardrail(threadId: string, turnId: string): 'silence' | 'hardcap' | undefined {
    const row = this.db.prepare(
      `SELECT json_extract(payload, '$.guardrail') AS guardrail FROM events
       WHERE thread_id = ? AND kind = 'turn_failed' AND json_extract(payload, '$.turnId') = ?
         AND json_extract(payload, '$.reason') = 'guardrail-timeout' ORDER BY seq DESC LIMIT 1`,
    ).get(threadId, turnId) as { guardrail?: unknown } | undefined;
    return row?.guardrail === 'silence' || row?.guardrail === 'hardcap' ? row.guardrail : undefined;
  }

  maxSeqOf(threadId: string): number {
    const r = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM events WHERE thread_id = ?').get(threadId) as any;
    return Number(r?.m ?? 0);
  }

  usageEvents(threadId?: string): RuntimeEvent[] {
    const rows = (threadId
      ? this.db.prepare("SELECT e.payload FROM events e JOIN threads t ON t.id = e.thread_id WHERE e.kind = 'usage' AND e.thread_id = ? AND (t.scope IS NULL OR t.scope <> 'document') ORDER BY e.seq").all(threadId)
      : this.db.prepare("SELECT e.payload FROM events e JOIN threads t ON t.id = e.thread_id WHERE e.kind = 'usage' AND (t.scope IS NULL OR t.scope <> 'document') ORDER BY e.thread_id, e.seq").all()
    ) as any[];
    return parseEventRows(rows, threadId ? `usage events of thread ${threadId}` : 'usage events (all threads)');
  }

  getThreadSession(threadId: string): string | undefined {
    const s = (this.getThread(threadId) as any)?.opencode_session;
    return typeof s === 'string' && s ? s : undefined;
  }
}

export function openStore(dataDir: string): Store { return new SqliteStore(dataDir); }
