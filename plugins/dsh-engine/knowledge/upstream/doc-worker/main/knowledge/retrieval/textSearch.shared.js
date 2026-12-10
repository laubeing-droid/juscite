/**
 * FTS5 查询串构造 + 中文切分（纯函数，可测试）
 *
 * 背景：FTS5 的 unicode61 分词器只按标点/空白切分，不认中文词边界，
 * 一段无空格的连续汉字会整体成为一个 token（实测平均 7.1 字、最长 31 字），
 * 于是 `"三十万元"` 这样的 phrase 永远落不到 token 边界上，检索恒返回 0 行。
 *
 * 解法（实测方案 b，见 检索中文召回失效与索引耗费实测-2026-10-20.md）：
 * 建索引与查询两侧都把连续 CJK 逐字切开，查询侧再把切分结果包成 phrase。
 * phrase 要求 token 相邻，因此等效于"任意长度中文子串匹配"，
 * 且两字词（原告 / 对账）可用——这正是 trigram 分词器做不到的地方。
 */
function escapeFtsToken(token) {
    return token.replace(/"/g, '""');
}
const MAX_FTS_QUERY_LENGTH = 1000;
/**
 * 需要逐字切分的字符：CJK 统一表意文字（含扩展 A、兼容区）与日文假名。
 * 逐字切开后由 phrase 保证相邻性。
 */
const CJK_CHAR = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
/**
 * 把连续 CJK 字符逐字切开，数字与字母串保持整体，标点/空白作为分隔丢弃。
 *
 * 索引侧与查询侧必须共用本函数：只要两侧切分口径不一致，
 * phrase 里的 token 序列就对不上，会变成"索引里有、查询命不中"的静默错配。
 */
export function segmentCjkForFts(text) {
    return (text
        .replace(CJK_CHAR, ' $& ')
        // 标点、符号等非字母数字字符只作分隔（unicode61 本来也不把它们当 token）
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim());
}
export function buildFtsQuery(query, options = {}) {
    let trimmed = query.trim();
    if (!trimmed)
        return '';
    // 防止超长查询导致 FTS 性能问题
    if (trimmed.length > MAX_FTS_QUERY_LENGTH) {
        trimmed = trimmed.slice(0, MAX_FTS_QUERY_LENGTH);
    }
    const toIndexForm = options.cjkSplit ? segmentCjkForFts : (text) => text;
    const exactTokens = Array.from(new Set(trimmed
        .split(/[\s，。、“”‘’；;,.、:：()（）【】[\]{}<>《》-]+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 2)));
    const exactClauses = exactTokens.map((token) => `"${escapeFtsToken(toIndexForm(token))}"`);
    const phraseClause = `"${escapeFtsToken(toIndexForm(trimmed))}"`;
    // 去重：单个检索词时整句 phrase 与词级 phrase 完全相同，没必要重复两次
    return Array.from(new Set([phraseClause, ...exactClauses])).join(' OR ');
}
