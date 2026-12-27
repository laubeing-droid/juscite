import { randomUUID } from 'node:crypto';
import { businessRequest } from './materials-owner.mjs';
import { rerankChunks } from './upstream/knowledge-store-ref/main/knowledge/retrieval/rerankService.js';

const date = /\d{4}(?:年|[-/.])\d{1,2}(?:月|[-/.])\d{1,2}日?/u;
const amount = /(?<![\d.,，])\d+(?:[,，]\d{3})*(?:\.\d+)?\s*(?:万元?|亿元?|元)/u;
const anchor = /第?\s*[零〇一二两三四五六七八九十百千\d]+\s*[条條](?:之[零〇一二两三四五六七八九十百千\d]+)?/u;
const keyParts = /[零〇一二两三四五六七八九十百千万亿\d.,，元]+|不|未|无|不得|禁止|否|非|之|以前|以后/gu;
const api = '/v1/dsh/plugin-api/api/juscite-';

export function exactQuestion(query) {
  return date.test(query) || amount.test(query) || anchor.test(query) || /^["“].+["”]$/u.test(query);
}

function bigrams(text) {
  const chars = Array.from(text.toLowerCase().replace(/\s/gu, ''));
  return new Set(chars.slice(1).map((c, i) => chars[i] + c));
}

export function similarity(a, b) {
  if (a === b) return 1;
  if (String(a.match(keyParts)) !== String(b.match(keyParts))) return 0;
  const x = bigrams(a);
  const y = bigrams(b);
  let common = 0;
  for (const k of x) if (y.has(k)) common++;
  return common / Math.max(1, x.size + y.size - common);
}

export function expandQueries(query, extra = [], limit = 6) {
  const out = [query];
  const add = (q) => {
    if (out.length < limit && q && q.length <= 1000 && !out.some((prev) => similarity(q, prev) >= 0.85)) out.push(q);
  };
  const day = query.match(date)?.[0];
  if (day) {
    const [year, month, d] = day.match(/\d+/g).map(Number);
    const val = new Date(Date.UTC(year, month - 1, d));
    if (val.getUTCMonth() === month - 1 && val.getUTCDate() === d) {
      const pad = (n) => String(n).padStart(2, '0');
      for (const v of [`${year}年${month}月${d}日`, `${year}-${pad(month)}-${pad(d)}`, [year, month, d].join('/')]) add(query.replace(day, v));
    }
  }
  const money = query.match(amount)?.[0];
  if (money) {
    const [whole, fraction = ''] = money.replace(/[,，]/gu, '').match(/\d+(?:\.\d+)?/)[0].split('.');
    const exp = money.includes('亿') ? 8 : money.includes('万') ? 4 : 0;
    if (fraction.length <= exp) {
      const yuan = BigInt(whole + fraction.padEnd(exp, '0'));
      add(query.replace(money, yuan + '元'));
      if (yuan >= 10000n && yuan % 10000n === 0n) add(query.replace(money, (yuan / 10000n) + '万元'));
    }
  }
  if (/有限责任公司|有限公司/u.test(query)) add(query.replace(/有限责任公司|有限公司/u, (s) => (s === '有限公司' ? '有限责任公司' : '有限公司')));
  for (const q of extra) add(q.trim());
  return out;
}

export function generateRetrievalPlan(text, scope, prior, budget) {
  let proposal;
  try { proposal = JSON.parse(text); } catch { return { queries: [], reason: 'planner_invalid_json' }; }
  if (!Array.isArray(proposal?.queries) || proposal.queries.length > 20 || Object.keys(proposal).some((k) => !['queries', 'needMore'].includes(k))) {
    return { queries: [], reason: 'planner_invalid_plan' };
  }
  const queries = [];
  for (const item of proposal.queries) {
    if (!item || typeof item.query !== 'string' || item.query.length > 1000
        || Object.keys(item).some((k) => !['query', 'mode', 'priority', 'reason', 'caseId'].includes(k))
        || (item.caseId !== undefined && item.caseId !== scope)) return { queries: [], reason: 'planner_scope_invalid' };
    if ((item.mode !== undefined && !['text', 'keyword', 'hybrid'].includes(item.mode))
        || (item.priority !== undefined && !Number.isFinite(item.priority))
        || (item.reason !== undefined && typeof item.reason !== 'string')) return { queries: [], reason: 'planner_invalid_plan' };
    const q = item.query.trim();
    if (!q || [...prior, ...queries].some((prev) => similarity(prev, q) >= 0.85) || prior.length + queries.length >= budget) continue;
    queries.push(q);
  }
  return { queries, reason: queries.length ? null : 'planner_no_new_query' };
}

export function extractEvidenceLeads(hits) {
  return hits.filter((h) => h.chunkId && h.sourceRevision).slice(0, 20).map((h) => ({
    sourceId: h.chunkId, revision: h.sourceRevision, quote: Array.from(h.content.slice(0, 801)).slice(0, 400).join(''), status: 'candidate',
  }));
}

async function authorizeReviewTicket(env, { input, hits, plan, signal, headers, isCurrent, ask, rank }) {
  const { caseId, query, review } = input;
  const caller = (path, body) => env.request(api + path, body, headers, signal);
  const ticket = env.tickets.get(review.ticket);
  if (review.ticket) env.tickets.delete(review.ticket);
  let url;
  if (rank) {
    url = new URL(env.rerank.apiBase);
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
        || url.username || url.password || url.search || url.hash) throw Error('rerank_url_invalid');
  }
  const actor = await caller('cases/access/preview', {});
  const grant = await caller('cases/access/check', { caseId, resourceType: 'case', resourceId: caseId, action: 'export' });
  if (!actor.principalId || grant.allowed !== true || grant.caseId !== caseId) throw Error('export_denied');
  const identity = JSON.stringify([actor.principalId, new Headers(headers).get('cookie'), caseId, query, input.scope,
    input.currentDocumentId, input.filter, input.topK, plan.queries, ask, rank, hits.map((h) => [h.chunkId, h.indexVersion, h.sourceRevision])]);
  if (review.preview === true && !review.ticket) {
    const texts = [query, ...(rank ? hits.map((h) => h.content) : [])];
    const safe = await caller('workspace/privacy/preflight', { texts });
    if (safe.review !== 'unreviewed' || safe.ready !== false || safe.texts?.length !== texts.length || !safe.texts.every((t) => typeof t === 'string')) {
      throw Error('preflight_unavailable');
    }
    const [q, ...documents] = safe.texts;
    const payload = {};
    if (ask) payload.pi = { model: env.model, messages: [{ role: 'user', content: '只返回 JSON {"queries":[{"query":"检索词"}]}，最多 ' + (6 - plan.queries.length) + ' 条。仅生成问题的检索变体，不补充事实。问题为 ' + JSON.stringify(q) }] };
    if (rank) payload.rerank = { url: url.href, body: { model: env.rerank.model, query: q, documents, top_n: documents.length } };
    const key = randomUUID();
    const expires = Date.now() + 120000;
    for (const [id, val] of env.tickets) if (val.expires <= Date.now()) env.tickets.delete(id);
    if (env.tickets.size >= 32) env.tickets.delete(env.tickets.keys().next().value);
    env.tickets.set(key, { identity, payload, expires });
    plan.preview = { ticket: key, payload, expires };
    return null;
  }
  if (!ticket || review.confirm !== true || ticket.identity !== identity || ticket.expires <= Date.now()) throw Error('preview_expired');
  const gate = await env.request('/v1/juscite.airplane.gate/state', undefined, headers, signal);
  if (gate.enabled !== false || ticket.expires <= Date.now() || !isCurrent()) throw Error('outbound_denied');
  signal.throwIfAborted();
  if (ask) env.assertOutbound('pi-model-provider');
  if (rank) env.assertOutbound(url.hostname);
  return ticket;
}

async function executeApprovedRetrieval(env, { caseId, query, hits, plan, signal, ask, rank, payload }) {
  const { pi, rerank: approved } = payload;
  await Promise.all([
    ask && (async () => {
      const deadline = AbortSignal.timeout(env.timeoutMs);
      try {
        const res = await env.complete({ ...pi, signal: AbortSignal.any([signal, deadline]), timeoutMs: env.timeoutMs, toolPolicy: 'none', memoryPolicy: 'none' });
        signal.throwIfAborted(); deadline.throwIfAborted();
        plan.usage = res.usage;
        const next = generateRetrievalPlan(res.text, caseId, plan.queries, 6);
        if (next.reason) plan.reasons.push(next.reason);
        plan.queries.push(...next.queries);
        plan.semanticApplied = next.queries.length > 0;
      } catch {
        signal.throwIfAborted();
        plan.reasons.push(deadline.aborted ? 'planner_timeout' : 'planner_failed');
      }
    })(),
    rank && (async () => {
      const res = await rerankChunks({
        query, chunks: hits, signal, timeoutMs: env.timeoutMs,
        rerank: async ({ signal: rs }) => {
          const response = await fetch(approved.url, {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.rerank.apiKey },
            body: JSON.stringify(approved.body), signal: rs, redirect: 'error',
          });
          if (!response.ok) { await response.body?.cancel(); throw Object.assign(Error('rerank_http'), { reason: 'rerank_http_' + response.status }); }
          const body = await response.json().catch((err) => { throw Object.assign(err, { reason: 'rerank_bad_json' }); });
          return Array.isArray(body?.results) ? body.results.map((r) => ({ index: r?.index, score: r?.relevance_score ?? r?.score })) : [];
        },
      });
      plan.rerankApplied = res.applied;
      if (res.degradationReason) plan.reasons.push(res.degradationReason);
      if (res.applied) hits.splice(0, hits.length, ...res.chunks);
    })(),
  ]);
}

export function reviewedRetrieval({ config = {}, complete, assertOutbound, request = businessRequest, timeoutMs = 15000 }) {
  const { rerank, semanticExpansion } = config;
  const model = semanticExpansion?.model || config.model || 'auto';
  const semantic = semanticExpansion?.enabled === true && Boolean(model);
  const configured = Boolean(rerank?.apiBase && rerank.apiKey && rerank.model && rerank.enabled !== false);
  const env = { tickets: new Map(), rerank, model, complete, assertOutbound, request, timeoutMs };
  return async ({ input, hits, plan, signal, headers, isCurrent }) => {
    const { caseId, query, review } = input;
    plan.semanticEnabled = semantic;
    plan.rerankEnabled = configured;
    const ask = semantic && plan.queries.length < 6 && !exactQuestion(query) && hits.length < Math.min(3, input.topK);
    const rank = configured && !exactQuestion(query) && hits.length > 1;
    if (!ask && !rank) return;
    if (!review || !['current_case', 'case'].includes(input.scope)) { plan.reasons.push('review_required'); return; }
    let ticket;
    try {
      ticket = await authorizeReviewTicket(env, { input, hits, plan, signal, headers, isCurrent, ask, rank });
    } catch (error) {
      signal.throwIfAborted();
      plan.reasons.push(error.message === 'preview_expired' ? 'preview_expired' : 'review_unavailable');
      return;
    }
    if (ticket) await executeApprovedRetrieval(env, { caseId, query, hits, plan, signal, ask, rank, payload: ticket.payload });
  };
}
