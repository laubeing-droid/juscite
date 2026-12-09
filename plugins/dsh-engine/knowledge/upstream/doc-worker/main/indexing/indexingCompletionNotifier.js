/**
 * 索引完成通知（indexing 域基础设施）
 *
 * 职责：纯函数判定"案件索引是否已完成"，以及发送系统通知。
 * 调度器的通知状态集合（completionNotifiedCases / activeIndexedCases）由调用方维护。
 */
import { Notification } from 'electron';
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
/** 发送"知识库索引已完成"系统通知（Electron Notification，不支持时静默跳过） */
export function emitIndexingCompletedNotification() {
    if (!Notification.isSupported()) {
        return;
    }
    new Notification({
        title: '知识库索引已完成',
        body: '您可以继续使用最新知识库结果。',
        silent: true
    }).show();
}
