/**
 * Chunking 模块类型定义
 *
 * Chunk 是检索与引用最小单位，不是文档摘要单位
 * 一个 Chunk 必须可独立进入上下文组装
 */
// ─────────────────────────────────────────────────────────────────────────────
// Chunking 模式
// ─────────────────────────────────────────────────────────────────────────────
/** Chunking 模式 */
export var ChunkingMode;
(function (ChunkingMode) {
    /** 通用分块：适用于 txt、markdown、笔记、AI 结果等 */
    ChunkingMode["GENERAL"] = "general";
    /** 法律文本分块：适用于起诉状、答辩状、合同、判决书等 */
    ChunkingMode["LEGAL"] = "legal";
})(ChunkingMode || (ChunkingMode = {}));
/** 默认 Chunking 选项 */
export const DEFAULT_CHUNKING_OPTIONS = {
    minChars: 500,
    maxChars: 1500,
    minChunkChars: 100,
    chunkingStrategy: 'flat',
    targetParentChars: 2000,
    targetChildChars: 400
};
// ─────────────────────────────────────────────────────────────────────────────
// 类型守卫
// ─────────────────────────────────────────────────────────────────────────────
/** 检查是否为法律文档类型 */
export function isLegalDocumentType(documentType) {
    return (documentType === 'contract' ||
        documentType === 'complaint' ||
        documentType === 'defense' ||
        documentType === 'judgment');
}
/** 检查 ChunkType 是否有效 */
export function isValidChunkType(type) {
    return ['general', 'legal_clause', 'evidence', 'table', 'header', 'attachment'].includes(type);
}
/** 检查 LocatorType 是否有效 */
export function isValidLocatorType(type) {
    return [
        'pdf_page',
        'word_paragraph',
        'text_line',
        'excel_sheet_range',
        'markdown_heading',
        'table_row'
    ].includes(type);
}
// ─────────────────────────────────────────────────────────────────────────────
// Token 估算工具
// ─────────────────────────────────────────────────────────────────────────────
/**
 * 估算文本的 Token 数
 * 中文约 0.5 token/字，英文约 0.25 token/字
 * 这是简化估算，实际应使用 tiktoken 但在 Electron 中可能有 native binding 问题
 */
export function estimateTokenCount(text) {
    // 区分中文字符和其他字符
    const chineseChars = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const otherChars = text.length - chineseChars;
    // 中文约 0.5 token/字，英文/其他约 0.25 token/字
    return Math.ceil(chineseChars * 0.5 + otherChars * 0.25);
}
// ─────────────────────────────────────────────────────────────────────────────
// 辅助函数
// ─────────────────────────────────────────────────────────────────────────────
/**
 * 从 ContentBlock 类型推断 LocatorType
 */
export function inferLocatorType(blockType) {
    switch (blockType) {
        case 'page':
            return 'pdf_page';
        case 'paragraph':
            return 'word_paragraph';
        case 'heading':
            return 'markdown_heading';
        case 'table_row':
            return 'table_row';
        case 'excel_sheet_summary':
        case 'excel_table_row':
        case 'excel_table_summary':
        case 'excel_table_note':
            return 'excel_sheet_range';
        case 'line':
        default:
            return 'text_line';
    }
}
/**
 * 从 ContentBlock 类型推断 ChunkType
 */
export function inferChunkType(blockType, metadata) {
    if (metadata?.isEvidence)
        return 'evidence';
    if (metadata?.isTable ||
        ['excel_table_row', 'excel_table_summary', 'excel_table_note'].includes(blockType))
        return 'table';
    if (metadata?.isHeader || blockType === 'heading' || blockType === 'excel_sheet_summary')
        return 'header';
    if (metadata?.clauseNumber)
        return 'legal_clause';
    return 'general';
}
/**
 * 提取锚点文本（用于 Position 的 anchorText）
 * 取内容的前 100 字符，去除换行和多余空格
 */
export function extractAnchorText(content, maxLength = 100) {
    const cleaned = content.replace(/\s+/g, ' ').trim();
    if (cleaned.length <= maxLength)
        return cleaned;
    return cleaned.slice(0, maxLength) + '...';
}
/**
 * 提取预览文本（用于 Position 的 previewText）
 * 取内容的前 100 字符
 */
export function extractPreviewText(content, maxLength = 100) {
    if (content.length <= maxLength)
        return content;
    return content.slice(0, maxLength) + '...';
}
