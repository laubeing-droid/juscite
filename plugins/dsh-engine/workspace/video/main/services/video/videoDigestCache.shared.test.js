/**
 * 视频断点续跑缓存内核测试（spec-录屏转聊天台账 CAP-9）
 *
 * 只测「域内映射是否正确」：版本/指纹相容、条目结构守卫、50 帧节流、
 * 分层失效（指纹不一致只丢结构）。降级四件事（读抛错 / 坏 JSON / 写抛错 / 停用后不重写）
 * 已在 cap0 的 `cacheKeyed.shared.test.ts` 覆盖，这里不重复。
 *
 * 使用 node:assert/strict + node:test（项目规则：纯逻辑抽 *.shared.ts 直测）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VIDEO_OCR_ALGORITHM_VERSION, VIDEO_OCR_CACHE_FLUSH_EVERY, VIDEO_OCR_CACHE_TTL_MS, VIDEO_OCR_CACHE_VERSION, VIDEO_OCR_FINGERPRINT_UNKNOWN, buildVideoOcrCacheKey, createVideoOcrCacheSession, isFingerprintCompatible, isVideoOcrCacheCompatible, isVideoOcrCacheEntry, isVideoOcrCacheSnapshot, selectCachedStructured, selectExpiredVideoDigestCacheDirs, toCachedStructured } from './videoDigestCache.shared.js';
// ==================== 测试辅助 ====================
const EXPECTED = {
    algorithmVersion: VIDEO_OCR_ALGORITHM_VERSION,
    modelFingerprint: 'fp-ocr',
    frameCount: 10,
    durationMs: 5000
};
function metaOf(overrides = {}) {
    return {
        cacheVersion: VIDEO_OCR_CACHE_VERSION,
        algorithmVersion: VIDEO_OCR_ALGORITHM_VERSION,
        modelFingerprint: 'fp-ocr',
        frameCount: EXPECTED.frameCount,
        durationMs: EXPECTED.durationMs,
        createdAt: 1_700_000_000_000,
        ...overrides
    };
}
function entryOf(frameIndex, overrides = {}) {
    return { frameIndex, ok: true, lines: [`第 ${frameIndex} 帧`], ...overrides };
}
/** 内存快照存储：充当组装根里的 fs store（读 / 原子写 / 删除） */
function createMemoryStore(initial = null) {
    let json = initial;
    let writes = 0;
    let removes = 0;
    return {
        get json() {
            return json;
        },
        get writes() {
            return writes;
        },
        get removes() {
            return removes;
        },
        store: {
            readSnapshot: () => json,
            writeSnapshot: (value) => {
                json = value;
                writes += 1;
            },
            removeSnapshot: () => {
                json = null;
                removes += 1;
            }
        }
    };
}
function snapshotJson(meta, entries) {
    return JSON.stringify({ meta, entries });
}
// ==================== 相容判定 ====================
describe('缓存的版本与指纹相容判定', () => {
    it('完全一致的元信息应判为相容', () => {
        assert.equal(isVideoOcrCacheCompatible(metaOf(), EXPECTED), true);
    });
    it('缓存结构版本、算法版本、模型指纹任一不同都应作废', () => {
        assert.equal(isVideoOcrCacheCompatible(metaOf({ cacheVersion: 99 }), EXPECTED), false);
        assert.equal(isVideoOcrCacheCompatible(metaOf({ algorithmVersion: 99 }), EXPECTED), false);
        assert.equal(isVideoOcrCacheCompatible(metaOf({ modelFingerprint: 'fp-other' }), EXPECTED), false);
    });
    it('帧数必须全等（fps 口径变了等于换算法）', () => {
        assert.equal(isVideoOcrCacheCompatible(metaOf({ frameCount: 9 }), EXPECTED), false);
        assert.equal(isVideoOcrCacheCompatible(metaOf({ frameCount: 11 }), EXPECTED), false);
    });
    it('时长允许 ±1s 抖动，超出即失效', () => {
        assert.equal(isVideoOcrCacheCompatible(metaOf({ durationMs: 4000 }), EXPECTED), true);
        assert.equal(isVideoOcrCacheCompatible(metaOf({ durationMs: 6000 }), EXPECTED), true);
        assert.equal(isVideoOcrCacheCompatible(metaOf({ durationMs: 3999 }), EXPECTED), false);
        assert.equal(isVideoOcrCacheCompatible(metaOf({ durationMs: 6001 }), EXPECTED), false);
    });
    it('未知指纹（unknown）不视为失效，两个方向都放行', () => {
        assert.equal(isFingerprintCompatible(VIDEO_OCR_FINGERPRINT_UNKNOWN, 'fp-a'), true);
        assert.equal(isFingerprintCompatible('fp-a', VIDEO_OCR_FINGERPRINT_UNKNOWN), true);
        assert.equal(isFingerprintCompatible(undefined, 'fp-a'), false);
        assert.equal(isFingerprintCompatible('fp-a', 'fp-b'), false);
        // meta 层必须同样走这条放行规则：否则「解析不到模型」会变成整份缓存永久作废
        assert.equal(isVideoOcrCacheCompatible(metaOf({ modelFingerprint: VIDEO_OCR_FINGERPRINT_UNKNOWN }), EXPECTED), true);
        assert.equal(isVideoOcrCacheCompatible(metaOf(), {
            ...EXPECTED,
            modelFingerprint: VIDEO_OCR_FINGERPRINT_UNKNOWN
        }), true);
    });
    it('缓存 key 编码稳定且含版本三元组与视频形状', () => {
        const first = buildVideoOcrCacheKey(EXPECTED);
        assert.equal(first, buildVideoOcrCacheKey({ ...EXPECTED }));
        assert.match(first, /^v\d+\|a\d+\|fp-ocr\|f10\|d5000$/);
    });
});
// ==================== 结构守卫 ====================
describe('快照与条目结构守卫', () => {
    it('只接受 ok:true 的条目', () => {
        assert.equal(isVideoOcrCacheEntry(entryOf(3)), true);
        assert.equal(isVideoOcrCacheEntry({ frameIndex: 3, ok: false, reason: '识别失败' }), false);
        assert.equal(isVideoOcrCacheEntry({ ok: true, lines: [] }), false);
        assert.equal(isVideoOcrCacheEntry({ frameIndex: 0, ok: true, lines: [1, 2] }), false);
    });
    it('真实判读形态（box 为 null、rows 缺省）应被接受', () => {
        const parsed = {
            ok: true,
            sceneType: 'document',
            scene: '一页判决书',
            messages: [],
            docBlocks: [
                { kind: 'heading', text: '民事判决书', box: null },
                { kind: 'table', text: null, box: [10, 20, 900, 400], rows: [['姓名', '金额']] }
            ]
        };
        const cached = toCachedStructured(parsed);
        // 只留三件入参：scene 这类视频链路不用的字段不进缓存
        assert.deepEqual(Object.keys(cached).sort(), ['docBlocks', 'messages', 'sceneType']);
        assert.equal(isVideoOcrCacheEntry(entryOf(1, { structured: cached, vlmFingerprint: 'fp-vlm' })), true);
        assert.equal(isVideoOcrCacheEntry(entryOf(1, { structured: { sceneType: 'chat', messages: [] } })), false);
    });
    it('快照守卫只认「meta 合法 + entries 是数组」', () => {
        assert.equal(isVideoOcrCacheSnapshot({ meta: metaOf(), entries: [] }), true);
        assert.equal(isVideoOcrCacheSnapshot({ meta: metaOf(), entries: {} }), false);
        assert.equal(isVideoOcrCacheSnapshot({ meta: { cacheVersion: 1 }, entries: [] }), false);
        assert.equal(isVideoOcrCacheSnapshot(null), false);
    });
});
// ==================== 分层失效 ====================
describe('结构化段与文本段分层失效', () => {
    const structured = {
        sceneType: 'chat',
        messages: [{ avatar: 'left', text: '在吗' }],
        docBlocks: []
    };
    it('指纹一致时结构段命中', () => {
        const entry = entryOf(2, { structured, vlmFingerprint: 'fp-vlm' });
        assert.deepEqual(selectCachedStructured(entry, 'fp-vlm'), structured);
    });
    it('指纹不一致只丢结构，文本段仍可由 get 命中', () => {
        const memory = createMemoryStore(snapshotJson(metaOf(), [entryOf(2, { structured, vlmFingerprint: 'fp-old' })]));
        const session = createVideoOcrCacheSession({ store: memory.store, expected: EXPECTED });
        assert.equal(session.load(), true);
        const entry = session.get(2);
        assert.equal(entry?.lines[0], '第 2 帧');
        assert.equal(selectCachedStructured(entry, 'fp-new'), null);
    });
    it('unknown 指纹视为相容（不把「不知道」做成永久不命中）', () => {
        const entry = entryOf(2, { structured, vlmFingerprint: VIDEO_OCR_FINGERPRINT_UNKNOWN });
        assert.deepEqual(selectCachedStructured(entry, 'fp-vlm'), structured);
    });
});
// ==================== 会话：命中与节流 ====================
describe('会话的快照读取与增量落盘', () => {
    it('相容快照应命中并计入 hitCount，has 是纯查询', () => {
        const memory = createMemoryStore(snapshotJson(metaOf(), [entryOf(0), entryOf(1), entryOf(2)]));
        const session = createVideoOcrCacheSession({ store: memory.store, expected: EXPECTED });
        assert.equal(session.load(), true);
        assert.equal(session.has(1), true);
        assert.equal(session.has(9), false);
        assert.equal(session.hitCount(), 0);
        assert.equal(session.get(1)?.frameIndex, 1);
        assert.equal(session.hitCount(), 1);
        assert.equal(session.get(9), null);
        assert.equal(session.hitCount(), 1);
    });
    it('版本不兼容的快照应整份作废，会话仍可写新结果', () => {
        const memory = createMemoryStore(snapshotJson(metaOf({ algorithmVersion: 99 }), [entryOf(0), entryOf(1)]));
        const session = createVideoOcrCacheSession({ store: memory.store, expected: EXPECTED });
        assert.equal(session.load(), false);
        assert.equal(session.has(0), false);
        assert.equal(memory.removes, 1);
        assert.equal(memory.json, null);
        assert.equal(session.put(entryOf(0)), true);
        assert.equal(session.flush(), true);
        assert.match(memory.json ?? '', /"algorithmVersion":\d+/);
    });
    it('坏快照（结构非法）按无缓存处理，不抛错', () => {
        const memory = createMemoryStore(JSON.stringify({ meta: metaOf(), entries: 'nope' }));
        const session = createVideoOcrCacheSession({
            store: memory.store,
            expected: EXPECTED,
            onError: () => { }
        });
        assert.equal(session.load(), false);
        assert.equal(session.get(0), null);
    });
    it('每 50 个代表帧才落盘一次，同帧覆盖写不重复计数', () => {
        const memory = createMemoryStore();
        const session = createVideoOcrCacheSession({ store: memory.store, expected: EXPECTED });
        for (let index = 0; index < VIDEO_OCR_CACHE_FLUSH_EVERY - 1; index += 1) {
            session.put(entryOf(index));
            // 同一帧补结构：应视为同一帧，不把 50 帧节流提前成 25 帧
            session.put(entryOf(index, { vlmFingerprint: 'fp-vlm' }));
        }
        assert.equal(session.shouldFlush(), false);
        assert.equal(memory.writes, 0);
        session.put(entryOf(VIDEO_OCR_CACHE_FLUSH_EVERY - 1));
        assert.equal(session.shouldFlush(), true);
        assert.equal(session.flush(), true);
        assert.equal(session.shouldFlush(), false);
        assert.equal(memory.writes, 1);
        const snapshot = JSON.parse(memory.json ?? '{}');
        assert.equal(snapshot.entries.length, VIDEO_OCR_CACHE_FLUSH_EVERY);
        assert.equal(snapshot.meta.frameCount, EXPECTED.frameCount);
        assert.equal(snapshot.meta.modelFingerprint, EXPECTED.modelFingerprint);
        // 落盘顺序按帧号升序，便于回读与人工排查
        assert.deepEqual(snapshot.entries.map((entry) => entry.frameIndex), Array.from({ length: VIDEO_OCR_CACHE_FLUSH_EVERY }, (_, index) => index));
    });
    it('无改动时 flush 不写盘', () => {
        const memory = createMemoryStore(snapshotJson(metaOf(), [entryOf(0)]));
        const session = createVideoOcrCacheSession({ store: memory.store, expected: EXPECTED });
        session.load();
        assert.equal(session.flush(), false);
        assert.equal(memory.writes, 0);
    });
});
// ==================== 过期目录挑选 ====================
describe('30 天未落盘的缓存目录挑选', () => {
    const now = 1_800_000_000_000;
    const day = 24 * 60 * 60 * 1000;
    it('29 天不删、恰好 30 天不删、31 天删', () => {
        const expired = selectExpiredVideoDigestCacheDirs([
            { name: 'a'.repeat(64), mtimeMs: now - 29 * day },
            { name: 'b'.repeat(64), mtimeMs: now - VIDEO_OCR_CACHE_TTL_MS },
            { name: 'c'.repeat(64), mtimeMs: now - VIDEO_OCR_CACHE_TTL_MS - 1 }
        ], now);
        assert.deepEqual(expired, ['c'.repeat(64)]);
    });
    it('时间戳非法（NaN）的条目跳过，不误删', () => {
        const expired = selectExpiredVideoDigestCacheDirs([{ name: 'x'.repeat(64), mtimeMs: Number.NaN }], now);
        assert.deepEqual(expired, []);
    });
});
