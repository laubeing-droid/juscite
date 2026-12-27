/**
 * 视频拆解 · 代表帧 OCR + 视觉结构判读流水线（CAP-3 / AD-4 / AD-5）
 */
import log from '../logger.js';
import { VIDEO_VLM_MAX_WIDTH, formatFrameRef, isSameScreenText, resolveVlmBandBudget } from './videoDigest.shared.js';
import { buildTextOnlyMessages, mergeFrameMessages } from '../vision/chatMessages.shared.js';
import { advanceContentBand, hasJudgeBudget, openContentBandCursor } from '../vision/coverage.shared.js';
import { mergeFrameDocBlocks } from '../vision/docBlocks.shared.js';
import { checkFrameChatParseAvailable, FRAME_SCENE_VIDEO_PROMPT, isFrameBelowOcrConfidence, parseFrameChatFile } from '../vision/frameVision.js';
import { drainChatShadow, scheduleChatShadowFrame } from '../vision/localChatShadow.js';
import { loadFrameSignature } from './videoFrameSampler.js';
import { mapWithConcurrency } from './videoOcr.js';
import { NoOcrLaneAvailableError } from './videoOcrPool.js';
import { resolveVlmFingerprint } from './videoDigestCache.js';
import { VIDEO_OCR_FINGERPRINT_UNKNOWN, selectCachedStructured, toCachedStructured } from './videoDigestCache.shared.js';
import { appendEtaToDetail, createEtaEstimator } from './videoDigestBudget.shared.js';
/** 单帧 OCR 的安全出口：通道故障一律归一成逐帧失败（档案标「待核」） */
async function recognizeFrameSafely(pool, framePath, options) {
    try {
        return await pool.recognize(framePath, options);
    }
    catch (error) {
        if (error instanceof NoOcrLaneAvailableError)
            return { ok: false, reason: '识别通道不可用' };
        log.warn(`[videoDigest] 帧识别通道异常：${framePath}`, error);
        return { ok: false, reason: 'OCR 引擎异常' };
    }
}
function putCacheEntry(cacheSession, entry) {
    if (!cacheSession)
        return;
    cacheSession.put(entry);
    if (cacheSession.shouldFlush())
        cacheSession.flush();
}
function applyFrameScene(state, result, info, sceneType, vlmMessages, docBlocks) {
    result.sceneType = sceneType;
    state.sceneCounts[sceneType] += 1;
    if (sceneType === 'chat') {
        const merged = mergeFrameMessages({
            vlmMessages,
            ocrLineTexts: info.ocrLineTexts,
            timeRange: info.timeRange,
            frameIndex: info.frameIndex,
            frameRef: info.frameRef,
            keepEvidenceLines: true
        });
        result.messages = merged.messages;
        result.stats = merged.stats;
        if (info.framePath) {
            scheduleChatShadowFrame({
                frameIndex: info.frameIndex,
                frameRef: info.frameRef,
                framePath: info.framePath,
                ocrLineTexts: info.ocrLineTexts,
                ...(info.ocr.positionedLines ? { positionedLines: info.ocr.positionedLines } : {}),
                ...(info.ocr.frameSize ? { frameSize: info.ocr.frameSize } : {}),
                vlmMessages
            });
        }
        return true;
    }
    if (sceneType === 'document') {
        const merged = mergeFrameDocBlocks({
            docBlocks,
            ocrLineTexts: info.ocrLineTexts,
            positionedLines: info.ocr.positionedLines,
            frameSize: info.ocr.frameSize
        });
        result.docLines = merged.lines;
        result.docStats = merged.stats;
        return true;
    }
    return false;
}
async function resolveVlmStructure(ctx, state, info, result) {
    const { group, frameIndex, framePath, frameRef, ocr, ocrLineTexts, cacheEntry, cached } = info;
    const structuredHit = cached && state.vlmFingerprint ? selectCachedStructured(cached, state.vlmFingerprint) : null;
    const band = advanceContentBand(state.bandCursor, ocrLineTexts);
    if (!ctx.visualJudge || state.vlmSkipReason) {
        state.coverageGaps.push({
            startMs: group.startMs, endMs: group.endMs, reason: 'vlm_disabled',
            detail: state.vlmSkipReason ?? '本次未开启视觉判断', frameIndex
        });
        return false;
    }
    if (!framePath && !structuredHit)
        return false;
    if (isFrameBelowOcrConfidence(ocr.positionedLines)) {
        state.guardSkippedFrames += 1;
        state.coverageGaps.push({ startMs: group.startMs, endMs: group.endMs, reason: 'blur_guard', frameIndex });
        return false;
    }
    if (!band.isNewBand && state.lastScreen && isSameScreenText(state.lastScreen.lines, ocrLineTexts)) {
        state.reusedFrames += 1;
        const reused = state.lastScreen.structured;
        if (state.vlmFingerprintUsable)
            putCacheEntry(ctx.cacheSession, { ...cacheEntry, structured: reused, vlmFingerprint: state.vlmFingerprint });
        return applyFrameScene(state, result, info, reused.sceneType, reused.messages, reused.docBlocks);
    }
    if (structuredHit) {
        state.vlmBands += 1;
        state.lastScreen = { lines: ocrLineTexts, structured: structuredHit };
        return applyFrameScene(state, result, info, structuredHit.sceneType, structuredHit.messages, structuredHit.docBlocks);
    }
    if (!hasJudgeBudget({ budget: state.vlmBandBudget, spent: state.vlmBands })) {
        if (!state.vlmBudgetWarned) {
            state.vlmBudgetWarned = true;
            log.warn(`[videoDigest] 视觉判读预算 ${state.vlmBandBudget} 段已用完，未轮到的画面只保留文字`);
        }
        state.coverageGaps.push({ startMs: group.startMs, endMs: group.endMs, reason: 'vlm_budget', frameIndex });
        return false;
    }
    return await callVlmForFrame(ctx, state, info, result);
}
async function callVlmForFrame(ctx, state, info, result) {
    const { group, frameIndex, framePath, frameRef, ocrLineTexts, cacheEntry } = info;
    if (!framePath)
        return false;
    state.vlmBands += 1;
    const parsed = await parseFrameChatFile(framePath, {
        signal: ctx.signal,
        systemPrompt: FRAME_SCENE_VIDEO_PROMPT,
        maxWidth: VIDEO_VLM_MAX_WIDTH,
        thinking: ctx.thinkingEnabled ? 'enabled' : 'disabled'
    });
    if (parsed.ok) {
        const structured = toCachedStructured(parsed);
        state.lastScreen = { lines: ocrLineTexts, structured };
        if (state.vlmFingerprintUsable)
            putCacheEntry(ctx.cacheSession, { ...cacheEntry, structured, vlmFingerprint: state.vlmFingerprint });
        return applyFrameScene(state, result, info, parsed.sceneType, parsed.messages, parsed.docBlocks);
    }
    state.coverageGaps.push({
        startMs: group.startMs, endMs: group.endMs, reason: 'vlm_disabled',
        frameIndex, detail: parsed.reason || '本屏视觉结构未完成'
    });
    if (parsed.reason !== '任务已取消')
        log.warn(`[videoDigest] 画面结构判读失败 ${frameRef}：${parsed.reason}`);
    if (parsed.unavailable)
        state.vlmSkipReason = parsed.reason;
    return false;
}
async function loadOrRecognizeFrame(ctx, frameIndex, framePath) {
    const cached = ctx.cacheSession?.get(frameIndex) ?? null;
    if (cached) {
        return {
            cached,
            ocr: {
                ok: true,
                lines: cached.lines,
                ...(cached.positionedLines ? { positionedLines: cached.positionedLines } : {}),
                ...(cached.frameSize ? { frameSize: cached.frameSize } : {})
            }
        };
    }
    const ocr = framePath
        ? await recognizeFrameSafely(ctx.pool, framePath, { signal: ctx.signal, timeoutMs: ctx.frameOcrTimeoutMs })
        : { ok: false, reason: '帧文件缺失' };
    return { cached: null, ocr };
}
async function processSingleGroup(ctx, state, group) {
    const frameIndex = group.representativeIndex;
    const framePath = ctx.framePaths[frameIndex];
    const timeRange = { startMs: group.startMs, endMs: group.endMs };
    const frameRef = formatFrameRef(frameIndex);
    const result = {
        frameIndex, startMs: group.startMs, endMs: group.endMs, stable: group.stable,
        messages: [], stats: null, docLines: [], docStats: null, titleInput: null
    };
    const { cached, ocr } = await loadOrRecognizeFrame(ctx, frameIndex, framePath);
    state.ocrDone += 1;
    const announcingResume = state.ocrDone === 1 && state.plannedCacheHits > 0;
    if (!cached)
        state.eta.markFreshDone();
    const baseDetail = announcingResume
        ? `这次接着上次看过的 ${state.plannedCacheHits} 段画面继续`
        : `已看 ${state.ocrDone} / ${ctx.groups.length} 段画面`;
    ctx.emitOcrProgress(appendEtaToDetail(baseDetail, state.eta.estimate(state.freshTotal)?.text ?? ''), state.ocrDone, announcingResume);
    if (!ocr.ok) {
        state.ocrFailureCount += 1;
        if (ocr.reason !== '任务已取消')
            log.warn(`[videoDigest] 代表帧 OCR 失败 #${frameIndex}：${ocr.reason}`);
        state.coverageGaps.push({
            startMs: group.startMs, endMs: group.endMs, reason: 'ocr_failed',
            frameIndex, ...(ocr.reason ? { detail: ocr.reason } : {})
        });
        return result;
    }
    const cacheEntry = {
        frameIndex, ok: true, lines: ocr.lines,
        ...(ocr.positionedLines ? { positionedLines: ocr.positionedLines } : {}),
        ...(ocr.frameSize ? { frameSize: ocr.frameSize } : {})
    };
    if (!cached)
        putCacheEntry(ctx.cacheSession, cacheEntry);
    const ocrLineTexts = ocr.positionedLines?.map((line) => line.text) ?? ocr.lines;
    if (ocr.positionedLines?.length && ocr.frameSize)
        result.titleInput = { frameSize: ocr.frameSize, positionedLines: ocr.positionedLines };
    if (ocrLineTexts.length === 0) {
        state.coverageGaps.push({ startMs: group.startMs, endMs: group.endMs, reason: 'frame_not_ocr', frameIndex, detail: '该画面没有识别出文字' });
        return result;
    }
    const visualSignature = framePath ? await loadFrameSignature(framePath).catch(() => null) : null;
    state.screenRecognitions.set(frameIndex, {
        lines: ocrLineTexts,
        ...(ocr.positionedLines ? { positionedLines: ocr.positionedLines } : {}),
        ...(visualSignature ? { visual: visualSignature } : {})
    });
    const info = { group, frameIndex, framePath, frameRef, timeRange, ocr, ocrLineTexts, cacheEntry, cached };
    if (await resolveVlmStructure(ctx, state, info, result))
        return result;
    result.messages = buildTextOnlyMessages(ocrLineTexts, timeRange, frameIndex, frameRef, { keepEvidenceLines: true });
    return result;
}
function createFramePipelineState(ctx) {
    const readiness = checkFrameChatParseAvailable();
    const vlmSkipReason = ctx.visualJudge ? (readiness.ok ? null : (readiness.reason ?? '模型不可用')) : '没开 AI 判断';
    if (vlmSkipReason)
        log.info(`[videoDigest] 画面只做本地文字识别，本次没有说话方向：${vlmSkipReason}`);
    const vlmBandBudget = resolveVlmBandBudget(ctx.durationMs);
    if (!vlmSkipReason)
        log.info(`[videoDigest] 视觉判读预算 ${vlmBandBudget} 段（按帧数给足，仅在极长视频上兜底）`);
    const vlmFingerprint = ctx.cacheSession ? resolveVlmFingerprint({ thinkingEnabled: ctx.thinkingEnabled }) : '';
    const plannedCacheHits = ctx.cacheSession
        ? ctx.groups.reduce((n, g) => n + (ctx.cacheSession.has(g.representativeIndex) ? 1 : 0), 0)
        : 0;
    if (plannedCacheHits > 0)
        log.info(`[videoDigest] 断点续跑：${plannedCacheHits} / ${ctx.groups.length} 段画面沿用上次结果`);
    return {
        vlmSkipReason,
        vlmBandBudget,
        vlmBands: 0,
        vlmBudgetWarned: false,
        bandCursor: openContentBandCursor(),
        coverageGaps: [],
        reusedFrames: 0,
        lastScreen: null,
        sceneCounts: { chat: 0, document: 0, other: 0 },
        guardSkippedFrames: 0,
        ocrFailureCount: 0,
        ocrDone: 0,
        vlmFingerprint,
        vlmFingerprintUsable: vlmFingerprint !== '' && vlmFingerprint !== VIDEO_OCR_FINGERPRINT_UNKNOWN,
        plannedCacheHits,
        eta: createEtaEstimator({ now: () => Date.now() }),
        freshTotal: Math.max(0, ctx.groups.length - plannedCacheHits),
        screenRecognitions: new Map()
    };
}
/** 并发执行全部代表帧的本机 OCR 与可选视觉判读，返回帧结果及统计 */
export async function processRepresentativeFrames(ctx) {
    const state = createFramePipelineState(ctx);
    const frames = await mapWithConcurrency(ctx.groups, ctx.lanes, (group) => processSingleGroup(ctx, state, group), ctx.signal);
    await drainChatShadow();
    const poolStats = ctx.pool.getStats();
    log.info(`[videoDigest] OCR 池收工：计划 ${poolStats.lanes} 路，建 ${poolStats.laneCount} 路，` +
        `在岗 ${poolStats.liveLanes} 路（就绪 ${poolStats.readyOrdinals.length} 路）` +
        `${poolStats.retiredOrdinals.length > 0 ? `，退役第 ${poolStats.retiredOrdinals.join('/')} 路` : ''}` +
        `，失败 ${state.ocrFailureCount} 段`);
    return {
        frames,
        screenRecognitions: state.screenRecognitions,
        coverageGaps: state.coverageGaps,
        ocrFailureCount: state.ocrFailureCount,
        vlmBands: state.vlmBands,
        sceneCounts: state.sceneCounts,
        guardSkippedFrames: state.guardSkippedFrames,
        reusedFrames: state.reusedFrames
    };
}
