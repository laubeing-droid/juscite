/**
 * 视频拆解 · 断点续跑缓存内核（spec-录屏转聊天台账 CAP-9）
 *
 * 只做「快照 ↔ 内核」的域内映射：版本/指纹相容判定、条目结构守卫、50 帧节流、快照结构。
 * 降级（读失败→未命中、坏 JSON/坏结构→告警一次、写失败→停用）全在
 * `services/cacheKeyed.shared.ts`（cap0 交付），本文件不再抄一份 try/catch——
 * 那正是内核收走的部分。参见 spec-录屏转聊天台账/reuse-decisions.md 裁定 2。
 *
 * 缓存粒度（设计决定，实施时不得改）：
 * - 定位键是**代表帧绝对帧号**，不是组序号（组序号随分组算法变化而漂移）；
 * - `ocr` 段（文本行）与 `structured` 段（视觉判读的三件入参）**分层失效**：
 *   `vlmFingerprint` 不一致只丢结构、保留文本，绝不整帧作废。
 *
 * 纯逻辑，不 import electron / node:fs / db，可用 `node --test` 直接引用。
 */
import { createKeyedCacheKernel } from '../cacheKeyed.shared.js';
// ==================== 版本与口径（改口径就必须 +1） ====================
/** 缓存快照的结构版本：目录布局 / 快照字段变化时 +1（旧快照整份作废） */
export const VIDEO_OCR_CACHE_VERSION = 1;
/**
 * 识别算法口径版本：帧分组参数、OCR 调用参数、糊帧守卫阈值。
 * 任何会让「同一帧产出不同文本」的算法改动都必须 +1——
 * 否则旧快照会继续喂出与当前算法不一致的行，且失效是静默的。
 */
export const VIDEO_OCR_ALGORITHM_VERSION = 1;
/** 每完成这么多个代表帧落盘一次（进程被强杀最多丢失不足这么多个帧的进度） */
export const VIDEO_OCR_CACHE_FLUSH_EVERY = 50;
/**
 * 缓存目录的过期时长（30 天）。
 * 用 mtime 而非 atime 判定：Windows 上 atime 默认可能不更新，
 * 「30 天未访问」在实现口径上就是「30 天未落盘」，注释与行为必须一致。
 */
export const VIDEO_OCR_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 时长比对的容差：ffprobe 对同一文件偶有 1ms 级抖动，严格相等会造成无意义失效 */
export const VIDEO_OCR_CACHE_DURATION_TOLERANCE_MS = 1000;
/** 指纹解析不到时的占位值：不视为失效（否则「不知道」会变成永久未命中） */
export const VIDEO_OCR_FINGERPRINT_UNKNOWN = 'unknown';
/** 快照在内核里的唯一 key（单文件即单值，内核只认「键 → JSON 值」） */
const SNAPSHOT_KEY = 'frames';
// ==================== 相容判定 ====================
/**
 * 指纹相容：`unknown`（解析不到）双向放行。
 * 反方向也放行（旧快照记的是 unknown 时同样认）——两边都不知道时，
 * 拒绝的代价是「缓存永久失效」，接受的代价只是「可能多用一个旧模型的结果」，
 * 而 OCR 只出文本、不参与任何判定，后者可接受。
 */
export function isFingerprintCompatible(cached, expected) {
    if (!cached)
        return false;
    if (cached === VIDEO_OCR_FINGERPRINT_UNKNOWN || expected === VIDEO_OCR_FINGERPRINT_UNKNOWN) {
        return true;
    }
    return cached === expected;
}
/** 稳定的缓存 key 字符串（meta 比对与调试日志同口径） */
export function buildVideoOcrCacheKey(input) {
    return [
        `v${VIDEO_OCR_CACHE_VERSION}`,
        `a${input.algorithmVersion}`,
        input.modelFingerprint,
        `f${input.frameCount}`,
        `d${Math.round(input.durationMs)}`
    ].join('|');
}
/**
 * 快照与本次拆解是否相容：版本三元组全等 + 帧数全等 + 时长差 ≤ 1s。
 * 帧数必须全等：fps 口径变了就等于换了算法，帧号不再对应同一屏。
 */
export function isVideoOcrCacheCompatible(meta, expected) {
    if (!meta || typeof meta !== 'object')
        return false;
    if (meta.cacheVersion !== VIDEO_OCR_CACHE_VERSION)
        return false;
    if (meta.algorithmVersion !== expected.algorithmVersion)
        return false;
    if (!isFingerprintCompatible(meta.modelFingerprint, expected.modelFingerprint))
        return false;
    if (meta.frameCount !== expected.frameCount)
        return false;
    return Math.abs(meta.durationMs - expected.durationMs) <= VIDEO_OCR_CACHE_DURATION_TOLERANCE_MS;
}
// ==================== 结构守卫（坏行视为未命中） ====================
const SCENE_TYPES = new Set(['chat', 'document', 'other']);
function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}
function isBox(value) {
    if (!value || typeof value !== 'object')
        return false;
    const box = value;
    return (isFiniteNumber(box.x) &&
        isFiniteNumber(box.y) &&
        isFiniteNumber(box.width) &&
        isFiniteNumber(box.height));
}
function isFrameSize(value) {
    if (!value || typeof value !== 'object')
        return false;
    const size = value;
    return isFiniteNumber(size.width) && isFiniteNumber(size.height);
}
function isPositionedLines(value) {
    if (!Array.isArray(value))
        return false;
    return value.every((line) => {
        if (!line || typeof line !== 'object')
            return false;
        const item = line;
        return typeof item.text === 'string' && isBox(item.box);
    });
}
/**
 * 结构化段守卫：只认 `parseFrameChatFile` 成功形态的三件。
 * `box` 允许为 null（模型没报坐标时的真实形态）、`rows` 允许缺省
 * （只有 table 块可能带），两种情况都是合法产物，不能当噪声丢掉。
 */
export function isVideoOcrCachedStructured(value) {
    if (!value || typeof value !== 'object')
        return false;
    const parsed = value;
    if (typeof parsed.sceneType !== 'string' || !SCENE_TYPES.has(parsed.sceneType))
        return false;
    if (!Array.isArray(parsed.messages) || !Array.isArray(parsed.docBlocks))
        return false;
    return true;
}
export function isVideoOcrCacheEntry(value) {
    if (!value || typeof value !== 'object')
        return false;
    const entry = value;
    if (entry.ok !== true)
        return false;
    if (!isFiniteNumber(entry.frameIndex))
        return false;
    if (!Array.isArray(entry.lines) || entry.lines.some((line) => typeof line !== 'string')) {
        return false;
    }
    if (entry.positionedLines !== undefined && !isPositionedLines(entry.positionedLines))
        return false;
    if (entry.frameSize !== undefined && !isFrameSize(entry.frameSize))
        return false;
    if (entry.structured !== undefined && !isVideoOcrCachedStructured(entry.structured))
        return false;
    if (entry.vlmFingerprint !== undefined && typeof entry.vlmFingerprint !== 'string')
        return false;
    return true;
}
function isVideoOcrCacheMeta(value) {
    if (!value || typeof value !== 'object')
        return false;
    const meta = value;
    return (isFiniteNumber(meta.cacheVersion) &&
        isFiniteNumber(meta.algorithmVersion) &&
        typeof meta.modelFingerprint === 'string' &&
        isFiniteNumber(meta.frameCount) &&
        isFiniteNumber(meta.durationMs) &&
        isFiniteNumber(meta.createdAt));
}
export function isVideoOcrCacheSnapshot(value) {
    if (!value || typeof value !== 'object')
        return false;
    const snapshot = value;
    return isVideoOcrCacheMeta(snapshot.meta) && Array.isArray(snapshot.entries);
}
/**
 * 结构化段的命中判定：文本段永远命中（由 `get` 给出），结构段额外要指纹相容。
 * 抽成函数是为了让「分层失效」这条设计决定能被 `node --test` 直接断言。
 */
export function selectCachedStructured(entry, vlmFingerprint) {
    if (!entry?.structured)
        return null;
    return isFingerprintCompatible(entry.vlmFingerprint, vlmFingerprint) ? entry.structured : null;
}
/** 判读结果 → 可缓存的入参三件（显式挑字段，杜绝顺手存进合并产物） */
export function toCachedStructured(parsed) {
    return {
        sceneType: parsed.sceneType,
        messages: parsed.messages,
        docBlocks: parsed.docBlocks
    };
}
// ==================== 过期目录挑选（纯函数，fs 留给组装根） ====================
/**
 * 挑出超过 TTL 未落盘的缓存子目录名。
 *
 * 「恰好 30 天」不算过期（`>` 而非 `>=`）：AC 的口径是「超过 30 天」。
 * 不碰 fs：TTL 逻辑必须能直测，删除动作留在 `videoDigestCache.ts`。
 */
export function selectExpiredVideoDigestCacheDirs(entries, now) {
    const expired = [];
    for (const entry of entries) {
        if (!isFiniteNumber(entry.mtimeMs))
            continue;
        if (now - entry.mtimeMs > VIDEO_OCR_CACHE_TTL_MS)
            expired.push(entry.name);
    }
    return expired;
}
export function createVideoOcrCacheSession(deps) {
    const now = deps.now ?? (() => Date.now());
    const entries = new Map();
    // 用集合而非计数器：同一帧会写两次（OCR 返回、之后补结构），计数会把 50 帧变成 25 帧
    const pendingFrames = new Set();
    let hits = 0;
    let loadResult = null;
    // 内核负责四件降级：读失败→null、坏 JSON→告警+未命中、坏结构→告警+未命中、
    // 写失败→false 并停用。这里只把「整份快照」映射成一个键值。
    const kernel = createKeyedCacheKernel({
        store: {
            getRaw: () => deps.store.readSnapshot(),
            putRaw: (_key, valueJson) => deps.store.writeSnapshot(valueJson)
        },
        guard: isVideoOcrCacheSnapshot,
        now,
        onError: deps.onError,
        disableOnWriteFailure: true
    });
    function load() {
        if (loadResult !== null)
            return loadResult;
        loadResult = false;
        const snapshot = kernel.get(SNAPSHOT_KEY);
        if (!snapshot)
            return false;
        if (!isVideoOcrCacheCompatible(snapshot.meta, deps.expected)) {
            // 版本/模型/帧数/时长任一不一致：整份作废重跑（AC #4）
            entries.clear();
            deps.store.removeSnapshot();
            return false;
        }
        let dropped = 0;
        for (const entry of snapshot.entries) {
            if (isVideoOcrCacheEntry(entry))
                entries.set(entry.frameIndex, entry);
            else
                dropped += 1;
        }
        if (dropped > 0) {
            deps.onError?.(`[videoDigestCache] 快照里有 ${dropped} 条记录结构非法，已按未命中处理`);
        }
        loadResult = entries.size > 0;
        return loadResult;
    }
    function has(frameIndex) {
        return entries.has(frameIndex);
    }
    function get(frameIndex) {
        const entry = entries.get(frameIndex) ?? null;
        if (entry)
            hits += 1;
        return entry;
    }
    function put(entry) {
        // 失败帧（ok:false）与非缓存形态一律拒收：只复用成功识别结果（AC #2）
        if (!isVideoOcrCacheEntry(entry))
            return false;
        if (!kernel.enabled)
            return false;
        entries.set(entry.frameIndex, entry);
        pendingFrames.add(entry.frameIndex);
        return true;
    }
    function shouldFlush() {
        return pendingFrames.size >= VIDEO_OCR_CACHE_FLUSH_EVERY;
    }
    function flush() {
        if (pendingFrames.size === 0)
            return false;
        const written = kernel.put(SNAPSHOT_KEY, {
            meta: {
                cacheVersion: VIDEO_OCR_CACHE_VERSION,
                algorithmVersion: deps.expected.algorithmVersion,
                modelFingerprint: deps.expected.modelFingerprint,
                frameCount: deps.expected.frameCount,
                durationMs: deps.expected.durationMs,
                createdAt: now()
            },
            entries: Array.from(entries.values()).sort((a, b) => a.frameIndex - b.frameIndex)
        });
        if (written)
            pendingFrames.clear();
        return written;
    }
    return {
        get enabled() {
            return kernel.enabled;
        },
        load,
        has,
        get,
        put,
        shouldFlush,
        flush,
        hitCount: () => hits
    };
}
