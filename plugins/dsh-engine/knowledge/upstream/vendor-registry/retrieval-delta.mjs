/**
 * vendor-registry 检索差量转写（A1235，机械转写自 law-review-local/app/retrieval/）
 *
 * 转写来源与对应：
 * - rag_child_index.py：页指纹（BLAKE2b 页 hash）、backend/model/dims/chunk-version
 *   四元组懒缓存、32 条嵌入批次（EMBED_BATCH_SIZE）、10000 子块预算
 *   （MAX_CHILDREN）与超预算页级回退（ChildScanBudgetExceeded → 页级回退）；
 * - rag_chunks.py：400/50 窗口（pageChunks）与 CHUNK_VERSION。
 *
 * 固定语义（KNOWLEDGE-MATERIALS-BOUNDARIES-01 / A1235 take）：
 * - 模型签名含 model/dim/pooling；签名变更先算全部新向量后同事务换，
 *   失败留旧可读索引（不翻 pointer）；
 * - 身份映射用现 sourceId + 原 revision（Juscite UUID 不改 ULID）；
 * - 原 hashed_embedding（BLAKE2b 有符号 384 维伪向量）只作变更指纹，
 *   绝不参与语义召回；
 * - 模型维度/签名变更只重建该域需变块（shouldRebuildChunk 判定）；
 * - P05-W10 在本文件追加页级排序/多样性函数。
 */
import { createHash } from 'node:crypto';
// ─── 常量（rag_child_index.py / rag_chunks.py 原值） ─────────────────────────
/** 子块预算上限（rag_child_index.MAX_CHILDREN） */
export const MAX_CHILDREN = 10_000;
/** 嵌入批次条数（rag_child_index.EMBED_BATCH_SIZE / A1235 固定 32） */
export const EMBED_BATCH_SIZE = 32;
/** 子块窗口版本号（rag_chunks.CHUNK_VERSION） */
export const CHUNK_VERSION = 'page-child-400-overlap50-v1';
/** 默认子块窗口（rag_chunks.DEFAULT_CHUNK_PROFILE = sentence-400） */
export const DEFAULT_CHUNK_SIZE = 400;
export const DEFAULT_CHUNK_OVERLAP = 50;
/** 页级回退窗口版本（rag_chunks.WHOLE_PAGE_CHUNK_VERSION） */
export const WHOLE_PAGE_CHUNK_VERSION = 'page-whole-v1';
/**
 * 子块窗口切分（rag_chunks.page_chunks 机械转写）。
 *
 * 400 字窗口、50 字重叠；窗口尾部在半个窗口之后找句末标点（。！？；\n）
 * 收在最后一个边界。超预算页级回退时用 size=null 整页成块。
 *
 * @param text    页文本（不变的原文）
 * @param size    窗口大小（null = 整页一块）
 * @param overlap 重叠字符数
 * @returns [{charStart,charEnd,text}]
 */
export function pageChunks(text, size = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_CHUNK_OVERLAP) {
    if (size === null) {
        if (overlap !== 0) {
            throw new Error('Whole-page chunking does not support overlap');
        }
        return text.trim() ? [{ charStart: 0, charEnd: text.length, text }] : [];
    }
    if (size < 2 || !(overlap >= 0 && overlap < size)) {
        throw new Error('Invalid chunk size or overlap');
    }
    const chunks = [];
    let start = 0;
    while (start < text.length) {
        let end = Math.min(start + size, text.length);
        if (end < text.length) {
            const window = text.slice(start + Math.floor(size / 2), end);
            const boundaryRegex = /[。！？；\n]/g;
            let lastBoundaryEnd = null;
            let match;
            while ((match = boundaryRegex.exec(window)) !== null) {
                lastBoundaryEnd = match.index + match[0].length;
            }
            if (lastBoundaryEnd !== null) {
                end = start + Math.floor(size / 2) + lastBoundaryEnd;
            }
        }
        if (text.slice(start, end).trim()) {
            chunks.push({ charStart: start, charEnd: end, text: text.slice(start, end) });
        }
        if (end === text.length) {
            break;
        }
        start = Math.max(start + 1, end - overlap);
    }
    return chunks;
}
/**
 * 页指纹（rag_child_index._content_hash；A1235 定 BLAKE2b）。
 *
 * 对页原文取 BLAKE2b（512 位）十六进制摘要，作懒缓存的「内容未变」判据。
 * 换任何一侧（内容/模型签名/窗口版本）都必须重建该页。
 */
export function computePageHash(text) {
    return createHash('blake2b512').update(String(text ?? ''), 'utf8').digest('hex');
}
/**
 * 模型签名（懒缓存键的一部分）：model/dim/pooling 三元组编码。
 * 任一分量变化都会让四元组缓存键失配，从而只重建该域需变块。
 */
export function buildModelIdentity({ modelId, dimensions, pooling }) {
    return `${modelId}|dim=${dimensions}|pooling=${pooling ?? 'none'}`;
}
/**
 * 子块懒缓存元数据命中判定（rag_child_index._read_snapshot 的 state 匹配段转写）。
 *
 * 四元组缓存键：pageHash + chunkVersion + modelIdentity(backend/model/dims/pooling)
 * + dimensions 全部一致且 childCount 在预算内 → 该页子块可复用；否则重建。
 *
 * @param state 已登记的缓存状态 {pageHash,chunkVersion,modelIdentity,dimensions,childCount}
 * @param expect 本次构建的四元组与页指纹
 */
export function shouldRebuildChunk(state, expect) {
    if (!state) {
        return true;
    }
    return Boolean(
        state.pageHash !== expect.pageHash ||
        state.chunkVersion !== expect.chunkVersion ||
        state.modelIdentity !== expect.modelIdentity ||
        Number(state.dimensions) !== Number(expect.dimensions) ||
        !(Number(state.childCount) >= 0 && Number(state.childCount) <= expect.maxChildren)
    );
}
/**
 * 嵌入批次切分（rag_child_index EMBED_BATCH_SIZE=32 转写）。
 * 保序；最后一批可能不足 32。
 */
export function buildEmbeddingBatches(texts, batchSize = EMBED_BATCH_SIZE) {
    if (!Number.isInteger(batchSize) || batchSize < 1) {
        throw new RangeError(`批大小必须为正整数，收到：${batchSize}`);
    }
    const batches = [];
    for (let offset = 0; offset < texts.length; offset += batchSize) {
        batches.push(texts.slice(offset, offset + batchSize));
    }
    return batches;
}
/**
 * 子块预算计划（rag_child_index 的 MAX_CHILDREN 判定 + 超预算页级回退）。
 *
 * reused + pending ≤ 10000 才按子块窗口切；超预算时对该案整案回退为
 * 页级索引（每页一个 child，版本号换 WHOLE_PAGE_CHUNK_VERSION 避免 400 行
 * 被当成整页行复用），绝不静默丢页。
 *
 * @param pages             [{sourceId,revision,pageKey,text}] 页清单
 * @param cachedChildCounts pageKey → 已缓存子块数
 * @param maxChildren       预算上限（默认 MAX_CHILDREN）
 * @returns {mode:'child'|'page', plans:[{pageKey,text,chunks,chunkVersion,reused}], totalChildren}
 */
export function subChunkBudgetPlan(pages, cachedChildCounts = new Map(), maxChildren = MAX_CHILDREN) {
    const plans = [];
    let totalChildren = 0;
    for (const page of pages) {
        const cachedCount = cachedChildCounts.get(page.pageKey) ?? 0;
        const childCount = Math.max(0, Number(cachedCount));
        if (totalChildren + childCount > maxChildren) {
            // 超预算：整案回退页级（每个 child 状态被视作全部失效，页级重算）
            return {
                mode: 'page',
                plans: pages.map((p) => ({
                    pageKey: p.pageKey,
                    sourceId: p.sourceId,
                    revision: p.revision,
                    chunks: pageChunks(p.text, null, 0),
                    chunkVersion: WHOLE_PAGE_CHUNK_VERSION,
                    reused: false
                })),
                totalChildren: pages.length
            };
        }
        const chunks = pageChunks(page.text);
        if (totalChildren + childCount + chunks.length > maxChildren) {
            // 本页加入后超预算：同样整案回退页级
            return {
                mode: 'page',
                plans: pages.map((p) => ({
                    pageKey: p.pageKey,
                    sourceId: p.sourceId,
                    revision: p.revision,
                    chunks: pageChunks(p.text, null, 0),
                    chunkVersion: WHOLE_PAGE_CHUNK_VERSION,
                    reused: false
                })),
                totalChildren: pages.length
            };
        }
        totalChildren += chunks.length;
        plans.push({
            pageKey: page.pageKey,
            sourceId: page.sourceId,
            revision: page.revision,
            chunks,
            chunkVersion: CHUNK_VERSION,
            reused: false
        });
    }
    return { mode: 'child', plans, totalChildren };
}
/**
 * 变更指纹（vendor-registry hashed_embedding 概念转写）：BLAKE2b 有符号 384 维伪向量。
 *
 * ⚠️ 只作「同一 sourceId+revision 内容是否变化」的变更指纹，绝不参与语义召回
 * （它不是嵌入，是哈希派生）；语义向量一律走 materials.encode 的真实模型输出。
 */
export function computeChangeFingerprint(text, dimensions = 384) {
    const digest = createHash('blake2b512').update(String(text ?? ''), 'utf8').digest();
    const values = new Array(dimensions);
    for (let i = 0; i < dimensions; i++) {
        const byte = digest[i % digest.length];
        // 有符号：把 0..255 映射到 -128..127
        values[i] = byte - 128;
    }
    return values;
}

export function selectPagesWithDiversity(candidates, limit) {
  const pages = new Set();
  const chosen = [];
  const counts = new Map();
  const cap = limit === 1 ? 1 : Math.max(1, Math.floor(limit * 0.6));
  for (const candidate of candidates) {
    const page = candidate.position?.pageNumber;
    const pageKey = JSON.stringify([candidate.documentId, page ?? candidate.chunkId]);
    const count = counts.get(candidate.documentId) ?? 0;
    if (pages.has(pageKey) || count >= cap) continue;
    pages.add(pageKey);
    chosen.push(candidate);
    counts.set(candidate.documentId, count + 1);
    if (chosen.length === limit) break;
  }
  return { items: chosen, partial: chosen.length < limit, singleResultException: limit === 1,
    sourceShare: Object.fromEntries([...counts].map(([id, count]) => [id, count / chosen.length])) };
}
