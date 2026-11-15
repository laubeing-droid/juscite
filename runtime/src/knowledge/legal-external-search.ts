/**
 * External legal-source search (port of the original legal-external-search.js):
 * strategy-driven National Laws and Regulations Database (flk.npc.gov.cn)
 * search - title exact / title fuzzy / content fuzzy strategies, detail
 * verification (records.path only - never the /index? homepage shape), optional
 * DOCX download with 第X条 article splitting. Network failures are honest and
 * fail-soft: records=[] + a guidance summary, never fabricated candidates.
 */
import type { KnowledgeContextRecord } from './contracts.js';

const NPC_BASE_URL = 'https://flk.npc.gov.cn';
const NPC_TIMEOUT_MS = 12_000;
const MAX_NPC_ROWS_PER_STRATEGY = 20;
const MAX_NPC_RECORDS = 8;
const MAX_NPC_DETAILS = 5;
const MAX_NPC_ARTICLE_DOWNLOADS = 3;
const MAX_NPC_DOCX_BYTES = 24 * 1024 * 1024;
const MAX_ARTICLE_TEXT_CHARS = 4_000;

const NPC_LAW_DATABASE = {
  name: '国家法律法规数据库',
  url: 'https://flk.npc.gov.cn',
  type: 'official',
  defaultFor: '中国大陆法律、行政法规、地方性法规、司法解释、规章、规范性文件、具体法条原文与时效性核验',
};

const LEGAL_SEARCH_SOURCES = [
  NPC_LAW_DATABASE,
  { name: '最高人民法院', url: 'https://www.court.gov.cn', type: 'judicial' },
  { name: '中国裁判文书网', url: 'https://wenshu.court.gov.cn', type: 'judicial' },
  { name: '司法部', url: 'https://www.moj.gov.cn', type: 'official' },
  { name: '国家市场监督管理总局', url: 'https://www.samr.gov.cn', type: 'official' },
];

const NPC_STATUS_LABELS: Record<string, string> = {
  '1': '已废止',
  '2': '已修改',
  '3': '现行有效',
  '4': '尚未生效',
};

const LAW_LEVEL_RANK: Record<string, number> = {
  宪法: 1,
  法律: 2,
  行政法规: 3,
  地方性法规: 4,
  司法解释: 5,
  部门规章: 6,
  地方政府规章: 7,
  监察法规: 8,
  法律解释: 9,
  决定: 10,
};

const buildNpcSearchGuidance = (query: string): string[] => [
  `可选官方法规来源：${NPC_LAW_DATABASE.name}（${NPC_LAW_DATABASE.url}）`,
  `适用：${NPC_LAW_DATABASE.defaultFor}`,
  '有效详情链接必须来自本次 API 核验通过的 records.path，格式为 https://flk.npc.gov.cn/detail?id=...；/index?... 是数据库首页或失效旧链接，不能作为法规详情页引用。',
  '',
  '仅在用户明确指定、已配置商业库不可用/无结果或存在重大效力冲突时使用：',
  '  1. 已知法规名称：标题精确检索；无结果再做标题模糊检索。',
  '  2. 主题找法：标题模糊检索 + 正文检索，按法源位阶筛选。',
  '  3. 具体法条：先定位法规详情，再抽取具体条、款、项并核对时效性。',
  '  4. 默认优先现行有效；历史沿革问题再扩展到已修改、已废止、尚未生效。',
  '  5. 输出必须标注法规名称、制定机关、公布/施行日期、时效性、条文原文、来源链接。',
  '',
  `当前检索词：${query}`,
];

const stripHtml = (value?: string): string =>
  (value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const normalizeArticleNumber = (value: string): string => {
  const normalized = value.replace(/\s+/g, '');
  if (normalized.startsWith('第') && normalized.endsWith('条')) return normalized;
  if (normalized.endsWith('条')) return `第${normalized.replace(/^第/, '')}`;
  return `第${normalized}条`;
};

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

const intToChinese = (value: number): string => {
  if (value <= 0) return String(value);
  if (value < 10) return CHINESE_DIGITS[value] ?? String(value);
  if (value < 20) return `十${value % 10 === 0 ? '' : CHINESE_DIGITS[value % 10]}`;
  if (value < 100) {
    const tens = Math.floor(value / 10);
    const ones = value % 10;
    return `${CHINESE_DIGITS[tens]}十${ones === 0 ? '' : CHINESE_DIGITS[ones]}`;
  }
  if (value < 1000) {
    const hundreds = Math.floor(value / 100);
    const rest = value % 100;
    if (rest === 0) return `${CHINESE_DIGITS[hundreds]}百`;
    return `${CHINESE_DIGITS[hundreds]}百${rest < 10 ? '零' : ''}${intToChinese(rest)}`;
  }
  return String(value);
};

const normalizeArticleVariants = (articleQuery: string): Set<string> => {
  const variants = new Set<string>();
  if (!articleQuery) return variants;
  const normalized = articleQuery.replace(/\s+/g, '');
  variants.add(normalized);
  const digitMatch = normalized.match(/^第?(\d+)条$/u);
  if (digitMatch?.[1]) {
    const number = Number(digitMatch[1]);
    if (Number.isFinite(number)) variants.add(`第${intToChinese(number)}条`);
  }
  const chineseMatch = normalized.match(/^第?([零〇一二三四五六七八九十百千万两]+)条$/u);
  if (chineseMatch?.[1]) variants.add(`第${chineseMatch[1].replace(/〇/g, '零').replace(/两/g, '二')}条`);
  return variants;
};

const extractArticleQuery = (query: string): string | undefined => {
  const match = query.match(/第?\s*([零〇一二三四五六七八九十百千万两\d]+)\s*条/u);
  if (!match?.[1]) return undefined;
  return normalizeArticleNumber(match[1]);
};

const removeArticleQuery = (query: string): string =>
  query.replace(/第?\s*[零〇一二三四五六七八九十百千万两\d]+\s*条/u, ' ').replace(/\s+/g, ' ').trim();

const canonicalLawTitle = (value: string): string => {
  const title = value
    .replace(/[《》「」“”"'`]/g, '')
    .replace(/^(?:请|帮我|核实|验证|查询|检索|查找|查一下)+/u, '')
    .replace(/\s+/g, '')
    .trim();
  if (!title || title.startsWith('中华人民共和国')) return title;
  if (title === '民法典' || /法$/u.test(title)) return `中华人民共和国${title}`;
  return title;
};

const explicitCanonicalLawTitles = (query: string): string[] => {
  const titles: string[] = [];
  for (const match of query.matchAll(/《([^》\n]{2,60})》/g)) {
    const title = canonicalLawTitle(match[1] ?? '');
    if (title && !titles.includes(title)) titles.push(title);
  }
  const articleLinked = query.match(/([\u4e00-\u9fff]{2,40}(?:法典|法|条例|办法|规定|解释))\s*第?\s*[零〇一二三四五六七八九十百千万两\d]+\s*条/u)?.[1];
  if (articleLinked) {
    const title = canonicalLawTitle(articleLinked);
    if (title && !titles.includes(title)) titles.push(title);
  }
  return titles.slice(0, 2);
};

const buildQueryCandidates = (query: string): string[] => {
  const raw = query.trim();
  const canonicalTitles = explicitCanonicalLawTitles(raw);
  const withoutArticle = removeArticleQuery(raw);
  const withoutBookMarks = withoutArticle.replace(/[《》「」“”"'`]/g, ' ').replace(/\s+/g, ' ').trim();
  const cleaned = withoutBookMarks
    .replace(/(请|帮我|查询|检索|查找|查一下|核验|验证|现行有效|法律依据|法条|法规|条文|原文|依据)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const candidates = [...canonicalTitles, withoutArticle, withoutBookMarks, cleaned, raw]
    .map((item) => item.trim())
    .filter((item) => item.length >= 2);
  return [...new Set(candidates)].slice(0, 4);
};

const shouldIncludeHistoricalStatus = (query: string): boolean =>
  /废止|失效|修改|修订|历史|沿革|旧法|新旧|尚未生效|未生效|施行前|生效前/u.test(query);

interface NpcStrategy {
  query: string;
  range: number;
  type: number;
  status: string[];
  label: string;
}

const buildNpcStrategies = (query: string): NpcStrategy[] => {
  const candidates = buildQueryCandidates(query);
  const status = shouldIncludeHistoricalStatus(query) ? [] : ['3'];
  const strategies: NpcStrategy[] = [];
  for (const candidate of candidates) {
    strategies.push({ query: candidate, range: 1, type: 1, status, label: `标题精确:${candidate}` });
    strategies.push({ query: candidate, range: 1, type: 2, status, label: `标题模糊:${candidate}` });
  }
  for (const candidate of candidates.slice(0, 2)) {
    strategies.push({ query: candidate, range: 2, type: 2, status, label: `正文模糊:${candidate}` });
  }
  return strategies;
};

const fetchJson = async (url: string, init?: RequestInit): Promise<any> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NPC_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        Referer: `${NPC_BASE_URL}/`,
        'User-Agent': 'Juscite/0.2 legal-research',
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
};

const fetchArrayBuffer = async (url: string): Promise<ArrayBuffer> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NPC_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: '*/*',
        Referer: `${NPC_BASE_URL}/`,
        'User-Agent': 'Juscite/0.2 legal-research',
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_NPC_DOCX_BYTES) throw new Error(`DOCX too large: ${buffer.byteLength} bytes`);
    return buffer;
  } finally {
    clearTimeout(timeout);
  }
};

interface NpcRow {
  bbbs?: string;
  title?: string;
  flxz?: string;
  zdjgName?: string;
  gbrq?: string;
  sxrq?: string;
  sxx?: string | number;
  score?: number;
}

const searchNpcByStrategy = async (strategy: NpcStrategy): Promise<NpcRow[]> => {
  const body = {
    searchRange: strategy.range,
    sxrq: [],
    gbrq: [],
    sxx: strategy.status,
    searchType: strategy.type,
    xgzlSearch: false,
    searchContent: strategy.query,
    orderByParam: { order: '-1', sort: '' },
    flfgCodeId: [],
    zdjgCodeId: [],
    gbrqYear: [],
    pageNum: 1,
    pageSize: MAX_NPC_ROWS_PER_STRATEGY,
  };
  const result = await fetchJson(`${NPC_BASE_URL}/law-search/search/list`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return Array.isArray(result?.rows) ? result.rows : [];
};

const fetchNpcDetail = async (bbbs: string): Promise<any> => {
  const result = await fetchJson(`${NPC_BASE_URL}/law-search/search/flfgDetails?bbbs=${encodeURIComponent(bbbs)}`);
  return result?.data;
};

const fetchNpcDownloadUrl = async (bbbs: string): Promise<string | undefined> => {
  const result = await fetchJson(`${NPC_BASE_URL}/law-search/download/pc?format=docx&bbbs=${encodeURIComponent(bbbs)}`);
  return result?.data?.url;
};

const extractDocxTextFromBuffer = async (buffer: ArrayBuffer): Promise<string> => {
  const bytes = Buffer.from(buffer);
  if (bytes.subarray(0, 4).toString('binary') !== 'PK\u0003\u0004') {
    throw new Error('downloaded file is not a DOCX package');
  }
  // Same ZIP XML text reader as the knowledge text extractor (word/document.xml).
  const { inflateRawSync } = await import('node:zlib');
  const readEntry = (buf: Buffer): string => {
    // locate word/document.xml via the central directory
    let eocd = -1;
    for (let offset = buf.length - 22; offset >= Math.max(0, buf.length - 65557); offset -= 1) {
      if (buf.readUInt32LE(offset) === 0x06054b50) {
        eocd = offset;
        break;
      }
    }
    if (eocd < 0) throw new Error('not a zip');
    const count = buf.readUInt16LE(eocd + 10);
    let off = buf.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i += 1) {
      if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
      const method = buf.readUInt16LE(off + 10);
      const compressedSize = buf.readUInt32LE(off + 20);
      const nameLen = buf.readUInt16LE(off + 28);
      const extraLen = buf.readUInt16LE(off + 30);
      const commentLen = buf.readUInt16LE(off + 32);
      const localOffset = buf.readUInt32LE(off + 42);
      const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
      if (name === 'word/document.xml') {
        const lNameLen = buf.readUInt16LE(localOffset + 26);
        const lExtraLen = buf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + lNameLen + lExtraLen;
        const compressed = buf.subarray(dataStart, dataStart + compressedSize);
        const data = method === 0 ? Buffer.from(compressed) : method === 8 ? inflateRawSync(compressed) : null;
        if (!data) throw new Error('unsupported compression');
        return data.toString('utf8');
      }
      off += 46 + nameLen + extraLen + commentLen;
    }
    throw new Error('word/document.xml not found');
  };
  const xml = readEntry(bytes);
  const paragraphs: string[] = [];
  const paragraphRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let match: RegExpExecArray | null;
  while ((match = paragraphRe.exec(xml)) !== null) {
    const runs: string[] = [];
    for (const t of (match[1] ?? '').matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)) {
      runs.push(t[1]!.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
    }
    const line = runs.join('').trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs.join('\n').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\u0000').join('').replace(/\n{3,}/g, '\n\n').trim();
};

const isArticleLine = (line: string): boolean => /^第[一二三四五六七八九十百千万零〇两\d]+条/u.test(line.trim());

const extractArticleNumberFromLine = (line: string): string => {
  const match = line.trim().match(/^(第[一二三四五六七八九十百千万零〇两\d]+条)/u);
  return match?.[1] ?? line.trim().slice(0, 20);
};

const splitIntoArticles = (text: string): { number: string; text: string }[] => {
  const articles: { number: string; text: string }[] = [];
  let currentNumber = '题注/前言';
  let currentLines: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (isArticleLine(trimmed)) {
      if (currentLines.length) articles.push({ number: currentNumber, text: currentLines.join('\n') });
      currentNumber = extractArticleNumberFromLine(trimmed);
      currentLines = [trimmed];
    } else {
      currentLines.push(trimmed);
    }
  }
  if (currentLines.length) articles.push({ number: currentNumber, text: currentLines.join('\n') });
  return articles;
};

const findArticleByNumber = (articles: { number: string; text: string }[], articleQuery?: string) => {
  const variants = normalizeArticleVariants(articleQuery ?? '');
  if (!variants.size) return undefined;
  return articles.find((article) => variants.has(article.number.replace(/\s+/g, '')));
};

const keywordTokensForArticleSearch = (query: string): string[] => {
  const cleaned = removeArticleQuery(query)
    .replace(/[《》「」“”"'`]/g, ' ')
    .replace(/(请|帮我|查询|检索|查找|查一下|核验|验证|现行有效|法律依据|法条|法规|条文|原文|依据|中华人民共和国|第|条)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...new Set(cleaned.split(/\s+/).filter((token) => token.length >= 2))].slice(0, 6);
};

const findArticlesByKeywords = (
  articles: { number: string; text: string }[],
  query: string,
  title: string,
): { number: string; text: string }[] => {
  const titleTokens = title
    .replace(/^中华人民共和国/u, '')
    .replace(/法|条例|办法|规定|解释/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const titleTokenSet = new Set(titleTokens);
  const tokens = keywordTokensForArticleSearch(query).filter((token) => !titleTokenSet.has(token) && !title.includes(token));
  if (!tokens.length) return [];
  return articles
    .map((article) => ({
      article,
      score: tokens.reduce((sum, token) => sum + (article.text.includes(token) ? 1 : 0), 0),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.article);
};

interface NpcCandidate {
  bbbs: string;
  title: string;
  flxz: string;
  authority: string;
  publishDate: string;
  effectiveDate: string;
  status: string;
  statusCode: string;
  detailUrl: string;
  strategies: string[];
  score: number;
  outline: string[];
  articleQuery?: string;
  detail?: unknown;
  articleDirectoryHit?: string;
  articleText?: string;
  articleTextSource?: 'article-number' | 'keyword';
  articleExtractError?: string;
}

const extractNpcArticleText = async (result: NpcCandidate, query: string): Promise<Partial<NpcCandidate>> => {
  try {
    const signedUrl = await fetchNpcDownloadUrl(result.bbbs);
    if (!signedUrl) return { articleExtractError: 'download URL unavailable' };
    const buffer = await fetchArrayBuffer(signedUrl);
    const text = await extractDocxTextFromBuffer(buffer);
    return extractRegulationArticleText(text, query, result.title, result.articleQuery);
  } catch (error) {
    return { articleExtractError: error instanceof Error ? error.message : String(error) };
  }
};

export interface RegulationArticleExtraction {
  articleText?: string;
  articleTextSource?: 'article-number' | 'keyword';
  articleExtractError?: string;
}

/** Article-level extraction from a regulation's plain text (the deterministic
 * core of the NPC docx path: 第X条 split -> by-number -> by-keyword). Exported
 * for the C3 probe so the 条文级 excerpt acceptance assertion
 * (audit named-caliber-2.md §2 ③-4) runs offline against synthetic regulation
 * text - the network path itself stays behind extractNpcArticleText. */
export function extractRegulationArticleText(
  text: string,
  query: string,
  title: string,
  articleQuery?: string,
): RegulationArticleExtraction {
  const articles = splitIntoArticles(text);
  const numberedArticle = findArticleByNumber(articles, articleQuery);
  if (numberedArticle) {
    return {
      articleText: numberedArticle.text.slice(0, MAX_ARTICLE_TEXT_CHARS),
      articleTextSource: 'article-number',
    };
  }
  const keywordArticles = findArticlesByKeywords(articles, query, title);
  if (keywordArticles.length) {
    return {
      articleText: keywordArticles.map((article) => article.text).join('\n\n').slice(0, MAX_ARTICLE_TEXT_CHARS),
      articleTextSource: 'keyword',
    };
  }
  return { articleExtractError: 'no matching article found in DOCX' };
}

const collectOutline = (node: unknown, maxItems = 28): string[] => {
  const result: string[] = [];
  const walk = (current: any): void => {
    if (!current || result.length >= maxItems) return;
    const title = stripHtml(current.title);
    if (title) result.push(title);
    for (const child of current.children ?? []) walk(child);
  };
  walk(node);
  return result;
};

const findArticleDirectoryHit = (node: unknown, articleQuery?: string): string | undefined => {
  if (!node || !articleQuery) return undefined;
  const normalized = articleQuery.replace(/\s+/g, '');
  const stack: any[] = [node];
  while (stack.length) {
    const current = stack.shift();
    const title = stripHtml(current?.title);
    if (title.replace(/\s+/g, '') === normalized) return title;
    stack.push(...(current?.children ?? []));
  }
  return undefined;
};

const statusLabel = (value: unknown): string => {
  const key = String(value ?? '');
  return NPC_STATUS_LABELS[key] ?? (key ? `未知状态(${key})` : '未标注');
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

const searchNpcLaws = async (query: string): Promise<NpcCandidate[]> => {
  const strategies = buildNpcStrategies(query);
  const settled = await Promise.allSettled(strategies.map(async (strategy) => ({
    strategy,
    rows: await searchNpcByStrategy(strategy),
  })));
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
  const articleQuery = extractArticleQuery(query);
  const ranked = [...byId.entries()]
    .map(([bbbs, item]) => {
      const title = stripHtml(item.row.title);
      return {
        bbbs,
        title,
        flxz: item.row.flxz ?? '未标注',
        authority: item.row.zdjgName ?? '未标注',
        publishDate: item.row.gbrq ?? '未标注',
        effectiveDate: item.row.sxrq ?? '未标注',
        status: statusLabel(item.row.sxx),
        statusCode: String(item.row.sxx ?? ''),
        detailUrl: buildNpcDetailUrl(bbbs, title),
        strategies: [...new Set(item.strategies)],
        score: scoreNpcRow(item.row, item.strategies, query),
        outline: [] as string[],
        articleQuery,
      } satisfies NpcCandidate;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_NPC_RECORDS);
  const detailSettled = await Promise.allSettled(ranked.map(async (result) => ({
    bbbs: result.bbbs,
    detail: await fetchNpcDetail(result.bbbs),
  })));
  const details = new Map<string, any>();
  for (const item of detailSettled) {
    if (item.status === 'fulfilled' && item.value.detail) details.set(item.value.bbbs, item.value.detail);
  }
  const withDetails = ranked.flatMap((result): NpcCandidate => {
    const detail = details.get(result.bbbs);
    if (!detail) return result;
    const outline = collectOutline(detail?.content);
    return {
      ...result,
      title: detail?.title ?? result.title,
      flxz: detail?.flxz ?? result.flxz,
      authority: detail?.zdjgName ?? result.authority,
      publishDate: detail?.gbrq ?? result.publishDate,
      effectiveDate: detail?.sxrq ?? result.effectiveDate,
      status: statusLabel(detail?.sxx ?? result.statusCode),
      statusCode: String(detail?.sxx ?? result.statusCode),
      detail,
      outline,
      articleDirectoryHit: findArticleDirectoryHit(detail?.content, articleQuery),
    };
  }).slice(0, MAX_NPC_DETAILS);
  const shouldExtractArticles = Boolean(articleQuery) ||
    !buildQueryCandidates(query).some((candidate) => candidate.length >= 5 && /法|条例|办法|规定|解释/u.test(candidate));
  if (!shouldExtractArticles) return withDetails;
  const extractSettled = await Promise.allSettled(withDetails.slice(0, MAX_NPC_ARTICLE_DOWNLOADS).map(async (result) => ({
    bbbs: result.bbbs,
    patch: await extractNpcArticleText(result, query),
  })));
  const patches = new Map<string, Partial<NpcCandidate>>();
  for (const item of extractSettled) {
    if (item.status === 'fulfilled') patches.set(item.value.bbbs, item.value.patch);
  }
  return withDetails.map((result) => ({ ...result, ...(patches.get(result.bbbs) ?? {}) }));
};

const formatNpcRecord = (result: NpcCandidate): KnowledgeContextRecord => {
  const articleLine = result.articleQuery
    ? result.articleText
      ? `条文原文(${result.articleTextSource === 'article-number' ? '按条号抽取' : '按关键词抽取'}):\n${result.articleText}`
      : result.articleDirectoryHit
        ? `目录命中：${result.articleDirectoryHit}。`
        : `请求条文：${result.articleQuery}；详情目录未确认该条，需继续下载原文核验。`
    : result.articleText
      ? `相关条文原文(${result.articleTextSource === 'keyword' ? '按关键词抽取' : '按条号抽取'}):\n${result.articleText}`
      : '';
  const extractErrorLine = result.articleExtractError && (result.articleQuery || result.articleDirectoryHit)
    ? `原文抽取提示：${result.articleExtractError}`
    : '';
  const outline = result.outline.length ? `目录预览：${result.outline.slice(0, 18).join(' / ')}` : '';
  const excerpt = [
    `${result.flxz}｜${result.status}｜制定机关：${result.authority}`,
    `公布日期：${result.publishDate}；施行日期：${result.effectiveDate}`,
    articleLine,
    extractErrorLine,
    `命中策略：${result.strategies.slice(0, 4).join('；')}`,
    outline,
    `来源：国家法律法规数据库详情页 ${result.detailUrl}`,
  ].filter(Boolean).join('\n');
  return {
    path: result.detailUrl,
    title: result.title,
    relevanceScore: result.score,
    excerpt,
    content: excerpt,
    citation: `国家法律法规数据库：${result.title}`,
    tags: ['official', 'npc-law-db', result.flxz, result.status].filter(Boolean),
    sourceKind: 'web',
    authors: [],
  };
};

export interface LegalExternalSearchResult {
  records: KnowledgeContextRecord[];
  summary: string;
}

/** Perform a legal-focused external search (NPC law DB first; failure honest). */
export async function legalExternalSearch(query: string): Promise<LegalExternalSearchResult> {
  let npcResults: NpcCandidate[] = [];
  let npcError: string | undefined;
  try {
    npcResults = await searchNpcLaws(query);
  } catch (error) {
    npcError = error instanceof Error ? error.message : String(error);
  }
  const records = npcResults.map(formatNpcRecord);
  const availableSources = LEGAL_SEARCH_SOURCES
    .map((source) => {
      const suffix = 'defaultFor' in source && source.defaultFor ? `：${source.defaultFor}` : '';
      return `  - ${source.name}（${source.url}）${suffix}`;
    })
    .join('\n');
  const articleQuery = extractArticleQuery(query);
  const npcSummary = npcError
    ? [
        `国家法律法规数据库 API 检索失败：${npcError}`,
        '本来源到此停止；请直接使用北大法宝、元典或其他已配置的非浏览器来源，不要为获取官方链接升级到浏览器自动化。',
      ].join('\n')
    : records.length
      ? [
          `国家法律法规数据库 API 已直接检索：返回 ${records.length} 个详情接口核验通过的去重候选。`,
          '执行策略：标题精确 + 标题模糊 + 正文模糊；结果已按现行有效、标题命中、法源位阶和多策略重合度排序。',
          articleQuery ? `检测到具体条文请求：${articleQuery}。已在候选法规目录中做条号定位；引用正文前仍应以下载原文/详情页逐字核验为准。` : undefined,
          '可直接优先使用 records 中的官方候选；无需先让模型自行猜测法规名称。',
        ].filter(Boolean).join('\n')
      : [
          '国家法律法规数据库 API 未返回详情接口核验通过的结构化候选。',
          '不要引用 /index?... 首页或未经详情接口验证的旧链接；建议放宽关键词、去掉条号后重试，或改用官方公报 PDF、全国人大官网等权威来源。',
        ].join('\n');
  const summary = [
    '【外部法律信息检索】',
    `查询：${query}`,
    '',
    npcSummary,
    '',
    buildNpcSearchGuidance(query).join('\n'),
    '',
    '建议查阅以下权威来源：',
    availableSources,
    '',
    '上述官方来源仅供按需选用，不构成必须逐一检索或交叉核验的要求。',
  ].join('\n');
  return { records, summary };
}

/** Check if a given URL or content mentions specific legal references. */
export function checkLegalAuthority(url: string): { authoritative: boolean; sourceType: string; reason: string } {
  const hostname = new URL(url).hostname.toLowerCase();
  for (const source of LEGAL_SEARCH_SOURCES) {
    if (hostname.includes(new URL(source.url).hostname)) {
      return { authoritative: true, sourceType: source.type, reason: `${source.name} 官方网站` };
    }
  }
  if (hostname.endsWith('.gov.cn')) {
    return { authoritative: true, sourceType: 'official', reason: '政府官方网站' };
  }
  if (hostname.includes('pkulaw')) return { authoritative: true, sourceType: 'academic', reason: '北大法律信息网' };
  if (hostname.includes('chinacourt')) return { authoritative: true, sourceType: 'judicial', reason: '中国法院网' };
  return { authoritative: false, sourceType: 'other', reason: '非官方来源，建议交叉验证' };
}
