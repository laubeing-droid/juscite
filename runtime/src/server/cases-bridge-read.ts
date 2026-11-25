/**
 * #124 案件域搬迁批1b（主-5 小木作搬迁；登记单规则 4）：cases/clients 过渡件
 * 退役后的**只读桥接缝**——support 诊断表计数（clients/cases 两键）仍需
 * cases/clients 两读面；承接面 = cases DSH 插件（/api/juscite-cases/*），本缝
 * 用 node:sqlite **只读 SELECT 直读插件侧同路径库文件**（零数据迁移、零契约
 * 变更：support-diagnostics 模块装配注入面不动）。
 *
 * 日程待办域搬迁（2026-11-25）：原消费方 tasks-board（setCaseExists/
 * setCaseWorkspace）随 M10 过渡件退役（承接=butler 插件 tasks.js，关联校验/
 * 文件区定位经 data-provider 标准接口包内化）——缝的 caseExists/caseWorkspace
 * 两成员随成只读契约面（无 runtime 消费方，探针仍可直驱）；support 诊断计数
 * 增 tasks 键：node:sqlite 直读 butler 插件侧同路径 tasks 库（零数据迁移、
 * 库文件路径 = 原 runtime 模块路径不变），缝不可用 = 缺键 fail-closed 不冒充 0。
 *
 * 库文件路径 = 原 runtime 模块路径不变：
 *   <dataDir>/modules/juscite.cases.registry.db
 *   <dataDir>/modules/juscite.clients.book.db
 *   <dataDir>/modules/juscite.tasks.board.db   （日程待办域搬迁起；可选项）
 * 插件未挂载/库文件未建 = openBridgeRead 返回 null（或 tasks 句柄缺位）→
 * tableCounts 缺对应键——fail-closed 不冒充。
 *
 * 打包态 node:sqlite 缺口 = 插件池四 storage 包同类既知残项（B1 口径）：
 * 动态 import 失败 → null，不阻 boot。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const CASES_MODULE_NAME = 'juscite.cases.registry';
export const CLIENTS_MODULE_NAME = 'juscite.clients.book';
export const TASKS_MODULE_NAME = 'juscite.tasks.board';

export interface CasesBridgeRead {
  /** 关联案件存在性（原 tasks-board setCaseExists 语义：同步布尔）。 */
  caseExists(caseId: string): boolean;
  /** 案件文件区定位（原 tasks-board setCaseWorkspace 语义：dir = 案件文件区根/<id>）。 */
  caseWorkspace(caseId: string, caseAreaRoot: string): { dir: string; title: string } | null;
  /** support 诊断计数（clients/cases 两键 + tasks 键[日程待办域搬迁起，库在
   * 场才携带]）。 */
  counts(): { clients: number; cases: number; tasks?: number };
  close(): void;
}

/** 打开只读桥接缝；cases/clients 任一库文件缺失或 node:sqlite 不可用 = null
 * （不抛不阻 boot）；tasks 库缺失 = 缝可用但 counts 缺 tasks 键。 */
export function openCasesBridgeRead(dbPaths: { cases: string; clients: string; tasks?: string }): CasesBridgeRead | null {
  if (!existsSync(dbPaths.cases) || !existsSync(dbPaths.clients)) return null;
  let DatabaseSync: any;
  try {
    // 动态 require 语义的同步加载：node:sqlite 为内置模块，进程内恒可解析；
    // 打包态（Electron node 20.19 无此内置）→ 具名失败归 null。
    DatabaseSync = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process
      ?.getBuiltinModule?.('node:sqlite') as { DatabaseSync?: unknown } | undefined;
    if (!DatabaseSync || typeof (DatabaseSync as { DatabaseSync?: unknown }).DatabaseSync !== 'function') {
      DatabaseSync = null;
    }
  } catch {
    return null;
  }
  if (!DatabaseSync) return null;
  try {
    const casesDb = new (DatabaseSync as { DatabaseSync: new (path: string) => any }).DatabaseSync(dbPaths.cases);
    const clientsDb = new (DatabaseSync as { DatabaseSync: new (path: string) => any }).DatabaseSync(dbPaths.clients);
    // tasks 库句柄懒开且逐调用重试：support 装配早于插件挂载（mountFromManifest
    // 异步后到），库文件由 butler 插件首次挂载建立——缝早开时若把「文件未建」
    // 定格，tasks 键永不出现；逐调用重试打开后持有复用（casesBridge 缝懒开
    // 同款口径）。
    let tasksDb: any = null;
    const tasksDbNow = (): any => {
      if (tasksDb || !dbPaths.tasks || !existsSync(dbPaths.tasks)) return tasksDb;
      try {
        tasksDb = new (DatabaseSync as { DatabaseSync: new (path: string) => any }).DatabaseSync(dbPaths.tasks);
      } catch {
        tasksDb = null;
      }
      return tasksDb;
    };
    return {
      caseExists(caseId: string): boolean {
        try {
          return !!casesDb.prepare('SELECT 1 FROM cases WHERE id = ?').get(caseId);
        } catch {
          return false;
        }
      },
      caseWorkspace(caseId: string, caseAreaRoot: string): { dir: string; title: string } | null {
        try {
          const r = casesDb.prepare('SELECT title FROM cases WHERE id = ?').get(caseId) as { title?: string } | undefined;
          if (!r) return null;
          return { dir: join(caseAreaRoot, caseId), title: r.title ?? '未命名案件' };
        } catch {
          return null;
        }
      },
      counts(): { clients: number; cases: number; tasks?: number } {
        try {
          const base = {
            clients: Number((clientsDb.prepare('SELECT COUNT(*) AS n FROM client').get() as { n: number }).n),
            cases: Number((casesDb.prepare('SELECT COUNT(*) AS n FROM cases').get() as { n: number }).n),
          };
          try {
            const t = tasksDbNow();
            if (t) {
              return { ...base, tasks: Number((t.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n) };
            }
          } catch { /* tasks 缺表 = 缺键，不冒充 0 */ }
          return base;
        } catch {
          return { clients: 0, cases: 0 };
        }
      },
      close(): void {
        try { casesDb.close(); } catch { /* disposable */ }
        try { clientsDb.close(); } catch { /* disposable */ }
        try { tasksDb?.close(); } catch { /* disposable */ }
      },
    };
  } catch {
    return null;
  }
}
