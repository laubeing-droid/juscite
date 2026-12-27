/**
 * 视频拆解 · 静音音轨判定（spec-录屏转聊天台账 CAP-7 音轨四态的支撑件）
 *
 * 只依赖 node:fs/promises，与 ffmpeg / macvideo 后端无关：抽出的 WAV 已经落盘，
 * 这里是对文件的纯分析，可被 node --test 直测（不拉起进程、不碰 Electron）。
 */
import { open } from 'node:fs/promises';
/**
 * 静音阈值：-60 dBFS 对应的 16-bit 采样绝对值。
 * 10^(-60/20) × 32768 ≈ 33。
 */
const SILENT_MAX_ABS_16BIT = 33;
/** 扫描块大小（内存峰值只取决于块大小；有声音时首个非静音样本就提前退出） */
const SILENCE_SCAN_CHUNK_BYTES = 8 * 1024 * 1024;
/**
 * 判断抽出的 WAV 是否为「静音音轨」。
 *
 * 录屏工具在未采系统音/麦克风时会产出一条码率极低（约 2 kb/s）的数字静音轨：
 * WAV 头合法、字节数远超 44 字节的「空音轨」阈值，`extractAudioTrack` 只看有没有音轨，
 * 过滤不掉它。这类音轨送云端 ASR 必然回「无词」（阿里百炼 `ASR_RESPONSE_HAVE_NO_WORDS`，
 * 官方释义：识别结果查询成功但最终结果为空，纯静音属正常现象）：
 * 既白花厂商计费，档案又会写成「转写失败」，误导用户以为功能坏了。
 *
 * 口径：扫 16-bit PCM 采样的最大绝对值，≤ -60 dBFS 视为静音。阈值取 -60 而非数字静音
 * 极限 -91：既挡得住纯静音，也不会误杀很轻的正常人声。
 *
 * 任何解析异常（格式不识别/读取失败）一律返回 false（判为「有声音」）——宁可多花一次
 * 转写费，也不能把真实语音当静音吞掉。
 */
function parseWavPcm16DataRange(header, bytesRead, fileSize) {
    if (bytesRead < 44 || header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') {
        return null;
    }
    let offset = 12;
    let audioFormat = 0;
    let bitsPerSample = 0;
    let dataOffset = -1;
    let dataLength = 0;
    while (offset + 8 <= bytesRead) {
        const id = header.toString('ascii', offset, offset + 4);
        const size = header.readUInt32LE(offset + 4);
        const bodyStart = offset + 8;
        if (id === 'fmt ' && bodyStart + 16 <= bytesRead) {
            audioFormat = header.readUInt16LE(bodyStart);
            bitsPerSample = header.readUInt16LE(bodyStart + 14);
        }
        else if (id === 'data') {
            dataOffset = bodyStart;
            dataLength = size;
            break;
        }
        // RIFF chunk 按偶数字节对齐
        offset = bodyStart + size + (size % 2);
    }
    // 非标准 PCM16（如 float32）不做判定，交给厂商侧裁定
    if (dataOffset < 0 || audioFormat !== 1 || bitsPerSample !== 16)
        return null;
    // data 长度字段可能是占位值（流式写入），以实际文件尾为准
    const dataEnd = Math.min(dataOffset + dataLength, fileSize);
    return dataEnd > dataOffset ? { dataOffset, dataEnd } : null;
}
async function scanPcm16Silence(handle, dataOffset, dataEnd) {
    const chunk = Buffer.allocUnsafe(SILENCE_SCAN_CHUNK_BYTES);
    let pos = dataOffset;
    while (pos < dataEnd) {
        const want = Math.min(chunk.length, dataEnd - pos);
        const read = await handle.read(chunk, 0, want, pos);
        if (read.bytesRead <= 0)
            break;
        // 末尾不足 2 字节的半字不参与判定
        const samples = Math.floor(read.bytesRead / 2);
        for (let i = 0; i < samples; i++) {
            const v = chunk.readInt16LE(i * 2);
            if (v > SILENT_MAX_ABS_16BIT || v < -SILENT_MAX_ABS_16BIT)
                return false;
        }
        pos += read.bytesRead;
    }
    return true;
}
export async function isSilentAudioFile(filePath) {
    let handle = null;
    try {
        handle = await open(filePath, 'r');
        const fileSize = (await handle.stat()).size;
        if (fileSize < 44)
            return false;
        // WAV chunk 遍历：fmt 给位深/编码，data 给 PCM 起点（正常 WAV 两者都在头部）
        const header = Buffer.alloc(4096);
        const { bytesRead } = await handle.read(header, 0, header.length, 0);
        const range = parseWavPcm16DataRange(header, bytesRead, fileSize);
        return range ? await scanPcm16Silence(handle, range.dataOffset, range.dataEnd) : false;
    }
    catch {
        return false;
    }
    finally {
        await handle?.close().catch(() => { });
    }
}
