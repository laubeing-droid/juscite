/**
 * Citation Verifier - 论文引文核验器 (port of the original citation-verifier.js).
 * Cross-references every [N] citation marker in a draft against KB documents to
 * detect fabricated or misattributed citations. Pure and stateless.
 *
 * Parked asset (2026-11-24 #120 knowledge-base retirement): the
 * knowledge_citation_verify MCP tool retired with the knowledge base (it
 * gathered its corpus from /v1/knowledge/*); this engine has zero runtime
 * imports and is kept compile-clean + regression-gated by
 * probes/probe-b7-07-citation-f70.mjs (批7-07 F70 salvage). Rebuild home for
 * citation verification = #106 引文核验 against 法源.
 */

const CITATION_RE = /\[(\d+(?:\s*[-,]\s*\d+)*)\]/g;

export interface CitationLocation {
  rawText: string;
  line: number;
  column: number;
  context: string;
}

export function extractCitations(draft: string): CitationLocation[] {
  const locations: CitationLocation[] = [];
  const lines = draft.split('\n');
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx] ?? '';
    let match: RegExpExecArray | null;
    while ((match = CITATION_RE.exec(line)) !== null) {
      const col = match.index;
      const contextStart = Math.max(0, col - 50);
      const contextEnd = Math.min(line.length, col + match[0].length + 50);
      const context =
        (contextStart > 0 ? '...' : '') +
        line.slice(contextStart, contextEnd) +
        (contextEnd < line.length ? '...' : '');
      locations.push({ rawText: match[0]!, line: lineIdx + 1, column: col, context });
    }
  }
  return locations;
}

export function parseCitationIndices(rawText: string): number[] {
  const inner = rawText.replace(/[[\]]/g, '').trim();
  if (!inner) return [];
  const parts = inner.split(/[,，]/).map((p) => p.trim()).filter(Boolean);
  const indices = new Set<number>();
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-—]\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = Number.parseInt(rangeMatch[2]!, 10);
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) indices.add(i);
    } else {
      const num = Number.parseInt(part, 10);
      if (!Number.isNaN(num)) indices.add(num);
    }
  }
  return [...indices].sort((a, b) => a - b);
}

export interface ReferenceEntry {
  index: number;
  text: string;
  line: number;
}

export function extractReferenceEntries(draft: string): ReferenceEntry[] {
  const lines = draft.split('\n');
  const headingIndex = bibliographyHeadingIndex(lines);
  const start = headingIndex >= 0 ? headingIndex + 1 : 0;
  const entries: ReferenceEntry[] = [];
  for (let lineIndex = start; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? '';
    const match = /^\s*(?:\[(\d+)\]|(\d+)[.、])\s+(.{2,})\s*$/.exec(line);
    if (!match) continue;
    const index = Number.parseInt(match[1] ?? match[2] ?? '', 10);
    const text = (match[3] ?? '').trim();
    if (Number.isFinite(index) && index > 0 && text) entries.push({ index, text, line: lineIndex + 1 });
  }
  return entries;
}

export function citationReferenceSearchQueries(referenceText: string): string[] {
  const cleaned = referenceText.trim();
  if (!cleaned) return [];
  const withoutAuthors = cleaned.replace(/^.{1,120}?[.．]\s*/, '');
  const title = withoutAuthors
    .split(/\[[A-Z][^\]]*\]/i)[0]
    ?.replace(/[（(](?:期刊|出版|卷期|页码)[^）)]*(?:待核|待查)[^）)]*[）)]/g, '')
    .replace(/[.。]\s*$/, '')
    .trim();
  return [...new Set([title, cleaned].filter((value): value is string => Boolean(value)))];
}

function normalizeTitle(title: string): string {
  return title
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function bigramSimilarity(a: string, b: string): number {
  const normA = normalizeTitle(a);
  const normB = normalizeTitle(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  const bigramsA = new Set<string>();
  const bigramsB = new Set<string>();
  for (let i = 0; i < normA.length - 1; i++) bigramsA.add(normA.slice(i, i + 2));
  for (let i = 0; i < normB.length - 1; i++) bigramsB.add(normB.slice(i, i + 2));
  let intersection = 0;
  for (const bigram of bigramsA) if (bigramsB.has(bigram)) intersection++;
  const union = bigramsA.size + bigramsB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export interface VerifyDocument {
  title: string;
  relativePath: string;
  keywords?: string[];
}

export interface VerifyChunk {
  title: string;
  relativePath: string;
}

interface DocumentMatch {
  title: string;
  relativePath: string;
  score: number;
}

function matchCitationToDocument(
  citationText: string,
  documents: VerifyDocument[],
  chunks: VerifyChunk[],
): DocumentMatch | undefined {
  const cleanRef = citationText.replace(/^\s*(?:\[\d+(?:\s*[-,]\s*\d+)*\]|\d+[.、])\s*/, '').trim();
  if (!cleanRef) return undefined;
  const focusedReference = citationReferenceSearchQueries(cleanRef)[0] ?? cleanRef;
  const normalizedReference = normalizeTitle(focusedReference);
  for (const doc of documents) {
    const normalizedDocumentTitle = normalizeTitle(doc.title);
    if (
      normalizedDocumentTitle.length >= 2 &&
      (normalizedReference.includes(normalizedDocumentTitle) ||
        (normalizedReference.length >= 4 && normalizedDocumentTitle.includes(normalizedReference)))
    ) {
      return { title: doc.title, relativePath: doc.relativePath, score: 0.95 };
    }
    const sim = bigramSimilarity(focusedReference, doc.title);
    if (sim >= 0.85) return { title: doc.title, relativePath: doc.relativePath, score: sim };
  }
  for (const chunk of chunks) {
    const sim = bigramSimilarity(cleanRef, chunk.title);
    if (sim >= 0.85) return { title: chunk.title, relativePath: chunk.relativePath, score: sim };
  }
  const keywords = focusedReference.split(/\s+/).filter((k) => k.length >= 2);
  if (keywords.length > 0) {
    for (const doc of documents) {
      const docKeywords = (doc.keywords ?? []).join(' ');
      const matchCount = keywords.filter((kw) => docKeywords.toLocaleLowerCase().includes(kw.toLocaleLowerCase())).length;
      if (matchCount >= Math.min(2, keywords.length)) {
        return { title: doc.title, relativePath: doc.relativePath, score: 0.5 };
      }
    }
  }
  return undefined;
}

export type VerifyStatus = 'verified' | 'not_found_in_kb' | 'content_mismatch';

export interface VerifyResult {
  rawText: string;
  indices: number[];
  location: CitationLocation;
  status: VerifyStatus;
  details: string;
  matchedDocument?: DocumentMatch;
}

export function verifyCitation(
  citationText: string,
  documents: VerifyDocument[],
  chunks: VerifyChunk[],
  referenceText?: string,
): VerifyResult {
  const indices = parseCitationIndices(citationText);
  const candidateText = referenceText?.trim() || citationText;
  const matched = matchCitationToDocument(candidateText, documents, chunks);
  if (!matched) {
    return {
      rawText: citationText,
      indices,
      location: { rawText: citationText, line: 0, column: 0, context: '' },
      status: 'not_found_in_kb',
      details: `引用 "${citationText}" 在知识库中未找到匹配的文档。可能是幻觉引用。建议删除或替换为知识库中可验证的来源。`,
    };
  }
  if (matched.score < 0.7) {
    return {
      rawText: citationText,
      indices,
      location: { rawText: citationText, line: 0, column: 0, context: '' },
      status: 'content_mismatch',
      matchedDocument: matched,
      details: `引用 "${citationText}" 可能不精确匹配知识库中的 "${matched.title}"（相似度 ${(matched.score * 100).toFixed(0)}%）。请核对引用内容是否与源文件一致。`,
    };
  }
  return {
    rawText: citationText,
    indices,
    location: { rawText: citationText, line: 0, column: 0, context: '' },
    status: 'verified',
    matchedDocument: matched,
    details: `已在知识库中验证：${matched.title}，路径：${matched.relativePath}。`,
  };
}

export interface CitationCheck {
  rawText: string;
  indices: number[];
  location: CitationLocation;
  status: VerifyStatus;
  matchedDocument?: DocumentMatch;
  details: string;
}

export interface VerificationSummary {
  totalCitations: number;
  verified: number;
  notFound: number;
  contentMismatch: number;
  suspicious: number;
}

export interface PaperVerificationResult {
  documentStats: VerificationSummary;
  checks: CitationCheck[];
  recommendations: string[];
}

export function verifyPaperCitations(
  draft: string,
  kbIndex: { documents: VerifyDocument[]; chunks: VerifyChunk[] },
): PaperVerificationResult {
  const referenceEntries = extractReferenceEntries(draft);
  const references = new Map(referenceEntries.map((entry) => [entry.index, entry.text]));
  const bibliographyLine = bibliographyStartLine(draft);
  const locations = extractCitations(draft).filter((location) => bibliographyLine === 0 || location.line < bibliographyLine);
  const seen = new Set<string>();
  const checks: CitationCheck[] = [];
  for (const loc of locations) {
    if (seen.has(loc.rawText)) continue;
    seen.add(loc.rawText);
    const indices = parseCitationIndices(loc.rawText);
    const perReference = indices.map((index) => {
      const referenceText = references.get(index);
      if (!referenceText) {
        return { index, status: 'not_found_in_kb' as const, details: `参考文献列表中缺少 [${index}] 对应条目。`, matchedDocument: undefined };
      }
      const verified = verifyCitation(loc.rawText, kbIndex.documents, kbIndex.chunks, referenceText);
      return { index, status: verified.status, details: verified.details, matchedDocument: verified.matchedDocument };
    });
    const failed = perReference.find((entry) => entry.status === 'not_found_in_kb')
      ?? perReference.find((entry) => entry.status === 'content_mismatch');
    const matchedEntry = perReference.find((entry) => entry.matchedDocument);
    checks.push({
      rawText: loc.rawText,
      indices,
      location: loc,
      status: (failed?.status ?? 'verified') as VerifyStatus,
      ...(matchedEntry?.matchedDocument ? { matchedDocument: matchedEntry.matchedDocument } : {}),
      details:
        perReference.length > 0
          ? perReference.map((entry) => `[${entry.index}] ${entry.details}`).join(' ')
          : `引用 "${loc.rawText}" 不包含可识别的序号。`,
    });
  }
  const totalCitations = checks.length;
  let verified = 0;
  let notFound = 0;
  let contentMismatch = 0;
  let suspicious = 0;
  for (const check of checks) {
    switch (check.status) {
      case 'verified': verified++; break;
      case 'not_found_in_kb': notFound++; break;
      case 'content_mismatch': contentMismatch++; break;
      default: suspicious++; break;
    }
  }
  const recommendations: string[] = [];
  if (notFound > 0) recommendations.push(`发现 ${notFound} 条引用在知识库中无对应源文件。请删除或替换为可验证的来源。`);
  if (contentMismatch > 0) recommendations.push(`发现 ${contentMismatch} 条引用可能张冠李戴。请核对每条引用的实际内容与源文件是否一致。`);
  if (verified > 0) recommendations.push(`${verified} 条引用已通过知识库验证。`);
  if (recommendations.length === 0) recommendations.push('论文中没有发现需要核验的引用标记。');
  return {
    documentStats: { totalCitations, verified, notFound, contentMismatch, suspicious },
    checks,
    recommendations,
  };
}

function bibliographyHeadingIndex(lines: string[]): number {
  return lines.findIndex((line) => /^\s*(?:#{1,6}\s*)?(?:参考文献|引用文献|主要参考资料)\s*[：:]?\s*$/.test(line));
}

function bibliographyStartLine(draft: string): number {
  const index = bibliographyHeadingIndex(draft.split('\n'));
  return index >= 0 ? index + 1 : 0;
}

// ---------------------------------------------------------------------------
// 批7-07（issue #25）· 法条引证核验面（zcode F70 citation_verifier.py 607 行
// 语义移植，juscite-zcode 检出 implementation/python/citation_verifier.py；
// salvage-zcode.md 漏项 ④/捞回 A 组第 7 项，业主 2026-11-21 圈定「捞+对照取
// 强」）。落点=既有 citation-verifier 模块内合并升级（票面落点列强制），与上
// 述 KB 文档 [N] 标记核验面同模块并存——两面对象不同（学术论文引文 vs 法条
// 引证），非双轨；citation-engine.ts 的 GB/T 7714 著录面 F70 无对应能力，零
// 改动。零新增路由/工具（消费接线属后续票，#22/#23/#24 先例同款记账）。
//
// 照抄逻辑不搬文件；确定性解析（正则+状态机，工作区红线 1：严禁模型猜测）。
//
// 败方面退役/降兜底记账（票面 DoD；逐条对照见探针 defect-probe-map §七批7-07 行）：
//   1) zcode split_articles md 载体状态机（frontmatter/`- **第N条**` 行格式）
//      不照搬——主仓唯一事实源=lccc 镜像四 CSV（law-library.ts 头注红线），
//      条文正文消费链=legal_contents.csv 行（DE_02002 文本以「第N条」token 起
//      条，2026-11-21 真镜像 PIPL 181 行实测）。同语义（条号 token 开新条、续
//      行归并、不认识不猜）以 CSV 行组条状态机重写接入=groupStatuteArticleRows。
//   2) zcode lccc_consumer 冻结面（find_by_title/read_markdown_text）不搬——
//      主仓数据面=镜像 CSV 流式读；host 接口由调用方注入（本模块保持纯函数，
//      与文件头「Pure and stateless」契约一致）。
//   3) F64 付费/web 降级链缺口对象（degradation.paid/web gap）降兜底——主仓
//      形态=lccc 唯一镜像本地段（law-library.ts 批5-01 具名不搬同口径），虚构
//      状态携带 local_only 链声明，不判全局不存在。
//   4) zcode legal_entry citation.* 冻结方法组分发器不搬（legal_entry 总装配
//      =旧仓废弃面）；citation.verify 的「恰一条」入参闸属方法层，主仓出口面
//      =解析/核验函数各司其职，由调用方约束。
// ---------------------------------------------------------------------------

/** SXX 效力码闭集→状态标签（lccc_consumer 冻结面 EFFECT_CODES 5 值；与
 * law-library.ts EFFECT_CODES 同源，此处仅作 gate.status_label 的结构投影，
 * 不做第二次赋义）。 */
export type StatuteGateLike = {
  decision: 'ALLOWED' | 'BLOCKED' | 'UNKNOWN';
  code: string;
  status_label: string | null;
  replacement?: unknown;
  replacement_reason?: string;
  reasons?: readonly string[];
};

/** 镜像 documents 行投影（law-library documents CSV 同字段名）。 */
export interface StatuteDocRow {
  WJBS: string;
  BT: string;
  SXX?: string;
  DE_01018?: string;
  SXRQ?: string;
  SHXRQ?: string;
}

/** 法条引证七状态+fail-closed 未知（F70 状态词汇 1:1）。 */
export const STATUTE_STATUS_CURRENT = '现行';
export const STATUTE_STATUS_AMENDED = '已修订';
export const STATUTE_STATUS_ABOLISHED = '已废止';
export const STATUTE_STATUS_SUPERSEDED = '替代';
export const STATUTE_STATUS_FABRICATED = '虚构';
export const STATUTE_STATUS_EXPIRED = '失效';
export const STATUTE_STATUS_MISCITED = '误引';
export const STATUTE_STATUS_UNKNOWN = '未知';
export type StatuteStatus =
  | typeof STATUTE_STATUS_CURRENT | typeof STATUTE_STATUS_AMENDED
  | typeof STATUTE_STATUS_ABOLISHED | typeof STATUTE_STATUS_SUPERSEDED
  | typeof STATUTE_STATUS_FABRICATED | typeof STATUTE_STATUS_EXPIRED
  | typeof STATUTE_STATUS_MISCITED | typeof STATUTE_STATUS_UNKNOWN;

/** 绝不能标全核的三态（F70 记账纪律：虚构/失效/误引不能标全核）。 */
export const STATUTE_NEVER_FULLY_VERIFIED: readonly StatuteStatus[] = [
  STATUTE_STATUS_FABRICATED, STATUTE_STATUS_EXPIRED, STATUTE_STATUS_MISCITED,
];

/** 具名核验错误（F70 NotConnected 具名码同纪律；调用方翻译出口形态）。 */
export class StatuteCitationError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'StatuteCitationError';
  }
}

const DATE8_RE_STATUTE = /^\d{8}$/;
const LOCAL_FACE_NAME = 'lccc 唯一镜像（documents CSV BT 精确对表）';
const LOCAL_ONLY_DEGRADATION = {
  chain: 'local_only',
  reason: '主仓形态=lccc 唯一镜像本地段：本地未命中≠全局不存在；无付费/web 段可声明（law-library.ts 批5-01 具名不搬同口径），不据此自采、不编造',
} as const;

// -- 中文法定数字→整数（确定性状态机；不认识返回 null 不猜） ----------------

const CN_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

export function parseCnNumeral(text: string): number | null {
  if (!text) return null;
  let total = 0; // 已结算的高段
  let current = 0; // 当前段累积
  let sawDigit = false;
  for (const ch of text) {
    if (ch in CN_DIGITS) {
      current = current * 10 + CN_DIGITS[ch]!;
      sawDigit = true;
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch]!;
      if (!sawDigit || current === 0) current = 1; // 「十」「百」起首＝隐式一（十五条/百条）
      total += current * unit;
      current = 0;
      sawDigit = false;
    } else {
      return null;
    }
  }
  return total + current;
}

const STATUTE_NUMERAL = '[零一二三四五六七八九十百千]+';
const ARTICLE_RE = new RegExp(`第(${STATUTE_NUMERAL})条(?:之(${STATUTE_NUMERAL}))?`, 'g');
const SUBREF_RE = /第(?:[一二三四五六七八九十百千零]+|[0-9]+)[款项]/y;
const TITLE_RE = /《([^《》\n]{1,120})》/g;
const SENTENCE_END = new Set(['。', '；', '\n', '\r']);
const QUOTE_OPEN: Record<string, string> = { '\u201c': '\u201d', '「': '」', '"': '"' };

/** 确定性装饰剥离（F70 _strip_decorations 同款）：仅删承载层装饰字符，不改动
 * 任何标点与文字（不做模糊规范化）。 */
export function stripCitationDecorations(text: string): string {
  let out = '';
  for (const ch of text) {
    if (ch === '*' || ch === '-' || ch === ' ' || ch === '\u3000' || ch === '\t' || ch === '>') continue;
    out += ch;
  }
  return out;
}

export interface StatuteArticleRow {
  code: string;
  text: string;
}

/** contents CSV 行→{条文键: 条文文本} 状态机组条（F70 split_articles 同语义、
 * CSV 行载体重写接入）：条文起点=行文本（trim 后）以「第N条(之X)」token 起始；
 * 其余行归并进当前条文；尚无当前条文的行不猜归属、丢弃。条文键=<阿拉伯数字>
 * 或「之X」后缀（split_articles 键形态一致）。组条失败返回空 Map（不猜）。 */
export function groupStatuteArticleRows(rows: readonly StatuteArticleRow[]): Map<string, string> {
  const articleStart = new RegExp(`^(?:第(${STATUTE_NUMERAL})条)(?:之(${STATUTE_NUMERAL}))?`);
  const articles = new Map<string, string>();
  let currentKey: string | null = null;
  const chunks: string[] = [];
  for (const row of rows) {
    const stripped = row.text.trim();
    const match = stripped ? articleStart.exec(stripped) : null;
    if (match) {
      const num = parseCnNumeral(match[1]!);
      if (num === null) continue; // 不认识的数字形态：跳过该行，不猜
      if (currentKey !== null) articles.set(currentKey, chunks.join('\n'));
      currentKey = String(num) + (match[2] ? `之${match[2]}` : '');
      chunks.length = 0;
      chunks.push(row.text);
    } else if (currentKey !== null) {
      chunks.push(row.text);
    }
  }
  if (currentKey !== null) articles.set(currentKey, chunks.join('\n'));
  return articles;
}

export interface StatuteCitation {
  span: [number, number];
  citationText: string;
  title: string;
  articleRef: string | null;
  articleNumber: number | null;
  articleSub: string | null;
  subrefs: string;
  quote: string | null;
}

/** 从书名号结尾向后扫引用段（状态机，引号感知；F70 _scan_citation_segment
 * 1:1）：段界=首个「不在引号内」的句号/分号/换行，或下一个书名号《，或文末；
 * quote=段内第一段成对引号文本（引号内的句号不算句界）。引号未闭合=引文不
 * 完整，quote=null 不猜。 */
function scanCitationSegment(text: string, start: number): { end: number; quote: string | null } {
  let inQuote: string | null = null;
  let quote: string | null = null;
  let quoteStart = -1;
  let i = start;
  const length = text.length;
  while (i < length) {
    const ch = text[i]!;
    if (inQuote !== null) {
      if (ch === inQuote) {
        if (quote === null) quote = text.slice(quoteStart + 1, i);
        inQuote = null;
      }
    } else if (ch in QUOTE_OPEN) {
      inQuote = QUOTE_OPEN[ch]!;
      if (quoteStart < 0) quoteStart = i;
    } else if (SENTENCE_END.has(ch) || ch === '《') {
      return { end: i, quote };
    }
    i += 1;
  }
  return { end: length, quote };
}

/** 全文确定性法条引用抽取（F70 parse_citations 1:1；正则+状态机零模型）：
 * 《标题》+第N条(之X)+款项跟随各自成条；无条文的书名号引用也成条（条文号
 * null，核验停在标题级）；引文归属段内首个条文；同段多条文后续条文不带引文。 */
export function parseStatuteCitations(text: string): StatuteCitation[] {
  if (typeof text !== 'string' || !text) return [];
  const results: StatuteCitation[] = [];
  TITLE_RE.lastIndex = 0;
  let titleMatch: RegExpExecArray | null;
  while ((titleMatch = TITLE_RE.exec(text)) !== null) {
    const title = titleMatch[1]!;
    const { end: segEnd, quote } = scanCitationSegment(text, titleMatch.index + titleMatch[0].length);
    const tail = text.slice(titleMatch.index + titleMatch[0].length, segEnd);
    const articleMatches = [...tail.matchAll(ARTICLE_RE)];
    if (articleMatches.length === 0) {
      results.push({
        span: [titleMatch.index, titleMatch.index + titleMatch[0].length],
        citationText: titleMatch[0],
        title,
        articleRef: null, articleNumber: null, articleSub: null, subrefs: '', quote,
      });
      continue;
    }
    let cursor = 0;
    const titleEnd = titleMatch.index + titleMatch[0].length;
    for (const art of articleMatches) {
      const num = parseCnNumeral(art[1]!);
      if (num === null) continue;
      // 款/项跟随（紧邻条文之后，连续吞并；sticky 失配会把 lastIndex 归零，
      // 故以局部 probeTail 记段内终点——坐标全部相对 tail，与 F70 一致）
      let subrefText = '';
      let probeTail = art.index + art[0].length;
      SUBREF_RE.lastIndex = probeTail;
      for (;;) {
        const sub = SUBREF_RE.exec(tail);
        if (!sub) break;
        subrefText += sub[0];
        probeTail = SUBREF_RE.lastIndex;
      }
      results.push({
        span: [titleMatch.index, titleEnd + probeTail],
        citationText: titleMatch[0] + tail.slice(art.index, probeTail),
        title,
        articleRef: art[0],
        articleNumber: num,
        articleSub: art[2] ?? null,
        subrefs: subrefText,
        quote: cursor === 0 ? quote : null,
      });
      cursor += 1;
    }
  }
  results.sort((a, b) => a.span[0] - b.span[0]);
  return results;
}

// -- 版本定版（F70 _resolve_version 1:1；fail-closed 不猜版本） --------------

export interface StatuteVersionResolution {
  rows: readonly StatuteDocRow[];
  chosen: string | null;
  gate: StatuteGateLike | null;
  ambiguous: boolean;
  gates?: Record<string, StatuteGateLike>;
}

export function resolveStatuteVersion(
  rows: readonly StatuteDocRow[],
  asOf: string,
  gateOf: (row: StatuteDocRow) => StatuteGateLike,
): StatuteVersionResolution {
  if (rows.length === 0) return { rows: [], chosen: null, gate: null, ambiguous: false };
  if (rows.length === 1) {
    // 单版本标题无可言歧义：唯一行即所引版本（时点判定交引证闸）
    const chosenWjbs = rows[0]!.WJBS;
    return { rows, chosen: chosenWjbs, gate: gateOf(rows[0]!), ambiguous: false };
  }
  const gates: Record<string, StatuteGateLike> = {};
  for (const row of rows) gates[row.WJBS] = gateOf(row);
  const allowed = Object.keys(gates).filter((w) => gates[w]!.decision === 'ALLOWED');
  let chosenWjbs: string | null = null;
  let ambiguous = false;
  if (allowed.length === 1) {
    chosenWjbs = allowed[0]!;
  } else if (allowed.length > 1) {
    ambiguous = true;
  } else {
    const eligible = rows.filter((r) => r.SXRQ && r.SXRQ <= asOf);
    if (eligible.length === 0) {
      ambiguous = true;
    } else {
      const latest = eligible.reduce((acc, r) => (r.SXRQ! > acc ? r.SXRQ! : acc), '');
      const tied = eligible.filter((r) => r.SXRQ === latest);
      if (tied.length !== 1) ambiguous = true;
      else chosenWjbs = tied[0]!.WJBS;
    }
  }
  if (chosenWjbs === null) return { rows, chosen: null, gate: null, ambiguous, gates };
  return { rows, chosen: chosenWjbs, gate: gates[chosenWjbs]!, ambiguous, gates };
}

/** 同名更新版本在库（F70 _newer_same_title_exists 1:1：同标题行中存在 SXRQ
 * 更晚者）。 */
export function newerSameTitleExists(rows: readonly StatuteDocRow[], chosenWjbs: string): boolean {
  const chosen = rows.find((r) => r.WJBS === chosenWjbs);
  if (!chosen || !chosen.SXRQ) return false;
  return rows.some((r) => r.WJBS !== chosenWjbs && r.SXRQ && r.SXRQ > chosen.SXRQ!);
}

/** 引证闸→八状态映射（F70 _status_from_gate 1:1）。 */
export function statuteStatusFromGate(gate: StatuteGateLike, newerExists: boolean): StatuteStatus {
  if (gate.decision === 'ALLOWED') return STATUTE_STATUS_CURRENT;
  const code = gate.code ?? '';
  const label = gate.status_label;
  if (code === 'ABOLISHED_NOT_CITABLE') return newerExists ? STATUTE_STATUS_SUPERSEDED : STATUTE_STATUS_ABOLISHED;
  if (code === 'SUPERSEDED_NOT_CITABLE') {
    if (newerExists) return STATUTE_STATUS_SUPERSEDED;
    if (label === '已修改') return STATUTE_STATUS_AMENDED;
    return STATUTE_STATUS_EXPIRED; // 已失效（状态标签闭集其余）
  }
  // NOT_YET_IN_FORCE / UNKNOWN 各分支：fail-closed 未知，不签任何现行
  return STATUTE_STATUS_UNKNOWN;
}

// -- 单条核验＋全文逐条范围记账（F70 verify_citation/verify_document 1:1） ---

export interface StatuteSupport {
  articleLocated: boolean;
  articleText: string | null;
  quoteInArticle: boolean | null;
  quoteInDocument: boolean | null;
  textCarrier: string | null;
  documentTextPresent?: boolean;
}

export interface StatuteCitationRecord {
  citationText: string | null;
  title: string;
  articleRef: string | null;
  articleNumber: number | null;
  quote: string | null;
  identifier: string | null;
  status: StatuteStatus;
  decision: string | null;
  code: string | null;
  reasons: string[];
  scope: string[];
  verifiedScoped: boolean;
  support: StatuteSupport | null;
  replacement: unknown;
  replacementReason: string;
  degradation: { chain: string; reason: string } | null;
}

export interface StatuteCitationInput {
  citationText: string;
  title: string;
  articleNumber: number | null;
  articleSub?: string | null;
  quote?: string | null;
  asOf: string | null;
}

/** 镜像消费面（调用方注入；主仓真实现=镜像 CSV 流式读，探针/后续消费方同款）。
 * 真实取文失败/载体缺失由实现方如实回空（不猜正文）。 */
export interface StatuteMirrorHost {
  /** 标题→同名全部版本行（精确对表；无模糊/别名猜测）。 */
  findRowsByExactTitle(title: string): Promise<StatuteDocRow[]>;
  /** 行→引证闸（主仓真实现=law-library citationGateFromRow，同源转写件）。 */
  gateOf(row: StatuteDocRow, asOf: string): StatuteGateLike;
  /** 文档条文行（全文，限量由实现方自定但须足量；空数组=无载体）。 */
  readArticleRows(wjbs: string): Promise<StatuteArticleRow[]>;
}

function requireAsOfStatute(asOf: unknown): string {
  if (asOf === null || asOf === undefined) throw new StatuteCitationError('citation_as_of_required_fail_closed');
  if (typeof asOf !== 'string' || !DATE8_RE_STATUTE.test(asOf)) throw new StatuteCitationError('citation_as_of_must_be_yyyymmdd');
  return asOf;
}

/** 单条引用核验（F70 17 卡全步骤语义；逐条范围记账记录）。 */
export async function verifyStatuteCitation(parsed: StatuteCitationInput, host: StatuteMirrorHost): Promise<StatuteCitationRecord> {
  const asOf = requireAsOfStatute(parsed.asOf);
  const title = parsed.title;
  if (typeof title !== 'string' || !title) throw new StatuteCitationError('citation_title_required');

  const record: StatuteCitationRecord = {
    citationText: parsed.citationText,
    title,
    articleRef: null,
    articleNumber: parsed.articleNumber,
    quote: parsed.quote ?? null,
    identifier: null,
    status: STATUTE_STATUS_UNKNOWN,
    decision: null,
    code: null,
    reasons: [],
    scope: [],
    verifiedScoped: false,
    support: null,
    replacement: null,
    replacementReason: '',
    degradation: null,
  };

  const rows = await host.findRowsByExactTitle(title);
  if (rows.length === 0) {
    // 本地面未命中：虚构（本地段）；缺口具名声明，不判全局
    record.status = STATUTE_STATUS_FABRICATED;
    record.code = 'LOCAL_FACE_TITLE_MISS';
    record.reasons = [
      `本地面标题精确匹配未命中（${LOCAL_FACE_NAME}）`,
      LOCAL_ONLY_DEGRADATION.reason,
    ];
    record.degradation = { ...LOCAL_ONLY_DEGRADATION };
    record.scope = ['title_lookup:local_exact_miss'];
    record.verifiedScoped = false;
    return record;
  }

  const resolution = resolveStatuteVersion(rows, asOf, (row) => host.gateOf(row, asOf));
  if (resolution.ambiguous) {
    record.code = 'VERSION_UNRESOLVED_FAIL_CLOSED';
    record.reasons = ['多版本且无可引版本/施行时点不可定——不猜版本'];
    record.scope = ['title_lookup:hit', 'version_resolution:ambiguous'];
    record.verifiedScoped = false;
    return record;
  }

  const wjbs = resolution.chosen!;
  const gate = resolution.gate!;
  record.identifier = wjbs;
  record.decision = gate.decision;
  record.code = gate.code;
  record.reasons = [...(gate.reasons ?? [])];
  record.replacement = gate.replacement ?? null;
  record.replacementReason = gate.replacement_reason ?? '';

  const newer = newerSameTitleExists(resolution.rows, wjbs);
  let status = statuteStatusFromGate(gate, newer);

  // 真实取文定位＋支持核验＋引用回读（F70 _support_check 载体改 CSV 行）。
  const support: StatuteSupport = {
    articleLocated: false,
    articleText: null,
    quoteInArticle: null,
    quoteInDocument: null,
    textCarrier: null,
  };
  {
    const articleRows = await host.readArticleRows(wjbs);
    if (articleRows.length > 0) {
      support.textCarrier = 'legal_contents.csv';
      const articles = groupStatuteArticleRows(articleRows);
      if (parsed.articleNumber === null) {
        // 无条文引用：文档级载体在位即回读，定位停在标题级
        support.documentTextPresent = true;
      } else {
        const key = String(parsed.articleNumber) + (parsed.articleSub ? `之${parsed.articleSub}` : '');
        const articleText = articles.get(key);
        if (articleText === undefined) {
          support.quoteInDocument = null;
        } else {
          support.articleLocated = true;
          support.articleText = articleText.trim();
          if (parsed.quote) {
            const normalizedArticle = stripCitationDecorations(support.articleText);
            const normalizedQuote = stripCitationDecorations(parsed.quote);
            support.quoteInArticle = normalizedArticle.includes(normalizedQuote);
            support.quoteInDocument = stripCitationDecorations(articleRows.map((r) => r.text).join('\n')).includes(normalizedQuote);
          }
        }
      }
    }
  }

  // 支持核验只在可引（现行）版本上判定误引；其余状态如实记定位事实
  if (status === STATUTE_STATUS_CURRENT) {
    const scope = ['title_lookup:hit', 'version:resolved', `effect:${gate.code}`];
    if (parsed.articleNumber !== null) {
      if (!support.articleLocated) {
        status = STATUTE_STATUS_MISCITED;
        record.code = 'ARTICLE_NOT_IN_REAL_TEXT';
        record.reasons.push('真实取文定位失败：正文无此条文号（或无载体）——引用条文不存在于真实文本，判误引');
      } else if (parsed.quote) {
        if (support.quoteInArticle === true) {
          scope.push('quote:supported_in_located_article');
        } else {
          status = STATUTE_STATUS_MISCITED;
          record.code = support.quoteInDocument === true ? 'QUOTE_MISATTRIBUTED' : 'QUOTE_NOT_IN_REAL_TEXT';
          record.reasons.push(
            '引文不在所引条文真实正文中'
            + (support.quoteInDocument === true ? '（存在于文中他处=张冠李戴）' : '（全文亦无=伪引文）'),
          );
        }
      }
    }
    record.scope = scope;
  } else {
    record.scope = ['title_lookup:hit', 'version:resolved', `effect:${gate.code}`, 'support_check:not_applicable_non_citable'];
  }

  record.status = status;
  record.support = support;
  record.verifiedScoped = (
    status === STATUTE_STATUS_CURRENT
    && (parsed.articleNumber === null || support.articleLocated)
    && (!parsed.quote || support.quoteInArticle === true)
  );
  return record;
}

export interface StatuteDocumentSummary {
  total: number;
  byStatus: Partial<Record<StatuteStatus, number>>;
  notFullyVerifiableStatuses: readonly StatuteStatus[];
  accounting: 'per_citation_scoped';
  note: string;
  localFace: string;
  sourceStrategy: 'local_only';
}

export interface StatuteDocumentResult {
  citations: (StatuteCitationRecord & { index: number; span: [number, number] })[];
  summary: StatuteDocumentSummary;
}

/** 全文所有引用逐条范围记账（F70 verify_document 1:1）。无文档级 PASS 笼统
 * 结论：summary 只做计数与缺口声明，不产「全文通过/全文核验」语义字段。 */
export async function verifyStatuteDocument(text: string, asOf: string | null, host: StatuteMirrorHost): Promise<StatuteDocumentResult> {
  if (typeof text !== 'string' || !text) throw new StatuteCitationError('citation_document_text_required');
  const checkedAsOf = requireAsOfStatute(asOf);
  const parsedItems = parseStatuteCitations(text);
  const citations: (StatuteCitationRecord & { index: number; span: [number, number] })[] = [];
  for (let index = 0; index < parsedItems.length; index++) {
    const parsed = parsedItems[index]!;
    const record = await verifyStatuteCitation(
      {
        citationText: parsed.citationText,
        title: parsed.title,
        articleNumber: parsed.articleNumber,
        articleSub: parsed.articleSub,
        quote: parsed.quote,
        asOf: checkedAsOf,
      },
      host,
    );
    citations.push({ ...record, index, span: parsed.span });
  }
  const byStatus: Partial<Record<StatuteStatus, number>> = {};
  for (const record of citations) byStatus[record.status] = (byStatus[record.status] ?? 0) + 1;
  const summary: StatuteDocumentSummary = {
    total: citations.length,
    byStatus,
    notFullyVerifiableStatuses: STATUTE_NEVER_FULLY_VERIFIED,
    accounting: 'per_citation_scoped',
    note: '逐条范围记账——无文档级 PASS 笼统结论；虚构/失效/误引任一在册即该条不标全核，文档级核验结论不存在',
    localFace: LOCAL_FACE_NAME,
    sourceStrategy: 'local_only',
  };
  return { citations, summary };
}
