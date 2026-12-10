/**
 * 索引完成通知（indexing 域基础设施）（P05-W09 适配版）
 *
 * 职责：纯函数判定"案件索引是否已完成"，以及登记完成状态。
 * 调度器的通知状态集合（completionNotifiedCases / activeIndexedCases）由调用方维护。
 *
 * P05-W09 边界差异：删除原 Electron Notification 依赖——完成事件改写
 * material_index_state/作业计数（由注入的 writer 落库），供本插件
 * materials.status() 轮询面消费，不再向任何 window 发通知。
 */
/**
 * 判定案件索引是否达到"完成可通知"状态。
 *
 * - `notify`：无运行中/待调度任务、无待建任务文档、未暂停、案件曾活跃且未通知过 → 应通知
 * - `reset_notified`：仍有运行中/待调度任务、仍有待建任务文档或处于暂停 → 应清除通知标记（等待完成）
 * - `skip`：案件从未活跃或已通知过 → 无需处理
 */
export function evaluateIndexingCompletion(input) {
    const { runningCount, pendingCount, awaitingJobCreationCount, isPaused, isActive, alreadyNotified } = input;
    // DB 任务队列空 ≠ 案件完成：流式调度分批创建任务，批次交界处队列必然短暂清空，
    // 必须同时确认待建任务文档清单也已清空（否则第 21 份起的材料会在第 20 份完成时被误报完成）
    if (runningCount > 0 || pendingCount > 0 || awaitingJobCreationCount > 0 || isPaused) {
        return 'reset_notified';
    }
    if (!isActive) {
        return 'skip';
    }
    if (alreadyNotified) {
        return 'skip';
    }
    return 'notify';
}
/** 完成状态写入器（由 materials.mjs 装配：写 material_index_state/作业计数） */
let completionStateWriter = null;
/**
 * 注入完成状态写入器。传 null 解除装配（插件 close 时）。
 * writer 形如 (event) => void，event = { type:'indexing_completed', caseId?, at }。
 */
export function setIndexingCompletionStateWriter(writer) {
    completionStateWriter = writer;
}
/**
 * 登记"知识库索引已完成"状态：写 material_index_state/作业计数，
 * 供本插件 status 轮询面读取（无 window/系统通知依赖）。写入失败只告警，
 * 不打断索引主流程的收尾。
 */
export function emitIndexingCompletedNotification() {
    try {
        completionStateWriter?.({ type: 'indexing_completed', at: Date.now() });
    }
    catch (error) {
        console.warn('[indexingCompletionNotifier] 完成状态写入失败（不影响索引结果）：', error instanceof Error ? error.message : String(error));
    }
}
