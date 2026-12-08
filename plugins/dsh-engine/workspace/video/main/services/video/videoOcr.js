/**
 * 视频拆解 · 帧 OCR 通道（spec-录屏转聊天台账 CAP-3）
 *
 * 复用既有本地 OCR 管线（processImageWithOcr → OnnxWorkerClient → pp-ocrv6-ch），
 * 画面全程不出本机（与图片材料同档隐私）。
 *
 * 红线（技术验证 tech-verification.md）：
 * - 禁用方向矫正：留白帧会被方向模型误判旋转，实测置信度 0.93 → 0.36；
 * - 不做外部放大预处理：放大 3x 实测无收益。
 */
import { getGlobalModelManager } from '../../knowledge-engine/index.js';
import { getOnnxInferenceClient } from '../../knowledge-engine/worker/onnxWorkerClient.js';
import { readImageSize } from '../../knowledge-engine/parsing/imageSize.js';
import log from '../logger.js';
/**
 * 尺寸读取实现已下沉到 `knowledge-engine/parsing/imageSize`（图片索引与视频拆解共用一份）。
 * 这里保留同名转出：既有调用方与单测的导入路径不变。
 */
export { readImageSize } from '../../knowledge-engine/parsing/imageSize.js';
/** OCR 模型目录（缺省时由引擎回落默认模型路径） */
function resolveOcrModelDir() {
    return (getGlobalModelManager()
        ?.getModelPath('pp-ocrv6-ch')
        ?.replace(/[\\/]model\.onnx$/, '') ?? undefined);
}
/**
 * 预热一帧 OCR 的会话（只建会话，不识别）——供双路池在**抽帧期间并行**拉起 worker。
 *
 * 不放真实帧：此时帧还在 ffmpeg 里，用假帧预热没有任何收益；建会话本身才是那 180s 的开销。
 * 失败如实抛错（与单页识别路径「预热失败不降级」的旧语义不同，这是刻意区分的）：
 * 池需要知道这一路到底能不能干活，才能决定是开两路还是退回单路。
 */
export async function warmupFrameOcr(client) {
    const target = client ?? getOnnxInferenceClient();
    const modelDir = resolveOcrModelDir();
    if (typeof target.warmupOcrSession === 'function') {
        await target.warmupOcrSession(modelDir);
        return;
    }
    await target.initialize();
}
/**
 * 视频拆解前置检查：OCR 引擎是否可用。
 * 引擎不可用时不空转抽帧（避免几分钟抽帧后才发现识别不了）。
 */
export function isOcrEngineAvailable() {
    const status = getOnnxInferenceClient().getStatus();
    return status.status !== 'failed' && !status.degradedCapabilities.includes('ocr');
}
/**
 * 识别单帧图片的文字行。
 * 失败不抛错（部分帧失败不应中断整段拆解），由调用方统计失败数并在档案标「待核」。
 *
 * timeoutMs 是**含排队**的预算：ocrParser 的 withTimeout 从发送 RPC 起计时，而
 * 单个 ONNX worker 进程内串行执行，视频侧多路并发时后排请求的排队时间会一起算进来。
 * 调用方必须按并发度给足余量（见 `selectFrameOcrTimeoutMs`）。
 *
 * client 不传时用全局单例（图片索引 / 视频拆解共用）；双路池会显式传入自己那一路的
 * 客户端——池绝不能碰单例，否则「视频 OCR + 图片索引」会在同一个进程里互相排队。
 */
export async function recognizeFrameLines(framePath, options = {}) {
    if (options.signal?.aborted)
        return { ok: false, reason: '任务已取消' };
    try {
        const { processImageWithOcr } = await import('../../knowledge-engine/parsing/index.js');
        const modelDir = resolveOcrModelDir();
        const result = await processImageWithOcr(framePath, options.client ?? getOnnxInferenceClient(), {
            ocrParserOptions: {
                ...(modelDir ? { modelPath: modelDir } : {}),
                ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
                // 红线：录屏帧禁用方向矫正
                enableDocOrientation: false
            },
            onOcrPhaseChange: options.onPhaseChange
        });
        if (result.ocrStatus !== 'completed' || result.contentBlocks.length === 0) {
            if (result.ocrStatus === 'failed') {
                // 超时单独成类：池的连续超时熔断必须能把它与「引擎坏/帧读不出」区分开
                if (result.ocrError === 'OCR_TIMEOUT') {
                    return { ok: false, reason: 'OCR 识别超时', timeout: true };
                }
                return { ok: false, reason: 'OCR 识别失败' };
            }
            return { ok: false, reason: '未识别出文字' };
        }
        // 行级定位优先：lines 直接从带坐标行派生，保证与 positionedLines 一一对应
        // （分边判定与行合并都依赖这一前提；坐标行文本与整页文本可能差行内空白，不影响比较口径）
        const positionedLines = result.positionedLines
            ?.map((line) => ({ ...line, text: line.text.trim() }))
            .filter((line) => line.text.length > 0);
        if (positionedLines && positionedLines.length > 0) {
            return {
                ok: true,
                lines: positionedLines.map((line) => line.text),
                positionedLines,
                // 尺寸随 OCR 结果同路返回（图片管线读同一份头）；缺失时再补读一次兜底，
                // 保视频侧 frameSize 的口径与改造前一致（录像帧恒为 JPEG，实测恒有值）
                frameSize: result.frameSize ?? (await readImageSize(framePath))
            };
        }
        // 兜底（引擎未回传行分组）：退回整页文本拆行，无坐标口径
        const text = result.contentBlocks
            .map((block) => block.content)
            .join('\n')
            .trim();
        if (!text)
            return { ok: true, lines: [] };
        return {
            ok: true,
            lines: text
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter((line) => line.length > 0)
        };
    }
    catch (err) {
        if (options.signal?.aborted)
            return { ok: false, reason: '任务已取消' };
        log.warn(`[videoOcr] 帧识别异常: ${framePath}`, err);
        return { ok: false, reason: 'OCR 引擎异常' };
    }
}
/**
 * 有界并发遍历（OCR 路数 1~2，SPEC Constraints「并发边界」）。
 * 结果顺序与输入顺序一致；取消后不再领取新任务，已在跑的任务自然收尾。
 */
export async function mapWithConcurrency(items, limit, worker, signal) {
    const results = new Array(items.length);
    const concurrency = Math.max(1, Math.min(limit, items.length || 1));
    let cursor = 0;
    const runners = [];
    for (let slot = 0; slot < concurrency; slot += 1) {
        runners.push((async () => {
            for (;;) {
                if (signal?.aborted)
                    return;
                const index = cursor;
                cursor += 1;
                if (index >= items.length)
                    return;
                results[index] = await worker(items[index], index);
            }
        })());
    }
    await Promise.all(runners);
    return results;
}
