/**
 * 视频拆解资源预检与剩余时间内核测试（spec-录屏转聊天台账 CAP-10）
 *
 * 覆盖三块纯逻辑：磁盘估算（帧图 + 音轨 + 系数 + 头寸）、开跑前裁决（只拦确定不够）、
 * 剩余时间外推（样本门槛、收敛、突变不跳变、跨小时文案）。
 *
 * 剩余时间全部用假时钟推进：真实 `Date.now` 会让「每段一秒」变成不可断言的抖动。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DIGEST_DEFAULT_VIDEO_FPS, DIGEST_DISK_HEADROOM_BYTES, DIGEST_DISK_SAFETY_FACTOR, DIGEST_MIN_FREE_MEM_BYTES, DIGEST_PCM_BYTES_PER_SECOND, appendEtaToDetail, createEtaEstimator, estimateDigestDiskUsageBytes, evaluateDigestResourceBudget, formatEtaText } from './videoDigestBudget.shared.js';
/** 用户可见文案里禁止出现的内部术语（spec Constraints 文案红线） */
const BANNED_TERMS = /帧|抽帧|稳定屏|OCR|转写|向量|索引|并发/;
const GB = 1024 * 1024 * 1024;
/** 假时钟：`markFreshDone` 之间的间隔就是「这一段花了多久」 */
function fakeClock(start = 1_700_000_000_000) {
    let t = start;
    return {
        now: () => t,
        advance: (ms) => {
            t += ms;
        }
    };
}
// ==================== 磁盘估算 ====================
describe('磁盘估算', () => {
    it('时长 0 / 无画面时只剩头寸（不返回 0，留出缓冲）', () => {
        assert.equal(estimateDigestDiskUsageBytes({ durationMs: 0, hasAudio: false, asrConfigured: true }), DIGEST_DISK_HEADROOM_BYTES);
        // 非法时长按 0 处理，不抛不返回 NaN
        assert.equal(estimateDigestDiskUsageBytes({
            durationMs: Number.NaN,
            hasAudio: false,
            asrConfigured: true
        }), DIGEST_DISK_HEADROOM_BYTES);
        assert.equal(estimateDigestDiskUsageBytes({ durationMs: -5_000, hasAudio: false, asrConfigured: true }), DIGEST_DISK_HEADROOM_BYTES);
    });
    it('永久保留的源文件按实加进估算，不乘安全系数', () => {
        const base = { durationMs: 60_000, hasAudio: false, asrConfigured: false };
        const withoutSource = estimateDigestDiskUsageBytes(base);
        const withSource = estimateDigestDiskUsageBytes({ ...base, sourceBytes: 3 * GB });
        assert.equal(withSource - withoutSource, 3 * GB);
    });
    it('有音轨但没配云端转写：不算音轨 WAV（与「不抽音轨」的实际分支一致）', () => {
        const base = { durationMs: 600_000, hasAudio: true };
        assert.equal(estimateDigestDiskUsageBytes({ ...base, asrConfigured: false }), estimateDigestDiskUsageBytes({ durationMs: 600_000, hasAudio: false, asrConfigured: false }));
    });
    it('有音轨且已配转写：多出 WAV 那一块，且与无音轨的差值随安全系数放大', () => {
        const withoutAudio = estimateDigestDiskUsageBytes({
            durationMs: 600_000,
            hasAudio: false,
            asrConfigured: true
        });
        const withAudio = estimateDigestDiskUsageBytes({
            durationMs: 600_000,
            hasAudio: true,
            asrConfigured: true
        });
        const wavBytes = 600 * DIGEST_PCM_BYTES_PER_SECOND;
        assert.ok(withAudio > withoutAudio);
        assert.ok(withAudio - withoutAudio >= wavBytes, '音轨部分至少按 WAV 原体积计入');
        assert.equal(DIGEST_DISK_SAFETY_FACTOR, 1.5);
    });
    it('帧率覆盖：帧率翻倍，帧图部分的估算随之翻倍', () => {
        const atDefault = estimateDigestDiskUsageBytes({
            durationMs: 60_000,
            hasAudio: false,
            asrConfigured: false
        });
        const atDouble = estimateDigestDiskUsageBytes({
            durationMs: 60_000,
            fps: DIGEST_DEFAULT_VIDEO_FPS * 2,
            hasAudio: false,
            asrConfigured: false
        });
        assert.ok(atDouble > atDefault);
        // 帧图占绝对主体：翻倍后至少多出「一份帧图」的量级（1 分钟 × 2fps × 200KB）
        assert.ok(atDouble - atDefault >= 120 * 200 * 1024);
        // 非法帧率退回默认值，不返回 NaN
        assert.equal(estimateDigestDiskUsageBytes({
            durationMs: 60_000,
            fps: 0,
            hasAudio: false,
            asrConfigured: false
        }), atDefault);
    });
    it('1 小时 + 有音轨 + 已配转写：落在 3~4 GB（常量被改小一个数量级时立刻变红）', () => {
        const bytes = estimateDigestDiskUsageBytes({
            durationMs: 60 * 60 * 1000,
            hasAudio: true,
            asrConfigured: true
        });
        assert.ok(bytes > 3 * GB, `估算过小：${bytes}`);
        assert.ok(bytes < 4 * GB, `估算过大：${bytes}`);
    });
});
// ==================== 开跑前裁决 ====================
describe('开跑前资源裁决', () => {
    const required = 8 * GB;
    it('内存低于水位 → low_memory，文案是原因 + 下一步且不带术语', () => {
        const verdict = evaluateDigestResourceBudget({
            freeMemBytes: DIGEST_MIN_FREE_MEM_BYTES - 1,
            freeDiskBytes: 100 * GB,
            requiredDiskBytes: required
        });
        assert.equal(verdict.ok, false);
        if (verdict.ok)
            return;
        assert.equal(verdict.code, 'low_memory');
        assert.match(verdict.message, /内存/);
        assert.match(verdict.message, /关掉一些程序/);
        assert.match(verdict.message, /。/);
        assert.doesNotMatch(verdict.message, BANNED_TERMS);
    });
    it('磁盘不足 → low_disk，文案带「需要约 X，现在只剩 Y」', () => {
        const verdict = evaluateDigestResourceBudget({
            freeMemBytes: 8 * GB,
            freeDiskBytes: 2 * GB + 512 * 1024 * 1024,
            requiredDiskBytes: required
        });
        assert.equal(verdict.ok, false);
        if (verdict.ok)
            return;
        assert.equal(verdict.code, 'low_disk');
        assert.match(verdict.message, /需要约 8 GB/);
        assert.match(verdict.message, /只剩 2\.5 GB/);
        assert.match(verdict.message, /清理一些文件/);
        assert.doesNotMatch(verdict.message, BANNED_TERMS);
    });
    it('探针返回 null / NaN（未知）一律放行：不知道不等于不够', () => {
        assert.deepEqual(evaluateDigestResourceBudget({
            freeMemBytes: null,
            freeDiskBytes: null,
            requiredDiskBytes: required
        }), { ok: true });
        assert.deepEqual(evaluateDigestResourceBudget({
            freeMemBytes: Number.NaN,
            freeDiskBytes: Number.POSITIVE_INFINITY,
            requiredDiskBytes: required
        }), { ok: true });
    });
    it('恰好等于阈值放行（严格小于才拦）：避免「刚好够」的机器永远跑不了', () => {
        assert.deepEqual(evaluateDigestResourceBudget({
            freeMemBytes: DIGEST_MIN_FREE_MEM_BYTES,
            freeDiskBytes: required,
            requiredDiskBytes: required
        }), { ok: true });
    });
    it('内存与磁盘都不够时报内存（先看内存：它决定「现在动手会不会白等」）', () => {
        const verdict = evaluateDigestResourceBudget({
            freeMemBytes: DIGEST_MIN_FREE_MEM_BYTES - 1,
            freeDiskBytes: 1 * GB,
            requiredDiskBytes: required
        });
        assert.equal(verdict.ok, false);
        if (verdict.ok)
            return;
        assert.equal(verdict.code, 'low_memory');
    });
});
// ==================== 剩余时间 ====================
describe('剩余时间外推', () => {
    it('新识别段少于 3 段不猜', () => {
        const clock = fakeClock();
        const eta = createEtaEstimator({ now: clock.now });
        assert.equal(eta.estimate(20), null, '一段都还没完成');
        eta.markFreshDone();
        clock.advance(1000);
        eta.markFreshDone();
        assert.equal(eta.estimate(20), null, '两段仍不外推');
        clock.advance(1000);
        eta.markFreshDone();
        assert.notEqual(eta.estimate(20), null, '三整段开始外推');
    });
    it('匀速前进时剩余时间单调不增，且不为负', () => {
        const clock = fakeClock();
        const eta = createEtaEstimator({ now: clock.now });
        eta.markFreshDone();
        let previous = Number.POSITIVE_INFINITY;
        for (let i = 0; i < 30; i += 1) {
            clock.advance(1000);
            eta.markFreshDone();
            const estimate = eta.estimate(60);
            if (!estimate)
                continue;
            assert.ok(estimate.etaMs >= 0, '剩余时间不得为负');
            assert.ok(estimate.etaMs <= previous, `匀速场景下剩余时间不应变大：${estimate.etaMs} > ${previous}`);
            previous = estimate.etaMs;
        }
        // 跑完（freshTotal <= freshDone）时不再说「还剩」
        assert.equal(eta.estimate(31), null);
        assert.equal(eta.estimate(10), null);
    });
    it('单段突然变慢时，平滑把跳变压在数倍以内（不出现数量级跳变）', () => {
        const clock = fakeClock();
        const eta = createEtaEstimator({ now: clock.now });
        eta.markFreshDone();
        for (let i = 0; i < 4; i += 1) {
            clock.advance(1000);
            eta.markFreshDone();
        }
        const before = eta.estimate(15);
        assert.ok(before !== null);
        if (!before)
            return;
        assert.equal(before.etaMs, 10_000);
        // 第 6 段遇到一帧特别慢（30s）
        clock.advance(30_000);
        eta.markFreshDone();
        const after = eta.estimate(15);
        assert.ok(after !== null);
        if (!after)
            return;
        assert.ok(after.etaMs > before.etaMs, '真变慢了要反映出来');
        assert.ok(after.etaMs < before.etaMs * 5, `平滑后不应出现数量级跳变：${after.etaMs}`);
    });
    it('跨小时与收口文案：不足 1 分钟 / 分钟 / 小时 / 小时 分', () => {
        assert.equal(formatEtaText(0), '约还剩 1 分钟内');
        assert.equal(formatEtaText(30_000), '约还剩 1 分钟内');
        assert.equal(formatEtaText(-1_000), '约还剩 1 分钟内');
        assert.equal(formatEtaText(3 * 60_000), '约还剩 3 分钟');
        assert.equal(formatEtaText(59 * 60_000), '约还剩 59 分钟');
        assert.equal(formatEtaText(60 * 60_000), '约还剩 1 小时');
        assert.equal(formatEtaText(80 * 60_000), '约还剩 1 小时 20 分');
        assert.equal(formatEtaText(3 * 60 * 60_000), '约还剩 3 小时');
        assert.doesNotMatch(formatEtaText(80 * 60_000), BANNED_TERMS);
    });
    it('补充说明拼接：空说明直接给剩余时间，非空用「·」接在原有说明后', () => {
        assert.equal(appendEtaToDetail('', '约还剩 3 分钟'), '约还剩 3 分钟');
        assert.equal(appendEtaToDetail('已看 12 / 561 段画面', ''), '已看 12 / 561 段画面');
        assert.equal(appendEtaToDetail('已看 12 / 561 段画面', '约还剩 3 分钟'), '已看 12 / 561 段画面 · 约还剩 3 分钟');
        // 续跑提示与剩余时间共存：先提示、后剩余时间
        assert.equal(appendEtaToDetail('这次接着上次看过的 40 段画面继续', '约还剩 12 分钟'), '这次接着上次看过的 40 段画面继续 · 约还剩 12 分钟');
    });
});
