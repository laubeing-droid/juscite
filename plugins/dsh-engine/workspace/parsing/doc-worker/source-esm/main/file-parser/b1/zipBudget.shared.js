/**
 * ZIP 容器预算守卫（PPTX / EPUB 共用，纯函数）。
 *
 * 目的：在真正读取/解压条目前拦住 ZIP 炸弹与异常包——
 * - 条目数超过上限（正常 PPTX/EPUB 远低于 1 万）；
 * - 声明的解压后总字节超过上限（正常教材级 EPUB 也远低于 200MB）。
 *
 * 注意：`header.size` 来自 ZIP 头，可被伪造；这里只做「明显异常」的早停，
 * 真正的文件体积/准入限制仍由导入层（admission）负责。
 */
import { B1ParseError } from './types.shared.js';
export const B1_MAX_ARCHIVE_ENTRIES = 10_000;
export const B1_MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
export function assertArchiveBudget(entries, fileName) {
    if (entries.length > B1_MAX_ARCHIVE_ENTRIES) {
        throw new B1ParseError('MALFORMED_FILE', `ZIP 条目数 ${entries.length} 超过上限 ${B1_MAX_ARCHIVE_ENTRIES}，已拒绝解析`, fileName);
    }
    let totalBytes = 0;
    for (const entry of entries) {
        const size = entry.header?.size;
        if (typeof size !== 'number' || !Number.isFinite(size) || size < 0)
            continue;
        totalBytes += size;
        if (totalBytes > B1_MAX_UNCOMPRESSED_BYTES) {
            throw new B1ParseError('MALFORMED_FILE', `ZIP 解压后体积超过 ${Math.round(B1_MAX_UNCOMPRESSED_BYTES / (1024 * 1024))}MB，已拒绝解析`, fileName);
        }
    }
}
