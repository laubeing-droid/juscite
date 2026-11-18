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
 * 交集（不写 store.db）。
 *
 * 契约四件套：name / Config / inject / apply。无行为变体 → 无 Config。
 * 路由 I-1 前缀 /v1/juscite.tasks.board/。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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
  createdAt: number;
  updatedAt: number;
}

interface TaskDbRow {
  id: string;
  title: string;
  status: string;
  due: string | null;
  thread_id: string | null;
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
  }

  create(input: { title: string; due?: string; threadId?: string }): TaskRow {
    const now = Date.now();
    const id = `task_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO tasks (id, title, status, due, thread_id, created_at, updated_at)
         VALUES (?, ?, 'queued', ?, ?, ?, ?)`,
      )
      .run(id, input.title, input.due ?? null, input.threadId ?? null, now, now);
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

  /** 单向推进 queued → done（借 harness run 编排口径）。done 再裁决 → 409；
   * unknown → 404。返回 {task} 或具名错误码。 */
  complete(id: string): { task: TaskRow } | { conflict: true } | { notFound: true } {
    const cur = this.get(id);
    if (!cur) return { notFound: true };
    if (cur.status === 'done') return { conflict: true };
    this.db.prepare(`UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?`).run(Date.now(), id);
    return { task: this.get(id)! };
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
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface TasksBoardModuleHandle {
  module: RuntimeModule;
  store: TasksBoardStore;
}

/** 工厂：宿主装配路径（dataDir 属宿主知识）。 */
export function createTasksBoardModule(deps: { dbPath: string }): TasksBoardModuleHandle {
  const store = new TasksBoardStore(deps.dbPath);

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
      // POST /tasks —— 建待办（外边界防御：title 必填非空 string）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.tasks.board/tasks',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'task needs a non-empty string title', 400);
          }
          if (b.due !== undefined && b.due !== null && typeof b.due !== 'string') {
            throw new RuntimeApiError('validation_error', 'task due must be a string (ISO date)', 400);
          }
          if (b.threadId !== undefined && typeof b.threadId !== 'string') {
            throw new RuntimeApiError('validation_error', 'task threadId must be a string', 400);
          }
          return store.create({
            title: b.title,
            ...(typeof b.due === 'string' ? { due: b.due } : {}),
            ...(typeof b.threadId === 'string' ? { threadId: b.threadId } : {}),
          });
        },
      });
      // GET /tasks?status=&limit= —— 倒序列表
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.tasks.board/tasks',
        handler: (_req, match) => {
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
      // POST /tasks/:id/complete —— 单向推进（借 harness 编排口径）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.tasks.board/tasks/:id/complete',
        handler: (_req, match) => {
          const res = store.complete(match.params.id ?? '');
          if ('notFound' in res) throw new RuntimeApiError('not_found', `task not found: ${match.params.id}`, 404);
          if ('conflict' in res) throw new RuntimeApiError('conflict', `task already done: ${match.params.id}`, 409);
          return res.task;
        },
      });
    },
  };

  return { module, store };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C2 + audit + law-library 之后调用（I-1 追加）。失败即抛。 */
export function mountTasksBoardModule(
  router: Router,
  deps: { dbPath: string },
): { host: ModuleHost; store: TasksBoardStore } {
  const services = new ServiceRegistry();
  const handle = createTasksBoardModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `tasks board module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store };
}
