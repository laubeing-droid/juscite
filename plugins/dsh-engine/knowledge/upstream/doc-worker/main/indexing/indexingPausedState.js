/**
 * 索引暂停状态持久化（indexing 域基础设施）
 *
 * 职责：将案件索引暂停状态写入/读取 `.doc-worker-workspace/indexing-state.json`。
 * 不含调度器模块状态，directoryPath 由调用方解析后传入，保持纯持久化语义。
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
/** 暂停状态文件名（相对案件工作区 .doc-worker-workspace/ 目录） */
export const PAUSED_CASES_STATE_FILE = 'indexing-state.json';
/** 拼接暂停状态文件绝对路径 */
export function getPausedStateFilePath(directoryPath) {
    return join(directoryPath, '.doc-worker-workspace', PAUSED_CASES_STATE_FILE);
}
/**
 * 持久化某案件的索引暂停状态。
 *
 * @param caseId - 案件 ID（仅用于日志标识）
 * @param isPaused - 目标暂停状态
 * @param directoryPath - 案件目录（无法解析时传 null，跳过持久化）
 * @param reason - 暂停来源；仅'user'（用户手动）会被 loadPausedStateForCase 恢复
 */
export function persistPausedState(caseId, isPaused, directoryPath, reason) {
    if (!directoryPath) {
        return;
    }
    try {
        const filePath = getPausedStateFilePath(directoryPath);
        const state = reason ? { isPaused, reason } : { isPaused };
        writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8');
    }
    catch (error) {
        console.error(`保存索引暂停状态失败: ${caseId}`, error);
    }
}
/**
 * 读取某案件的持久化暂停状态。
 *
 * @returns true = 持久化状态为暂停；false = 无状态文件或未暂停（含解析失败）
 */
export function loadPausedStateForCase(caseId, directoryPath) {
    const filePath = getPausedStateFilePath(directoryPath);
    if (!existsSync(filePath)) {
        return false;
    }
    try {
        const content = readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(content);
        // 仅恢复"用户手动暂停"：旧版遗留状态（无 reason，可能由退出/切换案件误写入）
        // 一律视为未暂停，避免再次进入案件时永久停留在暂停状态
        if (parsed.isPaused && parsed.reason === 'user') {
            return true;
        }
    }
    catch (error) {
        console.error(`加载索引暂停状态失败: ${caseId}`, error);
    }
    return false;
}
