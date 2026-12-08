/**
 * 送 VLM 前的降分辨率决策（纯内核，可 node --test 直测）。
 *
 * 只缩不放：原宽已 ≤ 目标宽时返回 null（不缩、不重编码，沿用原字节与原 MIME）。
 * 缩放本体在 frameVision.ts（@napi-rs/canvas，主进程既有原生依赖）；这里只算目标尺寸，
 * 把「缩不缩、缩到多少」这件可直测的事从原生依赖里剥出来。
 *
 * 宽度取值依据：probe-doc-scene/probe-resize.mjs A/B（宽 640 + 逐步减半插值：
 * 三条判停线全 PASS、表格零编造，image_tokens 省 ~64%）；560 宽出现户名真误读、
 * 480 宽已伤块对齐（rs480 组实证），均否决。缩放本体（减半链/high 插值/q90）
 * 在 frameVision.downscaleForVlm，与探针 canvas-halving 臂逐字同款。
 */
/**
 * 计算 VLM 副本的目标尺寸。
 * 返回 null 表示不缩（原宽达标 / 入参非法）；否则等比缩到 maxWidth 宽，高度四舍五入、至少 1px。
 */
export function resolveVlmResizeTarget(width, height, maxWidth) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        return null;
    if (!Number.isFinite(maxWidth) || maxWidth <= 0 || width <= maxWidth)
        return null;
    return { width: maxWidth, height: Math.max(1, Math.round((height * maxWidth) / width)) };
}
