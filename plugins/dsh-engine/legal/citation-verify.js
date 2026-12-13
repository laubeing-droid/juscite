/**
 * 单条/批量引用核验三态叶子（P05-W01/G042，纯编排零 I/O）。
 *
 * fail-closed 口径（G042）：
 * - `ok` 只给精确命中（带正文/版本/源链接）；纯关键词搜索结果只标 `candidate`，永不 ok；
 * - 显式缺条/重名/版本歧义 → `needs_review`（不就近替代用户所指法条）；
 * - 缺权限/失联/未注入来源 → `unverified`（带具名原因）；
 * - 显式零候选（明确缺标题）→ `not_found`；
 * - corpus.lookup/search 由参数注入（现镜像 firstparty 工具或后续法源），本文件不建语料库。
 *
 * verifyBatch 逐条增量执行，随时可取消：取消时保已核/未核分母——
 * 返回 { results, verifiedCount, pendingCount, cancelled }，未核条目以
 * unverified 占位（分母不丢），不自动网上提交。
 */

/**
 * 核验一条引用。
 * @param ref `{ lawName?, articleNo?, wjbs?, asOf?, query? }`
 *   lawName/wjbs 在场 → 走注入 lookup（精确解析链）；仅 query 在场 → 走注入 search（纯关键词）。
 * @param ports `{ lookup(ref), search(query) }`
 *   lookup 返回 `{ status:'ok'|'needs_review'|'not_found'|'unverified', ... }`
 *   （ok 须带 document/articles?/gate?/sourceRef?）；search 返回
 *   `{ kind:'items', items }` 或 `{ kind:'unavailable', reason }`。
 * @returns `{ status, reason?, document?, gate?, validity?, sourceRef?, items?, candidate:true? }`
 */
export async function verifyCitation(ref, ports) {
    const target = ref ?? {};
    const foreign = target.jurisdiction && !/^CN$/i.test(target.jurisdiction)
        || [target.lawName, target.query, target.wjbs].some(value => /\b(?:U\.?\s*S\.?\s*C|CROSS)\b/i.test(value));
    if (foreign || target.primary != null || target.secondary != null || target.reference_type || target.layer || /^llm$/i.test(target.source)) {
        const { primary, secondary, documents = [], ...ref } = target;
        const rows = reconcile(primary ?? [], secondary ?? (primary ? [] : [ref]));
        return { status: 'candidate', candidate: true, candidates: rows.map(row => documentIdentityCandidates(documents, row)) };
    }
    const hasExact = typeof target.lawName === 'string' && target.lawName.trim() !== ''
        || typeof target.wjbs === 'string' && target.wjbs.trim() !== '';
    const query = typeof target.query === 'string' ? target.query.trim() : '';
    if (!hasExact && query === '') {
        return { status: 'unverified', reason: '引用未提供可解析的法律名/WJBS/关键词，无法核验' };
    }
    if (hasExact) {
        if (typeof ports?.lookup !== 'function') {
            return { status: 'unverified', reason: '核验来源（corpus.lookup）未注入，本条未核验' };
        }
        const outcome = await ports.lookup(target);
        const status = outcome?.status;
        if (status === 'ok') {
            return {
                status: 'ok',
                document: outcome.document,
                ...(outcome.articles !== undefined ? { articles: outcome.articles } : {}),
                ...(outcome.gate !== undefined ? { gate: outcome.gate } : {}),
                ...(outcome.validity !== undefined ? { validity: outcome.validity } : {}),
                ...(outcome.sourceRef !== undefined ? { sourceRef: outcome.sourceRef } : {}),
                ...(outcome.article !== undefined ? { article: outcome.article } : {}),
            };
        }
        if (status === 'needs_review' || status === 'not_found') {
            return {
                status,
                ...(outcome.code !== undefined ? { code: outcome.code } : {}),
                ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
                ...(outcome.candidates !== undefined ? { candidates: outcome.candidates } : {}),
                ...(outcome.sourceRef !== undefined ? { sourceRef: outcome.sourceRef } : {}),
            };
        }
        return { status: 'unverified', reason: outcome?.reason ?? '核验来源返回不可用，本条未核验' };
    }
    // 纯关键词：结果只作候选，永不标已核（G042：纯文本检索永不返回 ok）
    if (typeof ports?.search !== 'function') {
        return { status: 'unverified', reason: '核验来源（corpus.search）未注入，本条未核验' };
    }
    const found = await ports.search(query);
    if (found?.kind !== 'items') {
        return { status: 'unverified', reason: found?.reason ?? '关键词检索不可用，本条未核验' };
    }
    return {
        status: 'candidate',
        candidate: true,
        reason: '纯关键词检索结果仅供参考候选，不作为已核验引用',
        items: Array.isArray(found.items) ? found.items : [],
    };
}

/**
 * 批量核验：逐条增量执行，随时可取消。
 * 取消时保分母：已完成条目真实结果原样保留，未完成条目补 unverified 占位，
 * pendingCount=未核条数，cancelled=true。signal 由调用方注入（现 exec.signal）。
 * @returns `{ results, verifiedCount, pendingCount, cancelled }`
 */
export async function verifyBatch(list, ports = {}) {
    const refs = Array.isArray(list) ? list : [];
    const results = [];
    let executed = 0;
    for (const ref of refs) {
        if (ports.signal?.aborted)
            break;
        results.push(await verifyCitation(ref, ports));
        executed += 1;
    }
    const cancelled = executed < refs.length;
    for (let i = executed; i < refs.length; i++) {
        results.push({ status: 'unverified', reason: '批量核验已取消，本条未核验' });
    }
    return {
        results,
        verifiedCount: results.filter((r) => r.status === 'ok').length,
        pendingCount: refs.length - executed,
        cancelled,
    };
}

// UTF-16 code units, [start, end), relative to one body (or named range).
export function overlaps(a, b) {
    return a.start < b.end && b.start < a.end;
}

const hasIdentity = value => Number.isSafeInteger(value) || typeof value === 'string' && value.trim() !== '';

export function reconcile(primary, secondary) {
    const kept = [...primary];
    const isLlm = c => /^llm$/i.test(c.layer ?? c.source);
    const located = c => hasIdentity(c.sourceDocumentId) && hasIdentity(c.revision)
        && hasIdentity(c.reference_type) && Number.isSafeInteger(c.start)
        && Number.isSafeInteger(c.end) && c.start >= 0 && c.start < c.end;
    for (const c of [...secondary].sort((a, b) => isLlm(a) - isLlm(b) || a.start - b.start || a.end - b.end)) {
        if (located(c) && kept.some(k => located(k) && k.sourceDocumentId === c.sourceDocumentId
            && k.revision === c.revision && k.rangeId === c.rangeId && k.story === c.story
            && k.reference_type === c.reference_type && overlaps(k, c))) continue;
        kept.push(c);
    }
    return kept.map(({ confidence, verified, ...c }) => ({
        ...c, status: 'candidate', sourceConfidence: confidence ?? c.sourceConfidence ?? null,
    }));
}

// Only locate the source. Even a unique ID + revision cannot establish semantic support.
export function documentIdentityCandidates(documents, candidate) {
    const { sourceDocumentId, revision } = candidate;
    const matches = hasIdentity(sourceDocumentId) && hasIdentity(revision)
        ? documents.filter(d => d.id === sourceDocumentId && d.revision === revision) : [];
    return {
        ...candidate, status: 'candidate',
        sourceDocument: matches.length === 1 ? { id: sourceDocumentId, revision, title: matches[0].title } : null,
    };
}
