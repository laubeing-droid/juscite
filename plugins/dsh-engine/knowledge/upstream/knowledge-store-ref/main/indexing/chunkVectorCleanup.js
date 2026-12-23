/**
 * Chunk 版本切换时的向量一致性收尾。
 *
 * 重索引走 staged 版本流程：新版本 chunk 用新 chunkId 写入 LanceDB，成功后
 * activate 只删 SQLite 里的旧版本行；batchUpsert 又只按「新」chunkId 删旧行，
 * 触不到上一版的 id，于是每轮重索引都会在 LanceDB 留下与旧版本等量的孤儿行。
 *
 * 因此「删除 chunk 版本」必须与其向量删除成对出现；另有 pruneOrphanVectors
 * 作为兜底，回收历史上已经产生的孤儿行。
 *
 * 两侧写入/删除顺序约定（pruneOrphanVectors 的正确性依赖它）：
 *   写入 = SQLite 先落行 → 再 upsert 向量
 *   删除 = 先删向量 → 再删 SQLite 行
 * 因此快照读取顺序必须反过来（先读 LanceDB、后读 SQLite），见该函数内注释。
 */
import { createLanceDBAdapter } from '../vectorStore/lancedb.js';
import { getCase } from '../services/caseService.js';
import { getDocumentChunks } from '../services/chunkingService.js';
import { getKnowledgeDbForCaseId } from '../services/knowledgeWorkspaceDb.js';
import { knowledgeChunks } from '../db/schema/index.js';
/** 单次 delete 表达式的 chunkId 数量上限，避免拼出超长 WHERE */
const DELETE_BATCH_SIZE = 200;
/** 取某文档某索引版本下的全部 chunkId（chunkId 即 LanceDB 主键） */
export function listChunkIdsOfVersion(documentId, indexVersion, caseId) {
    return getDocumentChunks(documentId, indexVersion, caseId).map((chunk) => chunk.id);
}
/**
 * 按 chunkId 批量删除向量行。
 * LanceDB 不可用只记日志：索引结果已落 SQLite，孤儿留给兜底回收，不阻断主流程。
 */
export async function pruneChunkVectors(caseId, chunkIds) {
    if (chunkIds.length === 0)
        return 0;
    const caseRecord = getCase(caseId);
    if (!caseRecord?.workspacePath) {
        console.warn('[chunkVectorCleanup] 无法获取工作区路径，跳过向量清理', {
            caseId,
            chunkCount: chunkIds.length
        });
        return 0;
    }
    const adapter = createLanceDBAdapter();
    let deleted = 0;
    try {
        await adapter.initialize(caseId, caseRecord.workspacePath);
        for (let offset = 0; offset < chunkIds.length; offset += DELETE_BATCH_SIZE) {
            const batch = chunkIds.slice(offset, offset + DELETE_BATCH_SIZE);
            await adapter.deleteByChunkIds(batch);
            deleted += batch.length;
        }
        console.info('[chunkVectorCleanup] 已清理版本向量', {
            caseId,
            deleted
        });
    }
    catch (error) {
        console.warn('[chunkVectorCleanup] 向量清理失败（由孤儿回收兜底）', {
            caseId,
            chunkCount: chunkIds.length,
            error: error instanceof Error ? error.message : String(error)
        });
        return 0;
    }
    return deleted;
}
/**
 * 删除某文档某版本的 chunk 之前调用：先把该版本的向量清掉。
 * 顺序固定为「先向量、后 SQLite」——SQLite 行一旦删除就再也查不到这些 chunkId。
 */
export async function pruneDocumentVersionVectors(documentId, indexVersion, caseId) {
    return pruneChunkVectors(caseId, listChunkIdsOfVersion(documentId, indexVersion, caseId));
}
/**
 * 兜底回收：删除 LanceDB 中已不在 SQLite chunk 表里的向量行。
 *
 * 存活集合包含所有索引版本（含 staged），因此不会误删正在写入的新版本：
 * staged chunk 先落 SQLite 再写向量，任何已写入的向量都必然能在 SQLite 找到对应行。
 * 存活集合为空时直接跳过——那是工作区库读错或案件被清空的信号，宁可不清也不能清空。
 */
export async function pruneOrphanVectors(caseId, options = {}) {
    const empty = { scannedRows: 0, liveChunks: 0, orphans: 0, deleted: 0 };
    const caseRecord = getCase(caseId);
    if (!caseRecord?.workspacePath) {
        console.warn('[chunkVectorCleanup] 无法获取工作区路径，跳过孤儿回收', { caseId });
        return empty;
    }
    const adapter = createLanceDBAdapter();
    try {
        await adapter.initialize(caseId, caseRecord.workspacePath);
        const storedIds = await adapter.listChunkIds();
        const scannedRows = storedIds.length;
        // 读取顺序必须与写入/删除顺序相反：先读 LanceDB、后读 SQLite。
        // 反序时差集只会命中「已合法删除」的行——向量先被删掉，这里再删一次是 no-op；
        // 若先读 SQLite（正序），快照之后才落库的 staged 行会出现在 storedIds 却不在
        // liveIds 里，刚 upsert 的新版本向量会被当成孤儿误删，检索静默漏召回。
        const db = getKnowledgeDbForCaseId(caseId);
        const liveIds = new Set(db
            .select({ id: knowledgeChunks.id })
            .from(knowledgeChunks)
            .all()
            .map((row) => row.id));
        if (liveIds.size === 0) {
            if (scannedRows > 0) {
                console.warn('[chunkVectorCleanup] SQLite 无存活 chunk，跳过孤儿回收', {
                    caseId,
                    scannedRows
                });
            }
            return { scannedRows, liveChunks: 0, orphans: 0, deleted: 0 };
        }
        const orphans = storedIds.filter((id) => !liveIds.has(id));
        if (orphans.length === 0) {
            console.info('[chunkVectorCleanup] 孤儿回收完成，无残留', {
                caseId,
                scannedRows,
                liveChunks: liveIds.size
            });
            return { scannedRows, liveChunks: liveIds.size, orphans: 0, deleted: 0 };
        }
        if (options.dryRun) {
            console.info('[chunkVectorCleanup] 孤儿回收试运行（未删除）', {
                caseId,
                scannedRows,
                liveChunks: liveIds.size,
                orphans: orphans.length
            });
            return { scannedRows, liveChunks: liveIds.size, orphans: orphans.length, deleted: 0 };
        }
        const deleted = await pruneChunkVectors(caseId, orphans);
        console.info('[chunkVectorCleanup] 孤儿回收完成', {
            caseId,
            scannedRows,
            liveChunks: liveIds.size,
            orphans: orphans.length,
            deleted
        });
        return { scannedRows, liveChunks: liveIds.size, orphans: orphans.length, deleted };
    }
    catch (error) {
        console.warn('[chunkVectorCleanup] 孤儿回收失败（不影响检索，孤儿由白名单过滤）', {
            caseId,
            error: error instanceof Error ? error.message : String(error)
        });
        return empty;
    }
}
