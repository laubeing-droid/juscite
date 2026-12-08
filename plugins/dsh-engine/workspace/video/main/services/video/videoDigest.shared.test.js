/**
 * 视频拆解纯内核测试（spec-录屏转聊天台账 CAP-2/3/4/7/8）
 *
 * 覆盖三条实现红线的机械部分：
 * 1. 帧分组只看帧间差异结构（不看 OCR 置信度），孤立单帧组不丢弃；
 * 2. 档案 Markdown 六态音轨/待核清单/稳定屏清单结构；
 * 3. 档案落盘路径与文件名净化（Windows 非法字符、长度、空回退）。
 *
 * 使用 node:assert/strict + node:test（项目规则：纯逻辑抽 *.shared.ts 直测）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FRAME_PIXEL_DIFF_THRESHOLD, MAX_OCR_CONCURRENCY, MAX_VIDEO_DURATION_MS, STABLE_SCREEN_DIFF_RATIO, STABLE_SCREEN_MIN_FRAMES, VIDEO_ARCHIVE_DIR, VIDEO_DIGEST_SUPPORTED_EXTS, VLM_BAND_BUDGET_HARD_CAP, VLM_BAND_BUDGET_MIN, buildVideoArchiveMarkdown, buildVideoArchiveRelativePath, computeFrameDiffRatio, countStableScreens, formatDuration, formatFrameRef, formatMessagePlaceholder, formatTimecode, frameTimeMs, groupFramesByStability, isSameScreenText, isSupportedVideoExt, projectLedger, resolveAudioTranscriptionMode, resolveOcrConcurrency, resolveOcrLanePlan, resolveVlmBandBudget, resolveVisualJudgeEnabled, sanitizeArchiveFileBase, selectFrameOcrTimeoutMs, unsupportedVideoMessage, videoTooLongMessage } from './videoDigest.shared.js';
// ==================== 测试辅助 ====================
/** 构造单色 RGBA 帧（value 为 RGB 三通道同值，便于构造差异） */
function solidFrame(width, height, value) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
        data[i * 4] = value;
        data[i * 4 + 1] = value;
        data[i * 4 + 2] = value;
        data[i * 4 + 3] = 255;
    }
    return { width, height, data };
}
/** 构造帧组（手工指定，不依赖分组算法） */
function makeGroup(overrides = {}) {
    const frameIndices = overrides.frameIndices ?? [0, 1];
    return {
        frameIndices,
        representativeIndex: frameIndices[Math.floor(frameIndices.length / 2)],
        stable: frameIndices.length >= STABLE_SCREEN_MIN_FRAMES,
        startMs: frameTimeMs(frameIndices[0]),
        endMs: frameTimeMs(frameIndices[frameIndices.length - 1] + 1),
        ...overrides
    };
}
/** 构造稳定屏清单项 */
function makeScreen(overrides = {}) {
    return {
        ordinal: 1,
        startMs: 0,
        endMs: 3000,
        representativeFrameIndex: 2,
        lines: ['张三：明天下午三点见面'],
        ...overrides
    };
}
// ==================== 支持格式与上限 ====================
describe('isSupportedVideoExt / unsupportedVideoMessage', () => {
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
});
describe('时长上限', () => {
    it('6 小时硬上限', () => {
        assert.equal(MAX_VIDEO_DURATION_MS, 6 * 60 * 60 * 1000);
    });
    it('超限提示含可读时长与上限口径', () => {
        const message = videoTooLongMessage(7 * 60 * 60 * 1000);
        assert.match(message, /超过 6 小时上限/);
    });
});
// ==================== 帧时间与帧差异 ====================
describe('frameTimeMs', () => {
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
        b.data[0] = 255;
        b.data[1] = 255;
        b.data[2] = 255;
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
// ==================== 帧分组（CAP-2） ====================
describe('groupFramesByStability', () => {
    it('按差异阈值分组：稳定段归组、变化处开新组', () => {
        // 帧 0-1 同屏；帧 2 切屏；帧 2-4 同屏；帧 5 切屏成孤立组
        const groups = groupFramesByStability([0, 0.01, 0.3, 0.01, 0.02, 0.5]);
        assert.equal(groups.length, 3);
        assert.deepEqual(groups[0].frameIndices, [0, 1]);
        assert.deepEqual(groups[1].frameIndices, [2, 3, 4]);
        assert.deepEqual(groups[2].frameIndices, [5]);
    });
    it('代表帧取组内中间帧（避开过渡残影）', () => {
        const groups = groupFramesByStability([0, 0.01, 0.01, 0.01, 0.3]);
        // 组 [0,1,2,3] 中间帧 = 下标 2
        assert.equal(groups[0].representativeIndex, 2);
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
        assert.equal(groups[0].endMs, 1500); // 末帧 index 2 → frameTimeMs(3) = 1500
        assert.equal(groups[1].startMs, 1500);
        assert.equal(groups[1].endMs, 2000);
    });
    it('阈值参数可覆盖（默认 5%）', () => {
        assert.equal(STABLE_SCREEN_DIFF_RATIO, 0.05);
        // 0.2 在默认阈值下开新组，在 0.3 阈值下并入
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
// ==================== OCR 吞吐分档 ====================
describe('resolveOcrLanePlan / resolveOcrConcurrency', () => {
    const GB = 1024 * 1024 * 1024;
    /** env 是必填参数（AC 8 的回滚开关靠它）：空对象 = 没设回滚阀门 */
    const NO_ENV = {};
    it('低配降路：≤2 核或 <8GB → 1（含 4 核 4GB 这种「核够内存不够」）', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 2, totalMemoryBytes: 32 * GB, env: NO_ENV }), 1);
        assert.equal(resolveOcrConcurrency({ cpuCount: 16, totalMemoryBytes: 4 * GB, env: NO_ENV }), 1);
        assert.equal(resolveOcrConcurrency({ cpuCount: 4, totalMemoryBytes: 4 * GB, env: NO_ENV }), 1);
        assert.deepEqual(resolveOcrLanePlan({ cpuCount: 4, totalMemoryBytes: 4 * GB, env: NO_ENV }), {
            lanes: 1,
            reason: 'insufficient-spec'
        });
    });
    it('够档 → 2 路：≥4 核且 ≥8GB 才开第二路', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 4, totalMemoryBytes: 8 * GB, env: NO_ENV }), 2);
        assert.equal(resolveOcrConcurrency({ cpuCount: 8, totalMemoryBytes: 16 * GB, env: NO_ENV }), 2);
        assert.deepEqual(resolveOcrLanePlan({ cpuCount: 8, totalMemoryBytes: 16 * GB, env: NO_ENV }), {
            lanes: 2,
            reason: 'duo-lane'
        });
    });
    it('封顶 2 路：32 核 64GB 也不再给 3/4 路，且封顶值来自 MAX_OCR_CONCURRENCY', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 32, totalMemoryBytes: 64 * GB, env: NO_ENV }), 2);
        assert.equal(MAX_OCR_CONCURRENCY, 2);
    });
    it('回滚阀门：doc-worker_VIDEO_OCR_LANES=1 → 强制单路（高配也不提速）', () => {
        assert.deepEqual(resolveOcrLanePlan({
            cpuCount: 32,
            totalMemoryBytes: 64 * GB,
            env: { doc-worker_VIDEO_OCR_LANES: '1' }
        }), { lanes: 1, reason: 'forced-single' });
        // 其他取值不生效：回滚阀门只认 '1'，不是用户选项
        assert.equal(resolveOcrConcurrency({
            cpuCount: 8,
            totalMemoryBytes: 16 * GB,
            env: { doc-worker_VIDEO_OCR_LANES: '0' }
        }), 2);
    });
    it('异常输入不炸（0 核/0 内存按 1 路处理）', () => {
        assert.equal(resolveOcrConcurrency({ cpuCount: 0, totalMemoryBytes: 0, env: NO_ENV }), 1);
    });
});
describe('selectFrameOcrTimeoutMs', () => {
    it('预算随路数：1 路 30s，2 路 20s（排队更短）', () => {
        assert.equal(selectFrameOcrTimeoutMs(1), 30_000);
        assert.equal(selectFrameOcrTimeoutMs(2), 20_000);
    });
});
// ==================== 格式化 ====================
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
// ==================== 档案 Markdown（CAP-8） ====================
/** 档案渲染基础输入（含 1 块稳定屏 + 2 行画面文字 + 无音轨） */
function baseArchiveInput() {
    const groups = [makeGroup({ frameIndices: [0, 1, 2] }), makeGroup({ frameIndices: [3] })];
    return {
        fileName: '微信聊天记录.mp4',
        fileSizeBytes: 10 * 1024 * 1024,
        durationMs: 36000,
        frameCount: 73,
        groups,
        ocrFrameCount: 2,
        ocrFailureCount: 0,
        mergedLines: [
            { text: '张三：明天下午三点见面', frameIndex: 0, timeMs: 0 },
            { text: '李四：好的', frameIndex: 3, timeMs: 1500 }
        ],
        stableScreens: [makeScreen()],
        audio: { status: 'none' }
    };
}
describe('buildVideoArchiveMarkdown', () => {
    it('元数据：时长/帧数/组数/稳定屏/OCR/音轨统计齐全', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.match(md, /^# 视频档案：微信聊天记录\.mp4/);
        assert.match(md, /- 源文件：微信聊天记录\.mp4（10\.0 MB）/);
        assert.match(md, /- 时长：36\.0 秒（00:36）/);
        assert.match(md, /- 抽帧：2 fps → 73 帧 \/ 2 组（稳定屏 1；孤立单帧组 1）/);
        assert.match(md, /- OCR：代表帧 2 张，失败 0 张/);
        assert.match(md, /- 画面文字：2 行/);
        assert.match(md, /- 音轨：无音轨/);
    });
    it('阅读口径显式写明：噪声 <4 字短行由 AI 整理阶段清洗（零误杀）', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.match(md, /## 阅读口径（重要）/);
        assert.match(md, /采用前必须清洗/);
    });
    it('稳定屏清单按时间区间 + 代表帧号列出', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.match(md, /### 稳定屏 1｜00:00–00:03｜代表帧 #0003/);
        assert.match(md, /- 张三：明天下午三点见面/);
    });
    it('画面文字流带时间码与来源帧号（台账可溯源）', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.match(md, /- \[00:00\] #0001 张三：明天下午三点见面/);
        assert.match(md, /- \[00:01\] #0004 李四：好的/);
    });
    it('稳定屏清单与画面文字流都拼入说话侧标记；判不出不写标记', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            mergedLines: [
                { text: '明天下午三点见面', frameIndex: 0, timeMs: 0, side: 'recordist' },
                { text: '好的', frameIndex: 3, timeMs: 1500, side: 'counterpart' },
                { text: '判不出的一行', frameIndex: 4, timeMs: 2000 }
            ],
            stableScreens: [
                makeScreen({
                    lines: ['明天下午三点见面', '2024/5/7 下午 01:22'],
                    lineMetas: [{ side: 'counterpart' }, { side: 'system' }]
                })
            ]
        });
        assert.match(md, /- \[00:00\] #0001 \[录屏者\] 明天下午三点见面/);
        assert.match(md, /- \[00:01\] #0004 \[对方\] 好的/);
        assert.match(md, /- \[00:02\] #0005 判不出的一行/);
        assert.match(md, /- \[对方\] 明天下午三点见面/);
        assert.match(md, /- \[系统\] 2024\/5\/7 下午 01:22/);
        // 阅读口径不得再承诺昵称字段（昵称生产链已随旧几何分类器摘除）
        assert.doesNotMatch(md, /对方·昵称/);
    });
    it('时间条标成 [时间]，与真正的系统提示 [系统] 分开（两处呈现同口径）', () => {
        // 为什么不能直接用 [系统]：那个前缀同时铺「您已添加对方为好友」这类真实提示，
        // 时间条混进去以后，律师读不清哪行是微信插的时刻、哪行是系统事件。
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            mergedLines: [
                { text: '10月23日 14:58', frameIndex: 0, timeMs: 0, side: 'system', timeLine: true },
                { text: '请各位家人提前做好防范', frameIndex: 0, timeMs: 0, side: 'counterpart' }
            ],
            stableScreens: [
                makeScreen({
                    lines: ['10月23日 14:58', '请各位家人提前做好防范'],
                    lineMetas: [{ timeLine: true }, { side: 'counterpart' }]
                })
            ]
        });
        // 文字流（第二节）与稳定屏清单（第一节）都要标，两处不一致会把律师绕进去
        assert.match(md, /- \[00:00\] #0001 \[时间\] 10月23日 14:58/);
        assert.match(md, /- \[时间\] 10月23日 14:58/);
        assert.match(md, /- \[00:00\] #0001 \[对方\] 请各位家人提前做好防范/);
        // 元数据也要分开计数：不然 2 行会被读成 2 条消息
        assert.match(md, /- 画面文字：2 行（消息级合并，仅在文字完全相同时去重），其中 \[时间\] 1 行/);
        // 时间条行不得再出现 [系统]
        assert.doesNotMatch(md, /\[系统\] 10月23日/);
    });
    it('时间条行不挂「不早于」：同一组消息上下会重复 60 遍同样的时刻', () => {
        const afterTime = { label: '10月23日14:58', precision: 'monthDay', truncated: false };
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            mergedLines: [
                { text: '10月23日 14:58', frameIndex: 0, timeMs: 0, timeLine: true },
                { text: '请各位家人提前做好防范', frameIndex: 0, timeMs: 0, afterTime }
            ]
        });
        // 数据层带着 afterTime（导出表格与 AI 注入块要用），但消息行本身不挂。
        // 断言只能钉「消息行」，不能钉全文：「不早于」在阅读口径里必须解释（见下一条）。
        assert.doesNotMatch(md, /请各位家人提前做好防范（不早于/);
        assert.doesNotMatch(md, /#0001 .*不早于/);
        assert.match(md, /不早于这个时刻/); // 只解释一次，不逐行重复
    });
    it('无音轨：正文与元数据双处明示"无音轨"（不空转）', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.match(md, /无音轨（该视频没有声音，画面文字为唯一信息来源）。/);
    });
    it('音轨已转写：句级时间戳 + 说话人前缀', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            audio: {
                status: 'transcribed',
                segments: [
                    { startMs: 0, endMs: 2000, text: '你好', speaker: 1 },
                    { startMs: 2000, endMs: 4000, text: '收到' }
                ]
            }
        });
        assert.match(md, /- 音轨：2 句（云端转写）/);
        assert.match(md, /- \[00:00–00:02\] 说话人1：你好/);
        assert.match(md, /- \[00:02–00:04\] 收到/);
    });
    it('音轨全程静音：档案写成“全程静音（未送云端）”而不是“转写失败”（真机 -91dB 数字静音轨）', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({ ...input, audio: { status: 'silent' } });
        assert.match(md, /- 音轨：全程静音（未采集到声音，未送云端转写）/);
    });
    it('音轨转写失败：正文与待核清单双处标注（需人工对照）', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            audio: { status: 'error', message: '厂商额度超限' }
        });
        assert.match(md, /- 音轨：转写失败（厂商额度超限），需人工对照原视频/);
        assert.match(md, /音轨转写失败：厂商额度超限。此处需人工对照原视频。/);
        assert.match(md, /- 音轨转写失败，说话内容缺失。/);
    });
    it('静音音轨：正文明示无需对照音轨，且不进待核清单（不制造假警报）', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({ ...input, audio: { status: 'silent' } });
        assert.match(md, /音轨全程静音（未采集到系统声音或麦克风声音）。画面文字为唯一信息来源，无需对照音轨。/);
        assert.doesNotMatch(md, /需人工对照原视频/);
        assert.doesNotMatch(md, /音轨转写失败/);
    });
    it('未配置云端转写：档案明示“未解析（未配置）”，且不写成转写失败、不进待核清单', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            audio: { status: 'not_configured', message: '未选择云端转写厂商' }
        });
        assert.match(md, /- 音轨：未解析（未配置云端转写）/);
        assert.match(md, /未配置云端转写（未选择云端转写厂商），本次只解析了画面文字，音轨未送云端。如需转写语音，配置后重新拖入视频即可。/);
        // 没配是用户的选择，不是功能故障：不得制造「失败」假警报
        assert.doesNotMatch(md, /音轨转写失败/);
        assert.doesNotMatch(md, /需人工对照原视频/);
    });
    it('关掉 AI 判断：档案明示音轨未解析、披露全程未外发，且不写成转写失败', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            audio: { status: 'disabled', message: '本次没开 AI 判断' }
        });
        assert.match(md, /- 音轨：未解析（本次没开 AI 判断）/);
        assert.match(md, /本次没开 AI 判断，画面文字与音轨均未外发。/);
        assert.match(md, /画面判读与语音转写都未调用/);
        // 用户明确关掉 = 不是故障，也不是「配置一下就好」
        assert.doesNotMatch(md, /音轨转写失败/);
        assert.doesNotMatch(md, /需人工对照原视频/);
        assert.doesNotMatch(md, /配置后重新拖入视频即可/);
    });
    it('OCR 失败计入待核清单（不阻断档案生成）', () => {
        const input = baseArchiveInput();
        const md = buildVideoArchiveMarkdown({ ...input, ocrFailureCount: 3 });
        assert.match(md, /- 3 张代表帧 OCR 失败，对应时间段的画面文字缺失。/);
    });
    it('全空：未筛出稳定屏 / 未识别文字 / 待核"整段需人工回看"', () => {
        const md = buildVideoArchiveMarkdown({
            fileName: '空录屏.mp4',
            fileSizeBytes: 1024,
            durationMs: 2000,
            frameCount: 2,
            groups: [],
            ocrFrameCount: 0,
            ocrFailureCount: 0,
            mergedLines: [],
            stableScreens: [],
            audio: { status: 'none' }
        });
        assert.match(md, /（未筛出稳定屏，画面文字见下文文字流）/);
        assert.match(md, /（未识别出画面文字）/);
        assert.match(md, /- 整段视频未提取到任何文字，需人工回看。/);
    });
    it('待核清单无项时输出（无）', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.match(md, /## 四、待核清单\n\n（无）/);
    });
});
// ==================== 档案落盘路径（CAP-8） ====================
describe('sanitizeArchiveFileBase', () => {
    it('去扩展名、换掉 Windows 非法字符、压空白', () => {
        assert.equal(sanitizeArchiveFileBase('微信聊天记录 2026-11-14.mp4'), '微信聊天记录 2026-11-14');
        assert.equal(sanitizeArchiveFileBase('a<b>c:d"e|f?g*h.mp4'), 'a_b_c_d_e_f_g_h');
    });
    it('去首尾空白与点（Windows 不允许以点结尾）', () => {
        assert.equal(sanitizeArchiveFileBase('   .hidden.mp4'), 'hidden');
        assert.equal(sanitizeArchiveFileBase('录屏. .mp4'), '录屏');
    });
    it('超长截断到 60 字符；空主体回退"视频档案"', () => {
        assert.equal(sanitizeArchiveFileBase(`${'a'.repeat(80)}.mp4`).length, 60);
        assert.equal(sanitizeArchiveFileBase(''), '视频档案');
        assert.equal(sanitizeArchiveFileBase('...'), '视频档案');
    });
});
describe('buildVideoArchiveRelativePath', () => {
    it('落案件根「视频档案/」目录，带秒级时间戳，POSIX 分隔符', () => {
        const path = buildVideoArchiveRelativePath('录屏.mp4', new Date(2026, 10, 14, 9, 5, 3));
        assert.equal(VIDEO_ARCHIVE_DIR, '视频档案');
        assert.equal(path, '视频档案/录屏-20261114-090503.md');
        assert.ok(!path.includes('\\'));
    });
    it('同一视频不同时刻不互相覆盖', () => {
        const a = buildVideoArchiveRelativePath('录屏.mp4', new Date(2026, 10, 14, 9, 5, 3));
        const b = buildVideoArchiveRelativePath('录屏.mp4', new Date(2026, 10, 14, 9, 5, 4));
        assert.notEqual(a, b);
    });
});
// ==================== 文档画面分段渲染（spec-通用帧解析场景路由 1.3） ====================
describe('buildVideoArchiveMarkdown · 文档画面分段', () => {
    /** 一份判决书 + 一条聊天行的混合画面（服务层按时间归并后的形态） */
    function docArchiveInput() {
        const input = baseArchiveInput();
        return {
            ...input,
            mergedLines: [
                { text: '张三：明天下午三点见面', frameIndex: 0, timeMs: 0 },
                { text: '民事判决书', frameIndex: 3, timeMs: 1500, kind: 'heading' },
                {
                    text: '本院认为，被告的行为已构成违约。',
                    frameIndex: 3,
                    timeMs: 1500,
                    kind: 'paragraph'
                },
                {
                    text: '户名 张三',
                    frameIndex: 3,
                    timeMs: 1500,
                    kind: 'tableRow',
                    cells: ['户名', '张三']
                },
                {
                    text: '金额 100元',
                    frameIndex: 3,
                    timeMs: 1500,
                    kind: 'tableRow',
                    cells: ['金额', '100元']
                },
                {
                    text: '落款不齐的段落',
                    frameIndex: 3,
                    timeMs: 1500,
                    kind: 'paragraph',
                    needsReview: true
                }
            ]
        };
    }
    it('聊天段沿用行清单口径；文档段开「文档画面」小节（首 heading 进小节标题）', () => {
        const md = buildVideoArchiveMarkdown(docArchiveInput());
        // 聊天行原样（零改动回归）
        assert.match(md, /- \[00:00\] #0001 张三：明天下午三点见面/);
        // 文档段小节标题：时间码 + 代表帧 + 首 heading
        assert.match(md, /#### 文档画面｜00:01｜代表帧 #0004：民事判决书/);
    });
    it('段落平铺、其余 heading 加粗、连续 tableRow 渲染 Markdown 表格', () => {
        const input = docArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            mergedLines: [
                ...input.mergedLines.slice(0, 3),
                { text: '附加说明', frameIndex: 3, timeMs: 1500, kind: 'heading' },
                ...input.mergedLines.slice(3)
            ]
        });
        assert.match(md, /\*\*附加说明\*\*/);
        assert.match(md, /本院认为，被告的行为已构成违约。/);
        assert.match(md, /\| 户名 \| 张三 \|/);
        assert.match(md, /\| --- \| --- \|/);
        assert.match(md, /\| 金额 \| 100元 \|/);
        // 平铺段落不是聊天行清单形态（无 bullet 前缀）
        assert.doesNotMatch(md, /- 本院认为，被告的行为已构成违约。/);
    });
    it('结构不可信的段落行尾标（待核），待核清单逐条列原文（档案层面不丢字）', () => {
        const md = buildVideoArchiveMarkdown(docArchiveInput());
        assert.match(md, /落款不齐的段落（待核）/);
        assert.match(md, /1 行画面文字结构不可信（块级兜底或表格落格退化），原文如下，采用前需对照原画面：/);
        // 表格行只渲染行列化单元格（可能有置空格）：原文必须可回读
        assert.match(md, /\n- \[00:01\] 落款不齐的段落\n/);
    });
    it('纯聊天档案不追加文档段口径（聊天分支逐字节口径回归）', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.doesNotMatch(md, /文档画面段：整屏文档版面/);
    });
    it('稳定屏清单同口径渲染：heading 带【标题】、tableRow 成可检索行列化', () => {
        const input = docArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            stableScreens: [
                makeScreen({
                    lines: ['民事判决书', '户名 张三'],
                    lineMetas: [{ kind: 'heading' }, { kind: 'tableRow', cells: ['户名', '张三'] }]
                })
            ]
        });
        assert.match(md, /- 【标题】民事判决书/);
        assert.match(md, /- \| 户名 \| 张三 \|/);
    });
    it('阅读口径写明文档段说明与表格口径', () => {
        const md = buildVideoArchiveMarkdown(docArchiveInput());
        assert.match(md, /文档画面段：整屏文档版面/);
        assert.match(md, /画面表格的行列化/);
        assert.match(md, /单元格文字一律来自本机 OCR/);
    });
});
// ==================== 同内容屏判定（省 VLM 调用） ====================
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
    it('短文本屏内容不同 → 不判同（两个会话都只有「好的」但上下文不同）', () => {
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
// ==================== 无字消息占位（不漏条的第一道闸） ====================
describe('无字消息占位文案 formatMessagePlaceholder', () => {
    it('七种常见消息各有一份固定说法（同一实现，三处展示不会各说一套）', () => {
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
});
// ==================== 台账投影（AD-7：台账与未覆盖表同源） ====================
describe('台账投影 projectLedger', () => {
    const line = (text, frameIndex, timeMs) => ({
        text,
        frameIndex,
        timeMs
    });
    it('按首现代表帧升序排列，同帧保持原顺序，ordinal 从 1 连续', () => {
        const { rows } = projectLedger({
            mergedLines: [
                line('第二屏第一句', 8, 4000),
                line('第一屏第一句', 2, 1000),
                line('第二屏第二句', 8, 4100)
            ]
        });
        assert.deepEqual(rows.map((row) => row.text), ['第一屏第一句', '第二屏第一句', '第二屏第二句']);
        assert.deepEqual(rows.map((row) => row.ordinal), [1, 2, 3]);
        assert.deepEqual(rows.map((row) => row.frameIndex), [2, 8, 8]);
        // 溯源自带帧号引用与时间，页面不必再算
        assert.equal(rows[0].frameRef, formatFrameRef(2));
        assert.equal(rows[0].timeMs, 1000);
    });
    it('时间条行带 timeLine 标记，状态仍是 text（字确实读出来了）', () => {
        // 视图层靠这一位把「微信插的时间」与「谁发的消息」画成两种东西。
        // 不带标记的话台里它就是一条带 [系统] 前缀的普通行，分不清。
        const { rows, stats } = projectLedger({
            mergedLines: [
                { ...line('10月9日 09:53', 3, 3000), side: 'system', timeLine: true },
                line('合同看了吗', 3, 3000)
            ]
        });
        assert.equal(rows[0].timeLine, true);
        assert.equal(rows[0].state, 'text');
        assert.equal(rows[0].afterTime, undefined); // 时间条不给自己挂下界
        assert.equal(rows[1].timeLine, undefined);
        // 计数必须分开：消费方直接拿 rowCount 当消息数会多报
        assert.equal(stats.rowCount, 2);
        assert.equal(stats.timeLineRows, 1);
    });
    it('afterTime 原样透传到台账行：消费端不再自己重算（AD-7）', () => {
        const afterTime = { label: '10月9日09:53', precision: 'monthDay', truncated: false };
        const { rows } = projectLedger({
            mergedLines: [{ ...line('合同看了吗', 3, 3000), afterTime }]
        });
        assert.deepEqual(rows[0].afterTime, afterTime);
    });
    it('messageType 原样透传：未知/系统/时间条/占位都按识别结果落列', () => {
        // 类型列的唯一数据来源；透传断了，四表只能靠占位文本猜，系统与未知会被误报成文字。
        const { rows } = projectLedger({
            mergedLines: [
                { ...line('认得字但形态认不出', 0, 0), messageType: 'unknown' },
                { ...line('系统提示', 1, 1000), messageType: 'system' },
                { ...line('10月9日 09:53', 2, 2000), timeLine: true, messageType: 'time' },
                { ...line('[图片]', 3, 3000), placeholder: true, messageType: 'image' }
            ]
        });
        assert.deepEqual(rows.map((row) => row.messageType), ['unknown', 'system', 'time', 'image']);
    });
    it('没有 messageType 的行不补字段（旧投影兼容）', () => {
        const { rows } = projectLedger({ mergedLines: [line('一句话', 0, 0)] });
        assert.equal('messageType' in rows[0], false);
    });
    it('三态标注：占位行 → placeholder，待核行 → needs_review，其余 → text', () => {
        const { rows, stats } = projectLedger({
            mergedLines: [
                line('好的', 0, 0),
                { ...line('[图片]', 1, 500), placeholder: true },
                { ...line('段落（结构不可信）', 2, 900), kind: 'paragraph', needsReview: true }
            ]
        });
        assert.deepEqual(rows.map((row) => row.state), ['text', 'placeholder', 'needs_review']);
        assert.equal(stats.placeholderRows, 1);
        assert.equal(stats.needsReviewRows, 1);
    });
    it('缺口原样透传并只算一次：段数 / 总时长 / 按因计数都取合并后的列表', () => {
        const gaps = [
            { startMs: 1000, endMs: 3000, reason: 'vlm_budget', frameIndex: 4 },
            { startMs: 3000, endMs: 3500, reason: 'blur_guard', frameIndex: 5 }
        ];
        const { gaps: outGaps, stats } = projectLedger({ mergedLines: [], gaps });
        assert.equal(outGaps, gaps);
        assert.equal(stats.gapCount, 2);
        assert.equal(stats.gapMs, 2500);
        assert.equal(stats.gapByReason.vlm_budget, 1);
        assert.equal(stats.gapByReason.blur_guard, 1);
        assert.equal(stats.gapByReason.blind_jump, 0);
    });
    it('自证口径：每个代表帧要么产出行、要么进缺口，silentFrames 为 0', () => {
        const { stats } = projectLedger({
            mergedLines: [line('好的', 0, 0), line('收到', 2, 1000)],
            gaps: [{ startMs: 500, endMs: 900, reason: 'ocr_failed', frameIndex: 1 }],
            frameIndexes: [0, 1, 2]
        });
        assert.equal(stats.silentFrames, 0);
    });
    it('一旦有帧既没行也没缺口，silentFrames 立刻报警（不变量被破坏）', () => {
        const { stats } = projectLedger({
            mergedLines: [line('好的', 0, 0)],
            frameIndexes: [0, 1, 2]
        });
        assert.equal(stats.silentFrames, 2);
    });
    it('空输入全零，不报错也不编造行', () => {
        const { rows, gaps, stats } = projectLedger({ mergedLines: [] });
        assert.deepEqual(rows, []);
        assert.deepEqual(gaps, []);
        assert.equal(stats.rowCount, 0);
        assert.equal(stats.gapMs, 0);
        assert.equal(stats.silentFrames, 0);
    });
});
// ==================== 档案：占位行与未覆盖小节（AD-4 / AD-7 落纸） ====================
describe('档案 · 占位行与未覆盖小节', () => {
    it('无字消息以占位行写进画面文字流，而不是消失', () => {
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            mergedLines: [
                { text: '张三：借条我拍给你', frameIndex: 0, timeMs: 0 },
                { text: '[图片]', frameIndex: 3, timeMs: 1500, placeholder: true }
            ]
        });
        assert.match(md, /- \[00:01\] #0004 \[图片\]/);
    });
    it('有缺口时元数据写明段数与总时长，正文末节逐段列出且不露实现词', () => {
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            gaps: [
                { startMs: 3000, endMs: 9000, reason: 'vlm_budget' },
                {
                    startMs: 12000,
                    endMs: 13500,
                    reason: 'blind_jump',
                    alsoReasons: ['blur_guard'],
                    detail: '前后两屏的消息一条都对不上'
                }
            ]
        });
        assert.match(md, /- 未覆盖：2 段，共 7\.5 秒。明细见「未覆盖与待补录」/);
        assert.match(md, /## 五、未覆盖与待补录/);
        assert.match(md, /- \[00:03–00:09\] 这段只读出了文字、没有说话人方向/);
        assert.match(md, /- \[00:12–00:13\] 画面在这里跳转，中间的内容可能没读到（前后两屏的消息一条都对不上）/);
        // 原因码、"额度"这类内部说法不得漏进档案（档案元数据里既有的 OCR 统计不在此列）
        assert.doesNotMatch(md, /vlm_budget|blind_jump|blur_guard|frame_not_ocr|ocr_failed/);
        assert.doesNotMatch(md, /额度/);
    });
    it('没有缺口时不出未覆盖小节（旧档案逐字节不变）', () => {
        const md = buildVideoArchiveMarkdown(baseArchiveInput());
        assert.doesNotMatch(md, /未覆盖与待补录/);
        assert.doesNotMatch(md, /- 未覆盖：/);
    });
    it('关掉 AI 判断的缺口：写成「没开 AI 判断」，不露内部说法', () => {
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            gaps: [{ startMs: 0, endMs: 4000, reason: 'vlm_disabled', count: 3 }]
        });
        assert.match(md, /- \[00:00–00:04\] 没开 AI 判断，这段没有说话人方向（连续 3 屏画面）/);
        assert.doesNotMatch(md, /vlm_disabled|VLM/);
    });
});
describe('resolveVlmBandBudget — 判读预算按视频时长给足，只当保险丝', () => {
    it('预算等于帧数：6 分钟录屏给 774，远宽于实测内容带（约 176），轮不到截断', () => {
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
describe('视觉判读开关解析', () => {
    it('只有显式 false 才关闭；旧调用方不传字段时保持开启', () => {
        assert.equal(resolveVisualJudgeEnabled(undefined), true);
        assert.equal(resolveVisualJudgeEnabled(true), true);
        assert.equal(resolveVisualJudgeEnabled(false), false);
    });
});
describe('音轨处理模式（隐私开关先于配置判定）', () => {
    const ready = { hasAudio: true, visualJudge: true, asrNotReadyReason: null };
    it('没音轨就什么都不做，优先于开关与配置', () => {
        assert.equal(resolveAudioTranscriptionMode({ ...ready, hasAudio: false, visualJudge: false }), 'none');
    });
    it('关掉 AI 判断时音轨也不送：即使转写已配置，也不得返回 transcribe', () => {
        assert.equal(resolveAudioTranscriptionMode({ ...ready, visualJudge: false }), 'disabled');
        // 关掉开关 + 没配转写：提示应先说「开关没开」，而不是让用户去配置
        assert.equal(resolveAudioTranscriptionMode({
            ...ready,
            visualJudge: false,
            asrNotReadyReason: '未选择云端转写厂商'
        }), 'disabled');
    });
    it('开关开着时按转写配置决定：没配就跳过，配了才发', () => {
        assert.equal(resolveAudioTranscriptionMode({ ...ready, asrNotReadyReason: '未选择云端转写厂商' }), 'not_configured');
        assert.equal(resolveAudioTranscriptionMode(ready), 'transcribe');
    });
});
