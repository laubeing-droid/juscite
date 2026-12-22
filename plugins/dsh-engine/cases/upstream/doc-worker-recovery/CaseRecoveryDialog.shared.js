/**
 * 案件恢复对话框「已选目录」状态转移纯逻辑（node:test 可直接验证）
 *
 * 抽出的原因：选目录后必须同时决定「保留哪个目录」与「展示哪种分支提示」。
 * 二者任一处遗漏都会让「确认恢复」指向错误目录——先选到可用目录 A 成功，
 * 再选到无效目录 B 失败时，界面报 B 的错误却仍对 A 执行 reconnect。
 */
export const INITIAL_PICK_STATE = {
    selectedDir: null,
    bookmark: undefined,
    checkState: { kind: 'idle' },
    error: null
};
/** 用户取消选择：保留上一次结果，仅清掉旧错误 */
export function applyPickCancelled(prev) {
    return prev.error === null ? prev : { ...prev, error: null };
}
/** 选择失败：丢弃上一个已选目录，避免确认按钮继续指向它 */
export function applyPickFailure(message) {
    return { ...INITIAL_PICK_STATE, error: message };
}
/**
 * 选择成功：按预校验结果决定分支提示。
 *
 * - 属主 caseId 与当前案件一致 → valid-workspace（改绑）
 * - 属主存在但不一致 → 按失败处理（串案必须在确认前拒绝）
 * - 属主无法读取 → unknown-workspace（不误报「该案件」，也不前端硬拒，后端兜底）
 * - 非工作区 → rebuild（dirEmpty 未知时按非空处理，走更强警示）
 */
export function applyPickResult(directoryPath, bookmark, check, caseItemId) {
    if (check.error) {
        return applyPickFailure(check.error);
    }
    if (check.isWorkspace) {
        if (check.caseId === caseItemId) {
            return {
                selectedDir: directoryPath,
                bookmark,
                checkState: { kind: 'valid-workspace' },
                error: null
            };
        }
        if (check.caseId) {
            return applyPickFailure('该文件夹属于其他案件，无法关联');
        }
        return {
            selectedDir: directoryPath,
            bookmark,
            checkState: { kind: 'unknown-workspace' },
            error: null
        };
    }
    return {
        selectedDir: directoryPath,
        bookmark,
        checkState: { kind: 'rebuild', isEmpty: check.dirEmpty ?? false },
        error: null
    };
}
