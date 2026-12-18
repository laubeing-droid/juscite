/**
 * P13-W21 意图路由核心（独立实现，不复制外部源码；行为对齐 20 类/范围/阈值/失败语义）。
 *
 * 纯函数化：routeIntent() 不依赖数据库/文件系统/Electron；所有失败路径返回
 * freeform_chat 并带 reason。模型分类通过注入 llmClient.complete(prompt) 调用；
 * 测试接口 __test__ 可注入流水数据可用性检查器。
 */
import {
  ROUTING_CONFIDENCE_THRESHOLD,
  MAX_USER_MESSAGE_LENGTH,
  VALID_TASK_TYPES,
  ACCEPTED_TASK_TYPES,
  TASK_TYPE_ALIASES,
  CAPABILITY_MAPPING,
  ENTRY_ALIAS_CAPABILITY,
} from './intent-router.types.js';

const FINANCIAL_QUERY_PATTERN = /合计|统计|计算|金额.*多少|转账.*次数|最大|最小|平均|总共|共.*元|流水/;
const ACCEPTED_SET = new Set(ACCEPTED_TASK_TYPES);

/** 分类 system prompt（独立撰写；覆盖 20 类与别名、范围要求与 JSON 输出约束）。 */
export const INTENT_SYSTEM_PROMPT = `你是法律任务意图分类器。请把用户的明确请求归入以下任务类型之一，并只输出一个 JSON 对象。

任务类型（taskType）：
- freeform_chat：问候、闲聊、非法律问题、AI 功能咨询，或意图模糊无法确定。
- financial_query：对案件银行流水/账目做金额、次数、合计、平均、最大最小等计算或统计。
- case_context_overview：询问案件整体进展与现状。
- case_summary：请求案件摘要或总结。
- timeline：按时间顺序整理案件事件。
- evidence_catalog：生成或整理证据目录/清单。
- missing_materials：询问还缺哪些材料、需要补充什么。
- current_material_analysis：分析当前打开或指明的材料（如“这份材料能证明什么”）。
- selected_text_analysis：分析选中的文本片段。
- factual_issue_analysis：询问具体事实问题（如是否还款、证据效力）。
- draft_revision：请求修订已有草稿、摘要、段落或条款。
- complaint_draft：起草起诉状。
- defense_draft：起草答辩状或答辩意见。
- representation_outline：起草代理词/代理意见提纲。
- lawyer_letter：起草律师函或催告函。
- contract_review_opinion：围绕合同文件逐条款审查并给出审查意见（兼容别名 contract_review）。
- due_diligence_report：生成尽职调查/尽调报告。
- legal_risk_alert：通用法务风险提示或风险评估（不限于具体合同）。
- trial_outline：起草庭审提纲、开庭提纲或庭审准备清单。
- trial_wakeup：庭前唤醒报告，快速恢复案情、证据缺口与庭审重点。
- 入口别名：document_draft（起草一般文书草稿）、knowledge_search（检索法条/判例/知识）。

判定规则：
1. 问候、闲聊、功能咨询或意图不完整（如“帮我看看”“那个什么来着”）→ freeform_chat，置信度 0.95 或 0.3–0.5。
2. 指向“当前/这份/这段/选中”的请求优先考虑 current_material_analysis 或 selected_text_analysis。
3. 提到修改、修订、改成、替换选中文本 → draft_revision。
4. 提到审查合同条款/合同风险/合同审查意见 → contract_review_opinion；只提泛泛“法律风险/风险提示”且未指向具体合同 → legal_risk_alert。
5. 只提“起草/写/生成”且对象是起诉状、答辩状、代理词、律师函、尽调报告、庭审提纲等时选对应任务类型；对象是一般文书草稿时可选 document_draft。
6. 用户明确要求检索法条、判例、类案或已批准知识时可选 knowledge_search。
7. confidence 必须为 0–1 的数字，真实反映确信程度。
8. contextScope 只能取 ["case","currentMaterial","selectedText","currentDraft","conversationHistory"] 的子集：
   - freeform_chat 为空数组；
   - current_material_analysis 至少含 ["case","currentMaterial"]；
   - selected_text_analysis 至少含 ["case","selectedText"]；
   - draft_revision 至少含 ["case","currentDraft"]；
   - 其余案件级任务至少含 "case"。

只输出如下结构的 JSON，不要输出其他文字：
{"taskType":"freeform_chat","confidence":0.95,"reason":"简短中文理由","contextScope":[]}`;

export function buildIntentPrompt() {
  return INTENT_SYSTEM_PROMPT;
}

export function buildUserMessage(message) {
  return `用户消息：${message}\n\n请返回 JSON 分类结果：`;
}

/** 从模型响应中提取 JSON：直接 JSON / ```json 围栏 / 首个 { 到末个 }。 */
export function extractJsonFromResponse(response) {
  const text = String(response ?? '').trim();
  if (!text) return null;
  const tryParse = (value) => {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(text);
  if (direct) return direct;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fenced) {
    const parsed = tryParse(fenced[1].trim());
    if (parsed) return parsed;
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) return tryParse(text.slice(start, end + 1));
  return null;
}

/** 根据 taskType 推导上下文范围（固定口径，不读入额外正文）。 */
export function inferContextScope(taskType) {
  if (taskType === 'freeform_chat' || taskType === 'general_chat') return [];
  switch (taskType) {
    case 'current_material_analysis':
      return ['case', 'currentMaterial'];
    case 'selected_text_analysis':
      return ['case', 'selectedText'];
    case 'draft_revision':
      return ['case', 'currentDraft'];
    case 'financial_query':
    case 'case_context_overview':
    case 'case_summary':
    case 'timeline':
    case 'evidence_catalog':
    case 'missing_materials':
    case 'factual_issue_analysis':
    case 'complaint_draft':
    case 'defense_draft':
    case 'representation_outline':
    case 'lawyer_letter':
    case 'contract_review_opinion':
    case 'contract_review':
    case 'due_diligence_report':
    case 'legal_risk_alert':
    case 'trial_outline':
    case 'trial_wakeup':
    case 'document_draft':
    case 'knowledge_search':
      return ['case', 'conversationHistory'];
    default:
      return [];
  }
}

/** 降级路由结果（所有失败路径统一形状）。 */
export function fallbackRoute(reason) {
  return {
    taskType: 'freeform_chat',
    confidence: 0.3,
    requiresCapability: false,
    contextScope: [],
    reason: String(reason ?? ''),
  };
}

function isBlankMessage(message) {
  return typeof message !== 'string' || message.trim().length === 0;
}

function normalizeTaskType(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  if (TASK_TYPE_ALIASES[value]) return TASK_TYPE_ALIASES[value];
  return VALID_TASK_TYPES.includes(value) || ACCEPTED_SET.has(value) ? value : null;
}

let financialAvailabilityChecker = async () => false;

/** 测试接口：与路由核心的失败降级、范围和阈值对表（兼容原 __test__ 形状）。 */
export const __test__ = {
  setFinancialSheetAvailabilityChecker(checker) {
    financialAvailabilityChecker = typeof checker === 'function' ? checker : async () => false;
  },
  resetFinancialSheetAvailabilityChecker() {
    financialAvailabilityChecker = async () => false;
  },
};

/**
 * 意图路由核心。
 * @param {{ message?: string, userMessage?: string, model?: string, caseId?: string,
 *   financialDataAvailable?: boolean, checkFinancialData?: () => Promise<boolean> }} input
 * @param {{ complete: (prompt: string) => Promise<string> }} [llmClient]
 */
export async function routeIntent(input, llmClient) {
  const message = typeof input?.message === 'string'
    ? input.message
    : (typeof input?.userMessage === 'string' ? input.userMessage : '');
  if (isBlankMessage(message)) return fallbackRoute('用户消息为空，保持自由对话');
  if (message.length > MAX_USER_MESSAGE_LENGTH) return fallbackRoute('用户消息超过 2000 字符上限，保持自由对话');
  try {
    if (!llmClient || typeof llmClient.complete !== 'function') {
      return fallbackRoute('LLM 未配置，所有对话按自由模式处理，保持自由对话');
    }
    const responseText = await llmClient.complete(buildIntentPrompt() + '\n\n' + buildUserMessage(message));
    const parsed = extractJsonFromResponse(responseText);
    if (!parsed) return fallbackRoute('LLM 返回了无效的分类结果（无法解析 JSON），降级为自由对话');
    const taskTypeRaw = typeof parsed.taskType === 'string' ? parsed.taskType.trim() : '';
    const normalized = normalizeTaskType(taskTypeRaw);
    if (!normalized) return fallbackRoute(`LLM 返回了无效的分类结果（未知任务类型：${taskTypeRaw.slice(0, 40)}），降级为自由对话`);
    const confidenceRaw = typeof parsed.confidence === 'number' ? parsed.confidence : Number(parsed.confidence);
    if (!Number.isFinite(confidenceRaw)) return fallbackRoute('LLM 返回了无效的分类结果（置信度缺失），降级为自由对话');
    const confidence = Math.min(1, Math.max(0, confidenceRaw));
    const reason = typeof parsed.reason === 'string' ? parsed.reason : '';
    let taskType = normalized;
    // 财务问句优先（仅对非 freeform 且属于 20 类 canonical 的结果；仍走流水数据可用性复核）。
    if (FINANCIAL_QUERY_PATTERN.test(message) && taskType !== 'freeform_chat' && VALID_TASK_TYPES.includes(taskType)) {
      taskType = 'financial_query';
    }
    if (confidence < ROUTING_CONFIDENCE_THRESHOLD) {
      return {
        taskType: 'freeform_chat',
        confidence,
        requiresCapability: false,
        contextScope: [],
        reason: `低置信度（${confidence}），降级为自由对话。原分类：${taskType}，原因：${reason}`,
      };
    }
    if (taskType === 'financial_query') {
      let available = false;
      try {
        if (typeof input?.checkFinancialData === 'function') available = (await input.checkFinancialData()) === true;
        else if (input?.financialDataAvailable !== undefined) available = input.financialDataAvailable === true;
        else available = (await financialAvailabilityChecker(input?.caseId)) === true;
      } catch {
        available = false;
      }
      if (!available) {
        return {
          taskType: 'freeform_chat',
          confidence,
          requiresCapability: false,
          contextScope: [],
          reason: '命中财务计算意图，但当前案件未启用或没有已导入流水数据，已降级为自由对话',
        };
      }
    }
    const capabilityId = CAPABILITY_MAPPING[taskType] ?? ENTRY_ALIAS_CAPABILITY[taskType];
    return {
      taskType,
      confidence,
      requiresCapability: capabilityId !== undefined,
      ...(capabilityId !== undefined ? { preferredCapabilityId: capabilityId } : {}),
      contextScope: inferContextScope(taskType),
      reason,
    };
  } catch (error) {
    const detail = error?.code || error?.message || '';
    return fallbackRoute(detail ? `LLM 调用失败（${detail}），降级为自由对话` : 'LLM 调用失败，降级为自由对话');
  }
}
