// P02-W17 · doc-worker v1.3.7 main/services/transcription/aliyunFunAsr.js — persist and resume task id after acceptance.
/**
 * 阿里云百炼 Fun-ASR provider 客户端（spec-音频转写云端ASR · 厂商 B）。
 *
 * 形态：X-DashScope-Async 异步任务提交 + 轮询；鉴权 DashScope API Key（Bearer，BYOK）。
 * 音频输入（红线：不做 doc-worker 自建 OSS，走厂商托管直传）：
 *   - 主路径（所有时长）：文件上传凭证接口（getPolicy）→ 流式直传厂商临时存储
 *     （48h 时效）→ oss:// 引用提交 fun-asr。只有 fun-asr 的 parameters 带
 *     diarization_enabled，能守住「说话人分离始终开启」的红线。
 *   - 兜底（仅凭证接口不可用且 ≤5min）：Fun-ASR-Flash 同步 Base64 直传。该接口
 *     参数表里没有 diarization_enabled，产出无 speaker 标签——不得当主路径。
 *
 * 红线落点：
 * - 说话人分离始终开启：diarization_enabled: true，不提供开关；
 * - special_word_filter 显式关闭（默认敏感词表会把匹配词替换为 `*`，法律转写不可接受）；
 * - 出站最小化：仅音频与转写必需参数，案件元数据不出站；
 * - HTTP 全经注入的 fetchImpl（单测 mock，零真实调用）。
 *
 * 本模块不 import electron，可被 node --test 直测；组装根见 transcriptionService.ts。
 */
import { Buffer } from 'node:buffer';
import { PROVIDER_LIMITS, TRANSCRIPTION_PROVIDER_LABELS, TranscriptionError, createMultipartBoundary, createMultipartStreamingBody, sleepAbortable, toNetworkError } from './transcriptionProvider.shared.js';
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
/**
 * 显式关闭系统敏感词过滤。
 * 契约要求：fun-asr 调用必须携带该参数（缺省会启用默认敏感词表，匹配词替换为等长 `*`）。
 * 传参形态为 provider-apis.md「实现前必须复核清单」第 2 项——接入实测按官方文档回填，
 * 单测断言字段显式存在且不被缺省。
 */
export const ALIYUN_SPECIAL_WORD_FILTER_DISABLED = {
    system_default_filter: false
};
/** Flash 同步直传的端点（多模态 generation，不是异步的 transcription 端点） */
const FLASH_GENERATION_PATH = '/services/aigc/multimodal-generation/generation';
/**
 * Flash 模型 ID。必须用官方快照名：裸名 `fun-asr-flash` 会被服务端回 400 Model not exist。
 * 快照迭代时改这里（官方文档「语音识别概述」的模型 ID 表）。
 */
const FLASH_MODEL_ID = 'fun-asr-flash-2026-06-15';
function assertNotAborted(signal) {
    if (signal.aborted) {
        throw new TranscriptionError('failed', '转写已取消', 'aborted');
    }
}
function asRecord(value) {
    return typeof value === 'object' && value !== null ? value : {};
}
/** 厂商上传凭证接口不可用（唯一允许降级到 Flash 兜底的错误） */
function isVendorPolicyUnavailable(err) {
    return err instanceof TranscriptionError && err.code === 'vendor_policy_unavailable';
}
function readString(obj, key) {
    const v = obj[key];
    return typeof v === 'string' ? v : undefined;
}
async function asJson(response, failPrefix) {
    const raw = await response.text();
    if (response.status === 401 || response.status === 403) {
        throw new TranscriptionError('failed', '凭证已失效，请重新配置', 'credential_invalid');
    }
    if (response.status < 200 || response.status >= 300) {
        const code = readString(asRecord(JSON_SAFE_TRY(raw)), 'code');
        const message = readString(asRecord(JSON_SAFE_TRY(raw)), 'message') ??
            (code ? `code=${code}` : undefined) ??
            raw.slice(0, 200);
        throw new TranscriptionError('failed', `${failPrefix}（HTTP ${response.status}：${message}）`);
    }
    try {
        return JSON.parse(raw);
    }
    catch {
        throw new TranscriptionError('failed', `${failPrefix}（响应不是有效 JSON）`);
    }
}
function JSON_SAFE_TRY(raw) {
    try {
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
/**
 * 转写结果 JSON 归一化。
 *
 * 两个来源结构完全不同，都要吃：
 * - 异步任务结果文件（fun-asr）：`transcripts[].text` + `transcripts[].sentences[]`；
 * - Flash 同步响应（fun-asr-flash）：`output.text` + `output.sentence`（单句），
 *   `output.sentences[]` 仅在开启说话人分离时出现。
 *
 * 段落统一成 begin_time/end_time（毫秒）+ speaker_id 分离标签，解析保持宽松。
 */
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
        const sentences = Array.isArray(t.sentences) ? t.sentences : [];
        for (const sRaw of sentences)
            pushSentenceSegment(segments, sRaw);
    }
    // Flash 同步响应没有 transcripts：整段文本在 text，句子在 sentence / sentences
    if (transcripts.length === 0) {
        const directText = readString(root, 'text');
        if (directText)
            fullTexts.push(directText);
        const single = asRecord(root.sentence);
        if (Object.keys(single).length > 0)
            pushSentenceSegment(segments, single);
        const many = Array.isArray(root.sentences) ? root.sentences : [];
        for (const sRaw of many)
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
/** fun-asr 任务参数（说话人分离始终开启 + 敏感词过滤显式关闭——单测断言重点） */
export function buildAliyunTaskParameters() {
    return {
        // 红线：说话人分离始终开启，不提供设置开关（speaker_count 缺省=自动判别）
        diarization_enabled: true,
        special_word_filter: { ...ALIYUN_SPECIAL_WORD_FILTER_DISABLED }
    };
}
/**
 * 厂商错误码 → 律师可读文案。
 *
 * 阿里任务失败时 output.message 常是纯错误码（如 ASR_RESPONSE_HAVE_NO_WORDS）。这个字串
 * 会被写进视频档案与待核清单，律师看了无法判断是「功能坑了」还是「音频本身没声音」。
 * 映射后保留原始码：既说人话，又不丢排障线索。已是自然语言的长句原样透传。
 */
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
export function createAliyunFunAsrProvider(deps) {
    const config = { ...ALIYUN_FUNASR_DEFAULT_CONFIG, ...deps.config };
    async function request(path, apiKey, init) {
        const headers = { Authorization: `Bearer ${apiKey}`, ...(init?.headers ?? {}) };
        try {
            return await deps.fetchImpl(`${config.base}${path}`, { redirect: 'manual', ...init, headers });
        }
        catch (err) {
            if (err instanceof TranscriptionError)
                throw err;
            throw toNetworkError(err, `阿里百炼请求失败（${path}）`);
        }
    }
    /** 长音频：文件上传凭证接口 → 厂商临时存储直传（流式 multipart，不整读），返回 oss:// 引用（48h 时效） */
    async function uploadViaVendorPolicy(apiKey, file, signal) {
        assertNotAborted(signal);
        // 凭证接口是整个阿里链路上唯一「待复核」的外部依赖：这一步的任何失败（HTTP 错误、
        // 报文结构变化、网络不通）都必须归为 vendor_policy_unavailable，否则上层永远看不到
        // 可降级的信号，Flash 兜底形同虚设（真机实测就是被 400 挡住却当成硬失败）。
        // 两个例外原样上抛：401/403 是 Key 本身失效（降级走 Flash 一样 401，掩盖反而更糟）；
        // abort 是用户取消。上传字节阶段的失败同样不降级——凭证已到手说明接口可用，那是网络问题。
        let policyJson;
        try {
            policyJson = asRecord(await asJson(await request(`/uploads?action=getPolicy&model=fun-asr`, apiKey, {
                method: 'GET',
                signal
            }), '获取厂商上传凭证失败'));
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
        // 官方字段名是 x_oss_object_acl / x_oss_forbid_overwrite（不是 permission）。
        // 只在厂商真返回时才往表单里塞：OSS PostObject 的 policy 是「白名单 + 条件」严格校验，
        // 多传一个 policy conditions 里没声明的字段会被判 Extra input fields 直接 403。
        const objectAcl = readString(policy, 'x_oss_object_acl');
        const forbidOverwrite = readString(policy, 'x_oss_forbid_overwrite');
        // 官方未标死类型，数字与字符串两种都接；取不到就跳过体积预检（交给厂商侧裁定）
        const rawMaxSize = policy.max_file_size_mb;
        const maxFileSizeMb = typeof rawMaxSize === 'number'
            ? rawMaxSize
            : Number(readString(policy, 'max_file_size_mb') ?? NaN);
        if (!uploadHost || !uploadDir || !policyBody || !signature || !accessKeyId) {
            // 实测复核项失败即长音频通道不可用（红线：不引入自建 OSS 兜底）
            throw new TranscriptionError('failed', '阿里百炼长音频上传凭证接口不可用（响应缺少上传参数），首发厂商请使用讯飞云或等待接入复核', 'vendor_policy_unavailable');
        }
        // 凭证里带了单文件上限（按模型不同，通常 100MB），超了上传也是白传
        if (Number.isFinite(maxFileSizeMb) && file.byteLength > maxFileSizeMb * 1024 * 1024) {
            throw new TranscriptionError('failed', `音频超过厂商临时存储单文件上限（${maxFileSizeMb}MB，实际 ${(file.byteLength / 1024 / 1024).toFixed(1)}MB），请裁切后再试`);
        }
        const key = `${uploadDir}/${file.outFileName}`;
        // 流式 multipart（m-2）：文件字节逐块读（内存峰值=块大小），Content-Length 精确预算；
        // 读错误归因 file_missing，abort 优先归因取消
        const readChunk = async (offset, length) => {
            try {
                return await deps.readFileSlice(file.filePath, offset, length);
            }
            catch {
                if (signal.aborted)
                    throw new TranscriptionError('failed', '转写已取消', 'aborted');
                throw new TranscriptionError('failed', '文件读取失败', 'file_missing');
            }
        };
        const body = createMultipartStreamingBody({
            boundary: createMultipartBoundary(),
            fields: [
                { name: 'policy', value: policyBody },
                { name: 'signature', value: signature },
                { name: 'OSSAccessKeyId', value: accessKeyId },
                { name: 'key', value: key },
                ...(objectAcl ? [{ name: 'x-oss-object-acl', value: objectAcl }] : []),
                ...(forbidOverwrite ? [{ name: 'x-oss-forbid-overwrite', value: forbidOverwrite }] : []),
                { name: 'success_action_status', value: '200' }
            ],
            file: {
                name: 'file',
                filename: file.outFileName,
                contentType: 'application/octet-stream',
                byteLength: file.byteLength
            },
            readChunk,
            signal
        });
        const uploaded = await deps
            .fetchImpl(uploadHost, { method: 'POST', body, signal })
            .catch((err) => {
            // 流式 body 在传输中被取消时，undici 可能重包原始错误——以 signal 为准归因取消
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
    /** 异步任务提交 + 轮询 + 结果下载（长音频通道） */
    async function transcribeByTask(apiKey, fileUrl, input, taskId) {
        if (!taskId) {
            // 提交前复查（评审 M-1）：OSS 直传完成后若已取消，任务不得提交厂商（未提交零费用红线）。
            // 提交请求本身为原子点不带 signal：中断会造成「费用可能已产生但任务 ID/结果不可得」的不可知态；
            // 提交成功后 onPhase('queued') 置位 submitted，服务层即保证不再 abort。
            assertNotAborted(input.signal);
            const submitJson = asRecord(await asJson(await request('/services/audio/asr/transcription', apiKey, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-DashScope-Async': 'enable',
                    // oss:// 临时引用需显式开启厂商侧解析
                    'X-DashScope-OssResourceResolve': 'enable'
                },
                body: JSON.stringify({
                    model: 'fun-asr',
                    input: { file_urls: [fileUrl] },
                    parameters: buildAliyunTaskParameters()
                })
            }), '提交转写任务失败'));
            taskId = readString(asRecord(submitJson.output), 'task_id');
            if (!taskId) {
                throw new TranscriptionError('failed', '提交转写任务失败（响应缺少 task_id）');
            }
            deps.submitted?.(taskId);
        }
        input.onPhase?.('queued');
        const deadline = Date.now() + config.pollTimeoutMs;
        let sawTranscribing = false;
        for (;;) {
            assertNotAborted(input.signal);
            const statusJson = await asJson(await request(`/tasks/${encodeURIComponent(taskId)}`, apiKey, {
                method: 'GET',
                signal: input.signal
            }), '查询转写任务失败');
            const { state, message } = parseAliyunTaskStatus(statusJson);
            if (state === 'succeeded') {
                const output = asRecord(asRecord(statusJson).output);
                const results = Array.isArray(output.results) ? output.results : [];
                const first = asRecord(results[0]);
                const subStatus = String(readString(first, 'status') ?? 'OK').toUpperCase();
                if (subStatus !== 'OK') {
                    throw new TranscriptionError('failed', `厂商转写子任务失败：${describeAliyunFailure(readString(first, 'code') ?? readString(first, 'message') ?? subStatus)}`);
                }
                const transcriptionUrl = readString(first, 'transcription_url');
                if (!transcriptionUrl) {
                    throw new TranscriptionError('failed', '厂商转写结果缺少 transcription_url');
                }
                let resultRaw;
                try {
                    const resultResponse = await deps.fetchImpl(transcriptionUrl, {
                        redirect: 'manual',
                        signal: input.signal
                    });
                    if (resultResponse.status < 200 || resultResponse.status >= 300) {
                        throw new TranscriptionError('failed', `下载转写结果失败（HTTP ${resultResponse.status}）`);
                    }
                    resultRaw = await resultResponse.text();
                }
                catch (err) {
                    if (err instanceof TranscriptionError)
                        throw err;
                    throw toNetworkError(err, '下载转写结果失败');
                }
                let resultJson;
                try {
                    resultJson = JSON.parse(resultRaw);
                }
                catch {
                    throw new TranscriptionError('failed', '下载转写结果失败（响应不是有效 JSON）');
                }
                return normalizeAliyunResult(resultJson, taskId);
            }
            if (state === 'failed')
                throw new TranscriptionError('failed', message ?? '厂商转写任务失败');
            if (!sawTranscribing && state === 'transcribing') {
                sawTranscribing = true;
                input.onPhase?.('transcribing');
            }
            if (Date.now() >= deadline) {
                throw new TranscriptionError('timeout', `云端转写等待超过 ${Math.round(config.pollTimeoutMs / 60000)} 分钟（任务 ID ${taskId}）`);
            }
            const alive = await sleepAbortable(config.pollIntervalMs, input.signal);
            if (!alive)
                throw new TranscriptionError('failed', '转写已取消', 'aborted');
        }
    }
    /** 全量读取（仅 Flash 兜底通道用；主路径是流式上传，不整读） */
    async function readWholeFile(input) {
        try {
            return await deps.readFileSlice(input.filePath, 0, input.fileSizeBytes);
        }
        catch {
            if (input.signal.aborted)
                throw new TranscriptionError('failed', '转写已取消', 'aborted');
            throw new TranscriptionError('failed', '文件已移动或删除', 'file_missing');
        }
    }
    /**
     * Flash 同步直传（**兜底通道**）。
     *
     * 与异步通道是两个不同的端点与报文（按官方「Fun-ASR-Flash HTTP API」实现）：
     *   POST /services/aigc/multimodal-generation/generation
     *   { model: 'fun-asr-flash-2026-06-15',
     *     input: { messages: [{ role:'user', content:[{ type:'input_audio', input_audio:{ data } }] }] },
     *     parameters: { format, sample_rate } }
     * 响应是 output.text + output.sentence，没有 transcripts[].
     *
     * 重要：该接口的 parameters 里**没有 diarization_enabled**，产出的转写没有说话人
     * 标签。所以它不能当主路径（说话人分离是产品红线），只在厂商上传凭证接口不可用
     * 且音频 ≤5 分钟时兜底。
     */
    async function transcribeWithFlash(apiKey, input, ext) {
        const bytes = await readWholeFile(input);
        // 官方 MIME 表：MP3 → audio/mpeg，WAV → audio/wav
        const mime = ext === '.mp3' ? 'audio/mpeg' : `audio/${ext.slice(1)}`;
        const flashJson = asRecord(await asJson(await request(FLASH_GENERATION_PATH, apiKey, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-DashScope-SSE': 'disable' },
            // 同步直传：取消立即生效，中断残余风险为 ≤5min 音频计费
            signal: input.signal,
            body: JSON.stringify({
                model: FLASH_MODEL_ID,
                input: {
                    messages: [
                        {
                            role: 'user',
                            content: [
                                {
                                    type: 'input_audio',
                                    input_audio: { data: `data:${mime};base64,${toBase64(bytes)}` }
                                }
                            ]
                        }
                    ]
                },
                parameters: { format: ext.slice(1), sample_rate: '16000' }
            })
        }), 'Fun-ASR-Flash 直传失败'));
        const output = asRecord(flashJson.output);
        input.onPhase?.('transcribing');
        return normalizeAliyunResult(output, readString(flashJson, 'request_id') ?? 'fun-asr-flash');
    }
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
            // 限额纵深防御（服务层已预检；provider 侧在任何读/出站前二次拦截，文案含数值）
            if (input.fileSizeBytes > PROVIDER_LIMITS[PROVIDER_ID].maxBytes) {
                throw new TranscriptionError('failed', `音频超过阿里百炼 fun-asr 2GB 限额（实际 ${(input.fileSizeBytes / 1024 / 1024).toFixed(1)}MB）`);
            }
            // 出站最小化：不落用户原始文件名（可能含案件元数据）
            const ext = (input.fileName.match(/\.[a-z0-9]+$/i)?.[0] ?? '.mp3').toLowerCase();
            const outFileName = `audio${ext}`;
            // 探针读（file_missing 归因点）：主路径是流式上传，不需要整读
            try {
                await deps.readFileSlice(input.filePath, 0, Math.min(1, input.fileSizeBytes));
            }
            catch {
                if (input.signal.aborted)
                    throw new TranscriptionError('failed', '转写已取消', 'aborted');
                throw new TranscriptionError('failed', '文件已移动或删除', 'file_missing');
            }
            // 主路径：fun-asr 异步任务（getPolicy → 厂商临时存储直传 → 轮询）。
            // 说话人分离是产品红线，而只有 fun-asr（filetrans）的 parameters 里有
            // diarization_enabled；fun-asr-flash 的官方参数表没有该字段，不能当主路径。
            try {
                const pending = deps.pending?.();
                if (pending) return await transcribeByTask(apiKey, null, input, pending);
                const fileUrl = await uploadViaVendorPolicy(apiKey, { filePath: input.filePath, byteLength: input.fileSizeBytes, outFileName }, input.signal);
                return await transcribeByTask(apiKey, fileUrl, input);
            }
            catch (err) {
                // 兜底：上传凭证接口不可用、且音频 ≤5min 时改走 Flash 同步直传。
                // 代价是丢掉说话人分离（档案里没有 speaker 维度），只在主路径不通时使用。
                const canFallbackFlash = input.durationMs != null && input.durationMs <= config.flashMaxDurationMs;
                if (!canFallbackFlash || !isVendorPolicyUnavailable(err))
                    throw err;
                return await transcribeWithFlash(apiKey, input, ext);
            }
        }
    };
}
function toBase64(bytes) {
    return Buffer.from(bytes).toString('base64');
}
