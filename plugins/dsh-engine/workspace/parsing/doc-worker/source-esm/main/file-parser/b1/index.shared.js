/**
 * B1 解析入口（纯函数）：按扩展名分派到 PPTX / CSV / HTML / EPUB 适配器。
 *
 * 注意：本模块**不接入**现有导入白名单（`EXTENSION_PARSER_TYPES`）与扫描/准入链路。
 * 接线在 M1 导入入口稳定后进行，并由 `src/shared/b1ImportSettings.ts` 的特性开关隔离；
 * 在接线前，本模块只作为可单测的纯解析能力存在。
 */
import { B1ParseError } from './types.shared.js';
import { parsePptxBuffer } from './pptxParser.shared.js';
import { parseCsvBuffer } from './csvParser.shared.js';
import { parseHtmlBuffer } from './htmlParser.shared.js';
import { parseEpubBuffer } from './epubParser.shared.js';
export { B1ParseError } from './types.shared.js';
/** B1 支持的全部扩展名（接线时由此派生白名单，避免两处漂移） */
export const B1_SUPPORTED_EXTENSIONS = ['.pptx', '.csv', '.html', '.htm', '.epub'];
/** 扩展名 → 格式（不受支持返回 null；大小写不敏感） */
export function resolveB1Format(fileName) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.pptx'))
        return 'pptx';
    if (lower.endsWith('.csv'))
        return 'csv';
    if (lower.endsWith('.html') || lower.endsWith('.htm'))
        return 'html';
    if (lower.endsWith('.epub'))
        return 'epub';
    return null;
}
/** 是否 B1 支持的扩展名 */
export function isB1SupportedFile(fileName) {
    return resolveB1Format(fileName) !== null;
}
/**
 * 解析 B1 格式文件缓冲区。
 *
 * @throws B1ParseError 不支持的类型 / 空文件 / 空内容 / 损坏 / DRM
 */
export function parseB1Buffer(buffer, fileName, maxChars) {
    switch (resolveB1Format(fileName)) {
        case 'pptx':
            return parsePptxBuffer(buffer, fileName, maxChars);
        case 'csv':
            return parseCsvBuffer(buffer, fileName, maxChars);
        case 'html':
            return parseHtmlBuffer(buffer, fileName, maxChars);
        case 'epub':
            return parseEpubBuffer(buffer, fileName, maxChars);
        default:
            throw new B1ParseError('UNSUPPORTED_TYPE', `不是 B1 支持的格式: ${fileName}`, fileName);
    }
}
