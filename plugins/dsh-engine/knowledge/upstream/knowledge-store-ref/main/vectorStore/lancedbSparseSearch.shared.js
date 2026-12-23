/**
 * LanceDB Sparse 搜索点积计算——纯逻辑层（可测试）
 *
 * 本模块提取稀疏向量点积计算与排序逻辑，
 * 供 lancedb.ts 的 searchSparse 实现和单元测试直接使用。
 * Story KE 4.3；Story 1.8 增加双指针归并路径（索引有序时跳过 Map 构建）
 */
// ─── 纯函数 ────────────────────────────────────────────────────────────────────
/**
 * 输出 sparseVector / sparseIndices 长度不一致的告警
 *
 * 两个点积实现共用，保证回退路径与快速路径的可观测行为一致。
 */
function warnSparseLengthMismatch(docSparseLength, docIndicesLength) {
    console.warn('[lancedbSparseSearch] docSparse/docIndices 长度不一致，跳过该文档', `sparseVector.length=${docSparseLength}, sparseIndices.length=${docIndicesLength}`);
}
/**
 * 判断索引数组是否严格递增
 *
 * 空数组与单元素视为有序；出现相等元素（重复词表索引）视为无序——
 * 重复索引在 Map 路径上是「后写覆盖前写」，双指针无法复现该语义。
 */
export function isStrictlyAscending(indices) {
    for (let i = 1; i < indices.length; i++) {
        if (indices[i] <= indices[i - 1]) {
            return false;
        }
    }
    return true;
}
/**
 * 计算查询稀疏向量与文档稀疏向量的点积
 *
 * 仅遍历查询向量的非零项（queryIndices），
 * 在文档稀疏向量中查找对应索引位置的值并累加乘积。
 *
 * 点积公式：sum(query.sparseValues[i] * docSparseValues[query.sparseIndices[i]])
 *
 * @param querySparse   查询稀疏向量权重值
 * @param queryIndices  查询稀疏向量词表索引
 * @param docSparse     文档稀疏向量权重值（null 或空数组表示无 sparse 数据）
 * @param docIndices    文档稀疏向量词表索引（null 或空数组表示无 sparse 数据）
 * @returns 点积得分；文档无 sparse 数据时返回 0
 */
export function computeSparseDotProduct(querySparse, queryIndices, docSparse, docIndices) {
    // 文档无 sparse 数据时得分为 0（不贡献匹配）
    if (!docSparse || !docIndices || docSparse.length === 0 || docIndices.length === 0) {
        return 0;
    }
    // 防御性校验：sparseVector 与 sparseIndices 长度应一致
    if (docSparse.length !== docIndices.length) {
        warnSparseLengthMismatch(docSparse.length, docIndices.length);
        return 0;
    }
    // 构建文档稀疏向量的索引→值映射，加速查找
    const docMap = new Map();
    for (let i = 0; i < docIndices.length; i++) {
        docMap.set(docIndices[i], docSparse[i]);
    }
    // 计算点积：仅遍历查询的非零项
    let dotProduct = 0;
    for (let i = 0; i < queryIndices.length; i++) {
        const docValue = docMap.get(queryIndices[i]);
        if (docValue !== undefined) {
            dotProduct += querySparse[i] * docValue;
        }
    }
    return dotProduct;
}
/**
 * 计算点积——双指针归并版本（要求两侧索引均严格递增）
 *
 * 复杂度 O(queryIndices.length + docIndices.length)，不构建任何 Map，
 * 与 computeSparseDotProduct 在有序输入上结果逐位相等：
 * 归并顺序即 queryIndices 升序，浮点累加顺序与 Map 路径相同。
 *
 * 调用方必须先确认 isStrictlyAscending 为真；本函数不做有序性判断，
 * 乱序输入会得到错误结果。
 *
 * @param querySparse   查询稀疏向量权重值
 * @param queryIndices  查询稀疏向量词表索引（严格递增）
 * @param docSparse     文档稀疏向量权重值
 * @param docIndices    文档稀疏向量词表索引（严格递增）
 * @returns 点积得分；文档无 sparse 数据时返回 0
 */
export function computeSparseDotProductOrdered(querySparse, queryIndices, docSparse, docIndices) {
    if (!docSparse || !docIndices || docSparse.length === 0 || docIndices.length === 0) {
        return 0;
    }
    if (docSparse.length !== docIndices.length) {
        warnSparseLengthMismatch(docSparse.length, docIndices.length);
        return 0;
    }
    let queryPos = 0;
    let docPos = 0;
    let dotProduct = 0;
    while (queryPos < queryIndices.length && docPos < docIndices.length) {
        const queryIndex = queryIndices[queryPos];
        const docIndex = docIndices[docPos];
        if (queryIndex === docIndex) {
            dotProduct += querySparse[queryPos] * docSparse[docPos];
            queryPos++;
            docPos++;
        }
        else if (queryIndex < docIndex) {
            queryPos++;
        }
        else {
            docPos++;
        }
    }
    return dotProduct;
}
/**
 * 对查询稀疏向量与一批文档行进行点积计算、排序并返回 topK
 *
 * @param querySparse   查询稀疏向量权重值
 * @param queryIndices  查询稀疏向量词表索引
 * @param rows          LanceDB 表中读取的文档行
 * @param topK          返回数量上限
 * @param allowedChunkIds 可选的 chunkId 白名单（案件隔离过滤）
 * @returns 按得分降序排列的 topK 结果
 */
export function rankSparseRows(querySparse, queryIndices, rows, topK, allowedChunkIds) {
    const results = [];
    // 查询侧有序性只需判断一次
    const queryOrdered = isStrictlyAscending(queryIndices);
    for (const row of rows) {
        // 案件隔离过滤
        if (allowedChunkIds && !allowedChunkIds.has(row.chunkId)) {
            continue;
        }
        const docSparse = row.sparseVector;
        const docIndices = row.sparseIndices;
        // sparse 列全为 null 时跳过（旧数据无 sparse 列）
        if (!docSparse || !docIndices) {
            continue;
        }
        // 两侧都严格递增才走双指针；否则回退到 Map 路径，不排序、不改写入参数
        const score = queryOrdered && isStrictlyAscending(docIndices)
            ? computeSparseDotProductOrdered(querySparse, queryIndices, docSparse, docIndices)
            : computeSparseDotProduct(querySparse, queryIndices, docSparse, docIndices);
        // 得分为 0 的文档不作为命中结果
        if (score > 0) {
            results.push({ chunkId: row.chunkId, score });
        }
    }
    // 按得分降序排序，取 topK
    return results.sort((a, b) => b.score - a.score).slice(0, topK);
}
