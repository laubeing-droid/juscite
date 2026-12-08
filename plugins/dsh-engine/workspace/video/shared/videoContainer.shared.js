/**
 * 视频容器清单与 MIME —— 主/渲染共用的单一来源
 *
 * 两张表解决两个不同问题，不要混用：
 * - `VIDEO_DIGEST_SUPPORTED_EXTS`：**拆解**能解开的容器（ffmpeg / AVFoundation 后端）。
 * - `PLAYABLE_VIDEO_EXTS`：**内置播放器**（Chromium）能直接播的容器。
 *
 * 后者是前者的真子集：mkv/avi/wmv/flv/mpg/ts 拆解没问题，但 `<video>` 放不出来，
 * 必须提前落到兜底页（不给黑屏转圈），而不是等 `onError`。
 */
/** 可拆解的视频容器扩展名（含点，小写）。 */
export const VIDEO_DIGEST_SUPPORTED_EXTS = [
    '.mp4',
    '.mov',
    '.m4v',
    '.mkv',
    '.avi',
    '.wmv',
    '.flv',
    '.webm',
    '.mpg',
    '.mpeg',
    '.ts',
    '.m2ts',
    '.mts',
    '.3gp'
];
export function isSupportedVideoExt(ext) {
    return VIDEO_DIGEST_SUPPORTED_EXTS.includes(ext.toLowerCase());
}
/**
 * 视频容器 → MIME。
 *
 * 单源：启动扫描登记文档与视频正文的 `mimeType`、以及播放协议的 `Content-Type`
 * 共用这一张表。必须是具名视频类型而不是 `application/octet-stream`——后者会让
 * 下游（含 Chromium 的解码选择）当成未知二进制直接放弃。
 */
export const VIDEO_CONTAINER_MIME_TYPES = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.webm': 'video/webm',
    '.mpg': 'video/mpeg',
    '.mpeg': 'video/mpeg',
    '.ts': 'video/mp2t',
    '.m2ts': 'video/mp2t',
    '.mts': 'video/mp2t',
    '.3gp': 'video/3gpp'
};
/** 按文件名/路径取视频 MIME；不在表内回落 `application/octet-stream` */
export function videoMimeTypeOf(fileNameOrPath) {
    const dot = fileNameOrPath.lastIndexOf('.');
    const ext = dot >= 0 ? fileNameOrPath.slice(dot).toLowerCase() : '';
    return VIDEO_CONTAINER_MIME_TYPES[ext] ?? 'application/octet-stream';
}
/**
 * 内置播放器能直接播的容器（Chromium 自带解码覆盖的范围）。
 *
 * 清单外的容器不等于文件坏了：只是这个播放器打不开，兜底给系统播放器即可。
 * mov 里若是 ProRes 之类仍会 `onError`，所以兜底文案必须同时覆盖「格式不支持」
 * 与「文件损坏」两种原因。
 */
export const PLAYABLE_VIDEO_EXTS = ['.mp4', '.m4v', '.mov', '.webm'];
export function isPlayableVideoExt(ext) {
    return PLAYABLE_VIDEO_EXTS.includes(ext.toLowerCase());
}
