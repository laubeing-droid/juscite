export const MAX_CONCURRENT_JOBS = 2;
/**
 * 判断调度器是否处于死锁状态：存在 pending job，但没有一个来自活跃案件。
 * pumpScheduler 应在该条件下回退到 createPendingJobsBatch 路径。
 */
export function isDeadlockForActiveCases(pendingJobs, activeCaseIds) {
    if (pendingJobs.length === 0)
        return false;
    if (activeCaseIds.length === 0)
        return false;
    const activeSet = new Set(activeCaseIds);
    return !pendingJobs.some((job) => activeSet.has(job.caseId));
}
export function pickSchedulableJobs(input) {
    if (input.availableSlots <= 0)
        return [];
    const activeCases = new Set(input.activeCaseIds);
    const blockedCases = new Set(input.runningCaseIds);
    const pausedCases = new Set(input.pausedCaseIds ?? []);
    const selected = [];
    for (const job of input.pendingJobs) {
        if (selected.length >= input.availableSlots)
            break;
        if (!activeCases.has(job.caseId))
            continue;
        if (blockedCases.has(job.caseId))
            continue;
        if (pausedCases.has(job.caseId))
            continue;
        blockedCases.add(job.caseId);
        selected.push(job.id);
    }
    return selected;
}
export function deriveOcrFailureHandlingDecision(input) {
    const message = input.error instanceof Error ? input.error.message : String(input.error ?? '');
    const normalizedMessage = message.toLowerCase();
    const ocrUnavailable = normalizedMessage.includes('ocr_unavailable') ||
        input.onnxStatus.status === 'failed' ||
        input.onnxStatus.degradedCapabilities.includes('ocr');
    return {
        shouldMarkFailed: true,
        shouldBroadcastFailure: true,
        shouldContinueIndexing: true,
        reason: ocrUnavailable
            ? 'OCR 当前不可用，已按文档失败处理并继续主索引流程'
            : 'OCR 执行异常，已按文档失败处理并继续主索引流程'
    };
}
export function createSchedulerSnapshot(input) {
    return {
        isStarted: input.isStarted,
        isPausedForQuery: input.activeQueryCount > 0,
        maxConcurrentJobs: MAX_CONCURRENT_JOBS,
        activeQueryCount: input.activeQueryCount,
        runningJobIds: input.runningJobIds,
        runningCaseIds: input.runningCaseIds,
        pausedCaseIds: input.pausedCaseIds
    };
}
