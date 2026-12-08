/**
 * 视觉判读就绪判定（spec-vision-gate-model-readiness 的 I/O 矩阵）。
 *
 * 守住两件事：
 * 1. 任一条件不满足 → `ok: false` 且带可读原因，调用方据此零请求退纯 OCR；
 * 2. 顺序：能力标记为假先于拒图记忆——标记为假时不会发请求，也不该把模型记成拒图。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateVisionGate } from './visionGate.shared.js';
const ready = {
    modelName: 'qwen-vl-max',
    apiKey: 'sk-test',
    supportsMultimodal: true
};
describe('evaluateVisionGate · 不就绪（调用方零请求，产物退纯文字流）', () => {
    it('未启用模型 → 不就绪', () => {
        assert.deepEqual(evaluateVisionGate(null, null), { ok: false, reason: '未启用任何模型' });
        assert.equal(evaluateVisionGate(undefined, null).ok, false);
    });
    it('密钥为空 → 不就绪（别用空密钥空跑一次 401）', () => {
        assert.deepEqual(evaluateVisionGate({ ...ready, apiKey: '' }, null), {
            ok: false,
            reason: '模型未配置 API 密钥'
        });
    });
    it('能力标记为假 → 不就绪：画面不出本机', () => {
        assert.deepEqual(evaluateVisionGate({ ...ready, supportsMultimodal: false }, null), {
            ok: false,
            reason: '模型未判定支持图片输入'
        });
    });
    it('能力标记为假早于拒图记忆：同模型被记过拒图也报能力原因', () => {
        const verdict = evaluateVisionGate({ ...ready, supportsMultimodal: false }, ready.modelName);
        assert.equal(verdict.ok, false);
        assert.equal(verdict.reason, '模型未判定支持图片输入');
    });
    it('同模型被记拒图 → 不就绪', () => {
        assert.deepEqual(evaluateVisionGate(ready, ready.modelName), {
            ok: false,
            reason: '当前模型不接受图片输入'
        });
    });
});
describe('evaluateVisionGate · 就绪（画面发往该模型判读）', () => {
    it('四项齐备 → 就绪', () => {
        assert.deepEqual(evaluateVisionGate(ready, null), { ok: true });
    });
    it('拒图记忆只对同一模型生效：换模型即按新模型判定', () => {
        assert.deepEqual(evaluateVisionGate({ ...ready, modelName: 'other-vl' }, ready.modelName), {
            ok: true
        });
    });
});
