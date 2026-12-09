/**
 * 知识按需巡检（A1315）——用户在界面对选定库发起的单次只读诊断投影。
 *
 * 来源声明（Apache-2.0；来源登记见 ../PROVENANCE.md）：
 *   来源仓库 legal-sidecar（20261206 克隆快照）。原文件 src/legal-sidecar/knowledge_cli.py
 *   autonomy 命令分派（:2947–3156：recall/graph/conflicts/identity/gaps/skill-draft
 *   的只读委派与 max_sources/limit/max_chars/graph_hops 预算形参）与
 *   src/legal-sidecar/knowledge_autonomy.py reconcile_workspace（:7111–7210：有限根、
 *   只读巡检流程蓝本）。
 *   改了什么：按本包固定决定重写为纯投影——原实现依赖版本化知识对象/CAS/grant/
 *   审计头/watcher，全部不搬；本模块只经同一 KsHost.call 的四个只读端点
 *   （/wiki/search、/wiki/page/read、/wiki/page/ls、/wiki/raw/read）投影，
 *   不调 ensureWiki（它会在缺库时 create）、不写库、不起 watcher/定时器、
 *   不改任何外部 Markdown、不建第二知识系统。
 *
 * 结果只列证据与缺口，不是法律意见；skill-draft 只返回草稿预览数组，
 * 不注册技能、不升权、不运行任何验证命令。
 *
 * @module @juscite/dsh-knowledge/patrol
 */

/** 与 client-api.mjs / ks-host.mjs 同款固定租户体字段（单机单租户）。 */
const KS_TEAM_ID = 'local';

/** 巡检预算缺省（recall 蓝本同口径：来源/命中/字符/跳数/草稿步数）。 */
export const PATROL_BUDGET_DEFAULTS = Object.freeze({
  maxSources: 8,
  maxHits: 5,
  maxChars: 5000,
  maxHops: 2,
  maxDraftSteps: 100,
});

/** Unicode 码点计数/截断（预算以码点计，不按 UTF-16 代理对误算）。 */
const codePoints = (s) => Array.from(String(s ?? '')).length;
const clampCodePoints = (s, max) => {
  const units = Array.from(String(s ?? ''));
  return units.length <= max ? units.join('') : units.slice(0, max).join('');
};

/** 具名巡检错误（fail-closed，不静默降级）。 */
function patrolError(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  return error;
}

/** 页 frontmatter 的 sources 解析（蒸馏页同款形状；无 frontmatter 返回 null，
 * frontmatter 无 sources 行返回 []——两者都按「缺来源」记，调用方区分可见）。 */
export function parsePageSources(content) {
  const m = String(content ?? '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const out = [];
  const inline = m[1].match(/^sources:\s*\[([^\]]*)\]/m);
  if (inline) {
    inline[1].split(',').forEach((piece) => {
      const name = piece.trim().replace(/^["']|["']$/g, '');
      if (name) out.push(name);
    });
    return out;
  }
  if (m[1].match(/^sources:\s*$/m)) {
    const rest = m[1].slice(m[1].indexOf(/^sources:\s*$/m.exec(m[1])[0])).split(/\r?\n/);
    for (const line of rest.slice(1)) {
      const lm = line.match(/^\s*-\s*(.+)$/);
      if (!lm) break;
      out.push(lm[1].trim().replace(/^["']|["']$/g, ''));
    }
    return out;
  }
  return [];
}

/** 页正文 wikilink 目标提取（KS extractWikilinks 同款正则：[[目标]] / [[目标|别名]]）。 */
export function extractWikiLinkTargets(content) {
  const links = [];
  const regex = /\[\[([^\]|]+?)(?:\|[^\]]+?)?\]\]/g;
  let match;
  while ((match = regex.exec(String(content ?? ''))) !== null) links.push(match[1].trim());
  return links;
}

/** 身份核对用的标题规范化（空白折叠后精确相等，不做模糊归并）。 */
const normalizeTitle = (t) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * 从巡检可见页正文提取显性可核对步骤（skill-draft 蓝本的纯投影）。
 * 只认两种显性格式：「N. 指令 => 标准」与「- 指令 :: 标准」；
 * 空白/泛化语句（无显性标准的行）丢弃不补造；同指令同标准只留首见；
 * 最多 maxSteps 步。每步带来源页引用。只返回草稿预览，不注册技能、不升权。
 * @param {Array<{path: string, title: string, content: string}>} pages 巡检可见页。
 * @param {number} [maxSteps=100]
 * @returns {Array<{instruction: string, standard: string, source: {path: string, title: string}}>}
 */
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
      if (!line) continue;
      const m = numbered.exec(line) ?? dashed.exec(line);
      if (!m) continue; // 无显性分隔符的列表行＝泛化语句，不提取不补造
      const instruction = m[2].trim().replace(/\s+/g, ' ');
      const standard = m[3].trim().replace(/\s+/g, ' ');
      if (codePoints(instruction) < 2 || codePoints(standard) < 2) continue; // 空白/单字泛化丢弃
      const key = `${instruction}\u0000${standard}`;
      if (seen.has(key)) continue; // 去重只留首见
      seen.add(key);
      steps.push({ instruction, standard, source });
    }
  }
  return steps;
}

/** 「明确标注相反关系」的显性关系词闭集（普通共现/弱匹配不在内，不标冲突）。 */
const OPPOSITE_RELATIONS = new Set([
  'opposite', 'contradicts', 'contradiction', 'inverse', 'conflicts_with', 'negates',
  '相反', '互逆', '互斥', '矛盾', '对立',
]);

const isOppositeRelation = (value) =>
  typeof value === 'string' && OPPOSITE_RELATIONS.has(value.trim().toLowerCase());

/**
 * 单次只读巡检（A1315 纯投影主入口）。
 *
 * 步骤：recall（query 走 /wiki/search、否则 /wiki/page/ls 全库清单投影）→
 * 页读取（/wiki/page/read，字符/命中预算内截断）→ 来源核对（/wiki/raw/read 只读
 * 文件名在位性，不读回正文）→ conflicts/identity（规范化与精确核对，同名多候选
 * 输出待选列表不合并；两端均可读且显性标注相反关系才并列证据标 needs_review）→
 * gaps（空检索/缺来源/未解析链接/报告范围内孤立候选，各自带来源位置）→
 * skill-draft（extractCheckableSteps 草稿预览）。
 *
 * @param {import('./ks-host.mjs').KsHost} ks 同一 KsHost 实例（只读 call）。
 * @param {{wikiId: string, budget?: Partial<typeof PATROL_BUDGET_DEFAULTS>, query?: string}} args
 * @returns {Promise<{wikiId: string, budgets: Record<string, {limit: number, used: number, truncated: boolean}>, results: Array, conflicts: {needsReview: Array, edges: number}, identity: {resolvedCount: number, ambiguous: Array}, gaps: {emptySearch: Array, missingSources: Array, unresolvedLinks: Array, orphanCandidates: Array, missingRawFiles: Array}, draftSteps: Array, degradedPaths: Array}>}
 */
export async function runKnowledgePatrol(ks, { wikiId, budget, query } = {}) {
  if (typeof wikiId !== 'string' || wikiId.trim() === '') {
    throw patrolError('patrol_wiki_required', 'wikiId 必须是用户明确选择并已登记的库');
  }
  const b = { ...PATROL_BUDGET_DEFAULTS, ...(budget && typeof budget === 'object' ? budget : {}) };
  const budgets = {
    sources: { limit: b.maxSources, used: 0, truncated: false },
    hits: { limit: b.maxHits, used: 0, truncated: false },
    chars: { limit: b.maxChars, used: 0, truncated: false },
    hops: { limit: b.maxHops, used: 0, truncated: false },
    draftSteps: { limit: b.maxDraftSteps, used: 0, truncated: false },
  };

  // ---- 步骤一 recall：query 命中或全库清单投影，全部压预算 ----
  let candidates = []; // 可见命中（进入读取预算的候选）
  const links = []; // 引用图边 {source, target, relation?}
  const emptySearch = [];
  const q = typeof query === 'string' ? query.trim() : '';
  if (q) {
    const data = await ks.call('/wiki/search', {
      team_id: KS_TEAM_ID, wiki_id: wikiId, query: q, limit: b.maxHits, hop: b.maxHops,
    });
    const results = Array.isArray(data?.results) ? data.results : [];
    budgets.hits.used = Math.min(results.length, b.maxHits);
    budgets.hits.truncated = results.length > b.maxHits;
    if (results.length === 0) emptySearch.push({ query: q });
    for (const r of results.slice(0, b.maxHits)) {
      candidates.push({
        path: String(r?.path ?? ''), title: String(r?.title ?? r?.path ?? ''),
        snippet: String(r?.snippet ?? ''), score: typeof r?.score === 'number' ? r.score : null,
        hop: Number.isInteger(r?.hop) ? r.hop : 0,
      });
    }
    const hopUsed = candidates.reduce((max, c) => Math.max(max, c.hop), 0);
    budgets.hops.used = Math.min(hopUsed, b.maxHops);
    budgets.hops.truncated = hopUsed > b.maxHops;
    for (const l of Array.isArray(data?.links) ? data.links : []) {
      if (!l || typeof l !== 'object') continue;
      links.push({ source: String(l.source ?? ''), target: String(l.target ?? ''), relation: typeof l.relation === 'string' ? l.relation : null });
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
  candidates = candidates.filter((c) => c.path !== '');

  // ---- 页读取：一次批量只读，随后本地按字符预算累计截断 ----
  const results = [];
  const pageContents = new Map(); // path → content（预算内已读部分）
  const degradedPaths = [];
  if (candidates.length > 0) {
    const data = await ks.call('/wiki/page/read', {
      team_id: KS_TEAM_ID, wiki_id: wikiId, refs: candidates.map((c) => c.path),
    });
    const items = Array.isArray(data?.items) ? data.items : [];
    const byPath = new Map(items.map((it) => [String(it?.ref ?? it?.path ?? ''), it]));
    for (const cand of candidates) {
      const item = byPath.get(cand.path);
      const content = item && item.not_found !== true ? String(item?.content ?? item?.text ?? item?.body ?? '') : '';
      if (!item || item.not_found === true) {
        degradedPaths.push({ path: cand.path, reason: 'page_not_found' });
        continue;
      }
      const remaining = b.maxChars - budgets.chars.used;
      const visible = clampCodePoints(content, Math.max(0, remaining));
      const truncated = codePoints(content) > codePoints(visible);
      budgets.chars.used += codePoints(visible);
      if (truncated) budgets.chars.truncated = true;
      pageContents.set(cand.path, visible);
      results.push({
        path: cand.path, title: cand.title, snippet: cand.snippet, score: cand.score, hop: cand.hop,
        chars: codePoints(visible), truncated,
        sources: parsePageSources(content) ?? [],
      });
    }
  }
  budgets.hits.used = Math.min(budgets.hits.used, results.length);

  // ---- 来源核对：预算内唯一来源压 8，raw/read 只读核对在位性（不读回正文） ----
  const sourceNames = [];
  const seenSources = new Set();
  for (const r of results) {
    for (const name of r.sources) {
      if (!seenSources.has(name)) { seenSources.add(name); sourceNames.push(name); }
    }
  }
  budgets.sources.used = Math.min(sourceNames.length, b.maxSources);
  budgets.sources.truncated = sourceNames.length > b.maxSources;
  const checkedSources = sourceNames.slice(0, b.maxSources);
  const missingRawFiles = [];
  if (checkedSources.length > 0) {
    const data = await ks.call('/wiki/raw/read', {
      team_id: KS_TEAM_ID, wiki_id: wikiId, filenames: checkedSources,
    });
    const items = Array.isArray(data?.items) ? data.items : [];
    const found = new Set(
      items
        .filter((it) => it && it.not_found !== true)
        .map((it) => String(it?.filename ?? it?.name ?? it?.path ?? '')),
    );
    for (const name of checkedSources) {
      if (!found.has(name)) missingRawFiles.push({ filename: name, reason: 'raw_not_found' });
    }
  }

  // ---- 步骤二 conflicts/identity：只对本次可访问候选做规范化与精确核对 ----
  // 正文 wikilink 边（与 search links 合流；两者都只是引用图投影）。
  const edgeKeys = new Set(links.map((l) => `${l.source}\u0000${l.target}`));
  const readablePaths = new Set(pageContents.keys());
  for (const path of readablePaths) {
    for (const target of extractWikiLinkTargets(pageContents.get(path))) {
      const resolved = results.find((r) => r.path === target || normalizeTitle(r.title) === normalizeTitle(target));
      if (!resolved) continue; // 未解析链接走 gaps，不进边集
      const key = `${path}\u0000${resolved.path}`;
      if (!edgeKeys.has(key)) { edgeKeys.add(key); links.push({ source: path, target: resolved.path, relation: null }); }
    }
  }
  // 同名多候选：规范化后精确相等成组，输出待选列表，不合并任何候选。
  const byNormalized = new Map();
  for (const r of results) {
    const key = normalizeTitle(r.title);
    if (!byNormalized.has(key)) byNormalized.set(key, []);
    byNormalized.get(key).push({ path: r.path, title: r.title });
  }
  const ambiguous = [];
  let resolvedCount = 0;
  for (const group of byNormalized.values()) {
    if (group.length > 1) ambiguous.push({ normalizedTitle: group[0].title.trim().replace(/\s+/g, ' '), candidates: group });
    else resolvedCount += 1;
  }
  // 互逆/相反关系：两端均可读且显性标注才并列两条证据标 needs_review；普通共现不标。
  const needsReview = [];
  for (const l of links) {
    if (!isOppositeRelation(l.relation)) continue; // 普通共现/无标注不标
    if (!readablePaths.has(l.source) || !readablePaths.has(l.target)) continue; // 两端均可读才并列
    needsReview.push({
      needs_review: true,
      relation: l.relation,
      source: { path: l.source, title: results.find((r) => r.path === l.source)?.title ?? l.source },
      target: { path: l.target, title: results.find((r) => r.path === l.target)?.title ?? l.target },
      evidence: [
        { path: l.source, ref: results.find((r) => r.path === l.source)?.title ?? l.source },
        { path: l.target, ref: results.find((r) => r.path === l.target)?.title ?? l.target },
      ],
    });
  }

  // ---- 步骤三 gaps：可证实的缺口，各自带来源位置 ----
  const missingSources = results
    .filter((r) => !Array.isArray(r.sources) || r.sources.length === 0)
    .map((r) => ({ path: r.path, title: r.title, reason: 'no_sources_frontmatter' }));
  const knownTargets = new Set();
  for (const l of links) { knownTargets.add(l.source); knownTargets.add(l.target); }
  const unresolvedLinks = [];
  for (const path of readablePaths) {
    for (const target of extractWikiLinkTargets(pageContents.get(path))) {
      const resolved = results.find((r) => r.path === target || normalizeTitle(r.title) === normalizeTitle(target));
      if (!resolved) unresolvedLinks.push({ from: path, target, reason: 'target_not_readable' });
    }
  }
  const orphanCandidates = results
    .filter((r) => !knownTargets.has(r.path))
    .map((r) => ({ path: r.path, title: r.title, reason: 'no_edges_in_reported_scope' }));

  // ---- 步骤四 skill-draft：显性步骤草稿预览（不注册技能、不升权） ----
  const pages = results.map((r) => ({ path: r.path, title: r.title, content: pageContents.get(r.path) ?? '' }));
  const draftSteps = extractCheckableSteps(pages, b.maxDraftSteps);
  budgets.draftSteps.used = draftSteps.length;
  budgets.draftSteps.truncated = draftSteps.length >= b.maxDraftSteps
    && extractCheckableSteps(pages, b.maxDraftSteps + 1).length > b.maxDraftSteps;

  return {
    wikiId,
    budgets,
    results,
    conflicts: { needsReview, edges: links.length },
    identity: { resolvedCount, ambiguous },
    gaps: { emptySearch, missingSources, unresolvedLinks, orphanCandidates, missingRawFiles },
    draftSteps,
    degradedPaths,
  };
}
