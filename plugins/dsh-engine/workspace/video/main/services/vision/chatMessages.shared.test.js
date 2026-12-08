/**
 * 界面行判据与纯文字流测试（spec-通用帧解析场景路由，审查修正 H1）。
 *
 * 噪声正则必须整行锚定：子串匹配会把「明天下午三点见面」「2024年5月7日，原告向
 * 被告转账100万元。」这类正常正文整行误删（任何一级不丢字红线）。只滤「整行就是
 * 时间条/日期」的形态；纯文字流是 off 默认路径与全部退化分支的唯一兜底，同一判据。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_SPEAKER_DIRECTION, buildTextOnlyMessages, dedupeAcrossFrames, isNoiseLine, isTimeEvidenceLine, mergeFrameMessages, normalizeForMatch } from './chatMessages.shared.js';
describe('isNoiseLine（整行界面行判据）', () => {
    it('整行时间条/日期行判噪声（含 OCR 括号污染）', () => {
        assert.equal(isNoiseLine('14:08'), true);
        assert.equal(isNoiseLine('{14:08}'), true);
        assert.equal(isNoiseLine('下午 1:22'), true);
        assert.equal(isNoiseLine('2026/11/17'), true);
        assert.equal(isNoiseLine('2026年11月17日'), true);
        assert.equal(isNoiseLine('2024年5月7日 下午 01:22'), true);
    });
    it('含时间/日期的正文不判噪声（锚定到整行才滤，不丢字）', () => {
        assert.equal(isNoiseLine('明天下午三点见面'), false);
        assert.equal(isNoiseLine('2024年5月7日，原告向被告转账100万元。'), false);
        assert.equal(isNoiseLine('14:08 开庭'), false);
        assert.equal(isNoiseLine('下午'), false);
    });
    it('无年份月日 + 时分也是界面行（共用判据的连带效果）', () => {
        // isNoiseLine 展开的正是 TIME_EVIDENCE_PATTERNS，所以补那一条正则同时改变了
        // 视频侧的噪声过滤：以前 `9月22日09:11` 被当正文收下（进 unknown 条目），
        // 现在被滤掉。这是修正不是退化，但确实会改变消息条数，回归基线要重录。
        assert.equal(isNoiseLine('9月22日09:11'), true);
        assert.equal(isNoiseLine('9月22日'), false);
    });
    it('空行与纯符号行仍是噪声', () => {
        assert.equal(isNoiseLine(''), true);
        assert.equal(isNoiseLine('  '), true);
        assert.equal(isNoiseLine('—— ——'), true);
    });
});
describe('buildTextOnlyMessages（纯文字流兜底）', () => {
    it('保留含日期/时间的正文行，只滤整行界面行', () => {
        const messages = buildTextOnlyMessages(['14:08', '明天下午三点见面', '2026年1月1日', '2024年5月7日，原告向被告转账100万元。'], { startMs: 0, endMs: 1000 }, 0, '#0001');
        assert.deepEqual(messages.map((message) => message.text), ['明天下午三点见面', '2024年5月7日，原告向被告转账100万元。']);
        for (const message of messages) {
            assert.equal(message.speaker, null);
            assert.equal(message.frameIndex, 0);
            assert.equal(message.frameRef, '#0001');
            assert.equal(message.source, 'ocr');
        }
    });
});
describe('isTimeEvidenceLine（证据行判据）', () => {
    it('整行纯时间/日期算证据行', () => {
        assert.equal(isTimeEvidenceLine('14:08'), true);
        assert.equal(isTimeEvidenceLine('下午 1:22'), true);
        assert.equal(isTimeEvidenceLine('2026年11月17日'), true);
        assert.equal(isTimeEvidenceLine('2026/11/17'), true);
    });
    it('无年份月日 + 时分算证据行（220×480 素材主力形态，17/18 条）', () => {
        // 实测样本取自 out/和物业的对话/messages.json 的 type=time 条目。
        // 该素材全片没有一条带四位年份的时间条，上一版正则只认 1/18。
        assert.equal(isTimeEvidenceLine('9月22日09:11'), true);
        assert.equal(isTimeEvidenceLine('10月23日 14:58'), true);
        assert.equal(isTimeEvidenceLine('10月13日 18:53'), true);
        assert.equal(isTimeEvidenceLine('6月14日 13:18'), true);
        assert.equal(isTimeEvidenceLine('9月22日下午 1:22'), true);
    });
    it('无年份月日必须带时分：单行日期正文不能被吞成时间条', () => {
        // 「9月22日」单独一行在微信里几乎总是时间条，但它也可能就是一条消息。
        // 判据宁窄不放宽：漏一条时间条只是这组消息少了时间锚点，吞一行正文是丢字。
        assert.equal(isTimeEvidenceLine('9月22日'), false);
        assert.equal(isTimeEvidenceLine('9月22日的合同请查收'), false);
        assert.equal(isTimeEvidenceLine('我 9月22日要出差'), false);
    });
    it('带正文或纯符号不算：证据行判据仍整行锚定', () => {
        assert.equal(isTimeEvidenceLine('14:08 开庭'), false);
        assert.equal(isTimeEvidenceLine('2024年5月7日，原告向被告转账100万元。'), false);
        assert.equal(isTimeEvidenceLine('——'), false);
        assert.equal(isTimeEvidenceLine(''), false);
    });
});
describe('CHAT_SPEAKER_DIRECTION（说话人 → 几何方向）', () => {
    it('counterpart=左 / self=右 / system=中：只描述画面，不是身份', () => {
        assert.deepEqual(CHAT_SPEAKER_DIRECTION, {
            counterpart: 'left',
            self: 'right',
            system: 'center'
        });
    });
});
describe('mergeFrameMessages · keepEvidenceLines（图片侧与视频侧都保留时间条）', () => {
    const input = (keepEvidenceLines) => ({
        vlmMessages: [{ avatar: 'left', type: 'text', text: '我跟领导反映一下' }],
        ocrLineTexts: ['11:22', '我跟领导反映一下', '什么时候退'],
        timeRange: { startMs: 0, endMs: 0 },
        frameIndex: 0,
        frameRef: '',
        keepEvidenceLines
    });
    it('参数缺省：时间条按噪声丢弃（两侧现都显式传 true）', () => {
        const { messages } = mergeFrameMessages(input(false));
        assert.deepEqual(messages.map((message) => message.text), ['我跟领导反映一下', '什么时候退']);
        assert.equal(messages.some((message) => message.type === 'time'), false);
    });
    it('开启：时间条单独成条 type=time，不与被相邻正文粘连、也不算未归属', () => {
        const { messages, stats } = mergeFrameMessages(input(true));
        assert.deepEqual(messages.map((message) => message.text), ['11:22', '我跟领导反映一下', '什么时候退']);
        assert.equal(messages[0].type, 'time');
        // 属于系统插入的居中文字，不是任一方说的话：投影后渲染 `[系统] 11:22`。
        // 留 null 会投影成无前缀的裸文本，台账上跟普通消息长得一样。
        assert.equal(messages[0].speaker, 'system');
        assert.equal(messages[0].needsReview, undefined);
        assert.equal(messages[0].source, 'ocr');
        // 只有真正对不上的那条才算未归属
        assert.equal(messages[2].needsReview, true);
        assert.equal(stats.orphanMessages, 1);
    });
});
describe('dedupeAcrossFrames · 跨帧对位口径（宁可多留重复，不可切掉正文）', () => {
    const message = (text, frameIndex, overrides = {}) => ({
        speaker: 'system',
        type: 'text',
        text,
        timeRange: { startMs: frameIndex * 500, endMs: frameIndex * 500 + 500 },
        frameIndex,
        frameRef: `#${String(frameIndex + 1).padStart(4, '0')}`,
        source: 'ocr+vlm',
        ...overrides
    });
    /** 同一段对话滚动几帧：每帧是一组消息 */
    const frames = (...groups) => groups.map((messages, index) => ({
        timeRange: { startMs: index * 500, endMs: index * 500 + 500 },
        messages
    }));
    it('防回归：相邻时间条 10:49 / 10:52 / 10:58 各自保留（不得互相当成重复吞掉）', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message('2023/11/10 上午 10:49', 0)], [message('2023/11/10 上午 10:52', 1)], [message('2023/11/10 上午 10:58', 2)]));
        assert.deepEqual(messages.map((item) => item.text), ['2023/11/10 上午 10:49', '2023/11/10 上午 10:52', '2023/11/10 上午 10:58']);
        assert.equal(stats.merged, 0);
    });
    it('同一条时间条跨屏重复（只差空白）合并成一条，区间取并集', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message('2023/11/10上午10:52', 3)], [message('2023/11/10 上午 10:52', 4)]));
        assert.equal(messages.length, 1);
        assert.equal(stats.merged, 1);
        assert.deepEqual(messages[0].timeRange, { startMs: 1500, endMs: 2500 });
    });
    it('仅差一字的消息不合并（宁重复，不把不同内容并成一条）', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message('合同方便的时候回传一下', 5)], [message('合同方便的时候同传一下', 6)]));
        assert.equal(messages.length, 2);
        assert.equal(stats.merged, 0);
    });
    it('边界：文字为 null 的消息不做比对，原样保留并计入无字条目', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message(null, 7, { type: 'image' })], [message(null, 8, { type: 'image' })]));
        assert.equal(messages.length, 2);
        assert.equal(stats.merged, 0);
        assert.equal(stats.skippedTextless, 2);
    });
    it('边界：归一后为空的纯标点行不构成身份，不同标点行各自保留', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message('……', 11)], [message('——', 12)]));
        assert.equal(messages.length, 2);
        assert.equal(stats.merged, 0);
    });
    it('零对齐不把「整帧都是图片」当成画面跳转（否则 warn 会误指）', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message(null, 13, { type: 'image' }), message(null, 13, { type: 'image' })], [message(null, 14, { type: 'image' }), message(null, 14, { type: 'image' })]));
        assert.equal(messages.length, 4);
        assert.equal(stats.zeroAlignFrames, 0);
    });
    it('防回归：同一屏里重复的短回复（好的）各自保留，后面的时间条不会孤悬', () => {
        // 真实录屏：2023/11/11 上午 09:35 之后对方又回了一条「好的」，
        // 与前面 11/10 10:58 那条同名同侧。曾被当成「同一条消息跨屏重复」吞掉，
        // 结果 09:35 时间条下面空着、后一条时间条直接接上。
        const screen = [
            message('发到群里，韩厂在群里', 69, { speaker: 'self' }),
            message('好的', 69, { speaker: 'counterpart' }),
            message('2023/11/11 上午 08:52', 69, { type: 'time' }),
            message('你好，袁经理。合同方便的时候回传一下，谢谢', 69, { speaker: 'counterpart' }),
            message('2023/11/11 上午 09:19', 69, { type: 'time' }),
            message('领导在审核，这两天回传', 69, { speaker: 'self' }),
            message('2023/11/11 上午 09:35', 69, { type: 'time' }),
            message('好的', 69, { speaker: 'counterpart' }),
            message('2023/11/15 下午 12:57', 69, { type: 'time' })
        ];
        const { messages } = dedupeAcrossFrames(frames(screen, screen.map((m) => ({ ...m, frameIndex: 70 }))));
        assert.deepEqual(messages.map((item) => item.text), [
            '发到群里，韩厂在群里',
            '好的',
            '2023/11/11 上午 08:52',
            '你好，袁经理。合同方便的时候回传一下，谢谢',
            '2023/11/11 上午 09:19',
            '领导在审核，这两天回传',
            '2023/11/11 上午 09:35',
            '好的',
            '2023/11/15 下午 12:57'
        ]);
    });
    it('方向确定且不同的同文消息不合并（两边各说一遍是两条）', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message('好的', 9, { speaker: 'self' })], [message('好的', 10, { speaker: 'counterpart' })]));
        assert.equal(messages.length, 2);
        assert.equal(stats.merged, 0);
    });
    it('顺序对不上就按新消息留：画面跳转记一次零对齐（多重复可以，丢不行）', () => {
        const { messages, stats } = dedupeAcrossFrames(frames([message('好的', 20, { speaker: 'counterpart' }), message('收到', 20, { speaker: 'self' })], [
            message('合同请查收', 21, { speaker: 'self' }),
            message('今天付款', 21, { speaker: 'counterpart' })
        ]));
        assert.equal(messages.length, 4);
        assert.equal(stats.zeroAlignFrames, 1);
    });
    /** 固定种子的 mulberry32：线性同余的 `state * 1103515245` 超过 2^53，低位被浮点舍入吃掉，
     *  实测会让会话长度只剩偶数、方向几乎恒为 null，把 speaker 分支整个测不到 */
    const makeRandom = (seed) => {
        let state = seed >>> 0;
        return (max) => {
            state = (state + 0x6d2b79f5) >>> 0;
            let t = state;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max) | 0;
        };
    };
    /** 每种文本出现几次（归一后比对；空键不构成身份，不计） */
    const countsByKey = (items) => {
        const counts = new Map();
        for (const item of items) {
            const key = item.text === null ? null : normalizeForMatch(item.text);
            if (!key)
                continue;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return counts;
    };
    it('不变量：任取一串滚动帧，帧里看到的每条有字消息都能在输出里找到对应的一条', () => {
        const random = makeRandom(20261119);
        const pool = [
            '好的',
            '收到',
            '好的',
            '2023/11/11 上午 09:35',
            '2023/11/11 上午 09:19',
            '收到谢谢',
            '合同方便的时候回传一下',
            '……',
            '1'
        ];
        const speakers = [null, 'self', 'counterpart', 'system'];
        let totalMerged = 0;
        for (let round = 0; round < 200; round += 1) {
            const length = 6 + random(18);
            const conversation = Array.from({ length }, () => ({
                text: pool[random(pool.length)],
                speaker: speakers[random(speakers.length)]
            }));
            // 每帧是会话里的一个滚动窗口；偶尔整条漏读，模拟 OCR/VLM 掉字
            const screenFrames = [];
            let start = 0;
            for (let frameNo = 0; frameNo < 8 && start < conversation.length; frameNo += 1) {
                const size = 3 + random(6);
                screenFrames.push(conversation
                    .slice(start, start + size)
                    .filter(() => random(10) > 0)
                    .map((item) => message(item.text, frameNo, {
                    speaker: item.speaker,
                    timeRange: { startMs: frameNo * 500, endMs: frameNo * 500 + 500 }
                })));
                start += 1 + random(3);
            }
            const { messages, stats } = dedupeAcrossFrames(frames(...screenFrames));
            totalMerged += stats.merged;
            const outputCounts = countsByKey(messages);
            screenFrames.forEach((frameItems, frameIndex) => {
                for (const [key, need] of countsByKey(frameItems)) {
                    const got = outputCounts.get(key) ?? 0;
                    assert.ok(got >= need, `第 ${round} 轮第 ${frameIndex} 帧丢了「${key}」：帧里 ${need} 条，输出只剩 ${got} 条`);
                }
            });
        }
        // 一条都没并过 = 要么帧从不重叠，要么对位判据失效（那个方向的错更难发现）
        assert.ok(totalMerged > 0, '200 轮里一次去重都没发生');
    });
});
