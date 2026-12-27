/** Juscite adapter: retained work stages, existing Paddle GPU worker, independent local ASR,
 * same upstream grouping/deduplication/coverage algorithms; external providers require owner authorization.
 * 视频拆解 · 编排服务（spec-录屏转聊天台账 CAP-1~4/7/8）
 *
 * 编排层只管顺序、进度、取消与清理；代表帧 OCR/判读见 videoDigestFrames.js，
 * 投影/缺口/台账见 videoDigestProjection.js，音轨转写见 videoDigestAudio.js。
 */
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import log from '../logger.js';
import { transcriptionSettings } from '../transcription/transcriptionService.js';
import { MAX_VIDEO_DURATION_MS, MAX_VIDEO_FILE_SIZE_BYTES, buildVideoArchiveMarkdown, countStableScreens, formatTimecode, groupFramesByStability, pickConversationTitle, resolveOcrLanePlan, resolveVisualJudgeEnabled, selectFrameOcrTimeoutMs, videoTooLargeMessage, videoTooLongMessage } from './videoDigest.shared.js';
import { extractFramesToDir, probeVideo } from './videoMedia.js';
import { computeAdjacentDiffs } from './videoFrameSampler.js';
import { recognizeFrameLines, warmupFrameOcr } from './videoOcr.js';
import { createVideoOcrPool } from './videoOcrPool.js';
import { ONNX_WORKER_SERVICE_NAME } from '../../knowledge-engine/worker/onnxWorkerProtocol.js';
import { OnnxWorkerClient } from '../../knowledge-engine/worker/onnxWorkerClient.js';
import { createVideoDigestCacheSession, hashVideoContent, pruneExpiredVideoDigestCache, resolveVideoDigestCacheRoot } from './videoDigestCache.js';
import { estimateDigestDiskUsageBytes, evaluateDigestResourceBudget } from './videoDigestBudget.shared.js';
import { formatBytes } from '../diskUsage.shared.js';
import { getAvailableMemBytes, getFreeDiskBytes } from '../systemProbes.js';
import { TRANSCRIPTION_PHASE_TITLES, isAbortError, transcribeAudioTrack } from './videoDigestAudio.js';
import { processRepresentativeFrames } from './videoDigestFrames.js';
import { buildCancelledResult, buildGapsAndLedger, buildStableScreens, logChatMergeStats, projectMergedLines } from './videoDigestProjection.js';
const PHASE_TITLES = {
    probing: '正在打开视频…',
    extracting: '正在看画面…',
    grouping: '正在看画面…',
    ocr: '正在识别画面上的字…',
    transcribing: '正在把说话转成文字…'
};
const PHASE_RANGES = {
    probing: [0, 3],
    extracting: [3, 40],
    grouping: [40, 48],
    ocr: [48, 92],
    transcribing: [92, 100]
};
function scalePercent(range, ratio) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
    return Math.round(range[0] + (range[1] - range[0]) * clamped);
}
/** 进度节流：只在百分比推进 ≥1 或距上次 ≥400ms 时发射；阶段切换用 force 强制发射 */
function createProgressEmitter(onProgress) {
    let lastPercent = -1;
    let lastAt = 0;
    return (progress, force = false) => {
        if (!onProgress)
            return;
        const now = Date.now();
        if (!force && (progress.percent <= lastPercent || now - lastAt < 400))
            return;
        lastPercent = progress.percent;
        lastAt = now;
        onProgress(progress);
    };
}
const TEMP_DIR_PREFIX = 'doc_worker-video-digest-';
const STALE_TEMP_DIR_MAX_AGE_MS = 2 * 60 * 60 * 1000;
async function cleanupStaleTempDirs(root) {
    let entries;
    try {
        entries = await readdir(root);
    }
    catch {
        return;
    }
    const now = Date.now();
    for (const name of entries) {
        if (!name.startsWith(TEMP_DIR_PREFIX))
            continue;
        const target = join(root, name);
        try {
            const info = await stat(target);
            if (!info.isDirectory() || now - info.mtimeMs < STALE_TEMP_DIR_MAX_AGE_MS)
                continue;
            await rm(target, { recursive: true, force: true });
            log.info(`[videoDigest] 已清理遗留临时目录：${target}`);
        }
        catch { /* 清理失败不影响本次拆解 */ }
    }
}
function readProbe(read, label) {
    try {
        return read();
    }
    catch (error) {
        log.warn(`[videoDigest] 读取${label}失败，按未知放行`, error);
        return null;
    }
}
async function validateAndProbeVideo(params, emit) {
    const { filePath, fileName, signal } = params;
    emit({ phase: 'probing', title: PHASE_TITLES.probing, detail: fileName, percent: 0 }, true);
    let fileSizeBytes = params.fileSizeBytes;
    try {
        fileSizeBytes = (await stat(filePath)).size;
    }
    catch {
        return { error: { status: 'error', code: 'file_missing', message: '视频文件不存在或无法读取，请确认文件仍在本机后重新拖入。' } };
    }
    if (fileSizeBytes > MAX_VIDEO_FILE_SIZE_BYTES)
        return { error: { status: 'error', code: 'too_large', message: videoTooLargeMessage(fileSizeBytes) } };
    const probe = await probeVideo(filePath, { signal });
    if (probe.durationMs > MAX_VIDEO_DURATION_MS)
        return { error: { status: 'error', code: 'too_long', message: videoTooLongMessage(probe.durationMs) } };
    emit({ phase: 'probing', title: PHASE_TITLES.probing, detail: `${fileName} · ${formatTimecode(probe.durationMs)}`, percent: PHASE_RANGES.probing[1] }, true);
    return { fileSizeBytes, probe };
}
function checkResourceBudget(params, probe, tempRootDir) {
    const probes = params.probes ?? { freeMemBytes: getAvailableMemBytes, freeDiskBytes: getFreeDiskBytes };
    const freeMemBytes = readProbe(probes.freeMemBytes, '可用内存');
    const freeDiskBytes = readProbe(() => probes.freeDiskBytes(tempRootDir), '磁盘余量');
    const requiredDiskBytes = estimateDigestDiskUsageBytes({
        durationMs: probe.durationMs,
        hasAudio: probe.hasAudio,
        asrConfigured: transcriptionSettings.getProvider() !== null
    });
    const budget = evaluateDigestResourceBudget({ freeMemBytes, freeDiskBytes, requiredDiskBytes });
    if (!budget.ok) {
        log.info(`[videoDigest] 开跑前资源不足（${budget.code}）：可用内存 ${freeMemBytes === null ? '未知' : formatBytes(freeMemBytes)}；磁盘需 ${formatBytes(requiredDiskBytes)}，剩 ${freeDiskBytes === null ? '未知' : formatBytes(freeDiskBytes)}`);
        return { probes, error: { status: 'error', code: budget.code, message: budget.message } };
    }
    return { probes, error: null };
}
function createDigestOcrPool(params, probes) {
    const lanePlan = resolveOcrLanePlan({
        cpuCount: cpus().length,
        totalMemoryBytes: totalmem(),
        env: { ...process.env, DOC_WORKER_VIDEO_OCR_LANES: params.ocrLanes === 2 ? undefined : '1' }
    });
    const frameOcrTimeoutMs = selectFrameOcrTimeoutMs(lanePlan.lanes);
    let laneSeq = 0;
    const pool = createVideoOcrPool({
        lanes: lanePlan.lanes,
        clientFactory: () => new OnnxWorkerClient({
            serviceName: laneSeq++ === 0 ? ONNX_WORKER_SERVICE_NAME : `${ONNX_WORKER_SERVICE_NAME}-p2`
        }),
        warmup: (client) => warmupFrameOcr(client),
        recognizeFrame: (framePath, options) => recognizeFrameLines(framePath, options),
        freeMemBytes: () => readProbe(probes.freeMemBytes, '可用内存'),
        onWarn: (message) => log.warn(message)
    });
    log.info(`[videoDigest] OCR 分档：${lanePlan.lanes} 路（${lanePlan.reason}），单帧预算 ${frameOcrTimeoutMs}ms`);
    return { lanePlan, frameOcrTimeoutMs, pool, warmupPromise: pool.ensureReady() };
}
async function extractAndGroupFrames(params, probe, tempDir, emit, warmupPromise, contentHashPromise) {
    const { filePath, signal } = params;
    const framePaths = await extractFramesToDir({
        filePath,
        outputDir: join(tempDir, 'frames'),
        durationMs: probe.durationMs,
        signal,
        onProgress: (progress) => {
            const shownMs = Math.min(progress.outTimeMs, probe.durationMs);
            emit({
                phase: 'extracting', title: PHASE_TITLES.extracting,
                detail: `已处理 ${formatTimecode(shownMs)} / ${formatTimecode(probe.durationMs)}`,
                percent: scalePercent(PHASE_RANGES.extracting, shownMs / probe.durationMs)
            });
        }
    });
    if (signal.aborted)
        return { early: { status: 'cancelled' } };
    if (framePaths.length === 0)
        return { early: { status: 'error', code: 'no_frames', message: '这个视频打不开，可能已损坏或格式不支持，可以换个格式再试。' } };
    emit({ phase: 'extracting', title: PHASE_TITLES.extracting, detail: `共 ${formatTimecode(probe.durationMs)}`, percent: PHASE_RANGES.extracting[1] }, true);
    const warmup = await warmupPromise;
    if (!warmup.ok)
        log.warn(`[videoDigest] OCR 未就绪，继续抽帧与音轨；未识别画面均进缺口表：${warmup.reason ?? '未知原因'}`);
    const contentHash = await contentHashPromise;
    let cacheSession = null;
    if (contentHash) {
        const session = createVideoDigestCacheSession({
            contentHash, frameCount: framePaths.length, durationMs: probe.durationMs,
            ...(params.cacheRootDir ? { cacheRootDir: params.cacheRootDir } : {})
        });
        if (session) {
            cacheSession = session;
            if (!session.load())
                log.info('[videoDigest] 上次的识别结果不可用（首次拆解或版本已变），本次从零识别');
        }
    }
    const diffs = await computeAdjacentDiffs(framePaths, {
        signal,
        onProgress: (done, total) => emit({
            phase: 'grouping', title: PHASE_TITLES.grouping,
            detail: `已核对 ${done} / ${total} 张画面`,
            percent: scalePercent(PHASE_RANGES.grouping, total > 0 ? done / total : 0)
        })
    });
    if (signal.aborted)
        return { cacheSession, early: { status: 'cancelled' } };
    const groups = groupFramesByStability(diffs);
    emit({ phase: 'grouping', title: PHASE_TITLES.grouping, detail: `共 ${groups.length} 张画面`, percent: PHASE_RANGES.grouping[1] }, true);
    return { framePaths, groups, warmup, cacheSession };
}
async function finalizeDigest(ctx, frameOutcome) {
    const { params, fileSizeBytes, probe, tempDir, emit, framePaths, groups, warmup, cacheSession } = ctx;
    const { fileName, filePath, signal } = params;
    const { frames, screenRecognitions, coverageGaps, ocrFailureCount, vlmBands, sceneCounts, guardSkippedFrames, reusedFrames } = frameOutcome;
    const partialMeta = { fileName, fileSizeBytes, durationMs: probe.durationMs, groupCount: groups.length, ocrFailureCount };
    if (signal.aborted)
        return buildCancelledResult(partialMeta, projectMergedLines(frames).mergedLines);
    emit({
        phase: 'ocr', title: PHASE_TITLES.ocr,
        detail: `共 ${groups.length} 段画面${ocrFailureCount > 0 ? `（${ocrFailureCount} 段没认出来）` : ''}`,
        percent: PHASE_RANGES.ocr[1]
    }, true);
    const { mergedLines, merged, skippedTextless, zeroAlignFrames, emptyTimeAnchors, timeBacktracks } = projectMergedLines(frames);
    if (timeBacktracks.length > 0) {
        log.warn(`[videoDigest] 时间条往回走 ${timeBacktracks.length} 处（录屏中途翻看了更早的对话），这些位置的消息顺序可能与实际时间相反：${timeBacktracks.slice(0, 3).join('；')}${timeBacktracks.length > 3 ? ' 等' : ''}`);
    }
    logChatMergeStats(frames, { merged, skippedTextless, zeroAlignFrames }, vlmBands, sceneCounts, guardSkippedFrames, reusedFrames);
    const { gaps, ledger } = buildGapsAndLedger(frames, mergedLines, coverageGaps, emptyTimeAnchors);
    const stableScreens = buildStableScreens(frames);
    const conversationTitle = pickConversationTitle(frames.map((frame) => frame.titleInput).filter((input) => input !== null));
    const audio = await transcribeAudioTrack({
        videoPath: filePath, fileName, tempDir, durationMs: probe.durationMs, hasAudio: probe.hasAudio,
        visualJudge: params.audioTranscription !== false, signal,
        onPhase: (phase) => {
            params.onTranscriptionPhase?.(phase);
            emit({
                phase: 'transcribing', title: TRANSCRIPTION_PHASE_TITLES[phase], detail: '',
                percent: scalePercent(PHASE_RANGES.transcribing, phase === 'uploading' ? 0.2 : phase === 'queued' ? 0.5 : 0.8)
            }, true);
        }
    });
    if (audio === 'cancelled')
        return buildCancelledResult(partialMeta, mergedLines);
    emit({ phase: 'transcribing', title: '正在整理结果…', detail: `画面文字已整理成 ${mergedLines.length} 行`, percent: 98 }, true);
    const archiveMarkdown = buildVideoArchiveMarkdown({
        privacyNotice: params.privacyNotice, fileName, fileSizeBytes, durationMs: probe.durationMs,
        frameCount: framePaths.length, groups, ocrFrameCount: groups.length, ocrFailureCount,
        mergedLines, stableScreens, audio, gaps, conversationTitle
    });
    return {
        status: 'ok',
        digest: {
            fileName, fileSizeBytes, durationMs: probe.durationMs, frameCount: framePaths.length,
            groupCount: groups.length, stableScreenCount: countStableScreens(groups), ocrFrameCount: groups.length,
            ocrFailureCount, ...(!warmup.ok ? { ocrUnavailableReason: warmup.reason } : {}),
            ocrCacheHitCount: cacheSession?.hitCount() ?? 0,
            mergedLines, stableScreens, screenGroups: groups, screenRecognitions, audio, archiveMarkdown, ledger
        }
    };
}
async function cleanupDigestResources(cacheSession, ocrPool, tempDir, retainWorkDir) {
    cacheSession?.flush();
    if (ocrPool) {
        await ocrPool.dispose().catch((err) => log.warn('[videoDigest] OCR 通道释放失败（不影响拆解结果）', err));
    }
    if (tempDir && !retainWorkDir) {
        await rm(tempDir, { recursive: true, force: true }).catch(async () => {
            await new Promise((resolve) => setTimeout(resolve, 500));
            await rm(tempDir, { recursive: true, force: true }).catch((err) => log.warn(`[videoDigest] 临时目录清理失败：${tempDir}`, err));
        });
    }
}
/** 拆解一个视频，产出视频档案（画面文字 + 音轨文字）；所有失败归一为 error/cancelled */
export async function digestVideo(params) {
    const emit = createProgressEmitter(params.onProgress);
    const visualJudge = resolveVisualJudgeEnabled(params.visualJudge);
    let tempDir = null;
    let cacheSession = null;
    let ocrPool = null;
    if (!params.tempRootDir)
        await cleanupStaleTempDirs(tmpdir());
    if (!params.cacheRootDir) {
        const cacheRoot = resolveVideoDigestCacheRoot();
        if (cacheRoot)
            void pruneExpiredVideoDigestCache(cacheRoot, Date.now()).catch((err) => log.warn('[videoDigest] 旧识别缓存清理失败', err));
    }
    try {
        const validated = await validateAndProbeVideo(params, emit);
        if (validated.error)
            return validated.error;
        const { fileSizeBytes, probe } = validated;
        const tempRootDir = params.tempRootDir ?? tmpdir();
        const budgetCheck = checkResourceBudget(params, probe, tempRootDir);
        if (budgetCheck.error)
            return budgetCheck.error;
        const { lanePlan, frameOcrTimeoutMs, pool, warmupPromise } = createDigestOcrPool(params, budgetCheck.probes);
        ocrPool = pool;
        const contentHashPromise = params.contentHash ? Promise.resolve(params.contentHash) : hashVideoContent(params.filePath);
        tempDir = params.workDir ?? await mkdtemp(join(tempRootDir, TEMP_DIR_PREFIX));
        const extracted = await extractAndGroupFrames(params, probe, tempDir, emit, warmupPromise, contentHashPromise);
        if (extracted.cacheSession)
            cacheSession = extracted.cacheSession;
        if (extracted.early)
            return extracted.early;
        const { framePaths, groups, warmup } = extracted;
        const frameOutcome = await processRepresentativeFrames({
            groups, framePaths, pool, lanes: lanePlan.lanes, frameOcrTimeoutMs,
            signal: params.signal, cacheSession, visualJudge,
            thinkingEnabled: params.thinkingEnabled === true, durationMs: probe.durationMs,
            emitOcrProgress: (detail, done, force) => emit({
                phase: 'ocr', title: PHASE_TITLES.ocr, detail,
                percent: scalePercent(PHASE_RANGES.ocr, groups.length > 0 ? done / groups.length : 0)
            }, force)
        });
        return await finalizeDigest({ params, fileSizeBytes, probe, tempDir, emit, framePaths, groups, warmup, cacheSession }, frameOutcome);
    }
    catch (err) {
        if (isAbortError(err, params.signal))
            return { status: 'cancelled' };
        log.error('[videoDigest] 视频拆解失败', err);
        return { status: 'error', code: 'digest_failed', message: '这个视频没能读完，稍后再试一次。' };
    }
    finally {
        await cleanupDigestResources(cacheSession, ocrPool, tempDir, params.retainWorkDir);
    }
}
