/**
 * 知识按需巡检（A1315）——用户在界面对选定库发起的单次只读诊断投影。
 *
 * 来源声明（Apache-2.0；来源登记见 ../PROVENANCE.md）：
 *   来源仓库 legal_sidecar（20261206 克隆快照）。原文件 src/legal_sidecar/knowledge_cli.py
 *   autonomy 命令分派（:2947–3156：recall/graph/conflicts/identity/gaps/skill-draft
 *   的只读委派与 max_sources/limit/max_chars/graph_hops 预算形参）与
 *   src/legal_sidecar/knowledge_autonomy.py reconcile_workspace（:7111–7210：有限根、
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

// ============================================================================
// P13-W44 (U0250): 巡检候选纯函数与同库 patrol_candidates 持久化服务
// 来源：legal_sidecar（20261206 克隆快照）src/legal_sidecar/knowledge_intelligence.py
//   likely_contradiction (:143-169), detect_communities (:548-605), _NEGATION (:51-54)
// 许可：Apache-2.0（全文见 upstream/knowledge-sidecar/LICENSE.txt；不得改标为 MIT）
// 注意：仅产提示候选与导航社区分组，绝不判定法律矛盾、绝不自动修改事实行。
// ============================================================================
import { createHash as _createHashPatrol } from 'node:crypto';
import { join as _joinPatrol } from 'node:path';
import { mkdirSync as _mkdirSyncPatrol } from 'node:fs';
import { DatabaseSync as _DatabaseSyncPatrol } from 'node:sqlite';

const _NEGATION_RE = /(?:\bnot\b|\bnever\b|\bno\b|\bcannot\b|\bfalse\b|不(?:是|会|能|应|得)|没有|从未|禁止)/gi;
const _hasNegation = (text) => new RegExp(_NEGATION_RE.source, 'i').test(String(text ?? ''));
const _stripNegation = (text) => String(text ?? '').replace(new RegExp(_NEGATION_RE.source, 'gi'), '').replace(/\s+/g, ' ').trim().toLowerCase();
const _normIdentity = (value) => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const _stablePatrolId = (prefix, ...parts) => {
  const h = _createHashPatrol('sha256').update(JSON.stringify([prefix, ...parts])).digest('hex').slice(0, 24);
  return `${prefix}_${h}`;
};

/**
 * 高精度矛盾候选检测（转写 legal_sidecar likely_contradiction）。
 * 仅产待人工核对候选；绝不包含「法律相互否定」等法律结论。
 * @param {string|object} a 陈述文本或关系/断言对象 {subject,predicate,object,polarity,text,effectiveDate,unit,sourceRef}
 * @param {string|object} b 同上
 * @returns {object|null}
 */
export function likelyContradiction(a, b) {
  const isObjA = a && typeof a === 'object';
  const isObjB = b && typeof b === 'object';
  const srcRefA = isObjA ? String(a.sourceRef ?? a.source_ref ?? a.ref ?? '') : '';
  const srcRefB = isObjB ? String(b.sourceRef ?? b.source_ref ?? b.ref ?? '') : '';
  if (isObjA && isObjB && a.subject && a.predicate && a.subject === b.subject && a.predicate === b.predicate) {
    const valA = a.object ?? a.value ?? null;
    const valB = b.object ?? b.value ?? null;
    const polA = a.polarity ?? 'positive';
    const polB = b.polarity ?? 'positive';
    const dateDiff = Boolean((a.effectiveDate || b.effectiveDate) && a.effectiveDate !== b.effectiveDate);
    const unitDiff = Boolean((a.unit || b.unit) && a.unit !== b.unit);
    if ((valA === valB && polA !== polB) || (valA !== valB && polA === polB)) {
      const reasonParts = [valA === valB ? 'polarity_negation' : 'value_difference_candidate'];
      if (dateDiff) reasonParts.push('effective_date_differs');
      if (unitDiff) reasonParts.push('unit_differs');
      return {
        subject: String(a.subject),
        predicate: String(a.predicate),
        objectA: valA === null ? '' : String(valA),
        objectB: valB === null ? '' : String(valB),
        sourceRefA: srcRefA,
        sourceRefB: srcRefB,
        reason: reasonParts.join(','),
        note: '仅作人工复核候选，未考虑全部时间/单位语境，不构成法律结论，不自动修改事实',
        authority: 'none',
      };
    }
    return null;
  }
  const textA = isObjA ? String(a.text ?? a.statement ?? '') : String(a ?? '');
  const textB = isObjB ? String(b.text ?? b.statement ?? '') : String(b ?? '');
  const cleanA = _stripNegation(textA);
  const cleanB = _stripNegation(textB);
  if (cleanA && cleanA === cleanB && _hasNegation(textA) !== _hasNegation(textB)) {
    return {
      subject: isObjA ? String(a.subject ?? '') : '',
      predicate: isObjA ? String(a.predicate ?? '') : '',
      objectA: textA,
      objectB: textB,
      sourceRefA: srcRefA,
      sourceRefB: srcRefB,
      reason: 'exact_negation_pair',
      note: '仅作人工复核候选（除否定词外表述一致），不构成法律结论，不自动修改事实',
      authority: 'none',
    };
  }
  return null;
}

/**
 * 批量扫描关系/陈述快照生成矛盾候选列表（只读纯函数）。
 * @param {Array<object|string>} relations
 * @returns {Array<object>}
 */
export function semanticLint(relations = []) {
  const list = Array.isArray(relations) ? relations : [];
  const candidates = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const hit = likelyContradiction(list[i], list[j]);
      if (hit) {
        candidates.push({
          id: _stablePatrolId('pcand', hit.subject, hit.predicate, hit.objectA, hit.objectB, hit.sourceRefA, hit.sourceRefB),
          status: 'pending',
          ...hit,
        });
      }
    }
  }
  return candidates;
}

/**
 * 确定性加权标签传播社区发现（转写 legal_sidecar detect_communities，最多 25 轮）。
 * 仅作知识图导航分组，不升级权威。
 * @param {Iterable<string>} nodeIds
 * @param {Array<object>} relations
 * @param {Record<string, string|null>} [semanticKeys]
 */
export function detectCommunities(nodeIds = [], relations = [], semanticKeys = {}) {
  const nodes = [...new Set(Array.from(nodeIds, String))].sort();
  const adjacency = new Map(nodes.map((n) => [n, new Map()]));
  const addWeight = (u, v, w) => {
    if (!adjacency.has(u) || !adjacency.has(v) || u === v) return;
    adjacency.get(u).set(v, (adjacency.get(u).get(v) || 0) + w);
    adjacency.get(v).set(u, (adjacency.get(v).get(u) || 0) + w);
  };
  for (const rel of Array.isArray(relations) ? relations : []) {
    if (!rel || typeof rel !== 'object') continue;
    const left = String(rel.subject_knowledge_id ?? rel.source ?? rel.from ?? '');
    const right = String(rel.object_knowledge_id ?? rel.target ?? rel.to ?? '');
    const weight = rel.predicate === 'same_as' || rel.predicate === 'alias_of' ? 2.0 : (Number(rel.weight) > 0 ? Number(rel.weight) : 1.0);
    addWeight(left, right, weight);
  }
  const buckets = new Map();
  if (semanticKeys && typeof semanticKeys === 'object') {
    for (const [node, key] of Object.entries(semanticKeys)) {
      const norm = _normIdentity(key || '');
      if (norm.length >= 3) {
        const prefix = norm.slice(0, 8);
        if (!buckets.has(prefix)) buckets.set(prefix, []);
        buckets.get(prefix).push(node);
      }
    }
    for (const members of buckets.values()) {
      if (members.length > 100) continue;
      const sorted = [...members].sort();
      for (let i = 0; i < sorted.length; i += 1) {
        for (let j = i + 1; j < sorted.length; j += 1) {
          addWeight(sorted[i], sorted[j], 0.35);
        }
      }
    }
  }
  const labels = new Map(nodes.map((n) => [n, n]));
  for (let round = 0; round < 25; round += 1) {
    let changed = false;
    for (const node of nodes) {
      const scores = new Map();
      for (const [neighbor, w] of adjacency.get(node).entries()) {
        const lbl = labels.get(neighbor);
        scores.set(lbl, (scores.get(lbl) || 0) + w);
      }
      if (scores.size === 0) continue;
      let bestLabel = labels.get(node);
      let bestScore = -1;
      for (const [lbl, sc] of scores.entries()) {
        if (sc > bestScore || (sc === bestScore && lbl < bestLabel)) {
          bestScore = sc;
          bestLabel = lbl;
        }
      }
      if (bestLabel !== labels.get(node)) {
        labels.set(node, bestLabel);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const grouped = new Map();
  for (const node of nodes) {
    const lbl = labels.get(node);
    if (!grouped.has(lbl)) grouped.set(lbl, []);
    grouped.get(lbl).push(node);
  }
  const communities = [];
  for (const members of grouped.values()) {
    const sortedMembers = [...members].sort();
    communities.push({
      community_id: _stablePatrolId('community', ...sortedMembers),
      knowledge_ids: sortedMembers,
      algorithm: 'weighted-label-propagation+semantic-bridges/1',
      authority: 'none',
      navigation_only: true,
    });
  }
  return communities.sort((a, b) => a.community_id.localeCompare(b.community_id));
}

/**
 * 巡检候选持久化服务（同插件 knowledge.db 附属表 patrol_candidates）。
 * 绝不自动修改任何知识事实表；候选处置复用既有人工审核通道。
 */
export function createPatrolService({ ks = null, config = {} } = {}) {
  const dataDir = config?.dataDir ?? ks?.cfg?.dataDir ?? null;
  let dbPath = ':memory:';
  if (typeof dataDir === 'string' && dataDir.trim()) {
    _mkdirSyncPatrol(dataDir, { recursive: true });
    dbPath = _joinPatrol(dataDir, 'knowledge.db');
  }
  const db = new _DatabaseSyncPatrol(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS patrol_candidates (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      subject TEXT NOT NULL DEFAULT '',
      predicate TEXT NOT NULL DEFAULT '',
      objectA TEXT NOT NULL DEFAULT '',
      objectB TEXT NOT NULL DEFAULT '',
      sourceRefA TEXT NOT NULL DEFAULT '',
      sourceRefB TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      community TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO patrol_candidates
      (id, status, subject, predicate, objectA, objectB, sourceRefA, sourceRefB, reason, community, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const listAllStmt = db.prepare('SELECT * FROM patrol_candidates ORDER BY created_at DESC, id ASC');
  const listByStatusStmt = db.prepare('SELECT * FROM patrol_candidates WHERE status = ? ORDER BY created_at DESC, id ASC');

  return {
    dbPath,
    runPatrol({ relations = [], nodeIds = [], semanticKeys = {} } = {}) {
      const candidates = semanticLint(relations);
      const communities = detectCommunities(nodeIds, relations, semanticKeys);
      const nodeToCommunity = new Map();
      for (const c of communities) {
        for (const nid of c.knowledge_ids) nodeToCommunity.set(nid, c.community_id);
      }
      const now = new Date().toISOString();
      const enriched = candidates.map((cand) => {
        const comm = nodeToCommunity.get(cand.subject) || nodeToCommunity.get(cand.sourceRefA) || '';
        insertStmt.run(
          cand.id,
          'pending',
          cand.subject,
          cand.predicate,
          cand.objectA,
          cand.objectB,
          cand.sourceRefA,
          cand.sourceRefB,
          cand.reason,
          comm,
          now,
        );
        return { ...cand, community: comm, created_at: now };
      });
      return {
        ok: true,
        candidates: enriched,
        communities,
        authority: 'none',
        similarity_label: 'hash_only_not_embedding',
        note: '候选仅作人工复核提示，未修改任何事实行',
      };
    },
    listCandidates({ status = null } = {}) {
      const rows = status ? listByStatusStmt.all(String(status)) : listAllStmt.all();
      return { ok: true, candidates: rows, authority: 'none' };
    },
    close() {
      try { db.close(); } catch { /* idempotent */ }
    },
  };
}
