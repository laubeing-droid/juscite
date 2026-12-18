/**
 * P13-W21 任务类型 → 本机真实已装能力映射（独立实现；不复制外部源码）。
 *
 * 固定映射表逐条写死：缺能力的任务类型绝不指向不存在的工具或入口。
 * 四个可用入口的运行时门槛（据实际选择/页面注册判断，未启用不推荐）：
 * - financial_query：仅当当前案件可见且真实存在同案已导入流水数据（case-financial-rows）；
 * - contract_review_opinion / contract_review：case-nonlit 页面实际注册（现合同审查 /nonlit/reviews）；
 * - document_draft：docs-writing 页面实际注册（现文书起草入口）；
 * - knowledge_search：juscite-knowledge 页面实际注册（现知识批准检索入口）。
 */
import { TASK_TYPE_ALIASES } from './intent-router.types.js';

const UNAVAILABLE_NOTE = '本机未安装对应执行能力，保持自由对话';

const entry = (value, note, slotKey = null, requires = []) =>
  Object.freeze({ available: true, entry: value, note, slotKey, requires: Object.freeze(requires) });
const unavailable = Object.freeze({ available: false, entry: null, note: UNAVAILABLE_NOTE, slotKey: null, requires: Object.freeze([]) });

const FIXED = {
  freeform_chat: entry('freeform', '保持自由对话'),
  general_chat: entry('freeform', '保持自由对话'),
  financial_query: entry('case-financial-rows', '走现案件流水表数据面', null, ['visibleCase', 'financialRows']),
  contract_review_opinion: entry('case-nonlit', '现合同审查（/nonlit/reviews）', 'case-nonlit', ['page']),
  contract_review: entry('case-nonlit', '现合同审查（/nonlit/reviews）', 'case-nonlit', ['page']),
  document_draft: entry('docs', '现文书起草入口', 'docs-writing', ['page']),
  knowledge_search: entry('knowledge-approved', '现知识批准检索入口', 'juscite-knowledge', ['page']),
  // 剩余任务类型（含试前唤醒/诉状/答辩/立案等源独特输出类）一律明确缺失，不指向伪工具。
  case_context_overview: unavailable,
  case_summary: unavailable,
  timeline: unavailable,
  evidence_catalog: unavailable,
  missing_materials: unavailable,
  current_material_analysis: unavailable,
  selected_text_analysis: unavailable,
  factual_issue_analysis: unavailable,
  draft_revision: unavailable,
  complaint_draft: unavailable,
  defense_draft: unavailable,
  representation_outline: unavailable,
  lawyer_letter: unavailable,
  due_diligence_report: unavailable,
  legal_risk_alert: unavailable,
  trial_outline: unavailable,
  trial_wakeup: unavailable,
};

/** 固定能力映射表（全部任务类型 + 别名，键逐条写死，值冻结）。 */
export const CAPABILITY_MAP = Object.freeze(FIXED);

function slotAvailable(slotKey, context) {
  if (!slotKey) return true;
  if (typeof context?.hasPage === 'function') return context.hasPage(slotKey) === true;
  if (context && typeof context.slots === 'object' && context.slots !== null) return context.slots[slotKey] === true;
  if (Array.isArray(context?.pages)) return context.pages.includes(slotKey);
  if (context && typeof context.pageAvailable === 'object' && context.pageAvailable !== null) return context.pageAvailable[slotKey] === true;
  return true;
}

function isDisabled(taskType, key, entryValue, context) {
  const disabled = context?.disabled;
  if (!disabled) return false;
  if (typeof disabled.has === 'function') return disabled.has(taskType) || disabled.has(key) || disabled.has(entryValue);
  if (Array.isArray(disabled)) return disabled.includes(taskType) || disabled.includes(key) || disabled.includes(entryValue);
  return false;
}

/**
 * 任务类型 → 能力（纯函数）。支持 20 类、contract_review 与四入口别名。
 * @param {string} taskType
 * @param {{
 *   financialAvailable?: boolean,
 *   visibleCase?: boolean,
 *   financialRows?: boolean,
 *   hasPage?: (key: string) => boolean,
 *   slots?: Record<string, boolean>,
 *   pages?: string[],
 *   pageAvailable?: Record<string, boolean>,
 *   disabled?: string[] | Set<string>
 * }} [context]
 */
export function mapTaskType(taskType, context = {}) {
  const key = TASK_TYPE_ALIASES[taskType] ?? taskType;
  const mapped = CAPABILITY_MAP[key] ?? CAPABILITY_MAP[taskType];
  if (!mapped) return { available: false, entry: null, note: '未知任务类型，本机未安装对应执行能力，保持自由对话', slotKey: null };
  if (!mapped.available) return { ...mapped };
  if (mapped.entry === 'freeform') return { ...mapped };
  if (isDisabled(taskType, key, mapped.entry, context)) {
    return { available: false, entry: null, note: '对应能力已停用，保持自由对话', slotKey: mapped.slotKey };
  }
  if (key === 'financial_query') {
    const ok = context?.financialAvailable === true || (context?.visibleCase === true && context?.financialRows === true);
    if (!ok) {
      return { available: false, entry: null, note: '当前案件未启用或没有已导入流水数据，保持自由对话', slotKey: null };
    }
    return { ...mapped };
  }
  if (!slotAvailable(mapped.slotKey, context)) {
    return { available: false, entry: null, note: '对应入口未启用（' + mapped.slotKey + '），保持自由对话', slotKey: mapped.slotKey };
  }
  return { ...mapped };
}
