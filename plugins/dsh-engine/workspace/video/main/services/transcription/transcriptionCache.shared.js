/**
 * 云端转写结果 hash 缓存内核（spec-音频转写云端ASR · 防重复计费红线）。
 *
 * 契约：同一音频（文件内容 SHA-256 一致）+ 同一厂商的归一化结果全局缓存复用；
 * 重复发送不发起新转写、不重复计费。缓存只存归一化结果（复用路径不依赖 rawRef 重拉）。
 * 缓存读写失败一律降级为新转写/落库失败静默——绝不阻断发送（I/O 矩阵「重复发送」行）。
 *
 * 存储形态：SQLite 主库表 transcription_cache(hash, provider, result_json, created_at)，
 * 主键 (hash, provider)。内核经语句面注入（生产 better-sqlite3，测试内存桩），可直测。
 *
 * 降级（读异常→未命中、坏行→告警一次、写异常→false 不抛）已下沉到
 * `services/cacheKeyed.shared`，本文件只负责 (hash, provider) ↔ key 的映射。
 */
import { createHash } from 'node:crypto';
import { createKeyedCacheKernel } from '../cacheKeyed.shared.js';
/** 缓存值结构守卫：只接受归一化契约形态，坏行视为未命中 */
export function isTranscriptionResult(value) {
    if (typeof value !== 'object' || value === null)
        return false;
    const r = value;
    return (typeof r.fullText === 'string' &&
        typeof r.provider === 'string' &&
        typeof r.language === 'string' &&
        Array.isArray(r.segments) &&
        typeof r.rawRef === 'string');
}
/** 缓存 key 编码：`${hash}:${provider}`（SHA-256 hex 不含冒号，可安全以首个冒号切分） */
export function encodeTranscriptionCacheKey(hash, provider) {
    return `${hash}:${provider}`;
}
/** 还原 key；非法 key 抛错，由内核的读取降级路径转成「未命中 + 一次告警」 */
export function decodeTranscriptionCacheKey(key) {
    const at = key.indexOf(':');
    if (at <= 0)
        throw new Error(`转写缓存 key 非法：${key.slice(0, 24)}`);
    return { hash: key.slice(0, at), provider: key.slice(at + 1) };
}
export function createTranscriptionCacheKernel(deps) {
    const kernel = createKeyedCacheKernel({
        store: {
            getRaw: (key) => {
                const { hash, provider } = decodeTranscriptionCacheKey(key);
                return deps.store.getRow(hash, provider);
            },
            putRaw: (key, valueJson, createdAt) => {
                const { hash, provider } = decodeTranscriptionCacheKey(key);
                deps.store.putRow(hash, provider, valueJson, createdAt);
            }
        },
        guard: isTranscriptionResult,
        now: deps.now,
        onError: deps.onError
    });
    return {
        get: (hash, provider) => kernel.get(encodeTranscriptionCacheKey(hash, provider)),
        put: (hash, provider, result) => kernel.put(encodeTranscriptionCacheKey(hash, provider), result)
    };
}
/** 音频内容 hash：SHA-256(字节) hex（流式读取由组装根承担，此处收字节） */
export function hashAudioBytes(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}
