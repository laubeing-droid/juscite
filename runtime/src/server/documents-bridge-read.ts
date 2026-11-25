/**
 * 文书域搬迁（主-5 小木作搬迁；登记单规则 4；#124 案件域先例同款）：documents
 * 过渡件（juscite.documents.shelf，M04）退役后的**只读桥接缝**——redaction
 * （M06 anonymizer）document:start 的文书内容读取钩子（两段式回接
 * setDocumentContent）仍需文书读面；承接面 = docs DSH 插件
 * （/api/juscite-docs/shelf/*），本缝用 node:sqlite **只读 SELECT 直读插件侧
 * 同路径库文件**（零数据迁移、零契约变更：redaction 模块装配注入面不动）。
 *
 * 库文件路径 = 原 runtime 模块路径不变：
 *   <dataDir>/modules/juscite.documents.shelf.db
 * 回收站文书拒返（deleted_at IS NULL）与原 store.get() 缺省口径一致。
 * 插件未挂载/库文件未建 = openDocumentsBridgeRead 返回 null → 调用侧
 * setDocumentContent 注入恒 null（redaction #67 既有「查无此件」404 语义）——
 * fail-closed 不冒充。
 *
 * 打包态 node:sqlite 缺口 = cases-bridge-read.ts 同类既知残项（B1 口径）：
 * 动态 import 失败 → null，不阻 boot。
 */
import { existsSync } from 'node:fs';

export const DOCUMENTS_MODULE_NAME = 'juscite.documents.shelf';

export interface DocumentBridgeRow {
  title: string;
  content: string;
  caseId: string | null;
}

export interface DocumentsBridgeRead {
  /** 文书内容读取（redaction setDocumentContent 语义；回收站文书拒返）。 */
  documentContent(documentId: string): DocumentBridgeRow | null;
  close(): void;
}

/** 打开只读桥接缝；库文件缺失或 node:sqlite 不可用 = null（不抛不阻 boot）。 */
export function openDocumentsBridgeRead(dbPath: string): DocumentsBridgeRead | null {
  if (!existsSync(dbPath)) return null;
  let DatabaseSync: any;
  try {
    // 打包态（Electron node 20.19 无此内置）→ 具名失败归 null（不阻 boot）。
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
    const db = new (DatabaseSync as { DatabaseSync: new (path: string) => any }).DatabaseSync(dbPath);
    return {
      documentContent(documentId: string): DocumentBridgeRow | null {
        try {
          const r = db.prepare('SELECT title, content, case_id FROM document WHERE id = ? AND deleted_at IS NULL').get(documentId) as
            | { title?: string; content?: string; case_id?: string | null }
            | undefined;
          if (!r) return null;
          return { title: r.title ?? '', content: r.content ?? '', caseId: r.case_id ?? null };
        } catch {
          return null;
        }
      },
      close(): void {
        try { db.close(); } catch { /* disposable */ }
      },
    };
  } catch {
    return null;
  }
}
