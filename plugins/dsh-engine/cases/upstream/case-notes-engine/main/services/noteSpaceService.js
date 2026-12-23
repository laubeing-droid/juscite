/**
 * v0.3 笔记空间服务（T1-c；契约 contract-1 §3/§4）。
 *
 * 来源：juscite-UpstreamDoc-261205-v1.3.7 source/out-tests/main/services/noteSpaceService.js
 * 原样复制后换仓口（本包 P07-W01 施工；其余规则/函数结构/错误语义逐字保留）：
 * - 文件头 Drizzle import（drizzle-orm + ../db/index.js + db/schema + utils/id.js）
 *   换成注入的 db 端口（createNoteSpaceService(deps)，deps.db = node:sqlite
 *   DatabaseSync，即 registry.js CasesRegistryStore.db 同一物理库）；
 * - Drizzle query/transaction 换成 db.prepare(...).all/get/run 与
 *   db.exec('BEGIN IMMEDIATE')/COMMIT/ROLLBACK 短事务；
 * - generateId 换注入 deps.newId（ULID 形状由 notes.js 提供，缺省随机 26 位大写）；
 * - 乐观锁 baseUpdatedAt（秒级）换成施工单指定的 content_revision 整数 CAS：
 *   UPDATE ... WHERE id=? AND content_revision=?，0 行变更 = 409 revision_conflict；
 * - 时间列沿产品库惯例毫秒 epoch（同 registry.js cases 表 Date.now() 口径），
 *   UpstreamDoc 的秒级 timestamp mode 不再使用，toSeconds 仅保留给 FTS 游标编码；
 * - 表列按施工单 DDL 闭集：notes 无 format/source_message_id/sort_order 列
 *   （产品主稿恒 'rich'，迁移行经 legacyTextToJson 转换后同为 rich），
 *   note_links_v2/note_fts/note_kb_imports 同施工单列名。
 *
 * 原口径（保留）：
 * - 写路径唯一入口 contentJson：投影由 noteProjection.shared 在同一事务生成，
 *   出链按投影重建、FTS 同事务维护（R13 单一真源，JSON/投影不漂移）；
 * - 解析作用域 = notebook_id（跨笔记本不解析，断链留痕 raw）；
 * - notebooks.delete：不级联删笔记，`deletedNotes` 恒 0（GX 974 裁决 #1），
 *   有内容时必须给去向。
 */
import { buildNoteLinkRows, resolveLinkTargets } from './noteLinks.shared.js';
import { NoteProjectionError, serializeNoteProjection, legacyTextToJson } from '../../shared/noteProjection.shared.js';
import { NOTE_ERROR, NoteApiError } from './noteApiError.shared.js';
import { buildNoteSearchSnippet, clampNoteLimit, decodeNoteCursor, encodeNoteCursor, prefixSnippet, segmentCjkForFts, buildFtsQuery } from './noteSearch.shared.js';
export const NOTEBOOK_NAME_MAX_CHARS = 50;
export const INBOX_NOTEBOOK_ID = 'nb_inbox';
const CASE_NOTEBOOK_PREFIX = 'nb_';
/* ---------------------------------------------------------------- 校验小件 */
function validateTitle(title) {
    const normalized = (title ?? '').normalize('NFC').trim();
    if (Array.from(normalized).length > 100)
        throw NOTE_ERROR.titleTooLong();
    return normalized;
}
function validateNotebookName(name) {
    const normalized = (name ?? '').normalize('NFC').trim();
    if (normalized.length === 0)
        throw NOTE_ERROR.notebookNameEmpty();
    if (Array.from(normalized).length > NOTEBOOK_NAME_MAX_CHARS)
        throw NOTE_ERROR.notebookNameTooLong();
    return normalized;
}
/**
 * 文件夹重名校验（v0.3.1，GX seq=1319 / GP 文案 v1.2 §2）：
 * 应用层拦截 —— trim 后、大小写不敏感（NFC 归一后再比）；只与用户可见文件夹
 * （kind='custom'）比较，内部默认容器 nb_inbox 不参与；不加唯一索引、不做迁移。
 * 新建与重命名同一规则，重命名按 id 排除自身（改大小写/重复提交同名不报错）。
 */
function assertNotebookNameAvailable(db, name, excludeId) {
    const target = name.normalize('NFC').trim().toLowerCase();
    const clash = db
        .prepare("SELECT id, name FROM notebooks WHERE kind = 'custom'")
        .all()
        .some((row) => row.id !== excludeId && row.name.normalize('NFC').trim().toLowerCase() === target);
    if (clash)
        throw NOTE_ERROR.duplicateName();
}
/* ---------------------------------------------------------------- FTS 维护（同事务） */
function upsertFtsRow(db, row) {
    db.prepare('DELETE FROM note_fts WHERE note_id = ?').run(row.id);
    db.prepare('INSERT INTO note_fts (note_id, title, content) VALUES (?, ?, ?)')
        .run(row.id, segmentCjkForFts(row.title), segmentCjkForFts(row.content));
}
function deleteFtsRow(db, noteId) {
    db.prepare('DELETE FROM note_fts WHERE note_id = ?').run(noteId);
}
/**
 * FTS 覆盖自愈（与 chunk 侧「行数不符即重建」同思路）：
 * 迁移/历史异常都可能留下缺口，检索前校对一次；重建在事务内整表替换。
 */
function ensureFtsCoverage(db) {
    const notesCount = db.prepare('SELECT COUNT(*) AS n FROM notes').get().n;
    const ftsCount = db.prepare('SELECT COUNT(*) AS n FROM note_fts').get().n;
    if (notesCount === ftsCount)
        return;
    db.exec('BEGIN IMMEDIATE');
    try {
        db.prepare('DELETE FROM note_fts').run();
        const rows = db.prepare('SELECT id, notebook_id, title, content FROM notes').all();
        for (const row of rows)
            upsertFtsRow(db, { id: row.id, notebookId: row.notebook_id, title: row.title, content: row.content });
        db.exec('COMMIT');
    }
    catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}
/* ---------------------------------------------------------------- 出链重建（同事务） */
function rebuildOutgoingLinks(db, note, newId, now) {
    db.prepare('DELETE FROM note_links_v2 WHERE source_note_id = ?').run(note.id);
    const candidates = db
        .prepare('SELECT id, title, created_at FROM notes WHERE notebook_id = ? ORDER BY created_at ASC')
        .all(note.notebookId)
        .map((row) => ({ id: row.id, title: row.title, createdAt: new Date(row.created_at) }));
    const rows = buildNoteLinkRows({
        noteId: note.id,
        caseId: note.notebookId,
        format: note.format ?? 'rich',
        content: note.content,
        candidates,
        now,
        newId
    });
    for (const row of rows) {
        const resolved = row.toNoteId !== null && row.toNoteId !== undefined;
        db.prepare("INSERT INTO note_links_v2 (source_note_id, target_raw, target_note_id, status, resolved_at) VALUES (?, ?, ?, ?, ?)")
            .run(row.fromNoteId, row.raw, resolved ? row.toNoteId : null, resolved ? 'ok' : 'broken', resolved ? now.getTime() : null);
    }
}
/**
 * 新建笔记触发既有断链回填（v0.3.1 GX seq=1437 / VC-L-02 / VC-H-07）：
 * 建目标前解析不到的 `[[标题]]` 行，在目标出现后应转正常链接。
 * - 复用 resolveLinkTargets 的同名胜出规则（createdAt 最早、并列 id 小者；ULID 形状按 id）；
 * - 只回填同 notebook 内 `target_note_id IS NULL AND target_raw = 新标题` 的既有行
 *   （作用域经 notes 行 join 保证，跨笔记本不串），
 *   不改源篇 updatedAt、不触碰已解析行；
 * - 同名多篇已存在时，胜出者可能不是新篇（沿用 earliest 规则，不回填到新篇）。
 */
function backfillBrokenLinksByTitle(db, note, now) {
    if (!note.title)
        return;
    const candidates = db
        .prepare('SELECT id, title, created_at FROM notes WHERE notebook_id = ?')
        .all(note.notebookId)
        .map((row) => ({ id: row.id, title: row.title, createdAt: new Date(row.created_at) }));
    const target = resolveLinkTargets([note.title], candidates)[0]?.toNoteId ?? null;
    if (!target)
        return;
    db.prepare(`UPDATE note_links_v2 SET target_note_id = ?, status = 'ok', resolved_at = ?
        WHERE target_note_id IS NULL AND status = 'broken' AND target_raw = ?
          AND source_note_id IN (SELECT id FROM notes WHERE notebook_id = ?)`)
        .run(target, now.getTime(), note.title, note.notebookId);
}
function outgoingOf(db, noteId) {
    const rows = db
        .prepare('SELECT target_raw, target_note_id, status FROM note_links_v2 WHERE source_note_id = ? ORDER BY rowid ASC')
        .all(noteId);
    return rows.map((row) => ({ raw: row.target_raw, toNoteId: row.target_note_id, status: row.status }));
}
function toNoteDto(row, outgoing) {
    return {
        id: row.id,
        notebookId: row.notebook_id,
        title: row.title,
        content: row.content,
        contentJson: row.content_json,
        revision: row.content_revision,
        caseId: row.case_id ?? null,
        baseRevision: row.base_revision ?? null,
        outgoing,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}
/* ---------------------------------------------------------------- notebooks（contract-1 §3） */
export function createNoteSpaceService(deps) {
    const db = deps.db;
    if (!db)
        throw new Error('noteSpaceService 需要注入 db（node:sqlite handle）');
    const newId = deps.newId ?? (() => {
        // 兜底 26 位大写（ULID 形状）；生产由 notes.js 注入真实 ULID
        const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        let out = '';
        for (let i = 0; i < 26; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
        return out;
    });
    const nowMs = deps.now ?? (() => Date.now());
    /** 短事务（原 db.transaction 同语义：BEGIN IMMEDIATE / COMMIT / ROLLBACK）。 */
    const transaction = (write) => {
        db.exec('BEGIN IMMEDIATE');
        try {
            const result = write(db);
            db.exec('COMMIT');
            return result;
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    };
    function listNotebooks() {
        const rows = db
            .prepare('SELECT id, name, kind, case_id AS caseId, created_at AS createdAt, updated_at AS updatedAt FROM notebooks')
            .all();
        // v0.3.1（GX seq=1298）：内部默认容器 `nb_inbox` 只做「无文件夹」笔记的落库兜底，
        // 不是用户文件夹 —— 文件夹列表/选择器一律不返回，保证 UI 零泄漏。
        const visibleRows = rows.filter((row) => row.id !== INBOX_NOTEBOOK_ID);
        const counts = db
            .prepare('SELECT notebook_id AS notebookId, COUNT(*) AS n FROM notes GROUP BY notebook_id')
            .all();
        const countMap = new Map(counts.map((c) => [c.notebookId, Number(c.n)]));
        // 「全部笔记 N」口径（v0.3.1 GX seq=1437）：统计全部笔记，含无文件夹（nb_inbox）行；
        // items[].noteCount 语义不变（仍只算各自可见文件夹）。
        const totalNoteCount = counts.reduce((sum, c) => sum + Number(c.n), 0);
        const groupRank = { inbox: 0, case: 1, custom: 2 };
        const sorted = visibleRows
            .map((row) => ({ ...row, noteCount: countMap.get(row.id) ?? 0 }))
            .sort((a, b) => {
            const byGroup = groupRank[a.kind] - groupRank[b.kind];
            if (byGroup !== 0)
                return byGroup;
            if (a.kind === 'case')
                return a.name.localeCompare(b.name, 'zh-Hans-CN');
            if (a.kind === 'custom') {
                // 施工单 DDL 无 sort_order 列（v0.3 不做拖拽排序）：并列时按 createdAt
                return a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id.localeCompare(b.id);
            }
            return 0;
        });
        const items = sorted.map((row) => ({
            id: row.id,
            name: row.name,
            kind: row.kind,
            caseId: row.caseId ?? null,
            noteCount: row.noteCount,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        }));
        return { items, totalNoteCount };
    }
    function createNotebook(input) {
        const name = validateNotebookName(input.name);
        assertNotebookNameAvailable(db, name);
        const now = nowMs();
        const id = newId();
        db.prepare("INSERT INTO notebooks (id, name, kind, case_id, created_at, updated_at) VALUES (?, ?, 'custom', NULL, ?, ?)")
            .run(id, name, now, now);
        return { id, name, kind: 'custom', caseId: null, noteCount: 0, createdAt: now, updatedAt: now };
    }
    function renameNotebook(input) {
        const row = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(input.id);
        if (!row)
            throw NOTE_ERROR.notebookGone();
        if (row.kind === 'inbox')
            throw NOTE_ERROR.inboxLocked();
        if (row.kind === 'case')
            throw NOTE_ERROR.caseNotebookLocked();
        const name = validateNotebookName(input.name);
        assertNotebookNameAvailable(db, name, row.id);
        const now = nowMs();
        db.prepare('UPDATE notebooks SET name = ?, updated_at = ? WHERE id = ?').run(name, now, row.id);
        return {
            id: row.id,
            name,
            kind: row.kind,
            caseId: row.case_id ?? null,
            noteCount: countNotesIn(row.id),
            createdAt: row.created_at,
            updatedAt: now
        };
    }
    function countNotesIn(notebookId) {
        return db.prepare('SELECT COUNT(*) AS n FROM notes WHERE notebook_id = ?').get(notebookId).n;
    }
    /**
     * 删除笔记本（v0.3.0）：不级联删笔记 —— `deletedNotes` 恒 0（GX 974 裁决 #1），
     * 有内容时必须给去向；转移后 moved 笔记在目标作用域重算出链（解析不到 → 断链留痕）。
     */
    function deleteNotebook(input) {
        const row = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(input.id);
        if (!row)
            throw NOTE_ERROR.notebookGone();
        if (row.kind === 'inbox')
            throw NOTE_ERROR.inboxLocked();
        if (row.kind === 'case')
            throw NOTE_ERROR.caseNotebookLocked();
        const movedCount = countNotesIn(row.id);
        if (movedCount > 0) {
            if (!input.moveToNotebookId)
                throw NOTE_ERROR.deleteNeedsDestination();
            if (input.moveToNotebookId === row.id)
                throw NOTE_ERROR.moveTargetInvalid();
            const dest = db.prepare('SELECT id FROM notebooks WHERE id = ?').get(input.moveToNotebookId);
            if (!dest)
                throw NOTE_ERROR.notebookGone();
        }
        const moved = db.prepare('SELECT id FROM notes WHERE notebook_id = ?').all(row.id);
        transaction((tx) => {
            if (moved.length > 0 && input.moveToNotebookId) {
                tx.prepare('UPDATE notes SET notebook_id = ? WHERE notebook_id = ?').run(input.moveToNotebookId, row.id);
                // FTS 行无 notebook 列：按行重建受影响篇，保证与 notes 一致
                const movedRows = tx.prepare('SELECT id, notebook_id, title, content FROM notes WHERE notebook_id = ?')
                    .all(input.moveToNotebookId);
                for (const noteRow of movedRows)
                    upsertFtsRow(tx, noteRow);
                // 转移笔记逐篇在新作用域重算出链（旧作用域内边随作用域变更自然失效，重建即留痕）
                for (const noteRow of movedRows)
                    rebuildOutgoingLinks(tx, { id: noteRow.id, notebookId: noteRow.notebook_id, title: noteRow.title, content: noteRow.content }, newId, new Date(nowMs()));
            }
            tx.prepare('DELETE FROM note_links_v2 WHERE source_note_id IN (SELECT id FROM notes WHERE notebook_id = ?)').run(row.id);
            // 本本笔记随本删除（原 FK notes.notebook_id ON DELETE CASCADE）；他本指向
            // 本本笔记的入链按原 FK to SET NULL 留痕断链（target_raw 保留）
            tx.prepare("UPDATE note_links_v2 SET target_note_id = NULL, status = 'broken', resolved_at = NULL WHERE target_note_id IN (SELECT id FROM notes WHERE notebook_id = ?)").run(row.id);
            tx.prepare('DELETE FROM notes WHERE notebook_id = ?').run(row.id);
            tx.prepare('DELETE FROM note_fts WHERE note_id NOT IN (SELECT id FROM notes)').run();
            tx.prepare('DELETE FROM notebooks WHERE id = ?').run(row.id);
        });
        return { success: true, movedNotes: moved.length, deletedNotes: 0 };
    }
    /* ---------------------------------------------------------------- notes（contract-1 §4） */
    function listNotes(input) {
        if (input.notebookId) {
            const nb = db.prepare('SELECT id FROM notebooks WHERE id = ?').get(input.notebookId);
            if (!nb)
                throw NOTE_ERROR.notebookGone();
        }
        const limit = clampNoteLimit(input.limit);
        const sortBy = input.sortBy ?? 'updatedAt';
        const sortColumn = sortBy === 'createdAt' ? 'created_at' : 'updated_at';
        const query = (input.query ?? '').normalize('NFC').trim();
        if (query.length > 0)
            ensureFtsCoverage(db);
        const cursor = decodeNoteCursor(input.cursor);
        let rows;
        if (query.length > 0) {
            const ftsMatch = buildFtsQuery(query, { cjkSplit: true });
            const matched = db
                .prepare('SELECT note_id FROM note_fts WHERE note_fts MATCH ?')
                .all(ftsMatch);
            const ids = matched.map((m) => m.note_id);
            if (ids.length === 0)
                return { items: [], nextCursor: null };
            const placeholders = ids.map(() => '?').join(',');
            // FTS 命中行 + 作用域过滤后按 keyset 游标排序（原实现把游标并进 WHERE；
            // 命中集合内存过滤等价，行为一致）
            const candidates = db
                .prepare(`SELECT * FROM notes WHERE id IN (${placeholders}) ${input.notebookId ? 'AND notebook_id = ?' : ''}`)
                .all(...(input.notebookId ? [...ids, input.notebookId] : ids));
            if (cursor) {
                const bound = cursor.sortSeconds * 1000;
                rows = candidates
                    .filter((row) => row[sortColumn] < bound || (row[sortColumn] === bound && row.id < cursor.id))
                    .sort((a, b) => (b[sortColumn] - a[sortColumn]) || (a.id < b.id ? 1 : -1))
                    .slice(0, limit + 1);
            }
            else {
                rows = candidates
                    .sort((a, b) => (b[sortColumn] - a[sortColumn]) || (a.id < b.id ? 1 : -1))
                    .slice(0, limit + 1);
            }
        }
        else {
            rows = cursor
                ? db.prepare(`SELECT * FROM notes ${input.notebookId ? 'WHERE notebook_id = ? AND ' : 'WHERE '}(${sortColumn} < ? OR (${sortColumn} = ? AND id < ?)) ORDER BY ${sortColumn} DESC, id DESC LIMIT ?`)
                    .all(...(input.notebookId ? [input.notebookId] : []), cursor.sortSeconds * 1000, cursor.sortSeconds * 1000, cursor.id, limit + 1)
                : db.prepare(`SELECT * FROM notes ${input.notebookId ? 'WHERE notebook_id = ?' : ''} ORDER BY ${sortColumn} DESC, id DESC LIMIT ?`)
                    .all(...(input.notebookId ? [input.notebookId] : []), limit + 1);
        }
        const page = rows.slice(0, limit);
        const hasMore = rows.length > limit;
        const last = page[page.length - 1];
        return {
            items: page.map((row) => ({
                id: row.id,
                notebookId: row.notebook_id,
                title: row.title,
                snippet: query.length > 0 ? buildNoteSearchSnippet(row.content, query) : prefixSnippet(row.content),
                revision: row.content_revision,
                updatedAt: row.updated_at,
                createdAt: row.created_at
            })),
            nextCursor: hasMore && last ? encodeNoteCursor(Math.floor(last[sortColumn] / 1000), last.id) : null
        };
    }
    function getNote(input) {
        const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(input.id);
        if (!row)
            throw NOTE_ERROR.noteGone();
        return toNoteDto(row, outgoingOf(db, row.id));
    }
    function createNote(input) {
        const nb = db.prepare('SELECT id FROM notebooks WHERE id = ?').get(input.notebookId);
        if (!nb)
            throw NOTE_ERROR.notebookGone();
        const title = validateTitle(input.title);
        const content = projectionFromJson(input.contentJson);
        const now = nowMs();
        const id = newId();
        transaction((tx) => {
            tx.prepare('INSERT INTO notes (id, notebook_id, title, content_json, content, content_revision, case_id, base_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)')
                .run(id, input.notebookId, title, input.contentJson, content, input.caseId ?? null, input.baseRevision ?? null, now, now);
            const row = tx.prepare('SELECT * FROM notes WHERE id = ?').get(id);
            rebuildOutgoingLinks(tx, { id: row.id, notebookId: row.notebook_id, title: row.title, content: row.content }, newId, new Date(now));
            // 新篇出现可能让同作用域的既有断链可解析（VC-L-02：建完该行转正常链接）
            backfillBrokenLinksByTitle(tx, { id: row.id, notebookId: row.notebook_id, title: row.title }, new Date(now));
            upsertFtsRow(tx, row);
        });
        return getNote({ id });
    }
    /** 投影序列化失败 → BAD_REQUEST 直通（原 projectionFromJson 同语义）。 */
    function projectionFromJson(contentJson) {
        try {
            return serializeNoteProjection(contentJson);
        }
        catch (error) {
            if (error instanceof NoteProjectionError) {
                // 序列化器的 message 已是 GP 终版逐字；BAD_REQUEST 直通
                throw new NoteApiError('BAD_REQUEST', error.message);
            }
            throw NOTE_ERROR.contentInvalid();
        }
    }
    function updateNote(input) {
        const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(input.id);
        if (!existing)
            throw NOTE_ERROR.noteGone();
        if (input.title === undefined && input.contentJson === undefined)
            throw NOTE_ERROR.nothingToSave();
        // 乐观锁（施工单：content_revision CAS）：baseRevision 不等于当前版本号 → 409 具名冲突。
        // 冲突方走「覆盖=先取最新 revision 再带新 baseRevision」。
        if (input.baseRevision !== undefined) {
            if (!Number.isSafeInteger(input.baseRevision) || input.baseRevision !== existing.content_revision) {
                const error = NOTE_ERROR.saveConflict();
                error.httpStatus = 409;
                error.conflict = { current: existing.content_revision, submitted: input.baseRevision };
                throw error;
            }
        }
        const title = input.title === undefined ? existing.title : validateTitle(input.title);
        const contentJson = input.contentJson === undefined ? existing.content_json : input.contentJson;
        const content = input.contentJson === undefined ? existing.content : projectionFromJson(input.contentJson);
        const now = nowMs();
        transaction((tx) => {
            // 单条 CAS：0 行变更 = 他手已推进版本号（并发窗口内兜底，与上方预检同语义）
            const changed = tx.prepare('UPDATE notes SET title = ?, content_json = ?, content = ?, content_revision = content_revision + 1, updated_at = ? WHERE id = ? AND content_revision = ?')
                .run(title, contentJson, content, now, existing.id, existing.content_revision);
            if (Number(changed.changes) === 0) {
                const error = NOTE_ERROR.saveConflict();
                error.httpStatus = 409;
                error.conflict = { current: tx.prepare('SELECT content_revision FROM notes WHERE id = ?').get(existing.id).content_revision, submitted: existing.content_revision };
                throw error;
            }
            const row = tx.prepare('SELECT * FROM notes WHERE id = ?').get(existing.id);
            rebuildOutgoingLinks(tx, { id: row.id, notebookId: row.notebook_id, title: row.title, content: row.content }, newId, new Date(now));
            upsertFtsRow(tx, row);
        });
        return getNote({ id: input.id });
    }
    /**
     * 移动笔记（contract-1 §4.5）：目标作用域重算出链；
     * 原作用域指向本篇的已解析入链 → 断链留痕（target_note_id NULL，target_raw 保留）。
     * 同笔记本移动幂等返回（不重算、不刷 updatedAt）。
     */
    function moveNote(input) {
        const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(input.id);
        if (!existing)
            throw NOTE_ERROR.noteGone();
        const dest = db.prepare('SELECT id FROM notebooks WHERE id = ?').get(input.notebookId);
        if (!dest)
            throw NOTE_ERROR.notebookGone();
        if (existing.notebook_id === input.notebookId) {
            return { note: getNote({ id: existing.id }), brokenIncomingLinks: 0 };
        }
        const brokenIncoming = db
            .prepare(`SELECT COUNT(*) AS n FROM note_links_v2
               WHERE status = 'ok' AND target_note_id = ?
                 AND source_note_id IN (SELECT id FROM notes WHERE notebook_id = ?)`)
            .get(existing.id, existing.notebook_id).n;
        transaction((tx) => {
            // 原作用域指向本篇的入链：断链留痕（作用域经 join 保证，他本不受影响）
            tx.prepare(`UPDATE note_links_v2 SET target_note_id = NULL, status = 'broken', resolved_at = NULL
                 WHERE target_note_id = ? AND source_note_id IN (SELECT id FROM notes WHERE notebook_id = ?)`)
                .run(existing.id, existing.notebook_id);
            tx.prepare('UPDATE notes SET notebook_id = ? WHERE id = ?').run(input.notebookId, existing.id);
            const row = tx.prepare('SELECT * FROM notes WHERE id = ?').get(existing.id);
            upsertFtsRow(tx, row);
            // 本笔记出链在新作用域重建（其余笔记的边不动，指向它们的旧边保持原样）
            rebuildOutgoingLinks(tx, { id: row.id, notebookId: row.notebook_id, title: row.title, content: row.content }, newId, new Date(nowMs()));
        });
        return { note: getNote({ id: existing.id }), brokenIncomingLinks: brokenIncoming };
    }
    function deleteNote(input) {
        const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(input.id);
        if (!existing)
            throw NOTE_ERROR.noteGone();
        const removedLinks = db
            .prepare('SELECT COUNT(*) AS n FROM note_links_v2 WHERE source_note_id = ?')
            .get(existing.id).n;
        const brokenIncomingLinks = db
            .prepare("SELECT COUNT(*) AS n FROM note_links_v2 WHERE status = 'ok' AND target_note_id = ?")
            .get(existing.id).n;
        transaction((tx) => {
            // 原FK（from CASCADE / to SET NULL）手工收尾；此处同时回收 FTS
            tx.prepare("UPDATE note_links_v2 SET target_note_id = NULL, status = 'broken', resolved_at = NULL WHERE target_note_id = ? AND source_note_id <> ?")
                .run(existing.id, existing.id);
            deleteFtsRow(tx, existing.id);
            tx.prepare('DELETE FROM note_links_v2 WHERE source_note_id = ?').run(existing.id);
            tx.prepare('DELETE FROM notes WHERE id = ?').run(existing.id);
            // 契约 §4.6（T4 交叉，GX P1-②）：副本不删；产品台账（note_kb_imports）无
            // note_deleted 列（施工单 DDL 闭集），行保留即保溯源——与原「置位不删行」同效。
        });
        return { success: true, removedLinks, brokenIncomingLinks };
    }
    /** 反链：所在笔记本作用域内已解析入链，按来源笔记 updatedAt 倒序（contract-1 §4.7） */
    function listBacklinks(input) {
        const target = db.prepare('SELECT * FROM notes WHERE id = ?').get(input.noteId);
        if (!target)
            return { items: [] };
        const rows = db
            .prepare(`SELECT l.target_raw AS raw, l.source_note_id AS fromNoteId, n.title AS fromTitle, n.notebook_id AS fromNotebookId
                FROM note_links_v2 l
                JOIN notes n ON n.id = l.source_note_id
               WHERE l.status = 'ok' AND l.target_note_id = ? AND n.notebook_id = ?
               ORDER BY n.updated_at DESC`)
            .all(target.id, target.notebook_id);
        return {
            items: rows.map((row) => ({
                noteId: row.fromNoteId,
                noteTitle: row.fromTitle,
                notebookId: row.fromNotebookId,
                raw: row.raw,
                resolved: true
            }))
        };
    }
    /** 兼容读口径（contract-1 §4.9）：v0.2 listByCase → nb_<caseId> 笔记本列表 */
    function listNotesByCaseCompat(caseId) {
        const notebookId = `${CASE_NOTEBOOK_PREFIX}${caseId}`;
        const nb = db.prepare('SELECT id FROM notebooks WHERE id = ?').get(notebookId);
        if (!nb)
            return { items: [] };
        return listNotes({ notebookId });
    }
    /** 旧行升级辅助：段落切分 doc JSON（noteProjection.shared.legacyTextToJson 直通）。 */
    function legacyToJson(text) {
        return legacyTextToJson(text);
    }
    return {
        db,
        listNotebooks, createNotebook, renameNotebook, deleteNotebook,
        listNotes, getNote, createNote, updateNote, moveNote, deleteNote,
        listBacklinks, listNotesByCaseCompat, legacyToJson,
    };
}
