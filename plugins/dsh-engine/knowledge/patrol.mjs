/**
 * 知识按需巡检（A1315）——用户在界面对选定库发起的单次只读诊断投影。
 * 来源：legal_sidecar（Apache-2.0，见 ../PROVENANCE.md）。结果只列证据与缺口，不是法律意见。
 *
 * @module @juscite/dsh-knowledge/patrol
 */

import { namedError } from './lib/shared.js';
export { createPatrolService, detectCommunities, likelyContradiction, semanticLint } from './lib/patrol-analysis.mjs';

const KS_TEAM_ID = 'local';

export const PATROL_BUDGET_DEFAULTS = Object.freeze({
  maxSources: 8, maxHits: 5, maxChars: 5000, maxHops: 2, maxDraftSteps: 100,
});

const OPPOSITE_RELATIONS = new Set([
  'opposite', 'contradicts', 'contradiction', 'inverse', 'conflicts_with', 'negates',
  '相反', '互逆', '互斥', '矛盾', '对立',
]);

const codePoints = (s) => Array.from(String(s ?? '')).length;
const clampCodePoints = (s, max) => {
  const u = Array.from(String(s ?? ''));
  return u.length <= max ? u.join('') : u.slice(0, max).join('');
};
const normalizeTitle = (t) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const isOppositeRelation = (v) => typeof v === 'string' && OPPOSITE_RELATIONS.has(v.trim().toLowerCase());

export function parsePageSources(content) {
  const m = String(content ?? '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const out = [];
  const inline = m[1].match(/^sources:\s*\[([^\]]*)\]/m);
  if (inline) {
    inline[1].split(',').forEach((p) => { const n = p.trim().replace(/^["']|["']$/g, ''); if (n) out.push(n); });
    return out;
  }
  const block = /^sources:\s*$/m.exec(m[1]);
  if (block) {
    for (const line of m[1].slice(block.index).split(/\r?\n/).slice(1)) {
      const lm = line.match(/^\s*-\s*(.+)$/);
      if (!lm) break;
      out.push(lm[1].trim().replace(/^["']|["']$/g, ''));
    }
    return out;
  }
  return [];
}

export function extractWikiLinkTargets(content) {
  const links = [];
  const regex = /\[\[([^\]|]+?)(?:\|[^\]]+?)?\]\]/g;
  let match;
  while ((match = regex.exec(String(content ?? ''))) !== null) links.push(match[1].trim());
  return links;
}

export function extractCheckableSteps(pages, maxSteps = PATROL_BUDGET_DEFAULTS.maxDraftSteps) {
  const numbered = /^(\d{1,3})[.、．)）]\s*([^=>\r\n]{1,200}?)\s*=>\s*(.+?)\s*$/;
  const dashed = /^[-•*]\s*([^:\r\n]{1,200}?)\s*::\s*(.+?)\s*$/;
  const seen = new Set();
  const steps = [];
  for (const page of Array.isArray(pages) ? pages : []) {
    if (!page || typeof page.content !== 'string') continue;
    const source = { path: String(page.path ?? ''), title: String(page.title ?? page.path ?? '') };
    for (const rawLine of page.content.split(/\r?\n/)) {
      if (steps.length >= maxSteps) return steps;
      const line = rawLine.trim();
      const m = line && (numbered.exec(line) ?? dashed.exec(line));
      if (!m) continue;
      const instruction = m[2].trim().replace(/\s+/g, ' ');
      const standard = m[3].trim().replace(/\s+/g, ' ');
      if (codePoints(instruction) < 2 || codePoints(standard) < 2) continue;
      const key = `${instruction}\u0000${standard}`;
      if (seen.has(key)) continue;
      seen.add(key);
      steps.push({ instruction, standard, source });
    }
  }
  return steps;
}

async function fetchPatrolCandidates(ks, wikiId, b, budgets, query) {
  const candidates = [];
  const links = [];
  const emptySearch = [];
  const q = typeof query === 'string' ? query.trim() : '';
  if (q) {
    const data = await ks.call('/wiki/search', { team_id: KS_TEAM_ID, wiki_id: wikiId, query: q, limit: b.maxHits, hop: b.maxHops });
    const results = Array.isArray(data?.results) ? data.results : [];
    budgets.hits.used = Math.min(results.length, b.maxHits);
    budgets.hits.truncated = results.length > b.maxHits;
    if (!results.length) emptySearch.push({ query: q });
    for (const r of results.slice(0, b.maxHits)) {
      candidates.push({ path: String(r?.path ?? ''), title: String(r?.title ?? r?.path ?? ''), snippet: String(r?.snippet ?? ''), score: typeof r?.score === 'number' ? r.score : null, hop: Number.isInteger(r?.hop) ? r.hop : 0 });
    }
    const hopUsed = candidates.reduce((m, c) => Math.max(m, c.hop), 0);
    budgets.hops.used = Math.min(hopUsed, b.maxHops);
    budgets.hops.truncated = hopUsed > b.maxHops;
    for (const l of Array.isArray(data?.links) ? data.links : []) {
      if (l && typeof l === 'object') links.push({ source: String(l.source ?? ''), target: String(l.target ?? ''), relation: typeof l.relation === 'string' ? l.relation : null });
    }
  } else {
    const ls = await ks.call('/wiki/page/ls', { team_id: KS_TEAM_ID, wiki_id: wikiId });
    const items = Array.isArray(ls?.items) ? ls.items : [];
    budgets.hits.used = Math.min(items.length, b.maxHits);
    budgets.hits.truncated = items.length > b.maxHits;
    for (const item of items.slice(0, b.maxHits)) {
      const path = String(item?.path ?? item?.ref ?? '');
      candidates.push({ path, title: String(item?.title ?? path), snippet: '', score: null, hop: 0 });
    }
  }
  return { candidates: candidates.filter((c) => c.path !== ''), links, emptySearch };
}

async function readPatrolPagesAndSources(ks, wikiId, candidates, b, budgets) {
  const results = [];
  const pageContents = new Map();
  const degradedPaths = [];
  if (candidates.length) {
    const items = (await ks.call('/wiki/page/read', { team_id: KS_TEAM_ID, wiki_id: wikiId, refs: candidates.map((c) => c.path) }))?.items ?? [];
    const byPath = new Map(items.map((it) => [String(it?.ref ?? it?.path ?? ''), it]));
    for (const cand of candidates) {
      const item = byPath.get(cand.path);
      if (!item || item.not_found === true) { degradedPaths.push({ path: cand.path, reason: 'page_not_found' }); continue; }
      const content = String(item?.content ?? item?.text ?? item?.body ?? '');
      const visible = clampCodePoints(content, Math.max(0, b.maxChars - budgets.chars.used));
      const truncated = codePoints(content) > codePoints(visible);
      budgets.chars.used += codePoints(visible);
      if (truncated) budgets.chars.truncated = true;
      pageContents.set(cand.path, visible);
      results.push({ ...cand, chars: codePoints(visible), truncated, sources: parsePageSources(content) ?? [] });
    }
  }
  budgets.hits.used = Math.min(budgets.hits.used, results.length);
  const sourceNames = [...new Set(results.flatMap((r) => r.sources))];
  budgets.sources.used = Math.min(sourceNames.length, b.maxSources);
  budgets.sources.truncated = sourceNames.length > b.maxSources;
  const checkedSources = sourceNames.slice(0, b.maxSources);
  const missingRawFiles = [];
  if (checkedSources.length) {
    const items = (await ks.call('/wiki/raw/read', { team_id: KS_TEAM_ID, wiki_id: wikiId, filenames: checkedSources }))?.items ?? [];
    const found = new Set(items.filter((it) => it && it.not_found !== true).map((it) => String(it?.filename ?? it?.name ?? it?.path ?? '')));
    for (const name of checkedSources) if (!found.has(name)) missingRawFiles.push({ filename: name, reason: 'raw_not_found' });
  }
  return { results, pageContents, degradedPaths, missingRawFiles };
}

function analyzePatrolGraph(results, pageContents, links) {
  const edgeKeys = new Set(links.map((l) => `${l.source}\u0000${l.target}`));
  const readablePaths = new Set(pageContents.keys());
  const unresolvedLinks = [];
  for (const path of readablePaths) {
    for (const target of extractWikiLinkTargets(pageContents.get(path))) {
      const resolved = results.find((r) => r.path === target || normalizeTitle(r.title) === normalizeTitle(target));
      if (!resolved) { unresolvedLinks.push({ from: path, target, reason: 'target_not_readable' }); continue; }
      const key = `${path}\u0000${resolved.path}`;
      if (!edgeKeys.has(key)) { edgeKeys.add(key); links.push({ source: path, target: resolved.path, relation: null }); }
    }
  }
  const byNorm = new Map();
  for (const r of results) {
    const key = normalizeTitle(r.title);
    if (!byNorm.has(key)) byNorm.set(key, []);
    byNorm.get(key).push({ path: r.path, title: r.title });
  }
  const ambiguous = [];
  let resolvedCount = 0;
  for (const g of byNorm.values()) {
    if (g.length > 1) ambiguous.push({ normalizedTitle: g[0].title.trim().replace(/\s+/g, ' '), candidates: g });
    else resolvedCount += 1;
  }
  const needsReview = links.filter((l) => isOppositeRelation(l.relation) && readablePaths.has(l.source) && readablePaths.has(l.target)).map((l) => {
    const srcTitle = results.find((r) => r.path === l.source)?.title ?? l.source;
    const tgtTitle = results.find((r) => r.path === l.target)?.title ?? l.target;
    return { needs_review: true, relation: l.relation, source: { path: l.source, title: srcTitle }, target: { path: l.target, title: tgtTitle }, evidence: [{ path: l.source, ref: srcTitle }, { path: l.target, ref: tgtTitle }] };
  });
  const knownTargets = new Set(links.flatMap((l) => [l.source, l.target]));
  const missingSources = results.filter((r) => !Array.isArray(r.sources) || !r.sources.length).map((r) => ({ path: r.path, title: r.title, reason: 'no_sources_frontmatter' }));
  const orphanCandidates = results.filter((r) => !knownTargets.has(r.path)).map((r) => ({ path: r.path, title: r.title, reason: 'no_edges_in_reported_scope' }));
  return { conflicts: { needsReview, edges: links.length }, identity: { resolvedCount, ambiguous }, missingSources, unresolvedLinks, orphanCandidates };
}

export async function runKnowledgePatrol(ks, { wikiId, budget, query } = {}) {
  if (typeof wikiId !== 'string' || !wikiId.trim()) {
    throw namedError('patrol_wiki_required', 'patrol_wiki_required: wikiId 必须是用户明确选择并已登记的库');
  }
  const b = { ...PATROL_BUDGET_DEFAULTS, ...(budget && typeof budget === 'object' ? budget : {}) };
  const budgets = {
    sources: { limit: b.maxSources, used: 0, truncated: false }, hits: { limit: b.maxHits, used: 0, truncated: false },
    chars: { limit: b.maxChars, used: 0, truncated: false }, hops: { limit: b.maxHops, used: 0, truncated: false },
    draftSteps: { limit: b.maxDraftSteps, used: 0, truncated: false },
  };
  const { candidates, links, emptySearch } = await fetchPatrolCandidates(ks, wikiId, b, budgets, query);
  const { results, pageContents, degradedPaths, missingRawFiles } = await readPatrolPagesAndSources(ks, wikiId, candidates, b, budgets);
  const { conflicts, identity, missingSources, unresolvedLinks, orphanCandidates } = analyzePatrolGraph(results, pageContents, links);
  const pages = results.map((r) => ({ path: r.path, title: r.title, content: pageContents.get(r.path) ?? '' }));
  const draftSteps = extractCheckableSteps(pages, b.maxDraftSteps);
  budgets.draftSteps.used = draftSteps.length;
  budgets.draftSteps.truncated = draftSteps.length >= b.maxDraftSteps && extractCheckableSteps(pages, b.maxDraftSteps + 1).length > b.maxDraftSteps;
  return {
    wikiId, budgets, results, conflicts, identity,
    gaps: { emptySearch, missingSources, unresolvedLinks, orphanCandidates, missingRawFiles },
    draftSteps, degradedPaths,
  };
}
