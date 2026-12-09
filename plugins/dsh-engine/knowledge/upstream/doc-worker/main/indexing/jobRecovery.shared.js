export function buildRecoveryMutationPlan(jobs, options = {}) {
    const completedAt = options.now ?? new Date();
    const errorCode = options.errorCode ?? 'INTERRUPTED';
    const errorMessage = options.errorMessage ?? '应用在索引过程中退出，任务已标记为可重试失败';
    return {
        recoveredJobIds: jobs.map((job) => job.id),
        affectedDocumentIds: [...new Set(jobs.map((job) => job.documentId))],
        recoveredCount: jobs.length,
        errorCode,
        errorMessage,
        completedAt
    };
}
/** 由一批已恢复的任务生成「本轮」报告（纯函数，不依赖 DB） */
export function buildRecoveryReport(jobs, options = {}) {
    return {
        recoveredCount: jobs.length,
        caseIds: [...new Set(jobs.map((job) => job.caseId).filter((id) => Boolean(id)))],
        documentIds: [...new Set(jobs.map((job) => job.documentId))],
        occurredAt: options.now ?? new Date(),
        revision: options.revision ?? 1
    };
}
/**
 * 累积合并：计数相加、案件与文档去重、`occurredAt` 取首次，有新增时 `revision` 自增。
 * 没有新增（`next` 为空）时原样返回 `prev`，重复合并不会产生任何变化。
 */
export function mergeRecoveryReport(prev, next) {
    if (!next || next.recoveredCount === 0) {
        return prev;
    }
    if (!prev) {
        return next;
    }
    return {
        recoveredCount: prev.recoveredCount + next.recoveredCount,
        caseIds: [...new Set([...prev.caseIds, ...next.caseIds])],
        documentIds: [...new Set([...prev.documentIds, ...next.documentIds])],
        occurredAt: prev.occurredAt,
        revision: prev.revision + 1
    };
}
