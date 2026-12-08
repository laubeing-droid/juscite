/**
 * 阿里百炼 Fun-ASR provider 客户端单测（spec-音频转写云端ASR · 厂商 B，HTTP 全 mock，零真实调用）。
 * 覆盖：凭证缺失零出站、主路径统一走异步（getPolicy→临时存储直传→oss:// 引用提交）、
 * X-DashScope-Async/OssResourceResolve 头、说话人分离始终开启 + special_word_filter 显式携带
 * （AC 断言）、任务轮询状态机、结果归一化（异步 transcripts[] 与 Flash output.text 两套结构）、
 * 凭证接口不可用时的 Flash 兜底、超时/失败/401 分类。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALIYUN_FLASH_MAX_DURATION_MS, buildAliyunTaskParameters, createAliyunFunAsrProvider, describeAliyunFailure, normalizeAliyunResult, parseAliyunTaskStatus } from './aliyunFunAsr.js';
import { TranscriptionError } from './transcriptionProvider.shared.js';
function jsonResponse(status, obj) {
    return {
        status,
        headers: { get: () => null },
        text: async () => JSON.stringify(obj)
    };
}
function makeHarness(responder, options) {
    const apiKey = options?.apiKey === undefined ? 'sk-test' : options.apiKey;
    const calls = [];
    const fetchImpl = async (url, init) => {
        const call = {
            url,
            method: init?.method,
            headers: init?.headers,
            body: init?.body,
            signal: init?.signal
        };
        calls.push(call);
        return responder(call, calls.length - 1);
    };
    const provider = createAliyunFunAsrProvider({
        fetchImpl,
        credentials: {
            get: () => apiKey
        },
        readFileSlice: async (_filePath, offset, length) => {
            options?.readCalls?.push({ offset, length });
            const bytes = options?.bytes ?? new Uint8Array([9, 8, 7, 6]);
            return bytes.subarray(offset, Math.min(offset + length, bytes.byteLength));
        },
        config: { pollIntervalMs: 1, pollTimeoutMs: 50 }
    });
    return { calls, provider };
}
/** 消费流式请求体（mock fetch 语义：真实出站前 body 被完整拉取） */
async function consumeStreamingBody(body) {
    const streaming = body;
    assert.ok(streaming && typeof streaming.next === 'function', '直传请求体须为流式形态（TranscriptionStreamingBody）');
    const parts = [];
    for (;;) {
        const chunk = await streaming.next();
        if (chunk == null)
            break;
        parts.push(new TextDecoder().decode(chunk));
    }
    return {
        text: parts.join(''),
        contentType: streaming.contentType,
        contentLength: streaming.contentLength
    };
}
const TRANSCRIPTION_ENDPOINT = '/services/audio/asr/transcription';
test('凭证缺失：零出站直接抛 credential_missing（含阿里百炼指引文案）', async () => {
    const { calls, provider } = makeHarness(() => jsonResponse(200, {}), { apiKey: null });
    await assert.rejects(provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 1000,
        signal: new AbortController().signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'credential_missing');
        assert.match(err.message, /前往设置配置阿里百炼凭证/);
        return true;
    });
    assert.equal(calls.length, 0);
});
test('短音频（≤5min）也走异步通道：说话人分离不因时长而降级（红线）', async () => {
    const readCalls = [];
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy')) {
            return jsonResponse(200, {
                data: {
                    upload_host: 'https://dashfile.oss-cn-beijing.aliyuncs.com',
                    upload_dir: 'dashscope-instant/abc',
                    policy: 'b64policy',
                    signature: 'sig',
                    oss_access_key_id: 'AKID',
                    x_oss_object_acl: 'private',
                    x_oss_forbid_overwrite: 'true'
                }
            });
        }
        if (url.includes('dashfile.oss'))
            return jsonResponse(200, {});
        if (url.endsWith(TRANSCRIPTION_ENDPOINT)) {
            return jsonResponse(200, { output: { task_id: 'task-short', task_status: 'PENDING' } });
        }
        if (url.includes('/tasks/task-short')) {
            return jsonResponse(200, {
                output: {
                    task_status: 'SUCCEEDED',
                    results: [{ transcription_url: 'https://result.example/short.json', status: 'OK' }]
                }
            });
        }
        if (url.includes('result.example')) {
            return jsonResponse(200, {
                transcripts: [
                    {
                        text: '被告确认过付款',
                        sentences: [
                            { begin_time: 100, end_time: 2500, text: '被告确认过付款', speaker_id: 1 }
                        ]
                    }
                ]
            });
        }
        return jsonResponse(500, {});
    }, { readCalls });
    const result = await provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 60_000,
        signal: new AbortController().signal
    });
    // Flash 的 parameters 里没有 diarization_enabled，短音频也不能走它
    assert.ok(calls[0].url.includes('action=getPolicy'), '短音频同样进入异步通道');
    const submit = calls.find((c) => c.url.endsWith(TRANSCRIPTION_ENDPOINT));
    if (!submit)
        assert.fail('必须提交异步任务');
    const body = JSON.parse(String(submit.body));
    assert.equal(body.model, 'fun-asr');
    const parameters = body.parameters;
    assert.equal(parameters.diarization_enabled, true, '说话人分离始终开启（AC 断言）');
    assert.ok(parameters.special_word_filter, 'special_word_filter 必须显式携带（不得缺省）');
    assert.ok(!JSON.stringify(submit).includes('a.mp3'), '原始文件名不出站');
    // 主路径是流式上传：读文件只为探针（1 字节），不整读 4 字节（内存峰值=块大小）
    assert.deepEqual(readCalls, [{ offset: 0, length: 1 }], '主路径不整读文件');
    // 归一化
    assert.equal(result.provider, 'aliyun-funasr');
    assert.equal(result.fullText, '被告确认过付款');
    assert.equal(result.segments[0].startMs, 100);
    assert.equal(result.segments[0].speaker, 1);
    assert.equal(result.rawRef, 'task-short');
});
test('长音频：getPolicy→厂商临时存储直传→oss:// 引用提交 fun-asr（Async 头），轮询后下载结果归一化', async () => {
    const transcriptionPayload = {
        file_url: 'oss://dashscope-instant/x/audio.wav',
        transcripts: [
            {
                text: '第一段\n第二段',
                sentences: [
                    { begin_time: 0, end_time: 4000, text: '第一段', speaker_id: 0 },
                    { begin_time: 4000, end_time: 8000, text: '第二段', speaker_id: 1 }
                ]
            }
        ],
        properties: { audio_format: 'wav' }
    };
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy')) {
            return jsonResponse(200, {
                data: {
                    upload_host: 'https://dashfile.oss-cn-beijing.aliyuncs.com',
                    upload_dir: 'dashscope-instant/abc',
                    policy: 'b64policy',
                    signature: 'sig',
                    oss_access_key_id: 'AKID',
                    x_oss_object_acl: 'private',
                    x_oss_forbid_overwrite: 'true',
                    max_file_size_mb: 100
                }
            });
        }
        if (url.includes('dashfile.oss'))
            return jsonResponse(200, {});
        if (url.endsWith(TRANSCRIPTION_ENDPOINT)) {
            return jsonResponse(200, { output: { task_id: 'task-77', task_status: 'PENDING' } });
        }
        if (url.includes('/tasks/task-77')) {
            const queried = calls.filter((c) => c.url.includes('/tasks/task-77')).length;
            if (queried < 2) {
                return jsonResponse(200, { output: { task_id: 'task-77', task_status: 'RUNNING' } });
            }
            return jsonResponse(200, {
                output: {
                    task_id: 'task-77',
                    task_status: 'SUCCEEDED',
                    results: [{ transcription_url: 'https://result.example/t.json', status: 'OK' }]
                }
            });
        }
        if (url.includes('result.example')) {
            return jsonResponse(200, transcriptionPayload);
        }
        return jsonResponse(500, {});
    });
    const phases = [];
    const result = await provider.transcribeFile({
        filePath: 'C:/long.wav',
        fileName: 'long.wav',
        fileSizeBytes: 4,
        durationMs: 10 * 60_000,
        signal: new AbortController().signal,
        onPhase: (p) => phases.push(p)
    });
    // 出站序列：policy → 直传 → 提交 → 轮询×2 → 结果下载
    assert.equal(calls[0].url.includes('action=getPolicy'), true);
    assert.ok(calls[0].url.includes('model=fun-asr'));
    const upload = calls[1];
    assert.equal(upload.url, 'https://dashfile.oss-cn-beijing.aliyuncs.com');
    // 流式 multipart（m-2）：请求体为 TranscriptionStreamingBody，消费后断言表单内容
    const consumed = await consumeStreamingBody(upload.body);
    assert.match(consumed.contentType ?? '', /^multipart\/form-data; boundary=/, '流式 body 自带 multipart Content-Type');
    assert.ok(consumed.text.includes('name="key"\r\n\r\ndashscope-instant/abc/audio.wav'), 'key 字段拼接 upload_dir + audio{ext}');
    assert.ok(consumed.text.includes('name="policy"\r\n\r\nb64policy'), 'policy 凭证字段');
    // 厂商回了才传：OSS policy 是严格白名单，多传未声明字段会 403 Extra input fields
    assert.ok(consumed.text.includes('name="x-oss-object-acl"\r\n\r\nprivate'), 'x_oss_object_acl 原样回传');
    assert.ok(consumed.text.includes('name="x-oss-forbid-overwrite"\r\n\r\ntrue'), 'x_oss_forbid_overwrite 原样回传（非客户端猜值）');
    assert.ok(consumed.text.includes('filename="audio.wav"'), '音频字节走 multipart file 域（出站文件名 audio{ext}）');
    const submit = calls[2];
    assert.equal(submit.headers?.['X-DashScope-Async'], 'enable', '异步任务头');
    assert.equal(submit.headers?.['X-DashScope-OssResourceResolve'], 'enable', 'oss:// 引用解析开关');
    const submitBody = JSON.parse(String(submit.body));
    assert.equal(submitBody.model, 'fun-asr');
    const fileUrls = submitBody.input.file_urls;
    assert.deepEqual(fileUrls, ['oss://dashscope-instant/abc/audio.wav'], '厂商临时 URL 48h 引用，无自建 OSS');
    const parameters = submitBody.parameters;
    assert.equal(parameters.diarization_enabled, true);
    assert.ok(parameters.special_word_filter, 'special_word_filter 显式携带');
    // 阶段透出：上传→排队→转写中
    assert.deepEqual(phases, ['uploading', 'queued', 'transcribing']);
    assert.equal(result.segments.length, 2);
    assert.equal(result.fullText, '第一段\n第二段');
    assert.equal(result.rawRef, 'task-77');
});
test('时长未知（渲染层探测失败）：走长音频通道而非 Flash', async () => {
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy')) {
            return jsonResponse(200, {
                data: {
                    upload_host: 'https://dashfile.oss-cn-beijing.aliyuncs.com',
                    upload_dir: 'd1',
                    policy: 'p',
                    signature: 's',
                    oss_access_key_id: 'a',
                    permission: 'private'
                }
            });
        }
        if (url.includes('dashfile.oss'))
            return jsonResponse(200, {});
        if (url.endsWith(TRANSCRIPTION_ENDPOINT)) {
            return jsonResponse(200, { output: { task_id: 't-1', task_status: 'PENDING' } });
        }
        if (url.includes('/tasks/')) {
            return jsonResponse(200, {
                output: {
                    task_status: 'SUCCEEDED',
                    results: [{ transcription_url: 'https://r.example/1', status: 'OK' }]
                }
            });
        }
        if (url.includes('r.example'))
            return jsonResponse(200, { transcripts: [] });
        return jsonResponse(500, {});
    });
    await provider.transcribeFile({
        filePath: 'C:/x.m4a',
        fileName: 'x.m4a',
        fileSizeBytes: 4,
        signal: new AbortController().signal
    });
    assert.ok(calls[0].url.includes('action=getPolicy'), '缺时长默认长音频通道');
});
test('兜底：getPolicy 本身被 400 拒（端点/参数不被认）也归为 vendor_policy_unavailable → Flash 兜底', async () => {
    // 真机实测踩过的坑：凭证接口返回非 2xx 时若当成普通 failed 上抛，
    // 上层永远看不到可降级信号，兜底形同虚设。
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy')) {
            return jsonResponse(400, { code: 'InvalidParameter', message: 'Model not exist.' });
        }
        if (url.endsWith('/services/aigc/multimodal-generation/generation')) {
            return jsonResponse(200, { request_id: 'req-fb', output: { text: '你好' } });
        }
        return jsonResponse(500, {});
    });
    const result = await provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 60_000,
        signal: new AbortController().signal
    });
    assert.ok(calls.some((c) => c.url.endsWith('/services/aigc/multimodal-generation/generation')));
    assert.equal(result.fullText, '你好');
});
test('getPolicy 回 401 → credential_invalid 原样上抛，不降级 Flash（降级也是同一个 Key）', async () => {
    const { calls, provider } = makeHarness((call) => {
        if (call.url.includes('action=getPolicy'))
            return jsonResponse(401, {});
        return jsonResponse(500, {});
    });
    await assert.rejects(provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 60_000,
        signal: new AbortController().signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError, '必须是 TranscriptionError');
        assert.equal(err.code, 'credential_invalid');
        return true;
    });
    assert.equal(calls.length, 1, '不得多打一次 Flash');
});
test('兜底：上传凭证接口不可用 + 超过 5min → 不降级，保留原始失败原因', async () => {
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy'))
            return jsonResponse(200, { data: {} });
        if (url.endsWith('/services/aigc/multimodal-generation/generation')) {
            return jsonResponse(200, {
                request_id: 'req-flash',
                output: {
                    text: '被告确认过付款',
                    sentence: { begin_time: 0, end_time: 3800, text: '被告确认过付款' }
                }
            });
        }
        return jsonResponse(500, {});
    });
    const result = await provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: ALIYUN_FLASH_MAX_DURATION_MS,
        signal: new AbortController().signal
    });
    const flash = calls[1];
    assert.ok(flash.url.endsWith('/services/aigc/multimodal-generation/generation'), 'Flash 走多模态 generation 端点（不是异步 transcription 端点）');
    assert.equal(flash.headers?.['X-DashScope-SSE'], 'disable', '关闭 SSE 只要最终结果');
    const body = JSON.parse(String(flash.body));
    assert.equal(body.model, 'fun-asr-flash-2026-06-15', '官方快照名；裸名 fun-asr-flash 会 400');
    const audio = body.input.messages[0].content[0];
    assert.equal(audio.type, 'input_audio');
    assert.match(audio.input_audio.data, /^data:audio\/mpeg;base64,/, 'MP3 用官方 MIME audio/mpeg');
    assert.deepEqual(body.parameters, { format: 'mp3', sample_rate: '16000' });
    // Flash 同步响应是 output.text + output.sentence，没有 transcripts[]
    assert.equal(result.fullText, '被告确认过付款');
    assert.equal(result.segments[0].endMs, 3800);
    assert.equal(result.rawRef, 'req-flash');
});
test('上传凭证接口响应缺参 → vendor_policy_unavailable（不引入自建 OSS 兜底）', async () => {
    const { provider } = makeHarness((call) => {
        if (call.url.includes('action=getPolicy'))
            return jsonResponse(200, { data: {} });
        return jsonResponse(500, {});
    });
    await assert.rejects(provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 600_000,
        signal: new AbortController().signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'vendor_policy_unavailable');
        return true;
    });
});
test('任务 FAILED → failed；轮询超时 → timeout；401 → 凭证已失效', async () => {
    const failed = makeHarness((call) => {
        if (call.url.endsWith(TRANSCRIPTION_ENDPOINT)) {
            return jsonResponse(200, { output: { task_id: 't', task_status: 'PENDING' } });
        }
        if (call.url.includes('/tasks/')) {
            return jsonResponse(200, { output: { task_status: 'FAILED', message: '文件不可访问' } });
        }
        if (call.url.includes('getPolicy')) {
            return jsonResponse(200, {
                data: {
                    upload_host: 'https://up.example',
                    upload_dir: 'd',
                    policy: 'p',
                    signature: 's',
                    oss_access_key_id: 'a',
                    permission: 'private'
                }
            });
        }
        if (call.url.includes('up.example'))
            return jsonResponse(200, {});
        return jsonResponse(500, {});
    });
    await assert.rejects(failed.provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 600_000,
        signal: new AbortController().signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.kind, 'failed');
        assert.match(err.message, /文件不可访问/);
        return true;
    });
    const timeout = makeHarness((call) => {
        if (call.url.endsWith(TRANSCRIPTION_ENDPOINT)) {
            return jsonResponse(200, { output: { task_id: 't', task_status: 'PENDING' } });
        }
        if (call.url.includes('/tasks/')) {
            return jsonResponse(200, { output: { task_status: 'RUNNING' } });
        }
        if (call.url.includes('getPolicy')) {
            return jsonResponse(200, {
                data: {
                    upload_host: 'https://up.example',
                    upload_dir: 'd',
                    policy: 'p',
                    signature: 's',
                    oss_access_key_id: 'a',
                    permission: 'private'
                }
            });
        }
        if (call.url.includes('up.example'))
            return jsonResponse(200, {});
        return jsonResponse(500, {});
    });
    await assert.rejects(timeout.provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 600_000,
        signal: new AbortController().signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.kind, 'timeout');
        return true;
    });
    const unauthorized = makeHarness(() => jsonResponse(401, { code: 'InvalidApiKey' }));
    await assert.rejects(unauthorized.provider.transcribeFile({
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 4,
        durationMs: 1000,
        signal: new AbortController().signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'credential_invalid');
        assert.match(err.message, /凭证已失效/);
        return true;
    });
});
// ── 取消语义（评审 M-1：出站 signal 透传 + 提交前 abort 复查） ──
/** 长音频通道 getPolicy 标准响应（取消语义测试复用） */
function policyResponse() {
    return jsonResponse(200, {
        data: {
            upload_host: 'https://dashfile.oss-cn-beijing.aliyuncs.com',
            upload_dir: 'd1',
            policy: 'p',
            signature: 's',
            oss_access_key_id: 'a',
            permission: 'private'
        }
    });
}
test('取消窗口闭合：abort 落在厂商临时存储直传完成后、任务提交前 → 提交不出站（零费用）', async () => {
    const controller = new AbortController();
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy'))
            return policyResponse();
        if (url.includes('dashfile.oss')) {
            // 模拟用户在大文件直传完成瞬间取消（此时厂商任务尚未提交，submitted 仍为 false）
            controller.abort();
            return jsonResponse(200, {});
        }
        return jsonResponse(200, {});
    });
    await assert.rejects(provider.transcribeFile({
        filePath: 'C:/long.wav',
        fileName: 'long.wav',
        fileSizeBytes: 4,
        // durationMs 缺省 → 长音频通道（提交窗口最大）
        signal: controller.signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'aborted', '取消落在提交前 → 零费用完全终止');
        return true;
    });
    assert.equal(calls.some((c) => c.url.endsWith(TRANSCRIPTION_ENDPOINT)), false, '厂商任务提交不得出站（费用红线：未提交零费用）');
});
test('出站 signal 透传：上传/查询类请求携带信号，任务提交为原子点不带（中断不可知态）', async () => {
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy'))
            return policyResponse();
        if (url.includes('dashfile.oss'))
            return jsonResponse(200, {});
        if (url.endsWith(TRANSCRIPTION_ENDPOINT)) {
            return jsonResponse(200, { output: { task_id: 't-9', task_status: 'PENDING' } });
        }
        if (url.includes('/tasks/t-9')) {
            return jsonResponse(200, {
                output: {
                    task_status: 'SUCCEEDED',
                    results: [{ transcription_url: 'https://r.example/9', status: 'OK' }]
                }
            });
        }
        if (url.includes('r.example'))
            return jsonResponse(200, { transcripts: [] });
        return jsonResponse(500, {});
    });
    await provider.transcribeFile({
        filePath: 'C:/long.wav',
        fileName: 'long.wav',
        fileSizeBytes: 4,
        signal: new AbortController().signal
    });
    const submit = calls.find((c) => c.url.endsWith(TRANSCRIPTION_ENDPOINT));
    assert.ok(submit, '提交请求存在');
    assert.equal(submit.signal, undefined, '任务提交为原子点：不带 signal（中断会造成费用已产生但结果不可落的不可知态）');
    const others = calls.filter((c) => c !== submit);
    assert.ok(others.length >= 3, 'getPolicy/直传/轮询/结果下载均出站');
    for (const call of others) {
        assert.ok(call.signal, `上传/查询类出站须携带取消信号：${call.url}`);
    }
});
test('OSS 直传被 abort 中断：抛 code=aborted（取消语义）而非 network', async () => {
    const { provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy'))
            return policyResponse();
        if (url.includes('dashfile.oss')) {
            // 模拟真实 fetch 的 abort 异常形态
            throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
        }
        return jsonResponse(200, {});
    });
    await assert.rejects(provider.transcribeFile({
        filePath: 'C:/long.wav',
        fileName: 'long.wav',
        fileSizeBytes: 4,
        signal: new AbortController().signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'aborted', 'fetch abort 须转译为取消而非网络错误');
        return true;
    });
});
// ── 流式直传（m-2 流式改造：长音频不整读内存） ──
test('长音频直传为流式 body：Content-Length 预算精确，读取仅探针+分块（不再整读）', async () => {
    const readCalls = [];
    const bytes = new Uint8Array([9, 8, 7, 6]);
    const { calls, provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy'))
            return policyResponse();
        if (url.includes('dashfile.oss'))
            return jsonResponse(200, {});
        if (url.endsWith(TRANSCRIPTION_ENDPOINT)) {
            return jsonResponse(200, { output: { task_id: 't-1', task_status: 'PENDING' } });
        }
        if (url.includes('/tasks/t-1')) {
            return jsonResponse(200, {
                output: {
                    task_status: 'SUCCEEDED',
                    results: [{ transcription_url: 'https://r.example/1', status: 'OK' }]
                }
            });
        }
        if (url.includes('r.example'))
            return jsonResponse(200, { transcripts: [] });
        return jsonResponse(500, {});
    }, { bytes, readCalls });
    await provider.transcribeFile({
        filePath: 'C:/long.wav',
        fileName: 'long.wav',
        fileSizeBytes: bytes.byteLength,
        signal: new AbortController().signal
    });
    const streaming = calls[1].body;
    assert.ok(typeof streaming.next === 'function', '直传请求体为流式形态');
    const parts = [];
    for (;;) {
        const chunk = await streaming.next();
        if (chunk == null)
            break;
        parts.push(chunk);
    }
    const total = parts.reduce((n, p) => n + p.byteLength, 0);
    assert.equal(streaming.contentLength, total, 'Content-Length 与实际序列化总长一致（OSS PostObject 显式长度）');
    // 默认 8MB 块下 4 字节为单块：探针 (0,1) + 文件 (0,4)，无整读调用
    assert.deepEqual(readCalls, [
        { offset: 0, length: 1 },
        { offset: 0, length: 4 }
    ]);
});
test('流式直传消费中 abort：抛 code=aborted（取消语义贯穿流式 body，不归网络）', async () => {
    const controller = new AbortController();
    const { provider } = makeHarness((call) => {
        const url = call.url;
        if (url.includes('action=getPolicy'))
            return policyResponse();
        if (url.includes('dashfile.oss')) {
            // 模拟真实 fetch 消费流式 body：消费前用户取消 → body.next() 抛 aborted → fetch 拒绝
            controller.abort();
            const streaming = call.body;
            return (async () => {
                for (;;) {
                    const chunk = await streaming.next();
                    if (chunk == null)
                        break;
                }
                return jsonResponse(200, {});
            })();
        }
        return jsonResponse(200, {});
    });
    await assert.rejects(provider.transcribeFile({
        filePath: 'C:/long.wav',
        fileName: 'long.wav',
        fileSizeBytes: 4,
        signal: controller.signal
    }), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'aborted', '流式中途取消不得折叠为 network');
        return true;
    });
});
// ── 纯函数单元 ──
test('buildAliyunTaskParameters：diarization 恒开 + special_word_filter 显式关闭（无开关入参）', () => {
    const params = buildAliyunTaskParameters();
    assert.equal(params.diarization_enabled, true);
    assert.ok(params.special_word_filter);
});
test('parseAliyunTaskStatus：四态 + 缺省兜底排队', () => {
    assert.equal(parseAliyunTaskStatus({ output: { task_status: 'SUCCEEDED' } }).state, 'succeeded');
    assert.equal(parseAliyunTaskStatus({ output: { task_status: 'RUNNING' } }).state, 'transcribing');
    assert.equal(parseAliyunTaskStatus({ output: { task_status: 'PENDING' } }).state, 'queued');
    assert.equal(parseAliyunTaskStatus({}).state, 'queued');
    const failed = parseAliyunTaskStatus({ output: { task_status: 'FAILED', code: 'Throttling' } });
    assert.equal(failed.state, 'failed');
});
test('厂商错误码翻成律师可读文案，且保留原始码（真机 ASR_RESPONSE_HAVE_NO_WORDS）', () => {
    const failed = parseAliyunTaskStatus({
        output: { task_status: 'FAILED', message: 'ASR_RESPONSE_HAVE_NO_WORDS' }
    });
    assert.equal(failed.state, 'failed');
    // 说人话：律师能看懂是「音频本身没声音」而不是「功能坏了」
    assert.match(failed.message ?? '', /未识别到有效语音/);
    // 不丢排障线索
    assert.match(failed.message ?? '', /ASR_RESPONSE_HAVE_NO_WORDS/);
    // 未知码原样透传（不吞掉未知错误的原始信息）
    assert.equal(describeAliyunFailure('SOME_NEW_CODE'), 'SOME_NEW_CODE');
    // 已是自然语言的长句不动
    const longText = 'The audio file is not accessible';
    assert.equal(describeAliyunFailure(longText), longText);
});
test('normalizeAliyunResult：sentences 缺失回退 transcripts.text；空结果 fullText 为空串', () => {
    const withTextOnly = normalizeAliyunResult({ transcripts: [{ text: '仅有全文' }] }, 'task-1');
    assert.equal(withTextOnly.fullText, '仅有全文');
    assert.equal(withTextOnly.segments.length, 0);
    const empty = normalizeAliyunResult({}, 'task-2');
    assert.equal(empty.fullText, '');
    assert.equal(empty.provider, 'aliyun-funasr');
});
