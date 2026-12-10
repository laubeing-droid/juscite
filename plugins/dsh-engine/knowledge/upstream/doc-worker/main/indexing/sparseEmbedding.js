/**
 * Sparse Embedding 运行时辅助模块（P05-W09 适配版）
 *
 * 为索引管线（jobScheduler）提供稀疏向量编码能力。
 *
 * 与 doc-worker 原件的边界差异（KNOWLEDGE-MATERIALS-BOUNDARIES-01）：
 * - 删除原第 15 行 `import { getGlobalModelManager, isSparseVectorFeatureEnabled }
 *   from '../knowledge-engine/index.js'` 与 NOOP 隐性成功分支——不再有全局模型管理器；
 * - 改从 materials.encode({texts:[content],kind:'sparse'}) 取稀疏
 *   （一次 CPU forward 同时产出 dense+sparse 命名输出）；
 * - encodeSparseForChunk(content, context) 保持返回 {available,sparseValues,sparseIndices}
 *   供原索引链；调用失败 return {available:false,reason:'<具名原因>'}——
 *   仅索引侧允许明确 degraded 写入；搜索侧必须抛为降级，不得 fulfilled []。
 */
/** materials 服务由 createMaterialService 装配时注入（模块级单例引用） */
let _materials = null;
/**
 * 注入 materials 服务（由 materials.mjs 的 createMaterialService 调用）。
 * 传入 null 可解除装配（插件 close 时）。
 */
export function setMaterialsService(materials) {
    _materials = materials;
}
/**
 * 对 chunk 文本尝试稀疏向量编码。
 *
 * 软失败：任何错误均降级为 available:false 并附具名 reason，不 throw，不中断 IndexJob。
 * 日志包含 documentId 与 chunkId 上下文，便于排查。
 *
 * @param content     chunk 文本
 * @param context     { documentId, chunkId }——用于日志
 * @returns           {available:true,sparseValues,sparseIndices} 或
 *                    {available:false,reason:'<具名原因>'}
 */
export async function encodeSparseForChunk(content, context) {
    if (!_materials) {
        return { available: false, reason: 'materials_not_wired' };
    }
    try {
        const encoded = await _materials.encode({ texts: [content], kind: 'sparse' }, { signal: context?.signal });
        const row = encoded.rows[0];
        return {
            available: true,
            sparseValues: row?.sparseValues ?? [],
            sparseIndices: row?.sparseIndices ?? []
        };
    }
    catch (err) {
        console.warn(`[indexing/sparseEmbedding] 稀疏向量编码异常（降级），` +
            `文档: ${context?.documentId}，块: ${context?.chunkId}，错误: ` +
            (err instanceof Error ? err.message : String(err)));
        return { available: false, reason: err?.code ?? 'sparse_encode_failed' };
    }
}
