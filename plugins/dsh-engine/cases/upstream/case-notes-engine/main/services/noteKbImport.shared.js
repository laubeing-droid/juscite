/**
 * 笔记 → 知识库副本（导入=复制，v0.3 T4）的纯判定层。
 *
 * 依据：契约 contract-1 §1/§2/§4.8 + 技术文档 §5.1 + GX seq=923 去重裁决第 2 条。
 * 只做三件事，全部无 IO、无 electron 依赖（node --test 可直测）：
 * 1. `.notes/<noteId>.md` 副本相对路径的构造与识别（写盘与台账登记共用同一构造点）；
 * 2. `DocumentStatus + JobStatus → NoteCopyState` 归一（渲染层不得自行解析状态机）；
 * 3. 「副本是否过期 / 更新是否 no-op」的判定（hashChanged false → no-op）。
 *
 * 身份口径（923）：副本唯一性 = 台账主键 `(noteId, libraryId)`；`fileHash` 只是
 * 过期判据，不是去重键 —— 笔记副本一律不受「用户手选导入」的 size+hash 内容去重，
 * `documentId` 必须指向笔记自己的 `.notes/<noteId>.md` 文档行。
 *
 * 复制改动（P07-W01）：原第 15 行 import { NOTE_COPY_DOCUMENT_TYPE } from
 * './knowledgeImport.shared.js' 未在本包复制清单（UpstreamDoc 主进程知识模块不整包搬），
 * 其唯一引用值为字面 'note'（原文件 knowledgeImport.shared.js:14），按原值内联，
 * 其余逐字不动。
 */
import { createHash } from 'node:crypto';
/** 内联自 UpstreamDoc main/services/knowledgeImport.shared.js:14（原字面值，防断链 import） */
const NOTE_COPY_DOCUMENT_TYPE = 'note';
/** 库根下的点目录：`isExcludedName` 点前缀规则天然对其免疫（scanExclusion，C3/R4 消解） */
export const NOTE_COPY_DIR = '.notes';
/**
 * noteId 的文件名安全形态：ULID 族（字母数字 + `-`/`_`，无点/斜杠/空白）。
 * 副本路径由 noteId 直接拼接，非法形态（含 `..`、分隔符）必须拒绝而不是净化，
 * 否则写盘会越出 `.notes/` 目录。
 */
const NOTE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** 构造库根相对的副本路径（POSIX 分隔符，与 knowledge_documents.source_file_path 登记口径一致） */
export function noteCopyRelativePath(noteId) {
    if (!NOTE_ID_PATTERN.test(noteId)) {
        throw new RangeError(`非法笔记 id，不能构造副本路径：${JSON.stringify(noteId).slice(0, 80)}`);
    }
    return `${NOTE_COPY_DIR}/${noteId}.md`;
}
/** 归一并分隔符后判断是否笔记副本路径（台账交叉校验徽标 / 排除面用，不做信任输入解析） */
export function isNoteCopyRelativePath(relativePath) {
    if (!relativePath)
        return false;
    const segments = relativePath.split(/[\\/]/);
    if (segments.length !== 2 || segments[0] !== NOTE_COPY_DIR)
        return false;
    const fileName = segments[1] ?? '';
    if (!fileName.endsWith('.md'))
        return false;
    return NOTE_ID_PATTERN.test(fileName.slice(0, -3));
}
/** 笔记副本的 document_type（单点复用 v0.2 已落的常量，防两处定义漂移） */
export const NOTE_COPY_DOC_TYPE = NOTE_COPY_DOCUMENT_TYPE;
/**
 * 契约 §1 映射表的逐行实现，判定顺序 = missing → failed → indexing → queued → indexed：
 * - deleted / 无行 / 库缺失 → `missing`
 * - doc failed 或 job failed → `failed`
 * - doc parsing|chunking|indexing|reindexing 或 job running → `indexing`
 *   （indexed + running job = 更新副本触发的重索引进行中，同样归 `indexing`；
 *    job pending 不覆盖 doc 态 —— 契约 §1 映射表逐字口径）
 * - doc pending → `queued`（新导入的第一态，出参 state 从这里开始）
 * - doc indexed|stale → `indexed`（stale 的「不是最新」由 isCopyStale 单独表达）
 */
export function deriveNoteCopyState(input) {
    if (input.libraryMissing || input.docStatus === null || input.docStatus === 'deleted') {
        return 'missing';
    }
    if (input.docStatus === 'failed' || input.jobStatus === 'failed')
        return 'failed';
    if (input.docStatus === 'parsing' ||
        input.docStatus === 'chunking' ||
        input.docStatus === 'indexing' ||
        input.docStatus === 'reindexing' ||
        input.jobStatus === 'running') {
        return 'indexing';
    }
    if (input.docStatus === 'pending')
        return 'queued';
    return 'indexed';
}
/**
 * stale = 「副本比笔记旧」（契约 §2 NoteCopyDto.stale）：
 * doc.status='stale'（更新流程落的状态），或笔记版本晚于台账版本且不在重索引途中。
 * 笔记已删（note_deleted）不在此判断 —— 由 DTO 的 noteDeleted 字段单独表达。
 */
export function isCopyStale(input) {
    if (input.docStatus === 'stale')
        return true;
    if (input.inFlight)
        return false;
    return input.noteUpdatedAtMs > input.ledgerNoteUpdatedAtMs;
}
/**
 * 「更新副本」的 no-op 判据（契约 §4.8）：新投影 hash 与台账 file_hash 一致 →
 * hashChanged=false → 调用方不得写盘、不得建 stale、不得唤醒调度，直接返回现有副本。
 */
export function hashChangedForCopyUpdate(newProjectionHash, ledgerFileHash) {
    return newProjectionHash !== ledgerFileHash;
}
/** 投影内容 SHA-256（副本 hash 唯一计算点：内存字符串直算，不过文件/Worker 池） */
export function computeNoteCopyHash(markdown) {
    return createHash('sha256').update(markdown, 'utf8').digest('hex');
}
/** 副本字节数（UTF-8，写进文档行 file_size，与扫描侧 file 语义一致） */
export function noteCopyByteLength(markdown) {
    return Buffer.byteLength(markdown, 'utf8');
}
