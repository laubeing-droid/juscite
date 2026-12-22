/** 技能消息触发来源常量（repository 字段保持 string） */
export const SKILL_TRIGGER_SOURCE = 'skill_message';
/** 版本占位（版本概念随 capability 退役：全部技能统一写 unknown） */
const UNKNOWN_SKILL_VERSION = 'unknown';
function buildOpSummary(skillId, elapsedMs, errorCode) {
    return [
        `capabilityId=${skillId}`,
        `triggerSource=${SKILL_TRIGGER_SOURCE}`,
        `elapsedMs=${elapsedMs}`
    ]
        .concat(errorCode ? [`errorCode=${errorCode}`] : [])
        .join(' ');
}
/**
 * 技能遥测起点：技能消息创建 running run + started 日志。
 * 普通消息（activeSkillId 缺失/空白）或创建失败 → null（后续终态调用整体跳过）。
 */
export function beginSkillRun(input, deps) {
    const skillId = input.activeSkillId?.trim();
    if (!skillId)
        return null;
    const warn = deps.warn ?? (() => { });
    let runId;
    try {
        const run = deps.createCapabilityRun({
            caseId: input.caseId,
            conversationId: input.conversationId,
            triggerMessageId: input.triggerMessageId,
            capabilityId: skillId,
            capabilityVersion: UNKNOWN_SKILL_VERSION,
            triggerSource: SKILL_TRIGGER_SOURCE,
            status: 'running'
        });
        runId = run.id;
    }
    catch (err) {
        warn(`[skillRunTelemetry] 技能遥测创建失败（fail-open 跳过遥测） | skillId=${skillId}`, err);
        return null;
    }
    const startedAt = Date.now();
    const writeOperationLog = (operationType, status, errorCode) => {
        try {
            deps.createOperationLog({
                caseId: input.caseId,
                operationType,
                targetType: 'capability_run',
                targetId: runId,
                status,
                errorCode,
                safeSummary: buildOpSummary(skillId, Date.now() - startedAt, errorCode)
            });
        }
        catch (err) {
            warn(`[skillRunTelemetry] 技能遥测日志写入失败（fail-open） | runId=${runId}`, err);
        }
    };
    // started 日志单独容错：run 已落库即返回句柄（后续终态仍可写入）
    writeOperationLog('capability_run_started', 'success');
    const updateTerminal = (status, errorCode) => {
        try {
            deps.updateCapabilityRunStatus({
                caseId: input.caseId,
                capabilityRunId: runId,
                status,
                errorCode,
                // 取消/失败保持 completedAt 空（与退役前直连执行口径一致）
                completedAt: status === 'completed' ? new Date() : undefined
            });
            writeOperationLog(`capability_run_${status}`, status === 'completed' ? 'success' : status, errorCode);
        }
        catch (err) {
            warn(`[skillRunTelemetry] 技能遥测终态更新失败（fail-open） | runId=${runId} | status=${status}`, err);
        }
    };
    return {
        runId,
        complete: () => updateTerminal('completed'),
        fail: (errorCode) => updateTerminal('failed', errorCode),
        cancel: () => updateTerminal('cancelled')
    };
}
