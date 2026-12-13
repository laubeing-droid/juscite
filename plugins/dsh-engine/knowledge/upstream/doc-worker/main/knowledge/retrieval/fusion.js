/**
 * 检索结果融合——RRF（Reciprocal Rank Fusion）
 *
 * Story 4.3：从两路固定参数升级为 N 路 RecallSource 数组接口，
 * 支持密集向量 + 稀疏向量 + 全文三路融合。
 * 保留 fuseHybridResults 作为兼容包装。
 */
const DEFAULT_RRF_K = 60;
// ─── RRF 核心函数 ─────────────────────────────────────────────────────────────
/**
 * RRF 贡献值累加
 *
 * RRF 公式：score += 1 / (k + rank + 1)
 * - rank 为 0-based（第 1 条结果 rank=0）
 * - k 默认 60
 */
function addRrfContribution(current, rank, rrfK) {
    return current + 1 / (rrfK + rank + 1);
}
/**
 * N 路 RRF 融合核心函数（Story 4.3 AC-2）
 *
 * 接受 RecallSource 数组，天然支持 2 路 / 3 路 / N 路。
 * 每路 hits 按 rank 贡献 RRF 得分，同一 chunkId 多路命中时累加。
 *
 * @param sources 召回源数组
 * @param topK    返回数量上限
 * @param rrfK    RRF 常数 k，默认 60
 * @returns 融合后的检索结果
 */
export function reciprocalRankFusion(sources, topK, rrfK = DEFAULT_RRF_K) {
    // 防御性验证：rrfK 必须为正数
    if (rrfK <= 0) {
        throw new Error(`rrfK must be positive, received: ${rrfK}`);
    }
    const fused = new Map();
    for (const source of sources) {
        for (let index = 0; index < source.hits.length; index++) {
            const hit = source.hits[index];
            const rank = index; // 0-based rank
            const existing = fused.get(hit.chunkId);
            const sourceScore = source.getScore(hit) ?? null;
            if (!existing) {
                fused.set(hit.chunkId, {
                    ...hit,
                    vectorScore: source.name === 'vector' ? sourceScore : (hit.vectorScore ?? null),
                    textScore: source.name === 'text' ? sourceScore : (hit.textScore ?? null),
                    sparseScore: source.name === 'sparse_vector' ? sourceScore : (hit.sparseScore ?? null),
                    fusedScore: addRrfContribution(0, rank, rrfK),
                    matchedBy: source.name
                });
                continue;
            }
            existing.fusedScore = addRrfContribution(existing.fusedScore, rank, rrfK);
            // 填充本路得分
            if (source.name === 'vector') {
                existing.vectorScore = sourceScore;
            }
            else if (source.name === 'text') {
                existing.textScore = sourceScore;
            }
            else if (source.name === 'sparse_vector') {
                existing.sparseScore = sourceScore;
            }
            // matchedBy 语义：'both' 表示"任意两路或三路同时命中"（Story 4.3 AC-5）
            if (existing.matchedBy !== source.name) {
                existing.matchedBy = 'both';
            }
        }
    }
    return Array.from(fused.values())
        .sort((a, b) => {
        if (b.fusedScore !== a.fusedScore) {
            return b.fusedScore - a.fusedScore;
        }
        const bSecondary = Math.max(b.vectorScore ?? 0, b.textScore ?? 0, b.sparseScore ?? 0);
        const aSecondary = Math.max(a.vectorScore ?? 0, a.textScore ?? 0, a.sparseScore ?? 0);
        if (bSecondary !== aSecondary) {
            return bSecondary - aSecondary;
        }
        return a.chunkIndex - b.chunkIndex;
    })
        .slice(0, topK)
        .map((hit) => ({
        chunkId: hit.chunkId,
        documentId: hit.documentId,
        documentTitle: hit.documentTitle,
        content: hit.content,
        positions: hit.positions,
        prevChunkId: hit.prevChunkId,
        nextChunkId: hit.nextChunkId,
        chunkIndex: hit.chunkIndex,
        matchedBy: hit.matchedBy,
        scores: {
            fused: hit.fusedScore,
            vector: hit.vectorScore ?? null,
            text: hit.textScore ?? null,
            // Story 4.3：sparse 得分从 null 改为实际值（如有）
            sparse: hit.sparseScore ?? null
        }
    }));
}
// ─── 兼容包装 ─────────────────────────────────────────────────────────────────
/**
 * 混合检索结果融合（两路兼容包装）
 *
 * Story 4.3：保留原有函数签名，内部转调 reciprocalRankFusion。
 * 接受 FuseThreeWayResultsInput（含可选 sparseHits），
 * sparseHits 为 undefined 或空数组时只传两路 source（AC-4 降级兼容）。
 */
export function fuseHybridResults(input) {
    const sources = [
        { hits: input.vectorHits, name: 'vector', getScore: (h) => h.vectorScore },
        { hits: input.textHits, name: 'text', getScore: (h) => h.textScore }
    ];
    // 三路扩展：sparseHits 可用时加入第三路
    const threeWayInput = input;
    if (threeWayInput.sparseHits && threeWayInput.sparseHits.length > 0) {
        sources.push({
            hits: threeWayInput.sparseHits,
            name: 'sparse_vector',
            getScore: (h) => h.sparseScore
        });
    }
    return reciprocalRankFusion(sources, input.topK, input.rrfK ?? DEFAULT_RRF_K);
}
