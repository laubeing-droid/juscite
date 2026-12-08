/**
 * 静音音轨判定测试（spec-录屏转聊天台账 CAP-7 音轨四态）
 *
 * 真机踩坑：录屏未采系统音/麦克风时，抽出的 WAV 是一条数字静音轨
 * （码率约 2 kb/s，ffmpeg volumedetect 的 mean/max volume 都是 -91 dB）。
 * extractAudioTrack 只看「有没有音轨」，拦不住它；送云端 ASR 必然回「无词」
 * （阿里百炼 ASR_RESPONSE_HAVE_NO_WORDS），白花厂商费用还被档案写成「转写失败」。
 *
 * 判定红线：任何解析异常/不确定都判「有声音」——宁可多花一次转写费，
 * 也不能把真实语音当静音吞掉。
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSilentAudioFile } from './videoSilence.js';
/** 构造 16kHz 单声道 WAV（默认 PCM16） */
function buildWav(sampleCount, options = {}) {
    const { audioFormat = 1, bitsPerSample = 16, declaredDataSize, beforeData, peaks } = options;
    const dataSize = sampleCount * 2;
    const extraSize = beforeData ? 8 + beforeData.body.length + (beforeData.body.length % 2) : 0;
    const dataStart = 44 + extraSize;
    const buffer = Buffer.alloc(dataStart + dataSize);
    buffer.write('RIFF', 0, 'ascii');
    buffer.writeUInt32LE(dataStart + dataSize - 8, 4);
    buffer.write('WAVE', 8, 'ascii');
    buffer.write('fmt ', 12, 'ascii');
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(audioFormat, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(16000, 24);
    buffer.writeUInt32LE(16000 * 2, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(bitsPerSample, 34);
    if (beforeData) {
        buffer.write(beforeData.id, 36, 'ascii');
        buffer.writeUInt32LE(beforeData.body.length, 40);
        beforeData.body.copy(buffer, 44);
        // 奇数长度 chunk 后的对齐填充字节保持零值
    }
    buffer.write('data', 36 + extraSize, 'ascii');
    buffer.writeUInt32LE(declaredDataSize ?? dataSize, 40 + extraSize);
    for (const peak of peaks ?? []) {
        buffer.writeInt16LE(peak.value, dataStart + peak.index * 2);
    }
    return buffer;
}
describe('isSilentAudioFile', () => {
    let dir = '';
    before(async () => {
        dir = await mkdtemp(join(tmpdir(), 'lw-video-silence-'));
    });
    after(async () => {
        await rm(dir, { recursive: true, force: true });
    });
    async function writeWav(name, buffer) {
        const filePath = join(dir, name);
        await writeFile(filePath, buffer);
        return filePath;
    }
    it('全零 PCM16（真机 -91 dB 数字静音）→ 判为静音', async () => {
        const filePath = await writeWav('digital-silence.wav', buildWav(16000));
        assert.equal(await isSilentAudioFile(filePath), true);
    });
    it('阈值内底噪（±33，约 -60 dBFS 边界）→ 判为静音', async () => {
        const filePath = await writeWav('noise-floor.wav', buildWav(16000, {
            peaks: [
                { index: 100, value: 33 },
                { index: 200, value: -33 }
            ]
        }));
        assert.equal(await isSilentAudioFile(filePath), true);
    });
    it('刚过阈值（34）→ 判为有声音（不误杀轻声）', async () => {
        const filePath = await writeWav('just-over.wav', buildWav(16000, {
            peaks: [
                { index: 100, value: 34 },
                { index: 200, value: -34 }
            ]
        }));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('人声级峰值 → 判为有声音', async () => {
        const filePath = await writeWav('voice.wav', buildWav(16000, { peaks: [{ index: 8000, value: -8000 }] }));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('峰值落在第二扫描块（跨 8MB 块边界仍完整扫描）', async () => {
        // 4.7M 采样 ≈ 9.4MB > 单块 8MB，峰值故意放在尾部
        const filePath = await writeWav('late-peak.wav', buildWav(4_700_000, { peaks: [{ index: 4_600_000, value: -20000 }] }));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('data 前有 LIST 元数据块（ffmpeg 常见布局）→ 正确跳过后判为静音', async () => {
        const filePath = await writeWav('with-list.wav', buildWav(16000, {
            beforeData: { id: 'LIST', body: Buffer.from('INFOISFT\x04\x00\x00\x00test', 'binary') }
        }));
        assert.equal(await isSilentAudioFile(filePath), true);
    });
    it('LIST 块长度奇数（RIFF 偶数字节对齐）→ 仍能定位 data', async () => {
        const filePath = await writeWav('odd-chunk.wav', buildWav(16000, { beforeData: { id: 'LIST', body: Buffer.from('INFOoddxx') } }));
        assert.equal(await isSilentAudioFile(filePath), true);
    });
    it('float32（audioFormat=3）→ 不做判定，回退为有声音', async () => {
        const filePath = await writeWav('float32.wav', buildWav(16000, { audioFormat: 3, bitsPerSample: 32 }));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('32-bit PCM → 不做判定，回退为有声音', async () => {
        const filePath = await writeWav('pcm32.wav', buildWav(16000, { bitsPerSample: 32 }));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('非 RIFF/WAVE 头 → 回退为有声音', async () => {
        const filePath = await writeWav('not-wav.bin', Buffer.from('ID3\x04not a wav file at all', 'binary'));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('零字节文件 → 回退为有声音', async () => {
        const filePath = await writeWav('empty.wav', Buffer.alloc(0));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('44 字节头 + 零个采样 → 回退为有声音', async () => {
        const filePath = await writeWav('header-only.wav', buildWav(0));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('data 长度是 0xFFFFFFFF 占位（流式写入）→ 以实际文件尾为准判为静音', async () => {
        const filePath = await writeWav('streaming-placeholder.wav', buildWav(16000, { declaredDataSize: 0xffffffff }));
        assert.equal(await isSilentAudioFile(filePath), true);
    });
    it('立体声交错：只有右声道有声音 → 判为有声音', async () => {
        // index 1、3、5 是右声道采样（左右交错），左声道全零
        const filePath = await writeWav('right-channel.wav', buildWav(16000, {
            peaks: [
                { index: 1, value: -12000 },
                { index: 3, value: 9000 }
            ]
        }));
        assert.equal(await isSilentAudioFile(filePath), false);
    });
    it('文件不存在 → 回退为有声音（不阻断拆解）', async () => {
        assert.equal(await isSilentAudioFile(join(dir, 'missing.wav')), false);
    });
});
