/**
 * Query normalization, strategy construction, DOCX XML reader, and article-level extraction for NPC Law DB search.
 */
import { inflateRawSync } from 'node:zlib';

export const NPC_BASE_URL = 'https://flk.npc.gov.cn';
const MAX_ARTICLE_TEXT_CHARS = 4_000;

export const NPC_LAW_DATABASE = {
  name: '国家法律法规数据库',
  url: 'https://flk.npc.gov.cn',
  type: 'official',
  defaultFor: '中国大陆法律、行政法规、地方性法规、司法解释、规章、规范性文件、具体法条原文与时效性核验',
};

export const LEGAL_SEARCH_SOURCES = [
  NPC_LAW_DATABASE,
  { name: '最高人民法院', url: 'https://www.court.gov.cn', type: 'judicial' },
  { name: '中国裁判文书网', url: 'https://wenshu.court.gov.cn', type: 'judicial' },
  { name: '司法部', url: 'https://www.moj.gov.cn', type: 'official' },
  { name: '国家市场监督管理总局', url: 'https://www.samr.gov.cn', type: 'official' },
];

const NPC_STATUS_LABELS: Record<string, string> = { '1': '已废止', '2': '已修改', '3': '现行有效', '4': '尚未生效' };

export const LAW_LEVEL_RANK: Record<string, number> = {
  宪法: 1, 法律: 2, 行政法规: 3, 地方性法规: 4, 司法解释: 5,
  部门规章: 6, 地方政府规章: 7, 监察法规: 8, 法律解释: 9, 决定: 10,
};

export interface NpcStrategy {
  query: string; range: number; type: number; status: string[]; label: string;
}

export interface RegulationArticleExtraction {
  articleText?: string;
  articleTextSource?: 'article-number' | 'keyword';
  articleExtractError?: string;
}

export const buildNpcSearchGuidance = (query: string): string[] => [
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

export const stripHtml = (value?: string): string =>
  (value ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export const statusLabel = (value: unknown): string => {
  const key = String(value ?? '');
  return NPC_STATUS_LABELS[key] ?? (key ? `未知状态(${key})` : '未标注');
};

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

const intToChinese = (value: number): string => {
  if (value <= 0) return String(value);
  if (value < 10) return CHINESE_DIGITS[value] ?? String(value);
  if (value < 20) return `十${value % 10 === 0 ? '' : CHINESE_DIGITS[value % 10]}`;
  if (value < 100) return `${CHINESE_DIGITS[Math.floor(value / 10)]}十${value % 10 === 0 ? '' : CHINESE_DIGITS[value % 10]}`;
  if (value < 1000) {
    const rest = value % 100;
    return rest === 0 ? `${CHINESE_DIGITS[Math.floor(value / 100)]}百` : `${CHINESE_DIGITS[Math.floor(value / 100)]}百${rest < 10 ? '零' : ''}${intToChinese(rest)}`;
  }
  return String(value);
};

const normalizeArticleNumber = (value: string): string => {
  const normalized = value.replace(/\s+/g, '');
  if (normalized.startsWith('第') && normalized.endsWith('条')) return normalized;
  return normalized.endsWith('条') ? `第${normalized.replace(/^第/, '')}` : `第${normalized}条`;
};

const normalizeArticleVariants = (articleQuery: string): Set<string> => {
  const variants = new Set<string>();
  if (!articleQuery) return variants;
  const normalized = articleQuery.replace(/\s+/g, '');
  variants.add(normalized);
  const digitMatch = normalized.match(/^第?(\d+)条$/u);
  if (digitMatch?.[1]) {
    const n = Number(digitMatch[1]);
    if (Number.isFinite(n)) variants.add(`第${intToChinese(n)}条`);
  }
  const chineseMatch = normalized.match(/^第?([零〇一二三四五六七八九十百千万两]+)条$/u);
  if (chineseMatch?.[1]) variants.add(`第${chineseMatch[1].replace(/〇/g, '零').replace(/两/g, '二')}条`);
  return variants;
};

export const extractArticleQuery = (query: string): string | undefined => {
  const match = query.match(/第?\s*([零〇一二三四五六七八九十百千万两\d]+)\s*条/u);
  return match?.[1] ? normalizeArticleNumber(match[1]) : undefined;
};

export const removeArticleQuery = (query: string): string =>
  query.replace(/第?\s*[零〇一二三四五六七八九十百千万两\d]+\s*条/u, ' ').replace(/\s+/g, ' ').trim();

const canonicalLawTitle = (value: string): string => {
  const title = value.replace(/[《》「」“”"'`]/g, '').replace(/^(?:请|帮我|核实|验证|查询|检索|查找|查一下)+/u, '').replace(/\s+/g, '').trim();
  if (!title || title.startsWith('中华人民共和国')) return title;
  return title === '民法典' || /法$/u.test(title) ? `中华人民共和国${title}` : title;
};

const explicitCanonicalLawTitles = (query: string): string[] => {
  const titles: string[] = [];
  for (const match of query.matchAll(/《([^》\n]{2,60})》/g)) {
    const title = canonicalLawTitle(match[1] ?? '');
    if (title && !titles.includes(title)) titles.push(title);
  }
  const linked = query.match(/([\u4e00-\u9fff]{2,40}(?:法典|法|条例|办法|规定|解释))\s*第?\s*[零〇一二三四五六七八九十百千万两\d]+\s*条/u)?.[1];
  if (linked) {
    const title = canonicalLawTitle(linked);
    if (title && !titles.includes(title)) titles.push(title);
  }
  return titles.slice(0, 2);
};

export const buildQueryCandidates = (query: string): string[] => {
  const raw = query.trim();
  const withoutArticle = removeArticleQuery(raw);
  const withoutBookMarks = withoutArticle.replace(/[《》「」“”"'`]/g, ' ').replace(/\s+/g, ' ').trim();
  const cleaned = withoutBookMarks.replace(/(请|帮我|查询|检索|查找|查一下|核验|验证|现行有效|法律依据|法条|法规|条文|原文|依据)/g, ' ').replace(/\s+/g, ' ').trim();
  return [...new Set([...explicitCanonicalLawTitles(raw), withoutArticle, withoutBookMarks, cleaned, raw].map((i) => i.trim()).filter((i) => i.length >= 2))].slice(0, 4);
};

export const buildNpcStrategies = (query: string): NpcStrategy[] => {
  const candidates = buildQueryCandidates(query);
  const status = /废止|失效|修改|修订|历史|沿革|旧法|新旧|尚未生效|未生效|施行前|生效前/u.test(query) ? [] : ['3'];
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

function readWordDocumentXml(buf: Buffer): string {
  let eocd = -1;
  for (let offset = buf.length - 22; offset >= Math.max(0, buf.length - 65557); offset -= 1) {
    if (buf.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i += 1) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10), compressedSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30), commentLen = buf.readUInt16LE(off + 32);
    const localOffset = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    if (name === 'word/document.xml') {
      const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
      const compressed = buf.subarray(dataStart, dataStart + compressedSize);
      const data = method === 0 ? Buffer.from(compressed) : method === 8 ? inflateRawSync(compressed) : null;
      if (!data) throw new Error('unsupported compression');
      return data.toString('utf8');
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('word/document.xml not found');
}

export function extractDocxTextFromBuffer(buffer: ArrayBuffer): string {
  const bytes = Buffer.from(buffer);
  if (bytes.subarray(0, 4).toString('binary') !== 'PK\u0003\u0004') throw new Error('downloaded file is not a DOCX package');
  const xml = readWordDocumentXml(bytes);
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
}

const isArticleLine = (line: string): boolean => /^第[一二三四五六七八九十百千万零〇两\d]+条/u.test(line.trim());

const splitIntoArticles = (text: string): { number: string; text: string }[] => {
  const articles: { number: string; text: string }[] = [];
  let currentNumber = '题注/前言', currentLines: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (isArticleLine(trimmed)) {
      if (currentLines.length) articles.push({ number: currentNumber, text: currentLines.join('\n') });
      currentNumber = trimmed.match(/^(第[一二三四五六七八九十百千万零〇两\d]+条)/u)?.[1] ?? trimmed.slice(0, 20);
      currentLines = [trimmed];
    } else currentLines.push(trimmed);
  }
  if (currentLines.length) articles.push({ number: currentNumber, text: currentLines.join('\n') });
  return articles;
};

const findArticlesByKeywords = (articles: { number: string; text: string }[], query: string, title: string) => {
  const titleTokenSet = new Set(title.replace(/^中华人民共和国/u, '').replace(/法|条例|办法|规定|解释/g, ' ').split(/\s+/).filter(Boolean));
  const cleaned = removeArticleQuery(query).replace(/[《》「」“”"'`]/g, ' ').replace(/(请|帮我|查询|检索|查找|查一下|核验|验证|现行有效|法律依据|法条|法规|条文|原文|依据|中华人民共和国|第|条)/g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = [...new Set(cleaned.split(/\s+/).filter((t) => t.length >= 2))].slice(0, 6).filter((t) => !titleTokenSet.has(t) && !title.includes(t));
  if (!tokens.length) return [];
  return articles
    .map((article) => ({ article, score: tokens.reduce((sum, token) => sum + (article.text.includes(token) ? 1 : 0), 0) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((item) => item.article);
};

export function extractRegulationArticleText(text: string, query: string, title: string, articleQuery?: string): RegulationArticleExtraction {
  const articles = splitIntoArticles(text);
  const variants = normalizeArticleVariants(articleQuery ?? '');
  const numberedArticle = variants.size ? articles.find((a) => variants.has(a.number.replace(/\s+/g, ''))) : undefined;
  if (numberedArticle) return { articleText: numberedArticle.text.slice(0, MAX_ARTICLE_TEXT_CHARS), articleTextSource: 'article-number' };
  const keywordArticles = findArticlesByKeywords(articles, query, title);
  if (keywordArticles.length) return { articleText: keywordArticles.map((a) => a.text).join('\n\n').slice(0, MAX_ARTICLE_TEXT_CHARS), articleTextSource: 'keyword' };
  return { articleExtractError: 'no matching article found in DOCX' };
}

export const collectOutline = (node: unknown, maxItems = 28): string[] => {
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

export const findArticleDirectoryHit = (node: unknown, articleQuery?: string): string | undefined => {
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
