/**
 * 视频拆解 · 帧采样（spec-录屏转聊天台账 CAP-2）
 *
 * 把抽出的 JPEG 帧降采样到 96px 宽取 RGBA 像素，供相邻帧 diff 用——与验证脚本
 * `.verify-screen-ocr/stable-frames.mjs` 完全同源（96px 采样宽）。
 * 依赖 @napi-rs/canvas（主进程既有原生依赖，PDF 渲染与 OCR 子进程已在用）。
 */
import { createCanvas, loadImage } from '../../../canvas.js';
import { FRAME_DIFF_SAMPLE_WIDTH, computeFrameDiffRatio } from './videoDigest.shared.js';
/**
 * 视觉签名边长（像素）。
 *
 * 64 而非 32：32 在 720×1594 实测数据上同屏对 NCC 只有 0.865~0.912、两张
 * 不同证照 0.809，两堆只差 0.055，任何阈值都贴着某一堆边缘；64 把同一屏
 * 抬到 0.909~0.998、不同证照压到 0.810，间隙拉开到 0.099。分辨率不能再低，
 * 也不需要再高：4096 个采样点已足够表达「整屏布局」，再高只会把视频压缩噪声
 * 当成差异。
 */
export const FRAME_SIGNATURE_SIZE = 64;
/** 单帧降采样为 RGBA 像素（宽固定 96，高按比例取整） */
export async function loadFramePixels(framePath, sampleWidth = FRAME_DIFF_SAMPLE_WIDTH) {
    const image = await loadImage(framePath);
    const width = sampleWidth;
    const height = Math.max(1, Math.round((image.height / image.width) * sampleWidth));
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    return { width, height, data };
}
/**
 * 逐帧降采样并计算「与前一帧」的变化占比。
 * 返回数组与帧数等长，diffs[0] 恒为 0（首帧无前驱，不参与分组判定）。
 */
export async function computeAdjacentDiffs(framePaths, options = {}) {
    const diffs = new Array(framePaths.length).fill(0);
    let previous = null;
    for (let i = 0; i < framePaths.length; i += 1) {
        if (options.signal?.aborted)
            break;
        const current = await loadFramePixels(framePaths[i]);
        diffs[i] = previous ? computeFrameDiffRatio(previous, current) : 0;
        previous = current;
        options.onProgress?.(i + 1, framePaths.length);
    }
    return diffs;
}
/**
 * 单帧整屏缩略为 `size × size` 灰度签名（0~255，按行优先展平）。
 *
 * 与 `loadFramePixels` 的分工：那是「相邻帧 diff」用的 96px 宽 RGBA（管切屏），
 * 这是「两屏是不是同一画面」用的整屏灰度（管去重）。缩略到整屏而不是局部，
 * 是为了不被状态栏时钟、光标闪烁这类小面积抖动带偏——人眼判「两张图是不是
 * 同一屏」看的也正是整屏布局，不是逐个像素。
 *
 * 灰度按 BT.601 亮度加权：字重、气泡底色、页面留白的变化对亮度的贡献与观感
 * 一致，换成 RGB 三通道再比只会放大压缩噪声。
 */
export async function loadFrameSignature(framePath, size = FRAME_SIGNATURE_SIZE) {
    const image = await loadImage(framePath);
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const signature = new Array(size * size);
    for (let i = 0; i < signature.length; i += 1) {
        const offset = i * 4;
        signature[i] = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    }
    return signature;
}
