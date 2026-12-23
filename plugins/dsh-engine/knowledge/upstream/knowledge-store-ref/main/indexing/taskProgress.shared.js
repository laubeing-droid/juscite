/**
 * 长任务进度与慢页样本的纯函数（SPEC 大数据量内存与性能治理 · 处理时延）。
 *
 * 这里只放判定、聚合、格式化、区间映射与终态拼接，不碰 DB、不碰 electron，
 * 因此可以被 pipeline、jobOcr、jobScheduler 三处共用，也能直接单测。
 *
 * 一条硬约束写在这份文件的入口处：**诊断只落 `progressMessage`，且只在
 * `runIndexJob` 的终态写入点合成一次**。`advanceStage` 每换一个阶段就整体重写
 * `progressMessage`，在 pipeline / jobOcr 里就地写摘要，几毫秒后就会被冲掉。
 */
import { OCR_PAGE_SLOW_MS, OCR_PROGRESS_EVERY_MS, OCR_PROGRESS_EVERY_PAGES, OCR_SLOW_SAMPLE_LIMIT } from '../../shared/admissionLimits.js';
/**
 * OCR 页进度占用的 progress 区间。
 *
 * 必须夹在 `STAGE_PROGRESS.parsing`（15）与 `STAGE_PROGRESS.normalizing`（30）之间：
 * OCR 整段都跑在 parsing 阶段里，直接写 `done/total * 100` 会让进度先冲到 100
 * 再跌回 30，「progress 单调」的承诺当场失效。
 */
export const OCR_PAGE_PROGRESS_MIN = 15;
export const OCR_PAGE_PROGRESS_MAX = 29;
/**
 * 视频拆解进度占用的 progress 区间。
 *
 * 与 OCR 页进度同理夹在 parsing 阶段（15）之内，但上限抬到 80：拆解本身是视频任务
 * 最耗时的一段（1 小时视频几十分钟），六成区间给它才不至于看起来卡死；
 * 后段阶段走 `VIDEO_STAGE_PROGRESS`，不会从 80 跌回全局阶梯的 30。
 */
export const VIDEO_PROGRESS_MIN = 15;
export const VIDEO_PROGRESS_MAX = 80;
/** 视频任务各阶段的 progress 阶梯（从 15–80 接续到 100，保持单调） */
export const VIDEO_STAGE_PROGRESS = {
    hashing: 5,
    parsing: VIDEO_PROGRESS_MIN,
    normalizing: 82,
    chunking: 86,
    anchoring: 90,
    embedding: 94,
    fts: 97,
    finalizing: 100
};
/**
 * 终态 `progressMessage` 的长度上限（渲染层是单行展示，超长会被挤掉关键信息）
 */
export const PROGRESS_MESSAGE_MAX_LENGTH = 200;
/**
 * 失败页摘要的固定文案前缀（story 13）。
 *
 * 终端 `progressMessage` 里只留“缺了什么”，没有任何结构化字段可供渲染层识别；
 * 这个前缀就是跨进程的唯一契约：渲染层据此把缺页那段从任意进度文案里挑出来。
 * 改它时必须同步改渲染层的 `INCOMPLETE_PAGE_SUMMARY_PREFIX`。
 */
export const FAILED_PAGE_SUMMARY_PREFIX = '缺页';
/** 终态里最多列几个失败页页码（超出部分折成“另有 N 页”） */
export const FAILED_PAGE_SAMPLE_LIMIT = 20;
/** 该页耗时是否已超过慢页阈值（严格大于：恰好 10s 不算异常样本） */
export function shouldRecordSlowPage(elapsedMs, cap = OCR_PAGE_SLOW_MS) {
    return Number.isFinite(elapsedMs) && elapsedMs > cap;
}
/** 把逐页累计的慢页样本压成「前 N 条 + 总数 + 最慢值」 */
export function summarizeSlowPages(samples, limit = OCR_SLOW_SAMPLE_LIMIT) {
    const bounded = Math.max(0, Math.floor(limit));
    let slowestMs = 0;
    let slowestPage;
    for (const sample of samples) {
        if (sample.elapsedMs > slowestMs) {
            slowestMs = sample.elapsedMs;
            slowestPage = sample.pageNumber;
        }
    }
    return {
        samples: samples.slice(0, bounded),
        total: samples.length,
        slowestMs,
        ...(slowestPage !== undefined ? { slowestPage } : {})
    };
}
/** 页进度的展示文案：`OCR 320/2000 页` */
export function formatOcrProgress(done, total) {
    const safeDone = Number.isFinite(done) ? Math.max(0, Math.floor(done)) : 0;
    const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
    return `OCR ${safeDone}/${safeTotal} 页`;
}
/**
 * 页进度映射进 15..29：done=0 → 15，done=total → 29。
 * 用整数百分比区间而非 0..100，是为了让 `advanceStage('normalizing')` 写下 30 时
 * 仍然是「往前走」。
 */
export function pageProgressValue(done, total) {
    if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) {
        return OCR_PAGE_PROGRESS_MIN;
    }
    const clampedDone = Math.min(Math.max(done, 0), total);
    const span = OCR_PAGE_PROGRESS_MAX - OCR_PAGE_PROGRESS_MIN;
    return OCR_PAGE_PROGRESS_MIN + Math.min(span, Math.round((clampedDone / total) * span));
}
/**
 * 视频拆解百分比（`digestVideo` 的 0–100）线性搬移进 15–80。
 *
 * 不做二次加权：`digestVideo` 内部已按阶段耗时权重算好（识别画面上的字占大头），
 * 再乘一次只会让前段跑得飞快、后段漫长停顿。越界与非法值一律钳到区间内。
 */
export function videoDigestProgressValue(digestPercent) {
    if (!Number.isFinite(digestPercent))
        return VIDEO_PROGRESS_MIN;
    const clamped = Math.max(0, Math.min(100, digestPercent));
    const span = VIDEO_PROGRESS_MAX - VIDEO_PROGRESS_MIN;
    return VIDEO_PROGRESS_MIN + Math.round((clamped / 100) * span);
}
/**
 * 视频进度文案：`正在看画面（42%）· 已处理 12:34 / 1:02:00`。
 *
 * 聊天侧的 `progressText` 带百分比，材料行的 `progressMessage` 不带（百分比在行尾单独显示），
 * 两处共用这一个拼法，避免一边出现「OCR」一边出现「看画面」。
 * 标题末尾的省略号只在独立成句时保留，拼进括号前去掉。
 */
export function formatVideoProgressMessage(title, detail, percent = null) {
    const base = title.replace(/…+$/, '').trim() || title;
    const head = percent === null
        ? base
        : `${base}（${Math.round(Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0)))}%）`;
    const tail = (detail ?? '').trim();
    if (tail.length === 0)
        return head;
    // 带百分比时 `）` 已提供视觉间隔，不再加空格（与 spec 的「（42%）· 已处理」一致）
    return percent === null ? `${head} · ${tail}` : `${head}· ${tail}`;
}
/**
 * 页进度是否该落库：页数阈值与时间阈值取先到者。
 *
 * 末页（done >= total）恒写真，避免「最后 3 页没写」让面板停在 1997/2000；
 * 中间被丢掉的进度不影响终态——终态是另一次独立写入。
 */
export function shouldWriteProgress(state, done, total, nowMs, everyPages = OCR_PROGRESS_EVERY_PAGES, everyMs = OCR_PROGRESS_EVERY_MS) {
    if (!Number.isFinite(done) || done <= 0)
        return false;
    if (Number.isFinite(total) && total > 0 && done >= total)
        return true;
    const pagesThreshold = Number.isFinite(everyPages) ? Math.max(1, Math.floor(everyPages)) : 1;
    if (done - state.lastDone >= pagesThreshold)
        return true;
    // `lastMs === 0` 是「本次运行还没写过」的哨兵，不能当时间基线：生产传的是 `Date.now()`，
    // 与 0 相减恒大于阈值，首页就会被判成「时间到了」，限频形同不存在。
    if (!Number.isFinite(nowMs) || state.lastMs <= 0)
        return false;
    const msThreshold = Number.isFinite(everyMs) ? Math.max(1, Math.floor(everyMs)) : 1;
    return nowMs - state.lastMs >= msThreshold;
}
/**
 * 把逐页失败清单压成「前 N 条 + 总数 + 原因码」
 */
export function summarizeFailedPages(failedPages, limit = FAILED_PAGE_SAMPLE_LIMIT) {
    const entries = failedPages ?? [];
    const bounded = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
    const reasons = [];
    for (const entry of entries) {
        if (entry.reason && !reasons.includes(entry.reason))
            reasons.push(entry.reason);
    }
    return { samples: entries.slice(0, bounded), total: entries.length, reasons };
}
/**
 * 终态拼接：`索引完成` + 失败页摘要 + 慢页摘要，总长不超过 `maxLength`。
 *
 * 两段诊断合在同一条消息里，顺序固定为失败页在前、慢页在后：失败页是“缺了什么”
 * 的主证，超长时它应该活到最后。逐条样本从尾部丢（先慢页、后失败页），
 * 丢掉的条数并入“另有 N 页”——宁可少列几页，也不能把总数挤掉。
 */
export function mergeProgressMessage(base, slowPages, maxLength = PROGRESS_MESSAGE_MAX_LENGTH, failedPages = null) {
    const baseText = (base ?? '').trim();
    const slow = slowPages && slowPages.total > 0 ? slowPages : null;
    const failed = failedPages && failedPages.total > 0 ? failedPages : null;
    if (!slow && !failed)
        return baseText;
    let keepSlow = slow ? slow.samples.length : 0;
    let keepFailed = failed ? failed.samples.length : 0;
    let message = composeProgressMessage(baseText, slow, keepSlow, failed, keepFailed);
    // 先丢慢页样本，再丢失败页样本
    while (message.length > maxLength && (keepSlow > 0 || keepFailed > 0)) {
        if (keepSlow > 0)
            keepSlow -= 1;
        else
            keepFailed -= 1;
        message = composeProgressMessage(baseText, slow, keepSlow, failed, keepFailed);
    }
    if (message.length <= maxLength)
        return message;
    // 一条样本都不列仍然超长：压缩 base，但保留“N 页超时 / 另有 N 页”这段尾巴
    const tail = composeProgressMessage('', slow, 0, failed, 0);
    const separatorLength = baseText.length > 0 ? ' · '.length : 0;
    const baseBudget = Math.max(0, maxLength - tail.length - separatorLength);
    const truncatedBase = baseText.slice(0, baseBudget).trim();
    const squeezed = truncatedBase.length > 0 ? `${truncatedBase} · ${tail}` : tail;
    return squeezed.slice(0, maxLength);
}
function composeProgressMessage(base, slowPages, keep, failedPages, keepFailed = 0) {
    const parts = [];
    if (base.length > 0)
        parts.push(base);
    if (failedPages && failedPages.total > 0) {
        parts.push(composeFailedPageSummary(failedPages, keepFailed));
    }
    if (slowPages && slowPages.total > 0)
        parts.push(composeSlowPageSummary(slowPages, keep));
    return parts.join(' · ');
}
function composeSlowPageSummary(slowPages, keep) {
    const parts = [`${slowPages.total} 页超时`];
    for (const sample of slowPages.samples.slice(0, Math.max(0, keep))) {
        parts.push(`第 ${sample.pageNumber} 页 ${formatSeconds(sample.elapsedMs)}s(${sample.scale}x)`);
    }
    const rest = slowPages.total - Math.max(0, keep);
    // `keep === 0` 时一条样本都没列出来，`rest` 必然等于 `total`——再加「另有 N 页」
    // 就变成「12 页超时 · 另有 12 页超时」，读起来像 24 页。总数由开头那句已经交代清楚。
    if (rest > 0 && keep > 0)
        parts.push(`另有 ${rest} 页超时`);
    return parts.join(' · ');
}
/**
 * 失败页摘要：`缺页：3 页未识别 · 识别失败 · 第 12、57、134 页`。
 *
 * 只列页码、原因码去重后出现一次：逐页重复原因码会把有界的页码列表挤掉。
 */
function composeFailedPageSummary(failedPages, keep) {
    const listed = failedPages.samples.slice(0, Math.max(0, keep));
    const parts = [`${failedPages.total} 页未识别`];
    if (failedPages.reasons.length > 0) {
        parts.push(failedPages.reasons.map(formatFailedPageReason).join('/'));
    }
    if (listed.length > 0) {
        parts.push(`第 ${listed.map((entry) => entry.pageNumber).join('、')} 页`);
    }
    const rest = failedPages.total - listed.length;
    if (rest > 0 && listed.length > 0)
        parts.push(`另有 ${rest} 页`);
    return `${FAILED_PAGE_SUMMARY_PREFIX}：${parts.join(' · ')}`;
}
const FAILED_PAGE_REASON_LABELS = {
    OCR_UNAVAILABLE: '引擎不可用',
    OCR_TIMEOUT: '识别超时',
    OCR_RECOGNIZE_FAILED: '识别失败'
};
/** 原因码转人话；未知码原样保留，总比不说强 */
function formatFailedPageReason(reason) {
    return FAILED_PAGE_REASON_LABELS[reason] ?? reason;
}
function formatSeconds(elapsedMs) {
    const seconds = Number.isFinite(elapsedMs) ? elapsedMs / 1000 : 0;
    return seconds.toFixed(1);
}
