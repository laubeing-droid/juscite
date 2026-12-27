/**
 * 视频材料档案化 · 拆解纯内核（spec-录屏转聊天台账 CAP-2/3/4/7/8）
 *
 * 只管算法，不碰 ffmpeg / OCR / 数据库：帧分组、行比对、并发度折算、
 * 档案 Markdown 渲染（见 videoDigestArchive.shared.js）全部是纯函数，可被 node --test 直测。
 */
import { MAX_VIDEO_DURATION_MS, MAX_VIDEO_FILE_BYTES } from '../../../shared/admissionLimits.js';
import { VIDEO_DIGEST_SUPPORTED_EXTS } from '../../../shared/videoContainer.shared.js';
import { isNoiseLine } from '../vision/chatMessages.shared.js';
import { VIDEO_SAMPLE_FPS, formatDuration } from './videoDigestArchive.shared.js';
// ==================== 支持格式（CAP-1 明确拒绝口径） ====================
export { VIDEO_DIGEST_SUPPORTED_EXTS, VIDEO_CONTAINER_MIME_TYPES, PLAYABLE_VIDEO_EXTS, isSupportedVideoExt, isPlayableVideoExt, videoMimeTypeOf } from '../../../shared/videoContainer.shared.js';
export { VIDEO_ARCHIVE_DIR, VIDEO_SAMPLE_FPS, buildVideoArchiveMarkdown, buildVideoArchiveRelativePath, formatChatLinePrefix, formatDuration, formatFrameRef, formatTimecode, projectLedger, sanitizeArchiveFileBase } from './videoDigestArchive.shared.js';
/** 不支持格式的用户可读提示（含格式清单） */
export function unsupportedVideoMessage(ext) {
    const list = VIDEO_DIGEST_SUPPORTED_EXTS.map((e) => e.slice(1)).join(' / ');
    return `暂不支持该视频格式（${ext || '未知'}），仅支持 ${list}`;
}
/** 视频附件大小上限（与音频同档：2GB，数值单源在 shared/admissionLimits.ts） */
export const MAX_VIDEO_FILE_SIZE_BYTES = MAX_VIDEO_FILE_BYTES;
/** 拆解时长上限（6 小时，数值单源在 shared/admissionLimits.ts） */
export { MAX_VIDEO_DURATION_MS };
/** 视觉判读是否开启：只有显式传 `false` 才关闭 */
export function resolveVisualJudgeEnabled(value) {
    return value !== false;
}
/** 超时长上限的用户可读提示 */
export function videoTooLongMessage(durationMs) {
    return `视频时长 ${formatDuration(durationMs)} 超过 6 小时上限，暂不支持拆解`;
}
/** 超大小上限的用户可读提示（磁盘上的真实大小为准，不信任渲染层传值） */
export function videoTooLargeMessage(sizeBytes) {
    const gb = (sizeBytes / 1024 / 1024 / 1024).toFixed(1);
    return `视频文件 ${gb} GB 超过 2 GB 上限，请压缩或截取片段后重试`;
}
// ==================== 拆解参数（Constraints 硬约束） ====================
/** 视觉判读预算：按视频时长给，只当保险丝，不参与日常分配 */
export const VLM_BAND_BUDGET_MIN = 60;
export const VLM_BAND_BUDGET_HARD_CAP = 3000;
export function resolveVlmBandBudget(durationMs) {
    if (!Number.isFinite(durationMs) || durationMs <= 0)
        return VLM_BAND_BUDGET_MIN;
    const byDuration = Math.ceil((durationMs / 1000) * VIDEO_SAMPLE_FPS);
    return Math.min(VLM_BAND_BUDGET_HARD_CAP, Math.max(VLM_BAND_BUDGET_MIN, byDuration));
}
/** 送视觉模型的帧副本最大宽度（像素，只缩不放；只缩送 VLM 副本，OCR/定位仍吃原帧） */
export const VIDEO_VLM_MAX_WIDTH = 640;
/** 帧间比对采样宽度（像素）：够敏感又抗压缩噪声 */
export const FRAME_DIFF_SAMPLE_WIDTH = 96;
/** 单像素 RGB 欧氏距离阈值（> 该值才算「变化像素」） */
export const FRAME_PIXEL_DIFF_THRESHOLD = 8;
/** 变化像素占比低于该值视为「同一屏」（实测静止噪声 ≤2.3%，滑动 ≥20%） */
export const STABLE_SCREEN_DIFF_RATIO = 0.05;
/** 稳定屏判据：组内帧数 ≥ 该值（1 帧 = 孤立组，仍参与合并但不计为稳定屏） */
export const STABLE_SCREEN_MIN_FRAMES = 2;
/** 第 index 帧（0 基）对应的视频时间（毫秒） */
export function frameTimeMs(index, fps = VIDEO_SAMPLE_FPS) {
    return Math.round((index * 1000) / fps);
}
/** 两帧变化像素占比（0~1）：RGB 三通道欧氏距离超过阈值即计为变化像素 */
export function computeFrameDiffRatio(a, b, pixelThreshold = FRAME_PIXEL_DIFF_THRESHOLD) {
    if (a.width !== b.width || a.height !== b.height)
        return 1;
    const count = a.width * a.height;
    if (count === 0)
        return 1;
    const limit = pixelThreshold * pixelThreshold * 3;
    let changed = 0;
    for (let i = 0; i < count; i += 1) {
        const offset = i * 4;
        const dr = a.data[offset] - b.data[offset];
        const dg = a.data[offset + 1] - b.data[offset + 1];
        const db = a.data[offset + 2] - b.data[offset + 2];
        if (dr * dr + dg * dg + db * db > limit)
            changed += 1;
    }
    return changed / count;
}
/**
 * 按相邻帧变化占比分组。
 * @param diffs diffs[i] = 第 i 帧与第 i-1 帧的变化像素占比；diffs[0] 不参与判定
 * @param ratio 同屏阈值（默认 5%）
 */
export function groupFramesByStability(diffs, ratio = STABLE_SCREEN_DIFF_RATIO, fps = VIDEO_SAMPLE_FPS) {
    const groups = [];
    for (let i = 0; i < diffs.length; i += 1) {
        if (i === 0 || diffs[i] >= ratio)
            groups.push([i]);
        else
            groups[groups.length - 1].push(i);
    }
    return groups.map((frameIndices) => {
        const last = frameIndices[frameIndices.length - 1];
        return {
            frameIndices,
            representativeIndex: frameIndices[Math.floor(frameIndices.length / 2)],
            stable: frameIndices.length >= STABLE_SCREEN_MIN_FRAMES,
            startMs: frameTimeMs(frameIndices[0], fps),
            endMs: frameTimeMs(last + 1, fps)
        };
    });
}
/** 稳定屏数量（CAP-2 success 指标） */
export function countStableScreens(groups) {
    return groups.reduce((n, g) => (g.stable ? n + 1 : n), 0);
}
// ==================== 行比对归一化 ====================
/** 行比对归一化：去空白与标点并转小写，吸收 OCR 噪声差异 */
export function normalizeLineForCompare(line) {
    return String(line ?? '').toLowerCase().replace(/[\s\p{P}]/gu, '');
}
function screenTextKeySet(lines) {
    const keys = new Set();
    for (const line of lines) {
        if (isNoiseLine(line))
            continue;
        const key = normalizeLineForCompare(line);
        if (key)
            keys.add(key);
    }
    return keys;
}
/**
 * 同内容屏判定：两屏 OCR 行去噪归一后内容集合双向精确相等 → 同一屏内容，
 * 可沿用上一屏的视觉判读结构，省一次 VLM 调用。
 */
export function isSameScreenText(previousLines, currentLines) {
    const previous = screenTextKeySet(previousLines);
    const current = screenTextKeySet(currentLines);
    if (previous.size === 0 || current.size === 0 || previous.size !== current.size)
        return false;
    for (const key of current) {
        if (!previous.has(key))
            return false;
    }
    return true;
}
/** 顶部标题带：只看屏幕上方这一比例（状态栏之下、第一条消息之上） */
const TITLE_BAND_RATIO = 0.18;
/** 标题行宽度上限（相对帧宽）：通栏的输入栏/状态栏不是会话标题 */
const TITLE_MAX_WIDTH_RATIO = 0.9;
/** 跨帧投票门槛：帧数够多时，同一句话至少两帧落在标题带 */
const TITLE_MIN_VOTES_WHEN_MANY = 2;
/** 帧数达到该值才开始要求多帧投票 */
const TITLE_MANY_FRAMES = 4;
/** 顶部标题带文字（群名/会话名）：只认屏幕上方 + 含汉字 + 非时间条 + 非通栏的行，跨帧投票 */
export function pickConversationTitle(frames) {
    const usable = frames.filter((f) => f.frameSize.height > 0 && f.positionedLines.length > 0);
    if (usable.length === 0)
        return undefined;
    const minVotes = usable.length >= TITLE_MANY_FRAMES ? TITLE_MIN_VOTES_WHEN_MANY : 1;
    const votes = new Map();
    for (const frame of usable) {
        const width = frame.frameSize.width > 0 ? frame.frameSize.width : 1;
        const bandBottom = frame.frameSize.height * TITLE_BAND_RATIO;
        const seenInFrame = new Set();
        for (const line of frame.positionedLines) {
            if (line.box.y + line.box.height > bandBottom || line.box.width / width >= TITLE_MAX_WIDTH_RATIO)
                continue;
            if (isNoiseLine(line.text) || (line.text.match(/\p{Script=Han}/gu) ?? []).length < 2)
                continue;
            const key = normalizeLineForCompare(line.text);
            if (!key || seenInFrame.has(key))
                continue;
            seenInFrame.add(key);
            const entry = votes.get(key);
            if (entry)
                entry.count += 1;
            else
                votes.set(key, { text: line.text.trim(), count: 1, yRatio: line.box.y / frame.frameSize.height });
        }
    }
    let best = null;
    for (const entry of votes.values()) {
        if (entry.count < minVotes)
            continue;
        if (!best || entry.count > best.count || (entry.count === best.count && entry.yRatio < best.yRatio))
            best = entry;
    }
    return best?.text;
}
const MESSAGE_PLACEHOLDERS = {
    image: '[图片]',
    voice: '[语音]',
    video: '[视频]',
    file: '[文件]',
    transfer: '[转账]',
    card: '[名片或链接]',
    sticker: '[表情]',
    time: '[时间标记]',
    system: '[系统提示]',
    unknown: '[一条消息]'
};
/** 无字消息 → 台账占位文案（档案渲染、台账投影、页面展示共用单一真值） */
export function formatMessagePlaceholder(kind) {
    return MESSAGE_PLACEHOLDERS[kind];
}
// ==================== OCR 吞吐分档（CAP-11：限 2 路封顶 + 三道保险丝） ====================
/** OCR 并发硬上限：2 路封顶（SPEC Constraints「并发边界」/ decision-log §9） */
export const MAX_OCR_CONCURRENCY = 2;
/** 第二路的最低配置门槛：≥4 核且 ≥8GB，其余一律单路 */
const DUO_LANE_MIN_CPU = 4;
const DUO_LANE_MIN_MEMORY_GB = 8;
/** 回滚阀门：强制单路 */
export const OCR_LANES_ENV_KEY = 'DOC_WORKER_VIDEO_OCR_LANES';
/** 按设备 CPU 与内存折算 OCR 路数（只有 1 / 2 两档；纯函数，由调用方注入 env） */
export function resolveOcrLanePlan(input) {
    if (input.env[OCR_LANES_ENV_KEY] === '1')
        return { lanes: 1, reason: 'forced-single' };
    const cpu = Math.max(1, Math.floor(input.cpuCount) || 1);
    const memoryGb = input.totalMemoryBytes / (1024 * 1024 * 1024);
    if (cpu >= DUO_LANE_MIN_CPU && memoryGb >= DUO_LANE_MIN_MEMORY_GB && MAX_OCR_CONCURRENCY >= 2)
        return { lanes: 2, reason: 'duo-lane' };
    return { lanes: 1, reason: 'insufficient-spec' };
}
/** 兼容旧签名：返回路数（= `resolveOcrLanePlan(...).lanes`） */
export function resolveOcrConcurrency(input) {
    return resolveOcrLanePlan(input).lanes;
}
/** 单帧 OCR 预算（含 worker 排队）：1 路 30s，2 路 20s */
export function selectFrameOcrTimeoutMs(lanes) {
    return lanes === 2 ? 20_000 : 30_000;
}
/**
 * 音轨处理模式（纯函数）：没音轨 > 用户关掉 AI 判断 > 没配转写 > 正常转写。
 */
export function resolveAudioTranscriptionMode(input) {
    if (!input.hasAudio)
        return 'none';
    if (!input.visualJudge)
        return 'disabled';
    if (input.asrNotReadyReason)
        return 'not_configured';
    return 'transcribe';
}
