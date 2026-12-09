import { listRecoverableIndexJobs, markRecoverableJobsFailed } from '../services/knowledgeScanningService.js';
import { buildRecoveryMutationPlan, buildRecoveryReport } from './jobRecovery.shared.js';
/**
 * 恢复中断的索引任务。
 *
 * 带 `caseId` 时只取该案件的库（`getKnowledgeDbForCaseId`，不依赖内存懒加载），
 * 这是案件被打开那一刻唯一能拿到数据的路径；无参路线在启动时恒为空集，
 * 已从 `initializeIndexingRuntime` 移除（见 scanning/index.ts）。
 */
export function recoverInterruptedIndexJobs(caseId) {
    const recoverableJobs = listRecoverableIndexJobs(caseId);
    if (recoverableJobs.length === 0) {
        return null;
    }
    const plan = buildRecoveryMutationPlan(recoverableJobs);
    const recoveredCount = markRecoverableJobsFailed(recoverableJobs, plan.errorCode, plan.errorMessage);
    const report = buildRecoveryReport(recoverableJobs, { now: plan.completedAt });
    console.warn(`索引恢复：已将 ${recoveredCount} 个中断任务标记为 failed/stale` +
        `（${report.caseIds.length} 个案件，${report.documentIds.length} 份材料）`);
    return report;
}
export function summarizeRecoverableJobs(jobs) {
    return buildRecoveryMutationPlan(jobs);
}
