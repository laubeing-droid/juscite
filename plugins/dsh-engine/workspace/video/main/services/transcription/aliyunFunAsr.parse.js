/**
 * 阿里云百炼 Fun-ASR 响应解析、状态机与结果归一化（纯函数内核）。
 */
import { TranscriptionError } from './transcriptionProvider.shared.js';
const PROVIDER_ID = 'aliyun-funasr';
/**
 * 显式关闭系统敏感词过滤。
 * 契约要求：fun-asr 调用必须携带该参数（缺省会启用默认敏感词表，匹配词替换为等长 `*`）。
 */
export const ALIYUN_SPECIAL_WORD_FILTER_DISABLED = {
    system_default_filter: false
};
export function asRecord(value) {
    return typeof value === 'object' && value !== null ? value : {};
}
export function readString(obj, key) {
    const v = obj[key];
    return typeof v === 'string' ? v : undefined;
}
function safeJsonParse(raw) {
    try {
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
export async function asJson(response, failPrefix) {
    const raw = await response.text();
    if (response.status === 401 || response.status === 403) {
        throw new TranscriptionError('failed', '凭证已失效，请重新配置', 'credential_invalid');
    }
    if (response.status < 200 || response.status >= 300) {
        const parsed = asRecord(safeJsonParse(raw));
        const code = readString(parsed, 'code');
        const message = readString(parsed, 'message') ?? (code ? `code=${code}` : undefined) ?? raw.slice(0, 200);
        throw new TranscriptionError('failed', `${failPrefix}（HTTP ${response.status}：${message}）`);
    }
    try {
        return JSON.parse(raw);
    }
    catch {
        throw new TranscriptionError('failed', `${failPrefix}（响应不是有效 JSON）`);
    }
}
/** 单句 → segment（两个来源共用；缺时间戳/置信度就不写该字段） */
function pushSentenceSegment(segments, sRaw) {
    const s = asRecord(sRaw);
    const sText = readString(s, 'text');
    if (!sText)
        return;
    const segment = {
        startMs: Number(s.begin_time ?? 0) || 0,
        endMs: Number(s.end_time ?? 0) || 0,
        text: sText
    };
    const speaker = s.speaker_id;
    if (typeof speaker === 'number' || typeof speaker === 'string')
        segment.speaker = speaker;
    const conf = Number(s.confidence ?? NaN);
    if (Number.isFinite(conf))
        segment.confidence = conf;
    segments.push(segment);
}
/** 转写结果 JSON 归一化（兼容 fun-asr 异步 transcripts[] 与 Flash 同步 output.text/sentence） */
export function normalizeAliyunResult(json, rawRef) {
    const root = asRecord(json);
    const transcripts = Array.isArray(root.transcripts) ? root.transcripts : [];
    const segments = [];
    const fullTexts = [];
    for (const tRaw of transcripts) {
        const t = asRecord(tRaw);
        const text = readString(t, 'text');
        if (text)
            fullTexts.push(text);
        for (const sRaw of Array.isArray(t.sentences) ? t.sentences : [])
            pushSentenceSegment(segments, sRaw);
    }
    if (transcripts.length === 0) {
        const directText = readString(root, 'text');
        if (directText)
            fullTexts.push(directText);
        const single = asRecord(root.sentence);
        if (Object.keys(single).length > 0)
            pushSentenceSegment(segments, single);
        for (const sRaw of Array.isArray(root.sentences) ? root.sentences : [])
            pushSentenceSegment(segments, sRaw);
    }
    const properties = asRecord(root.properties);
    return {
        provider: PROVIDER_ID,
        fullText: fullTexts.join('\n'),
        language: readString(properties, 'language') ?? readString(root, 'language') ?? 'zh',
        segments,
        rawRef
    };
}
/** fun-asr 任务参数（说话人分离始终开启 + 敏感词过滤显式关闭） */
export function buildAliyunTaskParameters() {
    return {
        diarization_enabled: true,
        special_word_filter: { ...ALIYUN_SPECIAL_WORD_FILTER_DISABLED }
    };
}
const ALIYUN_FAILURE_HINTS = {
    ASR_RESPONSE_HAVE_NO_WORDS: '未识别到有效语音（音频静音或全程无人声）',
    SUCCESS_WITH_NO_VALID_FRAGMENT: '未检测到有效人声（VAD 判定整段无语音）',
    FILE_DOWNLOAD_FAILED: '厂商下载音频失败（临时存储链接失效或不可达）',
    FILE_CHECK_FAILED: '音频格式不被厂商接受（需单轨/双轨 WAV 或 MP3）',
    FILE_TOO_LARGE: '音频超过厂商上限（2GB）',
    AUDIO_DURATION_TOO_LONG: '音频时长超过厂商上限（12 小时）',
    DECODE_ERROR: '厂商无法解析音频（文件可能损坏）'
};
export function describeAliyunFailure(raw) {
    const code = raw.trim();
    const hint = ALIYUN_FAILURE_HINTS[code];
    return hint ? `${hint} · ${code}` : raw;
}
/** 任务状态解析：PENDING/RUNNING=排队或转写中，SUCCEEDED=终态成功，FAILED/UNKNOWN=失败 */
export function parseAliyunTaskStatus(json) {
    const output = asRecord(asRecord(json).output);
    const raw = String(readString(output, 'task_status') ?? 'PENDING').toUpperCase();
    if (raw === 'SUCCEEDED')
        return { state: 'succeeded' };
    if (raw === 'FAILED' || raw === 'UNKNOWN') {
        const message = readString(output, 'message') ??
            readString(asRecord(json), 'message') ??
            `厂商任务未成功（status=${raw}）`;
        return { state: 'failed', message: describeAliyunFailure(message) };
    }
    if (raw === 'RUNNING')
        return { state: 'transcribing' };
    return { state: 'queued' };
}
