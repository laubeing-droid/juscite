/**
 * 覆盖缺口与内容带内核测试（架构脊梁 AD-4 / AD-5 / AD-6）
 *
 * 这一层的每个函数都是「两个下层单元各自守规矩却互不兼容」的防波堤：
 * 缺口合并只有一处、内容带判据只有一份、判读额度只当保险丝。
 * 所以断言全部盯着**边界行为**，不测实现细节。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COVERAGE_REASON_PRIORITY, advanceContentBand, countGapsByReason, hasJudgeBudget, mergeCoverageGaps, openContentBandCursor, segmentContentBands, totalGapMs } from './coverage.shared.js';
describe('mergeCoverageGaps — 缺口合并与优先级（AD-4）', () => {
    it('同段多因：留优先级最高的主因，其余进 alsoReasons', () => {
        const merged = mergeCoverageGaps([
            { startMs: 1000, endMs: 3000, reason: 'blur_guard', frameIndex: 2 },
            { startMs: 1000, endMs: 3000, reason: 'ocr_failed', frameIndex: 2 }
        ]);
        assert.equal(merged.length, 1);
        assert.equal(merged[0].reason, 'ocr_failed');
        assert.deepEqual(merged[0].alsoReasons, ['blur_guard']);
    });
    it('盲跳压过一切：它意味着"中间还可能整段内容"', () => {
        const merged = mergeCoverageGaps([
            { startMs: 0, endMs: 2000, reason: 'vlm_budget' },
            { startMs: 500, endMs: 1500, reason: 'blind_jump' }
        ]);
        // 0~500 只有预算缺口，500~1500 主因变盲跳，1500~2000 再回到预算缺口
        assert.deepEqual(merged.map((gap) => [gap.startMs, gap.endMs, gap.reason]), [
            [0, 500, 'vlm_budget'],
            [500, 1500, 'blind_jump'],
            [1500, 2000, 'vlm_budget']
        ]);
    });
    it('相邻且同因的区间合成一段，不产生碎片', () => {
        const merged = mergeCoverageGaps([
            { startMs: 0, endMs: 500, reason: 'vlm_budget', frameIndex: 0 },
            { startMs: 500, endMs: 1000, reason: 'vlm_budget', frameIndex: 1 }
        ]);
        assert.equal(merged.length, 1);
        assert.equal(merged[0].startMs, 0);
        assert.equal(merged[0].endMs, 1000);
        assert.equal(merged[0].count, 2);
        assert.equal(merged[0].frameIndex, 0);
    });
    it('不相邻的区间各自保留（中间那段是读到了的）', () => {
        const merged = mergeCoverageGaps([
            { startMs: 0, endMs: 500, reason: 'vlm_budget' },
            { startMs: 900, endMs: 1200, reason: 'vlm_budget' }
        ]);
        assert.equal(merged.length, 2);
    });
});
describe('mergeCoverageGaps — 边界与统计（AD-4）', () => {
    it('零宽与非法输入被规整，不抛错也不制造幽灵区间', () => {
        const merged = mergeCoverageGaps([
            { startMs: 1000, endMs: 1000, reason: 'frame_not_ocr' },
            { startMs: Number.NaN, endMs: 5, reason: 'ocr_failed' },
            { startMs: -50, endMs: 0, reason: 'blur_guard' }
        ]);
        for (const gap of merged) {
            assert.ok(gap.endMs > gap.startMs, '缺口宽度必须为正');
            assert.ok(gap.startMs >= 0, '起点不得为负');
        }
    });
    it('空输入返回空表', () => assert.deepEqual(mergeCoverageGaps([]), []));
    it('未覆盖秒数在合并后只算一次（重叠不重复计入）', () => {
        const merged = mergeCoverageGaps([
            { startMs: 0, endMs: 4000, reason: 'ocr_failed' },
            { startMs: 2000, endMs: 6000, reason: 'vlm_budget' }
        ]);
        assert.equal(totalGapMs(merged), 6000);
    });
    it('按主因计数覆盖七码全集', () => {
        const counts = countGapsByReason(mergeCoverageGaps([
            { startMs: 0, endMs: 100, reason: 'frame_not_ocr' },
            { startMs: 100, endMs: 200, reason: 'ocr_failed' },
            { startMs: 200, endMs: 300, reason: 'vlm_disabled' }
        ]));
        assert.equal(counts.frame_not_ocr, 1);
        assert.equal(counts.ocr_failed, 1);
        assert.equal(counts.vlm_disabled, 1);
        for (const reason of COVERAGE_REASON_PRIORITY)
            assert.equal(typeof counts[reason], 'number', `${reason} 必须在码表里`);
    });
    it('「用户关掉 AI 判断」是最软的原因：与硬因重叠时只进 alsoReasons', () => {
        const merged = mergeCoverageGaps([
            { startMs: 1000, endMs: 3000, reason: 'vlm_disabled', frameIndex: 2 },
            { startMs: 1000, endMs: 3000, reason: 'frame_not_ocr', frameIndex: 2 }
        ]);
        assert.equal(merged.length, 1);
        assert.equal(merged[0].reason, 'frame_not_ocr');
        assert.deepEqual(merged[0].alsoReasons, ['vlm_disabled']);
    });
});
describe('advanceContentBand — 内容带判据（AD-5 第 1 条）', () => {
    it('滚动后重复出现的旧消息不算新内容', () => {
        const cursor = openContentBandCursor();
        assert.deepEqual(advanceContentBand(cursor, ['A 您好', 'B 在的']), {
            isNewBand: true,
            newTextCount: 2
        });
        assert.deepEqual(advanceContentBand(cursor, ['A 您好', 'B 在的']), {
            isNewBand: false,
            newTextCount: 0
        });
    });
    it('只多出一条新消息也算新内容带（不能因为"大部分是旧的"就免掉判读）', () => {
        const cursor = openContentBandCursor();
        advanceContentBand(cursor, ['A 第一行', 'B 第二行']);
        assert.deepEqual(advanceContentBand(cursor, ['A 第一行', 'B 第二行', 'B 第三行']), {
            isNewBand: true,
            newTextCount: 1
        });
    });
    it('同帧内重复只算一次；纯空白与纯标点不构成内容', () => {
        const cursor = openContentBandCursor();
        assert.deepEqual(advanceContentBand(cursor, ['好的', '好的', '   ', '。。。']), {
            isNewBand: true,
            newTextCount: 1
        });
    });
    it('空白与首尾标点差异不影响身份（归一后相等）', () => {
        const cursor = openContentBandCursor();
        advanceContentBand(cursor, ['收到，明天见。']);
        assert.equal(advanceContentBand(cursor, [' 收到，明天见 ']).isNewBand, false);
    });
    it('只差中间一个字的行算新内容（宁可多花一次判读，也不并掉不同内容）', () => {
        const cursor = openContentBandCursor();
        advanceContentBand(cursor, ['合同编号 70007851']);
        assert.equal(advanceContentBand(cursor, ['合同编号 70007861']).isNewBand, true);
    });
});
describe('segmentContentBands — 批量折叠与游标同一判据（AD-5 第 4 条）', () => {
    it('同一屏的连续段并成一个内容带', () => {
        const bands = segmentContentBands([
            { frameIndex: 0, startMs: 0, endMs: 500, texts: ['A 一', 'B 二'] },
            { frameIndex: 1, startMs: 500, endMs: 1000, texts: ['A 一', 'B 二'] },
            { frameIndex: 2, startMs: 1000, endMs: 1500, texts: ['A 一', 'B 二', 'B 三'] }
        ]);
        assert.equal(bands.length, 2);
        assert.deepEqual(bands[0].frameIndexes, [0, 1]);
        assert.equal(bands[0].endMs, 1000);
        assert.equal(bands[1].newTextCount, 1);
        assert.deepEqual(bands[1].frameIndexes, [2]);
    });
    it('全程重复同一屏只有 1 个内容带', () => {
        const bands = segmentContentBands(Array.from({ length: 20 }, (_, index) => ({
            frameIndex: index,
            startMs: index * 500,
            endMs: index * 500 + 500,
            texts: ['同一屏']
        })));
        assert.equal(bands.length, 1);
        assert.equal(bands[0].frameIndexes.length, 20);
    });
    it('零内容的帧既不新开带也不吞掉前一带', () => {
        const bands = segmentContentBands([
            { frameIndex: 0, startMs: 0, endMs: 500, texts: ['A 一'] },
            { frameIndex: 1, startMs: 500, endMs: 1000, texts: [] },
            { frameIndex: 2, startMs: 1000, endMs: 1500, texts: ['B 二'] }
        ]);
        assert.deepEqual(bands.map((band) => band.frameIndexes), [[0, 1], [2]]);
    });
});
describe('hasJudgeBudget — 判读额度只当保险丝，不做时间分配（AD-5 第 2 条）', () => {
    const DURATION = 387_000;
    /** 按时间顺序走完全部内容带，返回真正判了几次 */
    function simulate(bandTimes, budget) {
        let spent = 0;
        for (let index = 0; index < bandTimes.length; index += 1) {
            if (hasJudgeBudget({ budget, spent }))
                spent += 1;
        }
        return spent;
    }
    it('额度永远不超总额', () => {
        const times = Array.from({ length: 561 }, (_, index) => Math.round((index / 561) * DURATION));
        assert.equal(simulate(times, 200), 200);
    });
    it('额度宽裕时全判（内容带少于额度）', () => {
        assert.equal(simulate([0, 10_000, 20_000], 200), 3);
    });
    it('额度为 0 时一律不判（不抛错、不判满）', () => {
        assert.equal(hasJudgeBudget({ budget: 0, spent: 0 }), false);
    });
    it('首屏总有额度（否则首屏永远判不了）', () => {
        assert.equal(hasJudgeBudget({ budget: 1, spent: 0 }), true);
    });
    it('不再按时间进度卡前段：片头内容再密也一条不丢', () => {
        // 线性放行时代：片头 10% 只有 floor(200×0.1)+1 = 21 次额度，
        // 前 60 条新内容会当场丢 39 条。现在应全部判完。
        const frontHeavy = Array.from({ length: 60 }, (_, index) => Math.round((index / 600) * DURATION));
        assert.equal(simulate(frontHeavy, 774), 60);
    });
    it('小数预算向下取整，不会多放一次', () => {
        assert.equal(hasJudgeBudget({ budget: 2.9, spent: 2 }), false);
    });
});
describe('CoverageGap 契约', () => {
    it('reason 码表七码固定，顺序即优先级', () => {
        assert.deepEqual(COVERAGE_REASON_PRIORITY, [
            'blind_jump',
            'fullscreen_viewer',
            'ocr_failed',
            'blur_guard',
            'vlm_budget',
            'frame_not_ocr',
            'vlm_disabled'
        ]);
    });
    it('detail 只带人话，不带实现词', () => {
        const gap = {
            startMs: 0,
            endMs: 500,
            reason: 'vlm_budget',
            detail: '这段画面只读出了文字，没有说话人方向'
        };
        const merged = mergeCoverageGaps([gap]);
        assert.doesNotMatch(merged[0].detail ?? '', /OCR|VLM|帧/);
    });
});
