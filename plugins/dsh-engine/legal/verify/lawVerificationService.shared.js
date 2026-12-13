/**
 * 法条核验五步管线纯内核（纯逻辑，零 I/O，可被探针以内存假件直测）。
 *
 * AD-6 五步核验管线的编排内核，固定顺序不可变：
 *   1. 提取 —— `extractLawReferences(底稿 markdown)`（复用）；
 *   2. 缓存查证 —— 先读既有核验状态、再读核验沉淀缓存，命中即本地比对（0 法源请求）；
 *   3. 精查 —— 未命中者经注入端口 `search` 取候选，再 `getArticle` 取片段（复用）；
 *   4. 四态判定 —— `judgeCitation(aiKeywords, lookup)`（本文件内判定内核，术语固定）；
 *   5. 持久化并推送 —— 本模块只产出待落库行与推送体，实际落库/推送由组装层完成。
 *
 * 设计约束：
 * - 纯逻辑、零 I/O：数据库、法源客户端、时钟、ID 生成全部经 `VerificationPorts` 注入，
 *   便于单测用内存假件精确覆盖矩阵 8 行（SAVE_TRIGGER / CACHE_HIT / REFINE /
 *   BUDGET_EXCEEDED / IDEMPOTENT_REPEAT / REVERIFIED_RESAVE / EMPTY_DRAFT / CROSS_CASE）。
 * - 核验模式：`task.mode === 'reverify'`（用户显式补核验）时，
 *   `unverified`/`mismatched` 绕过缓存复用重走精查，`verified`/`not_found` 短路复用（0 网络）；
 *   `task.refreshSource === true`（真刷新当前源选项）时既有结论一律不短路，全部重走精查，
 *   保证 verified/not_found 不永久粘滞旧版结论。
 * - 判定所需的「AI 引文关键词」取**锚点所在句子**文本、剔除引用标记后切词（不取整段、
 *   不改用本地条文内容）。
 * - 法源调用预算：`search` 与 `getArticle`/`getByWJBS` 均计入，单任务合计 ≤
 *   `MAX_FLK_CALLS_PER_TASK`；将超时该条标 `unverified`（不抛错）。精查按归一化 `lawKey`
 *   去重，每法仅 1 次 `search`，其下每条引用 1 次 `getArticle`（子条走 `getByWJBS`）。
 * - 四态术语固定（不得引入同义词）：`verified / mismatched / not_found / unverified`。
 * - 端口契约（组装层 index.js 注入，本文件不建第二镜像）：
 *   `{ search(lawKey), getArticle(bbbs, keyword), getByWJBS(bbbs, articleNo), citationGate(row, asOf),
 *      readExisting, readCachedArticle, generateId, now, thresholds?, externalVerify? }`
 *   —— 原 `searchLaws`/`lookupHitDisplay` 端口分别由 `search`/`getArticle` 承接；
 *   `citationGate` = 现 runtime 引用闸结果消费面（效力字段独立判定，见 resolveFromLocal）；
 *   `externalVerify`（可选）自带 `refineFromPkulaw`/`refineFromYuandian` 适配器
 *   （原 import 改注入，四态判定同口径）。
 * - 永不抛错：任何内部异常由调用方（队列）兜底，本模块不做 try/catch 吞错。
 */
import { normalizeLawName } from '../article-lookup.js';
import { extractLawReferences } from './lawReferenceExtractor.shared.js';

// ── 常量 ──
/** 单次核验任务法源调用硬上限（`search` + `getArticle`/`getByWJBS` 均计入） */
export const MAX_FLK_CALLS_PER_TASK = 30;
/** 句边界字符集（锚点所在句子的左右界；边界符本身不计入句子） */
const SENTENCE_BOUNDARY = /[。！？；!?;\n\r]/;
/**
 * 引用标记（《》书名 与 第X条）——判定关键词前剔除。
 * 每次调用都 `new RegExp(..., 'g')` 由 `String.prototype.replace` 内部重置 `lastIndex`。
 */
const CITATION_MARKUP_PATTERN = /《[^《》\r\n]{0,60}》|第\s*[〇零一二三四五六七八九十百千万两0-9]+\s*条(?:之[〇零一二三四五六七八九十百千万两0-9]+)?/g;
/** 关键词最小长度（单字噪声大，剔除） */
const MIN_KEYWORD_LENGTH = 2;
/** 切词后剔除的纯语法停用词（不承载比对信息；不影响矩阵可测性） */
const STOPWORDS = new Set([
    '本条',
    '依照',
    '根据',
    '依据',
    '规定',
    '应当',
    '可以',
    '或者',
    '以及',
    '但是',
    '不得',
    '其他'
]);
/** 默认阈值：最高重叠度 ≥ 0.6 判为 verified */
export const DEFAULT_VERIFY_THRESHOLDS = { overlapThreshold: 0.6 };
/** 片段疑似截断时的固定限制提示串 */
export const TRUNCATION_LIMITATION_NOTE = '命中片段疑似跨条连排截断，内容可能不完整';
/** 具名未核验原因（网络/结构/预算三族，均落 limitationNote） */
const NOTE_SEARCH_UNAVAILABLE = '法源检索不可用（网络/结构异常），本条未核验';
const NOTE_LOOKUP_UNAVAILABLE = '法源取文不可用（网络/结构异常），本条未核验';
const NOTE_BUDGET_BEFORE_SEARCH = '核验调用预算已耗尽（尚未发起法源请求），本条未核验';
const NOTE_BUDGET_AFTER_SEARCH = '核验调用预算已耗尽（已完成法源检索），本条未核验';
const NOTE_SUB_ARTICLE_MISSING = '引用含「之N」子条，法源未能取到该子条完整条号正文（仅主条不冒子条），本条未核验';
const NOTE_EXTERNAL_ADAPTER_MISSING = '外部核验源适配器未注入，本条未核验';
/** 句末标点（片段以之收尾即视为完整） */
const SENTENCE_END_PATTERN = /[。！？；]$/;
/** 截断尾巴（省略号） */
const ELLIPSIS_TAIL_PATTERN = /(\.\.\.|…)$/;

// ── 第 4 步判定内核（verifyJudge 原语义随迁本文件；四态判定唯一实现点） ──
/** 无结论兜底（统一不抛错出口） */
function unverifiedVerdict() {
    return { status: 'unverified', overlapRatio: null, matchedFragment: null, limitationNote: null };
}
/** 从关键词中取可比对者：非字符串或去空白后为空者剔除 */
function usableKeywords(keywords) {
    if (!Array.isArray(keywords))
        return [];
    return keywords
        .filter((k) => typeof k === 'string' && k.trim() !== '')
        .map((k) => k.trim());
}
/** 单片段重叠度：命中关键词数 / 关键词总数 */
function overlapRatioOf(keywords, fragment) {
    if (keywords.length === 0)
        return 0;
    let hit = 0;
    for (const keyword of keywords) {
        if (fragment.includes(keyword))
            hit += 1;
    }
    return hit / keywords.length;
}
/** 片段截断检测：尾省略号或缺失句末标点 → 固定提示串，否则 null */
function limitationOf(fragment) {
    const trimmed = fragment.replace(/\s+$/, '');
    const truncated = ELLIPSIS_TAIL_PATTERN.test(trimmed) || !SENTENCE_END_PATTERN.test(trimmed);
    return truncated ? TRUNCATION_LIMITATION_NOTE : null;
}
/**
 * 判定一条 AI 引文与官方查证结果的一致性，产出四态与比对证据。
 * 运行时非法输入按 `unverified` 兜底，不抛错；`status` 恒为四态之一。
 */
export function judgeCitation(input) {
    if (!input || typeof input !== 'object')
        return unverifiedVerdict();
    const lookup = input.lookup;
    if (!lookup || typeof lookup !== 'object')
        return unverifiedVerdict();
    switch (lookup.kind) {
        case 'not_found':
            return { status: 'not_found', overlapRatio: null, matchedFragment: null, limitationNote: null };
        case 'unavailable':
            return unverifiedVerdict();
        case 'hit': {
            const fragments = Array.isArray(lookup.fragments)
                ? lookup.fragments.filter((f) => typeof f === 'string')
                : [];
            if (fragments.length === 0) {
                return { status: 'not_found', overlapRatio: null, matchedFragment: null, limitationNote: null };
            }
            const keywords = usableKeywords(input.aiKeywords);
            if (keywords.length === 0)
                return unverifiedVerdict();
            let bestRatio = -1;
            let bestFragment = fragments[0];
            for (const fragment of fragments) {
                const ratio = overlapRatioOf(keywords, fragment);
                if (ratio > bestRatio) {
                    bestRatio = ratio;
                    bestFragment = fragment;
                }
            }
            const rawThreshold = input.thresholds?.overlapThreshold;
            const threshold = typeof rawThreshold === 'number' && Number.isFinite(rawThreshold)
                ? rawThreshold
                : DEFAULT_VERIFY_THRESHOLDS.overlapThreshold;
            return {
                status: bestRatio >= threshold ? 'verified' : 'mismatched',
                overlapRatio: bestRatio,
                matchedFragment: bestFragment,
                limitationNote: limitationOf(bestFragment)
            };
        }
        default:
            return unverifiedVerdict();
    }
}

// ── 第 4 步前的文本准备：锚点句子 → 关键词 ──
/**
 * 取锚点所在句子文本：自锚点向左右扩至最近句边界（`。！？；`／换行），边界符本身不计入。
 * 输入非法或锚点越界时安全降级（返回裁剪后的可用片段，不抛错）。
 */
export function extractAnchorSentence(text, anchor) {
    if (typeof text !== 'string' || text === '')
        return '';
    const start = Math.max(0, Math.min(anchor.start, text.length));
    const end = Math.max(start, Math.min(anchor.end, text.length));
    let left = start;
    while (left > 0 && !SENTENCE_BOUNDARY.test(text[left - 1]))
        left -= 1;
    let right = end;
    while (right < text.length && !SENTENCE_BOUNDARY.test(text[right]))
        right += 1;
    return text.slice(left, right).trim();
}
/** 剔除引用标记（《法律名》与「第X条」），仅保留可切词的正文 */
export function stripCitationMarkup(text) {
    if (typeof text !== 'string' || text === '')
        return '';
    return text.replace(CITATION_MARKUP_PATTERN, ' ');
}
/**
 * 从锚点句子派生「AI 引文关键词」：剔引用标记 → NFKC → `Intl.Segmenter` 分词 →
 * 去非词、去短词、去停用词、去重（保序）。
 */
export function deriveVerificationKeywords(text) {
    if (typeof text !== 'string' || text === '')
        return [];
    const stripped = stripCitationMarkup(text).normalize('NFKC');
    const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
    const seen = new Set();
    const keywords = [];
    for (const segment of segmenter.segment(stripped)) {
        if (!segment.isWordLike)
            continue;
        const word = segment.segment.trim();
        if (word.length < MIN_KEYWORD_LENGTH)
            continue;
        if (STOPWORDS.has(word))
            continue;
        if (seen.has(word))
            continue;
        seen.add(word);
        keywords.push(word);
    }
    return keywords;
}
/** 选择取文片段的检索关键词：取最长者（平局取首个）；无可用词返回空串 */
export function pickHitDisplayKeyword(keywords) {
    let best = '';
    for (const keyword of keywords) {
        if (typeof keyword === 'string' && keyword.length > best.length)
            best = keyword;
    }
    return best;
}
/** 恒定降级结果（unverified / not_found 等无证据场景） */
function degradedResult(status, calledOfficial, extra) {
    return {
        lawTitle: '',
        verificationStatus: status,
        officialContentSnapshot: '',
        overlapRatio: null,
        matchedFragment: '',
        limitationNote: '',
        bbbs: '',
        effectiveStatus: '',
        promulgatedOn: '',
        effectiveFrom: '',
        calledOfficial,
        ...extra
    };
}
/** 判定器调用（阈值缺省时不传可选属性） */
function judge(keywords, lookup, thresholds) {
    const aiKeywords = [...keywords];
    return thresholds === undefined
        ? judgeCitation({ aiKeywords, lookup })
        : judgeCitation({ aiKeywords, lookup, thresholds });
}
/** 官方原文快照：优先取最优命中片段，其次取首个命中片段（均为已净化纯文本） */
function resolveSnapshot(verdict, fragments) {
    if (typeof verdict.matchedFragment === 'string' && verdict.matchedFragment !== '') {
        return verdict.matchedFragment;
    }
    return fragments.length > 0 ? fragments[0] : '';
}
/** 官方命中响应 → 判定器入参 */
function toVerifyLookup(result) {
    if (result.kind === 'hit')
        return { kind: 'hit', fragments: result.fragments };
    if (result.kind === 'not_found')
        return { kind: 'not_found' };
    return { kind: 'unavailable' };
}
/** 官方搜索响应 → 任务内缓存结论（按归一化 lawKey 精确匹配标题，不做模糊/位置猜测） */
function interpretSearchResult(result, lawKey) {
    if (result.kind === 'unavailable')
        return { kind: 'unavailable' };
    if (result.kind === 'not_found')
        return { kind: 'not_found' };
    const hit = result.hits.find((candidate) => normalizeLawName(candidate.title) === lawKey);
    return hit ? { kind: 'hit', hit } : { kind: 'not_found' };
}
/**
 * 受预算约束的法源调用：已用量达上限即拒绝（不抛错），由调用方标 `unverified`。
 * 单任务合计 `search` + `getArticle`/`getByWJBS` ≤ `MAX_FLK_CALLS_PER_TASK`。
 */
async function callWithBudget(ctx, invoke) {
    if (ctx.budget.used >= MAX_FLK_CALLS_PER_TASK)
        return { ok: false };
    ctx.budget.used += 1;
    return { ok: true, value: await invoke() };
}
/**
 * 沉淀缓存行的效力判定（A0311 纠正点）：`cached.verificationStatus` 是核验结论，
 * **不得**赋给 `effectiveStatus`；效力只读 sourcePayload 实际效力字段，并经注入的
 * `citationGate`（现 runtime 引用闸消费面）以 asOf 独立判定。
 */
function judgeCachedEffectiveStatus(cached, ctx) {
    const gate = ctx.ports.citationGate(cached, ctx.task.asOf ?? null);
    const effectiveStatus = typeof gate === 'string' ? gate : String(gate?.status ?? '');
    return { effectiveStatus, gate };
}
/** 由既有核验状态复刻一条本地裁决（终局态短路复用；逐字段复刻，不改判定语义） */
function reuseDecided(existing, reusedSource) {
    const common = {
        bbbs: existing.bbbs,
        effectiveStatus: existing.effectiveStatus,
        promulgatedOn: existing.promulgatedOn,
        effectiveFrom: existing.effectiveFrom
    };
    // 切换态同源复用：保留既有行来源（用户所见=真实数据源）；未切换态 → undefined（source='local'）
    const tail = reusedSource !== undefined ? { reusedSource } : {};
    if (existing.status === 'not_found') {
        return {
            lawTitle: '',
            verificationStatus: 'not_found',
            officialContentSnapshot: '',
            overlapRatio: null,
            matchedFragment: '',
            limitationNote: '',
            ...common,
            ...tail
        };
    }
    return {
        lawTitle: '',
        verificationStatus: existing.status,
        officialContentSnapshot: existing.officialContentSnapshot,
        overlapRatio: existing.overlapRatio,
        matchedFragment: existing.matchedFragment,
        limitationNote: existing.limitationNote,
        ...common,
        ...tail
    };
}
/** 第 2 步：缓存查证（既有核验状态 → 沉淀缓存），命中且有可比对内容即本地比对、0 法源请求；否则回落精查 */
function resolveFromLocal(ctx, reference, keywords) {
    const { lawKey, articleNo } = reference;
    // 切换态判据：任一外部核验源可用（注入 externalVerify）→ 现查外部源、沉淀比对旁路、既有行同源复用/跨源重查。
    const externalActive = ctx.ports.externalVerify !== undefined;
    const verifySource = ctx.ports.externalVerify?.source;
    const existingRaw = ctx.ports.readExisting(ctx.task.caseId, lawKey, articleNo);
    // 同源复用/跨源重查：未切换态沿用现状（全部既有行可复用）；切换态仅当既有行 source 与当前核验源一致才复用，
    // 不一致（跨源 / `'local'` / `'flk'`）→ 视为无可复用既有行、重新现查。
    const existing = existingRaw !== null && (!externalActive || existingRaw.source === verifySource)
        ? existingRaw
        : null;
    // 切换态复用既有行时保留其来源（用户所见=真实数据源）；未切换态 → undefined（source='local'）
    const reusedSource = externalActive && existing !== null ? existing.source : undefined;
    // 补核验模式：仅 unverified/mismatched 重走精查；
    // verified/not_found 短路复用既有结论（0 法源请求、结论不变）。
    // A0311 纠正：`refreshSource === true` = 真刷新当前源选项——verified/not_found
    // 一律不短路，全部重走精查，旧版结论可被当前源刷新，不永久粘滞。
    if (ctx.task.mode === 'reverify') {
        if (ctx.task.refreshSource === true)
            return null;
        if (existing === null)
            return null;
        if (existing.status === 'verified' || existing.status === 'not_found') {
            return reuseDecided(existing, reusedSource);
        }
        return null;
    }
    if (existing) {
        const common = {
            bbbs: existing.bbbs,
            effectiveStatus: existing.effectiveStatus,
            promulgatedOn: existing.promulgatedOn,
            effectiveFrom: existing.effectiveFrom
        };
        if (existing.status === 'not_found') {
            return reuseDecided(existing, reusedSource);
        }
        const snapshot = existing.officialContentSnapshot;
        if (snapshot !== '') {
            const verdict = judge(keywords, { kind: 'hit', fragments: [snapshot] }, ctx.ports.thresholds);
            return {
                lawTitle: '',
                verificationStatus: verdict.status,
                officialContentSnapshot: resolveSnapshot(verdict, [snapshot]),
                overlapRatio: verdict.overlapRatio,
                matchedFragment: verdict.matchedFragment ?? '',
                limitationNote: verdict.limitationNote ?? '',
                ...common,
                ...(reusedSource !== undefined ? { reusedSource } : {})
            };
        }
        // 无快照且非终局结论（如 unverified 等无证据态）：无可比对内容，不复刻既有 status——
        // 继续回落沉淀缓存/精查，使补核验/重存能真正重新核验，而非将 unverified 永久粘滞。
    }
    // 切换态：沉淀比对旁路——每条引用现查外部核验源，沉淀命中不再本地比对。
    if (externalActive)
        return null;
    const cached = ctx.ports.readCachedArticle(lawKey, articleNo);
    if (cached && typeof cached.articleContent === 'string' && cached.articleContent.trim() !== '') {
        const content = cached.articleContent;
        const verdict = judge(keywords, { kind: 'hit', fragments: [content] }, ctx.ports.thresholds);
        const effective = judgeCachedEffectiveStatus(cached, ctx);
        return {
            lawTitle: cached.lawTitle,
            verificationStatus: verdict.status,
            officialContentSnapshot: resolveSnapshot(verdict, [content]),
            overlapRatio: verdict.overlapRatio,
            matchedFragment: verdict.matchedFragment ?? '',
            limitationNote: verdict.limitationNote ?? '',
            bbbs: cached.bbbs ?? '',
            // A0311 纠正：效力不取 cached.verificationStatus（核验结论≠效力标签），
            // 读 sourcePayload 实际效力字段并经注入 citationGate 独立判定
            effectiveStatus: effective.effectiveStatus,
            effectiveGate: effective.gate,
            promulgatedOn: cached.promulgatedOn ?? '',
            effectiveFrom: cached.effectiveFrom ?? ''
        };
    }
    return null;
}
/**
 * 第 3 步：精查（数据源策略位判别）。
 * 任一外部核验源可用（注入 `externalVerify`）→ 走外部源（法源零调用）；
 * 否则维持注入端口链路（未切换态，向后兼容）。
 */
async function refine(ctx, reference, keywords) {
    if (ctx.ports.externalVerify !== undefined) {
        return refineWithExternal(ctx, reference, keywords);
    }
    return refineWithPorts(ctx, reference, keywords);
}
/** 第 3 步：精查（注入法源端口）；预算耗尽/降级一律标 unverified 且带具名原因，不抛错 */
async function refineWithPorts(ctx, reference, keywords) {
    const { lawKey, articleNo } = reference;
    // 派生不出关键词 → 无法比对，直接 unverified（不发起无谓的法源请求）
    if (pickHitDisplayKeyword(keywords) === '')
        return degradedResult('unverified', false, { limitationNote: '无可比对关键词，本条未核验' });
    let state = ctx.lawSearch.get(lawKey);
    if (state === undefined) {
        const search = await callWithBudget(ctx, () => ctx.ports.search(lawKey));
        if (!search.ok)
            return degradedResult('unverified', false, { limitationNote: NOTE_BUDGET_BEFORE_SEARCH });
        state = interpretSearchResult(search.value, lawKey);
        ctx.lawSearch.set(lawKey, state);
    }
    if (state.kind === 'unavailable')
        return degradedResult('unverified', true, { limitationNote: state.reason ?? NOTE_SEARCH_UNAVAILABLE });
    if (state.kind === 'not_found')
        return degradedResult('not_found', true);
    const hit = state.hit;
    const hitMeta = {
        lawTitle: hit.title,
        bbbs: hit.bbbs,
        effectiveStatus: hit.effectiveStatusLabel,
        promulgatedOn: hit.promulgationDate,
        effectiveFrom: hit.effectiveDate
    };
    // 子条精确条号路径（A0311 步骤5）：引用含「之N」时优先走注入 getByWJBS——
    // 数字专用端点取不到子条时不得拿主条片段冒充；取不到即未核实。
    const subArticle = typeof articleNo === 'string' && articleNo.includes('之');
    let lookupOutcome;
    if (subArticle) {
        const exactCall = await callWithBudget(ctx, () => ctx.ports.getByWJBS(hit.bbbs, articleNo));
        if (!exactCall.ok)
            return degradedResult('unverified', true, { ...hitMeta, limitationNote: NOTE_BUDGET_AFTER_SEARCH });
        const exact = exactCall.value;
        if (exact.kind === 'unavailable')
            return degradedResult('unverified', true, { ...hitMeta, limitationNote: exact.reason ?? NOTE_LOOKUP_UNAVAILABLE });
        if (exact.kind === 'hit' && Array.isArray(exact.fragments) && exact.fragments.some((f) => typeof f === 'string' && f.trim() !== '')) {
            lookupOutcome = { kind: 'hit', fragments: exact.fragments };
        }
        else {
            return degradedResult('unverified', true, { ...hitMeta, limitationNote: NOTE_SUB_ARTICLE_MISSING });
        }
    }
    else {
        const lookupCall = await callWithBudget(ctx, () => ctx.ports.getArticle(hit.bbbs, pickHitDisplayKeyword(keywords), reference));
        if (!lookupCall.ok)
            return degradedResult('unverified', true, { ...hitMeta, limitationNote: NOTE_BUDGET_AFTER_SEARCH });
        // 具名原因穿透（A0299：超时/失联/结构异常均带回查侧原始原因，不换泛化文案）
        if (lookupCall.value.kind === 'unavailable')
            return degradedResult('unverified', true, { ...hitMeta, limitationNote: lookupCall.value.reason ?? NOTE_LOOKUP_UNAVAILABLE });
        const lookup = toVerifyLookup(lookupCall.value);
        lookupOutcome = lookup;
    }
    const verdict = judge(keywords, lookupOutcome, ctx.ports.thresholds);
    const fragments = lookupOutcome.kind === 'hit' ? lookupOutcome.fragments : [];
    return {
        lawTitle: hit.title,
        verificationStatus: verdict.status,
        officialContentSnapshot: resolveSnapshot(verdict, fragments),
        overlapRatio: verdict.overlapRatio,
        matchedFragment: verdict.matchedFragment ?? '',
        limitationNote: verdict.limitationNote ?? '',
        bbbs: hit.bbbs,
        effectiveStatus: hit.effectiveStatusLabel,
        promulgatedOn: hit.promulgationDate,
        effectiveFrom: hit.effectiveDate,
        calledOfficial: true
    };
}
/**
 * 第 3 步：精查（外部核验源）。
 *
 * 任一外部核验源可用时取代端口精查：按核验源候选池解析出的生效源现查取原始返回，
 * 经注入的适配层（`externalVerify.refineFromPkulaw` / `.refineFromYuandian`——原
 * import 改注入）映射四态（同一 `judgeCitation` 阈值口径）。
 * 外呼失败/超时（`{ ok:false, reason }`）→ `unverified` + `limitationNote` 写失败原因；
 * 结构异常（`{ ok:true, raw }` 但适配层无法解析）→ 适配层标 `unverified`；**绝不回落本地**（单向降级）。
 */
async function refineWithExternal(ctx, reference, keywords) {
    const { lawKey, articleNo } = reference;
    const port = ctx.ports.externalVerify;
    // 策略位已判别（refine 仅在端口存在时路由至此）；缺省即防御性标 unverified
    if (port === undefined)
        return degradedResult('unverified', false, { limitationNote: NOTE_EXTERNAL_ADAPTER_MISSING });
    // 派生不出关键词 → 无法比对，直接 unverified（不发起无谓的外部请求）
    if (pickHitDisplayKeyword(keywords) === '')
        return degradedResult('unverified', false, { limitationNote: '无可比对关键词，本条未核验' });
    const referenceText = extractAnchorSentence(ctx.task.draftText, reference.anchor);
    const call = await callWithBudget(ctx, () => port.refine({ lawKey, articleNo, referenceText }));
    // BUDGET_EXCEEDED（尚未发起外部请求）→ unverified（语义=本次未走外部源；下次自然重试）
    if (!call.ok)
        return degradedResult('unverified', false, { limitationNote: NOTE_BUDGET_BEFORE_SEARCH });
    // 外呼失败/超时 → unverified + 明示原因（calledOfficial=true：确已尝试外部源），绝不回落本地
    if (!call.value.ok) {
        return degradedResult('unverified', true, { limitationNote: call.value.reason });
    }
    // 按生效源选择四态适配层（适配器随端口注入；取文不达标亦由其标 unverified + 原因，不回落）
    const refineFn = port.source === 'yuandian' ? port.refineFromYuandian : port.refineFromPkulaw;
    if (typeof refineFn !== 'function')
        return degradedResult('unverified', true, { limitationNote: NOTE_EXTERNAL_ADAPTER_MISSING });
    const outcome = refineFn({
        raw: call.value.raw,
        lawKey,
        articleNo,
        aiKeywords: keywords,
        ...(ctx.ports.thresholds !== undefined ? { thresholds: ctx.ports.thresholds } : {})
    });
    return {
        lawTitle: outcome.lawTitle,
        verificationStatus: outcome.status,
        officialContentSnapshot: outcome.officialContentSnapshot,
        overlapRatio: outcome.overlapRatio,
        matchedFragment: outcome.matchedFragment,
        limitationNote: outcome.limitationNote,
        bbbs: '',
        effectiveStatus: outcome.effectiveStatus,
        promulgatedOn: outcome.promulgatedOn,
        effectiveFrom: outcome.effectiveFrom,
        calledOfficial: true
    };
}
/** 裁决一条引用：第 2 步缓存查证优先，未命中回落第 3 步精查 */
async function verifyOne(ctx, reference, keywords) {
    const foreign = ctx.ports.foreignReference !== undefined;
    const local = foreign ? await ctx.ports.foreignVerify(reference) : resolveFromLocal(ctx, reference, keywords);
    if (foreign && !local) throw new Error('foreign_reference_unverified');
    const refined = local
        ? { ...local, calledOfficial: false }
        : await refine(ctx, reference, keywords);
    return {
        id: ctx.ports.generateId(),
        caseId: ctx.task.caseId,
        generatedResultId: ctx.task.generatedResultId,
        citationId: ctx.task.citationId ?? null,
        // A0311 任务键扩展：文书/版本/时点/来源身份随任务与结果同行（缓存与报告按其区分）
        documentId: ctx.task.documentId ?? null,
        revision: ctx.task.revision ?? null,
        asOf: ctx.task.asOf ?? null,
        sourceIdentity: ctx.task.sourceIdentity ?? null,
        lawKey: reference.lawKey,
        lawTitle: refined.lawTitle || reference.lawName,
        articleNo: reference.articleNo,
        articleIndex: reference.articleIndex,
        subArticle: reference.subArticle,
        paragraph: reference.paragraph,
        sourceId: reference.sourceId,
        anchorStart: reference.anchor.start,
        anchorEnd: reference.anchor.end,
        anchorLine: reference.anchor.line,
        verificationStatus: refined.verificationStatus,
        officialContentSnapshot: refined.officialContentSnapshot,
        overlapRatio: refined.overlapRatio,
        matchedFragment: refined.matchedFragment,
        limitationNote: refined.limitationNote,
        bbbs: refined.bbbs,
        effectiveStatus: refined.effectiveStatus,
        ...(refined.effectiveGate !== undefined ? { effectiveGate: refined.effectiveGate } : {}),
        promulgatedOn: refined.promulgatedOn,
        effectiveFrom: refined.effectiveFrom,
        source: refined.calledOfficial
            ? (ctx.ports.externalVerify?.source ?? 'flk')
            : (refined.reusedSource ?? 'local'),
        checkedAt: ctx.ports.now()
    };
}
/**
 * 执行一次完整核验任务（第 1–4 步），产出按锚点升序的待落库行。
 *
 * 底稿无可解析引用（EMPTY_DRAFT）→ 返回空数组（组装层据此不推送）；永不抛错。
 */
export async function runVerificationTask(task, ports) {
    const plan = ports.foreignReference !== undefined
        ? { references: [ports.foreignReference] }
        : extractLawReferences(task.draftText);
    const references = plan.references;
    if (references.length === 0)
        return [];
    const ctx = {
        task,
        ports,
        budget: { used: 0 },
        lawSearch: new Map()
    };
    const rows = [];
    for (const reference of references) {
        const sentence = extractAnchorSentence(task.draftText, reference.anchor);
        const keywords = deriveVerificationKeywords(sentence);
        rows.push(await verifyOne(ctx, reference, keywords));
    }
    rows.sort((a, b) => a.anchorStart - b.anchorStart || a.anchorEnd - b.anchorEnd);
    return rows;
}
/**
 * 校验并归一化核验入队入参（纯函数，可直测）。
 * 缺/空 `caseId`、`generatedResultId` 或非串 `draftText` → null（调用方据此返回 `skipped`，零副作用）；
 * 其余字段归一为任务契约：`citationId` 非串一律为 null，`mode` 仅在严格等于 `'reverify'` 时透传；
 * `asOf` 仅接受 `YYYYMMDD`（`YYYY-MM-DD` 折叠），非法 → null；`refreshSource` 仅布尔 true 透传。
 */
export function normalizeVerificationInput(input) {
    if (!input || typeof input !== 'object')
        return null;
    const candidate = input;
    const { caseId, generatedResultId, draftText } = candidate;
    if (typeof caseId !== 'string' || caseId === '')
        return null;
    if (typeof generatedResultId !== 'string' || generatedResultId === '')
        return null;
    if (typeof draftText !== 'string')
        return null;
    const normalized = {
        caseId,
        generatedResultId,
        citationId: typeof candidate.citationId === 'string' ? candidate.citationId : null,
        draftText
    };
    if (candidate.mode === 'reverify')
        normalized.mode = 'reverify';
    if (candidate.refreshSource === true)
        normalized.refreshSource = true;
    if (typeof candidate.documentId === 'string' && candidate.documentId !== '')
        normalized.documentId = candidate.documentId;
    if (typeof candidate.revision === 'number' && Number.isSafeInteger(candidate.revision) && candidate.revision >= 0)
        normalized.revision = candidate.revision;
    if (typeof candidate.sourceIdentity === 'string' && candidate.sourceIdentity !== '')
        normalized.sourceIdentity = candidate.sourceIdentity;
    if (typeof candidate.asOf === 'string') {
        const folded = candidate.asOf.replaceAll('-', '');
        if (/^\d{8}$/.test(folded))
            normalized.asOf = folded;
        else
            return null; // 非法时点：fail-closed（不猜时点）
    }
    return normalized;
}
// ── 第 5 步推送体 ──
/** 汇总本批核验行为推送体（四态计数全量初始化） */
export function buildStatusPayload(rows, caseId, generatedResultId) {
    const counts = {
        verified: 0,
        mismatched: 0,
        not_found: 0,
        unverified: 0
    };
    const entries = [];
    let latest = 0;
    for (const row of rows) {
        counts[row.verificationStatus] += 1;
        entries.push({
            sourceId: row.sourceId,
            lawKey: row.lawKey,
            lawTitle: row.lawTitle,
            articleNo: row.articleNo,
            anchorStart: row.anchorStart,
            anchorEnd: row.anchorEnd,
            anchorLine: row.anchorLine,
            status: row.verificationStatus,
            effectiveStatus: row.effectiveStatus,
            // 核验来源随行（flk=法源现查 / local=本地复用）：外部失败不拿本地结果掩盖的可见面
            source: row.source,
            // 具名未核原因随行（超时/失联/结构异常/预算/子条取不到）
            ...(row.limitationNote ? { limitationNote: row.limitationNote } : {})
        });
        const stamp = row.checkedAt instanceof Date ? row.checkedAt.getTime() : 0;
        if (stamp > latest)
            latest = stamp;
    }
    return {
        caseId,
        generatedResultId,
        checkedAt: new Date(latest).toISOString(),
        total: rows.length,
        counts,
        entries
    };
}
/**
 * 幂等串行核验队列。
 *
 * - 键 `caseId::generatedResultId::documentId::revision::sourceIdentity::asOf`
 *   （A0311 任务键扩展）：同底稿已有未完成任务时新触发**合并入队**，
 *   不并行重复精查（IDEMPOTENT_REPEAT）；运行中再次触发同样合并。
 * - 串行 drain：任一时刻至多一个任务在跑，避免并发放大法源请求。
 * - 永不因单任务异常中断队列。
 */
export class VerificationQueue {
    pending = new Map();
    running = new Set();
    options;
    draining = false;
    idleWaiters = [];
    constructor(options) {
        this.options = options;
    }
    /** 任务键：全键段 join（caseId 参与 → 跨案件严格隔离；documentId/revision/sourceIdentity/asOf 区分文书与时点） */
    static key(task) {
        return [task.caseId, task.generatedResultId, task.documentId ?? '', task.revision ?? '', task.sourceIdentity ?? '', task.asOf ?? ''].join('::');
    }
    /**
     * 入队（或合并）一个任务，并立即触发 drain（不阻塞调用方）。
     * @returns `'added'` 新入队；`'merged'` 合并到既有未完成任务
     */
    enqueue(task) {
        const key = VerificationQueue.key(task);
        const previous = this.pending.get(key);
        const merged = this.running.has(key) || previous !== undefined;
        // 合并时以最新任务整体覆盖（底稿可能已变更，保留最新文本），但保留用户已声明的补核验模式：
        // 保存触发的常规核验不得静默覆盖掉排队中的显式补核验意图。
        const next = previous?.mode === 'reverify' ? { ...task, mode: 'reverify' } : task;
        this.pending.set(key, next);
        this.drain();
        return merged ? 'merged' : 'added';
    }
    /** 未完成任务数（含运行中） */
    pendingCount() {
        return this.pending.size + this.running.size;
    }
    /** 是否有任务在排队或运行 */
    isProcessing() {
        return this.draining || this.pending.size > 0 || this.running.size > 0;
    }
    /** 等待队列彻底空闲（单测与优雅退出用） */
    whenIdle() {
        if (!this.isProcessing())
            return Promise.resolve();
        return new Promise((resolve) => {
            this.idleWaiters.push(resolve);
        });
    }
    /** 取下一个待执行任务：FIFO（Map 保插入序），并标记为运行中 */
    takeNext() {
        for (const [key, task] of this.pending) {
            this.pending.delete(key);
            this.running.add(key);
            return { key, task };
        }
        return null;
    }
    /** 触发 drain（单飞：已在 drain 中则复用） */
    drain() {
        if (this.draining)
            return;
        this.draining = true;
        void this.processLoop();
    }
    /** 串行处理循环：逐个执行直至无待办；单任务异常仅告警 */
    async processLoop() {
        try {
            for (;;) {
                const next = this.takeNext();
                if (!next)
                    break;
                try {
                    const rows = await this.options.run(next.task);
                    this.options.onComplete(next.task, rows);
                }
                catch (error) {
                    this.options.logger?.warn('核验任务执行失败', error);
                    this.options.onError?.(next.task, error);
                }
                finally {
                    this.running.delete(next.key);
                }
            }
        }
        finally {
            this.draining = false;
            this.resolveIdle();
        }
    }
    /** 唤醒全部空闲等待者（仅在确实空闲时） */
    resolveIdle() {
        if (this.isProcessing())
            return;
        const waiters = this.idleWaiters;
        this.idleWaiters = [];
        for (const resolve of waiters)
            resolve();
    }
}
