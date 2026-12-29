/**
 * #124 cases/clients/tasks 只读桥接缝：node:sqlite 只读直读插件侧同路径库文件，
 * 为 support 诊断计数与只读查询提供 fail-closed 句柄。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const CASES_MODULE_NAME = 'juscite.cases.registry';
export const CLIENTS_MODULE_NAME = 'juscite.clients.book';
export const TASKS_MODULE_NAME = 'juscite.tasks.board';

export interface CasesBridgeRead {
  caseExists(caseId: string): boolean;
  caseWorkspace(caseId: string, caseAreaRoot: string): { dir: string; title: string } | null;
  counts(): { clients: number; cases: number; tasks?: number };
  close(): void;
}

type SqliteCtor = new (path: string) => any;

function loadBuiltinDatabaseSync(): SqliteCtor | null {
  try {
    const mod = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process
      ?.getBuiltinModule?.('node:sqlite') as { DatabaseSync?: unknown } | undefined;
    return typeof mod?.DatabaseSync === 'function' ? (mod.DatabaseSync as SqliteCtor) : null;
  } catch {
    return null;
  }
}

function openReadOnlySqlite(DatabaseSync: SqliteCtor, path: string): any {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA query_only = ON');
  } catch { /* fallback to default pragmas if unsupported */ }
  return db;
}

export function openCasesBridgeRead(dbPaths: { cases: string; clients: string; tasks?: string }): CasesBridgeRead | null {
  if (!existsSync(dbPaths.cases) || !existsSync(dbPaths.clients)) return null;
  const DatabaseSync = loadBuiltinDatabaseSync();
  if (!DatabaseSync) return null;
  try {
    const casesDb = openReadOnlySqlite(DatabaseSync, dbPaths.cases);
    const clientsDb = openReadOnlySqlite(DatabaseSync, dbPaths.clients);
    let tasksDb: any = null;
    const tasksDbNow = (): any => {
      if (tasksDb || !dbPaths.tasks || !existsSync(dbPaths.tasks)) return tasksDb;
      try { tasksDb = openReadOnlySqlite(DatabaseSync, dbPaths.tasks); } catch { tasksDb = null; }
      return tasksDb;
    };
    return {
      caseExists(caseId: string): boolean {
        try { return !!casesDb.prepare('SELECT 1 FROM cases WHERE id = ?').get(caseId); } catch { return false; }
      },
      caseWorkspace(caseId: string, caseAreaRoot: string): { dir: string; title: string } | null {
        try {
          const r = casesDb.prepare('SELECT title FROM cases WHERE id = ?').get(caseId) as { title?: string } | undefined;
          return r ? { dir: join(caseAreaRoot, caseId), title: r.title ?? '未命名案件' } : null;
        } catch { return null; }
      },
      counts(): { clients: number; cases: number; tasks?: number } {
        try {
          const base = {
            clients: Number((clientsDb.prepare('SELECT COUNT(*) AS n FROM client').get() as { n: number }).n),
            cases: Number((casesDb.prepare('SELECT COUNT(*) AS n FROM cases').get() as { n: number }).n),
          };
          try {
            const t = tasksDbNow();
            if (t) return { ...base, tasks: Number((t.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n) };
          } catch { /* tasks 缺表 = 缺键，不冒充 0 */ }
          return base;
        } catch { return { clients: 0, cases: 0 }; }
      },
      close(): void {
        for (const db of [casesDb, clientsDb, tasksDb]) { try { db?.close(); } catch { /* disposable */ } }
      },
    };
  } catch {
    return null;
  }
}
