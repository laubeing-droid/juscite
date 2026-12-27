/**
 * 视频拆解纯内核测试（spec-录屏转聊天台账 CAP-2/3/4/7）
 *
 * 覆盖格式与上限、帧时间/帧差/稳定屏分组、OCR 吞吐分档、时间格式化、
 * 同内容屏判据、无字消息占位、视觉判读开关与音轨模式。
 * 档案 Markdown 渲染、台账投影与落盘路径测试见 videoDigestArchive.shared.test.js。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FRAME_PIXEL_DIFF_THRESHOLD, MAX_OCR_CONCURRENCY, MAX_VIDEO_DURATION_MS, STABLE_SCREEN_DIFF_RATIO, VIDEO_DIGEST_SUPPORTED_EXTS, VLM_BAND_BUDGET_HARD_CAP, VLM_BAND_BUDGET_MIN, computeFrameDiffRatio, countStableScreens, formatDuration, formatFrameRef, formatMessagePlaceholder, formatTimecode, frameTimeMs, groupFramesByStability, isSameScreenText, isSupportedVideoExt, resolveAudioTranscriptionMode, resolveOcrConcurrency, resolveOcrLanePlan, resolveVlmBandBudget, resolveVisualJudgeEnabled, selectFrameOcrTimeoutMs, unsupportedVideoMessage, videoTooLongMessage } from './videoDigest.shared.js';
function solidFrame(width, height, value) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
        data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = value;
        data[i * 4 + 3] = 255;
    }
    return { width, height, data };
}
describe('isSupportedVideoExt / unsupportedVideoMessage / 时长上限', () => {
    it('支持表 14 项，大小写不敏感', () => {
        assert.equal(VIDEO_DIGEST_SUPPORTED_EXTS.length, 14);
        assert.ok(isSupportedVideoExt('.mp4'));
        assert.ok(isSupportedVideoExt('.MOV'));
        assert.ok(isSupportedVideoExt('.m2ts'));
        assert.ok(!isSupportedVideoExt('.rmvb'));
    });
    it('不支持格式提示含扩展名与完整清单（不静默走文本通道）', () => {
        const message = unsupportedVideoMessage('.rmvb');
        assert.match(message, /\.rmvb/);
        assert.match(message, /mp4/);
        assert.match(message, /3gp/);
    });
    it('6 小时硬上限', () => {
        assert.equal(MAX_VIDEO_DURATION_MS, 6 * 60 * 60 * 1000);
    });
    it('超限提示含可读时长与上限口径', () => {
        assert.match(videoTooLongMessage(7 * 60 * 60 * 1000), /超过 6 小时上限/);
    });
    it('2 fps：第 i 帧 = i × 500ms', () => {
        assert.equal(frameTimeMs(0), 0);
        assert.equal(frameTimeMs(1), 500);
        assert.equal(frameTimeMs(73), 36500);
    });
});
describe('computeFrameDiffRatio', () => {
    it('完全相同的帧 → 0', () => {
        assert.equal(computeFrameDiffRatio(solidFrame(4, 4, 128), solidFrame(4, 4, 128)), 0);
    });
    it('全部像素变化 → 1', () => {
        assert.equal(computeFrameDiffRatio(solidFrame(4, 4, 0), solidFrame(4, 4, 255)), 1);
    });
    it('局部变化按像素比例计（4 像素中 1 个变化 → 0.25）', () => {
        const a = solidFrame(2, 2, 0);
        const b = solidFrame(2, 2, 0);
        b.data[0] = b.data[1] = b.data[2] = 255;
        assert.equal(computeFrameDiffRatio(a, b), 0.25);
    });
    it('像素差在阈值内不算变化（抗压缩噪声）', () => {
        assert.equal(computeFrameDiffRatio(solidFrame(2, 2, 100), solidFrame(2, 2, 105)), 0);
    });
    it('尺寸不一致 / 空帧 → 1（不静默判同屏）', () => {
        assert.equal(computeFrameDiffRatio(solidFrame(2, 2, 0), solidFrame(3, 2, 0)), 1);
        assert.equal(computeFrameDiffRatio(solidFrame(0, 0, 0), solidFrame(0, 0, 0)), 1);
    });
    it('自定义像素阈值生效', () => {
        const a = solidFrame(1, 1, 0);
        const b = solidFrame(1, 1, 30);
        assert.equal(computeFrameDiffRatio(a, b, FRAME_PIXEL_DIFF_THRESHOLD), 1);
        assert.equal(computeFrameDiffRatio(a, b, 100), 0);
    });
});
describe('groupFramesByStability', () => {
    it('按差异阈值分组：稳定段归组、变化处开新组', () => {
        const groups = groupFramesByStability([0, 0.01, 0.3, 0.01, 0.02, 0.5]);
        assert.equal(groups.length, 3);
        assert.deepEqual(groups[0].frameIndices, [0, 1]);
        assert.deepEqual(groups[1].frameIndices, [2, 3, 4]);
        assert.deepEqual(groups[2].frameIndices, [5]);
    });
    it('代表帧取组内中间帧（避开过渡残影）', () => {
        assert.equal(groupFramesByStability([0, 0.01, 0.01, 0.01, 0.3])[0].representativeIndex, 2);
    });
    it('稳定屏判据只看组内帧数（≥2），与 OCR 置信度无关', () => {
        const groups = groupFramesByStability([0, 0.01, 0.5]);
        assert.equal(groups[0].stable, true);
        assert.equal(groups[1].stable, false);
        assert.equal(countStableScreens(groups), 1);
    });
    it('时间区间按采样时刻：首帧 → 末帧 + 一个采样间隔', () => {
        const groups = groupFramesByStability([0, 0.01, 0.01, 0.5]);
        assert.equal(groups[0].startMs, 0);
        assert.equal(groups[0].endMs, 1500);
        assert.equal(groups[1].startMs, 1500);
        assert.equal(groups[1].endMs, 2000);
    });
    it('阈值参数可覆盖（默认 5%）', () => {
        assert.equal(STABLE_SCREEN_DIFF_RATIO, 0.05);
        assert.equal(groupFramesByStability([0, 0.2]).length, 2);
        assert.equal(groupFramesByStability([0, 0.2], 0.3).length, 1);
    });
    it('空差异序列 → 空分组；单帧 → 一个非稳定组', () => {
        assert.deepEqual(groupFramesByStability([]), []);
        const single = groupFramesByStability([0]);
        assert.equal(single.length, 1);
        assert.equal(single[0].stable, false);
    });
});
describe('resolveOcrLanePlan / resolveOcrConcurrency / selectFrameOcrTimeoutMs', () => {
    const GB = 1024 * 1024 * 1024;
    const NO_ENV = {};
    it('低配降路：≤2 核或 <8GB → 1（含 4 核 4GB）', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 2, totalMemoryBytes: 32 * GB, env: NO_ENV }), 1);
        assert.equal(resolveOcrConcurrency({ cpuCount: 16, totalMemoryBytes: 4 * GB, env: NO_ENV }), 1);
        assert.equal(resolveOcrConcurrency({ cpuCount: 4, totalMemoryBytes: 4 * GB, env: NO_ENV }), 1);
        assert.deepEqual(resolveOcrLanePlan({ cpuCount: 4, totalMemoryBytes: 4 * GB, env: NO_ENV }), { lanes: 1, reason: 'insufficient-spec' });
    });
    it('够档 → 2 路：≥4 核且 ≥8GB 才开第二路', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 4, totalMemoryBytes: 8 * GB, env: NO_ENV }), 2);
        assert.equal(resolveOcrConcurrency({ cpuCount: 8, totalMemoryBytes: 16 * GB, env: NO_ENV }), 2);
        assert.deepEqual(resolveOcrLanePlan({ cpuCount: 8, totalMemoryBytes: 16 * GB, env: NO_ENV }), { lanes: 2, reason: 'duo-lane' });
    });
    it('封顶 2 路：32 核 64GB 也不再给 3/4 路，且封顶值来自 MAX_OCR_CONCURRENCY', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 32, totalMemoryBytes: 64 * GB, env: NO_ENV }), 2);
        assert.equal(MAX_OCR_CONCURRENCY, 2);
    });
    it('回滚阀门：DOC_WORKER_VIDEO_OCR_LANES=1 → 强制单路（高配也不提速）', () => {
        assert.deepEqual(resolveOcrLanePlan({ cpuCount: 32, totalMemoryBytes: 64 * GB, env: { DOC_WORKER_VIDEO_OCR_LANES: '1' } }), { lanes: 1, reason: 'forced-single' });
        assert.equal(resolveOcrConcurrency({ cpuCount: 8, totalMemoryBytes: 16 * GB, env: { DOC_WORKER_VIDEO_OCR_LANES: '0' } }), 2);
    });
    it('异常输入不炸（0 核/0 内存按 1 路处理）', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 0, totalMemoryBytes: 0, env: NO_ENV }), 1);
    });
    it('预算随路数：1 路 30s，2 路 20s（排队更短）', () => {
        assert.equal(selectFrameOcrTimeoutMs(1), 30_000);
        assert.equal(selectFrameOcrTimeoutMs(2), 20_000);
    });
});
describe('formatTimecode / formatDuration / formatFrameRef', () => {
    it('时间码：<1 小时 mm:ss，≥1 小时 hh:mm:ss', () => {
        assert.equal(formatTimecode(0), '00:00');
        assert.equal(formatTimecode(65000), '01:05');
        assert.equal(formatTimecode(3725000), '01:02:05');
    });
    it('时长：<60 秒保留一位小数；≥60 秒转分秒', () => {
        assert.equal(formatDuration(36300), '36.3 秒');
        assert.equal(formatDuration(725000), '12 分 5 秒');
    });
    it('时长：整分进位不得出现「59 分 60 秒」', () => {
        assert.equal(formatDuration(3599999), '60 分 0 秒');
        assert.equal(formatDuration(3_600_000), '60 分 0 秒');
        assert.equal(formatDuration(59999), '60.0 秒', '<60 秒阈值按取整前判断');
    });
    it('帧号 1 基四位补零', () => {
        assert.equal(formatFrameRef(0), '#0001');
        assert.equal(formatFrameRef(11), '#0012');
        assert.equal(formatFrameRef(12345), '#12346');
    });
});
describe('isSameScreenText（同内容屏沿用判据）', () => {
    it('完全相同的两屏判同', () => {
        const lines = ['张三：明天下午三点见面', '李四：好的，老地方'];
        assert.equal(isSameScreenText(lines, [...lines]), true);
    });
    it('行序不同但内容集合一致仍判同（集合口径，不按顺序）', () => {
        assert.equal(isSameScreenText(['第一句', '第二句'], ['第二句', '第一句']), true);
    });
    it('OCR 噪声差异（空白/标点/大小写）被归一吸收', () => {
        assert.equal(isSameScreenText(['Hello, World!', '你好。'], ['hello world', '你好']), true);
    });
    it('时钟跳字：整行时间条是噪声，不影响判同', () => {
        assert.equal(isSameScreenText(['14:08', '张三：在吗'], ['14:09', '张三：在吗']), true);
    });
    it('日期条跳变同样被当噪声吸收', () => {
        assert.equal(isSameScreenText(['2026年11月17日', '正文一句'], ['2026年11月18日', '正文一句']), true);
    });
    it('当前屏多出一行新内容 → 不判同（必须真调模型）', () => {
        assert.equal(isSameScreenText(['张三：在吗'], ['张三：在吗', '李四：在的']), false);
    });
    it('先前屏多出行（键盘遮底部）也不沿用 → 不判同（防短文本跨会话撞车）', () => {
        assert.equal(isSameScreenText(['好的', '收到', '明天见'], ['好的', '收到']), false);
    });
    it('短文本屏内容不同 → 不判同', () => {
        assert.equal(isSameScreenText(['好的'], ['收到']), false);
    });
    it('空屏 / 全噪声屏不判同（没有内容可锚定）', () => {
        assert.equal(isSameScreenText([], []), false);
        assert.equal(isSameScreenText(['14:08'], ['14:09']), false);
        assert.equal(isSameScreenText([], ['正文']), false);
        assert.equal(isSameScreenText(['正文'], []), false);
    });
    it('重复行按集合去重：一行重复多次不改变判定', () => {
        assert.equal(isSameScreenText(['好的', '好的', '收到'], ['好的', '收到', '收到']), true);
    });
    it('纯符号行是噪声：只有符号差异仍判同', () => {
        assert.equal(isSameScreenText(['———', '正文一句'], '……… 正文一句'.split(' ')), true);
    });
});
describe('无字消息占位 / 判读预算', () => {
    it('七种常见消息各有一份固定说法', () => {
        assert.equal(formatMessagePlaceholder('image'), '[图片]');
        assert.equal(formatMessagePlaceholder('voice'), '[语音]');
        assert.equal(formatMessagePlaceholder('video'), '[视频]');
        assert.equal(formatMessagePlaceholder('file'), '[文件]');
        assert.equal(formatMessagePlaceholder('transfer'), '[转账]');
        assert.equal(formatMessagePlaceholder('card'), '[名片或链接]');
        assert.equal(formatMessagePlaceholder('sticker'), '[表情]');
    });
    it('时间条 / 系统提示 / 未知类型也有占位，不会出现空字符串行', () => {
        assert.equal(formatMessagePlaceholder('time'), '[时间标记]');
        assert.equal(formatMessagePlaceholder('system'), '[系统提示]');
        assert.equal(formatMessagePlaceholder('unknown'), '[一条消息]');
    });
    it('预算等于帧数：6 分钟录屏给 774', () => {
        assert.equal(resolveVlmBandBudget(387_000), 774);
    });
    it('极短视频也至少给到下限，不会一屏都判不了', () => {
        assert.equal(resolveVlmBandBudget(0), VLM_BAND_BUDGET_MIN);
        assert.equal(resolveVlmBandBudget(5_000), VLM_BAND_BUDGET_MIN);
    });
    it('预算随时长增长，但不无限膨胀（硬顶封顶）', () => {
        assert.equal(resolveVlmBandBudget(600_000), 1200);
        assert.equal(resolveVlmBandBudget(3_600_000), VLM_BAND_BUDGET_HARD_CAP);
        assert.equal(resolveVlmBandBudget(36_000_000), VLM_BAND_BUDGET_HARD_CAP);
    });
    it('时长非法时不返回 NaN、不把预算一次放光', () => {
        assert.equal(resolveVlmBandBudget(Number.NaN), VLM_BAND_BUDGET_MIN);
        assert.equal(resolveVlmBandBudget(-1), VLM_BAND_BUDGET_MIN);
    });
});
describe('视觉判读开关与音轨处理模式', () => {
    const ready = { hasAudio: true, visualJudge: true, asrNotReadyReason: null };
    it('只有显式 false 才关闭；旧调用方不传字段时保持开启', () => {
        assert.equal(resolveVisualJudgeEnabled(undefined), true);
        assert.equal(resolveVisualJudgeEnabled(true), true);
        assert.equal(resolveVisualJudgeEnabled(false), false);
    });
    it('没音轨就什么都不做，优先于开关与配置', () => {
        assert.equal(resolveAudioTranscriptionMode({ ...ready, hasAudio: false, visualJudge: false }), 'none');
    });
    it('关掉 AI 判断时音轨也不送：即使转写已配置，也不得返回 transcribe', () => {
        assert.equal(resolveAudioTranscriptionMode({ ...ready, visualJudge: false }), 'disabled');
        assert.equal(resolveAudioTranscriptionMode({ ...ready, visualJudge: false, asrNotReadyReason: '未选择云端转写厂商' }), 'disabled');
    });
    it('开关开着时按转写配置决定：没配就跳过，配了才发', () => {
        assert.equal(resolveAudioTranscriptionMode({ ...ready, asrNotReadyReason: '未选择云端转写厂商' }), 'not_configured');
        assert.equal(resolveAudioTranscriptionMode(ready), 'transcribe');
    });
});
