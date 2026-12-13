import { matchesDocumentMetadataFilter, normalizeKnowledgeSearchFilter } from './metadataFilter.shared.js';

export const ACTIVE = `kc.case_id=kd.case_id AND kd.status IN ('indexed','stale','stopped')
    AND kc.index_version=kd.current_index_version`;
export const FROM = 'FROM knowledge_chunks kc JOIN knowledge_documents kd ON kd.id=kc.document_id';
const CASE_TYPES = "'file','document','evidence','case'";
const TYPES = {current_case: CASE_TYPES, case: CASE_TYPES, legal: "'legal','statute'",
    precedent: "'precedent','case_law'"};
TYPES.all = [CASE_TYPES, TYPES.legal, TYPES.precedent].join(',');
const ARTICLE = /第\s*[零〇一二两三四五六七八九十百千0-9]+\s*條|第\s*[零〇一二两三四五六七八九十百千0-9]+\s*条/gu;
const SUBARTICLE = /^\s*之\s*[零〇一二两三四五六七八九十百千0-9]+/u;
export function articleIdentifiers(text) {
    return [...text.matchAll(ARTICLE)].map(match => {
        const tail = text.slice(match.index + match[0].length).match(SUBARTICLE)?.[0] ?? '';
        return (match[0] + tail).replace(/[\s第条條]/gu, '');
    });
}
function decimalCents(number, factor) {
    const [whole, fraction = ''] = number.replace(/[,，]/gu, '').split('.');
    const scale = 10n ** BigInt(fraction.length);
    const cents = BigInt(whole + fraction) * factor * 100n;
    return cents % scale === 0n ? String(cents / scale) : null;
}
export function amountIdentifiers(text) {
    return [...text.matchAll(/(?<![\d.,，])(?:人民币\s*)?(\d+(?:[,，]\d{3})*(?:\.\d+)?)\s*(?:(万|萬|亿|億)(?:\s*[元圆圓])?|[元圆圓])/gu)]
        .map(([, number, unit]) => decimalCents(number, /[亿億]/u.test(unit ?? '') ? 100000000n : unit ? 10000n : 1n));
}

export function materialScope(input) {
    const filter = normalizeKnowledgeSearchFilter(input.filter) ?? {};
    const conditions = [ACTIVE, `kd.source_type IN (${TYPES[input.scope]})`];
    const params = [];
    const add = (sql, ...values) => { conditions.push(sql); params.push(...values); };
    if (input.caseId && ['current_case', 'case', 'all'].includes(input.scope)) add('kc.case_id=? AND kd.case_id=?', input.caseId, input.caseId);
    if (input.scope === 'all' && Array.isArray(input.authorizedCaseIds)) {
        const ids = JSON.stringify(input.authorizedCaseIds);
        add(`(kd.source_type NOT IN (${CASE_TYPES}) OR kd.case_id IN (SELECT value FROM json_each(?)))`, ids);
    }
    if (input.currentDocumentId) add('kd.id=?', input.currentDocumentId);
    if (filter.documentIds) add('kd.id IN (SELECT value FROM json_each(?))', JSON.stringify(filter.documentIds));
    if (filter.documentCategory?.length) add('kd.document_category IN (SELECT value FROM json_each(?))', JSON.stringify(filter.documentCategory));
    if (filter.documentDateFrom) add('kd.document_date>=?', Math.floor(+filter.documentDateFrom / 1000));
    if (filter.documentDateTo) add('kd.document_date<=?', Math.floor(+filter.documentDateTo / 1000));
    if (input.filter?.authority) add("json_valid(kc.metadata) AND json_extract(kc.metadata,'$.authority')=?", input.filter.authority);
    if (input.filter?.sourceRevision) add('kd.source_revision=?', input.filter.sourceRevision);
    if (input.field?.name === 'filename') {
        const column = 'coalesce(kd.source_file_name,kd.title)';
        const { mode, value } = input.field;
        if (mode === 'exact') add(`${column}=?`, value);
        else if (mode === 'wildcard') add(`${column} GLOB ?`, value.replace(/[?\[\]]/gu, char => `[${char}]`));
        else add(`instr(lower(${column}),lower(?))>0`, value);
    }
    const articles = input.filter?.articleId == null ? articleIdentifiers(input.query)
        : [String(input.filter.articleId).replace(/[\s第条條]/gu, '')];
    const amounts = input.filter?.amountCents == null ? amountIdentifiers(input.query) : [String(input.filter.amountCents)];
    return {
        where: conditions.join(' AND '), params, filter, articles, amounts,
        matches(row) {
            if (!matchesDocumentMetadataFilter({
                ...row, documentDate: row.documentDate == null ? null : new Date(row.documentDate * 1000)
            }, filter)) return false;
            const metadata = row.metadata && JSON.parse(row.metadata);
            const articleId = metadata?.articleId == null ? null : String(metadata.articleId).replace(/[\s第条條]/gu, '');
            if (articles.length && !articles.every(article => articleId && /^(?:legal|statute)$/u.test(row.sourceType)
                ? article === articleId : articleIdentifiers(row.content).includes(article))) return false;
            if (amounts.length && !amounts.every(amount => amount !== null && amountIdentifiers(row.content).includes(amount))) return false;
            return true;
        }
    };
}
/** 单次召回窗口上限：再往上放大的边际收益不足以抵消重跑的代价 */
export const MAX_RECALL_LIMIT = 256;
/**
 * 召回轮次游标：负责去重累积与「是否还要再来一轮」的判定。
 *
 * 纯闭包状态，无外部依赖，同步/异步两条路径共用同一份判定逻辑。
 */
function createRecallCursor(options) {
    const seen = new Map();
    // 有过滤时从 4×topK 起步（过滤越严，首轮被丢弃的比例越高），同样受 256 封顶约束
    let limit = options.hasFilter
        ? Math.min(Math.max(options.topK * 4, options.topK), MAX_RECALL_LIMIT)
        : options.topK;
    let done = options.topK <= 0;
    return {
        get limit() {
            return limit;
        },
        get done() {
            return done;
        },
        absorb(rows) {
            for (const row of rows) {
                const key = options.getKey(row);
                // Map 的插入序即首次出现顺序，重复键直接跳过
                if (seen.has(key))
                    continue;
                if (options.isAllowed && !options.isAllowed(row))
                    continue;
                seen.set(key, row);
            }
            // 终止条件只看「数据是否取尽 / 是否触顶 / 是否够数」，不看 hasFilter。
            // hasFilter === false 时首轮窗口就是 topK，只要没有行被 isAllowed 丢弃，
            // 这里必然因 seen.size >= topK 结束，仍是一次召回。
            // 反过来，向量表的 status 残留与 currentDocumentId 约束同样会丢行，
            // 若在这里按 hasFilter 硬短路，就会退回到「静默少给」——正是本 story 要修的缺陷。
            if (rows.length < limit) {
                // 本轮没取满 limit，说明表里已经没有更多行，放大 limit 也不会变多
                done = true;
            }
            else if (limit >= MAX_RECALL_LIMIT) {
                // 已到上限，宁可少给也不无限重跑
                done = true;
            }
            else if (seen.size >= options.topK) {
                // 本轮就凑够了，不必再放大窗口
                done = true;
            }
            else {
                limit = Math.min(limit * 4, MAX_RECALL_LIMIT);
            }
        },
        result() {
            return Array.from(seen.values()).slice(0, options.topK);
        }
    };
}
function isPromiseLike(value) {
    return typeof value.then === 'function';
}
async function collectAsync(cursor, fetch, first) {
    cursor.absorb(await first);
    while (!cursor.done) {
        cursor.absorb(await fetch(cursor.limit));
    }
    return cursor.result();
}
export function collectWithProgressiveRecall(options) {
    const cursor = createRecallCursor(options);
    if (cursor.done) {
        // topK <= 0：按约定不触发召回
        return [];
    }
    const first = options.fetch(cursor.limit);
    if (isPromiseLike(first)) {
        return collectAsync(cursor, options.fetch, first);
    }
    cursor.absorb(first);
    while (!cursor.done) {
        cursor.absorb(options.fetch(cursor.limit));
    }
    return cursor.result();
}

