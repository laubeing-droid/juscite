// P02-W17 · DocRef v1.3.7 main/services/transcription/aliyunFunAsr.js — persist and resume task id after acceptance.
/**
 * 阿里云百炼 Fun-ASR provider 客户端（spec-音频转写云端ASR · 厂商 B）。
 *
 * 主路径：getPolicy → 流式直传厂商临时存储 → oss:// 引用提交 fun-asr（diarization_enabled 恒开）。
 * 兜底：仅凭证接口不可用且 ≤5min 时走 Fun-ASR-Flash 同步 Base64 直传。
 * 本模块不 import electron，可被 node --test 直测；组装根见 transcriptionService.ts。
 */
import { Buffer } from 'node:buffer';
import { PROVIDER_LIMITS, TRANSCRIPTION_PROVIDER_LABELS, TranscriptionError, createMultipartBoundary, createMultipartStreamingBody, sleepAbortable, toNetworkError } from './transcriptionProvider.shared.js';
import { ALIYUN_SPECIAL_WORD_FILTER_DISABLED, asJson, asRecord, buildAliyunTaskParameters, describeAliyunFailure, normalizeAliyunResult, parseAliyunTaskStatus, readString } from './aliyunFunAsr.parse.js';
export { ALIYUN_SPECIAL_WORD_FILTER_DISABLED, buildAliyunTaskParameters, describeAliyunFailure, normalizeAliyunResult, parseAliyunTaskStatus };
const PROVIDER_ID = 'aliyun-funasr';
export const ALIYUN_DASHSCOPE_DEFAULT_BASE = 'https://dashscope.aliyuncs.com/api/v1';
/** Flash 兜底通道的时长上限（5 分钟；超过不降级） */
export const ALIYUN_FLASH_MAX_DURATION_MS = 5 * 60 * 1000;
export const ALIYUN_FUNASR_DEFAULT_CONFIG = {
    base: ALIYUN_DASHSCOPE_DEFAULT_BASE,
    pollIntervalMs: 5_000,
    pollTimeoutMs: 30 * 60 * 1000,
    flashMaxDurationMs: ALIYUN_FLASH_MAX_DURATION_MS
};
const FLASH_GENERATION_PATH = '/services/aigc/multimodal-generation/generation';
const FLASH_MODEL_ID = 'fun-asr-flash-2026-06-15';
function assertNotAborted(signal) {
    if (signal.aborted)
        throw new TranscriptionError('failed', '转写已取消', 'aborted');
}
function isVendorPolicyUnavailable(err) {
    return err instanceof TranscriptionError && err.code === 'vendor_policy_unavailable';
}
async function dashscopeRequest(ctx, path, apiKey, init) {
    const headers = { Authorization: `Bearer ${apiKey}`, ...(init?.headers ?? {}) };
    try {
        return await ctx.deps.fetchImpl(`${ctx.config.base}${path}`, { redirect: 'manual', ...init, headers });
    }
    catch (err) {
        if (err instanceof TranscriptionError)
            throw err;
        throw toNetworkError(err, `阿里百炼请求失败（${path}）`);
    }
}
async function readSliceSafe(deps, filePath, offset, length, signal, failMsg) {
    try {
        return await deps.readFileSlice(filePath, offset, length);
    }
    catch {
        if (signal.aborted)
            throw new TranscriptionError('failed', '转写已取消', 'aborted');
        throw new TranscriptionError('failed', failMsg, 'file_missing');
    }
}
async function fetchUploadPolicy(ctx, apiKey, byteLength, signal) {
    let policyJson;
    try {
        policyJson = asRecord(await asJson(await dashscopeRequest(ctx, '/uploads?action=getPolicy&model=fun-asr', apiKey, { method: 'GET', signal }), '获取厂商上传凭证失败'));
    }
    catch (err) {
        if (signal.aborted)
            throw new TranscriptionError('failed', '转写已取消', 'aborted');
        if (err instanceof TranscriptionError && err.code === 'credential_invalid')
            throw err;
        throw new TranscriptionError('failed', err instanceof Error ? err.message : '获取厂商上传凭证失败', 'vendor_policy_unavailable');
    }
    const policy = asRecord(policyJson.data);
    const uploadHost = readString(policy, 'upload_host');
    const uploadDir = readString(policy, 'upload_dir');
    const policyBody = readString(policy, 'policy');
    const signature = readString(policy, 'signature');
    const accessKeyId = readString(policy, 'oss_access_key_id');
    if (!uploadHost || !uploadDir || !policyBody || !signature || !accessKeyId) {
        throw new TranscriptionError('failed', '阿里百炼长音频上传凭证接口不可用（响应缺少上传参数），首发厂商请使用讯飞云或等待接入复核', 'vendor_policy_unavailable');
    }
    const rawMax = policy.max_file_size_mb;
    const maxMb = typeof rawMax === 'number' ? rawMax : Number(readString(policy, 'max_file_size_mb') ?? NaN);
    if (Number.isFinite(maxMb) && byteLength > maxMb * 1024 * 1024) {
        throw new TranscriptionError('failed', `音频超过厂商临时存储单文件上限（${maxMb}MB，实际 ${(byteLength / 1024 / 1024).toFixed(1)}MB），请裁切后再试`);
    }
    return {
        uploadHost, uploadDir, policyBody, signature, accessKeyId,
        objectAcl: readString(policy, 'x_oss_object_acl'),
        forbidOverwrite: readString(policy, 'x_oss_forbid_overwrite')
    };
}
async function uploadViaVendorPolicy(ctx, apiKey, file, signal) {
    assertNotAborted(signal);
    const p = await fetchUploadPolicy(ctx, apiKey, file.byteLength, signal);
    const key = `${p.uploadDir}/${file.outFileName}`;
    const body = createMultipartStreamingBody({
        boundary: createMultipartBoundary(),
        fields: [
            { name: 'policy', value: p.policyBody },
            { name: 'signature', value: p.signature },
            { name: 'OSSAccessKeyId', value: p.accessKeyId },
            { name: 'key', value: key },
            ...(p.objectAcl ? [{ name: 'x-oss-object-acl', value: p.objectAcl }] : []),
            ...(p.forbidOverwrite ? [{ name: 'x-oss-forbid-overwrite', value: p.forbidOverwrite }] : []),
            { name: 'success_action_status', value: '200' }
        ],
        file: { name: 'file', filename: file.outFileName, contentType: 'application/octet-stream', byteLength: file.byteLength },
        readChunk: (offset, length) => readSliceSafe(ctx.deps, file.filePath, offset, length, signal, '文件读取失败'),
        signal
    });
    const uploaded = await ctx.deps.fetchImpl(p.uploadHost, { method: 'POST', body, signal }).catch((err) => {
        if (signal.aborted)
            throw new TranscriptionError('failed', '转写已取消', 'aborted');
        throw toNetworkError(err, '厂商临时存储上传失败');
    });
    if (uploaded.status < 200 || uploaded.status >= 300) {
        await uploaded.text().catch(() => '');
        throw new TranscriptionError('failed', `厂商临时存储上传失败（HTTP ${uploaded.status}）`);
    }
    return `oss://${key}`;
}
async function submitAsrTask(ctx, apiKey, fileUrl, signal) {
    // 提交请求为原子点不带 signal：中断会造成费用已产生但任务 ID 不可得的不可知态
    assertNotAborted(signal);
    const submitJson = asRecord(await asJson(await dashscopeRequest(ctx, '/services/audio/asr/transcription', apiKey, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-DashScope-Async': 'enable',
            'X-DashScope-OssResourceResolve': 'enable'
        },
        body: JSON.stringify({ model: 'fun-asr', input: { file_urls: [fileUrl] }, parameters: buildAliyunTaskParameters() })
    }), '提交转写任务失败'));
    const taskId = readString(asRecord(submitJson.output), 'task_id');
    if (!taskId)
        throw new TranscriptionError('failed', '提交转写任务失败（响应缺少 task_id）');
    ctx.deps.submitted?.(taskId);
    return taskId;
}
async function downloadTaskResult(ctx, statusJson, taskId, signal) {
    const output = asRecord(asRecord(statusJson).output);
    const first = asRecord((Array.isArray(output.results) ? output.results : [])[0]);
    const subStatus = String(readString(first, 'status') ?? 'OK').toUpperCase();
    if (subStatus !== 'OK') {
        throw new TranscriptionError('failed', `厂商转写子任务失败：${describeAliyunFailure(readString(first, 'code') ?? readString(first, 'message') ?? subStatus)}`);
    }
    const transcriptionUrl = readString(first, 'transcription_url');
    if (!transcriptionUrl)
        throw new TranscriptionError('failed', '厂商转写结果缺少 transcription_url');
    let resultRaw;
    try {
        const res = await ctx.deps.fetchImpl(transcriptionUrl, { redirect: 'manual', signal });
        if (res.status < 200 || res.status >= 300)
            throw new TranscriptionError('failed', `下载转写结果失败（HTTP ${res.status}）`);
        resultRaw = await res.text();
    }
    catch (err) {
        if (err instanceof TranscriptionError)
            throw err;
        throw toNetworkError(err, '下载转写结果失败');
    }
    try {
        return normalizeAliyunResult(JSON.parse(resultRaw), taskId);
    }
    catch {
        throw new TranscriptionError('failed', '下载转写结果失败（响应不是有效 JSON）');
    }
}
async function transcribeByTask(ctx, apiKey, fileUrl, input, taskId) {
    const resolvedTaskId = taskId ?? await submitAsrTask(ctx, apiKey, fileUrl, input.signal);
    input.onPhase?.('queued');
    const deadline = Date.now() + ctx.config.pollTimeoutMs;
    let sawTranscribing = false;
    for (;;) {
        assertNotAborted(input.signal);
        const statusJson = await asJson(await dashscopeRequest(ctx, `/tasks/${encodeURIComponent(resolvedTaskId)}`, apiKey, { method: 'GET', signal: input.signal }), '查询转写任务失败');
        const { state, message } = parseAliyunTaskStatus(statusJson);
        if (state === 'succeeded')
            return downloadTaskResult(ctx, statusJson, resolvedTaskId, input.signal);
        if (state === 'failed')
            throw new TranscriptionError('failed', message ?? '厂商转写任务失败');
        if (!sawTranscribing && state === 'transcribing') {
            sawTranscribing = true;
            input.onPhase?.('transcribing');
        }
        if (Date.now() >= deadline)
            throw new TranscriptionError('timeout', `云端转写等待超过 ${Math.round(ctx.config.pollTimeoutMs / 60000)} 分钟（任务 ID ${resolvedTaskId}）`);
        if (!await sleepAbortable(ctx.config.pollIntervalMs, input.signal))
            throw new TranscriptionError('failed', '转写已取消', 'aborted');
    }
}
async function transcribeWithFlash(ctx, apiKey, input, ext) {
    const bytes = await readSliceSafe(ctx.deps, input.filePath, 0, input.fileSizeBytes, input.signal, '文件已移动或删除');
    const mime = ext === '.mp3' ? 'audio/mpeg' : `audio/${ext.slice(1)}`;
    const dataUrl = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
    const flashJson = asRecord(await asJson(await dashscopeRequest(ctx, FLASH_GENERATION_PATH, apiKey, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-DashScope-SSE': 'disable' },
        signal: input.signal,
        body: JSON.stringify({
            model: FLASH_MODEL_ID,
            input: { messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: dataUrl } }] }] },
            parameters: { format: ext.slice(1), sample_rate: '16000' }
        })
    }), 'Fun-ASR-Flash 直传失败'));
    input.onPhase?.('transcribing');
    return normalizeAliyunResult(asRecord(flashJson.output), readString(flashJson, 'request_id') ?? 'fun-asr-flash');
}
export function createAliyunFunAsrProvider(deps) {
    const ctx = { deps, config: { ...ALIYUN_FUNASR_DEFAULT_CONFIG, ...deps.config } };
    return {
        id: PROVIDER_ID,
        limits: PROVIDER_LIMITS[PROVIDER_ID],
        async transcribeFile(input) {
            const apiKey = deps.credentials.get(PROVIDER_ID, 'apiKey');
            if (!apiKey) {
                throw new TranscriptionError('failed', `前往设置配置${TRANSCRIPTION_PROVIDER_LABELS[PROVIDER_ID]}凭证（DashScope API Key）`, 'credential_missing');
            }
            assertNotAborted(input.signal);
            input.onPhase?.('uploading');
            if (input.fileSizeBytes > PROVIDER_LIMITS[PROVIDER_ID].maxBytes) {
                throw new TranscriptionError('failed', `音频超过阿里百炼 fun-asr 2GB 限额（实际 ${(input.fileSizeBytes / 1024 / 1024).toFixed(1)}MB）`);
            }
            const ext = (input.fileName.match(/\.[a-z0-9]+$/i)?.[0] ?? '.mp3').toLowerCase();
            const outFileName = `audio${ext}`;
            await readSliceSafe(deps, input.filePath, 0, Math.min(1, input.fileSizeBytes), input.signal, '文件已移动或删除');
            try {
                const pending = deps.pending?.();
                if (pending)
                    return await transcribeByTask(ctx, apiKey, null, input, pending);
                const fileUrl = await uploadViaVendorPolicy(ctx, apiKey, { filePath: input.filePath, byteLength: input.fileSizeBytes, outFileName }, input.signal);
                return await transcribeByTask(ctx, apiKey, fileUrl, input);
            }
            catch (err) {
                const canFallback = input.durationMs != null && input.durationMs <= ctx.config.flashMaxDurationMs;
                if (!canFallback || !isVendorPolicyUnavailable(err))
                    throw err;
                return await transcribeWithFlash(ctx, apiKey, input, ext);
            }
        }
    };
}
