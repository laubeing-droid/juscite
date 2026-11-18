/**
 * C3 剩余·甲批 · M03 客户档案（ROADMAP 线C 第三批；port-plan-modular-20261117.md
 * §5.3 M03 + §5.7：➖ **无适配**——五个自有仓均无「客户」概念（律所私域数据），
 * 按 R5 属「1、2 都不行 → 新写」，理由在此写明。
 *
 * 数据面（§5.4.2 第三层）：模块自有 DB <dataDir>/modules/juscite.clients.book.db
 * （client 单表）。与 cases 库（juscite.cases.registry）的引用 = **软引用 +
 * host 装配回调校验，不建跨库外键**（port-plan §5.3 M03 数据边界原文）：
 *   - 正向（cases 侧查名册）：宿主装配把本 store 的 list() 以 clientNames
 *     回调注入 cases 模块（conflict check 名册源）；
 *   - 反向（删客户保护）：宿主装配在 cases mount 之后调 setCaseRefsLookup
 *     把「引用该客户名的案件数」回调回接给本模块（两段式接线，具名）。
 * 删除保护语义（M03 验收探针草案）：删客户时对已有案件引用返回具名
 * conflict 而非级联删（原版 clients:delete 先查 clientCases 同款语义）。
 *
 * 契约四件套：name / Config / inject / apply。无行为变体 → 无 Config。
 * 路由 I-1 前缀 /v1/juscite.clients.book/。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const CLIENTS_MODULE_NAME = 'juscite.clients.book';

export interface ClientRow {
  id: string;
  name: string;
  contact: string | null;
  note: string | null;
  createdAt: number;
  updatedAt: number;
}

interface ClientDbRow {
  id: string;
  name: string;
  contact: string | null;
  note: string | null;
  created_at: number;
  updated_at: number;
}

/** 客户名册（模块自有 DB 的唯一写者）。 */
export class ClientsBookStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS client (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        contact TEXT,
        note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  create(input: { name: string; contact?: string; note?: string }): ClientRow {
    const now = Date.now();
    const id = `client_${randomUUID()}`;
    this.db
      .prepare('INSERT INTO client (id, name, contact, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.name, input.contact ?? null, input.note ?? null, now, now);
    return this.get(id)!;
  }

  get(id: string): ClientRow | undefined {
    const r = this.db.prepare('SELECT * FROM client WHERE id = ?').get(id) as ClientDbRow | undefined;
    return r ? rowToClient(r) : undefined;
  }

  list(opts: { limit?: number } = {}): ClientRow[] {
    const limit = clampLimit(opts.limit);
    const rows = this.db.prepare('SELECT * FROM client ORDER BY created_at DESC, id LIMIT ?').all(limit) as ClientDbRow[];
    return rows.map(rowToClient);
  }

  update(id: string, patch: { name?: string; contact?: string | null; note?: string | null }): ClientRow | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    this.db
      .prepare('UPDATE client SET name = ?, contact = ?, note = ?, updated_at = ? WHERE id = ?')
      .run(patch.name ?? cur.name, patch.contact !== undefined ? patch.contact : cur.contact, patch.note !== undefined ? patch.note : cur.note, Date.now(), id);
    return this.get(id);
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM client WHERE id = ?').run(id);
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM client').get() as { n: number }).n);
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

function rowToClient(r: ClientDbRow): ClientRow {
  return {
    id: r.id,
    name: r.name,
    contact: r.contact,
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

/** 反向删除保护回调：返回按客户名引用该客户的案件 id 列表（cases 库侧软引用）。 */
export type CaseRefsLookup = (clientName: string) => string[];

export interface ClientsBookModuleHandle {
  module: RuntimeModule;
  store: ClientsBookStore;
  /** 宿主装配两段式接线：cases mount 后回接删除保护回调（缺省 = 不保护）。 */
  setCaseRefsLookup(fn: CaseRefsLookup): void;
}

/** 工厂：宿主装配路径（dataDir 属宿主知识）。 */
export function createClientsBookModule(deps: { dbPath: string }): ClientsBookModuleHandle {
  const store = new ClientsBookStore(deps.dbPath);
  let caseRefsLookup: CaseRefsLookup | null = null;

  const module: RuntimeModule = {
    name: CLIENTS_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.clients.book.roster',
        title: 'Client roster (law-firm clients)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });
      // POST /clients —— 建客户（外边界防御：name 必填非空 string）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.clients.book/clients',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name.trim()) {
            throw new RuntimeApiError('validation_error', 'client needs a non-empty string name', 400);
          }
          for (const key of ['contact', 'note'] as const) {
            if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
              throw new RuntimeApiError('validation_error', `client ${key} must be a string`, 400);
            }
          }
          return store.create({
            name: b.name,
            ...(typeof b.contact === 'string' ? { contact: b.contact } : {}),
            ...(typeof b.note === 'string' ? { note: b.note } : {}),
          });
        },
      });
      // GET /clients?limit= —— 倒序列表
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.clients.book/clients',
        handler: (_req, match) => {
          const clients = store.list({
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return { clients, count: clients.length };
        },
      });
      // PATCH /clients/:id —— 改档（name/contact/note 任意子集）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.clients.book/clients/:id',
        handler: (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) {
            throw new RuntimeApiError('validation_error', 'client name must be a non-empty string', 400);
          }
          for (const key of ['contact', 'note'] as const) {
            if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') {
              throw new RuntimeApiError('validation_error', `client ${key} must be a string`, 400);
            }
          }
          const updated = store.update(match.params.id ?? '', {
            ...(typeof b.name === 'string' ? { name: b.name } : {}),
            ...(b.contact !== undefined ? { contact: b.contact === null ? null : String(b.contact) } : {}),
            ...(b.note !== undefined ? { note: b.note === null ? null : String(b.note) } : {}),
          });
          if (!updated) throw new RuntimeApiError('not_found', `client not found: ${match.params.id}`, 404);
          return updated;
        },
      });
      // DELETE /clients/:id —— 删除保护：有案件软引用 → 409 conflict 具名拒绝
      //（不级联删；原版 clients:delete 先查 clientCases 同款语义，M03 验收草案）
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.clients.book/clients/:id',
        handler: (_req, match) => {
          const cur = store.get(match.params.id ?? '');
          if (!cur) throw new RuntimeApiError('not_found', `client not found: ${match.params.id}`, 404);
          const refs = caseRefsLookup?.(cur.name) ?? [];
          if (refs.length > 0) {
            throw new RuntimeApiError('conflict', `client ${cur.name} is referenced by ${refs.length} case(s); delete refused (no cascade)`, 409, { caseIds: refs });
          }
          store.delete(match.params.id ?? '');
          return { deleted: true, id: cur.id };
        },
      });
      // GET /clients/:id/cases —— 该客户的案件软引用列表（经回接回调；未接线 → 空）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.clients.book/clients/:id/cases',
        handler: (_req, match) => {
          const cur = store.get(match.params.id ?? '');
          if (!cur) throw new RuntimeApiError('not_found', `client not found: ${match.params.id}`, 404);
          const caseIds = caseRefsLookup?.(cur.name) ?? [];
          return { clientId: cur.id, clientName: cur.name, caseIds, count: caseIds.length };
        },
      });
    },
  };

  return {
    module,
    store,
    setCaseRefsLookup(fn: CaseRefsLookup): void {
      caseRefsLookup = fn;
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：本批 airplane 之后、cases 之前调用（I-1 追加）。失败即抛。 */
export function mountClientsBookModule(
  router: Router,
  deps: { dbPath: string },
): { host: ModuleHost; store: ClientsBookStore; setCaseRefsLookup(fn: CaseRefsLookup): void } {
  const services = new ServiceRegistry();
  const handle = createClientsBookModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `clients book module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store, setCaseRefsLookup: handle.setCaseRefsLookup };
}
