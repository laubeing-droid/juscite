/**
 * 视频拆解 · macOS 后端（AVFoundation 原生工具 macvideo）
 *
 * macOS 不走 ffmpeg：BtbN 的 LGPL 构建不覆盖 macOS，唯一现成的 LGPL macOS 构建是
 * RTMP 推流精简版（缺 mjpeg 编码器与 wav/image2 封装器），抽帧抽音轨都会失败。
 * 这里改为调用 native/macvideo/main.m 编出的小工具，系统框架实现，零许可证成本。
 *
 * 子命令契约见 native/macvideo/main.m 头部注释，两边改动需同步。
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolveMacVideoPath } from './videoBinary.js';
import { VIDEO_SAMPLE_FPS } from './videoDigest.shared.js';
/** 单次 macvideo 调用：收集输出（限长），支持取消与进度回调 */
function runMacVideo(args, options = {}) {
    const binary = resolveMacVideoPath();
    const accept = options.acceptExitCodes ?? [0];
    return new Promise((resolve, reject) => {
        if (options.signal?.aborted) {
            reject(new Error('视频拆解已取消'));
            return;
        }
        const child = spawn(binary, [...args], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        let stderrTail = '';
        let settled = false;
        const finish = (fn) => {
            if (settled)
                return;
            settled = true;
            options.signal?.removeEventListener('abort', onAbort);
            fn();
        };
        const onAbort = () => {
            try {
                child.kill();
            }
            catch {
                // 进程已退出：忽略
            }
            finish(() => reject(new Error('视频拆解已取消')));
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString('utf8');
            if (stdout.length > 64 * 1024)
                stdout = stdout.slice(-64 * 1024);
        });
        child.stderr.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            stderr += text;
            if (stderr.length > 32 * 1024)
                stderr = stderr.slice(-16 * 1024);
            if (!options.onProgress)
                return;
            // macvideo 的进度是「一行一条」的 stderr 文本，跨 chunk 需按行切分
            stderrTail += text;
            const lines = stderrTail.split('\n');
            stderrTail = lines.pop() ?? '';
            for (const line of lines) {
                const parts = line.trim().split(/\s+/);
                if (parts[0] !== 'progress' || parts.length < 3)
                    continue;
                options.onProgress({
                    outTimeMs: Math.max(0, Number(parts[1]) || 0),
                    frame: Math.max(0, Number(parts[2]) || 0)
                });
            }
        });
        child.on('error', (err) => {
            finish(() => reject(new Error(`视频拆解组件启动失败：${err.message}`)));
        });
        child.on('close', (code) => {
            const exitCode = code ?? -1;
            finish(() => {
                if (accept.includes(exitCode)) {
                    resolve({ code: exitCode, stdout, stderr });
                    return;
                }
                // 工具的错误信息本身就是给用户看的中文，直接透出最后一行
                const detail = stderr
                    .split(/\r?\n/)
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .pop();
                const error = new Error(detail || `视频拆解失败（退出码 ${exitCode}）`);
                error.code = exitCode;
                error.stderr = stderr;
                reject(error);
            });
        });
    });
}
/** 探针：解析 macvideo probe 输出的 JSON */
export async function probeVideoWithMac(filePath, options = {}) {
    const { stdout } = await runMacVideo(['probe', filePath], { signal: options.signal });
    const lastLine = stdout.trim().split(/\r?\n/).pop() ?? '';
    let parsed;
    try {
        parsed = JSON.parse(lastLine);
    }
    catch {
        throw new Error('视频探针输出无法解析，文件可能已损坏');
    }
    const durationMs = Number(parsed.durationMs) || 0;
    const width = Number(parsed.width) || 0;
    const height = Number(parsed.height) || 0;
    const hasVideo = parsed.hasVideo === true;
    const hasAudio = parsed.hasAudio === true;
    if (!hasVideo) {
        throw new Error('该文件不含可识别的视频画面，无法按视频拆解');
    }
    if (durationMs <= 0 || width <= 0 || height <= 0) {
        throw new Error('无法读取视频时长或画面尺寸，文件可能已损坏');
    }
    return { durationMs, width, height, hasVideo, hasAudio };
}
/** 按固定 fps 抽帧到目录（JPEG，f_00001.jpg 递增） */
export async function extractFramesWithMac(params) {
    const fps = params.fps ?? VIDEO_SAMPLE_FPS;
    await mkdir(params.outputDir, { recursive: true });
    await runMacVideo(['frames', params.filePath, String(fps), params.outputDir], {
        signal: params.signal,
        onProgress: (info) => {
            params.onProgress?.({ outTimeMs: info.outTimeMs, frame: info.frame });
        }
    });
    const entries = await readdir(params.outputDir);
    const byIndex = new Map();
    for (const name of entries) {
        const match = /^f_(\d+)\.jpg$/i.exec(name);
        if (match)
            byIndex.set(Number(match[1]), join(params.outputDir, name));
    }
    if (byIndex.size === 0)
        return [];
    // 帧号 i（1 基）对应采样时刻 (i-0.5)/fps，上层用 frameTimeMs(index)=index/fps 还原时间轴，
    // 所以返回数组必须是连续索引：取帧失败的点用最近的有效帧顶替（画面近似、时间轴不漂移）。
    //
    // 已知固定偏差：macvideo 首帧取半间隔处（避开 t=0 黑场），所以标注时间比实际采样点晚
    // 0.5/fps（2fps 下 0.25s，不累积）。台账时间戳精确到秒，且录屏画面以「屏」稳定数秒，
    // 0.25s 无感知；刻意不改首帧为 0，因为 ffmpeg 侧同样会在 t=0 遇到黑场。
    const indices = [...byIndex.keys()];
    const maxIndex = Math.max(...indices);
    const firstValid = byIndex.get(Math.min(...indices));
    const result = [];
    let previous = null;
    for (let i = 1; i <= maxIndex; i += 1) {
        const hit = byIndex.get(i);
        if (hit)
            previous = hit;
        result.push(hit ?? previous ?? firstValid);
    }
    return result;
}
/**
 * 按时间码从原视频取一帧（Story 5.2 预览 / 5.3 交付共用）。
 *
 * 子命令 `frame <输入> <timeMs> <输出> [maxWidth]` 由 macvideo 实现；
 * 与 ffmpeg 侧同口径：maxWidth 只给预览，交付不传。
 */
export async function extractFrameWithMac(params) {
    await mkdir(dirname(params.outputPath), { recursive: true });
    const args = [
        'frame',
        params.filePath,
        String(Math.max(0, Math.round(params.timeMs))),
        params.outputPath
    ];
    if (params.maxWidth)
        args.push(String(Math.max(1, Math.round(params.maxWidth))));
    await runMacVideo(args, { signal: params.signal });
}
/** 抽取音轨为 16kHz 单声道 WAV；无音轨返回 null（工具以退出码 2 表示） */
export async function extractAudioWithMac(params) {
    const result = await runMacVideo(['audio', params.filePath, params.outputPath, '16000'], {
        signal: params.signal,
        acceptExitCodes: [0, 2]
    });
    if (result.code === 2)
        return null;
    const info = await stat(params.outputPath);
    if (info.size <= 44) {
        // 仅 WAV 头 = 空音轨
        return null;
    }
    return { path: params.outputPath, sizeBytes: info.size };
}
