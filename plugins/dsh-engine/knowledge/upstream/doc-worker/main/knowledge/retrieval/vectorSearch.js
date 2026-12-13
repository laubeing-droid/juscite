import { collectWithProgressiveRecall } from './retrievalFilter.shared.js';
export async function searchVectorChunks(input, { adapter, locations, embeddings, allowedByCase, signal }) {
    if (!allowedByCase.size) return [];
    const { dense } = await embeddings();
    if (!dense || dense.length !== 1024 || !dense.every(Number.isFinite)) {
        throw Object.assign(new Error('dense output unavailable'), { code: 'VECTOR_EMBEDDING_UNAVAILABLE' });
    }
    const paths = [...allowedByCase].map(async ([caseId, allowedChunkIds]) => {
        signal?.throwIfAborted();
        const location = locations(caseId);
        const options = { ...location, allowedChunkIds };
        return collectWithProgressiveRecall({
            topK: input.recallTopK, hasFilter: false, getKey: hit => hit.chunkId,
            isAllowed: hit => allowedChunkIds.has(hit.chunkId),
            fetch: limit => adapter.search(dense, limit, options),
        });
    });
    const hits = (await Promise.all(paths)).flat();
    return hits.sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId)).slice(0, input.recallTopK);
}
