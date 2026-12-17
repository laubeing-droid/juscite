/**
 * 单文档检索闭包（Ctrl+F 语义：大小写不敏感、空白折叠，命中回切原文 UTF16 区间）。
 *
 * 来源：review-anchor（AGPL-3.0；克隆
 * `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/review-anchor/20261206_克隆/review-anchor`）
 * `backend/src/lib/chatTools.ts`——normalizeWithMap（原 1207–1225 行段）、
 * normalizeQuery（原 1228–1230 行段）、findInDocumentContent（原 1236–1362 行段）。
 * TS 类型擦除为 JS；SSR write/docIndex/流式事件等后端会话壳未搬（本仓由
 * workspace/documents.js 注入已授权实际文书读取）。
 *
 * P04-W12（A0874）就地修正：原 normalizeWithMap 对「单个 BMP 字符小写后展开成多
 * 个码元」的组合序列（如 İ U+0130 → i + U+0307）逐字符压一层 map，norm 串与
 * origIdx 从此错位，命中回切的原文区间右移。修正为把展开后的每个码元各自映射
 * 回原字符下标——匹配语义不变（仍大小写不敏感、空白折叠），映射恒对齐。
 */

/**
 * 造「空白折叠 + 小写」副本，并返回每个归一化码元 → 原文 UTF16 下标的映射。
 * @param {string} text
 * @returns {{norm: string, origIdx: number[]}}
 */
export function normalizeWithMap(text) {
    const norm = [];
    const origIdx = [];
    let prevSpace = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (/\s/.test(ch)) {
            if (!prevSpace) {
                norm.push(" ");
                origIdx.push(i);
                prevSpace = true;
            }
        } else {
            // 就近修正（原版 ch.toLowerCase() 整体 push 一项，多码元展开时错位）：
            // 展开后的每个码元单独入列，全部映射回同一原字符下标。
            const lower = ch.toLowerCase();
            for (const part of Array.from(lower)) {
                norm.push(part);
                origIdx.push(i);
            }
            prevSpace = false;
        }
    }
    return { norm: norm.join(""), origIdx };
}

export function normalizeQuery(q) {
    return q.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * 在全文里找 query 的全部（非重叠）命中，含逐字原文摘录、上下文与 UTF16 区间。
 * 命中收集到 maxResults 后继续扫描补全 total_matches（truncated 语义）。
 * @param {Object} params
 * @param {string} params.text 已成功读取的全文（读取失败不得调用——零命中只在
 *   成功全文读取后成立）
 * @param {string} params.query
 * @param {number} [params.maxResults=20]
 * @param {number} [params.contextChars=80]
 * @returns {{totalMatches: number, returned: number, truncated: boolean,
 *   hits: Array<{index: number, excerpt: string, context: string, start: number, end: number}>}}
 *   start/end 为原文 UTF16 码元区间（excerpt === text.slice(start, end)）。
 */
export function findInDocumentContent({ text, query, maxResults = 20, contextChars = 80 }) {
    const { norm, origIdx } = normalizeWithMap(text);
    const needle = normalizeQuery(query);
    if (!needle) {
        return { totalMatches: 0, returned: 0, truncated: false, hits: [], emptyQuery: true };
    }

    const hits = [];
    let from = 0;
    while (from <= norm.length - needle.length && hits.length < maxResults) {
        const pos = norm.indexOf(needle, from);
        if (pos < 0) break;
        const endNormPos = pos + needle.length;
        const origStart = origIdx[pos] ?? 0;
        const origEnd =
            endNormPos - 1 < origIdx.length
                ? origIdx[endNormPos - 1] + 1
                : text.length;
        const ctxStart = Math.max(0, origStart - contextChars);
        const ctxEnd = Math.min(text.length, origEnd + contextChars);
        hits.push({
            index: hits.length,
            excerpt: text.slice(origStart, origEnd),
            context:
                (ctxStart > 0 ? "…" : "") +
                text.slice(ctxStart, ctxEnd).replace(/\s+/g, " ").trim() +
                (ctxEnd < text.length ? "…" : ""),
            start: origStart,
            end: origEnd,
        });
        from = pos + Math.max(1, needle.length);
    }

    let totalMatches = hits.length;
    if (hits.length >= maxResults) {
        let probe = from;
        while (probe <= norm.length - needle.length) {
            const pos = norm.indexOf(needle, probe);
            if (pos < 0) break;
            totalMatches++;
            probe = pos + Math.max(1, needle.length);
        }
    }

    return {
        totalMatches,
        returned: hits.length,
        truncated: totalMatches > hits.length,
        hits,
    };
}
