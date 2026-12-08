/**
 * 视频时间码解析 —— 渲染层「点分段/点引用 → 跳到原片第几秒」
 *
 * 视频材料进阅读后，正文行是这两种形态（`jobVideo.buildVideoContentBlocks`）：
 * - 画面文字：`[00:12:34] #0123 [对方] 画面上的那行字`（说话侧标记可缺省）
 * - 音轨说话：`[00:12:34–00:12:41] 说话人1：说的内容`
 *
 * 检索命中后交给渲染层的 `snippet` 就是正文前 200 字，所以「第一个时间码」
 * 就是这一段正文的起始时刻。解析不到就返回 null —— 语义是「只打开、不跳」，
 * 不是错误（老引用、手工文本材料都会走到这里）。
 *
 * 必须兼容两种长度：`formatTimecode`（档案正文）不足 1 小时输出 `mm:ss`，
 * 而索引正文统一用 `hh:mm:ss`。同一条链路两种都可能出现。
 */
/** 括注里的时间码起点：`[MM:SS]` / `[HH:MM:SS]`，区间取起点 */
const TIMECODE_IN_BRACKETS = /\[\s*(\d{1,2}:\d{2}(?::\d{2})?)/;
/** 画面行里紧跟时间码的帧号：`[00:00:31] #0063 文字` */
const FRAME_REF_AFTER_TIMECODE = /^\s*#(\d{1,5})/;
/**
 * 采样帧覆盖的时长（毫秒）。
 *
 * 拆解按每秒 2 帧抽（`videoDigest.shared.ts` 的 `VIDEO_SAMPLE_FPS`），
 * 那边直接由本常量推导 —— 两处口径必须一致，否则定位会整体差一屏。
 */
export const VIDEO_FRAME_SPAN_MS = 500;
function timecodeToMs(stamp) {
    const parts = stamp.split(':').map((part) => Number(part));
    if (parts.some((value) => !Number.isFinite(value)))
        return null;
    if (parts.length === 3) {
        const [h, m, s] = parts;
        if (m > 59 || s > 59)
            return null;
        return (h * 3600 + m * 60 + s) * 1000;
    }
    if (parts.length === 2) {
        const [m, s] = parts;
        if (s > 59)
            return null;
        return (m * 60 + s) * 1000;
    }
    return null;
}
/**
 * 取文本里第一个时间码的毫秒值；没有就返回 null（只打开、不跳）。
 * 只认方括号内的形态，避免把合同正文里的「12:34」当成时间码。
 */
export function parseFirstTimecodeMs(text) {
    if (!text)
        return null;
    const matched = TIMECODE_IN_BRACKETS.exec(text);
    if (!matched)
        return null;
    return timecodeToMs(matched[1]);
}
/**
 * 视频正文 → 播放器定位毫秒（点引用 / 点分段都该用这个，不要直接用时间码）。
 *
 * 正文时间码是「秒级向下取整」，而拆解每半秒取一帧、抽到的是该区间的末尾画面：
 * `[00:00:31] #0063` 那一屏往往要到 31.5 秒才稳定显示。只按整秒跳会落在上一屏
 * ——聊天录屏半秒就滚过一屏，看起来就是「跳错了」。所以这里把定位补到该帧的末尾。
 *
 * 画面行自带帧号（`#0063`），按帧号折算不受秒级取整影响；帧号与时间码对不上
 * 时（老数据 / 手工正文）仍信时间码。音轨行只有区间，退回时间码 + 半帧。
 */
export function parseVideoSeekMs(text) {
    if (!text)
        return null;
    const matched = TIMECODE_IN_BRACKETS.exec(text);
    if (!matched)
        return null;
    const timeMs = timecodeToMs(matched[1]);
    if (timeMs == null)
        return null;
    // 帧号只认与首个时间码同一行的那个，避免把正文后面别的 #编号 当帧号
    const restOfLine = text.slice(matched.index + matched[0].length).split('\n', 1)[0];
    const frame = FRAME_REF_AFTER_TIMECODE.exec(restOfLine);
    if (frame) {
        const frameIndex = Number(frame[1]) - 1;
        const frameMs = frameIndex * VIDEO_FRAME_SPAN_MS;
        // 帧号与时间码必须能对上，否则说明不是同一个口径的帧号
        if (Number.isFinite(frameIndex) && frameIndex >= 0 && Math.abs(frameMs - timeMs) < 1000) {
            return frameMs + VIDEO_FRAME_SPAN_MS;
        }
    }
    return timeMs + VIDEO_FRAME_SPAN_MS;
}
/**
 * 定位提示文案：不足 1 小时 `mm:ss`，超过 `hh:mm:ss`。
 *
 * 与主进程的 `formatTimecode` 同口径但刻意不共用一个函数：那个是「正文格式」，
 * 这个是「界面上的一句话」，改一个不该牵动另一个。
 */
export function formatTimecodeLabel(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    const pad = (value) => String(value).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
