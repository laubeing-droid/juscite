/**
 * B2 会话导出 Markdown 组装（纯函数，B-B2-01）。
 *
 * 来源仓库：juscite-doc-worker-261205-v1.3.7（无许可文件 / NONE — 未授予复制权，见同目录 SOURCE.md，禁止改标为 MIT）
 * 原路径：out-tests/main/services/ai-assistant/conversationExportMarkdown.shared.js（1-150 原样复制）
 *
 * 契约口径（v0.2产品决策 Q5）：
 * - 保留原引用编号 `[n]`，整会话按回答分节、各节独立编号，**不跨消息重排**；
 * - 来源清单默认包含（每节列本条回答的台账），思考耗时默认不含；
 * - 超长会话在后端上限处显式报错，不做静默截断。
 */
/** 后端硬上限：超过即显式报错（前端据 messageCount 提前给「可能需要几十秒」提示） */
export const MAX_CONVERSATION_EXPORT_CHARS = 2_000_000;
const SNIPPET_MAX_CHARS = 160;
export class ConversationExportTooLargeError extends Error {
    actualChars;
    limitChars;
    code = 'conversation_export_too_large';
    constructor(actualChars, limitChars) {
        super(`导出内容 ${actualChars} 字符，超过上限 ${limitChars}`);
        this.actualChars = actualChars;
        this.limitChars = limitChars;
        this.name = 'ConversationExportTooLargeError';
    }
}
function extractMarkerNumber(marker) {
    if (!marker)
        return null;
    const matched = marker.match(/\d+/);
    return matched ? Number(matched[0]) : null;
}
function oneLine(text) {
    return text.replace(/\s+/g, ' ').trim();
}
function formatCitationLine(citation, fallbackIndex) {
    const number = extractMarkerNumber(citation.marker);
    const label = number !== null ? `[${number}]` : `[#${fallbackIndex}]（原回答未标注编号）`;
    const source = citation.sourceLabel
        ? citation.sourceLabel
        : citation.sourceId ?? citation.sourceType;
    const statusSuffix = citation.bindingStatus && citation.bindingStatus !== 'bound'
        ? `（来源状态：${citation.bindingStatus}）`
        : '';
    const snippet = oneLine(citation.snippet);
    const clipped = snippet.length > SNIPPET_MAX_CHARS ? `${snippet.slice(0, SNIPPET_MAX_CHARS)}…` : snippet;
    return `- ${label} ${source}：${clipped}${statusSuffix}`;
}
/** 有编号的按编号升序；无编号的保持原相对顺序，排在有编号之后 */
function orderCitations(citations) {
    const numbered = [];
    const unnumbered = [];
    for (const citation of citations) {
        const value = extractMarkerNumber(citation.marker);
        if (value === null)
            unnumbered.push(citation);
        else
            numbered.push({ citation, value });
    }
    numbered.sort((a, b) => a.value - b.value);
    return [...numbered.map((item) => item.citation), ...unnumbered];
}
function buildSection(section, options) {
    const blocks = [];
    blocks.push(`## 问题 ${section.index}\n\n_导出时间线：${section.questionCreatedAtIso}_\n\n${section.question}`);
    const answerMeta = options.includeThinkingTime && typeof section.durationMs === 'number'
        ? `（思考耗时 ${(section.durationMs / 1000).toFixed(1)}s）`
        : '';
    blocks.push(`## 回答 ${section.index}${answerMeta}\n\n${section.answerMarkdown}`);
    if (options.includeSources && section.citations.length > 0) {
        const lines = orderCitations(section.citations).map((citation, fallbackIndex) => formatCitationLine(citation, fallbackIndex + 1));
        blocks.push(`### 来源清单（回答 ${section.index}）\n\n${lines.join('\n')}`);
    }
    return blocks.join('\n\n');
}
export function buildConversationExportMarkdown(input) {
    if (input.sections.length === 0) {
        return { markdown: '', charCount: 0, sectionCount: 0 };
    }
    const scopeLabel = input.scope === 'conversation' ? '整会话导出' : '单条回答导出';
    const header = [
        `# ${input.title}`,
        `> 导出时间：${input.exportedAtIso}｜范围：${scopeLabel}｜共 ${input.sections.length} 组问答${input.caseName ? `｜案件：${input.caseName}` : ''}`,
        '> 引用编号 [n] 为各回答内原始编号，导出未重排。'
    ].join('\n\n');
    const body = input.sections.map((section) => buildSection(section, input.options)).join('\n\n---\n\n');
    const markdown = `${header}\n\n---\n\n${body}`;
    if (markdown.length > input.options.maxChars) {
        throw new ConversationExportTooLargeError(markdown.length, input.options.maxChars);
    }
    return { markdown, charCount: markdown.length, sectionCount: input.sections.length };
}
/** 预填文件名（决策 Q5：`会话标题_YYYYMMDD`，Windows/Linux 非法字符替换） */
export function buildDefaultExportFileName(title, now) {
    const safe = oneLine(title).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '会话导出';
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${safe}_${y}${m}${d}`;
}
/** 目标路径/内容不合法（router 映射 BAD_REQUEST，不新增错误码 taxonomy） */
export class ConversationExportValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ConversationExportValidationError';
    }
}
/**
 * 按消息时序配对「问题 → 回答」分节：
 * - 排除 system/tool、failed/cancelled 消息；
 * - scope=message 只保留目标回答（messageId 缺省取最后一条）与其前置提问；
 * - 每节 citations 保留原 marker 编号，导出侧不重排。
 */
export function collectExportSections(messages, scope, messageId, readCitations, readAnswerMarkdown) {
    const exportable = messages.filter((message) => (message.role === 'user' || message.role === 'assistant') &&
        message.status !== 'failed' &&
        message.status !== 'cancelled');
    const answers = exportable.filter((message) => message.role === 'assistant');
    let targetAnswer;
    if (scope === 'message') {
        targetAnswer = messageId
            ? answers.find((message) => message.id === messageId)
            : answers[answers.length - 1];
        if (!targetAnswer)
            return [];
    }
    const sections = [];
    let pendingQuestion = null;
    for (const message of exportable) {
        if (message.role === 'user') {
            pendingQuestion = message;
            continue;
        }
        if (scope === 'message' && message.id !== targetAnswer?.id)
            continue;
        sections.push({
            index: sections.length + 1,
            question: pendingQuestion?.content ?? '（本条回答没有前置提问记录）',
            questionCreatedAtIso: toIso(pendingQuestion ? pendingQuestion.createdAt : message.createdAt),
            answerMarkdown: readAnswerMarkdown(message),
            answerCreatedAtIso: toIso(message.createdAt),
            citations: readCitations(message),
            durationMs: undefined
        });
        pendingQuestion = null;
        if (scope === 'message')
            break;
    }
    return sections;
}
function toIso(seconds) {
    const date = seconds instanceof Date ? seconds : new Date(Number(seconds) * 1000);
    return date.toISOString();
}
