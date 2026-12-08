/**
 * frameResize.shared 纯内核直测：只缩不放的边界与等比高度。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveVlmResizeTarget } from './frameResize.shared.js';
test('原宽大于目标宽：等比缩到目标宽', () => {
    // 1180x2106 → 640 宽（探针 hd/j1 同尺寸）
    assert.deepEqual(resolveVlmResizeTarget(1180, 2106, 640), {
        width: 640,
        height: Math.round((2106 * 640) / 1180)
    });
});
test('原宽等于目标宽：不缩（不重编码）', () => {
    assert.equal(resolveVlmResizeTarget(640, 1417, 640), null);
});
test('原宽小于目标宽：只缩不放', () => {
    // 聊天帧常见 720 宽以下的小图、220 宽糊帧：一律不动
    assert.equal(resolveVlmResizeTarget(220, 480, 640), null);
    assert.equal(resolveVlmResizeTarget(480, 857, 640), null);
});
test('高度四舍五入且至少 1px（极扁横幅不缩成 0 高）', () => {
    assert.deepEqual(resolveVlmResizeTarget(1540, 3, 640), { width: 640, height: 1 });
    // 1540x610 → 640x254（探针 hd/l11 同尺寸）
    assert.deepEqual(resolveVlmResizeTarget(1540, 610, 640), { width: 640, height: 254 });
});
test('非法入参一律不缩（宁可原图多花 token，不产出坏尺寸）', () => {
    assert.equal(resolveVlmResizeTarget(0, 100, 640), null);
    assert.equal(resolveVlmResizeTarget(100, -1, 640), null);
    assert.equal(resolveVlmResizeTarget(NaN, 100, 640), null);
    assert.equal(resolveVlmResizeTarget(100, Infinity, 640), null);
    assert.equal(resolveVlmResizeTarget(1180, 2106, 0), null);
    assert.equal(resolveVlmResizeTarget(1180, 2106, NaN), null);
});
