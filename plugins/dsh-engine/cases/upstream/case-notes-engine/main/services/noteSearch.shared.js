/**
 * v0.3 笔记列表检索纯函数（T1-c）：keyset 游标、limit 钳位、摘要 snippet。
 *
 * 游标口径（contract-1 §0）：`{排序列秒级时间戳}:{id}`，倒序页；
 * snippet 口径（GX 882 第 6 点）：搜索态=FTS 命中后从**原文投影**截取相关片段，
 * 非搜索态=投影前缀；不做高亮标记（v0.3.x）。FTS5 的 snippet() 只能作用于
 * 索引列，而索引列存的是 CJK 逐字切分文本（带空格），直接返回会撕开正文 ——
 * 因此命中行取自 FTS、展示片段回到原文列本地截取：用户可见口径与裁决一致，
 * 实现载体不同（申请材料中已标注）。
 */
import { segmentCjkForFts, buildFtsQuery } from '../knowledge/retrieval/textSearch.shared.js';
export const NOTE_LIST_DEFAULT_LIMIT = 200;
export const NOTE_LIST_MAX_LIMIT = 500;
/** 摘要窗口（字符）：非高亮，仅取相关片段 */
export const NOTE_SNIPPET_WINDOW = 80;
export function clampNoteLimit(limit) {
    if (limit === undefined || !Number.isFinite(limit) || limit <= 0)
        return NOTE_LIST_DEFAULT_LIMIT;
    return Math.min(Math.trunc(limit), NOTE_LIST_MAX_LIMIT);
}
/** 游标 = `${排序列整秒}:${id}`；非法输入返回 null（调用方按首页处理，不报错） */
export function decodeNoteCursor(cursor) {
    if (!cursor)
        return null;
    const split = cursor.lastIndexOf(':');
    if (split <= 0 || split === cursor.length - 1)
        return null;
    const sortSeconds = Number(cursor.slice(0, split));
    if (!Number.isInteger(sortSeconds) || sortSeconds < 0)
        return null;
    return { sortSeconds, id: cursor.slice(split + 1) };
}
export function encodeNoteCursor(sortSeconds, id) {
    return `${sortSeconds}:${id}`;
}
export { segmentCjkForFts, buildFtsQuery };
/**
 * 搜索态摘要：定位第一个命中的检索词（原文优先，退化到分词首 token），
 * 取窗口内片段并加省略号；定位不到回落前缀口径。
 */
export function buildNoteSearchSnippet(content, query) {
    const normalizedQuery = query.normalize('NFC').trim();
    if (content.length === 0)
        return '';
    if (normalizedQuery.length === 0)
        return prefixSnippet(content);
    const lowerContent = content.toLowerCase();
    const direct = lowerContent.indexOf(normalizedQuery.toLowerCase());
    const tokenHit = firstTokenHit(lowerContent, normalizedQuery);
    const index = direct >= 0 ? direct : tokenHit;
    if (index < 0)
        return prefixSnippet(content);
    const start = Math.max(0, index - Math.floor(NOTE_SNIPPET_WINDOW / 2));
    const end = Math.min(content.length, index + Math.floor(NOTE_SNIPPET_WINDOW / 2));
    const body = content.slice(start, end).replace(/\s+/g, ' ').trim();
    return `${start > 0 ? '…' : ''}${body}${end < content.length ? '…' : ''}`;
}
function firstTokenHit(lowerContent, query) {
    for (const token of query.split(/\s+/)) {
        if (token.length < 2)
            continue;
        const at = lowerContent.indexOf(token.toLowerCase());
        if (at >= 0)
            return at;
    }
    return -1;
}
/** 非搜索态：投影前缀截取（不含换行撕裂） */
export function prefixSnippet(content) {
    const flat = content.replace(/\s+/g, ' ').trim();
    if (Array.from(flat).length <= NOTE_SNIPPET_WINDOW)
        return flat;
    return `${Array.from(flat).slice(0, NOTE_SNIPPET_WINDOW).join('')}…`;
}
