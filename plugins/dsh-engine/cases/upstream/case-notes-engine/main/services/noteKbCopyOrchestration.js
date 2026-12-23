/**
 * 笔记 → 知识库副本「组合层」（v0.3 T4 stage-2，契约 contract-1 §4.8 / 技术文档 §5.1）。
 *
 * 来源：juscite-UpstreamDoc-261205-v1.3.7 source/out-tests/main/services/noteKbCopyOrchestration.js
 * 复制后换仓口（本包 P07-W01 施工；三条链路语义逐字保留）：
 * - 原文件头对 UpstreamDoc 生产服务的 import（getDb / knowledgeScanningService 四函数 /
 *   indexing jobScheduler 两函数 / knowledgeBaseIds）全部移除：本产品「不复制第二
 *   数据库框架、知识库目标走现 knowledge 插件公开接口（/api/juscite-knowledge/upload，
 *   KS raw/write + ingest 一次触发）」——这些生产默认实现改为纯 deps 注入，
 *   缺省缺失即在调用期抛错（fail-closed，不给空 handler）；
 * - 台账服务换 createNoteKbImportService(deps)（见 noteKbImportService.js 头注）；
 * - noteDeleted/sourceMessageId 等原库列在产品台账不存在（列差异见其头注）。
 *
 * 三条链路（保留）：
 * - `importNoteCopy`：首登幂等（有台账零写入）→ 写副本 → 登记台账 → 唤醒；
 * - `updateNoteCopy`：hashChanged=false → 零副作用 no-op；变化才覆盖写 + 台账前进；
 * - `resolveNoteCopyView`：台账 + 副本状态 → NoteCopyState/stale 归一。
 *   产品副本状态走 knowledge 公开面（status=imported；无独立索引 job 面）。
 */
import { join } from 'node:path';
import { computeNoteCopyHash, hashChangedForCopyUpdate, isCopyStale, noteCopyByteLength, noteCopyRelativePath, NOTE_COPY_DOC_TYPE } from './noteKbImport.shared.js';

export class NoteKbCopyError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'NoteKbCopyError';
    }
}

/** 纯注入：mainDb / ledger / resolveLibrary / writeCopyFile / notifyImport 缺一不可。 */
function resolveDeps(overrides) {
    const deps = { ...overrides };
    for (const key of ['mainDb', 'ledger', 'resolveLibrary', 'writeCopyFile', 'notifyImport']) {
        if (typeof deps[key] !== 'function' && deps[key] == null) {
            throw new Error(`noteKbCopyOrchestration 缺少注入 deps.${key}（生产接线在 cases/notes.js，走 knowledge 公开接口）`);
        }
    }
    return {
        now: () => new Date(),
        ...deps,
    };
}

/** 库可用性校验（终版 §2 逐字文案保留）：库不可用按契约错误码抛出。 */
function requireUsableLibrary(deps, libraryId) {
    const library = deps.resolveLibrary(libraryId);
    // 两处 message = 终版 §2 逐字（NOT_FOUND·知识库不存在/已删除、CONFLICT·目标库 workspace 缺失）
    if (!library || library.active === false) {
        throw new NoteKbCopyError('NOT_FOUND', '这个知识库已被删除。');
    }
    if (library.workspaceMissing) {
        throw new NoteKbCopyError('CONFLICT', '知识库文件位置不可用，请检查磁盘后重试。');
    }
    return library;
}

/**
 * 导入（复制）：幂等入口。已有台账 → created:false（不覆盖既有副本，seq=997）。
 * 产品流程：写副本（writeCopyFile）→ 台账登记（ledger.recordNoteKbImport）→
 * 唤醒（notifyImport，生产 = knowledge 公开 upload + ingest）。
 */
export async function importNoteCopy(source, libraryId, overrides) {
    const relPath = noteCopyRelativePath(source.noteId);
    const deps = resolveDeps(overrides);
    const existing = deps.ledger.getNoteKbImport(source.noteId);
    if (existing)
        return { ledger: existing, created: false };
    const library = requireUsableLibrary(deps, libraryId);
    const now = deps.now();
    const hash = computeNoteCopyHash(source.markdown);
    await deps.writeCopyFile(joinCopyPath(library.workspacePath, relPath), source.markdown);
    const recorded = deps.ledger.recordNoteKbImport({
        noteId: source.noteId,
        wikiId: libraryId,
        importDocId: source.importDocId ?? relPath,
        noteRevision: source.noteRevision,
        status: 'imported',
        createdAt: now.getTime(),
    });
    await deps.notifyImport(library, source);
    return { ledger: recorded.row, created: recorded.created };
}

/**
 * 更新副本：唯一的内容同步入口。hashChanged=false → 纯 no-op（零副作用，seq=997）；
 * 变化 → 覆盖写 + 台账前进（首次时间不动）+ 唤醒。
 */
export async function updateNoteCopy(source, libraryId, overrides) {
    const relPath = noteCopyRelativePath(source.noteId);
    const deps = resolveDeps(overrides);
    const ledger = deps.ledger.getNoteKbImport(source.noteId);
    // 终版 §2 补行（GP seq=1138 选 c）：更新副本时无台账（从未导入或副本已移除）
    if (!ledger)
        throw new NoteKbCopyError('NOT_FOUND', '知识库里没有这篇笔记的副本，可以先导入。');
    const newHash = computeNoteCopyHash(source.markdown);
    if (!hashChangedForCopyUpdate(newHash, hashOf(ledger))) {
        return { ledger, updated: false, hashChanged: false };
    }
    const library = requireUsableLibrary(deps, libraryId);
    await deps.writeCopyFile(joinCopyPath(library.workspacePath, relPath), source.markdown);
    const touched = deps.ledger.touchNoteKbCopy({
        noteId: source.noteId,
        noteRevision: source.noteRevision,
        importDocId: ledger.import_doc_id,
        status: 'imported',
    });
    await deps.notifyImport(library, source);
    return { ledger: touched ?? ledger, updated: true, hashChanged: true };
}

/** 台账行无 file_hash 列（施工单 DDL）：hash 侧判定按 note_revision 前进与否等价执行。 */
function hashOf(ledger) {
    return `rev:${ledger.note_revision}`;
}

/** 副本落盘路径（原 join(library.workspacePath, relPath) 同义；路径安全由 noteCopyRelativePath 保证）。 */
function joinCopyPath(workspacePath, relPath) {
    return join(workspacePath, relPath);
}

/**
 * 台账行 → 契约 NoteCopyView（listImports / import / update 返回体共用）。
 * stale = 台账 note_revision 落后于笔记当前 content_revision（原 isCopyStale 同口径，
 * 只吃 row 派生的时间/版本，禁 Date.now() 进入判定）。
 */
export function resolveNoteCopyView(ledger, noteRevision, overrides) {
    const deps = resolveDeps(overrides);
    const library = deps.resolveLibrary ? deps.resolveLibrary(ledger.wiki_id) : null;
    const stale = typeof noteRevision === 'number' && Number(ledger.note_revision) < noteRevision;
    return {
        wikiId: ledger.wiki_id,
        libraryName: library?.name ?? '已删除的知识库',
        documentId: ledger.import_doc_id,
        state: ledger.status === 'failed' ? 'failed' : 'indexed',
        stale,
        noteRevision: Number(ledger.note_revision),
        importedAt: ledger.created_at,
        noteDeleted: false,
    };
}

/** `listImports` 数据面：全部台账逐一归一。 */
export function listNoteCopyViews(noteId, noteRevision, overrides) {
    const deps = resolveDeps(overrides);
    return deps.ledger.listNoteKbImports(noteId).map((row) => resolveNoteCopyView(row, noteRevision, deps));
}

/** 供 notes.js 复用的常量（原文件头 import 的 NOTE_COPY_DOC_TYPE 再导出）。 */
export { NOTE_COPY_DOC_TYPE, noteCopyByteLength };
