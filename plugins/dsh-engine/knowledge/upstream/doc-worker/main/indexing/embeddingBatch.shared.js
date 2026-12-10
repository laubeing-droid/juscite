/**
 * 嵌入批处理纯逻辑层（可测试）
 *
 * 把「N 次串行远端往返」压成「ceil(N / EMBEDDING_BATCH_SIZE) 次」，并在服务商
 * 报批量超限（413 / batch size / too many tokens 等）时对该批对半拆分重试。
 *
 * 不依赖 Electron / LanceDB / ONNX / 网络，只依赖入参函数。
 * perf-1-5
 */
/**
 * 单批文本条数。
 *
 * P05-W09 按 A1235 差量固定 32 条/批（本地 BGE-M3 单 CPU forward 的吞吐甜点，
 * 与 vendor-registry rag_child_index 的 32 条嵌入批次一致）。超限时由
 * {@link mapEmbeddingBatches} 对半拆分兜底，不做动态探测。
 */
export const EMBEDDING_BATCH_SIZE = 32;
/**
 * 按固定大小切分数组，保持原顺序；最后一批可能不足 size。
 *
 * @param items 待切分数组（不改动原数组）
 * @param size  每批条数，必须为正整数
 */
export function chunkBySize(items, size) {
    if (!Number.isInteger(size) || size < 1) {
        throw new RangeError(`批大小必须为正整数，收到：${size}`);
    }
    const batches = [];
    for (let offset = 0; offset < items.length; offset += size) {
        batches.push(items.slice(offset, offset + size));
    }
    return batches;
}
/** 批量超限错误的判定规则（大小写不敏感） */
const BATCH_SIZE_ERROR_PATTERNS = [
    /\b413\b/,
    /batch size/i,
    /maximum[\s\S]*?(tokens|inputs)/i,
    /too many (tokens|inputs)/i
];
/**
 * 判断错误是否为「本批请求体过大」类错误。
 *
 * 覆盖：HTTP 413（状态码字段或消息文本）、OpenAI 兼容端点的 batch size /
 * maximum context length / too many tokens 等文案。
 *
 * @param error 任意抛出物（Error / 字符串 / 带 status 的对象）
 */
export function isBatchSizeError(error) {
    if (error === null || error === undefined)
        return false;
    if (typeof error === 'string')
        return matchesBatchSizeText(error);
    if (typeof error === 'object') {
        const candidate = error;
        if (candidate.status === 413 || candidate.statusCode === 413 || candidate.code === 413) {
            return true;
        }
        if (typeof candidate.message === 'string' && matchesBatchSizeText(candidate.message)) {
            return true;
        }
    }
    return false;
}
function matchesBatchSizeText(text) {
    return BATCH_SIZE_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}
/**
 * 分批调用嵌入函数，并按输入顺序拼接结果。
 *
 * - 顺序保证：返回值第 i 项恒对应 texts[i]，拆分重试也不打乱顺序
 * - 批次之间串行（调用方可在每批之间让出事件循环），批内不额外并发
 * - 某批抛 {@link isBatchSizeError} 时对该批对半拆分重试（16→8→4→2→1）；
 *   单条仍失败则向上抛出，由调用方按既有降级路径处理
 *
 * @param texts     待嵌入文本（可为空，空输入直接返回 []）
 * @param embed     批量嵌入函数（返回值长度须与入参一致）
 * @param batchSize 单批条数，默认 {@link EMBEDDING_BATCH_SIZE}
 */
export async function mapEmbeddingBatches(texts, embed, batchSize = EMBEDDING_BATCH_SIZE) {
    const results = [];
    for (const batch of chunkBySize(texts, batchSize)) {
        const vectors = await embedBatchResilient(batch, embed);
        results.push(...vectors);
    }
    return results;
}
/**
 * 单批嵌入，批量超限时递归对半拆分。
 *
 * 拆分用 slice 后「前一半再走一遍本函数、后一半再走一遍」，因此结果顺序天然保持。
 */
async function embedBatchResilient(batch, embed) {
    let vectors;
    try {
        vectors = await embed([...batch]);
        if (!Array.isArray(vectors) || vectors.length !== batch.length) {
            throw new Error(`嵌入返回数量不匹配：期望 ${batch.length}，实际 ${Array.isArray(vectors) ? vectors.length : '非数组'}`);
        }
    }
    catch (error) {
        // 数量不匹配不是「批太大」，不拆分，直接上抛
        if (!isBatchSizeError(error) || batch.length === 1)
            throw error;
        const mid = Math.ceil(batch.length / 2);
        console.warn(`[indexing/embedding] 嵌入批量超限，对半拆分重试：${batch.length} → ${mid} + ${batch.length - mid}；` +
            `错误摘要：${error instanceof Error ? error.message : String(error)}`);
        const head = await embedBatchResilient(batch.slice(0, mid), embed);
        const tail = await embedBatchResilient(batch.slice(mid), embed);
        return [...head, ...tail];
    }
    return vectors;
}
