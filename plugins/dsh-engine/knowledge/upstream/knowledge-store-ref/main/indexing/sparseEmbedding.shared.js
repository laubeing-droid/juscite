/**
 * Sparse Embedding 纯逻辑层（可测试）
 *
 * 从索引管线 embedding 阶段提取的纯函数，
 * 不依赖 Electron / LanceDB / ONNX，只依赖类型与接口。
 * Story KE 4.2
 */
/**
 * 根据 dense 向量与稀疏编码结果构建 VectorUpsertItem
 *
 * - available=true：写入 dense+sparse（双写路径）
 * - available=false：写入 dense-only，sparse 列置 null（降级路径）
 *
 * @param chunkId      chunk ULID
 * @param vector       dense 向量
 * @param sparseResult SparseEncoder.encodeSparse() 返回值
 * @param metadata     chunk 业务元数据（documentId、caseId 等）
 */
export function buildVectorUpsertItem(chunkId, vector, sparseResult, metadata = {}) {
    return {
        chunkId,
        vector,
        metadata,
        sparseVector: sparseResult.available ? sparseResult.sparseValues : null,
        sparseIndices: sparseResult.available ? sparseResult.sparseIndices : null
    };
}
