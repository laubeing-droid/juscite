/**
 * 转写 hash 缓存内核单测（spec-音频转写云端ASR · 防重复计费）。
 * 覆盖：读写往返、坏 JSON 视为未命中、存储异常双向降级（读→新转写 / 写→静默不反噬结果）、
 * hash 稳定性与字节敏感性。全程内存桩，零 SQLite/electron。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranscriptionCacheKernel, hashAudioBytes, isTranscriptionResult } from './transcriptionCache.shared.js';
const sample = {
    provider: 'xfyun-lfasr',
    fullText: '原告承认收到货款',
    language: 'zh',
    segments: [{ startMs: 0, endMs: 5000, text: '原告承认收到货款', speaker: 1 }],
    rawRef: 'order-1'
};
function makeStore(options) {
    const rows = new Map();
    const store = {
        getRow: (hash, provider) => {
            if (options?.throwOnGet)
                throw new Error('SQLITE_BUSY');
            return rows.get(`${hash}|${provider}`) ?? null;
        },
        putRow: (hash, provider, resultJson) => {
            if (options?.throwOnPut)
                throw new Error('disk full');
            rows.set(`${hash}|${provider}`, resultJson);
        }
    };
    return { store, rows };
}
test('put/get 往返：同 (hash, provider) 命中归一化结果', () => {
    const { store } = makeStore();
    const kernel = createTranscriptionCacheKernel({ store });
    assert.equal(kernel.put('h1', 'xfyun-lfasr', sample), true);
    const hit = kernel.get('h1', 'xfyun-lfasr');
    assert.deepEqual(hit, sample);
    assert.equal(kernel.get('h1', 'aliyun-funasr'), null, '跨厂商不共享缓存');
    assert.equal(kernel.get('h2', 'xfyun-lfasr'), null, '不同 hash 未命中');
});
test('upsert 覆盖：同键重写以最新结果为准（内核层语义由语句面保证，此处验证读写一致）', () => {
    const { store, rows } = makeStore();
    const kernel = createTranscriptionCacheKernel({ store });
    kernel.put('h1', 'xfyun-lfasr', sample);
    kernel.put('h1', 'xfyun-lfasr', { ...sample, fullText: '修订版全文' });
    assert.equal(rows.size, 1);
    assert.equal(kernel.get('h1', 'xfyun-lfasr')?.fullText, '修订版全文');
});
test('坏 JSON / 结构非法 → 视为未命中（降级新转写，不阻断）', () => {
    const rows = new Map([
        ['bad1|xfyun-lfasr', '{not-json'],
        ['bad2|xfyun-lfasr', JSON.stringify({ fullText: 123 })]
    ]);
    const store = {
        getRow: (hash, provider) => rows.get(`${hash}|${provider}`) ?? null,
        putRow: () => undefined
    };
    const warnings = [];
    const kernel = createTranscriptionCacheKernel({ store, onError: (m) => warnings.push(m) });
    assert.equal(kernel.get('bad1', 'xfyun-lfasr'), null);
    assert.equal(kernel.get('bad2', 'xfyun-lfasr'), null);
    assert.equal(warnings.length, 2, '读异常与结构非法各记警告一次（均降级未命中）');
});
test('存储异常双向降级：读失败返回 null；写失败返回 false 且不抛（结果已产生不得反噬）', () => {
    const readKernel = createTranscriptionCacheKernel({
        store: makeStore({ throwOnGet: true }).store,
        onError: () => undefined
    });
    assert.equal(readKernel.get('h', 'xfyun-lfasr'), null);
    const writeKernel = createTranscriptionCacheKernel({
        store: makeStore({ throwOnPut: true }).store,
        onError: () => undefined
    });
    assert.equal(writeKernel.put('h', 'xfyun-lfasr', sample), false);
});
test('hashAudioBytes：同字节稳定、异字节不同（内容 hash 口径）', () => {
    const a = hashAudioBytes(new Uint8Array([1, 2, 3]));
    const a2 = hashAudioBytes(new Uint8Array([1, 2, 3]));
    const b = hashAudioBytes(new Uint8Array([1, 2, 4]));
    assert.equal(a, a2);
    assert.notEqual(a, b);
    assert.match(a, /^[0-9a-f]{64}$/);
});
test('isTranscriptionResult：契约守卫', () => {
    assert.equal(isTranscriptionResult(sample), true);
    assert.equal(isTranscriptionResult(null), false);
    assert.equal(isTranscriptionResult({ ...sample, segments: undefined }), false);
});
