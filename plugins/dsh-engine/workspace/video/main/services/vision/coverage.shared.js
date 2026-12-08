/**
 * 覆盖缺口（`CoverageGap`）与内容带（Content Band）——架构脊梁 AD-4 / AD-5 / AD-6 的唯一实现。
 *
 * 这一层的职责只有判定，没有 IO、没有计时：生产者（OCR / 视觉判读 / 分组）只负责
 * 「声明自己没送到什么」，把多条缺口合成最终列表、把内容带算清楚，全在这里做一次。
 * 五个环节各算一遍会出现「预算报告花了 176 次、缺口报告漏了 40 屏」这类互相矛盾的自证。
 */
import { normalizeForMatch } from './chatMessages.shared.js';
/**
 * 合并时的主因优先级：越靠前越"硬"。
 *
 * 同一段同时被两条缺口覆盖时，宁可告诉用户"这段画面跳了"，也不要让一句
 * "没送 OCR"把更严重的信息盖住——用户据此决定要不要补录。
 */
export const COVERAGE_REASON_PRIORITY = [
    'blind_jump',
    'fullscreen_viewer',
    'ocr_failed',
    'blur_guard',
    'vlm_budget',
    'frame_not_ocr',
    // 用户自己关掉了 AI 判断：最不意外的一种缺失，重叠时让位给更硬的原因
    'vlm_disabled'
];
/** 缺口区间的最小宽度：零宽区间无法表达"遗漏"，也没有意义 */
const MIN_GAP_MS = 1;
function normalizeGap(gap) {
    if (!Number.isFinite(gap.startMs) || !Number.isFinite(gap.endMs))
        return null;
    const startMs = Math.max(0, Math.round(gap.startMs));
    const endMs = Math.max(startMs + MIN_GAP_MS, Math.round(gap.endMs));
    return {
        startMs,
        endMs,
        reason: gap.reason,
        ...(gap.frameIndex !== undefined ? { frameIndex: gap.frameIndex } : {}),
        ...(gap.detail ? { detail: gap.detail } : {})
    };
}
function sameReasonList(a, b) {
    return a.length === b.length && a.every((reason, index) => reason === b[index]);
}
/**
 * 多源缺口 → 最终缺口表（AD-4「合并所有权」）。**全链路只有这一个入口。**
 *
 * 算法：取全部区间端点做扫描线，逐个子区间找出覆盖它的所有缺口，按优先级定主因，
 * 其余进 `alsoReasons`；相邻且主因、附因完全一致的子区间再合并成一段。
 * 未覆盖秒数由 `totalGapMs()` 在合并之后算一次，不在生产者侧各自累加。
 */
export function mergeCoverageGaps(gaps) {
    const items = gaps
        .map((gap) => normalizeGap(gap))
        .filter((gap) => gap !== null);
    if (items.length === 0)
        return [];
    const boundaries = Array.from(new Set(items.flatMap((gap) => [gap.startMs, gap.endMs]))).sort((a, b) => a - b);
    const runs = [];
    for (let i = 0; i < boundaries.length - 1; i += 1) {
        const startMs = boundaries[i];
        const endMs = boundaries[i + 1];
        const covering = items.filter((gap) => gap.startMs <= startMs && gap.endMs >= endMs);
        if (covering.length === 0)
            continue;
        const reasons = new Set(covering.map((gap) => gap.reason));
        const primary = COVERAGE_REASON_PRIORITY.find((reason) => reasons.has(reason)) ?? covering[0].reason;
        const also = COVERAGE_REASON_PRIORITY.filter((reason) => reason !== primary && reasons.has(reason));
        const detail = covering.map((gap) => gap.detail).find((text) => !!text);
        const frames = covering
            .map((gap) => gap.frameIndex)
            .filter((index) => index !== undefined);
        const last = runs[runs.length - 1];
        if (last &&
            last.endMs === startMs &&
            last.primary === primary &&
            sameReasonList(last.also, also)) {
            last.endMs = endMs;
            for (const frame of frames)
                last.frames.add(frame);
            if (!last.detail && detail)
                last.detail = detail;
            continue;
        }
        runs.push({
            startMs,
            endMs,
            primary,
            also,
            frames: new Set(frames),
            ...(detail ? { detail } : {})
        });
    }
    return runs.map((run) => {
        const frameIndex = run.frames.size > 0 ? Math.min(...run.frames.values()) : undefined;
        return {
            startMs: run.startMs,
            endMs: run.endMs,
            reason: run.primary,
            ...(run.also.length > 0 ? { alsoReasons: run.also } : {}),
            ...(frameIndex !== undefined ? { frameIndex } : {}),
            ...(run.frames.size > 0 ? { count: run.frames.size } : {}),
            ...(run.detail ? { detail: run.detail } : {})
        };
    });
}
/** 未覆盖总时长（合并后算一次，避免重叠区间被重复计入） */
export function totalGapMs(gaps) {
    return gaps.reduce((sum, gap) => sum + Math.max(0, gap.endMs - gap.startMs), 0);
}
/** 按主因计数：日志与统计只记计数，不落原始聊天内容 */
export function countGapsByReason(gaps) {
    const counts = {
        frame_not_ocr: 0,
        blur_guard: 0,
        vlm_budget: 0,
        blind_jump: 0,
        fullscreen_viewer: 0,
        ocr_failed: 0,
        vlm_disabled: 0
    };
    for (const gap of gaps)
        counts[gap.reason] += 1;
    return counts;
}
export function openContentBandCursor() {
    return { seen: new Set() };
}
/**
 * 推进一步：这一屏有没有带来全片未见过的新内容。
 *
 * 判据只有一条：归一后文本是否已在 `seen` 里出现过。滚动后重复出现的
 * 旧消息**不算新内容**，因此不吃判读预算（AD-5 第 1 条）。
 */
export function advanceContentBand(cursor, texts) {
    const fresh = [];
    for (const text of texts) {
        const key = normalizeForMatch(text);
        if (!key || cursor.seen.has(key))
            continue;
        cursor.seen.add(key);
        fresh.push(key);
    }
    return { isNewBand: fresh.length > 0, newTextCount: fresh.length };
}
/** 批量版：把一组代表帧折叠成内容带清单（报表与复查用，与游标同一判据） */
export function segmentContentBands(units) {
    const cursor = openContentBandCursor();
    const bands = [];
    for (const unit of units) {
        const step = advanceContentBand(cursor, unit.texts);
        const last = bands[bands.length - 1];
        if (!step.isNewBand) {
            // 没有新内容：并进当前带的时间跨度（封面帧仍算这一带看的）
            if (last) {
                last.endMs = Math.max(last.endMs, unit.endMs);
                last.frameIndexes.push(unit.frameIndex);
            }
            continue;
        }
        bands.push({
            bandIndex: bands.length + 1,
            startMs: unit.startMs,
            endMs: unit.endMs,
            newTextCount: step.newTextCount,
            frameIndexes: [unit.frameIndex]
        });
    }
    return bands;
}
/**
 * 这一条新内容带还能不能花掉一次视觉判读额度。
 *
 * 额度只当**保险丝**，不当分配器：`budget` 由 `resolveVlmBandBudget` 按视频时长给，
 * 正常录屏远用不完，永远轮得到；只有极长视频才可能撞上。
 *
 * 曾经按「时间进度线性放行」（走到 p 处只准花掉 floor(budget × p) 次），本意是
 * 不让前段吃光、尾部清零。但代价是把**内容密集的前段强行压掉**：前 10% 若有 60 条
 * 新内容带、只放行 20 次，当场就丢 40 条，而且丢得比尾部清零更安静。内容在时间上
 * 从来不是均匀的，拿时间比例去分内容额度，前提本身不成立——那个机制连同它守护的
 * 200 这个数一起撤掉。
 *
 * 现在的做法：先到先得，撞满预算才停；停下来的每一带由调用方记 `vlm_budget` 缺口，
 * 在未覆盖表里如实说明「这段只有文字、没有说话方向」。
 */
export function hasJudgeBudget(input) {
    const budget = Math.floor(input.budget);
    if (budget <= 0)
        return false;
    return input.spent < budget;
}
