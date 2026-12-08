/**
 * 消息时间归属测试（SPEC 3.3：时间条 → 它下面的消息）。
 *
 * 这一层不改 `ChatMessage` 契约：`afterTime` 由消息顺序推出来，存成与 messages
 * 等长的旁路数组。所以测试断言的是 `anchors[i]`，不是 message 上的字段。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveChatTimeAnchors, emptyAnchorsToCoverageGaps } from './chatTimeAnchor.shared.js';
/** 造一条消息；本层只读 `type`、`text`、`timeRange.startMs` 与 `frameIndex` */
function message(text, type = 'text', startMs = 0, frameIndex = 0) {
    return {
        speaker: type === 'time' ? 'system' : 'counterpart',
        type,
        text,
        timeRange: { startMs, endMs: startMs },
        frameIndex,
        frameRef: `#${String(frameIndex + 1).padStart(4, '0')}`,
        source: 'ocr'
    };
}
const time = (label, startMs = 0, frameIndex = 0) => message(label, 'time', startMs, frameIndex);
describe('deriveChatTimeAnchors · 锚点继承', () => {
    it('时间条下面的消息继承它；第一条时间条之前与时间条自身都没有下界', () => {
        const messages = [
            message('早上好'),
            time('2023/11/1 下午01:04'),
            message('合同看了吗'),
            message('看了')
        ];
        const { anchors } = deriveChatTimeAnchors(messages);
        assert.equal(anchors.length, messages.length);
        assert.equal(anchors[0], null); // 时间条之前：不编
        assert.equal(anchors[1], null); // 时间条自身：它的时间就是它自己
        assert.equal(anchors[2]?.label, '2023/11/1下午01:04'); // 归一化去掉了空格
        assert.equal(anchors[3]?.label, '2023/11/1下午01:04');
    });
    it('遇到新的时间条就换锚点，后面的消息跟着换', () => {
        const messages = [
            time('10月9日09:53'),
            message('在吗'),
            time('10月12日15:15'),
            message('资料发你了')
        ];
        const { anchors } = deriveChatTimeAnchors(messages);
        assert.equal(anchors[1]?.label, '10月9日09:53');
        assert.equal(anchors[3]?.label, '10月12日15:15');
        assert.notEqual(anchors[1]?.label, anchors[3]?.label);
    });
    it('没有时间条时全部为 null；空列表不炸', () => {
        assert.deepEqual(deriveChatTimeAnchors([message('a'), message('b')]).anchors, [null, null]);
        const empty = deriveChatTimeAnchors([]);
        assert.deepEqual(empty.anchors, []);
        assert.deepEqual(empty.emptyAnchors, []);
        assert.deepEqual(empty.backtracks, []);
    });
});
describe('deriveChatTimeAnchors · 精度三档', () => {
    it('完整年月日算 date，中文写法同样算', () => {
        // 中文年月日落在「月日」分支是本层最容易写错的一处：只写 `\d{4}[/\-.]`
        // 会把 `2026年11月17日` 标成「年份未拍到」，而年份就在那行字里。
        for (const label of ['2023/11/1下午01:04', '2026年11月17日', '2026年11月17日下午1:22']) {
            const { anchors } = deriveChatTimeAnchors([time(label), message('x')]);
            assert.equal(anchors[1]?.precision, 'date', label);
        }
    });
    it('只有月日算 monthDay，不替它补年份', () => {
        const { anchors } = deriveChatTimeAnchors([time('9月22日09:11'), message('x')]);
        assert.equal(anchors[1]?.precision, 'monthDay');
    });
    it('只有时分或相对日期算 none', () => {
        for (const label of ['14:08', '下午 1:22', '昨天 14:30', '星期三 14:30']) {
            const { anchors } = deriveChatTimeAnchors([time(label), message('x')]);
            assert.equal(anchors[1]?.precision, 'none', label);
        }
    });
    it('尾部冒号标 truncated：归一化会把冒号当标点剥掉，这个信号得单独取', () => {
        const { anchors } = deriveChatTimeAnchors([time('2023/11/2 下午02:'), message('x')]);
        assert.equal(anchors[1]?.truncated, true);
        // 完整时刻不能被误标
        const { anchors: ok } = deriveChatTimeAnchors([time('2023/11/2 下午02:34'), message('x')]);
        assert.equal(ok[1]?.truncated, false);
    });
});
describe('deriveChatTimeAnchors · 空窗（漏采嫌疑）', () => {
    it('两个时间条紧挨着（中间零消息）报一处空窗，并带上区间', () => {
        // 9.5s 与 12.0s 两条时间条之间一条消息都没有：缺口层要拿区间才能写账
        const messages = [
            time('10月9日09:53', 9_500, 19),
            time('10月12日15:15', 12_000, 24),
            message('在吗', 'text', 12_500, 25)
        ];
        const { emptyAnchors } = deriveChatTimeAnchors(messages);
        assert.deepEqual(emptyAnchors.map((anchor) => ({
            label: anchor.label,
            endLabel: anchor.endLabel,
            startMs: anchor.startMs,
            endMs: anchor.endMs,
            frameIndex: anchor.frameIndex
        })), [
            {
                label: '10月9日09:53',
                endLabel: '10月12日15:15',
                startMs: 9_500,
                endMs: 12_000,
                frameIndex: 24
            }
        ]);
        assert.equal(emptyAnchors[0].sameFrame, false);
    });
    it('同一帧内两条时间条：标 sameFrame，区间退化交给合并层抬宽', () => {
        const messages = [
            time('10月9日09:53', 9_500, 19),
            time('10月12日15:15', 9_500, 19),
            message('在吗', 'text', 9_500, 19)
        ];
        const { emptyAnchors } = deriveChatTimeAnchors(messages);
        assert.equal(emptyAnchors[0].sameFrame, true);
        assert.equal(emptyAnchors[0].startMs, emptyAnchors[0].endMs);
    });
    it('时间条下面有消息就不算空窗', () => {
        const messages = [time('10月9日09:53'), message('在吗'), time('10月12日15:15'), message('好')];
        assert.deepEqual(deriveChatTimeAnchors(messages).emptyAnchors, []);
    });
    it('最后一个时间条后面空着不报：缺视频总时长，不编区间右端', () => {
        const messages = [message('在吗'), time('10月9日09:53')];
        assert.deepEqual(deriveChatTimeAnchors(messages).emptyAnchors, []);
    });
    it('连续多个空窗各报一条（合并成区间是缺口层的事，不是本层）', () => {
        const messages = [
            time('10月9日09:53', 9_500),
            time('10月12日15:15', 9_600),
            time('10月13日18:53', 11_900),
            message('好', 'text', 12_000)
        ];
        assert.deepEqual(deriveChatTimeAnchors(messages).emptyAnchors.map((anchor) => anchor.label), ['10月9日09:53', '10月12日15:15']);
    });
});
describe('emptyAnchorsToCoverageGaps · 空窗 → 缺口', () => {
    it('归到 blind_jump，并带上区间与定位帧', () => {
        // 不新造第七个原因码：六码是固定契约，自造会让下游文案、统计、优先级表全跟着改。
        const { emptyAnchors } = deriveChatTimeAnchors([
            time('10月9日09:53', 9_500, 19),
            time('10月12日15:15', 12_000, 24)
        ]);
        const gaps = emptyAnchorsToCoverageGaps(emptyAnchors);
        assert.equal(gaps.length, 1);
        assert.deepEqual({ startMs: gaps[0].startMs, endMs: gaps[0].endMs, reason: gaps[0].reason, frameIndex: gaps[0].frameIndex }, { startMs: 9_500, endMs: 12_000, reason: 'blind_jump', frameIndex: 24 });
    });
    it('说明里不写具体时刻：合并后保留的可能不是这条的文案，写了就是错报', () => {
        // 220p 实测 3 处空窗 → 合并 1 条 [9500,12000]，区间来自第三处而 detail 来自第一处。
        // 区间本身由 gap.startMs/endMs 表达，文案再说一遍时间点就会和区间对不上。
        const { emptyAnchors } = deriveChatTimeAnchors([
            time('10月9日09:53', 9_500, 19),
            time('10月12日15:15', 12_000, 24)
        ]);
        const [gap] = emptyAnchorsToCoverageGaps(emptyAnchors);
        assert.doesNotMatch(gap.detail ?? '', /10月9日|10月12日|09:53|15:15/u);
    });
    it('同一帧的空窗不自己补毫秒：退化区间交给合并层统一抬宽', () => {
        // 这一层加 1ms、合并层再加 1ms，同一个缺口会被抬两次，区间跟着漂。
        const { emptyAnchors } = deriveChatTimeAnchors([
            time('10月9日09:53', 9_500, 19),
            time('10月12日15:15', 9_500, 19)
        ]);
        const [gap] = emptyAnchorsToCoverageGaps(emptyAnchors);
        assert.equal(gap.startMs, gap.endMs);
    });
    it('没有空窗就没有缺口', () => {
        assert.deepEqual(emptyAnchorsToCoverageGaps([]), []);
    });
});
describe('deriveChatTimeAnchors · 倒序（往回翻历史）', () => {
    it('同精度档往回走报一条', () => {
        const messages = [
            time('10月12日15:15'),
            message('a'),
            time('10月9日09:53'),
            message('b')
        ];
        assert.deepEqual(deriveChatTimeAnchors(messages).backtracks, [
            '10月12日15:15 → 10月9日09:53'
        ]);
    });
    it('跨精度档不比：两种写法算出的数值不在同一坐标系', () => {
        // `2023/11/1` → 20231101，`9月22日` → 922。硬比必然「倒序」，
        // 但那是坐标系不同，不是录屏往回翻了。
        const messages = [
            time('2023/11/1下午01:04'),
            message('a'),
            time('9月22日09:11'),
            message('b')
        ];
        assert.deepEqual(deriveChatTimeAnchors(messages).backtracks, []);
    });
    it('只有时分的时间条不参与倒序比较（拿不到日期）', () => {
        const messages = [time('14:08'), message('a'), time('09:35'), message('b')];
        assert.deepEqual(deriveChatTimeAnchors(messages).backtracks, []);
    });
    it('顺序正常时不报', () => {
        const messages = [
            time('9月7日21:10'),
            message('a'),
            time('9月22日09:11'),
            message('b')
        ];
        assert.deepEqual(deriveChatTimeAnchors(messages).backtracks, []);
    });
});
