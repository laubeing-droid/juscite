/**
 * 视频档案 Markdown 渲染、文档画面分段、台账投影与落盘路径测试（CAP-8 / AD-7）
 *
 * 从 videoDigest.shared.test.js 拆分，仍从 videoDigest.shared.js 导入以覆盖转出口径。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STABLE_SCREEN_MIN_FRAMES, VIDEO_ARCHIVE_DIR, buildVideoArchiveMarkdown, buildVideoArchiveRelativePath, formatFrameRef, frameTimeMs, projectLedger, sanitizeArchiveFileBase } from './videoDigest.shared.js';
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
function makeScreen(overrides = {}) {
    return { ordinal: 1, startMs: 0, endMs: 3000, representativeFrameIndex: 2, lines: ['张三：明天下午三点见面'], ...overrides };
}
function baseArchiveInput() {
    return {
        fileName: '微信聊天记录.mp4',
        fileSizeBytes: 10 * 1024 * 1024,
        durationMs: 36000,
        frameCount: 73,
        groups: [makeGroup({ frameIndices: [0, 1, 2] }), makeGroup({ frameIndices: [3] })],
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
function docArchiveInput() {
    return {
        ...baseArchiveInput(),
        mergedLines: [
            { text: '张三：明天下午三点见面', frameIndex: 0, timeMs: 0 },
            { text: '民事判决书', frameIndex: 3, timeMs: 1500, kind: 'heading' },
            { text: '本院认为，被告的行为已构成违约。', frameIndex: 3, timeMs: 1500, kind: 'paragraph' },
            { text: '户名 张三', frameIndex: 3, timeMs: 1500, kind: 'tableRow', cells: ['户名', '张三'] },
            { text: '金额 100元', frameIndex: 3, timeMs: 1500, kind: 'tableRow', cells: ['金额', '100元'] },
            { text: '落款不齐的段落', frameIndex: 3, timeMs: 1500, kind: 'paragraph', needsReview: true }
        ]
    };
}
describe('buildVideoArchiveMarkdown · 元数据与聊天画面', () => {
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
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            mergedLines: [
                { text: '明天下午三点见面', frameIndex: 0, timeMs: 0, side: 'recordist' },
                { text: '好的', frameIndex: 3, timeMs: 1500, side: 'counterpart' },
                { text: '判不出的一行', frameIndex: 4, timeMs: 2000 }
            ],
            stableScreens: [makeScreen({ lines: ['明天下午三点见面', '2024/5/7 下午 01:22'], lineMetas: [{ side: 'counterpart' }, { side: 'system' }] })]
        });
        assert.match(md, /- \[00:00\] #0001 \[录屏者\] 明天下午三点见面/);
        assert.match(md, /- \[00:01\] #0004 \[对方\] 好的/);
        assert.match(md, /- \[00:02\] #0005 判不出的一行/);
        assert.match(md, /- \[对方\] 明天下午三点见面/);
        assert.match(md, /- \[系统\] 2024\/5\/7 下午 01:22/);
        assert.doesNotMatch(md, /对方·昵称/);
    });
});
describe('buildVideoArchiveMarkdown · 时间条与待核', () => {
    it('时间条标成 [时间]，与真正的系统提示 [系统] 分开（两处呈现同口径）', () => {
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            mergedLines: [
                { text: '10月23日 14:58', frameIndex: 0, timeMs: 0, side: 'system', timeLine: true },
                { text: '请各位家人提前做好防范', frameIndex: 0, timeMs: 0, side: 'counterpart' }
            ],
            stableScreens: [makeScreen({ lines: ['10月23日 14:58', '请各位家人提前做好防范'], lineMetas: [{ timeLine: true }, { side: 'counterpart' }] })]
        });
        assert.match(md, /- \[00:00\] #0001 \[时间\] 10月23日 14:58/);
        assert.match(md, /- \[时间\] 10月23日 14:58/);
        assert.match(md, /- \[00:00\] #0001 \[对方\] 请各位家人提前做好防范/);
        assert.match(md, /- 画面文字：2 行（消息级合并，仅在文字完全相同时去重），其中 \[时间\] 1 行/);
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
        assert.doesNotMatch(md, /请各位家人提前做好防范（不早于/);
        assert.doesNotMatch(md, /#0001 .*不早于/);
        assert.match(md, /不早于这个时刻/);
    });
    it('OCR 失败计入待核清单（不阻断档案生成）', () => {
        assert.match(buildVideoArchiveMarkdown({ ...baseArchiveInput(), ocrFailureCount: 3 }), /- 3 张代表帧 OCR 失败，对应时间段的画面文字缺失。/);
    });
    it('全空：未筛出稳定屏 / 未识别文字 / 待核"整段需人工回看"', () => {
        const md = buildVideoArchiveMarkdown({
            fileName: '空录屏.mp4', fileSizeBytes: 1024, durationMs: 2000, frameCount: 2,
            groups: [], ocrFrameCount: 0, ocrFailureCount: 0, mergedLines: [], stableScreens: [], audio: { status: 'none' }
        });
        assert.match(md, /（未筛出稳定屏，画面文字见下文文字流）/);
        assert.match(md, /（未识别出画面文字）/);
        assert.match(md, /- 整段视频未提取到任何文字，需人工回看。/);
    });
    it('待核清单无项时输出（无）', () => {
        assert.match(buildVideoArchiveMarkdown(baseArchiveInput()), /## 四、待核清单\n\n（无）/);
    });
});
describe('buildVideoArchiveMarkdown · 音轨六态', () => {
    it('无音轨：正文与元数据双处明示"无音轨"（不空转）', () => {
        assert.match(buildVideoArchiveMarkdown(baseArchiveInput()), /无音轨（该视频没有声音，画面文字为唯一信息来源）。/);
    });
    it('音轨已转写：句级时间戳 + 说话人前缀', () => {
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            audio: { status: 'transcribed', segments: [{ startMs: 0, endMs: 2000, text: '你好', speaker: 1 }, { startMs: 2000, endMs: 4000, text: '收到' }] }
        });
        assert.match(md, /- 音轨：2 句（云端转写）/);
        assert.match(md, /- \[00:00–00:02\] 说话人1：你好/);
        assert.match(md, /- \[00:02–00:04\] 收到/);
    });
    it('音轨全程静音：档案写成“全程静音（未送云端）”而不是“转写失败”', () => {
        assert.match(buildVideoArchiveMarkdown({ ...baseArchiveInput(), audio: { status: 'silent' } }), /- 音轨：全程静音（未采集到声音，未送云端转写）/);
    });
    it('静音音轨：正文明示无需对照音轨，且不进待核清单', () => {
        const md = buildVideoArchiveMarkdown({ ...baseArchiveInput(), audio: { status: 'silent' } });
        assert.match(md, /音轨全程静音（未采集到系统声音或麦克风声音）。画面文字为唯一信息来源，无需对照音轨。/);
        assert.doesNotMatch(md, /需人工对照原视频|音轨转写失败/);
    });
    it('音轨转写失败：正文与待核清单双处标注（需人工对照）', () => {
        const md = buildVideoArchiveMarkdown({ ...baseArchiveInput(), audio: { status: 'error', message: '厂商额度超限' } });
        assert.match(md, /- 音轨：转写失败（厂商额度超限），需人工对照原视频/);
        assert.match(md, /音轨转写失败：厂商额度超限。此处需人工对照原视频。/);
        assert.match(md, /- 音轨转写失败，说话内容缺失。/);
    });
    it('未配置云端转写：档案明示“未解析（未配置）”，且不写成转写失败', () => {
        const md = buildVideoArchiveMarkdown({ ...baseArchiveInput(), audio: { status: 'not_configured', message: '未选择云端转写厂商' } });
        assert.match(md, /- 音轨：未解析（未配置云端转写）/);
        assert.match(md, /未配置云端转写（未选择云端转写厂商），本次只解析了画面文字，音轨未送云端。如需转写语音，配置后重新拖入视频即可。/);
        assert.doesNotMatch(md, /音轨转写失败|需人工对照原视频/);
    });
    it('关掉 AI 判断：档案明示音轨未解析、披露全程未外发，且不写成转写失败', () => {
        const md = buildVideoArchiveMarkdown({ ...baseArchiveInput(), audio: { status: 'disabled', message: '本次没开 AI 判断' } });
        assert.match(md, /- 音轨：未解析（本次没开 AI 判断）/);
        assert.match(md, /本次没开 AI 判断，画面文字与音轨均未外发。/);
        assert.match(md, /画面判读与语音转写都未调用/);
        assert.doesNotMatch(md, /音轨转写失败|需人工对照原视频|配置后重新拖入视频即可/);
    });
});
describe('buildVideoArchiveMarkdown · 文档画面分段', () => {
    it('聊天段沿用行清单口径；文档段开「文档画面」小节（首 heading 进小节标题）', () => {
        const md = buildVideoArchiveMarkdown(docArchiveInput());
        assert.match(md, /- \[00:00\] #0001 张三：明天下午三点见面/);
        assert.match(md, /#### 文档画面｜00:01｜代表帧 #0004：民事判决书/);
    });
    it('段落平铺、其余 heading 加粗、连续 tableRow 渲染 Markdown 表格', () => {
        const input = docArchiveInput();
        const md = buildVideoArchiveMarkdown({
            ...input,
            mergedLines: [...input.mergedLines.slice(0, 3), { text: '附加说明', frameIndex: 3, timeMs: 1500, kind: 'heading' }, ...input.mergedLines.slice(3)]
        });
        assert.match(md, /\*\*附加说明\*\*/);
        assert.match(md, /本院认为，被告的行为已构成违约。/);
        assert.match(md, /\| 户名 \| 张三 \|/);
        assert.match(md, /\| --- \| --- \|/);
        assert.match(md, /\| 金额 \| 100元 \|/);
        assert.doesNotMatch(md, /- 本院认为，被告的行为已构成违约。/);
    });
    it('结构不可信的段落行尾标（待核），待核清单逐条列原文', () => {
        const md = buildVideoArchiveMarkdown(docArchiveInput());
        assert.match(md, /落款不齐的段落（待核）/);
        assert.match(md, /1 行画面文字结构不可信（块级兜底或表格落格退化），原文如下，采用前需对照原画面：/);
        assert.match(md, /\n- \[00:01\] 落款不齐的段落\n/);
    });
    it('纯聊天档案不追加文档段口径', () => {
        assert.doesNotMatch(buildVideoArchiveMarkdown(baseArchiveInput()), /文档画面段：整屏文档版面/);
    });
    it('稳定屏清单同口径渲染：heading 带【标题】、tableRow 成可检索行列化', () => {
        const md = buildVideoArchiveMarkdown({
            ...docArchiveInput(),
            stableScreens: [makeScreen({ lines: ['民事判决书', '户名 张三'], lineMetas: [{ kind: 'heading' }, { kind: 'tableRow', cells: ['户名', '张三'] }] })]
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
describe('档案 · 占位行、未覆盖小节与落盘路径', () => {
    it('无字消息以占位行写进画面文字流，而不是消失', () => {
        const md = buildVideoArchiveMarkdown({ ...baseArchiveInput(), mergedLines: [{ text: '张三：借条我拍给你', frameIndex: 0, timeMs: 0 }, { text: '[图片]', frameIndex: 3, timeMs: 1500, placeholder: true }] });
        assert.match(md, /- \[00:01\] #0004 \[图片\]/);
    });
    it('有缺口时元数据写明段数与总时长，正文末节逐段列出且不露实现词', () => {
        const md = buildVideoArchiveMarkdown({
            ...baseArchiveInput(),
            gaps: [{ startMs: 3000, endMs: 9000, reason: 'vlm_budget' }, { startMs: 12000, endMs: 13500, reason: 'blind_jump', alsoReasons: ['blur_guard'], detail: '前后两屏的消息一条都对不上' }]
        });
        assert.match(md, /- 未覆盖：2 段，共 7\.5 秒。明细见「未覆盖与待补录」/);
        assert.match(md, /## 五、未覆盖与待补录/);
        assert.match(md, /- \[00:03–00:09\] 这段只读出了文字、没有说话人方向/);
        assert.match(md, /- \[00:12–00:13\] 画面在这里跳转，中间的内容可能没读到（前后两屏的消息一条都对不上）/);
        assert.doesNotMatch(md, /vlm_budget|blind_jump|blur_guard|frame_not_ocr|ocr_failed|额度/);
    });
    it('没有缺口时不出未覆盖小节', () => {
        assert.doesNotMatch(buildVideoArchiveMarkdown(baseArchiveInput()), /未覆盖与待补录|- 未覆盖：/);
    });
    it('关掉 AI 判断的缺口：写成「没开 AI 判断」，不露内部说法', () => {
        const md = buildVideoArchiveMarkdown({ ...baseArchiveInput(), gaps: [{ startMs: 0, endMs: 4000, reason: 'vlm_disabled', count: 3 }] });
        assert.match(md, /- \[00:00–00:04\] 没开 AI 判断，这段没有说话人方向（连续 3 屏画面）/);
        assert.doesNotMatch(md, /vlm_disabled|VLM/);
    });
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
    it('落案件根「视频档案/」目录，带秒级时间戳，POSIX 分隔符', () => {
        const path = buildVideoArchiveRelativePath('录屏.mp4', new Date(2026, 10, 14, 9, 5, 3));
        assert.equal(VIDEO_ARCHIVE_DIR, '视频档案');
        assert.equal(path, '视频档案/录屏-20261114-090503.md');
        assert.ok(!path.includes('\\'));
    });
    it('同一视频不同时刻不互相覆盖', () => {
        assert.notEqual(
            buildVideoArchiveRelativePath('录屏.mp4', new Date(2026, 10, 14, 9, 5, 3)),
            buildVideoArchiveRelativePath('录屏.mp4', new Date(2026, 10, 14, 9, 5, 4))
        );
    });
});
const makeLine = (text, frameIndex, timeMs) => ({ text, frameIndex, timeMs });
describe('台账投影 projectLedger · 排序与字段透传', () => {
    it('按首现代表帧升序排列，同帧保持原顺序，ordinal 从 1 连续', () => {
        const { rows } = projectLedger({ mergedLines: [makeLine('第二屏第一句', 8, 4000), makeLine('第一屏第一句', 2, 1000), makeLine('第二屏第二句', 8, 4100)] });
        assert.deepEqual(rows.map((r) => r.text), ['第一屏第一句', '第二屏第一句', '第二屏第二句']);
        assert.deepEqual(rows.map((r) => r.ordinal), [1, 2, 3]);
        assert.deepEqual(rows.map((r) => r.frameIndex), [2, 8, 8]);
        assert.equal(rows[0].frameRef, formatFrameRef(2));
        assert.equal(rows[0].timeMs, 1000);
    });
    it('时间条行带 timeLine 标记，状态仍是 text', () => {
        const { rows, stats } = projectLedger({ mergedLines: [{ ...makeLine('10月9日 09:53', 3, 3000), side: 'system', timeLine: true }, makeLine('合同看了吗', 3, 3000)] });
        assert.equal(rows[0].timeLine, true);
        assert.equal(rows[0].state, 'text');
        assert.equal(rows[0].afterTime, undefined);
        assert.equal(rows[1].timeLine, undefined);
        assert.equal(stats.rowCount, 2);
        assert.equal(stats.timeLineRows, 1);
    });
    it('afterTime 原样透传到台账行', () => {
        const afterTime = { label: '10月9日09:53', precision: 'monthDay', truncated: false };
        assert.deepEqual(projectLedger({ mergedLines: [{ ...makeLine('合同看了吗', 3, 3000), afterTime }] }).rows[0].afterTime, afterTime);
    });
    it('messageType 原样透传：未知/系统/时间条/占位都按识别结果落列', () => {
        const { rows } = projectLedger({
            mergedLines: [
                { ...makeLine('认得字但形态认不出', 0, 0), messageType: 'unknown' },
                { ...makeLine('系统提示', 1, 1000), messageType: 'system' },
                { ...makeLine('10月9日 09:53', 2, 2000), timeLine: true, messageType: 'time' },
                { ...makeLine('[图片]', 3, 3000), placeholder: true, messageType: 'image' }
            ]
        });
        assert.deepEqual(rows.map((r) => r.messageType), ['unknown', 'system', 'time', 'image']);
    });
    it('没有 messageType 的行不补字段（旧投影兼容）', () => {
        assert.equal('messageType' in projectLedger({ mergedLines: [makeLine('一句话', 0, 0)] }).rows[0], false);
    });
});
describe('台账投影 projectLedger · 三态、缺口与自证', () => {
    it('三态标注：占位行 → placeholder，待核行 → needs_review，其余 → text', () => {
        const { rows, stats } = projectLedger({
            mergedLines: [makeLine('好的', 0, 0), { ...makeLine('[图片]', 1, 500), placeholder: true }, { ...makeLine('段落', 2, 900), kind: 'paragraph', needsReview: true }]
        });
        assert.deepEqual(rows.map((r) => r.state), ['text', 'placeholder', 'needs_review']);
        assert.equal(stats.placeholderRows, 1);
        assert.equal(stats.needsReviewRows, 1);
    });
    it('缺口原样透传并只算一次：段数 / 总时长 / 按因计数都取合并后的列表', () => {
        const gaps = [{ startMs: 1000, endMs: 3000, reason: 'vlm_budget', frameIndex: 4 }, { startMs: 3000, endMs: 3500, reason: 'blur_guard', frameIndex: 5 }];
        const { gaps: outGaps, stats } = projectLedger({ mergedLines: [], gaps });
        assert.equal(outGaps, gaps);
        assert.equal(stats.gapCount, 2);
        assert.equal(stats.gapMs, 2500);
        assert.equal(stats.gapByReason.vlm_budget, 1);
        assert.equal(stats.gapByReason.blur_guard, 1);
        assert.equal(stats.gapByReason.blind_jump, 0);
    });
    it('自证口径：每个代表帧要么产出行、要么进缺口，silentFrames 为 0', () => {
        const { stats } = projectLedger({ mergedLines: [makeLine('好的', 0, 0), makeLine('收到', 2, 1000)], gaps: [{ startMs: 500, endMs: 900, reason: 'ocr_failed', frameIndex: 1 }], frameIndexes: [0, 1, 2] });
        assert.equal(stats.silentFrames, 0);
    });
    it('一旦有帧既没行也没缺口，silentFrames 立刻报警', () => {
        assert.equal(projectLedger({ mergedLines: [makeLine('好的', 0, 0)], frameIndexes: [0, 1, 2] }).stats.silentFrames, 2);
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
