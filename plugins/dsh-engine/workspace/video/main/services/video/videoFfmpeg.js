/**
 * 视频拆解 · ffmpeg 后端（Windows / Linux，spec-录屏转聊天台账 CAP-2/7）
 *
 * 只做进程编排与输出解析：探测元信息、按 fps 抽帧、抽音轨。算法与判定全在
 * videoDigest.shared.ts，本层不掺业务规则。
 *
 * 二进制来源：BtbN 的 **LGPL** 构建（scripts/fetch-ffmpeg.mjs 落位到 resources/ffmpeg/）。
 * 不用 ffmpeg-static：那个包分发 GPL 构建（内置 libx264/libx265），而本项目只解码不编码。
 * 路径解析统一在 videoBinary.ts；macOS 后端见 videoMacNative.ts。
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolveFfmpegPath } from './videoBinary.js';
import { VIDEO_SAMPLE_FPS } from './videoDigest.shared.js';
/** 单次 ffmpeg 调用：收集 stdout/stderr（限长），支持取消与进度回调 */
function runFfmpeg(args, options = {}) {
    const binary = resolveFfmpegPath();
    const accept = options.acceptExitCodes ?? [0];
    return new Promise((resolve, reject) => {
        if (options.signal?.aborted) {
            reject(new Error('视频拆解已取消'));
            return;
        }
        const child = spawn(binary, [...args], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        let progressTail = '';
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
            const text = chunk.toString('utf8');
            if (stdout.length < 64 * 1024)
                stdout += text;
            if (!options.onProgress)
                return;
            // -progress 是「key=value 每行一条」的流，按行切分后逐条解析
            progressTail += text;
            const lines = progressTail.split('\n');
            progressTail = lines.pop() ?? '';
            let outTimeMs = -1;
            let frame = -1;
            let done = false;
            for (const line of lines) {
                const [key, value] = line.trim().split('=');
                // 注意：ffmpeg 的 out_time_ms 实为微秒（历史命名错误），两个键都要按微秒换算
                if (key === 'out_time_us')
                    outTimeMs = Math.max(0, Number(value) / 1000);
                else if (key === 'out_time_ms')
                    outTimeMs = Math.max(0, Number(value) / 1000);
                else if (key === 'frame')
                    frame = Number(value);
                else if (key === 'progress')
                    done = value === 'end';
            }
            if (outTimeMs >= 0 || frame >= 0 || done) {
                options.onProgress({ outTimeMs: Math.max(0, outTimeMs), frame: Math.max(0, frame), done });
            }
        });
        child.stderr.on('data', (chunk) => {
            // 尾部 16KB 足够覆盖 Duration/Stream 行，也够定位失败原因
            stderr += chunk.toString('utf8');
            if (stderr.length > 32 * 1024)
                stderr = stderr.slice(-16 * 1024);
        });
        child.on('error', (err) => {
            finish(() => reject(new Error(`ffmpeg 启动失败：${err.message}`)));
        });
        child.on('close', (code) => {
            const exitCode = code ?? -1;
            finish(() => {
                if (accept.includes(exitCode)) {
                    resolve({ code: exitCode, stdout, stderr });
                    return;
                }
                // 挂原始 stderr：describeFfmpegFailure 只保留最后一行，单靠 message 会丢失
                // 「无音轨」等场景关键词（实际踩坑：Output file does not contain any stream）
                const error = new Error(describeFfmpegFailure(exitCode, stderr));
                error.code = exitCode;
                error.stderr = stderr;
                reject(error);
            });
        });
    });
}
/** 失败信息归一：取 stderr 末尾最有信息量的一行（避免把整段横幅塞给用户） */
function describeFfmpegFailure(code, stderr) {
    const lines = stderr
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
    const detail = lines.reverse().find((l) => !l.startsWith('frame=') && !l.startsWith('size='));
    return detail
        ? `ffmpeg 处理失败（退出码 ${code}）：${detail}`
        : `ffmpeg 处理失败（退出码 ${code}）`;
}
const DURATION_PATTERN = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d{1,3})/;
const VIDEO_SIZE_PATTERN = /Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})[\s,[]/;
const AUDIO_STREAM_PATTERN = /Stream #\d+:\d+.*?: Audio:/;
/**
 * 探测视频元信息（不解码整段：ffmpeg 列出头部后自然退出）。
 * 时长解析不到时返回 0，由调用方按实际抽帧数兜底。
 */
export async function probeVideoWithFfmpeg(filePath, options = {}) {
    const { stderr } = await runFfmpeg(['-hide_banner', '-nostdin', '-i', filePath], {
        signal: options.signal,
        // 无输出文件时 ffmpeg 打印完元信息后以 1 退出，这是预期路径
        acceptExitCodes: [0, 1]
    });
    const durationMatch = DURATION_PATTERN.exec(stderr);
    let durationMs = 0;
    if (durationMatch) {
        const [, h, m, s, frac] = durationMatch;
        const fracMs = Number(frac.padEnd(3, '0'));
        durationMs = Number(h) * 3600_000 + Number(m) * 60_000 + Number(s) * 1000 + fracMs;
    }
    const sizeMatch = VIDEO_SIZE_PATTERN.exec(stderr);
    const hasVideo = sizeMatch !== null;
    const hasAudio = AUDIO_STREAM_PATTERN.test(stderr);
    if (!hasVideo) {
        const noVideoLine = stderr
            .split(/\r?\n/)
            .find((line) => /does not contain any stream|Invalid data found|could not find codec/i.test(line));
        throw new Error(noVideoLine?.trim() || '该文件不含可识别的视频画面，无法按视频拆解');
    }
    if (durationMs <= 0) {
        throw new Error('无法读取视频时长，文件可能已损坏');
    }
    return {
        durationMs,
        width: sizeMatch ? Number(sizeMatch[1]) : 0,
        height: sizeMatch ? Number(sizeMatch[2]) : 0,
        hasVideo,
        hasAudio
    };
}
/**
 * 按固定 fps 抽帧到目录（JPEG，文件名 f_00001.jpg 递增）。
 * 单遍完成：不做缩放/裁剪预处理（SPEC：抽帧后直接 OCR，放大 3x 实测无收益）。
 *
 * @returns 按文件名升序的帧路径（帧序号 i 对应采样时刻 i/fps）
 */
export async function extractFramesWithFfmpeg(params) {
    const fps = params.fps ?? VIDEO_SAMPLE_FPS;
    await mkdir(params.outputDir, { recursive: true });
    await runFfmpeg([
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        '-nostats',
        '-progress',
        'pipe:1',
        '-i',
        params.filePath,
        '-vf',
        `fps=${fps}`,
        '-y',
        // 质量 4（约 85）足够 OCR，同时把 1 小时视频的临时帧控制在数百 MB 内
        '-q:v',
        '4',
        '-start_number',
        '1',
        join(params.outputDir, 'f_%05d.jpg')
    ], {
        signal: params.signal,
        onProgress: (info) => {
            params.onProgress?.({ outTimeMs: info.outTimeMs, frame: info.frame });
        }
    });
    const entries = await readdir(params.outputDir);
    return entries
        .filter((name) => /^f_\d+\.jpg$/i.test(name))
        .sort()
        .map((name) => join(params.outputDir, name));
}
/**
 * 预览缩放滤镜（缩略图 / 候选预览共用，Story 5.2 / 6.1）。
 *
 * 表达式必须整段引起：filtergraph 语法里裸逗号是滤镜分隔符，
 * `scale=min(640,iw):-2` 会被拆成滤镜 `iw):-2`，实测报
 * 「No such filter: 'iw):-2'（Filter not found）」——2026-11-24 画面墙
 * 缩略图全挂即此因；导出与抽帧不带该参数所以幸免。改形状必须先在真机复验。
 */
export function previewScaleVfOf(maxWidth) {
    return `scale='min(${maxWidth},iw)':-2`;
}
/**
 * 按时间码从原视频取一帧（Story 5.2 预览 / 5.3 交付共用）。
 *
 * `-ss` 放在 `-i` 之前做输入定位，ffmpeg 默认 `-accurate_seek` 会解码到目标时刻，
 * 不是「最近的关键帧」。`maxWidth` 只给预览用（缩到 640 就够看）；交付画面不传，
 * 保持原分辨率、原色彩，不裁剪、不旋转、不加角标（AD-24 规则 4、R-23）。
 *
 * 质量参数跟着宽度走：预览才用 `-q:v 4`（体积小、够看清哪一屏）；交付不传，
 * 让 ffmpeg 用默认的 mjpeg 高质量。交付画面被重编码成低质量副本属于缺陷（R-23）。
 */
export async function extractFrameAtWithFfmpeg(params) {
    await mkdir(dirname(params.outputPath), { recursive: true });
    const seconds = (Math.max(0, params.timeMs) / 1000).toFixed(3);
    const width = params.maxWidth ? Math.max(1, Math.round(params.maxWidth)) : 0;
    await runFfmpeg([
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        '-y',
        '-ss',
        seconds,
        '-i',
        params.filePath,
        '-frames:v',
        '1',
        ...(width > 0 ? ['-vf', previewScaleVfOf(width), '-q:v', '4'] : []),
        params.outputPath
    ], { signal: params.signal });
}
/**
 * 抽取音轨为 16kHz 单声道 WAV（既有云端 ASR 白名单格式，不需要额外编码器）。
 * 视频无音轨时返回 null（由调用方标「无音轨」，不空转）。
 */
export async function extractAudioWithFfmpeg(params) {
    const { stat } = await import('node:fs/promises');
    try {
        await runFfmpeg([
            '-hide_banner',
            '-nostdin',
            '-loglevel',
            'error',
            '-y',
            '-i',
            params.filePath,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-c:a',
            'pcm_s16le',
            params.outputPath
        ], { signal: params.signal });
    }
    catch (err) {
        // 无音轨：ffmpeg 报 Output file does not contain any stream / does not contain any stream。
        // 判定必须看 stderr 全文：失败消息只保留最后一行（
        // `Error opening output files: Invalid argument`），关键词在上面几行。
        const message = err instanceof Error ? err.message : String(err);
        const stderr = err.stderr ?? '';
        if (/does not contain any stream|matches no streams|Output file #0 does not contain/i.test(`${message}\n${stderr}`)) {
            return null;
        }
        throw err;
    }
    const info = await stat(params.outputPath);
    if (info.size <= 44) {
        // 仅 WAV 头 = 空音轨
        return null;
    }
    return { path: params.outputPath, sizeBytes: info.size };
}
