/**
 * 云端音频转写 provider 契约内核（spec-音频转写云端ASR · CAP-4，纯内核，可被 node --test 直测）。
 *
 * 双厂商（讯飞 LFASR / 阿里百炼 Fun-ASR）统一抽象：文件转写 = 上传 + 轮询的后台任务，
 * 输出归一化 TranscriptionResult（全文 + 分段时间戳 + 说话人 + 置信度）。
 * 实时流式（streamRecognize）接口位随 CAP-3 第二期实现，第一期仅预留注释不定义方法。
 *
 * 内核不 import electron；HTTP 依赖由组装根注入（fetch），测试注入 mock——
 * 单测禁止任何真实厂商调用。
 * 大文件上传（m-2 流式改造）：文件字节经 readFileSlice 按需分块读，
 * multipart 请求体流式构造（createMultipartStreamingBody），内存峰值=块大小，不整读。
 */
import { randomUUID } from 'node:crypto';
export const TRANSCRIPTION_PROVIDER_IDS = [
    'xfyun-lfasr',
    'aliyun-funasr'
];
/** 设置页与上传明示文案用的厂商展示名 */
export const TRANSCRIPTION_PROVIDER_LABELS = {
    'xfyun-lfasr': '讯飞云',
    'aliyun-funasr': '阿里百炼'
};
/** 凭证缺失子码：装配层据此注入「前往设置配置 XX 厂商凭证」指引说明块 */
export const TRANSCRIPTION_ERROR_MISSING_CREDENTIAL = 'credential_missing';
export class TranscriptionError extends Error {
    kind;
    /** 可选子码（如 credential_missing / file_missing），装配层按语义分支 */
    code;
    constructor(kind, message, code) {
        super(message);
        this.name = 'TranscriptionError';
        this.kind = kind;
        this.code = code;
    }
}
/** 2026-11 调研规格快照（provider-apis.md），接入实测复核后回填 */
export const PROVIDER_LIMITS = {
    // 讯飞 LFASR：≤500MB / ≤5h
    'xfyun-lfasr': { maxBytes: 500 * 1024 * 1024, maxDurationMs: 5 * 60 * 60 * 1000 },
    // 阿里 fun-asr：≤2GB / ≤12h（说话人分离官方建议 ≤2h，仅作提示不改硬限）
    'aliyun-funasr': { maxBytes: 2 * 1024 * 1024 * 1024, maxDurationMs: 12 * 60 * 60 * 1000 }
};
/** 支持音频扩展（SPEC：仅 mp3/wav/m4a/aac/flac/ogg；不做本地转码） */
export const AUDIO_SUPPORTED_EXTS = [
    '.mp3',
    '.wav',
    '.m4a',
    '.aac',
    '.flac',
    '.ogg'
];
/** 视频容器扩展（拖入时明确拒绝并提示「仅支持音频」，I/O 矩阵「不支持格式」行） */
export const VIDEO_CONTAINER_EXTS = [
    '.mp4',
    '.mov',
    '.mkv',
    '.avi',
    '.wmv',
    '.flv',
    '.webm',
    '.m4v',
    '.mpg',
    '.mpeg',
    '.ts'
];
export function isAudioExtension(ext) {
    return AUDIO_SUPPORTED_EXTS.includes(ext.toLowerCase());
}
export function isVideoContainerExtension(ext) {
    return VIDEO_CONTAINER_EXTS.includes(ext.toLowerCase());
}
/** 不支持格式的用户可读提示（含格式清单；视频容器提示「仅支持音频」——I/O 矩阵口径） */
export function unsupportedAudioMessage(ext) {
    const list = AUDIO_SUPPORTED_EXTS.map((e) => e.slice(1)).join(' / ');
    if (isVideoContainerExtension(ext)) {
        return `不支持视频文件（${ext}），转写仅支持音频：${list}`;
    }
    return `暂不支持该音频格式（${ext || '未知'}），仅支持 ${list}`;
}
export const TRANSCRIPTION_PHASE_TITLES = {
    uploading: '正在上传音频至云端转写…',
    queued: '云端转写排队中…',
    transcribing: '云端转写中…'
};
/** JSON 出站守卫：response.ok 之外统一解析，非法 JSON 归 failed */
export async function readJsonResponse(response, failMessagePrefix) {
    const raw = await response.text();
    if (response.status < 200 || response.status >= 300) {
        throw new TranscriptionError('failed', `${failMessagePrefix}（HTTP ${response.status}）`);
    }
    try {
        return JSON.parse(raw);
    }
    catch {
        throw new TranscriptionError('failed', `${failMessagePrefix}（响应不是有效 JSON）`);
    }
}
/**
 * 可中断休眠（轮询节奏用）：abort 后立刻返回 false（调用方按取消语义处理）。
 * timer 由信号清理，不悬挂。
 */
export function sleepAbortable(ms, signal) {
    if (signal.aborted)
        return Promise.resolve(false);
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve(true);
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            resolve(false);
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });
}
/** 随机 boundary（固定前缀 + UUID 去连字符；随机化降低内容撞界概率） */
export function createMultipartBoundary() {
    return `----plex${randomUUID().replace(/-/g, '')}`;
}
/**
 * 构造流式 multipart 请求体：字段头部一次性编码（短字符串，KB 级），
 * 文件字节逐块经 readChunk 拉取，收尾边界补齐；Content-Length 可精确预算（各段长度均已知）。
 * 每次 next() 前检查 signal.aborted（取消语义贯穿流式 body）；
 * readChunk 返回 0 字节且未读完时抛 file_missing（实际内容小于声明，不得挂死请求）。
 */
export function createMultipartStreamingBody(options) {
    const encoder = new TextEncoder();
    const boundaryLine = `--${options.boundary}`;
    const headChunks = [];
    let headBytes = 0;
    for (const field of options.fields) {
        const chunk = encoder.encode(`${boundaryLine}\r\nContent-Disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`);
        headChunks.push(chunk);
        headBytes += chunk.byteLength;
    }
    const fileHeaderChunk = encoder.encode(`${boundaryLine}\r\nContent-Disposition: form-data; name="${options.file.name}"; filename="${options.file.filename}"\r\nContent-Type: ${options.file.contentType}\r\n\r\n`);
    headChunks.push(fileHeaderChunk);
    headBytes += fileHeaderChunk.byteLength;
    const tailChunk = encoder.encode(`\r\n${boundaryLine}--\r\n`);
    const chunkBytes = options.chunkBytes ?? 8 * 1024 * 1024;
    const contentLength = headBytes + options.file.byteLength + tailChunk.byteLength;
    let phase = 'head';
    let headIndex = 0;
    let fileOffset = 0;
    return {
        contentType: `multipart/form-data; boundary=${options.boundary}`,
        contentLength,
        async next() {
            if (options.signal?.aborted) {
                throw new TranscriptionError('failed', '转写已取消', 'aborted');
            }
            if (phase === 'head') {
                if (headIndex < headChunks.length)
                    return headChunks[headIndex++];
                phase = 'file';
            }
            if (phase === 'file') {
                if (fileOffset >= options.file.byteLength) {
                    phase = 'tail';
                }
                else {
                    const length = Math.min(chunkBytes, options.file.byteLength - fileOffset);
                    const chunk = await options.readChunk(fileOffset, length);
                    if (chunk.byteLength === 0) {
                        throw new TranscriptionError('failed', '文件读取失败（实际内容小于声明大小）', 'file_missing');
                    }
                    fileOffset += chunk.byteLength;
                    return chunk;
                }
            }
            if (phase === 'tail') {
                phase = 'done';
                return tailChunk;
            }
            return null;
        }
    };
}
/**
 * 流式 body → undici fetch 可出站形态（组装根 transcriptionFetch 桥接用）。
 * next() 异常经 controller.error 原样传播（取消/文件错误不得被吞）。
 */
export function streamingBodyToRequestBody(body) {
    const stream = new ReadableStream({
        async pull(controller) {
            try {
                const chunk = await body.next();
                if (chunk == null)
                    controller.close();
                else
                    controller.enqueue(chunk);
            }
            catch (err) {
                controller.error(err);
            }
        }
    });
    return { contentType: body.contentType, contentLength: body.contentLength, stream };
}
/** fetch/网络异常 → network 分类；fetch abort 转译为取消子码（spec「发送中取消」行：
 *  在途请求被中止是用户取消而非网络故障，service 层据此映射 cancelled/零费用语义） */
export function toNetworkError(err, prefix) {
    if (err instanceof TranscriptionError)
        return err;
    if (err instanceof Error && err.name === 'AbortError') {
        return new TranscriptionError('failed', '转写已取消', 'aborted');
    }
    const message = err instanceof Error ? err.message : String(err);
    return new TranscriptionError('network', `${prefix}: ${message}`);
}
