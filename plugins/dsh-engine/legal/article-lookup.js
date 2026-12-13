/**
 * 法条外部回查与引用归一化（P05-W01/A0299 合成件）。
 *
 * 合成来源（登记见 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * - lawSearchExternal.shared.js 六个导出函数
 *   （candidateBindingsForMode / pickModeBinding / buildExternalSearchInput /
 *     parseExternalSearchResult / createArticleLookupCache /
 *     resolveExternalArticleLookup）原函数体照搬，含其内部纯助手；
 * - lawLibrarySearch.shared.js 的 normalizeLawName / normalizeArticleNo 与
 *   lawReferenceNormalizer.shared.js 的 buildLawArticleSourceId /
 *   parseLawArticleSourceId（verify/ 下两件与条文归一共同消费，单点实现）。
 *
 * 与原形的差异（施工单 article-lookup.js 条目步骤 2-4）：
 * - 外部运输不再取 tool.call，改为参数注入 callTool(sourceId, toolId, args, signal)
 *   ——由 index.js 实现（现 /v1/runtime/mcp/catalog 与 mcp/call），本文件不含 HTTP 代码；
 * - 端点可用性探测改为参数注入 listEndpointTools(endpointId)（index.js 经 catalog 解析）；
 * - 缓存键在原 source 基础上加实际 endpointId/toolId/来源版本/显式 as_of；
 *   失败与未收录不缓存（原语义保留）；成功快照标采集时点 collectedAt；
 * - withTimeout 只停止等待；真实中断沿注入 signal 进入 callTool 运输；
 * - 法规检索端点池在本文件按承接候选闭集具名（原 LAW_SEARCH_ENDPOINT_POOL 的
 *   端点 id 集合；本模块不 import 原仓 dataSources）。
 */

// ── 引用归一化（lawLibrarySearch.shared.js / lawReferenceNormalizer.shared.js 原形照搬） ──

/**
 * 归一化法律名：去书名号等成对括号、去全部空白并做 NFKC 归一。
 * 例：`《中华人民共和国民法典》` → `中华人民共和国民法典`。
 */
export function normalizeLawName(name) {
    if (typeof name !== 'string')
        return '';
    return name
        .normalize('NFKC')
        .replace(/\s+/g, '')
        .replace(/[《》〈〉【】\[\]（）()「」『』]/g, '')
        .trim();
}

/**
 * 归一化条号：纯阿拉伯数字 → { articleIndex, articleNo: null }；
 * 其他 → { articleNo, articleIndex: null }；空/`0`/非法 → 两者均为 null。
 * 归一前先去除书名号与全部空白。
 */
export function normalizeArticleNo(articleNo) {
    const cleaned = typeof articleNo === 'string' ? articleNo.replace(/[《》\s]/g, '') : '';
    if (cleaned === '')
        return { articleNo: null, articleIndex: null };
    if (/^\d+$/.test(cleaned)) {
        const index = Number.parseInt(cleaned, 10);
        return { articleNo: null, articleIndex: index > 0 ? index : null };
    }
    return { articleNo: cleaned, articleIndex: null };
}

/** law_article sourceId 命名空间前缀（= 引用 sourceType）。 */
export const LAW_ARTICLE_SOURCE_ID_PREFIX = 'law_article';

/**
 * 构造 law_article 引用 sourceId（`law_article|{lawKey}|{articleNo}|{articleIndex}`）。
 * 任一必要段缺失或含 `|` 时返回 null（该条不入池）。
 */
export function buildLawArticleSourceId(key) {
    const lawKey = normalizeLawName(String(key?.lawKey ?? ''));
    if (lawKey === '' || lawKey.includes('|'))
        return null;
    const cleanedArticleNo = String(key?.articleNo ?? '').replace(/[《》\s]/g, '');
    const normalizedArticle = normalizeArticleNo(cleanedArticleNo);
    const articleNo = normalizedArticle.articleNo ?? cleanedArticleNo;
    if (articleNo === '' || articleNo.includes('|'))
        return null;
    const articleIndex = typeof key?.articleIndex === 'number' && Number.isFinite(key.articleIndex)
        ? String(key.articleIndex)
        : '';
    return `${LAW_ARTICLE_SOURCE_ID_PREFIX}|${lawKey}|${articleNo}|${articleIndex}`;
}

/**
 * 解析 law_article 引用 sourceId，还原出归一化法律名与条号（构造时已归一，稳定往返）。
 */
export function parseLawArticleSourceId(sourceId) {
    if (typeof sourceId !== 'string' || sourceId === '')
        return null;
    const segments = sourceId.split('|');
    if (segments.length !== 4)
        return null;
    if (segments[0] !== LAW_ARTICLE_SOURCE_ID_PREFIX)
        return null;
    const lawKey = segments[1];
    const articleNo = segments[2];
    if (lawKey === '' || articleNo === '')
        return null;
    return { lawKey, articleNo };
}

/**
 * 条文可比较键（跨中文/数字/全角/子条形态单点归一）：
 * - 主条（任一形态）→ `i:<阿拉伯序号>`（第十二条/第12条/第１２条 同键）；
 * - 子条 → `i:<主条>-s:<子序>`（`第188条之一` 与 `第188条之1` 同键；主条键绝不与之混同）；
 * - 不可解析 → `t:<NFKC 原串>`（不猜）。
 */
export function lawArticleKey(articleNo) {
    const raw = String(articleNo ?? '').normalize('NFKC').replace(/[《》\s]/g, '');
    if (raw === '')
        return '';
    const subMatch = /之(.+)$/.exec(raw);
    if (subMatch) {
        const main = chineseArticleNoToIndex(raw.slice(0, subMatch.index + 1));
        const sub = chineseArticleNoToIndex(`第${subMatch[1]}条`);
        if (main === null || sub === null)
            return `t:${raw.normalize('NFKC')}`;
        return `i:${main}-s:${sub}`;
    }
    const idx = chineseArticleNoToIndex(raw);
    if (idx !== null)
        return `i:${idx}`;
    const normalized = normalizeArticleNo(raw);
    return `t:${normalized.articleNo ?? raw.normalize('NFKC')}`;
}

// ── 工具名常量（lawSearchExternal.shared.js 原形） ──
/** 法宝法律智能检索端点（get_article + search_article） */
const PKULAW_LAW_SEARCH_ENDPOINT = 'pkulaw-law-search';
const PKULAW_GET_ARTICLE_TOOL = 'get_article';
const PKULAW_SEARCH_ARTICLE_TOOL = 'search_article';
/** 法宝法条关键词定位端点（get_law_item_content） */
const PKULAW_LAW_ITEM_KEYWORD_ENDPOINT = 'pkulaw-law-item-keyword';
const PKULAW_GET_LAW_ITEM_CONTENT_TOOL = 'get_law_item_content';
/** 法宝法规关键词检索端点（get_law_list） */
const PKULAW_LAW_KEYWORD_ENDPOINT = 'pkulaw-law-keyword';
const PKULAW_GET_LAW_LIST_TOOL = 'get_law_list';
/** 元典法规端点（三模式兜底） */
const YUANDIAN_LAW_ENDPOINT = 'yuandian-law';
export const YUANDIAN_ARTICLE_DETAIL_TOOL = 'yuandian_get_legal_article_detail';
const YUANDIAN_SEMANTIC_SEARCH_TOOL = 'yuandian_semantic_search_legal_articles';
const YUANDIAN_LAW_SEARCH_TOOL = 'yuandian_search_laws_and_regulations';

/**
 * 各模式的承接端点候选序（法宝 > 元典）。装配层按序取第一个「端点可路由且含该工具」者承接；
 * 全部候选不可用 → 该模式明示失败、不回落本地库。
 */
const MODE_ENDPOINT_CANDIDATES = {
    lookup: [
        { endpointId: PKULAW_LAW_SEARCH_ENDPOINT, toolName: PKULAW_GET_ARTICLE_TOOL, source: 'pkulaw' },
        {
            endpointId: PKULAW_LAW_ITEM_KEYWORD_ENDPOINT,
            toolName: PKULAW_GET_LAW_ITEM_CONTENT_TOOL,
            source: 'pkulaw'
        },
        {
            endpointId: YUANDIAN_LAW_ENDPOINT,
            toolName: YUANDIAN_ARTICLE_DETAIL_TOOL,
            source: 'yuandian'
        }
    ],
    search_articles: [
        {
            endpointId: PKULAW_LAW_SEARCH_ENDPOINT,
            toolName: PKULAW_SEARCH_ARTICLE_TOOL,
            source: 'pkulaw'
        },
        {
            endpointId: YUANDIAN_LAW_ENDPOINT,
            toolName: YUANDIAN_SEMANTIC_SEARCH_TOOL,
            source: 'yuandian'
        }
    ],
    search_laws: [
        {
            endpointId: PKULAW_LAW_KEYWORD_ENDPOINT,
            toolName: PKULAW_GET_LAW_LIST_TOOL,
            source: 'pkulaw'
        },
        { endpointId: YUANDIAN_LAW_ENDPOINT, toolName: YUANDIAN_LAW_SEARCH_TOOL, source: 'yuandian' }
    ]
};

/** 法规检索类端点池（承接候选闭集的去重端点 id 集；替代原 dataSources 池常量） */
const LAW_SEARCH_ENDPOINT_POOL = [
    ...new Set(Object.values(MODE_ENDPOINT_CANDIDATES).flat().map((binding) => binding.endpointId)),
];

/** 取某模式的承接端点候选序（只读副本，供装配层按序解析可用性） */
export function candidateBindingsForMode(mode) {
    return MODE_ENDPOINT_CANDIDATES[mode];
}

/**
 * 按可用性谓词在候选序内解析承接绑定（纯函数，可用性判定由装配层注入）。
 * @returns 第一个可用者；无可用者 → undefined（该模式明示失败）。
 */
export function pickModeBinding(mode, isAvailable) {
    return MODE_ENDPOINT_CANDIDATES[mode].find(isAvailable);
}

/**
 * 构造（模式 × 来源）工具入参（严格对齐各工具 inputSchema）。
 * lookup 映射供引用回查复用（同一 binding + query）。
 */
export function buildExternalSearchInput(binding, query) {
    if (binding.source === 'yuandian') {
        switch (binding.toolName) {
            case YUANDIAN_ARTICLE_DETAIL_TOOL:
                // reference_date 不传 = 当前有效版本
                return { regulation_name: query.lawName, article_number: query.articleNo };
            case YUANDIAN_SEMANTIC_SEARCH_TOOL:
                return { query: query.keyword, limit: query.limit };
            case YUANDIAN_LAW_SEARCH_TOOL:
                return { regulation_name: query.lawName, top_k: query.limit };
            default:
                return {};
        }
    }
    switch (binding.toolName) {
        case PKULAW_GET_ARTICLE_TOOL:
            return { title: query.lawName, number: query.articleNo };
        case PKULAW_GET_LAW_ITEM_CONTENT_TOOL: {
            // fatiao `tiao_num` 仅收数字（实测）：中文条号转阿拉伯；转换不可得回落原文（由工具侧校验失败兜底）
            const tiaoNum = chineseArticleNoToIndex(query.articleNo);
            return { title: query.lawName, tiao_num: tiaoNum ?? query.articleNo };
        }
        case PKULAW_SEARCH_ARTICLE_TOOL:
            return { text: query.keyword, size: query.limit };
        case PKULAW_GET_LAW_LIST_TOOL:
            return { title: query.lawName };
        default:
            return {};
    }
}

/** 结构异常（`isError` / 无法解析出可导航负载）时的明示原因 */
export const EXTERNAL_SEARCH_STRUCTURAL_ANOMALY = '外部检索源返回结构异常，本次检索未能完成';

// ── 内部纯函数（lawSearchExternal.shared.js 原形） ──
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function toStringOrEmpty(value) {
    return value === null || value === undefined ? '' : String(value);
}
/** 取记录中首个存在的字符串字段（容错多来源字段名差异）；均缺失 → 空串 */
function pickString(entry, keys) {
    for (const key of keys) {
        const value = entry[key];
        if (typeof value === 'string' && value.trim() !== '')
            return value;
        if (typeof value === 'number')
            return String(value);
        if (Array.isArray(value)) {
            for (const item of value) {
                if (typeof item === 'string' && item.trim() !== '')
                    return item;
                if (typeof item === 'number')
                    return String(item);
            }
        }
    }
    return '';
}
/** 8 位纯数字 → ISO `YYYY-MM-DD`；点分日期 → 连字符；其余非空串原样；缺失留空 */
function normalizeDate(value) {
    if (value === null || value === undefined)
        return '';
    const raw = String(value).trim();
    if (raw === '')
        return '';
    if (/^\d{8}$/.test(raw))
        return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    const dotted = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(raw);
    if (dotted)
        return `${dotted[1]}-${dotted[2].padStart(2, '0')}-${dotted[3].padStart(2, '0')}`;
    return raw;
}
// ── 条号数字转换（fatiao `tiao_num` 仅收数字；中文条号「第一百八十八条」→ 188） ──
const CHINESE_DIGITS = {
    '〇': 0, '零': 0, '一': 1, '二': 2, '两': 2, '三': 3,
    '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9
};
/**
 * 中文/阿拉伯条号 → 阿拉伯序号（`第X条之Y` 取主条号）。不可解析 → null。
 * 导出供条文键匹配（引用条号 × 镜像条号跨中文/数字形态）单点复用。
 */
export function chineseArticleNoToIndex(articleNo) {
    const cleaned = articleNo
        .replace(/[《》\s]/g, '')
        .replace(/^第/, '')
        .replace(/条(?:之[\d〇零一二三四五六七八九十百千万两]*)?$/, '');
    if (cleaned === '')
        return null;
    if (/^\d+$/.test(cleaned)) {
        const parsed = Number.parseInt(cleaned, 10);
        return parsed > 0 ? parsed : null;
    }
    let total = 0;
    let section = 0;
    let digit = 0;
    for (const char of cleaned) {
        const single = CHINESE_DIGITS[char];
        if (single !== undefined) {
            digit = single;
            continue;
        }
        const unit = char === '十' ? 10 : char === '百' ? 100 : char === '千' ? 1000 : char === '万' ? 10000 : null;
        if (unit === null)
            return null;
        if (unit === 10000) {
            total = (total + section + digit) * 10000;
            section = 0;
            digit = 0;
        }
        else {
            section += (digit === 0 ? 1 : digit) * unit;
            digit = 0;
        }
    }
    const value = total + section + digit;
    return value > 0 ? value : null;
}
/** 由条号串派生阿拉伯序号（不可用 → 0） */
function resolveArticleIndex(entry, articleNo) {
    const explicit = pickString(entry, ['number']);
    if (/^\d+$/.test(explicit)) {
        const parsed = Number.parseInt(explicit, 10);
        if (parsed > 0)
            return parsed;
    }
    const articleId = pickString(entry, ['article_id']);
    const suffix = articleId.split('_').pop() ?? '';
    if (/^\d+$/.test(suffix)) {
        const parsed = Number.parseInt(suffix, 10);
        if (parsed > 0)
            return parsed;
    }
    const normalized = normalizeArticleNo(articleNo);
    if (normalized.articleIndex !== null)
        return normalized.articleIndex;
    return chineseArticleNoToIndex(articleNo) ?? 0;
}
/** 组装条文命中（lawKey 由 lawTitle 归一；articleIndex 不可用回落 0） */
function makeArticleHit(fields) {
    const lawTitle = fields.lawTitle.trim();
    const articleNo = fields.articleNo.trim();
    const articleIndex = resolveArticleIndex(fields.entry ?? {}, articleNo);
    const hit = {
        lawKey: normalizeLawName(lawTitle),
        lawTitle,
        articleNo,
        articleIndex,
        partTitle: '',
        content: fields.content,
        promulgatedOn: fields.promulgatedOn,
        effectiveFrom: fields.effectiveFrom,
        effectiveStatus: fields.effectiveStatus
    };
    if (fields.sourceUrl !== '')
        hit.sourceUrl = fields.sourceUrl;
    if (typeof fields.score === 'number' && Number.isFinite(fields.score))
        hit.score = fields.score;
    return hit;
}
/** 组装法律命中 */
function makeLawHit(fields) {
    const lawTitle = fields.lawTitle.trim();
    const hit = {
        lawKey: normalizeLawName(lawTitle),
        lawTitle,
        categoryName: fields.categoryName,
        promulgatedOn: fields.promulgatedOn,
        effectiveFrom: fields.effectiveFrom,
        effectiveStatus: fields.effectiveStatus
    };
    if (fields.sourceUrl !== '')
        hit.sourceUrl = fields.sourceUrl;
    return hit;
}
// ── 元典解析 ──
/**
 * 元典条文条目容器四形态定位；成功响应但无容器（未收录）→ []；无法导航 → null（结构异常）。
 */
function extractYuandianArticleEntries(payload) {
    if (payload === null || payload === undefined)
        return null;
    if (Array.isArray(payload))
        return payload;
    if (!isRecord(payload))
        return null;
    const data = payload.data;
    if (Array.isArray(data))
        return data;
    if (isRecord(data))
        return [data];
    const results = payload.results;
    if (Array.isArray(results))
        return results;
    if (isRecord(results)) {
        const list = results.law_article_list;
        if (Array.isArray(list))
            return list;
        return [];
    }
    return []; // 无 data / results：success:true 但未收录 → 未命中
}
/** 元典法规条目容器定位 */
function extractYuandianLawEntries(payload) {
    if (payload === null || payload === undefined)
        return null;
    if (Array.isArray(payload))
        return payload;
    if (!isRecord(payload))
        return null;
    const data = payload.data;
    if (Array.isArray(data))
        return data;
    if (isRecord(data))
        return [data];
    const results = payload.results;
    if (Array.isArray(results))
        return results;
    if (isRecord(results)) {
        const list = results.law_article_list;
        if (Array.isArray(list))
            return list;
        return [];
    }
    return [];
}
function isYuandianArticleEntry(value) {
    if (!isRecord(value))
        return false;
    return typeof value.content === 'string' || typeof value.article_number === 'string';
}
function parseYuandianArticle(entry) {
    const score = typeof entry.score === 'number' ? entry.score : undefined;
    return makeArticleHit({
        lawTitle: toStringOrEmpty(entry.regulation_name),
        articleNo: toStringOrEmpty(entry.article_number),
        content: toStringOrEmpty(entry.content),
        promulgatedOn: normalizeDate(entry.publication_date),
        effectiveFrom: normalizeDate(entry.effective_date),
        effectiveStatus: toStringOrEmpty(entry.validity_status),
        sourceUrl: toStringOrEmpty(entry.url),
        score,
        entry
    });
}
function parseYuandianLaw(entry) {
    return makeLawHit({
        lawTitle: toStringOrEmpty(entry.regulation_name) || toStringOrEmpty(entry.title),
        categoryName: toStringOrEmpty(entry.primary_effect_level),
        promulgatedOn: normalizeDate(entry.publication_date),
        effectiveFrom: normalizeDate(entry.effective_date),
        effectiveStatus: toStringOrEmpty(entry.validity_status),
        sourceUrl: toStringOrEmpty(entry.url)
    });
}
// ── 法宝解析（law-search 小写约定 + fatiao/law-keyword PascalCase 约定） ──
const PKULAW_TITLE_KEYS = ['title', 'Title', 'law_title', 'regulation_name', 'name', 'lawName'];
const PKULAW_ARTICLE_NO_KEYS = [
    'article_number',
    'number',
    'tiao_num',
    'articleNo',
    'article_no'
];
const PKULAW_CONTENT_KEYS = ['original_text', 'content', 'text', 'fulltext', 'law_content'];
/** 「条号+正文」拼接字段（get_article.article / get_law_item_content.FullText） */
const PKULAW_COMPOUND_TEXT_KEYS = ['article', 'FullText'];
const PKULAW_URL_KEYS = ['url', 'Url', 'source', 'link', 'doc_url'];
const PKULAW_ISSUE_KEYS = ['issue_date', 'IssueDate', 'publication_date', 'publish_date'];
const PKULAW_IMPLEMENT_KEYS = [
    'implement_date',
    'implementation_date',
    'ImplementDate',
    'effective_date',
    'implementDate'
];
const PKULAW_STATUS_KEYS = ['timeliness', 'TimelinessDic', 'validity_status', 'effectiveness'];
const PKULAW_CATEGORY_KEYS = ['category_name', 'Category', 'primary_effect_level', 'lib'];
/**
 * 法宝条目容器定位：
 * `result[]`/`data[]`/`Data[]`→数组、`result{}`/`data{}`/`Data{}`→[单条]、裸数组→原样；
 * `get_article` 命中/未命中均为无容器单条记录（`article` 为串）——非空 → [单条]、空串 → []；
 * 无已识别形态 → null（结构异常，fail-closed 明示失败）。
 */
function extractPkulawEntries(payload) {
    if (payload === null || payload === undefined)
        return null;
    if (Array.isArray(payload))
        return payload;
    if (!isRecord(payload))
        return null;
    for (const key of ['result', 'data', 'Data']) {
        const container = payload[key];
        if (Array.isArray(container))
            return container;
        if (isRecord(container))
            return [container];
    }
    // get_article 单条记录（无容器）：article 空串 = 未命中
    if (typeof payload.article === 'string') {
        return payload.article.trim() !== '' ? [payload] : [];
    }
    return null;
}
function isPkulawEntry(value) {
    return isRecord(value);
}
/** 法宝「第X条　正文」拼接串拆解（非标准前缀保正文、条号留空） */
function splitPkulawCompoundText(text) {
    const trimmed = text.replace(/^[\s　]+/, '');
    const match = /^(第[\d〇零一二三四五六七八九十百千万两]+条(?:之[\d〇零一二三四五六七八九十百千万两]+)?)[\s　]+/.exec(trimmed);
    if (!match)
        return { articleNo: '', content: trimmed.trim() };
    return { articleNo: match[1], content: trimmed.slice(match[0].length).trim() };
}
/** markdown 链接 → 提取 href；普通 URL 原样 */
function extractPkulawUrl(value) {
    const match = /\[[^\]]*\]\(\s*([^)\s]+)\s*\)/.exec(value);
    return match ? match[1] : value;
}
function parsePkulawArticle(entry) {
    const score = typeof entry.score === 'number' ? entry.score : undefined;
    const compoundRaw = pickString(entry, PKULAW_COMPOUND_TEXT_KEYS);
    const compound = compoundRaw !== '' ? splitPkulawCompoundText(compoundRaw) : { articleNo: '', content: '' };
    return makeArticleHit({
        lawTitle: pickString(entry, PKULAW_TITLE_KEYS),
        articleNo: pickString(entry, PKULAW_ARTICLE_NO_KEYS) || compound.articleNo,
        content: pickString(entry, PKULAW_CONTENT_KEYS) || compound.content,
        promulgatedOn: normalizeDate(pickString(entry, PKULAW_ISSUE_KEYS)),
        effectiveFrom: normalizeDate(pickString(entry, PKULAW_IMPLEMENT_KEYS)),
        effectiveStatus: pickString(entry, PKULAW_STATUS_KEYS),
        sourceUrl: extractPkulawUrl(pickString(entry, PKULAW_URL_KEYS)),
        score,
        entry
    });
}
function parsePkulawLaw(entry) {
    return makeLawHit({
        lawTitle: pickString(entry, PKULAW_TITLE_KEYS),
        categoryName: pickString(entry, PKULAW_CATEGORY_KEYS),
        promulgatedOn: normalizeDate(pickString(entry, PKULAW_ISSUE_KEYS)),
        effectiveFrom: normalizeDate(pickString(entry, PKULAW_IMPLEMENT_KEYS)),
        effectiveStatus: pickString(entry, PKULAW_STATUS_KEYS),
        sourceUrl: extractPkulawUrl(pickString(entry, PKULAW_URL_KEYS))
    });
}
// ── MCP 原始返回归一（pkulawRefine.shared.js normalizeMcpRaw 原形照搬；parseExternalSearchResult 依赖） ──
/** null/undefined 统一转空串，其余转字符串 */
function tryJsonParse(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
}
/** payload 为「全部元素含 text 字符串」的 ContentBlock[] 时返回拼接文本，否则 null */
function extractTextBlockArray(payload) {
    if (!Array.isArray(payload) || payload.length === 0)
        return null;
    const parts = [];
    for (const block of payload) {
        if (!isRecord(block) || typeof block.text !== 'string')
            return null;
        parts.push(block.text);
    }
    return parts.join('');
}
/** MCP 桥接原始形态 `[content, artifacts]` → content；其余原样返回 */
function unwrapBridgeOutput(raw) {
    if (Array.isArray(raw) && raw.length === 2 && Array.isArray(raw[1]))
        return raw[0];
    return raw;
}
/**
 * 归一 MCP 工具原始返回为可导航的逻辑负载：
 * 桥接形态 → content；ContentBlock[] → 拼接文本 → JSON 解析；JSON 字符串 → 解析；
 * `isError:true` → null（结构异常）；含 `structuredContent` 时优先取结构化；其余原样返回。
 */
export function normalizeMcpRaw(raw) {
    const payload = unwrapBridgeOutput(raw);
    const blockText = extractTextBlockArray(payload);
    if (blockText !== null)
        return normalizeMcpRaw(tryJsonParse(blockText));
    if (typeof payload === 'string') {
        const parsed = tryJsonParse(payload);
        return parsed === undefined ? payload : normalizeMcpRaw(parsed);
    }
    if (isRecord(payload)) {
        if (payload.isError === true)
            return null;
        if (isRecord(payload.structuredContent))
            return payload.structuredContent;
    }
    return payload;
}

// ── 主入口 ──
/**
 * 解析外部检索工具原始返回为 law_search 既有返回结构（纯函数，永不抛错）。
 *
 * - 结构异常（`isError` / 无法导航 / 法宝无 result·data 容器）→ `{ ok:false, reason }`；
 * - 合法但未命中 → `{ ok:true }` 且对应数组为空（映射「未收录」文案）；
 * - lookup / search_articles → 填充 `articles`；search_laws → 填充 `laws`。
 */
export function parseExternalSearchResult(raw, binding, mode) {
    const payload = normalizeMcpRaw(raw);
    if (payload === null)
        return { ok: false, reason: EXTERNAL_SEARCH_STRUCTURAL_ANOMALY };
    const wantLaws = mode === 'search_laws';
    if (binding.source === 'yuandian') {
        const entries = wantLaws
            ? extractYuandianLawEntries(payload)
            : extractYuandianArticleEntries(payload);
        if (entries === null)
            return { ok: false, reason: EXTERNAL_SEARCH_STRUCTURAL_ANOMALY };
        return wantLaws
            ? { ok: true, articles: [], laws: entries.filter(isRecord).map(parseYuandianLaw) }
            : {
                ok: true,
                articles: entries.filter(isYuandianArticleEntry).map(parseYuandianArticle),
                laws: []
            };
    }
    const entries = extractPkulawEntries(payload);
    if (entries === null)
        return { ok: false, reason: EXTERNAL_SEARCH_STRUCTURAL_ANOMALY };
    const records = entries.filter(isPkulawEntry);
    if (wantLaws) {
        const laws = records.map(parsePkulawLaw).filter((law) => law.lawTitle !== '');
        return { ok: true, articles: [], laws };
    }
    // 空壳条目（条号与正文均空）剔除，避免向模型递送空白条文
    const articles = records
        .map(parsePkulawArticle)
        .filter((hit) => hit.content !== '' || hit.articleNo !== '');
    return { ok: true, articles, laws: [] };
}

// ── 引用角标回查（进程级缓存护栏 + callTool 注入运输） ──
/** 角标回查外部调用超时（与检索/桥接层 30s 口径一致；超时即明示失败，不回落本地库） */
export const ARTICLE_LOOKUP_TIMEOUT_MS = 30_000;
/** 角标回查进程级缓存容量上限（小容量护栏；超出按 FIFO 淘汰最旧条目） */
export const ARTICLE_LOOKUP_CACHE_MAX = 100;
/**
 * 进程级小容量缓存（FIFO 淘汰最旧）。**仅成功命中写入**（编排层保证）；失败/未收录不缓存
 * （可重试）；键含生效源身份（source/endpoint/tool/来源版本/as_of），身份切换后自然 miss。
 */
export function createArticleLookupCache(maxSize) {
    const store = new Map();
    return {
        get: (key) => store.get(key),
        set: (key, article) => {
            if (store.has(key))
                store.delete(key);
            store.set(key, article);
            while (store.size > maxSize) {
                const oldest = store.keys().next();
                if (oldest.done)
                    break;
                store.delete(oldest.value);
            }
        },
        size: () => store.size
    };
}
/** 为 promise 追加超时；超时 reject（由调用方兜底为明示失败，不回落本地库）。只停止等待——真实中断沿注入 signal 走运输层。 */
function withTimeout(promise, timeoutMs) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('external article lookup timeout')), timeoutMs);
        if (typeof timer.unref === 'function')
            timer.unref();
        promise.then((value) => {
            clearTimeout(timer);
            resolve(value);
        }, (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}
/**
 * 切换态角标回查编排（A0299 适配）：
 * deps = { listEndpointTools(endpointId), callTool(sourceId, toolId, args, signal), cache,
 *          timeoutMs?, signal?, asOf?, sourceVersion?, onCallFailure? }
 * 按「lookup 模式 → 承接端点」候选序解析（法宝 > 元典），命中进程级缓存即 0 外部调用；
 * 无 lookup 承接端点但任一法规检索类端点可路由 → `failure` 明示（不回落本地库）；
 * 全池不可路由 → `inactive`（未切换态，由调用方走本地回查）；失败/未收录不缓存（可重试）。
 */
export async function resolveExternalArticleLookup(query, deps) {
    if (typeof deps.foreignLookup === 'function') {
        deps.signal?.throwIfAborted();
        const article = await deps.foreignLookup(query, deps.signal);
        deps.signal?.throwIfAborted();
        return article ? { kind: 'hit', article } : { kind: 'miss' };
    }
    let resolved = null;
    for (const binding of candidateBindingsForMode('lookup')) {
        const tools = await deps.listEndpointTools(binding.endpointId);
        const tool = tools.find((candidate) => candidate.name === binding.toolName);
        if (tool) {
            resolved = {
                binding,
                call: (input) => deps.callTool(binding.endpointId, binding.toolName, input, deps.signal)
            };
            break;
        }
    }
    if (!resolved) {
        // 无 lookup 承接端点：任一法规检索类端点可路由 → 切换态、明示失败；否则未切换态
        for (const endpointId of LAW_SEARCH_ENDPOINT_POOL) {
            const tools = await deps.listEndpointTools(endpointId);
            if (tools.length > 0) {
                return { kind: 'failure', reason: '当前已启用的外部法规数据源不支持条文回查' };
            }
        }
        return { kind: 'inactive' };
    }
    // A0299：缓存键 = 原来源标识 + 实际 endpointId/toolId + 来源版本 + 显式 as_of
    const cacheKey = [
        resolved.binding.source,
        resolved.binding.endpointId,
        resolved.binding.toolName,
        deps.sourceVersion ?? '',
        deps.asOf ?? '',
        query.sourceId
    ].join('|');
    const cached = deps.cache.get(cacheKey);
    if (cached)
        return { kind: 'hit', article: cached };
    const input = buildExternalSearchInput(resolved.binding, {
        lawName: query.lawName,
        articleNo: query.articleNo,
        keyword: '',
        limit: 1
    });
    let raw;
    try {
        raw = await withTimeout(resolved.call(input), deps.timeoutMs ?? ARTICLE_LOOKUP_TIMEOUT_MS);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        deps.onCallFailure?.(message);
        return {
            kind: 'failure',
            reason: message.includes('timeout') ? '外部法规数据源回查超时' : '外部法规数据源回查失败'
        };
    }
    const parsed = parseExternalSearchResult(raw, resolved.binding, 'lookup');
    if (!parsed.ok)
        return { kind: 'failure', reason: '外部法规数据源返回结构异常' };
    const article = parsed.articles[0];
    if (!article)
        return { kind: 'not_found' };
    // 成功快照标采集时点（不被当永远最新）；失败与未收录不缓存
    const snapshot = { ...article, collectedAt: new Date().toISOString() };
    deps.cache.set(cacheKey, snapshot);
    return { kind: 'hit', article: snapshot };
}
