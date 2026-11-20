/**
 * Juscite DSH-compat shim - '@deepseek-ai/dsh-user-questions'（批2-01 架-1）。
 *
 * TIMED_WAIT_PARAMETER 钉上游实测值（官方仓
 * packages/interaction/user-questions/src/projection.ts:37 → `'timeout'`），
 * 令 timed 版 ask_user_question 工具的参数键与生态 wire 形状一致。
 */
export const TIMED_WAIT_PARAMETER = 'timeout';
