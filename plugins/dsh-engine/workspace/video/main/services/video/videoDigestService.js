/** Juscite adapter: retained work stages, existing Paddle GPU worker, independent local ASR,
 * same upstream grouping/deduplication/coverage algorithms; external providers require owner authorization.
 * 视频拆解 · 编排服务（spec-录屏转聊天台账 CAP-1~4/7/8）
 *
 * 一次拆解的完整流程：
 *   探测元信息 → 抽帧(fps=2) → 相邻帧像素 diff → 分组筛稳定屏
 *   → 代表帧 OCR 供字 →（可选）视觉模型三态路由（chat 消息级 / document 块级 /
 *   other 纯文字）→ 合并与跨屏去重 → 抽音轨 → 既有云端 ASR → 组装视频档案 Markdown
 *
 * 编排层只管顺序、进度、取消与清理；判定与算法全在 videoDigest.shared.ts，
 * 消息级合并与说话人映射在 ../vision/chatMessages.shared.ts，
 * 视觉判读在 ../vision/frameVision.ts，
 * 进程与二进制在 videoFfmpeg.ts，OCR 通道在 videoOcr.ts。
 *
 * 隐私两档（SPEC Constraints）：画面帧全程本机 OCR；音轨走既有云端 ASR。
 * 例外：模型配置勾了「支持多模态（图片输入）」时，代表帧会发往该模型
 * （只判场景与结构——消息级/文档块，模型回的文字一律不采用；糊帧守卫直接不调）。
 * 没有独立开关：取消多模态勾选即回到全程本机。
 */
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import log from '../logger.js';
import { transcriptionCredentialStore, transcriptionService, transcriptionSettings } from '../transcription/transcriptionService.js';
import { TRANSCRIPTION_PROVIDER_LABELS } from '../transcription/transcriptionProvider.shared.js';
import { MAX_VIDEO_DURATION_MS, MAX_VIDEO_FILE_SIZE_BYTES, VIDEO_VLM_MAX_WIDTH, buildVideoArchiveMarkdown, countStableScreens, formatDuration, resolveAudioTranscriptionMode, resolveVisualJudgeEnabled, formatFrameRef, formatMessagePlaceholder, formatTimecode, groupFramesByStability, isSameScreenText, pickConversationTitle, projectLedger, resolveOcrLanePlan, resolveVlmBandBudget, selectFrameOcrTimeoutMs, videoTooLargeMessage, videoTooLongMessage } from './videoDigest.shared.js';
import { buildTextOnlyMessages, dedupeAcrossFrames, mergeFrameMessages, normalizeForMatch } from '../vision/chatMessages.shared.js';
import { advanceContentBand, countGapsByReason, hasJudgeBudget, mergeCoverageGaps, openContentBandCursor, totalGapMs } from '../vision/coverage.shared.js';
import { deriveChatTimeAnchors, emptyAnchorsToCoverageGaps } from '../vision/chatTimeAnchor.shared.js';
import { docDedupeGuard, mergeFrameDocBlocks } from '../vision/docBlocks.shared.js';
import { checkFrameChatParseAvailable, FRAME_SCENE_VIDEO_PROMPT, isFrameBelowOcrConfidence, parseFrameChatFile } from '../vision/frameVision.js';
// 本地版面影子比对（只写台账，不改产物）：见 localChatShadow.ts 头注释
import { drainChatShadow, scheduleChatShadowFrame } from '../vision/localChatShadow.js';
import { extractAudioTrack, extractFramesToDir, probeVideo } from './videoMedia.js';
import { isSilentAudioFile } from './videoSilence.js';
import { computeAdjacentDiffs, loadFrameSignature } from './videoFrameSampler.js';
import { isOcrEngineAvailable, mapWithConcurrency, recognizeFrameLines, warmupFrameOcr } from './videoOcr.js';
import { createVideoOcrPool, NoOcrLaneAvailableError } from './videoOcrPool.js';
import { ONNX_WORKER_SERVICE_NAME } from '../../knowledge-engine/worker/onnxWorkerProtocol.js';
import { OnnxWorkerClient } from '../../knowledge-engine/worker/onnxWorkerClient.js';
import { createVideoDigestCacheSession, hashVideoContent, pruneExpiredVideoDigestCache, resolveVideoDigestCacheRoot, resolveVlmFingerprint } from './videoDigestCache.js';
import { VIDEO_OCR_FINGERPRINT_UNKNOWN, selectCachedStructured, toCachedStructured } from './videoDigestCache.shared.js';
import { appendEtaToDetail, createEtaEstimator, estimateDigestDiskUsageBytes, evaluateDigestResourceBudget } from './videoDigestBudget.shared.js';
import { formatBytes } from '../diskUsage.shared.js';
import { getAvailableMemBytes, getFreeDiskBytes } from '../systemProbes.js';
/** 内部说话人 → 台账前缀口径（recordist = 录屏者那侧，不等于「我方」） */
function sideOfSpeaker(speaker) {
    if (speaker === 'self')
        return 'recordist';
    if (speaker === 'counterpart')
        return 'counterpart';
    if (speaker === 'system')
        return 'system';
    return undefined;
}
/**
 * 盲跳检测：相邻代表帧各自都读出了话，却一条都对不上（AD-4 `blind_jump`）。
 *
 * 正常滚动时前后两屏必然有重叠消息——手机一屏十几条，滚一格仍会留下大半。
 * 零重合说明中间发生过快速跳转 / 翻页，跨过去的那段内容没有任何一帧看过：
 * 它不是被去重掉了，而是**从来没进来过**，必须进未覆盖表。
 *
 * 只比「聊天气泡文字」：文档屏每页本就不同，other 屏（看图/看视频）之间也天然无关，
 * 拿它们做重合判断只会制造假缺口。
 *
 * 时间条（type=time）不算重合证据：它随滚动留在原地不动，前后两屏都会读到
 * 同一个 `14:30`。若把它计入，正文全被换掉的那一屏也会显示「有重叠」，
 * 真正的盲跳就此被掩盖——宁可多报一条缺口，不可漏报。
 */
function detectBlindJumps(frames) {
    const comparableTexts = (frame) => {
        if (frame.docLines.length > 0 || frame.sceneType === 'other')
            return [];
        return frame.messages
            .filter((message) => message.type !== 'time')
            .map((message) => message.text)
            .filter((text) => !!text)
            .map((text) => normalizeForMatch(text))
            .filter((text) => text.length > 0);
    };
    const gaps = [];
    for (let i = 1; i < frames.length; i += 1) {
        const prev = frames[i - 1];
        const current = frames[i];
        const before = comparableTexts(prev);
        const after = comparableTexts(current);
        // 两侧都要有“可比对的消息集合”：单条或空屏对不上是常态，不是跳转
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
/**
 * 合并自检（不是测试，是运行时可观测性）：合并的几种失败形态都长得像成功——
 * 聊天认领率过低时产物是一片「待核 + 无方向」；整段被判 other 时台账静默为空；
 * 文档块对齐全军覆没时结构全靠兜底（scene 误判或版面过怪，SCENE_MISJUDGE 口径）。
 * 三者都必须在日志里显形，否则只能事后对着空台账发愣。
 */
function logChatMergeStats(frames, dedupe, vlmBands, sceneCounts, guardSkippedFrames, reusedFrames) {
    // 全帧被守卫拦截（低清录屏的典型场景）时必须仍打印统计：守卫跳过数是新增的可观测口径
    if (vlmBands === 0 && guardSkippedFrames === 0)
        return;
    let totalLines = 0;
    let matchedLines = 0;
    let orphanMessages = 0;
    let unmatchedMessages = 0;
    let docTotalLines = 0;
    let docClaimedLines = 0;
    let docOrphanLines = 0;
    let docTables = 0;
    let docRowsLanded = 0;
    let docCellsDropped = 0;
    let docDeadFrames = 0;
    for (const frame of frames) {
        if (frame.stats) {
            totalLines += frame.stats.totalLines;
            matchedLines += frame.stats.matchedLines;
            orphanMessages += frame.stats.orphanMessages;
            unmatchedMessages += frame.stats.unmatchedMessages;
        }
        const docStats = frame.docStats;
        if (!docStats)
            continue;
        docTotalLines += docStats.totalLines;
        docClaimedLines += docStats.claimedLines;
        docOrphanLines += docStats.orphanLines;
        docTables += docStats.tables;
        docRowsLanded += docStats.tableRowsLanded;
        docCellsDropped += docStats.tableCellsDropped;
        // 块对齐全军覆没：结构大概率不可信（scene 误判或版面过怪），内容只剩兜底段落
        if (docStats.totalLines > 0 && docStats.alignedBlocks === 0)
            docDeadFrames += 1;
    }
    log.info(`[videoDigest] 画面合并：视觉判读 ${vlmBands} 条内容带（chat ${sceneCounts.chat} / document ${sceneCounts.document} / other ${sceneCounts.other}，守卫跳过 ${guardSkippedFrames} 段${reusedFrames > 0 ? `，同内容沿用 ${reusedFrames} 段` : ''}），` +
        `聊天 OCR 行 ${totalLines}，认领 ${matchedLines}，未归属 ${orphanMessages} 条，` +
        `未对上 ${unmatchedMessages} 条，跨屏合并 ${dedupe.merged} 条，` +
        `顺序零对齐 ${dedupe.zeroAlignFrames} 段`);
    // 顺序对不上的帧：消息全按新的留着（宁可多出重复行，也不丢），但台账可能与画面
    // 不是一一对应，必须显形——只多重复行时用户看得见，丢正文时看不见
    if (dedupe.zeroAlignFrames > 0) {
        log.warn(`[videoDigest] ${dedupe.zeroAlignFrames} 段画面的内容与前面一条都对不上顺序（多半是画面跳转），` +
            '这几段的消息已全部保留，台账里可能多出几条重复，建议抽查原视频核一下');
    }
    if (docTotalLines > 0) {
        log.info(`[videoDigest] 文档画面合并：OCR 行 ${docTotalLines}，块认领 ${docClaimedLines}（兜底 ${docOrphanLines}），` +
            `表格 ${docTables} 块落格 ${docRowsLanded} 行（置空单元格 ${docCellsDropped}）`);
    }
    if (totalLines >= 20 && matchedLines / totalLines < 0.2) {
        log.warn(`[videoDigest] 视觉判读文字与 OCR 大面积对不上（认领 ${matchedLines}/${totalLines}），` +
            '本次正文多为「待核」条目，建议对照原视频核一遍');
    }
    // 帧级「拿不准判 other」是设计接受的；但整段几乎全被判 other 时台账会静默为空，
    // 必须提醒抽查（比如模型对某类界面系统性误判）。document 不在此列：文档屏本就不产消息行
    if (vlmBands >= 10 && sceneCounts.other / vlmBands >= 0.9) {
        log.warn(`[videoDigest] ${vlmBands} 条内容带里 ${sceneCounts.other} 段被判为非会话非文档界面，` +
            '台账可能整段漏内容，建议抽查原视频确认判读是否可靠');
    }
    if (docDeadFrames > 0) {
        log.warn(`[videoDigest] ${docDeadFrames} 段判为文档但没有一个块对上 OCR（scene 误判或版面过怪），` +
            '内容已按纯段落保留，结构未整理，建议抽查');
    }
}
const PHASE_TITLES = {
    probing: '正在打开视频…',
    extracting: '正在看画面…',
    grouping: '正在看画面…',
    ocr: '正在识别画面上的字…',
    transcribing: '正在把说话转成文字…'
};
/**
 * 云端音轨三阶段的标题（上传 → 排队 → 转字）。
 *
 * 文案只能出现一份：调用方（聊天 / 材料行）都只消费进度事件，不再自己拼一套，
 * 否则同一个阶段会被推两次，那一行在两个标题之间来回跳。
 */
const TRANSCRIPTION_PHASE_TITLES = {
    uploading: '正在准备语音识别…',
    queued: '正在等待语音识别…',
    transcribing: PHASE_TITLES.transcribing
};
/**
 * 各阶段占整体进度的区间。
 * 经验权重：OCR 占大头（1 小时视频的主要耗时），抽帧其次，其余接近瞬时。
 */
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
/**
 * 进度节流：ffmpeg 每 0.5 秒吐一条进度、OCR 每帧收一次，直接透传会打爆 IPC。
 * 只在百分比推进 ≥1 或距上次 ≥400ms 时发射；阶段切换用 force 强制发射。
 */
function createProgressEmitter(onProgress) {
    let lastPercent = -1;
    let lastAt = 0;
    return (progress, force = false) => {
        if (!onProgress)
            return;
        const now = Date.now();
        const advanced = progress.percent > lastPercent;
        if (!force && (!advanced || now - lastAt < 400))
            return;
        lastPercent = progress.percent;
        lastAt = now;
        onProgress(progress);
    };
}
// ==================== 临时目录 ====================
const TEMP_DIR_PREFIX = 'doc-worker-video-digest-';
/**
 * 启动时清理上次运行遗留的拆解临时目录。
 *
 * finally 里会整目录删除，但进程被强杀（用户关窗口、应用崩溃、开发态重启）时
 * finally 根本不会执行，几百 MB 的帧 JPEG 会一直留在系统临时目录。这里按 mtime
 * 只删「超过 2 小时」的目录，正在跑的任务不会撞上这个时间窗。
 */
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
        catch {
            // 清理失败不影响本次拆解
        }
    }
}
/** 取消统一出口：ffmpeg 子进程被 kill 也走这里，避免把取消报成失败 */
function isAbortError(err, signal) {
    if (signal.aborted)
        return true;
    const message = err instanceof Error ? err.message : String(err);
    return /已取消|cancelled|aborted/i.test(message);
}
/**
 * 读一次资源探针：抛错按「未知」处理。
 *
 * `systemProbes` 自己已经吞掉异常返回 null，这里再兜一层，是为了让注入进来的
 * 假探针（测试或将来别的实现）抛错时，也不会把一次「不知道」升级成拆解失败——
 * 资源预检只拦「确定不够」（CAP-10）。
 */
function readProbe(read, label) {
    try {
        return read();
    }
    catch (error) {
        log.warn(`[videoDigest] 读取${label}失败，按未知放行`, error);
        return null;
    }
}
/**
 * 单帧 OCR 的安全出口：通道故障一律归一成**逐帧失败**（档案标「待核」）。
 *
 * 两路都退役、子进程集体崩溃这类事故不得把整段拆解判成失败（CAP-11 AC-6）——
 * 已经识别出来的画面仍然是用户的材料，剩下几帧标「待核」比整段重跑更靠谱。
 */
async function recognizeFrameSafely(pool, framePath, options) {
    try {
        return await pool.recognize(framePath, options);
    }
    catch (error) {
        if (error instanceof NoOcrLaneAvailableError) {
            return { ok: false, reason: '识别通道不可用' };
        }
        log.warn(`[videoDigest] 帧识别通道异常：${framePath}`, error);
        return { ok: false, reason: 'OCR 引擎异常' };
    }
}
// ==================== 帧结果投影（成功与停止部分成果共用） ====================
/**
 * 跨屏去重 + 投影成正文行（聊天流与文档流分开去重，结构不兼容）。
 *
 * 取消路径传进来的数组带空洞（mapWithConcurrency 未领取的槽位），
 * 先滤掉再投影；成功路径是稠密数组，过滤是恒等变换。
 */
function projectMergedLines(frames) {
    const completed = frames.filter((frame) => frame != null);
    const deduped = dedupeAcrossFrames(completed.map((frame) => ({
        timeRange: { startMs: frame.startMs, endMs: frame.endMs },
        messages: frame.messages
    })));
    /**
     * 时间归属必须在**去重之后**算：去重前同一条消息会在连续帧里重复出现、
     * 时间区间也还没并成最早出现时刻，算出来的锚点会指错对象。
     * 这一层只读 `type` / `text` / `timeRange` / `frameIndex`，不碰渲染。
     */
    const timeAnchors = deriveChatTimeAnchors(deduped.messages);
    const docDeduped = dedupeAcrossFrames(completed.flatMap((frame) => frame.docLines.length === 0
        ? []
        : [
            {
                timeRange: { startMs: frame.startMs, endMs: frame.endMs },
                messages: frame.docLines.map((line) => ({
                    ...line,
                    timeRange: { startMs: frame.startMs, endMs: frame.endMs },
                    frameIndex: frame.frameIndex
                }))
            }
        ]), { guard: docDedupeGuard });
    // 没有文字的（图片/语音/文件）也**不丢**：投影成类型占位行，标 placeholder。
    // 图片消息本身就是证据，静默丢弃等于让「发了张照片」这件事从台账里消失。
    const mergedLines = [];
    deduped.messages.forEach((message, index) => {
        const side = sideOfSpeaker(message.speaker);
        const afterTime = timeAnchors.anchors[index] ?? undefined;
        if (message.type === 'time') {
            // 时间条不是消息，是「以下消息不早于这时刻」的下界宣告：单列一行并标记，
            // 不参与占位/待核统计，也不带 afterTime（它自己的时间就是它自己）
            // 无字的 time 条没有信息量（它已经是「一个时刻」而已），不产空行；
            // 这类已在 `skippedTextless` 里记过账
            if (!message.text)
                return;
            mergedLines.push({
                text: message.text ?? '',
                frameIndex: message.frameIndex,
                timeMs: message.timeRange.startMs,
                ...(side ? { side } : {}),
                timeLine: true,
                // 时间条在台账里就是「系统」一类：类型只透传，不在投影层再判
                messageType: message.type
            });
            return;
        }
        if (!message.text) {
            mergedLines.push({
                // 纯 text 却没有文字（单字符守卫/空文本兜底）：仍是“有一条但读不出字”
                text: message.type === 'text'
                    ? '[未识别出文字的一条消息]'
                    : formatMessagePlaceholder(message.type),
                frameIndex: message.frameIndex,
                timeMs: message.timeRange.startMs,
                ...(side ? { side } : {}),
                placeholder: true,
                ...(afterTime ? { afterTime } : {}),
                messageType: message.type
            });
            return;
        }
        mergedLines.push({
            text: message.text,
            frameIndex: message.frameIndex,
            timeMs: message.timeRange.startMs,
            ...(side ? { side } : {}),
            ...(afterTime ? { afterTime } : {}),
            messageType: message.type
        });
    });
    // 文档行投影：kind/cells/needsReview 落数据（档案分段渲染与索引正文各取所需）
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
    // 聊天行与文档行按时间归并（帧序天然升序，稳定排序对纯聊天是恒等变换）
    mergedLines.sort((a, b) => a.timeMs - b.timeMs);
    return {
        mergedLines,
        merged: deduped.stats.merged + docDeduped.stats.merged,
        skippedTextless: deduped.stats.skippedTextless + docDeduped.stats.skippedTextless,
        // 文档侧一帧投该帧全部行，它的零对齐对本指标无意义，只读聊天侧的计数
        zeroAlignFrames: deduped.stats.zeroAlignFrames,
        emptyTimeAnchors: timeAnchors.emptyAnchors,
        timeBacktracks: timeAnchors.backtracks
    };
}
// ==================== 编排主流程 ====================
/**
 * 拆解一个视频，产出视频档案（画面文字 + 音轨文字）。
 *
 * 不抛错：所有失败都归一成 `{status:'error'}`，取消归一成 `{status:'cancelled'}`。
 * 临时目录（帧 JPEG + 音轨 WAV）在 finally 里整目录删除——1 小时视频可达数百 MB，
 * 不能留在用户磁盘上。
 *
 * 断点续跑（CAP-9）：画面识别结果按视频内容哈希落 `userData/cache/video-digest/`，
 * 中断（取消 / 崩溃 / 重启）后再拆同一视频只补未完成的部分。缓存的读写失败一律降级为
 * 「每次都重跑」，绝不阻断拆解。
 */
export async function digestVideo(params) {
    const emit = createProgressEmitter(params.onProgress);
    const { filePath, fileName, fileSizeBytes: declaredSizeBytes, signal } = params;
    const visualJudge = resolveVisualJudgeEnabled(params.visualJudge);
    let tempDir = null;
    // 声明在 try 之外：finally 要能拿到它落最后一次盘
    let cacheSession = null;
    // 同理：OCR 双路池要在 finally 里 dispose，否则取消/失败会留下 onnx worker 子进程
    let ocrPool = null;
    // 先清掉上次被强杀留下的帧目录（仅生产路径；测试注入 tempRootDir 时不碰）
    if (!params.tempRootDir)
        await cleanupStaleTempDirs(tmpdir());
    // 30 天未落盘的识别缓存同理清理：不阻塞主流程；测试注入 cacheRootDir 时跳过（避免误删真实用户缓存）
    if (!params.cacheRootDir) {
        const cacheRoot = resolveVideoDigestCacheRoot();
        if (cacheRoot) {
            void pruneExpiredVideoDigestCache(cacheRoot, Date.now()).catch((err) => {
                log.warn('[videoDigest] 旧识别缓存清理失败', err);
            });
        }
    }
    try {
        // ── 0. 前置检查：OCR 引擎不可用时先拒绝，不空转抽帧几分钟才发现识别不了 ──
        emit({ phase: 'probing', title: PHASE_TITLES.probing, detail: fileName, percent: 0 }, true);
        // A missing OCR lane must not erase usable video/audio stages. Each unread frame is a gap.
        // ── 1. 权威大小裁定：路径来源附件（📎 选择 / 文件树拖入）没有 File 句柄，
        // 渲染层只能传 null，到这里是 0——必须以磁盘上的真实大小为准，同时回填档案的
        // 「源文件大小」。顺序放在探针之前，超限就不必白跑一次 ffmpeg 探测。──
        let fileSizeBytes = declaredSizeBytes;
        try {
            fileSizeBytes = (await stat(filePath)).size;
        }
        catch {
            return {
                status: 'error',
                code: 'file_missing',
                message: '视频文件不存在或无法读取，请确认文件仍在本机后重新拖入。'
            };
        }
        if (fileSizeBytes > MAX_VIDEO_FILE_SIZE_BYTES) {
            return { status: 'error', code: 'too_large', message: videoTooLargeMessage(fileSizeBytes) };
        }
        // ── 2. 探测元信息 ──
        const probe = await probeVideo(filePath, { signal });
        if (probe.durationMs > MAX_VIDEO_DURATION_MS) {
            return { status: 'error', code: 'too_long', message: videoTooLongMessage(probe.durationMs) };
        }
        emit({
            phase: 'probing',
            title: PHASE_TITLES.probing,
            detail: `${fileName} · ${formatTimecode(probe.durationMs)}`,
            percent: PHASE_RANGES.probing[1]
        }, true);
        // ── 2.5 开跑前资源预检（CAP-10）：内存不够 / 盘不够就别建临时目录 ──
        // 位置是刻意的：到这里才同时拿到 durationMs 与 hasAudio，且尚未 mkdtemp，
        // 所以拦下来就是「零残留」（tempDir 仍为 null，finally 无事可做）。
        // 探针返回 null（探测失败）一律放行——「不知道」不等于「不够」。
        const tempRootDir = params.tempRootDir ?? tmpdir();
        const probes = params.probes ?? {
            freeMemBytes: getAvailableMemBytes,
            freeDiskBytes: getFreeDiskBytes
        };
        const freeMemBytes = readProbe(probes.freeMemBytes, '可用内存');
        const freeDiskBytes = readProbe(() => probes.freeDiskBytes(tempRootDir), '磁盘余量');
        const requiredDiskBytes = estimateDigestDiskUsageBytes({
            durationMs: probe.durationMs,
            hasAudio: probe.hasAudio,
            // 与 resolveAsrNotReadyReason 同源：没选厂商就不会抽音轨写 WAV，也就不占那块盘
            asrConfigured: transcriptionSettings.getProvider() !== null
        });
        const budget = evaluateDigestResourceBudget({ freeMemBytes, freeDiskBytes, requiredDiskBytes });
        if (!budget.ok) {
            // 带实测值：口径是「可回收可用内存」（见 systemProbes），与活动监视器对不上不是探针的错
            log.info(`[videoDigest] 开跑前资源不足（${budget.code}）：` +
                `可用内存 ${freeMemBytes === null ? '未知' : formatBytes(freeMemBytes)}；` +
                `磁盘需 ${formatBytes(requiredDiskBytes)}，剩 ${freeDiskBytes === null ? '未知' : formatBytes(freeDiskBytes)}`);
            return { status: 'error', code: budget.code, message: budget.message };
        }
        // ── 2.6 OCR 双路池（CAP-11）：分档 → 建池 → lane1 预热，**预热与抽帧并行** ──
        // 分档只有一个真值来源（resolveOcrLanePlan）：这里不再叠 Math.min(2, ...)，
        // 否则会出现「全局 2 并发但只有 1 个 lane」的排队假象。
        // 位置是刻意的：资源预检之后才 fork worker，拦下来的任务就是零残留。
        const lanePlan = resolveOcrLanePlan({
            cpuCount: cpus().length,
            totalMemoryBytes: totalmem(),
            env: { ...process.env, doc-worker_VIDEO_OCR_LANES: params.ocrLanes === 2 ? undefined : '1' }
        });
        // 队列长度随路数变：2 路时排队近似减半 → 20s；1 路保持 30s（与现网一致）
        const frameOcrTimeoutMs = selectFrameOcrTimeoutMs(lanePlan.lanes);
        // 服务名让任务管理器能分清两个 worker（同一个池内按创建顺序递增，只可能 0/1）
        let laneSeq = 0;
        const pool = createVideoOcrPool({
            lanes: lanePlan.lanes,
            clientFactory: () => new OnnxWorkerClient({
                serviceName: laneSeq++ === 0 ? ONNX_WORKER_SERVICE_NAME : `${ONNX_WORKER_SERVICE_NAME}-p2`
            }),
            warmup: (client) => warmupFrameOcr(client),
            recognizeFrame: (framePath, options) => recognizeFrameLines(framePath, options),
            // 保险丝一的水位读的也是 cap0 的探针（null = 未知，按未知放行）
            freeMemBytes: () => readProbe(probes.freeMemBytes, '可用内存'),
            onWarn: (message) => log.warn(message)
        });
        ocrPool = pool;
        log.info(`[videoDigest] OCR 分档：${lanePlan.lanes} 路（${lanePlan.reason}），单帧预算 ${frameOcrTimeoutMs}ms`);
        // 不 await：让子进程与模型会话在 ffmpeg 抽帧期间并行拉起，抽帧结束后再对账
        const warmupPromise = pool.ensureReady();
        // 哈希与抽帧并行：串行会让 78MB 视频多等一次全文件读取，而抽帧本身要几十秒。
        // 但**只并行哈希**——相容判定依赖 frameCount / durationMs，只能等抽帧结果。
        const contentHashPromise = params.contentHash
            ? Promise.resolve(params.contentHash)
            : hashVideoContent(filePath);
        tempDir = params.workDir ?? await mkdtemp(join(tempRootDir, TEMP_DIR_PREFIX));
        const framesDir = join(tempDir, 'frames');
        // ── 3. 抽帧（单遍完成，不做放大预处理）──
        const framePaths = await extractFramesToDir({
            filePath,
            outputDir: framesDir,
            durationMs: probe.durationMs,
            signal,
            onProgress: (progress) => {
                const shownMs = Math.min(progress.outTimeMs, probe.durationMs);
                emit({
                    phase: 'extracting',
                    title: PHASE_TITLES.extracting,
                    detail: `已处理 ${formatTimecode(shownMs)} / ${formatTimecode(probe.durationMs)}`,
                    percent: scalePercent(PHASE_RANGES.extracting, shownMs / probe.durationMs)
                });
            }
        });
        if (signal.aborted)
            return { status: 'cancelled' };
        if (framePaths.length === 0) {
            return {
                status: 'error',
                code: 'no_frames',
                message: '这个视频打不开，可能已损坏或格式不支持，可以换个格式再试。'
            };
        }
        emit({
            phase: 'extracting',
            title: PHASE_TITLES.extracting,
            detail: `共 ${formatTimecode(probe.durationMs)}`,
            percent: PHASE_RANGES.extracting[1]
        }, true);
        // 预热对账：抽帧期间 lane1 已经在拉起。起不来就在这里拒，
        // 不让后面几十秒的 diff/分组白跑（口径与前面的前置检查一致）。
        const warmup = await warmupPromise;
        if (!warmup.ok) {
            log.warn(`[videoDigest] OCR 未就绪，继续抽帧与音轨；未识别画面均进缺口表：${warmup.reason ?? '未知原因'}`);
        }
        // ── 3.5 断点续跑缓存：抽帧之后才知道 frameCount / durationMs，所以只能在这里建会话 ──
        // 哈希失败或拿不到缓存目录 → 整条链路降级为「每次都重跑」，不报错。
        const contentHash = await contentHashPromise;
        if (contentHash) {
            const session = createVideoDigestCacheSession({
                contentHash,
                frameCount: framePaths.length,
                durationMs: probe.durationMs,
                ...(params.cacheRootDir ? { cacheRootDir: params.cacheRootDir } : {})
            });
            if (session) {
                cacheSession = session;
                if (!session.load()) {
                    log.info('[videoDigest] 上次的识别结果不可用（首次拆解或版本已变），本次从零识别');
                }
            }
        }
        // ── 4. 相邻帧 diff 与分组 ──
        const diffs = await computeAdjacentDiffs(framePaths, {
            signal,
            onProgress: (done, total) => {
                emit({
                    phase: 'grouping',
                    title: PHASE_TITLES.grouping,
                    detail: `已核对 ${done} / ${total} 张画面`,
                    percent: scalePercent(PHASE_RANGES.grouping, total > 0 ? done / total : 0)
                });
            }
        });
        if (signal.aborted)
            return { status: 'cancelled' };
        const groups = groupFramesByStability(diffs);
        const stableScreenCount = countStableScreens(groups);
        emit({
            phase: 'grouping',
            title: PHASE_TITLES.grouping,
            detail: `共 ${groups.length} 张画面`,
            percent: PHASE_RANGES.grouping[1]
        }, true);
        // ── 5. 代表帧：本地 OCR 供字 + 视觉模型供结构 ──
        // 文字全程由本机 OCR 产出（画面不外发）；开启视觉判读时，每段代表帧再发一次模型，
        // 只要「头像在哪侧、气泡贴哪边」这类视觉事实，由 chatMessages 映射成说话人，
        // 再把消息按顺序对齐回 OCR 行。并发度**就是池的路数**（`lanePlan.lanes`）：
        // 只有 1 个 lane 却开 2 个并发，多的那路只会在 lane 里排队（CAP-11 禁止）。
        // 视觉判读就绪 = 模型已启用 + 密钥非空 + 能力标记为真（测试连接探测写入）+ 未被记拒图。
        // 每次拆解现读：保存模型配置后下一次拆解即生效（不再有启动时快照的开关）。
        /** 视觉判读不可用的原因：一旦确定，本视频剩余帧不再试，避免每帧撞一次超时/400 */
        const readiness = checkFrameChatParseAvailable();
        // 用户关掉开关时不看模型就绪状态：理由只有一个——没开 AI 判断
        let vlmSkipReason = visualJudge
            ? readiness.ok
                ? null
                : (readiness.reason ?? '模型不可用')
            : '没开 AI 判断';
        if (vlmSkipReason) {
            log.info(`[videoDigest] 画面只做本地文字识别，本次没有说话方向：${vlmSkipReason}`);
        }
        let vlmBands = 0;
        let vlmBudgetWarned = false;
        // 判读预算按视频时长给足，只当保险丝：6 分钟视频约 288 带，真实内容带远少于此，
        // 正常永远轮得到。不再按时间进度把额度切碎了分配——那个机制会把内容密集的前段
        // 强行压掉（前 10% 有 60 条新内容、只放行 20 次），丢得比尾部清零还安静。
        const vlmBandBudget = resolveVlmBandBudget(probe.durationMs);
        if (!vlmSkipReason) {
            log.info(`[videoDigest] 视觉判读预算 ${vlmBandBudget} 段（按帧数给足，仅在极长视频上兜底）`);
        }
        // 内容带游标：全片“见过哪些文本”的唯一记录（AD-5 第 4 条）
        const bandCursor = openContentBandCursor();
        // 覆盖缺口：生产者只管声明自己的遗漏，合并统一交给末尾的 mergeCoverageGaps（AD-4）
        const coverageGaps = [];
        // 同内容屏沿用：像素变化≠内容变化（时钟跳字/光标/残影），文字完全一致时
        // 沿用最近一帧的判读结构，不再调模型。记录只由「真产出结构」的帧更新
        // （真调成功或磁盘结构命中）；并发下各回调同步读写，最坏只是错过复用，不会错复用。
        let reusedFrames = 0;
        let lastScreen = null;
        const sceneCounts = { chat: 0, document: 0, other: 0 };
        let guardSkippedFrames = 0;
        let ocrFailureCount = 0;
        let ocrDone = 0;
        // 视觉判读指纹只为「结构段」服务：与 OCR 段各自失效，不牵连文本
        const vlmFingerprint = cacheSession
            ? resolveVlmFingerprint({ thinkingEnabled: params.thinkingEnabled === true })
            : '';
        const vlmFingerprintUsable = vlmFingerprint !== '' && vlmFingerprint !== VIDEO_OCR_FINGERPRINT_UNKNOWN;
        // 续跑提示要在首帧进度前算出总数（has 是纯查询，不计命中数）
        const cache = cacheSession;
        const plannedCacheHits = cache
            ? groups.reduce((n, group) => n + (cache.has(group.representativeIndex) ? 1 : 0), 0)
            : 0;
        if (plannedCacheHits > 0) {
            log.info(`[videoDigest] 断点续跑：${plannedCacheHits} / ${groups.length} 段画面沿用上次结果`);
        }
        // 剩余时间只统计「这次真识别的段」：命中缓存没有产生耗时，算进速度样本会让
        // 速度虚高、剩余时间虚低（出现「还剩 1 分钟」卡十分钟）。
        const eta = createEtaEstimator({ now: () => Date.now() });
        const freshTotal = Math.max(0, groups.length - plannedCacheHits);
        // 断点结论的输入（Story 5.1）：代表帧序号 → 识别行与定位。
        // 只抄「已经识别出来的结果」，不为选帧另起任何识别批次；并发写入不同键，无覆盖。
        const screenRecognitions = new Map();
        const frames = await mapWithConcurrency(groups, lanePlan.lanes, async (group) => {
            const frameIndex = group.representativeIndex;
            const framePath = framePaths[frameIndex];
            const timeRange = { startMs: group.startMs, endMs: group.endMs };
            const frameRef = formatFrameRef(frameIndex);
            const result = {
                frameIndex,
                startMs: group.startMs,
                endMs: group.endMs,
                stable: group.stable,
                messages: [],
                stats: null,
                docLines: [],
                docStats: null,
                titleInput: null
            };
            // 命中上次结果时连帧文件都不需要（帧文件缺失也能用缓存）——比无缓存更鲁棒
            const cached = cacheSession?.get(frameIndex) ?? null;
            const ocr = cached
                ? {
                    ok: true,
                    lines: cached.lines,
                    ...(cached.positionedLines ? { positionedLines: cached.positionedLines } : {}),
                    ...(cached.frameSize ? { frameSize: cached.frameSize } : {})
                }
                : framePath
                    ? await recognizeFrameSafely(pool, framePath, {
                        signal,
                        timeoutMs: frameOcrTimeoutMs
                    })
                    : { ok: false, reason: '帧文件缺失' };
            ocrDone += 1;
            // 续跑时先说清「接着上次的」，再回到常规计数。这条必须强发：grouping 收尾已把
            // lastPercent 推到 48，首帧 ratio 很小，不强发会被 400ms/1% 节流吞掉。
            const announcingResume = ocrDone === 1 && plannedCacheHits > 0;
            // 命中缓存的段不进速度样本：它没有产生耗时
            if (!cached)
                eta.markFreshDone();
            const resumeOrCountDetail = announcingResume
                ? `这次接着上次看过的 ${plannedCacheHits} 段画面继续`
                : `已看 ${ocrDone} / ${groups.length} 段画面`;
            emit({
                phase: 'ocr',
                title: PHASE_TITLES.ocr,
                // 续跑提示与剩余时间共存：先拼续跑提示，再追加剩余时间（只进 detail）
                detail: appendEtaToDetail(resumeOrCountDetail, eta.estimate(freshTotal)?.text ?? ''),
                percent: scalePercent(PHASE_RANGES.ocr, groups.length > 0 ? ocrDone / groups.length : 0)
            }, announcingResume);
            if (!ocr.ok) {
                ocrFailureCount += 1;
                if (ocr.reason !== '任务已取消') {
                    log.warn(`[videoDigest] 代表帧 OCR 失败 #${frameIndex}：${ocr.reason}`);
                }
                // 失败不中断拆解，但这一段必须进未覆盖表：否则用户不知道这里少了东西
                coverageGaps.push({
                    startMs: group.startMs,
                    endMs: group.endMs,
                    reason: 'ocr_failed',
                    frameIndex,
                    ...(ocr.reason ? { detail: ocr.reason } : {})
                });
                return result;
            }
            // 缓存条目只装「这一帧的识别返回」；结构段稍后由判读结果补上（同帧覆盖写）
            const cacheEntry = {
                frameIndex,
                ok: true,
                lines: ocr.lines,
                ...(ocr.positionedLines ? { positionedLines: ocr.positionedLines } : {}),
                ...(ocr.frameSize ? { frameSize: ocr.frameSize } : {})
            };
            if (!cached) {
                cacheSession?.put(cacheEntry);
                if (cacheSession?.shouldFlush())
                    cacheSession.flush();
            }
            // 行级定位优先（与 lines 一一对应）；引擎未回传行分组时退回整页拆行
            const ocrLineTexts = ocr.positionedLines?.map((line) => line.text) ?? ocr.lines;
            if (ocr.positionedLines?.length && ocr.frameSize) {
                result.titleInput = {
                    frameSize: ocr.frameSize,
                    positionedLines: ocr.positionedLines
                };
            }
            if (ocrLineTexts.length === 0) {
                // 认字成功但一个字都没读到（纯图片屏/空白屏/极端模糊）：同样要声明
                coverageGaps.push({
                    startMs: group.startMs,
                    endMs: group.endMs,
                    reason: 'frame_not_ocr',
                    frameIndex,
                    detail: '该画面没有识别出文字'
                });
                return result;
            }
            // 交出去给断点结论：与上面同一个 `ocrLineTexts`，不重算、不改顺序。
            // 视觉签名单独算（不改 OCR 结果，失败也不影响主流程）：选帧层要靠它识别
            // 「OCR 读出了一堆噪声行、画面其实没动」——这正是画面墙重复的根因。
            const visualSignature = framePath
                ? await loadFrameSignature(framePath).catch(() => null)
                : null;
            screenRecognitions.set(frameIndex, {
                lines: ocrLineTexts,
                ...(ocr.positionedLines ? { positionedLines: ocr.positionedLines } : {}),
                ...(visualSignature ? { visual: visualSignature } : {})
            });
            /**
             * 把一次判读结果落进 result（缓存命中与真调模型共用同一分支）。
             * 返回 true = 已由 chat/document 结案，调用方直接返回；false = other，落纯文字流。
             */
            const applyScene = (sceneType, vlmMessages, docBlocks) => {
                result.sceneType = sceneType;
                // 命中也要记：否则日志里的段数与真实产物对不上，排查时被误导
                sceneCounts[sceneType] += 1;
                if (sceneType === 'chat') {
                    // 保留时间条（2026-11-21 产品拍板）：微信的时间分隔条是「这几条消息几点发的」
                    // 的唯一画面凭证。默认丢掉的前提是「帧时间码可替代它」，但帧时间码只是
                    // 「这一帧何时出现在屏幕上」，不是消息发送时刻，替代不了。
                    // 开启后时间条以 `type: 'time'` 单独成条，投影成 `[系统] 14:30`，
                    // 不参与方向与盲跳判断。
                    const merged = mergeFrameMessages({
                        vlmMessages,
                        ocrLineTexts,
                        timeRange,
                        frameIndex,
                        frameRef,
                        keepEvidenceLines: true
                    });
                    result.messages = merged.messages;
                    result.stats = merged.stats;
                    // 影子并行（2026-11-21 定案）：本地版面模型并行算一遍方向，只写比对台账。
                    // 必须在 mergeFrameMessages 之后、且用原始 vlmMessages（合并后的版本丢了
                    // avatar/bubble 等原始证据）。无帧文件（纯缓存命中）时跳过：没有图可看。
                    if (framePath) {
                        scheduleChatShadowFrame({
                            frameIndex,
                            frameRef,
                            framePath,
                            ocrLineTexts,
                            ...(ocr.positionedLines ? { positionedLines: ocr.positionedLines } : {}),
                            ...(ocr.frameSize ? { frameSize: ocr.frameSize } : {}),
                            vlmMessages
                        });
                    }
                    return true;
                }
                if (sceneType === 'document') {
                    // 实参对照：入参是 docBlocks（不是 merge 产出的 docLines）
                    const merged = mergeFrameDocBlocks({
                        docBlocks,
                        ocrLineTexts,
                        positionedLines: ocr.positionedLines,
                        frameSize: ocr.frameSize
                    });
                    result.docLines = merged.lines;
                    result.docStats = merged.stats;
                    return true;
                }
                return false;
            };
            // 结构段命中：只跟 vlmFingerprint 走（指纹不一致就只能重判，文本仍可用）
            const structuredHit = cached && vlmFingerprint ? selectCachedStructured(cached, vlmFingerprint) : null;
            // 这一屏有没有带来全片未见过的新内容：内容带判据全链只有这一份实现（AD-5）。
            // 它同时回答「能不能沿用上一屏结构」——真正同内容屏才能沿用；
            // 仅仅是“同样的字以前出现过”不能沿用（用户可能已经滚到别的对话）。
            const band = advanceContentBand(bandCursor, ocrLineTexts);
            if (!visualJudge || vlmSkipReason) {
                // 用户关掉了 AI 判断：这一段不进判读，方向留空，并在未覆盖表里说明原因。
                // 不写这条就会变成「静默缺方向」——用户看不出是开关没开，还是这次漏识别了。
                coverageGaps.push({
                    startMs: group.startMs,
                    endMs: group.endMs,
                    reason: 'vlm_disabled',
                    detail: vlmSkipReason ?? '本次未开启视觉判断',
                    frameIndex
                });
            }
            else if (!vlmSkipReason && (framePath || structuredHit)) {
                // 清晰度守卫（V0 定标 0.75）：糊帧直接退纯文字流，不调 VLM（防编造省预算，DOC_LOWRES）
                if (isFrameBelowOcrConfidence(ocr.positionedLines)) {
                    guardSkippedFrames += 1;
                    coverageGaps.push({
                        startMs: group.startMs,
                        endMs: group.endMs,
                        reason: 'blur_guard',
                        frameIndex
                    });
                }
                else if (!band.isNewBand &&
                    lastScreen &&
                    isSameScreenText(lastScreen.lines, ocrLineTexts)) {
                    // 同内容屏：没有新内容，**不消耗额度**（AD-5 第 1 条）。
                    // 沿用结果仍写进本帧缓存条目，续跑时这帧直接命中，不必再调一次模型。
                    reusedFrames += 1;
                    const reused = lastScreen.structured;
                    if (cacheSession && vlmFingerprintUsable) {
                        cacheSession.put({
                            ...cacheEntry,
                            structured: reused,
                            vlmFingerprint
                        });
                        if (cacheSession.shouldFlush())
                            cacheSession.flush();
                    }
                    if (applyScene(reused.sceneType, reused.messages, reused.docBlocks))
                        return result;
                }
                else if (structuredHit) {
                    // 预算按「本应参与」推进：命中也算做过，否则续跑时后续帧多拿预算、档案必分叉
                    vlmBands += 1;
                    lastScreen = { lines: ocrLineTexts, structured: structuredHit };
                    if (applyScene(structuredHit.sceneType, structuredHit.messages, structuredHit.docBlocks)) {
                        return result;
                    }
                }
                else if (!hasJudgeBudget({ budget: vlmBandBudget, spent: vlmBands })) {
                    // 保险丝烧断：预算用完才停判读，未轮到的每一段都记一条缺口，
                    // 在未覆盖表里如实说明「这段只有文字、没有说话方向」。
                    if (!vlmBudgetWarned) {
                        vlmBudgetWarned = true;
                        log.warn(`[videoDigest] 视觉判读预算 ${vlmBandBudget} 段已用完，未轮到的画面只保留文字`);
                    }
                    coverageGaps.push({
                        startMs: group.startMs,
                        endMs: group.endMs,
                        reason: 'vlm_budget',
                        frameIndex
                    });
                }
                else if (framePath) {
                    vlmBands += 1;
                    // 视频链路用精简版提示词：scene/evidence/semantic/presence 在本链路全部丢弃，
                    // 不让模型白产出（省输出 token）；图片摄取仍走全量版，见 frameScenePrompt.shared.ts
                    // maxWidth：只缩送 VLM 的副本（省 image_tokens），磁盘原帧不动，OCR/回看不受牵连
                    const parsed = await parseFrameChatFile(framePath, {
                        signal,
                        systemPrompt: FRAME_SCENE_VIDEO_PROMPT,
                        maxWidth: VIDEO_VLM_MAX_WIDTH,
                        thinking: params.thinkingEnabled ? 'enabled' : 'disabled'
                    });
                    if (parsed.ok) {
                        const structured = toCachedStructured(parsed);
                        lastScreen = { lines: ocrLineTexts, structured };
                        if (cacheSession && vlmFingerprintUsable) {
                            // 显式只存三件入参：docLines / stats / titleInput 是合并产物，不能缓存
                            cacheSession.put({
                                ...cacheEntry,
                                structured,
                                vlmFingerprint
                            });
                            if (cacheSession.shouldFlush())
                                cacheSession.flush();
                        }
                        if (applyScene(parsed.sceneType, parsed.messages, parsed.docBlocks))
                            return result;
                    }
                    else {
                        coverageGaps.push({ startMs: group.startMs, endMs: group.endMs, reason: 'vlm_disabled', frameIndex, detail: parsed.reason || '本屏视觉结构未完成' });
                        if (parsed.reason !== '任务已取消') {
                            log.warn(`[videoDigest] 画面结构判读失败 ${frameRef}：${parsed.reason}`);
                        }
                        // 端点不接受图片：本视频剩余帧统统退回「只有文字」，不再逐帧撞
                        if (parsed.unavailable)
                            vlmSkipReason = parsed.reason;
                    }
                }
            }
            // 没有结构可依据（other / 守卫拦截 / 判读失败 / VLM 关闭）：文字照留，方向留空（不猜）
            result.messages = buildTextOnlyMessages(ocrLineTexts, timeRange, frameIndex, frameRef, { keepEvidenceLines: true });
            return result;
        }, signal);
        // 影子台账收工：等本地版面算完再打汇总。不在每帧 await，是为了不把
        // 310~400ms/帧 的本地推理塞进单帧关键路径——产物本来就不依赖它。
        await drainChatShadow();
        // 池的收工状态只在这里落一次：现场「2 路到底有没有真的并行过」只能靠这行日志，
        // 也是发布侧判断要不要用 doc-worker_VIDEO_OCR_LANES=1 回滚的依据
        const poolStats = pool.getStats();
        log.info(`[videoDigest] OCR 池收工：计划 ${poolStats.lanes} 路，建 ${poolStats.laneCount} 路，` +
            `在岗 ${poolStats.liveLanes} 路（就绪 ${poolStats.readyOrdinals.length} 路）` +
            `${poolStats.retiredOrdinals.length > 0 ? `，退役第 ${poolStats.retiredOrdinals.join('/')} 路` : ''}` +
            `，失败 ${ocrFailureCount} 段`);
        if (signal.aborted) {
            // 停止时已识别的段还在内存里：组装部分成果交索引链路落库（纯 CPU，不调模型）
            const { mergedLines: partialLines } = projectMergedLines(frames);
            return {
                status: 'cancelled',
                ...(partialLines.length > 0
                    ? {
                        partial: {
                            fileName,
                            fileSizeBytes,
                            durationMs: probe.durationMs,
                            mergedLines: partialLines,
                            groupCount: groups.length,
                            ocrFailureCount
                        }
                    }
                    : {})
            };
        }
        emit({
            phase: 'ocr',
            title: PHASE_TITLES.ocr,
            detail: `共 ${groups.length} 段画面${ocrFailureCount > 0 ? `（${ocrFailureCount} 段没认出来）` : ''}`,
            percent: PHASE_RANGES.ocr[1]
        }, true);
        // ── 5b. 跨屏去重与正文投影（与停止部分成果共用同一函数）──
        const { mergedLines, merged, skippedTextless, zeroAlignFrames, emptyTimeAnchors, timeBacktracks } = projectMergedLines(frames);
        // 倒序不是错误而是事实（用户中途往回翻），但它让「消息顺序 = 时间顺序」这个前提
        // 在那些位置不成立。不报出来，接盘的人会以为台账是正序的。
        if (timeBacktracks.length > 0) {
            log.warn(`[videoDigest] 时间条往回走 ${timeBacktracks.length} 处（录屏中途翻看了更早的对话），` +
                `这些位置的消息顺序可能与实际时间相反：${timeBacktracks.slice(0, 3).join('；')}` +
                `${timeBacktracks.length > 3 ? ' 等' : ''}`);
        }
        logChatMergeStats(frames, { merged, skippedTextless, zeroAlignFrames }, vlmBands, sceneCounts, guardSkippedFrames, reusedFrames);
        // ── 5c. 缺口合并 + 台账投影（AD-4 唯一合并入口 / AD-7 唯一投影入口）──
        // 生产者（OCR 失败 / 零行 / 清晰度守卫 / 额度跳采 / 盲跳）各自只声明自己漏了什么，
        // 重叠区间在这里合成一段（主因按优先级，其余进 alsoReasons），未覆盖秒数只算一次。
        // 时间条空窗也归到这里：它和「帧间文字对不上」是两种证据，同一个盲跳语义（见
        // `emptyAnchorsToCoverageGaps`），合并后若区间重叠会被并成一段。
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
        // 台账与未覆盖表由这一次投影同时产出：页面、导出、AI 注入块都只读它，不得各自再算
        const ledger = projectLedger({
            mergedLines,
            gaps,
            frameIndexes: frames.map((frame) => frame.frameIndex)
        });
        if (ledger.stats.silentFrames > 0) {
            // 自证失败：有代表帧既没产出台账行也没记缺口，那就是“从画面进入台账、中途消失”
            log.warn(`[videoDigest] ${ledger.stats.silentFrames} 段画面既没有内容也没有缺口记录，台账可能漏条`);
        }
        // ── 6. 投影回既有契约（档案与台账都只认 MergedLine / StableScreenEntry）──
        // 会话标题仍从顶部标题带取。
        const stableScreens = [];
        for (const frame of frames) {
            if (!frame.stable)
                continue;
            const texts = [];
            const metas = [];
            if (frame.docLines.length > 0) {
                // 文档屏：行带 kind/cells（稳定屏清单同口径渲染——标题/表格可检索形态）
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
                    // 时间条与文字流同口径标成 `[时间]`：稳定屏清单里它也是最容易被误读成
                    // 「某人说了个日期」的一行，两处呈现不能不一致
                    if (message.type === 'time') {
                        metas.push({ timeLine: true });
                        continue;
                    }
                    const side = sideOfSpeaker(message.speaker);
                    metas.push(side ? { side } : undefined);
                }
            }
            stableScreens.push({
                ordinal: stableScreens.length + 1,
                startMs: frame.startMs,
                endMs: frame.endMs,
                representativeFrameIndex: frame.frameIndex,
                lines: texts,
                ...(metas.some((meta) => meta !== undefined) ? { lineMetas: metas } : {})
            });
        }
        const conversationTitle = pickConversationTitle(frames
            .map((frame) => frame.titleInput)
            .filter((input) => input !== null));
        // ── 7. 音轨（无音轨不空转；转写失败降级为「待核」而不是整单失败）──
        const audio = await transcribeAudioTrack({
            videoPath: filePath,
            fileName,
            tempDir,
            durationMs: probe.durationMs,
            hasAudio: probe.hasAudio,
            visualJudge: params.audioTranscription !== false,
            signal,
            onPhase: (phase) => {
                // 先告知转写阶段，再发同一条进度：调用方要在同一条进度行上拼「上传至…云端（按时长计费）」，
                // 隐私披露不能因为文案人话化而消失（activity 行在聊天页不可见）
                params.onTranscriptionPhase?.(phase);
                emit({
                    phase: 'transcribing',
                    title: TRANSCRIPTION_PHASE_TITLES[phase],
                    detail: '',
                    percent: scalePercent(PHASE_RANGES.transcribing, phase === 'uploading' ? 0.2 : phase === 'queued' ? 0.5 : 0.8)
                }, true);
            }
        });
        if (audio === 'cancelled') {
            // 转写阶段停止：画面文字已全部读出，部分成果不含音轨
            return {
                status: 'cancelled',
                ...(mergedLines.length > 0
                    ? {
                        partial: {
                            fileName,
                            fileSizeBytes,
                            durationMs: probe.durationMs,
                            mergedLines,
                            groupCount: groups.length,
                            ocrFailureCount
                        }
                    }
                    : {})
            };
        }
        // ── 8. 组装档案 ──
        emit({
            phase: 'transcribing',
            title: '正在整理结果…',
            detail: `画面文字已整理成 ${mergedLines.length} 行`,
            percent: 98
        }, true);
        const archiveMarkdown = buildVideoArchiveMarkdown({
            privacyNotice: params.privacyNotice,
            fileName,
            fileSizeBytes,
            durationMs: probe.durationMs,
            frameCount: framePaths.length,
            groups,
            ocrFrameCount: groups.length,
            ocrFailureCount,
            mergedLines,
            stableScreens,
            audio,
            gaps,
            conversationTitle
        });
        // 仅统计用：命中数不进档案正文（档案只认产物，不认缓存来源）
        const ocrCacheHitCount = cacheSession?.hitCount() ?? 0;
        return {
            status: 'ok',
            digest: {
                fileName,
                fileSizeBytes,
                durationMs: probe.durationMs,
                frameCount: framePaths.length,
                groupCount: groups.length,
                stableScreenCount,
                ocrFrameCount: groups.length,
                ocrFailureCount,
                ...(!warmup.ok ? { ocrUnavailableReason: warmup.reason } : {}),
                ocrCacheHitCount,
                mergedLines,
                stableScreens,
                screenGroups: groups,
                screenRecognitions,
                audio,
                archiveMarkdown,
                ledger
            }
        };
    }
    catch (err) {
        if (isAbortError(err, signal))
            return { status: 'cancelled' };
        log.error('[videoDigest] 视频拆解失败', err);
        return {
            status: 'error',
            code: 'digest_failed',
            // 原始错误只进日志：err.message 可能带 ffmpeg/路径等实现细节，不能直接给用户看
            message: '这个视频没能读完，稍后再试一次。'
        };
    }
    finally {
        // 先落最后一次缓存（同步；写失败只会停用缓存并告警，不会抛）再删临时目录：
        // 取消/失败路径也走这里，已识别的帧不白跑。
        cacheSession?.flush();
        // OCR 子进程先收：worker 可能还握着当前帧的句柄（Windows 上删目录会 EBUSY），
        // 且进程退出后不应残留 onnx worker（AC-7）。dispose 幂等，异常只 warn。
        if (ocrPool) {
            await ocrPool.dispose().catch((err) => {
                log.warn('[videoDigest] OCR 通道释放失败（不影响拆解结果）', err);
            });
        }
        if (tempDir && !params.retainWorkDir) {
            // 取消时转写可能刚好处在上传阶段，读流句柄还没释放（Windows 会 EBUSY）。
            // 转写进入 queued 后 submitted=true，服务不再读本地文件，所以整目录删除是安全的；
            // 只需给操作系统一拍时间回收句柄，避免残留几百 MB 的临时帧目录。
            const target = tempDir;
            await rm(target, { recursive: true, force: true }).catch(async () => {
                await new Promise((resolve) => setTimeout(resolve, 500));
                await rm(target, { recursive: true, force: true }).catch((err) => {
                    // 二次失败不影响拆解结果，但要在日志里留痕，便于排查磁盘残留
                    log.warn(`[videoDigest] 临时目录清理失败：${target}`, err);
                });
            });
        }
    }
}
/**
 * 云端转写是否就绪；不就绪时返回面向用户的说明。
 *
 * 口径：**没配 ASR 就不解析语音**。未选厂商 / 凭证不全时音轨整段跳过，
 * 不抽音轨（1 小时视频省掉 115MB WAV 写盘与一次全文件扫描），也不能写成
 * 「转写失败」——那是功能故障，而这是用户的选择。
 */
function resolveAsrNotReadyReason() {
    const providerId = transcriptionSettings.getProvider();
    if (!providerId)
        return '未启用语音转写';
    if (!transcriptionCredentialStore.isComplete(providerId)) {
        return providerId === 'local-whisper' ? '本机语音模型或 Python 未配置；请检查视频处理环境' : `未配置完${TRANSCRIPTION_PROVIDER_LABELS[providerId]}凭证`;
    }
    return null;
}
/**
 * 抽取音轨并交既有云端 ASR。
 *
 * 六态口径（CAP-7 + 任务级隐私开关）：
 * - 无音轨 → `{status:'none'}`（不空转，档案明示）；
 * - 用户关掉 AI 判断 → `{status:'disabled'}`（画面与音轨都不外发，连音轨都不抽）；
 * - 未配置云端转写 → `{status:'not_configured'}`（整段跳过，画面文字照常产出）；
 * - 全程数字静音 → `{status:'silent'}`（不花厂商费用）；
 * - 转写成功 → `{status:'transcribed'}`（空结果也视为成功，由档案渲染区分）；
 * - 转写失败（网络 / 超时 / 厂商报错）→ `{status:'error', message}`，
 *   拆解整体不失败——画面文字仍是有效信息，缺失部分标「待核」。
 */
async function transcribeAudioTrack(params) {
    const notReadyReason = resolveAsrNotReadyReason();
    const mode = resolveAudioTranscriptionMode({
        hasAudio: params.hasAudio,
        visualJudge: params.visualJudge,
        asrNotReadyReason: notReadyReason
    });
    if (mode === 'none')
        return { status: 'none' };
    // 用户关掉 AI 判断是任务级隐私开关：音轨连抽都不抽，更不发请求。
    if (mode === 'disabled') {
        log.info('[videoDigest] 跳过音轨转写：本次没开 AI 判断');
        return { status: 'disabled', message: '本次没开 AI 判断' };
    }
    // 未配置 ASR：连音轨都不抽（抽音轨 + 静音扫描对 1 小时视频不便宜），直接跳过。
    if (mode === 'not_configured') {
        log.info(`[videoDigest] 跳过音轨转写：${notReadyReason}`);
        return { status: 'not_configured', provider: transcriptionSettings.getProvider(), message: notReadyReason ?? '' };
    }
    const wavPath = join(params.tempDir, 'audio.wav');
    let track = null;
    try {
        track = await extractAudioTrack({
            filePath: params.videoPath,
            outputPath: wavPath,
            signal: params.signal
        });
    }
    catch (err) {
        if (isAbortError(err, params.signal))
            return 'cancelled';
        // 音轨抽取失败不阻断整单：画面文字已拿到，音轨缺失进「待核」
        log.warn('[videoDigest] 音轨抽取失败', err);
        return { status: 'error', message: err instanceof Error ? err.message : '音轨抽取失败' };
    }
    if (!track)
        return { status: 'none' };
    // 录屏默认不采系统音/麦克风时会得到一条数字静音轨（码率约 2 kb/s，WAV 头合法）。
    // 这种音轨送云端必然回「无词」（阿里百炼 ASR_RESPONSE_HAVE_NO_WORDS）：白花一次厂商费用，
    // 档案还会写成「转写失败」，让用户以为功能坏了。先在本机判静音，直接跳过云端。
    if (await isSilentAudioFile(track.path))
        return { status: 'silent' };
    const outcome = await transcriptionService.transcribeForChat({
        filePath: track.path,
        fileName: `${baseNameWithoutExt(params.fileName)}.wav`,
        fileSizeBytes: track.sizeBytes,
        durationMs: params.durationMs,
        signal: params.signal,
        onPhase: params.onPhase
    });
    if (outcome.status === 'cancelled')
        return 'cancelled';
    if (outcome.status === 'error')
        return { status: 'error', message: outcome.message };
    return {
        status: 'transcribed',
        provider: transcriptionSettings.getProvider(),
        segments: outcome.result.segments.map((segment) => ({
            startMs: segment.startMs,
            endMs: segment.endMs,
            text: segment.text,
            ...(segment.speaker !== undefined ? { speaker: segment.speaker } : {})
        }))
    };
}
/** 去掉扩展名的文件名（音轨 WAV 用同名，便于用户在厂商后台对照） */
function baseNameWithoutExt(fileName) {
    const dot = fileName.lastIndexOf('.');
    return dot > 0 ? fileName.slice(0, dot) : fileName;
}
