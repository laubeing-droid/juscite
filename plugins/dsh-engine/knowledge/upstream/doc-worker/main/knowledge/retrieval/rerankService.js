export function isRerankConfigured(rerank) { return typeof rerank === 'function'; }
function buildDegradedResult(chunks, degradationReason, startedAt) {
    return { chunks, applied: false, degradationReason, elapsedMs: Date.now() - startedAt };
}
export async function rerankChunks({ query, chunks, rerank, signal, timeoutMs = 15000, strict }) {
    const startedAt = Date.now();
    if (!chunks.length) return buildDegradedResult(chunks, null, startedAt);
    const fail = reason => {
        if (strict) throw Object.assign(new Error('rerank_unavailable'), { code: 'rerank_unavailable', status: 503 });
        return buildDegradedResult(chunks, reason, startedAt);
    };
    if (!isRerankConfigured(rerank)) return fail('not_configured');
    const timer = AbortSignal.timeout(timeoutMs);
    const rerankSignal = signal ? AbortSignal.any([signal, timer]) : timer;
    let abort;
    try {
        const deadline = new Promise((_, reject) => {
            abort = () => reject(rerankSignal.reason);
            rerankSignal.addEventListener('abort', abort, { once: true });
        });
        rerankSignal.throwIfAborted();
        const ranked = await Promise.race([deadline, Promise.resolve().then(() =>
            rerank({ query, chunks, signal: rerankSignal }))]);
        rerankSignal.throwIfAborted();
        const seen = new Set();
        if (!Array.isArray(ranked) || !ranked.length) return fail('invalid_rerank_result');
        for (const { index, score } of ranked) {
            if (!Number.isInteger(index) || index < 0 || index >= chunks.length ||
                !Number.isFinite(score) || seen.has(index)) return fail('invalid_rerank_result');
            seen.add(index);
        }
        const items = ranked.slice().sort((a, b) => b.score - a.score || a.index - b.index)
            .map(({ index, score }) => ({ ...chunks[index], rerankScore: score }));
        items.push(...chunks.filter((_, index) => !seen.has(index)));
        return { chunks: items, applied: true, degradationReason: null, elapsedMs: Date.now() - startedAt };
    } catch (error) {
        signal?.throwIfAborted();
        if (!timer.aborted && /^rerank_(http_\d{3}|bad_json)$/.test(error.reason)) return fail(error.reason);
        return fail(timer.aborted ? 'rerank_timeout' : error.code === 'rerank_unavailable' ? 'invalid_rerank_result' : 'rerank_failed');
    } finally {
        rerankSignal.removeEventListener('abort', abort);
    }
}
