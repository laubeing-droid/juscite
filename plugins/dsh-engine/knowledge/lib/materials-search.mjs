/**
 * Materials hybrid/expanded search, chunk lookup, source-page verification,
 * and vector location resolution.
 */
import { resolve } from 'node:path';
import { applyPurposeBudget, matchDuties, rankByPurpose } from '../capsules.mjs';
import { exactQuestion, expandQueries, extractEvidenceLeads } from '../retrieval-plan.mjs';
import { hybridSearch } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/hybridSearch.js';
import { amountIdentifiers, articleIdentifiers, FROM, materialScope } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/retrievalFilter.shared.js';
import { listChunkPositions, listChunksInScope } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/textSearch.js';
import { createLanceDBAdapter } from '../upstream/knowledge-store-ref/main/vectorStore/lancedb.js';
import { beforeMaterialAbort, chunkPage, MATERIAL_DIMENSIONS, materialSignal, queryExpand } from './materials-db.mjs';
import { encodeTexts, modelIdentity } from './materials-indexing.mjs';
import { namedError } from './shared.js';

export function getVectorLocation(ctx, caseId) {
  const loc = ctx.getDb().prepare(`SELECT p.case_id AS caseId,g.root_path AS rootPath,g.generation,
    g.model_id AS modelId,g.dimensions FROM material_active_vectors p
    JOIN material_vector_generations g ON g.case_id=p.case_id AND g.generation=p.generation
    WHERE p.case_id=? AND g.status='ready'`).get(caseId);
  if (!loc || loc.dimensions !== MATERIAL_DIMENSIONS || loc.modelId !== modelIdentity()) {
    throw namedError('vector_index_unavailable', '当前向量索引不可用', 503);
  }
  return { ...loc, rootPath: resolve(loc.rootPath), readOnly: true };
}

export async function findChunks(ctx, input, predicate, args, hook) {
  if (!input.documentId || !input.revision) return [];
  ctx.assertOpen();
  const signal = materialSignal(hook);
  signal?.throwIfAborted();
  const rows = ctx.getDb().prepare('SELECT kd.source_type AS sourceType,kd.case_id AS caseId FROM knowledge_documents kd WHERE kd.id=? AND kd.source_revision=?')
    .get(input.documentId, input.revision);
  if (!rows) return [];
  const scope = /^(legal|statute)$/u.test(rows.sourceType) ? 'legal' : /^(precedent|case_law)$/u.test(rows.sourceType) ? 'precedent' : 'case';
  if (scope === 'case' && input.caseId !== rows.caseId) return [];
  const auth = await beforeMaterialAbort(ctx.options.authorizeSearch?.({ scope, caseId: rows.caseId }, { ...hook, signal }), signal);
  signal?.throwIfAborted();
  const criteria = materialScope({ scope, caseId: rows.caseId, query: '', currentDocumentId: input.documentId, filter: { sourceRevision: input.revision }, authorizedCaseIds: auth?.authorizedCaseIds });
  const db = ctx.getDb();
  const chunks = db.prepare(`SELECT kc.id AS chunkId,kc.content AS quote,kc.char_start AS charStart ${FROM} WHERE ${criteria.where} AND (${predicate}) ORDER BY kc.chunk_index,kc.id`).all(...criteria.params, ...args);
  const positions = listChunkPositions(db, new Set(chunks.map((r) => r.chunkId)));
  return chunks.map((r) => ({ ...r, page: chunkPage(positions.get(r.chunkId)) }));
}

export async function readSourcePage(ctx, { chunkId, revision, page, caseId } = {}, hook = {}) {
  ctx.assertOpen();
  const signal = materialSignal(hook);
  signal?.throwIfAborted();
  if (typeof chunkId !== 'string' || !chunkId || typeof revision !== 'string' || !revision
      || typeof caseId !== 'string' || !caseId || !Number.isSafeInteger(page) || page < 1) {
    throw namedError('material_source_invalid', '需明确案卷、材料、版本和页号', 422);
  }
  const auth = await beforeMaterialAbort(ctx.options.authorizeSearch?.({ scope: 'case', caseId }, { ...hook, signal }), signal);
  if (!auth?.authorizedCaseIds?.includes(caseId) || !ctx.options.readSourcePage) {
    throw namedError('material_source_unavailable', '材料原件无源', 404);
  }
  const criteria = materialScope({ scope: 'case', caseId, query: '', filter: { sourceRevision: revision } });
  const locate = ctx.getDb().prepare(`SELECT kd.source_document_id AS document,kc.content AS quote,kc.index_version AS indexVersion
    ${FROM} JOIN knowledge_chunk_positions kp ON kp.chunk_id=kc.id AND kp.document_id=kd.id AND kp.index_version=kd.current_index_version
    WHERE ${criteria.where} AND kc.id=? AND kp.page_number=? AND kd.source_document_id<>'' LIMIT 1`);
  const source = locate.get(...criteria.params, chunkId, page);
  if (!source) throw namedError('material_source_unavailable', '原页无源或已换版', 404);
  const value = await beforeMaterialAbort(ctx.options.readSourcePage({ document: source.document, revision, page, caseId }, { ...hook, signal }), signal);
  signal?.throwIfAborted();
  if (locate.get(...criteria.params, chunkId, page)?.indexVersion !== source.indexVersion
      || value.document !== source.document || value.revision !== revision || value.page !== page) {
    throw namedError('material_source_unavailable', '原页无源或已换版', 409);
  }
  return { ...value, chunkId, quote: source.quote };
}

function parseSearchRequest(input, options) {
  const scope = input.scope ?? 'current_case';
  const topK = input.topK ?? 20;
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (!['current_case', 'case', 'legal', 'precedent', 'all'].includes(scope)
      || !Number.isSafeInteger(topK) || topK < 1 || topK > 100 || !query || query.length > 1000
      || (['case', 'current_case'].includes(scope) && !input.caseId)) {
    throw namedError('materials_search_invalid', '请指定检索范围、查询和 1–100 条结果上限', 422);
  }
  const fieldQuery = query.match(/^(filename|caseNo|contact):\s*(.+)$/u);
  if (/^[A-Za-z]+:/u.test(query) && !fieldQuery) {
    throw namedError('materials_search_field_invalid', '检索字段无效', 422);
  }
  const field = fieldQuery && {
    name: fieldQuery[1],
    mode: /^".+"$/u.test(fieldQuery[2]) ? 'exact' : fieldQuery[2].includes('*') ? 'wildcard' : 'contains',
    value: fieldQuery[2].replace(/^"(.+)"$/u, '$1'),
  };
  const terms = query
    .replace(/第\s*[零〇一二两三四五六七八九十百千0-9]+\s*[条條](?:\s*之\s*[零〇一二两三四五六七八九十百千0-9]+)?/gu, '')
    .replace(/(?:人民币\s*)?\d+(?:[,，]\d{3})*(?:\.\d+)?\s*[万萬亿億]?\s*[元圆圓]/gu, '');
  const constraintsOnly = Boolean((articleIdentifiers(query).length || amountIdentifiers(query).length)
    && (!/[\p{L}\p{N}]/u.test(terms) || /^\d+(?:\.\d+)?[万萬亿億]$/u.test(terms.trim())));
  const recallTopK = input.pageDiversity || options.rerank ? Math.min(256, topK * 4) : topK;
  return { scope, topK, query, field, constraintsOnly, recallTopK };
}

async function checkPublishedOmissions(ctx, db, { scope, input, parsed, authorizedCaseIds, hook, signal }) {
  const omitted = [];
  if (!ctx.options.checkPublished || !['case', 'current_case', 'all'].includes(scope)) return omitted;
  const allowed = scope === 'all' ? authorizedCaseIds : [input.caseId];
  const rows = db.prepare(`SELECT id, case_id AS caseId,source_document_id AS document,source_revision AS revision
    FROM knowledge_documents WHERE (id LIKE 'qa-%' OR id LIKE 'scan-%') AND case_id IN (SELECT value FROM json_each(?))
    AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))`)
    .all(JSON.stringify(allowed ?? []), parsed.filter?.documentIds ? 1 : null, JSON.stringify(parsed.filter?.documentIds ?? []));
  for (const row of rows) {
    if (input.currentDocumentId && input.currentDocumentId !== row.id) continue;
    try { await ctx.options.checkPublished(row, { ...hook, signal }); }
    catch (error) {
      signal?.throwIfAborted();
      if (![401, 403, 404, 409].includes(error.status)) throw error;
      omitted.push(row.id);
    }
  }
  return omitted;
}

async function runExpandedPlan(ctx, db, { input, parsed, scope, query, topK, scan, criteria, rows, eligible, allowedByCase, authorizedCaseIds, recall, result, hook, signal }) {
  const plan = result.plan = {
    queries: scan ? [query] : expandQueries(query),
    mode: scan ? 'scopeScan' : exactQuestion(query) ? 'exact' : 'rules',
    reasons: [], semanticApplied: false, rerankApplied: false,
  };
  const current = () => {
    const latest = listChunksInScope(db, criteria).filter(criteria.matches);
    const versions = new Map(latest.map((r) => [r.chunkId, r]));
    return latest.length === rows.length && rows.every((r) => {
      const f = versions.get(r.chunkId);
      return f && f.sourceRevision === r.sourceRevision && f.indexVersion === r.indexVersion;
    });
  };
  if (scan) {
    const selected = rows.sort((a, b) => a.documentId.localeCompare(b.documentId) || a.chunkIndex - b.chunkIndex).slice(0, topK);
    const positions = listChunkPositions(db, new Set(selected.map((r) => r.chunkId)));
    result.items = selected.map(({ metadata, ...r }) => ({ ...r, positions: positions.get(r.chunkId) ?? [], candidateOrigin: 'scopeScan' }));
  } else {
    const collect = async (queries) => {
      for (const term of queries) {
        if (result.items.length >= topK) break;
        const extra = await beforeMaterialAbort(recall({ ...parsed, query: term, constraintsOnly: false, pageDiversity: false }), signal);
        plan.executed.push(term);
        const ids = new Set(result.items.map((h) => h.chunkId));
        for (const hit of extra.items) {
          if (result.items.length >= topK) break;
          if (eligible.has(hit.chunkId) && !ids.has(hit.chunkId)) {
            result.items.push({ ...hit, candidateOrigin: 'expansion' });
            ids.add(hit.chunkId);
          }
        }
      }
    };
    plan.executed = [query];
    await collect(plan.queries.slice(1));
    const local = plan.queries.length;
    if (ctx.options.reviewedRetrieval && hook.fromTool !== true && current()) {
      await ctx.options.reviewedRetrieval({ input: parsed, hits: result.items, plan, signal, headers: hook.headers, isCurrent: current });
      signal.throwIfAborted();
      await collect(plan.queries.slice(local));
    }
  }
  if (ctx.options.authorizeSearch) {
    const authorized = await ctx.options.authorizeSearch(parsed, { ...hook, signal });
    if (scope === 'all' && [...allowedByCase.keys()].some((id) => authorizedCaseIds?.includes(id) && !authorized.authorizedCaseIds?.includes(id))) {
      throw namedError('material_scope_forbidden', '检索范围授权已变更', 403);
    }
  }
  if (!current()) throw namedError('material_revision_changed', '材料已换版，请重新检索', 409);
  finalizeExpandedPlan(plan, result, rows, input, query);
}

function finalizeExpandedPlan(plan, result, rows, input, query) {
  if (['verify', 'quote', 'timeline'].includes(input.purpose)) {
    const ranked = rankByPurpose(result.items, { query, purpose: input.purpose, targetId: input.targetId });
    const duties = Array.isArray(input.duties) ? input.duties.filter((v) => typeof v === 'string' && v.trim()).slice(0, 32) : [];
    plan.capsule = { purpose: input.purpose, parts: applyPurposeBudget(ranked), duties: matchDuties(ranked, duties) };
  }
  plan.leads = extractEvidenceLeads(result.items);
  const returned = new Set(result.items.map((h) => h.chunkId));
  const unread = rows.filter((r) => !returned.has(r.chunkId));
  plan.unread = { count: unread.length, documents: [...new Set(unread.map((r) => r.documentId))].slice(0, 20) };
  if (plan.queries.length >= 6 && unread.length) plan.reasons.push('query_budget_reached');
  result.meta.degradedReason = plan.reasons.join(',') || null;
  if (plan.rerankEnabled) {
    result.meta.rerankApplied = plan.rerankApplied;
    result.meta.rerankDegradedReason = plan.reasons.find((r) => r.includes('rerank')) ?? null;
  }
}

export async function runSearch(ctx, input, hook) {
  const signal = materialSignal(hook);
  signal?.throwIfAborted();
  const base = parseSearchRequest(input, ctx.options);
  const { scope, topK, query, field } = base;
  const auth = ctx.options.authorizeSearch ? await ctx.options.authorizeSearch({ ...input, scope, query, field }, { ...hook, signal }) : {};
  signal?.throwIfAborted();
  const { authorizedCaseIds, records = [] } = auth;
  const parsed = { ...input, ...base, authorizedCaseIds };
  const db = ctx.getDb();
  const omitted = await checkPublishedOmissions(ctx, db, { scope, input, parsed, authorizedCaseIds, hook, signal });
  const criteria = materialScope(parsed);
  if (omitted.length) { criteria.where += ' AND kd.id NOT IN (SELECT value FROM json_each(?))'; criteria.params.push(JSON.stringify(omitted)); }
  const rows = field && field.name !== 'filename' ? [] : listChunksInScope(db, criteria).filter(criteria.matches);
  const eligible = new Set();
  const allowedByCase = new Map();
  for (const row of rows) {
    eligible.add(row.chunkId);
    const allowed = allowedByCase.get(row.caseId) ?? new Set();
    allowed.add(row.chunkId);
    allowedByCase.set(row.caseId, allowed);
  }
  const recall = (params) => {
    let encoding;
    return hybridSearch(params, {
      db, signal, eligible, allowedByCase, adapter: createLanceDBAdapter(),
      locations: (caseId) => getVectorLocation(ctx, caseId),
      embeddings: () => (encoding ??= encodeTexts(ctx, { texts: [params.query], kind: 'both' }, { signal }).then(({ rows: r }) => r[0])),
      rerank: ctx.options.rerank, rerankTimeoutMs: ctx.options.rerankTimeoutMs,
    });
  };
  const expansion = queryExpand(input.query, field ? undefined : input.scenario);
  const scan = input.expanded && !field && (input.scopeScan === true || /^(清点|盘点|逐份列出)/u.test(query));
  const result = scan ? { items: [], meta: { scope, topK, scopeScan: true } } : await beforeMaterialAbort(recall(parsed), signal);
  if (!input.expanded && expansion.applied && result.items.length < topK) {
    const extra = await beforeMaterialAbort(recall({ ...parsed, query: expansion.expandedQuery, constraintsOnly: false, pageDiversity: false }), signal);
    const seen = new Set(result.items.map((h) => h.chunkId));
    result.items = [...result.items, ...extra.items.filter((h) => !seen.has(h.chunkId)).map((h) => ({ ...h, candidateOrigin: 'expansion' }))].slice(0, topK);
  }
  signal?.throwIfAborted();
  if (input.expanded && !field) {
    await runExpandedPlan(ctx, db, { input, parsed, scope, query, topK, scan, criteria, rows, eligible, allowedByCase, authorizedCaseIds, recall, result, hook, signal });
  }
  signal?.throwIfAborted();
  if (!input.expanded) Object.assign(result, expansion);
  result.items = result.items.map((hit) => {
    const adjacent = hit.candidateOrigin === 'neighbor';
    const page = chunkPage(adjacent ? [hit.position] : hit.positions);
    const candidate = adjacent || scan || hit.candidateOrigin === 'expansion' || (!field && !hit.content.includes(query) && !parsed.constraintsOnly);
    return {
      ...hit, document: hit.sourceDocumentId || null, revision: hit.sourceRevision || null, page, quote: hit.content, adjacent, candidate,
      ...(criteria.amounts.length ? { rankingExplanation: { exactAmountCents: criteria.amounts } } : {}),
    };
  });
  if (omitted.length) result.meta.coverage = 'restricted_or_unavailable';
  if (result.items.some((h) => h.page === null)) result.degraded = 'page-index-missing';
  if (records.length) result.items = [...result.items, ...records].slice(0, topK);
  result.meta.effectiveTopK = result.items.length;
  return result;
}
