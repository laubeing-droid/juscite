export async function searchSparseChunks(input, { adapter, locations, embeddings, allowedByCase, signal }) {
    if (!allowedByCase.size) return [];
    const { sparseValues, sparseIndices } = await embeddings();
    if (!sparseValues || !sparseIndices || sparseIndices.length !== sparseValues.length) {
        throw Object.assign(new Error('sparse output unavailable'), { code: 'SPARSE_INDEX_UNAVAILABLE' });
    }
    const paths = [...allowedByCase].map(([caseId, allowedChunkIds]) => {
        signal?.throwIfAborted();
        const location = locations(caseId);
        return adapter.searchSparse(sparseValues, sparseIndices, input.recallTopK, { ...location, allowedChunkIds });
    });
    const hits = (await Promise.all(paths)).flat();
    return hits.sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId)).slice(0, input.recallTopK);
}
