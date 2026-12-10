/**
 * P02-W16 / A0906 improve-prompt 应用决策纯函数（research-client.js useImprovePrompt
 * 与探针共用；hook 只做状态管理，「迟到结果只供预览不覆盖正文」的判定在这里，可直测）。
 *
 * 口径：
 * - changed=true 且正文仍等于改写时的原文 → 'apply'（可用成品文本进入原页）；
 * - changed=true 但正文已被用户改过（迟到/原文已变）→ 'preview'（只进预览区，不覆盖）；
 * - changed=false / nochange / 失败 / 取消（improved 与原文相同）→ 'noop'（保原值）。
 */

/**
 * @param {{original: string, improved: string, changed: boolean}} value - 服务端改写结果。
 * @param {string} currentText - 决策时页面上的当前正文。
 * @returns {{mode: 'apply'|'preview'|'noop', reason: string}}
 */
export function improveApplyDecision(value, currentText) {
  const current = String(currentText ?? '')
  if (!value || value.changed !== true || typeof value.improved !== 'string' || value.improved === '') {
    return { mode: 'noop', reason: 'nochange_or_failed' }
  }
  if (String(value.original ?? '') !== current) return { mode: 'preview', reason: 'stale_original_only_preview' }
  return { mode: 'apply', reason: 'ok' }
}
