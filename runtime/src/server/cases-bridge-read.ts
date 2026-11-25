/**
 * #124 案件域搬迁批1b（主-5 小木作搬迁；登记单规则 4）：cases/clients 过渡件
 * 退役后的**只读桥接缝**——tasks-board 关联案件校验（setCaseExists）与案件文件
 * 区定位（setCaseWorkspace）、support 诊断表计数（clients/cases 两键）仍需
 * cases/clients 两读面；承接面 = cases DSH 插件（/api/juscite-cases/*），本缝
 * 用 node:sqlite **只读 SELECT 直读插件侧同路径库文件**（零数据迁移、零契约
 * 变更：tasks-board/support-diagnostics 两模块装配注入面不动）。
 *
 * 库文件路径 = 原 runtime 模块路径不变：
 *   <dataDir>/modules/juscite.cases.registry.db
 *   <dataDir>/modules/juscite.clients.book.db
 * 插件未挂载/库文件未建 = openBridgeRead 返回 null → 调用侧 setCaseExists/
 * setCaseWorkspace 注入 undefined（tasks-board 既有 503 capability_unavailable
 * 诚实语义）、tableCounts 缺两键——fail-closed 不冒充。
 *
 * 打包态 node:sqlite 缺口 = 插件池四 storage 包同类既知残项（B1 口径）：
 * 动态 import 失败 → null，不阻 boot。
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const CASES_MODULE_NAME = 'juscite.cases.registry';
export const CLIENTS_MODULE_NAME = 'juscite.clients.book';

export interface CasesBridgeRead {
  /** 关联案件存在性（tasks-board setCaseExists 语义：同步布尔）。 */
  caseExists(caseId: string): boolean;
  /** 案件文件区定位（tasks-board setCaseWorkspace 语义：dir = 案件文件区根/<id>）。 */
  caseWorkspace(caseId: string, caseAreaRoot: string): { dir: string; title: string } | null;
  /** support 诊断计数（clients/cases 两键）。 */
  counts(): { clients: number; cases: number };
  close(): void;
}

/** 打开只读桥接缝；任一库文件缺失或 node:sqlite 不可用 = null（不抛不阻 boot）。 */
export function openCasesBridgeRead(dbPaths: { cases: string; clients: string }): CasesBridgeRead | null {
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
      counts(): { clients: number; cases: number } {
        try {
          return {
            clients: Number((clientsDb.prepare('SELECT COUNT(*) AS n FROM client').get() as { n: number }).n),
            cases: Number((casesDb.prepare('SELECT COUNT(*) AS n FROM cases').get() as { n: number }).n),
          };
        } catch {
          return { clients: 0, cases: 0 };
        }
      },
      close(): void {
        try { casesDb.close(); } catch { /* disposable */ }
        try { clientsDb.close(); } catch { /* disposable */ }
      },
    };
  } catch {
    return null;
  }
}
