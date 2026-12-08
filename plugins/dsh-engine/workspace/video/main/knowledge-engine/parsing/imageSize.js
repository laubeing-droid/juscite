/**
 * 图像尺寸读取（只读文件头，不整图解码）。
 *
 * 唯一消费者是落格几何：`mergeFrameDocBlocks` 要把 VLM 的千分比 bbox 换算成像素框，
 * 必须有原图宽高。图片索引（`imageOcrPipeline`）与视频拆解（`services/video/videoOcr`）
 * 都用这一份实现——两处各写一遍宽度解析，迟早在一处支持了 webp、另一处没跟上。
 *
 * 只读头部几十字节：图片原图动辄几 MB，为了一个宽高整读一遍不划算。
 */
import { open } from 'node:fs/promises';
/** JPEG SOF 段标记范围（C0~CF）中的非 SOF 标记：DHT / JPG / DAC */
const JPEG_NON_SOF_MARKERS = new Set([0xc4, 0xc8, 0xcc]);
/**
 * 从图像文件头读尺寸（PNG IHDR / JPEG SOF）。
 * 架构裁定 D3：ffprobe 宽高与 ffmpeg 实际输出在旋转元数据下可能不一致，
 * 文件头是唯一真值；不依赖 ffprobe。导出供单测（合成字节流）。
 *
 * 不支持的头（bmp/gif/webp 等）返回 `undefined`：调用方据此放弃几何消费，
 * 而不是猜一个尺寸（猜错会把表格圈到别的文字上）。
 */
export async function readImageSize(framePath) {
    let handle = null;
    try {
        handle = await open(framePath, 'r');
        const head = Buffer.alloc(24);
        const { bytesRead, buffer } = await handle.read(head, 0, 24, 0);
        if (bytesRead >= 24 && buffer.readUInt32BE(12) === 0x49484452) {
            // PNG：IHDR 固定在字节 16~23（big-endian uint32 × 2）
            return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
        }
        if (bytesRead >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8)
            return await readJpegSize(handle);
        return undefined;
    }
    catch {
        return undefined;
    }
    finally {
        await handle?.close();
    }
}
/**
 * JPEG SOF 扫描：顺序跳段（每段只读窗口字节 marker + 段长），遇到 SOF 读高宽。
 * 段布局：[FF 填充…][marker][lenHi lenLo][负载…]，len 含自身 2 字节。
 * 读窗口 8 字节：marker 与段长共需 3 字节，余量容忍 ≤5 个 0xFF 填充字节。
 */
async function readJpegSize(handle) {
    let pos = 2; // 跳过 SOI（0xFFD8）
    const buf = Buffer.alloc(8);
    // 段数护栏：SOF 前的 APP/DQT 等头部段通常 ≤ 20，超限视为异常文件直接放弃
    for (let guard = 0; guard < 64; guard += 1) {
        const { bytesRead, buffer } = await handle.read(buf, 0, buf.length, pos);
        if (bytesRead < 2 || buffer[0] !== 0xff)
            return undefined;
        let offset = 1;
        while (offset < bytesRead && buffer[offset] === 0xff)
            offset += 1; // 0xFF 填充
        if (offset >= bytesRead - 2)
            return undefined;
        const marker = buffer[offset];
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
            pos += offset + 1; // 无长度段（RST/TEM/SOI/EOI）
            continue;
        }
        if (offset + 3 > bytesRead)
            return undefined;
        const segLen = buffer.readUInt16BE(offset + 1);
        if (segLen < 2)
            return undefined;
        if (marker >= 0xc0 && marker <= 0xcf && !JPEG_NON_SOF_MARKERS.has(marker)) {
            // SOF 负载：[precision][height][width][…]，height/width 各 2 字节 big-endian
            const sof = Buffer.alloc(7);
            const { bytesRead: sofRead, buffer: sofBuf } = await handle.read(sof, 0, 7, pos + offset + 3);
            if (sofRead < 7)
                return undefined;
            return { height: sofBuf.readUInt16BE(1), width: sofBuf.readUInt16BE(3) };
        }
        pos += offset + segLen + 1; // 下一段 = 填充 + marker(1B) + 段长(2B) + 负载(segLen-2B)
    }
    return undefined;
}
