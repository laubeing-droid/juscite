import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { cases } from './cases.js';
/**
 * v0.3 笔记重构（T1/0011）：笔记本。
 *
 * - `nb_inbox` / `nb_<caseId>` 由 0011 迁移生成，新建本用 ULID（generateId）；
 * - `case_id` 可空并随案件删除 SET NULL —— 案件笔记本降级为「已删除案件的笔记」，
 *   笔记保留（对比 v0.2 `case_notes.case_id` 无外键造成的孤儿笔记债）；
 * - 一案件至多一本（部分唯一索引），v0.3 不做拖拽排序（sort_order 预留给 v0.3.x）。
 */
export const notebooks = sqliteTable('notebooks', {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('custom').$type(),
    caseId: text('case_id').references(() => cases.id, {
        onDelete: 'set null',
        onUpdate: 'no action'
    }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull()
}, (table) => [
    uniqueIndex('idx_notebooks_case')
        .on(table.caseId)
        .where(sql `${table.caseId} IS NOT NULL`),
    index('idx_notebooks_sort').on(table.sortOrder, table.createdAt)
]);
