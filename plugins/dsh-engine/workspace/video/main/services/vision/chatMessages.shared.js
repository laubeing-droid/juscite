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
export function mergeFrameMessages(input) {
    const stats = {
        totalLines: 0,
        matchedLines: 0,
        orphanMessages: 0,
        textMessages: 0,
        unmatchedMessages: 0
    };
    const lines = input.ocrLineTexts.filter((text) => text.trim().length > 0);
    stats.totalLines = lines.length;
    if (lines.length === 0)
        return { messages: [], stats };
    const consumed = new Array(lines.length).fill(false);
    const slots = [];
    let cursor = 0;
    /** 排序位游标：未锚定的消息落在前一条之后（首条落在第一行之前） */
    let lastAt = -0.5;
    input.vlmMessages.forEach((vm, order) => {
        const message = (text, needsReview = false) => ({
            speaker: resolveSpeaker(vm),
            type: normalizeType(vm.type),
            text,
            timeRange: { ...input.timeRange },
            frameIndex: input.frameIndex,
            frameRef: input.frameRef,
            source: text === null ? 'ocr' : 'ocr+vlm',
            ...(needsReview ? { needsReview: true } : {})
        });
        const anchor = vm.text ? normalizeForMatch(vm.text) : '';
        if (!anchor) {
            // 无字消息（图片/语音/文件）：只产出结构与时间码，不认领任何行
            lastAt += 0.5;
            slots.push({ at: lastAt, order, message: message(null) });
            return;
        }
        stats.textMessages += 1;
        // 1) 找该消息的第一条锚点行（从游标往后，顺序单调）
        let first = -1;
        for (let i = cursor; i < lines.length; i += 1) {
            const line = normalizeForMatch(lines[i]);
            if (line && anchor.includes(line)) {
                first = i;
                break;
            }
        }
        if (first < 0) {
            // 对不上就是 null，不用 VLM 的字顶替
            stats.unmatchedMessages += 1;
            lastAt += 0.5;
            slots.push({ at: lastAt, order, message: message(null, true) });
            return;
        }
        // 2) 连续认领：遇到第一条不匹配或单字符孤行即停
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
        if (hit.length === 0) {
            // 首条就撞上单字符守卫：与完全对不上同等处理，不留空文本
            stats.unmatchedMessages += 1;
            lastAt += 0.5;
            slots.push({ at: lastAt, order, message: message(null, true) });
            return;
        }
        stats.matchedLines += hit.length;
        cursor = first + hit.length;
        lastAt = first;
        slots.push({ at: first, order, message: message(joinLineTexts(hit), false) });
    });
    // 3) 未归属行兜底：连续未认领的非界面行合成一条 unknown。
    //    排序位取其首行，插回阅读顺序；不丢字比丢方向重要。
    //    证据行（`keepEvidenceLines`，默认关闭）单独成条：时间条要与正文分开，
    //    粘进上下一行就再也分不出「这句是什么时候说的」。
    const orphans = [];
    const evidence = [];
    const keepEvidence = input.keepEvidenceLines === true;
    let runStart = -1;
    /** 结束当前未归属段：任何「不该并进这一条」的行都先把段收尾 */
    const flushRun = (end) => {
        if (runStart < 0)
            return;
        orphans.push({ at: runStart, parts: lines.slice(runStart, end) });
        runStart = -1;
    };
    for (let i = 0; i < lines.length; i += 1) {
        if (consumed[i]) {
            flushRun(i);
            continue;
        }
        if (keepEvidence && isTimeEvidenceLine(lines[i])) {
            flushRun(i);
            evidence.push({ at: i, text: lines[i].trim() });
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
    for (const item of evidence) {
        // 时间条不是「结构不可信」：它是证据，单独成条即可，不标 needsReview
        slots.push({
            at: item.at,
            order: Number.MAX_SAFE_INTEGER - item.at,
            message: {
                /**
                 * 时间条是微信插的居中分隔文字，不是任何一方说的话。
                 *
                 * 归为 system 而不是 null：`ChatLineSide` 的既定口径就是「系统提示
                 * （时间条等）居中」，投影后会渲染成 `[系统] 14:30`；留 null 则投影出
                 * 无前缀的裸文本，台账上跟一条普通消息长得一样，又回到
                 * 「对方说：2023/11/1 下午01:42」那类误读（只是这次不写身份、更难发现）。
                 */
                speaker: 'system',
                type: 'time',
                text: item.text,
                timeRange: { ...input.timeRange },
                frameIndex: input.frameIndex,
                frameRef: input.frameRef,
                source: 'ocr'
            }
        });
    }
    for (const orphan of orphans) {
        stats.orphanMessages += 1;
        slots.push({
            at: orphan.at,
            order: Number.MAX_SAFE_INTEGER - orphan.at,
            message: {
                speaker: null,
                type: 'unknown',
                text: joinLineTexts(orphan.parts),
                timeRange: { ...input.timeRange },
                frameIndex: input.frameIndex,
                frameRef: input.frameRef,
                source: 'ocr',
                needsReview: true
            }
        });
    }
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
    if (!item.text)
        return null;
    return normalizeForMatch(item.text) || null;
}
/**
 * 跨帧去重（消息级）：同一段对话滚动 3~5 帧时，同一条消息会重复出现。
 *
 * 身份 = 归一后文本完全相等 + 顺序对得上 + 方向不冲突（+ guard 结构兼容）。
 * 顺序是身份的一部分：同一屏里上下两条「好的」是两条消息，滚动后再出现才是同一条。
 * 所以做法是把整帧消息列表与已产出序列尾部做保序对齐（LCS）：对齐上的并入，
 * 对不上的按帧内顺序追加——任何一处对不上都只会多留一行重复，不会少一句正文。
 *
 * 泛型下界 DedupeableMessage：文档行（DocLine + timeRange）复用同一套口径。
 * 文档侧一帧投的是该帧识别出的全部行（不止一行），所以保序对齐同样生效；
 * 但文档侧的零对齐对它自己无意义，视频侧只读聊天侧的计数。
 * guard 传结构兼容规则，缺省 = 聊天行为不变。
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
        /** 两条能不能算同一条：「未判定」不是一种身份，方向两边都确定且不同才算两条 */
        const canJoin = (i, j) => {
            const key = tailKeys[i];
            if (key === null || key !== itemKeys[j])
                return false;
            const prev = tail[i];
            const next = items[j];
            if (prev.speaker != null && next.speaker != null && prev.speaker !== next.speaker) {
                return false;
            }
            return guard ? guard(prev, next) : true;
        };
        // 保序对齐：dp[i][j] = tail[i..] 与 items[j..] 的最长公共子序列长度。
        // 保序正是关键——后出现的同名消息不能抢占前面已经对齐掉的位置。
        const n = tail.length;
        const m = items.length;
        const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
        for (let i = n - 1; i >= 0; i -= 1) {
            for (let j = m - 1; j >= 0; j -= 1) {
                dp[i][j] = canJoin(i, j) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
            }
        }
        // 回溯出锚点：只有「这一步确实落在最优对齐上」才配。
        // 见同文就配的贪心会把本该另起一条的消息吃掉，锚点必须是 dp 认的配对。
        const anchors = [];
        let i = 0;
        let j = 0;
        while (i < n && j < m) {
            if (canJoin(i, j) && dp[i][j] === dp[i + 1][j + 1] + 1) {
                anchors.push({ tailIndex: i, itemIndex: j });
                i += 1;
                j += 1;
                continue;
            }
            if (dp[i + 1][j] >= dp[i][j + 1])
                i += 1;
            else
                j += 1;
        }
        const joined = new Array(m).fill(false);
        for (const anchor of anchors) {
            // 时间区间并上：同一条消息在连续帧里出现，区间取并集。
            // 经下界类型引用原地写：泛型 M 的属性赋值 TS 不放行，运行时是同一个对象
            const target = tail[anchor.tailIndex];
            const incoming = items[anchor.itemIndex];
            target.timeRange = {
                startMs: Math.min(target.timeRange.startMs, incoming.timeRange.startMs),
                endMs: Math.max(target.timeRange.endMs, incoming.timeRange.endMs)
            };
            // 已知方向优先：先出现的那条没有方向时，后来的补上
            if (target.speaker == null && incoming.speaker != null)
                target.speaker = incoming.speaker;
            joined[anchor.itemIndex] = true;
            stats.merged += 1;
        }
        // 没对齐上的一律留着，按帧内顺序追加。
        // 注意得遍历整帧：LCS 会跳过中间某条去配后面的，只接最后一锚之后的会把跳过的那条弄丢。
        // 不往中间插：投影层会按 timeMs 重排，插进去的位置立刻被抹掉，反而让已产出序列
        // 与时间序脱钩，后面帧的对位窗口跟着变脏（多出本可避免的重复）。
        for (let k = 0; k < m; k += 1) {
            if (!joined[k])
                out.push(items[k]);
        }
        // 零对齐只统计「真有可比对文本」的帧：整帧图片/语音或纯标点不算漂移，否则 warn 会误指画面跳转
        const comparable = itemKeys.filter((key) => key !== null).length;
        if (n > 0 && comparable >= 2 && anchors.length === 0)
            stats.zeroAlignFrames += 1;
    }
    return { messages: out, stats };
}
