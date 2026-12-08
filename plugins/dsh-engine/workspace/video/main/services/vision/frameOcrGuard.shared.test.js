/**
 * 清晰度守卫测试（spec-通用帧解析场景路由 1.1，V0 定标口径）。
 *
 * 0.75 两侧空档干净（probe-doc-scene/eval-report.md §7）：
 * hd/rs480/chat-adv 最低 0.824 全放行，rs220 全组 ≤0.749 全拦截。
 * 糊帧喂 VLM 会整表编造（rs220/l3 实证 26/26 单元格虚构），必须在调用前拦截。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FRAME_OCR_GUARD_THRESHOLD, isFrameBelowOcrConfidence } from './frameOcrGuard.shared.js';
function line(text, confidence) {
    return { text, box: { x: 0, y: 0, width: 10, height: 10 }, confidence };
}
describe('isFrameBelowOcrConfidence（糊帧守卫，DOC_LOWRES）', () => {
    it('定标阈值 0.75（V0 eval-report §7）', () => {
        assert.equal(FRAME_OCR_GUARD_THRESHOLD, 0.75);
    });
    it('引擎未回传行分组（undefined）不拦：退回无坐标口径', () => {
        assert.equal(isFrameBelowOcrConfidence(undefined), false);
    });
    it('高置信可读帧放行（hd/rs480/chat-adv ≥0.824 区间）', () => {
        assert.equal(isFrameBelowOcrConfidence([line('判决书', 0.97), line('本院认为', 0.95)]), false);
    });
    it('低置信糊帧拦截（rs220 ≤0.749 区间）', () => {
        assert.equal(isFrameBelowOcrConfidence([line('判', 0.72), line('决', 0.74)]), true);
    });
    it('边界：均值恰为阈值放行（严格小于才拦）', () => {
        assert.equal(isFrameBelowOcrConfidence([line('a', 0.75), line('b', 0.75)]), false);
    });
    it('全部是空文本行 → 拦（没有可信文字来源）', () => {
        assert.equal(isFrameBelowOcrConfidence([line('', 0.99), line('  ', 0.99)]), true);
        assert.equal(isFrameBelowOcrConfidence([]), true);
    });
    it('均值按非空行计：空行不参与（剔除后 0.9 → 放行）', () => {
        assert.equal(isFrameBelowOcrConfidence([line('', 0.1), line('字', 0.9)]), false);
        assert.equal(isFrameBelowOcrConfidence([line('', 0.1), line('字', 0.6)]), true);
    });
});
