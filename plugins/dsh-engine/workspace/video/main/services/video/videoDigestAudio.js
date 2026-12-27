/**
 * 视频拆解 · 音轨抽取与语音转写子模块（CAP-7 + 任务级隐私开关）
 */
import { join } from 'node:path';
import log from '../logger.js';
import { transcriptionCredentialStore, transcriptionService, transcriptionSettings } from '../transcription/transcriptionService.js';
import { TRANSCRIPTION_PROVIDER_LABELS } from '../transcription/transcriptionProvider.shared.js';
import { resolveAudioTranscriptionMode } from './videoDigest.shared.js';
import { extractAudioTrack } from './videoMedia.js';
import { isSilentAudioFile } from './videoSilence.js';
/**
 * 云端音轨三阶段的标题（上传 → 排队 → 转字）。
 * 文案只保留一份，避免调用方各自拼装导致标题来回跳。
 */
export const TRANSCRIPTION_PHASE_TITLES = {
    uploading: '正在准备语音识别…',
    queued: '正在等待语音识别…',
    transcribing: '正在把说话转成文字…'
};
/** 取消统一出口：ffmpeg 子进程被 kill 也走这里，避免把取消报成失败 */
export function isAbortError(err, signal) {
    if (signal?.aborted)
        return true;
    const message = err instanceof Error ? err.message : String(err);
    return /已取消|cancelled|aborted/i.test(message);
}
/** 去掉扩展名的文件名（音轨 WAV 用同名，便于用户在厂商后台对照） */
function baseNameWithoutExt(fileName) {
    const dot = fileName.lastIndexOf('.');
    return dot > 0 ? fileName.slice(0, dot) : fileName;
}
/** 云端/本机转写是否就绪；不就绪时返回面向用户的说明 */
function resolveAsrNotReadyReason() {
    const providerId = transcriptionSettings.getProvider();
    if (!providerId)
        return '未启用语音转写';
    if (!transcriptionCredentialStore.isComplete(providerId)) {
        return providerId === 'local-whisper'
            ? '本机语音模型或 Python 未配置；请检查视频处理环境'
            : `未配置完${TRANSCRIPTION_PROVIDER_LABELS[providerId]}凭证`;
    }
    return null;
}
async function extractAudioSafely(params) {
    try {
        const track = await extractAudioTrack({
            filePath: params.videoPath,
            outputPath: join(params.tempDir, 'audio.wav'),
            signal: params.signal
        });
        return { ok: true, track };
    }
    catch (err) {
        if (isAbortError(err, params.signal))
            return { ok: false, cancelled: true };
        // 音轨抽取失败不阻断整单：画面文字已拿到，音轨缺失进「待核」
        log.warn('[videoDigest] 音轨抽取失败', err);
        return { ok: false, error: err instanceof Error ? err.message : '音轨抽取失败' };
    }
}
/**
 * 抽取音轨并交既有 ASR（六态口径：none / disabled / not_configured / silent / transcribed / error）。
 */
export async function transcribeAudioTrack(params) {
    const notReadyReason = resolveAsrNotReadyReason();
    const mode = resolveAudioTranscriptionMode({
        hasAudio: params.hasAudio,
        visualJudge: params.visualJudge,
        asrNotReadyReason: notReadyReason
    });
    if (mode === 'none')
        return { status: 'none' };
    if (mode === 'disabled') {
        log.info('[videoDigest] 跳过音轨转写：本次没开 AI 判断');
        return { status: 'disabled', message: '本次没开 AI 判断' };
    }
    if (mode === 'not_configured') {
        log.info(`[videoDigest] 跳过音轨转写：${notReadyReason}`);
        return { status: 'not_configured', provider: transcriptionSettings.getProvider(), message: notReadyReason ?? '' };
    }
    const extracted = await extractAudioSafely(params);
    if (!extracted.ok)
        return extracted.cancelled ? 'cancelled' : { status: 'error', message: extracted.error };
    if (!extracted.track)
        return { status: 'none' };
    if (await isSilentAudioFile(extracted.track.path))
        return { status: 'silent' };
    const outcome = await transcriptionService.transcribeForChat({
        filePath: extracted.track.path,
        fileName: `${baseNameWithoutExt(params.fileName)}.wav`,
        fileSizeBytes: extracted.track.sizeBytes,
        durationMs: params.durationMs,
        signal: params.signal,
        onPhase: params.onPhase
    });
    if (outcome.status === 'cancelled')
        return 'cancelled';
    if (outcome.status === 'error')
        return { status: 'error', message: outcome.message };
    return {
        status: 'transcribed',
        provider: transcriptionSettings.getProvider(),
        segments: outcome.result.segments.map((segment) => ({
            startMs: segment.startMs,
            endMs: segment.endMs,
            text: segment.text,
            ...(segment.speaker !== undefined ? { speaker: segment.speaker } : {})
        }))
    };
}
