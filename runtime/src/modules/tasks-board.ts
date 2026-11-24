/**
 * C3 首批 · M10 待办（ROADMAP 线C 第三批；port-plan-modular-20261117.md
 * §5.3 M10 + §5.7：借 legal-harness 的 ApplicationService run 编排模型——
 * **只借口径，不整仓适配**（语义不同：harness 的 run 记录 ≠ 律所待办主档，
 * 数据对象身份不同即不接数据、不接代码）。
 *
 * 借的口径 = run 编排的单向状态推进：queued → done 不可逆；重复终态裁决 =
 * 409 conflict、unknown id = 404 not_found（与审批门 parking 范式同款收敛
 * 语义，I-3 不涉及——待办完成是用户动作，无审批）。锚点（2026-11-18 本机
 * 实测）：legal-harness工作区/legal-harness-repo service.py 存在，本模块
 * 零 import 该仓。
 *
 * 数据面（§5.4.2 第三层）：<dataDir>/modules/juscite.tasks.board.db，tasks
 * 表主键 id = 本模块签发（谁写谁拥有），与核心库 threads/goal/todos 面零
 * 交集（不写 store.db）。**与 ThreadTodoList 区分**（§5.3 M10 数据边界）：
 * 主仓 todo 是会话内清单（挂 thread、走 todos_updated），本表是案件待办
 * （跨会话、带 due/source/caseId）——两者不可合并；工具名 `case_todo_*` 不
 * 抢占 `todo_*` 属 B6 工具域（EXACT 注册面未落，§9.3 B6 行，不随批）。
 *
 * 批6（2026-11-19，port-plan §9.3「M10 残余」行消账 + §9.4 ER-C4-b 消解；
 * 台账编号 = §3.2 M10 #108/#110/#111/#112；原版 ipc.js tasks:* 语义逐条对
 * 账移植）：
 *   #108 caseList  GET /tasks?caseId= —— caseId 维度落表（case_id 列幂等迁
 *                  移）+ listByCase 排序照原版（done ASC → due 空值殿后 →
 *                  due ASC → rowid）；cases detail 聚合面联动 = 宿主装配
 *                  tasksByCase 回调注入（cases-registry hooks 同名槽位，
 *                  pendingModules 具名注记随批改写）。
 *   #110 update    PATCH /tasks/:id —— title 必填 / due 可空（YYYY-MM-DD
 *                  校验照原版）/ caseId 可空（'' → null 清关联）；换案双向
 *                  AGENTS.md 同步照原版触发序。
 *   #111 setDue    POST /tasks/:id/due —— due 可空；audit kind=task.due。
 *   #112 remove    DELETE /tasks/:id —— 删行 + 原案 AGENTS.md 同步。
 *   关联案件校验：create/update 带 caseId 时经宿主装配注入 caseExists 回调
 *   核验（缺案具名 400 validation_error「关联案件不存在」原文；回调缺位 =
 *   503 fail-closed 不静默放行）。
 *   AGENTS.md 同步：syncCaseWorkspaceTodos/buildTodoSection EXACT 移植
 *   （workspace.js:101-155）——「## 待办」节替换语义、缺文件建 `# <案件标题>`
 *   骨架、空清单「- （暂无待办）」；案件目录/标题经宿主装配注入
 *   caseWorkspace 回调（案件文件区 = cases 模块 <caseRoot>/<caseId>，本模块
 *   只写自己的「## 待办」节，不越界写其他节）。回调缺位 = 不同步（fail-
 *   silent 照原版 console.warn 收敛——同步是附属面，不阻断主操作）。
 *   审计：task.add/update/due/remove/toggle 五类 kind 照原版 action 名，经
 *   宿主装配注入 auditAppend 落 M19 哈希链。批5-02（issue #9）W1 fail-fast
 *   收敛：原「缺省 = 不落链，装配段保证注入」的缺位静默废止——auditAppend
 *   未注入 = 503 capability_unavailable 具名拒写；落链异常原样上抛 = 该写请
 *   求 500 具名失败（audit-ledger.ts 头注跨库诚实边界：缺失面经 /verify+
 *   /export 对账，不冒充同库原子）。
 *   **具名不搬**：publishTasksChanged 的 BrowserWindow 广播——runtime 无窗
 *   域、零新增 SSE kind 铁律、todos_* kind 属 thread 域不冒充 → 不搬，UI 面
 *   经 HTTP 轮询语义。
 *
 * 契约四件套：name / Config / inject / apply。无行为变体 → 无 Config。
 * 路由 I-1 前缀 /v1/juscite.tasks.board/；批6 三条追加在本模块既有 3 条之后
 * （I-1 模块段尾，probe-host-route-table B6_TASKS_APPEND_TAIL 逐位钉住）。
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const TASKS_MODULE_NAME = 'juscite.tasks.board';

export type TaskStatus = 'queued' | 'done';

export interface TaskRow {
  id: string;
  title: string;
  status: TaskStatus;
  due: string | null;
  threadId: string | null;
  caseId: string | null;
  source: string;
  createdAt: number;
  updatedAt: number;
}

interface TaskDbRow {
  id: string;
  title: string;
  status: string;
  due: string | null;
  thread_id: string | null;
  case_id: string | null;
  source: string;
  created_at: number;
  updated_at: number;
}

/** 待办板（模块自有 DB 的唯一写者）。 */
export class TasksBoardStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        due TEXT,
        thread_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.migrateColumns();
  }

  /** 批6 #108/#110：case_id / source 列幂等迁移（既有库 ALTER 追加，新库
   * CREATE 后补齐同形状）。 */
  private migrateColumns(): void {
    const cols = (this.db.pragma('table_info(tasks)') as { name: string }[]).map((c) => c.name);
    if (!cols.includes('case_id')) this.db.exec('ALTER TABLE tasks ADD COLUMN case_id TEXT');
    if (!cols.includes('source')) this.db.exec("ALTER TABLE tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'");
  }

  create(input: { title: string; due?: string; threadId?: string; caseId?: string; source?: string }): TaskRow {
    const now = Date.now();
    const id = `task_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO tasks (id, title, status, due, thread_id, case_id, source, created_at, updated_at)
         VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.title, input.due ?? null, input.threadId ?? null, input.caseId ?? null, input.source ?? 'manual', now, now);
    return this.get(id)!;
  }

  get(id: string): TaskRow | undefined {
    const r = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskDbRow | undefined;
    return r ? rowToTask(r) : undefined;
  }

  list(opts: { status?: string; limit?: number } = {}): TaskRow[] {
    const limit = clampLimit(opts.limit);
    const rows = (
      opts.status
        ? this.db.prepare('SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.status, limit)
        : this.db.prepare('SELECT * FROM tasks ORDER BY created_at DESC, id LIMIT ?').all(limit)
    ) as TaskDbRow[];
    return rows.map(rowToTask);
  }

  /** #108 caseList（原版 ORDER BY done ASC, (due IS NULL OR due = ''), due
   * ASC, rowid 同款——done 列数值 0/1 → 未完成排前；rowid 对齐 created_at,
   * id 插入序）。 */
  listByCase(caseId: string, limit = 500): TaskRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM tasks WHERE case_id = ?
         ORDER BY (status = 'done') ASC, (due IS NULL OR due = '') ASC, due ASC, created_at ASC, id ASC
         LIMIT ?`,
      )
      .all(caseId, clampLimit(limit)) as TaskDbRow[];
    return rows.map(rowToTask);
  }

  /** 单向推进 queued → done（借 harness run 编排口径）。done 再裁决 → 409；
   * unknown → 404。返回 {task} 或具名错误码。 */
  complete(id: string): { task: TaskRow } | { conflict: true } | { notFound: true } {
    const cur = this.get(id);
    if (!cur) return { notFound: true };
    if (cur.status === 'done') return { conflict: true };
    this.db.prepare(`UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?`).run(Date.now(), id);
    return { task: this.get(id)! };
  }

  /** #110 update（原版 tasks:update 语义：title/due/caseId 三字段全量替换；
   * 不限状态——done 任务标题/期限仍可改，完成推进只走 complete）。 */
  update(id: string, input: { title: string; due: string | null; caseId: string | null }): { task: TaskRow } | { notFound: true } {
    const cur = this.get(id);
    if (!cur) return { notFound: true };
    this.db.prepare(`UPDATE tasks SET title = ?, due = ?, case_id = ?, updated_at = ? WHERE id = ?`).run(input.title, input.due, input.caseId, Date.now(), id);
    return { task: this.get(id)! };
  }

  /** #111 setDue（原版 tasks:setDue 语义：只动 due 列）。 */
  setDue(id: string, due: string | null): { task: TaskRow } | { notFound: true } {
    const cur = this.get(id);
    if (!cur) return { notFound: true };
    this.db.prepare(`UPDATE tasks SET due = ?, updated_at = ? WHERE id = ?`).run(due, Date.now(), id);
    return { task: this.get(id)! };
  }

  /** #112 remove（原版 tasks:remove 语义：删行；返回删前快照供同步/审计）。 */
  remove(id: string): { removed: TaskRow } | { notFound: true } {
    const cur = this.get(id);
    if (!cur) return { notFound: true };
    this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    return { removed: cur };
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n);
  }

  close(): void {
    this.db.close();
  }
}

function clampLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 100;
  return Math.min(Math.floor(n), 500);
}

function rowToTask(r: TaskDbRow): TaskRow {
  return {
    id: r.id,
    title: r.title,
    status: (r.status === 'done' ? 'done' : 'queued') as TaskStatus,
    due: r.due,
    threadId: r.thread_id,
    caseId: r.case_id,
    source: r.source ?? 'manual',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// AGENTS.md 同步（workspace.js syncCaseWorkspaceTodos/buildTodoSection EXACT
// 移植；调用侧 fail-silent 收敛照原版 syncCaseTodos）
// ---------------------------------------------------------------------------

function buildTodoSection(todos: { title: string; done: boolean; due: string | null }[]): string {
  if (todos.length === 0) return '- （暂无待办）';
  return todos
    .map((todo) => {
      const title = todo.title.replace(/[\r\n]+/g, ' ').trim();
      const due = todo.due?.trim() ? `（截止：${todo.due.trim()}）` : '';
      return `- [${todo.done ? 'x' : ' '}] ${title}${due}`;
    })
    .join('\n');
}

export function syncCaseWorkspaceTodos(caseDir: string, caseTitle: string, todos: { title: string; done: boolean; due: string | null }[]): void {
  if (!existsSync(caseDir)) return;
  const agentsPath = join(caseDir, 'AGENTS.md');
  const section = buildTodoSection(todos);
  if (!existsSync(agentsPath)) {
    writeFileSync(agentsPath, `# ${caseTitle}\n\n## 待办\n\n${section}\n`, 'utf8');
    return;
  }
  const current = readFileSync(agentsPath, 'utf8');
  const heading = /^## 待办\s*$/m;
  const matched = heading.exec(current);
  const next = matched
    ? (() => {
        const bodyStart = matched.index + matched[0].length;
        const nextHeading = /^##\s+/m.exec(current.slice(bodyStart));
        const bodyEnd = nextHeading ? bodyStart + nextHeading.index : current.length;
        const suffix = current.slice(bodyEnd).replace(/^\s*/, '\n\n');
        return `${current.slice(0, matched.index)}## 待办\n\n${section}${suffix || '\n'}`;
      })()
    : `${current.trimEnd()}\n\n## 待办\n\n${section}\n`;
  writeFileSync(agentsPath, next, 'utf8');
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

/** 审计链注入回调形状（同 cases-registry；落 M19 juscite.audit.ledger）。 */
export type TasksAuditAppend = (input: { kind: string; subject?: string; payload?: unknown }) => unknown;

export interface TasksBoardModuleHandle {
  module: RuntimeModule;
  store: TasksBoardStore;
  /** #108/#110：关联案件存在性核验（juscite.cases.registry store）——装配段
   * 在 cases 之后回接；缺位时带 caseId 的写面 503 fail-closed。 */
  setCaseExists(fn: ((caseId: string) => boolean) | undefined): void;
  /** AGENTS.md 同步回调：caseId → {dir, title}（cases 文件区）；缺位 = 不同步。 */
  setCaseWorkspace(fn: ((caseId: string) => { dir: string; title: string } | null) | undefined): void;
}

const DUE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 工厂：宿主装配路径（dataDir 属宿主知识）。 */
export function createTasksBoardModule(deps: { dbPath: string; auditAppend?: TasksAuditAppend }): TasksBoardModuleHandle {
  const store = new TasksBoardStore(deps.dbPath);
  let caseExists: ((caseId: string) => boolean) | undefined;
  let caseWorkspace: ((caseId: string) => { dir: string; title: string } | null) | undefined;

  const requireCaseRef = (caseId: string | null): void => {
    if (!caseId) return;
    if (!caseExists) {
      throw new RuntimeApiError('capability_unavailable', 'case registry lookup is not wired (assembly must inject setCaseExists)', 503);
    }
    if (!caseExists(caseId)) {
      throw new RuntimeApiError('validation_error', '关联案件不存在', 400);
    }
  };

  /** 原版 syncCaseTodos 收敛语义：附属面失败不阻断主操作。 */
  const syncTodos = (caseId: string | null | undefined): void => {
    if (!caseId) return;
    try {
      const ws = caseWorkspace?.(caseId);
      if (!ws) return;
      const todos = store
        .listByCase(caseId)
        .map((t) => ({ title: t.title, done: t.status === 'done', due: t.due }));
      syncCaseWorkspaceTodos(ws.dir, ws.title || '未命名案件', todos);
    } catch {
      // 原版 console.warn 同款 fail-silent：同步失败不回滚主操作
    }
  };

  /** 批5-02（issue #9）W1 fail-fast + PIT #63（RV-16）：auditAppend 缺位属
   * 写前可定的前置条件——必须先于任何业务变更具名拒写（503）。旧序是先落行
   * 后审计：装配缺能力的写面向调用方回 503 却已留下业务状态，重试可重复写。
   * 落链异常仍原样上抛（500，跨库非原子边界照旧声明，不属本票）。 */
  const requireAuditWired = (): void => {
    if (!deps.auditAppend) {
      throw new RuntimeApiError('capability_unavailable', 'audit append is not wired (assembly must inject auditAppend)', 503);
    }
  };

  const audit = (kind: string, subject: string, payload?: unknown): void => {
    // 批5-02（issue #9）W1 fail-fast 收敛：审计落链失败绝不静默吞（原「审计
    // 缺位不阻断主操作」收敛差异废止——harness audit_requires_business_
    // transaction 同事务纪律映射；缺位注入 = 503 具名拒写，落链异常原样上抛
    // = 该写请求 500）。跨库诚实边界见 audit-ledger.ts 头注：audit db 与本模
    // 块 db 分库无跨连接事务，业务写已提交后审计失败会以具名错误暴露，缺失面
    // 经 audit /verify + /export 全链对账，不冒充原子。
    requireAuditWired();
    deps.auditAppend!({ kind, subject, payload }); // 非空由 requireAuditWired 保证
  };

  const module: RuntimeModule = {
    name: TASKS_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.tasks.board.board',
        title: 'Task board (law-firm todos)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });
      // POST /tasks —— 建待办（外边界防御：title 必填非空 string；due 格式/
      // caseId 关联校验照原版 tasks:add）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.tasks.board/tasks',
        handler: (_req, _match, body) => {
          requireAuditWired(); // PIT #63：缺能力先于任何业务变更具名拒写
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'task needs a non-empty string title', 400);
          }
          if (b.due !== undefined && b.due !== null && typeof b.due !== 'string') {
            throw new RuntimeApiError('validation_error', 'task due must be a string (ISO date)', 400);
          }
          if (typeof b.due === 'string' && b.due.trim() && !DUE_RE.test(b.due.trim())) {
            throw new RuntimeApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400);
          }
          if (b.threadId !== undefined && typeof b.threadId !== 'string') {
            throw new RuntimeApiError('validation_error', 'task threadId must be a string', 400);
          }
          const caseId = typeof b.caseId === 'string' && b.caseId.trim() ? b.caseId.trim() : undefined;
          requireCaseRef(caseId ?? null);
          const task = store.create({
            title: b.title,
            ...(typeof b.due === 'string' && b.due.trim() ? { due: b.due.trim() } : {}),
            ...(typeof b.threadId === 'string' ? { threadId: b.threadId } : {}),
            ...(caseId ? { caseId } : {}),
            ...(typeof b.source === 'string' && b.source.trim() ? { source: b.source.trim() } : {}),
          });
          audit('task.add', task.id, { title: task.title, caseId: task.caseId });
          syncTodos(task.caseId);
          return task;
        },
      });
      // GET /tasks?status=&limit=&caseId= —— 倒序列表；caseId 在场 = #108
      // caseList 语义（原版缺案返空数组不校验存在性，同款）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.tasks.board/tasks',
        handler: (_req, match) => {
          const caseId = match.query.get('caseId');
          if (caseId !== null && caseId.trim()) {
            const tasks = store.listByCase(caseId.trim());
            return { tasks, count: tasks.length };
          }
          const status = match.query.get('status') ?? undefined;
          if (status && status !== 'queued' && status !== 'done') {
            throw new RuntimeApiError('validation_error', "task status filter must be 'queued' | 'done'", 400);
          }
          const tasks = store.list({
            ...(status ? { status } : {}),
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return { tasks, count: tasks.length };
        },
      });
      // POST /tasks/:id/complete —— 单向推进（借 harness 编排口径）+
      // task.toggle 审计 + 原案 AGENTS.md 同步
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.tasks.board/tasks/:id/complete',
        handler: (_req, match) => {
          requireAuditWired(); // PIT #63：缺能力先于任何业务变更具名拒写
          const res = store.complete(match.params.id ?? '');
          if ('notFound' in res) throw new RuntimeApiError('not_found', `task not found: ${match.params.id}`, 404);
          if ('conflict' in res) throw new RuntimeApiError('conflict', `task already done: ${match.params.id}`, 409);
          audit('task.toggle', res.task.id, { done: true });
          syncTodos(res.task.caseId);
          return res.task;
        },
      });
      // ---- 批6 三条（I-1 模块段尾；台账编号 #110/#111/#112） ----
      // PATCH /tasks/:id —— #110 update（title 必填 / due / caseId ''→null）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.tasks.board/tasks/:id',
        handler: (_req, match, body) => {
          requireAuditWired(); // PIT #63：缺能力先于任何业务变更具名拒写
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'task update needs a JSON body', 400);
          const title = typeof b.title === 'string' ? b.title.trim() : '';
          if (!title) throw new RuntimeApiError('validation_error', '待办标题不能为空', 400);
          const due = typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null;
          if (due && !DUE_RE.test(due)) throw new RuntimeApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400);
          const rawCaseId = typeof b.caseId === 'string' ? b.caseId.trim() : '';
          const caseId = rawCaseId || null;
          requireCaseRef(caseId);
          const prev = store.get(match.params.id ?? '');
          if (!prev) throw new RuntimeApiError('not_found', `task not found: ${match.params.id}`, 404);
          const res = store.update(match.params.id ?? '', { title, due, caseId });
          if ('notFound' in res) throw new RuntimeApiError('not_found', `task not found: ${match.params.id}`, 404);
          audit('task.update', res.task.id, { title, due, caseId });
          // 原版触发序：旧案先同步，换案再同步新案
          if (prev.caseId) syncTodos(prev.caseId);
          if (caseId && caseId !== prev.caseId) syncTodos(caseId);
          return res.task;
        },
      });
      // POST /tasks/:id/due —— #111 setDue
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.tasks.board/tasks/:id/due',
        handler: (_req, match, body) => {
          requireAuditWired(); // PIT #63：缺能力先于任何业务变更具名拒写
          const b = body as Record<string, unknown> | undefined;
          const due = b && typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null;
          if (due && !DUE_RE.test(due)) throw new RuntimeApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400);
          const res = store.setDue(match.params.id ?? '', due);
          if ('notFound' in res) throw new RuntimeApiError('not_found', `task not found: ${match.params.id}`, 404);
          audit('task.due', res.task.id, { due: due ?? '未设置' });
          syncTodos(res.task.caseId);
          return res.task;
        },
      });
      // DELETE /tasks/:id —— #112 remove
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.tasks.board/tasks/:id',
        handler: (_req, match) => {
          requireAuditWired(); // PIT #63：缺能力先于任何业务变更具名拒写
          const res = store.remove(match.params.id ?? '');
          if ('notFound' in res) throw new RuntimeApiError('not_found', `task not found: ${match.params.id}`, 404);
          audit('task.remove', res.removed.id);
          syncTodos(res.removed.caseId);
          return { removed: true, task: res.removed };
        },
      });
    },
  };

  return {
    module,
    store,
    setCaseExists(fn: ((caseId: string) => boolean) | undefined): void {
      caseExists = fn;
    },
    setCaseWorkspace(fn: ((caseId: string) => { dir: string; title: string } | null) | undefined): void {
      caseWorkspace = fn;
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C2 + audit + law-library 之后调用（I-1 追加）。失败即抛。
 * caseExists/caseWorkspace 在 cases 之后经 handle setter 回接（两段式）。 */
export function mountTasksBoardModule(
  router: Router,
  deps: { dbPath: string; auditAppend?: TasksAuditAppend },
): { host: ModuleHost; store: TasksBoardStore; handle: TasksBoardModuleHandle } {
  const services = new ServiceRegistry();
  const handle = createTasksBoardModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `tasks board module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store, handle };
}
