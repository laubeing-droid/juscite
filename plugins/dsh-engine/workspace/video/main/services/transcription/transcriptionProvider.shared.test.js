/**
 * multipart 流式 body 构造器单测（m-2 流式改造：上传不整读，内存峰值=块大小）。
 * 覆盖：multipart 序列化形态（字段顺序/file 域最后）、Content-Length 精确预算、
 * 分块读取推进与短读、0 字节防护、abort 中断、streamingBodyToRequestBody 桥接。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TranscriptionError, createMultipartBoundary, createMultipartStreamingBody, streamingBodyToRequestBody } from './transcriptionProvider.shared.js';
function makeBody(overrides) {
    const fileBytes = overrides?.fileBytes ?? new Uint8Array([1, 2, 3, 4, 5, 6]);
    const readChunk = overrides?.readChunk ??
        (async (offset, length) => fileBytes.subarray(offset, Math.min(offset + length, fileBytes.byteLength)));
    return createMultipartStreamingBody({
        boundary: 'BW',
        fields: [
            { name: 'a', value: 'v1' },
            { name: 'b', value: 'v2' }
        ],
        file: {
            name: 'file',
            filename: 'audio.mp3',
            contentType: 'application/octet-stream',
            byteLength: overrides?.declaredByteLength ?? fileBytes.byteLength
        },
        readChunk,
        chunkBytes: overrides?.chunkBytes ?? 4,
        signal: overrides?.signal
    });
}
async function collect(body) {
    const parts = [];
    for (;;) {
        const chunk = await body.next();
        if (chunk == null)
            break;
        parts.push(chunk);
    }
    const total = parts.reduce((n, p) => n + p.byteLength, 0);
    const merged = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
        merged.set(part, at);
        at += part.byteLength;
    }
    return merged;
}
test('multipart 形态：字段序列化、file 域最后、收尾边界与 Content-Length 精确预算', async () => {
    const fileBytes = new Uint8Array([104, 101, 108, 108, 111, 33]); // 'hello!'
    const body = makeBody({ fileBytes });
    const merged = await collect(body);
    const text = new TextDecoder().decode(merged);
    assert.equal(body.contentType, 'multipart/form-data; boundary=BW');
    assert.ok(text.includes('--BW\r\nContent-Disposition: form-data; name="a"\r\n\r\nv1\r\n'), '字段 a 序列化形态');
    assert.ok(text.includes('--BW\r\nContent-Disposition: form-data; name="b"\r\n\r\nv2\r\n'), '字段 b 序列化形态');
    const fileHeader = '--BW\r\nContent-Disposition: form-data; name="file"; filename="audio.mp3"\r\n' +
        'Content-Type: application/octet-stream\r\n\r\n';
    const filePos = text.indexOf(fileHeader);
    const aPos = text.indexOf('name="a"');
    const bPos = text.indexOf('name="b"');
    assert.ok(filePos > aPos && filePos > bPos, 'file 域在所有字段之后（PostObject 契约）');
    assert.ok(text.includes('hello!'), '文件字节完整出现在 file 域');
    assert.ok(text.endsWith('\r\n--BW--\r\n'), '收尾边界');
    assert.equal(body.contentLength, merged.byteLength, 'Content-Length 预算与实际序列化总长精确一致');
});
test('分块读取：按 chunkBytes 请求推进，短读按实际字节推进直至声明长度', async () => {
    const fileBytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const records = [];
    const body = makeBody({
        fileBytes,
        chunkBytes: 4,
        readChunk: async (offset, length) => {
            records.push({ offset, length });
            // 模拟短读：每次只返回 2 字节（推进必须按实际返回长度）
            return fileBytes.subarray(offset, Math.min(offset + 2, fileBytes.byteLength));
        }
    });
    const merged = await collect(body);
    assert.equal(body.contentLength, merged.byteLength);
    assert.deepEqual(records, [
        { offset: 0, length: 4 },
        { offset: 2, length: 4 },
        { offset: 4, length: 2 }
    ], '短读后 offset 按实际字节数推进，末次请求长度=min(chunkBytes, 剩余声明)');
});
test('文件字节读出 0：抛 file_missing（实际内容小于声明大小，不得挂死请求）', async () => {
    const body = makeBody({
        fileBytes: new Uint8Array([1, 2]),
        declaredByteLength: 6,
        readChunk: async () => new Uint8Array(0)
    });
    // head 段（2 字段 + file 头）正常返回，进入 file 段后必须抛错而非返回空块/提前结束
    let headChunks = 0;
    await assert.rejects((async () => {
        for (;;) {
            const chunk = await body.next();
            if (chunk == null)
                return;
            headChunks++;
        }
    })(), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'file_missing');
        return true;
    });
    assert.ok(headChunks >= 3, '抛错前 head 段已消费');
});
test('abort 中断：next() 前置检查 signal.aborted → code=aborted（取消语义贯穿流式 body）', async () => {
    const controller = new AbortController();
    const body = makeBody({ signal: controller.signal });
    await collect(body); // 全部读完
    const exhausted = makeBody({ signal: controller.signal });
    controller.abort();
    await assert.rejects(exhausted.next(), (err) => {
        assert.ok(err instanceof TranscriptionError);
        assert.equal(err.code, 'aborted');
        return true;
    });
});
test('streamingBodyToRequestBody：桥接为 ReadableStream，内容与逐段消费一致且元信息透传', async () => {
    const body = makeBody();
    const bridged = streamingBodyToRequestBody(body);
    assert.equal(bridged.contentType, body.contentType);
    assert.equal(bridged.contentLength, body.contentLength);
    const reader = bridged.stream.getReader();
    const parts = [];
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
        assert.ok(value, 'chunk 非空');
        parts.push(value);
    }
    const total = parts.reduce((n, p) => n + p.byteLength, 0);
    const merged = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
        merged.set(part, at);
        at += part.byteLength;
    }
    // 对照组：同参数新实例逐段消费（原实例已被桥接 stream 耗尽）
    const direct = await collect(makeBody());
    assert.deepEqual(merged, direct);
});
test('streamingBodyToRequestBody：body 内抛错经 controller.error 传播（取消/文件错误不吞）', async () => {
    const controller = new AbortController();
    const body = makeBody({ signal: controller.signal });
    const bridged = streamingBodyToRequestBody(body);
    controller.abort();
    const reader = bridged.stream.getReader();
    await assert.rejects(reader.read(), (err) => err instanceof TranscriptionError && err.code === 'aborted');
});
test('createMultipartBoundary：随机且带固定前缀（随机化降低内容撞界概率）', () => {
    const a = createMultipartBoundary();
    const b = createMultipartBoundary();
    assert.notEqual(a, b);
    assert.ok(a.startsWith('----plex'), '固定前缀便于识别');
    assert.ok(/^[A-Za-z0-9-]+$/.test(a), 'boundary 字符集安全');
});
