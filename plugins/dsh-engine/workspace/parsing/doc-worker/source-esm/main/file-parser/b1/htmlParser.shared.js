/**
 * 本地 HTML 解析（纯函数）：编码识别 → 正文抽取 → 行/标题块。
 *
 * 口径（B1 验收 3）：
 * - 编码：BOM → meta charset → UTF-8 严格解码 → GB18030 回退（回退追加 ENCODING_FALLBACK）；
 * - 只剔除脚本/样式/内嵌页/模板/注释，不删 header/footer（本地文书可能是正文）；
 * - 标题优先 `<title>`，退化 `og:title`，再退化文件名；
 * - 每个非空行一个 line 块；heading 额外输出 heading 级别与行号；
 * - 不做任何网络请求（URL 导入属 B1 后续批次，需 O3 法务结论）。
 */
import { B1DocumentBuilder, B1ParseError, B1_DEFAULT_MAX_CHARS } from './types.shared.js';
import { decodeTextBuffer, detectHtmlCharset } from './textDecode.shared.js';
import { extractHtmlText } from './htmlText.shared.js';
export const HTML_MIME_TYPE = 'text/html';
export function parseHtmlBuffer(buffer, fileName = '', maxChars = B1_DEFAULT_MAX_CHARS) {
    if (buffer.length === 0) {
        throw new B1ParseError('EMPTY_FILE', 'HTML 文件为空', fileName);
    }
    const charsetHint = detectHtmlCharset(buffer);
    const decoded = decodeTextBuffer(buffer, charsetHint);
    const extracted = extractHtmlText(decoded.text, maxChars);
    if (extracted.lines.length === 0) {
        throw new B1ParseError('EMPTY_CONTENT', 'HTML 没有可导入的正文', fileName);
    }
    const title = extracted.title || stripFileExtension(fileName);
    const builder = new B1DocumentBuilder('html', HTML_MIME_TYPE, maxChars);
    const headingLevels = new Map();
    for (const heading of extracted.headings) {
        if (heading.lineNumber !== null)
            headingLevels.set(heading.lineNumber, heading.level);
    }
    for (let index = 0; index < extracted.lines.length; index += 1) {
        const lineNumber = index + 1;
        const level = headingLevels.get(lineNumber);
        const keepGoing = builder.addBlock(level ? 'heading' : 'line', extracted.lines[index], {
            lineStart: lineNumber,
            lineEnd: lineNumber,
            ...(level ? { headingLevel: level } : {})
        });
        if (!keepGoing)
            break;
    }
    if (decoded.fallbackUsed) {
        builder.addWarning('ENCODING_FALLBACK', `文件不是有效 UTF-8，已按 ${decoded.encoding} 解码；如出现乱码请转存为 UTF-8 后重试`);
    }
    if (extracted.truncated) {
        builder.addWarning('TRUNCATED', `正文超过 ${maxChars} 字符上限，已截断`);
    }
    return builder.build({
        encoding: decoded.encoding,
        fallbackEncoding: decoded.fallbackUsed,
        title,
        lineCount: extracted.lines.length,
        headingCount: extracted.headings.length
    });
}
function stripFileExtension(fileName) {
    const slash = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
    const base = slash >= 0 ? fileName.slice(slash + 1) : fileName;
    return base.replace(/\.[^.]+$/, '');
}
