/**
 * P13-W21 六意图规则段（AccessRef 行为对齐，独立重写；不引外部依赖、不复制源码）。
 *
 * 规则顺序固定：fill → project → edit → generate → search → general。
 * - fill 只在活模板问答态（hasActiveInterview === true）给出；无活问答态一律 general。
 * - 英文词表只作显式规则，不充当中文准确率；中文明确示例见 INTENT_EXAMPLES。
 * - 各意图仅输出范围/提示或方法（INTENT_ADVICE），不自动改动原件、案卷或调用工具。
 */
export const INTENT_EXAMPLES = Object.freeze({
  search: Object.freeze(['查一下XX法条', '本案有没有类似判决']),
  edit: Object.freeze(['把选中段落改成更简洁', '修改选中条款的表述']),
  project: Object.freeze(['为这个案子建个工作区', '为案件新建工作区']),
  generate: Object.freeze(['起草一份起诉状草稿', '写一份律师函']),
  fill: Object.freeze(['填入当事人姓名', '当事人姓名：张三']),
  general: Object.freeze(['你好，今天天气怎么样', '在吗']),
});

/** 意图专属的范围/提示/方法（不写成同构 prompt，不同意图给不同范围与确认要求）。 */
export const INTENT_ADVICE = Object.freeze({
  search: Object.freeze({
    scope: Object.freeze(['case', 'conversationHistory']),
    note: '走现案件检索或知识库已批准检索查询；仅建议入口，不自动执行检索写入',
    requires: Object.freeze([]),
  }),
  edit: Object.freeze({
    scope: Object.freeze(['case', 'selectedText', 'currentDraft']),
    note: '需先选中要修改的文本或版本；修改建议须用户确认，不自动改动原件或案卷',
    requires: Object.freeze(['selectedText']),
  }),
  project: Object.freeze({
    scope: Object.freeze(['case']),
    note: '建议新建或进入案件工作区；仅建议，不自动创建或改写案卷',
    requires: Object.freeze([]),
  }),
  generate: Object.freeze({
    scope: Object.freeze(['case', 'currentDraft']),
    note: '建议进入现文书起草入口生成草稿；须人工确认后写入，不自动执行',
    requires: Object.freeze([]),
  }),
  fill: Object.freeze({
    scope: Object.freeze(['case', 'currentMaterial']),
    note: '仅在活模板问答态建议填入字段；须用户确认，不自动填写或提交',
    requires: Object.freeze(['activeInterview']),
  }),
  general: Object.freeze({
    scope: Object.freeze([]),
    note: '保持自由对话',
    requires: Object.freeze([]),
  }),
});

const FILL_KEY_VALUE = /^[^：:=\n]{2,80}\s*[：:=]\s*\S/;
const FILL_VERB = /(填入|填写|补全|填充)/;
const PROJECT_EN = [
  /\b(create|make|start|open|setup|set\s+up|new)\b/,
  /\b(project|matter|case\s+folder|workspace)\b/,
];
const PROJECT_ZH = [
  /(新建|创建|建立|建个|开个|开一个|打开).{0,12}(工作区|案件工作区|项目工作区|案卷夹)/,
  /(为|给).{0,14}(案件|这个案子|案子|项目|事项).{0,10}(建|创建|新建|开).{0,4}工作区/,
];
const EDIT_EN = [
  /\b(edit|revise|modify|update|change|replace|delete|insert|redline|mark\s+up|tracked\s+change)\b/,
  /\b(document|agreement|contract|clause|section|paragraph|schedule|exhibit|term|wording|draft)\b/,
];
const EDIT_ZH = [
  /(把|将|对).{0,24}(选中|选定|这段|该段|这句|此句|条款|段落|文本).{0,20}(改成|改为|修改|修订|替换|删除|删掉|改一下|调整)/,
  /(修改|修订|改写|润色|替换|删除).{0,18}(选中|选定|段落|条款|文本|句子|这份|这段)/,
];
const GENERATE_EN = [
  /\b(draft|generate|create|prepare|write|produce|make)\b/,
  /\b(document|agreement|contract|nda|notice|letter|policy|resolution|template|deed|lease|sow|statement\s+of\s+work)\b/,
];
const GENERATE_ZH = [
  /(起草|撰写|拟定|写一份|写个|写一个|生成一份|生成个|制作).{0,24}(起诉状|答辩状|律师函|代理词|提纲|意见书|草稿|文书|合同|协议|通知|函|报告|大纲)/,
  /(起草|撰写|写一份|写个|生成).{0,10}(草稿|文稿|文书)/,
];
const SEARCH_EN = /\b(search|find|look\s+up|source|sources|indexed|rag|across|all\s+(documents|files|contracts)|what\s+do|which\s+(documents|files)|where\s+(does|do))\b/;
const SEARCH_ZH = /(查一下|查一查|查询|检索|搜索|查找|找一下|找找|有没有类似|法条|判例|判决|案例)/;

const both = (patterns, text) => patterns.every((pattern) => pattern.test(text));

/**
 * 六意图规则判定（纯函数）。
 * @param {string | null | undefined} userMessage
 * @param {{ hasActiveInterview?: boolean }} [options]
 * @returns {{ type: 'fill' | 'project' | 'edit' | 'generate' | 'search' | 'general' }}
 */
export function detectChatIntent(userMessage, options = {}) {
  const text = typeof userMessage === 'string' ? userMessage.trim() : '';
  if (!text) return { type: 'general' };
  const lower = text.toLowerCase();
  const hasActiveInterview = options?.hasActiveInterview === true;

  // 1) fill：仅活模板问答态；无活问答态时命中填充信号一律回 general。
  if (FILL_KEY_VALUE.test(text) || FILL_VERB.test(text)) {
    return { type: hasActiveInterview ? 'fill' : 'general' };
  }
  // 2) project：建议建工作区（仅建议）。
  if (both(PROJECT_EN, lower) || PROJECT_ZH.some((pattern) => pattern.test(text))) {
    return { type: 'project' };
  }
  // 3) edit：要求选中版本/选中文本（仅建议）。
  if (both(EDIT_EN, lower) || EDIT_ZH.some((pattern) => pattern.test(text))) {
    return { type: 'edit' };
  }
  // 4) generate：建议起草草稿（仅建议）。
  if (both(GENERATE_EN, lower) || GENERATE_ZH.some((pattern) => pattern.test(text))) {
    return { type: 'generate' };
  }
  // 5) search：走现案件/知识查询。
  if (SEARCH_EN.test(lower) || SEARCH_ZH.test(text)) {
    return { type: 'search' };
  }
  // 6) general：原聊天。
  return { type: 'general' };
}

/** 取某意图的范围/提示/方法；未知意图按 general。 */
export function intentAdvice(intent) {
  return INTENT_ADVICE[intent] ?? INTENT_ADVICE.general;
}
