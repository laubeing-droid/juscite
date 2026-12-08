/**
 * 转写编排内核单测（spec-音频转写云端ASR · I/O 矩阵逐行）。
 * 覆盖：格式/视频拒绝、未选厂商、未配凭证、大小/时长超限（边界 ≤ 放行）、缓存复用、
 * in-flight 并发去重、detached 取消语义（未提交零费用终止 / 已提交继续跑完写缓存）、
 * 空结果特例、文件缺失、缓存异常降级。provider/凭证/缓存/文件工具全部桩，零出站。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranscriptionServiceKernel, resolveAudioFormatVerdict, resolveLimitViolation } from './transcriptionService.shared.js';
import { PROVIDER_LIMITS, TranscriptionError } from './transcriptionProvider.shared.js';
const resultFixture = {
    provider: 'xfyun-lfasr',
    fullText: '转写全文',
    language: 'zh',
    segments: [{ startMs: 0, endMs: 1000, text: '转写全文', speaker: 1 }],
    rawRef: 'order-x'
};
function makeProviderStub(options) {
    const id = options?.id ?? 'xfyun-lfasr';
    const stub = {
        id,
        limits: PROVIDER_LIMITS[id],
        calls: [],
        async transcribeFile(input) {
            stub.calls.push(input);
            // 模拟上传→提交分界：收到 phase 回调 queued 即视为已提交（由服务内部 onPhase 链驱动）
            if (stub.behavior === 'fail') {
                throw new TranscriptionError('network', '出站不可达');
            }
            if (stub.behavior === 'empty') {
                input.onPhase?.('queued');
                return { ...resultFixture, provider: id, fullText: '   ', segments: [] };
            }
            if (stub.behavior === 'hang') {
                return await new Promise((resolve, reject) => {
                    stub.deferred = { resolve, reject };
                    input.signal.addEventListener('abort', () => {
                        reject(new TranscriptionError('failed', '转写已取消', 'aborted'));
                    });
                });
            }
            input.onPhase?.('queued');
            return { ...resultFixture, provider: id };
        }
    };
    return stub;
}
function makeHarness(options = {}) {
    const providerId = options.providerId === undefined ? 'xfyun-lfasr' : options.providerId;
    const settings = {
        getProvider: () => providerId,
        setProvider: () => undefined
    };
    const credentials = {
        isComplete: () => options.credentialComplete !== false,
        save: () => undefined,
        clear: () => undefined,
        getInfo: () => ({ provider: 'xfyun-lfasr', complete: true, fields: [] }),
        get: () => 'x'
    };
    const cacheWrites = [];
    const cache = {
        get: () => {
            if (options.cacheThrows)
                throw new Error('表不存在');
            return options.cachedResult ?? null;
        },
        put: (hash, provider) => {
            if (options.cacheThrows)
                throw new Error('disk full');
            cacheWrites.push({ hash, provider });
            return true;
        }
    };
    const stub = makeProviderStub({ id: providerId ?? 'xfyun-lfasr' });
    if (options.behavior)
        stub.behavior = options.behavior;
    const hashCalls = [];
    const kernel = createTranscriptionServiceKernel({
        settings,
        credentials,
        cache,
        getProviderClient: () => stub,
        hashFile: async (filePath) => {
            hashCalls.push(filePath);
            if (options.hashThrows)
                throw new Error('ENOENT: no such file or directory');
            return 'hash-abc';
        },
        statSize: async () => (options.fileSize === undefined ? 1024 : options.fileSize)
    });
    return { kernel, stub, cacheWrites, hashCalls };
}
function runOnce(kernel, overrides) {
    const controller = new AbortController();
    return {
        controller,
        promise: kernel.transcribeForChat({
            filePath: 'C:/recordings/庭审录音.m4a',
            fileName: '庭审录音.m4a',
            signal: controller.signal,
            ...overrides
        })
    };
}
// ── 拒绝路径（零出站/零花费） ──
test('视频容器：拒绝且提示「仅支持音频」，不触达 provider', async () => {
    const { kernel, stub, hashCalls } = makeHarness();
    const { promise } = runOnce(kernel, { filePath: 'C:/x/庭审录像.mp4', fileName: '庭审录像.mp4' });
    const outcome = await promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.equal(outcome.code, 'unsupported_format');
        assert.match(outcome.message, /仅支持音频/);
    }
    assert.equal(stub.calls.length, 0);
    assert.equal(hashCalls.length, 0, '拒绝在任何读取/出站前');
});
test('不支持格式（.wma）：提示支持清单', async () => {
    const { kernel } = makeHarness();
    const { promise } = runOnce(kernel, { filePath: 'C:/a.wma', fileName: 'a.wma' });
    const outcome = await promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.match(outcome.message, /mp3 \/ wav \/ m4a \/ aac \/ flac \/ ogg/);
    }
});
test('未选厂商：provider_not_selected 错误（发送不中断，装配层注入指引块）', async () => {
    const { kernel, stub } = makeHarness({ providerId: null });
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.equal(outcome.code, 'provider_not_selected');
        assert.match(outcome.message, /前往设置选择云端转写厂商/);
    }
    assert.equal(stub.calls.length, 0);
});
test('未配凭证：credential_missing 文案含厂商指引，零出站', async () => {
    const { kernel, stub } = makeHarness({ credentialComplete: false });
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.equal(outcome.code, 'credential_missing');
        assert.match(outcome.message, /前往设置配置讯飞云凭证/);
    }
    assert.equal(stub.calls.length, 0);
});
test('大小超限：上传前拒绝且含限额数值（500MB）', async () => {
    const { kernel, stub } = makeHarness({ fileSize: 501 * 1024 * 1024 });
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.equal(outcome.code, 'over_limit');
        assert.match(outcome.message, /500MB/);
    }
    assert.equal(stub.calls.length, 0);
});
test('时长超限：含小时数值；恰好等于限额（5h）放行（≤ 判定边界）', async () => {
    const over = makeHarness();
    const overOutcome = await runOnce(over.kernel, { durationMs: 5 * 60 * 60 * 1000 + 1 }).promise;
    assert.equal(overOutcome.status, 'error');
    if (overOutcome.status === 'error') {
        assert.match(overOutcome.message, /5 小时/);
    }
    const exact = makeHarness();
    const exactOutcome = await runOnce(exact.kernel, { durationMs: 5 * 60 * 60 * 1000 }).promise;
    assert.equal(exactOutcome.status, 'done');
});
test('时长缺省（渲染层探测失败）：仅大小预检，放行由厂商侧兜底', async () => {
    const { kernel, stub } = makeHarness();
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'done');
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0].durationMs, undefined);
});
test('文件缺失：stat 无大小 → file_missing 文案「文件已移动或删除」', async () => {
    const { kernel } = makeHarness({ fileSize: null });
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.equal(outcome.code, 'file_missing');
        assert.match(outcome.message, /文件已移动或删除/);
    }
});
test('hash 读取失败（ENOENT）：归 file_missing', async () => {
    const { kernel } = makeHarness({ hashThrows: true });
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.equal(outcome.code, 'file_missing');
    }
});
// ── 缓存与并发 ──
test('缓存命中：复用结果零新转写，fromCache 标记（AC 重复发送行）', async () => {
    const { kernel, stub, hashCalls } = makeHarness({
        cachedResult: { ...resultFixture, fullText: '上次转写全文' }
    });
    const outcome = await runOnce(kernel, { fileSizeBytes: 2048 }).promise;
    assert.equal(outcome.status, 'done');
    if (outcome.status === 'done') {
        assert.equal(outcome.fromCache, true);
        assert.equal(outcome.result.fullText, '上次转写全文');
        assert.equal(outcome.empty, false);
    }
    assert.equal(stub.calls.length, 0, '不得发起第二次转写任务');
    assert.equal(hashCalls.length, 1, '命中前仍要算 hash（缓存键）');
});
test('in-flight 去重：同 hash 并发两次 → provider 仅一次调用，双双拿到结果（AC 断言行）', async () => {
    const { kernel, stub } = makeHarness({ behavior: 'hang' });
    const first = runOnce(kernel);
    const second = runOnce(kernel);
    // 让两个调用都进入等待（microtask 排布：hash→cache miss→建任务→await hang）
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(stub.calls.length, 1, '并发不重复提交');
    assert.equal(stub.deferred ? 'has' : 'none', 'has');
    stub.deferred?.resolve({ ...resultFixture, fullText: '一次转写' });
    const [o1, o2] = await Promise.all([first.promise, second.promise]);
    assert.equal(o1.status, 'done');
    assert.equal(o2.status, 'done');
});
test('成功路径写缓存（含空结果——静音重发同样防重复计费）', async () => {
    const ok = makeHarness();
    await runOnce(ok.kernel).promise;
    assert.deepEqual(ok.cacheWrites, [{ hash: 'hash-abc', provider: 'xfyun-lfasr' }]);
    const empty = makeHarness({ behavior: 'empty' });
    const outcome = await runOnce(empty.kernel).promise;
    assert.equal(outcome.status, 'done');
    if (outcome.status === 'done')
        assert.equal(outcome.empty, true);
    assert.equal(empty.cacheWrites.length, 1, '空结果也落缓存');
});
test('缓存读取抛错：降级为新转写不阻断（I/O 矩阵降级行）', async () => {
    const { kernel, stub } = makeHarness({ cacheThrows: true });
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'done');
    assert.equal(stub.calls.length, 1);
});
test('provider 网络失败：错误透出 kind 分类（network 不被折叠为 failed），不写缓存', async () => {
    const { kernel, cacheWrites } = makeHarness({ behavior: 'fail' });
    const outcome = await runOnce(kernel).promise;
    assert.equal(outcome.status, 'error');
    if (outcome.status === 'error') {
        assert.equal(outcome.kind, 'network', '错误四态：network 必须透出（spec 分类契约）');
        assert.match(outcome.message, /出站不可达/);
    }
    assert.equal(cacheWrites.length, 0);
});
// ── detached 取消语义（I/O 矩阵「发送中取消」行 / AC） ──
test('取消（未提交厂商）：最后一个等待者摘除 → 内部 abort 零费用终止，不写缓存', async () => {
    const { kernel, stub } = makeHarness({ behavior: 'hang' });
    const run = runOnce(kernel);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0].signal.aborted, false);
    run.controller.abort();
    const outcome = await run.promise;
    assert.equal(outcome.status, 'cancelled');
    // hang 桩未触发 queued → submitted=false → 服务内部 abort
    assert.equal(stub.calls[0].signal.aborted, true, '未提交任务被终止（零费用）');
});
test('取消（已提交厂商）：不再注入但任务继续跑完写缓存（费用已产生，结果落袋）', async () => {
    const { kernel, stub, cacheWrites } = makeHarness({ behavior: 'hang' });
    const run = runOnce(kernel);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    // 模拟已提交：provider 触发 queued 阶段（真实实现中 queued=厂商已受理任务）
    stub.calls[0].onPhase?.('queued');
    run.controller.abort();
    const outcome = await run.promise;
    assert.equal(outcome.status, 'cancelled');
    assert.equal(stub.calls[0].signal.aborted, false, '已提交任务不得内部 abort');
    // 任务随后完成 → 缓存落袋
    stub.deferred?.resolve({ ...resultFixture, fullText: '落袋全文' });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(cacheWrites, [{ hash: 'hash-abc', provider: 'xfyun-lfasr' }]);
});
test('取消后再发送：复用仍进行中的任务（不并发重复提交）', async () => {
    const { kernel, stub } = makeHarness({ behavior: 'hang' });
    const first = runOnce(kernel);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    first.controller.abort();
    const firstOutcome = await first.promise;
    assert.equal(firstOutcome.status, 'cancelled');
    assert.equal(stub.calls[0].signal.aborted, true, '未提交 → 首个任务被终止');
    // 终止后重发：新建任务（旧任务已死），仍只一次有效调用
    const second = runOnce(kernel);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(stub.calls.length, 2);
    stub.deferred?.resolve(resultFixture);
    const secondOutcome = await second.promise;
    assert.equal(secondOutcome.status, 'done');
});
// ── 纯函数单元 ──
test('resolveAudioFormatVerdict：audio=null，video/other=拒绝文案', () => {
    assert.equal(resolveAudioFormatVerdict('a.mp3', 'C:/x/a.mp3'), null);
    assert.equal(resolveAudioFormatVerdict('recording', 'C:/x/recording.wav'), null);
    assert.match(String(resolveAudioFormatVerdict('v.mp4', 'C:/x/v.mp4')), /仅支持音频/);
    assert.match(String(resolveAudioFormatVerdict('a.wma', 'C:/x/a.wma')), /暂不支持该音频格式/);
    assert.match(String(resolveAudioFormatVerdict('noext', 'C:/x/noext')), /暂不支持该音频格式/);
});
test('resolveLimitViolation：阿里限额 2GB/12h 文案与边界', () => {
    assert.equal(resolveLimitViolation('aliyun-funasr', 2 * 1024 * 1024 * 1024, 12 * 60 * 60 * 1000), null, '双边界 ≤ 放行');
    assert.match(String(resolveLimitViolation('aliyun-funasr', 2 * 1024 * 1024 * 1024 + 1, undefined)), /2048MB/);
    assert.match(String(resolveLimitViolation('aliyun-funasr', 10, 12 * 60 * 60 * 1000 + 60_000)), /12 小时/);
});
