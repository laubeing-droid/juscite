/**
 * 笔记 → 知识库副本「来源台账」服务层（v0.3 T4，主库 `note_kb_imports`）。
 *
 * 来源：juscite-UpstreamDoc-261205-v1.3.7 source/out-tests/main/services/noteKbImportService.js
 * 复制后换仓口（本包 P07-W01 施工；规则/函数结构逐字保留）：
 * - Drizzle 仓口换成注入的 db 端口（createNoteKbImportService(deps)，deps.db =
 *   node:sqlite handle = registry.js CasesRegistryStore.db 同库）；
 * - 台账列按施工单 DDL：note_kb_imports(id, note_id, note_revision, wiki_id,
 *   import_doc_id, status, error, created_at)——UpstreamDoc 的 (note_id, library_id)
 *   复合主键换成 note_id 主键 + wiki_id 列（产品目标库 = knowledge 现接口的
 *   wiki，副本身份 = 一篇笔记一条台账）；file_hash/note_updated_at/imported_at/
 *   note_deleted 列不建（副本身份/新鲜度由 note_revision 对 notes.content_revision
 *   判定：台账 revision < 当前 revision = 旧副本版本落后）。
 *
 * 原口径（保留）：
 * - 同一篇笔记重复导入零写入/幂等更新（created:false → 改走 touch）；
 * - 删笔记不删台账行（副本与溯源保留）。
 */

export function createNoteKbImportService(deps) {
    const db = deps.db;
    if (!db) throw new Error('noteKbImportService 需要注入 db（node:sqlite handle）');
    const newId = deps.newId ?? (() => {
        const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        let out = '';
        for (let i = 0; i < 26; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
        return out;
    });

    /** 首次导入登记台账：note_id 已存在则零写入返回 created:false（幂等，原契约 §4.8）。 */
    function recordNoteKbImport(input) {
        const existing = getNoteKbImport(input.noteId);
        if (existing) return { row: existing, created: false };
        const id = newId();
        db.prepare(`INSERT INTO note_kb_imports (id, note_id, note_revision, wiki_id, import_doc_id, status, error, created_at)
            VALUES (?, ?, ?, ?, ?, ?, '', ?)`)
            .run(id, input.noteId, input.noteRevision, input.wikiId, input.importDocId, input.status ?? 'imported', input.createdAt ?? Date.now());
        return { row: getNoteKbImportOrThrow(input.noteId), created: true };
    }

    /** 「更新副本」后台账刷新：只前进 note_revision（首次时间经 created_at 保留，原 seq=997 同语义）。 */
    function touchNoteKbCopy(input) {
        const updated = db.prepare('UPDATE note_kb_imports SET note_revision = ?, import_doc_id = ?, status = ?, error = ? WHERE note_id = ?')
            .run(input.noteRevision, input.importDocId ?? null, input.status ?? 'imported', input.error ?? '', input.noteId);
        if (Number(updated.changes) === 0) return null;
        return getNoteKbImport(input.noteId);
    }

    function getNoteKbImport(noteId) {
        const row = db.prepare('SELECT * FROM note_kb_imports WHERE note_id = ?').get(noteId);
        return row ?? null;
    }

    /** 按文档行反查台账（「删除副本三件套」用）。 */
    function findNoteKbImportByDocumentId(documentId) {
        const row = db.prepare('SELECT * FROM note_kb_imports WHERE import_doc_id = ?').get(documentId);
        return row ?? null;
    }

    function getNoteKbImportOrThrow(noteId) {
        const row = getNoteKbImport(noteId);
        if (!row) throw new Error(`note_kb_imports upsert 后读不到行：${noteId}`);
        return row;
    }

    /** 某笔记的全部副本台账（`listImports` 的数据面）：按导入时间升序。 */
    function listNoteKbImports(noteId) {
        return db.prepare('SELECT * FROM note_kb_imports WHERE note_id = ? ORDER BY created_at ASC').all(noteId);
    }

    /** 删除笔记时调用（契约 §4.6：副本不删）：台账行保留溯源（产品无 note_deleted 列，保留行即同效）。 */
    function markNoteKbImportsNoteDeleted(noteId) {
        return Number(db.prepare('SELECT COUNT(*) AS n FROM note_kb_imports WHERE note_id = ?').get(noteId).n);
    }

    /** 删除副本（UI 主动移除）时调用：删台账行本体（副本文件删除由 knowledge 侧既有删除路径处理）。 */
    function removeNoteKbImport(noteId) {
        return Number(db.prepare('DELETE FROM note_kb_imports WHERE note_id = ?').run(noteId).changes) > 0;
    }

    return {
        db, recordNoteKbImport, touchNoteKbCopy, getNoteKbImport,
        findNoteKbImportByDocumentId, listNoteKbImports,
        markNoteKbImportsNoteDeleted, removeNoteKbImport,
    };
}
