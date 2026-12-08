import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
/**
 * 视频拆解 · 后端门面（spec-录屏转聊天台账 CAP-2）
 *
 * 对外只暴露这一层，按平台分派到具体实现：
 * - Windows / Linux → videoFfmpeg.ts（BtbN 的 LGPL ffmpeg 命令行）
 * - macOS           → videoMacNative.ts（AVFoundation 原生工具 macvideo）
 *
 * 为什么分两套后端：BtbN 的 LGPL 构建只覆盖 Windows/Linux；macOS 上唯一现成的 LGPL
 * 构建是为 RTMP 推流裁剪的极简版，缺 mjpeg 编码器与 wav/image2 封装器，抽帧抽音轨
 * 都会失败。AVFoundation 属系统框架，零第三方许可证、零分发体积成本。
 */
import { mediaBackend } from './videoBinary.js';
import { extractAudioWithFfmpeg, extractFramesWithFfmpeg, extractFrameAtWithFfmpeg, probeVideoWithFfmpeg } from './videoFfmpeg.js';
import { extractAudioWithMac, extractFramesWithMac, extractFrameWithMac, probeVideoWithMac } from './videoMacNative.js';
/**
 * 探测视频元信息（不解码整段）。
 * 两个后端都保证：无画面时抛出可直接展示给用户的错误；时长不可读时抛出损坏提示。
 */
export async function probeVideo(filePath, options = {}) {
    if (mediaBackend() === 'macvideo')
        return probeVideoWithMac(filePath, options);
    return probeVideoWithFfmpeg(filePath, options);
}
/**
 * 按固定 fps 抽帧到目录（JPEG，文件名 f_00001.jpg 递增）。
 *
 * @returns 按文件名升序的帧路径（帧序号 i 对应采样时刻 i/fps）
 */
export async function extractFramesToDir(params) {
    const checkpoint = join(params.outputDir, '..', 'frames-complete.json');
    if (existsSync(checkpoint)) {
        const frames = JSON.parse(readFileSync(checkpoint, 'utf8'));
        if (frames.length && frames.every(path => existsSync(path))) return frames;
    }
    const frames = mediaBackend() === 'macvideo' ? await extractFramesWithMac(params) : await extractFramesWithFfmpeg(params);
    writeFileSync(checkpoint + '.tmp', JSON.stringify(frames), { mode: 0o600 });
    renameSync(checkpoint + '.tmp', checkpoint);
    return frames;
}
/**
 * 抽取音轨为 16kHz 单声道 WAV（既有云端 ASR 白名单格式）。
 * 视频无音轨时返回 null（由调用方标「无音轨」，不空转）。
 */
export async function extractAudioTrack(params) {
    if (mediaBackend() === 'macvideo')
        return extractAudioWithMac(params);
    return extractAudioWithFfmpeg(params);
}
/**
 * 按时间码从原视频取一帧（5.2 预览 / 5.3 交付共用同一实现）。
 *
 * 只传 `maxWidth` 的是预览；交付一律不传，保持原尺寸（AD-24 规则 4、R-23）。
 */
export async function extractFrameAt(params) {
    if (mediaBackend() === 'macvideo')
        return extractFrameWithMac(params);
    return extractFrameAtWithFfmpeg(params);
}
export { mediaBackend, resetBinaryPathCache, resetFfmpegPathCache, resolveFfmpegPath, resolveMacVideoPath } from './videoBinary.js';
