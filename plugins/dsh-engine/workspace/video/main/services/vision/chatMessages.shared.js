/**
 * 消息级产物（架构裁定：真相单位从「行」改为「消息」）。
 * 见 `app/docs/specs/vlm-chat-screenshot-parsing.md` 第 9 节。
 *
 * 职责切分：
 * - VLM 只供结构（sceneType / avatar / align / bubble / type）与对齐锚点文字；
 * - OCR 只供字，不参与方向判定；
 * - 本地：视觉事实 → speaker；VLM 文字 → OCR 行（顺序单调对齐）。
 *
 * 硬边界：VLM 的文字一个字节都不进产物。对不上就留 null + needsReview，
 * 不用模型的话顶替——低清下它给的是语法通顺、与原文无关的句子。
 */
/**
 * 说话人 → 几何方向（图片侧前缀的唯一字源）。
 * 视觉事实只有「头像在哪侧 / 气泡贴哪边」，换成方向才是可以写进正文的事实。
 */
export const CHAT_SPEAKER_DIRECTION = {
    counterpart: 'left',
    self: 'right',
    system: 'center'
};
// ==================== 判据常量 ====================
/**
 * 整行纯时间/日期的形态（`isNoiseLine` 的前两条）。
 *
 * 单列一份是因为同一形态在两侧属性不同：视频里时间条是滚动产生的重复噪声，
 * 单张截图里它只出现一次、是消息时间的唯一凭证。丢还是留交给调用方的
 * `keepEvidenceLines` 决定，`isNoiseLine` 判据本身不动（否则会连带改掉视频台账）。
 */
const TIME_EVIDENCE_PATTERNS = [
    // 整行纯时间：14:08、下午 1:22、{14:08}（OCR 括号污染）
    /^[{（([]?\s*(?:[上中下]午|晚上|凌晨)?\s*\d{1,2}:\d{2}(?::\d{2})?\s*[}\]）)]?$/u,
    // 整行日期（可带问候语与时间）：2026/11/17、2026年11月17日、2024年5月7日 下午 01:22
    /^[{（([]?\s*\d{4}\s*[/\-年]\s*\d{1,2}(?:\s*[/\-月]\s*\d{1,2}\s*日?)?\s*(?:[上中下]午|晚上|凌晨)?\s*(?:\d{1,2}:\d{2}(?::\d{2})?)?\s*[}\]）)]?$/u,
    /**
     * 整行「无年份月日 + 时分」：`9月22日09:11`、`10月23日 14:58`。
     *
     * 低清素材整片都是这个形态（220×480 素材 18 条时间条里 17 条无年份）——
     * 上一条要求四位年份，不认它就等于整条时间线失效（实测只认 1/18）。
     *
     * 必须带时分：只认「9月22日」会把单独成行的日期正文吞成时间条。
     * 时分前的问候语可选（`9月22日下午 1:22`），与上一条口径一致。
     */
    /^[{（([]?\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*(?:[上中下]午|晚上|凌晨)?\s*\d{1,2}:\d{2}(?::\d{2})?\s*[}\]）)]?$/u
];
/**
 * 界面行（时间条/输入栏）：沿用 G7 的文本正则，不用几何。
 * 必须整行锚定：子串匹配会把「明天下午三点见面」「2024年5月7日，原告向被告转账」
 * 这类正常正文整行误删（不丢字红线）。只滤「整行就是时间条/日期」的形态。
 */
const NOISE_PATTERNS = [
    ...TIME_EVIDENCE_PATTERNS,
    /^[^\u4e00-\u9fa5a-zA-Z0-9]+$/u // 纯符号
];
/** 归一化时剥掉的首尾标点与空白 */
const EDGE_PUNCT = /^[\s.。，,、；;：:！!？?…·—\-()（）[\]【】"'']+|[\s.。，,、；;：:！!？?…·—\-()（）[\]【】"'']+$/gu;
/**
 * 跨帧对位的窗口（消息条数）：取已产出序列尾部这么长，与当前帧的消息列表做保序对齐。
 *
 * 判据是「文本归一后相等 + 顺序对得上」，不是只看文本相等。录屏里同一句话
 * （好的 / 收到 / 时间条）在一次会话里会重复出现，只看文本会把后一句并进前一句——
 * 前后两条时间条之间那条回复就此消失，台账上只剩时间条相邻，肉眼几乎发现不了。
 * 顺序对不上就按新消息留着：多一行重复看得见，少一句正文看不见。
 */
const DEDUPE_LOOKBACK = 24;
const CHAT_MESSAGE_TYPES = new Set([
    'text',
    'image',
    'file',
    'voice',
    'video',
    'transfer',
    'card',
    'sticker',
    'time',
    'system'
]);
// ==================== 纯函数 ====================
export function isNoiseLine(text) {
    const t = text.trim();
    if (!t)
        return true;
    return NOISE_PATTERNS.some((re) => re.test(t));
}
/**
 * 证据行判据：整行就是时间或日期。
 *
 * 只回答「是不是时间形态」，要不要保留由调用方按 `keepEvidenceLines` 决定；
 * 子串匹配一律不算（「14:08 开庭」是正文），与 `isNoiseLine` 同一锚定纪律。
 */
export function isTimeEvidenceLine(text) {
    const t = text.trim();
    if (!t)
        return false;
    return TIME_EVIDENCE_PATTERNS.some((re) => re.test(t));
}
/** 去空白 + 去首尾标点：只用于比较，不用于展示 */
export function normalizeForMatch(text) {
    return text.replace(/\s+/gu, '').replace(EDGE_PUNCT, '');
}
/**
 * 视觉事实 → 说话人。顺序固定 avatar → align → bubble → null：
 * 白色宽卡片（文件、转发记录）贴边没有区分度，但头像永远在发出方那一侧。
 */
export function resolveSpeaker(m) {
    if (m.avatar === 'left')
        return 'counterpart';
    if (m.avatar === 'right')
        return 'self';
    if (m.align === 'left')
        return 'counterpart';
    if (m.align === 'right')
        return 'self';
    if (m.align === 'center')
        return 'system';
    if (m.bubble === 'green')
        return 'self';
    if (m.bubble === 'white')
        return 'counterpart';
    return null;
}
function normalizeType(type) {
    const t = (type ?? '').trim().toLowerCase();
    return CHAT_MESSAGE_TYPES.has(t) ? t : 'unknown';
}
/** 视觉换行不是语义换行：中文直接拼，两侧都是 ASCII 字母数字才补空格（文档块对齐共用） */
export function joinLineTexts(parts) {
    let out = '';
    for (const part of parts) {
        if (!out) {
            out = part;
            continue;
        }
        const needSpace = /[A-Za-z0-9]$/u.test(out) && /^[A-Za-z0-9]/u.test(part);
        out += needSpace ? ` ${part}` : part;
    }
    return out;
}
/**
 * 单帧双读合并：把每条消息对齐到它在图像里覆盖的 OCR 行。
 *
 * 对齐以消息为单位、按顺序单调（不做全局最近匹配——那是当年 18.8% 错判的机制）。
 * 未归属的 OCR 行兜底成 `unknown` 消息：律师台账少一句可能少一个自认，
 * 丢字比丢方向严重。
 */
function makeFrameMsg(input, fields) {
    return {
        ...fields,
        timeRange: { ...input.timeRange },
        frameIndex: input.frameIndex,
        frameRef: input.frameRef
    };
}
function claimAnchorLines(lines, consumed, cursor, anchor) {
    let first = -1;
    for (let i = cursor; i < lines.length; i += 1) {
        const line = normalizeForMatch(lines[i]);
        if (line && anchor.includes(line)) {
            first = i;
            break;
        }
    }
    if (first < 0)
        return null;
    const hit = [];
    for (let i = first; i < lines.length; i += 1) {
        const line = normalizeForMatch(lines[i]);
        if (!line || !anchor.includes(line))
            break;
        // 单字符行（「合」「1」）只在紧跟上一命中行时接受，否则乱匹配
        if (line.length === 1 && !consumed[i - 1])
            break;
        consumed[i] = true;
        hit.push(lines[i]);
    }
    return hit.length > 0 ? { first, hit } : null;
}
function alignVlmMessages(input, lines, consumed, stats) {
    const slots = [];
    let cursor = 0;
    let lastAt = -0.5;
    input.vlmMessages.forEach((vm, order) => {
        const make = (text, needsReview = false) => makeFrameMsg(input, {
            speaker: resolveSpeaker(vm),
            type: normalizeType(vm.type),
            text,
            source: text === null ? 'ocr' : 'ocr+vlm',
            ...(needsReview ? { needsReview: true } : {})
        });
        const anchor = vm.text ? normalizeForMatch(vm.text) : '';
        if (!anchor) {
            lastAt += 0.5;
            slots.push({ at: lastAt, order, message: make(null) });
            return;
        }
        stats.textMessages += 1;
        const claimed = claimAnchorLines(lines, consumed, cursor, anchor);
        if (!claimed) {
            stats.unmatchedMessages += 1;
            lastAt += 0.5;
            slots.push({ at: lastAt, order, message: make(null, true) });
            return;
        }
        stats.matchedLines += claimed.hit.length;
        cursor = claimed.first + claimed.hit.length;
        lastAt = claimed.first;
        slots.push({ at: claimed.first, order, message: make(joinLineTexts(claimed.hit)) });
    });
    return slots;
}
function appendUnclaimedSlots(input, lines, consumed, slots, stats) {
    const keepEvidence = input.keepEvidenceLines === true;
    let runStart = -1;
    const flushRun = (end) => {
        if (runStart < 0)
            return;
        stats.orphanMessages += 1;
        slots.push({
            at: runStart,
            order: Number.MAX_SAFE_INTEGER - runStart,
            message: makeFrameMsg(input, {
                speaker: null,
                type: 'unknown',
                text: joinLineTexts(lines.slice(runStart, end)),
                source: 'ocr',
                needsReview: true
            })
        });
        runStart = -1;
    };
    for (let i = 0; i < lines.length; i += 1) {
        if (consumed[i]) {
            flushRun(i);
            continue;
        }
        if (keepEvidence && isTimeEvidenceLine(lines[i])) {
            flushRun(i);
            slots.push({
                at: i,
                order: Number.MAX_SAFE_INTEGER - i,
                message: makeFrameMsg(input, { speaker: 'system', type: 'time', text: lines[i].trim(), source: 'ocr' })
            });
            continue;
        }
        if (isNoiseLine(lines[i])) {
            flushRun(i);
            continue;
        }
        if (runStart < 0)
            runStart = i;
    }
    flushRun(lines.length);
}
export function mergeFrameMessages(input) {
    const stats = { totalLines: 0, matchedLines: 0, orphanMessages: 0, textMessages: 0, unmatchedMessages: 0 };
    const lines = input.ocrLineTexts.filter((text) => text.trim().length > 0);
    stats.totalLines = lines.length;
    if (lines.length === 0)
        return { messages: [], stats };
    const consumed = new Array(lines.length).fill(false);
    const slots = alignVlmMessages(input, lines, consumed, stats);
    appendUnclaimedSlots(input, lines, consumed, slots, stats);
    slots.sort((a, b) => (a.at === b.at ? a.order - b.order : a.at - b.at));
    return { messages: slots.map((slot) => slot.message), stats };
}
/**
 * VLM 未参与时的退化路径（模型未启用/未被判定支持图片输入）：
 * 每个非界面行一条消息，speaker 留 null。文字仍然完整，只是没有方向。
 */
export function buildTextOnlyMessages(ocrLineTexts, timeRange, frameIndex, frameRef, options = {}) {
    return ocrLineTexts
        .filter((text) => text.trim().length > 0 && (!isNoiseLine(text) || (options.keepEvidenceLines && isTimeEvidenceLine(text))))
        .map((text) => ({
        speaker: options.keepEvidenceLines && isTimeEvidenceLine(text) ? 'system' : null,
        type: options.keepEvidenceLines && isTimeEvidenceLine(text) ? 'time' : 'text',
        text,
        timeRange: { ...timeRange },
        frameIndex,
        frameRef,
        source: 'ocr'
    }));
}
/** 归一后的比对键：空串（整行纯标点/空白）不构成身份，不参与比对 */
function dedupeKey(item) {
    return item.text ? normalizeForMatch(item.text) || null : null;
}
function computeLcsAnchors(tail, items, tailKeys, itemKeys, guard) {
    const canJoin = (i, j) => {
        const key = tailKeys[i];
        if (key === null || key !== itemKeys[j])
            return false;
        const prev = tail[i];
        const next = items[j];
        if (prev.speaker != null && next.speaker != null && prev.speaker !== next.speaker)
            return false;
        return guard ? guard(prev, next) : true;
    };
    const n = tail.length;
    const m = items.length;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1)
            dp[i][j] = canJoin(i, j) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
    const anchors = [];
    for (let i = 0, j = 0; i < n && j < m;) {
        if (canJoin(i, j) && dp[i][j] === dp[i + 1][j + 1] + 1) {
            anchors.push({ tailIndex: i++, itemIndex: j++ });
        }
        else if (dp[i + 1][j] >= dp[i][j + 1]) {
            i += 1;
        }
        else {
            j += 1;
        }
    }
    return anchors;
}
function applyFrameAnchors(out, tail, items, itemKeys, anchors, stats) {
    const joined = new Array(items.length).fill(false);
    for (const anchor of anchors) {
        const target = tail[anchor.tailIndex];
        const incoming = items[anchor.itemIndex];
        target.timeRange = {
            startMs: Math.min(target.timeRange.startMs, incoming.timeRange.startMs),
            endMs: Math.max(target.timeRange.endMs, incoming.timeRange.endMs)
        };
        if (target.speaker == null && incoming.speaker != null)
            target.speaker = incoming.speaker;
        joined[anchor.itemIndex] = true;
        stats.merged += 1;
    }
    for (let k = 0; k < items.length; k += 1) {
        if (!joined[k])
            out.push(items[k]);
    }
    const comparable = itemKeys.filter((key) => key !== null).length;
    if (tail.length > 0 && comparable >= 2 && anchors.length === 0)
        stats.zeroAlignFrames += 1;
}
/**
 * 跨帧去重（消息级）：身份 = 归一文本相等 + 保序对齐（LCS）+ 方向不冲突（+ guard 结构兼容）。
 */
export function dedupeAcrossFrames(frames, options = {}) {
    const windowSize = options.lookback ?? DEDUPE_LOOKBACK;
    const guard = options.guard;
    const out = [];
    const stats = { merged: 0, skippedTextless: 0, zeroAlignFrames: 0 };
    for (const frame of frames) {
        const items = frame.messages;
        for (const item of items) {
            if (!item.text)
                stats.skippedTextless += 1;
        }
        const tail = out.slice(Math.max(0, out.length - windowSize));
        const tailKeys = tail.map(dedupeKey);
        const itemKeys = items.map(dedupeKey);
        const anchors = computeLcsAnchors(tail, items, tailKeys, itemKeys, guard);
        applyFrameAnchors(out, tail, items, itemKeys, anchors, stats);
    }
    return { messages: out, stats };
}
