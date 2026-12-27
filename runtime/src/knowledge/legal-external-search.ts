/**
 * External legal-source search (flk.npc.gov.cn): strategy-driven search, detail
 * verification, optional DOCX article extraction, and authority checks.
 */
import type { KnowledgeContextRecord } from './contracts.js';
import {
  buildNpcSearchGuidance, buildNpcStrategies, buildQueryCandidates, collectOutline,
  extractArticleQuery, extractDocxTextFromBuffer, extractRegulationArticleText,
  findArticleDirectoryHit, LAW_LEVEL_RANK, LEGAL_SEARCH_SOURCES, NPC_BASE_URL,
  removeArticleQuery, statusLabel, stripHtml,
  type NpcStrategy, type RegulationArticleExtraction,
} from './legal-external-npc.js';

export { extractRegulationArticleText, type RegulationArticleExtraction };

const NPC_TIMEOUT_MS = 12_000;
const MAX_NPC_ROWS_PER_STRATEGY = 20;
const MAX_NPC_RECORDS = 8;
const MAX_NPC_DETAILS = 5;
const MAX_NPC_ARTICLE_DOWNLOADS = 3;
const MAX_NPC_DOCX_BYTES = 24 * 1024 * 1024;

interface NpcRow {
  bbbs?: string; title?: string; flxz?: string; zdjgName?: string;
  gbrq?: string; sxrq?: string; sxx?: string | number; score?: number;
}

interface NpcCandidate {
  bbbs: string; title: string; flxz: string; authority: string;
  publishDate: string; effectiveDate: string; status: string; statusCode: string;
  detailUrl: string; strategies: string[]; score: number; outline: string[];
  articleQuery?: string; detail?: unknown; articleDirectoryHit?: string;
  articleText?: string; articleTextSource?: 'article-number' | 'keyword'; articleExtractError?: string;
}

export interface LegalExternalSearchResult {
  records: KnowledgeContextRecord[];
  summary: string;
}

async function fetchNpcResponse(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NPC_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Referer: `${NPC_BASE_URL}/`,
        'User-Agent': 'Juscite/0.2 legal-research',
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  } finally { clearTimeout(timeout); }
}

const fetchJson = async (url: string, init?: RequestInit): Promise<any> =>
  (await fetchNpcResponse(url, { ...init, headers: { Accept: 'application/json, text/plain, */*', 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })).json();

const fetchArrayBuffer = async (url: string): Promise<ArrayBuffer> => {
  const buffer = await (await fetchNpcResponse(url, { headers: { Accept: '*/*' } })).arrayBuffer();
  if (buffer.byteLength > MAX_NPC_DOCX_BYTES) throw new Error(`DOCX too large: ${buffer.byteLength} bytes`);
  return buffer;
};

const searchNpcByStrategy = async (strategy: NpcStrategy): Promise<NpcRow[]> => {
  const result = await fetchJson(`${NPC_BASE_URL}/law-search/search/list`, {
    method: 'POST',
    body: JSON.stringify({
      searchRange: strategy.range, sxrq: [], gbrq: [], sxx: strategy.status, searchType: strategy.type,
      xgzlSearch: false, searchContent: strategy.query, orderByParam: { order: '-1', sort: '' },
      flfgCodeId: [], zdjgCodeId: [], gbrqYear: [], pageNum: 1, pageSize: MAX_NPC_ROWS_PER_STRATEGY,
    }),
  });
  return Array.isArray(result?.rows) ? result.rows : [];
};

const fetchNpcDetail = async (bbbs: string): Promise<any> =>
  (await fetchJson(`${NPC_BASE_URL}/law-search/search/flfgDetails?bbbs=${encodeURIComponent(bbbs)}`))?.data;

const extractNpcArticleText = async (result: NpcCandidate, query: string): Promise<Partial<NpcCandidate>> => {
  try {
    const signedUrl = (await fetchJson(`${NPC_BASE_URL}/law-search/download/pc?format=docx&bbbs=${encodeURIComponent(result.bbbs)}`))?.data?.url;
    if (!signedUrl) return { articleExtractError: 'download URL unavailable' };
    const text = extractDocxTextFromBuffer(await fetchArrayBuffer(signedUrl));
    return extractRegulationArticleText(text, query, result.title, result.articleQuery);
  } catch (error) {
    return { articleExtractError: error instanceof Error ? error.message : String(error) };
  }
};

const buildNpcDetailUrl = (bbbs: string, title: string): string => {
  const params = new URLSearchParams({ id: bbbs });
  if (title.trim()) params.set('title', title.trim());
  return `${NPC_BASE_URL}/detail?${params.toString()}`;
};

const scoreNpcRow = (row: NpcRow, strategies: string[], query: string): number => {
  const title = stripHtml(row.title);
  const normalizedQuery = removeArticleQuery(query).replace(/[《》\s]/g, '');
  const normalizedTitle = title.replace(/[《》\s]/g, '');
  const statusScore = String(row.sxx) === '3' ? 0.28 : String(row.sxx) === '4' ? 0.12 : 0;
  const exactTitleScore = normalizedQuery && normalizedTitle === normalizedQuery ? 0.32 : 0;
  const titleContainsScore = normalizedQuery && normalizedTitle.includes(normalizedQuery) ? 0.2 : 0;
  const strategyScore = Math.min(0.22, strategies.length * 0.055);
  const levelScore = Math.max(0, 0.14 - ((LAW_LEVEL_RANK[row.flxz ?? ''] ?? 9) - 1) * 0.015);
  const remoteScore = Math.min(0.08, Math.max(0, (row.score ?? 0) / 1200));
  return Math.min(1, statusScore + exactTitleScore + titleContainsScore + strategyScore + levelScore + remoteScore);
};

async function rankNpcCandidates(query: string, articleQuery?: string): Promise<NpcCandidate[]> {
  const settled = await Promise.allSettled(buildNpcStrategies(query).map(async (strategy) => ({ strategy, rows: await searchNpcByStrategy(strategy) })));
  const byId = new Map<string, { row: NpcRow; strategies: string[] }>();
  for (const item of settled) {
    if (item.status !== 'fulfilled') continue;
    for (const row of item.value.rows) {
      if (!row.bbbs) continue;
      const existing = byId.get(row.bbbs);
      if (existing) existing.strategies.push(item.value.strategy.label);
      else byId.set(row.bbbs, { row, strategies: [item.value.strategy.label] });
    }
  }
  return [...byId.entries()]
    .map(([bbbs, item]): NpcCandidate => {
      const title = stripHtml(item.row.title);
      return {
        bbbs, title, flxz: item.row.flxz ?? '未标注', authority: item.row.zdjgName ?? '未标注',
        publishDate: item.row.gbrq ?? '未标注', effectiveDate: item.row.sxrq ?? '未标注',
        status: statusLabel(item.row.sxx), statusCode: String(item.row.sxx ?? ''),
        detailUrl: buildNpcDetailUrl(bbbs, title), strategies: [...new Set(item.strategies)],
        score: scoreNpcRow(item.row, item.strategies, query), outline: [], articleQuery,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_NPC_RECORDS);
}

async function enrichNpcDetails(ranked: NpcCandidate[], articleQuery?: string): Promise<NpcCandidate[]> {
  const detailSettled = await Promise.allSettled(ranked.map(async (r) => ({ bbbs: r.bbbs, detail: await fetchNpcDetail(r.bbbs) })));
  const details = new Map<string, any>();
  for (const item of detailSettled) if (item.status === 'fulfilled' && item.value.detail) details.set(item.value.bbbs, item.value.detail);
  return ranked.map((result): NpcCandidate => {
    const detail = details.get(result.bbbs);
    if (!detail) return result;
    return {
      ...result,
      title: detail?.title ?? result.title, flxz: detail?.flxz ?? result.flxz,
      authority: detail?.zdjgName ?? result.authority, publishDate: detail?.gbrq ?? result.publishDate,
      effectiveDate: detail?.sxrq ?? result.effectiveDate,
      status: statusLabel(detail?.sxx ?? result.statusCode), statusCode: String(detail?.sxx ?? result.statusCode),
      detail, outline: collectOutline(detail?.content),
      articleDirectoryHit: findArticleDirectoryHit(detail?.content, articleQuery),
    };
  }).slice(0, MAX_NPC_DETAILS);
}

async function searchNpcLaws(query: string): Promise<NpcCandidate[]> {
  const articleQuery = extractArticleQuery(query);
  const withDetails = await enrichNpcDetails(await rankNpcCandidates(query, articleQuery), articleQuery);
  const shouldExtractArticles = Boolean(articleQuery) ||
    !buildQueryCandidates(query).some((c) => c.length >= 5 && /法|条例|办法|规定|解释/u.test(c));
  if (!shouldExtractArticles) return withDetails;
  const extractSettled = await Promise.allSettled(withDetails.slice(0, MAX_NPC_ARTICLE_DOWNLOADS).map(async (r) => ({ bbbs: r.bbbs, patch: await extractNpcArticleText(r, query) })));
  const patches = new Map<string, Partial<NpcCandidate>>();
  for (const item of extractSettled) if (item.status === 'fulfilled') patches.set(item.value.bbbs, item.value.patch);
  return withDetails.map((result) => ({ ...result, ...(patches.get(result.bbbs) ?? {}) }));
}

const formatNpcRecord = (result: NpcCandidate): KnowledgeContextRecord => {
  const articleLine = result.articleQuery
    ? result.articleText
      ? `条文原文(${result.articleTextSource === 'article-number' ? '按条号抽取' : '按关键词抽取'}):\n${result.articleText}`
      : result.articleDirectoryHit ? `目录命中：${result.articleDirectoryHit}。` : `请求条文：${result.articleQuery}；详情目录未确认该条，需继续下载原文核验。`
    : result.articleText ? `相关条文原文(${result.articleTextSource === 'keyword' ? '按关键词抽取' : '按条号抽取'}):\n${result.articleText}` : '';
  const extractErrorLine = result.articleExtractError && (result.articleQuery || result.articleDirectoryHit) ? `原文抽取提示：${result.articleExtractError}` : '';
  const outline = result.outline.length ? `目录预览：${result.outline.slice(0, 18).join(' / ')}` : '';
  const excerpt = [
    `${result.flxz}｜${result.status}｜制定机关：${result.authority}`,
    `公布日期：${result.publishDate}；施行日期：${result.effectiveDate}`,
    articleLine, extractErrorLine, `命中策略：${result.strategies.slice(0, 4).join('；')}`, outline,
    `来源：国家法律法规数据库详情页 ${result.detailUrl}`,
  ].filter(Boolean).join('\n');
  return {
    path: result.detailUrl, title: result.title, relevanceScore: result.score, excerpt, content: excerpt,
    citation: `国家法律法规数据库：${result.title}`,
    tags: ['official', 'npc-law-db', result.flxz, result.status].filter(Boolean),
    sourceKind: 'web', authors: [],
  };
};

export async function legalExternalSearch(query: string): Promise<LegalExternalSearchResult> {
  let npcResults: NpcCandidate[] = [], npcError: string | undefined;
  try { npcResults = await searchNpcLaws(query); }
  catch (error) { npcError = error instanceof Error ? error.message : String(error); }
  const records = npcResults.map(formatNpcRecord);
  const availableSources = LEGAL_SEARCH_SOURCES
    .map((s) => `  - ${s.name}（${s.url}）${'defaultFor' in s && s.defaultFor ? `：${s.defaultFor}` : ''}`)
    .join('\n');
  const articleQuery = extractArticleQuery(query);
  const npcSummary = npcError
    ? [`国家法律法规数据库 API 检索失败：${npcError}`, '本来源到此停止；请直接使用北大法宝、元典或其他已配置的非浏览器来源，不要为获取官方链接升级到浏览器自动化。'].join('\n')
    : records.length
      ? [
          `国家法律法规数据库 API 已直接检索：返回 ${records.length} 个详情接口核验通过的去重候选。`,
          '执行策略：标题精确 + 标题模糊 + 正文模糊；结果已按现行有效、标题命中、法源位阶和多策略重合度排序。',
          articleQuery ? `检测到具体条文请求：${articleQuery}。已在候选法规目录中做条号定位；引用正文前仍应以下载原文/详情页逐字核验为准。` : undefined,
          '可直接优先使用 records 中的官方候选；无需先让模型自行猜测法规名称。',
        ].filter(Boolean).join('\n')
      : ['国家法律法规数据库 API 未返回详情接口核验通过的结构化候选。', '不要引用 /index?... 首页或未经详情接口验证的旧链接；建议放宽关键词、去掉条号后重试，或改用官方公报 PDF、全国人大官网等权威来源。'].join('\n');
  const summary = [
    '【外部法律信息检索】', `查询：${query}`, '', npcSummary, '',
    buildNpcSearchGuidance(query).join('\n'), '', '建议查阅以下权威来源：', availableSources, '',
    '上述官方来源仅供按需选用，不构成必须逐一检索或交叉核验的要求。',
  ].join('\n');
  return { records, summary };
}

export function checkLegalAuthority(url: string): { authoritative: boolean; sourceType: string; reason: string } {
  const hostname = new URL(url).hostname.toLowerCase();
  for (const source of LEGAL_SEARCH_SOURCES) {
    if (hostname.includes(new URL(source.url).hostname)) return { authoritative: true, sourceType: source.type, reason: `${source.name} 官方网站` };
  }
  if (hostname.endsWith('.gov.cn')) return { authoritative: true, sourceType: 'official', reason: '政府官方网站' };
  if (hostname.includes('pkulaw')) return { authoritative: true, sourceType: 'academic', reason: '北大法律信息网' };
  if (hostname.includes('chinacourt')) return { authoritative: true, sourceType: 'judicial', reason: '中国法院网' };
  return { authoritative: false, sourceType: 'other', reason: '非官方来源，建议交叉验证' };
}
