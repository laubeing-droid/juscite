/**
 * 阿里百炼 Fun-ASR provider 客户端单测（spec-音频转写云端ASR · 厂商 B，HTTP 全 mock，零真实调用）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALIYUN_FLASH_MAX_DURATION_MS, buildAliyunTaskParameters, createAliyunFunAsrProvider, describeAliyunFailure, normalizeAliyunResult, parseAliyunTaskStatus } from './aliyunFunAsr.js';
import { TranscriptionError } from './transcriptionProvider.shared.js';
const TRANSCRIPTION_ENDPOINT = '/services/audio/asr/transcription';
const FLASH_ENDPOINT = '/services/aigc/multimodal-generation/generation';
const OSS_HOST = 'https://dashfile.oss-cn-beijing.aliyuncs.com';
function jsonResponse(status, obj) {
    return { status, headers: { get: () => null }, text: async () => JSON.stringify(obj) };
}
function policyResponse(extra = {}) {
    return jsonResponse(200, {
        data: { upload_host: OSS_HOST, upload_dir: 'dashscope-instant/abc', policy: 'b64policy', signature: 'sig', oss_access_key_id: 'AKID', ...extra }
    });
}
function makeHarness(responder, options) {
    const apiKey = options?.apiKey === undefined ? 'test-api-key' : options.apiKey;
    const calls = [];
    const fetchImpl = async (url, init) => {
        const call = { url, method: init?.method, headers: init?.headers, body: init?.body, signal: init?.signal };
        calls.push(call);
        return responder(call, calls.length - 1);
    };
    const provider = createAliyunFunAsrProvider({
        fetchImpl,
        credentials: { get: () => apiKey },
        readFileSlice: async (_filePath, offset, length) => {
            options?.readCalls?.push({ offset, length });
            const bytes = options?.bytes ?? new Uint8Array([9, 8, 7, 6]);
            return bytes.subarray(offset, Math.min(offset + length, bytes.byteLength));
        },
        config: { pollIntervalMs: 1, pollTimeoutMs: 50 }
    });
    return { calls, provider };
}
function audioInput(overrides = {}) {
    return { filePath: 'C:/a.mp3', fileName: 'a.mp3', fileSizeBytes: 4, durationMs: 60_000, signal: new AbortController().signal, ...overrides };
}
function expectTxError(promise, check) {
    return assert.rejects(promise, (err) => {
        assert.ok(err instanceof TranscriptionError);
        check(err);
        return true;
    });
}
function asyncResponder(opts = {}) {
    const taskId = opts.taskId ?? 't-1';
    return (call) => {
        const url = call.url;
        if (url.includes('action=getPolicy'))
            return opts.onPolicy ? opts.onPolicy(call) : policyResponse(opts.policyExtra);
        if (url.includes('dashfile.oss'))
            return opts.onUpload ? opts.onUpload(call) : jsonResponse(200, {});
        if (url.endsWith(TRANSCRIPTION_ENDPOINT))
            return jsonResponse(200, { output: { task_id: taskId, task_status: 'PENDING' } });
        if (url.includes(`/tasks/${taskId}`))
            return opts.onPoll ? opts.onPoll(call) : jsonResponse(200, { output: { task_id: taskId, task_status: 'SUCCEEDED', results: [{ transcription_url: 'https://result.example/t.json', status: 'OK' }] } });
        if (url.includes('result.example'))
            return jsonResponse(200, opts.result ?? { transcripts: [] });
        return jsonResponse(500, {});
    };
}
async function consumeStreamingBody(body) {
    assert.ok(body && typeof body.next === 'function', '直传请求体须为流式形态（TranscriptionStreamingBody）');
    const chunks = [];
    for (;;) {
        const chunk = await body.next();
        if (chunk == null)
            break;
        chunks.push(chunk);
    }
    return {
        text: chunks.map((c) => new TextDecoder().decode(c)).join(''),
        totalBytes: chunks.reduce((n, p) => n + p.byteLength, 0),
        contentType: body.contentType,
        contentLength: body.contentLength
    };
}
test('凭证缺失：零出站直接抛 credential_missing（含阿里百炼指引文案）', async () => {
    const { calls, provider } = makeHarness(() => jsonResponse(200, {}), { apiKey: null });
    await expectTxError(provider.transcribeFile(audioInput({ durationMs: 1000 })), (err) => {
        assert.equal(err.code, 'credential_missing');
        assert.match(err.message, /前往设置配置阿里百炼凭证/);
    });
    assert.equal(calls.length, 0);
});
test('短音频（≤5min）也走异步通道：说话人分离不因时长而降级（红线）', async () => {
    const readCalls = [];
    const { calls, provider } = makeHarness(asyncResponder({
        taskId: 'task-short',
        policyExtra: { x_oss_object_acl: 'private', x_oss_forbid_overwrite: 'true' },
        result: { transcripts: [{ text: '被告确认过付款', sentences: [{ begin_time: 100, end_time: 2500, text: '被告确认过付款', speaker_id: 1 }] }] }
    }), { readCalls });
    const result = await provider.transcribeFile(audioInput());
    assert.ok(calls[0].url.includes('action=getPolicy'), '短音频同样进入异步通道');
    const submit = calls.find((c) => c.url.endsWith(TRANSCRIPTION_ENDPOINT));
    assert.ok(submit, '必须提交异步任务');
    const body = JSON.parse(String(submit.body));
    assert.equal(body.model, 'fun-asr');
    assert.equal(body.parameters.diarization_enabled, true, '说话人分离始终开启（AC 断言）');
    assert.ok(body.parameters.special_word_filter, 'special_word_filter 必须显式携带（不得缺省）');
    assert.ok(!JSON.stringify(submit).includes('a.mp3'), '原始文件名不出站');
    assert.deepEqual(readCalls, [{ offset: 0, length: 1 }], '主路径不整读文件');
    assert.equal(result.provider, 'aliyun-funasr');
    assert.equal(result.fullText, '被告确认过付款');
    assert.equal(result.segments[0].startMs, 100);
    assert.equal(result.segments[0].speaker, 1);
    assert.equal(result.rawRef, 'task-short');
});
test('长音频：getPolicy→厂商临时存储直传→oss:// 引用提交 fun-asr（Async 头），轮询后下载结果归一化', async () => {
    let pollCount = 0;
    const payload = {
        file_url: 'oss://dashscope-instant/x/audio.wav',
        transcripts: [{ text: '第一段\n第二段', sentences: [{ begin_time: 0, end_time: 4000, text: '第一段', speaker_id: 0 }, { begin_time: 4000, end_time: 8000, text: '第二段', speaker_id: 1 }] }],
        properties: { audio_format: 'wav' }
    };
    const { calls, provider } = makeHarness(asyncResponder({
        taskId: 'task-77',
        policyExtra: { x_oss_object_acl: 'private', x_oss_forbid_overwrite: 'true', max_file_size_mb: 100 },
        onPoll: () => ++pollCount < 2
            ? jsonResponse(200, { output: { task_id: 'task-77', task_status: 'RUNNING' } })
            : jsonResponse(200, { output: { task_id: 'task-77', task_status: 'SUCCEEDED', results: [{ transcription_url: 'https://result.example/t.json', status: 'OK' }] } }),
        result: payload
    }));
    const phases = [];
    const result = await provider.transcribeFile(audioInput({ filePath: 'C:/long.wav', fileName: 'long.wav', durationMs: 10 * 60_000, onPhase: (p) => phases.push(p) }));
    assert.ok(calls[0].url.includes('action=getPolicy') && calls[0].url.includes('model=fun-asr'));
    assert.equal(calls[1].url, OSS_HOST);
    const consumed = await consumeStreamingBody(calls[1].body);
    assert.match(consumed.contentType ?? '', /^multipart\/form-data; boundary=/);
    assert.ok(consumed.text.includes('name="key"\r\n\r\ndashscope-instant/abc/audio.wav'));
    assert.ok(consumed.text.includes('name="policy"\r\n\r\nb64policy'));
    assert.ok(consumed.text.includes('name="x-oss-object-acl"\r\n\r\nprivate'));
    assert.ok(consumed.text.includes('name="x-oss-forbid-overwrite"\r\n\r\ntrue'));
    assert.ok(consumed.text.includes('filename="audio.wav"'));
    const submit = calls[2];
    assert.equal(submit.headers?.['X-DashScope-Async'], 'enable');
    assert.equal(submit.headers?.['X-DashScope-OssResourceResolve'], 'enable');
    const submitBody = JSON.parse(String(submit.body));
    assert.equal(submitBody.model, 'fun-asr');
    assert.deepEqual(submitBody.input.file_urls, ['oss://dashscope-instant/abc/audio.wav']);
    assert.equal(submitBody.parameters.diarization_enabled, true);
    assert.ok(submitBody.parameters.special_word_filter);
    assert.deepEqual(phases, ['uploading', 'queued', 'transcribing']);
    assert.equal(result.segments.length, 2);
    assert.equal(result.fullText, '第一段\n第二段');
    assert.equal(result.rawRef, 'task-77');
});
test('时长未知（渲染层探测失败）：走长音频通道而非 Flash', async () => {
    const { calls, provider } = makeHarness(asyncResponder());
    await provider.transcribeFile(audioInput({ filePath: 'C:/x.m4a', fileName: 'x.m4a', durationMs: undefined }));
    assert.ok(calls[0].url.includes('action=getPolicy'), '缺时长默认长音频通道');
});
test('兜底：getPolicy 本身被 400 拒（端点/参数不被认）也归为 vendor_policy_unavailable → Flash 兜底', async () => {
    const { calls, provider } = makeHarness((call) => {
        if (call.url.includes('action=getPolicy'))
            return jsonResponse(400, { code: 'InvalidParameter', message: 'Model not exist.' });
        if (call.url.endsWith(FLASH_ENDPOINT))
            return jsonResponse(200, { request_id: 'req-fb', output: { text: '你好' } });
        return jsonResponse(500, {});
    });
    const result = await provider.transcribeFile(audioInput());
    assert.ok(calls.some((c) => c.url.endsWith(FLASH_ENDPOINT)));
    assert.equal(result.fullText, '你好');
});
test('getPolicy 回 401 → credential_invalid 原样上抛，不降级 Flash（降级也是同一个 Key）', async () => {
    const { calls, provider } = makeHarness((call) => call.url.includes('action=getPolicy') ? jsonResponse(401, {}) : jsonResponse(500, {}));
    await expectTxError(provider.transcribeFile(audioInput()), (err) => assert.equal(err.code, 'credential_invalid'));
    assert.equal(calls.length, 1, '不得多打一次 Flash');
});
test('兜底：上传凭证接口不可用 + ≤5min → Flash 同步直传报文与归一化', async () => {
    const { calls, provider } = makeHarness((call) => {
        if (call.url.includes('action=getPolicy'))
            return jsonResponse(200, { data: {} });
        if (call.url.endsWith(FLASH_ENDPOINT))
            return jsonResponse(200, { request_id: 'req-flash', output: { text: '被告确认过付款', sentence: { begin_time: 0, end_time: 3800, text: '被告确认过付款' } } });
        return jsonResponse(500, {});
    });
    const result = await provider.transcribeFile(audioInput({ durationMs: ALIYUN_FLASH_MAX_DURATION_MS }));
    const flash = calls[1];
    assert.ok(flash.url.endsWith(FLASH_ENDPOINT));
    assert.equal(flash.headers?.['X-DashScope-SSE'], 'disable');
    const body = JSON.parse(String(flash.body));
    assert.equal(body.model, 'fun-asr-flash-2026-06-15');
    const audio = body.input.messages[0].content[0];
    assert.equal(audio.type, 'input_audio');
    assert.match(audio.input_audio.data, /^data:audio\/mpeg;base64,/);
    assert.deepEqual(body.parameters, { format: 'mp3', sample_rate: '16000' });
    assert.equal(result.fullText, '被告确认过付款');
    assert.equal(result.segments[0].endMs, 3800);
    assert.equal(result.rawRef, 'req-flash');
});
test('上传凭证接口响应缺参 + 超过 5min → vendor_policy_unavailable（不降级不引入自建 OSS）', async () => {
    const { provider } = makeHarness((call) => call.url.includes('action=getPolicy') ? jsonResponse(200, { data: {} }) : jsonResponse(500, {}));
    await expectTxError(provider.transcribeFile(audioInput({ durationMs: 600_000 })), (err) => assert.equal(err.code, 'vendor_policy_unavailable'));
});
test('任务 FAILED → failed（携带厂商信息）', async () => {
    const { provider } = makeHarness(asyncResponder({
        onPoll: () => jsonResponse(200, { output: { task_status: 'FAILED', message: '文件不可访问' } })
    }));
    await expectTxError(provider.transcribeFile(audioInput({ durationMs: 600_000 })), (err) => {
        assert.equal(err.kind, 'failed');
        assert.match(err.message, /文件不可访问/);
    });
});
test('任务轮询超时 → timeout', async () => {
    const { provider } = makeHarness(asyncResponder({
        onPoll: () => jsonResponse(200, { output: { task_status: 'RUNNING' } })
    }));
    await expectTxError(provider.transcribeFile(audioInput({ durationMs: 600_000 })), (err) => assert.equal(err.kind, 'timeout'));
});
test('401 → credential_invalid（凭证已失效）', async () => {
    const { provider } = makeHarness(() => jsonResponse(401, { code: 'InvalidApiKey' }));
    await expectTxError(provider.transcribeFile(audioInput({ durationMs: 1000 })), (err) => {
        assert.equal(err.code, 'credential_invalid');
        assert.match(err.message, /凭证已失效/);
    });
});
// ── 取消语义（评审 M-1：出站 signal 透传 + 提交前 abort 复查） ──
test('取消窗口闭合：abort 落在厂商临时存储直传完成后、任务提交前 → 提交不出站（零费用）', async () => {
    const controller = new AbortController();
    const { calls, provider } = makeHarness(asyncResponder({
        onUpload: () => {
            controller.abort();
            return jsonResponse(200, {});
        }
    }));
    await expectTxError(provider.transcribeFile(audioInput({ filePath: 'C:/long.wav', fileName: 'long.wav', durationMs: undefined, signal: controller.signal })), (err) => {
        assert.equal(err.code, 'aborted', '取消落在提交前 → 零费用完全终止');
    });
    assert.equal(calls.some((c) => c.url.endsWith(TRANSCRIPTION_ENDPOINT)), false);
});
test('出站 signal 透传：上传/查询类请求携带信号，任务提交为原子点不带（中断不可知态）', async () => {
    const { calls, provider } = makeHarness(asyncResponder({ taskId: 't-9' }));
    await provider.transcribeFile(audioInput({ filePath: 'C:/long.wav', fileName: 'long.wav', durationMs: undefined }));
    const submit = calls.find((c) => c.url.endsWith(TRANSCRIPTION_ENDPOINT));
    assert.ok(submit, '提交请求存在');
    assert.equal(submit.signal, undefined, '任务提交为原子点：不带 signal');
    const others = calls.filter((c) => c !== submit);
    assert.ok(others.length >= 3);
    for (const call of others)
        assert.ok(call.signal, `上传/查询类出站须携带取消信号：${call.url}`);
});
test('OSS 直传被 abort 中断：抛 code=aborted（取消语义）而非 network', async () => {
    const { provider } = makeHarness(asyncResponder({
        onUpload: () => {
            throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
        }
    }));
    await expectTxError(provider.transcribeFile(audioInput({ filePath: 'C:/long.wav', fileName: 'long.wav', durationMs: undefined })), (err) => {
        assert.equal(err.code, 'aborted', 'fetch abort 须转译为取消而非网络错误');
    });
});
// ── 流式直传（m-2 流式改造：长音频不整读内存） ──
test('长音频直传为流式 body：Content-Length 预算精确，读取仅探针+分块（不再整读）', async () => {
    const readCalls = [];
    const bytes = new Uint8Array([9, 8, 7, 6]);
    const { calls, provider } = makeHarness(asyncResponder(), { bytes, readCalls });
    await provider.transcribeFile(audioInput({ filePath: 'C:/long.wav', fileName: 'long.wav', fileSizeBytes: bytes.byteLength, durationMs: undefined }));
    const consumed = await consumeStreamingBody(calls[1].body);
    assert.equal(consumed.contentLength, consumed.totalBytes, 'Content-Length 与实际序列化总长一致');
    assert.deepEqual(readCalls, [{ offset: 0, length: 1 }, { offset: 0, length: 4 }]);
});
test('流式直传消费中 abort：抛 code=aborted（取消语义贯穿流式 body，不归网络）', async () => {
    const controller = new AbortController();
    const { provider } = makeHarness(asyncResponder({
        onUpload: (call) => {
            controller.abort();
            return consumeStreamingBody(call.body).then(() => jsonResponse(200, {}));
        }
    }));
    await expectTxError(provider.transcribeFile(audioInput({ filePath: 'C:/long.wav', fileName: 'long.wav', durationMs: undefined, signal: controller.signal })), (err) => {
        assert.equal(err.code, 'aborted', '流式中途取消不得折叠为 network');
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
    assert.equal(parseAliyunTaskStatus({ output: { task_status: 'FAILED', code: 'Throttling' } }).state, 'failed');
});
test('厂商错误码翻成律师可读文案，且保留原始码（真机 ASR_RESPONSE_HAVE_NO_WORDS）', () => {
    const failed = parseAliyunTaskStatus({ output: { task_status: 'FAILED', message: 'ASR_RESPONSE_HAVE_NO_WORDS' } });
    assert.equal(failed.state, 'failed');
    assert.match(failed.message ?? '', /未识别到有效语音/);
    assert.match(failed.message ?? '', /ASR_RESPONSE_HAVE_NO_WORDS/);
    assert.equal(describeAliyunFailure('SOME_NEW_CODE'), 'SOME_NEW_CODE');
    assert.equal(describeAliyunFailure('The audio file is not accessible'), 'The audio file is not accessible');
});
test('normalizeAliyunResult：sentences 缺失回退 transcripts.text；空结果 fullText 为空串', () => {
    const withTextOnly = normalizeAliyunResult({ transcripts: [{ text: '仅有全文' }] }, 'task-1');
    assert.equal(withTextOnly.fullText, '仅有全文');
    assert.equal(withTextOnly.segments.length, 0);
    const empty = normalizeAliyunResult({}, 'task-2');
    assert.equal(empty.fullText, '');
    assert.equal(empty.provider, 'aliyun-funasr');
});
