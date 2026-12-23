import { resolveDegradedPaths } from './hybridSearch.shared.js';
import { fuseHybridResults } from './fusion.js';
import { listChunkPositions, listChunksByIds, searchTextChunks } from './textSearch.js';
import { searchVectorChunks } from './vectorSearch.js';
import { searchSparseChunks } from './sparseSearch.js';
import { rerankChunks } from './rerankService.js';
import { selectPagesWithDiversity } from '../../../../review-graph-ref/retrieval-delta.mjs';

const PATHS = ['vector', 'text', 'sparse_vector'];
function asHit(chunk, positions) {
    const { metadata, ...fields } = chunk;
    const labels = metadata && JSON.parse(metadata);
    const domain = /^(?:legal|statute)$/u.test(chunk.sourceType) ? 'legal'
        : /^(?:precedent|case_law)$/u.test(chunk.sourceType) ? 'precedent' : 'case';
    return { ...fields, type: 'document', domain, owner: domain === 'case' ? 'cases' : 'legal',
        articleId: labels?.articleId ?? null, authority: labels?.authority ?? null,
        positions, position: positions[0] ?? null };
}

export async function hybridSearch(input, deps) {
    const startedAt = Date.now();
    const { db, signal, allowedByCase, eligible, rerank } = deps;
    const settled = await Promise.allSettled([
        searchVectorChunks(input, deps),
        Promise.resolve().then(() => searchTextChunks(db, input, eligible, input.recallTopK)),
        searchSparseChunks(input, deps),
    ]);
    signal?.throwIfAborted();
    const [vector, text, sparse] = settled;
    const degradedPaths = resolveDegradedPaths({
        vectorSucceeded: vector.status === 'fulfilled', textSucceeded: text.status === 'fulfilled',
        sparseSucceeded: sparse.status === 'fulfilled',
    });
    if (degradedPaths.length === PATHS.length) {
        throw Object.assign(new Error('search_unavailable'), {code: 'search_unavailable', status: 503, degradedPaths});
    }
    const [vectorHits, textHits, sparseHits] = settled.map(result => result.value ?? []);
    const needed = new Set([...vectorHits, ...textHits, ...sparseHits].map(hit => hit.chunkId));
    const rows = listChunksByIds(db, needed).filter(row => allowedByCase.get(row.caseId)?.has(row.chunkId));
    const byId = new Map(rows.map(row => [row.chunkId, row]));
    const positions = listChunkPositions(db, new Set(byId.keys()));
    const hydrate = (hits, scoreField) => hits.filter(hit => byId.has(hit.chunkId))
        .map(({chunkId, score}) => ({ ...byId.get(chunkId), [scoreField]: score }));
    const fused = fuseHybridResults({
        vectorHits: hydrate(vectorHits, 'vectorScore'), textHits: hydrate(textHits, 'textScore'),
        sparseHits: hydrate(sparseHits, 'sparseScore'), topK: input.recallTopK,
    }).map(hit => ({ ...asHit(byId.get(hit.chunkId), positions.get(hit.chunkId) ?? []),
        scores: hit.scores, matchedBy: hit.matchedBy, candidateOrigin: 'direct' }));
    const ranked = input.rerankMode === 'noop'
        ? { chunks: fused, applied: false, degradationReason: null, elapsedMs: 0 }
        : await rerankChunks({ query: input.query, chunks: fused, signal, rerank, timeoutMs: deps.rerankTimeoutMs,
            strict: input.rerankMode === 'strict' });
    signal?.throwIfAborted();
    if (ranked.degradationReason && ranked.degradationReason !== 'not_configured') degradedPaths.push('reranker');
    let items = ranked.chunks.slice(0, input.topK);
    let diversity;
    if (input.pageDiversity) {
        // Expand only pages beside an actual hit, with the same scoped eligible rows.
        const candidates = ranked.chunks;
        let neighbors = [];
        if (input.topK > 1 && candidates.length) {
            const directPages = new Map();
            for (const candidate of candidates) {
                const pages = directPages.get(candidate.documentId) ?? new Set();
                for (const position of candidate.positions) if (position.pageNumber != null) pages.add(position.pageNumber);
                directPages.set(candidate.documentId, pages);
            }
            const directIds = new Set(candidates.map(candidate => candidate.chunkId));
            const eligibleRows = listChunksByIds(db, eligible).filter(row => directPages.has(row.documentId) && !directIds.has(row.chunkId));
            const byChunk = listChunkPositions(db, new Set(eligibleRows.map(row => row.chunkId)));
            neighbors = eligibleRows.flatMap(row => (byChunk.get(row.chunkId) ?? [])
                .filter(position => position.pageNumber != null &&
                    (directPages.get(row.documentId).has(position.pageNumber - 1) || directPages.get(row.documentId).has(position.pageNumber + 1)))
                .map(position => ({ ...asHit(row, [position]), candidateOrigin: 'neighbor' })));
        }
        ({ items, ...diversity } = selectPagesWithDiversity([...candidates, ...neighbors], input.topK));
    }
    return { items, meta: { scope: input.scope, topK: input.topK, effectiveTopK: items.length,
        recallTopK: input.recallTopK, degraded: degradedPaths.length > 0, degradedPaths,
        emptyReason: eligible.size === 0 ? 'no_eligible_chunks' : null,
        elapsedMs: Date.now() - startedAt, rerankApplied: ranked.applied,
        rerankElapsedMs: ranked.elapsedMs, rerankDegradedReason: ranked.degradationReason,
        pathCounts: Object.fromEntries(PATHS.map((path, index) => [path, settled[index].value?.length ?? 0])),
        rrfK: 60, ...(diversity ? { diversity } : {}) } };
}
