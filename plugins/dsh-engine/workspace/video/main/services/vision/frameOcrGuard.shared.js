/**
 * 清晰度守卫（防编造第一道闸，DOC_LOWRES）：OCR 行均置信度低于定标阈值 → 糊帧。
 * V0 定标（probe-doc-scene/eval-report.md §7）：hd/rs480/chat-adv 最低 0.824 全放行，
 * rs220 全组 ≤0.749 全拦截，0.75 两侧空档干净。糊帧喂 VLM 会整表编造
 * （rs220/l3 实证 26/26 单元格虚构），必须在调用前拦截，上层直接走纯文字流。
 * 无有效 OCR 行（零行或全空文本）同样视为糊帧：没有可信文字来源；
 * 引擎未回传行分组（无 positionedLines）不拦，退回无坐标口径。
 */
export const FRAME_OCR_GUARD_THRESHOLD = 0.75;
/**
 * 守卫口径版本（参与断点续跑缓存的 `vlmFingerprint`）。
 * 阈值或判定写法一变，哪些帧该拦就会变，旧缓存里的结构化段必须重判；
 * 改这两处任何一处都要 +1。
 */
export const FRAME_OCR_GUARD_VERSION = 1;
export function isFrameBelowOcrConfidence(positionedLines) {
    if (!positionedLines)
        return false;
    const confs = [];
    for (const line of positionedLines) {
        if (line.text.trim().length > 0)
            confs.push(line.confidence);
    }
    if (confs.length === 0)
        return true;
    return confs.reduce((s, c) => s + c, 0) / confs.length < FRAME_OCR_GUARD_THRESHOLD;
}
