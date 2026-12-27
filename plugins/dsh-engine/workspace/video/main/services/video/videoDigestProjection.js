/**
 * 视频拆解 · 跨屏投影、盲跳检测、缺口合并与运行自检日志（AD-4 / AD-7）
 */
import log from '../logger.js';
import { formatDuration, formatMessagePlaceholder, projectLedger } from './videoDigest.shared.js';
import { dedupeAcrossFrames, normalizeForMatch } from '../vision/chatMessages.shared.js';
import { countGapsByReason, mergeCoverageGaps, totalGapMs } from '../vision/coverage.shared.js';
import { deriveChatTimeAnchors, emptyAnchorsToCoverageGaps } from '../vision/chatTimeAnchor.shared.js';
import { docDedupeGuard } from '../vision/docBlocks.shared.js';
const SPEAKER_SIDES = { self: 'recordist', counterpart: 'counterpart', system: 'system' };
/** 内部说话人 → 台账前缀口径（recordist = 录屏者那侧，不等于「我方」） */
export function sideOfSpeaker(speaker) {
    return SPEAKER_SIDES[speaker];
}
function comparableChatTexts(frame) {
    if (frame.docLines.length > 0 || frame.sceneType === 'other')
        return [];
    return frame.messages
        .filter((message) => message.type !== 'time' && !!message.text)
        .map((message) => normalizeForMatch(message.text))
        .filter((text) => text.length > 0);
}
/**
 * 盲跳检测：相邻代表帧各自都读出了话，却一条都对不上（AD-4 `blind_jump`）。
 * 只比聊天气泡文字，且排除时间条（时间条会停在原地掩盖跳转）。
 */
export function detectBlindJumps(frames) {
    const gaps = [];
    for (let i = 1; i < frames.length; i += 1) {
        const prev = frames[i - 1];
        const current = frames[i];
        const before = comparableChatTexts(prev);
        const after = comparableChatTexts(current);
        if (before.length < 2 || after.length < 2)
            continue;
        const known = new Set(before);
        if (after.some((text) => known.has(text)))
            continue;
        gaps.push({
            startMs: prev.endMs,
            endMs: current.startMs,
            reason: 'blind_jump',
            frameIndex: current.frameIndex,
            detail: '前后两屏的消息一条都对不上，中间可能还有没读到的内容'
        });
    }
    return gaps;
}
function collectMergeTotals(frames) {
    const totals = {
        totalLines: 0, matchedLines: 0, orphanMessages: 0, unmatchedMessages: 0,
        docTotalLines: 0, docClaimedLines: 0, docOrphanLines: 0,
        docTables: 0, docRowsLanded: 0, docCellsDropped: 0, docDeadFrames: 0
    };
    for (const frame of frames) {
        if (frame.stats) {
            totals.totalLines += frame.stats.totalLines;
            totals.matchedLines += frame.stats.matchedLines;
            totals.orphanMessages += frame.stats.orphanMessages;
            totals.unmatchedMessages += frame.stats.unmatchedMessages;
        }
        const docStats = frame.docStats;
        if (!docStats)
            continue;
        totals.docTotalLines += docStats.totalLines;
        totals.docClaimedLines += docStats.claimedLines;
        totals.docOrphanLines += docStats.orphanLines;
        totals.docTables += docStats.tables;
        totals.docRowsLanded += docStats.tableRowsLanded;
        totals.docCellsDropped += docStats.tableCellsDropped;
        if (docStats.totalLines > 0 && docStats.alignedBlocks === 0)
            totals.docDeadFrames += 1;
    }
    return totals;
}
/** 合并自检日志：聊天认领率过低、整段判 other、文档块对齐全军覆没都在日志里显形 */
export function logChatMergeStats(frames, dedupe, vlmBands, sceneCounts, guardSkippedFrames, reusedFrames) {
    if (vlmBands === 0 && guardSkippedFrames === 0)
        return;
    const t = collectMergeTotals(frames);
    log.info(`[videoDigest] 画面合并：视觉判读 ${vlmBands} 条内容带（chat ${sceneCounts.chat} / document ${sceneCounts.document} / other ${sceneCounts.other}，守卫跳过 ${guardSkippedFrames} 段${reusedFrames > 0 ? `，同内容沿用 ${reusedFrames} 段` : ''}），` +
        `聊天 OCR 行 ${t.totalLines}，认领 ${t.matchedLines}，未归属 ${t.orphanMessages} 条，` +
        `未对上 ${t.unmatchedMessages} 条，跨屏合并 ${dedupe.merged} 条，顺序零对齐 ${dedupe.zeroAlignFrames} 段`);
    if (dedupe.zeroAlignFrames > 0) {
        log.warn(`[videoDigest] ${dedupe.zeroAlignFrames} 段画面的内容与前面一条都对不上顺序（多半是画面跳转），这几段的消息已全部保留，台账里可能多出几条重复，建议抽查原视频核一下`);
    }
    if (t.docTotalLines > 0) {
        log.info(`[videoDigest] 文档画面合并：OCR 行 ${t.docTotalLines}，块认领 ${t.docClaimedLines}（兜底 ${t.docOrphanLines}），表格 ${t.docTables} 块落格 ${t.docRowsLanded} 行（置空单元格 ${t.docCellsDropped}）`);
    }
    if (t.totalLines >= 20 && t.matchedLines / t.totalLines < 0.2) {
        log.warn(`[videoDigest] 视觉判读文字与 OCR 大面积对不上（认领 ${t.matchedLines}/${t.totalLines}），本次正文多为「待核」条目，建议对照原视频核一遍`);
    }
    if (vlmBands >= 10 && sceneCounts.other / vlmBands >= 0.9) {
        log.warn(`[videoDigest] ${vlmBands} 条内容带里 ${sceneCounts.other} 段被判为非会话非文档界面，台账可能整段漏内容，建议抽查原视频确认判读是否可靠`);
    }
    if (t.docDeadFrames > 0) {
        log.warn(`[videoDigest] ${t.docDeadFrames} 段判为文档但没有一个块对上 OCR（scene 误判或版面过怪），内容已按纯段落保留，结构未整理，建议抽查`);
    }
}
function projectChatMessage(message, afterTime) {
    const side = sideOfSpeaker(message.speaker);
    if (message.type === 'time') {
        if (!message.text)
            return null;
        return {
            text: message.text,
            frameIndex: message.frameIndex,
            timeMs: message.timeRange.startMs,
            ...(side ? { side } : {}),
            timeLine: true,
            messageType: message.type
        };
    }
    if (!message.text) {
        return {
            text: message.type === 'text' ? '[未识别出文字的一条消息]' : formatMessagePlaceholder(message.type),
            frameIndex: message.frameIndex,
            timeMs: message.timeRange.startMs,
            ...(side ? { side } : {}),
            placeholder: true,
            ...(afterTime ? { afterTime } : {}),
            messageType: message.type
        };
    }
    return {
        text: message.text,
        frameIndex: message.frameIndex,
        timeMs: message.timeRange.startMs,
        ...(side ? { side } : {}),
        ...(afterTime ? { afterTime } : {}),
        messageType: message.type
    };
}
/** 跨屏去重 + 投影成正文行（聊天流与文档流分开去重，取消路径先滤空洞） */
export function projectMergedLines(frames) {
    const completed = frames.filter((frame) => frame != null);
    const deduped = dedupeAcrossFrames(completed.map((frame) => ({
        timeRange: { startMs: frame.startMs, endMs: frame.endMs },
        messages: frame.messages
    })));
    const timeAnchors = deriveChatTimeAnchors(deduped.messages);
    const docDeduped = dedupeAcrossFrames(completed.flatMap((frame) => (frame.docLines.length === 0 ? [] : [{
        timeRange: { startMs: frame.startMs, endMs: frame.endMs },
        messages: frame.docLines.map((line) => ({
            ...line,
            timeRange: { startMs: frame.startMs, endMs: frame.endMs },
            frameIndex: frame.frameIndex
        }))
    }])), { guard: docDedupeGuard });
    const mergedLines = [];
    deduped.messages.forEach((message, index) => {
        const projected = projectChatMessage(message, timeAnchors.anchors[index] ?? undefined);
        if (projected)
            mergedLines.push(projected);
    });
    for (const line of docDeduped.messages) {
        mergedLines.push({
            text: line.text,
            frameIndex: line.frameIndex,
            timeMs: line.timeRange.startMs,
            kind: line.kind,
            ...(line.cells ? { cells: line.cells } : {}),
            ...(line.needsReview ? { needsReview: true } : {})
        });
    }
    mergedLines.sort((a, b) => a.timeMs - b.timeMs);
    return {
        mergedLines,
        merged: deduped.stats.merged + docDeduped.stats.merged,
        skippedTextless: deduped.stats.skippedTextless + docDeduped.stats.skippedTextless,
        zeroAlignFrames: deduped.stats.zeroAlignFrames,
        emptyTimeAnchors: timeAnchors.emptyAnchors,
        timeBacktracks: timeAnchors.backtracks
    };
}
function collectStableScreenEntry(frame, ordinal) {
    const texts = [];
    const metas = [];
    if (frame.docLines.length > 0) {
        for (const line of frame.docLines) {
            texts.push(line.text);
            metas.push({ kind: line.kind, ...(line.cells ? { cells: line.cells } : {}) });
        }
    }
    else {
        for (const message of frame.messages) {
            if (!message.text)
                continue;
            texts.push(message.text);
            if (message.type === 'time') {
                metas.push({ timeLine: true });
                continue;
            }
            const side = sideOfSpeaker(message.speaker);
            metas.push(side ? { side } : undefined);
        }
    }
    return {
        ordinal,
        startMs: frame.startMs,
        endMs: frame.endMs,
        representativeFrameIndex: frame.frameIndex,
        lines: texts,
        ...(metas.some((meta) => meta !== undefined) ? { lineMetas: metas } : {})
    };
}
export function buildStableScreens(frames) {
    const stableScreens = [];
    for (const frame of frames) {
        if (frame.stable)
            stableScreens.push(collectStableScreenEntry(frame, stableScreens.length + 1));
    }
    return stableScreens;
}
export function buildGapsAndLedger(frames, mergedLines, coverageGaps, emptyTimeAnchors) {
    const gaps = mergeCoverageGaps([
        ...coverageGaps,
        ...detectBlindJumps(frames),
        ...emptyAnchorsToCoverageGaps(emptyTimeAnchors)
    ]);
    if (gaps.length > 0) {
        const gapCounts = countGapsByReason(gaps);
        log.info(`[videoDigest] 未覆盖 ${gaps.length} 段，共 ${formatDuration(totalGapMs(gaps))}` +
            `（画面跳转 ${gapCounts.blind_jump} / 额度跳采 ${gapCounts.vlm_budget} / 清晰度守卫 ${gapCounts.blur_guard} /` +
            ` 没读出字 ${gapCounts.frame_not_ocr} / 识别失败 ${gapCounts.ocr_failed}` +
            `${gapCounts.vlm_disabled > 0 ? ` / 没开 AI 判断 ${gapCounts.vlm_disabled}` : ''}）`);
    }
    const ledger = projectLedger({ mergedLines, gaps, frameIndexes: frames.map((frame) => frame.frameIndex) });
    if (ledger.stats.silentFrames > 0) {
        log.warn(`[videoDigest] ${ledger.stats.silentFrames} 段画面既没有内容也没有缺口记录，台账可能漏条`);
    }
    return { gaps, ledger };
}
export function buildCancelledResult(meta, mergedLines) {
    return {
        status: 'cancelled',
        ...(mergedLines.length > 0 ? { partial: { ...meta, mergedLines } } : {})
    };
}
