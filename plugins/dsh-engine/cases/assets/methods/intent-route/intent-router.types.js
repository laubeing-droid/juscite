/**
 * P13-W21 意图路由共享常量（独立实现，按行为口径对齐；未复制外部源码）。
 * 20 类法律任务、上下文范围、0.6 置信度阈值与四入口别名兼容。
 * 来源语义参照与许可记录见 plugins/dsh-engine/PROVENANCE.md 的 P13-W21 节。
 */
export const ROUTING_CONFIDENCE_THRESHOLD = 0.6;
export const MAX_USER_MESSAGE_LENGTH = 2000;

/** 20 类有效任务类型（snake 口径，固定闭集）。 */
export const VALID_TASK_TYPES = Object.freeze([
  'freeform_chat',
  'financial_query',
  'case_context_overview',
  'case_summary',
  'timeline',
  'evidence_catalog',
  'missing_materials',
  'current_material_analysis',
  'selected_text_analysis',
  'factual_issue_analysis',
  'draft_revision',
  'complaint_draft',
  'defense_draft',
  'representation_outline',
  'lawyer_letter',
  'contract_review_opinion',
  'due_diligence_report',
  'legal_risk_alert',
  'trial_outline',
  'trial_wakeup',
]);

/** 入口别名：模型可能返回旧称或短入口名，统一归一化后再进能力映射。 */
export const TASK_TYPE_ALIASES = Object.freeze({
  contract_review: 'contract_review_opinion',
  general_chat: 'freeform_chat',
});

/** 四入口别名中不属于 20 类 canonical 的两个额外可识别入口名。 */
export const ENTRY_ALIAS_TASK_TYPES = Object.freeze(['document_draft', 'knowledge_search']);

/** 全部允许模型返回的任务类型标识（20 类 + 兼容别名 + 额外入口别名）。 */
export const ACCEPTED_TASK_TYPES = Object.freeze([
  ...VALID_TASK_TYPES,
  'contract_review',
  ...ENTRY_ALIAS_TASK_TYPES,
]);

/** taskType → 技能/能力标识（沿用 14 技能 + financial_query 特例口径；不指向不存在工具）。 */
export const CAPABILITY_MAPPING = Object.freeze({
  financial_query: 'financial_query',
  case_context_overview: 'case-context-overview',
  case_summary: 'case-summary',
  timeline: 'timeline',
  evidence_catalog: 'evidence-catalog',
  missing_materials: 'missing-materials',
  complaint_draft: 'complaint-draft',
  defense_draft: 'defense-draft',
  representation_outline: 'representation-outline',
  lawyer_letter: 'lawyer-letter',
  contract_review_opinion: 'contract-review-opinion',
  due_diligence_report: 'due-diligence-report',
  legal_risk_alert: 'legal-risk-alert',
  trial_outline: 'trial-outline',
  trial_wakeup: 'trial-wakeup',
});

/** 入口别名的能力标识（四入口兼容：document_draft→docs、knowledge_search→knowledge-approved）。 */
export const ENTRY_ALIAS_CAPABILITY = Object.freeze({
  document_draft: 'document-draft',
  knowledge_search: 'knowledge-search',
});

/** 已知非技能任务类型（渲染层重试兜底归一化用，不改写未知值）。 */
export const NON_SKILL_TASK_TYPES = new Set([
  'freeform_chat',
  'financial_query',
  'current_material_analysis',
  'selected_text_analysis',
  'factual_issue_analysis',
  'draft_revision',
]);

/** contextScope 合法取值。 */
export const CONTEXT_SCOPE_VALUES = Object.freeze([
  'case',
  'currentMaterial',
  'selectedText',
  'currentDraft',
  'conversationHistory',
]);
