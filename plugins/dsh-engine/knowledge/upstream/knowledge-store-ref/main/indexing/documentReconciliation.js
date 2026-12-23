/**
 * 悬空文档对账（按案件执行）。
 *
 * 只在案件入口（`initiateScanForCase` / `triggerManualScan`）被调用一次：那一刻本进程
 * 还没有为该案件跑任何执行器，DB 里的 `running` 都是上次残留（恢复已先处理），
 * 因而「无活跃任务」是安全的悬空判据。
 *
 * 取数按案件批量（一次 `INDEXING_STATUSES` 投影 + 一次活跃任务投影），
 * 查询数与文档数解耦。
 */
import { INDEXING_STATUSES, listActiveJobDocumentIds, listDocumentsInStatuses, updateKnowledgeDocument } from '../services/knowledgeScanningService.js';
import { computeStuckDocumentIds, resolveReconciledStatus } from './documentReconciliation.shared.js';
export function reconcileStuckDocuments(caseId) {
    const indexingDocuments = listDocumentsInStatuses(caseId, INDEXING_STATUSES);
    if (indexingDocuments.length === 0) {
        return { reconciledCount: 0, caseIds: [] };
    }
    const stuckIds = computeStuckDocumentIds(indexingDocuments, listActiveJobDocumentIds(caseId));
    if (stuckIds.length === 0) {
        return { reconciledCount: 0, caseIds: [] };
    }
    const stuckSet = new Set(stuckIds);
    const now = new Date();
    let reconciledCount = 0;
    for (const doc of indexingDocuments) {
        if (!stuckSet.has(doc.id))
            continue;
        updateKnowledgeDocument(doc.id, {
            status: resolveReconciledStatus(doc),
            updatedAt: now
        });
        reconciledCount++;
    }
    if (reconciledCount > 0) {
        console.warn(`索引对账：案件 ${caseId} 有 ${reconciledCount} 份材料停在阅读中但已无任务，已归位为 stale/pending`);
    }
    return { reconciledCount, caseIds: reconciledCount > 0 ? [caseId] : [] };
}
