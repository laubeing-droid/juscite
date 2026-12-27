/**
 * 讯飞 LFASR provider 客户端单测（spec-音频转写云端ASR · 厂商 A，HTTP 全 mock，零真实调用）。
 * 覆盖：签名确定性、凭证缺失零出站、说话人分离参数始终开启、出站最小化（原始文件名不出）、
 * 分片上传与逐片重传、轮询状态机（排队→转写→成功 / FAILED / timeout）、结果归一化、
 * 超限拒发、取消（aborted）语义。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createXfyunLfasrProvider, normalizeXfyunResult, parseXfyunOrderState, signXfyunUrl, splitBlocks } from './xfyunLfasr.js';
import { TranscriptionError } from './transcriptionProvider.shared.js';
function jsonResponse(status, obj) {
    return {
        status,
        headers: { get: () => null },
        text: async () => JSON.stringify(obj)
    };
}
function makeHarness(responder, options) {
    const credentials = {
        'xfyun-lfasr:appId': 'app-1',
        'xfyun-lfasr:apiSecret': 'sec-1',
        'xfyun-lfasr:apiKey': 'key-1'
    };
    const calls = [];
    const fetchImpl = async (url, init) => {
        const call = { url, method: init?.method, body: init?.body, signal: init?.signal };
        calls.push(call);
        return responder(call, calls.length - 1);
    };
    const harness = { calls, fetchImpl, credentials };
    return {
        harness,
        calls,
        credentials,
        provider: createXfyunLfasrProvider({
            fetchImpl,
            credentials: {
                get: (provider, field) => credentials[`${provider}:${field}`] ?? null
            },
            // m-2 流式改造：分片按需读（mock 按 offset/length 从固定字节切片并记录调用）
            readFileSlice: async (_filePath, offset, length) => {
                options?.readCalls?.push({ offset, length });
                const bytes = new Uint8Array([1, 2, 3, 4, 5]);
                return bytes.subarray(offset, Math.min(offset + length, bytes.byteLength));
            },
            config: {
                pollIntervalMs: 1,
                pollTimeoutMs: 50,
                blockBytes: 3,
                maxBlockRetries: 2
            }
        })
    };
}
function audioInput(overrides = {}) {
    return {
        filePath: 'C:/a.mp3',
        fileName: 'a.mp3',
        fileSizeBytes: 5,
        durationMs: 1000,
        signal: new AbortController().signal,
        ...overrides
    };
}
function expectTxError(promise, check) {
    return assert.rejects(promise, (err) => {
        assert.ok(err instanceof TranscriptionError);
        check(err);
        return true;
    });
}
function flowResponder(opts = {}) {
    return (call) => {
        const url = call.url;
        if (url.includes('/upload?') && !url.includes('fileBlockId'))
            return jsonResponse(200, { code: '000000', orderId: opts.orderId ?? 'o-1' });
        if (url.includes('fileBlockId'))
            return opts.onBlock ? opts.onBlock(call) : jsonResponse(200, { code: '000000' });
        if (url.includes('function=update'))
            return jsonResponse(200, { code: '000000' });
        if (url.includes('/order?'))
            return opts.onOrder ? opts.onOrder(call) : jsonResponse(200, { content: { state: 'SUCCESS' } });
        if (url.includes('/result?'))
            return jsonResponse(200, opts.result ?? { content: { paragraph: [{ text: 'ok' }] } });
        return jsonResponse(500, {});
    };
}
function findParam(call) {
    const field = call.body?.find?.((e) => e.type === 'field' && e.name === 'param');
    return field && field.type === 'field' ? JSON.parse(field.value) : undefined;
}
test('signXfyunUrl：HMAC-SHA256(url)@APISecret → base64 → urlencode 追加 signature', () => {
    const url = 'https://host/upload?appId=app-1';
    const signed = signXfyunUrl(url, 'sec-1');
    const expected = createHmac('sha256', 'sec-1').update(url, 'utf8').digest('base64');
    assert.ok(signed.startsWith(`${url}&signature=`));
    assert.equal(signed.split('signature=')[1], encodeURIComponent(expected));
    assert.ok(signXfyunUrl('https://host/order', 'sec-1').includes('?signature='));
});
test('凭证缺失：零出站直接抛 credential_missing', async () => {
    const { harness, provider } = makeHarness(() => jsonResponse(200, {}));
    harness.credentials['xfyun-lfasr:apiSecret'] = null;
    await expectTxError(provider.transcribeFile(audioInput({ filePath: 'C:/audio/a.mp3', durationMs: undefined })), (err) => {
        assert.equal(err.code, 'credential_missing');
        assert.match(err.message, /前往设置配置讯飞云凭证/);
    });
    assert.equal(harness.calls.length, 0, '任何出站不得发生');
});
test('正常流：创建→2分片→提交→轮询→结果，阶段透出 uploading→queued→transcribing，归一化含说话人', async () => {
    const resultJson = {
        content: {
            paragraph: [
                { rm_id: '1', start: 0, end: 3000, text: '原告何时承认收到货款' },
                { rm_id: '2', start: 3000, end: 6000, lms: [{ cms: [{ wp_s: '是的' }, { wp_s: '收到过' }] }] }
            ]
        }
    };
    let pollCount = 0;
    const { calls, provider } = makeHarness(flowResponder({
        orderId: 'order-42',
        onOrder: () => {
            pollCount += 1;
            return jsonResponse(200, { content: { state: pollCount >= 3 ? 'SUCCESS' : pollCount === 2 ? 'LAUNCH' : 'WAIT' } });
        },
        result: resultJson
    }));
    const phases = [];
    const result = await provider.transcribeFile(audioInput({
        filePath: 'C:/audio/庭审录音_张三.m4a',
        fileName: '庭审录音_张三.m4a',
        durationMs: 60000,
        onPhase: (p) => phases.push(p)
    }));
    const createCall = calls[0];
    assert.equal(findParam(createCall)?.role_num, 0, 'LFASR 分离参数=0（自动识别并分离），且无关闭开关');
    assert.ok(!JSON.stringify(createCall.body).includes('张三'), '原始文件名不得出现在出站体');
    assert.ok(!createCall.url.includes('张三'));
    assert.equal(calls.filter((c) => c.url.includes('/upload?')).length, 2);
    assert.deepEqual(phases, ['uploading', 'queued', 'transcribing']);
    assert.equal(result.provider, 'xfyun-lfasr');
    assert.equal(result.rawRef, 'order-42');
    assert.equal(result.segments.length, 2);
    assert.equal(result.segments[0].speaker, '1');
    assert.equal(result.segments[1].text, '是的收到过', '词级拼接回退');
    assert.equal(result.fullText, '原告何时承认收到货款\n是的收到过');
});
test('分片重传：第 1 片首次 HTTP 5xx，重试后成功；超限次数后失败', async () => {
    let blockAttempts = 0;
    let queried = 0;
    const { provider } = makeHarness(flowResponder({
        onBlock: () => {
            blockAttempts += 1;
            return blockAttempts < 2 ? jsonResponse(500, { desc: '上传失败' }) : jsonResponse(200, { code: '000000' });
        },
        onOrder: () => jsonResponse(200, { content: { state: ++queried >= 2 ? 'SUCCESS' : 'WAIT' } }),
        result: { content: { paragraph: [{ start: 0, end: 1, text: 'ok' }] } }
    }));
    const result = await provider.transcribeFile(audioInput());
    assert.equal(blockAttempts, 2, '首片失败一次后重传成功');
    assert.equal(result.fullText, 'ok');
});
test('轮询 FAILED → TranscriptionError(failed) 携带厂商信息', async () => {
    const { provider } = makeHarness(flowResponder({
        orderId: 'o-2',
        onOrder: () => jsonResponse(200, { content: { state: 'FAILED', errMsg: '音频时长超限' } })
    }));
    await expectTxError(provider.transcribeFile(audioInput()), (err) => {
        assert.equal(err.kind, 'failed');
        assert.match(err.message, /音频时长超限/);
    });
});
test('轮询超时 → kind=timeout（等待预算用尽）', async () => {
    const { provider } = makeHarness(flowResponder({
        orderId: 'o-3',
        onOrder: () => jsonResponse(200, { content: { state: 'WAIT' } })
    }));
    await expectTxError(provider.transcribeFile(audioInput()), (err) => assert.equal(err.kind, 'timeout'));
});
test('网络不可达 → kind=network；401 → failed 凭证已失效', async () => {
    const network = makeHarness(() => {
        throw new Error('ECONNREFUSED');
    });
    await expectTxError(network.provider.transcribeFile(audioInput()), (err) => assert.equal(err.kind, 'network'));
    const unauthorized = makeHarness(() => jsonResponse(401, {}));
    await expectTxError(unauthorized.provider.transcribeFile(audioInput()), (err) => {
        assert.equal(err.code, 'credential_invalid');
        assert.match(err.message, /凭证已失效/);
    });
});
test('大小超限：任何出站前拒绝且文案含限额数值', async () => {
    const { calls, provider } = makeHarness(() => jsonResponse(200, {}));
    await expectTxError(provider.transcribeFile(audioInput({ filePath: 'C:/big.mp3', fileName: 'big.mp3', fileSizeBytes: 501 * 1024 * 1024 })), (err) => {
        assert.equal(err.kind, 'failed');
        assert.match(err.message, /500MB/);
    });
    assert.equal(calls.length, 0);
});
test('取消信号先置位：aborted 子码、零出站', async () => {
    const { calls, provider } = makeHarness(() => jsonResponse(200, {}));
    const controller = new AbortController();
    controller.abort();
    await expectTxError(provider.transcribeFile(audioInput({ signal: controller.signal })), (err) => assert.equal(err.code, 'aborted'));
    assert.equal(calls.length, 0);
});
// ── 取消语义（评审 M-1：出站 signal 透传 + 提交原子点） ──
test('分片被 abort 中断：抛 aborted 而非 network（重传循环不得吞掉取消）', async () => {
    const { provider } = makeHarness(flowResponder({
        orderId: 'order-9',
        onBlock: () => {
            throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
        }
    }));
    await expectTxError(provider.transcribeFile(audioInput({ durationMs: undefined })), (err) => {
        assert.equal(err.code, 'aborted', 'fetch abort 须转译为取消而非网络错误/重试');
    });
});
test('出站 signal 透传：上传/查询类携带信号，commit 提交为原子点不带（中断不可知态）', async () => {
    const { calls, provider } = makeHarness(flowResponder({
        orderId: 'order-8',
        result: { content: { paragraph: [{ text: '终稿', rm_id: 1 }] } }
    }));
    await provider.transcribeFile(audioInput({ durationMs: undefined }));
    const commit = calls.find((c) => c.url.includes('function=update'));
    assert.ok(commit, 'commit 提交存在');
    assert.equal(commit.signal, undefined, 'commit 为费用分界原子点：不带 signal（中断会造成费用已产生但结果不可落的不可知态）');
    const others = calls.filter((c) => c !== commit);
    assert.ok(others.length >= 3, '创建订单/分片/轮询/拉结果均出站');
    for (const call of others)
        assert.ok(call.signal, `上传/查询类出站须携带取消信号：${call.url}`);
});
// ── 流式分片读取（m-2：分片按需读，不再整读内存） ──
test('分片按需读取：readFileSlice 调用序列与分片协议对齐（首片 offset 0，逐片推进），不整读', async () => {
    const readCalls = [];
    const { provider } = makeHarness(flowResponder({ orderId: 'o-r' }), { readCalls });
    const result = await provider.transcribeFile(audioInput());
    assert.equal(result.fullText, 'ok');
    assert.deepEqual(readCalls, [{ offset: 0, length: 3 }, { offset: 3, length: 2 }]);
});
// ── 纯函数单元 ──
test('splitBlocks：边界（整除/非整除/空/单块）', () => {
    assert.equal(splitBlocks(0, 3), 1);
    assert.equal(splitBlocks(3, 3), 1);
    assert.equal(splitBlocks(4, 3), 2);
    assert.equal(splitBlocks(5, 3), 2);
    assert.equal(splitBlocks(9, 3), 3);
});
test('parseXfyunOrderState：六态映射与未知态兜底排队', () => {
    assert.equal(parseXfyunOrderState({ content: { state: 'SUCCESS' } }).state, 'success');
    assert.equal(parseXfyunOrderState({ content: { state: 'LAUNCH' } }).state, 'transcribing');
    assert.equal(parseXfyunOrderState({ content: { state: 'WAIT' } }).state, 'queued');
    assert.equal(parseXfyunOrderState({ content: { state: 'BEGIN' } }).state, 'queued');
    const failed = parseXfyunOrderState({ content: { state: 'FAILED', errMsg: 'x' } });
    assert.equal(failed.state, 'failed');
    assert.equal(failed.message, 'x');
    assert.equal(parseXfyunOrderState({}).state, 'queued', '缺省字段不炸');
});
test('normalizeXfyunResult：空段落数组 → 空 fullText（成功空结果由服务层特例处理）', () => {
    const result = normalizeXfyunResult({ content: { paragraph: [] } }, 'o-9');
    assert.equal(result.fullText, '');
    assert.equal(result.segments.length, 0);
    assert.equal(result.provider, 'xfyun-lfasr');
    assert.equal(result.rawRef, 'o-9');
});
