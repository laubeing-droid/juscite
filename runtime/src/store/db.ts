/**
 * SQLite store - fresh schema, no legacy migration (docs/spec-shim-runtime.md §7).
 */
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ContractThread,
  GuiPlanTurnContext,
  RuntimeEvent,
  ThreadGoal,
  ThreadRecord,
  ThreadTodoList,
  TurnItem,
  TurnRecord,
} from '../contract/types.js';

export interface Store {
  close(): void;
  createThread(t: Omit<ThreadRecord, 'created_at' | 'updated_at'>): ThreadRecord;
  getThread(id: string): ThreadRecord | undefined;
  listMarks(): unknown[];
  markThread(id: string, input: any): {attention: ThreadRecord['attention']; marks: unknown[]};
  /** P03-W06：默认列表隔离——document scope 会话默认不进入通用列表（显式 includeDocuments 才含）。 */
  listThreads(limit?: number, sideParentId?: string, includeDocuments?: boolean): ThreadRecord[];
  /** P03-W06：清空文书专属会话的消息/回合（仅该线程正文，不动 threads 行/任何文书版本）。 */
  clearThreadConversation(threadId: string): void;
  updateThread(id: string, patch: Partial<Pick<ThreadRecord, 'title' | 'status' | 'mode' | 'workspace' | 'model' | 'case_id' | 'relation'>>): ThreadRecord | undefined;
  deleteThread(id: string): void;
  /** A4 goal/todos columns (raw JSON strings; null clears). Touches updated_at. */
  updateThreadGoal(id: string, goalJson: string | null): void;
  updateThreadTodos(id: string, todosJson: string | null): void;
  /** A4 resume-thread: thread owning a kernel session id (else undefined). */
  findThreadBySession(sessionId: string): ThreadRecord | undefined;
  /** A4 compact: all items of a thread, oldest turn first, in-turn order. */
  listItemsOfThread(threadId: string): TurnItem[];

  /** `created_at` 可选覆写（#165 S4.2 旧库导入：合成 legacy 回合按原消息时间落位，
   * 投影顺序保持原始时序；不传 = 行为与原实现逐位一致）。 */
  createTurn(t: Omit<TurnRecord, 'created_at' | 'updated_at'> & { created_at?: number }): TurnRecord;
  createTurnWithItem(t: Parameters<Store['createTurn']>[0], item: TurnItem, admission?: { queue?: boolean }): { turn: TurnRecord; duplicate: boolean };
  getTurn(id: string): TurnRecord | undefined;
  updateTurn(id: string, patch: Partial<Pick<TurnRecord, 'status' | 'error' | 'structured_result'>>): TurnRecord | undefined;
  /** #165 S4.1 拆旧活跃查询：严格活跃 = status='running'（不含 queued）。
   * 审批/提问/子任务/操作路由/busy 判断都按严格活跃语义取。 */
  runningTurnOfThread(threadId: string): TurnRecord | undefined;
  /** #165 S4.1：FIFO pending 列表（status='queued'，created_at 升序）——接纳回执/
   * 调度/展示快照用，与严格活跃查询分道。 */
  pendingTurnsOfThread(threadId: string): TurnRecord[];
  /** #165 S4.1：稳定请求 ID 幂等接纳——同 (thread, client_request_id) 的既有
   * 回合（任意状态）返回原行；有副作用的 inline 附件上传前先查此键。 */
  findTurnByClientRequest(threadId: string, clientRequestId: string): TurnRecord | undefined;
  /** #165 S4.1：queued→running 原子领取（单条 UPDATE ... WHERE status='queued'）。
   * 返回 false = 已被并发调度取走/状态已变。 */
  claimQueuedTurn(turnId: string): boolean;
  /** All turns of a thread, oldest first (thread detail turns[] hydrate, BH-01/FIX-01). */
  listTurnsOfThread(threadId: string): TurnRecord[];
  /** 严格 running turns across threads - startup crash recovery sweep (A12)。
   * #165 S4.1：queued 不再混入——未执行排队条目保留可见，恢复由用户主动继续。 */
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
  turnTimeoutGuardrail(threadId: string, turnId: string): 'silence' | 'hardcap' | undefined;
  maxSeqOf(threadId: string): number;
  /** Persisted usage events (kind='usage'), oldest first - GET /v1/usage aggregation. */
  usageEvents(threadId?: string): RuntimeEvent[];

  /** opencode session continuity (A1 多轮上下文; arch03 §1.4 会话映射复用).
   * #165 S4.2/§6.1 行3：**只读映射**——旧库导入定位与 resume 兼容查找保留读面；
   * 写面（setThreadSession）随旧核清退：fork/resume 不再复制旧 session，新建
   * 线程恒 null（合成旧库测新建与续聊均无旧 session 写入）。 */
  getThreadSession(threadId: string): string | undefined;
}

/** Wire shape for a thread row (renderer contract, camelCase ISO timestamps).
 * A4: goal/todos JSON columns hydrate onto the wire object (the renderer reads
 * thread.goal/thread.todos directly - AppShell threadFromCore); fork lineage
 * columns ride along the same way. Corrupt JSON degrades to absent - the events
 * ledger stays the source of truth (BH-10 precedent: outside writers). */
export function toContractThread(t: ThreadRecord): ContractThread {
  const goal = parseJsonColumn<ThreadGoal>(t.goal, 'goal');
  const todos = parseJsonColumn<ThreadTodoList>(t.todos, 'todos');
  return {
    id: t.id,
    title: t.title,
    ...(t.attention ? {attention: t.attention} : {}),
    status: t.status,
    mode: t.mode,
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

function parseJsonColumn<T>(raw: string | null | undefined, what: string): T | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    process.stderr.write(`[juscite] store: unparseable ${what} column skipped (corrupt payload)\n`);
    return undefined;
  }
}

/**
 * Wire shape for a turn with hydrated items (original TurnSchema + hydrate
 * semantics, dist/server/routes/threads.js getThread: turns[] each carry their
 * items; Zod-default fields arrive as their parse-time defaults). The prompt is
 * the turn's user_message item - this runtime keeps prompts as items, not turn
 * columns.
 */
export function toContractTurn(t: TurnRecord, items: TurnItem[], guardrail?: 'silence' | 'hardcap') {
  // A9: the persisted plan context parses back to the wire shape; a corrupt
  // row degrades to "absent" (the field is optional on the original
  // TurnSchema) rather than poisoning the whole thread face
  let guiPlan: GuiPlanTurnContext | undefined;
  if (t.gui_plan) {
    try {
      const parsed = JSON.parse(t.gui_plan) as GuiPlanTurnContext;
      if (parsed && typeof parsed === 'object' && parsed.planId && parsed.relativePath) guiPlan = parsed;
    } catch {
      /* corrupt gui_plan JSON - echo nothing rather than fail the face */
    }
  }
  return {
    id: t.id,
    threadId: t.thread_id,
    status: t.status,
    ...(t.structured_result ? { structuredOutput: JSON.parse(t.structured_result) as import('../delegate/structured-output.js').StructuredOutput } : {}),
    error: t.status === 'aborted' && t.error?.startsWith('interrupt:') ? null : t.error,
    ...(t.status === 'aborted' && t.error?.startsWith('interrupt:') ? { reason: t.error.slice('interrupt:'.length) } : {}),
    ...(guardrail ? { reason: 'guardrail-timeout', guardrail } : {}),
    prompt: items.find((i) => i.kind === 'user_message')?.text ?? '',
    ...(items.some((i) => i.kind === 'user_message' && i.background === true) ? { background: true } : {}),
    steering: [],
    // A9 计划模式: per-turn mode override + reserved plan context echo
    // (original TurnSchema mode/guiPlan, contracts/turns.js:64,70)
    ...(t.mode ? { mode: t.mode } : {}),
    ...(guiPlan ? { guiPlan } : {}),
    // C4: the turn's attachment reference ids (original TurnSchema.attachmentIds,
    // contracts/turns.js:57) - mirrored from the user_message item where the
    // reference channel persists (thread-level inheritance reads the same).
    attachmentIds: items.find((i) => i.kind === 'user_message')?.attachmentIds ?? [],
    activeSkillIds: [],
    injectedMemoryIds: [],
    createdAt: new Date(t.created_at).toISOString(),
    updatedAt: new Date(t.updated_at).toISOString(),
    items,
  };
}

const SCHEMA = `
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
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '新会话',
  status TEXT NOT NULL DEFAULT 'idle',
  mode TEXT NOT NULL DEFAULT 'agent',
  workspace TEXT,
  model TEXT,
  opencode_session TEXT,
  relation TEXT,
  parent_thread_id TEXT,
  forked_from_thread_id TEXT,
  forked_from_title TEXT,
  forked_at TEXT,
  forked_from_message_count INTEGER,
  forked_from_turn_count INTEGER,
  goal TEXT,
  todos TEXT,
  case_id TEXT,
  scope TEXT,
  document_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  status TEXT NOT NULL,
  error TEXT,
  mode TEXT,
  gui_plan TEXT,
  structured_request TEXT,
  structured_result TEXT,
  client_request_id TEXT,
  model TEXT,
  document_meta TEXT,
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
  try {
    db.pragma('journal_mode = WAL');
    db.exec('BEGIN IMMEDIATE');
    const old = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    if (old.length) {
      db.prepare('SELECT id,title,status,mode,workspace,model,created_at,updated_at FROM threads LIMIT 0');
      db.prepare('SELECT id,thread_id,status,error,created_at,updated_at FROM turns LIMIT 0');
    }
    db.exec(SCHEMA);
    for (const col of [
      `ALTER TABLE threads ADD COLUMN opencode_session TEXT`,
      // A9 计划模式: per-turn effective mode + the reserved plan context
      `ALTER TABLE turns ADD COLUMN mode TEXT`,
      `ALTER TABLE turns ADD COLUMN gui_plan TEXT`,
      `ALTER TABLE turns ADD COLUMN structured_request TEXT`,
      `ALTER TABLE turns ADD COLUMN structured_result TEXT`,
      // #165 S4.1（方案 §3.4 ①）：排队接纳的最少提交态——稳定请求 ID（幂等接纳）
      // 与模型选择随回合行持久（重启后接纳记录仍可返回/恢复）
      `ALTER TABLE turns ADD COLUMN client_request_id TEXT`,
      `ALTER TABLE turns ADD COLUMN model TEXT`,
      `ALTER TABLE threads ADD COLUMN relation TEXT`,
      `ALTER TABLE threads ADD COLUMN parent_thread_id TEXT`,
      `ALTER TABLE threads ADD COLUMN forked_from_thread_id TEXT`,
      `ALTER TABLE threads ADD COLUMN forked_from_title TEXT`,
      `ALTER TABLE threads ADD COLUMN forked_at TEXT`,
      `ALTER TABLE threads ADD COLUMN forked_from_message_count INTEGER`,
      `ALTER TABLE threads ADD COLUMN forked_from_turn_count INTEGER`,
      `ALTER TABLE threads ADD COLUMN goal TEXT`,
      `ALTER TABLE threads ADD COLUMN todos TEXT`,
      // C3 剩余·乙批 M11 chats:setCase（port-plan §5.3 M11「PATCH /v1/threads/:id
      // 新增可选字段 caseId」）：会话↔案件关联列，同幂等 ALTER 模式
      `ALTER TABLE threads ADD COLUMN case_id TEXT`,
      // P03-W06：文书专属会话隔离列（docs 独占宿主入口生成并授权绑定）
      `ALTER TABLE threads ADD COLUMN scope TEXT`,
      `ALTER TABLE threads ADD COLUMN document_id TEXT`,
      `ALTER TABLE turns ADD COLUMN document_meta TEXT`,
    ]) {
      try {
        db.exec(col);
      } catch (error) {
        if (!(error instanceof Error && /^duplicate column name:/i.test(error.message))) throw error;
      }
    }

    // R2 迁移序修复（#165 终验冻结项②）：idx_turns_request 引用 client_request_id
    // 列，而该列在 pre-S4.1 库（0.2.0 时代 turns）须先经上方 ALTER 幂等补列才存在
    // ——索引创建必须位于 ALTER 循环之后，否则升级库打开即炸
    // （SqliteError: no such column: client_request_id，见批E 终验
    // final-accept/logs/upgrade-defect.txt）。全新库 SCHEMA 已带该列，此处幂等。
    db.exec(`CREATE INDEX IF NOT EXISTS idx_turns_request ON turns(thread_id, client_request_id);`);
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw Object.assign(new Error(String(error), { cause: error }), { code: 'backup_restore_failed' });
  }

  const now = () => Date.now();
  // 压缩记录可附在既有结果后。只有独立压缩和后台消息不产生新结果。
  const projection = `SELECT t.*,m.marked,m.forced_unread,m.seen_result_turn_id,m.read_revision,
    l.id mark_id,l.name mark_name,l.color mark_color,
    (SELECT u.id FROM turns u WHERE u.thread_id=t.id AND u.status IN ('completed','failed')
      AND NOT EXISTS (SELECT 1 FROM items i WHERE i.turn_id=u.id AND i.type='user_message'
        AND json_valid(i.payload) AND json_extract(i.payload,'$.background')=1)
      AND (NOT EXISTS (SELECT 1 FROM items i WHERE i.turn_id=u.id AND i.type='compaction')
        OR EXISTS (SELECT 1 FROM items i WHERE i.turn_id=u.id AND i.type='user_message'))
      ORDER BY u.updated_at DESC,u.rowid DESC LIMIT 1) result_id
    FROM threads t LEFT JOIN thread_marks m ON m.thread_id=t.id LEFT JOIN thread_mark_labels l ON l.id=m.mark_id `;
  const rowToThread = ({marked,forced_unread,seen_result_turn_id,read_revision,result_id,mark_id,mark_name,mark_color,...r}: any): ThreadRecord => ({
    ...r, attention: {marked: !!marked, forcedUnread: !!forced_unread,
      unread: !!forced_unread || (!!result_id && result_id !== seen_result_turn_id),
      readRevision: read_revision ?? 0, resultTurnId: result_id ?? '',
      ...(mark_id ? {markId:mark_id,markName:mark_name,markColor:mark_color} : {})}
  });
  const rowToTurn = (r: any): TurnRecord => ({ ...r });

  const store: Store = {
    close() { db.close(); },
    createThread(t) {
      const ts = now();
      db.prepare(
        `INSERT INTO threads (id, title, status, mode, workspace, model, opencode_session,
                              relation, parent_thread_id, forked_from_thread_id, forked_from_title,
                              forked_at, forked_from_message_count, forked_from_turn_count,
                              goal, todos, case_id, scope, document_id, created_at, updated_at)
         VALUES (@id, @title, @status, @mode, @workspace, @model, @opencode_session,
                 @relation, @parent_thread_id, @forked_from_thread_id, @forked_from_title,
                 @forked_at, @forked_from_message_count, @forked_from_turn_count,
                 @goal, @todos, @case_id, @scope, @document_id, @created_at, @updated_at)`,
      ).run({
        workspace: null,
        model: null,
        opencode_session: null,
        relation: null,
        parent_thread_id: null,
        forked_from_thread_id: null,
        forked_from_title: null,
        forked_at: null,
        forked_from_message_count: null,
        forked_from_turn_count: null,
        goal: null,
        todos: null,
        ...t,
        case_id: t.case_id ?? null,
        scope: t.scope ?? null,
        document_id: t.document_id ?? null,
        created_at: ts,
        updated_at: ts,
      });
      return store.getThread(t.id)!;
    },
    getThread(id) {
      const r = db.prepare(projection + 'WHERE t.id = ?').get(id) as any;
      return r ? rowToThread(r) : undefined;
    },
    listMarks() {
      return db.prepare(`SELECT l.*, count(m.thread_id) AS count FROM thread_mark_labels l
        LEFT JOIN thread_marks m ON m.mark_id=l.id GROUP BY l.id ORDER BY l.name`).all();
    },
    markThread(id, input) {
      return db.transaction(() => {
        const fail = (message: string): never => { throw {code:'invalid_request',message}; };
        const state = store.getThread(id)?.attention;
        if (!state) throw {code:'not_found',message:'会话不存在'};
        if (!input || typeof input !== 'object' || Object.keys(input).length !== 1) fail('每次只提交一个标记动作');
        const ts = now();
        db.prepare('INSERT OR IGNORE INTO thread_marks(thread_id, updated_at) VALUES (?,?)').run(id,ts);
        const assign = (marked: boolean, label: string|null) =>
          db.prepare('UPDATE thread_marks SET marked=?,mark_id=?,updated_at=? WHERE thread_id=?').run(+marked,label,ts,id);
        const {mark,read,clear,marked,forcedUnread} = input;
        if (typeof marked === 'boolean') assign(marked, marked ? state.markId ?? null : null);
        else if (typeof forcedUnread === 'boolean') {
          db.prepare('UPDATE thread_marks SET forced_unread=?,read_revision=read_revision+1,updated_at=? WHERE thread_id=?').run(+forcedUnread,ts,id);
        } else if (read || clear) {
          const {resultTurnId,readRevision} = read || clear;
          if (typeof resultTurnId !== 'string' || !Number.isSafeInteger(readRevision) || readRevision < 0) fail('需带结果及读取版本');
          if (clear) assign(false,null);
          if (resultTurnId === state.resultTurnId)
            db.prepare(`UPDATE thread_marks SET seen_result_turn_id=?,forced_unread=0,read_revision=read_revision+1,
              updated_at=? WHERE thread_id=? AND read_revision=?`).run(resultTurnId,ts,id,readRevision);
        } else if (mark) {
          const {action, id:key, color,description=''} = mark;
          if (action !== 'create' && (typeof key !== 'string' || !db.prepare('SELECT 1 FROM thread_mark_labels WHERE id=?').get(key)))
            fail('标记不存在，请刷新');
          if (action === 'delete') {
            db.prepare('UPDATE thread_marks SET marked=0,mark_id=NULL,updated_at=? WHERE mark_id=?').run(ts,key);
            db.prepare('DELETE FROM thread_mark_labels WHERE id=?').run(key);
          } else if (action === 'assign') assign(true,key);
          else if (action === 'create' || action === 'update') {
            const name = typeof mark.name === 'string' ? mark.name.trim() : '';
            if (!name || [...name].length>20 || typeof description !== 'string' || [...description].length>200 ||
                typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) fail('名称限20字、说明限200字，颜色须为 #RRGGBB');
            const labelId = action === 'create' ? crypto.randomUUID() : key;
            if (db.prepare('SELECT 1 FROM thread_mark_labels WHERE name=? AND id<>?').get(name,labelId)) fail('标记重名');
            db.prepare(`INSERT INTO thread_mark_labels VALUES (?,?,?,?) ON CONFLICT(id)
              DO UPDATE SET name=excluded.name,color=excluded.color,description=excluded.description`).run(labelId,name,color,description);
            if (action === 'create') assign(true,labelId);
          } else fail('未知标记动作');
        } else fail('未知标记请求');
        return {attention: store.getThread(id)!.attention, marks:store.listMarks()};
      }).immediate();
    },
    listThreads(limit = 100, sideParentId, includeDocuments = false) {
      // P03-W06：默认列表隔离——文书专属会话（scope='document'）只经 docs 宿主入口读取；
      // 普通会话/侧会话列表照旧（旧调用零变化）。
      const visible = includeDocuments ? '' : "(t.scope IS NULL OR t.scope <> 'document')";
      const rows = sideParentId
        ? db.prepare(projection + `WHERE relation = 'side' AND parent_thread_id = ?${visible ? ' AND ' + visible : ''} ORDER BY t.updated_at DESC LIMIT ?`).all(sideParentId, limit)
        : db.prepare(projection + (visible ? `WHERE ${visible} ` : '') + 'ORDER BY t.updated_at DESC LIMIT ?').all(limit);
      return rows.map(rowToThread);
    },
    clearThreadConversation(threadId) {
      // P03-W06：只清该线程的消息/回合/事件账，不动 threads 行与任何文书版本。
      db.transaction(() => {
        db.prepare('DELETE FROM events WHERE thread_id = ?').run(threadId);
        db.prepare('DELETE FROM items WHERE thread_id = ?').run(threadId);
        db.prepare('DELETE FROM turns WHERE thread_id = ?').run(threadId);
        db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(now(), threadId);
      }).immediate();
    },
    updateThread(id, patch) {
      const cur = store.getThread(id);
      if (!cur) return undefined;
      const next = { ...cur, ...patch, updated_at: now() };
      db.prepare(
        `UPDATE threads SET title=@title, status=@status, mode=@mode, workspace=@workspace, model=@model, case_id=@case_id, relation=@relation, updated_at=@updated_at WHERE id=@id`,
      ).run(next);
      return store.getThread(id);
    },
    deleteThread(id) {
      db.transaction(() => {
      db.prepare('DELETE FROM thread_marks WHERE thread_id = ?').run(id);
      db.prepare('DELETE FROM events WHERE thread_id = ?').run(id);
      db.prepare('DELETE FROM items WHERE thread_id = ?').run(id);
      db.prepare('DELETE FROM turns WHERE thread_id = ?').run(id);
      db.prepare('DELETE FROM threads WHERE id = ?').run(id);
      }).immediate();
    },
    updateThreadGoal(id, goalJson) {
      db.prepare('UPDATE threads SET goal = ?, updated_at = ? WHERE id = ?').run(goalJson, now(), id);
    },
    updateThreadTodos(id, todosJson) {
      db.prepare('UPDATE threads SET todos = ?, updated_at = ? WHERE id = ?').run(todosJson, now(), id);
    },
    findThreadBySession(sessionId) {
      const r = db
        .prepare(projection + 'WHERE opencode_session = ? ORDER BY t.updated_at DESC LIMIT 1')
        .get(sessionId) as any;
      return r ? rowToThread(r) : undefined;
    },
    listItemsOfThread(threadId) {
      const out: TurnItem[] = [];
      for (const turn of store.listTurnsOfThread(threadId)) out.push(...store.listItemsOfTurn(turn.id));
      return out;
    },

    createTurn(t) {
      const ts = now();
      const { created_at: createdAtOverride, ...rest } = t as typeof t & { created_at?: number };
      db.prepare(
        `INSERT INTO turns (id, thread_id, status, error, mode, gui_plan, structured_request, client_request_id, model, document_meta, created_at, updated_at)
         VALUES (@id, @thread_id, @status, @error, @mode, @gui_plan, @structured_request, @client_request_id, @model, @document_meta, @created_at, @updated_at)`
      ).run({
        error: null,
        mode: null,
        gui_plan: null,
        structured_request: null,
        client_request_id: null,
        model: null,
        document_meta: null,
        ...rest,
        created_at: Number.isFinite(createdAtOverride) ? createdAtOverride! : ts,
        updated_at: ts,
      });
      return store.getTurn(t.id)!;
    },
    createTurnWithItem(t, item, admission) {
      db.exec('SAVEPOINT turn_with_item');
      try {
        // Acquire SQLite's write lock before reading the current key or FIFO.
        // This also works with legacy databases whose request index is non-unique.
        db.prepare('UPDATE turns SET id = id WHERE 0').run();
        const existing = t.client_request_id && store.findTurnByClientRequest(t.thread_id, t.client_request_id);
        if (existing) {
          db.exec('RELEASE turn_with_item');
          return { turn: existing, duplicate: true };
        }
        const running = store.runningTurnOfThread(t.thread_id);
        const pending = store.pendingTurnsOfThread(t.thread_id);
        const busy = Boolean(running) || pending.length > 0;
        if (admission && busy && admission.queue !== true) {
          throw new RuntimeApiError('turn_in_progress', running
            ? `thread ${t.thread_id} already has a running turn`
            : `thread ${t.thread_id} has ${pending.length} queued turn(s) pending (resend with queue:true to enqueue)`, 409);
        }
        const turn = store.createTurn(admission ? { ...t, status: busy ? 'queued' : 'running' } : t);
        store.createItem(item);
        db.exec('RELEASE turn_with_item');
        return { turn, duplicate: false };
      } catch (error) {
        db.exec('ROLLBACK TO turn_with_item; RELEASE turn_with_item');
        if (error instanceof RuntimeApiError) throw error;
        throw new RuntimeApiError('turn_admission_failed', 'could not save turn and user message', 500, { cause: error });
      }
    },
    getTurn(id) {
      const r = db.prepare('SELECT * FROM turns WHERE id = ?').get(id) as any;
      return r ? rowToTurn(r) : undefined;
    },
    updateTurn(id, patch) {
      const cur = store.getTurn(id);
      if (!cur) return undefined;
      const next = { ...cur, ...patch, updated_at: now() };
      db.prepare(`UPDATE turns SET status=@status, error=@error, structured_result=@structured_result, updated_at=@updated_at WHERE id=@id`).run(next);
      return store.getTurn(id);
    },
    // #165 S4.1：严格活跃查询（status='running'）——旧混查 queued/running 的
    // 「后入队条目被当成当前审批对象」缺口在此闭合
    runningTurnOfThread(threadId) {
      const r = db
        .prepare(`SELECT * FROM turns WHERE thread_id = ? AND status = 'running' ORDER BY created_at DESC LIMIT 1`)
        .get(threadId) as any;
      return r ? rowToTurn(r) : undefined;
    },
    pendingTurnsOfThread(threadId) {
      return (
        db.prepare(`SELECT * FROM turns WHERE thread_id = ? AND status = 'queued' ORDER BY created_at, rowid`).all(threadId) as any[]
      ).map(rowToTurn);
    },
    findTurnByClientRequest(threadId, clientRequestId) {
      const r = db
        .prepare(`SELECT * FROM turns WHERE thread_id = ? AND client_request_id = ? ORDER BY created_at, rowid LIMIT 1`)
        .get(threadId, clientRequestId) as any;
      return r ? rowToTurn(r) : undefined;
    },
    claimQueuedTurn(turnId) {
      const r = db
        .prepare(`UPDATE turns SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'`)
        .run(now(), turnId);
      return r.changes === 1;
    },
    listTurnsOfThread(threadId) {
      return (
        db.prepare(`SELECT * FROM turns WHERE thread_id = ? ORDER BY created_at, rowid`).all(threadId) as any[]
      ).map(rowToTurn);
    },
    // #165 S4.1：启动清扫只收 running 残留；queued 条目保留可见（用户主动继续）
    listRunningTurns() {
      return (
        db.prepare(`SELECT * FROM turns WHERE status = 'running' ORDER BY created_at`).all() as any[]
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
    turnTimeoutGuardrail(threadId, turnId) {
      const row = db.prepare(
        `SELECT json_extract(payload, '$.guardrail') AS guardrail FROM events
         WHERE thread_id = ? AND kind = 'turn_failed'
           AND json_extract(payload, '$.turnId') = ?
           AND json_extract(payload, '$.reason') = 'guardrail-timeout'
         ORDER BY seq DESC LIMIT 1`,
      ).get(threadId, turnId) as { guardrail?: unknown } | undefined;
      const guardrail = row?.guardrail;
      return guardrail === 'silence' || guardrail === 'hardcap' ? guardrail : undefined;
    },
    maxSeqOf(threadId) {
      const r = db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM events WHERE thread_id = ?').get(threadId) as any;
      return Number(r?.m ?? 0);
    },
    usageEvents(threadId) {
      const rows = (
        threadId
          ? db.prepare(`SELECT e.payload FROM events e JOIN threads t ON t.id = e.thread_id WHERE e.kind = 'usage' AND e.thread_id = ? AND (t.scope IS NULL OR t.scope <> 'document') ORDER BY e.seq`).all(threadId)
          : db.prepare(`SELECT e.payload FROM events e JOIN threads t ON t.id = e.thread_id WHERE e.kind = 'usage' AND (t.scope IS NULL OR t.scope <> 'document') ORDER BY e.thread_id, e.seq`).all()
      ) as any[];
      return parseEventRows(rows, threadId ? `usage events of thread ${threadId}` : 'usage events (all threads)');
    },

    getThreadSession(threadId) {
      const t = store.getThread(threadId);
      const s = (t as any)?.opencode_session;
      return typeof s === 'string' && s ? s : undefined;
    },
  };

  return store;
}
