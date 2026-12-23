/**
 * Sparse 行缓存——纯逻辑层（可测试）
 *
 * 解决的问题：`searchSparse` 每次检索都要把整张向量表的 sparse 列
 * （`chunkId` / `sparseVector` / `sparseIndices`）读进内存再做点积，
 * 与 topK 无关；同一案件反复检索时这部分 IO 完全是重复开销。
 *
 * 本模块只做「按案件缓存行数组」这一件事：无 io、无 LanceDB import，
 * 失效由调用方在写入/删除后显式 delete。
 *
 * Story 1.6
 */
// ─── 常量 ─────────────────────────────────────────────────────────────────────
/**
 * 默认上限。
 *
 * - `maxTotalTerms = 3_000_000`：非零项是稀疏向量的内存主体。探针实测每项约
 *   18.5 字节（10k 行 / 2,549,404 项 / 44.9MB，GC 前后 `heapUsed` 差，3 次逐位复现），
 *   故 3,000,000 项约 55MB；取 3M 是为了同时容下万级 chunk 案件（bench 10k 形状
 *   2,549,404 项）与千级 chunk 案件（254,940 项）；
 * - `ttlMs = 10 分钟`：写路径已有失效点，TTL 只用来兜底进程内长时间不活动的案件。
 */
export const DEFAULT_SPARSE_CACHE_LIMITS = {
    maxEntries: 8,
    maxTotalTerms: 3_000_000,
    ttlMs: 10 * 60 * 1000
};
// ─── 缓存 key ────────────────────────────────────────────────────────────────
/**
 * 构造缓存 key
 *
 * 必须带 `workspacePath`：`caseId` 在单机内唯一，但案件目录搬迁、重新绑定、
 * `closeLanceDBForWorkspace` 之后同名 caseId 可能指向另一张物理表，
 * 只用 caseId 会跨表脏读。
 */
export function buildSparseCacheKey(workspacePath, caseId) {
    return `${workspacePath}::${caseId}`;
}
// ─── 工厂 ────────────────────────────────────────────────────────────────────
/**
 * 创建 sparse 行缓存
 *
 * @param limits 覆盖默认上限（未提供的项取默认值）
 * @param now    取当前时间（测试可注入）
 */
export function createSparseRowCache(limits = {}, now = Date.now) {
    const resolved = { ...DEFAULT_SPARSE_CACHE_LIMITS, ...limits };
    // Map 保留插入顺序：淘汰即「删第一个」，不做 LRU（命中只刷新 lastAccess）
    const entries = new Map();
    let totalTerms = 0;
    const dropEntry = (key) => {
        const entry = entries.get(key);
        if (!entry)
            return;
        totalTerms -= entry.termCount;
        entries.delete(key);
    };
    return {
        get(key) {
            const entry = entries.get(key);
            if (!entry)
                return null;
            const current = now();
            if (current - entry.storedAt > resolved.ttlMs) {
                dropEntry(key);
                return null;
            }
            return entry.rows;
        },
        set(key, rows, termCount) {
            // 单条就超总预算：不缓存，调用方回落到「每次读表」
            if (termCount > resolved.maxTotalTerms) {
                dropEntry(key);
                return false;
            }
            // 覆盖写：先扣掉旧条目的计数，避免重复累加
            dropEntry(key);
            // 先腾空间再写入：条目数到顶或非零项超预算时，按插入序淘汰最旧的一条
            while (entries.size > 0) {
                const overCount = entries.size >= resolved.maxEntries;
                const overTerms = totalTerms + termCount > resolved.maxTotalTerms;
                if (!overCount && !overTerms)
                    break;
                const oldestKey = entries.keys().next().value;
                dropEntry(oldestKey);
            }
            entries.set(key, { rows, termCount, storedAt: now() });
            totalTerms += termCount;
            return true;
        },
        delete(key) {
            dropEntry(key);
        },
        clear() {
            entries.clear();
            totalTerms = 0;
        },
        size() {
            return entries.size;
        },
        termCount() {
            return totalTerms;
        }
    };
}
