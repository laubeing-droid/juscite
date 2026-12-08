/**
 * 视频拆解 · 二进制路径解析（spec-录屏转聊天台账 CAP-2）
 *
 * 两个平台各用一套后端：
 * - Windows / Linux：BtbN 的 **LGPL** 版 ffmpeg。由 scripts/fetch-ffmpeg.mjs 校验 SHA256 后
 *   落位到 resources/ffmpeg/<platform>-<arch>/。不用 ffmpeg-static 是因为它分发 GPL 构建
 *   （内置 libx264/libx265），而本项目只解码、不编码，LGPL 构建功能完全覆盖且不传染应用代码。
 * - macOS：native/macvideo（AVFoundation 实现）。BtbN 不发布 macOS 构建，唯一现成的 LGPL
 *   macOS 构建是 RTMP 推流精简版（缺 mjpeg 编码器与 wav/image2 封装器），抽帧抽音轨会失败。
 *
 * 打包路径与项目其他资源保持一致：resources/** 走 asarUnpack，打包后位于
 * <resources>/app.asar.unpacked/resources/...；extraResources 直发布局作为回退候选。
 */
import { videoContext, resolveVideoEnvironment } from '../../../context.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
/** 当前平台使用的后端 */
export function mediaBackend() {
    return process.platform === 'darwin' ? 'macvideo' : 'ffmpeg';
}
const EXE_SUFFIX = process.platform === 'win32' ? '.exe' : '';
const PLATFORM_KEY = `${process.platform}-${process.arch}`;
/** 路径缓存：解析一次即可，避免每次 spawn 都探测文件系统 */
const cache = new Map();
/**
 * 在 resources/ 下按候选顺序查找文件。
 * 顺序：asarUnpack 解包位置 → extraResources 直发位置 → 开发态工作目录。
 */
function resolveResourceFile(relativePath, label) {
    const cached = cache.get(relativePath);
    if (cached)
        return cached;
    const resourcesPath = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
    const candidates = [
        resourcesPath ? join(resourcesPath, 'app.asar.unpacked', 'resources', relativePath) : null,
        resourcesPath ? join(resourcesPath, relativePath) : null,
        join(process.cwd(), 'resources', relativePath)
    ].filter((candidate) => Boolean(candidate));
    const hit = candidates.find((candidate) => existsSync(candidate));
    if (!hit) {
        throw new Error(`视频拆解组件缺失（未找到 ${label}），请重新安装应用后重试` +
            (candidates.length ? `\n已查找：${candidates.join(' / ')}` : ''));
    }
    cache.set(relativePath, hit);
    return hit;
}
/**
 * 解析 ffmpeg 可执行文件路径（Windows / Linux）。
 * 开发态可用 doc-worker_FFMPEG_PATH 覆盖（便于用系统 ffmpeg 调试）。
 */
export function resolveFfmpegPath() {
    const override = resolveVideoEnvironment(videoContext().config).ffmpegPath;
    if (override)
        return override;
    return resolveResourceFile(join('ffmpeg', PLATFORM_KEY, `ffmpeg${EXE_SUFFIX}`), 'ffmpeg 可执行文件');
}
/**
 * 解析 macvideo 可执行文件路径（macOS）。
 * 产物由 scripts/build-macvideo.sh 编译到 resources/native/，与 StoreKit 模块同目录。
 */
export function resolveMacVideoPath() {
    const override = process.env.doc-worker_MACVIDEO_PATH?.trim();
    if (override)
        return override;
    return resolveResourceFile(join('native', 'macvideo'), 'macvideo 可执行文件');
}
/** 测试用：清空路径缓存（切换 doc-worker_FFMPEG_PATH 等环境变量后需重解析） */
export function resetBinaryPathCache() {
    cache.clear();
}
/** @deprecated 保留旧名以兼容既有调用，等价于 resetBinaryPathCache */
export const resetFfmpegPathCache = resetBinaryPathCache;
