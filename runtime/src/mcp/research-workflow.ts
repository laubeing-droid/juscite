/**
 * 法律调研工作流提示词 (audit named-caliber-1.md §B5 ⑥, original
 * juscite-Kun版 dist/loop/legal-research-workflow.js + agent-loop.js
 * primaryLegalSourceInstruction).
 *
 * Two model-facing contracts:
 *  1. Prompt-mode detection: the user-facing research prompt pattern
 *     「请对以下法律问题进行多源调研：」/「最终报告必须作为最后一条独立回复」
 *     opens the research workflow; a plan (≥3 numbered items) and a final
 *     report (≥300 chars, ≥4 of 结论/法律依据/相关案例/分析/来源) are the
 *     completion signals.
 *  2. Primary-source guidance: the configured primaryLegalSource is preferred;
 *     on deterministic auth/quota failures switch source; if BOTH legal
 *     databases fail, fall back to web_search and label the result
 *     「经 web 检索，未经权威数据库核实」.
 */
import type { LegalResearchPrimarySource } from './config.js';

const LEGAL_RESEARCH_PROMPT = /请对以下法律问题进行多源调研[：:]|最终报告必须作为最后一条独立回复/;
const PLAN_HEADING = /(?:^|\n)\s*#{1,6}\s*调研规划\s*(?:\n|$)/;
const NUMBERED_ITEM = /(?:^|\n)\s*\d{1,2}[.)、．]\s*\S/g;
const REPORT_SECTION_PATTERNS = [
  /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:结论摘要|结论)(?=\s|[：:]|$)/m,
  /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:法律依据|规范依据)(?=\s|[：:]|$)/m,
  /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:相关案例|典型案例|案例分析)(?=\s|[：:]|$)/m,
  /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:分析与风险提示|法律分析|风险提示|分析)(?=\s|[：:]|$)/m,
  /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:来源|参考资料|参考文献)(?=\s|[：:]|$)/m,
];

/** The two official research-workflow prompt forms. */
export function isLegalResearchWorkflowPrompt(prompt: string): boolean {
  return LEGAL_RESEARCH_PROMPT.test(prompt);
}

export function isPublishedLegalResearchPlan(text: string): boolean {
  if (!PLAN_HEADING.test(text)) return false;
  return (text.match(NUMBERED_ITEM) ?? []).length >= 3;
}

export function isCompleteLegalResearchReport(text: string): boolean {
  const normalized = String(text || '').replace(/\r/g, '').trim();
  if (normalized.length < 300) return false;
  return REPORT_SECTION_PATTERNS.filter((pattern) => pattern.test(normalized)).length >= 4;
}

export function hasPublishedLegalResearchPlan(items: readonly any[], turnId: string): boolean {
  return items.some(
    (item) =>
      item.turnId === turnId &&
      item.kind === 'assistant_text' &&
      isPublishedLegalResearchPlan(item.text ?? ''),
  );
}

export function hasCompleteLegalResearchReport(items: readonly any[], turnId: string, currentText = ''): boolean {
  const assistantText = items
    .filter((item) => item.turnId === turnId && item.kind === 'assistant_text')
    .map((item) => item.text ?? '');
  if (currentText.trim()) assistantText.push(currentText);
  return assistantText.some(isCompleteLegalResearchReport);
}

/** Stage advisory appended to the research turn prompt (original
 * legalResearchStageInstruction; the plan/report state is recomputed by the
 * caller when it has thread items - this runtime injects the first-exchange
 * form, where no plan exists yet). */
export function legalResearchStageInstruction(input: { planPublished: boolean; reportComplete: boolean }): string {
  if (input.reportComplete) return '';
  return [
    '<legal_research_advisory>',
    input.planPublished
      ? '已有调研规划可供参考，无需重复规划。'
      : '可在内部简要规划，但不要把单独规划或阶段播报作为本轮唯一输出。',
    '按需使用当前可用来源；任一主要法律数据库已有可用内容后，不要为链接装饰或重复核验继续扩张检索。',
    '直接交付最佳可用的完整报告，建议用 Markdown 标题区分：结论、法律依据、相关案例、分析与风险提示、来源。来源不足或工具失败时标注局限并继续，不得吞掉报告正文。',
    '</legal_research_advisory>',
  ].join('\n');
}

/** Static rules written into the kernel project-rules file (system channel). */
export const LEGAL_RESEARCH_WORKFLOW_GUIDANCE =
  '法律调研工作流：用户要求“多源调研/法律调研”时，先给出编号调研规划（至少 3 条），最终报告必须作为最后一条独立回复；' +
  '报告不少于 300 字，并含结论、法律依据、相关案例、分析与风险提示、来源等章节。';

const PRIMARY_LABELS: Record<LegalResearchPrimarySource, string> = {
  pkulaw: '北大法宝(PKULaw)',
  yuandian: '元典(Yuandian)',
  wk: '威科先行(WK)',
};

/**
 * 首选法律调研源的指引 (original agent-loop.js primaryLegalSourceInstruction):
 * primary first; deterministic auth/quota failure -> switch source; both down
 * -> web_search with the "未经权威数据库核实" label; never retry in a loop.
 */
export function primaryLegalSourceInstruction(source: LegalResearchPrimarySource): string {
  const primary = PRIMARY_LABELS[source];
  const fallback = (Object.keys(PRIMARY_LABELS) as LegalResearchPrimarySource[])
    .filter((id) => id !== source)
    .map((id) => PRIMARY_LABELS[id])
    .join('、');
  return (
    `法律调研时默认优先使用 ${primary} 作为首要来源。` +
    '本配置由运行时的 primaryLegalSource 决定，优先于任何长期记忆中的来源偏好；' +
    `若记忆中出现其他“用户偏好某来源”的描述，以本配置为准，不要因记忆而改用 ${fallback} 去核实或重复检索。` +
    `若 ${primary} 返回鉴权失败(401/403)、配额不足、积分不足("remaining points")等确定性错误，` +
    `立即换用已配置的 ${fallback} 或本地知识库继续检索，并在回答中如实标注未能核实的来源；不要反复重试同一来源或触发浏览器自动化。` +
    `若 ${primary} 与 ${fallback} 都不可用（均返回鉴权失败/配额不足/积分不足），则用 web_search 检索该法律规范/条文/案例的原文，` +
    '并在回答中标注“经 web 检索，未经权威数据库核实”；不要因两个法律库都不可用就放弃检索或空手作答。'
  );
}

/** The deterministic auth/quota classifier shared by provider retry logic. */
export function isMcpAuthQuotaErrorText(text: string): boolean {
  return (
    /\b(401|403|429)\b|unauthori[sz]ed|forbidden|invalid[^.\n]*(token|credential)/i.test(text) ||
    /\b90001\b|remaining\s+points/i.test(text) ||
    /(?:额度|余额|积分|points|credits)\s*(?:已\s*)?(?:不足|耗尽|用尽|用完)/i.test(text) ||
    /(?:不足|耗尽|用尽|用完)\s*(?:额度|余额|积分|points|credits)/i.test(text) ||
    /(?:quota|balance|credit|funds).{0,24}(?:exhausted|insufficient|depleted)/i.test(text) ||
    /(?:insufficient|exhausted|depleted).{0,24}(?:balance|quota|credit|funds)/i.test(text)
  );
}
