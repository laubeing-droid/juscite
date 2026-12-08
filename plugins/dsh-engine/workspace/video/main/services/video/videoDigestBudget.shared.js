/**
 * 视频拆解 · 资源预检与进度预估纯内核（spec-录屏转聊天台账 CAP-10）
 *
 * 只管三件事，全是纯函数 / 纯状态机，可被 `node --test` 用假时钟直测：
 * 1. 开跑前估算「这个视频大约要占多少磁盘」；
 * 2. 拿实测的可用内存与剩余磁盘做一次裁决（**只拦「确定不够」**）；
 * 3. 识别画面阶段按实测速度外推「约还剩多久」。
 *
 * 两条边界：
 * - 不碰 fs / electron / db：探针由调用方注入（`VideoDigestProbes`），值也由调用方读，
 *   这样拆解服务保住「可被 node --test 直接引用」的依赖面；
 * - **带数字的**用户可见文案只在这里生成一次（错误文案 + 剩余时间文案），聊天路径直接显示它们；
 *   材料行走 `jobVideo.VIDEO_FAILURE_COPY` 的静态兜底（它只拿得到错误码，拿不到本次算出的
 *   内存/磁盘数值）。两处只共用「措辞口径」（一句原因 + 一句下一步、不出现内部术语），
 *   不互相复制实现，也不允许第三处另写一套。
 */
import { formatBytes } from '../diskUsage.shared.js';
import { VIDEO_SAMPLE_FPS } from './videoDigest.shared.js';
const MB = 1024 * 1024;
const GB = 1024 * MB;
// ==================== 阈值与估算系数 ====================
/**
 * 开跑前的可用内存水位（1GB）。
 *
 * 与 `shared/admissionLimits.ts` 的 `MIN_FREE_MEM_BYTES`（512MB，材料准入）、
 * CAP-11 的 1.5GB（运行中降档）都是**不同用途**的阈值，不合并：
 * 这里回答的是「这台机器能不能开始拆 1 小时视频」，那两个回答的是
 * 「还能不能再接一份材料」「要不要减一路识别」。三者混用一个数，任何一处调整都会
 * 悄悄改掉另两处的行为。
 *
 * 比较基准是 `services/systemProbes.getAvailableMemBytes` 报的**可回收可用内存**
 * （darwin = free + fileBacked + purgeable，linux = MemAvailable），不是
 * `os.freemem()` 的严格空闲页——后者在 macOS 常态只有几十 MB，会几乎永远判不够。
 */
export const DIGEST_MIN_FREE_MEM_BYTES = 1 * GB;
/**
 * 单帧 JPEG 的保守体积（200KB）。
 *
 * 帧 JPEG 大小随分辨率与量化参数浮动很大（实测 720×1594 竖屏在 tens of KB 级，
 * 1080p 横屏更大），宁可高估：这里的目的不是精确报账，而是「别跑到第 18 分钟才满盘」。
 */
export const DIGEST_ESTIMATED_FRAME_BYTES = 200 * 1024;
/** 磁盘估算的安全系数：估算值 × 该系数后再与剩余空间比 */
export const DIGEST_DISK_SAFETY_FACTOR = 1.5;
/** 磁盘估算的固定头寸（500MB）：给系统临时目录、ffmpeg 写盘缓冲留的余量 */
export const DIGEST_DISK_HEADROOM_BYTES = 500 * MB;
/**
 * 音轨 WAV 每秒字节数（48kHz 双声道 16 位无损的上限口径）。
 *
 * 实际抽出的是 16kHz 单声道（约 32KB/s），这里刻意取无损 WAV 的上限：
 * 估算偏大只会让极少数边缘机器被拦一次并被告知需要多少空间，偏小则会跑到一半满盘。
 */
export const DIGEST_PCM_BYTES_PER_SECOND = 192 * 1024;
/**
 * 估算用的抽帧帧率。
 *
 * 直接沿用抽帧本身的 `VIDEO_SAMPLE_FPS`（2 fps），不另写一个 2：帧率一变，
 * 帧数估算就会整倍偏掉，而「帧图」正是磁盘占用的主体。
 */
export const DIGEST_DEFAULT_VIDEO_FPS = VIDEO_SAMPLE_FPS;
/**
 * 本次拆解预计占用的临时磁盘（帧图 + 音轨 WAV，乘安全系数再加头寸）。
 *
 * 口径：`帧数 = ceil(秒 × fps)`；音轨只在「有音轨 + 已配置转写」时才估，
 * 与 `transcribeAudioTrack` 的实际分支一致（未配置 ASR 时连音轨都不抽）。
 */
export function estimateDigestDiskUsageBytes(input) {
    const fps = normalizePositive(input.fps, DIGEST_DEFAULT_VIDEO_FPS);
    const durationMs = normalizeNonNegative(input.durationMs);
    const seconds = durationMs / 1000;
    const frameCount = Math.ceil(seconds * fps);
    const frameBytes = frameCount * DIGEST_ESTIMATED_FRAME_BYTES;
    const audioBytes = input.hasAudio && input.asrConfigured ? Math.ceil(seconds * DIGEST_PCM_BYTES_PER_SECOND) : 0;
    const raw = frameBytes + audioBytes;
    const sourceBytes = normalizeNonNegative(input.sourceBytes ?? 0);
    return (Math.ceil(raw * DIGEST_DISK_SAFETY_FACTOR) + DIGEST_DISK_HEADROOM_BYTES + sourceBytes);
}
/**
 * 资源预检裁决：只拦「确定不够」。
 *
 * 误拦的代价是本来能跑的机器永远跑不了（且用户无从判断这是误判），
 * 误放行的代价只是开跑后失败一次——而已有兜底文案与断点续跑收拾残局。
 * 因此 `null`（未知）一律放行，恰好等于阈值也放行（严格小于才拦）。
 *
 * 文案就是最终文案：一句原因 + 一句下一步，不出现内存/磁盘之外的任何内部术语。
 */
export function evaluateDigestResourceBudget(input) {
    const freeMemBytes = normalizeProbe(input.freeMemBytes);
    if (freeMemBytes !== null && freeMemBytes < DIGEST_MIN_FREE_MEM_BYTES) {
        return {
            ok: false,
            code: 'low_memory',
            message: '这台电脑现在的可用内存不够整理这个视频。先关掉一些程序，再重新加入阅读。'
        };
    }
    const freeDiskBytes = normalizeProbe(input.freeDiskBytes);
    const requiredBytes = normalizeNonNegative(input.requiredDiskBytes);
    if (freeDiskBytes !== null && freeDiskBytes < requiredBytes) {
        return {
            ok: false,
            code: 'low_disk',
            message: `磁盘空间不够整理这个视频：需要约 ${formatBytes(requiredBytes)}，` +
                `现在只剩 ${formatBytes(freeDiskBytes)}。清理一些文件后，再重新加入阅读。`
        };
    }
    return { ok: true };
}
// ==================== 剩余时间外推 ====================
/** 少于这么多段新识别结果时不猜（第一段之外推出来的数字只会吓人） */
export const ETA_MIN_SAMPLES = 3;
/** 指数平滑权重：旧值 0.7 / 新值 0.3（宁可慢半拍，也不要让数字蹦） */
export const ETA_SMOOTHING_OLD = 0.7;
export const ETA_SMOOTHING_NEW = 0.3;
/**
 * 剩余时间估算器。
 *
 * 输入是**新识别段数**而不是总进度：续跑命中的段没有产生耗时，把它们算进分母会让
 * 速度虚高、剩余时间虚低（出现「还剩 1 分钟」卡十分钟）。所以调用方只在真正识别了
 * 一段之后 `markFreshDone()`。
 *
 * 算法是「累计均速 + 指数平滑」：单段耗时取「从第一段完成到现在的平均」，再做
 * 0.7 旧 / 0.3 新的平滑。累计平均天然收敛（跑得越久越准），平滑让第 4 段突然变慢
 * 时不会把数字放大一个数量级。
 *
 * `now` 注入是为了单测能用假时钟推进，生产传 `Date.now`。
 */
export function createEtaEstimator(options) {
    let firstAt = null;
    let freshDone = 0;
    let smoothedMsPerSegment = null;
    return {
        markFreshDone(count = 1) {
            const added = normalizePositive(Math.floor(count), 1);
            const at = options.now();
            if (firstAt === null) {
                // 第一段没有「自身耗时」可测（它完成时才知道时间），只记起点
                firstAt = at;
                freshDone = added;
                return;
            }
            freshDone += added;
            // 跨过的段间隔数是 freshDone - 1：第一段完成时刻就是基线
            const segmentsSpanned = freshDone - 1;
            if (segmentsSpanned <= 0)
                return;
            const cumulativeMsPerSegment = Math.max(0, at - firstAt) / segmentsSpanned;
            smoothedMsPerSegment =
                smoothedMsPerSegment === null
                    ? cumulativeMsPerSegment
                    : smoothedMsPerSegment * ETA_SMOOTHING_OLD + cumulativeMsPerSegment * ETA_SMOOTHING_NEW;
        },
        estimate(freshTotal) {
            if (smoothedMsPerSegment === null)
                return null;
            if (freshDone < ETA_MIN_SAMPLES)
                return null;
            const total = Math.floor(normalizeNonNegative(freshTotal));
            const remaining = total - freshDone;
            // 已经跑完（或调用方还没算清总数）：没有「还剩」可说
            if (remaining <= 0)
                return null;
            const etaMs = Math.max(0, Math.round(smoothedMsPerSegment * remaining));
            return { etaMs, text: formatEtaText(etaMs) };
        }
    };
}
/**
 * 剩余时间 → 人话。
 *
 * 不足 1 分钟统一说「约还剩 1 分钟内」（不出现「还剩 0 分钟」这种越界文案）；
 * 1 小时以上说「N 小时 M 分」，整小时不带「0 分」。
 */
export function formatEtaText(etaMs) {
    const safeMs = normalizeNonNegative(etaMs);
    if (safeMs < 60_000)
        return '约还剩 1 分钟内';
    if (safeMs < 3_600_000) {
        const minutes = Math.ceil(safeMs / 60_000);
        if (minutes >= 60)
            return '约还剩 1 小时';
        return `约还剩 ${minutes} 分钟`;
    }
    const hours = Math.floor(safeMs / 3_600_000);
    const minutes = Math.round((safeMs % 3_600_000) / 60_000);
    if (minutes >= 60)
        return `约还剩 ${hours + 1} 小时`;
    return minutes === 0 ? `约还剩 ${hours} 小时` : `约还剩 ${hours} 小时 ${minutes} 分`;
}
/**
 * 把剩余时间追加到进度补充说明：`已看 12 / 561 段画面 · 约还剩 8 分钟`。
 *
 * 只进 `detail`，不碰标题与百分比——`taskProgress.shared` 已负责
 * 「标题（百分比）· detail」的拼装，这里再拼一次就会出现两个百分比。
 */
export function appendEtaToDetail(detail, etaText) {
    const base = (detail ?? '').trim();
    const tail = (etaText ?? '').trim();
    if (tail.length === 0)
        return base;
    return base.length === 0 ? tail : `${base} · ${tail}`;
}
// ==================== 数值收口 ====================
/** 探针值收口：非有限数（NaN / Infinity / 误传的字符串）按「未知」处理 */
function normalizeProbe(value) {
    if (value === null || value === undefined)
        return null;
    return Number.isFinite(value) ? value : null;
}
function normalizeNonNegative(value) {
    return Number.isFinite(value) ? Math.max(0, value) : 0;
}
function normalizePositive(value, fallback) {
    if (value === undefined)
        return fallback;
    if (!Number.isFinite(value) || value <= 0)
        return fallback;
    return value;
}
