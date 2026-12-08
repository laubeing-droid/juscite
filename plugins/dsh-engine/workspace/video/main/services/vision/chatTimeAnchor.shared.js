/**
 * 消息时间归属：时间条 → 它下面的消息。
 *
 * 微信的时间条不是一条「消息」，而是一个**下界宣告**：它插在一组消息之前，
 * 表示「以下消息不早于这时刻」。两条消息之间可能隔好几天，中间不会再插时间条。
 * 所以台账上只能当下界用：列头标「（晚于）」，单元格写时刻本身；写「X 发的」就是假的。
 *
 * 为什么单独一个文件、而不是进 `ChatMessage`：`afterTime` 可以由顺序推出来——
 * 时间条已经是 `ChatMessage[]` 里的一条（`keepEvidenceLines` 开启后），顺着
 * 扫一遍就能继承锚点。多存一份，就多一份可能与消息顺序不一致的真相。
 * 这条口径见 `探索微信聊天录屏处理技术/06-SPEC-接入生产.md` 3.3。
 *
 * 调用时机：**必须在 `dedupeAcrossFrames` 之后**。去重前消息顺序未定，
 * 算出来的锚点会指错对象。
 */
import { normalizeForMatch } from './chatMessages.shared.js';
/**
 * 从时间条文本里抠日期与精度。
 *
 * 中文年月日必须单独一条分支：只写 `\d{4}[/\-.]…` 的话，`2026年11月17日`
 * 会落到下面的「月日」分支被标成无年份——那是**错报精度**，不是漏报：
 * 台账会告诉用户「年份未拍到」，而年份明明就在那行字里。
 *
 * 对外导出：画面断点（`ledgerScreens.shared.ts`）也要按同一把尺给时间条分精度，
 * 不能自己复制一份正则——两处判据一旦漂移，「有一条时间条」在表里与画面里就会
 * 说成不同的话。
 */
export function timeAnchorOf(text) {
    /**
     * `truncated` 必须用「只去空白」的版本判定。`normalizeForMatch` 的 `EDGE_PUNCT`
     * 会把尾部冒号当标点剥掉，而那个冒号正是「分钟被截断」的唯一痕迹
     * （实测 `2023/11/2 下午02:`）——用归一化后的文本判定，这个信号永远为 false。
     */
    const compact = text.replace(/\s+/gu, '');
    const t = normalizeForMatch(text);
    const fullDate = /\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}|\d{4}年\d{1,2}月\d{1,2}日/.test(t);
    const monthDay = /\d{1,2}月\d{1,2}日/.test(t);
    const truncated = /\d{1,2}:$/.test(compact);
    const precision = fullDate ? 'date' : monthDay ? 'monthDay' : 'none';
    return { label: t, precision, truncated };
}
/**
 * 时间条的先后（只用来查倒序，不参与展示）。
 *
 * 只比到「日」：同一小时内来回滚也是倒序，但那不影响「这一天」的归属，
 * 报出来只会淹没真正跨天的错位。拿不到年月日就返回 null，宁可漏检不误报。
 */
function anchorOrdinal(anchor) {
    const full = /(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})/.exec(anchor.label) ??
        /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(anchor.label);
    if (full)
        return Number(full[1]) * 10000 + Number(full[2]) * 100 + Number(full[3]);
    const md = /(\d{1,2})月(\d{1,2})日/.exec(anchor.label);
    if (md)
        return Number(md[1]) * 100 + Number(md[2]);
    return null;
}
/**
 * 顺扫一遍消息，把时间条作为锚点发给它后面的消息。
 *
 * 同时查两件事：
 * 1. **空窗**：微信不会显示一个后面没有消息的时间条。两个时间条紧挨着
 *    （中间零条正文）说明中间那段几乎必然被漏采——滚太快、气泡颜色太淡。
 *    它比少一条消息严重：产物看上去是连着的，实际中间断了一整段对话。
 * 2. **倒序**：消息按「首次出现在屏幕上」排序，用户往回翻历史时较早的消息
 *    会排在较晚的后面。这个不能自动修（消息本身没有独立日期），只能报出来。
 *
 * 尾部空窗**不报**：最后一个时间条后面空着，要给出区间右端就得知道视频总时长，
 * 而这一层的输入只有消息列表。硬造一个右端会撒谎，留给未来的调用方补。
 */
export function deriveChatTimeAnchors(messages) {
    const anchors = new Array(messages.length).fill(null);
    const emptyAnchors = [];
    const ordinals = [];
    /** 当前锚点 + 它的时空坐标（空窗要给缺口层一个区间，光有标签不够） */
    let current = null;
    /** 当前锚点下面是否已经出现过正文；只被下一条时间条用来判空窗 */
    let anchorHasMessage = false;
    messages.forEach((message, index) => {
        if (message.type === 'time') {
            const next = timeAnchorOf(message.text ?? '');
            if (current !== null && !anchorHasMessage) {
                emptyAnchors.push({
                    label: current.anchor.label,
                    endLabel: next.label,
                    startMs: current.startMs,
                    endMs: message.timeRange.startMs,
                    frameIndex: message.frameIndex,
                    sameFrame: message.timeRange.startMs <= current.startMs
                });
            }
            current = {
                anchor: next,
                startMs: message.timeRange.startMs,
                frameIndex: message.frameIndex
            };
            anchorHasMessage = false;
            // 时间条自身的时间就是它自己，不需要下界
            anchors[index] = null;
            const ord = anchorOrdinal(current.anchor);
            if (ord !== null) {
                ordinals.push({
                    label: current.anchor.label,
                    precision: current.anchor.precision,
                    ord
                });
            }
            return;
        }
        if (current !== null)
            anchorHasMessage = true;
        anchors[index] = current?.anchor ?? null;
    });
    const backtracks = [];
    for (let i = 1; i < ordinals.length; i += 1) {
        const prev = ordinals[i - 1];
        const cur = ordinals[i];
        /**
         * 跨精度档不比：`2023/11/1` 算成 20231101、`9月22日` 算成 922，两个数值
         * 不在同一坐标系里，硬比会凭空报出一条倒序。宁可漏检。
         */
        if (prev.precision !== cur.precision)
            continue;
        if (cur.ord < prev.ord)
            backtracks.push(`${prev.label} → ${cur.label}`);
    }
    return { anchors, emptyAnchors, backtracks };
}
/**
 * 时间条空窗 → 覆盖缺口。
 *
 * 归到 `blind_jump` 而不是新造一个码：六码是固定契约，全链路共用一份，
 * 各模块自造会让下游的文案、统计、优先级表全都要跟着改。语义上它也确实是
 * 「这一段的画面内容没进来」——只是证据来源不同：
 * - `detectBlindJumps`：相邻两屏的文字一条都对不上（画面跳了）
 * - 这里：两个时间点挨着，中间一条消息都没有（滚太快 / 气泡太淡，整段漏采）
 *
 * `sameFrame` 的区间退化交给 `mergeCoverageGaps` 的统一抬宽（MIN_GAP_MS），
 * 这一层不自己加 1 毫秒——否则同一个缺口在两处各抬一次，区间会漂。
 *
 * **说明里不写具体时刻**：合并层重叠区间时只保留先来那条的 `detail`，而区间本身
 * 是取并集。220p 实测 3 处空窗合并成 1 条 `[9500,12000]`，它来自第三处，但第一处的
 * 文案会被保留——写了时间点就是断言错报。区间由 `gap.startMs/endMs` 承担，
 * 文案只说「证据是什么」。
 */
export function emptyAnchorsToCoverageGaps(anchors) {
    return anchors.map((anchor) => ({
        startMs: anchor.startMs,
        endMs: anchor.endMs,
        reason: 'blind_jump',
        frameIndex: anchor.frameIndex,
        detail: '两个相邻的时间点之间一条消息都没有'
    }));
}
