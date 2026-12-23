import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';
/**
 * 笔记 → 知识库副本的来源台账（v0.3 T4，技术文档 §5.1 / 契约 contract-1 §4.8）。
 *
 * 身份口径（GX seq=923 裁决第 2 条）：副本唯一性由主键 `(note_id, library_id)` 决定，
 * 内容 hash 去重不适用于笔记副本路径 —— `file_hash` 只是「副本是否过期」的辅助判据，
 * 不是去重键。`document_id` 必须指向笔记自己的 `.notes/<noteId>.md` 文档行，
 * 不得冒领库里同内容的用户手选文档。
 *
 * 主库表（跨库视图 `listImports` 单查询即得）；副本文件与文档行在各库工作区库内。
 * 时间列沿用主库惯例 timestamp mode —— **unix 秒**（与 drizzle `{ mode: 'timestamp' }`
 * 及知识文档 §5.1「notes.updated_at，秒」同源），亚秒在存取时被截断，比较恒为秒粒度。
 */
export const noteKbImports = sqliteTable('note_kb_imports', {
    noteId: text('note_id').notNull(),
    libraryId: text('library_id').notNull(),
    documentId: text('document_id').notNull(),
    /** 导入/更新时 Markdown 投影内容的 SHA-256 */
    fileHash: text('file_hash').notNull(),
    /** 导入/更新时的笔记版本时间戳（notes.updated_at） */
    noteUpdatedAt: integer('note_updated_at', { mode: 'timestamp' }).notNull(),
    importedAt: integer('imported_at', { mode: 'timestamp' }).notNull(),
    /**
     * 最近一次台账登记/副本刷新时刻（GX seq=997 裁决一）：
     * `imported_at` 恒等于首次导入时间、永不再刷新；「更新副本」只前进本列。
     * 存量行为 0013 迁移回填的 imported_at 值。
     */
    lastRecordedAt: integer('last_recorded_at', { mode: 'timestamp' }).notNull().default(sql `0`),
    /** 笔记已删除但副本保留（1）；台账行不物理删除，保留溯源 */
    noteDeleted: integer('note_deleted').notNull().default(0)
}, (table) => [
    // 技术文档 §5.1 DDL：(note_id, library_id) 复合主键 = 副本身份（幂等 upsert 的靶点）
    primaryKey({ columns: [table.noteId, table.libraryId] })
]);
