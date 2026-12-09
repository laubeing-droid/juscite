import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { notes } from './notes.js';
/**
 * v0.3 双链边表（0011，技术文档 §3.1/§3.2）。
 *
 * 命名 `_v2` 而非复用 `note_links`：0011 全程 add-only，旧表不动、旧版本可回滚读；
 * 确认无回滚需求后下个版本再决定是否 drop 旧表。
 *
 * 语义与 v0.2 完全保真（noteLinks.shared 解析规则零改动）：
 * - `from_note_id` 随源笔记删除 CASCADE；
 * - `to_note_id` 目标删除后保留断链留痕（SET NULL，raw 供 UI 显示「断链：[[raw]]」）；
 * - 作用域列由 `case_id` 换成 `notebook_id`（迁移后一案件=一笔记本，解析边界等价）；
 * - 跨笔记本双链 v0.3 不做：`[[目标]]` 只在本笔记本作用域解析，解析不到即断链。
 */
export const noteLinksV2 = sqliteTable('note_links_v2', {
    id: text('id').primaryKey(),
    notebookId: text('notebook_id').notNull(),
    fromNoteId: text('from_note_id')
        .notNull()
        .references(() => notes.id, { onDelete: 'cascade', onUpdate: 'no action' }),
    toNoteId: text('to_note_id').references(() => notes.id, {
        onDelete: 'set null',
        onUpdate: 'no action'
    }),
    raw: text('raw').notNull(),
    orderIndex: integer('order_index').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull()
}, (table) => [
    index('idx_note_links_v2_scope_to').on(table.notebookId, table.toNoteId),
    index('idx_note_links_v2_from').on(table.fromNoteId)
]);
