/**
 * readImageSize（PNG IHDR / JPEG SOF）单测：合成字节流写临时文件，不碰 OCR 引擎。
 * 架构裁定 D3：帧尺寸唯一真值 = 文件头（ffprobe 在旋转元数据下不可信）。
 * S1 与 S2 同版发布（架构 §6）：frameSize 修好不得激活已停用的几何分边。
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readImageSize, recognizeFrameLines, warmupFrameOcr } from './videoOcr.js';
let tempDir = null;
async function makeTempDir() {
    if (!tempDir)
        tempDir = await mkdtemp(join(tmpdir(), 'video-ocr-size-'));
    return tempDir;
}
afterEach(async () => {
    if (tempDir) {
        const target = tempDir;
        tempDir = null;
        await rm(target, { recursive: true, force: true });
    }
});
async function writeTempFile(name, bytes) {
    const dir = await makeTempDir();
    const path = join(dir, name);
    await writeFile(path, bytes);
    return path;
}
/** 最小 PNG 头：签名 + IHDR（width/height 各 4 字节 big-endian） */
function pngBytes(width, height, ihdrMagic = 'IHDR') {
    const head = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
    head.writeUInt32BE(13, 8);
    head.write(ihdrMagic, 12, 'ascii');
    head.writeUInt32BE(width, 16);
    head.writeUInt32BE(height, 20);
    return head;
}
/**
 * 最小 JPEG：SOI + APP0(JFIF) + SOF。
 * SOF 负载：[precision][height][width][ncomp][组件×3]；段长含自身 2 字节。
 */
function jpegBytes(width, height, sofMarker = 0xc0) {
    const app0 = Buffer.alloc(18); // FF E0 + len=16 + JFIF\0 + 版本等
    app0[0] = 0xff;
    app0[1] = 0xe0;
    app0.writeUInt16BE(16, 2);
    app0.write('JFIF\0', 4, 'binary');
    const sof = Buffer.alloc(19); // FF xx + len=17 + 15 字节负载
    sof[0] = 0xff;
    sof[1] = sofMarker;
    sof.writeUInt16BE(17, 2);
    sof[4] = 8; // precision
    sof.writeUInt16BE(height, 5);
    sof.writeUInt16BE(width, 7);
    sof[9] = 3; // components
    return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}
describe('readImageSize', () => {
    it('PNG：从 IHDR 读宽高', async () => {
        const path = await writeTempFile('a.png', pngBytes(100, 200));
        assert.deepEqual(await readImageSize(path), { width: 100, height: 200 });
    });
    it('PNG：大尺寸字节序正确', async () => {
        const path = await writeTempFile('big.png', pngBytes(70000, 12345));
        assert.deepEqual(await readImageSize(path), { width: 70000, height: 12345 });
    });
    it('JPEG baseline（SOF0）：跳过 APP 段读高宽（height 在前 width 在后）', async () => {
        const path = await writeTempFile('a.jpg', jpegBytes(100, 200, 0xc0));
        assert.deepEqual(await readImageSize(path), { width: 100, height: 200 });
    });
    it('JPEG progressive（SOF2）同样识别', async () => {
        const path = await writeTempFile('p.jpg', jpegBytes(640, 480, 0xc2));
        assert.deepEqual(await readImageSize(path), { width: 640, height: 480 });
    });
    it('JPEG 段间有 0xFF 填充字节 → 正常跳过（8 字节窗口）', async () => {
        // SOI(2) + APP0(18) 后插入 3 个填充字节，再跟 SOF
        const base = jpegBytes(100, 200, 0xc0);
        const app0End = 20;
        const padded = Buffer.concat([
            base.subarray(0, app0End),
            Buffer.from([0xff, 0xff, 0xff]),
            base.subarray(app0End)
        ]);
        const path = await writeTempFile('pad.jpg', padded);
        assert.deepEqual(await readImageSize(path), { width: 100, height: 200 });
    });
    it('JPEG SOF 前有 DHT（0xC4 非 SOF）→ 跳过继续找 SOF', async () => {
        const base = jpegBytes(320, 240, 0xc0);
        const app0End = 20;
        const dht = Buffer.from([0xff, 0xc4, 0x00, 0x04, 0x00, 0x00]);
        const mixed = Buffer.concat([base.subarray(0, app0End), dht, base.subarray(app0End)]);
        const path = await writeTempFile('dht.jpg', mixed);
        assert.deepEqual(await readImageSize(path), { width: 320, height: 240 });
    });
    it('PNG 签名正确但字节 12 非 IHDR → undefined（不误读 JPEG 通道）', async () => {
        const path = await writeTempFile('fake.png', pngBytes(100, 200, 'XXXX'));
        assert.equal(await readImageSize(path), undefined);
    });
    it('截断的 JPEG（只有 SOI）→ undefined', async () => {
        const path = await writeTempFile('cut.jpg', Buffer.from([0xff, 0xd8]));
        assert.equal(await readImageSize(path), undefined);
    });
    it('非图像文件 → undefined', async () => {
        const path = await writeTempFile('note.txt', Buffer.from('plain text, not an image'));
        assert.equal(await readImageSize(path), undefined);
    });
    it('文件不存在 → undefined（不抛错，分边降级口径）', async () => {
        const dir = await makeTempDir();
        assert.equal(await readImageSize(join(dir, 'missing.png')), undefined);
    });
});
/**
 * CAP-11 双路注入：池把「这一路自己的 client」传给 recognizeFrameLines。
 * 这条缝一断，两路会静默排队在全局单例上——并行收益归零、双 worker 内存照付，
 * 而池测试/分档测试全绿。这里用假 client 断言「请求真的落在传入的 client 上」。
 */
class FakeInference {
    status = 'ready';
    recognizeCount = 0;
    warmupCount = 0;
    async initialize() {
        this.warmupCount += 1;
    }
    async warmupOcrSession() {
        this.warmupCount += 1;
    }
    getStatus() {
        return {
            status: this.status,
            onnxRuntimeVersion: null,
            availableModels: [],
            degradedCapabilities: []
        };
    }
    dispose() {
        // 本用例不持有资源：显式返回已完成的 Promise（空 async 体会被 no-empty-function 报错）
        return Promise.resolve();
    }
    async runSparse() {
        throw new Error('本用例不跑稀疏编码');
    }
    async classifyOrientation() {
        throw new Error('本用例不做方向分类');
    }
    async recognizeImage() {
        this.recognizeCount += 1;
        return { text: '第一行\n第二行', confidence: 0.9 };
    }
}
describe('client 注入（CAP-11：每路必须走自己那一路的 worker）', () => {
    it('warmupFrameOcr 预热的是传入的 client，不碰全局单例', async () => {
        const client = new FakeInference();
        await warmupFrameOcr(client);
        assert.equal(client.warmupCount, 1);
    });
    it('recognizeFrameLines 把识别请求派给传入的 client', async () => {
        const path = await writeTempFile('frame.jpg', jpegBytes(100, 200));
        const client = new FakeInference();
        assert.deepEqual(await recognizeFrameLines(path, { client }), {
            ok: true,
            lines: ['第一行', '第二行']
        });
        assert.equal(client.recognizeCount, 1);
    });
});
