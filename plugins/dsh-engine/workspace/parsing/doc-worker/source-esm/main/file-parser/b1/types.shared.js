/**
 * B1 解析扩展的统一类型（PPTX / CSV / HTML / EPUB）。
 *
 * 定位：v0.2 B1 的「纯解析层」——输入字节流，输出统一文本块与锚点，
 * 不依赖 Electron、数据库、文件系统与网络；导入入口接线（白名单/扫描/准入）
 * 在 M1 稳定后另行接入，并由 `b1ImportSettings` 的特性开关隔离。
 *
 * 锚点口径沿用现有 NormalizedDocument 的「页/段/行/行号」思路：
 * - PPTX：slideNumber
 * - CSV：rowNumber（1 基，含表头）
 * - HTML：lineStart/lineEnd（1 基行号）+ headingLevel
 * - EPUB：chapterIndex + 章内 lineStart/lineEnd
 */
export class B1ParseError extends Error {
    code;
    fileName;
    constructor(code, message, fileName) {
        super(message);
        this.code = code;
        this.fileName = fileName;
        this.name = 'B1ParseError';
    }
}
/** 单个文档默认正文上限（字符）：防止异常大表/长文占满主进程内存 */
export const B1_DEFAULT_MAX_CHARS = 2_000_000;
/**
 * 文档构建器：统一维护 content、字符偏移、块序号、截断与警告。
 *
 * 所有格式共用同一套偏移计算，避免各解析器各算一套导致锚点漂移。
 * 达到上限后停止追加块，并只保留一条 TRUNCATED 警告。
 */
export class B1DocumentBuilder {
    format;
    mimeType;
    maxChars;
    parts = [];
    blocks = [];
    warningList = [];
    warningCodes = new Set();
    truncated = false;
    length = 0;
    constructor(format, mimeType, maxChars = B1_DEFAULT_MAX_CHARS) {
        this.format = format;
        this.mimeType = mimeType;
        this.maxChars = maxChars;
    }
    get contentLength() {
        return this.length;
    }
    get isTruncated() {
        return this.truncated;
    }
    /** 追加一个文本块；返回 false 表示已截断、调用方应停止追加 */
    addBlock(type, text, anchor) {
        if (this.truncated)
            return false;
        const normalized = text.replace(/\r\n?/g, '\n').trim();
        if (normalized.length === 0)
            return true;
        const separator = this.parts.length > 0 ? 1 : 0;
        let value = normalized;
        if (this.length + separator + value.length > this.maxChars) {
            const budget = Math.max(0, this.maxChars - this.length - separator);
            value = value.slice(0, budget);
            this.truncated = true;
            this.addWarning('TRUNCATED', `正文超过 ${this.maxChars} 字符上限，已截断`);
        }
        if (value.length === 0)
            return false;
        const start = this.length + separator;
        this.parts.push(value);
        this.blocks.push({
            type,
            index: this.blocks.length,
            text: value,
            charStart: start,
            charEnd: start + value.length,
            anchor
        });
        this.length = start + value.length;
        return !this.truncated;
    }
    /** 追加警告（同码去重，避免逐行重复刷屏） */
    addWarning(code, message) {
        if (this.warningCodes.has(code))
            return;
        this.warningCodes.add(code);
        this.warningList.push({ code, message });
    }
    hasWarning(code) {
        return this.warningCodes.has(code);
    }
    build(metadata) {
        const content = this.parts.join('\n');
        return {
            format: this.format,
            mimeType: this.mimeType,
            content,
            charCount: content.length,
            blocks: this.blocks,
            warnings: this.warningList,
            metadata
        };
    }
}
