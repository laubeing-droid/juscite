/**
 * 法条引用提取器（纯函数，无 I/O；P05-W01 复制件）。
 *
 * 原件语义照搬：单遍扫描底稿文本，仅识别「《法律名》+ 第X条」成对引用，
 * 按出现偏移升序返回每一处出现，不去重（同一条文多处引用各自成行）；
 * 锚点语义：start 0-based 含、end 0-based 不含、line 1-based。
 *
 * 本件适配（施工单 lawReferenceExtractor.shared.js 条目步骤 2-3）：
 * - 在原正则族上扩三条解析，不改原匹配顺序：
 *   ① 阿拉伯条号（第12条，原形已收，保留）；
 *   ② 全角条号（第１２条——字符类扩 Ｏ-９ 全角段）；
 *   ③ 『条之N』与款/项层级（之N 全角同收；条号后可选吸收「第X款/第X项」层级段）；
 * - 每条结果保 { raw 原文, 法名, 条号结构化字段, span起止 }，原文与结构化 claim 分开；
 * - 返回 { references, unsupportedFormats }：无《》裸条号等不支持形式列
 *   unsupportedFormats（带各自 span），不当全稿无引用（不算已核分母）；
 * - 归一化（normalizeLawName/normalizeArticleNo/buildLawArticleSourceId）单点消费
 *   ../article-lookup.js（本插件合成件，不建第二份）。
 */
import { normalizeArticleNo, normalizeLawName, buildLawArticleSourceId } from '../article-lookup.js';

/**
 * 白名单正则（源串）：仅匹配「《法律名》+ 第X条」相邻（其间只允许空白）的成对引用。
 * - group1：含《》的法律名（《》内部不含换行/书名号，长度 1..60）；
 * - group2：条号（`第X条` 或 `第X条之Y`，X/Y 为中文数字/阿拉伯/全角数字，允许内部空白）；
 * - group3（可选）：款/项层级段（`第X款`/`第X项`/`X款`/`X项`，紧跟条号之后）。
 * 每次调用都 `new RegExp(src, 'g')`，避免模块级实例的 lastIndex 跨调用泄漏。
 */
const LAW_ARTICLE_REFERENCE_PATTERN =
    '(《[^《》\\r\\n]{1,60}》)\\s*'
    + '(第\\s*[〇零一二三四五六七八九十百千万两0-9０-９]+\\s*条(?:之[〇零一二三四五六七八九十百千万两0-9０-９]+)?)'
    + '(\\s*第?\\s*[〇零一二三四五六七八九十百千万两0-9０-９]+\\s*[款项])?';
/** 裸条号（无《》成对法律名）扫描：与成对引用同族但独立捕获，命中且不与成对引用重叠 → unsupportedFormats */
const BARE_ARTICLE_PATTERN =
    '第\\s*[〇零一二三四五六七八九十百千万两0-9０-９]+\\s*条(?:之[〇零一二三四五六七八九十百千万两0-9０-９]+)?';
/** 纯阿拉伯数字（NFKC 折叠后；用于判定条号主数字形态） */
const PURE_DIGIT = /^\d+$/;
/** 数字/全角数字折叠（主数字判定用；不改变原文 raw） */
const DIGIT_FOLD = /[\uFF10-\uFF19]/g;
const foldDigits = (value) => value.replace(DIGIT_FOLD, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));

/**
 * 从一段底稿文本中提取全部「《法律名》+ 第X条」法条引用。
 *
 * @param text 底稿文本（markdown 源码）。非字符串直接返回空计划（永不抛错）。
 * @returns `{ references, unsupportedFormats }`；references 按出现偏移升序（不去重）；
 *          unsupportedFormats 收录裸条号（无《》）出现，不算已核分母。
 */
export function extractLawReferences(text) {
    if (typeof text !== 'string' || text === '')
        return { references: [], unsupportedFormats: [] };
    const regex = new RegExp(LAW_ARTICLE_REFERENCE_PATTERN, 'g');
    const references = [];
    const spans = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
        const raw = match[0];
        const lawName = normalizeLawName(match[1]);
        if (lawName === '')
            continue;
        const articleToken = match[2].replace(/\s+/g, '');
        const paragraphToken = typeof match[3] === 'string' ? match[3].replace(/\s+/g, '') : '';
        // 主数字：去前导「第」后，截取首个「条」之前的内容（忽略其后的「之Y」）；
        // 全角数字先折叠再判数字形态（原文 raw 不动）
        const mainNumber = foldDigits(articleToken.replace(/^第/, '').replace(/条.*$/, ''));
        // 仅当「不带之Y」且主数字为纯阿拉伯数字时走数字索引路径，并规范前导零；
        // 其余（中文条号、或任何含「之Y」的形式）一律保留完整条号形态，避免丢失子条区分：
        // `第188条之一` 绝不能与 `第188条` 归约为同一 sourceId
        const hasSubArticle = articleToken.includes('之');
        const articleInput = !hasSubArticle && PURE_DIGIT.test(mainNumber)
            ? mainNumber.replace(/^0+(?=\d)/, '')
            : articleToken;
        const normalized = normalizeArticleNo(articleInput);
        // 拒绝规则：条号无法归一（如 `第0条`/`第00条`）时该处不入池，避免污染匹配键
        if (normalized.articleNo === null && normalized.articleIndex === null)
            continue;
        const articleNo = normalized.articleNo ?? articleInput;
        const articleIndex = normalized.articleIndex;
        const sourceId = buildLawArticleSourceId({ lawKey: lawName, articleNo, articleIndex });
        if (sourceId === null)
            continue;
        const start = match.index;
        const end = start + raw.length;
        const line = text.slice(0, start).split('\n').length;
        spans.push([start, end]);
        references.push({
            raw,
            lawName,
            lawKey: lawName,
            articleNo,
            articleIndex,
            subArticle: hasSubArticle,
            paragraph: paragraphToken === '' ? null : paragraphToken,
            sourceId,
            anchor: { start, end, line }
        });
    }
    // 裸条号（无《》）：不支持形式单列，不当全稿无引用，也不计入已核分母
    const bareRegex = new RegExp(BARE_ARTICLE_PATTERN, 'g');
    const unsupportedFormats = [];
    let bare;
    while ((bare = bareRegex.exec(text)) !== null) {
        const start = bare.index;
        const end = start + bare[0].length;
        if (spans.some(([s, e]) => start < e && s < end))
            continue; // 已被成对引用覆盖
        const line = text.slice(0, start).split('\n').length;
        unsupportedFormats.push({ raw: bare[0], reason: '无《》法律名成对引用，条号无法可靠归属', anchor: { start, end, line } });
    }
    return { references, unsupportedFormats };
}
