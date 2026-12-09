import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { notebooks } from './notebooks.js';
/**
 * v0.3 笔记重构（T1/0011）：笔记。
 *
 * - `content_json`：Tiptap/ProseMirror doc JSON，规范格式；旧行为 NULL；
 * - `content`：主进程保存事务内由序列化器生成的 Markdown 投影。
 *   双链、FTS、知识库导入一律以投影为准（契约 §4.3/R13）；
 * - `id` 沿用原 `case_notes.id`（26 位 ULID），迁移逐行等值复制；
 * - 随所属笔记本删除而 CASCADE（收件箱不可删，见 notebookService）。
 */
export const notes = sqliteTable('notes', {
    id: text('id').primaryKey(),
    notebookId: text('notebook_id')
        .notNull()
        .references(() => notebooks.id, { onDelete: 'cascade', onUpdate: 'no action' }),
    title: text('title').notNull().default(''),
    format: text('format').notNull().default('rich').$type(),
    contentJson: text('content_json'),
    content: text('content').notNull().default(''),
    sourceMessageId: text('source_message_id'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull()
}, (table) => [
    index('idx_notes_notebook_created').on(table.notebookId, table.createdAt),
    index('idx_notes_updated').on(table.updatedAt)
]);
